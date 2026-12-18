/**
 * markup.js —— 模型侧工具调用标记的清洗（issue #25，2026-11-04）
 *
 * 症状：
 *   侧栏里她发过一整段只有
 *     </｜｜DSML｜｜ invoke>
 *     </｜｜DSML｜｜ calls>
 *   的“正文”，同一句还被她自己道歉「上一条我这边发岔了，粘了一串没用的符号」。
 *   更要紧的是这两段被写进了 `events.jsonl`，成了两条 `utterance`。
 *
 * 根因在模型侧与宿主之间，插件改不了：`deepseek-messages` 那一路偶发
 * 「只发出收尾标记、没有开标签、也没有参数」的一步（案发机器上约 500 轮 2 次）。
 * 解析器组不出一次调用，标记就被当成了 assistant 的正文。而 `turns.js` 的
 * `assistantText()` 只按 `type === 'text'` 取块、取到什么记什么，于是这串符号
 * 变成了她账本里的一句话；`home.js` 里问「上一段最后说了什么」也读同一份正文。
 *
 * 插件能做的只有一件窄事：**别把这种东西记成她的话**。所以这里只做清洗，
 * 而且刻意收窄：
 *   - 只有出现 `｜｜DSML｜｜` 才动手，正常正文一个字符都不改；
 *   - 标记旁边还有真话的，留下真话，只去掉标记；
 *   - 不猜别的工具语法、不删正文里的 `<` `>`、不动 schema、不改已有事件。
 *
 * 2026-11-21（issue #166）加了第二种兜底：模型只吐出调用体的参数段、没有 invoke 头，
 * 这段 `<parameter name="…">…</parameter>` 会按正文落盘；剥壳留话。
 *
 * 2026-11-22（issue #166 跟进，外部报告 @mxc881031 的 A–G 七形状）：上一版的判据是
 * 「壳必须包住整段」（`^…$`），实测只有 A 能剥——正文在前、壳在中间、收尾后多一个
 * 句号、`name='text'` 单引号全都不认（而且 `hasLeakedToolSyntax` 也判 false，静默），
 * 带 invoke 头 + 多参数的那种还会把参数名剥进正文（`add</parameter>`）。现在改成
 * **按配对扫参数段**：任意位置认 `<parameter name=…>…</parameter>`，只取 `name="text"`
 * 那一段的字，别的参数与 invoke/calls 外壳一并丢掉；收尾没闭合的仍然一律不动。
 *
 * 2026-11-26（issue #166 第三轮，外部报告 @mxc881031 复测）：A–G 七条在记录层
 * （`stripToolMarkup` / `stripLeakedToolSyntax`）已经全干净，只剩 `stripToolShell`
 * 自己对 F 仍原样返回——三个函数对同一段给出两个答案。这里把 F 也收进配对扫：
 * 开标签被 DSML 残标打断时先补回 `<`，仍然认不出 `text` 段就按原样返回。
 *
 * 2026-12-02（issue #193）：上面两道门都要求先看到 `parameter` 或 DSML 标记，
 * 于是**裸的壳标签**两道门都进不去——模型只吐一个 `</invoke>` 时它被当成她的正文
 * 显示出来、也不落「只剩工具调用标记」那行日志。`SHELL_TAGS` 本来就认识它，
 * 缺的是「贴着首尾的壳残留」这道门，见 `cutShellEdges()`。
 */

/**
 * 一个完整的参数段（2026-11-22，issue #166 跟进）。
 *
 * 双引号、单引号、不带引号三种写法都认；名字记进 1/2/3 组，正文在第 4 组。
 * `[\s\S]*?` 收到最近的 `</parameter>`，所以「多参数」按顺序两两配对，
 * 不会像上一版那样开口多吃一个参数、收尾落在最后，把中间的字留在正文里。
 */
const SHELL_PAIR = /<parameter\s+name\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))\s*>([\s\S]*?)<\/parameter\s*>/gi

/**
 * 参数段之外的外壳：`<invoke …>` / `</invoke>` / `</calls>` / `<function_calls>`，
 * 以及剥完剩下的孤立 `</parameter>`（DSML 分支里删掉了开标签，收尾没人管）。
 * 只在「已经认出参数段」或「已经撞上 DSML 标记」的文本上用，正常正文碰不到它。
 */
