/**
 * trillion-context 只读原文检索的契约层。
 *
 * 为什么单独一层：v1 的字段（occurredAt / seenAt / roles / indexVersion）和
 * 本地档案不是一套，混进 archive.js 会把“本地能按人筛”和“远端只分她/不是她”
 * 混成同一种回执。这里只做 DSH 参数 → API 请求、API 响应 → 本地渲染行的转换，
 * 不碰文件、不发网络请求；这样契约变了只改这一层，测试也不用起代理。
 *
 * 边界：只读；不写 archive、不写 events、不碰本地 index。远端没有 scene，
 * 也没有逐条 speaker，所以按名字/身份/场合筛只能明确拒绝或降级说明。
 */
// @ts-check

import { localDateKey } from './daykey.js'

export const TRILLION_SEARCH_PATH = '/__trillion/v1/history/search'
export const TRILLION_EXPAND_PATH = '/__trillion/v1/history/expand'
export const TRILLION_AGGREGATE_PATH = '/__trillion/v1/history/aggregate'
export const TRILLION_HEALTH_PATH = '/__trillion/v1/history/health'
export const TRILLION_MAX_CONVERSATIONS = 8
export const TRILLION_ROOMS_NOTICE = `（trillion 通常查最近 ${TRILLION_MAX_CONVERSATIONS} 间房，当前书房和刚换下来的那间优先。其他房间没查，不能当成「没有」。）`
export const TRILLION_API_LIMIT_MAX = 20
export const TRILLION_OFFSET_MAX = 200

function intInRange(value, fallback, min, max) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

function dayKeyOf(ms) {
  return localDateKey(Number(ms) || 0)
}

/**
 * 远端只认 user / assistant / tool；DSH 的 owner/her/other 要显式翻译。
 * 这里只翻译到“能不能按角色筛”这一层，不假装能按名字筛。
 * @param {{speaker?:string, identity?:string, scene?:string}} args
 */
export function remoteRolePlan(args = {}) {
  const speaker = String(args.speaker || '').trim()
  const identity = String(args.identity || '').trim()
  const scene = String(args.scene || '').trim()
  if (scene) {
    return {
      ok: false,
      error: `trillion 不记录场合，不能按「${scene}」筛；这条只能在本地档案查。`,
    }
  }
  const bySpeaker = speaker === '她' ? 'her' : speaker === '你' ? 'owner' : ''
  if (speaker && !bySpeaker) {
    return {
      ok: false,
      error: `trillion 只分「她」和「不是她」，不能按「${speaker}」筛；这不是档案里没有，是这条通路不分人。要按名字筛，切回本地档案。`,
    }
  }
  if (identity && !['her', 'owner', 'other', 'unknown'].includes(identity)) {
    return { ok: false, error: '身份只能是 owner / her / other / unknown。' }
  }
  if (identity === 'other' || identity === 'unknown') {
    return {
      ok: false,
      error: `trillion 只分「她」和「不是她」，不能按「${identity === 'other' ? '别人' : '不明身份'}」筛；这不是档案里没有，是这条通路不分人。要按身份筛，切回本地档案。`,
    }
  }
  if (bySpeaker && identity && bySpeaker !== identity) {
    return { ok: false, error: '说话人和身份对不上：她/你 与 her/owner 要一致。' }
  }
  const role = bySpeaker || identity
  if (role === 'her') return { ok: true, roles: ['assistant'], note: '' }
  if (role === 'owner') {
    return {
      ok: true,
      roles: ['user'],
      note: 'trillion 把对方和群友都算 user，这次按「不是她」筛，可能混进别人。',
    }
  }
  return { ok: true, roles: [], note: '' }
}

/**
 * DSH 的 days/from/to → API 的 since/until。
 * 同时给 days 和 from 时取更晚的起点（交集），和本地档案的语义一致。
 */
