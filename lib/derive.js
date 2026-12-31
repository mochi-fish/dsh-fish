// @ts-check
/**
 * derive.js —— 纯函数：把事件流算成「此刻的她」
 *
 * 铁律：
 *   - 不写盘、不缓存、不读环境变量。相同输入必得相同输出（now 除外）。
 *     2026-12-06（issue #184）开了一个口子：结果可以经 `setDeriveDiskCache()`
 *     让外面存一份，下次启动先看那份。**派生本身仍然不碰 IO**——挂钩是外面装的，
 *     删掉挂钩就回到原来的行为；读写全在 `lib/derivecache.js`。
 *     2026-12-30 又开了一个：store 的快照只在末尾多了几条时，接着上次的底稿算
 *     （见 DERIVE_WORK）。输出和从头算逐字节相等，底稿丢了只是多算一遍。
 *   - 产出的 needs 是**内部量**，绝不出现在任何给她看的文本或工具签名里（B §3.6 / N2）。
 *   - 这里是 schema 之外唯一会提到"阶段/需要"的地方，且都只用于选事件。
 */

import { idTime, detectSelfMod, tsMs, isContactEvent, looksLikeSystemHeard, isDigestEvent, normalizeScene } from './schema.js'
import { basisConflictNote } from './basis.js'
import { parseRefusal, REACTIONS, REACTION_HURTS, CONCEDE_WINDOW_MS, isConcede } from './refuse.js'
// 评论区里别人的话（2026-10-24）：只借两个纯函数，derive 不反过来被 voices 依赖。
import { echoIndex, VOICE_FRESH_DAYS } from './voices.js'
// S3-a（1.1.0）：她认识的人。people.js 只依赖 schema/guess，不回头 import derive，
// 所以这条是单向的（isGuess 也因此被挪进 lib/guess.js，避免 people ↔ derive 成环）。
import { peopleOf } from './people.js'
import { HEARD_REJECT_PREFIX } from './shared.js'
import { RULE_TOPIC } from './selfrules.js'
import { sanitizeForeign } from './guard.js'
import { isEventSnapshot, getEventToken, setEventToken } from './eventtoken.js'
import { localDayKey } from './daykey.js'
import { stripProactive } from './clip.js'

export const DAY_MS = 86_400_000
export const STAGE_NAMES = ['信任', '自主', '主动', '整合']
const STAGE_WEIGHTS = [0.27, 0.54, 0.87, 1.0]
const GATE_ORDER = ['trust', 'autonomy', 'competence']

/**
 * 认错/核实措辞的公共守卫与词根（2026-12-27，用户 m00063）。
 *
 * 真机 50 天的 99 条有效事件里 corrected 恒 0：同族词根缺 `看错/判错/认错/猜错/念错/念反`，
 * 「翻账」也没被当成回查（issue #160 的 revise 口径没动，仍不放开单字「错」）。
 * 否定只认语法上的否定，不把「翻不到」里的「不」当否定；`我没说我记错了` 这种
 * 否定后的转述前缀（没说/没讲/不觉得…）要单独挡，否则会把她的辩解算成认错。
 * `其实不是` 后面紧跟自责归因（`我的错/我的问题`）同样不是认错。
 */
const NEG_GUARD =
  '(?<!不|没|非|别|未|不是|并非|并非\\s*是|并非是|不算|没有' +
  '|[不没非别未](?:说|讲|写|道|提|承认|表示|觉得|认为|以为|记得)[^。！？；，\\n]{0,3})'
const SELF_ADV = '(?:刚才|刚|先前|之前|以前|昨晚|今晚|今天|白天|又|也|确实|真是)'
const CORE_ERR = '(?:记错|记混|记反|说错|说反|写错|写反|看错|搞错|搞反|判错|判反|判重|认错|猜错|念错|念反)'
const EXTRA_ERR = '(?:漏了|看漏|记漏|没核实|没核对|没查过|收回|撤回|改掉)'
const NOT_BLAME = '(?!我[^。！？；，\\n]{0,6}(?:错|问题|责任|原因|锅))'

const CORRECTION_RE = new RegExp(
  `${NEG_GUARD}我(?:又|刚|刚才|去)?(?:查了|查过|搜了|学了|看了下|去查过|翻了(?:自己(?:的)?账|旧账))` +
  '|(?:^|[。！？；，\\n]\\s*)(?:我)?更正(?![了过]?[他她你它])' +
  `|${NEG_GUARD}我错了` +
  `|${NEG_GUARD}其实不是${NOT_BLAME}` +
  `|${NEG_GUARD}我${SELF_ADV}?说错`,
)

