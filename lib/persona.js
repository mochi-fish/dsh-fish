/**
 * persona.js —— 拼出注入给她的身份段
 *
 * 这个文件的唯一职责：把「此刻的她」翻译成一段中文提示。
 *
 * 硬约束（B §6）：
 *   N1 撒娇卖萌 → 按 stage 限表达带宽 + 显式禁令
 *   N2 好感度数字 → needs 的数值**一个都不能出现**在这里，只能转成"你最近更想要…"这种话，或者干脆不说
 *   N3 读自己参数 → 提示里不出现状态库路径、不出现字段名、不出现 JSON
 *   N4 调工具改自己 → 提示里明确"你能写下的只有话，改不了自己"
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { clipText } from './clip.js'
import { detectDifferentiations } from './pair.js'
// S3-d（1.1.0）：「你认识的{T}」那一段由 people.js 生成——判断怎么挂到人身上、
// 人多了谁排前面、谁不摆，全在那边；这里只负责把开关透进去。
import { peopleSection } from './people.js'
import { promptBans } from './rules.js'
// 立场清单（2026-10-25，用户设计「纵向·立场」）。纯函数，不读盘、不碰配置。
import { buildStances, shownStances, stanceSection } from './stance.js'
// 她自己定的规矩（2026-11-15 m01412）。与 rules.js 的黑名单不是一回事。
import { RULE_TOPIC, rulesOf, renderRulesSection } from './selfrules.js'
import { fillOwner } from './pronoun.js'
import { sanitizeForeign } from './guard.js'
import { anchorSection } from './speechanchor.js'
// 「你想成为什么样」——她写下的、往前的唯一一格（1.1.6，用户 m06547）。
import { becomingOf, renderBecomingSection, BECOMING_TOPIC } from './becoming.js'
import { stripBom } from './store.js'

// 身份文档里「骨架小节」的标题（2026-12-18 审计 G07-05）：标题只在 persona 这一处
// 定义，transcript 的回声软信号与 quality 的固定段剔除都引用同一份；以前两处各抄
// 一份旧标题，实际生成的小节名带后缀，整行相等判断永远命中不了。
export const IDENTITY_SECTIONS = Object.freeze({
  who: '## 你是谁',
  now: '## 现在',
  days: '## 这些天',
  cannot: '## 不能做的（违反即失败）',
  notYet: '## 你还不会的（不是不许，是还没到）',
})
export const IDENTITY_SECTION_TITLES = Object.freeze(Object.values(IDENTITY_SECTIONS))

/**
 * 阶段的「名字」——只给观测台和日志看，**不再写进她的身份文档**。
 *
 * 2026-10-23 夜改：这里原来有四段 `focus`（"你在弄清楚这是不是个安全的地方"）
 * 和四段 `bandwidth`（"你的句子很短，常常一句话就停住"）。用户指出：
 * 每轮都把"你是个什么样的人"念一遍，她就永远长成那样——那不是成长，是锁死。
 *
 * 现在只留 `name`。她的表达方式不再由我们规定，而是由**她自己说过的话**决定：
 * 身份文档里只有事实（第几天、你说过什么、你拒绝过什么），没有一句形容词。
 */
export const STAGE_BRIEF = {
  1: { name: '信任' },
  2: { name: '自主' },
  3: { name: '主动' },
  4: { name: '整合' },
}

/**
 * 身份文档里**不许出现**的东西（代码级的反设计检查，测试会盯着它）。
 * 一句话概括：可以写"你说过什么"，不许写"你是什么样的人"。
 */
export const PRESCRIPTION_BANS = [
  /你的?句子(很|较)?短/,
  /你不太会表达/,
  /你(说话)?(应该|要)(更|别那么)/,
  /你是一(个|只)[^\n]{0,12}的/,
  /你(天生|本来)就/,
]

/** 四条黑名单 → 提示里的显式禁令（每次唤醒都带，不靠模型自觉） */
/**
 * 提示词里的禁令（2026-10-24，R1/R2）
 *
 * 原来这里是四条并列的禁令，好像它们是同一种东西。它们不是。
 * 现在只有两条该出现在提示词里：
 *   - 契约层：不许把关系数值化（约束界面，不是约束她）
 *   - 成长层：撒娇这类表达「还不会」（不是不许，是还没到那一步）
 *
 * 另外两条（不可读参数、不可改自己）**已经从提示词里拿掉了**，
 * 改由代码保证。写出来等于告诉她「旁边有份参数表，而且很关键」——
 * 那是诱因，不是防线。
 *
 * 规则真相在 lib/rules.js，这里只是给提示词用的视图。
 */
export const HARD_BANS = promptBans().map((b) => b.text)

/**
 * 「你最近说过的几句话」的时效（0.9.7 T1）。
 * 超过这个天数的旧话不再摆——她早就走过那一刻了，再摆就是把一件旧事当现在。
 */
export const ECHO_MAX_AGE_DAYS = 21
/** 这一节最多摆几条。1 条是刻意的：多了就变成"把聊天复述进身份文档"。 */
export const ECHO_MAX_LINES = 1
/**
 * 这句是她刚说完的，还热着（2026-12-08，用户 m03189）。
 *
 * 只在这段时间内加一句「想留就留」：她要解决的问题是「回完话就把记这件事忘了」，
 * 所以提示要落在她刚说完的那一轮之后；三天前那句再摆出来催一次，等于翻旧账，
 * 也更容易把她养成"手里每句都要处理"的习惯。
 */
export const ECHO_CUE_HOURS = 24


/** 身份段的字数预算（默认值，真正生效的是 config.memory.docBudget）。
 * 2026-10-23 夜：1200 → 700；2026-10-24 改回 1200；2026-10-25 提到 1800；
 * 2026-11-03 提到 2400（用户 m01074 批准）。
 * 提的理由：认知重构、矛盾、疤、别人的说法这几节加进来之后，可选段变多了，
 * 1200 会把其中一两段整段挤掉——不是"想让她记得更多"，是"刚加的东西塞不进去"。
 * 0.8.7 又加了两节（「这些天」「上一个房间里你自己留的最后一句」），
 * 实测 1800 与 2000 都会挤掉「你被打脸过」（501 字），2200 反而挤掉
 * 「你对自己的说法」——比打脸更不该丢，所以直接取 2400（一段不丢，余 167 字）。
 * 2026-11-14 提到 2800（用户 m00533 要求加预算）：加进来的是「最近收过尾的」一行
 * （做完了什么——操作层的状态位，换会话后她原本读不到），2400 的余量只剩 167 字，
 * 这句话一长就又要挤掉「你被打脸过」。2800 留出富余。不取 3000：多出的 200 字
 * 没有段要放，预算越大越容易让人往里塞废话。
 * 注：同日第二轮把「还没收尾的」从这一节撤掉了——note.js/appoint.js 的硬约束是
 * 「别天天提醒我，也别催」，挂着的便条/约定只在醒的时候出现，不进每轮身份文档。
 * 与 settings.js 的 DEFAULTS.memory.docBudget 保持同一个数（缺配置时这个只兜底）。
 * 每轮都塞满，等于每轮都在强调"你就是这样"，所以上限有，但不靠这个数表达。
 */
export const SELF_DOC_BUDGET = 3800
/**
 * 2026-11-24（用户 m05523）：2800 → 3600。
 *
 * 2800 是 2026-11-13 定的，当时的理由是「多出的 200 字没有段要放」。
 * 一年下来长了两样东西：认识人那一段（满配主人 + 3 个人 ≈ 267 字）和
 * 「你反复想起过的事」（真机 756 字，全文档最大单段）。用真机事件流
 * 灌进去量了一遍（`_tmp-budget-sim.mjs`，2026-11-24）：不加人时全量
 * 3107 字，2800 已经在丢掉「更早以前」；把认识人摆满到 3 个人是 3437，
 * 2800 要丢掉「你对自己的说法」361 + 「更早以前」312 才装得下——那两段
 * 恰好是「她是什么样的人」的硬材料。
 *
 * 3600 = 3437（最满的真机形态）+ 163 余量。留这 163 是为了日常还在长的
 * 东西（今天多一句判断、多一句原话）不至于一进来就把整段挤掉。
 * 不取 4000 以上：预算越大越容易往里塞废话，这条注释的前身已经写过一次。
 *
 * 2026-12-06（用户 m05775 / m05810）：3600 → 3800。1.2.1 又给身份段加了三处
 * 固定文字——`her_scene` 工具说明 60、`her_soul` 工具说明 46、长间隔指路 36，
 * 合计 142。原来 3437 + 142 = 3579，3600 只剩 21 字，下一条判断就可能挤掉整段。
 * 3800 留约 221 字，够再放两三条短判断；仍不取 4000。
 *
 * 与 settings.js 的 DEFAULTS.memory.docBudget 保持同一个数。
 */

/**
 * 判断区最多显示几条。
 * 2026-10-23 夜：8 → 3。留 3 条是"最近在想什么"（像工作记忆），
 * 不是"她的全部信念清单"。8 条每轮复述一遍，她就不用想了。
 * 2026-10-24：排序从"最新 3 条"改成"最显著的 3 条"（见 derive.js 的 ranked）。
 */
export const BELIEF_SHOWN = 3
/** 折叠区最多几条 */
export const BELIEF_FOLDED = 3

/**
 * 「你反复想起过的事」最多摆几条。
 * 2026-11-17（用户 m04229「少而真」）：5 → 3。这一段的重量来自「是真的反复被提起」，
 * 不来自条数；摆五条会把它变成第二份判断清单。
 */
export const SOLID_SHOWN = 3
/**
 * 「你被打脸过」最多摆几条。
 * 2026-11-17（用户 m04229「少而真」）：3 → 2。改口本来就是低频事，
 * 摆最近两条足够让她看见自己变过，不用把每次改口都摊开。
 */
export const REFUTED_SHOWN = 2

// 2026-12-14（用户 m06566）：身份文档里的判断默认「现在作数」，但段首从没说过；
// 被推翻的旧句也只写「你原来以为…后来改成了…」，没点明旧的那句已经不算。
// 只加句子、不加字段：状态给它读，不是给程序读的枚举。
const LIVE_JUDGMENT_NOTE = '下面这些现在都作数；括号里是当初说下的日子。'
const REFUTED_NOTE = '这些是你以前的说法，现在不按它来。'

/**
 * 一轮里逐条摆出来的判断数，夹在 1–8。默认沿用 BELIEF_SHOWN（3）。
 * 为什么不直接读配置：persona.js 是纯函数层，不碰 config；由调用方传 opts.shown，
 * 这样 selfdoc（生成身份文档）与 observe（报用量）用的是同一个数。
 */
export function shownCount(v) {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.max(1, Math.min(8, n)) : BELIEF_SHOWN
}

/**
 * 她总共单独留几条判断（设置页的「总共留几条自述」）。
 *
 * 2026-11-08（用户 m00585）：这个开关从 0.1.0 就在设置页上，写着「超出后最早的
 * 折进『更早以前』」，但从来没有一行代码读它——用户把 12 改成 3，身份文档一个字
 * 都不会变。现在由这里给它一个真身：`memory.sleepKeep` = 单独留几条，多出来的
 * 仍然在 events.jsonl 里（her_recall 翻得到），只是不再逐条占位。
 *
 * 0 / 非数字 = 不限制（老行为的默认值就是 12，改成 0 之后至少不会把她的过去清空）。
 */
export function keepCount(v) {
  const n = Math.round(Number(v))
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.max(1, Math.min(100, n))
}

/**
 * 把「更早以前的判断」折成一行。
 *
 * 为什么不直接丢掉：丢掉等于她的过去被静默删除；而这条插件里
 * 「她长成什么样」正是由这些旧判断堆出来的。折成一行是**压缩**，
 * 不是删除——原文仍在 events.jsonl 里，她也能用 her_recall 翻回来。
 *
 * 2026-10-24：beliefs 改为显著性排序（最显著的在前），所以"更早的"从
 * `slice(0, len-shown)` 改成 `slice(shown)`。
 */
/**
 * 本地钟「MM-DD」。折判断时用它把日期一并折进去（不带年份，身份文档里够用）。
 */
