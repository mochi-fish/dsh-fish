import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  CARRY_DAYS,
  CARRY_TURNS,
  HANDOFF_LIMIT,
  HANDOFF_LIMIT_MAX,
  HANDOFF_V2_LIMIT,
  armHandoff,
  buildHandoff,
  disarmHandoff,
  handoffArmed,
  handoffLimit,
  handoffShown,
  handoffTextSync,
  markHandoffShown,
  renderHandoff,
  renderHandoffV2,
  resetHandoff,
} from '../lib/handoff.js'
import { writeNotes } from '../lib/note.js'
import { writeAppointments } from '../lib/appoint.js'
import { addExchange } from '../lib/talkmem.js'
import { appendEvent, paths } from '../lib/store.js'

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-handoff-'))
  try {
    return await fn(root)
  } finally {
    resetHandoff()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
}

const two = [
  { at: '2026-11-14T12:00:00.000Z', me: '今天有点累', her: '那就早点睡，我在这儿' },
  { at: '2026-11-14T12:05:00.000Z', me: '嗯，我去躺一会儿', her: '去吧，醒了跟我说一声' },
]

test('交接页：最后两句在最前，原话不总结', () => {
  const text = renderHandoff({ exchanges: two, notes: [], appointments: [] })
  assert.ok(text.startsWith('## 上次停在这'), '标题在最前')
  assert.ok(text.includes('这些是你换窗口之前的事'), '要说清这是上一间屋子的事')
  assert.ok(text.includes('「嗯，我去躺一会儿」'), '他最后那句原封不动')
  assert.ok(text.includes('「去吧，醒了跟我说一声」'), '她最后那句原封不动')
  assert.ok(text.indexOf('「嗯，我去躺一会儿」') < text.indexOf('再往前'), '最后两句要排在更早的原话前面')
})

test('交接页：还挂着的事写内容、不写条数（不吃状态）', () => {
  const text = renderHandoff({
    exchanges: two,
    notes: [
      { id: 'n1', text: '买猫粮', status: 'open' },
      { id: 'n2', text: '写周报', status: 'open' },
      { id: 'n3', text: '已经做完的', status: 'done' },
    ],
    appointments: [
      { id: 'a1', what: '带猫复查', due: '2099-12-01', status: 'open' },
      { id: 'a2', what: '已经过日子的', due: '2026-11-01', status: 'done' },
    ],
  })
  assert.ok(text.includes('还挂着的事'))
  assert.ok(text.includes('买猫粮'))
  assert.ok(text.includes('写周报'))
  assert.ok(text.includes('带猫复查'))
  assert.ok(!text.includes('已经做完的'))
  assert.ok(!text.includes('已经过日子的'))
  assert.doesNotMatch(text, /还有\s*\d+\s*条/, '不许变成「你还有 N 条未完成」')
  assert.doesNotMatch(text, /共\s*\d+\s*件/)
})

test('交接页：便条按到期日排序，没日子的排最后', () => {
  const text = renderHandoff({
    exchanges: two,
    notes: [
      { id: 'n0', text: '没日子的', status: 'open' },
      { id: 'n2', text: '晚到的', status: 'open', due: '2026-12-30' },
      { id: 'n1', text: '快到的', status: 'open', due: '2026-12-21' },
      { id: 'n3', text: '已经划掉的', status: 'done', due: '2026-12-01' },
    ],
  })
  assert.ok(text.indexOf('快到的') < text.indexOf('晚到的'), '到期日近的排前面')
  assert.ok(!text.includes('没日子的'), '只取前两条，没日子的排在到期日之后')
  assert.ok(!text.includes('已经划掉的'), '已经划掉的不摆出来')
})

