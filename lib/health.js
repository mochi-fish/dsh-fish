/**
 * health.js —— 记忆体检（0.7.6，2026-10-30 用户 m00342）
 *
 * 只读：拿账本按现在的规则算一遍，**不写事件、不改配置、不落任何盘**。
 * 给她本人看的界面里没有这些数——体检是给你（主人）偶尔想知道
 * 「她现在记得清楚吗」用的，不是她的自我指标（那会撞「不读自身数值」）。
 *
 * 报四件事：
 *   1. 两句话对不上（认知矛盾）——复用 deriveSelf 的 tensions，不另算一套口径；
 *   2. 冷掉的判断——没固化、又很久没被提起的那些，大概率正在被忘；
 *   3. 快固化的——再被提起一次 / 被检验一次就固定下来了；
 *   4. 总量——多少条记录、跨多少天、都是些什么类型。
 */

import { deriveSelf } from './derive.js'
import { parseGuardLine } from './guardlog.js'
import { isDigestEvent } from './schema.js'
import { BELIEF_SHOWN, worldBeliefsOf } from './persona.js'
import { BECOMING_TOPIC } from './becoming.js'
import { RULE_TOPIC } from './selfrules.js'

const DAY_MS = 86_400_000

/** 超过这么多天没被提起、又没固化的判断，算「冷掉」。 */
export const STALE_DAYS = 21
/** 矛盾最多列几条。 */
export const HEALTH_TOP = 3
/** 冷掉 / 快固化各最多列几条。 */
export const HEALTH_LIST = 5
/** 类型构成最多列几行。 */
export const HEALTH_TYPES = 8

function tsOf(ev) {
  const t = Date.parse(String(ev?.ts ?? ''))
  return Number.isFinite(t) ? t : 0
}

/** 一周的窗口（S-A 的三个数都按这个窗口算，和睡前卡的「这一周」同尺度）。 */
const WEEK_MS = 7 * DAY_MS
/** 「一天内翻面」里那个「一天」。 */
const FLIP_WINDOW_MS = DAY_MS

/**
 * 拦住过几次（0.9.9 S-A）。只数 `meta` 里 `guard:rewrite` / `guard:secret` 的条数，
 * 被拦的原文**不在事件流里**，所以这里也不可能把它读出来。
 */
function guardCounts(list, from) {
  const out = { rewrite: 0, secret: 0 }
  for (const ev of list) {
    if (String(ev?.type ?? '') !== 'meta') continue
    const kind = parseGuardLine(ev?.text) // 与写入口同一处口径（lib/guardlog.js）
    if (!kind) continue
    const at = tsOf(ev)
    // 没有/读不懂时间戳的事件没法判断是不是"最近一周"，宁可不计入，
    // 也别让 1970 年的 0 把旧事件算进本周。
    if (!at || at < from) continue
    out[kind] += 1
  }
  return out
}

/** 改口几次，以及是「修正」还是「推翻」（S-A）。 */
function reviseStats(list, from) {
  const out = { week: 0, refined: 0, refuted: 0 }
  for (const ev of list) {
    if (String(ev?.type ?? '') !== 'revise') continue
    const at = tsOf(ev)
    if (!at || at < from) continue
    out.week += 1
    if (ev?.verdict === 'refuted') out.refuted += 1
    else if (ev?.verdict === 'refined') out.refined += 1
  }
  return out
}

/**
 * 一天内翻面（S-A）：同一条旧判断在 24 小时内被改了两次、且两次方向相反。
 * 这是「认知突变」里唯一能用纯计数抓到的一类——不判断对错，只数次数。
 */
function flipCount(list, from) {
  const byTarget = new Map()
  for (const ev of list) {
    if (String(ev?.type ?? '') !== 'revise') continue
    const at = tsOf(ev)
    if (!at || at < from) continue
    const target = Array.isArray(ev?.refs) ? String(ev.refs[0] ?? '') : ''
    if (!target) continue
    const verdict = ev?.verdict === 'refuted' ? 'refuted' : ev?.verdict === 'refined' ? 'refined' : ''
    if (!verdict) continue
    if (!byTarget.has(target)) byTarget.set(target, [])
    byTarget.get(target).push({ at, verdict })
  }
  let flips = 0
  for (const rows of byTarget.values()) {
    rows.sort((a, b) => a.at - b.at)
    for (let i = 1; i < rows.length; i++) {
      if (rows[i].at - rows[i - 1].at <= FLIP_WINDOW_MS && rows[i].verdict !== rows[i - 1].verdict) flips += 1
    }
  }
  return flips
}

