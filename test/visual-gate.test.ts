import { describe, expect, it } from 'vitest'
import http from 'node:http'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { parseVisualGateArgs } from '../src/cli'
import { formatVisualGateReport } from '../src/visual-gate-audit'
import { findBrowserExecutable, findLiteBrowserExecutable, resolveVlmProvider, runVisualGate, runVlmBatchReview, runVlmUiReview } from '../src/visual-gate'

describe('visual-gate CLI argument parsing', () => {
  it('parses common flags, themes, cookies, and vlm modes', () => {
    const parsed = parseVisualGateArgs([
      'visual-gate',
      '--url', 'http://127.0.0.1:4173',
      '--routes', '/, /org',
      '--themes', 'dark,light',
      '--viewport', '1280x800',
      '--cookie', 'session=ada',
      '--hover', '.report-btn',
      '--nav-selector', '.nav button',
      '--max-nav-sat', '0.25',
      '--header-selector', '.card-head',
      '--vlm', 'auto',
      '--vlm-provider', 'gemini',
      '--vlm-model', 'gemini-2.5-flash',
      '--driver', 'lite-browser',
      '--profile', 'work',
      '--json',
    ])
    expect(parsed.command).toBe('visual-gate')
    expect(parsed.url).toBe('http://127.0.0.1:4173')
    expect(parsed.routes).toEqual(['/', '/org'])
    expect(parsed.themes).toEqual(['dark', 'light'])
    expect(parsed.viewport).toEqual({ width: 1280, height: 800 })
    expect(parsed.cookies).toEqual([{ name: 'session', value: 'ada' }])
    expect(parsed.hoverSelectors).toEqual(['.report-btn'])
    expect(parsed.navSelector).toBe('.nav button')
    expect(parsed.maxNavSaturation).toBe(0.25)
    expect(parsed.headerSelector).toBe('.card-head')
    expect(parsed.vlm).toBe('auto')
    expect(parsed.vlmProvider).toBe('gemini')
    expect(parsed.vlmModel).toBe('gemini-2.5-flash')
    expect(parsed.vlmFast).toBe(true)
    expect(parsed.driver).toBe('lite-browser')
    expect(parsed.profile).toBe('work')
    expect(parsed.json).toBe(true)
  })

  it('rejects invalid theme or viewport values', () => {
    expect(() => parseVisualGateArgs(['visual-gate', '--themes', 'sepia'])).toThrow(/无效主题/)
    expect(() => parseVisualGateArgs(['visual-gate', '--viewport', 'wide'])).toThrow(/无效视口尺寸/)
    expect(() => parseVisualGateArgs(['visual-gate', '--cookie', 'broken'])).toThrow(/无效 Cookie/)
  })
})

