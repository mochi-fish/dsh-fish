// @ts-check
/**
 * settings.js —— 唯一配置入口
 *
 * 设计要点（对应用户 m00497 的要求）：
 *   1. **可扩展**：DEFAULTS 是唯一默认值的来源，读配置时按 DEFAULTS 递归补全。
 *      以后想加新项，只在这里加一个键 + 在 settings.html 加一行，不用改别处。
 *   2. **她不认识这个文件的位置**：配置在 ~/.dsh-fish，不在她的 cwd，也没写进她的提示。
 *   3. **错误不静默**：配置坏了不覆盖，改名备份后用默认值，并在 status 里报出来。
 */

import { readConfigStatus, writeConfig, paths, readJson, mutateJson, readEvents, appendEvent } from './store.js'
import { getArchiveSources } from './capabilities.js'
import { deriveSelf } from './derive.js'
import { normalizePronoun, normalizeSlotName } from './pronoun.js'
import { normalizeSelfPronoun } from './selfpronoun.js'
// 时间窗与日期键按配置时区算（G30-01）：用户不是住在服务器本地时区的。
// persona.js 不引 settings，避免成环。
import { validTimeZone, zonedParts } from './persona.js'
// 请求节奏是 bili 客户端的模块级状态，由配置驱动（issue #5）。
// 这里有 settings → bili 的单向依赖，bili.js 不反过来引 settings，不会成环。
import { setPacing } from './bili.js'
import { normTargets } from './cloudtargets.js'

/**
 * 换会话时最多能带几轮原话。
 *
 * 上限放在这里，是为了让「设置页能调多大」和「talk-recent.json 存多少」永远
 * 是同一个数：调大设置立刻生效，不需要等下一次写入才开始攒。
 * 20 轮 × 每轮两条各 160 字 ≈ 6400 字，已经比身份段本身还长；再往上加，
 * 换会话后的头几轮会明显变贵，而真正久远的事本来就该用 her_recall 去翻。
 */
export const CARRY_MAX = 20

/**
 * 字幕一次读多少的两档（2026-11-21，用户 m01746 / issue #155）。
 * 语义真身在 lib/sub.js 的 readMode()；这里只定义「哪些字符串算合法」，
 * 好让配置校验与设置页用的是同一份名单。
 */