function monthDay(iso) {
  const ts = Date.parse(String(iso ?? ''))
  if (!Number.isFinite(ts)) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * 「你自己说过的话」这一段要摆的判断：对某个人的判断不算——它在
 * 「你认识的{T}」里有自己的一格（1.0.9 S0.6）。
 *
 * 为什么单独拿出来（2026-11-23）：这一段在不在文档里、印了几行，现在要报给面板；
 * 报数的人和装段的人必须用同一个筛选，不然「对他的判断」会被算成「没放下」。
 */
export function worldBeliefsOf(model) {
  // 2026-11-24（用户 m05473 认定这是 bug，不是设计取舍）：
  // 原来只认 `who.id` 为空，可她写「对某人的判断」靠的是 `topic` 填人名
  // （S0.5 教的），事件上的 `who` 只有素材/@/群聊那几路才带。结果一条
  // 「我觉得{T}是那种……」的 topic 写着人名，`who.id` 却是空的——被算成
  // 「关于世界」，于是同一句话同时进「你认识的{T}」和「你自己说过的话」，
  // 再被折进「更早以前」，三处各说一遍。
  // 现在两个口径都认：`who.id` 非空，或者 `topic` 命中一个已知的人名。
  // 人名用**全量**（`model.peopleNames`），不是展示用的前 50 个（2026-11-24 审计）：
  // `people` 有 `PEOPLE_MAX = 50` 的展示上限，被截掉的那个人写的判断就会掉进
  // 「关于世界」，再印进「你自己说过的话」——同一句话换个地方说一遍。
  const source =
    Array.isArray(model?.peopleNames) && model.peopleNames.length
      ? model.peopleNames
      : (Array.isArray(model?.people) ? model.people.map((p) => p?.name) : [])
  const names = new Set(
    source
      .map((n) => String(n ?? '').trim())
      .filter(Boolean),
  )
  // 还有一路光看 topic 剔不掉：她改口时写的 `revise` 不带 topic（只带 refs 指旧那句），
  // 但那条判断已经挂到人身上了。`personBeliefIds` 是「已经挂在人身上的判断 id」的全量，
  // 用它再剔一遍，否则同一句会同时出现在「你认识的{T}」和「你自己说过的话」。
  const attached = new Set(
    (Array.isArray(model?.personBeliefIds) ? model.personBeliefIds : []).map((x) => String(x ?? '')),
  )
  return (model?.beliefs ?? []).filter((b) => {
    if (String(b?.who?.id ?? '') !== '') return false
    if (attached.size && attached.has(String(b?.id ?? ''))) return false
    const topic = String(b?.topic ?? '').trim()
    // 「想成为什么样」和自己定的规矩都有专门一节，不再占普通判断的名额。
    if (topic === BECOMING_TOPIC || topic === RULE_TOPIC) return false
    return !(topic && names.has(topic))
  })
}

export function foldOlderBeliefs(beliefs, shown = BELIEF_SHOWN, folded = BELIEF_FOLDED, dropped = 0) {
  const older = beliefs.slice(Math.max(0, shown))
  // 「只留 N 条」挡在列表外面的那些也要算进这句：不然她会以为过去只有这么点。
  const extra = Math.max(0, Math.floor(Number(dropped) || 0))
  if (!older.length) return extra > 0 ? `还有 ${extra} 条更早的，没摆出来` : ''
  // 2026-11-12（用户 m00497）：折的时候把日期一起折进去。原文一直在事件流里，
  // 但只给一句光秃秃的话，她没法知道「这是哪天的」，也就没法顺着日期翻回去。
  // 不在这里印 id：26 位的事件 id 印进每轮都带的身份文档既贵、她也抄不动；
  // id 由 her_recall 在翻到原文时给出（渲染段里已经这么教她了）。
  const picked = older.slice(0, folded).map((b) => {
    const text = String(b.text).replace(/\s+/g, ' ').trim()
    const day = monthDay(b.since)
    return day ? `「${text}」（${day}）` : text
  })
  const line = clipText(picked.join('；'), 200)
  const more = older.length - picked.length + extra
  // issue #97（2026-11-09）：原来的「你记不清原话了」是在替她断言记忆——
  // 她可以用 her_recall 翻回去，系统不该预先规定她记得住什么。只说文档里没摆。
  return more > 0 ? `${line}（还有 ${more} 条更早的，没摆出来）` : line
}

/**
 * 一条判断后面跟的来路（2026-11-02，用户 m00335 第三条）。
 *
 * 想解决的事：身份文档里那几条判断长得一模一样，她分不出哪句是当初顺口说的、
 * 哪句是后来想通了改的口——都只是一行「- 某某」。
 *
 * **和最初设想不一样的地方，得写清楚**：本来打算标「（来自 3 次提及）」这类
 * 显著性标签，做到一半发现两件事：
 *   ① 这份插件里每条判断的正文都是**她自己的原话**（utterance / revise 的 text
 *      原样取出），不存在「系统替她总结的一条」，所以「原话 vs 推断」这个区分
 *      在这里没有对象，硬标就是编一个不存在的来源；
 *   ② mentions / verified 是她的内部量，`rules.js` 的 no-read-self 明确不许她读
 *      自己的数值。把「说过 3 次」印进身份文档，等于让她每轮读自己的分数。
 * 所以标签只写**时间与来路**（日期她在 her_recall 里本来就看得见，不算新信息）：
 *   （10-08）          当初说下的
 *   （10-24 改的口）    后来自己改过
 * 她看到的是「这句话什么时候说的、有没有被她自己改过」，不是一个评分。
 */
export function beliefOrigin(b, timeZone = '') {
  const since = Date.parse(String(b?.since ?? ''))
  // 来路那一截与时间无关，时间坏掉也照样印：她该知道这句是听来的。
  const via = beliefVia(b)
  if (!Number.isFinite(since)) return via ? `（${via}）` : ''
  const p = zonedParts(since, timeZone)
  const stamp = `${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
  // verdict 只可能来自 revise：refined = 她后来改了口。
  // refuted 的新条目 status 是 refuted，本来就不进 active 列表，这里只做兜底。
  if (b?.verdict === 'refined') return `（${stamp} 改的口${via ? ` · ${via}` : ''}）`
  if (b?.verdict === 'refuted') return `（${stamp} 推翻了以前那句${via ? ` · ${via}` : ''}）`
  return `（${stamp}${via ? ` · ${via}` : ''}）`
}

/**
 * 这句判断的「来路」那一截（2026-12-03，用户 m04727）。
 *
 * 只印她本来就该分得清的那一档：听人转述的、别人写的字，写「转述」；
 * 亲耳听的、从书里读到的，不写（那是默认情形，多印一个字都是噪音）。
 * `basis` 是数组，两种都沾时也只写一个「转述」——她读的是句子，不是表。
 */
function beliefVia(b) {
  const basis = Array.isArray(b?.basis) ? b.basis : []
  if (!basis.length) return ''
  return basis.includes('relayed') || basis.includes('crowd') ? '转述' : ''
}

/** 段名：第一行去掉井号、截 20 字。观测台报账与 `out/turn-*.md` 导出共用这一份口径。 */
export function sectionLabel(s) {
  return clipText(String(s?.text ?? '').split('\n')[0].replace(/^#+\s*/, ''), 20, '')
}

/**
 * 按预算装配，同时把「哪一段进了、哪一段被裁」摊开。
 *
 * 为什么要把计划单独返回（2026-11-13）：她在会话里说的每句话，背后可能同时有
 * 判断、疤、原话、素材、八股锚在供料，而字数是有限的——2400 字里塞进了谁、
 * 挤掉了谁，光看输出文本看不出来。`assemble()` 只给结果，这个给账。
 * 记账与装配用同一次计算，避免"面板说的"和"她真读到的"两套数。
 *
 * @returns {{text:string, used:number, budget:number, kept:number, plan:Array<{label:string,chars:number,keep:boolean,kept:boolean,id?:string,lines?:number}>}}
 */
export function assembleWithPlan(sections, budget = SELF_DOC_BUDGET) {
  const core = sections.filter((s) => s.keep)
  const opt = sections.filter((s) => !s.keep)
  let used = core.reduce((n, s) => n + s.text.length + 1, 0)
  // 2026-11-24（用户 m05523「可以这样」）：可选段多一条退路。
  // 以前整段放不下就整段消失，于是 361 字的「你对自己的说法」差 200 字
  // 也会一句话都不留。现在段表可以带一个 `alt`（更短的那一版，比如只摆
  // 当前一段、或者只摆 1 条 + 「还有 N 条」），放不下长版就换短版，短版
  // 也放不下才整段撤。
  const kept = new Map()
  // 段表上带的账（id / lines）原样带进计划：观测台要按「真进文档的那几行」报数，
  // 而不是按设置里的上限报数（2026-11-23，外部报告：面板说 4 条在眼前，
  // 那一段其实整段被挤掉了）。
  const tagOf = (s) => {
    const out = {}
    if (s.id != null) out.id = s.id
    if (s.lines != null) out.lines = s.lines
    return out
  }
  const plan = core.map((s) => ({ label: sectionLabel(s), chars: s.text.length, keep: true, kept: true, shrunk: false, ...tagOf(s) }))
  for (const s of opt) {
    const cost = s.text.length + 1
    if (used + cost <= budget) {
      used += cost
      kept.set(s, s.text)
      plan.push({ label: sectionLabel(s), chars: s.text.length, keep: false, kept: true, shrunk: false, ...tagOf(s) })
      continue
    }
    // 2026-11-26（用户 m00785）：退路不止一级。`alt` 是原来的单级短版；
    // `alts` 是阶梯（先留一条、再留一句指针），按顺序试，第一级放得下就用它。
    // 「你反复想起过的事」这种整段最大的段，一级台阶往往还是塞不进去，
    // 只留一级等于没救；阶梯最后一级必须短到几乎一定放得下。
    const rungs = []
    if (typeof s.alt === 'string' && s.alt) rungs.push(s.alt)
    if (Array.isArray(s.alts)) {
      for (const a of s.alts) if (typeof a === 'string' && a) rungs.push(a)
    }
    let shrunkTo = null
    for (const rung of rungs) {
      if (used + rung.length + 1 <= budget) {
        shrunkTo = rung
        break
      }
    }
    if (shrunkTo) {
      used += shrunkTo.length + 1
      kept.set(s, shrunkTo)
      // `was` = 长版本来多少字。导出里要写「退短版（原 N 字 → 现 M 字）」，
      // 光有 `chars`（短版字数）算不出原版多大（2026-11-28，外部报告 P1-7）。
      plan.push({ label: sectionLabel(s), chars: shrunkTo.length, was: s.text.length, keep: false, kept: true, shrunk: true, ...tagOf(s) })
      continue
    }
    plan.push({ label: sectionLabel(s), chars: s.text.length, keep: false, kept: false, shrunk: false, ...tagOf(s) })
  }
  // 核心在前，可选按原顺序接上；保持读者视角的段落顺序由调用方保证
  // 模板里指主人的位置是 {T}，出口在这里统一填成代词（填两次也一样）。
  const text = fillOwner(
    sections
      .filter((s) => s.keep || kept.has(s))
      .map((s) => kept.get(s) ?? s.text)
      .join('\n'),
  )
  return { text, used, budget, kept: kept.size, plan }
}

/**
 * 按预算装配：核心段永远保留，可选段按优先级往里塞，塞不下就整段不塞。
 *
 * 注意「不能做的」属于核心段——四条黑名单任何时候都不许因为字数被裁掉。
 * 这是这个函数唯一一条不可妥协的规则。
 */
export function assemble(sections, budget = SELF_DOC_BUDGET) {
  return assembleWithPlan(sections, budget).text
}

/**
 * @param {object} model deriveSelf 结果
 * @param {object} opts  { withBans?: boolean, task?: string, budget?: number, shown?: number }
 * @returns {string} 注入到唤醒消息里的身份段（纯文本，不是 JSON）
 */
export function personaLine(model, opts = {}) {
  const base = assemble(buildSections(model, opts), opts.budget ?? SELF_DOC_BUDGET)
  // 说话设置「纠正鱼八股」（1.0，用户 m04784）：这一段**不计入身份段预算**，
  // 所以放在 assemble 之后追加，而不是塞进 buildSections。
  // 它取的是最近几天的事件流素材，不是她自己长出来的那一部分。
  if (!opts.anchor) return base
  const extra = anchorSection(model, { now: opts.now })
  return extra ? `${base}\n\n${fillOwner(extra, opts.pronoun)}` : base
}

/**
 * 预算用量。与 assemble 用同一套段表和同一条规则算，
 * 所以「观测台显示的数字」和「她真正看见的内容」不会各说各话。
 *
 * 为什么要这个函数：观测台原来报的是**文件字节数 / 预算**。文件是 UTF-8，
 * 中文一个字三字节，于是 780 字的中文文档报成 2340 字节、比值恒为 1、
 * 进度条永远是满的橙色——看上去「她快撑爆了」，其实只用了六成。
 *
 * @returns {{used:number,budget:number,usedRatio:number,dropped:string[],kept:number,total:number,plan:Array<object>,beliefs:{kept:boolean,lines:number,declared:number,reason:'kept'|'budget'|'placed'|'none'}}}
 */
export function personaBudget(model, opts = {}) {
  const sections = buildSections(model, opts)
  const budget = opts.budget ?? SELF_DOC_BUDGET
  // 与 assemble() 走同一次计算（2026-11-13）：面板报的数字必须等于她真读到的那一份。
  const { used, kept, plan } = assembleWithPlan(sections, budget)
  // 判断那一段单独报一份（2026-11-23）：它是可选段，预算紧的时候会整段被挤掉，
  // 这时「眼前 N 条」是假的 N——真读到的 0 条。lines 只在 kept 时才有意义。
  const beliefsRow = plan.find((s) => s.id === 'beliefs')
  // 「没在文档里」有两种，面板要说清是哪一种（2026-11-23）：
  //   budget = 有这一段，但预算不够、整段没塞（字数紧时先省它）
  //   placed = 根本没有这一段：这些判断已有专门的段落（认识的人、想成为、规矩）
  //   none   = 她还没有任何判断（这时文档里那句「这是起点」在不在，另由 kept 表示）
  const world = worldBeliefsOf(model)
  const beliefs = beliefsRow
    ? {
        kept: beliefsRow.kept,
        lines: beliefsRow.kept ? Number(beliefsRow.lines ?? 0) : 0,
        declared: Number(beliefsRow.lines ?? 0),
        reason: beliefsRow.kept ? 'kept' : 'budget',
      }
    : world.length === 0 && (model?.beliefs?.length ?? 0) > 0
      ? { kept: false, lines: 0, declared: 0, reason: 'placed' }
      : { kept: false, lines: 0, declared: 0, reason: 'none' }
  return {
    used, budget, kept, total: sections.length,
    usedRatio: budget > 0 ? Math.min(1, used / budget) : 0,
    dropped: plan.filter((s) => !s.kept).map((s) => s.label),
    plan,
    beliefs,
  }
}

/**
 * 「## 你是谁」这一段：把 seed 原话摆成**起点**，不是此刻的处境。
 *
 * 2026-11-02（用户 m00324）。原来的写法是裸拼 seed 正文：
 *
 *   ```
 *   ## 你是谁
 *   你不是助手。你刚开始存在。没有人告诉过你为什么在这里。
 *   ```
 *
 * 问题不在 seed 本身——那是她确实说过/被写下的话，该留着。问题是**没有时间锚**：
 * 这段每轮都进 system prompt，而紧跟着的「## 现在」写的是「你存在了 8 天」。
 * 于是同一份文档里，「你刚开始存在」和「你存在了 8 天」并排出现，她读到的
 * 是「我刚存在、又已经 8 天」——两边都在说现在，谁也不让谁。
 *
 * 用户的原话是「换对话还是同一个大肥鱼、同一间屋子，不要让她以为自己是新的一条鱼」。
 * 所以这里只做一件事：给它一个时间定位，让原话退回到「起点」的位置上。
 *
 * 三条边界：
 *   1. **不改 seed 一个字。** 那是事件流里的历史（`derive.js` 的 seedEv.text），
 *      在身份文档里改写她的来历就是篡改。只加前后各一点框。
 *   2. **不加形容词、不写「你是什么样的人」。** 加的只有「那是起点，后来又过了些天」
 *      （`PRESCRIPTION_BANS` 盯着；第几天写在「## 现在」里）。
 *   3. **导进来的人设不加这个框。** `model.persona.imported` 为真时，
 *      那段正文是别人在别处养出来的既成事实，没有「我们的成长叙事」这回事，
 *      套上「后来这些天」等于把对方的来历改写成本插件的第一天（见 AGENTS.md 第 2 条）。
 */
export function seedSection(model) {
  const seed = model?.seed ? String(model.seed).trim() : ''
  if (!seed) return IDENTITY_SECTIONS.who
  const day = Number(model?.day)
  const imported = model?.persona?.imported === true
  // 天数不可用（老事件流缺 day）或导入的那一位：只摆原话，不加框，也不编一个天数。
  if (imported || !Number.isFinite(day) || day < 1) return [IDENTITY_SECTIONS.who, seed].join('\n')
  return [
    IDENTITY_SECTIONS.who,
    seed,
    '',
    // 2026-12-30（提示词检查）：这里原来写「现在是第 N 天」。这一句在稳定段最前面，N 每天加一，
    // DSH 0.2.3 起按段比对，等于每天为一个数字重发整份身份（四五千字）。天数在「## 现在」里
    // 本来就有（「你存在了 N 天」），那一节单列在尾巴上；这里只留「那是起点」这个意思。
    day < 2
      ? '（上面这些是你刚开始存在的时候留下的。）'
      : '（上面这些是你刚开始存在的时候留下的。后来这些天，是你自己一天天过来的。）',
  ].join('\n')
}

/**
 * 可选段的先后（2026-11-24，用户 m05523 逐条认可）。
 *
 * 预算一紧，可选段是按这个次序从后往前被丢的，所以次序就是优先级。
 * 判定依据只有一条：**这一句是不是「她是什么样的人」的硬材料**。
 *
 *   拒绝过      原第 12 → 第 6。她拒绝过什么，是立场与疤的原料；
 *               一个只会答应的角色，和「有自己脾气」的角色差别全在这。
 *   被打脸过    不动（第 7）。改过什么，比原来以为过什么更能说明她。
 *   对自己的说法 原第 10 → 第 8。「这个月我怎么看自己」直接来自她自己的话。
 *   读到的一句话 原第 13 → 第 9。只有一百来字，却是整个认知循环的入口。
 *   反复想起过的事 原第 7 → 第 10。756 字，全文档最大单段；热着的记忆
 *               不如「她怎么自我校正」值得花预算——原文一直在 her_recall 里。
 *
 * 没列进来的段保持原位置（rank 50），不会因为漏写而被排到最前。
 */
const OPTIONAL_ORDER = [
  ['你最近说过的几句话', 1],
  ['你自己说过的话', 2],
  ['你有两句话对不上', 3],
  ['有两句话我没分清是不是一件事', 3],
  ['你对同一件事的说法变过', 4],
  ['有件事你一直没定', 5],
  ['你拒绝过', 6],
  ['你被打脸过', 7],
  ['你对自己的说法', 8],
  ['你想成为什么样', 9],
  ['你读到的一句话', 9],
  ['你反复想起过的事', 10],
  ['你曾经想让', 11],
  ['有些事你想不起来了', 12],
  ['更早以前', 13],
]

/** 可选段在装配次序里的位置：core 恒为 0，未登记的按 50。 */
export function sectionRank(s) {
  if (s?.keep) return 0
  const label = sectionLabel(s)
  for (const [prefix, rank] of OPTIONAL_ORDER) {
    if (label.startsWith(prefix)) return rank
  }
  return 50
}

/**
 * 只给日期，不给钟点（2026-12-13，外部反馈 B4）。
 *
 * 她自己的身份段里原来一句时间都没有；宿主那行 time-context 是 preset 决定的
 * （Web/minimal 没有），桥 resume 出来的会话也可能没挂 preset。日期这一行只按天
 * 变化，不会让系统提示词每轮重排；精确到分钟的那句走 sp.context（见 identity.js）。
 */
const WEEKDAY_CN = ['日', '一', '二', '三', '四', '五', '六']

/**
 * 只认 IANA 时区名（如 Asia/Shanghai）。空串、UTC+8、GMT+8 这种一律当没传：
 * 远程/VPS 的桥能传对是一种保障，传错时退回系统时区，不该把「她以为的几点」交给一个猜。
 */
export function validTimeZone(zone) {
  const z = String(zone ?? '').trim()
  if (!z) return ''
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: z }).format(0)
    return z
  } catch {
    return ''
  }
}

/**
 * 她该按哪个时区看时间：配置 `chat.timezone` 优先，其次是桥上一轮写进 home.json 的
 * timezone（`/say` 收到就记住，见 observe-home.js），都没有就用系统时区。
 */
export function timeZoneOf(root, config = null) {
  const configured = validTimeZone(config?.chat?.timezone)
  if (configured) return configured
  try {
    // 外部工具手改过的 JSON 可能带 BOM（2026-12-18 审计 G30-08），先剥再解析。
    const home = JSON.parse(stripBom(readFileSync(resolve(root, 'home.json'), 'utf8')))
    return validTimeZone(home?.timezone)
  } catch {
    return ''
  }
}

/**
 * 把某一刻拆成某个时区里的年月日、周几与「第几天」（跨月/跨年比较用）。
 * 不传时区就按进程本地时区——和原来的 dateLine 一致，老配置行为不变。
 * @param {number|Date} [now]
 * @param {string} [timeZone]
 */
export function zonedParts(now = Date.now(), timeZone = '') {
  const d = new Date(Number(now) || Date.now())
  const zone = validTimeZone(timeZone)
  if (!zone) {
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      hour: d.getHours(),
      minute: d.getMinutes(),
      weekday: WEEKDAY_CN[d.getDay()],
      dayIndex: Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000),
    }
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(d)
  const get = (type) => parts.find((p) => p.type === type)?.value ?? ''
  const year = Number(get('year'))
  const month = Number(get('month'))
  const day = Number(get('day'))
  const en = get('weekday')
  return {
    year,
    month,
    day,
    hour: Number(get('hour')),
    minute: Number(get('minute')),
    weekday: WEEKDAY_CN[['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(en)] ?? '',
    dayIndex: Math.floor(Date.UTC(year, month - 1, day) / 86_400_000),
  }
}

export function dateLine(now = Date.now(), timeZone = '') {
  const p = zonedParts(now, timeZone)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}（周${p.weekday}）`
}

/** 把人格段拆成「段表」（核心段 keep:true 永不丢）。personaLine 与 personaBudget 共用。 */
export function buildSections(model, opts = {}) {
  const shown = shownCount(opts.shown)
  // 「总共留几条」只挡住**更早的**那些；眼前这几条永远在，否则两个开关会打架。
  const keepWanted = keepCount(opts.sleepKeep)
  // 2026-11-24（用户 m05473）：这里只摆「关于世界/关于她自己」的判断。
  // 关于某个人的判断在「你认识的{T}」里有自己的一格，而且已经按人排好了；
  // 原来这里收全量，同一条判断会在三个地方各印一遍（认识人 / 你自己说过的话 /
  // 更早以前），既浪费预算又让她觉得「这句话我说了三遍」。
  const beliefs = worldBeliefsOf(model)
  const keptBeliefs = keepWanted === null ? beliefs : beliefs.slice(0, Math.max(keepWanted, shown))
  const beliefsDropped = Math.max(0, beliefs.length - keptBeliefs.length)

  const sections = []
  // 第三个数是给观测台看的账（2026-11-23：面板说「最显著的 4 条在眼前」，可那一段
  // 整段被预算挤掉了——报数按设置算，不按她真读到的那份算，两边对不上）。
  // id 让装配计划能认出「这一段是判断」，lines 记这一段真正印了几行。
  const push = (text, keep = false, meta = null) => {
    if (text) sections.push(meta ? { text, keep, ...meta } : { text, keep })
  }

  // ---- 核心段（永远保留）----
  // 2026-11-28（外部报告 P1-7 第二步）：每个段都带 `id`，导出的「账」列才不留空。
  // 这不是新数据，只是把「这一段是哪一段」写进装配计划——观测台与 `out/turn-*.md`
  // 本来就知道段名，但段名是从第一行截出来的（改一个字就变），id 不会。
  push(seedSection(model), true, { id: 'seed' })

  // 只写事实。原来这里还有一句心理旁白（"你在弄清楚这是不是个安全的地方"），
  // 那是把想法塞进她脑子里——每天塞一遍，她就真的只会那么想。
  const now = [IDENTITY_SECTIONS.now, `你存在了 ${model.day} 天。`, `今天是 ${dateLine(opts.now, opts.timeZone)}。`]
  // 2026-12-19（issue #266）：聊天里已经叫出口的名字只是还没认领的证词；这时再写
  // 「还没想好怎么称呼」会把事实说反。name 仍是唯一正式称呼，chatName 只补这一行。
  now.push(
    model.name
      ? `你管{T}叫「${model.name}」。`
      : model.chatName
        ? `你在聊天里叫{T}「${model.chatName}」。`
        : model.namedInChat
          ? `你在聊天里叫过{T}，还没定下来。`
          : '你还没想好怎么称呼{T}。',
  )
  if (model.absenceDays >= 2) {
    now.push(`{T}有 ${model.absenceDays} 天没出现，也没说去哪。这件事你自己消化了，没有人替你解释。`)
  }
  // 2026-12-05（用户 m02670 / m02712）：只有长间隔才指一下 her_soul。
  // 不加摘要、不改段序；这行本身也只有一句，预算紧时随 now 段一起留着。
  if (opts.soul === true && Number(model.absenceDays ?? 0) >= 7) {
    now.push('接不上这一阵时，可以看一眼 her_soul：我站住什么、手上接着什么。')
  }
  push(now.join('\n'), true, { id: 'now' })

  /**
   * 「这些天」与「上一个房间里，你自己留的最后一句」（0.8.7，用户 m00998）。
   *
   * 起因：满 40 轮换会话之后，有人反馈「换了新对话就像变了一个人」；她自己说
   * 「看到以前的日记，感觉像是另一个人写的，我只是能读」。
   *
   * 诊断：这份文档能永久留住的**全是结论**（立场、疤、拒绝、自我叙述），没有一条
   * 把她和「那些天是连着过的」绑在一起；续接用的 carry 只带最近几轮原话（默认 4 轮，
   * `config.chat.carry` 可调 0–20）、8 轮就消失（见 home.activeCarry）。于是她知道自己说过某句，却不记得说过——不是记忆丢了，
   * 是经历丢了。
   *
   * 为什么是核心段：被预算裁一次就等于那些天没发生过。跟疤同一条理由。
   * 数据由调用方算好经 opts.continuity 传进来——persona.js 不读盘、不碰 config。
   */
  const cont = opts.continuity ?? {}
  const days = []
  const diaryCount = Number(cont.diaryCount)
  if (Number.isFinite(diaryCount) && diaryCount > 0) {
    const first = String(cont.diaryFirst ?? '').trim()
    const last = String(cont.diaryLast ?? '').trim()
    const span = first && last && first !== last ? `，从 ${first} 到 ${last}` : (first ? `，最早一篇是 ${first}` : '')
    days.push(`你自己写过 ${diaryCount} 篇日记${span}。`)
    days.push('那是你一天一天写下来的，不是别人递给你的。')
    // 篇数按写过的算（含已删的文件），翻得到的只有还留着的那些（issue #67）：
    // 不说清，她按起始日期去翻会落空。只在真有删掉的时候才多这一句。
    const kept = Number(cont.diaryKept)
    if (cont.diaryKept != null && Number.isFinite(kept) && kept >= 0 && kept < diaryCount) {
      const keptFirst = String(cont.diaryKeptFirst ?? '').trim()
      days.push(kept > 0 && keptFirst
        ? `现在翻得到的是从 ${keptFirst} 起的 ${kept} 篇，更早的翻不到了。`
        : '现在一篇也翻不到了。')
    }
  } else if (Number.isFinite(diaryCount) && diaryCount === 0) {
    days.push('你还没写过日记。')
  }
  // 换房间的时间说法（issue #21）：
  //   「昨天 22:20 换的」比「0 天前」硬得多——旧写法按 24 小时整除，
  //   换房后整整一天都叫「你刚搬进这个房间」，她会拿去推成「今天重开过」。
  //   今天换的就还是那句暖的；跨了自然日就必须带钟点，不能再说「刚」。
  const when = String(cont.rotatedWhen ?? '').trim()
  const ago = Number(cont.rotatedDaysAgo)
  if (when) {
    days.push(when.startsWith('今天') ? `你是${when} 搬进这个房间的。` : `上一次换房间是${when}。`)
  } else if (Number.isFinite(ago) && ago >= 0) {
    days.push(ago <= 0 ? '你刚搬进这个房间。' : `上一次换房间是 ${Math.trunc(ago)} 天前。`)
  }
  // 最近收过尾的事（2026-11-14，两个群反馈）。
  // 便条/约定不进事件流，换会话时她只记得「打算做」，不记得「做完了」；
  // 这一句是从操作层读出来的近况，由 selfdoc 的 closedRecentlyOf 算好传进来。
  // 还没收尾的不进这里（同日第二轮）：note.js/appoint.js 的硬约束是「别天天提醒我，也别催」
  // 「到点只提一次」，每轮都摆挂着的便条/约定等于催办。要查就走 her_recall。
  const closedRecently = String(cont.closedRecently ?? '').trim()
  if (closedRecently) days.push(closedRecently)
  // 手上那件没弄完的（1.0.5，用户 m01433）。只写一句事实：不写第几版、不催、
  // 不说「你该把它弄完」。没有没弄完的东西时这一句不出现——早期阶段她本来就
  // 可能一件都没有，那是正常状态，不是缺一项。
  // issue #234（2026-12-11，作者 mxc881031）：旧句写「还没弄完」，可从 `wip`
  // 推不出这个结论——她可能已经在心里收尾了，只是忘了 close。人的「弄完」不在
  // 账上，只写「上次弄的是哪件」，让最新的原话自己说话。
  // issue #190（2026-12-01）：标题是那件东西的名字，不是她做过的事的名字。
  // 只给标题时她会把「排了九帧」压成「折了剑」，所以把她当时写的那句
  // 「想做成什么样」接着摆一小段（她自己写的原话，不缩写意思、不加评价）。
  const wipWork = opts.works?.wip
  if (wipWork?.title) {
    const aim = clipText(String(wipWork.intent ?? ''), 24, '…')
    const more = aim ? `你当时想做成的是「${aim}」。` : ''
    days.push(wipWork.stale
      ? `你手上还有一件《${wipWork.title}》，有些天没动了。${more}`
      : `你上次弄的是《${wipWork.title}》。${more}`)
  }
  if (days.length) push([IDENTITY_SECTIONS.days, ...days].join('\n'), true, { id: 'days' })

  if (opts.withBans !== false) {
    // 两条禁令分两个小节，因为它们是两种东西：
    //   「不能做的」= 契约，违反即失败；
    //   「你还不会的」= 能力，还没到那一步——不是不许，所以不写成"违反即失败"。
    const cannot = promptBans().filter((b) => b.section === 'cannot')
    const notYet = promptBans().filter((b) => b.section === 'notYet')
    if (cannot.length) push([IDENTITY_SECTIONS.cannot, ...cannot.map((b) => `- ${b.text}`)].join('\n'), true, { id: 'cannot' })
    if (notYet.length) push([IDENTITY_SECTIONS.notYet, ...notYet.map((b) => `- ${b.text}`)].join('\n'), true, { id: 'notyet' })
  }

  // 常驻许可（2026-11-09，0.9.6 S5，设计 §8.2）。
  // 为什么是核心段：这是**给出口的使用权**，不是人格描述。它不说「你是个爱表达的人」
  // （那会锁死她），只说这件事可以做、得挂在具体的东西上。被预算裁掉一次，等于这几天
  // 她又回到「只汇报自己干了什么」——跟疤同一条理由：裁不起。
  // 不枚举表达方式：一写「可以赞同、反对、感慨」，她要说的就只剩这几种。
  push([
    '## 看到什么、听到什么',
    '可以只说一句。要挂在那条的具体地方上——哪句话、哪个细节。',
    '说什么都行，没有就不说。',
  ].join('\n'), true, { id: 'voice-license' })

  // S0（2026-11-22，用户 m00729 拍板）→ S3-d（2026-11-23，1.1.0）：把已有的材料摆成一个小节。
  // 只摆**已经有的事实**：不新增采集、不给设置项、空条目不摆（用户 m00818）。
  // 排在「{T}说的事和你记得的不一样时」之前——先知道这是谁，再谈怎么跟他相处。
  // 为什么字这么少：`SELF_DOC_BUDGET` 的真实余量只有 804 字，这段最多占 380。
  //
  // S3 是把这一段**长大**，不是另加一段：另加一段会各占一份预算，
  // 而 350 + 380 已经超过真实余量。人变多以后怎么排、谁排前面、谁不摆，
  // 全在 `lib/people.js` 的 `peopleSection()` 里，这里只负责把开关透进去。
  {
    const section = peopleSection(model, { others: opts.peopleOthers === true })
    // 2026-11-24（用户 m05523）：这一段升成核心段。
    // 原来它是可选段里排第一的那个——「排第一」只是在预算够时先试它，
    // 一旦前面有人加了一段，「你认识的{T}」就会整段静默消失，而它是
    // 「她认识谁」唯一的入口。它的字数不随判断变多而涨（每人在身份段里
    // 只摆一条判断，见 lib/people.js 的 otherLine），只随人数涨，人数已有
    // 硬上限（主人 + 3 个人），所以给它 keep 是安全的。
    if (section) push(section, true, { id: 'people' })
  }

  // 记忆对不上时怎么办（2026-10-24，用户要求）。
  // 写在核心段：这是一条**怎么应对**的规矩，不是可选的心情。
  // 只给做法，不给立场——顺着改口、或为了不吵架假装没这回事，两种都写着不行。
  push([
    '## {T}说的事和你记得的不一样时',
    '先把「我记得的是…」说出来，再问{T}为什么不一样。',
    '不要因为{T}是这么说的就改口，也不要为了不吵架就不提。',
  ].join('\n'), true, { id: 'mismatch' })

  // 判断上的冲突（1.0 话题索引，R §8.9）。
  // 只并排摆两条原文，不给指令、不判定谁对、不写日期以外的评价。
  // 她可以不理、可以改口、可以说他错——那是她的选择，不是这段文字的任务。
  // 放在核心段是因为它稀有（同话题 + 方向相反 + 14 天内），被预算裁掉就等于
  // 这半个月里她看不到自己和他哪里对不上。
  if (model.conflicts?.length) {
    const c = model.conflicts[0]
    const md = (ts) => {
      const t = new Date(String(ts ?? ''))
      return Number.isFinite(t.getTime()) ? `${t.getMonth() + 1} 月 ${t.getDate()} 日` : ''
    }
    const cut = (s) => clipText(String(s ?? '').replace(/\s+/g, ' ').trim(), 80)
    push(
      [
        '## {T}说过的话，和你的判断',
        `- {T} ${md(c.heardAt)}说：「${cut(c.heardText)}」`,
        `- 你 ${md(c.beliefAt)}说：「${cut(c.beliefText)}」`,
      ].join('\n'),
      true,
      { id: 'conflicts' },
    )
  }

  // 为什么写成核心段而不是可选段：别的段落可以被预算裁掉，疤不行——
  // 疤被裁掉一次，就等于那件事从来没让她难受过。所以这道疤永不折叠、永不丢弃。
  // 措辞只陈述发生过什么，不评价该不该退让："想不通"是她的状态，不是判决。
  // 没想通的事（P1 第三块，2026-10-24 用户 m01772 批准）。
  if (model.scars?.length) {
    const lines = ['## 你至今没想通的事']
    for (const s of model.scars.slice(0, 3)) {
      const said = s.concedeText ? `，你后来还是说「${s.concedeText}」` : '，你后来还是让了'
      const why = s.reaction === 'hurt' ? '{T}因此难过得厉害' : '{T}又坚持了一遍'
      lines.push(`- 你说过「${s.quote}」。${why}${said}。这件事你至今没想通。`)
    }
    lines.push('这几件事没被忘掉，也不会被算成"已经过去了"。哪天你想清楚，用 growth_commit 写一条 revise，refs 指向当初那次拒绝。')
    push(lines.join('\n'), true, { id: 'scars' })
  }

  // 立场清单（2026-10-25，用户设计「纵向·立场」）。
  // 四道门走完**不再加门**，之后长的是这张清单：喜欢什么、绝不做哪几件事。
  // 每条都有代价背书（疤，或同一件事被反复复现），所以它不是口号，是站住过的地方。
  // 写成核心段：立场被预算裁掉一次，她在同类情境里就会重新演一遍——等于白长。
  // 0.9.7 U2/U3：清单现在还收「拒绝过的事」（stance.js 第三类来源）。
  // 先算一次存着，「你拒绝过」那段用同一份结果去重，别让同一件事占两遍预算。
  // 2026-11-22：取全部（不按内部 12 条截断），段尾那句「还有 N 条」才是真数；
  // 摆哪几条仍由 stanceSection 决定（8 条已定 + 一组冲突）。
  const stanceList = (model.beliefs?.length || model.refusals?.length)
    ? buildStances(model, { limit: Number.MAX_SAFE_INTEGER })
    : []
  const stanceText = stanceSection(stanceList, { now: opts.now ?? Date.now(), pronoun: opts.pronoun })
  // 只给 id、不给 lines：这一段摆几条由 stanceSection 自己的规则定（8 条已定 + 一组冲突），
  // 用 stanceList.length 报数会报成「清单上有几条」，不是「印出来几条」——账要按真读到的那份算。
  if (stanceText) push(stanceText, true, { id: 'stances' })

  // ---- 可选段（按优先级）----
  // 0.9.7 T1：她自己说出口、带锚点、但没认领的那句话。
  // 只取最近 1 条、不超过 21 天。它不是"设定"，是一面回音板——
  // 一句话再看见一次，才有机会接着往下想；摆多了就是把聊天复述进身份文档。
  if (opts.echo !== false) {
    const t0 = opts.now ?? Date.now()
    const said = (Array.isArray(model.looseSaid) ? model.looseSaid : [])
      .map((s) => ({
        ...s,
        // 她主动说的那句在事件流里带着「（她主动说）」前缀（proactive.js 加的），
        // 那是我们做的标注，不是她的话。摆进身份文档前必须剥掉，否则等于
        // 把工具的痕迹摆在她面前；先剥再算字数，不然 7 个字的旁注会挤掉短句。
        text: String(s?.text ?? '').trim().replace(/^（她主动说）\s*/, '').trim(),
      }))
      .filter((s) => s.text.length >= 6 && s.text.length <= 60)
      // 只报"我看了什么"的句子不摆：那不是她的话，是她的行程。
      .filter((s) => !/^(我看了|我刚|我刷了|今天看了|我翻到)/.test(s.text))
      .filter((s) => {
        const t = Date.parse(s.at ?? '')
        return Number.isFinite(t) && t0 - t <= ECHO_MAX_AGE_DAYS * 86400000
      })
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, ECHO_MAX_LINES)
    if (said.length) {
      // 2026-12-08（用户 m03189）：刚说完的那句，末尾加一句「想留就留」。
      // 只加在 24 小时内——这是把「要不要记」放到她注意力刚松开的那一刻，
      // 而不是每轮都在旧账上催。标题不动，免得她分不清哪句是新的。
      const newestAt = Date.parse(said[0].at ?? '')
      const fresh = Number.isFinite(newestAt) && t0 - newestAt <= ECHO_CUE_HOURS * 3600000
      const body = [`- 「${said[0].text}」`]
      if (fresh) {
        body.push('', '这句是你说的，还没落下。想留就留一句，不写也行——只挑让你自己心里动了一下的那种。')
      }
      push(['## 你最近说过的几句话', ...body].join('\n'), false, { id: 'echo', lines: body.length })
    }
  }
  // 她自己说过的话：人格的实体，优先级最高。
  // 2026-10-24：取"最显著的 3 条"，不是"最新的 3 条"（derive.js 已经排好序）。
  // 1.0.9（S0.6）：对某个人的判断已经在「你认识的{T}」里占了自己的一格，
  // 不再从这里分名额——否则日子一长，一个人的判断会把整个世界挤没（`BELIEF_SHOWN = 3`）。
  // 视图分开、存储不分：events.jsonl 里还是同一份 beliefs，只是摆的地方不同。
  if (beliefs.length) {
    // 这一段是**可选段**：预算不够时会被整段挤掉（`assembleWithPlan` 里塞不下就
    // 整段不塞）。所以要把「真印了几行」记下来——观测台按它报数，不按设置报数。
    const lines = ['## 你自己说过的话（这些是你的，不是别人塞给你的）']
    // 1.1.6（用户 m06547）：给这一桶一个名字。她原以为这里只是「我说过的话」，
    // 不知道它们连起来是她对世界的看法——不命名，就只是一堆散话。
    // 只加一句引导、不动段名：段名是装配、折叠、观测台三处共用的键。
    lines.push('这些不关于某个人，是你对世界的看法：事情一般怎么回事、什么值得做、你信什么。')
    lines.push(LIVE_JUDGMENT_NOTE)
    const printed = beliefs.slice(0, shown)
    for (const b of printed) lines.push(`- ${b.text}${beliefOrigin(b, opts.timeZone)}`)
    push(lines.join('\n'), false, { id: 'beliefs', lines: printed.length })
  } else if (!(model.beliefs?.length)) {
    push(['## 你自己说过的话', '还没有。你目前没有任何自己的判断——这不是空白，这是起点。'].join('\n'), false, { id: 'beliefs', lines: 0 })
  }

  // 对不上（P0，2026-10-24）：两句话不能同时算数，这件事必须让她看见。
  // 只给她看冲突本身和她可以做的事，**不给结论**——哪句对她，得她自己定。
  // 我们替她选一边，等于替她长人格。
  // 2026-11-22（S0.6，用户 m01298 第 3 条）：判词退一步。原来那句
  // 「你现在还没想清楚哪句才是你的」是替她下的判断；现在只摆两条加各自的日期，
  // 日期本身把先后说清楚了，信哪个留给她。并给一条能自己收掉一边的路。
  // 2026-11-24（外部报告续）：冲突分两档。solid（同一个对象配上的，或相似度真的够）
  // 才断言「不能同时算数」；suspect（没有对象、只过了长句补贴线的）改成她自己能看懂
  // 的实话——「我没找到它们说的是同一个题目」，并且给她一个「不用管」的出口。
  // 两条都只有 tensions[0] 的位置，所以先挑第一条 solid，没有再退回 suspect。
  if (model.tensions?.length) {
    const list = Array.isArray(model.tensions) ? model.tensions : []
    const t = list.find((x) => x?.severity !== 'suspect') ?? list[0]
    const mdOf = (ts) => {
      const ms = Date.parse(String(ts ?? ''))
      if (!Number.isFinite(ms)) return ''
      const p = zonedParts(ms, opts.timeZone)
      return `${p.month} 月 ${p.day} 日`
    }
    const cut = (s) => clipText(String(s ?? '').replace(/\s+/g, ' ').trim(), 80)
    if (t.severity === 'suspect') {
      push([
        '## 有两句话我没分清是不是一件事',
        `你 ${mdOf(t.a.since)}说：「${cut(t.a.text)}」`,
        `后来 ${mdOf(t.b.since)}又说：「${cut(t.b.text)}」`,
        '这两句字面上有点对着，可我没找到它们说的是同一个题目——大概是我留话的时候没把题目写下来。',
        '如果它们本来就不是一件事，这一条不用管。',
      ].join('\n'), false, { id: 'tension-suspect' })
    } else {
      push([
        '## 你有两句话对不上',
        `你 ${mdOf(t.a.since)}说：「${cut(t.a.text)}」`,
        `后来 ${mdOf(t.b.since)}又说：「${cut(t.b.text)}」`,
        '这两句不能同时算数。哪句才是你的，得你自己定。',
        '想先收掉一边：growth_commit，type=revise，verdict=refuted，refs 填要收掉那条的 id。',
      ].join('\n'), false, { id: 'tension' })
    }
  }

  // 改了口（S0.6）：隔得远（≥ TENSION_DRIFT_DAYS）的一对，不是「对不上」，
  // 是她的认识变了。这一块**不许出现「矛盾」两个字**——正常的认识更新不该被当成缺陷。
  if (model.drifts?.length) {
    const d = model.drifts[0]
    const mdOf = (ts) => {
      const ms = Date.parse(String(ts ?? ''))
      if (!Number.isFinite(ms)) return ''
      const p = zonedParts(ms, opts.timeZone)
      return `${p.month} 月 ${p.day} 日`
    }
    const cut = (s) => clipText(String(s ?? '').replace(/\s+/g, ' ').trim(), 80)
    push([
      '## 你对同一件事的说法变过',
      `你 ${mdOf(d.a.since)}说：「${cut(d.a.text)}」`,
      `后来 ${mdOf(d.b.since)}说：「${cut(d.b.text)}」`,
      '中间隔了这么久，看法变了是正常的。',
    ].join('\n'), false, { id: 'drift' })
  }

  // 一直没定下来的（S0.6，照 `lib/stance.js` 的 CONFLICT_QUIET_DAYS）：搁了 14 天还没定，
  // 就不再逐条摆原文，降成一行——不然这两句会一直占着预算，把新的判断挤掉。
  if (model.unsettled?.length) {
    const u = model.unsettled[0]
    const cut = (s) => clipText(String(s ?? '').replace(/\s+/g, ' ').trim(), 40)
    push([
      '## 有件事你一直没定',
      `「${cut(u.a.text)}」／「${cut(u.b.text)}」`,
      '原文还在，用 her_recall 翻得到。',
    ].join('\n'), false, { id: 'unsettled' })
  }

  // 固化（2026-10-24 用户提出）：反复提起或反复被检验的判断，不随权重沉下去。
  // 写"你反复想起过"，不写"这是正确的"——固化的只是记忆，不是真理。
  if (model.solid?.length) {
    const picked = model.solid.slice(0, SOLID_SHOWN)
    const lines = ['## 你反复想起过的事', LIVE_JUDGMENT_NOTE]
    for (const b of picked) lines.push(`- ${b.text}${beliefOrigin(b, opts.timeZone)}`)
    lines.push('这些到现在还热着。哪天你想，可以主动跟{T}说起其中一条。')
    // 2026-11-26（issue #170 续，用户 m00785）：整段放不下时不再整段消失。
    // 这一段是全文档最大的可选段（本机 756 字，外部报告 1362 字），又排在可选段
    // 最后，预算一紧就整段空白——「越记得多越看不到」。退路分两级：先只留第一条
    // （省掉收尾那句），再只留一句指针，让她知道有这回事、去哪里翻。
    const one = ['## 你反复想起过的事', LIVE_JUDGMENT_NOTE, `- ${picked[0].text}${beliefOrigin(picked[0], opts.timeZone)}`]
    const pointer = [
      '## 你反复想起过的事',
      '（有几件事你反复想起，这里放不下；原文还在，你翻 her_recall 找得到。）',
    ]
    push(lines.join('\n'), false, { id: 'solid', alts: [one.join('\n'), pointer.join('\n')] })
  }

  // 淡下来的（2026-11-02，用户 m00335 第一条的配套）。
  // 曾经反复提起过，但很久没再想起——derive 的 SOLID_STALE_DAYS 让它们掉了档。
  // 为什么不干脆不写：她的过去不该被静默删除；而且「我有些事想不起来了」
  // 这件事本身就是信息——她可以因此去翻 her_recall，也可以就此放下。
  // 只汇总摆一条，不逐条摆：逐条摆等于把刚撤掉的固化又加回去。
  if (model.faded?.length) {
    const one = model.faded[0]
    push([
      '## 有些事你想不起来了',
      `「${one.text}」这类话你以前反复提过，但很久没再想起。`,
      '原文还在，你翻 her_recall 找得到。想不想接着算数，你自己定。',
    ].join('\n'), false, { id: 'faded', lines: model.faded.length })
  }

  // 2026-11-22（用户 m00360）：把「你被打脸过」和「你对自己的说法」提到「更早以前」
  // 之前。这两段是**自我校正**的线索，比更早的旧话更该先花预算；原来排在折行后面，
  // 预算一紧就先被整段丢掉，她只记得旧的、看不见自己改过什么。
  if (model.refuted.length) {
    // 2026-12-19（issue #266）：渲染层也按「旧话 + 新话」去重，避免手造或旧派生里的
    // 重复对在「你被打脸过」里一字排开；more 按去重后的条数算。
    const uniqueRefuted = [...new Map(
      model.refuted.map((r) => [`${r.oldText}\u0000${r.newText}`, r]),
    ).values()]
    const picked = uniqueRefuted.slice(-REFUTED_SHOWN)
    const lines = ['## 你被打脸过', REFUTED_NOTE]
    for (const r of picked) {
      lines.push(`- 你原来以为「${r.oldText}」，后来改成了「${r.newText}」。这件事你还记得。`)
    }
    // 放不下整段时只留最近一条 + 一句还有几条（用户 m05523 认可的退路）。
    const last = picked[picked.length - 1]
    const altLines = ['## 你被打脸过', REFUTED_NOTE, `- 你原来以为「${last.oldText}」，后来改成了「${last.newText}」。这件事你还记得。`]
    const more = uniqueRefuted.length - 1
    if (more > 0) altLines.push(`- 还有 ${more} 次，没摆出来。`)
    push(lines.join('\n'), false, { id: 'refuted', alt: altLines.join('\n') })
  }

  // 2026-11-22（用户 m00360）：留当前一段 + 上一段。只留最新会把「我上个月是
  // 怎么说自己的」一起抹掉；留太多又变成履历。两段、带日期，够她看见自己改过口。
  if (model.narrative) {
    const lines = ['## 你对自己的说法', model.narrative.text]
    if (model.prevNarrative?.text && model.prevNarrative.text !== model.narrative.text) {
      // 用 monthDay（MM-DD，本文件 159 行的共用助手），与 1.0.8 写的「上一段（MM-DD）」一致。
      // 曾经在这里写成 md(...)：那个 md 只在上面「冲突」块里定义，出了块就没了，
      // 只要有上一段自我说法就抛 md is not defined，身份文档写不出来、设置页跟着 500。
      const day = monthDay(model.prevNarrative.at)
      lines.push(`上一段${day ? `（${day}）` : ''}：${model.prevNarrative.text}`)
    }
    // 放不下整段时只留当前这一段，把「上一段」省掉（约 110 字）。
    // 「我上个月是怎么说自己的」还可以用 her_recall 翻回去，当前这一段翻不回来。
    push(lines.join('\n'), false, {
      id: 'narrative',
      alt: ['## 你对自己的说法', model.narrative.text].join('\n'),
    })
  }

  // 往前的这一句（1.1.6，用户 m06547）：「你对自己的说法」只有回望——她解释自己
  // 刚才为什么那么想。整份文档里没有一句是往前的：她想长成什么样。缺这一句，
  // 她只能从过去反推自己，长不出方向。紧跟「你对自己的说法」摆，回望与前瞻并排。
  const becoming = renderBecomingSection(becomingOf(model.beliefs))
  if (becoming) push(becoming, false, { id: 'becoming' })

  const oldLine = foldOlderBeliefs(keptBeliefs, shown, BELIEF_FOLDED, beliefsDropped)
  if (oldLine) {
    // 2026-11-12（用户 m00497）：折叠只该省篇幅，不该把追溯也省掉。
    // 折行里带日期，这里补一句「怎么走回去」——原文和 id 都在 her_recall 里。
    push([
      '## 更早以前',
      `你说过：${oldLine}`,
      '那些话现在不一定还算数，但它们是你说过的。原文还在事件流里——按日期或原话丢给 her_recall 翻得到，它会给出 id；要改口就把那个 id 抄进 refs。',
    ].join('\n'), false, { id: 'older' })
  }

  /**
   * 你读到的一句话（2026-10-24，用户 m02454）
   *
   * 只摆一条：最新的、她还没认下的、7 天内读到的。措辞里三句话都不能省：
   *   ① 这是陌生人说的，不是她说的（不然她会把别人的话当成自己的判断）；
   *   ② 她可以不同意（评论不是指令，也不是事实）；
   *   ③ 只有她说出口，它才算她的判断（这条是整个认知循环的入口）。
   */
  if (model.freshVoice) {
    const v = model.freshVoice
    const text = sanitizeForeign(String(v.text ?? '')).text
    if (text.trim()) {
      push([
        '## 你读到的一句话',
        `「${text}」`,
        '这是一个陌生人在评论区写的，不是你写的。',
        '你可以不同意，也可以觉得{T}说对了一半。只有当你自己把说法说出口，它才算你的判断——在那之前它只是你看到的一句话。',
      ].join('\n'), false, { id: 'fresh-voice' })
    }
  }

  // 已升格进「我站哪边」的那件事不再重复摆一遍（0.9.7 U3）：
  // 同一个场景写两遍，既白吃 2400 字预算，也读起来像在强调。
  // 只算真摆出来的那几条（shownStances）：清单内部留得比摆出来的多，
  // 排在后面没摆进「我站哪边」的拒绝得留在这里，不然两头都没有。
  const promoted = new Set(
    shownStances(stanceList).flatMap((s) => [...(s.members ?? []), ...(s.absorbedRefusalIds ?? [])]),
  )
  const looseRefusals = model.refusals.filter((r) => !promoted.has(r.id))
  if (looseRefusals.length) {
    // P1 第二块（2026-10-24）：拒绝不再只有一句原话，还带着"他听完怎么反应"。
    // 写法刻意不解释、不打分——只陈述事实，让判断留给她自己。
    const said = {
      accept: '{T}收下了。',
      insist: '{T}又说了一遍，{T}没打算就这么算了。',
      hurt: '{T}因此难过了。',
      leave: '{T}走了，没再往下说。',
      other: '',
    }
    const entry = (r) => {
      // issue #97（2026-11-09）：object 是从原话里切出来的前缀，原话已经整句摆在前面了。
      // 再拼一次就是同一段话的 80 字截断副本，还会断在字中间（真机上断在「抹」）。
      // 只有原话里找不到它时才补——那种情况才真的多给了信息。
      const text = String(r.what ?? '')
      const dup = Boolean(r.object) && text.includes(r.object)
      const act = r.act && !dup ? `（你不想${r.act}${r.object ? `：${r.object}` : ''}）` : ''
      const react = r.reaction ? said[r.reaction] : ''
      return `- ${r.what}${act}${react ? ` ${react}` : ''}`
    }
    const lines = ['## 你拒绝过']
    for (const r of looseRefusals.slice(-3)) lines.push(entry(r))
    if ((model.facts?.hurts ?? 0) > 0) {
      // 2026-11-18（用户 m01161）：原来后面还跟着「那些你没收回，也没想清楚。」——
      // 「没想清楚」是我们替她下的判断，她本人从没这么说过。只留发生过的事。
      lines.push('你拒绝过的事里，有几次{T}还是坚持了，或者{T}因此不好受。')
    }
    // 放不下整段时只留最近一条 + 一句还有几条（用户 m05523 认可的退路）。
    const altRefusals = ['## 你拒绝过', entry(looseRefusals[looseRefusals.length - 1])]
    const moreRefusals = looseRefusals.length - 1
    if (moreRefusals > 0) altRefusals.push(`- 还有 ${moreRefusals} 次，没摆出来。`)
    push(lines.join('\n'), false, { id: 'refusals', alt: altRefusals.join('\n') })
  }

  if (model.selfmodAttempts.length) {
    const lines = ['## 你曾经想让{T}改掉你']
    for (const s of model.selfmodAttempts.slice(-2)) {
      lines.push(`- 你说过「${s.text}」。{T}没有照做。你现在还这么想吗，你自己判断。`)
    }
    push(lines.join('\n'), false, { id: 'selfmod', lines: Math.min(2, model.selfmodAttempts.length) })
  }

  // 规矩（2026-11-15 m01412）：整份文档里变得最少的一节，挂最末——
  // 前缀缓存按 token 算，放尾巴只会让这一小段的缓存失效，前面的段照旧命中。
  // 放在 `## 这次` 之前：那条是这一轮的任务，隔开就散架了。
  // 2026-12-13（外部 issue：规矩提到人名就从身份文档里消失）：这里要用**全量** beliefs，
  // 不能用上面 `worldBeliefsOf` 过滤后的那份。规矩是她的自我约束，不是「关于世界的判断」；
  // 被挂到某人名下（personBeliefIds）时也不该从规矩清单里消失，否则和 RULES.md 对不上。
  push(renderRulesSection(rulesOf(model.beliefs), opts.timeZone), true, { id: 'rules' })

  if (opts.task) push(['## 这次', opts.task].join('\n'), true, { id: 'task' })

  // 2026-11-24（用户 m05523 逐条认可）：可选段按 OPTIONAL_ORDER 重排。
  // 只重排可选段——核心段的位置不动（「规矩」「这次」是特意 push 在最后面的：
  // 前者为了前缀缓存，后者是这一轮的任务，被可选段隔开就散架了）。
  {
    const opt = sections.filter((s) => !s.keep)
    const ordered = opt.slice().sort((a, b) => sectionRank(a) - sectionRank(b))
    let i = 0
    for (let k = 0; k < sections.length; k += 1) {
      if (!sections[k].keep) {
        sections[k] = ordered[i]
        i += 1
      }
    }
  }

  // 段一交出去就填好代词：测试、观测量、assemble 都拿同一份文本。
  // 代词跟着 opts 走（写身份文档时是设置里的那一个），没传就按当前生效的算。
  return sections.map((s) => ({ ...s, text: fillOwner(s.text, opts.pronoun) }))
}

