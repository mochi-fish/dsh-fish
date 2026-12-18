/**
 * timeintent.js —— 把「今天上午 / 上次 / 最早 / 几天前」认成时间指令
 *
 * 2026-12-01（用户 m01680）最小版：
 *   她翻回忆时，「上次说不想熬夜」和「最早说胸口疼」里的时间词以前只是普通
 *   查询词——`tokensOf` 会把「上次」「最早」也切进匹配，正文里恰好有这两个字
 *   的旧事反而占便宜。这里只做一件事：把时间词从查询里摘出来，变成窗口/方向。
 *
 * 不碰存储、不打分、不写账。`recall.js` 拿到 `{from,to,order,text}` 后只改
 * 候选窗口与排序；分数、solid +3、认领 +4 都不动。
 *
 * 边界：
 *   - 只用本机时区；今天 = 本机 00:00 起。
 *   - 不做跨零点时段（半夜/通宵），免得把「昨晚」和「今天凌晨」搅在一起。
 *   - 不确定的词不猜：没有命中就原样返回，查询行为与以前完全一样。
 */

export const DAY_MS = 24 * 60 * 60 * 1000

const CN_DIGIT = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4,
  五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
}

/** 「三」「十二」「二十三」「两」→ 数字；不认识返回 null。 */
export function cnNumber(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return null
  if (/^\d+$/.test(s)) return Number(s)
  if (s === '十') return 10
  if (s.includes('十')) {
    const [a, b] = s.split('十')
    const tens = a ? CN_DIGIT[a] : 1
    const ones = b ? CN_DIGIT[b] : 0
    if (tens === undefined || ones === undefined) return null
    return tens * 10 + ones
  }
  const n = CN_DIGIT[s]
  return n === undefined ? null : n
}