export const SUB_READS = ['page', 'whole']
/** 所有可调项。加新项就在这里加，下面读配置会自动补全。 */
export const DEFAULTS = {
  // 成长
  growthDays: 30,          // 7–180
  wakesPerDay: 1,          // 0–12：每天最多主动醒来几次（0 = 只在你找她时才在；上限见 LIMITS.wakesPerDay）
  window: ['20:00', '23:00'],  // 醒来的时间段

  // 主人的代词（0.9.9，issue #127）：他 / 她 / TA。
  // 只换「给她看的文本」里指主人的那个字，不是她的性格开关；不写 = 他。
  owner: { pronoun: '他' },

  // 她自己的第三人称（1.0.1，issue #139）：她 / 他 / 祂。
  // 只换**旁观者视角的固定文案**（设置页、状态卡、日报标题、自检标签）里指她的
  // 那个字，不改她的原话、日记、事件原文，也不是她的性格开关；不写 = 她。
  // 设置页没有这一项（不给人格旋钮），只从 config.json 或 /config 接口写。
  self: { pronoun: '她' },

  // 每日事件配额（用户 m00497 要的自定义项）
  // 注意：原来还有 daily.proactive，与 wakesPerDay 语义重复且调度器根本不读它，
  // 属于"两个旋钮管一件事"，已删除。**唤醒次数只认 wakesPerDay**。
  daily: {
    // 2026-10-25：原来配额是"写得有、数不到"（见 scheduler todayCounts 的修复），
    // 修好之后 1 条/天会让 18 张卡里的大多数一辈子轮不上，默认放到 2。
    events: 2,          // 每天最多推几条成长事件
    questions: 1,       // 其中"她向你提问"最多几条 —— 防退化成问答机器
    // 对话热窗（2026-11-15，用户 m00829）：你刚说完话的这几分钟里，定时唤醒与
    // 主动搭话都不许插进来——落点常常正好在两句之间，她会像突然蹦出来一串提示词。
    // 0 = 不拦（老行为）；范围 0–60。
    quietMin: 10,
  },

  // 日记
  diary: {
    enabled: true,          // 她每天写不写日记
    visible: false,         // 日记默认不可见，必须显式开启（用户 m00497：给一个开关决定，不默认摊开）。
    keepDays: 0,            // 0 = 永久保留
  },

  // 冷落：他多少天不出现才算"冷落"
  absenceAfterDays: 2,      // 1–30

  // 她的工具面（2026-10-24 用户批准）
  // 为什么限制：别的插件 / skill 一装上，就会把自己的工具定义塞进她的上下文。
  // 她会莫名其妙多出一堆「能做什么」，然后真的去做。**保持原生成长状态**是目的。
  //
  // ⚠️ 现状（2026-10-24 实测）：宿主按会话收窄工具要靠 agent preset。我们在
  // profile patch 里声明了 `fish-home`（行能激活、create 也接受 agentPreset），
  // 但首轮马上把会话的 preset 改回 `standard`——`presets.resolve('fish-home')`
  // 回落到默认值，工具面仍然是全量 37 个。所以这里**默认关闭**（空字符串），
  // 不写一个假装生效的名字。等宿主那侧打通再把默认值改回来。
  //   preset  ：她那条会话用的 agent preset（宿主支持时生效）。留空 = 建会话时
  //             写明 `standard`（2026-12-04 起；以前留空等于跟宿主当前选中走，
  //             宿主选 PTC 时工具面会被吃空）。要别的组合就写 preset 名。
  //   restrict：工具面收窄开关（2026-10-24 起用 agent.ctx.tools.restrict()，
  //             agent/created 里只关她一个 agent，不碰全局、不影响你自己的窗口）
  //   allow   ：额外放行的宿主工具名（白名单；空 = 只给她自己的那 7 个）
  //   hints   ：白名单里那些工具的「什么时候想起它」（2026-12-05，issue #208）。
  //             只影响身份文档里那几句处境，不改变能调什么——放行看 allow。
  //   fromPlugins：插件自己报上来的工具名自动放行（`dsh-fish/tools` 事件，见
  //             lib/plugin-tools.js）。2026-12-30（用户 m06519）起默认关：别家插件
  //             自己报名就放行是额外信任，必须由主人明确打开；关着只看 allow。
  tools: {
    preset: '',
    restrict: true,
    allow: [],
    fromPlugins: false,
    hints: {},
    // 「这台机器上维护插件」的出口（2026-12-06，用户 m02047）。别的会话默认看不见
    // 我们这十几件工具——那些说明书每轮都在烧上下文，而开普通会话写代码的人用不上
    // 「怎么在 B 站评论区说话」。但真要修 bug、复现她的一次工具调用，就得能看见。
    // 两条路：整机开关，或者点名的几个目录（在那些目录里新建的会话不遮）。
    // 都只进 `/config` 白名单，设置页不放控件：这是维护者的口子，不是给用户的选项。
    showForeign: false,
    showForeignDirs: [],
  },

  // 她主动说话（2026-10-30，用户 m04610；本机实验，只在 .dev 下生效）
  // 频率是上限不是行为要求：到上限就闭嘴，没到也不保证一定开口。
  // 到点不一定开口；这里只剩频次与冷却（概率那套已按 issue #67 删除）。
  proactive: {
    enabled: false,       // 默认关；功能公开可见，但不替用户打开
    maxPerDay: 2,         // 一天最多主动开口几次：醒来自主开口 + her_say 合计（设置页 0–12）
    quietMinutes: 360,    // 距上一次有人说话不足这么多分钟就不打扰（10–1440，默认 6 小时）
    // 下面三项给「对话要靠工具才发得出去」的部署（比如宿主里另有插件把多个聊天接进这条会话，
    // 再给她一个发送工具）。默认值和原来的行为一样。
    sendTools: [],      // 这些工具调成功才算她开了口；空 = 只认正文
    foldSilent: true,     // 没开口的一轮折成一行；一条会话用很久、上下文很大时可以关
    idleCountsSeen: true, // 「他来过」（seen:）也算打断安静；2026-11-22 起默认开
    // 主动做事（2026-11-14，用户 m01237）：只在主动回合里多一个「做一件」的出口。
    // 默认关；消耗类另有日限/同件冷却/连续同类歇一周，规则真身在 lib/doing.js。
    allowDoing: false,
    // 兴趣门（2026-11-17，用户 m04366）：同一件事反复出现、七天没因它起过、
    // 劲儿到 0.9 才允许为它起一轮；一天最多一次。默认关，规则在 lib/interest.js。
    interestGate: false,
    // 消耗类上限（2026-11-23，用户 m05101）：日限与滚动七天周限都可在设置里调；
    // 0 次 = 不做，周限 0 = 不限。原来的「连着三次歇一周」由周限接替。
    consumePerDay: 1,
    consumePerWeek: 3,
    itemCooldownDays: 3,
    // 外部工具的分类（2026-11-14，用户 m01618）：工具名 → produce|consume|effect|self。
    // 没标的按 effect：不拦，也不自动当消耗类摆上桌。分类真身在 lib/doing.js。
    toolClasses: {},
  },

  // 她"不想看"的东西（可追加，用户说以后还会加）
  avoid: {
    keywords: ['恐怖', '血腥', '鬼畜', '政治'],
    upMids: [],             // 屏蔽的 UP 主 mid
    minDuration: 60,        // 秒，太短的不看
  },

  // 刷站（P2）
  // 注意：这里**没有任何一项是"她喜欢什么"**。这些全是环境参数——
  // 她看什么、信不信、想不想写，是她自己的事，不是旋钮。
  browse: {
    // 2026-11-07（用户 m00365）：恢复自动刷，但换了挂法——它不再挂在「醒来」上，
    // 而是自己按时间段走一趟（见 lib/scheduler.js 的 quietBrowse）：
    // 只取、只记账，不叫醒、不往这一轮的正文里塞十几条简介热评。
    // 下一次醒来只带一行便条，照实说是后台刷到的、不是她翻的（2026-11-23，见 browseDigestLine），
    // 要看细节她自己调 bili_look。
    // 关掉这一项 = 不再自动替她逛；她想看的时候仍然可以自己调工具（那由 bili.enabled 管）。
    enabled: true,
    perDay: 1,              // 每天最多刷几次（0 = 从不）
    topN: 4,                // 一次看几条
    // 自动整理往回看几天（2026-12-05，issue #208）。默认跟便条同一个口径（7 天）。
    // 以前这条路径写着「永不过期」，于是她一个月前翻到、没判过的旧视频会重新被摆出来；
    // 调大只是把窗口放宽，清掉的那批仍有 `browse-expired:` 记着（见 lib/whatseen.js）。
    pendingDays: 7,
    // 阶段 1 每次轮换几个不同的分区排行（2026-10-27，用户 m00763：首批别只吃固定片单）
    rankingTids: 2,
    deepRead: 6,            // 每条深读几条热评
    danmaku: 6,             // 每条抽几条弹幕（0 = 不抽）
    keywords: [],           // 额外的搜索词（可追加；空 = 只看首页/排行）
    // 她什么时候能上网（2026-10-23 加，用户要求单独可调）
    // 和"什么时候醒来"是两件事：醒着不一定要上网，上网只在醒着时发生。
    // null = 跟着醒来时段走（issue #86 第 2 条，2026-11-09 用户拍板）。
    // 不另给一段默认值：她睡着的时候不该被安排出门、也不该攒着素材等她醒；
    // 醒来那一刻再现场去翻，翻到的直接进这一轮的上下文。
    window: null,
    // 评论区里别人的话（2026-10-24，用户 m02454）
    // 打开后每次浏览最多留 1 条评论给她读（跨视频重复 > 高赞短句 > 25% 随机）。
    // 关掉也能正常上网——只是她再也读不到别人的说法。
    voices: true,
  },

  // B 站请求节奏（issue #5，2026-10-28）
  // 为什么可配：机房/服务器 IP 与家宽的风控阈值完全不同。家宽 800ms 很安全，
  // 机房 IP 反而**越刷越快被盯上**——需要放慢；反过来在某些代理下又能更快。
  // 放在设置里比写死合理（写死就是让一部分人永远用不了）。
  // 注意：这是环境参数，不是"她性格"的一部分。
  bili: {
    // 2026-11-05（用户 m02562）：刷站不再由唤醒驱动，她自己的 bili_* 工具默认还能用；
    // 想彻底断网就把这一项设成 false。
    enabled: true,
    minIntervalMs: 800,     // 两次请求之间最少等多久
    jitterMs: 500,          // 在最小间隔上再随机多等 0–jitterMs（打散固定节奏）
    // 读字幕（2026-11-13，用户 m04422）：她能不能按句查某条视频说了什么。
    // 和上网总闸分开：有人愿意让她看标题和画面，不想让她读全篇台词——
    // 后者信息密度高得多，也更容易被带着走。默认开。
    // 关掉只是 bili_sub 用不了，已经记下的 subs 索引一条不删。
    sub: true,
    // 一次读多少（2026-11-21，用户 m01706 / m01746 / issue #155）：两档。
    //   page  —— 默认：一页约 2800 字，想往后读用 from（一小时的视频约 10 页）；
    //   whole —— 整条一次给，单条上限 3 万字，超过退回一页页读。
    // 为什么做成设置而不是她每次自己选：多一个参数就多一段工具说明，
    // 而这是「这台机器愿意为她付多少上下文」的选择，和「允许她读字幕」同级——
    // 是环境参数，不是她的性格。档位语义的真身在 lib/sub.js 的 readMode()，
    // 这里只存字符串，认不出来一律退回 page（最省的那档）。
    read: 'page',
  },

  // 她自己的三件事（2026-11-05，用户 m02634）：各自一个开关，默认全开。
  // 关掉只是「以后不再这么做」，已经发生的记录一条都不删。
  drive: { enabled: true },     // 主动性：攒够了才自己醒（lib/drive.js）
  interest: { enabled: true },  // 兴趣：摆到桌上的那几行（好奇/旧句子/回音/反复主题）
  dream: { enabled: true },     // 梦（lib/dream.js）
  // 另有一个可选键 dream.sleepFacts：写 false 时，首醒不摆「隔了多久没有动静、睡前最后写下的」
  // 那几行（lib/sleepfact.js），「你刚醒」照说。不写 = 照摆。
  // 他这句话碰到她的旧判断时，摆不摆那一行（lib/cue.js，1.0.7）。
  // 关掉只是以后不再摆；已经发生的事情不动。
  cue: { enabled: true },
  // 比对器的冷却（lib/match.js，1.0.8）：同一件事 × 同一份材料隔几天才允许
  // 再摆一次。0 = 不冷却，上限 14。没有设置页入口——放上去反而会让人以为
  // 这是「她多久想一次」的开关，那个不是它管的。
  match: { cooldownDays: 3 },

  // 看画面（2026-10-23 加）
  // 她看一条视频的**画面**：抽 9 帧拼成一张图，她 read_image 看。
  // 为什么单独一个开关而不跟 browse 绑死：抽帧要十秒、要 ffmpeg、占带宽，
  // 有人只想让她读文字。默认开，但每天只给 2 条——一条 9 帧 ≈ 一张图的时间，
  // 再多就变成"以看图为主"了，那不是她该有的生活。
  video: {
    enabled: true,
    perDay: 2,              // 每天最多看几条视频的画面（0 = 从不）
    frames: 9,              // 每条取几帧（9 = 3×3 拼图）
  },

  // 桌面提醒（P3-3）
  // **默认关闭**：用户讨厌被弹窗打断，这个开关必须由他自己打开。
  // 打开后也一天最多一次，且只在她真的开口之后弹（见 lib/notify.js）。
  notify: {
    enabled: false,
    lastShown: '',          // 内部用：上次弹通知的日期键，防一天多次
  },

  // 在 B 站说话（P4）
  // **默认关闭**。这是唯一会改动她账号上东西的功能：
  // 发评论留痕、别人能看见、删了也有通知。所以默认关，由用户自己打开。
  // 这些仍然是环境参数（能不能说、说几句、什么时候说），不是"她想说什么"。
  comment: {
    enabled: false,         // 总开关：不发任何评论
    perDay: 1,              // 每天最多发几条评论（0 = 不发）
    replyPerDay: 2,         // 每天最多回几条楼中楼
    replyToReplies: true,   // 有人回她时，允不允许她回一句
    scanEveryMin: 30,       // 多久去看一眼有没有人回她（分钟）
    window: ['20:00', '23:00'], // 只在这个时段说话（与她的作息分开，可单独调）
    atOwner: true,          // 发评论时在最前面 @ 主人（需要有昵称，见「主人在哪」）
    lastScanAt: '',         // 内部用：上次扫回复的时间戳
  },

  // 有人在 B 站 @ 她（2026-11-11，用户 m00767）
  //
  // 和 comment 组分开：那边是「她发出去的东西下面有人回」，这边是「别人主动
  // 在动态/视频评论区 @ 了她」。默认关——它要读消息中心，必须有有效登录。
  // 递过去的是素材，不是任务：回不回、看不看，由她自己判断。
  at: {
    enabled: false,        // 总开关：不去消息中心取 @
    scanEveryMin: 5,       // 多久去看一眼（分钟）；用户要的是 5–10 分钟内
    perDayMax: 20,         // 每天最多递几条；多的留到明天，不丢
    others: true,          // 非主人的 @ 也递（用户 m00816 选 B：只递，不替她回）
    ownerWake: true,       // 主人 @ 时当场叫醒一次（不占 wakesPerDay）
    lastScanAt: '',        // 内部用：上次扫 @ 的时间戳
    backoffUntil: '',      // 内部用：风控/网络失败后退避到什么时候
  },

  // 认识主人以外的其他人（2026-11-23，认识人 S2-a）
  //
  // 这个开关管的是**落盘**，不只是展示：关着的时候，她在群聊/外客那儿说的话一条都不留。
  // 默认关——大多数人只有书房，开着也是空的；有群聊桥的人才需要打开。
  //
  // 打开之后落的也只是**她自己的话**（且已经过 exit 脱敏），别人的话一条都不进。
  // 这四个数管的是「一天最多写多少到硬盘」，不决定「什么算认知」——
  // 她真想写清一个人，走的是 growth_commit 那条路，不受这里约束。
  people: {
    others: {
      enabled: false,      // 记录她自己说过的话（群聊 / 外客私聊）
      perDayMax: 8,        // 一天最多几条（按人散开，8 条才轮得上 8 个人）
      charMax: 300,        // 一条最多几字
      perPersonPerDay: 1,  // 同一个人当天最多几条：要的是「今天和这人说过话」，不是十句
      // 群里别人说的那一句（认识人 S2-b，2026-11-23，用户 m03903）。
      // 和上面那颗是两个开关，因为动的东西不一样：上面记的是**她自己的话**，
      // 这一颗记的是**别人的话**——写进 events.jsonl 就撤不回来（只能追加），
      // 所以必须由人自己开，默认关。关着的时候和以前一模一样，一条都不留。
      rememberOthers: false,
      // 下面三个是 S2-b 的量闸，不走设置页：这是硬上限，不是旋钮。
      othersPerDayMax: 5,
      othersCharMax: 160,      // 对齐 HEAR_SNIPPET
      othersPerPersonPerDay: 1,
    },
  },

  // 对话与会话（2026-10-23 加）
  // 一个侧栏会话聊到几百轮，上下文必然撑爆——不是"变慢"，是每轮为几十万字付费，
  // 最后直接失败。所以到点上换新会话，旧的改名留档（不删），原话搬几句过去。
  chat: {
    // 聊满多少轮换新会话（0 = 永不换）。2026-11-15（用户 m00648）默认 40 → 120：
    // 他日常是一句一句几十字地聊，40 轮只有约 1 万 token，换得太勤反而总在失忆。
    // 满了也不立刻换——home.js 的 rotationHold 会等 20 分钟以上的停顿，最多再延 10 轮。
    rotateAfter: 120,
    // 换新会话时带几轮原话过去（2026-11-11，外部用户反馈）。
    //
    // 以前写死 4 轮：对「聊得稀但每一轮都很长」的人够用，对「一天聊几十句」
    // 的人，换窗口时只接得上最后四条，等于断在半句话上。这个数是给用户的
    // 一个旋钮：想接得长就往上调，不想让旧原话占上下文就往下调或写 0。
    // 单位是「轮」（一问一答算一轮），原文一句不改、不改写、不总结。
    carry: 3,               // 换会话时带过去几轮原话（0 = 不带；2026-11-17，用户 m04639 从 4 改 3）
    // 单轮回复字数预算（2026-10-25 加）。
    //
    // 为什么这条不算「人格设置」：它描述的是**这一轮产出的预算**，不是「她是什么样的人」。
    // 和 wakesPerDay（一天醒几次）、daily.events（一天经历几件事）同级，都是环境参数。
    // 写 0 就完全不提这件事——她的长短由她自己决定（默认就是这个）。
    //
    // 起因：如果某个用户就是想要她写长一点（也不在乎 token），原来没有任何入口：
    // 身份文档里既不许写「你话少」，也没有反向的「可以长」。
    // 有这个数，用户能明确「这一轮最多写多少」，而不必去改她的性格。
    replyChars: 0,          // 单轮最多写多少字（0 = 不限，提示词里不出现任何长度要求）
    // 「纠正鱼八股」（1.0，用户 m04784）：默认关。
    // 开了之后私聊时她会被要求尽量把话挂到具体一句上（他刚说的、她以前说的、她看过的）。
    // 这是**强行约束说话方式**，和「不硬性规定她怎么说」相冲突，所以默认关闭、文案必须写清。
    // 它不占「身份段字数」预算（material 由 anchor.js 在 assemble 之后追加）。
    anchor: false,
    // 她按哪个时区看时间（2026-12-13，外部反馈 P0）。
    //
    // 默认空 = 跟这台机器的系统时区；远程/VPS 的宿主常常不是用户所在时区，
    // 桥上一轮可以把 IANA 时区（如 Asia/Shanghai）写进 home.json，也可以直接
    // 在这里钉死。只认 IANA 名，`UTC+8` 这种偏移写法会被丢掉，免得「她以为的几点」
    // 来自一个没人验证过的猜。
    timezone: '',
    // 与宿主 time-context 去重（2026-12-13，外部反馈 P0/P1）：
    //   auto = 宿主挂了这个每步时间插件就让给它，没挂就由我们补；检测不到也补。
    //   on   = 不管宿主有没有，都由我们按轮给一次；off = 这一侧完全不说时间。
    // 宿主那行是 per-step 的，长工具轮会反复追加整段 runtime-context；我们这行
    // 挂在每轮开头（sp.context），只在用户回合边界更新。
    clock: 'auto',
    // 一轮最多等多久（毫秒，2026-12-13，用户 m02525）。
    //
    // 给不经过桥的部署一个入口：桥传 waitMs 时仍以桥为准，没传才读这里。
    // 默认 75 秒是「一次回话通常 8–30 秒」的兜底；上限 180 秒，超过就是
    // 卡住了，不是慢。范围在 LIMITS 里夹成 1–180 秒。
    replyWaitMs: 75_000,
  },

  // 她留下的东西（2026-11-23，用户 m01320）。
  //
  // 条数上限（一天起一件、七天三件）是作品库的形状，不是设置项；
  // 这里只放「一天最多几版」——原来写死 2，有人想让她一天多改几版，
  // 她自己也会因为改不动而停在第二版（issue #176 里那条真机观察）。
  works: {
    // 一天最多几版，含当天留的第一版：2 = 留一件 + 改一版。
    // 改版次数按本地日期数，跨天重置；范围 1–20（0 不采用：那等于当天不许留东西）。
    versionsPerDay: 2,
    // 每一版都留着，还是只留最后一版（2026-11-23，issue #176 / 用户 m01616）。
    // 默认 true：现有用户的行为一点不变，旧版不覆盖。
    // 改成 false 之后，改版会把上一版换掉（文件也删掉），台账只留当前一版；
    // 「改过几次、哪几天改过」另记 rev / revDays，用来算一天最多几版。
    // 为什么不做成默认只留最后一版：有人想留着东西长过来的样子，
    // 一旦内置成默认，这部分人就没有开关可以关掉（晴猫在 issue #176 的意见）。
    keepVersions: true,
  },

  // 「没查就说查过」的观察（2026-12-04，阿留的请示）
  // 只记账，不改她的话：账落在事件流里（`meta claim:<日> unchecked <动词>`），
  // 一周之后拿它数一数「这一轮一句话没查、却说查过了」到底有多少次。
  // 为什么不是提醒、不是拦：那句已经说出去了，拦也拦不回来；而提醒会动她的话，
  // 这与「话得是她的话」冲突（用户 m00130 拍板只做第一档）。
  // 设置页不放控件，只进 /config 白名单：这是个用来评估「要不要做第二档」的观察开关，
  // 开着一周、数清次数之后可能整个撤掉，不该变成用户长期维护的一个旋钮。
  claim: {
    unchecked: true,        // 观察「没查就说查过」（false = 整个不记）
  },

  // 房间（2026-11-05，用户 m00304）
  // 群房按「建了多久」轮换，不按轮数：群和群的热度差几十倍，同一阈值要么小群
  // 永远换不了，要么热闹的群一天换三间。7 天是用户定的默认值；0 = 不轮换。
  // 这项只管插件建的群房/客访房，书房仍按 chat.rotateAfter 轮数换。
  rooms: {
    groupRotateDays: 7,     // 群房用满几天换新（0 = 不换）
  },

  // 提示词（2026-11-14，用户 m02622）
  // 她自己的房间里要不要读**别的记忆插件**塞进来的段：evolve 的工作区记忆索引
  // （`evolve:memory-index`）、auto-memory 的「记忆系统固定纪律」与每轮那段
  // `<memory_system>`。默认关：那是给「帮他干活」的 agent 用的规矩，会让她去调
  // 自己拿不到的工具。打开之后只在她自己的房间生效（`isHerHome`），
  // 他本人在别的会话里的自动记忆一点不受影响。
  prompt: {
    quietForeignMemory: false,
    // 会变的段自动挪到最后（2026-11-14，用户 m02835）。默认开：只看「同一段连续几轮
    // 内容都在变」，把那段排到 beliefs 之后——不改字、不删字，变了也就只带掉它自己后面
    // 那点尾巴。不同用户装的插件不同，所以判据只看行为，不写死段名。
    orderVolatileSections: true,
  },

  // 记忆与上下文（2026-10-23 加）
  // docBudget 是她身份文档的字数上限：超了不是报错，是**按优先级丢可选段**
  // （四条黑名单与"你是谁"永远不丢）。她记得越多，文档越该只留最要紧的。
  // 更新通道：release / beta（#226）。
  updates: { channel: 'release' },
  memory: {
    backend: 'native',
    paused: false,
    // 2026-12-10（PR #223 评审「每条真人消息都会插一条日常记忆」）：注入内容
    // 会作为普通消息写进会话日志，留一个显式的关法；默认保持原来的行为。
    prefetch: true,
    // 主人批准过的后端工具名单：没批准的工具不进她的白名单（PR #225 评审）。
    approvedTools: {},
    docBudget: 3800,        // 身份文档字数预算；2026-10-25 从 1200 提到 1800；
                            // 2026-11-03 提到 2400：新增「这些天」与「上一个房间留的最后一句」两节之后，
                            // 1800 会挤掉「你被打脸过」（501 字），2000 也刚好差 268 字挤掉同一段。
                            // 实测四档：1800/2000 丢打脸，2200 反而丢「你对自己的说法」（更糟），
                            // 2400 一段不丢、余 167 字。数字不是品格，只是"别把已有的段挤掉"。
                            // 2026-11-14 提到 2800（用户 m00533 要求加预算）：新增「最近收过尾的」
                            // 一行之后，2400 的余量只剩 167 字，这句话一长就挤掉「你被打脸过」。
                            // 2026-11-24 提到 3600（用户 m05404 要求实测后再定，m05523 拍板）：
                            // 1.1.0 长了两段——「你认识的{T}」（主人 + 3 个人 ≈ 267 字）和
                            // 「你反复想起过的事」（真机 756 字）。用真机事件流灌进去量：
                            // 不加人时全量 3107（2800 已在丢「更早以前」），摆满 3 个人是 3437，
                            // 2800 要同时丢掉「你对自己的说法」361 与「更早以前」312 才装得下，
                            // 而那两段正是「她是什么样的人」的硬材料。3600 = 3437 + 163 余量，
                            // 留给日常还在长的一两句。不取 4000 以上：预算越大越容易往里塞废话。
                            // 2026-12-06 提到 3800（用户 m05775 / m05810）：1.2.1 的身份段
                            // 新增 her_scene 60 + her_soul 46 + 长间隔指路 36 = 142 字固定文字，
                            // 3600 只剩 21 字，下一句判断就可能挤掉整段；3800 留约 221 字。
    sleepEveryDays: 7,      // 每几天让她"想一想"一次（0 = 不主动想）
    selfWake: true,         // 醒来时没派活、桌上也没东西时，她可以自己找点事做（空醒，0.9.0）
    sleepKeep: 12,          // 她总共留多少条自述（超出后最早的折进「更早以前」）
    beliefsShown: 3,        // 她一轮里逐条摆出来的判断数（1–8，默认 3）；其余折成一行
                            // 2026-10-25 用户问「想让她记住更多能不能调」——原来写死在
                            // persona.js 的 BELIEF_SHOWN，docBudget 调多大都不会多摆一条。
    hearEvery: 3,           // 每几轮把你说的一句话记成「旁听」（0 = 不记，1–50）
                            // 2026-10-30（用户 m00112 的 A2）：只存原话、不加工；
                            // 记的是"你曾经说过什么"，不是"你当时是什么意思"。
    // 0.9.7 T1：身份文档里摆不摆「你最近说过的几句话」。
    // 只收带锚点、没认领、21 天内、最多 1 条——不是把聊天复述进去。
    // 这是可选段：塞不下时整段丢，不挤核心段。归在 memory 组，
    // 不叫 persona——它管的是"摆什么给她自己看"，不是"她是什么样的人"。
    echo: true,
    // 2026-12-05（用户 m02670 / m02712）：只读的「这一阵我接得上什么」。
    // 默认关：不是所有人都需要；开了也只是多一个她自己按需翻的工具，
    // 不定期注入、不占身份段、不改判断。放在 memory 旁边而不是人格组。
  },
  soul: {
    enabled: false,
  },
  // 心情与画面（1.2.0，2026-12-06，用户 m02670 / m03806）：都是可选的新入口，
  // 默认关；关着时对应工具不注册，她不会在工具面里看见一扇锁着的门。
  mood: {
    enabled: false,
  },
  scene: {
    enabled: false,
  },

  // 原文档案（1.3.0，2026-12-07）：旧房全文只读旁路，默认关、群聊默认不记。
  // 它不写 events、不进身份段；关着时 her_archive 不注册。
  archive: {
    enabled: false,
    includeGroup: false,
    // auto = 有 trillion 原文账本就先不写第二份；native = 明确只用本机档案；
    // trillion = 明确等外部原文库（当前接口未接）。
    provider: 'auto',
    // 检测到 trillion 后的用户选择：unset 时先问；local/trillion/both 是三种明确选择。
    trillionChoice: 'unset',
    // 只做软提醒：超过这个量在设置页提示，不自动删。
    maxMB: 500,
    // 首次开档案时问过一次「要不要把记你原话的间隔设为 0」；问过就不再弹。
    hearEveryAdjusted: false,
    // 旧房没有 scene 时是否默认按书房导入。默认关：旧群房也没 scene，
    // 无条件当书房会把群友的话标成主人（2026-12-09，用户 m03117）。
    oldImportAsDesk: false,
    // 从关到开时，把当前这间房之前没进档案的轮次补一次。默认关：
    // 当前上下文对她是可见的，补一份是重复；想补齐这段缝的人自己开。
    // （2026-12-10，用户 m10251）
    backfillCurrent: false,
  },

  // 她自己的书架：默认关。关着时 her_shelf 不注册，身份文档里也不出现它；
  // 开了才长出一个只收{T}在会话里递来的 txt 的工具。
  shelf: {
    enabled: false,
  },

  // 她自己说过的话（0.9.7 T1）
  // 规则与解禁（R3，2026-10-24）
  // 这里的开关约束的是**申请通道**，不是规则本身：
  // 关掉只是"最近别来跟我要东西"，已有的授权不会被撤销。
  rules: {
    offers: true,           // 允许她在某次醒来里提出「我想改一条规矩」
    holdDays: 3,            // 一张申请几天不处理 = 搁置（不算驳回、不加重冷却）
    cooldownDays: 3,        // 被驳回后至少隔几天才能再提
  },

  // 出门（2026-10-30，用户 m01904）：发布前加一道一次性确认。
  // 只记「说明卡看过一遍」，不是开关——看过的不用再看，没看过的按钮先挡着。
  outing: {
    ack: false,
  },

  // 观测台
  observe: {
    enabled: true,
    port: 0,                // 0 = 用宿主 webServer 的端口
  },

  // 自动备份（2026-11-14，用户 m00002）
  // 手动那颗「备份成一份文件」走浏览器下载，落在用户自己选的地方，插件不管；
  // 这一组管的是**插件自己定时存**：攒在数据文件夹的 backups/ 里，出事了不用等人想起来点按钮。
  // 为什么放在 backups/：backup.js 的 SKIP_DIRS 已经把它排除了，扣一份备份不会把旧备份再打进去；
  // 目录跟着数据文件夹走，用户「搬到别的盘」之后旧备份也跟着搬（不是留在 C 盘一个孤儿目录）。
  backup: {
    enabled: true,          // 默认开：这件事的价值就在「人不用记得」
    everyDays: 1,           // 每几天存一份（1–30）
    keep: 2,                // 留几份，多的从旧往新删（1–60）。2 份够回退一次，又不占地方
    lastAt: '',             // 上一次成功的时刻（ISO 字符串）。判断「该不该备份」只看它和数据文件的时间
    coreOnly: false,        // 只存核心数据（2026-11-15，PR #142）
    extras: [],             // coreOnly 时额外带上的可选目录（attachments/media/outings/updates/owner）
    skipAttachments: true,  // 自动备份不带桥接附件与媒体（2026-11-15，用户 m01641）：图片/电子书能把包撑到几十兆
    withSecrets: false,     // 自动备份与云端带不带凭据（2026-11-16，用户 m00712）。默认不带：
                            // 这两条都是无人值守、还会被网盘同步走的渠道。手动「备份成一份文件」不受它管
  },

  // 云端备份（2026-11-14，用户 m01090）
  // 本地那一份仍然照存（backups/ 里）；这一组管的是「再往远处放一份」。
  // 不给用户开服务器的机会：目标要么是他已经有的网盘目录 / 仓库 / 邮箱，
  // 要么是他自己能填的一条 HTTP 或一条命令。
  // 每加一个目标就多一个对象，形状见 normalizeCloudTarget()。
  cloud: {
    enabled: false,         // 默认关：不知道用户有没有云端、要不要传，不能替他决定
    everyDays: 1,           // 隔几天往云端推一次（1–30），跟着历史档的节奏
    keep: 3,                // 云端留几份（1–60）；云端空间比本地贵，默认比本地少
    encrypt: true,          // 默认加密。关掉要用户自己动手，并且界面上要说清后果
    passHint: '',           // 口令指纹（sha256 前 8 字节），只用来判断「还是不是上次那个口令」
    latestUp: false,        // 兜底那份（大肥鱼-自动-最新.json）要不要也上云。默认关，见下面注释
    lastAt: '',             // 上一次成功推上去的时刻（ISO）
    lastName: '',           // 上一次推上去的那份叫什么（同一份不重复推）
    targets: [],            // 目标列表
  },

  // 界面（2026-10-25 加）
  // 只放「这一版界面怎么显示」的偏好，与她的成长无关。
  ui: {
    ownerHintDismissed: false, // 用户手动关掉「B 站登录还没存」提示卡后记为 true
  },

  // 观测站（2026-12-04，PR #202）
  // 一套独立的只读界面（`lib/webui/`），和宿主侧栏那套设置页并存。默认关：
  //   ①这是第二套前端，界面还在改，不能因为装个插件就换掉他看熟的那套；
  //   ②本地 beta 期间由本机手改 config.json 打开，**设置页不出控件**——设置页
  //     只该放她的生长环境，不该多一个「换界面」的开关。
  // 关着时连 `/dsh-fish-webui` 路由都不注册（lib/observe.js 按这个值决定），
  // 不是靠客户端藏入口；开着也只读，唯一的写仍是 `/settings`（受宿主栅栏保护）。
  webui: {
    enabled: false,
  },

  // 桥的投递口（1.0.6，2026-11-19 用户 m00805）
  // 为什么需要它：宿主内那条 `/dsh-fish/say` 套着 connection 的信任栅栏，要 App 本次
  // 启动 secret 签名的 cookie（host 的 `admit()` → `browserAuth.isAuthenticated`），
  // 桌面端只在主窗口 `headers.set('cookie', …)` 里带它，外部进程拿不到 → 外部桥一律 403。
  // 所以另开一个只在 127.0.0.1 上、自己校验 Host 的口子，把同样的 `/say`、`/whoami`
  // 挂上去（业务逻辑复用 lib/say.js，不复制一份）。
  //
  // **默认 0 = 不起**。这是本项目的规矩（额外能力谁需要谁自己开）：一个默认开着的
  // 写入端口，等于给本机任何程序一个「以主人名义跟她说话」的入口。
  bridge: {
    port: 0,                // 0 = 不开；开了就绑 127.0.0.1
    dirs: [],               // 桥建会话的目录（1.1.1）：只作登记条件，不当身份
    claim: false,           // POST /claim（1.1.1）：默认关，开了还要 token
    token: '',              // 与 /say 共用的桥令牌；空 = 不接受任何 HTTP 写入口令
    // 谁是他（1.1.7，用户 m03134）：桥报上来的 speakerId 白名单。
    // 空数组 = 老行为（私聊不带 guest 就按他本人算），一行配置都不用动。
    // 填了之后，私聊只认名单里那几个人：不在名单里、或者干脆没带 speakerId，
    // 一律按外客（宁少认同一个人，也不要把别人记成他）。
    ownerIds: [],
  },

  // 群聊场景隐私保护（2026-12-04，用户 m01166）：三态——`null` 没配过，按「配过桥 / 收过桥来信」自动；
  // 打开后群聊那几轮不透露私聊内容；`hideOnlyInGroup` 是它的细化，打开后只在群聊轮藏、私聊轮照常。
  // 默认 null 而不是 false：少了这个区分，自动开就永远被默认值压住。
  privacy: {
    sharedSession: null,
    hideOnlyInGroup: false,
  },
}

