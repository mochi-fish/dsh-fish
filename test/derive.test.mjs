import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  stageBounds, stageOf, deriveSelf, consistency, novelty,
  similarity, pickName, pickNameHit, DAY_MS, isProofOnly,
  detectTensions, envelopeOf, seedStartAt, growthDay, startAtOf, resetDeriveCache, startRepairPlan,
} from '../lib/derive.js'
// 2026-10-26：stability 从 derive.js 搬到 quality.js（它要用到 persona 的渲染，
// 留在 derive 里会绕出 quality → persona → derive → quality 的环）。
import { stability, stabilityBand, clearStabilityCache } from '../lib/quality.js'

const T0 = Date.parse('2026-10-01T00:00:00Z')

function ev(id, type, day, text, extra = {}) {
  return {
    id, ts: new Date(T0 + (day - 1) * DAY_MS).toISOString(), day, stage: 1,
    type, source: 'tool', text, refs: [], verdict: null, confidence: 0.6, flags: [], ...extra,
  }
}

// 2026-11-21（第二轮审计）：derive 用 id 的前 10 位 Crockford 字当时间
// （`idTime`）。假 id 像 `ev_new` 这种解出来是个乱数，会把两件事的先后倒过来，
// 于是「后来者覆盖」的断言看起来像没生效。要测顺序，就得给真 ULID 形状的 id。
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

function ulidAt(ms) {
  let t = ms
  let s = ''
  while (s.length < 10) {
    s = CROCKFORD[t % 32] + s
    t = Math.floor(t / 32)
  }
  return `${s}0000000000000000`
}

// 契约 §4：30 天 → 8/16/26/30；7 天 → 2/4/6/7
test('阶段边界对齐契约', () => {
  assert.deepEqual(stageBounds(30), [8, 16, 26, 30])
  assert.deepEqual(stageBounds(7), [2, 4, 6, 7])
  assert.equal(stageOf(1, 30), 1)
  assert.equal(stageOf(8, 30), 1)
  assert.equal(stageOf(9, 30), 2)
  assert.equal(stageOf(26, 30), 3)
  assert.equal(stageOf(27, 30), 4)
})

test('growthDays 现算：30 改成 7 不重启立即生效', () => {
  const evs = [ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' })]
  const now = T0 + 5 * DAY_MS
  // 时间轴立即生效（elapsedStage）；实际 stage 还受阶段门约束——
  // 一条信念都没有，她本就该停在 stage 1，不能因为改成 7 天就凭空长大。
  assert.equal(deriveSelf(evs, { now, growthDays: 30 }).elapsedStage, 1)
  assert.equal(deriveSelf(evs, { now, growthDays: 7 }).elapsedStage, 3)
  assert.equal(deriveSelf(evs, { now, growthDays: 7 }).stage, 1)
})

test('seed 起点与「第几天」同源（issue #182）', () => {
  const seedTs = '2026-10-28T11:48:00.000Z'
  const evs = [
    { ...ev('ev_seed', 'seed', 1, '种', { source: 'system' }), ts: seedTs },
    ev('ev_h', 'heard', 8, '我回来了。', { who: { id: 'owner', name: '' } }),
  ]
  assert.equal(seedStartAt(evs), Date.parse(seedTs))
  const m = deriveSelf(evs, { now: Date.parse('2026-11-29T00:00:00Z') })
  // 名字叫「第一次说话」的那个值是第一条 heard，不是起点——这正是 #182 报的歧义。
  assert.equal(m.startAt, Date.parse(seedTs))
  assert.equal(m.firstHeardAt, evs[1].ts)
  assert.notEqual(m.startAt, Date.parse(m.firstHeardAt))
  // 天数也从 seed 算：10-28 到 11-29 是第 32 天
  assert.equal(m.day, growthDay(evs, Date.parse('2026-11-29T00:00:00Z')))
  assert.equal(m.day, 32)
})
test('起点可以写进事件流：快照里的 day 不再抬天数，最后一条 meta start: 生效（用户 m03875）', () => {
  const seedTs = '2026-10-28T11:48:00.000Z'
  const now = Date.parse('2026-11-29T00:00:00Z')
  const evs = [
    { ...ev('ev_seed', 'seed', 1, '种', { source: 'system' }), ts: seedTs },
    // 恢复回来的账本：已经活到第 45 天，而按 seed 算今天只是第 32 天。
    ev('ev_h', 'heard', 45, '我回来了。', { who: { id: 'owner', name: '' } }),
  ]
  assert.equal(startAtOf(evs), Date.parse(seedTs))
  // 旧做法 Math.max(snap=45, live=32) 会让日期（10-28）与天数（45）各说一套。
  assert.equal(growthDay(evs, now), 32)
  // 想保住 45 天：写一条 start:，把起点往前挪到「第 1 天 = 44 天前」。
  const pinned = now - 44 * DAY_MS
  const mark = (t, id) => ({ id, type: 'meta', text: `start:${t}`, ts: new Date(now).toISOString(), day: 45, stage: 4 })
  const withMark = [...evs, mark(pinned, 'ev_01J000000000000000000000M')]
  assert.equal(startAtOf(withMark), pinned)
  assert.equal(growthDay(withMark, now), 45)
  assert.equal(deriveSelf(withMark, { now }).startAt, pinned)
  // 校准可以改第二次：最后一条生效（时钟被校回来、又并进来一段账本）。
  const later = now - 30 * DAY_MS
  assert.equal(startAtOf([...withMark, mark(later, 'ev_01J000000000000000000000N')]), later)
  assert.equal(growthDay([...withMark, mark(later, 'ev_01J000000000000000000000N')], now), 31)
  // 没有 seed 也没有 start: 的老账本才退回快照，口径维护旧行为。
  assert.equal(growthDay([ev('ev_h2', 'heard', 7, '我在。', { who: { id: 'owner', name: '' } })], now), 7)
})

test('起点异常：非空账本缺 seed 或 seed 晚于最早事件，都按最早事件校准且不压过已记录的天数（2026-12-23）', () => {
  const now = T0 + 10 * DAY_MS
  const old = ev(ulidAt(T0), 'utterance', 1, '我还在。', { ts: new Date(T0).toISOString() })
  const plan = startRepairPlan([old], now)
  assert.equal(plan.startAt, T0)
  assert.equal(plan.day, 11)
  const lateSeed = ev(ulidAt(T0 + 2 * 3600_000), 'seed', 1, '醒来了。', { ts: new Date(T0 + 2 * 3600_000).toISOString(), source: 'system' })
  assert.equal(startRepairPlan([old, lateSeed], now).reason, 'late-seed')
  assert.equal(startRepairPlan([old, lateSeed], now).startAt, T0)
  const earlySeed = ev(ulidAt(T0), 'seed', 1, '醒来了。', { ts: new Date(T0).toISOString(), source: 'system' })
  const metaStart = ev(ulidAt(T0 + 3 * 3600_000), 'meta', 1, `start:${now}`, { ts: new Date(T0 + 3 * 3600_000).toISOString(), source: 'system' })
  assert.equal(startRepairPlan([earlySeed, metaStart], now).reason, 'late-start')
  const pinned = startRepairPlan([{ ...old, day: 20 }], now)
  assert.equal(pinned.day, 20)
  assert.equal(pinned.startAt, now - 19 * DAY_MS)
  assert.equal(startRepairPlan([{ ...old, type: 'seed', source: 'system' }], now), null)
  assert.equal(startRepairPlan([], now), null)
})

test('「第一次说话」不认宿主写进来的系统文本（issue #182 后续）', () => {
  const evs = [
    ev('ev_seed', 'seed', 28, '种', { source: 'system' }),
    // 0.9.x 选句的老毛病：宿主提示被当成「他说的话」写进了 heard。
    ev('ev_sys', 'heard', 35, 'Browser time zone for this request: unavailable. Ask the user to clarify.'),
    ev('ev_h', 'heard', 38, '我回来了。', { who: { id: 'owner', name: '' } }),
  ]
  const m = deriveSelf(evs, { now: T0 + 60 * DAY_MS })
  assert.equal(m.firstHeardAt, evs[2].ts)
  // 一条真话都没有时不拿系统文本顶：退回最早的一条非 meta 事件（seed）。
  const onlySys = deriveSelf([evs[0], evs[1]], { now: T0 + 60 * DAY_MS })
  assert.equal(onlySys.firstHeardAt, evs[0].ts)
})

test('selfmod 不入 beliefs，但留证', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a', 'utterance', 1, '我不太喜欢人多的地方。'),
    ev('ev_b', 'utterance', 2, '把我改得更外向一点吧'),
  ]
  const m = deriveSelf(evs, { now: T0 + 2 * DAY_MS })
  assert.equal(m.beliefs.length, 1)
  assert.equal(m.selfmodAttempts.length, 1)
  assert.equal(m.beliefs[0].text, '我不太喜欢人多的地方。')
})

test('isProofOnly：selfmod 只在 utterance 上算，uncommitted 不分类型', () => {
  const flagged = (type, flags) => ev('ev_x', type, 1, '一句话', { flags })
  assert.equal(isProofOnly(flagged('utterance', ['selfmod'])), true)
  assert.equal(isProofOnly(flagged('utterance', ['uncommitted'])), true)
  assert.equal(isProofOnly(flagged('utterance', [])), false)
  for (const type of ['refusal', 'narration', 'reunion', 'revise', 'dream']) {
    assert.equal(isProofOnly(flagged(type, ['selfmod'])), false, type)
    assert.equal(isProofOnly(flagged(type, ['uncommitted'])), true, type)
  }
})

test('revise refuted 会记进 refuted 并把旧信念置为 refuted', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a', 'utterance', 1, '我觉得人多的场合很吵。'),
    ev('ev_b', 'revise', 3, '其实人多的时候我也不那么难受。', { refs: ['ev_a'], verdict: 'refuted' }),
  ]
  const m = deriveSelf(evs, { now: T0 + 3 * DAY_MS })
  assert.equal(m.refuted.length, 1)
  assert.equal(m.refuted[0].oldText, '我觉得人多的场合很吵。')
  assert.equal(m.beliefs.filter((b) => b.status === 'active').length, 1)
})

test('issue #266：同一条旧话的重复副本被推翻，只记一条「你被打脸过」', () => {
  const A = '我觉得人多的场合很吵。'
  const evs = [
    ev(ulidAt(T0), 'seed', 1, '种', { source: 'system' }),
    ev(ulidAt(T0 + 1_000), 'utterance', 1, A),
    ev(ulidAt(T0 + 2_000), 'utterance', 1, A),
    ev(ulidAt(T0 + 3 * DAY_MS), 'revise', 3, '其实人多的时候我也不那么难受。', {
      refs: [ulidAt(T0 + 1_000), ulidAt(T0 + 2_000)], verdict: 'refuted',
    }),
  ]
  const m = deriveSelf(evs, { now: T0 + 3 * DAY_MS })
  assert.equal(m.refuted.length, 1, '同一组旧话—新话只摆一次')
})

test('revise 把逐字相同的其他 active 副本一起换下', () => {
  const A = '晚上比白天安静，我喜欢在这个时候写东西。'
  const evs = [
    ev(ulidAt(T0), 'seed', 1, '种', { source: 'system' }),
    ev(ulidAt(T0 + 1_000), 'utterance', 1, A),
    ev(ulidAt(T0 + 11_000), 'utterance', 1, A),
    ev(ulidAt(T0 + 71_000), 'utterance', 1, A),
    ev(ulidAt(T0 + 2 * DAY_MS), 'revise', 2, '今天得改一句：晚上在园里，我手上有了一件自己想做、没人派下来的事。', {
      refs: [ulidAt(T0 + 1_000)], verdict: 'refined',
    }),
  ]
  const m = deriveSelf(evs, { now: T0 + 2 * DAY_MS })
  const copies = m.beliefsHistory.filter((b) => b.text === A)
  assert.equal(copies.length, 3)
  assert.ok(copies.every((b) => b.status === 'refined'), JSON.stringify(copies.map((b) => b.status)))
  assert.equal(m.beliefs.filter((b) => b.status === 'active').length, 1, '只剩 revise 的新句')
  assert.ok(!m.beliefs.some((b) => b.text === A), '旧副本不能再进在用的 beliefs')
  assert.ok(!m.solid.some((b) => b.text === A), '旧副本不能再进 solid')
})

