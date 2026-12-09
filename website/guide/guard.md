# Human Guard

## 什么时候用这个

当 AI agent 或人**在 `git commit` 前**想拦住低级错误时——密钥泄露、超大文件、屎山代码信号（超长文件、新增 `any`、新埋 `console.log`、遗留 TODO）。这是提交前的**最后一道防线**，只检查 **staged files**，不扫整个仓库。

适合：

- AI 写完代码直接 `git commit`，你想在它把密钥、token、webhook URL 提交进仓库之前拦下来。
- 团队/个人想给 `git commit` 加一道低成本门禁，挡住明显风险，但不想配一整套 CI / husky / lefthook。
- 想留一份**机器可读**的报告（`log/guard-report.json`），让 agent 事后排查"为什么这次提交被拦了"。

**什么时候不需要**：个人实验项目、不在乎代码质量信号；或者你已经有更重的 CI 流水线做了同样的事（避免重复噪音）。

> ⚠️ **重要：别和 `agentGit()` 重复挂。** 如果已用 `agentGit()`，把 guard 配进 `agentGit({ guard })`，**不要**同时再挂 `agentGuard()`，否则两个插件争用同一个 `pre-commit` 钩子。详见下文。

## 最小可用示例

### 1. 独立使用（没有用 agentGit 时）

```ts
// vite.config.ts —— 最小可用：用默认等级 + 默认检查项
import { agentGuard } from 'vite-plugin-agent-eyes'

export default defineConfig({
  plugins: [
    agentGuard(),  // ← 默认 level: 'block'，默认全部检查项，开箱即用
  ],
})
```

想细调等级和检查项时再用完整配置（见下方）。

### 2. 已经在用 agentGit 时（推荐这种，二选一）

```ts
import { agentGit } from 'vite-plugin-agent-eyes'

export default defineConfig({
  plugins: [
    agentGit({
      guard: { level: 'block' },   // ← 把 guard 配进 agentGit，不要另挂 agentGuard()
      precommit: ['pnpm typecheck', 'pnpm lint'],
      // webhook: { ... },
    }),
  ],
})
```

## 完整配置说明

`agentGuard()` 面向人在控制台提交前的最后一道防线：只检查 staged files，提前拦住明显错误、敏感信息、超大文件和屎山信号，并写出 agent 可读报告。

```ts
import { agentGuard } from 'vite-plugin-agent-eyes'

export default defineConfig({
  plugins: [
    agentGuard({
      level: 'block',
      checks: {
        secrets: true,
        largeFiles: true,
        fileLength: { warn: 400, block: 800 },
        todo: 'warn',
        noAny: 'warn',
        noConsoleLog: 'warn',
        // 设计 token 由 npm 包提供时必须点明来源，否则它声明的变量会被判成未声明
        cssVars: { declareFrom: ['node_modules/@acme/design-tokens/tokens.css'] },
        // 提交动了 .env* 时比对环境文件对：变量集合与业务取值分叉按 bug 拦截
        envParity: { files: ['.env.production', '.env.test'], ignoreVars: [] },
        // 源语言包新增的文案，每种支持语言都要有；占位符要和源一致
        i18n: { localesDir: 'src/locales', sourceLanguages: ['zh', 'en'] },
      },
    }),
  ],
})
```

如果已经在用 `agentGit()`，直接把 guard 配进 `agentGit({ guard })`，不要同时再挂 `agentGuard()`，避免两个插件争用 `pre-commit`：

```ts
agentGit({
  guard: {
    level: 'block',
    checks: ['secrets', 'largeFiles', 'fileLength', 'todo', 'noAny', 'noConsoleLog', 'cssVars', 'envParity'],
  },
  precommit: ['pnpm typecheck', 'pnpm lint'],
  webhook: { url: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxxx', format: 'feishu' },
})
```

等级语义：

| level | 提交行为 | 适用场景 |
|------|----------|----------|
| `warn` | 所有检查只报告，不阻断 | 老项目接入、先观察噪声 |
| `block` | secrets / largeFiles 等红线阻断，质量信号警告 | 默认推荐 |
| `strict` | 当前等同 `block`，预留给后续更激进的团队门禁 | 新项目、核心仓库、发布前 |

默认检查项：

