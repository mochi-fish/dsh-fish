import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { appendFrame, archiveDoctor, archiveExportManifest, archiveLockPath, archivePaths, archiveReadScope, archiveUsage, archiveWriterPath, clearArchive, disposeArchive, ensureArchiveWriter, entityTable, framePath, loadIndex, migrateArchive, noteArchiveSkip, readBatches, readSkips, rebuildIndex, registerArchive, releaseArchiveWriter, relatedChain, renderArchive, roomTitleMap, searchFrames, setBatchStatus } from '../lib/archive.js'
import { repairArchive } from '../lib/archive-repair.js'
import { channelsPath } from '../lib/channels.js'
import { setRetiredSessions } from '../lib/claim.js'
import { mutateJson, readJson, writeAtomic } from '../lib/store.js'
import { withFileLock } from '../lib/tenant.js'

async function tmpRoot(t) {
  const root = fs.mkdtempSync(join(os.tmpdir(), 'fish-archive-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  await mutateJson(join(root, 'config.json'), async () => {
    const body = { archive: { enabled: true, includeGroup: false } }
    await writeAtomic(join(root, 'config.json'), JSON.stringify(body))
    return body
  })
  return root
}

test('档案默认关时不写', async (t) => {
  const root = fs.mkdtempSync(join(os.tmpdir(), 'fish-archive-off-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const frames = await appendFrame(root, { sessionId: 's1', ts: Date.now(), text: '今天下雨。' })
  assert.deepEqual(frames, [])
  assert.equal(fs.existsSync(archivePaths(root).state), false)
})

test('帧和索引记宿主 turn/end 的 seq，和档案自己的 seq 分开', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-08T10:00:00+08:00')
  const [one] = await appendFrame(root, { sessionId: 's1', ts, text: '第一轮。', hostSeq: 1201 })
  assert.equal(one.seq, 1)
  assert.equal(one.originSeq, 1201)
  const [two] = await appendFrame(root, { sessionId: 's1', ts: ts + 1000, text: '第二轮。' })
  assert.equal(two.seq, 2)
  assert.equal('originSeq' in two, false)
  const idx = await rebuildIndex(root)
  assert.equal(idx.entries[0].originSeq, 1201)
  assert.equal(idx.entries[1].originSeq, 0)
})

test('identity=her 找含她回合的帧，owner 仍按帧级身份收', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-08T11:00:00+08:00')
  await appendFrame(root, {
    sessionId: 's1',
    ts,
    scene: 'desk',
    text: '他问她答。',
    turns: [
      { role: 'owner', identity: 'owner', speaker: '他', text: '今天吃什么' },
      { role: 'her', identity: 'her', speaker: '她', text: '随便。' },
    ],
  })
  const her = await searchFrames(root, { query: '随便', identity: 'her' })
  assert.equal(her.rows.length, 1)
  const owner = await searchFrames(root, { query: '今天吃什么', identity: 'owner' })
  assert.equal(owner.rows.length, 1)
})

test('写 frame、建索引、按词翻到', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  const frames = await appendFrame(root, { sessionId: 's1', ts, text: '他说周三去看海。' })
  assert.equal(frames.length, 1)
  assert.match(frames[0].id, /^ar_s1_000001$/)
  assert.equal(fs.existsSync(framePath(root, 's1', ts)), true)
  const idx = await rebuildIndex(root)
  assert.equal(idx.frameCount, 1)
  const found = await searchFrames(root, { query: '看海', now: ts + 86400000 })
  assert.equal(found.rows.length, 1)
  assert.match(found.rows[0].text, /看海/)
  assert.match(renderArchive(found), /对话原文，不是当前判断/)
})

test('默认只摆 3 条，明确想多看时最多 10 条', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  for (let i = 1; i <= 12; i++) {
    await appendFrame(root, { sessionId: 's-limit', ts: ts + i * 1000, text: `海风第${i}次。` })
  }
  const def = await searchFrames(root, { query: '海风', now: ts + 86400000 })
  assert.equal(def.rows.length, 3)
  assert.equal(def.total, 12)
  const ten = await searchFrames(root, { query: '海风', limit: 10, now: ts + 86400000 })
  assert.equal(ten.rows.length, 10)
  assert.equal(ten.limit, 10)
  // 再大也不给：一次倒太多会把最相关的那几条淹掉。
  const capped = await searchFrames(root, { query: '海风', limit: 50, now: ts + 86400000 })
  assert.equal(capped.rows.length, 10)
  assert.match(renderArchive(def), /真想多看时把 limit 给到 10/)
})

test('expand 取同会话前后一轮，不跨会话', async (t) => {
  const root = await tmpRoot(t)
  const base = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-expand', ts: base, text: '前一句。' })
  await appendFrame(root, { sessionId: 's-expand', ts: base + 60000, text: '中间说过看海。' })
  await appendFrame(root, { sessionId: 's-expand', ts: base + 120000, text: '后一句。' })
  await appendFrame(root, { sessionId: 's-other', ts: base + 60000, text: '别的会话也提看海。' })
  const found = await searchFrames(root, { query: '看海', expand: true, now: base + 86400000 })
  const text = renderArchive(found)
  assert.match(text, /前一轮/)
  assert.match(text, /后一轮/)
  assert.match(text, /前一句/)
  assert.match(text, /后一句/)
})

test('同会话连续写 seq 递增，state.frames 累加', async (t) => {
  const root = await tmpRoot(t)
  const base = Date.parse('2026-12-07T12:00:00+08:00')
  const a = await appendFrame(root, { sessionId: 's-seq', ts: base, text: '第一轮。' })
  const b = await appendFrame(root, { sessionId: 's-seq', ts: base + 60000, text: '第二轮。' })
  const c = await appendFrame(root, { sessionId: 's-seq', ts: base + 120000, text: '第三轮。' })
  assert.deepEqual([a[0].seq, b[0].seq, c[0].seq], [1, 2, 3])
  const state = await readJson(archivePaths(root).state, {})
  assert.equal(state.frames, 3)
  assert.equal(state.seq['s-seq'], 3)
})

test('批次状态多次写不会互相覆盖', async (t) => {
  const root = await tmpRoot(t)
  await setBatchStatus(root, 'b1', { status: 'running' })
  await setBatchStatus(root, 'b2', { status: 'done' })
  const batches = await readBatches(root)
  assert.equal(batches.b1.status, 'running')
  assert.equal(batches.b2.status, 'done')
})