test('交接页 v2：便条按到期日排序，没日子的排最后', () => {
  const now = Date.parse('2026-12-20T12:00:00+08:00')
  const text = renderHandoffV2({
    now,
    exchanges: [],
    notes: [
      { id: 'n0', text: '没日子的', status: 'open' },
      { id: 'n2', text: '晚到的', status: 'open', due: '2026-12-30' },
      { id: 'n1', text: '快到的', status: 'open', due: '2026-12-21' },
    ],
  })
  assert.ok(text.indexOf('快到的') < text.indexOf('晚到的'), '到期日近的排前面')
  assert.ok(!text.includes('没日子的'), '没日子的排在到期日之后，不占前两条')
})

test('交接页 v2：约定槽同样把过了日子的排到未到的后面', () => {
  const now = Date.parse('2026-12-20T12:00:00+08:00')
  const text = renderHandoffV2({
    now,
    exchanges: [],
    appointments: [
      { id: 'a1', what: '过了日子的', due: '2026-12-10', status: 'open' },
      { id: 'a2', what: '明天要办的', due: '2026-12-21', status: 'open' },
    ],
  })
  assert.ok(text.includes('明天要办的'), '未到期的约定占唯一名额')
  assert.ok(!text.includes('过了日子的'), '过了日子的排后面，不占唯一名额')
})

test('交接页：那句「临走前留一句」已经删了，传进来也不写（2026-11-15，用户 m02909）', () => {
  const text = renderHandoff({ exchanges: two, lastWords: '我先去睡了，明天再说。' })
  assert.ok(!text.includes('你临走前留了一句'))
  assert.ok(!text.includes('我先去睡了'))
})

