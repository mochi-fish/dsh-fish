/**
 * proactive-speech.test.mjs —— 对话靠工具发出去的部署里，主动回合怎么算（docs/桥接契约.md §7.3）。
 *
 * 真 startScheduler + 假宿主，从 tick 一路走到记账。必须钉住的：
 *   1. 默认配置下行为不变：只调工具没写正文，还是记没开口，还是折。
 *   2. 配了 sendTools：调成功算开口；调失败不算；调了别的工具不算。
 *   3. foldSilent 关掉：没开口也不动历史。
 *   4. 她正忙（这个调度器看到的，或别的插件说的）不投递。
 *   5. idleCountsSeen：「他来过」打断安静，也解掉「上次没人接」的折扣。
 *   6. 处境和身份段照配置说实话。
 *   7. 配了 sendTools：自己醒的那一轮只把发送工具真发出去的那句记进事件流（2026-12-03）。
 *      工具交回 `{ ok:false }`（宿主照样记 isError:false）也算没发出去；正文不记。
 */
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const tmp = mkdtempSync(join(tmpdir(), 'fish-speech-'))
const OLD_ENV = {
  HOME: process.env.HOME,
  USERPROFILE: process.env.USERPROFILE,
  DSH_FISH_HOMES: process.env.DSH_FISH_HOMES,
  DSH_FISH_LOCATION: process.env.DSH_FISH_LOCATION,
}
process.env.HOME = tmp
process.env.USERPROFILE = tmp
process.env.DSH_FISH_HOMES = join(tmp, 'homes.json')
process.env.DSH_FISH_LOCATION = join(tmp, '.dsh-fish-location.json')

const { startScheduler } = await import('../lib/scheduler.js')
const { getWakeSection, clearWakeSection } = await import('../lib/identity.js')
const { appendEvent, readEvents, writeConfig } = await import('../lib/store.js')
const { normalizeConfig, updateConfig, loadConfig } = await import('../lib/settings.js')
const { driveOf } = await import('../lib/drive.js')
const { idleHoursOf, proactiveSection, proactiveConfig } = await import('../lib/proactive.js')
const { proactiveBrief, PROACTIVE_BRIEF } = await import('../lib/persona.js')
const { sentOf } = await import('../lib/compact.js')
const { validateEvent } = await import('../lib/schema.js')
const { searchEvents, renderRecall } = await import('../lib/recall.js')

