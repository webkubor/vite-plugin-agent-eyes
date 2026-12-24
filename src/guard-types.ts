/**
 * agentGuard 类型与默认常量（§agentGuard）
 * 路由：无
 * API：无；仅提供 guard 公共类型和默认阈值。
 */

/** guard 运行等级。warn 只报告，block 阻断红线；strict 当前等同 block，预留给更严格阻断。 */
export type AgentGuardLevel = 'warn' | 'block' | 'strict'

/** 单个检查项最终严重度。 */
export type GuardSeverity = 'warn' | 'block'

/** 布尔或严重度形式的检查配置。 */
export type GuardCheckSwitch = boolean | GuardSeverity

/** 文件长度检查阈值。 */
export interface GuardFileLengthOptions {
  /** 警告阈值，默认 400 行。 */
  warn?: number
  /** 阻断阈值，默认 800 行；warn 模式下会降级为 warn。 */
  block?: number
}

/** 大文件检查阈值。 */
export interface GuardLargeFilesOptions {
  /** 阻断阈值，默认 1 MB；warn 模式下会降级为 warn。 */
  blockBytes?: number
}

/** CSS 自定义属性（设计 token）存在性检查配置。 */
export interface GuardCssVarsOptions {
  /**
   * 额外的声明来源：相对仓库根的文件路径，用于把仓库外的声明并入全集。
   * 设计 token 常由 npm 包提供、不被 git 跟踪，必须在这里点名，否则会被判成未声明。
   * 例：`['node_modules/@acme/design-tokens/tokens.css']`
   */
  declareFrom?: string[]
  /** 忽略的变量名前缀（框架运行时注入的，不是设计 token）。默认见 DEFAULT_CSS_VAR_IGNORE_PREFIXES。 */
  ignorePrefixes?: string[]
}

/** 新增颜色字面量检查配置；默认仅警告。 */
export interface GuardDesignTokensOptions {
  /** 单项严重度；全局 warn 仍会降级。 */
  level?: GuardSeverity
  /** 替换默认 token 文件豁免列表，支持 *、**、? glob。 */
  tokenFiles?: string[]
  /** 精确匹配允许的颜色字面量（忽略大小写及首尾空格）。 */
  allowValues?: string[]
}

/** 环境变量一致性检查配置。 */
export interface GuardEnvParityOptions {
  /**
   * 要比对的环境文件对，相对仓库根；默认 ['.env.production', '.env.test']。
   * 只有一侧被 staged 时也会跑全量比对（一致性是文件对的全量性质，不是 diff 性质）。
   */
  files?: [string, string]
  /**
   * 变量名（小写化后）包含这些关键字时允许两环境取值不同——环境寻址类
   * （域名/端点/端口）本来就该按环境配置。默认见 DEFAULT_ENV_PARITY_ALLOW_DIFF_KEYWORDS。
   */
  allowDiffKeywords?: string[]
  /** 完全跳过的变量名（如确实只有单一环境才有的运行时标记）。 */
  ignoreVars?: string[]
}

/** 多语言门禁配置。 */
export interface GuardI18nOptions {
  /** 语言包目录（相对仓库根）；默认按 src/locales、locales、src/i18n/locales、src/i18n、public/locales 顺序探测。 */
  localesDir?: string
  /** 人工维护的源语言，默认 ['en']；这些语言里新增的 key 要求其它每种语言都有。 */
  sourceLanguages?: string[]
  /** 支持的语言全集；默认取语言包目录下的语言子目录 / `<lang>.json`。 */
  languages?: string[]
  /** 跳过的 key（精确匹配或作为前缀匹配 `key.` 子树）。 */
  ignoreKeys?: string[]
}