test('凭据写入前先抹掉', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T11:00:00+08:00')
  const frames = await appendFrame(root, { sessionId: 's2', ts, text: 'SESSDATA=abc 这是不能留的' })
  assert.equal(frames.length, 1)
  const raw = fs.readFileSync(framePath(root, 's2', ts), 'utf8')
  assert.equal(raw.includes('SESSDATA=abc'), false)
  assert.match(raw, /〔凭据〕/)
})

test('群房默认不记，打开 includeGroup 才记', async (t) => {
  const root = await tmpRoot(t)
  await mutateJson(join(root, 'channels.json'), async () => {
    const body = { list: [{ key: 'qq-group:1', scene: 'group', sessionId: 'g1', title: '群' }] }
    await writeAtomic(join(root, 'channels.json'), JSON.stringify(body))
    return body
  })
  const ts = Date.now()
  assert.deepEqual(await appendFrame(root, { sessionId: 'g1', ts, text: '群里的话' }), [])
  await mutateJson(join(root, 'config.json'), async () => {
    const body = { archive: { enabled: true, includeGroup: true } }
    await writeAtomic(join(root, 'config.json'), JSON.stringify(body))
    return body
  })
  const frames = await appendFrame(root, { sessionId: 'g1', ts, text: '群里的话' })
  assert.equal(frames.length, 1)
})

test('长文切块不丢，且同会话序号递增', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.now()
  const long = '今天'.repeat(10025)
  const frames = await appendFrame(root, { sessionId: 's3', ts, text: long })
  assert.equal(frames.length, 2)
  assert.equal(frames[0].seq, 1)
  assert.equal(frames[1].seq, 2)
  const idx = await rebuildIndex(root)
  assert.equal(idx.frameCount, 2)
})

test('重建索引把 state.frames 拉回真实帧数', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.now()
  await appendFrame(root, { sessionId: 's4', ts, text: '今天风很大。' })
  // 模拟用户手动恢复 archive/ 后 state 丢失/对不上。
  const state = await readJson(archivePaths(root).state, null)
  state.frames = 0
  await writeAtomic(archivePaths(root).state, JSON.stringify(state, null, 2))
  const idx = await rebuildIndex(root)
  assert.equal(idx.frameCount, 1)
  const fixed = await readJson(archivePaths(root).state, null)
  assert.equal(fixed.frames, 1)
})

test('用量统计只读文件，不重建索引', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.now()
  await appendFrame(root, { sessionId: 's5', ts, text: '今天吃了面。' })
  const usage = await archiveUsage(root)
  assert.equal(usage.frames, 1)
  assert.equal(usage.sessions, 1)
  assert.ok(usage.bytes > 0)
})

test('相关判断只在有指针时多一行', async () => {
  const text = renderArchive({
    rows: [{
      day: '2026-12-07',
      id: 'ar_s1_000001',
      text: '他说周三去看海。',
      tools: [],
      related: { id: 'ev_abc', text: '他喜欢海。' },
    }],
    total: 1,
  })
  assert.match(text, /相关判断：ev_abc｜他喜欢海。/)
})

test('群房只读本房，主人按 includeGroup 决定跨不跨群房', async (t) => {
  const root = await tmpRoot(t)
  await mutateJson(join(root, 'home.json'), async () => {
    const body = { sessionId: 'home' }
    await writeAtomic(join(root, 'home.json'), JSON.stringify(body))
    return body
  })
  await mutateJson(join(root, 'channels.json'), async () => {
    const body = { list: [{ key: 'qq-group:1', scene: 'group', sessionId: 'g1' }] }
    await writeAtomic(join(root, 'channels.json'), JSON.stringify(body))
    return body
  })
  const cfg = { archive: { enabled: true, includeGroup: false } }
  const group = await archiveReadScope(root, { sessionId: 'g1' }, cfg)
  assert.equal(group.ok, false)
  assert.match(group.why, /群房/)
  const locked = await archiveReadScope(root, { sessionId: 'home' }, cfg)
  assert.equal(locked.mode, 'owner')
  assert.deepEqual(locked.groupSessions, ['g1'])
  const open = await archiveReadScope(root, { sessionId: 'g1' }, { archive: { enabled: true, includeGroup: true } })
  assert.equal(open.ok, true)
  assert.equal(open.fixed, 'g1')
})

test('换下来的旧书房还是书房：那边说的记成他说的，她在那边也翻得到别的房', async (t) => {
  const root = await tmpRoot(t)
  await writeAtomic(join(root, 'home.json'), JSON.stringify({
    sessionId: 'session-now', rotatedFrom: 'session-last', pressureRoomIds: ['session-older', 'session-last', 'session-now', 'session-g2', 'session-gone'],
  }))
  await writeAtomic(join(root, 'channels.json'), JSON.stringify({ list: [{ key: 'qq-group:2', scene: 'group', sessionId: 'g2' }] }))
  setRetiredSessions(['session-gone'])
  t.after(() => setRetiredSessions([]))
  const cfg = { archive: { enabled: true, includeGroup: true } }
  await writeAtomic(join(root, 'config.json'), JSON.stringify(cfg))
  for (const [sid, scene, mode] of [
    ['session-last', 'desk/owner', 'owner'],
    ['older', 'desk/owner', 'owner'],
    ['session-g2', 'group/other', 'group'], // 登记成群房的，不因为以前当过书房就放开
    ['session-gone', 'unknown/unknown', 'room'], // 上一局的
    ['session-stranger', 'unknown/unknown', 'room'],
  ]) {
    const [frame] = await appendFrame(root, { sessionId: sid, ts: Date.parse('2026-12-30T09:00:00+08:00'), text: '窗台那盆花又开了。' })
    assert.equal(`${frame.scene}/${frame.identity}`, scene, sid)
    assert.equal((await archiveReadScope(root, { sessionId: sid }, cfg)).mode, mode, sid)
  }
  // 开着共用会话保护时照样先问这一轮有没有外人
  const shared = { ...cfg, privacy: { sharedSession: true } }
  assert.equal((await archiveReadScope(root, { sessionId: 'session-last' }, shared)).ok, false)
})

