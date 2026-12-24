#!/usr/bin/env node
// Block publishing .d.ts files whose relative imports lack an extension.
// Under moduleResolution node16/nodenext such imports fail to resolve and
// every re-exported type silently becomes `any` (issue #26).
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const NAME = 'dts-extension-gate'
const root = process.argv[2] ?? dirname(dirname(fileURLToPath(import.meta.url)))
const dist = join(root, 'dist')
if (!existsSync(dist)) {
  console.error(`[${NAME}] ✖ dist/ 不存在，先构建再检查`)
  process.exit(1)
}

const re = /(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g
const bad = []
for (const file of readdirSync(dist).filter((f) => f.endsWith('.d.ts'))) {
  const text = readFileSync(join(dist, file), 'utf8')
  for (const m of text.matchAll(re)) {
    if (!/\.(?:js|mjs|cjs|json)$/.test(m[1])) bad.push(`${file}: ${m[1]}`)
  }
}

if (bad.length) {
  console.error(`[${NAME}] ✖ ${bad.length} 处 d.ts 相对导入缺少扩展名，node16/nodenext 用户会拿到 any：`)
  for (const b of bad.slice(0, 20)) console.error('  ' + b)
  process.exit(1)
}
console.log(`[${NAME}] ✔ dist/*.d.ts 相对导入都带扩展名`)