| 检查项 | 默认等级 | 说明 |
|--------|----------|------|
| `secrets` | block | staged diff 中疑似 token、secret、private key、webhook URL |
| `largeFiles` | block | staged 文件超过 1 MB |
| `fileLength` | warn | staged 文件当前行数超过 400 行警告、800 行阻断 |
| `todo` | warn | 新增 TODO / FIXME / HACK |
| `noAny` | warn | TypeScript 新增显式 `any` |
| `noConsoleLog` | warn | 前端源码新增 `console.log` |
| `cssVars` | **block** | 新增行里 `var(--x)` 引用了从未声明的自定义属性（0.14.0+） |
| `envParity` | **block** | 提交动了 `.env*` 时，环境文件对之间变量集合缺失或业务取值分叉（0.17.0+） |
| `i18n` | **block** | 源语言包本次新增的 key 缺某种语言翻译，或占位符与源不一致（0.19.0+） |

每次提交会在控制台打印报告，并写入 `log/guard-report.json`。这个文件给 agent 后续排查用；运行时日志仍在 `log/<port>/`。

## envParity：环境变量分叉为什么按 bug 拦截

用环境变量开业务功能，等于让**测试环境验证的行为和生产不一致**：测试环境验不到的分支上了生产，就是「测试没问题、上线有问题」的直接来源——而且构建、lint、单测全都不会报错，只有真实流量进了那个分支才暴露。

两条规则：

1. **变量集合必须一致**。`.env.test` 有、`.env.production` 没有（或反之）= 分叉：生产会走进测试才有的逻辑，或反过来。想保留真正只属于单一环境的运行时标记，用 `ignoreVars` 显式声明。
2. **同名变量取值不同时，只有寻址类放行**。变量名命中 `allowDiffKeywords`（url / host / domain / endpoint / origin / port / site / base），**或值本身就是地址形状**（`http(s)://` 开头、点分主机名）——域名端点本来就该按环境配。其余（联系邮箱、功能开关值、文案键）两环境必须同值。

触发条件是**本次提交动了 `.env*` 文件**（任一 mode 变体），比对的是文件对的**全量状态**——一致性是集合性质，只看 diff 会漏掉早已分叉的变量；不动的提交不会被历史分叉淹没。

| 配置 | 默认 | 说明 |
|------|------|------|
| `files` | `['.env.production', '.env.test']` | 要比对的环境文件对（相对仓库根）；单环境项目（无 .env.test）自动跳过 |
| `allowDiffKeywords` | `['url','host','domain','endpoint','origin','port','site','base']` | 变量名（小写化后）包含关键字时允许两环境取值不同 |
| `ignoreVars` | `[]` | 完全跳过的变量名，用于显式保留的单一环境标记 |

## i18n：新增文案必须每种语言都有

漏翻在构建、lint、单测里都不报错，只有切到那种语言的真人才看得到——多语言站点上线前往往要靠测试逐个语言点一遍才发现。这道检查把它提前到提交时：

1. **只看源语言包本次新增的 key**（对比 `HEAD`）。每种支持语言都必须有对应条目，复数按同一基础 key 的任一形式算（`count_one` / `count_other` 对 `count` 都算有）。存量缺口不阻断，接入当天不会被历史债淹没。
2. **源语言新增或改了值的 key，目标语言已有的那条占位符必须一致**。支持 i18next `{{name}}` 与 ICU / vue-i18n `{name}`；机翻最容易丢变量、改变量名。
3. **任一 staged 语言包 JSON 解析失败直接拦截。**

| 配置 | 默认 | 说明 |
|------|------|------|
| `localesDir` | 依次探测 `src/locales`、`locales`、`src/i18n/locales`、`src/i18n`、`public/locales` | 支持 `<dir>/<lang>/<ns>.json` 与 `<dir>/<lang>.json` 两种布局 |
| `sourceLanguages` | `['en']` | 人工维护的源语言；多个源语言时互相也要求齐全 |
| `languages` | 自动取目录下的语言 | 显式列出支持的语言全集 |
| `ignoreKeys` | `[]` | 精确 key 或 `key.` 子树，如只在开发环境出现的调试文案 |

同一批新增 key 缺的语言相同时合成一条报告，例如：

