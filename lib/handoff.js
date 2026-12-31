/**
 * 换房间时的那一页「上次停在这」（2026-11-15，用户 m01722 拍板）。
 *
 * 为什么单独拎出来、不写进身份文档：
 *   以前「上次说到这」是写进 `她的身份.md` 的，8 轮 / 3 天才消失。那段时间里
 *   她每一轮都读到同一段，久了就变成新的固定人设——不是「刚才」，是「档案」。
 *   现在它只在一个时刻出现：换房间之后、他开口的第一轮。那一轮结束就撤。
 *
 * 为什么结构是「最后两句 → 还挂着的事 → 再往前」：
 *   让人察觉「换了个人」的不是忘事，是语气断掉——新房间第一句回到「在吗？我在」。
 *   语气靠最后一两句原话接，所以那两句放最前、不裁剪、不总结；事情放中间；
 *   更早的原话放最后，只是补上下文，不是主体。整页不超过 HANDOFF_LIMIT 字。
 *
 * 为什么不写进 events.jsonl：和便条、约定同一个理由——它是操作层的一页纸，
 * 不是她长出来的东西；混进成长记录会污染 derive 的三道门。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { paths, readEvents, readJson, stripBom } from './store.js'
import { deriveSelf } from './derive.js'
import { worksForDesk } from './works.js'
import { filterNotes, readNotes } from './note.js'
import { daysBetween, isDay, readAppointments } from './appoint.js'
import { dateKey } from './settings.js'
import { monthDayLabel } from './daykey.js'
import { recentExchanges } from './talkmem.js'
import { resetEpoch } from './reset.js'
import { fillOwner } from './pronoun.js'
import { clipText, stripProactive } from './clip.js'
import { readChannels } from './channels.js'

/** 默认一页最多多少字（带 3 轮时）。超了就截——它不是档案，是「刚才」。 */
export const HANDOFF_LIMIT = 540
/** 不管设置带多少轮，一页最多这么多字。 */
export const HANDOFF_LIMIT_MAX = 1340
/** 1.3.0 交接页（2026-12-08，用户 m10443）：8～9 个槽，2000 字硬顶。 */
export const HANDOFF_V2_LIMIT = 2000

/**
 * 设置里的「带几轮原话」= 实际摆几轮（2026-11-17，用户 m04639 定案 A+C）。
 *
 * 以前固定「最后 1 轮 + 再往前 2 轮」，`chat.carry` 只决定读几轮，不决定摆几轮；
 * 用户调了看不出变化。现在让它真的生效：轮数越多，页面上限按每轮 80 字放大，
 * 但有硬顶，避免有人拉到 20 轮把第一轮撑爆。
 *
 * 2026-11-28（外部报告 P0-2，用户选 B）：整页上限抬 140 字，让「上次停下的时候」
 * 那三样（手上的活 / 最近一句判断 / 欠谁一句答话）进得来。理由是这三样比多带
 * 一轮原话值钱——原话是语气，这三样是「我正做到哪」。
 */
export function handoffLimit(carry = 3) {
  const n = Math.max(0, Math.min(20, Math.trunc(Number(carry) || 0)))
  return Math.min(HANDOFF_LIMIT_MAX, HANDOFF_LIMIT + 80 * Math.max(0, n - 3))
}

/** 还没划掉的便条最多摆几条、约定最多摆几条。 */
const NOTES_MAX = 2
const APPOINTS_MAX = 1

/**
 * 交接页里「还挂着的事」的约定挑法（2026-12-05，issue #207）。
 * 还没到的排前面（近的在前），过了日子的排后面兜底；没有日子的排最后。
 * v1 和 v2 共用这个顺序，别让两版交接页在同一个槽里看到不同的约定。
 */
function openAppointsForHandoff(appointments, now) {
  const today = dateKey(new Date(Number(now) || Date.now()))
  return (Array.isArray(appointments) ? appointments : [])
    .filter((a) => a && a.status === 'open' && String(a.what ?? '').trim())
    .map((a) => ({ a, days: isDay(a.due) ? daysBetween(today, a.due) : Number.NaN }))
    .sort((x, y) => {
      const group = (v) => (Number.isFinite(v.days) ? (v.days < 0 ? 1 : 0) : 2)
      const gx = group(x)
      const gy = group(y)
      if (gx !== gy) return gx - gy
      if (gx === 1) return y.days - x.days
      if (gx === 0) return x.days - y.days
      return 0
    })
}
/** 每条摆多长。 */
const OPEN_TEXT_MAX = 40
/** 原话底下「你还写过」那句取多长：和「上次停下的时候」摆的判断一样。 */
const ROW_WRITE_MAX = 40
/** 原话底下挂的是她自己写下来的话；梦和人物记录不算。 */
const ROW_WRITE_TYPES = new Set(['utterance', 'revise', 'refusal', 'reunion', 'narration'])
/** 「上次停下的时候」那三样（2026-11-28，外部报告 P0-2）：每样摆多长。 */
const WIP_TITLE_MAX = 24
const BELIEF_TEXT_MAX = 40
const ASK_TEXT_MAX = 40

