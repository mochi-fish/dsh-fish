// @ts-check
/**
 * shared.js —— 群聊场景隐私保护（`privacy.sharedSession`）、按场次收紧、`heard-reject:` 隐藏与 `dsh-fish/audience` 询问
 *
 * 四条铁律：
 *   1. 常驻提示词与盘上抄本在藏的时候**永不放私聊 heard 原文、日期或可变条数**，只放固定指路句；
 *   2. 开关有三态（2026-12-04，用户 m01166 / m01171）：显式关就没开、显式开就有、**没配过按自动**
 *      ——自动的判据是他配过桥、或这机器真收到过 `via:'qq'` 的来信。不再锁死，关得掉；
 *   3. 保守档（默认）一律收紧；只有 `privacy.hideOnlyInGroup` 打开时才按本轮场次挑，
 *      群聊轮收紧、私聊轮放行，个别场合再问一句 `ctx.bail('dsh-fish/audience', ...)` 求更精确的判断；
 *   4. `heard-reject:<id...>` 只做追加隐藏，不删事件流原行，所有读者统一跳过被拒的 `heard`。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SCENES, normalizeScene } from './schema.js'
import { paths, peekEvents } from './store.js'
import { trimmedSessionId } from './sid.js'
import { parseChannelLedger } from './channels.js'

/** 共用会话档下常驻提示与盘上抄本使用的固定指路句（`{T}` 由出口按称呼/代称填充）。 */
export const SHARED_POINTER = '{T}私下说过的话，只有你们俩的时候用 her_recall 翻得到。'

/** 只在群聊轮藏着时用的指路句：留一句「一个人在的时候能翻」，否则她会以为私聊也记得。 */
export const SHARED_POINTER_GROUP = '{T}私下说过的话，只有你们俩的时候用 her_recall 翻得到；这一轮在群里，先别提。'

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
 * 事件流里有没有 `via === 'qq'` 的 `heard`——**它证明这台机器真的接过桥**。
 *
 * 2026-12-04 起它不再「锁死」，只是自动打开的判据之一：他显式关过就由 `isSharedSession` 拦住。
 * 被 `heard-reject:` 隐藏的也算证据（隐藏的是内容，不该连「接过桥」一起忘）。
 * 系统级 `shared-session-unlock:YYYY-MM-DD` 现在只是历史遗留标记，遇到它不再重置。
 * @param {Array<any>} [events]
 * @returns {boolean}
 */
export function isSharedLatched(events = []) {
  if (!Array.isArray(events) || events.length === 0) return false
  for (const e of events) {
    if (e?.type === 'heard' && String(e?.via ?? '').trim() === 'qq') return true
  }
  return false
}

/**
 * 他的配置里有没有桥——只看键，不读盘：配了投递口、认过会话、给过 owner 名单或建会话目录，都算。
 * @param {Record<string, any> | null | undefined} config
 * @returns {boolean}
 */
function bridgeConfigured(config) {
  const b = config?.bridge
  if (!b || typeof b !== 'object') return false
  if (Number(b.port) > 0) return true
  if (b.claim === true) return true
  if (Array.isArray(b.ownerIds) && b.ownerIds.length > 0) return true
  if (Array.isArray(b.dirs) && b.dirs.length > 0) return true
  return false
}

/**
 * 群聊场景隐私保护开着没有。
 *
 * 三态（2026-12-04，用户 m01166 / m01171）：`false` 就是关——他关过就听他的，不再自动打开；
 * `true` 就是开；**没配过（`undefined`）按自动**：配了桥、或这机器真收到过桥来信，就算开。
 * 自动那一支是为了让接上桥的人不必先去设置页点一下——他本来就在多人场景里了。
 *
 * @param {Record<string, any> | null | undefined} config
 * @param {Array<any>} [events]
 * @returns {boolean}
 */
