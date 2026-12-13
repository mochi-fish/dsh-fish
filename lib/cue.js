/**
 * cue.js —— 他一开口，碰到她有过判断的话题，就把那句旧话摆到她眼前（1.0.4）
 *
 * 这不是「近三天」那种常驻频道。它只在**他这一句话**碰到某个 topic 时出现，
 * 随这一轮结束就消失；不占身份文档、不每轮都摆、也不替她判对错。
 *
 * 设计边界：
 *   - 只认她自己的判断（deriveSelf 的 active beliefs），且要和他这句话碰得上；
 *   - 最多 1 条，按主题词/近义词/原话关键词给分，过了门槛才摆；
 *   - 只给她原话和日期，加一句「只是当时说过，不代表现在也这么想」；
 *   - 「规矩」和「立场」也进比对（1.1.6，用户 m06547）：规矩是硬约束，摆法是
 *     「现在就按这个来」；立场是「这类事上你站住过」。三种东西三种口气，不混成一句。
 *   - 拿不到最新派生（进程刚起、还没写过身份文档）就不摆，不猜。
 *
 * 为什么用 memory 里的最新派生，而不是每句话都重算事件流：
 *   身份文档每次写盘都会 deriveSelf 一次，结果已经是最新的；他一开口只要同步
 *   匹配文本即可。cueFor 第一次求值后把结果缓存到这一轮结束，避免她这一轮中途
 *   写下的新判断反过来被当成「旧话」。
 *
 * 1.0.7：匹配从「topic 原词出现在句子里」扩成三路给分——原词 1.0、近义词 0.7、
 * 原话关键词（中文二字组，去掉常用虚词）重合三条以上 0.6。原因：她自己的 topic
 * 往往只有两三个字（「叫老大」「怕黑」），他换一种说法就撞不上了；而只把匹配
 * 放宽成「句子里有任意汉字」又会天天乱摆。
 */

import { dateKey, configCache } from './settings.js'
import { lastDerived } from './derive.js'
import { logLine } from './log.js'
import { loopsCached } from './loops.js'
import { pickForText, pickMatch, canShowMore, blockedCached, recordShown } from './match.js'
import { buildStances } from './stance.js'
import { rulesOf } from './selfrules.js'
import { sceneOf } from './shared.js'
import { isNoteDormant, lastTouched, normalizeNote, readNotesSync } from './note.js'
import { recentlyShown, markShown } from './shown.js'

const RULE_TOPIC = '规矩'
const OLD_TEXT_MAX = 80
/** 兜底过期：turn/end 丢了、进程刚起，也不让上一句的 cue 一直挂着。 */
export const CUE_TTL_MS = 15 * 60_000
/** 过这个分数才摆。原词 1.0、近义词 0.7、关键词 0.6 —— 刚好卡在 0.6。 */
export const CUE_MIN_SCORE = 0.6
/** 词面没撞上但明确指回前面说过的某件事时，允许带一条最近的活跃锚。 */
export const ANAPHORA_CUE_RE = /(?:那件事|那个事|那事|那茬|上次说|之前说|先前说|前几天说|早先说|前面说|之前那个|上次那个|前面那个|还记得|那个约定|那张便条|按之前|照之前|照旧|还是那个|接着弄|继续弄|怎么样了|弄好了没|办妥了没)/

/**
 * 剥掉代码块、多行 `>` 引用和 URL，避免长段粘贴把无关关键词撞进 cue。
 * 剥完什么都不剩就返回空串。
 */
