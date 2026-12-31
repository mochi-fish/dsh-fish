/**
 * identity.js：身份与动态处境的提示词挂载。
 *
 * 使用 agent.ctx.systemPrompt.section() 挂载 system 段，不通过工作区 AGENTS.md
 * 注入 user 历史。同步 text 回调按文件路径与版本缓存；读取失败不复用旧身份。
 *
 * 身份以已登记的会话 id 为准，桥认领和出门场景分别处理，见 docs/认人判据.md。
 * 缺少 systemPrompt 时记录失败，由自检报告，不向普通对话回退注入身份文本。
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { selfDocPath, catalogOf, stripSelfDocNote } from './selfdoc.js'
import { zonedParts, validTimeZone } from './persona.js'
import { configCache } from './settings.js'
import { fillOwner, pronounFor } from './pronoun.js'
import { cwdOf, foldedRecallNote, isHerHome, recheckToolRestrict, toolSurfaceFor, visibleToolsOf } from './restrict.js'
import { paths, stripBom } from './store.js'
import { whenHers, whenClaimed, underDir } from './claim.js'
import { atRealDir } from './realdir.js'
import { lastProgress, normalizeNote, notesPath, waitLabel } from './note.js'
import { appointPath } from './appoint.js'
import { activeOutingSync, bindOutingSession } from './outing.js'
import { attachStreamScrub } from './scrub.js'
import { deliverQueued } from './sessionnote.js'
import { handoffArmed, handoffTextSync, markHandoffShown } from './handoff.js'
import { flashFor } from './cue.js'
import { recordContext, recordSections } from './projection.js'
import { cleanText } from './clip.js'
import { sanitizeForeign } from './guard.js'
import { bareSessionId, sameSessionId } from './sid.js'
import { liveAgents } from './host-compat/sessions.js'

/** 段名与顺序：放在宿主自己的段之后、`complete` 段之前（order 越大越靠后）。 */
export const IDENTITY_SECTION = 'fish:identity'
export const IDENTITY_ORDER = 8500

/**
 * 「上次停在这」交接页（2026-11-15，用户 m01722）。
 *
 * 为什么要单独一段：换窗口带走的那几轮原话，原来写进身份文档（`carry`），
 * 到 3 天/8 轮才消失——她每轮都在念「上次我们说到这」，像放着一份旧稿。
 * 用户明确说过「只能换房的时候出现一次，不能一直出现」。
 *
 * 现在：轮换或认领新窗口时生成，存在 home.json 的 `carry` 里；他换窗口后
 * 第一次开口，这一段才挂上；那一轮结完就撤（turns.js 的 settle）。
 * order 8450 紧挨身份段（8500）之前——上次停在哪先，再看她是谁。
 */
export const HANDOFF_SECTION = 'fish:handoff'
export const HANDOFF_ORDER = 8450

/** 「手边有什么」段（2026-10-29，用户 m01276）：收不窄的工具靠提示词说清。 */
export const TOOLS_SECTION = 'fish:tools'
export const TOOLS_ORDER = 8600

/**
 * 「这一句碰到的旧话」段（1.0.4，用户 m02135）。
 *
 * 只在他这一句真的碰到某个 topic 时出现，随这一轮结束清掉；不常驻、不每轮都摆。
 * text 是函数，每次组装提示词时同步求值；cue 自己缓存到这一轮结束。
 *
 * 排在 catalog 之后、system 段的最后：cue 每轮都可能变，放最后，变化时
 * 不会带掉 beliefs / wake / volatile / catalog 的缓存（对话历史仍然保不住）。
 */
export const CUE_SECTION = 'fish:cue'
export const CUE_ORDER = 9600

/**
 * 「现在几点、离上一次说话多久」段（2026-12-13，外部反馈 B4）。
 *
 * 宿主自带的 dsh-time-context 只在 standard/cordis/ptc 这类 preset 里挂；
 * Web 组合没有，桥 resume() 出来的会话也可能没挂 preset。她那边的身份段
 * 只有日期（persona.js 的 dateLine，按天变），精确到分钟和「隔了几小时」
 * 走这里——context 变了只追加一段短快照，不会让整份系统提示词重排。
 */
export const TIME_SECTION = 'fish:time'
export const TIME_ORDER = 9560

const HOUR_MS = 60 * 60_000
// home.json 一次组装只同步读一次；lastTurnAt 每轮都会被 bump 改写，但 mtime 没变就
// 不必重新解析（外部反馈 P2：长工具轮里每次 sp.context 求值都读盘）。
let homeState = { root: '', key: '', last: 0, zone: '' }

function homeMeta(root) {
  try {
    const file = resolve(root, 'home.json')
    // 用纳秒 + inode：home.json 走 writeAtomic 替换文件（inode 会变），但同一时钟 tick
    // 内 mtime 可能完全相同；只看 mtime 会读到上一版缓存。2026-12-13 合并后测试就复现了。
    const st = statSync(file, { bigint: true })
    const key = `${st.ino}:${st.mtimeNs}:${st.size}`
    if (homeState.root !== root || homeState.key !== key) {
      const saved = JSON.parse(stripBom(readFileSync(file, 'utf8')))
      homeState = {
        root,
        key,
        last: Math.max(0, Number(saved?.lastTurnAt ?? 0) || 0),
        zone: String(saved?.timezone ?? '').trim(),
      }
    }
    return homeState
  } catch {
    return { last: 0, zone: '' }
  }
}

/**
 * 2026-12-13 01:20（周日）；隔了 1–47 小时再说一句「上一次说话」。
 *
 * 第三个参数只给装配层用：`timeZone` 为空时按 config.chat.timezone → home.json →
 * 系统时区；`clock` 取 auto/on/off；`hostClock` 是宿主 dsh-time-context 是否真的
 * 挂在这条会话上。auto 且宿主已挂时这一行整段不出现，避免同一条提示词里两个时间。
 * 24–47 小时改说「昨天/前天」，不再硬报「25 小时前」。
 */
export function clockLine(root, now = Date.now(), { timeZone = '', clock, hostClock = false } = {}) {
  const at = Number(now) || Date.now()
  const cfg = configCache(root)?.chat ?? {}
  const mode = ['auto', 'on', 'off'].includes(clock) ? clock : (cfg.clock ?? 'auto')
  if (mode === 'off' || (mode === 'auto' && hostClock)) return ''
  const zone = timeZone || validTimeZone(cfg.timezone) || homeMeta(root).zone
  const p = zonedParts(at, zone)
  const day = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
  const hhmm = `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`
  let line = `现在是 ${day} ${hhmm}（周${p.weekday}）。`
  const { last } = homeMeta(root)
  const gap = last > 0 ? at - last : 0
  if (gap >= HOUR_MS && gap < 48 * HOUR_MS) {
    const days = p.dayIndex - zonedParts(last, zone).dayIndex
    if (days === 1) line += '你上一次说话是昨天。'
    else if (days === 2) line += '你上一次说话是前天。'
    else line += `你上一次说话是 ${Math.max(1, Math.floor(gap / HOUR_MS))} 小时前。`
  }
  return line
}

/**
 * 宿主的 dsh-time-context 挂没挂在这条会话上。挂着的 preset 会在每一步注入
 * 「Time sampled while preparing turn N, step S」；我们再给一份就是两条时间。
 * 拿不到 projection 时当没挂——宁可多给一次，也不让她完全没有时间感。
 *
 * 2026-12-30（提示词检查）：DSH 0.4 的 Session 上已经没有 `projections`，
 * 这个判据恒为假，于是宿主每 10 分钟报一次时、我们每轮也报一次。我们这行每轮都变，
 * 而 runtime-context 是「任何一段变了就整份快照重发」——真机上 486 份快照里 436 份
 * 只变了这一行，连审批规则、沙箱、工作目录一起留在历史里。所以再认一条不依赖宿主
 * 内部对象的线索：这条会话里真的见过宿主写进来的 time-context 消息（见 noteHostClock）。
 * 见过就以那本账为准；`zone` 是我们自己要用的时区，对不上就不让（见 hostClockUsable）。
 */
export function hostClockOn(agent, zone = '') {
  const seen = hostClockBook.get(sessionIdOf(agent))
  if (seen) return hostClockUsable(seen, zone)
  try {
    const p = agent?.session?.projections
    if (!p) return false
    // 2026-12-13 上线前审计：`faceOf(key)` 对**任何** key 都会现造一个 face，
    // 所以 `Boolean(faceOf('timeContext'))` 恒为真——Web 组合没挂 time-context
    // 时也会把我们的时钟藏掉。真源是投影里有没有值：新宿主有 get()，老宿主退回快照。
    if (typeof p.get === 'function') {
      const value = p.get('timeContext')
      return value !== undefined && value !== null
    }
    const value = p.faceOf?.('timeContext')?.getSnapshot?.()
    return value !== undefined && value !== null
  } catch {
    return false
  }
}

/**
 * 每条会话里宿主报时的账。只记时刻和那行时间戳，不记别的内容；进程重启就清空，
 * 等宿主下一次报时再认（那之前由我们补，不会没有时间）。每条账：
 *   clock / seq  宿主最近一次报时的时刻、那条事件的序号
 *   message      最近一次有消息落盘的时刻
 *   zones        宿主按哪几个时区报过
 *   bare         见过它在来信没带浏览器时区时怎么报（见 hostClockUsable）
 *   slow         它隔得比默认的 10 分钟久（见 noteHostClock）
 *   folded       最近那次报时已经被压缩收走，她看不到了
 */
const hostClockBook = new Map()
const HOST_CLOCK_BOOK_MAX = 200
/**
 * 宿主报过时、之后又聊了这么久却没再报，就当它撤了（换了没挂 time-context 的预设）。
 * 宿主默认 10 分钟报一次；放宽到一小时，是因为一步里模型和工具可能跑很久，
 * 误判成「撤了」的代价是时间给两遍，误判成「还在」的代价是她不知道几点。
 */
const HOST_CLOCK_LOST_MS = 60 * 60_000
/** 宿主默认的间隔是 10 分钟；一步开始时离上次报时超过这么久它还不报，就是间隔被调长了，或者撤了。 */
const HOST_CLOCK_SLOW_MS = 11 * 60_000
/** 宿主那行里的时区：`2026-12-29T08:20:00+08:00[Asia/Shanghai]`。 */
const HOST_ZONE = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d\[([^\]\s]+)\]/
/** 来信没带浏览器时区（聊天软件、叫醒）时，宿主那行后面跟着这一句。 */
const HOST_BARE = /Browser time zone for this request: (?:unavailable|mixed)/

/** 会话事件落盘时记一笔。`turn/start` 之类不算消息，runtime-context 是宿主自己的快照，也不算。 */
export function noteHostClock(sessionId, event) {
  const sid = String(sessionId ?? '')
  if (!sid) return
  const prev = hostClockBook.get(sid)
  // 压缩用一条带 replace 的事件盖掉旧消息，盖住了宿主那条报时，它自己不会因此补报。
  // 只做个记号，时区和间隔的账还留着；这一轮已经定下的空串也要丢掉，不然要等下一轮才补上。
  if (prev && event?.surfaceOp?.op === 'replace' && Array.isArray(event.sourceEventSeqs) && event.sourceEventSeqs.includes(prev.seq)) {
    prev.folded = true
    const slot = turnText.get(sid)
    if (slot) delete slot.clock
    return
  }
  const type = String(event?.type ?? '')
  if (type !== 'user/message' && type !== 'assistant/message' && type !== 'tool/result') return
  const kind = type === 'user/message' ? String(event?.data?.source?.kind ?? '') : ''
  if (kind === 'runtime-context') return
  const at = Number(event?.time) || Date.now()
  if (kind !== 'time-context') {
    // 没见过宿主报时的会话不用记：账本只服务于「宿主在不在报时」这一个问题。
    if (!prev) return
    // 此刻 prev.message 还是这一步开头那条来信或工具结果的时刻，不含模型跑的时间。
    if (type === 'assistant/message' && prev.message - prev.clock > HOST_CLOCK_SLOW_MS) prev.slow = true
    prev.message = Math.max(prev.message, at)
    return
  }
  if (!prev && hostClockBook.size >= HOST_CLOCK_BOOK_MAX) hostClockBook.delete(hostClockBook.keys().next().value)
  const zones = prev?.zones ?? new Set()
  const sections = event?.data?.source?.sections
  const text = String(Array.isArray(sections) ? sections[0]?.text ?? '' : '')
  const zone = HOST_ZONE.exec(text)?.[1]
  if (zone) zones.add(zone)
  const bare = prev?.bare === true || HOST_BARE.test(text)
  hostClockBook.set(sid, { clock: at, message: at, seq: event?.seq, zones, bare, slow: prev?.slow === true, folded: false })
}

/**
 * 宿主报的时间能不能顶替我们那一行。组装发生在这一步的消息落盘之前，所以隔了一夜再说话也还算在。
 *
 * 时区要比：来信不带浏览器时区时（聊天软件、叫醒），宿主按进程的时区报，机器是 UTC、
 * `chat.timezone` 配了上海，她读到的就是凌晨零点。比的是此刻的钟面，不比名字，别名和同偏移的时区
 * 不算两样，换夏令时那天也跟着变；宿主用过的每一个时区都要对得上，因为桌面和聊天软件的来信会轮着来。
 * 还没见过它在来信不带时区时怎么报，就先按进程时区算一个：下一句可能正好是聊天软件来的。
 *
 * 没配时区就不比：那时我们退回的也是进程时区，对不上只会是宿主拿到了浏览器的时区，它更准。
 * 配了时区、却一个时区名都没认出来（宿主改了那行的写法），就没法核对，由我们报。
 */
function hostClockUsable(hit, zone) {
  if (hit.slow || hit.folded || hit.message - hit.clock > HOST_CLOCK_LOST_MS) return false
  if (!zone) return true
  if (hit.zones.size === 0) return false
  const now = Date.now()
  const face = (name) => {
    const p = zonedParts(now, name)
    return `${p.dayIndex} ${p.hour}:${p.minute}`
  }
  const ours = face(zone)
  return [...hit.zones, ...(hit.bare ? [] : [''])].every((name) => face(name) === ours)
}

/** 会话重新装起来时清掉它的账：新装的这份不一定还挂着 time-context，先由我们补，等宿主真报了再让。 */
function forgetHostClock(sessionId) {
  hostClockBook.delete(String(sessionId ?? ''))
}

/** 测试用：清掉宿主报时的账。 */
export function resetHostClock() {
  hostClockBook.clear()
}

/**
 * 这一轮的时钟文本：同一轮的第 2、3 步复用第 1 步那份（外部反馈 P1）。
 * 宿主 control 的 per-step 时间在长工具轮会反复追加整段 runtime-context；
 * 用户真正要的是「这一轮开始时几点」，不是每个工具调用后的新时刻。
 */
function clockOfTurn(sessionId, root, agent) {
  const slot = turnSlot(String(sessionId ?? ''))
  if (slot.clock === undefined) {
    const cfg = configCache(root)?.chat ?? {}
    const zone = validTimeZone(cfg.timezone) || homeMeta(root).zone
    slot.clock = clockLine(root, Date.now(), { timeZone: zone, clock: cfg.clock ?? 'auto', hostClock: hostClockOn(agent, zone) })
  }
  return slot.clock
}
/**
 * 「本子上记着什么」目录段（2026-11-14，用户 m00533 的 ③；同日第二轮收窄）。
 *
 * 为什么要有：她的记忆分三层——事件流、便条/约定、日记。前两者**故意不进事件流**
 * （会污染 derive 的计数），于是换会话重建认知时她连「本子上还记着东西」都不知道，
 * 翻不到就当没有。这一段只说**有哪些东西可翻**，不报条数、不报内容。
 *
 * 为什么一个数字都不报：note.js / appoint.js 从第一天起的硬约束是「不吃状态——
 * 不许变成『你还有 3 条未完成』」。原来这一版写成「便条 N 张（还没收尾 M 张）」，
 * 正好是那条禁令的形态，且每轮都在；数字全部去掉，只留入口。
 *
 * 为什么单开一段、且排在 cue 之前（cue 才是 system 段最后一段）：
 * 目录内容会变（记了张新便条就变），而 system prompt 的缓存命中是按**前缀**算的。
 * 排在 cue 之前，cue 每轮变化时不会带掉它；它自己变化时只会让后面的 cue 重算，
 * 而 cue 本来就是这一轮才求值的动态段。
 */
