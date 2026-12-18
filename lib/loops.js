/**
 * loops.js —— 她手上还悬着的事，收成一张统一的清单（1.0.7，A）
 *
 * 原来这些「没结的事」散在五个地方，各自只在一个场景里用：
 *   - 好奇：她自己问出来、一直没答案的问题（lib/curiosity.js）
 *   - 卡住的求助：问过但没人答、答了没兑现（lib/proactive.js 的 looseEnds）
 *   - 便条：还开着、没划掉的那些（notes.json）
 *   - 约定：还没到或还没做的（appointments.json）
 *   - 疤：她拒绝过、后来退了半步、至今没想通（derive 的 scars）
 *
 * 这一版只做「收拢」：给后面的新材料比对（C）和提醒去重（D）一个统一的入口，
 * 不改任何现有输出。清单本身不给她看——她看到的还是原来那些段落。
 *
 * 边界：
 *   - 只读，不写盘；任何一路读失败都跳过，不抛（记录坏了不该连累整张清单）。
 *   - 不排序她的价值判断：按时间倒序，让「最近还悬着的」排前面。
 *   - 文本按码点截到 80 字；超过 20 条只留最近的 20 条。
 */

import { curiosityOf } from './curiosity.js'
import { clipLine } from './clip.js'
import { looseEnds } from './proactive.js'
import { readNotes } from './note.js'
import { readAppointments, openAppointments, momentOf } from './appoint.js'

export const LOOPS_MAX = 20
const LOOPS_TEXT_MAX = 80
/** 给「当轮回引」用的那份清单最长活多久。它只在内存里，轮次结账时刷新。 */
export const LOOPS_CACHE_TTL_MS = 10 * 60_000

function clipText(s, n = LOOPS_TEXT_MAX) {
  // 2026-12-18 审计 G33 O-07：统一走 clipLine（空白折叠 + 代理对安全，max 含结尾标记）
  return clipLine(s, n)
}

function msOf(v, fallback) {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const t = Date.parse(String(v ?? ''))
  return Number.isFinite(t) ? t : fallback
}

/**
 * 把还悬着的事收成一张表。
 *
 * @param {object} o
 * @param {string} [o.root] 数据根目录（不传就读默认 ~/.dsh-fish）
 * @param {Array} [o.events] 事件流
 * @param {object|null} [o.model] deriveSelf 的结果（疤从这来）
 * @param {number} [o.now]
 * @returns {Promise<Array<{kind: string, id: string, text: string, at: number}>>}
 */
export async function openLoops({ root, events = [], model = null, now = Date.now() } = {}) {
  const out = []

  // 模块契约是「任何一路读失败都跳过，不抛」；curiosityOf 依赖事件数据，也可能被
  // 调用方传进坏数据。单路 try/catch；时间取最后一次问的 lastAt，取不到记 0。
  try {
    for (const q of curiosityOf(events, now)) {
      out.push({ kind: 'curiosity', id: '', text: q.text, at: msOf(q?.lastAt, 0) })
    }
  } catch { /* 这一路坏了只少几条，不挡整张清单 */ }

  try {
    for (const l of looseEnds(events, { now })) {
      // looseEnds 现在带原始 ts；没有再退回 now（兼容外部/旧形状）。
      out.push({ kind: 'ask', id: String(l?.id ?? ''), text: l?.text, at: msOf(l?.at, now) })
    }
  } catch { /* 这一路坏了只少几条，不挡整张清单 */ }

  try {
    for (const n of await readNotes(root)) {
      if (n?.status !== 'open') continue
      out.push({ kind: 'note', id: String(n.id ?? ''), text: n.text, at: msOf(n.created, 0) })
    }
  } catch { /* 同上 */ }

  try {
    const list = await readAppointments(root)
    for (const a of openAppointments(list, { now })) {
      out.push({ kind: 'appoint', id: String(a?.id ?? ''), text: a?.what, at: msOf(a?.at ?? momentOf(a) ?? a?.due, 0) })
    }
  } catch { /* 同上 */ }

  try {
    for (const s of model?.scars ?? []) {
      if (!s || s.resolvedAt) continue
      out.push({ kind: 'scar', id: String(s.id ?? ''), text: s.quote, at: msOf(s.since, 0) })
    }
  } catch { /* 同上 */ }

  const seen = new Set()
  return out
    .map((x) => ({ ...x, text: clipText(x.text) }))
    .filter((x) => {
      if (!x.text) return false
      const k = `${x.kind}\u0000${x.text}`
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
    .sort((a, b) => b.at - a.at)
    .slice(0, LOOPS_MAX)
}

/**
 * 计时比对用的那份清单：疤不进去。
 * 被材料反复戳到旧伤，不一定是「灵光一闪」，更像反复揭疤——那一类要单独讨论，
 * 不跟着这一次的当轮回引一起放出去。
 */
export function forFlash(loops = []) {
  return (loops ?? []).filter((x) => x?.kind && x.kind !== 'scar')
}

const cache = { root: '', list: [], at: 0 }

/**
 * 轮次结账时刷新一份内存快照。`cueFor`/`flashFor` 是同步的（要在组装提示词时
 * 当场求值），不能 await 读记事本与约定文件；所以清单在结账时算好，下一轮直接用。
 */
export async function primeLoops({ root = '', events = [], model = null, now = Date.now() } = {}) {
  const list = await openLoops({ root, events, model, now })
  cache.root = String(root ?? '')
  cache.list = list
  cache.at = now
  return list
}

/** 同步取那份快照；换了屋子、或太旧，就当没有。 */
export function loopsCached(root = '', now = Date.now()) {
  if (String(root ?? '') !== cache.root) return []
  if (now - cache.at > LOOPS_CACHE_TTL_MS) return []
  return forFlash(cache.list)
}

/** 测试用：清掉快照。 */
export function resetLoopsCache() {
  cache.root = ''
  cache.list = []
  cache.at = 0
}
