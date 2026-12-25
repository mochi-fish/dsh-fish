/**
 * bridge-claim.test.mjs —— 桥显式点名认领（1.1.1）
 *
 * 三类桥（Derpyu520/qq-bridge、qq-bridge-plus、NoMindSama/qq-dsh-bridge 等）都自己
 * 建会话，cwd 不一定在 `~/.dsh-fish/home`。1.0.9 的「第一封外面来的信」看不见它们，
 * 身份段就永远挂不上。这里钉的是显式口子 `/claim` 的四道闸门与 /release 的边界。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { readFileSync, writeFileSync } from 'node:fs'

import {
  agentFor, bridgeAllowsKind, equipClaimed, isBridgeSessionId, rememberAgent, resetClaimWaiters,
  seedBridgeSessions, whenClaimed, whenHers,
} from '../lib/claim.js'
import { registerToolRestrict, isHerSessionId, rememberHerSession, resetHerSessions } from '../lib/restrict.js'
import { registerIdentity } from '../lib/identity.js'
import { claimBridgeSession, releaseBridgeSession, CLAIM_MAX_AGE_MS, bridgeRecordFile, bridgeSessions, readBridgeRecord, recordBridgeClaim } from '../lib/bridgeclaim.js'
import { normalizeConfig } from '../lib/settings.js'
import { paths } from '../lib/store.js'

function fakeCtx(live = []) {
  const listeners = new Map()
  return {
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, [])
      listeners.get(ev).push(fn)
      return () => {}
    },
    emit(ev, ...args) {
      for (const fn of listeners.get(ev) ?? []) fn(...args)
    },
    get(key) {
      if (key === 'agents') return { list: () => live }
      return undefined
    },
  }
}

function agentOf(sid, cwd, createdAt = Date.now()) {
  const calls = []
  const guards = []
  const sections = []
  const agent = {
    session: { header: { id: sid, cwd, createdAt } },
    ctx: {
      tools: {
        restrict: (filter) => { calls.push(filter); return () => {} },
        guard: (fn) => { guards.push(fn); return () => {} },
      },
      systemPrompt: { section: (o) => { sections.push(o); return () => {} }, context: (o) => { sections.push(o); return () => {} } },
      effect: () => {},
    },
  }
  return { agent, calls, guards, sections }
}

test('显式认领的账：agent 能按 id 找回，装备只跑一次', () => {
  resetClaimWaiters()
  const a = agentOf('session-claim-1', 'D:\\bridge\\room')
  rememberAgent('session-claim-1', a.agent)
  assert.equal(agentFor('session-claim-1'), a.agent)
  assert.equal(agentFor('claim-1'), a.agent, 'session- 前缀两边都能对上')

  let n = 0
  whenClaimed('claim-1', () => { n += 1 })
  whenClaimed('claim-1', () => { n += 10 })
  assert.equal(equipClaimed('claim-1'), 2)
  assert.equal(n, 11)
  assert.equal(equipClaimed('claim-1'), 0, '认过一次就清掉，不重复装备')

  // 显式认领的账不能被 whenHers 的自动路吃掉。
  let auto = 0
  whenHers('claim-2', 'D:\\fish\\home', () => { auto += 1 })
  whenClaimed('claim-2', () => { n += 100 })
  assert.equal(auto, 0)
  assert.equal(equipClaimed('claim-2'), 1)
  assert.equal(n, 111)
  resetClaimWaiters()
})

test('配置：bridge.dirs 去重去空、claim 只认 true、token 去空白', () => {
  const c = normalizeConfig({
    bridge: {
      port: 17800,
      dirs: [' D:\\bridge\\one ', 'd:\\bridge\\one', '', 42, 'D:\\bridge\\two'],
      claim: 'yes',
      token: '  s3cret  ',
    },
  })
  // 非字符串（42）直接被当成坏值丢掉，不写成 "42" 这种半截目录。
  assert.deepEqual(c.bridge.dirs, ['D:\\bridge\\one', 'D:\\bridge\\two'])
  assert.equal(c.bridge.claim, false, '字符串 yes 不算开，必须显式 true')
  assert.equal(c.bridge.token, 's3cret')
  assert.deepEqual(normalizeConfig({}).bridge, { port: 0, dirs: [], claim: false, token: '', ownerIds: [] })
})

test('bridge.dirs 里的会话：建时不挂，点名才挂身份并收窄', async (t) => {
  resetHerSessions()
  resetClaimWaiters()
  const root = await mkdtemp(join(tmpdir(), 'fish-bridge-claim-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const her = paths(root).herDir
  const bridgeDir = join(root, 'qq-bridge')
  const ctx = fakeCtx()
  registerToolRestrict(ctx, { root, herDir: her, log: () => {}, bridgeDirs: [bridgeDir] })
  registerIdentity(ctx, { root, herDir: her, log: () => {}, bridgeDirs: [bridgeDir] })

  const { agent, calls, guards, sections } = agentOf('session-qq-new-1', join(bridgeDir, 'room'))
  ctx.emit('agent/created', { agent })
  // 2026-12-06（用户 m01224）：建会话时仍然不收窄——目录只是登记条件；但会先遮一次
  // 我们自己的工具说明，别的会话不该念到她的家当。遮是 deny、不收 allow，两件事分开断言。
  assert.equal(calls.length, 1, '建会话时只遮工具说明，不收窄')
  assert.equal(calls[0].allow, undefined, '遮罩不许写 allow：还没认领，他就可能是本人')
  assert.ok(Array.isArray(calls[0].deny) && calls[0].deny.length > 0, '遮罩要给 deny 名单')
  assert.equal(sections.length, 0, '建会话时身份一段都不挂')

  const r = await claimBridgeSession({ root, sessionId: 'session-qq-new-1', herDir: her })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.code, 'ok')
  assert.equal(isHerSessionId('qq-new-1', her), true)
  assert.ok(calls.length >= 2, '认领后收一次工具面')
  assert.ok(guards.length >= 1, '认领后挂上兜底守卫')
  assert.ok(sections.length >= 7, `认领后补挂身份段（实挂 ${sections.length}）`)

  const again = await claimBridgeSession({ root, sessionId: 'session-qq-new-1', herDir: her })
  assert.equal(again.code, 'already', '同一条会话再点名一次是 already，不重复挂')

  const rec = readBridgeRecord(root)
  assert.equal(rec.sessions['qq-new-1'].via, 'claim')
  assert.ok(rec.sessions['qq-new-1'].claimedAt > 0)
  resetHerSessions()
  resetClaimWaiters()
})

test('不满足闸门的点名叫不动：不在这一趟 / 太旧 / 本来就在册', async (t) => {
  resetHerSessions()
  resetClaimWaiters()
  const root = await mkdtemp(join(tmpdir(), 'fish-bridge-gate-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const her = paths(root).herDir
  const ctx = fakeCtx()
  registerToolRestrict(ctx, { root, herDir: her, log: () => {}, bridgeDirs: [root] })
  registerIdentity(ctx, { root, herDir: her, log: () => {}, bridgeDirs: [root] })

  const missing = await claimBridgeSession({ root, sessionId: 'session-not-here-1', herDir: her })
  assert.equal(missing.code, 'not_live')

  const stale = agentOf('session-old-bridge-1', her, Date.now() - CLAIM_MAX_AGE_MS - 1)
  ctx.emit('agent/created', { agent: stale.agent })
  const tooOld = await claimBridgeSession({ root, sessionId: 'session-old-bridge-1', herDir: her })
  assert.equal(tooOld.code, 'too_old')
  assert.equal(isHerSessionId('old-1', her), false)

  const weird = await claimBridgeSession({ root, sessionId: '../etc/passwd', herDir: her })
  assert.equal(weird.code, 'unknown_session', '不是宿主形状的 id 直接拒')

  // release：拆身份段、摘台账；同一 agent 的工具面收不回来（文档写清）。
  const { agent, sections } = agentOf('session-qq-new-2', her)
  ctx.emit('agent/created', { agent })
  assert.equal((await claimBridgeSession({ root, sessionId: 'session-qq-new-2', herDir: her })).ok, true)
  const rel = await releaseBridgeSession({ root, sessionId: 'session-qq-new-2', herDir: her })
  assert.equal(rel.ok, true, JSON.stringify(rel))
  assert.ok(rel.removed >= 1, '身份段要拆掉')
  assert.equal(sections.length >= 7, true, '曾经挂过（挂的段数只增不减是宿主的 section 记录）')
  assert.equal(isHerSessionId('qq-new-2', her), false, '台账里摘掉了')
  resetHerSessions()
  resetClaimWaiters()
})

test('重启认回：/release 过的不灌回来，/claim 的 via 不被当成来信 kind（issue #213）', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fish-bridge-restore-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const file = bridgeRecordFile(root)

  // ① 自动认领那条路：via 就是真 kind，重启后照灌。
  assert.equal(recordBridgeClaim({ root, sessionId: 'session-auto-bridge-1', via: 'user' }), true)
  // ② /claim 那条路：说不出 kind，via 写 'claim'（老记录没有 kind 字段）。
  writeFileSync(file, JSON.stringify({
    version: 1,
    sessions: {
      ...readBridgeRecord(root).sessions,
      'explicit-bridge-2': { claimedAt: 1, via: 'claim', cwd: 'C:/x' },
      'released-bridge-3': { claimedAt: 1, via: 'user', releasedAt: 2 },
    },
  }, null, 2), 'utf8')

  const back = bridgeSessions(root)
  const byId = new Map(back.map((r) => [r.sessionId, r.kind]))
  assert.equal(byId.get('auto-bridge-1'), 'user', '自动认领的 kind 要原样带回来')
  assert.equal(byId.get('explicit-bridge-2'), '', '/claim 的 via 是路径不是 kind，按不限处理')
  assert.equal(byId.has('released-bridge-3'), false, '释放过的不许在重启时又变成她的')

  seedBridgeSessions(back)
  assert.equal(bridgeAllowsKind('auto-bridge-1', 'user'), true)
  assert.equal(bridgeAllowsKind('auto-bridge-1', 'plugin:other'), false, '自动认领仍然只放行当初那种 kind')
  assert.equal(bridgeAllowsKind('explicit-bridge-2', 'user'), true, '点名认领的会话不限 kind')
  assert.equal(isBridgeSessionId('released-bridge-3'), false)

  // ③ 重新认领会把旧的那笔释放作废：以后重启它又是她的。
  assert.equal(recordBridgeClaim({ root, sessionId: 'session-released-bridge-3', via: 'plugin:qq' }), true)
  assert.equal(Number(readBridgeRecord(root).sessions['released-bridge-3'].releasedAt), 0)
  assert.equal(bridgeSessions(root).some((r) => r.sessionId === 'released-bridge-3'), true)
})

test('冷恢复：bridge.json 已认领的会话在监听前活着，启动补扫补挂身份与工具面', async (t) => {
  resetHerSessions()
  resetClaimWaiters()
  const root = await mkdtemp(join(tmpdir(), 'fish-bridge-cold-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const her = paths(root).herDir
  const bridgeDir = join(root, 'qq-bridge')
  assert.equal(recordBridgeClaim({ root, sessionId: 'session-cold-bridge-1', via: 'user' }), true)

  // 启动时先把 bridge.json 的已认领会话灌回 claim 与她的会话台账（index.js 做的事）。
  const bridge = bridgeSessions(root)
  seedBridgeSessions(bridge)
  for (const rec of bridge) rememberHerSession(rec.sessionId, her)

  const { agent, calls, sections } = agentOf('session-cold-bridge-1', join(bridgeDir, 'room'))
  const ctx = fakeCtx([agent])
  registerToolRestrict(ctx, { root, herDir: her, log: () => {}, bridgeDirs: [bridgeDir] })
  registerIdentity(ctx, { root, herDir: her, log: () => {}, bridgeDirs: [bridgeDir] })

  assert.equal(isHerSessionId('cold-bridge-1', her), true, 'bridge.json 已认领的要进她的台账')
  assert.ok(calls.length >= 1, '启动补扫要收窄工具面')
  assert.ok(sections.length >= 7, `启动补扫要补挂身份段（实挂 ${sections.length}）`)
  resetHerSessions()
  resetClaimWaiters()
})

test('index 启动：bridge.json 的已认领会话在注册监听前就进她的台账', () => {
  const index = readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')
  const iSeed = index.indexOf('seedBridgeSessions(')
  const iRemember = index.indexOf('rememberHerSession(')
  const iRestrict = index.indexOf('registerToolRestrict(ctx')
  assert.ok(iSeed > 0 && iRemember > 0 && iRestrict > 0, '启动里要灌 bridge.json 并记进她的台账')
  assert.ok(iSeed < iRestrict && iRemember < iRestrict, '要在注册 agent/created 监听前完成')
})
