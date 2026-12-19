/**
 * clip.js —— 截断文本时不许把一个字符从中间切开（2026-11-10，外部真机）。
 *
 * 那台机器上一条 bili_look 的工具结果按 200 个 UTF-16 单元硬截，把一个 emoji
 * （U+1F923，高位 \ud83d + 低位 \ude23）从中间切开，留下半个高位代理项。这条消息
 * 进了会话上下文以后，之后每个请求都带着这个非法字符发给服务端，连续 400。
 *
 * 两件事，别混：
 *   clipText()  —— 切点退到字符边界，切完仍然是一个合法字符串；
 *   cleanText() —— 已经混进来的孤立代理项（旧数据、外部接口、宿主传来的半截文本）
 *                  换成 U+FFFD，不再往下游传。
 *
 * 只处理代理对（星形平面以上的字符），不做字素簇切分：合字、肤色修饰符被切开
 * 只是显示上难看，不会让请求变非法，不值得为此按住整段文本。
 */

/** 结尾是一个高位代理项 —— 说明下一个单元本该是低位，被切掉了。 */
const TRAILING_HIGH = /[\uD800-\uDBFF]$/

/** 没有配对的代理项：高位后面不是低位，或低位前面不是高位。 */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/** 有没有孤立代理项（测试与自检用，不改文本）。 */
export function hasLoneSurrogate(value) {
  const s = typeof value === 'string' ? value : value == null ? '' : String(value)
  // 这条正则带 /g，test 会记住 lastIndex（2026-12-07，审查报告 P1-12）：不重置的话
  // 第一次真、第二次起就假，同一段坏文本时真时假。
  LONE_SURROGATE.lastIndex = 0
  return LONE_SURROGATE.test(s)
}

/**
 * 把孤立的代理项换成 U+FFFD。成对的代理项原样保留。
 * @param {unknown} value
 * @returns {string}
 */
export function cleanText(value) {
  const s = typeof value === 'string' ? value : value == null ? '' : String(value)
  LONE_SURROGATE.lastIndex = 0
  return LONE_SURROGATE.test(s) ? s.replace(LONE_SURROGATE, '\uFFFD') : s
}

/**
 * 去掉正文开头的「（她主动说）」标注，返回她真正说的那句（2026-12-19，issue #268）。
 *
 * 这是系统加的工具旁注，不是她的话。以前靠她在各段里自己剥，漏一处就跟着正文
 * 进身份段、准话、交接页；老事件正文里仍带着它，新事件改成 proactive 字段、
 * 正文不再带。读出口统一走这里，幂等，剥干净后为空就返回空串。
 * @param {unknown} value
 * @returns {string}
 */
export function stripProactive(value) {
  const s = cleanText(value).trim()
  if (!s) return ''
  const out = s.replace(/^(?:（她主动说）\s*)+/, '').trim()
  return out
}

/**
 * 截到 max 个 UTF-16 单元，但不切开代理对。
 * @param {unknown} value 原文
 * @param {number} max 上限（含结尾的 tail）
 * @param {string} [tail] 截断标记，默认「…」；传 '' 就是纯截断
 * @returns {string}
 */
export function clipText(value, max, tail = '…') {
  const s = cleanText(value)
  const n = Number(max)
  // 契约是「结果不超过 max 个 UTF-16 单元」（2026-12-18 审计 G04-09）：
  // 上限 ≤0 时截成空串，而不是把整段原文原样吐回去；小数上限向下取整。
  if (!Number.isFinite(n)) return s
  const limit = Math.floor(n)
  if (limit <= 0) return ''
  if (s.length <= limit) return s
  const mark = String(tail ?? '')
  // 截断标记自己就超了上限时只留下标记的前缀（同样不切代理对）。
  if (mark.length >= limit) {
    let only = cleanText(mark).slice(0, limit)
    if (TRAILING_HIGH.test(only)) only = only.slice(0, -1)
    return only
  }
  const keep = limit - mark.length
  let cut = s.slice(0, keep)
  if (TRAILING_HIGH.test(cut)) cut = cut.slice(0, -1) // 退一格，别留下半个字符
  cut = cut.replace(/\s+$/, '')
  return cut + mark
}

/**
 * 单行展示用：先把连续空白折成一个空格并去首尾，再按 clipText 契约截断
 * （max 是含结尾标记的总长度；2026-12-18 审计 G33 O-07 收敛各模块本地 clip）。
 * @param {unknown} value
 * @param {number} max
 * @param {string} [tail]
 * @returns {string}
 */
export function clipLine(value, max, tail = '…') {
  const s = String(value == null ? '' : value).replace(/\s+/g, ' ').trim()
  return clipText(s, max, tail)
}
