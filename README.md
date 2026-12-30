<h1 align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="https://cdn.jsdelivr.net/gh/webkubor/free-imgbed@main/projects/vite-plugin-agent-eyes/mark-v3-dark.svg"><img src="https://cdn.jsdelivr.net/gh/webkubor/free-imgbed@main/projects/vite-plugin-agent-eyes/mark-v3.svg" width="40" height="40" align="absmiddle" alt="" /></picture> vite-plugin-agent-eyes</h1>

<p align="center"><strong>简体中文</strong> / <a href="README.en.md">English</a></p>

<p align="center">让 AI agent 看见正在运行的网站。运行时错误、接口、路由和页面截图落成可读线索；人打开网页就能看见可视化面板。</p>

<p align="center">
  <a href="https://www.npmjs.com/package/vite-plugin-agent-eyes"><img src="https://img.shields.io/npm/v/vite-plugin-agent-eyes?style=flat&color=3fb950&logo=npm&label=npm" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/vite-plugin-agent-eyes"><img src="https://img.shields.io/npm/dm/vite-plugin-agent-eyes?style=flat&color=6d7f9c&label=downloads" alt="monthly npm downloads" /></a>
  <a href="https://github.com/webkubor/vite-plugin-agent-eyes/releases"><img src="https://img.shields.io/github/v/release/webkubor/vite-plugin-agent-eyes?style=flat&color=181717&label=release" alt="release" /></a>
  <a href="https://github.com/webkubor/vite-plugin-agent-eyes/actions/workflows/compat.yml?query=branch%3Amain"><img src="https://github.com/webkubor/vite-plugin-agent-eyes/actions/workflows/compat.yml/badge.svg?branch=main" alt="main 分支 Vite 兼容性 CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/webkubor/vite-plugin-agent-eyes?style=flat" alt="许可证" /></a>
</p>

<p align="center">
  <strong><a href="https://www.npmjs.com/package/vite-plugin-agent-eyes">npm 安装</a></strong> · <a href="#一分钟接入">快速上手</a> · <a href="https://webkubor.github.io/vite-plugin-agent-eyes/">在线文档</a> · <a href="https://webkubor.online/feedback?project=vite-plugin-agent-eyes">反馈</a> · <a href="./CHANGELOG.md">更新日志</a> · <a href="LICENSE">许可证</a>
</p>

<p align="center">
  <img src="assets/demo/agent-eyes-v0.17.1-log.png" alt="Agent Eyes 0.17.1 隔离演示：模拟异常写入本地 errors.log" width="900" />
</p>

> 这是 npm 版 0.17.1 在隔离 Vite 8 示例中的真实画面：触发模拟异常后，页面读取插件写出的本地 `errors.log`。[素材与采样说明](./assets/demo/README.md)。

### 0.22.1 修复：node16 / nodenext 下类型不再退化为 any

<p align="center">
  <img src="assets/demo/agent-eyes-v0.22.1-nodenext-types.png" alt="同一份 vite.config.ts 在 nodenext 下：0.22.0 写错 visual.position 不报错，0.22.1 被 tsc 拦下" width="900" />
</p>

