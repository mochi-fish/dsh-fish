/**
 * derive-incremental.test.mjs —— 接着上次算，和从第一条重算，一个字节都不许差（2026-12-30）
 *
 * `deriveSelf` 以前每记一笔都把整本账从头算一遍，两万条时一次将近一秒。现在 store 的
 * 快照只在末尾多了几条时，「谁和谁对不上 / 一件事提过几次 / 评论有没有被认下」接着上次的
 * 底稿算。这里拿随机账本守三件事：
 *   1. 一路追加，每一步都和从头算的逐字节相等（账本里有改口、划掉、捞回、重复的话、
 *      重复的 id、排到中间去的旧 id、坏时间、换时区、换设置）；
 *   2. 盘上的文件被外面改过（手改、截短、还原备份、同样大小换一份、别的进程追加）以后，
 *      拿到的还是盘上那份的结果；
 *   3. 挑候选的写法换过了，配出来的「对不上」和「认下的评论」跟换之前一样——
 *      老写法原样抄在下面当标准答案。
 *
 *   4. 省下来的是真的：多记一句，拿去比的句子不到从头算的百分之一（数比过几句，不掐表）；
 *   5. 「稳定」抽掉几条再算（deriveSampler），和给一份少了几条的账本从头算一样。
 *
 * 从头算：给 `deriveSample` 一份普通数组（不是 store 的快照），它就不碰底稿。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, copyFileSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  compareTally, contentKey, DAY_MS, deriveSample, deriveSampler, deriveSelf, detectTensions, orderEvents, polarity, resetDeriveCache,
  similarity, stripNegation, TENSION_DRIFT_DAYS, PERSON_DRIFT_MIN_DAYS,
} from '../lib/derive.js'
import { getEventToken, isEventSnapshot, markEventSnapshot } from '../lib/eventtoken.js'
import { newId } from '../lib/schema.js'
import { appendEvent, paths, readEvents } from '../lib/store.js'
import { findEcho, negationParity, normVoice } from '../lib/voices.js'
import { freshStamps } from '../test-support/file-stamp.mjs'

const T0 = Date.parse('2026-08-01T00:00:00Z')

function rng(seed) {
  let s = seed | 0
  const next = () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { next, int: (n) => Math.floor(next() * n), pick: (a) => a[Math.floor(next() * a.length)], hit: (p) => next() < p }
}

const SUBJECTS = ['阳台的薄荷', '他晚上回话的习惯', '那本没看完的书', '周末去爬山这件事', '这个游戏', '把话说满']
const TAILS = ['挺值得', '会让人安心', '得慢慢来', '其实和天气有关', '说到底是在等一个答复', '不用急着下结论']
const SHORT = ['嗯', '不', '好的', '没有', '算了吧', '养花好', '不养花好吗']

function sentence(r) {
  if (r.hit(0.12)) return r.pick(SHORT)
  const one = () => `${r.pick(['我觉得', '', '我不觉得', '他说'])}${r.pick(SUBJECTS)}${r.pick(['', '不', '没'])}${r.pick(TAILS)}`
  const parts = [one()]
  while (r.hit(0.3) && parts.length < 6) parts.push(one())
  return parts.join(r.pick(['，', '。', '；'])) + r.pick(['', '。', '！'])
}

/** 接着 `events` 往下写一条。时间大体往前走，偶尔补一条旧的、坏时间的、id 重复的。 */
function nextEvent(r, events, clock) {
  clock.t += r.pick([1000, 60_000, 3_600_000, 9 * 3_600_000, 2 * DAY_MS])
  const at = r.hit(0.04) ? T0 + r.int(Math.max(1, clock.t - T0)) : clock.t
  const some = () => (events.length ? r.pick(events).id : 'nobody')
  const e = {
    v: 1,
    id: r.hit(0.02) ? some() : r.hit(0.03) ? `hand-${events.length}` : newId(at),
    ts: r.hit(0.02) ? '不是时间' : new Date(at).toISOString(),
    day: 1 + Math.floor((clock.t - T0) / DAY_MS),
    stage: 1,
    source: 'tool',
  }
  const who = () => r.pick([undefined, undefined, { id: 'owner', name: '' }, { id: 'bili:1', name: '小周' }, { id: '', name: '老王' }, { id: 'bili:2', name: '小周' }])
  const topic = () => (r.hit(0.5) ? r.pick(['养花', '作息', '游戏', '规矩']) : undefined)
  const refs = () => Array.from({ length: r.int(3) }, some)
  // 有时候她照着刚读到的那条评论说：认下评论那一段才走得到
  const said = () => (r.hit(0.2) && events.slice(-6).findLast((x) => x.type === 'voice')?.text) || sentence(r)
  switch (r.int(16)) {
    case 0: case 1: case 2: case 3: case 4: case 5:
      return { ...e, type: 'utterance', text: said(), topic: topic(), who: who(), confidence: r.next(), refs: refs(), stand: r.pick([undefined, 'hold', 'guess']), flags: r.pick([[], [], [], [], ['uncommitted'], ['uncommitted', 'anchored'], ['selfmod'], ['anchored']]) }
    case 6: case 7:
      return { ...e, type: 'revise', text: sentence(r), topic: topic(), refs: [some(), ...refs()], verdict: r.pick(['refined', 'refuted', 'confirmed', null]) }
    case 8: case 9:
      return { ...e, type: 'voice', text: sentence(r), refs: [`BV${r.int(4)}`], who: { id: `bili:${r.int(3)}`, name: '路人' }, source: 'system' }
    case 10: case 11:
      return { ...e, type: 'heard', text: sentence(r), who: { id: 'owner', name: '' }, source: 'system', ...(r.hit(0.2) ? { via: 'qq', scene: 'group' } : {}) }
    case 12: return { ...e, type: 'refusal', text: `我不想${r.pick(TAILS)}`, refs: refs() }
    case 13: return { ...e, type: r.pick(['narration', 'diary', 'dream', 'answer', 'reunion']), text: `我一直${r.pick(TAILS)}`, refs: refs() }
    default:
      return { ...e, type: 'meta', source: 'system', text: r.pick([
        () => `seen:${new Date(clock.t).toISOString()}`, () => 'browsed:1', () => 'wake:早', () => `outing-reject:${some()} ${some()}`,
        () => `outing-keep:${some()}`, () => `heard-reject:${some()}`, () => 'stage-was:2', () => `owner-name:${r.pick(['阿岸', '老张'])}`,
      ])() }
  }
}