/**
 * 八股比例（0.9.9 g7）：最近一周，她说的**短句**里有多少是那几句固定措辞。
 *
 * 为什么限定短句（≤40 字）：长句里的「确实」「有道理」是正常用词，
 * 混进来会把分析性的话也算成八股，数字就没有意义了。八股的特征是
 * 「一整句只说了一句放哪都对的话」，所以只数短句。
 * 两个通道分开数：聊天里的 utterance、评论区真正发出去的 comment。
 */
export const STOCK_MAX_CHARS = 40
export const STOCK_RE = /这条我认|我记下了|我记住了|本鱼最喜欢|最喜欢这句|这句话我记住|行，?这人我认|我认了|收到，?我认|确实|有道理|说得对/

function stockStats(list, from) {
  const out = { chat: { hit: 0, total: 0 }, comment: { hit: 0, total: 0 } }
  for (const ev of list) {
    const type = String(ev?.type ?? '')
    const bucket = type === 'utterance' ? out.chat : type === 'comment' ? out.comment : null
    if (!bucket) continue
    const at = tsOf(ev)
    if (!at || at < from) continue
    const text = String(ev?.text ?? '').trim()
    if (!text) continue
    bucket.total += 1
    if (text.length <= STOCK_MAX_CHARS && STOCK_RE.test(text)) bucket.hit += 1
  }
  return out
}

/**
 * 说话有没有落到具体东西上（0.9.9 收尾，用户 m03900）。
 *
 * 这三个数不是为了打分，是为了回答一个很具体的问题：她说的那句话，
 * 换一条视频还成立吗？句子里出现书名号、引号里的原话、或 BV 号，
 * 就当我们能找到「她指的是哪一条、哪一句」；只出现「我看了」「有道理」
 * 这类，就找不到。
 *
 * 只数聊天里的 utterance，不数评论（评论另有八股比例在数）。
 */
export const ANCHOR_RE = /《[^》]{2,}|「[^」]{4,}|BV[0-9A-Za-z]{10}/
/** 以「我看了…」开头：先说自己干了什么，而不是先说看到了什么、怎么想。 */
export const OPENER_RE = /^(我看了|我刚看|刚看了|我刷到|我刚刷|我划到|今天看了|今天刷到)/

function speechStats(list, from) {
  const out = { total: 0, anchored: 0, openers: 0, quoteCards: 0 }
  for (const ev of list) {
    const at = tsOf(ev)
    if (!at || at < from) continue
    const type = String(ev?.type ?? '')
    if (type === 'utterance') {
      const text = String(ev?.text ?? '').trim()
      if (!text) continue
      out.total += 1
      if (ANCHOR_RE.test(text)) out.anchored += 1
      if (OPENER_RE.test(text)) out.openers += 1
    } else if (type === 'meta' && String(ev?.text ?? '').trim() === 'fired:quote_one') {
      out.quoteCards += 1
    }
  }
  return out
}

/** 同一句话被说过几次时，事件流里会有几条判断——报告里只列一条，免得读起来像复读。 */
function dedupeByText(rows) {
  const seen = new Set()
  const out = []
  for (const r of rows) {
    const key = String(r.text ?? '').trim()
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(r)
  }
  return out
}

/**
 * 认识人这几个数（1.0.9）。只数事件流里已经有的东西，不推断、不评价。
 *
 * 这个版本第一次往事件里写「这句话是谁说的」（`who`），也第一次写群聊里的
 * `voice`。这几个数只回答一个问题：那条链路今天有没有真在跑。
 *
 * - ownerJudged：写在你名下的判断有几条（S0 起，屋子里她说的话都带 `who.id = 'owner'`）
 * - met：除你之外，事件里出现过、带稳定 id 的人有几个（昵称会改，所以认 id）
 * - judged：其中她真写过判断的有几个（`utterance` / `revise` 带 `who`）
 * - herWords：群房与外客那两路，她的话留了几条（S2-a）
 * - othersWords：群聊里别人的话留了几条（S2-b）
 * - drifts / unsettled：说法变过几处、一直没定几处
 *
 * 一个数都没有时，`people` 不进返回值——界面上不排一排零当装饰。
 */
