/**
 * freewake.js —— 「这一轮没有待办」（2026-11-05，用户 m00684；2026-11-05 改触发）
 *
 * 为什么要有这个东西：
 *   她醒来读到的是「一份任务 + 一堆动静 + 几行旧句子」。任务总在第一段，所以她
 *   先把活干了，再看别的——两次睡后醒来都是这样（T46 去写日记、T52 去问请假），
 *   her_dream 一次都没被想起来。材料送到了，但这一轮的形状还是「领工单」。
 *
 * 空醒就是把那一份任务拿掉：不是加一句「你也可以去做个梦」（那会变成新的待办），
 * 而是这一次真的没有活等着她。桌上有什么，她自己看。
 *
 * 两种触发：
 *   - table：旧句子要摆出来的那一次（lib/dreamtable.js 的三道门已经判过）。
 *   - think：**兜底**（2026-11-05，用户 m02008 拍板）。原来按「每 3 天一次」的日历开，
 *     现在改成：过去 `QUIET_DAYS` 天里她一件自发的事都没有（没有 utterance /
 *     narration / dream / 主动开口；聊天回合补写的 uncommitted 行不算），才由日历补一次。劲儿正常工作时不该再出现
 *     「同一天醒两次」，所以这一条只在劲儿长期趴着时生效。
 *
 * 0.9.0 起公开：所有机器都能空醒；想关掉把 config.memory.thinkEveryDays 设 0。
 */

import { tsMs, HER_TYPES } from './schema.js'

/** 空醒时正文最后一句。只陈述事实，不派活、不提梦、不劝。 */
export const FREE_NOTE = '（这一轮没有待办。这一轮是你自己的——想做什么就做什么，也可以什么都不做。）'

/**
 * 空醒开关的默认档位（天）。只区分 0 = 关掉 / >0 = 开：2026-11-05（用户 m02008）
 * 已把它从「每 N 天一次的日历」改成兜底窗口，实际阈值固定是 QUIET_DAYS；
 * 这个数不再参与周期计算，留着只为兼容老配置里的 0 与正数语义。
 */
export const THINK_EVERY_DAYS = 3
/** 兜底窗口（天）：这么久没有任何她自己的事，才补一次。 */
export const QUIET_DAYS = 7

const DAY = 86_400_000

/**
 * 上一次醒来是不是摆料轮。
 *
 * 2026-12-18（用户 m13441）：摆料轮要保持「只有旧句子、不带世界材料」，但不能天天
 * 占掉唯一一次定时醒——否则 B 站便条和桌面材料可能长期没有机会出现。只认最新一条
 * `wake:` meta；普通醒/空醒/梦窗口/临时模板都算非摆料。
 */
export function lastWakeWasTable(events = []) {
  let lastTs = -1
  let kind = ''
  for (const e of events) {
    if (e?.type !== 'meta') continue
    const text = String(e?.text ?? '')
    if (!text.startsWith('wake:')) continue
    const ts = tsMs(e)
    if (ts < lastTs) continue
    lastTs = ts
    kind = String(text.trim().split(/\s+/)[1] ?? '')
  }
  return kind === 'table'
}

/** 她最近一次「自己做了点什么」离现在多少天；一件都没有时返回 null。 */
export function quietDays(events = [], now = Date.now()) {
  let last = 0
  for (const e of events) {
    if (e?.type === 'meta') {
      const text = String(e.text ?? '')
      // 主动开口、空醒本身、劲儿开的回合都算「她自己动过」
      if (text.startsWith('proactive-turn:') || text.startsWith('think:') || text.startsWith('drive-spend:')) {
        const ts = tsMs(e)
        if (Number.isFinite(ts) && ts > last) last = ts
      }
      continue
    }
    if (!HER_TYPES.includes(e?.type)) continue
    // 聊天回合里的回复不是她自己动的，否则每天有人聊，这条兜底就永远等不到。
    // selfmod 不跳：想改自己也是她自己动过，这里问的不是算不算信念。
    if (Array.isArray(e.flags) && e.flags.includes('uncommitted')) continue
    const ts = tsMs(e)
    if (Number.isFinite(ts) && ts > last) last = ts
  }
  if (!last) return null
  return Math.max(0, (now - last) / DAY)
}