/** 从头算一遍；一样就给，不一样指出是哪一块。 */
function same(events, opts, where) {
  const fresh = deriveSample([...events], opts)
  const grown = deriveSample(events, opts)
  if (JSON.stringify(grown) !== JSON.stringify(fresh)) {
    const key = Object.keys(fresh).find((k) => JSON.stringify(fresh[k]) !== JSON.stringify(grown[k]))
    assert.deepEqual(grown[key], fresh[key], `${where}：${key} 不一样`)
    assert.fail(`${where}：字节不一样（字段顺序？）`)
  }
  assert.deepStrictEqual(grown, fresh, where)
  return grown
}

test('一路追加：每一步都和从第一条重算逐字节相等', () => {
  const zone = process.env.TZ
  const seen = { tensions: 0, echoed: 0, mentions: 0, reordered: 0 }
  try {
    for (let round = 0; round < 40; round++) {
      const r = rng(20261230 + round)
      const clock = { t: T0 }
      let events = []
      const grow = (n) => {
        const more = []
        for (let i = 0; i < n; i++) more.push(nextEvent(r, [...events, ...more], clock))
        events = markEventSnapshot([...events, ...more])
      }
      grow(1 + r.int(90))
      for (let step = 0; step < 30; step++) {
        const where = `第 ${round} 本第 ${step} 步（${events.length} 条）`
        if (r.hit(0.1)) process.env.TZ = r.pick(['Asia/Shanghai', 'America/Los_Angeles', 'UTC'])
        const opts = {
          now: clock.t + r.pick([0, 60_000, 20 * DAY_MS]),
          growthDays: r.pick([7, 30]),
          owner: { pronoun: r.pick(['他', '她', 'TA']) },
          sharedSession: r.hit(0.2),
        }
        const model = same(events, opts, where)
        seen.tensions += model.tensionsTotal
        seen.mentions += model.beliefs.filter((b) => b.mentions > 1).length
        seen.echoed += model.voices.filter((v) => v.echoed).length
        // 键也得一字不差：差了就会命中别人的结果，或者永远命不中
        resetDeriveCache()
        deriveSelf(events, opts)
        assert.deepEqual(getEventToken(events), contentKey([...events]), `${where}：内容键不一样`)
        if (orderEvents(events).some((e, i) => e !== events[i])) seen.reordered += 1
        grow(r.pick([1, 1, 1, 2, 5]))
      }
    }
  } finally {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  }
  for (const [k, n] of Object.entries(seen)) assert.ok(n > 100, `随机账本里要真有${k}，只有 ${n}`)
})

