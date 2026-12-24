/** 静态资源检查：视频、大图、没引用的 public 文件不进代码包。runStaticAssetChecks 会被序列化进独立 Git hook，不能依赖模块闭包和 import。 */
import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import { normalizeGuardConfig } from './guard-core.js'
import type { AgentGuardOptions, GuardReportItem, GuardStaticAssetsOptions, NormalizedStaticAssetsCheck, StagedFile } from './guard-types.js'
export type { GuardStaticAssetsOptions }

export const ASSET_VIDEO_PATTERN = /\.(?:mp4|webm|mov|m4v|avi|mkv|flv|wmv|mpg|mpeg|m3u8)$/i
export const ASSET_IMAGE_PATTERN = /\.(?:png|jpe?g|gif|webp|avif|bmp|tiff?|heic)$/i
export const ASSET_SKIP_DIR = /(?:^|\/)(?:tests?|__tests__|fixtures?|e2e|stories|\.storybook|node_modules)(?:\/|$)/

export function matchesAssetGlob(file: string, glob: string): boolean {
  let pattern = ''
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]
    if (char === '*' && glob[i + 1] === '*') {
      i++
      if (glob[i + 1] === '/') { pattern += '(?:.*/)?'; i++ } else pattern += '.*'
    } else if (char === '*') pattern += '[^/]*'
    else if (char === '?') pattern += '[^/]'
    else pattern += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp('^' + pattern + '$', 'i').test(file)
}

/** 命中豁免清单（精确路径或含通配符的模式）时返回原因，否则空串。 */
export function assetAllowReason(file: string, allow: Record<string, string>): string {
  if (allow[file]) return allow[file]
  for (const glob of Object.keys(allow)) {
    if (/[*?]/.test(glob) && matchesAssetGlob(file, glob)) return allow[glob]
  }
  return ''
}

/** 目录是否由代码动态拼接（如 `/figma/${logo}`），是则整目录算已引用。 */
export function isDynamicAssetDir(references: string, dir: string | undefined): boolean {
  // 根目录下的文件没有目录名；拿空串拼出来的规则（// 后跟任意字符）几乎必然命中，等于永不判孤儿
  if (!dir) return false
  // `/figma/logo-${name}.svg`、`/empty-art/${kind}.svg`、'/figma/' + x 都算：目录后面跟着占位符或字符串拼接
  return new RegExp(`/${dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[^'\"\`\n]{0,80}(?:\\$\\{|\\$[a-z_]|'\\s*\\+)`, 'i').test(references)
}

/** 提交期检查：视频、超限图片、没被任何代码引用的新 public 图片。 */
export function runStaticAssetChecks(
  file: StagedFile,
  check: NormalizedStaticAssetsCheck,
  references?: string,
): GuardReportItem[] {
  if (!check.enabled) return []
  const name = file.path.replace(/\\/g, '/')
  if (ASSET_SKIP_DIR.test(name)) return []

  let reason = ''
  if (ASSET_VIDEO_PATTERN.test(name)) reason = '视频'
  else if (ASSET_IMAGE_PATTERN.test(name) && file.bytes > check.imageBlockBytes) {
    reason = `图片 ${(file.bytes / 1024).toFixed(0)} KB 超过 ${check.imageBlockBytes / 1024} KB`
  } else if (check.unreferenced && references !== undefined && name.startsWith('public/') && ASSET_CHECKABLE_PUBLIC.test(name)) {
    const rel = name.slice('public/'.length)
    if (!references.includes(rel) && !isDynamicAssetDir(references, rel.includes('/') ? rel.split('/')[0] : undefined)) reason = '没有任何代码引用'
  }
  if (!reason || assetAllowReason(name, check.allow)) return []

  return [{ check: 'staticAssets', severity: check.severity, file: file.path, message: `${reason}。视频和大图走公司文件上传（OSS），代码里用链接引用，不要放进代码包；确需留在包里，在 ${check.allowFile} 写明原因豁免` }]
}

// txt / ico / webmanifest 这类按约定访问、不需要代码引用的文件不查
export const ASSET_CHECKABLE_PUBLIC = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg|woff2?|ttf|otf|mp3|wav|ogg|json)$/i

