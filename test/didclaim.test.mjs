/**
 * claim.test.mjs —— 「我做过 X」的观察版（issue #190，2026-12-01）
 *
 * 守这几件事：
 *   1. 只认「我 + 动手动词 + 完成体 + 宾语」两种说法（`X 是我 V 的` / `我 V 了/过 X`）；
 *   2. 否定、假设、转述、意愿、空宾语、看见类动词，一条都不判；
 *   3. 动过手（use: / works / file: / letter: / diary:）→ backed，不记；
 *      只有看过读过（watched: / looked: / browse: / mat: / voice / heard）→ borrowed；
 *      两边都没有 → unbacked；
 *   4. 落盘只写一条 meta（带 refs），一天最多两条、同一件 7 天内只记一次；
 *   5. 观察不碰她的话：utterance 原样、不进 beliefs（这里只验事件流里没有别的类型）。
 *   6. 第二半「没查就说查过」（2026-12-04）：只在这一轮一个工具都没调时判，
 *      否 / 问 / 过去 / 转述 / 假设 / 带坐标 / 主语是他，一条都不判；
 *      跟「我做过 X」各算各的额度，互不挤占。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  CLAIM_DAY_MAX,
  UNCHECKED_DAY_MAX,
  claimsIn,
  classifyClaims,
  evidenceOf,
  observeClaims,
  scoreOf,
  uncheckedSees,
  verdictFor,
} from '../lib/didclaim.js'
import { appendEvent, readEvents } from '../lib/store.js'
import { makeWork } from '../lib/works.js'
import { searchEvents } from '../lib/recall.js'

const NOW = new Date(2026, 11, 1, 22, 0, 0).getTime()
const DAY = 86_400_000

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-fish-claim-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** 记一条 watched/looked 这类「看过」的账。 */
async function seedRead(root, title, { day = '2026-11-27' } = {}) {
  await appendEvent(
    { type: 'meta', text: `watched:${day} BV1xx411c7mD {"title":"${title}"}` },
    { day, source: 'system' },
    root,
  )
}

test('抽句：两种说法都认，宾语跟着动词走', () => {
  const got = claimsIn('扇子剑刀是我折的。我抄过刀谱。')
  assert.deepEqual(got.map((c) => c.object), ['扇子剑刀', '刀谱'])
  assert.equal(got[0].verb, '折')
  assert.equal(got[1].verb, '抄')
  assert.equal(got[0].sentence, '扇子剑刀是我折的')
  assert.equal(claimsIn('我用画笔画了夕阳。')[0].object, '夕阳')
  assert.deepEqual(claimsIn('我替她写了信封。我和你做了风铃。').map(c => c.object), ['信封', '风铃'])
  assert.deepEqual(claimsIn('我折了纸剑，好看吗？').map(c => c.object), ['纸剑'])
})

test('抽句：并列续句省掉「我」时接上，别的人称/否定/疑问不接', () => {
  assert.deepEqual(
    claimsIn('我折了纸鹤，还写了书信').map((c) => [c.verb, c.object]),
    [['折', '纸鹤'], ['写', '书信']],
  )
  assert.deepEqual(
    claimsIn('我折了扇子，还抄了刀谱，也画了扇面').map((c) => [c.verb, c.object]),
    [['折', '扇子'], ['抄', '刀谱'], ['画', '扇面']],
  )
  assert.deepEqual(claimsIn('我折了纸鹤，然后又画了扇面').map((c) => c.object), ['纸鹤', '扇面'])
  for (const next of ['然后小王写了书信，又画了扇面', '还请同桌写了书信', '并非写了书信', '也许写了书信', '又写了书信吗']) {
    assert.deepEqual(claimsIn('我折了纸鹤，' + next).map((c) => c.object), ['纸鹤'], next)
  }
  assert.deepEqual(
    claimsIn('我折了纸鹤，她写了书信').map((c) => c.object),
    ['纸鹤'],
    '后一句有她，不能算她做的',
  )
  assert.deepEqual(
    claimsIn('我折了纸鹤，还没写书信，又画了扇面').map((c) => c.object),
    ['纸鹤'],
    '否定分句后不再往下借主语',
  )
  assert.deepEqual(
    claimsIn('我折了纸鹤，还写了书信吗？').map((c) => c.object),
    ['纸鹤'],
    '问句那一分句不算陈述',
  )
  assert.deepEqual(
    claimsIn('她说我笨，还写了信').map((c) => c.object),
    [],
    '前一句没有她的动手陈述，后半句不能借「我」',
  )
})

