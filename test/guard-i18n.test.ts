import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createGuardHookScript,
  discoverLanguages,
  normalizeGuardConfig,
  parseLocalePath,
  placeholderSignature,
  runGuard,
} from '../src/guard'

function tempGitRepo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-guard-i18n-'))
  execFileSync('git', ['init'], { cwd: root, stdio: 'ignore' })
  execFileSync('git', ['config', '--local', 'user.email', 'test@example.com'], { cwd: root, stdio: 'ignore' })
  execFileSync('git', ['config', '--local', 'user.name', 'test'], { cwd: root, stdio: 'ignore' })
  return root
}

function writeJson(root: string, relative: string, value: unknown): void {
  const target = path.join(root, relative)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`)
}

function git(root: string, ...args: string[]): void {
  execFileSync('git', args, { cwd: root, stdio: 'ignore' })
}

function commitAll(root: string): void {
  git(root, 'add', '-A')
  git(root, 'commit', '-m', 'base', '--no-verify')
}

function i18nItems(result: ReturnType<typeof runGuard>) {
  return result.items.filter((item) => item.check === 'i18n')
}

const ONLY_I18N = (i18n: object = {}) => ({
  checks: {
    secrets: false, largeFiles: false, fileLength: false, todo: false, noAny: false,
    noConsoleLog: false, cssVars: false, envParity: false, designTokens: false, i18n,
  },
}) as const

/** 三语分目录布局：zh、en 为源，ja 为目标；基线里三语齐全。 */
function seededDirRepo(): string {
  const root = tempGitRepo()
  writeJson(root, 'src/locales/en/billing.json', { title: 'Billing', count_one: '{{count}} item', count_other: '{{count}} items' })
  writeJson(root, 'src/locales/zh/billing.json', { title: '账单', count: '{{count}} 项' })
  writeJson(root, 'src/locales/ja/billing.json', { title: '請求', count: '{{count}} 件' })
  fs.writeFileSync(path.join(root, 'src/locales/zh-Hant.overrides.json'), '{}\n')
  fs.mkdirSync(path.join(root, 'src/locales/.translate-state'), { recursive: true })
  commitAll(root)
  return root
}

describe('normalizeGuardConfig · i18n', () => {
  it('defaults to an enabled block-level check with en as source and auto discovery', () => {
    const check = normalizeGuardConfig().checks.i18n
    expect(check.enabled).toBe(true)
    expect(check.severity).toBe('block')
    expect(check.sourceLanguages).toEqual(['en'])
    expect(check.languages).toEqual([])
    expect(check.localesDir).toBeUndefined()
  })

  it('downgrades to warn in warn mode and stays off when array config omits it', () => {
    expect(normalizeGuardConfig({ level: 'warn' }).checks.i18n.severity).toBe('warn')
    expect(normalizeGuardConfig({ checks: ['secrets'] }).checks.i18n.enabled).toBe(false)
  })
})

describe('i18n helpers', () => {
  it('parses both directory and single-file layouts and skips helper files', () => {
    expect(parseLocalePath('src/locales', 'src/locales/zh-Hant/billing.json')).toEqual({ lang: 'zh-Hant', ns: 'billing.json' })
    expect(parseLocalePath('locales', 'locales/pt-BR.json')).toEqual({ lang: 'pt-BR', ns: null })
    expect(parseLocalePath('src/locales', 'src/locales/zh-Hant.overrides.json')).toBeNull()
    expect(parseLocalePath('src/locales', 'src/other/en.json')).toBeNull()
  })

  it('extracts i18next and ICU placeholder names', () => {
    expect(placeholderSignature('{{ count }} of {{total, number}}')).toBe('count,total')
    expect(placeholderSignature('Hi {name}, {n, plural, one {# item} other {# items}}')).toBe('n,name')
    expect(placeholderSignature('no vars')).toBe('')
  })

  it('discovers language directories and ignores dot dirs and helper json', () => {
    const root = seededDirRepo()
    expect(discoverLanguages(root, 'src/locales')).toEqual(['en', 'ja', 'zh'])
  })
})

describe('runGuard · i18n', () => {
  it('blocks a key added to the sources but missing in another language', () => {
    const root = seededDirRepo()
    writeJson(root, 'src/locales/en/billing.json', { title: 'Billing', count_one: '{{count}} item', count_other: '{{count}} items', email: 'Receipt email' })
    writeJson(root, 'src/locales/zh/billing.json', { title: '账单', count: '{{count}} 项', email: '收据邮箱地址' })
    git(root, 'add', '-A')

    const items = i18nItems(runGuard(ONLY_I18N({ sourceLanguages: ['zh', 'en'] }), root))

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ severity: 'block', message: '新增文案缺 1 种语言翻译（ja）：email' })
  })

  it('blocks when the other source language is missing the key too', () => {
    const root = seededDirRepo()
    writeJson(root, 'src/locales/en/billing.json', { title: 'Billing', count_one: '{{count}} item', count_other: '{{count}} items', email: 'Receipt email' })
    writeJson(root, 'src/locales/ja/billing.json', { title: '請求', count: '{{count}} 件', email: '領収書' })
    git(root, 'add', '-A')

    const messages = i18nItems(runGuard(ONLY_I18N({ sourceLanguages: ['zh', 'en'] }), root)).map((item) => item.message)

    expect(messages).toEqual(['新增文案缺 1 种语言翻译（zh）：email'])
  })

  it('passes once every language has the new key, counting plural forms of the same base key', () => {
    const root = seededDirRepo()
    writeJson(root, 'src/locales/en/billing.json', { title: 'Billing', count_one: '{{count}} item', count_other: '{{count}} items', seats_one: '{{count}} seat', seats_other: '{{count}} seats' })
    writeJson(root, 'src/locales/zh/billing.json', { title: '账单', count: '{{count}} 项', seats: '{{count}} 个席位' })
    writeJson(root, 'src/locales/ja/billing.json', { title: '請求', count: '{{count}} 件', seats: '{{count}} 席' })
    git(root, 'add', '-A')

    const result = runGuard(ONLY_I18N({ sourceLanguages: ['zh', 'en'] }), root)

    expect(i18nItems(result)).toEqual([])
    expect(result.passed).toBe(true)
  })

  it('blocks placeholder drift on new or changed keys', () => {
    const root = seededDirRepo()
    writeJson(root, 'src/locales/en/billing.json', { title: 'Billing for {{org}}', count_one: '{{count}} item', count_other: '{{count}} items' })
    writeJson(root, 'src/locales/zh/billing.json', { title: '{{org}} 的账单', count: '{{count}} 项' })
    writeJson(root, 'src/locales/ja/billing.json', { title: '{{team}} の請求', count: '{{count}} 件' })
    git(root, 'add', '-A')

    const items = i18nItems(runGuard(ONLY_I18N({ sourceLanguages: ['zh', 'en'] }), root))

    expect(items.map((item) => `${item.file} ${item.message}`)).toEqual([
      'src/locales/ja/billing.json 占位符与源语言（en/zh）不一致：title',
    ])
  })

  it('ignores existing gaps that this commit did not add', () => {
    const root = tempGitRepo()
    writeJson(root, 'locales/en.json', { old: 'Old', legacy: 'Legacy' })
    writeJson(root, 'locales/fr.json', { old: 'Ancien' })
    commitAll(root)
    writeJson(root, 'locales/en.json', { old: 'Old', legacy: 'Legacy', fresh: 'Fresh' })
    writeJson(root, 'locales/fr.json', { old: 'Ancien', fresh: 'Nouveau' })
    git(root, 'add', '-A')

    expect(i18nItems(runGuard(ONLY_I18N(), root))).toEqual([])
  })

  it('treats a brand-new namespace file as all-new keys and honours ignoreKeys', () => {
    const root = seededDirRepo()
    writeJson(root, 'src/locales/en/dev.json', { debug: { panel: 'Debug' }, banner: 'Hi' })
    git(root, 'add', '-A')

    const messages = i18nItems(runGuard(ONLY_I18N({ ignoreKeys: ['debug'] }), root)).map((item) => item.message)

    expect(messages).toEqual(['新增文案缺 2 种语言翻译（ja, zh）：banner'])
  })

  it('blocks invalid locale JSON in any language', () => {
    const root = seededDirRepo()
    fs.writeFileSync(path.join(root, 'src/locales/ja/billing.json'), '{ "title": ')
    git(root, 'add', '-A')

    expect(i18nItems(runGuard(ONLY_I18N(), root)).map((item) => item.message)).toEqual(['语言包 JSON 解析失败'])
  })

  it('skips projects without a locale directory or with a single language', () => {
    const root = tempGitRepo()
    writeJson(root, 'package.json', { name: 'x' })
    writeJson(root, 'locales/en.json', { a: 'A' })
    git(root, 'add', '-A')

    expect(i18nItems(runGuard(ONLY_I18N(), root))).toEqual([])
  })
})

describe('createGuardHookScript · i18n', () => {
  it('embeds the normalized i18n config and loads the checker from the project dependency', () => {
    const script = createGuardHookScript({ checks: { i18n: { sourceLanguages: ['zh', 'en'] } } })
    expect(script).toContain('"sourceLanguages":["zh","en"]')
    expect(script).toContain("createRequire(process.cwd() + '/').resolve('vite-plugin-agent-eyes')")
    expect(script).toContain("import('vite-plugin-agent-eyes')")
    expect(script).toContain('const GUARD_REPORT_FILE = "log/guard-report.json";')
  })
})