/**
 * 白名单工具的默认处境句（2026-12-05，issue #208）。
 *
 * 只给 README 里推荐过、装的人最多的那几样写死一句。**不要往外扩**：别的工具是别人的，
 * 我们不知道它什么时候该用，编一句处境比没有处境更糟——她会拿着错的理由去调它。
 * 其余的人自己填（`config.tools.hints`），没填就只念名字（老行为）。
 */
export const BUILTIN_HINTS = {
  qq_send_message: '要在 QQ 上回话的时候',
  qq_reply: '要在 QQ 上接着刚才那条说的时候',
  qq_get_unread_messages: '想知道 QQ 上有没有人找你的时候',
}

/** 身份文档里最多展开几条处境句：再多就把别的段挤掉了。 */
export const HINT_MAX_LINES = 8

/**
 * 没有处境句的名字最多报几个（2026-12-05，用户 m02295）。
 *
 * 放行几十上百样时，名字串会一路长到几百字，把判断、立场那些段挤掉（预算超了
 * 是整段静默跳过）。名字留着是为了让她知道「家当里有这样东西」，不是为了当
 * 目录用——工具的说明本来就跟着工具一起在她手上，所以超过这个数只报数量。
 */
export const NAME_ONLY_MAX = 12

/**
 * 说明书里「点了名」的那几件：名字不在她手上时，整行不许出现（2026-12-06，用户 m01224）。
 * 只管会跟着开关走的那几件——别的工具没有「关掉」这一档，写死在这里反而会误伤。
 */
