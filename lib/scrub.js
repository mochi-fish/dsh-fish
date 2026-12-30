/**
 * scrub.js —— 把漏进正文的工具调用语法洗掉（2026-11-10，外部用户真机）
 *
 * 症状（两个外部用户各报了一次）：
 *   1. 她那段「正文」里明晃晃夹着一行
 *        <her_note action="list" filter="open"/>
 *      真话在前、标记在后，界面上整行都在。用户让她「正文别带这个英文」，
 *      说了也没用——那不是她想说的，是模型把一次没组起来的调用当正文吐了出来。
 *   2. `</｜｜DSML｜｜ parameter> </｜｜DSML｜｜ invoke> </｜｜DSML｜｜ calls>`
 *      这类收尾标记成串出现。`markup.js`（issue #25）只拿它防「别把标记记成她的话」，
 *      界面照旧显示——用户问到插件头上时，插件那边答「这段是空白」，
 *      因为账本里确实已经清干净了，脏的只是会话里那条 assistant 原文。
 *
 * 为什么修在这一层（`llm/stream`）而不是界面：
 *   - 宿主前端只渲染 `surfaceOp === 'append'` 的原件（`dsh-session` 的 surface 注释
 *     原话是「replacement copies stay model-only」），事后盖不掉已经落盘的那段；
 *   - 客户端插件也没有 assistant 正文的 text-transform 槽，硬接管 `conversation.chat.node`
 *     等于重写整个消息渲染器；
 *   - `llm/stream` 是宿主公开的 waterfall，模型吐一个 chunk 我们就能改一个，
 *     改完才组装成 `assistant/message` 落盘。官方 `dsh-session-title` 也这么用。
 *
 * 两条纪律，越界就不该合进来：
 *   - **只认自己认得的东西**：DSML 那一套（交给 `markup.js`），加上**本插件真注册过的
 *     工具名**的 XML 外壳。不猜别的工具语法，不动正文里的 `<` `>`——`a < b`、
 *     `<div>` 这种一个字都不改（`test/scrub.test.mjs` 钉着）。
 *   - **fail-open**：清洗自己炸了也必须原样放行。少洗一次只是多一行脏字，
 *     把流打断了是她这一轮整个说不出来。
 */

import { FISH_TOOLS, SCHEDULE_TOOLS } from './restrict.js'
import { liveFishTools, registeredToolNames } from './toolreg.js'
import {
  fenceMark,
  fenceStateAfter,
  fenceStep,
  inFence,
  isOnlyShell,
  shellResidueStart,
  stripToolMarkup,
  stripToolShell,
} from './markup.js'
import {
  hasTranscriptTail,
  pendingTail,
  stripTranscriptTail,
  transcriptStart,
} from './transcript.js'

/** `markup.js` 的核心标记（全角竖线 U+FF5C），这里只为判断「半个标记」用。 */
const DSML_LOWER = '｜｜dsml｜｜'

/** 半个标记最多能有多长；超过就当成正常正文，不再压着不发。 */
const HOLD_LIMIT = 80

/**
 * 参数壳那几个词（issue #166）。流式里 `<parameter name="te` 还没到 `>` 时，
 * 它既不是 DSML、也不是任何工具名，不压住就会直接在界面上逐字显示。
 * 压住只是「晚一点再放」，到 `>` 就放行，不会删正文。
 */
const SHELL_WORDS = ['parameter', 'invoke', 'calls', 'function_calls']

/**
 * 此刻该防哪几个工具名。
 *
 * 用活体注册记录而不是手抄表：工具改名/新增时这里跟着变，不会漏
 * （`FISH_TOOLS` 只是「还没注册过」时的基线）。`read_image` 与宿主定时任务那几样
 * 是她真能调的，一并算进来——漏出去的也可能正是它们。
 *
 * @returns {string[]}
 */
export function scrubbedToolNames() {
  // 取**并集**而不是「有活体记录就只听活体记录」：这里只是要知道「哪些名字可能是标记」，
  // 多认几个没有副作用（没人会在正文里正经写 `<her_note>`），少认一个就漏一次。
  return [
    ...new Set(
      [...FISH_TOOLS, ...liveFishTools([]), ...registeredToolNames(), ...SCHEDULE_TOOLS, 'read_image']
        .map((n) => String(n ?? '').trim())
        .filter(Boolean),
    ),
  ]
}

/** 正则里要逃的字符。工具名只会有字母数字下划线，照写一遍不亏。 */
function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 名字表没变就复用正则，免得每来一个 chunk 现编一遍。 */
const patternCache = new Map()

function patternsFor(names) {
  const key = names.join('\u0000')
  const hit = patternCache.get(key)
  if (hit) return hit
  const alt = names.map(escapeRe).join('|')
  // 「独占一行」的那一组先跑：标签自己一行时连那个换行一起收走，
  // 否则删完会留下一个空行（用户看到的就是两段之间莫名多一条空白）。
  const anyTag = `(?:<\\s*(?:${alt})\\b[^>]*>[\\s\\S]*?<\\s*\\/\\s*(?:${alt})\\s*>|<\\s*(?:${alt})\\b[^>]*\\/?>|<\\s*\\/\\s*(?:${alt})\\s*>)`
  const made = {
    ownLine: new RegExp(`(^|\\n)[ \\t]*${anyTag}[ \\t]*(\\n|$)`, 'g'),
    // 成对写的：<her_recall>{"query":"…"}</her_recall>。整块拿掉，里面是调用参数不是话。
    paired: new RegExp(`<\\s*(?:${alt})\\b[^>]*>[\\s\\S]*?<\\s*\\/\\s*(?:${alt})\\s*>`, 'gi'),
    // 自闭合或只有开标签的：<her_note action="list" filter="open"/>
    open: new RegExp(`<\\s*(?:${alt})\\b[^>]*\\/?>`, 'gi'),
    // 只剩收尾的：</her_note>
    close: new RegExp(`<\\s*\\/\\s*(?:${alt})\\s*>`, 'gi'),
    names,
  }
  patternCache.set(key, made)
  return made
}

