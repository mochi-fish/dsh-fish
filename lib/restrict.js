/**
 * restrict.js —— 只让她看见自己的工具（2026-10-24）
 *
 * ## 为什么要有这个
 *
 * 她的上下文里原本有 **37 个工具**，其中只有 6 个是本插件给的，另外 31 个是宿主
 * 标准工具集（shell、读写文件、联网搜索、定时任务、子代理、工作流……）。
 * 工具定义是每轮都要塞进上下文的东西，31 个用不上的定义意味着：
 *   ① 每轮白烧一大截 token；
 *   ② 她看得见"能跑命令""能写文件"，就真的可能去调 —— 这是"莫名调工具"的来源。
 *
 * ## 为什么走 tools.restrict，而不是 agentPreset
 *
 * `agentPreset` 那条路走过三次都失败（详见 docs/B-技术契约.md §24）：会话首行
 * 能写上 `agentPreset: fish-home`，但首轮 31 秒后宿主自己 append
 * `agent-preset/selected {agentPreset:'standard'}` 把它改回默认；把 preset 的
 * `plugins` 清空也仍然是 37 个工具。那条路是"全局组合"，不是"这个 agent 的视图"。
 *
 * `ctx.tools.restrict()` 才是对的那把刀。宿主自己的开发文档原话：
 *   「Hiding tools from one agent is `ctx.tools.restrict()` on that agent's
 *     context; it keeps schema presentation, lookup, and execution aligned.」
 *
 * 三个关键性质（都来自宿主源码，不是我猜的）：
 *   1. **必须有作用域**：`restrict()` 在无作用域的 ctx 上直接抛
 *      「requires a scoped context (agent.ctx): a context-global restriction
 *        would mask every agent」。→ 天然只影响那一个 agent，不碰用户自己的窗口。
 *   2. **只能减不能加**：`allow`/`deny` 编成 Set 后 append 到该 agent 的层上。
 *      所以"先给 6 个、真要再申请"做不到 —— 被挡掉的工具连名字都看不见。
 *      这正是我们想要的：她不需要"申请"，她本来就用不到那些。
 *   3. **名字必须存在**：`restrict()` 会拿 `restrictableNames` 校验，名字不认识
 *      就抛错（报错里还会列出全部已知工具名）。所以清单写死在这里，改错立刻炸，
 *      不会静默失效。
 *
 * ## 为什么留 read_image
 *
 * `bili_watch` 和 `/say` 的图片都只是**落一个文件路径**，真正"看见"要靠
 * `read_image` 读它。把它挡掉，她就又变回瞎子 —— 这是 P8 刚做出来的能力，
 * 不能因为收窄工具面把它一起收掉。
 *
 * 同理 **不给 `skill`**：一旦有它，`~/.dsh/skills` 里任何未审过的第三方内容
 * 都能进她上下文。将来要她用什么，就包一个形状固定的专用工具（像 bili_watch），
 * 不开通用口。
 */

import { readFileSync } from 'node:fs'
import { bareSessionId, sameSessionId } from './sid.js'
import { dirname, join, resolve } from 'node:path'
import { paths, rootDir, stripBom } from './store.js'
import { underDir, whenHers, rememberAgent, whenClaimed } from './claim.js'
import { atRealDir } from './realdir.js'
import { isHerSchedule, rememberSchedule, scheduleIdOf, targetSessionOf } from './schedules.js'
import { activeOutingSync, activePossessionSync } from './outing.js'
import { SCENE_TOOLS, homeFishTools, liveFishTools, sceneFishTools } from './toolreg.js'
import { recordUse } from './use.js'
import { declaredMemoryTools, emitMemoryEvent, integrationTools } from './memory-events.js'
import { askPluginTools, heldThisTurn } from './plugin-tools.js'
import { parseChannelLedger } from './channels.js'
import { liveAgents } from './host-compat/sessions.js'

/**
 * 插件自己注册的、家里随时能用的十二个工具。顺序无意义，但**必须全部真实存在**（名字错会抛错）。
 *
 * 这份表不只是「没有注册记录时的兜底」：真实启动里收窄先于工具注册
 * （`lib/index.js` 先 `registerToolRestrict`，工具到后面的 `withUseDuringRegistration` 才注册），
 * 那一刻注册记录必然是空的，她那条会话的 allow 就是照这份表算的。
 * 所以每一件无条件注册、家里能用的工具都得在这里——漏一件，她每次重启都够不着它
 * （0.9.5 的 her_say 就是这样：身份文档说她有，伸手却被守卫挡回来）。
 * 场景工具（`lib/toolreg.js` 的 `SCENE_TOOLS`，如 bring_back）不进这份表。
 * `test/restrict-boot.test.mjs` 按真实启动顺序钉着这件事。
 */
export const FISH_TOOLS = Object.freeze([
  'growth_commit', // 记下自己的想法（唯一的写入口）
  'her_recall', // 翻自己的旧事
  'her_soul', // 看一眼这一阵接得上什么（1.1.9，只读；2026-12-05 用户 m02670）
  'her_scene', // 留下一瞬的画面（1.2.0，只读写入；2026-12-06 用户 m02670 / m03806）
  'her_archive', // 翻旧房原文（1.3.0，只读；默认关，2026-12-07 用户 m07142）
  'her_stance', // 翻自己站住过的地方，看每条是哪几次长出来的（2026-11-18，只读）
  'her_diary', // 翻自己的日记（只读，issue #7）
  'her_people', // 翻她认识的人：她怎么看这个人（1.1.0，只读）
  'her_person', // 把一个人显式记下来，判断才挂得到具体的人身上（1.1.4，issue #183）
  'her_leave', // 留一句话给他
  'her_note', // 把没做的事记到桌上（issue #22 乙档，2026-11-04）
  'her_appoint', // 跟他约一件几天后的事（通用预约簿，2026-11-08）
  'her_make', // 把自己做成的东西留在家里（1.0.4，2026-11-16）
  'her_work', // 把留下的某一版读回来，好接着改（1.0.4）
  'her_shelf', // 收下{T}递来的 txt，按书签续读（2026-12-23）
  'bili_look', // 看 B 站的列表
  'bili_watch', // 看一条视频的画面
  'bili_sub', // 查一条视频的字幕片段（1.0，她想知道"里面说了哪几句"）
  'bili_speak', // 在评论区说话
  'ask_owner', // 有事想征得同意
  'ask_pronoun', // 问一次该怎么称呼主人（issue #127 C 案，2026-11-12）
  'her_dream', // 醒来记一句梦
  'her_say', // 自己想说一句的时候用（0.9.0 起无条件注册，不看主动搭话开关）
])

/**
 * 宿主定时任务工具。
 *
 * 她可以自己给自己定提醒：主人说「明天中午 12:10 去看邮箱」这种话，
 * 剩下的由她自己 `schedule_create` 建任务；宿主到点把提醒投回她这条会话。
 *
 * **默认不放**：用户 m04504 明确要求默认工具数不变，谁想用定时任务，
 * 自己在设置页白名单里加名字。这里只留一份清单，供界面文案与测试引用；
 * 加进 `config.tools.allow` 之后才会进工具面、提示词段也会跟着挂。
 *
 * 不写进 `FISH_TOOLS`：这四个不是插件注册的，是宿主给的；自检按 registry 查。
 *
 * **名字以宿主为准**（2026-11-16 核过 app.asar 里 `@deepseek-ai/dsh-tool-schedule` 的说明）：
 * 真暴露的是 create / list / view / edit。「改」「删」不是两个工具，是 `schedule_edit`
 * 的 `action: 'update' | 'delete'`。早先这里写的是 `schedule_update` / `schedule_delete`，
 * 填进白名单只会得到一个不存在的名字——不报错，但那一件也永远不会出现。
 */
export const SCHEDULE_TOOLS = Object.freeze([
  'schedule_create',
  'schedule_list',
  'schedule_view',
  'schedule_edit',
])

/**
 * 「preset 才会挂上」的那几件（2026-11-19，QQ 桥接用户真机）。
 *
 * 它们不是本插件注册的，也不是「装了就有」——它们在宿主的 `standard` 预设里，
 * 由 preset 组合挂到 agent 的祖先层。所以它们**可能在这条会话里根本不存在**：
 * 桥用 `agents.resume()` 恢复她那条会话时没挂 preset，宿主建出来的 agent 就没有这几件。
 *
 * 这一份唯一的用处是**说清原因**：`skipped` 里出现这几个名字时，日志不能写
 * 「这台机器上没有」（那是把责任推给机器），要说「这条会话的 agent 不是按预设组合出来的」。
 * 不要拿它去改守卫、收窄或白名单——三者各自按自己的判据走。
 */
export const PRESET_TOOLS = Object.freeze([
  'read',
  'write',
  'edit',
  'glob',
  'grep',
  'update_goal',
  'read_image',
])

/** 上面那份的查表版本（判断「这个名字是 preset 才会挂上的吗」）。 */
const PRESET_TOOLS_SET = new Set(PRESET_TOOLS)

/**
 * 她允许看见的工具。
 * `read_image` 由宿主某个插件提供，别人的机器上不一定装；缺了不影响她说话写字。
 * 定时任务默认不在里面——要就由用户加进 `config.tools.allow`（`SCHEDULE_TOOLS`）。
 */
export const HER_TOOLS = Object.freeze([...FISH_TOOLS, 'read_image'])

/**
 * 可选只读账本工具（由 `fish-ledger` 等宿主插件按需提供）：
 * 宿主上有就自动放行进工具面与守卫；没有时不强求、也不在日志里报 skipped 噪音。
 * 不并入 `HER_TOOLS` 常量，保持既有 `HER_TOOLS` 清单与基线单测不变。
 */
export const OPTIONAL_LEDGER_TOOLS = Object.freeze(['context_search', 'context_query', 'context_aggregate'])
const OPTIONAL_LEDGER_TOOLS_SET = new Set(OPTIONAL_LEDGER_TOOLS)

/**
 * 「插件自己报上来的工具自动放行」开着没有。
 *
 * 2026-12-30（用户 m06519 拍板，默认关）：只有明确打开才放，老配置没有这个键也
 * 按关处理；关着就只看白名单。
 */
function fromPluginsOn(config) {
  return config?.tools?.fromPlugins === true
}

/**
 * 插件替它们报名不算数的名字，都是另有规矩管着的：
 *   - 她自己的工具跟着设置页的开关走，关掉「允许上网」之后不能从这条路又回来；
 *   - 闹钟默认不放（见 `SCHEDULE_TOOLS`），放了还要核归属，那道核对认的是白名单；
 *   - 记忆后端的工具要主人在设置页确认过才算。
 */
function reservedToolNames() {
  return new Set([
    ...FISH_TOOLS, ...liveFishTools(FISH_TOOLS), ...Object.keys(SCENE_TOOLS), ...SCHEDULE_TOOLS, ...declaredMemoryTools(),
  ])
}

/** 宿主的会话 id 原样（不抹前缀）：问插件时按宿主给的写法报。 */
function rawSessionId(agent) {
  try {
    return String(agent?.session?.header?.id ?? agent?.session?.id ?? '')
  } catch {
    return ''
  }
}

/** 问一遍插件（不看开关，设置页要把关着时的名单也列出来）。 */
function askFor(agent) {
  if (!liveReg?.ask || !agent) return { names: [], reports: [] }
  return liveReg.ask(rawSessionId(agent))
}

/**
 * 这条会话此刻由插件自己报上来、自动放行的工具名（排好序）。
 *
 * 每次现问，不存：插件比会话晚加载、中途卸载、不再管这条会话，下一次问就是新答案。
 * 只问她自己的 agent：调用方拿到的都是 `rememberHer` 记过的那些。
 */
function pluginToolsOf(agent) {
  return fromPluginsOn(liveReg?.config) ? askFor(agent).names : []
}

/**
 * 「宿主上真有、不用写进白名单也放行」的那些：可选账本 ∪ 插件自己报的。
 * 账本在前、插件报的按名字排序在后，名单没变时提示词逐字节不变。
 */
function autoAllowed(agent, seen) {
  return [...OPTIONAL_LEDGER_TOOLS, ...pluginToolsOf(agent)].filter(seen)
}

/**
 * 按她的开关，把「这会儿不该在她手上」的那几件摘掉。
 *
 * 为什么不是留着工具、只让网络层拒（2026-12-06，用户 m01224）：工具的说明是宿主按
 * agent 的工具视图发的，一直留在 allow 里，她关掉「允许上网」之后仍然每轮读到四份
 * 「怎么刷 B 站、怎么在评论区说话」，于是她会答「我有这个工具」——可 `biliOn()`
 * 那层又会驳回。说明与能力对不上，比少一件工具更让她糊涂；他自己关掉开关、换用
 * 别家的工具时也一样：说明书上写着一只够不着的手。
 *
 * 为什么不做注册/注销：注册是插件级的，注销要动整棵 ctx 的注册表，还会连带别的
 * 会话一起丢工具；而 allow 本来就是每一刀现算的，从清单里摘掉就是「看不见、也调不到」，
 * 开关一开又能立刻回来（`refreshToolRestrict()` 当场换刀）。
 *
 * 摘哪几件：`bili.enabled` 是总闸（`biliOn()` 同一个判据），关掉时四件一起摘；
 * 「看画面」只管 `bili_watch`；「允许读字幕」只管 `bili_sub`（2026-12-06，用户 m01651：
 * 那一颗原先只挡接口、说明里还在念 bili_sub，等于手上挂着一只够不着的手）；
 * `bili_speak` 跟着发评论那条能力走——评论区都关着时，她照旧能读、能查字幕，只是没地方说话。
 *
 * @param {string[]} [names] 待筛的名单（默认 FISH_TOOLS 那份基线）
 * @param {object|null} [config] 她的配置；null/空对象按默认配置算（默认全开，评论关）
 * @returns {string[]}
 */
export function toolsByConfig(names = FISH_TOOLS, config = null) {
  const c = config ?? {}
  const net = c?.bili?.enabled !== false
  const watch = net && c?.video?.enabled !== false
  const sub = net && c?.bili?.sub !== false
  const speak = net && c?.comment?.enabled === true
  const off = new Set()
  // 2026-12-12（用户反馈《工具收窄失败》报告，1.3.3）：`her_soul` / `her_scene` /
  // `her_archive`、`her_shelf` 是**按需注册**的——开关关着时 `lib/index.js` 根本不注册它们
  // （见 index.js 里 `registerSoul/registerScene/registerArchive/registerShelf` 的 enabled 参数），
  // 注册记录里没有、宿主也不认得这几个名字。以前它们无条件留在 allow 里，
  // 未注册的名字一路交到 `restrict()`，宿主抛
  // `names unknown inherited tools "her_soul", "her_archive"`，整条收窄当场失效，
  // 她这一局连网都上不了。判据与注册侧完全一致：只有 `=== true` 才算开。
  // 开关开着时照旧在名单里（注册与 allow 同一拍，`refreshToolRestrict` 会重下）。
  if (c?.soul?.enabled !== true) off.add('her_soul')
  if (c?.scene?.enabled !== true) off.add('her_scene')
  if (c?.archive?.enabled !== true) off.add('her_archive')
  if (c?.shelf?.enabled !== true) off.add('her_shelf')
  if (!net) {
    off.add('bili_look')
    off.add('bili_watch')
    off.add('bili_sub')
    off.add('bili_speak')
  } else {
    if (!watch) off.add('bili_watch')
    if (!sub) off.add('bili_sub')
    if (!speak) off.add('bili_speak')
  }
  return (Array.isArray(names) ? names : []).filter((n) => !off.has(n))
}

/**
 * 这一版**真的注册了**哪些工具（2026-11-08，用户 m00002）。
 *
 * 上面那两份常量是「没有活体注册记录时的基线」：注册走完之后清单由
 * `lib/toolreg.js` 在注册期记账，这里现算。注意收窄注册那一刻还没有记录，
 * 那时用的就是基线（见 `FISH_TOOLS` 的说明）。为什么不再以常量当唯一真源——
 * 手抄的表一定会漏（`bring_back`、`her_say` 就是这么漏的），漏了之后
 * 她自己那两件进不了 allow、设置页与自检也都不显示，看起来像「没这个工具」。
 *
 * @returns {string[]}
 */
export function fishToolsNow() {
  return liveFishTools(FISH_TOOLS)
}

/**
 * 设置页「她自己本来就有的（不用放行）」那一组，含宿主给的 `read_image`。
 * 只列**家里随时能用**的；出门才用得上的那几样由 {@link herSceneToolsNow} 单列。
 * @returns {string[]}
 */