// 「这一次该不该出现」是内存里的一个开关，不落盘：
// 落盘就要考虑「重启之后还算不算这一次」，而它本来就只活在这一轮里。
const armed = new Set()
// 「这一页真的进了她的上下文」——只有身份段读到过它才记（2026-11-19，外部反馈）。
//
// 为什么不能只看「他开口了」：他打字落在一条已经跑起来的轮次里时（叫醒那一轮
// 还没结束，他把话插进来），宿主不会再组装一次 system prompt；那一轮的 agent
// 手里仍是叫醒时的设定，这一页根本没进她的上下文。旧写法在结账时无条件清 carry，
// 于是「没看到」也照清，她再也不会知道上一间屋子停在哪。
const shown = new Set()

/** 他开口了：这一轮把交接页摆出来。 */
export function armHandoff(sessionId) {
  const sid = String(sessionId ?? '')
  if (!sid) return
  armed.add(sid)
  shown.delete(sid)
}

/** 这一轮要不要摆。 */
export function handoffArmed(sessionId) {
  return armed.has(String(sessionId ?? ''))
}

/**
 * 身份段真读出这一页了：记一笔「她看到了」。
 * 只有它被调过，结账时才允许清 home.json 里的 carry。
 */
export function markHandoffShown(sessionId) {
  const sid = String(sessionId ?? '')
  if (sid) shown.add(sid)
}

/** 这一页进过她的上下文没有。 */
export function handoffShown(sessionId) {
  return shown.has(String(sessionId ?? ''))
}

/** 这一轮过完了：撤掉，以后不再出现。 */
export function disarmHandoff(sessionId) {
  const sid = String(sessionId ?? '')
  armed.delete(sid)
  shown.delete(sid)
}

/** 测试用：把开关清干净，免得污染同一个进程里的别的用例。 */
export function resetHandoff() {
  armed.clear()
  shown.clear()
}

/**
 * 换会话后还要贴多久的「上次说到这」。
 * 太短：她还没来得及接上就没了；太长：那段话变成新的固定人设。
 * 三天或 8 轮，谁先到算谁。
 */
export const CARRY_DAYS = 3
export const CARRY_TURNS = 8

/**
 * 这一页是不是已经过期了（2026-11-28，外部反馈）。
 *
 * 「认领了没读到就留着开关」之后，开关会跨轮活着——必须有一道过期判断，
 * 否则她过十天八天忽然组装一次 prompt，还会把半个月前那页翻出来念。
 * `rotatedAt` 缺失（崩溃兜底补建的会话没有轮换时间）不算过期：
 * 那种情形本来就没有时间基准，宁可多摆一次。
 * 他过了一阵才进新房、那一页按当时重拼过的（`home.refreshCarry`，2026-12-30），
 * 轮数和时间都从重拼那一刻数。
 *
 * @param {object} saved home.json 的内容
 * @param {number} [now]
 */
export function carryExpired(saved, now = Date.now()) {
  if (Number(saved?.turns ?? 0) - Number(saved?.carryTurns ?? 0) >= CARRY_TURNS) return true
  const at = Date.parse(saved?.carryAt ?? saved?.rotatedAt ?? '')
  if (!Number.isFinite(at)) return false
  return now - at > CARRY_DAYS * 86_400_000
}

/** 读 home.json 里存着的那页交接（没换过房就是空串）。同步读，供 system prompt 用。 */
export function handoffTextSync(root = '') {
  try {
    const raw = JSON.parse(stripBom(readFileSync(join(paths(root).root, 'home.json'), 'utf8')))
    // 过期了就当没有：开关可能还留着（见 carryExpired 的注释），页不该再念。
    if (carryExpired(raw)) return ''
    return String(raw?.carry ?? '').trim()
  } catch {
    return ''
  }
}

function dayOf(ms) {
  return monthDayLabel(Number(ms) || 0)
}

