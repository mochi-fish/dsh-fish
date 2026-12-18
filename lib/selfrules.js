/**
 * selfrules.js —— 她自己定的规矩（2026-11-15，用户 m01412 批准）
 *
 * 和 rules.js 不是一回事：rules.js 是四条硬黑名单（我们给她的边界），
 * 这里是她自己说的「以后我要怎么做事」。
 *
 * 真源是事件流里 `topic === RULE_TOPIC` 的那些话（utterance / revise），
 * 这里只做筛选、折叠和渲染。**不另开一个可写的规矩文件**：
 *   1. 那会是第二份账——改文件绕过 revise，留痕就断了；
 *   2. 她手上只有 growth_commit，文件反而会让「谁都能写」；
 *   3. 文件要进提示词还得再写一层读，等于多一道没有必要的桥。
 * RULES.md 只是给人看的只读镜像（selfdoc.js 里同步）。
 *
 * 上限 6 条不是抠字数，是逼取舍：「什么算长期规矩」得她自己回答一次。
 */

export const RULE_TOPIC = '规矩'
export const RULES_SHOWN = 6

// 时间字段可能是数字毫秒或 ISO 字符串（旧数据/导入/夹具）；统一先转成毫秒，读不出返回 0。
function toMs(ts) {
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : 0
  const t = Date.parse(String(ts ?? ''))
  return Number.isFinite(t) ? t : 0
}

function sinceOf(b) {
  return toMs(b?.since)
}

/** 规矩立下的日子，只写月日；没有 since 就不硬造，按她该看的时区落日期。 */
function mmddOf(b, timeZone = '') {
  const ms = toMs(b?.since)
  if (!ms) return ''
  const d = new Date(ms)
  const zone = String(timeZone ?? '').trim()
  // 不 import persona 的 zonedParts：persona 反过来 import 本模块，会成环。
  if (zone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: '2-digit', day: '2-digit' }).formatToParts(d)
      const get = (type) => parts.find((p) => p.type === type)?.value ?? ''
      return `${get('month')}-${get('day')}`
    } catch { /* 时区坏了退回本地 */ }
  }
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${mm}-${dd}`
}

/** 当前还没被撤掉/改掉的规矩，按立下的先后（旧 → 新）。 */
export function rulesOf(beliefs = []) {
  return (Array.isArray(beliefs) ? beliefs : [])
    .filter((b) => String(b?.topic ?? '').trim() === RULE_TOPIC)
    .filter((b) => !b?.status || b.status === 'active')
    .filter((b) => String(b?.text ?? '').trim())
    .sort((a, b) => sinceOf(a) - sinceOf(b))
}

/**
 * 身份文档里的那一段。放最末（persona 的 `## 这次` 之前），
 * 因为它是整份文档里变得最少的一节——挂尾巴只让这一小段的前缀缓存失效。
 */
export function renderRulesSection(rules = [], timeZone = '') {
  const list = Array.isArray(rules) ? rules : []
  if (!list.length) return ''
  const shown = list.slice(-RULES_SHOWN)
  const older = list.length - shown.length
  const lines = ['## 你自己定的规矩']
  for (const r of shown) {
    const day = mmddOf(r, timeZone)
    lines.push(`- ${String(r.text ?? '').trim()}${day ? `（${day} 立的）` : ''}`)
  }
  if (older > 0) {
    lines.push(`- 还有 ${older} 条更早的规矩，这回没全摆出来；记不清就用 her_recall 翻「${RULE_TOPIC}」。`)
  }
  lines.push('这些是你自己定的，现在还作数。和眼前的事对得上就按它来；对不上，宁可按眼前的事，别硬套。想改就改，改了照新的来。')
  return lines.join('\n')
}