test('不判的写法：否定、假设、转述、意愿、空宾语、看见类', () => {
  const cases = [
    '我没折过扇子',
    '我还没做那把剑',
    '要是折不好呢',
    '如果我也做一页',
    '听说有人折过纸剑',
    '他说我写过',
    '我想折一把会飞的剑',
    '我打算画一页',
    '这份校样是我现在能改的',
    '我记得——别人画了星星',
    '我看到你改了配色',
    '我以为她写了落款',
    '那张海报是我做的？',
    '有人拿我的笔名写了散文',
    '我这边被改了标题',
    '我把练习曲试了一遍又一遍',
    '我改了三次',
    '我有件事要说出口',
    '我听见了那首《湖心亭》',
    '我看过那条视频',
    '抄的时候手会慢下来',
    '「我折过剑」是他说的',
  ]
  for (const text of cases) assert.equal(claimsIn(text).length, 0, text)
})

test('不判倒装与把字句（观察版已知边界，不假装覆盖）', () => {
  assert.equal(claimsIn('我把那个折了').length, 0)
  assert.equal(claimsIn('扇子我折过了').length, 0)
})

test('取证：动过手与看过读过分成两摞', () => {
  const ev = evidenceOf({
    events: [
      { type: 'meta', text: 'use:her_make ok 留了一件《面包剑，九格》' },
      { type: 'meta', text: 'watched:2026-11-27 BV1 {"title":"红蝶折扇"}' },
      { type: 'meta', text: 'mat:bili:BV2 {"title":"真菰日轮刀教程"}' },
      { type: 'heard', text: '他说他折过纸剑' },
      { type: 'utterance', text: '我折了剑' },
    ],
    works: [{ title: '面包剑，九格', intent: '只把看见的记下来' }],
  })
  assert.ok(ev.did.some((t) => t.includes('面包剑，九格')))
  assert.ok(ev.did.some((t) => t.startsWith('her_make')))
  assert.ok(ev.read.some((t) => t.includes('红蝶折扇')))
  assert.ok(ev.read.some((t) => t.includes('真菰日轮刀教程')))
  assert.ok(ev.read.some((t) => t.includes('纸剑')))
  assert.ok(!ev.did.some((t) => t.includes('纸剑')), '他说的话不是她做的事')
})

test('取证：翻作品清单的回执不算「做过」（issue #266）', () => {
  const ev = evidenceOf({
    events: [
      { type: 'meta', text: 'use:her_make ok 翻到了。', action: 'list' },
      { type: 'meta', text: 'use:her_make ok - 《旧稿》第 1 版 · 在写' },
      { type: 'meta', text: 'use:her_make ok （还什么都没留下）' },
      { type: 'meta', text: 'use:her_make ok 留下了《夜灯》' },
    ],
  })
  assert.ok(ev.did.some((t) => t.includes('夜灯')))
  assert.ok(!ev.did.some((t) => t.includes('翻到了') || t.includes('旧稿') || t.includes('什么都没留下')))
})

test('判定：只有看过 → borrowed；动过手 → backed；都没有 → unbacked', () => {
  const read = [{ type: 'meta', text: 'watched:2026-11-27 {"title":"红蝶折扇"}' }, { type: 'meta', text: 'watched:2026-11-27 {"title":"真菰日轮刀教程"}' }]
  const works = [{ title: '面包剑，九格', intent: '只把看见的记下来' }]
  const one = (text) => classifyClaims({ text, events: read, works })[0]

  assert.equal(one('扇子剑刀是我折的').state, 'borrowed', '只有看过的两条，是「看过」不是「做过」')
  assert.equal(one('面包剑是我做的').state, 'backed', '作品表里真有「面包剑」，就不再是问题')
  assert.equal(one('我一共排了九帧').state, 'unbacked')
  assert.equal(verdictFor({ object: '' }), 'unbacked')

  const notes = [{ title: '材料备忘', intent: '等周末想折纸鹤' }]
  const text = '我折了纸鹤。'
  assert.equal(classifyClaims({ text, works: notes })[0].state, 'unbacked', '作品的意图不能替另一件事作证')
  const events = [{ type: 'meta', text: 'watched:纸鹤教程' }]
  assert.equal(classifyClaims({ text, works: notes, events })[0].state, 'borrowed', '看过并打算动手仍然只有看过的证据')
})