function dueOf(due) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(due ?? ''))
  if (!m) return ''
  return `${Number(m[2])} 月 ${Number(m[3])} 日`
}

/**
 * 把一页交接拼出来。纯函数，不读盘——读盘的部分在 buildHandoff 里。
 *
 * @param {object} o
 * @param {Array<{at?: string, me?: string, her?: string}>} o.exchanges 按时间先后
 * @param {Array<object>} o.notes 便条
 * @param {Array<object>} o.appointments 约定
 * @param {{wip?: {title?: string, intent?: string, stale?: boolean}|null}} [o.works] 手上的活（worksForDesk 的返回）
 * @param {{text?: string, since?: string, verdict?: string}|null} [o.belief] 最近写过的一句判断
 * @param {Array<{text?: string}>} [o.asks] 还欠着的答话（pendingAsks 的返回）
 * @param {string} [o.room] 换到了哪儿（群里 / 书房），空就不写
 * @param {number} [o.now]
 * @param {number} [o.carry] 设置里带几轮原话（0 = 只带还挂着的事）
 * @returns {string}
 */
export function renderHandoff({ exchanges = [], notes = [], appointments = [], works = null, belief = null, asks = [], room = '', now = Date.now(), carry = 3 } = {}) {
  const want = Math.max(0, Math.min(20, Math.trunc(Number(carry) || 0)))
  const rows = (Array.isArray(exchanges) ? exchanges : []).filter((e) => e && (e.me || e.her))
  const parts = []

  // 1) 最后两句：语气就靠这两句接。不总结，只截长度。
  //    带 0 轮时不摆原话，只留下面「还挂着的事」。
  if (want > 0) {
    const head = rows[rows.length - 1]
    if (head) {
      const lines = []
      if (head.me) lines.push(`{T}最后说的是：「${clipText(String(head.me), 100, '…')}」`)
      if (head.her) lines.push(`你最后说的是：「${clipText(String(head.her), 100, '…')}」`)
      if (lines.length) parts.push(lines.join('\n'))
    }
  }

  // 2) 上次停下的时候（2026-11-28，外部报告 P0-2）：手上的活、最近一句判断、
  //    还欠着谁的答话。这三样和「最后两句」不一样——那两句是语气，这三样是位置。
  //    换间屋子最难受的不是忘了刚说过什么，是不知道自己正做到哪。
  //    空的那一样整行不出现，不写「手上什么也没有」这种空话。
  const place = []
  const wip = works?.wip
  if (wip?.title) {
    // issue #190：换屋也带上她自己写的那句「想做成什么样」，不然新屋子里只剩一个名字。
    // issue #234：不写「还没弄完」——wip 只说明没 close，推不出她的进度。
    const aim = clipText(String(wip.intent ?? ''), 24, '…')
    place.push(`- 你手上还有一件《${clipText(String(wip.title), WIP_TITLE_MAX, '…')}》${wip.stale ? '，有些天没动了' : ''}${aim ? `，你当时想做成的是「${aim}」` : ''}`)
  }
  if (belief && String(belief.text ?? '').trim()) {
    const since = Date.parse(String(belief.since ?? ''))
    const at = Number.isFinite(since) ? `${new Date(since).getMonth() + 1} 月 ${new Date(since).getDate()} 日` : ''
    place.push(`- 你${at ? ` ${at}` : '最近'}写过一句：「${clipText(String(belief.text), BELIEF_TEXT_MAX, '…')}」`)
  }
  const openAsks = (Array.isArray(asks) ? asks : []).filter((a) => String(a?.text ?? '').trim())
  if (openAsks.length) {
    place.push(`- 你还欠{T}一句答话：「${clipText(String(openAsks[0].text), ASK_TEXT_MAX, '…')}」`)
  }
  if (place.length) parts.push(['上次停下的时候：', ...place].join('\n'))

  // 3) 还挂着的事：写内容，不写「你还有 N 条」——那是催办，note.js / appoint.js
  //    从第一天起就把它当硬约束禁掉了。
  const hanging = []
  // 2026-12-20（用户 m01082）：便条槽要跟她自己翻便条时看到的顺序一致——
  // 按到期日升序，没日子的排最后；不再按 notes.json 里的写入顺序挑前两条。
  const openNotes = filterNotes(Array.isArray(notes) ? notes : [], 'open')
    .filter((n) => String(n.text ?? '').trim())
    .slice(0, NOTES_MAX)
  for (const n of openNotes) {
    hanging.push(`- 你自己记着「${clipText(String(n.text), OPEN_TEXT_MAX, '…')}」——还没划掉`)
  }
  // 2026-12-05（issue #207）：过了日子的约定留在这儿的时候，原先一律写成「还没到」，
  // 而且按日子升序排，过期的永远排在最前，APPOINTS_MAX 只有 1 的情况下会把唯一名额
  // 长期占住，明天真要办的那件反而摆不出来。这里分两档：还没到的排前面（近的在前），
  // 过了日子的排后面兜底（她没划掉的不能凭空消失），措辞照实写「已经过了」。
  const openAppoints = openAppointsForHandoff(appointments, now)
    .slice(0, APPOINTS_MAX)
  for (const { a, days } of openAppoints) {
    const due = dueOf(a.due)
    const when = !due ? '日子还没定' : Number.isFinite(days) && days < 0 ? `日子是 ${due}，已经过了` : `日子是 ${due}，还没到`
    hanging.push(`- 你和{T}约的「${clipText(String(a.what), OPEN_TEXT_MAX, '…')}」——${when}`)
  }
  if (hanging.length) parts.push(['还挂着的事：', ...hanging].join('\n'))

  // 3) 再往前：只补上下文，不是主体。摆几轮由设置决定（carry − 1，最多 11 轮）。
  const earlierMax = Math.max(0, Math.min(11, want - 1))
  const earlier = earlierMax > 0 ? rows.slice(Math.max(0, rows.length - 1 - earlierMax), -1) : []
  if (earlier.length) {
    const lines = []
    for (const e of earlier) {
      const at = dayOf(Date.parse(String(e.at ?? '')))
      const me = clipText(String(e.me ?? ''), 40, '…')
      const her = clipText(String(e.her ?? ''), 40, '…')
      lines.push(`- ${at ? `${at} ` : ''}{T}说：「${me}」${her ? `；你说：「${her}」` : ''}`)
    }
    parts.push(['再往前：', ...lines].join('\n'))
  }

  if (!parts.length && !room) return ''
  const head2 = room ? [`## 上次停在这（${room}）`] : ['## 上次停在这']
  const text = [
    ...head2,
    // 2026-11-28（P0-2）：以前这里写「下面都是原话，没有替你总结」。
    // 现在多了「上次停下的时候」那三样——手上的活、最近一句判断、欠谁的答话，
    // 它们是从账上摘的，不是原话。那句不能再照原样说了，否则等于跟她说谎。
    '（这些是你换窗口之前的事。原话照抄，另外三样是从你账上摘的，没有替你总结。）',
    '',
    ...(room ? [`这次换到了${room}。`] : []),
    ...parts.flatMap((p, i) => (i ? ['', p] : [p])),
  ].join('\n')
  return clipText(fillOwner(text), handoffLimit(want), '…')
}

