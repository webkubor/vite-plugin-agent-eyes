import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentAssetGuardFromGuard, collectStaticAssetProblems, readAssetAllowFile, runAssetLinkChecks, runStaticAssetChecks } from '../src/guard-assets'
import { createGuardHookScript, normalizeGuardConfig, runGuard, type NormalizedStaticAssetsCheck, type StagedFile } from '../src/guard'

const created: string[] = []
afterEach(() => {
  for (const dir of created) fs.rmSync(dir, { recursive: true, force: true })
  created.length = 0
})

function check(overrides: Partial<NormalizedStaticAssetsCheck> = {}): NormalizedStaticAssetsCheck {
  return { ...normalizeGuardConfig({ checks: { staticAssets: { links: false } } }).checks.staticAssets, ...overrides }
}

function staged(p: string, bytes: number, text = ''): StagedFile {
  return { path: p, content: text, addedLines: text ? [{ line: 1, text }] : [], bytes }
}

describe('runStaticAssetChecks', () => {
  it('blocks video files with the OSS hint', () => {
    const [item] = runStaticAssetChecks(staged('public/hero.mp4', 1024), check())
    expect(item.check).toBe('staticAssets')
    expect(item.severity).toBe('block')
    expect(item.message).toContain('视频')
    expect(item.message).toContain('OSS')
  })

  it('blocks images over the threshold and keeps small ones', () => {
    expect(runStaticAssetChecks(staged('public/big.png', 201 * 1024), check())[0]?.message).toContain('201 KB')
    expect(runStaticAssetChecks(staged('public/small.png', 200 * 1024), check())).toEqual([])
  })

  it('blocks a new public image nothing references, and passes one that is referenced', () => {
    expect(runStaticAssetChecks(staged('public/banner.webp', 10), check(), 'import x from "./a"')[0]?.message).toContain('没有任何代码引用')
    expect(runStaticAssetChecks(staged('public/banner.webp', 10), check(), '<img src="/banner.webp" />')).toEqual([])
  })

  it('treats a dynamically built directory as referenced', () => {
    expect(runStaticAssetChecks(staged('public/figma/logo-x.svg', 10), check(), 'src={`/figma/logo-${name}.svg`}')).toEqual([])
  })

  it('still flags an orphan that sits directly in public/ even when the code is full of // and templates', () => {
    // 回归：根目录文件没有目录名，空串拼出的规则曾让它永远算「已引用」
    // 样本里不能出现文件名本身；全是注释里的 // 和别的目录的模板，旧实现里空目录名会拼出 /^\/\// 并命中第一行
    const noisy = "// https://x.y/z/a  see docs\nconst u = `/figma/${name}.svg`\n".repeat(50)
    const items = runStaticAssetChecks(staged('public/lonely-icon.webp', 10), check(), noisy)
    expect(items).toHaveLength(1)
    expect(items[0]?.message).toContain('没有任何代码引用')
  })

  it('honours the allow list by path and glob', () => {
    const allowed = check({ allow: { 'public/hero.mp4': '首屏主视觉，待迁 OSS', 'public/og/*': '分享图必须同域' } })
    expect(runStaticAssetChecks(staged('public/hero.mp4', 1024), allowed)).toEqual([])
    expect(runStaticAssetChecks(staged('public/og/cover.png', 500 * 1024), allowed)).toEqual([])
    expect(runStaticAssetChecks(staged('public/other.mp4', 1024), allowed)).toHaveLength(1)
  })

  it('skips tests, fixtures and node_modules, and respects warn mode and disable', () => {
    expect(runStaticAssetChecks(staged('tests/fixtures/sample.mp4', 1024), check())).toEqual([])
    expect(runStaticAssetChecks(staged('public/a.mp4', 1024), check({ severity: 'warn' }))[0]?.severity).toBe('warn')
    expect(runStaticAssetChecks(staged('public/a.mp4', 1024), check({ enabled: false }))).toEqual([])
  })

  it('does not run the unreferenced check when it is switched off or no references are available', () => {
    expect(runStaticAssetChecks(staged('public/banner.webp', 10), check({ unreferenced: false }))).toEqual([])
    expect(runStaticAssetChecks(staged('public/banner.webp', 10), check(), undefined)).toEqual([])
  })
})

