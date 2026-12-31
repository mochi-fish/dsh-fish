/**
 * quality-lazy.test.mjs —— 稳定指标不再卡住设置页（2026-11-30，外部反馈）
 *
 * 报告里那条链：打设置页 → /state 里 24 次全量抽样（18 秒）同步跑完 →
 * Node 主线程被占住 → 桥的 1.5 秒探测超时 → 消息丢。
 * 这一组守两件事：
 *   ① `stabilityLazy()` 不在请求里现算：第一次只给 pending，后台算完再给值；
 *   ② 后台记账（`meta`）不再让缓存失效——那才是「每次打开都是冷启动」的原因。
 * 2026-12-30 又加两件：
 *   ③ 刚聊过一句再打开，先给上次量的数，不从「正在量」开始；换了账本、换了设置不许拿旧的顶；
 *   ④ 量一次只把全本算一遍、只起一个线程，不是抽几次就从头算几遍。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { computeStabilityPlan, stability, stabilityLazy, clearStabilityCache } from '../lib/quality.js'
import { enterLoad, leaveLoad } from '../lib/loadgate.js'
import { compareTally, deriveSample, deriveSelf, lastDerived } from '../lib/derive.js'

const DAY = 86_400_000
const T0 = Date.parse('2026-11-01T10:00:00.000Z')

function ev(id, type, day, text) {
  return { id, type, ts: new Date(T0 + day * DAY).toISOString(), text }
}

function ledger() {
  const lines = [
    '我不喜欢被催。',
    '我喜欢夜里干活。',
    '我不喜欢人多的场合。',
    '我想把这件事做完。',
    '我不喜欢被当成工具。',
  ]
  return lines.map((text, i) => ev(`ev_${i + 1}`, 'utterance', i + 1, text))
}

test('stabilityLazy 第一次不等：先 pending，后台算完再给值', async () => {
  clearStabilityCache()
  // 大账本（>400 条）才走后台：小账本现算只要几十毫秒，直接给准数。
  const lines = [
    '我不喜欢被催。',
    '我喜欢夜里干活。',
    '我不喜欢人多的场合。',
    '我想把这件事做完。',
    '我不喜欢被当成工具。',
  ]
  const events = []
  for (let i = 0; i < 420; i++) {
    const day = i % 300
    events.push(ev(`ev_${i}`, 'voice', day, `第 ${i} 条旁听：${lines[i % lines.length]}`))
  }
  for (let i = 0; i < 5; i++) events.push(ev(`ev_u${i}`, 'utterance', i + 1, lines[i]))

  const first = stabilityLazy(events, { now: T0 + 10 * DAY })
  assert.equal(first.pending, true, '第一次不该在请求里现算')
  assert.equal(first.sample, 0)

  let got = null
  for (let i = 0; i < 800 && !got; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
    const v = stabilityLazy(events, { now: T0 + 10 * DAY })
    if (!v.pending) got = v
  }
  assert.ok(got, '后台应该把抽样算完')
  assert.equal(got.stale, false)
  assert.ok(got.sample > 0, '算完的应该真抽过样')
})

test('稳定抽样结束后，下一轮提示仍用完整账本派生出的判断', () => {
  clearStabilityCache()
  const events = ledger()
  const opts = { now: T0 + 10 * DAY }
  const full = deriveSelf(events, opts)
  assert.ok(stability(events, opts).sample > 0)
  assert.equal(lastDerived().beliefCount, full.beliefCount)
  assert.deepEqual(lastDerived().beliefs.map(b => b.id), full.beliefs.map(b => b.id))
})

test('账本条数和最后一条相同，前面的判断变了也要重新量稳定', () => {
  clearStabilityCache()
  const events = ledger()
  const opts = { now: T0 + 10 * DAY }
  assert.equal(stability(events, opts).beliefs, 5)
  const other = events.map((e, i) => i === events.length - 1 ? e : { ...e, type: 'voice' })
  assert.equal(stabilityLazy(other, opts).beliefs, 1)
})

test('只追加 meta 不把稳定重新算一遍（后台记账不该让页面变慢）', () => {
  clearStabilityCache()
  const events = ledger()
  const a = stability(events, { now: T0 + 10 * DAY })
  assert.ok(a.sample > 0)
  // 她每写一条 `seen:` / `wake:` / `use:` 就会多一条 meta——原来缓存键认总条数，
  // 于是打设置页那一刻几乎必然失效。
  events.push({ id: 'ev_seen', type: 'meta', ts: new Date(T0 + 11 * DAY).toISOString(), text: 'seen:1' })
  const b = stabilityLazy(events, { now: T0 + 10 * DAY })
  assert.equal(b.pending, false, 'meta 不该让缓存失效')
  assert.equal(b.stale, false)
  assert.equal(b.sample, a.sample)
  assert.equal(b.score, a.score)
})

test('判断池小到能枚举时，把每种组合都走一遍（issue #184 续）', () => {
  clearStabilityCache()
  const events = ledger()
  const s = stability(events, { now: T0 + 6 * DAY })
  assert.ok(s.visible >= 3, `该有几条读得到，实际 ${s.visible}`)
  const n = s.visible
  const combos = (n * (n - 1) * (n - 2)) / 6
  assert.ok(combos <= 24, `前提：这个池子的组合数不该超过 24，实际 ${combos}`)
  assert.equal(s.sample, combos, '池子够小就不抽样，直接枚举：更准，也少跑几次')
  // 枚举是确定的：换个调用顺序再算一遍，分数必须一模一样
  clearStabilityCache()
  const again = stability(events, { now: T0 + 6 * DAY })
  assert.equal(again.score, s.score)
})

test('组合数超过 trials 时仍然抽样（没有把大池子也枚举了）', () => {
  clearStabilityCache()
  const events = ledger()
  const s = stability(events, { now: T0 + 6 * DAY }, { k: 1, trials: 3 })
  assert.equal(s.sample, 3, 'C(5,1)=5 > 3，应该只跑 trials 次')
})

test('大账本的准备步骤也不占主线程：plan 能交给 worker（审查报告 P1-14）', async () => {
  clearStabilityCache()
  // 阈值 1200 条：准备本身就是一次全量派生，几千条时一两秒起步。
  const events = []
  for (let i = 0; i < 1250; i++) events.push(ev(`ev_${i}`, 'voice', i % 300, `第 ${i} 条旁听：我不喜欢被催。`))
  for (let i = 0; i < 5; i++) events.push(ev(`ev_u${i}`, 'utterance', i + 1, `第 ${i} 条我自己的话。`))

  const plan = computeStabilityPlan(events, { now: T0 + 10 * DAY }, { k: 1, trials: 2 })
  assert.ok(plan, '该有一份 plan')
  assert.ok(plan.baseText.length > 0)
  // 结构化克隆要认 plan 里的 Set——worker 走的就是这条
  const cloned = structuredClone(plan)
  assert.equal(cloned.sets.length, plan.sets.length)
  assert.ok(cloned.sets[0] instanceof Set)

  const first = stabilityLazy(events, { now: T0 + 10 * DAY }, { k: 1, trials: 2 })
  assert.equal(first.pending, true)
  let got = null
  for (let i = 0; i < 1500 && !got; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
    const v = stabilityLazy(events, { now: T0 + 10 * DAY }, { k: 1, trials: 2 })
    if (!v.pending) got = v
  }
  assert.ok(got, '后台应该把这份也算完')
  const direct = stability(events, { now: T0 + 10 * DAY }, { k: 1, trials: 2 })
  assert.equal(got.sample, direct.sample, 'worker 那条路与主线程那条路要算出同一份结果')
  assert.equal(got.score, direct.score)
})

test('页面这波请求还没走完，抽样也照算（它已经不在主线程上，issue #184 第四条）', async () => {

  clearStabilityCache()
  const events = []
  for (let i = 0; i < 420; i++) {
    events.push(ev(`ev_${i}`, 'voice', i % 300, `第 ${i} 条旁听：我不喜欢被催。`))
  }
  for (let i = 0; i < 5; i++) events.push(ev(`ev_u${i}`, 'utterance', i + 1, '我不喜欢被催。'))

  enterLoad()
  try {
    const first = stabilityLazy(events, { now: T0 + 10 * DAY })
    assert.equal(first.pending, true, '请求本身仍然不能为它等')
    // 原来这里断言「有人在等就别算」：那时候抽样跑在主线程上，一段一两秒，
    // 会把页面这波请求一段段噎住。现在整批在 worker 里，等不等都不影响主线程，
    // 再让后台停着只是白白推迟算出结果。
    let got = null
    for (let i = 0; i < 800 && !got; i++) {
      await new Promise((r) => setTimeout(r, 10))
      const v = stabilityLazy(events, { now: T0 + 10 * DAY })
      if (!v.pending) got = v
    }
    assert.ok(got, '页面还没走完，后台也该算完')
    assert.ok(got.sample > 0)
  } finally {
    leaveLoad()
  }
})

/** 几百条旁听加她自己的五句：大到要去后台量，又不用算很久。 */
function grown(voices) {
  const events = Array.from({ length: voices }, (_, i) => ev(`ev_${i}`, 'voice', i % 300, `第 ${i} 条旁听：我不喜欢被催。`))
  return [...events, ...ledger().map((e) => ({ ...e, id: `${e.id}_u` }))]
}

