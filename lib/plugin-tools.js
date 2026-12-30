// @ts-check
/**
 * plugin-tools.js —— 问别的插件：你给她用的工具叫什么
 *
 * 为什么要有这个：工具面收窄之后，别的插件注册的工具她一件都碰不到，得有人手工把名字
 * 抄进 `tools.allow`。抄漏一个她就答「这件事我做不到」，装的人看不出少了什么。
 * 现在插件自己报名字，这边现问现用，不看插件名、不替任何一家写死名单。
 *
 * 约定只有一个事件（写法见 `docs/第三方适配指南.md`）：
 *   ctx.on('dsh-fish/tools', (ask) => { if (这条会话是她的) ask.add('my-plugin', ['my_tool']) })
 *
 * 拉取式：要用的那一刻才问，不缓存。所以插件比会话晚加载、中途卸载、换了服务的会话，
 * 下一次问就是新的答案，没有加载先后的问题。
 *
 * 这一层只管「问」和「哪些名字不收」。问到的名字怎么用在 `lib/restrict.js`。
 */

import { bareSessionId } from './sid.js'

export const PLUGIN_TOOLS_EVENT = 'dsh-fish/tools'

/** 名字的形状。不合的丢掉：它要进提示词和设置页，不能是一段话。 */
const NAME_RE = /^[A-Za-z0-9_.-]{1,128}$/

/**
 * 谁报都不自动放行的名字：能跑命令、能改文件、能装插件、能另起一个不收窄的她。
 * 想给就由人自己写进 `tools.allow`。
 */
export const NEVER_AUTO_TOOLS = Object.freeze([
  'bash', 'pwsh', 'powershell', 'cmd', 'shell',
  'write', 'edit', 'apply_patch', 'multi_edit',
  'plugin_manager', 'subagent', 'subagent_fork', 'workflow', 'run_code', 'python', 'node',
])
const NEVER_SET = new Set(NEVER_AUTO_TOOLS)
/** 同上，按开头认：终端、后台任务、MCP 服务端的工具都是成批的，名字列不完。 */
export const NEVER_AUTO_PREFIXES = Object.freeze(['terminal_', 'job_', 'mcp__'])

/** 这个名字是不是「谁报都不自动放行」。大小写不同也算同一个。 */
export function neverAuto(name) {
  const n = String(name ?? '').trim().toLowerCase()
  return NEVER_SET.has(n) || NEVER_AUTO_PREFIXES.some((p) => n.startsWith(p))
}

/** 插件短名：去空白、去控制字符、截短。只拿来显示和记日志，不参与放不放行。 */
function cleanFrom(from) {
  const s = typeof from === 'string' ? [...from].filter((c) => c >= ' ' && c !== '\u007f').join('').trim().slice(0, 64) : ''
  return s || '没报名字的插件'
}

/** 同一句话一个进程里只说一次。上限 200 条，满了就不再说。 */
const told = new Set()
function tellOnce(log, key, text) {
  if (told.has(key) || told.size >= 200) return
  told.add(key)
  try { log?.(text) } catch { /* 日志坏了不影响放行 */ }
}

/**
 * 问一遍。永不抛；没有 `ctx.emit`、没有会话 id 时等于没人报。
 *
 * @param {any} ctx 插件的 context（事件从这儿发）
 * @param {string} sessionId 宿主的会话 id，原样
 * @param {{ reserved?: Iterable<string>, log?: (msg: string) => void }} [opts]
 *   reserved：另有规矩管着的名字（她自己的工具跟着开关走、记忆后端的工具要在设置页确认、
 *   宿主的闹钟要人自己放）。插件替它们报名不算数，不然关掉的开关会从这条路绕回来。
 * @returns {{ names: string[], reports: { from: string, name: string, why: ''|'never'|'reserved' }[] }}
 *   names 已去重、排好序；reports 是每个插件各报了什么（含没收的），给设置页看
 */