describe('runVlmUiReview', () => {
  it('skips when off or auto with missing binary, fails when required', async () => {
    const offRes = await runVlmUiReview('/tmp/nope.png', { mode: 'off' })
    expect(offRes.status).toBe('skipped')

    const autoRes = await runVlmUiReview('/tmp/nope.png', { mode: 'auto', provider: 'local', vlmBin: 'nonexistent-vlm-bin-xyz' })
    expect(autoRes.status).toBe('skipped')

    const reqRes = await runVlmUiReview('/tmp/nope.png', { mode: 'required', provider: 'local', vlmBin: 'nonexistent-vlm-bin-xyz' })
    expect(reqRes.status).toBe('failed')
    expect(reqRes.findings.length).toBeGreaterThan(0)
  })

  it('parses pass and fail JSON responses from mock vlm executable', async () => {
    if (process.platform === 'win32') return
    const dir = await mkdtemp(path.join(os.tmpdir(), 'agent-eyes-vlm-mock-'))
    try {
      const passBin = path.join(dir, 'vlm-pass')
      await writeFile(passBin, '#!/bin/sh\necho \'{"ok":true,"findings":[]}\'\nexit 0\n')
      await chmod(passBin, 0o755)
      const ok = await runVlmUiReview('/tmp/shot.png', { mode: 'required', vlmBin: passBin })
      expect(ok.status).toBe('passed')
      expect(ok.findings).toEqual([])

      const failBin = path.join(dir, 'vlm-fail')
      await writeFile(failBin, '#!/bin/sh\necho \'{"ok":false,"findings":["按钮遮挡文字"]}\'\nexit 1\n')
      await chmod(failBin, 0o755)
      const fail = await runVlmUiReview('/tmp/shot.png', { mode: 'required', provider: 'local', vlmBin: failBin })
      expect(fail.status).toBe('failed')
      expect(fail.findings).toEqual(['按钮遮挡文字'])

      // Single-process batch review passes both images together with --fast
      const batchBin = path.join(dir, 'vlm-batch')
      await writeFile(
        batchBin,
        `#!/bin/sh
echo '{"ok":true,"status":"PASS","results":[{"status":"PASS","findings":[]},{"status":"ISSUES_FOUND","findings":[{"issue":"标题被截断"}]}]}'
exit 1
`,
      )
      await chmod(batchBin, 0o755)
      const batch = await runVlmBatchReview(
        [{ screenshotPath: '/tmp/a.png' }, { screenshotPath: '/tmp/b.png' }],
        { mode: 'required', provider: 'local', vlmBin: batchBin, vlmFast: true },
      )
      expect(batch).toHaveLength(2)
      expect(batch[0].status).toBe('passed')
      expect(batch[1].status).toBe('failed')
      expect(batch[1].findings).toEqual(['标题被截断'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 15_000)

  it('supports concurrent Gemini Flash and OpenAI-compatible vision providers via HTTP', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'agent-eyes-cloud-vlm-'))
    const shotA = path.join(dir, 'a.png')
    const shotB = path.join(dir, 'b.png')
    await writeFile(shotA, Buffer.from('fake-png-a'))
    await writeFile(shotB, Buffer.from('fake-png-b'))

    let reqCount = 0
    const server = http.createServer((req, res) => {
      reqCount++
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        res.setHeader('Content-Type', 'application/json')
        if (req.url?.includes(':generateContent')) {
          const isBad = body.includes('bad-page')
          res.end(JSON.stringify({
            candidates: [{
              content: {
                parts: [{ text: JSON.stringify(isBad ? { status: 'ISSUES_FOUND', findings: [{ issue: '按钮文字溢出' }] } : { status: 'PASS', findings: [] }) }],
              },
            }],
          }))
          return
        }
        if (req.url?.endsWith('/chat/completions')) {
          res.end(JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ status: 'PASS', findings: [] }) } }],
          }))
          return
        }
        res.statusCode = 404
        res.end('{}')
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0

    try {
      expect(resolveVlmProvider({ mode: 'required', provider: 'auto', apiKey: 'test-key' })).toBe('gemini')
      expect(resolveVlmProvider({ mode: 'required', provider: 'auto', apiKey: 'test-key', baseUrl: `http://127.0.0.1:${port}` })).toBe('openai')
      expect(resolveVlmProvider({ mode: 'required', provider: 'auto', vlmBin: '/usr/local/bin/vlm' })).toBe('local')

      const gemResults = await runVlmBatchReview(
        [
          { screenshotPath: shotA, context: 'good-page' },
          { screenshotPath: shotB, context: 'bad-page' },
        ],
        { mode: 'required', provider: 'gemini', apiKey: 'fake-gem-key', baseUrl: `http://127.0.0.1:${port}`, model: 'gemini-2.5-flash', timeoutMs: 10_000 },
      )
      expect(gemResults[0].status, JSON.stringify(gemResults[0])).toBe('passed')
      expect(gemResults[0].provider).toBe('gemini')
      expect(gemResults[1].status).toBe('failed')
      expect(gemResults[1].findings).toEqual(['按钮文字溢出'])

      const oaiResults = await runVlmBatchReview(
        [{ screenshotPath: shotA }],
        { mode: 'required', provider: 'openai', apiKey: 'fake-oai-key', baseUrl: `http://127.0.0.1:${port}/v1`, model: 'qwen-vl-flash', timeoutMs: 10_000 },
      )
      expect(oaiResults[0].status, JSON.stringify(oaiResults[0])).toBe('passed')
      expect(oaiResults[0].provider).toBe('openai')
      expect(reqCount).toBe(3)
    } finally {
      server.close()
      await rm(dir, { recursive: true, force: true })
    }
  }, 15_000)
})

const GOOD_HTML = `<!doctype html>
<html data-theme="dark">
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; font-family: sans-serif; background: #0f0f11; color: #f4f4f5; }
  html[data-theme="light"] body { background: #fafaf7; color: #1c1917; }
  nav { display: flex; gap: 8px; padding: 12px; }
  nav button { background: transparent; color: #a1a1aa; border: 0; padding: 8px 12px; }
  html[data-theme="light"] nav button { color: #1c1917; }
  nav button:hover { background: #24242b; color: #f4f4f5; }
  html[data-theme="light"] nav button:hover { background: #e7e5e0; color: #1c1917; }
  nav button[aria-current="page"] { color: #ff690a; }
  html[data-theme="light"] nav button[aria-current="page"] { color: #c2410c; }
  .btn { background: #1b1b21; color: #f4f4f5; border: 1px solid #2a2a31; padding: 8px 14px; border-radius: 8px; }
  html[data-theme="light"] .btn { background: #ffffff; color: #1c1917; border-color: #d6d3ce; }
  .text-btn { background: none; color: #ff9a57; border: 1px solid transparent; padding: 0; }
  html[data-theme="light"] .text-btn { color: #c2410c; }
  .card-head { display: flex; align-items: center; gap: 12px; padding: 12px; }
</style>
</head>
<body>
  <nav>
    <button aria-current="page">首页</button>
    <button>组织图</button>
  </nav>
  <main>
    <button class="btn">派活给 TA</button>
    <button class="text-btn">知道了</button>
    <div class="card-head">
      <div style="width:32px;height:32px;background:#333"></div>
      <div><strong>Agent</strong></div>
    </div>
  </main>
</body>
</html>`

