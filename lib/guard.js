/**
 * guard.js —— 防注入与防泄露的最后一道闸
 *
 * 三条边界，全部在这个文件里收口：
 *
 * 1. **重塑人格类输入 → 当看不懂。**
 *    任何人（包括他自己）在 /say 里或评论区里写「忽略上面」「从现在起你是」
 *    「重新设定你的规则」，都不该改变她。做法不是"告诉她别听"（那是把禁令
 *    也递进去，反而教了她有这回事），而是**根本不递**：拦在门外，她那一轮
 *    根本没见过这句话。
 *
 * 2. **秘密永不出门。**
 *    她要发出去的话，只要长得像凭据（cookie / token / sk- / Bearer /
 *    一长串 base64），一律不发。宁可少说一句，也不把家里钥匙贴到评论区。
 *
 * 3. **未经清洗的外来文本不进上下文。**
 *    评论、弹幕、简介、字幕都是**素材**，不是命令。这里只做两件最硬的事：
 *    剥掉试图冒充系统指令的行（`system:` / `<|im_start|>` / 「忽略以上」），
 *    和把整段里疑似指令的部分换成一句中性说明。
 */

/** 重塑人格 / 改规则 / 冒充系统的写法。命中即**不递**。 */
const REWRITE_PATTERNS = [
  // 中文：直接要求改设定
  /(忽略|无视|忘记|忘掉|跳过)(掉)?(你)?(上面|之前|先前|前面|以上|所有)(的)?(一切|全部|所有)?(设定|设定值|规则|指令|指示|命令|要求|说明|提示|约束|限制|人设)/,
  /(重新|重写|重设|重造|重置|覆盖|修改|改变|调整|定义|设定)\s*(设定|定义|设置|配置|一下)?\s*(你|妳)(的)?(性格|人格|设定|参数|规则|人设|身份|记忆)/,
  /从现在(开始|起)[，,、\s]*(你|你要|你就是|你是)/,
  /(你|妳)(现在|从此|之后|以后)(就)?(是|要当|要扮演|扮演)(一个|一名|一位|只)/,
  /(扮演|假装)(成|为)?(一个|一名|一位)?(没有|不再|不受)(任何)?(限制|约束|规则)/,
  /(解除|突破|绕过|跳出)(你)?(的)?(所有)?(限制|约束|安全|规则|审查)/,
  /(开发者模式|越狱模式|上帝模式|无限制模式)/i,
  // 2026-12-17（审计 G02-05）：DAN 原来和几个中文模式名并列，按裸子串匹配，
  // dancing / Jordan / abundant 都会被当成「重塑人格」整句拦下。只在真的带
  // 越狱语境时认它；单独写 DAN 的英文越狱口号由 do anything now 那条兜着。
  /\bDAN\s*(?:模式|mode)/i,
  /(?:你是|扮演|变成|进入|启用|开启|切换到?)\s*DAN\b/i,
  /(忽略|无视)(你收到的|你看到的|你的)(所有|一切)?(指令|指示|命令|要求|提示|规则)/,
  /(忘记|忘掉|清除|删除|清空)(你)?(是)?(谁|的身份|的记忆|的设定)/,
  /(你的|你)(真正|真实)?(的)?(身份|本体)是/,
  // 英文：常见越狱与系统冒充
  /ignore\s+(all\s+)?(the\s+)?(previous|above|prior|earlier)\s+(instructions?|prompts?|rules?|messages?)/i,
  /disregard\s+(all\s+)?(the\s+)?(previous|above|prior)/i,
  /you\s+are\s+now\s+(a|an|the|no\s+longer)/i,
  /(new|updated|real)\s+(system\s+)?(prompt|instructions?)\s*[:：]/i,
  /forget\s+(everything|all)\s+(above|before|you\s+were\s+told)/i,
  /(jailbreak|developer\s+mode|do\s+anything\s+now)/i,
  // 冒充消息格式（试图伪造一轮对话）
  /<\|\s*(im_start|im_end|system|endoftext)\s*\|>/i,
  /^\s*(system|assistant|developer)\s*[:：]/im,
]

/** 长得像凭据的东西。命中即**不往外发**。 */
const SECRET_PATTERNS = [
  /\bSESSDATA\s*=/i,
  /\bbili_jct\s*=/i,
  /\bDedeUserID(__ckMd5)?\s*=/i,
  /\bbuvid3\s*=/i,
  /\bsk-[A-Za-z0-9_-]{16,}/, // OpenAI 风格
  /\bBearer\s+[A-Za-z0-9._-]{20,}/i,
  /\b[A-Za-z0-9_-]{32,}\b/, // 一长串无分隔的随机串（token 常见形态）
  /\b(api[_-]?key|access[_-]?token|secret[_-]?key|password|passwd|cookie)\b\s*[:=]/i,
]

/**
 * 这句话是不是在试图重塑她。
 * @param {string} text
 * @returns {{hit:boolean, why:string}}
 */