export function cleanCueInput(rawText) {
  const s = String(rawText ?? '')
  if (!s.trim()) return ''
  return s
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/^[ \t]*>.*$/gm, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 同一个意思的另一种说法。只收「她可能真的会这么说」的对子，
 * 不收下位词（「猫」收进「动物」会天天误撞）。这张表故意很短。
 */
const CUE_SYNONYMS = {
  生气: ['恼火', '气死', '有气'],
  烦: ['心烦', '烦躁', '受不了'],
  累: ['困', '乏', '撑不住', '扛不住'],
  开心: ['高兴', '痛快', '乐呵'],
  难过: ['伤心', '失落', '难受'],
  喜欢: ['爱', '中意', '偏疼'],
  讨厌: ['烦', '受不了', '看不惯'],
  害怕: ['怕', '慌', '发怵'],
  孤单: ['寂寞', '没人陪', '冷清'],
  担心: ['不放心', '怕出事'],
}

/** 关键词打分只数有信息量的二字组：这些撞上了不算数。 */
const CUE_STOP_BI = new Set([
  '什么', '不是', '可以', '我们', '你们', '他们', '这个', '那个', '时候',
  '知道', '觉得', '一个', '没有', '就是', '还是', '因为', '所以', '但是',
  '如果', '真的', '自己', '事情', '东西', '现在', '已经', '一点', '有点',
  '怎么', '这样', '那样', '可能', '应该', '需要', '喜欢', '不要', '不会',
])

const latestText = new Map()
const latestAt = new Map()
const cueCache = new Map()
const flashCache = new Map()
/**
 * 这一轮的 cue 是否已经求过值（2026-12-13，用户反馈 Step 2 迟到注入）。
 *
 * `flashFor` 挂在 `sp.context` 上，宿主每一步都会重新求值。宿主组装第一步
 * runtime-context 时，他这句话可能还没被 `noticeHuman` 记下来：第一步返回空，
 * 工具返回后的第二步才拿到正文，于是「## 这一句碰到的旧东西」被补在
 * `growth_commit` 的「不必回复」后面，读起来像新的一轮。
 *
 * 这里按「第一次求值」上闸：一轮里只允许第一次求值摆 cue；那次没有正文就
 * 这一轮都不补。`hadText` 用来区分「同一轮里迟到的第一句」与「上一轮没结账、
 * 他又说了新的一句」——后者要允许重新开闸。
 */
const flashGate = new Map()
/** 宿主的 turn/start ~ turn/end 之间；`flashFor` 只有在这里面才把「空求值」记成闸门。 */
const openTurns = new Set()
const pendingShow = new Map()
// 这一轮真摆出去的那条旧话；结账时落 cueshown:，跨判断/规矩/立场共用。
const pendingCue = new Map()

/** 他这一句话里的二字组（去标点、去常用词）。 */
function bigrams(s) {
  const chars = [...String(s ?? '').replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, '')]
  const out = new Set()
  for (let i = 0; i + 1 < chars.length; i++) {
    const g = chars[i] + chars[i + 1]
    if (!CUE_STOP_BI.has(g)) out.add(g)
  }
  return out
}

/**
 * 一条判断和他这句话有多碰得上。纯函数，给测试与日志用。
 * @returns {{ score: number, via: 'topic'|'synonym'|'words' }|null}
 */
export function cueScore(belief, humanLower) {
  if (!belief || belief.status !== 'active') return null
  const topic = String(belief.topic ?? '').trim()
  if (!topic || topic === RULE_TOPIC) return null
  // 单字 topic 太容易撞（「好」「人」），不拿它当 cue。
  if ([...topic].length < 2) return null
  const lower = cleanCueInput(humanLower).toLowerCase()
  if (!lower) return null

  const t = topic.toLowerCase()
  if (lower.includes(t)) return { score: 1, via: 'topic' }

  const syn = CUE_SYNONYMS[topic] ?? []
  if (syn.some((w) => w && lower.includes(w))) return { score: 0.7, via: 'synonym' }

  // 原话关键词：她自己那句里至少有三个二字组在他这句话里也出现。
  const said = String(belief.text ?? '')
  if (said) {
    const shared = [...bigrams(said)].filter((g) => lower.includes(g)).length
    if (shared >= 3) return { score: 0.6, via: 'words' }
  }
  return null
}

/**
 * 「她说过的那句话」和眼前这件事重合几个二字组（1.1.6，用户 m06547）。
 * 判断那条走 `cueScore`（topic/近义词/原话三路）；规矩与立场没有 topic，
 * 只走这一路，门槛和判断那条一样 0.6。宁可少摆：碰不上就不出现，
 * 比每轮都念一遍价值观好。
 */
function wordsScore(said, lower) {
  const s = String(said ?? '')
  const cleaned = cleanCueInput(lower).toLowerCase()
  if (!s || !cleaned) return 0
  const shared = [...bigrams(s)].filter((g) => cleaned.includes(g)).length
  return shared >= 3 ? 0.6 : 0
}

