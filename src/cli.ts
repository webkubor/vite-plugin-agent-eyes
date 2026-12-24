#!/usr/bin/env node
/**
 * agent-eyes CLI：把真实浏览器 UI 视觉门禁开放给任意前端 / 桌面 / CI 流水线。
 * 用法：
 *   npx agent-eyes visual-gate --url http://127.0.0.1:4173 --routes /,/about --themes dark,light
 *   npx agent-eyes visual-gate --start-cmd "pnpm preview --port 4173" --url http://127.0.0.1:4173 --vlm auto
 */
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  formatVisualGateReport,
  type VisualGateCookie,
  type VisualGateDriver,
  type VisualGateTheme,
  type VisualGateVlmMode,
  type VisualGateVlmProvider,
} from './visual-gate-audit.js'
import { runVisualGate } from './visual-gate.js'

interface ParsedCli {
  command: string
  url?: string
  routes: string[]
  themes: VisualGateTheme[]
  viewport: { width: number; height: number }
  themeStorageKey?: string
  themeAttr?: string
  cookies: VisualGateCookie[]
  waitFor?: string
  waitMs: number
  hoverSelectors: string[]
  autoHover: boolean
  navSelector?: string
  maxNavSaturation?: number
  headerSelector?: string
  minContrast: number
  outDir?: string
  vlm: VisualGateVlmMode
  vlmProvider: VisualGateVlmProvider
  vlmModel?: string
  vlmBaseUrl?: string
  vlmApiKey?: string
  vlmFast: boolean
  vlmBin?: string
  vlmContext?: string
  vlmCriteria?: string
  vlmZoom?: number
  driver: VisualGateDriver
  profile?: string
  liteBrowserBin?: string
  chromePath?: string
  startCmd?: string
  readyUrl?: string
  startTimeoutSec: number
  json: boolean
  help: boolean
}

function printHelp(): void {
  console.log(`agent-eyes visual-gate — 真实浏览器 UI 视觉门禁（对比度 / 按钮几何 / 悬停态 / 可选本地 VLM 复核）

用法:
  agent-eyes visual-gate --url <base-url> [选项]

常用选项:
  --url <url>                 目标站点根地址（必填，例如 http://127.0.0.1:4173）
  --routes <r1,r2>            逗号分隔路由列表（默认 /）
  --themes <dark,light>       待测主题列表（默认 dark,light）
  --viewport <WxH>            视口尺寸（默认 1440x900）
  --theme-storage-key <key>   写入 localStorage 的主题键名（如 guild-theme）
  --theme-attr <attr>         写入 <html> 的主题属性名（如 data-theme）
  --cookie <name=value>       注入登录态 Cookie（可重复传参）
  --wait-for <selector>       导航后等待该 CSS 选择器出现
  --wait-ms <ms>              就绪后额外稳定等待毫秒数（默认 350）
  --hover <selector>          显式悬停测试目标（可重复传参）
  --no-auto-hover             关闭自动悬停抽样
  --nav-selector <selector>   启用中性导航信号色泄漏检查
  --max-nav-sat <0..1>        中性导航最高允许 HSL 饱和度（默认 0.30）
  --header-selector <sel>     启用单行卡片头折行检查
  --min-contrast <num>        最低 WCAG 对比度阈值（默认 3.0）
  --out-dir <dir>             保存截图与 visual-gate-report.json 的目录
  --vlm [off|auto|required]   第二道视觉复核开关（默认 off）
  --vlm-provider <mode>       VLM 后端：auto | local | gemini | openai（默认 auto：有云端 Key 走并发 Flash，否则走本机 vlm --fast）
  --vlm-model <model>         云端视觉模型名（gemini 默认 gemini-2.5-flash；openai 默认 gpt-4o-mini）
  --vlm-base-url <url>        自定义云端多模态接口地址（兼容本地网关 / Qwen-VL / 方舟等）
  --vlm-api-key <key>         云端 API Key（建议改用环境变量 GEMINI_API_KEY / VLM_API_KEY）
  --no-vlm-fast               关闭本机 vlm --fast 单轮模式（改跑完整 3 轮复核）
  --vlm-context <text>        传给视觉复核的页面背景说明
  --vlm-criteria <text>       传给视觉复核的验收标准
  --vlm-zoom <num>            传给本机 vlm ui-review 的放大倍数（默认 0，整图快速复核）
  --driver <auto|lite-browser|cdp>  浏览器驱动（默认 auto：本机有 lite-browser 优先用之，云端回退直连 CDP）
  --profile <name>            lite-browser 持久化 profile 名（复用已登录会话，默认临时会话）
  --lite-browser-bin <path>   显式指定 lite-browser 路径（或设 LITE_BROWSER_BIN）
  --chrome <path>             显式指定 Chrome / Chromium 路径（或设 CHROME_BIN）
  --start-cmd <cmd>           审计前自动启动预览服务，结束后自动清理进程组
  --ready-url <url>           服务就绪探活地址（默认同 --url）
  --start-timeout <sec>       服务启动等待超时秒数（默认 45）
  --json                      以 JSON 输出完整报告
  -h, --help                  显示帮助`)
}