test('盘上的文件被外面改过：算出来的还是盘上那份', async () => {
  for (let round = 0; round < 6; round++) {
    const r = rng(77 + round)
    const clock = { t: T0 }
    const root = mkdtempSync(join(tmpdir(), 'fish-derive-inc-'))
    const file = paths(root).events
    const lines = (n, from = []) => {
      const out = [...from]
      for (let i = 0; i < n; i++) out.push(nextEvent(r, out, clock))
      return out.slice(from.length).map((e) => JSON.stringify(e)).join('\n') + '\n'
    }
    try {
      writeFileSync(file, lines(60))
      copyFileSync(file, `${file}.bak`)
      const changed = freshStamps()
      changed(file)
      for (let step = 0; step < 40; step++) {
        const raw = readFileSync(file, 'utf8')
        const { events: now } = await readEvents(root)
        switch (r.int(10)) {
          case 0: writeFileSync(file, raw.slice(0, Math.floor(raw.length * (0.5 + r.next() / 2)))); break // 截在半行上
          case 1: copyFileSync(file, `${file}.bak`); break
          case 2: copyFileSync(`${file}.bak`, file); break
          case 3: writeFileSync(file, raw.replace('他晚上回话的习惯', '他早上回话的习惯')); break // 一样大小，原地改一处
          case 4: writeFileSync(`${file}.new`, raw.replaceAll('薄荷', '月季')); renameSync(`${file}.new`, file); break
          case 5: appendFileSync(file, (raw.endsWith('\n') ? '' : '\n') + lines(2, now)); break // 别的进程写的
          case 6: writeFileSync(file, raw.split('\n').filter((_, i) => i !== 3).join('\n')); break // 手删一行
          default:
            await appendEvent({ type: 'utterance', text: sentence(r), refs: [], confidence: 0.5 }, { day: 1, stage: 1, source: 'tool' }, root)
        }
        changed(file)
        const { events } = await readEvents(root)
        assert.ok(isEventSnapshot(events))
        const opts = { now: Date.now() }
        same(events, opts, `第 ${round} 场第 ${step} 步`)
        const onDisk = []
        for (const line of readFileSync(file, 'utf8').split('\n')) {
          try { onDisk.push(JSON.parse(line)) } catch { /* 空行、半行 */ }
        }
        assert.equal(JSON.stringify(deriveSample(events, opts)), JSON.stringify(deriveSample(onDisk, opts)), `第 ${round} 场第 ${step} 步：和盘上对不上`)
      }
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
    }
  }
})

/** 说来说去都是同一个题目：隔一周以上的两两都配得上，对数按平方长。 */
function sameTopic(r, n) {
  return Array.from({ length: n }, (_, i) => ({
    id: newId(T0 + i * DAY_MS), ts: new Date(T0 + i * DAY_MS).toISOString(), day: 1 + i, stage: 1, refs: [], flags: [],
    type: 'utterance', topic: '他', text: r.hit(0.3) ? r.pick(['他晚上不爱说话', '他晚上爱说话']) : `${sentence(r)}，第${i}回`,
  }))
}

