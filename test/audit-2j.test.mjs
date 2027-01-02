/**
 * audit-2j.test.mjs —— 审计批次 2J 回归：数值选择、预约提醒状态、留话回执与时区口径。
 *
 * 这些用例钉的是「状态在按点通知/改期/回执失败时是否还说真话」，
 * 以及时间窗、日期键、落点是否按配置时区算，而不是宿主本地时区。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { picked } from '../lib/askinchat.js'
import { makeAppointment, markNotified, moveAppointment, readAppointments, writeAppointments } from '../lib/appoint.js'
import { leaveLetter } from '../lib/letter.js'
import { normalizeConfig, inWindow, dateKey, wakeDayKey, wakeDayEnd, minutesToWindowEnd, wallTime } from '../lib/settings.js'
import { shouldLogSkip, wakeTimeLine, ensureSchedule, quietBrowse, lookBeforeWake } from '../lib/scheduler.js'
import { readEvents, writeConfig, paths } from '../lib/store.js'
import { postComment, postReply } from '../lib/comment.js'
import { runChecks } from '../lib/selfcheck.js'

async function withRoot(t) {
  const root = await mkdtemp(join(tmpdir(), 'fish-2j-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  return root
}

test('审计 G12-02：picked 保留宿主回传的数字下标，不先字符串化', () => {
  assert.equal(picked([{ id: 'ask-1', selected: [1] }], 'ask-1'), 1)
  assert.equal(picked([{ id: 'ask-1', selected: [{ value: 0 }] }], 'ask-1'), 0)
  // 手打/标签仍然是去掉首尾空白的字符串
  assert.equal(picked([{ id: 'ask-1', selected: [' 准了 '] }], 'ask-1'), '准了')
})

test('审计 G12-03：按时通知会清掉旧迟到分钟；改期也清掉', async (t) => {
  const root = await withRoot(t)
  const now = Date.parse('2026-11-11T09:00:00.000Z')
  const a = await makeAppointment(root, { what: '准时提醒', due: '2026-11-11', now })
  await markNotified(root, a.id, now + 3 * 3600_000, { lateMinutes: 180 })
  let row = (await readAppointments(root))[0]
  assert.equal(row.lateMinutes, 180)

  // 模拟「上一次迟到值还在、通知标记已清」的旧数据，再按点通知一次：旧值必须清掉。
  row.notifiedAt = null
  await writeAppointments(root, [row])
  assert.equal(await markNotified(root, a.id, now), true)
  row = (await readAppointments(root))[0]
  assert.equal(row.lateMinutes, null)

  const moved = await moveAppointment(root, { id: a.id, newDue: '2026-11-15', now: now + 48 * 3600_000 })
  assert.equal(moved.ok, true)
  row = (await readAppointments(root))[0]
  assert.equal(row.lateMinutes, null)
})

test('审计 G12-04：信箱刷新失败要如实说，不能回「已留。」', async (t) => {
  const root = await withRoot(t)
  // 把 inbox.md 做成目录，writeInboxFile 的原子改名会失败
  await mkdir(join(root, 'inbox.md'))
  const r = await leaveLetter(root, '留一句试试。')
  assert.equal(r.ok, true)
  assert.match(r.note, /信箱/)
  assert.ok(r.id)
  const { events } = await readEvents(root)
  assert.ok(events.some((e) => e.type === 'utterance'), '正文本身仍然记下了')
})

const SH_TZ = 'Asia/Shanghai'
const NY_TZ = 'America/New_York'
const cfgOf = (over = {}) => normalizeConfig({
  window: ['20:00', '02:00'],
  daily: { events: 4 },
  wakesPerDay: 4,
  chat: { timezone: SH_TZ },
  ...over,
})

test('审计 G30-01：日期键与时间窗按配置时区，不按宿主本地', () => {
  // 2026-12-18T02:30Z = 上海 10:30（12-18），纽约 12-17 21:30
  const at = Date.parse('2026-12-18T02:30:00.000Z')
  assert.equal(dateKey(at, SH_TZ), '2026-12-18')
  assert.equal(dateKey(at, NY_TZ), '2026-12-17')
  const sh = normalizeConfig({ window: ['08:00', '12:00'], chat: { timezone: SH_TZ } })
  const ny = normalizeConfig({ window: ['20:00', '23:00'], chat: { timezone: NY_TZ } })
  assert.equal(inWindow(sh, at), true)
  assert.equal(inWindow(ny, at), true)
  assert.equal(inWindow(ny, at) && inWindow(sh, at), true)
  const nyMorning = normalizeConfig({ window: ['08:00', '12:00'], chat: { timezone: NY_TZ } })
  assert.equal(inWindow(nyMorning, at), false, '同一时刻纽约夜里，不在纽约的早窗里')
})

test('审计 G30-01：跨零点日期键/结束时间/剩余时长用配置时区', () => {
  const atTail = Date.parse('2026-12-18T17:30:00.000Z') // 上海 12-19 01:30，属于 12-18 这夜
  const cfg = cfgOf()
  assert.equal(wakeDayKey(cfg, atTail), '2026-12-18')
  assert.equal(wakeDayEnd(cfg, '2026-12-18'), Date.parse('2026-12-18T18:00:00.000Z'), '上海 12-19 02:00')
  // 上海 01:30 → 02:00 还剩 30 分钟
  assert.equal(minutesToWindowEnd(cfg, atTail), 30)
  assert.equal(wallTime(2026, 12, 19, 120, SH_TZ), Date.parse('2026-12-18T18:00:00.000Z'))
})

test('审计 G30-01：跳过日志的整点键与叫醒落点用配置时区', async (t) => {
  const at = Date.parse('2026-12-18T17:30:00.000Z') // 上海 01:30
  assert.equal(
    shouldLogSkip('', '2026-12-18', at, '今日事件已满(4/4)', SH_TZ),
    '2026-12-18T1|今日事件已满(4/4)',
  )
  assert.match(wakeTimeLine(at, { timeZone: SH_TZ }), /01:30/)

  const root = await withRoot(t)
  const cfg = cfgOf({ window: ['20:00', '02:00'], chat: { timezone: SH_TZ } })
  const now = Date.parse('2026-12-18T12:30:00.000Z') // 上海 20:30
  const sched = await ensureSchedule(root, cfg, [], '2026-12-18', now)
  assert.ok(sched.at >= Date.parse('2026-12-18T12:00:00.000Z'), '不早于上海 20:00')
  assert.ok(sched.at <= Date.parse('2026-12-18T18:00:00.000Z'), '不晚于上海次日 02:00')
})

// 2027-01-02 用户截图反馈：宿主进程是 UTC、chat.timezone 设了上海时，
// 评论/上网/自检的时段都要按配置时区判，不能只因调用点只传了 window 就退回进程时区。
test('时区：评论时段按 chat.timezone 判（2027-01-02）', async (t) => {
  // 北京 21:55，对应 UTC 13:55；19:00–07:00 只在配置时区下算「在说话时段」。
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-18T13:55:00Z') })
  t.after(() => t.mock.timers.reset())
  const root = await withRoot(t)
  await mkdir(paths(root).root, { recursive: true })
  await writeConfig(normalizeConfig({
    chat: { timezone: SH_TZ },
    comment: { enabled: true, perDay: 1, replyPerDay: 1, replyToReplies: true, window: ['19:00', '07:00'] },
  }), root)

  const c = await postComment({ root, bvid: 'BV1', text: '你好' })
  assert.equal(c.ok, false)
  assert.doesNotMatch(c.why, /说话的时候/, '北京 21:55 不该被 UTC 钟面挡在评论时段外')
  assert.match(c.why, /没看/)

  const r = await postReply({ root, bvid: 'BV1', parentRpid: 1, text: '你好' })
  assert.equal(r.ok, false)
  assert.doesNotMatch(r.why, /说话的时候/)
})

test('时区：上网时段用 chat.timezone，不退回宿主进程时区（2027-01-02）', async (t) => {
  const root = await withRoot(t)
  const now = new Date('2026-12-18T13:55:00Z') // 上海 21:55
  const cfg = normalizeConfig({
    chat: { timezone: SH_TZ },
    browse: { enabled: true, perDay: 1, topN: 1, deepRead: 0, danmaku: 0, voices: false, window: ['19:00', '07:00'] },
  })
  const calls = []
  const client = new Proxy({}, {
    get: (_t, k) => (...a) => { calls.push(String(k)); return { ok: false, note: 'stub' } },
  })
  const q = await quietBrowse(root, { name: '测试' }, cfg, '2026-12-18', { client, now })
  assert.doesNotMatch(String(q.note), /上网时段/)
  const out = await lookBeforeWake(root, { name: '测试' }, cfg, '2026-12-18', { client, now, events: [] }, () => {})
  assert.ok(calls.length > 0, '上海 21:55 已经在上网时段内，应继续去取数')
  assert.equal(typeof out.text, 'string')
})

test('时区：自检的「现在在不在醒来时段里」按 chat.timezone 判（2027-01-02）', async (t) => {
  const root = await withRoot(t)
  const r = await runChecks({
    root,
    config: normalizeConfig({ window: ['19:00', '07:00'], chat: { timezone: SH_TZ } }),
    now: new Date('2026-12-18T13:55:00Z'),
    net: false,
  })
  const item = r.items.find((it) => it.id === 'window')
  assert.ok(item)
  assert.match(item.detail, /现在在里面/)
  assert.match(item.detail, /2026-12-18/)
})
