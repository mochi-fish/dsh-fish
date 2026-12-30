/**
 * deliver.test.mjs —— 她开口时那条消息怎么递进会话（2026-11-04，用户 m01112）。
 *
 * 三件事必须钉住，任何一件回退都会让「那句话又出现在对话框里」或「她根本没醒」：
 *
 *   1. **形状**：`role:'user'`、`source.kind` 是自己起的 `fish-wake`、自带唯一 id。
 *      来源名一变成 `user`，前端就画回用户气泡——这正是 0.8.5/0.8.6 两次没修好的地方。
 *   2. **正文是空的**：一个空格。正文一旦有字，她就会去解释「谁跟我说了这句话」。
 *   3. **投递后要 flush**：官方定时任务在 `followup()` 之后立刻 `ctx.sessions.flush()`，
 *      否则那张折叠条要等宿主下一拍自然落盘才出现，看着比旧气泡慢半拍。
 *      flush 失败本身不能把已经投递成功的那一轮判成失败。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  FISH_SOURCE_KIND,
  WAKE_NOTICE_EVENT,
  WAKE_PING,
  fishMessage,
  resolveLiveAgent,
  deliverWake,
  reviveIfBlank,
} from '../lib/deliver.js'
import { classifyMessage } from '../lib/turns.js'
import { noteScene, sceneOf } from '../lib/shared.js'

/** 假 sessionController：能给出 agent，也能不给。 */
function fakeSc({ agent, error } = {}) {
  return {
    resolveAgent: async () => (error ? { error } : { agent }),
  }
}

/** 假 agent：记下收到的东西，`session` 用来让 flush 有目标。 */
function fakeAgent(session = { id: 's' }) {
  const got = []
  return {
    got,
    session,
    followup(message) { got.push(message) },
  }
}

test('消息形状：user 角色 + 自有来源名 + 自带 id', () => {
  const a = fishMessage(' ', { rpcId: 'proactive-1' })
  assert.equal(a.role, 'user', '宿主只认 role=user 的消息才能开一轮')
  assert.equal(a.source.kind, FISH_SOURCE_KIND)
  assert.equal(a.source.kind, 'fish-wake')
  assert.notEqual(a.source.kind, 'user', '来源一旦是 user，前端就画成他打的字')
  assert.equal(a.source.rpcId, 'proactive-1')
  assert.ok(typeof a.id === 'string' && a.id.length > 10, '裸对象必须自带 id，否则两条会撞 already pending')
  assert.deepEqual(a.content, [{ type: 'text', text: ' ' }])

  const b = fishMessage()
  assert.notEqual(a.id, b.id, '两条消息的 id 不许重复')
  assert.equal(b.source.rpcId, undefined, '不传 rpcId 就不要凭空造一个')
})

test('正文是空的：她不该看见一句可被解读的话', () => {
  assert.equal(WAKE_PING.trim(), '', '投递信号不许带正文')
  assert.equal(fishMessage().content[0].text, WAKE_PING)
  // 显式传 null / undefined 也要落回空信号，不能变成字符串 "null"
  assert.equal(fishMessage(null).content[0].text, WAKE_PING)
  assert.equal(fishMessage(undefined).content[0].text, WAKE_PING)
})

test('仍不挂 form/summary：这一轮只给标题 label', () => {
  // 2026-11-05（用户 m02223）真机复核：叫醒消息是开启这一轮的那条，前端走
  // TurnTriggerNodeView，标题只看 source.kind；contextBody 的 notice 分支画的是
  // 轮内注入的上下文。2026-12-25（issue #281）：支持来源说明的前端会读
  // source.summary，但这次仍然决定不写它；form 依旧无效。
  const plain = fishMessage(WAKE_PING, { rpcId: 'wake-2' })
  assert.equal('form' in plain.source, false)
  assert.equal('summary' in plain.source, false)
  assert.deepEqual(Object.keys(plain.source).sort(), ['kind', 'rpcId'])
  assert.equal(plain.content[0].text, WAKE_PING)
})

test('label：只写这一轮怎么醒的，可选，去空白；没有就不写', () => {
  const a = fishMessage(WAKE_PING, { label: '  你手动叫醒了她 \n' })
  assert.equal(a.source.label, '你手动叫醒了她')
  assert.equal('summary' in a.source, false, '标题之外不写说明')
  assert.equal('form' in a.source, false)
  assert.deepEqual(Object.keys(a.source).sort(), ['kind', 'label'])
  assert.equal(a.content[0].text, WAKE_PING, 'label 不改正文')

  for (const label of [undefined, '', ' \n\t ']) {
    const m = fishMessage(WAKE_PING, { label })
    assert.equal('label' in m.source, false, '空 label 不该落字段')
    assert.deepEqual(Object.keys(m.source).sort(), ['kind'])
  }
})