function peopleStats(list, model) {
  const met = new Set()
  const judged = new Set()
  let ownerJudged = 0
  let herWords = 0
  let othersWords = 0
  for (const ev of list) {
    const type = String(ev?.type ?? '')
    // 1.1.0 审计（2026-11-24）：桥只给名字时 who.id 是空的，人靠名字建（people.js 的 name: 键）。
    // 从前这里只看 id，于是 her_people 里认得的人，体检里一个都不算——两个数对不上。
    const id = String(ev?.who?.id ?? '') || (String(ev?.who?.name ?? '').trim() ? `name:${String(ev.who.name).trim()}` : '')
    if (type === 'utterance' && ev?.scene === 'group') herWords += 1
    // 1.1.4（外部报告 B7）：折叠出来的要点带着 voice，但它不是「别人说的那一句」，
    // 算进来会让「群里留下的话：别人说的 N 条」凭空变大。
    if (type === 'voice' && ev?.scene === 'group' && !isDigestEvent(ev)) othersWords += 1
    if (!id) continue
    const isJudge = type === 'utterance' || type === 'revise'
    if (id === 'owner') {
      if (isJudge) ownerJudged += 1
      continue
    }
    met.add(id)
    if (isJudge) judged.add(id)
  }
  // 2026-11-24 审计：她关于{T}的判断多数**不带 `who`**——按 S0.5 的教法靠 `topic`
  // 写称呼挂到人身上，上面那句 `if (!id) continue` 就把它跳过了，于是身份段里明明
  // 摆着「你对{T}有过一句准话」，体检却说 0 条。这里以 `peopleOf` 挂好的结果为准
  // （它和身份段同一个派生），事件数只作兜底。
  const ownerRow = Array.isArray(model?.people) ? model.people.find((p) => p.id === 'owner') : null
  const ownerTotal = Number(ownerRow?.judged)
  if (Number.isFinite(ownerTotal)) ownerJudged = Math.max(ownerJudged, ownerTotal)
  return {
    met: met.size,
    judged: judged.size,
    ownerJudged,
    herWords,
    othersWords,
    drifts: Array.isArray(model?.drifts) ? model.drifts.length : 0,
    unsettled: Array.isArray(model?.unsettled) ? model.unsettled.length : 0,
  }
}

/** 一个数都没有时整段不摆。 */
function peopleEmpty(p) {
  if (!p) return true
  return !(p.met + p.judged + p.ownerJudged + p.herWords + p.othersWords + p.drifts + p.unsettled)
}

/**
 * @param {Array} events 事件流（只读）
 * @param {{now?:number, growthDays?:number, staleDays?:number}} opts
 */