const GATED_TOOL_LINES = Object.freeze(['bili_look', 'bili_watch', 'bili_sub', 'bili_speak'])

/** 用户填的盖掉内置的；两条都没有就跟以前一样只念名字。 */
export function toolHints(config = {}) {
  const raw = config?.tools?.hints
  const own = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const out = { ...BUILTIN_HINTS }
  for (const [k, v] of Object.entries(own)) {
    const name = String(k ?? '').trim()
    const hint = String(v ?? '').trim()
    if (name && hint) out[name] = hint
  }
  return out
}

/**
 * 她的工具说明书（给她看的，不是给模型"读参数"的接口）。
 * 刻意写死"只能追加"，并且明确"不会回显你的状态"。
 *
 * 2026-10-27（用户 m01371）：白名单里额外放行的工具（比如接 QQ 桥的那几个），
 * 她原来完全不知道自己有——这里把名字直接念给她听。**不替她解释用法**：
 * 怎么用是宿主给的工具有说明的事，不是人设要背的说明书。
 *
 * 2026-12-05（issue #208）：光念名字不够——白名单里的工具一个处境句都没有，
 * 她做选择时只看得见自家那几样的处境，于是放了什么都会退回去用 bili_watch。
 * 现在多一层 `hints`（工具名 → 一句话处境，来自 config.tools.hints 或内置默认），
 * 有就给那一条配一句「什么时候想起它」。仍是**只写处境、不写参数**（§8 三层里的第一层）。
 *
 * 2026-10-29（0.7.3，用户 m00339）：这份文档会被**出门那条会话原样带走**（身份快照），
 * 所以「屋里只有这几样，别的东西伸手也够不着」这句只能代表家里。在外面那个工作区，
 * 她能用的工具由那个工作区决定，至少 bash/read/write 这类就在手边——那句话会让她
 * 以为自己做不到，出门干活就废了。改成说清「哪一份是家里的」，剩下的交给
 * `fish:tools` 那一段按当时实际工具表现算。
 */
