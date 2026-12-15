/**
 * 真实浏览器 UI 视觉门禁执行引擎（基于无头 Chromium + CDP + 可选本地 mlx-vlm-kit 复核）。
 * 零 Playwright 强依赖：复用已有 ws 依赖直连 Chromium DevTools Protocol，在 macOS/Linux/CI 均开箱即用。
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import WebSocket from 'ws'
import {
  buildHoverTargetsScript,
  buildVisualAuditScript,
  type VisualGateDriver,
  type VisualGateIssue,
  type VisualGateOptions,
  type VisualGatePageResult,
  type VisualGateReport,
  type VisualGateTheme,
  type VisualGateVlmMode,
  type VisualGateVlmResult,
} from './visual-gate-audit'

const execFileAsync = promisify(execFile)

interface CdpClient {
  command<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>): Promise<T>
  close(): void
}

function connectCdp(wsUrl: string, commandTimeoutMs = 15_000): Promise<CdpClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { handshakeTimeout: 5000 })
    const pending = new Map<number, { resolve(value: unknown): void; reject(err: Error): void; timer: ReturnType<typeof setTimeout> }>()
    let nextId = 0
    let opened = false
    const failAll = (err: Error) => {
      for (const item of pending.values()) {
        clearTimeout(item.timer)
        item.reject(err)
      }
      pending.clear()
      if (!opened) {
        opened = true
        reject(err)
      }
    }
    ws.on('error', failAll)
    ws.on('close', () => failAll(new Error('CDP websocket closed')))
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { id?: number; result?: unknown; error?: { message?: string } }
        if (msg.id === undefined) return
        const item = pending.get(msg.id)
        if (!item) return
        pending.delete(msg.id)
        clearTimeout(item.timer)
        if (msg.error) item.reject(new Error(msg.error.message || 'CDP command failed'))
        else item.resolve(msg.result ?? {})
      } catch { /* ignore unrelated CDP events */ }
    })
    ws.on('open', () => {
      opened = true
      resolve({
        command<T = Record<string, unknown>>(method: string, params?: Record<string, unknown>): Promise<T> {
          return new Promise((done, failed) => {
            const id = ++nextId
            const timer = setTimeout(() => {
              pending.delete(id)
              failed(new Error(`CDP command timeout: ${method}`))
            }, commandTimeoutMs)
            pending.set(id, { resolve: done as (v: unknown) => void, reject: failed, timer })
            ws.send(JSON.stringify({ id, method, params }), (err) => {
              if (err) {
                clearTimeout(timer)
                pending.delete(id)
                failed(err)
              }
            })
          })
        },
        close() {
          try { ws.close() } catch { /* ignore */ }
        },
      })
    })
  })
}

function httpRequestJson<T>(url: string, method: 'GET' | 'PUT' = 'GET', timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, timeout: timeoutMs }, (res) => {
      if (res.statusCode !== 200) {
        res.resume()
        reject(new Error(`HTTP ${res.statusCode} for ${method} ${url}`))
        return
      }
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        if (!body.trim()) {
          resolve({} as T)
          return
        }
        try {
          resolve(JSON.parse(body) as T)
        } catch (err) {
          reject(err)
        }
      })
      res.on('error', reject)
    })
    req.on('error', reject)
    req.on('timeout', () => req.destroy(new Error(`Timeout fetching ${url}`)))
    req.end()
  })
}

function httpGetJson<T>(url: string, timeoutMs = 4000): Promise<T> {
  return httpRequestJson<T>(url, 'GET', timeoutMs)
}

