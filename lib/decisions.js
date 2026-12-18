// @ts-check
/**
 * decisions.js —— 判决账：这一轮为什么醒、回没回、叫没叫模型
 *
 * 为什么单独一份文件（2026-11-29，用户 m00311 批准）：
 *   她的记忆里只留下「结果」——说了什么、写了什么。可出问题时最常问的是
 *   **「这一轮为什么没醒 / 为什么没回」**。这句话在旧账里查不到：主动回合的
 *   skip 只写日志，日志轮转掉就没了；人类回合根本不记「谁把她叫醒」。
 *
 * 三条边界，先写在最前面：
 *   1. **只记不用**。这份账不参与判醒、不参与回不回、不进她的提示词。
 *      它只是给人看的行车记录仪。要拿它调参数，得先另开一轮讨论。
 *   2. **不记原文**。不存他说的话、不存她说的话、不存会话 id。
 *      只存时间、类型、醒/回、稳定原因码和一句人话原因。
 *   3. **只追加**。一行一条，坏了就跳过那一行；不从这份账反推任何状态。
 *
 * 文件位置：`<root>/decisions.jsonl`。和 events.jsonl 分开，避免把
 * 「系统为什么这么做」混进「她经历过什么」。
 */

import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'
import { rootDir } from './store.js'
import { logLine } from './log.js'

/** 判决类型：人类开口、接着上一轮、自己醒的一轮。 */
export const DECISION_KINDS = ['human', 'continuation', 'proactive', 'wake', 'other']

/** 稳定原因码 → 数据页上的人话。改文案不改码；码是聚合与排查用的。 */
export const DECISION_LABELS = {
  human: '他说话了',
  continuation: '接着上一轮',
  off: '主动性关着',
  window: '不在醒着的时段',
  away: '她不在家',
  rest: '今天请了假',
  cap: '今天的额度用完了',
  cap_silent: '醒过太多次，都没落地',
  retry: '上次没送出去，还在等',
  silent_wait: '上次醒来没开口，还在等',
  self_said: '她自己刚开过口',
  talked: '刚说过话',
  no_material: '桌上没有可说的东西',
  no_new: '这半天没有新东西',
  busy: '她正忙',
  hot: '你还在说话',
  deliver_fail: '这一拍没送进去',
  silent: '醒着，但选择不说',
  turn: '醒着，开口了',
  tool: '醒着，做了件事但没说话',
  queued: '想开口，那句还在排队',
  materials: '这一轮摆了几样',
  other: '别的原因',
}

/**
 * 把一句中文原因压成稳定码。
 *
 * 为什么不直接存中文：中文文案会改，聚合会跟着散。码不动，文案随便改。
 * 匹配用「包含」而不是全等：`proactiveState` 的原因常带括号补充。
 *
 * @param {string} why
 * @returns {string}
 */
export function decisionCodeOf(why) {
  const w = String(why ?? '')
  if (!w) return 'other'
  if (w.includes('他说话了')) return 'human'
  if (w.includes('接着上一轮')) return 'continuation'
  if (w.includes('主动性关着') || w.includes('主动说话是关着的')) return 'off'
  if (w.includes('不在她醒着的时段')) return 'window'
  if (w.includes('她不在家')) return 'away'
  if (w.includes('请了假')) return 'rest'
  if (w.includes('醒过太多次')) return 'cap_silent'
  if (w.includes('到上限') || w.includes('额度')) return 'cap'
  if (w.includes('没送出去')) return 'retry'
  if (w.includes('没开口')) return 'silent_wait'
  if (w.includes('刚开过口')) return 'self_said'
  if (w.includes('刚说过话')) return 'talked'
  if (w.includes('桌上没有')) return 'no_material'
  if (w.includes('没有新东西')) return 'no_new'
  if (w.includes('她正忙') || w.includes('别的插件说她在忙')) return 'busy'
  if (w.includes('你还在说话')) return 'hot'
  if (w.includes('deliver failed') || w.includes('投递没有落成')) return 'deliver_fail'
  if (w.includes('选择不说')) return 'silent'
  if (w.includes('做了件事但没说话')) return 'tool'
  if (w.includes('还在排队')) return 'queued'
  if (w.includes('开口了')) return 'turn'
  return 'other'
}

/** 判决账文件。 */
export function decisionsFile(root = rootDir()) {
  return join(root, 'decisions.jsonl')
}

/**
 * 往判决账追加一行。
 *
 * 复制 `store.js` 的 appendLine 口径（不导出私有函数）：文件末字节不是换行时
 * 先补一个，再写这一行；只追加，不改已有内容。写失败不抛——判决账写不进去
 * 不能连累她说话。
 *
 * @param {string} file
 * @param {string} line
 */
