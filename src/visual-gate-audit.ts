/**
 * 真实浏览器 UI 视觉门禁：页面内计算样式、对比度、几何与布局审计脚本。
 * 纯函数与浏览器可注入脚本与浏览器启动器解耦，方便单测与跨环境复用。
 */

export type VisualGateTheme = 'dark' | 'light'
export type VisualGateVlmMode = 'off' | 'auto' | 'required'
export type VisualGateVlmProvider = 'auto' | 'local' | 'gemini' | 'openai'
export type VisualGateDriver = 'auto' | 'lite-browser' | 'cdp'

export type VisualGateRule =
  | 'low-contrast'
  | 'cramped-button'
  | 'clipped-text'
  | 'oversized-button'
  | 'horizontal-overflow'
  | 'broken-image'
  | 'unstyled-dark-button'
  | 'sidebar-signal-color-leak'
  | 'card-head-orphan-wrap'
  | 'vlm-ui-review'

export interface VisualGateIssue {
  rule: VisualGateRule
  phase: string
  message: string
  selector?: string
  text?: string
  detail?: Record<string, unknown>
}

export interface VisualGateAuditConfig {
  /** 最低 WCAG 对比度阈值，默认 3.0（大号文本/UI 控件下限）。 */
  minContrast?: number
  /** 边框按钮最小水平内边距（px），默认 6。 */
  minPaddingX?: number
  /** 单行边框按钮最大合理高度（px），默认 64。 */
  maxButtonHeight?: number
  /** 启用的规则开关：深色页检测未样式化浏览器原生灰按钮，默认 true。 */
  checkUnstyledDarkButton?: boolean
  /** 检查页面整体水平溢出，默认 true。 */
  checkHorizontalOverflow?: boolean
  /** 检查破损图片，默认 true。 */
  checkBrokenImages?: boolean
  /** 可选：中性导航栏选择器，传入后启用高饱和信号色泄漏检查。 */
  navSelector?: string
  /** 中性导航项最高允许 HSL 饱和度（0–1），默认 0.30。 */
  maxNavSaturation?: number
  /** 可选：单行卡片头部选择器，传入后检查子元素是否折行产生孤立图标。 */
  singleRowHeaderSelector?: string
  /** 审计范围：default 全量检查，hover 仅检查交互对比度与文本裁切。 */
  mode?: 'default' | 'hover'
}

export interface VisualGateVlmResult {
  status: 'passed' | 'failed' | 'skipped'
  provider?: 'local' | 'gemini' | 'openai'
  command?: string
  reason?: string
  findings: string[]
  raw?: unknown
}

export interface VisualGatePageResult {
  route: string
  url: string
  theme: VisualGateTheme
  screenshot?: string
  issues: VisualGateIssue[]
  hoverChecked: number
  vlm?: VisualGateVlmResult
}

export interface VisualGateReport {
  ok: boolean
  baseUrl: string
  viewport: { width: number; height: number }
  driver: 'lite-browser' | 'cdp'
  browser: string
  vlmMode: VisualGateVlmMode
  totalIssues: number
  results: VisualGatePageResult[]
}

export interface VisualGateCookie {
  name: string
  value: string
  domain?: string
  path?: string
}

export interface VisualGateOptions {
  baseUrl: string
  routes?: string[]
  themes?: VisualGateTheme[]
  viewport?: { width: number; height: number }
  themeStorageKey?: string
  themeAttr?: string
  cookies?: VisualGateCookie[]
  waitFor?: string
  waitMs?: number
  hoverSelectors?: string[]
  autoHover?: boolean
  maxAutoHover?: number
  outDir?: string
  audit?: Omit<VisualGateAuditConfig, 'mode'>
  vlm?: VisualGateVlmMode
  vlmProvider?: VisualGateVlmProvider
  vlmModel?: string
  vlmBaseUrl?: string
  vlmApiKey?: string
  vlmFast?: boolean
  vlmBin?: string
  vlmContext?: string
  vlmCriteria?: string
  vlmZoom?: number
  driver?: VisualGateDriver
  profile?: string
  liteBrowserBin?: string
  chromePath?: string
  timeoutMs?: number
}

