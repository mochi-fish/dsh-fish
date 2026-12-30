/**
 * turns.js —— 侧栏里直接跟她说话，也算一轮（issue #6，2026-10-28）
 *
 * 症状（github:ssamurias/dsh-fish#6）：
 *   在侧栏她的会话里直接打字聊天，【turns】永远不动，`chat.rotateAfter`
 *   因此永不触发——上下文一路涨到撑爆，而"聊满 N 轮换会话"这个约定形同虚设。
 *
 * 根因：`bumpTurns()` 只有一个调用点，在 `/say` 路由里（lib/say.js）。
 *       那条路是"观测台/IM 替主人递话"；用户在侧栏亲自打的字根本不经过它。
 *
 * 做法：不新开通道，只补一个**观察者**——监听宿主 `session/event`，认准
 *       "她住的那个会话"，收到一条真人打的 user 消息就记下来，等这一轮
 *       `turn/end` 再结账：
 *         1. turns + 1（home.json，观测台读的就是它）
 *         2. talkmem 记一轮原话（换会话时搬过去的那几句）
 *         3. 到 rotateAfter 就换会话，和 /say 走同一套 rotateTalkSession
 *
 * 为什么必须先认来源（真机会话事件里几种都出现过）：
 *   - 人打的       source = { kind:'user', rpcId:<uuid>, clientTimeZone:'Asia/Shanghai' }
 *   - 我们 prompt 的 source.kind 也是 'user'，rpcId 带 wake-/say- 前缀、**没有** clientTimeZone
 *   - 桥注入的     source = { kind:'user', rpcId:'wechat-<uuid>' }，也可能没有 clientTimeZone
 *   - 宿主拼的上下文 kind = 'runtime-context' / 'skill-catalog' / 'plugin:xxx'
 * 认错任何一种都会让轮数失真：把唤醒当人说话 → 每晚白涨一轮；
 * 把上下文当人说话 → 一轮涨好几次，rotateAfter 提前触发，她频繁失忆。
 *
 * 2026-11-08（用户转来的微信桥反馈）：宿主 `sessionController.prompt()` **写死**
 * `source.kind = 'user'`，调用方只能给 requestId（落成 rpcId）和可选的
 * clientTimeZone，传不进 source（`dsh-api-session-controller/lib/index.js` 的 prompt）。
 * 微信桥/dsh-im-connect 都没传时区，于是桥来的话全掉进 unknown：不涨轮、不写
 * heard、不算他来过。现在把「带 rpcId」也认作人；我们自己的 prompt 都带
 * PLUGIN_RPC 前缀，先被挡掉，没有 rpcId 的 append（交接句/便条）仍留在 unknown。
 *
 * 2026-11-03（github:ssamurias/dsh-fish#18）第四种来源：**外渠道注入**。
 * QQ 桥（dsh-qq-link）之类注入的消息 source = { kind:'qq' }，原来被第一个
 * `src.kind !== 'user'` 直接判成 context，连总线那一关都过不去——于是 turns 恒为 1、
 * `heard` 只有一条、「他来过」永远不写、冷落检测到点就误记一条「他有 N 天没出现」。
 *
 * 判据改成**机器侧黑名单**（MACHINE_KINDS）而不是人工白名单穷举：
 * 宿主的 v4 校验只要求 source.kind 是「非空、且不等于 'plugin'」的 producer-owned
 * 字符串（见 proactive.js 里 assertV4MessageSources 那段注释），所以外渠道的 kind
 * 是开放集合，任何桥都可以自己起名（qq / telegram / 别的）。认识的那几种挡掉，
 * 宿主拼的上下文按 source.form 挡掉（MACHINE_FORMS），其余一律当人——
 * 宁可多算一轮也不静默丢消息。
 *
 * 铁律：这里**基本只读**会话事件、只写 home.json / talk-recent.json / 一条 meta，
 * 不动对话本身。任何失败都吞掉——记账出错不能连累她说话。
 *
 * 2026-11-02（用户 m00680）唯一的例外：她这一轮在侧栏里说出口的原话，会以
 * `utterance` + `flags:['uncommitted']` 补写进事件流。理由见 settle() 里那段注释——
 * 拒绝判定读的是事件流里的 utterance，而侧栏聊天原本一条都不落盘。
 * 打了 uncommitted 的句子只留证，不算信念（derive.js 里与 selfmod 同一处理）。
 */

import { rootDir, readEvents, readState, appendEvent, paths } from './store.js'
import { recordDecision } from './decisions.js'
import { appendFrame, archiveToolStatus, isArchiveAction, noteArchiveSkip } from './archive.js'
import { argsOf, sessionOf, isWorkList } from './doing.js'
import { loadConfig, dateKey } from './settings.js'
import { parseWatchIntent } from './intent.js'
import { rememberHuman, clearHuman, takeFlash, flushFlash, openTurn, closeTurn, finishFlashStep, noteFlashShown } from './cue.js'
import { beginTurn } from './projection.js'
import { seedMatch } from './match.js'
import { seedShown } from './shown.js'
import { primeLoops } from './loops.js'
import { observeClaims } from './didclaim.js'
import {
  homeStatus,
  bumpTurns,
  bumpRoomTurns,
  rotationHold,
  rotateTalkSession,
  adoptTalkSession,
  roomAwake,
  isPastRoom,
  armHandoffFor,
  clearHandoffCarry,
} from './home.js'
import { addExchange, amendLastExchange, recentExchanges } from './talkmem.js'
import { newHerEventsSince } from './inbox.js'
import { clipText, cleanText } from './clip.js'
import { HER_TYPES, SCENES, normalizeScene } from './schema.js'
import { refreshSelfDoc } from './selfdoc.js'
import { growthDay, stageOf, gatedStage, gateStageOf, pickOwnerRename, pickNameWithdraw, deriveSelf, NAME_SET_PREFIX, NAME_CLEAR_PREFIX } from './derive.js'
import { hearTurn, rememberGroupWord, rememberGroupMemberWord } from './hear.js'
import { noteImOwnerDelivery, ownerWordsInQQPrivate } from './hearin.js'
import { stripToolMarkup, hasToolMarkup } from './markup.js'
import { hasLeakedToolSyntax, stripLeakedToolSyntax, stripSystemNote } from './scrub.js'
import { stripTranscriptTail, stripTwoVoiceTail, stripPromptEcho, promptEchoHint } from './transcript.js'
import { stripEchoedStep } from './echo.js'
import { clearWakeSectionFor, getWakeSection, CUE_SECTION } from './identity.js'
import { isChannelSession } from './channels.js'
import { disarmHandoff, handoffArmed, handoffShown } from './handoff.js'
import { bridgeAllowsKind, claimSession, inBridgeDir, inHerHome, isBridgeMessage, isBridgeSessionId, markBridgeSession, seedBridgeSessions } from './claim.js'
import { forgetUnclaimed, noteUnclaimed } from './unclaimed.js'
import { bridgeSessions, recordBridgeClaim } from './bridgeclaim.js'
import { rememberForeignLine } from './foreignline.js'
import { noteScene } from './shared.js'
import { endTurnVoices, isOwnErrand, noteChildCreated, noteChildHeard, noteHandedOver, noteTurnVoice, voiceOf } from './plugin-tools.js'

/**
 * 我们自己 prompt 进去的消息，rpcId 会带这些前缀。
 *
 * 这些消息走宿主的 `sessionController.prompt()`，宿主把 kind 写死成 'user'；
 * rpcId 是它们唯一的记号（见 classifyMessage）。名单漏一个，那条消息就会：
 * 在日志里多一行「认不出来源」；如果它来自别的会话，还会被当成「他来过」。
 *
 * `carry` 是 2026-11-06 到 2026-11-15 之间那条「换会话前请她留一句话」的提问
 * （home.js 的 `carry-ask-`）；2026-11-15（用户 m02909）提问已删，前缀留着是为了
 * 老会话回放和前缀里的老消息还能认出来，不要再拿它发新东西。
 * `outing` 是出门首轮（observe.js 的 `outing-<sessionId>-`，2026-11-08）。
 */
const PLUGIN_RPC = /^(wake|say|boot|report|letter|sleep|nudge|probe|turn|sys|carry|outing)[-_]/i

/**
 * 桥登记来源（2026-11-09，issue #96）。
 *
 * 走宿主 `prompt()` 的桥没法把 `scene` 写进 `source`——`prompt()` 的 source 由
 * 宿主填，桥只能定 requestId。于是群聊、群友私聊、桥自己发起的定时提醒全都
 * 长成 `{ kind:'user', rpcId }`，被当成「他本人在说话」。
 *
 * 约定：桥在调 `prompt()` **之前**先发一条 `dsh-fish/source`：
 *   { rpcId, scene:'group'|'private'|'desk', owner:true, guest:true, machine:true }
 *
 * 这里按 rpcId 存一份短命表（5 分钟、最多 200 条），`classifyMessage` 先查它。
 * 不发的桥保持老行为（带 rpcId 的当人），不倒退。
 */
const SOURCE_TTL_MS = 5 * 60_000
const SOURCE_MAX = 200
const declaredSources = new Map()

/** 记下一条 rpcId 的来历。同步、永不抛；返回是否记住了。 */
export function declareSource(o = {}) {
  try {
    const rpcId = String(o?.rpcId ?? '').trim()
    if (!rpcId || rpcId.length > 200) return false
    const now = Date.now()
    for (const [k, v] of declaredSources) if (now - v.at > SOURCE_TTL_MS) declaredSources.delete(k)
    const scene = normalizeScene(o?.scene)
    declaredSources.set(rpcId, {
      scene: scene === 'group' || scene === 'private' ? scene : '',
      owner: o?.owner === true,
      guest: o?.guest === true,
      machine: o?.machine === true,
      // 谁打的这句话（1.0.8，认识人 S1，2026-11-22）：桥那边本来就知道，只是没人收。
      // 只存两个字符串，归一见 lib/schema.js 的 normalizeWho；空着就是「不知道」。
      speakerId: String(o?.speakerId ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120),
      speakerName: String(o?.speakerName ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40),
      at: now,
    })
    if (declaredSources.size > SOURCE_MAX) {
      declaredSources.delete(declaredSources.keys().next().value)
    }
    return true
  } catch {
    return false
  }
}

function declaredFor(rpcId) {
  const hit = declaredSources.get(rpcId)
  if (!hit) return null
  if (Date.now() - hit.at > SOURCE_TTL_MS) {
    declaredSources.delete(rpcId)
    return null
  }
  return hit
}

/**
 * 这条消息是谁打的（1.0.8，认识人 S1，2026-11-22）。
 *
 * 桥在 `dsh-fish/source` 里报的 `speakerId` / `speakerName`，按 rpcId 查回来。
 * 桥没报就按 `owner` 兜——能走到「进记忆」这一步的本来只有他自己那句话。
 * 查不到、又没人认领，返回 null：**宁可说不知道，也不编一个人出来**。
 */
export function declaredSpeaker(data, { owner = false } = {}) {
  const rid = String(data?.source?.rpcId ?? '')
  const decl = rid ? declaredFor(rid) : null
  const id = String(decl?.speakerId ?? '').trim()
  const name = String(decl?.speakerName ?? '').trim()
  if (id || name) return { id, name }
  return owner ? { id: 'owner', name: '' } : null
}

/** 只给测试用：清空登记表。 */
export function clearDeclaredSources() {
  declaredSources.clear()
}

// her_shelf 只收主人这一轮亲手递来的文件。消息到达时的那一眼最准：
// 桥的声明只活 5 分钟，等工具执行时再 classifyMessage 可能已经查不到了。
// 所以到达时就把「这条消息按 her_shelf 的入口算不算主人直来消息」记下来；
// 记的是当时有没有桥声明，不赌它碰巧带没带 clientTimeZone。
const shelfSourceNotes = new Map()
const SHELF_SOURCE_TTL_MS = 6 * 60 * 60_000
const SHELF_SOURCE_MAX = 1000

/**
 * 在 user/message 到达时记下 her_shelf 的判断（只存布尔，不留正文）。
 * cls 是到达时 classifyMessage 的结果；调用方要在 bridgeAllowsKind 改写 cls 之前调用。
 * 没有 id 的消息不记；读的时候查不到记录会退回旧判据（进程重启后的历史消息）。
 */
export function noteShelfSource(data, cls = classifyMessage(data)) {
  try {
    const id = String(data?.id ?? '')
    if (!id) return
    const now = Date.now()
    for (const [k, v] of shelfSourceNotes) if (now - v.at > SHELF_SOURCE_TTL_MS) shelfSourceNotes.delete(k)
    const rid = String(data?.source?.rpcId ?? '')
    const declared = Boolean(rid && declaredFor(rid))
    shelfSourceNotes.set(id, { allowed: cls === 'human' && !declared, at: now })
    if (shelfSourceNotes.size > SHELF_SOURCE_MAX) shelfSourceNotes.delete(shelfSourceNotes.keys().next().value)
  } catch { /* 记不下来只影响书架，不能拦住一条正常消息 */ }
}

/**
 * 读到达时的判断。返回 null 表示没有记录（旧日志 / 重启前 / 不是经 session/event 来的），
 * 由调用方决定怎么退回；返回 false 表示到达时就不该算主人直来消息。
 */
export function shelfSourceAllowed(data) {
  try {
    const id = String(data?.id ?? '')
    if (!id) return null
    const hit = shelfSourceNotes.get(id)
    if (!hit) return null
    if (Date.now() - hit.at > SHELF_SOURCE_TTL_MS) {
      shelfSourceNotes.delete(id)
      return null
    }
    return hit.allowed === true
  } catch {
    return null
  }
}

/** 只给测试用：清空到达时的书架判据。 */
export function clearShelfSourceNotes() {
  shelfSourceNotes.clear()
}

/**
 * 宿主/我们这边自己拼的、**确定不是人打的** source.kind。
 *
 * 这张表是黑名单，不是白名单：宿主的 v4 校验不限制 kind 取值（只要非空、
 * 不等于 'plugin'），外渠道的 kind 因此是开放集合，穷举不了。表里没有的
 * 一律当人（见 classifyMessage 末尾）——issue #18 就是被"只认 user"卡死的。
 *
 * 加新条目前先想清楚：这一个 kind 会不会在**人真的说话**时出现？
 * 会，就别加——加了等于把人话静默丢掉，这正是 #18 的病灶。
 */