test('来源名落在机器消息那一档：她自己醒来的话不算「他来过」', () => {
  assert.equal(classifyMessage({ source: { kind: FISH_SOURCE_KIND } }), 'context')
})

test('投递：走 followup，并立刻 flush 一次', async () => {
  const agent = fakeAgent({ id: 'session-1' })
  const flushed = []
  const ctx = { sessions: { flush: async (session) => { flushed.push(session); return true } } }

  const out = await deliverWake(ctx, fakeSc({ agent }), 'session-1', { rpcId: 'wake-1' })
  assert.deepEqual(out, { ok: true, via: 'followup' })
  assert.equal(agent.got.length, 1)
  assert.equal(agent.got[0].source.kind, FISH_SOURCE_KIND)
  assert.equal(agent.got[0].source.rpcId, 'wake-1')
  assert.equal(flushed.length, 1, 'followup 之后必须显式 flush，否则卡片要等宿主下一拍')
  assert.equal(flushed[0], agent.session, 'flush 的对象是 agent 上那条会话')
})

test('投递把 label 带进 source；正文仍是空白信号', async () => {
  const agent = fakeAgent({ id: 'session-1' })
  const out = await deliverWake({}, fakeSc({ agent }), 'session-1', { label: '翻一翻 B 站' })
  assert.equal(out.ok, true)
  assert.equal(agent.got.length, 1)
  assert.equal(agent.got[0].source.label, '翻一翻 B 站')
  assert.equal('summary' in agent.got[0].source, false)
  assert.equal(agent.got[0].content[0].text, WAKE_PING)
})

test('flush 抛错不影响投递结论：消息已经进了收件箱', async () => {
  const agent = fakeAgent()
  const why = []
  const ctx = { sessions: { flush: async () => { throw new Error('disk gone') } } }

  const out = await deliverWake(ctx, fakeSc({ agent }), 'session-1', { log: (a, b) => why.push([a, b]) })
  assert.equal(out.ok, true)
  assert.equal(agent.got.length, 1)
  assert.equal(why.length, 0, 'flush 自己抛错时静默处理，不要往日志里刷失败')
})

test('醒来轮通知：投递成功后、flush 前发一条冻结的只读快照（issue #310）', async () => {
  const agent = fakeAgent({ id: 'session-1' })
  const seen = []
  const ctx = {
    emit: (name, payload) => seen.push({ name, payload, frozen: Object.isFrozen(payload) }),
    sessions: { flush: async () => { seen.push({ name: 'flush' }); return true } },
  }
  const out = await deliverWake(ctx, fakeSc({ agent }), 'session-1', {
    rpcId: 'wake-9',
    noteCount: 2,
    anchorReview: true,
  })
  assert.equal(out.ok, true)
  assert.deepEqual(seen.map((x) => x.name), [WAKE_NOTICE_EVENT, 'flush'], '通知要在 flush 前发出')
  assert.equal(seen[0].frozen, true, '给监听器的载荷必须是冻结快照')
  assert.deepEqual(seen[0].payload, {
    sessionId: 'session-1',
    rpcId: 'wake-9',
    noteCount: 2,
    anchorReview: true,
  })
})

test('醒来轮通知：默认没有便条也没有锚点提醒，数字归一', async () => {
  const agent = fakeAgent()
  const seen = []
  const ctx = { emit: (name, payload) => seen.push(payload), sessions: { flush: async () => true } }
  await deliverWake(ctx, fakeSc({ agent }), 'session-2', { rpcId: 'wake-10' })
  assert.deepEqual(seen[0], { sessionId: 'session-2', rpcId: 'wake-10', noteCount: 0, anchorReview: false })
  await deliverWake(ctx, fakeSc({ agent }), 'session-2', { rpcId: 'wake-11', noteCount: -3, anchorReview: 'true' })
  assert.equal(seen[1].noteCount, 0)
  assert.equal(seen[1].anchorReview, false)
})

