/**
 * becoming.js —— 「你想成为什么样」（1.1.6）
 *
 * 用户 m06547 的原话：
 *   「补一句向前的——『你对自己的说法』之外，让她偶尔说一句『想成为什么样』。
 *     给她处境，不给她例子，一年或一个阶段问一次就够。这是唯一真正空白的一格。」
 *
 * 为什么要这一格：
 *   `## 你对自己的说法` 里只有**回望**——她解释自己刚才为什么那么想。
 *   一整个身份文档里，没有一句是往前的：她想成为谁、想长成什么样。
 *   缺这一句，她只能从过去反推自己，长不出方向。
 *
 * 为什么用 topic 而不是新的事件类型：
 *   `规矩` 已经开了同一个先例（`lib/selfrules.js` 的 `RULE_TOPIC`）——她写判断时
 *   自己填 topic，宿主认这一个值。加类型要动 schema / capture / derive / persona
 *   四处，还要改工具说明（那边总账卡着 2500 字）；而这里需要的只是「从她已经写下
 *   的话里挑出这一句」。她照常 `growth_commit` 交一条 `utterance`，topic 写「想成为」。
 *
 * 界线（和立场、规矩一致）：
 *   - 只认她自己写的（utterance / revise），宿主从不替她写一个愿望；
 *   - 不显示确定度、不显示改过几次，只摆最近那一句 + 日期；
 *   - 旧的那句不删：改口走 `revise`，原文仍在事件流里，`her_recall` 翻得到。
 *
 * 注意：这个名字故意不叫 wish —— `lib/wish.js` 是「够不着的那件事」（2026-11-07），
 * 两者是两回事：一个是她想要的某样东西，一个是她想长成的样子。
 */

/** 她自己填的这个 topic，表示「这是我想成为的样子」。 */
export const BECOMING_TOPIC = '想成为'

/** 时间字段可能是数字毫秒或 ISO 字符串（旧数据/导入/夹具）；统一先转成毫秒，读不出返回 0。 */
function toMs(ts) {
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : 0
  const t = Date.parse(String(ts ?? ''))
  return Number.isFinite(t) ? t : 0
}

/** 那一段按 MM-DD 摆；取不到时间就只摆原话。 */
function monthDay(at) {
  const t = toMs(at)
  if (t <= 0) return ''
  const d = new Date(t)
  if (!Number.isFinite(d.getTime())) return ''
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/**
 * 从判断里挑出「想成为」那一条（最近一条还在算数的）。
 * @param {Array} beliefs
 * @returns {{ at: number, text: string, id: string }|null}
 */
export function becomingOf(beliefs = []) {
  const list = Array.isArray(beliefs) ? beliefs : []
  let best = null
  for (const b of list) {
    if (String(b?.topic ?? '').trim() !== BECOMING_TOPIC) continue
    if (b?.status && b.status !== 'active') continue
    const text = String(b?.text ?? '').replace(/\s+/g, ' ').trim()
    if (!text) continue
    const at = toMs(b?.since)
    if (!best || at >= best.at) best = { at, text, id: String(b?.id ?? '') }
  }
  return best
}

/**
 * 身份文档里的那一段。没有就返回空串（整段不出现，不留一个空标题）。
 *
 * 措辞上只给两件事：她原话 + 哪一天说的。不加「你要努力」这类话——
 * 那不是处境，是替她立目标。
 */
export function renderBecomingSection(becoming) {
  if (!becoming?.text) return ''
  const day = monthDay(becoming.at)
  return ['## 你想成为什么样', `- 「${becoming.text}」${day ? `（${day}）` : ''}`].join('\n')
}