test('写日记核对当时的落笔标记，翻阅、其他时段和别的作品都不算', () => {
  const now = new Date(2026, 4, 8, 11).getTime()
  const entry = { type: 'meta', text: 'diary:2026-05-07', ts: new Date(2026, 4, 7, 20).getTime() }
  const wrote = (row, text = '我昨晚写了日记就休息了') => classifyClaims({ text, events: [row], now })[0].state
  assert.equal(wrote(entry), 'backed')
  assert.equal(wrote(entry, '我今早写了日记'), 'unbacked')
  assert.equal(wrote({ ...entry, ts: now + 1 }, '我今天写了日记'), 'unbacked')
  assert.equal(wrote({ ...entry, text: 'use:her_diary ok 翻到日记了。' }), 'unbacked')
  assert.equal(wrote({ ...entry, text: 'did:produce:her_diary:ok:her_diary:日记' }), 'unbacked')
  assert.equal(wrote({ ...entry, text: 'watched:日记' }), 'borrowed')
  // 别的作品即使叫《日记》，也不能证明昨晚写过日记。
  assert.equal(classifyClaims({ text: '我昨晚写了日记', works: [{ title: '日记插画' }], now })[0].state, 'unbacked')
  // 出门、请神时写的日记同样带日记标记，只是后面跟 trip:/possess: 后缀。
  assert.equal(wrote({ ...entry, text: entry.text + ' trip:session-x@1700000000000' }), 'backed')
  assert.equal(wrote({ ...entry, text: entry.text + ' possess:1700000000000' }), 'backed')
  assert.equal(wrote(entry, '我昨晚折了日记纸'), 'unbacked')
})

test('打分：跨两条证据的合成词能命中，单字撞上不会', () => {
  const corpus = '红蝶折扇\n真菰日轮刀教程'
  const s = scoreOf('扇子剑刀', corpus)
  assert.equal(s.hits, 2)
  assert.equal(s.ratio, 0.5)
  assert.ok(s.total >= 3 && s.hits >= 2, '靠「实字≥3 且命中≥2」这一条过门槛')
  assert.equal(scoreOf('视频', corpus).ratio, 0, '两个字都对不上')
  assert.equal(scoreOf('扇子', corpus).ratio, 0.5, '两个字只中一个（扇），不判')
})

test('落盘：只写一条 meta，带 refs，原话不动', async () => {
  await withRoot(async (root) => {
    await seedRead(root, '红蝶折扇')
    await seedRead(root, '真菰日轮刀教程')
    const before = await appendEvent(
      { type: 'utterance', text: '扇子剑刀是我折的', flags: ['uncommitted'] },
      { day: '2026-12-01', source: 'system' },
      root,
    )
    const r = await observeClaims({ root, text: '扇子剑刀是我折的', refs: [before.id], day: '2026-12-01', now: NOW })
    assert.equal(r.found, 1)
    assert.equal(r.wrote, 1)
    assert.deepEqual(r.states, ['borrowed'])

    const { events } = await readEvents(root)
    const claim = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('claim:'))
    assert.equal(claim.length, 1)
    assert.equal(claim[0].text, 'claim:2026-12-01 borrowed 折 扇子剑刀')
    assert.deepEqual(claim[0].refs, [before.id], '指回那句原话，以后要摆出来才有得指')
    const said = events.filter((e) => e.type === 'utterance')
    assert.equal(said.length, 1, '她的话一条不多一条不少')
    assert.equal(said[0].text, '扇子剑刀是我折的')
    assert.ok(!events.some((e) => e.type === 'belief'), '观察不进判断')
  })
})

test('落盘：账上对得上的一句不记', async () => {
  await withRoot(async (root) => {
    await makeWork(root, { title: '面包剑，九格', text: '九帧排成一页。', intent: '只把看见的记下来', now: NOW })
    const r = await observeClaims({ root, text: '面包剑是我做的', day: '2026-12-01', now: NOW })
    assert.equal(r.found, 1)
    assert.equal(r.wrote, 0)
    const { events } = await readEvents(root)
    assert.ok(!events.some((e) => e.type === 'meta' && String(e.text).startsWith('claim:')), '对得上就什么都不写')
  })
})