for (const [name, events, floors] of [
  ['两千四百条，三分之一是评论', (() => {
    const r = rng(9)
    return Array.from({ length: 2400 }, (_, i) => ({
      id: newId(T0 + i * 60_000), ts: new Date(T0 + i * 60_000).toISOString(), day: 1, stage: 1, refs: [], flags: [],
      type: i % 3 ? 'utterance' : 'voice',
      text: `${sentence(r)}，第${r.int(500)}回${r.pick(SUBJECTS)}`,
    }))
  })(), { pairs: 100_000, mentions: 10_000, echoes: 1_000_000 }],
  // 八百条能配出三十来万对：留不住全部，也不能因此每次都从头配
  ['八百条说的都是同一个题目', sameTopic(rng(10), 800), { pairs: 100_000, mentions: 10_000 }],
]) {
  test(`多记一句：不再把前面每两句都重新比一遍（${name}）`, () => {
    const opts = { now: T0 + 900 * DAY_MS }
    const compared = (fn) => {
      const from = { ...compareTally }
      fn()
      return Object.fromEntries(Object.entries(compareTally).map(([k, n]) => [k, n - from[k]]))
    }
    const full = compared(() => deriveSample([...events], opts))
    let snap = markEventSnapshot(events.slice(0, -8))
    deriveSample(snap, opts)
    for (const e of events.slice(-8)) {
      snap = markEventSnapshot([...snap, e])
      const one = compared(() => deriveSample(snap, opts))
      for (const [k, n] of Object.entries(one)) assert.ok(n * 100 <= full[k], `${k}：多记一句比了 ${n} 句，从头算 ${full[k]} 句`)
    }
    for (const [k, n] of Object.entries(floors)) assert.ok(full[k] > n, `前提：从头算 ${k} 要足够多（>${n}），实际 ${full[k]} ${JSON.stringify(full)}`)
  })
}

test('配得上的对多到留不下：扔掉排在后面的，摆出来的还是那些', () => {
  const r = rng(31)
  const list = sameTopic(r, 360)
  // 隔几条改一次口，前面配好的对跟着离开
  for (let i = 200; i < list.length; i += 9) list[i] = { ...list[i], type: 'revise', refs: [list[r.int(i)].id], verdict: 'refined' }
  const beliefs = list.map((e) => ({ id: e.id, text: e.text, since: e.ts, topic: e.topic }))
  const want = oldTensions(beliefs, { limit: 500 })
  assert.equal(want.length, 500)
  assert.deepStrictEqual(detectTensions(beliefs, { limit: 500 }), want, '六万多对里挑前五百')
  // 同两句话各说两百遍：排在前面的全是同一处矛盾，留下来的不够摆，得整份重配
  const twice = beliefs.map((b, i) => (i < 330 ? { ...b, text: i % 2 ? '他晚上不爱说话' : '他晚上爱说话' } : b))
  assert.deepStrictEqual(detectTensions(twice, { limit: 500 }), oldTensions(twice, { limit: 500 }))

  let snap = markEventSnapshot(list.slice(0, 190))
  for (let i = 190; i < list.length; i += 1 + r.int(12)) {
    snap = markEventSnapshot([...snap, ...list.slice(snap.length, i)])
    same(snap, { now: T0 + 400 * DAY_MS }, `${snap.length} 条`)
  }
})

// ---- 换写法之前的两段，原样抄来当标准答案 ----

