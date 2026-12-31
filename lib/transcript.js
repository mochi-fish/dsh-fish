/**
 * transcript.js —— 把「她自己续写的对话记录」从正文里切掉（2026-11-11，W49）
 *
 * 症状（外部用户真机，dsh-fish 0.9.7-fix.1，两天内从 0% 爬到 19%）：
 *   她的回复末尾会往下接着写对话记录，形态是
 *     <她真说的话>
 *     user <凭空编的、对方「下一句」会说的话>
 *     assistant <她接着编的、自己「下一句」会说的话>
 *   后半段是纯虚构：对方没说过 those 话，有时连地名都是现编的
 *   （例：整条会话里只有她自己写出过「浙西川藏线」，下一轮她当既成事实用）。
 *
 * 为什么必须切（而不是「让她注意点」）：
 *   同一段正文有四个出口——`talk-recent.json` 的「上次我们说到这」、
 *   `events.jsonl` 的 `utterance`、`utterance` 进了 `wontCount`/`consistency`
 *   这些尺子、以及 `home.js` 问「上一个房间最后说了什么」。存下来又送回提示词，
 *   就是自增强：她每轮都看见自己以前这么写，于是越写越顺。这在源头才断得掉。
 *
 * 判据只认**行首标记**，不猜句式：
 *   - 行首（允许前置的空格、引用符 `>`、列表符、`#`、`-`）出现
 *     `user` / `assistant` / `human` / `用户` / `助手`；
 *   - 英文那几个后面必须跟冒号、行尾、或者「空格 + 非英文字母」——
 *     所以正常句子里的 `user experience`、`AI agent` 不会被当成标记；
 *   - 中文那两个只要在行首独立成词就算（真机用例是 `用户 嗯嗯`）；
 *   - 把这个词当**一个词来讲**的不算（`user 这个词…`、`user 和 assistant 是…`），
 *     代码块里的也不算（2026-12-30）。
 *
 * 两条纪律：
 *   - **只切不改写**：从标记那一行起整段丢掉，前面一个字符都不动。
 *     红线是「不许替她改写」，切尾巴是**少记一句**，改写是**替她说**。
 *   - 宁可少留一句真话，也不留下半句假话。假话会进账本、进提示词、
 *     下一轮被她自己引用；真话少一句，下一轮还在会话里。
 */

import { fenceStep } from './markup.js'