function walk(dir: string, base: string, out: string[]): void {
  let entries: fs.Dirent[] = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) { if (entry.name !== '.well-known') walk(full, base, out) }
    else out.push(path.relative(base, full).replace(/\\/g, '/'))
  }
}

/** 源码全文（不含 public），用来判断 public 文件有没有被引用。 */
export function collectAssetReferences(root: string, skip: string | undefined, fs: typeof import('node:fs'), path: typeof import('node:path')): string {
  const parts: string[] = []
  const walkSource = (dir: string): void => {
    let entries: fs.Dirent[] = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const abs = path.join(dir, entry.name)
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'coverage' || entry.name.startsWith('.')) continue
      if (entry.isDirectory()) walkSource(abs)
      else if (/\.(?:[cm]?[jt]sx?|astro|vue|svelte|css|s[ac]ss|less|styl|html|json|json5|yaml|yml|toml|md|mdx)$/i.test(entry.name)) {
        try { parts.push(fs.readFileSync(abs, 'utf8')) } catch { /* 读不了就当没有引用 */ }
      }
    }
  }
  for (const dir of ['src', 'scripts', 'app', 'pages', 'components', 'lib', 'config']) {
    if (fs.existsSync(path.join(root, dir))) walkSource(path.join(root, dir))
  }
  for (const name of fs.readdirSync(root)) {
    if (name !== skip && /\.(?:[cm]?js|ts|json|html)$/.test(name)) {
      try { parts.push(fs.readFileSync(path.join(root, name), 'utf8')) } catch { /* 忽略 */ }
    }
  }
  return parts.join('\n')
}

/** 打包期全量检查 publicDir：逐个列出没引用的文件、视频、超限图片。 */
export function collectStaticAssetProblems(root: string, publicDir: string, check: NormalizedStaticAssetsCheck): GuardReportItem[] {
  if (!check.enabled) return []
  const absPublic = path.isAbsolute(publicDir) ? publicDir : path.join(root, publicDir)
  const files: string[] = []
  walk(absPublic, absPublic, files)
  const refs = collectAssetReferences(root, undefined, fs, path)
  const items: GuardReportItem[] = []
  for (const rel of files) {
    const name = `public/${rel}`
    let size = 0
    try { size = fs.statSync(path.join(absPublic, rel)).size } catch { /* 读不到按 0 */ }
    let reason = ''
    if (ASSET_VIDEO_PATTERN.test(name)) reason = '视频'
    else if (ASSET_IMAGE_PATTERN.test(name) && size > check.imageBlockBytes) reason = `图片 ${(size / 1024).toFixed(0)} KB 超过 ${check.imageBlockBytes / 1024} KB`
    else if (check.unreferenced && ASSET_CHECKABLE_PUBLIC.test(name)) {
      const dir = rel.includes('/') ? rel.split('/')[0] : ''
      if (!refs.includes(rel) && !(dir && (isDynamicAssetDir(refs, dir) || refs.includes(dir + '/')))) reason = '没有任何代码引用'
    }
    if (reason && !assetAllowReason(name, check.allow)) {
      items.push({ check: 'staticAssets', severity: check.severity, file: name, message: `${reason}。视频和大图走公司文件上传（OSS），代码里用链接引用，不要放进代码包；确需留在包里，在 ${check.allowFile} 写明原因豁免` })
    }
  }
  return items
}

/** 读豁免清单（相对仓库根的 JSON：路径或通配符 → 原因）；没有或格式不对返回空对象。 */
export function readAssetAllowFile(root: string, allowFile: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(root, allowFile), 'utf8'))
    const source = parsed && typeof parsed === 'object' && 'allow' in (parsed as object) ? (parsed as { allow: unknown }).allow : parsed
    if (!source || typeof source !== 'object') return {}
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(source)) if (typeof value === 'string') out[key] = value
    return out
  } catch {
    return {}
  }
}

/** 从 agentGit 同一份 guard 配置生成打包期插件；只用了 agentGit、没装 agentEyes 的项目靠它挂上打包检查。 */
export function agentAssetGuardFromGuard(options: AgentGuardOptions = {}): Plugin | null {
  const check = normalizeGuardConfig(options).checks.staticAssets
  return check.enabled ? agentAssetGuard(check) : null
}

