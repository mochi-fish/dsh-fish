// @ts-check
/**
 * audit-2a-fixes.test.mjs —— 全量审计批次 2A（G05 数据层 P2）回归
 *
 * 覆盖：同机恢复云口令、新会话并发写 home、兜底备份 dataAt=0、
 * reset.json/retired 原子合并、reset-pending 的 arm 失败/跳过/半搬。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { collectBackup, restoreBackup } from '../lib/backup.js'
import { ensureTalkSession } from '../lib/home.js'
import { catchupDue } from '../lib/autobackup.js'
import { writeResetMark, readResetMark } from '../lib/reset.js'
import {
  armPending, attemptPending, readPending, pendingFile, clearPending,
} from '../lib/reset-pending.js'
import { paths } from '../lib/store.js'

async function tmpBox(prefix) {
  const box = await mkdtemp(join(tmpdir(), prefix))
  return box
}

function cleanupAfter(t, box) {
  t.after(async () => {
    await rm(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  })
}

test('2A G05-02：同机恢复把旧状态的云口令带回来，云口令从不进备份包', async (t) => {
  const box = await tmpBox('fish-a2a-cloud-')
  cleanupAfter(t, box)
  const root = join(box, 'dsh-fish')
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'events.jsonl'), '{"id":"ev_01J0000000000000000000000A","v":1,"type":"utterance","text":"在。","ts":"2026-12-17T00:00:00.000Z","day":1,"stage":1}\n')
  await writeFile(join(root, 'config.json'), '{}')
  const secret = '{"version":1,"key":"same-machine-secret"}'
  await writeFile(join(root, 'cloud-key.txt'), secret)

  const bundle = await collectBackup(root)
  assert.equal(bundle.files.some((f) => f.path === 'cloud-key.txt'), false, '云口令绝不能被装进备份包')

  const same = await restoreBackup(bundle, root)
  assert.equal(same.ok, true, same.why)
  assert.equal(same.keptCloudKey, true)
  assert.equal(await readFile(join(root, 'cloud-key.txt'), 'utf8'), secret, '同机恢复不能把正在用的云口令弄丢')

  const other = join(box, 'new-machine')
  await mkdir(other, { recursive: true })
  const fresh = await restoreBackup(bundle, other)
  assert.equal(fresh.ok, true, fresh.why)
  assert.equal(fresh.keptCloudKey, false)
  await assert.rejects(stat(join(other, 'cloud-key.txt')), { code: 'ENOENT' }, '换机恢复不能凭空带口令')
})

test('2A G05-03/04：新建会话期间别的写入不会被旧快照盖掉，旧会话字段不夹带进新局', async (t) => {
  const box = await tmpBox('fish-a2a-home-')
  cleanupAfter(t, box)
  const root = join(box, 'data')
  await mkdir(root, { recursive: true })
  const homePath = join(paths(root).root, 'home.json')
  await writeFile(homePath, JSON.stringify({
    wsId: 'ws-1',
    sessionId: 's-old',
    status: 'archived',
    archivedAt: '2026-01-01T00:00:00.000Z',
    roomTurns: 9,
    lastWords: '上一局的旧话',
    lastTurnAt: 123,
    pressureRoomIds: ['s-old'],
    pressureRoomLinks: ['link-old'],
  }, null, 2))

  const sessions = new Map([['ws-1', { id: 'ws-1', sessionIds: [], title: '大肥鱼的家' }]])
  const reg = {
    get: (id) => sessions.get(id) ?? null,
    list: () => [...sessions.values()],
  }
  let created = 0
  const ctx = {
    workspaceRegistry: reg,
    sessionController: {
      create: async () => {
        // 模拟建会话期间另一个入口往 home.json 写了时区（旧的整份覆盖会把它抹掉）。
        const cur = JSON.parse(await readFile(homePath, 'utf8'))
        await writeFile(homePath, JSON.stringify({ ...cur, timezone: 'Asia/Shanghai' }, null, 2))
        created += 1
        const id = 's-new'
        sessions.get('ws-1').sessionIds.unshift(id)
        return { sessionId: id }
      },
      list: async () => ({ items: [] }),
      rename: async () => {},
    },
    logger: { info() {}, warn() {}, error() {} },
    get(key) { return key === 'workspaceRegistry' ? reg : ctx[key] },
  }

  const r = await ensureTalkSession(ctx, { root, wsId: 'ws-1', force: true })
  assert.equal(r.ok, true, r.why)
  assert.equal(r.sessionId, 's-new')
  assert.equal(created, 1)
  const saved = JSON.parse(await readFile(homePath, 'utf8'))
  assert.equal(saved.sessionId, 's-new')
  assert.equal(saved.timezone, 'Asia/Shanghai', '建会话期间并发写入的时区不能被旧快照覆盖')
  assert.equal(saved.lastWords, undefined, '旧会话的旧话不该夹带进新局')
  assert.equal(saved.roomTurns, undefined, '新局轮数从零开始，不继承旧局轮数')
  assert.equal(saved.status, undefined)
  assert.equal(saved.archivedAt, undefined)
  assert.deepEqual(saved.pressureRoomIds, ['s-old', 's-new'], '压力房登记要保留旧 id 并加上新 id')
})

test('2A G05-06：events.jsonl 读不到（dataAt=0）时兜底备份仍该刷', () => {
  const latestAt = 1_000_000
  const now = new Date(latestAt + 40 * 60_000) // 超过 30 分钟节流窗
  const cfg = { backup: { enabled: true } }
  assert.equal(catchupDue(cfg, now, { latestAt, dataAt: 0 }).due, true, 'dataAt=0 是读不到库，不是「没有新东西」')
  // 正常有数据且比兜底旧：仍然不刷
  assert.equal(catchupDue(cfg, now, { latestAt, dataAt: latestAt - 1 }).due, false)
})

test('2A G05-07：并发写 reset.json 不丢更新', async (t) => {
  const box = await tmpBox('fish-a2a-resetmark-')
  cleanupAfter(t, box)
  const root = join(box, 'data')
  await mkdir(root, { recursive: true })
  await writeResetMark(root, { init: true })
  await Promise.all(Array.from({ length: 24 }, (_, i) => writeResetMark(root, { [`k${i}`]: i })))
  const mark = await readResetMark(root)
  assert.equal(mark?.init, true)
  for (let i = 0; i < 24; i++) assert.equal(mark?.[`k${i}`], i, `k${i} 丢了`)
})

test('2A G05-05/07/08：意向书写不进去要如实失败；clearPending 不碰别人的锁；半搬转 failed 且不自动重试', async (t) => {
  const box = await tmpBox('fish-a2a-pending-')
  cleanupAfter(t, box)
  const root = join(box, 'data')
  await mkdir(root, { recursive: true })
  const marker = join(box, 'pending.json')
  const prev = process.env.DSH_FISH_RESET_PENDING
  process.env.DSH_FISH_RESET_PENDING = marker
  t.after(() => {
    if (prev === undefined) delete process.env.DSH_FISH_RESET_PENDING
    else process.env.DSH_FISH_RESET_PENDING = prev
  })

  // 意向书的路径被目录占住：armPending 必须 ok:false，而不是假装排好了。
  await mkdir(marker)
  const bad = armPending({ root })
  assert.equal(bad.ok, false)
  assert.ok(String(bad.why ?? '').length > 0)
  await rm(marker, { recursive: true, force: true })

  // clearPending 只删意向书，别人的 .lock 不能跟着消失。
  const ok = armPending({ root })
  assert.equal(ok.ok, true)
  const lock = `${pendingFile()}.lock`
  await writeFile(lock, JSON.stringify({ pid: process.ppid, at: Date.now() }))
  clearPending()
  assert.equal(existsSync(marker), false)
  assert.equal(existsSync(lock), true, 'clearPending 不能删别人的锁')
  await rm(lock, { force: true })

  // 别家实例正拿着锁：跳过且意向书原样留着，不触发任何 reset。
  armPending({ root })
  await writeFile(lock, JSON.stringify({ pid: process.ppid, at: Date.now() }))
  let resetCalls = 0
  const skipped = await attemptPending({
    root,
    retryDelays: [0],
    reset: async () => { resetCalls += 1; return { ok: true, movedTo: '不该发生' } },
  })
  assert.equal(skipped.ok, true)
  assert.equal(skipped.skipped, true)
  assert.equal(skipped.code, 'locked')
  assert.equal(resetCalls, 0)
  assert.equal(readPending()?.phase, 'armed', '跳过时意向书必须还在')
  assert.equal(existsSync(lock), true, '跳过时不能删别人的锁')
  await rm(lock, { force: true })

  // 跨盘：复制已落盘但旧目录删不干净。必须只试一次、转 failed、不留在 armed 等下次自动重试。
  let calls = 0
  const movedTo = join(box, 'moved')
  const half = await attemptPending({
    root,
    retryDelays: [0, 0],
    reset: async () => {
      calls += 1
      return { ok: false, code: 'EXDEV_RM', why: '旧目录只删了一半', halfMoved: true, movedTo }
    },
  })
  assert.equal(calls, 1, '半搬不能进入重试循环')
  assert.equal(half.ok, false)
  assert.equal(half.pending, false)
  assert.equal(half.halfMoved, true)
  assert.equal(half.movedTo, movedTo)
  const m = readPending()
  assert.equal(m?.phase, 'failed')
  assert.equal(m?.lastRun?.halfMoved, true)
  assert.equal(m?.lastRun?.movedTo, movedTo)
  const again = await attemptPending({ root, reset: async () => { calls += 1; return { ok: true } } })
  assert.equal(again.code, 'failed')
  assert.equal(calls, 1, 'failed 后不再自动重试')
})