/** 静态资源检查配置。 */
export interface GuardStaticAssetsOptions {
  /** 图片阻断阈值，默认 200 KB。 */
  imageBlockBytes?: number
  /** 新放进 public/ 的资源没有任何代码引用时阻断，默认开。 */
  unreferenced?: boolean
  /** 新增行里写死的资源链接逐个访问，404 阻断；默认开。 */
  links?: boolean
  /** 单个链接的访问超时毫秒数，默认 5000。 */
  linkTimeoutMs?: number
  /** 豁免清单文件（相对仓库根），JSON 对象：路径或通配符 → 原因。 */
  allowFile?: string
}

/** 内置检查项配置。 */
export interface AgentGuardChecks {
  /** 检测新增颜色字面量，默认 warn。 */
  designTokens?: GuardCheckSwitch | GuardDesignTokensOptions
  /** 检测疑似 token、secret、private key、webhook。 */
  secrets?: GuardCheckSwitch
  /** 检测 staged 文件字节数。 */
  largeFiles?: GuardCheckSwitch | GuardLargeFilesOptions
  /** 检测 staged 文件总行数。 */
  fileLength?: GuardCheckSwitch | GuardFileLengthOptions
  /** 检测新增 TODO/FIXME/HACK。 */
  todo?: GuardCheckSwitch
  /** 检测新增 TypeScript any。 */
  noAny?: GuardCheckSwitch
  /** 检测新增 console.log。 */
  noConsoleLog?: GuardCheckSwitch
  /** 检测新增行里 var(--x) 引用了从未声明的自定义属性（含 Tailwind arbitrary value）。 */
  cssVars?: GuardCheckSwitch | GuardCssVarsOptions
  /** 检测环境文件对之间的变量集合与取值分叉（env 开业务功能 = 测试与生产行为不一致）。 */
  envParity?: GuardCheckSwitch | GuardEnvParityOptions
  /** 检测源语言包本次新增的 key 是否每种语言都有、占位符是否一致。 */
  i18n?: GuardCheckSwitch | GuardI18nOptions
  /** 视频、大图、没引用的 public 文件不进代码包；写死的资源链接要能访问。 */
  staticAssets?: GuardCheckSwitch | GuardStaticAssetsOptions
}

/** agentGuard 用户配置。 */
export interface AgentGuardOptions {
  /** guard 等级，默认 block。 */
  level?: AgentGuardLevel
  /** 内置检查项。 */
  checks?: AgentGuardChecks | Array<keyof AgentGuardChecks>
  /** 报告输出路径，默认 log/guard-report.json。 */
  reportFile?: string
  /** secret 检查白名单：命中这些字面量的行不计为泄漏（agentGit 会自动注入自己配置的 webhook URL）。 */
  allowSecrets?: string[]
}

/** 标准化后的普通检查配置。 */
export interface NormalizedGuardCheck {
  /** 是否启用该检查。 */
  enabled: boolean
  /** 该检查命中时的最终严重度。 */
  severity: GuardSeverity
}

/** 标准化后的大文件检查配置。 */
export interface NormalizedLargeFilesCheck extends NormalizedGuardCheck {
  /** 阻断阈值字节数。 */
  blockBytes: number
}

/** 标准化后的文件长度检查配置。 */
export interface NormalizedFileLengthCheck extends NormalizedGuardCheck {
  /** 警告阈值行数。 */
  warn: number
  /** 阻断阈值行数。 */
  block: number
}

/** 标准化后的静态资源检查配置。 */
export interface NormalizedStaticAssetsCheck extends NormalizedGuardCheck {
  imageBlockBytes: number
  unreferenced: boolean
  links: boolean
  linkTimeoutMs: number
  /** 豁免清单文件（相对仓库根）。 */
  allowFile: string
  /** 豁免清单内容，路径或通配符 → 原因；生成 hook 时读入并内联。 */
  allow: Record<string, string>
}

/** 标准化后的 CSS 自定义属性检查配置。 */
export interface NormalizedCssVarsCheck extends NormalizedGuardCheck {
  /** 仓库外的额外声明来源（相对仓库根）。 */
  declareFrom: string[]
  /** 忽略的变量名前缀。 */
  ignorePrefixes: string[]
}