const HOUR = 3_600_000
const realNow = Date.now
let offset = 0
before(() => { Date.now = () => realNow() + offset })
after(() => {
  Date.now = realNow
  // 模块顶层为了动态 import 改过进程 env；同进程复用/不隔离运行时必须还原（审计 G29-13）。
  for (const [key, value] of Object.entries(OLD_ENV)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(tmp, { recursive: true, force: true })
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** 等到条件成立；并行负载下比固定 sleep 稳（上限 3 秒，超时照旧往下走，把失败交给断言）。 */
async function until(cond, ms = 8000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await cond()) return true
    await sleep(10)
  }
  return false
}

function host({ bail, append } = {}) {
  const listeners = []
  const hooks = []
  const followups = []
  const appended = []
  const session = { id: 's-main', header: { id: 's-main' }, append: append ?? ((type, m, o) => { appended.push({ type, text: m?.content?.[0]?.text, op: o?.surfaceOp }); return { seq: 999 } }) }
  const ws = { sessionIds: ['s-main'] }
  const registry = { get: (id) => (id === 'w' ? ws : undefined), list: () => [ws], archivedSessionIds: [], create: async () => ws, rename: async () => {}, addSession: async () => {}, removeSession: async () => {} }
  const ctx = {
    get: (n) => (n === 'workspaceRegistry' ? registry : undefined),
    on: (ev, fn) => {
      // 宿主的 `tools/result` 钩子：工具交回的值只有这里拿得到（会话事件里只有 content / isError）。
      const list = ev === 'session/event' ? listeners : ev === 'tools/result' ? hooks : null
      if (!list) return () => {}
      list.push(fn)
      return () => { const i = list.indexOf(fn); if (i >= 0) list.splice(i, 1) }
    },
    ...(bail ? { bail } : {}),
    sessionController: {
      create: async () => { throw new Error('exists') },
      resolveAgent: async () => ({ agent: { followup: (message) => followups.push({ message, section: getWakeSection() }) } }),
    },
  }
  const emit = (event) => { for (const fn of [...listeners]) fn(session, event) }
  /** 宿主先通知钩子、再写 tool/result：测试里也按这个次序。 */
  const hook = (exec, result) => { for (const fn of [...hooks]) fn(exec, result) }
  return { ctx, followups, appended, emit, hook, hooks }
}

let n = 0
async function setup(proactive = {}, { history = true } = {}) {
  offset = 0
  const root = join(tmp, `r${++n}`)
  mkdirSync(join(root, 'home'), { recursive: true })
  await writeConfig(normalizeConfig({ window: ['00:00', '23:59'], browse: { enabled: false }, comment: { enabled: false }, proactive: { enabled: true, ...proactive } }), root)
  writeFileSync(join(root, 'home.json'), JSON.stringify({ sessionId: 's-main', wsId: 'w', title: 't', preset: '' }))
  if (history) await appendEvent({ type: 'utterance', text: '那个讲海的视频到底是谁拍的？我一直没弄明白为什么它会火？' }, { day: 1, stage: 1, source: 'tool' }, root)
  // 2026-11-17（用户 m03985）：新料门只认 24h 内的东西。这里把基线放在 20 小时前，
  // 那条没答案的问题才算「新料」；再远就只剩旧句子，主动回合本来就不该起。
  offset = 20 * HOUR
  return root
}
const metas = async (root) => (await readEvents(root)).events.filter((e) => e.type === 'meta').map((e) => String(e.text).split(':')[0])
/** 她自己醒的那一轮真说的话：只挑 timer 写进去的 utterance，工具写的那些（her_say）不算。 */
const utts = async (root) => (await readEvents(root)).events.filter((e) => e.type === 'utterance' && e.source === 'timer')

const REASON = '想跟他说一句。'.repeat(40)
/**
 * 一轮：ping、调一次工具、工具结果、turn/end。text 非空就再写一句正文。
 * `value` 给了就先走一次 `tools/result` 钩子（工具交回的值），再写会话里的 tool/result。
 * `argsAs` 是 'string' 时参数按宿主记在 tool-call 块里的样子写成 JSON 字符串。
 */
function playTurn(h, { tool = 'send_chat', isError = false, text = '', args = { text: '你好' }, value, argsAs = 'object' } = {}) {
  const ping = h.followups.at(-1).message
  h.emit({ type: 'turn/start', seq: 9 })
  h.emit({ type: 'user/message', seq: 10, surfaceOp: 'append', data: ping })
  const content = [{ type: 'reasoning', text: REASON }]
  if (tool) content.push({ type: 'tool-call', id: 'c1', name: tool, arguments: argsAs === 'string' ? JSON.stringify(args) : args })
  if (text) content.push({ type: 'text', text })
  h.emit({ type: 'assistant/message', seq: 11, surfaceOp: 'append', data: { message: { id: 'a', role: 'assistant', content } } })
  if (tool && value !== undefined) h.hook({ name: tool, callId: 'c1', arguments: args }, isError ? { isError: true, error: { message: 'x' }, content: [] } : { isError: false, value, content: [] })
  if (tool) h.emit({ type: 'tool/result', seq: 12, surfaceOp: 'append', data: { message: { role: 'tool', toolCallId: 'c1', isError, content: [{ type: 'text', text: 'x' }] } } })
  h.emit({ type: 'turn/end', seq: 14 })
}
async function run(proactive, turn) {
  const root = await setup(proactive)
  const h = host()
  const logs = []
  const s = startScheduler(h.ctx, { root, sessionId: 's-main', log: (...a) => logs.push(a.join(' ')) })
  await s.tick()
  assert.equal(h.followups.length, 1, '这一拍应该投递一次')
  playTurn(h, turn)
  await until(async () => {
    const rows = await metas(root)
    return logs.length > 0 && rows.some((text) => /^(?:proactive-turn|proactive-silent|proactive-fail|proactive-tool)$/.test(text))
  })
  // appendMeta 写入文件与 scheduler 的收尾日志是同一个 await 链上的两步；
  // 测试轮询可能先看到 meta，而日志下一拍才 push。多等一拍再断言日志。
  await sleep(20)
  const out = {
    meta: await metas(root),
    folded: h.appended.length,
    section: h.followups[0].section,
    label: h.followups[0].message.source.label,
    logs,
    utts: await utts(root),
  }
  s.dispose()
  clearWakeSection()
  return out
}

test('投递没落成：同一拍记一条「没送到」，drive-spend 不再是孤儿（2026-11-26 改口径）', async () => {
  const root = await setup({})
  const h = host()
  const logs = []
  const s = startScheduler(h.ctx, {
    root,
    sessionId: 's-main',
    log: (...a) => logs.push(a.join(' ')),
    // 真实 followWake 要等 10 分钟超时才会给 startSeq=-1；这里直接给结果，
    // 专测「投递没落成」这一拍的记账。
    followWake: () => ({ done: Promise.resolve({ startSeq: -1, why: 'no-start' }), off() {} }),
  })
  await s.tick()
  await until(() => logs.some((l) => l.includes('没送到')))
  const m = await metas(root)
  assert.ok(m.includes('drive-spend'), '这一拍已经花了劲儿')
  assert.ok(m.includes('proactive-fail'), '这一拍没落成，记成没送到，不当成她选择不说')
  assert.ok(!m.includes('proactive-silent'), '「她选择不说」和「没送到」不能混成一笔')
  assert.ok(logs.some((l) => l.includes('没送到')), '日志要说清这一拍记成没送到')
  assert.ok(!logs.some((l) => l.includes('这一轮不记账')), '不能再留旧口径')
  s.dispose()
  clearWakeSection()
})

test('只调工具没写正文：这一轮留着，不折、不记开口', async () => {
  const r = await run({}, { tool: 'send_chat' })
  // 2026-11-17（用户 m03985）：动过手就不是空转，不能折掉；但也不算开口。
  assert.ok(!r.meta.includes('proactive-turn'))
  assert.ok(!r.meta.includes('proactive-silent'))
  assert.equal(r.folded, 0)
  assert.ok(r.logs.some((l) => l.includes('做了件事')))
  assert.match(r.section, /落进你们俩这条对话里/)
  assert.equal(r.label, '主动开口')
  assert.match(r.section, /你在处境里看到的醒来缘由/)
  assert.ok(r.section.includes('{T}'), '提醒里指主人仍留占位符')
  // 2026-12-05（外部报告「点点 30 分钟唤醒」）：这一类也要记账，否则四道闸都看不见它。
  assert.ok(r.meta.includes('proactive-tool'), '动手轮要落 proactive-tool:，不能什么都不写')
})

test('发送工具排了队、还没发出去：也记成「醒着没跟人说话」，不能绕过封顶（2026-12-05）', async () => {
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat', value: { ok: true, queued: true } })
  assert.ok(!r.meta.includes('proactive-turn'), '排着队不算开口')
  assert.ok(!r.meta.includes('proactive-fail'), '工具没坏，也不算没送到')
  assert.ok(r.meta.includes('proactive-tool'), '排队轮同样要记账，否则它也会 30 分钟一轮')
  assert.equal(r.folded, 0)
  assert.ok(r.logs.some((l) => l.includes('排着队')))
})

test('配了 sendTools：发送工具成功就算开口，不折', async () => {
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat' })
  assert.ok(r.meta.includes('proactive-turn'))
  assert.ok(!r.meta.includes('proactive-silent'))
  assert.equal(r.folded, 0)
})

test('发送失败：不算开口，记成没送到（2026-11-26），也不折掉这次尝试', async () => {
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat', isError: true })
  assert.ok(!r.meta.includes('proactive-turn'))
  assert.ok(!r.meta.includes('proactive-silent'), '「她选择不说」和「没送到」要分开')
  assert.ok(r.meta.includes('proactive-fail'))
  assert.equal(r.folded, 0)
  assert.ok(r.logs.some((l) => l.includes('没送出去')))
})

test('调了发送工具、到这一轮结束都没等到结果：也算没送到，不当成「做了件事」', async () => {
  const root = await setup({ sendTools: ['send_chat'] })
  const h = host()
  const logs = []
  const s = startScheduler(h.ctx, { root, sessionId: 's-main', log: (...a) => logs.push(a.join(' ')) })
  await s.tick()
  const ping = h.followups.at(-1).message
  h.emit({ type: 'turn/start', seq: 9 })
  h.emit({ type: 'user/message', seq: 10, surfaceOp: 'append', data: ping })
  h.emit({
    type: 'assistant/message',
    seq: 11,
    surfaceOp: 'append',
    data: { message: { id: 'a', role: 'assistant', content: [{ type: 'reasoning', text: REASON }, { type: 'tool-call', id: 'c1', name: 'send_chat', arguments: { text: '你好' } }] } },
  })
  h.emit({ type: 'turn/end', seq: 12 })
  await until(async () => (await metas(root)).includes('proactive-fail') && logs.some((l) => l.includes('没送出去')))
  const m = await metas(root)
  assert.ok(m.includes('proactive-fail'), '没有结果就是没有送达的证据')
  assert.ok(!m.includes('proactive-turn'))
  assert.ok(!m.includes('proactive-silent'))
  assert.equal(h.appended.length, 0, '她试过，不能折掉')
  assert.ok(logs.some((l) => l.includes('没送出去')))
  s.dispose()
  clearWakeSection()
})

test('发送工具一败一成：送出去了就是开口，不记没送到', async () => {
  const root = await setup({ sendTools: ['send_chat'] })
  const h = host()
  const s = startScheduler(h.ctx, { root, sessionId: 's-main', log: () => {} })
  await s.tick()
  const ping = h.followups.at(-1).message
  h.emit({ type: 'turn/start', seq: 9 })
  h.emit({ type: 'user/message', seq: 10, surfaceOp: 'append', data: ping })
  h.emit({
    type: 'assistant/message',
    seq: 11,
    surfaceOp: 'append',
    data: {
      message: {
        id: 'a',
        role: 'assistant',
        content: [
          { type: 'reasoning', text: REASON },
          { type: 'tool-call', id: 'c1', name: 'send_chat', arguments: { text: '你好' } },
          { type: 'tool-call', id: 'c2', name: 'send_chat', arguments: { text: '你好' } },
        ],
      },
    },
  })
  h.emit({ type: 'tool/result', seq: 12, surfaceOp: 'append', data: { message: { role: 'tool', toolCallId: 'c1', isError: true, content: [{ type: 'text', text: 'x' }] } } })
  h.emit({ type: 'tool/result', seq: 13, surfaceOp: 'append', data: { message: { role: 'tool', toolCallId: 'c2', isError: false, content: [{ type: 'text', text: 'x' }] } } })
  h.emit({ type: 'turn/end', seq: 14 })
  await until(async () => (await metas(root)).includes('proactive-turn'))
  const m = await metas(root)
  assert.ok(m.includes('proactive-turn'))
  assert.ok(!m.includes('proactive-fail'), '话已经送到，失败的那一次不该盖掉结果')
  s.dispose()
  clearWakeSection()
})

test('配了 sendTools：只写正文不算开口，正文到不了人', async () => {
  const r = await run({ sendTools: ['send_chat'] }, { tool: null, text: '我想了想，还是算了，先不打扰他。' })
  assert.ok(r.meta.includes('proactive-silent'))
  assert.ok(!r.meta.includes('proactive-turn'))
  // 日志照实说，不说成「没什么要说的」
  const line = r.logs.find((l) => l.includes('没说什么')) ?? ''
  assert.match(line, /只写了正文，没发出去/)
  assert.doesNotMatch(line, /没什么要说的/)
})

test('配了 sendTools：发送失败再写一句正文，也不算开口，仍记没送到', async () => {
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat', isError: true, text: '发不出去，算了，等会儿再说吧。' })
  assert.ok(!r.meta.includes('proactive-turn'))
  assert.ok(r.meta.includes('proactive-fail'), '正文到不了人，失败还是失败')
  assert.equal(r.folded, 0)
})

test('没配 sendTools：正文还是算开口', async () => {
  const r = await run({}, { tool: null, text: '我想了想，还是跟你说一声。' })
  assert.ok(r.meta.includes('proactive-turn'))
  assert.equal(r.folded, 0)
})

test('自己醒的这一轮说出口的话，也要进事件流（2026-11-28 用户 m01256）', async () => {
  // 以前这条路只记 proactive-turn 一笔账：话在会话里看得见，`her_recall` 却翻不到，
  // 记忆与「她真说过什么」慢慢分叉。现在与侧栏打字那条路同口径：写 utterance，
  // 打 uncommitted（没认领，只留证、不当判断）。
  const r = await run({}, { tool: null, text: '昨晚那本书我看到第十一页了，剩下的想留着明天看。' })
  assert.ok(r.meta.includes('proactive-turn'))
  assert.equal(r.utts.length, 1, '这一轮的话要落成一条 utterance')
  assert.equal(r.utts[0].text, '昨晚那本书我看到第十一页了，剩下的想留着明天看。')
  assert.deepEqual(r.utts[0].flags, ['uncommitted'], '没认领就只留证，不当成她的判断')
  assert.equal(r.utts[0].source, 'timer')
  assert.equal(r.utts[0].sessionId, 's-main', '要记下这句话是哪条会话说的')
  assert.deepEqual(r.utts[0].who, { id: 'owner', name: '' })
})

test('醒着没开口：一个字都不进事件流', async () => {
  const r = await run({}, { tool: null })
  assert.ok(r.meta.includes('proactive-silent'))
  assert.equal(r.utts.length, 0, '没说话就不该多一条 utterance')
})

test('配了 sendTools、参数里认不出原话：账照记，不编原文', async () => {
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat', args: { chat: 'room-1' } })
  assert.ok(r.meta.includes('proactive-turn'))
  assert.equal(r.utts.length, 0, '认不出发出去的是哪句，就不该凭空造一条 utterance')
  assert.ok(r.logs.some((l) => l.includes('话是从工具发出去的')), '日志要把这件事说清楚')
})

test('配了 sendTools、发成了：按参数里的原话记一条，不带 who（工具没说对谁）', async () => {
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat', args: { chat: 'room-1', text: '雨停了，出去走走？' } })
  assert.ok(r.meta.includes('proactive-turn'))
  assert.equal(r.utts.length, 1)
  assert.equal(r.utts[0].text, '雨停了，出去走走？')
  assert.deepEqual(r.utts[0].flags, ['uncommitted'])
  assert.equal(r.utts[0].source, 'timer')
  assert.equal(r.utts[0].sessionId, 's-main')
  assert.equal(r.utts[0].who, undefined, '工具没说发给谁，就不替它认成{T}')
  assert.equal(r.utts[0].to, undefined, '去处只认工具交回的，参数里的聊天编号不抄')
})

test('配了 sendTools、发成了还写了正文：只记发出去的那句，正文不记（2026-12-03）', async () => {
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat', args: { text: '晚饭吃了吗' }, text: '我先问一句，等他回。' })
  assert.ok(r.meta.includes('proactive-turn'))
  assert.deepEqual(r.utts.map((u) => u.text), ['晚饭吃了吗'], '正文只留在会话里、到不了人，不该记成说过的话')
})

test('配了 sendTools：工具交回的 said / to / who / scene 优先于参数', async () => {
  const value = { ok: true, said: '真正发出去的这句', to: 'QQ 私聊', who: { id: 'owner', name: '' }, scene: 'private', message: '已发到' }
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat', args: { text: '参数里的那句' }, value, argsAs: 'string' })
  assert.ok(r.meta.includes('proactive-turn'))
  assert.equal(r.utts.length, 1)
  assert.equal(r.utts[0].text, '真正发出去的这句', '工具可能改写过：以它说的为准')
  assert.equal(r.utts[0].to, 'QQ 私聊')
  assert.deepEqual(r.utts[0].who, { id: 'owner', name: '' })
  assert.equal(r.utts[0].scene, 'private')
})

test('配了 sendTools：发到群里的那句带 scene=group', async () => {
  const value = { ok: true, said: '大家晚上好', to: 'QQ 群', scene: 'group' }
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat', args: { text: '大家晚上好' }, value })
  assert.equal(r.utts.length, 1)
  assert.equal(r.utts[0].scene, 'group')
  assert.equal(r.utts[0].who, undefined)
})

test('工具交回 ok:false（没发出去）：isError 是 false 也记成没送到，正文和参数都不记', async () => {
  const value = { ok: false, message: '没发出去：对方没连上' }
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat', args: { text: '在吗' }, value, text: '发不出去，等会儿再说。' })
  assert.ok(r.meta.includes('proactive-fail'), '没发出去就是没送到')
  assert.ok(!r.meta.includes('proactive-turn'), '不能算开了口')
  assert.equal(r.utts.length, 0, '没送到的话不进「说过的话」')
  assert.equal(r.folded, 0, '她试过，不能折掉')
})

test('工具交回 ok:false（不知道到没到）：同样记没送到，不当成说过', async () => {
  const value = { ok: false, outcome: 'unknown', sentParts: 0, message: '不知道这句到没到（超时）。可能已经发出去了。' }
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat', args: { text: '在吗' }, value })
  assert.ok(r.meta.includes('proactive-fail'))
  assert.ok(!r.meta.includes('proactive-turn'))
  assert.equal(r.utts.length, 0)
})

test('工具交回 ok:false、拆成几条只发出去前几条：整句按没发出去算，交回的 said 也不记', async () => {
  const value = { ok: false, outcome: 'unknown', sentParts: 1, said: '在吗？今天下雨了', message: '前 1 条发出去了；第 2 条不知道到没到（超时）。' }
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat', args: { text: '在吗？今天下雨了' }, value })
  assert.ok(r.meta.includes('proactive-fail'), '没发完就是没送到')
  assert.ok(!r.meta.includes('proactive-turn'))
  assert.equal(r.utts.length, 0, '只发出去一半的，这一版整句不记')
})

test('工具交回 queued:true（排进队列、等人放行）：不算开口，也不算没送到；不记原话、不折', async () => {
  const value = { ok: true, queued: true, message: '交给主人看了，还没发出去。' }
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat', args: { text: '在吗' }, value, text: '先排着吧。' })
  assert.ok(!r.meta.includes('proactive-turn'), '还没发出去，不算开口')
  assert.ok(!r.meta.includes('proactive-fail'), '工具没坏，不是没送到')
  assert.ok(!r.meta.includes('proactive-silent'), '她不是选择不说')
  assert.equal(r.utts.length, 0, '排着队的话不进「说过的话」，正文也不记')
  assert.equal(r.folded, 0, '这一轮留着')
  assert.ok(r.logs.some((l) => l.includes('排着队')), '日志说清是排着队')
})

test('工具交回 ok:true：照旧算开口（钩子在、value 没有 said 时退回参数）', async () => {
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat', args: { message: '早点睡' }, value: { ok: true, message: '已发到' } })
  assert.ok(r.meta.includes('proactive-turn'))
  assert.deepEqual(r.utts.map((u) => u.text), ['早点睡'])
})

test('没配 sendTools（正文就是她说的话）：工具交回什么都不影响，正文照旧记成对{T}说的', async () => {
  const r = await run({}, { tool: 'send_chat', args: { text: '你好' }, value: { ok: false }, text: '我自己醒了，书还在第十一页。' })
  assert.ok(r.meta.includes('proactive-turn'))
  assert.deepEqual(r.utts.map((u) => u.text), ['我自己醒了，书还在第十一页。'])
  assert.deepEqual(r.utts[0].who, { id: 'owner', name: '' })
  assert.equal(r.utts[0].to, undefined)
})

test('sentOf：said 优先、参数退一步、都没有就空串；去处一行、限长、去控制字符', () => {
  assert.deepEqual(sentOf({ text: 'a' }, { said: 'b' }), { text: 'b' })
  assert.deepEqual(sentOf(JSON.stringify({ content: 'c' }), undefined), { text: 'c' })
  assert.deepEqual(sentOf('不是 JSON', null), { text: '' })
  assert.deepEqual(sentOf({ chat: 'x' }, { ok: true }), { text: '' })
  const to = sentOf({}, { to: '  QQ\n私聊' + '长'.repeat(80), who: { id: '', name: '' }, scene: 'nowhere' })
  assert.equal(to.to, ('QQ 私聊' + '长'.repeat(80)).slice(0, 40))
  assert.equal(to.who, undefined, '空的 who 不算')
  assert.equal(to.scene, undefined, '认不出的场合不记')
})

test('去处只有系统侧写得进来：她自己（tool 来源）带的 to 一律不收', () => {
  const sys = validateEvent({ type: 'utterance', text: '晚安', to: 'QQ 私聊' }, { day: 1, stage: 1, source: 'timer' })
  assert.equal(sys.to, 'QQ 私聊')
  const hers = validateEvent({ type: 'utterance', text: '晚安', to: 'QQ 私聊' }, { day: 1, stage: 1, source: 'tool' })
  assert.equal(hers.to, undefined)
  const heard = validateEvent({ type: 'heard', text: '晚安', to: 'QQ 私聊', who: { id: 'owner', name: '' } }, { day: 1, stage: 1, source: 'timer' })
  assert.equal(heard.to, undefined, '只有 utterance 有去处')
  const blank = validateEvent({ type: 'utterance', text: '晚安', to: '   ' }, { day: 1, stage: 1, source: 'timer' })
  assert.equal(blank.to, undefined)
})

test('her_recall 翻到发出去的那句：写明发到哪儿，也照旧标「聊天里说的」', async () => {
  const root = await setup({ sendTools: ['send_chat'] })
  await appendEvent({ type: 'utterance', text: '雨停了，出去走走？', flags: ['uncommitted'], to: 'QQ 私聊', who: { id: 'owner', name: '' } }, { day: 1, stage: 1, source: 'timer' }, root)
  const { events } = await readEvents(root)
  const out = renderRecall(searchEvents(events, '出去走走', { now: Date.now() }).rows)
  assert.ok(out.includes('雨停了，出去走走？（发到QQ 私聊）｜聊天里说的'), out)
})

test('记进事件流时超长会切成几条，单条不超 2000 字（校验器上限）', async () => {
  const long = Array.from({ length: 6 }, (_, i) => `${i}`.padEnd(900, '字')).join('\n\n')
  const r = await run({}, { tool: null, text: long })
  assert.ok(r.meta.includes('proactive-turn'))
  assert.ok(r.utts.length > 1, '一条装不下就要切开，不能整条被校验器拒收')
  for (const u of r.utts) assert.ok(u.text.length <= 2000, `单条超过 2000 字会被拒：${u.text.length}`)
  assert.equal(r.utts.map((u) => u.text).join('').replace(/\n/g, ''), long.replace(/\n/g, ''))
})

test('代码模式里的发送：嵌套派发按真正的工具名认', async () => {
  const root = await setup({ sendTools: ['send_chat'] })
  const h = host()
  const s = startScheduler(h.ctx, { root, sessionId: 's-main', log: () => {} })
  await s.tick()
  const ping = h.followups.at(-1).message
  h.emit({ type: 'turn/start', seq: 9 })
  h.emit({ type: 'user/message', seq: 10, surfaceOp: 'append', data: ping })
  h.emit({ type: 'assistant/message', seq: 11, surfaceOp: 'append', data: { message: { id: 'a', role: 'assistant', content: [{ type: 'reasoning', text: REASON }, { type: 'tool-call', id: 'c1', name: 'run_code', arguments: {} }] } } })
  h.emit({ type: 'tool/ptc-dispatch', seq: 12, data: { rootCallId: 'c1', subCallId: 'c2', name: 'send_chat', isError: false, content: [] } })
  h.emit({ type: 'tool/result', seq: 13, surfaceOp: 'append', data: { message: { role: 'tool', toolCallId: 'c1', isError: false, content: [{ type: 'text', text: 'x' }] } } })
  h.emit({ type: 'turn/end', seq: 14 })
  await until(async () => (await metas(root)).includes('proactive-turn'))
  assert.ok((await metas(root)).includes('proactive-turn'))
  assert.equal(h.appended.length, 0)
  s.dispose()
  clearWakeSection()
})

test('代码模式里的发送：工具交回 ok:false 也是没送到；发成的按交回的原话记', async () => {
  for (const [value, want] of [[{ ok: false, message: '没发出去' }, 'proactive-fail'], [{ ok: true, said: '代码里发的那句' }, 'proactive-turn']]) {
    const root = await setup({ sendTools: ['send_chat'] })
    const h = host()
    const s = startScheduler(h.ctx, { root, sessionId: 's-main', log: () => {} })
    await s.tick()
    const ping = h.followups.at(-1).message
    h.emit({ type: 'turn/start', seq: 9 })
    h.emit({ type: 'user/message', seq: 10, surfaceOp: 'append', data: ping })
    h.emit({ type: 'assistant/message', seq: 11, surfaceOp: 'append', data: { message: { id: 'a', role: 'assistant', content: [{ type: 'reasoning', text: REASON }, { type: 'tool-call', id: 'c1', name: 'run_code', arguments: {} }] } } })
    h.hook({ name: 'send_chat', callId: 'c2', arguments: { text: '参数里的' } }, { isError: false, value, content: [] })
    h.emit({ type: 'tool/ptc-dispatch', seq: 12, data: { rootCallId: 'c1', subCallId: 'c2', name: 'send_chat', isError: false, content: [] } })
    h.emit({ type: 'tool/result', seq: 13, surfaceOp: 'append', data: { message: { role: 'tool', toolCallId: 'c1', isError: false, content: [{ type: 'text', text: 'x' }] } } })
    h.emit({ type: 'turn/end', seq: 14 })
    await until(async () => (await metas(root)).includes(want))
    const m = await metas(root)
    assert.ok(m.includes(want), `${JSON.stringify(value)} → ${want}`)
    const u = await utts(root)
    assert.deepEqual(u.map((x) => x.text), want === 'proactive-turn' ? ['代码里发的那句'] : [])
    s.dispose()
    clearWakeSection()
  }
})

test('钩子是这一轮挂的、收摊就摘：投递一轮之后不留监听', async () => {
  const root = await setup({ sendTools: ['send_chat'] })
  const h = host()
  const s = startScheduler(h.ctx, { root, sessionId: 's-main', log: () => {} })
  await s.tick()
  assert.equal(h.hooks.length, 1, '配了发送工具，这一轮要挂一个结果钩子')
  playTurn(h, { tool: 'send_chat', value: { ok: true } })
  await until(async () => (await metas(root)).includes('proactive-turn'))
  assert.equal(h.hooks.length, 0, 'turn/end 之后钩子要摘掉')
  s.dispose()
  clearWakeSection()
})

test('调了别的工具不算开口，但这一轮留着', async () => {
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'read' })
  assert.ok(!r.meta.includes('proactive-turn'))
  assert.ok(!r.meta.includes('proactive-silent'))
  assert.ok(!r.meta.includes('proactive-fail'), '发的不是发送工具，不能记成没送到')
  assert.equal(r.folded, 0)
})

