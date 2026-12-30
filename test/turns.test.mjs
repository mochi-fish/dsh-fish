/**
 * turns.test.mjs —— 侧栏里直接跟她说话，也算一轮（issue #6）
 *
 * 这一组守五件事：
 *   ① 来源判据：真人打的（带 clientTimeZone）/ 桥接的（带 rpcId，可能没时区）/
 *      插件 prompt 的（wake-/say- 前缀、无时区）/ 宿主拼的上下文（kind 不是 user）
 *      分得清；
 *   ② 真机会话事件的形态能取到正文（content 数组里的 text 块）；
 *   ③ 她屋里那一轮的 turn/end 结账：turns +1、原话进 talkmem；
 *   ④ 不是她屋里、或者不是人打的，一律不涨轮数；
 *   ⑤ 满 rotateAfter 就换会话，事件流里留一条 meta。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  classifyMessage,
  messageText,
  assistantText,
  stripChannelNote,
  registerTurns,
  declareSource,
  clearDeclaredSources,
  testAnswerCredit,
  TURN_TEXT_MAX,
} from '../lib/turns.js'
import { ensureTalkSession, homeStatus } from '../lib/home.js'
import { renderArchive, searchFrames } from '../lib/archive.js'
import { appendEvent, readEvents, writeAtomic, paths, mutateJson } from '../lib/store.js'
import { recentExchanges } from '../lib/talkmem.js'
import { saveChannel } from '../lib/channels.js'
import { setWakeSection, getWakeSection, clearWakeSection } from '../lib/identity.js'
import { armHandoff, handoffArmed, handoffShown, handoffTextSync, markHandoffShown, resetHandoff } from '../lib/handoff.js'
import { deriveSelf, NAME_SET_PREFIX } from '../lib/derive.js'
import { forgetClaimed, markBridgeSession, setBridgeDirs } from '../lib/claim.js'
import { listUnclaimed } from '../lib/unclaimed.js'
import { clearHuman, flashFor } from '../lib/cue.js'
import { resetShown, shownKey } from '../lib/shown.js'
import { resetMatchState, shownToday } from '../lib/match.js'
import { primeLoops, resetLoopsCache } from '../lib/loops.js'
import { writeNotes } from '../lib/note.js'
import { heldThisTurn, resetPluginTools } from '../lib/plugin-tools.js'

const HER_SESSION = 's-her'
const pendingCallbacks = new Set()

async function tmpRoot(home = {}) {
  const root = await mkdtemp(join(tmpdir(), 'fish-turns-'))
  const seed = {
    wsId: 'ws-1',
    sessionId: HER_SESSION,
    createdAt: '2026-10-28T00:00:00.000Z',
    turns: 0,
    ...home,
  }
  await writeAtomic(join(paths(root).root, 'home.json'), JSON.stringify(seed, null, 2))
  return root
}

async function writeCfg(root, patch) {
  await writeAtomic(paths(root).config, JSON.stringify(patch, null, 2))
}

/** 假宿主：只要一条事件总线 + 会话服务 */
function fakeCtx() {
  const handlers = new Map()
  const created = []
  const renamed = []
  const prompted = []
  const ctx = {
    on(ev, fn) {
      const set = handlers.get(ev) ?? new Set()
      set.add(fn)
      handlers.set(ev, set)
      return () => set.delete(fn)
    },
    emit(ev, ...args) {
      const tasks = []
      for (const fn of handlers.get(ev) ?? []) {
        const task = fn(...args)
        if (task?.then) {
          pendingCallbacks.add(task)
          task.finally(() => pendingCallbacks.delete(task))
          tasks.push(task)
        }
      }
      return Promise.all(tasks)
    },
    sessionController: {
      async create() {
        const id = `s-new-${created.length + 1}`
        created.push(id)
        return { sessionId: id }
      },
      async rename(arg) {
        renamed.push(arg)
      },
      // 2026-10-31（issue #14 第二报）：轮换后要叫醒新会话。
      // 宿主这边要 list 判空、prompt 出声；两个都给出来，才走得到 markWoke。
      async list() {
        return { items: [{ sessionId: 's-new-1', blank: true }] }
      },
      async prompt(arg, signal) {
        if (!signal || typeof signal.throwIfAborted !== 'function') {
          // 真宿主这里会抛（issue #1），测试里也照着抛，免得漏传 signal 又悄悄通过
          throw new Error('Cannot read properties of undefined (reading \'throwIfAborted\')')
        }
        prompted.push(arg)
        return { ok: true }
      },
    },
    get: () => null,
  }
  return { ctx, created, renamed, prompted }
}

const session = (id = HER_SESSION) => ({ header: { id }, id })

/**
 * 带事件日志的会话（2026-12-04）：「这一轮调过几次工具」要按 session.eventAt 往下数，
 * 所以这条会话得能按序号回放这一轮的事件。
 */
function sessionWithLog(id, entries) {
  return { header: { id }, id, eventAt: (i) => entries[i] }
}

/** 真机形态：source 带 clientTimeZone —— 只有客户端亲手打的字才有 */
function humanMsg(text, extra = {}) {
  return {
    type: 'user/message',
    data: {
      id: `m-${Math.random().toString(36).slice(2)}`,
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'user', rpcId: 'rpc-aa1', clientTimeZone: 'Asia/Shanghai', ...extra },
    },
  }
}

/** 我们 prompt 进去的：kind 也是 user，但 rpcId 带前缀、没有时区 */
function pluginMsg(text) {
  return {
    type: 'user/message',
    data: {
      id: 'm-wake',
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'user', rpcId: 'wake-1234' },
    },
  }
}

const TURN_END = { type: 'turn/end' }

/**
 * 宿主里她自己说出口的话（2026-11-01）。
 * 真机形态见 dsh-agent-loop/lib/index.js:1098：
 *   { turn, step, message:{id,role:'assistant',content:[{type:'text'|'reasoning',text}]}, interrupted }
 */
function herMsg(blocks, extra = {}) {
  return {
    type: 'assistant/message',
    data: {
      turn: 1,
      step: 1,
      message: {
        id: extra.id ?? `a-${Math.random().toString(36).slice(2)}`,
        role: 'assistant',
        content: blocks,
      },
      ...extra,
    },
  }
}

// 全量跑时这个文件会和别的测试文件并行，CPU 一挤，3 秒就不够了
// （2026-10-28 全量回归里偶发超时，单跑必过）。放宽到 15 秒，只在真卡住时才失败。
async function waitFor(fn, timeout = 15000) {
  // 先让已投递的事件结账。轮数会比交接页的清理先落盘，不能拿前者当整轮结束。
  await Promise.all(pendingCallbacks)
  const t0 = Date.now()
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() - t0 > timeout) throw new Error('等超时了：条件一直没成立')
    await new Promise((r) => setTimeout(r, 10))
  }
}

/** 给异步结账留一点时间，再断言"确实没记" */
async function settled() {
  while (pendingCallbacks.size) await Promise.all([...pendingCallbacks])
  await new Promise((r) => setTimeout(r, 80))
}

test('人话读盘尚未完成时连续收到回复与两次结束：按原顺序结账，不丢原话或轮数', async (t) => {
  const fs = (await import('node:fs')).promises
  const root = await tmpRoot()
  const read = fs.readFile.bind(fs)
  let release
  const gate = new Promise((resolve) => { release = resolve })
  t.mock.method(fs, 'readFile', async (path, ...args) => {
    if (String(path) === join(root, 'home.json')) await gate
    return read(path, ...args)
  })
  const { ctx } = fakeCtx()
  const off = registerTurns(ctx, { root, log: () => {} })
  try {
    ctx.emit('session/event', session(), humanMsg('第一轮的问题'))
    ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '第一轮的回答。' }]))
    ctx.emit('session/event', session(), TURN_END)
    ctx.emit('session/event', session(), humanMsg('第二轮的问题'))
    ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '第二轮的回答。' }]))
    const done = ctx.emit('session/event', session(), TURN_END)
    release()
    await done
    assert.equal((await homeStatus(root)).turns, 2)
    const rows = await recentExchanges(root)
    assert.equal(rows.length, 2)
    assert.deepEqual(rows.map((r) => r.her).sort(), ['第一轮的回答。', '第二轮的回答。'].sort())
  } finally {
    release()
    await settled()
    off()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('连续两轮的提示各自结算，旧轮结束不清掉新轮命中，日上限计入本轮', async () => {
  const root = await tmpRoot()
  const { ctx } = fakeCtx()
  const off = registerTurns(ctx, { root, log: () => {} })
  const texts = ['我想学航海。', '我想看雪山。']
  const model = { beliefs: texts.map((text, i) => ({ text, topic: ['航海', '雪山'][i], status: 'active' })) }
  try {
    resetShown()
    resetMatchState()
    await writeNotes(root, [{ id: 'n1', text: '给航海图标上港口', status: 'open', created: new Date().toISOString() }])
    await primeLoops({ root })
    ctx.emit('session/event', session(), humanMsg('给航海图标上港口'))
    assert.match(flashFor(HER_SESSION, { root, model }), /我想学航海/)
    const first = ctx.emit('session/event', session(), TURN_END)
    assert.equal(flashFor(HER_SESSION, { root, model }), '')
    ctx.emit('session/event', session(), humanMsg('雪山'))
    assert.match(flashFor(HER_SESSION, { root, model }), /我想看雪山/)
    await first
    assert.equal(shownToday(Date.now(), root), 1)
    const shown = async () => (await readEvents(root)).events.filter(e => e.text.startsWith('cueshown:') && e.text.includes(' belief ')).map(e => e.text.split(' ').at(-1))
    assert.deepEqual(await shown(), [shownKey(texts[0])])
    await ctx.emit('session/event', session(), TURN_END)
    assert.deepEqual(await shown(), texts.map(shownKey))
    assert.equal(shownToday(Date.now(), root), 1)
  } finally {
    await settled()
    off()
    clearHuman(HER_SESSION)
    resetLoopsCache()
    resetShown()
    resetMatchState()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('来源判据：真人 / 插件 / 上下文 / 外渠道 分得清', () => {
  assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'uuid-1', clientTimeZone: 'Asia/Shanghai' } }), 'human')
  assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'wake-abc' } }), 'plugin')
  // 显式声明的桥目录里，桥直接 append 的 kind:user（无时区、无 rpcId）当成他。
  assert.equal(classifyMessage({ source: { kind: 'user' } }, { inBridgeDir: true }), 'human')
  assert.equal(classifyMessage({ source: { kind: 'user' } }), 'unknown')
  assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'say-abc' } }), 'plugin')
  assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'say-owner-abc' } }), 'plugin')
  assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'say-group-abc' } }), 'plugin')
  assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'say-guest-abc' } }), 'plugin')
  // 2026-11-06：换会话前问她留不留话那条也要认出来。原来 PLUGIN_RPC 漏了
  // carry，它掉进 unknown 分支——不进轮数（对），但每换一次会话就多一行
  // 「这条消息认不出来源」的日志。
  assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'carry-ask-1700000000000' } }), 'plugin')
  assert.equal(classifyMessage({ source: { kind: 'runtime-context' } }), 'context')
  assert.equal(classifyMessage({ source: { kind: 'skill-catalog' } }), 'context')
  assert.equal(classifyMessage({ source: { kind: 'plugin:hindsight' } }), 'context')
  assert.equal(classifyMessage({}), 'context')
  // 2026-11-08（用户转来的微信桥反馈）：桥走宿主 `sessionController.prompt()`
  // 时传不进 source，宿主把 kind 写死成 'user'；rpcId 是它唯一留下的记号。
  // 带 rpcId 的 user 消息就是「有人代他递话」——微信桥、别的桥都算。
  assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'uuid-2' } }), 'human')
  assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'wechat-1234' } }), 'human')
  // 真正认不出来源的只剩没 rpcId 的 append（possess.js 的交接句）
  assert.equal(classifyMessage({ source: { kind: 'user' } }), 'unknown')
  // 2026-12-14（用户 m01547；审计第 2 条）：她家目录不是来源声明——别的插件
  // 往她在的会话注入裸 kind:'user' 时仍要归 unknown，不能按 cwd 当成人。
  assert.equal(classifyMessage({ source: { kind: 'user' } }, { inHerHome: true }), 'unknown')
  // 2026-11-14（issue #136）：便条（sessionnote.js 的 appendNote）必须保留
  // kind:'user'，前端才画成用户气泡；来源靠 `fish:'note'` 认。它是插件投进去的
  // 话术，不是他来找过她——归 plugin，不涨轮数、不写 seen。
  assert.equal(classifyMessage({ source: { kind: 'user', fish: 'note' } }), 'plugin')
  // observe.js 的出门首轮也走 prompt，漏在名单外会掉进 unknown
  assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'outing-s-her-1700000000000' } }), 'plugin')

  // 2026-11-03（issue #18）：外渠道注入的消息是他打的字，不能当上下文吞掉。
  // 宿主的 v4 校验不限制 kind 取值（非空、≠'plugin' 即可），所以只能做机器侧黑名单：
  // 表里没有的 kind 一律当人，否则每接一个桥就漏一个。
  assert.equal(classifyMessage({ source: { kind: 'qq' } }), 'human')
  assert.equal(classifyMessage({ source: { kind: 'telegram' } }), 'human')
  assert.equal(classifyMessage({ source: { kind: 'some-future-bridge' } }), 'human')
  // 认得的机器侧 kind 仍要挡掉（schedule 另有 schedule.test.mjs 钉着）
  assert.equal(classifyMessage({ source: { kind: 'schedule' } }), 'context')
  assert.equal(classifyMessage({ source: { kind: 'system-prompt' } }), 'context')
  assert.equal(classifyMessage({ source: { kind: 'tool' } }), 'context')
  assert.equal(classifyMessage({ source: { kind: 'plugin:whatever' } }), 'context')
  // 2026-11-26（issue #180）：桥显式声明 bridge:true 的就是他的话，不必再靠 kind 猜。
  // 这条是「认领」与「记账」共用的契约：桥自己说这是转进来的，就算他来过。
  assert.equal(classifyMessage({ source: { kind: 'plugin:dsh-onebot', bridge: true } }), 'human')
  assert.equal(classifyMessage({ source: { kind: 'qq', bridge: true } }), 'human')
  // 但机器 kind 不从这道门回来：retry 与空 kind 都不算（同认领侧）。
  assert.equal(classifyMessage({ source: { kind: 'retry', bridge: true } }), 'context')
  assert.equal(classifyMessage({ source: { kind: '', bridge: true } }), 'context')

  // 2026-11-03（多间房）：群聊里的字不是"他来找过你"。
  // 桥注入时把场次写在 source.scene 上，判据在 kind 之后立刻认它——
  // 先于 human，否则群里几百句会把轮数与冷落检测一起冲掉。
  assert.equal(classifyMessage({ source: { kind: 'qq', scene: 'group' } }), 'group')
  assert.equal(classifyMessage({ source: { kind: 'user', scene: 'group' } }), 'group')
  // 私聊与书房仍算人：私聊就是"融合"那个选项，不能因为带 scene 就不算
  assert.equal(classifyMessage({ source: { kind: 'qq', scene: 'private' } }), 'human')
  assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'uuid-5', clientTimeZone: 'Asia/Shanghai', scene: 'desk' } }), 'human')

  // 2026-11-08（用户 m00394）：群里他本人说的那句。
  // 桥按 QQ 号判、给 owner:true；插件一个字都不猜（nickname 自由字符串，猜错比不写更糟）。
  // 它仍是 group 场次：进记忆，但不涨轮数、不写 seen——边界在 m00394 里点过名。
  assert.equal(classifyMessage({ source: { kind: 'qq', scene: 'group', owner: true } }), 'group-owner')
  // 标了 guest 的按外客走，owner 再多也不认——两句话打架时按更保守的那个
  assert.equal(classifyMessage({ source: { kind: 'qq', scene: 'group', owner: true, guest: true } }), 'group')
  // 只认布尔 true：字符串 'true' / 1 都不算，别让桥的宽松写法把她对主人的记忆写歪
  assert.equal(classifyMessage({ source: { kind: 'qq', scene: 'group', owner: 'true' } }), 'group')
  assert.equal(classifyMessage({ source: { kind: 'qq', scene: 'group', owner: 1 } }), 'group')
  // owner 只对 group 有意义：私聊本来就是人
  assert.equal(classifyMessage({ source: { kind: 'qq', scene: 'private', owner: true } }), 'human')
})

test('来源判据：桥先登记过的那一轮，按登记走（issue #96）', () => {
  // 2026-11-09（issue #96）：0.9.5 让「kind:user + rpcId」一律算人，可桥走
  // sessionController.prompt() 时 source 是宿主拼的，桥只能定 requestId。
  // 结果群里几百句、桥自己的定时提醒，全被算成他本人：涨轮数、换会话、
  // 记「他来过」、撤掉这一轮的叫醒。所以桥可以先把这一轮是什么登记进来。
  clearDeclaredSources()
  try {
    declareSource({ rpcId: 'bridge-g1', scene: 'group' })
    assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'bridge-g1' } }), 'group')
    declareSource({ rpcId: 'bridge-g2', scene: 'group', owner: true })
    assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'bridge-g2' } }), 'group-owner')
    declareSource({ rpcId: 'bridge-p1', scene: 'private' })
    assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'bridge-p1' } }), 'human')
    // 桥自己发起的轮次（定时提醒、转发）：不是人说的话
    // 2026-11-26（外部报告 m06323）：桥报了「谁说的」，却没报 scene。
    // 现场是「群聊记下来全是{T}说的」——只带 speakerName 的群消息落到 human，
    // 经 hearTurn 记成 heard（他说过的话）。报了别人、又不是 owner:true，就是别人在说话。
    declareSource({ rpcId: 'bridge-s1', speakerId: 'qq:7', speakerName: '张三' })
    assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'bridge-s1' } }), 'group')
    // 桥要是给他自己的消息也报 speaker，必须同时报 owner:true，否则会被当成别人。
    declareSource({ rpcId: 'bridge-s2', speakerId: 'qq:7', speakerName: '张三', owner: true })
    assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'bridge-s2' } }), 'human')
    // 什么都没报：还按他本人算，行为和以前一字不差。
    declareSource({ rpcId: 'bridge-s3' })
    assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'bridge-s3' } }), 'human')

    declareSource({ rpcId: 'bridge-t1', machine: true })
    assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'bridge-t1' } }), 'plugin')
    // 没登记的桥保持 0.9.5 的判法：带 rpcId 就是有人代他递话
    assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'bridge-unknown' } }), 'human')
    // 外客不必写在群聊里：私聊里的群友也不能算他
    assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'b-guest', guest: true } }), 'group')
    assert.equal(
      classifyMessage({ source: { kind: 'user', rpcId: 'b-pg', scene: 'private', guest: true } }),
      'group',
    )
    // 2026-11-13（外部反馈，QQ 真机）：桥给消息加的 rpcId 是 `sys-` 开头，而
    // PLUGIN_RPC 里也有 sys（0.9.1 加进去挡宿主机器回合）。先扫前缀的话，桥前一步
    // 刚登记的 rpcId 永远轮不到，那条消息连一行日志都没有地消失——既不算他来过，
    // 也不进 heard。登记比前缀窄（只有桥自己报上来的 id 才在里面），所以先看登记。
    assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'sys-qq-1' } }), 'plugin')
    declareSource({ rpcId: 'sys-qq-1', scene: 'private' })
    assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'sys-qq-1' } }), 'human')
    declareSource({ rpcId: 'sys-qq-2', scene: 'group' })
    assert.equal(classifyMessage({ source: { kind: 'user', rpcId: 'sys-qq-2' } }), 'group')
  } finally {
    clearDeclaredSources()
  }
})