/** 标准化后的环境变量一致性检查配置。 */
export interface NormalizedEnvParityCheck extends NormalizedGuardCheck {
  /** 要比对的环境文件对（相对仓库根）。 */
  files: [string, string]
  /** 允许两环境取值不同的变量名关键字（小写化后子串匹配）。 */
  allowDiffKeywords: string[]
  /** 完全跳过的变量名。 */
  ignoreVars: string[]
}

/** 标准化后的多语言门禁配置。 */
export interface NormalizedI18nCheck extends NormalizedGuardCheck {
  /** 显式配置的语言包目录；undefined 表示运行时自动探测。 */
  localesDir?: string
  /** 源语言。 */
  sourceLanguages: string[]
  /** 支持的语言全集；空数组表示运行时从语言包目录探测。 */
  languages: string[]
  /** 跳过的 key。 */
  ignoreKeys: string[]
}

/** 标准化后的 guard 配置。 */
export interface NormalizedGuardConfig {
  /** guard 等级。 */
  level: AgentGuardLevel
  /** JSON 报告输出路径。 */
  reportFile: string
  /** secret 检查白名单字面量。 */
  allowSecrets: string[]
  /** 标准化后的内置检查项。 */
  checks: {
    designTokens: NormalizedGuardCheck & { tokenFiles: string[]; allowValues: string[] }
    secrets: NormalizedGuardCheck
    largeFiles: NormalizedLargeFilesCheck
    fileLength: NormalizedFileLengthCheck
    todo: NormalizedGuardCheck
    noAny: NormalizedGuardCheck
    noConsoleLog: NormalizedGuardCheck
    cssVars: NormalizedCssVarsCheck
    envParity: NormalizedEnvParityCheck
    i18n: NormalizedI18nCheck
  staticAssets: NormalizedStaticAssetsCheck
  }
}

/** staged diff 中的新增行。 */
export interface AddedLine {
  /** 新增行在文件中的行号。 */
  line: number
  /** 新增行文本。 */
  text: string
}

/** staged 文件快照。 */
export interface StagedFile {
  /** 文件路径。 */
  path: string
  /** staged 文件完整文本内容。 */
  content: string
  /** staged diff 中的新增行。 */
  addedLines: AddedLine[]
  /** staged 文件大小。 */
  bytes: number
  /** 是否为二进制或无法按文本读取的 staged 内容。 */
  binary?: boolean
}

/** guard 报告项。 */
export interface GuardReportItem {
  /** 命中的检查项。 */
  check: keyof NormalizedGuardConfig['checks'] | 'guard'
  /** 报告严重度。 */
  severity: GuardSeverity
  /** 命中文件路径。 */
  file?: string
  /** 命中行号。 */
  line?: number
  /** 面向人类和 agent 的简短说明。 */
  message: string
}

/** guard 运行结果。 */
export interface GuardResult {
  /** guard 等级。 */
  level: AgentGuardLevel
  /** 是否通过。 */
  passed: boolean
  /** 按严重度汇总的命中数量。 */
  summary: { block: number; warn: number }
  /** 详细报告项。 */
  items: GuardReportItem[]
  /** 报告写入失败时的非阻断提示，不计入 summary。 */
  reportError?: string
}

/** 默认 JSON 报告输出路径。 */
export const DEFAULT_REPORT_FILE = 'log/guard-report.json'

/** 默认大文件阻断阈值。 */
export const DEFAULT_LARGE_FILE_BLOCK_BYTES = 1024 * 1024
export const DEFAULT_ASSET_IMAGE_BLOCK_BYTES = 200 * 1024
export const DEFAULT_ASSET_LINK_TIMEOUT_MS = 5000
export const DEFAULT_ASSET_ALLOW_FILE = 'agent-eyes.assets.json'

/** 默认文件长度警告阈值。 */
export const DEFAULT_FILE_LENGTH_WARN = 400