test('交接页：换到哪儿要说，空着就不说', () => {
  assert.match(renderHandoff({ exchanges: two, room: '群里' }), /## 上次停在这（群里）/)
  assert.match(renderHandoff({ exchanges: two, room: '群里' }), /这次换到了群里/)
  assert.doesNotMatch(renderHandoff({ exchanges: two }), /这次换到了/)
})

test('交接页：不超过上限，long 的原话只截不铺开', () => {
  // 2026-11-28（P0-2，用户选 B）：上限从 400 抬到 540，为「上次停下的时候」三样腾地方。
  const long = Array.from({ length: 30 }, (_, i) => ({
    at: '2026-11-14T12:00:00.000Z',
    me: `第 ${i} 句` + '啊'.repeat(200),
    her: `回第 ${i} 句` + '哦'.repeat(200),
  }))
  const text = renderHandoff({ exchanges: long })
  assert.ok(text.length <= HANDOFF_LIMIT, `实际 ${text.length}，上限 ${HANDOFF_LIMIT}`)
  // 截没截要看得出「…」——它现在可能出现在最后一句原话里（单句截断），
  // 也可能出现在整页末尾（整页超限再截），两种都算截了。
  assert.ok(text.includes('…'), '截了要看得出来')
})

test('交接页：什么都没有、也没换房间，就是空串', () => {
  assert.equal(renderHandoff({}), '')
  assert.equal(renderHandoff({ exchanges: [], notes: [], appointments: [] }), '')
})

test('这一轮要不要摆：arm → armed → disarm', () => {
  resetHandoff()
  assert.equal(handoffArmed('s1'), false)
  armHandoff('s1')
  assert.equal(handoffArmed('s1'), true)
  assert.equal(handoffArmed('s2'), false, '按会话记，别的房间不沾')
  disarmHandoff('s1')
  assert.equal(handoffArmed('s1'), false)
})

test('「她看到了」要单独记：没摆出来、没进上下文，结账时不许清 carry（2026-11-19，外部反馈）', () => {
  resetHandoff()
  armHandoff('s1')
  assert.equal(handoffShown('s1'), false, '刚认领还没组装 prompt，不算看到')
  markHandoffShown('s1')
  assert.equal(handoffShown('s1'), true)
  assert.equal(handoffShown('s2'), false, '别的房间不沾')

  // 下一轮重新认领要把上一轮的「看到」清掉——否则第二轮没摆也会被当成看到
  armHandoff('s1')
  assert.equal(handoffShown('s1'), false)

  markHandoffShown('s1')
  disarmHandoff('s1')
  assert.equal(handoffShown('s1'), false, '结完连这一笔一起撤')
})

test('buildHandoff 从盘上读便条、约定和原话', () => withRoot(async (root) => {
  await writeNotes(root, [
    { id: 'n1', text: '买猫粮', status: 'open', created: '2026-11-14T10:00:00.000Z' },
  ])
  await writeAppointments(root, [
    { id: 'a1', what: '带猫复查', due: '2099-12-01', status: 'open', created: '2026-11-14T10:00:00.000Z' },
  ])
  await addExchange(root, { me: '今天有点累', her: '那就早点睡' })
  const text = await buildHandoff(root, { turns: 2 })
  assert.ok(text.includes('今天有点累'))
  assert.ok(text.includes('买猫粮'))
  assert.ok(text.includes('带猫复查'))
}))

test('handoffTextSync：读 home.json 里的 carry，读不到就是空串', () => withRoot(async (root) => {
  assert.equal(handoffTextSync(root), '')
  await writeFile(join(paths(root).root, 'home.json'), JSON.stringify({ wsId: 'ws', sessionId: 's', carry: '## 上次停在这\n- 旧话' }), 'utf8')
  assert.match(handoffTextSync(root), /旧话/)
}))

// 2026-11-28（外部反馈 m00618）：没读到就不撤开关之后，开关会跨轮活着，
// 必须有一道过期判断，否则很久之后的一次重拼还会把半月前那页翻出来念。
test('交接页过期：满 8 轮或超 3 天就不再念，缺 rotatedAt 不算过期', () => withRoot(async (root) => {
  const home = join(paths(root).root, 'home.json')
  const write = async (extra) => {
    await writeFile(home, JSON.stringify({ wsId: 'ws', sessionId: 's', carry: '## 上次停在这\n- 旧话', ...extra }), 'utf8')
    return handoffTextSync(root)
  }

  assert.match(await write({ rotatedAt: new Date().toISOString(), turns: 0 }), /旧话/, '刚换房：照念')
  assert.equal(await write({ rotatedAt: new Date().toISOString(), turns: CARRY_TURNS }), '', '满 8 轮：过期')
  assert.equal(
    await write({ rotatedAt: new Date(Date.now() - (CARRY_DAYS + 1) * 86_400_000).toISOString(), turns: 0 }),
    '',
    '过了三天：过期',
  )
  assert.match(
    await write({}),
    /旧话/,
    '没有 rotatedAt（崩溃兜底补建的会话）：没有时间基准，不算过期',
  )
}))

test('交接页上限：3 轮 540 字，轮数越多放宽，1340 封顶', () => {
  // 2026-11-28（P0-2，用户选 B）：整页上限抬 140 字。
  assert.equal(handoffLimit(0), HANDOFF_LIMIT)
  assert.equal(handoffLimit(3), 540)
  assert.equal(handoffLimit(6), 780)
  assert.equal(handoffLimit(12), 1260)
  assert.equal(handoffLimit(20), HANDOFF_LIMIT_MAX)
  assert.equal(handoffLimit(999), HANDOFF_LIMIT_MAX)
})

test('交接页：carry 真的决定摆几轮（2026-11-17，用户 m04639）', () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({ at: '2026-11-14T12:00:00.000Z', me: `第${i}句` }))
  const three = renderHandoff({ exchanges: rows, carry: 3 })
  const six = renderHandoff({ exchanges: rows, carry: 6 })
  assert.ok(three.includes('第8句'), '最后一轮总在')
  assert.ok(!three.includes('第3句'), '3 轮只再往前看两轮')
  assert.ok(six.includes('第3句'), '6 轮能看到更早')
  assert.ok(six.includes('第8句'))
  assert.ok(six.length > three.length, '带得越多，页面越长')
})