export function isSharedSession(config, events = []) {
  const v = config?.privacy?.sharedSession
  if (v === false) return false
  if (v === true) return true
  if (bridgeConfigured(config)) return true
  return isSharedLatched(events)
}

/**
 * 这一轮到底藏不藏——`isSharedSession` 只是「这场鱼会不会进群」，这里还要看本轮场次。
 *
 * 保守档（`hideOnlyInGroup` 没开，默认）不分场次一律藏；开了就只在群聊轮藏。
 * @param {Record<string, any> | null | undefined} config
 * @param {Array<any>} [events]
 * @param {string} [scene]
 * @returns {boolean}
 */
export function sharedNow(config, events = [], scene = '') {
  if (!isSharedSession(config, events)) return false
  // 2026-12-18（审计 G20-01）：hideOnlyInGroup 时只对明确私聊/书房放行。
  // 未知场次（空串、channels 丢失/损坏）以前被 normalizeScene 折成 desk 放行，
  // 等于把「不知道在哪」当成私聊。现在 fail-closed：只有明确 private/desk 不藏。
  if (config?.privacy?.hideOnlyInGroup === true) {
    const s = explicitScene(scene)
    return s !== 'private' && s !== 'desk'
  }
  return true
}

/**
 * 最近一轮的场次（会话 id → 场次），5 分钟有效。
 *
 * 为什么要这张表：工具调用时只有 `exec` 和会话 id，拿不到「这句是从群里来的还是私聊」。
 * 桥投消息时由 `lib/hear.js` 记一笔，工具这边只读；过期的按没有处理，退回房间登记的场次。
 * @type {Map<string, { scene: string, at: number }>}
 */
const RECENT_SCENE = new Map()
const RECENT_SCENE_TTL_MS = 5 * 60_000
const RECENT_SCENE_MAX = 200
/**
 * 会话 id 的规范形状：宿主、桥、房间登记处有时带 `session-` 前缀，有时不带。
 * 比对前统一去掉（与 lib/claim.js 同一条规矩，2026-12-07，审查报告 P0-1）。
 */
const bareSid = trimmedSessionId
/** 最近一次记下的 (会话, 场次)，给拿不到会话 id 的调用点（身份文档重写这类）当依照。 */
let LAST = /** @type {{ scene: string, at: number }} */ ({ scene: '', at: 0 })

/** 只认明确写出的场次；空串/坏值返回空串（2026-12-18，审计 G20-01）。 */
function explicitScene(scene) {
  const s = String(scene ?? '').trim().toLowerCase()
  return SCENES.includes(s) ? s : ''
}

/**
 * 记下这条会话最近一轮是什么场次（只认 SCENES 里的值，空/坏值忽略）。
 *
 * 2026-12-18（审计 G20-01）：desk 也照记——它是明确知道的场次，
 * 若折成空串，调用方会以为「不知道在哪」而把书房轮也收紧。
 * @param {string} [sessionId]
 * @param {string} [scene]
 */
export function noteScene(sessionId, scene) {
  const sid = bareSid(sessionId)
  const s = explicitScene(scene)
  if (!sid || !s) return
  RECENT_SCENE.set(sid, { scene: s, at: Date.now() })
  LAST = { scene: s, at: Date.now() }
  if (RECENT_SCENE.size > RECENT_SCENE_MAX) {
    const oldest = [...RECENT_SCENE.entries()].sort((a, b) => a[1].at - b[1].at)[0]
    if (oldest) RECENT_SCENE.delete(oldest[0])
  }
}

/**
 * 最近那一轮的场次，5 分钟内有效，没有就返回空串。
 *
 * 给「拿不到会话 id 但要按场次决定」的地方用——身份文档是**重写一份盘上的文件**，
 * 它不知道是谁刚说了话，只能跟着最近这条消息走。
 * @returns {string}
 */
export function currentScene() {
  return Date.now() - LAST.at <= RECENT_SCENE_TTL_MS ? LAST.scene : ''
}