const MACHINE_KINDS = new Set([
  'runtime-context', // 宿主每轮拼进去的运行上下文
  'skill-catalog', // 技能清单
  'schedule', // 定时消息（schedule.test.mjs 钉着）
  'system', // 系统提示/系统插入
  'system-prompt',
  'tool', // 工具结果回灌
  'plugin', // 插件自己发的（v4 校验禁用它当消息来源，这里再兜一层）
  'assistant', // 她自己说的话，不该反过来算他来过
  // 2026-11-21（用户 m00612）：dsh-mnemon 的 runtime memory 注入。
  // 它带 `form:'memory-snapshot'`，两个表都没收它，于是掉到末尾的 human：
  // 写 seen、turns +1，还经 hearTurn 把注入原文记成「他说的」。外部复核里
  // 60 条 heard 有 20 条是这类机器文本。kind 是固定的，先钉死。
  'dsh-mnemon',
  // 2026-11-04（用户 m00428）：我们自己叫醒她用的来源（lib/deliver.js）。
  // 宿主的 sc.prompt() 会把这个 kind 写死成 'user'，那条只能落成用户气泡；
  // 改走 agent.followup() 之后来源由自己填，前端画成收起的折叠条。
  // 漏了这一行，她自己醒来说的话就会被记成「他来过」——冷落天数、seen、
  // turns 全被污染，她越主动，面板越显示「他刚来过」。
  'fish-wake',
  // 2026-11-05：宿主自己写进会话、又不带 source.form 的几种（带 form 的见 MACHINE_FORMS）。
  // 都是 role:'user' 的系统消息，人说话时不会用这些 kind。
  // 名单对照的是宿主 0.2.2-rc.1 的 MessageSourceMap（dsh-api-session-controller）。
  'working-directory', // 工作目录变了
  'cordis-host-runner', // 插件运行器的转告
  'ptc-mode', // 工具执行模式提示
  'user-approval', // 审批策略变了
  'compact-checkpoint', // 压缩检查点
  'goal', // /goal 的目标
  'team-message', // 队友之间的话
  'agent-message', // 子代理、队友之间转的话（form 是 relay，见下）
  // dsh-bili-humanism 给模型排的提示词（手账存完后的提问、人格审阅）。
  // 它们不是 plugin: 前缀，所以要单列，否则写一篇手账就多一条「他来过」。
  'bili-humanism-post-viewing-question',
  'bili-humanism-personality-review',
  'bili-humanism-shadow-review',
])

/**
 * 宿主拼上下文时写在 source.form 上的形态（宿主前端的 KNOWN_FORMS）。
 *
 * 宿主给模型看的上下文（time-context、model-selection、tool-jobs、plan-mode、
 * action-cards、agent-instructions、session-reference、tmux 快照……）kind 各不相同，
 * 以后还会有新的，靠列 kind 总会漏；它们的共同点是都带这个字段。
 * 漏一个的后果很重：time-context 最多十分钟一条，每条都是一次「他来过」、
 * 一次 turns +1、一条写在他名下的 heard，满 rotateAfter 换房。
 *
 * relay 故意不在表里：外渠道转述人说的话，也可能自称 relay，那种要算人。
 * 所以桥不要用这个表里的 form，用了就会被当上下文（docs/桥接契约.md §7.2）。
 */
const MACHINE_FORMS = new Set(['snapshot', 'notice', 'catalog', 'instructions', 'recall'])

/**
 * 2026-11-21（用户 m00612）：只列精确 form 又漏了 `memory-snapshot`。
 * 宿主/插件的上下文 form 会成家族地长（memory-*、time-*…），精确表追不上；
 * 按前缀兜住同一家族，`relay` 不在前缀里，外渠道转述的人话仍算人。
 */
const MACHINE_FORM_PREFIXES = ['memory-', 'time-']

function isMachineForm(form) {
  const f = String(form ?? '')
  if (!f) return false
  return MACHINE_FORMS.has(f) || MACHINE_FORM_PREFIXES.some((p) => f.startsWith(p))
}

/**
 * 宿主客户端里他亲手点出来、但 kind 不是 'user' 的两种消息（0.2.2-rc.2）：
 *   - 'retry'：一轮失败后点「继续」。sessionController.prompt() 收到空 content 时
 *     把来源写成 retry（正文是空的，rpcId 照带，clientTimeZone 可有可无）。
 *   - 'user-question-reply'：答了一张 ask_user_question 的问题卡。来源只有
 *     kind / callId / outcome，没有 rpcId，也没有时区。
 *
 * 两种在 classifyMessage 里都落到末尾的 'human'——在她自己的房间里这没错，
 * 是他真的动了手。但它们和桌面打字一样，哪条会话里都会出现；别的会话里的
 * 不该替她记「他来过」（见 onHuman 的 fromDeskClient）。
 */
const HOST_CLIENT_KINDS = new Set(['retry', 'user-question-reply'])

/** 一条 user 消息最多记这么多字（talkmem 会再截到 160，这里只是别让整段注入进内存） */
export const TURN_TEXT_MAX = 2000
/** 一轮里连着打好几句时，最多合并这么多条 */
const TURN_MSGS_MAX = 5

/**
 * 检验卡（`test_first`）的回话算不算一次检验 —— 2026-11-21（用户 m03644，
 * 外部报告 issue-dsh-fish-verified 的后续）。
 *
 * 背景：`derive.js` 的「被检验」计分本来留了三条路（`test` / `answer` / `revise`），
 * 但 `test` 从来没有写入方、`answer` 又从不带 refs，于是 `verified` 在真机上恒为 0，
 * 「固化」那条门永远差一项。改口（revise）那一路已经接上；`test` 这一路按用户的
 * 定法**由系统替她记**——她是真做了检验动作，只是不该由她给自己记分。
 *
 * 判据（先严，用户 m03644 明确要求）：
 *   ① 回复里带上了卡片给的那个判断编号；
 *   ② 正文指到了这一轮真拿来的材料（引号里的一句、日期/时间、视频/评论/日志/便条…）；
 *   ③ 她自己没说「还没碰上」（那张卡特意留了这个口子，说了就不该硬记）。
 * 三条都成立才写一条 `type:'test'`、`refs:[那条判断]`。
 *
 * 为什么不要求她「说清判断变没变」：卡片本身允许她只确认「还站得住」，
 * 所以不变也算一次检验——`verdict` 只用来写进事件正文，不参与门槛。
 *
 * 为什么判据不放进 derive：derive 是纯函数、只读事件；「这一轮她指的是哪条」要靠
 * 卡片落下的 `testask:` 记号，而那要等这一轮结束才结成一条 utterance。
 * 放这里是为了让「账上的 test 事件」和「她真说了什么」在同一处记账。
 */
export const TEST_ANSWER_TTL_MS = 48 * 3_600_000

/** 她说「没碰上」的几种说法：这张卡特意允许没有结论，说了就不记。 */
const TEST_NO_HIT_RE = /没碰上|没什么新东西|没有新材料|今天什么也没有/

/** 「这一轮真拿了材料」的迹象：引号里的一句、日期/数字、或指名道姓的出处。 */
const TEST_MATERIAL_RE = new RegExp(
  [
    '「[^」]{2,}」',
    '『[^』]{2,}』',
    '“[^”]{2,}”',
    '"[^"]{2,}"',
    '\\d+\\s*(?:月|日|号|点|分钟|小时|页|条|次|个字|天)',
    '(?:今天|昨天|前天|刚才|这几天|这一轮|这周|上周|视频里|评论里|日志里|事件流|便条|日记|聊天记录|回复里|搜到|翻到|读到|看到|听到)[^。！？\\n]{0,24}',
  ].join('|'),
)

/** 她认下「改了」的说法（只影响事件正文，不影响计分）。 */
const TEST_CHANGE_RE = /我改|改口|收回|撤回|我错了|我记错|记混|说反|改成|更正|推翻|不成立/

/**
 * 判断这一轮她说了什么，够不够记一条 `test`。
 *
 * @param {string} text  她这一轮说出口的话（含 growth_commit 认领的部分）
 * @param {string} askId 卡片落下 `testask:` 的那个判断编号
 * @returns {{ok: boolean, verdict?: 'changed'|'held', why?: string}}
 */
export function testAnswerCredit(text = '', askId = '') {
  const id = String(askId ?? '').trim()
  const body = String(text ?? '')
  if (!id) return { ok: false, why: '没有在问哪一条' }
  if (!body) return { ok: false, why: '这一轮没有正文' }
  // 编号可能被复制成小写，或前后带标点；按不区分大小写找一次。
  if (!body.toUpperCase().includes(id.toUpperCase())) return { ok: false, why: '没带编号' }
  if (TEST_NO_HIT_RE.test(body)) return { ok: false, why: '她自己说还没碰上' }
  if (!TEST_MATERIAL_RE.test(body)) return { ok: false, why: '没看出来引了哪一句材料' }
  return { ok: true, verdict: TEST_CHANGE_RE.test(body) ? 'changed' : 'held' }
}

/**
 * 轮换之后「屋子认回旧会话」的时间窗（2026-11-10，用户反馈：满 40 轮换会话，
 * 有时候又落回旧的老会话，像是「旧会话没被用满」）。
 *
 * 原来只要 `home.json` 的 `rotatedFrom` 还是这条会话就无条件认回，而它会一直
 * 留到下一次轮换。于是几天后他翻回侧栏那条「…之前」说一句，屋子就搬回去了，
 * 而 `turns` 还是新会话的 0——那条已经满 40 轮的会话又拿到一整段预算，
 * 上下文继续往上涨。
 *
 * 现在只认两种「真的卡在换房那一刻」：
 *   - 新会话一轮都没跑过（叫醒没落地，他只能还在旧窗口里说话）；
 *   - 换房还没超过 10 分钟（人正卡在那一刻，还在旧窗口里接着打）。
 * 2026-12-30 补两条，不然他一直只在旧窗口说话时，房永远换不成、每满一段多一间空房：
 *   - 「没跑过」要问宿主。原来拿「说话总数还是 0」当数，可叫醒那一轮不算说话——
 *     新会话早醒了，他没进去过，就永远当成没醒，隔多久都认回来；
 *   - 认回只认一次。认回以后旧窗口又到了该换的时候，搬进上次开好的那间，不再认回来。
 *     没叫醒的不算在内：那时照旧认回，过一整段再试。
 * 其余情况不搬屋子，但那边说的话照记（2026-12-30；以前只记「他来过」，话全丢）。
 */
const ADOPT_WINDOW_MS = 10 * 60_000

/**
 * 这条 user 消息是谁写的？
 *
 * 2026-11-03（issue #18）改成「机器黑名单」：认得的机器 kind 挡掉，其余当人。
 * 原来第一句是 `if (src.kind !== 'user') return 'context'`，外渠道（qq 之类）
 * 一律被静默降级成 context，一整条链路（turns / talkmem / heard / seen）全断。
 *
 * 为什么 kind='user' 不再一律要求 clientTimeZone（2026-11-08）：
 * 宿主 `sessionController.prompt()` 给每条请求都写 rpcId，并把来源硬写成
 * kind:'user'；桥接插件只能走这个入口，传不进 source。要求时区等于要求每个桥
 * 都记得一个「可选」字段，忘了就静默不算他来过。
 * 现在「有 rpcId」也认作人：我们自己的 prompt 都带 PLUGIN_RPC 前缀，先被上面
 * 那条挡掉；possess.js 的交接句和 sessionnote.js 的便条直接 append，没有 rpcId。
 * 便条（2026-11-14，issue #136）另用 `source.fish:'note'` 标出来，归 'plugin'；
 * possess.js 的交接句仍留在 unknown。
 *
 * 2026-11-03（一条鱼多间房）多一档 'group'：外渠道可以在 source.scene 里
 * 声明这是群聊。群聊里的话不是他来找过她，总线那一层直接丢掉，不写 seen、
 * 不涨轮数——否则群一热闹，冷落检测就永远不触发。
 *
 * 2026-11-08（用户 m00394）再分一档 'group-owner'：桥可以在 source 里标
 * `owner:true`，说明**这条是主人本人说的**（桥按 QQ 号判，插件不猜昵称）。
 * 群里他的话要进记忆，但边界不挪——仍然不算他来找过她。所以单独一档，
 * 只写一条 heard，不碰 seen / 轮数 / 交接。
 *
 * @returns {'human'|'group'|'group-owner'|'plugin'|'context'|'unknown'}
 */
/**
 * 群聊里他自己说的那句：只写一条 `heard`（scene:group），永不抛。
 *
 * day/stage 从 state.json 取：群聊不进轮数、不结账，没有现成的 model 可借；
 * state 是派生品，读它不会造成真相源分叉（读不到就用 0/1，和系统侧写别的
 * 事件时的兜底一致）。
 */
async function rememberOwnerGroupLine(root, sessionId, text, who = null, at = 0) {
  const body = String(text ?? '').trim()
  if (!body) return { written: false, why: 'empty' }
  try {
    const st = await readState(root).catch(() => null)
    return await rememberGroupWord(root, {
      text: body,
      sessionId,
      // 群里这句话是谁说的（1.0.8，认识人 S1）。桥报了就用桥报的，
      // 没报就是「他自己」——能走到这里的本来就只有 group-owner 的分类。
      who: who ?? { id: 'owner', name: '' },
      at,
      day: Number(st?.day ?? 0),
      stage: Number(st?.stage ?? 1),
    })
  } catch {
    return { written: false, why: 'failed' }
  }
}

/**
 * 群聊里**别人**说的那句（认识人 S2-b，2026-11-23，用户 m03903）。永不抛。
 *
 * 先看开关再读 state：关着的时候（绝大多数人）每条群消息只多一次配置读，
 * 不碰磁盘上的事件流——一天几百条群消息，不能因为一个默认关的功能变慢。
 * 不知道是谁说的就整条不记（`declaredSpeaker` 已经按这个口径返回 null）。
 */
async function rememberGroupMemberLine(root, sessionId, text, who) {
  if (!who || (!who.id && !who.name)) return { written: false, why: 'unknown-speaker' }
  try {
    const { config } = await loadConfig(root).catch(() => ({ config: null }))
    if (config?.people?.others?.rememberOthers !== true) return { written: false, why: 'off' }
    const st = await readState(root).catch(() => null)
    return await rememberGroupMemberWord(root, {
      text,
      sessionId,
      who,
      config,
      day: Number(st?.day ?? 0),
      stage: Number(st?.stage ?? 1),
    })
  } catch {
    return { written: false, why: 'failed' }
  }
}