test('发了消息再写一句「没什么要说的」，也算开口：发出去的不会因为正文收回', async () => {
  const r = await run({ sendTools: ['send_chat'] }, { tool: 'send_chat', text: '今天没什么想说的。' })
  assert.ok(r.meta.includes('proactive-turn'))
})

test('foldSilent 关掉：没开口只记账，不动历史', async () => {
  const r = await run({ foldSilent: false }, { tool: null })
  assert.ok(r.meta.includes('proactive-silent'))
  assert.equal(r.folded, 0)
})

test('foldSilent 不写就是开着', async () => {
  const r = await run({}, { tool: null })
  assert.ok(r.folded > 0)
})

test('折叠让位给别人（宿主校验拒了）：记一笔账，日志说清楚是让位不是空转', async () => {
  // 2026-11-20（万卷/识海适配）：宿主原生压缩或万卷这类插件先折过一段时，
  // 我们的 replace 会被宿主整笔拒掉。历史不动，只是这段没省下来——
  // 但日志不能跟着说「这轮没有可收的」，那会让人以为插件没干活。
  const root = await setup({})
  const h = host({
    append: (type, m, o) => {
      if (o?.surfaceOp?.op === 'replace') {
        throw new Error('surface replace: sourceEventSeqs must include every shadowed surface node; missing 7')
      }
      return { seq: 999 }
    },
  })
  const logs = []
  const s = startScheduler(h.ctx, { root, sessionId: 's-main', log: (...a) => logs.push(a.join(' ')) })
  await s.tick()
  assert.equal(h.followups.length, 1)
  playTurn(h, { tool: null })
  await until(() => logs.some((l) => l.includes('落在别人的折叠里')))
  try {
    // 断言整摞日志：并行跑时「落笔」与「结果」两行谁先到不固定，
    // 只挑第一条提到「没说什么」的行会偶发挑到落笔那行。
    const all = logs.join('\n')
    assert.match(all, /落在别人的折叠里/)
    assert.doesNotMatch(all, /没有可收的/)
    // 日志先落、`compact-skipped` 后写，读得太早会读到 0 条（并行时机器一忙就偶发）
    await until(async () => (await metas(root)).filter((x) => x === 'compact-skipped').length === 1)
    const m = await metas(root)
    assert.equal(m.filter((x) => x === 'compact-skipped').length, 1, '事件流里留一笔，观测台查得到')
  } finally {
    s.dispose()
    clearWakeSection()
  }
})