export function askPluginTools(ctx, sessionId, { reserved = [], log } = {}) {
  /** @type {Map<string, Set<string>>} */
  const got = new Map()
  const sid = String(sessionId ?? '')
  if (!sid || typeof ctx?.emit !== 'function') return { names: [], reports: [] }
  let open = true
  const ask = Object.freeze({
    sessionId: sid,
    /**
     * @param {string} from 插件短名
     * @param {string[]} names 工具名
     */
    add(from, names) {
      // 问完就收口：晚到的（异步监听器）不算，否则同一轮里前后两次问到的不一样。
      if (!open || !Array.isArray(names)) return
      const who = cleanFrom(from)
      const set = got.get(who) ?? new Set()
      for (const n of names) if (typeof n === 'string' && NAME_RE.test(n)) set.add(n)
      if (set.size) got.set(who, set)
    },
  })
  try {
    ctx.emit(PLUGIN_TOOLS_EVENT, ask)
  } catch (err) {
    // 宿主会先把每个监听器都跑完再把错一起抛出来，所以已经报上来的照用。
    const why = String(/** @type {any} */ (err)?.errors?.[0]?.message ?? /** @type {any} */ (err)?.message ?? err).slice(0, 160)
    tellOnce(log, `throw:${why}`, `[dsh-fish] 有插件在回答「给她用哪些工具」时抛了错，已经收到的照用：${why}`)
  }
  open = false
  const held = new Set(reserved)
  const names = new Set()
  /** @type {{ from: string, name: string, why: ''|'never'|'reserved' }[]} */
  const reports = []
  for (const from of [...got.keys()].sort()) {
    for (const name of [.../** @type {Set<string>} */ (got.get(from))].sort()) {
      const why = neverAuto(name) ? 'never' : held.has(name) ? 'reserved' : ''
      if (!why) names.add(name)
      else if (why === 'never') tellOnce(log, `never:${from}:${name}`, `[dsh-fish] ${from} 报了 ${name}，这个名字不自动放行；要给她用，自己写进 tools.allow`)
      reports.push({ from, name, why })
    }
  }
  return { names: [...names].sort(), reports }
}

// ---------------------------------------------------------------------------
// 这一轮是谁引起的
//
// 自动放行是替主人省事，不能顺带给群友和来客开门。装了按轮判的门（fish-bridge）时由门来判；
// 没装的时候在这儿判：只有主人自己、或者她自己起头的那一轮，报上来的工具才算数。
// 群友、来客、认不清是谁的，一律先收着，跟没有这个机制时一样。
// 两个例外：NEVER_HELD 那两件从来不收；直播间观众引起的那一轮，直播要用的那几样照放。
// 主人自己写进 tools.allow 的不归这里管。
//
// 口径照 @mochi-fish/audience 那张表：装没装桥，同一句话算成谁的都一样。
// ---------------------------------------------------------------------------

/** @typedef {'own'|'live'|'others'|'again'|''} Voice own=主人或她自己；live=直播弹幕；again=接着上一轮；''=不算谁说话 */

/** 直播间观众引起的那一轮照放的：出声、屏蔽人、下播、玩游戏。看画面的 `live_peek` 不在内。 */
export const LIVE_TURN_TOOLS = Object.freeze(['live_say', 'live_block', 'live_end', 'mc_do', 'mc_chat'])
const LIVE_SET = new Set(LIVE_TURN_TOOLS)

/**
 * 哪一轮都不收的两件，跟 @mochi-fish/audience 那张表一样：
 *   im_send：回话要靠它。
 *   compress：trillion-context 压上下文用的。只在群里或直播间用的会话没有主人的轮，收着她就永远压不了：
 *     平时摘要只能由那边代写，那边关了代写（noGhostwrite）就撑满出错。它只把她这条会话里旧的几段
 *     换成她写的摘要，原文还存着；回话只有编号、字数，和刚写的摘要头尾一小截，只给她看，翻不出折掉的原话。
 * search_context、decompress 能翻旧话，照旧收；acp_status 也照旧收。
 */
export const NEVER_HELD_TOOLS = Object.freeze(['im_send', 'compress'])
const NEVER_HELD = new Set(NEVER_HELD_TOOLS)

/** 弹幕的样子：编号是 fish-live 起的，正文第一行是它写的抬头。两样都对上才算。 */
const LIVE_RPC = /^sys-im-live-\d+-\d+-m$/
const LIVE_HEAD = '（直播 · live:danmaku）'

/** 桥递进来的、聊完有人接话的、帮手回话的编号。没有别的凭据就算别人的。 */
const RELAY_RPC = /^(?:sys-)?(?:im-|after-\d+-r$|helper-reply-\d+$)/

/**
 * 有话、但消息上看不出是谁的：别的会话递来的、分出去的活做完带回来的、网络钩子递来的、
 * 重启后宿主自动续跑的、选项卡片晚到的回答（看分享的人也能答）。
 * 分出去的活记得是她自己派的，另算（见下面「她自己派出去的活」）。
 */
const RELAY_KINDS = new Set([
  'agent-message', 'subagent-settled', 'team-message', 'session-auto-resume', 'user-question-reply', 'webhook', 'im',
])

/** 她自己到点起头的、主人用 /goal 和引用会话起头的。 */
const OWN_KINDS = new Set(['fish-wake', 'schedule', 'goal', 'session-reference'])

