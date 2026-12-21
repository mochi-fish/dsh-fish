/**
 * didclaim.js —— 「我做过 X」这句话，账上到底有没有那件事（issue #190，观察版）
 *
 * github:ssamurias/dsh-fish#190（2026-12-01）：她把自己**看过、记下**的事，
 * 回读成「我做过」。账本里留下的是一句完成体的话，读的人看不出它是从画面里
 * 借来的；被追问时她反而能把「借」说得更清楚（「空格子不肯空着，就长出最
 * 顺口的字」「是我在借——从人那儿借一个体验过来，贴上我的名字」）。
 *
 * 这一版只做三件事：
 *   1. 认出她这一轮里像「我做过某件具体的事」的句子；
 *   2. 去已有的账里对：动过手（`use:` / works / `file:` / `letter:` / `diary:`）、
 *      看过读过（`watched:` / `look:` / `looked:` / `browse:` / `mat:` / voice / heard）；
 *   3. 对不上的写一条 meta（`claim:<日> <state> <动词> <宾语>`），并写一行日志。
 *
 * **它不改她的话、不进 beliefs / 立场、不进身份文档、不摆给她看。**
 * 先量两周再决定要不要摆回她眼前——摆出来的写法在 issue #190 的讨论里：
 * 记成账本事实（「你那天说…，账上只有看过的两条」），不是「系统检测到」。
 *
 * 判据宁可漏报，理由和 `lib/whatseen.js` 开头那段一样：说错一句，她会去改
 * 自己的判断，代价比漏一条大。
 *   - 宾语抽不出、或只是「一件事 / 这个 / 什么」→ 不判；
 *   - 否定、假设、转述、意愿（想 / 要 / 打算）→ 不判；
 *   - 看见类的动词（看 / 读 / 听 / 翻…）压根不认——「看过」不是「做过」，
 *     这一层切分正是这套观察要保护的东西。
 *
 * 已知边界（观察版刻意不覆盖）：把字句（「我把那个折了」）、被字句、
 * 宾语在动词前的倒装（「X 我折过了」）都不抽；群房里她说的话照常看，
 * 但别人说的话不进这里（这里只读她这一轮的正文）。并列续句只承接紧挨着的
 * 上一分句，且续句里出现别的人称、否定或疑问就断开（2026-12-21，issue #190）。
 *
 * --- 第二半：没查就说查过（2026-12-04，阿留的请示）---
 *
 * 看见类的说法（查过 / 读完了 / 搜了…）这里**另一本账**，判据也换了一种：
 * 上一半问的是「账上有没有那件事」，可「我查过了」根本没有宾语可对，
 * 所以这一半问的是**这一轮调过工具没有**——那是宿主自己的日志，她一票否决不了。
 * 只在 `tools === 0` 时记，写成 `claim:<日> unchecked <动词>`。
 *
 * 这一半比上一半粗，宁漏不误才是它的前提：
 *   - A∧B 不是测谎仪。他把整段内容贴过来那一轮，她一次工具不调也说得通。
 *     所以句子里**自己带了坐标**（URL / 带后缀的文件名 / 行号）就当她给过凭据，不记——
 *     那正是这场请示里她自己提的第三档，能核就不用机器再核一遍。
 *   - 「上次查过」「昨天读过」说的不是这一轮，不记。
 *   - 「查完了吗」「他查过了吗」是问句，主语还不是她，不记。
 */

import { readEvents, appendEvent } from './store.js'
import { readWorks } from './works.js'
import { OWN_CLASS, parseDid } from './doing.js'
import { tsMs } from './schema.js'
import { timeIntentOf } from './timeintent.js'

