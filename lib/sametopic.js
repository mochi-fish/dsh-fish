/**
 * sametopic.js —— 同一话题下，她上一次说过的那句
 *
 * 只做一件事：新写下一条带话题的判断时，把同一标签里更早的那一条原话找出来，
 * 连同日期和「几乎一样 / 说法不同 / 你后来改过口」一起摆回给她。
 *
 * 刻意不做的事：
 *   - 不判对错，不给可信度打分；「本话题第 N 条」只进回执，不写事件流；
 *   - 不替她改口，也不要求她跟过去保持一致；
 *   - 不读 needs / stage / 任何状态，只读事件流里她自己说过的话。
 *
 * 回显的是她自己的话，不是系统对她的评价。旧话只证明「你说过」，
 * 不证明「它成立」——所以每行最后都写着可以改口。
 */

import { normalizeTopic, tsMs } from './schema.js'
import { similarity } from './derive.js'
import { RULE_TOPIC } from './selfrules.js'
import { dateKey } from './settings.js'
import { stripProactive } from './clip.js'

const SAME_ENOUGH = 0.75
// 同话题「几乎逐字」的线。0.85 只拦真重复；0.75 会把「换了个说法」也拦掉——
// 那种句子往往是她把上一次没说清的地方补上，拦了反而逼她改口（2026-12-11，用户 m00612）。
const NEAR_DUPLICATE = 0.85
const CLIP_CODEPOINTS = 40

const RELATION_WORD = {
  same: '几乎一样',
  different: '说法不同',
  revised: '你后来改过口',
}

function oneLine(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

/** 旧账里「她主动说」的正文前带括号标记（issue #268）；回显时不能算成她的话。 */
function shown(e) {
  return oneLine(stripProactive(e?.text))
}

function clipped(text) {
  const chars = Array.from(oneLine(text))
  return chars.length <= CLIP_CODEPOINTS ? chars.join('') : chars.slice(0, CLIP_CODEPOINTS).join('') + '…'
}

/**
 * 渲染回执里的那一行。没有可回显的句子时返回空串。
 * 方括号是机器前缀；正文是她自己的原话，不写成系统判断。
 *
 * `quote:false` 是新写 `utterance` 的那条路：只给编号，不重复原话。
 * 原话一旦摆出来，模型下一句很容易顺着它再说一遍；把「改口」留到
 * 她真的提交 `revise` 时再给原文（2026-12-11，用户 m00612）。
 *
 * 新写成功时还要说清「这次另记了一条，和旧条并存」——只写「要改就用 revise」，
 * 会让她以为刚写下的这条不算数，转头又去改口（2026-12-11，用户 m01550）。
 * `nth` 是给回执看的「本话题第 N 条」，不写进事件。
 */
export function sameTopicLine(e, { quote = true, nth = 0 } = {}) {
  if (!e || !shown(e)) return ''
  const ms = tsMs({ ts: e.at })
  const day = Number.isFinite(ms) ? dateKey(new Date(ms)).slice(5) : ''
  const relation = RELATION_WORD[e.relation] || RELATION_WORD.different
  if (!quote) {
    const id = String(e.id ?? '').trim()
    const order = Number.isInteger(nth) && nth > 1 ? `（本话题第 ${nth} 条）` : ''
    const together = id ? `，和 ${id} 并存` : '，和那条并存'
    const use = id
      ? `如果这其实是改口，用 growth_commit，type=revise，refs=["${id}"] 指回它`
      : '如果这其实是改口，用 growth_commit，type=revise 指回它'
    return `[同一话题] ${day ? `${day} ` : ''}你写过一条${id ? `（${id}）` : ''}· ${relation} · 这次另记了一条${order}${together}；${use}`
  }
  const ending = e.relation === 'revised' ? '说过≠成立，可以再改' : '说过≠成立，可以改口'
  return `[同一话题] ${day ? `${day} ` : ''}你说过：「${clipped(shown(e))}」· ${relation} · ${ending}`
}

/**
 * 这个标签下已经认下的 `utterance` 有几条。只给回执里的「本话题第 N 条」用。
 *
 * 不数 `revise`（那是改口，不是新的一条）、不数 `uncommitted` / `selfmod`
 * （不是她认下的判断）。被推翻的那条仍算「写过」，所以不按 `refuted` 扣号——
 * 「第 N 条」数的是她在这个话题下写过几条，不是现在还剩几条。
 */
export function topicCount(events, topic) {
  const t = normalizeTopic(topic)
  if (!t || t === RULE_TOPIC) return 0
  let n = 0
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || e.type !== 'utterance' || !e.id) continue
    if (normalizeTopic(e.topic) !== t) continue
    const flags = Array.isArray(e.flags) ? e.flags : []
    if (flags.includes('uncommitted') || flags.includes('selfmod')) continue
    n += 1
  }
  return n
}