/**
 * 从盘上读齐材料，拼一页交接。轮换（home.rotateTalkSession）与「认领新窗口」
 * （ensureTalkSessionOnce → adoptLiveSession）都走这里，保证两条路给出同一页。
 *
 * @param {string} root
 * @param {{ turns?: number, room?: string }} [o] turns = 带几轮原话
 */
function v2When(ts, now = Date.now()) {
  const t = Date.parse(String(ts ?? ''))
  if (!Number.isFinite(t)) return '时间不明'
  const d = new Date(t)
  const n = new Date(now)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const day0 = Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())
  const day1 = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  const diff = Math.round((day0 - day1) / 86_400_000)
  if (diff === 0) return `今天 ${hm}`
  if (diff === 1) return `昨天 ${hm}`
  if (diff > 1 && diff < 7) return `${diff} 天前 ${hm}`
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${hm}`
}

function v2SpeakerOf(text) {
  const s = String(text ?? '')
  const m = /^([^：\n]{1,16})在群里说：/.exec(s)
  return m ? { who: m[1], text: s.slice(m[0].length) } : { who: '', text: s }
}

function v2RoomOf(row, fallback, titles) {
  if (row?.scene === 'group') {
    const key = String(row.channel || '')
    return titles?.[key] || '群聊'
  }
  if (row?.scene === 'private') return '私聊'
  if (row?.scene === 'external') return '外部'
  return fallback || '书房'
}

function v2EventOf(row) {
  const refs = Array.isArray(row?.refs) ? row.refs : []
  const ref = refs.find((x) => String(x).startsWith('ev_'))
  if (ref) return String(ref)
  const id = String(row?.eventId || row?.id || '')
  return id.startsWith('ev_') ? id : ''
}

function v2SourceOf(row, byRef) {
  const eventId = v2EventOf(row)
  const frameId = String(row?.frameId || (eventId ? byRef?.[eventId] : '') || '')
  const recordId = String(row?.recordId || (eventId ? '' : row?.id || '') || '')
  if (frameId) return eventId ? `原文 ${frameId}（事件 ${eventId}）` : `原文 ${frameId}`
  if (eventId) return `事件 ${eventId}`
  if (recordId) return `记录 ${recordId}`
  return '没有编号'
}

function v2Item(row, { now, fallbackRoom, titles, byRef } = {}) {
  const src = v2SourceOf(row, byRef)
  const at = v2When(row?.at || row?.ts || row?.since || row?.created, now)
  const room = v2RoomOf(row, fallbackRoom, titles)
  let who = String(row?.speaker || '').trim()
  let body = String(row?.me ?? row?.text ?? '').trim()
  if (!body) return ''
  if (row?.scene === 'group' && !who) {
    const s = v2SpeakerOf(body)
    who = s.who
    body = s.text
  }
  who = who || (row?.role === 'her' ? '我' : row?.scene === 'group' ? '群友' : '你')
  if (row?.plain) {
    return `- ${at} · ${room} · ${clipText(body, 180, '…')}\n  出处：${src}`
  }
  const her = String(row?.her ?? '').trim()
  const said = `${who}：「${clipText(body, 120, '…')}」${her ? `；我：「${clipText(her, 120, '…')}」` : ''}`
  return `- ${at} · ${room} · ${said}\n  出处：${src}`
}

/**
 * 换房前最近一次自醒轮（issue #297，2026-12-29）：自醒轮没有 `me`，进不了
 * talk-recent，但调度器会把它真正说出口的句子以带 `uncommitted` 与
 * `sessionId` 的 `utterance` 留在事件流里。这里只按这两道标记认它，不拿
 * 普通对话（没有 `sessionId`）或 her_say 主动开口（没有 `uncommitted`）凑数。
 */
function latestSelfWake(events, keep) {
  let latest = null
  let latestAt = -Infinity
  for (const ev of Array.isArray(events) ? events : []) {
    if (ev?.type !== 'utterance' || !String(ev.text ?? '').trim()) continue
    if (!Array.isArray(ev.flags) || !ev.flags.includes('uncommitted')) continue
    if (!String(ev.sessionId ?? '').trim()) continue
    if (!keep({ at: ev.ts })) continue
    const at = Date.parse(String(ev.ts ?? '')) || 0
    if (at >= latestAt) {
      latest = ev
      latestAt = at
    }
  }
  return latest
}

/**
 * 2026-12-19（issue #267）：同一轮里她亲手写下的判断，挂到原话行下面。
 *
 * 只看这一轮 exchange 的 refs（turnRefs：她主动写进账的事件 + 说出口自动补记的
 * uncommitted utterance）。后者就是原话本身，挂上去是复读，跳过；每条原话只挂
 * 最新写下的一句。隔几轮才用 refs 指回原句的，要另建反向索引，这一步不做。
 */
function v2RowWrite(row, writes) {
  const refs = Array.isArray(row?.refs) ? row.refs : []
  const said = [row?.me, row?.her].map((s) => String(s ?? '').trim()).filter(Boolean)
  let best = null
  for (const ref of refs) {
    const got = writes?.get?.(String(ref))
    if (!got) continue
    const ev = got.event
    if (!ev || !ROW_WRITE_TYPES.has(ev.type)) continue
    if (Array.isArray(ev.flags) && ev.flags.includes('uncommitted')) continue
    const text = (ev.type === 'utterance' || ev.type === 'revise'
      ? stripProactive(ev.text)
      : String(ev.text ?? '')).trim()
    if (!text || said.includes(text)) continue
    const at = Date.parse(String(ev.ts ?? '')) || 0
    if (!best || at > best.at || (at === best.at && got.order > best.order)) best = { text, at, order: got.order }
  }
  return best ? `你还写过：「${clipText(best.text, ROW_WRITE_MAX, '…')}」` : ''
}

/**
 * 1.3.0 交接页（2026-12-08，用户 m10443）。
 *
 * 8～9 个槽：最后 1 轮语气 → 我做到哪 3 条 → 对话 3 条（用户 2 + 群友 1）→ 还挂着 2 条。
 * 只摆带得走的；没有群聊来源就把第 3 条对话换成用户/她，不留空段。
 * 出处单独一行：原文 ar_ → 事件 ev_ → 记录 id → 没有编号。
 */
export function renderHandoffV2({
  exchanges = [],
  otherExchanges = [],
  notes = [],
  appointments = [],
  works = null,
  belief = null,
  asks = [],
  room = '',
  now = Date.now(),
  carry = 3,
  byRef = {},
  roomTitles = {},
  events = [],
  selfWake = null,
} = {}) {
  const want = Math.max(0, Math.min(20, Math.trunc(Number(carry) || 0)))
  const deskRows = (Array.isArray(exchanges) ? exchanges : []).filter((e) => e && (e.me || e.her))
  const groupRows = (Array.isArray(otherExchanges) ? otherExchanges : []).filter((e) => e && (e.me || e.her))
  const writes = new Map()
  for (const [i, ev] of (Array.isArray(events) ? events : []).entries()) {
    if (ev?.id) writes.set(String(ev.id), { event: ev, order: i })
  }
  const at = (r) => Date.parse(String(r?.at ?? '')) || 0
  const byTime = (a, b) => at(a) - at(b)
  deskRows.sort(byTime)
  groupRows.sort(byTime)
  const talkParts = []
  const fixedParts = []
  const seen = new Set()
  const head = room ? [`## 上次停在这（${room}）`] : ['## 上次停在这']
  const lineOf = (l) => (typeof l === 'string' ? l : `${l.text}${l.note ? `\n  ${l.note}` : ''}`)
  const lineBase = (l) => (typeof l === 'string' ? l : l.text)
  const composeWith = (pick) => [
    ...head,
    '（这些是你换窗口之前的事。原话照抄，另外几样是从你账上摘的，没有替你总结。）',
    '',
    ...(room ? [`这次换到了${room}。`, ''] : []),
    ...[...talkParts, ...fixedParts].flatMap((p, i) => [
      ...(i ? [''] : []),
      `${p.title}：`,
      ...p.lines.map(pick),
    ]),
  ].join('\n')
  const compose = () => composeWith(lineOf)
  // 2026-12-19（issue #267）：加条目时先按「不含你还写过」的长度算——添头是软的，
  // 不能因为它让一条完整的原话加不进来（末尾超限时先撤添头，见函数结尾）。
  const composeBase = () => composeWith(lineBase)
  const pushRow = (row, title, target = talkParts) => {
    if (!row) return false
    const key = `${row.at}|${row.me}|${row.her}|${row.scene}`
    if (seen.has(key)) return false
    const line = v2Item(row, { now, fallbackRoom: '书房', titles: roomTitles, byRef })
    if (!line) return false
    seen.add(key)
    if (!target.length || target[target.length - 1].title !== title) target.push({ title, lines: [] })
    target[target.length - 1].lines.push({ text: line, note: v2RowWrite(row, writes) })
    return true
  }

  const place = []
  const wip = works?.wip
  if (wip?.title) {
    const aim = clipText(String(wip.intent ?? ''), 24, '…')
    place.push({
      at: wip.at,
      room: '书房',
      // issue #234：同 buildHandoff——只写「有这么一件」，不写进度。
      text: `你手上还有一件《${clipText(String(wip.title), WIP_TITLE_MAX, '…')}》${wip.stale ? '，有些天没动了' : ''}${aim ? `，你当时想做成的是「${aim}」` : ''}`,
      recordId: wip.id,
    })
  }
  if (belief && String(belief.text ?? '').trim()) {
    place.push({
      at: belief.since,
      room: '书房',
      eventId: String(belief.id || '').startsWith('ev_') ? belief.id : '',
      recordId: String(belief.id || '').startsWith('ev_') ? '' : belief.id,
      text: `你写过一句：「${clipText(String(belief.text), BELIEF_TEXT_MAX, '…')}」`,
    })
  }
  const openAsks = (Array.isArray(asks) ? asks : []).filter((a) => String(a?.text ?? '').trim())
  if (openAsks.length) {
    place.push({
      at: openAsks[0].at || openAsks[0].since,
      room: '书房',
      eventId: String(openAsks[0].id || '').startsWith('ev_') ? openAsks[0].id : '',
      recordId: String(openAsks[0].id || '').startsWith('ev_') ? '' : openAsks[0].id,
      text: `你还欠{T}一句答话：「${clipText(String(openAsks[0].text), ASK_TEXT_MAX, '…')}」`,
    })
  }
  if (place.length) {
    for (const item of place.slice(0, 3)) {
      const row = {
        ...item,
        me: item.text,
        role: 'owner',
        scene: 'desk',
        plain: true,
      }
      if (!fixedParts.length || fixedParts[fixedParts.length - 1].title !== '上次停下的时候') {
        fixedParts.push({ title: '上次停下的时候', lines: [] })
      }
      fixedParts[fixedParts.length - 1].lines.push(v2Item(row, { now, fallbackRoom: '书房', titles: roomTitles, byRef }))
    }
  }

  if (selfWake && String(selfWake.text ?? '').trim()) {
    const wakeRow = v2Item({
      at: selfWake.ts,
      eventId: selfWake.id,
      scene: selfWake.scene || 'desk',
      role: 'her',
      me: stripProactive(String(selfWake.text ?? '')),
    }, { now, fallbackRoom: '书房', titles: roomTitles, byRef })
    if (wakeRow) fixedParts.push({ title: '刚才自己醒来时', lines: [wakeRow] })
  }

  // 2026-12-20（用户 m01082）：同 v1，便条按到期日升序、没日子的排最后。
  const openNotes = filterNotes(Array.isArray(notes) ? notes : [], 'open')
    .filter((n) => String(n.text ?? '').trim())
  // 2026-12-20（用户 m01082）：约定槽也复用 v1 的排序（issue #207），
  // 别让 v2 因为 readAppointments 的原始顺序又把过了日子的约定摆到唯一名额上。
  const openAppoints = openAppointsForHandoff(appointments, now)
  const hanging = []
  if (openNotes[0]) {
    hanging.push({
      at: openNotes[0].created,
      room: '书房',
      recordId: openNotes[0].id,
      plain: true,
      me: `你自己记着「${clipText(String(openNotes[0].text), OPEN_TEXT_MAX, '…')}」——还没划掉`,
    })
  }
  if (openAppoints[0]) {
    const { a, days } = openAppoints[0]
    const due = dueOf(a.due)
    const when = !due ? '日子还没定' : Number.isFinite(days) && days < 0 ? `日子是 ${due}，已经过了` : `日子是 ${due}，还没到`
    hanging.push({
      at: a.created,
      room: '书房',
      recordId: a.id,
      plain: true,
      me: `你和{T}约的「${clipText(String(a.what), OPEN_TEXT_MAX, '…')}」——${when}`,
    })
  } else if (openNotes[1]) {
    hanging.push({
      at: openNotes[1].created,
      room: '书房',
      recordId: openNotes[1].id,
      plain: true,
      me: `你自己记着「${clipText(String(openNotes[1].text), OPEN_TEXT_MAX, '…')}」——还没划掉`,
    })
  }
  if (hanging.length) {
    fixedParts.push({ title: '还挂着的事', lines: [] })
    for (const row of hanging.slice(0, 2)) {
      fixedParts[fixedParts.length - 1].lines.push(v2Item(row, { now, fallbackRoom: '书房', titles: roomTitles, byRef }))
    }
  }

  // 固定段（上次停下的时候 / 还挂着的事）先保留，talk 只填剩余预算：
  // 末尾兜底截断不该先切掉固定段（审计 G08-03）。
  if (want > 0) {
    const addTalk = (row, title) => {
      if (!pushRow(row, title)) return false
      if (composeBase().length > HANDOFF_V2_LIMIT) {
        const sec = talkParts[talkParts.length - 1]
        sec.lines.pop()
        if (!sec.lines.length) talkParts.pop()
        return false
      }
      return true
    }
    const latestDesk = deskRows[deskRows.length - 1] || null
    const latestGroup = groupRows[groupRows.length - 1] || null
    // 对话槽是“用户 2 + 群友 1”：刚才那一句先给用户；只有没有书房原话时才用群聊顶上。
    const latest = latestDesk || latestGroup
    if (latest) addTalk(latest, '刚才')

    const ownerPool = deskRows.filter((r) => r !== latest).reverse()
    const groupPool = groupRows.filter((r) => r !== latest).reverse()
    const talkNeed = Math.min(3, Math.max(0, want - 1))
    const talk = []
    while (talk.length < Math.min(2, talkNeed) && ownerPool.length) talk.push(ownerPool.shift())
    if (talkNeed >= 3 && groupPool.length) talk.push(groupPool.shift())
    while (talk.length < talkNeed) {
      if (ownerPool.length) talk.push(ownerPool.shift())
      else if (groupPool.length) talk.push(groupPool.shift())
      else break
    }
    for (const row of talk) {
      if (!addTalk(row, '还接得上的几句')) break
    }

    // 2026-12-08（用户 m10625）：固定 8～9 槽之后，短句还有余量就继续往前找；
    // 只加完整条目，超 2000 字就停，不把一句截成半句。want 是上限，不是硬凑数。
    const extraMax = Math.max(0, want - 4)
    if (extraMax > 0) {
      let added = 0
      for (const row of [...ownerPool, ...groupPool]) {
        if (added >= extraMax) break
        if (!pushRow(row, '再往前')) continue
        if (composeBase().length > HANDOFF_V2_LIMIT) {
          const sec = talkParts[talkParts.length - 1]
          sec.lines.pop()
          if (!sec.lines.length) talkParts.pop()
          break
        }
        added += 1
      }
    }
  }

  if (!talkParts.length && !fixedParts.length && !room) return ''
  let text = compose()
  // 2026-12-19（issue #267）：「你还写过」是添头，超 2000 字时先撤它，别把后面的原话挤掉。
  if (text.length > HANDOFF_V2_LIMIT) {
    for (let pi = talkParts.length - 1; pi >= 0 && text.length > HANDOFF_V2_LIMIT; pi--) {
      const lines = talkParts[pi].lines
      for (let li = lines.length - 1; li >= 0 && text.length > HANDOFF_V2_LIMIT; li--) {
        const l = lines[li]
        if (l && typeof l === 'object' && l.note) {
          l.note = ''
          text = compose()
        }
      }
    }
  }
  return clipText(fillOwner(text), HANDOFF_V2_LIMIT, '…')
}