test('按日期窗口筛 frame', async (t) => {
  const root = await tmpRoot(t)
  const a = Date.parse('2026-12-01T10:00:00+08:00')
  const b = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's1', ts: a, text: '月初那句。' })
  await appendFrame(root, { sessionId: 's1', ts: b, text: '今天这句。' })
  const only = await searchFrames(root, { query: '这句', since: b - 3600000, until: b + 3600000 })
  assert.equal(only.rows.length, 1)
  assert.match(only.rows[0].text, /今天这句/)
})

test('只给日期、不给词时也按日期翻，不退回最近', async (t) => {
  const root = await tmpRoot(t)
  const old = Date.parse('2026-11-08T21:00:00+08:00')
  await appendFrame(root, { sessionId: 's1', ts: old, text: '十一月初八那晚的话。' })
  await appendFrame(root, { sessionId: 's1', ts: old + 3 * 86400000, text: '三天后的话。' })
  const only = await searchFrames(root, { since: old - 3600000, until: old + 3600000 })
  assert.equal(only.rows.length, 1)
  assert.match(only.rows[0].text, /十一月初八/)
  assert.equal(only.total, 1)
  assert.match(renderArchive(only), /没给词，按时间从近到远摆/)
})

test('days 和 from 一起给时取更晚的起点，不让 days 盖掉 from', async (t) => {
  const root = await tmpRoot(t)
  const now = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-both', ts: now - 10 * 86400000, text: '十天前的话。' })
  await appendFrame(root, { sessionId: 's-both', ts: now - 3 * 86400000, text: '三天前的话。' })
  // days=30 会把起点拉到 30 天前；from 只允许最近 5 天。两者取交集，只剩三天前那条。
  const found = await searchFrames(root, {
    query: '的话',
    days: 30,
    since: now - 5 * 86400000,
    now,
  })
  assert.equal(found.total, 1)
  assert.match(found.rows[0].text, /三天前/)
})

test('空档案说人话，不摆 1970 占位', () => {
  const text = renderArchive({ rows: [], total: 0, latestAt: 0, until: Date.now() })
  assert.match(text, /还没记下任何对话原文/)
  assert.doesNotMatch(text, /1970/)
})

test('offset 能接着翻，total 仍是全量', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  for (const [i, text] of ['翻页甲。', '翻页乙。', '翻页丙。'].entries()) {
    await appendFrame(root, { sessionId: 's-page', ts: ts + i * 1000, text })
  }
  const first = await searchFrames(root, { query: '翻页', limit: 1, now: ts + 86400000 })
  const second = await searchFrames(root, { query: '翻页', limit: 1, offset: 1, now: ts + 86400000 })
  assert.equal(first.total, 3)
  assert.equal(second.total, 3)
  assert.equal(second.offset, 1)
  assert.notEqual(second.rows[0].id, first.rows[0].id)
  assert.match(renderArchive(second), /还有 1 条没摆出来/)
})

test('frame 带说话人时按角色渲染，不把两个人揉成一段', async () => {
  const text = renderArchive({
    rows: [{
      day: '2026-12-07',
      id: 'ar_s1_000001',
      turns: [
        { role: 'owner', text: '你去看海吗？' },
        { role: 'her', text: '去，等退潮。' },
      ],
      tools: [],
    }],
    total: 1,
    maxCoverage: 1,
  })
  assert.match(text, /他：你去看海吗？/)
  assert.match(text, /你：去，等退潮。/)
})

test('覆盖率太低时整批不摆，改说没有很像的', async () => {
  const text = renderArchive({
    rows: [{ day: '2026-12-07', id: 'ar_s1_000001', text: '无关的话。', tools: [] }],
    total: 9,
    query: '去看海',
    maxCoverage: 0.1,
  })
  assert.match(text, /没有很像的/)
  assert.equal(text.includes('无关的话'), false)
})

test('房间标题从 home/channels 映射，不读会话文件', async (t) => {
  const root = await tmpRoot(t)
  await writeAtomic(join(root, 'home.json'), JSON.stringify({ sessionId: 'home', title: '跟大肥鱼说话' }))
  await writeAtomic(join(root, 'channels.json'), JSON.stringify({ list: [{ key: 'qq-group:1', scene: 'group', sessionId: 'g1', title: '摸鱼群' }] }))
  const map = await roomTitleMap(root)
  assert.equal(map.get('home'), '跟大肥鱼说话')
  assert.equal(map.get('g1'), '摸鱼群')
})

test('原文头带房间名，判断带状态和前后版本', () => {
  const text = renderArchive({
    rows: [{
      day: '2026-12-07',
      room: '跟大肥鱼说话',
      id: 'ar_s1_000001',
      text: '他说周三去看海。',
      tools: [],
      related: {
        id: 'ev_new',
        text: '他喜欢海。',
        status: '已改口',
        reviewAt: '2026-12-01',
        prev: { id: 'ev_old', text: '他怕海。', status: '已被推翻' },
        next: { id: 'ev_next', text: '他喜欢退潮后的海。' },
      },
    }],
    total: 1,
    maxCoverage: 1,
  })
  assert.match(text, /【2026-12-07｜跟大肥鱼说话｜ar_s1_000001】/)
  assert.match(text, /相关判断：ev_new｜他喜欢海。/)
  assert.match(text, /状态：已改口；重看：2026-12-01/)
  assert.match(text, /前一条：他怕海。/)
  assert.match(text, /后来改成：他喜欢退潮后的海。/)
})

test('版本链只按 refs/refuted 接，不按文本猜', () => {
  const model = {
    beliefs: [{ id: 'ev_new', text: '他喜欢海。', status: 'active', refs: ['ev_old'] }],
    beliefsHistory: [{ id: 'ev_old', text: '他怕海。', status: 'refuted', refs: ['ar_1'] }],
    refuted: [{ oldId: 'ev_old', newText: '他喜欢海。' }],
  }
  const rel = relatedChain(model, 'ar_1')
  assert.equal(rel.id, 'ev_old')
  assert.equal(rel.status, '已被推翻')
  assert.equal(rel.next.id, 'ev_new')
  assert.equal(rel.next.text, '他喜欢海。')
})