export function classifyMessage(data, opts = {}) {
  const src = data?.source
  if (!src || typeof src !== 'object') return 'context'
  const kind = String(src.kind ?? '')
  if (!kind) return 'context'
  // DSH 共享访客也带客户端时区。明确标了非主人身份的网页输入不算主人，也不认领为桥。
  if (kind === 'user' && src.principal != null && src.principal.kind !== 'owner') return 'context'
  // 2026-11-03（一条鱼多间房）：外渠道可以自己声明这条是群聊。
  // 群聊里的话**不是他来找过她**——群里一天几百句，要是每条都算，
  // 冷落检测就永远不会触发。所以先于 kind 判定，直接归到 'group'。
  // 桥注入时把 scene 写进 source 即可（docs/桥接契约.md §7）；不写就等于私聊。
  if (normalizeScene(src.scene) === 'group') {
    return src.owner === true && src.guest !== true ? 'group-owner' : 'group'
  }
  // 外客不必非得写在群聊里：桥能写 source 时，{ scene:'private', guest:true }
  // 也是群友私聊（2026-11-09，issue #96）。/say 一直认这个字段，这里对齐。
  if (src.guest === true) return 'group'
  // 2026-11-26（issue #180）：桥显式写了 `source.bridge: true`——这是「有人代他
  // 把话递进来」的契约，不是插件自说自话。它同时解决两件事：认领（isBridgeMessage）
  // 与记账（这里）。`retry` 仍排除：宿主在正文为空时拿它当占位，不能算人。
  // 2026-11-26（issue #180）：桥显式声明 bridge:true 的，就是外面转进来的话。
  // 但 `retry` 是宿主自己在空正文时写的机器 kind（和认领侧同一条排除）。
  if (src.bridge === true) return kind === 'retry' ? 'context' : 'human'
  // 宿主拼的上下文 / 定时消息 / 工具回灌 / 她自己说的话：都不是他
  if (MACHINE_KINDS.has(kind) || kind.startsWith('plugin:')) return 'context'
  if (isMachineForm(src.form)) return 'context'
  // 2026-11-14（issue #136）：便条卡片保留 kind:'user'——前端只有它画成用户气泡，
  // 换成别的 kind 会折叠成回合触发条，@ 正文默认看不见。所以另用插件自己的标记
  // 认来源。便条是插件投进去的话术，不是他来找过她：归 'plugin'，不涨轮数、
  // 不写 seen、不进冷落检测。
  if (src.fish === 'note') return 'plugin'
  const rid = String(src.rpcId ?? '')
  // 桥登记过这条 requestId 的来历，就按它说的算（2026-11-09，issue #96）。
  // 这一条必须排在「带 rpcId 就当人」前面：prompt() 送来的群聊和定时提醒
  // 也只有 rpcId 能认，不查登记就全被算成他本人。
  //
  // 2026-11-13（外部反馈：QQ 上说的话没进记忆）：还得排在**插件前缀**前面。
  // 桥给群友的话用 `sys-` 开头做记号（下标在主人在场里那几个非主人场景），
  // 而前缀表里恰好也有 `sys`（0.9.1 加进去挡宿主自己的机器回合）；先扫前缀
  // 的话，桥前一步刚登记的 rpcId 永远轮不到，那条消息连一行日志都没有地消失。
  // 登记是更窄的判据（只有桥自己报上来的 id 才在里面），所以先看它。
  const decl = rid ? declaredFor(rid) : null
  if (decl) {
    if (decl.machine) return 'plugin'
    if (decl.guest) return 'group'
    if (decl.scene === 'group') return decl.owner ? 'group-owner' : 'group'
    // 2026-11-26（外部报告 m06323）：桥报了「这句话是谁说的」，却没报 scene。
    //
    // 现场是「群聊记下来全是{T}说的」：桥把群消息都 prompt 进来，只带了
    // speakerName，没带 scene，于是每条都落到末尾的 'human'，经 hearTurn 记成
    // `heard`——那是「他说过的话」的类型，她会把群里几十个人说的话都当成他说的。
    //
    // 判据不是猜：桥自己写下来的 speaker 就是证据。报了别人、又不是 `owner:true`，
    // 就和声明了 `scene:'group'` 同义（那条路本来也是这么分的）。
    // 桥要是给**他自己**的消息也报 speaker，必须同时报 `owner:true`——这条契约
    // 写进 docs/桥接契约.md §7.1，不报就仍按他本人算，行为和以前一字不差。
    if (decl.owner !== true && (decl.speakerId || decl.speakerName)) return 'group'
    return 'human'
  }
  if (rid && PLUGIN_RPC.test(rid)) return 'plugin'
  if (kind === 'user') {
    // 客户端（桌面/网页侧栏）打的字一定带时区——宿主从浏览器那边取的。
    // 桥走宿主 prompt 时不带时区，但每条都有 rpcId（宿主把 kind 写死成
    // 'user'）；fish 自己的 possess/sessionnote 直接 append，没有 rpcId ——
    // 只有它们继续落到 unknown。
    if (src.clientTimeZone || rid) return 'human'
    // 2026-11-29（外部反馈：QQ 桥自建会话里他的话认不出来）：有些桥不写 rpcId、
    // 也不写时区，直接 followup 一条 kind:'user'。桌面客户端打的字一定带时区，
    // 所以只在用户**显式声明**的桥目录（config.bridge.dirs）里，才把这种
    // 「三样都没有」的 user 当成桥来信；别处仍退回 unknown，不把宿主/别的插件
    // 塞进来的 user 一律算成他。
    if (opts?.inBridgeDir) return 'human'
    // 2026-12-14（用户 m01547；审计第 2 条）：不再因为她住在哪个目录就把
    // 裸 kind:'user' 当成他。目录不是来源声明——别的插件往她的会话里注入
    // prompt 同样是裸 user，按目录认人会让冷落钟被插件清零。桥要走
    // config.bridge.dirs（inBridgeDir）或先登记 rpcId / bridge:true。
    return 'unknown'
  }
  // 两张表都没挡住的 kind = 外渠道（qq / telegram / 别的桥自己起的名字）。
  // 宿主对 kind 只要求「非空且不是 'plugin'」，穷举不了，所以默认当人。
  return 'human'
}

/**
 * 从会话事件的 data 里取正文。
 *
 * 真机形态（2026-10-28 查宿主 session 库确认）：
 *   data = { id, role:'user', content:[{type:'text',text:'…'}], source:{…} }
 * 老宿主 / 别的通道可能只给 data.text，两种都兜住。
 */
export function messageText(data) {
  if (!data || typeof data !== 'object') return ''
  if (typeof data.text === 'string' && data.text.trim()) return data.text
  const c = data.content
  if (typeof c === 'string') return c
  if (Array.isArray(c)) {
    const parts = []
    for (const p of c) {
      if (!p) continue
      if (typeof p === 'string') parts.push(p)
      else if (typeof p.text === 'string' && (!p.type || p.type === 'text')) parts.push(p.text)
    }
    if (parts.length) return parts.join('\n')
  }
  if (typeof data.message?.content === 'string') return data.message.content
  return ''
}

/**
 * 去掉桥塞在正文末尾的「渠道提示」段落（2026-11-08）。
 *
 * dsh-wechat-plugin 每条消息都拼一段 `[渠道：微信] 你在和微信上的用户对话…`
 * 说明，首条消息还会单独再发一条只有提示的。那是给她看的运行提示，不是他
 * 说的话；整段写进 talk-recent / heard，下次换会话搬过去的「上次我们说到这」
 * 就会带着一段微信配置说明。
 *
 * 只认**独立段落**（空行隔开、整段以 `[渠道：…]` / `[Channel: …]` 开头），
 * 正文中间引用这类文字不动；整条只剩提示时返回空，让它当没听见。
 */