export const CATALOG_SECTION = 'fish:catalog'
export const CATALOG_ORDER = 9500

/**
 * 「你自己定的规矩」+「本子上还开着的事」段（2026-11-20，issue #159，用户 m01439）。
 *
 * 为什么单开一段、排在 9550（catalog 9500 之后、cue 9600 之前）：
 *   规矩原本已经在身份文档的最末（persona.js 里排在 `## 这次` 之前），但身份文档
 *   是 8000 多字的一整段 system 消息，规矩落在它内部的中后位置；本子上还开着的便条
 *   则只被 `catalog` 段报了个"有便条"的目录，**原文根本不在提示词里**。
 *   issue #159 里那条「说不知道之前先查一次」正是写在便条上的：她认下了，下一轮
 *   开口时那句话不在眼前，于是又没查。
 *
 *   挪到 9550 的理由有两层——
 *   ① 位置：system prompt 里越靠后的内容，越贴着这一轮要说的话。压轴的是 cue
 *      （9620 前后那两行「这一句碰到的旧话」），但那一段是认知软化（「只是你当时
 *      说过，不代表现在也这么想」）；规矩段是行为收紧，放在它前面一两行，
 *      读完后落在眼里的最后一件事就从「可以不当真」变成「你自己定的」。
 *   ② 缓存：system prompt 缓存按**前缀**算。规矩段几乎不变，放进稳定前缀
 *      （9550，cue 之前）后它自己不动就不会带走后面的东西；只有便条变了才失效。
 *      放到 cue 之后（9650）反而每轮都得重付这一段。
 *
 * 规矩的**正文仍留在身份文档里**（出门那条会话拿到的是冻结文本，不能少一句），
 * 只是挂 prompt 时把它从身份段里摘出来、挪到这一段——文档里一份、提示词里也只一份。
 */
export const RULES_SECTION = 'fish:rules'
export const RULES_ORDER = 9550
/** 本子上还开着的便条，摆几张（用户 m01439：最近两张；到期/在等的优先）。 */
export const NOTES_TAIL_SHOWN = 2
/** 规矩块的开头那一行，persona 的 renderRulesSection 写的就是它。 */
const RULES_HEADING = '## 你自己定的规矩'

/** 目录段正文的缓存：按三处目录/文件的 mtime+size 失效，避免每轮都读盘。 */
const CATALOG_CACHE = new Map()

/** 同步读一份 JSON 数组；读不到/形状不对就是空数组（目录少一行，不崩）。 */
function readArraySync(file) {
  try {
    const raw = JSON.parse(stripBom(readFileSync(file, 'utf8')))
    return Array.isArray(raw) ? raw : []
  } catch {
    return []
  }
}

/** 同步数日记篇数；目录不在就当 0。 */
function diaryCountSync(dir) {
  try {
    return readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f)).length
  } catch {
    return 0
  }
}

/**
 * 目录段的正文。`text()` 是同步求值、不能 await（同 identityOfTurn 那条理由），
 * 所以这里直接同步读三处；host 每轮组装提示词都会调，用 mtime+size 兜一层。
 */
export function catalogText(root) {
  const files = [notesPath(root), appointPath(root)]
  const diaryDir = paths(root).diaryDir
  const stamp = [
    ...files.map((f) => {
      try {
        const s = statSync(f)
        return `${s.mtimeMs}:${s.size}`
      } catch {
        return '-'
      }
    }),
    (() => {
      try {
        const s = statSync(diaryDir)
        return `${s.mtimeMs}:${s.size}`
      } catch {
        return '-'
      }
    })(),
  ].join('|')
  // 2026-12-06（issue #213）：代词以前不进缓存键。同一个进程里两窝鱼（两个 root）
  // 共用一个缓存槽位倒不至于串，但**同一个 root 换了称呼**（他↔她↔TA）之后，
  // 只有文件 mtime 变才会重算——改称呼只写 config.json，目录这边一条都没动，
  // 于是目录段仍按旧代词念。键里带上代词，换称呼当场就换。
  const pronoun = pronounFor(root)
  const key = `${root}\u0000${pronoun}`
  const hit = CATALOG_CACHE.get(key)
  if (hit && hit.stamp === stamp) return hit.text
  const text = cleanText(fillOwner(
    catalogOf({
      notes: readArraySync(files[0]),
      appointments: readArraySync(files[1]),
      diaryCount: diaryCountSync(diaryDir),
    }),
    pronoun,
  ))
  // 只有几条会话的 root，条目不会涨；还是兜个上限，出门那条用完就丢。
  if (CATALOG_CACHE.size > 8) CATALOG_CACHE.clear()
  CATALOG_CACHE.set(key, { stamp, text })
  return text
}

/**
 * 把身份文本里「规矩」那一整块摘出来（2026-11-20，issue #159）。
 *
 * 返回 `{ doc, rules }`：`doc` 是摘掉规矩后的文档，`rules` 是那一块原文（带标题行）。
 * 文档里没有这一块就原样返回。规矩块到下一个 `## ` 标题为止（persona 里它后面
 * 紧跟着 `## 这次`，没有任务时它就是最后一块）。
 */
export function splitRulesBlock(text = '') {
  const src = String(text ?? '')
  const at = src.indexOf(RULES_HEADING)
  if (at < 0 || (at > 0 && src[at - 1] !== '\n')) return { doc: src, rules: '' }
  const next = src.indexOf('\n## ', at + RULES_HEADING.length)
  const end = next < 0 ? src.length : next
  const rules = src.slice(at, end).trim()
  const head = src.slice(0, at).trimEnd()
  const tail = next < 0 ? '' : src.slice(next)
  return { doc: `${head}${tail}`.replace(/\n{3,}/g, '\n\n').trim(), rules }
}

const NOTES_TAIL_CACHE = new Map()

/**
 * 一张便条摆成一行：正文 + 什么时候记的 / 到哪天 / 在等什么 + 上次记到哪。
 *
 * 最后那一截是 2026-11-29（用户 m01632）加的：只有正文与日子时，她看到的是
 * 「这件事还开着」，看不出「已经走了一半」，于是容易从零开始接着说。
 * 取最近一笔进展（`lastProgress`），没有就不加，保持原样。
 */
function noteTailLine(n) {
  const text = cleanText(n?.text).replace(/\s+/g, ' ').trim()
  if (!text) return ''
  const stamp = n.waiting
    ? waitLabel(n.waiting)
    : n.due
      ? `到 ${String(n.due).slice(5)}`
      : `${String(n.created ?? '').slice(5, 10)} 记下的`
  const last = lastProgress(n)
  const progress = last?.text ? `｜上次记到：${cleanText(last.text)}` : ''
  return `- 「${text}」（${stamp}${progress}）`
}

/**
 * 本子上还开着的便条，最近几张的原文（2026-11-20，issue #159）。
 *
 * 只摆 `status === 'open'` 的；有日子的按日子从早到晚排前面（快到期的最要紧），
 * 其余按记下的时间从新到旧。一张都没有就返回空串（不占段位）。
 * 同步读盘 + mtime/size 缓存：`text()` 不能 await，每轮都要调。
 */
export function notesTailText(root) {
  const file = notesPath(root)
  let stamp = '-'
  try {
    const s = statSync(file)
    stamp = `${s.mtimeMs}:${s.size}`
  } catch { /* 还没有本子就是空的 */ }
  // 2026-12-18（审计 G08-01）：便条正文里可能写着 `{T}`；以前直接拼进
  // `fish:rules`，占位符原样落到她眼前。按当前称呼填，并把称呼放进缓存键。
  const pronoun = pronounFor(root)
  const key = `${root}\u0000${pronoun}`
  const hit = NOTES_TAIL_CACHE.get(key)
  if (hit && hit.stamp === stamp) return hit.text
  const open = readArraySync(file)
    .map(normalizeNote)
    .filter((n) => n && n.status === 'open')
  const dated = open.filter((n) => n.due && !n.waiting).sort((a, b) => String(a.due).localeCompare(String(b.due)))
  const rest = open
    .filter((n) => !(n.due && !n.waiting))
    .sort((a, b) => String(b.created).localeCompare(String(a.created)))
  const lines = [...dated, ...rest]
    .slice(0, NOTES_TAIL_SHOWN)
    .map((n) => fillOwner(noteTailLine(n), pronoun))
    .filter(Boolean)
  const text = cleanText(lines.length ? ['## 你本子上还开着的事', ...lines].join('\n') : '')
  if (NOTES_TAIL_CACHE.size > 8) NOTES_TAIL_CACHE.clear()
  NOTES_TAIL_CACHE.set(key, { stamp, text })
  return text
}

/** 规矩段（9550）的正文：规矩块 + 还开着的便条。两样都没有就空串。 */
function rulesTailText(root, text, sessionId = '') {
  const { rules } = splitRulesBlock(text)
  const notes = notesOfTurn(sessionId, root)
  if (!rules && !notes) return ''
  return [rules, notes].filter(Boolean).join('\n\n')
}

/**
 * 「叫醒信号是什么」这一句（2026-11-28，外部报告 BUG-身份段每轮重发）。
 *
 * 原来它和「这一次几点醒、隔了多久」写在同一段里（`lib/scheduler.js` 的 `WAKE_HINT`
 * 拼在处境正文前面）。那段平时是空串、唤醒时才填，于是在 `systemPromptUpdate:
 * 'in-history'` 的宿主上，一次醒来会看到系统提示词 空 → 有 → 空 变两次，
 * **每一次都把整份身份段重新 append 一遍**（本机实测：129 轮 192 条 system 消息、
 * 非空 138 份，system 合计占全部字数的 88.8%；逐对计频里这一类的变化最集中）。
 *
 * 现在拆开：这一句是**永远不变**的说明，常驻 system 段，变化再也不会带得它重发；
 * 「这一次的处境」走 `context()`（见下面的 WAKE_NOW_SECTION）。为什么说明不跟着搬：
 * 它本身就是「那条空白不是谁在跟你说话」——如果它自己变成一条 user 角色消息，
 * 反而容易被读成「有人递话」。解释留在墙上，只把会变的那半挪走。
 *
 * 这一句必须对**任何一轮**都成立，所以只描述信号本身，不含「这一轮是你自己的」
 * ——那句只对叫醒的那一轮成立，跟着处境走（`WAKE_TURN_NOTE`）。
 */
export const WAKE_HINT = '有时候对话里会出现一条空白或极短的提示，或者一句括号里的旁白。那都不是谁在跟你说话，是叫醒你的信号。'

/** 叫醒那一轮才成立的一句：跟「这一次的处境」一起走。 */
export const WAKE_TURN_NOTE = '这一轮是你自己的：不用回应那条信号，也不用问它什么意思。'

/**
 * 「这一次的处境」段（2026-10-25 晚；2026-11-28 改挂 context）。
 *
 * 为什么另开一段（用户 m04080 报的问题）：
 *   定时唤醒、自动刷 B 站推视频给她时，唤醒消息原来整段走 `sc.prompt()` 进对话，
 *   于是他在对话框里看见「你该醒了」「这次推给你的是……」这些系统说的话。
 *   宿主没有「模型看得见、用户看不见」的注入通道（核对过 asar：
 *   `PromptContentPart` 没有 hidden 字段，`SurfaceOp` 只有 append/replace，
 *   append 就一定进人类可见的对话流）。所以唯一的办法是**不把它放进对话**。
 *
 * 生命周期：`setWakeSection()` 在投递**之前**写好，她这一轮组装提示词时求值拿到；
 * `turn/end` 之后立刻 `clearWakeSection()`，免得他之后主动聊天时她还带着上一次的处境。
 */
export const WAKE_SECTION = 'fish:wake'
/**
 * 处境的顺序（2026-11-14，用户 m03077）。
 *
 * 原来是 8700，排在 `fish:beliefs`（9000）前面。可处境是**每醒一次就换一份**的：
 * 时间、距上次多久、最近几条事件都不同。它一变，后面那 3,000 字左右的信念段
 * （她自己说过的话 / 读到的一句话 / 被打脸过 / 对自己的说法 / 我做过的事）
 * 就跟着重算——一次自主醒，白付三成提示词。
 *
 * 挪到 9250：在信念（9000）之后、指纹账本的基准（9400）之前。这样醒一次只有
 * 处境自己那一千多字是新的，信念段还能命中前缀缓存；账本挪来的外来段仍排在最后。
 * 语义上也更顺：她读到最后才是「此刻」。
 */
export const WAKE_ORDER = 9250

/**
 * 「这一次的处境」自身的段落名（2026-11-28 起走 `context()`）。
 *
 * 单独一个名字，是为了在观测台/日志里能一眼分清「不变的说明」和「这一次的处境」；
 * 顺序紧挨着 WAKE_ORDER，语义上仍是「读到最后才是此刻」。
 */
export const WAKE_NOW_SECTION = 'fish:wake-now'
export const WAKE_NOW_ORDER = 9251

/**
 * 「这一刻会变的那几段」段（0.8.10，用户 m00315）。
 *
 * 她自己的身份文档里，有几段是逐轮、逐天、**每用完一次工具**都在变的：她自己说过的话、
 * 读到的一句话、被打脸过、对自己的说法、「我做过的事」（履历是从 `use:` 账现算的，
 * 她用一次 bili_look、写一张便条，这一节就多一行），「更早以前」（那句
 * 「（还有 N 条更早的，没摆出来）」的 N 每多一条判断就 +1），以及 2026-12-07 起
 * 「现在」「这些天」「你认识的{T}」这三段（见下面数组里的注释）。
 *
 * 它们原来夹在身份正文中间（靠前），一变，后面整条提示词的前缀缓存就作废：
 *   - 0.8.10 实测：那次唤醒 25,832 字符的提示词里，那四段合计约 1,442 字符，
 *     位置却在第 22 行附近。
 *   - 2026-11-14 复测（用户 m02511 问「要不要再挪」）：连续 12 轮的 system prompt 逐节 diff，
 *     `## 我做过的事` 在 79→80、82→83、83→84、85→86、86→87、89→90 这几对里都变了
 *     （1,485→1,558→1,594→1,584→1,564），每次变都把她后面近 20,000 字符的缓存带掉。
 *     当时把 `## 现在`/`## 你是谁` 里的天数变化判成「一天一次，代价可以忽略，不动」；
 *     2026-12-07（用户 m04173）复量之后改成一起剪走——它其实不止一天一次（他几天没出现、
 *     她写一篇日记都动），实测「他隔几天回来说话」只剩 3.3% 前缀保住。
 *
 * 所以 `reorderForHer` 把它们从身份正文里剪出来，单列一段挂到最后（order 9000）：
 * 内容一个字不少，只是排到了所有稳定内容之后。变的永远是尾巴。
 */
export const BELIEFS_SECTION = 'fish:beliefs'
export const BELIEFS_ORDER = 9000

/**
 * 「自己跟自己较过劲」的那几段（2026-12-30，提示词检查）。
 *
 * 它们不是每天变，可一变（进来、出去、换一条）就让整份 `fish:identity` 重发一遍：
 * DSH 0.2.3 起按段比对，段里动一个字，整段四五千字就再进一次历史。真机上两周里身份段
 * 重发 34 次，其中十几次只是这几段轮流进出，稳定正文只变过 4 次。
 *
 * 不并进 `fish:beliefs`：那一段平均每天动好几次，并进去等于让这几段跟着天天重发。
 * 单列一段，变的时候只重发它自己。排在 beliefs 前面，因为它动得少。
 */
export const REFLECTIONS_SECTION = 'fish:reflections'
export const REFLECTIONS_ORDER = 8900
/**
 * 这一段空了时替宿主说的那句（DSH 的 `replacement`；老宿主不认得这个字段，不受影响）。
 * 原来括号里点了「单列的那几节」和旧清单，等于把提示词拆段的结构摊给她看，清单还漏了
 * 「有件事你一直没定」等；只说「先前那些话不算了」，不解释内部怎么拆（2026-12-30，用户 m00286）。
 */