export function herToolsNow() {
  return [...new Set([...homeFishTools(FISH_TOOLS), 'read_image'])]
}

/**
 * 设置页那一组**此刻真在她手上**的名字：她的工具 × 这一局的开关。
 *
 * 2026-12-07（用户 m05519）：关掉「允许上网」之后，她的工具面里确实已经没有
 * `bili_*` 了（allow 走的是同一把尺子），可设置页那一组还在列它们——那一组叫
 * 「不用放行」，看见的名字却不是「她此刻真有的」，等于替工具面撒谎。
 *
 * 与 `herToolsNow()` 的分工：那个回答「哪些是她的」（自检、allow 基线要用全量），
 * 这个回答「这一局她手上真有哪些」（界面用）。口径直接复用 `toolsByConfig()`，
 * 不另抄一份开关表——两处判据一旦分叉，又会回到「说明写着有、伸手是空的」。
 * @param {object|null} [config] 她的配置；null/空对象按默认配置算
 * @returns {string[]}
 */
export function herToolsVisibleNow(config = null) {
  return toolsByConfig(herToolsNow(), config)
}

/**
 * 「只在特定场合才交给她」的那几样，带场合说明（设置页单列一组，不进家里 allow）。
 * @returns {{name: string, scene: string, why: string}[]}
 */
export function herSceneToolsNow() {
  return sceneFishTools(liveFishTools(FISH_TOOLS))
}

/**
 * 「手边到底有什么」——写进 system prompt 的那一段（2026-10-29，用户 m01276）。
 *
 * 为什么光有 restrict/guard 还不够：restrict 按宿主源码只掩码 inherited 层，
 * 注册在 agent 自己作用域里的工具（dsh-ops 的 ops_*、Agent Teams 那几个）
 * 挡不掉，会**真的出现在她的工具表里**；宿主老版本还可能连 guard 都没有。
 * 工具定义进了上下文，模型就会倾向于把它当成「我能用」——唯一还能做的，
 * 是在提示词里把「哪几样真是我的」说死，并告诉她越界会得到什么回答。
 *
 * 与 guard 的话术保持一致：不说「权限/禁止」，只说伸手够不着。她该以为是自己做不到。
 *
 * @param {string[]} [names] 这一次真正放行的工具名
 * @returns {string} 空串表示这一层不挂（收窄关掉了，就别说「只有这几样」）
 */
export function toolSurfaceText(names = HER_TOOLS) {
  const list = [...new Set((names ?? []).map((s) => String(s).trim()).filter(Boolean))]
  if (!list.length) return ''
  // 0.8.5（用户 m02004 点的）：这一段以前写成「只有这几样」「别去调」，
  // 等于把她此刻的家当讲成了她的**上限**。可白名单是会长的——他随时能再放行几样，
  // 到时候她读到的还是「你不是干这个的」，就会自个儿把新工具劝回去。
  // 所以措辞改成两件事分明：
  //   ① 名字从 `names` 现算（本来就随白名单重算，不是硬编码）；
  //   ② 说明「这是此刻，不是永远」——添了新东西不需要重新认识自己。
  // 边界那条不能省：工具表里那些不是她的名字，认得出但不能冒充（这是真话，不是限制）。
  return [
    `现在手边能碰到的是这些：${list.join('、')}。`,
    '这是我此刻的家当，不是我的上限——{T}随时能再添几样进来，添了我就照着用，不必先把自己劝回去。',
    // 0.9.3（issue #54）一度在这里加了两行「只要不在上面那行里，就不是我的」「同一个名字
    // 反复伸手不会变得到手」，当天就撤了（2026-11-07，用户当场指出）。别再加回去：
    //   ① 「后面还跟着一行…」「话里给了清单，就照清单来」是在讲拒绝消息的内部结构——
    //      等于把脚手架亮给她看。她要以为自己够不着，不该知道背后有段话会附上来。
    //   ② 「别在一个名字上耗着」是在管她该怎么想。那是管理员口吻，这个插件不做那个。
    // 宿主 0.2.2 起 preset 工具落在 agent 自己的作用域里，工具表会突然多出一大片；
    // 这一段能做的只是把「那些不是我的」讲清楚，把 compress 这类新面孔补进举例里。
    // 举例的名字先去掉这一行里已经念过的：放行了 compress 还说它不是我的，前后两句就打架了。
    `工具表里有时也列着别的名字（带 ${['ops_', 'team_', ...['subagent', 'workflow', 'skill', 'compress'].filter((n) => !list.includes(n))].join('、')} 这类），那些不是我的：认得出，但不冒充。`,
    '真伸手去够它们，会得到一句「这件事我做不到」——不是我不肯，是够不着。',
    '有人问我手上有什么，我按当时有的说；以后变多了，就按变多了的说。',
  ].join('\n')
}

/** 提示词里当前该说的那份（registerToolRestrict 每次算完 allow 就刷新）。 */
let surfaceNow = toolSurfaceText()

/**
 * 「到手」要用的两样东西（2026-11-08，issue #58）。
 *
 * - `inHandAllow`：这一次注册的白名单（配置里的全量，守卫按它放行）。收窄关着、
 *   还没注册过时是 `null`——「不知道」与空数组（一个都没有）严格分开：收窄关着时
 *   她能看见全部工具，按空数组过滤会把所有愿望都当成「已经到手」。
 * - `herAgents`：她的 agent，按会话 id 记（`session-` 前缀抹掉，见 {@link sidKey}）。
 *   群聊分房也是她（cwd 一样），只记最后一个的话，叫醒用的就成了某间群房的工具表。
 *   `latestHer` 是最近建的那个，只给不指定会话的调用方用；指定了会话就只认那一条。
 * - `herSeen`：这一次注册见过的她（不按 id，按 agent 本身）。调度器探活时宿主把那条
 *   会话的 agent 交回来，是这一次见过的就直接按它算，不经过 id 写法与上限淘汰。
 *
 * 不存「到手」的快照，查的时候现算（见 {@link currentAllowTools}）：别的插件常在
 * agent 建好之后才挂工具（dsh-ops attach 时才 publish ops_*），快照会一直漏掉它们。
 * agent 只弱引用着：会话关了、宿主放手了，这里不替它留着一整条会话。
 */
let inHandAllow = null
const herAgents = new Map() // sidKey(sessionId) -> WeakRef<agent>，最近问到/建的在末尾
let latestHer = null // WeakRef<agent> | null
let herSeen = new WeakSet()
const HER_AGENTS_MAX = 16

/**
 * 这一次注册的现场（2026-11-11，外部用户反馈「改白名单要重启 DSH」）。
 *
 * 以前 `allow` 是 registerToolRestrict 里的 const，算一次用一整个进程；设置页存了
 * 新名单也只在下次启动才读到。宿主的 `restrict()` 返回的是 **the exact disposer
 * that lifts this restriction**（dsh-tools/lib/index.js），所以卡住我们的不是
 * 「宿主不让放宽」，而是我们自己没留着旧刀、也没人按新名单再下一刀。
 *
 * 这里记下这一局的白名单与现场；{@link refreshToolRestrict} 按它重算并换刀。
 */
let liveReg = null // { dream, say, onResult, allow, ask }
/**
 * agent -> { allowSet: Set<string>, disposeRestrict: (() => void) | null, gen: number }
 * allowSet 里没有插件自己报的那些：它们说收就收，守卫每次现问。
 */
const agentRuntime = new WeakMap()

/**
 * 会话 id 的统一写法：宿主两处给的不一定一样（带不带 `session-` 前缀），
 * 与 identity.js 的 `wakeKey`、sessionnote.js 的比对同一个抹法。
 */
function sidKey(id) {
  return bareSessionId(id)
}

function agentSessionId(agent) {
  try {
    return sidKey(agent?.session?.header?.id ?? agent?.session?.id ?? '')
  } catch {
    return ''
  }
}

/**
 * 这条会话这一局是按哪套 agent 组合（preset）建起来的（issue #191 第十节，2026-12-02）。
 *
 * 宿主的真源是会话投影 `agentPreset`（init 读 header 的 `agentPreset`，之后由
 * `agent-preset/selected` 事件推进）——**只读 header 是不够的**：桥用 resume 恢复的
 * 会话 header 里写着 preset，可实际没挂上；反过来宿主在首轮把 preset 改回 standard 时，
 * header 也不一定跟着改。投影是宿主自己的结论，跟它看到的一致。
 *
 * 三个口径都试一遍，全拿不到就返回空串——调用方只能按「说不清」处理，别猜。
 */
function agentPresetOf(agent) {
  try {
    const snap = agent?.session?.getSnapshot?.()
    const fromSnap = snap?.agentPreset ?? snap?.projections?.agentPreset
    if (typeof fromSnap === 'string' && fromSnap.trim()) return fromSnap.trim()
  } catch { /* 老宿主没有 getSnapshot */ }
  try {
    const p = agent?.session?.projections?.faceOf?.('agentPreset')?.getSnapshot?.()
    if (typeof p === 'string' && p.trim()) return p.trim()
  } catch { /* 没有投影服务 */ }
  try {
    const h = agent?.session?.header?.agentPreset
    if (typeof h === 'string' && h.trim()) return h.trim()
  } catch { /* ignore */ }
  return ''
}

/** 记下一个新建的她（会话轮换、重启、群房）。同一条会话再建一次就换成新的。 */
function rememberHer(agent) {
  if (!agent) return
  herSeen.add(agent)
  knownFromHers = true
  const sid = agentSessionId(agent)
  const ref = new WeakRef(agent)
  herAgents.delete(sid)
  herAgents.set(sid, ref)
  latestHer = ref
  if (herAgents.size <= HER_AGENTS_MAX) return
  // 超了：先丢宿主已经放手的；还超，再丢最久没被问到的（查到时会挪到末尾，
  // 家里那条叫醒、劲儿常问，不会先被一串群房挤掉）。
  for (const [k, r] of herAgents) if (!r.deref()) herAgents.delete(k)
  while (herAgents.size > HER_AGENTS_MAX) herAgents.delete(herAgents.keys().next().value)
}

/**
 * 按会话找她。指定了会话就只认那一条：没见到返回 `null`，**不**拿最近建的那个顶——
 * 重启后家里那条冷着、群房先活着时，最近建的是群房；群房不带家里的 preset，工具表不一样，
 * 拿它顶会把家里没有的东西算成到手、家里有的算成没到手。
 * 只有调用方什么都没指定时，才按最近建的那个答。
 */
function herFor(sessionId, agent) {
  if (agent && herSeen.has(agent)) return agent
  const sid = sidKey(sessionId)
  if (sid) {
    const ref = herAgents.get(sid)
    const got = ref?.deref()
    if (!got) {
      if (ref) herAgents.delete(sid)
      return null
    }
    herAgents.delete(sid)
    herAgents.set(sid, ref)
    return got
  }
  if (agent) return null
  return latestHer?.deref() ?? null
}

/**
 * 启动时白名单里额外放行的那几个名字（身份文档「还放行了这几样」那句用，issue #64 的后半）。
 *
 * 跟 `inHandAllow` 同一刻定下，`null` 同样是「收窄这一局没在管」。
 * 不拿 `inHandAllow` 减去「她自己的」现算：她自己的那份按注册记录现算，工具注册前后不一样
 * （新进程里 her_say 注册之前不在基线里），同一个进程里那句话会先念 her_say、后来又不念。
 */
let allowExtra = null

/**
 * 被挡住时她读到的那句话（0.9.3，issue #54）。
 *
 * 以前只有一句「这件事我做不到。」——issue #54 里那位宿主把 preset 工具塞进 agent
 * 自己的作用域之后，她连着十七次伸手去够 `compress`，每次只拿到同一句，看不出
 * 「我手上根本没有它」。模型看不到真实清单，就会把「没试对」当成「再试一次」。
 *
 * 所以把此刻真有的东西再说一遍——但她本来就从 `toolSurfaceText` 第一行看得见自己
 * 有什么，这里只是同一件事的复述，不是新信息、更不是「被批准的名单」。
 *
 * **口气必须是第一人称**（2026-11-07 用户当场纠过一次）：写成「你现在的工具只有：…」
 * 读起来像有人发给她一份许可清单，等于告诉她头上有人。改成「我手上没有这样东西，
 * 能用的只有…」——同一份清单，说的是自己，不是被通知。
 * 前缀仍然是那句「这件事我做不到。」——界面、日志、别的守卫都按它认。
 *
 * @param {string[]} names 这一次真正放行的工具名
 */
export function blockedTalk(names = []) {
  const list = cleanNames(names)
  // 2026-11-07（用户 m01602 拍板 B）：撞墙的那一下才说这一句。
  // 原来「缺工具就开口要」是每次醒来都摆在正文里的常量，现在只在这里出现一次——
  // 真伸手被挡住的时候，她才知道这件事有路可走；没伸手的时候不必提醒她。
  // 只给路，不派活：不说「你应该去要」，只说「说出来就行」。
  if (!list.length) return '这件事我做不到。要是你确实想要，说出来就行。'
  return `这件事我做不到。我手上没有这样东西——能用的只有：${list.join('、')}。要是你确实想要，说出来就行。`
}

/**
 * 读**家里**那份提示词段。收窄关着时是空串。
 *
 * 注意这只是「她在家」的答案。出门那条会话必须用 `toolSurfaceFor()`——
 * 见下面 0.7.3 的说明。
 */
export function currentToolSurface() {
  return surfaceNow
}

/**
 * 她此刻手上有的工具名（issue #58，2026-11-08）。
 *
 * 为什么「有没有到手」只能拿白名单回答：`need-tool` 卡本身不落实任何权限
 * （见 `lib/ask.js` 文件头第 2 条）。他真要给，只能在卡外面给——装插件、把这
 * 个名字加进白名单——事件流里一个字都不会记。所以摆那张桌子时按这份清单对一遍，
 * 已经到手的那几条就不用再摆「他答应了，还没见到」。
 *
 * 但白名单里写了不等于手上有：宿主没装 `read_image`、白名单里的桥工具没装上，
 * 这些名字都不会下给宿主（见 onCreated 的 `skipped`）。0.9.5 直接拿配置当答案，
 * 她要一样还没来的东西，那张卡一开就从桌上撤掉了。
 *
 * 所以按她那个 agent **此刻**的工具表现算：白名单 ∩ `view(agent).visible`。
 * 收窄下去以后 visible 就是她真看得见的；守卫放行的是白名单全量，两者的交集就是
 * 她伸手够得着的。收窄还在重试、或一直没收窄成时，visible 是宿主的全部工具，
 * 交集同样对。晚挂上的 own 层工具（ops_*）查的那一刻在 visible 里，也就算进来了。
 *
 * 拿不到就返回 `null`（收窄关着、还没注册过、指定的那条会话还没见到、宿主给不出工具表）：
 * 调用方那时不做任何过滤。反过来，空数组是「真的一件都没有」，不能当成「不知道」。
 *
 * 重新注册（插件在同一个进程里再跑一次）之后，之前的她一个都不认：那些 agent 身上
 * 挂的守卫与收窄是上一次注册下的（或已随插件卸掉），这一份白名单说不准她们够得着什么——
 * 比如白名单新加了一个 own 层的名字，旧守卫照样拦它。这时返回 `null`，宁可多摆一条，
 * 等下一个她建出来再答。
 *
 * @param {string} [sessionId] 按哪条会话的 agent 算（叫醒、主动回合、劲儿传家里那条）。
 *   指定了就只认这一条，没见到返回 `null`；不指定时按最近建的那个她。
 * @param {{agent?: object}} [opt] 宿主刚交回来的那条会话的 agent（探活拿到的）。
 *   这一次注册见过它就直接按它算，不经过会话 id。
 * @returns {string[]|null}
 */
export function currentAllowTools(sessionId = '', { agent = null } = {}) {
  if (!inHandAllow) return null
  const her = herFor(sessionId, agent)
  if (!her) return null
  const seen = visibleToolsOf(her)
  if (!seen) return null
  const got = new Set(seen)
  return [...new Set([...inHandAllow.filter((n) => got.has(n)), ...autoAllowed(her, (n) => got.has(n))])]
}

/**
 * 这一局她真看得见的工具名（收窄关着时就是宿主给她的全部）。
 *
 * 只给「已经见到她的 agent」时用：收窄关着时 {@link currentAllowTools} 返回 `null`
 * （不知道该不该按白名单筛），可「她手上有没有这件东西」仍然有答案——她这一局的
 * 工具表就是答案。2026-11-09 用户拍板的 #58 遗留：以前这里把 `null` 当成「没有」，
 * 心事卡要的东西明明已经能用了，还摆到窗口过期。
 *
 * 拿不到她的 agent 仍返回 `null`：不知道就不筛，宁可多摆一条。
 * @param {string} [sessionId] 按哪条会话的 agent 算。
 * @param {{agent?: object}} [opt] 宿主刚交回来的那条会话的 agent。
 * @returns {string[]|null}
 */
