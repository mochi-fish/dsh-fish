import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { appendFrame, readRoomNames, registerArchive, disposeArchive, renderArchive, resolveRoomName, roomTable, searchFrames, setRoomName } from '../lib/archive.js'
import { mutateJson, writeAtomic } from '../lib/store.js'

async function tmpRoot(t) {
  const root = fs.mkdtempSync(join(os.tmpdir(), 'fish-rooms-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  await mutateJson(join(root, 'config.json'), async () => {
    const body = { archive: { enabled: true, includeGroup: false } }
    await writeAtomic(join(root, 'config.json'), JSON.stringify(body))
    return body
  })
  return root
}

function at(y, m, d, h = 10, min = 0) {
  return new Date(y, m - 1, d, h, min, 0, 0).getTime()
}

test('房间表按场景和日期自动起名，并统计帧数与最后说话时间', async (t) => {
  const root = await tmpRoot(t)
  await appendFrame(root, { sessionId: 's-desk', scene: 'desk', ts: at(2026, 11, 2, 9), text: '书房第一句。' })
  await appendFrame(root, { sessionId: 's-desk', scene: 'desk', ts: at(2026, 11, 2, 11), text: '书房第二句。' })
  await appendFrame(root, { sessionId: 's-priv', scene: 'private', ts: at(2026, 11, 3, 20), text: '私聊一句。' })
  const rooms = await roomTable(root)
  const desk = rooms.find((r) => r.sessionId === 's-desk')
  const priv = rooms.find((r) => r.sessionId === 's-priv')
  assert.equal(desk.name, '书房 · 11 月 2 日')
  assert.equal(desk.frames, 2)
  assert.equal(desk.lastAt, at(2026, 11, 2, 11))
  assert.equal(priv.name, '私聊 · 11 月 3 日')
  // 按最后说话时间倒序：私聊房更新，排在前面。
  assert.equal(rooms[0].sessionId, 's-priv')
})

test('同一场景同一天有两个房时，自动名补序号，不出现两行同名', async (t) => {
  const root = await tmpRoot(t)
  await appendFrame(root, { sessionId: 's-a', scene: 'desk', ts: at(2026, 11, 2, 9), text: '甲。' })
  await appendFrame(root, { sessionId: 's-b', scene: 'desk', ts: at(2026, 11, 2, 10), text: '乙。' })
  const rooms = await roomTable(root)
  const names = rooms.map((r) => r.name).sort()
  assert.deepEqual(names, ['书房 · 11 月 2 日', '书房 · 11 月 2 日 · 2'])
})

test('改名只写 rooms.json，读出口和房间表都用新名字；清空恢复自动名', async (t) => {
  const root = await tmpRoot(t)
  await appendFrame(root, { sessionId: 's-desk', scene: 'desk', ts: at(2026, 11, 2, 9), text: '看海。' })
  await setRoomName(root, 's-desk', '书房 · 看海那天')
  assert.equal((await readRoomNames(root))['s-desk'].name, '书房 · 看海那天')
  assert.equal((await roomTable(root)).find((r) => r.sessionId === 's-desk').name, '书房 · 看海那天')
  const found = await resolveRoomName(root, '看海那天')
  assert.equal(found.ok, true)
  assert.equal(found.room.sessionId, 's-desk')
  await setRoomName(root, 's-desk', '')
  assert.equal((await roomTable(root)).find((r) => r.sessionId === 's-desk').name, '书房 · 11 月 2 日')
})

test('房间名对不上时给候选，不让检索悄悄跨房', async (t) => {
  const root = await tmpRoot(t)
  await appendFrame(root, { sessionId: 's-desk', scene: 'desk', ts: at(2026, 11, 2, 9), text: '看海。' })
  const miss = await resolveRoomName(root, '不存在的房')
  assert.equal(miss.ok, false)
  assert.match(miss.why, /书房 · 11 月 2 日/)
})

