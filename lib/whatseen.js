/**
 * whatseen.js —— 「她今天看了什么」的唯一口径（2026-10-30，用户 m0xxxx 客户反馈）
 *
 * 问题是这么来的：报告、历史、状态窗三处都从 `browse:` 记账取数，
 * 而 `browse:` 记的是**她翻列表时读过的标题/简介/评论/弹幕**——
 * 一件跟「有没有真的看见画面」无关的事。于是她只扫了眼标题，
 * 日志里也写成「看了」。客户当场否认："我没看过，我只是点开瞄了一眼。"
 *
 * 事件流里其实一直有两种东西，只是从来没人分开读过：
 *   `watched:<日期> <bvid>`  —— 真的抽了帧、真的看过画面（唯一凭证）
 *   `browse:` / `look:`      —— 翻到过 / 点了标题，只有字，没有画面
 *
 * 所以这里只做一件事：把这两类分开，给上层的报告、历史、状态窗**同一份口径**。
 * 三层各写一份判断的后果是同一件事在三个地方各说各话——原来就是这么坏掉的。
 *
 * 关于 `hand:<日期> <bvid>`（他单独递过来的那条）：
 * 它只表示"他递了"，不表示"她看了"。所以它自己不进「看过」，
 * 只用来给已经看过的条目打一个「他递过来的」标记，以及统计"递了还没看"。
 */

import { parseBrowseLine } from './browse.js'

/** 视频的公开地址。她看的东西必须是用户能点开的。 */
export function videoUrl(bvid) {
  const b = String(bvid ?? '').trim()
  return /^BV[0-9A-Za-z]{10}$/.test(b) ? `https://www.bilibili.com/video/${b}` : ''
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

/**
 * 解析一条带日期的记账行：
 *   `watched:2026-10-30 BV1xx411c7mD`
 *   `watched:2026-10-30 BV1xx411c7mD {"title":"…","up":"…","duration":183}`
 *
 * 两种形状都要认：老事件只有 BV 号（0.8.1 之前落的全是这种），
 * 新事件多带一段 JSON 展示信息。**向后兼容靠这里，不靠调用方各判断一次。**
 *
 * @returns {{dk:string, bvid:string, info:object|null}|null}
 */
function parseDated(text, prefix) {
  const t = String(text ?? '')
  if (!t.startsWith(prefix)) return null
  const rest = t.slice(prefix.length)
  const sp = rest.indexOf(' ')
  if (sp < 0) return null
  const dk = rest.slice(0, sp).trim()
  if (!DAY_RE.test(dk)) return null
  const tail = rest.slice(sp + 1).trim()
  const bvid = tail.split(/\s+/)[0] ?? ''
  // 畸形记账行（not-a-bv）以前会被当成有效条目带进链接为空、集合却命中的状态；
  // 这里统一走 videoUrl 的严格 BV 正则（2026-12-17，审计 G19-07）。
  if (!videoUrl(bvid)) return null
  let info = null
  const brace = tail.indexOf('{')
  if (brace >= 0) {
    try {
      const o = JSON.parse(tail.slice(brace))
      if (o && typeof o === 'object' && !Array.isArray(o)) info = o
    } catch {
      info = null // 坏 JSON 就当没有展示信息，BV 号照样能用
    }
  }
  return { dk, bvid, info }
}

export const parseWatchedLine = (t) => parseDated(t, 'watched:')
export const parseLookLine = (t) => parseDated(t, 'look:')

/**
 * `judged:<bvid> [标题]` —— 她点名用 what=video 看过、判断过的那一条。
 * 看标题不算；只有真的打开过这一条，才从「还没摆过」的积压里划掉。
 */
export const parseJudgedLine = (t) => {
  const s = String(t ?? '')
  if (!s.startsWith('judged:')) return null
  const bvid = s.slice(7).trim().split(/\s+/)[0]
  return videoUrl(bvid) ? { bvid } : null
}
export const parseHandLine = (t) => parseDated(t, 'hand:')

function num(x) {
  return Number(x) || 0
}

/**
 * 今天**真的看过画面**的条目（`watched:`）。按事件顺序，bvid 去重。
 * 老事件没有标题等展示信息时留空——上层要能优雅显示成裸 BV 号。
 */
export function watchedItems(events, dk) {
  const out = []
  const seen = new Set()
  const handed = new Set()
  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    const h = parseHandLine(e.text)
    if (h && h.dk === dk) handed.add(h.bvid)
  }
  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    const got = parseWatchedLine(e.text)
    if (!got || got.dk !== dk || seen.has(got.bvid)) continue
    seen.add(got.bvid)
    const i = got.info ?? {}
    out.push({
      bvid: got.bvid,
      title: String(i.title ?? '').slice(0, 120),
      up: String(i.up ?? '').slice(0, 60),
      duration: num(i.duration),
      view: num(i.view),
      url: videoUrl(got.bvid),
      handed: handed.has(got.bvid),
      how: 'watch',
    })
  }
  return out
}