/**
 * 上下文层注入的消息定位标记（issue #260，2026-12-16）：
 * `<cp tokens="1" text="2026-12-16 18:01:14">m01287</cp>`。
 *
 * 它不是工具调用，也不归 dsh-fish 生成；模型会把它当正文抄出来。只认带
 * `tokens` 属性的 cp 标签，不碰普通 `<cp>` / `</cp>` 这种正文写法。
 */
const CP_HEAD = '<\\s*cp(?=\\s)(?=[^<>]*\\stokens\\s*=)'
// 属性之间、等号两侧和引号内都可换行。不能一直吃到下一个 >，它可能是下一段的「3 > 2」。
const CP_ATTRS = /(?:\s+[\w:.-]+\s*=\s*(?:"[^"<>]*"|'[^'<>]*'|[^\s"'<>]+))*/.source
// 跨行的 > 可能是 Markdown 引用。只有编号和闭标签齐全，或明确写成 />，才连着下一行删。
const CP_START = CP_HEAD + CP_ATTRS
const CP_PAIR_OR_OPEN = CP_START + '(?:\\s*/?>\\s*m\\d+\\s*<\\s*/\\s*cp\\s*>|\\s*/>|[ \\t]*>)'
const CP_PARTIAL = CP_HEAD + '[^<>\\r\\n]*$'
// 流式时还可能停在最后一个属性的名字、等号或引号中间。
const CP_UNFINISHED = new RegExp('^<\\s*cp(?=\\s)' + CP_ATTRS
  + /(?:\s*\/?|\s+[\w:.-]+\s*(?:=\s*(?:"[^"<>]*|'[^'<>]*)?)?)$/.source, 'i')
const CP_MARK = new RegExp(`(^[ \\t]*)?(?:${CP_PAIR_OR_OPEN}|${CP_PARTIAL})([ \\t]*\\r?\\n)?`, 'gim')

function stripContextRefs(piece, atStart) {
  if (!piece.includes('<')) return piece
  // 先认完整的「开标签 + 编号 + 闭标签」，再判断是否独占一行。
  // 编号可能在下一行，先删开标签会把编号和闭标签漏给用户。
  return piece.replace(CP_MARK, (mark, indent, newline, at) => {
    const startsLine = at === 0 ? atStart : piece[at - 1] === '\n'
    if (startsLine && (newline || at + mark.length === piece.length)) return ''
    return (indent ?? '') + (newline ?? '')
  })
}

/**
 * 把正文切成「围栏里」和「围栏外」两半，只对围栏外那半调用 `fn`。
 *
 * 围栏 = ```` ``` ```` / `~~~` 代码块，以及行内反引号 `` ` `` 包住的一小段。
 * 她在教别人写 `<her_note action="list"/>` 时那是她要原样给人看的内容，
 * 删掉等于替她改代码（2026-12-03 复查）。
 *
 * @param {string} text
 * @param {(piece: string, startsLine: boolean) => string} fn
 */
