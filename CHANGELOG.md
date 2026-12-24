# Changelog

本项目所有重要变更记录于此。格式遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本遵循 [SemVer](https://semver.org/lang/zh-CN/zh-CN/)。

## [Unreleased]

## [0.23.3] - 2026-12-24

### Fixed
- 0.23.2 对「worktree 里 hook 加载到旧版包」的修复不生效：`createRequire(...).resolve()` 在只导出 `import` 条件的包上抛 `ERR_PACKAGE_PATH_NOT_EXPORTED`，随后退回裸模块名，仍然拿到旧版。改为在正在提交的仓库根下临时生成入口文件再导入，用完即删。已在一个真实的 Astro 站点 worktree 上验证：视频、超限图片、未引用的新图、真实主机上 404 的资源链接四项均被阻断。

## [0.23.2] - 2026-12-24

### Fixed
- `staticAssets` 提交期漏判：直接放在 `public/` 根目录的图片和字体没有被引用时不阻断。根目录文件没有目录名，动态目录判断拿空串拼出的规则几乎必然命中，等于永远算「已引用」。打包期全量扫描不受影响。
- 生成的 Git hook 按裸模块名加载检查器，会解析到 hook 文件所在目录的 `node_modules`。在 git worktree 里提交时 hook 放在主检出的 `.git/hooks`，拿到的是主检出装的旧版，导致链接检查和 i18n 检查「未运行」而不阻断。现在先从正在提交的仓库根解析，拿不到再退回裸模块名。

> 注意：pre-commit hook 只在 `vite dev` 启动时重新生成。升级插件后要先启动一次开发服务，新的提交期检查才会生效；打包期检查不受影响。

## [0.23.1] - 2026-12-24

### Fixed
- 只用 `agentGit`、没装 `agentEyes` 的项目，0.23.0 的打包期静态资源检查不会自动挂上。新增 `agentAssetGuardFromGuard(guard)`：传与 `agentGit` 相同的 guard 配置，返回打包期插件，加进 `vite.plugins` 即可；检查关闭时返回 `null`。

## [0.23.0] - 2026-12-24

### Added
- `agentGuard` 新增 `staticAssets` 检查，默认启用、严重度为 `block`，防止图片和视频被直接打进代码包：
  - **提交期**：视频文件阻断；图片超过 `imageBlockBytes`（默认 200 KB）阻断；新放进 `public/` 的图片和字体没有任何代码引用时阻断（目录由代码动态拼接，如 `/figma/${logo}`，算已引用）。
  - **链接检查**：新增行里写死的资源链接（图片 / 视频后缀，或 `static-assets`、`uploads` 等资源目录）逐个访问，404 / 410 阻断；超时、连接失败、5xx 只警告，离线提交不受影响。HEAD 不被允许时自动改 GET。
  - **打包期**：`vite build` 开始前扫整个 `publicDir`，逐个列出没引用的文件、视频、超限图片并中断构建；用 `build` 配合 `agentAssetGuard` 可单独挂。
  - 确需留在包里的文件（分享图、站点图标等）在仓库根的 `agent-eyes.assets.json` 按路径或通配符写明原因豁免，例如 `{ "public/og-image.png": "分享图必须同域" }`。
  - 关闭或降级：`checks: { staticAssets: false }` 或 `{ staticAssets: 'warn' }`；`unreferenced`、`links` 可单独关。

> **升级注意**：这是默认启用的新检查。仓库里会提交视频、或单张图片超过 200 KB 的项目，升级后提交会被拦——按提示把资源传到文件服务后用链接引用，或在 `agent-eyes.assets.json` 里写明原因豁免。

## [0.22.1] - 2026-12-24

### Fixed
- 在 `module` / `moduleResolution` 为 `node16` 或 `nodenext` 的项目里，类型声明的相对导入缺少 `.js` 扩展名，导致插件配置类型退化为 any、写错配置也不报错（#26）。现已补齐扩展名，并在发布前增加 `.d.ts` 扩展名检查，防止再次出现。

### Changed
- 文档站构建依赖升级，消除 8 项依赖审计告警（不影响 npm 包内容）。

## [0.22.0] - 2026-12-22

### Added
- Agent Eyes 面板可以隐藏、恢复和移动悬浮入口。同一项目、同一浏览器来源的页面自动同步，无需改业务页面。
- Vite 配置支持 `visual.launcher`、`visual.position` 和 `visual.offset`。关闭悬浮入口后可直接访问 `/__agent-eyes`，原有 `visual: false` 仍关闭整个面板。

## [0.21.0] - 2026-12-15

### Added
- `agent-eyes visual-gate` 第二道视觉复核新增多后端支持（`--vlm-provider auto|local|gemini|openai`、`--vlm-model`、`--vlm-base-url`、`--vlm-api-key`、`--no-vlm-fast`）：
  - **云端并发 Flash（`gemini` / `openai`）**：零新增依赖直走原生 `fetch` 并发审图（Gemini 默认 `gemini-2.5-flash`，OpenAI 兼容接口支持本地网关 / Qwen-VL-Flash / 火山方舟等），2–4 秒出结果，适合发版前高准度终验。
  - **本机批量快速模式（`local`）**：将多张截图一次送入单进程 `vlm ui-review ... --fast --zoom 0` 复用已加载模型权重（旧版 `vlm` 不识别 `--fast` 时自动兼容回退），提速 2–3×。

### Fixed
- `agent-eyes visual-gate --start-cmd` 退出清理时补齐 `SIGTERM` 后 300ms `SIGKILL` 进程组兜底，防止 `npx/pnpm vite preview` 子进程在自托管 CI runner 上残留占用端口。

## [0.20.0] - 2026-12-15

### Added
- 新增真实浏览器 UI 视觉门禁 CLI（`agent-eyes visual-gate`）与编程导出（`vite-plugin-agent-eyes/visual-gate`）：双驱动架构（`--driver auto|lite-browser|cdp`，默认 `auto`：本机检测到 `lite-browser` 优先复用之并支持 `--profile` 登录态复用，云端无 `lite-browser` 自动回退直连 Chromium CDP），全程无需安装 Playwright。支持明暗双主题、登录态 Cookie、真实鼠标悬停实测（`Input.dispatchMouseEvent`）与 `--start-cmd` 托管预览服务。
- 第一道确定性渲染门禁覆盖：按父级透明度合成后的真实 WCAG 对比度（默认 ≥ 3.0，捕获默认态与悬停态同色块/隐形字）、边框按钮内边距与文字水平裁切、单行异常高按钮、页面水平溢出、破损图片、深色页回退浏览器原生灰底黑字按钮，以及可选中性导航高饱和信号色泄漏（`--nav-selector`）与单行卡片头折行（`--header-selector`）。不通过自动保存失败截图与 `visual-gate-report.json`。
- 第二道可选本地视觉复核（`--vlm off|auto|required`）：自动调用 `mlx-vlm-kit`（`vlm ui-review --fail-on-issues --json`）对截图做离线整体排版/遮挡复核；云端无 `vlm` 环境用 `--vlm auto` 自动跳过并保留第一道硬拦截。

## [0.19.0] - 2026-12-09

### Added
- agentGuard 新检查项 `i18n`（默认 block）：提交动了语言包时，源语言（默认 `en`，可设 `['zh','en']`）本次新增的 key 每种支持语言都必须有，复数按同一基础 key 的任一形式算；新增或改了值的 key，目标语言的占位符（i18next `{{x}}`、ICU `{x}`）必须与源一致；语言包 JSON 解析失败直接拦截。只看本次新增，存量缺口不阻断。支持 `<dir>/<lang>/<ns>.json` 与 `<dir>/<lang>.json` 两种布局，语言包目录与语言列表自动探测。同批缺口合并成一条报告。导出 `runI18nChecks` 与 `collectStagedFiles`，供不走 Git hook 的项目在自有提交脚本里调用。

## [0.18.0] - 2026-11-10

### Added
- agentGuard 新增 `designTokens`：提交时只检查样式、组件和脚本新增行里的硬编码颜色（hex、CSS 颜色函数与 Tailwind 任意值），默认 warn，可单项设为 block。支持 token 文件 glob、颜色 allowValues，并豁免自定义属性声明、注释、测试/fixture 和 SVG 资源。API 与独立 Git hook 共用检测逻辑，提示项目按 DESIGN.md 使用 tokens。

## [0.17.1] - 2026-11-09

### Fixed
- 自动遥测在真实浏览器中不生效：0.17.0 注入的 `<script type="module">` 使用裸模块名 `vite-plugin-agent-eyes/client`，浏览器无法解析，前端未捕获异常不会自动写入 `errors.log`。现在客户端注入在 Vite 改写 HTML 导入之前执行（`transformIndexHtml` 的 `order: 'pre'`），Vite 4–8 均无残留裸导入；真实浏览器（Vite 8）触发的异常已写入日志。升级后无需改配置。

### Changed
- `llms.txt` 按问题索引 15 个在线指南页（401 案例、截图快照、交互轨迹、登录态画像等），`SKILL.md` 增加在线指南入口。

## [0.17.0] - 2026-11-03

### Added
- agentGuard 新检查项 `envParity`（默认 block）：提交动了 `.env*` 时全量比对环境文件对（默认 `.env.production` vs `.env.test`）——变量集合缺失即分叉；同名取值不同时，变量名命中 `allowDiffKeywords` 或值形似 URL/主机名（寻址类）才放行，其余按 bug 拦截。防「用 env 开业务功能导致测试环境验不到生产行为」；单环境项目自动跳过。

### Changed
- 中英文 README 改为演示优先：用 webkubor 博客真实页面制作 9 秒循环 GIF，优先展示用途、收益和最小接入，技术细节链接到文档与 Agent Guide。

### Fixed
- Sitemap 在 XML 声明后带多段前置注释时不再被误判为无效；补充回归测试并用博客实际 54 条 sitemap 验证。

## [0.16.0] - 2026-11-02

### Added
- 默认网页 Agent Eyes 入口与本地可视化面板：爬虫配置、当前项目/路由、浏览器内核提示、实测 CDP 截图能力及手动截图。`visual: false` 可关闭。
- 爬虫体检支持 Vite publicDir、robots 通配组 / Sitemap 声明、sitemap 根节点、llms.txt、HTML noindex / canonical / title；区分源码候选、public 候选和 unknown，结果进入启动横幅与工程报告。
- 路由截图按 origin + pathname 唯一匹配标签页，附项目/路由/时间临时标记，保存 PNG、JSON 元数据与最近 100 条索引。错误上报携带去 query/hash 的页面地址；不再任取第一个标签页。
- `agentProjectGuide` 默认体检最终 Vite 配置、环境变量静态引用和直接 Vite scripts 的模式适配；报告缺失变量、前缀不匹配、客户端 `process.env`、配置尚未加载的环境键、孤立模式文件与疑似硬编码请求地址，报告不含变量值或 URL。
- 项目内 `AGENT.md` / `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` 默认达到 200 行或 16 KiB 时预警，可用 `projectGuide.instructions` 调整或关闭；相关文件保存后更新体检报告。
- 导出 `inspectConfiguration`、`inspectInstructions` 和相关类型，供独立脚本复用；扫描有文件大小与数量边界，未覆盖范围显式提示。
- `agentBanner`：dev 启动控制台横幅，显示环境与 `.env` 覆盖、上报端点、代理清单（账号密码脱敏）、路径别名、版本戳记、技术栈与工程完备度；`agentEyes` 默认包含。
- `inspectEngineering`：只读体检环境文件（development / test / production）、状态管理（Pinia / Vuex / Zustand / Redux）与统一请求层（axios / ky + baseURL 是否读环境变量），结果进入 `project-guide.json` 与启动横幅。
- 导出 `agentBanner`、`collectBannerInfo`、`renderBanner`、`textWidth`、`inspectEngineering` 及相关类型。

### Changed
- **默认即用**：`agentEyes()` 默认包含 `agentVersion()` 与 `agentBanner()`；错误截图 `screenshots` 改为默认开启（CDP 不可用时静默跳过），都可显式传 `false` 关闭。
- `agentVersion` 支持 `root` 跟随 Vite root、`override` 控制是否覆盖项目已有同名 define；默认不覆盖。
- CDP 探测改为异步进程查询与并行端口扫描，失败后 60 秒内不重复探测，避免默认开启截图后阻塞 dev server。

## [0.15.1] - 2026-09-15

### Fixed
- `agentGit` 不再可能把钩子装到非仓库目录、凭空造出假 `.git` 壳。旧实现把 `git rev-parse --git-common-dir` 的相对输出和相对 `core.hooksPath` 都拿 vite root 当基准解析，而 git 对相对 `core.hooksPath` 的语义是**相对工作树顶层**——root 是子目录（monorepo / `root: 'website'`）时解析错位到不存在的路径，`mkdir -p` 会造出只有 `hooks/` 的假 `.git`（实测曾出现在 `~/dev` 和 `~`）。这种壳会让「见 `.git` 即仓库」的下游工具静默出错。修复四层：
  1. git dir 一律用 `--path-format=absolute` 拿绝对路径（老 git 回退相对解析）；
  2. 相对 `core.hooksPath` 按 git 语义相对 toplevel 解析（`claimHooksPath` 写入的相对值同步改为相对 toplevel）；
  3. 安装前硬校验 git dir 含 `HEAD`，缺失即拒装并报错；
  4. 安装目标必须落在本仓库内且不得经过非本仓库的 `.git` 段，越界即拒装，不再无条件 `mkdir -p`。

### Added
- 新增导出 `findFakeGitShells(startDir, stopDir?)`：向上检测「只有 `hooks/`、无 `HEAD`/`objects`」的假 `.git` 壳并识别 agent-eyes 痕迹，供清理存量事故现场；dev 启动时自动检测并告警（只报告 + 给出备份式清理命令，不自动删除——误删真仓库的风险不可接受）。

## [0.15.0] - 2026-09-08

### Added
- `agentEyes` 新增默认能力 `agentDocs`：dev 启动时把「这些日志怎么读」幂等写进项目里**已存在**的 agent 指令文件（`CLAUDE.md` / `AGENTS.md` / `GEMINI.md`）的 `<!-- agent-eyes:begin -->` 标记块。传 `agentDocs: false` 关闭。
- 新增导出 `syncAgentInstructions()` 与 `AGENT_DOC_MARKERS`，可在自有脚本里复用。

**为什么改成自动写**：日志一直都在，但 agent 不会主动 `ls log/` —— 它读的是项目指令文件。`AGENT_BOOTSTRAP.md` 原来要求人手动粘贴那段发现规则，现实中没人贴：2026-09-08 实测四个装了本插件的仓库，指令文件里提到 agent-eyes 的**是 0 个**。期间 agent 反复靠读 TS 类型定义和代码注释去猜接口字段，并且猜错——注释把一个字段的语义写反，agent 据此改坏了正确的业务逻辑；同一天另一次把「接口不下发某字段」误报成「该字段值为 null」，两者的排查方向完全不同。能力建好了却没进 agent 的上下文，等于没建。

行为边界（避免惊喜）：**不新建文件**，只更新已经存在的那几个；只改标记块内部，块外内容原样保留；内容没变就不写，因此不会每次 dev 启动都给 `CLAUDE.md` 制造 git diff；文件只读或写失败时静默跳过，不阻断 dev。

### Changed
- README 精简 69%（498→188 行），职责改为「让人 30 秒决定要不要用」而非充当 API 手册：单 API 参考一节原本就有 101 行，而 `website/api/` 已有 9 个文件覆盖全部导出。保留「为什么 / 招牌案例 401 / cssVars 为什么是 block / 日志表 / 质量链路」，全部 API 表格、配置项表格、重复代码示例与 Vite 版本矩阵外移并加了链接（外移内容已逐条确认在文档站有对应页）。**注意 `README.md` 随包发布**，装 0.15.0 的用户拿到的是精简版。
- 补齐 `cssVars` 的文档缺口：0.14.0 新增的这项检查文档站从未同步（`website/guide/guard.md` 的 checks 数组、`website/api/agent-guard.md` 的检查项表都缺它，`declareFrom` / `ignorePrefixes` 全站无记载），README 精简后这些信息会真的丢失。
- 与 `ui-craft` 互链，补一张表说明前端质量链路的递进分工：`cssVars` guard 拦「变量不存在」，变量存在之后还有两层能坏——值不合格（对比度）、用得失控（一屏 9 种字号）。三种都不报错、都能过构建，只是坏的方式不同。另在「DOM 快照不含 computed styles」这条 Roadmap 局限上标注当前替代方案。

## [0.14.0] - 2026-08-13

### Added
- `agentGuard` 新增内置检查 `cssVars`（默认 block）：拦住新增行里 `var(--x)` 引用了从未声明的自定义属性。`var(--不存在)` 会让**整条声明失效**并退回初始值——`z-index` 变 `auto` 导致浮层层级塌陷、被遮罩压住点不动，圆角与间距归零——而 `tsc`/ESLint/`vite build` 全部照过，只有真人点到那个组件才暴露，属于典型的静默失效红线。
- 检查同时覆盖 `.css` 与 `.ts/.tsx/.vue/.svelte`：Tailwind arbitrary value（`z-[var(--z-overlay)]`）与内联 `style` 同样是 `var()` 引用，只扫样式表会整类漏检。
- 配置项 `cssVars.declareFrom`（把 `node_modules` 里的设计 token 包等未被 git 跟踪的声明源并入全集）与 `cssVars.ignorePrefixes`（默认忽略 `--radix-`/`--tw-`/`--vaul-`/`--sonner-`/`--swiper-` 这类框架运行时注入变量）。
- 新增导出 `collectDeclaredCssVars()`、`runCssVarChecks()` 与类型 `GuardCssVarsOptions`。

防误报设计：只检查新增行，存量项目接入不会被历史债淹没；声明全集为空时（非 git 环境／采集失败／项目本来没有自定义属性）整项跳过，不会把每个 `var()` 都判成未声明。仓库内声明用 `git ls-files` 采集，天然跳过 `node_modules` 与 `.gitignore` 内容，并计入 `style={{ '--x': v }}` 这类动态声明。

## [0.13.2] - 2026-08-04

### Changed
- `agentSizeWatch` 默认忽略所有 dot 开头目录（`.git`/`.claude`/`.worktrees`/`.codex`/`.gemini`/`.next`/`.cache` 等）——这些是 AI 工具链/缓存/第三方产物，不是拆分对象，扫描只会产出噪声；用户自定义 `exclude` 时也自动并入该规则，不再要求各项目手写 `.claude` 等条目。

## [0.13.1] - 2026-08-04

### Fixed
- `agentProjectGuide` 的 alias 检测改为 runtime-truth：插件在 vite 进程内直接读 `config.resolve.alias`（`configureServer` 时已 resolve），不再靠 tsconfig/vite 配置文本推断。此前文本扫描会因多行对象写法、`references`/`extends` 拆分配置、JSONC 注释/尾逗号而误报「未配 alias」。
- `inspectProject` 支持注入 `resolvedAlias` 运行时判定，传入即直接采信（true/false 均优先于推断）；新增导出 `aliasMatchesResolved()` 按 vite `matches` 语义精确匹配，兼容 string 与 RegExp `find`，且不会误中 vite 内置 `@vite/*` alias。

### Changed
- `hasAliasInTsConfig` 跟随 `references` / `extends` 链递归查找 `paths`，覆盖根 tsconfig 仅做 project references 的工程形态；tsconfig 按 JSONC 解析（剥注释/尾逗号）。
- `hasAliasInViteConfig` 支持 `alias: { '@': ... }` 多行对象写法。

## [0.13.0] - 2026-08-02

### Added
- 新增 `agentEyes()` 一站式本地开发入口：默认组合 `agentDebugger()`、客户端自动 `autoInstrument()` 注入、`agentProjectGuide()`、`agentSizeWatch()` 和 `agentGit({ guard: { level: 'block' } })`，普通 Vite 项目只需在 `vite.config.ts` 挂一次即可默认打开开发期能力。
- 新增 `agentProjectGuide()` 项目体检：识别 Vite 前端项目类型、源码目录、API/业务/路由/配置层级和 `@` alias，缺失时写入 `log/project-guide.json` 并在 dev 控制台给建议。
- 新增 dev HTML 自动埋点注入插件，`agentEyes()` 会向 HTML 注入 `autoInstrument()`，不再要求普通项目手动修改 `main.tsx/main.ts`；可通过 `agentEyes({ client: false })` 关闭。
- 新增 `agentEyes` 测试，覆盖默认能力组合、显式关闭和自动注入脚本。
- 新增 Vite 兼容矩阵 CI：对 `vite@4.5.14`、`5.4.21`、`6.4.3`、`7.3.6`、`8.2.0` 分别运行 typecheck、单测和构建；`peerDependencies` 收敛为 `vite >=4 <9`。

### Changed
- README、文档站 Quickstart、插件组合页、API 参考、`SKILL.md`、`AGENT_GUIDE.md` 和 `AGENT_BOOTSTRAP.md` 均改为优先推荐 `agentEyes()`；底层 `agentDebugger()` / `autoInstrument()` / `agentGit()` 仍保留给精细配置。
- README 和文档站恢复统一 Agent Eyes 品牌资产：banner、logo、favicon 和分享图不再使用 Vite 官方 logo。

## [0.12.0] - 2026-06-29

### Added
- 新增 `agentSizeWatch()` dev 插件：`apply: 'serve'`，dev 启动全量扫描源文件、热更新增量检查改动文件，行数超阈值在控制台 `[agent-eyes:size]` warn（只警告、不阻断、不影响 build）。补齐 `agentGuard` 仅在提交时拦超长文件的早期反馈缺口，尤其针对 AI 易堆超长的 CSS。
- CSS/SCSS/Sass/Less 使用更严的默认阈值（`cssWarn` 300 行），其它源码用通用阈值（`warn` 400 行，复用 `guard-types` 的 `DEFAULT_FILE_LENGTH_WARN`）；阈值、include/exclude、enabled 均可配置。
- 导出 `guard-core` 的 `lineCount()`，dev size watch 与 commit guard 共用行数统计逻辑，不重复造轮子。
- 新增 `agentSizeWatch` 测试：覆盖启动扫描、热更新增量、CSS 更严阈值、排除目录、禁用。
- `AgentGuardOptions.allowSecrets`：secret 检查白名单字面量，命中的行不计为泄漏。

### Fixed
- `agentGuard` 不再把 lockfile/压缩产物（`pnpm-lock.yaml`、`package-lock.json`、`yarn.lock`、`*.lock`、`go.sum`、`.min.js/.css` 等）计入 `fileLength` 行数硬限制——生成物非手写代码，行数无意义。
- `agentGit` 自动把自己配置的 webhook URL 注入 guard `allowSecrets`，避免 secret 检查把 agentGit **自己要 post 的** 飞书/钉钉/企微 webhook 当成泄漏拦下来（自伤）。

## [0.10.4] - 2026-06-28

### Added
- `agentDebugger()` / `agentProxy()` 增加配置诊断：endpoint 未以 `/` 开头、`flushMs` / `maxBytes` 过小、proxy target 非 `http(s)` 时输出 `[agent-eyes]` warning。
- 新增配置诊断测试，覆盖 `agentDebugger` 与 `agentProxy` 的 warning 行为。

### Changed
- 补强导出函数 JSDoc，让 `agentDebugger()`、`agentProxy()`、`autoInstrument()`、`installAgentErrorReporter()`、`installAgentInteractionTracer()` 在 IDE hover 和 `.d.ts` 中有更明确说明。
- `agentProxy({ extra: { configure } })` 现在会保留用户传入的 `configure` 回调，不再被 agent-eyes 自身监听器覆盖。

## [0.10.3] - 2026-06-28

### Added
- 新增 `AGENT_BOOTSTRAP.md`，明确 Codex、Claude Code、Gemini CLI、Hermes agent 的可用性、推荐入口文件和可复制指令片段。
- `AGENT_GUIDE.md` 增加 supported agents 说明，强调日志是普通文件，多个 agent 都能使用，但自动发现需要各自启动入口。

### Changed
- README、SKILL、运行时 `log/<port>/README.md` 均补充 `AGENT_BOOTSTRAP.md` 入口，避免 agent 只看到人类文档而不会主动使用日志。

## [0.10.2] - 2026-06-28

### Added
- 新增 `AGENT_GUIDE.md`，作为独立于 README 的 agent 操作手册，说明 setup 检查、日志入口、排查顺序和安全边界。

### Changed
- README 增加“文档入口”，明确区分人读 README、agent 读 `AGENT_GUIDE.md` / `log/README.md`、skill 机制读 `SKILL.md`。
- `SKILL.md` 版本同步到 `0.10.2`，运行时生成的 `log/<port>/README.md` 也指向 agent 操作手册。

## [0.10.1] - 2026-06-28

### Fixed
- 删除 README 中依赖 Bundlephobia 实时解析的 bundle size badge，避免 `img.shields.io/bundlephobia/minzip` 超时导致页面显示坏图。

## [0.10.0] - 2026-06-28

### Added
- **脱敏交互轨迹**：新增 `interaction.log`，记录 click/input/change/submit/route 顺序，帮助 agent 和人还原复现路径。
- **客户端交互 API**：新增 `installAgentInteractionTracer()` 与 `recordInteraction()`；`autoInstrument()` 默认启用交互轨迹，可用 `interactions: false` 关闭。
- **interaction 测试覆盖**：新增交互摘要、客户端上报、middleware 落盘测试，确保表单输入只写 `<redacted>`。

### Changed
- `package.json` 版本升至 `0.10.0`，README/SKILL 更新交互轨迹、日志速查和客户端 API。

### Safety
- 交互轨迹只保存目标摘要和路由路径，不保存 input/change 的真实值。

## [0.9.0] - 2026-06-28

### Added
- **脱敏登录态画像**：新增 `recordLoginSuccess()`，本地 dev 登录成功后可记录 `userId/email/name/roles/tenantId` 等安全字段，写入 `log/<port>/auth-state.json`，并注入只读 `window.__AGENT_EYES_AUTH__`，方便 agent 还原已登录 UI 和浏览器控制。
- **一次性登录态记录器**：新增 `installAgentAuthRecorder({ getProfile })`，由业务代码提供当前用户画像，插件只做脱敏记录，不抓 token/cookie。
- **auth-state 测试覆盖**：新增脱敏、BOM 注入、middleware 写入测试，确保不会保存原始邮箱、token、cookie、session 等敏感内容。

### Changed
- **本地产物忽略**：`.gitignore` 新增 `log/`、`.agent-eyes/`、`*.local.json`，避免运行时日志、登录态报告和本地调试 JSON 进入 Git。
- `package.json` 版本升至 `0.9.0`，README/SKILL 更新登录态画像使用说明。

### Safety
- 登录态画像只保留 allowlist 字段；`token`、`secret`、`password`、`authorization`、`cookie`、`session`、`refresh` 等敏感 key 会被丢弃，邮箱写入前脱敏。

## [0.8.0] - 2026-06-27

### Added
- **`agentGuard()` 提交前风险门禁**：新增独立 Vite 插件，在 dev 启动时安装本仓库 `pre-commit`，只检查 staged files，帮助人在提交前提前发现 secrets、超大文件、超长文件、TODO/FIXME/HACK、TypeScript `any` 和 `console.log`。
- **`agentGit({ guard })` 集成**：`agentGit` 可复用同一套 guard，执行顺序固定为 guard → 用户自定义 `precommit` 命令 → 提交成功后的 webhook。
- **agent 可读 guard 报告**：每次 guard 运行会写入 `log/guard-report.json`，包含 `level`、`passed`、`summary` 和明细项；报告写入失败只提示，不影响检查结论。
- **guard 测试基座**：新增 Vitest、`typecheck`、`build:tmp`，覆盖 staged-only、hook 安装、diff 解析、配置开关、hook ownership 和 agentGit 集成边界。

### Changed
- `package.json` 版本升至 `0.8.0`，README/SKILL 更新为 guard 和 `log/<port>/` 当前口径。

### Safety
- `agentGuard()` 和 `agentGit({ guard })` 默认只接管带 `agent-eyes managed` 标记的 hook；遇到用户自有 `pre-commit` / `post-commit` 默认跳过，不写 sidecar 脚本。
- `core.hooksPath` 被全局工具遮蔽时默认告警并跳过；只有显式 `agentGit({ claimHooksPath: true })` 才写本仓库 local config。

## [0.7.0] - 2026-06-24

### Added
- **多 webhook 推送**：`agentGit.webhook` 支持数组，可同时推送飞书、钉钉、企业微信或自定义平台。
- **提交信息增强**：默认 webhook payload 增加分支名称和 UTC 提交时间。

## [0.6.0] - 2026-06-24

### Added
- **日志按 dev 端口隔离**：`agentDebugger` 日志改写到 `log/<port>/`（在 server listening 后取真实端口），并在顶层写 `log/instances.json` 台账（端口/分支/pid/启动时间）。解决「同目录、不同端口的多个 dev server / 多 agent 并行时互相清空、交叉写入日志」。`agentProxy` 也归到同端口目录（复用 listening 时下发的端口）。

### Changed
- **日志读取路径变化（破坏性）**：原 `log/errors.log` 等改为 `log/<port>/errors.log`。agent 从 dev 启动输出拿到自己端口后读 `log/<port>/`；顶层 `log/README.md` + `instances.json` 指引定位。

## [0.5.0] - 2026-06-24

### Added
- **客户端错误上报节流**：`logError` / `installAgentErrorReporter`（含 `autoInstrument({errors:true})`）现对同一错误 **5s 内只上报一次**，并去除 HMR 版本戳（`?t=\d+`）再去重，从源头防渲染死循环 / SW 重试刷爆日志（吸收实战教训，可放心替代各项目自维护的错误上报）

## [0.4.1] - 2026-06-24

### Changed
- CI 发布改用 token 认证（`NPM_TOKEN` secret），修复 OIDC 可信发布未配置导致的 `git tag` → CI 自动发布失败（E404）

## [0.4.0] - 2026-06-24

### Added
- **`agentGit()` 插件**：让任意 Vite 项目**零配置**获得「提交前检查 + 提交后 webhook 推送」——dev 启动时幂等安装 git 钩子，无需各项目再配 husky / `.git/hooks`
  - `precommit`：提交前依次执行命令，任一非零退出即阻断提交
  - `webhook`：提交成功后推送，内置 `'feishu'` 格式，亦支持 `(info) => payload` 自定义函数（序列化进钩子脚本）
  - 钩子内容自包含，`git commit` 时独立运行，不依赖 dev server
  - `force` / `claimHooksPath` 选项：保护已有钩子、兼容全局 `core.hooksPath`（lefthook 等）

### 安全取向
- 只接管带 `agent-eyes managed` 标记的钩子，默认不覆盖用户已有钩子
- 绝不写入全局 hooks 目录；检测到全局 `core.hooksPath` 遮蔽时告警（或经 `claimHooksPath` 显式接管）
- 仅在传了 `precommit` / `webhook` 时启用，否则 no-op

## [0.3.0] - 2026-06-22

### Added
- **全控制台日志**：自动拦截 `console.log` / `warn` / `error` / `info` / `debug`，写入 `log/console.log`，保留原始行为
- **DOM 快照**：错误时自动 dump `document.body.innerHTML` 为 HTML 文件，存入 `log/snapshots/dom-{timestamp}.html`，无需 CDP
- **CDP 错误截图**：通过 Chrome DevTools Protocol 自动截取当前页面 PNG，存入 `log/snapshots/err-{timestamp}.png`
- **CDP 端口自动检测**：优先读 Chrome 进程参数，再扫描 9222-9232，无需手动配置端口
- `logConsole()` / `snapshotDom()` 客户端 API

### Fixed
- **控制台节流**：连续相同消息去重折叠（×N），批量 flush（500ms），上限 500 条/session，防高频输出撑爆日志
- **DOM 快照冷却**：2 秒 cooldown，防循环报错瞬间产生几百个文件
- **关联 ID**：同一次错误的 console/DOM/screenshot 自动带 `cid` 标签，agent 可按 ID 串联诊断

### Changed
- `installAgentErrorReporter` 现在同时拦截全控制台 + 触发 DOM 快照
- 日志文件新增 `console.log`，MANIFEST/README 自动更新

## [0.2.0] - 2026-06-16

### Added
- **一键自动埋点 `autoInstrument()`**：自动包装 `fetch` / `XMLHttpRequest` / 路由导航 / 全局错误，无需逐个拦截器手动埋点；各子项可独立开关，返回卸载函数
- **敏感字段自动脱敏**：`logApiCall` 默认对 `password` / `token` / `secret` / `authorization` 等字段打码，`entry.raw = true` 显式放行
- **`errors.log` 聚合去重**：相同签名折叠 + 频率计数，文件头部输出 `Top Errors`（按频率降序），省去 agent 自己数频率
- **路由导航自动监听**：`autoInstrument` 自动监听 `history.pushState` / `replaceState` / `popstate`
- **多代理分文件**：多个 `agentProxy` 按 target host 各自写 `proxy-<host>.log`，互不覆盖
- `agentDebugger` / `agentProxy` 新增 `flushMs`、`maxBytes` 选项

### Changed
- 日志写入改为 **内存 buffer + 节流批写**（默认 200ms），替代原来每条全量 read+write，大幅降低高频上报的 IO 开销与 dev server 阻塞
- **框架无关**：文档与示例去 React 化，明确支持任意前端框架（React / Vue / Svelte / Solid / 原生 JS）

### Fixed（经对抗式 code review，修复 12 项致命+高危问题）
- **🔴 致命：自动埋点递归**——上报请求自身触发包装后的 fetch/XHR 导致死循环/栈溢出，现已排除上报端点
- **🔴 致命：`method` 非字符串时 `toUpperCase()` 抛错**导致 `/dev/log` 整体挂死，已加类型防御 + try/catch 兜底
- **🔴 致命：重复调用包装**（React StrictMode / HMR 快速刷新）导致多层包装与 `console.error` 永久损坏，`autoInstrument` / `installAgentErrorReporter` 现已幂等
- **🔴 致命：多个 `agentProxy` 共用 `proxy.log` 互相清空**，现按 target host 分文件
- **🟠 脱敏正则误杀**：删除孤立 `key` / `auth`（误杀 React key、Map key），改为边界分隔符子串匹配，覆盖 `csrfToken` / `sessionToken` / `user_password` 等变体
- **🟠 `signature()` 过度归一**：不再把所有数字替换为 N，避免 `http=401` / `403` 等本质不同的错误被折叠成同一签名
- **🟠 大响应体内存翻倍**：`clone().text()` 无上限，现按 `content-length` / `content-type` 限制（>64KB 或非文本不读 body）
- **🟠 `ErrorAggregator.counts` Map 无限增长**：长 session 内存泄漏，现加上限淘汰最低频签名
- **🟠 middleware 无 body 大小限制**：可被超大上报 OOM 挂死 dev server，现限 1MB
- **🟠 XHR 实例复用时 `loadend` 监听器累积**导致重复上报 + 计数注水，现已清理
- **🟠 XHR `responseType` 非 text 时读 body 失败**：现按 responseType 分流读取
- **🟠 `parse` 失败的 body 直接写入**破坏日志结构：现压成单行

## [0.1.0] - 2026-06-16

### Added
- 首个版本：`agentDebugger` + `agentProxy` 服务端插件
- 客户端上报：`installAgentErrorReporter` / `logApiCall` / `logNav` / `logError`
- 三类结构化日志：`api-calls.log` / `errors.log` / `proxy.log`
- 招牌功能：本地 http 上游 `Set-Cookie` 改写（去 `Domain` / 剥 `Secure` / `SameSite=None → Lax`），解决「登录成功却一直 401」

[0.16.0]: https://github.com/webkubor/vite-plugin-agent-eyes/compare/v0.15.1...v0.16.0
[Unreleased]: https://github.com/webkubor/vite-plugin-agent-eyes/compare/v0.16.0...HEAD
[0.13.0]: https://github.com/webkubor/vite-plugin-agent-eyes/compare/v0.10.4...v0.13.0
[0.10.4]: https://github.com/webkubor/vite-plugin-agent-eyes/compare/v0.10.3...v0.10.4
[0.10.3]: https://github.com/webkubor/vite-plugin-agent-eyes/compare/v0.10.2...v0.10.3
[0.10.2]: https://github.com/webkubor/vite-plugin-agent-eyes/compare/v0.10.1...v0.10.2
[0.10.1]: https://github.com/webkubor/vite-plugin-agent-eyes/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/webkubor/vite-plugin-agent-eyes/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/webkubor/vite-plugin-agent-eyes/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/webkubor/vite-plugin-agent-eyes/releases/tag/v0.8.0
[0.7.0]: https://github.com/webkubor/vite-plugin-agent-eyes/compare/v0.6.0...HEAD
[0.6.0]: https://github.com/webkubor/vite-plugin-agent-eyes/releases/tag/v0.6.0
[0.5.0]: https://github.com/webkubor/vite-plugin-agent-eyes/releases/tag/v0.5.0
[0.4.1]: https://github.com/webkubor/vite-plugin-agent-eyes/releases/tag/v0.4.1
[0.4.0]: https://github.com/webkubor/vite-plugin-agent-eyes/releases/tag/v0.4.0
[0.3.0]: https://github.com/webkubor/vite-plugin-agent-eyes/releases/tag/v0.3.0
[0.2.0]: https://github.com/webkubor/vite-plugin-agent-eyes/releases/tag/v0.2.0
[0.1.0]: https://github.com/webkubor/vite-plugin-agent-eyes/releases/tag/v0.1.0