/** 她站住过的立场 + 自己定的规矩，各自化成候选（1.1.6，用户 m06547）。 */
export function valueCandidates(model, lower) {
  const out = []
  try {
    for (const s of buildStances(model ?? {}, { limit: 12 })) {
      const text = String(s?.text ?? '').replace(/\s+/g, ' ').trim()
      const score = wordsScore(text, lower)
      if (!text || score < CUE_MIN_SCORE) continue
      out.push({ kind: 'stance', score, via: 'words', text, at: Date.parse(String(s?.since ?? '')) || 0, scene: String(s?.scene ?? '') })
    }
  } catch { /* 立场算不出来，不挡判断那一路 */ }
  try {
    for (const r of rulesOf(model?.beliefs ?? [])) {
      const text = String(r?.text ?? '').replace(/\s+/g, ' ').trim()
      const score = wordsScore(text, lower)
      if (!text || score < CUE_MIN_SCORE) continue
      out.push({ kind: 'rule', score, via: 'words', text, at: Date.parse(String(r?.since ?? '')) || 0, scene: String(r?.scene ?? '') })
    }
  } catch { /* 同上 */ }
  return out
}

/** 同分时谁先摆：规矩（硬约束）> 立场（站住过）> 判断（当时说过）。 */
const KIND_RANK = { rule: 0, stance: 1, belief: 2 }

function pickAnaphoraAnchor(model, opts = {}) {
  const scene = opts?.scene || sceneOf(opts?.root, opts?.sessionId)
  if (scene === 'group' || scene === 'guest') return null
  const now = Number(opts?.now ?? Date.now())
  const rawNotes = Array.isArray(opts?.notes)
    ? opts.notes.map(normalizeNote).filter(Boolean)
    : opts?.root
      ? readNotesSync(opts.root)
      : []
  const openNotes = rawNotes
    .filter((n) => n && n.status === 'open' && !isNoteDormant(n, now))
    .sort((a, b) => (Date.parse(lastTouched(b) || b.created) || 0) - (Date.parse(lastTouched(a) || a.created) || 0))
  if (openNotes.length) {
    const n = openNotes[0]
    return {
      kind: 'anaphora',
      score: CUE_MIN_SCORE,
      via: 'anaphora',
      text: n.text,
      at: Date.parse(lastTouched(n) || n.created) || 0,
      topic: '',
    }
  }
  const active = (model?.beliefs ?? []).find((b) => b && b.status === 'active' && String(b.text ?? '').trim())
  if (!active) return null
  return {
    kind: 'anaphora',
    score: CUE_MIN_SCORE,
    via: 'anaphora',
    text: String(active.text).replace(/\s+/g, ' ').trim(),
    at: Date.parse(String(active.since ?? '')) || 0,
    topic: String(active.topic ?? ''),
  }
}

/**
 * 他这句话碰到的最高分那一条；没有就 null。
 * 纯函数，给测试与日志用（`cueBullet` 只负责把它摆成一行）。
 */
export function cuePick(model, text, opts = {}) {
  const cleaned = cleanCueInput(text)
  if (!cleaned) return null
  const lower = cleaned.toLowerCase()
  const cands = []
  for (const b of model?.beliefs ?? []) {
    const hit = cueScore(b, lower)
    if (!hit || hit.score < CUE_MIN_SCORE) continue
    const said = String(b?.text ?? '').replace(/\s+/g, ' ').trim()
    if (!said) continue
    cands.push({
      kind: 'belief',
      score: hit.score,
      via: hit.via,
      text: said,
      at: Date.parse(String(b?.since ?? '')) || 0,
      topic: String(b?.topic ?? ''),
      scene: String(b?.scene ?? ''),
    })
  }
  cands.push(...valueCandidates(model, lower))
  if (cands.length) {
    cands.sort((x, y) => (y.score - x.score) || (KIND_RANK[x.kind] - KIND_RANK[y.kind]) || (y.at - x.at))
    return cands[0]
  }
  if (ANAPHORA_CUE_RE.test(cleaned)) {
    return pickAnaphoraAnchor(model, opts)
  }
  return null
}