test('这一轮还在跑时不投递，过一会儿再看', async () => {
  const root = await setup({})
  const h = host()
  const logs = []
  const s = startScheduler(h.ctx, { root, sessionId: 's-main', log: (...a) => logs.push(a.join(' ')) })
  h.emit({ type: 'turn/start', seq: 1 })
  await s.tick()
  assert.equal(h.followups.length, 0)
  assert.ok(logs.some((l) => l.includes('她正忙')))
  assert.ok(!logs.some((l) => l.includes('dsh-fish/busy')), '不是别的插件说的，日志别写成别的插件')
  assert.equal(getWakeSection(), '', '没投递就不该挂处境')
  assert.ok(!(await metas(root)).includes('drive-spend'), '没投递不扣劲儿')
  h.emit({ type: 'turn/end', seq: 2 })
  offset += 6 * 60_000
  await s.tick()
  assert.equal(h.followups.length, 1, '空下来 5 分钟后就投递')
  s.dispose()
  clearWakeSection()
})

test('别的插件说她在忙：不投递；抛错按不忙算', async () => {
  const root = await setup({})
  let answer = true
  const seen = []
  const h = host({ bail: (name, id) => { seen.push([name, id]); if (answer === 'throw') throw new Error('x'); return answer ? true : undefined } })
  const s = startScheduler(h.ctx, { root, sessionId: 's-main', log: () => {} })
  await s.tick()
  assert.equal(h.followups.length, 0)
  assert.deepEqual(seen[0], ['dsh-fish/busy', 's-main'])
  answer = 'throw'
  offset += 6 * 60_000
  await s.tick()
  assert.equal(h.followups.length, 1)
  s.dispose()
  clearWakeSection()
})

