/**
 * foreignline.js —— 每条会话最近一句「别人说进来的原话」
 *
 * 为什么要有这个文件（2026-12-03，用户 m04597）：
 *   群友的话经桥投进她的会话后，模型有可能把那段原话当成**她的判断**交给
 *   `growth_commit`。那不是「缺来源」（basis 是给她自己标来路的），是冒充：
 *   事件流里会留下一条看起来是她说的、实际是别人说的 utterance，从此进判断、
 *   进立场、进人物档案，删不掉（events.jsonl 只追加）。
 *
 * 所以入口要能认出「这句话是别人说的」。这里只记**最小必要**的信息：
 *   每条会话最后一条外人说进来的原文 + 时间。不做语义判断，只在写入时做
 *   「她交上来的句子是不是它的一部分」这种字面比对——宁可漏拦，也不错杀
 *   她自己的话。
 *
 * 生命周期：进程内存，1 小时过期，最多 200 条会话。重启清空（重启后那条
 * 群消息也不在上下文里了，拦不拦都没有意义）。
 */

const TTL_MS = 60 * 60_000
const MAX_SESSIONS = 200

const lines = new Map()

/** 和 say.js 共用的外客抬头／前缀，别在两处各写一份再慢慢分叉。 */
export const GUEST_HEADER = '## 有个不是{T}的人跟你说话'
export function foreignPrefix(speaker, isGroup) {
  return `${speaker || (isGroup ? '群里有人' : '外面的人')}${isGroup ? '在群里说' : '说'}：`
}

/**
 * 记下一条外人说进来的原话（群聊、群友私聊、外客）。
 * 同一条会话后到的覆盖先到的：只关心「刚才那句」，不囤历史。
 *
 * @param {string} sessionId
 * @param {string} text
 * @param {number} [now]
 */
export function rememberForeignLine(sessionId, text, now = Date.now()) {
  const sid = String(sessionId ?? '').trim()
  const body = String(text ?? '').trim()
  if (!sid || !body) return
  // 先删再插：Map 的插入顺序用来做 LRU，重说一句要挪到队尾。
  lines.delete(sid)
  lines.set(sid, { text: body, at: now })
  while (lines.size > MAX_SESSIONS) {
    const oldest = lines.keys().next().value
    lines.delete(oldest)
  }
}

/**
 * 这条会话最近一句别人的原话；没有、或已经过期就返回空串。
 *
 * @param {string} sessionId
 * @param {number} [now]
 * @returns {string}
 */
export function foreignLineOf(sessionId, now = Date.now()) {
  const sid = String(sessionId ?? '').trim()
  if (!sid) return ''
  const hit = lines.get(sid)
  if (!hit) return ''
  if (!Number.isFinite(hit.at) || now - hit.at > TTL_MS) {
    lines.delete(sid)
    return ''
  }
  return hit.text
}

/**
 * 她交上来的这句话，是不是别人的原话（或它的片段）。
 *
 * 三条判据，都是字面的，不猜语义：
 *   1. 整句是那条外来原话的连续片段（去掉空白后 ≥ 8 字）；
 *   2. 她把这句原话连同注入的说话人前缀一起抄了下来（「某某在群里说：…」）；
 *   3. 抄了外客那段的开头（「有个不是他的人跟你说话」）。
 *
 * 阈值取 8 字：短句（「好的」「晚安」）撞上不算，别把她自己的话错杀。
 *
 * @param {string} text
 * @param {string} foreign
 * @returns {boolean}
 */
export function borrowedFrom(text, foreign) {
  const said = String(text ?? '').replace(/\s+/g, '')
  if (!said) return false
  // 第三种：把「外客进来了」那句话本身当成了自己的判断。
  if (/有个不是[^\s，。！？；：]{1,16}的人跟你说话/.test(said)) return true
  // 第二种：连同说话人前缀一起抄。
  if (/(?:^|[\n。！？；])[^\s，。！？；：]{1,24}(?:在群里说|说)[：:]/.test(String(text ?? ''))) return true
  const other = String(foreign ?? '').replace(/\s+/g, '')
  if (!other) return false
  // 第一种：整句（或足够长的连续片段）来自那段原话。
  // 比的时候两边都折成小写（2026-12-03，三刀复查）：她把人家的英文原话抄下来时
  // 大小写常常会变，「I broke the cup」和「i broke the cup」是同一句。
  return (said.length >= 8 && other.toLowerCase().includes(said.toLowerCase()))
    || (other.length >= 8 && said.toLowerCase().includes(other.toLowerCase()))
}

/** 只给测试用：清空记录。 */
export function resetForeignLines() {
  lines.clear()
}
