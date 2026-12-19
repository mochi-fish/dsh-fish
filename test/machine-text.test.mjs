/**
 * machine-text.test.mjs —— 系统时间头不再冒充「他说过的话 / 别人说过的话」
 *
 * 2026-12-01（X01）：0.9.x 把宿主注入的 `Browser time zone …` / `Time sampled …`
 * 记成了 heard/voice。事件流只追加，所以老记录不删：
 *   1. 写入侧：新的系统时间头不再落 heard/voice；
 *   2. 读取侧：老的 heard/voice 在翻回忆时跳过；
 *   3. 正常句子（包括句中提到那行字）仍然保留。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { hearTurn, rememberGroupWord, rememberGroupMemberWord } from '../lib/hear.js'
import { readEvents } from '../lib/store.js'
import { searchEvents } from '../lib/recall.js'
import { looksLikeSystemHeard } from '../lib/schema.js'
import { addExchange, recentExchanges, renderCarry } from '../lib/talkmem.js'

const OWNER = { id: 'owner', name: '' }
const HEAR_CFG = { memory: { hearEvery: 3 } }
const OTHERS_CFG = { people: { others: { rememberOthers: true } } }

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-machine-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

const ev = (id, type, text, over = {}) => ({
  id,
  type,
  text,
  ts: '2026-12-01T10:00:00+08:00',
  day: 20,
  source: 'system',
  ...over,
})

test('机器文本的判据：只认行首，不误伤句中引用', () => {
  assert.equal(looksLikeSystemHeard('Browser time zone for this request: Asia/Shanghai'), true)
  assert.equal(looksLikeSystemHeard('  Time sampled while preparing turn 1, step 1: …'), true)
  assert.equal(looksLikeSystemHeard('[model changed: assistant turns above this point were folded]'), true)
  assert.equal(looksLikeSystemHeard('宿主注入的那行叫 Time sampled while preparing turn，我照着写就行。'), false)
  assert.equal(looksLikeSystemHeard('今天外面下雨了，你那边呢'), false)
  // issue #269：宿主注入的带 source=/file= 属性的标签块，不管叫什么名字都算系统文本。
  assert.equal(looksLikeSystemHeard('<memory-context source="deepseek-harness" file="MEMORY.md">\n旧事\n</memory-context>'), true)
  assert.equal(looksLikeSystemHeard('  <system-reminder file=\'x.md\'>提醒</system-reminder>'), true)
  assert.equal(looksLikeSystemHeard('<div class="note">普通标签</div>'), false, '没有 source=/file= 的标签不算')
  assert.equal(looksLikeSystemHeard('<memory-context>没有属性</memory-context>'), false)
  assert.equal(looksLikeSystemHeard('他说 <a href="x">这个</a>'), false, '句中标签不算')
})

test('issue #269：带 source/file 的标签块不落 heard，也不进交接原文', async () => {
  await withRoot(async (root) => {
    const tag = '<memory-context source="deepseek-harness" file="home.md">\n材料\n</memory-context>'
    const h = await hearTurn(root, { text: tag, turns: 3, day: 1, config: HEAR_CFG, who: OWNER })
    assert.equal(h.written, false)
    assert.equal(h.why, 'system-text')
    const added = await addExchange(root, { me: tag, her: '', now: Date.parse('2026-12-01T10:00:00+08:00') })
    assert.equal(added.ok, false)
    assert.deepEqual(await recentExchanges(root, 10), [])
  })
})

test('issue #269：老的 talk-recent.json 里系统标签行读取时跳过，正常话照留', async () => {
  await withRoot(async (root) => {
    const at = '2026-12-01T10:00:00+08:00'
    await writeFile(
      join(root, 'talk-recent.json'),
      JSON.stringify({
        version: 3,
        buckets: {
          home: [
            { at, me: '<memory-context source="system" file="x.md">\n系统材料\n</memory-context>', her: '' },
            { at, me: '今天吃什么', her: '面吧' },
          ],
        },
      }),
      'utf8',
    )
    const rows = await recentExchanges(root, 10)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].me, '今天吃什么')
    const carry = renderCarry([
      { at, me: '<memory-context source="system">x</memory-context>', her: '' },
      { at, me: '今天吃什么', her: '面吧' },
    ])
    assert.doesNotMatch(carry, /memory-context/)
    assert.match(carry, /今天吃什么/)
  })
})

test('写入侧：audit 时间头不落 heard', async () => {
  await withRoot(async (root) => {
    const r = await hearTurn(root, {
      text: 'Browser time zone for this request: Asia/Shanghai',
      turns: 3,
      day: 1,
      config: HEAR_CFG,
      who: OWNER,
    })
    assert.equal(r.written, false)
    assert.equal(r.why, 'system-text')
    const { events } = await readEvents(root)
    assert.equal(events.filter((e) => e.type === 'heard').length, 0)
  })
})

test('写入侧：群聊里他的时间头不落 heard', async () => {
  await withRoot(async (root) => {
    const r = await rememberGroupWord(root, {
      text: 'Time sampled while preparing turn 2, step 1: 2026-12-01T10:00:00+08:00',
      day: 1,
      config: HEAR_CFG,
      who: OWNER,
    })
    assert.equal(r.written, false)
    assert.equal(r.why, 'system-text')
    const { events } = await readEvents(root)
    assert.equal(events.length, 0)
  })
})

test('写入侧：群友的系统时间头不落 voice', async () => {
  await withRoot(async (root) => {
    const r = await rememberGroupMemberWord(root, {
      text: 'Browser time zone for this call: Asia/Shanghai',
      day: 1,
      config: OTHERS_CFG,
      who: { id: 'u-1', name: '小月' },
    })
    assert.equal(r.written, false)
    assert.equal(r.why, 'system-text')
    const { events } = await readEvents(root)
    assert.equal(events.length, 0)
  })
})

test('读取侧：老的 heard/voice 系统文本不返回，正常话仍返回', () => {
  const events = [
    ev('ev_h', 'heard', 'Browser time zone for this request: unavailable.'),
    ev('ev_v', 'voice', 'Time sampled while preparing turn 2, step 1: …'),
    ev('ev_ok', 'heard', '昨天半夜胸口疼，坐起来缓了半小时。'),
    ev('ev_u', 'utterance', 'Browser time zone 这个词我今天才知道。'),
  ]
  const r = searchEvents(events, '胸口', { now: Date.parse('2026-12-01T12:00:00+08:00') })
  assert.deepEqual(r.rows.map((x) => x.id), ['ev_ok'])
})

test('读取侧：只查系统时间头时，老 heard/voice 都不会冒出来', () => {
  const events = [
    ev('ev_h', 'heard', 'Browser time zone for this request: unavailable.'),
    ev('ev_v', 'voice', 'Browser time zone for this call: unavailable.'),
    ev('ev_ok', 'heard', '正常的一句。'),
  ]
  const r = searchEvents(events, 'Browser time zone', { now: Date.parse('2026-12-01T12:00:00+08:00') })
  assert.equal(r.rows.length, 0)
})