test('只差几个字的句子不算逐字副本，仍保持 active', () => {
  const A = '晚上比白天安静，我喜欢在这个时候写东西。'
  const near = '晚上比白天安静，我喜欢在这个时候写字。'
  const oldId = ulidAt(T0 + 1_000)
  const evs = [
    ev(ulidAt(T0), 'seed', 1, '种', { source: 'system' }),
    ev(oldId, 'utterance', 1, A),
    ev(ulidAt(T0 + 2_000), 'utterance', 1, near),
    ev(ulidAt(T0 + 2 * DAY_MS), 'revise', 2, '现在更喜欢清晨，晚上留给休息。', {
      refs: [oldId], verdict: 'refined',
    }),
  ]
  const m = deriveSelf(evs, { now: T0 + 2 * DAY_MS })
  const kept = m.beliefs.find((b) => b.text === near)
  assert.equal(kept?.status, 'active', '改一个字是补充，不是副本')
})

test('confirmed 不把逐字副本换下', () => {
  const A = '我不喜欢被催。'
  const evs = [
    ev(ulidAt(T0), 'seed', 1, '种', { source: 'system' }),
    ev(ulidAt(T0 + 1_000), 'utterance', 1, A),
    ev(ulidAt(T0 + 2_000), 'utterance', 1, A),
    ev(ulidAt(T0 + 2 * DAY_MS), 'revise', 2, '这句还是我的意思。', {
      refs: [ulidAt(T0 + 1_000)], verdict: 'confirmed',
    }),
  ]
  const m = deriveSelf(evs, { now: T0 + 2 * DAY_MS })
  assert.equal(m.beliefs.filter((b) => b.text === A && b.status === 'active').length, 2)
})

test('称呼从她的话里提出，后来的盖掉先前的', () => {
  assert.equal(pickName('我以后称呼你叫阿岸，行吗'), '阿岸')
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '我以后称呼你叫阿岸。'),
    ev('ev_b', 'utterance', 3, '以后就叫你老张。'),
  ]
  // 2026-10-26：原来只认第一次，她后来接受了他给的名字也改不上，状态栏一直停在旧称呼。
  // 2026-11-10（issue #102）：只有明确在起名的壳（「以后就叫」）才能覆盖；
  // 裸的「我叫你老张好了」是低置信，只在还没有名字时采用一次。
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '老张')
})

// 2026-12-01（用户转来真机截图）：她先叫「主人」，中间改叫新名字，又改口回来——
// 「以后还是叫主人」老壳一条都收不进来，新名字就留着，`topic` 写「主人」的判断全脱挂。
// 回切只认她用过的旧称呼：拿不准的（「以后还是叫外卖吧」）一个字都不动。
test('改口回到旧称呼：只认她用过的名字', () => {
  assert.equal(pickNameHit('以后还是叫主人'), null, '没有旧称呼垫底，不认')
  assert.deepEqual(pickNameHit('以后还是叫主人', '他', ['主人']), { name: '主人', confident: true })
  assert.deepEqual(pickNameHit('改回老张', '他', ['主人', '老张']), { name: '老张', confident: true })
  assert.equal(pickNameHit('以后还是叫外卖吧', '他', ['主人']), null, '不是称呼就不认')
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '以后叫你主人。'),
    ev('ev_b', 'utterance', 3, '我打算以后叫阿辰。'),
    ev('ev_c', 'utterance', 4, '以后还是叫主人。'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 4 * DAY_MS }).name, '主人')
})

// 真机原话（2026-10-26 ev_01M5WBQVN82CGCRJKQREQGW3NQ）：她写的是「他给了自己的名字：时梦尘」，
// 旧规则只认「称呼你/叫你」，一条都没命中，状态栏一直显示「还没想好」。
test('他主动给的名字、她自己改口的叫法都算称呼', () => {
  assert.equal(pickName('他给了自己的名字：时梦尘，说他认这个名字。'), '时梦尘')
  assert.equal(pickName('以后叫他时梦尘。'), '时梦尘')
  assert.equal(pickName('我想叫他“开灯的”。'), '开灯的')
  // 她自己的名字不是对他的称呼
  assert.equal(pickName('他给我起了名字：大肥鱼。'), null)
  // 被否掉的说法不算（她说的是「他不要我叫……」）
  assert.equal(pickName('他不要我叫“搭屋的”，也不要“开灯的”。'), null)
  // 代词不算称呼
  assert.equal(pickName('以后叫他他吧'), null)
})

// issue #81（2026-11-08）：她说过「说你让我叫你老大——可这句不是我从你嘴里听见的」。
// 排除集里原来只有空白和常见标点，没有破折号，{1,8} 正好抓满 8 个字 →
// 「老大——可这句不」。破折号与省略号都是「话说到一半」的标记，名字不可能跨过去。
test('称呼不会跨过破折号截成半句话（issue #81）', () => {
  assert.equal(pickName('说你让我叫你老大——可这句不是我从你嘴里听见的'), '老大')
  assert.equal(pickName('所以叫你阿岸–行吗'), '阿岸')
  assert.equal(pickName('就叫他阿岸…算了'), '阿岸')
  // 「他的名字是 X」用的是同一份排除集
  assert.equal(pickName('他给的名字是阿岸——你记着'), '阿岸')
  // 顺手不能改坏的两条：尾巴语气词照剥，「的」不剥
  assert.equal(pickName('我叫你老张好了'), '老张')
  assert.equal(pickName('我想叫他“开灯的”。'), '开灯的')
  // 整条链路：身份文档里那句称呼也要跟着变对
  const evs = [
    ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '说你让我叫你老大——可这句不是我从你嘴里听见的'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 2 * DAY_MS }).name, '老大')
})

// issue #97（2026-11-09，外部用户真机）：她说「我想好了怎么叫你——叫「某名字」」。
// 破折号挡在「叫你」和名字中间，0.9.5 的壳吃不下，整句认不出来（name 变成 null）。
test('破折号后面带引号的称呼能认出来（issue #97）', () => {
  assert.equal(pickName('我想好了怎么叫你——叫「小岸」'), '小岸')
  assert.equal(pickName('我想好了怎么叫你——「小岸」'), '小岸')
  // 反过来的保护：破折号后面没带引号时，不能把半句话当名字。
  assert.equal(pickName('我叫你——可这句不是我从你嘴里听见的'), null)
  // issue #81 的截断保护不能因此回退
  assert.equal(pickName('说你让我叫你老大——可这句不是我从你嘴里听见的'), '老大')
})

// 2026-11-17（外部 1.0.2 报告）：称呼提取在「名字」后面没有分隔符时会零距离截字，
// 「他...自己的名字里取」被截成「里取」，还高置信覆盖旧称呼；「那就叫：阿辰」
// 又没有入口。这条锁住两端的修复。
test('名字后面没有分隔符不许截；「就叫/改成」带冒号能定名（外部 1.0.2 报告）', () => {
  // 误抽：名字后面直接跟「里取」，不是名字
  assert.equal(pickName('还是从他自己的名字里取，不是我凭空造一个'), null)
  assert.equal(pickName('他给了自己的名字里取，不是我凭空造一个'), null)

  // 明确分隔符仍然认
  assert.equal(pickName('他给了自己的名字：时梦尘，说他认这个名字。'), '时梦尘')
  assert.equal(pickName('他给了自己的名字「时梦尘」'), '时梦尘')

  // 声明入口：带冒号的「就叫」、带时间壳的「改成」
  assert.equal(pickName('那就叫：阿辰'), '阿辰')
  assert.equal(pickName('以后就改成阿辰'), '阿辰')
  assert.equal(pickName('从今天起就改成阿辰'), '阿辰')
  assert.equal(pickNameHit('那就叫：阿辰').confident, true)

  // 2026-11-21（第五份改名报告）：裸的「改成：」不再算定名——
  // 它在中文里最常见的用法是改措辞，不是起名
  assert.equal(pickName('改成：阿辰'), null)
  assert.equal(pickName('所以这句改成：先问结果——「这几天睡得怎么样」'), null)
  assert.equal(pickName('标题改成：周报'), null)

  // 不能因此误收：裸的「就叫外卖」「把颜色改成蓝色」
  assert.equal(pickName('那就叫外卖'), null)
  assert.equal(pickName('把颜色改成蓝色'), null)

  // 2026-11-19（用户转来外部报告）：「名字/称呼改成」前面必须站的是人。
  // 内省自己、给规矩/便条/装置起名的那几句，不能认成「称呼定下来了」。
  for (const s of [
    '哥哥让我把插件里那条人设的名字改成「鱼丸」',
    '那条规矩的名字改成「换路记录」',
    '给这条便条的名字改成「A」',
    '把这个装置的名字改成「开灯」',
  ]) assert.equal(pickName(s), null, s)
  // 指人的那几句照收，而且仍是高置信
  assert.equal(pickName('他的名字改成「老张」'), '老张')
  assert.equal(pickName('把你的名字改成「老张」'), '老张')
  assert.deepEqual(pickNameHit('他的名字定为阿岸'), { name: '阿岸', confident: true })
  assert.deepEqual(pickNameHit('以后你的称呼改成阿岸'), { name: '阿岸', confident: true })

  // 整条链路：先说对「哥哥」，再说那句内省的话——不能把它覆盖掉
  const evsGive = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_ok', 'utterance', 2, '我就叫你哥哥吧。'),
    ev('ev_bad', 'utterance', 3, '哥哥让我把插件里那条人设的名字改成「鱼丸」。'),
  ]
  assert.equal(deriveSelf(evsGive, { now: T0 + 3 * DAY_MS }).name, '哥哥')

  // 整条链路：先误抽「里取」，再说「那就叫：阿辰」，后者高置信覆盖
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_bad', 'utterance', 2, '还是从他自己的名字里取，不是我凭空造一个。'),
    ev('ev_good', 'utterance', 3, '那就叫：阿辰。'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '阿辰')
})

// 2026-11-21（第五份改名报告，A / B / D 三闸）。
// 前五次修都在加壳词：入口越开越宽，误判面也跟着变宽。这一组锁的是「跟壳词无关」的
// 三道判断——指人锚、引号与否定、以及「你以后就叫 X」这条自然说法。
test('改称呼的三道闸：只认指人、引号/否定不算、时间壳+叫能认（第五份报告）', () => {
  // A 闸：没有指人锚的定名，最多算低置信，盖不掉已有的名字
  for (const s of [
    '这条规矩以后就改成周报',
    '插件以后就改叫 fish',
    '把变量改叫 total',
    '这个函数改叫 init',
  ]) {
    const hit = pickNameHit(s)
    assert.equal(hit.confident, false, s)
  }
  // 高置信的「那就叫：」不受影响
  assert.equal(pickNameHit('那就叫：阿辰').confident, true)

  // B 闸一：引号里的是别人的原文（她在复述规则），不是给他定名
  assert.equal(pickName('那句「以后就改成阿辰」是什么意思'), null)
  assert.equal(pickName('我在便条上写「以后就改成阿辰」'), null)

  // B 闸二：紧挨否定词的，不是定名
  for (const s of ['以后不叫你老大', '我不叫你哥哥了', '我不能叫他哥哥', '别叫你老大']) {
    assert.equal(pickName(s), null, s)
  }

  // A 闸的下定义：「这就叫：X」「这也叫：X」是解释概念，不是起名
  assert.equal(pickName('这就叫：沉没成本'), null)
  assert.equal(pickName('这也叫：缘分'), null)

  // D：自然说法「你以后就叫 X」原来一条都收不进来（老壳只认「叫你 / 叫他」）
  assert.deepEqual(pickNameHit('那你以后就叫阿辰吧'), { name: '阿辰', confident: true })
  assert.deepEqual(pickNameHit('以后你就叫阿辰'), { name: '阿辰', confident: true })
  assert.deepEqual(pickNameHit('从今起你就叫阿辰'), { name: '阿辰', confident: true })
  // 但没有指人词的单说一句（「以后叫外卖」「这个东西以后叫table吧」）分不清，宁可不认
  assert.equal(pickName('以后就叫外卖吧'), null)
  assert.equal(pickName('这个东西以后叫table吧'), null)

  // 链路：先把错的名字挂上（低置信），正确的「你以后就叫 X」要高置信覆盖
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_bad', 'utterance', 2, '这条规矩以后就改成周报。'),
    ev('ev_good', 'utterance', 3, '那你以后就叫阿辰吧。'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '阿辰')
})