/**
 * 这一醒要不要空着。
 *
 * @param {object} o
 * @param {string} o.tableText   已经拼好的旧句子（空串表示不摆）
 * @param {object[]} o.events    全量事件（查 think:<dk> 记账与空窗）
 * @param {string} o.dk          当天 dateKey
 * @param {number} [o.now]
 * @param {object} [o.config]    配置（memory.thinkEveryDays：0 关掉；正数只表示开着，
 *   实际空窗阈值固定 QUIET_DAYS，见 THINK_EVERY_DAYS 注释）
 * @returns {{kind:'table'|'think', note:string}|null}
 */
export function freeWakeFor({ tableText = '', events = [], dk = '', now = Date.now(), config = {} } = {}) {
  // 摆料优先：材料在那儿，这一轮就该只有材料。
  if (String(tableText ?? '').trim()) {
    // 上一次醒来已经是摆料轮时让位一次，让普通醒把 B 站便条和桌面材料带出来；
    // 这里直接返回 null（不落到 think），否则摆料轮仍可能连续占掉每一次定时醒。
    if (lastWakeWasTable(events)) return null
    return { kind: 'table', note: FREE_NOTE }
  }

  // 0.9.0：空醒有一个设置页开关（memory.selfWake）。关掉就只剩摆料，不再自己找事做。
  if (config?.memory?.selfWake === false) return null
  const every = Number(config?.memory?.thinkEveryDays ?? THINK_EVERY_DAYS)
  if (!(every > 0)) return null

  // 2026-11-15（用户 m00829 → 当晚回退）：这一轮的「空」本身就是要的，不许因为
  // 桌上没有旧句子就把它取消。think 的价值在于「没有任何材料、没有待办」的那一轮
  // （见 docs/L-空醒-方案与兼容约定.md §八、V §3.10）——加材料就回到「塞任务」。
  // 「不在对话中间插进来」由 scheduler 的说话热窗负责，与这里无关。

  // 一天只空一次。用事件流记账，重启也不会重来。
  if (events.some((e) => e?.type === 'meta' && String(e.text ?? '').startsWith(`think:${dk}`))) return null

  // 兜底：只在过去 QUIET_DAYS 天里她什么都没动过的时候补一次。
  // thinkEveryDays 在这里只当开关（上面已判 >0）：按 N 天算周期是 2026-11-05 前的
  // 旧日历，已被 m02008 的兜底窗口取代；设 1 或 30 行为相同是刻意的，不按 N 改阈值。
  // 一件她的事都没有时（新号/老数据）不补——那不是「空窗」，是没有基线。
  const quiet = quietDays(events, now)
  if (quiet === null || quiet < QUIET_DAYS) return null

  return { kind: 'think', note: FREE_NOTE }
}

/**
 * 首醒的「梦窗口」（2026-12-07，用户 m05463，C 案）。
 *
 * 由来：梦的窗口原来只跟着「旧句子桌」走，而桌子要 3 行 7–30 天前的旧句、
 * 一天只摆一次，首醒常常先领到一张事件卡——材料送到了，这一轮的形状还是「领工单」。
 * 这里只回答「这一轮要不要把任务拿掉」：拿掉之后摆什么、拼不拼，仍由她自己看。
 *
 * 七条同时成立才开：首醒、梦开着、今天还没记过梦、不是「想一想」那天、
 * 没有到点的约定、`selfWake !== false`、`thinkEveryDays > 0`。
 * 到点约定优先：那一轮本来就该提约定的，不该被梦窗口顶掉。
 *
 * @returns {boolean}
 */
export function dreamWindowOpen({
  firstWake = false,
  dreamEnabled = true,
  dreamedToday = false,
  sleepDue = false,
  apptDue = false,
  selfWake = true,
  every = THINK_EVERY_DAYS,
} = {}) {
  if (!firstWake || !dreamEnabled || dreamedToday || sleepDue || apptDue) return false
  if (selfWake === false) return false
  return Number(every) > 0
}

/**
 * 这一轮还要不要摆世界动静与惦记清单。
 *
 * 2026-11-05 用户 m01128：table 那一轮连 B 站和桌子都去掉，只留便条、时间、
 * 旧句子和「这一轮没有待办」——工具常量那一句留着，那不是活，是她世界里的常量。
 * think 那一轮照旧：它本来就是「隔些日子空一次」，没有材料可给，世界动静是唯一的东西。
 *
 * @param {{kind:string}|null} free
 * @returns {boolean}
 */
export function keepWorldOnWake(free) {
  return free?.kind !== 'table'
}