/**
 * 今天翻到过、但没看画面的条目。
 *
 * 两种来源合成一份：
 *   1. `browse:` / `browse-more:` 记账（刷站时读过的标题与评论）
 *   2. `look:<日期> <bvid>`（她自己点名要点开的那条）
 * 已经在 `watched:` 里的剔除——看过的画面不该退回到"只是翻到过"。
 *
 * 展示信息优先取 `browse:` 记账（它一直有标题/UP/时长），
 * 没有就用 `look:` 行里带的 JSON，再没有就只剩 BV 号。
 */
export function glancedItems(events, dk) {
  // 2026-11-11：这里原来有个 `since`，只给醒来便条用。便条改成跨天的
  // 「没念过的队列」以后（见下面的 pendingGlances），按时间切一段就没人用了，
  // 删掉，免得两套口径各说各话。
  const watched = new Set(watchedItems(events, dk).map((x) => x.bvid))
  const index = new Map()
  const browse = []
  // 浏览行里的 title 可能是空串，而 look 行才有真标题；先按字段合并，
  // 不能让空串占住「先到先得」的位置把后到的标题盖掉（2026-12-17，审计 G19-07）。
  const enrich = (b, src) => {
    if (!src || typeof src !== 'object') return
    const prev = index.get(b) ?? {}
    const next = { ...prev }
    for (const k of ['title', 'up', 'duration', 'view']) {
      const cur = next[k]
      if ((cur === undefined || cur === null || cur === '') && src[k] !== undefined && src[k] !== null && src[k] !== '') {
        next[k] = src[k]
      }
    }
    index.set(b, next)
  }
  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    const got = parseBrowseLine(e.text, dk)
    if (!got) continue
    for (const it of got.arr) {
      const b = String(it?.bvid ?? '')
      if (!b) continue
      enrich(b, it)
      if (!browse.includes(b)) browse.push(b)
    }
  }

  const handed = new Set()
  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    const got = parseHandLine(e.text)
    if (got && got.dk === dk) handed.add(got.bvid)
  }

  const out = []
  const seen = new Set()
  const push = (bvid, extra) => {
    const b = String(bvid ?? '')
    if (!b || watched.has(b) || seen.has(b)) return
    seen.add(b)
    const it = index.get(b) ?? {}
    out.push({
      bvid: b,
      // 浏览行写了空标题 "" 时 ?? 不会回退，空串会把 look 行里的标题盖掉（2026-12-17，审计 G19-07）。
      title: String(it.title || extra?.title || '').slice(0, 120),
      up: String(it.up || extra?.up || '').slice(0, 60),
      duration: num(it.duration ?? extra?.duration),
      view: num(it.view ?? extra?.view),
      url: videoUrl(b),
      handed: handed.has(b),
      how: 'glance',
    })
  }

  const looks = []
  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    // 她自己点名点开的那条也算「翻到过」——便条要把它带上，不然只有标题、没有下文。
    const got = parseLookLine(e.text)
    if (got && got.dk === dk) {
      enrich(got.bvid, got.info)
      if (!looks.includes(got.bvid)) looks.push(got.bvid)
    }
  }
  for (const b of browse) push(b)
  for (const b of looks) push(b)
  return out
}

/**
 * 醒来便条用：**还没念过的**一堆，跨天攒着（2026-11-11）。
 *
 * 老做法是「上次醒来之后新翻到的」（`glancedItems` 加个 since），三个毛病：
 *   1. `since` 由 `lastWakeAt()` 给，而它只认当天那一行——跨了零点就等于没醒过，
 *      前一晚刷到的既不在这段里、也不在「今天」里，直接消失。
 *   2. 一次刷到 8 条，便条只念 3 条，剩下 5 条的时间戳早于**本次**醒来，
 *      下一次醒来的 since 正是这次，于是永远轮不到。
 *   3. 当天刷了、当天没再醒，第二天全作废。
 *
 * 所以这里不看「上次什么时候醒」，只看两件事：这条在不在最近 `days` 天里、
 * 便条有没有念过它（`digest:` 账）。念过的剔掉，没念过的一直排着，
 * 排到哪天念到为止——这就是一个队列，不是一段窗口。
 *
 * 顺序照事件流（先翻到的先念），同一条只留第一份展示信息。每一条带 `at`（第一次出现的
 * 时间戳），手动整理拿它按最近优先重排——队列本身不替调用方决定顺序（2026-12-05，issue #208）。
 */
