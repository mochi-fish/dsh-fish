import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { appendFrame, renderArchive, resolveRoomName, roomTable, searchFrames, setRoomName } from '../lib/archive.js'
import { mutateJson, writeAtomic } from '../lib/store.js'

// 参数行为用确定性单测覆盖，不塞进 100+ 题的质量题库：
// 题库回答「排序好不好」，这里回答「参数有没有照约定工作」。
// （2026-12-09，用户 m08077）

async function tmpRoot(t) {
  const root = fs.mkdtempSync(join(os.tmpdir(), 'fish-params-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  await mutateJson(join(root, 'config.json'), async () => {
    const body = { archive: { enabled: true, includeGroup: false } }
    await writeAtomic(join(root, 'config.json'), JSON.stringify(body))
    return body
  })
  return root
}

test('expand:false 不读前后轮，渲染里也没有上下文', async (t) => {
  const root = await tmpRoot(t)
  const base = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-off', ts: base, text: '前一句。' })
  await appendFrame(root, { sessionId: 's-off', ts: base + 60000, text: '中间提过海风。' })
  await appendFrame(root, { sessionId: 's-off', ts: base + 120000, text: '后一句。' })

  const found = await searchFrames(root, { query: '海风', expand: false, now: base + 86400000 })
  assert.equal(found.rows.length, 1)
  assert.equal(found.rows[0].expanded, '')
  assert.doesNotMatch(renderArchive(found), /前一轮|后一轮/)
})

test('同一轮被切块时标「同一轮」，不冒充前后轮', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  const long = '海风'.repeat(10025)
  const frames = await appendFrame(root, { sessionId: 's-chunk', ts, text: long })
  assert.equal(frames.length, 2)

  const found = await searchFrames(root, { query: '海风', limit: 2, now: ts + 86400000 })
  assert.equal(found.rows.length, 2)
  assert.ok(found.rows.some((r) => r.expanded.includes('同一轮')))
  assert.ok(found.rows.every((r) => r.expanded.includes('前一轮') === false))
})

test('第一帧没有前一轮，只补后一轮', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-edge', ts, text: '只有这一句提到海风。' })

  const found = await searchFrames(root, { query: '海风', now: ts + 86400000 })
  assert.equal(found.rows.length, 1)
  assert.equal(found.rows[0].expanded, '')
})

test('offset 翻过末尾：total 还在，说的是这一页没有，不是档案没有', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  await appendFrame(root, { sessionId: 's-past', ts, text: '翻页甲。' })
  await appendFrame(root, { sessionId: 's-past', ts: ts + 1000, text: '翻页乙。' })

  const found = await searchFrames(root, { query: '翻页', limit: 1, offset: 5, now: ts + 86400000 })
  assert.equal(found.rows.length, 0)
  assert.equal(found.total, 2)
  const text = renderArchive(found)
  assert.match(text, /这一页没有更多了：共 2 条/)
  assert.doesNotMatch(text, /档案里确实没有/)
})

test('maxLimit 是硬顶，limit 再大也只给这么多', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  for (let i = 1; i <= 5; i++) {
    await appendFrame(root, { sessionId: 's-cap', ts: ts + i * 1000, text: `海风第${i}次。` })
  }
  const found = await searchFrames(root, { query: '海风', limit: 50, maxLimit: 2, now: ts + 86400000 })
  assert.equal(found.rows.length, 2)
  assert.equal(found.limit, 2)
  assert.equal(found.total, 5)
})

test('自动房名重复时补序号，检索结果也念带序号的名字', async (t) => {
  const root = await tmpRoot(t)
  const day = Date.parse('2026-11-02T00:00:00+08:00')
  await appendFrame(root, { sessionId: 's-a', scene: 'desk', ts: day + 9 * 3600000, text: '甲房提过海风。' })
  await appendFrame(root, { sessionId: 's-b', scene: 'desk', ts: day + 10 * 3600000, text: '乙房也提过海风。' })

  const rooms = await roomTable(root)
  assert.equal(rooms.find((r) => r.sessionId === 's-a').name, '书房 · 11 月 2 日')
  assert.equal(rooms.find((r) => r.sessionId === 's-b').name, '书房 · 11 月 2 日 · 2')

  const found = await searchFrames(root, { query: '海风', maxLimit: 10, now: day + 86400000 })
  assert.equal(found.roomLabels['s-a'], '书房 · 11 月 2 日')
  assert.equal(found.roomLabels['s-b'], '书房 · 11 月 2 日 · 2')
  assert.match(renderArchive(found), /书房 · 11 月 2 日 · 2 还有 1 条/)
})

test('两间房改成同一个自定义名时，按名字找房会报歧义', async (t) => {
  const root = await tmpRoot(t)
  const day = Date.parse('2026-11-02T00:00:00+08:00')
  await appendFrame(root, { sessionId: 's-x', scene: 'desk', ts: day, text: '第一间。' })
  await appendFrame(root, { sessionId: 's-y', scene: 'private', ts: day + 1000, text: '第二间。' })
  await setRoomName(root, 's-x', '书房')
  await setRoomName(root, 's-y', '书房')

  const hit = await resolveRoomName(root, '书房')
  assert.equal(hit.ok, false)
  assert.match(hit.why, /对上了 2 间房/)
})

test('翻页按同样的分数顺序接着给，offset 不是随机重排', async (t) => {
  const root = await tmpRoot(t)
  const ts = Date.parse('2026-12-07T10:00:00+08:00')
  for (const [i, text] of ['翻页甲。', '翻页乙。', '翻页丙。'].entries()) {
    await appendFrame(root, { sessionId: 's-order', ts: ts + i * 1000, text })
  }
  const first = await searchFrames(root, { query: '翻页', limit: 1, now: ts + 86400000 })
  const second = await searchFrames(root, { query: '翻页', limit: 1, offset: 1, now: ts + 86400000 })
  const third = await searchFrames(root, { query: '翻页', limit: 1, offset: 2, now: ts + 86400000 })

  // 分数相同按时间从近到远：丙、乙、甲。
  assert.equal(first.rows[0].text, '翻页丙。')
  assert.equal(second.rows[0].text, '翻页乙。')
  assert.equal(third.rows[0].text, '翻页甲。')
})