function oldTensions(beliefs, { minSim = 0.5, limit = 3, driftDays = TENSION_DRIFT_DAYS } = {}) {
  const grams = (s) => {
    const m = new Map()
    for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) || 0) + 1)
    return m
  }
  const str = (v) => String(v ?? '').trim()
  const personKey = (b) => (str(b?.who?.id) ? `i:${str(b.who.id)}` : str(b?.who?.name) ? `n:${str(b.who.name)}` : '')
  const objectKeys = (b) => [...(str(b?.topic) ? [`t:${str(b.topic)}`] : []), ...(personKey(b) ? [personKey(b)] : [])]
  const sameObject = (a, b) => {
    const ia = str(a?.who?.id), ib = str(b?.who?.id)
    if (ia && ib) return ia === ib ? 'who' : ''
    const na = str(a?.who?.name), nb = str(b?.who?.name)
    if (!ia && !ib && na && nb) return na === nb ? 'name' : ''
    return str(a?.topic) && str(a?.topic) === str(b?.topic) ? 'topic' : ''
  }
  const ratio = (2 - minSim) / minSim
  const items = beliefs.map((b) => ({ b, c: stripNegation(b.text), grams: grams(stripNegation(b.text)) }))
  const hits = []
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const { b: a, c: ca, grams: ga } = items[i]
      const { b, c: cb, grams: gb } = items[j]
      const candidate = (ca.length >= 4 && [...ga.keys()].some((g) => gb.has(g)))
        || objectKeys(a).some((k) => objectKeys(b).includes(k))
      if (!candidate || cb.length < 4) continue
      const pa = personKey(a), pb = personKey(b)
      if (pa && pb && pa !== pb) continue
      const object = sameObject(a, b)
      const samePol = polarity(a.text) === polarity(b.text)
      if (!object && samePol) continue
      const sim = similarity(ca, cb)
      if (!object) {
        const lo = Math.min(ga.size, gb.size), hi = Math.max(ga.size, gb.size)
        if (hi > lo * ratio) continue
        const len = Math.max(String(a.text ?? '').length, String(b.text ?? '').length)
        if (sim < minSim * (1 - Math.min(0.4, len / 800))) continue
      }
      const personDrift = Boolean(object) && samePol
      const solid = personDrift ? false : Boolean(object) || sim >= minSim
      const x = Date.parse(String(a.since ?? '')), y = Date.parse(String(b.since ?? ''))
      const gap = Number.isFinite(x) && Number.isFinite(y) ? Math.abs(y - x) / DAY_MS : null
      if (personDrift && !(gap !== null && gap >= PERSON_DRIFT_MIN_DAYS)) continue
      const kind = personDrift || (gap !== null && gap >= driftDays) ? 'drift' : 'clash'
      hits.push({ i, j, sim, item: {
        a: { id: a.id, text: a.text, since: a.since }, b: { id: b.id, text: b.text, since: b.since },
        sim: Number(sim.toFixed(2)), at: b.since || a.since, object: object || '',
        severity: solid ? 'solid' : 'suspect', kind, gapDays: gap === null ? null : Number(gap.toFixed(1)),
      } })
    }
  }
  hits.sort((x, y) => {
    const sx = x.item.severity === 'suspect' ? 0 : 1, sy = y.item.severity === 'suspect' ? 0 : 1
    const ox = x.item.object ? 1 : 0, oy = y.item.object ? 1 : 0
    return sy - sx || oy - ox || y.sim - x.sim || x.i - y.i || x.j - y.j
  })
  const seen = new Set()
  return hits.filter((h) => {
    const [a, b] = [String(h.item.a.text ?? ''), String(h.item.b.text ?? '')]
    const key = a <= b ? `${a}\u0000${b}` : `${b}\u0000${a}`
    return seen.has(key) ? false : seen.add(key)
  }).slice(0, limit).map((h) => h.item)
}

function oldEcho(voice, events) {
  const t0 = Date.parse(voice.at ?? '')
  if (!Number.isFinite(t0)) return null
  const mine = normVoice(voice.text)
  const idx = events.findIndex((e) => e.id && e.id === voice.id)
  for (const e of idx >= 0 ? events.slice(idx + 1) : events) {
    if (e.type !== 'utterance' && e.type !== 'revise') continue
    if (Array.isArray(e.flags) && e.flags.includes('uncommitted')) continue
    const t = Date.parse(e.ts ?? '')
    if (!Number.isFinite(t) || t - t0 > 3 * DAY_MS) continue
    if (negationParity(e.text) !== negationParity(voice.text)) continue
    if (similarity(mine, normVoice(e.text)) >= 0.7) return e
  }
  return null
}

