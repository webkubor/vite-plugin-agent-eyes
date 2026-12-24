/**
 * agentGuard · i18n 多语言门禁（§agentGuard i18n）
 * 路由：无
 * API：无；提交时检查「源语言包本次新增 / 改动的 key」在每种支持语言里是否齐全、占位符是否一致。
 *
 * 为什么只看本次新增：多语言项目几乎都有存量缺口（运行时回退兜着），全量比对会让接入当天
 * 每次提交都被历史债拦下，最后只能整项关掉。新功能加文案时把所有语言一起补齐，缺口就不再增长。
 *
 * 支持两种常见布局（i18next / vue-i18n 等都适用）：
 *   - 按语言分目录：<localesDir>/<lang>/<namespace>.json
 *   - 单文件：<localesDir>/<lang>.json
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { GuardReportItem, NormalizedI18nCheck, StagedFile } from './guard-types.js'

/** 语言代码：en、zh、zh-Hant、pt-BR、zh_CN；`zh-Hant.overrides` 这类辅助文件不算语言。 */
const LANG_CODE = /^[a-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/

/** i18next 复数后缀：不同语言需要的复数形式不同，按「同一基础 key 的任一形式」判齐全。 */
const PLURAL_SUFFIX = /_(?:zero|one|two|few|many|other)$/

/** 插值占位符：i18next `{{name}}` 与 ICU / vue-i18n `{name}`（含 `{count, plural, ...}` 的变量名）。 */
const PLACEHOLDER = /\{\{\s*([^}\s,]+)[^}]*\}\}|\{\s*([A-Za-z_$][\w$]*)\s*(?:,|\})/g

/** 自动探测的语言包目录，按顺序取第一个存在的。 */
export const DEFAULT_I18N_LOCALE_DIRS = ['src/locales', 'locales', 'src/i18n/locales', 'src/i18n', 'public/locales']

/** 一次报告里最多列出的 key 数，超出用「等 N 个」收尾。 */
const MAX_LISTED_KEYS = 8

interface LocaleRef {
  lang: string
  /** 分目录布局下的 namespace 相对路径（含 .json）；单文件布局为 null。 */
  ns: string | null
}

type Entries = Map<string, unknown>

function trimDir(dir: string): string {
  return dir.replace(/^\.\//, '').replace(/\/+$/, '')
}

function isDirectory(target: string): boolean {
  try {
    return fs.statSync(target).isDirectory()
  } catch {
    return false
  }
}

function resolveLocalesDir(cwd: string, configured: string | undefined): string | undefined {
  if (configured) return trimDir(configured)
  return DEFAULT_I18N_LOCALE_DIRS.find((dir) => isDirectory(path.join(cwd, dir)))
}

/** 列出 localesDir 下的语言：语言代码命名的子目录，或 `<lang>.json` 文件。 */
export function discoverLanguages(cwd: string, localesDir: string): string[] {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(path.join(cwd, localesDir), { withFileTypes: true })
  } catch {
    return []
  }
  const languages = new Set<string>()
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    if (entry.isDirectory() && LANG_CODE.test(entry.name)) languages.add(entry.name)
    if (entry.isFile() && entry.name.endsWith('.json')) {
      const base = entry.name.slice(0, -'.json'.length)
      if (LANG_CODE.test(base)) languages.add(base)
    }
  }
  return [...languages].sort()
}

/** 把 staged 路径解析成「哪种语言、哪个 namespace」；不在语言包目录里返回 null。 */
export function parseLocalePath(localesDir: string, filePath: string): LocaleRef | null {
  if (!filePath.startsWith(`${localesDir}/`) || !filePath.endsWith('.json')) return null
  const parts = filePath.slice(localesDir.length + 1).split('/')
  if (parts.length === 1) {
    const lang = parts[0]!.slice(0, -'.json'.length)
    return LANG_CODE.test(lang) ? { lang, ns: null } : null
  }
  const lang = parts[0]!
  return LANG_CODE.test(lang) ? { lang, ns: parts.slice(1).join('/') } : null
}

function localePath(localesDir: string, lang: string, ns: string | null): string {
  return ns === null ? `${localesDir}/${lang}.json` : `${localesDir}/${lang}/${ns}`
}

/** 嵌套 JSON 拍平成 `a.b.c` → 值；数组按叶子处理（i18next returnObjects 的列表文案）。 */
export function flattenLocale(value: unknown, prefix = '', out: Entries = new Map()): Entries {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      flattenLocale(child, prefix ? `${prefix}.${key}` : key, out)
    }
  } else if (prefix) {
    out.set(prefix, Array.isArray(value) ? JSON.stringify(value) : value)
  }
  return out
}

/** undefined = 文件不存在；null = JSON 解析失败。 */
function parseEntries(text: string | undefined): Entries | null | undefined {
  if (text === undefined) return undefined
  if (!text.trim()) return new Map()
  try {
    return flattenLocale(JSON.parse(text))
  } catch {
    return null
  }
}