test('工具行带动作和指针，不存全文；半批可识别', async (t) => {
  const root = await tmpRoot(t)
  await writeAtomic(join(root, 'home.json'), JSON.stringify({ sessionId: 'home', title: '跟大肥鱼说话' }))
  await setBatchStatus(root, 'ib_1', { status: 'cancelled', total: 3, done: 1, failed: 0 })
  await appendFrame(root, {
    sessionId: 'home',
    ts: Date.parse('2026-12-07T10:00:00+08:00'),
    text: '你看了那条视频。',
    refs: ['ev_1'],
    batchId: 'ib_1',
    tools: [{ name: 'bili_watch', action: '看海', pointer: 'BV1xx', ok: true }],
  })
  const found = await searchFrames(root, { query: '视频' })
  assert.equal(found.rows[0].batchStatus, 'cancelled')
  assert.equal(found.rows[0].tools[0].action, '看海')
  const text = renderArchive(found, {})
  assert.match(text, /bili_watch 看海 ok｜BV1xx/)
  assert.match(text, /批次：ib_1（已取消）/)
  const usage = await archiveUsage(root, { archive: { maxMB: 500 } })
  assert.equal(usage.quality.refsFrames, 1)
  assert.equal(usage.quality.toolFrames, 1)
  assert.equal(usage.quality.roomsResolved, 1)
  assert.equal(usage.quality.batchesPartial, 1)
})

test('窗口检索只取命中段，不把整轮长文都摆出来', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, {
    sessionId: 's-window',
    ts,
    text: `${'前面的铺垫。'.repeat(120)}关键句：退潮以后去看海。`,
  })
  const found = await searchFrames(root, { query: '退潮以后', now: ts + 86400000 })
  assert.equal(found.rows.length, 1)
  assert.match(found.rows[0].excerpt, /退潮以后/)
  assert.ok(found.rows[0].excerpt.length <= 540)
  assert.match(renderArchive(found), /退潮以后/)
})

test('只有虚词不算证据，直接说没翻到', async (t) => {
  const root = await tmpRoot(t)
  await appendFrame(root, { sessionId: 's-gate', ts: Date.now(), text: '今天没什么特别的事。' })
  const found = await searchFrames(root, { query: '什么' })
  assert.equal(found.rows.length, 0)
  assert.match(renderArchive(found), /没翻到/)
})

test('承诺问句会同时翻“你答应”和“我答应”', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-promise', ts, text: '我答应过你，下周去看海。' })
  const found = await searchFrames(root, { query: '你答应过我什么', now: ts + 86400000 })
  assert.equal(found.rows.length, 1)
  assert.match(found.rows[0].excerpt, /答应过你/)
})

test('日期注记只加在展示上，不改 frame 原文', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-04T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-date', ts, text: '那天去看海。' })
  const found = await searchFrames(root, { query: '看海', now: Date.parse('2026-12-07T10:00:00+08:00') })
  const text = renderArchive(found)
  assert.match(text, /（3 天前）/)
  assert.equal(found.rows[0].text.includes('（3 天前）'), false)
})

test('逐句记下谁说的、在哪儿，并能按说话人/场景过滤', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await writeAtomic(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, includeGroup: true, provider: 'native' } }))
  await writeAtomic(join(root, 'home.json'), JSON.stringify({ wsId: 'ws', sessionId: 's-desk' }))
  await writeAtomic(join(root, 'channels.json'), JSON.stringify({
    list: [{ key: 'qq-group:1', scene: 'group', sessionId: 's-group', title: '摸鱼群' }],
  }))
  await appendFrame(root, { sessionId: 's-desk', ts, text: '我说周三去看海。' })
  await appendFrame(root, {
    sessionId: 's-group',
    ts: ts + 60000,
    text: '小月在群里说：周三去看海。',
    turns: [
      { role: 'other', speaker: '小月', text: '周三去看海。' },
      { role: 'her', text: '好啊。' },
    ],
  })
  const desk = await searchFrames(root, { query: '看海', scene: 'desk', now: ts + 86400000 })
  assert.equal(desk.rows.length, 1)
  assert.equal(desk.rows[0].scene, 'desk')
  assert.equal(desk.rows[0].speaker, '你')
  const group = await searchFrames(root, { query: '看海', speaker: '小月', now: ts + 86400000 })
  assert.equal(group.rows.length, 1)
  assert.equal(group.rows[0].scene, 'group')
  assert.equal(group.rows[0].speaker, '小月')
  assert.match(renderArchive(group), /群聊｜小月/)
  assert.match(renderArchive(group), /小月：周三去看海/)
})

// 时间是按本机时区显示的；CI 跑在 UTC，硬写 +08 的钟点只在东八区成立。
function localStamp(ts) {
  const d = new Date(ts)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

test('零命中时说清“档案最新到哪”还是“确实没有”', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-last', ts, text: '周三去看海。' })
  const future = await searchFrames(root, { query: '游泳', until: ts + 3 * 86400000, now: ts + 3 * 86400000 })
  assert.match(renderArchive(future), new RegExp('档案最新到 ' + localStamp(ts) + '；你说的那段时间还没记到'))
  const present = await searchFrames(root, { query: '游泳', now: ts })
  assert.match(renderArchive(present), /档案里确实没有/)
})

test('命中分级：原文/词组/线索', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-grade', ts, text: '周三去看海。' })
  const exact = await searchFrames(root, { query: '看海', now: ts })
  assert.match(renderArchive(exact), /【原文命中】/)
  const phrase = await searchFrames(root, { query: '看 海', now: ts })
  assert.match(renderArchive(phrase), /【词组命中 100%】/)
  const weak = await searchFrames(root, { query: '看海 下雨', now: ts })
  assert.match(renderArchive(weak), /【线索 50%，只当线索】/)
})

test('实体表按 who 的 id 收别名，并给换个叫法的帧加权', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-alias', ts, text: '老张说周四去看海。' })
  await appendFrame(root, { sessionId: 's-alias', ts: ts + 60000, text: '今天只下雨。' })
  const entities = entityTable([
    { who: { id: 'u1', name: '老张' } },
    { who: { id: 'u1', name: '张哥' } },
    { who: { id: 'u2', name: '阿川' } },
  ], { ownerNames: ['猫猫', '主人'] })
  assert.deepEqual(entities.map((g) => g.sort()).sort(), [['主人', '猫猫'], ['张哥', '老张']].sort())
  const found = await searchFrames(root, { query: '张哥', entities, now: ts + 86400000 })
  assert.equal(found.rows.length, 1)
  assert.match(found.rows[0].text, /老张/)
  assert.ok(found.maxCoverage >= 0.2, '别名命中也要算覆盖率，不然 her_archive 会把它静默掉')
})