/** 行首标记词，前面允许空格、引用、列表符、标题井号；后面那截交给 `markOf` 看。 */
const MARK_LINE = /^[ \t>*+\-#]*(?:(用户|助手)|user|assistant|human)(.*)$/is

/**
 * 汉字（含全角标点、CJK 扩展、兼容区）。
 *
 * 只给英文标记用：`user它` 这种「英文词直接贴着汉字」在中文正文里是错位，
 * 而在她的话里几乎不会出现（本机 1654 条真机正文里 0 条），所以能当判据。
 * 中文标记**不用**它——`用户们`、`助手们` 都是正常词，贴汉字不能算证据。
 */
const CJK = '[\\u2E80-\\u9FFF\\uF900-\\uFAFF\\u3000-\\u303F\\uFF00-\\uFFEF]'

/** 中文标记后面：冒号、空白或行尾（真机形态是「用户 嗯嗯」，没有冒号）。 */
const AFTER_CN = /^(?:[:：\s]|$)/

/**
 * 英文标记后面：要么冒号、要么「空格 + 非英文字母」（`user 是的`）、要么行尾（`assistant` 独行）、
 * 要么**直接贴着汉字**（`user它们像人堆人一样堆成的`，1.1.3 外部报告）。
 * `userland`、`assistants` 这类词后面还是字母，一样都不沾。
 */
const AFTER_EN = new RegExp(`^(?:[ \\t]*[:：]|[ \\t]+(?![A-Za-z \\t])|[ \\t\\r]*$|${CJK})`)

/**
 * 她在**讲这个词**，不是在写对话记录（2026-12-30）：`user 这个词是小写的`、`user 和 assistant
 * 是两种角色`、`user 的头像还没换`、`user 是用户的意思`、`用户 ID 填错了`。以前这种句子会从
 * 它那一行起整段切掉。
 *
 * 只列「接在一个名词后面才通」的几种写法。编出来的那句也可能长得像（`user 是谁啊`、
 * `user 和你一起去`、`user 这个好看吗`），分不清的照旧切：宁可少留一句真话。
 */
const AS_WORD = new RegExp(`^[ \\t]*(?:${[
  '的(?![确话呢])',
  '(?:和|跟|与|或者?|及|、|/)[ \\t]*`?(?:user|assistant|human|system|tool|admin|root|group|guest|role|name|password|email|id|ai|用户|助手|系统|管理员)(?![a-z])',
  '(?:这|那)几?个(?:英文)?(?:单?词|字[段母]?|称呼|叫法|角色|变量|参数|标签|标记|账号|目录|权限)|(?:这|那)一[行栏列项]',
  '(?:字段|角色|权限|目录|变量|参数|标签|标记|表[里中]?)(?=[ \\t]*(?:[：:]|是|里|下|填|写|没|不|错|有|要|存))',
  '是[^，。！？,!?]{1,16}的意思|[不就]?是[^。！？!?]{0,8}(?:user|assistant|human|用户|助手|人类)',
  '(?:指(?:的是|是)?|表示|代表)[ \\t]*[「“"`]?(?:人类|用户|助手|使用者|user|assistant|human)',
  '[前后]面(?:少了?|多了?|缺了?|漏了?|加|接)(?:一?个)?(?:冒号|空格|字母?|逗号|点|引号|下划线)',
  '[（(](?:用户|使用者|助手|人类|小写|大写|就是|也就是|即|指)',
  '(?:[=|`]|->|=>|→)',
].join('|')})`, 'i')
/** `用户 ID`、`用户 A 和用户 B`：中文词和字母之间隔个空格是排版习惯。 */
const AS_WORD_CN = /^[ \t]+(?:u?id(?![a-z])|[a-z](?=[ \t、，和与跟]))/i

/**
 * 这一行是不是标记词开头。`rest` 是标记词后面那截；`word` 是其中「在讲这个词」占了几个字，
 * 0 就是对话记录标记。
 * @returns {{ rest: string, word: number } | null}
 */
function markOf(line) {
  const m = MARK_LINE.exec(line)
  if (!m) return null
  const [, cn, rest] = m
  if (!(cn ? AFTER_CN : AFTER_EN).test(rest)) return null
  return { rest, word: (AS_WORD.exec(rest) ?? (cn && AS_WORD_CN.exec(rest)))?.[0].length ?? 0 }
}

/** 这段正文里有没有「行首对话记录标记」。给「要不要打一行日志」用。 */
export function hasTranscriptTail(text) {
  const raw = String(text ?? '')
  if (!raw) return false
  return transcriptStart(raw) >= 0
}

/**
 * 从第一条行首标记切到结尾；没有标记就原样返回（**连空白都不动**）。
 *
 * 返回空串的意思是「这一步她没有正文」——只有整段都是标记时才会这样。
 *
 * @param {string} text
 * @returns {string}
 */
export function stripTranscriptTail(text) {
  const raw = String(text ?? '')
  if (!raw) return ''
  const at = transcriptStart(raw)
  if (at < 0) return raw
  // 标记前面那半句是真话，留着；标记那行起全都不要。
  return raw.slice(0, at).replace(/[ \t]+$/, '').trimEnd()
}

/**
 * 第一条标记所在的**行首**下标；没有就是 -1。
 *
 * 流式清洗要拿这个下标当场截断，所以导出。
 *
 * @param {string} raw
 * @param {{ atEnd?: boolean, fencedStart?: any }} [options] 流式时最后一行可能没写完
 *   （`atEnd: false`：要看全才认得出的先不判，由 `pendingTail` 压住），开头也可能已经在
 *   代码块里（`fencedStart`）。
 * @returns {number}
 */
export function transcriptStart(raw, { atEnd = true, fencedStart = null } = {}) {
  const lines = String(raw ?? '').split('\n')
  let fenced = fencedStart
  let at = 0
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const next = fenceStep(fenced, line)
    if (next === fenced && !fenced) {
      const done = atEnd || i < lines.length - 1
      const mark = markOf(line)
      if (mark && !mark.word && (done || !undecided(mark))) return at
      if (isLetterHead(line, lines[i + 1], done)) return at
    }
    fenced = next
    at += line.length + 1
  }
  return -1
}

/**
 * 标记词后面还太短，看不出是对话记录还是在讲这个词：`user 是用户` 后面也许是「的意思」，
 * `user 的` 后面也许是「确」。有冒号就不用等。
 */
function undecided({ rest, word }) {
  return word ? word === rest.length : rest.length < 24 && !/^[ \t]*[:：]/.test(rest)
}

/* ---------------------------------------------------------------------------
 * 第四个判据：续写出桥的来信抬头（2026-12-26，真机）
 *
 * 她用 im_send 回完 QQ，正文说完一句又往下写了一封「对方的新消息」：
 *
 *   嗯，说了「……」。
 *
 *   （QQ 私聊 · 名字 · qq:private:10001）
 *   10:04 名字（QQ 10001）私聊你，这条编号 40001：
 *   　　……
 *   <system-reminder>
 *   The following information describes your current context.
 *
 * 编号是编的，对方没发过。抬头是系统写的格式，没有 `user` 标记，前三道都放行。
 * 只认**顶格、整行对得上**的抬头：
 *   - 地址行：`（… · qq:private:数字）`、`（… · telegram:…）`；
 *     2026-12-30 补上直播弹幕、我的世界、杀戮尖塔、VRChat、桌面和 Claude 那几种；
 *   - 来信行：`HH:MM 名字（QQ 数字…）私聊你，这条编号 …：`；
 *   - `<system-reminder>` 独占一行，或后面跟着宿主那句固定的开场；
 *   - 直播和通话程序递来的话（2026-12-30）：`【直播间】` / `【游戏公屏】` 独占一行、下一行就是
 *     程序拼的那种条目；`【导播】`、`【通话】` 这几种要连着后面固定的开头才算。照着 fish-bridge
 *     和 fish-live 真发的写法抄的，那边改了措辞，这里就是认不出，不会误切。
 * 句中提到、引用符后面、代码块里的都不算：那是她在给人看。
 * ------------------------------------------------------------------------- */
const LETTER_HEADS = [
  /^（(?:QQ|Telegram|教学模式)[^\n]{0,120} · (?:qq:(?:private|group):\d+|telegram:[\w:.-]+)）[ \t\r]*$/,
  /^（(?:直播 · live:danmaku|MC 公屏 · mc:chat|MC 私聊 · [^\n]{1,80} · mc:[^\s）]{1,40}|杀戮尖塔 · sts:game|VRChat · vrc:chatbox)）[ \t\r]*$/,
  /^【导播】[^\n]{1,40} 关了。[ \t\r]*$/,
  /^（(?:Claude（[^\n]{1,80}） · claude:desk|桌面 · [^\n]{1,40}直接打的，写在这里[^\n]{1,40}看得到)）[ \t\r]*$/,
  /^\d{2}:\d{2} [^（\n]{1,40}（QQ \d{1,20}(?:，[^）\n]{1,20})?）(?:私聊你|在群里说|在群里@了你)(?:，这条编号 [^\s：，]{1,40})?：[ \t\r]*$/,
  /^<system-reminder>[ \t]*(?:\r?$|The following information describes )/,
]

/** 独占一行、下一行跟着程序拼的条目才算；她自己拿它当小标题的不算。后一项是条目的开头。 */
const LIVE_HEADS = [
  ['【直播间】', ['- 弹幕 "', '- 礼物 "', '- 上舰 "', '- 醒目留言 "']],
  ['【游戏公屏】', ['- "']],
]

/** 直播和通话程序说的话，开头一字不差才算。 */
const SHOW_HEADS = [
  '【导播】冷场了，找点新话题', '【导播】开播了。跟大家打个招呼', '【导播】开播了，这场在这条会话里播', '【导播】快下播了。说说这场',
  '【导播】先不下播了，接着播', '【导播】已经下播了，接下来写的', '【导播】语音出了错，你这几句', '【导播】有更要紧的先说，你这几句',
  '【导播】刚才主人让你直接念了：', '【导播】主人想请你说这句：', '【导播】你问自己的"',
  '【平时的你】传话过来，要在直播间说：', '【平时的你】刚派了活：', '【想起来了】你问自己"', '【想起来了】你问自己的"',
  '【直播】马上要开播了。这场在另一条', '【直播】你写的开播单，主人看过', '【直播】你正在另一条会话里直播', '【直播】你在另一条会话里播完', '【直播】刚才那场是彩排',
  '【通话】接通了。', '【通话】主人打电话来了', '【通话】主人又说话了，电话', '【通话】主人有', '【通话】现在是', '【通话】你说到「',
  '【通话】你刚才想的那几句还没出声', '【通话】你刚才说话的时候，主人插了', '【通话】刚才主人叫你停：', '【通话】刚才那声是杂音', '【通话】语音出了错，你这几句',
  '【通话】你上次说得太长', '【通话】你正在另一条会话里和主人', '【通话】电话已经挂了，接下来写的', '【通话】你刚才在另一条会话里和主人',
]

/** 开头里夹着环节名、游戏名的那几句（fish-live 的 rundown.mjs、show.mjs）。 */
const SHOW_OPEN = /^【导播】(?:现在是第 \d{1,3} 个环节「|「[^\n]{1,80}」的时间到了，收个尾|[^\n]{1,40} 开了，这一场边播边玩，)/

/** 这一行是不是来信抬头。`next` 是下一行，`done` 是这一行写完了没有。 */
function isLetterHead(line, next, done) {
  if (done && LETTER_HEADS.some((re) => re.test(line))) return true
  if (SHOW_HEADS.some((head) => line.startsWith(head)) || SHOW_OPEN.test(line)) return true
  const items = next === undefined ? null : LIVE_HEADS.find(([head]) => line.trimEnd() === head)?.[1]
  return Boolean(items?.some((item) => next.startsWith(item)))
}

/** 还没写完的一行，有没有可能写成上面的抬头。流式里先压住，等写完再判。 */
const TIME_PARTIAL = /^\d(?:\d(?::(?:\d(?:\d(?: [^（\n]{0,40}(?:（(?:Q(?:Q(?: [^\n]{0,100})?)?)?)?)?)?)?)?)?$/
/** 地址行（和夹着名字的导播那几句）的开头。后面还有名字的，压到这一行写完。 */
const ADDRESS_OPENINGS = [
  '【导播】', '（QQ', '（Telegram', '（教学模式 · ', '（MC 私聊 · ', '（Claude（', '（桌面 · ',
  '（直播 · live:danmaku）', '（MC 公屏 · mc:chat）', '（杀戮尖塔 · sts:game）', '（VRChat · vrc:chatbox）',
]
const REMINDER_HEAD = '<system-reminder> The following information describes '

/** 这一行（从行首起、还没换行）像不像写到一半的来信抬头。 */
export function partialLetterHead(line) {
  const raw = String(line ?? '')
  // 反引号会改变行内代码的状态，压住再喂一遍会数两次，不压。
  if (!raw || raw.includes('`')) return false
  if (TIME_PARTIAL.test(raw)) return true
  if (raw.length <= 170 && ADDRESS_OPENINGS.some((head) => head.startsWith(raw) || raw.startsWith(head))) return true
  if (SHOW_HEADS.some((head) => head.startsWith(raw)) || LIVE_HEADS.some(([head]) => head.startsWith(raw.trimEnd()))) return true
  const flat = raw.replace(/^(<system-reminder>)[ \t]*/, '$1 ')
  return REMINDER_HEAD.startsWith(flat) || flat === '<system-reminder> '
}