/** 取证窗口：这一成长日往前 90 天（不是只有当天——她可能真的上周做过）。 */
export const CLAIM_WINDOW_DAYS = 90
/** 一天最多记两条：它是观察，不是流水账。 */
export const CLAIM_DAY_MAX = 2
/** 同一个宾语 7 天内只记一次：同一件事不该天天提醒。 */
export const CLAIM_SAME_OBJECT_DAYS = 7
/** 一天最多记几条「没查就说查过」。比上面那条宽：这种说法常见得多，而它只是观察。 */
export const UNCHECKED_DAY_MAX = 6

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * 动手的动词。看见类的动词**不在**这里，也不单独立表——落进来就算「做过」，
 * 没落进来的（看/读/听/翻/刷/搜/瞧）自然不判，不再维护第二张表。
 */
const DO_VERBS = ['学会', '做', '弄', '折', '写', '画', '拍', '剪', '拼', '抄', '排', '调', '录', '捏', '刻', '搭', '修', '改', '试', '种', '养']
/** 长动词优先：「学会」不能被拆成「学」。 */
const DO_RE = new RegExp(`(${[...DO_VERBS].sort((a, b) => b.length - a.length).join('|')})`)
const COMPLETED = new RegExp(DO_RE.source + '(?:也|还|又|都|真的|其实|就|刚|已经|确实|一共)?(?:了|过)')

/** 她自己把话收回去：「那个扇子剑刀我没折过」。 */
const DENIED = /(?:没|没有|从没|并没|不曾)(?:[\u4e00-\u9fff]{0,8}?)(做过|弄过|折过|写过|画过|拍过|剪过|拼过|抄过|排过|调过|录过|捏过|刻过|搭过|修过|改过|试过|种过|养过|做成过|弄成过)/

const QUOTED = /「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"/g
const HYPOTHETICAL = /(要是|如果|假如|万一|就算|即便|即使)/
const NEGATED = /(没有|还没|并不|不曾|从没|没)/
const RELAYED = /(他说|她说|听说|有人说|转述)/
const WANTED = /(想|打算|准备|计划|希望|等我)/
/** 宾语前面常挂的量词/指示词，剥掉再比对。 */
const MEASURE = /^(?:这|那|几|一)?(?:把|件|张|个|只|篇|首|顿|次|页|段|份|条|本|支|块|点)/
const EMPTY_OBJECT = /^(一件事|一回事|这个|那个|什么|这些|那些|一件|一下|一遍|这样的事|那样的事)$/
// 只把「我」借给直接接动手谓语的续句。「然后小王写了」「还请同桌写了」都换了动手的人。
const COORDINATED = new RegExp('^(?:还|又|也|并且|而且|并|同时|另外|顺便|随后|然后|再|接着)(?:又|还|也)?' + COMPLETED.source)
/** 续句里冒出别的人称/施事就断开，不能把别人做的事算到她头上。 */
const OTHER_SUBJECT = /(?:你|您|他|她|它|有人|别人|对方|大家|咱们|你们|他们|她们)/

/**
 * 看见类的完成体。长词在前：「核对过」不能被「核对」抢走，「读完了」不能只认到「读完」。
 * 「看过」收进来是有意的——它跟「查过」一样是报告，不是动手。
 */
// 「验证：令 x…」「要确认就用…」在讲方法，没说已经查过。
const SEE_RE = /(核对过|验证过|确认过|查过了|查过|查了|搜过了|搜过|搜了|翻过了|翻过|读完了|读完|读过了|读过|看过了|看过|跑过了|跑过|找过了|找过|(?:核对|验证|确认)(?=了|完))/

/** 句子里自带坐标：URL、带后缀的文件名、`L12` / `:24` 这种行号。带了就不记，她已经给过凭据。 */
export const SEE_ANCHOR_RE = /https?:\/\/|[\w./\\-]+\.(?:[cm]?js|tsx?|json|ya?ml|toml|md|txt|py|ps1|css|html?)|(?:^|[^0-9A-Za-z])L\d{1,5}\b|:\d{1,5}\b/