test('重建索引会补 state.seq，不会拿旧 id 撞新帧', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  const first = await appendFrame(root, { sessionId: 's-repair', ts, text: '第一轮。' })
  // 模拟 state.json 丢了/被手改成空：索引重建只修 frames，不修 seq 的话，
  // 下一轮会再写 ar_s-repair_000001，和已经存在的帧撞 id。
  await writeAtomic(archivePaths(root).state, JSON.stringify({ v: 1, seq: {}, imported: {}, frames: 0, lastAt: 0 }))
  await rebuildIndex(root)
  const repaired = await readJson(archivePaths(root).state, {})
  assert.equal(repaired.seq['s-repair'], 1)
  const second = await appendFrame(root, { sessionId: 's-repair', ts: ts + 60000, text: '第二轮。' })
  assert.equal(second[0].seq, 2)
  assert.notEqual(second[0].id, first[0].id)
})

test('索引只存元数据，不存正文/turns；新帧走 pending', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, {
    sessionId: 's-meta',
    ts,
    turns: [{ role: 'owner', text: '你好。' }, { role: 'her', text: '你也好。' }],
  })
  assert.equal(fs.existsSync(archivePaths(root).pending), true)
  const idx = await loadIndex(root, { force: true })
  assert.equal(idx.frameCount, 1)
  assert.equal('text' in idx.entries[0], false)
  assert.equal('turns' in idx.entries[0], false)
  const found = await searchFrames(root, { query: '你好', now: ts })
  assert.equal(found.rows.length, 1)
})

test('同一 id 的重复帧在索引里只留一条', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-dup', ts, text: '只此一句。' })
  const file = framePath(root, 's-dup', ts)
  const frame = JSON.parse(fs.readFileSync(file, 'utf8').trim())
  fs.appendFileSync(file, JSON.stringify({ ...frame, text: '重复行。' }) + '\n')
  const idx = await rebuildIndex(root)
  assert.equal(idx.frameCount, 1)
  assert.equal(idx.entries.filter((e) => e.id === frame.id).length, 1)
})

test('text 与 turns 都有时只渲染一份，不重复读同一句', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, {
    sessionId: 's-dup-text',
    ts,
    text: '你好。\n你也好。',
    turns: [{ role: 'owner', text: '你好。' }, { role: 'her', text: '你也好。' }],
  })
  const found = await searchFrames(root, { query: '你好', now: ts })
  const text = renderArchive(found)
  assert.equal((text.match(/你好。/g) || []).length, 1)
})

test('query 可以不传，按时间倒序当时间线看', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-browse', ts, text: '早上。' })
  await appendFrame(root, { sessionId: 's-browse', ts: ts + 60000, text: '中午。' })
  const found = await searchFrames(root, { now: ts + 86400000 })
  assert.equal(found.rows[0].text, '中午。')
  assert.equal(found.rows[1].text, '早上。')
})

test('零命中的“最新到哪”只看当前会话，不拿别的房间顶', async (t) => {
  const root = await tmpRoot(t)
  const old = Date.parse('2026-12-01T10:00:00+08:00')
  const fresh = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-old', ts: old, text: '旧房间的话。' })
  await appendFrame(root, { sessionId: 's-new', ts: fresh, text: '新房间的话。' })
  const found = await searchFrames(root, { sessionId: 's-old', query: '不存在', now: fresh })
  assert.match(renderArchive(found), new RegExp('档案最新到 ' + localStamp(old)))
})

test('doctor 能看见坏行/重复 id，repair 只重建派生索引不删原文', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-doc', ts, text: '第一句。' })
  const file = framePath(root, 's-doc', ts)
  const first = fs.readFileSync(file, 'utf8').trim().split('\n')[0]
  fs.appendFileSync(file, `${first}\n{"broken"\n`, 'utf8')
  const report = await archiveDoctor(root)
  assert.equal(report.ok, false)
  assert.ok(report.issues.some((x) => x.code === 'bad-lines'))
  assert.ok(report.issues.some((x) => x.code === 'duplicate-ids'))
  const fixed = await archiveDoctor(root, { repair: true })
  assert.equal(fixed.repaired.ok, true)
  assert.equal(fixed.frames, 1)
  assert.ok(fs.existsSync(file))
  const found = await searchFrames(root, { query: '第一句' })
  const row = found.rows.find((r) => r.text === '第一句。')
  assert.ok(row, '修复后正文必须还能检索到')
  assert.equal(row.sessionId, 's-doc')
  assert.equal(row.seq, 1)
  assert.ok(row.id, '修复后的帧要带完整 id')
})

test('migrate 备份旧索引并重建到当前版本', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-mig', ts, text: '要迁移的一句。' })
  await rebuildIndex(root)
  const file = archivePaths(root).index
  const old = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify({ ...old, v: 3 }), 'utf8')
  const dry = await migrateArchive(root, { dryRun: true })
  assert.equal(dry.changed, true)
  const got = await migrateArchive(root)
  assert.equal(got.to, 5)
  assert.ok(fs.existsSync(got.backup))
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).v, 5)
})

test('导出清单逐文件带 sha256，能核对导出包', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-man', ts, text: '清单里的一句。' })
  const m = await archiveExportManifest(root)
  assert.equal(m.frames, 1)
  assert.equal(m.files, 1)
  assert.match(m.items[0].sha256, /^[0-9a-f]{64}$/)
  assert.ok(m.items[0].path.includes('s-man.jsonl'))
})

test('writer 锁：另一个进程的锁死了能接管，不会永远只读', async (t) => {
  const root = await tmpRoot(t)
  const lock = join(root, 'archive', 'writer.lock')
  fs.mkdirSync(join(root, 'archive'), { recursive: true })
  fs.writeFileSync(lock, JSON.stringify({ pid: 99999999, host: os.hostname(), role: 'ghost', startedAt: 1 }), 'utf8')
  const got = await ensureArchiveWriter(root, 'test')
  assert.equal(got.ok, true)
  releaseArchiveWriter(root)
  assert.equal(fs.existsSync(lock), false)
})