/** 出处只写房间，不写会话 id；老数据没有 scene 的按书房读（只有群聊/外客会落 scene）。 */
function sceneLabel(scene) {
  const s = String(scene ?? '')
  if (s === 'group') return '群聊'
  if (s === 'private') return '私聊'
  return '书房'
}

/** 摆出来的那一行。三种东西三种口气，别混成一句话。 */
function renderPick(pick) {
  const said = String(pick?.text ?? '').trim()
  if (!said) return ''
  const clipped = [...said].length > OLD_TEXT_MAX
    ? `${[...said].slice(0, OLD_TEXT_MAX).join('')}…`
    : said
  const at = Number(pick.at ?? 0)
  // 日期给全年份：跨年翻旧话只看 MM-DD 会误读（2026-12-12，用户 m11329）。
  const when = at > 0 ? dateKey(new Date(at)) : ''
  if (pick.kind === 'anaphora') {
    const stamp = when ? `（${when}）` : ''
    return `- 你最近记挂过：「${clipped}」${stamp}——不一定指眼前这件，对得上再翻 her_note 或 her_recall 核对；这段只是片段。`
  }
  const where = sceneLabel(pick.scene)
  const meta = [when, where].filter(Boolean).join('，')
  const stamp = meta ? `（${meta}）` : ''
  if (pick.kind === 'rule') {
    // 规矩不是「旧话」：它是她现在就认的那条线，所以不给她「不代表现在也这么想」。
    return `- 这是你自己定下的规矩：「${clipped}」${stamp}。跟眼前这件事对得上就按它来；对不上，按眼前的事。这段只是片段，不是全文。`
  }
  if (pick.kind === 'stance') {
    return `- 这类事上你站住过：「${clipped}」${stamp}。要是这条还算数，就按它来；不算数了，就照眼前的事。这段只是片段，不是全文。`
  }
  return `- 你以前说过：「${clipped}」${stamp}。这是当时的一段，不是全文；不代表现在也这么想，要原文用 her_recall 翻。`
}

/** 他一开口就记下这句话（同步，能在宿主组装提示词之前跑到）。 */
export function rememberHuman(sessionId, text, { at = Date.now() } = {}) {
  const sid = String(sessionId ?? '')
  const t = String(text ?? '').trim()
  if (!sid) return
  // 上一轮没收到 turn/end 时，他又说了新的一句：这一步算新一轮，闸门要重开。
  // 但如果闸门是「这一轮第一步已经求过值、只是当时还没正文」，就不能重开——
  // 那正是工具返回后第二步迟到注入的现场。`hadText` 就是这两者的分界。
  if (!openTurns.has(sid) || flashGate.get(sid)?.hadText) flashGate.delete(sid)
  // 前一轮可能没收到 turn/end。两种提示和待结算的命中都只属于那一轮。
  clearHumanState(sid)
  if (!t) return
  latestText.set(sid, t)
  latestAt.set(sid, at)
}

/** turn/start：这一轮开始。 */
export function openTurn(sessionId) {
  const sid = String(sessionId ?? '')
  if (sid) openTurns.add(sid)
}

/** turn/end：这一轮结束。 */
export function closeTurn(sessionId) {
  const sid = String(sessionId ?? '')
  if (sid) openTurns.delete(sid)
}

/** 这一轮结束（或他离开）就撤掉，免得下一轮还挂着上一句的旧话。 */
export function clearHuman(sessionId) {
  const sid = String(sessionId ?? '')
  clearHumanState(sid)
  flashGate.delete(sid)
}

/** 只清「这一句」的缓存，不动这一轮的求值闸门。 */
function clearHumanState(sid) {
  latestText.delete(sid)
  latestAt.delete(sid)
  cueCache.delete(sid)
  flashCache.delete(sid)
  pendingShow.delete(sid)
  pendingCue.delete(sid)
}

/**
 * 这一轮要摆的那一行；没有就空串。同步，可安全给 systemPrompt.section 的 text()。
 *
 * 开关（`cue.enabled`，1.0.7）读的是 loadConfig 留下的那份缓存：cueFor 是同步的，
 * 不能 await 读盘；设置页改完会立刻更新缓存，下一次求值就生效。
 */