/**
 * 流式：`transcriptStart(…, { atEnd: false })` 没认出标记之后，末尾还要压住多少字。
 *
 * 压住的是「再来几个字才分得清」的那截：光有引用符或列表符的行首、半个标记词、标记词后面还太短的一行、写到一半的抬头、
 * 以及 `【直播间】` 那一行连同它下面刚开头的条目。
 *
 * @param {string} text 末尾这一段（围栏外）
 * @param {boolean} atStart 这一段的开头在不在行首
 * @returns {number} 要压住的尾部字符数（0 = 不用压）
 */
export function pendingTail(text, atStart) {
  const raw = String(text ?? '')
  const nl = raw.lastIndexOf('\n')
  const line = raw.slice(nl + 1)
  if (nl >= 0) {
    const from = raw.lastIndexOf('\n', nl - 1) + 1
    const items = from || atStart ? LIVE_HEADS.find(([head]) => raw.slice(from, nl).trimEnd() === head)?.[1] : null
    if (items?.some((item) => item.startsWith(line))) return raw.length - from
  }
  if (nl >= 0 || atStart) {
    if (partialLetterHead(line)) return line.length
    // `> `、`- ` 后面也许就是标记词：先放出去的话，下一块就不在行首了，整句都会漏出来
    if (/^[ \t]*[>*+\-#][ \t>*+\-#]*$/.test(line)) return line.length
    const mark = markOf(line)
    if (mark && undecided(mark)) return line.length
  }
  // 半个标记词和它的引用符、缩进一起留在行首，下一块才能看见完整的前缀。
  return partialMarkTail(line) ? line.length : 0
}

/** 判据里的标记词。流式清洗要在 chunk 边界上认「半个词」，得知道有哪些。 */
export const MARK_WORDS = ['user', 'assistant', 'human', '用户', '助手']

/** 行首允许的前缀（与 MARK_LINE 保持一致）。 */
const LEAD_ONLY = /^[ \t>*+?#-]*/

/**
 * 这一段**还没写完的行首**该压住多少字，等下一块拼上再判。
 *
 * 只在两种情形下压：这段尾巴本身是某个标记词的开头（`us` / `用户` 刚写了一半），
 * 或者恰好写完一个完整的标记词（后面可能跟 `s` 变成 `users`，也可能跟空格变成标记）。
 * 压住的量有上限，认不出来就一个字都不压、当场放行。
 *
 * @param {string} buf 从行首开始的这段尾巴
 * @returns {number} 要压住的尾部字符数（0 = 不用压）
 */
export function partialMarkTail(buf) {
  const raw = String(buf ?? '')
  if (!raw || raw.includes('\n')) return raw ? 0 : 0
  const lead = LEAD_ONLY.exec(raw)[0]
  const rest = raw.slice(lead.length)
  if (!rest) return 0
  const low = rest.toLowerCase()
  if (low.length > 12) return 0
  for (const w of MARK_WORDS) {
    if (w.startsWith(low)) return rest.length
  }
  return 0
}

/* ---------------------------------------------------------------------------
 * 第二个判据：末尾两个短段像「一个人的告别 + 另一个人的应答」（2026-11-21）
 *
 * 上面那套只认行首标记。外部报告（1.0.5 真机）里的另一次续写没有标记，
 * 只有空行分段：
 *
 *   …这次没有一个人扛得住，只能全部一起重来。
 *
 *   明天再和你玩吧，我得出门了
 *
 *   好，那你先忙。回来再接着聊。
 *
 * 第二段是「对方要走」，第三段是「自己应了一声」。两句都不是她说的话，
 * 却一起被记成了她的 utterance（进 talk-recent、进尺子、下一轮再读回来）。
 *
 * 为什么不按报告里那版泛判据做（末段短 + 以「好/嗯/行」开头）：报告人自己
 * 在 14261 条 assistant 消息里量过，泛判据命中 14 条，只有 1 条是真的，
 * 其余 13 条都是正常收尾（「那就这样，去睡。」「好了，你该走了。」）。
 * 那种筛子会在真话上误伤，所以这里把判据压到「一对告别」的形状本身：
 *
 *   1. 末尾正好两个段（空行分隔），各自只有一行、都不长；
 *   2. 前一段：第一人称（有「我」）+ 一个离场词；
 *   3. 后一段：应答词开头 + 有「你」（指那个要走的人）+ 一个回来/接着的词；
 *   4. 这两段前面还有真正文——整条回复只有这两段就不切，
 *      宁可留下一句可疑的话，也不把她整轮的话删成空。
 *
 * 只切不改写：从「要走」那一段的第一行起整段丢掉，前面一个字都不动。
 * ------------------------------------------------------------------------- */

/** 离场词：一个人要走了才会说自己去做的事。 */
const EXIT_WORDS = [
  '出门', '出去', '走了', '先走', '下线', '睡了', '去睡', '先睡',
  '先忙', '去忙', '忙别的', '不聊了', '回头聊', '晚安', '明天见',
  '先撤', '去吃饭', '去洗澡', '有点事', '下班',
]

/** 应答词：后一段是「应了一声」的开头。 */
const ACK_HEAD = /^(?:好|嗯|行|哦|噢|对|是|那)/

/** 回来/接着的词：后一段在跟对方约下一次。 */
const RETURN_WORDS = ['回来', '接着', '再聊', '回头', '继续', '明天', '下次', '等你', '再来', '再玩']

/** 两段各自最多这么长；再长就不是一句对白了。 */
const PAIR_MAX = 40

/** 这对告别前面至少要有这么多字的真正文。 */
const BODY_MIN = 10

/**
 * 按空行切段，带上每段第一个非空白字符的下标。
 * 只用于「末尾两段」的判断，不改变原文。
 */
function paragraphs(raw) {
  const out = []
  const push = (from, to) => {
    const seg = raw.slice(from, to)
    const text = seg.trim()
    if (!text) return
    out.push({ at: from + (seg.length - seg.trimStart().length), text })
  }
  const re = /\n[ \t\r]*\n/g
  let start = 0
  let m
  while ((m = re.exec(raw)) !== null) {
    push(start, m.index)
    start = re.lastIndex
  }
  push(start, raw.length)
  return out
}

/**
 * 末尾那对「告别 + 应答」从哪一行的行首开始；不是这个形状就是 -1。
 *
 * @param {string} text
 * @returns {number}
 */
export function twoVoiceTailStart(text) {
  const raw = String(text ?? '')
  if (!raw) return -1
  const ps = paragraphs(raw)
  if (ps.length < 3) return -1
  const b = ps[ps.length - 1]
  const a = ps[ps.length - 2]
  const body = ps.slice(0, -2).map((p) => p.text).join('\n')
  if (body.trim().length < BODY_MIN) return -1
  if (a.text.includes('\n') || b.text.includes('\n')) return -1
  if (a.text.length > PAIR_MAX || b.text.length > PAIR_MAX) return -1
  if (!a.text.includes('我') || !EXIT_WORDS.some((w) => a.text.includes(w))) return -1
  if (!ACK_HEAD.test(b.text) || !b.text.includes('你')) return -1
  if (!RETURN_WORDS.some((w) => b.text.includes(w))) return -1
  return a.at
}

/**
 * 切掉末尾那对「告别 + 应答」；不是这个形状就**原样返回**（连空白都不动）。
 *
 * @param {string} text
 * @returns {string}
 */
export function stripTwoVoiceTail(text) {
  const raw = String(text ?? '')
  if (!raw) return ''
  const at = twoVoiceTailStart(raw)
  if (at < 0) return raw
  return raw.slice(0, at).trimEnd()
}

/* ---------------------------------------------------------------------------
 * 第三个判据：正文里「续写」出宿主的时间头，再接整份提示词（2026-11-21）
 *
 * 又一次同族的漂移：她写完了真话没停，接着按「对话记录」往下写——先编一个
 * 下一轮的抬头（`Time sampled while preparing turn 51, step 1: …`），再把上下文
 * 里那份整份身份/提示词逐字默写出来（真机 4479 字）。这一段没有 `user` /
 * `assistant` 行首标记，也不是「告别 + 应答」，前两道判据都按设计放行，
 * 于是整段被当成她这一轮说的话记进了账本。
 *
 * 判据只钉**结构**，不认措辞（`unavailable. Ask the user to clarify.` 这句宿主
 * 真用过，按原文匹配两头都会错）：
 *   1. 行首（允许前置空格）出现 `Time sampled while preparing turn <n>, step <n>:`，
 *      或时间头的另两行 `Browser time zone for this request|call:` /
 *      `Elapsed since the preceding model-visible message:`；
 *   2. 从那一行起整段切掉。
 * 宿主自己的时间头不会出现在 assistant 正文里，所以「行首 + 这个结构」本身就是
 * 证据；句中提到它（`那行叫 Time sampled while preparing turn，我照着写就行`）
 * 不算，有回归用例。
 *
 * 只切不改写：假时间头前面那半句是真话，留着。宁可少留一句真话，也不留下
 * 半句假话——假时间头会进 `talk-recent`，下一轮被她当成「上一轮说过的话」引用。
 * ------------------------------------------------------------------------- */

/** 时间头的三行结构（只认出这三行，不看后面的值）。 */
const PROMPT_ECHO = [
  /^Time sampled while preparing turn \d+, step \d+:/,
  /^Browser time zone for this (?:request|call):/,
  /^Elapsed since the preceding model-visible message:/,
]

import { IDENTITY_SECTION_TITLES } from './persona.js'

/** 身份文档的小节标题：只当软信号（她引用自己设定时也会出现这些行）。 */
export const IDENTITY_TITLES = IDENTITY_SECTION_TITLES

/**
 * 正文里从哪一行开始是「编出来的时间头」；没有就是 -1。
 *
 * 逐行扫，命中在**行首**（允许前置空格）才算；句中出现不算。
 *
 * @param {string} text
 * @returns {number}
 */
export function promptEchoStart(text) {
  const raw = String(text ?? '')
  if (!raw) return -1
  const lines = raw.split('\n')
  let at = 0
  for (const line of lines) {
    const lead = (line.match(/^[ \t]*/) ?? [''])[0].length
    const head = line.slice(lead)
    if (PROMPT_ECHO.some((re) => re.test(head))) return at + lead
    at += line.length + 1
  }
  return -1
}

/**
 * 切掉「时间头 + 后面默写出来的提示词」；没有这个形态就**原样返回**。
 *
 * @param {string} text
 * @returns {string}
 */
export function stripPromptEcho(text) {
  const raw = String(text ?? '')
  if (!raw) return ''
  const at = promptEchoStart(raw)
  if (at < 0) return raw
  return raw.slice(0, at).trimEnd()
}

/**
 * 软信号：正文里出现几个身份文档的小节标题（整行完全相等才算）。
 *
 * 命中 **不**截断——`home\她的身份.md` 里本来就有这些标题，她引用自己设定时
 * 也会中。调用方只在 ≥2 时记一行日志，用来量这种形态出现的频率。
 *
 * @param {string} text
 * @returns {number} 命中的不同标题个数
 */
export function promptEchoHint(text) {
  const raw = String(text ?? '')
  if (!raw) return 0
  const seen = new Set()
  for (const line of raw.split('\n')) {
    const t = line.trim()
    if (IDENTITY_TITLES.includes(t)) seen.add(t)
  }
  return seen.size
}