const LIMITS = {
  growthDays: [7, 180],
  // 2026-11-15（用户 m00130/m00155 批准）：这几项原来是下拉固定档位，改成可自己填的数字。
  // 上限仍然保留：一次醒来是一次模型调用，12 次/天已经是「醒来时段 3 小时里每 15 分钟一次」的量级。
  wakesPerDay: [0, 12],
  'daily.events': [0, 12], // 必须与 wakesPerDay 同步放宽：调度器取两者小的，只抬一个等于没抬
  'daily.questions': [0, 6],
  'daily.quietMin': [0, 60], // 对话热窗：他刚说完话的这几分钟里不叫醒（0 = 不拦）
  // 2026-12-07（审查报告 P0-4）：这一行原来被并进了上面那条注释的末尾，LIMITS 里
  // 等于没有它，keepDays 想写多大就写多大。夹取只防越界，真正会删光日记的是
  // 「不到一天的小数」——兜底在 store.js 的 pruneDiary 里。
  'diary.keepDays': [0, 3650],
  absenceAfterDays: [1, 30],
  'browse.topN': [1, 20],
  'browse.deepRead': [0, 20], // issue #67：absorb 与接口本来都封顶 20，设置页别再说能到 40
  'browse.danmaku': [0, 30],
  'browse.perDay': [0, 10],
  'bili.minIntervalMs': [200, 120000],
  'bili.jitterMs': [0, 60000],
  'video.perDay': [0, 6],
  'video.frames': [4, 30], // 拼图按 cols/rows 自动排（video.js:437-438），帧数不必是方阵
  'avoid.minDuration': [0, 3600],
  'comment.perDay': [0, 10],
  'comment.replyPerDay': [0, 10],
  'comment.scanEveryMin': [5, 720],
  'at.scanEveryMin': [1, 60],
  'at.perDayMax': [0, 100],
  // 认识其他人（2026-11-23）：上限不是为了省空间，是为了别让一天几千字的群聊
  // 把「她对这个人的印象」冲成流水账；下限 1 条，写 0 等于关，关这件事走 enabled。
  'people.others.perDayMax': [1, 50],
  'people.others.charMax': [50, 2000],
  'people.others.perPersonPerDay': [1, 10],
  // 留东西（2026-11-23，用户 m01320）：原来写死 2，改成可调。
  // 下限 1：0 等于当天一件都不许留，那件事该走别的开关，不该藏在这里。
  'works.versionsPerDay': [1, 20],
  'chat.rotateAfter': [0, 500],
  'chat.carry': [0, CARRY_MAX],
  'chat.replyChars': [0, 2000],
  'chat.replyWaitMs': [1_000, 180_000],
  'rooms.groupRotateDays': [0, 365],
  // 2026-11-15：下限 600 → 1800（600 字装不下现在的身份段）。提高下限会把手存 600–1799 的老值抬到 1800，
  // 这是本轮唯一会动到老用户的值，用户已知并接受。
  'memory.docBudget': [1800, 8000],
  'memory.sleepEveryDays': [0, 60],
  'memory.sleepKeep': [0, 100],
  'memory.beliefsShown': [1, 8],
  'memory.hearEvery': [0, 50],
  'rules.holdDays': [1, 30],
  'rules.cooldownDays': [1, 30],
  // issue #69 / PR #76：卡面一直是 1–24，后端却放到 0–240，写进 0 等于关掉「安静多久」。
  // 2026-11-22（用户 m00851）：新键按分钟，10 分钟–24 小时；老键保留给旧客户端。
  'proactive.quietMinutes': [10, 24 * 60],
  // 2026-11-15：这一项原来不在 LIMITS 里（只有 proactive.js 自己夹 0–12），两边写法不一致，补进来对齐。
  'proactive.maxPerDay': [0, 12],
  // 消耗类上限（2026-11-23，用户 m05101）：日限抬到 20、周限到 100；0 在日限是「不做」，在周限是「不限」。
  'proactive.consumePerDay': [0, 20],
  'proactive.consumePerWeek': [0, 100],
  // 自动备份（2026-11-14）：1 是最勤的档（一天一份）；0 不用留，关这件事走 enabled。
  'backup.everyDays': [1, 30],
  'backup.keep': [1, 60],
  // 云端备份（2026-11-14）：节奏跟本地历史档同量级，云端空间比本地金贵，上限收窄。
  'cloud.everyDays': [1, 30],
  'cloud.keep': [1, 60],
  // 桥的投递口（1.0.6）：0 = 关；开就是标准端口段，别让 65536 这种值悄悄变成 NaN。
  'bridge.port': [0, 65535],
}

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

