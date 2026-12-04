// @ts-check
/**
 * shared.js —— 共用会话档（`privacy.sharedSession`）、锁存、`heard-reject:` 隐藏与 `dsh-fish/audience` 询问
 *
 * 四条铁律：
 *   1. 常驻提示词与盘上抄本在共用会话档下**永不放私聊 heard 原文、日期或可变条数**，只放固定指路句；
 *   2. 事件流里只要出现过 `via === 'qq'` 的 `heard`（且不在最新一条系统级 `shared-session-unlock:YYYY-MM-DD` 之前），
 *      就强制锁存在共用会话档，配置写回 false 也不解开；
 *   3. 工具侧同步问 `ctx.bail('dsh-fish/audience', ...)`，没装监听、抛错、返回 Promise 或缺字段一律按「有外人在场」收紧；
 *   4. `heard-reject:<id...>` 只做追加隐藏，不删事件流原行，所有读者统一跳过被拒的 `heard`。
 */

import { readFileSync } from 'node:fs'
import { idTime, normalizeScene } from './schema.js'
import { paths } from './store.js'

/** 共用会话档下常驻提示与盘上抄本使用的固定指路句（`{T}` 由出口按称呼/代称填充）。 */
export const SHARED_POINTER = '{T}私下说过的话，只有你们俩的时候用 her_recall 翻得到。'

/** 工具侧因受众不满足而扣下私聊 `heard` 时的提示模板（`{T}` 由出口填充）。 */
export function withheldHeardNotice(count) {
  const n = Math.max(1, Math.trunc(Number(count) || 0))
  return `（有 ${n} 条{T}私下说的，这一轮不翻）`
}

export const HEARD_REJECT_PREFIX = 'heard-reject:'
export const SHARED_UNLOCK_RE = /^shared-session-unlock:\d{4}-\d{2}-\d{2}$/

/**
 * 收集事件流里所有 `meta` `heard-reject:<id 或逗号/空白分隔批次>` 指向的事件 id。
 * @param {Array<any>} [events]
 * @returns {Set<string>}
 */
export function rejectedHeardIds(events = []) {
  const out = new Set()
  if (!Array.isArray(events)) return out
  for (const e of events) {
    if (e?.type !== 'meta') continue
    const t = String(e.text ?? '')
    if (!t.startsWith(HEARD_REJECT_PREFIX)) continue
    for (const id of t.slice(HEARD_REJECT_PREFIX.length).split(/[\s,]+/)) {
      if (id) out.add(id)
    }
  }
  return out
}

/**
 * 过滤掉已被 `heard-reject:` 隐藏的 `heard` 事件；没有隐藏项时原样返回原数组引用。
 * @template T
 * @param {T[]} [events]
 * @returns {T[]}
 */
export function withoutRejectedHeard(events = []) {
  if (!Array.isArray(events) || events.length === 0) return Array.isArray(events) ? events : []
  const rejected = rejectedHeardIds(events)
  if (rejected.size === 0) return events
  return events.filter((e) => !(/** @type {any} */ (e)?.type === 'heard' && rejected.has(String(/** @type {any} */ (e)?.id ?? ''))))
}

/**
 * 按事件先后顺序排好后，检查是否存在未被系统级 `shared-session-unlock:YYYY-MM-DD` 解除的 `via === 'qq'` 的 `heard`。
 * 注意：即便某条 `via:'qq'` 的 `heard` 后来被 `heard-reject:` 隐藏，它也证明这台机器接过共用会话桥，锁存照样生效。
 * @param {Array<any>} [events]
 * @returns {boolean}
 */
export function isSharedLatched(events = []) {
  if (!Array.isArray(events) || events.length === 0) return false
  const indexed = events.map((e, idx) => {
    const id = String(e?.id ?? '')
    const ulidMs = /^ev_[0-9A-Z]{26}$/.test(id) ? idTime(id) : 0
    return { e, idx, ulidMs }
  })
  indexed.sort((a, b) => {
    if (a.ulidMs && b.ulidMs && a.ulidMs !== b.ulidMs) return a.ulidMs - b.ulidMs
    return a.idx - b.idx
  })
  let latched = false
  for (const { e } of indexed) {
    if (!e || typeof e !== 'object') continue
    if (
      e.type === 'meta' &&
      e.source === 'system' &&
      SHARED_UNLOCK_RE.test(String(e.text ?? '').trim())
    ) {
      latched = false
      continue
    }
    if (e.type === 'heard' && String(e.via ?? '').trim() === 'qq') {
      latched = true
    }
  }
  return latched
}