/**
 * 一个壳标签的**唯一写法**，其余常量都从它拼出来（2026-12-02 收口）。
 *
 * 收成一处的原因：同一份标签写法原来抄了四遍（`SHELL_TAGS` / `SHELL_ONE` /
 * `SHELL_LEAD` / `SHELL_TRAIL`），改一处漏三处就会互相漂。第一次漂的结果是
 * `</ invoke>`、`< invoke name="…">`（`<` 或 `/` 后面带空格）四个常量全都不认，
 * 探针二把它们照样漏成正文——模型吐标记时带不带空格不由我们决定。
 *
 * 认识：`<` 任意空白 `[/]` 任意空白 `invoke|calls|function_calls` …`>`，以及孤立的
 * `</parameter>`（DSML 分支删掉了开标签，收尾没人管）。**开**的 `<parameter …>`
 * 不在里面：正文中间提到却没写收尾的那种，按既定设计必须原样留着。
 */
const SHELL_TAG_SRC = '<\\s*/?\\s*(?:invoke|calls|function_calls)\\b[^>]*>|<\\s*/\\s*parameter\\s*>'

/** 全部壳标签（带 g，剥壳用）。别在 `.test()` 里直接用它——它会记 lastIndex。 */
const SHELL_TAGS = new RegExp(SHELL_TAG_SRC, 'gi')

/** 剥完壳剩下的尾巴：只有空白和标点才当成壳的一部分吸收掉（`</invoke>。`）。 */
const SHELL_TAIL = /^[\s。，、！？；：…—,.;:!?~)\]】」』”’>]*$/

/** 一个壳标签（不带 g，供 `.test()` / `.match()` 逐次用）。 */
const SHELL_ONE = new RegExp(SHELL_TAG_SRC, 'i')

/** 贴着行首的一串壳标签（只在那一行除了壳什么都没有时才用，见 `SHELL_LEAD_RUN`）。 */
const SHELL_LEAD = new RegExp(`^[ \\t]*(?:${SHELL_TAG_SRC}[ \\t]*)+`, 'i')

/** 贴着行尾的壳标签，连同它后面的标点尾巴（`</invoke>。`）。 */
const SHELL_TRAIL = new RegExp(`\\s*(?:${SHELL_TAG_SRC})[\\s。，、！？；：…—,.;:!?~)\\]】」』”’>]*$`, 'i')

/**
 * 贴在**中间某一行**行尾的壳（`今天风挺大。</invoke>` 后面还接着下一段）。
 *
 * `SHELL_TRAIL` 只认整段的末尾，`dropShellLines` 只认「整行只有壳」，两样都够不着
 * 这种夹在中间的——她会把 `</invoke>` 连同上一句一起说出来（issue #193 同一族）。
 *
 * 收得比上面两个都窄：壳前面必须已经是**句子收尾**（`。！？…` 这类）。
 * `你可以写 </invoke>` 是她在讲这个标签，句子没说完，留着。
 */
const LINE_END_SHELL = new RegExp(
  `([。！？…~!?"'」』）)])[ \\t]*(?:(?:${SHELL_TAG_SRC})[ \\t]*)+[。，、！？；：…—,.;:!?~)\\]】」』”’>]*$`,
  'i',
)

/**
 * 句末之后的壳，**后面还接着她的话**（`把窗关上了。</invoke>然后我坐下了。`）。
 *
 * 与 `LINE_END_SHELL` 同一条判据（壳前面必须已经是句子收尾），只是不要求贴在行尾。
 * 2026-12-03 复查：`LINE_END_SHELL` 认行尾、`SHELL_TRAIL` 认整段末尾，两样都够不着
 * 「同一行里壳后面还有话」——用户看到的就是 `把窗关上了。</invoke>然后我坐下了。`。
 * 壳前面没有句末记号的（`前半句</invoke>后半句`、`写 </invoke> 这个标签`）仍然不动。
 */
const SENTENCE_SHELL = new RegExp(
  `([。！？…~!?」』”’）)\\n])[ \\t]*(?:(?:${SHELL_TAG_SRC})[ \\t]*)+[。，、！？；：…—,.;:!?~)\\]】>]*`,
  'gi',
)
/**
 * 位置 `at` 上的壳标签是不是被引号夹着的**引用**（`她写：「</invoke>」。`）。
 *
 * 这种形状 she 在讲这个标签，删掉就是替她删字；但只看正则分不出来——
 * `SHELL_TRAIL` 会把 `</invoke>」。` 整串当残骸收走。所以额外看两边：
 * 前面紧挨着开引号、壳后面紧跟着收引号，才认定是引用。
 *
 * @param {string} text
 * @param {number} at 壳标签的起始位置
 */