/**
 * 这条会话这一轮是什么场次：先看最近的记录，再看 `channels.json` 里这间房登记的场次。
 * 两处都没有就返回空串（书房那条会话就是这种，桥可能拿它当私聊也可能当群聊，只能按保守档算）。
 * @param {string | null | undefined} root
 * @param {string | null | undefined} sessionId
 * @returns {string}
 */
export function sceneOf(root, sessionId) {
  const sid = bareSid(sessionId)
  if (!sid) return ''
  const hit = RECENT_SCENE.get(sid)
  if (hit && Date.now() - hit.at <= RECENT_SCENE_TTL_MS) return hit.scene
  if (!root) return ''
  try {
    const raw = readFileSync(join(root, 'channels.json'), 'utf8')
    const parsed = raw ? JSON.parse(raw) : []
    // channels.js 落盘的是 `{ version, list }`，不是裸数组（2026-12-07，审查报告 P0-1）。
    // 2026-12-20（issue #271）：改走统一解析入口，没有 key 的行不再被当作有效房间。
    const list = parseChannelLedger(parsed)?.rows ?? []
    const row = list.find((r) => bareSid(r?.sessionId) === sid) ?? null
    // 2026-12-18（审计 G20-01）：登记表里没有这间房、或场景字段坏了，
    // 不能当成书房（desk）——那是明确知道的场次；未知就返回空串。
    return explicitScene(row?.scene)
  } catch {
    return ''
  }
}

/**
 * 自醒投递前，确认这一轮确实落在主人的书房会话，并记一次书房场次。
 *
 * 2026-12-30（issue #304）：定时/主动醒来没有 user/message 事件，turns.js 不会
 * 调 noteScene；共用会话且 hideOnlyInGroup 开着时，5 分钟后场次过期，sceneOf 返回
 * 空串，sharedNow 按未知场次 fail-closed，连 her_shelf 都被拒。这里只认 home.json
 * 当前登记的主人会话；channels.json 里登记过的房间（群聊/客访）和最近一轮明确
 * 来自群聊的会话都不算书房——宁可继续收紧，也不扩大放行范围。
 * @param {string | null | undefined} root
 * @param {string | null | undefined} sessionId
 * @returns {boolean} 是否记成了书房
 */
export function noteWakeDesk(root, sessionId) {
  const sid = bareSid(sessionId)
  if (!root || !sid) return false
  try {
    const raw = readFileSync(join(root, 'home.json'), 'utf8')
    const home = raw ? JSON.parse(raw) : null
    if (!home || typeof home !== 'object') return false
    if (String(home.status ?? '') === 'archived') return false
    if (bareSid(home.sessionId) !== sid) return false
  } catch {
    return false
  }
  let rows = []
  try {
    const raw = readFileSync(join(root, 'channels.json'), 'utf8')
    const ledger = parseChannelLedger(JSON.parse(raw))
    if (!ledger || ledger.malformed) return false
    rows = ledger.rows
  } catch (err) {
    if (/** @type {any} */ (err)?.code !== 'ENOENT') return false
  }
  if (rows.some((r) => bareSid(r.sessionId) === sid)) return false
  const hit = RECENT_SCENE.get(sid)
  if (hit && Date.now() - hit.at <= RECENT_SCENE_TTL_MS && hit.scene === 'group') return false
  noteScene(sid, 'desk')
  return true
}

/**
 * 这一轮该按哪种受众算（给工具侧的 `verdict`）。
 *
 * 不藏 → 全放行（`ownerOnly: true`）。
 * 藏、且是保守档 → 直接收紧，**不问桥**，他一个人用没有桥时也不会有东西漏出去。
 * 藏、但开了「只在群里有人时藏」→ 问一句 `dsh-fish/audience`，桥答得出来就照答，答不出按收紧。
 * @param {any} ctx
 * @param {any} exec
 * @param {string} tool
 * @param {{ config?: any, events?: any[], scene?: string, root?: string }} [where]
 * @returns {{ ownerOnly: boolean, room: string }}
 */
