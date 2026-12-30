<h1 align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="https://cdn.jsdelivr.net/gh/webkubor/free-imgbed@main/projects/vite-plugin-agent-eyes/mark-v3-dark.svg"><img src="https://cdn.jsdelivr.net/gh/webkubor/free-imgbed@main/projects/vite-plugin-agent-eyes/mark-v3.svg" width="40" height="40" align="absmiddle" alt="" /></picture> vite-plugin-agent-eyes</h1>

<p align="center"><a href="README.md">简体中文</a> / <strong>English</strong></p>

<p align="center">Give your AI agent eyes on the running website. Errors, requests, routes, and screenshots become readable evidence. Humans get a visual panel right on the page.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/vite-plugin-agent-eyes"><img src="https://img.shields.io/npm/v/vite-plugin-agent-eyes?style=flat&color=3fb950&logo=npm&label=npm" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/vite-plugin-agent-eyes"><img src="https://img.shields.io/npm/dm/vite-plugin-agent-eyes?style=flat&color=6d7f9c&label=downloads" alt="monthly npm downloads" /></a>
  <a href="https://github.com/webkubor/vite-plugin-agent-eyes/releases"><img src="https://img.shields.io/github/v/release/webkubor/vite-plugin-agent-eyes?style=flat&color=181717&label=release" alt="release" /></a>
  <a href="https://github.com/webkubor/vite-plugin-agent-eyes/actions/workflows/compat.yml?query=branch%3Amain"><img src="https://github.com/webkubor/vite-plugin-agent-eyes/actions/workflows/compat.yml/badge.svg?branch=main" alt="Vite compatibility CI on main" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/webkubor/vite-plugin-agent-eyes?style=flat" alt="license" /></a>
</p>

<p align="center">
  <strong><a href="https://www.npmjs.com/package/vite-plugin-agent-eyes">Install from npm</a></strong> · <a href="#start-in-a-minute">Quick start</a> · <a href="https://webkubor.github.io/vite-plugin-agent-eyes/">Documentation</a> · <a href="https://webkubor.online/en/feedback?project=vite-plugin-agent-eyes">Feedback</a> · <a href="./CHANGELOG.md">Changelog</a> · <a href="LICENSE">License</a>
</p>

<p align="center">
  <img src="assets/demo/agent-eyes-v0.17.1-log.png" alt="Agent Eyes 0.17.1 isolated demo: a simulated error written to local errors.log" width="900" />
</p>

> The npm release 0.17.1 running in an isolated Vite 8 example: after a simulated browser error, the page reads the plugin's actual local `errors.log`. [Capture details](./assets/demo/README.md).

### 0.22.1 fix: types no longer degrade to any under node16 / nodenext

<p align="center">
  <img src="assets/demo/agent-eyes-v0.22.1-nodenext-types.png" alt="Same vite.config.ts under nodenext: 0.22.0 accepts a wrong visual.position silently, 0.22.1 is caught by tsc" width="900" />
</p>

> Measured locally: with `module` / `moduleResolution` set to `nodenext`, 0.22.0's declaration files could not resolve relative imports, so options silently became any. 0.22.1 adds the `.js` extensions and tsc reports the typo again. See [#26](https://github.com/webkubor/vite-plugin-agent-eyes/issues/26).

## See it in 30 seconds

https://github.com/user-attachments/assets/e039b812-c366-421f-9f08-afdee5ea428a

| Before | With Agent Eyes |
|---|---|
| Send an agent a screenshot and explain which page it came from | Match the project and route, then label the screenshot with project, route, and time |
| Guess the environment and API target from config files | Read the startup banner: mode, proxies, aliases, and stack |
| Check robots, sitemap, and llms.txt by hand | Inspect them from the page; source files alone do not prove search indexing |
| Reproduce a bug and sift through scattered console and network output | Let the agent read structured errors, API calls, interactions, and proxy logs |
| Discover an env-flagged feature only after it ships | Commit guard blocks env-file drift: non-addressing vars must match across environments |

<div align="center">

**One setup, on by default.** Chrome screenshots need a CDP-enabled browser; other capabilities work out of the box. Turn off individual features if you don't need them.

</div>

## Start in a minute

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