/** 构造在真实浏览器页面中执行的视觉审计脚本（返回 VisualGateIssue[]）。 */
export function buildVisualAuditScript(config: VisualGateAuditConfig = {}): string {
  const opts = {
    minContrast: config.minContrast ?? 3.0,
    minPaddingX: config.minPaddingX ?? 6,
    maxButtonHeight: config.maxButtonHeight ?? 64,
    checkUnstyledDarkButton: config.checkUnstyledDarkButton ?? true,
    checkHorizontalOverflow: config.checkHorizontalOverflow ?? true,
    checkBrokenImages: config.checkBrokenImages ?? true,
    navSelector: config.navSelector ?? '',
    maxNavSaturation: config.maxNavSaturation ?? 0.3,
    singleRowHeaderSelector: config.singleRowHeaderSelector ?? '',
    mode: config.mode ?? 'default',
  }
  return `(() => {
  const cfg = ${JSON.stringify(opts)};
  function parseRgba(str) {
    const m = /rgba?\\(\\s*(\\d+(?:\\.\\d+)?)[,\\s]+(\\d+(?:\\.\\d+)?)[,\\s]+(\\d+(?:\\.\\d+)?)(?:[,\\s/]+(\\d+(?:\\.\\d+)?))?\\s*\\)/.exec(str || '');
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  }
  function blend(fg, bg) {
    const a = fg[3];
    return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
  }
  function relLum([r, g, b]) {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  }
  function contrast(fg, bg) {
    const l1 = relLum(fg), l2 = relLum(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function hslSat([r, g, b]) {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
    const d = max - min;
    if (d === 0) return 0;
    const l = (max + min) / 2;
    return d / (1 - Math.abs(2 * l - 1));
  }
  function effectiveBg(el) {
    const layers = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const c = parseRgba(getComputedStyle(cur).backgroundColor);
      if (c && c[3] > 0) {
        layers.push(c);
        if (c[3] >= 0.99) break;
      }
      cur = cur.parentElement;
    }
    const isLight = document.documentElement.dataset.theme === 'light' ||
      (!document.documentElement.dataset.theme && !matchMedia('(prefers-color-scheme: dark)').matches);
    let acc = isLight ? [255, 255, 255, 1] : [15, 15, 17, 1];
    for (let i = layers.length - 1; i >= 0; i--) acc = blend(layers[i], acc);
    return acc;
  }
  function isVisible(el) {
    if (!el || el.closest('[data-visual-gate-ignore]')) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  }
  function describeEl(el) {
    const tag = el.tagName.toLowerCase();
    const id = el.id ? '#' + el.id : '';
    const cls = typeof el.className === 'string'
      ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 3).map((c) => '.' + c).join('')
      : '';
    return tag + id + cls;
  }

  const issues = [];
  const pageBg = effectiveBg(document.body || document.documentElement);
  const pageIsDark = relLum(pageBg) < 0.15;

  // 1. 交互控件对比度、内边距、裁切与深色页原生未样式化按钮检查
  const controls = document.querySelectorAll('button, a, [role="button"], [role="tab"], input[type="button"], input[type="submit"]');
  for (const el of controls) {
    if (!isVisible(el)) continue;
    const isDisabled = el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
    const text = (el.tagName === 'INPUT' ? el.value : (el.innerText || '')).trim();
    const s = getComputedStyle(el);
    const bg = effectiveBg(el);
    const sel = describeEl(el);

    if (text && !isDisabled) {
      const fg = parseRgba(s.color);
      if (fg) {
        const fgOpaque = fg[3] < 0.99 ? blend(fg, bg) : fg;
        const ratio = contrast(fgOpaque, bg);
        if (ratio < cfg.minContrast) {
          issues.push({
            rule: 'low-contrast',
            phase: cfg.mode,
            selector: sel,
            text: text.slice(0, 32),
            message: '低对比度 (' + ratio.toFixed(2) + ':1 < ' + cfg.minContrast + '): ' + sel + ' "' + text.slice(0, 24) + '"',
            detail: { ratio: Number(ratio.toFixed(2)), fg: s.color, bg: 'rgb(' + bg.slice(0, 3).map(Math.round).join(', ') + ')' },
          });
        }
      }
    }

    if (el.tagName === 'BUTTON' && text) {
      if (el.scrollWidth > el.clientWidth + 2 && s.overflowX !== 'visible') {
        issues.push({
          rule: 'clipped-text',
          phase: cfg.mode,
          selector: sel,
          text: text.slice(0, 32),
          message: '按钮文字被水平裁切 (' + el.scrollWidth + 'px > ' + el.clientWidth + 'px): ' + sel + ' "' + text.slice(0, 24) + '"',
          detail: { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth },
        });
      }

      if (cfg.mode === 'default') {
        const borderRgba = parseRgba(s.borderTopColor);
        const hasVisibleBorder = parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== 'none' && Boolean(borderRgba && borderRgba[3] > 0.02);
        const hasBox = hasVisibleBorder || (s.boxShadow && s.boxShadow !== 'none');
        if (hasBox) {
          const pl = parseFloat(s.paddingLeft) || 0;
          const pr = parseFloat(s.paddingRight) || 0;
          const firstChild = el.firstElementChild;
          const hasLeadingBadge = Boolean(firstChild && (firstChild.tagName === 'IMG' || firstChild.tagName === 'SVG' || /avatar/i.test(String(firstChild.className || ''))));
          const minLeft = hasLeadingBadge ? Math.min(4, cfg.minPaddingX) : cfg.minPaddingX;
          if (pl < minLeft || pr < cfg.minPaddingX) {
            issues.push({
              rule: 'cramped-button',
              phase: cfg.mode,
              selector: sel,
              text: text.slice(0, 32),
              message: '边框按钮内边距过窄 (pl=' + pl.toFixed(1) + ', pr=' + pr.toFixed(1) + '): ' + sel + ' "' + text.slice(0, 24) + '"',
              detail: { paddingLeft: pl, paddingRight: pr },
            });
          }
          const r = el.getBoundingClientRect();
          if (r.height > cfg.maxButtonHeight && !text.includes('\\n')) {
            issues.push({
              rule: 'oversized-button',
              phase: cfg.mode,
              selector: sel,
              text: text.slice(0, 32),
              message: '单行按钮高度异常 (' + Math.round(r.height) + 'px > ' + cfg.maxButtonHeight + 'px): ' + sel + ' "' + text.slice(0, 24) + '"',
              detail: { height: Math.round(r.height) },
            });
          }
        }

        // 深色页面里按钮回退成浏览器原生 ButtonFace 灰底黑字（典型原因：无效 variant 缺样式）
        if (cfg.checkUnstyledDarkButton && pageIsDark && !isDisabled) {
          const rawBg = parseRgba(s.backgroundColor);
          const rawFg = parseRgba(s.color);
          const isNativeGray = rawBg && rawBg[3] > 0.9 && rawBg[0] >= 232 && rawBg[1] >= 232 && rawBg[2] >= 232 &&
            Math.max(rawBg[0], rawBg[1], rawBg[2]) - Math.min(rawBg[0], rawBg[1], rawBg[2]) <= 6 &&
            rawBg[0] <= 245;
          const isPureBlackFg = rawFg && rawFg[0] <= 16 && rawFg[1] <= 16 && rawFg[2] <= 16;
          if (isNativeGray && isPureBlackFg) {
            issues.push({
              rule: 'unstyled-dark-button',
              phase: cfg.mode,
              selector: sel,
              text: text.slice(0, 32),
              message: '深色页按钮疑似缺失样式（回退为浏览器默认灰底黑字）: ' + sel + ' "' + text.slice(0, 24) + '"',
              detail: { bg: s.backgroundColor, fg: s.color },
            });
          }
        }
      }
    }
  }

  if (cfg.mode === 'default') {
    // 2. 页面水平溢出
    if (cfg.checkHorizontalOverflow) {
      const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
      if (docOverflow > 2) {
        issues.push({
          rule: 'horizontal-overflow',
          phase: cfg.mode,
          message: '页面出现水平溢出 (' + document.documentElement.scrollWidth + 'px > ' + window.innerWidth + 'px)',
          detail: { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth },
        });
      }
    }

    // 3. 破损图片
    if (cfg.checkBrokenImages) {
      for (const img of document.querySelectorAll('img')) {
        if (!isVisible(img)) continue;
        if (img.complete && img.naturalWidth === 0) {
          issues.push({
            rule: 'broken-image',
            phase: cfg.mode,
            selector: describeEl(img),
            message: '图片加载失败 (naturalWidth=0): ' + (img.getAttribute('src') || '(no src)'),
            detail: { src: img.getAttribute('src') || '' },
          });
        }
      }
    }

    // 4. 可选：中性导航信号色泄漏
    if (cfg.navSelector) {
      for (const item of document.querySelectorAll(cfg.navSelector)) {
        if (!isVisible(item)) continue;
        if (item.getAttribute('aria-current') || item.classList.contains('active') || item.getAttribute('data-active') === 'true') continue;
        const fg = parseRgba(getComputedStyle(item).color);
        if (fg) {
          const sat = hslSat(fg);
          if (sat > cfg.maxNavSaturation) {
            const label = (item.innerText || '').trim().slice(0, 24);
            issues.push({
              rule: 'sidebar-signal-color-leak',
              phase: cfg.mode,
              selector: describeEl(item),
              text: label,
              message: '中性导航项出现高饱和信号色 (sat=' + sat.toFixed(2) + ' > ' + cfg.maxNavSaturation + '): "' + label + '" ' + getComputedStyle(item).color,
              detail: { saturation: Number(sat.toFixed(2)), color: getComputedStyle(item).color },
            });
          }
        }
      }
    }

    // 5. 可选：单行卡片头折行（孤立图标/元素掉到第二行）
    if (cfg.singleRowHeaderSelector) {
      for (const head of document.querySelectorAll(cfg.singleRowHeaderSelector)) {
        if (!isVisible(head)) continue;
        const children = [...head.children].filter(isVisible);
        if (children.length < 2) continue;
        const first = children[0].getBoundingClientRect();
        for (let i = 1; i < children.length; i++) {
          const cr = children[i].getBoundingClientRect();
          if (cr.top >= first.bottom - 2) {
            issues.push({
              rule: 'card-head-orphan-wrap',
              phase: cfg.mode,
              selector: describeEl(children[i]),
              message: '单行卡片头元素折行到第二行: child[' + i + '] ' + describeEl(children[i]),
              detail: { firstBottom: Math.round(first.bottom), childTop: Math.round(cr.top) },
            });
          }
        }
      }
    }
  }

  return issues;
})()`
}

