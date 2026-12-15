import test from 'node:test'
import assert from 'node:assert/strict'

import { INTEREST_GATE_VALUE, interestGateOf, INTEREST_MIN_HITS, hasInterest, interestOf, renderInterest, topicsOf } from '../lib/interest.js'

const DAY = 86_400_000
const NOW = Date.parse('2026-11-05T09:00:00+08:00')
const said = (text, daysAgo = 0) => ({ type: 'utterance', text, ts: NOW - daysAgo * DAY })

test('只认她说的话：主人的、系统的都不算', () => {
  const items = topicsOf([
    { type: 'heard', text: '我在想那只猫到底去过哪里', ts: NOW },
    { type: 'meta', text: '我在想那只猫到底去过哪里', ts: NOW },
  ])
  assert.equal(items.length, 0)
})

test('碎片与整段都不算一个主题', () => {
  const items = topicsOf([said('嗯'), said('我'.repeat(80))])
  assert.equal(items.length, 0)
})

test('同一句反复出现：够两次才算「反复」', () => {
  const once = interestOf([said('我在想那只猫到底去过哪里', 1)], NOW)
  assert.equal(once.length, 0)
  const twice = interestOf([
    said('我在想那只猫到底去过哪里', 3),
    said('我在想那只猫到底去过哪里', 1),
  ], NOW)
  assert.equal(twice.length, 1)
  assert.equal(twice[0].hits, 2)
  assert.equal(INTEREST_MIN_HITS, 2)
})

test('用最近一次的原话当代表，不重复也不丢时间', () => {
  const items = interestOf([
    said('我在想那只猫到底去过哪里', 3),
    said('那只猫到底去过哪里呢', 1),
  ], NOW)
  assert.equal(items.length, 1)
  assert.equal(items[0].text, '那只猫到底去过哪里呢')
})

test('两件事：摆分量更重的那一件', () => {
  const items = interestOf([
    said('我在想那只猫到底去过哪里', 2),
    said('我在想那只猫到底去过哪里', 3),
    said('窗台上那盆花为什么一直不开', 1),
  ], NOW)
  assert.equal(items.length, 1)
  assert.match(items[0].text, /猫/)
})

test('刚提过要打对折：二十四小时内不算新鲜到顶', () => {
  const fresh = interestOf([said('我在想那只猫到底去过哪里', 2), said('我在想那只猫到底去过哪里', 0)], NOW)
  const older = interestOf([said('我在想那只猫到底去过哪里', 5), said('我在想那只猫到底去过哪里', 2)], NOW)
  assert.ok(fresh[0].weight < older[0].weight)
})

test('两周前的老话题：分量随半衰掉下去（但还认得出来）', () => {
  // 注意：最近 24 小时内提过会额外打对折（腻），所以这里用「两天前」当近期样本。
  const recent = interestOf([said('我在想那只猫到底去过哪里', 2), said('我在想那只猫到底去过哪里', 3)], NOW)
  const old = interestOf([said('我在想那只猫到底去过哪里', 25), said('我在想那只猫到底去过哪里', 26)], NOW)
  assert.ok(old[0].weight < recent[0].weight / 2)
})

test('摆到桌上只有一句话，不带分数与次数', () => {
  const items = interestOf([said('我在想那只猫到底去过哪里', 1), said('我在想那只猫到底去过哪里', 2)], NOW)
  const line = renderInterest(items)
  assert.equal(line, '你最近总回到「我在想那只猫到底去过哪里」。')
  assert.doesNotMatch(line, /\d/)
})

test('梦也是兴趣原料：梦能给她好奇心，但正文说「总回到」而不是「总说到」', () => {
  const dream = (text, daysAgo = 1) => ({ type: 'dream', text, ts: NOW - daysAgo * DAY })
  const items = interestOf([
    dream('我梦见自己一直在往深处游', 2),
    dream('我梦见自己一直在往深处游', 1),
  ], NOW)
  assert.equal(items.length, 1)
  const line = renderInterest(items)
  assert.match(line, /总回到/)
  assert.doesNotMatch(line, /总说到/)
})

test('没有兴趣时：空串、hasInterest 为假', () => {
  assert.equal(renderInterest([]), '')
  assert.equal(renderInterest(null), '')
  assert.equal(hasInterest([], NOW), false)
  assert.equal(hasInterest([said('我在想那只猫到底去过哪里', 1), said('我在想那只猫到底去过哪里', 2)], NOW), true)
})