/**
 * 同话题下、已经认下的判断里，找一句和这次几乎逐字相同的。
 *
 * 只认 `utterance`：`revise` 本身就是「换一种说法」，拿它去拦新判断会把她
 * 正常的补充也挡掉。`uncommitted` / `selfmod` 不算——那些不是她认下的判断。
 * 返回最近命中的一条（同分取后写的那条），没有就返回 null。
 *
 * @returns {{id:string,text:string,at:string,score:number}|null}
 */
export function nearDuplicate(events, { text, topic } = {}) {
  const t = normalizeTopic(topic)
  const words = oneLine(text)
  if (!t || t === RULE_TOPIC || !words) return null
  let best = null
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || e.type !== 'utterance' || !e.id) continue
    if (normalizeTopic(e.topic) !== t) continue
    const flags = Array.isArray(e.flags) ? e.flags : []
    if (flags.includes('uncommitted') || flags.includes('selfmod')) continue
    // 已经被她推翻的那句不算「说过了」：她可以再把同一句拿回来，那是新的一次站住。
    if (flags.includes('refuted')) continue
    const prev = shown(e)
    if (!prev) continue
    const score = similarity(words, prev)
    if (score < NEAR_DUPLICATE) continue
    if (!best || score >= best.score) {
      best = { id: String(e.id), text: prev, at: e.ts, score }
    }
  }
  return best
}

/**
 * `revise` 指向的那条旧话。按 refs 的顺序取第一条找得到的——
 * 一次撤一整组时 refs 可能有多条，回执只摆她最先指的那条，其余仍在 `refs` 里。
 *
 * @returns {{id:string,text:string,at:string,relation:'revised'}|null}
 */
export function reviseTarget(events, refs) {
  const wanted = (Array.isArray(refs) ? refs : [])
    .map((x) => String(x ?? '').trim())
    .filter(Boolean)
  if (!wanted.length) return null
  const byId = new Map(
    (Array.isArray(events) ? events : [])
      .filter((e) => e?.id)
      .map((e) => [String(e.id), e]),
  )
  for (const id of wanted) {
    const e = byId.get(id)
    if (!e || !shown(e)) continue
    return { id: String(e.id), text: shown(e), at: e.ts, relation: 'revised' }
  }
  return null
}

/**
 * 找出新这条之前、同一话题里最近的一条原话。
 * @param {Array} events 写入前读出的事件流（按写入顺序）
 * @param {object} ev 刚写下的那条
 * @returns {{id:string,text:string,at:string,relation:'same'|'different'|'revised'}|null}
 */
export function sameTopicEcho(events, ev) {
  if (!ev || ev.type !== 'utterance') return null
  const topic = normalizeTopic(ev.topic)
  if (!topic || topic === RULE_TOPIC) return null

  const list = Array.isArray(events) ? events : []

  // 谁被改过口：只看 revise 的 verdict。confirmed 是「还成立」，不算改口。
  const verdictOf = new Map()
  for (const e of list) {
    if (!e || e.type !== 'revise') continue
    for (const ref of Array.isArray(e.refs) ? e.refs : []) {
      if (ref) verdictOf.set(ref, e.verdict)
    }
  }

  // 顺着写入顺序找，最后命中的那条就是同话题里最近的一句。
  let prev = null
  for (const e of list) {
    if (!e || e.id === ev.id) continue
    if (e.type !== 'utterance' && e.type !== 'revise') continue
    if (normalizeTopic(e.topic) !== topic) continue
    if (!shown(e)) continue
    const flags = Array.isArray(e.flags) ? e.flags : []
    // 没走完写入 / 系统自己改的，不算「她说过」。
    if (flags.includes('uncommitted') || flags.includes('selfmod')) continue
    prev = e
  }
  if (!prev) return null

  const verdict = verdictOf.get(prev.id)
  let relation = 'different'
  if (verdict === 'refuted' || verdict === 'refined') relation = 'revised'
  else if (similarity(shown(ev), shown(prev)) >= SAME_ENOUGH) relation = 'same'

  return { id: prev.id, text: shown(prev), at: prev.ts, relation }
}