export function pendingGlances(events = [], { now = Date.now(), days = DIGEST_REMEMBER_DAYS } = {}) {
  const span = Math.max(1, Number(days) || DIGEST_REMEMBER_DAYS) * DAY_MS
  const floor = now - span
  const inSpan = (e) => {
    const at = Date.parse(e?.ts ?? '') || 0
    return at >= floor && at <= now
  }

  // 看过画面的不再当「只是翻到过」——这一条不分窗口，看过的就是看过了。
  const watched = new Set()
  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    const got = parseWatchedLine(e.text)
    if (got) watched.add(got.bvid)
  }
  // 她点名 what=video 打开过、判断过的，也不该再当「还没摆过」。
  const judged = new Set()
  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    const got = parseJudgedLine(e.text)
    if (got) judged.add(got.bvid)
  }
  const said = digestMentioned(events, { now, days })
  // 手动整理清掉的那批（2026-12-05，issue #208）：写过 `browse-expired:` 就不再回队列。
  const expiredNow = expiredSet(events)

  const index = new Map()
  // 每条第一次出现的时间（2026-12-05，issue #208）：手动整理要按「最近优先」排，
  // 队列本身仍照事件流走，排序由调用方决定。
  const atOf = new Map()
  const order = []
  const add = (bvid, info, at) => {
    const b = String(bvid ?? '')
    if (!b) return
    if (!index.has(b)) {
      index.set(b, info ?? {}) // 先到先得：同一 BV 只留第一份展示信息
      atOf.set(b, at ?? 0)
    }
    if (!order.includes(b)) order.push(b)
  }
  const tsOf = (e) => Date.parse(e?.ts ?? '') || 0

  for (const e of events ?? []) {
    if (e?.type !== 'meta' || !inSpan(e)) continue
    const got = parseBrowseLine(e.text) // 不传 dk：认行内自带的日期，跨天也算
    if (!got) continue
    for (const it of got.arr) add(it?.bvid, it, tsOf(e))
  }
  for (const e of events ?? []) {
    if (e?.type !== 'meta' || !inSpan(e)) continue
    const got = parseLookLine(e.text)
    if (got) add(got.bvid, got.info, tsOf(e))
  }

  const handed = new Set()
  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    const got = parseHandLine(e.text)
    if (got) handed.add(got.bvid)
  }

  // 哪几条摆到过她面前（2026-11-23）：她自己用 bili_look 翻到的记 `looked:` / `look:`；
  // 安静刷只记 `browse:` / `browsed:`，那一趟她一个字没看见（见 browse.js 的 browsedBvids）。
  // 便条和「翻一翻」靠这个分开说「你之前翻到过的」和「后台刷到的」。不分窗口，哪天摆到过都算。
  // 0.9.5 的安静刷还记过 `looked:`（0.9.6 起才改成 `browsed:`），那几条会被算成摆到过——说法和原来一样。
  const mine = new Set()
  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    const t = String(e.text ?? '')
    if (t.startsWith('looked:')) {
      mine.add(t.slice(7).trim().split(/\s+/)[0])
      continue
    }
    const got = parseLookLine(t)
    if (got) mine.add(got.bvid)
  }

  const out = []
  for (const b of order) {
    if (watched.has(b) || judged.has(b) || said.has(b) || expiredNow.has(b)) continue
    const it = index.get(b) ?? {}
    out.push({
      bvid: b,
      at: atOf.get(b) ?? 0,
      title: String(it.title ?? '').slice(0, 120),
      up: String(it.up ?? '').slice(0, 60),
      duration: num(it.duration),
      view: num(it.view),
      url: videoUrl(b),
      handed: handed.has(b),
      mine: mine.has(b),
      how: 'glance',
    })
  }
  return out
}

/**
 * 队列外面还剩多少条（2026-11-11，用户 m00690）。
 *
 * `pendingGlances()` 只看最近 `days` 天。更早的那批刷到过、没念过的条目就这么
 * 掉出窗外了——无声无息。这里把它们数出来，让便条末尾能补一句
 * 「还有 N 条更早的，没摆出来」：不念标题（早就该翻篇了），但也不假装它们不存在。
 *
 * 只数**从来没念过、也没看过画面**的：念过的、看过的都不算「没摆出来」。
 * 已经在当前队列里的也不算（同一条会被新旧两次 `browse:` 各记一遍）。
 *
 * 2026-12-05（issue #208）：`look:` 也算进来了——她后来自己翻到过、又没判过的那些，
 * 掉出窗外同样是「没摆出来」。手动整理清掉的那批（`browse-expired:`）不再数。
 *
 * 返回一个数，不是列表——这一批用完就完了，除了一句人话之外没有别的去处。
 */