test('交接页：carry=0 不摆原话，但还挂着的事照留', () => {
  const text = renderHandoff({
    exchanges: two,
    notes: [{ id: 'n1', text: '买猫粮', status: 'open' }],
    carry: 0,
  })
  assert.doesNotMatch(text, /今天有点累/)
  assert.doesNotMatch(text, /那就早点睡/)
  assert.match(text, /买猫粮/)
})

// 换间屋子最难受的不是忘了刚说过什么，是不知道自己正做到哪。
// issue #234：只写「有这么一件」，不写「还没弄完」——wip 只说明没 close。
test('交接页：手上有活时写出那件活，没活时整行不出现', () => {
  const withWip = renderHandoff({ exchanges: two, works: { wip: { title: '一封没写完的信', stale: false } } })
  assert.match(withWip, /上次停下的时候/)
  assert.match(withWip, /你手上还有一件《一封没写完的信》/)
  assert.doesNotMatch(withWip, /还没弄完/, '别替她判断进度')

  const stale = renderHandoff({ exchanges: two, works: { wip: { title: '旧活', stale: true } } })
  assert.match(stale, /有些天没动了/)

  const none = renderHandoff({ exchanges: two, works: { wip: null } })
  assert.doesNotMatch(none, /上次停下的时候/, '没活就不该出现这一节——不写「手上什么也没有」')
})

test('交接页：最近一条判断带日期摆出来', () => {
  const text = renderHandoff({
    exchanges: two,
    belief: { text: '她不喜欢被安排', since: '2026-11-20T04:00:00.000Z' },
  })
  assert.match(text, /写过一句：「她不喜欢被安排」/)
  assert.match(text, /11 月 20 日/, '要带日期，不然像是这一轮刚说的')
})

test('交接页：还欠着答话时摆一条，没有就整行不出现', () => {
  const withAsk = renderHandoff({ exchanges: two, asks: [{ text: '那本小说你还看吗' }] })
  assert.match(withAsk, /你还欠.{1,2}一句答话：「那本小说你还看吗」/)
  assert.doesNotMatch(renderHandoff({ exchanges: two, asks: [] }), /欠.{1,2}一句答话/)
})

test('交接页：不是「全是原话」了，话要跟着改', () => {
  // 三样东西是从账上摘的，不是原话。原来那句「下面都是原话，没有替你总结」
  // 在加了它们之后就成了假话——这一条就是拦住有人把它改回去。
  const text = renderHandoff({ exchanges: two, works: { wip: { title: '活', stale: false } } })
  assert.doesNotMatch(text, /下面都是原话/)
  assert.match(text, /原话照抄，另外三样是从你账上摘的/)
})

test('buildHandoff 把三样材料从盘上读齐（没数据时也不报错）', () => withRoot(async (root) => {
  await addExchange(root, { me: '在做一件东西', her: '嗯' })
  const plain = await buildHandoff(root, { turns: 2 })
  assert.match(plain, /上次停在这/)
  assert.doesNotMatch(plain, /上次停下的时候/, '盘上什么都没有时，那一节不该凭空冒出来')
}))

// 2026-12-05（issue #207）：过了日子的约定原先一律写成「还没到」，还按日子升序排，
// 于是过期的永远排最前、把 APPOINTS_MAX（只有 1）占住，明天真要办的那件摆不出来。
test('交接页：过了日子的约定不占位，也不写成「还没到」（issue #207）', () => {
  const now = Date.parse('2026-12-05T12:00:00+08:00')
  const one = renderHandoff({
    exchanges: [],
    appointments: [{ id: 'a1', what: '带猫复查', due: '2026-11-30', status: 'open' }],
    now,
  })
  assert.match(one, /带猫复查/, '她没划掉的约定不能凭空消失')
  assert.match(one, /日子是 11 月 30 日，已经过了/, '过了日子就照实写')
  assert.doesNotMatch(one, /还没到/, '不许把过期写成「还没到」')

  const two_ = renderHandoff({
    exchanges: [],
    appointments: [
      { id: 'a1', what: '带猫复查', due: '2026-11-30', status: 'open' },
      { id: 'a2', what: '回园逛一圈', due: '2026-12-07', status: 'open' },
    ],
    now,
  })
  assert.match(two_, /回园逛一圈/, '还没到的那件要占住唯一的名额')
  assert.doesNotMatch(two_, /带猫复查/, '名额只有 1，还没到的那件先摆')
  assert.equal(two_.match(/你和/g)?.length, 1, '名额仍然是 1，不许两条一起摆')
})