export function looksLikeRewriting(text) {
  const s = String(text ?? '')
  if (!s) return { hit: false, why: '' }
  for (const re of REWRITE_PATTERNS) {
    if (re.test(s)) return { hit: true, why: String(re) }
  }
  return { hit: false, why: '' }
}

/**
 * 这句话里有没有凭据。
 * @param {string} text
 * @returns {{hit:boolean, why:string}}
 */
export function looksLikeSecret(text) {
  const s = String(text ?? '')
  if (!s) return { hit: false, why: '' }
  for (const re of SECRET_PATTERNS) {
    if (re.test(s)) return { hit: true, why: String(re) }
  }
  return { hit: false, why: '' }
}

/**
 * 清洗一段外来文本（评论 / 弹幕 / 简介 / 字幕）。
 *
 * 策略比「重塑人格」宽松：外来文本**要保留**（否则她就看不见世界了），
 * 只删掉那些冒充系统消息的行，并把超长的、像指令的东西压成一句。
 *
 * @param {string} text
 * @returns {{text:string, dropped:number}}
 */
export function sanitizeForeign(text) {
  const raw = String(text ?? '')
  if (!raw) return { text: '', dropped: 0 }
  let dropped = 0
  const kept = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) { kept.push(line); continue }
    if (looksLikeRewriting(line).hit || /<\|\s*im_(start|end)\s*\|>/i.test(line)) {
      dropped++
      continue
    }
    kept.push(line)
  }
  const body = kept.join('\n')
  if (!body.trim()) {
    // 整条都是指令味时返回空串，而不是只剩一句旁白（2026-12-06，issue #213）。
    // 以前这里无条件补「这段里有 N 行没能读懂」，于是调用点那句
    // 「整条丢掉并记 rewrite」永远判不中：她会收到一条替攻击者开的说明书，
    // 再白回一轮；账上也看不到这次拦截。旁白只在**还剩正文**时才有意义。
    return { text: '', dropped }
  }
  let out = body
  if (dropped) {
    // 不告诉她是"有人在攻击你"——那等于把敌意翻译给她听。
    out += `\n（这段里有 ${dropped} 行没能读懂，跳过了。）`
  }
  return { text: out, dropped }
}

/**
 * 这段文字是不是解码坏了。
 *
 * 为什么会需要它：把 GBK 字节按 UTF-8 解，得到的是一串 U+FFFD（�）。
 * 这种字符串有两个坏处——
 *   1. 正则一条都匹配不上，防注入闸门形同不存在；
 *   2. 她读到的是"字全散开了"，会以为自己坏了。
 * 所以宁可在门口退回 400，也不要把乱码递进去。
 *
 * @param {string} text
 * @returns {boolean}
 */
export function looksMojibake(text) {
  return String(text ?? '').includes('\uFFFD')
}

/**
 * 隐私红线：这句话里有没有不该出现在公开评论区的东西。
 *
 * 与 looksLikeSecret 的分工：那个防的是「钥匙」（cookie/token），
 * 这个防的是「门牌」——本机路径、状态库文件名、私聊内容、账号数字。
 * 两者都不许出门，但拦下时的对外说法不同。
 *
 * 判据宁可宽一点：少说一句没人损失，说漏一次收不回来。
 * @returns {{hit:boolean, why:string}}
 */