Run `vite dev`. A project summary appears in your terminal; the **Agent Eyes** entry appears at the bottom-right of the page. Already have a Vite proxy and need cookie or proxy diagnostics? Wrap its target with [`agentProxy()`](https://webkubor.github.io/vite-plugin-agent-eyes/api/agent-proxy). A proxy is optional for the basic setup.

Works with React, Vue, Svelte, Solid, and plain JS. CI verifies Vite 4–8; the peer range is `vite >=4 <10` (Vite 9 has not entered the matrix).

## A real 401, without guesswork

A login request succeeds, then the next call returns 401. Browser `fetch` cannot show the complete proxy `Set-Cookie` / `Cookie` exchange. `agentProxy()` records the actual request and response cookie attributes and repairs common Domain / Secure / SameSite problems in local HTTP development. [See the case study](https://webkubor.github.io/vite-plugin-agent-eyes/guide/case-401).

## Explore further

[Visual panel and screenshots](https://webkubor.github.io/vite-plugin-agent-eyes/guide/visual) · [Reading the logs](https://webkubor.github.io/vite-plugin-agent-eyes/guide/logs) · [Environment and engineering checks](https://webkubor.github.io/vite-plugin-agent-eyes/api/agent-project-guide) · [Pre-commit guard](https://webkubor.github.io/vite-plugin-agent-eyes/guide/guard) · [Full API](https://webkubor.github.io/vite-plugin-agent-eyes/api/agent-eyes)

Show, hide or move the floating launcher in the Agent Eyes panel. Reopen `/__agent-eyes` to restore it. Set project defaults with `visual.position` and `visual.offset`, or disable injection with `visual.launcher: false`.

Screenshots require one uniquely matching CDP page for the current project and route. Finding robots or a sitemap locally does not prove they are publicly reachable or indexed. Logs, panel, and screenshots are dev-only; the version stamp also applies to builds. [Installation notes and switches](https://webkubor.github.io/vite-plugin-agent-eyes/guide/install).

Leave the detailed debugging to [AGENT_GUIDE.md](./AGENT_GUIDE.md) and the generated `log/README.md`. To teach an agent to discover the tool on its own, use [AGENT_BOOTSTRAP.md](./AGENT_BOOTSTRAP.md).

## Star History

<a href="https://www.star-history.com/#webkubor/vite-plugin-agent-eyes&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=webkubor/vite-plugin-agent-eyes&amp;type=Date&amp;theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=webkubor/vite-plugin-agent-eyes&amp;type=Date" />
    <img alt="Star History Chart for webkubor/vite-plugin-agent-eyes" src="https://api.star-history.com/svg?repos=webkubor/vite-plugin-agent-eyes&amp;type=Date" width="100%" />
  </picture>
</a>

MIT · [Issues](https://github.com/webkubor/vite-plugin-agent-eyes/issues)

## Design token guard (0.18.0+)

`designTokens` warns by default when staged additions contain hardcoded hex colors, numeric CSS color functions, or Tailwind arbitrary colors. Enable blocking with `agentGit({ guard: { checks: { designTokens: 'block' } } })`; global `level: 'warn'` still downgrades it.

For exceptions use `designTokens: { level: 'warn', tokenFiles: ['**/tokens.*', '**/*tokens*.css', '**/theme.*', '**/design-tokens/**', '**/styles/variables.*'], allowValues: ['#000'] }`. `tokenFiles` replaces the defaults and supports `*`, `**`, and `?`; allowed values match case-insensitively after trimming. Token declarations, comments, tests, fixtures, and SVG assets are exempt. This is a lightweight added-line check, not a CSS/JS parser: multiline functions, computed expressions, and named colors are outside its scope. Restart dev after upgrading to regenerate the hook. See the [API guide](https://webkubor.github.io/vite-plugin-agent-eyes/api/agent-guard).

## i18n guard (0.19.0+)

`i18n` blocks by default when a commit touches locale files: every key newly added to a source language (default `en`; set `sourceLanguages: ['zh', 'en']`) must exist in every supported language, and placeholders (`{{x}}` / `{x}`) must match the source. Invalid locale JSON is blocked. Only new keys are checked, so existing gaps never block. The locale directory and language list are detected automatically. See the [Guard guide](https://webkubor.github.io/vite-plugin-agent-eyes/guide/guard).

## Static asset guard (0.23.0+)

`staticAssets` is on by default with `block` severity, so images and videos don't end up inside the bundle. On commit: video files are blocked, images over 200 KB are blocked, and a new file dropped into `public/` that nothing references is blocked. Hardcoded asset URLs on added lines are actually fetched: 404 blocks, while timeouts and 5xx only warn. At build time the whole `public/` folder is scanned and the build stops with a list of unreferenced files, videos and oversized images.

```ts
agentGit({ guard: { checks: { staticAssets: { imageBlockBytes: 200 * 1024, unreferenced: true, links: true } } } })
```

Files that must ship with the bundle (social share images, favicons) are exempted in `agent-eyes.assets.json` at the repo root, each with a reason:

```json
{ "public/og-image.png": "share image must be same-origin" }
```

Turn it off with `checks: { staticAssets: false }`, or downgrade to a warning with `{ staticAssets: 'warn' }`.

## Real-browser UI visual gate (0.20.0+)

Code-only token checks cannot catch rendered regressions such as same-color-on-same-color blocks, hover-state invisible text, unstyled dark-mode fallback buttons, or cramped/clipped buttons. `agent-eyes visual-gate` uses a dual driver (`--driver auto`: prefers local [`lite-browser`](https://github.com/webkubor/lite-browser) with optional `--profile` login reuse when installed, and falls back to direct headless Chromium CDP in cloud CI — no Playwright install required) across light/dark themes and real mouse hover states, saving screenshots and JSON reports on failure, with an optional second-pass offline review via `mlx-vlm-kit` (`--vlm auto|required`):

```bash
npx agent-eyes visual-gate \
  --start-cmd "pnpm preview --port 4173" \
  --url http://127.0.0.1:4173 \
  --routes /,/settings \
  --themes dark,light \
  --out-dir artifacts/ui-gate \
  --vlm auto --vlm-provider auto   # uses concurrent Gemini Flash when GEMINI_API_KEY is set, or local vlm --fast
```

For multi-repo CI reuse, see `ui-visual-gate.yml` in [`webkubor/app-ci`](https://github.com/webkubor/app-ci).