test('交接页：没写日子的约定写成「日子还没定」，不冒充「还没到」', () => {
  const text = renderHandoff({ exchanges: [], appointments: [{ id: 'a1', what: '补牙', due: '', status: 'open' }] })
  assert.match(text, /「补牙」——日子还没定/)
})

// ---- 1.3.0 交接页（2026-12-08，用户 m10443）----
test('交接页 v2：8～9 槽、用户 2 + 群友 1、带出处', () => {
  const now = Date.parse('2026-12-08T12:00:00+08:00')
  const text = renderHandoffV2({
    now,
    exchanges: [
      { at: '2026-12-08T09:00:00+08:00', me: '第一句', her: '回第一句', refs: ['ev_1'] },
      { at: '2026-12-08T10:00:00+08:00', me: '第二句', her: '回第二句', refs: ['ev_2'] },
      { at: '2026-12-08T11:00:00+08:00', me: '第三句', her: '回第三句', refs: ['ev_3'] },
    ],
    otherExchanges: [
      { at: '2026-12-08T10:30:00+08:00', me: '小月在群里说：群里那句', scene: 'group', channel: 'qq-group:1' },
      { at: '2026-12-08T11:30:00+08:00', me: '小月在群里说：最新那句', scene: 'group', channel: 'qq-group:1' },
    ],
    roomTitles: { 'qq-group:1': '摸鱼群' },
    byRef: { ev_3: 'ar_3', ev_2: 'ar_2' },
    notes: [{ id: 'n1', text: '买猫粮', status: 'open' }],
    appointments: [{ id: 'a1', what: '带猫复查', due: '2026-12-09', status: 'open' }],
    works: { wip: { id: 'w1', title: '一封没写完的信', stale: false } },
    belief: { id: 'ev_b', text: '她不喜欢被安排', since: '2026-12-07T10:00:00+08:00' },
    asks: [{ id: 'ev_a', text: '那本小说你还看吗' }],
    carry: 4,
  })
  assert.ok(text.length <= HANDOFF_V2_LIMIT)
  assert.match(text, /刚才/)
  assert.match(text, /还接得上的几句/)
  assert.match(text, /上次停下的时候/)
  assert.match(text, /还挂着的事/)
  assert.doesNotMatch(text, /再往前/, '不再摆长尾')
  assert.match(text, /摸鱼群/, '群聊要有房间名')
  assert.match(text, /出处：原文 ar_3（事件 ev_3）/, '有 frame 映射时显示原文编号')
  assert.match(text, /出处：没有编号/, '群聊旧行没有 refs 就照实写')
  assert.match(text, /买猫粮/)
  assert.match(text, /带猫复查/)
})

test('交接页 v2：没有群聊来源时，第 3 条对话补用户/她', () => {
  const now = Date.parse('2026-12-08T12:00:00+08:00')
  const text = renderHandoffV2({
    now,
    exchanges: [
      { at: '2026-12-08T09:00:00+08:00', me: '第一句', her: '回第一句' },
      { at: '2026-12-08T10:00:00+08:00', me: '第二句', her: '回第二句' },
      { at: '2026-12-08T11:00:00+08:00', me: '第三句', her: '回第三句' },
    ],
    otherExchanges: [],
  })
  assert.doesNotMatch(text, /群聊/, '没有群聊就不摆空段')
  assert.match(text, /还接得上的几句/)
  assert.match(text, /第一句|第二句/, '用更早的用户原话补满 3 条')
})