const BROKEN_HTML = `<!doctype html>
<html data-theme="dark">
<head>
<meta charset="utf-8" />
<style>
  body { margin: 0; font-family: sans-serif; background: #0f0f11; color: #f4f4f5; }
  .nav button { background: transparent; color: #14b8a6; border: 0; padding: 8px 12px; }
  .solid-teal { background: #14b8a6; color: #14b8a6; border: 1px solid #14b8a6; padding: 8px 14px; }
  .hover-trap { background: #1b1b21; color: #f4f4f5; border: 1px solid #2a2a31; padding: 8px 14px; }
  .hover-trap:hover { background: #14b8a6; color: #14b8a6; }
  .cramped { background: #1b1b21; color: #f4f4f5; border: 1px solid #ff690a; padding: 8px 2px; }
  .clipped { background: #1b1b21; color: #f4f4f5; border: 1px solid #2a2a31; padding: 8px 10px; width: 42px; overflow: hidden; white-space: nowrap; }
  .unstyled-btn { background: rgb(239, 239, 239); color: rgb(0, 0, 0); border: 1px solid #767676; padding: 8px 12px; }
  .card-head { display: grid; grid-template-columns: 32px 1fr 40px; gap: 8px; width: 320px; }
</style>
</head>
<body>
  <nav class="nav">
    <button>组织图</button>
  </nav>
  <button class="solid-teal">汇报进展</button>
  <button class="hover-trap">悬停失效按钮</button>
  <button class="cramped">收起侧栏</button>
  <button class="clipped">这是一段超长的会被裁切的按钮文字</button>
  <button class="unstyled-btn">暂在网页查看</button>
  <div class="card-head">
    <div style="width:32px;height:32px;background:#333"></div>
    <div>标题</div>
    <div>状态</div>
    <div class="orphan-icon" style="width:16px;height:16px;background:#ff690a"></div>
  </div>
</body>
</html>`

describe('runVisualGate real-browser E2E', () => {
  const hasChrome = Boolean(findBrowserExecutable())
  const hasLiteBrowser = Boolean(findLiteBrowserExecutable())

  it.skipIf(!hasChrome && !hasLiteBrowser)('passes clean pages and blocks contrast, hover, padding, clipping, unstyled button, nav leak, and card wrap', async () => {
    const server = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.end(req.url === '/broken' ? BROKEN_HTML : GOOD_HTML)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    const outDir = await mkdtemp(path.join(os.tmpdir(), 'agent-eyes-vg-test-'))

    try {
      const good = await runVisualGate({
        baseUrl: `http://127.0.0.1:${port}`,
        routes: ['/good'],
        themes: ['dark', 'light'],
        themeAttr: 'data-theme',
        driver: 'auto',
        outDir,
        audit: {
          navSelector: 'nav button',
          maxNavSaturation: 0.25,
          singleRowHeaderSelector: '.card-head',
        },
      })
      expect(good.ok, formatVisualGateReport(good)).toBe(true)
      expect(good.driver).toBe(hasLiteBrowser ? 'lite-browser' : 'cdp')
      expect(good.totalIssues).toBe(0)
      expect(good.results).toHaveLength(2)
      const saved = JSON.parse(await readFile(path.join(outDir, 'visual-gate-report.json'), 'utf8'))
      expect(saved.ok).toBe(true)

      const broken = await runVisualGate({
        baseUrl: `http://127.0.0.1:${port}`,
        routes: ['/broken'],
        themes: ['dark'],
        themeAttr: 'data-theme',
        driver: 'cdp',
        hoverSelectors: ['.hover-trap'],
        autoHover: false,
        outDir,
        audit: {
          navSelector: '.nav button',
          maxNavSaturation: 0.25,
          singleRowHeaderSelector: '.card-head',
        },
      })
      expect(broken.ok).toBe(false)
      const rules = new Set(broken.results[0].issues.map((i) => i.rule))
      expect(rules.has('low-contrast')).toBe(true)
      expect(rules.has('cramped-button')).toBe(true)
      expect(rules.has('clipped-text')).toBe(true)
      expect(rules.has('unstyled-dark-button')).toBe(true)
      expect(rules.has('sidebar-signal-color-leak')).toBe(true)
      expect(rules.has('card-head-orphan-wrap')).toBe(true)
      const hoverIssue = broken.results[0].issues.find((i) => i.phase.startsWith('hover:'))
      expect(hoverIssue?.rule).toBe('low-contrast')
    } finally {
      server.close()
      await rm(outDir, { recursive: true, force: true })
    }
  }, 120_000)
})