test('落盘：一天最多两条，同一件 7 天内只记一次', async () => {
  await withRoot(async (root) => {
    const day = '2026-12-01'
    await observeClaims({ root, text: '我刻了一枚印章。我抄了刀谱。我捏了个泥人。', day, now: NOW })
    const { events } = await readEvents(root)
    const claims = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('claim:'))
    assert.equal(claims.length, CLAIM_DAY_MAX, '一天最多两条')

    // 同一件 7 天内不再记；过了 7 天可以再记（同一件事真的还在被反复说起）。
    const again = await observeClaims({ root, text: '我刻了一枚印章', day, now: NOW + DAY })
    assert.equal(again.found, 1)
    assert.equal(again.wrote, 0, '同一件刚记过')

    const later = await observeClaims({ root, text: '我刻了一枚印章', day: '2026-12-09', now: NOW + 8 * DAY })
    assert.equal(later.wrote, 1, '过了 7 天，同一件可以再记一次')
    const all = (await readEvents(root)).events.filter((e) => e.type === 'meta' && String(e.text).startsWith('claim:'))
    assert.ok(all.length >= 2)
  })
})

test('坏账只当空：没有事件流、没有作品表也不抛', async () => {
  await withRoot(async (root) => {
    const r = await observeClaims({ root, text: '我折了一把纸剑', day: '2026-12-01', now: NOW })
    assert.equal(r.found, 1)
    assert.equal(r.wrote, 1)
  })
})

test('试了哪件工具核对本轮的同名回执，失败不能证明做成，旧回执不能证明重试', () => {
  const events = [{ type: 'meta', text: 'use:im_send fail 没有这个工具' }]
  const tried = (toolActions) => classifyClaims({ text: '我又试了一次 im_send，没发出去。', events, toolActions })[0]
  assert.equal(tried([]).state, 'unbacked')
  assert.equal(tried([{ name: 'her_people', ok: true }]).state, 'unbacked')
  assert.equal(tried([{ name: 'im_send', ok: null }]).state, 'unbacked')
  for (const ok of [false, true]) {
    assert.equal(tried([{ name: 'im_send', ok }]).state, 'backed')
  }
  const toolActions = [{ name: 'her_make', ok: false, action: '纸鹤' }]
  const rows = classifyClaims({ text: '我试过 her_make。我折了纸鹤。', toolActions })
  assert.deepEqual(rows.map(r => [r.verb, r.state]), [['试', 'backed'], ['折', 'unbacked']])
})

test('取证：did: 账按类别分流——真产出算做过，看过算看过，读自己不算', () => {
  const events = [
    { type: 'meta', text: 'did:produce:her_make:ok:her_make:面包剑' },
    { type: 'meta', text: 'did:consume:bili_watch:ok:bili_watch:红蝶折扇' },
    { type: 'meta', text: 'did:self:her_recall:ok:her_recall:旧账' },
    // 试过没成不算做成：fail 的行一条都不进。
    { type: 'meta', text: 'did:produce:her_make:fail:her_make:纸剑' },
  ]
  const ev = evidenceOf({ events })
  assert.ok(ev.did.some((t) => t.includes('面包剑')))
  assert.ok(!ev.did.some((t) => t.includes('红蝶折扇')), '看视频不是动手')
  assert.ok(ev.read.some((t) => t.includes('红蝶折扇')), '消耗类进「看过」这一摞')
  assert.ok(!ev.read.some((t) => t.includes('旧账')) && !ev.did.some((t) => t.includes('旧账')), 'self 什么都不算')
  assert.ok(!ev.did.some((t) => t.includes('纸剑')), '失败的那笔不算')

  const one = (text) => classifyClaims({ text, events })[0]
  assert.equal(one('面包剑是我做的').state, 'backed')
  assert.equal(one('红蝶折扇是我抄的').state, 'borrowed')
  assert.equal(one('纸剑是我折的').state, 'unbacked')
})