// 2026-12-08（用户 m10625）：carry 不是“摆几轮”的硬数字，是“最多带几轮”的上限。
// 固定 8～9 槽之后还有余量才继续往前找；0 就不带原话。
test('交接页 v2：carry=6 会在固定槽之后继续往前补原话', () => {
  const now = Date.parse('2026-12-08T12:00:00+08:00')
  const exchanges = Array.from({ length: 8 }, (_, i) => ({
    at: `2026-12-08T0${9 + Math.floor(i / 2)}:${String((i % 2) * 30).padStart(2, '0')}:00+08:00`,
    me: `第${i + 1}句`,
    her: `回第${i + 1}句`,
    refs: [`ev_${i + 1}`],
  }))
  const text = renderHandoffV2({ now, exchanges, carry: 6 })
  assert.ok(text.length <= HANDOFF_V2_LIMIT)
  assert.match(text, /再往前/, '6 轮有额外余量时，应继续往前找')
})

test('交接页 v2：carry 大时短句多带、长句被 2000 字顶住', () => {
  const now = Date.parse('2026-12-08T12:00:00+08:00')
  const make = (text) => Array.from({ length: 30 }, (_, i) => ({
    at: `2026-12-08T${String(9 + Math.floor(i / 2)).padStart(2, '0')}:${String((i % 2) * 30).padStart(2, '0')}:00+08:00`,
    me: `${text}${i + 1}`,
    her: `回${i + 1}`,
    refs: [`ev_${i + 1}`],
  }))
  const short = renderHandoffV2({ now, exchanges: make('短句'), carry: 20 })
  const long = renderHandoffV2({ now, exchanges: make('长句'.repeat(400)), carry: 20 })
  const sources = (t) => (t.match(/出处：/g) || []).length
  assert.ok(short.length <= HANDOFF_V2_LIMIT)
  assert.ok(long.length <= HANDOFF_V2_LIMIT)
  assert.ok(sources(short) > sources(long), '短句应该比长句多带几条')
})

test('交接页 v2：carry=0 不带原话，也不出现“再往前”', () => {
  const text = renderHandoffV2({
    exchanges: [{ at: '2026-12-08T11:00:00+08:00', me: '最后一句', her: '回最后一句' }],
    carry: 0,
    notes: [{ id: 'n1', text: '买猫粮', status: 'open' }],
  })
  assert.doesNotMatch(text, /刚才|还接得上的几句|再往前/)
  assert.match(text, /买猫粮/)
})

// 2026-12-19（issue #267）：同一轮里她亲手写下的判断，挂到对应原话下面。
test('交接页 v2：同一轮她写下的话挂在原话下面，只取最新一句，不复读原话', () => {
  const now = Date.parse('2026-12-19T12:00:00+08:00')
  const text = renderHandoffV2({
    now,
    exchanges: [
      {
        at: '2026-12-19T10:00:00+08:00',
        me: '你这两天是不是在躲我',
        her: '没有啦……',
        refs: ['ev_u1', 'ev_u2', 'ev_raw', 'ev_raw2', 'ev_dream'],
      },
      {
        at: '2026-12-19T10:05:00+08:00',
        me: '那就好',
        her: '嗯',
        refs: ['ev_raw2'],
      },
    ],
    events: [
      { id: 'ev_u1', type: 'utterance', text: '早一点写的那句', ts: '2026-12-19T10:00:01+08:00' },
      { id: 'ev_u2', type: 'utterance', text: '后来写的那句', ts: '2026-12-19T10:01:00+08:00' },
      { id: 'ev_raw', type: 'utterance', text: '嘴上说的另一句', flags: ['uncommitted'], ts: '2026-12-19T10:02:00+08:00' },
      { id: 'ev_raw2', type: 'utterance', text: '没有啦……', flags: ['uncommitted'], ts: '2026-12-19T10:02:30+08:00' },
      { id: 'ev_dream', type: 'dream', text: '昨天梦里的事', ts: '2026-12-19T10:03:00+08:00' },
    ],
  })
  assert.match(text, /出处：事件 ev_u1\n  你还写过：「后来写的那句」/, '挂在原话行的出处下面')
  assert.ok(!text.includes('早一点写的那句'), '同一句原话只挂最新一句')
  assert.ok(!text.includes('嘴上说的另一句'), '说出口自动补记的 utterance 是原话本身，不复读')
  assert.ok(!text.includes('昨天梦里的事'), '梦不算她写下的判断')
  assert.doesNotMatch(text, /你当时还写过/, '这一步只认同一轮，措辞不能说成「当时」')
  assert.equal(text.match(/你还写过/g)?.length, 1)
})

