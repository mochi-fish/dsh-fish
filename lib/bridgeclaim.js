/**
 * bridgeclaim.js —— 桥显式认领（1.1.1，用户 m03155 / m03165）
 *
 * 为什么要有：市面上的 QQ / OneBot 桥大多自己建会话、自己 followup，cwd 不在
 * `~/.dsh-fish/home`，也不一定走宿主 `prompt()`；1.0.9 的「第一封外面来的信」那条
 * 自动路看不见它们，身份段就永远挂不上。这里给桥一个**显式点名**的口子：
 * `POST /claim { sessionId }`，不猜来源、不靠 cwd 当身份。
 *
 * 四道闸门（少一道都不行）：
 *   ① `bridge.claim` 默认关，开了才认；
 *   ② 必须带 `bridge.token`（与 /claim、/release 同一个 claimGate；`/say` 按
 *      `docs/桥接契约.md` 是本地回环投递口，不校验 token，只靠回环 + Host/浏览器守卫）；
 *   ③ 会话必须是**活着**的 agent，且创建不超过 10 分钟（`CLAIM_MAX_AGE_MS`）；
 *   ④ 群房 / 已在册的她的会话都不走这条路。
 *
 * 认领是**双向**的：`/release` 把 id 从台账里摘掉、拆掉身份段；但 `ctx.tools.restrict`
 * 收窄下去的工具面没法在同一个 agent 上还原（宿主没有「放宽」的口子），所以 release
 * 只保证「以后不再按她对待」，要连工具面一起恢复得让那条会话重开。这一点在文档里
 * 写清，不假装能热还原。
 */

import { closeSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { agentFor, equipClaimed, forgetClaimed, isRetiredSession, wasClaimed } from './claim.js'
import { forgetHerSession, isHerSessionId } from './restrict.js'
import { detachOutside } from './identity.js'
import { trimmedSessionId } from './sid.js'
import { isChannelSession } from './channels.js'
import { retryRenameSync } from './rename.js'
import { stripBom } from './store.js'
import { logLine } from './log.js'

/** 会话创建后多久内还接受认领。桥在会话刚建好时点名，超时说明是旧窗口。 */
export const CLAIM_MAX_AGE_MS = 10 * 60_000

const SID_RE = /^[A-Za-z0-9_-]{8,}$/

export function bridgeRecordFile(root) {
  return join(root, 'bridge.json')
}

/** 认领时读坏了仍当空。启动时要区分「还没建账」和「这份账读不出来」。 */
export function readBridgeRecord(root, { strict = false } = {}) {
  try {
    const sessions = JSON.parse(stripBom(readFileSync(bridgeRecordFile(root), 'utf8')))?.sessions
    if (!sessions || typeof sessions !== 'object' || Array.isArray(sessions)) throw new Error('桥会话台账格式错误')
    return { version: 1, sessions: { ...sessions } }
  } catch (err) {
    if (strict && err?.code !== 'ENOENT') throw err
    return { version: 1, sessions: {} }
  }
}

function writeFailed(root, why) {
  // 2026-12-18（G20-15）：写失败以前被 catch 静默吞掉，认领看起来成功、重启后却查无此
  // 会话；这里至少留一条 warn 日志，并把失败交给调用方在回执里带出去。
  logLine('warn', [`桥台账 bridge.json 没写成：${why}`], root)
  return { ok: false, why }
}

function writeBridgeRecord(root, record) {
  try {
    const file = bridgeRecordFile(root)
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
    writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, 'utf8')
    retryRenameSync(tmp, file)
    return { ok: true }
  } catch (e) {
    return writeFailed(root, e?.message ?? String(e))
  }
}

// 2026-12-18（G20-15）：bridge.json 的读改写要串行。自动认领、/claim、/release 都走
// noteClaim；它们可能来自不同进程（或同一进程里交错的事件），没有锁时后写会覆盖先写，
// 丢掉的认领/释放记录在重启后会改变会话身份判定。临界区只有一次读+写，用同步锁文件 +
// Atomics.wait 等待，保住 recordBridgeClaim 的同步返回契约（turns.js 事件回调与既有测试依赖它）。
const sleepCell = new Int32Array(new SharedArrayBuffer(4))
const LOCK_WAIT_MS = 2000
const LOCK_STALE_MS = 10_000

function sleepSync(ms) {
  Atomics.wait(sleepCell, 0, 0, ms)
}

