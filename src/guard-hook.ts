/**
 * agentGuard hook 脚本生成（§agentGuard）
 * 路由：无
 * API：无；生成无 dev server 依赖的自包含 Node ESM Git hook。
 */

import { normalizeGuardConfig } from './guard-core.js'
import { runDesignTokenChecks } from './guard-design-tokens.js'
import { ASSET_CHECKABLE_PUBLIC, ASSET_IMAGE_PATTERN, ASSET_SKIP_DIR, ASSET_VIDEO_PATTERN, assetAllowReason, collectAssetReferences, isDynamicAssetDir, matchesAssetGlob, readAssetAllowFile, runStaticAssetChecks } from './guard-assets.js'
import type { AgentGuardOptions, NormalizedStaticAssetsCheck } from './guard-types.js'

const HOOK_RUNTIME_SOURCE = String.raw`
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_REPORT_FILE = 'log/guard-report.json';
const DEFAULT_LARGE_FILE_BLOCK_BYTES = 1024 * 1024;
const DEFAULT_FILE_LENGTH_WARN = 400;
const DEFAULT_FILE_LENGTH_BLOCK = 800;
const GENERATED_FILE_PATTERN = /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?|composer\.lock|Cargo\.lock|poetry\.lock|Gemfile\.lock|Podfile\.lock|go\.sum)$|\.min\.(?:js|css)$/;
const HISTORY_DOCUMENT_PATTERN = /(?:^|\/)(?:CHANGELOG|HISTORY)\.md$/i;
const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH |)?PRIVATE KEY-----/,
  /\b(?:token|secret|api[_-]?key|access[_-]?token|refresh[_-]?token)\b\s*[:=]\s*['"][^'"]{12,}['"]/i,
  /\bsk[-_](?:live|test|proj)[-_][a-z0-9_-]{12,}/i,
  /https:\/\/(?:open\.feishu\.cn|oapi\.dingtalk\.com|qyapi\.weixin\.qq\.com)\/[^\s'"]+/i,
];
const GIT_DIFF_ARGS = ['diff', '--cached', '--unified=0', '--no-ext-diff'];

function severityFor(level, requested, fallback) {
  if (level === 'warn') return 'warn';
  if (requested === 'warn' || requested === 'block') return requested;
  return fallback;
}

function enabledFor(checks, key) {
  if (!checks) return true;
  if (Array.isArray(checks)) return checks.includes(key);
  return checks[key] !== false;
}

function switchValue(checks, key) {
  if (!checks || Array.isArray(checks)) return undefined;
  const value = checks[key];
  return value && typeof value === 'object' ? undefined : value;
}

function largeFilesOptions(checks) {
  if (!checks || Array.isArray(checks)) return {};
  return checks.largeFiles && typeof checks.largeFiles === 'object' ? checks.largeFiles : {};
}

function fileLengthOptions(checks) {
  if (!checks || Array.isArray(checks)) return {};
  return checks.fileLength && typeof checks.fileLength === 'object' ? checks.fileLength : {};
}

function normalizedSwitch(level, checks, key, fallback) {
  return { enabled: enabledFor(checks, key), severity: severityFor(level, switchValue(checks, key), fallback) };
}

function normalizeGuardConfig(options = {}) {
  const level = options.level ?? 'block';
  const checks = options.checks;
  const largeFiles = largeFilesOptions(checks);
  const fileLength = fileLengthOptions(checks);
  return {
    level,
    reportFile: options.reportFile ?? DEFAULT_REPORT_FILE,
    allowSecrets: options.allowSecrets ?? [],
    checks: {
      designTokens: DESIGN_TOKENS_CONFIG,
      secrets: normalizedSwitch(level, checks, 'secrets', 'block'),
      largeFiles: { enabled: enabledFor(checks, 'largeFiles'), severity: severityFor(level, switchValue(checks, 'largeFiles'), 'block'), blockBytes: largeFiles.blockBytes ?? DEFAULT_LARGE_FILE_BLOCK_BYTES },
      fileLength: { enabled: enabledFor(checks, 'fileLength'), severity: severityFor(level, switchValue(checks, 'fileLength'), 'warn'), warn: fileLength.warn ?? DEFAULT_FILE_LENGTH_WARN, block: fileLength.block ?? DEFAULT_FILE_LENGTH_BLOCK },
      todo: normalizedSwitch(level, checks, 'todo', 'warn'),
      noAny: normalizedSwitch(level, checks, 'noAny', 'warn'),
      noConsoleLog: normalizedSwitch(level, checks, 'noConsoleLog', 'warn'),
    },
  };
}

function gitText(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function gitBuffer(cwd, args) {
  return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
}

function parseAddedLines(diff) {
  const addedLines = [];
  let nextLine;
  for (const rawLine of diff.split(/\r?\n/)) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(rawLine);
    if (hunk) nextLine = Number(hunk[1]);
    else if (nextLine !== undefined && rawLine.startsWith('+')) {
      addedLines.push({ line: nextLine, text: rawLine.slice(1) });
      nextLine += 1;
    } else if (nextLine !== undefined && (!rawLine.startsWith('-') || rawLine.startsWith('---'))) {
      nextLine += rawLine.startsWith(' ') ? 1 : 0;
    }
  }
  return addedLines;
}

function splitNul(buffer) {
  return buffer.toString('utf8').split('\0').filter(Boolean);
}

function collectStagedFiles(cwd) {
  const names = splitNul(gitBuffer(cwd, ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR']));
  return names.map((filePath) => stagedFileFromPath(cwd, filePath));
}

function stagedFileFromPath(cwd, filePath) {
  try {
    const buffer = gitBuffer(cwd, ['show', ':' + filePath]);
    const binary = buffer.includes(0);
    const diff = binary ? '' : gitText(cwd, [...GIT_DIFF_ARGS, '--', filePath]);
    return { path: filePath, content: binary ? '' : buffer.toString('utf8'), addedLines: binary ? [] : parseAddedLines(diff), bytes: buffer.byteLength, binary };
  } catch {
    return { path: filePath, content: '', addedLines: [], bytes: 0, binary: true };
  }
}

function isTypeScriptFile(filePath) {
  return /\.(?:ts|tsx)$/.test(filePath);
}

function isConsoleLogFile(filePath) {
  return /\.(?:ts|tsx|js|jsx|vue|svelte)$/.test(filePath);
}

function lineCount(content) {
  if (!content) return 0;
  const withoutFinalNewline = content.replace(/\r?\n$/, '');
  return withoutFinalNewline ? withoutFinalNewline.split(/\r?\n/).length : 0;
}

function secretLineKeys(addedLines, allowSecrets) {
  const keys = new Set();
  for (const added of addedLines) {
    if (allowSecrets.some((allowed) => added.text.includes(allowed))) continue;
    if (SECRET_PATTERNS.some((pattern) => pattern.test(added.text))) keys.add(added.line);
  }
  return keys;
}

function addedLineItem(check, severity, file, added, message) {
  return { check, severity, file: file.path, line: added.line, message };
}

function stripCommentAndStringText(text) {
  const quotePattern = new RegExp('([\\x22\\x27\\x60])(?:\\\\.|(?!\\1).)*\\1', 'g');
  return text.replace(quotePattern, '').replace(/\/\*.*?\*\//g, '').split('//')[0] ?? '';
}

function hasTypeAny(text) {
  const code = stripCommentAndStringText(text);
  return /:\s*any\b/.test(code) || /\bas\s+any\b/.test(code) || /<\s*any\s*>/.test(code) || /<[^>\n]*\bany\b[^>\n]*>/.test(code);
}

function runTextChecks(file, config, references) {
  const items = [];
  if (config.checks.largeFiles.enabled && file.bytes > config.checks.largeFiles.blockBytes) {
    items.push({ check: 'largeFiles', severity: config.checks.largeFiles.severity, file: file.path, message: String(file.bytes) + ' bytes exceeds ' + String(config.checks.largeFiles.blockBytes) + ' bytes' });
  }
  const lines = lineCount(file.content);
  const skipLength = GENERATED_FILE_PATTERN.test(file.path) || HISTORY_DOCUMENT_PATTERN.test(file.path);
  if (config.checks.fileLength.enabled && !skipLength && lines >= config.checks.fileLength.block) {
    items.push({ check: 'fileLength', severity: config.level === 'warn' ? 'warn' : 'block', file: file.path, message: String(lines) + ' lines exceeds block threshold ' + String(config.checks.fileLength.block) });
  } else if (config.checks.fileLength.enabled && !skipLength && lines >= config.checks.fileLength.warn) {
    items.push({ check: 'fileLength', severity: config.checks.fileLength.severity, file: file.path, message: String(lines) + ' lines exceeds warn threshold ' + String(config.checks.fileLength.warn) });
  }
  const secretLines = config.checks.secrets.enabled ? secretLineKeys(file.addedLines, config.allowSecrets) : new Set();
  if (config.checks.secrets.enabled) for (const added of file.addedLines) {
    if (secretLines.has(added.line)) items.push(addedLineItem('secrets', config.checks.secrets.severity, file, added, '疑似 hardcoded secret/token/webhook'));
  }
  if (config.checks.todo.enabled) for (const added of file.addedLines) {
    if (!secretLines.has(added.line) && /\b(?:TODO|FIXME|HACK)\b/.test(added.text)) items.push(addedLineItem('todo', config.checks.todo.severity, file, added, '新增 TODO/FIXME/HACK'));
  }
  if (config.checks.noAny.enabled && isTypeScriptFile(file.path)) for (const added of file.addedLines) {
    if (!secretLines.has(added.line) && hasTypeAny(added.text)) items.push(addedLineItem('noAny', config.checks.noAny.severity, file, added, '新增 TypeScript any'));
  }
  if (config.checks.noConsoleLog.enabled && isConsoleLogFile(file.path)) for (const added of file.addedLines) {
    if (!secretLines.has(added.line) && /\bconsole\.log\s*\(/.test(added.text)) items.push(addedLineItem('noConsoleLog', config.checks.noConsoleLog.severity, file, added, '新增 console.log'));
  }
  return [...items, ...runDesignTokenChecks(file, config.checks.designTokens), ...(STATIC_ASSETS_CONFIG.enabled ? runStaticAssetChecks(file, STATIC_ASSETS_CONFIG, references) : [])];
}

function summarizeItems(items) {
  return { block: items.filter((item) => item.severity === 'block').length, warn: items.filter((item) => item.severity === 'warn').length };
}

function resultFromItems(level, items) {
  const summary = summarizeItems(items);
  return { level, passed: summary.block === 0, summary, items };
}

function reportPath(cwd, reportFile) {
  return path.isAbsolute(reportFile) ? reportFile : path.join(cwd, reportFile);
}

function writeGuardReport(cwd, reportFile, result) {
  const file = reportPath(cwd, reportFile);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(result, null, 2) + '\n');
}

function guardErrorItem(error) {
  const message = error instanceof Error ? error.message : String(error);
  return { check: 'guard', severity: 'block', message: 'git staged file collection failed: ' + message };
}

function reportWriteMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return 'guard report write failed: ' + message;
}

function finalizeGuardResult(cwd, reportFile, result) {
  try {
    writeGuardReport(cwd, reportFile, result);
    return result;
  } catch (error) {
    return { ...result, reportError: reportWriteMessage(error) };
  }
}

function runGuard(options = {}, cwd = process.cwd()) {
  const config = normalizeGuardConfig(options);
  try {
    const staged = collectStagedFiles(cwd);
    // 只有本次新增了 public 资源时才去读源码找引用，普通提交不多花时间
    const references = STATIC_ASSETS_CONFIG.enabled && STATIC_ASSETS_CONFIG.unreferenced && staged.some((file) => file.path.startsWith('public/'))
      ? collectAssetReferences(cwd, STATIC_ASSETS_CONFIG.allowFile, fs, path)
      : undefined;
    const items = staged.flatMap((file) => runTextChecks(file, config, references));
    return finalizeGuardResult(cwd, config.reportFile, resultFromItems(config.level, items));
  } catch (error) {
    return finalizeGuardResult(cwd, config.reportFile, resultFromItems(config.level, [guardErrorItem(error)]));
  }
}

function itemLocation(item) {
  if (!item.file) return '';
  return item.line === undefined ? item.file + ': ' : item.file + ':' + String(item.line) + ': ';
}

function renderGuardReport(result) {
  const status = result.passed ? 'PASS' : 'BLOCK';
  const lines = ['[agent-eyes:guard] ' + status + ' block=' + String(result.summary.block) + ' warn=' + String(result.summary.warn)];
  for (const item of result.items) lines.push('- ' + item.severity + ' ' + item.check + ': ' + itemLocation(item) + item.message);
  if (result.reportError) lines.push('- notice report: ' + result.reportError);
  return lines.join('\n');
}
`