test('醒来轮通知：监听器抛错只记日志，不算投递失败', async () => {
  const agent = fakeAgent()
  const why = []
  const ctx = {
    emit: () => { throw new Error('listener exploded') },
    sessions: { flush: async () => true },
  }
  const out = await deliverWake(ctx, fakeSc({ agent }), 'session-1', {
    rpcId: 'wake-12',
    log: (a, b) => why.push([a, b]),
  })
  assert.equal(out.ok, true)
  assert.equal(agent.got.length, 1)
  assert.equal(why.length, 1)
  assert.equal(why[0][0], 'wake notice failed')
  assert.match(String(why[0][1]), /listener exploded/)
  assert.equal(why[0][1].length <= 160, true)
})

test('醒来轮通知：投递失败不发', async () => {
  const seen = []
  const out = await deliverWake(
    { emit: (name) => seen.push(name) },
    { resolveAgent: async () => { throw new Error('host down') } },
    'session-1',
  )
  assert.equal(out.ok, false)
  assert.equal(seen.length, 0)
})

test('宿主没给 sessions / 没给 agent.session：跳过 flush，照样算投递成功', async () => {
  const agent = fakeAgent(undefined)
  const out1 = await deliverWake({}, fakeSc({ agent }), 'session-1')
  assert.equal(out1.ok, true)
  assert.equal(agent.got.length, 1)

  const agent2 = fakeAgent()
  const out2 = await deliverWake({ sessions: {} }, fakeSc({ agent: agent2 }), 'session-1')
  assert.equal(out2.ok, true)
})

test('flush 说「没有监听参与」时留一条日志，但不算失败', async () => {
  const agent = fakeAgent()
  const why = []
  const ctx = { sessions: { flush: async () => false } }
  const out = await deliverWake(ctx, fakeSc({ agent }), 'session-1', { log: (a, b) => why.push([a, b]) })
  assert.equal(out.ok, true)
  assert.equal(why.length, 1)
  assert.match(String(why[0][1]), /监听/)
})

test('拿不到 agent 就不投：抛给人话，不让上层猜', async () => {
  await assert.rejects(
    () => resolveLiveAgent(fakeSc({ error: new Error('host down') }), 's1'),
    /host down/,
  )
  await assert.rejects(
    () => resolveLiveAgent({}, 's1'),
    /resolveAgent/,
  )
  await assert.rejects(
    () => resolveLiveAgent({ resolveAgent: async () => ({}) }, 's1'),
    /没把 agent 交出来/,
  )
})

test('投递失败：返回 ok:false 带上原因，且绝不回退到 sc.prompt', async () => {
  let promptCalls = 0
  const sc = {
    resolveAgent: async () => { throw new Error('主机没响应') },
    prompt: () => { promptCalls += 1; throw new Error('不该走到这里') },
  }
  const out = await deliverWake({}, sc, 'session-1')
  assert.equal(out.ok, false)
  assert.match(String(out.why), /主机没响应/)
  assert.equal(promptCalls, 0, '回退 sc.prompt 等于把这次修复悄悄撤回')
})

test('没有会话 id 直接拒绝，不去碰宿主', async () => {
  const agent = fakeAgent()
  const out = await deliverWake({}, fakeSc({ agent }), '')
  assert.equal(out.ok, false)
  assert.equal(agent.got.length, 0)
})