/**
 * 2026-12-19 工作流优化：把锁用到的 fs/时钟操作作为可选参数，测试能注入 EPERM/EACCES/EBUSY
 * 故障而不用真的抢不到锁；生产调用保持默认，行为不变。
 */
export function withBridgeLock(root, fn, {
  open = openSync,
  close = closeSync,
  stat = statSync,
  unlink = unlinkSync,
  now = Date.now,
  sleep = sleepSync,
  waitMs = LOCK_WAIT_MS,
  staleMs = LOCK_STALE_MS,
} = {}) {
  const lock = `${bridgeRecordFile(root)}.lock`
  const start = now()
  let fd = -1
  while (fd < 0) {
    try {
      fd = open(lock, 'wx')
    } catch (e) {
      // Windows 上锁文件刚被另一个进程释放/删除时，openSync(lock, 'wx') 会偶发报
      // EPERM/EACCES/EBUSY 而不是 EEXIST/ENOENT（文件处于删除挂起态）；这些和
      // EEXIST 一样是「锁这一下没拿到」，继续等到超时，不能立即当成写失败丢掉记录。
      const code = String(e?.code ?? '')
      if (code !== 'EEXIST' && code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY') {
        return writeFailed(root, `建不了写锁：${e?.message ?? e}`)
      }
      // 进程被强杀时锁文件会留下：超过 LOCK_STALE_MS 没动过就当过期锁清掉，避免永久卡住。
      try {
        if (now() - stat(lock).mtimeMs > staleMs) { unlink(lock); continue }
      } catch { /* 锁刚被释放/清掉，直接重试 */ }
      if (now() - start >= waitMs) {
        const why = code === 'EEXIST' ? '等 bridge.json 写锁超时' : `建不了写锁：${e?.message ?? e}`
        return writeFailed(root, why)
      }
      sleep(10)
    }
  }
  try {
    return fn()
  } finally {
    try { close(fd) } catch { /* 关不上不影响后面的解锁 */ }
    try { unlink(lock) } catch { /* 锁已被当过期锁清掉也没关系 */ }
  }
}

function noteClaim(root, sid, patch) {
  return withBridgeLock(root, () => {
    const rec = readBridgeRecord(root)
    const prev = rec.sessions[sid] ?? {}
    rec.sessions[sid] = { ...prev, ...patch }
    // 只留最近 500 条，防一个坏桥每天刷爆文件。
    const keys = Object.keys(rec.sessions)
    if (keys.length > 500) {
      keys.sort((a, b) => Number(rec.sessions[a]?.claimedAt ?? 0) - Number(rec.sessions[b]?.claimedAt ?? 0))
      for (const k of keys.slice(0, keys.length - 500)) delete rec.sessions[k]
    }
    return writeBridgeRecord(root, rec)
  })
}

/**
 * 自动认领（第一封桥来信）也留一笔：重启后要知道这条会话是桥的。
 * `via` 记的是当时认领它的 kind，只作账，不当权限用。
 */
export function recordBridgeClaim({ root = '', sessionId = '', via = '', at = Date.now() } = {}) {
  const sid = sidOf(sessionId)
  if (!sid) return false
  const kind = String(via ?? '')
  // 2026-12-06（issue #213）：kind 单独存一份，`via` 只记「从哪条路进来的」。
  // /claim 那条路说不出 kind，via 写的是 'claim'；以前重启时把 via 当 kind 灌回去，
  // 桥用 kind=user 投进来的话就全被挡在门外（只放行 kind='claim' 的、根本不会出现的信）。
  // `releasedAt: 0` 是「这次重新认领了」：/release 留下的那笔作废，下次重启它又是她的。
  return noteClaim(root, sid, { claimedAt: Number(at) || Date.now(), via: kind, kind, releasedAt: 0 }).ok
}

/** bridge.json 里记着「是桥的」那些会话（启动时灌回 claim.js，连认领它的 kind 一起）。 */
export function bridgeSessions(root, options) {
  const sessions = readBridgeRecord(root, options).sessions
  const out = []
  for (const [sessionId, rec] of Object.entries(sessions)) {
    // 2026-12-06（issue #213）：/release 过的别再灌回来。释放只写一笔 releasedAt，
    // 重启时照灌就等于「释放没发生过」——她说话、工具面全按有主的人算。
    if (Number(rec?.releasedAt) > 0) continue
    // 2026-12-16（G20-16）：重启后灌回前先剔掉 retired（重开一局留下的旧会话），
    // 否则 bridge.json 里的旧 id 会让退役会话继续按她的房间算。
    if (isRetiredSession(sessionId)) continue
    // 老记录没有 kind 字段：自动认领那条路的 via 就是真 kind；/claim 的 'claim' 不是，
    // 按「不限 kind」处理（点名这件事本身担保）。
    const via = String(rec?.via ?? '')
    const kind = rec?.kind !== undefined ? String(rec.kind ?? '') : (via === 'claim' ? '' : via)
    out.push({ sessionId, kind })
  }
  return out
}