test('来源判据：宿主拼的上下文和通知都不算人（2026-11-05）', () => {
  // 形状抄自宿主 0.2.2-rc.1 写 source 的地方
  for (const source of [
    { kind: 'time-context', form: 'snapshot', sections: [] },
    { kind: 'tmux-context', form: 'snapshot', sections: [] },
    { kind: 'model-selection', form: 'notice', summary: 'a → b' },
    { kind: 'tool-jobs', form: 'notice', summary: 'done' },
    { kind: 'plan-mode', form: 'notice', summary: 'on' },
    { kind: 'action-cards', form: 'notice', through: 1 },
    { kind: 'agent-instructions', form: 'instructions', changes: [] },
    { kind: 'session-reference', form: 'recall', version: 1, references: [] },
    { kind: 'skill-catalog', form: 'catalog', entries: [] },
    { kind: 'working-directory' },
    { kind: 'cordis-host-runner' },
    { kind: 'ptc-mode' },
    { kind: 'user-approval' },
    { kind: 'agent-message', form: 'relay', senderSessionId: 's-1' },
    { kind: 'compact-checkpoint' },
    { kind: 'goal' },
    { kind: 'team-message' },
    { kind: 'bili-humanism-post-viewing-question' },
    { kind: 'bili-humanism-personality-review' },
    { kind: 'bili-humanism-shadow-review' },
    // 这几种没有单列，只靠 form 挡住，钉一下
    { kind: 'subagent-settled', form: 'notice' },
    { kind: 'skill-invocation', form: 'instructions' },
    { kind: 'repeat-tool-reminder', form: 'notice' },
    { kind: 'tool-goal', form: 'notice' },
    { kind: 'webhook', form: 'notice' },
    // 2026-11-21（用户 m00612）：dsh-mnemon 的 runtime memory 注入漏网。
    // kind 固定，form 是 memory-snapshot；两个都要挡住。
    { kind: 'dsh-mnemon' },
    { kind: 'dsh-mnemon', form: 'memory-snapshot' },
    { kind: 'future-m', form: 'memory-snapshot' },
    { kind: 'future-t', form: 'time-context' },
    // 宿主以后加的新上下文：kind 没见过，但 form 认得
    { kind: 'future-a', form: 'snapshot' },
    { kind: 'future-b', form: 'notice' },
    { kind: 'future-c', form: 'catalog' },
    { kind: 'future-d', form: 'instructions' },
    { kind: 'future-e', form: 'recall' },
  ]) {
    assert.equal(classifyMessage({ source }), 'context', source.kind)
  }
  // 反过来：外渠道和人答的问题不能被这一条误伤（#18）
  assert.equal(classifyMessage({ source: { kind: 'qq' } }), 'human')
  assert.equal(classifyMessage({ source: { kind: 'qq', form: 'relay' } }), 'human')
  assert.equal(classifyMessage({ source: { kind: 'user-question-reply', callId: 'c-1', outcome: 'answered' } }), 'human')
})