/**
 * i18n 检查要读语言包目录、比对 HEAD 与 index，逻辑较重，不内联进 hook；
 * hook 位于 <repo>/.git/hooks，裸模块名会沿父目录解析到项目自己的 node_modules。
 * 依赖没装时只提示、不阻断（与「未启动过 vite 时 guard 不存在」同一降级口径）。
 */
// 裸模块名是从 hook 文件所在目录往上解析的：在 git worktree 里 hook 放在主检出的 .git/hooks，
// 拿到的是主检出装的旧版，新检查器找不到就静默跳过。createRequire 和 import.meta.resolve 的父路径
// 参数在这里都不管用（包只导出 import 条件、解析仍从 hook 文件出发），所以在正在提交的仓库根下
// 临时生成一个入口文件再导入，用完即删。
const HOOK_IMPORT_SOURCE = String.raw`
const importEyes = async () => {
  const fs = await import('node:fs');
  const { pathToFileURL } = await import('node:url');
  const root = process.cwd();
  const shim = root + '/.agent-eyes-hook-import.mjs';
  fs.writeFileSync(shim, "export * from 'vite-plugin-agent-eyes';\n");
  try {
    return await import(pathToFileURL(shim).href);
  } finally {
    fs.rmSync(shim, { force: true });
  }
};
`