function getPath(obj, dotted) {
  return dotted.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj)
}

function setPath(obj, dotted, val) {
  const parts = dotted.split('.')
  const last = parts.pop()
  let cur = obj
  for (const p of parts) {
    if (typeof cur[p] !== 'object' || cur[p] === null || Array.isArray(cur[p])) cur[p] = {}
    cur = cur[p]
  }
  cur[last] = val
}

/**
 * @param {unknown} v
 * @param {readonly number[]} range
 * @param {number} dflt
 */
function clampNum(v, range, dflt) {
  const [lo, hi] = range
  const n = Number(v)
  if (!Number.isFinite(n)) return dflt
  return Math.max(lo, Math.min(hi, n))
}

/**
 * 按 DEFAULTS 的形状补全（新增键自动出现，旧配置不会缺字段）。
 * 同时**保留 actual 里 DEFAULTS 没有的键**：用户自己往后加的自定义项不能因为
 * 插件版本没跟上就被吃掉（这是「配置可扩展」的底线）。
 */
function fillDefaults(defaults, actual) {
  if (Array.isArray(defaults)) {
    return Array.isArray(actual) ? actual.filter((x) => typeof x === 'string').map((s) => s.trim()).filter(Boolean) : [...defaults]
  }
  if (defaults && typeof defaults === 'object') {
    const out = {}
    const act = actual && typeof actual === 'object' && !Array.isArray(actual) ? actual : {}
    for (const [k, v] of Object.entries(defaults)) {
      out[k] = fillDefaults(v, act[k])
    }
    for (const [k, v] of Object.entries(act)) {
      if (!(k in out)) out[k] = v
    }
    return out
  }
  return actual === undefined || actual === null ? defaults : actual
}

/**
 * 最近一次 loadConfig / updateConfig 归一化过的配置（同步可用）。
 *
 * 给同步函数用：如果等不了 await 读盘（systemPrompt.section 的 text() 就是这种），
 * 又需要知道某个开关，就读这里。没读过盘时是 null——调用方自己决定缺省值，
 * 别在这猜。
 */
