/**
 * pin.js —— 「锚」的共用口径（1.2.1，2026-12-06，用户 m06720）
 *
 * 为什么单独一个文件：
 *   `pin` 不是新的记忆层，也不是新的工具入口；它只是给已有的判断加一个
 *   「我认下这条，并且以后要回来看」的标记。写入口仍然只有 `growth_commit`，
 *   读出口仍然只有 `her_soul mode:'anchor'`。
 *
 * 为什么上限放在数据层：
 *   锚的价值在取舍，不在数量。允许无限加，最后会变成第二套 beliefs；
 *   满了自动淘汰旧的，又等于替她做取舍。所以第 21 条直接拒绝，让她自己先撤一条。
 *
 * 回看提醒（2026-12-19，issue #267）：
 *   醒来那段里只摆一行「到了重看日」的锚，只提一次（meta `areview:<id>:<reviewAt>`），
 *   不改判断、不进身份段；要到某天做一件事归便条 / 约定，不归 reviewAt。
 */

import { clipText } from './clip.js'

/** 锚的硬上限。满了拒绝，不自动淘汰、不折叠、不隐藏。 */
export const ANCHOR_MAX = 20
/** 醒来那段里回看提醒那一行的 meta 前缀。 */
export const ANCHOR_REVIEW_PREFIX = 'areview:'
/** 那一行里抬出来的原话最多多少字（和 her_soul 的锚行同一个口径）。 */
export const ANCHOR_REVIEW_TEXT_MAX = 40

/**
 * 只接受 `YYYY-MM-DD`，而且必须是真实存在的日期。
 * 空值返回 ''（没写重看时间）；格式不对返回 null（调用方必须拒绝）。
 * @param {unknown} raw
 * @returns {string | null}
 */
export function normalizeReviewAt(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const ms = Date.parse(`${s}T00:00:00Z`)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toISOString().slice(0, 10) === s ? s : null
}

/**
 * 当前还站着的锚（按 id 去重）。被推翻/改写成旧说法的行不算——
 * 锚是「我现在还认」的东西，不是「我曾经认过」的收据。
 * @param {any} model
 * @returns {Array<any>}
 */
export function pinnedBeliefs(model = {}) {
  const all = Array.isArray(model?.beliefsHistory) && model.beliefsHistory.length
    ? model.beliefsHistory
    : (Array.isArray(model?.beliefs) ? model.beliefs : [])
  const seen = new Set()
  const out = []
  for (const b of all) {
    const id = String(b?.id ?? '')
    if (!id || seen.has(id)) continue
    seen.add(id)
    if (b?.pin !== true) continue
    if (b?.status && b.status !== 'active') continue
    out.push(b)
  }
  return out
}

/** 当前锚数。 */
export function countAnchors(model = {}) {
  return pinnedBeliefs(model).length
}

/**
 * 一条锚的「依据」短号。锚必须有具体事件可指，所以这里只取 refs 里
 * 看起来像事件 id 的前两条；没有就返回空串（老数据/坏数据不编）。
 * @param {any} item
 */
export function anchorRefsOf(item = {}) {
  const refs = Array.isArray(item.refs) ? item.refs : Array.isArray(item.members) ? item.members : []
  return refs.filter((x) => /^ev_[0-9A-Z]{26}$/.test(String(x))).slice(0, 2)
}

function reviewKey(id, reviewAt) {
  return `${id}:${reviewAt}`
}

/** 已经提过的「锚 id + 重看日」。换了重看日算新的，会按新日子再提一次。 */
function remindedReviewKeys(events = []) {
  const out = new Set()
  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    const text = String(e?.text ?? '')
    if (!text.startsWith(ANCHOR_REVIEW_PREFIX)) continue
    const m = text.slice(ANCHOR_REVIEW_PREFIX.length).match(/^(.+):(\d{4}-\d{2}-\d{2})(?:\s|$)/)
    if (m) out.add(reviewKey(m[1], m[2]))
  }
  return out
}

/**
 * 挑一条今天该回看的锚：还站着的锚，写了 reviewAt 且 <= 今天，还没为这个重看日提过。
 *
 * 纯函数，不落盘、不改判断。一次只挑一条（重看日早的在前，同一天按 id），
 * 免得醒来那段变成清单；「提过」由调用方在真递进去以后记 meta。
 *
 * @param {any} model deriveSelf 的结果
 * @param {{events?: any[], today?: string}} [opts] today 是本地日历日 YYYY-MM-DD
 * @returns {{id: string, text: string, reviewAt: string} | null}
 */
export function pickAnchorReview(model = {}, { events = [], today = '' } = {}) {
  const todayKey = String(today ?? '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(todayKey)) return null
  const seen = remindedReviewKeys(events)
  const due = []
  for (const b of pinnedBeliefs(model)) {
    const id = String(b?.id ?? '')
    const at = String(b?.reviewAt ?? '').trim()
    if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(at)) continue
    if (at > todayKey) continue
    if (seen.has(reviewKey(id, at))) continue
    const text = String(b?.text ?? '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    due.push({ id, text, reviewAt: at })
  }
  due.sort((a, b) => (a.reviewAt < b.reviewAt ? -1 : a.reviewAt > b.reviewAt ? 1 : a.id.localeCompare(b.id)))
  return due[0] ?? null
}

/** 醒来那段里的那一行：只摆原话和日期，不评价、不催。 */
export function anchorReviewLine(anchor) {
  if (!anchor?.text) return ''
  return `你认下的锚「${clipText(anchor.text, ANCHOR_REVIEW_TEXT_MAX)}」到了重看的日子（${anchor.reviewAt}）。要看依据，用 her_soul，mode 给 anchor。`
}

/** 这一行真递进去以后记的 meta 文本。 */
export function anchorReviewMark(anchor) {
  return `${ANCHOR_REVIEW_PREFIX}${reviewKey(String(anchor.id ?? ''), String(anchor.reviewAt ?? ''))}`
}