describe('collectStaticAssetProblems', () => {
  function project(files: Record<string, string | Buffer>) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-assets-'))
    created.push(root)
    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
      fs.writeFileSync(path.join(root, name), content)
    }
    return root
  }

  it('lists unreferenced files, videos and oversized images in public', () => {
    const root = project({
      'public/used.webp': 'x',
      'public/orphan.webp': 'x',
      'public/clip.mp4': 'x',
      'public/huge.png': Buffer.alloc(200 * 1024 + 1),
      'src/a.tsx': 'export const a = <img src="/used.webp" />',
    })
    const files = collectStaticAssetProblems(root, 'public', check()).map((item) => item.file)
    expect(files.sort()).toEqual(['public/clip.mp4', 'public/huge.png', 'public/orphan.webp'])
  })

  it('does not flag convention files, dynamic directories or allow-listed paths', () => {
    const root = project({
      'public/robots.txt': 'x',
      'public/favicon.ico': 'x',
      'public/.well-known/security.txt': 'x',
      'public/figma/logo-a.svg': 'x',
      'public/hero.mp4': 'x',
      'src/a.tsx': 'src={`/figma/logo-${name}.svg`}',
      'agent-eyes.assets.json': JSON.stringify({ 'public/hero.mp4': '待迁 OSS' }),
    })
    expect(collectStaticAssetProblems(root, 'public', check({ allow: readAssetAllowFile(root, 'agent-eyes.assets.json') }))).toEqual([])
  })
})

describe('runAssetLinkChecks', () => {
  const file = (p: string, text: string): StagedFile => ({ path: p, content: text, addedLines: [{ line: 3, text }], bytes: text.length })

  it('blocks hardcoded asset links that return 404 and keeps reachable ones', async () => {
    const fetchImpl = (async (url: string) => new Response(null, { status: String(url).includes('missing') ? 404 : 200 })) as typeof fetch
    const items = await runAssetLinkChecks([
      file('src/a.tsx', 'const a = "https://cdn.example.com/static-assets/missing.png"; const b = "https://cdn.example.com/ok.webp";'),
    ], check({ links: true }), fetchImpl)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ severity: 'block', file: 'src/a.tsx', line: 3 })
    expect(items[0]?.message).toContain('404')
    expect(items[0]?.message).toContain('missing.png')
  })

  it('falls back to GET when HEAD is not allowed', async () => {
    const calls: string[] = []
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      return new Response(null, { status: init?.method === 'HEAD' ? 403 : 200 })
    }) as typeof fetch
    expect(await runAssetLinkChecks([file('src/a.css', 'background: url(https://cdn.example.com/a.webp)')], check({ links: true }), fetchImpl)).toEqual([])
    expect(calls).toEqual(['HEAD https://cdn.example.com/a.webp', 'GET https://cdn.example.com/a.webp'])
  })

  it('only warns on timeouts and server errors so an offline commit is not blocked', async () => {
    const timeout = (async () => { throw new DOMException('aborted', 'TimeoutError') }) as typeof fetch
    expect((await runAssetLinkChecks([file('src/a.tsx', '"https://cdn.example.com/a.png"')], check({ links: true }), timeout))[0]?.severity).toBe('warn')
    const down = (async () => new Response(null, { status: 503 })) as typeof fetch
    expect((await runAssetLinkChecks([file('src/a.tsx', '"https://cdn.example.com/a.png"')], check({ links: true }), down))[0]?.severity).toBe('warn')
  })

  it('ignores non-asset URLs, template placeholders and binary or test files', async () => {
    let calls = 0
    const fetchImpl = (async () => { calls++; return new Response(null, { status: 200 }) }) as typeof fetch
    await runAssetLinkChecks([
      file('src/a.tsx', '"https://example.com/about"; "https://cdn.example.com/${name}.png"; "https://cdn.example.com/b.webp?v=1&x=2"'),
      file('tests/a.spec.ts', '"https://cdn.example.com/c.png"'),
      { path: 'public/a.png', content: '', addedLines: [], bytes: 10 },
    ], check({ links: true }), fetchImpl)
    expect(calls).toBe(1)
  })

  it('does nothing when links are off', async () => {
    let calls = 0
    expect(await runAssetLinkChecks([file('src/a.tsx', '"https://cdn.example.com/a.png"')], check({ links: false }), (async () => { calls++; return new Response() }) as typeof fetch)).toEqual([])
    expect(calls).toBe(0)
  })
})