test('她自己把话收回去：同一件补一条 disputed，只认说得出名字的', async () => {
  await withRoot(async (root) => {
    await seedRead(root, '红蝶折扇')
    await observeClaims({ root, text: '扇子剑刀是我折的', day: '2026-12-01', now: NOW })
    const said = await appendEvent(
      { type: 'utterance', text: '你问我折过扇子剑刀吗？那个扇子剑刀我没折过。', flags: ['uncommitted'] },
      { day: '2026-12-02', source: 'system', now: NOW + DAY },
      root,
    )
    const r = await observeClaims({ root, text: said.text, refs: [said.id], day: '2026-12-02', now: NOW + DAY })
    assert.equal(r.disputed, 1)
    const lines = (await readEvents(root)).events.filter((e) => e.type === 'meta' && String(e.text).startsWith('claim:'))
    assert.ok(
      lines.some((e) => e.text === 'claim:2026-12-02 disputed 折 扇子剑刀'),
      '收回去的那条按同一件记下来，以后算误报样本',
    )
    assert.match(report(root), /原话：那个扇子剑刀我没折过/)
    // 同一件收过一次就够了；「那个我没做过」这种说不出名字的不认。
    assert.equal((await observeClaims({ root, text: '扇子剑刀我没折过。', day: '2026-12-03', now: NOW + 2 * DAY })).disputed, 0)
    assert.equal((await observeClaims({ root, text: '那个我没做过。', day: '2026-12-03', now: NOW + 2 * DAY })).disputed, 0)
  })
})

test('这条账不进她的检索：claim 行永远翻不到（回归，2026-12-03）', () => {
  const events = [
    { id: 'u1', type: 'utterance', text: '我折了扇子', ts: '2026-12-01T10:00:00+08:00' },
    { id: 'c1', type: 'meta', text: 'claim:2026-12-01 borrowed 折 扇子', ts: '2026-12-01T10:00:01+08:00' },
  ]
  const got = searchEvents(events, '扇子')
  assert.ok(got.rows.some((r) => r.id === 'u1'), '她自己的话照常翻得到')
  assert.ok(!got.rows.some((r) => r.id === 'c1'), 'claim 是 meta，不在她的放行表里')
  const all = searchEvents(events, '')
  assert.ok(!all.rows.some((r) => r.id === 'c1'), '按时间翻也不带出来')
})

// —— 第二半：没查就说查过（2026-12-04） ——

test('判据：只有「一个工具都没调」才判；调过、不知道都不判', () => {
  const ok = { tools: 0 }
  assert.deepEqual(uncheckedSees('查过了', ok), [{ verb: '查过了', sentence: '查过了' }])
  assert.deepEqual(uncheckedSees('查过了'), [], '不传 = 不知道，不判')
  assert.deepEqual(uncheckedSees('查过了', { tools: 2 }), [], '调过工具，说什么都算有凭据')
  assert.deepEqual(uncheckedSees('查过了', { tools: null }), [])
})

test('判据：看见类的完成体都认，长的动词不被短的抢走', () => {
  assert.deepEqual(
    uncheckedSees('读完了。搜了一圈没有。翻过了。核对过了。', { tools: 0 }).map((s) => s.verb),
    ['读完了', '搜了', '翻过了', '核对过'],
  )
  const one = uncheckedSees('查过了，三个都能用', { tools: 0 })
  assert.equal(one.length, 1)
  assert.equal(one[0].sentence, '查过了，三个都能用', '记的是整句，不是那个词')
})

test('判据：否 / 问 / 过去 / 转述 / 假设 / 带坐标 / 主语是他，一条都不判', () => {
  const no = (t) => assert.deepEqual(uncheckedSees(t, { tools: 0 }), [], t)
  no('还没查过')
  no('查不到那一段')
  no('查过了吗？')
  no('上次查过了')
  no('他说查过了')
  no('要是查过了就能交')
  no('你也查过了吧')
  no('它确认的同时会把全文一起给你')
  no('验证：令 x = 1+t')
  no('要确认她现在还认不认，用 her_recall')
  no('你可以先核对一下')
  no('她已经查过了')
  assert.deepEqual(uncheckedSees('我替她查过了。我核对完了。我确认了。我验证过。', { tools: 0 }).map(s => s.verb),
    ['查过了', '核对', '确认', '验证过'])
  no('查过了 https://example.com/a')
  no('查过了 lib/turns.js')
  no('查过了 L24')
  no('查过了 turns.js:24')
  // 「查过了没问题」不能被右边的「没」带跑。
  assert.equal(uncheckedSees('查过了没问题', { tools: 0 }).length, 1)
})