export function staleGlances(events = [], { now = Date.now(), days = DIGEST_REMEMBER_DAYS } = {}) {
  const span = Math.max(1, Number(days) || DIGEST_REMEMBER_DAYS) * DAY_MS
  const floor = now - span

  const watched = new Set()
  const judged = new Set()
  const said = new Set()
  const expiredNow = new Set()
  const fresh = new Set()
  const stale = new Set()

  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    // 念过没有：传进来的事件流有多长就认多长，别用窗口把自己骗过去。
    const dig = parseDigestLine(e.text)
    if (dig) { for (const b of dig.ids) said.add(b) }

    const exp = parseExpiredLine(e.text)
    if (exp) { for (const b of exp) expiredNow.add(b) }

    const wat = parseWatchedLine(e.text)
    if (wat) watched.add(wat.bvid)

    const jud = parseJudgedLine(e.text)
    if (jud) judged.add(jud.bvid)

    const at = Date.parse(e?.ts ?? '') || 0
    // 时间在未来的账先不算：时钟回拨、导入旧档都会造出这种行。算「今天看的」不对，
    // 算「还没摆过的旧账」也不对——点开又没有，永远吊在「还有 N 条」里。
    // 等真到了那天，它自己会进窗口。（2026-12-07，用户 m03620）
    if (at > now) continue
    const bag = at >= floor ? fresh : stale

    const got = parseBrowseLine(e.text) // 不传 dk：跨天都算
    if (got) {
      for (const it of got.arr) {
        const b = String(it?.bvid ?? '')
        if (b) bag.add(b)
      }
    }
    const lok = parseLookLine(e.text)
    if (lok) bag.add(lok.bvid)
  }

  let n = 0
  for (const b of stale) {
    if (fresh.has(b) || watched.has(b) || judged.has(b) || said.has(b) || expiredNow.has(b)) continue
    n += 1
  }
  return n
}

/**
 * 窗外那批「还没摆过」的 BV 号（2026-12-05，issue #208）。
 *
 * 便条与自动整理只看最近 `days` 天；手动整理是「把积压一次清掉」，所以它跑完
 * 要把窗外这批记一笔 `browse-expired:`，让它们彻底退出——不占额度、不进
 * `staleGlances` 的那句「还有 N 条」，也不至于永远吊在那儿。
 *
 * 事件流只追加：这里只是**返回名单**，写不写、写成哪一行，由调用方决定。
 *
 * @returns {string[]}
 */
export function expiredGlances(events = [], { now = Date.now(), days = DIGEST_REMEMBER_DAYS } = {}) {
  const span = Math.max(1, Number(days) || DIGEST_REMEMBER_DAYS) * DAY_MS
  const floor = now - span

  const watched = new Set()
  const judged = new Set()
  const expiredNow = new Set()
  const fresh = new Set()
  const stale = new Set()

  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    const exp = parseExpiredLine(e.text)
    if (exp) { for (const b of exp) expiredNow.add(b) }

    const wat = parseWatchedLine(e.text)
    if (wat) watched.add(wat.bvid)

    const jud = parseJudgedLine(e.text)
    if (jud) judged.add(jud.bvid)

    const at = Date.parse(e?.ts ?? '') || 0
    // 同上一处：未来的账不算「窗外积压」。（2026-12-07，用户 m03620）
    if (at > now) continue
    const bag = at >= floor ? fresh : stale

    const got = parseBrowseLine(e.text)
    if (got) {
      for (const it of got.arr) {
        const b = String(it?.bvid ?? '')
        if (b) bag.add(b)
      }
    }
    const lok = parseLookLine(e.text)
    if (lok) bag.add(lok.bvid)
  }
  // 念过的按「永远」算：一条念过的老视频不该因为滑出队列又被标成过期。
  const said = digestMentioned(events, { now, days: Infinity })

  const out = []
  for (const b of stale) {
    if (fresh.has(b) || watched.has(b) || judged.has(b) || said.has(b) || expiredNow.has(b)) continue
    out.push(b)
  }
  return out
}