/** 默认文件长度阻断阈值。 */
export const DEFAULT_FILE_LENGTH_BLOCK = 800

/** dev 期 size watch：CSS/SCSS 默认警告阈值（更严，AI 写 CSS 易堆超长文件）。 */
export const DEFAULT_CSS_LENGTH_WARN = 300

/** 持续追加的历史文档仅跳过 fileLength；其它检查照常执行。 */
export const HISTORY_DOCUMENT_PATTERN = /(?:^|\/)(?:CHANGELOG|HISTORY)\.md$/i

/** 生成物文件：lockfile 与压缩产物不计入 fileLength（非手写代码，行数无意义）。 */
export const GENERATED_FILE_PATTERN =
  /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?|composer\.lock|Cargo\.lock|poetry\.lock|Gemfile\.lock|Podfile\.lock|go\.sum)$|\.min\.(?:js|css)$/

/**
 * cssVars 默认忽略的变量前缀：这些由 UI 框架在运行时注入到元素上，
 * 静态扫描永远找不到声明，纳入检查只会产生固定误报。
 */
export const DEFAULT_CSS_VAR_IGNORE_PREFIXES = ['--radix-', '--tw-', '--vaul-', '--sonner-', '--swiper-']

/** CSS 自定义属性声明：`--x:`（含 :root、@theme、内联 style 属性名）。 */
export const CSS_VAR_DECL_PATTERN = /(--[a-zA-Z0-9_-]+)\s*:/g

/** CSS 自定义属性引用：`var(--x`（同时覆盖 Tailwind 的 `z-[var(--x)]` 写法）。 */
export const CSS_VAR_USE_PATTERN = /var\(\s*(--[a-zA-Z0-9_-]+)/g

/** 触发 envParity 检查的 staged 文件：.env 及其 mode 变体（.env.production / .env.test.local 等）。 */
export const ENV_FILE_PATTERN = /^\.env(?:\.[^/]+)?$/

/** envParity 默认比对的文件对。 */
export const DEFAULT_ENV_PARITY_FILES: [string, string] = ['.env.production', '.env.test']

/**
 * envParity 默认允许两环境取值不同的变量名关键字（小写化后子串匹配）。
 * 这些是环境寻址类命名——域名/端点/端口本来就该按环境配置；
 * 不在名单里的同名不同值视为业务开关分叉，按 bug 拦截。
 */
export const DEFAULT_ENV_PARITY_ALLOW_DIFF_KEYWORDS = [
  'url',
  'host',
  'domain',
  'endpoint',
  'origin',
  'port',
  'site',
  'base',
]

/**
 * JS/TS 里以字符串键声明自定义属性：`style={{ '--x': v }}`。
 * 这是合法的动态声明方式，必须计入全集，否则会把它们误报成未声明。
 */
export const JS_VAR_DECL_PATTERN = /['"](--[a-zA-Z0-9_-]+)['"]/g

/**
 * 参与 cssVars 检查与声明采集的文件类型。含 ts/tsx/vue/svelte 是因为
 * var() 引用同样出现在 Tailwind arbitrary value 和内联 style 里——
 * 只扫 .css 会整类漏检（这是本检查最初要解决的问题）。
 */
export const CSS_VAR_FILE_PATTERN = /\.(?:css|scss|sass|less|styl|ts|tsx|js|jsx|mjs|cjs|vue|svelte|astro)$/

/** secret/token/webhook 文本检测规则。 */
export const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH |)?PRIVATE KEY-----/,
  /\b(?:token|secret|api[_-]?key|access[_-]?token|refresh[_-]?token)\b\s*[:=]\s*['"][^'"]{12,}['"]/i,
  /\bsk[-_](?:live|test|proj)[-_][a-z0-9_-]{12,}/i,
  /https:\/\/(?:open\.feishu\.cn|oapi\.dingtalk\.com|qyapi\.weixin\.qq\.com)\/[^\s'"]+/i,
]