test('没认领的聊天行、想改自己的话都不算「最近总回到」', () => {
  const flagged = (text, daysAgo, flags) => ({ ...said(text, daysAgo), flags })
  const chat = [
    flagged('好的，我这就帮你看一下', 1, ['uncommitted']),
    flagged('好的，我这就帮你看一下', 2, ['uncommitted']),
  ]
  assert.equal(topicsOf(chat).length, 0)
  assert.equal(interestOf(chat, NOW).length, 0)
  assert.equal(hasInterest(chat, NOW), false)
  const selfmod = [
    flagged('我想让他把我改得更外向一点', 1, ['selfmod']),
    flagged('我想让他把我改得更外向一点', 2, ['selfmod']),
  ]
  assert.equal(interestOf(selfmod, NOW).length, 0)
})

test('认领一次 + 聊天复述一次，还是只算一次，凑不够「反复」', () => {
  const events = [
    said('我在想那只猫到底去过哪里', 2),
    { ...said('我在想那只猫到底去过哪里', 1), flags: ['uncommitted'] },
  ]
  assert.equal(interestOf(events, NOW).length, 0)
})

test('selfmod 只挡 utterance：拒绝里反复说到的还算', () => {
  const refused = (daysAgo) => ({ ...said('有人想把我改成别的样子', daysAgo), type: 'refusal', flags: ['selfmod'] })
  assert.equal(interestOf([refused(1), refused(2)], NOW).length, 1)
})

test('聚簇缓存不复用旧权重：句子没变时换 now 仍按新时间重算', () => {
  const events = [said('我在想那只猫到底去过哪里', 3), said('我在想那只猫到底去过哪里', 1)]
  const a = interestOf(events, NOW)
  const later = NOW + 30 * DAY
  const b = interestOf(events.map((e) => ({ ...e })), later)
  assert.equal(a[0].hits, 2)
  assert.equal(b[0].hits, 2)
  const ageDays = (later - events[1].ts) / DAY
  assert.equal(b[0].weight, 2 * Math.pow(2, -ageDays / 14), '时间过去后分量按新的 now 重算')
  assert.ok(b[0].weight < a[0].weight, '半衰后分量应当下降')
})

test('聚簇缓存感知句子变化：新增一句会重新聚簇，调用方改返回值不污染缓存', () => {
  const base = [said('我在想那只猫到底去过哪里', 3), said('我在想那只猫到底去过哪里', 1)]
  const first = interestOf(base, NOW)
  assert.equal(first[0].hits, 2)
  first[0].hits = 99
  assert.equal(interestOf(base, NOW)[0].hits, 2, '返回的对象是每次新造的，改它不该污染缓存')

  const grown = [...base, said('那只猫到底去过哪里呢', 0)]
  assert.equal(interestOf(grown, NOW)[0].hits, 3, '新增句子必须重新聚簇')
})

// 兴趣门（2026-11-17，用户 m04366）：同一件事反复出现、七天没因它起过、
// 劲儿到 0.9 才允许为它单独起一轮。
const gateOn = { proactive: { interestGate: true } }
const threeTimes = () => [
  said('我在想那只猫到底去过哪里', 6),
  said('我在想那只猫到底去过哪里', 3),
  said('我在想那只猫到底去过哪里', 1),
]
const turn = (daysAgo = 0, hoursAgo = 0) => ({ type: 'meta', text: 'interest-turn:x:1', ts: NOW - daysAgo * DAY - hoursAgo * 3600_000 })

test('兴趣门默认关着，劲儿再高也不起', () => {
  const r = interestGateOf({ events: threeTimes(), now: NOW, config: {}, value: 1 })
  assert.equal(r.ok, false)
  assert.match(r.why, /关/)
})

test('劲儿不到 0.9 不为兴趣起一轮', () => {
  const r = interestGateOf({ events: threeTimes(), now: NOW, config: gateOn, value: INTEREST_GATE_VALUE - 0.01 })
  assert.equal(r.ok, false)
})

test('只反复两次还不够，三次才够', () => {
  const two = [said('我在想那只猫到底去过哪里', 6), said('我在想那只猫到底去过哪里', 3)]
  assert.equal(interestGateOf({ events: two, now: NOW, config: gateOn, value: 1 }).ok, false)
  const r = interestGateOf({ events: threeTimes(), now: NOW, config: gateOn, value: 1 })
  assert.equal(r.ok, true)
  assert.ok(r.label.length > 0)
})

test('七天里已经为它起过一轮：不再起', () => {
  const r = interestGateOf({ events: [...threeTimes(), turn(2)], now: NOW, config: gateOn, value: 1 })
  assert.equal(r.ok, false)
})

test('今天已经为兴趣起过一轮：不再起', () => {
  const r = interestGateOf({ events: [...threeTimes(), turn(0, 2)], now: NOW, config: gateOn, value: 1 })
  assert.equal(r.ok, false)
})

test('八天前起过的那一轮不算冷却', () => {
  const r = interestGateOf({ events: [...threeTimes(), turn(8)], now: NOW, config: gateOn, value: 1 })
  assert.equal(r.ok, true)
})
