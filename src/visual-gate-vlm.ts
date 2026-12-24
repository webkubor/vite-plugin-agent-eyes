/**
 * 第二道 UI 视觉复核引擎（零新增运行时依赖，原生 Node fetch + execFile）。
 * 支持三种 provider：
 * - local：调用本机 mlx-vlm-kit (`vlm ui-review ... --fast`)，多张截图单进程复用模型权重；
 * - gemini：调用 Gemini Flash REST API（默认 gemini-2.5-flash），多图并发 2–4s 出结论；
 * - openai：调用任意 OpenAI 兼容多模态接口（含本地网关 / Qwen-VL-Flash / 火山方舟等），多图并发。
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import type { VisualGateVlmMode, VisualGateVlmProvider, VisualGateVlmResult } from './visual-gate-audit.js'

const execFileAsync = promisify(execFile)

export interface VlmReviewTarget {
  screenshotPath: string
  context?: string
}

export interface VlmReviewOptions {
  mode: VisualGateVlmMode
  provider?: VisualGateVlmProvider
  vlmBin?: string
  vlmFast?: boolean
  context?: string
  criteria?: string
  zoom?: number
  apiKey?: string
  baseUrl?: string
  model?: string
  timeoutMs?: number
}

const DEFAULT_GEMINI_BASE = 'https://generativelanguage.googleapis.com'
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash'
const DEFAULT_OPENAI_BASE = 'https://api.openai.com/v1'
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini'

export function parseVlmJson(text: string): Record<string, unknown> | null {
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

export function extractVlmFindings(parsed: Record<string, unknown> | null): string[] {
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
  if (parsed.ok === false || parsed.passed === false || parsed.verdict === 'fail' || parsed.status === 'ISSUES_FOUND') {
    const msg = String(parsed.summary ?? parsed.reason ?? parsed.verdict ?? 'VLM 判定不通过').trim()
    return [msg]
  }
  return []
}

function buildCloudPrompt(context?: string, criteria?: string): string {
  return [
    'You are a strict UI visual QA gate. Inspect this rendered application screenshot ONLY for concrete, unmistakable visual defects visible in the image:',
    '1) Text clipped, truncated mid-word, or overflowing its button/container.',
    '2) Overlapping controls, broken layout, or orphan icons wrapped onto an unintended line.',
    '3) Unreadable contrast (e.g. same-color text on background, invisible button label).',
    '4) Broken images or unstyled native browser gray controls on a dark theme.',
    'Do NOT invent stylistic nitpicks or complain about intentional responsive/secondary button size differences.',
    context ? `Page context: ${context}` : '',
    criteria ? `Acceptance criteria: ${criteria}` : '',
    'Reply ONLY with strict JSON: {"status":"PASS"|"ISSUES_FOUND","findings":[{"issue":"concise description with exact visible text/location"}]}',
    'If there are no unmistakable defects, return {"status":"PASS","findings":[]}.',
  ].filter(Boolean).join('\n')
}

export function resolveVlmProvider(options: VlmReviewOptions): 'local' | 'gemini' | 'openai' {
  const requested = options.provider ?? 'auto'
  if (requested !== 'auto') return requested
  if (options.vlmBin) return 'local'
  const geminiKey = options.apiKey || process.env.GEMINI_API_KEY
  if (geminiKey && !options.baseUrl && !process.env.VLM_BASE_URL) return 'gemini'
  const openaiKey = options.apiKey || process.env.VLM_API_KEY || process.env.OPENAI_API_KEY
  const openaiBase = options.baseUrl || process.env.VLM_BASE_URL || process.env.OPENAI_BASE_URL
  if (openaiKey && openaiBase) return 'openai'
  if (geminiKey) return 'gemini'
  return 'local'
}

async function reviewOneGemini(target: VlmReviewTarget, options: VlmReviewOptions): Promise<VisualGateVlmResult> {
  const apiKey = options.apiKey || process.env.GEMINI_API_KEY || process.env.VLM_API_KEY
  const model = options.model || process.env.VLM_MODEL || DEFAULT_GEMINI_MODEL
  const baseUrl = (options.baseUrl || process.env.GEMINI_BASE_URL || process.env.VLM_BASE_URL || DEFAULT_GEMINI_BASE).replace(/\/+$/, '')
  const cmdLabel = `gemini:${model}`

  if (!apiKey) {
    if (options.mode === 'auto') {
      return { status: 'skipped', provider: 'gemini', command: cmdLabel, reason: '未配置 GEMINI_API_KEY，auto 模式跳过云端复核', findings: [] }
    }
    return { status: 'failed', provider: 'gemini', command: cmdLabel, reason: '缺少 GEMINI_API_KEY', findings: ['缺少 GEMINI_API_KEY（或传 --vlm-api-key）'] }
  }

  const base64 = (await readFile(target.screenshotPath)).toString('base64')
  const endpoint = `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000)

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{
          parts: [
            { text: buildCloudPrompt(target.context ?? options.context, options.criteria) },
            { inline_data: { mime_type: 'image/png', data: base64 } },
          ],
        }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 300,
          responseMimeType: 'application/json',
        },
      }),
    })
    const bodyText = await res.text()
    if (!res.ok) {
      return {
        status: 'failed',
        provider: 'gemini',
        command: cmdLabel,
        reason: `Gemini API HTTP ${res.status}`,
        findings: [`Gemini API 错误 (${res.status}): ${bodyText.slice(0, 240)}`],
      }
    }
    const envelope = parseVlmJson(bodyText) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> } | null
    const modelText = envelope?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
    const parsed = parseVlmJson(modelText)
    const findings = extractVlmFindings(parsed)
    return {
      status: findings.length > 0 ? 'failed' : 'passed',
      provider: 'gemini',
      command: cmdLabel,
      findings,
      raw: parsed ?? modelText,
    }
  } catch (err) {
    return {
      status: 'failed',
      provider: 'gemini',
      command: cmdLabel,
      reason: (err as Error).message,
      findings: [`Gemini 请求失败: ${(err as Error).message}`],
    }
  } finally {
    clearTimeout(timer)
  }
}

async function reviewOneOpenAi(target: VlmReviewTarget, options: VlmReviewOptions): Promise<VisualGateVlmResult> {
  const apiKey = options.apiKey || process.env.VLM_API_KEY || process.env.OPENAI_API_KEY
  const model = options.model || process.env.VLM_MODEL || DEFAULT_OPENAI_MODEL
  const baseUrl = (options.baseUrl || process.env.VLM_BASE_URL || process.env.OPENAI_BASE_URL || DEFAULT_OPENAI_BASE).replace(/\/+$/, '')
  const cmdLabel = `openai:${model}`

  if (!apiKey) {
    if (options.mode === 'auto') {
      return { status: 'skipped', provider: 'openai', command: cmdLabel, reason: '未配置 VLM_API_KEY / OPENAI_API_KEY，auto 模式跳过云端复核', findings: [] }
    }
    return { status: 'failed', provider: 'openai', command: cmdLabel, reason: '缺少 VLM_API_KEY', findings: ['缺少 VLM_API_KEY / OPENAI_API_KEY'] }
  }

  const base64 = (await readFile(target.screenshotPath)).toString('base64')
  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 30_000)

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 300,
        response_format: { type: 'json_object' },
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: buildCloudPrompt(target.context ?? options.context, options.criteria) },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${base64}` } },
          ],
        }],
      }),
    })
    const bodyText = await res.text()
    if (!res.ok) {
      return {
        status: 'failed',
        provider: 'openai',
        command: cmdLabel,
        reason: `OpenAI VLM HTTP ${res.status}`,
        findings: [`OpenAI 兼容接口错误 (${res.status}): ${bodyText.slice(0, 240)}`],
      }
    }
    const envelope = parseVlmJson(bodyText) as { choices?: Array<{ message?: { content?: string } }> } | null
    const modelText = envelope?.choices?.[0]?.message?.content ?? ''
    const parsed = parseVlmJson(modelText)
    const findings = extractVlmFindings(parsed)
    return {
      status: findings.length > 0 ? 'failed' : 'passed',
      provider: 'openai',
      command: cmdLabel,
      findings,
      raw: parsed ?? modelText,
    }
  } catch (err) {
    return {
      status: 'failed',
      provider: 'openai',
      command: cmdLabel,
      reason: (err as Error).message,
      findings: [`OpenAI 兼容接口请求失败: ${(err as Error).message}`],
    }
  } finally {
    clearTimeout(timer)
  }
}

async function runLocalBatch(targets: VlmReviewTarget[], options: VlmReviewOptions): Promise<VisualGateVlmResult[]> {
  const bin = options.vlmBin || 'vlm'
  const zoom = options.zoom ?? 0
  const useFast = options.vlmFast ?? true
  const imageArgs = targets.map((t) => t.screenshotPath)

  const buildArgs = (paths: string[], withFast: boolean) => {
    const args = ['ui-review', ...paths, '--fail-on-issues', '--json', '--zoom', String(zoom)]
    if (withFast) args.push('--fast')
    if (options.context) args.push('--context', options.context)
    if (options.criteria) args.push('--criteria', options.criteria)
    return args
  }

  const runExec = async (args: string[]) => execFileAsync(bin, args, {
    encoding: 'utf8',
    timeout: options.timeoutMs ?? 120_000,
    maxBuffer: 4 * 1024 * 1024,
  })

  const parseBatchOrSingle = (rawText: string, cmdLabel: string, fallbackFail: boolean): VisualGateVlmResult[] => {
    const parsed = parseVlmJson(rawText)
    if (parsed && Array.isArray(parsed.results) && parsed.results.length === targets.length) {
      return parsed.results.map((item) => {
        const obj = (item && typeof item === 'object') ? (item as Record<string, unknown>) : null
        const findings = extractVlmFindings(obj)
        return {
          status: findings.length > 0 ? 'failed' : 'passed',
          provider: 'local',
          command: cmdLabel,
          findings,
          raw: obj ?? item,
        }
      })
    }
    const findings = extractVlmFindings(parsed)
    const status = (findings.length > 0 || fallbackFail) ? 'failed' : 'passed'
    return targets.map(() => ({
      status,
      provider: 'local',
      command: cmdLabel,
      findings: findings.length > 0 ? findings : (fallbackFail ? [rawText.slice(0, 400) || 'vlm ui-review failed'] : []),
      raw: parsed ?? rawText,
    }))
  }

  const args = buildArgs(imageArgs, useFast)
  const cmdLabel = [bin, ...args].join(' ')
  try {
    const { stdout } = await runExec(args)
    return parseBatchOrSingle(stdout, cmdLabel, false)
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException & { stdout?: string; stderr?: string }
    if (e.code === 'ENOENT') {
      if (options.mode === 'auto') {
        return targets.map(() => ({ status: 'skipped', provider: 'local', command: cmdLabel, reason: `${bin} 未安装，auto 模式跳过离线 VLM 复核`, findings: [] }))
      }
      return targets.map(() => ({
        status: 'failed',
        provider: 'local',
        command: cmdLabel,
        reason: `${bin} 未找到（vlm=required）`,
        findings: [`缺少本地 VLM 命令 "${bin}"（请安装 mlx-vlm-kit 或配置 --vlm-provider gemini）`],
      }))
    }
    // 兼容旧版未支持 --fast 或多图参数的 mlx-vlm-kit
    const errText = String(e.stderr || e.stdout || e.message || '')
    if (/unrecognized arguments/i.test(errText) && (useFast || targets.length > 1)) {
      const fallbackResults: VisualGateVlmResult[] = []
      for (const target of targets) {
        const singleArgs = buildArgs([target.screenshotPath], false)
        const singleLabel = [bin, ...singleArgs].join(' ')
        try {
          const { stdout } = await runExec(singleArgs)
          fallbackResults.push(parseBatchOrSingle(stdout, singleLabel, false)[0])
        } catch (inner: unknown) {
          const ie = inner as { stdout?: string; stderr?: string; message?: string }
          const raw = String(ie.stdout || ie.stderr || ie.message || '').trim()
          fallbackResults.push(parseBatchOrSingle(raw, singleLabel, true)[0])
        }
      }
      return fallbackResults
    }
    const rawOut = String(e.stdout || e.stderr || e.message || '').trim()
    return parseBatchOrSingle(rawOut, cmdLabel, true)
  }
}

/** 批量执行第二道 VLM 视觉复核：云端并发 2–4s，本地单进程复用模型权重。 */
export async function runVlmBatchReview(
  targets: VlmReviewTarget[],
  options: VlmReviewOptions,
): Promise<VisualGateVlmResult[]> {
  if (options.mode === 'off' || targets.length === 0) {
    return targets.map(() => ({ status: 'skipped', reason: 'vlm=off', findings: [] }))
  }
  const provider = resolveVlmProvider(options)
  if (provider === 'gemini') {
    return Promise.all(targets.map((t) => reviewOneGemini(t, options)))
  }
  if (provider === 'openai') {
    return Promise.all(targets.map((t) => reviewOneOpenAi(t, options)))
  }
  return runLocalBatch(targets, options)
}

/** 单张截图复核（兼容旧签名）。 */
export async function runVlmUiReview(
  screenshotPath: string,
  options: VlmReviewOptions,
): Promise<VisualGateVlmResult> {
  const [res] = await runVlmBatchReview([{ screenshotPath, context: options.context }], options)
  return res ?? { status: 'skipped', reason: 'vlm=off', findings: [] }
}