test('监听返回的 Promise：按不忙算，拒绝被接住，不会变成未处理的拒绝', async () => {
  const root = await setup({})
  const seen = []
  const onUnhandled = (e) => seen.push(e)
  process.on('unhandledRejection', onUnhandled)
  const h = host({ bail: () => Promise.reject(new Error('查询失败')) })
  const logs = []
  const s = startScheduler(h.ctx, { root, sessionId: 's-main', log: (...a) => logs.push(a.join(' ')) })
  await s.tick()
  await sleep(30)
  process.off('unhandledRejection', onUnhandled)
  assert.equal(seen.length, 0)
  assert.equal(h.followups.length, 1)
  assert.ok(logs.some((l) => l.includes('dsh-fish/busy')))
  s.dispose()
  clearWakeSection()
})

test('别的插件说忙：日志写清是谁说的', async () => {
  // 2026-11-17：新料门（fresh）上线后，桌上只有 20 小时前那条旧问题会被判「没有新东西」，
  // 走不到 busy 检查。开「动手回合」绕过新料门/空桌门，专门验 busy 那条日志。
  const root = await setup({ allowDoing: true })
  const h = host({ bail: () => true })
  const logs = []
  const s = startScheduler(h.ctx, { root, sessionId: 's-main', log: (...a) => logs.push(a.join(' ')) })
  await s.tick()
  assert.ok(logs.some((l) => l.includes('dsh-fish/busy')))
  s.dispose()
  clearWakeSection()
})

