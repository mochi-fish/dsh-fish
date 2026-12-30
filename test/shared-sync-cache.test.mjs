/**
 * shared-sync-cache.test.mjs —— 「这个家是不是几个人共用」每一轮都要问一次，不能每次整份重读（2026-12-30）
 *
 * 守两件事：
 *   1. 他一直往下聊的时候，事件流不再每轮从头读一遍；
 *   2. 省归省，答案必须和从头读一遍的老算法一样——手改、截短、还原备份、同样大小换一份、
 *      别的进程写过，都要当场看出来。老算法原样抄在 `fromScratch` 里当标准答案。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fsCjs, { appendFileSync, copyFileSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { isSharedLatched, isSharedSessionSync } from '../lib/shared.js'
import { appendEvent, paths, readEvents } from '../lib/store.js'

const makeRoot = () => mkdtempSync(join(tmpdir(), 'fish-shared-sync-'))
const cleanup = (root) => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
const heard = (text, via) => ({ type: 'heard', text, who: { id: 'owner', name: '' }, ...(via ? { via } : {}) })
const add = (root, ev) => appendEvent(ev, { day: 1, stage: 1, source: 'system' }, root)

/** 2026-12-30 以前的算法，一字没改。 */
function fromScratch(file) {
  try {
    const rawEv = readFileSync(file, 'utf8')
    if (!rawEv || !rawEv.includes('"qq"')) return false
    const events = []
    for (const line of rawEv.split('\n')) {
      const s = line.trim()
      if (!s || !s.includes('"heard"')) continue
      try { events.push(JSON.parse(s)) } catch { /* 坏行 */ }
    }
    return isSharedLatched(events)
  } catch { return false }
}

test('一直往下聊，事件流不再每轮从头读一遍', async () => {
  const root = makeRoot()
  const file = paths(root).events
  const original = fsCjs.readFileSync
  let reads = 0
  try {
    for (let i = 0; i < 30; i++) await add(root, heard(`第${i}句`))
    await readEvents(root)
    fsCjs.readFileSync = (path, ...args) => {
      if (String(path) === file) reads += 1
      return original(path, ...args)
    }
    syncBuiltinESMExports()
    for (let i = 0; i < 20; i++) {
      await add(root, heard(`又聊了第${i}句`))
      assert.equal(isSharedSessionSync(root), false)
    }
    assert.equal(reads, 1, `20 轮只该读 1 遍，实际 ${reads}`)
    await add(root, heard('桥那边来的一句', 'qq'))
    assert.equal(isSharedSessionSync(root), true, '接上桥的那一刻就要看出来')
    for (let i = 0; i < 5; i++) {
      await add(root, heard(`接上以后第${i}句`))
      assert.equal(isSharedSessionSync(root), true)
    }
    assert.equal(reads, 2)
  } finally {
    fsCjs.readFileSync = original
    syncBuiltinESMExports()
    cleanup(root)
  }
})

test('同样大小换一份：当场重看，不拿旧答案', async () => {
  const root = makeRoot()
  const file = paths(root).events
  try {
    for (const via of ['wx', 'wx', 'wx']) await add(root, heard('同样长的一句', via))
    await readEvents(root)
    assert.equal(isSharedSessionSync(root), false)
    const size = statSync(file).size
    // Windows 同一时钟刻度内原地改写，连 ctime 都可能不变。强制两次都看到旧时间。
    const stat = fsCjs.statSync
    const stamp = stat(file)
    const raw = readFileSync(file, 'utf8')
    try {
      fsCjs.statSync = (path, ...args) => path === file ? stamp : stat(path, ...args)
      syncBuiltinESMExports()
      writeFileSync(file, raw.replace('"via":"wx"', '"via":"qq"'))
      assert.equal(isSharedSessionSync(root), true)
      writeFileSync(file, raw)
      assert.equal(isSharedSessionSync(root), false)
    } finally {
      fsCjs.statSync = stat
      syncBuiltinESMExports()
    }
    // 原地改
    writeFileSync(file, readFileSync(file, 'utf8').replace('"via":"wx"', '"via":"qq"'))
    assert.equal(statSync(file).size, size)
    assert.equal(isSharedSessionSync(root), true)
    await readEvents(root)
    assert.equal(isSharedSessionSync(root), true)
    // 整个文件换掉
    writeFileSync(`${file}.new`, readFileSync(file, 'utf8').replace('"via":"qq"', '"via":"wx"'))
    renameSync(`${file}.new`, file)
    assert.equal(statSync(file).size, size)
    assert.equal(isSharedSessionSync(root), false)
  } finally { cleanup(root) }
})

test('随机乱来一通（追加、坏行、截短、还原、换文件、时读时不读）：每一步都和从头读一遍一样', async () => {
  let seed = 20261230
  const rand = (n) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed % n
  }
  const seen = { true: 0, false: 0 }
  for (let round = 0; round < 12; round++) {
    const root = makeRoot()
    const file = paths(root).events
    try {
      await add(root, heard('开头'))
      copyFileSync(file, `${file}.bak`)
      for (let step = 0; step < 60; step++) {
        const raw = readFileSync(file, 'utf8')
        switch (rand(14)) {
          case 0: await add(root, heard(`桥来信${step}`, 'qq')); break
          case 1: await add(root, { type: 'heard', text: '聊到「qq」这两个字', who: { id: 'owner', name: 'qq' } }); break
          case 2: appendFileSync(file, '{"type":"heard","via":"qq"}\n'); break // 没有 id 的行
          case 3: appendFileSync(file, '{"type":"heard","id":"x","via":" qq "}\n'); break
          case 4: appendFileSync(file, '{"type":"heard","id":"半行'); break
          case 5: writeFileSync(file, raw.slice(0, rand(raw.length + 1))); break
          case 6: writeFileSync(file, raw.replaceAll('"via":"qq"', '"via":"wx"')); break
          case 7: copyFileSync(file, `${file}.bak`); break
          case 8: copyFileSync(`${file}.bak`, file); break
          case 9: writeFileSync(`${file}.new`, raw.split('\n').reverse().join('\n')); renameSync(`${file}.new`, file); break
          default: await add(root, heard(`平常一句${step}`))
        }
        if (rand(3)) await readEvents(root)
        const want = fromScratch(file)
        seen[String(want)] += 1
        assert.equal(isSharedSessionSync(root), want, `第 ${round} 场第 ${step} 步`)
        assert.equal(isSharedSessionSync(root), want, `第 ${round} 场第 ${step} 步再问一次`)
      }
    } finally { cleanup(root) }
  }
  assert.ok(seen.true > 100 && seen.false > 100, `两种答案都要走到：${JSON.stringify(seen)}`)
})