function createdAtOf(agent) {
  const header = agent?.session?.header ?? agent?.session ?? {}
  const n = Number(header?.createdAt ?? 0)
  return Number.isFinite(n) && n > 0 ? n : 0
}

function sidOf(sessionId) {
  return trimmedSessionId(sessionId)
}

/**
 * 点名认领一条桥自建的会话。
 *
 * @param {{ root?: string, sessionId?: string, herDir?: string, now?: number, log?: (msg: string) => void }} [opts]
 * @returns {{ ok: boolean, code: string, sessionId: string, why?: string }}
 *   code: ok / already / unknown_session / not_live / too_old / refused / not_waiting
 */
export async function claimBridgeSession({ root = '', sessionId = '', herDir = '', now = Date.now(), log } = {}) {
  const sid = sidOf(sessionId)
  if (!SID_RE.test(sid)) {
    return { ok: false, code: 'unknown_session', sessionId: sid, why: '会话 id 不像宿主给的形状' }
  }
  if (await isChannelSession(root, sid)) {
    return { ok: false, code: 'refused', sessionId: sid, why: '群房不归 /claim 管' }
  }
  if (isHerSessionId(sid, herDir)) {
    return { ok: true, code: 'already', sessionId: sid }
  }
  const agent = agentFor(sid)
  if (!agent) {
    return { ok: false, code: 'not_live', sessionId: sid, why: '这条会话不在这一趟里（插件启动前建的，或已经关了）' }
  }
  const born = createdAtOf(agent)
  if (born && now - born > CLAIM_MAX_AGE_MS) {
    return { ok: false, code: 'too_old', sessionId: sid, why: '这条会话建好太久了，桥应该在刚建好时认领' }
  }
  const ran = equipClaimed(sid)
  if (!ran) {
    return { ok: false, code: 'not_waiting', sessionId: sid, why: '这条会话没有可认领的装备（可能本来就是她，或宿主先于插件建了它）' }
  }
  const good = isHerSessionId(sid, herDir)
  // /claim 说不出 kind（点名本身担保），所以 kind 存空＝不限；via 只记这条路。
  const saved = noteClaim(root, sid, { claimedAt: now, via: 'claim', kind: '', cwd: String(agent?.session?.header?.cwd ?? ''), releasedAt: 0 })
  log?.(`[dsh-fish] 桥点名认领了一条会话：${sid}${born ? '' : '（没有 createdAt，按新会话处理）'}`, 'debug')
  const warn = saved.ok ? {} : { saved: false, warning: saved.why }
  return good
    ? { ok: true, code: 'ok', sessionId: sid, ...warn }
    : { ok: false, code: 'refused', sessionId: sid, why: '认领跑完了，但台账里还是没有这条会话', ...warn }
}

/**
 * 撤回一次显式认领。群房不归这条路（群房有自己的台账），返回 refused。
 * 工具面在这个 agent 上收不回来，只能保证以后不再按她对待——文档写清。
 */
export async function releaseBridgeSession({ root = '', sessionId = '', herDir = '', now = Date.now() } = {}) {
  const sid = sidOf(sessionId)
  if (!SID_RE.test(sid)) return { ok: false, code: 'unknown_session', sessionId: sid }
  if (await isChannelSession(root, sid)) {
    return { ok: false, code: 'refused', sessionId: sid, why: '群房不归 /release 管' }
  }
  const known = isHerSessionId(sid, herDir) || wasClaimed(sid)
  const agent = agentFor(sid)
  forgetHerSession(sid, herDir)
  forgetClaimed(sid)
  let removed = 0
  if (agent) {
    try { removed = detachOutside(agent).removed ?? 0 } catch { /* 已经拆过就算了 */ }
  }
  const saved = noteClaim(root, sid, { releasedAt: now })
  if (!known) return { ok: false, code: 'unknown_session', sessionId: sid }
  return { ok: true, code: 'ok', sessionId: sid, removed, ...(saved.ok ? {} : { saved: false, warning: saved.why }) }
}