function inQuotedTag(text, at) {
  const src = String(text ?? '')
  // `at` 可能落在壳前面的空白上（`SHELL_TRAIL` 的 `\s*` 会把它一起匹配进来），先跳过。
  const start = at + (src.slice(at).match(/^[ \t]*/) || [''])[0].length
  const before = src.slice(0, start).replace(/[ \t]*$/, '')
  if (!/["'「『“‘]/.test(before.slice(-1))) return false
  const sticky = new RegExp(SHELL_TAG_SRC, 'iy')
  sticky.lastIndex = start
  const m = sticky.exec(src)
  if (!m) return false
  const after = src.slice(start + m[0].length).replace(/^[ \t]*/, '')
  return /["'」』”’]/.test(after.slice(0, 1))
}

/** 同上，不带 g——`.test()` 用它，免得记 lastIndex。 */
const SENTENCE_SHELL_ONE = new RegExp(SENTENCE_SHELL.source, 'i')

/**
 * 结尾的半截壳：`我把窗关上了。</invoke`（模型把标记截断了，没写 `>`）。
 *
 * 2026-12-03 复查后**连收两次**，因为它原先会吃掉她真说的话：
 *
 * 1. 字符类改成「可打印 ASCII 且不含 `>`」。早先写 `[^>]*$` 时，
 *    `这个标签叫 \`</invoke\`，用来收尾。` 会被切成 `这个标签叫 \``——连后面的
 *    中文半句一起没了，而那句话里真正像标记的只有 `</invoke`。
 * 2. 前面必须跟**句子已经收尾的记号**（`。！？…`）或换行或整段开头。
 *    `我把窗关上了。</invoke` 是壳残留（上一句已经说完了）；
 *    `那个闭合标签就是 </invoke` 是她在说话（「就是」后面接的是名词），留着。
 *
 * 分不清就不删——与项目一贯的「宁可漏判，不可把她真说的话切掉」一致。
 */
const SHELL_HALF = '<\\s*/?\\s*(?:invoke|calls|function_calls|parameter)\\b[\\x20-\\x3d\\x3f-\\x7e]*$'
/** 半截壳前面得是「这句话已经说完了」的记号；整段开头也算。 */
const SHELL_HALF_TOP = new RegExp(`(^|[。！？…~!?\\n])([ \\t]*${SHELL_HALF})`, 'i')
/** 末尾有没有半截壳（不带捕获组，给「要不要打日志」用）。 */
const SHELL_HALF_END = new RegExp(SHELL_HALF, 'i')

/**
 * 贴着整段开头的**未闭合**参数段开标签（`<parameter name="content">`）。
 *
 * 为什么单开一条（2026-12-04，issue #205）：`SHELL_TAG_SRC` 当年故意不认开标签，
 * 理由是「正文中间提到却没写收尾的那种，按既定设计必须原样留着」——那条理由对
 * **中间**成立（她可能在讲这个标签长什么样），对**开头**不成立：一句话涉及不到
 * 以调用体开头。实测那一轮她的正文第一句就是 `<parameter name="content">补了一篇日记…`，
 * 收尾漏了，成对清洗（`SHELL_PAIR`）扫不出配对，于是界面上原样显示、也原样进账本。
 *
 * 所以只在两个条件同时成立时才认：① 贴整段开头（含前面只有空白）；② 全文没有
 * 任何 `</parameter>`。条件是「与」，缺一条都不动——成对的走 `stripToolShell` 更早
 * 那一步，中间引用的留给她。
 */
const OPEN_PARAM_LEAD = /^[ \t]*(?:<parameter\s+name\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+)\s*>[ \t]*)+/i
/** 全文里有没有参数段的收尾（不带 g，`.test()` 不记 lastIndex）。 */
const CLOSE_PARAM_ANY = /<\/parameter\s*>/i


/** 标记的核心片段。全角竖线 `｜` 是 U+FF5C，别写成半角 `|`。 */
const TOKEN = '｜｜DSML｜｜'
/** 不带 g：`.test()` 用它。带 g 的正则会记 lastIndex，第二次调用就判错。 */
const CORE = /｜｜dsml｜｜/i
/** 只管这种外壳：`<｜｜DSML｜｜ invoke>` / `</｜｜DSML｜｜ calls>` 之类。 */
const WHOLE = /<\/?｜｜DSML｜｜[^>]*>/gi

/** 这段正文里有没有工具调用标记（给「要不要打一行日志」用）。 */
export function hasToolMarkup(text) {
  const raw = String(text ?? '')
  if (CORE.test(raw)) return true
  // issue #193：裸的壳标签（`</invoke>`、`</calls>`）不含 DSML 标记，但它同样是
  // 「这一步没有正文」的证据。只认这三个标签词，`<div>`、`a < b` 碰不到。
  if (SHELL_ONE.test(raw)) return true
  // 流被截断在标签中间（`</invoke`、`<function_calls`）——末尾那半截没有 `>`。
  // 这一条**只管「要不要打那行日志」**：半闭合的标签和她真说的话分不开
  // （`那个闭合标签就是 </invoke` 也以它结尾、也没写 `>`），正文层不动它。
  return SHELL_HALF_END.test(raw)
}

/** 把 `SHELL_TAGS` 那份写法按 g 跑一遍（每次都从头，别让 lastIndex 串台）。 */
function stripShellTags(text) {
  SHELL_TAGS.lastIndex = 0
  return String(text ?? '').replace(SHELL_TAGS, '')
}

/**
 * 整段只有壳标签（`</invoke>`、`</calls>`、`</parameter>`，可带句号之类的尾巴），
 * 一句真话都没有。issue #193。
 *
 * 判据刻意窄：壳标签去掉之后，剩下的只能是空白与标点。中间夹着真话的
 * （`前半句</invoke>后半句`）不算——那是正文里提到，删了就是替她删字。
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isOnlyShell(text) {
  const t = String(text ?? '')
  if (!t.trim()) return false
  const rest = stripShellTags(t)
  return rest !== t && SHELL_TAIL.test(rest)
}

/**
 * 切掉「贴在某一句话末尾」的壳（`今天风挺大。</invoke>` → `今天风挺大。`），
 * 后面还接着别的行时也照样切——那一行已经说完了，壳是残留。
 *
 * 只在**句子已经收尾**之后动（见 `LINE_END_SHELL`）；围栏里的不动。
 */
function cutLineEndShells(text, fencedStart = null) {
  if (!text.includes('\n')) return text
  const lines = text.split('\n')
  let fenced = fencedStart
  let changed = false
  const kept = lines.map((line) => {
    const next = fenceStep(fenced, line)
    if (next !== fenced) {
      fenced = next
      return line
    }
    if (fenced) return line
    // `\r` 单独拿出来：切完要原样贴回去，不能顺手把 CRLF 改成 LF。
    const cr = line.endsWith('\r') ? '\r' : ''
    const body = cr ? line.slice(0, -1) : line
    const m = body.match(LINE_END_SHELL)
    if (!m) return line
    changed = true
    return body.slice(0, m.index + m[1].length) + cr
  })
  return changed ? kept.join('\n') : text
}

/**
 * 切掉「句子收尾之后、同一行里还接着说话」的壳（`把窗关上了。</invoke>然后我坐下了。`
 * → `把窗关上了。然后我坐下了。`）。围栏里的不动。
 */
function cutSentenceShells(text, fencedStart = null) {
  SENTENCE_SHELL.lastIndex = 0
  if (!SENTENCE_SHELL_ONE.test(text)) return text
  let out = ''
  let cursor = 0
  let m
  let changed = false
  while ((m = SENTENCE_SHELL.exec(text)) !== null) {
    if (m[0].length === 0) {
      SENTENCE_SHELL.lastIndex += 1
      continue
    }
    const at = m.index + m[1].length
    // 围栏里的是她在教人写标记，删了就是替她改代码。
    if (inFence(text, at, fencedStart)) continue
    // 引号夹着的（`她写：「</invoke>」。`）是引用，不是残骸。
    if (inQuotedTag(text, at)) continue
    // 只留「句子收尾」那一个字，壳（连同尾随空白）丢掉。
    out += text.slice(cursor, at)
    cursor = m.index + m[0].length
    changed = true
  }
  if (!changed) return text
  out += text.slice(cursor)
  return out
}

/**
 * 「这句话已经说完了」的记号。半截壳（`</invoke` 没有 `>`）**只在它后面**才当成残骸：
 * `我把窗关上了。</invoke` 是壳残留，`那个闭合标签就是 </invoke` 是她在说话。
 */
const SENTENCE_END = /[。！？…~!?"'」』）)\n]/

/**
 * 剥掉贴着首尾的壳标签，以及**独立成行**的壳标签（`话。</invoke>`、`</invoke>\n话`、
 * `第一段\n</invoke>\n第二段`）。
 *
 * 只动**边上**的和**独占一行**的那些：夹在两句真话中间同一行的
 * （`前半句</invoke>后半句`）留着——那是正文里提到，删了就是替她删字。
 * 壳标签剥完只剩空白/标点的，整段返回空串。
 *
 * @param {string} text
 * @param {{context?: string, atStart?: boolean, atEnd?: boolean}} [options] 流式用。
 *   `context` 是这段文字**前面**已经放出去的那几个字；`atStart` / `atEnd` 是「这一块
 *   是不是就是整段话的开头 / 末尾」。流里的一块往往只是整段中间的一小截，两头都不等于
 *   整段的两头——两头都按「就是边缘」去切，就会替她删掉正在讲的那个标签
 *   （2026-12-03 复查出的两处误删：`` `</invoke` `` 被吞成 `` ` ``、`你可以写 </invoke>`
 *   里的壳在流式里没了）。
 * @returns {string}
 */
function cutShellEdges(text, { context = '', atStart = true, atEnd = true, fencedStart = null } = {}) {
  let t = String(text ?? '')
  if (!t) return t
  // 整块落在代码块里时，什么都不归这里管（2026-12-06，issue #213）：块里的
  // `</invoke>` 是她要原样给人看的代码，既不能当残骸剥，也不能当「只剩壳」吞掉。
  if (fencedStart) return t
  if (!(SHELL_ONE.test(t) || SHELL_HALF_END.test(t) || OPEN_PARAM_LEAD.test(t))) return t
  const before = String(context ?? '').slice(-1)
  // 「这一块的开头，算不算整段话的开头」：真正在开头，或者上一块正好停在句末。
  const opensSegment = atStart || !before || SENTENCE_END.test(before)
  // 整段只有壳：不管在不在末尾，都是「这一步她没有正文」。
  // 但围栏里的不算——`~~~\n</invoke>\n~~~` 是她在教人写这个标签，剥完只剩围栏线，
  // 正好也满足「只剩空白和标点」，会连代码块一起吞掉。
  if (!FENCE_ANY.test(t) && isOnlyShell(t)) return ''
  // 未闭合的参数段开标签贴在整段开头（2026-12-04，issue #205）：只剥这一圈，
  // 后面全是她真说的话。三条闸一起守：开头（流里要真是这一整段的开头）、不在围栏里、
  // 全文没有收尾标签——缺一条就交回原样，宁可漏判。剥完什么都不剩时也不动：
  // 那种是「这一步她没有正文」，交给下面那几条。
  //
  // 有收尾标签的不归这里管：成对的 `content` 段走上面 `scanShellPairs` 那条老路
  // （issue #166 —— 参数不是 `text` 的整段都是调用体，不是正文，结果本来就是空）。
  if (opensSegment && !CLOSE_PARAM_ANY.test(t) && !inFence(t, 0)) {
    const opened = t.replace(OPEN_PARAM_LEAD, '')
    if (opened !== t && opened.trim()) t = opened
  }
  // 流被截断在标签中间（`我把窗关上了。</invoke`）：末尾那半截没有 `>`，
  // 上面几个带 `>` 的正则全都够不着。**只认紧跟在句末/换行/整段开头之后的**——
  // 前面还有半句话说没说完的（`那个闭合标签就是 </invoke`）留着，那是她在说话。
  // 围栏（```）里的不动：她在代码块里教人写标记时，那是内容不是残骸。
  const half = t.match(SHELL_HALF_TOP)
  if (half) {
    // `half[1]` 为空 = 这个匹配是靠 `^` 落在**这一块**的开头；那只有在它真的是整段开头、
    // 或者上一块停在句末时才算数（流里被切开的块不算）。
    const ok = half[1] ? true : opensSegment
    if (ok) {
      const at = half.index + half[1].length
      if (!inFence(t, at)) t = t.slice(0, at)
    }
  }
  t = dropShellLines(t)
  t = cutLineEndShells(t)
  // 同一行里「句子收尾 + 壳 + 接着说」（`把窗关上了。</invoke>然后我坐下了。`）：
  // 上面两条只管行尾和整段末尾，这种夹在句子中间的原来一个都不认（2026-12-03 复查）。
  t = cutSentenceShells(t)
  // 外面可能裹着两三层（`</invoke></calls>`），逐层剥到不再变。
  for (let i = 0; i < 8; i += 1) {
    const prev = t
    // 行首的壳：同样要知道「这块开头算不算整段开头」，否则流里一句
    // `你可以写 </invoke>`（壳被切在下一块开头）会被当行首残骸剥掉。
    if (!inFence(t, 0) && opensSegment) t = t.replace(SHELL_LEAD, '')
    // 这一条只认「整段正文的末尾」。流里一块的末尾后面还可能接着她的话，
    // `你可以写 </invoke>` 就是这种情况——那句还没说完，壳是她正在讲的东西。
    if (atEnd) {
      const trail = t.match(SHELL_TRAIL)
      if (trail && !inFence(t, trail.index) && !inQuotedTag(t, trail.index)) t = t.slice(0, trail.index)
    }
    if (t === prev) break
  }
  return SHELL_TAIL.test(t) ? '' : t
}

/**
 * 一串完整壳标签贴在「句子已收尾」之后的起点（`今天风挺大。</invoke>` 的 `</`）；
 * 没有就 -1。流式用：这种位置到底是残骸、还是她在讲这个标签，得看下一块写的是什么。
 * @param {string} text
 * @returns {number}
 */
export function shellResidueStart(text) {
  const m = String(text ?? '').match(LINE_END_SHELL)
  return m ? m.index + m[1].length : -1
}

/** 这一行是不是只由壳标签和空白标点组成（`</invoke>`、`  </calls>。`）。 */
function isShellLine(line) {
  const t = String(line ?? '').trim()
  if (!t) return false
  const rest = stripShellTags(t)
  return rest !== t && SHELL_TAIL.test(rest)
}

/** 围栏（```` ``` ```` / `~~~`）的开合行；里面的内容是她要原样给人看的。 */
const FENCE = /^\s{0,3}(?:```|~~~)/
/** 同上，但只要这段文字里**任何一行**是围栏线就算（`FENCE` 没带 `m`，只认第一行）。 */
const FENCE_ANY = /^\s{0,3}(?:```|~~~)/m

/**
 * 这一行是不是围栏线；是的话返回 `{ch, len}`（哪种字符、几个）。
 *
 * 2026-12-06（issue #213）把「开合」从「见到围栏线就翻面」改成认字符与长度：
 * 以前 ```` ``` ```` 代码块里夹一行 `~~~` 就把围栏关掉了，块里剩下的内容会被当成
 * 正文挨清洗；Markdown 的规矩是收尾必须同一种字符、且不短于开头。
 *
 * @param {string} line
 * @returns {{ch:string, len:number}|null}
 */
export function fenceMark(line) {
  const m = String(line ?? '').match(/^[ \t]{0,3}(`{3,}|~{3,})/)
  if (!m) return null
  return { ch: m[1][0], len: m[1].length }
}

/**
 * 过一行之后的围栏状态：`null` = 在围栏外，`{ch, len}` = 在某种围栏里。
 *
 * 流式必须从上一块接着算（issue #213）：一块 delta 可能整块都落在代码块里，
 * 光看它自己分不出「这是不是围栏里」，于是块里的 `</invoke>` 会被当残骸删掉。
 *
 * @param {{ch:string, len:number}|null} state
 * @param {string} line
 */
export function fenceStep(state, line) {
  const mk = fenceMark(line)
  if (!state) return mk ? { ch: mk.ch, len: mk.len } : null
  // 收尾必须同一种字符、不短于开头；块里出现另一族的围栏线是内容，不翻面。
  if (mk && mk.ch === state.ch && mk.len >= state.len) return null
  return state
}

/** 一整段文字过完之后的围栏状态。 */
export function fenceStateAfter(text, state = null) {
  let st = state
  for (const line of String(text ?? '').split('\n')) st = fenceStep(st, line)
  return st
}

/**
 * 位置 `at` 是不是落在还没合上的围栏里（可以从 `state` 这个起点接着算）。
 *
 * 只用于「要不要剥这一圈」的判断：她在代码块里写 `</invoke>` 时不能删。
 */
export function inFence(text, at, state = null) {
  let offset = 0
  let fenced = state
  for (const line of String(text).split('\n')) {
    const lineStart = offset
    const end = offset + line.length
    // 围栏线本身不回答「这一格在不在围栏里」：开的那一行按下一行的状态算，
    // 合的那一行按自己收尾之后算——与改造前的行为一致，免得流式判断错位。
    const next = fenceStep(fenced, line)
    if (next !== fenced) {
      fenced = next
      offset = end + 1
      continue
    }
    if (at <= end) {
      if (fenced) return true
      // 审计 G09-02：行内反引号包住的照样是她要原样给人看的例子，不能当漏标记改。
      let i = 0
      while (i < line.length) {
        if (line[i] !== '`') { i += 1; continue }
        const start = i
        i += 1
        while (i < line.length && line[i] !== '`') i += 1
        if (i >= line.length) break
        if (at > lineStart + start && at < lineStart + i) return true
        i += 1
      }
      return false
    }
    offset = end + 1
  }
  return Boolean(fenced)
}

/**
 * 丢掉那些「整行只有壳标签」的行。多行正文里夹一个裸壳时（`第一段` / `</invoke>` /
 * `第二段`），它既不在首尾、又不是只有整段——`cutShellEdges` 的边缘判断够不着，
 * 留着她就「说」出一行 `</invoke>`。整行只有壳才丢，行里带真话的不动。
 *
 * 围栏里的不动：她在代码块里教人写 `</invoke>` 时那是内容，删一行就是替她改代码。
 */
function dropShellLines(text, fencedStart = null) {
  if (!text.includes('\n')) return text
  const lines = text.split('\n')
  let fenced = fencedStart
  let dropped = false
  const kept = []
  for (const line of lines) {
    const next = fenceStep(fenced, line)
    if (next !== fenced) {
      fenced = next
      kept.push(line)
      continue
    }
    if (!fenced && isShellLine(line)) {
      dropped = true
      continue
    }
    kept.push(line)
  }
  return dropped ? kept.join('\n') : text
}

/** 把 `SHELL_PAIR` 扫一遍，按出现顺序返回 `{ name, start, end, inner }`（不 splice）。 */
function scanShellPairs(source) {
  SHELL_PAIR.lastIndex = 0
  const pairs = []
  let m
  while ((m = SHELL_PAIR.exec(source)) !== null) {
    const name = (m[1] ?? m[2] ?? m[3] ?? '').trim().toLowerCase()
    pairs.push({ name, start: m.index, end: m.index + m[0].length, inner: m[4] })
    if (m[0].length === 0) SHELL_PAIR.lastIndex += 1
  }
  return pairs
}

/**
 * 剥掉漏进正文的参数壳，留下她真说的话；认不出参数段就原样返回（不加 trim）。
 *
 * 认出的形状（任意位置，不再要求包住整段）：
 *   - `<parameter name="text">话</parameter>`（单引号、不带引号也认）
 *   - 外面可能还裹着 `<invoke name="…">` / `</invoke>` / `</calls>` / `<function_calls>`
 *   - 一个调用里多个参数时，只留 `text` 那段；别的参数（`action`、`title`…）连同标签丢掉
 *   - 收尾后只剩标点的（`</invoke>。`）一起吸收
 *   - 开标签被 DSML 残标打断了 `<` 的（`<｜｜DSML｜｜ parameter name="text">`），
 *     补回那一笔再按配对扫（issue #166 的 F，2026-11-26）
 *
 * 不动的形状：收尾没闭合的、正文中间提到 `<parameter>` 而没写 `</parameter>` 的
 * ——宁可漏判，不可把她真说的话切掉。
 *
 * 2026-12-02（issue #193）：没有 `parameter` 的**裸壳标签**也走这里。整段只有壳就返回
 * 空串，壳贴在首尾就剥掉那一圈（`话。</invoke>` → `话。`）；夹在两句真话中间的不动。
 *
 * @param {string} text
 * @returns {string}
 */
export function stripToolShell(text, { context = '', atStart = true, atEnd = true, fencedStart = null, trim = true } = {}) {
  const original = String(text ?? '')
  if (!original) return original
  // issue #193：`</invoke>` / `</calls>` 这类没有参数段的壳，原来在门口就被退回去了。
  if (!/parameter/i.test(original)) return cutShellEdges(original, { context, atStart, atEnd, fencedStart })
  // issue #166 的 F（2026-11-26）：`<｜｜DSML｜｜ parameter name="text">…` 这种开标签
  // 比参数段少了 `<` 这一笔，配对扫认不出来。只把这一笔补回去，别的字符不动；
  // 补完仍然认不出 `text` 段就按原样返回——那种是 DSML 形态的调用体，不该当正文。
  // 审计 G09-02：补 `<` 这一步也不能碰围栏/行内代码里的示例；只在围栏外归一。
  const source = original.replace(/<｜｜DSML｜｜\s*(?=parameter\b)/gi, (m, offset) => {
    return inFence(original, offset, fencedStart) ? m : '<'
  })
  const normalized = source !== original
  const pairs = scanShellPairs(source)
  // issue #193：`</parameter>` 自己就含 `parameter`，但扫不出参数段——那是裸的壳收尾，
  // 交给贴着边剥的那条路，不要在这里一律原样返回。
  if (!pairs.length) return cutShellEdges(original, { context, atStart, atEnd, fencedStart })
  if (normalized && !pairs.some((p) => p.name === 'text')) return original

  let out = ''
  let cursor = 0
  for (const p of pairs) {
    out += source.slice(cursor, p.start)
    // 代码块里的参数段是她要原样给人看的代码，连壳带字一起留着（2026-12-06，issue #213）：
    // 以前整段文本交给配对扫，块里的 `<parameter name="text">` 也被抽出来、壳被删掉，
    // 她教人写的例子就变了样。
    if (inFence(source, p.start, fencedStart)) {
      out += source.slice(p.start, p.end)
    } else if (p.name === 'text') {
      // 只有 `text` 是她要说的话；其余参数是调用的一部分，不该进正文。
      out += p.inner
    }
    cursor = p.end
  }
  let tail = source.slice(cursor)
  // `</invoke>` 后面跟一个句号的那种：那是壳的尾巴，不是她又说了一句。
  // 围栏里的不按壳收——那是代码块的内容。
  if (!inFence(source, cursor, fencedStart) && SHELL_TAIL.test(tail.replace(SHELL_TAGS, ''))) tail = ''
  out += tail
  // 一次统一收尾：配对之间的 `<invoke …>` 之类也在这一步删；围栏里的原样留着。
  const done = stripShellTagsOutside(out, fencedStart)
  return trim ? done.trim() : done
}

/**
 * 只在围栏外删壳标签（2026-12-06，issue #213）。
 *
 * 逐行做，宁可漏删一个跨行的标签，也不动代码块里的字。
 */
function stripShellTagsOutside(text, fencedStart = null) {
  const src = String(text ?? '')
  if (!src.includes('</') && !src.includes('<')) return src
  let st = fencedStart
  let changed = false
  const out = src.split('\n').map((line) => {
    const next = fenceStep(st, line)
    if (next !== st) {
      st = next
      return line
    }
    if (st) return line
    const kept = line.split(/(`[^`\n]*`)/).map((part) => {
      if (part.length >= 2 && part.startsWith('`') && part.endsWith('`')) return part
      SHELL_TAGS.lastIndex = 0
      return part.replace(SHELL_TAGS, '')
    }).join('')
    if (kept !== line) changed = true
    return kept
  })
  return changed ? out.join('\n') : src
}

/**
 * 只切「贴在整段开头、且全文没有收尾」的参数段开标签（2026-12-04，issue #205）。
 *
 * 给**账本入口**用的窄刀。`stripToolMarkup()` 会把正文里成对出现的
 * `<parameter name="title">灯</parameter>` 也整段吃掉（issue #166 的口径：参数不是
 * `text` 的整段都是调用体）。对话里那是对的——显示成壳本来就是脏的；可她要是在写
 * 「我终于看清这个标签漏了收尾」这类判断，被吃掉的几个字就是她真说的话，账本不该跟着丢。
 *
 * 所以只切最常见、也最不会误伤的那一种：开标签贴着整段开头、全文没有 `</parameter>`。
 * 认不出、围栏里、剥完为空，都原样返回。
 *
 * @param {string} text
 * @returns {string}
 */
export function cutOpenParamLead(text) {
  const t = String(text ?? '')
  if (!OPEN_PARAM_LEAD.test(t)) return t
  if (CLOSE_PARAM_ANY.test(t) || inFence(t, 0)) return t
  const cut = t.replace(OPEN_PARAM_LEAD, '')
  return cut.trim() ? cut : t
}

/**
 * 去掉工具调用标记；去完什么都不剩就返回**空串**——意思是「这一步她没有正文」。
 *
 * 流被截断、标记没闭合（没有 `>`）时，从第一个残标切到行尾：那种情况下后面
 * 跟着的都是标记参数，不是她说的话。反过来，正常句子里提到这几个字符的概率
 * 极低，真提了也只是少半句，不会把她整段话清掉。
 */
export function stripToolMarkup(text, { trim = true } = {}) {
  // 先剥参数壳（issue #166）：壳里可能还裹着 DSML 残标，剥完再按老规矩洗。
  const raw = String(stripToolShell(text, { trim: false }) ?? '')
  if (!CORE.test(raw)) return trim ? raw.trim() : raw
  let t = raw.replace(WHOLE, '')
  // DSML 分支只删掉了开标签那半截（`<｜｜DSML｜｜ parameter name="text">`），
  // 后面的 `</parameter></invoke>` 没人管——这里补一刀，免得留半截壳（issue #166 的 F）。
  t = t.replace(SHELL_TAGS, '')
  const i = t.indexOf(TOKEN)
  // 残标前面通常还留着 `<` 或 `</`（`</｜｜DSML｜｜ invoke` 被截断的那一半），
  // 一起剪掉，否则她会「说」出半截左括号。
  if (i >= 0) t = t.slice(0, i).replace(/<\/?$/, '')
  return trim ? t.trim() : t
}