export function parseVisualGateArgs(argv: string[]): ParsedCli {
  const result: ParsedCli = {
    command: 'visual-gate',
    routes: ['/'],
    themes: ['dark', 'light'],
    viewport: { width: 1440, height: 900 },
    cookies: [],
    waitMs: 350,
    hoverSelectors: [],
    autoHover: true,
    minContrast: 3.0,
    vlm: 'off',
    vlmProvider: 'auto',
    vlmFast: true,
    driver: 'auto',
    startTimeoutSec: 45,
    json: false,
    help: false,
  }

  let idx = 0
  if (argv[0] && !argv[0].startsWith('-')) {
    result.command = argv[0]
    idx = 1
  }

  const nextVal = (flag: string): string => {
    const val = argv[++idx]
    if (val === undefined) throw new Error(`参数 ${flag} 缺少值`)
    return val
  }

  for (; idx < argv.length; idx++) {
    const arg = argv[idx]
    if (arg === '-h' || arg === '--help') { result.help = true; continue }
    if (arg === '--json') { result.json = true; continue }
    if (arg === '--no-auto-hover') { result.autoHover = false; continue }
    if (arg === '--url') { result.url = nextVal(arg); continue }
    if (arg === '--routes') {
      result.routes = nextVal(arg).split(',').map((s) => s.trim()).filter(Boolean)
      continue
    }
    if (arg === '--themes') {
      const items = nextVal(arg).split(',').map((s) => s.trim()).filter(Boolean)
      for (const t of items) {
        if (t !== 'dark' && t !== 'light') throw new Error(`无效主题 "${t}"，仅支持 dark 或 light`)
      }
      result.themes = items as VisualGateTheme[]
      continue
    }
    if (arg === '--viewport') {
      const raw = nextVal(arg)
      const m = /^(\d+)x(\d+)$/i.exec(raw)
      if (!m) throw new Error(`无效视口尺寸 "${raw}"，应为 WxH 如 1440x900`)
      result.viewport = { width: Number(m[1]), height: Number(m[2]) }
      continue
    }
    if (arg === '--theme-storage-key') { result.themeStorageKey = nextVal(arg); continue }
    if (arg === '--theme-attr') { result.themeAttr = nextVal(arg); continue }
    if (arg === '--cookie') {
      const raw = nextVal(arg)
      const eq = raw.indexOf('=')
      if (eq <= 0) throw new Error(`无效 Cookie "${raw}"，应为 name=value`)
      result.cookies.push({ name: raw.slice(0, eq), value: raw.slice(eq + 1) })
      continue
    }
    if (arg === '--wait-for') { result.waitFor = nextVal(arg); continue }
    if (arg === '--wait-ms') { result.waitMs = Number(nextVal(arg)); continue }
    if (arg === '--hover') { result.hoverSelectors.push(nextVal(arg)); continue }
    if (arg === '--nav-selector') { result.navSelector = nextVal(arg); continue }
    if (arg === '--max-nav-sat') { result.maxNavSaturation = Number(nextVal(arg)); continue }
    if (arg === '--header-selector') { result.headerSelector = nextVal(arg); continue }
    if (arg === '--min-contrast') { result.minContrast = Number(nextVal(arg)); continue }
    if (arg === '--out-dir') { result.outDir = nextVal(arg); continue }
    if (arg === '--vlm') {
      const next = argv[idx + 1]
      if (!next || next.startsWith('-')) {
        result.vlm = 'required'
      } else {
        idx++
        if (next !== 'off' && next !== 'auto' && next !== 'required') {
          throw new Error(`无效 --vlm 模式 "${next}"，可选 off | auto | required`)
        }
        result.vlm = next
      }
      continue
    }
    if (arg.startsWith('--vlm=')) {
      const mode = arg.slice('--vlm='.length)
      if (mode !== 'off' && mode !== 'auto' && mode !== 'required') {
        throw new Error(`无效 --vlm 模式 "${mode}"，可选 off | auto | required`)
      }
      result.vlm = mode
      continue
    }
    if (arg === '--vlm-provider') {
      const p = nextVal(arg)
      if (p !== 'auto' && p !== 'local' && p !== 'gemini' && p !== 'openai') {
        throw new Error(`无效 --vlm-provider "${p}"，可选 auto | local | gemini | openai`)
      }
      result.vlmProvider = p
      continue
    }
    if (arg === '--vlm-model') { result.vlmModel = nextVal(arg); continue }
    if (arg === '--vlm-base-url') { result.vlmBaseUrl = nextVal(arg); continue }
    if (arg === '--vlm-api-key') { result.vlmApiKey = nextVal(arg); continue }
    if (arg === '--no-vlm-fast') { result.vlmFast = false; continue }
    if (arg === '--vlm-bin') { result.vlmBin = nextVal(arg); continue }
    if (arg === '--vlm-context') { result.vlmContext = nextVal(arg); continue }
    if (arg === '--vlm-criteria') { result.vlmCriteria = nextVal(arg); continue }
    if (arg === '--vlm-zoom') { result.vlmZoom = Number(nextVal(arg)); continue }
    if (arg === '--driver') {
      const d = nextVal(arg)
      if (d !== 'auto' && d !== 'lite-browser' && d !== 'cdp') {
        throw new Error(`无效 --driver "${d}"，可选 auto | lite-browser | cdp`)
      }
      result.driver = d
      continue
    }
    if (arg === '--profile') { result.profile = nextVal(arg); continue }
    if (arg === '--lite-browser-bin') { result.liteBrowserBin = nextVal(arg); continue }
    if (arg === '--chrome') { result.chromePath = nextVal(arg); continue }
    if (arg === '--start-cmd') { result.startCmd = nextVal(arg); continue }
    if (arg === '--ready-url') { result.readyUrl = nextVal(arg); continue }
    if (arg === '--start-timeout') { result.startTimeoutSec = Number(nextVal(arg)); continue }
    throw new Error(`未知参数: ${arg}`)
  }

  return result
}

