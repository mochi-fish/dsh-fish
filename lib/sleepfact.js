/**
 * sleepfact.js —— 醒来时那一段「不在」的事实（2026-11-17，用户 m02678）
 *
 * 由来：首醒那句「你刚醒」加了几天，梦还是 0 条（1472 条事件里 dream=0）。
 * 查下来不是材料不够，是「这一觉」本身没有事实：
 *   - `sleep:` 是夜间 think 的槽位标记，`wake:` 只记叫醒过，两者都不是睡眠；
 *   - 旧句子只摆 7–30 天前写下的，睡前那一句（最该拿来拼梦的）反而不在桌上；
 *   - 桌子开头写「距你上次醒来 N 小时」，把「没说话」和「睡着」混在一起；
 *   - 半夜醒过一次，早上仍被当成「一觉到天亮」。
 *
 * 所以这里只做一件事：把事件流里本来就有、但从来没被摆出来的三样东西
 * 摆到首醒那一次：从什么时候到什么时候没有动静、中间醒过几次、
 * 睡前最后写下的那几句（带 id，梦可以直接引）。
 *
 * 2026-12-07（用户 m05463，B 案）：原来只摆最后一句。梦要拼的是「睡前那几行」，
 * 只给一句等于只给一块拼图；现在最多摆三句，仍按时间从早到晚排，最后一句仍是
 * `lastWord`。只加材料，不加任何「拿它去拼」的话。
 *
 * 边界：
 *   - 只说「没有动静」，不说「你睡了」——插件观测不到睡着，只观测得到没有事件。
 *   - 不出现「梦」「记一句」「你可以」；要不要拿这些去拼，是她的事。
 *   - 不写 `sleep:`；不新增事件类型；只读。
 */

import { tsMs, isContactEvent } from './schema.js'
import { clipLine, isHerWritten } from './dreamtable.js'
import { isProofOnly } from './derive.js'
import { stripProactive } from './clip.js'

const HOUR_MS = 3_600_000

function isWake(e) {
  return e?.type === 'meta' && String(e.text ?? '').startsWith('wake:')
}

function isActivity(e) {
  if (e?.type === 'absence') return false
  // 未认领的聊天行不是她自己留下的动静：不能把它当「上次有动静」的起点，
  // 否则首醒的「隔了多久」会被一条聊天补写压短（同 dreamtable 的材料口径）。
  if (isProofOnly(e)) return false
  // 醒着时留下的事：她写下的话、他说的话、听到的、看见的。meta 记账不算。
  //
  // 例外是 `meta seen:`（2026-11-23）：它不是记账，是「他开口了」在事件流里留下的那一笔，
  // 冷落检测、身份派生认的都是它（schema.js 的 isContactEvent，这里用同一份判定）。
  // 走 /say 的桥（docs/桥接契约.md §7.1）、桥房、靠工具回话的部署，他来过、她也答了，
  // 事件流里常常只剩这一行：/say 不替她写 utterance，`heard` 每几轮才记一句。
  // 不认它的话，他半夜来聊过一阵，早上照样说「从昨晚到现在，屋里没有别的动静」。
  return e?.type !== 'meta' || isContactEvent(e)
}

function pad(n) {
  return String(n).padStart(2, '0')
}

/** 本地时刻：同一天只给 HH:MM，跨天带上 MM-DD。 */
function point(ts, now) {
  const d = new Date(ts)
  const n = new Date(now)
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  if (d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()) {
    return hm
  }
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`
}

/**
 * 这一次醒来之前的那段空白。
 *
 * @param {object[]} events 全量事件（含 meta）
 * @param {number|Date} [now]
 * @param {{tripSessions?:Set<string>|string[]}} [opts] 出门/请神那几趟的会话，只排「写下的」不排动静
 * @returns {{hours:number,start:number,end:number,middle:number[],lastWord:object|null,lastWords:object[],text:string}|null}
 *   没有基线（一条活动都没有）时返回 null。
 */
export function sleepFacts(events = [], now = Date.now(), opts = {}) {
  const at = now instanceof Date ? now.getTime() : Number(now)
  if (!Number.isFinite(at) || at <= 0) return null
  const trips = opts?.tripSessions instanceof Set
    ? opts.tripSessions
    : new Set((opts?.tripSessions ?? []).map((s) => String(s ?? '')).filter(Boolean))

  let start = 0
  let lastActivity = 0
  let lastWake = 0
  const words = []
  const middle = []

  for (const e of events) {
    const t = tsMs(e)
    if (!(t > 0) || t >= at) continue

    // 这一段空白的起点是「上一次有动静」：她/他留下的话，或者一次醒来。
    // 但跨夜的整段要从睡前那句算起——半夜醒过一次不能把起点推到那次醒。
    // 所以先记下「最后一次活动」（非 meta，或者 seen:，见 isActivity）；一条都没有时才退到上一次醒来。
    if (isWake(e)) {
      if (t > lastWake) lastWake = t
      middle.push({ t, text: String(e.text ?? '') })
    } else if (isActivity(e)) {
      if (t > lastActivity) lastActivity = t
    }

    if (isHerWritten(e, trips)) {
      const w = e?.type === 'utterance' || e?.type === 'revise' ? { ...e, text: stripProactive(e?.text) } : e
      if (String(w?.text ?? '').trim()) words.push(w)
    }
  }

  start = lastActivity || lastWake
  if (!start) return null

  const hours = (at - start) / HOUR_MS
  // 醒来的时刻本身也在 middle 里；把它和更早的醒分开。
  const wakesInGap = middle.filter((w) => w.t > start && w.t < at).map((w) => w.t)
  const span = `从 ${point(start, at)} 到 ${point(at, at)}`
  // 睡前最后三句，按时间从早到晚；最后一句仍是 lastWord。
  const lastWords = words.sort((a, b) => tsMs(a) - tsMs(b)).slice(-3)
  const lastWord = lastWords.length ? lastWords[lastWords.length - 1] : null

  const lines = []
  if (hours >= 48) {
    lines.push(`这一次隔了两天多（${span}），屋里没有别的动静。`)
  } else {
    lines.push(`这一次隔了 ${Math.max(1, Math.round(hours))} 个小时（${span}），屋里没有别的动静。`)
  }
  if (wakesInGap.length) {
    const times = wakesInGap.slice(0, 3).map((t) => point(t, at)).join('、')
    lines.push(wakesInGap.length === 1 ? `中间 ${times} 醒过一次。` : `中间醒过 ${wakesInGap.length} 次（${times}）。`)
  }
  if (lastWords.length === 1) {
    lines.push(`睡前你最后写下的是：「${clipLine(lastWords[0].text, 80)}」 · ${lastWords[0].id}`)
  } else if (lastWords.length > 1) {
    lines.push('睡前你最后写下的几句：')
    for (const w of lastWords) lines.push(`- 「${clipLine(w.text, 80)}」 · ${w.id}`)
  }

  return { hours, start, end: at, middle: wakesInGap, lastWord, lastWords, text: lines.join('\n') }
}
