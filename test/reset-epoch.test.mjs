/**
 * reset-epoch.test.mjs —— 重开一局之后，上一局的话不许漏进新一局（2026-12-01，外部反馈）
 *
 * 用户报的问题：点了「重开一局」，新鱼房间里还是能看到重开之前的几句对话。
 * 根因有两处：
 *   ① 交接页（buildHandoff）从 talk-recent.json 取原话时没有时间下限，旧档/恢复
 *      带回来的条目照摆；
 *   ② 旧的会话只是归档、没有删除，桥拿着老 sessionId 继续投、或者从「已归档」里
 *      放回来，它又被认成她的房间，新鱼一睁眼就在旧对话里。
 * 这一组守四件事：
 *   ① resetAll 成功后写下「这一局的第一天」；新 root 里没有旧事件；
 *   ② markRetired 去重、retiredSessionIds 读得回来；
 *   ③ 交接页只摆戳记之后的话；
 *   ④ 退役的会话不许再被认领；`retireHomeSessions` 会归档调用方额外给的 id。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { resetAll, resetEpoch, markRetired, retiredSessionIds, readResetMark } from '../lib/reset.js'
import { addExchange, recentExchanges } from '../lib/talkmem.js'
import { buildHandoff } from '../lib/handoff.js'
import { retireHomeSessions } from '../lib/retire.js'
import { claimSession, whenHers, setRetiredSessions, isRetiredSession } from '../lib/claim.js'

async function withRoot(fn) {
  const box = await mkdtemp(join(tmpdir(), 'fish-epoch-'))
  const root = join(box, 'home')
  await mkdir(root, { recursive: true })
  try { return await fn(root) } finally { await rm(box, { recursive: true, force: true }) }
}

test('resetAll 写下这一局的起点；新 root 里没有旧事件', () => withRoot(async (root) => {
  await mkdir(root, { recursive: true })
  await writeFile(join(root, 'events.jsonl'), '{"type":"utterance","text":"上一局的话"}\n', 'utf8')
  const r = await resetAll(root)
  assert.equal(r.ok, true)
  const mark = await readResetMark(root)
  assert.ok(mark, '新 root 里要有 reset.json')
  assert.ok(Number.isFinite(Date.parse(mark.at)), 'at 要是可解析的时间')
  assert.equal(mark.movedTo, r.movedTo)
  const epoch = await resetEpoch(root)
  assert.ok(epoch > 0)
  await assert.rejects(readFile(join(root, 'events.jsonl'), 'utf8'), /ENOENT/)
}))

test('老档没有戳记时 resetEpoch 是 0：不能因为升级就把旧话全藏了', () => withRoot(async (root) => {
  assert.equal(await resetEpoch(root), 0)
  assert.deepEqual(await retiredSessionIds(root), [])
}))

test('markRetired 去重、只留最后 500 条', () => withRoot(async (root) => {
  await mkdir(root, { recursive: true })
  await markRetired(root, ['s-1', 's-1', ' s-2 '])
  assert.deepEqual((await retiredSessionIds(root)).sort(), ['s-1', 's-2'])
  await markRetired(root, ['s-3'])
  assert.deepEqual((await retiredSessionIds(root)).sort(), ['s-1', 's-2', 's-3'])
  const many = Array.from({ length: 520 }, (_, i) => `bulk-${i}`)
  await markRetired(root, many)
  const ids = await retiredSessionIds(root)
  assert.equal(ids.length, 500, '上限 500')
  assert.equal(ids.at(-1), 'bulk-519', '留的是最新的')
}))

test('交接页只摆这一局开始之后的话', () => withRoot(async (root) => {
  const now = Date.now()
  await mkdir(root, { recursive: true })
  // 先写两条「上一局」的话，再钉下这一刻作为新一局的起点。
  await addExchange(root, { me: '重开之前那句', her: '嗯', now: now - 3_600_000 })
  await writeFile(join(root, 'reset.json'), JSON.stringify({ at: new Date(now).toISOString() }), 'utf8')
  await addExchange(root, { me: '重开之后那句', her: '在', now: now + 1000 })

  const kept = await recentExchanges(root, 5)
  assert.equal(kept.length, 2, '盘上两条都还在（不删）')
  const text = await buildHandoff(root, { turns: 2 })
  assert.match(text, /重开之后那句/)
  assert.doesNotMatch(text, /重开之前那句/, '上一局的原话不许再摆出来')
}))

test('没有戳记时交接页照旧摆（老档不受影响）', () => withRoot(async (root) => {
  await addExchange(root, { me: '老档里的一句', her: '嗯' })
  const text = await buildHandoff(root, { turns: 2 })
  assert.match(text, /老档里的一句/)
}))

test('退役的会话不许再认领；清空名单后照旧能认', () => withRoot(async (root) => {
  await mkdir(root, { recursive: true })
  let ran = 0
  const her = join(root, 'home')
  whenHers('session-old', her, () => { ran += 1 })
  setRetiredSessions(['session-old'])
  assert.equal(isRetiredSession('session-old'), true)
  assert.equal(claimSession('session-old', her, 'user'), false)
  assert.equal(ran, 0, '退役的会话不许跑装备回调')

  setRetiredSessions([])
  assert.equal(claimSession('session-old', her, 'user'), true)
  assert.equal(ran, 1)
  setRetiredSessions([])
}))

test('retireHomeSessions 把调用方额外给的 id 一起归档（群房 / 桥会话）', () => withRoot(async (root) => {
  await mkdir(root, { recursive: true })
  const calls = []
  const ctx = {
    get: (k) => (k === 'workspaceRegistry' ? {
      list: () => [],
      archiveSession: async (sid, opts) => { calls.push({ sid, opts }); return [] },
    } : null),
  }
  const out = await retireHomeSessions(ctx, { root, home: null, extra: ['s-group-1', 's-bridge-1', 's-group-1'] })
  assert.equal(out.ok, true)
  assert.deepEqual(out.archived.sort(), ['s-bridge-1', 's-group-1'])
  assert.equal(calls.length, 2, '重复的 id 只归档一次')
}))
test('重开一局把云备份口令也带回来（issue #213）', () => withRoot(async (root) => {
  await mkdir(root, { recursive: true })
  // 三把钥匙都在：B 站登录、设置、云备份口令。
  await writeFile(join(root, 'owner.json'), '{"mid":1}', 'utf8')
  await writeFile(join(root, 'config.json'), '{"wake":{}}', 'utf8')
  await writeFile(join(root, 'cloud-key.txt'), 'fake-passphrase-0000\n', 'utf8')
  const r = await resetAll(root)
  assert.equal(r.ok, true)
  // 漏了 cloud-key.txt 的那个版本，重开后自动备份会在解口令那一步静默失败。
  assert.equal(await readFile(join(root, 'cloud-key.txt'), 'utf8'), 'fake-passphrase-0000\n')
  assert.equal(await readFile(join(root, 'owner.json'), 'utf8'), '{"mid":1}')
}))