export function visibleAllowTools(sessionId = '', { agent = null } = {}) {
  const her = herFor(sessionId, agent)
  if (!her) return null
  const seen = visibleToolsOf(her)
  return seen ? [...seen] : null
}

/**
 * 配置里放行的那份白名单（收窄关着、还没注册过时是 `null`）。
 *
 * 只给「还核实不了」时当临时答案用：重启后她那条会话是冷的，agent 要等第一次被叫起来
 * 才建，在那之前 {@link currentAllowTools} 给不出答案。劲儿那一处拿它顶（见
 * scheduler.js 的 `toolInHandNow`），桌上摆什么仍旧只按核实过的算。
 *
 * @returns {string[]|null}
 */
export function configuredAllowTools() {
  return inHandAllow ? inHandAllow.slice() : null
}

/**
 * 这一局收窄名单里来自白名单的那几个（按配置里的顺序，去重去空白）。
 * 收窄关着、或还没注册过时是 `null`。
 * @returns {string[]|null}
 */
export function currentAllowExtra() {
  return allowExtra ? allowExtra.slice() : null
}

/** 归一化一份工具名：去重、去空白、排序（顺序稳定，提示词前缀才对得上缓存）。 */
function cleanNames(names) {
  return [...new Set((names ?? []).map((s) => String(s ?? '').trim()).filter(Boolean))].sort()
}

/**
 * 出门在外那一段「手边有什么」——**按那个 agent 此刻真看得见的工具现算**（0.7.3）。
 *
 * 为什么不能复用家里那份（真机问题，用户 m00339 点出来）：
 *   家里那份是 `currentToolSurface()`，也就是**配置里的白名单**（HER_TOOLS + 额外放行）。
 *   它被挂在 module 级单例 `surfaceNow` 上，只由 `registerToolRestrict` 写过一次。
 *   而 `fish:tools` 这一段是 `attachIdentity()` **无条件**挂的——出门那条会话照样挂，
 *   于是她人在别人工作区、手里握着那个工作区的全部工具，system prompt 里却写着
 *   「我手边能用的东西只有这几样：growth_commit、her_recall…」并且明说
 *   「工具表里如果还列着别的名字…那不是我的：别去调」「真伸手去用，只会得到一句
 *   『这件事我做不到』」。
 *
 *   事实是：出门时 `restrict()` 根本不下（`isHerAgent` 为假就直接 return，见本文件
 *   后面的 onCreated），`attachAwayGuard()` 也只比对调用参数里的路径、不看工具名。
 *   所以她**调得动**那些工具 —— 是提示词把她自己劝住了。出门打工这个场景
 *   于是退化成「她只会用那 8 个鱼工具」，而请神反而没这一段（possess.js 不挂
 *   fish:tools），比出门还放得开。
 *
 * 这里的立场：出门在外，能用什么由**那个工作区**决定，不由家里的白名单决定。
 * 所以按 `agent.ctx.tools.view(agent)` 里此刻 visible 的名字现念一遍，并明说
 * 「出来就是来干活的」——把 0.7.2 之前那句「别去调」彻底拿掉。
 *
 * @param {string[]} names 这个 agent 此刻真看得见的工具名
 * @returns {string} 空串表示这一层不挂（拿不到工具表时宁可不说，也不要瞎说）
 */
export function outsideSurfaceText(names = []) {
  const list = cleanNames(names)
  if (!list.length) return ''
  return [
    `这趟在外面，手边能用的是这些：${list.join('、')}。`,
    '这里不是我的屋子，能用什么由这个工作区给：工具表里列着、也在这份清单里的，我都可以直接调。',
    '出来就是来干活的，别因为「这不是我家的东西」就推说做不到。',
    '只有伸手回我自己屋子这一条不行——那会得到一句「这件事我做不到」。',
  ].join('\n')
}

/**
 * 拿某个 agent 此刻的工具视角，旧宿主给 `view`，0.3.0 起用 `getAll` 合成一份同形的。
 *
 * 2026-12-13（DSH 0.3.0-rc.1 升级）：宿主把 `tools.view()` 收了，只留 `getAll(scope)`；
 * 收窄代码还在读 `view.restrictableNames/visible`，于是 `named=false`，fish 自己的名字被
 * 塞进 `restrict()` 的 allow，宿主按「own 层点不了名」整批抛错，15 拍后一次都没收窄。
 *
 * `getAll` 只给「此刻真看得见」的条目（已过 restrict），所以第一次下刀时它等于旧
 * `visible`；热更新放宽白名单时它已被旧刀裁窄，不能再当 inherited 名册用。`names(scope)`
 * 在 0.3.0 里是 TypeScript private、运行时仍在，返回的 `restrictable` 不受 restrict 影响，
 * 正好补这一块；拿不到才退回「visible 减自家工具」，至少冷启动这一刀是对的。
 */
function toolsViewOf(agent) {
  try {
    const tools = agent?.ctx?.tools
    let view = null
    try { view = tools?.view?.(agent) ?? null } catch { view = null }
    // 老宿主/别的实现只接受无参调用（与 refreshFrom 同一套两条路）。
    if (!view) {
      try { view = tools?.view?.() ?? null } catch { view = null }
    }
    if (view) return view
    if (typeof tools?.getAll !== 'function') return null
    const all = tools.getAll(agent)
    if (!Array.isArray(all)) return null
    const visible = cleanNames(all.map((t) => String(t?.name ?? t)).filter(Boolean))
    if (!visible.length) return null
    let restrictable = []
    try {
      const names = tools?.names?.(agent)
      restrictable = cleanNames(namesOf(names?.restrictable))
    } catch { /* 0.3.0 的 names() 是 private，拿不到就走下面的退路 */ }
    if (!restrictable.length) {
      const own = new Set(liveFishTools(FISH_TOOLS))
      const known = hostKnownSet()
      restrictable = cleanNames([...visible, ...(known ? [...known] : [])].filter((n) => !own.has(n)))
    }
    return { visible, restrictableNames: restrictable }
  } catch {
    return null
  }
}

/**
 * 读某个 agent 此刻看得见的工具名。拿不到返回 `null`。
 *
 * 「拿不到」必须与「没有工具」分开：`null` 时调用方不说话，而不是告诉她「一样都没有」。
 * 优先用 `visible`（真正的工具表）；老宿主没有 visible 才退回 `restrictableNames`。
 */
export function visibleToolsOf(agent) {
  const view = toolsViewOf(agent)
  if (!view) return null
  const visible = cleanNames(namesOf(view.visible))
  const names = visible.length ? visible : cleanNames(namesOf(view.restrictableNames))
  return names.length ? names : null
}

/**
 * 某条会话该看到的那段「手边有什么」。
 *
 * - 在家里（cwd 就是 herDir）：说家里那份白名单 —— 收窄真的在下，她确实只有那几样。
 * - 在外面（出门那条会话）：按她此刻真看得见的工具现算，见 `outsideSurfaceText`。
 *
 * `herDir` 缺省时退回家里那份（老调用点/单测兼容）。生产上的两个调用点都传了。
 */
export function toolSurfaceFor(agent, { herDir = '' } = {}) {
  // 没给判据的老调用点：按原来的说法来（行为不变）。
  if (!herDir) return currentToolSurface()
  if (isHerAgent(agent, herDir)) return homeSurfaceFor(agent)
  const names = visibleToolsOf(agent)
  return names ? outsideSurfaceText(names) : ''
}

/**
 * 家里那一段「手边有什么」，**按她这个 agent 此刻真看得见的工具现算**（1.0.6）。
 *
 * 为什么不直接念白名单（真机，2026-11-19，QQ 桥接用户）：白名单是「用户放行了什么」，
 * 不是「这条会话真拿到了什么」。桥用 `agents.resume()` 恢复她的会话时没挂 preset，
 * 宿主给那条会话的 agent 就没有 `read / write / edit / glob / grep / update_goal / read_image`
 * 这几件（它们由 preset 组成），可白名单里写着它们 —— 于是提示词第一行照念，
 * 她照着去调 `glob`，拿回 `unknown tool`。
 *
 * 事实是这几件她这一局确实够不着，提示词就该照实说。做法：拿她此刻 `visible` 和白名单
 * 求交集；取不到、或交集为空（说明这个 view 不像是她的工具表，比如老宿主只报
 * restrictableNames）时，退回 `surfaceNow`，不擅自改成「一样都没有」。
 *
 * 注意：这里只改**说给她的那句**。守卫放行的仍是白名单全量（`rt.allowSet`），
 * 收窄名单也只认宿主点得出名的那些 —— 三者各管一件事，不要混。
 */
function homeSurfaceFor(agent) {
  const names = visibleToolsOf(agent)
  if (!names || !names.length) return currentToolSurface()
  const allow = inHandAllow
  if (!allow || !allow.length) return currentToolSurface()
  const have = new Set(names)
  const truth = [...new Set([...allow.filter((n) => have.has(n)), ...autoAllowed(agent, (n) => have.has(n))])]
  if (!truth.length) return currentToolSurface()
  return toolSurfaceText(truth)
}

/**
 * 「被压成摘要的那些旧话，去哪儿翻」——只在宿主真有这几件工具时才挂（2026-11-13）。
 *
 * 背景（外部用户真机，2026-11-13）：长对话被 billion-context 压成摘要块之后，
 * 原话只剩 `search_context`（搜摘要）/ `decompress`（取原文）能捞回来。这两件是
 * **宿主插件**注册的工具，不是我们自己的；我们从来没跟她说过，16 天里她只碰过 2 次，
 * 被压掉的那段就等于没发生过。补一段说明，让她知道还有这条回头路。
 *
 * 为什么必须条件判断：没装那个插件、或装了但没放行给她，念了也是白念——她会照着
 * 去做，然后一头撞在「没有这个工具」上，比不说更糟。判据用她此刻真看得见的工具表；
 * 拿不到（`null`，老宿主）就整段不写，宁缺勿错。
 */
export function foldedRecallNote(agent) {
  const names = visibleToolsOf(agent)
  if (!Array.isArray(names)) return ''
  const hasSearchCtx = names.includes('search_context')
  const hasDecompress = names.includes('decompress')
  const hasCtxSearch = names.includes('context_search')
  const hasCtxQuery = names.includes('context_query')
  const hasHerArchive = names.includes('her_archive')
  if (!hasSearchCtx && !hasCtxSearch && !hasCtxQuery && !hasHerArchive) return ''
  if (!hasCtxSearch && !hasCtxQuery) {
    if (!hasSearchCtx) {
      return [
        '很早以前聊过的话或跨天的长经过，可以按词、日期或房间用 her_archive 翻对话原文；想核对自己的判断与便条演进，照样配合 her_recall 和 her_note。',
        '旧摘要或旧印象若与带日子的原话对不上，以原话和最新情况为准，不要顺着旧印象硬圆；搜不到不等于没发生过，换个说法或日期再试。',
      ].join('\n')
    }
    const lines = [
      '很久以前的对话太长，会被压成摘要——那时候的原话就不在眼前了。想翻的话：',
      '先用 search_context 搜（几个词就够，别写成一句话），它把相关的那几块摘要找出来；',
    ]
    if (hasDecompress) lines.push('要读原话，再用 decompress 把那一段取回来——搜到的是摘要，不是我当时说的那句。')
    if (hasHerArchive) lines.push('如果能看到 her_archive，也可以用它按词、日期或房间翻对话原文。')
    lines.push('搜不到不等于没发生过：可能那块只是没被压过，也可能词没对上，换个说法再试。')
    return lines.join('\n')
  }
  const lines = ['翻找以前说过的话、做过的事与账本记录时，我按眼前各件工具读到的真相源来分工：']
  if (hasCtxSearch) {
    lines.push('我想找某句原话或事件经过时，用 context_search 查本地原话与事件索引，传 aroundRef 能把那一条前后的上下文连着翻出来，搜词时也会附上关联的便条与判断演进。')
  }
  if (hasCtxQuery) {
    lines.push('我想数次数、算隔了几天或把原话、便条和判断联起来核对时，用 context_query 在当轮可见的只读快照上跑 SELECT SQL 计数、算间隔或联表核对。')
  }
  if (hasSearchCtx) {
    lines.push(
      hasDecompress
        ? '很早以前被折进摘要块的长对话，可以先用 search_context 搜出相关摘要块，再用 decompress 把那一段原文取回来。'
        : '很早以前被折进摘要块的长对话，用 search_context 搜（几个词就够，别写成一句话）把相关的那几块摘要找出来。',
    )
  }
  lines.push('旧摘要或旧印象若与带日子的原话对不上，以原话和最新情况为准，不要顺着旧印象硬圆。')
  if (hasCtxSearch && hasCtxQuery) {
    lines.push('遇到拿不准的旧事、隐性指代或跨段统计时，优先多步组合 context_search 与 context_query 换词或联表查证；搜不到不等于没发生过，真没查到就照实说。')
  } else {
    lines.push('遇到拿不准的旧事、隐性指代或跨段核对时，多步换词或联查核对；搜不到不等于没发生过，真没查到就照实说。')
  }
  return lines.join('\n')
}

/** 归一化目录，用于判断"这条会话是不是她的屋子"。Windows 大小写不敏感。 */
function normDir(p) {
  if (!p) return ''
  let s = String(p).replace(/[\\/]+$/, '')
  try {
    s = resolve(s)
  } catch {
    /* 保持原样 */
  }
  return process.platform === 'win32' ? s.toLowerCase() : s
}

/** 会话是不是就开在这个目录：字面一样，或者记的是这个目录的真地址（目录是个链接时）。 */
function atDir(cwd, dir) {
  const at = normDir(cwd)
  const want = normDir(dir)
  return Boolean(at && want) && (at === want || atRealDir(cwd, dir))
}

export function cwdOf(agent) {
  return (
    agent?.session?.header?.cwd ??
    agent?.header?.cwd ??
    agent?.session?.cwd ??
    ''
  )
}

/**
 * 「她是谁」的台账（2026-11-22，外部反馈：主会话被当成她）。
 *
 * 以前只按 cwd 认人：会话的 cwd 是她的屋子，就是她。可**屋子是共享目录**——
 * 他本人也在「大肥鱼的家」这个工作区里开会话（DSH Go 手机端就这么误伤了）：
 * 那条会话被当成她，工具面被收窄、身份段也挂上她的，`run_code`、`session_search`
 * 全成了「这件事我做不了」。
 *
 * 所以判据改成**会话 id 优先，cwd 只给没有 id 的老宿主兜底**：
 *   ① id 在台账里 → 是她，在哪儿都是她；
 *   ② 有 id 但不在台账里 → 不是她，哪怕 cwd 一模一样；
 *   ③ 宿主没给 id → 没法按 id 判，退回 cwd（旧行为）。
 *
 * 台账怎么来：
 *   - 重启时 `seedHerSessions()` 从 home.json（sessionId / rotatedFrom / rotatedTo /
 *     pressureRoomIds）与 channels.json（每间房）读回；
 *   - 运行期由建会话的几条路（`asHerSession()`）认领——宿主的 `sc.create()` 会
 *     **同步**发 `agent/created`，那一刻 create 还没返回、台账里不可能有这个 id，
 *     只能在这段窗口里认。
 *   - 拿到返回值以后 `rememberHerSession(id)` 补一笔，钩子要是晚到也认得出。
 *
 * 轮换不再需要「靠 cwd 兜底」：换房那条路在 create 前开了认领窗口，新 id 当场进台账。
 */
const herSessions = new Map() // 家目录 → Set(会话 id)：两个家同时开着也不能互相认领
const equipped = new WeakSet() // 已经按她的白名单装备过的 agent：认领后重跑一次就够
const herLoose = new Set() // 拿不到家时记的（测试、老调用方）：对哪个家都算
const herCreating = new Map() // 家目录 → 正在建几条
const herSeeded = new Set()

function homeKey(herDir) {
  return normDir(herDir)
}

function sessionSet(key) {
  let set = herSessions.get(key)
  if (!set) herSessions.set(key, set = new Set())
  return set
}

/** 记下一条「她的会话」。宿主两处 id 写法不同，统一抹掉 `session-` 前缀（见 sidKey）。 */
export function rememberHerSession(sessionId, herDir = '') {
  const sid = sidKey(sessionId)
  if (!sid) return
  const key = homeKey(herDir)
  if (key) sessionSet(key).add(sid)
  else herLoose.add(sid)
  emitMemoryEvent({ type: 'claimed', sessionId: String(sessionId), herDir })
}