describe('staticAssets in runGuard and the generated hook', () => {
  function repo(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-assets-repo-'))
    created.push(dir)
    execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' })
    execFileSync('git', ['config', '--local', 'core.hooksPath', '.git/hooks'], { cwd: dir, stdio: 'ignore' })
    return dir
  }

  function commit(dir: string): ReturnType<typeof spawnSync> {
    const script = path.join(dir, '.git', 'hooks', 'agent-eyes-guard.mjs')
    fs.mkdirSync(path.dirname(script), { recursive: true })
    fs.writeFileSync(script, createGuardHookScript({ checks: { staticAssets: { links: false } } }, dir))
    return spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' })
  }

  it('reports the same items from runGuard and the hook for a staged video and an orphan image', () => {
    const dir = repo()
    fs.mkdirSync(path.join(dir, 'public'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'public', 'clip.webm'), 'v')
    fs.writeFileSync(path.join(dir, 'public', 'orphan.webp'), 'o')
    fs.writeFileSync(path.join(dir, 'src', 'a.tsx'), 'export const a = 1\n')
    execFileSync('git', ['add', '--', '.'], { cwd: dir })

    const core = runGuard({ checks: { staticAssets: { links: false } } }, dir)
    const hook = commit(dir)
    const report = JSON.parse(fs.readFileSync(path.join(dir, 'log', 'guard-report.json'), 'utf8')) as typeof core

    expect(core.items.map((item) => item.file)).toEqual(['public/clip.webm', 'public/orphan.webp'])
    expect(core.summary.block).toBe(2)
    expect(hook.status).toBe(1)
    expect(report.items).toEqual(core.items)
  })

  it('lets an allow-listed file through both paths', () => {
    const dir = repo()
    fs.mkdirSync(path.join(dir, 'public'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'public', 'hero.mp4'), 'v')
    fs.writeFileSync(path.join(dir, 'agent-eyes.assets.json'), JSON.stringify({ 'public/hero.mp4': '首屏主视觉，待迁 OSS' }))
    execFileSync('git', ['add', '--', '.'], { cwd: dir })

    const core = runGuard({ checks: { staticAssets: { links: false } } }, dir)
    expect(core.items).toEqual([])
    expect(commit(dir).status).toBe(0)
  })

  it('keeps other guard checks unchanged when staticAssets finds nothing', () => {
    const dir = repo()
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'src', 'a.tsx'), 'export const a = 1\n')
    execFileSync('git', ['add', '--', '.'], { cwd: dir })
    expect(runGuard({}, dir).passed).toBe(true)
    expect(commit(dir).status).toBe(0)
  })
})

describe('agentAssetGuardFromGuard', () => {
  it('gives projects that only use agentGit a build-time asset plugin from the same guard options', () => {
    const plugin = agentAssetGuardFromGuard({ checks: { envParity: { ignoreVars: ['X'] } } })
    expect(plugin).not.toBeNull()
    expect(plugin?.name).toBe('vite-plugin-agent-eyes-assets')
    expect(plugin?.apply).toBe('build')
  })

  it('returns null when the check is off or the guard is disabled', () => {
    expect(agentAssetGuardFromGuard({ checks: { staticAssets: false } })).toBeNull()
    expect(agentAssetGuardFromGuard({ level: 'warn', checks: ['secrets'] })).toBeNull()
  })
})

describe('generated hook resolves the package from the repo root', () => {
  function repoWithStub(rootExport: string, hookExport: string): { wt: string; hook: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-assets-pkg-'))
    created.push(dir)
    const wt = path.join(dir, 'wt')
    const hooksHome = path.join(dir, 'elsewhere', 'hooks')
    // 钩子所在目录的上级装着「旧版」包（没有新函数），正被提交的仓库里装着「新版」
    for (const [home, body] of [[path.join(dir, 'elsewhere'), hookExport], [wt, rootExport]] as const) {
      fs.mkdirSync(path.join(home, 'node_modules', 'vite-plugin-agent-eyes'), { recursive: true })
      fs.writeFileSync(path.join(home, 'node_modules', 'vite-plugin-agent-eyes', 'package.json'), JSON.stringify({ name: 'vite-plugin-agent-eyes', type: 'module', exports: './index.js' }))
      fs.writeFileSync(path.join(home, 'node_modules', 'vite-plugin-agent-eyes', 'index.js'), body)
    }
    execFileSync('git', ['init'], { cwd: wt, stdio: 'ignore' })
    fs.mkdirSync(hooksHome, { recursive: true })
    execFileSync('git', ['config', '--local', 'core.hooksPath', hooksHome], { cwd: wt, stdio: 'ignore' })
    fs.writeFileSync(path.join(wt, 'a.tsx'), 'export const a = "https://cdn.example.com/x.png"\n')
    execFileSync('git', ['add', '--', '.'], { cwd: wt, stdio: 'ignore' })
    fs.writeFileSync(path.join(hooksHome, 'pre-commit'), `#!/usr/bin/env sh\nnode '${path.join(hooksHome, 'agent-eyes-guard.mjs')}' || exit 1\n`)
    fs.writeFileSync(path.join(hooksHome, 'agent-eyes-guard.mjs'), createGuardHookScript({ checks: { staticAssets: { links: true } } }, wt))
    return { wt, hook: path.join(hooksHome, 'agent-eyes-guard.mjs') }
  }

  it('uses the version installed in the checkout being committed to, not the one next to the hook file', () => {
    const item = `{ check: 'staticAssets', severity: 'block', file: 'a.tsx', line: 1, message: 'FROM-REPO-ROOT' }`
    const { wt, hook } = repoWithStub(`export const runAssetLinkChecks = async () => [${item}]`, 'export const nothingHere = 1')
    const r = spawnSync(process.execPath, [hook], { cwd: wt, encoding: 'utf8' })
    expect(r.status).toBe(1)
    expect(r.stdout).toContain('FROM-REPO-ROOT')
    expect(r.stdout).not.toContain('链接检查未运行')
    // 临时入口文件用完必须删掉，否则会出现在 git status 里
    expect(fs.existsSync(path.join(wt, '.agent-eyes-hook-import.mjs'))).toBe(false)
  })
})
