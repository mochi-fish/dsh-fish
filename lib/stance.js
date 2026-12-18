/**
 * stance.js —— 立场清单（2026-10-25，用户设计「纵向·立场」）
 *
 * 用户的设计原话：
 *   四道门走完后**不再加门**，长一张「立场清单」：喜欢什么、绝不做哪几件事。
 *   每条必须有代价背书（疤，或同一件事被反复复现）。
 *   效果判据：清单变厚 + 同类情境里她不再翻脸。
 *
 * 为什么不是第五阶段：
 *   加门会变成「第五关」，跨过去之后又要问第六关。立场不是关卡，是**走完四道门
 *   之后一点一点变厚的东西**——她不会因为等够天数就站定，只会因为某类事她真的
 *   经历过、被顶回来过、还站住了。
 *
 * 这条纪律不能破（B §3.6 / 四条禁令）：
 *   立场写在**身份文档的叙述里**，不写次数、不写权重、不写「好感度」。
 *   下面的 mentions / verified / scars 只在内部用来判断「够不够格」，不进她的提示词。
 */

import { similarity, deriveSelf } from './derive.js'
import { dateKey, loadConfig } from './settings.js'
import { rootDir, readEvents } from './store.js'
import { fillOwner, ownerWordOf } from './pronoun.js'
import { clipText } from './clip.js'
// 判断的来源（1.1.4，issue #183）：只在 her_stance 的明细里跟一句，不进身份文档。
import { basisText } from './basis.js'
import { defineTool } from './tool.js'
import { guardRead } from './tenant.js'
import { toJsonSchema } from './toolschema.js'
import { audienceVerdict, isHeardAllowed, isSharedSession, withheldHeardNotice, withoutRejectedHeard } from './shared.js'

/** 同一件事上至少两条同向判断，才算一条「立场」（一句话不是立场，是随口一说）。 */
export const STANCE_MIN_GROUP = 2
/** 或者：这一组被反复提起到这个次数。 */
export const STANCE_MIN_MENTIONS = 3
/** 或者：被检验（test / answer / revise 指向）到这个次数。 */
export const STANCE_MIN_VERIFIED = 2
/** 清单上限（内部保留多少条）。注意：这只是「算出来之后留下来几条」，
 *  原始的判断一条都没删——立场是从 events.jsonl 现算的，数据本来就在本地。 */
export const STANCE_MAX = 12
/** 写进身份文档的条数上限。原先 4 条，用户认为太少（立场越多人格越稳），
 *  提到 8 条；真正的天花板是身份文档的字数预算（`memory.docBudget`），
 *  摆不下时会由 assemble() 按预算收，不会把别的段落挤到没人管。 */
export const STANCE_PROMPT_MAX = 8
/** 判不出先后的两条，摆满这么多天还没定，就降成一行「一直没定」（2026-11-22，用户定 14 天）。 */
export const CONFLICT_QUIET_DAYS = 14
/** 归组的相似度阈值（与「反复提起」同一套字面判据，宁可少归）。 */
export const STANCE_SIM = 0.45

/** 拒绝类归组更紧（2026-11-18，用户 m01161）：0.45 会把「不想说这个」并进「不想说话」，
 *  并完那条读起来像一个性格，其实只是那一次；0.6 仍留「熬夜 / 熬夜看剧」这种同一件事。 */
export const REFUSE_SIM = 0.6
/** 跨边同话题的比较阈值（原 0.6）。0.5 是为了让「我绝不吃辣」和「我喜欢吃辣」这种说法
 *  差得比较远的，也能被判成同一件事、走「后来者胜」，而不是两条并排站在文档里。 */
export const CONFLICT_SIM = 0.5
/** 立场行里引用的原话最多这么长；剪断时尾随「…」，让她看得出那是节选。 */
export const STANCE_QUOTE_MAX = 60

// ---- 拒绝升格成立场（2026-11-09，0.9.7 U2）----
// 用户担心的正是"拒绝无限叠加"：说过一次不叫，不该变成"你绝不叫任何人老大"。
// 所以口径比判断那一路更紧：要么她**两次**都没松口、且其中一次他真的有过反应
// （坚持/难过/离开），要么**三次**都没松口、且跨了不止一天（同一场里连着说不算，
// 那只是他在追问）。单次一律不进。
/** 同一件事上至少拒绝过几次。 */
export const REFUSE_MIN_GROUP = 2
/** 或者：同一件事上她三次都没松口。 */
export const REFUSE_MIN_TIMES = 3
/** 三次那一路还要求跨天——同一天里说三次，多半是他一直在问。 */
export const REFUSE_MIN_DAYS = 2

/**
 * 「拒绝的那件事」归一成一句可比的短话（2026-11-20，issue #158）。
 *
 * 她拒绝时说的是一整句话（`refuse.js` 的 parseRefusal 取到 object 就是后 80 个字），
 * 前后两次把话说得长一点、多解释半句，整句的 bigram 相似度就掉到 REFUSE_SIM 以下，
 * 同一件事也并不到一组——于是拒绝这条立场路在「每次说法都不一样」的人身上等于不存在。
 *
 * 这里只留头一句（第一个标点之前），剥掉标点、引号和开头的指示词，取前 16 个字：
 * 「看你推给我的那些视频，一看就到半夜」和「看你推给我的那些视频看到凌晨三点」整句
 * 只有 0.51，头一句却能认成同一件。门槛（至少 6 个字）挡住「算了」「不想去」——
 * 那种句子并起来会读成另一件事，不是同一件事的第二次。
 */