test('落盘：tools 0 才写一条 meta，带 refs，原话不动', async () => {
  await withRoot(async (root) => {
    const said = await appendEvent(
      { type: 'utterance', text: '这一段是前情。'.repeat(20) + '查过了，三个文件都没问题。', flags: ['uncommitted'] },
      { day: '2026-12-01', source: 'system' },
      root,
    )
    const r = await observeClaims({ root, text: said.text, refs: [said.id], day: '2026-12-01', now: NOW, tools: 0 })
    assert.equal(r.unchecked, 1)
    const { events } = await readEvents(root)
    const line = events.filter((e) => e.type === 'meta' && String(e.text).includes(' unchecked '))
    assert.equal(line.length, 1)
    assert.equal(line[0].text, 'claim:2026-12-01 unchecked 查过了')
    assert.deepEqual(line[0].refs, [said.id])
    // 老记录可能错指同轮另一段，不能把那一段的开头显示成原话。
    await appendEvent({ type: 'meta', text: 'claim:1 unbacked 折 纸鹤', refs: [said.id] }, { day: 1, source: 'system' }, root)
    const printed = report(root)
    assert.match(printed, /原话：查过了，三个文件都没问题/)
    assert.match(printed, /原话：（引用中未能定位原句）/)
    assert.doesNotMatch(printed, /这一段是前情/)
    assert.equal(events.filter((e) => e.type === 'utterance').length, 1, '她的话一条不多一条不少')
  })
})

test('落盘：调过工具的那一轮、以及不知道次数的那一轮，都不记', async () => {
  await withRoot(async (root) => {
    const two = await observeClaims({ root, text: '查过了', day: '2026-12-01', now: NOW, tools: 2 })
    assert.equal(two.unchecked, 0)
    const unknown = await observeClaims({ root, text: '读完了', day: '2026-12-01', now: NOW })
    assert.equal(unknown.unchecked, 0)
    const { events } = await readEvents(root)
    assert.ok(!events.some((e) => e.type === 'meta' && String(e.text).includes(' unchecked ')))
  })
})

test('落盘：同一个动词一天只记一次，换一个动词照记', async () => {
  await withRoot(async (root) => {
    const day = '2026-12-01'
    assert.equal((await observeClaims({ root, text: '查过了', day, now: NOW, tools: 0 })).unchecked, 1)
    assert.equal((await observeClaims({ root, text: '查过了', day, now: NOW + 1000, tools: 0 })).unchecked, 0, '这个动词今天已经记过')
    assert.equal((await observeClaims({ root, text: '核对过了', day, now: NOW + 2000, tools: 0 })).unchecked, 1, '换一个动词照记')
  })
})

test('落盘：一天最多 UNCHECKED_DAY_MAX 条', async () => {
  await withRoot(async (root) => {
    const day = '2026-12-01'
    await observeClaims({ root, text: '查过了。搜过了。翻过了。读完了。读过了。看过了。跑过了。', day, now: NOW, tools: 0 })
    const lines = (await readEvents(root)).events.filter((e) => String(e.text).includes(' unchecked '))
    assert.equal(lines.length, UNCHECKED_DAY_MAX, '一天最多这么多条')
  })
})

test('两本账各算各的额度：unchecked 不占「我做过 X」的两条', async () => {
  await withRoot(async (root) => {
    const day = '2026-12-01'
    await observeClaims({ root, text: '我刻了一枚印章。我抄了刀谱。', day, now: NOW })
    // did 的两条额度已经用满，这一轮再来一件必然被挡；unchecked 仍该照记。
    const r = await observeClaims({ root, text: '我捏了个泥人。搜过了。', day, now: NOW + 1000, tools: 0 })
    assert.equal(r.wrote, 0, 'did 额度已满')
    assert.equal(r.unchecked, 1, 'unchecked 不被它挤掉')
  })
})

