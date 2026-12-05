/**
 * 桥接契约的字段表跟着代码走（2026-12-05）。
 *
 * `/say` 收的每一个字段（`lib/observe-home.js` 里读的 `body.xxx`），`docs/桥接契约.md`
 * 的字段表里都要有一行；表里的每一行，代码也都要真的读。写桥的人只看这张表：
 * 代码加了字段、表没跟上，桥就永远不会传；表里留着代码不读的字段，桥会白传。
 *
 * 由来：评估改文档的效果时，几次加 `relay` 字段的改动都改了代码和类型、漏了这张表。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8')

function codeFields() {
  // 只看 sayHandler 那一段（同文件别的 handler 也有 body，收的是别的东西）。
  const src = read('lib/observe-home.js')
  const start = src.indexOf('const sayHandler = async')
  assert.ok(start >= 0, 'lib/observe-home.js 里找不到 sayHandler')
  const next = src.slice(start + 1).search(/\n\s*const [A-Za-z]+Handler = async/)
  const body = next < 0 ? src.slice(start) : src.slice(start, start + 1 + next)
  return new Set([...body.matchAll(/\bbody\.([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]))
}

function tableFields() {
  const doc = read('docs/桥接契约.md')
  // 字段表：表头第一格是「字段」，之后每行第一格是反引号包着的字段名。
  const lines = doc.split(/\r?\n/)
  const head = lines.findIndex((l) => /^\|\s*字段\s*\|/.test(l))
  assert.ok(head >= 0, 'docs/桥接契约.md 里找不到「| 字段 | … |」那张表')
  const out = new Set()
  for (let i = head + 2; i < lines.length && lines[i].startsWith('|'); i++) {
    const m = /^\|\s*`([A-Za-z_][A-Za-z0-9_]*)`\s*\|/.exec(lines[i])
    if (m) out.add(m[1])
  }
  return out
}

test('桥接契约：/say 读的每个字段，docs/桥接契约.md 的字段表里都有一行', () => {
  const doc = tableFields()
  const missing = [...codeFields()].filter((f) => !doc.has(f))
  assert.deepEqual(missing, [], `lib/observe-home.js 读了这些字段，docs/桥接契约.md 的字段表里没有：${missing.join('、')}。加一行：类型、必不必填、桥什么时候传、不传时的行为。`)
})

test('桥接契约：字段表里的每一行，/say 都真的读', () => {
  const code = codeFields()
  const stale = [...tableFields()].filter((f) => !code.has(f))
  assert.deepEqual(stale, [], `docs/桥接契约.md 的字段表里有这些字段，lib/observe-home.js 却不读：${stale.join('、')}。删掉这一行，或者把代码接上。`)
})