test('宿主每轮的时间快照不涨轮数、不记他来过、不换房（2026-11-05）', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 3 }, memory: { hearEvery: 1 } })
    const { ctx, created } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      const timeContext = (text) => ({
        type: 'user/message',
        data: {
          id: `m-${Math.random().toString(36).slice(2)}`,
          role: 'user',
          content: [{ type: 'text', text }],
          source: { kind: 'time-context', form: 'snapshot', sections: [{ name: 'time-context', text }] },
        },
      })
      // 真机里认不出来源的 user（没有 rpcId），再加一条时间快照。
      // 她那条会话和别的会话里都会出现，两边都不能算他来过。
      for (let i = 0; i < 6; i += 1) {
        ctx.emit('session/event', session(), {
          type: 'user/message',
          data: { id: `im-${i}`, role: 'user', content: [{ type: 'text', text: `桥接 ${i}` }], source: { kind: 'user' } },
        })
        ctx.emit('session/event', session(), timeContext(`当前时间 12:0${i}`))
        ctx.emit('session/event', session('s-other'), timeContext(`当前时间 12:0${i}`))
        ctx.emit('session/event', session(), TURN_END)
        await settled()
      }

      assert.equal((await homeStatus(root)).turns, 0, '时间快照不是一轮人话')
      assert.equal((await homeStatus(root)).sessionId, HER_SESSION, '不能因为时间快照换房')
      assert.equal(created.length, 0, '不该建新会话')
      const { events } = await readEvents(root)
      assert.equal(events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length, 0, '不算他来过')
      assert.equal(events.filter((e) => e.type === 'heard').length, 0, '「当前时间」不是他说的话')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('人话后面跟时间快照：只算一轮，记的是人话（2026-11-05）', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { memory: { hearEvery: 1 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('今天想和你说说那部电影的结尾'))
      ctx.emit('session/event', session(), {
        type: 'user/message',
        data: { id: 'm-time', role: 'user', content: [{ type: 'text', text: '当前时间 12:00' }], source: { kind: 'time-context', form: 'snapshot', sections: [] } },
      })
      await settled()
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '好，我听着。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await homeStatus(root)).turns === 1)
      await settled()

      const { events } = await readEvents(root)
      assert.equal(events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length, 1, '他来过一次')
      const heard = events.filter((e) => e.type === 'heard')
      assert.ok(heard.length <= 1)
      for (const h of heard) assert.ok(!String(h.text).includes('当前时间'), '时间快照不进他说的话')
      const exchanges = await recentExchanges(root)
      assert.equal(exchanges.length, 1)
      assert.ok(!String(exchanges[0].me).includes('当前时间'), 'talkmem 里只有他的话')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('桥接消息带 rpcId 就算他来过，渠道提示不进记忆（2026-11-08）', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { memory: { hearEvery: 1 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      const note = '[渠道：微信] 你在和微信上的用户对话，对方在手机上，看不到这台电脑的屏幕和文件系统。'
      ctx.emit('session/event', session(), {
        type: 'user/message',
        data: {
          id: 'm-wechat-1',
          role: 'user',
          content: [{ type: 'text', text: `今晚想吃点什么，面条还是米饭\n\n${note}` }],
          // 宿主 prompt 写死 kind:'user'，桥只能留下 rpcId；这条以前会掉进 unknown
          source: { kind: 'user', rpcId: 'wechat-1234' },
        },
      })
      await settled()
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '面条吧。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await homeStatus(root)).turns === 1)
      await settled()

      const { events } = await readEvents(root)
      assert.equal(events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length, 1, '他来过一次')
      const heard = events.filter((e) => e.type === 'heard')
      assert.equal(heard.length, 1, '这一轮记一句原话')
      assert.equal(heard[0].text, '今晚想吃点什么，面条还是米饭')
      const exchanges = await recentExchanges(root)
      assert.equal(exchanges.length, 1)
      assert.equal(exchanges[0].me, '今晚想吃点什么，面条还是米饭', '渠道提示不进 talkmem')

      // 首条消息桥还会单独发一条只有提示的：裁完是空，不算他来过
      ctx.emit('session/event', session(), {
        type: 'user/message',
        data: { id: 'm-wechat-note', role: 'user', content: [{ type: 'text', text: note }], source: { kind: 'user', rpcId: 'wechat-note' } },
      })
      await settled()
      const after = await readEvents(root)
      assert.equal(after.events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length, 1, 'note-only 不再多记一条')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('桥用 plugin: 前缀 followup 的话：只认「认领它的那个 kind」（issue #180）', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { memory: { hearEvery: 1 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      const bridgeMsg = (text, id) => ({
        type: 'user/message',
        data: { id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'plugin:dsh-onebot' } },
      })
      // 没认领过：同一条来信只是 context，不算他来过（别的插件也这么投）。
      ctx.emit('session/event', session(), bridgeMsg('还没认领的一句', 'm-180-a'))
      await settled()
      assert.equal((await homeStatus(root)).turns, 0)
      assert.equal((await readEvents(root)).events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length, 0)

      // 认领之后，认领它的那个 kind 才算他的话：涨轮、写 seen、进 heard。
      markBridgeSession(HER_SESSION, 'plugin:dsh-onebot')
      ctx.emit('session/event', session(), bridgeMsg('今天下班路上看见一家新开的面馆，晚上想去试试', 'm-180-b'))
      await settled()
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '面条吧。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await homeStatus(root)).turns === 1)
      await settled()
      const after = await readEvents(root)
      assert.equal(after.events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length, 1, '他来过一次')
      assert.equal(after.events.filter((e) => e.type === 'heard').length, 1, '原话进 heard')

      // 同一条会话里别的插件投的消息仍不算人：只放行认领它的那个 kind。
      ctx.emit('session/event', session(), {
        type: 'user/message',
        data: { id: 'm-180-c', role: 'user', content: [{ type: 'text', text: '别的插件的一句话' }], source: { kind: 'plugin:hindsight' } },
      })
      await settled()
      assert.equal((await homeStatus(root)).turns, 1, '别的 plugin kind 不涨轮')
      const last = await readEvents(root)
      assert.equal(last.events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length, 1, '也不写 seen')
    } finally {
      off()
      // 别把 HER_SESSION 的认领账留给后面的用例：它会改变「是不是桥的房间」这条判据。
      forgetClaimed(HER_SESSION)
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('不带时区的 user 轮和叫醒轮不结账：她说的话不写成聊天行（2026-11-05）', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      const context = (id, source) => ({ type: 'user/message', data: { id, role: 'user', content: [{ type: 'text', text: '上下文' }], source } })
      ctx.emit('session/event', session(), { type: 'user/message', data: { id: 'im-1', role: 'user', content: [{ type: 'text', text: '桥接来的话' }], source: { kind: 'user' } } })
      ctx.emit('session/event', session(), context('t-1', { kind: 'time-context', form: 'snapshot', sections: [] }))
      await settled()
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '这句没有人在等。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await settled()

      ctx.emit('session/event', session(), context('w-1', { kind: 'fish-wake' }))
      ctx.emit('session/event', session(), context('c-1', { kind: 'compact-checkpoint' }))
      await settled()
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '醒来自己说的。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await settled()

      assert.equal((await homeStatus(root)).turns, 0)
      assert.deepEqual(await recentExchanges(root), [])
      const { events } = await readEvents(root)
      assert.equal(events.filter((e) => e.type === 'utterance').length, 0, '这两种轮都不写聊天行')
      assert.equal(events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length, 0)
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('正文提取：真机 content 数组、老宿主 data.text 都兜得住', () => {
  assert.equal(messageText({ content: [{ type: 'text', text: '今天想说什么' }] }), '今天想说什么')
  assert.equal(messageText({ content: [{ type: 'text', text: '一' }, { type: 'text', text: '二' }] }), '一\n二')
  assert.equal(messageText({ text: ' 就这么一句 ' }), ' 就这么一句 ')
  assert.equal(messageText({ content: '字符串正文' }), '字符串正文')
  assert.equal(messageText({ message: { content: '包了一层' } }), '包了一层')
  assert.equal(messageText({}), '')
  assert.equal(messageText(null), '')
})

test('渠道提示只从记账正文里裁掉，不碰真正的话（2026-11-08）', () => {
  const note = '[渠道：微信] 你在和微信上的用户对话，对方在手机上，看不到这台电脑的屏幕和文件系统。'
  assert.equal(stripChannelNote(`今晚吃什么\n\n${note}`), '今晚吃什么')
  assert.equal(stripChannelNote(`今晚吃什么\n\n${note}\n\n${note}`), '今晚吃什么')
  // 首条消息桥会单独再发一条只有提示的：不能当成「他来过」
  assert.equal(stripChannelNote(note), '')
  assert.equal(stripChannelNote('[Channel: WeChat] They are on a phone.'), '')
  // 不是独立段落、或不在末尾，就不动
  assert.equal(stripChannelNote('他说 [渠道：微信] 是桥的名字'), '他说 [渠道：微信] 是桥的名字')
  assert.equal(stripChannelNote(`${note}\n\n今晚吃什么`), `${note}\n\n今晚吃什么`)
  assert.equal(stripChannelNote(''), '')
  assert.equal(stripChannelNote(null), '')
})

test('她说出口的话：只收 text 块，reasoning 不算她说的话', () => {
  assert.equal(
    assistantText({ message: { content: [{ type: 'text', text: '我把窗开着吧。' }] } }),
    '我把窗开着吧。',
  )
  // 她脑子里的嘀咕不能进「上次我们说到这」——那不是她开口说的
  assert.equal(
    assistantText({
      message: {
        content: [
          { type: 'reasoning', text: '他心里大概是想让我问一句。' },
          { type: 'text', text: '外面下雨了吗？' },
        ],
      },
    }),
    '外面下雨了吗？',
  )
  assert.equal(
    assistantText({ message: { content: [{ type: 'text', text: '第一句' }, { type: 'text', text: '第二句' }] } }),
    '第一句\n第二句',
  )
  // 只有 reasoning 的一轮：她没说出口，取到空
  assert.equal(assistantText({ message: { content: [{ type: 'reasoning', text: '想想' }] } }), '')
  assert.equal(assistantText({ message: { content: '字符串兜底' } }), '字符串兜底')
  assert.equal(assistantText({}), '')
  assert.equal(assistantText(null), '')
})

test('她说出口的话：末尾那对「告别 + 应答」不算她说的（记录层清掉，打日志）', () => {
  const body = '这次没有一个人扛得住，只能全部一起重来。'
  const logs = []
  const said = assistantText(
    {
      message: {
        content: [
          {
            type: 'text',
            text: `${body}\n\n明天再和你玩吧，我得出门了\n\n好，那你先忙。回来再接着聊。`,
          },
        ],
      },
    },
    { log: (...args) => logs.push(args.join(' ')) },
  )
  assert.equal(said, body)
  assert.equal(logs.length, 1)
  assert.match(logs[0], /两个人的告别对白/)

  // 正常的两段收尾照旧一个字不动
  const normal = `${body}\n\n好了，你该走了。`
  assert.equal(
    assistantText({ message: { content: [{ type: 'text', text: normal }] } }, { log: () => {} }),
    normal,
  )
})

test('她自己接下去写「下一轮的时间头 + 整份提示词」，只留前面那句真话（记录层切掉，打日志）', () => {
  const say = '不是我懂。评论区最上面两条就在那儿。'
  const logs = []
  const raw = [
    say,
    '',
    'Time sampled while preparing turn 51, step 1: 2026-11-21T23:29:09+08:00[Asia/Shanghai]',
    'Browser time zone for this call: unavailable. Ask the user to clarify.',
    'Elapsed since the preceding model-visible message: 25m 20s.',
    '',
    '## 你是谁',
    '你是一个……',
    '## 现在',
  ].join('\n')
  const said = assistantText(
    { message: { content: [{ type: 'text', text: raw }] } },
    { log: (...args) => logs.push(args.join(' ')) },
  )
  assert.equal(said, say)
  assert.equal(logs.length, 1)
  assert.match(logs[0], /带回了宿主的时间头/)

  // 正常提到这几个词（不是行首结构）不许切
  const quoted = `${say}\n宿主注入的那行叫 Time sampled while preparing turn，我照着写就行。`
  assert.equal(
    assistantText({ message: { content: [{ type: 'text', text: quoted }] } }, { log: () => {} }),
    quoted,
  )
})

test('她屋里真人说一句 → turn/end 结账：turns +1、原话进 talkmem', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('今天外面下雨了'))
      // 等她那条人话把 pending 认下来（sinceId 记的是"这一轮开始前"的位置）
      await settled()
      await appendEvent({ type: 'utterance', text: '那我把窗开着' }, { day: 0, stage: 1, source: 'system' }, root)

      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await homeStatus(root)).turns === 1)

      const list = await recentExchanges(root)
      assert.equal(list.length, 1, '换会话时要搬的那几句里得有这一轮')
      assert.match(list[0].me, /今天外面下雨了/)
      assert.match(list[0].her, /那我把窗开着/, '她那一轮说的话要一起记下来')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('她在侧栏里说出口的话，也要进 talkmem（原来 her 永远是空的）', async () => {  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('外面下雨了吗'))
      // 等这一轮真的被认下来（seen 已写进事件流、pending 已建好）再发她的话。
      // 原来只给 80ms：Windows CI 上 onHuman 的读盘还没回来，assistant/message
      // 会按「没有 pending」被丢掉，her 就成了空串（2026-11-06 run 42235339312）。
      await waitFor(async () => {
        const { events } = await readEvents(root)
        return events.some((e) => e.type === 'meta' && String(e.text ?? '').startsWith('seen:'))
      })
      await settled()
      // 宿主把她说的话作为 assistant/message 追加进来（不是 events.jsonl）
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '下了，我把窗关上了。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await homeStatus(root)).turns === 1)

      const list = await recentExchanges(root)
      assert.equal(list.length, 1)
      assert.match(list[0].me, /外面下雨了吗/)
      assert.match(list[0].her, /下了，我把窗关上了/, '她说的原话要跟着这一轮一起存下来')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// issue #234（2026-12-11，作者 mxc881031）：她说「这个名字撤了」，要能在下一轮
// 的派生里真的把称呼清掉。只在真人开口的这一轮记；句式由 derive 把关。
test('她撤称呼 → 结账时落一条 owner-name-clear', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('你想好怎么叫我了吗'))
      await waitFor(async () => {
        const { events } = await readEvents(root)
        return events.some((e) => e.type === 'meta' && String(e.text ?? '').startsWith('seen:'))
      })
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '这个名字我撤了。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => {
        const { events } = await readEvents(root)
        return events.some((e) => e.type === 'meta' && String(e.text ?? '').startsWith('owner-name-clear:'))
      })
      // 结账还有后续（heard、派生、写盘）；等它跑完再拆根目录，别把尾巴带进下一个用例。
      await settled()
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('本轮 im_send 失败能证明说过的尝试，下一轮不能沿用这次回执', async () => {
  const root = await tmpRoot()
  const { ctx } = fakeCtx()
  const off = registerTurns(ctx, { root })
  try {
    await writeCfg(root, { archive: { enabled: false } })
    const ask = humanMsg('试了吗')
    const said = herMsg([{ type: 'text', text: '我又试了一次 im_send，没发出去。' }])
    const first = [
      { type: 'turn/start' }, ask,
      herMsg([{ type: 'tool-call', name: 'im_send', id: 'try', arguments: '{}' }]),
      { type: 'tool/result', data: { message: { toolCallId: 'try', isError: true } } },
      said,
    ]
    const s = sessionWithLog(HER_SESSION, first)
    for (const e of first) await ctx.emit('session/event', s, e)
    await ctx.emit('session/event', s, { type: 'turn/end', seq: first.length })
    const claims = async () => (await readEvents(root)).events.filter(e => e.type === 'meta' && /^claim:/.test(e.text))
    assert.equal((await claims()).length, 0)
    const next = [{ type: 'turn/start' }, humanMsg('现在呢'), said]
    const again = sessionWithLog(HER_SESSION, [...first, ...next])
    for (const e of next) await ctx.emit('session/event', again, e)
    await ctx.emit('session/event', again, { type: 'turn/end', seq: first.length + next.length })
    assert.match((await claims())[0].text, /unbacked 试 im_send$/)
  } finally {
    off()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('原文档案按调用编号核对行动，保留顺序，失败和没有回执都不记成做成', async () => {
  const root = await tmpRoot()
  const { ctx } = fakeCtx()
  const off = registerTurns(ctx, { root })
  try {
    await writeCfg(root, { archive: { enabled: true, provider: 'native' } })
    const call = (id, action = 'save') => ({ type: 'tool-call', name: 'her_make', id, arguments: JSON.stringify({ action }) })
    const receipt = (toolCallId, isError = false) => ({ type: 'tool/result', data: { message: { toolCallId, isError } } })
    const entries = [
      { type: 'turn/start' }, humanMsg('请收好木雕'),
      herMsg([call('empty'), call('saved'), call('list', 'list')]),
      receipt('saved'), receipt('empty'), receipt('list'),
      herMsg([{ type: 'tool-call', name: 'her_work', id: 'read', arguments: '{"id":"k-1-book"}' }]),
      receipt('read'),
      herMsg([call('error'), call('missing')]), receipt('error', true),
    ]
    const s = sessionWithLog(HER_SESSION, entries)
    for (const e of entries) await ctx.emit('session/event', s, e)
    const result = (session, callId, ok) => ctx.emit('tools/result', { agent: { session }, callId }, { isError: false, value: { ok } })
    await result(s, 'saved', true)
    await result(s, 'read', true)
    await result(s, 'empty', false)
    await result(session('other'), 'empty', true)
    await ctx.emit('session/event', s, { type: 'turn/end', seq: entries.length })
    const found = await searchFrames(root, { query: '木雕' })
    assert.deepEqual(found.rows[0].tools.map(t => [t.action, t.ok]), [
      ['save', false], ['save', true], ['save', false], ['save', null],
    ])
    assert.match(renderArchive(found, {}), /her_make save 失败；her_make save ok；her_make save 失败；her_make save 未确认/)
  } finally {
    off()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('回执没带编号时，本轮只剩一笔同名调用才配对', async () => {
  const root = await tmpRoot()
  const { ctx } = fakeCtx()
  const off = registerTurns(ctx, { root })
  try {
    await writeCfg(root, { archive: { enabled: true, provider: 'native' } })
    const call = { type: 'tool-call', name: 'her_make', id: 'only', arguments: JSON.stringify({ action: 'save' }) }
    const receipt = { type: 'tool/result', data: { message: { toolCallId: 'only', isError: false } } }
    const entries = [{ type: 'turn/start' }, humanMsg('请收好木雕'), herMsg([call]), receipt]
    const s = sessionWithLog(HER_SESSION, entries)
    for (const e of entries) await ctx.emit('session/event', s, e)
    await waitFor(async () => {
      const { events } = await readEvents(root)
      return events.some((e) => e.type === 'meta' && String(e.text ?? '').startsWith('seen:'))
    })
    await ctx.emit(
      'tools/pre-execute',
      { agent: { session: s }, callId: 'only', name: 'her_make', arguments: JSON.stringify({ action: 'save' }) },
      () => {},
    )
    await ctx.emit('tools/result', { agent: { session: s }, name: 'her_make' }, { isError: false, value: { ok: true } })
    await ctx.emit('session/event', s, { type: 'turn/end', seq: entries.length })
    const found = await searchFrames(root, { query: '请收好木雕' })
    assert.deepEqual(found.rows[0].tools.map(t => [t.action, t.ok]), [['save', true]])
  } finally {
    off()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('回执没带编号且本轮有两笔同名调用时不猜', async () => {
  const root = await tmpRoot()
  const { ctx } = fakeCtx()
  const off = registerTurns(ctx, { root })
  try {
    await writeCfg(root, { archive: { enabled: true, provider: 'native' } })
    const call = (id) => ({ type: 'tool-call', name: 'her_make', id, arguments: JSON.stringify({ action: 'save' }) })
    const receipt = (id) => ({ type: 'tool/result', data: { message: { toolCallId: id, isError: false } } })
    const entries = [
      { type: 'turn/start' }, humanMsg('请收好两件木雕'), herMsg([call('a'), call('b')]),
      receipt('a'), receipt('b'),
    ]
    const s = sessionWithLog(HER_SESSION, entries)
    for (const e of entries) await ctx.emit('session/event', s, e)
    await waitFor(async () => {
      const { events } = await readEvents(root)
      return events.some((e) => e.type === 'meta' && String(e.text ?? '').startsWith('seen:'))
    })
    for (const id of ['a', 'b']) {
      await ctx.emit(
        'tools/pre-execute',
        { agent: { session: s }, callId: id, name: 'her_make', arguments: JSON.stringify({ action: 'save' }) },
        () => {},
      )
    }
    await ctx.emit('tools/result', { agent: { session: s }, name: 'her_make' }, { isError: false, value: { ok: true } })
    await ctx.emit('session/event', s, { type: 'turn/end', seq: entries.length })
    const found = await searchFrames(root, { query: '请收好两件木雕' })
    assert.deepEqual(found.rows[0].tools.map(t => [t.action, t.ok]), [['save', null], ['save', null]])
  } finally {
    off()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('她说「查过了」而这一轮一个工具都没调 → 落一条 unchecked（阿留的请示，2026-12-04）', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      // 这一轮：turn/start → 她的话（没有 tool-call）→ turn/end
      const entries = [
        { type: 'turn/start' },
        { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '查过了，三个都能用。' }] } } },
      ]
      const s = sessionWithLog(HER_SESSION, entries)
      ctx.emit('session/event', s, humanMsg('那三个文件你都看过了吗'))
      await waitFor(async () => {
        const { events } = await readEvents(root)
        return events.some((e) => e.type === 'meta' && String(e.text ?? '').startsWith('seen:'))
      })
      ctx.emit('session/event', s, herMsg([{ type: 'text', text: '查过了，三个都能用。' }]))
      ctx.emit('session/event', s, { type: 'turn/end', seq: entries.length })
      await waitFor(async () => {
        const { events } = await readEvents(root)
        return events.find((e) => e.type === 'meta' && String(e.text ?? '').includes(' unchecked '))
      })
      const { events } = await readEvents(root)
      const line = events.find((e) => e.type === 'meta' && String(e.text ?? '').includes(' unchecked '))
      // 成长日在合成事件流里是数字（`claim:1`），真机是日期；两处都不该带宾语。
      assert.match(String(line.text), /^claim:\S+ unchecked 查过了$/)
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('她调过工具的那一轮说「查过了」→ 不落 unchecked（数的是宿主日志，不是她说的话）', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      const entries = [
        { type: 'turn/start' },
        {
          type: 'assistant/message',
          data: {
            message: {
              content: [
                { type: 'tool-call', toolName: 'grep', input: {} },
                { type: 'text', text: '查过了，三个都能用。' },
              ],
            },
          },
        },
      ]
      const s = sessionWithLog(HER_SESSION, entries)
      ctx.emit('session/event', s, humanMsg('那三个文件你都看过了吗'))
      await waitFor(async () => {
        const { events } = await readEvents(root)
        return events.some((e) => e.type === 'meta' && String(e.text ?? '').startsWith('seen:'))
      })
      ctx.emit('session/event', s, herMsg([{ type: 'text', text: '查过了，三个都能用。' }]))
      ctx.emit('session/event', s, { type: 'turn/end', seq: entries.length })
      // 等这一轮真的结完账（轮数涨了），再看有没有误记
      await waitFor(async () => (await homeStatus(root)).turns === 1)
      await settled()
      const { events } = await readEvents(root)
      assert.ok(!events.some((e) => String(e.text ?? '').includes(' unchecked ')), '调过工具就不该记')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('她在侧栏里说出口的拒绝，要补写成 uncommitted 事件（原来一个字节都不写）', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('方案A和B，你觉得呢'))
      await settled()
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '我拒绝B，因为A挺好。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await homeStatus(root)).turns === 1)

      const { events } = await readEvents(root)
      const said = events.filter((e) => e.type === 'utterance')
      assert.equal(said.length, 1, '这一轮她说的话要落进事件流')
      assert.match(said[0].text, /我拒绝B/)
      assert.deepEqual(said[0].flags, ['uncommitted'], '她没认领过，只留证')
      assert.equal(said[0].source, 'system', '这是插件补写的，不是她调工具写的')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('补写的 uncommitted 话只留证：不进信念、不覆盖自我叙述、不改称呼', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('在吗'))
      await settled()
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '我一直觉得你叫我小七就行。我拒绝这样。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await homeStatus(root)).turns === 1)

      const { events } = await readEvents(root)
      const m = deriveSelf(events)
      assert.equal(m.beliefs.length, 0, '没认领的话不该变成信念')
      assert.equal(m.name, null, '没认领的话不该改她怎么叫他')
      assert.equal(m.narrative, null, '没认领的话不该变成她对自己的说法')
      // 但拒绝计数要读到——这正是补写的理由
      assert.equal(m.facts.wont, 1, '「我拒绝」要能被拒绝判定看见')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 2026-11-02（用户 m01280）：侧栏聊天也是「他来过」，结账时要写一条 meta seen:。
// 以前只有 capture.js / say.js 写，于是纯聊天聊得再多，冷落检测也看不见。
test('在侧栏聊完一轮，要留下「他来过」的 seen 标记（冷落检测只认这个）', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('你在吗'))
      await settled()
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '在。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await homeStatus(root)).turns === 1)

      const { events } = await readEvents(root)
      const seen = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))
      assert.equal(seen.length, 1, '一轮只写一条，别每句话都写')
      assert.equal(seen[0].source, 'system', "source 必须是 system，写成 tool 会被 schema 拒掉")
      const at = Date.parse(String(seen[0].text).slice(5))
      assert.ok(Math.abs(Date.now() - at) < 60_000, 'seen 的时间要贴近现在')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('这一轮她已经调 growth_commit 认下的那句，不会因为补写又写一遍', async () => {  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('说说你的看法'))
      await settled()
      // 真机顺序：她先在同一个回合里调 growth_commit，事件先落盘；
      // 宿主随后把 assistant/message 推过来。
      await appendEvent(
        { type: 'utterance', text: '我拒绝B。' },
        { day: 1, stage: 1, source: 'tool' },
        root,
      )
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '我拒绝B。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await homeStatus(root)).turns === 1)

      const { events } = await readEvents(root)
      const same = events.filter((e) => e.type === 'utterance' && String(e.text).includes('我拒绝B'))
      assert.equal(same.length, 1, '同一句话不该留两条——会重复计数')
      assert.deepEqual(same[0].flags, [], '留下的应该是她自己认领的那条')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('同一条 assistant/message 重放两次，只记一次', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('你在想什么'))
      await settled()
      const one = herMsg([{ type: 'text', text: '想一件很久以前的事。' }], { id: 'a-dup' })
      ctx.emit('session/event', session(), one)
      ctx.emit('session/event', session(), one)
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await homeStatus(root)).turns === 1)

      const list = await recentExchanges(root)
      const hits = String(list[0].her).match(/很久以前/g) ?? []
      assert.equal(hits.length, 1, '同一个 message id 的重放不该记成两句')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('没有等结账的那一轮（唤醒轮）里她说的话，不算进「他来过」的那几轮', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      // 定时唤醒：只有她的话 + turn/end，没有人打的字
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '醒了，外面在下雨。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await settled()
      assert.equal((await homeStatus(root)).turns, 0)
      assert.deepEqual(await recentExchanges(root), [], '唤醒轮不该留下对话记录')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('插件自己 prompt 进去的消息不涨轮数（没有 clientTimeZone）', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), pluginMsg('深夜的唤醒'))
      ctx.emit('session/event', session(), TURN_END)
      await settled()
      assert.equal((await homeStatus(root)).turns, 0)
      assert.deepEqual(await recentExchanges(root), [])
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('桥登记成群聊之后，那几轮不涨轮数、不记「他来过」（issue #96）', async () => {
  const root = await tmpRoot({ chat: { rotateAfter: 3 }, memory: { hearEvery: 1 } })
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      clearDeclaredSources()
      // 桥这一轮要发什么，先说一声；然后照常走宿主的 prompt
      ctx.emit('dsh-fish/source', { rpcId: 'bridge-g1', scene: 'group' })
      ctx.emit('session/event', session(), {
        type: 'user/message',
        data: {
          id: 'm-bridge-1',
          role: 'user',
          content: [{ type: 'text', text: '（群聊 · 示例群 · im:group:10001）\n他说这句话挺有意思的' }],
          source: { kind: 'user', rpcId: 'bridge-g1' },
        },
      })
      ctx.emit('session/event', session(), TURN_END)
      await settled()
      assert.equal((await homeStatus(root)).turns, 0, '群聊不算他来找过她')
      const { events } = await readEvents(root)
      const seen = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))
      assert.equal(seen.length, 0, '不写「他来过」，冷落检测才不会被群消息冲掉')
    } finally {
      off()
      clearDeclaredSources()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('本机别的 DSH 会话里他说话，不算他来找过她（2026-11-11）', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session('s-other'), humanMsg('我在别的会话里说话'))
      ctx.emit('session/event', session('s-other'), TURN_END)
      await settled()
      assert.equal((await homeStatus(root)).turns, 0)
      // 2026-11-11（用户报「好几天没回她，为什么不算冷落」）：原先这里写 seen，
      // 于是他在本机跟别的 agent 说话也会把冷落钟清零。别的会话不是他的私聊房，
      // 不该算「他来找过她」——她没等到人，就得真记成没等到人。
      const { events } = await readEvents(root)
      const seen = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))
      assert.equal(seen.length, 0, '别的会话里说话，不替她记「他来过」')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 2026-11-11：收窄之后还要保证桥开的私聊房不被误伤——channels.json 里登记过
// 的会话，就是她和他的一间房，里面的动静照旧算「他来过了」。
test('桥登记过的房间（channels.json）里他说话，仍然算他来过', async () => {
  const root = await tmpRoot()
  try {
    await saveChannel(root, { channel: 'qq:dm:10001', scene: 'private', sessionId: 's-qq-room' })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session('s-qq-room'), humanMsg('在私聊房里说句话'))
      ctx.emit('session/event', session('s-qq-room'), TURN_END)
      await settled()
      assert.equal((await homeStatus(root)).turns, 0, '房间不是她的家，轮数照旧不涨')
      const { events } = await readEvents(root)
      const seen = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))
      assert.equal(seen.length, 1, '登记过的私聊房算他来找过她')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 宿主 0.2.2-rc.2：客户端里他亲手点出来、但 kind 不是 'user' 的两种消息。
// 形状照宿主源码手写（dsh-api-session-controller 的 prompt()：content 为空时
// kind 写成 'retry'；dsh-user-questions 的 answer()：kind 'user-question-reply'）。
/** 一轮失败后点「继续」：正文是空的 */
function retryMsg(extra = {}) {
  return {
    type: 'user/message',
    data: {
      id: `m-${Math.random().toString(36).slice(2)}`,
      role: 'user',
      content: [],
      source: { kind: 'retry', rpcId: 'rpc-retry-1', clientTimeZone: 'Asia/Shanghai', ...extra },
    },
  }
}

/** 答了一张问题卡：没有 rpcId，也没有时区 */
function questionReplyMsg() {
  return {
    type: 'user/message',
    data: {
      id: `m-${Math.random().toString(36).slice(2)}`,
      role: 'user',
      content: [{
        type: 'text',
        text: JSON.stringify({ kind: 'answer_to_pending_question', tool: 'ask_user_question', callId: 'call-1' }),
      }],
      source: { kind: 'user-question-reply', callId: 'call-1', outcome: 'answered' },
    },
  }
}

const seenCount = async (root) => {
  const { events } = await readEvents(root)
  return events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length
}

// 别的会话里桌面打字从 2026-11-11 起不算「他来找过她」，但那个判断只认 kind 'user'。
// 「继续」和问题卡的回答被当成桥注入的消息，在取正文之前就写了 seen：
// 他在任何别的会话里点一下「继续」，她的冷落钟就清零。
test('本机别的 DSH 会话里点「继续」（kind retry，空正文），不算他来找过她', async () => {
  for (const [name, msg] of [
    ['带时区', retryMsg()],
    ['不带时区', retryMsg({ clientTimeZone: undefined })],
  ]) {
    const root = await tmpRoot()
    try {
      const { ctx } = fakeCtx()
      const logs = []
      const off = registerTurns(ctx, { root, log: (...a) => logs.push(a.join(' ')) })
      try {
        assert.equal(classifyMessage(msg.data), 'human', '判法没变：在她自己的房间里它仍是他动的手')
        ctx.emit('session/event', session('s-other'), msg)
        ctx.emit('session/event', session('s-other'), TURN_END)
        await settled()
        assert.equal(await seenCount(root), 0, `${name}：别的会话里点「继续」，不替她记「他来过」`)
        assert.equal((await homeStatus(root)).turns, 0)
        assert.deepEqual(logs, [], `${name}：也不打「只记他来过」那行日志`)
      } finally {
        off()
      }
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
    }
  }
})

test('本机别的 DSH 会话里答一张问题卡（kind user-question-reply），不算他来找过她', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session('s-other'), questionReplyMsg())
      ctx.emit('session/event', session('s-other'), TURN_END)
      await settled()
      assert.equal(await seenCount(root), 0, '别的会话里答卡，不替她记「他来过」')
      assert.equal((await homeStatus(root)).turns, 0)
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('桥登记过的房间里点「继续」、答问题卡，仍然算他来过', async () => {
  for (const make of [retryMsg, questionReplyMsg]) {
    const root = await tmpRoot()
    try {
      await saveChannel(root, { channel: 'qq:dm:10001', scene: 'private', sessionId: 's-qq-room' })
      const { ctx } = fakeCtx()
      const off = registerTurns(ctx, { root, log: () => {} })
      try {
        ctx.emit('session/event', session('s-qq-room'), make())
        ctx.emit('session/event', session('s-qq-room'), TURN_END)
        await settled()
        assert.equal(await seenCount(root), 1, '登记过的私聊房是她的房间，照旧')
        assert.equal((await homeStatus(root)).turns, 0, '房间不是她的家，轮数照旧不涨')
      } finally {
        off()
      }
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
    }
  }
})

test('她的家里：答问题卡照旧算一轮；点「继续」正文是空的，照旧不记', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), retryMsg())
      ctx.emit('session/event', session(), TURN_END)
      await settled()
      assert.equal(await seenCount(root), 0, '空正文的「继续」在她家里本来就不写 seen')
      assert.equal((await homeStatus(root)).turns, 0)

      ctx.emit('session/event', session(), questionReplyMsg())
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await homeStatus(root)).turns === 1)
      assert.equal(await seenCount(root), 1, '她家里答卡：他来过')
      assert.equal((await homeStatus(root)).turns, 1, '也照旧涨一轮')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 2026-11-03（github:ssamurias/dsh-fish#18）：QQ 桥之类外渠道注进来的消息，
// source.kind 不是 'user'，原来第一道判据就当 context 吞掉——turns 恒为 1、
// heard 只有一条、冷落检测到点就误记。判据改成机器黑名单后，这条路要真的通。
test('外渠道（qq）注入的消息：算他来过，但不冒充她屋里那一轮', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      // 桥自己建的会话，不是 home.json 那条
      const qqMsg = {
        type: 'user/message',
        data: {
          id: 'qq-1',
          role: 'user',
          content: [{ type: 'text', text: '在 qq 上跟你说句话' }],
          source: { kind: 'qq' },
        },
      }
      ctx.emit('session/event', session('s-qq'), qqMsg)
      ctx.emit('session/event', session('s-qq'), TURN_END)
      await settled()

      // 屋子不动、轮数不涨：那是她的家事，外渠道不该改
      assert.equal((await homeStatus(root)).turns, 0, '外渠道不涨轮数——轮数是「她屋里聊了几轮」')
      assert.equal((await homeStatus(root)).sessionId, HER_SESSION, '别把她的家搬到 qq 那条会话里')
      assert.deepEqual(await recentExchanges(root), [], '外渠道的话不进 talkmem')

      // 但「他来过」必须记上，否则冷落检测是瞎的
      const { events } = await readEvents(root)
      const seen = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))
      assert.equal(seen.length, 1, '外渠道说话也要留一条 seen:，这是冷落检测唯一的证据')
      assert.equal(seen[0].source, 'system')
      const at = Date.parse(String(seen[0].text).slice(5))
      assert.ok(Math.abs(Date.now() - at) < 60_000, 'seen 的时间要贴近现在')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('群聊里的话：既不算他来过，也不进这一轮', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      const groupMsg = {
        type: 'user/message',
        data: {
          id: 'g-1',
          role: 'user',
          content: [{ type: 'text', text: '群里有人说了句话' }],
          // 桥注入时把场次写在 source 上（docs/桥接契约.md §7.2 第 1 条）
          source: { kind: 'qq', scene: 'group' },
        },
      }
      ctx.emit('session/event', session('s-group'), groupMsg)
      ctx.emit('session/event', session('s-group'), TURN_END)
      await settled()

      assert.equal((await homeStatus(root)).turns, 0, '群聊不涨轮数')
      const { events } = await readEvents(root)
      const seen = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))
      // 这条是这轮改动里最容易被改坏的一条：群里一天几百句，
      // 只要有一句写了 seen，他一周不露面面板还显示「今天聊过」，冷落检测就废了。
      assert.equal(seen.length, 0, '群里的话不算他来找过你——一条 seen 都不能写')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('认识不出来的来源，日志里要留一行（别静默丢消息）', async () => {
  const root = await tmpRoot()
  const lines = []
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: (...a) => lines.push(a.join(' ')) })
    try {
      const mystery = {
        type: 'user/message',
        data: {
          id: 'm-1',
          role: 'user',
          content: [{ type: 'text', text: '不知道谁发的' }],
          // kind='user' 但既没有时区也没有 rpcId：只剩 fish 自己 append 的交接句/便条
          source: { kind: 'user' },
        },
      }
      ctx.emit('session/event', session(), mystery)
      await settled()
      assert.equal((await homeStatus(root)).turns, 0)
      assert.ok(
        lines.some((l) => l.includes('认不出来源')),
        '认不出来源时必须留一行日志，否则用户只能去读源码才知道哪一步断了（issue #18 现场就是这样）',
      )
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('外渠道连着说三句：seen 只写一条，日志也只打一行（别刷屏）', async () => {
  const root = await tmpRoot()
  const lines = []
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: (...a) => lines.push(a.join(' ')) })
    try {
      const say = (n) => ({
        type: 'user/message',
        data: {
          id: `qq-${n}`,
          role: 'user',
          content: [{ type: 'text', text: `第 ${n} 句` }],
          source: { kind: 'qq' },
        },
      })
      for (const n of [1, 2, 3]) {
        ctx.emit('session/event', session('s-qq'), say(n))
        ctx.emit('session/event', session('s-qq'), TURN_END)
      }
      await settled()

      const { events } = await readEvents(root)
      const seen = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))
      assert.equal(seen.length, 1, '同一分钟里连说几句只写一条 seen')

      // 2026-11-04（用户 m02556）：日志以前写在这个 if 外面，于是三句就是三行。
      // 日志重复到看不出哪条是真的，等于这条日志白写。
      const about = lines.filter((l) => l.includes('认识的会话之外的动静'))
      assert.equal(about.length, 1, '同一分钟里连说几句只该打一行日志，不能刷屏')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('认不出来源：同一个 kind 连着丢十条，日志也只留一行', async () => {
  const root = await tmpRoot()
  const lines = []
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: (...a) => lines.push(a.join(' ')) })
    try {
      const mystery = (n) => ({
        type: 'user/message',
        data: {
          id: `m-${n}`,
          role: 'user',
          content: [{ type: 'text', text: `不知道谁发的 ${n}` }],
          source: { kind: 'user' },
        },
      })
      for (let n = 0; n < 10; n += 1) ctx.emit('session/event', session(), mystery(n))
      await settled()

      const about = lines.filter((l) => l.includes('认不出来源'))
      assert.equal(about.length, 1, '同一个 kind 十分钟之内只打一行，免得把日志淹掉')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('插件用自定义 kind 注入（万卷的 wanjuan-nudge）：判据不动，但日志要留一行', async () => {
  // 2026-11-20（万卷/识海适配）。万卷的 80% 水位提醒带 `source.kind:'wanjuan-nudge'`，
  // 两张表都没它，兜底当人——这条判据是 #18 定下的方向，不能为了兼容改宽/改窄。
  // 代价是她会多算一轮「他来过」，所以至少日志里要查得到是哪个 kind 干的。
  const root = await tmpRoot()
  const lines = []
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: (...a) => lines.push(a.join(' ')) })
    try {
      ctx.emit('session/event', session('s-fish'), {
        type: 'user/message',
        data: {
          id: 'nudge-1',
          role: 'user',
          content: [{ type: 'text', text: '上下文已经用掉八成，可以压一下了。' }],
          source: { kind: 'wanjuan-nudge', form: 'nudge' },
        },
      })
      ctx.emit('session/event', session('s-fish'), TURN_END)
      await settled()

      // 判据没改：外渠道照旧算他来过（seen 要写），否则 #18 那条路会断
      const { events } = await readEvents(root)
      const seen = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))
      assert.equal(seen.length, 1, '兜底还是当人——这是判断，不是这次要改的东西')

      const about = lines.filter((l) => l.includes('这个来源不认得'))
      assert.equal(about.length, 1, '多算一轮可以，但日志里一个字都没有就不行')
      assert.match(about[0], /wanjuan-nudge/)
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('桥的 kind（qq）不报「这个来源不认得」：那是文档里写明的那条路', async () => {
  const root = await tmpRoot()
  const lines = []
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: (...a) => lines.push(a.join(' ')) })
    try {
      ctx.emit('session/event', session('s-qq'), {
        type: 'user/message',
        data: {
          id: 'qq-1',
          role: 'user',
          content: [{ type: 'text', text: '桥接来的话' }],
          source: { kind: 'qq' },
        },
      })
      await settled()
      assert.equal(lines.filter((l) => l.includes('这个来源不认得')).length, 0, '正常桥接不能十分钟一行噪音')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('便条卡片（kind user + fish:note）：不算他来过，也不打「认不出来源」', async () => {
  const root = await tmpRoot()
  const lines = []
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: (...a) => lines.push(a.join(' ')) })
    try {
      ctx.emit('session/event', session(), {
        type: 'user/message',
        data: {
          id: 'fish-note-1700000000000-abc123',
          role: 'user',
          content: [{ type: 'text', text: '（大肥鱼回去了，这条对话还给你。）' }],
          source: { kind: 'user', fish: 'note' },
        },
      })
      await settled()

      // 2026-11-14（issue #136）：便条已经认得出来，不该再走 unknown 那条日志。
      assert.equal(lines.filter((l) => l.includes('认不出来源')).length, 0)
      const { events } = await readEvents(root)
      const seen = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))
      assert.equal(seen.length, 0, '便条是插件投的，不算他来找过她')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('别的插件往自己的会话里塞 prompt：不算他来过（2026-11-13 用户报）', async () => {
  const root = await tmpRoot()
  const lines = []
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: (...a) => lines.push(a.join(' ')) })
    try {
      // 真机形态：dsh-auto-memory 建「记忆中枢」会话，prompt() 写死 kind:'user'，
      // rpcId 是宿主的 UUID，没有 clientTimeZone。
      const injected = {
        type: 'user/message',
        data: {
          id: 'm-init',
          role: 'user',
          content: [{ type: 'text', text: '【记忆中枢 · 初始化】这是插件后台的记忆工作台会话。' }],
          source: { kind: 'user', rpcId: '6873f6ca-8f7b-48a1-b470-bc3a4192e40f' },
        },
      }
      ctx.emit('session/event', session('s-auto-memory'), injected)
      ctx.emit('session/event', session('s-auto-memory'), TURN_END)
      await settled()

      const { events } = await readEvents(root)
      const seen = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))
      assert.equal(seen.length, 0, '插件注入的 prompt 不是他来过：一写 seen，冷落钟就从 0 重新数')

      assert.ok(
        lines.some((l) => l.includes('有插件往别的会话里塞了 prompt')),
        '只丢不说话也不行：留一行日志，下次报「为什么没算我」时有据可查',
      )
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('别的插件往她的会话里注入裸 kind:user：不算他来过、不涨轮数（2026-12-14，m01547）', async () => {
  const root = await tmpRoot()
  const lines = []
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: (...a) => lines.push(a.join(' ')) })
    try {
      ctx.emit('session/event', session(), {
        type: 'user/message',
        data: {
          id: 'm-evolve',
          role: 'user',
          content: [{ type: 'text', text: '【长期记忆】你认识的主人：…' }],
          source: { kind: 'user' },
        },
      })
      ctx.emit('session/event', session(), TURN_END)
      await settled()

      const { events } = await readEvents(root)
      const seen = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))
      assert.equal(seen.length, 0, '裸 kind:user 的插件注入不是他来过')
      assert.equal((await homeStatus(root)).turns, 0, '也不该开启一轮人话')
      assert.ok(lines.some((l) => l.includes('认不出来源')), '要被记录成认不出来源，而不是静默丢掉')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('他开口的时刻是宿主 event.time，不是插件写盘的时刻（2026-12-14，m01547）', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      const occurred = Date.parse('2026-12-14T01:00:00.000Z')
      const msg = humanMsg('我刚才说的话')
      msg.time = occurred
      ctx.emit('session/event', session(), msg)
      await settled()

      const { events } = await readEvents(root)
      const seen = events.find((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))
      assert.ok(seen, '人话要写一条 seen')
      assert.equal(seen.text, `seen:${new Date(occurred).toISOString()}`)
      assert.equal(seen.occurredAt, new Date(occurred).toISOString(), 'occurredAt 保留宿主事件时刻')
      assert.ok(Date.parse(seen.recordedAt) > occurred, 'recordedAt 是插件处理时刻')
      assert.ok(Date.parse(seen.ts) > occurred, 'ts 仍是写盘时间，不与发生时刻混用')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('桥登记过的 prompt 照旧算他来过（登记表不能退化成摆设）', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      clearDeclaredSources()
      declareSource({ rpcId: 'qq-seen-1', scene: 'private' })
      const msg = {
        type: 'user/message',
        data: {
          id: 'm-qq-1',
          role: 'user',
          content: [{ type: 'text', text: '在吗' }],
          // 桥走 prompt()：kind 被宿主写死成 'user'，没有时区，只有 rpcId
          source: { kind: 'user', rpcId: 'qq-seen-1' },
        },
      }
      ctx.emit('session/event', session('s-qq'), msg)
      ctx.emit('session/event', session('s-qq'), TURN_END)
      await settled()

      const { events } = await readEvents(root)
      const seen = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))
      assert.equal(seen.length, 1, '桥在 prompt() 之前登记过这一轮，冷落钟就该清零')
    } finally {
      off()
      clearDeclaredSources()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 换房要抢文件锁（withFileLock 自己会等 8 秒），CI 的 Windows runner 只有两核，
// 杀软还在扫 mkdtemp 目录，整套测试并行跑时这点活儿能拖到十几秒。
// 等的时间给足；真等不到时把插件日志原样带进报错，不然只看到「超时」没法查。
const ROTATE_WAIT_MS = 60_000

test('满 rotateAfter 就换会话，事件流里留一条 meta', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 1 } })
    const { ctx, created, renamed } = fakeCtx()
    const logs = []
    const off = registerTurns(ctx, {
      root,
      log: (m) => {
        logs.push(String(m))
      },
    })
    const withLogs = (err) =>
      new Error(`${err?.message ?? err}\n插件日志：\n${logs.join('\n') || '（空）'}`, { cause: err })
    try {
      ctx.emit('session/event', session(), humanMsg('聊满一轮了'))
      ctx.emit('session/event', session(), TURN_END)

      const h = await waitFor(async () => {
        const st = await homeStatus(root)
        return st.sessionId && st.sessionId !== HER_SESSION ? st : null
      }, ROTATE_WAIT_MS).catch((err) => {
        throw withLogs(err)
      })
      assert.equal(created.length, 1, '只该建一个新会话')
      assert.equal(h.sessionId, 's-new-1')
      assert.equal(h.turns, 0, '换会话后轮数归零')
      // 旧会话改名留档，标题里带「之前」
      assert.equal(renamed[0]?.sessionId, HER_SESSION)
      assert.match(String(renamed[0]?.title ?? ''), /之前$/)

      // home.json 与 events.jsonl 是两条异步写盘线：等事件落盘，别假设它比 home 先落
      const meta = await waitFor(async () => {
        const { events } = await readEvents(root)
        const hits = events.filter(
          (e) => e.type === 'meta' && String(e.text ?? '').startsWith('rotate:'),
        )
        return hits.length === 1 ? hits : null
      }, ROTATE_WAIT_MS).catch((err) => {
        throw withLogs(err)
      })
      assert.equal(meta[0].text, 'rotate:1:s-new-1')
      assert.equal(meta[0].source, 'system')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('换会话之后要叫醒新会话，不然人看不见它（issue #14 第二报）', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 1 } })
    const { ctx, prompted } = fakeCtx()
    const logs = []
    const off = registerTurns(ctx, { root, log: (...args) => logs.push(args.join(' ')) })
    try {
      ctx.emit('session/event', session(), humanMsg('聊满一轮了'))
      // 结束事件排在消息之后，等它结完账再读，避免在换房写盘时轮询 home.json。
      await ctx.emit('session/event', session(), TURN_END)
      // 假宿主已接收 prompt，但 markWoke 在独立的文件队列里，读也排在它后面。
      const file = join(paths(root).root, 'home.json')
      const saved = JSON.parse(await mutateJson(file, () => readFile(file, 'utf8')))
      assert.equal(saved.sessionId, 's-new-1', logs.join('\n'))
      assert.equal(saved.wokeFor, 's-new-1', logs.join('\n'))
      // 2026-11-15（用户 m02909）：`carry-ask-`（问她留不留一句话给下一个房间）
      // 已经删了。换房之后只该发出这一条叫醒。
      assert.equal(prompted.length, 1, '换房只发叫醒这一条')
      const wakes = prompted
      assert.equal(wakes.length, 1, '只该叫一声')
      assert.equal(wakes[0].sessionId, 's-new-1')
      assert.equal(wakes[0].mode, 'queue')
      // 叫醒文本要能让她知道"屋子刚建好"，别是一句空白
      assert.match(String(wakes[0].content?.[0]?.text ?? ''), /醒一醒/)
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('换会话之后人还在旧的那条里说话 → 屋子认回它，轮数接着涨（issue #14 第二报）', async () => {
  const root = await tmpRoot()
  try {
    // 已经在"刚换过会话"的状态：home 指向新会话，rotatedFrom 记着换下来那条
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    await writeAtomic(
      join(paths(root).root, 'home.json'),
      JSON.stringify(
        {
          wsId: 'ws-1',
          sessionId: 's-new-1',
          createdAt: '2026-10-31T00:50:27.000Z',
          turns: 0,
          rotatedFrom: HER_SESSION,
          rotatedAt: '2026-10-31T00:50:27.000Z',
          carry: [{ me: '上次说到这', her: '嗯' }],
        },
        null,
        2,
      ),
    )

    const { ctx } = fakeCtx()
    const logs = []
    const off = registerTurns(ctx, { root, log: (...args) => logs.push(args.join(' ')) })
    try {
      // 人在旧会话里说话——原来这里会被静默丢掉
      ctx.emit('session/event', session(HER_SESSION), humanMsg('我还在旧窗口里说话'))
      ctx.emit('session/event', session(HER_SESSION), TURN_END)

      const h = await waitFor(async () => {
        const st = await homeStatus(root)
        return st.turns > 0 ? st : null
      }).catch((err) => {
        throw new Error(`${err.message}\n插件日志：\n${logs.join('\n') || '（空）'}`, { cause: err })
      })
      assert.equal(h.sessionId, HER_SESSION, '屋子该认回他实际在说话的那条')
      assert.equal(h.turns, 1, '轮数接着数，不该停')
      // 认回来之后这条会话不再是"换下来的"，但 carry 留着——他随后可能才搬进
      // rotatedTo 那间，那时还要把交接页摆一次（2026-11-22，issue #171）。
      const raw = JSON.parse(await readFile(join(paths(root).root, 'home.json'), 'utf8'))
      assert.equal(raw.rotatedFrom, undefined)
      assert.deepEqual(raw.carry, [{ me: '上次说到这', her: '嗯' }], 'carry 留着给新房')
      assert.equal(handoffArmed(HER_SESSION), false, '旧窗口不摆交接页')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('认回只认换下来那条，别的会话照样不记', async () => {
  const root = await tmpRoot({ rotatedFrom: HER_SESSION })
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    await writeAtomic(
      join(paths(root).root, 'home.json'),
      JSON.stringify(
        {
          wsId: 'ws-1',
          sessionId: 's-new-1',
          createdAt: '2026-10-31T00:50:27.000Z',
          turns: 0,
          rotatedFrom: HER_SESSION,
          rotatedTo: 's-new-1',
        },
        null,
        2,
      ),
    )
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session('s-somewhere-else'), humanMsg('随便哪条会话都认就不对了'))
      ctx.emit('session/event', session('s-somewhere-else'), TURN_END)
      await settled()
      const h = await homeStatus(root)
      assert.equal(h.turns, 0)
      assert.equal(h.sessionId, 's-new-1', '屋子不该被搬走')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 2026-11-10（用户反馈：满 40 轮换会话，有时候又落回旧的老会话，像「旧会话没被用满」）。
// `rotatedFrom` 会一直留到下一次轮换；不设窗口的话，他几天后翻回侧栏那条「…之前」
// 说一句，屋子就搬回去，而 `turns` 还是新会话的 0——那条满 40 轮的会话又拿一整段预算。
test('换房过去一阵、新会话也聊过了，他回旧窗口说话不再搬屋子', async () => {
  const root = await tmpRoot({ rotatedFrom: HER_SESSION })
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    await writeAtomic(
      join(paths(root).root, 'home.json'),
      JSON.stringify(
        {
          wsId: 'ws-1',
          sessionId: 's-new-1',
          createdAt: '2026-10-31T00:50:27.000Z',
          turns: 3,
          roomTurns: 3,
          rotatedFrom: HER_SESSION,
          rotatedAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
        },
        null,
        2,
      ),
    )
    const { ctx } = fakeCtx()
    const logs = []
    const off = registerTurns(ctx, { root, log: (m) => logs.push(String(m)) })
    try {
      ctx.emit('session/event', session(HER_SESSION), humanMsg('过了几个钟头，我又翻回这条说一句'))
      ctx.emit('session/event', session(HER_SESSION), TURN_END)
      await settled()

      const h = await homeStatus(root)
      assert.equal(h.sessionId, 's-new-1', '屋子不该被搬回旧会话')
      // 2026-12-30：以前这里断言 turns 停在 3，那正是要修的毛病——屋子不搬，话也跟着丢了。
      // 现在两本账分开看：说话总数照涨，现在这间的换房预算不动（和桥自建的会话一个口径）。
      assert.equal(h.turns, 4, '话照记，说话总数照涨')
      assert.equal(h.roomTurns, 3, '不占现在这间屋子的换房预算')
      const raw = JSON.parse(await readFile(join(paths(root).root, 'home.json'), 'utf8'))
      assert.equal(raw.rotatedFrom, HER_SESSION, 'rotatedFrom 留着，等下一次轮换自然替换')
      assert.ok(
        logs.some((l) => /屋子已经搬走了/.test(l)),
        `要有能查的日志：${logs.join(' | ').slice(0, 200)}`,
      )
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 2026-12-30（长跑里查到）：换房过了认回的时间窗，他翻回旧窗口接着聊，她照样回答，
// 但以前两边说的话一句都不进账，界面上也没有提示。换过两次以上的那些更是连「他来过」都不记。
for (const [name, home] of [
  ['刚换下来的那间', { rotatedFrom: HER_SESSION, pressureRoomIds: [HER_SESSION, 's-new-1'] }],
  ['更早换下来的那间', { rotatedFrom: 's-middle', pressureRoomIds: [HER_SESSION, 's-middle', 's-new-1'] }],
  ['没有房间名单的旧档', { rotatedFrom: HER_SESSION }],
]) {
  test(`换房以后回旧窗口说话，屋子不搬，两边的话都照记：${name}`, async () => {
    const root = await tmpRoot({
      sessionId: 's-new-1',
      // 现在这间已经聊满了：旧窗口里说一句，也不该把它换掉
      turns: 60,
      roomTurns: 41,
      rotatedTo: 's-new-1',
      rotatedAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
      ...home,
    })
    try {
      await writeCfg(root, { chat: { rotateAfter: 40 }, archive: { enabled: true, provider: 'native' } })
      const { ctx, created } = fakeCtx()
      const logs = []
      const off = registerTurns(ctx, { root, log: (...args) => logs.push(args.join(' ')) })
      try {
        for (let i = 0; i < 3; i++) {
          ctx.emit('session/event', session(HER_SESSION), humanMsg(`翻回旧窗口说第${i + 1}句，阳台的薄荷又长高了`))
          ctx.emit('session/event', session(HER_SESSION), herMsg([{ type: 'text', text: `第${i + 1}句我听见了，薄荷该剪一剪。` }]))
          await ctx.emit('session/event', session(HER_SESSION), TURN_END)
        }
        const seen = `插件日志：\n${logs.join('\n') || '（空）'}`
        const h = await homeStatus(root)
        assert.equal(h.sessionId, 's-new-1', '屋子不搬')
        assert.equal(h.turns, 63, `说话总数照涨。${seen}`)
        assert.equal(h.roomTurns, 41, '现在这间的换房预算不动')
        assert.deepEqual(created, [], '不拿旧窗口里的话去换房')

        const said = await recentExchanges(root, 10)
        assert.equal(said.length, 3, '三轮都在')
        assert.match(said[0].me, /第1句.*薄荷/)
        assert.match(said[2].her, /第3句我听见了/)
        const { events } = await readEvents(root)
        assert.equal(events.filter((e) => e.type === 'utterance' && e.flags?.includes('uncommitted')).length, 3, '她的话进了事件流')
        assert.equal(events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length, 3, '他来过，一轮一条')
        assert.equal((await searchFrames(root, { query: '薄荷' })).rows.length, 3, '原文档案里翻得到')
        assert.equal(logs.filter((l) => /屋子已经搬走了/.test(l)).length, 1, '日志十分钟最多一行')
      } finally {
        off()
      }
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
    }
  })
}

/**
 * 像真宿主那样的会话列表（2026-12-30）：建出来是空白，叫醒那一轮跑起来以后 blank 翻成 false。
 * `wakes: false` = 叫醒一直不落地（模型不通），新会话永远是看不见的空白。
 */
function roomHost({ wakes = true } = {}) {
  const host = fakeCtx()
  const rows = new Map([[HER_SESSION, false]])
  const sc = host.ctx.sessionController
  const { create, prompt } = sc
  sc.create = async () => {
    const made = await create()
    rows.set(made.sessionId, true)
    return made
  }
  sc.prompt = async (arg, signal) => {
    const out = await prompt(arg, signal)
    if (wakes) rows.set(arg.sessionId, false)
    return out
  }
  sc.list = async () => ({ items: [...rows].map(([sessionId, blank]) => ({ sessionId, blank })) })
  return { ...host, rows }
}

// 2026-12-30（长跑里量到的）：换房以后他只在旧窗口里说话，新的那间一句没进过。
// 以前「说话总数还是 0」就算「叫醒没落地」，屋子每次都认回旧窗口，还顺手把旧窗口的
// 轮数清零——换房等于没换，每聊满一段再多建一间空房（真 DSH 上 778 轮攒了一排）。
test('换房以后他只在旧窗口说话：新房只开一间，旧房聊满就真的搬走，话一句不丢', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 3 } })
    const { ctx, created, prompted } = roomHost()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      const homes = []
      for (let i = 1; i <= 45; i++) {
        ctx.emit('session/event', session(HER_SESSION), humanMsg(`旧窗口第${i}句`))
        ctx.emit('session/event', session(HER_SESSION), herMsg([{ type: 'text', text: `第${i}句我听见了。` }]))
        await ctx.emit('session/event', session(HER_SESSION), TURN_END)
        homes.push((await homeStatus(root)).sessionId)
      }
      assert.deepEqual(created, ['s-new-1'], '开好的那间还空着，不再另建')
      assert.equal(prompted.length, 1, '同一间房只叫醒一次')
      // 第 13 轮（3 + 宽限 10）换过去，他还在旧窗口里接着打 → 认回；轮数接着旧窗口的数，
      // 再宽限 10 轮就又该换了，第二次搬走就不再认回。
      assert.equal(homes[12], 's-new-1')
      assert.equal(homes[13], HER_SESSION, '换房那一刻他正卡在旧窗口里，认回一次')
      assert.deepEqual([...new Set(homes.slice(23))], ['s-new-1'], '旧窗口早就满了，搬走以后不再搬回来')

      const { events } = await readEvents(root)
      assert.equal(events.filter((e) => e.type === 'utterance' && e.flags?.includes('uncommitted')).length, 45, '她的话一句不少')
      assert.equal(events.filter((e) => e.type === 'meta' && String(e.text).startsWith('rotate:')).length, 2)
      const said = await recentExchanges(root, 1)
      assert.match(said[0].me, /第45句/)
    } finally {
      off()
    }
  } finally {
    resetHandoff()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('新会话已经醒过来，隔了一阵他还在旧窗口说：屋子不搬回去，话照记', async () => {
  const root = await tmpRoot({
    sessionId: 's-new-1',
    turns: 0,
    rotatedFrom: HER_SESSION,
    rotatedTo: 's-new-1',
    rotatedAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
  })
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx, rows } = roomHost()
    rows.set('s-new-1', false)
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(HER_SESSION), humanMsg('新窗口早就醒了，我还在旧窗口'))
      await ctx.emit('session/event', session(HER_SESSION), TURN_END)
      const h = await homeStatus(root)
      assert.equal(h.sessionId, 's-new-1')
      assert.equal(h.turns, 1)
      assert.equal(h.roomTurns, 0, '新房的预算不替旧窗口出')
      assert.equal((await recentExchanges(root, 5)).length, 1)
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('新会话一直叫不醒：屋子跟着他留在旧窗口，隔一段再叫一次，不另建', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 3 } })
    const { ctx, created, prompted } = roomHost({ wakes: false })
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      for (let i = 1; i <= 45; i++) {
        ctx.emit('session/event', session(HER_SESSION), humanMsg(`第${i}句`))
        await ctx.emit('session/event', session(HER_SESSION), TURN_END)
      }
      assert.equal((await homeStatus(root)).sessionId, HER_SESSION, '看不见的那间不能当家')
      assert.deepEqual(created, ['s-new-1'])
      assert.equal(prompted.length, 3, '第 13、26、39 轮各叫一次')
    } finally {
      off()
    }
  } finally {
    resetHandoff()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 没有房可搬的时候，旧窗口得重新给一整段预算。接着旧数算的话它永远是满的：每歇一会儿再开口
// 就又换一次——叫不醒的白叫一声，宿主没有会话列表的还每次多建一间。
for (const [name, listed, rooms] of [['新会话一直叫不醒', true, 1], ['宿主没有会话列表', false, 6]]) {
  test(`${name}，他隔一阵说一句：聊满一整段才再试一次，不是每句都试`, async (t) => {
    const root = await tmpRoot()
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-30T01:00:00Z') })
    try {
      await writeCfg(root, { chat: { rotateAfter: 5 } })
      const { ctx, created, prompted } = roomHost({ wakes: false })
      if (!listed) delete ctx.sessionController.list
      const off = registerTurns(ctx, { root, log: () => {} })
      try {
        for (let i = 1; i <= 30; i++) {
          t.mock.timers.tick(25 * 60_000)
          ctx.emit('session/event', session(HER_SESSION), humanMsg(`第${i}句`))
          await ctx.emit('session/event', session(HER_SESSION), TURN_END)
        }
        assert.equal(created.length, rooms)
        assert.equal(prompted.length, 6, '每五轮叫一次')
        assert.equal((await homeStatus(root)).turns, 0, '刚又试了一次')
      } finally {
        off()
      }
    } finally {
      t.mock.timers.reset()
      resetHandoff()
      await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
    }
  })
}

test('他把新开的那间收起来：回到旧窗口重新给一整段预算，不会歇一会儿又冒出一间', async () => {
  const root = await tmpRoot({ sessionId: 's-new-1', rotatedTo: 's-new-1', rotatedFrom: HER_SESSION, rotatedAt: new Date().toISOString(), roomCounts: { [HER_SESSION]: 40, 's-new-1': 30 } })
  try {
    const { ctx } = roomHost()
    const workspaceRegistry = {
      archivedSessionIds: ['s-new-1'],
      get: () => ({ sessionIds: ['s-new-1', HER_SESSION] }),
    }
    ctx.get = (name) => (name === 'workspaceRegistry' ? workspaceRegistry : null)
    const got = await ensureTalkSession(ctx, { root, wsId: 'ws-1' })
    assert.equal(got.sessionId, HER_SESSION)
    assert.equal((await homeStatus(root)).roomTurns, 0)
    // 收起来的那间以后又放回来，不能当成一句没说过的空房
    const saved = JSON.parse(await readFile(join(paths(root).root, 'home.json'), 'utf8'))
    assert.deepEqual(saved.roomCounts, { 's-new-1': 30 })
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 手机上说的话落进新房，桌面上还在旧窗口说：两边来回时，新房说过几句也照样接着用。
// 只认「一句没说过」的话，每歇一会儿就多一间。
test('一边在手机上说、一边在旧窗口说：没聊满的那间接着用，不另开', async (t) => {
  const root = await tmpRoot()
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-30T01:00:00Z') })
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx, created } = roomHost()
    const off = registerTurns(ctx, { root, log: () => {} })
    const say = async (id, text) => {
      t.mock.timers.tick(60_000)
      ctx.emit('session/event', session(id), humanMsg(text))
      await ctx.emit('session/event', session(id), TURN_END)
    }
    try {
      for (let block = 0; block < 25; block++) {
        t.mock.timers.tick(25 * 60_000)
        for (let i = 0; i < 4; i++) await say(HER_SESSION, `旧窗口 ${block}-${i}`)
        const { sessionId } = await homeStatus(root)
        if (sessionId !== HER_SESSION) await say(sessionId, `手机上 ${block}`)
      }
      assert.deepEqual(created, ['s-new-1'])
    } finally {
      off()
    }
  } finally {
    t.mock.timers.reset()
    resetHandoff()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('新会话还没醒，中间先来了一句 QQ：他在旧窗口说话，屋子照样认回旧窗口', async () => {
  const root = await tmpRoot({
    sessionId: 's-new-1',
    turns: 1, // QQ 那边的一轮：算在说话总数里，不算在这间房里
    roomTurns: 0,
    roomCounts: { [HER_SESSION]: 40 },
    rotatedFrom: HER_SESSION,
    rotatedTo: 's-new-1',
    rotatedAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
  })
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx, rows } = roomHost({ wakes: false })
    rows.set('s-new-1', true)
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(HER_SESSION), humanMsg('新窗口还是看不见'))
      await ctx.emit('session/event', session(HER_SESSION), TURN_END)
      assert.equal((await homeStatus(root)).sessionId, HER_SESSION)
    } finally {
      off()
    }
  } finally {
    resetHandoff()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('在旧窗口又聊了好一阵才进新房：交接页带的是最近说的，不是换房那一刻的', async () => {
  resetHandoff()
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 3 } })
    const { ctx } = roomHost()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      for (let i = 1; i <= 40; i++) {
        ctx.emit('session/event', session(HER_SESSION), humanMsg(`旧窗口第${i}句`))
        ctx.emit('session/event', session(HER_SESSION), herMsg([{ type: 'text', text: `第${i}句我听见了。` }]))
        await ctx.emit('session/event', session(HER_SESSION), TURN_END)
      }
      await ctx.emit('session/event', session('s-new-1'), humanMsg('我终于看见新窗口了'))
      assert.equal(handoffArmed('s-new-1'), true, '隔了 17 轮也要摆')
      assert.match(handoffTextSync(root), /第40句/)
      await ctx.emit('session/event', session('s-new-1'), TURN_END)
      const h = await homeStatus(root)
      assert.equal(h.sessionId, 's-new-1')
      assert.equal(h.roomTurns, 1)
    } finally {
      off()
    }
  } finally {
    resetHandoff()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 叫醒没落地时，新会话一轮都没跑过（turns 还是 0）。那种情况他只能还在旧窗口里说话，
// 隔多久都得认回——不然这一整段话全丢。
test('新会话一轮都没跑过时，隔了几个钟头回旧窗口说话仍然认回', async () => {
  const root = await tmpRoot({ rotatedFrom: HER_SESSION })
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    await writeAtomic(
      join(paths(root).root, 'home.json'),
      JSON.stringify(
        {
          wsId: 'ws-1',
          sessionId: 's-new-1',
          createdAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
          turns: 0,
          rotatedFrom: HER_SESSION,
          rotatedAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
        },
        null,
        2,
      ),
    )
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(HER_SESSION), humanMsg('新窗口一直没醒，我还在旧窗口'))
      ctx.emit('session/event', session(HER_SESSION), TURN_END)

      const h = await waitFor(async () => {
        const st = await homeStatus(root)
        return st.turns > 0 ? st : null
      })
      assert.equal(h.sessionId, HER_SESSION, '叫醒没落地，屋子该认回他实际在说话的那条')
      assert.equal(h.turns, 1)
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 换房那一刻人正卡在旧窗口里接着打：10 分钟内即使新会话已经跑过一轮，也认回。
test('换房 10 分钟以内，新会话用过轮也照样认回', async () => {
  const root = await tmpRoot({ rotatedFrom: HER_SESSION })
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    await writeAtomic(
      join(paths(root).root, 'home.json'),
      JSON.stringify(
        {
          wsId: 'ws-1',
          sessionId: 's-new-1',
          createdAt: new Date(Date.now() - 60_000).toISOString(),
          turns: 5,
          rotatedFrom: HER_SESSION,
          rotatedAt: new Date(Date.now() - 60_000).toISOString(),
        },
        null,
        2,
      ),
    )
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(HER_SESSION), humanMsg('刚换完，我手还在旧窗口上'))
      ctx.emit('session/event', session(HER_SESSION), TURN_END)

      const h = await waitFor(async () => {
        const st = await homeStatus(root)
        return st.sessionId === HER_SESSION && st.turns > 5 ? st : null
      })
      assert.equal(h.turns, 6, '轮数接着数（5 之后再 +1），不白送一段、也不清零重来')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 2026-11-13（外部反馈：轮换后「家」停在旧会话，自动醒落回旧对话）。
// 真机时间线：22:49:23 满 40 轮换房 → 22:49:35 他还在旧窗口说了一句，
// 屋子按「换下来那条」认回旧会话 → 之后他在新房间里聊了一整夜，却没有任何
// 逻辑把家跟过去；08:03 的自动醒照着 home.json 叫回那条 383K tok 的旧对话。
// 修法：轮换时对称记下 rotatedTo，他在那条里说话家就跟过去。
test('两小时后才进轮换建的新房，不把上一间的 42 轮算进换房预算（#246）', async () => {
  const root = await tmpRoot({
    rotatedTo: 's-next', turns: 42, roomTurns: 42, hearAt: 41,
    lastTurnAt: Date.now() - 2 * 3600_000,
  })
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx, created } = fakeCtx()
    const off = registerTurns(ctx, { root })
    try {
      ctx.emit('session/event', session('s-next'), humanMsg('在这里接着说'))
      await ctx.emit('session/event', session('s-next'), TURN_END)
      const raw = JSON.parse(await readFile(join(paths(root).root, 'home.json'), 'utf8'))
      assert.equal(created.length, 0)
      assert.equal(raw.sessionId, 's-next')
      assert.equal(raw.roomTurns, 1)
      assert.equal(raw.turns, 43)
      assert.equal(raw.hearAt, 41)
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('轮换后他先回旧窗口、随后搬进新会话 → 屋子跟到新会话（外部反馈 2026-11-13）', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    await writeAtomic(
      join(paths(root).root, 'home.json'),
      JSON.stringify(
        {
          wsId: 'ws-1',
          sessionId: 's-new-1',
          createdAt: new Date(Date.now() - 60_000).toISOString(),
          turns: 0,
          rotatedFrom: HER_SESSION,
          rotatedTo: 's-new-1',
          rotatedAt: new Date(Date.now() - 60_000).toISOString(),
          carry: '## 上次我们说到这\n- 旧话',
        },
        null,
        2,
      ),
    )
    const { ctx } = fakeCtx()
    const logs = []
    const off = registerTurns(ctx, { root, log: (...args) => logs.push(args.join(' ')) })
    try {
      // 第一步：换房后他还在旧窗口里说了一句（这一步是设计如此：认回旧会话）
      ctx.emit('session/event', session(HER_SESSION), humanMsg('下一个试试'))
      await ctx.emit('session/event', session(HER_SESSION), TURN_END)
      const back = await homeStatus(root)
      assert.equal(back.sessionId, HER_SESSION, logs.join('\n'))
      assert.equal(back.turns, 1, logs.join('\n'))
      let raw = JSON.parse(await readFile(join(paths(root).root, 'home.json'), 'utf8'))
      assert.equal(raw.rotatedFrom, undefined, '认回旧窗口后不再记着它')
      assert.equal(raw.rotatedTo, 's-new-1', 'rotatedTo 要留着——他可能还会搬过去')
      assert.equal(raw.carry, '## 上次我们说到这\n- 旧话', 'carry 留着给新房（issue #171）')
      assert.equal(handoffArmed(HER_SESSION), false, '旧窗口不摆交接页')

      // 第二步：他换到轮换建出来的新房间里说话（真机上这段聊了一整夜）
      ctx.emit('session/event', session('s-new-1'), humanMsg('我换到新房间了'))
      await ctx.emit('session/event', session('s-new-1'), TURN_END)
      const moved = await homeStatus(root)
      assert.equal(moved.sessionId, 's-new-1', logs.join('\n'))
      assert.equal(moved.turns, 2, '轮数接着数，不清零、也不白送')
      raw = JSON.parse(await readFile(join(paths(root).root, 'home.json'), 'utf8'))
      assert.equal(raw.sessionId, 's-new-1')
      assert.ok(raw.adoptedAt, '搬过屋子要留 adoptedAt，观测台能看出是认回的')
    } finally {
      off()
    }
  } finally {
    // 这条会故意把 s-new-1 的开关留着（模拟没读到交接页的那一轮），
    // 用例结束必须清掉，否则会污染后面同样用 s-new-1 的用例。
    resetHandoff()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 2026-11-22（issue #171）：上一条守的是「家跟过去」；这一条守交接页——
// 他先回旧房说话时 carry 不能被认回时丢掉，等真搬进 rotatedTo 那间，
// 第一轮要把「上次说到这」摆一次，看到之后才撤。
test('先回旧房、隔一阵再进新房 → 交接页补摆一次（issue #171）', async () => {
  resetHandoff()
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    await writeAtomic(
      join(paths(root).root, 'home.json'),
      JSON.stringify(
        {
          wsId: 'ws-1',
          sessionId: 's-new-1',
          createdAt: new Date(Date.now() - 60_000).toISOString(),
          turns: 0,
          rotatedFrom: HER_SESSION,
          rotatedTo: 's-new-1',
          rotatedAt: new Date(Date.now() - 60_000).toISOString(),
          carry: '## 上次我们说到这\n- 还没说完的话',
        },
        null,
        2,
      ),
    )
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      // 第一步：换房后他先回旧窗口说了一句——认回旧会话，页不在这里摆。
      ctx.emit('session/event', session(HER_SESSION), humanMsg('我先在旧的这里说一句'))
      ctx.emit('session/event', session(HER_SESSION), TURN_END)
      await waitFor(async () => {
        const st = await homeStatus(root)
        return st.sessionId === HER_SESSION && st.turns > 0 ? st : null
      })
      await settled()
      assert.equal(handoffArmed(HER_SESSION), false, '旧窗口不摆交接页')

      // 第二步：隔了一阵他才搬进新房——第一轮把交接页摆出来，看到之后撤。
      ctx.emit('session/event', session('s-new-1'), humanMsg('我搬过来了'))
      await waitFor(async () => handoffArmed('s-new-1'))
      markHandoffShown('s-new-1')
      ctx.emit('session/event', session('s-new-1'), TURN_END)
      const gone = await waitFor(async () => {
        const raw = JSON.parse(await readFile(join(paths(root).root, 'home.json'), 'utf8'))
        return raw.sessionId === 's-new-1' && !('carry' in raw) ? raw : null
      })
      assert.equal(gone.carry, undefined, '补摆过一次之后才撤')
    } finally {
      off()
    }
  } finally {
    resetHandoff()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// rotatedTo 和 rotatedFrom 不一样：这条会话本来就是轮换替他开的房，
// 他在里头说话，家就该在哪儿——不存在「太晚了不认」的窗口。
test('rotatedTo 那条隔多久说话都认，carry 也留着', async () => {
  // 交接开关是按 sessionId 存的内存状态，进程内跨用例共享：先把上一条用例
  // 可能留下的 s-new-1 清掉，否则这条会在真正 arm 之前就 markHandoffShown，
  // 随后被自己的 armHandoff 清掉，结账时 carry 永远清不了（Windows CI 偶发）。
  resetHandoff()
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    await writeAtomic(
      join(paths(root).root, 'home.json'),
      JSON.stringify(
        {
          wsId: 'ws-1',
          sessionId: HER_SESSION,
          createdAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
          turns: 5,
          rotatedTo: 's-new-1',
          rotatedAt: new Date(Date.now() - 3 * 60 * 60_000).toISOString(),
          carry: '## 上次我们说到这\n- 还没说完的话',
        },
        null,
        2,
      ),
    )
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session('s-new-1'), humanMsg('三个钟头后我才搬过来'))
      // 这一页是在宿主组装 system prompt 时被身份段读出来的（identity.js 记一笔）。
      // 这一条守「看到了就撤」；没进上下文的情形见下一条。
      await waitFor(async () => handoffArmed('s-new-1'))
      markHandoffShown('s-new-1')
      ctx.emit('session/event', session('s-new-1'), TURN_END)
      const h = await waitFor(async () => {
        const st = await homeStatus(root)
        return st.turns > 5 ? st : null
      })
      assert.equal(h.sessionId, 's-new-1')
      assert.equal(h.turns, 6)
      // 交接页只在这一轮出现一次（用户 m01722）：他在这间新房间里说的第一轮结完，
      // 那页就该撤掉，不能一直挂在 system prompt 里。
      const gone = await waitFor(async () => {
        const raw = JSON.parse(await readFile(join(paths(root).root, 'home.json'), 'utf8'))
        return 'carry' in raw ? null : raw
      })
      assert.equal(gone.carry, undefined, '第一轮结完，交接页要撤')
      assert.equal(gone.sessionId, 's-new-1')
    } finally {
      off()
    }
  } finally {
    resetHandoff()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 2026-11-19（外部反馈，真机 10:51:22 换房、10:51:48 第一句）：
// 他第一句落在还没结束的叫醒轮次里，宿主不会为它再组装一次 system prompt——那一页
// 根本没进她的上下文；旧写法在结账时无条件清 carry，10:53:30 她再问「？」时页面已经没了。
// 现在只有身份段真读出过（handoffShown）才清；没读到的留着，下一轮他开口再摆一次。
test('交接页没进她的上下文：这一轮结完不许清 carry，下一轮再摆', async () => {
  const root = await tmpRoot({
    rotatedAt: new Date(Date.now() - 60_000).toISOString(),
    carry: '## 上次停在这\n- 旧话',
  })
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(HER_SESSION), humanMsg('你前天说的那本书呢'))
      await waitFor(async () => handoffArmed(HER_SESSION))
      ctx.emit('session/event', session(HER_SESSION), TURN_END)
      const first = await waitFor(async () => {
        const st = await homeStatus(root)
        return st.turns > 0 ? st : null
      })
      assert.equal(first.turns, 1, '轮次照常结')
      let raw = JSON.parse(await readFile(join(paths(root).root, 'home.json'), 'utf8'))
      assert.equal(raw.carry, '## 上次停在这\n- 旧话', '没进上下文就不能清——这一轮她根本没看到')
      assert.equal(
        handoffArmed(HER_SESSION),
        true,
        '没读到的这一轮不撤开关，下一次组装 prompt 时直接就能读到（2026-11-28，外部反馈 m00618）',
      )

      // 下一轮他再开口：这一回宿主真组装了 prompt（身份段把页面读出来）。看到之后才撤。
      //
      // 注意顺序：armed 从上一轮起就是 true，而 onHuman 里的 armHandoff 会顺手清掉
      // 「她看到了」那个记号（新的一轮重新算）。所以先假装她看到过、再等这个记号被
      // 清掉——它变假就说明第二轮真认领完了，这时再标一次才算数。
      markHandoffShown(HER_SESSION)
      ctx.emit('session/event', session(HER_SESSION), humanMsg('你看到我说的了吗'))
      await waitFor(async () => !handoffShown(HER_SESSION))
      markHandoffShown(HER_SESSION)
      ctx.emit('session/event', session(HER_SESSION), TURN_END)
      const gone = await waitFor(async () => {
        const r = JSON.parse(await readFile(join(paths(root).root, 'home.json'), 'utf8'))
        return 'carry' in r ? null : r
      })
      assert.equal(gone.carry, undefined, '她真看到之后才撤')
    } finally {
      off()
    }
  } finally {
    resetHandoff()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 2026-11-22（issue #171）：换房之后他还在旧房间里说话，家被认回旧窗口、carry 也被清掉，
// 从此每一轮 handoffArmed 都是 false —— 旧写法照样记「没进上下文」，真机一晚上刷了 79 条。
test('没摆过交接页的普通一轮：不记「没进上下文」', async () => {
  const root = await tmpRoot({
    turns: 5,
    rotatedTo: 's-new-1',
    rotatedAt: new Date(Date.now() - 60_000).toISOString(),
  })
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const logs = []
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: (m) => logs.push(String(m)) })
    try {
      ctx.emit('session/event', session(HER_SESSION), humanMsg('还在旧房间里说一句'))
      ctx.emit('session/event', session(HER_SESSION), TURN_END)
      const st = await waitFor(async () => {
        const s = await homeStatus(root)
        return s.turns > 5 ? s : null
      })
      assert.equal(st.turns, 6, '轮次照常结')
      await settled()
      assert.equal(
        logs.filter((m) => m.includes('交接页没进这一轮的上下文')).length,
        0,
        '这一轮根本没摆过交接页，不该报「没进上下文」',
      )
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('注销之后就不再记了', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    off()
    ctx.emit('session/event', session(), humanMsg('注销之后说的话'))
    ctx.emit('session/event', session(), TURN_END)
    await settled()
    assert.equal((await homeStatus(root)).turns, 0)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 2026-11-06（外部日志：只读实例照样往共享事件流里写 seen:）。
// 观测者以前无条件写盘：看到「他来过」就 appendEvent，从不过问这个家是不是自己的。
// 于是一个数据目录被两个实例开着时，日志里出现同一毫秒的重复 seen:。
test('被占用的实例（tenant.ok=false）：一句都不许写进共享事件流', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const tenant = { ok: false, instanceId: 'inst-a', why: '这个数据目录已经被另一个插件实例占着' }
    const off = registerTurns(ctx, { root, tenant, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('在她屋里说一句'))
      ctx.emit('session/event', session('s-qq'), humanMsg('在别的会话说一句'))
      ctx.emit('session/event', session(), TURN_END)
      await settled()

      const { events } = await readEvents(root)
      assert.equal(
        events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length,
        0,
        '房主不是自己，连记账行都不该落盘',
      )
      assert.equal((await homeStatus(root)).turns, 0, '轮数也不该涨')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('占用权是中途丢的：拿到的是活引用，丢了之后立刻停写', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const tenant = { ok: true, instanceId: 'inst-a', why: '' }
    const off = registerTurns(ctx, { root, tenant, log: () => {} })
    try {
      // 心跳续不上（真机日志里的「占用权丢了」）——同一个对象被原地改写
      tenant.ok = false
      tenant.why = '这个家已经被另一个实例接管了，之后不再写入。'

      ctx.emit('session/event', session('s-qq'), humanMsg('丢了之后还说话'))
      await settled()

      const { events } = await readEvents(root)
      assert.equal(
        events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length,
        0,
        '注册时是房主不算数，写的那一刻才算',
      )
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('占用权丢的时候整个对象被换掉：tenant 传的是函数，换掉之后立刻停写', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    // index.js 的写法：tenancy.tenant 丢的时候是换成一个新对象，不是原地改
    const tenancy = { tenant: { ok: true, instanceId: 'inst-a', why: '' } }
    const off = registerTurns(ctx, { root, tenant: () => tenancy.tenant, log: () => {} })
    try {
      tenancy.tenant = { ok: false, instanceId: 'inst-a', why: '这个家已经被另一个实例接管了，之后不再写入。' }

      ctx.emit('session/event', session('s-qq'), humanMsg('丢了之后还说话'))
      await settled()

      const { events } = await readEvents(root)
      assert.equal(
        events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length,
        0,
        '注册时拿到的那个对象还是 ok:true，不能认它',
      )
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('同一进程里重复注册：只挂一个观察者，seen: 不会写两遍', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const off1 = registerTurns(ctx, { root, log: () => {} })
    const off2 = registerTurns(ctx, { root, log: () => {} })
    try {
      // 用桥那条路（kind:'qq'）：2026-11-11 起本机其他 DSH 会话不再记 seen，
      // 这条用例要测的是「重复注册只写一遍」，所以走仍然会记账的外渠道。
      ctx.emit('session/event', session('s-qq'), {
        type: 'user/message',
        data: {
          id: 'qq-dup-1',
          role: 'user',
          content: [{ type: 'text', text: '同一句话' }],
          source: { kind: 'qq' },
        },
      })
      await settled()

      const { events } = await readEvents(root)
      assert.equal(
        events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length,
        1,
        '两个写者各写一遍 = 同一毫秒的两条 seen:，事件流就不能当证据了',
      )
    } finally {
      off1()
      off2()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('群聊里他本人说的一句（owner:true）：进记忆，但不算他来过（2026-11-08，用户 m00394）', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      const ownerMsg = {
        type: 'user/message',
        data: {
          id: 'g-owner-1',
          role: 'user',
          content: [{ type: 'text', text: '嗯。这个版本我打算先发一版试试看，有问题再说。' }],
          // 桥按 QQ 号判出来「这是主人」，写在 source 上（docs/桥接契约.md §7.1）
          source: { kind: 'qq', scene: 'group', owner: true },
        },
      }
      ctx.emit('session/event', session('s-group'), ownerMsg)
      ctx.emit('session/event', session('s-group'), TURN_END)
      await settled()

      const { events } = await readEvents(root)
      const heard = events.filter((e) => e.type === 'heard')
      assert.equal(heard.length, 1, '群里他本人说的那句要进记忆')
      assert.equal(heard[0].scene, 'group', '场次要留下，她翻到时才知道这是在群里说的')
      assert.equal(heard[0].source, 'system', 'heard 只能系统侧写——她能伪造就等于能编一句「他说过」')
      assert.match(heard[0].text, /先发一版/)

      // 边界：进记忆 ≠ 他来找过她
      assert.equal((await homeStatus(root)).turns, 0, '群里说话不涨轮数')
      const seen = events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:'))
      assert.equal(seen.length, 0, '群里说十句也不该让冷落检测以为他一直在')

      // 群友的话一条都不进：同一轮里再灌一条不带 owner 的
      ctx.emit('session/event', session('s-group'), {
        type: 'user/message',
        data: {
          id: 'g-other-1',
          role: 'user',
          content: [{ type: 'text', text: '群里另一个人插了句嘴，说的也挺长的一段话。' }],
          source: { kind: 'qq', scene: 'group' },
        },
      })
      ctx.emit('session/event', session('s-group'), TURN_END)
      await settled()
      const after = (await readEvents(root)).events.filter((e) => e.type === 'heard')
      assert.equal(after.length, 1, '群友的话不进记忆——这是产品边界，不是遗漏')
      assert.ok(!after.some((e) => String(e.text).includes('插了句嘴')))
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('一条带小标题和列表的回答只落一条事件，不按空行拆（issue #98）', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      const said = [
        '**运行状态**',
        '- 启动行：`===== 启动 0.9.3`',
        '- 两组新东西还没开始动',
        '---',
        '**接下来做什么**',
        '先把这一轮结完，再看别的。',
      ].join('\n\n')
      ctx.emit('session/event', session(), humanMsg('你现在什么状态'))
      await settled()
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: said }]))
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await homeStatus(root)).turns === 1)

      const { events } = await readEvents(root)
      const rows = events.filter((e) => e.type === 'utterance')
      assert.equal(rows.length, 1, '一条回答就是一条事件，不按段落拆')
      assert.equal(rows[0].text, said, '整段原样留着，小标题和列表都在这条里')
      assert.deepEqual(rows[0].flags, ['uncommitted'])
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('真的超过一条事件的上限时才切开，每段都不超（issue #98）', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      const para = (n) => `${n}、`.repeat(300) // 每段 600 字
      const first = [para(1), '我折了一把纸剑。', para(2)].join('\n\n')
      const second = [para(3), '我刻了一枚印章。', para(4)].join('\n\n')
      const said = [first, second].join('\n\n')
      assert.ok(said.length > TURN_TEXT_MAX)
      ctx.emit('session/event', session(), humanMsg('说长一点'))
      await settled()
      // 两条消息各自不超过上限，合起来超过：这才是「一条事件装不下」的真实场景
      // （单条消息在收集时已经被 cut() 截到 TURN_TEXT_MAX）。
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: first }]))
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: second }]))
      ctx.emit('session/event', session(), TURN_END)
      // 这一轮要切开再写好几条 utterance，Windows CI 上并行跑别的文件时磁盘一挤，
      // 15 秒的默认等待会偶发不够（2026-11-29 的 1.1.4 发布里红过一次）。放宽到 60 秒。
      await waitFor(async () => (await homeStatus(root)).turns === 1, 60000)

      const { events } = await readEvents(root)
      const rows = events.filter((e) => e.type === 'utterance')
      assert.ok(rows.length > 1, '一条事件装不下，才切成几条')
      for (const r of rows) assert.ok(String(r.text).length <= TURN_TEXT_MAX, '每条都不超过上限')
      assert.equal(rows.map((r) => r.text).join('\n\n'), said, '切开之后拼回去还是原来那段')
      const claims = events.filter((e) => e.type === 'meta' && e.text.startsWith('claim:'))
      assert.equal(claims.length, 2)
      for (const c of claims) {
        const object = c.text.split(' ').at(-1)
        assert.deepEqual(c.refs, rows.filter((r) => r.text.includes(object)).map((r) => r.id), object)
      }
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 宿主 0.2.2-rc.2 的「继续」，在她家里：一轮因为限流、断流失败（turn/end 的
// reason 是 error）时这边照常结账——turns +1、talk-recent 记一轮、her 是空的。
// 他点「继续」，宿主发来 kind 'retry'、正文为空的 user/message，她在新的一轮里
// 才把话答上。原来空正文不建 pending，她这一轮说的话没人收：utterance 不写，
// talk-recent 那一轮的 her 一直是空的，换会话时带过去的只有他那半句。
const TURN_END_FAILED = {
  type: 'turn/end',
  data: { reason: { kind: 'error', error: { code: 'RATE_LIMIT' } } },
}

/**
 * 等 onHuman 把一条消息收完。「继续」的正文是空的，收下它不写盘，没有东西可以
 * waitFor；固定睡 80ms 在机器忙的时候不够（onHuman 里要读 home.json、读事件流）。
 * 这里把同样的读盘多走几遍再睡一下：机器越忙，等得越久。
 */
async function landed(root) {
  for (let i = 0; i < 25; i++) {
    await homeStatus(root)
    await readEvents(root)
  }
  await settled()
}

/**
 * 等盘上的样子对上（结账是异步的）。两次读之间隔开一点：Windows 上读得太密，
 * 那边改名落盘会被顶掉，而 bumpTurns / talkmem 写不上是不出声的。
 */
const waitSlow = (fn) =>
  waitFor(async () => {
    if (await fn()) return true
    await new Promise((r) => setTimeout(r, 60))
    return false
  })
const waitTurns = (root, n) => waitSlow(async () => (await homeStatus(root)).turns === n)
const waitExchanges = (root, want) =>
  waitSlow(async () => {
    const got = (await recentExchanges(root)).map((r) => [r.me, r.her])
    return JSON.stringify(got) === JSON.stringify(want)
  })

const utterances = async (root) => {
  const { events } = await readEvents(root)
  return events.filter((e) => e.type === 'utterance')
}

test('她家里一轮失败后点「继续」：她答的那句补进那一轮，轮数不再涨', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('今天过得怎么样'))
      await settled()
      ctx.emit('session/event', session(), TURN_END_FAILED)
      await waitTurns(root, 1)
      assert.deepEqual(
        (await recentExchanges(root)).map((r) => [r.me, r.her]),
        [['今天过得怎么样', '']],
        '失败的那一轮照旧结账，她那半边是空的',
      )
      const eventsBefore = (await readEvents(root)).events.length

      ctx.emit('session/event', session(), retryMsg())
      await landed(root)
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '挺好的，下午晒了会儿太阳。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await utterances(root)).length === 1)
      await waitExchanges(root, [['今天过得怎么样', '挺好的，下午晒了会儿太阳。']])
      await settled()

      const rows = await utterances(root)
      assert.equal(rows[0].text, '挺好的，下午晒了会儿太阳。')
      assert.deepEqual(rows[0].flags, ['uncommitted'], '和平常一轮一样，只留证')
      assert.deepEqual(
        (await recentExchanges(root)).map((r) => [r.me, r.her]),
        [['今天过得怎么样', '挺好的，下午晒了会儿太阳。']],
        '补进失败的那一轮，不新开一轮',
      )
      assert.equal((await homeStatus(root)).turns, 1, '他没有再说话，轮数不涨')
      assert.equal(await seenCount(root), 1, '一轮一条 seen，「继续」不再写一条')
      assert.equal(
        (await readEvents(root)).events.length,
        eventsBefore + 1,
        '「继续」那一轮只多她那一条 utterance（不旁听、不写别的）',
      )
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('失败前她已经说出口半句：「继续」之后的话接在后面', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('讲讲那本书'))
      await waitFor(async () => (await seenCount(root)) === 1)
      await settled()
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '它前半本写得慢，' }]))
      ctx.emit('session/event', session(), TURN_END_FAILED)
      await waitTurns(root, 1)

      ctx.emit('session/event', session(), retryMsg())
      await landed(root)
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '后半本才好看。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await utterances(root)).length === 2)
      await waitExchanges(root, [['讲讲那本书', '它前半本写得慢， 后半本才好看。']])

      assert.deepEqual(
        (await recentExchanges(root)).map((r) => [r.me, r.her]),
        [['讲讲那本书', '它前半本写得慢， 后半本才好看。']],
      )
      assert.deepEqual((await utterances(root)).map((e) => e.text), ['它前半本写得慢，', '后半本才好看。'])
      assert.equal((await homeStatus(root)).turns, 1)
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('「继续」又失败、再点一次才答上：仍然补进同一轮', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('在吗'))
      await settled()
      ctx.emit('session/event', session(), TURN_END_FAILED)
      await waitTurns(root, 1)

      ctx.emit('session/event', session(), retryMsg())
      await landed(root)
      ctx.emit('session/event', session(), TURN_END_FAILED)
      await landed(root)
      assert.deepEqual((await recentExchanges(root)).map((r) => [r.me, r.her]), [['在吗', '']])

      ctx.emit('session/event', session(), retryMsg())
      await landed(root)
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '在。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await waitFor(async () => (await utterances(root)).length === 1)
      await waitExchanges(root, [['在吗', '在。']])

      assert.deepEqual((await recentExchanges(root)).map((r) => [r.me, r.her]), [['在吗', '在。']])
      assert.equal((await homeStatus(root)).turns, 1)
      assert.equal(await seenCount(root), 1)
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('中间隔了别的一轮（叫醒）再来的「继续」：不认，不把她的话安到上一轮人话下面', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('今天过得怎么样'))
      await settled()
      ctx.emit('session/event', session(), TURN_END_FAILED)
      await waitTurns(root, 1)

      // 她自己醒的一轮，也失败了
      ctx.emit('session/event', session(), pluginMsg(' '))
      ctx.emit('session/event', session(), TURN_END_FAILED)
      await landed(root)

      ctx.emit('session/event', session(), retryMsg())
      await landed(root)
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '醒了，看了看窗外。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await landed(root)

      assert.deepEqual(
        (await recentExchanges(root)).map((r) => [r.me, r.her]),
        [['今天过得怎么样', '']],
        '续的是叫醒那一轮，和他那句没关系',
      )
      assert.equal((await utterances(root)).length, 0, '和叫醒轮一样不记')
      assert.equal((await homeStatus(root)).turns, 1)
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('「继续」那一轮里他又开口：算新的一轮，照常结账', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('今天过得怎么样'))
      await settled()
      ctx.emit('session/event', session(), TURN_END_FAILED)
      await waitTurns(root, 1)

      ctx.emit('session/event', session(), retryMsg())
      await landed(root)
      ctx.emit('session/event', session(), humanMsg('算了，先说说晚饭'))
      await waitFor(async () => (await seenCount(root)) === 2)
      await settled()
      ctx.emit('session/event', session(), herMsg([{ type: 'text', text: '晚饭想吃面。' }]))
      ctx.emit('session/event', session(), TURN_END)
      await waitTurns(root, 2)

      assert.deepEqual(
        (await recentExchanges(root)).map((r) => [r.me, r.her]),
        [['今天过得怎么样', ''], ['算了，先说说晚饭', '晚饭想吃面。']],
      )
      assert.equal(await seenCount(root), 2, '他又开了一次口')
      assert.equal((await utterances(root)).length, 1)
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 2026-11-14（外部报告：整轮只有思考、没有正文，日志里一个字都没有）
// 真机证据：assistant/message 只有 reasoning 块，turn 正常结束，用户看到的是「她没回话」。
// 根因在模型/宿主那一侧（插件对 assistant 输出只读，也删不了 text 块），改不了；
// 但「什么都没留」是自己的缺口。这一组钉的是留痕，不是行为：轮次照结、her 照旧为空，
// 只多一行日志，让下一次同类报告有据可查。
test('整轮只有思考没有正文：留一行日志，轮次照结、her 为空', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const logs = []
    const off = registerTurns(ctx, { root, log: (...a) => logs.push(a.join(' ')) })
    try {
      ctx.emit('session/event', session(), humanMsg('嗯'))
      await waitFor(async () => (await seenCount(root)) === 1)
      ctx.emit(
        'session/event',
        session(),
        herMsg([{ type: 'reasoning', text: '他就说了个「嗯」。别多说，写一句就好。' }], {
          usage: { inputTokens: 243, outputTokens: 136 },
        }),
      )
      ctx.emit('session/event', session(), TURN_END)
      await waitTurns(root, 1)

      assert.ok(
        logs.some((l) => l.includes('只有思考没有正文') && l.includes('136')),
        `这一步要留痕（日志：${logs.join(' | ') || '空'}）`,
      )
      assert.deepEqual(
        (await recentExchanges(root)).map((r) => [r.me, r.her]),
        [['嗯', '']],
        '没写正文也照旧记这一轮（her 为空是既有口径）',
      )
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('正常说了话的一轮：不打「只有思考没有正文」那行', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, { chat: { rotateAfter: 40 } })
    const { ctx } = fakeCtx()
    const logs = []
    const off = registerTurns(ctx, { root, log: (...a) => logs.push(a.join(' ')) })
    try {
      ctx.emit('session/event', session(), humanMsg('嗯'))
      await waitFor(async () => (await seenCount(root)) === 1)
      ctx.emit(
        'session/event',
        session(),
        herMsg([
          { type: 'reasoning', text: '想想他这句是什么意思。' },
          { type: 'text', text: '嗯，我在。' },
        ]),
      )
      ctx.emit('session/event', session(), TURN_END)
      await waitTurns(root, 1)

      assert.equal(
        logs.filter((l) => l.includes('只有思考没有正文')).length,
        0,
        `正常轮次不该刷这行（日志：${logs.join(' | ') || '空'}）`,
      )
      assert.deepEqual(
        (await recentExchanges(root)).map((r) => [r.me, r.her]),
        [['嗯', '嗯，我在。']],
      )
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 2026-11-06 那个「叫醒处境串进下一轮」的老毛病，现在撤得掉，但撤的时候不留痕：
// 下一次再收到「只思考不说话」的报告，光看日志分不出是不是它。开口时留一行。
test('他一开口撤掉叫醒处境时留一行（下一次同类报告能对上）', async () => {
  const root = await tmpRoot()
  try {
    clearWakeSection()
    setWakeSection('这一轮是你自己的，不用回应任何人；不想说就什么都别写。', HER_SESSION)
    const { ctx } = fakeCtx()
    const logs = []
    const off = registerTurns(ctx, { root, log: (...a) => logs.push(a.join(' ')) })
    try {
      ctx.emit('session/event', session(), humanMsg('在吗'))
      await waitFor(() => getWakeSection(HER_SESSION) === '')
      assert.ok(
        logs.some((l) => l.includes('处境被撤掉')),
        `撤掉要留一行（日志：${logs.join(' | ') || '空'}）`,
      )
    } finally {
      off()
      clearWakeSection()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('检验卡的回话算不算一次检验：编号和材料都要（2026-11-21，用户 m03644）', () => {
  const id = 'b1k2m3n4p5q6r7s8t9u0v1w2'
  // 带了编号、也引了这一轮的材料，且她说改了 → 记一次 changed
  assert.deepEqual(testAnswerCredit(`「${id}」这条我改了口：视频里那句「先看结果」让我把顺序反过来。`, id), {
    ok: true,
    verdict: 'changed',
  })
  // 带编号、对了材料，结论是「还站得住」→ 也算一次（卡本来就允许没有结论）
  assert.deepEqual(testAnswerCredit(`${id} 对过了，11 月 18 号那条评论确实是我回过的。`, id), {
    ok: true,
    verdict: 'held',
  })
  // 只带编号、没说任何材料 → 不记
  assert.equal(testAnswerCredit(`${id} 我还是这么想。`, id).ok, false)
  // 她自己说还没碰上 → 不记（卡里特意留的口子）
  assert.equal(testAnswerCredit(`${id} 今天没碰上什么新东西。`, id).ok, false)
  // 引了材料但没带编号 → 不记（没法知道她说的是哪条）
  assert.equal(testAnswerCredit('视频里那句「先看结果」让我改口了。', id).ok, false)
})

test('bridge.dirs 里桥直接 append 的 kind:user 也算他来过（issue #180 后续）', async () => {
  const root = await tmpRoot()
  const bridgeDir = 'D:\\fish-bridge-ws'
  setBridgeDirs([bridgeDir])
  try {
    await writeCfg(root, { memory: { hearEvery: 1 } })
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      const at = (id, cwd) => ({ header: { id, cwd }, id })
      const raw = (text, id) => ({
        type: 'user/message',
        data: { id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } },
      })
      // 声明的目录 + 已认领：三样都没有的 kind:user 当成桥来信。
      markBridgeSession('s-bridge', '')
      ctx.emit('session/event', at('s-bridge', bridgeDir), raw('今天下班路上看见一家新开的面馆，晚上想去试试', 'm-dir-a'))
      await settled()
      ctx.emit('session/event', at('s-bridge', bridgeDir), herMsg([{ type: 'text', text: '面条吧。' }]))
      ctx.emit('session/event', at('s-bridge', bridgeDir), TURN_END)
      await waitFor(async () => (await homeStatus(root)).turns === 1)
      await settled()
      const after = await readEvents(root)
      assert.equal(after.events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length, 1, '他来过')
      assert.equal(
        after.events.filter((e) => e.type === 'utterance' && Array.isArray(e.flags) && e.flags.includes('uncommitted')).length,
        1,
        '她的回复记成 uncommitted',
      )
      // 同样的来信，但会话不在声明的目录里：仍退回 unknown，不涨轮。
      markBridgeSession('s-bridge-2', '')
      ctx.emit('session/event', at('s-bridge-2', 'D:\\somewhere-else'), raw('这句话不该算', 'm-dir-b'))
      await settled()
      assert.equal((await homeStatus(root)).turns, 1, '目录没声明就不认')
    } finally {
      off()
      forgetClaimed('s-bridge')
      forgetClaimed('s-bridge-2')
    }
  } finally {
    setBridgeDirs([])
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})



test('她家目录里的裸 kind:user：不填 bridge.dirs 不再当桥（2026-12-14，m01547）', async () => {
  const root = await tmpRoot()
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      setBridgeDirs([])
      const cwd = paths(root).herDir
      const s = { header: { id: 's-home-bridge', cwd }, id: 's-home-bridge' }
      ctx.emit('session/event', s, {
        type: 'user/message',
        data: {
          id: 'hb-1',
          role: 'user',
          content: [{ type: 'text', text: '今天下班路上看见一家新开的面馆，晚上想去试试' }],
          source: { kind: 'user' },
        },
      })
      await settled()
      const { events } = await readEvents(root)
      assert.equal(events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length, 0,
        '裸 kind:user 在没配置的目录里不算他来过，哪怕是她家目录')
      assert.equal((await homeStatus(root)).turns, 0, '也不涨轮数')
      // 显式配置成桥目录后，同形状的消息才恢复为桥来信。
      setBridgeDirs([cwd])
      ctx.emit('session/event', s, {
        type: 'user/message',
        data: {
          id: 'hb-2',
          role: 'user',
          content: [{ type: 'text', text: '现在我把这个目录配成桥目录了' }],
          source: { kind: 'user' },
        },
      })
      await settled()
      const after = await readEvents(root)
      assert.equal(after.events.filter((e) => e.type === 'meta' && String(e.text).startsWith('seen:')).length, 1)
      ctx.emit('session/event', s, herMsg([{ type: 'text', text: '那就去试试。' }]))
      ctx.emit('session/event', s, TURN_END)
      await settled()
      assert.equal((await homeStatus(root)).turns, 1, '桥的话算一轮')
      const ex = await recentExchanges(root)
      assert.equal(ex.length, 1, '她的回复写成聊天行')
      // 另一个目录里同形状的会话：不算她的，但要被记进「未认领」，设置页才看得见。
      const other = { header: { id: 's-other-bridge', cwd: 'D:\\somewhere-else' }, id: 's-other-bridge' }
      ctx.emit('session/event', other, {
        type: 'user/message',
        data: { id: 'ob-1', role: 'user', content: [{ type: 'text', text: '在别处说一句' }], source: { kind: 'user' } },
      })
      await settled()
      assert.equal((await homeStatus(root)).turns, 1, '别处的会话不涨她的轮数')
      const un = await listUnclaimed(root)
      assert.equal(un.some((u) => u.sessionId === 's-other-bridge'), true)
    } finally {
      off()
      forgetClaimed('s-home-bridge')
      setBridgeDirs([])
    }
  } finally {
    setBridgeDirs([])
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 2026-11-30（外部报告：导入时写错的称呼再也改不回来；用户 m01825 拍板 A+B）：
// 他本人在会话里说「以后叫我 X」，落一条 name-set —— 但只在她起过名之后。
// 这两条钉的是「真机上那条路真的接上了」：事件从 session/event 进来、走 onHuman。
test('他本人在会话里改口：她起过名之后，那句「以后叫我」才写成称呼（2026-11-30）', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, {})
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await appendEvent({ type: 'utterance', text: '以后叫你「阿辰」。' }, { day: 1, stage: 1, source: 'tool' }, root)
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('以后叫我俊儇。'))
      await settled()
      const { events } = await readEvents(root)
      const sets = events.filter((e) => e.type === 'meta' && String(e.text).startsWith(NAME_SET_PREFIX))
      assert.equal(sets.length, 1, '他说了一句，就该落一条')
      assert.equal(String(sets[0].text), `${NAME_SET_PREFIX}俊儇`)
      assert.equal(deriveSelf(events).name, '俊儇', '身份文档下一轮就按这个名字喊他')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('还没起过名的时候，他那句「以后叫我」不会自己变成称呼（2026-11-30）', async () => {
  const root = await tmpRoot()
  try {
    await writeCfg(root, {})
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    // 只有导入带来的猜测，她还没正式起过名
    await appendEvent({ type: 'meta', text: 'import-name:林汐' }, { day: 1, stage: 1, source: 'system' }, root)
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      ctx.emit('session/event', session(), humanMsg('以后叫我俊儇。'))
      await settled()
      const { events } = await readEvents(root)
      assert.equal(
        events.filter((e) => e.type === 'meta' && String(e.text).startsWith(NAME_SET_PREFIX)).length,
        0,
        '起名这件事留给她，他不能绕过',
      )
      assert.equal(deriveSelf(events).name, '林汐')
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

// 2026-12-02（外部反馈：群里别人自我介绍「我是林汐，喊我汐就好」被当成他改称呼）：
// 改称呼这条路只能在他本人私聊/书房说话时开。群聊、外客、以及桥没声明场次时
// 递进来的「他在群里跟你说话了…」那种转述，一律不算。
const renameMetas = (events) => events.filter(
  (e) => e.type === 'meta' && String(e.text).startsWith(NAME_SET_PREFIX),
)

async function withNamedRoot(fn) {
  const root = await tmpRoot()
  try {
    await writeCfg(root, {})
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await appendEvent({ type: 'utterance', text: '以后叫你「阿辰」。' }, { day: 1, stage: 1, source: 'tool' }, root)
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      return await fn(root, ctx)
    } finally {
      off()
    }
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
}

test('群聊里别人说「喊我汐就好」：不算他改称呼（2026-12-02）', async () => {
  await withNamedRoot(async (root, ctx) => {
    ctx.emit('session/event', session(), humanMsg('以后叫我俊儇。', { scene: 'group' }))
    await settled()
    const { events } = await readEvents(root)
    assert.equal(renameMetas(events).length, 0, '群聊不是他本人在改口')
    assert.equal(deriveSelf(events).name, '阿辰', '她起的名字照旧')
  })
})

test('外客那句「以后叫我」不算他改称呼（2026-12-02）', async () => {
  await withNamedRoot(async (root, ctx) => {
    ctx.emit('session/event', session(), humanMsg('以后叫我俊儇。', { guest: true }))
    await settled()
    assert.equal(renameMetas((await readEvents(root)).events).length, 0)
  })
})

test('桥没声明场次、正文是群消息转述：不从他人口中认他的称呼（2026-12-02）', async () => {
  await withNamedRoot(async (root, ctx) => {
    const relayed = [
      '他在群里跟你说话了（汐）。这个群是 20002。',
      '',
      '沐点你好，我是林汐，喊我汐就好。',
    ].join('\n')
    ctx.emit('session/event', session(), humanMsg(relayed))
    await settled()
    const { events } = await readEvents(root)
    assert.equal(renameMetas(events).length, 0, '群里别人的自我介绍不该写成他的称呼')
    assert.equal(deriveSelf(events).name, '阿辰')
  })
})

// 2026-12-30：QQ 桥把他的私聊直接 prompt 进她的会话（rpcId 是 sys-im-qq-…-a），不走 /say、也不登记来源，
// 这边按插件消息放下，他在 QQ 上说「以后叫我 X」就一直没人记。只补这一样：不涨轮数、不写「他来过」。
const qqMsg = (text, mark = 'a', n = 1) => ({
  type: 'user/message',
  data: { id: `qq-${n}-${mark}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user', rpcId: `sys-im-qq-1700000000001-${n}-${mark}` } },
})
const qqPrivate = (...said) => ['（QQ 私聊 · 主人 · qq:private:10001）', ...said].join('\n')

test('他在 QQ 私聊里改口：记下来，但不算一轮、也不写「他来过」（2026-12-30）', async () => {
  for (const [what, text] of [
    ['平常话写法', qqPrivate('19:36 小满（QQ 10001）私聊你，这条编号 123：', '　　[图片:一只猫]以后叫我俊儇吧')],
    ['攒成一轮的两条', qqPrivate('这个私聊里接连来了 2 条，攒成这一轮一起给你，按先后排：', '19:36 小满（QQ 10001）私聊你，这条编号 123：', '　　在吗', '19:37 小满（QQ 10001）私聊你，这条编号 124：', '　　以后叫我俊儇吧')],
    ['信封写法', qqPrivate('<user_message qq="10001" nickname="小满" mid="123">', '以后叫我俊儇吧', '</user_message>')],
  ]) {
    await withNamedRoot(async (root, ctx) => {
      ctx.emit('session/event', session(), qqMsg(text))
      await settled()
      const { events } = await readEvents(root)
      assert.deepEqual(renameMetas(events).map((e) => e.text), [`${NAME_SET_PREFIX}俊儇`], what)
      assert.equal(events.filter((e) => String(e.text).startsWith('seen:')).length, 0, `${what}：来没来过归桥管`)
      assert.equal((await homeStatus(root)).turns, 0, `${what}：不涨轮数`)
    })
  }
})

test('QQ 上不能确定是他本人在私聊里说的，一律不改称呼（2026-12-30）', async () => {
  const HEAD = '19:36 小满（QQ 10001）私聊你，这条编号 123：'
  const SAID = '　　以后叫我阿满吧'
  const cases = {
    群里他自己说的: [['（QQ 群 示例群 · qq:group:20002）', '19:36 小满（QQ 10001，管理员）在群里说，这条编号 123：', SAID].join('\n'), 'a'],
    群友说的: [['（QQ 群 示例群 · qq:group:20002）', '19:36 阿明（QQ 10002，成员）在群里@了你，这条编号 123：', SAID].join('\n'), 'm'],
    来客的私聊: [['（QQ 私聊 · 阿明 · qq:private:10002）', '19:36 阿明（QQ 10002）私聊你，这条编号 123：', SAID].join('\n'), 'm'],
    带着别人的话: [qqPrivate(HEAD, SAID), 'x'],
    号对不上: [qqPrivate('19:36 阿明（QQ 10002）私聊你，这条编号 123：', SAID), 'a'],
    信封上的号对不上: [qqPrivate('<user_message qq="10002" nickname="阿明" mid="1">', '以后叫我阿满吧', '</user_message>'), 'a'],
    引用别人的话: [qqPrivate(HEAD, '　　引用了 阿明 的话：以后叫我阿满吧', '　　这人好好玩'), 'a'],
    引用的老写法: [qqPrivate(HEAD, '　　[引用]阿明: 以后叫我阿满吧', '　　这人好好玩'), 'a'],
    转发聊天记录: [qqPrivate(HEAD, '　　一段合并转发（编号 9）：', '　　阿明：以后叫我阿满吧'), 'a'],
    桥自己加的几行: [qqPrivate(HEAD, '　　在吗', '他以前说过：', '以后叫我阿满吧'), 'a'],
    没有抬头: [[HEAD, SAID].join('\n'), 'a'],
    同一轮里混着群里的: [qqPrivate(HEAD, '　　在吗', '（QQ 群 示例群 · qq:group:20002）', '19:36 阿明（QQ 10002，成员）在群里说，这条编号 124：', SAID), 'a'],
  }
  for (const [what, [text, mark]] of Object.entries(cases)) {
    await withNamedRoot(async (root, ctx) => {
      ctx.emit('session/event', session(), qqMsg(text, mark))
      await settled()
      const { events } = await readEvents(root)
      assert.equal(renameMetas(events).length, 0, what)
      assert.equal(deriveSelf(events).name, '阿辰', what)
    })
  }
  // 不是她的会话；填了 bridge.ownerIds 而号不在里面
  await withNamedRoot(async (root, ctx) => {
    ctx.emit('session/event', session('s-other'), qqMsg(qqPrivate(HEAD, SAID)))
    await settled()
    assert.equal(renameMetas((await readEvents(root)).events).length, 0, '别的会话')
    await writeCfg(root, { bridge: { ownerIds: ['10009'] } })
    ctx.emit('session/event', session(), qqMsg(qqPrivate(HEAD, SAID), 'a', 2))
    await settled()
    assert.equal(renameMetas((await readEvents(root)).events).length, 0, '名单里没有这个号')
    await writeCfg(root, { bridge: { ownerIds: ['10001'] } })
    ctx.emit('session/event', session(), qqMsg(qqPrivate(HEAD, SAID), 'a', 3))
    await settled()
    assert.equal(renameMetas((await readEvents(root)).events).length, 1, '名单里有这个号就照记')
  })
})

test('家里和桥房各有一轮同时没结清：两轮各自结账，不互相覆盖（审计 G04-01）', async () => {
  const root = await tmpRoot()
  const BRIDGE = 's-bridge-g04'
  const { ctx } = fakeCtx()
  const off = registerTurns(ctx, { root, log: () => {} })
  try {
    markBridgeSession(BRIDGE, 'user')
    ctx.emit('session/event', session(HER_SESSION), humanMsg('家里先开口的这一句。', { rpcId: 'rpc-g04-home' }))
    ctx.emit('session/event', session(BRIDGE), humanMsg('桥这边后开口的这一句。', { rpcId: 'rpc-g04-bridge' }))
    await settled()
    ctx.emit('session/event', session(HER_SESSION), herMsg([{ type: 'text', text: '家里这边回一句。' }]))
    ctx.emit('session/event', session(HER_SESSION), TURN_END)
    ctx.emit('session/event', session(BRIDGE), herMsg([{ type: 'text', text: '桥这边也回一句。' }]))
    ctx.emit('session/event', session(BRIDGE), TURN_END)
    await waitFor(async () => (await homeStatus(root)).turns === 2)
    await settled()
    assert.equal((await homeStatus(root)).turns, 2, '两间房各结一轮，不能只算后一间')
    const rows = await recentExchanges(root)
    assert.equal(rows.length, 2, '两轮的原话都该进聊记忆')
  } finally {
    off()
    forgetClaimed(BRIDGE)
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('这一轮是谁引起的：只有主人和她自己起头的才放报上来的工具，别人的、认不清的都收，轮到头就清', async () => {
  const root = await tmpRoot()
  resetPluginTools()
  clearDeclaredSources()
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    const say = (text, source) => ({ type: 'user/message', data: { id: `m-${Math.random()}`, role: 'user', content: [{ type: 'text', text }], source } })
    const emit = (msg) => ctx.emit('session/event', session(), msg)
    const end = () => ctx.emit('session/event', session(), TURN_END)
    const held = (name = 'telegram') => heldThisTurn(name, HER_SESSION)
    try {
      const others = {
        群友在群里说: say('在吗', { kind: 'user', rpcId: 'b-1', scene: 'group' }),
        主人自己在群里说: say('在吗', { kind: 'qq', scene: 'group', owner: true, rpcId: 'b-2' }),
        外客私聊: say('你好', { kind: 'qq', scene: 'private', guest: true, rpcId: 'b-3' }),
        共享访客: say('你好', { kind: 'user', rpcId: 'rpc-1', clientTimeZone: 'Asia/Shanghai', principal: { kind: 'guest' } }),
        认不清来源的: say('你好', { kind: 'user' }),
        桥没声明场次的群聊转述: say('他在群里跟你说话了（汐）。这个群是 20002。\n\n汐：在吗', { kind: 'user', rpcId: 'b-4' }),
        从say递进来的群聊: say('## 群里有人跟你说话', { kind: 'user', rpcId: 'say-2026-01-01-1-1' }),
        桥只递话不说是谁: say('在吗', { kind: 'user', rpcId: 'b-5' }),
        桥自己起的来源名: say('在吗', { kind: 'qq' }),
        只有别的插件写的上下文: say('刚才的群消息', { kind: 'plugin:某桥' }),
      }
      const mine = {
        桌面上打的字: humanMsg('在吗'),
        桌面上提到群聊: humanMsg('你在群里发个通知'),
        桥递进来的主人私聊: say('在吗', { kind: 'user', rpcId: 'say-owner-2026-01-01-1-2' }),
        桥写明是主人: say('在吗', { kind: 'qq', owner: true }),
        宿主标明是主人: humanMsg('在吗', { principal: { kind: 'owner' } }),
        插件自己叫醒: pluginMsg('你醒了'),
      }
      // 每一种后面都接一轮主人的：上一轮的账不能带过来，也不能把后面的一直收着。
      for (const [what, msg] of Object.entries(others)) {
        emit(msg)
        assert.equal(held(), true, `${what}：报上来的工具这一轮先收着`)
        assert.equal(held('compress'), false, `${what}：压缩上下文的照放`)
        end()
        emit(mine.桌面上打的字)
        assert.equal(held(), false, `${what}：这一轮完了就清`)
        end()
      }
      for (const [what, msg] of Object.entries(mine)) {
        emit(msg)
        assert.equal(held(), false, `${what}：没有别人，不收`)
        end()
      }
      // 主人先说、同一轮里群友又插进来：有过别人就一直算到这一轮完。
      emit(others.群友在群里说)
      emit(humanMsg('接着说'))
      assert.equal(held(), true)
      end()
      // 主人的话旁边有别的插件塞的上下文，不影响；塞的是群聊转述，就算有别人。
      emit(humanMsg('在吗'))
      emit(say('今天的天气', { kind: 'plugin:某插件' }))
      assert.equal(held(), false)
      emit(say('（群聊）汐：在吗', { kind: 'plugin:某桥' }))
      assert.equal(held(), true)
      end()
      // 群里那一轮失败了，点「继续」：正文是空的，按上一轮算，不能多出工具来。
      emit(say('', { kind: 'retry', rpcId: 'rpc-2', clientTimeZone: 'Asia/Shanghai' }))
      assert.equal(held(), true)
      end()
      emit(humanMsg('在吗'))
      end()
      emit(say('', { kind: 'retry', rpcId: 'rpc-3', clientTimeZone: 'Asia/Shanghai' }))
      assert.equal(held(), false, '主人自己那一轮再继续，照旧能用')
      end()
      await settled()
    } finally {
      off()
    }
  } finally {
    resetPluginTools()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('直播弹幕：照 fish-live 递话的样子走一遍，她能出声，别的插件报的收着；混进群消息就连出声也收', async () => {
  const root = await tmpRoot()
  resetPluginTools()
  clearDeclaredSources()
  try {
    const { ctx } = fakeCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    const say = (text, rpcId) => ({ type: 'user/message', data: { id: `m-${rpcId}`, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user', rpcId } } })
    const held = (name) => heldThisTurn(name, HER_SESSION)
    try {
      const danmaku = (n) => {
        const rpcId = `sys-im-live-170000000000${n}-${n}-m`
        ctx.emit('dsh-fish/source', { rpcId, scene: 'group', guest: true })
        ctx.emit('session/event', session(), say('（直播 · live:danmaku）\n【直播间】\n- 观众：唱首歌', rpcId))
      }
      danmaku(1)
      for (const n of ['live_say', 'live_block', 'live_end', 'mc_do', 'mc_chat', 'im_send', 'compress']) assert.equal(held(n), false, `弹幕那一轮要能用 ${n}`)
      for (const n of ['live_peek', 'telegram', 'acp_status', 'search_context', 'decompress']) assert.equal(held(n), true, `弹幕那一轮不放 ${n}`)
      ctx.emit('dsh-fish/source', { rpcId: 'b-1', scene: 'group' })
      ctx.emit('session/event', session(), say('在吗', 'b-1'))
      assert.equal(held('live_say'), true, '群里的话不替他们往直播间里说')
      assert.equal(held('im_send'), false)
      ctx.emit('session/event', session(), TURN_END)
      danmaku(2)
      assert.equal(held('live_say'), false, '下一轮只有弹幕，又能出声')
      ctx.emit('session/event', session(), TURN_END)
      await settled()
    } finally {
      off()
    }
  } finally {
    resetPluginTools()
    clearDeclaredSources()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('记账写不进盘时抛了：认不清的那句照样算有别人，不能让主人这一轮多出工具', async () => {
  resetPluginTools()
  const gone = join(await tmpRoot(), 'moved-away') // 搬家以后、重启以前，老目录就是这样没了的
  const { ctx } = fakeCtx()
  const lines = []
  const off = registerTurns(ctx, { root: gone, log: (...a) => lines.push(a.join(' ')) })
  try {
    ctx.emit('session/event', session(), { type: 'user/message', data: { id: 'm-1', role: 'user', content: [{ type: 'text', text: '在吗' }], source: { kind: 'schedule' } } })
    assert.equal(heldThisTurn('telegram', HER_SESSION), false, '前提：这一轮本来是她自己的')
    ctx.emit('session/event', session(), { type: 'user/message', data: { id: 'm-2', role: 'user', content: [{ type: 'text', text: '在吗' }], source: { kind: 'user' } } })
    assert.ok(lines.some((l) => l.includes('事件处理失败')), '前提：这一句真的写盘失败了')
    assert.equal(heldThisTurn('telegram', HER_SESSION), true)
    ctx.emit('session/event', session(), TURN_END)
    ctx.emit('session/event', session(), { type: 'user/message', data: { id: 'm-3', role: 'user', content: [{ type: 'text', text: '在吗' }], source: { kind: 'schedule' } } })
    assert.equal(heldThisTurn('telegram', HER_SESSION), false, '只管这一轮')
    await settled()
  } finally {
    off()
    resetPluginTools()
    await rm(join(gone, '..'), { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

/**
 * 派活那几下，照宿主发事件的样子和先后来：子会话建好（`agent/created`）、派的话放进它的收件箱
 * （`agent/inbox/spliced`）、它自己听见（`user/message`）；做完以后结果递回她这条，收件箱一下、听见一下。
 * 装不装 fish-subagent 都是这几个事件。
 */
async function withErrands(fn) {
  const root = await tmpRoot()
  resetPluginTools()
  clearDeclaredSources()
  const { ctx } = fakeCtx()
  const off = registerTurns(ctx, { root, log: () => {} })
  const hear = (id, source, text = '话') => ctx.emit('session/event', session(id), { type: 'user/message', data: { id: `m-${Math.random()}`, role: 'user', content: [{ type: 'text', text }], source } })
  const relay = (from, to, kind) => {
    const source = { kind, form: 'relay', senderSessionId: from }
    ctx.emit('session/event', session(to), { type: 'agent/inbox/spliced', data: { inserted: [{ id: 'q-1', source, content: [{ type: 'text', text: '话' }] }] } })
    return source
  }
  const h = {
    hear,
    owner: (text = '帮我查一下') => ctx.emit('session/event', session(), humanMsg(text)),
    group: () => hear(HER_SESSION, { kind: 'user', rpcId: 'b-1', scene: 'group' }, '在吗'),
    end: (id = HER_SESSION) => ctx.emit('session/event', session(id), TURN_END),
    created: (id, { by = HER_SESSION, origin = 'subagent', source = 'startup' } = {}) => ctx.emit('agent/created', { agent: { session: { id, header: { id, origin, parentSession: by } } }, source }),
    /** 派一个：建好、交代、它听见。 */
    send(id, by = HER_SESSION, how = {}) {
      h.created(id, { by, ...how })
      h.tell(id, by)
    },
    /** 接着交代、几个之间互相递话。 */
    tell(to, by = HER_SESSION) { hear(to, relay(by, to, 'agent-message')) },
    /** 做完了，结果递回来，新起一轮。返回这一轮收没收她的 subagent。 */
    back(id, { to = HER_SESSION, kind = 'subagent-settled' } = {}) {
      h.end(id)
      hear(to, relay(id, to, kind))
      return h.held(to)
    },
    held: (id = HER_SESSION) => heldThisTurn('subagent', id),
  }
  try {
    await fn(h)
    await settled()
  } finally {
    off()
    resetPluginTools()
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
}

test('主人让她派出去的活：结果回来那一轮她能接着派，接着派的也一样；两种递回来的样子都认', async () => {
  await withErrands((h) => {
    h.owner()
    h.send('session-kid-1')
    h.send('kid-2')
    h.end()
    assert.equal(h.back('kid-1'), false, '会话 id 带不带 session- 前缀是同一条')
    h.send('kid-3')
    h.end()
    assert.equal(h.back('session-kid-2', { kind: 'agent-message' }), false)
    h.tell('kid-3')
    h.end()
    assert.equal(h.back('kid-3'), false, '结果那一轮里再派的、接着交代过的，也还是她自己的')
    h.end()

    // 她自己醒来那一轮派的也算。
    h.hear(HER_SESSION, { kind: 'fish-wake' })
    h.send('kid-4')
    h.tell('kid-4', 'kid-3')
    h.end()
    assert.equal(h.back('kid-4'), false, '她派出去的几个之间递话，不算有别人')
    // 同一轮里群友插进来，照旧收。
    h.group()
    assert.equal(h.held(), true)
  })
})

test('别人的轮里派出去的、来历说不清的：结果回来照旧收着', async () => {
  const cases = {
    群友引起的那轮派的: (h) => { h.group(); h.send('kid') },
    群友引起的那轮刚建好: (h) => { h.group(); h.created('kid') },
    主人和群友同一轮: (h) => { h.owner(); h.group(); h.send('kid') },
    看分享的人那轮派的: (h) => { h.hear(HER_SESSION, { kind: 'user', rpcId: 'r-1', clientTimeZone: 'Asia/Shanghai', principal: { kind: 'guest' } }); h.send('kid') },
    弹幕那轮派的: (h) => { h.hear(HER_SESSION, { kind: 'user', rpcId: 'sys-im-live-1700000000001-1-m' }, '（直播 · live:danmaku）\n- 观众：查一下'); h.send('kid') },
    没人说过话: (h) => { h.send('kid') },
    重启以后没有记录: (h) => { h.owner(); h.send('kid'); resetPluginTools() },
    重启以后宿主把它接回来: (h) => { h.owner(); h.send('kid', HER_SESSION, { source: 'resume' }) },
    不是分出去的会话: (h) => { h.owner(); h.send('kid', HER_SESSION, { origin: 'user' }) },
    别的会话派的: (h) => { h.owner(); h.hear('s-work', { kind: 'user', rpcId: 'r-2', clientTimeZone: 'Asia/Shanghai' }); h.send('kid', 's-work') },
    没派过却来递话的: (h) => { h.owner() },
  }
  for (const [what, run] of Object.entries(cases)) {
    for (const kind of ['subagent-settled', 'agent-message']) {
      await withErrands((h) => {
        run(h)
        h.end()
        assert.equal(h.back('kid', { kind }), true, `${what}（${kind}）`)
      })
    }
  }
})

test('派的时候是主人的轮，后来有别人的话可能传过去：就不再算；没真传到的不受影响', async () => {
  const cases = {
    群友那轮里又派了一个: (h) => { h.group(); h.send('kid-late') },
    群友那轮里又建了一个: (h) => { h.group(); h.created('kid-late') },
    群友那轮里给它递了话: (h) => { h.group(); h.tell('kid') },
    群友那轮里给另一个递了话: (h) => { h.group(); h.tell('kid-2') },
    认不清是谁的那轮里递了话: (h) => { h.hear(HER_SESSION, { kind: 'user' }); h.tell('kid-2') },
    同一轮里群友插进来以后才递话: (h) => { h.owner(); h.group(); h.tell('kid') },
    看分享的人直接跟它说了话: (h) => { h.hear('kid', { kind: 'user', rpcId: 'r-3', principal: { kind: 'guest' } }) },
    别处派的那个给它递了话: (h) => { h.tell('kid', 's-stranger') },
  }
  for (const [what, run] of Object.entries(cases)) {
    await withErrands((h) => {
      h.owner()
      h.send('kid')
      h.send('kid-2')
      h.end()
      run(h)
      h.end()
      assert.equal(h.back('kid'), true, what)
      h.end()
      // 不会一直收着：下一回主人让派的，照旧算她自己的。
      h.owner()
      h.send('kid-new')
      h.end()
      assert.equal(h.back('kid-new'), false, what)
    })
  }
  await withErrands((h) => {
    h.owner()
    h.send('kid')
    h.end()
    h.group()
    assert.equal(h.held(), true, '群友那轮里她想派，被拦下来，什么都没传过去')
    h.end()
    assert.equal(h.back('kid'), false, '先前主人让派的那个还算')
    h.end()
    h.group()
    h.hear(HER_SESSION, { kind: 'subagent-settled', senderSessionId: 'kid' })
    assert.equal(h.held(), true, '结果正好落在群友那一轮里，照旧收')
  })
})