test('挑候选的写法换过：配出来的对、认下的评论跟换之前一样', () => {
  let pairs = 0
  let echoes = 0
  for (let round = 0; round < 60; round++) {
    const r = rng(5000 + round)
    const clock = { t: T0 }
    const events = []
    while (events.length < 80) events.push(nextEvent(r, events, clock))
    const beliefs = events.filter((e) => e.type === 'utterance' || e.type === 'revise')
      .map((e) => ({ id: e.id, text: e.text, since: e.ts, topic: e.topic, who: e.who }))
    for (const opts of [{}, { limit: 500 }, { limit: 500, minSim: 0.3, driftDays: 5 }, { limit: 50, minSim: 0.8 }, { limit: 500, minSim: 0 }]) {
      const want = oldTensions(beliefs, opts)
      pairs += want.length
      assert.deepStrictEqual(detectTensions(beliefs, opts), want, `第 ${round} 本 ${JSON.stringify(opts)}`)
    }
    for (const e of events.filter((x) => x.type === 'voice' || x.type === 'heard')) {
      for (const voice of [{ id: e.id, at: e.ts, text: e.text }, { at: e.ts, text: e.text }]) {
        const want = oldEcho(voice, events)
        if (want) echoes += 1
        assert.equal(findEcho(voice, events), want, `第 ${round} 本 ${e.id}`)
      }
    }
  }
  assert.ok(pairs > 1000 && echoes > 100, `要真配得上：${pairs} 对、${echoes} 句`)
})

test('改口被划掉、旧规矩又算数了：它和别的判断照样重新配一遍', () => {
  // 规矩改成一字不差的同一句时不另立一条，所以判断名单看着没变，变的只是算不算数
  const rule = '进门先敲门'
  const list = [
    { type: 'utterance', text: rule, topic: '规矩' },
    { type: 'utterance', text: '进门先问好', topic: '规矩' },
  ]
  const events = list.map((e, i) => ({ ...e, id: newId(T0 + i * 1000), ts: new Date(T0 + i * 1000).toISOString(), day: 1, flags: [], refs: [] }))
  const push = (e) => events.push({ ts: new Date(T0 + events.length * 1000).toISOString(), id: newId(T0 + events.length * 1000), day: 1, flags: [], refs: [], ...e })
  const opts = { now: T0 + DAY_MS }
  let snap = markEventSnapshot([...events])
  const step = (e) => {
    push(e)
    snap = markEventSnapshot([...snap, events.at(-1)])
    return same(snap, opts, `加了 ${e.type} 以后`)
  }
  same(snap, opts, '开头')
  const revise = step({ type: 'revise', text: rule, topic: '规矩', refs: [events[0].id, events[1].id], verdict: 'refined' })
  assert.equal(revise.beliefs.length, 0, '两条都被这次改口换下来了')
  step({ type: 'utterance', text: '进门不先敲门', topic: '规矩' })
  const back = step({ type: 'meta', text: `outing-reject:${events[2].id}` })
  assert.equal(back.beliefs.length, 3, '改口被划掉，两条又都算数')
  assert.ok(back.tensionsTotal > 0)
})

test('调用方自己的数组原地改了也看得见，不拿底稿里的旧结果', () => {
  const at = (n) => new Date(T0 + n * DAY_MS).toISOString()
  const events = ['养花这件事得慢慢来', '养花这件事不得慢慢来', '今天下雨'].map((text, i) => ({ id: newId(T0 + i * DAY_MS), type: 'utterance', text, ts: at(i), day: 1, flags: [], refs: [] }))
  const opts = { now: T0 + 5 * DAY_MS }
  assert.equal(deriveSample(events, opts).tensionsTotal, 1)
  events[1].text = '晚上想吃面'
  assert.equal(deriveSample(events, opts).tensionsTotal, 0)
})