test('检索结果带每间房的命中计数，并能用 offset 继续翻', async (t) => {
  const root = await tmpRoot(t)
  const base = at(2026, 11, 2, 9)
  for (let i = 1; i <= 12; i++) {
    await appendFrame(root, { sessionId: 's-a', scene: 'desk', ts: base + i * 1000, text: `海风第${i}次。` })
  }
  await appendFrame(root, { sessionId: 's-b', scene: 'private', ts: base + 20000, text: '别的房也提海风。' })
  const first = await searchFrames(root, { query: '海风', limit: 3, now: base + 86400000 })
  assert.equal(first.total, 13)
  assert.equal(first.roomCounts['s-a'], 12)
  assert.equal(first.roomCounts['s-b'], 1)
  assert.equal(first.roomLabels['s-a'], '书房 · 11 月 2 日')
  assert.equal(first.roomLabels['s-b'], '私聊 · 11 月 2 日')
  const pageText = renderArchive(first)
  assert.match(pageText, /书房 · 11 月 2 日 还有 12 条/)
  assert.match(pageText, /私聊 · 11 月 2 日 还有 1 条/)
  const next = await searchFrames(root, { query: '海风', limit: 3, offset: 3, now: base + 86400000 })
  assert.equal(next.rows.length, 3)
  assert.equal(next.offset, 3)
  assert.match(renderArchive(next), /还有 7 条没摆出来/)
  const past = await searchFrames(root, { query: '海风', limit: 3, offset: 99, now: base + 86400000 })
  assert.equal(past.rows.length, 0)
  assert.match(renderArchive(past), /这一页没有更多了：共 13 条/)
})

test('跨房结果里摆出房间名，提示可以按房继续翻', async (t) => {
  const root = await tmpRoot(t)
  await appendFrame(root, { sessionId: 's-a', scene: 'desk', ts: at(2026, 11, 2, 9), text: '看海。' })
  await appendFrame(root, { sessionId: 's-b', scene: 'private', ts: at(2026, 11, 3, 9), text: '也看海。' })
  const found = await searchFrames(root, { query: '看海', now: at(2026, 11, 4) })
  const rooms = await roomTable(root)
  for (const row of found.rows) row.room = rooms.find((r) => r.sessionId === row.sessionId)?.name || ''
  const text = renderArchive(found)
  assert.match(text, /书房 · 11 月 2 日/)
  assert.match(text, /这次翻到 2 间房/)
})

test('her_archive 能按房间继续翻：room 只回这一间，offset 接着往下', async (t) => {
  const root = await tmpRoot(t)
  await writeAtomic(join(root, 'home.json'), JSON.stringify({ sessionId: 'home-1' }))
  const ts = at(2026, 12, 8, 9)
  await appendFrame(root, { sessionId: 's1', scene: 'desk', ts, text: '今天天气不错。' })
  await appendFrame(root, { sessionId: 's1', scene: 'desk', ts: ts + 60000, text: '天气还是不错。' })
  await appendFrame(root, { sessionId: 's2', scene: 'desk', ts: ts + 120000, text: '别的房天气也不错。' })
  const defs = []
  const ctx = { tools: { register(def) { defs.push(def); return () => {} } } }
  registerArchive(ctx, { root, enabled: true })
  try {
    const exec = { agent: { session: { id: 'home-1', header: { cwd: root } } } }
    const call = (args) => defs[0].execute(args, exec)
    const oneRoom = await call({ query: '天气', room: 's2', limit: 5 })
    assert.equal(oneRoom.total, 1)
    assert.match(oneRoom.text, /别的房/)
    assert.doesNotMatch(oneRoom.text, /今天天气不错/)
    const paged = await call({ query: '天气', room: 's1', limit: 1, offset: 0 })
    assert.equal(paged.total, 2)
    assert.match(paged.text, /还有 1 条/)
    const next = await call({ query: '天气', room: 's1', limit: 1, offset: 1 })
    assert.equal(next.total, 2)
    assert.match(next.text, /天气还是不错/)
  } finally {
    disposeArchive()
  }
})

test('没有本地帧但桥登记过的房间，也能进房间表（frames=0）', async (t) => {
  const root = await tmpRoot(t)
  await writeAtomic(join(root, 'channels.json'), JSON.stringify({
    list: [{ key: 'qq-group:9', scene: 'desk', sessionId: 's-old', lastAt: '2026-11-02T10:00:00+08:00' }],
  }))
  const room = (await roomTable(root)).find((r) => r.sessionId === 's-old')
  assert.ok(room)
  assert.equal(room.frames, 0)
  assert.match(room.name, /11 月 2 日/)
})
