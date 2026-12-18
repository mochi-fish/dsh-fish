/**
 * mood.js —— 心情的六个词与一行话
 *
 * 为什么只有六个词、没有强度分：2026-12-05（用户 m02670 / m02712）定的是
 * 「一步一步来」：先让她能把这一下说清楚，不把感受变成一道打分题。分值看起来
 * 精细，实际会让她去猜「0.6 算不算很怕」，也会把「怕」变成可优化的指标。
 *
 * 为什么主类之外还留一个次类：真实的一下常常是混的（怕 + 想要），但只留一个
 * 次类，避免一次写成一串标签。
 *
 * 边界：这里只做词表与一行话，不碰存储、不碰提示词、不参与成长。
 */

import { clipText } from './clip.js'

export const MOOD_PRIMARY = Object.freeze(['fear', 'want', 'anger', 'shame', 'relief', 'unsure'])

export const MOOD_LABELS = Object.freeze({
  fear: '怕',
  want: '想要',
  anger: '气',
  shame: '羞',
  relief: '松',
  unsure: '说不清',
})

/**
 * 把工具传进来的心情收成 {primary, secondary?, note?}。
 * 认不出主类就返回 null，让调用方拒收——不要把它当「没写」静默吞掉。
 * @param {unknown} raw
 * @returns {{primary:string, secondary?:string, note?:string} | null}
 */
export function normalizeMood(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const o = /** @type {Record<string, unknown>} */ (raw)
  const primary = String(o.primary ?? '').trim().toLowerCase()
  if (!MOOD_PRIMARY.includes(primary)) return null
  const secondary = String(o.secondary ?? '').trim().toLowerCase()
  if (secondary && secondary === primary) return null
  // 次类认不出就整条拒收（2026-12-07，审查报告 P1-2）：原来这里静默丢掉次类，
  // 她写了「怕（次类：说不清）」，回执说记下了，次类其实没进账——静默少记比报错更糟。
  if (secondary && !MOOD_PRIMARY.includes(secondary)) return null
  // 备注来自她自己的话：按字符边界截，别把 emoji 切半。
  const note = clipText(String(o.note ?? '').replace(/\s+/g, ' ').trim(), 80, '')
  return {
    primary,
    ...(secondary ? { secondary } : {}),
    ...(note ? { note } : {}),
  }
}

/**
 * 一行话。事件正文可以只有「怕」——不是每条都要解释。
 * @param {{primary:string, secondary?:string, note?:string}} mood
 * @returns {string}
 */
export function moodLine(mood) {
  const head = MOOD_LABELS[mood.primary] ?? mood.primary
  const note = String(mood.note ?? '').replace(/\s+/g, ' ').trim()
  return note ? `${head}：${note}` : head
}