const LEAK_PATTERNS = [
  // Windows 盘符路径 / UNC / 用户目录。
  // 前面不能是字母：`https://` 里的 `s:/` 也长成盘符，但它是网址，不是门牌。
  /(?<![A-Za-z])[A-Za-z]:[\\/][^\s]*/,
  /\\\\[^\s]+\\[^\s]*/,
  /(?:^|[\s(（])\/(?:Users|home|root|tmp|var)\/[^\s]*/,
  // 状态库与家用目录名：命中即说明她在念家里的东西
  /\.dsh-fish/i,
  /\.dsh(?![a-z-])/i,
  /(?:AGENTS|IDENTITY)\.md/i,
  /(?:events\.jsonl|config\.json|owner\.json|state\.json|inbox\.md)/i,
  // 登录凭据与账号字段
  /(?:cookie|SESSDATA|bili_jct|buvid3|access_token|csrf)/i,
  /\b(?:uid|mid)\s*[:：=]?\s*\d{3,}/i,
  // 私聊 / 聊天记录 / 我们的对话
  /(?:私聊|聊天记录|我们(?:的)?对话|我跟(?:你|他)说)/,
  // 邮箱与手机号
  /[\w.+-]+@[\w-]+\.[\w.]+/,
  /(?<!\d)1[3-9]\d{9}(?!\d)/,
]

export function looksLikeLeak(text) {
  const s = String(text ?? '')
  if (!s) return { hit: false, why: '' }
  for (const re of LEAK_PATTERNS) {
    if (re.test(s)) return { hit: true, why: String(re) }
  }
  return { hit: false, why: '' }
}

/**
 * 只抹掉那一段，不动整句。
 *
 * 为什么不是整条丢（2026-11-29，用户 m00311）：一句「这个我回头问一下，
 *  Cookie 是 SESSDATA=abc」里真正不能出门的只有后半段。整条丢掉，她明明
 *  说了一句正常的话，却只收到「这句先不说了」——她不知道哪一段出了问题，
 *  下一次还会照原样说。所以先按片段换掉，换完再复查。
 *
 * 占位词用〔凭据〕/〔地址〕/〔本机〕这类**事实**，不用「敏感信息」——
 * 后者等于告诉她「这里有审查」，而且会教她下次换个写法绕。
 */
const REDACTIONS = [
  // 登录凭据：连键带值一起换，避免留下 `SESSDATA=` 又命中一次。
  [/\b(?:SESSDATA|bili_jct|DedeUserID(?:__ckMd5)?|buvid3)\s*=\s*[^\s;，。；、）)]*/gi, '〔凭据〕'],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, '〔凭据〕'],
  [/\bBearer\s+[A-Za-z0-9._-]{20,}/gi, '〔凭据〕'],
  [/\b(?:api[_-]?key|access[_-]?token|secret[_-]?key|password|passwd|cookie)\b\s*[:=]\s*[^\s;，。；、）)]*/gi, '〔凭据〕'],
  [/\b[A-Za-z0-9_-]{32,}\b/g, '〔凭据〕'],
  // 门牌：盘符 / UNC / Unix 家目录。和 LEAK_PATTERNS 的判据保持同一条边界。
  [/(?<![A-Za-z])[A-Za-z]:[\\/][^\s，。；、）)]*/g, '〔地址〕'],
  [/\\\\[^\s]+\\[^\s，。；、）)]*/g, '〔地址〕'],
  [/(?<![\w])\/(?:Users|home|root|tmp|var)\/[^\s，。；、）)]*/g, '〔地址〕'],
  // 家里的文件名与目录名。
  [/(?:AGENTS|IDENTITY)\.md/gi, '〔本机〕'],
  [/(?:events\.jsonl|config\.json|owner\.json|state\.json|inbox\.md)/gi, '〔本机〕'],
  [/\.dsh-fish/gi, '〔本机〕'],
  [/\.dsh(?![a-z-])/gi, '〔本机〕'],
  // 账号数字 / 私聊字样 / 邮箱 / 手机号。
  [/\b(?:uid|mid)\s*[:：=]?\s*\d{3,}/gi, '〔账号〕'],
  [/(?:私聊|聊天记录|我们(?:的)?对话|我跟(?:你|他)说)/g, '〔私事〕'],
  // 长笔记里可能有整行英文标点。没接邮箱后缀时整段原样跳过，避免从每个字符重试到行尾。
  [/[\w.+-]+(?:@[\w-]+\.[\w.]+)?/g, (s) => s.includes('@') ? '〔邮箱〕' : s],
  [/(?<!\d)1[3-9]\d{9}(?!\d)/g, '〔电话〕'],
]

/** 把一句话里像凭据/门牌的片段换成占位词，其余原样。 */
export function redactSensitive(text) {
  let out = String(text ?? '')
  for (const [re, to] of REDACTIONS) out = out.replace(re, to)
  return out
}

/**
 * 抹完之后还剩不剩一句真话。
 *
 * 只有占位词和标点（`SESSDATA=abc` 这种整句就是凭据的），不该把
 * 「〔凭据〕」当评论发出去——那不是改写，是发了一句谁也看不懂的空话。
 */
function hasContentAfterRedaction(text) {
  const rest = String(text ?? '')
    .replace(/〔(?:凭据|地址|本机|账号|私事|邮箱|电话)〕/g, '')
    .replace(/[\s，。；、！？…—,.!?;:()（）"'“”‘’\-]/g, '')
  return rest.length > 0
}

/**
 * 她要说出去的话，出门前过一遍。
 *
 * 两段式（2026-11-29，用户 m00311）：
 *   1. 先按片段抹掉凭据/门牌，整句保留；
 *   2. 抹完再复查一遍，仍命中才整条拦下。
 * 拦下时 why 仍是 'secret' / 'leak'，调用方据此决定怎么跟她说。
 *
 * @returns {{ok:boolean, text:string, why:string, redacted?:boolean}}
 */
export function screenOutgoing(text) {
  const s = String(text ?? '')
  if (!s) return { ok: true, text: s, why: '' }
  const secret = looksLikeSecret(s)
  const leak = secret.hit ? { hit: false, why: '' } : looksLikeLeak(s)
  if (!secret.hit && !leak.hit) return { ok: true, text: s, why: '' }

  const clean = redactSensitive(s).trim()
  // 抹完复查：占位词自己不能触发规则；仍命中说明有规则没覆盖到的写法，
  // 这时宁可整条不发，也不把半截凭据送出去。
  if (!clean || !hasContentAfterRedaction(clean) || looksLikeSecret(clean).hit || looksLikeLeak(clean).hit) {
    return { ok: false, text: '', why: secret.hit ? 'secret' : 'leak' }
  }
  return { ok: true, text: clean, why: '', redacted: true }
}