/** @type {import('./types.js').FishConfig | null} */
let lastConfig = null

/**
 * 按家分开记（issue #213）：以前是进程级单槽，两个家同进程跑时后读的覆盖前一个，
 * 同步入口（cue / match / make）于是拿到别人家的配置——`works.keepVersions` 串家
 * 会把这家该留的旧版删掉。没有 root 的旧调用照旧拿最近读到的那份。
 */
const cachesByRoot = new Map()

export function configCache(root = '') {
  const key = String(root ?? '')
  // 带了 root 就只认这个家：没读过就是空，不能退到 lastConfig——那可能是别人家的
  // 配置（issue #213 同一类串家）。只有不带 root 的旧调用才继续拿最近读到的那份。
  return key ? (cachesByRoot.get(key) ?? null) : lastConfig
}

/** 界面展示分项偏好，缺省按开启算。这里不把总开关和后端状态写回子键。 */
export function cuePreferences(cue) {
  return {
    enabled: cue?.enabled !== false,
    judge: cue?.judge !== false,
    flash: cue?.flash !== false,
    material: cue?.material !== false,
    withExternalMemory: cue?.withExternalMemory === true,
  }
}

/**
 * 规范化 + 夹值。永远返回一个可用的完整配置。
 * @param {Record<string, any> | null} [raw]
 * @returns {import('./types.js').FishConfig}
 */