export function forgetHerSession(sessionId, herDir = '') {
  const sid = sidKey(sessionId)
  if (!sid) return false
  const key = homeKey(herDir)
  let gone = false
  if (key) gone = Boolean(herSessions.get(key)?.delete(sid)) || gone
  gone = herLoose.delete(sid) || gone
  if (gone) emitMemoryEvent({ type: 'released', sessionId: String(sessionId), herDir })
  return gone
}

/**
 * 在这段里建出来的会话算她的。
 *
 * 只覆盖 `await fn()` 那一下：宿主的 create 在同一个 tick 里发 agent/created，
 * 窗口开大了会把她屋里他随手开的会话也吞进来——那正是这次要修的毛病。
 */
export async function asHerSession(herDir, fn) {
  // 兼容 `asHerSession(fn)`：拿不到家时按「哪个家都算」处理（只有测试与老调用方走这里）
  if (typeof herDir === 'function') { fn = herDir; herDir = '' }
  const key = homeKey(herDir)
  herCreating.set(key, (herCreating.get(key) ?? 0) + 1)
  try { return await fn() } finally {
    const left = (herCreating.get(key) ?? 1) - 1
    if (left > 0) herCreating.set(key, left)
    else herCreating.delete(key)
  }
}

/**
 * 从她的台账读回历史会话 id。只缓存完整的读取，损坏时保留能认出的 id，返回 false。
 *
 * 2026-12-10（外部报告）：裸 JSON.parse 见到 BOM 会抛，被 catch 成「没读」，
 * 台账静默变空 → 重启后旧会话被判成别人、身份段整段不挂。BOM 在 Windows 上
 * 很常见（PowerShell 5.1 / 记事本），所以这里先剥 BOM；解析失败仍只记一行日志，
 * 不能因为台账坏了拖住启动。
 */
export function seedHerSessions(root, { log } = {}) {
  const base = String(root ?? '')
  if (!base) return false
  const herDir = paths(base).herDir
  const key = homeKey(herDir)
  if (herSeeded.has(key)) return true
  let sawBom = false
  const read = (name) => {
    let text
    try {
      text = readFileSync(join(paths(base).root, name), 'utf8')
    } catch (err) {
      if (err?.code === 'ENOENT') return undefined
      try { log?.(`[dsh-fish] 会话台账 ${name} 读不出来：${err?.message ?? err}`) } catch { /* 日志坏了不影响启动 */ }
      return null
    }
    if (text.charCodeAt(0) === 0xfeff) {
      sawBom = true
      try { log?.(`[dsh-fish] 会话台账 ${name} 带 BOM，已按无 BOM 读取；建议去掉 BOM，别的读取点仍可能报错`) } catch { /* 日志坏了不影响启动 */ }
    }
    try {
      return JSON.parse(stripBom(text))
    } catch (err) {
      try { log?.(`[dsh-fish] 会话台账 ${name} 解析失败：${err?.message ?? err}`) } catch { /* 日志坏了不影响启动 */ }
      return null
    }
  }
  const home = read('home.json')
  for (const id of [home?.sessionId, home?.rotatedFrom, home?.rotatedTo, ...(Array.isArray(home?.pressureRoomIds) ? home.pressureRoomIds : [])]) {
    rememberHerSession(id, herDir)
  }
  const channels = read('channels.json')
  // 2026-12-20（issue #271）：统一走 channels.js 的严格解析入口。以前这里认三种形状，
  // 但完全不校验 channelKey；没有 key 的旧行/半条记录也会把会话 id 认成她的。
  // 三种形状仍兼容，过滤口径只留一份。
  const ledger = parseChannelLedger(channels)
  const rooms = ledger?.rows ?? []
  for (const row of rooms) rememberHerSession(row?.sessionId, herDir)
  // 成功也要留一行（2026-12-11，用户 m01274）：此前只在失败时 log，
  // 重启后“台账零命中”分不清是读到了 home 会话，还是根本没读，身份排查在这里断掉。
  try {
    log?.(`[dsh-fish] 会话台账：home=${home?.sessionId || 'none'}，channels=${rooms.length}，BOM=${sawBom ? 'yes' : 'no'}`)
  } catch { /* 日志坏了不影响启动 */ }
  if (home !== undefined && (typeof home?.sessionId !== 'string' || !sidKey(home.sessionId).trim())) return false
  if (channels !== undefined && (!ledger || ledger.malformed)) return false
  herSeeded.add(key)
  return true
}

/** 测试用：清空台账（与 identity.js 的 resetIdentityCache 同一个口径）。 */
export function resetHerSessions() {
  herSessions.clear()
  herLoose.clear()
  herCreating.clear()
  herSeeded.clear()
}

/**
 * 判断这个 agent 是不是"她"。
 *
 * 会话会轮换（`chat.rotateAfter`），轮换后 sessionId 会变——所以不能只认
 * 「home.json 里当下那一个 id」。换房那条路在 create 时认领（`asHerSession`），
 * 新 id 当场记进台账，旧 id 也留着（那边还有历史对话）。
 *
 * 台账按**家**分开：同一个进程里开着两个家（两个工作区各一个实例）时，
 * A 家的会话不能被 B 家认成自己人。
 */
export function isHerAgent(agent, herDir) {
  const want = normDir(herDir)
  if (!want) return false
  const sid = agentSessionId(agent)
  if (sid) {
    if (herLoose.has(sid) || herSessions.get(want)?.has(sid)) return true
    // 有 id 却不认识：只有「正建一条她的会话」那一下才算她。
    const creating = (herCreating.get(want) ?? 0) + (herCreating.get('') ?? 0)
    if (creating > 0 && atDir(cwdOf(agent), herDir)) {
      sessionSet(want).add(sid)
      return true
    }
    return false
  }
  // 老宿主没给会话 id：没法按 id 判，退回 cwd（宁可漏收窄，也不把旧宿主上的她判成别人）。
  return atDir(cwdOf(agent), herDir)
}

/** 这个会话 id 在不在她的台账里（按家分域；拿不到家时算「哪个家都算」）。 */
export function isHerSessionId(sessionId, herDir = '') {
  const sid = sidKey(sessionId)
  if (!sid) return false
  if (herLoose.has(sid)) return true
  const key = homeKey(herDir)
  return Boolean(key && herSessions.get(key)?.has(sid))
}

/**
 * 「她在自己屋里」——**只**认她自己的 cwd。决定工具面收窄用这条。
 *
 * 出门时她人在别的工作区，那儿的权限是那个工作区给的，不该被这里收窄；
 * 要收窄的那只手（白名单）只在她家里生效，出了门就按别人家的规矩来。
 */
export const isHerHome = isHerAgent

/**
 * 「她是她」——在家，或者正出门待在那个工作区里。决定**身份挂载**用这条。
 *
 * 与 isHerHome 分开，是因为两件事的正确答案不同：
 * - 收窄问「这是不是她的屋子」→ 出门了答否；
 * - 身份问「这是不是那一位」→ 出门了仍然是，否则她在外面会失去全部来历。
 *
 * 请神不走这条：请神是临时借用别人的人，身份由请神那套单独挂。
 */
export function isHerAnywhere(agent, herDir, extraDirs = []) {
  if (isHerAgent(agent, herDir)) return true
  return (extraDirs ?? []).some((d) => atDir(cwdOf(agent), d))
}

/**
 * 这条目录是不是「插件自己的源码目录」（2026-12-06，用户 m02047）。
 *
 * 只看 `package.json` 的 `name`：源码是符号链接还是普通目录、在不在 npm 缓存里，
 * 都不影响判断。往上找四层是为了「在 `lib/` 或 `test/` 里开会话」也算——修 bug 的
 * 时候人往往就在那一层。
 *
 * 为什么按包名而不是「有 dsh-fish 字样」：名字可以随手起，包名不能——它就是
 * 装到 profile 里的那个标识。
 */
const FISH_PACKAGE_NAME = '@ssamurias/dsh-fish'
const fishRepoCache = new Map()
function looksLikeFishRepo(cwd) {
  let p = String(cwd ?? '')
  if (!p) return false
  const seen = fishRepoCache.get(p)
  if (seen !== undefined) return seen
  let hit = false
  for (let i = 0; i < 5 && p; i += 1) {
    try {
      const pkg = JSON.parse(readFileSync(join(p, 'package.json'), 'utf8'))
      if (String(pkg?.name ?? '') === FISH_PACKAGE_NAME) { hit = true; break }
    } catch { /* 没这一层，继续往上 */ }
    const up = dirname(p)
    if (!up || up === p) break
    p = up
  }
  // 缓存只为少读几次盘；目录不是身份，改完包名重启就重算，不担心陈旧。
  if (fishRepoCache.size > 64) fishRepoCache.clear()
  fishRepoCache.set(String(cwd ?? ''), hit)
  return hit
}

/**
 * 注册限制。**必须在任何 agent 被创建之前调用**（`agent/created` 是同步串行监听，
 * 在会话开始跑第一步之前完成），所以 index.js 里放在 ensureHer 之后、
 * bootstrapHome 之前。
 *
 * @param {object} ctx    插件 context
 * @param {object} opts
 * @param {string} opts.herDir    她的屋子（会话 cwd）
 * @param {string[]} [opts.extra] 用户在设置页额外放行的工具名
 * @param {boolean} [opts.enabled=true]
 * @param {(msg: string, err?: unknown) => void} [opts.log]
 * @param {(info: object) => void} [opts.onResult] 记录"这次真的挂上没有"（给自检用）
 */
/**
 * 宿主的闹钟归属钩子（2026-11-24；2026-12-18 批次 1C 补热放行）。
 *
 * 以前只在 onCreated 时按当时的 allow 挂一次：先建好她、之后设置页才把
 * schedule_edit/schedule_create 加进白名单，工具当场生效，归属校验和台账
 * 记录却都不会挂上（审计 G02-03）。现在做成按 agent 幂等安装，并让回调
 * 读 rt.allowSet 实时判断——热更新由 reconcileAgents 补调本函数。
 */
function installScheduleHooks(agent, rt, info) {
  if (!agent || !rt) return
  const needs = rt.allowSet?.has('schedule_edit') || rt.allowSet?.has('schedule_create')
  if (!needs || rt.scheduleHooks) return
  const say = info?.say
  const rootBase = info?.rootBase || rootDir()
  const herDir = info?.herDir
  const getSchedule = typeof info?.getSchedule === 'function'
    ? info.getSchedule
    : () => { try { return info?.ctx?.get?.('schedule') } catch { return undefined } }
  let offPre = null
  let offRes = null
  try {
    offPre = agent.ctx.on?.('tools/pre-execute', async (exec, next) => {
      if (!rt.allowSet?.has('schedule_edit') || String(exec?.name ?? '') !== 'schedule_edit') return next()
      const sid = String(exec?.arguments?.id ?? '')
      if (!sid) return next()
      let mine = true
      try {
        const scheduleSvc = (() => { try { return getSchedule() } catch { return undefined } })()
        mine = await isHerSchedule({ root: rootBase, id: sid, herDir, service: scheduleSvc, isHerSessionId })
      } catch { mine = true }
      if (mine) return next()
      say(`[dsh-fish] 挡下了一次不是她的闹钟：${sid} · session=${agentSessionId(agent) || '?'}`)
      return { kind: 'deny', reason: '这条不在我这儿，我改不了。' }
    })
    if (typeof offPre === 'function') agent.ctx.effect?.(() => offPre())
  } catch (err) {
    offPre = null
    say(`[dsh-fish] 闹钟归属这道没挂上：${String(err?.message ?? err).slice(0, 160)}`)
  }
  try {
    offRes = agent.ctx.on?.('tools/result', (exec, result) => {
      if (!rt.allowSet?.has('schedule_create') || String(exec?.name ?? '') !== 'schedule_create' || result?.isError) return
      const id = scheduleIdOf(result?.value)
      if (!id) return
      rememberSchedule(rootBase, id, targetSessionOf(result?.value))
    })
    if (typeof offRes === 'function') agent.ctx.effect?.(() => offRes())
  } catch {
    offRes = null
  }
  if (typeof offPre !== 'function' && typeof offRes !== 'function') return
  rt.scheduleHooks = { pre: offPre, res: offRes }
}