export function cueFor(sessionId, { now = Date.now(), model, root } = {}) {
  const sid = String(sessionId ?? '')
  if (!sid) return ''
  if (configCache(root)?.cue?.enabled === false) return ''
  if (configCache(root)?.memory?.paused || (configCache(root)?.memory?.backend || 'native') !== 'native') return ''
  const text = latestText.get(sid) ?? ''
  if (!text) return ''
  const at = latestAt.get(sid) ?? 0
  if (now - at > CUE_TTL_MS) {
    clearHuman(sid)
    return ''
  }
  if (cueCache.has(sid)) return cueCache.get(sid)
  let line = ''
  try {
    line = cueLineFrom(model === undefined ? lastDerived() : model, text, { root, sessionId: sid, now })
  } catch {
    line = ''
  }
  cueCache.set(sid, line)
  return line
}

/**
 * 纯函数：从派生结果和他这句话里找一条旧判断。
 * @param {object|null} model deriveSelf 的结果
 * @param {string} text 他这一句
 * @param {{ now?: number, root?: string, sessionId?: string, scene?: string, notes?: object[] }} [opts]
 * @returns {string} 空串表示不摆
 */
export function cueLineFrom(model, text, opts = {}) {
  const bullet = cueBullet(model, text, opts)
  return bullet ? ['## 这一句碰到的旧话', bullet].join('\n') : ''
}

/** 只给那一行（不带小标题），合并出口要用它。 */
export function cueBullet(model, text, opts = {}) {
  const root = opts?.root
  let pick = null
  try { pick = cuePick(model, text, opts) } catch { pick = null }
  if (!pick) return ''
  // 同一句话 24h 内不再递：判断/规矩/立场三类共用一个键（2026-12-12，用户 m11329）。
  if (recentlyShown(pick.text, Number(opts?.now ?? Date.now()))) return ''
  // 命中留一行日志：只给通道、分数、种类，不打他的原话（H，1.0.7）。
  try {
    if (root) {
      logLine('info', ['cue', `via=${pick.via}`, `score=${Number(pick.score).toFixed(2)}`, `kind=${pick.kind}`, `topic=${String(pick.topic ?? '')}`], root)
    }
  } catch { /* 日志挂了不挡 cue */ }
  const sid = String(opts?.sessionId ?? '')
  if (sid) pendingCue.set(sid, { text: pick.text, kind: pick.kind, at: Number(opts?.now ?? Date.now()) })
  return renderPick(pick)
}

/**
 * 这一轮的合并出口：旧判断 + 还悬着的事，最多两条，悬着在前。
 * 1.0.8（用户 m02704）：两条入口——人开口（这一轮身份段）、她读到材料（工具返回附一行），
 * 都不另开一轮；「打断」这个说法随之作废。
 */
export function flashFor(sessionId, { now = Date.now(), model, root } = {}) {
  const sid = String(sessionId ?? '')
  if (!sid) return ''
  const text = latestText.get(sid) ?? ''
  let gate = flashGate.get(sid)
  // 轮次外的一次空求值（比如测试里 turn/end 之后顺手问一句）不该留下闸门，
  // 否则下一条人话会被当成「这一轮已经求过值」而整轮不摆。
  if (!gate && !text && !openTurns.has(sid)) return ''
  if (!gate || now - gate.at > CUE_TTL_MS) {
    gate = { at: now, evaluated: false, hadText: false }
    flashGate.set(sid, gate)
  }
  // 一轮只认第一次求值：工具返回后的第二步、第三步都不再补。
  if (gate.evaluated) return ''
  gate.evaluated = true
  gate.hadText = Boolean(text)
  if (configCache(root)?.cue?.enabled === false) return ''
  if (!text) return ''
  const at = latestAt.get(sid) ?? 0
  if (now - at > CUE_TTL_MS) {
    clearHuman(sid)
    return ''
  }
  if (flashCache.has(sid)) return flashCache.get(sid)

  const bullets = []
  let best = null
  let seen = 0
  try {
    if (canShowMore(now)) {
      const loops = loopsCached(root, now)
      seen = loops.length
      if (loops.length) {
        best = pickForText({ text, loops, blocked: blockedCached(root, now), now })
        if (best && !recentlyShown(best.loop, now)) {
          const when = Number(best.loopAt ?? best.at ?? 0) > 0 ? dateKey(new Date(Number(best.loopAt ?? best.at))) : ''
          const stamp = when ? `（${when}，只是一段）` : '（只是一段）'
          bullets.push(`- 你之前记着：「${best.loop}」${stamp}——这句话碰到了它。要不要接着想，你自己看。`)
        } else {
          best = null
        }
      }
    }
  } catch { best = null }
  if (bullets.length < 2) {
    try {
      const bullet = cueBullet(model === undefined ? lastDerived() : model, text, { root, sessionId: sid, now })
      if (bullet) bullets.push(bullet)
    } catch { /* 判断那一路坏了不挡悬着的事 */ }
  }
  // 用户 m02996：「今天比对了什么」进日志——只记比了几件事、命中没有，不记原话。
  if (seen) {
    try {
      logLine('info', ['match', 'look', 'via=turn', `loops=${seen}`, `shown=${bullets.length}`, `hit=${best ? best.kind : 'none'}`], root)
    } catch { /* 日志坏了不挡这一轮 */ }
  }

  const line = bullets.length ? ['## 这一句碰到的旧东西', ...bullets.slice(0, 2)].join('\n') : ''
  if (best) pendingShow.set(sid, best)
  flashCache.set(sid, line)
  return line
}