export function normalizeConfig(raw = {}) {
  const cfg = fillDefaults(DEFAULTS, raw || {})

  for (const [key, range] of Object.entries(LIMITS)) {
    const cur = getPath(cfg, key)
    setPath(cfg, key, Math.round(clampNum(cur, range, getPath(DEFAULTS, key))))
  }

  // 时间窗：两个合法 HH:MM 且 起 != 止；跨零点（22:00–02:00）也允许
  cfg.window = validWindow(cfg.window, DEFAULTS.window)
  // 多段醒着时段（2026-11-30，用户 m01985）：`windows` 是全量，`window` 是第一段。
  // 只写了 `window` 的老配置、老客户端照旧能用；两处对不上时以 `windows` 为准，
  // 再把第一段同步回 `window`，别的读取点不会读到两个不同的作息。
  cfg.windows = validWindows(cfg.windows, cfg.window)
  cfg.window = [...cfg.windows[0]]

  cfg.growthDays = Math.round(cfg.growthDays)
  // 主人的代词（0.9.9，issue #127）：只认 他 / 她 / TA，认不出来退回「他」。
  cfg.owner = { ...DEFAULTS.owner, ...(cfg.owner && typeof cfg.owner === 'object' && !Array.isArray(cfg.owner) ? cfg.owner : {}) }
  cfg.owner.pronoun = normalizePronoun(cfg.owner.pronoun)
  // 可选的称呼 owner.slotName（见 lib/pronoun.js normalizeSlotName）。没写就不加这个键；写了认不出存成空串（等于没有）。
  if (Object.hasOwn(cfg.owner, 'slotName')) cfg.owner.slotName = normalizeSlotName(cfg.owner.slotName)
  // 可选的 owner.namePronoun：认称呼时哪个代称算指主人（见 lib/derive.js namePronounOf）。
  // 没写就不加这个键（跟着 pronoun 走）；写了认不出存成空串，等于没写——不能收成「他」，那会改掉行为。
  if (Object.hasOwn(cfg.owner, 'namePronoun')) {
    const s = String(cfg.owner.namePronoun ?? '').trim()
    cfg.owner.namePronoun = s && (s === '他' || normalizePronoun(s) !== '他') ? normalizePronoun(s) : ''
  }
  // 她的第三人称（1.0.1，issue #139）：只认 她 / 他 / 祂，认不出来退回「她」。
  cfg.self = { ...DEFAULTS.self, ...(cfg.self && typeof cfg.self === 'object' && !Array.isArray(cfg.self) ? cfg.self : {}) }
  cfg.self.pronoun = normalizeSelfPronoun(cfg.self.pronoun)
  cfg.diary = { ...DEFAULTS.diary, ...cfg.diary }
  cfg.diary.visible = Boolean(cfg.diary.visible)
  cfg.diary.enabled = Boolean(cfg.diary.enabled)

  // 观测站（2026-12-04）：只认明确的 true。缺项、字符串、数字一律算关——
  // 第二套界面要是自己开了，他打开设置页会先愣一下「这是哪来的」。
  cfg.webui = { ...DEFAULTS.webui, ...(cfg.webui && typeof cfg.webui === 'object' && !Array.isArray(cfg.webui) ? cfg.webui : {}) }
  cfg.webui.enabled = cfg.webui.enabled === true

  // 她留下的东西（2026-11-23，issue #176）：只把明确的 false 留下，其它值一律当 true。
  // 老配置里没有这一项 = 保留每一版，和以前一样；读不出来的坏值也不该悄悄改成只留一版。
  cfg.works = { ...DEFAULTS.works, ...(cfg.works && typeof cfg.works === 'object' && !Array.isArray(cfg.works) ? cfg.works : {}) }
  cfg.works.keepVersions = cfg.works.keepVersions !== false

  // 「没查就说查过」的观察（2026-12-04）：只认明确的 false，其它值一律当开。
  // 跟 keepVersions 反着来是有意的——它默认开着没有代价（只落一行 meta、不改她的话），
  // 老配置里没有这一项时应该直接是观察中的状态，不用谁去手动打开。
  cfg.claim = { ...DEFAULTS.claim, ...(cfg.claim && typeof cfg.claim === 'object' && !Array.isArray(cfg.claim) ? cfg.claim : {}) }
  cfg.claim.unchecked = cfg.claim.unchecked !== false

  // 黑名单：去重、去空、保序（用户以后往数组里 push 就行，加一条不用改代码）
  cfg.avoid = { ...DEFAULTS.avoid, ...cfg.avoid }
  cfg.avoid.keywords = dedupe(cfg.avoid.keywords)
  cfg.avoid.upMids = dedupe(cfg.avoid.upMids)

  // 刷站：布尔严格化 + 关键词去重（同上，可追加）+ 上网时段自校验
  cfg.browse = { ...DEFAULTS.browse, ...cfg.browse }
  cfg.browse.enabled = Boolean(cfg.browse.enabled)
  cfg.browse.voices = cfg.browse.voices !== false
  cfg.browse.keywords = dedupe(cfg.browse.keywords)
  // 上网时段（issue #86 第 2 条）：null = 跟着醒来时段走（默认就是跟随）。
  // 存了一个坏值时也退成跟随——退到「自己的默认」会让她在睡着时被安排出门。
  cfg.browse.window = cfg.browse.window == null
    ? null
    : validWindow(cfg.browse.window, cfg.window)
  // 自动整理的窗口（2026-12-05，issue #208）：不是 1–60 就回落到便条那个 7 天。
  // 0 或空不该变成「一条都不念」，那和「关掉整理」是两件事。
  {
    const d = Number(cfg.browse.pendingDays)
    cfg.browse.pendingDays = Number.isFinite(d) && d > 0
      ? Math.max(1, Math.min(60, Math.floor(d)))
      : DEFAULTS.browse.pendingDays
  }
  // 和醒来时段一模一样等于跟随：只存一份，改了醒来时段它也会跟着动。
  if (Array.isArray(cfg.browse.window)
    && cfg.browse.window[0] === cfg.window[0] && cfg.browse.window[1] === cfg.window[1]) {
    cfg.browse.window = null
  }

  // 请求节奏：夹值已由 LIMITS 做过，这里只保证是对象（老配置里没有这一组）
  cfg.bili = { ...DEFAULTS.bili, ...cfg.bili }
  // issue #62 / PR #72：上网总闸也严格化成布尔。没经过 normalize 的配置按「开」算，
  // 所以这里只把明确的 false 留下，其它值统一成 true。
  cfg.bili.enabled = cfg.bili.enabled !== false
  // 读字幕的开关：同样只把明确的 false 留下（老配置里没有这一项 = 开）。
  cfg.bili.sub = cfg.bili.sub !== false
  // 一次读多少（2026-11-21）：只认两档，坏值/老配置一律退回 page。
  cfg.bili.read = SUB_READS.includes(String(cfg.bili.read)) ? String(cfg.bili.read) : 'page'

  // 提醒：布尔严格化 + lastShown 只收字符串（它的值是日期键，不是数字）
  cfg.notify = { ...DEFAULTS.notify, ...cfg.notify }
  cfg.notify.enabled = Boolean(cfg.notify.enabled)
  cfg.notify.lastShown = String(cfg.notify.lastShown ?? '')

  // 说话（写操作）：布尔严格化 + 时段自校验（坏值回退到自己的默认，不跟着 window 变）
  cfg.comment = { ...DEFAULTS.comment, ...cfg.comment }
  cfg.comment.enabled = Boolean(cfg.comment.enabled)
  cfg.comment.replyToReplies = Boolean(cfg.comment.replyToReplies)
  cfg.comment.atOwner = cfg.comment.atOwner !== false
  cfg.comment.lastScanAt = String(cfg.comment.lastScanAt ?? '')
  {
    const cw = Array.isArray(cfg.comment.window) ? cfg.comment.window : DEFAULTS.comment.window
    cfg.comment.window = validWindow(cw, DEFAULTS.comment.window)
  }

  // 有人 @ 她（2026-11-11）：开关布尔严格化；两个内部时间戳只收字符串
  cfg.at = { ...DEFAULTS.at, ...cfg.at }
  cfg.at.enabled = Boolean(cfg.at.enabled)
  cfg.at.others = cfg.at.others !== false
  cfg.at.ownerWake = cfg.at.ownerWake !== false
  cfg.at.lastScanAt = String(cfg.at.lastScanAt ?? '')
  cfg.at.backoffUntil = String(cfg.at.backoffUntil ?? '')

  // 认识其他人（2026-11-23，认识人 S2-a）：两层的对象都要展开，
  // 老配置里根本没有这一组，坏值一律退回 DEFAULTS（别让 "yes" 这种字符串当开关用）。
  cfg.people = { ...DEFAULTS.people, ...(cfg.people && typeof cfg.people === 'object' && !Array.isArray(cfg.people) ? cfg.people : {}) }
  cfg.people.others = {
    ...DEFAULTS.people.others,
    ...(cfg.people.others && typeof cfg.people.others === 'object' && !Array.isArray(cfg.people.others) ? cfg.people.others : {}),
  }
  cfg.people.others.enabled = Boolean(cfg.people.others.enabled)
  // S2-b（2026-11-23，用户 m03903）：同一个严格化，坏值不当开关用。
  cfg.people.others.rememberOthers = Boolean(cfg.people.others.rememberOthers)
  // 量闸是硬上限，不开放成旋钮：写错类型或超出范围就退回默认，不让它变成「调大就能多存别人」。
  const clampOther = (v, lo, hi, bad) => {
    const n = Math.trunc(Number(v))
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : bad
  }
  cfg.people.others.othersPerDayMax = clampOther(cfg.people.others.othersPerDayMax, 1, 20, DEFAULTS.people.others.othersPerDayMax)
  cfg.people.others.othersCharMax = clampOther(cfg.people.others.othersCharMax, 40, 400, DEFAULTS.people.others.othersCharMax)
  cfg.people.others.othersPerPersonPerDay = clampOther(cfg.people.others.othersPerPersonPerDay, 1, 3, DEFAULTS.people.others.othersPerPersonPerDay)

  // 出门：只存一个布尔（老配置里没有这一组）
  cfg.outing = { ...DEFAULTS.outing, ...cfg.outing }
  cfg.outing.ack = Boolean(cfg.outing.ack)

  // 主动说话（0.8.1 本机实验）：布尔严格化 + 数值夹紧（夹紧规则真身在 proactive.js）
  cfg.proactive = { ...DEFAULTS.proactive, ...cfg.proactive }
  // 2026-11-22（用户 m00851）：老配置只有 minIdleHours（小时），这里一次性换算成分钟。
  // 新键存在时以新键为准；换算后仍按 10–1440 夹一次。
  if (raw?.proactive?.quietMinutes === undefined && raw?.proactive?.minIdleHours !== undefined) {
    cfg.proactive.quietMinutes = Math.round(clampNum(Number(raw.proactive.minIdleHours) * 60, [10, 24 * 60], 360))
  }
  // 旧键只用于这一次换算；不再留在规范化后的配置里，免得没有默认值的幽灵键被 LIMITS 写回 NaN。
  delete cfg.proactive.minIdleHours
  cfg.memory.selfWake = cfg.memory.selfWake !== false
  cfg.memory.backend = typeof cfg.memory.backend === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(cfg.memory.backend) ? cfg.memory.backend : 'native'
  cfg.updates = { channel: cfg.updates?.channel === 'beta' ? 'beta' : 'release' }
  cfg.memory.prefetch = cfg.memory.prefetch !== false
  cfg.memory.approvedTools = cfg.memory.approvedTools && typeof cfg.memory.approvedTools === 'object' && !Array.isArray(cfg.memory.approvedTools)
    ? Object.fromEntries(Object.entries(cfg.memory.approvedTools).map(([key, value]) => [key, Array.isArray(value) ? value.filter(name => typeof name === 'string').slice(0, 64) : []]))
    : {}
  cfg.memory.paused = cfg.memory.paused === true
  // 连续记忆（2026-12-05，用户 m02670 / m02712）：只存一个布尔，坏值不当开关用。
  cfg.soul = { ...DEFAULTS.soul, ...(cfg.soul && typeof cfg.soul === 'object' && !Array.isArray(cfg.soul) ? cfg.soul : {}) }
  cfg.soul.enabled = cfg.soul.enabled === true
  // 心情与画面（1.2.0）：同样只认明确 true；老配置里没有这两组，不能因为
  // 「读到了 undefined」就当成开。
  cfg.mood = { ...DEFAULTS.mood, ...(cfg.mood && typeof cfg.mood === 'object' && !Array.isArray(cfg.mood) ? cfg.mood : {}) }
  cfg.mood.enabled = cfg.mood.enabled === true
  cfg.scene = { ...DEFAULTS.scene, ...(cfg.scene && typeof cfg.scene === 'object' && !Array.isArray(cfg.scene) ? cfg.scene : {}) }
  cfg.scene.enabled = cfg.scene.enabled === true
  // 原文档案（1.3.0）：默认关；群聊默认不记；maxMB 只做软提醒，不在这里删数据。
  cfg.archive = { ...DEFAULTS.archive, ...(cfg.archive && typeof cfg.archive === 'object' && !Array.isArray(cfg.archive) ? cfg.archive : {}) }
  cfg.archive.enabled = cfg.archive.enabled === true
  cfg.archive.includeGroup = cfg.archive.includeGroup === true
  // 第三方登记的来源也会让 provider 合法；登记表是只读快照，不改变内置三档的语义。
  // （2026-12-14，用户 m06838）
  cfg.archive.provider = ['auto', 'native', 'trillion', ...getArchiveSources().map((s) => s.id)].includes(cfg.archive.provider)
    ? cfg.archive.provider
    : 'auto'
  cfg.archive.trillionChoice = ['unset', 'local', 'trillion', 'both'].includes(cfg.archive.trillionChoice)
    ? cfg.archive.trillionChoice
    : 'unset'
  cfg.archive.maxMB = Math.max(0, Math.min(20480, Number(cfg.archive.maxMB) || 500))
  cfg.archive.hearEveryAdjusted = cfg.archive.hearEveryAdjusted === true
  cfg.archive.oldImportAsDesk = cfg.archive.oldImportAsDesk === true
  cfg.archive.backfillCurrent = cfg.archive.backfillCurrent === true
  // 旧版本留下的 keepDays 不再生效，也不继续写回配置。
  delete cfg.archive.keepDays
  // 书架：默认关，关着时 her_shelf 不注册，提示词里也不出现。
  cfg.shelf = { ...DEFAULTS.shelf, ...(cfg.shelf && typeof cfg.shelf === 'object' && !Array.isArray(cfg.shelf) ? cfg.shelf : {}) }
  cfg.shelf.enabled = cfg.shelf.enabled === true
  // 0.9.7 T1：回声开关。只认 true/false，缺省按开。写成字符串"false"也当开——
  // 这里不是解析用户意图的地方，界面只发布尔。
  cfg.memory.echo = cfg.memory.echo !== false
  cfg.drive = { enabled: cfg.drive?.enabled !== false }
  cfg.interest = { enabled: cfg.interest?.enabled !== false }
  // sleepFacts 只在明写了 false 时留下这个键，没动过的配置形状不变。
  cfg.dream = {
    enabled: cfg.dream?.enabled !== false,
    ...(cfg.dream?.sleepFacts === false ? { sleepFacts: false } : {}),
  }
  // 未动过的分项不落盘，保留老配置只写总开关的语义。
  const cueOld = cfg.cue ?? {}
  const cueMaster = cueOld.enabled !== false
  cfg.cue = {
    enabled: cueMaster,
    ...(cueOld.judge === undefined ? {} : { judge: cueOld.judge !== false }),
    ...(cueOld.flash === undefined ? {} : { flash: cueOld.flash !== false }),
    ...(cueOld.material === undefined ? {} : { material: cueOld.material !== false }),
    withExternalMemory: cueOld.withExternalMemory === true,
  }
  // 比对器冷却：整数天，0–14；没写就是 3。只有 config.json 认这个键。
  cfg.match = {
    cooldownDays: cfg.match?.cooldownDays === '' || cfg.match?.cooldownDays === null || cfg.match?.cooldownDays === undefined
      ? 3
      : Math.round(clampNum(cfg.match.cooldownDays, [0, 14], 3)),
    dayMax: cfg.match?.dayMax === '' || cfg.match?.dayMax === null || cfg.match?.dayMax === undefined
      ? 2
      : Math.round(clampNum(cfg.match.dayMax, [1, 5], 2)),
  }
  cfg.proactive.enabled = Boolean(cfg.proactive.enabled)

  // 她的工具面：preset 名 trim（空 = 建会话时按 `standard` 打开，不再跟宿主当前选中走；
  // 2026-12-04 外部报告：宿主默认是 PTC 时，空值会让换房后的工具面整片被吃空），
  // allow 去重去空。不改 allow 的语义——它只是"额外放行"，真正的收窄由 preset 完成。
  cfg.tools = { ...DEFAULTS.tools, ...cfg.tools }
  cfg.tools.preset = String(cfg.tools.preset ?? '').trim()
  cfg.tools.restrict = cfg.tools.restrict !== false
  cfg.tools.allow = dedupe(cfg.tools.allow)
  // 只有明写了 true 才算开：老配置没有这个键，照缺省关（2026-12-30，用户 m06519）。
  cfg.tools.fromPlugins = cfg.tools.fromPlugins === true
  // 「什么时候想起它」（2026-12-05，issue #208）：工具名 → 一句话处境。
  // 只决定她读到的处境句怎么写，不是人格旋钮，也不改变她能调什么
  // （能调什么仍只看 allow 与收窄）。写坏的键值一律丢掉，不留半截。
  cfg.tools.hints = cleanHints(cfg.tools.hints)
  // 维护出口（2026-12-06，用户 m02047）：整机开关只认明确的 true；目录只认
  // 绝对路径、去掉空串与盘根。盘根（`D:\`）等于整机放行，而这个键本来就是为了
  // 「在这台机器上修插件」留的窄口，没必要再留一个一键全开的写法。
  cfg.tools.showForeign = cfg.tools.showForeign === true
  // 绝对路径跨平台：Windows 盘符与 UNC 路径带反斜杠，macOS/Linux 的绝对路径只带前导 `/`；
  // 只认 `[\\/]` 会把 posix 路径整批丢掉（审计 G03-07）。盘根（`D:\`、`/`）仍不要。
  const isAbsoluteDir = (d) => (/^[A-Za-z]:[\\/]/.test(d) && !/^[A-Za-z]:[\\/]?$/.test(d))
    || /^\\\\[^\\]/.test(d) || /^\/[^/]/.test(d)
  cfg.tools.showForeignDirs = (Array.isArray(cfg.tools.showForeignDirs) ? cfg.tools.showForeignDirs : [])
    .map((d) => String(d ?? '').trim())
    .filter((d) => d.length > 3 && isAbsoluteDir(d))
    .slice(0, 10)

  // 对话与界面（2026-10-25）：replyChars 由 LIMITS 夹值，这里只补布尔严格化
  cfg.chat = { ...DEFAULTS.chat, ...cfg.chat }
  cfg.chat.anchor = cfg.chat.anchor === true
  // 时区只留能真正解析的 IANA 名；写坏退回空串（跟系统时区），不把错的钉进文件。
  const zone = String(cfg.chat.timezone ?? '').trim()
  let zoneOk = ''
  if (zone) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(0)
      zoneOk = zone
    } catch {
      zoneOk = ''
    }
  }
  cfg.chat.timezone = zoneOk
  cfg.chat.clock = ['auto', 'on', 'off'].includes(cfg.chat.clock) ? cfg.chat.clock : 'auto'
  cfg.rooms = { ...DEFAULTS.rooms, ...cfg.rooms }
  cfg.prompt = { ...DEFAULTS.prompt, ...cfg.prompt }
  cfg.prompt.quietForeignMemory = cfg.prompt.quietForeignMemory === true
  cfg.prompt.orderVolatileSections = cfg.prompt.orderVolatileSections !== false
  cfg.ui = { ...DEFAULTS.ui, ...cfg.ui }
  cfg.ui.ownerHintDismissed = Boolean(cfg.ui.ownerHintDismissed)

  // 桥的投递口（1.0.6，2026-11-19 用户 m00805）：只收 0 或合法端口。
  // 夹值已由 LIMITS 的 `bridge.port` 做过，这里只保证是整数对象，坏值退成 0（不开）。
  cfg.bridge = { ...DEFAULTS.bridge, ...(cfg.bridge && typeof cfg.bridge === 'object' && !Array.isArray(cfg.bridge) ? cfg.bridge : {}) }
  {
    const n = Math.round(Number(cfg.bridge.port))
    cfg.bridge.port = Number.isFinite(n) && n > 0 && n <= 65535 ? n : 0
    // 桥的目录（1.1.1）：只接受非空字符串，去重、最多 20 条。这是「哪些目录里的
    // 会话可能是桥建的」，**不是身份**——身份仍只认会话 id + 那一封来信 / /claim。
    const dirs = Array.isArray(cfg.bridge.dirs) ? cfg.bridge.dirs : []
    const seen = new Set()
    cfg.bridge.dirs = dirs
      .map((d) => String(d ?? '').trim())
      .filter((d) => {
        if (!d) return false
        const k = d.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
        if (seen.has(k)) return false
        seen.add(k)
        return true
      })
      .slice(0, 20)
    cfg.bridge.claim = cfg.bridge.claim === true
    cfg.bridge.token = String(cfg.bridge.token ?? '').trim().slice(0, 512)
    // 谁是他（1.1.7）：只接受非空字符串，去重、最多 20 条、每条 120 字。
    // 这和 dirs 一样只是「给桥核对的名单」，不进身份、不进提示词；
    // 空数组必须在 normalize 之后仍然是空数组——老配置不能因为升级多出一条。
    const ownerIds = Array.isArray(cfg.bridge.ownerIds) ? cfg.bridge.ownerIds : []
    const seenIds = new Set()
    cfg.bridge.ownerIds = ownerIds
      .map((v) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 120))
      .filter((v) => {
        if (!v || seenIds.has(v)) return false
        seenIds.add(v)
        return true
      })
      .slice(0, 20)
  }

  // 自动备份（2026-11-14）：开关布尔严格化，everyDays / keep 已由 LIMITS 夹过，
  // lastAt 只收字符串（它的值是 ISO 时间，不是数字）。
  cfg.privacy = { ...DEFAULTS.privacy, ...(cfg.privacy && typeof cfg.privacy === 'object' && !Array.isArray(cfg.privacy) ? cfg.privacy : {}) }
  // 三态布尔（2026-12-04，用户 m01166）：true / false 原样留，别的（缺省、null、串值）变成 null = 没配过、走自动。
  // 这里**不能**像以前那样一律 `=== true`——那会把「关」和「没配过」压成同一个值，自动打开就永远不可能发生。
  cfg.privacy.sharedSession = cfg.privacy.sharedSession === true ? true : cfg.privacy.sharedSession === false ? false : null
  cfg.privacy.hideOnlyInGroup = cfg.privacy.hideOnlyInGroup === true

  cfg.backup = { ...DEFAULTS.backup, ...cfg.backup }
  cfg.backup.enabled = cfg.backup.enabled !== false
  // 凭据开关（2026-11-16，用户 m00712）：只有明确写 true 才带；缺省、旧配置、串值一律按不带。
  cfg.backup.withSecrets = cfg.backup.withSecrets === true
  cfg.backup.lastAt = String(cfg.backup.lastAt ?? '')

  // 云端备份（2026-11-14）：目标是列表，形状的校验在 cloudtargets.js 里，
  // 这里只做「组级」的布尔/字符串规整——加一个字段不用回来改这里。
  // ⚠️ targets 必须直接从 raw 取：fillDefaults 对数组只认字符串（那是给 keywords 这类用的），
  // 对象数组会被它整个清空。踩过一次，配置里刚加的目标当场消失。
  const rawTargets = raw && typeof raw === 'object' && raw.cloud && typeof raw.cloud === 'object' ? raw.cloud.targets : undefined
  cfg.cloud = { ...DEFAULTS.cloud, ...cfg.cloud }
  cfg.cloud.enabled = cfg.cloud.enabled === true
  cfg.cloud.encrypt = cfg.cloud.encrypt !== false
  cfg.cloud.latestUp = cfg.cloud.latestUp === true
  cfg.cloud.passHint = String(cfg.cloud.passHint ?? '')
  cfg.cloud.lastAt = String(cfg.cloud.lastAt ?? '')
  cfg.cloud.lastName = String(cfg.cloud.lastName ?? '')
  cfg.cloud.targets = normTargets(rawTargets)

  return cfg
}