/**
 * 共用会话档是否生效：配置显式开启，或事件流已锁存。
 * @param {Record<string, any> | null | undefined} config
 * @param {Array<any>} [events]
 * @returns {boolean}
 */
export function isSharedSession(config, events = []) {
  if (config?.privacy?.sharedSession === true) return true
  return isSharedLatched(events)
}

/**
 * 同步检查某个 `root` 是否处于共用会话档（给 `mapserve` 启动与每次请求实时核对用）。
 * @param {string | null | undefined} root
 * @returns {boolean}
 */
export function isSharedSessionSync(root) {
  if (!root) return false
  const p = paths(root)
  try {
    const rawCfg = readFileSync(p.config, 'utf8')
    const cfg = rawCfg ? JSON.parse(rawCfg) : null
    if (cfg?.privacy?.sharedSession === true) return true
  } catch {
    /* config 不存在或损坏时继续看事件流锁存 */
  }
  try {
    const rawEv = readFileSync(p.events, 'utf8')
    if (!rawEv || (!rawEv.includes('"qq"') && !rawEv.includes('shared-session-unlock:'))) return false
    const events = []
    for (const line of rawEv.split('\n')) {
      const s = line.trim()
      if (!s) continue
      if (!s.includes('"heard"') && !s.includes('shared-session-unlock:')) continue
      try {
        events.push(JSON.parse(s))
      } catch {
        /* 跳过坏行 */
      }
    }
    return isSharedLatched(events)
  } catch {
    return false
  }
}

/**
 * 向宿主总线同步询问当前轮次的受众（`dsh-fish/audience`）。
 * 无人监听、抛错、返回 Promise 或字段不合法时一律 fail-closed（`ownerOnly: false, room: ''`）。
 *
 * @param {any} ctx
 * @param {any} exec
 * @param {string} tool
 * @returns {{ ownerOnly: boolean, room: string }}
 */
export function askAudience(ctx, exec, tool) {
  const session = exec?.agent?.session ?? exec?.session ?? null
  const fromCaller = session?.id ?? session?.header?.id ?? ''
  const sessionId =
    (fromCaller ? String(fromCaller) : '') ||
    (typeof exec?.sessionId === 'string' ? exec.sessionId.trim() : '')
  const payload = {
    sessionId,
    ...(exec && typeof exec === 'object' && 'agent' in exec ? { agent: exec.agent } : {}),
    tool: String(tool ?? ''),
  }
  let aud
  try {
    aud = ctx?.bail?.('dsh-fish/audience', payload)
    if (aud && typeof aud.then === 'function') {
      aud.then(undefined, () => {})
      return { ownerOnly: false, room: '' }
    }
  } catch {
    return { ownerOnly: false, room: '' }
  }
  const ownerOnly = Boolean(aud && typeof aud === 'object' && aud.ownerOnly === true)
  const room =
    !ownerOnly &&
    aud &&
    typeof aud === 'object' &&
    typeof aud.room === 'string' &&
    aud.room.trim().length > 0 &&
    aud.room.trim().length <= 64
      ? aud.room.trim()
      : ''
  return { ownerOnly, room }
}

/**
 * 在受众裁决下，这条事件允不允许交给当前工具展示。
 * 非 `heard` 事件原样放行；私聊/桌面 `heard` 仅 `ownerOnly === true` 放行；
 * 群 `heard` 在 `ownerOnly === true` 或同 `room` 假名非空匹配时放行。
 *
 * @param {any} ev
 * @param {{ ownerOnly?: boolean, room?: string } | null | undefined} verdict
 * @returns {boolean}
 */
export function isHeardAllowed(ev, verdict) {
  if (!ev || ev.type !== 'heard') return true
  const v = verdict && typeof verdict === 'object' ? verdict : { ownerOnly: false, room: '' }
  if (normalizeScene(ev.scene) !== 'group') {
    return v.ownerOnly === true
  }
  return v.ownerOnly === true || (Boolean(v.room) && String(ev.room ?? '') === v.room)
}