async function settled(events, opts, ablate) {
  for (let i = 0; i < 1500; i++) {
    const v = stabilityLazy(events, opts, ablate)
    if (!v.stale) return v
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return assert.fail('后台一直没算完')
}

test('刚聊过一句再打开：先给上次量的数，后台量新的，不再从「正在量」开始', async () => {
  clearStabilityCache()
  const opts = { now: T0 + 10 * DAY }
  const events = grown(420)
  assert.equal(stabilityLazy(events, opts).pending, true, '前提：头一回没有上一份可给')
  const before = await settled(events, opts)

  const more = [...events, ev('ev_new', 'utterance', 9, '我喜欢把话说清楚。')]
  const now = stabilityLazy(more, opts)
  assert.equal(now.pending, false, '上次量过，就别让他对着「正在量」等')
  assert.equal(now.stale, true, '是上一份就说是上一份')
  assert.deepEqual([now.score, now.sample, now.beliefs], [before.score, before.sample, before.beliefs])

  const after = await settled(more, opts)
  assert.equal(after.beliefs, before.beliefs + 1, '后台量的是加了那句之后的她')
  clearStabilityCache()
  const direct = stability(more, opts)
  assert.deepEqual([after.score, after.worst, after.sample], [direct.score, direct.worst, direct.sample])
})

test('不是同一本账接着写的，就不拿上次的数顶：恢复过备份、前面改过一条、换了设置', async () => {
  clearStabilityCache()
  const opts = { now: T0 + 10 * DAY }
  const events = grown(420)
  await settled(events, opts)
  const line = ev('ev_new', 'utterance', 9, '我喜欢把话说清楚。')
  const ask = (list, o = opts, ablate = {}) => stabilityLazy(list, o, ablate).pending
  assert.equal(ask([...events, line]), false, '对照：只在后面多一条，有得顶')
  assert.equal(ask([...events.map((e) => ({ ...e })), line]), true, '重新读进来的一份，可能是别的家、别的备份')
  assert.equal(ask([...events.slice(0, 7), { ...events[7], text: '改过的一条' }, ...events.slice(8), line]), true, '前面被改过')
  assert.equal(ask([...events.slice(0, -1), line]), true, '最后一条被换掉了')
  assert.equal(ask([...events, line], { ...opts, growthDays: 7 }), true, '她长得快慢改了')
  assert.equal(ask([...events, line], opts, { shown: 9 }), true, '摆几条改了')
  // 后台只排着最后问的那份。等它量完，别让还没跑完的线程混进下一个用例
  await settled([...events, line], opts, { shown: 9 })
})

test('量一次稳定：只起一个线程，花的也远不到抽几次就从头算几遍', async () => {
  const opts = { now: T0 + 100 * DAY }
  const about = ['阳台的薄荷', '那本没看完的书', '周末去爬山这件事', '这个游戏', '把话说满']
  const how = ['挺值得', '会让人安心', '得慢慢来', '说到底是在等一个答复']
  const events = Array.from({ length: 1260 }, (_, i) => ev(`ev_${i}`, i % 3 ? 'utterance' : 'voice', i / 20,
    `${about[i % 5]}${i % 4 ? '' : '不'}${how[(i * 7) % 4]}，第${(i * 37) % 500}回${about[(i * 3) % 5]}`))

  clearStabilityCache()
  const started = []
  const seen = (w) => started.push(w)
  process.on('worker', seen)
  try {
    assert.ok((await settled(events, opts)).sample > 0)
  } finally {
    process.off('worker', seen)
  }
  assert.equal(started.length, 1, '多一个线程就多一份账本、多从头算一遍')

  // 数比过几句，不掐表：掐表在别人的机器上忙一点就不准
  const compared = (fn) => {
    clearStabilityCache()
    const from = { ...compareTally }
    fn()
    return Object.fromEntries(Object.entries(compareTally).map(([k, n]) => [k, n - from[k]]))
  }
  const once = compared(() => deriveSample([...events], opts))
  const all = compared(() => assert.equal(stability(events, opts).sample, 24, '前提：真抽了二十四次'))
  assert.ok(Object.values(once).every((n) => n > 100_000), `前提：从头算真要比很多 ${JSON.stringify(once)}`)
  for (const [k, n] of Object.entries(all)) assert.ok(n < once[k] * 2, `${k}：从头算一遍比 ${once[k]} 句，抽二十四次比了 ${n} 句`)
})