export function buildSearchRequest({
  query = '',
  conversationIds = [],
  days = 0,
  fromMs = 0,
  toMs = 0,
  limit = 3,
  offset = 0,
  includeUndated = false,
  includeUnfolded = false,
  excludeGroup = false,
  roles = [],
  now = Date.now(),
} = {}) {
  const ids = [...new Set((Array.isArray(conversationIds) ? conversationIds : [])
    .map((id) => String(id || '').trim())
    .filter(Boolean))]
  if (!ids.length) throw new RangeError('trillion 检索至少要有 1 个会话 id。')
  if (ids.length > TRILLION_MAX_CONVERSATIONS) {
    throw new RangeError(`trillion 一次最多查 ${TRILLION_MAX_CONVERSATIONS} 个会话。`)
  }
  const off = intInRange(offset, 0, 0, TRILLION_OFFSET_MAX)
  if (Number(offset) > TRILLION_OFFSET_MAX) {
    throw new RangeError(`offset 最大 ${TRILLION_OFFSET_MAX}。`)
  }
  const lim = intInRange(limit, 3, 1, TRILLION_API_LIMIT_MAX)
  const sinceDays = Number(days) > 0 ? Number(now) - Number(days) * 86400000 : 0
  const sinceFrom = Number(fromMs) > 0 ? Number(fromMs) : 0
  const since = Math.max(sinceDays, sinceFrom)
  /** @type {Record<string, any>} */
  const body = {
    query: String(query ?? ''),
    conversationIds: ids,
    audience: 'owner',
    limit: lim,
    offset: off,
  }
  if (since > 0) body.since = new Date(since).toISOString()
  if (Number(toMs) > 0) body.until = new Date(Number(toMs)).toISOString()
  if (includeUndated === true) body.includeUndated = true
  if (includeUnfolded === true) body.includeUnfolded = true
  if (excludeGroup === true) body.excludeGroup = true
  const roleList = [...new Set((Array.isArray(roles) ? roles : [])
    .map((r) => String(r || '').trim())
    .filter((r) => r === 'user' || r === 'assistant'))]
  if (roleList.length) body.roles = roleList
  return body
}

/**
 * 构建 trillion 跨会话聚合请求（count / by_day / timeline）。
 */
export function buildAggregateRequest({
  mode = 'count',
  query = '',
  conversationIds = [],
  days = 0,
  fromMs = 0,
  toMs = 0,
  limit = 30,
  includeUndated = false,
  includeUnfolded = true,
  excludeGroup = false,
  roles = [],
  order = 'asc',
  tzOffsetMin = -new Date().getTimezoneOffset(),
  now = Date.now(),
} = {}) {
  const validMode = ['count', 'by_day', 'by_lane', 'by_speaker', 'timeline'].includes(String(mode)) ? String(mode) : 'count'
  const ids = [...new Set((Array.isArray(conversationIds) ? conversationIds : [])
    .map((id) => String(id || '').trim())
    .filter(Boolean))]
  if (!ids.length) throw new RangeError('trillion 聚合至少要有 1 个会话 id。')
  if (ids.length > TRILLION_MAX_CONVERSATIONS) {
    throw new RangeError(`trillion 一次最多聚合 ${TRILLION_MAX_CONVERSATIONS} 个会话。`)
  }
  const lim = intInRange(limit, 30, 1, 100)
  const sinceDays = Number(days) > 0 ? Number(now) - Number(days) * 86400000 : 0
  const sinceFrom = Number(fromMs) > 0 ? Number(fromMs) : 0
  const since = Math.max(sinceDays, sinceFrom)
  /** @type {Record<string, any>} */
  const body = {
    mode: validMode,
    query: String(query ?? ''),
    conversationIds: ids,
    audience: 'owner',
    includeUnfolded: includeUnfolded !== false,
    tzOffsetMin: intInRange(tzOffsetMin, 480, -840, 840),
    order: order === 'desc' ? 'desc' : 'asc',
    limit: lim,
  }
  if (since > 0) body.since = new Date(since).toISOString()
  if (Number(toMs) > 0) body.until = new Date(Number(toMs)).toISOString()
  if (includeUndated === true) body.includeUndated = true
  if (excludeGroup === true) body.excludeGroup = true
  const roleList = [...new Set((Array.isArray(roles) ? roles : [])
    .map((r) => String(r || '').trim())
    .filter((r) => r === 'user' || r === 'assistant'))]
  if (roleList.length) body.roles = roleList
  return body
}