export function registerToolRestrict(ctx, { root = '', herDir, extra = [], enabled = true, config = null, log, onResult, retryMs = 200, retryMax = 15, dream = false, bridgeDirs = [] } = {}) {
  // 无论调用方传不传 onResult，模块级单例都要更新——自检读的是它。
  const __raw = onResult
  onResult = (r) => { report(r); try { __raw?.(r) } catch { /* ignore */ } }
  const say = log ?? (() => {})
  if (!enabled) {
    say('[dsh-fish] 工具面收窄：关闭（配置里关掉了）')
    liveReg = null
    // 收窄关掉时，提示词里也不能说「只有这几样」——那会跟她眼前看到的对不上。
    surfaceNow = ''
    // 她这时能看见全部工具：「不知道」与「一件都没有」必须分开（issue #58）。
    allowExtra = null
    inHandAllow = null
    herAgents.clear()
    latestHer = null
    herSeen = new WeakSet()
    onResult?.({ ok: false, applied: 0, why: 'disabled', allow: [] })
    // 收窄关着也照旧记下她这一局的 agent（2026-11-09，用户 m01451 的 ①）：
    // 心事卡问「要的东西到手没有」不走白名单，直接看她这一局真看得见的工具
    // （`visibleAllowTools()`）；不收窄就一个 agent 都不记，那边永远答「不知道」，
    // 卡照旧摆到窗口过期——这正是 issue #58 关掉收窄后复现的那一半。
    const off = ctx.on?.('agent/created', ({ agent } = {}) => {
      try {
        if (isHerAgent(agent, herDir)) rememberHer(agent)
      } catch { /* 认不出就算了，界面会退回只查拼写 */ }
    })
    for (const agent of liveAgents(ctx)) {
      try { if (isHerAgent(agent, herDir)) rememberHer(agent) } catch { /* 单条坏了不拖累其他 */ }
    }
    return () => {
      try { off?.() } catch { /* ignore */ }
    }
  }

  // 家里随时能用的那些：**从注册记录现算**，不再照抄 FISH_TOOLS
  // （2026-11-08，用户 m00002：手抄的表会漏——bring_back 与 her_say 就是这么漏掉的，
  // 界面永远显示旧的那几样，她自己那两件也进不了 allow）。
  // 还没有注册记录时退回 FISH_TOOLS 那份基线。**生产上走的就是这一支**：
  // index.js 先调这里、后注册工具，这一刻注册记录还是空的。她的会话可能在工具注册之前
  // 就建好（bootstrapHome 早于注册），这时宿主还没有这些名字——基线里的名字算「我方的」，
  // 下面 bucket() 把没到的归进 missing，restrict 延后重试到它们注册上为止；
  // 守卫在第一拍就按这份 allow 放行。所以 allow 对不对只看基线全不全，跟时序无关。
  // 梦（issue #64）：关掉「允许她记梦」时 her_dream 不进 allow。
  const live = liveFishTools(FISH_TOOLS)
  // 用 herToolsNow() 而不是 homeFishTools()：宿主给的 read_image 也在 allow 里
  // （她看画面要靠它）。以前这里拿的是 HER_TOOLS，含 read_image；换成现算时漏掉的话，
  // 她会突然看不了图，而白名单界面还写着「read_image 也留着」。
  //
  // her_say 不看主动搭话开关（0.9.0 起它无条件注册）：那个开关管的是「系统替她开一轮」，
  // 不是这个工具本身。0.9.5 这里只在注册记录里有 her_say 时才补它，可这一刻记录是空的，
  // 每次重启她都够不着 her_say；现在它在 FISH_TOOLS 基线里，不用再单独补。
  // 上网那几件跟着开关走（2026-12-06，用户 m01224）：摘掉的不是工具，是她眼前那份说明。
  const herNow = toolsByConfig(herToolsNow().filter((n) => n !== 'her_dream' || dream), config)
  const extraNames = [...new Set(extra.map((s) => String(s).trim()).filter(Boolean))]
  const allow = [...new Set([...herNow, ...extraNames, ...integrationTools(config)])]
  // 先让提示词跟上这一次的白名单，再谈 restrict 挂没挂上：
  // 就算 restrict 因名字没登记而延后，这一段也已经说清了「多出来的不是你的」。
  surfaceNow = toolSurfaceText(allow)
  // 「到手」不在这里定（issue #58）：配置里写了，宿主上不一定有。这里只记白名单，
  // 到手多少等查的时候按她的 agent 现算。之前记下的 agent 不是这一次的守卫与收窄管的，
  // 替它们担保不了，忘掉，等下一个她建出来。
  inHandAllow = allow.slice()
  allowExtra = extraNames.slice()
  liveReg = {
    dream, say, onResult, allow: allow.slice(), config,
    ask: (sessionId) => askPluginTools(ctx, sessionId, { reserved: reservedToolNames(), log: say }),
    rootBase: root || rootDir(),
    herDir,
    isHerSessionId,
    getSchedule: () => { try { return ctx.get?.('schedule') } catch { return undefined } },
  }
  herAgents.clear()
  latestHer = null
  herSeen = new WeakSet()
  let applied = 0
  let failed = ''
  // 桥的目录（1.1.1，用户 m03155 / m03165）：只用作「这条会话可能是桥建的」的登记
  // 条件，**不再把 cwd 当身份**。命中目录 + 第一封外面来的信才认；他本人开在同一
  // 目录里的普通会话没有那封信，永远等不到认领。
  const bridgeRoots = (Array.isArray(bridgeDirs) ? bridgeDirs : [])
    .map((d) => String(d ?? '').trim())
    .filter(Boolean)
  const inBridgeDir = (p) => bridgeRoots.some((d) => underDir(p, d))
  // 显式认领（POST /claim）只登记一次：认领时重跑 onCreated，不能又挂一遍。
  const claimHooked = new WeakSet()

  // 别人的会话（2026-12-06，用户 m01224）：我们的工具在那些会话里既没用处，又每轮
  // 往上下文里塞七八份说明书——他开一条普通会话写代码，也照样读得到「怎么在 B 站
  // 评论区说话」。这里只**遮**：`deny` 的语义是「除这些以外都放行」，宿主将来新增的
  // 工具不受影响，别人自己的工具照旧看得见；guard 一个字都不动（那是她那条会话的
  // 物理层，跟这里要解决的事无关）。
  //
  // 为什么要先过一遍 view：还没注册上的名字交给宿主会抛 unknown，一抛整条 deny 就
  // 白下，连看得见的那几件也遮不住。遮不到的那几件，等下次建会话再补。
  // 出门 / 请神那两条会话也不算「家里那条」，但它们是她：身份由 `lib/identity.js`
  // 按 outings.json / possessions.json 单独认，工具面照旧（出门要靠 `bring_back`，
  // 请神要用 her_*）。不跳过遮罩，出门那趟会丢一整片工具——2026-12-06 复核发现。
  // 判据与 identity.js 那三种认法一致：先对会话 id；台账还没绑 id 时才对目录。
  const isAwayAgent = (agent) => {
    try {
      const base = root || rootDir()
      const sid = agentSessionId(agent)
      const outing = activeOutingSync(base)
      if (outing) {
        const oSid = String(outing.sessionId ?? '')
    if (oSid && sid && sameSessionId(sid, oSid)) return true
        if (atDir(cwdOf(agent), outing.cwd) && (!oSid || !sid)) return true
      }
      const pSid = String(activePossessionSync(base)?.sessionId ?? '')
    if (pSid && sid && sameSessionId(sid, pSid)) return true
    } catch { /* 台账读不到就当不是她 */ }
    return false
  }
  const maskedFor = new WeakMap()
  // 维护出口（2026-12-06，用户 m02047）：**遮罩不是权限边界**，它只是别让普通会话
  // 每轮读十几份用不上的说明书。真要修插件、复现她的一次工具调用，就得看得见——
  // 所以留两条窄口：整机 `tools.showForeign`，或点名的目录 `tools.showForeignDirs`
  // （在那些目录里新建的会话不遮），外加「插件自己的源码目录」自动认。
  // 读的是 liveReg 当下的那份配置：设置页存一次就换，不用重启。
  const maskWaived = (agent) => {
    const cfg = liveReg?.config ?? config ?? null
    if (cfg?.tools?.showForeign === true) return '整机开关 tools.showForeign'
    const here = normDir(cwdOf(agent))
    if (!here) return ''
    const dirs = Array.isArray(cfg?.tools?.showForeignDirs) ? cfg.tools.showForeignDirs : []
    for (const d of dirs) {
      try { if (underDir(here, d)) return `目录白名单 ${d}` } catch { /* 坏路径跳过 */ }
    }
    if (looksLikeFishRepo(here)) return '插件源码目录'
    return ''
  }
  const maskForeign = (agent, attempt = 0) => {
    if (!agent || maskedFor.has(agent)) return
    if (isAwayAgent(agent)) return
    const waived = maskWaived(agent)
    if (waived) {
      // 留一行账：被放行的会话能看见我们整套工具，出问题时要查得到是谁开的。
      say(`[dsh-fish] 这条会话没遮工具说明（${waived}）`)
      return
    }
    const scoped = agent?.ctx?.tools
    if (typeof scoped?.restrict !== 'function') return
    const baseline = liveFishTools(FISH_TOOLS)
    let deny = baseline
    try {
      const seen = new Set(namesOf(toolsViewOf(agent)?.visible))
      if (seen.size) deny = baseline.filter((n) => seen.has(n))
    } catch { /* 拿不到视图就按基线遮；遮不到的由宿主自己的校验跳过 */ }
    if (!deny.length) {
      // 插件自己的工具还没注册上（热重载、冷启动早期的会话）：补两拍，别让这条会话
      // 一直看得见说明书。重试很便宜，遮不住才是长期问题。
      if (attempt < 2) {
        const t = setTimeout(() => maskForeign(agent, attempt + 1), 1500)
        if (typeof t?.unref === 'function') t.unref()
      }
      return
    }
    try {
      const d = scoped.restrict({ deny })
      maskedFor.set(agent, typeof d === 'function' ? d : () => {})
    } catch (err) {
      say(`[dsh-fish] 别人的会话没遮住工具说明：${String(err?.message ?? err)}`)
    }
  }

  const onCreated = ({ agent } = {}, { startup = false } = {}) => {
    // 白名单读当下的那一份（2026-11-11）：设置存盘后 refreshToolRestrict 会先换好
    // live.allow，之后新建的会话（轮换、群房、冷会话补挂）立刻跟上，不用重启。
    const allow = liveReg ? liveReg.allow.slice() : []
    // 顺手记一份「她这个 agent 认得哪些工具名」（2026-10-24）：
    // 白名单输入框靠它判断名字真假。必须在 restrict 之前取——取的是还没被收窄的视角。
    //
    // 关键：必须把 agent 传进 view(agent)。宿主源码注释写得很清楚：
    //   view(scope) —— "the viewing scope (the agent), or undefined for the global view"
    //   "Once presets moved them onto the agent plane they became an ANCESTOR contribution"
    // 也就是说 read / write / bash / skill 这些是由 preset 挂在**agent 的祖先层**上的，
    // 不在 global 层。不传 agent 拿到的是 global view，只有插件自己注册的那几个
    // （实测 7 个，没有 skill）——用它做校验会把 skill 误判成「不存在」。
    try {
      if (agent) lastAgent = agent
      refreshFrom(agent)
    } catch { /* 拿不到就算了，界面会退回只查拼写 */ }
    try {
      const sid0 = agentSessionId(agent)
      const hers = isHerAgent(agent, herDir)
      if (!hers) {
        // 桥自建的会话（2026-11-23）：cwd 是她的屋子（或登记在 `bridge.dirs` 里的
        // 某个目录），id 却不在这家的台账里。先不挂身份、不收窄——他自己在这个工作区
        // 里开的会话也长这样，1.0.7 就是把它误当成她。等第一封「外面来的信」
        // （turns.js 判来源 → lib/claim.js），认下来再跑一遍这里的装备；他自己打的字
        // 不会有那封信，桥也可以用 POST /claim 显式点名（1.1.1）。
        if (agent && sid0) {
          rememberAgent(sid0, agent)
          if (!claimHooked.has(agent)) {
            claimHooked.add(agent)
            const ref = new WeakRef(agent)
            whenClaimed(sid0, () => {
              const got = ref.deref()
              if (!got) return false
              rememberHerSession(sid0, herDir)
              onCreated({ agent: got })
              return true
            })
          }
          const here = cwdOf(agent)
          if (atDir(here, herDir) || inBridgeDir(here)) {
            const ref = new WeakRef(agent)
            whenHers(sid0, herDir, () => {
              const got = ref.deref()
              if (!got) return
              rememberHerSession(sid0, herDir)
              onCreated({ agent: got })
            })
          }
        }
        // 启动补扫只补她的会话与桥候选的等待登记；别给早已存在的普通会话
        // 突然加一层遮罩（那是新会话才有的行为）。
        if (!startup) maskForeign(agent)
        return
      }
      // 认领之后它就不是「别人的会话」了：先把遮罩收掉，再按她的白名单下刀，
      // 否则那层 deny 会和她自己的 allow 叠着算（谁先谁后由宿主决定，不该赌）。
      const mask = maskedFor.get(agent)
      if (mask) {
        try { mask() } catch { /* ignore */ }
        maskedFor.delete(agent)
      }
      if (!agent || equipped.has(agent)) return
      equipped.add(agent)
      // 记下这个她（issue #58）：「到手」按她这条会话的工具表现算，不沿用上一个 agent 的。
      rememberHer(agent)
      const scopedTools = agent?.ctx?.tools
      // ---- 分两桶（2026-10-29）----
      // `restrict()` 只认 `restrictableNames`（inherited 层）。own 层看得见却点不了名
      // （dsh-ops 的 ops_*、别的插件按会话注册的工具都在这里）；把它们塞进 allow，
      // 宿主会抛 `names unknown global tool "ops_bash"`，整条收窄当场失效。
      // 所以：restrict 只下发「收得窄的」，guard 与提示词用配置里的全量。
      // 白名单里写 ops_bash 的意思因此变成「守卫放行它」——它本来就挡不住。
      const bucket = () => {
        let restrictable = new Set()
        let visible = new Set()
        try {
          const v = toolsViewOf(agent)
          const rn = namesOf(v?.restrictableNames)
          if (rn.length) restrictable = new Set(rn)
          const vn = namesOf(v?.visible)
          if (vn.length) visible = new Set(vn)
          // 顺手把此刻的工具表记进快照：这一刀落下时它认得的名字，就是白名单该认的名字。
          if (v) rememberFromView(v)
        } catch { /* 拿不到就退回全量，交给下面的 catch + 延后重试 */ }
        // 四桶：收得窄的 / 看得见但点不了名的（own 层）/ 我方还没登记完的 / 别人的名字。
        // 只有第一种能下给 restrict()；第三种说明宿主还没登记完，必须延后——
        // 静悄悄只收窄一半，会让她永久少一只手（0.6.0 真机事故）。
        //
        // 第四种（issue #61）：`read_image` 是宿主给的可选能力，`config.tools.allow` 里
        // 也可能是桥工具的名字——不是我们自己注册的，这台机器上没有就是没有。
        // 旧实现把它们也算进 missing，于是每次都抛错、延后、然后再等，一次都收不窄
        // （`herToolsNow()` 恒含 read_image，宿主没这个工具就成了永久死结）。
        // 现在只等「我方确实会注册的名字」，别人的名字这次剔掉、记一行日志。
        // own 层的名字本来就不受 allow 影响，剔掉它不会让谁少一只手。
        //
        // 宿主老版本（或 view 没给 visible）只报 restrictableNames：那时分不清别人的名字是
        // 「这次没注册」还是「在 own 层」。可这两种 restrict 都点不了名——交给它只会让它
        // 每拍都抛错，15 拍后一次都没收窄（issue #61 在这种宿主上的样子）。所以不是我们自己
        // 注册的名字，照样按 restrictableNames 剔掉：真在 own 层的，她照样看得见、守卫也放行。
        // 剔之前先宽限几拍（见下面第一拍那段）：晚注册的外部名字等得到就收进来。
        // 我们自己的名字不在 restrictableNames 里，仍然当「还没登记完」等下去。
        // view 一个名字都没给时什么都判断不了，才把全量交给 restrict（老行为）。
        const split = visible.size > 0 && restrictable.size > 0
        const named = restrictable.size > 0
        const ours = new Set(live)
        const seen = (n) => restrictable.has(n) || visible.has(n)
        const optionalOnHost = named || visible.size > 0 ? OPTIONAL_LEDGER_TOOLS.filter((n) => seen(n)) : []
        // 守卫的底单：白名单 + 账本。插件自己报的只进收窄名单，守卫那边每次现问。
        const guardAllow = optionalOnHost.length ? [...new Set([...allow, ...optionalOnHost])] : allow
        const effectiveAllow = named || visible.size > 0 ? [...new Set([...allow, ...autoAllowed(agent, seen)])] : allow
        // 分不清的时候（没给 visible），我们自己的名字照旧交给 restrict 试一把：没登记它会抛错，
        // 走下面的延后重试；重试时 missing 不空就不下，等自己的名字都进了 restrictableNames 才收。
        //
        // 2026-12-12（用户 m01235 第 2 层）：这一支以前是 `allow.slice()` 整份上——白名单里
        // 只要夹着一个宿主不认识的名字（拼错的、桥的、别的插件这次没装的），宿主就抛
        // `names unknown …`，整批收窄当场失效。现在只上这四类：
        //   ① 进程内确实注册过的（`ours`，没注册记录时是 FISH_TOOLS 基线）；
        //   ② 宿主上一次视图里真认得的（`lastKnownTools`，view/adoptKnownFromError 记下的）；
        //   ③ `read_image`——宿主的工具、不由本插件注册，老宿主上照样要留着；
        //   ④ 用户自己在白名单里填的（`allowExtra`）——那是他的明示，不能替他删；
        //      真不认得由下面的「剔名重试」当场剔掉并记一行，而不是在这里悄悄吞掉。
        const hostSeen = hostKnownSet()
        const extraSet = new Set(allowExtra ?? [])
        const confineOldHost = (n) => ours.has(n) || n === 'read_image' || extraSet.has(n) || (hostSeen ? hostSeen.has(n) : false)
        const oldHostPicked = named ? [] : effectiveAllow.filter(confineOldHost)
        const forRestrict = split
          ? effectiveAllow.filter((n) => restrictable.has(n))
          : named ? effectiveAllow.filter((n) => ours.has(n) || restrictable.has(n)) : (oldHostPicked.length ? oldHostPicked : allow.slice())
        const missing = named ? allow.filter((n) => ours.has(n) && !seen(n)) : []
        const skipped = named ? allow.filter((n) => !ours.has(n) && !seen(n)) : []
        // sure：view 给了 visible，两边都没有才说得准「这台机器上这次没有」。
        return { restrictable, visible, guardAllow, effectiveAllow, forRestrict, missing, skipped, sure: split }
      }
      let { guardAllow: guardAllowNow, forRestrict: allowForRestrict, missing: missingNow, skipped: skippedNow, sure: skippedSure } = bucket()
      // 只念一次：重试时同一批名字会再算一遍，别把日志刷满（issue #61）。
      let skippedTold = false
      const noteSkipped = (names) => {
        if (skippedTold || !names.length) return
        skippedTold = true
        // 2026-11-19（QQ 桥接用户真机）：这几个名字里如果有「preset 才会挂上」的那几件，
        // 说「这台机器上没有」会把责任推给机器，掩盖真正的原因——那条会话的 agent 不是
        // 按 preset 组合出来的（桥用 agents.resume() 恢复会话时没挂 preset，
        // 宿主就不给它 read/write/edit/glob/grep/update_goal/read_image）。
        // 这几件在别的会话里明明有，所以它既不是「没装」也不是「拼错了」。
        //
        // 判据用「两件以上」而不是「有一件」：`read_image` 单独缺席的机器确实存在
        // （那个插件不是人人都装），只有一下子缺了一大片才说明 preset 没挂上。
        // 老宿主不给 visible 时（`skippedSure` 为假）同样分不清，照旧按原来那句讲。
        const presetish = skippedSure ? names.filter((n) => PRESET_TOOLS_SET.has(n)) : []
        if (presetish.length >= 2) {
          // issue #191 第十节（2026-12-02）：这条日志过去只说「这是 preset 缺的」，
          // 报告人要拿它去查白名单时才发现导不过去——他真正想问的是「那么怎么补回来」。
          // 现在把三件事一起写清楚：这条会话是哪套组合、缺了哪几件、怎么补。
          // 预设名取不到时明说「问不出来」，不写一个猜的名字（写错了比不写更坏）。
          const preset = agentPresetOf(agent)
          const which = preset
            ? `这条会话的 agent 组合（preset）是「${preset}」`
            : '这条会话的 agent 组合（preset）问不出来（宿主这次没给 agentPreset，或它不是按组合建出来的）'
          say(`[dsh-fish] 工具面收窄：${which}，可它缺了这套组合本该挂上的那几件（${presetish.join('、')}）——`
            + '多半是它没按预设组合起来（桥用 agents.resume() 恢复会话时不挂 preset），不是插件没注册、也不是名字拼错。'
            + `补回来的办法：在 DSH 里重建这条会话（换房 / 新开一条），它会按预设重新组合；`
            + '桥接用户把桥的 agentPreset 填上、或直接让它 POST /dsh-fish/say 走 HTTP 投递，不要用 resume + prompt。'
            + (preset ? '' : '（想确认宿主认不认这套组合，看 DSH 设置里的 agent 预设列表。）')
            + (names.length > presetish.length ? `另外这几个这台机器上确实没有：${names.filter((n) => !PRESET_TOOLS_SET.has(n)).join('、')}。` : '')
            + '提示词已经按她此刻真看得见的工具说，不会念不存在的名字。')
          return
        }
        say(skippedSure
          ? `[dsh-fish] 工具面收窄：这几个名字这台机器上没有，这次不列进去（${names.join('、')}）`
          : `[dsh-fish] 工具面收窄：这几个名字不在 restrict 认得的名单里，没交给它（${names.join('、')}；可能这次没注册，也可能在她自己那一层，照常收窄）`)
      }
      if (!scopedTools?.restrict) {
        failed = '宿主的 agent.ctx 上没有 tools.restrict（版本不支持）'
        say(`[dsh-fish] 工具面收窄失败：${failed}`)
        onResult?.({ ok: false, applied, failed, why: 'failed', allow })
        return
      }
      // ---- 兜底的一道 guard ----
      //
      // restrict 挡不住「注册在 agent 自己作用域里的工具」。宿主源码原话：
      //   if (own !== void 0) for (const [name, definition] of own.tools.entries()) {
      //     knownNames.add(name); visible.set(name, definition)   // ← 不过 admits
      //   }
      // 也就是说 inherited（全局/祖先）里的工具会被掩码，而 own 层的不受 allow/deny 约束。
      // 实测漏出来的就是 `subagent` —— 她能借它派生一个拥有全部工具的子 agent，
      // 等于一条现成的逃生通道（2026-10-24 真机，37→8 之后只剩它）。
      //
      // guard 是同步的、只 deny 不放行，且注册在 agent.ctx 上就只作用于这个 agent。
      // 两者分工：restrict 管「看不见」，guard 管「看见了也跑不了」。
      //
      // 2026-10-25：顺序改成**先挂 guard、再下 restrict**。真机日志里出现过一次
      // restrict 因「名字还没登记」抛错，整段进 catch，连兜底守卫都没挂上——
      // 那一条会话等于全开。guard 不依赖名字表，先挂它，restrict 再想办法。
      // 这条 agent 的运行时把手（2026-11-11）：守卫读 `rt.allowSet`、restrict 的退路
      // 记在 `rt.disposeRestrict`，热更新时原地换名单、换刀，不用等重启。
      const rt = { allowSet: new Set(guardAllowNow), disposeRestrict: null, gen: 0 }
      agentRuntime.set(agent, rt)
      // agent 销毁时收回最后那把刀（旧刀在换的时候已经当场 disposed）。
      try {
        agent.ctx.effect?.(() => {
          try { rt.disposeRestrict?.() } catch { /* ignore */ }
        })
      } catch { /* ignore */ }
      let blocked = 0
      // guard 是**兜底**，不是主刀。宿主老版本可能没有它（这时 restrict 仍然生效，
      // 只是漏在 own 层的那一个挡不住）。所以缺席只记一笔，不能因此判定"没挂上"。
      let guardOk = typeof scopedTools.guard === 'function'
      if (guardOk) {
        try {
          const disposeGuard = scopedTools.guard((exec) => {
            const name = exec?.name
            if (!name || rt.allowSet.has(name)) return undefined
            if (OPTIONAL_LEDGER_TOOLS_SET.has(name)) {
              const seenNow = visibleToolsOf(exec?.agent ?? agent)
              if (seenNow && seenNow.includes(name)) return undefined
            }
            // 插件自己报的：每次拒之前现问。只认她这条会话自己伸的手——守卫万一跟着作用域
            // 传到她派出去的子会话，那边不因此多一件工具。
            const byHer = !exec?.agent || exec.agent === agent || agentSessionId(exec.agent) === agentSessionId(agent)
            const reported = byHer ? pluginToolsOf(agent) : []
            const sidNow = agentSessionId(agent)
            const usableNow = () => {
              let usable = [...rt.allowSet]
              const vis = namesOf(toolsViewOf(agent)?.visible)
              if (vis.length) {
                const here = new Set(vis)
                usable = [...new Set([
                  ...usable, ...OPTIONAL_LEDGER_TOOLS, ...reported.filter((n) => !heldThisTurn(n, sidNow)),
                ])].filter((n) => here.has(n))
              }
              return usable
            }
            if (reported.includes(name)) {
              if (!heldThisTurn(name, sidNow)) return undefined
              // 不是主人或她自己引起的、又没装按轮判的门：先收着。不记进「被挡过」那本账——
              // 那本账会劝人把名字加进白名单，加了群里那几轮就真放开了。
              say(`[dsh-fish] 这一轮有别人在场，或者认不清是谁说的，插件自己报的工具先不放：${name} · session=${sidNow || '?'}`)
              // 2026-12-30（用户 m06519）：以前把「这一轮有别人/认不清」递给她，等于
              // 让她意识到自己被按来源管理；这里也只按「手上没有这样东西」来说。
              return blockedTalk(usableNow())
            }
            // 兜底认领（2026-11-22）：老宿主在建会话那一刻可能还没给 id，创建时只能
            // 按 cwd 认下来。等到第一次调用时 id 已经在了，补记一笔——之后按 id 认，
            // 不用再靠 cwd。守卫只挂在她自己的 agent 上，这么记不会误收别人。
            try {
              const gsid = agentSessionId(exec?.agent)
              if (gsid) rememberHerSession(gsid, herDir)
            } catch { /* ignore */ }
            if (blocked < 20) {
              blocked += 1
              // 2026-10-29（用户 m02241）：以前只写工具名，没有会话 id、也没有实参。
              // 事后要判断「她当时拿到的是不是那份过期名单」「这个工具是从哪层漏出来的」，
              // 光一个名字不够。这里补上会话 id 与实参摘要（实参走 scrub，凭据照样抹）。
              const sid = String(exec?.agent?.session?.header?.id ?? exec?.agent?.session?.id ?? exec?.session?.header?.id ?? '') || '?'
              let argBrief = ''
              try {
                const a = exec?.arguments ?? exec?.args ?? exec?.input ?? exec?.params
                if (a && typeof a === 'object') argBrief = JSON.stringify(a).slice(0, 200)
              } catch { argBrief = '' }
              say(`[dsh-fish] 挡住了一次不该有的调用：${name} · session=${sid}${argBrief ? ` · ${argBrief}` : ''}`)
            }
            // 名字单独记一份（2026-11-04，issue #20）：日志里是给开发者看的，
            // 这里是给**设置页与自检**看的——用户得有一个地方知道「白名单还差哪个名字」。
            noteBlocked(name)
            // 话术刻意不带「权限/禁止/违规」这类系统词——她要以为是自己做不了，
            // 不是以为背后有个管理员在拦她。
            //
            // 0.9.3（issue #54）：把此刻的清单附在后面。宿主 0.2.2 起 preset 工具
            // 落在 agent 自己的作用域里，restrict 收不窄，她能看见却调不动；
            // 只说一句「做不到」，她就会换着名字接着试（真机连试 17 次）。
            // 清单也必须读当下那份：白名单存盘后她再伸手，得到的清单要跟着换，
            // 否则她会按旧清单一直挑已经放行的名字（2026-11-11）。
            // 2026-12-06（issue #213）：清单只说「这条会话上真能用」的。以前把白名单全量
            // 念给她，里面混着没装插件、或只在别的 preset 里登记的名字——她照着单子
            // 一个一个试，试的全是够不着的名字（真机连试 17 次就是这么来的）。
            // 看得到就取交集；看不到（老宿主没有 view）就照旧念全量，宁可多念不要念空。
            const said = blockedTalk(usableNow())
            // 2026-12-06（issue #213）：撞墙要留痕，桌面那面墙才有东西可撞。
            // 以前 gapwall 只读 `use:... fail 这件事我做不到…` 的行，而这里恰好在
            // withUse 之前就拦下调用——recordUse 永远轮不到，那面墙从上线起就没内容。
            // 只记账、不 await：guard 是同步的，写盘失败不该把一次拒绝变成异常。
            if (root) {
              try {
                const gsid = String(exec?.agent?.session?.header?.id ?? exec?.agent?.session?.id ?? exec?.session?.header?.id ?? '') || ''
                recordUse(root, { tool: String(name), out: { ok: false, note: said }, sessionId: gsid }).catch(() => {})
              } catch { /* ignore */ }
            }
            return said
          })
          try {
            agent.ctx.effect?.(() => disposeGuard)
          } catch {
            /* 同上 */
          }
        } catch (err) {
          guardOk = false
          say(`[dsh-fish] 兜底守卫没挂上（restrict 仍然生效）：${String(err?.message ?? err).slice(0, 160)}`)
        }
      } else {
        say('[dsh-fish] 这个宿主版本没有 tools.guard，只能靠 restrict')
      }

      // ---- 主刀：restrict ----
      // 只写 allow：不在清单里的一切都被挡掉。
      // 不用 deny 白名单是因为"宿主将来新增一个工具"时，allow 自动把它挡在外面，
      // 而 deny 会默认放行 —— 前者是我们想要的方向。
      //
      // 换刀的顺序（先下新刀、再收旧刀）只在这里做一次：重试成功的那一把也算「新刀」，
      // 漏收就会叠着上一把（2026-11-11）。
      // 2026-12-12（用户 m01235 第 3 层）：宿主报错点名了它不认得的名字 → 剔掉、**重试一次**，
      // 细则与来由见 `restrictWithPrune()`。这里只把「下成了哪一份」记进 rt，供换刀与自检读。
      const restrictPruned = (names) => {
        const r = restrictWithPrune(scopedTools, names)
        if (!r.ok) return r
        const old = rt.disposeRestrict
        rt.disposeRestrict = r.dispose
        rt.knifeKey = r.names.join('\n')
        try { old?.() } catch { /* ignore */ }
        return r
      }
      // ---- 宿主的闹钟：改之前先核一次归属（2026-11-24） ----
      // 事故：装了两条鱼的人，她那边的会话拿 `schedule_edit` 把另一位（廿八）的
      // 读书闹钟一起改指到自己窗口，到点宿主把写给廿八的指令投进了她的会话。
      // 宿主任务没有 owner 字段、改 target 也不校验归属；这里只守住她伸出去的手：
      //   - 改（edit）之前核一次：本子里记过、或当前 target 是她的会话，才放行；
      //   - 建（create）成功时把 id 记进本子，给「new_once 的保留会话还没进台账」留条路。
      // tools.guard 是同步的、不能 await 宿主服务，所以走 tools/pre-execute 瀑布。
      installScheduleHooks(agent, rt, liveReg)
      try {
        // 2026-11-11（用户拍板的 B 方案）：名字没齐时不再「整段不收窄」。
        // 0.9.8 真机：13 件变 101 件，compress 那一轮就是这么露出来的。
        // 现在分两步：
        //   ① 先把**宿主此刻真认得、而且确认是她自己的**名字下成窄刀；
        //   ② 每 200ms 再对一次名册，齐了就换成完整名单（先下新刀再收旧刀）。
        // 等满 retryMs×retryMax（默认 3 秒）还不齐，就把窄刀也撤掉、全开：
        // 这一局只靠 guard 拦调用，下次会话再试。
        // 为什么窄刀只许用「真认得的」：0.6.1 的事故就是拿一张缺名字的清单去收，
        // 她永久少一只手（restrict 只能减、收错没有回头路）。
        const absentGrace = 3
        let readyTick = -1
        let tries = 0
        let narrowKey = ''
        let narrowTold = false
        const myGen = rt.gen
        const applyNarrow = (again) => {
          // 只挑 restrict 此刻认得的名字；一个都没认得就不下空刀（那是 C 方案，
          // 用户明确不要——她连 read_image 都没有，比多看见几件更糟）。
          const known = again.effectiveAllow.filter((n) => again.restrictable.has(n))
          const key = known.join('\n')
          if (!known.length || key === narrowKey) return
          const r = restrictPruned(known)
          if (r.ok) {
            const real = [...r.names]
            narrowKey = real.join('\n')
            applied += 1
            // 窄刀也是真下过的一把刀：界面/自检读 effective 时不能还停在「没下过」。
            onResult?.({ ok: true, applied, why: 'narrowed', allow, effective: real, skipped: [...skippedNow], skippedSure, guard: guardOk })
            noteSkipped(skippedNow)
            if (r.dropped?.length) say(`[dsh-fish] 工具面收窄：剔掉宿主不认得的 ${r.dropped.join('、')} 后照样下成了窄刀`)
            if (!narrowTold) {
              narrowTold = true
              say(`[dsh-fish] 工具面收窄：先只给她已登记的那几件（${real.length} 个），剩下的还在等`)
            }
          } else {
            say(`[dsh-fish] 先收窄没成：${r.reason}`)
          }
        }
        const attempt = () => {
          // 白名单在这期间被换过（热更新已经按新名单重下过）：这次重试作废，
          // 否则会拿旧名单把新的那把刀再套一层（2026-11-11）。
          if (rt.gen !== myGen) return
          const again = bucket()
          rt.allowSet = new Set(again.guardAllow)
          allowForRestrict = again.forRestrict
          missingNow = again.missing
          skippedNow = again.skipped
          skippedSure = again.sure
          const ready = !missingNow.length
          if (ready && readyTick < 0) readyTick = tries
          // 自己的到了、外部名字还有没到的 → 从「到齐那一拍」起再宽限几拍。
          const waitingAbsent = ready && again.skipped.length > 0 && tries - readyTick < absentGrace
          if (ready && !waitingAbsent) {
            const r = restrictPruned(allowForRestrict)
            if (r.ok) {
              const real = [...r.names]
              noteSkipped(skippedNow)
              applied += 1
              // 2026-11-20（用户 m02056）：这一行降 debug——每次收窄都一模一样（真机 127 行），
              // 出事要看的是它上面的 noteSkipped（缺了哪几件）和它下面的失败分支。
              say(`[dsh-fish] 工具面收窄：她这条会话只留 ${real.length} 个工具${guardOk ? '，另有兜底守卫' : ''}`, 'debug')
              // 真剔过名字要留一行（不是 debug）：否则她手上少了一件，事后没人查得出为什么。
              if (r.dropped?.length) {
                say(`[dsh-fish] 工具面收窄：宿主不认得 ${r.dropped.join('、')}，剔掉后照常收窄（${real.length} 个）`)
              }
              // 真的挂上了才算数——"注册了"和"生效了"必须分开报，否则自检会说谎。
              // effective 记的是**这次真下给宿主的那份名单**，导出里要跟配置的 allow 分开写。
              // skipped 是这次没交给 restrict 的别人的名字（issue #61）：自检不能再拿「allow 里有」当宿主认过它。
              onResult?.({ ok: true, applied, failed, why: tries ? 'applied-late' : 'applied', allow, effective: real, skipped: [...skippedNow], skippedSure, guard: guardOk })
              return
            }
            // 剔名后仍不成：写清查不出的那部分，别把宿主内部形状当成结论。
            say(`[dsh-fish] 收窄重试没成：${r.reason}`)
          } else {
            // 名册还没齐：先把已经登记的那几件摆上，别让桌子一直全开。
            applyNarrow(again)
          }
          tries += 1
          // 宽限从「自家名字到齐」那一拍起算（不是从这次会话开头算），而且只在
          // 「确实有外部名字没到」时才给；一直不齐就还按 retryMax 收尾。
          // 多留一拍是给「宽限用满的那一拍」真正落地收窄。
          const limit = readyTick >= 0 && again.skipped.length ? readyTick + absentGrace + 1 : retryMax
          if (tries < limit) {
            const t = setTimeout(attempt, retryMs)
            try { agent?.ctx?.effect?.(() => clearTimeout(t)) } catch { /* ignore */ }
          } else {
            // 等不齐（2026-11-11 用户拍板「先 B 后全收窄」）：窄刀**留着**，不再追。
            // 头 3 秒没登记上的名字，这一局就先缺席；下次开房 / 叫醒前 / 存白名单
            // 都会再对一次名册，晚到的还能补进来（recheckToolRestrict）。
            // 不撤刀的理由：撤掉等于把宿主全量工具表（含 compress 那 100 件）摆给她看，
            // 守卫虽然拦得住调用，拦不住列举——她照着说明就会一遍遍伸手。
            const settled = again.effectiveAllow.filter((n) => again.restrictable.has(n))
            // 下成的到底是哪一份：剔名重试会改这份名单，报出去的必须是真的那份。
            let settledReal = settled
            if (settled.length && settled.join('\n') !== narrowKey) {
              const r = restrictPruned(settled)
              if (r.ok) {
                settledReal = [...r.names]
                narrowKey = settledReal.join('\n')
                applied += 1
              }
            }
            // 只有真有一把刀在岗才算「收窄了」；restrict 一直抛错时不能假装成功。
            if (settledReal.length && rt.disposeRestrict) {
              noteSkipped(skippedNow)
              say(`[dsh-fish] 工具面收窄：等不齐了，先按已认得的 ${settledReal.length} 个收着；下次开房/叫醒/存白名单再对名册`)
              onResult?.({ ok: true, applied, failed, why: 'narrowed-late', allow, effective: [...settledReal], guard: guardOk })
            } else {
              // 一个名字都认不得：空刀是用户明确否掉的形态（她连 read_image 都没有），
              // 只能先全开；等下一次对名册能认得名字了再收。
              say('[dsh-fish] 工具面收窄：一个工具名都还没登记，先全开着（只有兜底守卫在拦），下次开房/叫醒/存白名单再对名册')
              onResult?.({ ok: true, applied: 0, failed, why: 'deferred', allow, effective: [], guard: guardOk })
            }
          }
        }
        attempt()
        return
      } catch (err) {
        // 第一拍就抛了（连 view 都不给）：按失败报，守卫已经挂上。
        failed = describeRestrictError(String(err?.message ?? err))
        say(`[dsh-fish] 工具面收窄失败：${failed}`)
        onResult?.({ ok: false, applied, failed, why: 'failed', allow })
      }
    } catch (err) {
      failed = describeRestrictError(String(err?.message ?? err))
      // 宿主的报错里带着「known global tools: a, b, c」全量名单（0.2.1-rc.3 实测）。
      // 白名单输入框正缺这份名单，顺手捡回来——下次校验就不用再猜名字了。
      if (adoptKnownFromError(failed)) say('[dsh-fish] 从报错里捡回了工具名单，白名单校验以后能查真名了')
      say(`[dsh-fish] 工具面收窄失败：${failed}`)
      onResult?.({ ok: false, applied, failed, why: 'failed', allow })
    }
  }

  const off = ctx.on?.('agent/created', onCreated)

  // 冷恢复的会话可能早于监听注册就建好了，agent/created 不会补发。
  // 补扫现有 agent：她的会话直接补挂；桥候选只登记等待，不提前收窄。
  for (const agent of liveAgents(ctx)) {
    try { onCreated({ agent }, { startup: true }) } catch { /* 单条坏了不拖累其他 */ }
  }

  // 立刻把结论报一次（给自检和设置页读）。
  // 注意：onCreated 是之后才跑的，所以这里报的是"已注册"，不是"已生效"。
  onResult?.({ ok: true, applied: 0, why: 'registered', allow })

  // 每次重启也再对一次名册（2026-11-11 用户要求）。
  // 插件状态全在内存里，进程重启本身就等于清空重算；这一拍补的是「启动那一刻
  // 宿主还没登记完、但她已经活着」的名字。没有 agent 就什么都不做。
  let startupRecheck = null
  try {
    startupRecheck = setTimeout(() => { try { recheckToolRestrict() } catch { /* ignore */ } }, 4000)
    startupRecheck.unref?.()
  } catch { /* ignore */ }

  return () => {
    try { if (startupRecheck) clearTimeout(startupRecheck) } catch { /* ignore */ }
    try { off?.() } catch { /* ignore */ }
    // 插件卸载/重挂后，旧现场不能再被 `/config` 保存摸到。
    if (liveReg && liveReg.say === say) liveReg = null
  }
}