test('索引条目上万后检索不因参数展开抛栈溢出', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-big', ts, text: '撑大索引的一句。' })
  await searchFrames(root, { limit: 1 })
  const file = archivePaths(root).index
  const idx = JSON.parse(fs.readFileSync(file, 'utf8'))
  const base = idx.entries[0]
  // 130000 个条目足够越过 V8 对 spread 参数个数的上限；以前这里会
  // “Maximum call stack size exceeded”，整次检索直接失败。
  idx.entries = Array.from({ length: 130000 }, (_, i) => ({ ...base, id: `${base.id}_c${i}`, seq: 1000000 + i }))
  fs.writeFileSync(file, JSON.stringify(idx), 'utf8')
  fs.writeFileSync(archivePaths(root).state, JSON.stringify({ v: 1, seq: { 's-big': 130000 }, imported: {}, frames: 130000, lastAt: ts }), 'utf8')
  const found = await searchFrames(root, { limit: 3 })
  assert.ok(found.rows.length >= 1)
  assert.ok(found.latestAt > 0)
})

test('帧文件在重建前丢失时记账，不把丢失洗成零', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-lost', ts, text: '这一帧的文件会被删掉。' })
  fs.rmSync(framePath(root, 's-lost', ts), { force: true })
  const found = await searchFrames(root, { query: '删掉' })
  assert.equal(found.total, 0)
  const state = JSON.parse(fs.readFileSync(archivePaths(root).state, 'utf8'))
  assert.equal(state.frames, 0)
  assert.equal(state.lost, 1)
  const doctor = await archiveDoctor(root)
  assert.ok(doctor.issues.some((x) => x.code === 'frames-lost' && x.count === 1))
})

test('一轮里连发四句时，她的回复不能被截掉', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  const turns = [
    { role: 'owner', text: '第一句' },
    { role: 'owner', text: '第二句' },
    { role: 'owner', text: '第三句' },
    { role: 'owner', text: '第四句' },
    { role: 'her', text: '她回的那一句' },
  ]
  const frames = await appendFrame(root, { sessionId: 's-many', ts, turns })
  assert.equal(frames.length, 1)
  const got = frames[0].turns
  assert.equal(got.length, 5)
  assert.equal(got.at(-1).role, 'her')
  assert.match(got.at(-1).text, /她回的那一句/)
})

test('档案里主人的原话按 role 显示，不照抄帧里的「你」', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-who', scene: 'desk', ts, text: '主人说的这句不能显示成你。', turns: [{ role: 'owner', text: '主人说的这句不能显示成你。' }] })
  const found = await searchFrames(root, { query: '主人说的这句' })
  const text = renderArchive(found, { ownerPronoun: '他' })
  assert.match(text, /他：主人说的这句/)
  assert.doesNotMatch(text, /你：主人说的这句/)

  let archive
  registerArchive({ tools: { register(def) { archive = def; return () => {} } } }, { root, enabled: true })
  try {
    const exec = { agent: { session: { id: 's-who', header: { cwd: root } } } }
    for (const [owner, label] of [[{}, '对方'], [{ slotName: '阿树' }, '阿树'], [{ slotName: '主人' }, '主人']]) {
      await writeAtomic(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true }, owner }))
      const hit = await archive.execute({ query: '这句不能显示' }, exec)
      assert.equal(hit.total, 1)
      assert.ok(hit.text.includes(`${label}：主人说的这句`), hit.text)
    }
    assert.doesNotMatch(archive.parameters.properties.identity.description, /主人/)
  } finally {
    disposeArchive()
  }
})

test('关掉群聊存档后，不在 channels 里的群帧也搜不到', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  // 群房已经从 channels.json 里消失/改名，只剩帧自己记着 scene=group。
  // 先按开群聊存档时留下的历史数据来造（关着的时候现在本来就不让写群帧）。
  await writeAtomic(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, includeGroup: true } }))
  await appendFrame(root, { sessionId: 'gone-group', scene: 'group', ts, text: '群里说过的秘密。' })
  await writeAtomic(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, includeGroup: false } }))
  await appendFrame(root, { sessionId: 's-desk', scene: 'desk', ts, text: '书房里的普通一句。' })
  const open = await searchFrames(root, { query: '秘密' })
  assert.equal(open.rows.length, 1)
  const closed = await searchFrames(root, { query: '秘密', excludeGroup: true })
  assert.equal(closed.rows.length, 0)
})

test('刚写完的 pending 不再让 doctor 恒定报问题', async (t) => {
  const root = await tmpRoot(t)
  await appendFrame(root, { sessionId: 's-doc', ts: Date.now(), text: '写一条。' })
  await loadIndex(root, { force: true })
  const doctor = await archiveDoctor(root)
  assert.equal(doctor.issues.some((x) => x.code === 'pending-unmerged'), false)
  assert.equal(doctor.ok, true)
})

test('seq 先于帧落盘：帧写失败也不复用编号', async (t) => {
  const root = await tmpRoot(t)
  const base = Date.parse('2026-12-07T09:00:00+08:00')
  await appendFrame(root, { sessionId: 's-crash', ts: base, text: '第一轮。' })
  const seqFile = archivePaths(root).seq
  const before = JSON.parse(fs.readFileSync(seqFile, 'utf8'))['s-crash']
  assert.equal(before, 1)
  // 把 frames 目录换成同名文件：下一轮在写帧时必然失败，但 seq 已经先落盘。
  const framesDir = archivePaths(root).frames
  fs.rmSync(framesDir, { recursive: true, force: true })
  fs.writeFileSync(framesDir, 'not a directory')
  await assert.rejects(appendFrame(root, { sessionId: 's-crash', ts: base + 60000, text: '会失败的一轮。' }))
  const after = JSON.parse(fs.readFileSync(seqFile, 'utf8'))['s-crash']
  assert.equal(after, before + 1)
  fs.rmSync(framesDir, { force: true })
  const next = await appendFrame(root, { sessionId: 's-crash', ts: base + 120000, text: '恢复后的下一轮。' })
  assert.equal(next.length, 1)
  // 空号可以接受，撞号不行。
  assert.equal(next[0].seq, before + 2)
})