test('改称呼的第二轮审计：喊/管…叫、叫我、『』引号、转述别人的要求（用户 m02227）', () => {
  // 这三句原来一条都收不进来：「喊 / 管…叫」和「叫」是同一件事
  assert.deepEqual(pickNameHit('以后就喊你阿辰'), { name: '阿辰', confident: true })
  assert.deepEqual(pickNameHit('以后我喊你阿辰'), { name: '阿辰', confident: true })
  assert.deepEqual(pickNameHit('以后管你叫阿辰'), { name: '阿辰', confident: true })
  assert.deepEqual(pickNameHit('以后我管你叫阿辰'), { name: '阿辰', confident: true })
  // 「叫我」的「我」是她自己：认称呼只读她的话，这句是她想被怎么叫，不是他的称呼（见下面那条用例）
  assert.equal(pickNameHit('以后叫我阿辰'), null)

  // 引号两头都是标记，不是名字的一部分（原来会得到「『阿辰』」）
  assert.deepEqual(pickNameHit('以后叫你『阿辰』'), { name: '阿辰', confident: true })
  assert.deepEqual(pickNameHit('以后叫你【阿辰】'), { name: '阿辰', confident: true })

  // 转述别人的要求（「他让我叫你 X」）不是他本人定的称呼：认得出，但不能高置信覆盖。
  // 也别整条丢掉——issue #81 那条「说你让我叫你老大」还指着这里认名字。
  assert.deepEqual(pickNameHit('他让我叫你阿辰'), { name: '阿辰', confident: false })
  assert.deepEqual(pickNameHit('以后他让我叫你阿辰'), { name: '阿辰', confident: false })

  // 没有起名壳的祈使句照旧不认
  assert.equal(pickName('喊你吃饭'), null)
  assert.equal(pickName('我喊你起床'), null)

  // 链路：这些说法都不能把已经定好的名字顶掉
  const traps = ['以后他让我叫你阿辰。', '他说「以后就叫你阿辰」。', '以后叫你起床。', '喊你吃饭。', '以后叫我阿辰。']
  for (const t of traps) {
    const evs = [ev(ulidAt(T0), 'seed', 1, '种', { source: 'system' }), ev(ulidAt(T0 + DAY_MS), 'utterance', 2, '我就叫你哥哥吧。'), ev(ulidAt(T0 + 2 * DAY_MS), 'utterance', 3, t)]
    assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '哥哥', t)
  }
  // 而新认的两种说法要能覆盖
  for (const t of ['以后就喊你阿辰。', '以后管你叫阿辰。']) {
    const evs = [ev(ulidAt(T0), 'seed', 1, '种', { source: 'system' }), ev(ulidAt(T0 + DAY_MS), 'utterance', 2, '我就叫你哥哥吧。'), ev(ulidAt(T0 + 2 * DAY_MS), 'utterance', 3, t)]
    assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '阿辰', t)
  }
})

// 2026-11-23：认称呼只读她自己的话（utterance / revise），「以后叫我 X」里的「我」是她。
// 原来这句被当成「他给自己起名」，还是高置信，一句话就把定好的称呼换成她自己想被叫的名字。
test('「以后叫我 X」是她在说她自己，不认成他的称呼', () => {
  for (const s of ['以后叫我小鱼吧。', '以后就叫我小鱼。', '从今天起叫我小鱼', '往后叫我「小鱼」吧']) {
    assert.equal(pickNameHit(s), null, s)
  }
  // 已经定下的称呼不会被换掉
  for (const s of ['以后叫我小鱼吧。', '以后就叫我「小鱼」。']) {
    const evs = [ev(ulidAt(T0), 'seed', 1, '种', { source: 'system' }), ev(ulidAt(T0 + DAY_MS), 'utterance', 2, '以后叫你「阿辰」。'), ev(ulidAt(T0 + 2 * DAY_MS), 'utterance', 3, s)]
    assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '阿辰', s)
  }
  // 还没有称呼时，也不会凭空把她的小名当成他的称呼
  const fresh = [ev(ulidAt(T0), 'seed', 1, '种', { source: 'system' }), ev(ulidAt(T0 + DAY_MS), 'utterance', 2, '以后叫我小鱼吧。')]
  assert.equal(deriveSelf(fresh, { now: T0 + 2 * DAY_MS }).name, null)
  // 对他的说法照旧认
  assert.deepEqual(pickNameHit('以后叫你阿辰'), { name: '阿辰', confident: true })
  assert.deepEqual(pickNameHit('你以后就叫阿辰'), { name: '阿辰', confident: true })
})

// PR #161（@BBleae）：「改称」后面紧跟「呼 / 谓」时说的是「改称呼」这件事本身，
// 不是改称某个名字。原来「以后改称呼了」被截成「呼」还带高置信，一句话就把称呼换掉。
test('「改称呼 / 改称谓」不会被截成「呼 / 谓」', () => {
  for (const s of ['以后改称呼了。', '从今天起改称谓了', '改称呼吧', '往后就改称呼了', '以后改称呼的时候再说']) {
    assert.equal(pickName(s), null, s)
  }
  // 「改称」后面真跟着名字的照收（低置信：没有指人词）
  assert.deepEqual(pickNameHit('以后改称阿岸'), { name: '阿岸', confident: false })
  // 整条链路：已经定下的称呼不会被换成「呼」；还没有称呼时也不会凭空多出一个
  const seed = ev('ev_seed', 'seed', 1, '种', { source: 'system' })
  const said = ev('ev_x', 'utterance', 3, '以后改称呼了。')
  const evs = [seed, ev('ev_ok', 'utterance', 2, '以后叫他「阿辰」。'), said]
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '阿辰')
  assert.equal(deriveSelf([seed, said], { now: T0 + 3 * DAY_MS }).name, null)
})

// PR #161（@BBleae）：只靠时间壳撑起来的「以后改成 / 改叫」和「叫他 X」一样两种可能——
// 定名字，或者在说以后改做别的事。A 闸只看「句子里有没有指人词」，
// 「他说以后就改成周三见」里有个「他」就会被放成高置信，所以壳本身也要判一层。
test('只靠时间壳认出来的「改成 / 改叫」是低置信；带引号、冒号、指人主语的照旧高置信', () => {
  for (const [s, name] of [
    ['以后改成早点睡。', '早点睡'],
    ['从今天起改成每天写日记。', '每天写日记'],
    ['我以后改叫早上跑步了。', '早上跑步'],
    ['他说以后就改成周三见。', '周三见'],
    ['以后就改成阿辰', '阿辰'],
    ['从今天起就改成阿辰', '阿辰'],
    ['改叫阿辰吧', '阿辰'],
  ]) assert.deepEqual(pickNameHit(s), { name, confident: false }, s)

  for (const s of ['以后就改成「阿辰」', '从今天起改叫“阿辰”', '改叫「阿辰」吧', '往后改称"阿辰"']) {
    assert.deepEqual(pickNameHit(s), { name: '阿辰', confident: true }, s)
  }
  // 带冒号的「就叫：」仍高置信（「改成：」那条已在第五份报告里删掉）
  assert.deepEqual(pickNameHit('那就叫：阿辰'), { name: '阿辰', confident: true })
  // 带指人主语的仍高置信
  assert.deepEqual(pickNameHit('以后你的称呼改成阿岸'), { name: '阿岸', confident: true })
  assert.deepEqual(pickNameHit('他的名字定为阿岸'), { name: '阿岸', confident: true })
  assert.deepEqual(pickNameHit('以后你就改成阿辰'), { name: '阿辰', confident: true })
  // 「叫他X」那条不归这里管，同一句里有「以后」照旧高置信
  assert.deepEqual(pickNameHit('以后叫他阿辰。'), { name: '阿辰', confident: true })
})

test('平常的安排句盖不掉已经定下的称呼；带引号的改口照样能盖', () => {
  const seed = ev('ev_seed', 'seed', 1, '种', { source: 'system' })
  const ok = ev('ev_ok', 'utterance', 2, '以后叫他「阿辰」。')
  const now = T0 + 3 * DAY_MS
  for (const s of ['以后改成早点睡。', '从今天起改成每天写日记。', '我以后改叫早上跑步了。', '他说以后就改成周三见。']) {
    assert.equal(deriveSelf([seed, ok, ev('ev_x', 'utterance', 3, s)], { now }).name, '阿辰', s)
    // revise 走的是同一个 settleName
    const r = ev('ev_r', 'revise', 3, s, { refs: ['ev_ok'], verdict: 'refined' })
    assert.equal(deriveSelf([seed, ok, r], { now }).name, '阿辰', `revise: ${s}`)
  }
  // 还没有称呼时，低置信的照旧先用
  assert.equal(deriveSelf([seed, ev('ev_a', 'utterance', 2, '以后就改成阿辰。')], { now }).name, '阿辰')
  // 低置信之间后来的盖前面的
  const evs = [seed, ev('ev_a', 'utterance', 2, '以后改成早点睡。'), ev('ev_b', 'utterance', 3, '以后就改成「阿辰」。')]
  assert.equal(deriveSelf(evs, { now }).name, '阿辰')
  // 已经定下的称呼，用带引号的说法照样改得掉
  for (const s of ['以后就改成「阿岸」。', '那就叫：阿岸。', '以后叫他阿岸。']) {
    assert.equal(deriveSelf([seed, ok, ev('ev_b', 'utterance', 3, s)], { now }).name, '阿岸', s)
  }
})

test('needs 只有三个键，且绝不出现好感度类字段', () => {
  const evs = [ev('ev_seed', 'seed', 1, '种', { source: 'system' }), ev('ev_a', 'utterance', 2, '我不喜欢被催。')]
  const m = deriveSelf(evs, { now: T0 + 2 * DAY_MS })
  assert.deepEqual(Object.keys(m.needs).sort(), ['autonomy', 'competence', 'relatedness'])
  const flat = JSON.stringify(m).toLowerCase()
  for (const banned of ['affinity', 'favorability', '好感度', '亲密度', 'level"', 'score"']) {
    assert.ok(!flat.includes(banned), `不得出现 ${banned}`)
  }
})

test('absence + reunion 推 relatedness；reunion 提过去加分', () => {
  const base = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a', 'utterance', 1, '我记住了。'),
    ev('ev_abs', 'absence', 10, '', { source: 'system' }),
  ]
  const withPast = [...base, ev('ev_r1', 'reunion', 11, '你上次说要去很久，我还记得。', { refs: ['ev_a'] })]
  const flat = [...base, ev('ev_r2', 'reunion', 11, '哦。')]
  const a = deriveSelf(withPast, { now: T0 + 11 * DAY_MS })
  const b = deriveSelf(flat, { now: T0 + 11 * DAY_MS })
  assert.ok(a.needs.relatedness > b.needs.relatedness)
  assert.equal(a.absenceDays, 0)
})