```text
- block i18n: src/locales/en/billing.json: 新增文案缺 14 种语言翻译（de, es, fr, …）：billing.newHint
- block i18n: src/locales/ja/billing.json: 占位符与源语言（en/zh）不一致：billing.newHint
```

单语言项目、找不到语言包目录、或源语言不在语言列表里时自动跳过。Git hook 里的这道检查从项目已安装的 `vite-plugin-agent-eyes` 加载；依赖没装时只打印 notice、不阻断。也可以在自有脚本里直接调用 `runI18nChecks(cwd, normalizeGuardConfig(opts).checks.i18n, collectStagedFiles(cwd))`。

## cssVars：为什么它和 secrets 一样是 block

`var(--不存在)` 不会报错、不会崩溃——CSS 规范下它让**整条声明失效**并退回初始值：
`z-index` 变 `auto`（浮层层级塌陷、被遮罩压住点不动）、圆角与间距归零。
**`tsc`、ESLint、`vite build` 全部照过**，只有真人在页面上点到那个组件才会暴露，
所以按红线处理。

它同时覆盖 `.css` 与 `.ts/.tsx/.vue/.svelte`：`var()` 引用不只写在样式表里，
Tailwind 的 arbitrary value（`z-[var(--z-overlay)]`、`rounded-[var(--radius-md)]`）
和内联 `style` 同样是引用，失效方式一模一样。只扫 CSS 会整类漏掉这些。

| 配置 | 默认 | 说明 |
|------|------|------|
| `declareFrom` | `[]` | 额外声明来源（相对仓库根）。设计 token 包在 `node_modules` 里、不被 git 跟踪，必须在此点明 |
| `ignorePrefixes` | `--radix-` `--tw-` `--vaul-` `--sonner-` `--swiper-` | 框架运行时注入的变量，静态扫描找不到声明，纳入只会固定误报 |

两条防误报设计：只检查**新增行**，所以存量项目接入不会被历史债淹没；声明全集为空时
（非 git 环境、采集失败、项目本来没有自定义属性）整项跳过，不会把每个 `var()` 都判成未声明。
仓库内声明通过 `git ls-files` 采集，天然跳过 `node_modules` 与 `.gitignore` 内容，
也包含 <code v-pre>style={{ '--x': v }}</code> 这类动态声明。

> `cssVars` 拦的是「变量**不存在**」。变量存在之后还有两层能坏——值不合格（对比度不够）
> 和用得失控（一屏 9 种字号、灰阶只拉开 2 层），由
> [ui-craft](https://github.com/webkubor/ui-craft) 接着守。
> 三种都不报错、都能过构建，只是坏的方式不同。

## 配了之后会发生什么

每次 `git commit` 时：

1. **控制台打印一份报告**：列出本轮 staged files 触发了哪些检查项，是警告还是阻断。
2. **写入** `log/guard-report.json`：同一份报告的机器可读 JSON 版，给 agent 事后排查用。
3. **被 `block` 的提交会非零退出**——`git commit` 中止，提交不会成功；`warn` 级别只报告、不阻断。

**怎么验证你配对了**：

1. 故意 stage 一个会触发红线的改动，比如在一个文件里写一行假的 token（如 `const API_KEY = 'sk-...'`），`git add` 后 `git commit`。
2. 控制台应看到 secrets 检查命中、提交被阻断、`git commit` 非零退出。
3. 打开 `log/guard-report.json`，应能看到这次检查的完整 JSON 报告。
4. 想观察但不阻断，可先把 `level` 设成 `'warn'`，跑几天确认噪声水平后再升到 `'block'`。

> 💡 **与运行时日志区分**：guard 报告（`log/guard-report.json`，在 `log/` 顶层）和运行时日志（`log/<port>/`，按端口分）是两套独立文件，别搞混。

## 下一步

- [Size Watch](./size-watch.md) —— guard 是"提交时拦超长文件"，size-watch 是"写代码当下就 warn"，更早一步。
- [Git 工作流](./git-workflow.md) —— `agentGit()` 的 precommit / webhook / guard 如何组合（插件搭配的最佳实践）。
- [API: agentGuard](../api/agent-guard.md) —— `level` / `checks` / `reportFile` 全部选项参考。