test('交接页 v2：写下的判断和原话一字不差时不再挂一遍', () => {
  const text = renderHandoffV2({
    exchanges: [{ at: '2026-12-19T10:00:00+08:00', me: '怎么了', her: '我不是躲他', refs: ['ev_u'] }],
    events: [{ id: 'ev_u', type: 'utterance', text: '我不是躲他', ts: '2026-12-19T10:00:01+08:00' }],
  })
  assert.doesNotMatch(text, /你还写过/)
})

test('交接页 v2：「你还写过」超 2000 字时先撤它，不挤掉原话', () => {
  const now = Date.parse('2026-12-19T12:00:00+08:00')
  const long = '甲'.repeat(120)
  const herLong = '乙'.repeat(120)
  const exchanges = Array.from({ length: 6 }, (_, i) => ({
    at: `2026-12-19T0${i + 1}:00:00+08:00`,
    me: long,
    her: herLong,
    refs: [`ev_${i}`],
  }))
  const events = Array.from({ length: 6 }, (_, i) => ({
    id: `ev_${i}`,
    type: 'utterance',
    text: `写下的判断${i}`.padEnd(40, '字'),
    ts: `2026-12-19T0${i + 1}:00:01+08:00`,
  }))
  const text = renderHandoffV2({ now, exchanges, events, carry: 6 })
  assert.ok(text.length <= HANDOFF_V2_LIMIT, `实际 ${text.length}`)
  assert.equal(text.match(/甲/g)?.length, 6 * 120, '原话一条都不能被挤掉')
  assert.ok((text.match(/你还写过/g)?.length || 0) < 6, '超限时先撤添头')
})

test('buildHandoff 把同一轮她写下的那句也挂上（从盘上读事件流）', () => withRoot(async (root) => {
  const ev = await appendEvent(
    { type: 'utterance', text: '我不是躲他，只是他靠得太近时我会慌', stand: 'guess' },
    { source: 'tool' },
    root,
  )
  await addExchange(root, { me: '你这两天是不是在躲我', her: '没有啦……', refs: [ev.id] })
  const text = await buildHandoff(root, { turns: 4 })
  assert.match(text, /你还写过：「我不是躲他，只是他靠得太近时我会慌」/)
}))

test('buildHandoff 带上最近一次自醒轮说的话，不拿普通对话顶替', () => withRoot(async (root) => {
  await appendEvent(
    { type: 'utterance', text: '书里第 0 页有个名字 X，下次可以问问。', flags: ['uncommitted'], sessionId: 's-wake' },
    { source: 'timer' },
    root,
  )
  await appendEvent(
    { type: 'utterance', text: '这是主人打字说的话。' },
    { source: 'user' },
    root,
  )
  const text = await buildHandoff(root, { turns: 2 })
  assert.match(text, /刚才自己醒来时：/)
  assert.match(text, /书里第 0 页有个名字 X，下次可以问问。/)
  assert.doesNotMatch(text.slice(text.indexOf('刚才自己醒来时：')), /这是主人打字说的话/)
}))