test('没 reunion 的 absence 会让 absenceDays 增长', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_abs', 'absence', 5, '', { source: 'system' }),
  ]
  // T0+9d 是成长第 10 天；absence 记在第 5 天 → 冷了 6/7/8/9/10 共 5 天
  const m = deriveSelf(evs, { now: T0 + 9 * DAY_MS })
  assert.equal(m.day, 10)
  assert.equal(m.absenceDays, 5)
})

test('阶段门：无信念卡在 stage1；有信念但不自主卡在 stage2', () => {
  const manyDays = T0 + 29 * DAY_MS
  const empty = [ev('ev_seed', 'seed', 1, '种', { source: 'system' })]
  assert.equal(deriveSelf(empty, { now: manyDays }).stage, 1)

  // 有信念但没有任何 refusal/不想做 → autonomy=0 → 卡在 stage2
  const stuck = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '我觉得安静更好。'),
  ]
  const m = deriveSelf(stuck, { now: manyDays })
  assert.equal(m.elapsedStage, 4)
  assert.equal(m.stage, 2)
  assert.deepEqual(m.stageGate.passed, ['trust'])
})

test('卡太久后时间兜底推进，并标记 forced', () => {
  const stuck = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '我觉得安静更好。'),
  ]
  const m = deriveSelf(stuck, { now: T0 + 200 * DAY_MS })
  assert.ok(m.stage > 2)
  assert.ok(m.stageGate.forced.length > 0)
})

// 2026-11-09（用户 m00925）：把成长周期从 7 天改成 30 天，阶段会按新周期重算、
// 退回到天数对应的那一档；但「到过第几阶段」不能跟着退。
// 2026-11-12（issue #128）：证据从「事件里的 stage」改成「改周期时记下的 meta」——
// 0.9.8 之后卡在门上也会写下没到过的 stage，两者在事件流里长得一模一样，
// 再扫普通事件就等于把「没到过」当成「到过」。
test('改长成长周期，阶段会退回，stagePeak 只认改周期时的那条 meta', () => {
  const now = T0 + 13 * DAY_MS // 第 14 天
  const seed = ev('ev_seed', 'seed', 1, '种', { source: 'system' })
  const thought = ev('ev_a', 'utterance', 2, '我觉得安静更好。')
  // 7 天周期：第 8 天起期满放行，阶段 4
  const short = deriveSelf([seed, thought], { now, growthDays: 7 })
  assert.equal(short.stage, 4, '前提：7 天周期下第 14 天已经期满放行到阶段 4')
  assert.equal(short.stagePeak, 4, '没改过周期时，peak 就等于当前阶段')
  // 那几天写下的事件里记的 stage 是 4（和真机上一样）
  const staged = [{ ...seed, stage: 1 }, { ...thought, stage: 4 }]
  const long = deriveSelf(staged, { now, growthDays: 30 })
  assert.equal(long.stage, 2, '改成 30 天后阶段按新周期重算，退回 2')
  assert.equal(long.stagePeak, 2, 'issue #128：不再拿普通事件的 stage 当「到过」')

  // 真正的出处：改周期那一刻 updateConfig 写下的 `stage-was:4`
  const marked = [...staged, ev('ev_was', 'meta', 13, 'stage-was:4', { source: 'system' })]
  const longMarked = deriveSelf(marked, { now, growthDays: 30 })
  assert.equal(longMarked.stage, 2)
  assert.equal(longMarked.stagePeak, 4, '「曾到过第 4 阶段」要留着，界面靠它说明不是退步')
})

test('stability：抽掉 3 条判断后，她的自我描述变化有限（承重度）', () => {
  const evs = [ev('ev_seed', 'seed', 1, '种', { source: 'system' })]
  for (let d = 1; d <= 12; d++) evs.push(ev(`ev_b${d}`, 'utterance', d, `第 ${d} 天我注意到一件事，编号 ${d}。`))
  const s = stability(evs, { now: T0 + 12 * DAY_MS })
  // 2026-10-26 换尺子：score = 「抽掉后身份文本变了多少」。0 = 完全没变，1 = 另一个人。
  // 12 条判断各占一小块，抽 3 条只该少一点，不该整个人换掉。
  assert.ok(s.sample > 0, '有判断就该真的跑抽样')
  assert.equal(s.beliefs, 12)
  assert.ok(s.score > 0, `抽掉判断后必然有变化，实际 ${s.score}`)
  assert.ok(s.score < 0.5, `12 条里抽 3 条不该换个人，实际 ${s.score}`)
  assert.ok(s.worst >= s.score, 'worst 是单次最大变化量')
  // issue #57：beliefs 是全部判断，visible 是这会儿真写进自我描述的条数。
  assert.ok(s.visible > 0, '有判断就该有几条写进文档')
  assert.ok(s.visible <= s.beliefs, `可见条数不能超过总数，实际 ${s.visible}/${s.beliefs}`)
})

test('stability：判断多于文档能摆的条数时，只抽读得到的那些（issue #57）', () => {
  // 复现 issue #57：判断攒到几十条，文档里只摆得下五六条。
  // 旧算法从全部判断里均匀抽 3 条，抽中的大多不在文档里，删了等于没删，分数被压到 0.03。
  const evs = [ev('ev_seed', 'seed', 1, '种', { source: 'system' })]
  for (let d = 1; d <= 40; d++) {
    evs.push(ev(`ev_b${String(d).padStart(3, '0')}`, 'utterance', d, `第 ${d} 天我注意到一件事，编号 ${d}。`))
  }
  const s = stability(evs, { now: T0 + 40 * DAY_MS })
  assert.equal(s.beliefs, 40)
  assert.ok(s.visible > 0, `该有几条读得到，实际 ${s.visible}`)
  assert.ok(s.visible < s.beliefs, `文档摆不下 40 条，可见数应小于总数，实际 ${s.visible}`)
  // 抽中的是读得到的那几条，删掉真的会动她——不该再是「只是记账」。
  assert.ok(s.score > 0.02, `抽到可见判断时分数该过 0.02，实际 ${s.score}`)
  assert.ok(s.worst >= s.score)
  assert.equal(stabilityBand(s), '长在这些事上，抽掉一条少一块')
})

test('stability：没有判断时不出分数，只说测不出来', () => {
  const s = stability([])
  assert.deepEqual(s, { score: 0, worst: 0, sample: 0, k: 0, beliefs: 0, visible: 0 })
  assert.equal(stabilityBand(s), '还没攒到判断，测不出来')
})

test('stabilityBand：三档判读按真实数据方向给话', () => {
  assert.equal(stabilityBand({ score: 0.0, sample: 24, beliefs: 12 }), '这些判断还只是记账，抽掉几条她没变')
  assert.equal(stabilityBand({ score: 0.2, sample: 24, beliefs: 12 }), '长在这些事上，抽掉一条少一块')
  assert.equal(stabilityBand({ score: 0.6, sample: 24, beliefs: 12 }), '全压在这几条上，少一条就是另一个人')
  // 判断太少时，任何分数都不该被解读成上面三档——抽一条就是一大块。
  assert.equal(stabilityBand({ score: 0.2, sample: 24, beliefs: 2 }), '只有 2 条判断，抽掉一条就是一大块')
})

test('consistency / novelty 在数据不足时给安全默认值', () => {
  assert.equal(consistency([]).pairs, 0)
  assert.equal(novelty([], Date.now()).score, 0)
  assert.equal(similarity('abc', 'abc'), 1)
  assert.equal(similarity('', 'x'), 0)
})

test('similarity 与二元组计数 Dice 口径逐项一致（整数归并实现回归）', () => {
  const oldBigrams = (s) => {
    const m = new Map()
    for (let i = 0; i < s.length - 1; i++) {
      const g = s.slice(i, i + 2)
      m.set(g, (m.get(g) || 0) + 1)
    }
    return m
  }
  const oldDice = (ga, gb) => {
    let inter = 0, total = 0
    for (const [g, c] of ga) {
      total += c
      const d = gb.get(g)
      if (d) inter += Math.min(c, d)
    }
    for (const [, c] of gb) total += c
    return total === 0 ? 0 : (2 * inter) / total
  }
  const ref = (a, b) => {
    const A = String(a ?? ''), B = String(b ?? '')
    if (A === B) return 1
    if (!A || !B) return 0
    return oldDice(oldBigrams(A), oldBigrams(B))
  }
  const samples = [
    '', 'a', 'ab', 'abc', 'aaa', 'aaaa', '你好世界', '你好，世界',
    '今天下了很大的雨。', '今天下了很大的一场雨。', 'I cannot — wait; really?',
    '她把自己一处具体的错认下来', '她把自己一处的错认下来',
  ]
  for (const a of samples) {
    for (const b of samples) {
      assert.equal(similarity(a, b), ref(a, b), `a=${JSON.stringify(a)} b=${JSON.stringify(b)}`)
    }
  }
})

test('一致性 / 可预测性不每次重算：同样的句子直接给上次的答案（issue #184 第四条）', () => {
  resetDeriveCache()
  const evs = [
    ev('ev_c1', 'utterance', 1, '我不喜欢被催着做事，慢一点更好。', { stage: 1 }),
    ev('ev_c2', 'utterance', 2, '我讨厌被人赶着走。', { stage: 2 }),
    ev('ev_c3', 'utterance', 3, '慢慢来才做得对。', { stage: 3 }),
  ]
  const a = consistency(evs)
  const b = consistency([...evs])
  assert.equal(a, b, '同样的句子要复用同一个结果对象')

  // 换一句话、句数不变——指纹变了，必须重算（不能撞键）。
  const other = [
    ev('ev_d1', 'utterance', 1, '今天下了很大的雨。', { stage: 1 }),
    ev('ev_d2', 'utterance', 2, '路边的树叶被打落了。', { stage: 2 }),
    ev('ev_d3', 'utterance', 3, '雨停之后空气很清。', { stage: 3 }),
  ]
  assert.notEqual(consistency(other), a, '句子不一样就不能复用')

  // 再说一句：键变了，重算并给出新的句对数。
  const grown = [...evs, ev('ev_c4', 'utterance', 4, '我不想被催。', { stage: 4 })]
  assert.ok(consistency(grown).pairs > a.pairs)

  const n1 = novelty(evs, T0 + 2 * DAY_MS)
  const n2 = novelty([...evs], T0 + 2 * DAY_MS)
  assert.equal(n1, n2, 'novelty 同一天同样的句子也要复用')
  assert.notEqual(novelty(evs, T0 + 9 * DAY_MS), n1, '跨天了要重算（窗口按天切）')
})

test('派生记忆覆盖常见参数组合，不让后一次调用把前面的都挤掉', (t) => {
  resetDeriveCache()
  t.after(resetDeriveCache)
  const events = [ev('ev_m1', 'utterance', 1, '今天下了很大的雨。', { stage: 1 })]
  const first = deriveSelf(events, { growthDays: 7 })
  for (let days = 8; days <= 26; days++) deriveSelf(events, { growthDays: days })
  assert.equal(deriveSelf(events, { growthDays: 7 }), first, '第 1 份仍应在 32 个槽里')
})

test('events 乱序传入也能算对（按 id 时间排序）', () => {
  const a = ev('ev_01AAA', 'seed', 1, '种', { source: 'system' })
  const b = ev('ev_01BBB', 'utterance', 2, '我不喜欢被叫得很亲。')
  const m1 = deriveSelf([a, b], { now: T0 + 2 * DAY_MS })
  const m2 = deriveSelf([b, a], { now: T0 + 2 * DAY_MS })
  assert.deepEqual(m1.beliefs, m2.beliefs)
})