export function audienceVerdict(ctx, exec, tool, where = {}) {
  const scene = where.scene ?? sceneOf(where.root, exec?.agent?.session?.id ?? exec?.agent?.session?.header?.id ?? exec?.session?.id ?? exec?.session?.header?.id ?? exec?.sessionId)
  if (!sharedNow(where.config, where.events ?? [], scene)) return { ownerOnly: true, room: '' }
  if (where.config?.privacy?.hideOnlyInGroup !== true) return { ownerOnly: false, room: '' }
  return askAudience(ctx, exec, tool)
}

/**
 * 同步版：这摊数据现在是不是处在「会藏」的模式（不给场次，按保守档算）。
 *
 * 只给离不了异步的地方用（启动时决定东西起不起）。判据与 `isSharedSession` 一致，
 * 区别是不吃 events 数组、直接读盘。**显式关了就一定返回 false**（2026-12-04，能关得掉）。
 *
 * 每一轮都会问它一次。以前每次都把整份事件流读一遍（两万条时一次十来毫秒，还占着整个进程），
 * 现在本进程接着追加时只看新增的几条；没有追加证据时回盘确认，见 `latchedOnDisk`。
 * @param {string | null | undefined} root
 * @returns {boolean}
 */
export function isSharedSessionSync(root) {
  if (!root) return false
  const p = paths(root)
  try {
    const rawCfg = readFileSync(p.config, 'utf8')
    const cfg = rawCfg ? JSON.parse(rawCfg) : null
    if (cfg?.privacy?.sharedSession === false) return false
    if (cfg?.privacy?.sharedSession === true) return true
    if (bridgeConfigured(cfg)) return true
  } catch {
    /* config 不存在或损坏：往下按「没配过」算，看事件流证据 */
  }
  return latchedOnDisk(root, p.events)
}

/**
 * 事件对象 → 读到它为止，盘上有没有桥来信（2026-12-30）。
 *
 * 键是对象本身：`store` 的缓存只在「盘上就是上次那份、后面加了我们自己写的一行」时
 * 才沿用旧对象，整份重读（手改、还原、截短、换文件、别的进程写过）会全部换成新对象，
 * 这里自然就查不到，回盘重看。
 * @type {WeakMap<object, boolean>}
 */
const latchedUpTo = new WeakMap()

/**
 * @param {string} root
 * @param {string} file
 * @returns {boolean}
 */
function latchedOnDisk(root, file) {
  const events = peekEvents(root)
  if (events?.length) {
    const last = events[events.length - 1]
    for (let i = events.length - 1; i >= 0; i--) {
      const known = latchedUpTo.get(events[i])
      if (known === undefined) continue
      // 长度没涨时，Windows 同一时钟刻度内的等长覆盖连 ctime 都不会变。
      // 只在确有本进程追加的新行时沿用上次的判断。
      if (i === events.length - 1) break
      // 有过来信就一直有；没有过，就只看后来加的那几条。提到 qq 的不在这里猜，交给下面整份重看。
      if (known || !events.slice(i + 1).some((e) => JSON.stringify(e).includes('"qq"'))) {
        latchedUpTo.set(last, known)
        return known
      }
      break
    }
    const found = scanLatched(file)
    latchedUpTo.set(last, found)
    return found
  }
  return scanLatched(file)
}

/**
 * 从头到尾读一遍事件流，看有没有桥来信。
 * @param {string} file
 * @returns {boolean}
 */
function scanLatched(file) {
  try {
    const rawEv = readFileSync(file, 'utf8')
    if (!rawEv || !rawEv.includes('"qq"')) return false
    const events = []
    for (const line of rawEv.split('\n')) {
      const s = line.trim()
      if (!s || !s.includes('"heard"')) continue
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