test('自醒投递：主人在书房会话里的自醒记成书房（issue #304）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-wake-scene-'))
  try {
    await writeFile(join(root, 'home.json'), JSON.stringify({ sessionId: 'session-issue304-home' }))
    const agent = fakeAgent({ id: 'session-issue304-home' })
    const out = await deliverWake({}, fakeSc({ agent }), 'session-issue304-home', { root, rpcId: 'wake-home' })
    assert.equal(out.ok, true)
    assert.equal(sceneOf(root, 'session-issue304-home'), 'desk', '没有 user/message，自醒也该知道这是书房')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('自醒投递：别的会话、channels 里的房间和上一轮群聊都不记成书房', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-wake-scene-'))
  try {
    await writeFile(join(root, 'home.json'), JSON.stringify({ sessionId: 'session-issue304-home-2' }))
    await writeFile(join(root, 'channels.json'), JSON.stringify({
      version: 1,
      list: [{ key: 'qq:group:1', scene: 'group', sessionId: 'session-issue304-group' }],
    }))
    const other = fakeAgent({ id: 'session-issue304-other' })
    await deliverWake({}, fakeSc({ agent: other }), 'session-issue304-other', { root })
    assert.equal(sceneOf(root, 'session-issue304-other'), '', '不在 home.json 里的会话不能靠自醒拿到书房')
    const group = fakeAgent({ id: 'session-issue304-group' })
    await deliverWake({}, fakeSc({ agent: group }), 'session-issue304-group', { root })
    assert.equal(sceneOf(root, 'session-issue304-group'), 'group', 'channels 里的群房也不能被改记成书房')
    noteScene('session-issue304-home-2', 'group')
    const home = fakeAgent({ id: 'session-issue304-home-2' })
    await deliverWake({}, fakeSc({ agent: home }), 'session-issue304-home-2', { root })
    assert.equal(sceneOf(root, 'session-issue304-home-2'), 'group', '上一轮明确是群聊时，不能因为叫醒而改口')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('自醒投递：channels 里登记过的会话即使是家也不记成书房', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-wake-scene-'))
  try {
    await writeFile(join(root, 'home.json'), JSON.stringify({ sessionId: 'session-issue304-home-3' }))
    await writeFile(join(root, 'channels.json'), JSON.stringify({
      version: 1,
      list: [{ key: 'qq:group:2', scene: 'group', sessionId: 'session-issue304-home-3' }],
    }))
    const agent = fakeAgent({ id: 'session-issue304-home-3' })
    await deliverWake({}, fakeSc({ agent }), 'session-issue304-home-3', { root })
    assert.equal(sceneOf(root, 'session-issue304-home-3'), 'group', '登记表里写的是群房，家也不能替它翻案')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

// ---- 退路不能再造空壳（2026-11-06 换房报告） ----
// 宿主 create 是「按 cwd 开一条」，不是「恢复这一条」：跑过 turn 的会话给不出来，
// 请求的 sessionId 被丢掉、换成新 id。以前三处退路都是裸 create，于是每递一次话
// 就多一条空壳（本机 52 条会话里 39 条是这么来的）。

test('reviveIfBlank：跑过 turn 的会话不新建，免得宿主另开一条空壳', async () => {
  let creates = 0
  const sc = {
    list: async () => ({ items: [{ sessionId: 's1', blank: false }] }),
    create: async () => { creates += 1; return { sessionId: 's1' } },
  }
  const logs = []
  const r = await reviveIfBlank(sc, 's1', 'C:\\her', (m) => logs.push(m))
  assert.equal(r.revived, false)
  assert.equal(r.reason, 'has-turns')
  assert.equal(creates, 0, '这一条已经跑过，create 只会换来一条新 id 的空壳')
  assert.ok(logs.some((m) => m.includes('跑过 turn')))
})

test('reviveIfBlank：宿主列表里没有 → 按原 id 新建', async () => {
  const seen = []
  const sc = {
    list: async () => ({ items: [] }),
    create: async (req) => { seen.push(req); return { sessionId: req.sessionId } },
  }
  const r = await reviveIfBlank(sc, 's1', 'C:\\her')
  assert.equal(r.revived, true)
  assert.equal(r.created, 's1')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].sessionId, 's1')
})

test('reviveIfBlank：还空着的会话可以按原 id 叫起来', async () => {
  const sc = {
    list: async () => ({ items: [{ sessionId: 's1', blank: true }] }),
    create: async (req) => ({ sessionId: req.sessionId }),
  }
  const r = await reviveIfBlank(sc, 's1', 'C:\\her')
  assert.equal(r.revived, true, '还没 turn/start，宿主的 claim 会复用原 id')
})

test('reviveIfBlank：宿主另开了别的 id → 判失败，别把空壳当成功', async () => {
  const sc = {
    list: async () => ({ items: [] }),
    create: async () => ({ sessionId: 'brand-new' }),
  }
  const logs = []
  const r = await reviveIfBlank(sc, 's1', 'C:\\her', (m) => logs.push(m))
  assert.equal(r.revived, false)
  assert.equal(r.reason, 'new-id')
  assert.equal(r.created, 'brand-new')
  assert.ok(logs.some((m) => m.includes('另开了 brand-new')))
})

test('reviveIfBlank：create 自己抛了就报失败，不往上冒', async () => {
  const sc = {
    list: async () => ({ items: [] }),
    create: async () => { throw new Error('host down') },
  }
  const r = await reviveIfBlank(sc, 's1', 'C:\\her')
  assert.equal(r.revived, false)
  assert.equal(r.reason, 'failed')
})