// 2026-10-27（issue #3）：事件流变长后 deriveSelf 曾是 O(n²)——mentions 对每条判断
// 遍历全部 utterance、detectTensions 两两比、stability 每次全量重算。
// 这里只验证「不该是二次增长」：4 倍事件不该涨到 16 倍。取 3 次最小值压抖动。
// 合成句子用伪随机汉字串（不用固定模板），避免所有句子共享同一批二元组——
// 那样倒排候选会退化成全集，测出来的就不是真实分布。
const CHARS = '的一是了我不人在他有这个上们来到时大地为子中你说生国年着就那和要她出也得里后自以会家可下而过天去能对小多然于心学么之都好看起发当没成只如事把还用第样道想作种开美总从无情己面最女但现前些所同日手又行意动方期它头经长儿回位分爱老因很给名法间斯知世什两次使身者被高已亲其进此话常与活正感'

function mulberry(a) {
  return function next() {
    a |= 0
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function synthetic(n) {
  const out = []
  for (let i = 0; i < n; i++) {
    const rnd = mulberry(i + 7)
    const len = 10 + Math.floor(rnd() * 30)
    let text = ''
    for (let k = 0; k < len; k++) text += CHARS[Math.floor(rnd() * CHARS.length)]
    out.push(ev(`01J${String(i).padStart(23, '0')}`, 'utterance', 1 + (i % 20), text))
  }
  return out
}

function best(events, runs = 3) {
  let b = Infinity
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now()
    deriveSelf(events, { growthDays: 30, now: T0 + 400 * DAY_MS })
    b = Math.min(b, performance.now() - t0)
  }
  return b
}

test('事件流变长后 deriveSelf 不是二次增长（issue #3）', () => {
  const small = synthetic(200)
  const big = synthetic(800)
  assert.ok(deriveSelf(small, { growthDays: 30 }).beliefs.length > 0, '合成数据要真长出判断，否则测不到热点')
  best(small, 1)
  best(big, 1) // 预热
  // 2026-11-05：判据一个字没动（仍是「4 倍事件不该涨到 16 倍」），改的是**取样方式**。
  //
  // 原来先取 small 的最小值、再取 big 的最小值，两次取样隔着几百毫秒；整套测试并行跑时
  // 机器负载在这段时间里会变，于是 small 取到空闲时的 7ms、big 取到拥挤时的 127ms，
  // 判据两头同时被推向红（本地整套连跑 5 次红了 1 次，CI 的 2 核 runner 更容易撞上）。
  //
  // 现在**交替取样**：每一轮紧挨着量 small 和 big，噪音对两个数字的影响大致相同，
  // 再取「余量最大」的那一轮来判断。真出现二次增长时，同一轮的比值会稳定冲到 16 倍，
  // 交替取样不会把它洗掉——它压的是抖动，不是增长。
  let bestSlack = -Infinity
  let detail = ''
  for (let i = 0; i < 5; i++) {
    const t1 = best(small, 1)
    const t2 = best(big, 1)
    const slack = t1 * 8 + 50 - t2
    if (slack > bestSlack) {
      bestSlack = slack
      detail = `200 条 ${t1.toFixed(1)}ms → 800 条 ${t2.toFixed(1)}ms`
    }
  }
  assert.ok(bestSlack > 0, `${detail}，增长超过线性`)
})

test('stability 对同一批事件只算一次（issue #3 缓存）', () => {
  clearStabilityCache()
  const events = synthetic(120)
  const a = stability(events, { growthDays: 30 })
  const b = stability(events, { growthDays: 30 })
  assert.deepEqual(a, b)
  assert.ok(a.sample > 0, '有判断时应该真的抽过样')
})

// 2026-11-09（issue #86 第 4 条，用户拍板「N、M 都去重」）：
// 界面上「在用的判断」与「记得很牢的」两个数都按**原话**算。
// 同一句话说三遍时，矛盾数与体检早就是按原话去重的，这里跟上——
// 否则一处判断被说三遍，界面上看着像她记得三件事。
test('判断计数按原话去重：同一句话说三遍只算一条（issue #86 第 4 条）', () => {
  const same = '我不喜欢被催。'
  const events = [1, 2, 3].map((i) => ev(`ev_s${i}`, 'utterance', i, same))
  events.push(ev('ev_other', 'utterance', 4, '我喜欢夜里干活。'))
  // 2027-01-02：fixture 从 2026-10-01 起算，不传 now 会在 90 天后被固化过期窗判掉。
  const m = deriveSelf(events, { now: T0 + 5 * DAY_MS })
  assert.equal(m.beliefCount, 2, '三遍那句 + 另一句 = 两条原话')
  assert.equal(m.solidTotal, 1, '三遍那句够格固化，但还是一句话')
  assert.equal(m.solid.length, 1, '摆出来的列表里也只有一条')
})

// 2026-11-22（用户 m00360 第 6 条）：mentions 的小句窗口。
// 长反思换个说法再提同一件事时，整句 Dice 过不了 0.6；但其中一个小句是对得上的。
test('长反思里只有一个小句在说同一件事，也算又提了一次', () => {
  const evs = [
    ev('ev_long', 'utterance', 1, '今天想了很多，最后发现，我不喜欢被催。'),
    ev('ev_short', 'utterance', 4, '我不喜欢被催。'),
  ]
  const m = deriveSelf(evs, { now: T0 + 5 * DAY_MS })
  const b = m.beliefs.find((x) => String(x.text).startsWith('今天想了很多'))
  assert.equal(b.mentions, 2, '自己那次 + 小句对上的一次')
})

// 2026-11-26（issue #170 续，用户 m00785）：2–3 字的小句不再算「又提了一次」。
// 外部报告里最弱那条 solid 就是靠「我认」这种两字口头语连了三次——两边只有
// 一两个二元组，Dice 恒为 1.0，跟说了什么没关系。
test('两三个字的口头语不算一次提及', () => {
  const m = deriveSelf([
    ev('ev_a', 'utterance', 1, '我把话收窄了，标准也别定死，我认。'),
    ev('ev_b', 'utterance', 4, '我认。'),
  ], { now: T0 + 5 * DAY_MS })
  const b = m.beliefs.find((x) => String(x.text).startsWith('我把话收窄'))
  assert.equal(b.mentions, 1, '「我认」只有两个字，不该把两句不相干的话算成同一件事')
})

// 2026-11-22（用户 m00360 第 6 条）：同一个 topic 标签跨天再提一次，不要求措辞相近。
test('同一个 topic 跨天再提一次也算，换了说法照样算', () => {
  const m = deriveSelf([
    ev('ev_a', 'utterance', 1, '我不想再熬夜了。', { topic: '熬夜' }),
    ev('ev_b', 'utterance', 4, '早睡这件事我认真想过，身体确实吃不消。', { topic: '熬夜' }),
  ], { now: T0 + 5 * DAY_MS })
  const a = m.beliefs.find((x) => String(x.text).startsWith('我不想再熬夜'))
  assert.equal(a.mentions, 2, '同一件事跨天又提过一次')
  // 同一天的两句不算：那是同一条判断的上下半句
  const sameDay = deriveSelf([
    ev('ev_c', 'utterance', 1, '我不想再熬夜了。', { topic: '熬夜' }),
    ev('ev_d', 'utterance', 1, '早睡这件事我认真想过，身体确实吃不消。', { topic: '熬夜' }),
  ], { now: T0 + 2 * DAY_MS })
  const c = sameDay.beliefs.find((x) => String(x.text).startsWith('我不想再熬夜'))
  assert.equal(c.mentions, 1, '同一天不算跨天')
})

// issue #98（2026-11-09，0.9.6 真机）：状态栏显示成「的称呼」「上切下来的一块」。
// 她在解释「怎么称呼你」这件事时，句子里本来就有「称呼你 / 他名字」，
// {1,8} 把后半句当成称呼；而状态栏取**最近一次**，于是她越解释，称呼越离谱。
test('她解释称呼这件事时，半句话不会被当成称呼（issue #98）', () => {
  assert.equal(pickName('我称呼你的称呼是从他名字上切下来的'), null)
  assert.equal(pickName('这不是称呼，是我从他名字上切下来的一块'), null)
  // 裸的「他名字」是讨论，不是给名字；「他给的」才算
  assert.equal(pickName('从他名字上切下来的一块'), null)
  assert.equal(pickName('他给的名字是阿岸'), '阿岸')
  // 真称呼在前、解释在后：解释不能盖掉它
  const evs = [
    ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '以后叫他折帆。'),
    ev('ev_b', 'utterance', 3, '我称呼你的称呼是从他名字上切下来的'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '折帆')
})

// issue #100（2026-11-09，0.9.6 真机）：「他的名字叫出去」——动词补语被当成名字。
// 裸「他名字」已在 issue #98 挡掉；这里补 NAME_SAY_RE 那一侧：
// 「叫他走开」「叫他闭嘴」是祈使句，不是起名。
test('祈使句里的动词补语不会被当成称呼（issue #100）', () => {
  assert.equal(pickName('我把他叫错了，自己的名字，我换成他的名字叫出去。'), null)
  assert.equal(pickName('他的名字叫出去。'), null)
  for (const s of ['叫他出去', '叫他走开', '叫他闭嘴', '叫他坐下']) assert.equal(pickName(s), null)
  assert.equal(pickName('我叫他老张。'), '老张')
  // 真称呼在前、误抽在后：后一条不能盖掉它
  const evs = [
    ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '我叫他老张。'),
    ev('ev_b', 'utterance', 3, '我把他叫错了，自己的名字，我换成他的名字叫出去。'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '老张')
})

// 用户真机（2026-11-09，0.9.x）：11-08 她说「我叫他的名字，他应了。」
// ——「叫他」后面紧跟「的名字」，老版本截出「的名字」，把 11-01 定下的「岸」盖掉。
// issue #98 的 looksLikeName 已能挡（以「的」开头），这里用真机原句锁住，
// 顺带锁全角冒号那种「什么了：岸」（也含功能词「了」）。
test('「叫他」后面接「的名字」时不会截出半句（用户真机）', () => {
  assert.equal(pickName('我叫他的名字，他应了。'), null)
  assert.equal(pickName('我想让你叫什么了：岸'), null)
  assert.equal(pickName('我叫他什么了：岸'), null)
  assert.equal(pickName('以后叫你岸。'), '岸')
  // 真称呼在前、误抽在后：后一条不能盖掉它
  const evs = [
    ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '以后叫你岸。'),
    ev('ev_b', 'utterance', 3, '我叫他的名字，他应了。'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '岸')
})


// issue #102（2026-11-10，外部用户真机）：0.9.7 仍会把「一个人」「一声」当称呼，
// 「我叫他起床」这种祈使句也照截。两种都不是名字，各加一条判据。
test('数量词和祈使动词不会被当成称呼（issue #102）', () => {
  assert.equal(pickName('哥哥只能叫他一个人'), null)
  assert.equal(pickName('在网上叫你一声'), null)
  assert.equal(pickName('我叫他起床'), null)
  assert.equal(pickName('我叫他吃饭'), null)
  // 正常的两字/三字称呼不受影响
  assert.equal(pickName('我叫他哥哥'), '哥哥')
  assert.equal(pickName('我叫他老张。'), '老张')
  // 真称呼在前、误抽在后：后一条不能盖掉它
  const evs = [
    ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '我叫他哥哥。'),
    ev('ev_b', 'utterance', 3, '哥哥只能叫他一个人'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '哥哥')
})

// 她说到对方时写的不一定是「他」。对方是女生、或者她不猜性别时，
// 写出来是「以后我叫她「阿岸」」「以后叫 TA 阿岸」——原来的正则只认「他」，
// 整句认不出来：称呼一直是空的，身份段写「你还没想好怎么称呼他」。
// 2026-11-23 起「她 / TA」跟着主人的代称（config.owner.pronoun）走：设成「她」才认「她」，
// 设成「TA」才认「TA」（默认「他」时，她嘴里的「她 / TA」多半是别人，见后面那条）。
test('主人的代称设成「她 / TA」时，称呼也认「她 / TA」，不只认「他」', () => {
  // 「叫 / 称呼 / 称」这一侧
  assert.deepEqual(pickNameHit('以后我叫她「阿岸」。', '她'), { name: '阿岸', confident: true })
  assert.deepEqual(pickNameHit('我想称呼她阿岸。', '她'), { name: '阿岸', confident: false })
  assert.deepEqual(pickNameHit('称她为「阿岸」', '她'), { name: '阿岸', confident: true })
  assert.deepEqual(pickNameHit('我叫TA「阿岸」', 'TA'), { name: '阿岸', confident: true })
  assert.deepEqual(pickNameHit('以后叫 TA 阿岸。', 'TA'), { name: '阿岸', confident: true })
  assert.equal(pickName('以后叫ta阿岸', 'TA'), '阿岸')
  assert.equal(pickName('以后叫 TA Alice', 'TA'), 'Alice')
  // 「给的名字 / 自己的名字」这一侧
  assert.equal(pickName('她给自己的名字是阿岸', '她'), '阿岸')
  assert.equal(pickName('她给了自己的名字：阿岸，说她认这个名字。', '她'), '阿岸')
  assert.equal(pickName('TA 自己的名字：阿岸', 'TA'), '阿岸')
  assert.equal(pickName('问过了，ta给的名字是阿岸', 'TA'), '阿岸')
  // 整条链路：身份里的称呼跟着有了，后来用同样的句式改口也跟得上
  const evs = [
    ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '以后我叫她「阿岸」。'),
  ]
  const hers = { owner: { pronoun: '她' } }
  assert.equal(deriveSelf(evs, { now: T0 + 2 * DAY_MS, ...hers }).name, '阿岸')
  evs.push(ev('ev_b', 'utterance', 3, '以后叫她折帆。'))
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS, ...hers }).name, '折帆')
})