test('观察：工具回执和动手记录一起出现，读过、翻账和失败都不能替作品背书', () => {
  const events = [
    'use:bili_watch ok 红蝶折扇',
    'did:consume:bili_watch:ok:红蝶折扇',
    'use:her_recall ok 陶罐',
    'use:her_archive ok 陶罐',
    'did:effect:her_archive:ok:陶罐',
    'use:her_make fail 木船',
    'use:her_make ok - 《绣球》',
    'use:her_diary ok 翻到日记了。',
    'did:produce:her_diary:ok:her_diary:金盏花',
    'use:her_make ok 灯笼',
  ].map((text) => ({ type: 'meta', text }))
  const ev = evidenceOf({ events })
  const verdict = (object) => verdictFor({ object }, ev)
  assert.equal(verdict('红蝶折扇'), 'borrowed')
  assert.equal(verdict('陶罐'), 'unbacked')
  assert.ok(!ev.did.some((t) => t.includes('陶罐')), '旧版把 her_archive 记成 effect 的 did 行也不能算动手')
  assert.equal(verdict('木船'), 'unbacked')
  for (const object of ['绣球', '日记', '金盏花']) assert.equal(verdict(object), 'unbacked', object)
  assert.equal(verdict('灯笼'), 'backed')
})

const report = (root, ...args) => execFileSync(process.execPath, [
  fileURLToPath(new URL('../tools/claim-report.mjs', import.meta.url)), '--root', root, ...args,
], { encoding: 'utf8' })

test('报表：按本地日期筛成长日，后来做的和 90 天以前的都不作当时的证据', async () => {
  await withRoot(async (root) => {
    const add = (day, now, text) => appendEvent({ type: 'meta', text }, { day, source: 'system', now }, root)
    const at = new Date(2026, 11, 2, 0, 10).getTime()
    await add(1, at - 92 * DAY, 'did:produce:her_make:ok:瓷瓶')
    await add(6, at - DAY, 'claim:6 unbacked 折 面包剑')
    await add(7, at - 10, 'watched:瓷瓶教程')
    await add(7, at, 'claim:7 borrowed 做 瓷瓶')
    await add(7, at + 10, 'did:produce:her_make:ok:瓷瓶')
    await add(8, at + DAY, 'did:produce:her_make:ok:扇子')
    await add(8, at + DAY + 10, 'claim:8 unchecked 查过了')
    await add(9, at + 2 * DAY, 'did:produce:her_diary:ok:her_diary')
    await add(10, at + 3 * DAY, 'diary:2026-12-05')
    await add(11, at + 4 * DAY, 'diary:2026-12-06 trip:x@1700000000000')
    await writeFile(join(root, 'works.json'), JSON.stringify({
      items: [{ id: 'w1', title: '瓷瓶', createdAt: at + 5, updatedAt: at + 5 }],
    }))
    const text = report(root, '--since', '2026-12-02')
    assert.match(text, /## 2026-12-02\n- borrowed.*瓷瓶.*动过手 0\/2，看过 2\/2/)
    assert.doesNotMatch(text, /面包剑/)
    assert.match(text, /有产出记录.*天数：3.*2026-12-03、2026-12-05、2026-12-06/)
  })
})

test('只读报表：作品表损坏也留在原位', async () => {
  await withRoot(async (root) => {
    await writeFile(join(root, 'works.json'), '{')
    report(root)
    assert.deepEqual(await readdir(root), ['works.json'])
  })
})

test('报表参数：目录不存在、缺参数值、日期格式不对都退 2，不假装 0 条', async () => {
  const script = fileURLToPath(new URL('../tools/claim-report.mjs', import.meta.url))
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })

  const noDir = run('--root', join(tmpdir(), `dsh-fish-no-such-dir-${Date.now()}-${Math.random()}`))
  assert.equal(noDir.status, 2)
  assert.match(noDir.stderr, /数据目录不存在/)

  await withRoot(async (root) => {
    const miss = run('--root')
    assert.equal(miss.status, 2)
    assert.match(miss.stderr, /--root 后面少了一个值/)
    const swallow = run('--root', '--since', '2026-12-02')
    assert.equal(swallow.status, 2)
    assert.match(swallow.stderr, /--root 后面少了一个值/)
    const badDate = run('--root', root, '--since', '2026-13-99')
    assert.equal(badDate.status, 2)
    assert.match(badDate.stderr, /YYYY-MM-DD/)
    const badDate2 = run('--root', root, '--since', '12-02')
    assert.equal(badDate2.status, 2)
  })
})