/** 构造收集可悬停目标中心坐标的页面脚本。 */
export function buildHoverTargetsScript(explicitSelectors: string[] = [], autoHover = true, maxAutoHover = 6): string {
  return `(() => {
  const explicit = ${JSON.stringify(explicitSelectors)};
  const auto = ${JSON.stringify(autoHover)};
  const maxAuto = ${JSON.stringify(maxAutoHover)};
  function visibleRect(el) {
    if (!el || el.closest('[data-visual-gate-ignore]')) return null;
    if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return null;
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return null;
    if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) return null;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) <= 0.05) return null;
    return r;
  }
  const seen = new Set();
  const targets = [];
  function push(el, label) {
    if (seen.has(el)) return;
    const r = visibleRect(el);
    if (!r) return;
    seen.add(el);
    targets.push({
      label,
      x: Math.round(r.left + r.width / 2),
      y: Math.round(r.top + r.height / 2),
    });
  }
  for (const sel of explicit) {
    try {
      const el = document.querySelector(sel);
      if (el) push(el, sel);
    } catch { /* ignore invalid selector */ }
  }
  if (auto) {
    const candidates = [...document.querySelectorAll('nav button, nav a, aside button, button, a[href]')];
    for (const el of candidates) {
      if (targets.length >= explicit.length + maxAuto) break;
      const text = (el.innerText || '').trim();
      if (!text) continue;
      push(el, el.tagName.toLowerCase() + ':' + text.slice(0, 18));
    }
  }
  return targets;
})()`
}

/** 将报告渲染为清晰可读的终端摘要。 */
export function formatVisualGateReport(report: VisualGateReport): string {
  const lines: string[] = []
  const status = report.ok ? 'PASS' : 'FAIL'
  lines.push(`[agent-eyes:visual-gate] ${status} (${report.totalIssues} issue${report.totalIssues === 1 ? '' : 's'}) · driver=${report.driver} · ${report.baseUrl} · ${report.viewport.width}x${report.viewport.height}`)
  for (const page of report.results) {
    const pageMark = page.issues.length === 0 ? '✓' : '✖'
    const vlmTag = page.vlm ? ` · vlm=${page.vlm.status}${page.vlm.provider ? `(${page.vlm.provider})` : ''}` : ''
    lines.push(`  ${pageMark} [${page.theme}] ${page.route} (hover=${page.hoverChecked}${vlmTag})${page.screenshot ? ` → ${page.screenshot}` : ''}`)
    for (const issue of page.issues) {
      lines.push(`      - [${issue.rule}/${issue.phase}] ${issue.message}`)
    }
  }
  return lines.join('\n')
}