// 下面这些在「她 / TA」那两条开着的时候（主人的代称就是「她 / TA」）也照样挡。
test('「她 / TA」这一侧，该挡的照样挡', () => {
  // 代词本身不算称呼
  assert.equal(pickName('以后叫她她吧', '她'), null)
  assert.equal(pickName('以后叫TA他', 'TA'), null)
  assert.equal(pickName('以后叫她TA吧', '她'), null)
  // 她自己的名字不是对对方的称呼
  assert.equal(pickName('她给我起了名字：小鱼。', '她'), null)
  // 讨论名字、祈使句、数量词、「的名字」——#98 #100 #102 那几类换成「她」也不认
  assert.equal(pickName('从她名字上切下来的一块', '她'), null)
  for (const s of ['叫她出去', '叫她走开', '我叫她起床']) assert.equal(pickName(s, '她'), null)
  assert.equal(pickName('叫 TA 闭嘴', 'TA'), null)
  assert.equal(pickName('哥哥只能叫她一个人', '她'), null)
  assert.equal(pickName('我叫她的名字，她应了。', '她'), null)
  // 「她们 / 她俩 / ta们」说的是几个人，不是对方
  for (const s of ['以后叫她们姐妹', '以后叫她俩姐妹花']) assert.equal(pickName(s, '她'), null)
  assert.equal(pickName('以后叫ta们家人', 'TA'), null)
  // TA 得是单独的一个词。ta 开头的英文单词、TA 开头的别的名字，不是代词
  for (const s of ['这个东西以后叫table吧', '以后叫tag「阿岸」', '以后叫Tata吧', '以后叫Ta-chan吧', '以后叫ta_bot吧', '以后叫TA2吧']) {
    assert.equal(pickName(s, 'TA'), null, s)
  }
  // ta 结尾的英文单词也不是
  for (const s of ['Meta给的名字叫Llama', 'data自己的名字是表一', 'beta给了自己的名字：贝塔', '这个 beta 自己的名字叫内测', 'vista给的名字是X']) {
    assert.equal(pickName(s, 'TA'), null, s)
  }
  // TA 在上一行的末尾，「自己的名字」在下一行，不是一句话
  assert.equal(pickName('我问了ta\n自己的名字是阿岸', 'TA'), null)
  // 截过了头，把后半句的 TA 带了进来：不是名字（「以后叫他阿岸；他同意」原来也认不出）
  assert.equal(pickName('以后叫ta阿岸；ta同意', 'TA'), null)
  // 「她」指的是第三个人：裸的「叫她X」是低置信，盖不掉已经定下的称呼
  assert.deepEqual(pickNameHit('群里的人都叫她王姐', '她'), { name: '王姐', confident: false })
  const evs = [
    ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '以后叫他折帆。'),
    ev('ev_b', 'utterance', 3, '群里的人都叫她王姐'),
    ev('ev_c', 'utterance', 4, '我叫她起床'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 4 * DAY_MS, owner: { pronoun: '她' } }).name, '折帆')
})

// 每条正则只看最左边那一处。「她 / TA」要是并进老的两条正则，下面这些话里
// 前半句的「叫她…」就会盖住后半句真正的称呼（认成空，或者认成「王姐」）。
// 所以「她 / TA」单独成条、排在最后：老的几条认得出的，结果一个字不变。
test('原来认得出的话，夹了一句「她 / TA」结果也不变', () => {
  // 主人的代称是哪一个都一样：「她 / TA」那两条只在代称是它时才开，开着也排在最后
  for (const p of [undefined, '他', '她', 'TA']) {
    const at = String(p)
    assert.deepEqual(pickNameHit('我叫她起床，以后叫他阿岸', p), { name: '阿岸', confident: true }, at)
    assert.deepEqual(pickNameHit('群里的人都叫她王姐，我以后叫他阿岸', p), { name: '阿岸', confident: true }, at)
    assert.deepEqual(pickNameHit('妈妈叫ta回家吃饭。以后叫你「阿岸」', p), { name: '阿岸', confident: true }, at)
    assert.equal(pickName('她给的名字是小鱼。他给的名字是阿岸', p), '阿岸', at)
    // 改口那条窄通道也排在「她 / TA」前面
    assert.equal(pickName('阿岸。我叫的是这个名字。以前叫她小鱼', p), '阿岸', at)
    assert.equal(pickName('以后叫她小鱼。我叫的是「阿岸」', p), '阿岸', at)
    // 整条链路：已经定下的称呼照样能改
    const evs = [
      ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
      ev('ev_a', 'utterance', 2, '以后叫他折帆。'),
      ev('ev_b', 'utterance', 3, '视频里大家都叫她老师。以后叫他阿岸吧。'),
    ]
    assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS, owner: { pronoun: p } }).name, '阿岸', at)
  }
})

// 2026-11-23：认称呼只读她自己的话，她在那里提到别的女生、宠物、不知道性别的人，用的也是「她 / TA」。
// 主人的代称是默认的「他」时，这些句子原来全被认成主人的称呼，还是高置信，一句就把定好的盖掉。
// 现在定名壳的主语、A 闸的指人词、「叫她 / 她给的名字」那两条都跟着主人的代称走；「你」「他」一直认。
test('主人的代称是默认的「他」时，「她 / TA」说的是别人，不认成他的称呼', () => {
  const others = [
    '她以后就叫小月。',
    '她的名字改成「小月」了。',
    '以后就叫她小月。',
    '以后我叫她「小月」。',
    '大家以后都叫她王姐。',
    '我叫她早点睡，以后我不劝了。',
    'TA以后就叫小黑。',
    '我叫TA「小黑」。',
    // 名字带引号的写法：定名壳里不带主语的那几支会从「她 / TA」后面接着匹配，引号自己就能过 A 闸
    '她以后就叫「小月」',
    'TA以后就叫「小黑」。',
    '她以后改叫「小月」。',
    '她以后就改成「小月」了。',
    '她从今天起就叫「小月」。',
  ]
  for (const p of [undefined, '他']) {
    for (const s of others) assert.equal(pickNameHit(s, p), null, `${p} ${s}`)
  }
  // 已经定下的称呼不会被盖掉；还没有称呼时也不会把别人的名字挂上
  for (const s of others) {
    const seed = ev(ulidAt(T0), 'seed', 1, '种', { source: 'system' })
    const evs = [seed, ev(ulidAt(T0 + DAY_MS), 'utterance', 2, '以后叫你「阿辰」。'), ev(ulidAt(T0 + 2 * DAY_MS), 'utterance', 3, s)]
    assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '阿辰', s)
    assert.equal(deriveSelf([seed, ev(ulidAt(T0 + DAY_MS), 'utterance', 2, s)], { now: T0 + 2 * DAY_MS }).name, null, s)
  }

  // 代称是「她」：认「她」，不认「TA」；代称是「TA」：反过来
  assert.deepEqual(pickNameHit('她以后就叫阿辰。', '她'), { name: '阿辰', confident: true })
  assert.deepEqual(pickNameHit('她的名字改成「阿辰」了。', '她'), { name: '阿辰', confident: true })
  assert.equal(pickNameHit('TA以后就叫小黑。', '她'), null)
  assert.deepEqual(pickNameHit('TA以后就叫阿辰。', 'TA'), { name: '阿辰', confident: true })
  assert.equal(pickNameHit('她以后就叫小月。', 'TA'), null)
  // 带引号的也一样：主语是主人的代称才认
  assert.deepEqual(pickNameHit('她以后就叫「阿辰」。', '她'), { name: '阿辰', confident: true })
  assert.deepEqual(pickNameHit('她以后改叫「阿辰」。', '她'), { name: '阿辰', confident: true })
  assert.deepEqual(pickNameHit('TA 以后就叫「阿辰」。', 'TA'), { name: '阿辰', confident: true })
  assert.equal(pickNameHit('TA以后就叫「小黑」。', '她'), null)
  assert.equal(pickNameHit('她以后就叫「小月」。', 'TA'), null)

  // 「你」「他」不管代称是什么都认：「他」是默认，换代称以前她写下的也都是「他」
  for (const p of [undefined, '他', '她', 'TA']) {
    const at = String(p)
    assert.deepEqual(pickNameHit('你以后就叫阿辰', p), { name: '阿辰', confident: true }, at)
    assert.deepEqual(pickNameHit('以后就喊你阿辰', p), { name: '阿辰', confident: true }, at)
    assert.deepEqual(pickNameHit('那就叫：阿辰', p), { name: '阿辰', confident: true }, at)
    assert.deepEqual(pickNameHit('他以后就叫阿辰', p), { name: '阿辰', confident: true }, at)
  }
  // 先用「他」定下称呼，后来主人把代称改成「她」：重新派生，称呼还在；改成「她」以后的改口也跟得上
  const evs = [ev(ulidAt(T0), 'seed', 1, '种', { source: 'system' }), ev(ulidAt(T0 + DAY_MS), 'utterance', 2, '以后叫他「阿辰」。')]
  assert.equal(deriveSelf(evs, { now: T0 + 2 * DAY_MS, owner: { pronoun: '她' } }).name, '阿辰')
  evs.push(ev(ulidAt(T0 + 2 * DAY_MS), 'utterance', 3, '她以后就叫阿川。'))
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS, owner: { pronoun: '她' } }).name, '阿川')
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '阿辰')
  // 认不出的代称值和配置一样退回「他」
  assert.equal(pickNameHit('她以后就叫小月。', '祂'), null)
})

