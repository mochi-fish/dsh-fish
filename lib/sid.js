// @ts-check
/**
 * sid.js —— 会话 id 归一/比较的唯一入口（2026-12-18 审计 G33 O-06）
 *
 * 宿主给的会话 id 有的带 `session-` 前缀、有的不带（实时与导入、老台账两种形态）。
 * 以前各个模块各写一份 `.replace(/^session-/, '')`，有的 trim 有的不 trim，
 * 反复出过同一间房被拆成两间、群房闸门漏拦之类的问题。
 *
 * 语义按审计建议分开，不把 trim 偷偷塞进 bareSessionId：
 *   - bareSessionId：只去 `session-` 前缀（保持既有 32+ 处的行为）；
 *   - trimmedSessionId：先 trim 再去前缀（给需要容忍空白的入口）；
 *   - sameSessionId：默认不 trim；需要容忍空白时显式 { trim: true }。
 * 大小写不折叠：会话 id 由宿主生成，大小写是身份的一部分。
 */

/**
 * 只去掉开头的 `session-` 前缀。
 * @param {unknown} id
 * @returns {string}
 */
export function bareSessionId(id) {
  return String(id ?? '').replace(/^session-/, '')
}

/**
 * 先 trim，再去掉开头的 `session-` 前缀。
 * @param {unknown} id
 * @returns {string}
 */
export function trimmedSessionId(id) {
  return bareSessionId(String(id ?? '').trim())
}

/**
 * 两个会话 id 是不是同一间房。
 * @param {unknown} a
 * @param {unknown} b
 * @param {{ trim?: boolean }} [opts]
 * @returns {boolean}
 */
export function sameSessionId(a, b, { trim = false } = {}) {
  const f = trim ? trimmedSessionId : bareSessionId
  return f(a) === f(b)
}