/** 宿主跟着塞进来的上下文，不算谁说话；这一轮是谁的，看同一轮里的那条来信。 */
const CONTEXT_KINDS = new Set([
  'time-context', 'model-selection', 'runtime-context', 'tool-jobs', 'repeat-tool-reminder', 'skill-catalog', 'plan-mode',
  'ptc-mode', 'compact-checkpoint', 'user-approval', 'skill-invocation', 'plugin-reference', 'action-cards', 'tool-goal',
  'todo-reminder', 'working-directory', 'timeline-priority', 'tmux-context', 'latest-reminder', 'cua-activity',
  'cua-held-inputs', 'cua-inputs-released', 'cordis-host-runner', 'agent-instructions',
])

/**
 * 一条 user/message 算谁说的。只给「报上来的工具这一轮放不放」用，跟记不记「他来过」是两回事：
 * 那边认不清时当他来过，错了也只是多记一次；这边认不清就当别人，错了只是这一轮少几样工具。
 *
 * @param {{ source?: any, text?: string, cls?: string, relayed?: boolean,
 *   declared?: { owner?: boolean, scene?: string } | null, errand?: boolean }} o
 *   cls：turns.js 的 classifyMessage 结果；relayed：正文一看就是群聊转述；declared：桥用 dsh-fish/source 报的；
 *   errand：isOwnErrand 的结果，这是她自己派出去的活交回来的
 * @returns {Voice}
 */
export function voiceOf({ source, text = '', cls = '', relayed = false, declared = null, errand = false }) {
  const src = source && typeof source === 'object' ? source : {}
  const kind = String(src.kind ?? '')
  const rid = String(src.rpcId ?? '')
  if (src.principal != null && src.principal.kind !== 'owner') return 'others'
  if (kind === 'retry') return 'again'
  if (kind === 'user' && LIVE_RPC.test(rid) && String(text).trimStart().startsWith(LIVE_HEAD)) return 'live'
  if (cls === 'group' || cls === 'group-owner' || cls === 'unknown') return 'others'
  if (RELAY_KINDS.has(kind)) return errand ? 'own' : 'others'
  // `/say` 递进来的：主人书房私聊 `say-owner-`，群聊 `say-group-`，外客私聊 `say-guest-`（见 say.js）。
  if (/^say[-_]/i.test(rid)) return rid.startsWith('say-owner-') ? 'own' : 'others'
  if (OWN_KINDS.has(kind) || kind.startsWith('plugin:dsh-fish')) return 'own'
  if (CONTEXT_KINDS.has(kind) || kind.startsWith('nowledge')) return ''
  if (cls === 'human' || RELAY_RPC.test(rid)) {
    // 要有凭据才算主人：客户端打的字带时区，桥递的要自己说清是主人还是私聊。
    const proven = (kind === 'user' && Boolean(src.clientTimeZone))
      || src.owner === true || src.scene === 'private'
      || declared?.owner === true || declared?.scene === 'private'
    return proven ? 'own' : 'others'
  }
  // 剩下带编号的是插件自己起头的（叫醒、出门、开播）；便条和桥的定时提醒不算谁说话。
  if (cls === 'plugin') return rid && !declared && !src.fish ? 'own' : ''
  return kind.startsWith('plugin:') && relayed ? 'others' : ''
}

/** 每条会话这一轮都有谁说过话。只添不减，到 turn/end 才清。 @type {Map<string, Set<string>>} */
const voicesNow = new Map()
/** 上一轮的。一轮失败后点「继续」，新的那一轮正文是空的，得按上一轮算。 @type {Map<string, Set<string>>} */
const voicesLast = new Map()
const VOICES_MAX = 200

/** @param {Map<string, Set<string>>} map @param {string} sid @param {Set<string>} set */
function keep(map, sid, set) {
  map.delete(sid)
  map.set(sid, set)
  // 挤掉的会话等于没有记录，没有记录就收着，只会更严。
  if (map.size > VOICES_MAX) map.delete(/** @type {string} */ (map.keys().next().value))
}

/** @param {string} sessionId @param {Voice} voice */
export function noteTurnVoice(sessionId, voice) {
  const sid = bareSessionId(sessionId)
  if (!sid || !voice) return
  const set = voicesNow.get(sid) ?? new Set()
  if (voice === 'again') for (const v of voicesLast.get(sid) ?? []) set.add(v)
  else set.add(voice)
  keep(voicesNow, sid, set)
}

/** @param {string} sessionId */
export function endTurnVoices(sessionId) {
  const sid = bareSessionId(sessionId)
  if (!sid) return
  keep(voicesLast, sid, voicesNow.get(sid) ?? new Set())
  voicesNow.delete(sid)
}