function probeUrl(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const client = url.startsWith('https:') ? https : http
    const req = client.get(url, { timeout: 1500 }, (res) => {
      res.resume()
      resolve((res.statusCode ?? 500) < 500)
    })
    req.on('error', () => resolve(false))
    req.on('timeout', () => { req.destroy(); resolve(false) })
  })
}

async function waitForReadyUrl(url: string, timeoutSec: number, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + timeoutSec * 1000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`--start-cmd 进程提前退出 (exit=${child.exitCode})`)
    }
    if (await probeUrl(url)) return
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`等待服务就绪超时 (${timeoutSec}s): ${url}`)
}

async function killServerGroup(child: ChildProcess | null): Promise<void> {
  if (!child || child.pid === undefined) return
  const pid = child.pid
  try {
    if (process.platform !== 'win32') process.kill(-pid, 'SIGTERM')
    else child.kill('SIGTERM')
  } catch { /* ignore */ }
  await new Promise((r) => setTimeout(r, 300))
  try {
    if (process.platform !== 'win32') process.kill(-pid, 'SIGKILL')
    else child.kill('SIGKILL')
  } catch { /* ignore */ }
}

async function main(): Promise<void> {
  let parsed: ParsedCli
  try {
    parsed = parseVisualGateArgs(process.argv.slice(2))
  } catch (err) {
    console.error(`[agent-eyes] ${(err as Error).message}`)
    process.exit(2)
  }

  if (parsed.help || parsed.command === 'help') {
    printHelp()
    process.exit(0)
  }
  if (parsed.command !== 'visual-gate') {
    console.error(`[agent-eyes] 未知子命令 "${parsed.command}"，目前支持: visual-gate`)
    process.exit(2)
  }
  if (!parsed.url) {
    console.error('[agent-eyes] 缺少必填参数 --url <base-url>')
    printHelp()
    process.exit(2)
  }

  let serverProc: ChildProcess | null = null
  try {
    if (parsed.startCmd) {
      serverProc = spawn(parsed.startCmd, {
        shell: true,
        detached: process.platform !== 'win32',
        stdio: 'ignore',
      })
      await waitForReadyUrl(parsed.readyUrl ?? parsed.url, parsed.startTimeoutSec, serverProc)
    }

    const report = await runVisualGate({
      baseUrl: parsed.url,
      routes: parsed.routes,
      themes: parsed.themes,
      viewport: parsed.viewport,
      themeStorageKey: parsed.themeStorageKey,
      themeAttr: parsed.themeAttr,
      cookies: parsed.cookies,
      waitFor: parsed.waitFor,
      waitMs: parsed.waitMs,
      hoverSelectors: parsed.hoverSelectors,
      autoHover: parsed.autoHover,
      outDir: parsed.outDir,
      audit: {
        minContrast: parsed.minContrast,
        navSelector: parsed.navSelector,
        maxNavSaturation: parsed.maxNavSaturation,
        singleRowHeaderSelector: parsed.headerSelector,
      },
      vlm: parsed.vlm,
      vlmProvider: parsed.vlmProvider,
      vlmModel: parsed.vlmModel,
      vlmBaseUrl: parsed.vlmBaseUrl,
      vlmApiKey: parsed.vlmApiKey,
      vlmFast: parsed.vlmFast,
      vlmBin: parsed.vlmBin,
      vlmContext: parsed.vlmContext,
      vlmCriteria: parsed.vlmCriteria,
      vlmZoom: parsed.vlmZoom,
      driver: parsed.driver,
      profile: parsed.profile,
      liteBrowserBin: parsed.liteBrowserBin,
      chromePath: parsed.chromePath,
    })

    if (parsed.json) {
      console.log(JSON.stringify(report, null, 2))
    } else {
      console.log(formatVisualGateReport(report))
    }
    await killServerGroup(serverProc)
    process.exit(report.ok ? 0 : 1)
  } catch (err) {
    console.error(`[agent-eyes:visual-gate] 执行失败: ${(err as Error).message}`)
    await killServerGroup(serverProc)
    process.exit(2)
  }
}

function isDirectEntry(): boolean {
  const argv1 = process.argv[1]
  if (!argv1) return false
  try {
    return fs.realpathSync(argv1) === fs.realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return path.resolve(argv1) === path.resolve(fileURLToPath(import.meta.url))
  }
}

if (isDirectEntry()) {
  void main()
}