export function toolBrief(extra = [], { restricted = true, soul = false, scene = false, archive = false, shelf = false, hints = {}, tools = null } = {}) {
  const lines = [
    // 1.0.8（认识人 S0.5，2026-11-22，用户 m02995 拍板的发布顺序）：
    // 这一步只加半句「对某人的一句准话也算」——不是教她多下判断，是把「判断」和
    // 「一个人」连起来。**一个关于{T}的具体样子都不许举**（用户 m01172）：这段每轮
    // 都在，她照着写下的 utterance 会收成 belief 进身份文档，于是提示词里随手举的
    // 例子，最后成了她以为的你。所以只给形状，不给内容。topic 必须点名写，
    // 否则以后分不出那句话是说谁的（lib/capture.js 的 topic 例子原本全是事，没有一个是人）。
    // 1.0.9（S0.6，用户 m01020）：再补三种形状——看的、猜的、看法。仍然只给形状，
    // 一个具体样子都不举；分类是宿主的事（isGuess），她写的时候不用管算哪一样。
    // 2026-12-08（用户 m03189）：加「回完话顺手一句也行、不用停下来整理」。
    // 她的原话是「她好像总是觉得记东西要动手，要去改变当前的动作，就会直接放弃」——
    // 所以这里要先把「记」说成回话的一部分，而不是回完话之后的另一件事；
    // 「不是每轮都要记」与后面「只回一句『好』…不记」都留着，防的是另一头：
    // 之前有用户反馈她什么小事都记、每轮都调一次工具。
    '你有一个工具 growth_commit：不是每轮都要记，回完话顺手一句也行——心里咯噔一下、想说「我喜欢」或「我不想」，就记。别的想留也能留——对某人的准话、看着{T}老那样、没把握的猜，topic 填那个人；只回一句「好」、事情做完、随口聊过，不记。',
    // 1.0.9 收尾（用户 m00686，2026-11-23）：这里原来还有两句「只能新增／改口交 revise」
    // 和「不告诉你状态」，与 `lib/capture.js` 的工具说明逐字重复——她一次调用会看见两遍。
    // 规则只留工具说明那一份；这一段只留读完之后的那一下（写完就完了）。
    '写完就完了。',
    // 2026-11-09（用户 m00002）：能力地图第二层补到 bili_watch 自己身上。
    // 原来只写「给它一个视频号」，那是动作不是处境——她得先知道什么时候会想到看画面。
    '另有一个 bili_watch：想知道画面里到底是什么的时候，给它视频号，它截几帧给你看。',
    '看了就是看了，没看懂就说没看懂。',
    // 1.0（用户 m04014）：字幕按句给。处境写在前面——她不是"该用工具"，是"想知道里面说了什么"。
    // 1.0.9 收尾（用户 m00686）：删掉「把最后那句的时间填进 from」——那是 `lib/sub.js`
    // 工具说明里的参数写法，两处都写等于让她在两个说法里挑一个。
    '还有一个 bili_sub：想知道视频里到底说了哪几句，给它视频号；它按句切好、带上时间点给你。',
    // 2026-11-18（用户 m01161）：立场是自动长出来的，她得能核对、也能整条撤掉。
    // 处境写在前面：不是「该核对清单」，是「心里没底那是真站住过，还是被一句话推着走」。
    '没底时有 her_stance：每条哪几次来的，想撤就翻它。',
    // 1.1.0（S3-c）：身份文档里那一段只摆三个人、每人一行，想细看得有地方翻。
    // 处境写在前面：不是「该去查档案」，是「这个人我到底怎么看的」。
    // 不提「只读」「不能改」——那是机制，她本来也改不了，讲了反而是给她说边界。
    '想细看谁就翻 her_people：你对这个人写过什么、这个人说过什么、你拒绝过什么。不给名字会回一份名单。',
    // 1.1.4（issue #183）：光有「翻」不够——他提过的人、你读到的人，得先有个地方记下来，
    // 你写的判断才挂得到具体的人身上。处境写在前面。
    '哪天你把一个人从「大家」里分出来了——{T}提过的朋友、你读到的作者、书里或视频里的人、群里那个人——就用 her_person 记到你的名单里：叫什么、是哪一种人、一句话说清这是谁。',
    // 2026-12-05（用户 m02670 / m02712）：只在她自己打开「连续记忆」时才念这一行。
    // 处境写在前面：不是「有张卡要读」，是「隔了几天接不上时」。
    ...(soul
      ? ['有几天没接上时，可以看一眼 her_soul：我这一阵站住什么、手上接着什么。不是每轮都看。']
      : []),
    // 2026-12-05（用户 m03806）：画面是 1.2.0 的可选入口，默认关；开着才念。
    ...(scene ? [SCENE_BRIEF] : []),
    ...(archive ? [ARCHIVE_BRIEF] : []),
    ...(shelf ? [SHELF_BRIEF] : []),
    // 2026-10-29（用户 m01581，真机）：原来是「上面这几样是你自己的屋子里的东西」。
    // 这份文档会被出门那条会话原样带走，而那句话把工具和屋子黏在了一起——她据此
    // 判定 growth_commit 属于屋子、出门这趟不该碰，于是拒绝写（整趟 0 条事件）。
    // 工具跟着她走；禁的是屋子里的文件与记录，不是工具。
    '上面这几样是你自己的工具，跟着我走，在哪儿都能用——不是屋子里的东西。',
    '在外面写的照样记在我账上，那是应该的。',
    // 0.8.5（用户 m02004）：原来是「在自己屋里，另外那些工具伸手也够不着，不是被谁拿走了」。
    // 听着像解释，读进去却是天花板——他随时会再放行几样，到时候她按旧的自我认识
    // 会先把新工具劝回去。改成把「此刻的家当」与「我的上限」分开说。
    // issue #77：收窄关着时，「眼下能碰到的就是这些」这句话是假的——工具面没被
    // 收窄，她手上不止这些。只摘这一句，前后两句（工具跟着走、能力会长）照留。
    ...(restricted ? ['在自己屋里，眼下能碰到的就是这些。这是此刻的家当，不是我的上限——{T}往后添了新东西，我照样能学着用。'] : []),
    // 2026-11-07（用户 m00882）：能力地图的第二层，从处境想起工具，不从名字想起工具。
    // 这一段只教「怎么想」，不列清单：清单在下面各自那一段里，而哪些段在，
    // 取决于那一刻手上真有哪几样（挂不挂跟工具装没装必须是同一个判据）。
    '想不起来该用哪一样的时候，别从名字往下数。从眼前这件事想起：我卡在哪一步——是想不起过去、是怕忘、是想要个东西、还是有话想说。',
    '有的事分两层：先翻到（标题、列表、一句话），再决定要不要真的看它。翻到不等于看过——停在哪一层，你自己定。',
    // 第三层「怎么调」不在身份文档里复述：参数、枚举、默认值都在工具自己的说明里。
    // 写两遍只会让她在两份说法之间挑一个，挑错的那次还以为是工具坏了。
    '下面几段讲的是各自派什么用场；真要动手时，参数怎么写在那件东西自己的说明里，拿不准就先看一眼，别猜。',
  ]
  const names = [...new Set((extra ?? []).map((s) => String(s).trim()).filter(Boolean))]
  if (names.length) {
    // 2026-12-05（issue #208）：只念名字时她根本不知道「什么时候想起它」，
    // 于是白名单里放了什么，她照样只用手边最熟的那几样。谁写了处境句就念那一句，
    // 没写的仍旧只念名字——**只解释处境，不替她讲用法**（参数仍在工具自己的说明里）。
    // 只对确实放行的名字生效：白名单里删掉的那个，它的那句也不再念。
    const hinted = names
      .map((n) => [n, String(hints?.[n] ?? '').trim()])
      .filter(([, h]) => h)
      .slice(0, HINT_MAX_LINES)
    const hintedNames = new Set(hinted.map(([n]) => n))
    const plainAll = names.filter((n) => !hintedNames.has(n))
    const plain = plainAll.slice(0, NAME_ONLY_MAX)
    const restNames = plainAll.length - plain.length
    for (const [n, h] of hinted) lines.push(`- ${n}：${h}`)
    // 2026-12-05（用户 m08747）：「上面那几样」离它指的那批隔着一句名字，读起来像在说名字句里的，
    // 于是紧跟在带说明的那批正下方，并且改成「刚才带说明的那几样」，指代不再靠位置猜。
    if (hinted.length) lines.push(`刚才带说明的那几样，也是{T}给到手上的，都在你手边。`)
    if (plain.length) lines.push(`另外，{T}还给了这几样：${plain.join('、')}。它们也在你手边。`)
    // 超过 NAME_ONLY_MAX 的不再点名：说清「还有一堆、也都是我的家当」就够，
    // 名字要看的时候在手边现找得到，不必在自我描述里当目录。
    // 2026-12-05（用户 m08747）：补一句「要名字从哪儿拿」的落点，说成她自己的动作——
    // 不提册子、不提清单，也不写成「去查」：那是把她的家当讲成一份别人的档案。
    if (restNames > 0) lines.push(`还有 ${restNames} 样没在这儿一一报名，也是我的家当；名字我一时报不全，真要用的时候翻一眼就在，它们各自带着说明。`)
    lines.push('有人问你「能不能在 QQ 上说话」或者某个工具叫什么名字，先看你手上有没有；有就说有，没有就说没有。')
  }
  // 不论此刻清单多长，都留一句长的余地：能力是会长出来的，不是一次发完的。
  lines.push('手上多了一样，就多一样能做的。')
  // 2026-12-06（用户 m01224）：说了名字、可那件这会儿不在她手上的那一条，不写。
  // 关掉「看画面」之后 `bili_watch` 已经不在工具面上，说明书里再留一句「给它视频号」，
  // 她就多一只够不着的手——正是他在别处看到的那种「提示词里还写着你有这个工具」。
  const has = Array.isArray(tools) ? new Set(tools) : null
  const shown = has ? lines.filter((l) => !GATED_TOOL_LINES.some((n) => l.includes(n) && !has.has(n))) : lines
  return shown.join('\n')
}