function gitShow(cwd: string, spec: string): string | undefined {
  try {
    return execFileSync('git', ['show', spec], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return undefined
  }
}

/** 文案里出现的占位符变量名（排序去重后拼成可比较的签名）。 */
export function placeholderSignature(value: unknown): string {
  if (typeof value !== 'string') return ''
  const names = new Set<string>()
  for (const match of value.matchAll(PLACEHOLDER)) names.add((match[1] ?? match[2])!)
  return [...names].sort().join(',')
}

function pluralBase(key: string): string {
  return key.replace(PLURAL_SUFFIX, '')
}

/** 目标语言里与源 key 对应的那条：精确 key，或同一基础 key 的任一复数形式。 */
function counterpart(entries: Entries, key: string): { found: boolean; value?: unknown } {
  if (entries.has(key)) return { found: true, value: entries.get(key) }
  const base = pluralBase(key)
  if (entries.has(base)) return { found: true, value: entries.get(base) }
  for (const [candidate, value] of entries) {
    if (candidate !== base && pluralBase(candidate) === base) return { found: true, value }
  }
  return { found: false }
}

function isIgnored(key: string, ignoreKeys: string[]): boolean {
  return ignoreKeys.some((ignored) => key === ignored || key.startsWith(`${ignored}.`))
}

function listKeys(keys: string[]): string {
  const shown = keys.slice(0, MAX_LISTED_KEYS).join(', ')
  return keys.length > MAX_LISTED_KEYS ? `${shown} 等 ${keys.length} 个` : shown
}

/**
 * 对本次 staged 的语言包执行多语言门禁。
 *
 * 规则：
 * 1. 源语言新增的 key，每种支持语言（含其它源语言）都必须有对应条目——复数按同一基础 key 的任一形式算。
 * 2. 源语言新增或改了值的 key，目标语言已有的那条占位符必须与源一致（机翻最容易丢 / 改错变量名）。
 * 3. 任一 staged 语言包 JSON 解析失败直接拦截。
 * 语言少于两种、找不到语言包目录或没有源语言时静默跳过。
 */
export function runI18nChecks(cwd: string, check: NormalizedI18nCheck, staged: StagedFile[]): GuardReportItem[] {
  const localesDir = resolveLocalesDir(cwd, check.localesDir)
  if (!localesDir) return []
  const languages = check.languages.length ? check.languages : discoverLanguages(cwd, localesDir)
  const sources = check.sourceLanguages.filter((lang) => languages.includes(lang))
  if (languages.length < 2 || sources.length === 0) return []

  const items: GuardReportItem[] = []
  const indexCache = new Map<string, Entries | null | undefined>()
  const indexEntries = (relative: string): Entries | null | undefined => {
    if (!indexCache.has(relative)) indexCache.set(relative, parseEntries(gitShow(cwd, `:${relative}`)))
    return indexCache.get(relative)
  }

  // 同一个 key 常在 zh、en 两个源语言里一起新增：缺口按「namespace + key」去重，只在第一个源文件上报一次。
  const missing = new Map<string, { file: string; key: string; langs: Set<string> }>()
  const mismatched = new Map<string, { keys: Set<string>; sources: Set<string> }>()

  for (const file of staged) {
    const ref = parseLocalePath(localesDir, file.path)
    if (!ref || file.binary) continue

    const current = parseEntries(file.content)
    if (!current) {
      items.push({ check: 'i18n', severity: check.severity, file: file.path, message: '语言包 JSON 解析失败' })
      continue
    }
    if (!sources.includes(ref.lang)) continue

    const before = parseEntries(gitShow(cwd, `HEAD:${file.path}`)) ?? new Map()
    const added: string[] = []
    const changed: string[] = []
    for (const [key, value] of current) {
      if (isIgnored(key, check.ignoreKeys)) continue
      if (!before.has(key)) added.push(key)
      else if (before.get(key) !== value) changed.push(key)
    }
    if (added.length === 0 && changed.length === 0) continue

    for (const target of languages) {
      if (target === ref.lang) continue
      const targetPath = localePath(localesDir, target, ref.ns)
      const entries = indexEntries(targetPath)
      // 目标文件解析失败：若它在本次 staged 里，上面已单独报过；不在则是存量问题，不归本次提交。
      if (entries === null) continue
      const targetEntries = entries ?? new Map()

      for (const key of added) {
        if (counterpart(targetEntries, key).found) continue
        const id = `${ref.ns ?? ''}\0${key}`
        const slot = missing.get(id) ?? { file: file.path, key, langs: new Set<string>() }
        slot.langs.add(target)
        missing.set(id, slot)
      }

      for (const key of [...added, ...changed]) {
        const other = counterpart(targetEntries, key)
        if (!other.found || placeholderSignature(current.get(key)) === placeholderSignature(other.value)) continue
        const slot = mismatched.get(targetPath) ?? { keys: new Set<string>(), sources: new Set<string>() }
        slot.keys.add(key)
        slot.sources.add(ref.lang)
        mismatched.set(targetPath, slot)
      }
    }
  }

  // 缺口按「源文件 + 缺的语言集合」归组：一个新功能常一次加多条文案、缺的语言相同，合成一条报告。
  const groups = new Map<string, { file: string; langs: string[]; keys: string[] }>()
  for (const { file, key, langs } of missing.values()) {
    const sorted = [...langs].sort()
    const id = `${file}\0${sorted.join(',')}`
    const group = groups.get(id) ?? { file, langs: sorted, keys: [] }
    group.keys.push(key)
    groups.set(id, group)
  }
  for (const { file, langs, keys } of groups.values()) {
    items.push({
      check: 'i18n',
      severity: check.severity,
      file,
      message: `新增文案缺 ${langs.length} 种语言翻译（${langs.join(', ')}）：${listKeys(keys)}`,
    })
  }
  for (const [targetPath, { keys, sources: from }] of mismatched) {
    items.push({
      check: 'i18n',
      severity: check.severity,
      file: targetPath,
      message: `占位符与源语言（${[...from].join('/')}）不一致：${listKeys([...keys])}`,
    })
  }

  return items
}