export function objectKeyOf(object = '') {
  const first = String(object ?? '').split(/[，。！？；、,.!?;:：]/)[0]
  return first
    .replace(/[\s"'「」『』（）()]/g, '')
    .replace(/^(这个|那个|这件|那件|这样|那样|这|那|它|他|我)/, '')
    .slice(0, 16)
}

/**
 * 绝不做：第一人称 + 拒绝/不做 + 具体动作（与 refuse.js 的 REFUSE_RE 同源口径）。
 *
 * 2026-11-20（用户 m01338）：她最看重的一种拒绝是「我认它的意思，但不替自己签」——
 * 「不替自己签」「不代自己答应」「不拿这个当承诺」「不许诺」。这一族原先一个都不命中，
 * 于是进 beliefs 却永远进不了立场清单。窄补在拒绝词表里，只加「拒绝替自己/替别人许诺」，
 * 不泛化到所有「不」字；前面带他/她/它的第三人称叙述仍不认（那不是她的立场）。
 */
const NEVER_RE = /我?(?:绝不|永远不会|不会再|不会去|不会做|不想再|不愿意再|不做|不答应|不配合|拒绝|(?<![他她它])(?:不替|不代)(?:自己|他|她|你)?(?:签|答应|承诺|保证)|(?<![他她它])不拿这个当承诺|(?<![他她它])不许诺)/
/** 喜欢：明说偏好，而不是「这样也行」。 */
const LIKE_RE = /我?(?:喜欢|爱看|爱听|宁愿|更愿意|偏爱|更想)/

/** 一条判断属于哪一类立场；两类都不是就返回 null（大多数话都只是话，不是立场）。 */
export function classifyStance(text) {
  const s = String(text ?? '').trim()
  if (!s) return null
  if (NEVER_RE.test(s)) return 'never'
  // 「不喜欢」是拒绝，不是喜欢——字面上 LIKE_RE 会命中「喜欢」，先挡掉。
  if (/不(?:喜欢|爱|想|愿意)/.test(s)) return 'never'
  if (LIKE_RE.test(s)) return 'like'
  return null
}

/**
 * 四道门是不是都走完了。
 *
 * 用 `stageGate.passed`（真门槛）而不是 `stage === 4`——天数到了门没过的时候
 * `stage` 会被夹住，但 `passed` 才是「她真的走到了」。
 */
export function gatesDone(model = {}) {
  const passed = model?.stageGate?.passed
  if (Array.isArray(passed)) return passed.length >= 3
  // 老模型 / 单测桩没给 stageGate：退回 stage，别把已经走到的人挡在外面。
  return Number(model?.stage) >= 4 && model?.stageForced !== true
}

function costOf(group, scars, lineages = null) {
  const arr = Array.isArray(group) ? group : []
  let mentions = 0
  if (arr.length && arr.every((b) => Array.isArray(b?.mentionHitIds))) {
    const ids = new Set()
    for (const b of arr) {
      for (const id of b.mentionHitIds) {
        if (id) ids.add(String(id))
      }
    }
    mentions = ids.size
  } else {
    for (const b of arr) mentions += Number(b.mentions ?? 0)
  }
  let verified = 0
  if (Array.isArray(lineages)) {
    for (const { member, shadows } of lineages) {
      verified += Math.max(Number(member?.verified ?? 0), ...shadows.map((s) => Number(s?.verified ?? 0)))
    }
  } else {
    for (const b of arr) verified += Number(b.verified ?? 0)
  }
  // 2026-11-23（外部报告：revise 让立场静默消失，修 A）：疤原先只跟 group[0] 比。
  // 她把这句改短、group[0] 换成新说法之后，同一道疤就认不出来了——可疤是
  // 「这件事上我栽过一次」，不是「这一句话被顶回来过」。跟组里任何一句对得上都算。
  const hit = scars.filter((s) => arr.some((b) => similarity(s.quote ?? '', b.text ?? '') >= STANCE_SIM))
  return { mentions, verified, scars: hit.length }
}

/** 一条判断「是哪天」的本地日键；时间解析不出来的返回空串。 */
function dayOfBelief(b) {
  const t = Date.parse(String(b?.since ?? ''))
  return Number.isFinite(t) ? dateKey(new Date(t)) : ''
}

/**
 * 同一件事的第二条判据：她自己打的 `topic`（2026-11-20，issue #158）。
 *
 * 她看一条视频写一段 100–200 字的复盘，两条之间字面相似度上不去 0.45，于是每条
 * mentions=1、永远凑不成组，`her_stance` 一直是空的。可那几十条判断大多是她对**同一类
 * 事**的看法，只是每次说法都不同——字面判据看不见这件事，她自己打的标签看得见。
 *
 * 条件：topic 非空、两条相同、至少两个字，且**跨天**。同一天里连说两句同一件事，多半是
 * 同一条判断的上下半句，不是两次站定；跨天才是「同一件事她又提了一次」。
 * topic 是 `capture` 写进事件的字段，`cue.js` 也拿它当「{T}提到这个词」的引子。
 */
function sameTopicMatter(a, b) {
  const ta = String(a?.topic ?? '').trim()
  const tb = String(b?.topic ?? '').trim()
  if (!ta || ta !== tb || [...ta].length < 2) return false
  const ka = dayOfBelief(a)
  const kb = dayOfBelief(b)
  return Boolean(ka && kb && ka !== kb)
}

/**
 * 把「拒绝」聚合成立场（0.9.7 U2）。
 *
 * 与判断那一路的区别：判断是她说的一句话，拒绝是**她没做的一件事**，
 * 所以这里不按句子归组，按 `object`（她拒绝的那件事）归组；写进文档时也不
 * 复述她的原话，只写「你说过「不叫」，这件事你没答应」——原话已经在「你拒绝过」里了。
 * 如果他先提的那句被她记了下来（refs 指到 heard），才在前面加「{T}那天说过…」。
 *
 * `mentions` 在内部记的是「同一件事她拒绝过几次」，**不渲染成次数**。
 */
function buildRefusalStances(model = {}) {
  const refusals = Array.isArray(model.refusals) ? model.refusals : []
  if (!refusals.length) return []
  const groups = []
  for (const r of refusals) {
    // 她本人改过口、把这条推翻了的，不能还写「一直没改口」（PR #153 的真修之一）。
    if (r?.revisedVerdict === 'refuted') continue
    const object = String(r?.object ?? '').trim()
    // 说不出"哪件事"的拒绝不进清单——「我不想」不是一件事，立不住。
    if (!object) continue
    // 2026-11-18（用户 m01161）：并组多一条硬条件——动作得是同一个。
    // 「不想看…」和「不想做…」字面上再近也不是同一类事；只按字面并，会把两件事
    // 压成一条读起来更绝对的立场。动作都没记下来（空串）的照旧可以并。
    const act = String(r?.act ?? '').trim()
    // 2026-11-20（issue #158）：第三条并组判据——整句之外，再比一次「头一句」。
    // 她第一次说「看你推给我的那些视频，一看就到半夜，眼睛疼」，第二次只说
    // 「看你推给我的那些视频看到凌晨三点」：整句 0.51 并不到一起，头一句 0.82 可以。
    const key = objectKeyOf(object)
    const hit = groups.find(
      (g) => g.act === act && (
        g.object === object
        || similarity(g.object, object) >= REFUSE_SIM
        || (key.length >= 6 && g.key.length >= 6 && similarity(key, g.key) >= REFUSE_SIM)
      ),
    )
    if (hit) hit.items.push(r)
    else groups.push({ object, act, key, items: [r] })
  }

  const out = []
  for (const g of groups) {
    const n = g.items.length
    const withReaction = g.items.filter((r) => r.reaction && r.reaction !== 'accept').length
    // 2026-11-18（用户 m01161）：删掉「他没收回」这层推断，他只做过三种事，分开记：
    //   insist —— 他又说了一次；
    //   hurt / leave —— 他因此不好受，或者走开了；
    //   accept —— 他接受了，那就不写任何关系句。
    // 「没收回」是他没做某个动作，事件流里没有这件事，推不出来。
    const pushed = g.items.some((r) => r.reaction === 'insist')
      ? 'insist'
      : g.items.some((r) => r.reaction === 'hurt' || r.reaction === 'leave')
        ? 'hurt'
        : null
    // 「跨天」按本地日历数（同 issue #19）：at 是带 Z 的 UTC 时刻，切前 10 位的话换日落在
    // 本地的早上（东八区是 8 点），同一个上午的追问会被数成两天。解析不出的不计入天数。
    // at 来自事件的 ts：ISO 串或毫秒数都可能。
    const days = new Set(
      g.items
        .map((r) => (typeof r?.at === 'number' ? r.at : Date.parse(String(r?.at ?? ''))))
        .filter((ms) => Number.isFinite(ms))
        .map((ms) => dateKey(new Date(ms))),
    ).size
    // 两次那一路：要跨天、还要他真有过反应——一天里连着拒两次不算，那多半是他一直在问。
    // 三次那一路保留（三次、跨天）：就算他一句话没回，也够算她在这件事上顶住过。
    const backed =
      (n >= REFUSE_MIN_GROUP && days >= REFUSE_MIN_DAYS && withReaction >= 1)
      || (n >= REFUSE_MIN_TIMES && days >= REFUSE_MIN_DAYS)
    if (!backed) continue
    const last = g.items[g.items.length - 1]
    // 「是他先提的吗」只认她自己记录下来的来源（derive.js 把 refs 里那条 heard 取了出来）。
    // 没记过就没记过——退到只写她自己的话，不替她补一个请求。
    const sourced = [...g.items].reverse().find((r) => r.fromOwner && String(r.fromOwner.text ?? '').trim())
    out.push({
      kind: 'refused',
      // text 是"那件事"，不是一句话；stanceLine 会把原话拼回去。
      text: g.object,
      act: String(last.act ?? ''),
      object: g.object,
      quote: String((sourced ?? last).quote ?? (sourced ?? last).what ?? '').trim(),
      since: last.at ?? null,
      members: g.items.map((r) => r.id),
      mentions: n,
      verified: 0,
      scars: 0,
      backed,
      fromOwner: sourced
        ? { id: sourced.fromOwner.id, text: String(sourced.fromOwner.text ?? '').trim().slice(0, 60) }
        : null,
      heHeld: Boolean(pushed),
      pushed,
      hadReaction: withReaction > 0,
    })
  }
  return out
}

/**
 * 把她的判断聚合成立场清单。
 *
 * 三条都要满足才留下：
 *   ① 四道门走完；
 *   ② 同一件事上至少两条同向判断，**或者**有代价背书（疤 / 反复提起 / 被检验过）；
 *   ③ 组里最新的那条还是 active（被推翻的不算站住）。
 */
export function buildStances(model = {}, { limit = STANCE_MAX } = {}) {
  if (!gatesDone(model)) return []
  const beliefs = Array.isArray(model.beliefs) ? model.beliefs : []
  const scars = Array.isArray(model.scars) ? model.scars : []
  const used = new Set()
  const groups = []

  // 只有还站着的判断能进立场：被推翻/被修正过的那条已经不算数了，
  // 拿它当立场，等于把已经作废的话又念一遍。
  const live = beliefs.filter((x) => !x.status || x.status === 'active')
  // 2026-11-23（外部报告：revise 让立场静默消失，修 B）：refined 的旧句不再只是
  // 「作废」——它在改写后那句的 refs 里留了链，作为**影子成员**回来。影子不占组员
  // 名额（一条判断换了个说法仍然是一条判断），但它的 mentions / verified / 疤继续算数。
  // refuted 不回来：那是真的不认了。
  // 2026-11-24（外部报告续）：`model.beliefs` 是 derive 挑出来的**在用**判断，
  // 被 revise 改成 refined 的旧句不在里面——影子要从那份全量里找。没有全量时
  // 退回旧行为（测试与外部调用可以直接传一份带 refined 的 beliefs）。
  const pool = Array.isArray(model.beliefsHistory) && model.beliefsHistory.length
    ? model.beliefsHistory
    : beliefs
  const byId = new Map()
  for (const b of pool) byId.set(String(b.id), b)
  const shadowsOf = (b, kind) => {
    const out = []
    const seen = new Set()
    const walk = (x) => {
      for (const r of Array.isArray(x?.refs) ? x.refs : []) {
        const o = byId.get(String(r))
        if (!o || seen.has(String(o.id)) || o.status !== 'refined') continue
        // 改口改到另一边（不喜欢 → 喜欢）不算同一句话的新说法，别继承背书。
        if (classifyStance(o.text) !== kind) continue
        seen.add(String(o.id))
        out.push(o)
        walk(o)
      }
    }
    walk(b)
    return out
  }
  for (const b of live) {
    if (used.has(b.id)) continue
    const kind = classifyStance(b.text)
    if (!kind) continue
    const group = [b]
    used.add(b.id)
    for (const o of live) {
      if (used.has(o.id)) continue
      if (classifyStance(o.text) !== kind) continue
      // 字面相似，或者她自己把两件事归到了同一个 topic（issue #158，见 sameTopicMatter）。
      if (similarity(o.text, b.text) >= STANCE_SIM || sameTopicMatter(b, o)) {
        group.push(o)
        used.add(o.id)
      }
    }
    const shadows = []
    const seenShadow = new Set()
    const lineages = []
    for (const m of group) {
      const mShadows = shadowsOf(m, kind)
      lineages.push({ member: m, shadows: mShadows })
      for (const s of mShadows) {
        if (seenShadow.has(String(s.id))) continue
        seenShadow.add(String(s.id))
        shadows.push(s)
      }
    }
    const cost = costOf([...group, ...shadows], scars, lineages)
    const backed = cost.scars > 0 || cost.mentions >= STANCE_MIN_MENTIONS || cost.verified >= STANCE_MIN_VERIFIED
    // 影子不算「同一件事上的第二条判断」——它只是这句话的前一个说法。
    if (group.length < STANCE_MIN_GROUP && !backed) continue
    // 代表句取组里**时间最新**的一条（她最近一次怎么说，就用那句）。
    // 不能取 group 的最后一条：group 是按 derive 的显著性顺序塞进来的（solid 先、
    // 同分新的先），最后一条往往是最旧、最不显著的那条，`since` 也会跟着退回旧日期。
    // 2026-11-22 修：真机上两条同向判断，代表句和「什么时候站住的」都取到了最旧那条。
    const latest = group.reduce((best, x) => {
      const tx = sinceOf(x)
      const tb = sinceOf(best)
      if (tx === null) return best
      if (tb === null || tx > tb) return x
      return best
    }, group[0])
    const all = [...group, ...shadows]
    const pinned = all.filter((x) => x?.pin === true)
    groups.push({
      kind,
      text: String(latest.text ?? '').trim(),
      // 立场摆出来时也带一句出处（2026-12-12，用户 m11329）：取代表句的场景；
      // 老数据没有这个字段，空串由 cue 按书房读。
      scene: String(latest.scene ?? ''),
      // members 把影子也列进来：her_stance 的明细是给她核对「这条是怎么长出来的」，
      // 旧说法也是来历的一部分。
      members: all.map((x) => x.id),
      // 锚（1.2.1，2026-12-06，用户 m06720）：立场没有独立写入口，组里有 pinned
      // 判断就算这条立场是锚；重看时间取组内 pinned 里最早的那个，不新增字段语义。
      pin: pinned.length > 0,
      reviewAt: pinned.map((x) => String(x.reviewAt ?? '').trim()).filter(Boolean).sort()[0] ?? '',
      // 代表句的来源（1.1.4，issue #183）。只给 her_stance 的明细看，
      // 不写进身份文档——预算、以及「不摆设置」那条线都靠这个边界。
      basis: Array.isArray(latest.basis) ? latest.basis.slice() : undefined,
      since: latest.since ?? null,
      ...cost,
      backed,
    })
  }

  return dedupeSameSide(resolveConflicts([...groups, ...buildRefusalStances(model)]))
    .sort((a, b) => (b.scars - a.scars) || ((b.mentions + b.verified) - (a.mentions + a.verified)))
    .slice(0, Number.isFinite(Number(limit)) ? Math.max(0, Math.round(Number(limit))) : STANCE_MAX)
}

/** `since` 是 ISO 串，取不到时间就返回 null（判不出先后）。 */
function sinceOf(s) {
  const t = Date.parse(s?.since ?? '')
  return Number.isFinite(t) ? t : null
}

/**
 * 立场之间会打架，两条真实路径：
 *   ① 跨类：同一件事上「我绝不做」和「我其实喜欢」各成一组，同时成立；
 *   ② 改口：早期「我绝不吃辣」，后来「我喜欢吃辣」。
 *
 * 规则：**后来的算数**——保留时间较新的一条，给它挂 `changedFrom`（旧话原样留着，
 * 只在内部，用于渲染那句「我改过口」）；`since` 缺失或完全相同（判不出先后）时
 * 两条都不进清单——替她选一条，等于替她编立场。
 */
function stanceObject(text) {
  // 比的是「说的是哪件事」，不是怎么说。把态度词与标点剥掉之后剩下的才是对象：
  // 「我绝不吃辣」和「我喜欢吃辣」→ 都是「吃辣」，这才算同一件事上的两种态度。
  return String(text ?? '')
    .replace(/我|绝不|永远不会|不再|不想|不愿意|不喜欢|不|喜欢|爱看|爱听|偏爱|更想|宁愿|更愿意/g, '')
    .replace(/[\s，。！？、,.!?；;：:'"「」（）()]/g, '')
}

function sameTopic(a, b) {
  const x = stanceObject(a)
  const y = stanceObject(b)
  if (!x || !y) return false
  if (x === y) return true
  return similarity(x, y) >= CONFLICT_SIM
}

/**
 * 一条立场朝哪边。打架看的是方向，不是 kind：
 * 「我绝不吃辣」（never）和「你说过『吃辣』，这件事你没答应」（refused，0.9.7 U2）是同一个方向，
 * 一条是她说的话，一条是她没做的事，谁也不是谁的「以前」。只有 like 朝另一边。
 * 按 kind 不同就算打架的话，她那句「我绝不…」会被模板句顶掉，或者被挂上一句
 * 她没改过的「我改过口」；比不出先后时两条还会一起从清单里消失。
 */
function sideOf(kind) {
  return kind === 'like' ? 'like' : 'no'
}

/**
 * 同一边、同一件事只留一条（2026-11-18，用户 m01161 第九条）。
 *
 * 只去掉「同一句话被记了两遍」：她把一句拒绝又说成了判断，于是清单里出现
 * 「我绝不迟到」和「你说过「我绝不迟到」，这件事你没答应」——那是同一条证据的两次书写。
 *
 * 只是同一件事、措辞不同的两条要**都留**：「我绝不吃辣」和「你说过「我不想吃辣」，
 * 这件事你没答应」，一条是她说的态度，一条是她没做的事，少了哪条都是少一段来历。
 * 拒绝类有疤（scars > 0）时照留——那是真栽过一次，不是重复表态。
 */
function stanceTopicText(s) {
  const text = String(s?.text ?? '').trim()
  const act = String(s?.act ?? '').trim()
  if (s?.kind === 'refused' && act && !text.startsWith(act)) return `${act}${text}`
  return text
}

function sameStanceTopic(a, b) {
  return sameTopic(a?.text, b?.text) || sameTopic(stanceTopicText(a), stanceTopicText(b))
}

function dedupeSameSide(list) {
  return list.filter((s) => {
    if (s.kind !== 'refused' || s.scars > 0) return true
    const mine = String(s.quote ?? s.text ?? '').trim()
    if (!mine) return true
    const keeper = list.find(
      (o) => o !== s
        && o.kind !== 'refused'
        && sideOf(o.kind) === sideOf(s.kind)
        && similarity(mine, String(o.text ?? '').trim()) >= 0.9,
    )
    if (!keeper) return true
    // 记录被吸收进判断立场的拒绝 id：若 keeper 最终排进前 STANCE_PROMPT_MAX，
    // 「你拒绝过」不再重复写同一句；若 keeper 排在第 9–12 条没进文档，拒绝仍留在「你拒绝过」里。
    keeper.absorbedRefusalIds = [...new Set([...(keeper.absorbedRefusalIds ?? []), ...(s.members ?? [])])]
    return false
  })
}

function resolveConflicts(groups) {
  const out = []
  for (const g of groups) {
    const clashes = out.filter(
      (o) => sideOf(o.kind) !== sideOf(g.kind) && sameStanceTopic(o, g),
    )
    if (!clashes.length) {
      out.push(g)
      continue
    }
    const b = sinceOf(g)
    const older = []
    const newer = []
    const tied = []
    for (const other of clashes) {
      const a = sinceOf(other)
      if (a === null || b === null || a === b) tied.push(other)
      else if (b > a) older.push(other)
      else newer.push(other)
    }
    if (newer.length) {
      for (const other of newer) other.changedFrom = g.text
      continue
    }
    if (older.length) {
      const drop = new Set(older)
      for (let i = out.length - 1; i >= 0; i--) {
        if (drop.has(out[i])) out.splice(i, 1)
      }
      g.changedFrom = older[older.length - 1].text
    }
    for (const other of tied) {
      // 判不出先后：不替她选，也不把两条一起删（2026-11-22，用户 m00360）。
      // 两条都留，互相记一个成员 id；渲染时合成一个单独的冲突块。
      // 两边都不挂 changedFrom——她没改过口，只是还没定。
      if (!other.conflictWith) other.conflictWith = String(g.members?.[0] ?? '')
      if (!g.conflictWith) g.conflictWith = String(other.members?.[0] ?? '')
    }
    out.push(g)
  }
  // 一方被「后来的算数」挤掉时，另一方可能还留着指向它的 conflictWith。
  // 只保留互相指认的那一对；指空或单向的都清掉，免得渲染时误压「改过口」。
  const byMember = new Map()
  for (const s of out) for (const id of s.members ?? []) byMember.set(String(id), s)
  for (const s of out) {
    if (!s.conflictWith) continue
    const other = byMember.get(String(s.conflictWith))
    const back = other ? String(other.conflictWith ?? '') : ''
    if (!other || !(s.members ?? []).some((id) => String(id) === back)) delete s.conflictWith
  }
  return out
}

/** 一条立场怎么落成她能读的一句话（不带任何次数、权重）。 */
/** 引号里的话不要带着结尾的句号：外面自己会收句。 */
function bare(text) {
  return String(text ?? '').trim().replace(/[。！？!?；;，,\s]+$/u, '')
}

export function stanceLine(s, pronoun) {
  if (s.kind === 'refused') {
    // 只写"那次"：一件事，不升格成"你绝不…"。她哪天改了主意，这条自己会走 revise 退场。
    //
    // 2026-11-18（加拿大反馈之后重写）：旧句式 `{T}让你X，你没答应` 把一个**猜测**写成了
    // 事实——它假定每次拒绝都是「他先要求、她没答应」。可她也会自己起念（刷到一条视频就
    // 不想去、学到一个东西就说不用）。所以这里看她自己记下的来源：refs 指到过他的那句
    // heard，才写「{T}那天说过『…』」；没记来源就只写她自己的话。
    const mine = clipText(bare((s.quote ?? '') || s.object || ''), STANCE_QUOTE_MAX)
    const his = s.fromOwner ? clipText(bare(s.fromOwner.text), STANCE_QUOTE_MAX) : ''
    // 2026-11-18（用户 m01161）：删掉「{T}没收回」这层推断——他没做那个动作，
    // 事件流里没有这件事，推不出来。只写事件里真有的三种：
    //   他坚持过；他因此不好受/走开；他接受了（接受就不写关系句）。
    const held = s.pushed === 'insist'
      ? '{T}又提过，你没改口。'
      : s.pushed === 'hurt'
        ? '那天之后你没改口。'
        : s.hadReaction
          ? '后来那件事过去了。'
          : '这件事你一直没改口。'
    const head = his ? `{T}那天说过「${his}」，` : ''
    return fillOwner(`- ${head}你说过「${mine}」，这件事你没答应。${held}`, pronoun)
  }
  const cost = s.scars > 0
    ? '（这件事我栽过一次，没忘）'
    : s.mentions >= STANCE_MIN_MENTIONS
      ? '（这句话我说过不止一次）'
      : ''
  const flip = s.changedFrom && !s.conflictWith ? '（这件事我改过口，以前不是这么说的）' : ''
  return `- ${s.text}${cost}${flip}`
}

/**
 * 清单里真正写进身份文档的那几条（前 STANCE_PROMPT_MAX 条）。
 * `persona.js` 给「你拒绝过」去重时用的也是这一份：清单内部留到 STANCE_MAX 条，
 * 排在后面没摆出来的拒绝不能算「已经升格」，不然两头都没有，这件事就从文档里消失了。
 */
export function shownStances(stances = []) {
  const pair = conflictPair(stances)
  const inPair = new Set(pair ?? [])
  const normal = stances.filter((s) => !inPair.has(s)).slice(0, STANCE_PROMPT_MAX)
  return pair ? [...normal, ...pair] : normal
}

/** 找到清单里唯一要单独摆出来的那组「判不出先后」的冲突。 */
function conflictPair(stances = []) {
  for (const s of stances) {
    if (!s.conflictWith) continue
    const other = stances.find((o) => o !== s && (
      String(o.conflictWith ?? '') === String(s.members?.[0] ?? '')
      || String(s.conflictWith) === String(o.members?.[0] ?? '')
    ))
    if (other) return [s, other]
  }
  return null
}

/** 身份文档里的那一段（空清单返回空串，不占预算）。 */
export function stanceSection(stances = [], { now = Date.now(), pronoun } = {}) {
  const pair = conflictPair(stances)
  const inPair = new Set(pair ?? [])
  const list = stances.filter((s) => !inPair.has(s)).slice(0, STANCE_PROMPT_MAX)
  const body = []

  const refused = list.filter((s) => s.kind === 'refused')
  const nevers = list.filter((s) => s.kind === 'never')
  const likes = list.filter((s) => s.kind === 'like')
  if (refused.length) body.push(...refused.map((s) => stanceLine(s, pronoun)))
  if (nevers.length) body.push(...nevers.map((s) => stanceLine(s, pronoun)))
  if (likes.length) body.push(...likes.map((s) => stanceLine(s, pronoun)))

  if (pair) {
    // 冲突块不占那 8 条的名额：它回答的是「哪件事我还没定」，不是「我站住过什么」。
    // 14 天还没定就降成一行——不逼她，也不让一件悬着的事永远占着两行。
    const [a, b] = pair
    const ts = Math.max(...pair.map((s) => sinceOf(s) ?? -Infinity))
    const quiet = Number.isFinite(ts) && now - ts > CONFLICT_QUIET_DAYS * 86400000
    if (quiet) {
      body.push(`- 有件事你一直没定：「${bare(a.text)}」／「${bare(b.text)}」`)
      body.push('原文还在，用 her_stance 翻得到。')
    } else {
      body.push('这两句对不上：')
      body.push(`- 「${bare(a.text)}」`)
      body.push(`- 「${bare(b.text)}」`)
      body.push('这两句不能同时算数，你还没定。想收掉一边：growth_commit，type=revise，verdict=refuted，refs 填 her_stance 里那一条下面所有的编号。')
    }
  }

  if (!body.length) return ''
  const lines = [
    '## 我站哪边',
    '这些不是设定，是这些事上我确实站住过。同类的事再来，我按这个来，不重新演一遍。',
    ...body,
  ]
  const shown = list.length + (pair ? pair.length : 0)
  const rest = stances.length - shown
  if (rest > 0) lines.push(`还有 ${rest} 条没摆出来，用 her_stance 翻得到。`)
  return lines.join('\n')
}

/** 观测台用的一句话摘要。 */
export function stanceSummary(stances = []) {
  // 键名带 stance 前缀：这份结果会被 spread 进 /memory 的 sections，
  // 不能跟已有的 count/nevers 这种通用名字撞上。
  return {
    stanceCount: stances.length,
    stanceRefused: stances.filter((s) => s.kind === 'refused').length,
    stanceNevers: stances.filter((s) => s.kind === 'never').length,
    stanceLikes: stances.filter((s) => s.kind === 'like').length,
    stanceBacked: stances.filter((s) => s.backed).length,
    stanceFirst: stances.length ? { kind: stances[0].kind, text: stances[0].text } : null,
  }
}

/** `yy-mm-dd` 里的月日，按本地日历（同 issue #19）；解析不出返回空串。 */
function mmdd(at) {
  const ms = typeof at === 'number' ? at : Date.parse(String(at ?? ''))
  if (!Number.isFinite(ms)) return ''
  const dk = dateKey(new Date(ms))
  return /^\d{4}-\d{2}-\d{2}$/.test(dk) ? dk.slice(5) : ''
}

/**
 * 给 her_stance 用的一份明细：每条立场 + 它是由哪几次、哪几天长出来的。
 *
 * `limit` 默认给全部（含排在 8 条之后、没写进文档的那些）——她要核对的是
 * 「这张清单到底是怎么来的」，只给她看得见的那 8 条，等于让她核对一份删过的账。
 * 身份文档那一路照旧只写前 STANCE_PROMPT_MAX 条，这里不改文档。
 */
export function stanceDetail(model = {}, { limit = Number.MAX_SAFE_INTEGER, pronoun } = {}) {
  const stances = buildStances(model, { limit })
  const beliefs = Array.isArray(model.beliefs) ? model.beliefs : []
  const history = Array.isArray(model.beliefsHistory) && model.beliefsHistory.length
    ? model.beliefsHistory
    : beliefs
  const refusals = Array.isArray(model.refusals) ? model.refusals : []
  const byId = new Map(
    [...history, ...refusals].filter((x) => x?.id).map((x) => [String(x.id), x]),
  )
  const shownSet = new Set(shownStances(stances))
  return stances.map((s) => ({
    shown: shownSet.has(s),
    conflict: Boolean(s.conflictWith),
    kind: s.kind,
    text: s.text,
    basis: Array.isArray(s.basis) ? s.basis.slice() : undefined,
    line: stanceLine(s, pronoun).replace(/^-\s+/, ''),
    members: (Array.isArray(s.members) ? s.members : []).map((id) => {
      const ev = byId.get(String(id)) ?? {}
      const raw = s.kind === 'refused'
        ? String(ev.quote ?? ev.what ?? ev.object ?? '')
        : String(ev.text ?? '')
      const rawAt = s.kind === 'refused' ? ev.at : ev.since
      const ms = Date.parse(String(rawAt ?? ''))
      return {
        id: String(id),
        at: mmdd(rawAt),
        // 时间线要按真实先后排，不能按「月-日」字符串排（跨年会把 12 月排到 1 月后面）。
        ms: Number.isFinite(ms) ? ms : null,
        text: clipText(bare(raw), 80),
      }
    }),
  }))
}

/**
 * 清单空着时，把「她记过、但这次没算进去」的话原样摆出来（2026-11-20，用户反馈）。
 *
 * 只摆她自己的原话与日期：**为什么不进去是内部判据**（次数、相似度、四道门），
 * 那些一律不写进回答——她该看到的是「我确实说过这些」，不是「系统在卡我」。
 */
export function uncountedRecords(model = {}, { limit = 5, pronoun } = {}) {
  const beliefs = Array.isArray(model.beliefs) ? model.beliefs : []
  return beliefs
    .filter((b) => (!b?.status || b.status === 'active') && String(b?.text ?? '').trim())
    .sort((a, b) => (sinceOf(b) ?? 0) - (sinceOf(a) ?? 0))
    .slice(0, Math.max(0, Number(limit) || 5))
    .map((b) => ({
      id: String(b.id ?? ''),
      at: b.since ?? null,
      text: clipText(fillOwner(String(b.text).replace(/\s+/g, ' ').trim(), pronoun), 80),
    }))
}

export function renderDetail(rows, near = [], pronoun) {
  if (!rows.length) {
    const mine = Array.isArray(near) ? near : []
    if (!mine.length) {
      return '你把这件事翻了一遍：眼下还没有一条站住过的地方，你也还没把哪件事记下来过。'
    }
    const lines = [
      '你把这件事翻了一遍：眼下还没有一条站住过的地方。',
      '你记过这几句——',
    ]
    for (const n of mine) {
      const day = mmdd(n.at)
      lines.push(`- ${day ? `${day}　` : ''}${n.text}（${n.id}）`)
    }
    lines.push('这些是你自己说过的话，原样摆在这儿。')
    return lines.join('\n')
  }
  const written = rows.filter((r) => r.shown).length
  const lines = [
    `你把这件事翻了一遍，一共 ${rows.length} 条。写进身份文档的有 ${written} 条，下面标了哪些没写进去。`,
  ]
  for (const r of rows) {
    lines.push('')
    lines.push(`【${r.shown ? '写进文档了' : '排在后面，没写进'}】${fillOwner(r.line, pronoun)}`)
    if (r.members.length) {
      const members = r.members
        .map((m, i) => ({ m, i }))
        .sort((a, b) => {
          const am = typeof a.m.ms === 'number' ? a.m.ms : null
          const bm = typeof b.m.ms === 'number' ? b.m.ms : null
          if (am === null && bm === null) return a.i - b.i
          if (am === null) return 1
          if (bm === null) return -1
          return am - bm || a.i - b.i
        })
        .map((x) => x.m)
      // 同一件事提过不止一次时，按时间排成一条线。原来的组员顺序是 derive 的
      // 显著性顺序，不是时间顺序；她要核对「怎么长出来的」，先后本身就是证据。
      // 只有一条时仍用一行，不为了样式多画一个节点（2026-12-11，用户 m00612）。
      if (members.length > 1) {
        lines.push('  这条是怎么来的（按时间）：')
        members.forEach((m, i) => {
          const branch = i === members.length - 1 ? '└─' : '├─'
          lines.push(`  ${branch} ${m.at ? `${m.at}　` : ''}${m.text}（${m.id}）`)
        })
      } else {
        lines.push('  这条是怎么来的：')
        const m = members[0]
        lines.push(`  - ${m.at ? `${m.at}　` : ''}${m.text}（${m.id}）`)
      }
    }
    // 凭据只跟一句，不展开成清单（1.1.4，issue #183）。拒绝类不是「她说的话」，不摆来源。
    if (r.kind !== 'refused') {
      const from = Array.isArray(r.basis) && r.basis.length ? basisText(r.basis) : '没说'
      lines.push(`  来源：${from}`)
    }
  }
  lines.push('')
  lines.push(
    '想撤掉其中一整条：growth_commit，type=revise，verdict=refuted，refs 填那一条下面所有的编号——'
    + '只填一个，那条还会剩在清单里。',
  )
  return lines.join('\n')
}

/**
 * 注册 her_stance（只读）。
 *
 * 2026-11-18（用户 m01161）：她要能核对「这张清单上那条是怎么来的」，
 * 也得有办法整条撤掉——原来只能一条条撤，撤掉一条组里还剩人，那句照样写。
 * 所以给它一个只读的窗口：列出每条立场、由哪几次长出来、每次的原话和编号；
 * 撤销仍走她已有的 growth_commit（一次 refs 多条），不新造一套存储。
 */
export function registerHerStance(ctx, deps = {}) {
  const root = deps.root ?? rootDir()
  return ctx.tools.register(
    defineTool({
      name: 'her_stance',
      description:
        '翻你自己站住过的地方，看每一条是怎么长出来的。'
        + '心里没底「清单上那条，是真站住过，还是那一次被一句话推着走」，或者想撤掉其中一条的时候用它。'
        + '只读，不改任何东西；每条下面列着它是哪几次、哪几天来的，原话和编号都在。',
      parameters: toJsonSchema({}),
      output: {
        schema: {
          type: 'object',
          properties: {
            found: { type: 'boolean' },
            text: { type: 'string' },
            items: { type: 'array', items: { type: 'object' } },
          },
          required: ['found', 'text'],
        },
        render: (_args, out) => [{ type: 'text', text: out.text }],
      },
      async execute(_args, exec) {
        // 2026-12-07（用户 m02895）：只读，但要挡住的同样是「别的屋子顺手点一下」。
        const guard = guardRead(root, exec, 'her_stance')
        if (!guard.ok) return { found: false, text: guard.note }
        try {
          const { events: rawEvents } = await readEvents(root)
          const { config } = await loadConfig(root)
          const word = ownerWordOf(config)
          const cleanEvents = withoutRejectedHeard(Array.isArray(rawEvents) ? rawEvents : [])
          const shared = isSharedSession(config, rawEvents)
      const verdict = audienceVerdict(ctx, exec, 'her_stance', { config, events: rawEvents, root })
          let withheldCount = 0
          if (shared && !verdict.ownerOnly) {
            const fullModel = deriveSelf(cleanEvents, { growthDays: config.growthDays, owner: config.owner })
            const fullStances = buildStances(fullModel, { limit: Number.MAX_SAFE_INTEGER })
            withheldCount = fullStances.filter((s) => s.kind === 'refused' && s.fromOwner?.text).length
          }
          const allowedEvents = shared && !verdict.ownerOnly
            ? cleanEvents.filter((e) => isHeardAllowed(e, verdict))
            : cleanEvents
          const model = deriveSelf(allowedEvents, { growthDays: config.growthDays, owner: config.owner })
          const rows = stanceDetail(model, { pronoun: word })
          // 空清单时把她记过的话原样摆出来（2026-11-20）：不解释阈值，只说事实。
          const near = rows.length ? [] : uncountedRecords(model, { pronoun: word })
          const rendered = fillOwner(renderDetail(rows, near, word), word)
          const items = rows.length
            ? rows.map((r) => ({
                id: String(r.members?.[0]?.id ?? ''),
                kind: String(r.kind ?? ''),
                shown: Boolean(r.shown),
                memberIds: Array.isArray(r.members) ? r.members.map((m) => String(m.id ?? '')).filter(Boolean) : [],
              }))
            : near.map((n) => ({ id: String(n.id ?? ''), kind: 'uncounted' }))
          return {
            found: rows.length > 0,
            items,
            text: withheldCount > 0 ? `${rendered}\n${fillOwner(withheldHeardNotice(withheldCount), word)}` : rendered,
          }
        } catch {
          // 翻不动就说翻不动，不要装作记得
          return { found: false, text: '你翻了，没翻到。' }
        }
      },
    }),
  )
}