const HOOK_I18N_SOURCE = String.raw`
if (I18N_CONFIG.enabled) {
  const staged = collectStagedFiles(process.cwd());
  if (staged.some((file) => file.path.endsWith('.json'))) {
    try {
      const extra = (await importEyes()).runI18nChecks(process.cwd(), I18N_CONFIG, staged);
      if (extra.length > 0) {
        result = finalizeGuardResult(process.cwd(), GUARD_REPORT_FILE, resultFromItems(result.level, [...result.items, ...extra]));
      }
    } catch (error) {
      console.log('[agent-eyes:guard] notice i18n: 未运行（' + (error instanceof Error ? error.message : String(error)) + '）');
    }
  }
}
`

// 静态资源检查和 i18n 同一口径：链接检查要发网络请求，经动态 import 用包里的实现；依赖没装时只提示、不阻断。
const HOOK_ASSETS_SOURCE = String.raw`
if (STATIC_ASSETS_CONFIG.enabled) {
  const staged = collectStagedFiles(process.cwd());
  let linked = [];
  if (STATIC_ASSETS_CONFIG.links && staged.some((file) => !file.binary)) {
    try { linked = await (await importEyes()).runAssetLinkChecks(staged, STATIC_ASSETS_CONFIG); } catch (error) {
      console.log('[agent-eyes:guard] notice staticAssets: 链接检查未运行（' + (error instanceof Error ? error.message : String(error)) + '）');
    }
  }
  if (linked.length > 0) {
    result = finalizeGuardResult(process.cwd(), GUARD_REPORT_FILE, resultFromItems(result.level, [...result.items, ...linked]));
  }
}
`