/**
 * 时段问题：返回 '' 表示可用，否则是一句给人看的原因。
 * 保存接口用它当场拒收；读取旧配置时 validWindow 仍会回退，不能因为一个坏字段打不开。
 */
export function windowProblem(w) {
  if (!Array.isArray(w) || w.length !== 2) return '时段要写成 [开始, 结束] 两个时间'
  const a = String(w[0] ?? '')
  const b = String(w[1] ?? '')
  if (!TIME_RE.test(a) || !TIME_RE.test(b)) return '时间要写成 HH:MM（比如 08:00）'
  if (a === b) return '开始和结束不能是同一时刻。要全天，请设 00:00–23:59。'
  return ''
}

/**
 * 时段校验：两个合法 HH:MM 且起止不同。
 * 坏值一律回退到**它自己的默认**，不跟着别的时段走
 * （否则把"醒来时间"改坏会顺手把"上网时间"也改掉）。
 */
function validWindow(w, fallback) {
  if (!windowProblem(w)) return [String(w[0]), String(w[1])]
  return [...fallback]
}

function dedupe(arr) {
  const seen = new Set()
  const out = []
  for (const x of Array.isArray(arr) ? arr : []) {
    const s = String(x ?? '').trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

/**
 * 白名单里那些工具的处境句 → 干净的 `{ 名字: 一句话 }`（2026-12-05，issue #208）。
 *
 * 规矩跟文档里那三条一致：只留处境（不写参数），一句最多 30 字，最多 40 条。
 * 多出来的按插入顺序截掉尾巴——齐不齐由人自己看，不在这里排序。
 */
function cleanHints(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  let n = 0
  for (const [k, v] of Object.entries(raw)) {
    if (n >= 40) break
    const name = String(k ?? '').trim().slice(0, 80)
    const hint = String(v ?? '').trim().slice(0, 30)
    if (!name || !hint) continue
    if (Object.hasOwn(out, name)) continue
    out[name] = hint
    n += 1
  }
  return out
}

/**
 * 白名单输入 → 名字数组（纯函数）。
 * 分隔符与界面一致：半角/全角逗号、空格、换行都算，去重保序。
 */
export function parseToolNames(input) {
  // 数组也要再拆一次：界面偶尔会把「一项里带逗号」的东西整条提上来，
  // 拼错的名字就这样混过形状校验，最后整条收窄失效。
  const raw = (Array.isArray(input) ? input : [input]).flatMap((x) => String(x ?? '').split(/[,，\s]+/))
  const seen = new Set()
  const out = []
  for (const x of raw) {
    const s = String(x ?? '').trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

/**
 * 白名单校验（纯函数）：拼错的字母、根本不存在的工具 → unknown，**不许保存**。
 *
 * 为什么必须挡（2026-10-24 查明）：宿主 `tools.restrict({ allow })` 遇到不认识的名字会
 * 抛错，整条收窄当场不生效——她会退回全量工具面。所以这里宁可不让存。
 *
 * `known` 传 null（拿不到名单）时只做形状校验，返回 checked:false，
 * 不把「不知道」当成「不存在」。
 *
 * `saved` 是盘上已有的名字：不再核对，直接算对（下刀时宿主不认得的会被剔掉，不会整条失效）。
 */
export function validateToolNames(input, known, saved = []) {
  const names = parseToolNames(input)
  const list = Array.isArray(known) ? known.map((x) => String(x)) : null
  const knownSet = list && list.length ? new Set(list) : null
  const savedSet = new Set((Array.isArray(saved) ? saved : []).map((x) => String(x)))
  const unknown = []
  for (const n of names) {
    if (savedSet.has(n)) continue
    // 工具名一律小写 + 数字 + 下划线（宿主注册名就是这个形状）
    if (!/^[a-z][a-z0-9_-]*$/.test(n)) { unknown.push(n); continue }
    if (knownSet && !knownSet.has(n)) unknown.push(n)
  }
  return { ok: unknown.length === 0, names, unknown, checked: Boolean(knownSet) }
}

/**
 * 保存前的清洗（0.8.3，2026-10-31 issue #14 @ming-fish）：把「这台机器上确实没有」
 * 的名字丢掉，其余照常留下。
 *
 * 为什么不再整表拒绝：设置页的自动保存是**整表提交**，一个人手改过的 `config.json` 里
 * 只要留着一个早就没有的工具名，就会让整页所有设置都存不进去，而界面上的提示还指着
 * 「插件这一版还没接上它」——方向完全错了。他遇到的那个名字是裸的 `delete`。
 *
 * 丢弃不等于放过：丢掉的名字会随 `dropped` 原样回给界面，用户看得到自己少了什么，
 * 拼错的字母也不会悄悄生效。用户自己手输白名单的那条路（`saveTools`）仍然严格拦，
 * 因为那时候是**他刚敲进去的字**，该当场告诉他打错了。
 *
 * `saved` 是盘上已有的名字，一律留着：人已经放行过一次，此刻没见到只说明那个插件还没加载、
 * 或她的会话还没起来。以前照样丢，改一个不相干的设置就把 im_send 从名单里删了。
 */
export function sanitizeToolNames(input, known, saved = []) {
  const check = validateToolNames(input, known, saved)
  const drop = new Set(check.unknown)
  const names = check.names.filter((n) => !drop.has(n))
  return { names, dropped: check.unknown, checked: check.checked }
}

/** 读配置（文件不存在时返回默认值，不写盘） */
export async function loadConfig(root) {
  const { raw, corrupt } = await readConfigStatus(root)
  let res
  if (corrupt) {
    res = { config: normalizeConfig({}), fresh: false, broken: true }
  } else if (raw === null) {
    res = { config: normalizeConfig({}), fresh: true, broken: false }
  } else {
    let broken = false
    try {
      res = { config: normalizeConfig(raw), fresh: false, broken }
    } catch {
      broken = true
      res = { config: normalizeConfig({}), fresh: false, broken }
    }
  }
  // 每次读配置都把节奏推给 bili 客户端：设置页保存后下一次请求就是新间隔，
  // 不用重启插件。失败也不能连累读配置本身。
  try {
    setPacing(res.config?.bili)
  } catch {
    /* 节奏挂了不影响读配置 */
  }
  lastConfig = res.config
  cachesByRoot.set(String(root ?? ''), res.config)
  return res
}

/** 合并式更新：只改你传的键，其余保持。传未知键会原样存下（向前兼容）。
 *  patch 也可以是函数：在配置锁内收到当前配置，返回要合并的补丁（读—改—写原子）。 */
export async function updateConfig(patch, root) {
  // 排队：设置页存一项、定时器同时记一个时间戳时，两边读到同一份旧配置，
  // 后写的会把先写的那一项改回去。
  return mutateJson(paths(root).config, async () => {
    const { config: cur, broken } = await loadConfig(root)
    // 坏掉的 config.json 不能被默认值整份覆盖：设置页保存/后台时间戳写入一律拒绝，
    // 先让主人修好或备份原文件（2026-12-17 审计 G03-04）。
    if (broken) {
      const err = /** @type {any} */ (new Error('config.json 无法读取，请先修复配置文件后重试'))
      err.code = 'CONFIG_BROKEN'
      throw err
    }
    const realPatch = typeof patch === 'function' ? await patch(cur) : patch
    const merged = deepMerge(cur, realPatch && typeof realPatch === 'object' ? realPatch : {})
    // 「什么时候想起它」是整表提交（设置页 textarea 一行一条）：这一份里没有的键，
    // 就是用户删掉了。deepMerge 会把盘上原有的键粘回来，删一行在协议上根本没法表达
    // ——用户删完再存，那条还在，界面上看起来「删不掉」（2026-12-06 用户反馈）。
    // 整表替换是安全的：全仓只有设置页会带 `tools.hints`；定时器、日记开关那些调用
    // 只传标量/数组。`cleanHints` 只管 trim/截断/上限，不管删，所以替换得放它前面。
    if (realPatch && typeof realPatch === 'object' && realPatch.tools && typeof realPatch.tools === 'object'
        && Object.hasOwn(realPatch.tools, 'hints')) {
      merged.tools = { ...(merged.tools || {}) }
      merged.tools.hints = realPatch.tools.hints && typeof realPatch.tools.hints === 'object' && !Array.isArray(realPatch.tools.hints)
        ? realPatch.tools.hints
        : {}
    }
    const next = normalizeConfig(merged)
    // issue #128（C）：改成长周期会把阶段按新周期重算，可能比之前低。改之前把
    // 「当时的阶段」记成一条 meta，derive 的 `stagePeak` 只认这些记录——界面上那句
    // 「曾到第 N 阶段」才有出处，也不会被 0.9.8 写下的、没压门的偏高 stage 带偏。
    // 写失败不挡配置保存：少一句「曾到过」，总好过设置存不下去。
    if (Number(next.growthDays) !== Number(cur.growthDays)) {
      try {
        const { events } = await readEvents(root)
        const before = deriveSelf(events, { growthDays: cur.growthDays, owner: cur.owner })
        await appendEvent(
          { type: 'meta', text: `stage-was:${before.stage}` },
          { day: before.day, stage: before.stage, source: 'system' },
          root,
        )
      } catch { /* 见上：这条只是留痕，不是保存的前置条件 */ }
    }
    await writeConfig(next, root)
    // 仅发布已落盘的配置；保存失败时，同步入口仍使用上次保存的值。
    lastConfig = next
    cachesByRoot.set(String(root ?? ''), next)
    return next
  })
}

function deepMerge(base, patch) {
  const out = { ...base }
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], v)
    } else if (v !== undefined) {
      out[k] = v
    }
  }
  return out
}