test('idleCountsSeen：「他来过」打断安静；默认也算', () => {
  const now = Date.now()
  const events = [
    { type: 'utterance', text: 'x', ts: new Date(now - 30 * HOUR).toISOString() },
    { type: 'meta', text: `seen:${new Date(now - 1 * HOUR).toISOString()}`, ts: new Date(now - 1 * HOUR).toISOString() },
  ]
  assert.ok(Math.abs(idleHoursOf(events, now) - 30) < 0.01)
  assert.ok(Math.abs(idleHoursOf(events, now, { countSeen: true }) - 1) < 0.01)
})

test('idleCountsSeen：他来过之后，「上次没人接」的折扣解掉', () => {
  const now = Date.now()
  const events = [
    { type: 'meta', text: `proactive-turn:d:${now - 8 * HOUR}`, ts: new Date(now - 8 * HOUR).toISOString() },
    { type: 'meta', text: `seen:${new Date(now - 1 * HOUR).toISOString()}`, ts: new Date(now - 1 * HOUR).toISOString() },
  ]
  const desk = { gaps: 1 }
  assert.equal(driveOf({ events, now, desk }).damp, 0.7)
  assert.equal(driveOf({ events, now, desk, seenCountsAsHeard: true }).damp, 1)
})

test('处境和身份段按配置说实话', () => {
  const plain = proactiveSection({ now: Date.now(), state: { idleHours: 7 } })
  // issue #41 起不再断言「他看得见」（装了渠道路由插件时它不成立），改成只陈述字落进这条对话
  assert.match(plain, /落进你们俩这条对话里/)
  assert.match(plain, /距离上一次留下记录/)
  const routed = proactiveSection({ now: Date.now(), state: { idleHours: 7 }, sendTools: ['send_chat', 'send_mail'], countSeen: true })
  assert.doesNotMatch(routed, /他看得见/)
  assert.match(routed, /send_chat、send_mail/)
  assert.match(routed, /只留在这条会话里/)
  assert.match(routed, /他来或你留下记录/)
  assert.equal(proactiveBrief([]), PROACTIVE_BRIEF)
  const brief = proactiveBrief(['send_chat'])
  assert.doesNotMatch(brief, /他看得见/)
  assert.match(brief, /send_chat/)
  assert.match(brief, /没人找你/, '身份段每一轮都在，要限定在自己想开口的时候')
})