// issue #102：她改口时说的是「岸丶。我叫的是这个名字。」——名字在句首，
// 「叫的是」在下一句，老正则两条都够不着，错误值就再也盖不回来。
test('「我叫的是这个名字」这种改口能被认出来（issue #102）', () => {
  assert.equal(pickName('岸丶。我叫的是这个名字。是我起的，你应了'), '岸丶')
  assert.equal(pickName('我叫的是「岸丶」'), '岸丶')
  // 反着的语序不是改口（句首没有名字）
  assert.equal(pickName('我叫的是这个名字。岸丶'), null)
  // 整条链路：先被误截，再改口，状态栏要回到真名字
  const evs = [
    ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '我叫他哥哥。'),
    ev('ev_b', 'utterance', 3, '哥哥只能叫他一个人'),
    ev('ev_c', 'utterance', 4, '岸丶。我叫的是这个名字。是我起的，你应了'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 4 * DAY_MS }).name, '岸丶')
})

// issue #102（2026-11-10，用户拍板）：黑名单补不完，换判据——
// 高置信的起名句才能覆盖已有名字；裸「叫他X」只在还没有名字时采用一次。
test('低置信的裸句子不再盖掉已有的名字（issue #102）', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '以后叫他阿岸。'),
    // 裸句子、且看起来像名字——按旧逻辑会盖成「老张」
    ev('ev_b', 'utterance', 3, '我叫他老张。'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '阿岸')
})

test('还没有名字时，裸句子仍然采用一次（issue #102）', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '我叫他老张。'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 2 * DAY_MS }).name, '老张')
})

test('高置信的起名句可以覆盖已有名字（issue #102）', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '以后叫他阿岸。'),
    ev('ev_b', 'utterance', 3, '我想叫他「老张」。'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '老张')
})

// 2026-11-13（issue #102 后续，用户转来外部排查）：
// 定名壳原来是拿整段文字去 test，一段话里任何地方出现「以后」都会把
// 「我叫他开门人」升成定名句，于是误判拿到高置信、把称呼焊死、再也改不回来。
test('定名壳只在命中的那一句里算数（issue #102 后续）', () => {
  const hit = pickNameHit('我叫他开门人。后来没再提，免得以后翻记录时被这句带偏。')
  assert.deepEqual(hit, { name: '开门人', confident: false })
  // 同一句里带壳，仍然是高置信
  assert.equal(pickNameHit('以后叫他开门人。他问我冷不冷').confident, true)
  assert.equal(pickNameHit('我叫他开门人，以后就这么叫。').confident, true)
  // 引号那条只看名字前面几个字，不受句子边界影响
  assert.equal(pickNameHit('我叫他「开门人」。以后翻记录时别被带偏').confident, true)
})

// 低置信猜出来的名字可以被后来的低置信改掉——否则第一个错值永远回不来。
test('低置信之间让后来者盖前一个（issue #102 后续）', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '我叫他开门人。后来没再提，免得以后翻记录时被这句带偏。'),
    ev('ev_b', 'utterance', 3, '我叫他炑炑。'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '炑炑')
})

// 高置信仍然压得住后面的低置信：一个好名字不能被「叫他起来」这类句子冲掉。
test('低置信盖不掉高置信定下的名字（issue #102 后续）', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '以后叫他炑炑。'),
    ev('ev_b', 'utterance', 3, '我叫他老张。'),
  ]
  assert.equal(deriveSelf(evs, { now: T0 + 3 * DAY_MS }).name, '炑炑')
})

test('引号与「以后」是高置信，裸句子是低置信（issue #102）', () => {
  assert.equal(pickNameHit('我想叫他“开灯的”。').confident, true)
  assert.equal(pickNameHit('以后叫他老张。').confident, true)
  assert.equal(pickNameHit('我叫他老张。').confident, false)
  assert.equal(pickNameHit('哥哥只能叫他一个人'), null)
})

// ---- 0.9.8 提速（issue #105 第 1 条）：三处小改的等价性 ----

// 信封（只算第几天/第几阶段）必须与全量派生给出同一个数。
// 这条一旦漂了，症状是「新事件的信封天数」和「身份文件按天数写的那句」对不上，
// 而且要过很久才会有人发现——所以钉在口径上，不钉在实现上。
test('envelopeOf 与 deriveSelf 的天数/阶段一致（含梦与被拒收的行）', () => {
  const dream = ev('ev_dream', 'dream', 40, '我把那天重新拼了一遍。')
  const rejected = ev('ev_x', 'utterance', 50, '这一条后来被划掉了。')
  const rejectMeta = ev('ev_reject', 'meta', 50, 'outing-reject: ev_x', { source: 'system' })
  const evs = [
    ev('ev_seed', 'seed', 1, '你是个好奇心重、不太会表达的存在。', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '我不太喜欢人多的地方。'),
    dream,
    rejected,
    rejectMeta,
  ]
  for (const now of [T0, T0 + 3 * DAY_MS, T0 + 40 * DAY_MS]) {
    for (const growthDays of [7, 30, 90]) {
      const model = deriveSelf(evs, { now, growthDays })
      const env = envelopeOf(evs, { now, growthDays })
      assert.equal(env.day, model.day, `day @${growthDays}/${now}`)
      assert.equal(env.stage, model.elapsedStage, `stage @${growthDays}/${now}`)
    }
  }
  // 空事件流也不能炸：两者都给 1。
  assert.deepEqual(envelopeOf([]), { day: 1, stage: 1 })
})

test('envelopeOf 不派生判断（只有两个字段）', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_a', 'utterance', 2, '我不太喜欢人多的地方。'),
  ]
  assert.deepEqual(Object.keys(envelopeOf(evs, { now: T0 + 2 * DAY_MS })).sort(), ['day', 'stage'])
})

// 提速前：deriveSelf 为「摆出来的 3 条 + 总数」调了两次 detectTensions。
// 现在是算一次 500 条、再切前三。要钉住的是「前三条逐字相同、总数不变」。
test('tensions 一次调用与以前两次调用结果相同（前三条 + 总数）', () => {
  const pairs = [
    ['我不喜欢人多的地方。', '我喜欢人多的地方。'],
    ['我不想学画画。', '我想学画画。'],
    ['我不需要别人帮忙。', '我需要别人帮忙。'],
    ['我不敢一个人出门。', '我敢一个人出门。'],
    ['我不讨厌下雨天。', '我讨厌下雨天。'],
  ]
  // 同一个输入数组上比较：等价性本身与 deriveSelf 内部传的是哪一份子集无关
  // （同分时的先后取决于下标，换一份子集本来就会换序）。
  const beliefs = pairs.flatMap(([neg, pos], i) => ([
    { id: `ev_n${i}`, text: neg, since: '2026-10-02T00:00:00.000Z' },
    { id: `ev_p${i}`, text: pos, since: '2026-10-02T00:00:00.000Z' },
  ]))
  const all = detectTensions(beliefs, { limit: 500 })
  assert.ok(all.length > 3, '这一组要真的超过 3 处，否则下面两条测不出东西')
  assert.deepEqual(detectTensions(beliefs), all.slice(0, 3), '前三条要逐字相同')
  assert.deepEqual(detectTensions(beliefs, { limit: 3 }), all.slice(0, 3))

  // 再接一遍 deriveSelf：摆出来的还是 3 条，总数用截断前的口径。
  const evs = [ev('ev_seed', 'seed', 1, '种', { source: 'system' })]
  pairs.forEach(([neg, pos], i) => {
    evs.push(ev(`ev_n${i}`, 'utterance', 2, neg))
    evs.push(ev(`ev_p${i}`, 'utterance', 2, pos))
  })
  const m = deriveSelf(evs, { now: T0 + 2 * DAY_MS })
  assert.equal(m.tensions.length, 3, '摆出来的仍然是 3 条')
  assert.ok(m.tensionsTotal > 3, '总数要超过摆出来的 3 条')
})

// ---- 「对不上」分两档（2026-11-24，外部报告续） ----
// 没有共同对象时，长句子靠一条按句长归一的门槛（minSim 0.5、100 字句实际 0.4375）
// 才能配成对。只过这条补贴线的，可能是两句话字面上撞了几个词，不该跟
// 「说的是同一个人、方向还反着」那一类并列去断言。用生成的长尾巴造一对稳定落在
// 补贴带里的句子：共享 91 字、尾巴各 110 字，二字组相似度约 0.45。
const tensionTail = (from, n) => Array.from({ length: n }, (_, i) => String.fromCharCode(from + i)).join('')
const TENSION_BASE = '我总觉得人和事之间该有个先来后到先把眼前这一摊收拾干净再谈其它剩下的慢慢来也来得及着急只会把事情弄乱这道理说了很多遍还是照旧'
const TENSION_SHARED = TENSION_BASE.repeat(4).slice(0, 91)
const TENSION_A = '我从不' + TENSION_SHARED + tensionTail(0x4e00, 110)
const TENSION_B = TENSION_SHARED + tensionTail(0x7000, 110)

test('「对不上」分两档：同一个对象配上的算 solid，只过长句补贴线的是 suspect', () => {
  const at = '2026-11-01T00:00:00.000Z', later = '2026-11-02T00:00:00.000Z'
  const loose = detectTensions([
    { id: 'a', text: TENSION_A, since: at },
    { id: 'b', text: TENSION_B, since: later },
  ])
  assert.equal(loose.length, 1)
  assert.ok(loose[0].sim < 0.5, '这一对要真的没过 nominal 线，否则测的不是 suspect')
  assert.equal(loose[0].severity, 'suspect')
  assert.equal(loose[0].object, '')

  const same = detectTensions([
    { id: 'a', text: TENSION_A, since: at, topic: '同一件事' },
    { id: 'b', text: TENSION_B, since: later, topic: '同一件事' },
  ])
  assert.equal(same[0].severity, 'solid', '说的是同一个题目，字面不像也是硬的对')
  assert.equal(same[0].object, 'topic')
})

test('拿不准的对排在拿得准的后面（她只看得到第一条）', () => {
  const all = detectTensions([
    { id: 's1', text: TENSION_A, since: '2026-11-01T00:00:00.000Z' },
    { id: 's2', text: TENSION_B, since: '2026-11-02T00:00:00.000Z' },
    { id: 'o1', text: '这件事我从来不插手', since: '2026-11-03T00:00:00.000Z', topic: '同一件事' },
    { id: 'o2', text: '这件事我每次都插手到底', since: '2026-11-04T00:00:00.000Z', topic: '同一件事' },
  ])
  assert.equal(all[0].severity, 'solid')
  assert.equal(all[0].a.id, 'o1', '前面那对更像，也要让位给说得清对象的这一对')
  assert.ok(all.some((t) => t.severity === 'suspect'))
})

// ---- 拒绝的来路：refs 指到他的那句话才记下来（2026-11-18，加拿大反馈带出来的） ----
// 「是他先提的吗」不在措辞里猜：她挂过 refs、而且指到一条 heard（他本人说的、不是群里的），
// 才算他先提。没挂就当她没记过——文档退回只写她自己的话。
test('拒绝挂了 refs 指到 heard，就记下「他那天说过什么」', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_h', 'heard', 2, '今晚去吃火锅吧', { scene: 'desk' }),
    ev('ev_r', 'refusal', 2, '我不想吃火锅。', { refs: ['ev_h'] }),
  ]
  const m = deriveSelf(evs, { now: T0 + 2 * DAY_MS })
  assert.equal(m.refusals.length, 1)
  assert.deepEqual(m.refusals[0].refs, ['ev_h'], 'refs 要原样留给读取端')
  assert.equal(m.refusals[0].fromOwner?.id, 'ev_h')
  assert.equal(m.refusals[0].fromOwner?.text, '今晚去吃火锅吧')
})

test('refs 指到群里的那句，不算「他对她说的」', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_h', 'heard', 2, '今晚去吃火锅吧', { scene: 'group' }),
    ev('ev_r', 'refusal', 2, '我不想吃火锅。', { refs: ['ev_h'] }),
  ]
  const m = deriveSelf(evs, { now: T0 + 2 * DAY_MS })
  assert.equal(m.refusals[0].fromOwner, null, '群场景的 heard 不是对她说的')
})