/**
 * 构建 trillion 展开请求：
 * - `__tail__` 命中直接传 `blockId: '__tail__'`（与 `ref` 互斥），让服务端走跳过折叠区且取最新段的逻辑；
 * - 按 `ref` 区间展开且跨度超过 2,000 条时，将 `start` 钳制到最新 2,000 条（`end - 1999`），避免旧版代理只回最早 2,000 条。
 * @param {any} row
 * @param {{includeGroup?:boolean}} [opts]
 */
export function buildExpandRequest(row, { includeGroup = false } = {}) {
  const conversationId = String(row?.sessionId || row?.conversationId || '').trim()
  /** @type {Record<string, any>} */
  const body = {
    conversationId,
    audience: 'owner',
  }
  if (!includeGroup) body.excludeGroup = true
  if (String(row?.blockId || '') === '__tail__') {
    body.blockId = '__tail__'
    return body
  }
  let start = String(row?.ref?.start || '').trim()
  const end = String(row?.ref?.end || '').trim()
  const ms = /^m0*(\d+)$/.exec(start)
  const me = /^m0*(\d+)$/.exec(end)
  if (ms && me) {
    const sNum = Number(ms[1])
    const eNum = Number(me[1])
    if (eNum >= sNum && eNum - sNum + 1 > 2000) {
      const width = Math.max(5, start.length - 1, end.length - 1)
      start = `m${String(eNum - 1999).padStart(width, '0')}`
    }
  }
  body.ref = { start, end }
  return body
}

function stripAcpTags(text) {
  return String(text || '')
    .replace(/<acp\b[^>]*>[\s\S]*?<\/acp>\s*/gi, '')
    .replace(/<acp\b[^>]*\/>\s*/gi, '')
}

function isCompactedSummaryText(text) {
  const s = stripAcpTags(text).trim()
  if (!s) return false
  return /^(?:\[Compressed conversation section\]|📦\s*\[ACP\]\s*Compressed\b)/i.test(s)
}

function decodeJsonEscapes(raw) {
  try {
    return JSON.parse(`"${raw}"`)
  } catch {
    return String(raw || '').replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\')
  }
}

function extractImSendText(raw, role) {
  const s = String(raw || '').trim()
  if (!s) return { isImSend: false, text: '' }

  // 1. [tool call: im_send] {...} 或 [tool result: im_send] ...
  const toolPrefix = /^\[tool\s+(call|result)\s*:\s*im_send\s*\]\s*([\s\S]*)$/i.exec(s)
  if (toolPrefix) {
    const kind = toolPrefix[1].toLowerCase()
    const rest = toolPrefix[2].trim()
    if (kind === 'result') {
      // 桥的纯文字回执只留发送结果和拆条数，地址与附带的旧提示不带回来。
      const sent = role === 'tool' && /^已发到 [^。\s]+。(分成 \d+ 条发的。)?/u.exec(rest)
      if (sent) return { isImSend: true, text: `已发到〔地址略〕。${sent[1] || ''}${rest === sent[0] ? '' : '…'}` }
      try {
        const obj = JSON.parse(rest)
        const spoken = obj?.text_zh_cn ?? obj?.text ?? obj?.message ?? ''
        return { isImSend: true, text: typeof spoken === 'string' ? spoken.trim() : '' }
      } catch {
        return { isImSend: true, text: '' }
      }
    }
    try {
      const obj = JSON.parse(rest)
      const spoken = obj?.text_zh_cn ?? obj?.text ?? obj?.message ?? obj?.content ?? ''
      return { isImSend: true, text: typeof spoken === 'string' ? spoken.trim() : '' }
    } catch {
      const m = /"(?:text_zh_cn|text|message|content)"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(rest)
      return { isImSend: true, text: m ? decodeJsonEscapes(m[1]).trim() : '' }
    }
  }

  // 2. XML / invoke 包裹的 im_send
  const invokeMatch = /<(?:invoke\b[^>]*\bname=["']im_send["'][^>]*|im_send\b[^>]*)>([\s\S]*?)(?:<\/(?:invoke|im_send)>|$)/i.exec(s)
  if (invokeMatch) {
    const inner = invokeMatch[1]
    const paramMatch = /<parameter\b[^>]*\bname=["'](?:text_zh_cn|text|message|content)["'][^>]*>([\s\S]*?)(?:<\/parameter>|$)/i.exec(inner)
    if (paramMatch) return { isImSend: true, text: paramMatch[1].trim() }
    const jsonMatch = /\{[\s\S]*\}/.exec(inner)
    if (jsonMatch) {
      try {
        const obj = JSON.parse(jsonMatch[0])
        const spoken = obj?.text_zh_cn ?? obj?.text ?? obj?.message ?? obj?.content ?? ''
        if (typeof spoken === 'string') return { isImSend: true, text: spoken.trim() }
      } catch { /* fall through */ }
    }
    return { isImSend: true, text: inner.replace(/<[^>]+>/g, '').trim() }
  }

  // 3. 裸 JSON 对象（im_send 参数负载）
  if (s.startsWith('{') && (/"(?:chat|text_zh_cn)"\s*:/.test(s) || /"name"\s*:\s*"im_send"/.test(s))) {
    try {
      const obj = JSON.parse(s)
      const args = obj?.arguments && typeof obj.arguments === 'object' ? obj.arguments : obj
      const spoken = args?.text_zh_cn ?? args?.text ?? args?.message ?? args?.content ?? ''
      if (typeof spoken === 'string') return { isImSend: true, text: spoken.trim() }
    } catch {
      const m = /"(?:text_zh_cn|text|message|content)"\s*:\s*"((?:\\.|[^"\\])*)"/.exec(s)
      if (m) return { isImSend: true, text: decodeJsonEscapes(m[1]).trim() }
    }
  }

  return { isImSend: false, text: s }
}