> 本机实测：`module` / `moduleResolution` 设为 `nodenext` 时，0.22.0 的类型声明找不到相对导入，配置项悄悄变成 any；0.22.1 补齐了 `.js` 扩展名，拼错的取值会被 tsc 报出来。对应 [#26](https://github.com/webkubor/vite-plugin-agent-eyes/issues/26)。

## 30 秒看懂它

https://github.com/user-attachments/assets/e039b812-c366-421f-9f08-afdee5ea428a

| 以前排查要做的事 | 现在打开网页就能看到 |
|---|---|
| 截图发给 agent，再解释“我在哪个页面” | 按项目和路由匹配标签页，截图带项目、路由与时间标记 |
| 翻配置猜当前连了哪个 API、用哪个环境 | 启动横幅直接列环境、代理目标、别名和技术栈 |
| 手工确认 robots、sitemap、llms.txt | 网页面板显示文件状态与风险；源码存在不等于线上已收录 |
| 复现错误后翻散落的 console 和网络请求 | 结构化错误、API、交互与代理层日志留给 agent 自己读 |
| 上线才发现某个 env 开关只在测试环境有 | 提交时硬拦环境文件分叉：非寻址类变量两环境必须一致 |

<div align="center">

**一次接入，默认开启。** 除了 Chrome 截图需要浏览器开放 CDP，其余能力开箱即用；不需要的能力可单独关闭。

</div>

## 一分钟接入

```bash
pnpm add -D vite-plugin-agent-eyes
```

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import { agentEyes } from 'vite-plugin-agent-eyes'

export default defineConfig({
  plugins: [...agentEyes()],
})
```

启动 `vite dev`，终端会显示项目概况，网页右下角会出现 **Agent Eyes**。已有 Vite 代理想查 cookie 和代理请求时，可以把 target 包成 [`agentProxy()`](https://webkubor.github.io/vite-plugin-agent-eyes/api/agent-proxy)；基础接入不需要代理配置。

React、Vue、Svelte、Solid 与原生 JS 均可用。CI 验证 Vite 4–8；安装声明为 `vite >=4 <10`（Vite 9 尚未进矩阵）。

## 真实的 401，别让 agent 盲猜

登录请求成功，下一个接口却返回 401。浏览器 `fetch` 看不到完整的 `Set-Cookie` / `Cookie` 代理链路；`agentProxy()` 会记录实际请求与响应的 cookie 属性，并在本地 HTTP 开发环境修正常见的 Domain / Secure / SameSite 问题。[看这个案例](https://webkubor.github.io/vite-plugin-agent-eyes/guide/case-401)。

### 设计 token 提交检查（0.18.0+）

`designTokens` 默认启用、严重度为 `warn`，只检查 staged 新增行。检测 `.css/.scss/.less/.vue/.tsx/.jsx/.ts/.js/.astro/.svelte` 中的 3/4/6/8 位 hex、`rgb/rgba/hsl/hsla/oklch/oklab/lab/lch/color()` 数值字面量及 Tailwind `bg-[#fff]` 等任意值。提示：「硬编码颜色，应使用项目 tokens（见 DESIGN.md）」。

```ts
agentGit({
  guard: {
    checks: {
      designTokens: {
        level: 'block', // 默认 warn；guard.level: 'warn' 仍会降级
        tokenFiles: ['**/tokens.*', '**/*tokens*.css', '**/theme.*', '**/design-tokens/**', '**/styles/variables.*'],
        allowValues: ['#000', 'rgb(0 0 0)'],
      },
    },
  },
})
```

也可写 `designTokens: false` 关闭、`designTokens: 'block'` 阻断，或在 `checks: ['designTokens']` 中单独启用。`tokenFiles` 替换默认列表，路径相对仓库根，支持 `*`、`**`、`?`（`**/` 可匹配根目录）。`allowValues` 精确匹配单个颜色字面量，忽略大小写和首尾空格。

默认豁免上述 token 文件、自定义属性声明、行注释/块注释/HTML 注释、测试与 fixture 目录及 `.test/.spec/.fixture` 文件；SVG 资源不参与扫描。`transparent`、`currentColor`、`inherit` 和纯 `var()` 引用不报告。同一行普通声明仍会检查，每行最多报告一次。此检查是轻量文本检查，不解析完整 CSS/JS AST；跨行颜色函数、计算表达式与命名颜色不在当前检测范围。升级或改配置后重新启动 dev，以重写 Git hook。

## 更多能力与边界

[可视化面板与截图](https://webkubor.github.io/vite-plugin-agent-eyes/guide/visual) · [日志怎么看](https://webkubor.github.io/vite-plugin-agent-eyes/guide/logs) · [环境与工程体检](https://webkubor.github.io/vite-plugin-agent-eyes/api/agent-project-guide) · [提交前 Guard](https://webkubor.github.io/vite-plugin-agent-eyes/guide/guard) · [完整 API](https://webkubor.github.io/vite-plugin-agent-eyes/api/agent-eyes)

在 Agent Eyes 面板里切换悬浮入口的显示和位置。隐藏后访问 `/__agent-eyes` 可以恢复。项目可用 `visual.position` 和 `visual.offset` 设默认位置，或用 `visual.launcher: false` 只关闭入口。

截图仅在找到**唯一匹配当前项目与路由**的 CDP 页面时生成；检测到 robots / sitemap 也不代表线上可访问或已收录。运行时日志、面板和截图只在 dev 生效；版本戳记也参与构建。详细条件与关闭选项见[文档](https://webkubor.github.io/vite-plugin-agent-eyes/guide/install)。

复杂排障留给 [AGENT_GUIDE.md](./AGENT_GUIDE.md) 和自动生成的 `log/README.md`；如果需要让 agent 主动发现插件，读 [AGENT_BOOTSTRAP.md](./AGENT_BOOTSTRAP.md)。

## Star History

<a href="https://www.star-history.com/#webkubor/vite-plugin-agent-eyes&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=webkubor/vite-plugin-agent-eyes&amp;type=Date&amp;theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=webkubor/vite-plugin-agent-eyes&amp;type=Date" />
    <img alt="Star History Chart for webkubor/vite-plugin-agent-eyes" src="https://api.star-history.com/svg?repos=webkubor/vite-plugin-agent-eyes&amp;type=Date" width="100%" />
  </picture>
</a>

### 多语言提交检查（0.19.0+）

`i18n` 默认启用、严重度为 `block`：提交动了语言包时，源语言本次新增的 key 每种支持语言都要有，占位符（`{{x}}` / `{x}`）要和源一致，JSON 解析失败直接拦。只看本次新增，存量缺口不阻断；语言包目录（`src/locales` 等）和语言列表自动探测。

```ts
agentGit({ guard: { checks: { i18n: { sourceLanguages: ['zh', 'en'] } } } })
```

详见 [Guard 指南](https://webkubor.github.io/vite-plugin-agent-eyes/guide/guard)。

### 静态资源检查（0.23.0+）

`staticAssets` 默认启用、严重度为 `block`，防止图片和视频被直接打进代码包。提交时：视频阻断；图片超过 200 KB 阻断；新放进 `public/` 的图片没有任何代码引用阻断；新增行里写死的资源链接会真的访问一遍，404 阻断（超时、5xx 只警告）。打包时再全量扫一遍 `public/`，没引用的文件、视频、超限图片逐个列出并中断构建。

```ts
agentGit({
  guard: {
    checks: {
      staticAssets: { imageBlockBytes: 200 * 1024, unreferenced: true, links: true },
    },
  },
})
```

只用了 `agentGit`、没装 `agentEyes` 的项目，打包检查不会自动挂上，在 `vite.plugins` 里加一行：`agentAssetGuardFromGuard(<与 agentGit 相同的 guard 配置>)`（返回 `null` 表示检查已关闭，Vite 会忽略）。

确需留在包里的文件（分享图、站点图标等），在仓库根的 `agent-eyes.assets.json` 写明原因：

```json
{ "public/og-image.png": "分享图必须同域", "public/brand/*.svg": "品牌 logo 随包发布" }
```

不需要时 `checks: { staticAssets: false }` 关闭，或 `{ staticAssets: 'warn' }` 只提示不阻断。

> 升级插件后先启动一次 `vite dev`：pre-commit hook 只在这时重新生成，否则提交期还是旧检查（打包期检查不受影响）。

### 真实浏览器 UI 视觉门禁（0.20.0+）

纯代码层 `designTokens` 拦不住「变量存在但渲染成同色块 / 悬停隐形字 / 按钮回退原生灰 / 边框挤压裁切」。`agent-eyes visual-gate` 采用双驱动（`--driver auto`：本机已装 [`lite-browser`](https://github.com/webkubor/lite-browser) 时优先复用并支持 `--profile` 复用已登录会话；云端 Linux CI 自动回退直连 CDP，全程不强依赖 Playwright），在明暗双主题与真实鼠标悬停态下做渲染级硬拦截，并可选串联本机 `mlx-vlm-kit`（`vlm ui-review`）做第二道离线审图复核：

```bash
npx agent-eyes visual-gate \
  --start-cmd "pnpm preview --port 4173" \
  --url http://127.0.0.1:4173 \
  --routes /,/settings \
  --themes dark,light \
  --out-dir artifacts/ui-gate \
  --vlm auto --vlm-provider auto   # 有 GEMINI_API_KEY 走 2-4s 并发 Gemini Flash，否则走本机 vlm --fast
```

GitHub / GitLab 多项目复用见 [`webkubor/app-ci`](https://github.com/webkubor/app-ci) 的 `ui-visual-gate.yml` 模板。

MIT · [Issues](https://github.com/webkubor/vite-plugin-agent-eyes/issues)
