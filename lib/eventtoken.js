// @ts-check
/**
 * eventtoken.js —— 事件数组快照的内容键令牌（2026-12-18 审计 G33 O-02）
 *
 * 为什么单独一个文件：`store.readEvents` 产出不可变快照，`deriveSelf` 每次命中
 * memo 都要重算整份事件的内容键（JSON.stringify + FNV-1a）。把「这是不是 store
 * 产出的快照」和「算过的内容键是什么」放在这里，store 只负责打标记，derive 只负责
 * 取令牌，两边不必互相 import。
 *
 * 约定：只有 store.readEvents 产出的数组才 markEventSnapshot；调用方自己造的、
 * 或会原地改的数组不登记——没有令牌就走原来的 contentKey 重算，避免读到旧内容。
 * WeakMap/WeakSet 键是数组本身，数组被回收时令牌一起没，不需要清理。
 */

/** @type {WeakSet<any[]>} */
const SNAPSHOTS = new WeakSet()
/** @type {WeakMap<any[], any>} */
const TOKENS = new WeakMap()

/**
 * 标记一个数组是只读事件快照（只由 store 调用）。
 * @param {any[]} events
 * @returns {any[]}
 */
export function markEventSnapshot(events) {
  if (Array.isArray(events)) SNAPSHOTS.add(events)
  return events
}

/**
 * @param {any} events
 * @returns {boolean}
 */
export function isEventSnapshot(events) {
  return Array.isArray(events) && SNAPSHOTS.has(events)
}

/**
 * @param {any[]} events
 * @returns {any} 没有算过返回 null
 */
export function getEventToken(events) {
  return TOKENS.get(events) ?? null
}

/**
 * @param {any[]} events
 * @param {any} token
 * @returns {any}
 */
export function setEventToken(events, token) {
  TOKENS.set(events, token)
  return token
}