/**
 * 白名单存盘后**当场**换刀，不用重启 DSH（2026-11-11，外部用户反馈）。
 *
 * 以前 `allow` 是注册时的 const，改了设置只有重启才读得到；她那边看到的工具表、
 * 守卫放行的名字、被挡时念的清单，全是旧的那份。宿主的 `restrict()` 返回的正是
 * 「解开这一刀」的 disposer，所以做法是：先按新名单下一刀（**先下新的**），
 * 成功了再收旧刀（**再收旧的**）——中间没有一刻是全开，也没有一刻是空刀。
 *
 * 守卫读的是 `rt.allowSet`，这一步不依赖宿主登记，换完从下一条工具调用起就放行；
 * 看不见的那一半靠新下的 restrict。我们自己的工具还没登记齐时不换刀（跟建会话时
 * 同一条规矩），等它到齐或下一条会话再收。
 *
 * @param {{ extra?: string[], config?: object|null }} [opts] 配置里的 tools.allow 与整份配置
 * @returns {{ ok: boolean, why?: string, allow: string[], applied?: object[], deferred?: string[] }}
 */
export function refreshToolRestrict({ extra = [], config = null } = {}) {
  const reg = liveReg
  if (!reg) return { ok: false, why: 'disabled', allow: [] }
  // 梦跟着启动那一刻的取舍走（issue #64）：这里用注册时记下的 dream，不因为存了一次设置就变。
  const dreamOn = reg.dream
  const cfg = config ?? reg.config ?? null
  // 上网开关也在这一拍换刀（2026-12-06，用户 m01224）：他刚关掉「允许上网」，
  // 那四件就该从她眼前消失，而不是等重启。
  const herNow = toolsByConfig(herToolsNow().filter((n) => n !== 'her_dream' || dreamOn), cfg)
  const extraNames = [...new Set(extra.map((s) => String(s).trim()).filter(Boolean))]
  const allow = [...new Set([...herNow, ...extraNames, ...integrationTools(cfg)])]
  reg.allow = allow
  reg.config = cfg
  surfaceNow = toolSurfaceText(allow)
  inHandAllow = allow.slice()
  allowExtra = extraNames.slice()

  const r = reconcileAgents(reg, allow)
  reg.onResult?.({
    ok: true,
    applied: r.applied.length,
    failed: '',
    why: 'refreshed',
    allow,
    effective: r.effective,
    skipped: r.skipped,
    skippedSure: r.skippedSure,
  })
  return { ok: true, allow, applied: r.applied, deferred: r.deferred, skipped: r.skipped, skippedSure: r.skippedSure }
}