test('doctor 的重复 id 能重编号修复，两条原文都还在', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T08:00:00+08:00')
  const file = framePath(root, 's-dup', ts)
  fs.mkdirSync(join(file, '..'), { recursive: true })
  const keep = { v: 2, id: 'ar_s-dup_000001', ts, day: '2026-12-07', sessionId: 's-dup', seq: 1, scene: 'desk', speaker: '他', identity: 'owner', text: '这是更完整的那一句原话。', turns: [], tools: [], refs: [], source: 'settle', batch: '' }
  const dup = { ...keep, text: '短的。' }
  fs.writeFileSync(file, JSON.stringify(keep) + '\n' + JSON.stringify(dup) + '\n')
  await writeAtomic(archivePaths(root).state, JSON.stringify({ v: 1, seq: { 's-dup': 1 }, imported: {}, frames: 2, lastAt: ts }))
  const before = await archiveDoctor(root)
  assert.equal(before.issues.find((x) => x.code === 'duplicate-ids')?.count, 1)
  const fixed = await archiveDoctor(root, { repair: true })
  assert.equal(fixed.repaired?.duplicatesFixed, 1)
  const idx = await loadIndex(root, { force: true })
  assert.equal(idx.entries.filter((e) => e.sessionId === 's-dup').length, 2)
  const a = await searchFrames(root, { query: '更完整', now: ts + 86400000 })
  const b = await searchFrames(root, { query: '短的', now: ts + 86400000 })
  assert.equal(a.rows.length, 1)
  assert.equal(b.rows.length, 1)
})

test('帧和索引带上来源、句数、抹除标记', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T07:00:00+08:00')
  const [frame] = await appendFrame(root, {
    sessionId: 's-meta',
    ts,
    text: '我的邮箱是 a@b.com，别外传。',
    turns: [
      { role: 'owner', text: '第一句。' },
      { role: 'owner', text: '第二句。' },
      { role: 'owner', text: '第三句。' },
      { role: 'owner', text: '第四句。' },
      { role: 'her', text: '我记住了。' },
    ],
    source: 'settle',
    srcV: 'v4',
  })
  assert.equal(frame.turnCount, 5)
  assert.equal(frame.redacted, true)
  assert.equal(frame.srcV, 'v4')
  const idx = await loadIndex(root, { force: true })
  const meta = idx.entries.find((e) => e.id === frame.id)
  assert.equal(meta.source, 'settle')
  assert.equal(meta.srcV, 'v4')
  assert.equal(meta.turnCount, 5)
  assert.equal(meta.redacted, true)
})

test('没落档的轮写 skips，只记原因不记原文；关着不写', async (t) => {
  const root = await tmpRoot(t)
  // 用「现在」往前一小时，别写死日子：7 天窗口一旦跨过那个钟点，这条就假红。
  const ts = Date.now() - 60 * 60 * 1000
  await noteArchiveSkip(root, { sessionId: 's-skip', ts, reason: 'locked' })
  await noteArchiveSkip(root, { sessionId: 's-skip', ts, reason: 'disabled' })
  const skips = await readSkips(root, { days: 7, now: ts + 1000 })
  assert.equal(skips.total, 1)
  assert.equal(skips.byReason.locked, 1)
  const usage = await archiveUsage(root, { archive: { enabled: true } })
  assert.equal(usage.skips7d, 1)
  const doctor = await archiveDoctor(root)
  assert.equal(doctor.issues.some((x) => x.code === 'archive-skips' && x.count === 1), true)
  const raw = fs.readFileSync(archivePaths(root).skips, 'utf8')
  assert.equal(raw.includes('原文'), false)
})

test('零命中时明说封存的旧会话要先导入', () => {
  const text = renderArchive({ rows: [], total: 0, latestAt: Date.parse('2026-12-07T05:00:00+08:00') })
  assert.match(text, /旧会话/)
  assert.match(text, /导入/)
})

test('her_archive 按宿主约定收 (args, exec)：词真的进了检索', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-08T09:00:00+08:00')
  await appendFrame(root, { sessionId: 's1', ts, text: '安灵雨今天来过。' })
  await appendFrame(root, { sessionId: 's1', ts: ts + 60000, text: '今天天气不错。' })
  const defs = []
  const ctx = { tools: { register(def) { defs.push(def); return () => {} } } }
  registerArchive(ctx, { root, enabled: true })
  try {
    const exec = { agent: { session: { id: 's1', header: { cwd: root } } } }
    const call = (args) => defs[0].execute(args, exec)
    const hit = await call({ query: '安灵雨', limit: 5 })
    assert.equal(hit.ok, true)
    assert.equal(hit.total, 1)
    assert.match(hit.text, /安灵雨/)
    const miss = await call({ query: 'qqzzxx', limit: 5 })
    assert.equal(miss.total, 0)
  } finally {
    disposeArchive()
  }
})

test('清空档案库删原文与派生状态，保留配置、锁，且可重复调用', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-09T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's1', ts, text: '清空前的一轮。' })
  await appendFrame(root, { sessionId: 's1', ts: ts + 1000, text: '清空前的第二轮。' })
  await setBatchStatus(root, 'batch-1', { status: 'done' })
  assert.equal(fs.existsSync(archivePaths(root).frames), true)
  const res = await clearArchive(root)
  assert.equal(res.ok, true)
  assert.equal(res.frames, 2)
  assert.equal(res.sessions, 1)
  assert.equal(fs.existsSync(archivePaths(root).frames), false)
  assert.equal(fs.existsSync(archivePaths(root).state), false)
  assert.equal(fs.existsSync(archivePaths(root).index), false)
  assert.equal(fs.existsSync(archivePaths(root).batches), false)
  assert.equal(fs.existsSync(join(root, 'config.json')), true)
  assert.equal(fs.existsSync(archiveWriterPath(root)), true, '别的实例还在写时靠这把锁判断，不能一起删')
  const idx = await rebuildIndex(root)
  assert.equal(idx.frameCount, 0)
  const hits = await searchFrames(root, { query: '清空前' })
  assert.equal(hits.total, 0)
  const again = await clearArchive(root)
  assert.equal(again.ok, true)
  assert.equal(again.frames, 0)
})