/** 豁免清单在生成 hook 时读入并内联；hook 运行时不读盘，改清单后重启 vite 重新生成即可。 */
function staticAssetsConfigWithAllow(options: AgentGuardOptions, cwd = process.cwd()): NormalizedStaticAssetsCheck {
  const check = normalizeGuardConfig(options).checks.staticAssets
  return { ...check, allow: { ...readAssetAllowFile(cwd, check.allowFile), ...check.allow } }
}

/** 创建可直接写入 Git hook 的自包含 Node ESM guard 脚本。 */
export function createGuardHookScript(options: AgentGuardOptions = {}, cwd = process.cwd()): string {
  const optionsJson = JSON.stringify(options)
  return [
    '#!/usr/bin/env node',
    `const DESIGN_TOKENS_CONFIG = ${JSON.stringify(normalizeGuardConfig(options).checks.designTokens)};`,
    `const runDesignTokenChecks = ${runDesignTokenChecks.toString()};`,
    // runGuard 在运行时源码里就会用到静态资源检查，相关常量和函数必须排在它前面
    `const ASSET_VIDEO_PATTERN = ${ASSET_VIDEO_PATTERN.toString()};`,
    `const ASSET_IMAGE_PATTERN = ${ASSET_IMAGE_PATTERN.toString()};`,
    `const ASSET_CHECKABLE_PUBLIC = ${ASSET_CHECKABLE_PUBLIC.toString()};`,
    `const ASSET_SKIP_DIR = ${ASSET_SKIP_DIR.toString()};`,
    `const collectAssetReferences = ${collectAssetReferences.toString()};`,
    `const matchesAssetGlob = ${matchesAssetGlob.toString()};`,
    `const assetAllowReason = ${assetAllowReason.toString()};`,
    `const isDynamicAssetDir = ${isDynamicAssetDir.toString()};`,
    `const runStaticAssetChecks = ${runStaticAssetChecks.toString()};`,
    `const STATIC_ASSETS_CONFIG = ${JSON.stringify(staticAssetsConfigWithAllow(options, cwd))};`,
    HOOK_IMPORT_SOURCE.trim(),
    HOOK_RUNTIME_SOURCE.trim(),
    `let result = runGuard(${optionsJson}, process.cwd());`,
    `const I18N_CONFIG = ${JSON.stringify(normalizeGuardConfig(options).checks.i18n)};`,
    `const GUARD_REPORT_FILE = ${JSON.stringify(normalizeGuardConfig(options).reportFile)};`,
    HOOK_I18N_SOURCE.trim(),
    HOOK_ASSETS_SOURCE.trim(),
    'console.log(renderGuardReport(result));',
    'process.exit(result.passed ? 0 : 1);',
    '',
  ].join('\n')
}