/**
 * 能不能上 B 站（issue #62）。
 *
 * 2026-11-05（用户 m02562）把 `bili.enabled` 定为「彻底断网」那一项；
 * 但 0.9.0 之后 look / watch / speak / 查回复 / 身份文档各认各的开关，
 * 关掉这一项只关得住 `bili_look`。从此所有真会连 B 站的路都过这一个判据：
 * 翻视频、看画面、发评论与回复、定时/手动查回复、身份文档的「上网」一节。
 *
 * 其它开关仍然有效，只是不再各管一块网：
 *   - `video.enabled` 管「要不要抽帧看画面」（在 biliOn 之后）；
 *   - `comment.enabled` 管「要不要在网上说话」（在 biliOn 之后）。
 * 默认（没有这个字段）当作开：老配置文件没有它时不该突然断网。
 * @param {object} cfg
 * @returns {boolean}
 */
export function biliOn(cfg) {
  return cfg?.bili?.enabled !== false
}

/** 「HH:MM」→ 一天里的第几分钟；认不出来给 NaN。 */
function toMin(s) {
  const [h, m] = String(s ?? '').split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return NaN
  return h * 60 + m
}

/**
 * 她醒着的时间段：可以有**多段**（2026-11-30，用户 m01985）。
 *
 * 段数上限 4——再多的作息已经不是「中午醒一次、晚上醒一次」，
 * 而是一整天都醒着，那时候直接写 00:00–23:59 更省事。
 */
export const WINDOWS_MAX = 4

/**
 * 多段时段的问题：返回 '' 表示可用，否则是一句给人看的原因。
 * @param {any} list
 */
export function windowsProblem(list) {
  if (!Array.isArray(list) || !list.length) return '至少要有一段醒着的时间'
  if (list.length > WINDOWS_MAX) return `最多 ${WINDOWS_MAX} 段`
  for (const w of list) {
    const why = windowProblem(w)
    if (why) return why
  }
  return ''
}

function validWindows(list, fallback) {
  if (windowsProblem(list)) return [[String(fallback[0]), String(fallback[1])]]
  return list.map((w) => [String(w[0]), String(w[1])])
}

/**
 * 读她醒着的时段，永远是 1–4 段。
 *
 * `config.window` 是第一段的老写法，`config.windows` 是全量；只认后者是合法的
 * 时候，前者跟着它走（见 normalizeConfig）。老配置没有 `windows` 就用 `window`。
 * @param {{ window?: string[] | null, windows?: string[][] | null } | null | undefined} cfg
 * @returns {string[][]}
 */
export function windowsOf(cfg) {
  const list = cfg?.windows
  if (Array.isArray(list) && !windowsProblem(list)) return list.map((w) => [String(w[0]), String(w[1])])
  const w = cfg?.window
  if (Array.isArray(w) && w.length === 2) return [[String(w[0]), String(w[1])]]
  return [[...DEFAULTS.window]]
}

/** 当前是否落在今天的活跃时间窗内（多段时任意一段命中就算在） */
export function inWindow(cfg, now = new Date()) {
  const zone = validTimeZone(cfg?.chat?.timezone)
  const p = zonedParts(now, zone)
  const cur = p.hour * 60 + p.minute
  return windowsOf(cfg).some(([a, b]) => {
    const start = toMin(a)
    const end = toMin(b)
    if (!Number.isFinite(start) || !Number.isFinite(end)) return false
    return start <= end ? cur >= start && cur <= end : cur >= start || cur <= end
  })
}

/** 把一组「墙上时间」转成毫秒；有 zone 时按 zone，没有时保持宿主本地行为 */
export function wallTime(y, mo, d, minutes, zone) {
  if (!zone) return new Date(y, mo - 1, d, 0, minutes, 0, 0).getTime()
  const dayAdd = Math.floor(minutes / 1440)
  const rem = ((minutes % 1440) + 1440) % 1440
  const target = Date.UTC(y, mo - 1, d + dayAdd, Math.floor(rem / 60), rem % 60, 0, 0)
  const offset = (ms) => {
    const p = zonedParts(ms, zone)
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0, 0) - Math.floor(ms / 60000) * 60000
  }
  let guess = target - offset(target)
  guess = target - offset(guess)
  return guess
}

/**
 * 今天的日期键（按配置时区；不给时区时用宿主本地时区，YYYY-MM-DD）
 * @param {Date|number|string} [d]
 * @param {string|{chat?:{timezone?:string}}} [timeZone]
 */
export function dateKey(d = new Date(), timeZone = '') {
  const zone = typeof timeZone === 'string' ? validTimeZone(timeZone) : validTimeZone(timeZone?.chat?.timezone)
  const p = zonedParts(d instanceof Date ? d.getTime() : Number(d) || Date.now(), zone)
  const pad = (n) => String(n).padStart(2, '0')
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}

/**
 * 醒来日：跨零点窗口的 00:00–结束 这一段，算**前一天**。
 * 12:00–02:00 的 01:30 仍属于前一天那次窗口，配额、落点、状态都按同一天算；
 * 否则午夜一过配额就翻新，两次都可能花在凌晨，白天反而不再醒。
 * 非跨零点窗口就是普通的 dateKey。
 */
export function wakeDayKey(config, d = new Date()) {
  const zone = validTimeZone(config?.chat?.timezone)
  const p = zonedParts(d, zone)
  const cur = p.hour * 60 + p.minute
  // 多段（2026-11-30）：只要此刻落在**某一段跨零点窗口的尾巴**上，就归前一天。
  // 两段重叠时（比如 20:00–02:00 与 01:00–03:00），按前一天算——配额和落点都跟着
  // 「这一夜」走，不能因为又开了一段就在凌晨翻新。
  const tail = windowsOf(config).some(([a, b]) => {
    const start = toMin(a)
    const end = toMin(b)
    return Number.isFinite(start) && Number.isFinite(end) && end <= start && cur <= end
  })
  if (!tail) return dateKey(d, zone)
  const y = new Date(Date.UTC(p.year, p.month - 1, p.day - 1))
  return dateKey(y, 'UTC')
}

/**
 * 时间窗内随机一个落点（同一个 seed 稳定，便于测试）。
 *
 * 多段时按每段的**长度加权**抽：两小时的午睡段和五小时的傍晚段，
 * 后者被抽中的机会自然更大；跨零点段的尾巴算在段内。
 * @returns {{ minutes: number, dayOffset: number }} 一天里的第几分钟 + 要不要算到次日
 */
export function pickWakePlan(cfg, seed = Math.random()) {
  const segs = windowsOf(cfg).map(([a, b]) => {
    const start = toMin(a)
    const end0 = toMin(b)
    return { start, end: end0 <= start ? end0 + 1440 : end0 }
  }).filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start)
  const list = segs.length
    ? segs
    : [{ start: toMin(DEFAULTS.window[0]), end: toMin(DEFAULTS.window[1]) }]
  const total = list.reduce((n, s) => n + (s.end - s.start), 0)
  let off = Math.floor(Math.min(0.999999, Math.max(0, Number(seed) || 0)) * total)
  let seg = list[list.length - 1]
  for (const s of list) {
    const len = s.end - s.start
    if (off < len) { seg = s; break }
    off -= len
  }
  const at = seg.start + off
  return { minutes: ((at % 1440) + 1440) % 1440, dayOffset: Math.floor(at / 1440) }
}

/** 时间窗内随机一个落点（分）——老接口，测试与调用方照旧可用。 */
export function pickWakeTime(cfg, seed = Math.random()) {
  return pickWakePlan(cfg, seed).minutes
}

/**
 * 这个「醒来日」最后一段什么时候结束（毫秒；没有可用段返回 0）。
 *
 * 定时醒来按「上一次醒来 → 这一夜的结束」摊剩余次数（scheduler 的 nextWakeAt）。
 * 多段时取最后一段的结束：两段之间的空档不该把剩下的次数挤进白天那一段，
 * 那样晚上那一段就永远不会自己醒。
 * @param {object} config
 * @param {string} dk 醒来日（YYYY-MM-DD）
 */
export function wakeDayEnd(config, dk) {
  const zone = validTimeZone(config?.chat?.timezone)
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dk ?? ''))
  const nowParts = zonedParts(Date.now(), zone)
  const y = m ? Number(m[1]) : nowParts.year
  const mo = m ? Number(m[2]) : nowParts.month
  const d = m ? Number(m[3]) : nowParts.day
  let last = 0
  for (const [a, b] of windowsOf(config)) {
    const start = toMin(a)
    const end0 = toMin(b)
    if (!Number.isFinite(start) || !Number.isFinite(end0)) continue
    const end = end0 <= start ? end0 + 1440 : end0
    const at = wallTime(y, mo, d, end, zone)
    if (at > last) last = at
  }
  return last
}

/**
 * 离「当前这一段」结束还有多少分钟；不在任何一段里返回 1440。
 * 对话热窗没安静下来时，scheduler 用它决定「还等不等」。
 */
export function minutesToWindowEnd(config, now = new Date()) {
  const zone = validTimeZone(config?.chat?.timezone)
  const p = zonedParts(now, zone)
  const cur = p.hour * 60 + p.minute
  let left = Infinity
  for (const [a, b] of windowsOf(config)) {
    const start = toMin(a)
    const end0 = toMin(b)
    if (!Number.isFinite(start) || !Number.isFinite(end0)) continue
    if (end0 <= start) {
      if (cur >= start) left = Math.min(left, end0 + 1440 - cur)
      else if (cur <= end0) left = Math.min(left, end0 - cur)
    } else if (cur >= start && cur <= end0) {
      left = Math.min(left, end0 - cur)
    }
  }
  return Number.isFinite(left) ? left : 1440
}

export async function configFileInfo(root) {
  const p = paths(root)
  const raw = await readJson(p.config, null)
  return { path: p.config, exists: raw !== null, keys: raw ? Object.keys(raw) : [] }
}