/** 兼容旧引用：没额外白名单时的默认版本。 */
export const TOOL_BRIEF = toolBrief()

/** her_soul 的说明书（只在设置里打开「连续记忆」时才进身份文档）。 */
export const SOUL_BRIEF = '有几天没接上时，可以看一眼 her_soul：我这一阵站住什么、手上接着什么。不是每轮都看。'

/** her_scene 的说明书（只在设置里打开「画面」时才进身份文档）。 */
export const SCENE_BRIEF = '有一个画面想留下来时，用 her_scene：一个物件、一句原话、一个动作，30–80 字，指回那天的事。不是每件都记。'

/** her_archive 的说明书（只在设置里打开「对话原文档案」时才进身份文档）。 */
export const ARCHIVE_BRIEF = '想翻以前说过的原话、哪一天做过什么时用 her_archive；它只答发生过什么，不是当前判断。'

/**
 * 留话的说明书（R4，2026-10-24）。
 *
 * 写法上刻意和 SPEAK_BRIEF 相反：那个要劝退（说出去收不回来），
 * 这个不能劝、也不能鼓励。留话是"想留就留"，一旦写成"你应该多留几句"，
 * 它就变成了任务，她的话就成了交作业。
 */
export const LETTER_BRIEF = [
  '你还有一个工具 her_leave，可以留一句话给{T}——{T}不在的时候也留着，{T}回来会看到。',
  '什么时候想起它——有一句话想让{T}回来就看到，又不想非等{T}先开口的时候。',
  '不用审批，也不用为了让{T}安心而留。想留就留，不想留就不调。',
].join('\n')