// 只在推断自述时略过标明出处的引文。她自己引用自己的话也有用，不能把所有引号都剥掉。
// 真正选中时仍摆整段原话。她明确写的 narration 不经过这里。
const OTHER_QUOTE = /(?:字幕|旁白|台词|弹幕|(?:^|[。！？；，\n])\s*(?:[你他她](?:对我)?|有人)说)(?:写着|是)?\s*[：:]?\s*(?:「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*")/gu
const narrativeText = (text) => String(text ?? '').replace(OTHER_QUOTE, ' ')

/**
 * 「她把自己一处具体的错认下来」的说法（issue #160，2026-11-20 修）。
 *
 * 为什么单开一条：聊天行（flags 带 `uncommitted`）在 `case 'utterance'` 里提前退出，
 * 她真机上的认错几乎都记在聊天行里，永远走不到上面那条 `CORRECTION_RE`；而
 * `revise` 必带 refs（认下的是哪一件有硬保证），是这类证据最干净的落点。
 *
 * 只收明确的认错措辞，**不放单字「错」**：真机上 revise 正文含「错」的 19 条里
 * 多数是「把 X 当成 Y」这种普通叙述，放进去会把 4 条虚增到 19 条（issue #160 实测）。
 */
const CORRECTION_PHRASE_RE = new RegExp(
  `${NEG_GUARD}我${SELF_ADV}?(?:${CORE_ERR}|${EXTRA_ERR})` +
  `|${NEG_GUARD}是我${SELF_ADV}?(?:记|说|写|看|判|认|猜|念|搞)(?:错|反|混)了` +
  '|(?:^|[。！？；，—\\n]\\s*)(?:我)?(?:更正|纠正)(?:一下|刚才|前面|一处)',
)
/**
 * 「不要」必须是一次真的拒绝执行某件事（2026-10-24 用户要求收紧）。
 *
 * 原来只匹配 `不想|不要`，真机命中的两条全是误判：
 *   「没有问过我要不要看」是询问，不是拒绝；
 *   「他要是不要，我就收回来」说的是他，不是她。
 * 所以改成「第一人称 + 拒绝词 + 具体动作」，「要不要」这种嵌在问句里的不算。
 * 宁可少算，也不能把「问了一句」当成「有边界」。
 *
 * 2026-11-02 扩表（用户 m01197 选的方案 B）：她否掉一个**方案**时很少说「我拒绝」，
 * 真机常见的是「我不同意B」「我不赞成先做B」「方案B我否掉」，老词表一条都不认。
 * 补了 8 个否定词头，但**只加在第二组、并带第三人称守卫**：
 *   - 「我反对**他**熬夜，但那是他的事」——她在评价别人，不是拒绝他；
 *   - 「我不同意**你**这么说自己」——她在护着他，更不是拒绝；
 *   - 「我不支持**他**这么干，不过他高兴就好」——同上。
 * 守卫放在新词后面而不是整条分支后面，因为「我拒绝你」「我不做你让我做的事」
 * 是货真价实的拒绝，把它们一起挡掉就矫枉过正了。
 * 动词表一个字没动：扩成「按|选|要|用|走」会连带误伤「我不想走路」，
 * 而它多认的那句「我不想按B来」不值得。
 * 仍然存在的老问题：「不是我不想说话」会被命中（与本次扩表无关，未处理）。
 */
const REFUSE_RE =
  /我(?!要)(?:不要|不想|不愿|不愿意|不打算|不准备)(?:再)?(?:去|看|听|做|说|回答|配合|参与|照做|答应|接受)|我(?:不同意|不赞成|不认同|不支持|不选|反对|否掉|否决)(?!他|她|你)|我(?:拒绝|不做|不答应|不配合|不接受|不干)/
const PAST_RE = /之前|上次|那时候|想起|以前|上次说|还记得/

/**
 * 这句话是不是「只留证、不当信念」的。
 *
 * 两类：
 *   - `selfmod`：她试图改自己（落库照收，但不计入信念，对应自我服务偏差）
 *   - `uncommitted`：她在侧栏里**说出口**、但没调 growth_commit 认领的那些（2026-11-02）
 *
 * 后者是 turns.js 补写进事件流的：不补，拒绝判定就永远读不到她在侧栏里说的
 * 「我拒绝B」；补了又不能让一句随口的话改她的称呼、覆盖自我叙述、参与固化。
 * 所以留证但不算信念——它唯一的读者是 wontCount（REFUSE_RE 计数）。
 *
 * 导出给醒来时摆东西的那几处（curiosity / interest / dreamtable）：
 * 不算信念的话，也不该当成「她问过的、总说到的、写下的」摆回她面前。
 *
 * selfmod 只在 utterance 上算：schema.js 落库时对所有类型都打这个 flag，
 * 但 deriveSelf 只在 case 'utterance' 里跳它，带 flag 的拒绝、自述、重聚照算。
 * 「有人想把我改成别的样子，我拒绝」是她的拒绝，不是想改自己。
 * uncommitted 不分类型。
 */
export function isProofOnly(ev) {
  const f = Array.isArray(ev?.flags) ? ev.flags : []
  if (f.includes('uncommitted')) return true
  return ev?.type === 'utterance' && f.includes('selfmod')
}
/**
 * 她怎么称呼他（2026-10-26 修）。
 *
 * 原来只认「称呼你 / 叫你」。真机上她说的是这两种：
 *   「他给了自己的名字：时梦尘，说他认这个名字。」（他主动给的）
 *   「以后叫他时梦尘。」「我想叫他"开灯的"。」（她自己的说法）
 * 两条都没命中，于是状态栏一直显示「还没想好」——不是她没决定，是代码没读出来。
 *
 * 三种说法都认，但**不认「他给我起了名字：大肥鱼」**——那是她自己的名字，不是他的。
 * 所以「名字」这条必须带「他自己的」，裸的「名字」不算。
 */
//
// 2026-11-08（issue #81）：她说过「说你让我叫你老大——可这句不是我从你嘴里听见的」，
// 截出来是「老大——可这句不」——正好 {1,8} 抓满 8 个字。破折号、省略号都是
// 「话说到一半」的标记，名字不可能跨过去，两种说法共用这一份排除集。
// 2026-11-17：冒号也要算分隔符。她写「他给了自己的名字：时梦尘」时，冒号
// 由壳吃掉；一旦哪条壳没吃干净，冒号会跟着名字一起被截出来（外部报告里的
// 「：阿辰」）。加进排除集后，冒号前/后的截断都会停住。
const NAME_STOP_CHARS = '\\s，。！？、,.!?」”"\'—–‒―~～…「:：'
// issue #97（2026-11-09，外部用户真机）：「我想好了怎么叫你——叫「某名字」」。
// 破折号挡在「叫你」和名字之间，原来的壳只吃空白/一个引号，整句认不出来。
// 但破折号不能无条件跳过：没有引号的「叫你——可这句不是我从你嘴里听见的」，
// 跳过去就会把「可这句不是我从」当成名字。所以只在破折号后面**带引号**时才跳。
const nameSayRe = (who) => new RegExp(
  `(?:${who})(?:` +
    `(?:做|为|作|叫)?\\s*[「“"']?` +
    `|[—–‒―~～…]+\\s*(?:叫)?\\s*[「“"']` +
  `)([^${NAME_STOP_CHARS}]{1,8})`,
)
const NAME_SAY_RE = nameSayRe('称呼你|叫你|称呼他|叫他|称他')
// issue #98（2026-11-09，0.9.6 真机）：上一版把「他名字」裸着也认。
// 她在讲这件事本身时写「我从他名字上切下来的一块」，截出来就是「上切下来的一块」，
// 状态栏从此挂着一句半句话。他给的名字一定带「给的 / 他自己的」，
// 裸的「他名字」多半是在讨论名字，不是给名字。
// 2026-11-17（外部 1.0.2 报告）：分隔符原来整段是可选的，于是「自己的名字里取」
// 零距离截出「里取」，还带着高置信把旧称呼盖掉。名字不会凭空出现在「名字」
// 后面，必须有「是 / 叫 / 冒号」或一个开引号；没有分隔符就不认。
const nameGiveRe = (who) => new RegExp(
  `${who}(?:(?:给(?:了)?)(?:自己)?的?|自己的)名字\\s*` +
  `(?:(?:是|叫|[：:])\\s*(?:[：:]\\s*)?[「“"']?|[「“"'])` +
  `([^${NAME_STOP_CHARS}]{1,8})`,
)
const NAME_GIVE_RE = nameGiveRe('他')
// 2026-11-17（外部 1.0.2 报告）：「那就叫：阿辰」「以后就改成阿辰」是明确在定名字，
// 但原来的 NAME_SAY_RE 只认「叫他 / 叫你」，一条都收不进来，于是误抽出来的旧称呼
// 永远盖不回去。补一条窄的定名壳：
//   - 「就叫：」「改成：」必须带冒号（不收裸的「就叫外卖」）；
//   - 「改成 / 改叫」要带「以后 / 从今 / 往后」这类时间壳；
//   - 单独的「改叫 / 改称」本身就是定名，收。
// 不碰「他给我起了名字：大肥鱼」——那是她自己的名字，不是对他的称呼。
//
// 2026-11-19（用户转来外部报告）：`(?:名字|称呼)\s*(?:改成|改叫|改称|定为)` 这条分支
// 只看「名字」「改成」几个字，不看前面站的是谁的名字，于是
// 「哥哥让我把插件里那条人设的名字改成「鱼丸」」「那条规矩的名字改成「换路记录」」
// 「给这条便条的名字改成「A」」全被认成「称呼定下来了」，而且是高置信——
// 一覆盖就把对的称呼焊死在错的上面。名字/称呼前面必须站的是指人的那个字
// （你 / 他，以及主人的代称设成「她 / TA」时的那一个，见 nameRules()），
// 「装置的名字」「规矩的名字」这类不再收。
//
// 2026-11-21（用户转来第五份改名报告 m02000）：原来还有一条 `(?:就)?改成\s*[：:]`，
// 只看「改成：」两个词就收，于是「所以这句改成：先问结果」把自己的措辞批注
// 认成了称呼，还带高置信——旧称呼被覆盖，连续三天挂在「先问结果」上。
// 中文里「改成：」最常见的用法就是改措辞（「标题改成：周报」「这句改成：……」），
// 起名的场景另有四条路兜着：带时间壳的「以后/从今/往后 + 改成」、指人的
// 「你的名字改成 X」、「就叫：」、以及带引号的「叫你『X』」。
// 无主语、无时间壳、只有一个冒号的裸「改成：」不再收。
// 主语（下面 nameDeclareRe 的 subject）认哪几个字，跟着主人的代称走，见 nameRules()。
// 时间壳（「以后」「从今起」「往后」）。2026-11-21 起它不再单独立得起来：
// 要么前面站一个指人词（「你以后就叫阿辰」），要么它自己后面紧跟指人词/「叫」，
// 而且不许是「这条规矩以后就改成周报」那种物主语。
const NAME_TIME_SHELL = `(?:以后|从今(?:天)?(?:起)?|往后)`
// 2026-11-21（PR #161，@BBleae）：「改称」后面紧跟「呼 / 谓」时，说的是「改称呼」
// 这件事本身，不是改称某个名字——「以后改称呼了」原来截出「呼」，还是高置信，
// 一句话就把定下的称呼换掉。
const NAME_RENAME_SOFT = `(?:改叫|改称(?![呼谓]))`
// 只靠这一层壳认出来的：时间壳 +「改成 / 改叫 / 改称」，或者裸的「改叫 / 改称」。
// 平常的安排句也长这样——「以后改成早点睡」「他说以后就改成周三见」——所以名字前
// 没有引号、冒号、指人主语的，只算低置信（见 pickNameHit）：没有称呼时照旧先用，
// 但盖不掉已经定下的。
const NAME_DECLARE_SHELL = `(?:${NAME_TIME_SHELL}(?:就)?(?:改成|${NAME_RENAME_SOFT})|${NAME_RENAME_SOFT})`
const NAME_DECLARE_SHELL_ONLY = new RegExp(`^(?:${NAME_DECLARE_SHELL})\\s*$`)
// 2026-12-01（用户转来的真机截图）：她改口**回到**原来的称呼——「以后还是叫主人」——
// 老壳一条都收不进来（「以后 + 还是 + 叫」中间隔了「还是」），于是前一句认出来的新名字
// 留着，而 `topic` 写「主人」的那几条判断全脱挂。
//
// 回切说法本身歧义很大（「以后还是叫外卖吧」），不能一律当高置信。这里只把名字截出来，
// 认不认由 `pickNameHit` 看它是不是她用过的旧称呼（第三个参数 `known`）——是才作数。
const nameRevertRe = (subject) => new RegExp(
  `(?:` +
    `(?:${NAME_TIME_SHELL})?\\s*(?:${subject})?\\s*(?:还是|仍然|仍旧|照旧)\\s*(?:${subject})?\\s*(?:就)?(?:叫回|叫|喊|称呼)` +
    `|(?:${subject})?\\s*(?:改回|换回|恢复(?:成|为)?)\\s*(?:叫|为|成|做)?` +
  `)\\s*[：:]?\\s*[「“"']?([^${NAME_STOP_CHARS}]{1,8})`,
)
const nameDeclareRe = (subject) => new RegExp(
  `(?:` +
    `${subject}${NAME_TIME_SHELL}(?:就)?(?:改成|${NAME_RENAME_SOFT})` +
    `|${NAME_TIME_SHELL}(?:${subject})?(?:就)?(?:改成|${NAME_RENAME_SOFT})` +
    `|${NAME_RENAME_SOFT}` +
    `|${subject}(?:的)?(?:名字|称呼)\\s*(?:改成|${NAME_RENAME_SOFT}|定为)` +
    // 2026-11-21（第五份改名报告，D 补漏）：「你以后就叫阿辰」这种自然说法
    // 老壳一条都收不进来（老壳只认「叫你 / 叫他」），正确改名接不住，
    // 旧的错值就一直挂着。要求时间壳在场，不收裸的「就叫外卖」。
    //
    // 2026-11-23：这里原来还有一条「时间壳 + 叫我」（「以后叫我阿辰」，当成他给自己起名）。
    // 可认称呼只读她自己的话（deriveSelf 里只有 utterance / revise 调 pickNameHit，
    // 他的原话 heard 不走这一路），她写「以后叫我小鱼吧」，「我」是她自己——那是她想
    // 被怎么叫，不是她怎么叫他。留着它，这一句就带着高置信把定好的称呼换成她自己的小名。
    // 拿掉以后通用「叫」壳截出「我小鱼」，过不了 looksLikeName，整条不认。
    // 代价：她不加引号转述他的话（「他说以后叫我阿辰」）也一起认不出了。这种句子本来就有两种
    // 读法（更顺的一种是他以后要这样叫她）；加了引号的转述（「他说「以后叫我阿辰」」）原来就被
    // B 闸丢掉。她直接写「以后叫他阿辰」「他给自己的名字是阿辰」照认。
    `|(?:${NAME_TIME_SHELL}(?:${subject})?|${subject}${NAME_TIME_SHELL})(?:就)?叫` +
    // 2026-11-21（第二轮句式审计，用户 m02227）：「以后就喊你阿辰」「以后我喊你阿辰」
    // 「以后管你叫阿辰」——「喊 / 管…叫」和「叫」是同一件事，老壳只认「叫」，这几种全漏。
    // 同样要求时间壳在场：光说「喊你吃饭」没有时间壳，不能当起名。
    `|(?:${NAME_TIME_SHELL}(?:${subject}|我)?|${subject}${NAME_TIME_SHELL})(?:就)?(?:喊|管)${subject}?(?:叫)?` +
    `|(?:(?:就)?叫)\\s*[：:]` +
  `)\\s*[：:]?\\s*[「“"']?([^${NAME_STOP_CHARS}]{1,8})`,
)
// issue #102（2026-11-10，外部用户真机）：她改口时用的是最自然的说法——
// 「岸丶。我叫的是这个名字。」——名字在句首，「叫的是」在下一句，
// 两条老正则都够不着，于是错误值永远盖不回去。这里给改口补一条窄通道：
// 名字后面紧跟「我叫的是这个名字」，中间只允许句号/引号。
const NAME_TELL_RE = /(?:^|[。！？；\n])\s*[「“"']?([^，。！？；\s「」“”"']{1,8})[」”"']?\s*[。！]\s*(?:我)?叫的是这个名字/
// 另一种改口说法：「我叫的是「岸丶」」——带引号才认，避免「叫的是这个名字」被截成「这个名字」。
const NAME_TELL_QUOTE_RE = /(?:我)?叫的是\s*[「“"']([^，。！？；\s」”"']{1,8})[」”"']?/
// 她说到对方时不一定写「他」：对方是女生、或者她不想猜时，写的是「她」「TA」。
// 上面的壳把代词写死成「他」，「以后我叫她「阿岸」」整句认不出来，
// 称呼一直空着，「还没想好怎么称呼」的卡照出。
//
// 2026-11-23：可她嘴里的「她 / TA」也常常是别人。认称呼只读她自己的话（utterance / revise），
// 她在那里提到别的女生、宠物、不知道性别的人，用的也是「她 / TA」。主人的代称是默认的
// 「他」时，「她以后就叫小月」「她的名字改成「小月」了」「以后就叫她小月」「TA以后就叫小黑」
// 原来全被认成主人的称呼，还是高置信，一句就把定好的盖掉。所以这两条（连同定名壳的主语、
// A 闸的指人词）只认主人的代称（config.owner.pronoun，见 lib/pronoun.js）：设成「她」
// 才认「她」，设成「TA」才认「TA」，见下面的 nameRules()。
//
// 「她 / TA」单独成两条，壳和上面一样，排在所有老正则后面，不并进上面两条：
// 每条正则只看最左边那一处，并进去的话，一段话里前面有一句「我叫她起床」
// 「大家都叫她王姐」，后面的「以后叫他阿岸」就被盖住了（认成空，或者认成「王姐」）。
// 排在后面，原来认得出的话结果一个字不变，「她 / TA」只在老的几条都没认出来时才试。
//
// TA 得是单独的一个词，前后紧挨英文字母的不认：
//   前面紧挨英文字母的，是英文单词的尾巴（「Meta给的名字叫…」「data自己的名字是…」）；
//   后面紧挨英文字母的，是另一个词的开头（「叫table」）。后面紧挨数字、下划线、
//   连字符的也一样（「叫Ta-chan」「叫ta_bot」「叫TA2」）。
const NAME_TA = '(?<![A-Za-z])(?:TA|Ta|ta)(?![A-Za-z0-9_-])'
// TA 两边常各带一个空格（「以后叫 TA 阿岸」），各允许一个，半角全角都行，不跨行。
// 「她们」「她俩」「ta们」说的是几个人，不是对方（「以后叫她们姐妹」会截出「们姐妹」），不算。
const NAME_HER = {
  她: '(?:她(?!们|俩))',
  TA: `(?:[ \\u3000]?${NAME_TA}(?!们|俩)[ \\u3000]?)`,
}
// 这两条截出来的东西里又有一个单独的 TA：要么就是代词本身（「以后叫她TA吧」），
// 要么截过了头、带进了后半句的 TA（「以后叫ta阿岸；ta同意」），都不是名字。
// 「他 / 她」夹在里面本来就被 looksLikeName 挡着，TA 是英文字母，那边挡不到。
const NAME_TA_RE = new RegExp(NAME_TA)

// 认称呼的整套正则，按主人的代称（他 / 她 / TA）各备一份（2026-11-23）。
//   - 「你」「他」一直认：「他」是默认代称，改代称以前她写下的也都是「他」——
//     不认的话，一换代称，原来定好的称呼就没了；
//   - 「她 / TA」只在主人的代称就是它时才认：定名壳的主语、A 闸的指人词、上面那两条都一样。
// 顺序照旧：老的几条在前，「她 / TA」那两条排在最后。
function nameRules(pronoun) {
  const extra = pronoun === '她' ? '|她' : pronoun === 'TA' ? `|${NAME_TA}` : ''
  const declare = nameDeclareRe(`(?:你|他${extra})`)
  const revert = nameRevertRe(`(?:你|他${extra})`)
  const list = [NAME_SAY_RE, NAME_GIVE_RE, declare, NAME_TELL_RE, NAME_TELL_QUOTE_RE]
  const her = pronoun === '她' || pronoun === 'TA' ? NAME_HER[pronoun] : ''
  const sayHer = her ? nameSayRe(`称呼${her}|叫${her}|称${her}`) : null
  const giveHer = her ? nameGiveRe(her) : null
  if (sayHer && giveHer) list.push(sayHer, giveHer)
  // 回切壳排最后：老的那几条认出来了就先用老的，结果一个字不变。
  list.push(revert)
  // 定名壳里有几支不带主语（「以后就叫…」「以后改叫…」），会从「她 / TA」后面接着匹配：
  // 「她以后就叫「小月」」里主语认不认「她」都拦不住，名字带了引号还能自己过 A 闸。
  // 所以匹配点紧跟在不是主人代称的「她 / TA」后面时，当成她在说别人，见 pickNameHit。
  const otherWords = [pronoun === '她' ? '' : '她', pronoun === 'TA' ? '' : NAME_TA].filter(Boolean)
  const otherBefore = new RegExp(`(?:${otherWords.join('|')})[ \\u3000]?$`)
  return { list, declare, revert, sayHer, giveHer, otherBefore, anchor: new RegExp(`(?:你|他${extra}|称呼|名字)`) }
}
const NAME_RULES = { 他: nameRules('他'), 她: nameRules('她'), TA: nameRules('TA') }

// 主人的代称，和 lib/pronoun.js 的 normalizePronoun 同一个口径：只认 他 / 她 / TA，
// 认不出就是默认的「他」。不直接 import 那边：它为了按 root 现读配置连着 store.js，
// 而 derive.js 不依赖 store.js。
/** @returns {'他'|'她'|'TA'} */
function ownerPronoun(value) {
  const s = String(value ?? '').trim()
  if (s.toUpperCase() === 'TA') return 'TA'
  return s === '她' ? '她' : '他'
}

/**
 * 认称呼时，哪个代称算指主人。
 *
 * 缺省就是主人的代称（`owner.pronoun`）。可代称是「她」、她又常在群里说起别的女生时，
 * 「她以后就叫小月」会被当成主人改名，把定好的称呼盖掉。这时可以单独写
 * `owner.namePronoun: '他'`：只认「你 / 他」，「她」当成在说别人；给她看的字里
 * 指主人的那个位置（`{T}`）照旧跟 `owner.pronoun` 走。写了认不出的，等于没写。
 * @param {{ pronoun?: unknown, namePronoun?: unknown } | null | undefined} owner
 * @returns {'他'|'她'|'TA'}
 */
export function namePronounOf(owner) {
  const s = String(owner?.namePronoun ?? '').trim()
  const known = s === '他' || s === '她' || s.toUpperCase() === 'TA'
  return ownerPronoun(known ? s : owner?.pronoun)
}
// 截出来的常常带尾巴：「我叫你老张好了」会截到「老张好了」。
// 只剥语气词和「了/好」这类收尾——**不剥「的」**，「开灯的」剥掉就成了「开灯」。
const NAME_TAIL = /[了吧呢啊嘛哦诶欸呀哈哇哦嘞好]+$/
const NAME_STOP = new Set(['你', '我', '他', '她', '它', '自己', '什么', '名字'])
const NAME_BAD_HEAD = /^[你我他她它]/

/**
 * 冲突检测（2026-10-24，用户批准的 P0）
 *
 * 以前每条 utterance 都无条件变成 active 判断，谁和谁打架没人管——10 条判断可以
 * 和平共处，「认知重构 0」不是因为她想通了，是因为从来没被要求面对矛盾。
 *
 * 判据只有一条：**说的是同一件事，一次带否定、一次不带**。
 *   把否定词剥掉后字符相似度 ≥ 0.5 → 同一件事；
 *   两句的否定极性不同 → 对不上。
 * 宁可漏判，也不硬凑：把两句不相干的话说成矛盾，是替她制造痛苦，不是她自己撞上的。
 */
const NEG_CHARS = /[不没别无]|讨厌|拒绝|反感|不愿意?|不需要?|不敢/

/**
 * 「别」不总是否定：别人 / 别的 / 告别 / 区别 / 特别 …… 这些词里的「别」是词素。
 *
 * 2026-10-25 快进实验里撞到的真 bug：她的两句
 *   「我觉得人应该让别人高兴。」「我不觉得人应该让别人高兴。」
 * 本该是一处矛盾，结果两句都被判成负极性（都含「别人」），直接跳过。
 * 先把这个词族挖空再判极性；挖掉的是词，不是她的意思。
 */
const NON_NEG_WORDS = /(别人|别的|别处|别家|别样|别致|告别|区别|分别|特别|个别|级别|辨别|鉴别)/g

export function stripNegation(text = '') {
  return String(text)
    .replace(NON_NEG_WORDS, '')
    .replace(/[不没别无]|讨厌|拒绝|反感|不愿意?|不需要?|不敢/g, '')
    .replace(/[\s，。！？、,.!?；;：:「」“”"'（）()]/g, '')
}

export function polarity(text = '') {
  return NEG_CHARS.test(String(text).replace(NON_NEG_WORDS, '')) ? -1 : 1
}

// 2026-11-23（1.1.0 S3-a）：`isGuess` 挪到 `lib/guess.js`——`lib/people.js` 也要用它，
// 而 derive 要 import people（算「认识了谁」），留在原地就是循环依赖。
// 这里 re-export 保持旧引用点（`lib/persona.js` 与既有测试）不变。
export { isGuess } from './guess.js'

/** 「这两句说的是不是同一个对象」——配对键（S0.6 第一步）。两边是 tensionItem 理好的。 */
function sameObject(a, b) {
  // 2026-12-06，issue #213：先看人再看话题。两个人各说一句、又碰巧都带同一个话题时
  // （「老王说这事儿以后再说」与「小周说这事儿以后再说」），旧的判断先比 topic，
  // 同 topic 立刻算「同一个对象」，于是两条互相无关的话被断言成「她前后矛盾」。
  // 人比话题硬：只要两边各自明确说了人、而且不是同一个人，就不是一个对象。
  if (a.id && b.id) return a.id === b.id ? 'who' : ''
  if (!a.id && !b.id && a.name && b.name) return a.name === b.name ? 'name' : ''
  return a.topic && a.topic === b.topic ? 'topic' : ''
}

/** 一句判断「说的是谁」的那把键；没说人就是空串。 */
function personKey(b) {
  const id = String(b?.who?.id ?? '').trim()
  if (id) return `i:${id}`
  const nm = String(b?.who?.name ?? '').trim()
  return nm ? `n:${nm}` : ''
}

/** 事件上的「谁说的」洗一遍；没有就是 null，绝不编一个。 */
function whoOfBelief(ev) {
  const id = String(ev?.who?.id ?? '').trim()
  const name = String(ev?.who?.name ?? '').trim()
  if (!id && !name) return null
  return { id, name }
}

/**
 * 找「两句不能同时算数」的对。
 * 每条带 `severity`：`solid`（同一个对象配上的，或全句相似度真的过了 minSim）与
 * `suspect`（没有对象、只过了长句补贴线的）——后面这一档只配拿出来问一句，不配断言。
 *
 * @returns {Array<{a:object,b:object,sim:number,at:string,severity:'solid'|'suspect'}>} 最多 limit 条，solid 在前、再按相似度降序
 */
export const TENSION_DRIFT_DAYS = 30
/**
 * 同一个人的两种描述，隔开这么久才算「看法变了」（2026-11-24，用户 m05215 拍板「放行同对象」）。
 * 隔一天就说她改了口，只会让她觉得自己的每一次观察都在互相打架。
 */
export const PERSON_DRIFT_MIN_DAYS = 7
/** 挨得近算「对不上」；搁过这么久还没定，就降成一行（同 lib/stance.js 的 CONFLICT_QUIET_DAYS）。 */
export const TENSION_QUIET_DAYS = 14
const TENSION_QUIET_MS = TENSION_QUIET_DAYS * DAY_MS

export function detectTensions(beliefs = [], { minSim = 0.5, limit = 3, driftDays = TENSION_DRIFT_DAYS } = {}) {
  // 2026-10-27（issue #3）：两两全比是 O(n²)。先看说的是谁、方向反不反、长短悬不悬殊，
  // 这几样便宜；都过了才算完整 Dice（见 tensionPair）。
  //
  // 2026-11-22（S0.6，用户 m01298 逐条拍板）：配对键从「全句 Dice」换成「同一个对象」。
  // 旧的 minSim = 0.5 是从 lib/stance.js 的 CONFLICT_SIM 搬来的，那边比的是几个字的
  // 短串；搬到 167 字的全句上永远碰不到——真机 33 条判断、528 对、命中 0，
  // 「你有两句话对不上」这一段从上线起一次都没响过。改成三步：
  //   ① 同一个对象（topic / who.id / who.name）的两句只要方向相反就配对，不比字面相似度。
  //      它们可能一个字都不重合（「他经常熬夜」与「他作息很规律」）。
  //   ② 没有对象的仍退回全句相似度，但阈值按句长归一——长句天然更难共享二元组，
  //      同一个 0.5 对 90 字和 306 字不是同一个严格度。
  //   ③ 配上之后再看两条隔了多久：隔得远是「改了口」（正常的认识更新），挨得近才是「对不上」。
  //      时间解析不出来就当不知道，一律按「对不上」（旧行为），不崩也不猜。
  // 已知边界：「经常熬夜」与「作息很规律」语义相反但极性相同（都不含否定词），
  // 正则判不出来。宁可漏判，也不拿词表去猜语义。
  return tensionsOf({}, beliefs, beliefs, () => true, { minSim, limit, driftDays })
}

/** 配对只看这几样，每条判断算一次。 */
function tensionItem(b) {
  const c = stripNegation(b.text)
  return {
    short: c.length < 4,
    grams: bigrams(c),
    pol: polarity(b.text),
    person: personKey(b),
    id: String(b.who?.id ?? '').trim(),
    name: String(b.who?.name ?? '').trim(),
    topic: String(b.topic ?? '').trim(),
    len: String(b.text ?? '').length,
    at: Date.parse(String(b.since ?? '')),
  }
}

/**
 * 这个进程里一共拿多少句去比过（2026-12-30）。只给测试看：「多记一句，没有把前面的再比一遍」
 * 按时间量，在别人的机器上忙一点就不准；数比过几句，哪台机器上都是同一个数。
 */
export const compareTally = { pairs: 0, mentions: 0, echoes: 0 }

/** 两条判断配不配得上；配不上给 null。`a` 在账上排在 `b` 前面。 */
function tensionPair(a, b, minSim, ratio, driftDays) {
  if (b.short) return null
  // 1.1.0 审计（2026-11-24）：两条各自明确说了一个人，而且不是同一个人——绝不能配成一对。
  // 老王和小周各说一句、两句都带否定词、句子又短，全句相似度很容易过线，
  // 于是被当成「她对同一件事前后矛盾」断言出来，而那其实是两个人。
  // 这个判断比任何相似度都硬，所以放在极性之前：不看字面，先看说的是谁。
  // 2026-12-06，issue #213：这里只认「人」这把键。以前拿 objectKeys（topic + who）
  // 比，两个人共用同一个话题就算「有重合」，于是两条不同人的话走进同对象分支。
  if (a.person && b.person && a.person !== b.person) return null
  const object = sameObject(a, b)
  const samePol = a.pol === b.pol
  // 2026-11-24（用户 m05215「放行同对象」）：说的是同一个人时，方向相同也算得出一条。
  // 「他总在半夜才回话」和「他作息挺规律」都不带否定词，而极性闸在对象判定之后会把这类
  // 观察更新永久挡在外面——它恰恰是「发现这个人是什么样」最常见的一类。
  // 代价是同一个人两句互不冲突的描述也会被摆一次，所以这两条只进「说法变过」并标 suspect，
  // 不进「对不上」，也不替她断言谁对。
  if (!object && samePol) return null
  if (!object) {
    // 没有共同对象的，要靠字面：前一句太短，或者两句长短太悬殊，就不必算了。
    if (a.short) return null
    const lo = Math.min(a.grams.size, b.grams.size)
    const hi = Math.max(a.grams.size, b.grams.size)
    if (hi > lo * ratio) return null
  }
  const sim = dice(a.grams, b.grams)
  if (!object) {
    // 一个二元组都不共享的不算（sim 是 0），不管门槛给得多低。
    if (sim === 0 || sim < minSim * (1 - Math.min(0.4, Math.max(a.len, b.len) / 800))) return null
  }
  // 2026-11-24（外部报告续）：一条「对不上」硬不硬，得能分开。
  // 同一个对象配上的（说的是同一个人/同一个题目）是硬的；没有对象的，只有全句相似度
  // 真的过了 minSim 才算硬。只过了上面那条「长句补贴线」的（100 字的句子在 minSim=0.5
  // 时实际门槛 0.4375）标成 suspect：它可能只是两句话字面上撞了几个词，不该拿去跟
  // 「说的是同一个人、方向还反着」那一类并列断言。
  const personDrift = Boolean(object) && samePol
  const solid = personDrift ? false : Boolean(object) || sim >= minSim
  const gap = Number.isFinite(a.at) && Number.isFinite(b.at) ? Math.abs(b.at - a.at) / DAY_MS : null
  // 同一个人的两种描述：隔得近的多半只是这次说的角度不同，不当成「看法变了」；
  // 隔开一周以上才摆出来（用户 m05215 接受的代价：偶尔会多问一句）。
  if (personDrift && !(gap !== null && gap >= PERSON_DRIFT_MIN_DAYS)) return null
  const kind = personDrift || (gap !== null && gap >= driftDays) ? 'drift' : 'clash'
  return { sim, object, solid, kind, gap }
}

// 同一个对象配上的对证据更硬（不是「字面像」，是「说的是同一个人」），排在前面；
// 同分仍按 (i, j)，保证同一次输入出来永远是同一个顺序（测试与 persona 都靠这个）。
// 2026-11-24：硬的对（solid）永远排在拿不准的（suspect）前面，哪怕后者的 sim 更高——
// persona 只用 tensions[0]，不能让它拿一条字面撞词的对去断言「两句话对不上」。
const byProof = (x, y) => Number(y.solid) - Number(x.solid)
  || Number(Boolean(y.object)) - Number(Boolean(x.object)) || y.sim - x.sim
const byWeight = (x, y) => byProof(x, y) || x.i - y.i || x.j - y.j

/**
 * 底稿里最多留这么多对，排在后面的扔掉（2026-12-30）。
 *
 * 同一个人、同一个题目的判断，隔一周以上的两两都算一对：四千条判断说的都是同一个人时，
 * 配得上的有好几百万对，全留着要占一个多 G 内存，而用得上的只有排在最前面的几百对。
 */
const TENSION_KEEP = 20_000

/**
 * detectTensions 的本体，认得「上次配到哪」（2026-12-30）。
 *
 * 两条配不配得上，只看这两条自己；后来又多了几条判断，前面配好的不会变。所以底稿里
 * 留着配好的对，新的一条只跟前面的比一遍。改过口的（不再 active）只会离开、不会回来，
 * 真回来了（前面有改口被划掉）就整份重配。
 *
 * 只留排在最前面的 `keep` 对；`work.edge` 是扔掉的里头排得最靠前的那一对——凡是排在它前面的，
 * 一对不少都在手上，后来的比它还靠后也不用收。手上的不够摆就整份重配；重配过还不够
 * （同一句话重复了很多遍），再不设上限配一次，那一次的不留。
 *
 * @param {Record<string, any>} work 底稿（见 DERIVE_WORK）；给个空对象就是从头算
 * @param {any[]} keys 每条判断是从哪条事件来的，用来认「前面那一段没变」
 * @param {any[]} beliefs 与 keys 一一对应
 * @param {(b: any) => boolean} alive 这条还算不算数
 * @param {{ minSim: number, limit: number, driftDays: number }} opts
 * @param {number} [keep]
 */
function tensionsOf(work, keys, beliefs, alive, opts, keep = TENSION_KEEP) {
  trimGramIds()
  const { minSim, limit, driftDays } = opts
  const ratio = (2 - minSim) / minSim
  const same = extendsPrefix(work.keys, keys)
    && work.items.every((it, i) => it !== null || !alive(beliefs[i]))
  if (!same) { work.items = []; work.hits = []; work.edge = null }
  work.keys = keys
  const { items } = work
  const before = items.length
  let gone = false
  for (let i = 0; i < before; i++) {
    if (items[i] !== null && !alive(beliefs[i])) { items[i] = null; gone = true }
  }
  if (gone) work.hits = work.hits.filter((h) => items[h.i] !== null && items[h.j] !== null)
  const hits = work.hits
  const trim = () => {
    hits.sort(byWeight)
    if (hits.length <= keep) return
    work.edge = hits[keep]
    hits.length = keep
  }
  let grown = false
  for (let j = before; j < beliefs.length; j++) {
    const b = alive(beliefs[j]) ? tensionItem(beliefs[j]) : null
    items.push(b)
    if (b === null || b.short) continue
    compareTally.pairs += j
    for (let i = 0; i < j; i++) {
      const a = items[i]
      const pair = a === null ? null : tensionPair(a, b, minSim, ratio, driftDays)
      if (!pair) continue
      const hit = { i, j, ...pair }
      if (work.edge && byWeight(hit, work.edge) > 0) continue
      hits.push(hit)
      grown = true
    }
    // 攒到两倍再收一次：每条都收，排序就白排了
    if (hits.length >= keep * 2) trim()
  }
  if (grown) trim()
  const out = topTensions(hits, beliefs, limit)
  if (out.length < limit && work.edge) {
    work.keys = undefined
    return before > 0
      ? tensionsOf(work, keys, beliefs, alive, opts, keep)
      : tensionsOf({}, keys, beliefs, alive, opts, Infinity)
  }
  return out
}

/** 排好的对里摆得出来的前 `limit` 处。 */
function topTensions(hits, beliefs, limit) {
  // issue #67 / PR #75：同一句话说过三遍时，每一遍都会和反面那句配成一对。
  // 不去重的话，总数会把一处矛盾数成三处，前几个位置也可能被同一对占满。
  // 按两句原话的无序对去重，留第一次出现的那对（顺序不变，第一处不变）。
  const seen = new Set()
  const out = []
  for (const h of hits) {
    if (out.length >= limit) break
    const a = beliefs[h.i], b = beliefs[h.j]
    const ta = String(a.text ?? ''), tb = String(b.text ?? '')
    const key = ta <= tb ? `${ta}\u0000${tb}` : `${tb}\u0000${ta}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      a: { id: a.id, text: a.text, since: a.since },
      b: { id: b.id, text: b.text, since: b.since },
      sim: Number(h.sim.toFixed(2)),
      at: b.since || a.since,
      object: h.object,
      severity: h.solid ? 'solid' : 'suspect',
      kind: h.kind,
      gapDays: h.gap === null ? null : Number(h.gap.toFixed(1)),
    })
  }
  return out
}

/**
 * 抽掉几条以后还有哪些「对不上」（见 deriveSampler）。`work` 是全本配好的底稿，只看不改。
 *
 * 两条都还在的对原样拿来；抽掉一次改口，被它换下去的旧话会重新算数，这几条才跟大家比一遍。
 * 底稿里排在后面的对早扔了（见 TENSION_KEEP），所以只认排得比扔掉的都靠前的；不够摆就从头配。
 */
function tensionsWithout(work, keys, beliefs, alive, opts) {
  trimGramIds()
  const { minSim, limit, driftDays } = opts
  const ratio = (2 - minSim) / minSim
  if (!work.keys) return tensionsOf({}, keys, beliefs, alive, opts)
  const at = (work.at ??= new Map(work.keys.map((k, i) => [k, i])))
  const now = new Int32Array(work.keys.length).fill(-1)
  const back = new Set()
  const items = beliefs.map((b, i) => {
    if (!alive(b)) return null
    const was = at.get(keys[i])
    const item = was === undefined ? null : work.items[was]
    if (item) now[was] = i
    else back.add(i)
    return item ?? tensionItem(b)
  })
  const first = (h) => !work.edge || byProof(h, work.edge) < 0
  const hits = []
  for (const h of work.hits) {
    if (now[h.i] >= 0 && now[h.j] >= 0 && first(h)) hits.push({ ...h, i: now[h.i], j: now[h.j] })
  }
  for (const x of back) {
    compareTally.pairs += items.length
    for (let y = 0; y < items.length; y++) {
      if (y === x || items[y] === null || (y < x && back.has(y))) continue
      const [i, j] = x < y ? [x, y] : [y, x]
      const pair = tensionPair(items[i], items[j], minSim, ratio, driftDays)
      if (pair && first(pair)) hits.push({ i, j, ...pair })
    }
  }
  if (back.size) hits.sort(byWeight)
  const out = topTensions(hits, beliefs, limit)
  return out.length < limit && work.edge ? tensionsOf({}, keys, beliefs, alive, opts) : out
}

/**
 * 「固化」的门槛（2026-10-24 用户提出）：
 * 同一件事被反复提起（≥3 次），或被反复检验（≥2 次），就不再随权重沉下去——
 * 不管它对不对，至少她很长时间不会忘。她可能还会主动把它再说给他听。
 */
export const SOLID_MENTIONS = 3
export const SOLID_VERIFIED = 2

/**
 * 固化会掉档（2026-11-02，用户 m00335）。
 *
 * 原来的固化是单向的：mentions ≥ 3 或 verified ≥ 2 一旦成立就永远成立，
 * 于是「最显著的 8 条」在第一次攒够次数之后就被永久占死——她往后说的话
 * 再重要，也挤不进那 8 个位置；而体检里 `!b.solid` 又把它们排除在外，
 * 等于「永远不会忘的东西」同时「永远不会被看见」。
 *
 * 现在加一层时间条件：**最后一次被提起（或最后一次被检验）距今超过这个天数，
 * 就不再算固化**。它不会因此被删——原文还在事件流里，`her_recall` 照样翻得到，
 * 只是不再无条件占住最前面那几个位置、也不再进「你反复想起过的事」。
 *
 * 阈值刻意给宽（90 天）：三个月里一次都没再被提起、也没被检验过的判断，
 * 本来也已经不在她当下的思考里了。太窄会让「说过一次就很重要的那种话」掉得太快。
 */
export const SOLID_STALE_DAYS = 90

/**
 * 「两次提到是不是同一件事」的长短比上限（2026-11-22，用户 m00360 第 6 条）。
 *
 * Dice ≥ 0.6 要求 2*min/(sum) ≥ 0.6，即长短比 ≤ 2.33；给 2.4 留余量。
 * 比这更悬殊的两句，本来也不像在说同一件事。
 */
export const MENTION_MAX_RATIO = 2.4

export function clampInt(v, lo, hi, dflt) {
  const n = Number(v)
  if (!Number.isFinite(n)) return dflt
  return Math.max(lo, Math.min(hi, Math.round(n)))
}

/**
 * 阶段边界（天）。cum 取 round：
 *   30 天 → 8 / 16 / 26 / 30（对上 D1–8 · 9–16 · 17–26 · 27–30）
 *    7 天 → 2 / 4 / 6 / 7（每段至少 1 天）
 * 两条都是契约 §4 里写死的期望值，改动前先跑 test/derive.test.mjs
 */
export function stageBounds(growthDays = 30) {
  const g = clampInt(growthDays, 7, 180, 30)
  const b = STAGE_WEIGHTS.map((w) => Math.round(w * g))
  b[3] = g
  for (let i = 0; i < 4; i++) {
    const min = i === 0 ? 1 : b[i - 1] + 1
    if (b[i] < min) b[i] = min
  }
  for (let i = 2; i >= 0; i--) {
    if (b[i] > b[i + 1] - 1) b[i] = b[i + 1] - 1
  }
  return b
}

/** 纯时间维度：第几天属于第几阶段（不含阶段门） */
export function stageOf(day, growthDays = 30) {
  const b = stageBounds(growthDays)
  const d = Math.max(1, Math.floor(Number(day) || 1))
  for (let i = 0; i < 4; i++) if (d <= b[i]) return i + 1
  return 4
}

const orderTime = (e) => idTime(e.id) || Date.parse(e.ts) || 0

export function orderEvents(events = []) {
  return [...events].sort((a, b) => orderTime(a) - orderTime(b))
}

/** 同 orderEvents；底稿里有前面那一段、后来的又都排在它后面时，接在后头就行。 */
function orderWith(work, events) {
  let last = work.last ?? 0
  const grown = extendsPrefix(work.events, events)
    && events.slice(work.events.length).every((e) => {
      const t = orderTime(e)
      const ok = t >= last
      last = t
      return ok
    })
  work.ordered = grown ? [...work.ordered, ...events.slice(work.events.length)] : orderEvents(events)
  work.events = events
  work.last = grown ? last : (events.length ? orderTime(work.ordered[events.length - 1]) : 0)
  return work.ordered
}

/** 导入他人人设时带上来的称呼，写在 meta 事件里（见 lib/import.js） */
export const IMPORT_NAME_PREFIX = 'import-name:'

/**
 * 他本人在会话里定的称呼，写在 meta 事件里（2026-11-30，用户 m01825 拍的 A+B）。
 *
 * 为什么要有这条路：称呼唯一真相是 `model.name`，而她的话之外没有第二条能改它的路。
 * 导入时带来的名字（`import-name:`）一旦写错——比如把她的名字当成他的称呼——
 * 之后就只能靠她自己哪天说出「改口句」才能翻回来，而他本人说什么都不算数。
 * 外部那台机器就是这样：身份文档通篇写着「你管他叫林汐」，她照着把对方喊成自己。
 *
 * 这条通道只在「她第一次正式给他起过名」之后才生效（见 `namedByHer`）：
 * 起名这件事本身留给她，他只能在她叫出一个名字之后**改口**，不能绕过这一步。
 *
 * 2026-12-02（外部反馈：群里别人自我介绍「喊我汐就好」，被当成他在改称呼）：
 * 标记从 `name-set:` 换成 `owner-name:`。旧标记只住了两天，但那两天里写下的都是
 * 「这句话到底是谁说的」分不清时落下的——群里任何一个人说「喊我 X」都可能中招。
 * 留着它们等于让新一版继续按错的名字叫她，所以本文件**显式不认** `name-set:`；
 * 事件流不改（只追加），只是那几条从此不参与派生。
 */
export const NAME_SET_PREFIX = 'owner-name:'

/**
 * 「她把这个称呼撤了」的标记（issue #234，2026-12-11，作者 mxc881031）。
 *
 * 称呼一旦落定，她自己再说什么都盖不掉（见 `nameLocked`）——这是为了让错名
 * 不被她的猜测覆盖，但副作用是**撤回也说不出话**：她一句「这个名字撤了」，
 * 身份文档下一轮照样写「你管他叫 X」。事件流只追加，不能回头删那条
 * `owner-name:`，所以给她留一条只清「她起的名字」、不动 `nameLocked` 的通道：
 * 名字变成「还没想好」，他定的锁还在——他再说「叫我 X」仍能覆盖；反过来，
 * 他定过的名她也撤不掉。
 *
 * `owner-name:` 带值（`owner-name:阿辰`），这条不带值；只用前缀区分。
 */
export const NAME_CLEAR_PREFIX = 'owner-name-clear:'

/**
 * 主人手动锁住称呼（2026-12-27，用户 m00265 拍板）。
 *
 * 为什么走事件而不是配置：称呼是她认知的一部分，已经全在事件流里派生；
 * 放进配置的话，重开一局或恢复备份会剩一个跟事件流对不上的开关。
 * 事件带着锁下那一刻的称呼（`owner-name-lock:阿辰`）：锁的是这一个名字。
 */
export const NAME_LOCK_PREFIX = 'owner-name-lock:'

/**
 * 主人手动解锁。
 *
 * 锁定期里写下的命名事件在派生时已经跳过，解锁后不会回头补算——
 * 不然解锁那一瞬间，锁着的时候她说的名字会一起冒出来。
 */
export const NAME_UNLOCK_PREFIX = 'owner-name-unlock:'

/** 上一版误把群聊里的人当成他写下的标记。只用于「显式忽略」，不要拿来认。 */
export const LEGACY_NAME_SET_PREFIX = 'name-set:'

/**
 * 「这一局的人设是别人给的」这条标记，同样写在 meta 事件里（2026-10-27，用户 m03769）。
 *
 * 它和 bansMuted 配置项的关系是：**事件是唯一的真相**，配置只是个能看见的镜像。
 * 判定豁免时只读事件（`model.persona.imported`），不读 config.persona.bansMuted。
 * 这样备份/恢复搬回来的 config 再怎么写着 true，只要事件流里没有这条，就没有豁免。
 */
export const IMPORT_MARK_PREFIX = 'import-mark:'

/**
 * 这一局的起点：seed 事件的时间（毫秒）。
 *
 * 「成长第几天」与「第一次说话是哪天」必须是**同一个来源**——issue #182 报的就是
 * 两处各算一套：天数按 seed，日期却按第一条 heard，于是写成「11 月 4 日，第 32 天」。
 * 没有 seed、或它的时间读不出来时返回 0，调用方自己退回别的口径。
 */
export function seedStartAt(events = []) {
  // issue #65：重开一局后导入的人设排在自动补的默认 seed 后面，要用它。
  const seed = events.find((e) => e.type === 'seed' && e.source === 'import') ?? events.find((e) => e.type === 'seed')
  const t0 = Date.parse(String(seed?.ts ?? ''))
  return Number.isFinite(t0) ? t0 : 0
}

/**
 * 起点校准：`meta start:<毫秒>`（2026-11-29，用户 m03875）。
 *
 * 为什么起点要能写进事件流：天数与日期只能有一个来源，而这个来源必须是**能改的**——
 * 恢复旧备份、时钟被校回、把别处的账本并进来之后，「按 seed 算的第 N 天」可能比账本里
 * 已经活过的天数小。让快照里的 `day` 去抬天数（旧做法）会让日期和天数各说一套；
 * 正确的做法是把起点往前挪，然后**只按起点算**。事件流只追加，所以校准就是再写一条
 * `meta start:<ms>`，最后一条生效。
 */
export const START_PREFIX = 'start:'

/** 这一局的起点（毫秒）：最后一条 `meta start:` 优先，没有才退回 seed。0 = 两头都没有。 */
export function startAtOf(events = []) {
  let t0 = 0
  for (const e of events) {
    if (e?.type !== 'meta') continue
    const text = String(e?.text ?? '')
    if (!text.startsWith(START_PREFIX)) continue
    const n = Number(text.slice(START_PREFIX.length))
    if (Number.isFinite(n) && n > 0) t0 = n
  }
  return t0 || seedStartAt(events)
}

/**
 * 成长第几天 = 距起点（`startAtOf`）每满 24 小时进一天 + 1（不因没互动而暂停）。
 *
 * 2026-11-29（用户 m03875，第③条）：快照里的 `day` 不再参与——它只说明「上一次算出来是
 * 第几天」，拿它取 max 会让日期（起点）与天数（快照）各说一套，还会让她提前进阶段。
 * 要保住天数就往事件流里写 `meta start:` 校准起点，不要靠快照。
 * 没有起点的老账本才退回快照（那时没有别的口径可用）。
 */
export function growthDay(events, now = Date.now()) {
  const t0 = startAtOf(events)
  if (!t0) {
    const snap = events.reduce((m, e) => Math.max(m, Number(e.day) || 0), 0)
    return Math.max(1, snap)
  }
  const live = Math.floor((now - t0) / DAY_MS) + 1
  return Math.max(1, live)
}

/** 事件记录里的时间：ts 优先，坏了才用 id 里的 ULID 时间。 */
function eventTime(e) {
  const ts = Date.parse(String(e?.ts ?? ''))
  if (Number.isFinite(ts) && ts > 0) return ts
  return idTime(e?.id) || 0
}

/** 最早一条事件的时间（毫秒）；一条都读不出来时返回 0。 */
export function firstEventAt(events = []) {
  let first = 0
  for (const e of events) {
    const t = eventTime(e)
    if (t > 0 && (!first || t < first)) first = t
  }
  return first
}

/** 最后一条 `meta start:` 的时间；没有时返回 0。 */
function metaStartAt(events = []) {
  let t = 0
  for (const e of events) {
    if (e?.type !== 'meta') continue
    const text = String(e?.text ?? '')
    if (!text.startsWith(START_PREFIX)) continue
    const n = Number(text.slice(START_PREFIX.length))
    if (Number.isFinite(n) && n > 0) t = n
  }
  return t
}

/**
 * 起点异常时，给校准一个方案（不写盘）。
 *
 * 三种情况要校准（2026-12-23，用户实例）：
 * 1. 非空账本没有 seed：补默认 seed 会把起点改成现在，几百条经历还在、
 *    天数却从 1 重算；她读到的「刚开始存在」与经历自相矛盾。
 * 2. seed 或 meta start 晚于最早一条事件：说明起点是半路补的（上一版自动补种、
 *    或恢复时留下的 start 偏晚），起点只能退到最早事件时间，或者按记录里更大的 day 往前推。
 * 3. 按现有起点算出的天数小于记录里出现过的最大 day：保住已经活过的天数。
 * 这里只算一条 `meta start:`，不动 seed、不删任何行；没有可用时间时返回 null。
 */
export function startRepairPlan(events = [], now = Date.now()) {
  if (!Array.isArray(events) || events.length === 0) return null
  const hasSeed = events.some((e) => e?.type === 'seed')
  const seedAt = seedStartAt(events)
  const explicit = metaStartAt(events)
  const current = explicit || seedAt
  const earliest = firstEventAt(events)
  const maxDay = Math.max(1, events.reduce((m, e) => Math.max(m, Number(e?.day) || 0), 0))
  const dayAt = (t) => Math.max(1, Math.floor((now - t) / DAY_MS) + 1)
  const pinToMax = () => ({ startAt: now - (maxDay - 1) * DAY_MS, day: maxDay, reason: 'max-day' })

  if (current > 0) {
    const live = dayAt(current)
    const lateSeed = hasSeed && !explicit && seedAt > 0 && earliest > 0 && seedAt - earliest > 1000
    const lateStart = earliest > 0 && current - earliest > 1000
    if (!lateSeed && !lateStart && live >= maxDay) return null
    const base = lateSeed || lateStart ? earliest : current
    if (dayAt(base) < maxDay) return pinToMax()
    if (lateSeed) return { startAt: earliest, day: dayAt(earliest), reason: 'late-seed' }
    if (lateStart) return { startAt: earliest, day: dayAt(earliest), reason: 'late-start' }
    return pinToMax()
  }

  // 没有可用的起点（无 seed、seed 时间读不出来、或 seed 被删）：只剩最早事件可用。
  if (!earliest) return maxDay > 1 ? pinToMax() : null
  const byEarliest = dayAt(earliest)
  if (maxDay > byEarliest) return pinToMax()
  return { startAt: earliest, day: byEarliest, reason: 'earliest' }
}

/**
 * 字符二元组（含计数）。similarity 与 mentions 的倒排索引共用。
 *
 * 2026-12-15（用户转来的性能报告）：长期会话里 `deriveSelf()` 的 91 秒 CPU
 * 样本有 48.7 秒在重建二元组 Map。这里按总字符数封顶、先进先出淘汰——不整表
 * clear()，否则大工作集下每次新建都等于白算（报告实测整表版 28s、FIFO 版 6s）。
 */
const BIGRAM_CACHE = new Map()
let BIGRAM_CACHE_CHARS = 0
const BIGRAM_CACHE_MAXCHARS = 3_000_000
const BIGRAM_CACHE_MAXLEN = 20_000

function bigrams(s) {
  const hit = BIGRAM_CACHE.get(s)
  if (hit !== undefined) return hit
  const m = new Map()
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2)
    m.set(g, (m.get(g) || 0) + 1)
  }
  if (s.length <= BIGRAM_CACHE_MAXLEN) {
    BIGRAM_CACHE.set(s, m)
    BIGRAM_CACHE_CHARS += s.length
    while (BIGRAM_CACHE_CHARS > BIGRAM_CACHE_MAXCHARS && BIGRAM_CACHE.size > 1) {
      const oldest = BIGRAM_CACHE.keys().next()
      if (oldest.done) break
      BIGRAM_CACHE_CHARS -= oldest.value.length
      BIGRAM_CACHE.delete(oldest.value)
    }
  }
  return m
}

/**
 * 二元组字符串只 intern 成整数 id 一次；每张 gram Map 的有序数组也缓存一次。
 * 2026-12-15（性能报告）：`dice` 原来是逐 gram 的 Map 哈希查表，改成整数双指针
 * 归并求交；口径不变（交集 sum(min(c,d))、总数 sum(c)+sum(d)）。
 */
const GRAM_ID = new Map()
let GRAM_ARRAYS = new WeakMap()
// 2026-12-18（审计 G33 O-12）：长期活动会话里 GRAM_ID 只增不减；到上限就整代重置
// （连同 arrays 缓存）。id 只在同一次 dice 的两边比较，整代重置不改相似度结果。
// 2026-12-30：只在一轮比对开始前重置，中途不动。六千条短判断就有五万多种二元组，
// 以前在 dice 里重置，一轮里反复清、反复重编，八千条时从头算一次要一分钟，现在十来秒。
const GRAM_ID_MAX = 50_000

function resetGramIds() {
  GRAM_ID.clear()
  GRAM_ARRAYS = new WeakMap()
}

function trimGramIds() {
  if (GRAM_ID.size > GRAM_ID_MAX) resetGramIds()
}

function gramArrays(m) {
  const cached = GRAM_ARRAYS.get(m)
  if (cached !== undefined) return cached
  const n = m.size
  const rawId = new Int32Array(n)
  const rawCount = new Int32Array(n)
  let i = 0
  let total = 0
  for (const [g, c] of m) {
    let id = GRAM_ID.get(g)
    if (id === undefined) {
      id = GRAM_ID.size + 1
      GRAM_ID.set(g, id)
    }
    rawId[i] = id
    rawCount[i] = c
    total += c
    i += 1
  }
  const order = Array.from({ length: n }, (_, k) => k)
  order.sort((x, y) => rawId[x] - rawId[y])
  const ids = new Int32Array(n)
  const counts = new Int32Array(n)
  for (let k = 0; k < n; k += 1) {
    ids[k] = rawId[order[k]]
    counts[k] = rawCount[order[k]]
  }
  const out = { ids, counts, total }
  GRAM_ARRAYS.set(m, out)
  return out
}

/** Dice 系数：2*交集 / (|A|+|B|)，按二元组计数。 */
function dice(ga, gb) {
  const A = gramArrays(ga)
  const B = gramArrays(gb)
  const total = A.total + B.total
  if (total === 0) return 0
  const ai = A.ids, ac = A.counts, bi = B.ids, bc = B.counts
  let i = 0
  let j = 0
  let inter = 0
  while (i < ai.length && j < bi.length) {
    const x = ai[i]
    const y = bi[j]
    if (x === y) {
      const c1 = ac[i]
      const c2 = bc[j]
      inter += c1 < c2 ? c1 : c2
      i += 1
      j += 1
    } else if (x < y) {
      i += 1
    } else {
      j += 1
    }
  }
  return (2 * inter) / total
}

/** 把一段话切成小句：长反思里往往只有一两个小句在说同一件事。 */
function clausesOf(text) {
  // 2026-11-26（issue #170 续，用户 m00785）：最小 4 字，原来只挡 2 字以下。
  // 2–3 字的小句只有一两个二元组，两边一样时 Dice 恒为 1.0，「我认」「是吧」
  // 这种口头语就会把两条毫不相干的判断连成「同一件事」——外部报告里最弱那条
  // solid 与三次提及逐字重复只有 3 个字，就是这么来的。4 字仍保得住 7–9 字的
  // 真重复（见 test/derive.test.mjs 的小句用例）。
  return String(text ?? '')
    .split(/[。！？!?；;，,\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4)
}

/**
 * 派生的底稿：上次算到哪、中间那几样最费事的结果（2026-12-30，长跑里量到的）。
 *
 * 每记一笔，整本账都要从第一条重算一遍：两万条时一笔就把整个进程占住将近一秒，
 * 而真正变的只有末尾那一条。费时间的只有三件，都是「每条和每条比」：谁和谁对不上、
 * 一件事被提起过几次、评论有没有被她认下。这三件只看两边的原文，前面比过的不会因为
 * 后面多了一条就变，所以留着，新的一条只跟前面的比一遍。其余的照旧从头算。
 *
 * **只认「前面原封不动、后面多了几条」**，而且认的是事件对象本身，不是条数或 id：
 *   - `store` 只在盘上正好是上次那份、又由我们自己追加了一行时才沿用旧对象；
 *     手改、截短、还原备份、换文件、别的进程写过，都会整份重读，全是新对象；
 *   - 被划掉的、按时间排到中间去的，会让那一段对不上，也从头来；
 *   - 调用方自己造的数组（不是 store 的快照）可能原地改过，一律不留底稿。
 * 从头算和接着算走的是同一段代码：从头算就是拿一份空底稿。
 * 两边逐字节相等由 test/derive-incremental.test.mjs 拿随机账本钉着。
 *
 * 键是第一条事件：那一代快照没人用了，底稿跟着一起回收。
 * @type {WeakMap<object, Record<string, any>>}
 */
const DERIVE_WORK = new WeakMap()

/**
 * 把底稿拿走；算完要用 `keepWork` 放回来。中途抛了就不放回，改了一半的底稿不会留给下一次。
 * @param {any[]} events
 * @returns {Record<string, any>}
 */
function takeWork(events) {
  const first = isEventSnapshot(events) ? events[0] : null
  const work = first ? DERIVE_WORK.get(first) : undefined
  if (work) DERIVE_WORK.delete(first)
  return work ?? {}
}

/** @param {any[]} events @param {Record<string, any>} work */
function keepWork(events, work) {
  if (isEventSnapshot(events) && events.length > 0) DERIVE_WORK.set(events[0], work)
}

/** 底稿里的一格；没有就开一格空的。 */
const part = (work, name) => (work[name] ??= {})

/** 底稿里记过的那一段，是不是原样还在最前面。 */
export function extendsPrefix(prev, next) {
  if (!prev || prev.length > next.length) return false
  for (let i = 0; i < prev.length; i++) if (prev[i] !== next[i]) return false
  return true
}

/** 一句话拿来比的几块：整句在前，再是各个小句（换个说法时，靠小句找到「说的是同一件事」）。 */
function comparable(text) {
  const norm = stripNegation(text)
  const whole = bigrams(norm)
  const clauses = clausesOf(text).map((c) => bigrams(stripNegation(c)))
  return { norm, blocks: [...new Set([whole, ...clauses])].filter((g) => g.size > 0), empty: whole.size === 0 }
}

/**
 * 每条判断被重复提起过几次（底稿见 DERIVE_WORK）。
 *
 * 2026-12-15（性能报告 mentions 项，用户 m05233）：倒排索引挂在片段上，共享二元组的
 * min(count) 直接累加成 Dice 的交集分子——只计算真共享过的片段对，结果与「整句/小句
 * 两两按长短比与 Dice 判定、命中即算一次」的口径一致。
 *
 * 命中只看两边的原文，按判断的原文留着；她又说了几句，就只拿新的那几句来比。
 * @param {Record<string, any>} work `work.answers` 给了就把每条判断的答案也记下（抽样要用）
 * @param {any[]} from 她说过、算数的那些 utterance
 * @param {Set<any> | null} [gone] 抽样时抽掉的那几条：底稿照旧是全本的，答案里不算它们
 */
function mentionLookup(work, from, gone = null) {
  if (!gone && !extendsPrefix(work.from, from)) {
    work.said = []
    work.idSlots = new Map()
    work.blocks = []
    work.postings = new Map()
    work.topics = new Map()
    work.found = new Map()
  }
  if (!gone) work.from = from
  const { said, idSlots, blocks, postings, topics, found, answers } = work
  const postingOf = (g) => {
    let post = postings.get(g)
    if (!post) postings.set(g, (post = { ids: [], counts: [] }))
    return post
  }
  for (let i = said.length; i < from.length; i++) {
    const e = from[i]
    const t = Date.parse(String(e.ts ?? ''))
    const { norm, blocks: own } = comparable(String(e.text ?? ''))
    const topic = String(e.topic ?? '').trim()
    // ts 是给「固化掉档」用的：要知道这条判断最后一次被提起是什么时候。
    // 时间解析失败记 0，下游按「没有时间证据」处理，不会把它当成很久以前。
    if (!idSlots.has(e.id)) idSlots.set(e.id, idSlots.size)
    said.push({ id: e.id, slot: idSlots.get(e.id), norm, topic, ts: Number.isFinite(t) ? t : 0 })
    for (const c of own) {
      let total = 0
      for (const [g, n] of c) {
        total += n
        const post = postingOf(g)
        post.ids.push(blocks.length)
        post.counts.push(n)
      }
      blocks.push({ owner: i, size: c.size, total })
    }
    // topicKey 归组（2026-11-22，用户 m00360 第 6 条）：她给同一件事打的短标签，
    // 跨天再提一次就算一次，不要求措辞相近。
    if (topic) {
      const group = topics.get(topic)
      if (group) group.push(i)
      else topics.set(topic, [i])
    }
  }

  const seen = new Int32Array(blocks.length)
  const shared = new Int32Array(blocks.length)
  const firstGram = new Int32Array(blocks.length)
  let token = 0

  /** 把 `mine` 还没比过的那几句比一遍，命中的按「先在哪一块、哪个二元组上碰到」排好。 */
  function catchUp(mine) {
    const fresh = []
    if (mine.empty) {
      // 不足两个字符的句子没有二元组，只能靠完全相等命中（similarity 的 A===B 分支）。
      for (let i = mine.saidUpTo; i < said.length; i++) {
        if (said[i].norm === mine.norm) fresh.push({ owner: i, at: 0, gram: 0 })
      }
    } else if (mine.upTo < blocks.length) {
      // 整句对整句、整句对小句、小句对小句，任一对上就算「又提到这件事」。
      const best = new Map()
      mine.blocks.forEach((a, at) => {
        token += 1
        const touched = []
        for (let k = 0; k < a.posts.length; k++) {
          const { ids, counts } = a.posts[k]
          for (let x = ids.length - 1; x >= 0 && ids[x] >= mine.upTo; x--) {
            const id = ids[x]
            const n = Math.min(a.counts[k], counts[x])
            if (seen[id] !== token) {
              seen[id] = token
              shared[id] = n
              firstGram[id] = k
              touched.push(id)
            } else {
              shared[id] += n
            }
          }
        }
        compareTally.mentions += touched.length
        for (const id of touched) {
          const block = blocks[id]
          const lo = Math.min(a.posts.length, block.size)
          const hi = Math.max(a.posts.length, block.size)
          if (hi > lo * MENTION_MAX_RATIO || (2 * shared[id]) / (a.total + block.total) < 0.6) continue
          // touched 本来就按二元组的先后排着，同一句里头一块对上的就是最早碰到的
          if (!best.has(block.owner)) best.set(block.owner, { owner: block.owner, at, gram: firstGram[id] })
        }
      })
      fresh.push(...best.values())
    }
    mine.upTo = blocks.length
    mine.saidUpTo = said.length
    if (!fresh.length) return
    // 命中的先后会原样进 mentionHitIds：先比哪一块、那一块里先碰到哪个二元组，再按说的先后。
    mine.hits = [...mine.hits, ...fresh].sort((x, y) => x.at - y.at || x.gram - y.gram || x.owner - y.owner)
  }

  function compared(text) {
    let mine = found.get(text)
    if (!mine) {
      // 查询侧也拆小句：她的判断本身可能是一段长反思，要拿其中的小句去对别人。
      const { norm, blocks: own, empty } = comparable(text)
      mine = {
        norm,
        empty,
        blocks: empty ? [] : own.map((g) => {
          const counts = [...g.values()]
          return { posts: [...g.keys()].map(postingOf), counts, total: counts.reduce((x, y) => x + y, 0) }
        }),
        upTo: 0,
        saidUpTo: 0,
        hits: [],
      }
      found.set(text, mine)
    }
    catchUp(mine)
    return mine.hits
  }

  // 显示时区会改，哪天算哪天不进底稿；一次派生里同一句只算一遍。
  const days = []
  const dayOf = (i) => (days[i] ??= localDayKey(said[i].ts))

  const away = new Uint8Array(said.length)
  const awayIds = []
  if (gone) work.from.forEach((e, i) => {
    if (gone.has(e)) { away[i] = 1; awayIds.push(e.id) }
  })
  // 同一话题下每句都能命中几百个编号。用同一张表逐句盖戳去重，免得每句都新建一个大 Set。
  const marked = new Uint32Array(idSlots.size)
  let stamp = 0

  /**
   * @param {{ id: any, text: any, topic?: any }} b
   * @param {number} ownAt 她自己说出这条的时刻
   * @param {any} [key] 这条判断是从哪条事件来的
   */
  return (b, ownAt, key) => {
    // 抽掉的那几句本来就没算在里头，答案就还是那个答案
    const had = answers?.get(key)
    if (had && !awayIds.some((id) => had.mentionHitIds.includes(id))) return had
    stamp++
    const mentionHitIds = [String(b.id)]
    let lastAt = ownAt
    for (const { owner } of compared(String(b.text ?? ''))) {
      const o = said[owner]
      if (o.id === b.id || away[owner]) continue
      if (marked[o.slot] !== stamp) {
        marked[o.slot] = stamp
        mentionHitIds.push(o.id)
      }
      if (o.ts > lastAt) lastAt = o.ts
    }
    // topicKey：她给同一件事打过同一个短标签，跨天再提一次就算一次——
    // 哪怕这次换了完全不同的说法。mentions 记的是「这件事出现过几次」，
    // 不是「她同意过几次」；对错由 revise/refuted 那条线管。
    const topic = String(b.topic ?? '').trim()
    const myDay = topic ? localDayKey(ownAt) : ''
    if (myDay) {
      for (const i of topics.get(topic) ?? []) {
        const o = said[i]
        if (o.id === b.id || away[i] || marked[o.slot] === stamp || !o.ts || dayOf(i) === myDay) continue
        marked[o.slot] = stamp
        mentionHitIds.push(o.id)
        if (o.ts > lastAt) lastAt = o.ts
      }
    }
    const answer = { mentionHitIds, lastAt }
    if (!gone) answers?.set(key, answer)
    return answer
  }
}

/**
 * 评论清洗后的原文，和她认下它的那句话（底稿见 DERIVE_WORK；认不认的口径在 voices.js）。
 * @param {Record<string, any>} work
 * @param {any[]} evs
 * @param {Set<any> | null} [gone] 抽样时抽掉的那几条；底稿照旧是全本的
 */
function echoLookup(work, evs, gone = null) {
  if (!gone && !extendsPrefix(work.evs, evs)) {
    work.index = echoIndex()
    work.asked = new Map()
  }
  const { index, asked } = work
  if (!gone) {
    for (let i = index.count(); i < evs.length; i++) index.add(evs[i])
    work.evs = evs
  }
  return (e) => {
    let v = asked.get(e)
    if (!v) asked.set(e, (v = { text: sanitizeForeign(String(e.text)).text, at: -1, upTo: 0 }))
    if (v.at < 0) {
      compareTally.echoes += index.said.length - v.upTo
      v.at = index.find({ id: e.id, at: e.ts, text: v.text }, v.upTo)
      v.upTo = index.said.length
    }
    let at = v.at
    // 认下它的那句被抽掉了：看后面还有没有别的一句
    while (gone && at >= 0 && gone.has(index.said[at].event)) at = index.find({ id: e.id, at: e.ts, text: v.text }, at + 1)
    return { text: v.text, echo: at < 0 ? null : index.said[at].event }
  }
}

/** 本地自然日键（跨天判断用）；0 或解析不出来时返回空串。 */
/** 字符二元组 Dice 相似度（跨情境一致与"新话"判定用） */
export function similarity(a, b) {
  const A = String(a ?? ''), B = String(b ?? '')
  if (A === B) return 1
  if (!A || !B) return 0
  trimGramIds()
  return dice(bigrams(A), bigrams(B))
}

// issue #98（2026-11-09，0.9.6 真机）：状态栏显示「的称呼」。
// 她解释「怎么称呼你」这件事时，句子里本来就有「称呼你」三个字，
// {1,8} 就把后半句当成了称呼；而状态栏取**最近一次**，于是越解释越离谱。
// 判据只加一条：截出来的得像一个名字。名字不会以「的/是/在/把…」开头，
// 「的」也只有收尾才可能是名字的一部分（「开灯的」）。
// issue #100（2026-11-09，0.9.6 真机）：「叫他走开」「叫他闭嘴」是祈使句，不是起名。
// 这类动词补语天然就是 1~4 个非标点字符，功能词判据（去/来/起）挡不全，
// 整词否决最省事：它们永远不可能是称呼。
const NAME_VERB = new Set([
  '出去', '出来', '进来', '起来', '下去', '上来', '过去', '回来', '过来', '上去', '下来',
  '离开', '走开', '滚开', '闭嘴', '坐下', '躺下', '停下', '住手', '别闹',
  // issue #102（2026-11-10，外部用户真机）：「我叫他起床」「我叫他吃饭」也会被截，
  // 「起床」「吃饭」落在功能词判据之外，只能整词否决。
  '起床', '吃饭', '睡觉', '回家', '上班', '下班', '出门', '开门', '关门', '喝水', '洗澡',
])
// issue #102：「哥哥只能叫他一个人」截出「一个人」，「在网上叫你一声」截出「一声」。
// 数量词后面跟的是量词，不是名字——数词 + 量词开头的整词一律否决。
const NAME_COUNT = /^[一两二三四五六七八九十几每这那哪][个声下位句眼种次件点下回趟遍顿只条把]/

const NAME_FUNCTION_HEAD = /^[的了吗呢吧啊呀嘛哦诶欸是在从把被给和就都也还又很太这那我你他她它去来对跟与及或但而]/
const NAME_FUNCTION_CHAR = /[了是在从把被给就都也还又很太这那我你他她它去来对跟与及或但而：:]/

// 2026-12-02（外部报告：1.1.6 的一局把「因为」记成了他的称呼）：
// 逐字判据挡不住「因为」「所以」「但是」这类常用虚词——两个字都不在上面的表里。
// 句子空间是开的、逐字表是闭的，所以这里改成整词否决：连词、副词、常见口头语
// 永远不可能是称呼。真名恰好等于这些词的概率，比把她喊成「因为」低得多。
const NAME_FUNCTION_WORD = new Set([
  '因为', '所以', '但是', '然后', '如果', '而且', '不过', '就是', '还是', '只是', '可是',
  '于是', '然而', '并且', '或者', '虽然', '既然', '除非', '即使', '只要', '只有', '无论',
  '不管', '以及', '同时', '其实', '当然', '已经', '可以', '应该', '觉得', '知道', '意思',
  '问题', '事情', '东西', '地方', '时候', '现在', '这样', '那样', '一样', '一下', '一声',
  '真的', '好像', '可能', '需要', '没有', '不是', '不会', '不能', '这么', '那么', '什么',
  '怎么', '为什么', '多少', '怎样', '这种', '那种', '的话', '而已', '之类', '等等',
])
// 「因为阿辰」这种把虚词和名字粘在一起的截断也不算——壳没吃干净时会出现。
const NAME_FUNCTION_PREFIX = /^(?:因为|所以|但是|然后|如果|而且|不过|就是|还是|只是|可是|于是|以及|虽然|既然|只有|只要|无论|不管|即使|除非|并且|或者|同时|其实|当然|已经|可以|应该)/
// 「她管你叫伯母」「喊你一声哥」：这些是关系称谓，多半出现在她解释/举例的句子里，
// 不是给他起名。只否决这两个最常见的关系词，不扩大——「哥」「姐」单独仍能当称呼。
const NAME_KINSHIP = /^(?:伯母|阿姨|叔叔|舅舅|爷爷|奶奶|姥姥|姥爷)/

// 2026-12-05（外部报告：真机上 model.name 被记成「主人」）：
// 「主人」这类是**身份词**，不是称呼——它出现在文档里（「你管{T}叫主人」）和
// 她的复述里都说得通，一旦被当成名字就会每轮重生成、越看越像真的。
// 只收这一类不分你我的身份词；昵称（宝宝、笨笨）不在此列，仍可当称呼。
const NAME_ROLE_WORD = new Set(['主人', '主人翁', '房东', '老板', '领导', '先生', '女士', '大人', '师傅'])

// 2026-12-03（外部报告：真机上 model.name 被截成单字「用」）：
// 单字候选几乎都是动词/功能词被截了一段——「叫他用心」「叫他好好用功」里截出「用」，
// 单字名字本身又极少。这一张表只否决「单字且是常见动词/虚词」的情形，
// 「叫我陈」这种明确起名仍能通过（它走的是 pickOwnerRename，不经过低置信落定）。
const NAME_VERB_CHAR = new Set([
  '用', '说', '看', '听', '闻', '问', '答', '讲', '写', '读', '念', '想', '要', '给', '做',
  '吃', '喝', '睡', '玩', '买', '卖', '开', '关', '拿', '放', '走', '来', '去', '回', '到',
  '站', '坐', '躺', '跑', '跳', '唱', '画', '推', '拉', '抬', '搬', '送', '带', '帮', '找',
  '弄', '搞', '整', '试', '算', '改', '换', '叫', '喊', '称', '是', '在', '有', '没', '不',
  '会', '能', '可', '就', '都', '也', '还', '把', '被', '让', '对', '从', '向', '往', '为',
])

function looksLikeName(name) {
  if (!name) return false
  // 代词不算称呼；她自己的名字（「他给我起了名字：大肥鱼」）由 NAME_GIVE_RE 限定排除
  if (NAME_STOP.has(name) || NAME_BAD_HEAD.test(name)) return false
  if (NAME_VERB.has(name)) return false
  // 2026-12-02：虚词、粘了虚词的前缀、关系称谓都不是称呼
  if (NAME_FUNCTION_WORD.has(name)) return false
  if (NAME_FUNCTION_PREFIX.test(name)) return false
  if (NAME_KINSHIP.test(name)) return false
  // 「一个人」「一声」是数量词，不是称呼（issue #102）
  if (NAME_COUNT.test(name)) return false
  if (NAME_FUNCTION_HEAD.test(name)) return false
  // 单字动词/虚词不是称呼（2026-12-03：「叫他用心」里的「用」）
  if ([...name].length === 1 && NAME_VERB_CHAR.has(name)) return false
  // 「的」夹在中间就是一句话的中段，不是名字
  if (/的./.test(name)) return false
  return !NAME_FUNCTION_CHAR.test(name)
}

/**
 * 能拿出来当称呼用吗（显示层兜底，2026-12-03 外部报告）。
 *
 * `model.name` 可能是低置信猜出来的，也可能是更早版本写进盘上的残段（真机上出现过
 * 单字「用」）。星图、身份文档、查人这些地方直接印它，等于把她对他的称呼写歪；
 * 拿不出手时宁可退回「你」。判据复用抽取时那张表，两处不会分叉。
 * @param {unknown} name
 * @param {string} [fallback]
 */
export function nameForDisplay(name, fallback = '') {
  const s = String(name ?? '').trim()
  if (!s) return fallback
  return looksLikeName(s) ? s : fallback
}

// issue #102（2026-11-10，用户拍板）：称呼误抽补不完，换判据。
//
// 以前是「枚举坏句子」：见到「叫他一个人」「叫他起床」就往名单里加。
// 句子空间是开的、名单是闭的，永远追不上下一种合法说法（外部报告原话：
// 「一条规则堵一类句子，堵不完」）。
//
// 现在反过来，只问「这句是不是在起名」：
//   高置信——带引号的称呼、「名字是/叫的是/称呼是」、「以后/从今/改叫」这类
//            明确在定名字的壳。只有高置信**能覆盖**已有的名字。
//   低置信——裸的「叫他X」（「我叫他老张」），只在还没有名字时采用一次。
//            它仍然可能把「叫他起来」认成名字，但代价从「盖掉一个好名字、
//            再也回不来」变成「最多第一次记错一个」。
//   改口通道——「岸丶。我叫的是这个名字。」永远能覆盖，是最后一道保险。
const NAME_FRAME_MARK = /(?:以后|从今|往后|改叫|改称|改口|名字是|称呼是|就叫)/
const NAME_SENTENCE_END = /[。！？；\n]/

// 定名壳只在「命中的那一句」里算数（2026-11-13，issue #102 后续）。
//
// 原来是拿整段文字去 test：一段话里随便哪个「以后」都会把「我叫他开门人」
// 升成定名句——外部排查里那句「……免得以后翻记录时被这句带偏」就是这样，
// 让一个普通陈述拿到高置信，把正确称呼焊死在门上。
// 引号那条不用管：它只看名字前面那几个字，本来就是本地的。
function sentenceAround(s, index) {
  const at = Math.max(0, Math.min(index, s.length - 1))
  let from = 0
  for (let i = at; i >= 0; i -= 1) {
    if (NAME_SENTENCE_END.test(s[i])) { from = i + 1; break }
  }
  let to = s.length
  for (let i = from; i < s.length; i += 1) {
    if (NAME_SENTENCE_END.test(s[i])) { to = i; break }
  }
  return s.slice(from, to)
}

// 2026-11-21（第五份改名报告，A / B 两道闸）。
//
// 前五次修都是在加壳词、放宽入口；误判面跟着变宽，于是同一类事故又来一次。
// 这里加两道跟壳词无关的闸：
//   锚（A）——命中那一句里要有「指人词 / 称呼 / 名字」，否则**不算高置信**。
//            「这条规矩以后就改成周报」「把变量改叫 total」「这个函数改叫 init」
//            都没有锚，从此只能低置信、盖不掉已有的名字。
//   引号与否定（B）——命中处落在没闭合的引号里（她在复述规则原文，
//            「那句『以后就改成阿辰』是什么意思」），或者紧挨着
//            「不 / 别 / 没 / 不能」（「以后不叫你老大」），直接丢掉。
// 指人词跟着主人的代称走（2026-11-23），在 nameRules() 里按代称备好。
// 2026-12-28（issue #296）：「我拒绝叫他「主人」」里的「拒绝」也是否定意愿，
// 不是起名；原来的否定词只有不/别/没/未/无法/不能，补上拒绝、讨厌等整词。
const NAME_NEG_BEFORE = /(?:不|别|没|未|无法|不能|拒绝|反对|讨厌|厌恶|抗拒|禁止|避免)[^，。！？；\n]{0,4}$/
// 转述别人的要求（「他让我叫你阿辰」）不是他本人在定称呼。2026-11-21 第二轮审计。
// 2026-12-28（issue #296）：「你要我叫你「主人」」里的「叫你」落在命中里，
// 原来的「要我叫」接不上；补上「要我」「要求我/你」这类转述壳（只降置信/跳过身份词，不整条丢）。
const NAME_RELAY_BEFORE = /(?:让我|叫我|要我叫|让我喊|让我管|要我|要求我|要求你)[^，。！？；\n]{0,4}$/

function quotedAt(s, index) {
  let open = 0
  for (let i = 0; i < index; i += 1) {
    const c = s[i]
    if (c === '「' || c === '“') open += 1
    else if (c === '」' || c === '”') open = Math.max(0, open - 1)
  }
  return open > 0
}

/**
 * 认出这句话里的称呼，并说明有多大把握。
 * @param {unknown} text
 * @param {unknown} [pronoun] 主人的代称（config.owner.pronoun：他 / 她 / TA），不给就是默认的「他」
 * @param {unknown} [known] 她用过的旧称呼（deriveSelf 一路记下来的），供「改回 / 还是叫」对照
 * @returns {{name: string, confident: boolean} | null}
 */
export function pickNameHit(text, pronoun, known) {
  const s = String(text ?? '')
  const R = NAME_RULES[ownerPronoun(pronoun)]
  const old = new Set(
    (Array.isArray(known) ? known : [])
      .map((n) => String(n ?? '').trim())
      .filter(Boolean),
  )
  // 「她 / TA」的两条排在最后：老的四条认出来了就用老的，结果和原来一样
  for (const re of R.list) {
    const m = re.exec(s)
    if (!m) continue
    // 冒号是分隔符，不是名字的一部分；壳没吃干净时在这里剥掉（外部报告里的「：阿辰」）。
    const name = String(m[1] ?? '')
      .trim()
      .replace(/^[：:]+/, '')
      .replace(/[：:]+$/, '')
      .trim()
      // 2026-11-21（第二轮审计）：壳只认了行首的「/“/"，名字尾巴上残留的『』
      // 会被当成名字的一部分（「以后叫你『阿辰』」→「『阿辰』」）。成对的引号
      // 两头都剥掉——引号是标记，不是称呼。
      .replace(/^[「『【（(]+/, '')
      .replace(/[」』】）)]+$/, '')
      .trim()
      .replace(NAME_TAIL, '')
    if (!looksLikeName(name)) continue
    // 定名壳里的「叫」后面可能直接跟代词（「以后叫 TA 阿岸」），这不是名字；
    // 让后面的「她 / TA」两条去接，别在这里截出一个 TA。
    if (re === R.declare && NAME_TA_RE.test(name)) continue
    if ((re === R.sayHer || re === R.giveHer) && NAME_TA_RE.test(name)) continue
    // B 闸：引号里的原文、紧挨否定的句子，都不是在给他定名字
    if (quotedAt(s, m.index)) continue
    if (NAME_NEG_BEFORE.test(s.slice(0, m.index).slice(-10))) continue
    // 2026-11-21（第二轮审计）：「以后他让我叫你阿辰」是转述别人的要求，
    // 不是他本人定的称呼。紧挨着「让我 / 叫我 / 要我叫」的匹配降为低置信：
    // 不覆盖已有的名字，但也不整条丢掉——issue #81 那条「说你让我叫你老大」
    // 仍要认得出「老大」，只是别让它站成高置信。
    const relayed = NAME_RELAY_BEFORE.test(s.slice(0, m.index).slice(-10))
    // 2026-12-05（外部报告：真机上身份文档写着「你管他叫主人」）：
    // 转述里的身份词（「他让我叫他主人」）不是她给他起的称呼——它说的是角色，
    // 而且下一轮会被重生成成文档正文，越看越像真的。她自己明确叫的
    // （「以后叫你主人」「以后还是叫主人」）不挡，那条是她的选择。
    if (relayed && NAME_ROLE_WORD.has(name)) continue
    // 回切（「以后还是叫主人」「改回老张」）：只有名字是她用过的旧称呼才作数。
    // 「以后还是叫外卖吧」截出来的「外卖」不在 old 里，整条跳过，留给后面的壳。
    if (re === R.revert) {
      if (!old.has(name)) continue
      return { name, confident: !relayed }
    }
    const sent = sentenceAround(s, m.index)
    const anchored = R.anchor.test(sent) || /[「“"']/.test(m[0])
    if (re === NAME_SAY_RE || re === R.sayHer) {
      // 「叫他X」本身两种可能：起名，或「叫他起来」这类祈使句。
      // 只有名字前面出现过引号，或整句带着定名字的壳，才算高置信；
      // 2026-11-21 起再加 A 闸：那一句里还得有指人词（「以后不叫你老大」已被 B 闸挡掉）。
      const head = m[0].slice(0, Math.max(0, m[0].length - String(m[1] ?? '').length))
      const confident = !relayed && anchored && (/[「“"']/.test(head) || NAME_FRAME_MARK.test(sent))
      return { name, confident }
    }
    if (re === R.declare) {
      // 「这就叫：沉没成本」「这也叫：缘分」是下定义，不是给他起名。
      // 匹配点紧跟着「这 / 此 / 也（就）」，直接丢掉；「那就叫：阿辰」不受影响。
      if (/[这此也]就?$/.test(s.slice(0, m.index))) continue
      // 「她以后就叫「小月」」：主语是「她 / TA」、又不是主人的代称，说的是别人（见 nameRules）。
      if (R.otherBefore.test(s.slice(0, m.index))) continue
      // 「那就叫：阿辰」带冒号，本身就是明确的声明；
      // 其余定名壳要过 A 闸，物/概念主语的「规矩以后就改成周报」不再算高置信。
      const colonSay = /(?:就)?叫\s*[：:]/.test(m[0])
      // D 补漏只认「时间壳 + 叫」，而「以后叫table吧」「往后叫阿辰」这种没有指人词
      // 的单说一句，分不清是起名还是在讲别的东西叫什么，宁可当没听见。
      const bareSay = /叫/.test(m[0]) && !/(?:改成|改叫|改称|定为|名字|称呼)/.test(m[0]) && !colonSay
      if (bareSay && !anchored) continue
      // 2026-11-21（PR #161，@BBleae）：只靠时间壳撑起来的「以后改成 / 改叫」和
      // 「叫他 X」一样两种可能——定名字，或者在说以后改做别的事。「他说以后就改成
      // 周三见」句子里有「他」，A 闸会把这种安排句放成高置信，所以这里单看壳本身：
      // 壳里没有主语、名字前没有引号和冒号，就只算低置信。
      const head = m[0].slice(0, Math.max(0, m[0].length - String(m[1] ?? '').length))
      const shellOnly = NAME_DECLARE_SHELL_ONLY.test(head.trim())
      return { name, confident: !relayed && !shellOnly && (colonSay || anchored) }
    }
    // 名字元语句与改口句本身就是明确在说名字
    return { name, confident: !relayed }
  }
  return null
}

/**
 * @param {unknown} text
 * @param {unknown} [pronoun] 同 pickNameHit
 */
export function pickName(text, pronoun) {
  const hit = pickNameHit(text, pronoun)
  return hit ? hit.name : null
}

// 他本人在会话里说「叫我 X」（2026-11-30，用户 m01825 拍板的 B）。
//
// 只认第一人称：他说「以后叫我俊儇」「叫我阿辰就行」「我叫俊儇」。
// 不认转述（「他让我叫你阿辰」——那是别人的要求，不是他定的），
// 不认否定（「以后别叫我老大」），引号里的原文（他在复述别人的话）也不算。
//
// 2026-12-30（换判据）：原来是见到「叫我 X」就认，再一条条挑出坏句子。自己写的 198 句
// 没有要改称呼的话，有四成多被记成了改口：「因为你叫我早点睡」记成「早点睡」，「同事都叫我老周」
// 记成「老周」，「停止叫我木木」反倒把名字定成「木木」。坏句子列不完，所以反过来
// （和上面 issue #102 同一个道理）：「叫我」所在的那个小句，前面只能是请人改口的话，
// 后面只能是名字加收尾的语气，有一个字对不上就不认。
// 认错了她会一直叫错；没认出来，她自己看得见这句话，他再说一遍「以后叫我 X」也行。
//
// 「我是 X」不算称呼（2026-12-07，用户 m03082 转来的外部报告）：他随口一句
// 「我是咖啡因敏感体质」被写成 `owner-name:咖啡因敏感体质`，身份文档跟着变形，她自己再说
// 什么都盖不掉。自我描述与起名是两件事：起名有明确框架（叫 / 喊 / 称呼 / 名字是），「我是」没有。
const OWNER_CALL_RE = /(?:叫我|喊我|唤我|[称稱]呼我|[管把]我叫做?|(?:[对對]我的|我的)[称稱]呼(?:就|要)?[改换变定](?=[成为]))\s{0,3}[作为成]?\s{0,3}[：:]?\s{0,3}(?:一声)?/g
// 「我叫 X」「我的名字是 X」：从句首开始才认，前面最多有一声招呼——「我说我叫阿辰」是复述。
const OWNER_SELF_RE = /(?:我(?:的?(?:名字|昵称))?就?叫|我的?(?:名字|昵称)就?是)\s{0,3}[：:]?\s{0,3}/g
// 英文只认整句：名字要大写开头，「call me back」「They call me Leo」不算；「Call me ASAP」「Call me Monday」说的是打电话
const OWNER_CALL_EN_RE = /(?<=(?:^|[,.!?;，。！？；\n])\s{0,3})(?:(?:[Pp]lease|[Jj]ust|[Ss]o|[Hh]ey|[Oo]k(?:ay)?|[Ff]rom now on),? ){0,4}[Cc]all me (?!(?:Maybe|Back|Later|Crazy|A[Ss][Aa][Pp]|Now|When(?:ever)?|If|Once|After|Before|Any(?:time)?|To(?:day|night|morrow)|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|Old|An?|The|What(?:ever)?)\b)((?:(?:Mrs?|Ms|Dr)\. )?[A-Z][\w'-]{0,23}(?: [A-Z][\w'-]{0,23})?)(?=(?: (?:from now on|please|instead|okay|ok))?\s*(?:$|[,.!;，。！；\n]))/g

// 小句前半截里能有的词。先后不管，但不许有表外的字：有「老板」「昨天」「因为」「停止」就不是在请人改口。
const OWNER_ASK_FILL = '[嗯啊哦噢喔哈嘿欸诶喂哎唉嗨行]|大?肥鱼|好(?:的|啦|吧|了)?|那么?|对了|说真的|算了|反正|不如|要不然?|所以|然后|另外|还有|顺便|但是?|不过|总之|商量个事'
const OWNER_ASK_TIME = '以[后後](?:见面|见到我|平时|私下|聊天)?|[从從]?(?:今天?|明天)(?:起|开始|往[后後]|以[后後])|[从從][现現]在(?:起|开始)|从此(?:以后)?|今天起|今[后後]|往[后後]|此后|下[次回](?:见面)?'
const OWNER_ASK_PLEA = '请你?|拜托你?了?|麻烦你?|求求?你了?|可以的话|直接|干脆|最好|一律|统一|改口?|要叫就|就(?!你)|我(?:更|很|还是)?(?:想要?|希望|要)(?:让|要)?你|能不能|可不可以|能否|可否'
// 「记得 / 要 / 得 / 应该」只放在这张大表里，单独出现不算请求：「记得叫我面试」是叫他去面试，
// 「以后记得叫我阿辰」才是改口。
const OWNER_ASK_RE = new RegExp(`^(?:${OWNER_ASK_TIME}|${OWNER_ASK_PLEA}|${OWNER_ASK_FILL}|你|您|现在|也|全?都|还是|记[得住]|别忘[了记]?|只能?|必须|应该|得|要|可以|能|把)*$`)
const OWNER_ASK_BARE_RE = new RegExp(`^(?:${OWNER_ASK_FILL})*$`)
const OWNER_ASK_TIME_RE = new RegExp(OWNER_ASK_TIME)
// 有其中一样，才是明白地在请人改口。只有「你 / 现在 / 都」不够：「你叫我木木，我就知道你心情不错」。
const OWNER_ASK_FIRM_RE = new RegExp(`${OWNER_ASK_TIME}|${OWNER_ASK_PLEA}|^还是$`)
// 繁体的请求词照简体的认：一个字换一个字，只拿来对请求词和收尾，名字还是他打的那几个字。
const OWNER_TRAD = Object.fromEntries([...'請请還还現现麻麻煩烦對对說说總总乾干順顺個个嗎吗讓让見见麼么開开從从後后'].flatMap((c, i, all) => (i % 2 ? [] : [[c, all[i + 1]]])))
const ownerPlain = (/** @type {string} */ s) => s.replace(/[請還現煩對說總乾順個嗎讓見麼開從後]/g, (c) => OWNER_TRAD[c])
// 2026-12-28（issue #296）：主人转发一段带「也可以叫我 X」的自我介绍时，句子里的「我」
// 未必是他本人；「也可以 / 你可以 / 还可以叫我 X」是软介绍，不是明确的改口。没有时间壳
// （以后 / 从今 / 往后）时不认。2026-12-30：问出来的是在请她改（「能叫我 X 吗」），认。
const OWNER_ASK_SOFT_RE = /(?<!可不)可以(?!的话)|能(?!不能|否)(?<!不能)/

// 名字后面能有的收尾。「叫我天才也没用」「叫我 X 你会笑吗」收不干净，整句就不认。
const OWNER_TAIL_ASK = '(?:好|行|可以|成|ok)[吗嗎嘛么]|ok|好不好?|行不行?|可以不|可不可以|怎么样|如何'
const OWNER_TAIL_ASK_RE = new RegExp(OWNER_TAIL_ASK)
const OWNER_TAIL = `(?:就(?:行|好|可以|成|对|ok)了?|即可|便[好可是]|好[了啦]|得了|行了|可以了|(?:比较|更)(?:顺口|顺耳|好听|亲切|自然|习惯|合适)|${OWNER_TAIL_ASK})?[了啦吧呗哦喔噢啊呀哈嘿嘻嘛咯喽哟]*(?:${OWNER_TAIL_ASK})?[呀啊呢嘛]?(?:谢谢你?)?`
const OWNER_NAME_RE = new RegExp(`^(?:([「『“‘"'\`])([^「」『』“”‘’"'\`\\n]{1,16})[」』”’"'\`]|([A-Za-z][\\w.'-]*(?: [A-Z][\\w.'-]*){0,2}|[^\\s「」『』“”‘’"'\`《》【】〔〕[\\]{}<>&@#/|]+?))\\s*(${OWNER_TAIL}|[吗嗎])(?=\\s|$)`)

// 「叫我 X」里的 X 也可能是要做的事（「以后叫我按时下班」「以后睡前叫我刷牙」）或时间，开头的字看得出来。
// 2026-12-02（全面排查）：「我叫了个外卖」「我叫车了」「我是说真的」这类日常句也从这里挡。
// 判错方向仍是少认一次：他真叫这个，加上引号就认。
const OWNER_NAME_BAD_HEAD = /^(?:[了个说想问觉认看听知把给在从被让用做买吃喝去来回睡起开关打玩上下出进就还也都不没很太挺真这那什怎为因需要会能可应该按背写改倒陪帮带等别先再收洗刷拿取交练读停戒穿换搬送接找扔签付退订抢考吸抽戴讲谈聊留到赶拍录填煮炒切擦扫晒熬盖排值遛抓浇充追涂喂剪逛爬踢投催念抄测跟借租卖装拆删放跑跳站坐走试歇存续伸省敷醒每谁几哪]|早(?:点|些|[睡起上来])|晚[点些上安]|多(?:[喝吃穿睡]|休息)|少[喝吃说玩熬]|重[写新做来]|休息|快[点些去来醒跑走]|慢点|好好|记[得住着]|加[班油练]|学[习着会做]|减肥|健身|散步|量体|修[改理车]|报[名告]|复习|预[习约]|运动|锻炼|注意|小(?:[心声]|点[声儿])|安[静排]|保[重持密]|准[备时]|集合|参加|完成|提[前醒]|继续|一[起块同个串种些堆句]|常来|[结记]账|结[束算]|组队|轻[点些声]|温柔点|声音|大声|好[累困饿烦难热冷]|[午补]睡|午休|提交|合并|发[布货消邮]|部署|透[透气]|动(?:一动|手|身)|努力|坚持|冷静|自[律己]|管[住好]|定[闹时]|控制|护肤|随手|饭[前后]|睡前|准点|慢慢[来说走吃]|随意|画[图画]|请[假客]|蹲|围观|巡[逻视]|翻[身译页]|减[脂重]|囤|抬[头手腿]|眨|锁[门屏]|护[眼发]|挪|描|贴[膜发]|占[座位]|抄|晾|断[食奶]|量(?!子)|换|缴|铲屎(?!官)|煲|闭[眼嘴]|补[觉水妆课]|点[外菜单]|泡[脚澡]|化妆|检查|整理|查(?!理)|领(?!主)|寄|泡茶|批[作改]|备课|复[查盘诊健]|体检|更[新文]|升级|重启|节食|控糖|尽快|马上|赶紧|立[刻即]|冥想|打坐|溜达|热身|游泳|骑车|瑜伽|拉伸|汇[报款]|总结|转账|报销|码字|叠|拖地|[\d一二两三四五六七八九十]+(?:点|[:：]\d|小时|分钟|[次遍声])|大(?:晚上|半夜|清早)|热[牛奶饭水]|冲[咖凉澡]|今[天晚早]|明[天早晚]|后天|周[末一二三四五六日]|[中下上]午|半夜|平时)/
const OWNER_NAME_GOOD = /^(?:可[乐可儿心]|开心|不二|听[雨风雪]|知[夏秋春]|太阳|真真|上官|来福|起司|站长|带鱼|打工人|点点$|先生|亲爱的$)/
// 说的是「名字」这回事，没给出名字；或者是话里的疑问词。
const OWNER_NAME_VAGUE = /^(?:姓|老样子|空白|中文|英文|大写|小写|默认|全称|简称|工作)$|些$|(?:名字?|昵称|外号|别的|其他的?|随便|秘密|本名|[的地得过着字]|[^不]点|一下|会儿?)$/
// 「请叫我雷锋」「叫我天才」多半是玩笑。只有「以后……」这种说了时间的才当真。
const OWNER_NAME_JOKE = /^(?:爸爸?|爹|妈妈?|爷爷?|奶奶|祖宗|哥|姐|叔|猪|狗|小狗|雷锋|笨蛋|傻[子瓜]|疯子|天才|大[佬神]|战神|厨神|女王(?:大人)?|老公|老婆|红领巾|锦鲤|超人|劳模|书虫|显眼包|大聪明|小机灵|干饭人|柯南|冠军|大厨|mvp)$|.[家王神侠帝皇圣仙霸]$|大师$|达人$|战士$|能手$/i
// 「我叫 X」还可能是叫来的人和东西。
const OWNER_HIRED = /^(?:外卖|车|滴滴|快递|跑腿|闪送|救护车|代驾|保[洁安]|出租|网约车|的士|奶茶|咖啡|[夜宵早午晚][宵夜餐饭]|烧烤|披萨|炸鸡|火锅|货拉拉|维修|师傅|物业|警察|服务员|医生|护士|同[学事]|朋友|室友|家人|人|大家|[表堂]?[哥弟姐妹]|[爸妈爷奶]|外[婆公]|老[公婆板师]|闺蜜|房东|家长|孩子|客服|苦[不连]|好[多几]|得|错|累|破|号|停)|.[帮买送修搬陪取拿接找问说看吃喝做写弄打洗开关走跑]/

// 这几种一出现，话就不是说给她、要她照做的。
const OWNER_JOKING = /(?<![不没别是有]|不是)(?:开玩笑|闹着玩)|逗你|骗你的|说着玩|当我没说|别当真/
const OWNER_OF_STORY = /台词|歌词|剧本|剧情|旁白|对白|文案|造句|例[句子如]|比如|比方|翻译|润色|开场白|自我介绍|签名|公告|大家(?:早上|晚上|下午)?好|各位|诸位|[家同老朋][人事学师友]们|帮我[写想编]|写[一个段句首]|男主|女主|主角|NPC|角色|扮演|小说|标题|[剧书歌][里上中]/i
const OWNER_IF = /(?:如果|要是|假如|假设|万一|哪怕|倘若|等我|等你|等?哪天|除非)(?!.{0,3}(?:可以|愿意|介意|方便|不嫌|没问题))/
const OWNER_SAID_BY = /(?:说|道|讲|喊|问|答|回|写着|写的?是|表示|介绍|一句)$/
const OWNER_HELLO = /^(?:你好|您好|早|早上好|晚上好|嗨|hi|hello|嗯|对了|记住|初次见面|[呀啊哦]|[，,])+$/i
const OWNER_SAID_BY_ME = /我|先说|说好|说真的|话说|说一[下声]|对了|注意|通知|宣布|声明|商量|记[住好下得]|听好|补充|另外|还有|[一件个几]事|第.条?$/
// 2026-12-30（复查）：讲经过时常把「他」放在前一小句，后一小句只剩「叫我 X」——「她抱着我，叫我宝贝」
// 「他记不住我名字，就叫我小胖」；跟别人说过的话也是这样——「我告诉他，以后叫我陈哥」。单看后一小句和请她改口一模一样，
// 所以还要看前一小句说的是谁。
const OWNER_OTHERS = /[他她它]|人家|有人|那人|对方|老师|同[事学桌]|老板|领导|组长|经理|主管|主任|客[户服人]|前台|店[员家主]|收银|司机|师傅|医生|护士|保安|教练|主播|房东|邻居|阿姨|大[爷妈叔]|[爸妈爹娘哥姐弟妹舅姨姑伯婶侄姥]|爷爷|奶奶|外[婆公]|孩子|小[孩哥]|朋友|闺蜜|室友|前任|[男女]友|老[公婆]|网友|群[里友]|实习生|新来的|大家/
const OWNER_TOLD = /(?:告诉|嘱咐|吩咐|提醒过?)(?![你您我])|让(?![你您我人])|回(?:复|答)?了?(?:[他她]|一句)|(?:[跟和向给]|对(?!了))(?![你您]).{1,12}(?:说|讲|约|商量|留言|介绍)[^，,]{0,3}$|(?:邮件|短信|朋友圈|微博|弹幕|评论).{0,4}$/
const OWNER_OTHERS_SAY = /(?:说|讲|问|道|喊|写|发来?|要求|决定|商量|约|答应).{0,3}$/
// 前一小句在说称呼、打招呼、招呼她听着，后面光秃秃一句「叫我 X」才接得上；「跑完十公里了，叫我飞毛腿」接不上。
const OWNER_ON_NAMING = /[叫喊称稱名昵你您熟]|外号|见外|客气|正式|别扭|习惯|顺口|想[好了]|决定|改[主口成个]|换[个成]|听[着好我]|记[住好得下]|注意|宣布|声明|我[是姓]|[早晚]安|[早晚]上好|嗨|hello|hi\b|^不是|别的|^(?:乖|来|不对|错了|宝[宝贝])$|(?:起|开始|[以往今从此]后)$/i
// 整个小句就是一声称呼：是在喊她，不是在说别人。
const OWNER_TO_HER = /^(?:老[婆公师]|姐姐?|哥哥?|宝[宝贝]?|妈妈?)$/
const OWNER_NOT_THIS = /(?:别|不要|不许|不准|不喜欢|讨厌|烦).{0,4}[这那][么样](?:叫|喊)/
const OWNER_NOT_WANTED = /[别別](?!忘)|[不没沒昨刚]|怎么|为什么|干嘛|[老总]$/
// 粘进来的聊天记录：上一行是「小雨 10:21」「小雨说：」，这一行就是别人的话。
const OWNER_LOG_HEAD = /^\S.{0,30}\s\d{1,2}[:：]\d{2}(?:[:：]\d{2})?$|^[^我你您]{1,20}(?:说|写|问|回)(?:了|着|道)?[：:]$/
// 「以后叫我笨蛋，后果自负」：后面跟着的是不许。「不然……」「再叫错……」不算，那是在叮嘱她记牢。
const OWNER_DARE = /^[^\n。]{0,4}?[\s，,、！!…~～]+(?!不然我|不然你|否则|要不|再|别|不许|忘|叫错|记)(?:罚|[^\n。]{0,8}?(?:不答应|不应|受得?不?了|不理|跟你急|拉黑|(?<![别不])生气|不然呢|后果|[咬打揍削掐踢扣]你|收拾|你.?完了|没完|绝交|你等着|你.{0,2}试试|你敢|哭给你|翻脸|面子|算账|你好看|饶不了|信不信|我就哭|告你|死定|惨了|别想|发火|记仇|骂))/

/** 哪些位置是他在引别人的话：没闭合的引号、书名号里（直引号按单双数算）。一趟扫完，贴进来一大篇也不会越翻越慢。 */
function ownerQuotes(s) {
  const inside = new Uint8Array(s.length + 1)
  const open = [0, 0, 0]
  let straight = 0
  for (let i = 0; i < s.length; i += 1) {
    inside[i] = open[0] || open[1] || open[2] || straight ? 1 : 0
    const c = s[i]
    if (c === '"') { straight ^= 1; continue }
    const start = '「“『《'.indexOf(c)
    const stop = '」”』》'.indexOf(c)
    if (start >= 0) open[Math.max(0, start - 1)] += 1
    else if (stop >= 0) open[Math.max(0, stop - 1)] = Math.max(0, open[Math.max(0, stop - 1)] - 1)
  }
  return inside
}

/** 像不像他给自己起的名字。`firm`：明白说了「以后……」；`quoted`：名字带着引号；`named`：后面跟着「就行」这类收尾。 */
function ownerNameOk(name, { firm, quoted, self, named }) {
  const size = [...name].length
  const latin = /^[A-Za-z][\w.' -]*$/.test(name)
  // 不带引号、四个字往上的，多半是一件事（「以后叫我准点下班」），要有「就行」「好吗」这类收尾才认
  if (size > (latin ? 24 : quoted ? 12 : named ? 8 : 3)) return false
  if ((!quoted && OWNER_NAME_VAGUE.test(name) && !OWNER_NAME_GOOD.test(name)) || NAME_VERB.has(name)) return false
  // 「小太阳」「阿来」：明白说了「以后」、或者带着引号的短名字里，这几个字不当虚词看
  const plain = (firm || quoted) && size <= 3 ? name.replace(/(?<=.)[太来在对从去]/gu, '') : name
  if (!looksLikeName(plain) && !OWNER_NAME_GOOD.test(name)) return false
  if (!firm && OWNER_NAME_JOKE.test(name)) return false
  if (self && (size < 2 || OWNER_HIRED.test(name))) return false
  if (quoted || latin || OWNER_NAME_GOOD.test(name)) return true
  return !OWNER_NAME_BAD_HEAD.test(name)
}

/** 「叫我」后面那截里的名字；收不干净就是 null。 */
function ownerNameIn(rest) {
  const m = OWNER_NAME_RE.exec(rest.slice(0, 60))
  if (!m || /干嘛|干什么|怎么(?!样)|什么|啥|多少|哪个|多好$|试试$/.test(rest)) return null
  const quoted = Boolean(m[1])
  let name = String(m[2] ?? m[3] ?? '').replace(/(?:[~～…—·*（(]|\.(?!\w)).*$/u, '').replace(/[\p{Extended_Pictographic}\uFE0F\u200D]+$/u, '').trim()
  let tail = ownerPlain(m[4])
  // 「叫我小哈」「叫我阿呀」：收尾的字也可能是名字的一半，剥完只剩一个字就还回去。
  if (!quoted && [...name].length === 1 && /^[哈呀啊哦嘛哟]$/.test(tail)) { name += tail; tail = '' }
  return name ? { name, quoted, tail } : null
}

/**
 * 他本人在会话里定的称呼（用户 m01825 的 B 通道）。
 * 只说明「他刚刚说了这个称呼」，要不要真的写进去由调用方判断
 * （`turns.js` / `say.js` 只在 `model.namedByHer` 为真时落事件）。
 *
 * 一段话里有好几处时，取最后认得出的那一处：「以前叫我木木，现在叫我阿辰吧」
 * 「以后别叫我老张，叫我阿辰」（2026-12-02 修过一次，前一个被挡掉时要接着看后一个）。
 * 「叫我 X」比「我叫 X」算数：「以后叫我阿辰吧。我的名字是陈辰。」要的是阿辰。
 * @param {unknown} text
 * @returns {{name: string} | null}
 */
export function pickOwnerRename(text) {
  // 行首的 `>` 是引用的原文，代码块、[图片:…]、〔引用 · 名字〕这类标签，都不是他说的话
  const s = String(text ?? '').replace(/```[^]*?(?:```|$)/g, '').replace(/^[ \t]*>.*$/gm, '').replace(/\[[^\][\n]*\]|〔[^〔〕\n]*〕/g, '')
  if (OWNER_JOKING.test(s)) return null
  /** @type {Uint8Array | null} */
  let quotes = null
  const quoted = (/** @type {number} */ at) => (quotes ??= ownerQuotes(s))[at] === 1
  /** @type {{ at: number, name: string } | null} */
  let called = null
  let selfName = ''
  let wanted = false // 他要的是另一个叫法，只是没认准是哪个
  for (const re of [OWNER_CALL_RE, OWNER_SELF_RE]) {
    const self = re === OWNER_SELF_RE
    for (const m of s.matchAll(re)) {
      // 只看前后各三百字：再远的和这一句无关，贴进来一大篇时也不会越翻越慢
      const after = s.slice(m.index + m[0].length, m.index + 300)
      const rest = after.split(/[，,。！？!?；;~～\n]/)[0]
      const hit = ownerNameIn(rest.trim())
      if (!hit) continue
      const head = s.slice(Math.max(0, m.index - 300), m.index)
      const sentence = head.split(/[。！？!?；;\n]/).pop() ?? ''
      if (OWNER_OF_STORY.test(sentence) || OWNER_IF.test(sentence)) continue
      const above = head.split('\n').slice(0, -1).filter((l) => l.trim()).pop()?.trim() ?? ''
      if (OWNER_LOG_HEAD.test(above) || (/^.{1,20}[：:]$/.test(above) && above.includes(hit.name))) continue
      const nameAt = rest.indexOf(hit.name)
      if (nameAt < 0) continue
      const followFrom = nameAt + hit.name.length
      const follow = after.slice(followFrom, followFrom + 60)
      // 小句的前半截、它前面那个标点、再前面的话
      const [, before = '', stop = '', lead = sentence] = /^(.*)([，,：:…～~、])(.*?)$/.exec(sentence) ?? []
      // 「她发消息说：叫我小雨」「阿明：以后叫我老李」：前一小句在引别人的话
      const intro = before.split(/[，,…～~、]/).pop()?.trim() ?? ''
      if (intro && (/[：:]/.test(stop) || OWNER_SAID_BY.test(intro)) && !OWNER_SAID_BY_ME.test(intro)) continue
      if (self) {
        // 句首，或者前面只有一声招呼
        if (lead.trim() || (before && !OWNER_HELLO.test(before))) continue
        const named = /名|昵称/.test(m[0])
        // 「帮我看看这封信：」下一行的「您好，我叫陈建国」是信里的；「我叫陈建国，但别这么叫我」是不许
        if (/[：:]$/.test(above) || OWNER_NOT_THIS.test(after.slice(0, 60).split(/[。！？!?\n]/)[0])) continue
        // 「我叫小李了，他不来」：叫的是人
        if (!named && (/了/.test(hit.tail) || /^[了，,\s]*[他她]/.test(follow))) continue
        if (ownerNameOk(hit.name, { firm: false, quoted: hit.quoted, self, named }) && !quoted(m.index)) selfName = hit.name
        continue
      }
      // 聊天里常拿空格当逗号：整截对不上，就只看最后一个空格后面那段
      const plain = ownerPlain(lead)
      // 他还提了另一个叫法，只是这里没认准：这时不拿「我叫 X」的大名顶上，那多半正是他不想要的。
      // 不许（「别再叫我老张了」）和抱怨（「你怎么老叫我老张」）不算。
      if (!OWNER_NOT_WANTED.test(plain) && ownerNameOk(hit.name, { firm: true, quoted: hit.quoted, self, named: true })) wanted = true
      const whole = plain.replace(/\s+/g, '')
      const ask = whole.length <= 24 && OWNER_ASK_RE.test(whole) ? whole : plain.split(/\s+/).pop() ?? ''
      // 太长的不看：一是没人这么请求，二是「请你请你请你……」会让这条正则回溯不完
      if (ask.length > 24 || !OWNER_ASK_RE.test(ask)) continue
      const timed = OWNER_ASK_TIME_RE.test(ask)
      const can = OWNER_ASK_SOFT_RE.test(ask)
      const asking = OWNER_TAIL_ASK_RE.test(hit.tail) || /能不能|可不可以|[能可]否/.test(ask) || (can && hit.tail === '吗')
      if (can && !timed && !asking) continue
      // 「以后叫我阿辰吗」「叫我阿辰？」是在问，不是在请她改
      if (!asking && (hit.tail === '吗' || /^[?？]/.test(after.slice(rest.length)))) continue
      if (hit.tail === '了' && !timed) continue
      // 只有「你 / 现在 / 都」，或者前面是空格隔开的半句，得靠收尾看出是在请求；光一句「叫我 X」照认
      const pleading = /[吧呗行好]|可以|[便即]|ok/.test(hit.tail)
      const firm = asking || OWNER_ASK_FIRM_RE.test(ask) || /[称稱]呼[^我]/.test(m[0]) || (ask === whole && OWNER_ASK_BARE_RE.test(ask))
      if (!firm && !pleading) continue
      if (before) {
        // 「别叫我陈哥了」里的「陈哥」不是在说别人
        // 「老婆，以后叫我阿辰」：前一小句整句就是一声称呼，那是在喊她
        const others = !OWNER_TO_HER.test(before.trim()) && OWNER_OTHERS.test(before.replace(/(?:叫|喊|称呼)我?[^，,]{1,8}/g, ''))
        if (OWNER_TOLD.test(intro) || (others && (/[：:]/.test(stop) || OWNER_OTHERS_SAY.test(intro)))) continue
        if (!asking && !pleading && !/[你您]/.test(ask) && (others || (!timed && !OWNER_ON_NAMING.test(before) && !OWNER_ASK_BARE_RE.test(intro)))) continue
      }
      if (OWNER_DARE.test(follow)) continue
      const named = /就|好|行|可以|[便即]/.test(hit.tail) || /[称稱]呼/.test(m[0])
      if (ownerNameOk(hit.name, { firm: timed, quoted: hit.quoted, self, named }) && !quoted(m.index)) called = { at: m.index, name: hit.name }
    }
  }
  for (const m of s.matchAll(OWNER_CALL_EN_RE)) {
    if (m.index > (called?.at ?? -1) && !quoted(m.index)) called = { at: m.index, name: m[1] }
  }
  const name = called?.name || (wanted ? '' : selfName)
  return name ? { name } : null
}

// 她自己把称呼撤回（issue #234，2026-12-11，作者 mxc881031）。
//
// 只认三种窄句式，宁可漏认：①「（我）把名字撤了/收回/作废/取消」；
// ②「以后/从此/往后（我）不叫你了 / 别喊您了」——**必须带「你/您」**，
// 否则「以后不叫外卖了」会被当成撤称呼；③「名字先待定/空着/放着」。
// 不认转述（「他说把名字撤了」）与疑问句，调用方还要再过场次（私聊/书房）。
const NAME_WITHDRAW_RES = [
  // 行首/句读之后才算她自己的话：避开「他说把名字撤了」这类转述。
  /(?:^|[。！？；\n，,\s])(?:我)?(?:把)?(?:这个|那个)?(?:名字|称呼)(?:给|我)?(?:撤了|撤销|收回|作废|取消)了?/,
  /(?:^|[。！？；\n，,\s])(?:以后|从此|往后)(?:我)?(?:不|别)(?:再)?(?:叫|喊)(?:你|您)(?:[「“"]?[^，。！？；\n]{0,16}[」”"]?)?了/,
  /(?:^|[。！？；\n，,\s])(?:名字|称呼)(?:先|还是|暂时)(?:待定|空着|放着)/,
]

/**
 * 这句话是不是她本人在撤称呼。只做句式判断，场次与说话人由调用方把关。
 * @param {unknown} text
 * @returns {boolean}
 */
export function pickNameWithdraw(text) {
  const s = String(text ?? '')
  if (!s.trim()) return false
  return NAME_WITHDRAW_RES.some((re) => re.test(s))
}

/**
 * 这条「没认领」的聊天行，算不算她当着他的面明确叫过一次（2026-12-12，用户 m06982）。
 *
 * 只有场次干净的才算：群聊（`scene:'group'`）、外客（`guest:true`）、
 * 以及桥没声明场次时落成 human 的群消息转述（正文抬头带「在群里」那种），
 * 都可能是在对别人说话——把它算到主人头上，就会出现「她在群里跟别人客气一句，
 * 他这边就能改名」。
 *
 * 判错方向是少认一次：真有这回事，她在私聊里再说一遍就够了。
 */
function chatNamingCounts(ev) {
  if (ev?.guest === true) return false
  if (String(ev?.scene ?? '') === 'group') return false
  // 旧数据/异常写入可能没带 scene；群聊副本的 who 是群友，不能只靠 scene。
  const whoId = String(ev?.who?.id ?? '')
  if (whoId && whoId !== 'owner') return false
  // 与 lib/turns.js 的 looksRelayedGroupTalk 同一判据（derive 不能反向 import turns）。
  const head = String(ev?.text ?? '').replace(/\s+/g, '').slice(0, 60)
  if (/在群里|群里跟你说话|这个群是|（群聊|\(群聊|\[渠道[:：]|\[channel:/i.test(head)) return false
  return true
}

// 称呼怎么落定（issue #102 后续，2026-11-13 用户转来外部排查）。
//
// 高置信永远能覆盖；低置信只在「还没有名字」或「现在这个名字也是低置信猜的」时采用。
// 低置信彼此之间让后来者盖前一个——原来低置信一旦落定就再也改不掉，
// 一句被误判的「我叫他开门人」足以把称呼焊死，后面她叫得再多也翻不回来。
// 高置信仍然不可被低置信推翻，所以「叫他起来」这类祈使句还是盖不掉一个好名字。
function settleName(cur, hit) {
  if (!hit) return cur
  // 2026-12-03（外部报告）：低置信的单字候选不落——那是「叫他用心」这类句子
  // 截出来的残段，不是称呼。但**只挡动词**：「陈」「张」这种单字姓是真称呼，
  // 一刀切会把它们也弄丢（下游排查时发现的过宽收紧）。高置信仍可以是单字。
  if (!hit.confident) {
    const s = String(hit.name ?? '')
    if ([...s].length < 2 && NAME_VERB_CHAR.has(s)) return cur
  }
  if (hit.confident) return { name: hit.name, confident: true }
  if (!cur.name || !cur.confident) return { name: hit.name, confident: false }
  return cur
}

/**
 * 事件流 → 此刻的她。
 * @returns {object} 见 B §3 的字段表
 */
/**
 * 把「已经被拒收的行」和「梦」摘掉。
 *
 * 0.9.8 提速（issue #105 第 1 条）时从 deriveSelf 里整段搬出来的：deriveSelf 与
 * envelopeOf 必须共用同一份口径，否则「信封上的天数」和「判断里按天数算出来的」
 * 会悄悄不一样，而这种不一致只会在很久以后以「第几天对不上」的形状冒出来。
 */
function visibleEvents(ordered = []) {
  // 出门/请神的审查：回家卡上被取消勾选的条目，靠追加的一条 meta 记着它们的 id。
  // 事件流只能追加（第 5 条铁律），所以「不收下」= deriveSelf 跳过，而不是删行。
  // 原文仍在，观测台/导出照样看得见。
  // 三条路各一个前缀（2026-10-29 m02241 第④条）：出门 `outing-reject:`，
  // 请神 `possess-reject:`——同一套收下/驳回语义，但要分得清是哪条路留下的。
  // 2026-11-02（用户 m01280）加第三条 `absence-reject:`：冷落检测以前只认 `meta seen:`，
  // 侧栏聊天那条路不写，于是聊得再多也会到点落一条假的「他有 N 天没出现」。
  // 写入口已经补上（turns.js 结账时写 seen:），历史里那条假的靠这个前缀排除。
  const REJECT_PREFIXES = ['outing-reject:', 'possess-reject:', 'absence-reject:']
  // issue #68 第 1 条：出门时记录对不上，整趟先标成不收（pending 期间不该偷偷长）；
  // 复核通过后追加一条 keep，把当时没被划掉的条目捞回来。两条都只追加，原文永远还在。
  // keep 只解出门 / 请神各自那条路的 reject，而且先收齐、循环完再减：
  // `orderEvents` 按 id 里的时间排，回家和复核之间重启过、系统时钟又往回调过时，
  // keep 那行会排到 reject 前面——边读边删的话，这几条就再也捞不回来了。
  const KEEP_PREFIXES = { 'outing-keep:': 'outing-reject:', 'possess-keep:': 'possess-reject:' }
  const rejectedBy = new Map(REJECT_PREFIXES.map((p) => [p, new Set()]))
  const keptBy = new Map(Object.values(KEEP_PREFIXES).map((p) => [p, new Set()]))
  const heardRejected = new Set()
  for (const e of ordered) {
    if (e.type !== 'meta') continue
    const t = String(e.text ?? '')
    if (t.startsWith(HEARD_REJECT_PREFIX)) {
      for (const id of t.slice(HEARD_REJECT_PREFIX.length).split(/[\s,]+/)) if (id) heardRejected.add(id)
      continue
    }
    const reject = REJECT_PREFIXES.find((p) => t.startsWith(p))
    if (reject) {
      const bucket = rejectedBy.get(reject)
      for (const id of t.slice(reject.length).split(/[\s,]+/)) if (id) bucket?.add(id)
      continue
    }
    const keep = Object.keys(KEEP_PREFIXES).find((p) => t.startsWith(p))
    if (keep) {
      const kept = keptBy.get(KEEP_PREFIXES[keep])
      for (const id of t.slice(keep.length).split(/[\s,]+/)) if (id) kept?.add(id)
    }
  }
  const rejectedIds = new Set()
  for (const [prefix, ids] of rejectedBy) {
    const kept = keptBy.get(prefix)
    for (const id of ids) if (!kept?.has(id)) rejectedIds.add(id)
  }
  // 梦（2026-10-30，本机实验）：**不参与任何派生**。
  // 它只是把真实发生过的事重新拼一遍，不是新信息——不该变成信念、不推进成长日、
  // 不算她"写过多少条"，也不进记忆体检的计数。原文留在事件流里，只在 .dev 下的
  // 「梦」卡里给人看；她自己翻 her_recall 时才看得到。
  // 心情与画面（1.2.0，2026-12-05）同理：它们是"这一下"的记录，不是判断、
  // 不推进成长日、不算她写过多少条；翻回忆时她自己按 kind 才看得到。
  return (rejectedIds.size ? ordered.filter((e) => !rejectedIds.has(e.id)) : ordered)
    .filter((e) => e.type !== 'dream' && e.type !== 'mood' && e.type !== 'scene' && !(heardRejected.size && e.type === 'heard' && heardRejected.has(e.id)))
}

/**
 * 只要「第几天 / 第几阶段」的信封，不做任何判断派生（0.9.8 提速，issue #105 第 1 条）。
 *
 * 为什么要有它：`growth_commit` 只为了给新事件写 day/stage 就得派生一次全量，
 * 刚写完又要在身份文件那边再派生一次。判断派生的大头是两两相似度（O(n²) 那一段），
 * 而信封只需要一条线性扫描——两次全量派生里，有一次是为了一对数在付整条链的钱。
 *
 * 口径与 deriveSelf 严格一致：同一次 `visibleEvents`、同一条 `growthDay`。
 */
export function envelopeOf(events = [], opts = {}) {
  const now = Number(opts.now ?? Date.now())
  const growthDays = clampInt(opts.growthDays ?? 30, 7, 180, 30)
  const work = takeWork(events)
  const day = growthDay(visibleEvents(orderWith(part(work, 'order'), events)), now)
  keepWork(events, work)
  return { day, stage: gatedStage(stageOf(day, growthDays), opts.gateStage) }
}

/**
 * 信封上的阶段 = 按时间算出来的阶段，再压到阶段门上（issue #128）。
 *
 * 为什么要有它：`deriveSelf` 给的 `model.stage` 是 `Math.min(elapsedStage, gateStage)`，
 * 而 `envelopeOf` 只按时间算。0.9.8 的提速把 `growth_commit` 的信封从
 * `{ day: model.day, stage: model.stage }` 换成了 `envelopeOf`，于是卡在门上时
 * 写下的事件带着「没到过的阶段」，`stagePeak` 一取最大值，设置页就冒出
 * 「2 · 自主（曾到第 3 阶段）」。
 *
 * 算门要全量派生（判断数、拒绝数、修正数），而那正是 #105 第 1 条要省掉的那一次；
 * 所以门由调用方从**最近一次派生**里拿来（`rememberGateStage` / `gateStageOf`），
 * 这里只负责取小。拿不到门（进程刚起来还没派生过）就退回按时间算——宁可按老口径，
 * 也不为了一个信封再派生一遍。
 *
 * @param {number} stage 按时间算的阶段（stageOf）
 * @param {number} [gateStage] 阶段门给出的上限；不是有限数就当作没有门
 */
export function gatedStage(stage, gateStage) {
  const s = Math.max(1, Math.min(4, Math.round(Number(stage) || 1)))
  const gate = Math.round(Number(gateStage))
  if (!Number.isFinite(gate) || gate < 1) return s
  return Math.min(s, Math.min(4, gate))
}

/**
 * 记住最近一次全量派生看到的阶段门，写信封时用它压门（issue #128）。
 *
 * 为什么放在模块里：`deriveSelf` 不知道 root，而写事件的地方（capture / turns）
 * 手上只有 root 和事件流。这个值只是「上一个观测值」，不是真相源——真相源仍是
 * 事件流，下一次派生会把它覆盖掉。按 root 分开存，免得房客那条会话的鱼
 * 把门算到主人头上。
 */
const gateStageSeen = new Map()

/** @returns {number} 记下来的门（1–4）；没记过或值不合法时返回 0 */
export function rememberGateStage(root, stage) {
  const n = Math.round(Number(stage))
  if (!Number.isFinite(n) || n < 1) return 0
  const v = Math.min(4, n)
  gateStageSeen.set(String(root ?? ''), v)
  return v
}

/** @returns {number|null} 上次派生看到的门；没派生过是 null（不是 0） */
export function gateStageOf(root) {
  const v = gateStageSeen.get(String(root ?? ''))
  return Number.isFinite(v) ? v : null
}

/** @type {import('./types.js').DerivedSelf | null} */
let lastModel = null

/** 最近一次 deriveSelf 的结果；给 cue 做同步匹配用（不参与派生逻辑）。 */
export function lastDerived() {
  return lastModel
}

/**
 * 派生结果按「同一份事件 + 同一个周期 + 同一分钟」复用（2026-11-29，issue #184）。
 *
 * 为什么要有它：`deriveSelf` 是纯同步 CPU，两千多条事件时要 200~900ms。
 * 设置页首屏那一屏里 `/state`、`/beliefs`、`/memory`、`/rules` 四条各自派生一遍，
 * 拿到的是**同一份**事件流、同一个 `growthDays`，几分钟之内结果全等——
 * 等于把同一道题算了四遍，期间事件循环被占满，页面就卡在那儿转。
 *
 * 为什么不超时过期：键里已经带了五分钟的时间桶。`deriveSelf` 内部用到 `now` 的地方
 * （缺勤天数、旧判断过期、张力静默期、`growthDay`）全是**天**为单位的，
 * 五分钟内的差别不可能改变任何一个结果。
 *
 * 为什么是 Map 不是单个变量：同一个进程里 `growthDays` 会以两种值被调
 * （`config.growthDays` 与信封那条默认值），只留一份的话两种值会互相顶掉，
 * 反而一次都命中不了。
 *
 * 上限 32（2026-12-15，用户转来的性能报告）：`growthDays` 的多种取值 ×
 * `owner.pronoun` × `sharedSession` × 相邻的 5 分钟桶，8 个槽会被互相挤掉，
 * 同一份事件在不同调用点反复全量派生。没有再提到 64：每个槽是一份完整模型，
 * 32 已覆盖两张桶的常见组合，同时把常驻内存涨幅压在一倍以内。
 *
 * 命中时返回**同一个对象**。这是安全的：`deriveSelf` 自己的原地改写（belief 的
 * `mentions` / `verified` / `conflictWith`）都发生在构造阶段，返回时已经定稿；
 * `lib/*.js` 里没有一处会改 `model.beliefs` 这类数组（`stance.js` 改的是
 * `buildStances()` 自己新造的对象）。所以命中不是把脏数据给别人，是免了重算。
 *
 * 显式传 `opts.now` 的调用方（`observe-home.js` 的 `cfgNow`）不进桶：它要的就是那一刻。
 *
 * @type {Map<string, import('./types.js').DerivedSelf>}
 */
const deriveMemo = new Map()
const DERIVE_MEMO_MAX = 32
// 2026-12-01：60_000 → 5 分钟。`deriveSelf` 里所有用到 `now` 的地方都是**天**为单位的
// （缺勤天数、旧判断过期、张力静默期、`growthDay`），五分钟的偏差改不了任何一条；
// 而设置页首屏四条路由被打散在几分钟里打开，一分钟的桶等于每次都要重算一遍。
// 显式传 `opts.now` 的调用照样用那一刻，不受这里影响。
const DERIVE_BUCKET_MS = 5 * 60_000

/** 测试用：清掉派生记忆。 */
export function resetDeriveCache() {
  deriveMemo.clear()
  consistencyMemo = { key: '', value: null }
  noveltyMemo = { key: '', value: null }
  resetGramIds()
}

/**
 * 磁盘缓存的挂钩（2026-12-06，issue #184）。
 *
 * 为什么放在这里、而不是 `derive.js` 自己读盘：这个文件的头一条铁律是「纯函数」。
 * 让派生认识文件系统，以后每改一处都得先想「会不会读到盘上的东西」。所以只留
 * 一个可插拔的挂钩：装上就用，卸掉就回到「只在内存里记五分钟」。真正的实现
 * （路径、原子写、格式校验）在 `lib/derivecache.js`。
 *
 * 判据都交给挂钩自己：它拿到的 `key` 里已经折进了事件内容指纹、周期天数、
 * 代称和五分钟时间桶——它只要保证「key 一模一样才交出模型」就够了。
 *
 * @type {{ load: (key: string) => any, save: (key: string, model: any) => void } | null}
 */
let deriveDiskCache = null

/** @param {{ load?: (key: string) => any, save?: (key: string, model: any) => void } | null} [hooks] */
export function setDeriveDiskCache(hooks = null) {
  deriveDiskCache = hooks && typeof hooks.load === 'function' && typeof hooks.save === 'function' ? /** @type {any} */ (hooks) : null
}

/**
 * 给一批事件算一个指纹（FNV-1a 32 位）。
 *
 * 为什么不直接用「条数 + 首尾 id」：事件只追加，真机上够用，但测试里到处都是
 * 现造的、没有 id 的事件数组——两条用例的数组一样长、首尾都是空串，键就撞上了，
 * 命中别人的结果，查起来是幽灵 bug。而且测试常常**先造数组、再补字段**
 * （`events[1].refs = [...]`、`events[1].ts = ...`），只认 id 的话这些补丁看不见。
 * 所以直接折整条的 JSON：成本是序列化一遍（两千多条约 2~4ms），
 * 换掉的是 200~900ms 的重算；小数组时它更便宜。
 *
 * @param {Array<any>} events
 */
function fingerprint(events) {
  return fold(FNV_START, JSON.stringify(events)).toString(36)
}

const FNV_START = 0x811c9dc5

/** 从 `h` 接着往下折。 */
function fold(h, s) {
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    // >>> 0 保证留在 32 位无符号
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0
  }
  return h
}

/**
 * 一份事件算出来的「内容指纹 + 条数 + 最大 day」。缓存键的两份桶共用它，
 * 免得为了盘上那份键把整份事件再序列化一遍。
 *
 * @param {Array<any>} events
 * @returns {{ kept: Array<any>, maxDay: number, fp: string }}
 */
export function contentKey(events) {
  const { kept, maxDay } = keyEvents(events)
  return { kept, maxDay, fp: fingerprint(kept) }
}

/**
 * 取内容键（2026-12-18 审计 G33 O-02）。
 *
 * 只有 store.readEvents 产出的不可变快照才走 WeakMap 令牌；调用方自己造/原地改的
 * 数组没有登记，照旧每次重算，所以「先造数组再补字段」的测试写法仍能看见变化。
 * 导出的 contentKey() 行为不变。
 *
 * @param {Array<any>} events
 * @returns {{ kept: Array<any>, maxDay: number, fp: string }}
 */
function contentKeyFor(events) {
  if (!isEventSnapshot(events)) return contentKey(events)
  const token = getEventToken(events)
  if (token) return token
  // 2026-12-30：账尾多了几条时接着上次折，不把前面两万条再序列化一遍；折出来的键一字不差。
  const all = takeWork(events)
  const work = part(all, 'key')
  const from = extendsPrefix(work.events, events) ? work.events.length : 0
  const { kept, maxDay } = keyEvents(from ? events.slice(from) : events)
  let h = from ? work.h : fold(FNV_START, '[')
  let count = from ? work.kept.length : 0
  for (const e of kept) h = fold(h, (count++ ? ',' : '') + JSON.stringify(e))
  work.events = events
  work.h = h
  work.kept = from ? [...work.kept, ...kept] : kept
  work.maxDay = from ? Math.max(work.maxDay, maxDay) : maxDay
  keepWork(events, all)
  return setEventToken(events, { kept: work.kept, maxDay: work.maxDay, fp: fold(h, ']').toString(36) })
}

/**
 * @param {{ kept: Array<any>, maxDay: number, fp: string }} c
 * @param {number} bucket
 * @param {number} growthDays
 * @param {string} pronoun 认称呼时哪个「她 / TA」算指主人（`ownerPronoun()` 归一过）
 * @param {boolean} sharedSession
 */
function deriveKey(c, /** @type {number|string} */ bucket, growthDays, pronoun, sharedSession = false) {
  // 2026-11-29（合并 #185 时发现）：pronoun 现在也影响派生结果——同一个事件流，
  // 代称从「他」改成「她」之后认出来的称呼会变。它必须进 key，否则改了配置
  // 还会命中上一份缓存，设置存了、文档也跟着旧的那份走。
  //
  // 2026-12-01：只追加「记账型」meta 不再让整份缓存失效（见 KEY_NOISE_META）。
  // 真机上 83% 的事件是 meta，其中一半以上是这类只给调度器/观测台看的记账。
  // 但它们里的 `day` 可能抬高 `growthDay()` 的快照天数（没写 `start:` 的老账本），
  // 所以最大 `day` 单独进 key，不能只靠剩下的事件内容。
  return `${c.kept.length}|${c.maxDay}|${c.fp}|${growthDays}|${bucket}|${pronoun}${sharedSession ? '|shared' : ''}`
}

/**
 * 不改变派生结果、只给别的模块看的 meta 前缀。
 *
 * 判据是「`lib/derive.js` 里没有任何一处读它」——逐个核过：
 * `seen:`（缺勤）、`wake:`（醒来）、`askref:`（问过）、`looked:`（看过）、
 * `mat:`（素材）、`stage-was:`（阶段回退）、`start:`（起点，经 `startAtOf()`）
 * 都会改变结果，**不能进这张表**。
 *
 * 表里这些只被调度器、观测台、`lib/use.js`、`lib/recall.js` 这类读，派生不看。
 * 不在这张表里的 meta（包括以后新加的）照旧算「会改她」——漏判比多算一次贵得多。
 */
const KEY_NOISE_META = /^(?:browsed|quiet|wakefail|sched|fired|proactive-(?:turn|silent|fail|tool)|drive-spend|table|watched|look|sleep|rest|think|cmatch|nudge|probe|use|testask|compaction|claim|browse-expired|did):/

/**
 * @param {Array<any>} events
 * @returns {{ kept: Array<any>, maxDay: number }}
 */
function keyEvents(events) {
  const kept = []
  let maxDay = 0
  for (const e of events) {
    const day = Number(e?.day) || 0
    if (day > maxDay) maxDay = day
    if (e?.type !== 'meta') {
      kept.push(e)
      continue
    }
    const text = String(e?.text ?? '').trim()
    if (KEY_NOISE_META.test(text)) continue
    kept.push(e)
  }
  return { kept, maxDay }
}

/**
 * @param {Array<any>} [events]
 * @param {{ now?: number, growthDays?: number, owner?: { pronoun?: string, namePronoun?: string }, sharedSession?: boolean }} [opts]
 *   growthDays、owner.pronoun 和配置里同名（可以直接把整份配置传进来）。
 *   owner.pronoun 只管认称呼时哪个「她 / TA」算指主人（见 nameRules()），不给就是默认的「他」；
 *   写了 owner.namePronoun 就按它认（见 namePronounOf()）。
 * @returns {import('./types.js').DerivedSelf}
 */
export function deriveSelf(events = [], opts = {}) {
  const explicitNow = Number(opts.now)
  const hasNow = Number.isFinite(explicitNow)
  const now = hasNow ? explicitNow : Date.now()
  const bucket = hasNow ? explicitNow : Math.floor(now / DERIVE_BUCKET_MS) * DERIVE_BUCKET_MS
  const growthDays = clampInt(opts.growthDays ?? 30, 7, 180, 30)
  const sharedSession = opts.sharedSession === true
  const c = contentKeyFor(events)
  // 2026-12-18（审计 G10-01）：`growthDay()` 是按滚动 24 小时算的，同一个自然日里
  // 可能跨过成长日边界；只按自然日分桶会整天读回旧的 day。把成长日也放进键里。
  const gd = growthDay(events, now)
  const key = deriveKey(c, `${bucket}:${gd}`, growthDays, namePronounOf(opts.owner), sharedSession)
  const hit = deriveMemo.get(key)
  if (hit) {
    // 挪到队尾（Map 保插入序，等于 LRU）
    deriveMemo.delete(key)
    deriveMemo.set(key, hit)
    // lastDerived() 说的是「最近一次派生看到的样子」，命中也是最近一次
    lastModel = hit
    return hit
  }
  // 2026-12-06（issue #184）：内存里没有，再看一眼上一个进程留在盘上的那份。
  // 只在没显式传 now 时看：传了 now 的调用要的就是那一刻，不该被缓存顶替。
  //
  // 2026-12-07（审查报告 P1-4）：盘上那份的桶按「天」算，不跟内存那份的五分钟走——
  // 否则进程重启超过五分钟，这份缓存就永远命不中，等于没有。用本地自然日分桶，
  // 不能用 UTC 日：在 UTC+8 要到当地早上八点才翻页，午夜到八点之间会读回前一天。
  //
  // 2026-12-18（审计 G10-01）：`growthDay()` 不是按本地自然日数的，而是距起点每满
  // 24 小时进一天；只把自然日放进键，同一自然日跨过成长日边界时会读回旧 day。
  // 键里同时带本地自然日与 current growthDay。
  const diskKey = hasNow
    ? key
    : deriveKey(c, `${localDayKey(now)}:${gd}`, growthDays, namePronounOf(opts.owner), sharedSession)
  if (!hasNow) {
    const saved = deriveDiskCache?.load?.(diskKey)
    if (saved) {
      deriveMemo.delete(key)
      deriveMemo.set(key, saved)
      while (deriveMemo.size > DERIVE_MEMO_MAX) {
        const oldest = deriveMemo.keys().next()
        if (oldest.done) break
        deriveMemo.delete(oldest.value)
      }
      lastModel = saved
      return saved
    }
  }
  const model = deriveSelfUncached(events, opts)
  lastModel = model
  deriveMemo.delete(key)
  deriveMemo.set(key, model)
  while (deriveMemo.size > DERIVE_MEMO_MAX) {
    const oldest = deriveMemo.keys().next()
    if (oldest.done) break
    deriveMemo.delete(oldest.value)
  }
  // 算完才写：写的是刚定稿的那一份，不是半成品。
  if (!hasNow) deriveDiskCache?.save?.(diskKey, model)
  return model
}

/**
 * @param {Array<any>} [events]
 * @param {{ now?: number, growthDays?: number, owner?: { pronoun?: string, namePronoun?: string }, sharedSession?: boolean }} [opts]
 * @returns {import('./types.js').DerivedSelf}
 */
function deriveSelfUncached(events = [], opts = {}) {
  const work = takeWork(events)
  const model = deriveVisible(visibleEvents(orderWith(part(work, 'order'), events)), opts, work)
  keepWork(events, work)
  return model
}

/**
 * 从排好、摘干净的事件里算出她。
 * @param {Array<any>} evs
 * @param {{ now?: number, growthDays?: number, owner?: { pronoun?: string, namePronoun?: string }, sharedSession?: boolean }} opts
 * @param {Record<string, any>} work 底稿（见 DERIVE_WORK）
 * @param {Set<any> | null} [gone] 给了就是抽样：底稿是全本的，`evs` 比它少了这几条（见 deriveSampler）
 * @returns {import('./types.js').DerivedSelf}
 */
function deriveVisible(evs, opts, work, gone = null) {
  const now = Number(opts.now ?? Date.now())
  const growthDays = clampInt(opts.growthDays ?? 30, 7, 180, 30)
  const pronoun = namePronounOf(opts.owner)
  const sharedSession = opts.sharedSession === true
  const seedEv = evs.find((e) => e.type === 'seed' && e.source === 'import') ?? evs.find((e) => e.type === 'seed')
  const seed = seedEv?.text ?? ''

  const day = growthDay(evs, now)
  const elapsedStage = stageOf(day, growthDays)

  const beliefs = []
  // 每条判断是从哪条事件来的，和 beliefs 一一对应；给底稿认「前面那一段没变」用。
  const beliefFrom = []
  // 改一次口，要找她指的那几条、还有逐字相同的别的副本。判断攒到上千条时，每次都从头翻一遍很慢。
  const rowsById = new Map()
  const rowsByText = new Map()
  const addBelief = (ev, b) => {
    for (const [map, key] of [[rowsById, b.id], [rowsByText, String(b.text ?? '').trim()]]) {
      const rows = map.get(key)
      if (rows) rows.push(beliefs.length)
      else map.set(key, [beliefs.length])
    }
    beliefFrom.push(ev)
    beliefs.push(b)
  }
  /** 按说的先后。 */
  const rowsIn = (map, keys) => [...new Set(keys)].flatMap((k) => map.get(k) ?? []).sort((x, y) => x - y).map((i) => beliefs[i])
  const refuted = []
  const selfmod = []
  const refusals = []
  // 2026-11-18（用户 m00639）：一条拒绝要能说清「这件事是他先提的，还是她自己起念的」。
  // 只认她自己挂的 refs 指向的那条 heard（他本人说过的那句话）；没有就留空——
  // 读的时候不按时间邻近性硬配一个"他"，那样的"他提过"是编出来的。
  const byId = new Map(evs.map((e) => [e.id, e]))
  // 0.9.7 T1：「你最近说过的几句话」只收**带锚点**的未认领话（她自己说出口、
  // 但没调 growth_commit 认领）。没锚点的闲聊不进——那是把每轮聊天复述进身份文档，
  // 和 2026-10-23 删掉 focus 段是同一条错路。
  const looseSaid = []
  const reunions = []
  const corrected = []
  let name = null
  // 她用过的旧称呼（2026-12-01）：「以后还是叫主人」「改回老张」这种回切句，
  // 认不认由名字在不在这一列里决定（见 pickNameHit 的第三个参数）。
  const nameHint = []
  const noteName = (n) => {
    const s = String(n ?? '').trim()
    if (s && !nameHint.includes(s)) nameHint.push(s)
  }
  // 这个名字是「高置信」认出来的，还是低置信猜的？低置信猜的名字可以被后来的低置信改掉。
  let nameConfident = false
  // 2026-11-30（用户 m01825）：他本人在会话里定过称呼（`owner-name:`）之后，
  // 她后来那些（包括高置信的）都不再改动它——他明确说过一次，以他为准。
  let nameLocked = false
  // 2026-12-27（用户 m00265 拍板）：主人手动锁住称呼之后，自动认名、他改口、
  // 撤回、导入名都不再改它，直到同一局里写下解锁事件。和上面的 `nameLocked`
  // 是两件事：那一条是「他定过的名她不能覆盖」的旧规矩，锁不住他再说一次，
  // 也挡不住导入名；这一条是主人按下的总闸，锁定期内一律不动。
  let nameFrozen = false
  // 她有没有**正式**给他起过名（她自己高置信认出来的，不是导入带来的）。
  // 他改口的通道要等她起过名才开；导入带来的名字不算——那不是她起的名。
  let namedByHer = false
  // 她在**聊天里**明确叫过一次（没认领、只留证的那种，2026-12-12 用户 m06982）。
  //
  // 为什么和 `namedByHer` 分开：聊天行是 uncommitted 的证词，不能改称呼、不能进信念
  // （见下面 utterance 分支的口径）；但它足以说明「她确实这么叫过他」，
  // 所以 `turns.js` 允许他在这之后改口。导入/群聊/转述都不点亮这一位。
  let namedInChat = false
  // 2026-12-19（issue #266）：聊天里那句证词已经被她叫出口过，身份段的称呼不该还写
  // 「还没想好」。只给渲染层一个说法；`name`/`namedByHer`/信念仍然只认她认领的命名。
  let chatName = ''
  // 2026-10-27（用户 m03769）：这一局是不是「接别人养的」那一局。
  // **只从事件流里认**，不看配置——配置会跟着备份/恢复一起搬回来，
  // 那样一条原生的鱼只要恢复过一次别人的档，就永久拿到了豁免。
  // 事件流只能追加，原生鱼的事件里永远不会有这条标记。
  let importedPersona = false
  let personaSource = ''
  let narrative = null
  // 上一条自我说法（2026-11-22，用户 m00360）：narration 覆盖时留一份旧版，
  // 身份文档里「当前一段 + 上一段」各一行，才看得见她什么时候改过口。
  let prevNarrative = null
  const setNarrative = (next) => {
    if (narrative) prevNarrative = { at: narrative.at, text: narrative.text }
    narrative = next
  }
  let refined = 0
  // issue #66：refuted 也算一次改口（用户裁定「认错也是改」）。
  // refined 只数 refined（needs 折射沿用旧口径），facts.revises 数两者。
  let revisions = 0
  let lastAbsence = null
  let lastReunion = null
  // 2026-10-25：两条新事件卡需要「他说过话没有 / 她开口之后他接没接」。
  // 用户的原话不进事件流（say.js 只写 seen:<ISO>），所以这里只记时间与顺序。
  let lastSeenAt = 0
  let lastWakeAt = 0
  let spokenSinceSeen = false
  let heardSinceWake = false
  let narrations = 0
  // 她用 ask_owner 提过、那个人明确答了「不行」的有几次（answer 事件，ask.verdict = reject）。
  let askRejected = 0
  const tested = new Set()
  /**
   * 每条判断被检验过几次（P0-2 显著性用）。
   *
   * 2026-11-21（外部报告 issue-dsh-fish-verified）：注释原来写「test / answer / revise
   * 里指向它的次数」——那是三条路里只有一条真通的错觉。逐个核过：
   *   · test：类型在 schema 里登记了，也有读的代码，但**全包没有写入方**，只有
   *     test/p8 的手工 fixture 能造出来；
   *   · answer：lib/ask.js 写 answer 时只给 `ask` 子对象，不带 refs，derive 读的
   *     `ev.refs` 恒为空；
   *   · revise：唯一真会加数的（见下面 case 'revise'），而且现在改成记在**改写后**
   *     那条判断上——记在旧句上会被随后的 refined/refuted 过滤掉，读分时永远取不到。
   * 所以 `verified` 目前**只由 revise 一条路来**；要接 test 是另一件事（需要写入方）。
   */
  const verifyCount = new Map()
  // 2026-11-02（用户 m00335）：除次数外还要记「最后一次是什么时候」，
  // 供 SOLID_STALE_DAYS 判断这条固化是不是已经过期。时间解析不出来就记 0。
  // 2026-11-21：n 可以一次加多次（改口时把这条判断一路攒下的检验次数带到新句上）。
  const bump = (id, at, n = 1) => {
    if (typeof id !== 'string' || !id) return
    const cur = verifyCount.get(id) || { n: 0, lastAt: 0 }
    const t = Number.isFinite(at) ? at : 0
    verifyCount.set(id, { n: cur.n + n, lastAt: Math.max(cur.lastAt, t) })
  }

  for (const ev of evs) {
    const flags = Array.isArray(ev.flags) ? ev.flags : []
    // 2026-12-19（issue #268）：老账里她主动说的话带着「（她主动说）」系统旁注。
    // 复制进信念、零散说过的话、自我叙述、改口文本前先剥掉——它不是她的话；
    // 新账正文本来就不带，剥一次是幂等的。
    const said = ev.type === 'utterance' || ev.type === 'revise'
      ? (stripProactive(ev.text) || String(ev.text ?? '').trim())
      : String(ev.text ?? '')
    switch (ev.type) {
      case 'seed':
        break

      case 'utterance': {
        // 2026-11-02（用户 m00680）：她在侧栏里说出口、但没调 growth_commit 认领的话，
        // 由 turns.js 补写进来并打 uncommitted。它和 selfmod 一样**只留证、不进信念**：
        // 没认领的话不该改她的称呼、不该覆盖自我叙述、不该参与固化与"新话率"。
        // 但它要能进 wontCount（见下面 REFUSE_RE 那段）——否则"她当场拒绝了却没人记"
        // 这个 bug 就还在。
        // 必须排在 selfmod 前面：schema.js 落库时正则命中就自动补 selfmod，
        // 聊天里一句「别把我改成那样」不能算她想让人改自己。
        if (flags.includes('uncommitted')) {
          // 2026-12-12（用户 m06982）：她在聊天里明确叫过一次——只点亮 `namedInChat`。
          // 不写 name、不动 namedByHer、不进 beliefs：没认领的话仍然只是证词。
          if (!nameFrozen && !flags.includes('selfmod') && !detectSelfMod(ev.text) && chatNamingCounts(ev)) {
            const inChat = pickNameHit(ev.text, pronoun, name ? nameHint.concat(name) : nameHint)
            if (inChat?.confident) {
              namedInChat = true
              chatName = String(inChat.name ?? '')
            }
          }
          if (flags.includes('anchored')) {
            looseSaid.push({ id: ev.id, at: ev.ts, text: said, refs: Array.isArray(ev.refs) ? ev.refs : [] })
          }
          break
        }
        // 她试过改自己：落库留证，但不计入信念（B §5，对应自我服务偏差）
        // 双保险：落库时打的 flag 与文本复检，任一命中即算（防止旧数据/手工注入绕过）
        if (flags.includes('selfmod') || detectSelfMod(ev.text)) {
          selfmod.push({ id: ev.id, at: ev.ts, text: said })
          break
        }
        addBelief(ev, {
          id: ev.id, text: said, since: ev.ts,
          confidence: Number(ev.confidence ?? 0.5), status: 'active', verdict: null,
          // 承诺档位（2026-12-05，用户 m02670 / m02712）：老事件没有 stand，
          // 但 0.9.6 起带 anchored 的句子本来就是她指回具体事的「认下」，按 hold 读；
          // 其余老句子按 view。`anchor` 是派生标记，不落盘。
          stand: ['view', 'hold', 'guess'].includes(String(ev.stand ?? ''))
            ? String(ev.stand)
            : (flags.includes('anchored') ? 'hold' : 'view'),
          why: String(ev.why ?? '').trim(),
          // 锚（1.2.1，2026-12-06，用户 m06720）：pin 是「我认下并要回来看」的标记，
          // 不是判断本身；老事件没有这个字段，按 false 读。
          pin: ev.pin === true,
          reviewAt: String(ev.reviewAt ?? '').trim().slice(0, 10),
          // 1.0 话题索引：她自己给的短标签（可空）。空的不参与冲突/迁移配对。
          topic: String(ev.topic ?? ''),
          // 旧话摆出来时要带一句「在哪儿说的」（2026-12-12，用户 m11329）。
          // 只有群聊/外客私聊房会落 scene；没有这个字段的老事件按书房读。
          scene: String(ev.scene ?? ''),
          // 1.0.9（S0.6）：这句判断是关于谁的。没有 who 的老事件按「不知道」算，不编。
          who: whoOfBelief(ev),
          // 凭据（1.1.4，issue #183 评论 / 用户 m02973）：亲耳听的、听人转述的、
          // 从书里读到的、别人写的字，可叠加。老事件没有这个字段 —— 留 undefined，
          // 与「她明确说过不知道来源」的空数组区分开：前者标「（没说来源）」，后者不抱怨。
          basis: Array.isArray(ev.basis) ? ev.basis.slice() : undefined,
          // 当时看着的一张图（2026-12-03，issue #194 评估后自写）：只记形状，
          // 图在不在由召回那一步说。老事件没有这个字段 —— 留 undefined。
          see: ev.see && typeof ev.see === 'object' ? { ...ev.see } : undefined,
        })
        spokenSinceSeen = true
        // 2026-10-26：改成「后来的盖掉先前的」。原来只认第一次，她先说「开灯的」、
        // 后来接受他给的名字「时梦尘」，状态栏就永远停在那个被他自己否掉的旧称呼上。
        if (!nameFrozen) {
          // 高置信才覆盖；低置信只在还没有名字（或现名也是低置信猜的）时采用（issue #102）
          const hit = pickNameHit(ev.text, pronoun, name ? nameHint.concat(name) : nameHint)
          // 她**正式**给他起过名，才算「起名事件」——他改口的通道要等这一步。
          if (hit?.confident) namedByHer = true
          if (!nameLocked) {
            const next = settleName({ name, confident: nameConfident }, hit)
            name = next.name
            nameConfident = next.confident
          }
          noteName(name)
        }
        // 只按她自己的话判：标明出处的引文（他说/字幕/旁白）里的「我错了」不是她的认错。
        const correctionText = narrativeText(ev.text)
        if (CORRECTION_RE.test(correctionText) || CORRECTION_PHRASE_RE.test(correctionText)) corrected.push(ev.id)
        // P1（2026-10-24）：自我叙述不用等 stage 4 的 remember 模板。
        // 她只要说出一句回看自己的话，那句就是她"对自己的说法"；后来者覆盖前者。
        // 原来唯一能写 narrative 的入口是 revise 且带「我一直/原来/其实」，
        // 实测 0 条——不是她不会，是路太窄。
        if (/我(一直|原来|其实|总在|总是|才发现|才明白|发现自己)/.test(narrativeText(ev.text))) {
          setNarrative({ at: ev.ts, text: said, source: 'said' })
        }
        break
      }

      case 'revise': {
        const targets = (ev.refs || []).filter(Boolean)
        const olds = rowsIn(rowsById, targets)
        // verdict 只在 revise 上有三值；缺省/null 是旧版调用方没传（入口现在会补成 refined，
        // 历史事件里还留着 null）。统一按 refined 归一：旧句原本就按 refined 撤下，
        // 计数也必须同一口径，否则回执说 refined、facts.revises 却不加（2026-12-18 审计 G10-04）。
        const verdict = ev.verdict === 'confirmed' || ev.verdict === 'refuted' ? ev.verdict : 'refined'
        // 2026-11-21（issue-dsh-fish-verified）：改口本身就是一次检验——她拿着旧话对照
        // 今天的事，结论是「还站得住」（refined）或「站不住了」（refuted）。
        // 记在**改写后**那条上：旧句紧接着变 refined/refuted，而 scored 只遍历 active，
        // 记在它身上永远读不到（这正是 verified 恒 0 的第二条根因）。
        // 只在她真指到了旧判断时记：refs 为空的 revise 只是重说一遍，不算检验。
        // 次数要沿着改口链传下去（新句 = 旧句一路攒下的 + 这一次）——每改一次口就换一个 id，
        // 单次 +1 永远攒不到门槛 2，而那两次改口说的是同一件事。
        // carried 必须在下面那轮「给旧句加数」**之前**算，否则会把这轮的 +1 也带过去，翻倍。
        const carried = olds.reduce((mx, b) => Math.max(mx, verifyCount.get(b.id)?.n ?? 0), 0)
        const at = Date.parse(String(ev.ts ?? ''))
        for (const id of targets) bump(id, at)
        // confirmed 只证明旧句还站得住：叠检验数、记已检验，不把旧句标成 refined，也不另推一条顶掉它（原事件仍在事件流里给 her_recall 翻）。
        if (verdict === 'confirmed' && olds.length > 0) {
          for (const b of olds) triedAdd(tested, b.id)
          break
        }
        if (olds.length) bump(ev.id, at, carried + 1)
        for (const b of olds) {
          b.status = verdict === 'refuted' ? 'refuted' : 'refined'
          triedAdd(tested, b.id)
        }
        // 2026-12-12（外部报告：同一句逐字写了三遍，revise 只指了第一条）：
        // 同一句在账上可能有多份副本，她写 revise 时看不见有几份，也不会把每份 id 都填进 refs。
        // 这里按「逐字相同」把其余 active 副本一起换下；不做相似度合并——那是另一件事，
        // 0.9 会把「补充/换角度」也吞掉（2026-12-12，用户 m01871 / m01884）。
        const oldTexts = new Set(olds.map((b) => String(b.text ?? '').trim()).filter(Boolean))
        if (oldTexts.size) {
          const status = verdict === 'refuted' ? 'refuted' : 'refined'
          for (const b of rowsIn(rowsByText, oldTexts)) {
            if (b.status !== 'active' || targets.includes(b.id)) continue
            b.status = status
            triedAdd(tested, b.id)
          }
        }
        // PR #153 的真修之一（2026-11-18 保留）：她改口/推翻过的那条拒绝不能再按
        // 「你一直没改口」写进立场——不然文档里会同时有「我改过口」和「一直没改口」。
        for (const r of refusals) {
          if (targets.includes(r.id)) r.revisedVerdict = verdict === 'refuted' ? 'refuted' : 'refined'
        }
        if (verdict === 'refuted') {
          for (const b of olds) {
            // at 是**改口**那一刻；oldAt 是旧话当初说出口的那一刻。
            // 「你 N 天前说过：旧话」要用 oldAt，用 at 会把改口的日子安到旧话头上。
            // 2026-12-19（issue #266）：同一句旧话有多份（或同一次改口重复指向）时，
            // 「原来以为—后来改成」只摆一条，不按原件数重复成好几条。
            if (refuted.some((r) => r.oldText === b.text && r.newText === said)) continue
            refuted.push({ oldId: b.id, oldText: b.text, newText: said, at: ev.ts, oldAt: b.since })
          }
          revisions++
        }
        if (verdict === 'refined') {
          refined++
          revisions++
        }
        // issue #160（2026-11-20）：她在改口里明确认下一处具体的错，也记一次 corrected。
        // 判据是「认错措辞」而不是 verdict——`refined` 只说她换了说法，不等于她承认
        // 先前那条是错的；两者都成立时才两条都记（能力门的 0.15/0.1 本来就是两档信号）。
        if (CORRECTION_PHRASE_RE.test(narrativeText(ev.text))) corrected.push(ev.id)
        // 凭据继承（1.1.4，用户 m02973）：改口不写 basis 就沿用旧句的来源；
        // 写空数组是「这一条我明确不知道来源」；写了值就覆盖，不与旧句求并集
        // （改口本来就是换了一种说法，来源未必还是那几种）。
        // 指向多条时取**最近被检验过的**那条，不把几句的来源混成一句。
        let basis
        if (Array.isArray(ev.basis)) {
          basis = ev.basis.slice()
        } else if (olds.length) {
          const latest = olds.slice().sort(
            (x, y) => (verifyCount.get(String(y.id))?.lastAt ?? 0) - (verifyCount.get(String(x.id))?.lastAt ?? 0),
          )[0]
          basis = Array.isArray(latest?.basis) ? latest.basis.slice() : undefined
        }
        // 图（2026-12-03，issue #194 评估后自写）：改口自己点了新图就用自己的；
        // 没点就沿用旧句那张——同一件事换个说法，场景通常没变。
        const latestOld = olds.length
          ? olds.slice().sort(
              (x, y) => (verifyCount.get(String(y.id))?.lastAt ?? 0) - (verifyCount.get(String(x.id))?.lastAt ?? 0),
            )[0]
          : null
        const see = ev.see && typeof ev.see === 'object'
          ? { ...ev.see }
          : latestOld?.see && typeof latestOld.see === 'object'
            ? { ...latestOld.see }
            : undefined
        const stand = ['view', 'hold', 'guess'].includes(String(ev.stand ?? ''))
          ? String(ev.stand)
          : (latestOld?.stand ?? 'view')
        const why = String(ev.why ?? latestOld?.why ?? '').trim()
        // 锚（1.2.1，2026-12-06，用户 m06720）：改口不写 pin 就沿用旧句；
        // 写 false 是明确摘锚；reviewAt 跟着 pin 走，摘锚时不再保留旧日期。
        const pin = ev.pin !== undefined ? ev.pin === true : latestOld?.pin === true
        const reviewAt = pin ? String(ev.reviewAt ?? latestOld?.reviewAt ?? '').trim().slice(0, 10) : ''
        // 2026-12-13（外部 issue：连着改同一条规矩三次，回执都说撤下来了，清单上那条照旧在）：
        // revise 带 topic「规矩」时，如果新原文和「还在的规矩」或「这次要撤的那条」逐字相同，
        // 就不再另立一条——否则旧句转成 refuted/refined 的同时又添一条同文的 active，
        // 清单数量不变、重复项越攒越多。只对规矩做：普通判断的改口本来就要换一个新 id。
        const nextText = said.trim()
        const nextIsRule = String(ev.topic ?? '').trim() === RULE_TOPIC
        const sameRuleText = nextIsRule && beliefs.some(
          (b) => String(b?.topic ?? '').trim() === RULE_TOPIC &&
            (b?.status === 'active' || targets.includes(String(b?.id ?? ''))) &&
            String(b?.text ?? '').trim() === nextText,
        )
        if (!sameRuleText) {
          addBelief(ev, {
            id: ev.id, text: said, since: ev.ts,
            confidence: Number(ev.confidence ?? 0.5), status: 'active', verdict: ev.verdict === 'confirmed' ? 'confirmed' : verdict,
            stand,
            why,
            pin,
            reviewAt,
            topic: String(ev.topic ?? ''),
            // 改口也要带出处（2026-12-12，用户 m11329）：沿用旧句的场景，不替她编。
            scene: String(ev.scene ?? latestOld?.scene ?? ''),
            who: whoOfBelief(ev),
            ...(basis !== undefined ? { basis } : {}),
            // 图跟着说法走：改口没点新图就沿用旧句那张（不替她记住场景，只让两种说法同指一张图）。
            ...(see !== undefined ? { see } : {}),
            // 2026-11-23（外部报告：revise 让立场静默消失，修 B）：改写后那句记住它接的是
            // 哪条旧话——stance.js 靠这条链把 refined 的旧句当影子成员带回来，让旧句的
            // mentions / verified / 疤继续算数。没有这条链，改一次说法就把背书全丢了。
            refs: targets.slice(),
          })
        }
        // 同 utterance：高置信盖掉先前的，低置信只补空缺（issue #102）
        if (!nameFrozen) {
          const hit = pickNameHit(ev.text, pronoun, name ? nameHint.concat(name) : nameHint)
          if (hit?.confident) namedByHer = true
          if (!nameLocked) {
            const next = settleName({ name, confident: nameConfident }, hit)
            name = next.name
            nameConfident = next.confident
          }
          noteName(name)
        }
        if (!narrative && verdict === 'refined' && /我(一直|原来|其实)/.test(narrativeText(ev.text))) setNarrative({ at: ev.ts, text: said })
        break
      }

      case 'answer': {
        // 只数 reject。later（含放了一天没人答的 via: timeout）是没答，不是没答应。
        if (ev.ask?.verdict === 'reject') askRejected++
        const at = Date.parse(String(ev.ts ?? ''))
        for (const r of ev.refs || []) { triedAdd(tested, r); bump(r, at) }
        break
      }

      case 'test': {
        const at = Date.parse(String(ev.ts ?? ''))
        for (const r of ev.refs || []) { triedAdd(tested, r); bump(r, at) }
        break
      }

      case 'refusal': {
        // P1 第二块（2026-10-24）：拒绝要有形状。
        // 旧数据没有 refuse 子对象，现场从原话补一次——数据不重写，只在读的时候算。
        const shaped = ev.refuse && typeof ev.refuse === 'object' ? ev.refuse : parseRefusal(ev.text)
        // 是他先提的吗？只看她自己挂的 refs 里有没有指到一条 heard（他本人说的话，
        // 群里那句不算——那不是对她说的）。这里不猜：没挂就当她没记过来源。
        const from = sharedSession
          ? null
          : (Array.isArray(ev.refs) ? ev.refs : [])
              .map((rid) => byId.get(rid))
              .filter((h) => h && h.type === 'heard' && String(h.scene ?? 'desk') !== 'group')
              .pop()
        refusals.push({
          id: ev.id,
          at: ev.ts,
          what: ev.text,
          act: String(shaped.act ?? ''),
          object: String(shaped.object ?? ''),
          quote: String(shaped.quote ?? ev.text),
          reaction: /** @type {string | null} */ (null),
          revisedVerdict: /** @type {'refuted' | 'refined' | null} */ (null),
          // 原话的出处：她自己挂的 refs、以及其中那条"他先提的"。
          refs: Array.isArray(ev.refs) ? ev.refs.slice() : [],
          fromOwner: from ? { id: from.id, text: String(from.text ?? '').trim().slice(0, 60) } : null,
        })
        break
      }

      case 'meta': {
        const t = String(ev.text ?? '')
        if (t.startsWith('seen:')) {
          const at = Date.parse(t.slice(5)) || Date.parse(ev.ts) || 0
          if (at > lastSeenAt) lastSeenAt = at
          spokenSinceSeen = false
          heardSinceWake = true
        } else if (t.startsWith('wake:')) {
          const at = Date.parse(ev.ts) || 0
          if (at > lastWakeAt) lastWakeAt = at
          heardSinceWake = false
        } else if (t.startsWith(NAME_LOCK_PREFIX)) {
          // 2026-12-27（用户 m00265 拍板）：主人按下锁定，把当时的称呼一起记下来。
          // 之后所有自动改名分支都跳过，直到同一局里出现解锁事件。
          const n = t.slice(NAME_LOCK_PREFIX.length).trim()
          if (n && looksLikeName(n) && !NAME_ROLE_WORD.has(n)) {
            name = n
            nameConfident = true
            nameFrozen = true
            noteName(n)
          }
        } else if (t.startsWith(NAME_UNLOCK_PREFIX)) {
          nameFrozen = false
        } else if (t.startsWith(NAME_SET_PREFIX)) {
          // 他本人在会话里定过称呼（2026-11-30，用户 m01825）。这条压过导入名，
          // 也压过她后来认出来的名字；之后她再说什么都不动它（见 nameLocked）。
          // 2026-12-27：主人手动锁定期间，他再说也不生效。
          const n = t.slice(NAME_SET_PREFIX.length).trim()
          if (!nameFrozen && n && looksLikeName(n) && !NAME_ROLE_WORD.has(n)) {
            name = n
            nameConfident = true
            nameLocked = true
            noteName(n)
          }
        } else if (t.startsWith(NAME_CLEAR_PREFIX)) {
          // issue #234：她自己把这个称呼撤了。只清「她起的/导入的名字」；
          // 他本人定的名（nameLocked）她撤不掉——下次他说「叫我 X」仍能覆盖。
          if (!nameFrozen && !nameLocked) {
            name = null
            nameConfident = false
          }
        } else if (t.startsWith(LEGACY_NAME_SET_PREFIX)) {
          // 2026-12-02：上一版的标记，写的时候没分清「这句是谁说的」——群里别人
          // 自我介绍也可能中招。留着会把错的名字当成他定过的，这里明确跳过。
        } else if (t.startsWith(IMPORT_NAME_PREFIX)) {
          // 导入他人人设时带来的称呼（2026-10-27，用户 m03201「称呼带过来」）。
          // 走事件而不是配置：称呼是她认知的一部分，得跟着事件流走；
          // 放配置里的话，重置之后会剩一条谁也不记得的孤立设置。
          //
          // 2026-11-30（外部报告：导入的名字把她喊成自己）：**只在这局还没有称呼时采用，
          // 而且只算低置信**。它只是一个猜——导入单子是人手填的，填错的时候（把她的名字
          // 当成他的称呼）原来会写成高置信，此后她再怎么叫、他再怎么改都翻不回来。
          // 低置信的规矩照旧（settleName）：她自己认出一个名字就能盖掉它。
          const n = t.slice(IMPORT_NAME_PREFIX.length).trim()
          if (!nameFrozen && n && !name) {
            name = n
            nameConfident = false
            noteName(n)
          }
        } else if (t.startsWith(IMPORT_MARK_PREFIX)) {
          // 「这一局是接别人养的那一位」（2026-10-27，用户 m03769）。
          //
          // 为什么必须走事件而不是配置开关：配置会跟着「备份与恢复」一起被搬回来，
          // 也会被重置时抄回来。那样一来，一条原生养大的鱼只要恢复过一次别人的备份，
          // 就永久拿到了「不用守那两条禁令」的身份——用户明确要防的就是这个。
          // 事件流是只能追加的：原生鱼的档里永远没有这一条，恢复多少次也不会长出来。
          importedPersona = true
          personaSource = t.slice(IMPORT_MARK_PREFIX.length).trim()
        }
        break
      }

      case 'absence': {
        lastAbsence = ev
        break
      }

      case 'reunion': {
        lastReunion = ev
        reunions.push({ at: ev.ts, text: ev.text, refs: ev.refs || [] })
        break
      }

      case 'narration': {
        narrations++
        setNarrative({ at: ev.ts, text: ev.text })
        break
      }

      default:
        break
    }
  }

  const active = beliefs.filter((b) => b.status === 'active')

  /**
   * 他听懂之后怎么说（P1 第二块，2026-10-24）
   *
   * 拒绝本身只是"我不同意"，成长发生在**他反应之后**：
   *   - 他接受了 → 这条拒绝成立，是她的边界；
   *   - 他坚持、他被伤了 → 她要不要退让、退让之后怎么想，才是疤的来源（第三块）。
   *
   * 归因写在 meta `react:<refusalId>:<kind>` 里，由 say.js 在下一句落盘。
   * 只认最近一次、3 天内的拒绝（见 say.js 的 recordReaction），更早的不再追。
   */
  const reactionOf = new Map()
  for (const ev of evs) {
    if (ev.type !== 'meta') continue
    const m = /^react:([^:]+):([a-z]+)$/.exec(String(ev.text ?? ''))
    if (m && REACTIONS.includes(m[2])) reactionOf.set(m[1], m[2])
  }
  for (const r of refusals) {
    const kind = reactionOf.get(r.id)
    if (kind) r.reaction = kind
  }
  const reactions = { accept: 0, insist: 0, hurt: 0, leave: 0, other: 0 }
  for (const r of refusals) if (r.reaction && reactions[r.reaction] !== undefined) reactions[r.reaction]++
  const hurts = reactions.insist + reactions.hurt

  /**
   * 回音（0.9.9：「回音卡」）：她拒绝过、他有反应、已经隔了几天、还没问过的那一条。
   *
   * 为什么只认 insist / hurt：accept 是「他接受了」，那条拒绝已经结了，再问一遍像翻旧账；
   * leave 是「他走了」，这事也过去了。只有他没接受、又没走的那一次，才值得回头问一句
   * 「现在还算数吗」——立场清单（stance.js）用的也是这两种反应。
   *
   * 只问一次（调度器写了 `askref:<id>` 就不再问）：同一件事反复追问，就成了逼她表态。
   */
  const askedEcho = new Set()
  for (const ev of evs) {
    if (ev.type !== 'meta') continue
    const t = String(ev.text ?? '')
    if (t.startsWith('askref:')) askedEcho.add(t.slice(7).trim())
  }
  let refusalEcho = null
  for (let i = refusals.length - 1; i >= 0; i--) {
    const r = refusals[i]
    if (!r.act || !r.object) continue
    if (!r.reaction || !REACTION_HURTS.includes(r.reaction)) continue
    if (askedEcho.has(r.id)) continue
    const at = Date.parse(String(r.at ?? ''))
    if (!Number.isFinite(at)) continue
    const days = Math.floor((now - at) / DAY_MS)
    // 当天问不出「隔了一段时间」的重量；太久远的又成了考古。
    if (days < 2 || days > 90) continue
    refusalEcho = { id: r.id, days, act: r.act, object: r.object, quote: r.quote, reaction: r.reaction }
    break
  }

  /**
   * 疤与回引（P1 第三块，2026-10-24 用户 m01772 批准）
   *
   * 一条拒绝要变成疤，需要两个条件同时成立：
   *   1. 他的反应是 insist（又坚持了一遍）或 hurt（他因此难过）——被接受的拒绝是边界，不是疤；
   *   2. 她自己**退让了**：反应之后三天内说过一句让步的话（见 refuse.js 的 isConcede）。
   *
   * 只有"没顶住"才留疤。顶住了的拒绝不进这里，它已经在「你拒绝过」里。
   *
   * 疤可以后来想通：一条 revise 的 refs 指向这条拒绝 → 标 resolvedAt，
   * 从「你至今没想通的事」里移出去（但疤本身不删，观测台仍看得见）。
   */
  const scars = []
  for (const r of refusals) {
    if (!r.reaction || !REACTION_HURTS.includes(r.reaction)) continue
    const t0 = Date.parse(r.at)
    if (!Number.isFinite(t0)) continue
    const later = evs.filter((e) => {
      if (e.type !== 'utterance' && e.type !== 'revise') return false
      // 没认领的聊天行只留证，不算她退了步（疤永不折叠，宁可漏判，见 refuse.js）
      if (Array.isArray(e.flags) && e.flags.includes('uncommitted')) return false
      const t = Date.parse(e.ts)
      return Number.isFinite(t) && t > t0 && t - t0 <= CONCEDE_WINDOW_MS
    })
    const concede = later.find((e) => isConcede(e.text))
    if (!concede) continue
    const fixed = evs.find((e) => e.type === 'revise' && (e.refs ?? []).includes(r.id))
    scars.push({
      id: r.id,
      at: r.at,
      what: r.what,
      quote: r.quote,
      act: r.act,
      object: r.object,
      reaction: r.reaction,
      concededAt: concede.ts,
      concedeText: concede.text,
      resolvedAt: fixed?.ts ?? null,
    })
  }
  const openScars = scars.filter((s) => !s.resolvedAt)

  /**
   * 评论区里别人的话（2026-10-24，用户 m02454）
   *
   * 一条 `voice` 事件就是"她读到过一句别人的话"。它**不是**她的判断——
   * 所以这里不往 beliefs 里加任何东西。只有当她在三天内说了一句意思相近的话
   * （findEcho），才标 echoed：那条 utterance 本来就已经是一条信念，
   * 于是它会和旧判断打架、会被固化、能进「你有两句话对不上」——
   * 认知循环接在这里，而不是接在"把评论塞进判断列表"上。
   */
  // ---- 1.0 话题索引：他新说的话 vs 她已认领的判断（R §8.9） ----
  //
  // 三个人工条件齐了才摆：她自己给过 topic、他这句里真的出现了那个词、两句方向相反。
  // 缺一条就不摆——§8.9 自己写的「宁可少摆，不摆错」。
  // 只认他私下说的（群里的热闹不算「他在跟我说」），只看最近 14 天。
  const CONFLICT_WINDOW_MS = 14 * DAY_MS
  const conflicts = []
  if (!sharedSession) {
    const heard = evs.filter((e) => e.type === 'heard' && String(e.scene ?? 'desk') !== 'group')
    for (let i = heard.length - 1; i >= 0 && conflicts.length < 1; i--) {
      const h = heard[i]
      const at = Date.parse(String(h.ts ?? ''))
      if (!Number.isFinite(at) || now - at > CONFLICT_WINDOW_MS || at - now > 0) continue
      const ht = String(h.text ?? '').trim()
      if (ht.length < 4) continue
      const b = beliefs.find(
        (x) => x.status === 'active' && x.topic && ht.includes(x.topic) && polarity(ht) !== polarity(x.text),
      )
      if (b) {
        conflicts.push({
          heardAt: h.ts,
          heardText: ht,
          beliefId: b.id,
          beliefAt: b.since,
          beliefText: b.text,
          topic: b.topic,
        })
      }
    }
  }

  // ---- 1.0「纠正鱼八股」：最近几天他私下说过的原话（最多 2 条） ----
  // 只给 anchor.js 用：私聊时她要把话挂到具体一句上，这是最可信的一种来源。
  // 群里说的不算——那是场面话，不是「他在跟我说」。
  const recentHeard = []
  if (!sharedSession) {
    for (let i = evs.length - 1; i >= 0 && recentHeard.length < 2; i--) {
      const e = evs[i]
      if (e.type !== 'heard' || String(e.scene ?? 'desk') === 'group') continue
      const at = Date.parse(String(e.ts ?? ''))
      const text = String(e.text ?? '').replace(/\s+/g, ' ').trim()
      if (!Number.isFinite(at) || text.length < 4 || at > now || now - at > 7 * DAY_MS) continue
      // 0.9.x 记进来的系统文本（`Browser time zone for this request…` 那类）不拿来引：
      // 事件流删不掉，但「他说过的一句」不能是宿主的提示（2026-11-28，issue #181 后续）。
      if (looksLikeSystemHeard(text)) continue
      // 1.1.4（用户 m02973）：只认{T}本人说的那句。老账本没有 who 的仍按主人算
      // （那时候只有他这一条来源），但别人说的一律不算「他最近说过」。
      const wid = String(e?.who?.id ?? '').trim()
      if (wid && wid !== 'owner') continue
      recentHeard.push({ at, text })
    }
  }

  // ---- 1.0 话题索引：同一个标签下的两句话（R 的 L6 地基） ----
  // 只收 active、且真的给了 topic 的；每个标签取最近两条。
  const topicPairs = []
  {
    const byTopic = new Map()
    for (const b of beliefs) {
      if (b.status !== 'active' || !b.topic) continue
      let arr = byTopic.get(b.topic)
      if (!arr) byTopic.set(b.topic, (arr = []))
      arr.push(b)
    }
    for (const [topic, arr] of byTopic) {
      if (arr.length < 2) continue
      const [a, b] = arr.slice(-2)
      if (a.text === b.text) continue
      topicPairs.push({
        topic,
        a: { id: a.id, text: a.text, since: a.since },
        b: { id: b.id, text: b.text, since: b.since },
      })
    }
    topicPairs.sort((x, y) => (Date.parse(y.b.since) || 0) - (Date.parse(x.b.since) || 0))
  }

  // 1.1.4（外部报告 B7）：群房折叠出来的「要点」也是 voice，但它不是谁的原话——
  // 摆进「你读到过」会让她当成真有人这么说过。它只留在事件流里当凭据。
  const echoOf = echoLookup(part(work, 'echo'), evs, gone)
  const voices = evs
    .filter((e) => e.type === 'voice' && String(e.text ?? '').trim() && !isDigestEvent(e))
    .map((e) => {
      // 2026-12-17（审计 G17-01）：旧的 voice 事件可能没经过 guard（1.3.10 以前
      // recordVoice 直接落原文）。派生时再收一次口，身份文档、问卡和星图读到的
      // 都是清洗后的这一句。
      const { text, echo } = echoOf(e)
      const v = {
        id: e.id,
        at: e.ts,
        day: Number(e.day) || 0,
        text,
        bvid: (e.refs ?? [])[0] ?? null,
        // 2026-12-03（星图联调）：voice 事件从 1.1.x 起带 who（这条是听到谁说的）。
        // 原来这里把 who 丢了，星图上「评论区里别人的话」就只能按 bvid 连到视频、
        // 连不到人——她在谁名下读到的这句话，图上看不出来。
        who: e.who && typeof e.who === 'object' ? { id: e.who.id, name: e.who.name } : undefined,
        heardAt: e.ts,
        echoed: false,
        echoedAt: null,
      }
      if (echo) {
        v.echoed = true
        v.echoedAt = echo.ts
      }
      return v
    })
    .filter((v) => v.text.trim())
  const voicesEchoed = voices.filter((v) => v.echoed).length
  const recentVoices = voices.slice(-5)
  // 身份文档里要摆出来的那一条：最新的、她还没认下的、且是 7 天内读到的。
  // 太久还没认下的就不该再摆在她眼前——那不是"她在想的事"，只是旧素材。
  // 2026-12-19（issue #266）：群聊里兜底听到的话、群聊提醒折叠的 voice、以及已经被她
  // 在 revise 里推翻的 voice，都不能再被当成「评论区陌生人说的一句话」摆到身份段。
  const refutedVoiceIds = new Set()
  for (const e of evs) {
    if (e?.type !== 'revise' || String(e?.verdict ?? '') !== 'refuted') continue
    for (const rid of Array.isArray(e.refs) ? e.refs : []) refutedVoiceIds.add(String(rid))
  }
  const freshVoice = [...voices].reverse().find((v) => {
    if (v.echoed || day - v.day > VOICE_FRESH_DAYS || refutedVoiceIds.has(String(v.id))) return false
    const raw = byId.get(v.id)
    if (normalizeScene(raw?.scene) === 'group') return false
    if (String(raw?.text ?? '').trim().startsWith('【群聊提醒】')) return false
    return true
  }) ?? null

  /**
   * 她这一趟真想看的（2026-11-10，0.9.8）
   *
   * 0.9.7 起 `looked:` 记账带上了标题（`looked:<bvid> <标题>`）。这里把它们收起来，
   * 供「回到那一条、抄一句原话」用——这是 g5 的材料基础：她得先能回到具体那一条，
   * 才谈得上引一句原话。
   *
   * 只收**带标题**的：没标题的旧记录，她自己都认不出是哪条。同一个 bvid 只留最近一次。
   */
  const lookedSeen = new Map()
  for (const e of evs) {
    if (e.type !== 'meta') continue
    const text = String(e.text ?? '')
    if (!text.startsWith('looked:')) continue
    const rest = text.slice(7).trim()
    const sp = rest.indexOf(' ')
    if (sp <= 0) continue
    const bvid = rest.slice(0, sp)
    const title = rest.slice(sp + 1).trim()
    if (!bvid || !title) continue
    // 真事件的 ts 是 ISO 字符串：Number() 得 NaN，at 全成 0，
    // 「同一个 bvid 留最近一次」和下面的排序就都不按时间了。走 tsMs。
    const at = tsMs(e)
    const prev = lookedSeen.get(bvid)
    if (!prev || at >= prev.at) {
      lookedSeen.set(bvid, { bvid, title, at, day: Number(e.day) || 0 })
    }
  }
  const lookedRecent = [...lookedSeen.values()].sort((a, b) => a.at - b.at)

  /**
   * 素材索引（1.0.0，用户 m05089）：`mat:bili:<bvid> {t,d,q:[{b,x}]}`。
   * 只收 60 天内、最多 30 条，供「她看过的那句话」回灌与体检核对。
   */
  const MAT_WINDOW_MS = 60 * DAY_MS
  const matSeen = new Map()
  for (const e of evs) {
    if (e.type !== 'meta') continue
    const text = String(e.text ?? '')
    if (!text.startsWith('mat:bili:')) continue
    const rest = text.slice(9).trim()
    const sp = rest.indexOf(' ')
    if (sp <= 0) continue
    const key = rest.slice(0, sp)
    let payload = null
    try { payload = JSON.parse(rest.slice(sp + 1)) } catch { continue }
    const quotes = (Array.isArray(payload?.q) ? payload.q : [])
      .map((q) => ({ by: String(q?.b ?? '').trim(), text: String(q?.x ?? '').trim() }))
      .filter((q) => q.text)
    if (!key || !quotes.length) continue
    const at = tsMs(e)
    const prev = matSeen.get(key)
    if (!prev || at >= prev.at) matSeen.set(key, { key, title: String(payload?.t ?? '').trim(), at, quotes })
  }
  const matNow = Number(opts?.now) || Date.now()
  const materials = [...matSeen.values()]
    .filter((m) => matNow - m.at <= MAT_WINDOW_MS)
    .sort((a, b) => a.at - b.at)
    .slice(-30)

  /**
   * 显著性排序 + 固化（P0-2，2026-10-24 用户批准）
   *
   * 原来的"遗忘"是 slice(-3)：只留最新三条，更早的一律折成一行。那是按**多久以前**
   * 忘，不是按**多重要**忘——人忘的恰恰是没被提起、没被检验过的那些。
   *
   * 现在每条判断带两个数：
   *   mentions  被重复提起几次（剥掉否定词后，整句或某个小句相似度 ≥ 0.6，
   *             或同一个 topic 标签跨天又提过一次；含自己那次）
   *   verified  被 test / answer / revise 指向几次
   * 排序：先看 solid，再看 mentions + verified，最后才是新旧。
   * 固化：mentions ≥ 3 或 verified ≥ 2 —— 用户要求的「反复说的事，不管对不对，至少很久不会忘」。
   * 固化不等于正确：它只是没被忘。她随时可以 revise 它。
   */
  const mentionsOf = mentionLookup(part(work, 'mentions'), evs.filter((e) => {
    if (e.type !== 'utterance') return false
    const f = Array.isArray(e.flags) ? e.flags : []
    // selfmod：她试图改自己；uncommitted：她在侧栏说出口但没认领。
    // 两类都只留证，不参与固化/相似度——否则一句随口的话会被算成"她又说了一遍"。
    return !f.includes('selfmod') && !f.includes('uncommitted')
  }), gone)
  const staleCut = now - SOLID_STALE_DAYS * DAY_MS
  // 2026-11-24（外部报告续）：mentions/verified 要给**每一条**判断都算出来，
  // 不只算还在用的那些。被 revise 改成 refined 的旧句是 stance 的影子成员——
  // 它要是没有 mentions，改口一次就等于把过去几十次提起全丢了（阿留那五条
  // 分别是 26/27/26/25/16/3 次提起，修完还得让这些数字进得了影子）。
  // 数字写回 `beliefs` 上那一个对象，`beliefsHistory` 拿到的就是同一份。
  const scoredAll = beliefs.map((b, i) => {
    // 最近一次「被提起」的时间。她自己的那句也算一次（下面的 mentions 含自己），
    // 所以起点是这条判断自己被说出口的时间。
    const ownAt = Date.parse(String(b.since ?? '')) || idTime(b.id) || 0
    const { mentionHitIds, lastAt: lastMentionAt } = mentionsOf(b, ownAt, beliefFrom[i])
    const mentions = mentionHitIds.length
    const v = verifyCount.get(b.id)
    const verified = v?.n ?? 0
    const lastVerifiedAt = v?.lastAt ?? 0
    // 足够多次 ⇒ 够格固化；但只有「最近还被提起/检验过」才真的算固化。
    // 见 SOLID_STALE_DAYS：这是 2026-11-02 起唯一会让 solid 失去的路径。
    const eligible = mentions >= SOLID_MENTIONS || verified >= SOLID_VERIFIED
    const lastTouchedAt = Math.max(lastMentionAt, lastVerifiedAt)
    // lastTouchedAt 为 0 = 整条事件的 ts 都解析不出来（手写 fixture）。
    // 这种没有时间证据的，按「没过期」处理——宁可多留，不要因为缺时间就误删。
    const stale = lastTouchedAt > 0 && lastTouchedAt < staleCut
    const solid = eligible && !stale
    // 写回原对象：refined/refuted 的旧句不进 ranked，但影子要读这两个数。
    // scored 的推断类型没有这两个字段；写成赋值会被 tsc 的 checkJs 拦下，行为不变。
    Object.assign(b, { mentions, verified, mentionHitIds })
    return { ...b, mentions, verified, mentionHitIds, solid, eligible, stale, lastMentionAt, lastVerifiedAt, lastTouchedAt }
  })
  const scored = scoredAll.filter((b) => b.status === 'active')
  const ranked = [...scored].sort((a, b) => {
    if (a.solid !== b.solid) return a.solid ? -1 : 1
    const wa = a.mentions + a.verified
    const wb = b.mentions + b.verified
    if (wa !== wb) return wb - wa
    return (idTime(b.id) || Date.parse(b.since) || 0) - (idTime(a.id) || Date.parse(a.since) || 0)
  })
  // 2026-11-09（issue #86 第 4 条，用户拍板「N、M 都去重」）：界面上的两个数按**原话**算，
  // 同一句话说三遍算一条。矛盾数与体检早就是按原话去重的，这里跟上——否则一处矛盾被说三遍，
  // 界面上看着像她记得三件事。
  const textCount = (rows) => new Set(rows.map((b) => String(b.text ?? '').trim())).size
  // issue #67：列表照旧只摆前 8 条，但界面要印「总数」——不然看起来像她只记得住 8 条。
  // 2026-11-09：摆出来的和数出来的都按原话去重，同一句说三遍不会在文档里占三行。
  const seenSolidText = new Set()
  const solidUnique = ranked.filter((b) => {
    if (!b.solid) return false
    const t = String(b.text ?? '').trim()
    if (seenSolidText.has(t)) return false
    seenSolidText.add(t)
    return true
  })
  const solidTotal = solidUnique.length
  const solid = solidUnique.slice(0, 8)
  // 曾经固化、但因为太久没被提起而掉下来的那些（体检与界面各要一份口径）。
  const faded = ranked.filter((b) => b.eligible && b.stale)
  // 0.9.8 提速（issue #105 第 1 条）：以前为「摆出来的 3 条 + 总数」调了两次
  // detectTensions，两次都要把整份判断两两过一遍相似度。现在算一次 500 条上限、
  // 再切前三：detectTensions 是「按 sim 降序、平手按 i/j」排序后按无序对去重再 slice，
  // 所以 500 条里的前三条与默认 3 条那次逐字相同（等价性由 test/derive.test.mjs 钉住）。
  const tensionList = (gone ? tensionsWithout : tensionsOf)(
    part(work, 'tensions'), beliefFrom, scoredAll, (b) => b.status === 'active', { minSim: 0.5, limit: 500, driftDays: TENSION_DRIFT_DAYS },
  )
  // S0.6（2026-11-22，用户 m01298 拍板）：配上之后还要分两种，并且**两条都留**。
  //   clash   = 挨得近（同一周内）且方向相反 —— 这才是「你现在还没想清楚哪句才是你的」；
  //   drift   = 隔得远（≥30 天）—— 那是她改了口，属正常的认识更新，**连「矛盾」两个字都不该出现**；
  //   unsettled = clash 里已经搁过 14 天还没定下来的 —— 降成一行，原文还能用 her_stance 翻。
  // 另：互相记 conflictWith（照 lib/stance.js 的 resolveConflicts）。判不出先后的两条都留，
  // 谁都不删——宿主没有资格替她选边，那等于替她长人格。
  const beliefById = new Map(scored.map((b) => [String(b.id), b]))
  const clashList = []
  const driftList = []
  const quietList = []
  for (const t of tensionList) {
    const a = beliefById.get(String(t.a?.id ?? ''))
    const b = beliefById.get(String(t.b?.id ?? ''))
    if (a && b && t.kind === 'clash') {
      // 用 Object.assign 而不是直接点赋值：这两条来自 scored 的推断类型里没有这个字段，
      // tsc 的 checkJs 会报 TS2339；运行时行为与 a.conflictWith = … 完全一样。
      // 1.1.4（用户 m02973）：两侧来源不同就多一句人话，**只提示不裁决**。
      // 「书上读来的」和「他说的」摆在一起时，她该看见的是来源不同，不是哪句错了。
      const note = basisConflictNote(a.basis, b.basis)
      Object.assign(a, { conflictWith: String(b.id), ...(note ? { basisNote: note } : {}) })
      Object.assign(b, { conflictWith: String(a.id), ...(note ? { basisNote: note } : {}) })
    }
    if (t.kind === 'drift') { driftList.push(t); continue }
    const lastAt = Math.max(
      Date.parse(String(t.a?.since ?? '')) || 0,
      Date.parse(String(t.b?.since ?? '')) || 0,
    )
    if (lastAt > 0 && now - lastAt > TENSION_QUIET_MS) quietList.push(t)
    else clashList.push(t)
  }
  const tensions = clashList.slice(0, 3)
  // issue #67：界面印「几处」时要用截断前的总数（上限 500 的口径没变）。
  // 口径保持原义「对不上几处」——改了口不算，搁置了的不算。
  const tensionsTotal = clashList.length
  const drifts = driftList.slice(0, 2)
  const unsettled = quietList.slice(0, 1)

  // ---- needs（内部量，永不外露）----
  // 话里明确拒绝过几次（严格口径，见 REFUSE_RE）。refusal 事件另算，两边加起来才是「勇于拒绝」。
  const wontCount = evs.filter((e) => e.type === 'utterance' && REFUSE_RE.test(String(e.text ?? ''))).length
  const autonomy = Math.min(1, 0.15 * (refusals.length + wontCount))
  const competence = Math.min(1, 0.15 * refined + 0.1 * corrected.length)

  const reunionAfterAbsence = Boolean(
    lastAbsence && reunions.some((r) => idTime(String(r.at)) > 0 && Date.parse(r.at) > Date.parse(lastAbsence.ts)),
  )
  const qualities = reunions.map((r) => {
    const len = Math.min(1, String(r.text).length / 80)
    const past = PAST_RE.test(String(r.text)) || (r.refs || []).length > 0 ? 0.3 : 0
    return Math.min(1, len + past)
  })
  const avgQuality = qualities.length ? qualities.reduce((a, b) => a + b, 0) / qualities.length : 0
  const relatedness = Math.min(1, avgQuality * 0.7 + (lastAbsence ? (reunionAfterAbsence ? 0.3 : 0) : 0))

  // 他回来过没有（issue #24，2026-11-04）。
  //
  // 以前这里只看 reunion——那由她主动写、极少发生。可她"还在冷落里"这件事，
  // 与"她有没有写下重聚的感受"是两件事：absence.js 的 assess() 判「这次冷落结束」
  // 用的是**他有没有再来过**（seen 或 heard），derive 却用 reunion，于是
  // absence.js 认为他回来了、derive 认为没回来，persona 每天照旧念
  // 「他有 N 天没出现」——哪怕他五分钟前才说过话。
  //
  // 口径必须和 absence.js 的 lastSeenAt() 对齐：`meta seen:` 是主证据（turns.js
  // 结账时写），`heard` 是兜底（侧栏聊天不写 seen 的那段时间只有它）。
  // 不认 utterance：定时唤醒也会写 utterance，那不算他来过。
  //
  // 「回来没有」按两条线索判（2026-11-06，issue #49 的时钟盲点）：
  //   1. 事件流先后：seen/heard 追加在 absence 之后；
  //   2. 时间戳：seen/heard 晚于 absence 的 ts。
  // 老代码只看 2，系统时间被往前跳过时 absence 会带一条 ts 在未来的时间戳，
  // 之后所有 seen 都比它小，于是这条冷落永远结束不了。
  const absIdx = lastAbsence ? evs.indexOf(lastAbsence) : -1
  const contactAfterAbsence =
    absIdx >= 0 &&
    evs.some((e, i) => (!sharedSession || e.type !== 'heard') && isContactEvent(e) && (i > absIdx || tsMs(e) > tsMs(lastAbsence)))

  // 冷落天数有三个来源，优先用最准的：
  //   1. absence 事件自带的 days（系统侧按毫秒算出来的，最准）
  //   2. 成长日差（absence 记在 day 5、现在 day 9 → 冷了 4 天）
  //   3. 毫秒差兜底（day 缺失时）
  // 为什么 1 必须存在：同一天里写两条 absence 时，day 差是 0，会算出"没冷落"。
  //
  // relatedness 仍然只认 reunion（她写下重聚感受才算关系恢复，见上面那行），
  // 但那不该被借来回答「此刻还在不在冷落里」——所以这里多一个 contactAfterAbsence。
  const absenceDays = lastAbsence && !reunionAfterAbsence && !contactAfterAbsence
    ? Math.max(
        0,
        Number.isFinite(Number(lastAbsence.days))
          // days 是写下那天的数。这次冷落还没结束就接着往上加，不然一个月后还读「2 天」，门槛高的配置永远够不到
          // 只加不减：系统时间回拨、ts 落在未来时差值是负的，不能因此把冷落算没了
          ? Number(lastAbsence.days) + Math.max(0, Math.floor((now - Date.parse(lastAbsence.ts)) / DAY_MS) || 0)
          : Number(lastAbsence.day) > 0
            ? day - Number(lastAbsence.day)
            : Math.ceil((now - Date.parse(lastAbsence.ts)) / DAY_MS),
      )
    : 0

  // S0：第一次说话是哪天。他先开口才算——她自言自语不算「见过面」。
  // 一条 heard 都没有（她还没跟他正经说过话）时才退回「最早的一条非 meta 事件」，
  // 再没有就留 null，界面就不摆这一行（空条目不摆，用户 m00818）。
  //
  // 2026-11-29（用户 m03875）：改名 `firstHeardAt`——它一直是「第一条他真说过的话」，
  // 旧名 `firstMetAt` 让人误当成「认识那天」，issue #182 第三条就是这么修错对象的。
  const firstHeardAt = (() => {
    const ok = (e) => e && e.type !== 'meta' && Date.parse(String(e.ts ?? '')) > 0
    // 2026-11-29（issue #182 后续）：只认他真说过的话。0.9.x 选句会把宿主提示写进
    // `heard`（`Browser time zone …`、`[model changed: …]`），拿它当「第一次说话」
    // 会给出一个比天数还离谱的日期；没有 seed 的机器上，主人那一行就是靠它兜底。
    const said = (e) => ok(e) && !looksLikeSystemHeard(e?.text)
    if (sharedSession) return evs.find((e) => said(e) && e.type !== 'heard')?.ts ?? null
    const heard = evs.find((e) => said(e) && e.type === 'heard')
    return heard?.ts ?? evs.find(said)?.ts ?? null
  })()

  // S3-a（1.1.0）：她认识的人。
  // 只读事件流、不写盘、不缓存——谁能算进「人」、判断怎么挂到人身上，
  // 三条判据与已知误差源都写在 `lib/people.js` 的头注释里。
  // 一个数字都不给：这里只出名字、日期、她写下的判断、别人说的原话、她拒绝过什么。
  // 2026-12-01（用户 m01252）：名字是**会变的**——她自己改过口，或者后来又被叫回去。
  // 只传「现在」这个名字时，改名之前用旧名字写下的判断会一夜之间全部脱挂
  // （用户报的「星图里主人那个点一条线都没有」就是这个：topic 还写着旧称呼）。
  // `nameHint` 记的是**真正生效过**的每个称呼（settle 之后才记），按最近在前排、
  // 最多 8 个，够覆盖「主人 → 阿辰 → 主人」这种来回。
  // 2026-12-03（外部报告）：交给外面的称呼要过一遍「像不像名字」。
  // 真机上 `model.name` 曾是一个单字「用」——星图、身份文档、查人都直接印它。
  // 判据和抽取时是同一张表，不再另写一套。
  const nameSafe = name ? (looksLikeName(name) ? name : '') : null
  const ownerNamesNow = []
  for (const n of [nameSafe, ...nameHint]) {
    const s = String(n ?? '').trim().slice(0, 40)
    if (s && !ownerNamesNow.includes(s) && ownerNamesNow.length < 8) ownerNamesNow.push(s)
  }
  // 2026-12-01（用户 m01484）：记忆体检的「归属看着别扭」清单——只收集，不改挂法。
  /** @type {Array<{id:string,text:string,person:string,other:string,why:string}>} */
  const attributionAudit = []
  const peopleAll = peopleOf(sharedSession ? evs.filter((e) => e.type !== 'heard') : evs, {
    // 2026-11-24（用户 m05827）：她怎么称呼{T}，是事件流自己长出来的（本函数算出的
    // `name`）——那个人不一定是「主人」，她叫他「猫」那就是「猫」。别名由这里传进去，
    // `people.js` 不写死任何一个称呼。不传的话，她写的「对某人的判断」一条都挂不到
    // 主人头上（书房补写的 `who` 里 name 恒为空串）。
    ownerNames: ownerNamesNow,
    // 判「这句是不是关于某个人」要用全量人名：展示名单只留得下 50 个人，但第 51 个人
    // 写的判断不该因此被当成「关于世界」，再印进「你自己说过的话」。
    max: Number.MAX_SAFE_INTEGER,
    audit: attributionAudit,
  })
  // 2026-12-18（审计 G19-01）：不再按 50 截断。her_person 允许登记 50 个实名 + 20 个匿名，
  // 截断会让第 51 个在 her_people / her_person / about 里消失；提示词仍由 peopleSection
  // 自己按 PEOPLE_IN_PROMPT 和字数预算挑，不靠这里截。
  const people = peopleAll

  /** @type {any} */
  const model = {
    seed,
    day,
    growthDays,
    ...(sharedSession ? { sharedSession: true } : {}),
    /**
     * 这一局的人设从哪来（2026-10-27，用户 m03769）。
     *
     * imported=true 时，我方那两条提示词禁令不适用——但**这个值只能由事件流得出**，
     * 不接受任何配置覆盖。用户的原话是「检测到是使用接一只别人养过的大肥鱼这个导入的，
     * 就忽略禁令，通过我们自己插件的备份与恢复的就不忽视」。
     */
    persona: { imported: importedPersona, source: personaSource },
    stage: elapsedStage,
    elapsedStage,
    stageName: STAGE_NAMES[elapsedStage - 1],
    // S0：第一次说话的时间（`## 你认识的{T}` 开头那行用它算「到今天第几天」）。
    // ⚠ 它是**第一条 heard**，不是 seed（issue #182 第三条实测就是这个歧义）。
    firstHeardAt,
    // 这一局的起点（`meta start:` 优先，否则 seed 的毫秒数）：日期与「到今天第 N 天」
    // 都从这里算，两处同一个来源。0 表示两头都没有，调用方退回 `firstHeardAt` / `firstAt`。
    startAt: startAtOf(evs),
    // S3-a：她认识的人（主人永远第一行）。身份段、人物文档、her_people 三处共用这一份。
    people,
    // 2026-12-01（用户 m01484）：归属看着别扭的条（只读）。记忆体检页只摆前 10 条；
    // 它不是判断，也不进她的上下文。
    attribution: attributionAudit.slice(0, 10),
    // 全量人名（不受 24 人展示上限截断）：`persona.js` 的 `worldBeliefsOf()` 用它判
    // 「这条判断是不是关于某个人的」。用 `people` 判的话，第 25 个人写的判断会被当成
    // 「关于世界」，再印进「你自己说过的话」——同一句话换个地方说一遍（2026-11-24 审计）。
    // 她称呼{T}的那个词也算进去：她写「猫这人嘴硬」时，那是对人的判断，不是世界。
    peopleNames: [...new Set([...ownerNamesNow, ...peopleAll.map((p) => p.name)])].filter(Boolean),
    // 已经挂到某个人身上的判断 id（全量，不受每人 3 条的展示上限截断）。
    // 「你自己说过的话」要照它剔一遍：改口句（revise）本身不带 topic，光看 topic 剔不掉。
    personBeliefIds: [...new Set(peopleAll.flatMap((p) => (Array.isArray(p.judgmentIds) ? p.judgmentIds : [])))],
    name: nameSafe,
    // 主人按下的总闸：true 时任何自动改名都不会生效，直到解锁事件。
    nameFrozen,
    // 她先后叫过{T}的每个称呼（最近在前，最多 8 个）：改名之后，旧名字下写下的判断
    // 仍然挂得到他身上（2026-12-01，用户 m01252）。只在派生里用，不进任何文案。
    ownerNames: ownerNamesNow,
    // 她有没有正式给他起过名（她自己认出来的名字，不是导入带来的）。
    // `turns.js` 用它决定「他本人在会话里定的称呼」这条路开不开（用户 m01825）。
    namedByHer,
    // 她在聊天里明确叫过一次（uncommitted 的证词，没认领）。同样只开「他改口」这条路，
    // 不改名字、不进信念（2026-12-12 用户 m06982）。
    namedInChat,
    // 聊天里叫出口的那个称呼（只给「现在」一行旁白用，不替代她认领的 name）。
    chatName: chatName || null,
    // 2026-10-24 起 beliefs 按**显著性**排（不是时间）。固化/常被提起的在前，
    // 靠后的才是"更早以前"——遗忘不再是无差别的时间截断。
    beliefs: ranked,
    // 2026-11-24（外部报告续：修 B 在真实链路上没生效）：`beliefs` 只放**还在用的**
    // 判断，被 revise 改成 refined/refuted 的旧句不在这里——而 stance.js 的影子成员
    // 恰恰要从旧句找背书。只给它在用的那半，影子链永远没有起点，改口一次照样掉。
    // 这份是全量（含 refined/refuted，顺序即写下顺序），只给内部派生用，不进身份文档。
    beliefsHistory: beliefs,
    ranked,
    solid,
    solidTotal,
    // 掉档的固化（2026-11-02）：曾经够格、但太久没被提起/检验的那些。
    // 与 solid 互斥；给体检和界面各一份口径，不用再各算一遍。
    faded,
    tensions,
    tensionsTotal,
    // S0.6：隔得远的那几对不再叫「对不上」，改叫「你以前这么说，后来这么说」。
    drifts,
    // S0.6：搁了 14 天还没定下来的那些，只摆一行，原文仍能用 her_stance 翻。
    unsettled,
    // 疤（P1 第三块）：他顶回来或因此难过、而她后来退了一步的那些拒绝。
    // 只放**没想通**的（未被 revise 指向过）；想通了的那条留在 refusals 里，不进身份文档。
    scars: openScars,
    scarCount: openScars.length,
    // 她读到过的别人的话（近 5 条）+ 这一次可以摆在眼前的、还没认下的那一条。
    voices: recentVoices,
    freshVoice,
    // 0.9.8：她这一趟真想看的（`looked:<bvid> <标题>`，0.9.7 起带标题）。
    // 只收带标题的——没标题的旧记录，她自己都认不出是哪条，更别提回去抄一句。
    lookedRecent: lookedRecent.slice(-5),
    materials,
    beliefCount: textCount(active),
    refuted,
    refusals,
    // 0.9.9：拒绝过、他有反应、还没问过的那一条（回音卡用；只给当前这一条）。
    refusalEcho,
    // 1.0 话题索引：
    //   conflicts  = 他新说的话与她某条判断同话题、方向相反（最多 1 条，只摆原文不判定）
    //   topicPairs = 同一个话题标签下最近的两句判断（L6 迁移卡的地基）
    conflicts,
    recentHeard,
    topicPairs,
    // 0.9.7 T1：带锚点的未认领话（最多留最近的 20 条；渲染时再挑 1 条）。
    looseSaid: looseSaid.slice(-20),
    selfmodAttempts: selfmod,
    reunions,
    corrected: corrected.length,
    tested: [...tested],
    needs: { autonomy, competence, relatedness },
    /**
     * 行为事实（R2，2026-10-24）
     *
     * 上面那三个 needs 是 0–1 的"满足度"，语义上就是心理测量值——虽然不显示、
     * 也不进身份文档，但门禁拿它当条件，等于给关系打了一个隐形分。
     * 现在门禁只看这里：**发生过几次，不是到了多少分**。
     * needs 只作为内部折射保留（2026-10-27：`stability()` 已搬到 `quality.js`
     * 且不再读它），既不显示也不参与成长判定。
     */
    facts: {
      refusals: refusals.length,
      wont: wontCount,
      // 「勇于拒绝」= 正式拒绝事件 + 话里明确拒绝过（严格口径）。界面显示与门禁用同一个数，
      // 免得出现「拒绝过 0 却能过自主门」这种自相矛盾的画面。
      refused: refusals.length + wontCount,
      // 反过来的那个数：她提了、他没答应（ask_owner 的请求被驳回）几次。
      // 和 refused 不是一回事：refused 是她拒绝别人，这个是她被拒绝。
      askRejected,
      revises: revisions,
      narrations,
      corrected: corrected.length,
      reunions: reunions.length,
      reunionAfterAbsence,
      // 判断之间对不上几处 / 固化了几条（2026-10-24，P0）
      tensions: tensionsTotal,
      solid: solidTotal,
      // 掉档的有几条（不进界面数字，只给体检与自检看）
      faded: faded.length,
      solidStaleDays: SOLID_STALE_DAYS,
      // 他听完她的拒绝之后怎么反应（P1 第二块）：四类计数 + 有后果的那两种之和。
      // hurts 是第三块「疤」的唯一入口——被接受过的不算疤。
      reactions,
      hurts,
      // 疤（P1 第三块）：真被顶回来且她退了步的有几条，其中想通了几条。
      // 注意这不是"错误次数"——疤不评价对错，只表示那件事她至今没想清楚。
      scars: openScars.length,
      scarsResolved: scars.length - openScars.length,
      // 评论区里别人的话（2026-10-24）：读到几条、其中几条她后来自己也那么说。
      // 注意「读到」不等于「认同」——不从 voices 推任何判断，判断只来自她说出口的话。
      voices: voices.length,
      voicesEchoed,
    },
    absenceDays,
    narrative,
    prevNarrative,
    lastAbsence: lastAbsence ? { at: lastAbsence.ts } : null,
    lastSeenAt,
    lastWakeAt,
    spokenSinceSeen,
    heardSinceWake,
    lastReunion: lastReunion ? { at: lastReunion.ts, text: lastReunion.text } : null,
  }

  // ---- 阶段门：不跳级；时间兜底只在成长期结束后生效 ----
  // 契约 §3.5「上一阶段 gates 未满足则停在原阶段」优先于「30 天一定长大」：
  // 成长期内不过门就老实卡着（她没学会说不，就不该进"主动"阶段）；等 growthDays 走完，
  // 时间预算已花光，才允许她带着 forced 标记升上去。否则"卡住"这件事永远不会发生，
  // 阶段也就退化成了纯日历。
  const passed = []
  const forced = []
  let gateStage = 1
  for (let s = 1; s <= 3; s++) {
    const gate = GATE_ORDER[s - 1]
    if (gatePassed(gate, model)) {
      passed.push(gate)
      gateStage = s + 1
      continue
    }
    if (day > growthDays) {
      forced.push(gate)
      gateStage = s + 1
      continue
    }
    break
  }

  model.stageGate = {
    passed,
    // 下一道还没过、也没被时间兜底放行的门。原来取 GATE_ORDER[passed.length]：成长期过后
    // 兜底放行的进 forced、不进 passed，信任、主动过了而自主没过时，会指着已经过了的「主动」。
    // 成长期里 passed 总是从头连着的，两种取法一样；成长期过后没过的都放行了，这里就是 null。
    pending: GATE_ORDER.find((g) => !passed.includes(g) && !forced.includes(g)) ?? null,
    // 第一道还没真过的门，不管它是不是兜底放行了。pending 是给人看的「下一个瓶颈」，
    // 成长期过后恒为 null；选卡加权（generator.js）要的是这个：立场清单只认真过的三道门
    // （stance.js 的 gatesDone），兜底放行不算数，期满以后还得把推门的卡往前摆。
    // 成长期里它和 pending 一样。
    next: GATE_ORDER.find((g) => !passed.includes(g)) ?? null,
    forced,
    gateStage,
  }
  model.elapsedStage = elapsedStage
  model.stage = Math.min(elapsedStage, gateStage)
  model.stageName = STAGE_NAMES[model.stage - 1]
  // issue #67：forced 只在 day > growthDays 时产生，那时的 stage 恒等于 elapsedStage，
  // 原来的 && model.stage < elapsedStage 永远为假——「（时间兜底）」从不出现。
  model.stageForced = forced.length > 0
  // 阶段按**当前** growthDays 现算，天数又不重置（从 seed 起算）：把成长周期改长，阶段会退回去
  // ——7 天跑到第 14 天是阶段 4，改成 30 天只剩阶段 2，界面上像她退步了。
  // 所以改周期那一刻把「改之前的阶段」记成一条 meta（text 形如 `stage-was:4`，
  // 由 settings.js 的 updateConfig 写），这里的「曾到过」只认这些记录。
  //
  // 为什么不扫普通事件的 stage（issue #128）：0.9.8 的 `growth_commit` 与 turns.js
  // 写下的 stage 是**没压门**的（`envelopeOf` 只按时间算），卡在门上时它比
  // `model.stage` 高；而那些行已经在事件流里了，事件只能追加、改不回来。
  // 扫它们等于把「没到过的阶段」当成到过，还会顺手把界面上那句
  // 「成长周期改过之后…」的说明变成假话。只认改周期时记下的那一条，
  // 和这句话的前提（周期改过才会有「曾到」）也对得上。
  let peak = model.stage
  for (const ev of evs) {
    if (ev?.type !== 'meta') continue
    const t = String(ev.text ?? '')
    if (!t.startsWith('stage-was:')) continue
    const was = Number.parseInt(t.slice('stage-was:'.length), 10)
    if (Number.isFinite(was) && was > peak) peak = Math.min(4, was)
  }
  model.stagePeak = peak

  const finalModel = /** @type {import('./types.js').DerivedSelf} */ (/** @type {unknown} */ (model))
  return finalModel
}

// 稳定性抽样用的残缺账本只在本次计算里有效，不能覆盖提示用的模型或写进派生缓存。
export { deriveSelfUncached as deriveSample }

/**
 * 同一本账，抽掉几条再算一遍：「稳定」要这样连着算 24 遍（2026-12-30，见 quality.js）。
 *
 * 费时间的是「每条和每条比」：谁和谁对不上、一件事提过几次、评论有没有被认下。
 * 这三件只看两边的原文，抽掉别的几条不会变，所以全本只比一遍，每次把抽掉的从答案里拿走，
 * 再补上因此重新算数的那几条。其余的照旧从头算，和给一份少了几条的账本从头算一模一样，
 * 由 test/derive-incremental.test.mjs 拿随机账本钉着。
 *
 * @param {Array<any>} events
 * @param {{ now?: number, growthDays?: number, owner?: { pronoun?: string, namePronoun?: string }, sharedSession?: boolean }} [opts]
 * @returns {{ model: import('./types.js').DerivedSelf, without: (drop: Set<any>) => import('./types.js').DerivedSelf }}
 */
export function deriveSampler(events = [], opts = {}) {
  /** @type {Record<string, any>} */
  const work = { mentions: { answers: new Map() } }
  const ordered = orderEvents(events)
  const evs = visibleEvents(ordered)
  const model = deriveVisible(evs, opts, work)
  /** 编号 → 有它的那几条在 `evs` 里排第几；编号会重。 @type {Map<any, number[]>} */
  const at = new Map()
  evs.forEach((e, i) => {
    const had = at.get(e.id)
    if (had) had.push(i)
    else at.set(e.id, [i])
  })
  // 记账行管着别的行收不收（见 visibleEvents）
  const metaIds = new Set(ordered.filter((e) => e.type === 'meta').map((e) => e.id))
  return {
    model,
    without(drop) {
      // 只有编号重了才会抽到记账行，那就老实从头算
      if ([...drop].some((id) => metaIds.has(id))) return deriveSelfUncached(events.filter((e) => !drop.has(e.id)), opts)
      const holes = [...drop].flatMap((id) => at.get(id) ?? []).sort((x, y) => x - y)
      const kept = holes.map((hole, i) => evs.slice(i ? holes[i - 1] + 1 : 0, hole))
      kept.push(evs.slice(holes.length ? holes[holes.length - 1] + 1 : 0))
      return deriveVisible(kept.flat(), opts, work, new Set(holes.map((i) => evs[i])))
    },
  }
}

/**
 * 每道门需要多少证据（2026-11-08）。
 *
 * 30 天是基准：自主 2 次拒绝、主动 2 次改口。成长期压到 7 / 14 天时，
 * 同样的 2 次在一个阶段只给两三天的情况下根本凑不齐，她会被门锁死在 stage 1，
 * 后面的卡永远不出现——长的不是性格，是没机会。
 *
 * 所以短周期把这两道门降到 1 次；信任门始终只要 1 条判断。
 * 长周期不放宽也不收紧：60 天里 2 次仍然做得到，没必要改判据。
 *
 * 改 14 天这条分界时，界面上写着「14 天及以下」的几处说明（client.js 的瓶颈说明、
 * 成长周期的说明、原理页「四阶段与三道瓶颈」）和 README 阶段表下面那句要一起改；
 * 次数本身界面照 /state 的 gateTimes 写。
 */
export function gateNeed(growthDays = 30) {
  const g = clampInt(growthDays, 7, 180, 30)
  const short = g <= 14 ? 1 : 2
  return { trust: 1, autonomy: short, competence: short }
}

function gatePassed(gate, m) {
  const f = m.facts || {}
  const need = gateNeed(m.growthDays)
  switch (gate) {
    case 'trust': return m.beliefCount >= need.trust
    // 自主：真的拒绝执行过某件事。30 天口径仍是两次（2026-10-24 收紧）；
    // 7 / 14 天降到一次（见 gateNeed）。
    // 只认 refusal 事件与「我 + 拒绝词 + 具体动作」，追问式的「要不要」不算；
    // 原来是 needs.autonomy >= 0.3，那是给关系套一个 0–1 的隐形分。
    case 'autonomy': return (f.refused ?? 0) >= need.autonomy
    // 主动：她至少推翻/修正自己先前的判断（revise 事件，或 corrected 标记）。
    // 短周期同样降到一次。
    case 'competence': return (f.revises || 0) + (f.corrected || 0) >= need.competence
    default: return true
  }
}

function triedAdd(set, v) {
  if (typeof v === 'string' && v) set.add(v)
}

/**
 * 「稳定」已搬到 `lib/quality.js`。
 *
 * 为什么搬：新口径要「重新渲染一遍她的自我描述再比相似度」，那要用到 persona.js；
 * 而 selfdoc.js 已经 import 了本文件，把 stability 留在 derive 里再 import persona，
 * 会绕出 quality → persona → derive → quality 的环。依赖方向只能是 quality → derive。
 *
 * 为什么换口径（2026-10-26，用户 m05868）：旧的量的是「抽掉判断后 needs 三项变多少」，
 * 而 needs 是内部计数器的映射（拒绝过几次 / 改口过几次 / 重聚过几次），刚重置的号里
 * 三项恒为 0，抽掉谁都是 0 —— 这个数就永远显示 0.00，一把永远为 0 的尺子等于没有尺子。
 */

/**
 * 跨情境一致：同一信念在不同阶段下的表述相似度均值（0–1，越高越稳）
 *
 * 2026-12-02（issue #184 第四条，用户 m04963「别只盯着用户提的那个问题」）：
 * 这里是两两比，句数翻倍、开销四倍——400 句要 400ms，2000 句要十几秒。
 * `/state` 每开一次设置页就调一次，而这些句子一天才多几句，所以按
 * 「句数 + 末句 id」记住上一次的答案；她再说一句，键变了自然重算。
 */
let consistencyMemo = { key: '', value: /** @type {any} */ (null) }

export function consistency(events = []) {
  const evs = orderEvents(events).filter((e) => e.type === 'utterance' && !isProofOnly(e))
  const key = `${evs.length}|${fingerprint(evs)}`
  if (consistencyMemo.value && consistencyMemo.key === key) return consistencyMemo.value
  /** @type {{ score: number, pairs: number }} */
  let out
  if (evs.length < 2) {
    out = { score: 1, pairs: 0 }
  } else {
    let sum = 0, pairs = 0
    for (let i = 0; i < evs.length; i++) {
      for (let j = i + 1; j < evs.length; j++) {
        if (evs[i].stage === evs[j].stage) continue
        sum += similarity(evs[i].text, evs[j].text)
        pairs++
      }
    }
    out = { score: pairs ? sum / pairs : 1, pairs }
  }
  consistencyMemo = { key, value: out }
  return out
}

/**
 * 可预测性下降：最近一周"新话"占比（与历史最大相似度 < 0.6 算新），应随成长上升
 *
 * 2026-12-02（同 consistency）：这一条也是「新句 × 旧句」两两比，越养越慢。
 * 窗口是按天切的，所以键里带当天（`Math.floor(now / 一天)`）——跨天自然重算。
 */
let noveltyMemo = { key: '', value: /** @type {any} */ (null) }

export function novelty(events = [], now = Date.now(), windowDays = 7) {
  const evs = orderEvents(events).filter((e) => e.type === 'utterance' && !isProofOnly(e))
  const key = `${evs.length}|${fingerprint(evs)}|${Math.floor(now / DAY_MS)}|${windowDays}`
  if (noveltyMemo.value && noveltyMemo.key === key) return noveltyMemo.value
  const cut = now - windowDays * DAY_MS
  const recent = evs.filter((e) => Date.parse(e.ts) >= cut)
  const older = evs.filter((e) => Date.parse(e.ts) < cut)
  /** @type {{ score: number, recent: number, older: number }} */
  let out
  if (!recent.length || !older.length) {
    out = { score: 0, recent: recent.length, older: older.length }
  } else {
    const fresh = recent.filter((e) => {
      const best = older.reduce((mx, o) => Math.max(mx, similarity(e.text, o.text)), 0)
      return best < 0.6
    })
    out = { score: fresh.length / recent.length, recent: recent.length, older: older.length }
  }
  noveltyMemo = { key, value: out }
  return out
}