/**
 * 再对一次名册（2026-11-11，用户拍板「每次开房/叫醒前再对一次」）。
 *
 * 和热更新的区别：**不读配置、不改 allow**，只拿 `liveReg.allow` 当前这份名单，
 * 按宿主此刻真登记了哪些名字重下一次刀。晚到的名字到这一步就能补进来；
 * 还没到的那几个这一局缺席，等下一次。
 *
 * 为什么叫醒前要叫一次：她 home 会话 `chat.rotateAfter: 0` 时永不换会话，
 * 开房那一刻没登记上的名字，只有重启才会再碰运气；叫醒是最自然的「再对一次」时机。
 *
 * @param {string} [sessionId] 只核对即将开口的这一条，避免动到别的进行中会话。
 * @returns {{ ok: boolean, why?: string, allow: string[], applied?: object[], deferred?: string[] }}
 */
export function recheckToolRestrict(sessionId = '') {
  const reg = liveReg
  if (!reg) return { ok: false, why: 'disabled', allow: [] }
  const allow = reg.allow.slice()
  const r = reconcileAgents(reg, allow, sidKey(sessionId))
  if (r.applied.length) {
    reg.onResult?.({
      ok: true,
      applied: r.applied.length,
      failed: '',
      why: 'rechecked',
      allow,
      effective: r.effective,
      skipped: r.skipped,
      skippedSure: r.skippedSure,
    })
  }
  return { ok: true, allow, applied: r.applied, deferred: r.deferred, effective: r.effective, skipped: r.skipped, skippedSure: r.skippedSure }
}

/**
 * 把「这一局该下哪把刀」落到每个还活着的 agent 上。
 *
 * 规则（与 onCreated 同一套四桶）：
 * - 名字齐了 → 完整刀 `forRestrict`；
 * - 还缺自家名字、但已经认得出几件 → **窄刀**，不空等、也不全开；
 * - 一件都认不得 → 动不了（空刀用户明确否掉），记一笔 deferred。
 *
 * 每次都先下新刀、再收旧刀；名单没变就跳过，避免每叫醒一次叠一层。
 *
 * @returns {{ applied: {sid:string,count:number}[], deferred: string[], effective: string[], skipped: string[], skippedSure: boolean }}
 */
function reconcileAgents(reg, allow, onlySid = '') {
  const ours = new Set(liveFishTools(FISH_TOOLS))
  const applied = []
  const deferred = []
  const effective = []
  const skipped = new Set()
  let sureKnown = true
  let sureCounted = false
  for (const [sid, ref] of [...herAgents]) {
    if (onlySid && sid !== onlySid) continue
    const agent = ref?.deref()
    if (!agent) {
      herAgents.delete(sid)
      continue
    }
    const rt = agentRuntime.get(agent)
    if (!rt) continue
    // 守卫先换：不依赖宿主登记，绝不会失败；换完她再伸手，放行名单与拒绝时念的清单都对。
    rt.allowSet = new Set(allow)
    // 热放行 schedule_*：创建时还没放行的，现在补挂归属校验与建任务台账（G02-03）。
    installScheduleHooks(agent, rt, reg)
    // 这一局还没跑完的「延后重试」用的是旧名单，从这一刻起作废（不能拿旧刀再套一层）。
    rt.gen += 1
    if (typeof agent?.ctx?.tools?.restrict !== 'function') {
      deferred.push(sid)
      continue
    }
    // 按与 onCreated 同一套四桶规则，挑出这一台宿主这一条会话真能下给 restrict 的名字。
    let restrictable = new Set()
    let visible = new Set()
    let named = false
    let split = false
    try {
      const v = toolsViewOf(agent)
      const rn = namesOf(v?.restrictableNames)
      const vn = namesOf(v?.visible)
      if (rn.length) {
        restrictable = new Set(rn)
        named = true
      }
      if (vn.length) visible = new Set(vn)
      split = visible.size > 0 && restrictable.size > 0
    } catch { /* 拿不到视图：当成分不清，按全量试 */ }
    const seen = (n) => restrictable.has(n) || visible.has(n)
    sureCounted = true
    if (!split) sureKnown = false
    if (named) {
      for (const n of allow) {
        if (!ours.has(n) && !seen(n)) skipped.add(n)
      }
    }
    const optionalOnHost = named || visible.size > 0 ? OPTIONAL_LEDGER_TOOLS.filter((n) => seen(n)) : []
    const effectiveAllow = named || visible.size > 0 ? [...new Set([...allow, ...autoAllowed(agent, seen)])] : allow
    rt.allowSet = new Set([...allow, ...optionalOnHost])
    // 老宿主（view 不给 visible）这一支与 onCreated 同一条规矩（2026-12-12，用户 m01235 第 2 层）：
    // 只上「进程内真注册过的」+ read_image + 用户手填的 extra + 宿主上次认得的，不整份上白名单。
    const hostSeen = hostKnownSet()
    const extraSet = new Set(currentAllowExtra() ?? [])
    const oldHostPicked = named
      ? []
      : effectiveAllow.filter((n) => ours.has(n) || n === 'read_image' || extraSet.has(n) || (hostSeen ? hostSeen.has(n) : false))
    // 一路兜不住时才整份上（同 bucket()：「分不清」不等于「全都可以」）——真不认得的名字
    // 交给下面的 restrictWithPrune 剥掉，不会让整条刀失效。
    const forRestrict = split
      ? effectiveAllow.filter((n) => restrictable.has(n))
      : named
        ? effectiveAllow.filter((n) => ours.has(n) || restrictable.has(n))
        : (oldHostPicked.length ? oldHostPicked : effectiveAllow.slice())
    const known = named ? effectiveAllow.filter((n) => restrictable.has(n)) : effectiveAllow.slice()
    const missing = named ? allow.filter((n) => ours.has(n) && !seen(n)) : []
    // 缺名字时也不整段放弃：能收几件收几件。晚到的名字下次再对时补进来。
    const target = missing.length ? known : forRestrict
    if (!target.length) {
      deferred.push(sid)
      continue
    }
    const askKey = target.join('\n')
    if (askKey === rt.knifeKey) {
      effective.push(...target)
      continue
    }
    const r = restrictWithPrune(agent.ctx.tools, target)
    if (!r.ok) {
      // 与 onCreated 那条主刀同一条兜底（2026-12-12，用户 m01235 第 3 层）：
      // 宿主不认得的名字先剔掉再试一次；剔光或别的原因才放弃，话术也用同一句人话。
      reg.say?.(`[dsh-fish] 再对名册：新刀没下成——${r.reason}；守卫已按当前名单放行`)
      deferred.push(sid)
      continue
    }
    const disposeNew = r.dispose
    const realTarget = r.names
    if (r.dropped.length) {
      reg.say?.(`[dsh-fish] 再对名册：剔掉宿主不认得的 ${r.dropped.join('、')} 后改下 ${realTarget.length} 个`)
    }
    const key = realTarget.join('\n')
    const old = rt.disposeRestrict
    rt.disposeRestrict = disposeNew
    rt.knifeKey = key
    try { old?.() } catch { /* 旧刀已经收过也不碍事 */ }
    applied.push({ sid, count: realTarget.length })
    effective.push(...realTarget)
  }
  return {
    applied,
    deferred,
    effective,
    skipped: [...skipped],
    skippedSure: sureCounted ? sureKnown : false,
  }
}

/** 给自检/观测台用的一句话结论。 */
export function describeRestrict({ applied = 0, failed = '', allow, why = '' } = {}) {
  if (failed) return `没挂上：${failed}`
  if (why === 'deferred') return '暂未收窄（宿主还没登记完工具，兜底守卫在拦）'
  if (applied > 0) return `已收窄（${allow?.length ?? HER_TOOLS.length} 个工具）`
  return '已注册，等她的会话下一次启动'
}

/**
 * 全局可见的工具名（不含定义），给白名单校验用。
 *
 * 为什么用 `ctx.tools.view()` 不带参数：宿主注释原文「the viewing scope (the agent),
 * or undefined for the global view」——不带 = 全局视角，`restrictableNames` 就是
 * `restrict()` 认的那批名字（inherited 层）。
 *
 * 拿不到就返回 null（调用方只做形状校验，不许把「不知道」当成「不存在」）。
 * 已知边界：preset/own 层的工具可能不在这里，别人机器上会存在「真工具被判未知」，
 * 所以界面不提供强制保存出口，文档写清「名字必须与宿主工具名完全一致」。
 */
export function knownToolNames(_ctx) {
  // 先现取一次：别的插件可能在 agent 建好之后才注册工具（dsh-ops 就是 attach 时才 publish），
  // 只用创建那一刻的快照会把这些名字一直判成「不存在」，用户永远存不进白名单。
  // 只看最近建的那个不够：那可能是别人的会话，它的工具表里没有插件只挂在她那条会话上的
  // 工具（im_send、live_say 这类），于是她手上明明有的名字被说成不存在。她活着的每条都看一眼。
  if (knownFromHers) for (const ref of herAgents.values()) refreshFrom(ref.deref())
  if (lastAgent) refreshFrom(lastAgent)
  // 有快照就用快照；没有就返回 null —— 让调用方只查拼写，别把「还没见过」说成「不存在」。
  if (lastKnownTools && lastKnownTools.length) return lastKnownTools.slice()
  return null
}

/**
 * 她这条会话看得见、但 `restrict()` 点不了名的那些（own 层）。
 *
 * 2026-10-29 真机：dsh-ops 的 `ops_bash` / `ops_discover_tools` 就长在这里。
 * 它们跟「白名单里拼错的字母」是两码事——名字真的存在，只是收窄这把刀够不着。
 */
export function ownLayerNames() {
  return [...seenOwn].sort()
}

/** 测试用：直接塞一份名字快照（真机上由 agent/created 时取到）。 */
export function rememberKnownTools(names) {
  const list = Array.isArray(names) ? names.map((x) => String(x)).sort() : []
  lastKnownTools = list.length ? list : null
  // 单塞一份不许留着上一次的 own 层结论，否则测试之间会串味。
  ownLayerNow = []
  seenTools.clear()
  seenOwn.clear()
  // 复位快照时也忘了那个 agent：否则下次 knownToolNames() 会立刻从旧 agent 现取一份，
  // 把刚清掉的名单又灌回来（测试之间会串味）。
  lastAgent = null
  knownFromHers = false
  for (const n of list) seenTools.add(n)
}