function cutOutsideFence(text, fn, fencedStart, atStart) {
  const src = String(text ?? '')
  if (!src) return { text: src, fenced: fencedStart }
  const lines = src.split('\n')
  // pieces: { fenced: boolean, text: string }
  const pieces = []
  let fenced = fencedStart
  let run = []
  const flush = () => {
    if (!run.length) return
    pieces.push({ fenced: false, text: run.join('\n') })
    run = []
  }
  for (const line of lines) {
    // 围栏状态能从上一块接着算（2026-12-06，issue #213）：流式里一块 delta 可能
    // 整块都落在代码块里，从「围栏外」重算就会把块里的内容当正文洗掉。
    const next = fenceStep(fenced, line)
    if (next !== fenced) {
      flush()
      fenced = next
      pieces.push({ fenced: true, text: line })
      continue
    }
    if (fenced) pieces.push({ fenced: true, text: line })
    else run.push(line)
  }
  flush()
  // 围栏里的原样留着；围栏外的再过一道行内反引号（`…` 包住的同样是她要给人看的代码）。
  const text2 = pieces.map(({ fenced: isFenced, text: piece }, i) => {
    if (isFenced || !piece) return piece
    return piece.split(/(`[^`\n]*`)/).map((part, j) => {
      if (part.length >= 2 && part.startsWith('`') && part.endsWith('`')) return part
      // 刚出行内代码仍在同一行，刚出代码块则是新的一行。
      return fn(part, j === 0 && (i > 0 || atStart))
    }).join('')
  }).join('\n')
  return { text: text2, fenced }
}

/**
 * 只留围栏外、行内反引号外的字（2026-12-06，issue #213）。
 *
 * 判断「脏不脏」用。代码块与行内代码是她要原样给人看的东西，那里面的 `<her_note …>`
 * 是例子不是漏标记；围栏线本身也不留，否则 ```` ``` ```` 里的反引号会干扰行内规则。
 */
function outsideOnly(text, fencedStart = null) {
  const src = String(text ?? '')
  if (!src) return src
  let fenced = fencedStart
  const keep = []
  for (const line of src.split('\n')) {
    const next = fenceStep(fenced, line)
    if (next !== fenced) { fenced = next; continue }
    if (fenced) continue
    keep.push(line.replace(/`[^`\n]*`/g, ' '))
  }
  return keep.join('\n')
}

/** 上下文层的压缩确认标记，从 `📦 [ACP]` 到第一个 `folded at` 那一行的行尾（issue #205）。 */
const SYSTEM_NOTE = /^[ \t]*📦[ \t]*\[ACP\][\s\S]*?folded at[^\n]*(?:\n|$)/

/**
 * 上下文层的压缩完成标记（2026-12-04，issue #205）：
 *
 * ```
 * 📦 [ACP] Compressed m00001–m00060, … → 8 block(s), ~280395 tokens saved. …
 * folded at 2026-12-03 19:16:20
 * ```
 *
 * 折叠是**上下文层自己**做的，她这一步一次工具都没调；那份带时间戳的确认随后被
 * 当成上下文递到模型面前，模型把它当正文抄了出来——开头一字不差，后面才是她的话，
 * 中间还把她没看懂的从句重复了三遍。
 *
 * 认法写死到「开头 + 📦 [ACP] 到第一个 `folded at` 那一行」，不给中间留活口：
 * 正常正文不会以这个开头，它是系统层自报进度用的，不是她写的。连叠几层标记
 * （连续压缩两次）一次切干净。
 *
 * @param {string} text
 * @returns {string}
 */
export function stripSystemNote(text) {
  let t = String(text ?? '')
  if (!t) return t
  // 连续折叠可能叠很多层；32 是防异常输入的上限，正常文本远到不了。
  for (let i = 0; i < 32; i += 1) {
    const m = t.match(SYSTEM_NOTE)
    if (!m) break
    const rest = t.slice(m[0].length)
    if (!rest.trim()) return ''
    t = rest
  }
  return t.replace(/^[ \t]*\n/, '')
}

/**
 * 这段正文里有没有认得出的工具标记（给「要不要打一行日志」用）。
 * @param {string} text
 */
export function hasLeakedToolSyntax(text) {
  // 只看围栏外、行内反引号外的字（2026-12-06，issue #213）：代码块里的调用样例本来
  // 就要原样留着，拿整段去比会把「她教人怎么写」判成漏标记——多打一行日志不说，
  // 调用点还会以为该洗而洗（结果一个字符都不变）。那些地方既然不删，就谈不上脏。
  const raw = outsideOnly(String(text ?? ''))
  if (!raw) return false
  if (raw.includes('｜｜')) return true
  // 漏进来的参数壳（issue #166）：任意位置认出参数段剥完不一样就是脏的。
  if (stripToolShell(raw) !== raw) return true
  const { paired, open, close } = patternsFor(scrubbedToolNames())
  // 带 g 的正则会记 lastIndex，连着 test 两次就判错——每次都从头比。
  for (const re of [paired, open, close]) {
    re.lastIndex = 0
    if (re.test(raw)) return true
  }
  CP_MARK.lastIndex = 0
  if (CP_MARK.test(raw)) return true
  // 没写完的残标（`<her_note action="li`，没有 `>`）：上面三条正则都要求闭合的 `>`。
  // 漏认的后果不是显示一行脏字，而是 `turns.js` 觉得「没脏」跳过整段清洗，
  // 残标原样进账本（2026-12-06，issue #213）。只认本插件真注册过的名字，不碰普通正文。
  for (const name of scrubbedToolNames()) {
    // 与 patternsFor 的 gi 口径一致：大写写出的残标也算漏（审计 G09-11）。
    const at = raw.search(new RegExp(`<${name}`, 'i'))
    if (at < 0) continue
    // 与 stripLeakedToolSyntax 同一条判据（2026-12-03 复查）：名字后面是属性名或自闭合
    // 斜杠，才算真被截断；跟的是中文，说明她在讲这个标签，不算。
    const after = raw.slice(at + 1 + name.length).replace(/^[ \t]+/, '')
    if (!after || !/^[A-Za-z/]/.test(after)) continue
    const nl = raw.indexOf('\n', at)
    const line = raw.slice(at, nl < 0 ? raw.length : nl)
    if (!line.includes('>')) return true
  }
  return false
}

/**
 * 去掉漏进正文的工具标记；去完什么都不剩就返回**空串**——意思是「这一步她没有正文」。
 *
 * @param {string} text
 * @param {{trim?: boolean}} [options] 流式增量里要关掉 trim：一段一段各自 trim 会把
 *   词与词之间的空格吃掉，拼起来就粘成一片。
 */
export function stripLeakedToolSyntax(text, {
  trim = true, context = '', atStart = true, atEnd = true, fencedStart = null,
} = {}) {
  let t = String(text ?? '')
  if (!t) return t

  const before = t
  // 先剥参数段（issue #166 / 2026-11-22 跟进）：`<parameter name="text">…</parameter></invoke>`
  // 不管是包住整段、在末尾还是在中间，剥完里面的字就是她真说的话，后面照常过一遍老清洗。
  //
  // `context` 是这段文字**前面**已经放出去的字（流式才需要，2026-12-03）：一块往往只是
  // 整段话中间的一小截，光看它自己的开头分不清「残骸」和「她正在讲这个标签」。
  // `fencedStart` 同理：这块是不是从代码块中间开始的（2026-12-06，issue #213）。
  t = stripToolShell(t, { context, atStart, atEnd, fencedStart, trim })
  if (t.includes('｜｜')) {
    // 只在围栏/行内代码之外清 DSML 残标（G09-02）；与 hasLeakedToolSyntax 的
    // outsideOnly 口径一致，代码块里的示例一个字不动。
    const masked = cutOutsideFence(
      t,
      (piece) => stripToolMarkup(piece, { trim: false }),
      fencedStart,
      atStart,
    )
    t = masked.text
  }
  const { ownLine, paired, open, close, names } = patternsFor(scrubbedToolNames())
  // 围栏（代码块 / 行内反引号）里的是她要原样给人看的内容，不许删（2026-12-03 复查）。
  // 她在教别人写 `<her_note action="list"/>` 时那就是代码，删掉等于替她改代码——
  // 与 markup.js 那一侧给 `</invoke>` 加的围栏保护是同一条规矩。
  t = cutOutsideFence(t, (piece, startsLine) => stripContextRefs(
    piece.replace(ownLine, '$1').replace(paired, '').replace(open, '').replace(close, ''), startsLine,
  ), fencedStart, atStart).text

  // 没闭合的残标（流被截断、或者模型写到一半停住）：从它开始切到**这一行的行尾**。
  // 和 markup.js 处理残 DSML 是同一个道理——这一行后面跟着的是参数，不是她的话。
  //
  // 2026-12-03 复查修正：这里过去写的是 `t = t.slice(0, at)`，切的是**整段末尾**，
  // 与上面这行注释说的「行尾」不符。于是
  //   `我先说一句。<her_note action="list"\n第二段真话。`
  // 把第二段整段真话一起吞了（`fish-e2e-chain2.mjs` 的 R 组实测）。残标只可能污染
  // 它自己那一行，行后面的内容是另一段话——留着。
  for (const name of names) {
    // 与 hasLeakedToolSyntax / patternsFor 同一口径，不区分大小写。
    const at = t.search(new RegExp(`<${name}`, 'i'))
    if (at < 0) continue
    // 代码块里的 `<her_note` 是她要原样给人看的代码，不能当残标切掉（2026-12-06，issue #213）。
    if (inFence(t, at, fencedStart)) continue
    if (t.slice(at).includes('>')) continue
    // 2026-12-03 复查：半个标记后面跟着的是中文，说明她在**讲**这个名字，不是在调它。
    //   `那个标签是 <her_note 这样的。`  ← 她的句子（旧版被切成 `那个标签是`，后半句没了）
    //   `我先看看。<her_note action="li`  ← 真被截断的调用（后面是属性，照切）
    // 判据：名字后面第一个非空白字符是「属性名或自闭合斜杠」才算真被截断——属性名
    // 一定从字母开始，自闭合是 `/`。别的 ASCII 都不算（`正则里写 <her_note\b 就能认。`
    // 是她在写正则，那个 `\` 不是属性）。宁可漏切一次脏字，不替她删掉半句真话。
    const after = t.slice(at + 1 + name.length).replace(/^[ \t]+/, '')
    if (after && !/^[A-Za-z/]/.test(after)) continue
    const nl = t.indexOf('\n', at)
    const lineStart = t.lastIndexOf('\n', at) + 1
    const alone = t.slice(lineStart, at).trim() === ''
    if (nl < 0) {
      // 残标在最后一行：它自己那一行从头切掉。
      t = alone ? t.slice(0, lineStart) : t.slice(0, at)
    } else if (alone) {
      // 整行只有这半个标记：连这一行一起丢，不留空行。
      t = t.slice(0, lineStart) + t.slice(nl + 1)
    } else {
      // 前面还有她的话：只切到行尾，后面的行一个字不动。
      t = t.slice(0, at) + t.slice(nl)
    }
  }

  if (t !== before) {
    // 只清理「删出来的空」：删掉一整行后留下的空行、行尾空格。
    t = t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
  }
  if (!trim) return t
  return t.trim()
}

/**
 * 这个尾巴是不是「一个字都没说完的标记」。
 *
 * 只认两种开头：DSML 那串，和本插件真注册过的工具名。所以 `a < b`、
 * `x <div>` 这类正常正文不会被压住不发（它们后面一到 `>` 就放行，
 * 或者根本不像标记，当场放行）。
 */
function looksPartialMarker(tail) {
  if (!tail.startsWith('<') || tail.includes('>')) return false
  // 带时间和工具名的定位标记会超过普通前缀的长度上限，属性仍可跨行。
  if (tail.length > HOLD_LIMIT) return !tail.includes('`') && CP_UNFINISHED.test(tail)
  // `<` 或 `</` 后面可能还带着空格（`</ invoke>` 这类，模型吐标记时不带空格不由我们决定）。
  // 不省掉这几格，`</ inv` 会被当成正常正文当场放出去，下一块再拼 `oke>` 时
  // 界面上已经多出半截壳了。
  const body = (tail.startsWith('</') ? tail.slice(2) : tail.slice(1)).trimStart().toLowerCase()
  if (!body) return true // 只有一个 '<'，先压着看下一块
  if (DSML_LOWER.startsWith(body)) return true
  if (body.startsWith(DSML_LOWER)) return true
  // 未闭合的 cp 定位标记（issue #260，2026-12-16）：`<cp tokens=...`、`</cp` 都先压住。
  // 开标签的属性可以跨行（PR #261 复查，2026-12-16）：只挡反引号，不按换行提前放行，
  // 否则 `<cp tokens="1"\n type="x">` 的开标签会被拆成半截漏出去。
  if (body === 'c' || body === 'cp' || /^cp[\s/]/.test(body)) return !tail.includes('`')
  for (const w of SHELL_WORDS) {
    if (w.startsWith(body) || body.startsWith(w)) return true
  }
  for (const name of scrubbedToolNames()) {
    const n = name.toLowerCase()
    if (n.startsWith(body) || body.startsWith(n)) return true
  }
  return false
}

// 开标签到了，编号或闭标签还在路上。编号前后可换行。刚闭合时等下一块判断是否独占一行。
const CP_PENDING = new RegExp(CP_START + '\\s*/?>\\s*(?:m\\d*\\s*)?(?:<\\s*(?:/\\s*)?(?:c|cp\\s*)?(?:>[ \\t]*\\r?)?)?$', 'i')

// 只记这一行是否已有左反引号，普通文字照发。遇到标记才等右反引号或换行。
function inlineStart(text, continued) {
  const start = text.lastIndexOf('\n') + 1
  if (fenceMark(text.slice(start))) return -1
  let open = continued && !start ? 0 : -1
  for (let i = text.indexOf('`', start); i >= 0; i = text.indexOf('`', i + 1)) {
    open = open < 0 ? i : -1
  }
  return open
}

/** 留下还不能分清是标记、正文还是代码的尾巴。 */
function riskyStart(text, inline, atStart) {
  const at = text.lastIndexOf('<')
  const partial = at >= 0 && looksPartialMarker(text.slice(at)) ? at : -1
  const cp = text.search(CP_PENDING)
  const start = text.lastIndexOf('\n') + 1
  const open = inlineStart(text, inline)
  let code = open >= 0 ? text.indexOf('<', open) : -1
  // 普通比较式或 HTML 不会被洗掉，没必要等到代码结束才显示。
  if (code >= 0 && !hasLeakedToolSyntax(text.slice(code))) code = -1
  // 围栏开头的几个字符也可能分散在不同块里。
  if (/^[ \t]{0,3}(?:`+|~+)$/.test(text.slice(start))) code = start
  const cuts = [partial, cp, code].filter((n) => n >= 0)
  const cut = cuts.length ? Math.min(...cuts) : text.length
  // 这一行还只有缩进时，先不放出空格，等看清是不是单独一行的标记。
  const line = text.lastIndexOf('\n', cut - 1) + 1
  if (cut > line && (line || atStart) && /^[ \t]+$/.test(text.slice(line, cut))) return line
  return cut < text.length ? cut : -1
}

/**
 * 增量清洗。
 *
 * 两种「被 chunk 切开」都要接住：
 *   - 工具标记：`</｜｜DS` + `ML｜｜ invoke>` —— 压住像半个 `<…>` 的尾巴；
 *   - 对话记录标记：`us` + `er 你好` —— 压住当前行还没写完的尾巴，
 *     否则 `user` 被拆成两半各放出去，两条 delta 拼起来照样是那句假台词。
 *
 * 第三种是「认出来之后」：一旦撞上标记，后面整段都不要了（`stopped`），
 * 直到这一条流结束——中断流走的就是这条路径。
 */
function createWasher() {
  let held = ''       // 像半个 `<…>` 的尾巴
  let queue = ''      // 当前这一行还没敢放出去的字（可能正写成一个标记词）
  let queueAtStart = true // 那截压着的字，本身是不是从行首开始的
  let stopped = false // 已经撞上对话记录：后面整段都不要
  let atLineStart = true // 下一段要喂进来的字，起点在不在行首
  let emitted = ''    // 已经放出去的字（末尾几个就够），给半截壳判「前面说完了没有」用
  let tailShell = ''  // 贴在句末后面的一串完整壳（`今天风挺大。</invoke>`），等下一块判是残骸还是她在讲
  let tailShellAtStart = true // 压着的那串壳，本身是不是从行首开始的（并回 queue 时要还原）
  // 已经放出去的部分停在围栏里的哪一边（2026-12-06，issue #213）：一块 delta 可能
  // 一整块都落在代码块里，围栏状态必须从上一块接着算，不能每块都从「围栏外」重来。
  let fence = null
  let inline = false

  /** 在这段文字里找对话记录标记；不在行首时补个哨兵，免得把 chunk 开头误当成行首。 */
  function scan(out, atStart, options) {
    if (!out) return -1
    const probe = atStart ? out : `\u0000${out}`
    const at = transcriptStart(probe, options)
    return at < 0 ? -1 : at - (atStart ? 0 : 1)
  }

  /**
   * 把一段干净文本切掉「可能还没写完的标记词」，剩下的放出去。
   * @returns {string} 可以放出去的部分
   */
  function release(clean, atStart) {
    // 来信抬头、标记词都要多看几个字才认得出，先压住；代码块里的本来就不切，不压。
    const hold = fence ? 0 : pendingTail(clean, atStart)
    if (!hold) {
      // 没有要压的：下一段接着这一行写，除非这一行刚结束。
      atLineStart = clean ? clean.endsWith('\n') : atStart
      return clean
    }
    const from = clean.length - hold
    queue = clean.slice(from)
    queueAtStart = clean.lastIndexOf('\n', from) >= 0 ? true : atStart
    // 压住的是整行，里面的反引号下一段会再数一遍，这里先退回去（2026-12-30）。
    if (queue.includes('`')) inline = false
    // 下一段先接上这截压着的字，再从它所在的位置往后算行首。
    atLineStart = queueAtStart
    return clean.slice(0, from)
  }

  return {
    /** 喂一段 text-delta，返回这一刻可以放出去的干净文本（可能是空串）。 */
    delta(text) {
      if (stopped) return ''
      let incoming = String(text ?? '')
      // 空块不算「下一块」：压着的那串壳继续等真正的内容。
      if (!incoming && tailShell) return ''
      // 上一块末尾压着的那串壳（`今天风挺大。</invoke>`）：要看这一块**接着写的是什么**。
      // 换行/标点收尾 = 那是壳残骸，丢掉；接着她的字 = 她在讲这个标签，原样并回去。
      if (tailShell) {
        const shell = tailShell
        tailShell = ''
        // 下一块开头是「空白 / 标点 / 换行」= 那是壳的尾巴（`话。</invoke>。`、`话。</invoke>\n`），
        // 连她那串没写完的标点一起丢——整段末尾的 `SHELL_TAIL` 也是这么收的；
        // 换行保留，那是段落结构，不是壳。接着她的字才认定「她在讲这个标签」。
        const dropped = incoming.match(/^[ \t]*[。，、！？；：…—,.;:!?~)\]】」』”’>]*([ \t]*\r?\n|$)/)
        if (dropped) {
          const nl = dropped[1].includes('\n') ? '\n' : ''
          incoming = nl + incoming.slice(dropped[0].length)
        } else {
          // 并回去时要还原它自己的起点：贴在句末后面的那串壳不是行首开头，
          // 整块就是一个壳的（`</invoke>`）才是——差这一格，后面的半截壳判据会整条错判。
          queue = shell + queue
          queueAtStart = tailShellAtStart
        }
      }
      // queue 来自标记前面尚未放出去的正文，必须排在 held 前面。
      const buf0 = queue + held + incoming
      const atStart = queue ? queueAtStart : atLineStart
      held = ''
      queue = ''
      const cut = riskyStart(buf0, inline, atStart)
      // cut === 0 是「整段都像没写完的标记」：全部压着，一个字都不放。
      let out = cut < 0 ? buf0 : buf0.slice(0, cut)
      if (cut >= 0) held = buf0.slice(cut)
      // 末尾那串完整壳先压着（2026-12-03）：一块 delta 的末尾不是整段话的末尾，
      // `今天风挺大。</invoke>` 后面可能是换行（残骸）、也可能是「这个标签」（她在讲）。
      if (cut < 0) {
        const residue = shellResidueStart(out)
        if (residue >= 0) {
          tailShell = out.slice(residue)
          tailShellAtStart = false
          out = out.slice(0, residue)
        } else if (isOnlyShell(out)) {
          // 这一块**整个**就是一个壳（`</invoke>`）。它可能是一整轮只有这个（issue #193），
          // 也可能是她把标签切在了两块中间、下一块接着写字（`话。` + `</invoke>` + `然后…`）。
          // 同样压到下一块再判：接着写字就是她在讲，收尾/换行就是残骸。
          tailShell = out
          tailShellAtStart = atStart
          out = ''
        }
      }
      if (!out) return ''

      // `context` 是已经放出去的字（2026-12-03）：这一段往往只是整段话中间的一小截，
      // 它自己开头的那两个字说明不了「上句说完了没有」。不给它，半截壳会被
      // 按「在开头」当成残骸切掉——`` `</invoke` `` 会只剩一个反引号。
      // `atEnd: false`：一块 delta 的末尾不是整段话的末尾，`你可以写 </invoke>` 后面
      // 还跟着「这个标签」，按末尾去剥就把她正在讲的那个标签删了。
      //
      // `fencedStart`：这一块开头是不是已经在代码块里（2026-12-06，issue #213）。
      // `fence` 只按**真放出去的那截**推进：压着的半截壳后面可能带换行，提前推进会错位。
      // 左反引号可能已交给界面，只补给本次识别，不能输出两次。
      const prefix = inline ? '`' : ''
      const clean = stripLeakedToolSyntax(prefix + out, {
        trim: false, context: emitted, atStart, atEnd: false, fencedStart: fence,
      }).slice(prefix.length)
      const fencedStart = fence
      // 围栏只认行首的。这一块要是从行中间接着写的，垫一个字，别把行中间的 ``` 当成开了代码块。
      fence = fenceStateAfter(atStart ? out : `\u0000${out}`, fence)
      inline = !fence && inlineStart(out, inline) >= 0
      const at = scan(clean, atStart, { atEnd: false, fencedStart })
      if (at >= 0) {
        stopped = true
        return clean.slice(0, at).replace(/[ \t]+$/, '')
      }
      const kept = release(clean, atStart)
      if (kept) emitted = (emitted + kept).slice(-8)
      return kept
    },
    /** 收尾：把压着的那点字洗一遍放出去。 */
    flush() {
      const t = queue + held + tailShell
      const atStart = queue ? queueAtStart : atLineStart
      tailShell = ''
      held = ''
      queue = ''
      if (stopped || !t) return ''
      // flush 发生在块收尾：这段的末尾**就是**这一块的末尾，`atEnd` 用默认的 true。
      const clean = stripLeakedToolSyntax(t, { trim: false, context: emitted, atStart, fencedStart: fence })
      const at = scan(clean, atStart, { fencedStart: fence })
      if (at >= 0) {
        stopped = true
        return clean.slice(0, at).replace(/[ \t]+$/, '')
      }
      return clean
    },
  }
}

/** 洗一个已经组装好的 text block（`block-end` 带的那个是最终正文）。 */
function washBlock(block, { log } = {}) {
  if (!block || typeof block !== 'object') return block
  if (block.type !== 'text' || typeof block.text !== 'string') return block
  // 两道：先工具标记（2026-11-10），再她自己续写的对话记录（W49，2026-11-11）。
  // 只挂在 block-end 上做后一道——增量里标记可能被切在 chunk 之间，
  // 逐块切会把「user」拆成「us」+「er」两半各放出去；block-end 拿的是整段。
  const before = block.text
  const tooled = stripLeakedToolSyntax(before)
  const clean = hasTranscriptTail(tooled) ? stripTranscriptTail(tooled) : tooled
  if (clean === before) return block
  // 两道的账分开记：日志里写清是工具标记还是她自己续写的对话记录，
  // 否则事后只看这一行分不出是哪一道动的手（2026-11-26 假 user 行那份报告）。
  const parts = []
  if (tooled !== before) parts.push(`工具标记 ${before.length - tooled.length} 字`)
  if (clean !== tooled) parts.push(`续写的对话记录 ${tooled.length - clean.length} 字`)
  try {
    log?.(`[dsh-fish] 正文里漏出的${parts.join('、')}已清掉`)
  } catch { /* 日志失败不影响放行 */ }
  return { ...block, text: clean }
}

/**
 * 把一条模型流逐 chunk 洗一遍。
 *
 * 两处都要洗，理由在宿主 `dsh-llm/lib/types/assembler.js`：
 *   - `block-end` 里 `partial.block = chunk.block`，`assemble()` 优先返回它
 *     → **最终落盘的那份正文取自 block-end**；
 *   - 流被打断时 `interruptedBlocks()` 用**累加起来的 delta** 组装
 *     → 只洗 block-end 会在中断那一轮漏掉。
 */
/**
 * 「洗完之后一个字都不剩」的错误码。
 *
 * 模型偶尔不调工具、只在正文里吐一串工具标记（`<her_note …/>`、`｜｜DSML｜｜…`）；
 * 我们把它洗掉以后这条 assistant/message 的 text 就是空的，而宿主的 `step()` 只看
 * 「有没有 tool-call 块」——没有就 `return { kind: 'completed' }`，用户看到的是
 * 「已完成」加一片空白。所以这里主动把 finish 改写成 error，让宿主走
 * 「这次请求没成」那条路（`REQUEST_END_EVENTS`），再由 `attachStreamScrub` 自己接住重来一次。
 */
export const EMPTY_AFTER_SCRUB = 'EMPTY_AFTER_SCRUB'

/**
 * 宿主在一次模型请求结束后派发的事件。0.3 只在失败时派发 `agent/request-error`，错误在
 * `payload.failure`；0.4 改名 `agent/request-finish`，成不成功都派发，错误在
 * `payload.reason.failure`。一个宿主只会派发其中一个，所以两个都挂。
 */
const REQUEST_END_EVENTS = ['agent/request-error', 'agent/request-finish']

/** `finish` 是不是「本该有句话、却被洗成了空」。 */
function scrubbedEmpty(chunk, { textSeen, textKept, hasToolCall }) {
  const reason = chunk?.reason
  const kind = typeof reason === 'string' ? reason : reason?.kind
  return kind === 'stop' && textSeen && !textKept && !hasToolCall
}

async function* washStream(source, { log } = {}) {
  if (!source || typeof source?.[Symbol.asyncIterator] !== 'function') return
  const washer = createWasher()
  let lastIndex = 0
  let done = false
  let textSeen = false
  let textKept = false
  let hasToolCall = false

  for await (const chunk of source) {
    try {
      if (!chunk || typeof chunk !== 'object') {
        yield chunk
        continue
      }
      if (chunk.type === 'text-delta') {
        if (Number.isInteger(chunk.index)) lastIndex = chunk.index
        const text = washer.delta(chunk.text)
        yield text === chunk.text ? chunk : { ...chunk, text }
        continue
      }
      if (chunk.type === 'tool-call-delta') {
        hasToolCall = true
        yield chunk
        continue
      }
      // 块收尾/整轮收尾之前，把压着的那点字放出去，别把它吞掉。
      if (chunk.type === 'block-end' || chunk.type === 'finish' || chunk.type === 'error') {
        const held = washer.flush()
        if (held) yield { type: 'text-delta', index: lastIndex, text: held }
        if (chunk.type === 'block-end') {
          if (chunk.block?.type === 'tool-call') hasToolCall = true
          const block = washBlock(chunk.block, { log })
          if (block?.type === 'text') {
            if (String(chunk.block?.text ?? '').trim()) textSeen = true
            if (String(block.text ?? '').trim()) textKept = true
          }
          yield block === chunk.block ? chunk : { ...chunk, block }
        } else {
          done = true
          if (chunk.type === 'finish' && scrubbedEmpty(chunk, { textSeen, textKept, hasToolCall })) {
            try {
              log?.('[dsh-fish] 这一轮正文洗成空（整段都是工具标记），让宿主重来一次')
            } catch { /* 日志失败不影响改写 */ }
            yield {
              ...chunk,
              reason: {
                kind: 'error',
                failure: {
                  code: EMPTY_AFTER_SCRUB,
                  message: '模型这一轮只吐出了工具调用标记，正文清空后为空',
                },
              },
            }
          } else {
            yield chunk
          }
        }
        continue
      }
      yield chunk
    } catch {
      // fail-open：这一段洗不动就原样放行，绝不把整条流带塌。
      yield chunk
    }
  }

  // 流就这么断了（没等来 finish）：压着的那点字也得放出去。
  if (!done) {
    const held = washer.flush()
    if (held) yield { type: 'text-delta', index: lastIndex, text: held }
  }
}

/**
 * 接住自己刚抛出去的 `EMPTY_AFTER_SCRUB`：同一个 `turn:step` 只重来一次。
 *
 * 宿主 `step()` 收到 `REQUEST_END_EVENTS` 的 `{ kind: 'retry' }` 会重新请求同一个
 * step，不会重复追加 user/message；第二次还空就把错误交回宿主，让它按失败结束
 * （而不是再骗人一次「已完成」）。`llm-retry` 那个插件只认它自己的 retryableCodes，
 * 不会接这个码，所以必须由我们在这里接。
 */
function emptyRetryHandler(agent, { log } = {}) {
  const tried = new Set()
  let lastTurn
  return (payload, next) => {
    let code = ''
    try {
      code = String((payload?.failure ?? payload?.reason?.failure)?.code ?? '')
    } catch {
      return next()
    }
    if (code !== EMPTY_AFTER_SCRUB) return next()
    // 别的 agent（别的会话/别的插件实例）的空正文不归我们管。
    if (payload?.agent && agent && payload.agent !== agent) return next()
    const turn = payload?.turn
    const step = payload?.step
    if (turn !== lastTurn) {
      tried.clear()
      lastTurn = turn
    }
    const key = `${turn}:${step}`
    if (tried.has(key)) {
      try {
        log?.('[dsh-fish] 空正文：重来一次还是只有工具标记，交给宿主报错')
      } catch { /* ignore */ }
      return next()
    }
    tried.add(key)
    try {
      log?.('[dsh-fish] 空正文：让宿主把这一步重来一次')
    } catch { /* ignore */ }
    return Promise.resolve({ kind: 'retry' })
  }
}

/**
 * 把清洗挂到这条 agent 的 `llm/stream` 上。
 *
 * 挂不上不算失败（老宿主没有这个 waterfall）：返回 undefined，她只是接着漏。
 *
 * **为什么要认 sessionId**：宿主的 `llm/stream` 是把 `this`（LlmRuntime 实例）当
 * thisArg 派发的，而 LlmRuntime 上并没有 `[Context.filter]`——cordis 那句
 * `hook.global || !filter || filter.call(...)` 于是恒真，**挂在哪个 ctx 上都对全进程
 * 所有会话生效**（`dsh-session-title` 那条还显式写了 `{ global: true }`）。
 * 所以这里不能靠作用域，只能自己认：只洗 `options.sessionId` 一模一样的流
 * （`dsh-agent-loop` 组请求时写死 `sessionId: this.session.id`）。
 * 认不准就不洗——宁可她自己漏一行，不可去改别人的会话。
 *
 * @param {object} agent
 * @param {{ log?: Function, sessionId?: string }} [options]
 * @returns {(() => void)|undefined}
 */
export function attachStreamScrub(agent, { log, sessionId } = {}) {
  const ctx = agent?.ctx
  if (!ctx || typeof ctx.on !== 'function') return undefined
  const want = String(sessionId ?? agent?.session?.header?.id ?? agent?.session?.id ?? '')
  const offs = []
  try {
    // prepend: true —— 排在最外层先拿到流，别让别的插件先看到脏字。
    const off = ctx.on('llm/stream', (options, next) => {
      const got = String(options?.sessionId ?? '')
      // 认不出来、或不是她这一间：一个字节都不碰。
      if (!want || got !== want) return next()
      return washStream(next(), { log })
    }, { prepend: true })
    if (typeof off === 'function') offs.push(off)
  } catch { /* 老宿主没有这个 waterfall：她只是接着漏 */ }
  // 洗成空的那一轮由我们自己接住重来一次（见 emptyRetryHandler）。
  const retry = emptyRetryHandler(agent, { log })
  for (const event of REQUEST_END_EVENTS) {
    try {
      const off = ctx.on(event, retry, { prepend: true })
      if (typeof off === 'function') offs.push(off)
    } catch { /* 宿主没有这个事件：空正文照旧算「已完成」 */ }
  }
  if (!offs.length) return undefined
  return () => {
    for (const off of offs) {
      try {
        off()
      } catch { /* 摘不掉也不该把拆插件带塌 */ }
    }
  }
}
