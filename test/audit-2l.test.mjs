/**
 * 审计 2L 回归（2026-12-18）：G16-01 回环限制、G16-05 本地日界、G16-09 日记时间意图。
 * 记忆后端的游标恢复/降级与 beforeMemoryStep 异常保护在 memory-provider.test.mjs 里。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { makeTrillionClient, readTrillionEndpoint } from '../lib/trillion-client.js'
import { searchDiary } from '../lib/recall.js'
import { writeDaily } from '../lib/store.js'
import { timeIntentOf } from '../lib/timeintent.js'

const timeintentUrl = new URL('../lib/timeintent.js', import.meta.url).href

test('G16-01：trillion 客户端拒绝非回环 origin，发现逻辑也不采用', async (t) => {
  let called = false
  assert.throws(
    () => makeTrillionClient({ origin: 'http://192.0.2.1:18787', fetchImpl: async () => { called = true; throw new Error('must not fetch') } }),
    (err) => err?.code === 'trillion_non_loopback',
  )
  assert.equal(called, false)
  for (const origin of ['http://127.0.0.1:18787', 'http://localhost:18787', 'http://[::1]:18787']) {
    assert.equal(makeTrillionClient({ origin, fetchImpl: async () => { throw new Error('no call') } }).origin, new URL(origin).origin)
  }

  const base = await mkdtemp(join(tmpdir(), 'fish-trillion-loopback-'))
  t.after(() => rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const state = join(base, 'state')
  await mkdir(join(state, 'instances'), { recursive: true })
  await writeFile(join(state, 'history-token'), 'tok\n')
  // 落入状态目录的非回环 origin 不能被采用
  await writeFile(join(state, 'proxy-origin'), JSON.stringify({ origin: 'http://example.com:18787' }))
  let ep = readTrillionEndpoint({ env: { TRILLION_HOME: base }, home: base })
  assert.equal(ep.origin, 'http://127.0.0.1:18787')
  assert.equal(ep.discovered, false)

  await writeFile(join(state, 'instances', 'bad.json'), JSON.stringify({ origin: 'http://example.com:18787', lane: 'dsh', startedAt: 10 }))
  ep = readTrillionEndpoint({ env: { TRILLION_HOME: base }, home: base })
  assert.equal(ep.origin, 'http://127.0.0.1:18787')
  await writeFile(join(state, 'instances', 'good.json'), JSON.stringify({ origin: 'http://127.0.0.1:19999', lane: 'dsh', startedAt: 20 }))
  ep = readTrillionEndpoint({ env: { TRILLION_HOME: base }, home: base })
  assert.equal(ep.origin, 'http://127.0.0.1:19999')
  assert.equal(ep.discovered, true)

  await writeFile(join(state, 'proxy-origin'), 'http://[::1]:18888/')
  await rm(join(state, 'instances'), { recursive: true, force: true })
  ep = readTrillionEndpoint({ env: { TRILLION_HOME: base }, home: base })
  assert.equal(ep.origin, 'http://[::1]:18888')
  assert.equal(ep.discovered, true)
})

test('G16-05：夏令时切换日按本地日历切天，不按固定 24h', () => {
  const script = `
    import { timeIntentOf } from ${JSON.stringify(timeintentUrl)};
    const now = Date.parse('2026-03-09T12:00:00-04:00');
    const all = timeIntentOf('昨天', { now });
    const afternoon = timeIntentOf('昨天下午', { now });
    const night = timeIntentOf('昨晚', { now });
    const three = timeIntentOf('三天前', { now });
    console.log(JSON.stringify({ all, afternoon, night, three }));
  `
  const out = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, TZ: 'America/New_York' }, encoding: 'utf8',
  })
  assert.equal(out.status, 0, out.stderr)
  const { all, afternoon, night, three } = JSON.parse(out.stdout)
  assert.equal(new Date(all.from).toISOString(), '2026-03-08T05:00:00.000Z')
  assert.equal(new Date(all.to).toISOString(), '2026-03-09T04:00:00.000Z', '3/8 只有 23 小时')
  // 3/8 凌晨 2 点已切夏令时：中午 12 点是 EDT（UTC 16 点），傍晚 18 点是 UTC 22 点
  assert.equal(new Date(afternoon.from).toISOString(), '2026-03-08T16:00:00.000Z')
  assert.equal(new Date(afternoon.to).toISOString(), '2026-03-08T22:00:00.000Z')
  assert.equal(new Date(night.from).toISOString(), '2026-03-08T22:00:00.000Z')
  assert.equal(new Date(night.to).toISOString(), '2026-03-09T04:00:00.000Z')
  assert.equal(new Date(three.from).toISOString(), '2026-03-06T05:00:00.000Z')
  assert.equal(new Date(three.to).toISOString(), '2026-03-07T05:00:00.000Z')
  // 在本机时区（非 DST 环境）普通日期仍正常
  const plain = timeIntentOf('昨天', { now: new Date(2026, 11, 18, 12).getTime() })
  assert.equal(new Date(plain.from).getDate(), 17)
})

test('G16-09：日记检索先摘时间词/方向词，再收窄日期', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fish-diary-time-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  await writeDaily('diaryDir', '2026-12-16', '今天也练琴了。', root)
  await writeDaily('diaryDir', '2026-12-17', '今天开会讨论了预算。', root)
  await writeDaily('diaryDir', '2026-12-18', '今天练琴练了两个小时。', root)
  const now = new Date(2026, 11, 18, 12, 0, 0).getTime()

  const yesterday = await searchDiary(root, '昨天', { now })
  assert.equal(yesterday.timeline, true)
  assert.deepEqual(yesterday.rows.map(r => r.date), ['2026-12-17'])

  const miss = await searchDiary(root, '今天 开会', { now })
  assert.equal(miss.rows.length, 0, '今天不该拿到昨天的开会')

  const hit = await searchDiary(root, '昨天 开会', { now })
  assert.deepEqual(hit.rows.map(r => r.date), ['2026-12-17'])

  const oldest = await searchDiary(root, '最早 练琴', { now })
  assert.deepEqual(oldest.rows.map(r => r.date), ['2026-12-16', '2026-12-18'])

  const morning = await searchDiary(root, '今天上午 练琴', { now })
  assert.deepEqual(morning.rows.map(r => r.date), ['2026-12-18'])
})