/** 在 turn/end 同步取走本轮命中。异步结账时，同一会话可能已经开始下一轮了。 */
export function takeFlash(sessionId) {
  const sid = String(sessionId ?? '')
  const best = pendingShow.get(sid)
  const cue = pendingCue.get(sid)
  pendingShow.delete(sid)
  pendingCue.delete(sid)
  flashCache.delete(sid)
  return { best, cue }
}

/** 结账时把这一轮真摆出去的那条落成 `cmatch:`（冷却与每日计数都靠它）。 */
export async function flushFlash(sessionId, root, { best, cue } = takeFlash(sessionId)) {
  // 用「摆出去那一刻」的时间，不用结算时刻：一轮可能拖很久，24h 窗口按注入算才对。
  if (cue) await markShown({ root, text: cue.text, kind: cue.kind, now: cue.at }).catch(() => {})
  if (best) {
    await recordShown({ root, best, now: best.at }).catch(() => {})
    // 悬着的循环也进 24h 去重：同一句「你之前记着」不该一天里反复出现。
    await markShown({ root, text: best.loop, kind: best.kind, now: best.at }).catch(() => {})
  }
}

/**
 * 她读到一段材料时（工具返回处）：当场比一遍，命中就把一行附在这段后面。
 * 用户 m02704：附出去就算「看到过」——走 recordShown，冷却与日上限按摆过记。
 */
export async function materialFlash({ root, text, materialId = '', now = Date.now() } = {}) {
  if (!root) return ''
  if (configCache(root)?.cue?.enabled === false) return ''
  if (!canShowMore(now)) return ''
  const t = String(text ?? '').trim()
  if ([...t].length < 8) return ''
  try {
    const loops = loopsCached(root, now)
    if (!loops.length) return ''
    const best = pickMatch({
      loops,
      materials: [{ id: materialId || `material:${now}`, text: t, at: now }],
      now,
      blocked: blockedCached(root, now),
    })
    // 用户 m02996：材料这一路也比对了什么要能翻到——只记件数与命中类型，不记原话。
    try {
      logLine('info', ['match', 'look', 'via=material', `loops=${loops.length}`, `hit=${best ? best.kind : 'none'}`], root)
    } catch { /* 日志坏了不挡这一行 */ }
    if (!best) return ''
    // 材料路也进同一份 24h 去重：同一句「你之前记着」不该换条路又出现。
    if (recentlyShown(best.loop, now)) return ''
    await recordShown({ root, best, now })
    await markShown({ root, text: best.loop, kind: best.kind, now }).catch(() => {})
    const when = Number(best.loopAt ?? 0) > 0 ? dateKey(new Date(Number(best.loopAt))) : ''
    const stamp = when ? `（${when}，只是一段）` : '（只是一段）'
    return `\n\n（这段碰到了你之前记着的一件事：「${best.loop}」${stamp}——要不要接着想，你自己看。）`
  } catch { return '' }
}