test('抽掉几条再算：和给一份少了几条的账本从头算逐字节相等', () => {
  const seen = { tensions: 0, revived: 0, moved: 0, added: 0, echo: 0 }
  const equal = (events, opts, drop, sampler, where) => {
    const want = deriveSample(events.filter((e) => !drop.has(e.id)), opts)
    const got = sampler.without(drop)
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      const key = Object.keys(want).find((k) => JSON.stringify(want[k]) !== JSON.stringify(got[k]))
      assert.deepEqual(got[key], want[key], `${where}：${key} 不一样`)
      assert.fail(`${where}：字节不一样（字段顺序？）`)
    }
    return want
  }
  for (let round = 0; round < 80; round++) {
    const r = rng(4100 + round)
    const clock = { t: T0 }
    const events = []
    for (let n = 20 + r.int(180); n > 0; n--) events.push(nextEvent(r, events, clock))
    const opts = { now: clock.t + r.pick([0, 20 * DAY_MS]), growthDays: r.pick([7, 30]), sharedSession: r.hit(0.2) }
    const sampler = deriveSampler(events, opts)
    assert.equal(JSON.stringify(sampler.model), JSON.stringify(deriveSample([...events], opts)), `第 ${round} 本，一条没抽`)
    const all = sampler.model.beliefsHistory ?? sampler.model.beliefs
    if (!all.length) continue
    const active = new Set(sampler.model.beliefs.map((b) => b.id))
    const echoers = events.filter((e) => sampler.model.voices.some((v) => v.echoedAt === e.ts))
    for (let i = 0; i < 12; i++) {
      // 多半抽她的判断，也抽认下评论的那句，偶尔什么都抽：编号重了的、记账的
      const pool = r.hit(0.7) ? all : r.hit(0.7) && echoers.length ? echoers : events
      const drop = new Set(Array.from({ length: 1 + r.int(4) }, () => r.pick(pool).id))
      const model = equal(events, opts, drop, sampler, `第 ${round} 本抽 ${[...drop]}`)
      seen.tensions += model.tensionsTotal
      seen.revived += model.beliefs.filter((b) => !active.has(b.id) && all.some((x) => x.id === b.id)).length
      seen.added += model.beliefs.filter((b) => !all.some((x) => x.id === b.id)).length
      seen.moved += Number(JSON.stringify(model.beliefs.map((b) => b.mentions)) !== JSON.stringify(sampler.model.beliefs.filter((b) => !drop.has(b.id)).map((b) => b.mentions)))
      seen.echo += model.voices.filter((v) => v.echoed && sampler.model.voices.find((x) => x.id === v.id)?.echoedAt !== v.echoedAt).length
    }
    // 抽过那么多回，底稿还是全本的那份
    equal(events, opts, new Set(), sampler, `第 ${round} 本，抽完再一条不抽`)
  }
  for (const [k, n] of Object.entries(seen)) assert.ok(n > (k === 'echo' ? 5 : 30), `随机账本里要真有${k}，只有 ${n}`)

  // 对数多到留不全的账本：底稿只剩排在前面的两万对，抽掉几条也不能摆错
  const r = rng(32)
  const list = sameTopic(r, 360)
  for (let i = 200; i < list.length; i += 9) list[i] = { ...list[i], type: 'revise', refs: [list[r.int(i)].id], verdict: 'refined' }
  const same = list.map((e, i) => (i < 330 ? { ...e, type: 'utterance', text: i % 2 ? '他晚上不爱说话' : '他晚上爱说话' } : e))
  for (const events of [list, same]) {
    const opts = { now: T0 + 400 * DAY_MS }
    const sampler = deriveSampler(events, opts)
    for (let i = 0; i < 6; i++) equal(events, opts, new Set([r.pick(events).id, r.pick(events.slice(200)).id]), sampler, '同一个题目')
  }
})