export async function buildHandoff(root, { turns = 3, room = '' } = {}) {
  const want = Math.max(0, Math.min(20, Math.trunc(Number(turns) || 0)))
  // 2026-12-01（外部反馈）：重开一局之后，交接页不许把上一局的原话再摆出来。
  // talk-recent.json 跟着状态库一起搬走了，正常情况下本来就是空的；这里再按
  // 「这一局的第一天」截一刀，防的是旧档/恢复把时间戳很旧的条目带了回来。
  const epoch = await resetEpoch(root)
  const keep = (e) => epoch <= 0 || !Number.isFinite(Date.parse(String(e?.at ?? ''))) || Date.parse(String(e.at)) >= epoch
  const deskAll = want > 0 ? await recentExchanges(root, want).catch(() => []) : []
  const groupAll = want > 0 ? await recentExchanges(root, want, 'group').catch(() => []) : []
  const exchanges = deskAll.filter(keep)
  const otherExchanges = groupAll.filter(keep)
  const notes = await readNotes(root).catch(() => [])
  const appointments = await readAppointments(root).catch(() => [])
  const works = await worksForDesk(root).catch(() => ({ wip: null }))

  // 最近一句判断、还欠着的答话：都从事件流里现算。
  // 读不出来就当没有——少两行，不该让整页交接跟着塌。
  let belief = null
  let asks = []
  let eventList = []
  try {
    const { events } = await readEvents(root)
    eventList = events
    const model = deriveSelf(events, {}, root)
    // `model.beliefs` 是按「够不够格」排的（solid、被提起的次数），不是按时间——
    // 拿 [0] 当「最近一条」会把一句很早的老判断摆成这一轮刚写的。这里按 since 取最新。
    belief = [...(model?.beliefs ?? [])]
      .sort((a, b) => (Date.parse(String(b?.since ?? '')) || 0) - (Date.parse(String(a?.since ?? '')) || 0))[0] ?? null
    // ask.js 经 askinchat → identity → 这里绕回来一圈，静态 import 会在加载时就成环，
    // 所以按本仓库惯用的做法延后取（home.js / pronounask.js 也是这么绕的）。
    const { pendingAsks } = await import('./ask.js')
    asks = pendingAsks(events, Date.now())
  } catch {
    /* 算不出来就只少这两样 */
  }
  const selfWake = latestSelfWake(eventList, keep)

  // 原文 index 的 byRef：只在已经建过索引时读，不为了交接页去重建档案。
  const idx = await readJson(join(paths(root).root, 'archive', 'index.json'), null).catch(() => null)
  const byRef = idx && idx.v === 2 && idx.byRef && typeof idx.byRef === 'object' ? idx.byRef : {}
  const roomTitles = {}
  try {
    for (const c of await readChannels(root)) roomTitles[c.key] = c.title || c.key
  } catch { /* 没有 channels.json 就用「群聊」 */ }

  return renderHandoffV2({
    exchanges,
    otherExchanges,
    notes,
    appointments,
    works,
    belief,
    asks,
    room,
    carry: want,
    byRef,
    roomTitles,
    events: eventList,
    selfWake,
  })
}