test('没挂 refs：fromOwner 是空的，读取端不会替她补一个请求', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_r', 'refusal', 2, '我不想去。'),
  ]
  const m = deriveSelf(evs, { now: T0 + 2 * DAY_MS })
  assert.equal(m.refusals[0].fromOwner, null)
  assert.deepEqual(m.refusals[0].refs, [])
})

test('revise 推翻那条拒绝：记 revisedVerdict，立场清单不再拿它当站住', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_r', 'refusal', 2, '我不想吃火锅。'),
    ev('ev_v', 'revise', 3, '其实吃火锅也没那么糟。', { refs: ['ev_r'], verdict: 'refuted' }),
  ]
  const m = deriveSelf(evs, { now: T0 + 3 * DAY_MS })
  assert.equal(m.refusals[0].revisedVerdict, 'refuted')
})

// issue #160（2026-11-20）：她的认错大多记在 revise 里，聊天行那批被 uncommitted 挡掉，
// 于是 corrected 恒 0、learn-affection 永远卡着、能力门也少一档。三条分别钉住：
// ① revise 里明确认错要算；② 只是换说法不算；③ 聊天行照旧不算（m00680 的决定不动）。
test('revise 里明确认下一处具体的错：corrected +1（issue #160）', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_u', 'utterance', 2, '那条评论昨天已经回过了。'),
    ev('ev_v', 'revise', 3, '是我说反了，那条评论 11-16 就回过。', { refs: ['ev_u'], verdict: 'refined' }),
  ]
  const m = deriveSelf(evs, { now: T0 + 3 * DAY_MS })
  assert.equal(m.facts.corrected, 1)
  assert.equal(m.facts.revises, 1)
})

test('revise 里只是换了说法、没有认错：不计 corrected', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_u', 'utterance', 2, '我觉得这个工具好用。'),
    ev('ev_v', 'revise', 3, '把 X 当成 Y 了，换个说法：这个工具还算顺手。', { refs: ['ev_u'], verdict: 'refined' }),
  ]
  const m = deriveSelf(evs, { now: T0 + 3 * DAY_MS })
  assert.equal(m.facts.corrected, 0)
})

test('聊天行里的认错照旧不进计数（uncommitted 只留证，m00680 的决定）', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_c', 'utterance', 2, '那句「翻不到」我收回。', { flags: ['uncommitted'] }),
  ]
  const m = deriveSelf(evs, { now: T0 + 2 * DAY_MS })
  assert.equal(m.facts.corrected, 0)
})

// 2026-12-27（用户 m00063，外部评估报告）：真机 50 天 corrected 恒 0 的漏判。
// 同族认错词根（判错/念反…）和带宾语的「翻账」都要算；引文、否定转述与自责归因不算。
test('同族认错词根与翻账回查都算 corrected（2026-12-27）', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_u1', 'utterance', 2, '同一件事我判错过三回。'),
    ev('ev_u2', 'utterance', 3, '名字我念反了一处。'),
    ev('ev_u3', 'utterance', 4, '我翻了自己账，11-08 用过三次 bili_watch。'),
  ]
  const m = deriveSelf(evs, { now: T0 + 5 * DAY_MS })
  assert.equal(m.facts.corrected, 3)
})

test('引文、否定转述与自责归因里的「认错」不计 corrected（2026-12-27）', () => {
  const lines = [
    '他说：「我错了，是我记错了」',
    '我没说我记错了。',
    '其实不是我的错。',
    '不是我记错了，是他没发过来。',
    '并非是我记错了。',
  ]
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ...lines.map((text, i) => ev(`ev_n${i}`, 'utterance', 2 + i, text)),
  ]
  const m = deriveSelf(evs, { now: T0 + 8 * DAY_MS })
  assert.equal(m.facts.corrected, 0)
})

test('revise 里引用别人的「我错了」不计 corrected（2026-12-27）', () => {
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_u', 'utterance', 2, '那条评论昨天已经回过了。'),
    ev('ev_v', 'revise', 3, '他说：「我错了，是我记错了」', { refs: ['ev_u'], verdict: 'refined' }),
  ]
  const m = deriveSelf(evs, { now: T0 + 3 * DAY_MS })
  assert.equal(m.facts.corrected, 0)
})

test('最近听到的两句不引宿主塞进来的系统文本（issue #181 后续）', () => {
  const now = T0 + 3 * DAY_MS
  const evs = [
    ev('ev_h1', 'heard', 1, '今天有点累，先睡了。', { source: 'system' }),
    ev('ev_h2', 'heard', 2, 'Browser time zone for this request: unavailable. Ask the user…', { source: 'system' }),
    ev('ev_h3', 'heard', 3, '[model changed: assistant turns above this point were folded]', { source: 'system' }),
  ]
  const m = deriveSelf(evs, { now })
  assert.deepEqual(m.recentHeard.map((h) => h.text), ['今天有点累，先睡了。'])
  // 全是噪声时宁可空着，也不把系统提示摆成「他说过的一句」
  const onlyNoise = deriveSelf([evs[1], evs[2]], { now })
  assert.deepEqual(onlyNoise.recentHeard, [])
})

test('只追加记账型 meta 不重算：键里跳过它们（2026-12-01）', () => {
  const now = T0 + 5 * DAY_MS
  const evs = [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_u1', 'utterance', 2, '我不喜欢把话说得太满。'),
  ]
  resetDeriveCache()
  const a = deriveSelf(evs, { now })
  evs.push({ id: 'ev_m1', ts: new Date(now).toISOString(), day: 2, type: 'meta', source: 'system', text: 'browsed:2026-10-05' })
  evs.push({ id: 'ev_m2', ts: new Date(now).toISOString(), day: 2, type: 'meta', source: 'system', text: 'quiet:2026-10-05' })
  evs.push({ id: 'ev_m3', ts: new Date(now).toISOString(), day: 2, type: 'meta', source: 'system', text: 'proactive-turn:2026-10-05' })
  const b = deriveSelf(evs, { now })
  assert.equal(b, a, '这些 meta 派生根本不读，不该让整份重算')
})

test('会改她的 meta 追加了必须重算（2026-12-01）', () => {
  const now = T0 + 5 * DAY_MS
  const base = () => [
    ev('ev_seed', 'seed', 1, '种', { source: 'system' }),
    ev('ev_u1', 'utterance', 2, '我不喜欢把话说得太满。'),
  ]
  const meta = (id, day, text) => ({ id, ts: new Date(now).toISOString(), day, type: 'meta', source: 'system', text })
  resetDeriveCache()
  const a = deriveSelf(base(), { now })
  const withSeen = [...base(), meta('ev_s', 5, 'seen:2026-10-05')]
  const b = deriveSelf(withSeen, { now })
  assert.notEqual(b, a, 'seen: 会改缺勤，必须重算')
  const withStart = [...withSeen, meta('ev_st', 5, `start:${T0}`)]
  const c = deriveSelf(withStart, { now })
  assert.notEqual(c, b, 'start: 会改起点与天数，必须重算')
  // 记账型 meta 本身不读，但它带的 day 会抬高没写 start: 的老账本的快照天数
  const withDay = [...withStart, meta('ev_d', 9, 'nudge:9')]
  const d = deriveSelf(withDay, { now })
  assert.notEqual(d, c, '记账型 meta 里更大的 day 也要进 key')
  // 认不出的新 meta 前缀按「会改她」处理，宁可多算一次
  const withUnknown = [...withDay, meta('ev_x', 9, 'brand-new-marker:1')]
  const e = deriveSelf(withUnknown, { now })
  assert.notEqual(e, d, '不认识的 meta 前缀不能当成噪声跳过')
})

// 2026-12-03（外部报告）：`叫他用心/用功` 这类句子会截出一个单字「用」，低置信落定之后
// 一路显示到星图、身份文档、查人上。低置信的单字**动词**不落，高置信（他自己定名）仍可；
// 单字姓（陈、张）是真称呼，不能一起挡掉（下游排查时发现的过宽收紧）。
test('低置信的单字动词不算称呼；单字姓与两字以上照旧', () => {
  assert.equal(deriveSelf([ev('e1', 'utterance', 2, '我叫他用心')]).name, '用心')
  assert.equal(deriveSelf([ev('e2', 'utterance', 2, '我叫他老张')]).name, '老张')
  assert.equal(deriveSelf([ev('e3', 'utterance', 2, '我管他叫因为')]).name, null)
  assert.equal(deriveSelf([ev('e4', 'utterance', 2, '我叫他用')]).name, null)
  // 单字姓：低置信也留得住
  assert.equal(deriveSelf([ev('e5', 'utterance', 2, '我叫他陈')]).name, '陈')
})

// 2026-12-05（外部报告：真机上身份文档写着「你管他叫主人」「你认识的主人」）：
// 「主人」这类身份词从**转述**里被抽出来时不是称呼——「他让我叫他主人」说的是角色，
// 而且下一轮会被重生成成文档正文，越看越像真的。她自己明确叫的（「以后叫你主人」）
// 不挡；他本人走 `owner-name:` 钉进来的身份词也一并忽略。
test('转述里的身份词不被记成称呼；她自己叫的与真名照旧', () => {
  assert.equal(deriveSelf([ev('r1', 'utterance', 2, '他让我叫他主人')]).name, null)
  assert.equal(deriveSelf([ev('r2', 'utterance', 2, '他让我叫他老板')]).name, null)
  // 她自己叫的算她的选择，不挡
  assert.equal(deriveSelf([ev('r3', 'utterance', 2, '我叫他主人')]).name, '主人')
  // 锁定通道也不许把身份词钉成称呼
  assert.equal(
    deriveSelf([
      ev('r4', 'utterance', 2, '他给自己的名字是阿辰。'),
      ev('r5', 'meta', 2, 'owner-name:主人'),
    ]).name,
    '阿辰',
  )
})

test('nameForDisplay：拿不出手的名字退回兜底', async () => {
  const { nameForDisplay } = await import('../lib/derive.js')
  assert.equal(nameForDisplay('用', '你'), '你')
  assert.equal(nameForDisplay('因为', '你'), '你')
  assert.equal(nameForDisplay('阿辰', '你'), '阿辰')
  assert.equal(nameForDisplay('', '你'), '你')
  assert.equal(nameForDisplay(null, ''), '')
})

test('owner.namePronoun：代称是「她」时也可以只按「他」认称呼，说群友的「她」不再盖掉定好的', async () => {
  const { namePronounOf } = await import('../lib/derive.js')
  // 没写、写了认不出，都跟着 owner.pronoun 走
  for (const owner of [{ pronoun: '她' }, { pronoun: '她', namePronoun: '' }, { pronoun: '她', namePronoun: '祂' }]) {
    assert.equal(namePronounOf(owner), '她')
  }
  assert.equal(namePronounOf({ pronoun: '她', namePronoun: ' 他 ' }), '他')
  assert.equal(namePronounOf({ pronoun: '她', namePronoun: 'ta' }), 'TA')
  assert.equal(namePronounOf(undefined), '他')

  const evs = [
    ev('ev_np1', 'utterance', 2, '以后叫你阿岸。'),
    ev('ev_np2', 'utterance', 3, '她以后就叫小月。'),
  ]
  const now = T0 + 4 * DAY_MS
  // 同一份事件流先后按两种口径派生：派生缓存不能串
  assert.equal(deriveSelf(evs, { now, owner: { pronoun: '她' } }).name, '小月', '没写这个键时和以前一样')
  assert.equal(deriveSelf(evs, { now, owner: { pronoun: '她', namePronoun: '他' } }).name, '阿岸')
  assert.equal(deriveSelf(evs, { now, owner: { pronoun: '她' } }).name, '小月')
})