/** 他今天递过来、她一眼都没看的（`hand:` 里不在上面两档的） */
export function handedUnseen(events, dk) {
  const seen = new Set([
    ...watchedItems(events, dk).map((x) => x.bvid),
    ...glancedItems(events, dk).map((x) => x.bvid),
  ])
  const out = []
  const have = new Set()
  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    const got = parseHandLine(e.text)
    if (!got || got.dk !== dk || seen.has(got.bvid) || have.has(got.bvid)) continue
    have.add(got.bvid)
    out.push({ bvid: got.bvid, url: videoUrl(got.bvid) })
  }
  return out
}

/**
 * 醒来便条「已经提过谁」（2026-11-08，用户 m00187 第 4 条）。
 *
 * 问题：连醒三次，三次都念同一条视频。安静刷每隔一阵就把同一个列表再记一遍
 * `browse:`，于是「新翻到的」永远包含那几条老标题——只按时间过滤拦不住。
 *
 * 做法：那一行真念出去的 BV 号记一笔 `digest:<日期> BV… BV…`，下一行跳过它们。
 * 不删不改任何账，只是「上次说过了，这次不说了」。窗口 7 天：一周后同一个视频
 * 再被刷到，还能重新提一次（不然她那个列表就永远只剩新冒出来的几条）。
 *
 * 2026-11-11：这个窗口现在是便条**唯一**的口径——`pendingGlances()` 只按它去重，
 * 不再按「上次醒来」切时间。窗口因此必须与「便条最多回看几天」对齐（两边都是 7 天），
 * 否则排队中的条目会突然掉出窗外、又从头念一遍。
 */
export const DIGEST_PREFIX = 'digest:'
export const DIGEST_REMEMBER_DAYS = 7

const DAY_MS = 86_400_000

/** `digest:2026-11-08 BV1xx411c7mD BV1yy…` → `{dk, ids}`；不是这一行返回 null。 */
export function parseDigestLine(text) {
  const t = String(text ?? '')
  if (!t.startsWith(DIGEST_PREFIX)) return null
  const rest = t.slice(DIGEST_PREFIX.length)
  const sp = rest.indexOf(' ')
  const dk = (sp < 0 ? rest : rest.slice(0, sp)).trim()
  if (!DAY_RE.test(dk)) return null
  const ids = (sp < 0 ? [] : rest.slice(sp + 1).trim().split(/\s+/)).filter((b) => /^BV[0-9A-Za-z]{10}$/.test(b))
  if (!ids.length) return null
  return { dk, ids }
}

/**
 * `browse-expired: BV1xx… BV1yy…` —— 手动整理清掉的、窗外那批（2026-12-05，issue #208）。
 *
 * 为什么要有这一行：`pendingGlances()` 的窗口一收，一个月前的 `look:` 就掉出窗外；
 * 可事件流里那条 `look:` 还在，窗口一放宽（或者哪天有人把 `pendingDays` 调大）它
 * 就会重新冒出来。记一笔「已经清过」，等于把决定留在账上，不用回头改配置。
 *
 * 不带日期：这是「以后都不提了」，不是一个按天翻新的口径。
 */
export const EXPIRED_PREFIX = 'browse-expired:'

/** → BV 号数组；不是这一行返回 null。 */
export function parseExpiredLine(text) {
  const t = String(text ?? '')
  if (!t.startsWith(EXPIRED_PREFIX)) return null
  const ids = t.slice(EXPIRED_PREFIX.length).trim().split(/\s+/).filter((b) => /^BV[0-9A-Za-z]{10}$/.test(b))
  return ids.length ? ids : null
}

/** 全流程通用的「已经清掉了」集合（不按窗口：清过就是清过）。 */
function expiredSet(events = []) {
  const out = new Set()
  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    const ids = parseExpiredLine(e.text)
    if (ids) for (const b of ids) out.add(b)
  }
  return out
}

/** 最近 `days` 天里，便条提过哪些 BV 号。 */
export function digestMentioned(events = [], { now = Date.now(), days = DIGEST_REMEMBER_DAYS } = {}) {  const out = new Set()
  const floor = now - Math.max(0, Number(days) || 0) * DAY_MS
  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    const got = parseDigestLine(e.text)
    if (!got) continue
    const at = Date.parse(e?.ts ?? '') || 0
    if (at < floor) continue
    for (const b of got.ids) out.add(b)
  }
  return out
}

/**
 * 一天的全部口径，一次取齐。上层（报告 / 状态窗 / 历史）都用这个，不再各拼一次。
 * @returns {{watched:object[], glanced:object[], handed:object[]}}
 */
export function seenOn(events, dk) {
  return {
    watched: watchedItems(events, dk),
    glanced: glancedItems(events, dk),
    handed: handedUnseen(events, dk),
  }
}