/** 本机当天 00:00。 */
export function startOfDay(ts) {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** 某天某个整点；h=24 表示次日 00:00。 */
function atHour(dayStart, h) {
  if (h >= 24) return nextDayStart(dayStart)
  const d = new Date(dayStart)
  d.setHours(h, 0, 0, 0)
  return d.getTime()
}

/**
 * 按本地日历平移 N 天再取 00:00（2026-12-18，审计 G16-05）。
 *
 * 以前用 `today + dayOffset * DAY_MS`，遇到夏令时切换日（23 或 25 小时）整天的
 * 窗口会错位一小时：昨天下午会落到前天或今天下午。
 */
function dayStartFor(now, offset = 0) {
  const d = new Date(now)
  d.setDate(d.getDate() + offset)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** 本地日历的次日 00:00（不是 +24h 固定毫秒）。 */
function nextDayStart(dayStart) {
  const d = new Date(dayStart)
  d.setDate(d.getDate() + 1)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

const DAY_WORDS = new Map([
  ['大前天', -3], ['前天', -2], ['昨天', -1], ['昨日', -1], ['昨儿', -1],
  ['今天', 0], ['今日', 0], ['今儿', 0],
])

const SEGMENTS = new Map([
  ['凌晨', [0, 6]],
  ['早上', [5, 9]], ['早晨', [5, 9]], ['清晨', [5, 9]], ['一早', [5, 9]],
  ['上午', [6, 12]],
  ['中午', [11, 13]],
  ['下午', [12, 18]],
  ['傍晚', [17, 19]],
  ['晚上', [18, 24]],
  ['夜里', [20, 24]], ['夜晚', [20, 24]], ['深夜', [22, 24]],
])

const SEG_RE = /(凌晨|早上|早晨|清晨|一早|上午|中午|下午|傍晚|晚上|夜里|夜晚|深夜)/
const DAY_SEG_RE = /(大前天|前天|昨天|昨日|昨儿|今天|今日|今儿)\s*(凌晨|早上|早晨|清晨|一早|上午|中午|下午|傍晚|晚上|夜里|夜晚|深夜)?/

/** 去掉时间词后剩下的查询。 */
function restOf(query, matched) {
  return String(query ?? '').replace(matched, ' ').replace(/\s+/g, ' ').trim()
}

function windowOf(query, m, from, to, extra) {
  return {
    mode: 'window',
    label: String(m ?? '').trim(),
    from,
    to,
    order: 'desc',
    text: restOf(query, m),
    ...extra,
  }
}

/**
 * @param {string} query
 * @param {{now?:number}} [o]
 * @returns {{mode:string,label:string,from?:number,to?:number,order?:'asc'|'desc',text:string,strict?:boolean,soft?:boolean}|null}
 */
export function timeIntentOf(query, o = {}) {
  const raw = String(query ?? '')
  if (!raw.trim()) return null
  const now = Number.isFinite(o.now) ? o.now : Date.now()
  const today = startOfDay(now)

  // 1. 今天/昨天/前天 + 可选时段。先认这个，避免「今天上午」只被当成「上午」。
  const dm = raw.match(DAY_SEG_RE)
  if (dm) {
    const dayOffset = DAY_WORDS.get(dm[1]) ?? 0
    const dayStart = dayStartFor(now, dayOffset)
    const dayEnd = nextDayStart(dayStart)
    const seg = dm[2] ? SEGMENTS.get(dm[2]) : null
    const rest = restOf(raw, dm[0])
    // 「前天 吵架」这种「日子 + 内容词」：先在那一天里找；那天没有就退回全账本
    // 再找一次（soft），回执里写清「那天没有，这是 11-02、10-28 的」。
    // 2026-12-06（用户 m01762）：以前这里退回成「按时间倒序」的普通查询，日子完全
    // 没用上——她说「前天」而账上写着 11-02，怎么都翻不到。
    if (!seg && rest) return windowOf(raw, dm[0], dayStart, dayEnd, { soft: true })
    if (!seg) return windowOf(raw, dm[0], dayStart, dayEnd, { strict: true })
    return windowOf(raw, dm[0], atHour(dayStart, seg[0]), atHour(dayStart, seg[1]), { strict: true })
  }

  // 2. 今早/今晚/昨晚/昨早，以及口语的「昨儿晚上」。
  const short = raw.match(/(今早|今晚|昨早|昨晚|昨儿晚上)/)
  if (short) {
    const map = {
      今早: [0, '早上'], 今晚: [0, '晚上'],
      昨早: [-1, '早上'], 昨晚: [-1, '晚上'], 昨儿晚上: [-1, '晚上'],
    }
    const [dayOffset, segName] = map[short[1]]
    const seg = SEGMENTS.get(segName)
    const dayStart = dayStartFor(now, dayOffset)
    return windowOf(raw, short[0], atHour(dayStart, seg[0]), atHour(dayStart, seg[1]), { strict: true })
  }

  // 3. 只有时段，默认今天。
  const sm = raw.match(SEG_RE)
  if (sm) {
    const seg = SEGMENTS.get(sm[1])
    return windowOf(raw, sm[0], atHour(today, seg[0]), atHour(today, seg[1]), { strict: true })
  }

  // 4. 刚才/刚刚：最近两小时，窗口空了就退回普通查询（soft）。
  const just = raw.match(/(刚才|刚刚|方才)/)
  if (just) {
    return windowOf(raw, just[0], now - 2 * 60 * 60 * 1000, now + 1, { soft: true })
  }

  // 5. 方向词。顺序有讲究：「最后一次」不能被「最近一次」先吃掉。
  const oldest = raw.match(/(最早一次|最早|第一次|头一回|最初)/)
  if (oldest) {
    return { mode: 'order', label: oldest[0], order: 'asc', text: restOf(raw, oldest[0]) }
  }
  const last = raw.match(/(最后一回|最后一次|上一次|上次|最近一次)/)
  if (last) {
    return { mode: 'order', label: last[0], order: 'desc', text: restOf(raw, last[0]) }
  }
  const recent = raw.match(/(最近|近来)/)
  if (recent) {
    return { mode: 'order', label: recent[0], order: 'desc', text: restOf(raw, recent[0]) }
  }

  // 6. 模糊窗口。这几天=最近 3 天；几天前=2–14 天前；都没命中就退回普通查询。
  const fewDays = raw.match(/(这几天|这两天|这阵子)/)
  if (fewDays) {
    return windowOf(raw, fewDays[0], now - 3 * DAY_MS, now + 1, { soft: true })
  }
  const daysAgo = raw.match(/(几天前|前几天|前阵子)/)
  if (daysAgo) {
    return windowOf(raw, daysAgo[0], now - 14 * DAY_MS, now - 2 * DAY_MS, { soft: true })
  }
  const nDays = raw.match(/([0-9零〇一二两三四五六七八九十]+)\s*天前/)
  if (nDays) {
    const n = cnNumber(nDays[1])
    if (n !== null && n >= 0) {
      const dayStart = dayStartFor(now, -n)
      return windowOf(raw, nDays[0], dayStart, nextDayStart(dayStart), { soft: true })
    }
  }

  // 7. 没认出来：原样返回，调用方按老逻辑走。
  return null
}
