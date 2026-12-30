/**
 * 旧会话导入时剥掉 say.js 的「## 这次」任务包装。
 *
 * 为什么单独放开：实时写入的 user 消息也会经过 say.js，但她的会话历史里
 * 那条消息本来就是“这一轮的任务”，不是{T}说过的话；导入旧房时如果不剥，
 * `## 这次`、`## 他跟你说话了`、`先把话回给他` 会被当成原话存进档案，
 * 检索时污染原话、也让她把提示词当成谁说过的话。
 *
 * 边界：只剥结构完整的包装（能找到 `## 这次`、第二个“跟你说话了”标题和
 * 尾行/收尾说明），缺一段就原样返回，宁可漏剥也不误伤普通消息。中间的正文
 * 保留；纯图片占位（没写字，只发了张图）返回空串，调用方按“这轮没有他的话”处理。
 */

const HEAD_MARK = '## 这次'
const HEAD_RE = /^## (?:.{1,60}(?:在群里)?跟你说话(?:了)?|.{1,60}有人说话)$/
// 按行首匹配，不要求整行以句号结束：1.0.x 的旧格式会把尾行和后面的
// growth_commit 说明拼在同一行，整行匹配会漏掉（2026-12-10，用户反馈
// fish 1.3.1 迁移残留：766 帧里 238 行仍带这些尾巴）。
const TAIL_RES = [
  /^先把话回给/,
  /^回一句给群里/,
  // 2026-12-13（外部反馈 F3）：群友那句「回不回你自己判断」的收尾。它本身
  // 不是原话，导入旧房时要和旧收尾一样剥掉。
  /^回不回你自己判断/,
  /^回一句给这个人/,
  // 1.0.x 的旧格式：没有「先把话回给他」，只有这一句，后面还跟着 growth_commit 的用法。
  /^（你想回就回。可以用 growth_commit/,
]
/** 尾行之后的工具说明；即使尾行没认出来，也不能把说明当原话。 */
const TAIL_STOP_RES = [
  /^你有一个工具 growth_commit/,
  /^它只能新增，不能修改或删除/,
]

/** 包装里的说明行：不是对话正文，跟着包装一起丢掉。 */
const FRAME_LINE_RES = [
  /^（这是外部群聊[\s\S]*）$/,
  // 2026-12-13（外部反馈 F3）：群友消息的热闹统计。它是桥给的数字，
  // 不是谁说过的话，导入时不能进正文。
  /^（群里最近 \d+ 分钟有/,
  // 2026-12-13（外部反馈 F1/F2）：桥标的「这条是 N 分钟前说的」「这 N 条是从…
  // 陆续说的」也是包装，不是谁的原话；导入旧房时一起剥掉。
  /^（这条是 .+前说的。）$/,
  /^（这 \d+ 条是从 .+前到刚才陆续说的.*。）$/,
  /^（这是外面的人发来的私聊[\s\S]*）$/,
  /^（这是在外部群里跟你说的[\s\S]*）$/,
  /^（你要看就用 read_image[\s\S]*）$/,
  /^（要把它贴进回复[\s\S]*）$/,
  /^（图里如果写着[\s\S]*）$/,
  /^（.{0,40}没写字，只发了张图。）$/,
  // 群聊/外部私聊里只发图时宿主写的是这一句，不再带“没写字”。
  /^（只发了图。）$/,
  // 1.0.x 旧包装里混在正文后的写作提示；按行首认，后面可能还有半句。
  /^只写你自己说的话/,
  /^哪件小事让你心里咯噔一下/,
  /^回一句给(?:群里|这个人)/,
  /^如果这一轮里有什么是你自己想留下的/,
]

function isFrameLine(line) {
  return FRAME_LINE_RES.some((re) => re.test(line))
}

function isTailLine(line) {
  return TAIL_RES.some((re) => re.test(line)) || TAIL_STOP_RES.some((re) => re.test(line))
}

function collectBody(lines, start, end) {
  const body = []
  for (let i = start; i < end; i++) {
    const t = lines[i].trim()
    if (!t) continue
    if (isFrameLine(t)) continue
    // 图片路径行本身不是原话；她要看图时那条提示已经丢了，正文里只留字。
    if (/^!\[[^\]]*\]\(.+\)$/.test(t)) continue
    body.push(lines[i])
  }
  return body.join('\n').trim()
}

/** 这一帧是否还看得出包装（用于 apply 后报告残留数）。 */
export function hasSayTask(text) {
  const s = String(text || '')
  return /^## 这次/m.test(s)
    || /^先把话回给/m.test(s)
    || /^回一句给(?:群里|这个人)/m.test(s)
    || /^回不回你自己判断/m.test(s)
    || /^只写你自己说的话/m.test(s)
    || /^哪件小事让你心里咯噔一下/m.test(s)
    || /^（你想回就回。可以用 growth_commit/m.test(s)
}

/**
 * 包装里写明了这句是外人说的（群友、发私聊来的来客）。书房那条会话里也会有这种轮次，
 * 导入时得认出来，不能因为在书房就算成{T}说的（2026-12-30）。
 * 只看第二个标题下面的第一行：正文在它后面，他自己打出这几个字不算。
 * @param {string} text
 */
export function sayTaskFromOutsider(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const head = lines.findIndex((l) => l === HEAD_MARK || l.startsWith(`${HEAD_MARK} `))
  if (head < 0) return false
  const head2 = lines.findIndex((l, i) => i > head && HEAD_RE.test(l))
  return head2 > 0 && /^（这是(?:外部群聊|外面的人发来的私聊)，不是/.test(lines[head2 + 1] ?? '')
}

/**
 * @param {string} text
 * @returns {string} 剥掉包装后的正文；没有可导入的正文时返回空串。
 */
export function unwrapSayTask(text) {
  const raw = String(text || '').replace(/\r\n/g, '\n').trim()
  const lines = raw.split('\n')
  // `## 这次` 不一定在第一行：1.0.x 的消息前面还拼着整段身份提示。
  let headAt = -1
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === HEAD_MARK || lines[i].trim().startsWith(`${HEAD_MARK} `)) { headAt = i; break }
  }
  if (headAt < 0) {
    // 已经被本地脚本剥掉标题、只剩尾行/写作提示的旧帧：只有同时看到
    // 尾行和 growth_commit 说明（或“只写/哪件小事”提示）才敢按包装处理，
    // 避免把一句真的以“回一句给…”开头的话当脚手架删掉。
    const tailAt = lines.findIndex((line) => isTailLine(line.trim()))
    const hasHint = /growth_commit|^只写你自己说的话|^哪件小事让你心里咯噔一下/m.test(raw)
    if (tailAt < 0 || !hasHint) return raw
    return collectBody(lines, 0, tailAt)
  }

  let head2At = -1
  for (let i = headAt + 1; i < lines.length; i++) {
    // 两处标题用同一个 trim 口径：行首带空格时不能一个认、一个不认
    // （2026-12-17，审计 G15-06）。
    if (lines[i].trim().startsWith('## ') && HEAD_RE.test(lines[i].trim())) { head2At = i; break }
  }
  if (head2At < 0) return raw

  let tailAt = -1
  for (let i = head2At + 1; i < lines.length; i++) {
    if (isTailLine(lines[i].trim())) { tailAt = i; break }
  }

  // 没有尾行/收尾说明时不知道包装到哪里结束，按文件头承诺「缺一段就原样返回」：
  // 硬剥到文末会把后面整段真话连同可能的收尾提示一起当包装丢掉
  // （2026-12-17，审计 G15-06）。
  if (tailAt < 0) return raw
  return collectBody(lines, head2At + 1, tailAt)
}