function parseEnvelopeAttrs(attrStr) {
  const attrs = {}
  const re = /([A-Za-z_][A-Za-z0-9_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let m
  while ((m = re.exec(String(attrStr || ''))) !== null) {
    attrs[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : (m[3] ?? '')
  }
  return attrs
}

function unwrapUserMessages(text, { slotName = '', ownerLabel = '对方', ownerIds = [], includeGroup = false } = {}) {
  const s = String(text || '')
  if (!/<user_message\b/i.test(s)) return { text: s, unwrapped: false, speaker: '' }
  const ownerSet = new Set((Array.isArray(ownerIds) ? ownerIds : []).map((x) => String(x || '').trim()).filter(Boolean))
  const resolvedOwner = String(slotName || '').trim() ||
    (ownerLabel && ownerLabel !== '不是她' ? String(ownerLabel).trim() : '对方')
  let firstSpeaker = ''
  const formatOne = (attrStr, body) => {
    const attrs = parseEnvelopeAttrs(attrStr)
    const qq = String(attrs.qq || '').trim()
    const rawNick = String(attrs.nickname || attrs.name || attrs.sender || '')
      .replace(/\d{5,}/g, '')
      .replace(/\(\s*\)|（\s*）/g, '')
      .trim()
    const isOwner = attrs.isowner === 'true' ||
      (qq && ownerSet.has(qq)) ||
      (ownerSet.size === 0 && !includeGroup && attrs.isowner !== 'false') ||
      (!includeGroup && (!rawNick || rawNick === '主人' || rawNick === 'owner' || rawNick === resolvedOwner)) ||
      (Boolean(resolvedOwner) && rawNick === resolvedOwner) ||
      rawNick === '主人' ||
      rawNick === 'owner'
    const speaker = isOwner ? resolvedOwner : (rawNick || resolvedOwner)
    if (!firstSpeaker) firstSpeaker = speaker
    const cleanBody = String(body || '')
      .replace(/\b(?:qq|mid)\s*=\s*["']?\d{5,}["']?/gi, '')
      .replace(/\d{5,}/g, '')
      .replace(/[ \t]{2,}/g, ' ')
      .trim()
    return cleanBody ? `${speaker}：${cleanBody}` : ''
  }
  let out = s.replace(/<user_message\b([^>]*)>([\s\S]*?)<\/user_message>/gi, (_all, attrStr, body) => formatOne(attrStr, body))
  out = out.replace(/<user_message\b([^>]*)>([\s\S]*)$/gi, (_all, attrStr, body) => formatOne(attrStr, body))
  return { text: out.trim(), unwrapped: true, speaker: firstSpeaker }
}

function scrubRoutingTokens(text) {
  return String(text || '')
    // 桥路由头：（昵称 · qq:private:123456） / （群名 · qq:group:123456） / claude: / mc: / sts: / vrc:
    .replace(/（[^（）\n]{1,120}?\s*·\s*(?:qq|claude|mc|sts|vrc|desk|group):[^（）\n]*）\s*/gi, '')
    .replace(/\([^()\n]{1,120}?\s*·\s*(?:qq|claude|mc|sts|vrc|desk|group):[^()\n]*\)\s*/gi, '')
    .replace(/\[[^\[\]\n]{1,120}?\s*·\s*(?:qq|claude|mc|sts|vrc|desk|group):[^\[\]\n]*\]\s*/gi, '')
    // 残留的路由通道标识与 qq/mid 属性
    .replace(/\bqq:(?:private|group):[A-Za-z0-9_-]{4,}\b/gi, '')
    .replace(/\b(?:qq|claude|mc|sts|vrc):(?:private|group|room|channel|user)?:?\d{5,}\b/gi, '')
    .replace(/\b(?:qq|mid)\s*=\s*["']?\d{5,}["']?/gi, '')
    // 残留 6 位及以上数字路由编号（保留 m00001 这类消息 ref 与 YYYY-MM-DD 日期）
    .replace(/(?<![mA-Za-z])\d{6,}/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim()
}

export function scrubRemoteMessageText(rawText, opts = {}) {
  let s = stripAcpTags(rawText)
  if (isCompactedSummaryText(s)) return null
  const im = extractImSendText(s, opts.role)
  let fromImSend = false
  if (im.isImSend) {
    fromImSend = true
    s = im.text
  }
  const env = unwrapUserMessages(s, opts)
  s = scrubRoutingTokens(env.text)
  return {
    text: s,
    fromImSend,
    unwrapped: env.unwrapped,
    speaker: env.speaker,
  }
}

/**
 * 渲染 trillion 跨会话聚合回执。
 * @param {any} json
 * @param {{note?:string, capped?:boolean, ownerLabel?:string, includeGroup?:boolean}} [opts]
 */
export function renderRemoteAggregate(json, { note = '', capped = false, ownerLabel = '对方', includeGroup = false } = {}) {
  if (!json || json.v !== 1) throw new Error('trillion 返回的不是 v1 聚合响应。')
  const s = json.summary || {}
  const total = Number(s.totalMessages) || 0
  const days = Number(s.distinctDays) || 0
  const gap = Number.isFinite(Number(s.maxDayGap)) && s.maxDayGap !== null ? `，相邻两次最长隔了 ${s.maxDayGap} 天` : ''
  const span = s.firstDay && s.lastDay ? `（${s.firstDay} 至 ${s.lastDay}${gap}）` : ''
  const tailNote = Number(s.unfoldedMessages) > 0 ? `，含近期未折叠原文 ${s.unfoldedMessages} 条` : ''
  const userFallback = includeGroup ? '不是她' : (String(ownerLabel || '').trim() || '对方')
  const rewriteWho = (role, rawSpeaker) => {
    const sp = String(rawSpeaker || '').trim()
    if (role === 'assistant') return '她'
    if (role === 'tool') return '工具'
    if (role === 'user') {
      if (includeGroup) return sp && sp !== 'user' && sp !== '你' ? sp : '不是她'
      return userFallback
    }
    if (sp === 'assistant' || sp === '你') return '她'
    if (sp === 'user') return userFallback
    return sp
  }
  const lines = [
    '对话原文跨段聚合（走 trillion 只读账本，只统计可见范围内的命中次数与日期分布）：',
  ]
  if (note) lines.push(`（${note}）`)
  if (total === 0) {
    if (json.tooBroad === true) {
      lines.push('查询词太宽（只有常用虚词或泛指词），未做泛匹配统计；请换更具体的实词，或不传 query 直接汇总当前可见范围的全部原文。')
    } else {
      lines.push('这段范围内命中 0 条。')
    }
    if (capped) lines.push(TRILLION_ROOMS_NOTICE)
    return lines.join('\n')
  }
  lines.push(`共命中 ${total} 条原文，横跨 ${days} 天${span}${tailNote}。`)
  const mode = String(json.mode || 'count')
  if (mode === 'timeline' && Array.isArray(json.timeline) && json.timeline.length) {
    lines.push('')
    for (const it of json.timeline) {
      const d = it.day || '时间不明'
      const who = rewriteWho(it.role, it.speaker)
      const unf = it.unfolded ? ' · 近期未折' : ''
      const cleaned = scrubRemoteMessageText(String(it.snippet || ''), { ownerLabel: userFallback, includeGroup })
      let snippet = cleaned ? cleaned.text : ''
      if (who === '她' && snippet.startsWith('你：')) snippet = snippet.slice(2).trim()
      lines.push(`- ${d}${who ? ` · ${who}` : ''}${unf} [${it.ref}] ${snippet}`)
    }
  } else if (Array.isArray(json.buckets) && json.buckets.length) {
    lines.push('')
    for (const b of json.buckets) {
      const refs = Array.isArray(b.sampleRefs) && b.sampleRefs.length
        ? `（例：${b.sampleRefs.map((r) => r.ref).join(', ')}）`
        : ''
      const key = mode === 'by_speaker' ? rewriteWho('', b.key) : b.key
      lines.push(`- ${key}：${b.count} 条${refs}`)
    }
  }
  if (json.truncated === true) lines.push('（结果较多，已按 limit 截断。）')
  if (capped) lines.push(TRILLION_ROOMS_NOTICE)
  return lines.join('\n')
}

function refOf(ref) {
  // 契约里 ref 可以是「m00001」这种字符串，也可以是 {start,end} 区间。
  // 字符串区间只有一个点，展开时也按单点发，服务端才认。
  if (typeof ref === 'string') {
    const one = ref.trim()
    return /^m\d{5,}$/.test(one) ? { start: one, end: one } : null
  }
  const start = typeof ref?.start === 'string' ? ref.start : ''
  const end = typeof ref?.end === 'string' ? ref.end : ''
  return start && end ? { start, end } : null
}

// null/'' 经 Number() 会变成 0，被当成“有这一层时间”；先显式排除空值再判有限数，
// 否则 {at:null, hi:<有效>} 会落到 0 而不再回退（2026-12-17，审计 G16-06）。
function hasTime(v) {
  if (v === null || v === undefined || v === '') return false
  return Number.isFinite(Number(v))
}

function tsOf(item) {
  const occ = item?.occurredAt
  if (hasTime(occ?.at)) return Number(occ.at)
  if (hasTime(occ?.hi)) return Number(occ.hi)
  if (hasTime(occ?.lo)) return Number(occ.lo)
  const seen = item?.seenAt
  if (hasTime(seen?.end)) return Number(seen.end)
  if (hasTime(seen?.start)) return Number(seen.start)
  return 0
}

/**
 * 把 v1 响应变成 renderArchive 能吃的行。
 * 同一个块被更高层折叠盖住时可能重复出现，按 conversationId + ref 区间去重；
 * 分数高的一条留下。这不是“猜”，是 v1 明确说的。
 */
export function normalizeSearchResponse(json, { offset = 0 } = {}) {
  if (!json || json.v !== 1) throw new Error('trillion 返回的不是 v1 响应。')
  const perConversation = Array.isArray(json.perConversation) ? json.perConversation : []
  const seen = new Set()
  const rows = []
  for (const item of Array.isArray(json.results) ? json.results : []) {
    const ref = refOf(item?.ref)
    const conversationId = String(item?.conversationId || item?.sessionId || '')
    if (!ref || !conversationId) continue
    const cleanedSummary = scrubRemoteMessageText(String(item?.summary || ''))
    const summary = cleanedSummary ? cleanedSummary.text : ''
    const key = `${conversationId}\u0000${ref.start}\u0000${ref.end}`
    if (seen.has(key)) {
      const prev = rows.find((r) => r._key === key)
      if (prev && Number(item?.score) > Number(prev.score)) {
        prev.score = Number(item.score)
        prev.excerpt = summary
      }
      continue
    }
    seen.add(key)
    const ts = tsOf(item)
    rows.push({
      _key: key,
      id: String(item?.blockId || `${conversationId}:${ref.start}-${ref.end}`),
      blockId: String(item?.blockId || ''),
      sessionId: conversationId,
      ref,
      occurredAt: item?.occurredAt ?? null,
      seenAt: item?.seenAt ?? null,
      roles: Array.isArray(item?.roles) ? item.roles : [],
      score: Number.isFinite(Number(item?.score)) ? Number(item.score) : null,
      excerpt: summary,
      text: '',
      ts,
      day: dayKeyOf(ts),
      expandable: item?.expandable === true,
    })
  }
  const hasMore = json.hasMore === true
  const undated = perConversation.reduce((n, p) => n + (Number(p?.undated) || 0), 0)
  const states = Object.fromEntries(perConversation.map((p) => [String(p?.conversationId || ''), String(p?.state || '')]))
  return {
    rows,
    perConversation,
    states,
    hasMore,
    nextOffset: Number.isFinite(Number(json.nextOffset)) ? Number(json.nextOffset) : null,
    indexVersion: String(json.indexVersion || ''),
    indexState: String(json.indexState || ''),
    truncated: json.truncated === true,
    tooBroad: json.tooBroad === true,
    total: Number(offset) + rows.length + (hasMore ? 1 : 0),
    totalKnown: false,
    undated,
    remote: true,
  }
}

export function formatExpandedMessages(
  messages,
  missing = [],
  { ownerLabel = '对方', slotName = '', ownerIds = [], includeGroup = false, truncated = false } = {},
) {
  const lines = []
  // 只有与记录角色相符的前缀可以省略。来信里也能贴发送参数或引用她的话。
  const resolvedOwner = String(slotName || '').trim() ||
    (ownerLabel && ownerLabel !== '不是她' ? String(ownerLabel).trim() : '对方')
  const incoming = new Set(['你', '他', '主人', ownerLabel, resolvedOwner])
  for (const m of Array.isArray(messages) ? messages : []) {
    if (m?.compacted === true || m?.kind === 'compaction') continue
    const scrubbed = scrubRemoteMessageText(String(m?.text || ''), { role: m?.role, slotName, ownerLabel, ownerIds, includeGroup })
    if (!scrubbed || !scrubbed.text) continue
    const who = m.role === 'assistant' ? '她' : m.role === 'tool' ? '工具' : ownerLabel
    const ref = typeof m.ref === 'string' ? m.ref : ''
    const raw = scrubbed.text
    const prefix = /^([^：\n]{1,20})：/.exec(raw)?.[1]
    const fromOther = prefix && incoming.has(prefix)
    const labelled = !scrubbed.fromImSend && (m.role === 'user'
      ? (scrubbed.unwrapped && prefix) || fromOther
      : prefix === who)
    // v1 展开没有调用 ID，不能把相邻回执当成这条拟稿已发出的证明。
    let note = ''
    if (scrubbed.fromImSend && m.role === 'assistant') note = '〔拟发，未核实发出〕'
    if (scrubbed.fromImSend && m.role === 'user') note = '〔来信里的发送片段〕'
    const cited = prefix === '她' || prefix === '工具' || fromOther
    const text = labelled ? raw : `${who}：${cited ? `「${raw}」` : raw}`
    lines.push(`${note}${ref ? `[${ref}] ` : ''}${text}`)
  }
  const gaps = (Array.isArray(missing) ? missing : [])
    .map((x) => (x?.start && x?.end ? `${x.start}–${x.end}（${x.reason || '缺'}）` : ''))
    .filter(Boolean)
  if (gaps.length) lines.push(`缺：${gaps.join('、')}`)
  // 真 1.1.0 的 expand 有 maxChars 上限；超长块会 truncated:true 只回前一段。
  // 不标出来会让人以为原文就这么点。（2026-12-10，真 1.1.0 烟测）
  if (truncated) lines.push('（原文后面还有，trillion 这次只回了前一段）')
  return lines.join('\n')
}