test('her_say 回执：配了 sendTools 照实说没发给任何人', async () => {
  const { registerProactive } = await import('../lib/proactive.js')
  const render = (root) => {
    const tools = []
    registerProactive({ tools: { register: (t) => { tools.push(t); return () => {} } } }, { root })
    return tools.find((t) => t.name === 'her_say')
  }
  const root = await setup({ sendTools: ['send_chat'] })
  const tool = render(root)
  assert.deepEqual(tool.output.render({}, { ok: true, note: 'x', recordOnly: true }), [{ type: 'text', text: '[记下了，没有发给任何人]' }])
  // issue #41 已把默认回执改成 [记下了]（那一步只写流水，不代表用户看得见）
  assert.deepEqual(tool.output.render({}, { ok: true, note: 'x' }), [{ type: 'text', text: '[记下了]' }])
})

test('配置：夹紧、默认值，设置页只改一项时别的不丢', async () => {
  assert.deepEqual(proactiveConfig({}).sendTools, [])
  assert.equal(proactiveConfig({}).foldSilent, true)
  assert.equal(proactiveConfig({}).idleCountsSeen, true)
  assert.deepEqual(proactiveConfig({ proactive: { sendTools: [' a ', '', null, 'b'] } }).sendTools, ['a', 'b'])
  assert.deepEqual(proactiveConfig({ proactive: { sendTools: 'a' } }).sendTools, [])
  const root = await setup({ sendTools: ['send_chat'], foldSilent: false, idleCountsSeen: true })
  await updateConfig({ proactive: { maxPerDay: 1 } }, root)
  const { config } = await loadConfig(root)
  assert.deepEqual(config.proactive.sendTools, ['send_chat'])
  assert.equal(config.proactive.foldSilent, false)
  assert.equal(config.proactive.idleCountsSeen, true)
  assert.equal(config.proactive.maxPerDay, 1)
})