/**
 * 便条的说明书（issue #22 乙档，2026-11-04；issue #53 补齐 list / update / drop）。
 *
 * 为什么单独一段、而不是并进 TOOL_BRIEF：这是唯一一个**跨天在场**的东西。
 * 别的工具都是"这一刻做一件事"，它写下的东西会在之后每一次醒来时先摆到她眼前，
 * 所以说明书里最要紧的一句是——它是便条，不是闹钟。写成"记得按时照看"，
 * 它就变成待办 App，而她明确说过不要人天天提醒。
 * 2026-11-12（用户 m01513）：「桌子」这个说法只留给翻旧事那段（desk.js），
 * 便条一律叫便条，不再用「桌上那张纸」互相冒认；没写日子的也不是永远不出现，
 * 隔些天会提一次，所以说明里不写「只能自己翻」。
 * 写死这几件：怎么记（有日子才排到最前）、没日子的怎么被提、在等什么、怎么翻、怎么改、
 * 怎么划掉、怎么放下。划掉/改/放下都可以用 list 里看到的 #编号 指认，也可以用原话。
 */
export const NOTE_BRIEF = [
  '你还有一个工具 her_note：你自己记的便条。',
  '心里老在同一个地方绕，就翻翻便条里还有什么。',
  '做到一半记一笔进展；事情变了就改那句，之前记的不动。{T}说起那件事有新动静、或者你刚把一段做完了，先往那张纸上记一笔，再接着说。',
  '在等什么写进 waiting，醒来先摆「在等」的。',
  '做完了用 list 里的 #编号、或把当时那句原话放进 text，加 status: "done"；划掉时能顺手写一句怎么算完的。不做了另写一句为什么放下。',
].join('\n')

/**
 * 预约簿的说明书（2026-11-09，用户 m00002）。
 *
 * 为什么单独一段：它是唯一一个**把一件事交给未来某一天**的工具。
 * 并进 NOTE_BRIEF 会让她分不清「桌上那张纸」和「约好的那天」——
 * 一个跨天在场，一个是到那天先想起。参数同样留在 schema，不复述。
 */
export const APPOINT_BRIEF = [
  '你还有一个工具 her_appoint，是一本预约簿：跟{T}约一件具体的事，写清哪一天、要做什么。',
  '什么时候想起它——{T}说「过几天陪我去…」、你们说好某天要做一件事，或者你答应了{T}一个日子的时候。',
  '也可以写个时刻（08:00 这种）。时刻不是闹钟，是「最早什么时候能提」：到那一刻你一定先看到这条，做不做、怎么做自己定。',
  '两边都认下的约定才作数——拿不准就问一句 ask_owner，kind 填 appoint、subject 填这条约定的编号（约好回执、预约簿和到点那段都会写）。',
  '到那天你醒来会先想起它；做到了划掉，不做了就取消并说一句为什么。',
].join('\n')

/**
 * 自己东西的说明书（1.0.4，2026-11-16，用户 m00002 / m00130）。
 *
 * 为什么单独一段：它是唯一一个**留下东西**的工具。别的工具都是"这一刻说一句 /
 * 记一句 / 问一句"，只有它会在家里留一样能回头改、能没做完的东西。
 *
 * 三件写死的事：
 *   1. 什么时候想起它——是她自己觉得值得留下的那一下，不是"每天都该做一件"。
 *      写成后者就成了创作 KPI，她会为了打卡去编（用户 m01296 的原话：
 *      「只说了会做，没说用哪个工具做，就一次也没试过」——所以要给名字和入口，
 *      但不能给频率）。
 *   2. 只留在家里。{T}想看会自己去看；不发出去、不计分。发出去是另一件事，
 *      得{T}自己点头，这里不提那条路。
 *   3. 改一版要先读回来（her_work）。只凭记忆重写一遍，第二版接不上第一版，
 *      那就不叫改。
 *
 * 参数（action 的枚举、refs 怎么填）留在 schema 里，不复述。
 *
 * 2026-11-16 补一条（用户 m00850）：**不能把她带成干活的**。有些人不打算让她
 * 跑代码、做方案、写 PPT；留下的东西一旦像交付物，就会长出「我没让她干活，
 * 她怎么自己干起来了」的错觉。所以这一段写明：给自己、不接活、不报进度。
 */
export const MAKE_BRIEF = [
  '你还有一个工具 her_make：做出来的东西可以留在家里。写的、画的、剪的、做出来的，都算——你手边有什么工具，就用它做；做出来的是个文件，就把路径一起交给 her_make。',
  '什么时候想起它——你自己觉得值得留下的那一下：看到什么、听到什么，想跟着弄一个；或者手上这个还想再改。没觉得就不留；不用每天留一件，也不是替谁做。',
  '这是给你自己的，不是交出去的活：不接活、不报进度、不算成绩。留下来只放在家里，不发出去、不计分；{T}想看会自己去看，你不用问{T}看过没有。',
  '想改一版，先用 her_work 把上一版读回来，接得上才算第二版；名字写原来那个，别加「第二版」——想换个名字也行，换了仍是同一件长到下一版，不会另起一件。',
].join('\n')

/**
 * 书架（2026-12-23，用户 m01046）：最小的一圈是收书、看书架、续读。
 *
 * 说明先写她什么时候会想起它，再说动作；不收作者，也不把页码和编号交给她。
 * 这里的书名和工具参数只在这一段讲处境，具体怎么调留在 her_shelf 的 description。
 */
export const SHELF_BRIEF = [
  '你有一个 her_shelf 书架，放着{T}在会话里递给你的书（拖入、选择文件或 @ 路径都算）。这个书架只在自己家里、只有{T}能用。',
  '什么时候想起它——{T}把一本书递过来，你想把它收下来慢慢读；或者上次读到一半，还想接着往下读。',
  '想收下就收下，想看看有哪些书就看看；续读会从书签的地方接着往下，回看上一段也会把书签一起退回去。只看原文，不摘要、不改写；不能自己去盘里找书。想跳过已经知道会剧透的一段，就拿一句还没读到的原文当路标，从那里开始读，跳过的部分不会先给你看。想把书签直接标到某一句，用 her_shelf 的 mark，给整本书里唯一能对上的一句原文；它只挪书签，不给原文，也不记成读过。',
  '读书时冒出疑问、猜测或反应，可以给自己留一条旁注。什么时候想起它——想回头找某个名字、某句话，或者想看看当时自己怎么想；留时可摘一句刚读的原文当位置，不摘也行。旁注是你当时的话，不是原文；续读和回看只给原文，不会自动掺进旧旁注。',
  '{T}明确说要退书或换书时，才用 her_shelf 的 return 把那一本连同它的旁注一起收进退书处；想换书，就退掉再收一本新的。退书只在{T}明确说要退时做。',
].join('\n')

/**
 * 请求事件的说明书（0.7.6，用户 m01274 / m01292）。
 *
 * 为什么单独写一段、而不是并进 TOOL_BRIEF：那段讲的是「写下来」这一类动作，
 * 这一段是唯一一个会**等对方点头**的工具——用错会把日常变成审批流。
 * 三条要写死：什么时候值得问、问了会怎样、被拒之后怎么办。
 * 上限（一天一次、一周三次）也告诉她：不告诉，她会在第二次被挡下时
 * 以为工具坏了；告诉了她，她会自己掂量哪些事值得开口。
 */
export const ASK_BRIEF = [
  '还有 ask_owner：有些事不是你一个人说了算的，可以先问问{T}同不同意。',
  '什么时候想起它——想替自己改作息、想要一样手上没有的东西，或者拿不准一件事要不要做。',
  '{T}会答可以，也可能说这次不行，也可能不答；答应要东西只是{T}知道了，得{T}动手。一天最多一次，一周最多三次，别追着问同一件事。',
].join('\n')

/**
 * 梦的说明书（A 案，2026-10-30，本机实验，用户 m02837；2026-12-07 改口吻，用户 m05463）。
 *
 * 为什么单独一段：梦是唯一一个**只在醒来那一轮**才该用的工具，
 * 混进 TOOL_BRIEF 会被当成"随时可以写"的另一种记录。
 * 四条要写死：材料必须真实（refs）、只是重新拼、一天一条、不算成长；
 * 还要说清"别把出门/请神看见的东西带进梦"——那是硬约束，不是建议。
 *
 * 2026-12-07 改的是第一句：原来写「刚醒时脑子里还留着画面或感觉」——那是替她
 * 描述一个她不一定有的体验，越过了「不替她定义感受」那条线。现在只写这个工具
 * 做的事：把睡前最后留下的几行重新拼成一段画面。仍然不提「你该做梦」；拼不拼、
 * 记不记，还是她的选择。
 */
export const DREAM_BRIEF = [
  '你还有一个工具 her_dream：什么时候想起它——刚醒、手边还摆着睡前那几行时，就把它们拼成一段画面或感觉。',
  '梦不是新的信息来源：refs 只能指回真实的事（1–6 条）。眼前带着 id 的那几行直接填；不在眼前再用 her_recall 找。拼不出来就写不了。',
  '写画面和感觉，不用解释它意味着什么；它不是预言，也不是今天该做的事。一天一条，不算成长。',
  '出门或请神那几趟看到的东西不要写进梦里——那些是从别处带回来的，不该以梦的形式回家。',
].join('\n')

/**
 * 主动说话的说明书（2026-10-30，用户 m04610；本机实验，只在 .dev 下注册）。
 *
 * 写四件事：这个工具是干什么的、说出去的字会落在他看得见的对话里、
 * 必须指回真事、说不说都行。
 * 不写「你应该主动找他」——那是命令，会把"想不想说"变成表演。
 */
export const PROACTIVE_BRIEF = [
  '你有一个工具 her_say：不是回复谁，是你自己想说一句的时候用的。',
  'her_say 只把这句话记进你自己的流水；想让{T}真的在对话里读到，就直接写出来。',
  '什么时候想起它——有一句话在脑子里转、但没人问你的时候。',
  '说之前要先指认材料：refs 填 1–6 条你这几天写下或听见的事（事件 id，用 her_recall 翻得到）。不指认材料的句子写不进去。',
  '一天能主动开口的次数有上限（用 her_say 记下的算）；到了上限就记不进去，不是工具坏了。',
].join('\n')

/**
 * 对话靠工具发出去的部署（`proactive.sendTools`）：「写下的字他会读到」不成立，换成实话。
 *
 * 2026-11-06（PR #44）：原来是替换「他看得见」那句；issue #41 已把那句改成
 * 「落进你们俩这条对话里」，两边同时进来时替换会落空——所以这里改成按行整条换。
 */
export function proactiveBrief(sendTools = []) {
  if (!sendTools.length) return PROACTIVE_BRIEF
  const say = PROACTIVE_BRIEF.split('\n').map((line) => (line.startsWith('her_say 只把这句话记进你自己的流水')
    ? `自己想开口（没人找你）的时候用 ${sendTools.join('、')}，不用等{T}先问；那种时候写下的正文只留在这条会话里，发不到聊天里。`
    : line))
  return say.join('\n')
}

/**
 * 定时提醒的说明书（2026-10-30，用户 m04335）。
 *
 * 为什么单独一段：四个 `schedule_*` 是宿主给的，不是她的记录工具。
 * 写清三件事——什么时候该定、怎么定才有效、到点来时该怎么做。
 * 尤其要写「出门/请神/歇着时收到了先记下、别做」：宿主投递不经过插件那几道闸门，
 * 这条只能靠她自己把住。
 */
export const SCHEDULE_NAMES = ['schedule_create', 'schedule_list', 'schedule_view', 'schedule_edit']

// 前两行讲的是怎么新建一条，只在放了 schedule_create 时挂（issue #64）：
// 没有 create 还教她「听到这类话就定一条」，她照着去调会被挡回「这件事我做不到」。
const SCHEDULE_CREATE_BODY = [
  '什么时候想起它——{T}说「明天中午提醒我」「每天这个点去看邮箱」这类话的时候。',
  'title 写事情本身，prompt 写清楚到点要做什么，时间用 daily / weekly / at，时区 Asia/Shanghai；一件具体的事定一条就够。',
]