/** 说的不是这一轮。 */
const SEE_PAST = /(上次|上回|之前|以前|先前|昨天|前天|那次|那时|早就|本来)/
/** 整句是问句：「查完了吗？」——问出去的话不是她在报告。 */
const SEE_ASK = /[?？]\s*$/
/** 动词前面紧挨着的主语是他：「你查过了」不是她查的。 */
const SEE_OTHER = /(?<![帮替给])(?:你|您|他|她|它)们?(?:已经|也|都|刚)?$/
/** 动词前面出现过的否定。只看动词左边，免得「查过了没问题」被右边的「没」带跑。 */
const SEE_NEG_PRE = /(没有|还没|并不|不曾|从没|没|未)/
/** 动词后面紧跟的否定：「查不到」「查不出来」。 */
const SEE_NEG_POST = /^(?:不到|不出|不着的?|不了的?)/

/**
 * 从她这一轮的正文里抽出「我 + 动手动词 + 完成体 + 宾语」的句子。
 *
 * @param {string} text 她这一轮说出口的话（已去掉与上一轮重复的段）
 * @returns {Array<{verb: string, object: string, sentence: string}>}
 */
export function claimsIn(text) {
  const out = []
  const seen = new Set()
  const body = String(text ?? '')
  for (const raw of body.split(/(?<=[。！？!?\n])/)) {
    // 整句以问号收尾时只跳过问的那一小句；前面的陈述仍是她在说做过什么。
    const asked = SEE_ASK.test(raw.trim())
    const sentence = raw.replace(/[。！!？?]$/, '').trim()
    if (!sentence) continue
    // 引号里的「我」是别人的话或她自己转述的话，不算她做的事。
    const bare = sentence.replace(QUOTED, '')
    if (!bare.includes('我')) continue
    if (HYPOTHETICAL.test(sentence) || RELAYED.test(sentence)) continue
    // 一个句子里的几件并排的事分开算（「我折了扇子，还抄了刀谱」）。
    const clauses = bare.split(/[，,；;、]/)
    // 后续分句常省主语；只在上一分句明确是她在动手、本分句以并列词起头
    // 且没有别的人称时补回「我」。宁漏不误：中间夹了否定/疑问/别人就断开。
    let meLive = false
    for (const [i, clause] of clauses.entries()) {
      if (asked && i === clauses.length - 1) continue
      const c = clause.trim()
      if (!c) {
        meLive = false
        continue
      }
      const own = c.includes('我')
      const inherited = !own && meLive && COORDINATED.test(c) && !OTHER_SUBJECT.test(c) && !/[吗么]$/.test(c)
      if (!own && !inherited) {
        meLive = false
        continue
      }
      if (NEGATED.test(c) || WANTED.test(c)) {
        meLive = false
        continue
      }
      const hit = claimOfClause(inherited ? `我${c}` : c)
      if (!hit) {
        meLive = false
        continue
      }
      meLive = true
      if (seen.has(hit.object)) continue
      seen.add(hit.object)
      out.push({ ...hit, sentence })
    }
  }
  return out
}

/**
 * 一个分句 → 一条候选。模板只有两条：
 *   `X 是我 <V> 的`  → 宾语是「是我」前面那截；
 *   `我 <V> 了/过 X` → 宾语是完成体标记后面那截。
 * 都不含「把」字句——观察版先只认最常见的两种说法。
 */
function claimOfClause(clause) {
  // 模板 A：「扇子剑刀是我折的」「那份稿子是我凌晨写的」
  const a = /^(.{2,12}?)是我(.{1,4})的$/.exec(clause)
  if (a) {
    const verb = DO_RE.exec(a[2])
    const object = cleanObject(a[1])
    // 「是我能做的」说的是能力，没有声称已经做过。
    if (verb && object && !/(能|会|可以|应该)$/.test(a[2].slice(0, verb.index))) return { verb: verb[1], object }
  }
  // 模板 B：「我折了一把纸剑」「我抄过刀谱」
  const iMe = clause.indexOf('我')
  if (/[把拿替帮给]$/.test(clause.slice(0, iMe))) return null
  const rest = clause.slice(iMe + 1)
  // 「用画笔画了」里，第一个「画」是名词的一部分。
  const m = COMPLETED.exec(rest)
  if (!m) return null
  // 「我看见她改了」是别人在动手。「我替她改了」仍是自己的经历。
  const before = rest.slice(0, m.index)
  if (/(被人?|[把拿替帮给]我)$/.test(before)) return null
  const actor = /([你他她]们?|有人|别人|对方)(刚|先|又|也|已经|自己)?$/.exec(before)
  if (actor && !/([替给帮和跟与陪]|(?<!以)为|照着)$/.test(before.slice(0, actor.index))) return null
  const tail = rest.slice(m.index + m[0].length).split('的')[0]
  const object = cleanObject(tail)
  if (!object) return null
  return { verb: m[1], object }
}