async function openFreshPageTarget(port: number): Promise<{ id?: string; webSocketDebuggerUrl: string; created: boolean }> {
  try {
    const created = await httpRequestJson<{ id?: string; webSocketDebuggerUrl?: string }>(`http://127.0.0.1:${port}/json/new?about:blank`, 'PUT', 5000)
    if (created.webSocketDebuggerUrl) {
      return { id: created.id, webSocketDebuggerUrl: created.webSocketDebuggerUrl, created: true }
    }
  } catch { /* older Chrome or restricted endpoint falls back to /json/list */ }
  const pages = await httpGetJson<Array<{ id?: string; type: string; url?: string; webSocketDebuggerUrl?: string }>>(`http://127.0.0.1:${port}/json/list`)
  const pageTarget = pages.find((t) => t.type === 'page' && t.webSocketDebuggerUrl && !String(t.url ?? '').startsWith('devtools://'))
  if (!pageTarget?.webSocketDebuggerUrl) {
    throw new Error('浏览器未返回可用的 page target')
  }
  return { id: pageTarget.id, webSocketDebuggerUrl: pageTarget.webSocketDebuggerUrl, created: false }
}

async function closePageTarget(port: number, id?: string): Promise<void> {
  if (!id) return
  await new Promise<void>((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/json/close/${id}`, { timeout: 2000 }, (res) => {
      res.resume()
      resolve()
    })
    req.on('error', () => resolve())
    req.on('timeout', () => { req.destroy(); resolve() })
  })
}

function findPlaywrightChromium(cacheDir: string): string | null {
  if (!fs.existsSync(cacheDir)) return null
  try {
    const dirs = fs.readdirSync(cacheDir)
      .filter((name) => name.startsWith('chromium-'))
      .sort()
      .reverse()
    for (const dir of dirs) {
      const base = path.join(cacheDir, dir)
      const candidates = [
        path.join(base, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
        path.join(base, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        path.join(base, 'chrome-linux', 'chrome'),
        path.join(base, 'chrome-win', 'chrome.exe'),
      ]
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) return candidate
      }
    }
  } catch { /* ignore unreadable cache */ }
  return null
}

/** 按优先级查找本机或 CI 可用的 Chromium / Chrome 可执行文件。 */
export function findBrowserExecutable(explicitPath?: string): string | null {
  const envCandidates = [explicitPath, process.env.CHROME_BIN, process.env.CHROMIUM_BIN].filter((v): v is string => Boolean(v))
  for (const candidate of envCandidates) {
    if (fs.existsSync(candidate)) return candidate
  }

  const staticCandidates: string[] = process.platform === 'darwin'
    ? [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    ]
    : process.platform === 'win32'
      ? [
        path.join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
      ]
      : [
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/snap/bin/chromium',
      ]

  for (const candidate of staticCandidates) {
    if (fs.existsSync(candidate)) return candidate
  }

  const playwrightCache = process.platform === 'darwin'
    ? path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
    : path.join(os.homedir(), '.cache', 'ms-playwright')
  const pwChrome = findPlaywrightChromium(playwrightCache)
  if (pwChrome) return pwChrome

  const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
  const bins = process.platform === 'win32'
    ? ['chrome.exe', 'msedge.exe']
    : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']
  for (const dir of pathDirs) {
    for (const bin of bins) {
      const full = path.join(dir, bin)
      if (fs.existsSync(full)) return full
    }
  }
  return null
}

/** 查找本机已安装的 lite-browser CLI 可执行文件。 */
export function findLiteBrowserExecutable(explicitPath?: string): string | null {
  const direct = [explicitPath, process.env.LITE_BROWSER_BIN].filter((v): v is string => Boolean(v))
  for (const candidate of direct) {
    if (fs.existsSync(candidate)) return candidate
  }
  const homeBin = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'lite-browser.exe' : 'lite-browser')
  if (fs.existsSync(homeBin)) return homeBin
  const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
  const names = process.platform === 'win32' ? ['lite-browser.exe', 'lite-browser.cmd'] : ['lite-browser']
  for (const dir of pathDirs) {
    for (const name of names) {
      const full = path.join(dir, name)
      if (fs.existsSync(full)) return full
    }
  }
  return null
}

async function launchViaLiteBrowser(
  bin: string,
  initialUrl: string,
  profile: string | undefined,
  timeoutMs: number,
): Promise<{ port: number; close(): Promise<void> }> {
  const agentId = `agent-eyes-vg-${process.pid}-${Date.now().toString(36)}`
  const env = { ...process.env, LITE_BROWSER_AGENT: agentId }
  const openArgs = ['open', initialUrl, '--headless']
  if (profile) openArgs.push('--profile', profile)
  else openArgs.push('--temp')

  await execFileAsync(bin, openArgs, { encoding: 'utf8', timeout: timeoutMs, env, maxBuffer: 4 * 1024 * 1024 })
  const { stdout } = await execFileAsync(bin, ['status', '--json'], { encoding: 'utf8', timeout: 10_000, env })
  const status = parseVlmJson(stdout)
  const port = Number(status?.port)
  if (!Number.isFinite(port) || port <= 0) {
    await execFileAsync(bin, ['close'], { encoding: 'utf8', timeout: 10_000, env }).catch(() => {})
    throw new Error(`lite-browser 启动成功但未返回有效调试端口: ${stdout.slice(0, 300)}`)
  }
  return {
    port,
    async close() {
      await execFileAsync(bin, ['close'], { encoding: 'utf8', timeout: 10_000, env }).catch(() => {})
    },
  }
}

async function launchHeadlessChrome(browserPath: string, timeoutMs: number): Promise<{ proc: ChildProcess; port: number; userDataDir: string }> {
  const userDataDir = await mkdtemp(path.join(os.tmpdir(), 'agent-eyes-vg-'))
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-sync',
    '--use-mock-keychain',
    '--password-store=basic',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ]
  const proc = spawn(browserPath, args, { stdio: ['ignore', 'ignore', 'pipe'] })
  const port = await new Promise<number>((resolve, reject) => {
    let stderr = ''
    const timer = setTimeout(() => {
      reject(new Error(`Timed out starting headless Chrome (${browserPath}). stderr: ${stderr.slice(-400)}`))
    }, timeoutMs)
    proc.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`Headless Chrome exited early (code=${code}). stderr: ${stderr.slice(-400)}`))
    })
    proc.once('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
      const match = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//)
      if (match) {
        clearTimeout(timer)
        resolve(Number(match[1]))
      }
    })
  })
  return { proc, port, userDataDir }
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

async function evalValue<T>(cdp: CdpClient, expression: string): Promise<T> {
  const res = await cdp.command<{ result?: { value?: T }; exceptionDetails?: { text?: string; exception?: { description?: string } } }>(
    'Runtime.evaluate',
    { expression, returnByValue: true, awaitPromise: true },
  )
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Runtime.evaluate failed')
  }
  return res.result?.value as T
}

async function waitForPageReady(cdp: CdpClient, waitFor: string | undefined, waitMs: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const ready = await evalValue<boolean>(
      cdp,
      `document.readyState === 'complete' && (${waitFor ? `Boolean(document.querySelector(${JSON.stringify(waitFor)}))` : 'true'})`,
    )
    if (ready) break
    await sleep(120)
  }
  if (waitFor) {
    const exists = await evalValue<boolean>(cdp, `Boolean(document.querySelector(${JSON.stringify(waitFor)}))`)
    if (!exists) {
      throw new Error(`Timed out waiting for selector "${waitFor}"`)
    }
  }
  if (waitMs > 0) await sleep(waitMs)
}

function sanitizeFileSlug(route: string): string {
  const cleaned = route.replace(/^\/+/, '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
  return cleaned || 'index'
}

/** 调用本机 mlx-vlm-kit (`vlm ui-review`) 做第二道离线视觉复核。 */
export async function runVlmUiReview(
  screenshotPath: string,
  options: {
    mode: VisualGateVlmMode
    vlmBin?: string
    context?: string
    criteria?: string
    zoom?: number
    timeoutMs?: number
  },
): Promise<VisualGateVlmResult> {
  if (options.mode === 'off') {
    return { status: 'skipped', reason: 'vlm=off', findings: [] }
  }
  const bin = options.vlmBin || 'vlm'
  const zoom = options.zoom ?? 0
  const args = ['ui-review', screenshotPath, '--fail-on-issues', '--json', '--zoom', String(zoom)]
  if (options.context) args.push('--context', options.context)
  if (options.criteria) args.push('--criteria', options.criteria)
  const cmdLabel = [bin, ...args].join(' ')

  try {
    const { stdout } = await execFileAsync(bin, args, {
      encoding: 'utf8',
      timeout: options.timeoutMs ?? 120_000,
      maxBuffer: 4 * 1024 * 1024,
    })
    const parsed = parseVlmJson(stdout)
    const findings = extractVlmFindings(parsed)
    return {
      status: findings.length > 0 ? 'failed' : 'passed',
      command: cmdLabel,
      findings,
      raw: parsed ?? stdout.trim(),
    }
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string; code?: string | number }
    if (e.code === 'ENOENT') {
      if (options.mode === 'auto') {
        return { status: 'skipped', command: cmdLabel, reason: `${bin} 未安装，auto 模式跳过离线 VLM 复核`, findings: [] }
      }
      return {
        status: 'failed',
        command: cmdLabel,
        reason: `${bin} 未找到（vlm=required）`,
        findings: [`缺少本地 VLM 命令 "${bin}"（请安装 mlx-vlm-kit 或改用 --vlm=auto）`],
      }
    }
    const rawOut = String(e.stdout || e.stderr || e.message || '').trim()
    const parsed = parseVlmJson(rawOut)
    const findings = extractVlmFindings(parsed)
    return {
      status: 'failed',
      command: cmdLabel,
      reason: e.message || 'vlm ui-review failed',
      findings: findings.length > 0 ? findings : [rawOut.slice(0, 400) || 'vlm ui-review returned non-zero exit code'],
      raw: parsed ?? rawOut,
    }
  }
}

function parseVlmJson(text: string): Record<string, unknown> | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed) as Record<string, unknown>
  } catch {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>
      } catch { return null }
    }
    return null
  }
}

function extractVlmFindings(parsed: Record<string, unknown> | null): string[] {
  if (!parsed) return []
  const list = parsed.findings ?? parsed.issues ?? parsed.problems
  if (Array.isArray(list)) {
    return list
      .map((item) => {
        if (typeof item === 'string') return item.trim()
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>
          return String(obj.summary ?? obj.issue ?? obj.message ?? obj.description ?? JSON.stringify(obj)).trim()
        }
        return ''
      })
      .filter(Boolean)
  }
  if (parsed.ok === false || parsed.passed === false || parsed.verdict === 'fail') {
    const msg = String(parsed.summary ?? parsed.reason ?? parsed.verdict ?? 'VLM 判定不通过').trim()
    return [msg]
  }
  return []
}

/** 运行完整的真实浏览器 UI 视觉门禁。 */
export async function runVisualGate(options: VisualGateOptions): Promise<VisualGateReport> {
  const baseUrl = options.baseUrl.replace(/\/+$/, '')
  const routes = options.routes && options.routes.length > 0 ? options.routes : ['/']
  const themes: VisualGateTheme[] = options.themes && options.themes.length > 0 ? options.themes : ['dark', 'light']
  const viewport = options.viewport ?? { width: 1440, height: 900 }
  const waitMs = options.waitMs ?? 350
  const timeoutMs = options.timeoutMs ?? 20_000
  const vlmMode: VisualGateVlmMode = options.vlm ?? 'off'
  const autoHover = options.autoHover ?? true
  const maxAutoHover = options.maxAutoHover ?? 6
  const requestedDriver: VisualGateDriver = options.driver ?? 'auto'

  const liteBin = findLiteBrowserExecutable(options.liteBrowserBin)
  let activeDriver: 'lite-browser' | 'cdp'
  if (requestedDriver === 'lite-browser') {
    if (!liteBin) throw new Error('指定了 --driver lite-browser，但本机未找到 lite-browser 可执行文件。')
    activeDriver = 'lite-browser'
  } else if (requestedDriver === 'cdp' || (requestedDriver === 'auto' && options.chromePath && !options.profile)) {
    activeDriver = 'cdp'
  } else {
    activeDriver = liteBin ? 'lite-browser' : 'cdp'
  }

  let browserLabel = ''
  let port = 0
  let cleanupBrowser: () => Promise<void>

  let screenshotDir = options.outDir ? path.resolve(options.outDir) : undefined
  if (!screenshotDir && vlmMode !== 'off') {
    screenshotDir = await mkdtemp(path.join(os.tmpdir(), 'agent-eyes-vg-shots-'))
  }
  if (screenshotDir) {
    await mkdir(screenshotDir, { recursive: true })
  }

  const firstRoute = routes[0].startsWith('/') ? routes[0] : `/${routes[0]}`
  if (activeDriver === 'lite-browser') {
    browserLabel = liteBin!
    const session = await launchViaLiteBrowser(liteBin!, `${baseUrl}${firstRoute}`, options.profile, timeoutMs)
    port = session.port
    cleanupBrowser = session.close
  } else {
    const browserPath = findBrowserExecutable(options.chromePath)
    if (!browserPath) {
      throw new Error('未找到可用的 lite-browser 或 Chrome / Chromium 浏览器，请安装 lite-browser / Chrome 或设置 CHROME_BIN。')
    }
    browserLabel = browserPath
    const launched = await launchHeadlessChrome(browserPath, timeoutMs)
    port = launched.port
    cleanupBrowser = async () => {
      try { launched.proc.kill('SIGTERM') } catch { /* ignore */ }
      await sleep(150)
      try { launched.proc.kill('SIGKILL') } catch { /* ignore */ }
      await rm(launched.userDataDir, { recursive: true, force: true }).catch(() => {})
    }
  }

  const results: VisualGatePageResult[] = []

  try {
    for (const theme of themes) {
      for (const route of routes) {
        const normalizedRoute = route.startsWith('/') ? route : `/${route}`
        const targetUrl = `${baseUrl}${normalizedRoute}`
        const pageTarget = await openFreshPageTarget(port)
        const cdp = await connectCdp(pageTarget.webSocketDebuggerUrl, timeoutMs)
        try {
          await cdp.command('Page.enable')
          await cdp.command('Network.enable')
          await cdp.command('Emulation.setDeviceMetricsOverride', {
            width: viewport.width,
            height: viewport.height,
            deviceScaleFactor: 1,
            mobile: viewport.width < 640,
          })
          await cdp.command('Emulation.setEmulatedMedia', {
            features: [
              { name: 'prefers-color-scheme', value: theme },
              { name: 'prefers-reduced-motion', value: 'reduce' },
            ],
          })

          // 在文档首帧前注入主题 storage / attribute，避免首帧闪烁与过渡中采到中间态颜色
          const initLines: string[] = []
          if (options.themeStorageKey) {
            initLines.push(`try { localStorage.setItem(${JSON.stringify(options.themeStorageKey)}, ${JSON.stringify(theme)}); } catch {}`)
          }
          if (options.themeAttr) {
            initLines.push(`document.documentElement.setAttribute(${JSON.stringify(options.themeAttr)}, ${JSON.stringify(theme)});`)
          }
          const scriptHandle = initLines.length > 0
            ? await cdp.command<{ identifier?: string }>('Page.addScriptToEvaluateOnNewDocument', { source: initLines.join('\n') })
            : null

          if (options.cookies && options.cookies.length > 0) {
            const parsedOrigin = new URL(targetUrl)
            for (const cookie of options.cookies) {
              await cdp.command('Network.setCookie', {
                name: cookie.name,
                value: cookie.value,
                url: parsedOrigin.origin,
                domain: cookie.domain,
                path: cookie.path ?? '/',
              })
            }
          }

          await cdp.command('Page.navigate', { url: targetUrl })
          await waitForPageReady(cdp, options.waitFor, waitMs, timeoutMs)
          if (options.themeAttr) {
            await evalValue(cdp, `document.documentElement.setAttribute(${JSON.stringify(options.themeAttr)}, ${JSON.stringify(theme)})`)
            await sleep(80)
          }

          const defaultIssues = await evalValue<VisualGateIssue[]>(
            cdp,
            buildVisualAuditScript({ ...options.audit, mode: 'default' }),
          )
          const allIssues: VisualGateIssue[] = [...defaultIssues]
          const seenKeys = new Set(defaultIssues.map((i) => `${i.rule}|${i.selector ?? ''}|${i.text ?? ''}`))

          // 悬停实测：通过真实 CDP mouseMoved 捕获 hover 才出现的同色块/低对比度/裁切问题
          const hoverTargets = await evalValue<Array<{ label: string; x: number; y: number }>>(
            cdp,
            buildHoverTargetsScript(options.hoverSelectors ?? [], autoHover, maxAutoHover),
          )
          for (const target of hoverTargets) {
            await cdp.command('Input.dispatchMouseEvent', {
              type: 'mouseMoved',
              x: target.x,
              y: target.y,
              pointerType: 'mouse',
            })
            await sleep(50)
            const hoverIssues = await evalValue<VisualGateIssue[]>(
              cdp,
              buildVisualAuditScript({ ...options.audit, mode: 'hover' }),
            )
            for (const issue of hoverIssues) {
              const key = `${issue.rule}|${issue.selector ?? ''}|${issue.text ?? ''}`
              if (!seenKeys.has(key)) {
                seenKeys.add(key)
                allIssues.push({ ...issue, phase: `hover:${target.label}` })
              }
            }
          }
          // 复位鼠标，避免截图停在某个按钮 hover 态
          await cdp.command('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0, pointerType: 'mouse' })
          await sleep(40)

          let screenshotPath: string | undefined
          if (screenshotDir || allIssues.length > 0) {
            const dir = screenshotDir ?? await mkdtemp(path.join(os.tmpdir(), 'agent-eyes-vg-fail-'))
            screenshotPath = path.join(dir, `visual-gate-${theme}-${sanitizeFileSlug(normalizedRoute)}.png`)
            const shot = await cdp.command<{ data: string }>('Page.captureScreenshot', { format: 'png' })
            await writeFile(screenshotPath, Buffer.from(shot.data, 'base64'))
          }

          let vlmResult: VisualGateVlmResult | undefined
          if (vlmMode !== 'off' && screenshotPath) {
            vlmResult = await runVlmUiReview(screenshotPath, {
              mode: vlmMode,
              vlmBin: options.vlmBin,
              context: options.vlmContext ?? `路由 ${normalizedRoute}（${theme} 主题）UI 视觉门禁复核`,
              criteria: options.vlmCriteria,
              zoom: options.vlmZoom,
            })
            if (vlmResult.status === 'failed') {
              for (const finding of vlmResult.findings) {
                allIssues.push({
                  rule: 'vlm-ui-review',
                  phase: 'vlm',
                  message: `VLM 视觉复核发现问题: ${finding}`,
                })
              }
            }
          }

          if (scriptHandle?.identifier) {
            await cdp.command('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptHandle.identifier }).catch(() => {})
          }

          results.push({
            route: normalizedRoute,
            url: targetUrl,
            theme,
            screenshot: screenshotPath,
            issues: allIssues,
            hoverChecked: hoverTargets.length,
            vlm: vlmResult,
          })
        } finally {
          cdp.close()
          if (pageTarget.created) {
            await closePageTarget(port, pageTarget.id)
          }
        }
      }
    }
  } finally {
    await cleanupBrowser()
  }

  const totalIssues = results.reduce((sum, r) => sum + r.issues.length, 0)
  const report: VisualGateReport = {
    ok: totalIssues === 0,
    baseUrl,
    viewport,
    driver: activeDriver,
    browser: browserLabel,
    vlmMode,
    totalIssues,
    results,
  }
  if (options.outDir) {
    await writeFile(path.join(path.resolve(options.outDir), 'visual-gate-report.json'), JSON.stringify(report, null, 2))
  }
  return report
}