async function holdArchiveLock(root, fn) {
  let release
  const held = new Promise((resolve) => { release = resolve })
  let acquired
  const ready = new Promise((resolve) => { acquired = resolve })
  const running = withFileLock(archiveLockPath(root), async () => {
    acquired()
    await held
  }, { timeout: 1000, ttl: 5000 })
  await ready
  try {
    return await fn()
  } finally {
    release()
    await running
  }
}

test('doctor 修复重复 id 时，重复行更长也保留两条原文和字段', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T08:00:00+08:00')
  const file = framePath(root, 's-dup-long', ts)
  fs.mkdirSync(join(file, '..'), { recursive: true })
  const short = { v: 2, id: 'ar_s-dup-long_000001', ts, day: '2026-12-07', sessionId: 's-dup-long', seq: 1, scene: 'desk', speaker: '他', identity: 'owner', text: '短的。', turns: [{ role: 'owner', text: '短的。' }], tools: [], refs: [], source: 'settle', batch: '' }
  const long = { ...short, text: '这是更完整的那一句原话。', turns: [{ role: 'owner', text: '这是更完整的那一句原话。' }] }
  fs.writeFileSync(file, JSON.stringify(short) + '\n' + JSON.stringify(long) + '\n')
  await writeAtomic(archivePaths(root).state, JSON.stringify({ v: 1, seq: { 's-dup-long': 1 }, imported: {}, frames: 2, lastAt: ts }))
  const fixed = await archiveDoctor(root, { repair: true })
  assert.equal(fixed.repaired?.duplicatesFixed, 1)
  const lines = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line))
  assert.equal(lines.length, 2)
  assert.equal(new Set(lines.map((f) => f.id)).size, 2)
  const shortFrame = lines.find((f) => f.text === '短的。')
  const longFrame = lines.find((f) => f.text === '这是更完整的那一句原话。')
  assert.ok(shortFrame && longFrame)
  assert.equal(shortFrame.scene, 'desk')
  assert.equal(shortFrame.sessionId, 's-dup-long')
  assert.equal(shortFrame.seq, 2)
  assert.equal(shortFrame.turns[0].text, '短的。')
  assert.equal(longFrame.id, 'ar_s-dup-long_000001')
  assert.equal(longFrame.sessionId, 's-dup-long')
  assert.equal(longFrame.seq, 1)
  assert.equal(longFrame.scene, 'desk')
})

test('群聊存档关着时，带前缀/索引里记着的群房与 channel 同挡', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await writeAtomic(channelsPath(root), JSON.stringify({ list: [{ key: 'g1', scene: 'group', sessionId: 'session-g1' }] }))
  assert.deepEqual(await appendFrame(root, { sessionId: 'g1', ts, text: '群里的秘密。' }), [])
  assert.equal((await searchFrames(root, { query: '秘密' })).total, 0)

  const root2 = await tmpRoot(t)
  await writeAtomic(join(root2, 'config.json'), JSON.stringify({ archive: { enabled: true, includeGroup: true } }))
  await appendFrame(root2, { sessionId: 'session-g2', scene: 'group', ts, text: '开群聊时写下的旧消息。' })
  await writeAtomic(join(root2, 'config.json'), JSON.stringify({ archive: { enabled: true, includeGroup: false } }))
  assert.deepEqual(await appendFrame(root2, { sessionId: 'g2', ts: ts + 1000, text: '关掉后的独有短语。' }), [])
  assert.equal((await searchFrames(root2, { query: '独有短语' })).total, 0)
})

test('群聊前缀反过来也认：channels 记短号、写入用 session- 前缀也挡住', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await writeAtomic(channelsPath(root), JSON.stringify({ list: [{ key: 'g1', scene: 'group', sessionId: 'g1' }] }))
  assert.deepEqual(await appendFrame(root, { sessionId: 'session-g1', ts, text: '反向前缀也不该落盘。' }), [])
  assert.equal((await searchFrames(root, { query: '反向前缀' })).total, 0)
})

test('repairArchive 扫描期间并发追加的帧不会被旧快照覆盖（审计 G14-03 / G15-02）', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T08:00:00+08:00')
  const wrapped = ['## 这次', '', '## 他跟你说话了', '', '该保留的正文。', '', '先把话回给他。'].join('\n')
  for (let i = 0; i < 30; i++) {
    await appendFrame(root, { sessionId: `s-rep-${i}`, ts, text: wrapped, source: 'import' })
  }
  const running = repairArchive(root, { dryRun: false, unwrap: true, scene: 'desk', source: 'import' })
  const appending = appendFrame(root, { sessionId: 's-rep-new', ts: ts + 1000, text: '并发追加的新帧。', scene: 'desk' })
  const [fixed, frames] = await Promise.all([running, appending])
  assert.equal(fixed.ok, true)
  assert.equal(fixed.changed, 30)
  assert.equal(frames.length, 1)
  const found = await searchFrames(root, { query: '并发追加的新帧' })
  assert.equal(found.total, 1)
  assert.equal(found.rows[0].text, '并发追加的新帧。')
})

test('home 带 session- 前缀时仍认成书房，不被群聊闸门误挡', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await writeAtomic(join(root, 'home.json'), JSON.stringify({ sessionId: 'session-home' }))
  const [frame] = await appendFrame(root, { sessionId: 'home', ts, text: '书房里的一句。' })
  assert.equal(frame?.scene, 'desk')
  assert.equal(frame?.identity, 'owner')
})

test('档案锁被占时 doctor 修复与清空不伪装成功', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-lock', ts, text: '先写一句。' })
  const file = framePath(root, 's-lock', ts)
  fs.appendFileSync(file, `${fs.readFileSync(file, 'utf8').trim()}\n{"broken"\n`, 'utf8')
  await holdArchiveLock(root, async () => {
    const doc = await archiveDoctor(root, { repair: true, lockTimeout: 40 })
    assert.equal(doc.repaired?.ok, false)
    assert.match(String(doc.repaired?.why), /占用|稍后/)
    assert.equal(fs.readFileSync(file, 'utf8').includes('{"broken"'), true)
    const cleared = await clearArchive(root, { timeout: 40 })
    assert.equal(cleared.ok, false)
    assert.equal(cleared.locked, true)
    assert.equal(fs.existsSync(archivePaths(root).frames), true)
  })
})