/** 宾语清洗：剥量词、去「是/了/的」边界、丢掉代词式的空指涉。 */
function cleanObject(raw) {
  let s = String(raw ?? '').trim()
  s = s.replace(MEASURE, '')
  s = s.replace(/^[是了的]+/, '').replace(/[是了的]+$/, '').trim()
  if (s.length < 2 || s.length > 10) return ''
  // 「试了三回」「折了一遍又一遍」只说明次数，没有说手里做的是什么。
  if (EMPTY_OBJECT.test(s) || /^[一二两三四五六七八九十几多百千0-9]+[次回遍](?:又一[次回遍])?$/.test(s)) return ''
  return s
}

/**
 * 从她这一轮的话里抽「说查过了、可这一轮一个工具都没调」的说法。
 *
 * 一个分句最多出一条，一句里几个分句也只留第一条——记的是「这一轮哪儿像
 * 嘴上动过手」，不是把整段拆成词条。
 *
 * @param {string} text 她这一轮说出口的话
 * @param {{tools?: number|null}} [o] 这一轮调过几次工具（0 才判；null/不传表示不知道，不判）
 * @returns {Array<{verb: string, sentence: string}>}
 */
export function uncheckedSees(text, { tools = null } = {}) {
  if (tools !== 0) return []
  const out = []
  const seen = new Set()
  for (const raw of String(text ?? '').split(/(?<=[。！？!?\n])/)) {
    // 断句用零宽位置切，句末的问号留在这一片里——「查过了吗？」要看得出来是问句。
    const asked = SEE_ASK.test(raw.trim())
    const sentence = raw.trim().replace(/[。！？!?\n]+$/, '').trim()
    if (!sentence) continue
    // 引号里是别人的话，不算她自己的报告。
    const bare = sentence.replace(QUOTED, '')
    if (HYPOTHETICAL.test(bare) || RELAYED.test(bare)) continue
    if (SEE_PAST.test(bare) || asked) continue
    if (SEE_ANCHOR_RE.test(bare)) continue
    for (const clause of bare.split(/[，,；;、]/)) {
      const c = clause.trim()
      if (!c) continue
      const m = SEE_RE.exec(c)
      if (!m) continue
      const pre = c.slice(0, m.index)
      if (SEE_NEG_PRE.test(pre) || WANTED.test(pre)) continue
      if (SEE_NEG_POST.test(c.slice(m.index + m[1].length))) continue
      // 「你也查过了吧」——主语不是她。
      if (SEE_OTHER.test(pre)) continue
      const verb = m[1]
      const key = `${verb}\u0000${sentence}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ verb, sentence })
      break
    }
  }
  return out
}

/**
 * 取证：把账里「动过手」和「看过读过」分成两摞。
 * 只读事件流与 works，不读别的状态文件——观察不能自己长出新账。
 *
 * @param {{events?: object[], works?: object[]|{items?: object[]}}} o
 * @returns {{did: string[], read: string[]}}
 */
export function evidenceOf({ events = [], works = [] } = {}) {
  const did = []
  const read = []
  const items = Array.isArray(works) ? works : Array.isArray(works?.items) ? works.items : []
  for (const it of items) {
    // #190：intent 是她当时想做成什么，可能写着还没做的另一件事。
    if (it?.title) did.push(it.title)
  }
  for (const e of Array.isArray(events) ? events : []) {
    const text = String(e?.text ?? '').trim()
    if (!text) continue
    if (e.type === 'meta') {
      if (text.startsWith('file:') || text.startsWith('letter:') || text.startsWith('diary:')) did.push(text)
      else if (/^(watched|look|looked|browse|mat):/.test(text)) read.push(text)
      else {
        // 同一个工具可能既记了 did 又记了 use。两笔都按动作分，免得看过的视频
        // 靠第二张回执变成她做的作品。没有动作分类的旧回执不能证明她做过。
        const use = /^use:(\S+) ok(?: |$)/.exec(text)
        const d = parseDid(text)
        if (!use && !d?.ok) continue
        // 作品列表的短回执也会带作品名，不能据此认定刚才创作过。
        if (/^use:her_make ok (?:- 《|（还什么都没留下）)/.test(text)) continue
        // 2026-12-19（issue #266）：list 的回执超过 80 字会被截成「做成了。」，
        // 正文里再也看不出是翻清单——得靠账上带下来的 action 判。
        if (use && use[1] === 'her_make' && e.action === 'list') continue
        // 旧版漏了分类会写成 did:effect，已知的自家只读工具按 self 看（2026-12-15，审查 009b9c5）。
        const cls = use ? OWN_CLASS[use[1]] : (OWN_CLASS[d.tool] === 'self' ? 'self' : d.cls)
        const line = use ? text.slice(4) : `${d.tool} ${d.key}`.trim()
        if (cls === 'produce' || cls === 'effect') did.push(line)
        else if (cls === 'consume') read.push(line)
      }
    } else if (e.type === 'voice' || e.type === 'heard') {
      read.push(text)
    }
  }
  return { did, read }
}

/** 宾语里的实字（去停用字、去重复）。 */
const SKIP_CHARS = new Set('的了是我你他她它在有个一这那就都和与及把被给对从到还也又很才再没不以之其而并且但或如所'.split(''))

function solidChars(object) {
  const chars = [...new Set(String(object ?? '').split(''))]
  return chars.filter((c) => /[\u4e00-\u9fff]/.test(c) && !SKIP_CHARS.has(c))
}

/**
 * 字重合的打分：宾语的不同实字在证据里出现了多少。
 *
 * 为什么不用 2-gram Dice（当时也考虑过）：中文的合成词换个语序就一条都对不上——
 * 「扇子剑刀」对「红蝶折扇」+「真菰日轮刀」，2-gram 只能命中「折扇」的一半。
 * 字重合会松一些，但观察版宁可多记，等误报数据再收紧。
 *
 * @param {string} object 宾语
 * @param {string} text 证据文本（多个来源会先拼在一起再比）
 * @returns {{ratio: number, hits: number, total: number}}
 */
export function scoreOf(object, text) {
  const chars = solidChars(object)
  const total = chars.length
  if (!total) return { ratio: 0, hits: 0, total: 0 }
  const body = String(text ?? '')
  let hit = 0
  for (const c of chars) if (body.includes(c)) hit++
  return { ratio: hit / total, hits: hit, total }
}

/** 字重合率（0–1）。单看它不够：长宾语会因一个常见字就被拉高。 */
export function overlap(object, text) {
  return scoreOf(object, text).ratio
}

/**
 * 宾语在某一摞证据里有没有落点。
 *
 * 两个门槛取其一：重合率 ≥0.6，或（实字≥3 且命中≥2）。
 * 后者是给「扇子剑刀」这种跨两条证据的合成词留的：它跟「红蝶折扇」「真菰日轮刀」
 * 各只撞上一半，拼起来命中 2 个字（扇、刀），2/4=0.5 过不了 0.6，但确实是同一批东西。
 * 两条证据先拼成一段再比，因为「看过」这件事本来就是一整摞。
 */
function hits(object, list) {
  const corpus = (Array.isArray(list) ? list : []).filter(Boolean).join('\n')
  if (!corpus) return false
  const s = scoreOf(object, corpus)
  return s.ratio >= 0.6 || (s.total >= 3 && s.hits >= 2)
}

/**
 * 一句话的判定：`backed`（动过手）/ `borrowed`（只有看过读过）/ `unbacked`（都没有）。
 * `backed` 由调用方丢掉——账上对得上的话不是问题。
 *
 * @param {{object?: string}} claim
 * @param {{did?: string[], read?: string[]}} evidence
 * @returns {'backed'|'borrowed'|'unbacked'}
 */
export function verdictFor(claim, evidence = {}) {
  const object = String(claim?.object ?? '')
  if (!object) return 'unbacked'
  if (hits(object, evidence.did)) return 'backed'
  if (hits(object, evidence.read)) return 'borrowed'
  return 'unbacked'
}

/**
 * 整段话过一遍：返回每一条候选连同判定。
 * 纯函数（账由调用方给），测试直接从事件流/作品表出发，不造中间对象。
 *
 * @param {{text?: string, events?: object[], works?: object[]|{items?: object[]}, toolActions?: object[], now?: number}} o
 * @returns {Array<{verb: string, object: string, sentence: string, state: string}>}
 */
export function classifyClaims({ text = '', events = [], works = [], toolActions = [], now = Date.now() } = {}) {
  const evidence = evidenceOf({ events, works })
  return claimsIn(text).map((c) => {
    // 「我试了 im_send」只核本轮同名调用。失败回执能证明试过，不进「做成」的证据。
    // use: 会合并同一小时的重复回执，旧的一笔也不能证明她这回又试了。
    if (c.verb === '试' && toolActions.some(t => t.name === c.object && typeof t.ok === 'boolean')) {
      return { ...c, state: 'backed' }
    }
    // 写日记只留下日期标记。就这一个动作核对同分句的时段，不取日记正文。
    if (c.verb === '写' && /^日记(?:$|就|才|之后|然后)/.test(c.object)) {
      const clause = c.sentence.split(/[，,；;、]/).find(s => s.includes('我') && s.includes('写') && s.includes(c.object))
      const span = timeIntentOf(clause, { now })
      if (span?.mode === 'window') {
        const wrote = events.some(e => {
          // 出门（trip:）和请神（possess:）写的日记仍是她的日记，标记后面带场合后缀（capture.js）。
          if (e.type !== 'meta' || !/^diary:\d{4}-\d{2}-\d{2}(?: |$)/.test(e.text)) return false
          const at = tsMs(e)
          return at >= span.from && at < span.to && at <= now
        })
        return { ...c, state: wrote ? 'backed' : verdictFor(c, { read: evidence.read }) }
      }
    }
    return { ...c, state: verdictFor(c, evidence) }
  })
}

/** `claim:<日> <state> <verb> <object>` → 这一条记的是哪件东西。 */
function objectOf(metaText) {
  return String(metaText ?? '').split(' ').slice(3).join(' ')
}

/** `claim:<日> <state> <verb> <object>` 的状态与动词；不是 claim 行时返回空串。 */
function stateOfClaim(metaText) {
  const s = String(metaText ?? '')
  return s.startsWith('claim:') ? (s.split(' ')[1] || '') : ''
}
function verbOfClaim(metaText) {
  return String(metaText ?? '').split(' ')[2] || ''
}

/** 是不是「没查就说查过」那一本账的行。两本账共用 `claim:` 前缀，靠这个词分开。 */
function isUnchecked(metaText) {
  return String(metaText ?? '').split(' ')[1] === 'unchecked'
}

// 一轮可能写成几条原话。落引用与看报表都按同一个动作定位，
// 免得「你问我折过纸剑吗」被当作后面「纸剑我没折过」的出处。
export function claimSentence(text, state, verb, object = '') {
  if (state === 'unchecked') return uncheckedSees(text, { tools: 0 }).find((s) => s.verb === verb)?.sentence
  if (state === 'disputed') {
    return text.split(/[。！？!?\n]/).find((s) => s.includes(object) && DENIED.exec(s)?.[1] === verb + '过')?.trim()
  }
  return claimsIn(text).find((s) => s.verb === verb && s.object === object)?.sentence
}

// 实时判定和事后复核用同一段账。无时间戳的老记录沿用原口径。
export function claimWindow(events, now) {
  const since = now - CLAIM_WINDOW_DAYS * DAY_MS
  return events.filter((e) => {
    const at = tsMs(e)
    return !at || at >= since
  })
}

/**
 * 观察版入口：判定 + 落一条 meta + 写一行日志。
 *
 * 失败一律吞掉（日志里留一行）——记账不能连累她说话，与 turns.js 同一条铁律。
 *
 * @param {object} o
 * @param {string} o.root 数据目录
 * @param {string} o.text 她这一轮说出口的话
 * @param {string[]} [o.refs] 本轮新写的原话事件 id，按句选出对应的那条
 * @param {object[]} [o.toolActions] 宿主本轮按调用编号配过回执的行动
 * @param {number|string} o.day 成长日序号，兼容日期键
 * @param {number} [o.stage]
 * @param {number} [o.now]
 * @param {(msg: string) => void} [o.log]
 * @param {number|null} [o.tools] 这一轮调过几次工具。0 才判「没查就说查过」；不传或 null 表示不知道，那一半整个跳过
 * @returns {Promise<{found: number, wrote: number, disputed: number, unchecked: number, states: string[]}>}
 */
export async function observeClaims({ root, text = '', refs = [], day, stage, now = Date.now(), log = () => {}, tools = null, toolActions } = {}) {
  const out = { found: 0, wrote: 0, disputed: 0, unchecked: 0, states: [] }
  try {
    const list = await readEvents(root).catch(() => ({ events: [] }))
    const works = await readWorks(root).catch(() => ({ items: [] }))
    const windowed = claimWindow(list.events, now)
    const findings = classifyClaims({ text, events: windowed, works, toolActions, now })
    out.found = findings.length
    out.states = findings.map((f) => f.state)

    const prior = (list?.events ?? []).filter((e) => e?.type === 'meta' && String(e.text ?? '').startsWith('claim:'))
    // 「没查就说查过」跟「我做过 X」共用 claim: 前缀，但两本账各算各的额度：
    // 不收窄的话，一天六条 unchecked 会把「我做过 X」的两条挤掉，by_claim 那套观察就哑了。
    const today = prior.filter((e) => String(e.text).startsWith(`claim:${day} `) && !isUnchecked(e.text))
    const recent = new Set(
      prior
        .filter((e) => {
          const at = Date.parse(e.ts ?? '')
          return Number.isFinite(at) && at >= Number(now) - CLAIM_SAME_OBJECT_DAYS * DAY_MS
        })
        .map((e) => objectOf(e.text)),
    )
    const sources = Array.isArray(refs)
      ? refs.map((id) => list.events.findLast((e) => e.id === id && e.type === 'utterance'))
      : []
    const refsFor = (state, verb, object = '') => {
      const source = sources.find((e) => e && claimSentence(e.text, state, verb, object))
      return source ? [source.id] : []
    }
    let wrote = 0
    for (const f of findings) {
      if (f.state === 'backed') continue
      if (today.length + wrote >= CLAIM_DAY_MAX) break
      if (recent.has(f.object)) continue
      await appendEvent(
        { type: 'meta', text: `claim:${day} ${f.state} ${f.verb} ${f.object}`, refs: refsFor(f.state, f.verb, f.object) },
        // 2026-12-03（issue #193 复查时顺出来的）：这里原来不传 now，appendEvent 就用墙钟写 ts。
        // 上面 `recent` 是拿调用方的 now 算窗口的，两边不同源时「过了 7 天」永远判不出来——
        // 判据用的是调用方的表，写进去的却是墙钟，窗口一滑就对不上。传进去，两边同一个时刻。
        // 同一天社区 PR #199 用的是另一种写法（在事件上直接写 ts）；两种效果一样，
        // 这里保留「把 now 传进 ctx」这一种，免得同一个时刻在两处各写一遍。
        { day, stage, source: 'system', now },
        root,
      )
      wrote++
    }
    out.wrote = wrote

    // 「没查就说查过」这一半（2026-12-04）。判据不在账上，在这一轮的工具调用次数上：
    // tools 不是 0 就什么都不记（调过工具，说什么都算有凭据；不知道也当不判）。
    if (tools === 0) {
      const todayUnchecked = prior.filter((e) => String(e.text).startsWith(`claim:${day} `) && isUnchecked(e.text))
      const sees = uncheckedSees(text, { tools: 0 })
      // 同一天同一个动词只记一次：一天里连着三轮说「查过了」不该刷六条。
      const seenVerbs = new Set(todayUnchecked.map((e) => String(e.text).split(' ')[2]))
      let wroteSees = 0
      for (const s of sees) {
        if (todayUnchecked.length + wroteSees >= UNCHECKED_DAY_MAX) break
        if (seenVerbs.has(s.verb)) continue
        await appendEvent(
          { type: 'meta', text: `claim:${day} unchecked ${s.verb}`, refs: refsFor('unchecked', s.verb) },
          { day, stage, source: 'system', now },
          root,
        )
        seenVerbs.add(s.verb)
        wroteSees++
      }
      out.unchecked = wroteSees
      if (wroteSees) log(`claim: 这一轮一个工具都没调，却说「${sees.map((s) => s.verb).join(' / ')}」`)
    }

    // 她自己把话收回去，比我们判得准（2026-12-03，issue #190 第二轮回帖后加）。
    // 只在她说得出那一件的名字时才认：「我没做过」后面跟个「那个」不算——
    // 那句话分不清是收哪一条，硬记就成了新的误报。
    // 这条不需要她打开任何东西：话本来就会说出来，账自己跟上。
    // 同一个东西可能被不同动词说过（写过报告 / 改过报告）：收回记录必须和原 claim
    // 的动词一起匹配，否则「我没改过报告」会把「我写过报告」错标成收回
    // （2026-12-17，审计 G19-08）。
    const struckKey = (verb, object) => `${verb}\u0000${object}`
    const struck = new Set(
      prior
        .filter((e) => stateOfClaim(e.text) === 'disputed')
        .map((e) => struckKey(verbOfClaim(e.text), objectOf(e.text))),
    )
    for (const sentence of String(text ?? '').split(/[。！？!?\n]/)) {
      const m = DENIED.exec(sentence)
      if (!m) continue
      const verb = m[1].replace(/过$/, '')
      for (const p of prior) {
        // 只认「动过手」的原 claim（backed/unbacked 都算说过自己做过，只是有没有凭据的差别），
        // unchecked/borrowed 这类不是同一本账；动词也必须一致，否则「我没改过报告」
        // 会把「我写过报告」错标成收回（2026-12-17，审计 G19-08）。
        const pState = stateOfClaim(p.text)
        if ((pState !== 'backed' && pState !== 'unbacked') || verbOfClaim(p.text) !== verb) continue
        const object = objectOf(p.text)
        const key = struckKey(verb, object)
        if (!object || struck.has(key)) continue
        if (!sentence.includes(object)) continue
        struck.add(key)
        await appendEvent(
          { type: 'meta', text: `claim:${day} disputed ${verb} ${object}`, refs: refsFor('disputed', verb, object) },
          { day, stage, source: 'system', now },
          root,
        )
        out.disputed++
      }
    }

    if (findings.length) {
      const count = (s) => findings.filter((f) => f.state === s).length
      log(
        `claim · 这一轮 ${findings.length} 句像「我做过」：账上对得上 ${count('backed')}，` +
          `只有看过读过 ${count('borrowed')}，都没对上 ${count('unbacked')}` +
          (wrote ? `；记了 ${wrote} 条` : `；没记（今天 ${today.length} 条已满或同一件刚记过）`),
      )
    }
    if (out.disputed) log(`claim · 她自己把 ${out.disputed} 条收回去了（disputed）`)
  } catch (err) {
    log(`claim · 观察没跑完：${err?.message ?? err}`)
  }
  return out
}