// ---------------------------------------------------------------------------
// 她自己派出去的活
//
// 主人让她派两个去查，结果回来时宿主递的是一条 `subagent-settled`（或子会话自己发的 `agent-message`）。
// 消息上只有子会话的编号，看不出当初是谁让派的，所以这边在派的那一刻记下来：
//   - 子会话刚建好（`agent/created`，头一回，不是接着用的），是从她这条会话分出去的，
//     而且她这一轮到这时只有主人或她自己说过话，才记；
//   - 之后只要有别人的话可能传过去，就不再算：她在别的轮里又派了活、递了话（`agent/inbox/spliced`），
//     就把她派的全清掉，因为那几个之间能互相递话；子会话自己收到别人的话，清掉那一个。
//
// 不等子会话的 `user/message` 再看：那时她这一轮多半已经结束，看不出是谁的了。
// 不看工具名字：名字能改，也有别的工具会递话；真递到了，上面两个事件一定有，工具被拦下来的一定没有。
// 只记在内存里。重启以后没有记录，照旧算别人的。
// ---------------------------------------------------------------------------

/** 子会话 → 派它的那条会话。@type {Map<string, string>} */
const errands = new Map()
const ERRANDS_MAX = 500

/** 这一轮到此刻为止，只有主人或她自己说过话。没有记录的不算。 @param {string} sid */
function ownTurnSoFar(sid) {
  const voices = voicesNow.get(sid)
  return voices?.size === 1 && voices.has('own')
}

/** @param {string} parent */
function dropErrandsOf(parent) {
  for (const [child, by] of errands) if (by === parent) errands.delete(child)
}

/**
 * 建好了一条会话（`agent/created`）。
 * @param {any} agent
 * @param {unknown} source 宿主说的来由，头一回建的是 `startup`
 */
export function noteChildCreated(agent, source) {
  const head = agent?.session?.header
  if (head?.origin !== 'subagent' || source !== 'startup') return
  const child = bareSessionId(head.id ?? agent.session.id)
  const parent = bareSessionId(head.parentSession)
  if (!child || !parent) return
  if (!ownTurnSoFar(parent)) return dropErrandsOf(parent)
  errands.set(child, parent)
  if (errands.size > ERRANDS_MAX) errands.delete(/** @type {string} */ (errands.keys().next().value))
}

/**
 * 有话放进了一条会话的收件箱（`agent/inbox/spliced`）。只看会话之间递的：派活、接着交代、几个之间互相递话。
 * @param {string} sessionId 收话的那条
 * @param {any[]} messages
 */
export function noteHandedOver(sessionId, messages) {
  const to = bareSessionId(sessionId)
  for (const m of Array.isArray(messages) ? messages : []) {
    if (m?.source?.kind !== 'agent-message') continue
    const from = bareSessionId(m.source.senderSessionId)
    if (!ownTurnSoFar(from)) dropErrandsOf(from)
    const parent = errands.get(to)
    if (parent && from !== parent && errands.get(from) !== parent) errands.delete(to)
  }
}

/**
 * 一条会话听见了一句话（`user/message`）。派出去的那条听见别人的，它交回来的就不算她自己的了。
 * 会话之间递的不在这儿看：上面那一步已经看过，等到听见时派活的那一轮早结束了。
 * @param {string} sessionId @param {any} source @param {Voice} voice
 */
export function noteChildHeard(sessionId, source, voice) {
  if ((voice === 'others' || voice === 'live') && source?.kind !== 'agent-message') errands.delete(bareSessionId(sessionId))
}

/**
 * 这条消息是不是她自己派出去的活交回来的。
 * @param {string} sessionId 收话的那条 @param {any} source
 */
export function isOwnErrand(sessionId, source) {
  if (source?.kind !== 'subagent-settled' && source?.kind !== 'agent-message') return false
  const parent = errands.get(bareSessionId(source.senderSessionId))
  return parent !== undefined && parent === bareSessionId(sessionId)
}

const BRIDGE_GATE = Symbol.for('fish-ledger/bridge-gate')

/**
 * 按轮判的门在不在管这条会话。门只看她家目录里的会话；桥把群放在别的目录时门不判那一条，
 * 这边不能跟着松手。
 * @param {string} sid 去掉 `session-` 前缀的会话 id
 */
function gateCovers(sid) {
  const gate = /** @type {any} */ (globalThis)[BRIDGE_GATE]
  if (!gate) return false
  const by = gate.bySession
  return typeof by?.has !== 'function' || by.has(sid) || by.has(`session-${sid}`)
}

/**
 * 自动放行的这件工具，这一轮要不要先收着。
 * @param {string} name
 * @param {string} sessionId
 */
export function heldThisTurn(name, sessionId) {
  if (NEVER_HELD.has(name)) return false
  const sid = bareSessionId(sessionId)
  if (gateCovers(sid)) return false
  const voices = voicesNow.get(sid)
  if (!voices || voices.has('others')) return true
  if (voices.has('live')) return !LIVE_SET.has(name)
  return !voices.has('own')
}

/** 测试用：清空进程内状态。 */
export function resetPluginTools() {
  told.clear()
  voicesNow.clear()
  voicesLast.clear()
  errands.clear()
}