export function examine(events = [], { now = Date.now(), growthDays = 30, staleDays = STALE_DAYS } = {}) {
  const list = Array.isArray(events) ? events.filter(Boolean) : []

  // 类型构成：meta 是系统便签（seen/react/rotate…），不是她记下的东西，不参与展示。
  const counts = new Map()
  let first = Infinity
  for (const ev of list) {
    const at = tsOf(ev)
    if (at > 0 && at < first) first = at
    const type = String(ev?.type ?? '')
    if (!type || type === 'meta') continue
    counts.set(type, (counts.get(type) || 0) + 1)
  }
  const byType = [...counts.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type))
    .slice(0, HEALTH_TYPES)

  // 事件流持续追加，逐条求极值以避开函数实参数量上限。
  if (!Number.isFinite(first)) first = now
  const days = Math.max(0, Math.ceil((now - first) / DAY_MS))

  const weekFrom = now - WEEK_MS

  if (!list.length) {
    return {
      ok: true, empty: true, events: 0, days: 0, beliefs: 0, solid: 0,
      byType, tensions: [], stale: [], nearSolid: [], staleDays,
      tensionsTotal: 0,
      // S-A（0.9.9）：还没记录那些数的字段照给 0，别让界面按 undefined 渲染。
      guards: { rewrite: 0, secret: 0 }, revises: { week: 0, refined: 0, refuted: 0 }, flips: 0,
      stock: { chat: { hit: 0, total: 0 }, comment: { hit: 0, total: 0 } },
      speech: { total: 0, anchored: 0, openers: 0, quoteCards: 0 },
    }
  }

  const model = deriveSelf(list, { growthDays })
  const ranked = Array.isArray(model?.ranked) ? model.ranked : []

  // 1.1.0 收尾（用户 m04951）：判断被分给「人」之后，「你自己说过的话」那一段只剩关于世界的。
  // 那一段最多摆几条由 persona 定（BELIEF_SHOWN），这里只把两边的实际条数摆出来，
  // 让人一眼看出「人判断有没有把世界判断挤没」——这是唯一一处改完没实测过的副作用。
  // 2026-12-21：world 已按 worldBeliefsOf 排掉 topic 写人名的判断；person 若还只数
  // who.id，这类判断两边都会漏。减掉两组专门段落（规矩、想成为）后，剩余就是写到人身上的。
  const worldList = worldBeliefsOf(model)
  const worldBeliefs = worldList.length
  const specialBeliefs = ranked.filter((b) => {
    const topic = String(b?.topic ?? '').trim()
    return topic === BECOMING_TOPIC || topic === RULE_TOPIC
  }).length
  const personBeliefs = Math.max(0, ranked.length - worldBeliefs - specialBeliefs)
  const beliefView = { person: personBeliefs, world: worldBeliefs, shown: Math.min(worldBeliefs, BELIEF_SHOWN), max: BELIEF_SHOWN }

  // 同一对判断可能被正反各报一次（detectTensions 两个方向都会看）——按无序对去重，别让一对占两行。
  const seenPairs = new Set()
  const tensions = (Array.isArray(model?.tensions) ? model.tensions : [])
    .map((t) => ({
      a: String(t?.a?.text ?? ''),
      b: String(t?.b?.text ?? ''),
      sim: Number(t?.sim ?? 0),
    }))
    .filter((t) => {
      if (!t.a || !t.b) return false
      const key = [t.a, t.b].sort().join('\u0000')
      if (seenPairs.has(key)) return false
      seenPairs.add(key)
      return true
    })
    .slice(0, HEALTH_TOP)

  // 快固化：差一次提起（mentions 2）或差一次检验（verified 1）。
  // 掉档的那些不算"快固化"——它们不是差一口气，是已经长成过又淡了（上面那段报）。
  const nearSolid = dedupeByText(ranked
    .filter((b) => !b.solid && !b.eligible && (Number(b.mentions) >= 2 || Number(b.verified) >= 1))
    .sort((a, b) => (Number(a.mentions) + Number(a.verified)) - (Number(b.mentions) + Number(b.verified)))
    .map((b) => ({
      text: String(b.text ?? ''),
      mentions: Number(b.mentions ?? 0),
      verified: Number(b.verified ?? 0),
    })))
    .slice(0, HEALTH_LIST)
  const nearSolidText = new Set(nearSolid.map((x) => x.text))

  // 冷掉：没固化 + 形成得够久，按**最后一次被提起/检验**算（issue #67）。
  // 原来用 since（第一次说这句话的时间），昨天刚被提起的判断会同时出现在
  // 「快被忘掉」和「快固定下来」里，自相矛盾。derive 已经算好 lastTouchedAt。
  // 已在 nearSolid 里的也排除——它差一口气，不是快被忘掉。
  const stale = dedupeByText(ranked
    .filter((b) => !b.solid && !nearSolidText.has(String(b.text ?? '')))
    .map((b) => {
      const touched = Number(b.lastTouchedAt)
      const t = Number.isFinite(touched) && touched > 0 ? touched : Date.parse(String(b.since ?? ''))
      return {
        text: String(b.text ?? ''),
        since: b.since ?? null,
        days: Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / DAY_MS)) : null,
        // eligible 是 derive 新给的字段：够格固化过。老 fixture 没有就是 false。
        faded: Boolean(b.eligible),
      }
    })
    .filter((b) => b.days !== null && b.days >= staleDays)
    .sort((a, b) => b.days - a.days))
    .slice(0, HEALTH_LIST)

  const people = peopleStats(list, model)
  // 2026-12-01（用户 m01484）：归属看着别扭的条（只读）。derive 已经算好，这里只摆出来。
  const attribution = Array.isArray(model?.attribution) ? model.attribution : []

  return {
    ok: true,
    // 连一条判断都还没形成时，别说「一切正常」——说还太早。
    empty: ranked.length === 0,
    events: list.length,
    days,
    beliefs: ranked.length,
    // issue #67：界面印的是总数，不是列表截断后的 8 条。
    solid: Number(model?.solidTotal ?? (Array.isArray(model?.solid) ? model.solid.length : 0)),
    tensionsTotal: Number(model?.tensionsTotal ?? tensions.length),
    faded: Array.isArray(model?.faded) ? model.faded.length : 0,
    byType,
    tensions,
    stale,
    nearSolid,
    staleDays,
    solidStaleDays: Number(model?.facts?.solidStaleDays ?? 0),
    // S-A（0.9.9）：三个「本周」的数。只报数、不下结论，也不进她的 context。
    guards: guardCounts(list, weekFrom),
    revises: reviseStats(list, weekFrom),
    flips: flipCount(list, weekFrom),
    // g7（0.9.9）：两个通道的八股比例。只报数，不给建议、不打分。
    stock: stockStats(list, weekFrom),
    // 0.9.9 收尾（用户 m03900）：说话有没有落到具体东西上。同样只报数。
    speech: speechStats(list, weekFrom),
    // 1.0.9：认识人那几个数。一个都没有时整段不出现在返回值里。
    // 1.1.0 收尾：一条判断都没有时不给这几个数，界面不摆零。
    ...(ranked.length ? { beliefView } : {}),
    ...(peopleEmpty(people) ? {} : { people }),
    // 2026-12-01（用户 m01484）：有才给，没就整段不出现。
    ...(attribution.length ? { attribution } : {}),
  }
}