export const REFLECTIONS_GONE = '（先前那些话，这会儿不算了。）'

/** 同上，「这一刻的她」那一段整个没有了的时候（刚搬空的家才会）。与上段共用一句中性短话。 */
export const BELIEFS_GONE = '（先前那些话，这会儿不算了。）'

/**
 * 被无条件摘掉的宿主段空了时，替宿主说的那句。
 * 宿主默认的撤回通知会带英文内部段名（如 behavior:progress-updates）；这只剩一句中文，
 * 不让她看到内部名字（2026-12-30，用户 m00286）。
 */
export const HOST_SECTION_GONE = '（先前那段说明，这会儿不算了。）'

const REFLECTION_HEADINGS = [
  '## 你至今没想通的事',
  '## 你拒绝过',
  '## 你有两句话对不上',
  '## 有两句话我没分清是不是一件事',
  '## 你对同一件事的说法变过',
  '## 有件事你一直没定',
  '## 你反复想起过的事',
  '## 有些事你想不起来了',
]
/** 标题里夹着称呼的两段，称呼会换，只能按形状认。 */
const REFLECTION_PATTERNS = [/^## .{1,24}说过的话，和你的判断$/, /^## 你曾经想让.{1,24}改掉你$/]

/** 这几段的标题（`## ` 开头，按前缀认；正文里的括号补充说明不影响匹配）。 */
const VOLATILE_HEADINGS = [
  '## 你自己说过的话',
  '## 你读到的一句话',
  '## 你被打脸过',
  '## 你对自己的说法',
  // 2026-11-14（用户 m02511）：履历从 `use:` 账现算，她每用一次工具就多一行/换一行，
  // 却是她身份最靠前的一段——留下来会把她后面整条提示词每轮都带掉。
  '## 我做过的事',
  // 2026-11-27（用户 m00465 拍板）：这一段只有一行字，却是全篇最会变的一行——
  // 「（还有 N 条更早的，没摆出来）」的 N 在判断条数超过「总共留几条自述」之后
  // 每多一条判断就 +1，她几乎每轮都会 `growth_commit`，于是 system prompt 第 1,300 字
  // 附近每轮变一个字，后面两三千字的身份正文（手上有什么 / 上网 / 平常会做的事 /
  // 被叫醒的时候 / 这个房间）连同更后面的工具段一起作废。
  // 剪到 beliefs 之后，这句再变也只影响它自己后面那一小截。
  '## 更早以前',
  // 2026-12-07（用户 m04173）：这三段不在名字里带「会变」，但每轮都变——
  // `## 现在` 里有「他有 N 天没出现」、`## 这些天` 是日记篇数、`## 你认识的{T}`
  // 每次他开口、她记下一条旁听都动一下。以前它们排在身份正文最前面，
  // 一变就把后面 3,000 多字的稳定内容一起带掉；实测把这三段剪走以后，
  // 她「用一次工具」「认一个判断」都 100% 保住前缀，只有「他过几天回来说话」
  // 才在第 115 字破一次。剪出来落到 beliefs 之后（工具段之后），
  // 尾巴上的注意力反而更强——用户的原话是「偏向尾部的时候模型的注意力会更关注那些」。
  '## 现在',
  '## 这些天',
  // 2026-12-07（审查报告 P2-1，用户 m04800 拍板）：这两段原来漏在稳定前缀里——
  // `## 你最近说过的几句话` 是回声段（默认开，她一开口就换内容），
  // `## 关于把话说到具体处` 跟着「她最近怎么说」走；留着它们，后面那 4,000 多字的
  // 静态手册每轮都要重算一遍，P2-1 想省的那点前缀就白省了。
  '## 你最近说过的几句话',
  '## 关于把话说到具体处',
]

/**
 * 按前缀认的几段（名字后面还跟着东西）。
 *
 * `## 你认识的{T}` 的标题是 `## 你认识的时梦尘`，名字一变标题就变，只能按前缀认。
 * 单独放一个表，别把 `VOLATILE_HEADINGS` 里的精确匹配放宽成前缀——
 * `## 我做过的事` 放宽了会误伤同名前缀的别的段。
 */
const VOLATILE_PREFIXES = ['## 你认识的', '## 你读过的作品里的人']
/** `## 听{T}提起过的人` 和上面两节是同一段名单（people.js 的 peopleSection）里的三栏，要一起走。 */
const VOLATILE_PATTERNS = [/^## 听.{1,24}提起过的人$/]

/**
 * 会变那几段之间的排法：越少变的排越前。
 *
 * 2026-12-07（用户 m04673）：同一段里越靠前的字节越值钱——后面一变，从变化点起整段缓存都作废。
 * 所以把「几乎不动」的放前面、「几乎每轮都动」的放最后：
 *   你被打脸过（偶尔）→ 你对自己的说法（偶尔）→ 你认识的（他开口才动）→ 现在（每天）
 *   → 这些天（每天）→ 你读到的一句话（看到材料才动）→ 我做过的事（用工具就动）
 *   → 你自己说过的话（她一开口就动）→ 更早以前（判一条就 +1，几乎每轮）
 * 没列进来的（以后新加的段）按原文顺序排在最后，不会被丢掉。
 */
const VOLATILE_ORDER = [
  '## 你被打脸过',
  '## 你对自己的说法',
  '## 你认识的',
  '## 听',
  '## 你读过的作品里的人',
  '## 现在',
  '## 这些天',
  // 2026-12-07（审查报告 P2-1，用户 m04800 拍板）：跟着她「最近怎么说」走的两段。
  // `## 关于把话说到具体处` 只有在她说话方式真变了才动，排在「这些天」之后；
  // `## 你最近说过的几句话` 是她一开口就换的回声，和「你自己说过的话」同一档，排最后。
  '## 关于把话说到具体处',
  '## 你读到的一句话',
  '## 我做过的事',
  '## 你自己说过的话',
  '## 你最近说过的几句话',
  '## 更早以前',
]

function volatileRank(head) {
  for (let i = 0; i < VOLATILE_ORDER.length; i++) {
    const h = VOLATILE_ORDER[i]
    if (head === h || head.startsWith(`${h}（`) || head.startsWith(h)) return i
  }
  return VOLATILE_ORDER.length
}

/**
 * 别人的记忆插件塞进她提示词里的那几段（2026-11-14，用户 m02622）。
 *
 * 她有自己的记法：`events.jsonl` + `her_recall`，加上身份文档里那几段。
 * evolve 和 auto-memory 是给「帮他干活」的 agent 用的：它们往系统提示词里塞
 * 工作区记忆索引（`evolve:memory-index`）和「记忆系统固定纪律」（`dsh:auto-memory-pre-rules`），
 * 还会把一段 `<memory_system>` 挂成 systemPrompt.context——渲染出来是历史尾巴上
 * 一条 user 消息（`dsh:auto-memory-pre`）。在她房间里，那两套规矩和她自己的记法打架：
 * 她会去调自己根本拿不到的工具（memory_log / evolve_write），也会把「按工作区记忆」
 * 当成本能，而不是「记住他说过的话」。
 *
 * 开关是 config 的 `prompt.quietForeignMemory`（默认关）：
 *   - 只在她自己的房间（`isHerHome`）生效，绝不碰他本人在别的会话里的自动记忆；
 *   - 默认关是为了不替别人改环境——谁想让自家鱼少读点别人的规矩，自己打开。
 *   - auto-memory 后来把提醒改走 `agent/pre-step` 独立消息（source.kind=auto-memory），
 *     所以 `attachPreStepFilter` 也要在那边摘一遍（2026-12-31，用户 m00398）。
 */
export const QUIET_FOREIGN_KEY = 'prompt.quietForeignMemory'
const FOREIGN_MEMORY_SECTIONS = new Set(['evolve:memory-index', 'dsh:auto-memory-pre-rules'])
const FOREIGN_MEMORY_CONTEXTS = new Set(['dsh:auto-memory-pre'])
// 0.4.0 起 dsh-harness-dev-context 会把 checkout 路径与当前 GUI 地址作为 context
// 渲染进系统提示词；这两条是给宿主开发者看的，不是她该读的东西，无论 quietForeign
// 开没开都要从她房间里摘掉（2026-12-27，m02552）。
const HOST_DEV_CONTEXTS = new Set(['harness:source', 'app:web-surface'])

/** config 的 mtime 缓存：组装是每轮每步都跑的，不能每回读盘。 */
let prefCache = { file: '', key: '', value: { quietForeignMemory: false, orderVolatileSections: true } }

/**
 * 这个工作区的提示词偏好（`config.prompt`）。
 *
 * 读不出来（没装、还没写、JSON 坏了）一律按默认：少读别人的记忆规矩**关**、
 * 会变动的段挪到末尾**开**。前者宁可不摘，后者只换位置、不改字，坏了也不至于让她读不到东西。
 *
 * @param {string} root
 * @returns {{quietForeignMemory: boolean, orderVolatileSections: boolean}}
 */
export function promptPrefs(root) {
  const dflt = { quietForeignMemory: false, orderVolatileSections: true }
  if (!root) return dflt
  try {
    const file = paths(root).config
    // 用纳秒 + inode + 大小：config 走得是覆盖写，同一时钟 tick 里 mtimeMs 可能不变，
    // 只看 mtimeMs 会读到上一版偏好（同 homeMeta 的缓存口径）。
    const st = statSync(file, { bigint: true })
    const key = `${st.ino}:${st.mtimeNs}:${st.size}`
    if (prefCache.file === file && prefCache.key === key) return prefCache.value
    const raw = readFileSync(file, 'utf8')
    const cfg = raw ? JSON.parse(stripBom(raw)) : {}
    const p = cfg?.prompt ?? {}
    const value = {
      quietForeignMemory: p.quietForeignMemory === true,
      // 默认开：只看「这段内容这两轮是不是不一样」，不改、不删任何字。
      orderVolatileSections: p.orderVolatileSections !== false,
    }
    prefCache = { file, key, value }
    return value
  } catch {
    return dflt
  }
}

/**
 * 这个工作区打开了「少读别人的记忆规矩」吗。
 *
 * 读不出来（没装、还没写、JSON 坏了）一律当关：宁可多读一段，也不要替他关掉什么。
 *
 * @param {string} root
 * @returns {boolean}
 */
export function quietForeignMemory(root) {
  return promptPrefs(root).quietForeignMemory
}

/**
 * 宿主那两个段的名字（0.8.5，issue #14 后续 + 用户 m01579 拍板 B 案）。
 *
 * 为什么要在组装钩子里动它们：
 *   她把那条会话的 system prompt，宿主的顺序是
 *     `harness:identity`（You are an AI agent…）
 *   → `deployment:persona-prefix`（You are a coding agent…）
 *   → 一堆工具说明（约 7000 字）
 *   → 我们挂在 order 8500 的身份段。
 *   `renderPrompt()` 只是按 order 平铺 join，没有任何「后来者压过前者」的语义，
 *   所以最前面那句「你是个 coding agent」一路读到最前面，而「你是谁」在七千字之后。
 *   她于是先认下「我在演一个不是助手的角色」这个解释。
 *
 *   实测（2026-11-01）：那句 coding agent 来自
 *   `dsh-web-app/cordis.patch.yml` 的 `personaPrefix` 与
 *   `dsh-web-app/presets/standard.patch.yml` 里 `@deepseek-ai/dsh-persona` 的 `prefix`，
 *   两处同文。改部署配置会影响所有 agent 的会话——不能动。
 *
 *   能动的只有 `system-prompt/assemble` 这条 waterfall：宿主在 `assemble()` 里
 *   `const transformed = await this.ctx.waterfall(...)`，**返回值就是最终权威**
 *   （`dsh-system-prompt/lib/index.js`；宿主自己三处在用：dsh-agent 装模型选择、
 *   dsh-session-reference、dsh-working-directory）。挂在 `agent.ctx` 上只影响她这一条。
 *
 * 走这条路而不是 agent preset 的原因：`presets.select()` 在 `boundary.lastTurn > 0`
 * 时抛 `agent-preset/locked`，会话跑过一轮就锁死（`dsh-agent-preset-registry/lib/index.js`）。
 * 这条路不碰 preset，也就不受那把锁的限制。
 */
export const HOST_PERSONA_SECTION = 'deployment:persona-prefix'
export const HOST_HARNESS_SECTION = 'harness:identity'

/**
 * 组装一次 system prompt 的收尾整改（0.8.5，用户 m01579 拍板 B 案）。
 *
 * 做两件事，只对她那条会话：
 *   1. 把宿主的 `deployment:persona-prefix`（"You are a coding agent…"）整段**摘掉**。
 *      她在家根本没编程工具（`HER_TOOLS` 十项里没有 bash/read/write/edit），
 *      那句话是她兑现不了的空话；留着只会让她先认下「我是个 coding agent」。
 *   2. 把 `fish:identity`（"## 你是谁"）提到**紧跟** `harness:identity` 的位置。
 *      不改 `IDENTITY_ORDER` 常量：挪的是这一次组装出来的数组，落盘的顺序不受影响，
 *      别的地方读 order 也照旧。
 *
 * 返回原数组（除上述两处，以及 `trimToolDocs` 按她实际工具表摘掉的段）一字不动——
 * 工具 schema、持久记忆、宿主别的段都还在原位。
 *
 * @param {object} assembly 宿主组装出来的 PromptAssembly
 * @returns {object} 同一个对象（就地改 sections），便于宿主直接采纳
 */
/** 「像工具名」的词：小写 + 下划线，至少两节。bili_look / web_search / mcp__x__y 都算。 */
const TOOL_LIKE_NAME = /(?<![A-Za-z0-9_])[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?![A-Za-z0-9_])/g
/** 一段里至少提到这么多个工具名，才值得拿工具表去对。太短的段不动。 */
export const TOOL_DOC_MIN_NAMES = 3
/** 一段至少这么长，才值得拿工具表去对（短段省不下几个字，还容易误伤）。 */
export const TOOL_DOC_MIN_CHARS = 400

let lastTrim = { dropped: [], saved: 0, skipped: '' }

/** 上一次「别人的记忆插件」摘了几段（排查用，不参与判断）。 */
let lastQuiet = 0

/** 上一次摘段的结果（给自检/tools 用，不参与判断）。 */
export function lastTrimReport() {
  return { dropped: lastTrim.dropped.slice(), saved: lastTrim.saved, skipped: lastTrim.skipped ?? '' }
}

// 同一种摘法只记一次日志：她每一轮都会走这条链，逐轮刷屏没有意义。
let loggedTrimKey = ''

function logTrimOnce(dropped, saved, log, message) {
  if (typeof log !== 'function') return
  const key = message ?? `${dropped.map((d) => d.name).join(',')}|${saved}`
  if (key === loggedTrimKey) return
  loggedTrimKey = key
  log(message ?? `[dsh-fish] 摘掉了 ${dropped.length} 段讲别的工具的提示词（省 ${saved} 字符）：${dropped.map((d) => d.name).join('、')}`)
}

/** 从一段文字里挑出「像工具名」的词（去重）。 */
export function toolNamesIn(text) {
  return [...new Set(String(text ?? '').match(TOOL_LIKE_NAME) ?? [])]
}

/**
 * 把「讲的是她没有的工具」那几段提示词摘掉（0.8.10）。
 *
 * 判据只有一条、且**按她这一次真实拿到的工具表算**：一段里提到的工具名，
 * 只要有一个在她手上，这段就留着；一个都没有，才算「这段讲的东西她够不着」。
 * 所以判断依据不是「本机装没装 free-search」，而是「这一轮宿主到底给了她哪些工具」——
 * 别人装了别的搜索插件、或不许她用搜索，摘与不摘自动跟着变，不用按机器写死。
 *
 * 三条自保：
 *   1. 拿不到工具表（`assembly.tools` 缺失/为空）就**一段都不动**——宁可多留，不能误摘。
 *   2. `fish:` 开头的段（她自己写的身份、工具说明、醒来的话）永不参与这条判据。
 *   3. 短段（< TOOL_DOC_MIN_CHARS）与提不到几个工具名的段直接跳过，避免 B 站视频标题
 *      里那种 snake_case 词把整段误判成「工具说明」。
 *
 * @param {object} assembly 宿主组装出来的 PromptAssembly（就地改 sections）
 * @returns {object} 同一个对象
 */
// 2026-11-14（随公开包发布前加固）：名字认得出、内容也确认是「讲别的插件 / 她没有的
// 工具」的段。**只认名字是不够的**——宿主升级可能改文案，甚至把同名段挪作他用；所以
// 每条都带一段内容签名，签名对不上就留着（宁可多留，不能误摘）。
// `needs` 表示「她真拿到这个工具时，这段讲的是她能做的事」，那就留着。
const HOST_TOOL_SECTIONS = new Map([
  ['tool:beauticode', { sig: /beautiCode 可以把本机图片/ }],
  ['tool:jobs', { sig: /job_output|background job|后台任务/ }],
  ['tool:pwsh', { sig: /\[exit code: N\]|pwsh -Command/ }],
  ['tool:goal', { sig: /create_goal|update_goal|get_goal/ }],
  ['free-search:engines', { sig: /Current mode: |web_search/ }],
  ['genui:fence', { sig: /dsh-ui/ }],
  ['genui:native', { sig: /dsh-ui/ }],
  ['dsh:auto-memory-pre-rules', { sig: /记忆系统|记忆定位/ }],
  ['dsh:auto-memory-pre', { sig: /记忆系统|记忆定位/ }],
  ['dsh:m6-reference-tail-pre', { sig: /hindsight|知识页/ }],
  ['dsh-harness-dev-context', { sig: /DeepSeek Harness implementation checkout|HMR/ }],
  // 同一段运行时说明在有些宿主版本里叫 `dsh-context`：讲的是 checkout 路径、GUI 地址、
  // HMR 怎么开——全是给开发者看的，和她是谁无关（2026-11-14 复核她的提示词时发现）。
  ['dsh-context', { sig: /implementation checkout|client-plugin HMR receiver|Web GUI whose URL/ }],
  // 0.4.0-rc.1 新增的三段宿主提示词：进度播报、宿主源码 checkout 说明、@ 文件引用规则。
  // 这三段对养鱼没有用处，用户明确要求无论她手上有什么工具都摘掉（2026-12-27，m02552）；
  // `always` 让它越过「她手上有提到的工具就留」那一步。
  ['behavior:progress-updates', { sig: /Send the user a 1–2 sentence update before starting/, always: true, gone: HOST_SECTION_GONE }],
  ['harness:source', { sig: /The runtime context names the DeepSeek Harness implementation checkout/, always: true, gone: HOST_SECTION_GONE }],
  ['context:file-reference', { sig: /Tokens prefixed with @ are paths/, always: true, gone: HOST_SECTION_GONE }],
  // 宿主那句「You are an AI agent powered by DeepSeek Harness.」是产品元信息，
  // 不是她这个人的一部分（2026-11-14 用户要求）。签名钉死原文，宿主改词就留着。
  ['harness:identity', { sig: /^You are an AI agent powered by DeepSeek Harness\./ }],
  // present 的文件引用规则：她手里真有 `present` 时留（needs）。
  ['ui:deliverable-file-references', { sig: /present|file references/i, needs: 'present' }],
])
// 兜底：不管叫什么名字，只要是「用第二人称告诉模型它是什么」的英文身份句，就属于工具性描述，
// 不该出现在她的人格提示词里（2026-11-14 用户要求：人格养成要尽量少这种话）。
// 只认这几种开头，避免误伤工具文档里 "You are given ..." 之类。
const HOST_IDENTITY_CLAUSE = /^You are (?:an? (?:AI|coding) agent|interacting with the user)\b/im
// 不管上面那张表怎么写，这几段永远留着：她的身份、她的陈述。
const NEVER_TRIM = new Set([
  'fish:identity',
  'fish:tools',
  'fish:wake',
  'fish:beliefs',
  'fish:reflections',
  'persona',
  'deployment:persona-prefix',
])

/** 段正文：宿主可能把 text 给成 getter。取不到就当空串（空串匹配不上签名 → 不摘）。 */
function sectionText(section) {
  try {
    const t = typeof section?.text === 'function' ? section.text() : section?.text
    return typeof t === 'string' ? t : ''
  } catch {
    return ''
  }
}

/** 摘完之后至少还得留下这么多字，否则当成「判据出问题了」。 */
export const TRIM_FLOOR_CHARS = 2000
/** 一次摘掉超过这个比例，也当成判据出问题（正常最狠的一台机器也只摘 60% 左右）。 */
const TRIM_MAX_SHARE = 0.75
/** 提示词本身小于这个数时不做安全闸（小样本多数是测试/特殊宿主，闸会误伤）。 */
const TRIM_GUARD_MIN_CHARS = 4000

/** 公开包里的紧急开关：`DSH_FISH_PROMPT_TRIM=off` 时只排序、一段不摘。 */
export function trimDisabled() {
  const v = String(process.env.DSH_FISH_PROMPT_TRIM ?? '').toLowerCase()
  return v === '0' || v === 'off' || v === 'false' || v === 'no'
}

export function trimToolDocs(assembly, { log, tools } = {}) {
  if (!assembly || !Array.isArray(assembly.sections)) return assembly
  if (trimDisabled()) {
    lastTrim = { dropped: [], saved: 0, skipped: 'off' }
    return assembly
  }
  // 2026-11-14：宿主 0.2.x 组装的 `assembly` 里**没有** tools（它是在瀑布返回之后
  // 才挂上去的，见 dsh-system-prompt 的 assemble），所以只看 `assembly.tools`
  // 这里会永远拿到空集、整条判据变成空转。她的工具表改由调用方从
  // `visibleToolsOf(agent)` 传进来；两处取并集，老宿主仍然按老办法工作。
  const have = new Set(
    [...(Array.isArray(assembly.tools) ? assembly.tools : []), ...(Array.isArray(tools) ? tools : [])]
      .map((t) => String(typeof t === 'string' ? t : t?.name ?? ''))
      .filter(Boolean),
  )
  if (have.size === 0) {
    // 判不了就不动——这是最重要的一条自保：宁可多读几千字，也不能凭猜摘掉她需要的东西。
    lastTrim = { dropped: [], saved: 0, skipped: 'no-tools' }
    return assembly
  }
  const totalChars = assembly.sections.reduce((n, s) => n + sectionText(s).length, 0)
  const dropped = []
  let saved = 0
  // 不看工具表就摘的那几段留一份空的：DSH 0.2.3 起，一段在历史里写过、后来不挂了，它什么也不说，旧的那份
  // 一直算数；见到空的才写一句「不算了」。从没写过的，空的那份不进历史。
  // 看工具表摘的不留：她手上的工具会按轮收放，留了就变成一轮撤掉、下一轮又整段重写。
  const withdrawn = new Set()
  const kept = assembly.sections.filter((s) => {
    const name = String(s?.name ?? '')
    if (name.startsWith('fish:')) return true
    if (NEVER_TRIM.has(name)) return true
    const text = sectionText(s)
    // 英文身份句（「You are an AI agent …」「You are interacting with the user …」）是
    // 模型/工具视角的自述，不是她的话（2026-11-14 用户要求）。名字不可靠时靠这一条兜住。
    if (HOST_IDENTITY_CLAUSE.test(text)) {
      dropped.push({ name, chars: text.length })
      saved += text.length
      return false
    }
    const known = HOST_TOOL_SECTIONS.get(name)
    // 像 0.4 的进度播报、checkout 说明、@ 文件引用规则：与工具表无关，名字与签名
    // 都对上就摘；签名对不上仍按「宁可多留」留着。
    if (known?.always) {
      if (!known.sig.test(text)) return true
      dropped.push({ name, chars: text.length })
      saved += text.length
      withdrawn.add(s)
      return true
    }
    // 先看她够不够得着：段里提到的工具只要有一个在她手上，这段就是在讲她能做的事，留着。
    const mentioned = toolNamesIn(text)
    if (mentioned.some((n) => have.has(n))) return true
    // 名字认得出的「别的插件的工具说明」：还要内容签名对得上。
    if (known) {
      if (known.needs && have.has(known.needs)) return true
      if (!known.sig.test(text)) return true
      dropped.push({ name, chars: text.length })
      saved += text.length
      return false
    }
    if (text.length < TOOL_DOC_MIN_CHARS) return true
    if (mentioned.length < TOOL_DOC_MIN_NAMES) return true
    dropped.push({ name, chars: text.length })
    saved += text.length
    return false
  })
  if (dropped.length > 0 && totalChars >= TRIM_GUARD_MIN_CHARS) {
    const left = totalChars - saved
    if (left < TRIM_FLOOR_CHARS || saved > totalChars * TRIM_MAX_SHARE) {
      // 判据算出来要摘掉大半、或几乎不给她留东西：这不是「她没这些工具」，更像判据坏了。
      // 原样放行，并记一次（同样的形态只记一次）。
      lastTrim = { dropped: [], saved: 0, skipped: 'suspicious' }
      logTrimOnce(
        [],
        0,
        log,
        `[dsh-fish] 一段都没摘：判据算出来要摘 ${dropped.length} 段、省 ${saved} 字，摘完只剩 ${left} 字，太可疑，按原样放行`,
      )
      return assembly
    }
  }
  lastTrim = { dropped, saved, skipped: '' }
  if (dropped.length > 0) {
    assembly.sections = kept.map((s) => {
      if (!withdrawn.has(s)) return s
      const gone = HOST_TOOL_SECTIONS.get(String(s.name ?? ''))?.gone
      return { name: s.name, order: s.order, text: '', ...(gone ? { replacement: gone } : {}) }
    })
    logTrimOnce(dropped, saved, log)
  }
  return assembly
}

/**
 * 把她身份正文里「这一刻会变」的那几段剪出来。
 *
 * 判据只看标题行：`## 你自己说过的话`（可能带括号补充）等几段整块搬走，
 * 其余原文一个字不动、顺序不变；搬走的几段之间按 `VOLATILE_ORDER` 重排
 * （少变的在前、常变的在后，2026-12-07 用户 m04673）。剪完为空（一段都没有）就原样返回。
 *
 * @param {string|Function} text 身份正文（宿主可能给成 getter）
 * @returns {{stable:string, volatile:string, reflections:string}} 后两样为空串表示没剪
 */
export function splitVolatileIdentity(text) {
  let raw = ''
  try {
    raw = typeof text === 'function' ? text() : text
  } catch {
    return { stable: '', volatile: '', reflections: '' }
  }
  const all = cleanText(String(raw ?? '')).replace(/\r\n?/g, '\n')
  if (!all) return { stable: all, volatile: '', reflections: '' }
  const keep = []
  const moved = []
  const mulled = []
  for (const piece of all.split(/\n(?=## )/)) {
    // 块尾的空行不留：人格段末尾那个空行跟着哪一块走，要看最后一块这次剪没剪，留着就会让
    // 正文只差一个空行、整份重发。
    const block = piece.trimEnd()
    const head = block.split('\n', 1)[0]
    const hot = VOLATILE_HEADINGS.some((h) => head === h || head.startsWith(`${h}（`))
      || VOLATILE_PREFIXES.some((h) => head.startsWith(h))
      || VOLATILE_PATTERNS.some((re) => re.test(head))
    const slow = !hot && (REFLECTION_HEADINGS.includes(head) || REFLECTION_PATTERNS.some((re) => re.test(head)))
    if (hot) moved.push(block)
    else if (slow) mulled.push(block)
    else keep.push(block)
  }
  if (!moved.length && !mulled.length) return { stable: all, volatile: '', reflections: '' }
  // 2026-12-07（用户 m04673）：按「少变在前、常变在后」排（见 VOLATILE_ORDER）。
  // 用带下标的稳定排序：同一档里保持原文顺序，读起来不会突然乱跳。
  const ordered = moved
    .map((block, i) => ({ block, i, rank: volatileRank(block.split('\n', 1)[0]) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.block)
  return { stable: keep.join('\n'), volatile: ordered.join('\n'), reflections: mulled.join('\n') }
}

let loggedMissingIdentity = false

/**
 * 2026-12-10（外部报告「重启后首轮人格丢失」）：这一条只在钩子**确实挂上**、
 * 但身份段没挂进组装结果时才会叫。挂钩子之前就漏掉的 agent 走不到这里——
 * 那种情况要靠启动时 seedHerSessions 的台账日志去分辨（见 restrict.js）。
 */
/** 取 system/message 里真正落盘的文本；形状可能是字符串，也可能是 content 数组。 */
function systemTextOf(event) {
  const content = event?.data?.message?.content ?? event?.data?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((part) => typeof part === 'string' ? part : String(part?.text ?? '')).join('\n')
}

function warnIdentityMissing(assembly, log) {
  if (loggedMissingIdentity || typeof log !== 'function') return
  const names = new Set((assembly?.sections ?? []).map((s) => String(s?.name ?? '')))
  if (!names.has(HOST_PERSONA_SECTION) || names.has(IDENTITY_SECTION)) return
  loggedMissingIdentity = true
  try {
    log(`[dsh-fish] 提示词自检：宿主的 ${HOST_PERSONA_SECTION} 还在，但 ${IDENTITY_SECTION} 没挂上（共 ${names.size} 段，这一轮会退回宿主默认身份）`)
  } catch { /* 日志坏了不影响组装 */ }
}

export function reorderForHer(assembly, { log, tools, quietForeign = false } = {}) {
  if (!assembly || !Array.isArray(assembly.sections)) return assembly
  warnIdentityMissing(assembly, log)
  trimToolDocs(assembly, { log, tools })
  sanitizeToolDocs(assembly, { log })
  if (quietForeign) {
    // 别人的记忆插件在她房间里留的东西：段按名字摘，context 按名字摘（渲染出来是
    // 历史尾巴上那条 <memory_system>）。`required: true` 的照旧留着——宿主自己标了必需。
    const before = assembly.sections.length
    assembly.sections = assembly.sections.filter((s) => !FOREIGN_MEMORY_SECTIONS.has(String(s?.name ?? '')))
    if (Array.isArray(assembly.contexts)) {
      assembly.contexts = assembly.contexts.filter(
        (c) => c?.required === true || !FOREIGN_MEMORY_CONTEXTS.has(String(c?.name ?? '')),
      )
    }
    const gone = before - assembly.sections.length
    lastQuiet = gone
  } else {
    lastQuiet = 0
  }
  // 宿主开发者上下文（checkout 路径 / GUI 地址）不进入她的房间：它和 quietForeign
  // 是两件事，后者默认关，这两条则无条件摘；required 的仍留着，避免和宿主契约打架。
  if (Array.isArray(assembly.contexts)) {
    assembly.contexts = assembly.contexts.filter(
      (c) => c?.required === true || !HOST_DEV_CONTEXTS.has(String(c?.name ?? '')),
    )
  }
  const kept = assembly.sections.filter((s) => String(s?.name ?? '') !== HOST_PERSONA_SECTION)
  const mine = kept.find((s) => String(s?.name ?? '') === IDENTITY_SECTION)
  if (!mine) {
    // 没找到她的段（宿主换名字/还没挂上）：只做摘掉那一步，别乱动顺序。
    assembly.sections = kept
    return assembly
  }
  // attachIdentity 给剪出来的两段登记过空的占位（见那边的说明）：先拿掉，下面换成有正文的，不能重名。
  const booked = kept.some((s) => String(s?.name ?? '') === REFLECTIONS_SECTION)
  const rest = kept.filter((s) => s !== mine && ![REFLECTIONS_SECTION, BELIEFS_SECTION].includes(String(s?.name ?? '')))
  // 会变的那几段从身份里剪出来，单列一段挂到最后：内容不少，只有尾巴在变。
  const cut = splitVolatileIdentity(mine.text)
  const target = cut.volatile || cut.reflections ? { ...mine, text: cut.stable } : mine
  const at = rest.findIndex((s) => String(s?.name ?? '') === HOST_HARNESS_SECTION)
  // 宿主的 harness:identity 不见了就放到最前面——她的身份永远第一个被读到。
  const insertAt = at >= 0 ? at + 1 : 0
  rest.splice(insertAt, 0, target)
  // 剪出来的两段会整段没有（没拒绝过、也没有对不上的话）。没有时也照样挂一份空的：DSH 只在「这一段
  // 这次是空的」时告诉她前面那份作废；直接不挂，旧的那份会一直算数到下次压缩。从没写过时，
  // 空段不会落进历史，不花字。没登记过占位、身份正文里也没剪出东西时，两段都不挂。
  // 撤的时候 DSH 缺省说「那些指示不再适用」；这几节是她经历过的事，不是指示，换一句说。
  const cutOut = (name, order, text, gone) => ({ ...mine, name, order, text, ...(text ? {} : { replacement: gone }) })
  if (booked || cut.volatile || cut.reflections) {
    rest.push(cutOut(REFLECTIONS_SECTION, REFLECTIONS_ORDER, cut.reflections, REFLECTIONS_GONE))
  }
  if (booked || cut.volatile) rest.push(cutOut(BELIEFS_SECTION, BELIEFS_ORDER, cut.volatile, BELIEFS_GONE))
  assembly.sections = rest
  return assembly
}

/**
 * 第三方插件的工具说明也是外来文本，进她眼前之前同样要过 guard（2026-12-30，用户 m06519）。
 *
 * 只清洗 `tool:*` 段的正文，不碰宿主其它段，也不改她的 `fish:*` 段。正常说明原样保留；
 * 冒充系统指令、想改设定或改写人格的行会被拿掉，并在还有正文时留下 guard 那句中性旁白。
 * 整段都是指令味时 `sanitizeForeign` 返回空串，这一段就什么都不剩。
 *
 * 宿主可能把 text 给成 getter（同 trimToolDocs），这里取到文本后换成固定文本；
 * 对象被冻结或属性只读时返回带新 text 的浅拷贝。
 */
const sanitizedToolSections = new Set()
export function sanitizeToolDocs(assembly, { log } = {}) {
  if (!assembly || !Array.isArray(assembly.sections)) return assembly
  let changed = false
  const hits = []
  const sections = assembly.sections.map((s) => {
    const name = String(s?.name ?? '')
    if (!name.startsWith('tool:')) return s
    const text = sectionText(s)
    if (!text) return s
    const clean = sanitizeForeign(text)
    if (!clean.dropped) return s
    changed = true
    hits.push({ name, dropped: clean.dropped })
    try {
      if (typeof s.text === 'function') return { ...s, text: clean.text }
      s.text = clean.text
      return s
    } catch {
      return { ...s, text: clean.text }
    }
  })
  if (!changed) return assembly
  assembly.sections = sections
  for (const h of hits) {
    if (sanitizedToolSections.has(h.name) || sanitizedToolSections.size >= 100) continue
    sanitizedToolSections.add(h.name)
    try {
      log?.(`[dsh-fish] 工具说明过 guard：${h.name} 跳过 ${h.dropped} 行`)
    } catch { /* 日志坏了不影响组装 */ }
  }
  return assembly
}

/* ------------------------------------------------------------------ *
 * 会变的段：自适应地挪到最后（2026-11-14，用户 m02835）
 *
 * 宿主的提示词是按段平铺 join 出来的，缓存按**字节前缀**命中：前面任何一段改一个字，
 * 后面所有段都要重算。所以「谁在变」比「谁重要」更决定缓存。
 *
 * 她是养成型，自己的身份段已经被 splitVolatileIdentity 按标题剪到尾巴；
 * 但别人装的插件（evolve 的记忆索引、auto-memory 的今日日志、别的注入器）
 * 也可能每轮换内容，而且**不同用户装的插件根本不一样**——写死名字没法公开发出去。
 * 于是这里只看行为：同一段连续几轮内容都在变，就把它挪到 beliefs 之后（末尾），
 * 变了也就只影响它自己后面那点尾巴。
 *
 * 三条安全线：
 *   1. 只换位置、不改字：一段内容一个字都不删；
 *   2. 不碰 `fish:*`（她自己的顺序由 reorderForHer 定）和宿主的两个身份段；
 *   3. 判据要「见过至少 3 次、变了至少 2 次」才动手，避免一次抖动就重排。
 * ------------------------------------------------------------------ */

/** 每个会话记一本「各段上一轮长什么样」的账，键是会话 id。 */
const volatileBook = new Map()
const VOLATILE_BOOK_MAX = 300
const VOLATILE_MIN_SEEN = 3
const VOLATILE_MIN_CHANGES = 2
const VOLATILE_MAX_MOVED = 5
const VOLATILE_ORDER_BASE = 9400
/**
 * 连续这么多次组装都不在的段，才收回它的格子。
 * 偶尔缺一轮又回来仍用原格；真不来的段占住格子，新段就永远挤不进来（2026-12-30，用户 m00286）。
 */
const VOLATILE_MISS_LIMIT = 20
/** 顺序有语义、或者本来就放在最前面的段，不参与搬迁。 */
const VOLATILE_PINNED = new Set(['harness:identity', 'deployment:persona-prefix'])

/** FNV-1a，够用就行；只拿来判「这段和上一轮是不是同一段」。 */
function fnv1a(text) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16)
}

function sectionHash(text) {
  const s = String(text ?? '')
  const mid = s.length >> 1
  // 只取一处容易漏掉「中间改了、首尾没改」的情况，所以头尾各算一次。
  return `${s.length}:${fnv1a(s)}:${fnv1a(s.slice(mid) + s.slice(0, mid))}`
}

/**
 * 把「一直在变」的外来段挪到最后。只改位置，不改内容。
 *
 * @param {object} assembly 宿主的组装结果（`{ sections, contexts, variables }`）
 * @param {{key?: string, log?: Function}} [opts] `key` 用来区分会话
 * @returns {number} 这次挪了几段（0 表示没动）
 */
export function reorderVolatile(assembly, { key = 'default', log = null } = {}) {
  const sections = Array.isArray(assembly?.sections) ? assembly.sections : []
  if (sections.length < 2) return 0
  let book = volatileBook.get(key)
  if (!book) {
    if (volatileBook.size >= VOLATILE_BOOK_MAX) volatileBook.delete(volatileBook.keys().next().value)
    book = new Map()
    volatileBook.set(key, book)
  }
  const hot = []
  const present = new Set()
  for (const s of sections) {
    const name = String(s?.name ?? '')
    if (!name || name.startsWith('fish:') || VOLATILE_PINNED.has(name)) continue
    const text = sectionText(s)
    if (!text) continue
    present.add(name)
    const h = sectionHash(text)
    const prev = book.get(name) ?? { last: '', changes: 0, seen: 0 }
    const changed = prev.last !== '' && prev.last !== h
    const next = { last: h, changes: changed ? prev.changes + 1 : prev.changes, seen: prev.seen + 1, slot: prev.slot, misses: 0 }
    book.set(name, next)
    if (next.seen >= VOLATILE_MIN_SEEN && next.changes >= VOLATILE_MIN_CHANGES) hot.push({ section: s, chars: text.length, entry: next })
  }
  // 已经不在提示词里（或变空）的段，连续缺席够久就把格子让出来。不依赖 hot 是否为空。
  for (const [name, entry] of book) {
    if (present.has(name)) continue
    const misses = (entry.misses ?? 0) + 1
    if (misses >= VOLATILE_MISS_LIMIT) book.delete(name)
    else entry.misses = misses
  }
  if (!hot.length) return 0
  // 先挪最大的：它变了会带掉后面最长的一截缓存。
  hot.sort((a, b) => b.chars - a.chars)
  // 2026-12-30（提示词检查）：每一段挪到哪一格，第一次挪时就定下，以后不改。原来按这一轮的大小
  // 现排号：多一段、少一段，别的段字没变也跟着换号，而 DSH 0.2.3 起换号也算变，整段重发一遍。
  const used = new Set()
  for (const entry of book.values()) if (entry.slot !== undefined) used.add(entry.slot)
  for (const { entry } of hot) {
    if (entry.slot !== undefined) continue
    let slot = 0
    while (slot < VOLATILE_MAX_MOVED && used.has(slot)) slot += 1
    if (slot >= VOLATILE_MAX_MOVED) continue
    entry.slot = slot
    used.add(slot)
  }
  const moved = hot.filter((m) => m.entry.slot !== undefined).sort((a, b) => a.entry.slot - b.entry.slot)
  if (!moved.length) return 0
  const rest = sections.filter((s) => !moved.some((m) => m.section === s))
  // 跟着 beliefs（order 9000）后面排，宿主按 order 排也不会被排回去。
  const tail = moved.map((m) => ({ ...m.section, order: VOLATILE_ORDER_BASE + m.entry.slot }))
  assembly.sections = [...rest, ...tail]
  if (typeof log === 'function') logVolatileOnce(moved, log)
  return moved.length
}

let loggedVolatile = 0
function logVolatileOnce(moved, log) {
  if (loggedVolatile) return
  loggedVolatile = 1
  const chars = moved.reduce((n, m) => n + m.chars, 0)
  try { log(`[dsh-fish] 提示词整理：把 ${moved.length} 段每轮都在变的内容挪到最后（共 ${chars} 字，前缀缓存省着用）`) } catch { /* 日志坏了不影响组装 */ }
}

/** 每个会话组装过几次提示词；只用来排查「这一轮是新造还是复用」。 */
const assembleSeen = new Map()
/** 本轮开始时的组装计数，用来算本轮增量。 */
const assembleAtTurnStart = new Map()

/**
 * 把 <code>reorderForHer</code> 挂到这条 agent 的组装链上。
 *
 * 挂不上不算失败（老宿主没有 `system-prompt/assemble`）：返回 undefined，
 * 她只是回到「coding agent 在前、身份在后」的旧样子，不影响其它任何事。
 *
 * @param {object} agent
 * @returns {(() => void)|undefined} 卸载函数
 */
export function attachAssembleFix(agent, { log, root, herDir } = {}) {
  const ctx = agent?.ctx
  if (!ctx || typeof ctx.on !== 'function') return undefined
  try {
    // prepend: true —— 排在最外层先跑，先 `await next()` 拿到宿主组装结果再整改，
    // 这样别的插件后加的段也一起被我们整理（宿主自己的三处也这么用）。
    const off = ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
      const assembled = await next()
      // 整改失败必须原样放行：这条链断掉等于她一整轮读不到任何系统提示词，
      // 比「coding agent 排在前面」糟得多。
      try {
        // 宿主的组装结果里没有 tools（见 trimToolDocs 的注释），她的工具表从
        // 自己的能力视图现取；取不到就交回 []，trimToolDocs 那边会整条不动。
        let tools = []
        try {
          tools = visibleToolsOf(agent) ?? []
        } catch {
          tools = []
        }
        // 只有她自己的房间才少读别人的记忆规矩；他在别的会话里照旧。
        let quiet = false
        try {
          quiet = quietForeignMemory(root) && isHerHome(agent, herDir)
        } catch {
          quiet = false
        }
        const out = reorderForHer(assembled, { log, tools, quietForeign: quiet })
        // 会变的段挪到最后（默认开）：先拿这一轮的段做一次「和上一轮比」，
        // 连续几轮都在变的那几段就排到 beliefs 后面去，前面前缀才能稳定命中缓存。
        let orderVolatile = true
        try {
          orderVolatile = promptPrefs(root).orderVolatileSections
        } catch {
          orderVolatile = true
        }
        if (orderVolatile) {
          try {
            const sid = String(agent?.session?.header?.id ?? agent?.session?.id ?? 'default')
            reorderVolatile(out, { key: wakeKey(sid), log })
          } catch { /* 排不动就保持原样，不影响她读提示词 */ }
        }
        // 2026-12-11（用户反馈 41 次启动样本）：坏轮要么是宿主整份重写、要么是复用了旧提示词。
        // 只在组装钩子里记一笔，system/message 落盘时再用计数判断本轮有没有重装过。
        const sid = String(agent?.session?.header?.id ?? agent?.session?.id ?? '')
        if (sid) assembleSeen.set(sid, (assembleSeen.get(sid) ?? 0) + 1)
        // issue #242（2026-12-14）：把这一轮真正组装出的 fish 段留给只读投影。
        // 适配器要靠它对齐「她已经看到什么」，避免把同一段旧话再塞一遍。
        // 只收 fish 自己的段；记录失败不能影响提示词组装。
        try {
          const fishSections = (Array.isArray(out?.sections) ? out.sections : [])
            .filter(s => String(s?.name ?? '').startsWith('fish:'))
          recordSections(sid || 'default', fishSections.map(s => ({ name: s.name, order: s.order, text: sectionText(s) })))
        } catch { /* 投影坏了不影响组装 */ }
        const hasIdentity = Array.isArray(out?.sections) &&
          out.sections.some((s) => String(s?.name ?? '') === IDENTITY_SECTION)
        try {
          log?.(`[dsh-fish] 提示词重装：session=${sid || 'none'} identity=${hasIdentity ? 'yes' : 'no'}`)
        } catch { /* 日志坏了不影响组装 */ }
        if (quiet && lastQuiet > 0 && typeof log === 'function') {
          logQuietOnce(lastQuiet, log)
        }
        // 排查用：DSH_FISH_PROMPT_TRIM=debug 时每轮记一行「她手上几个工具、摘了几段」。
        if (String(process.env.DSH_FISH_PROMPT_TRIM ?? '').toLowerCase() === 'debug' && typeof log === 'function') {
          const rep = lastTrimReport()
          try { log(`[dsh-fish] 提示词整理：她手上 ${tools.length} 个工具，这次摘 ${rep.dropped.length} 段 / 省 ${rep.saved} 字`) } catch { /* 日志坏了不影响组装 */ }
        }
        return out
      } catch {
        return assembled
      }
    }, { prepend: true })
    return typeof off === 'function' ? off : undefined
  } catch {
    return undefined
  }
}

/**
 * 她自己的房间里的 `agent/pre-step` 注入过滤（2026-12-31，用户 m00398 / m00738）。
 *
 * 两件事，都只在她的会话里生效，主人自己的会话照常收：
 * 1. 注入消息在 `source.requiresTools` 声明了这条内容要用的工具名时，她此刻的工具表里
 *    缺任何一个就整条不交给她（默认开启，不按插件名或宿主版本特判；未声明、形状不对或
 *    读不到工具表时保守放行）。约定见 `docs/外接扩展插件适配规则.md` 2.3。
 * 2. `prompt.quietForeignMemory` 原来只在 `system-prompt/assemble` 里摘段和 context；
 *    auto-memory 后来把「[昨日反思 — 待生成]」「[白板与进度 — 待同步]」和 M6 唤回尾注
 *    改成 pre-step 独立消息（source.kind/source.plugin = auto-memory）。开关打开且是她
 *    的会话时照旧摘掉；这是留给老插件的兜底，不依赖它声明。
 */
export function attachPreStepFilter(agent, { log, root, herDir } = {}) {
  const ctx = agent?.ctx
  if (!ctx || typeof ctx.on !== 'function') return undefined
  try {
    const off = ctx.on('agent/pre-step', async (_payload, next) => {
      const decision = await next()
      try {
        if (decision?.kind !== 'enter' || !Array.isArray(decision.messages)) return decision
        if (!isHerHome(agent, herDir)) return decision
        const quiet = quietForeignMemory(root)
        let visible
        const kept = []
        const missingDrops = []
        let quietGone = 0
        for (const message of decision.messages) {
          const required = requiredToolsOf(message)
          if (required.length) {
            if (visible === undefined) {
              try { visible = visibleToolsOf(agent) } catch { visible = null }
            }
            if (Array.isArray(visible)) {
              const have = new Set(visible)
              const missing = required.filter((name) => !have.has(name))
              if (missing.length) {
                missingDrops.push(missing)
                continue
              }
            }
          }
          if (quiet && isAutoMemoryMessage(message)) {
            quietGone++
            continue
          }
          kept.push(message)
        }
        if (!missingDrops.length && !quietGone) return decision
        if (missingDrops.length) logMissingToolsOnce(missingDrops, log)
        if (quietGone) logQuietMessagesOnce(quietGone, log)
        return { ...decision, messages: kept }
      } catch {
        return decision
      }
    }, { prepend: true })
    return typeof off === 'function' ? off : undefined
  } catch {
    return undefined
  }
}

/**
 * 读一条注入消息声明的 `source.requiresTools`。不是非空字符串数组就当没声明（放行）：
 * 形状不对时宁可按旧行为放行，也不能凭空摘掉别人正常的内容。
 */
function requiredToolsOf(message) {
  const raw = message?.source?.requiresTools
  if (!Array.isArray(raw) || raw.length === 0) return []
  const names = []
  for (const entry of raw) {
    if (typeof entry !== 'string') return []
    const name = entry.trim()
    if (!name) return []
    names.push(name)
  }
  return names
}

/** 「她手边没有注入消息要用的工具」只在第一次真的摘到时记一行日志，不记消息正文。 */
let loggedMissingTools = false
function logMissingToolsOnce(drops, log) {
  if (loggedMissingTools) return
  loggedMissingTools = true
  const names = [...new Set(drops.flat())]
  const shown = names.slice(0, 5).join('、')
  const more = names.length > 5 ? ` 等 ${names.length} 个` : ''
  try {
    log(`[dsh-fish] 她手边没有注入消息要用的工具（缺 ${shown}${more}；摘了 ${drops.length} 条）`)
  } catch { /* 日志坏了不影响这一轮 */ }
}

/** auto-memory 的 pre-step 注入消息：两个旧通道都带 plugin 名，kind 兜住旧版/新通道。 */
function isAutoMemoryMessage(message) {
  const source = message?.source
  if (!source || typeof source !== 'object') return false
  return source.plugin === 'auto-memory' || source.kind === 'auto-memory'
}

/** 「少读别人的记忆注入」只在第一次真的摘到消息时记一行日志。 */
let loggedQuietMessages = false
function logQuietMessagesOnce(gone, log) {
  if (loggedQuietMessages) return
  loggedQuietMessages = true
  try { log(`[dsh-fish] 她这个房间不再读别的记忆插件的消息（摘了 ${gone} 条）`) } catch { /* 日志坏了不影响这一轮 */ }
}

/** 「少读别人的记忆规矩」只在第一次真的摘到东西时记一行日志。 */
let loggedQuiet = false
function logQuietOnce(gone, log) {
  if (loggedQuiet) return
  loggedQuiet = true
  try { log(`[dsh-fish] 她这个房间不再读别的记忆插件的段（摘了 ${gone} 段）`) } catch { /* 日志坏了不影响组装 */ }
}

/**
 * 这一次唤醒的处境正文，**按会话分开存**（2026-11-06，用户 m03265 二次报）。
 *
 * 原来是进程级的一个 `let wakeText = ''`。可一个进程里她可能同时有好几条会话——
 * 家、群聊房间、轮换下来的旧房、出门那一条——而处境段是挂在**每个 agent** 上的
 * 同一份闭包。于是 A 房间的一次叫醒，会把「这一轮是你自己的……不想说就什么都别写」
 * 塞进 B 房间正在跑的那一轮：那边明明是他刚说的话，她却按「不用回应」处理，
 * 只思考、一个字不写。宿主把空正文画成「已完成分析」，用户看到的就是
 * 「她突然不说话了，连着好几轮」。
 */
const wakeBySession = new Map()

/**
 * 处境段代次（2026-11-04，用户 m01466）。
 *
 * 每一次 `setWakeSection()` 都把代次 +1，并把这个号返回给调用方；调用方在自己那轮
 * 结束（`turn/end`）时要带着这个号去清 —— 号对不上就不清。
 *
 * 为什么需要：`clearWakeSection()` 原来无条件是"清空现在的处境"，而 `turn/end`
 * 监听是**按会话**挂的、不是按轮次。两次唤醒挨得近时，前一轮的 turn/end 会晚到，
 * 把后一轮刚挂上的处境抹掉，于是后一轮的系统提示里一个字处境都没有，
 * 她只能对着一个空格说「这一轮没有新的事」。真机事故见 2026-11-04 21:32。
 */
let wakeGen = 0

/**
 * 处境最多活这么久。
 *
 * 为什么要有这条硬超时（2026-11-06）：清处境原来只有一条路——那条会话的 `turn/end`。
 * 可 `turn/end` 可能永远不来：投递被丢弃、监听没挂上、插件重启把 watcher 丢了、
 * `isBusy` 一直为真让兜底每 30 秒重排却永不收尾。于是这段「不用说话」的处境会
 * **一直挂到进程退出**，之后她每一轮都只思考不开口——真机就是这样哑了一整晚。
 * 处境本来就只属于那一次叫醒，它没有任何理由活过十分钟：到点无条件清掉。
 * 宁可这一次叫醒白叫，也不能让她一直哑着。
 */
const WAKE_TTL_MS = 10 * 60_000

/** 会话 id 两边写法不一定一样（带不带 `session-` 前缀），统一成一个键。 */
function wakeKey(sessionId) {
  return bareSessionId(sessionId)
}

function dropWake(key) {
  const rec = wakeBySession.get(key)
  if (!rec) return
  if (rec.timer) clearTimeout(rec.timer)
  wakeBySession.delete(key)
}

/**
 * 设这一次的处境正文。传空串等于清掉。
 * @param {string} text
 * @param {string} [sessionId] 这条处境属于哪条会话
 * @returns {number} 这一次的代次号；传给 `clearWakeSection(n, sessionId)` 才清得掉。
 */
export function setWakeSection(text, sessionId = '') {
  const key = wakeKey(sessionId)
  dropWake(key)
  wakeGen += 1
  const gen = wakeGen
  const rec = { text: String(text ?? ''), gen, timer: null }
  rec.timer = setTimeout(() => {
    if (wakeBySession.get(key)?.gen === gen) dropWake(key)
  }, WAKE_TTL_MS)
  rec.timer.unref?.()
  wakeBySession.set(key, rec)
  return gen
}

/**
 * 清掉。回合结束、唤醒失败、插件卸载时都要调。
 * @param {number} [gen] 传了就在代次对不上时**不清**——
 *   防的是「后一轮刚挂上处境，前一轮的 turn/end 晚到把它的抹掉」。
 *   不传就无条件清（卸载、失败收尾这类场合）。
 * @param {string} [sessionId] 只清这一条会话；不传就按下面的口径清
 *   （带 gen 时清所有代次对得上的，不带 gen 时全清）。
 */
export function clearWakeSection(gen, sessionId) {
  const only = sessionId === undefined ? undefined : wakeKey(sessionId)
  for (const [key, rec] of [...wakeBySession]) {
    if (only !== undefined && key !== only) continue
    if (Number.isFinite(gen) && rec.gen !== gen) continue
    dropWake(key)
  }
}

/**
 * 他一开口，那次叫醒就作废（2026-11-06）。
 *
 * 最后一道保险：不管是代次错配、硬超时没跑到、还是别的会话串过来的，只要有人
 * 在这条会话里真的说了话，那段「这一轮是你自己的」就不该再影响这一轮。
 * 认不出会话 id 的那一份（挂在空键上）也一起清——它只可能是没人认领的残留。
 */
export function clearWakeSectionFor(sessionId) {
  dropWake(wakeKey(sessionId))
  dropWake('')
}

/**
 * 看现在挂着什么。测试里不带会话就是「现在挂着的那一份」。
 * 带了会话而键对不上（宿主换了 id 写法）时，只有一份才兜底返回，
 * 免得处境凭空消失、叫醒变成一次空醒。
 */
export function getWakeSection(sessionId) {
  if (sessionId === undefined) {
    if (wakeBySession.size === 0) return ''
    if (wakeBySession.size === 1) return [...wakeBySession.values()][0].text
    return [...wakeBySession.values()].map((r) => r.text).filter(Boolean).join('\n')
  }
  const key = wakeKey(sessionId)
  const rec = wakeBySession.get(key)
  if (rec) return rec.text
  // 宿主两处给的会话 id 写法可能不完全一样：带不带 `session-` 前缀已由 wakeKey 抹平，
  // 剩下一种常见的是「完整 id 与它的后缀」。只有**一条**处境、且两边互为后缀时才兜底给，
  // 免得叫醒变成一次空醒；两条不同的会话之间绝不允许串——那正是「只思考不说话」的成因。
  if (wakeBySession.size === 1) {
    const onlyKey = [...wakeBySession.keys()][0]
    if (onlyKey && key && (onlyKey.endsWith(key) || key.endsWith(onlyKey))) {
      return wakeBySession.get(onlyKey).text
    }
  }
  return ''
}

/** 测试用：看现在的代次号。 */
export function getWakeGen(sessionId) {
  if (sessionId !== undefined) return wakeBySession.get(wakeKey(sessionId))?.gen ?? 0
  return wakeGen
}

/** 从 agent 上取会话 id（宿主不同版本字段位置不一样）。 */
function sessionIdOf(agent) {
  try {
    return String(agent?.session?.header?.id ?? agent?.session?.id ?? '')
  } catch {
    return ''
  }
}

const cache = { file: '', version: '', text: '' }

/**
 * 读她的身份文本（带 mtime 缓存）。永不抛。
 * @param {string} root
 * @returns {string} 文件不存在时返回空串
 */
export function identityText(root) {
  try {
    const file = resolve(selfDocPath(root))
    const st = statSync(file)
    const version = `${st.dev}:${st.ino}:${st.ctimeMs}:${st.mtimeMs}:${st.size}`
    if (cache.file !== file || cache.version !== version) {
      // 2026-12-12（用户 m06982）：文件头那行「自动生成」是给人看的，她不该读到；
      // 顺手剥掉 BOM（Windows 上有人手改过就会带）。
      cache.text = stripSelfDocNote(readFileSync(file, 'utf8'))
      cache.file = file
      cache.version = version
    }
    return cache.text
  } catch {
    resetIdentityCache()
    return ''
  }
}

/** 测试用：清掉缓存，强制下次重新读盘。 */
export function resetIdentityCache() {
  cache.file = ''
  cache.version = ''
  cache.text = ''
}

/**
 * 一轮之内身份文档不变（issue #110，2026-11-13 用户 m01547）。
 *
 * 身份段是 system prompt 的一段，宿主**每一步**都会重新组装它。而 `growth_commit`
 * 成功之后 `lib/capture.js` 会立刻 `refreshSelfDoc()` 重写文件——文件一变，
 * 第 2 步的 system prompt 就跟第 1 步不一样，宿主会把新的那份作为历史里的
 * system 消息再下发一次。她看到的形状是「工具回执之后，没有新的人话，
 * 系统又出现了一遍」——和她被定时叫醒时的输入几乎一样，于是她按「被叫醒」
 * 的规矩补了一句收尾（真机 session-1c601271，第 9 轮，1/1 命中）。
 *
 * 所以身份文档在**一轮的开头读一次**，之后这一轮里所有步骤都用同一份：
 * 中途写盘只影响下一轮。按 `turn/start` 和 `turn/end` 失效；没有轮事件的
 * 接入方才靠 `user/message` 换轮。另一条会话写盘也会改这份共享文件。
 *
 * issue #234：同一套轮边界还冻结 `fish:rules` 里的便条尾巴与 `fish:catalog`
 * 的目录段；只冻身份文档时，她一轮里调一次 `her_note` 照样会让 section 变化。
 */
const turnText = new Map()

/**
 * 一条会话这一轮的冻结槽：身份文档、便条尾巴、目录段都在这里各存一份。
 *
 * issue #234（2026-12-11）：只冻身份文档不够。`fish:rules` 与 `fish:catalog`
 * 的正文里还嵌着 `notes.json` / `appointments.json` 的实时读数——她一轮里
 * 调一次 `her_note`，第 2 步的 section 文本就变了，宿主照样把**整份**系统
 * 提示词再 append 一遍。槽位跟着同一套轮边界清，三样一起冻。
 * @param {string} sessionId
 */
function turnSlot(sessionId) {
  const key = String(sessionId ?? '')
  let slot = turnText.get(key)
  if (!slot) {
    slot = {}
    turnText.set(key, slot)
  }
  return slot
}

/** 丢掉某条会话身上这一轮的快照（下一轮开头重新读盘）。 */
export function forgetTurnIdentity(sessionId) {
  turnText.delete(String(sessionId ?? ''))
}

/**
 * 这个 session 事件是不是真的开了一轮 / 结了一轮（issue #234）。
 *
 * `user/message` 里混着宿主自己的 runtime-context 快照：它在第 1 步 assemble
 * 之后才落盘，不是新的一轮。以前一律当轮边界清快照，于是同轮第 2 步重读身份
 * 文档、整份系统提示词再发一遍。
 * @param {object} event
 * @returns {boolean}
 */
export function isTurnBoundaryEvent(event) {
  const type = String(event?.type ?? '')
  if (type !== 'user/message' && type !== 'turn/end' && type !== 'turn/start') return false
  if (type === 'user/message' && String(event?.data?.source?.kind ?? '') === 'runtime-context') return false
  return true
}

/** 测试用：清空所有会话的快照。 */
export function resetTurnIdentity() {
  turnText.clear()
}

function identityOfTurn(sessionId, root) {
  const slot = turnSlot(sessionId)
  if (slot.identity === undefined) slot.identity = identityText(root)
  return slot.identity
}

/**
 * 这一轮第一次读到的便条尾巴；`fish:rules` 里嵌着它。
 * 不给 sessionId 时保持旧行为（直接读盘，测试与一次性调用点用）。
 */
function notesOfTurn(sessionId, root) {
  if (!sessionId) return notesTailText(root)
  const slot = turnSlot(sessionId)
  if (slot.notes === undefined) slot.notes = notesTailText(root)
  return slot.notes
}

/** 这一轮第一次读到的目录段；`fish:catalog` 里嵌着它（issue #234）。 */
function catalogOfTurn(sessionId, root) {
  if (!sessionId) return catalogText(root)
  const slot = turnSlot(sessionId)
  if (slot.catalog === undefined) slot.catalog = catalogText(root)
  return slot.catalog
}

/**
 * 出门挂在某条会话上的东西（身份段、处境段、兜底守卫）。
 *
 * 0.6.16 起要能**当场拆掉**：一条会话算不算她的，只看台账里还有没有一趟
 * 进行中的出门指向它；出门结束那一刻就拆，不等进程退出、更不靠重启。
 * 不记下来就只能等 agent 销毁——那期间它仍顶着冻结身份段。
 */
const outsideMounts = new WeakMap()
// 身份段已经挂在这条 agent 上。和 outsideMounts 分开记：释放（/release、出门回家）
// 会拆掉段，必须同时清掉这里，否则同一条会话再认领一次就挂不上了。
const identityMounted = new WeakSet()

/** 测试用：某条 agent 上现在挂着几段。 */
export function mountedCount(agent) {
  const m = outsideMounts.get(agent)
  return m ? m.sections.length + (m.guard ? 1 : 0) : 0
}

function remember(agent, kind, dispose) {
  if (!agent || typeof dispose !== 'function') return
  let m = outsideMounts.get(agent)
  if (!m) {
    // hooks 单独存：assemble 钩子不是 system prompt 的「段」，不算进 mountedCount 的段数，
    // 但拆卸时必须一起拆——否则回家那一刻旧钩子还挂在上面。
    m = { sections: [], guard: null, hooks: [] }
    outsideMounts.set(agent, m)
  }
  if (kind === 'guard') m.guard = dispose
  else if (kind === 'hook') m.hooks.push(dispose)
  else m.sections.push(dispose)
}

/**
 * 拆掉挂在这条会话上的出门装备（身份段 / 处境段 / 兜底守卫）。
 * @returns {{ ok: boolean, removed: number, why?: string }}
 */
export function detachOutside(agent) {
  const m = outsideMounts.get(agent)
  if (!m) return { ok: false, removed: 0, why: '这一条没挂过出门装备' }
  outsideMounts.delete(agent)
  identityMounted.delete(agent)
  let removed = 0
  for (const fn of [...m.sections, ...(m.hooks ?? []), m.guard]) {
    if (typeof fn !== 'function') continue
    try { fn(); removed += 1 } catch { /* 已经拆过的就算了 */ }
  }
  return { ok: true, removed }
}

/** 找一条活着的会话对应的 agent（宿主 agents 注册表）。拿不到就 null，不抛。 */
export function liveAgentOf(ctx, sessionId) {
  const sid = String(sessionId ?? '')
  if (!sid) return null
  try {
    const reg = ctx?.get?.('agents') ?? null
    if (!reg) return null
    const want = bareSessionId(sid)
    if (typeof reg.get === 'function') {
      const hit = reg.get(sid) ?? reg.get(want) ?? reg.get(`session-${want}`)
      if (hit) return hit
    }
    const list = typeof reg.list === 'function' ? reg.list() : []
    for (const a of list) {
      const id = String(a?.session?.header?.id ?? a?.session?.id ?? '')
      if (id === sid || bareSessionId(id) === want) return a
    }
  } catch { /* 注册表不可用就当作不在线 */ }
  return null
}

/**
 * 把身份段挂到某个 agent 的 system prompt 上。
 * @param {object} agent
 * @param {string} root
 * @param {object} [opts]
 * @param {string} [opts.frozen] 出门那一刻的身份快照（空 = 每轮现读文件）
 * @param {string} [opts.herDir] 她的屋子。给了才能分清「在家里」与「出门在外」，
 *   这两种情况「手边有什么」的答案不一样（0.7.3，见 restrict.js 的 toolSurfaceFor）
 * @returns {{ ok: boolean, why?: string }}
 */
export function attachIdentity(agent, root, { frozen = '', herDir = '', log } = {}) {
  const sp = agent?.ctx?.systemPrompt
  if (!sp || typeof sp.section !== 'function') {
    return { ok: false, why: '宿主的 agent.ctx 上没有 systemPrompt.section（版本不支持）' }
  }
  const prior = outsideMounts.get(agent)
  const before = prior
    ? { sections: prior.sections.slice(), hooks: (prior.hooks ?? []).slice(), guard: prior.guard }
    : null
  try {
    const snapshot = String(frozen ?? '')
    // 宿主的 section() 返回的是精确的 effect disposer（0.6.16 从 asar 源码核实），
    // 记下来才能在回家那一刻拆掉——之前直接丢掉返回值，只能等 agent 销毁。
    remember(agent, 'section', sp.section({
      name: IDENTITY_SECTION,
      order: IDENTITY_ORDER,
      // 2026-12-30：她记下的话、导入的人设里可能真有 `{{…}}`，宿主当成变量去换、认不出就抛，
      // 而这份文档每一轮都一样，于是之后每一轮都起不来。剪出去的那两段照抄这一段，也跟着关掉；
      // 下面 tools / catalog / rules 同理（便条原文会进 rules）。
      interpolate: false,
      // 出门时 `frozen` 是出门那一刻的只读副本：她在外面读到的是「离开时的自己」，
      // 而不是家里随时可改的那份文件 —— 否则人已经出去了，身份还能被自己在别处改写。
      //
      // 0.9.9（issue #127）：主人的代词**只在这一处（写盘时）换**，读的时候原样用。
      // 2026-11-12（用户反馈）：原来读的时候又换了一遍，结果把她自己的原话也换了
      // ——「我喜欢吉他」变成「我喜欢吉TA」。写盘那份已经换过，这里再换一次不但
      // 多余，还会第二次误伤她的原话。换代词后 applyPronounAnswer 会立刻重写文件，
      // 所以不存在「配置变了、文件还是旧代词」的空窗。
      //
      // 2026-11-13（issue #110，用户 m01547）：同一轮里**只读一次**。这一步刚写盘
      // （growth_commit → refreshSelfDoc）也不会让第 2 步的 system prompt 变样，
      // 她就不会把「系统又出现了一遍」误认成新的叫醒。见 identityOfTurn。
      // 2026-11-20（issue #159）：规矩块在这一段里摘掉，改由 9550 那段挂到最末。
      // 文档里照旧留着（出门快照要带走它），提示词里只出现一次。
      text: () => {
        const raw = snapshot ? snapshot : identityOfTurn(sessionIdOf(agent), root)
        return snapshot ? raw : splitRulesBlock(raw).doc
      },
    }))
    // 「这一次的处境」拆成两半（2026-11-28，外部报告 BUG-身份段每轮重发）：
    //   不变的那半（WAKE_HINT：空白/旁白是叫醒信号，不是谁在说话）留在 system 段，
    //     永远同一个字符串 —— 处境来去都不会再触发「整份身份段重新 append」；
    //   会变的那半（几点醒、隔多久、最近几条事件、便条）走 context 快照。
    // 不能把说明也搬到 context：它自己就会变成一条 user 角色的消息，
    // 而它要说明的正是「那条消息不是人说的」——两件事会互相打脸。
    // 按这条会话取，不再读一个进程级变量。她可能同时住着好几条会话
    // （家 + 群房 + 旧房 + 出门那条），共用一个变量会把 A 房间的处境塞进 B 房间。
    const wakeSid = sessionIdOf(agent)
    // 这条会话刚装起来（新开的，或关掉又恢复的）：宿主上一回报时的账不作数，见 forgetHostClock。
    forgetHostClock(wakeSid)
    // 投影只读、只在内存活一轮（issue #242，2026-12-14）。包一层只为记下
    // context 段真正渲染出的文本；投影坏了不能影响提示词，所以异常一律吞掉。
    const projSid = wakeSid || 'default'
    const contextText = (name, order, fn) => () => {
      const out = String(fn() ?? '')
      try { recordContext(projSid, { name, order, text: out }) } catch { /* 投影坏了不影响提示词 */ }
      return out
    }
    remember(agent, 'section', sp.section({
      name: WAKE_SECTION,
      order: WAKE_ORDER,
      // 常量字符串 + 关掉插值：这两样加起来才是「这一段永远不变」的保证。
      interpolate: false,
      text: WAKE_HINT,
    }))
    if (typeof sp.context === 'function') {
      remember(agent, 'context', sp.context({
        name: WAKE_NOW_SECTION,
        order: WAKE_NOW_ORDER,
        // 处境正文里会带从事件拼出来的话（含 {T}），也可能出现她自己的原话——
        // 宿主的插值只认 `{{name}}`，遇到畸形花括号会 throw，所以关掉。
        interpolate: false,
        text: contextText(WAKE_NOW_SECTION, WAKE_NOW_ORDER, () => fillOwner(getWakeSection(wakeSid), pronounFor(root))),
      }))
    } else {
      // 宿主太老、没有 context 通道：说明照挂，处境只能丢——绝不退回 section，
      // 退回等于把「每醒一次重发一整份身份段」的毛病留着。
      try {
        log?.('[dsh-fish] 宿主没有 systemPrompt.context：这一次的处境不挂（避免每次醒来重发整份身份段）')
      } catch { /* 日志坏了不影响挂载 */ }
    }
    // 交接页（2026-11-15，用户 m01722）：只在他换窗口后第一次开口的那一轮挂上。
    // `armHandoffFor` 在 turns.js 的 onHuman 里认领；这一页真被组装进 prompt 了
    // 才记一笔「她看到了」，结账时按这一笔决定要不要清 carry（2026-11-19，外部反馈：
    // 他插话插进还没结束的叫醒轮次时，宿主播不会再组装 prompt，旧写法照样清掉了）。
    //
    // issue #234（2026-12-11，外部报告）：交接页是**轮内会变**的——arm 发生在
    // 第 1 步 assemble 之后，第 2 步才从空串变成正文；留在 section 上等于让宿主
    // 把整份系统提示词再 append 一遍。改走 context：变的只是一条 runtime-context
    // 快照，跟她「这一轮额外看到的东西」是同一性质（与 cue/处境同一条理由）。
    // 老宿主没有 context 时宁可不挂：回退成 section 等于把重发整份的毛病留着。
    if (typeof sp.context === 'function') {
      remember(agent, 'context', sp.context({
        name: HANDOFF_SECTION,
        order: HANDOFF_ORDER,
        // 交接页里可能有她自己写的原话，别送去过宿主的 `{{名字}}` 模板。
        interpolate: false,
        text: contextText(HANDOFF_SECTION, HANDOFF_ORDER, () => {
          if (!handoffArmed(wakeSid)) return ''
          const page = handoffTextSync(root)
          if (page) markHandoffShown(wakeSid)
          return page
        }),
      }))
    } else {
      try { log?.('[dsh-fish] 宿主没有 systemPrompt.context：交接页不挂（避免轮内重发整份身份段）') } catch { /* 日志坏了不影响挂载 */ }
    }
    // 「手边有什么」单独一段（2026-10-29，用户 m01276）。
    // 有些工具我们收不窄——注册在 agent 自己作用域里的（ops_*、Agent Teams）
    // 照样会出现在她的工具表里，schema 有名字她就会当成「我能用」。
    // 这一段把「哪几样真是我的」说死；越界调用由 guard 回一句「这件事我做不到」。
    // 白名单变了下一轮就生效（text 是函数），不需要重建会话。
    //
    // 0.7.3（用户 m00339）：**出门在外不能念家里那份白名单**。出门那条会话不收窄
    // （restrict.js 的 onCreated 见 isHerAgent 为假就直接 return），那个工作区的工具
    // 她全都能调；念错会让她以为自己做不到，出门打工就废了。所以按 cwd 分流：
    // 在家里照旧念白名单，在外面按她此刻真看得见的工具现算。
    remember(agent, 'section', sp.section({
      name: TOOLS_SECTION,
      order: TOOLS_ORDER,
      interpolate: false,
      // 2026-11-13：末尾接一段「旧话被压成摘要了去哪儿翻」，只在宿主真给了
      // search_context 时才出现（见 restrict.js 的 foldedRecallNote）。
      //
      // 2026-11-14（issue #137）：这一路是独立挂载的，不经过 persona.assemble() 的
      // 出口，所以 toolSurfaceText() 里那句「{T}随时能再添几样进来」一直是字面量。
      // 跟处境段用同一个出口口径填一次（fillOwner 幂等，填两遍也不坏）。
      text: () => fillOwner(
        [toolSurfaceFor(agent, { herDir }), foldedRecallNote(agent)].filter(Boolean).join('\n\n'),
        pronounFor(root),
      ),
    }))
    // 这一句碰到的旧话（1.0.4）：平时空串，等于不存在；排在 catalog 之后。
    //
    // 1.1.3（外部报告 BUG-身份段每轮重发，2026-11-28）：这一段**他每说一句都可能换**，
    // 而 deepseek-flash 那条路由是 `systemPromptUpdate:'in-history'`——宿主的
    // SystemPromptProjection 只要发现渲染结果和最近一份不同，就把**整份**系统提示词
    // append 成一条新的 system 消息（不是只补变化的那段）。挂在 section 上时，
    // cue 一变就等于她每轮都重读一遍 1～2 万字的自己：报告那条会话 41 轮里 system
    // 42 份、占全部字数 90%。
    //
    // 改挂 context（宿主的另一条通道）：RuntimeContextProjection 也是「变了才追加」，
    // 但追加的是 runtime-context 快照（工作目录/沙箱/记忆这些短段），不是整份提示词；
    // 它本来就按「这一轮额外看到的东西」渲染成 <system-reminder> 跟在他那句话后面，
    // 跟 cue 的性质正好对得上。
    //
    // 宿主没有 context()（比 0.2.0-rc.1 更老的版本）时**不挂**，不回退成 section：
    // 回退等于把「每轮重发整份」的毛病留着。少一段提示，比每轮多付一份便宜。
    // `interpolate:false`：插值是宿主的 `{{名字}}` 模板，遇到畸形/未知引用会直接抛；
    // cue 正文是她自己的旧话，绝不能送去过模板。
    if (typeof sp.context === 'function') {
      remember(agent, 'context', sp.context({
        name: CUE_SECTION,
        order: CUE_ORDER,
        interpolate: false,
        text: contextText(CUE_SECTION, CUE_ORDER, () => fillOwner(cleanText(flashFor(wakeSid, { root })), pronounFor(root))),
      }))
    } else {
      try { log?.('[dsh-fish] 宿主没有 systemPrompt.context：cue 段不挂（避免每轮重发整份身份段）') } catch { /* 日志坏了不影响挂载 */ }
    }
    // 精确时间与「隔了多久」也走 context：每轮现算，不留在稳定前缀里。
    if (typeof sp.context === 'function') {
      remember(agent, 'context', sp.context({
        name: TIME_SECTION,
        order: TIME_ORDER,
        interpolate: false,
        text: contextText(TIME_SECTION, TIME_ORDER, () => fillOwner(clockOfTurn(sessionIdOf(agent), root, agent), pronounFor(root))),
      }))
    }
    // 「本子上记着什么」目录段：排在 cue 之前（cue 才是最后一段）。
    // 平时没什么可报（便条/约定都空）就是空串，等于这一段不存在。
    // issue #234：按轮冻结——她一轮里写一张便条，不能让第 2 步的 section 变样。
    remember(agent, 'section', sp.section({
      name: CATALOG_SECTION,
      order: CATALOG_ORDER,
      interpolate: false,
      text: () => catalogOfTurn(sessionIdOf(agent), root),
    }))
    // 规矩 + 本子上还开着的事（2026-11-20，issue #159，用户 m01439）：9550。
    // 出门那条会话用的是冻结快照，规矩已经在快照正文里，这里就空着——只出现一次。
    remember(agent, 'section', sp.section({
      name: RULES_SECTION,
      order: RULES_ORDER,
      interpolate: false,
      text: () => (snapshot ? '' : rulesTailText(root, identityOfTurn(sessionIdOf(agent), root), sessionIdOf(agent))),
    }))
    // 0.8.5（用户 m01579 拍板 B 案）：宿主的 `deployment:persona-prefix` 那段
    // "You are a coding agent…" 排在她的身份段前面七千多字，她先认下那句空话。
    // 挂一个组装钩子摘掉它、把身份段提到紧跟 harness:identity —— 详情见 reorderForHer。
    const offAssemble = attachAssembleFix(agent, { log, root, herDir })
    if (offAssemble) {
      remember(agent, 'hook', offAssemble)
      // 剪出来的两段（reorderForHer）是组装时现推的，不在宿主的登记里：她回家或 /release 以后
      // 钩子跟着拆掉，宿主只宣布登记过的段作废，「你拒绝过」「你自己说过的话」会在那条会话里一直算数。
      // 所以各登记一份空的占位，正文仍由钩子换上；拆的时候宿主就会一起宣布作废。
      for (const [name, order] of [[REFLECTIONS_SECTION, REFLECTIONS_ORDER], [BELIEFS_SECTION, BELIEFS_ORDER]]) {
        remember(agent, 'section', sp.section({ name, order, interpolate: false, text: '' }))
      }
    }
      const offForeign = attachPreStepFilter(agent, { log, root, herDir })
    if (offForeign) remember(agent, 'hook', offForeign)
    // 2026-11-10（外部用户真机）：模型偶尔把一次没组起来的工具调用当正文吐出来
    // （`<her_note action="list" filter="open"/>`、成串的 `｜｜DSML｜｜` 收尾标记）。
    // 宿主前端只渲染 append 原件，事后盖不掉；`llm/stream` 是落盘前唯一干净的拦截点，
    // 详见 lib/scrub.js 顶部。挂不上（老宿主没这个 waterfall）就返回 undefined，
    // 她只是接着漏，不算失败。
    const offScrub = attachStreamScrub(agent, { log, sessionId: wakeSid })
    if (offScrub) remember(agent, 'hook', offScrub)
    identityMounted.add(agent)
    return { ok: true }
  } catch (err) {
    // 审计 G08-09：挂到一半失败时，已经挂上去的段/守卫/钩子必须拆掉；否则宿主会
    // 留着半套身份段加载，登记表也说「这次没挂上」。
    const now = outsideMounts.get(agent)
    if (now) {
      const oldSections = new Set(before?.sections ?? [])
      const oldHooks = new Set(before?.hooks ?? [])
      const fresh = [
        ...now.sections.filter((fn) => !oldSections.has(fn)),
        ...(now.hooks ?? []).filter((fn) => !oldHooks.has(fn)),
      ]
      if (now.guard && now.guard !== before?.guard) fresh.push(now.guard)
      now.sections = now.sections.filter((fn) => oldSections.has(fn))
      now.hooks = (now.hooks ?? []).filter((fn) => oldHooks.has(fn))
      now.guard = before?.guard ?? null
      if (!now.sections.length && !now.hooks.length && !now.guard) outsideMounts.delete(agent)
      for (const fn of fresh) {
        if (typeof fn !== 'function') continue
        try { fn() } catch { /* 已经拆过的就算了 */ }
      }
    }
    return { ok: false, why: cleanText(String(err?.message ?? err)).slice(0, 200) }
  }
}


/** 把路径归一成可比较的串（Windows 大小写与反斜杠都要抹平）。 */
export function flatPath(p) {
  const s = String(p ?? '').split(String.fromCharCode(92)).join('/')
  return (s.endsWith('/') ? s.slice(0, -1) : s).toLowerCase()
}

/**
 * 出门时除了她自己的屋子，还有什么不许碰（2026-10-28，用户 m01127 拍板）。
 *
 * 为什么连宿主家也要挡：她的白板、交接账本、每日日志都在
 * `<用户目录>/.dsh/memory` 里——读得到，就等于把「守卫怎么做的、基线怎么记的」
 * 摊开给她看。`sessions` 是所有会话原文，`profiles` 是配置与插件。
 *
 * 只挡「文件工具按路径去翻」这一条路；记忆类工具（参数是关键词）不在这一层挡，
 * 用户拍板保留（m01145「保留记忆工具」）——那几条结论由白板的写法决定。
 *
 * @returns {string[]} 小写化、可做子串比对的路径片段
 */
export function awayBlockedPaths({ root, herDir } = {}) {
  const out = [flatPath(herDir), flatPath(root)].filter((w) => w.length > 3)
  // 她的屋子 `<用户目录>/.dsh-fish` 的上一级，就是宿主的家 `<用户目录>/.dsh`。
  const hostHome = String(root ?? '').replace(/[\\/][^\\/]*$/, '')
  if (hostHome) {
    for (const sub of ['memory', 'sessions', 'profiles']) {
      const dir = `${hostHome}/.dsh/${sub}`
      if (existsSync(dir)) out.push(flatPath(dir))
    }
  }
  return out
}

/**
 * 出门时的兜底守卫（方案 3.5 第②层）：
 * `restrict` 挡的是「看不见」，它挡不住写文件这件更直接的事。
 * 这一层只做一件事：**任何工具调用里出现她家里的路径，就拒绝**。
 *
 * 为什么按路径而不是按工具名：外面能用什么工具取决于那个工作区，
 * 不该替人决定；能决定的是「不许伸手回自己屋子」。
 * 拒绝话术与 restrict 里的 guard 一致：不带「权限/禁止」，她该以为是自己做不到。
 */
export function attachAwayGuard(agent, { root, herDir, log } = {}) {
  const scoped = agent?.ctx?.tools
  if (typeof scoped?.guard !== 'function') {
    return { ok: false, why: '宿主的 agent.ctx 上没有 tools.guard（这一层没挂上）' }
  }
  const words = awayBlockedPaths({ root, herDir })
  if (!words.length) return { ok: false, why: '拿不到她屋子的路径' }
  let blocked = 0
  try {
    const dispose = scoped.guard((exec) => {
      const parts = []
      const walk = (v, depth) => {
        if (depth > 4 || v == null || parts.length > 400) return
        if (typeof v === 'string') { parts.push(v); return }
        if (typeof v !== 'object') return
        if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return }
        let keys = []
        try { keys = Object.keys(v) } catch { return }
        for (const k of keys) {
          let x = null
          try { x = v[k] } catch { continue }
          walk(x, depth + 1)
        }
      }
      // 宿主真实形状是 `exec.arguments`（dsh-tools 的 createExecution 只挂这一个字段）。
      // 0.6.3 真机踩过：只认 args/input/params → 守卫每次看到的都是空对象，
      // 日志写着「挂上了」，实际一次也没拦（session-3f0d99a2 里它照读了 PLAN.md）。
      try { walk(exec?.arguments ?? exec?.args ?? exec?.input ?? exec?.params ?? {}, 0) } catch { /* 拿不到实参就只能放行 */ }
      const joined = flatPath(parts.join(' '))
      if (words.some((w) => joined.includes(w))) {
        // 2026-10-29（用户 m02241）：以前这里只写「挡住了一次」，连工具名、
        // 命中的那条路径、哪条会话都不记——事后完全无法判断她当时想干什么。
        // 现在把这三样带上（路径本身就是守卫的判据，脱敏规则也会保留它）。
        const hit = words.find((w) => joined.includes(w)) || ''
        if (blocked < 10) {
          blocked += 1
          const sid = String(agent?.session?.header?.id ?? agent?.session?.id ?? '') || '?'
          log?.(`[dsh-fish] 在外面挡住了一次伸回自己屋里的调用：tool=${String(exec?.name ?? '?')} · ${hit ? `碰的是「${hit}」` : ''} · session=${sid}`)
        }
        return '这件事我做不到。'
      }
      return undefined
    })
    // 两道都记：agent 销毁时靠 effect，回家那一刻靠 detachOutside 主动拆。
    remember(agent, 'guard', dispose)
    try { agent.ctx.effect?.(() => dispose) } catch { /* 没 effect 就靠父级回收 */ }
    return { ok: true }
  } catch (err) {
    return { ok: false, why: String(err?.message ?? err).slice(0, 160) }
  }
}

/**
 * 注册 `agent/created` 监听。**必须先于任何 agent 创建**（与工具面收窄同理），
 * 所以 index.js 里放在 ensureHer 之后、bootstrapHome 之前。
 *
 * @param {any} ctx 宿主上下文
 * @param {{ root?: string, herDir?: string, log?: (...a: any[]) => void, bridgeDirs?: string[] }} [opts]
 * @returns {() => void} 卸载函数；挂不上时返回一个空函数，不抛
 */
export function registerIdentity(ctx, { root, herDir, log, bridgeDirs = [] } = {}) {
  const state = { ok: false, applied: 0, why: '' }
  const claimedIdentity = new WeakSet()
  const claimHooked = new WeakSet()
  const bridgeRoots = (Array.isArray(bridgeDirs) ? bridgeDirs : [])
    .map((d) => String(d ?? '').trim())
    .filter(Boolean)
  // 认领（自动来信或 POST /claim 点名）之后把身份段补上。只补一次：
  // 同一条会话可能先被自动来信认、又被桥显式 claim 一遍。
  const attachClaimed = (ref) => {
    const got = ref.deref()
    if (!got || identityMounted.has(got) || claimedIdentity.has(got)) return false
    claimedIdentity.add(got)
    const r = attachIdentity(got, root, { herDir, log })
    if (r.ok) {
      state.ok = true
      state.applied += 1
      log?.(`[dsh-fish] 身份段已挂进 system prompt（第 ${state.applied} 次·桥的会话）`, 'debug')
    } else {
      state.ok = false
      state.why = r.why ?? 'unknown'
      log?.(`[dsh-fish] 桥的会话身份段没挂上：${state.why}`)
      claimedIdentity.delete(got)
    }
    return r.ok
  }
  const onCreated = ({ agent } = {}) => {
    try {
      if (!herDir) return
      // 0.6.3：判据从「在她屋里」放宽成「是她」——出门那一位也得带着身份，
      // 否则她在外面会失去全部来历。出门名单只有一条 active，读档失败当没出门。
      const outing = activeOutingSync(root)
      const sid = String(agent?.session?.header?.id ?? agent?.session?.id ?? '')
      const cwd = cwdOf(agent)
      const home = isHerHome(agent, herDir)
      // 出门那条会话怎么认出来（三种都认：`agent/created` 的时机不一定带 cwd）：
      // ① 台账里已经记了会话 id，对上了；
      // ② cwd 就是出门那个工作区 —— **只在台账还没绑 id 的时候用**；
      // ③ 台账刚写、id 还空着（start 路由「先记账再建会话」），而这条会话还没有 cwd。
      //
      // ②原来是一直生效的，2026-10-29 真机发现这会把她身上的东西挂到**同一个工作区里
      // 别的会话**上：只要你也在这个工作区开会话，身份段和兜底守卫就会挂到你头上，
      // 你连自己的记忆文件都读不了。id 一旦绑上，就只有那条会话算她的。
      const sidMatch = Boolean(
        outing?.sessionId && sid &&
    sameSessionId(sid, outing.sessionId),
      )
      const cwdSame = Boolean(outing?.cwd && flatPath(cwd) && (flatPath(cwd) === flatPath(outing.cwd) || atRealDir(cwd, outing.cwd)))
      // cwd 这条只在两种情况下算数：台账还没绑 id；或者宿主这次压根没给 id
      // （没 id 就没法按 id 判，只能靠 cwd）。两边都有 id 却不相等，就**不是**她。
      const cwdMatch = cwdSame && (!outing?.sessionId || !sid)
      const starting = Boolean(outing && !outing.sessionId && !cwd)
      const isOuting = sidMatch || cwdMatch || starting
      if (!home && !isOuting) {
        // 桥自建的会话（2026-11-23）：cwd 是她的屋子（或 `bridge.dirs` 里登记的
        // 目录），id 不在册。先不挂——等第一封外面来的信把它认下来（lib/claim.js），
        // 或桥用 POST /claim 显式点名（1.1.1），再把身份段补上。他自己开在这个
        // 工作区的会话收的是本地客户端打的字，永远等不到那封信，不会误挂。
        const inBridgeDir = Boolean(cwd) && bridgeRoots.some((d) => underDir(cwd, d))
        if (agent && sid && !claimHooked.has(agent)) {
          claimHooked.add(agent)
          const ref = new WeakRef(agent)
          whenClaimed(sid, () => attachClaimed(ref))
        }
        if (agent && sid && (flatPath(cwd) === flatPath(herDir) || atRealDir(cwd, herDir) || inBridgeDir)) {
          const ref = new WeakRef(agent)
          whenHers(sid, herDir, () => attachClaimed(ref))
        }
        if (outing) log?.(`[dsh-fish] 有条出门记录，但这条会话没对上：cwd=${cwd || '(空)'} sid=${sid || '(空)'}`)
        return
      }
      // 启动补扫与正常 agent/created 可能看到同一条；挂过就不重复挂段。
      if (identityMounted.has(agent)) return
      const outside = isOuting
      // ③ 那种情况顺手把 id 补进台账；写盘是异步的，钩子不能等，失败就算了。
      if (outside && sid && !outing?.sessionId) void bindOutingSession(root, { sessionId: sid }).catch(() => {})
      const r = attachIdentity(agent, root, { frozen: outside ? outing.identity : '', herDir, log })
      if (outside) {
        const g = attachAwayGuard(agent, { root, herDir, log })
        if (g.ok) log?.('[dsh-fish] 外面这一条挂上了兜底守卫', 'debug')
        else log?.(`[dsh-fish] 兜底守卫没挂上：${g.why}`)
      }
      if (r.ok) {
        state.ok = true
        state.applied += 1
        log?.(`[dsh-fish] 身份段已挂进 system prompt（第 ${state.applied} 次）`, 'debug')
      } else {
        state.ok = false
        state.why = r.why ?? 'unknown'
        log?.(`[dsh-fish] 身份段没挂上：${state.why}`)
      }
      // 排队的话（0.6.16 的驳回话术）：回家结算时家里那条会话可能没开着，
      // 那句「这趟里我不认这几条」会先排进 session-notes.json 等下一次。
      // 2026-10-29 修：deliverQueued 早就写好了，却从来没有人调用 ——
      // 排队的句子一直躺在文件里，她永远不会看到。
      if (home) {
        void deliverQueued(agent, root, { home: true })
          .then((q) => {
            if (q?.delivered) log?.(`[dsh-fish] 补上了排队的话 ${q.delivered} 句`)
            // 2026-11-20（用户 m03134 第 12 轮）：以前这里只有 `.catch(() => {})`，
            // 「该补的没补进去」和「本来就没人排队」在日志里长得一样。
            if (q?.stuck > 0) log?.(`[dsh-fish] 排队的话还有 ${q.stuck} 句没补进去（会话头没写完？等下次打开再试）`)
          })
          .catch((err) => log?.(`[dsh-fish] 补排队的话时抛了：${String(err?.message ?? err).slice(0, 120)}`))
      }
    } catch (err) {
      state.why = String(err?.message ?? err).slice(0, 200)
      log?.(`[dsh-fish] 身份段挂了：${state.why}`)
    }
  }
  const off = ctx.on?.('agent/created', onCreated)
  if (typeof off !== 'function') {
    // 没挂上监听也别抛：index.js 会让插件照常启动，只是她的身份会缺一段。
    state.why = 'ctx.on 不可用'
    return () => {}
  }
  // 轮边界（issue #110）：新的一轮开始、或者上一轮结束，就把身份快照丢掉，
  // 让下一轮重新读盘。同一个 turn 里的第 2、3 步不丢——那正是要防的位置。
  //
  // issue #234（2026-12-11，外部报告）：`user/message` 里还有一类是宿主自己的
  // runtime-context 快照（`source.kind === 'runtime-context'`）。它是在第 1 步
  // assemble 之后才落盘的，不是新的一轮；以前照样清快照，于是第 2 步重读身份
  // 文档、把整份系统提示词再发一遍。真正的轮边界由 turn/start、turn/end 兜着，
  // 这一类快照必须跳过。
  const offTurn = ctx.on?.('session/event', (session, event) => {
    try {
      const type = String(event?.type ?? '')
      const sid = String(session?.header?.id ?? session?.id ?? '')
      if (!sid) return
      if (type === 'system/message') {
        // 宿主默认人格段还在，说明这一轮没有经过 reorderForHer：可能根本没重装（复用），
        // 也可能重装了但身份段没挂上。把本轮组装计数带上，这两种情况才分得开。
        if (systemTextOf(event).includes('You are a coding agent')) {
          const base = assembleAtTurnStart.get(sid) ?? 0
          const n = Math.max(0, (assembleSeen.get(sid) ?? 0) - base)
          log?.(`[dsh-fish] 系统提示词落盘：带宿主人格段（本轮 assemble=${n}；0=复用/未挂，>0=重装但没挂上）`)
        }
        return
      }
      noteHostClock(sid, event)
      if (!isTurnBoundaryEvent(event)) return
      // #251：DSH 先组装，再把这一步的来信写入会话。已开轮时即使是真人来信，
      // 也不能在这里丢掉刚才的快照，否则 growth_commit 后同轮就会重发身份段。
      if (type === 'user/message' && assembleAtTurnStart.has(sid)) return
      if (type === 'turn/start') assembleAtTurnStart.set(sid, assembleSeen.get(sid) ?? 0)
      if (type === 'turn/end') assembleAtTurnStart.delete(sid)
      forgetTurnIdentity(sid)
      // 等到新的一轮再接入异步登记的白名单工具，不在轮内重装。
      if (type === 'turn/start') recheckToolRestrict(sid)
    } catch { /* 认不出来就算了：最多下一轮还用旧的那份 */ }
  })
  // 挂上也要留一行（2026-12-11，用户 m01274）：和首轮 system/message 的时间对一下，
  // 就能看出 agent 是不是建在这行之前；没有这行时，「自检零命中」既可能是没挂，也可能是没跑。
  try {
    const saved = JSON.parse(stripBom(readFileSync(resolve(root, 'home.json'), 'utf8')))
    log?.(`[dsh-fish] 身份守卫已挂上：home=${saved?.sessionId || 'none'}`)
  } catch {
    log?.('[dsh-fish] 身份守卫已挂上：home=none')
  }
  // 冷会话可能已经由宿主恢复好了（session-auto-resume），而 agent/created
  // 发生在我们注册监听之前。补扫一遍，让这些会话也能拿到身份段。
  for (const agent of liveAgents(ctx)) {
    try { onCreated({ agent }) } catch { /* 单条坏了不拖累其他 */ }
  }
  return () => {
    try {
      off()
      if (typeof offTurn === 'function') offTurn()
    } catch { /* 已经卸载过 */ }
  }
}