async function appendLine(file, line) {
  await fs.mkdir(dirname(file), { recursive: true })
  const fh = await fs.open(file, 'a+')
  try {
    const { size } = await fh.stat()
    let glued = false
    if (size > 0) {
      const last = Buffer.alloc(1)
      const { bytesRead } = await fh.read(last, 0, 1, size - 1)
      glued = bytesRead === 1 && last[0] !== 0x0a
    }
    await fh.appendFile((glued ? '\n' : '') + line + '\n', 'utf8')
  } finally {
    await fh.close()
  }
}

/**
 * 记一笔判决。
 *
 * @param {string} root
 * @param {{kind:string,code?:string,why?:string,woke?:boolean,replied?:boolean,model?:boolean,source?:string,materials?:number}} d
 * @returns {Promise<boolean>} 写没写进去
 */
export async function recordDecision(root, d = /** @type {any} */ ({})) {
  try {
    const why = String(d.why ?? '')
    const code = String(d.code ?? decisionCodeOf(why))
    const kind = DECISION_KINDS.includes(d.kind) ? d.kind : 'other'
    const materials = Number(d.materials)
    const row = {
      v: 1,
      at: new Date().toISOString(),
      kind,
      code,
      why: why.slice(0, 200),
      woke: d.woke === true,
      replied: d.replied === true,
      model: d.model === true,
      source: String(d.source ?? ''),
      ...(Number.isFinite(materials) ? { materials } : {}),
    }
    await appendLine(decisionsFile(root), JSON.stringify(row))
    return true
  } catch (err) {
    // 判决账写不进去不能连累主流程，但也不能静默：至少留一条日志，排查时看得到为什么没记上。
    try { logLine('warn', ['判决账没写进去', String(/** @type {any} */ (err)?.message ?? err)], root) } catch { /* 日志也失败就算了 */ }
    return false
  }
}

/** 读判决账时最多读文件末尾这么多字节：这个文件只增不减，整份读入会越跑越慢。 */
const MAX_READ_BYTES = 2 * 1024 * 1024

/**
 * 读判决账。坏行跳过，不抛。
 *
 * @param {string} root
 * @param {{days?:number,limit?:number}} [o]
 * @returns {Promise<{decisions:object[],total:number,days:number}>}
 */
export async function readDecisions(root, o = {}) {
  const days = Math.min(90, Math.max(1, Number(o.days) || 7))
  const limit = Math.min(500, Math.max(1, Number(o.limit) || 500))
  const cutoff = Date.now() - days * 24 * 3600_000
  let raw = ''
  try {
    const fh = await fs.open(decisionsFile(root), 'r')
    try {
      const st = await fh.stat()
      const start = Math.max(0, st.size - MAX_READ_BYTES)
      const buf = Buffer.alloc(st.size - start)
      const { bytesRead } = await fh.read(buf, 0, buf.length, start)
      raw = buf.subarray(0, bytesRead).toString('utf8')
      // 从文件中间截入时，第一行可能是半行 JSON；丢掉它，其余坏行照旧跳过。
      if (start > 0) raw = raw.replace(/^[^\n]*\n?/, '')
    } finally {
      await fh.close()
    }
  } catch {
    return { decisions: [], total: 0, days }
  }
  const all = []
  for (const line of raw.split(/\r?\n/)) {
    const s = line.trim()
    if (!s) continue
    try {
      const d = JSON.parse(s)
      if (!d || typeof d !== 'object') continue
      const t = Date.parse(String(d.at ?? ''))
      if (!Number.isFinite(t) || t < cutoff) continue
      all.push(d)
    } catch {
      // 半行/坏行：跳过。判决账是旁证，不值得为一行坏数据把整页弄挂。
    }
  }
  // 时间倒序，最近的在最前；limit 作用在倒序之后。
  all.sort((a, b) => (Date.parse(String(b.at)) || 0) - (Date.parse(String(a.at)) || 0))
  return { decisions: all.slice(0, limit), total: all.length, days }
}

/**
 * 按原因码聚合。只算数量、醒/回次数，不算分数、不排序成「谁更重要」。
 *
 * @param {object[]} decisions
 * @returns {{code:string,label:string,count:number,woke:number,replied:number}[]}
 */
export function summarizeDecisions(decisions = []) {
  /** @type {Map<string,{code:string,label:string,count:number,woke:number,replied:number}>} */
  const m = new Map()
  for (const d of decisions) {
    const code = String(d?.code ?? 'other')
    const cur = m.get(code) ?? {
      code,
      label: DECISION_LABELS[code] ?? code,
      count: 0,
      woke: 0,
      replied: 0,
    }
    cur.count += 1
    if (d?.woke === true) cur.woke += 1
    if (d?.replied === true) cur.replied += 1
    m.set(code, cur)
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.code.localeCompare(b.code))
}
