import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deriveSelf, stripNegation, DAY_MS } from '../lib/derive.js'

const T0 = Date.parse('2026-10-01T00:00:00Z')

function ev(id, text, day = 1, flags = []) {
  return {
    id, ts: new Date(T0 + (day - 1) * DAY_MS).toISOString(), day, stage: 1,
    type: 'utterance', source: 'tool', text, refs: [], verdict: null,
    confidence: 0.6, flags,
  }
}

function grams(s) {
  const m = new Map()
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2)
    m.set(g, (m.get(g) || 0) + 1)
  }
  return m
}

function total(m) {
  let n = 0
  for (const c of m.values()) n += c
  return n
}

function near(a, b) {
  const lo = Math.min(a.size, b.size)
  const hi = Math.max(a.size, b.size)
  if (lo === 0 || hi > lo * 2.4) return false
  let inter = 0
  for (const [g, c] of a) {
    const d = b.get(g)
    if (d) inter += Math.min(c, d)
  }
  return (2 * inter) / (total(a) + total(b)) >= 0.6
}

function clausesOf(text) {
  return String(text ?? '')
    .split(/[。！？!?；;，,\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4)
}

// 旧实现的逐对判定（无 topic）：用来核对倒排索引下推到片段级后结果不变。
function expectedHits(events, b) {
  const her = events
    .filter((e) => e.type === 'utterance'
      && !(e.flags || []).includes('selfmod')
      && !(e.flags || []).includes('uncommitted'))
    .map((e) => {
      const text = String(e.text ?? '')
      const norm = stripNegation(text)
      return {
        id: e.id,
        norm,
        grams: grams(norm),
        parts: clausesOf(text).map((c) => grams(stripNegation(c))).filter((g) => g.size > 0),
      }
    })
  const mine = stripNegation(b.text)
  const mg = grams(mine)
  const mineParts = [mg, ...clausesOf(b.text).map((c) => grams(stripNegation(c))).filter((g) => g.size > 0)]
  const hit = new Set()
  if (mg.size === 0) {
    for (const o of her) if (o.id !== b.id && o.norm === mine) hit.add(o.id)
  } else {
    for (const o of her) {
      if (o.id === b.id) continue
      let found = false
      for (const a of mineParts) {
        for (const c of [o.grams, ...o.parts]) {
          if (near(a, c)) { found = true; break }
        }
        if (found) break
      }
      if (found) hit.add(o.id)
    }
  }
  return hit
}

test('mentions 倒排索引（片段级）与逐对旧口径一致', () => {
  const pool = '我喜欢吃辣但也怕上火，今天天气很好却不想出门，夜里写东西让我安静下来，'
  const events = []
  let id = 0
  const add = (text, day) => {
    id += 1
    events.push(ev(`01J${String(id).padStart(23, '0')}`, text, day))
  }
  const samples = [
    '我喜欢吃辣。',
    '我喜欢吃辣，也喜欢甜的。',
    '今天天气很好，我不喜欢出门。',
    '今天天气很好，我还是出门了。',
    '夜里写东西让我安静下来。',
    '夜里写东西，我很安静。',
    'aaaaa',
    'aaaaabc',
    '我不喜欢被催。',
    '今天想了很多，最后发现，我不喜欢被催。',
  ]
  for (let i = 0; i < 60; i++) {
    const day = 1 + (i % 15)
    if (i % 3 === 0) add(samples[i % samples.length], day)
    else {
      let text = ''
      for (let k = 0; k < 8 + (i % 12); k++) text += pool[(i * 7 + k * 13) % pool.length]
      add(text, day)
    }
  }
  const model = deriveSelf(events, { now: T0 + 20 * DAY_MS })
  assert.ok(model.beliefs.length > 5, '夹具应长出足够多的判断')
  let checked = 0
  for (const b of model.beliefs) {
    const expected = expectedHits(events, b)
    const got = new Set(b.mentionHitIds.filter((x) => x !== b.id))
    assert.deepEqual([...got].sort(), [...expected].sort(), `判断「${b.text}」的提及集合不一致`)
    assert.equal(b.mentions, expected.size + 1, `判断「${b.text}」的提及次数不一致`)
    checked += 1
  }
  assert.ok(checked > 0)
})

test('mentions 片段级索引仍遵守大小比例门槛', () => {
  const events = [
    ev('01J0000000000000000000001', 'aaaaa', 1),
    ev('01J0000000000000000000002', 'aaaaabc', 2),
  ]
  const model = deriveSelf(events, { now: T0 + 5 * DAY_MS })
  const a = model.beliefs.find((b) => b.text === 'aaaaa')
  const b = model.beliefs.find((b) => b.text === 'aaaaabc')
  assert.ok(a && b)
  assert.equal(a.mentions, 1, 'Dice 够高但二元组种类数超过 2.4 倍，不算提及')
  assert.equal(b.mentions, 1)
})