/** 打包期插件：build 开始前扫一遍 public 目录。配置在 configResolved 里取，兼容没有 environment API 的旧版 Vite。 */
export function agentAssetGuard(options: NormalizedStaticAssetsCheck, root?: string): Plugin {
  const resolved = { ...options, allow: { ...readAssetAllowFile(root ?? process.cwd(), options.allowFile), ...options.allow } }
  let dirs: { root: string; publicDir: string } = { root: root ?? process.cwd(), publicDir: '' }
  return {
    name: 'vite-plugin-agent-eyes-assets',
    apply: 'build',
    configResolved(config) {
      const projectRoot = config.root || process.cwd()
      dirs = { root: projectRoot, publicDir: config.publicDir || path.join(projectRoot, 'public') }
    },
    buildStart() {
      const items = collectStaticAssetProblems(dirs.root, dirs.publicDir, resolved)
      if (items.length === 0) return
      const block = items.some((item) => item.severity === 'block')
      this.warn(`[agent-eyes:assets] ${block ? 'BLOCK' : 'WARN'} ${items.length} 个静态资源不合规：\n` + items.map((item) => `- ${item.file}：${item.message}`).join('\n'))
      if (block) this.error(`[agent-eyes:assets] BLOCK ${items.length} 个静态资源不合规`)
    },
  }
}

// 只查资源类链接：图片 / 视频后缀，或路径里有常见静态资源目录名
const ASSET_URL = /https?:\/\/[^\s'"`<>)]+?\.(?:png|jpe?g|gif|webp|avif|svg|ico|mp4|webm|mov|woff2?|ttf|otf)(?:\?[^\s'"`<>)]*)?(?![\w.])/gi
const ASSET_PATH = /https?:\/\/[^\s'"`<>)]*\/(?:config-assets|static-assets|assets|uploads?|media|images?|blog-media|cdn)\/[^\s'"`<>)]+/gi
const LINK_SOURCE = /\.(?:[cm]?[jt]sx?|astro|vue|svelte|css|s[ac]ss|less|styl|html|json|md|mdx)$/i

/** 提交期：新增行里写死的资源链接逐个访问。404 / 410 阻断；超时、连接失败、5xx 只警告（可能是离线或鉴权）。 */
export async function runAssetLinkChecks(
  staged: StagedFile[],
  check: NormalizedStaticAssetsCheck,
  fetchImpl: typeof fetch = fetch,
): Promise<GuardReportItem[]> {
  if (!check.enabled || !check.links) return []
  const targets: { url: string; file: string; line: number }[] = []
  for (const file of staged) {
    if (file.binary || !LINK_SOURCE.test(file.path) || ASSET_SKIP_DIR.test(file.path)) continue
    for (const added of file.addedLines) {
      const found = new Set<string>()
      for (const re of [ASSET_URL, ASSET_PATH]) for (const m of added.text.matchAll(re)) found.add(m[0])
      for (const url of found) {
        // 带占位符的不是真实地址，查不了
        if (/[${}<>]/.test(url)) continue
        targets.push({ url, file: file.path, line: added.line })
      }
    }
  }
  const items: GuardReportItem[] = []
  // 最多并发 6 个，避免一次提交几十个链接时把对端打满
  const queue = [...targets]
  const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
    while (queue.length) {
      const target = queue.shift()
      if (!target) return
      try {
        const signal = AbortSignal.timeout(check.linkTimeoutMs)
        let res = await fetchImpl(target.url, { method: 'HEAD', signal, redirect: 'follow' })
        if (res.status === 405 || res.status === 403 || res.status === 501) res = await fetchImpl(target.url, { signal, redirect: 'follow' })
        if (res.status === 404 || res.status === 410) {
          items.push({ check: 'staticAssets', severity: check.severity, file: target.file, line: target.line, message: `资源链接 ${res.status}：${target.url}（文件先上传到公司 OSS，再在代码里引用）` })
        } else if (res.status >= 500) {
          items.push({ check: 'staticAssets', severity: 'warn', file: target.file, line: target.line, message: `资源链接返回 ${res.status}：${target.url}` })
        }
      } catch (error) {
        items.push({ check: 'staticAssets', severity: 'warn', file: target.file, line: target.line, message: `资源链接没访问通（${error instanceof Error ? error.name : 'error'}）：${target.url}` })
      }
    }
  })
  await Promise.all(workers)
  return items
}