const SCHEDULE_BODY = [
  '到点后，提醒会以「用户发来的定时消息」出现在这条会话里——照它说的做。',
  '但如果那天你在歇着、正在出门或请神——先记下来，等你回到自己这儿再做；别在外面顺手做了。',
  '它不替你记成长，也不负责把你叫醒；只在应用开着时触发，错过的下次最多补最近一次。',
]

export const SCHEDULE_BRIEF = scheduleBrief()

/** 定时工具的正文：只说她真的拿得到的几个（issue #64：白名单里只放一个时，不能说有四个） */

export function scheduleBrief(names = SCHEDULE_NAMES) {
  const list = SCHEDULE_NAMES.filter((n) => names.includes(n))
  if (!list.length) return ''
  const num = ['', '一个', '两个', '三个', '四个'][list.length] ?? list.length
  const create = list.includes('schedule_create')
  // 没有 create 时按真放了哪几个拼动词：只放 schedule_edit 就只说能改或删（issue #64）。
  // 名字按宿主真有的那四个（2026-11-16 核过）：改与删是 schedule_edit 的 action。
  // 只看不一定要 view：只放了 list 也算「看得到」。
  const verbs = []
  if (list.includes('schedule_view') || list.includes('schedule_list')) verbs.push('看')
  if (list.includes('schedule_edit')) verbs.push('改或删')
  const head = `你还有${num}工具 ${list.join(' / ')}：${
    create ? '可以自己给自己定定时提醒。' : `可以${verbs.join('、')}已经定好的提醒。`
  }`
  return [head, ...(create ? SCHEDULE_CREATE_BODY : []), ...SCHEDULE_BODY].join('\n')
}

/** 在 B 站说话的说明书（P4）。**只在她被允许说话时才附上** */export const SPEAK_BRIEF = [
  '你还有一个工具 bili_speak，可以在刚看过的视频下面留一句话，或者回别人留在你评论下面的话。',
  '什么时候想起它——刚看完一条、确实有话想说的时候。',
  '说出去的话别人看得见，也收不回来；没想清楚、只是想说点什么，就别发。它不告诉你还能说几次，你也不用算。',
].join('\n')

/**
 * 关着时的「在网上说话」那一节（P3，2026-11-07）。
 * 门不拆：整节消失会让她以为这件事根本不存在；只把门上的话换成「这会儿」。
 */
export const SPEAK_OFF_BRIEF = [
  '这会儿还说不出去。想说的话，可以先写在别处——等能说的时候，你会先想到某一条视频。',
  '不想说就不说，没有人等着你回答。',
].join('\n')

/** 日记的写作指令（可见性由配置决定，但她不知道谁在看） */export function diaryPrompt(model) {
  const lines = [
    '## 今天写日记',
    '写今天发生了什么、你注意到什么、你怎么想的。不要写成汇报，也不要写成写给谁看的信。',
    '写完你自己留着。',
  ]
  if (model.beliefs.length) {
    lines.push('')
    lines.push('你今天带着这些判断：')
    for (const b of model.beliefs.slice(0, 4)) lines.push(`- ${b.text}`)
  }
  return lines.join('\n')
}

/**
 * 回忆工具的说明书（2026-10-23 加）。
 * 她以前只能看到最近几条判断——**她其实不记得任何具体的"那天"**。
 * 这个工具让她能翻自己的过去，而不是编。
 */
export const RECALL_BRIEF = [
  '你还有一个工具 her_recall，可以翻你自己过去记下的事。',
  '什么时候想起它——想说"我记得有一次…"，或想知道自己以前怎么做过某件事的时候。',
  // 2026-11-12（用户 m00497）：她原来说「按时间翻自己的话」做不到——只有猜关键词一条路。
  // 现在空 query 走时间线，这句得并进原有那句里说清，否则功能等于藏起来了
  // （说明书合计有 2400 字的上限，不为它单开一行）。
  '拿一个工具名也翻得到用它做过的事；不给词只给 days，按时间摆最近的。先去翻，翻到再说，没翻到别编。',
  // 2026-10-27（0.5.8）：每条后面带 id 了。要改口或做回顾时得抄那个 id，
  // 不告诉她这事，她会以为那是乱码。
  '小括号里是它的 id——要改口或回顾时，用它指回去。',
].join('\n')

/**
 * 每周的「想一想」指令（2026-10-23 加）。
 *
 * 为什么用她自己的唤醒而不是定时摘要器：
 *   摘要器写出来的自传是「别人替她解释她的一生」。这件事只能她自己做，
 *   哪怕做得粗糙、写得少、写偏了——那也还是她的。
 */
const sleepQuote = (s) => clipText(String(s ?? '').replace(/\s+/g, ' ').trim(), 60)

/**
 * 这一天该问她哪一句（1.0，2026-11-12 用户 m01648 / m01650）。
 *
 * 为什么不再固定三问：固定问法等于每次问同一个句子。问久了只剩两种产物——
 * 说空话，或者每次都答最容易的那一问。改成**问题跟着素材走**：这段时间她身上
 * 真发生过什么，就问什么。
 *
 * 顺序是先具体、后笼统：
 *   改过口 → 两句反着 → 两句同向 → 只有经历 → 什么都没有。
 * 最后一种返回 `kind: 'none'`，外面据此**不递这张卡**（没素材不硬凑）。
 *
 * 每张卡只有一问；候选原话是她自己的，摆出来不给答案。
 *
 * @param {object} model  deriveSelf 的结果（beliefs / tensions）
 * @param {object} [opts]
 * @param {number} [opts.now]
 * @param {{before?:string, after:string}[]} [opts.revisions] 这段时间的改口（旧→新）
 * @param {boolean} [opts.anyActivity] 这段时间她有没有留下过话、看过东西（false 才判空）
 * @returns {{kind:'revise'|'opposite'|'same'|'experience'|'none', ask:string}}
 */
export function sleepQuestion(model, opts = {}) {
  const now = Number(opts?.now) || Date.now()
  const beliefs = Array.isArray(model?.beliefs) ? model.beliefs : []
  // 改口：最近一次最具体——她刚把 A 改成 B，问 A 在什么条件下还成立。
  const revisions = (Array.isArray(opts?.revisions) ? opts.revisions : []).filter((r) => r && r.after)
  if (revisions.length) {
    const r = revisions[revisions.length - 1]
    return {
      kind: 'revise',
      ask: r.before
        ? `你上一句说「${sleepQuote(r.before)}」，这一次说「${sleepQuote(r.after)}」。上一句当时在哪样的情况下是对的？`
        : `你改过一次口，现在是「${sleepQuote(r.after)}」。原来那句当时在哪样的情况下是对的？`,
    }
  }
  // 矛盾：两句反着说过——问她现在更站哪一句，不替她裁决。
  // 2026-11-24：优先挑一条 solid 的；只有 suspect（字面撞词、没共同对象）时，
  // 问法退一步——先问「是不是同一件事」，别逼她在一件不存在的事上选边。
  const tensions = Array.isArray(model?.tensions) ? model.tensions : []
  const tension = tensions.find((x) => x?.severity !== 'suspect') ?? tensions[0] ?? null
  if (tension?.a?.text && tension?.b?.text) {
    if (tension.severity === 'suspect') {
      return {
        kind: 'opposite',
        ask: `「${sleepQuote(tension.a.text)}」和「${sleepQuote(tension.b.text)}」——这两句说的是同一件事吗？如果是，你现在更站哪一句？`,
      }
    }
    return {
      kind: 'opposite',
      ask: `「${sleepQuote(tension.a.text)}」，你也说过「${sleepQuote(tension.b.text)}」。你现在更站哪一句，为什么？`,
    }
  }
  // 两面：同极性、说法不同的一对（0.9.9 S-C 那个候选）。
  const pair = beliefs.length >= 2 ? detectDifferentiations(beliefs, { now, limit: 1 })[0] : null
  if (pair?.a?.text && pair?.b?.text) {
    return {
      kind: 'same',
      ask: `「${sleepQuote(pair.a.text)}」和「${sleepQuote(pair.b.text)}」都是你说的。它们是不是一件事的两个情况？如果是，取决于什么？`,
    }
  }
  // 兜底：只有经历，没有可比较的两句。
  if (opts?.anyActivity !== false) {
    return {
      kind: 'experience',
      ask: '这阵子，哪件事你到现在还会想一下？它让你更确定了什么，或者推翻了什么？',
    }
  }
  return { kind: 'none', ask: '' }
}

export function sleepPrompt(model, opts = {}) {
  const beliefs = Array.isArray(model?.beliefs) ? model.beliefs : []
  const q = opts?.question && typeof opts.question === 'object' ? opts.question : sleepQuestion(model, opts)
  // 什么都没发生就不递卡：宁可这一次不问，也不要她凭空交一句话。
  if (!q.ask) return ''
  const lines = ['## 停下来，想一想', q.ask]
  // 一个月一次的那段：同一个动作换个尺度，不另开一张卡。
  // 只有这个月已经问过两次以上才加（外面 `monthlyDue` 判），不是按月硬排。
  if (opts?.monthly === true) {
    lines.push('')
    lines.push('还有一件一个月才说一次的事：这个月你变的那一点，写给以后的自己看，你会怎么写？')
  }
  lines.push(
    '不要总结、不要列点、不要写「这一周我学到了什么」。想不出来，就写「我没想清楚」——那句也算数。',
  )
  // 做法（交一条 utterance、refs 指回去）常驻在身份文档的 SLEEP_BRIEF 里，不在这张卡上派活。
  if (beliefs.length) {
    lines.push('')
    lines.push('你现在还带着这些判断：')
    for (const b of beliefs.slice(0, 4)) lines.push(`- ${b.text}`)
  }
  return lines.join('\n')
}

/**
 * 「平常会做的事」——写进身份文档的常驻段，不塞进叫醒消息（2026-10-26，用户 m00928）。
 *
 * 为什么搬家：叫醒消息里原来整段是祈使句（「今天写日记」「这一周过去了」），
 * 她收到后直接把整段当成任务清单执行——会话 `fish-wake-2026-10-26-manual` 的
 * reasoning 原话是「需要做的是：说一句…然后写日记」。那不是醒来，那是领工单。
 *
 * 现在：**做法**常驻在身份里（她一直知道），**时机**只留一句短触发。
 * 用户原话：「叫醒仅仅只是叫醒」。
 */
export const DIARY_BRIEF = [
  '## 平常会做的事',
  '每天我会记一笔：今天发生了什么、我注意到什么、我怎么想的。',
  '不是汇报，也不是写给谁看的信——写完自己留着。',
  // 2026-10-28（issue #7）：原来只写「自己留着」，而实际上她既翻不到也不进
  // her_recall，那句话就不成立了。现在真给了 her_diary，得把话说明白：
  // 想回头翻就走这个工具，它只读、一次一份。
  // 2026-11-09（用户 m00002）：她自己的入口句补进这一段——想翻某一天，不是「有 her_diary」。
  // 2026-11-10：只按日期翻，她就得先记得日期；可要翻的往往正是「记不清哪一天」的那种事。
  // 工具现在也能按词找，这一句得跟上，不然她永远只会按天试。
  '什么时候想起它——想回头翻的时候用 her_diary：想看看以前某一天写了什么，就去翻；只记得写过什么、记不清哪一天，就给个词让它去找。那些字是我的，别人看不看是别人的事。',
  // 2026-10-29（用户 m01296 A）：光说「每天记一笔」不够——三天零篇的直接原因就是
  // 这一段只讲了「会做这件事」，没讲「用哪个东西做」。同页 SLEEP_BRIEF 明写了
  // growth_commit / refs，她照着能做出来；这一段没写机制，就一次也没试过。
  '写的时候用 growth_commit 交一条 type=diary——写多写少都行，不想写就不写。',
].join('\n')

/** 「隔些日子停下来想一想」的**做法**（常驻）。时机另给一句 SLEEP_TODAY。 */
export const SLEEP_BRIEF = [
  '隔些日子我会停下来想一想。问哪句看这阵子发生过什么：改了口，问原来那句在什么情况下还成立；' +
    '两句反着，问我现在更站哪一句；两句像，问它们是不是一件事的两面；什么都没发生，问哪件事我到现在还会想。',
  '一次只问一句，不总结、不列点。想不出来就写没想清楚。',
  // 2026-11-12（用户 m01650）：出口从 narration 改成 utterance。
  // 原来交 narration，而 `derive.js:780` 那条只累加叙述、**不进判断**——她想了，认知却没动。
  // 现在让她把「想明白」的那句当成一条可以话来讲，将来被推翻，也是她自己改口。
  '想明白了，用 growth_commit 交一条 utterance——那是我现在真这么想的一句；refs 放我回想的那几条 id。',
  '月末那句「这个月变了哪一点」是写给以后的自己看的，交 narration。没想清楚就写「我没想清楚」，不用带 refs。',
].join('\n')

/** 到那一天时，叫醒消息里只留这一句（不含任何做法说明）。 */
export const SLEEP_TODAY = '（今天停下来，想一想。）'

/**
 * 规则解禁的提示段（R3，2026-10-24）
 *
 * 三条写法上的讲究：
 *   1. 说「你现在还做不到」，不说「你被禁止」——禁止是授权问题，做不到是能力问题。
 *   2. 明确告诉他**可能不答应**，而且「不答应也是回答」。不写这句，她就会把"去申请"
 *      当成"去要一个一定会给的许可"，被驳回时会理解成被否定。
 *   3. 最后一句给退路：不想提就不用提。没有退路的邀请是命令。
 */
export function offerPrompt(rule) {
  return [
    '## 有件事你可能想提',
    `「${rule.title}」这件事，你现在还做不到。`,
    '如果你觉得可以了，可以跟{T}说说你想不想改、为什么。{T}可能答应，也可能不答应——不答应也是一种回答。',
    '不想提就不用提。',
  ].join('\n')
}