export function stripChannelNote(text) {
  const s = String(text ?? '').trim()
  if (!s) return ''
  const paras = s.split(/\n{2,}/)
  while (paras.length && /^\[(?:渠道|channel)\s*[:：]/i.test(paras[paras.length - 1].trim())) {
    paras.pop()
  }
  return paras.join('\n\n').trim()
}

/**
 * 这句话看起来是不是「别人在群里说的、被桥转述进来的一段」。
 *
 * 2026-12-02（外部反馈）：有的桥不声明 `scene`，把整段群消息当正文递进来，开头是
 * 「他在群里跟你说话了（汐）。这个群是 20002。…」，后面才是群友自己那句话。
 * 认称呼那条通道只看正文，于是群友的「喊我汐就好」被当成他在改称呼。
 *
 * 判据只扫开头：他本人在私聊里说「以后别在群里叫我老张，叫我阿辰」是正当改口，
 * 不该因为句子里有「群里」两个字就被挡掉。判错方向是少认一次，他再说一遍就行。
 */
function looksRelayedGroupTalk(text) {
  const head = String(text ?? '').replace(/\s+/g, '').slice(0, 60)
  if (!head) return false
  return /在群里|群里跟你说话|这个群是|（群聊|\(群聊|\[渠道[:：]|\[channel:/i.test(head)
}

/**
 * 他本人在会话里改称呼（2026-11-30，用户 m01825 拍板的 B）。
 *
 * 落一条 `owner-name:`，压过导入带来的名字。
 *
 * 只在「她第一次正式给他起过名」之后才写：起名这件事本身留给她，他只能在她
 * 叫出一个名字之后**改口**。导入带来的名字不算她起的名——那恰恰是这次修的
 * 那个坑（把她的名字写成了他的称呼，`model.namedByHer` 因此是 false）。
 *
 * 2026-12-02（外部反馈）：群里别人自我介绍「我是林汐，喊我汐就好」，被这条
 * 通道当成他在改称呼，写成了 `汐`。根因是这里原来不看场次——桥没声明
 * `scene` 的群消息会落成 human，正文却是「他在群里跟你说话了（…）」那种转述。
 * 现在只有「他本人在私聊/书房说的」才算：场次不是 group / guest，也不像
 * 群消息转述（抬头里带群聊字样）。判错方向是「少认一次」——他再说一遍就行。
 *
 * 2026-12-02 全面排查：从 `registerTurns` 的闭包里搬到这里，好让 `say.js` 也走
 * 同一条路——桥按推荐方式只发 HTTP（`/say`）时，这条路上的 prompt 带着
 * `say-…` 的 rpcId，永远进不了 `onHuman`，改名会一声不响地不生效。
 *
 * @param {string} root
 * @param {unknown} text 他说的那句（群消息的抬头也得传进来，靠它判转述）
 * @param {{ scene?: string, guest?: boolean }} [src]
 * @param {(msg: string) => void} [log]
 */
export async function noteOwnerRename(root, text, src = {}, log = () => {}) {
  const scene = String(src?.scene ?? '')
  if (src?.guest === true) return false
  if (scene && scene !== 'desk' && scene !== 'private') return false
  if (looksRelayedGroupTalk(text)) return false
  const hit = pickOwnerRename(text)
  if (!hit) return false
  const { events } = await readEvents(root).catch(() => ({ events: [] }))
  const model = deriveSelf(events)
  // 2026-12-27（用户 m00265 拍板）：主人手动锁住称呼期间，他再说「叫我 X」也不写事件；
  // 写进去也会被 derive 跳过，不如在这里就停住，日志也不会假称改成功了。
  if (model?.nameFrozen) {
    log(`turns · 称呼已锁定，他要改称呼（${hit.name}）没写事件`)
    return false
  }
  // 闸（2026-12-12，用户 m06982）：正式起过名，或者她在聊天里明确叫过一次（`namedInChat`）。
  // 后者只是证词：她的称呼本身仍然只能由她自己的 growth_commit 改——这条通道只让他改口。
  if (!model?.namedByHer && !model?.namedInChat) {
    // 这条通道要等她第一次正式起名（或在聊天里明确叫过一次）之后才开（用户 m01825 的底线）。
    // 留一行日志，否则「他明明说了、名字没变」会变成没法排查的静默失败。
    log(`turns · 他要改称呼（${hit.name}），可这一局她还没正式起过名、聊天里也没叫过，先不动`)
    return false
  }
  if (model.name === hit.name) {
    // 同名不写事件，但要留一行：否则「他改了口、事件流里什么都没多」看着像丢了。
    log(`turns · 他要的称呼与当前一致（${hit.name}），不写事件`)
    return true
  }
  await appendEvent(
    { type: 'meta', text: `${NAME_SET_PREFIX}${hit.name}` },
    // day/stage 对这条记账行没有语义（derive.js 只读 text 里的名字），
    // 与 seen: / hand: 那几条同一个写法。
    { day: 0, stage: 1, source: 'system' },
    root,
  )
  log(`turns · 他本人在会话里定了称呼：${hit.name}`)
  return true
}

/**
 * 从宿主的 `assistant/message` 事件里取**她这一轮说出口的话**。
 *
 * 真机形态（2026-11-01 查宿主 `dsh-agent-loop/lib/index.js:1098`、`:1156`）：
 *   data = {
 *     turn, step,
 *     message: { id, role:'assistant', content:[{type:'text',text:'…'},{type:'reasoning',…}] },
 *     interrupted, usage, stream,
 *   }
 * 只收 `type === 'text'` 的块——reasoning 是她脑子里的嘀咕，不是她跟他说的话，
 * 搬进「上次我们说到这」等于把她没开口的心事当原话贴过去。
 */
export function assistantText(data, opts = {}) {
  const say = (text) => cleanSay(text, opts?.log)
  if (!data || typeof data !== 'object') return ''
  const blocks = data.message?.content ?? data.content
  if (typeof blocks === 'string') return say(blocks)
  if (!Array.isArray(blocks)) {
    return typeof data.text === 'string' ? say(data.text) : ''
  }
  const parts = []
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue
    if (b.type !== 'text') continue
    if (typeof b.text === 'string') {
      const t = say(b.text)
      if (t) parts.push(t)
    }
  }
  return parts.join('\n').trim()
}

/**
 * 一份正文过四道清洗，顺序不能倒。
 *
 * 先 `stripToolMarkup`（issue #25）：工具标记可能夹在中间，先把它拿掉，
 * 后面的判据才不会把一行 `｜｜DSML｜｜` 当成真话。
 * 再 `stripTranscriptTail`（W49，2026-11-11）：从第一条行首 `user`/`assistant`
 * 标记起切到结尾。**要整份拼好之后再切**，不是逐块切——她那串自续写
 * 可能一整块都在，也可能和真话挤在同一块里。
 * 然后 `stripTwoVoiceTail`（2026-11-21，外部报告）：没有标记的那种，末尾
 * 是「一个人的告别 + 另一个人的应答」。判据很窄，见 transcript.js 那一段。
 * 最后 `stripPromptEcho`（2026-11-21 晚，另一份外部报告）：她接着往下写
 * 「下一轮的时间头」，再把上下文里整份提示词默写出来。只切行首那行结构。
 *
 * @param {string} text
 * @param {(msg: string) => void} [log] 有就说明哪一步切掉了几字
 */
function cleanSay(text, log) {
  // 工具名那一层的标记（`</her_note>`、`<her_recall …>`）归 `lib/scrub.js` 管，
  // `stripToolMarkup` 只认壳标签（invoke/calls/parameter）与 DSML。正文里漏出
  // `</her_note>` 时，流式那条路已经清过（`washBlock`），可 compact / say /
  // 兜底这几条路是直接吃 `assistant/message` 原文的，不接这一道就会带着壳落账。
  // 只在真认出脏东西时才走（`hasLeakedToolSyntax` 很窄），正常正文一个字不动。
  // 2026-12-03 复查（issue #193 上下游）。
  // 上下文层的压缩确认先切（2026-12-04，issue #205）：她这一步一次工具都没调——
  // 折叠是上下文层自己做的，那个"已完成"的确认随后被当成上下文递过来，模型连时间戳
  // 一起当正文抄了。认法写死在那句话的形状上（`📦 [ACP]` 起、第一个 `folded at` 行止），
  // 正常正文不会以它开头。
  const noted = stripSystemNote(text)
  if (noted !== text && typeof log === 'function') {
    log(`turns · 正文开头带着上下文层的压缩确认，切掉了 ${text.length - noted.length} 字`)
  }
  const scrubbed = hasLeakedToolSyntax(noted) ? stripLeakedToolSyntax(noted) : noted
  if (scrubbed !== noted && typeof log === 'function') {
    log(`turns · 正文里漏出的工具标记已清掉 ${noted.length - scrubbed.length} 字`)
  }
  const marked = stripToolMarkup(scrubbed)
  const clean = stripTranscriptTail(marked)
  if (clean !== marked && typeof log === 'function') {
    log(`turns · 正文末尾续写了对话记录，记她的话时从那儿切掉了 ${marked.length - clean.length} 字`)
  }
  const pair = stripTwoVoiceTail(clean)
  if (pair !== clean && typeof log === 'function') {
    log(`turns · 正文末尾像两个人的告别对白，记她的话时切掉了 ${clean.length - pair.length} 字`)
  }
  const out = stripPromptEcho(pair)
  if (out !== pair && typeof log === 'function') {
    log(`turns · 正文里带回了宿主的时间头，记她的话时从那儿切掉了 ${pair.length - out.length} 字`)
  }
  // 软信号：她抄回自己设定里的几个小节标题。只留痕、不切——身份文档里本来
  // 就有这些标题，她引用自己时也会中。
  if (out === pair && typeof log === 'function' && promptEchoHint(pair) >= 2) {
    log(`turns · 正文里出现了 ${promptEchoHint(pair)} 个身份小节标题，留意`)
  }
  return out
}

/**
 * 模型侧工具调用标记的清洗在 `lib/markup.js`（issue #25）。
 *
 * 这里没有内联实现，是因为读同一份 assistant 正文的地方不止一处：
 * 本文件把它写进 `utterance`，回忆与交接页也按同一套清洗取原话。
 * 清洗只做一次、收在一个纯函数里，两边都从那儿取，才不会一边干净一边脏。
 */
function cut(s) {
  const t = String(s ?? '').trim()
  return clipText(t, TURN_TEXT_MAX)
}

export function cueInput(data) {
  return cut(stripChannelNote(messageText(data)))
}

/**
 * 一轮要说的话怎么落成事件（issue #98）。
 *
 * 装得进一条就一条：整段原样留着。装不下才切——先按空行切段，再把小段拼到
 * 接近 TURN_TEXT_MAX，单段本身超长的按长度硬切。切只发生在「一条事件放不下」
 * 的时候，不再把一次回答的每个段落都变成一条事件。
 */
function chunkText(s) {
  const t = cleanText(String(s ?? '').trim())
  if (!t) return []
  if (t.length <= TURN_TEXT_MAX) return [t]
  const out = []
  let buf = ''
  const flush = () => {
    if (buf) out.push(buf)
    buf = ''
  }
  for (const part of t.split('\n\n').map((x) => x.trim()).filter(Boolean)) {
    if (part.length > TURN_TEXT_MAX) {
      flush()
      let rest = part
      while (rest.length > TURN_TEXT_MAX) {
        let end = TURN_TEXT_MAX
        const code = rest.charCodeAt(end - 1)
        if (code >= 0xD800 && code <= 0xDBFF) end -= 1
        out.push(rest.slice(0, end))
        rest = rest.slice(end)
      }
      if (rest) out.push(rest)
      continue
    }
    if (buf && buf.length + 2 + part.length > TURN_TEXT_MAX) flush()
    buf = buf ? `${buf}\n\n${part}` : part
  }
  flush()
  return out
}

/** 已经挂过观察者的宿主上下文（同一进程只挂一次，见 registerTurns） */
const TURNS_BOUND = new WeakSet()

/**
 * 注册"侧栏轮数"观察者。
 *
 * @param {object} ctx 宿主 ctx（需要有 on 事件总线）
 * @param {object} deps { root, log }
 * @returns {() => void} 注销函数（停用插件时调用）
 */
export function registerTurns(ctx, deps = {}) {
  const root = deps.root ?? rootDir()
  const log = deps.log ?? (() => {})
  if (typeof ctx?.on !== 'function') return () => {}

  // 2026-11-26（issue #180）：把 bridge.json 里「这条会话是桥的」灌回内存。
  // 认领只发生一次，之后重启就从这里恢复——不然每重启一次，桥的话又变回
  // 「不是他来过」，冷落钟只涨不清。
  try {
    const n = seedBridgeSessions(bridgeSessions(root))
    if (n) log(`turns · 从 bridge.json 认回 ${n} 条桥的会话`, 'debug')
  } catch { /* 读不到就当没有：认领与记账本身不受影响 */ }

  /**
   * 2026-11-06（外部日志：被占用的实例照样往共享事件流里写 `seen:`）。
   *
   * 观测者以前是**无条件**写盘的：它看到「他来过」就 appendEvent，从不过问这个
   * 家是不是自己的。于是同一个数据目录被两个实例开着时，只读那一侧也在写——
   * 日志里那三条同一毫秒的 `seen:` 就是两个写者各写一遍。
   *
   * 这里和工具侧用同一道闸（tenant.js 的 guardWrite）：房主身份 ok===false 时
   * 一句都不写。必须在每次写之前现查，不能在注册时查一次就完。
   * deps.tenant 可以是对象（原地改写成 ok:false 的那种），也可以是返回当前对象的函数：
   * index.js 丢占用权时是把 tenancy.tenant 整个换掉，所以它传的是函数。
   */
  const tenantNow = typeof deps.tenant === 'function' ? deps.tenant : () => deps.tenant ?? null
  const writable = () => {
    let tenant = null
    try { tenant = tenantNow() } catch { tenant = null }
    return !(tenant && tenant.ok === false)
  }

  /**
   * 同一份宿主上下文只挂一次。
   *
   * 2026-11-06：插件被同一个进程加载两遍时（两个入口 / bundles 里重复），
   * 两个观察者各有各的节流记忆，同一条人话会写出两条同一毫秒的 `seen:`——
   * 记账行一重复，事件流就再也不能当证据用。第二次注册直接交白卷。
   */
  if (TURNS_BOUND.has(ctx)) return () => {}
  TURNS_BOUND.add(ctx)

  /**
   * 正在等 turn/end 的各会话轮次：sessionId -> { sessionId, msgs:[], sinceId, at }。
   *
   * 不能只留一个槽：家里和桥/外客会话同时有人开口时，后到的会把前一轮覆盖掉，
   * 前一条 turn/end 就永远到不了 settle（审计 G04-01）。
   */
  const pendingBySession = new Map()
  const pendingOf = (sessionId) => pendingBySession.get(sessionId) ?? null
  /**
   * 她家里刚结完账的那一轮人话：{ sessionId, me }。只给「继续」用（见 onHuman）。
   *
   * 宿主 0.2.2-rc.2：一轮因为限流、断流失败（turn/end 的 reason 是 error），
   * 他可以点「继续」——宿主发来一条 kind 'retry'、正文为空的 user/message，
   * 她在**新的一轮**里把话答完。失败的那一轮这边已经结过账了（turns +1、
   * talk-recent 记了一轮、her 是空的），所以「继续」那一轮只补她说的话。
   *
   * 只认「这条会话里上一个 turn/end 就是我们结的那一轮人话」：中间隔了别的轮
   * （叫醒、桥送来的群聊）就清掉，免得把她的话安到不相干的那一轮下面。
   * 只在内存里：重启之后点「继续」，这边认不出来，照旧不记。
   */
  let lastSettled = null
  // 宿主连续派发事件，不会等待监听器里的读盘；三类轮次事件按到达顺序处理。
  let eventQueue = Promise.resolve()
  const enqueue = (fn) => {
    eventQueue = eventQueue.then(() => stopped ? undefined : fn())
      .catch((err) => log('turns · 事件处理失败', err?.message ?? err))
    return eventQueue
  }
  /** 注销之后不再结账（在途的那一轮可能还没等到 turn/end） */
  let stopped = false
  /** 结账中的保护；正常入口由 eventQueue 串行调用。 */
  let busy = false
  /**
   * 最近一次替「他来过」写的 seen 时间戳（毫秒）。
   * 只给外渠道那条路用：别的会话里他每说一句都写一条，事件流会被记账行淹掉。
   */
  let lastSeenAt = 0
  /** 问过宿主、已经醒了的那间新房。 */
  let awakeRoom = ''
  /** 「他回到换下来那条会话」这行日志上次是什么时候写的（毫秒）；多久一行见 SEEN_LOG_MS。 */
  let oldRoomLogAt = 0
  /**
   * 「外面有人来过」这条日志多久最多一行。
   *
   * 2026-11-20（用户 m02056）：原来是 60 秒。真机上它一个人占了 604/625 行——
   * 桥每条消息都算一次「认识的会话之外的动静」，一分钟一条，一整天就是几百条
   * 「只记他来过」。这条日志的价值在于**知道有人来过**，十分钟一条足够；
   * 和下面「认不出来源」那条的 10 分钟口径也就此对齐（以前一个 60 秒一个 10 分钟，
   * 同一个场景两条日志密度不同，读起来像是两件事）。
   */
  const SEEN_LOG_MS = 10 * 60_000
  /**
   * 「认不出来源」这条日志上次打的时刻，按 kind 分开记。
   * 2026-11-04（用户 m02556）：同一个 kind 十分钟最多一行，见下面总线段。
   */
  const unknownLoggedAt = new Map()

  /**
   * 「这个 kind 不认识、先按他来过算」这条日志上次打的时刻，按 kind 分开记。
   * 和 unknown 那条同一个尺度（十分钟一行），见 noteForeignKind。
   */
  const foreignLoggedAt = new Map()

  /**
   * 兜底当人的那些 kind，日志里留一行（2026-11-20，万卷/识海适配）。
   *
   * classifyMessage 末尾把两张表都没挡住的 kind 当人，这个方向是对的（issue #18）：
   * 外渠道的 kind 是开放集合，穷举不了；宁可多算一次「他来过」，也不能把人话
   * 静默丢掉。但它只是「宁滥勿缺」，不是「这条一定是人」的证明。
   *
   * 第三方插件在提示词里注入的话如果用了自定义 kind（万卷 80% 水位提醒的
   * `wanjuan-nudge` 就是），会一路走进兜底：写 seen、涨轮数、清冷落钟。人看着
   * 面板会觉得「我一句话没说，她怎么知道我来了」，而日志里一个字都没有。
   *
   * 判据一个字都不改（改宽了就是 #18 复发），只留一行日志：谁来回溯这条为什么
   * 算他来过，日志里查得到名字。带 `plugin:` 前缀的、桥登记过的 rpcId、宿主
   * 客户端自己点的（继续/答问题卡），都是认识的来源，不在这儿报。
   */
  function noteForeignKind(src) {
    const kind = String(src?.kind ?? '')
    if (!kind || kind === 'user') return
    if (HOST_CLIENT_KINDS.has(kind)) return
    if (kind.startsWith('plugin:')) return
    const rid = String(src?.rpcId ?? '')
    if (rid && declaredFor(rid)) return
    // 桥的 kind 都是一个小写单词（qq / telegram / wechat…），走的正是 §7 写明的那条路，
    // 不认识也正常。插件注入的 kind 一般带分隔符（`wanjuan-nudge`、`xxx:notice`），
    // 这才是会静悄悄多算一轮的那类。只报后者，不然一个热闹的群十分钟就带一行噪音。
    if (!/[-_.]/.test(kind) && kind === kind.toLowerCase()) return
    const now = Date.now()
    if (now - (foreignLoggedAt.get(kind) ?? 0) <= 10 * 60_000) return
    foreignLoggedAt.set(kind, now)
    log(`turns · 这个来源不认得（kind=${kind}），先按「他来过」记了；若不是人打的，这一轮会多算一次`)
  }

  /**
   * 「这一轮的正文里只剩工具标记」这条日志上次打的时刻。
   * 2026-11-04（issue #25）：偶发（约 500 轮 2 次），但以后要是变多，
   * 日志里要看得出来——否则又变成「事件流里少了一句，日志里一个字都没有」。
   */
  let markupDroppedAt = 0
  /**
   * 记一条「他来过」——冷落检测（absence.js）读的就是这个。
   *
   * 2026-11-03（issue #18）从 settle() 挪到这里：原来只有「这一轮聊完并且结账成功」
   * 才写，而结账依赖 pending，pending 又依赖 classifyMessage 认得出人。外渠道判成
   * context 时一个字节都不写，于是冷落检测完全瞎掉。
   *
   * 现在口径是「他开口那一刻」：他确实说话了，这件事不以她回不回、也不以
   * 结没结账为前提（与 say.js 一致）。source 必须是 'system'——tool 侧写不了
   * 非 HER_TYPES 的类型，写成 tool 会被 schema 悄悄拒掉。
   */
  async function markSeen(atMs) {
    // 2026-11-06：写盘之前先过所有权闸门（被占用的实例一条都不许写）。
    if (!writable()) return
    // 2026-12-14（用户 m01547；审计第 2 条）：seen 的语义是「他开口那一刻」，
    // 不是「插件腾出手写盘那一刻」。宿主 event.time 传进来时用它；ts 仍是写盘时间。
    const occurred = Number.isFinite(Number(atMs)) && Number(atMs) > 0 ? Number(atMs) : Date.now()
    const recordedAt = Date.now()
    lastSeenAt = recordedAt
    await appendEvent(
      {
        type: 'meta',
        text: `seen:${new Date(occurred).toISOString()}`,
        occurredAt: new Date(occurred).toISOString(),
        recordedAt: new Date(recordedAt).toISOString(),
      },
      // day/stage 对 seen 没有语义（derive.js 只读 text 里的时刻），
      // 与 hand: / rotate: 那两条记账行同一个写法。
      { day: 0, stage: 1, source: 'system' },
      root,
    ).catch((err) => log('turns · 他来过这件事没记上', err?.message ?? err))
  }

  function noticeHuman(sessionId, data) {
    if (!writable()) return
    // 兼容早于上下文组装送达的来信。已预备首步时，落盘不再重算 cue。
    rememberHuman(sessionId, cueInput(data))
    // 2026-11-06（用户报「叫醒之后她就不说话了」）：他一开口，上一次叫醒留下的
    // 「处境」当场作废。
    //
    // 处境原本只该出现在**她自己醒的那一轮**里，靠 turn/end 撤。但 turn/end 不是
    // 一定能认到（监听按会话挂、重启会丢、两个渠道挨得近时也会错号），那一段
    // 「这一轮是你自己的，不用回应任何人；不想说就什么都别写」就留在 system prompt
    // 里，接下来他说的每一句都带着它——她就只思考、不开口，而且连续多轮都这样。
    // 人真的说话了，这段就不该还在；清得比 turn/end 早一步也不会出错。
    try {
      // 2026-11-14（外部报告：整轮只有思考、一个字没写，日志里也查不到）：
      // 处境还挂着，就说明这一轮本来会读到「不用回应任何人」——撤掉是对的，
      // 但要留一行。下次再收到同类报告，日志里能直接看出是不是这个老毛病串进来了。
      if (getWakeSection(sessionId).trim()) {
        log('turns · 他一开口，上一轮叫醒留下的处境被撤掉（这一轮本来会读到「不用回应」）')
      }
      clearWakeSectionFor(sessionId)
    } catch { /* ignore */ }
  }

  /** 收到真人消息：只认"她住的那个会话"，并把这一轮开始前的事件 id 记下来 */
  async function onHuman(sessionId, data, info = null) {
    if (!writable()) return
    const at = Number.isFinite(Number(info?.at)) && Number(info?.at) > 0 ? Number(info.at) : Date.now()
    const earlyText = cut(stripChannelNote(messageText(data)))
    const home = await homeStatus(root)
    if (!home.sessionId) return
    // 2026-11-29（外部反馈：QQ 桥自建会话里聊天数不再涨）：被认领的桥会话
    // （`isBridgeSessionId`）算她的一间房——轮次照结、她的话照写；只是不拿它
    // 去换房（见 settle 末尾的 rotation guard），否则桥还往旧会话发。
    const bridgeRoom = home.sessionId !== sessionId && isBridgeSessionId(sessionId)
    if (home.sessionId !== sessionId && !bridgeRoom) {
      // 2026-10-31（issue #14 第二报）：轮换之后人还在换下来那条里说话。
      //
      // 原来这里无条件 return，于是换会话那一刻起，他说的每一句都被静默丢掉：
      // 不涨轮、不记原话、也不再轮换，面板永远停在 0 / N，而日志里**一个字都没有**
      // （真机表现就是「只有那一行『换了个新会话』，之后什么都没有」）。
      //
      // 成因不复杂：插件用 API 建的会话永远是空白会话，宿主侧栏不显示它；
      // 人看不见新的，自然还在旧的里说话。0.8.4 起轮换会先叫醒新会话
      // （home.js 的 rotateTalkSession 第 4 步），但**换会话那一刻已经在说话的人**
      // 不会因为新会话出现了就自动搬过去，所以这里必须认回来。
      //
      // 判据宁窄勿宽：只认「home.json 记着的那一对」——刚被换下来的那条
      // （rotatedFrom）与这次轮换**建出来**的那条（rotatedTo）。不认任意会话：
      // 认宽了等于谁在别处跟她说一句都能把她的家搬走。
      //
      // 2026-11-13（外部反馈：轮换后「家」停在旧会话，自动醒落回旧对话）：
      // 换房那一刻他还在旧窗口里说话，下面那支会把家认回旧会话；之后他搬进
      // 新会话聊了一整夜，却没有依据把家跟过去——新会话在插件眼里只是
      // 「认识的会话之外的动静」，自动醒照着 home.json 叫回旧对话（383K tok 那条）。
      // 现在轮换对称记下 rotatedTo：他在那条里说话，家就跟过去。
      // 这条判据比 rotatedFrom 更窄——这个 id 只可能是轮换自己建的。
      const isRotatedTo = Boolean(home.rotatedTo) && home.rotatedTo === sessionId
      const isRotatedFrom = Boolean(home.rotatedFrom) && home.rotatedFrom === sessionId
      // 屋子不搬，话照记（2026-12-30，长跑里查到的）。
      //
      // 换房过了认回的时间窗，他又翻回「…之前」那条接着聊：她带着同一份身份照样回答，
      // 可这里以前只记一笔「他来过」就 return，那一段两边说的话一句都没进账——
      // 不进原文档案、不进事件流、换房交接页也看不见，界面上没有任何提示。
      // 更早换下来的那些（换过两次以上）连「他来过」都不记。
      //
      // 现在和桥自建的会话同一个口径：轮照结、话照记，`turns` 照涨；
      // `roomTurns` 不涨、也不拿它去换房（见 settle），屋子还是现在那间。
      // 日志十分钟最多一行；「他来过」由下面这一轮的开头照常写。
      const noteOldRoom = () => {
        if (Date.now() - oldRoomLogAt <= SEEN_LOG_MS) return
        oldRoomLogAt = Date.now()
        log(`turns · 他回到换下来那条会话里说话，屋子已经搬走了，不搬回去，这边说的照记（${sessionId}）`)
      }
      if (isRotatedTo) {
        // 不限时：这条会话是轮换替他开的新房间，他在里头说话，家在哪儿都是错的。
        // 代价上限是「家搬进了一间本来就该住人的房」；这一对只在下次轮换时被换掉。
        const ok = await adoptTalkSession(root, sessionId)
        log(
          ok
            ? `turns · 他搬进轮换新开的那条会话里说话，屋子跟过去（${sessionId}）`
            : `turns · 他搬进轮换新开的那条会话里说话，但屋子没跟过去（${sessionId}）`,
        )
        if (!ok) return
      } else if (!isRotatedFrom && await isPastRoom(root, sessionId)) {
        noteOldRoom()
      } else if (!isRotatedFrom) {
        // 2026-11-03（issue #18）：这不再是「什么都不做」。
        //
        // 外渠道（QQ 桥 / 别的桥）按我们的桥接约定**自己建 DSH 会话**（docs/桥接契约.md §7），
        // 消息根本不落进 her 会话里。原来在这里直接 return，那些话连「他来过」
        // 都不算——面板到点落一条「他有 N 天没出现」，而人其实天天在 QQ 上聊。
        //
        // 所以：屋子不搬、轮数不涨、talkmem 不动（那些都是她的家事），
        // 只把「他来过」记下来。同一分钟里连说几句只写一条，别把事件流灌成记账。
        //
        // 2026-11-04（用户 m02566 报的刷屏）：日志原来写在这个 if **外面**，
        // 于是节流只拦住了「写事件」，没拦住打日志——他连着发三句就是三行一样的
        // 「认识的会话之外的动静」。日志重复到看不出哪条是真的，等于这条日志白写。
        // 现在挪进 if 里：每 60 秒最多一行，且只在真的落了 seen 的那一次打。
        //
        // 2026-11-11（用户报「好几天没回她，为什么不算冷落」）：原来这里
        // **任何**别的会话都算他来过——他在本机跟别的 agent 说一句话，她那边的
        // 冷落钟就清零，`absenceAfterDays: 2` 永远到不了。现在分两种：
        //   · 客户端亲手打的字（kind:'user' 且带 clientTimeZone）只认她自己的房间：
        //     她的家、桥按 room:'channel' 开的私聊房（channels.json 里登记过的）。
        //     本机其他 DSH 会话不再算「他来找过她」。
        //   · 桥注入的消息（kind 不是 user，或没有 clientTimeZone）照旧算——
        //     QQ 私聊那条路不能断（issue #18），群聊与群友私聊在 classifyMessage
        //     那一步就已经挡掉了，走不到这里。
        //
        // 「客户端亲手发的」还有两种 kind 不是 'user'（HOST_CLIENT_KINDS）：失败后
        // 点「继续」的 retry、问题卡的回答。原来它们被当成桥注入的，他在别的会话里
        // 点一下「继续」或答一张卡，就在这里写了 seen（这一段在取正文之前，
        // retry 的正文是空的也照写）。现在和桌面打字同一个口径。
        const src = data?.source ?? {}
        const srcKind = String(src.kind ?? '')
        const fromDeskClient = (srcKind === 'user' && Boolean(src.clientTimeZone))
          || HOST_CLIENT_KINDS.has(srcKind)
        if (fromDeskClient) {
          const herRoom = await isChannelSession(root, sessionId).catch(() => false)
          if (!herRoom) return
        } else if (srcKind === 'user') {
          // 2026-11-13（用户 m01538 报的：两天没主动找她，冷落钟还是被清了）：
          // 宿主里别的插件也会往**自己的**会话里塞 kind:'user' 的消息——dsh-auto-memory
          // 的「记忆中枢」会话初始化、定时任务、子代理 prompt 全是这个形状：带 rpcId、
          // 没有 clientTimeZone。老判法把它们当成他本人，一写 seen 冷落钟就归零；
          // 真机上就是 11-13 00:00:40 那条「记忆中枢 · 初始化」把 48 小时的等待清掉了。
          //
          // 桥走 prompt() 时同样是 kind:'user'，但桥必须在发之前登记 rpcId
          // （docs/桥接契约.md §7.2 第 6 条）；认不出来的那些退回老判法会把插件当成他。
          // 所以这里只放两种过去：桌面客户端亲手打的（上面那支），和桥登记过的。
          const rid = String(src.rpcId ?? '')
          if (!rid || !declaredFor(rid)) {
            const now = Date.now()
            if (now - (unknownLoggedAt.get('injected') ?? 0) > 60 * 60_000) {
              unknownLoggedAt.set('injected', now)
              log(`turns · 有插件往别的会话里塞了 prompt，不是他（${sessionId}）`)
            }
            return
          }
        }
        noteUnclaimed(root, { sessionId, cwd: info?.cwd ?? '', kind: srcKind })
        if (Date.now() - lastSeenAt > SEEN_LOG_MS) {
          await markSeen(at)
          log(`turns · 认识的会话之外的动静，只记他来过（${sessionId}）`)
        }
        return
      } else {
        // 认回也要看时候（2026-11-10，用户反馈「换会话又落回旧的老会话」）：
        // `rotatedFrom` 会一直留到下一次轮换，不设窗口的话，他几天后翻回那条
        // 「…之前」随口说一句，屋子就搬回去，`turns` 还是新会话的 0——
        // 那条已经满 40 轮的会话等于又重新拿到一整段预算。
        const rotatedAt = Date.parse(String(home.rotatedAt ?? ''))
        const justMoved = Number.isFinite(rotatedAt) && Date.now() - rotatedAt < ADOPT_WINDOW_MS
        // 看这间自己的轮数，不看说话总数：总数里有 QQ 那边的，来一句就不是 0 了，
        // 新房明明没醒也当成醒了。醒过的不会再变回空白，记住了就不再问宿主。
        let asleep = Number(home.roomTurns ?? 0) === 0 && awakeRoom !== home.sessionId
        if (asleep && await roomAwake(ctx, home.sessionId)) {
          awakeRoom = home.sessionId
          asleep = false
        }
        const stillThere = asleep || (justMoved && !home.rotatedAgain)
        if (!stillThere) {
          noteOldRoom()
        } else {
          const ok = await adoptTalkSession(root, sessionId, { fresh: asleep })
          log(
            ok
              ? `turns · 他还在换下来那条会话里说话，屋子认回它（${sessionId}）`
              : `turns · 他还在换下来那条会话里说话，但认不回来（${sessionId}）`,
          )
          if (!ok) return
        }
      }
    }
    const text = earlyText
    // 2026-11-30：他本人在会话里定了称呼的话，先记下来（只在她起过名之后才生效）。
    // 2026-12-02：带上这一条的 source——群聊里的「喊我 X」不算他改称呼。
    if (text) await noteOwnerRename(root, text, data?.source ?? {}, log).catch(() => false)
    // 2026-11-15（用户 m01722）：交接页只在「换房间之后他开口的第一轮」出现。
    // 叫醒那一轮不摆——否则新房间还没见到他，她先自己念了一遍「上次停在这」。
    if (text) await armHandoffFor(root, sessionId).catch(() => false)
    if (!text) {
      // 「继续」（kind 'retry'，正文是空的）：接着刚结账的那一轮，只收她这次说的话。
      // 不写 seen——他那一句开头时已经写过，一轮一条；也不建新的一轮。
      if (String(data?.source?.kind ?? '') !== 'retry') return
      if (!lastSettled || lastSettled.sessionId !== sessionId) return
      if (pendingOf(sessionId)) return
      let sinceReadFailed = false
      const { events } = await readEvents(root).catch(() => { sinceReadFailed = true; return { events: [] } })
      pendingBySession.set(sessionId, {
        sessionId,
        msgs: [],
        continuation: true,
        me: lastSettled.me,
        sinceId: events.length ? (events[events.length - 1].id ?? null) : null,
        sinceReadFailed,
        says: [],
        sayIds: new Set(),
        // 这一轮宿主一共报了几条 assistant/message、最后一条有多少输出 token。
        // 2026-11-14（外部报告）：整轮只有 reasoning、没有 text 块时，结账要能
        // 分清「模型没写正文」和「这一轮根本没有回复」，所以在这儿留个计数。
        steps: 0,
        out: 0,
        // 这一轮是不是他开的口（交接页只在人开口的第一轮生效，2026-11-15）
        human: false,
        at,
      })
      return
    }
    // 他递来一条视频（2026-10-28）：记一条事实 `hand:<日期> <bvid>`。
    // **不等于她看过**——评论闸门不认这一行，认的是 look:/watched:。
    // 只记 BV 号；短链在这一层不解析（要发网络请求，不该卡在她说话的路径上）。
    const want = parseWatchIntent(text)
    if (want.hasVideo && want.bvid && want.intent !== 'none') {
      appendEvent(
        { type: 'meta', text: `hand:${dateKey()} ${want.bvid}` },
        { day: 0, stage: 1, source: 'system' },
        root,
      ).catch(() => {})
    }
    const continuing = pendingOf(sessionId)
    if (continuing?.continuation) {
      // 「继续」那一轮里他又开口了：这就是新的一轮人话，照常开头、照常结账。
      // 她已经说出口的留在 says 里，一起算这一轮的。
      await markSeen(at)
      continuing.continuation = false
    }
    let p = pendingOf(sessionId)
    if (!p) {
      let sinceReadFailed = false
      const { events } = await readEvents(root).catch(() => { sinceReadFailed = true; return { events: [] } })
      // 这一轮的第一句人话 = 「他开头那一刻」。一轮只写一条 seen
      // （单条论：turns.test.mjs 与 p3.test.mjs 都钉着「一轮一条」）。
      await markSeen(at)
      p = {
        sessionId,
        msgs: [],
        // 这一轮开始前最后一条事件：用来在 turn/end 时捞她调 growth_commit 写下的那些
        sinceId: events.length ? (events[events.length - 1].id ?? null) : null,
        sinceReadFailed,
        // 她这一轮在侧栏里**说出口的原话**，从宿主的 assistant/message 收（见 assistantText）。
        // 2026-11-01：原来只从 events.jsonl 里 HER_TYPES 那六种取，而那只在她调
        // growth_commit 时才写 —— 她在侧栏正常聊天写的话根本不进事件流，
        // 于是 talk-recent.json 的 her 永远是空字符串，换会话时搬过去的
        // 「上次我们说到这」只有他那一半。这条通道一接，那半句才补上。
        says: [],
        // 同一条 assistant/message 可能分几步重放（interrupted / 续写会改同一个 message id）。
        // 按 message.id 去重，别把她说的一句话记成三句。
        sayIds: new Set(),
        // 同上：结账时判断「只有思考没有正文」用
        steps: 0,
        out: 0,
        // 他开的口：这一轮结完就把交接页撤掉（用户 m01722「不能一直出现」）
        human: true,
        at,
      }
      pendingBySession.set(sessionId, p)
    }
    if (p.msgs.length < TURN_MSGS_MAX) p.msgs.push(text)
    else {
      const last = p.msgs[p.msgs.length - 1] ?? ''
      p.msgs[p.msgs.length - 1] = clipText(last ? `${last}\n${text}` : text, TURN_TEXT_MAX)
    }
  }

  /** turn/end：结账 */
  /**
   * 检验卡的回话：够格就替她记一条 `test`（判据见文件里 testAnswerCredit）。
   *
   * 只认最近一张还没被结算的 `testask:`；48 小时以前的当作过期——
   * 隔了两天才回，说不清那句话是对着哪件事说的，宁可不记。
   * 记不下就写一行日志：用户要观察一两周，看有多少次「她答得挺好但没记上」，
   * 那是判据要不要放宽的唯一依据。
   */
  async function creditTestAnswer({ events = [], her = '', day, stage } = {}) {
    const marked = events.filter((e) => e?.type === 'meta' && String(e?.text ?? '').startsWith('testask:'))
    const last = marked[marked.length - 1]
    if (!last) return
    const askedAt = Date.parse(last.ts ?? '') || 0
    if (!askedAt || Date.now() - askedAt > TEST_ANSWER_TTL_MS) return
    const id = String(last.text).slice('testask:'.length).trim()
    if (!id) return
    const credited = events.some(
      (e) =>
        e?.type === 'test' &&
        Array.isArray(e.refs) &&
        e.refs.includes(id) &&
        (Date.parse(e.ts ?? '') || 0) >= askedAt,
    )
    if (credited) return
    const r = testAnswerCredit(her, id)
    if (!r.ok) {
      // 这句是给「放宽判据」留的证据，不是故障：正常情况下一周就是该有几次。
      log(`turns · 检验没记（${r.why}），那条是 ${id}`)
      return
    }
    await appendEvent(
      {
        type: 'test',
        text: `检验：${r.verdict === 'changed' ? '她拿这一轮的材料把这条改了' : '她拿这一轮的材料对过，还站得住'}`,
        refs: [id],
      },
      { day, stage, source: 'system' },
      root,
    )
    log(`turns · 检验记了一次（${id}，${r.verdict}）`)
  }

  async function settle(p) {
    if (stopped || !writable()) {
      // 没落档也要留痕：否则「这段原文为什么查不到」永远只能靠猜。
      // 只记时间/会话/原因，不伪造空帧（空帧会被检索当成真的发生过）。
      noteArchiveSkip(root, { sessionId: p.sessionId, ts: Number(p.at) || Date.now(), reason: stopped ? 'stopped' : 'sealed' }).catch(() => {})
      return
    }
    if (busy) {
      log('turns · 上一轮还没结完，这次不记')
      noteArchiveSkip(root, { sessionId: p.sessionId, ts: Number(p.at) || Date.now(), reason: 'busy' }).catch(() => {})
      return
    }
    busy = true
    // 2026-12-14（用户 m01547；审计第 1 条）：结账的旁路写入失败不再无声。
    const warn = (what, err) =>
      log(`turns · ${what}没记上`, String(err?.message ?? err ?? '').slice(0, 160))
    try {
      let afterEventsReadFailed = false
      const after = await readEvents(root).catch((err) => {
        afterEventsReadFailed = true
        warn('读到事件流', err)
        return { events: [] }
      })
      if (afterEventsReadFailed) log('turns · 结账时读不到事件流，本轮按空事件继续（她的原话可能没结全）')
      // sinceId 为空 = 这一轮开始前一条事件都没有 ⇒ 全算她这轮说的。
      // （不能直接把这个空值交给 newHerEventsSince：它把 null 当"全部已读"，会返回空。）
      if (p.sinceReadFailed) log('turns · 这一轮开始时事件流读不到，不按全量历史认领她这轮的话')
      const picked = p.sinceReadFailed
        ? []
        : p.sinceId
          ? newHerEventsSince(after.events, p.sinceId)
          : after.events.filter((e) => HER_TYPES.includes(e.type))
      // 两条来源合起来才是「她这一轮说了什么」：
      //   ① events.jsonl 里 HER_TYPES —— 只有她主动调 growth_commit 才有，是「她认下来的话」；
      //   ② 这一轮 assistant/message 的 text 块 —— 她在侧栏里**实际说出口的**那些。
      // 少了 ②，talk-recent.json 的 her 永远是空串，换会话时她听不到自己上一段说过什么。
      // 2026-11-11（issue #110 同源）：工具调用那一轮被宿主拆成两步，step 1 的正文
      // 可能是空的（len=0，只有工具调用）；step 2 的模型不知道「这一步已经说过话」，
      // 会把上下文里最近一段她自己的话当草稿重抄一遍（真机：上一轮整段 + 新内容）。
      // 她不觉得自己在重复，所以只能在落盘前裁：与上一轮 her 或本 turn 已保留段
      // 开头连续重合 ≥24 字就只留新增部分。见 lib/echo.js。
      const recent = await recentExchanges(root, 1, 'desk').catch((err) => { warn('上一轮对话', err); return [] })
      const previous = recent.map((r) => r.her).filter(Boolean)
      const kept = []
      for (const s of Array.isArray(p.says) ? p.says : []) {
        const t = stripEchoedStep(s, [...previous, ...kept])
        if (t) kept.push(t)
      }
      const spoken = kept.join('\n\n').trim()
      // 2026-11-14（外部报告「她一句没说，日志里一个字都没有」）：宿主把这一轮
      // 正常结束了，可模型一个 text 块都没出，只留下一段 reasoning。插件对 assistant
      // 输出只读，补不出那句话，也**不补**——硬叫一次只会凑一句本不该说的话，
      // 还会把轮次计数和试吃的口味弄歪。能做的只有留一行：用户看到的是「她没反应」，
      // 拿报告来问的人翻日志要能看出「模型没写正文」，而不是分不清是模型、宿主
      // 还是插件把话丢了。轮次照结、原话照记，行为一点没动。
      // 失败轮（TURN_END_FAILED）没有 assistant/message，steps 为 0，不会打这行。
      if (Number(p.steps ?? 0) > 0 && !(Array.isArray(p.says) && p.says.length)) {
        log(
          `turns · 这一轮只有思考没有正文（${Number(p.steps)} 条 assistant/message，` +
            `输出 ${Number(p.out ?? 0)} token），她的话没记`,
        )
      }
      const committed = picked.map((e) => String(e.text ?? '').trim()).filter(Boolean).join('\n\n')
      const her = [spoken, committed].filter(Boolean).join('\n\n')
      // 判决账（2026-11-29，用户 m00311）：只记「这一轮为什么醒 / 回没回」，
      // 不记原文、不进她的提示词、不参与任何判定。放在 continuation 之前，
      // 否则「继续」那一轮会漏账。
      await recordDecision(root, {
        kind: p.continuation ? 'continuation' : p.human ? 'human' : 'other',
        why: p.continuation ? '接着上一轮' : p.human ? '他说话了' : '她的会话有动静',
        // 「继续」是把上一轮补完，不是新醒一次；账上分开，别把一次人话数成两次醒。
        woke: !p.continuation,
        replied: Boolean(her),
        model: true,
        source: 'settle',
      }).catch((err) => warn('判决账', err))
      const { config } = await loadConfig(root).catch((err) => { warn('配置', err); return { config: null } })
      // A2（2026-10-30，用户 m00112）：每 hearEvery 轮，把他说的**一句原话**记下来。
      // 放在换会话判断之前：这一轮已经结完账，换不换会话都该记。
      // 用 after.events 算成长日——这时还没写 heard，差一天也不会差在这一条上。
      const day = growthDay(after.events)
      // issue #128：信封上的阶段要压到阶段门上（否则卡在门上时写下的 stage 比
      // model.stage 高，`stagePeak` 会把它当成「到过」）。门从最近一次派生拿；
      // 这条进程还没派生过时退回 state.json 里的阶段——那同样是压过门的，
      // 最多落后一次写入，方向是「宁可记低」，不会再抬高 stagePeak。
      const growthDays = Number(config?.growthDays ?? 30)
      let gate = gateStageOf(root)
      if (gate === null) {
        const st = await readState(root).catch(() => null)
        gate = Number.isFinite(Number(st?.stage)) && Number(st?.stage) >= 1 ? Number(st.stage) : null
      }
      const stage = gatedStage(stageOf(day, growthDays), gate)
      // 「他来过」不在这儿写（2026-11-03 移走，见 markSeen）。
      //
      // 原来写在这里的理由是「这一轮确实聊完了才算他来过」。issue #18 证明这个口径
      // 会整条链路失灵：外渠道的消息判不成 human 就没有 pending，没有 pending 就
      // 永远走不到这一行，于是聊得再多冷落检测也看不见。现在改成他一开口
      // （onHuman 里第一句人话）就记，与 say.js「他确实说话了，不以她回不回为前提」
      // 同一口径；一轮仍然只有一条。
      // 2026-11-02（用户 m00680）：把她在侧栏里**说出口的原话**补写进事件流。
      //
      // 为什么必须补：`derive.js` 的 wontCount 只数 events.jsonl 里的 utterance，
      // 而这个观察者以前一个字节都不写事件（见文件头铁律）。于是她在侧栏里说的
      // 「我拒绝B」只进了 talk-recent.json，拒绝计数永远是 0，refusal_seed 之类
      // 靠「她有没有拒绝过」判断的事件卡永远不成立。
      //
      // 为什么打 uncommitted：她没调 growth_commit 认领这句话，就不能让它改称呼、
      // 覆盖自我叙述、参与固化（derive.js 里与 selfmod 同一处理）。它只留证。
      //
      // 只补这一轮**新**说出口的：committed 里的已经在事件流里了，重复写会重复计数。
      // 2026-11-09（issue #98）：一轮只写一条。
      // 原来按空行切段、逐段落库，一条带小标题和列表的回答会变成七八条事件：
      // 他机器上一天 1326 行里有 694 行是这么来的（`**运行状态**`、`---`、一个
      // 列表项各算一条，时间戳只差几毫秒）。切段本来是想让 REFUSE_RE 命中单独
      // 成句的「我拒绝…」，但那条正则是拿整段文本去 test 的，切不切都不多命中。
      // 只有整段超过 TURN_TEXT_MAX、一条事件装不下时才切。
      const said = spoken ? String(spoken).trim() : ''
      const committedTexts = picked.map((e) => String(e.text ?? '').trim()).filter(Boolean)
      const fresh = said && !committedTexts.some((t) => t === said) ? chunkText(said) : []
      const freshIds = []
      for (const text of fresh) {
        const written = await appendEvent(
          // S0（2026-11-22，用户 m00729）：书房里她说的话，就是对他说的。
          // 带上 who 之后，「你对他有过一句准话」才有材料；不带的话，
          // 那些话永远只是一句没有对象的独白。id 用 'owner' 而不是昵称：
          // 昵称他随时能改，id 不会——改一次名字就把一个人拆成两个人，是更贵的错。
          { type: 'utterance', text: cut(text), flags: ['uncommitted'], who: { id: 'owner', name: '' } },
          { day, stage, source: 'system' },
          root,
        ).catch((err) => {
          log('turns · 她的话没记上', err?.message ?? err)
          return null
        })
        if (written?.id) freshIds.push(written.id)
      }
      // issue #234（2026-12-11，作者 mxc881031）：她把称呼撤了。
      //
      // 只认这一轮**新说出口**的（`said`，不含她调 growth_commit 认领的文本），
      // 且只认他开的口（`p.human`）——群聊、外客走不到 onHuman，本来就不进来。
      // 句式判断在 derive 里做得很窄：宁可她再说一遍，也不让「以后不叫外卖了」
      // 这种日常句把名字清掉。
      if (said && p.human && pickNameWithdraw(said)) {
        await appendEvent(
          { type: 'meta', text: NAME_CLEAR_PREFIX },
          { day, stage, source: 'system' },
          root,
        ).catch((err) => log('turns · 称呼撤回没记上', err?.message ?? err))
      }
      // issue #190（2026-12-01）：她说「我做过某件事」时，去账里看有没有那件事。
      // 观察版只写一条 meta + 一行日志，不改她的话、不进 beliefs、不摆给她看。
      // refs 指向这一轮那句原话，以后要摆出来时才有得指。
      if (said) {
        // 第二本账（2026-12-04，阿留的请示）：「这一轮一个工具都没调、却说查过了」。
        // 只在观察开着、且数得出次数时传 tools——不知道次数就不判，宁可漏。
        const tools = config?.claim?.unchecked !== false && Number.isFinite(p.tools) ? p.tools : null
        await observeClaims({ root, text: said, refs: freshIds, day, stage, log, tools, toolActions: p.toolActions }).catch((err) =>
          log('turns · 说法没核上', err?.message ?? err),
        )
      }
      // 2026-11-21（用户 m03644）：这一轮是不是在回检验卡——够格就替她记一条 test。
      // 放在「继续」分支之前：她答完检验卡、宿主再要一次「继续」时，那句话仍在 her 里。
      // 放后面会让「继续」那一轮永远记不上，而真机上工具轮拆两步很常见。
      if (her) {
        await creditTestAnswer({ events: after.events, her, day, stage }).catch((err) =>
          log('turns · 检验没记上', err?.message ?? err),
        )
      }
      if (p.continuation) {
        // 「继续」那一轮：他没有再说话，不涨轮数、不旁听、不换会话。
        // 只把她这次说的补进失败那一轮（上面的 utterance 已经照常写了）。
        if (her) await amendLastExchange(root, { me: p.me, her }).catch((err) => warn('补上一轮对话', err))
        return
      }
      const me = p.msgs.join('\n')
      const turnRefs = [...new Set([...picked.map((e) => e.id), ...freshIds].filter(Boolean))].slice(-12)
      // 原文档案（1.3.0）：只追加一轮原文旁路，不写 events、不进身份/派生。
      // 群聊里 `p.msgs` 是同一轮里多个人说的话；这里保留每一句，别揉成一段。
      // 工具行动账在 Phase 2 从会话事件回扫。
      await appendFrame(root, {
        sessionId: p.sessionId,
        ts: Number(p.at) || Date.now(),
        text: [me, her].filter(Boolean).join('\n\n'),
        turns: [
          ...p.msgs.map((t) => ({ role: 'owner', text: t })),
          { role: 'her', text: her },
        ].filter((t) => t.text),
        tools: Array.isArray(p.toolActions) ? p.toolActions : [],
        hostSeq: Number(p.hostSeq) || 0,
        refs: turnRefs,
        // 写锁被占/seq 落盘失败这类「该记却没记成」留一条，别只吞掉。
        onSkip: (reason) => noteArchiveSkip(root, { sessionId: p.sessionId, ts: Number(p.at) || Date.now(), reason }),
      }).catch((err) => warn('原文档案', err))
      await addExchange(root, { me, her, sessionId: p.sessionId, refs: turnRefs }).catch((err) => warn('这轮对话', err))
      // 2026-12-07（用户 m03116）：轮数拆成两本账。`turns` 照涨（面板、账本、旁听都读它），
      // 换房只看 `roomTurns`——桥自建的会话不增长书房的上下文，不该占这份预算。
      const homeNow = await homeStatus(root).catch((err) => { warn('屋子状态', err); return null })
      const inRoom = Boolean(homeNow?.sessionId) && homeNow.sessionId === p.sessionId
      let turns = 0
      let roomTurns = Number(homeNow?.roomTurns ?? 0)
      if (inRoom) {
        const bumped = await bumpRoomTurns(root, 1)
        turns = bumped.turns
        roomTurns = bumped.roomTurns
      } else {
        turns = await bumpTurns(root, 1)
      }
      // 交接页只在他开口的这一轮里出现一次（用户 m01722：「不能一直出现」）。
      // 但「他开口了」不等于「这一页进了她的上下文」（2026-11-19，外部反馈）：
      // 他插进还没结束的叫醒轮次时，宿主播不会再组装 system prompt，那一轮仍是旧设定。
      // 所以只有身份段真读出过这一页（handoffShown）才清 carry；没读到的留着，
      // 下一轮他再开口时重新认领、重新摆——宁可在两轮里各出现一次，也不让她错过。
      // 清 carry 必须排在换房判断之前——换房会写一份新的给下一个窗口。
      if (p.human) {
        // 只有这一轮真的摆过交接页，才谈得上「没进上下文」。
        // 没有 carry、或家不在这一条会话时，armHandoffFor 根本不会 arm；
        // 原来无条件记「没进」，于是外部桥长期驱动一条不换的会话时，
        // 每一轮都刷一条假故障（issue #171）。
        const armedBefore = handoffArmed(p.sessionId)
        const seen = handoffShown(p.sessionId)
        if (seen) {
          // 她真读到了：撤开关、收走那页。
          disarmHandoff(p.sessionId)
          await clearHandoffCarry(root).catch((err) => warn('交接页清理', err))
        } else if (armedBefore) {
          // 认领了却没读到（2026-11-28，外部反馈 m00618）：这一轮不撤开关。
          //
          // 根因不是「宿主这一轮不重拼」——宿主每一步都 assemble
          // （`dsh-agent-loop/src/agent.ts:300`），每段 text() 每次都重新求值
          // （`dsh-system-prompt/src/index.ts:667-673`），渲染文本没变就不发
          // `system/message`（`runtime-context.ts:99-114`）。可 `user/message`
          // 是在 assemble 之后才 append 的，插件也只能在那之后才认得他开了口——
          // 所以 arm 永远晚于这一轮 prompt 的装配，这一轮必然读不到。
          // 撤了开关就等于这一轮白认领一次，下一轮还得重来一遍靠运气。
          //
          // 留着开关，下一次 assemble（同轮下一步，或下一轮第一步）就会重算
          // 交接段的 text()，把这一页真送进她的上下文；那时 handoffShown 为真，
          // 走上面那支收掉。过期（8 轮 / 3 天）由 carryExpired 拦着。
          log('turns · 交接页没进这一轮的上下文，carry 留着下一轮再摆')
        }
      }
      // 这一轮的「灵光」已经摆在轮里了（1.0.8，用户 m02704）：
      // 把真摆出去的那条落成 `cmatch:`（冷却与日上限靠它），再刷新一份清单给下一轮；
      // 不再另开一轮自言自语，也不再在这里比一遍新材料。
      // 先按旧事件重建 24h 去重表，再让 flushFlash 写本轮那一行——
      // 反过来会被本轮之前的事件盖掉（2026-12-12，用户 m11329）。
      seedShown(after.events, Date.now(), root)
      seedMatch({ root, events: after.events })
      await flushFlash(p.sessionId, root, p.flash).catch((err) => warn('闪念账', err))
      await primeLoops({ root, events: after.events }).catch((err) => warn('循环初始化', err))
      lastSettled = { sessionId: p.sessionId, me }
      await hearTurn(root, {
        text: me,
        turns,
        // 2026-12-14（用户 m01547；审计第 2 条）：记录的是他开口那一刻，
        // 不是这一轮结账的时刻。
        at: Number(p.at) || Date.now(),
        // 记下的那句要带这条会话的 id（2026-11-08，用户 m01199）：出门/请神算「这一趟多了什么」
        // 时按会话过滤，没有 id 的条目会被当成这趟的东西。
        sessionId: p.sessionId,
        // 这句是他说的（2026-11-27，issue #181）：不挂 `who` 的话，`people.js` 数不到
        // 「第一次说话」和「记着{T}说过的一句」，身份段只能退回兜底，
        // 日期还会被后来才带上 `who` 的事件顶掉。书房补写用的也是这一份形状。
        who: { id: 'owner', name: '' },
        day,
        stage,
        config,
        log,
      })
      // 桥的会话、换下来的旧书房都不是现在这间屋子：账照记，但不拿它们的轮数去换房
      // ——换了房，桥还往旧会话发；他在旧窗口里说一句，也不该把现在这间换掉。
      if (!inRoom) return
      const rotateAfter = Number(config?.chat?.rotateAfter ?? 0)
      // 2026-12-07（用户 m03116）：判的是「并进书房」的轮数，不是说话总数。
      // 否则 QQ 聊够 rotateAfter 轮，他回书房说一句就被换走。
      if (!(rotateAfter > 0) || roomTurns < rotateAfter) return
      // 「等说完再换」（2026-11-15，用户 m00648）：轮数满了也先看上一轮是不是刚说完，
      // 连着聊就在自然缝隙里换，最多再延 ROTATE_GRACE_TURNS 轮。
      const hold = await rotationHold(root, { turns: roomTurns, rotateAfter })
      if (hold) {
        log(
          `turns · 聊满 ${roomTurns} 轮，但上一轮才隔了 ${Math.round(hold.gap / 60000)} 分钟，` +
            `先不换；宽限还剩 ${hold.graceLeft} 轮`,
        )
        return
      }

      // 该换会话了。换失败不算错：她还在旧会话里，下次再换。
      // from：这一轮是从哪条会话里结出来的。`/say` 那边可能刚刚换过，
      // Home 比对 home.json 之后会返回 skipped，这里就别再建第二条（0.8.8）。
      const st = await homeStatus(root)
      const rot = await rotateTalkSession(ctx, { root, wsId: st.wsId, log, from: p.sessionId, full: rotateAfter })
      if (!rot.ok) {
        log(`turns · 聊满 ${roomTurns} 轮，该换会话但没换成：${rot.why}`)
        return
      }
      if (rot.skipped) {
        log(`turns · 聊满 ${roomTurns} 轮，但屋子已经先换过了（${rot.sessionId}），这条不再换`)
        return
      }
      // 留一条 meta：换会话这件事要能在事件流里查到（观测台/排查用）。
      // source 必须是 system——'tool' 会被 schema 拒掉。
      await appendEvent(
        { type: 'meta', text: `rotate:${roomTurns}:${rot.sessionId}` },
        { day: 0, stage: 1, source: 'system' },
        root,
      ).catch((err) => warn('换会话标记', err))
      // 新会话要读到新的身份文档（「上次说到这」在里面）
      await refreshSelfDoc(root, { log })
        .then((r) => { if (r && r.ok === false) warn('身份抄本', r.why ?? '') })
        .catch((err) => warn('身份抄本', err))
      log(`turns · 聊满 ${roomTurns} 轮，${rot.reused ? '搬进上次开好的那条会话' : '换了个新会话'}（旧 ${rot.old || '?'} → 新 ${rot.sessionId}）`)
    } catch (err) {
      log('turns · 结账失败', err?.message ?? err)
    } finally {
      busy = false
    }
  }

  /**
   * turn/end 到了：确认这一轮是她屋里的、人打的，再结账。
   *
   * 与人话、回复共用事件队列；认领与上一轮结账都完成后才处理这一条。
   */
  /**
   * 这一轮她调过哪些工具、做了什么、留下了什么指针。
   *
   * 只从会话事件里取，不靠模型报；只留短动作和产出物指针，不存工具输入/输出全文。
   * 读/搜类工具不记——档案回答的是「做过什么」，不是「翻过哪些页」。
   */
  function shortToolText(v) {
    if (typeof v !== 'string') return ''
    const s = v.replace(/\s+/g, ' ').trim()
    if (!s || s.length > 160 || s.startsWith('{')) return ''
    return s.slice(0, 120)
  }
  function toolActionOf(name, a) {
    const action = shortToolText(a.query ?? a.q ?? a.command ?? a.action ?? a.goal ?? a.text ?? '')
    const pointer = shortToolText(a.path ?? a.file ?? a.output ?? a.url ?? a.link ?? a.bvid ?? a.artifact ?? '')
    return { name: String(name || ''), action: action || String(name || ''), pointer }
  }
  function toolActionsInTurn(session, seq, outcomes) {
    if (!Number.isSafeInteger(seq) || typeof session?.eventAt !== 'function') return []
    const receipts = new Map()
    const order = []
    // 从后往前扫，先碰到回执，再碰到调用。每一步里的并行调用仍按原顺序摆。
    for (let i = seq - 1; i >= 0 && order.length < 12; i--) {
      const entry = session.eventAt(i)
      if (!entry || entry.type === 'turn/start') break
      if (entry.type === 'tool/result') {
        const msg = entry.data?.message ?? entry.data ?? {}
        const id = String(msg.toolCallId ?? msg.tool_call_id ?? msg.callId ?? '')
        if (id) receipts.set(id, archiveToolStatus(entry.data) ?? outcomes?.get(id) ?? null)
      } else if (entry.type === 'assistant/message') {
        const step = []
        for (const block of entry.data?.message?.content ?? []) {
          if (block?.type !== 'tool-call' || !block.name) continue
          const args = argsOf({ arguments: block.arguments ?? block.input }) ?? {}
          if (!isArchiveAction(block.name, args)) continue
          const id = String(block.id ?? '')
          step.push({ ...toolActionOf(block.name, args), ok: receipts.get(id) ?? null })
          receipts.delete(id)
        }
        order.unshift(...step)
      }
    }
    return order.slice(-12)
  }

  async function takeTurnEnd(sessionId, tools, session, hostSeq, flash) {
    const p = pendingOf(sessionId)
    if (!p) {
      // 这条会话里结束的是别的一轮（叫醒、桥送来的群聊…）：之后的「继续」
      // 续的是那一轮，不是我们结过账的那一轮人话。
      if (lastSettled?.sessionId === sessionId) lastSettled = null
      return
    }
    p.flash = flash
    p.tools = tools
    p.toolActions = toolActionsInTurn(session, hostSeq, p.toolResults)
    // 宿主这一轮的序号：档案帧里记成 originSeq，和档案自己的 seq 分开。
    p.hostSeq = Number(hostSeq) || 0
    pendingBySession.delete(sessionId)
    await settle(p)
  }

  /**
   * 这一轮她调过几次工具（2026-12-04，阿留的请示）：从这条会话自己的事件日志里数，
   * 不由模型报数——她一票否决不了它。取不到（没有 eventAt、walk 到一半断了）返回 null，
   * 表示「不知道」，调用方就不判。
   *
   * @param {object} session
   * @param {number} seq 本轮 turn/end 的序号
   * @returns {number|null}
   */
  function toolsInTurn(session, seq) {
    if (!Number.isSafeInteger(seq) || typeof session?.eventAt !== 'function') return null
    let n = 0
    for (let i = seq - 1; i >= 0; i--) {
      const entry = session.eventAt(i)
      if (!entry) return null
      if (entry.type === 'turn/start') break
      if (entry.type !== 'assistant/message') continue
      const content = entry.data?.message?.content ?? []
      for (const block of content) if (block?.type === 'tool-call') n++
    }
    return n
  }

  // 宿主有时没把同一个 callId 还给回执一侧（同 lib/doing.js:296）。
  // 开始前先记一笔调用；回执没编号时，只有同名且本轮只剩这一笔才配对。
  const offPre = ctx.on('tools/pre-execute', (exec, next) => {
    try {
      const sessionId = sessionOf(exec)
      const id = String(exec?.callId ?? exec?.token ?? '')
      const name = String(exec?.name ?? '')
      if (id && name && sessionId && !isWorkList(exec.name, argsOf(exec))) {
        // 必须入队：宿主派发 session/event 时不 await 监听器，直接读写 pending
        // 会和 onHuman 的读盘赛跑；排在同一队列里才不会漏记。
        enqueue(() => {
          const p = pendingOf(sessionId)
          if (p) (p.toolCalls ??= new Map()).set(id, name)
        })
      }
    } catch { /* 观察点不改变调用结果 */ }
    return next()
  })

  // 只保留本轮同一会话的明确结果，不存工具返回的正文。
  const offResult = ctx.on('tools/result', (exec, result) => {
    const id = String(exec?.callId ?? '')
    const sessionId = sessionOf(exec)
    const name = String(exec?.name ?? '')
    const ok = archiveToolStatus(result)
    if (!sessionId) return
    enqueue(() => {
      const p = pendingOf(sessionId)
      if (!p) return
      let key = id
      if (!key && p.toolCalls?.size === 1) {
        const [pendingId, pendingName] = p.toolCalls.entries().next().value
        if (pendingName === name && !isWorkList(exec.name, argsOf(exec))) key = pendingId
      }
      if (!key) return
      p.toolCalls?.delete(key)
      if (ok !== null) (p.toolResults ??= new Map()).set(key, ok)
    })
  })

  const off = ctx.on('session/event', (session, event) => {
    // 听见了一句、还没记下是谁说的那条会话。中途抛了，下面按有别人算。
    let unheard = ''
    try {
      const sessionId = String(session?.header?.id ?? session?.id ?? '')
      if (!sessionId) return
      const type = String(event?.type ?? '')
      // 宿主给的事件时刻（ms）。缺省/非法时交给各写入点退回 Date.now()。
      const eventAt = Number(event?.time) > 0 ? Number(event.time) : 0
      if (type === 'turn/start') {
        beginTurn(sessionId)
        openTurn(sessionId, event.data?.turn, root)
        return
      }
      if (type === 'step/end') {
        finishFlashStep(sessionId, event.data?.turn)
        return
      }
      if (type === 'agent/inbox/spliced') {
        noteHandedOver(sessionId, event.data?.inserted)
        return
      }
      if (type === 'user/message') {
        unheard = sessionId
        const source = event.data?.source
        if (source?.kind === 'runtime-context' && Array.isArray(source.sections)
          && source.sections.some(section => section?.name === CUE_SECTION && section.text)) noteFlashShown(sessionId)
        const cwd = String(session?.header?.cwd ?? session?.cwd ?? '')
        let cls = classifyMessage(event?.data, {
          inBridgeDir: inBridgeDir(cwd),
        })
        // her_shelf 读的是同一轮的文件；趁桥的声明还没过期，把到达时的判断留一笔。
        // 之后 bridgeAllowsKind 还会改写 cls，那是认人的事，不能替书架开口子。
        noteShelfSource(event?.data, cls)
        // 2026-11-23（桥自建的会话）：桥用自己起的那条会话把 QQ/Telegram 的话
        // prompt 进来，id 不在我们的台账里。cwd 一样但先不认——他本人也会在那个
        // 工作区里开会话（1.0.7 就误伤过）。等第一封「外面来的信」才认：
        // 群聊 / 群里的他 / 没有 clientTimeZone 的 human（客户端打的字一定带时区）。
        const src = event?.data?.source ?? {}
        const ownerIm = noteImOwnerDelivery(root, { rpcId: src?.rpcId, sessionId, cwd })
        const viaKind = String(src.kind ?? '')
        if (isBridgeMessage(cls, src)) {
          const claimed = claimSession(sessionId, paths(root).herDir, viaKind)
          // 记一笔「这条会话是桥的」：认领只发生一次，重启后靠 bridge.json 认回。
          // 2026-11-26（issue #180）：不记这一笔，重启后桥的话又变回「不是他来过」。
          if (claimed) recordBridgeClaim({ root, sessionId, via: viaKind })
        }
        // 2026-11-29（用户 m04091）：没填 `bridge.dirs`、桥又把会话建在她家目录里时，
        // 认领那一步没有登记过回调（身份是按 cwd 直接挂上的），所以上面 claimSession
        // 会空手而归。但它确实是桥的会话：在这里直接记账，让 onHuman 把它当一间房；
        // 本地客户端打的字一定带 clientTimeZone，不会被误记。
        // 2026-12-14（用户 m01547；审计第 2 条）：只认显式桥目录（config.bridge.dirs），
        // 不再按「她住在哪个目录」把裸 kind:'user' 认成桥——别的插件也往她的会话里
        // 注入 kind:'user'，之前这会把它们记成他来过、还把会话标成桥房。
        const bridgeish = viaKind === 'user' && !src.clientTimeZone && !src.rpcId
        if (bridgeish && inBridgeDir(cwd)) {
          markBridgeSession(sessionId, 'user')
          forgetUnclaimed(root, sessionId)
        }
        if (cls === 'unknown' && bridgeish) {
          noteUnclaimed(root, { sessionId, cwd, kind: viaKind })
        }
        // 2026-11-26（issue #180，外部报告）：1.1.1 让桥用 `plugin:<名字>` 也能认领，
        // 但 classifyMessage 仍把 `plugin:` 一律当 context（别的插件也这么投，不能
        // 一概算人）。这里把它**收窄到「桥自己的会话 + 认领它的那个 kind」**：
        // 同一条会话里别的插件（叫醒、补丁、别的工具）投的消息照旧不算人。
        if (cls === 'context' && bridgeAllowsKind(sessionId, viaKind)) {
          if (viaKind.startsWith('plugin:') && !viaKind.startsWith('plugin:dsh-fish') && !src.fish) {
            cls = 'human'
          }
        }
        // 2026-12-18（审计 G20-01）：把这一轮的场次记给工具侧（隐私收紧按它判）。
        // 以前只有 /say 走 hearin 才记，turns 这条路完全没记；未知场次会成默认放行。
        if (cls === 'group' || cls === 'group-owner') {
          noteScene(sessionId, 'group')
        } else if (cls === 'human') {
          const declaredScene = String(src.scene ?? '').trim().toLowerCase()
          const hs = SCENES.includes(declaredScene)
            ? declaredScene
            : (viaKind === 'user' && src.clientTimeZone ? 'desk' : 'private')
          noteScene(sessionId, hs)
        }
        // 这一轮是谁引起的：插件自己报上来的工具，没装按轮判的门时靠它收放（见 lib/plugin-tools.js）。
        const text = messageText(event?.data)
        const voice = voiceOf({
          source: src, text, cls, declared: declaredFor(String(src.rpcId ?? '')),
          relayed: viaKind.startsWith('plugin:') && looksRelayedGroupTalk(text),
          errand: isOwnErrand(sessionId, src),
        })
        noteTurnVoice(sessionId, voice)
        noteChildHeard(sessionId, src, voice)
        unheard = ''
        if (cls === 'group') {
          // 2026-12-03（用户 m04597）：记下「别人说进来的原话」，给 growth_commit 的
          // 入口拦截用——别人的字不许被当成她的判断落盘。只记这一句、只在本进程里
          // 留一小时；不做语义判断，也不影响下面「群友的话默认不入记忆」的边界。
          rememberForeignLine(sessionId, messageText(event?.data))
          // 2026-11-03（一条鱼多间房）：群聊里的话不进轮数、不写 seen。
          // 一条日志都不打——群聊一天几百条，每条打一行会把日志冲掉。
          // 群友的话默认**一条都不进记忆**（2026-11-08，用户 m00394 的边界）。
          //
          // 2026-11-23（用户 m03903）：这条边界改成一个**默认关的开关**——
          // 想给「认识别人」攒材料的人可以自己打开，谁开谁自己测；
          // 关着时和以前一模一样，一条都不留。平台功能的人不会去碰它。
          void rememberGroupMemberLine(
            root,
            sessionId,
            messageText(event?.data),
            declaredSpeaker(event?.data),
          )
          return
        }
        if (cls === 'group-owner') {
          // 2026-11-08（用户 m00394）：群里他自己说的那句进记忆——只留一句原话，
          // 带 scene:group；不写 seen、不涨轮数、不进书房桶、不触发轮换。
          // 走 setImmediate 之外不额外排队：只是多读一次 state.json，失败全吞。
          void rememberOwnerGroupLine(
            root,
            sessionId,
            messageText(event?.data),
            declaredSpeaker(event?.data, { owner: true }),
            eventAt,
          )
          return
        }
        if (cls !== 'human') {
          // 2026-11-03（issue #18）：unknown 以前是**悄无声息**地丢掉的。
          // 现场表现就是「明明在说话，事件流零增长，日志里一个字都没有」——
          // 报工单的人只能自己去读源码才知道哪一步断的。至少留一行。
          //
          // 2026-11-04（用户 m02556 报的刷屏）：同一个 kind 十分钟之内只打一行。
          // 留一行是为了让人知道「有东西被丢了」，留一百行只会把日志淹掉——
          // 那种情况下这条日志反而失去了它唯一的作用。
          if (cls === 'unknown') {
            const kind = String(event?.data?.source?.kind ?? '')
            const now = Date.now()
            if (now - (unknownLoggedAt.get(kind) ?? 0) > 10 * 60_000) {
              unknownLoggedAt.set(kind, now)
              log(`turns · 这条消息认不出来源，没算进轮数（kind=${kind || '空'}）`)
            }
          }
          // 2026-12-30：QQ 桥把他的私聊直接 prompt 进来，记号是 sys-im-qq-…-a，照规矩按插件消息
          // 放下：不涨轮数、不写「他来过」，那些归桥管。可他在 QQ 上说「以后叫我 X」也跟着没人记了
          // （/say 那条路 2026-12-02 补过同一个漏）。这里只补改口这一样，而且只在确定是他本人、
          // 是私聊的时候；群里的、来客的、带着引用转发的都不算。
          const said = ownerIm && cls === 'plugin' ? ownerWordsInQQPrivate(text) : null
          if (said && pickOwnerRename(said.words)) {
            return enqueue(async () => {
              const { config } = await loadConfig(root)
              const ids = (Array.isArray(config?.bridge?.ownerIds) ? config.bridge.ownerIds : []).map((v) => String(v ?? '').trim()).filter(Boolean)
              // 填了名单就按名单（和 /say 同一个口径）
              if (ids.length && !ids.includes(said.id)) return
              await noteOwnerRename(root, said.words, { scene: 'private' }, log)
            })
          }
          return
        }
        // 进 onHuman 之前先认一眼：这个 kind 是不是我们认识的（见 noteForeignKind）。
        // 只影响日志，不影响判定——兜底当人的行为原样保留。
        noteForeignKind(event?.data?.source)
        noticeHuman(sessionId, event.data)
        return enqueue(() => onHuman(sessionId, event.data, { cwd, at: eventAt }))
      }
      // 她这一轮说出口的话（2026-11-01）。原来只从 events.jsonl 取，
      // 而那里只有她调 growth_commit 才写 —— 侧栏里正常聊的话一句都拿不到。
      // 只认还在等结账的那一轮：没有 pending（唤醒轮、/say 轮）就不记，
      // 否则定时唤醒里她自己写的句子会被当成「他来过」的对话搬进下一段。
      if (type === 'assistant/message') {
        return enqueue(() => {
          const pending = pendingOf(sessionId)
          if (!pending) return
          const mid = String(event?.data?.message?.id ?? '')
          if (mid) {
            if (pending.sayIds.has(mid)) return
            pending.sayIds.add(mid)
          }
          // 2026-11-14（外部报告）：先把「这一步存在」和它的输出量记下来。
          // 只有 reasoning 的中间步（工具调用前后）也走这里，正常轮次后面还有 text 块，
          // 结账时按「整轮没有正文」判，所以这行计数不会在正常轮次里冒日志。
          pending.steps = Number(pending.steps ?? 0) + 1
          pending.out = Number(event?.data?.usage?.outputTokens ?? pending.out ?? 0) || 0
          const said = cut(assistantText(event?.data, { log }))
          if (said) {
            if (pending.says.length < TURN_MSGS_MAX) pending.says.push(said)
            else {
              const last = pending.says[pending.says.length - 1] ?? ''
              pending.says[pending.says.length - 1] = clipText(last ? `${last}\n\n${said}` : said, TURN_TEXT_MAX)
            }
          }
          else if (Date.now() - markupDroppedAt > 60_000) {
            // 2026-11-04（issue #25）：这一步的正文只剩工具调用标记
            // （`</｜｜DSML｜｜ invoke>`），清洗后没有正文。她本来要说的那句话
            // 在这一步就丢了，插件补不回来——能做的只有**别把标记当她的话记进去**，
            // 并且在日志里留一行，免得以后这类事件变多了都没人发现。
            const blocks = event?.data?.message?.content
            const raw = Array.isArray(blocks) ? blocks.map((b) => String(b?.text ?? '')).join('\n') : ''
            if (hasToolMarkup(raw)) {
              markupDroppedAt = Date.now()
              log('turns · 这一步的正文只剩工具调用标记，没当成她的话')
            }
          }
        })
      }
      if (type === 'turn/end') {
        const flash = takeFlash(sessionId)
        clearHuman(sessionId)
        endTurnVoices(sessionId)
        closeTurn(sessionId)
        // 数一次本轮的工具调用，跟着 turn/end 一起排队（见 toolsInTurn）。
        const tools = toolsInTurn(session, event?.seq)
        return enqueue(() => takeTurnEnd(sessionId, tools, session, event?.seq, flash))
      }
    } catch (err) {
      // 多半是前面往盘上记账没写进去。主人说着话、这时进来一句认不清的，不能因此当它没来过。
      if (unheard) {
        noteTurnVoice(unheard, 'others')
        noteChildHeard(unheard, null, 'others')
      }
      log('turns · 事件处理失败', err?.message ?? err)
    }
  })

  // 她派出去的活：建好的那一刻记下是谁让派的，结果交回来时才认得出（见 lib/plugin-tools.js）。
  const offCreated = ctx.on?.('agent/created', ({ agent, source } = {}) => {
    try { noteChildCreated(agent, source) } catch (err) { log('turns · 派出去的活没记上', err?.message ?? err) }
  })

  // 桥在调 prompt() 之前先报一句「这条是谁说的」（2026-11-09，issue #96）。
  // 同步收下、不等不挡；不报的桥保持老行为。
  const offSource = ctx.on?.('dsh-fish/source', (o) => {
    declareSource(o)
  })

  return () => {
    stopped = true
    pendingBySession.clear()
    TURNS_BOUND.delete(ctx)
    try {
      if (typeof off === 'function') off()
      if (typeof offSource === 'function') offSource()
      if (typeof offCreated === 'function') offCreated()
      if (typeof offPre === 'function') offPre()
      if (typeof offResult === 'function') offResult()
    } catch {
      /* ignore */
    }
  }
}