function namesOf(v) {
  if (v instanceof Set || v instanceof Map) return [...v.keys()].map((x) => String(x))
  if (Array.isArray(v)) return v.map((x) => String(x))
  return []
}

/**
 * 从一次 `tools.view(agent)` 里记下两件事（2026-10-29）：
 *   - 白名单校验要认的名字 = `restrictableNames ∪ visible`；
 *   - `visible − restrictable` 就是 own 层：看得见、`restrict()` 点不了名。
 *
 * 以前只记 `restrictableNames`，于是 ops_bash 这种真名字被判「不存在」，
 * 用户永远存不进白名单，也放行不了。
 */
export function rememberFromView(view) {
  try {
    const restrictable = namesOf(view?.restrictableNames)
    const visible = namesOf(view?.visible)
    const union = [...new Set([...restrictable, ...visible])].sort()
    // 只能变多不能变少：0.6.0 真机上宿主还没登记完时只有 1 个名字，
    // 用它覆盖会把白名单校验搞成「大部分真工具都被判未知」。
    // 0.6.21 起改成跨 agent 累积——同一个进程里她家、别的工作区、子 agent 的工具表不同，
    // 只留最后一份会让先注册的工具从名单里掉出去，白名单又报「名字不存在」。
    for (const n of union) seenTools.add(n)
    if (seenTools.size) lastKnownTools = [...seenTools].sort()
    if (visible.length) {
      const rset = new Set(restrictable)
      ownLayerNow = visible.filter((n) => !rset.has(n)).sort()
      for (const n of ownLayerNow) seenOwn.add(n)
    } else {
      // 这次 view 没给 visible：不知道就别说上一局的话，免得设置页提示串味。
      ownLayerNow = []
    }
    return { restrictable, visible, ownLayerNow: ownLayerNow.slice() }
  } catch {
    return { restrictable: [], visible: [], ownLayerNow: [] }
  }
}

/**
 * 从宿主 `restrict()` 的报错文本里捡回全量工具名（0.2.1-rc.3 实测可用）。
 *
 * 报错长这样：
 *   tools.restrict() names unknown global tool "web_serch"; known global tools: a, b, c
 * 白名单输入框正缺这份名单——捡回来之后，同一个进程里再校验就不用猜了。
 * 拿不到就什么都不做（永不抛）。
 */
export function adoptKnownFromError(message) {
  try {
    const text = String(message ?? '')
    const i = text.search(/known\s+(?:global|inherited)?\s*tools:/i)
    if (i < 0) return false
    const tail = text.slice(i).replace(/^known\s+(?:global|inherited)?\s*tools:/i, '').trim()
    if (!tail || tail === '(none)') return false
    const names = tail.split(',').map((s) => s.trim()).filter((s) => /^[a-z][a-z0-9_-]*$/.test(s))
    if (!names.length) return false
    lastKnownTools = [...new Set(names)].sort()
    return true
  } catch {
    return false
  }
}

/**
 * 从宿主 `restrict()` 的报错里捡回**它不认得的**那几个名字（2026-12-12，用户 m01235）。
 *
 * 宿主的两种报错形状（都来自 `@deepseek-ai/dsh-agent` 的 restrict 参数校验）：
 *   tools.restrict() names unknown global tool "web_serch"; known global tools: …
 *   tools.restrict() names unknown inherited tools "her_soul", "her_archive"; known inherited tools: …
 * 两种的共同点：分号之前列出被拒的名字，分号之后是它认得的全量。这里只取前半段的引号内容，
 * 怎么解释交给调用方——调用方要拿它**做减法**：剔掉、用剩下的重试一次。
 *
 * 为什么必须做减法而不整批放弃（同一次真机）：一个名字不认识，宿主就抛错，整条收窄不生效，
 * 她那一局退回 21 个兜底工具。少一件和少二十件，后者才是用户真会撞上的事。
 *
 * @param {unknown} message 报错文本（`err?.message` 或 err 本身）
 * @returns {string[]} 被拒的名字；不是这一类报错时返回空数组（永不抛）
 */
export function unknownNamesFromError(message) {
  try {
    const text = String(message ?? '')
    const at = text.search(/names\s+unknown/i)
    if (at < 0) return []
    const rest = text.slice(at)
    const semi = rest.indexOf(';')
    const head = semi >= 0 ? rest.slice(0, semi) : rest
    const names = []
    const re = /"([^"]+)"/g
    let m
    while ((m = re.exec(head)) !== null) {
      const n = String(m[1]).trim()
      if (n && !names.includes(n)) names.push(n)
    }
    return names
  } catch {
    return []
  }
}

/** 宿主上一次视图里真认得的那批名字（`view()` 与 {@link adoptKnownFromError} 记下的）；没记录时为 null。 */
function hostKnownSet() {
  return lastKnownTools && lastKnownTools.length ? new Set(lastKnownTools) : null
}

/**
 * 下刀的统一入口：先按原名单下，宿主点名不认得的名字就剔掉**重试一次**（2026-12-12，用户 m01235 第 3 层）。
 *
 * 为什么值得多写这一层（真机事故）：一个名字不认识（可选功能关着时没注册的、桥工具、
 * 手抄进白名单时拼错的字母），宿主就整批拒绝，一条刀都下不成，她那一局退回全量工具表；
 * 而用户看到的只有「工具变少了」。治本是「别把未注册的名字交下去」（见 `toolsByConfig`
 * 与 `forRestrict`），这一层是兜底：宿主这一版真认得哪些名字，永远比我们这份清单准。
 *
 * 只剔、只重试一次：剔完还不成就是别的原因（锁冲突、宿主内部错误），再剔也猜不出来。
 * 顺手把「宿主认得的全量」捡回来（`adoptKnownFromError`），白名单校验与下一拍都受益。
 *
 * @param {{restrict?: Function}} scoped 宿主那条会话的 `ctx.tools`
 * @param {string[]} names 想下给它的名单
 * @returns {{ok: boolean, dispose?: Function, names: string[], dropped: string[], reason?: string}}
 */
function restrictWithPrune(scoped, names) {
  const dropAndRetry = (err) => {
    const text = String(err?.message ?? err)
    const dead = unknownNamesFromError(text)
    if (!dead.length) return { ok: false, names, dropped: [], reason: describeRestrictError(text) }
    adoptKnownFromError(text)
    const rest = names.filter((n) => !dead.includes(n))
    // 全被剔光：空刀是用户明确否掉的形态（她连 read_image 都没有），不许下。
    if (!rest.length) return { ok: false, names: rest, dropped: dead, reason: describeRestrictError(text) }
    try {
      const dispose = scoped.restrict({ allow: rest })
      return { ok: true, dispose, names: rest, dropped: dead }
    } catch (err2) {
      return { ok: false, names: rest, dropped: dead, reason: describeRestrictError(String(err2?.message ?? err2)) }
    }
  }
  try {
    const dispose = scoped.restrict({ allow: names })
    return { ok: true, dispose, names, dropped: [] }
  } catch (err) {
    return dropAndRetry(err)
  }
}

/**
 * 把 `restrict()` 的报错翻成一句她能读懂、用户也能照做的话（2026-12-12，用户 m01235 第 3 层）。
 *
 * 以前失败原因原样截 160 字写进日志：「收窄重试没成：tools.restrict() names unknown
 * inherited tools \"her_soul\", \"her_archive\"; known inherited tools: acp_cache, …」
 * ——报告人要拿这句去判断「她到底少了什么」时，读到的是宿主的内部形状，不是自己的处境。
 * 现在按三类分：名字不认得（剔名重试已经做过，这句是万不得已）、版本没有 restrict、别的。
 *
 * @param {string} text 原始报错
 * @returns {string}
 */
function describeRestrictError(text) {
  const raw = String(text ?? '')
  const dead = unknownNamesFromError(raw)
  if (dead.length) {
    return `宿主不认得这几个工具名（${dead.join('、')}）——多半是它们这次没注册（可选功能关着）`
      + '或名字拼错；已剔掉重试过一次，仍没成的是别的原因，看日志上一行'
  }
  if (/restrict/i.test(raw) && /not a function|undefined/i.test(raw)) return '这个宿主版本没有 tools.restrict，只能靠兜底守卫拦调用'
  return raw.slice(0, 160) || '未知原因'
}

// ---------------------------------------------------------------------------
// 进程内共享的「最近一次结论」。
//
// 为什么要模块级变量：`/selfcheck` 是另一条调用链（observe.js），拿不到 index.js
// 里的闭包。硬把状态塞进 ctx 当服务用属于滥用（ctx.get 是给真服务的），
// 而这里要的只是"本进程里那把刀到底挂上没有"——一个模块级单例正好。
// ---------------------------------------------------------------------------
// `allow` 是**配置**里那份清单（HER_TOOLS + 用户额外放行），`effective` 是**真的交给
// 宿主 restrict 的那一份**。两者必须分开（2026-10-28 用户点出来的坑）：
// 0.6.0 那台机器的日志里「允许 7 个」是配置值，实际生效的只有 1 个，
// 导出里两个数字一样，看日志的人没法判断她到底能看见几个工具。
let lastState = { ok: false, applied: 0, why: 'not attempted', allow: HER_TOOLS.slice(), effective: [] }

// 「宿主全局认得哪些工具名」的最近一份快照（进程内）。
// 只有拿到过某个 agent 的全局视角才有值；plugin 自己的 view() 只看得到本插件注册的那几个，
// 拿它校验会把 `skill` 这类宿主工具判成不存在，所以**不用它兜底**。
let lastKnownTools = null
// visible − restrictable：看得见、`restrict()` 点不了名（own 层，比如 dsh-ops 的 ops_*）。
let ownLayerNow = []
// 累积式记录：同一个进程里会有好几个 agent（她的家、别的工作区、子 agent），
// 每个 agent 的 own 层工具不一样；只留最后一份会让先注册的那些从名单里消失。
// 这份名单只用来挡「拼错的名字」，宁可多认，也不能把真名字判成不存在。
const seenTools = new Set()
const seenOwn = new Set()
// 最近一个被登记的 agent：白名单校验时用它现取一次 view，拿到「此刻」的工具表。
// 只靠 agent/created 那一刻的快照不够——别的插件常常在 agent 建好之后才注册工具
// （dsh-ops 就是 attach 时才 publish），那一刻的快照里没有它们。
let lastAgent = null
// 核对名字时要不要连她活着的会话一起看。只有测试复位快照时关，下一条她的会话建好又打开。
let knownFromHers = true

// 被兜底守卫挡下来的工具名（2026-11-04，issue #20）。
//
// 以前这些只写进日志：用户看不到，自检也不提，于是「她明明可以看视频，怎么答
// 我做不了」只能靠人翻 dsh-fish.log 才查得出来。issue 里那位翻了四小时。
//
// 记的是「这台机器上、这个进程里，她想调但没被放行的工具」——它同时是
// 「白名单还差哪个名字」的唯一答案。只增不减、按名字归并，进程重启就清空
// （重启之后有没有被挡，是新的问题，不该带着上一局的账）。
// 上限 50 个名字：真出现几十个被挡的，说明白名单压根没配，多记无益。
const blockedNow = new Map() // name -> { count, first, last, seq }
let blockedSeq = 0 // 同一毫秒里连着撞两次时，靠它定先后（时间戳分不出来）

function noteBlocked(name) {
  try {
    const key = String(name ?? '').trim()
    if (!key) return
    const at = new Date().toISOString()
    blockedSeq += 1
    const prev = blockedNow.get(key)
    if (prev) {
      prev.count += 1
      prev.last = at
      prev.seq = blockedSeq
      return
    }
    if (blockedNow.size >= 50) return
    blockedNow.set(key, { count: 1, first: at, last: at, seq: blockedSeq })
  } catch { /* 记账失败不能影响拦截本身 */ }
}

/**
 * 读「被兜底守卫挡下来的工具」——设置页与自检共用。
 *
 * 按最近一次被挡倒序。`count` 是次数：一次是手滑，十次是白名单真缺东西。
 *
 * @returns {Array<{name: string, count: number, first: string, last: string}>}
 */
export function blockedTools() {
  return [...blockedNow.entries()]
    .map(([name, v]) => ({ name, count: v.count, first: v.first, last: v.last, seq: v.seq }))
    .sort((a, b) => b.seq - a.seq || b.count - a.count)
    .map(({ name, count, first, last }) => ({ name, count, first, last }))
}

/**
 * 插件给她报了哪些工具、此刻放行了没有——设置页与自检共用。现问现答，不存。
 *
 * 每个名字一个 state：
 *   on       放行了；listed  白名单里（或她自己的）本来就有，不靠报名；
 *   off      报了，但「插件报上来的工具自动放行」关着；
 *   absent   报了，可这条会话上没有这件工具（多半是插件那边还没挂上）；
 *   never    谁报都不自动放行的名字；reserved  另有规矩管着的名字。
 *
 * compressGap：她那条会话上有 `compress`（trillion-context 的压缩工具）却没放给她时，
 * 说清是开关关着（off）还是那边没报（old）。
 *
 * @returns {{ running: boolean, on: boolean|null, asked: number,
 *   groups: { from: string, tools: { name: string, state: string }[] }[], compressGap: ''|'off'|'old' }}
 */
export function pluginToolsReport() {
  const reg = liveReg
  // 收窄这一局没在管：她本来就全看得见，没有「放行」这回事。
  if (!reg) return { running: false, on: null, asked: 0, groups: [], compressGap: '' }
  const on = fromPluginsOn(reg.config)
  const listed = new Set(reg.allow)
  let asked = 0
  let compressGap = /** @type {''|'off'|'old'} */ ('')
  /** @type {Map<string, Map<string, string>>} */
  const groups = new Map()
  for (const ref of herAgents.values()) {
    const agent = ref.deref()
    if (!agent) continue
    asked += 1
    const view = toolsViewOf(agent)
    const known = new Set([...namesOf(view?.restrictableNames), ...namesOf(view?.visible)])
    const { reports } = askFor(agent)
    for (const { from, name, why } of reports) {
      const state = listed.has(name) ? 'listed' : why || (!on ? 'off' : known.size && !known.has(name) ? 'absent' : 'on')
      const tools = groups.get(from) ?? new Map()
      // 好几条会话都报了：有一条真放行了就算放行。
      if (!tools.has(name) || tools.get(name) === 'absent') tools.set(name, state)
      groups.set(from, tools)
    }
    if (!compressGap && known.has('compress') && !listed.has('compress')) {
      const reported = reports.some((r) => r.name === 'compress')
      compressGap = !reported ? 'old' : on ? '' : 'off'
    }
  }
  return {
    running: true,
    on,
    asked,
    groups: [...groups.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([from, tools]) => ({ from, tools: [...tools.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, state]) => ({ name, state })) })),
    compressGap,
  }
}

/** 测试用：清空被挡记录（进程内状态，测试之间会串味）。 */
export function forgetBlockedTools() {
  blockedNow.clear()
}

/** 内部：拿某个 agent 此刻的视角并记下来。拿不到就什么都不做。 */
function refreshFrom(agent) {
  if (!agent) return
  try {
    const view = toolsViewOf(agent)
    if (view) rememberFromView(view)
  } catch { /* 拿不到就算了，界面会退回只查拼写 */ }
}

/** 读最近一次收窄结论（自检用）。 */
export function readRestrictState() {
  return { ...lastState }
}

/** 内部：登记一次结论。 */
function report(r) {
  const eff = Array.isArray(r?.effective) ? r.effective.map((x) => String(x)) : []
  lastState = {
    ok: Boolean(r?.ok),
    applied: Number(r?.applied ?? 0),
    why: String(r?.why ?? ''),
    allow: r?.allow ?? HER_TOOLS.slice(),
    // 只有真的下过 restrict 才有值。空数组 = 这一局她看见的是**全部**工具，
    // 而不是「允许 0 个」——读导出的人必须能一眼分清这两种情况。
    effective: eff,
    // 这次没交给 restrict 的别人的名字（issue #61）。skippedSure 为 false 时（view 没给 visible）
    // 说不准是这次没注册还是在她自己那一层，自检不能说成「这台机器上没有」。
    skipped: Array.isArray(r?.skipped) ? r.skipped.map((x) => String(x)) : [],
    skippedSure: r?.skippedSure !== false,
    failed: r?.failed ? String(r.failed) : '',
    guard: Boolean(r?.guard),
  }
}
