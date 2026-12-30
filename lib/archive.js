/**
 * 原文档案：只读旁路，记发生过什么，不记判断、不进身份段。
 *
 * 为什么单独一层：events.jsonl 是判断的证据，不是逐轮全文；她想回看「那天
 * 具体怎么说的、做了什么」时，不能靠判断条目反推。档案只追加、只读查询，
 * 不写回 events，也不参与 deriveSelf。
 *
 * 边界：默认关；群聊默认不记；凭据写入前先抹；单条 frame 不超过 20k 字；
 * 查询工具只回原文，不自动注入上下文。旧会话回填是一次性的，不跟实时写抢。
 */

import fs from 'node:fs'
import { promises as fsp } from 'node:fs'
import { hostname } from 'node:os'
import { join, dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { appendJsonLine, mutateJson, paths, readEvents, readJson, rootDir, writeAtomic } from './store.js'
import { cleanText as scrubUnicode, clipLine, clipText } from './clip.js'
import { redactSensitive } from './guard.js'
import { isWorkList } from './doing.js'
import { loadConfig } from './settings.js'
import { logLine } from './log.js'
import { checkCaller, withFileLock } from './tenant.js'
import { isRetiredSession } from './claim.js'
import { isHerSessionId } from './restrict.js'
import { readChannels } from './channels.js'
import { noteRegisteredTool, forgetRegisteredTool } from './toolreg.js'
import { defineTool } from './tool.js'
import { withUseDuringRegistration } from './use.js'
import { resolveArchiveProvider } from './archive-provider.js'
import { buildAggregateRequest, buildExpandRequest, buildSearchRequest, formatExpandedMessages, normalizeSearchResponse, remoteRolePlan, renderRemoteAggregate, TRILLION_MAX_CONVERSATIONS, TRILLION_ROOMS_NOTICE } from './trillion-history.js'
import { makeTrillionClient, readTrillionEndpoint, TrillionError } from './trillion-client.js'
import { deriveSelf } from './derive.js'
import { readNotes, noteRef } from './note.js'
import { fillOwner, slotNameOf } from './pronoun.js'
import { audienceVerdict, isSharedSession, sceneOf as sharedSceneOf } from './shared.js'
import { bareSessionId, sameSessionId, trimmedSessionId } from './sid.js'
import { localDateKey } from './daykey.js'

// 实时结账和导入旧会话用同一条边界。查阅不算动手。
const PASSIVE_TOOLS = new Set([
  'read', 'grep', 'glob', 'list', 'search', 'read_image', 'web_search', 'web_fetch',
  'her_recall', 'her_archive', 'her_stance', 'her_soul', 'her_diary', 'her_people', 'her_work', 'state', 'usage', 'status',
])

export function isArchiveAction(name, args) {
  return !PASSIVE_TOOLS.has(name) && !isWorkList(name, args)
}

// 宿主的 isError:false 只说明调用正常返回。空稿保存失败时，
// tools/result 里有 value.ok:false，写进旧会话的 tool/result 却只剩 isError:false。
export function archiveToolStatus(result) {
  if (result?.isError === true || result?.message?.isError === true || result?.ok === false || result?.value?.ok === false) return false
  if (result?.value?.queued === true) return null
  return result?.ok === true || result?.value?.ok === true ? true : null
}

export const ARCHIVE_LIMIT = 20000
export const FRAME_VERSION = 2
export const INDEX_VERSION = 5
const QUERY_DEFAULT = 3
// 默认仍然只摆 3 条：多摆会稀释最相关的那几条，也吃她的上下文。
// 只有她在问题里明确想多看（例如「把那天说的都翻出来」）时才让她自己把
// limit 给到 10；再往上没有收益，反而变成一次倾倒。（2026-12-09，用户 m03629）
const QUERY_MAX = 10
const QUERY_BUDGET = 2000
const INDEX_FLUSH_MS = 1000
const INDEX_PENDING_MAX = 500
// 帧缓存按文件 mtime+size 做键，只留最近 30 秒读过的文件：一次 5 万帧的查询
// 会把约 485MB 解析结果留在内存里，不设期限就一直不释放（2026-12-08，用户 m00526）。
const FRAME_CACHE_MS = 30000
// 检索窗口照 trillion 的取舍：一整轮可能很长，关键词只在其中一段。
// 存储仍是整轮 frame，窗口只活在查询期，不改档案格式。
const WINDOW_CHARS = 800
const WINDOW_OVERLAP = 120
const EXCERPT_CHARS = 520
const AROUND_CHARS = 160
const MIN_COVERAGE = 0.3
// 一次查询最多读多少帧。5 万帧全量读要 0.7–1.3 秒，而且把整库原文解析进内存；
// 按时间倒序取最近的 2 万帧，约等于最近四个月，先保证「最近的事」不被拖慢。
// 真要看更早的，用 days 缩小窗口或显式 scanLimit。（2026-12-08，审计）
const SEARCH_SCAN_MAX = 20000

let archiveCtx = null
let archiveRoot = ''
let archiveHandle = null
let indexCache = null
const frameCache = new Map()

function nowMs() {
  return Date.now()
}

function dayKey(ts) {
  return localDateKey(Number(ts) || nowMs())
}

function safeSession(sessionId) {
  return String(sessionId || 'unknown').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)
}

// 宿主 id 可能带 `session-` 前缀，档案里两种形态都可能有（实时/导入、老数据）。
// 比对房间身份、生成去重键都走 lib/sid.js 的同一个入口（审计 G33 O-06）。
const sameSessionKey = bareSessionId

function dayStartMs(value) {
  const s = String(value || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN
  const t = new Date(`${s}T00:00:00`).getTime()
  return Number.isFinite(t) ? t : NaN
}

export function archivePaths(root = rootDir()) {
  const dir = join(root, 'archive')
  return {
    dir,
    frames: join(dir, 'frames'),
    index: join(dir, 'index.json'),
    pending: join(dir, 'index-pending.jsonl'),
    state: join(dir, 'state.json'),
    seq: join(dir, 'seq.json'),
    batches: join(dir, 'batches.json'),
    // 旧房的名字只存在档案这边：归档房在宿主里可能已经改不了，也不能保证
    // 两边叫法一致；检索结果、房间表、交接页读的都是这里。（2026-12-09，用户 m03783）
    rooms: join(dir, 'rooms.json'),
    metrics: join(dir, 'metrics.jsonl'),
    // 没落档的轮只记「什么时候、哪个会话、为什么」，不存原文。
    // 用来区分「这轮没内容」和「该写却没写进去」——后者以前完全看不见。
    skips: join(dir, 'skips.jsonl'),
  }
}

/**
 * 每个会话已经用掉的 seq。单独一份 seq.json，先于帧落盘。
 *
 * 为什么不能只靠 state.json：帧写完、state 还没写时进程被杀，重启后会从旧
 * seq 继续，拿同一个编号写出第二条不同原文；索引只认第一条，第二条从此查不到。
 * 把「用掉的号」提前记下，崩了最多留下空号，不会再撞号。（2026-12-08，用户 m01919）
 */
export async function readSeqMap(root, state = null) {
  const file = archivePaths(root).seq
  const saved = await readJson(file, null).catch(() => null)
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) return saved
  // 老档案没有 seq.json：从 state.seq 迁移一次。读失败不阻塞查询，写失败下次再试。
  const st = state || (await readJson(archivePaths(root).state, null).catch(() => null))
  const map = {}
  if (st?.seq && typeof st.seq === 'object' && !Array.isArray(st.seq)) {
    for (const [sid, n] of Object.entries(st.seq)) map[sid] = Number(n) || 0
  }
  if (Object.keys(map).length) {
    try {
      await ensureDir(file)
      await writeAtomic(file, JSON.stringify(map, null, 2))
    } catch {
      // 迁移失败不阻塞：本次仍用 state 的值，下一次写帧会再补。
    }
  }
  return map
}

async function writeSeqMap(root, map) {
  const file = archivePaths(root).seq
  await ensureDir(file)
  await writeAtomic(file, JSON.stringify(map, null, 2))
}

// 这些原因才是「本来该记、却没记成」。关着、群聊不记、空内容、重复导入
// 都是预期行为，写进 skips 只会把真正的漏记淹掉。
const SKIP_REASONS = new Set(['busy', 'stopped', 'sealed', 'writer', 'provider', 'locked', 'seq'])

/**
 * 记一轮「没落档」。只写元信息，不写正文，绝不伪造空帧。
 *
 * 为什么单开文件而不进 events：它不是她经历过的事，是我们这边的失败日志；
 * events 只追加、只由业务写，混进去会污染判断与检索。文件坏了按没有处理。
 */
export async function noteArchiveSkip(root, { sessionId = '', ts = nowMs(), reason = '' } = {}) {
  const why = String(reason || '')
  if (!SKIP_REASONS.has(why)) return
  const { config } = await loadConfig(root).catch(() => ({ config: null }))
  if (config?.archive?.enabled !== true) return
  const file = archivePaths(root).skips
  try {
    await ensureDir(file)
    await appendJsonLine(file, JSON.stringify({
      ts: Number(ts) || nowMs(),
      sessionId: String(sessionId || '').slice(0, 80),
      reason: why,
    }), root)
  } catch {
    // 连失败日志都写不进去时不能再抛：调用方是回合结算，不能因此把回复丢掉。
  }
}

/** 近 N 天没落档的轮，按原因计数。给设置页和 doctor 用，只读。 */
export async function readSkips(root, { days = 7, now = nowMs() } = {}) {
  const file = archivePaths(root).skips
  let raw = ''
  try {
    raw = await fsp.readFile(file, 'utf8')
  } catch {
    return { total: 0, byReason: {}, rows: [] }
  }
  const since = Number(now) - Math.max(0, Math.min(3650, Number(days) || 7)) * 86400000
  const rows = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const r = JSON.parse(line)
      if ((Number(r?.ts) || 0) >= since) rows.push(r)
    } catch {
      // 坏行跳过：这是旁路日志，不值得为它报错。
    }
  }
  const byReason = {}
  for (const r of rows) {
    const k = String(r.reason || '?')
    byReason[k] = (byReason[k] || 0) + 1
  }
  return { total: rows.length, byReason, rows: rows.slice(-50) }
}

export async function readBatches(root = rootDir()) {
  const map = await readJson(archivePaths(root).batches, {}).catch(() => ({}))
  return map && typeof map === 'object' && !Array.isArray(map) ? map : {}
}

/**
 * 档案自己的黑匣子：只记事件名、耗时、数量/错误码，不记原文、不记查询词。
 * 写失败就吞掉——观测不能反过来影响写档。
 */
export async function noteArchiveMetric(root, event, fields = {}) {
  try {
    const row = { at: nowMs(), event: String(event || 'event').slice(0, 40), ...fields }
    const file = archivePaths(root).metrics
    await ensureDir(file)
    await appendJsonLine(file, JSON.stringify(row), root)
  } catch {
    // 观测失败不阻塞档案。
  }
}

export async function readArchiveMetrics(root, { limit = 200 } = {}) {
  const file = archivePaths(root).metrics
  let lines = []
  try {
    lines = (await fsp.readFile(file, 'utf8')).split(/\r?\n/).filter(Boolean)
  } catch {
    return { total: 0, last: null, counts: {} }
  }
  const rows = []
  for (const line of lines.slice(-Math.max(1, Number(limit) || 200))) {
    try { rows.push(JSON.parse(line)) } catch { /* 坏行跳过 */ }
  }
  const counts = {}
  for (const r of rows) counts[r.event] = (Number(counts[r.event]) || 0) + 1
  return { total: lines.length, last: rows[rows.length - 1] || null, counts }
}

/**
 * 导入批次只写元数据，不碰 frame 原文：frame 一旦落盘就不再改。
 * 批次状态丢了就按「未知」显示，不猜成功。
 */
export async function setBatchStatus(root, batchId, patch = {}) {
  const id = String(batchId || '')
  if (!id) return null
  const next = await mutateJson(archivePaths(root).batches, async () => {
    const body = await readJson(archivePaths(root).batches, {})
    const map = body && typeof body === 'object' && !Array.isArray(body) ? body : {}
    const prev = map[id] && typeof map[id] === 'object' ? map[id] : {}
    map[id] = { ...prev, ...patch, id, at: nowMs() }
    await ensureDir(archivePaths(root).batches)
    await writeAtomic(archivePaths(root).batches, JSON.stringify(map, null, 2))
    return map
  })
  return next
}

export function archiveLockPath(root = rootDir()) {
  return join(archivePaths(root).dir, '.lock')
}

// 进程级 writer 锁：同一份数据目录只能有一个实例写，其他实例只读。
// 和 archiveLockPath（一次追加/重建的短锁）不同，这把锁活到进程退出。
export function archiveWriterPath(root = rootDir()) {
  return join(archivePaths(root).dir, 'writer.lock')
}

let archiveWriter = null
let archiveWriterPromise = null
let writerRetryAt = 0

function pidAlive(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) return false
  try {
    process.kill(n, 0)
    return true
  } catch (err) {
    // EPERM = 进程存在但没权限；ESRCH = 真没了。
    return err && err.code === 'EPERM'
  }
}

function writerBody(role) {
  return {
    pid: process.pid,
    host: hostname(),
    role: String(role || 'plugin'),
    startedAt: nowMs(),
  }
}

async function tryTakeWriter(root, role) {
  const file = archiveWriterPath(root)
  await ensureDir(file)
  const body = writerBody(role)
  try {
    const fd = fs.openSync(file, 'wx')
    try {
      fs.writeFileSync(fd, JSON.stringify(body, null, 2))
    } finally {
      fs.closeSync(fd)
    }
    return { ok: true, owner: body, reason: '' }
  } catch (err) {
    if (!err || err.code !== 'EEXIST') {
      return { ok: false, owner: null, reason: `档案写入锁打不开：${err?.code || err?.message || 'unknown'}` }
    }
    let owner = null
    try {
      owner = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      owner = null
    }
    // 同一台机器上 pid 还活着，就是另一个实例；pid 没了/文件坏了，接管。
    const sameHost = !owner?.host || owner.host === body.host
    if (owner && sameHost && Number(owner.pid) !== process.pid && pidAlive(owner.pid)) {
      return {
        ok: false,
        owner,
        reason: `另一个实例（pid ${owner.pid}）正在写这份档案；这个实例先只读。`,
      }
    }
    try {
      await writeAtomic(file, JSON.stringify(body, null, 2))
    } catch (e) {
      return { ok: false, owner: null, reason: `档案写入锁接管失败：${e?.code || e?.message || 'unknown'}` }
    }
    return { ok: true, owner: body, reason: '' }
  }
}

/**
 * 拿 writer 锁。失败不抛：档案读还能用，只是不写。
 * 第二个实例每 5 秒重试一次，第一个实例退出后能自动接管。
 */
export async function ensureArchiveWriter(root = rootDir(), role = 'plugin') {
  if (archiveWriter?.ok && archiveWriter.root === root) return archiveWriter
  if (archiveWriterPromise) return archiveWriterPromise
  if (writerRetryAt && Date.now() < writerRetryAt && archiveWriter) return archiveWriter
  archiveWriterPromise = (async () => {
    const got = await tryTakeWriter(root, role)
    archiveWriter = { ...got, root, checkedAt: Date.now() }
    writerRetryAt = got.ok ? 0 : Date.now() + 5000
    if (got.ok) {
      const release = () => {
        try {
          const cur = JSON.parse(fs.readFileSync(archiveWriterPath(root), 'utf8'))
          if (Number(cur?.pid) === process.pid) fs.rmSync(archiveWriterPath(root), { force: true })
        } catch {
          // 退出时不阻塞。
        }
      }
      process.once('exit', release)
    }
    return archiveWriter
  })()
  try {
    return await archiveWriterPromise
  } finally {
    archiveWriterPromise = null
  }
}

export function archiveWriterStatus(root = rootDir()) {
  if (archiveWriter?.root !== root) return { ok: false, reason: '还没检查档案写入锁。', owner: null }
  return { ok: archiveWriter.ok, reason: archiveWriter.reason || '', owner: archiveWriter.owner || null }
}

export function releaseArchiveWriter(root = rootDir()) {
  if (archiveWriter?.root !== root) return
  try {
    const cur = JSON.parse(fs.readFileSync(archiveWriterPath(root), 'utf8'))
    if (Number(cur?.pid) === process.pid) fs.rmSync(archiveWriterPath(root), { force: true })
  } catch {
    // 文件已经不在就算了。
  }
  archiveWriter = null
  archiveWriterPromise = null
  writerRetryAt = 0
}


/**
 * 这条调用能翻哪些原文。
 *
 * 档案是逐轮原文，群房里的一整段可能牵着别人的话；所以不能只看
 * “是不是她屋里”。书房/私聊主人可跨房，群房只认本群，私聊房只认本房；
 * 认不出归属时按本房处理，宁可少翻，不把别处的原文端过来。
 *
 * @param {string} root
 * @param {{sessionId?:string}} who checkCaller 的返回值
 * @param {object} cfg
 */
export async function archiveReadScope(root, who, cfg, { ctx = archiveCtx, exec = null, events = null } = {}) {
  const sid = String(who?.sessionId || '')
  const rooms = await readChannels(root).catch(() => [])
  const list = Array.isArray(rooms) ? rooms : []
  // 只导进来、桥没登记过的群房也要算：否则它的场景不在 channels 里，
  // 「群聊不记原文」会从这条缝里被绕过。（2026-12-09，用户 m06556）
  const archived = await roomTable(root).catch(() => [])
  const archivedRooms = Array.isArray(archived) ? archived : []
  const home = await readJson(join(root, 'home.json'), null).catch(() => null)
  const groupSessions = [...new Set([
    ...list.filter((r) => r && r.scene === 'group' && r.sessionId).map((r) => String(r.sessionId)),
    ...archivedRooms.filter((r) => r && r.scene === 'group' && r.sessionId).map((r) => String(r.sessionId)),
  ])]
  if (!sid) return { ok: true, mode: 'system', all: true, groupSessions }
  // 换下来的旧书房和现在这间同一个口径（2026-12-30）：他一直在旧窗口说话时，她在那边也得翻得到
  // 别的房。这一轮有没有外人，下面照样先问；登记成群房的不算。
  const isHome = Boolean(home) && (sameSessionId(home.sessionId, sid)
    || (sceneOf(home, null, sid) === 'desk' && !groupSessions.some((id) => sameSessionId(id, sid))))
  const evList = Array.isArray(events)
    ? events
    : (await readEvents(root).then((r) => r?.events).catch(() => [])) || []
  const shared = isSharedSession(cfg, evList)
  if (isHome || shared) {
    const callerExec = exec ?? { sessionId: sid }
    const room = list.find((r) => r && sameSessionId(r.sessionId, sid)) ||
      archivedRooms.find((r) => r && sameSessionId(r.sessionId, sid))
    const callerSid = callerExec?.agent?.session?.id ?? callerExec?.session?.id ?? callerExec?.sessionId ?? sid
    const liveScene = sharedSceneOf(root, callerSid)
    const effectiveScene = liveScene || (room?.scene === 'group' ? 'group' : '')
    const verdict = callerExec
      ? audienceVerdict(ctx, callerExec, 'her_archive', { config: cfg, events: evList, root, scene: effectiveScene })
      : { ownerOnly: true, room: '' }
    if (!verdict.ownerOnly) {
      const isGroupTurn = effectiveScene === 'group' || Boolean(verdict.room)
      const why = isGroupTurn
        ? '共用会话或群聊轮里默认不翻对话原文；只有私下在书房时再查。'
        : '当前开启了共用会话保护，且宿主未提供本轮在场受众证明，为防串场暂不展开原文档案。'
      return {
        ok: false,
        why,
        mode: 'group',
        fixed: sid,
        groupSessions,
      }
    }
    if (isHome) {
      return { ok: true, mode: 'owner', all: true, groupSessions }
    }
  }
  const room = list.find((r) => r && sameSessionId(r.sessionId, sid)) ||
    archivedRooms.find((r) => r && sameSessionId(r.sessionId, sid))
  if (room && room.scene === 'group') {
    if (cfg?.archive?.includeGroup !== true) {
      return { ok: false, why: '群房里默认不翻对话原文。', mode: 'group', fixed: sid, groupSessions }
    }
    return { ok: true, mode: 'group', fixed: sid, groupSessions }
  }
  if (room) return { ok: true, mode: 'room', fixed: sid, groupSessions }
  // 不在 home.json/channels.json 里，但 checkCaller 已确认是她的读类工具：
  // 只给本房，避免“会话 id 不在册”变成跨房通行证。
  return { ok: true, mode: 'room', fixed: sid, groupSessions }
}


/**
 * 房间标题：档案只存 sessionId，但人看的是「哪间房」。
 *
 * 标题只从 home.json / channels.json 读；不按 session id 猜、不读会话文件。
 * 旧记录没有标题时留空，渲染回退到不显示房间行。
 */
/**
 * 旧房名字：`archive/rooms.json`，按 sessionId 存。
 *
 * 为什么不改宿主会话标题：归档房在宿主里已经不在活动列表，改标题不一定生效，
 * 还会让「档案里的名字」和「宿主列表里的名字」对不上。名字只服务检索与交接，
 * 不动实时房，也不进 frame——换一台电脑把 archive/ 带走，名字跟着走。
 * 返回 `{ [sessionId]: { name, updatedAt } }`；坏文件按没有名字处理。
 */
export async function readRoomNames(root = rootDir()) {
  const raw = await readJson(archivePaths(root).rooms, null).catch(() => null)
  const src = raw && typeof raw === 'object' && raw.rooms && typeof raw.rooms === 'object' ? raw.rooms : raw
  const out = {}
  for (const [sid, value] of Object.entries(src && typeof src === 'object' ? src : {})) {
    const name = String(value && typeof value === 'object' ? value.name : value || '').replace(/[\r\n]+/g, ' ').trim()
    if (!sid || !name) continue
    out[String(sid)] = { name: [...name].slice(0, 40).join(''), updatedAt: Number(value?.updatedAt) || 0 }
  }
  return out
}

/** 改一间旧房的名字；空名字 = 恢复自动名。只写 rooms.json，不碰会话文件。 */
export async function setRoomName(root, sessionId, name) {
  const sid = String(sessionId || '').trim()
  if (!sid || sid.length > 200) throw new Error('要给出房间 id')
  const clean = [...String(name || '').replace(/[\r\n]+/g, ' ').trim()].slice(0, 40).join('')
  return withFileLock(archiveLockPath(root), async () => {
    const names = await readRoomNames(root)
    if (clean) names[sid] = { name: clean, updatedAt: nowMs() }
    else delete names[sid]
    await writeAtomic(archivePaths(root).rooms, JSON.stringify({ v: 1, rooms: names }, null, 2))
    return { ok: true, sessionId: sid, name: clean }
  }, { timeout: 5000 })
}

/** 自动房名：「书房 · 11 月 2 日」。同一场景同一天有多个房时，再补时分。 */
function autoRoomName(scene, ts) {
  const d = new Date(Number(ts) || nowMs())
  if (!Number.isFinite(d.getTime())) return `${sceneLabel(scene)} · 时间不明`
  return `${sceneLabel(scene)} · ${d.getMonth() + 1} 月 ${d.getDate()} 日`
}

/**
 * 房间表：每个旧房的帧数、最后说话时间、场景和显示名。
 *
 * 名字优先用 rooms.json 里的自定义名；没有就按「场景 · 月 日」自动生成。
 * 自动名重复时补 HH:mm，再重复补序号——房间表里不能出现两行一模一样的名字，
 * 不然「去 11 月 2 日那间房」就分不清是哪一间。（2026-12-09，用户 m03783）
 */
export async function roomTable(root = rootDir()) {
  const index = await loadIndex(root)
  const names = await readRoomNames(root).catch(() => ({}))
  // 只用 trillion 的新机器没有本地帧，但桥/家仍登记了房间；不把这份名单并进来，
  // 「旧房检索」会是空的，而 her_archive 又要求先给房间，用户就无处可选。
  // 这些房间 frames=0，只用来选房，不冒充本地有原文。（2026-12-09，真 mock 烟测）
  const existing = new Set((index.entries || []).map((e) => sameSessionKey(e.sessionId)).filter(Boolean))
  const extra = []
  const channels = await readChannels(root).catch(() => [])
  for (const c of Array.isArray(channels) ? channels : []) {
    const sid = String(c?.sessionId || '')
    if (!sid || existing.has(sameSessionKey(sid))) continue
    existing.add(sameSessionKey(sid))
    extra.push({ sessionId: sid, scene: c.scene || 'desk', ts: Date.parse(c.lastAt || c.at || '') || 0, noFrames: true })
  }
  const home = await readJson(join(root, 'home.json'), null).catch(() => null)
  if (home?.sessionId && !existing.has(sameSessionKey(home.sessionId))) {
    extra.push({ sessionId: String(home.sessionId), scene: 'desk', ts: 0, noFrames: true })
  }
  return roomsFrom({ entries: [...(index.entries || []), ...extra] }, names)
}

// 房间名与排序只由 index + 自定义名决定；检索结果按房计数时也走这一份，
// 不能另写一套，否则用户看到的房间表和「这间房还有 N 条」会对不上。
function roomsFrom(index, names) {
  const map = new Map()
  for (const e of index.entries || []) {
    const sid = String(e.sessionId || '')
    if (!sid) continue
    // 宿主 id 可能带 `session-` 前缀：同一间房的两种写法必须合成一行，
    // 否则房间表会列出两行、custom 名只认其中一行（2026-12-17，审计 G14-09）。
    const key = sameSessionKey(sid)
    const ts = Number(e.ts) || 0
    const g = map.get(key) || { sessionId: sid, variants: [], frames: 0, firstAt: ts, lastAt: 0, scene: 'unknown' }
    if (!g.variants.includes(sid)) g.variants.push(sid)
    g.frames += e.noFrames ? 0 : 1
    if (ts && (!g.firstAt || ts < g.firstAt)) g.firstAt = ts
    if (ts >= g.lastAt) {
      g.lastAt = ts
      g.scene = String(e.scene || 'unknown')
    }
    map.set(key, g)
  }
  const rows = []
  for (const g of map.values()) {
    // 展示 id 优先保留有自定义名的那个写法，否则沿用先见到的原始 id
    // （只有单个 `session-...` 写法时仍返回原 id，不改变现有调用方）。
    const named = g.variants.find((v) => names[v]?.name)
    g.sessionId = named || g.variants[0]
    const custom = names[g.sessionId]?.name || g.variants.map((v) => names[v]?.name).find(Boolean) || ''
    rows.push({
      sessionId: g.sessionId,
      name: custom || autoRoomName(g.scene, g.lastAt),
      autoName: custom ? '' : autoRoomName(g.scene, g.lastAt),
      frames: g.frames,
      firstAt: g.firstAt,
      lastAt: g.lastAt,
      scene: g.scene,
    })
  }
  const seen = new Map()
  for (const r of rows) {
    if (!r.autoName) continue
    const n = (seen.get(r.name) || 0) + 1
    seen.set(r.name, n)
    if (n > 1) r.name = `${r.name} · ${n}`
  }
  return rows.sort((a, b) => b.lastAt - a.lastAt)
}

/** 按名字或 id 找一间房；名字允许唯一子串。找不到时把候选带回去。 */
export async function resolveRoomName(root, want) {
  const q = String(want || '').trim()
  if (!q) return { ok: false, why: '要给出房间名或房间 id。' }
  const rows = await roomTable(root)
  const low = q.toLowerCase()
  let hits = rows.filter((r) => sameSessionId(r.sessionId, q) || r.name.toLowerCase() === low)
  if (hits.length === 1) return { ok: true, room: hits[0] }
  if (!hits.length) hits = rows.filter((r) => r.name.toLowerCase().includes(low))
  if (hits.length === 1) return { ok: true, room: hits[0] }
  if (!hits.length) {
    const names = rows.slice(0, 8).map((r) => r.name)
    return { ok: false, why: `没找到「${q}」这间房。${names.length ? `现在有：${names.join('、')}` : '档案里还没有房间。'}` }
  }
  return { ok: false, why: `「${q}」对上了 ${hits.length} 间房：${hits.slice(0, 6).map((r) => r.name).join('、')}；说得再具体一点。` }
}

export async function roomTitleMap(root) {
  const map = new Map()
  const names = await readRoomNames(root).catch(() => ({}))
  const home = await readJson(join(root, 'home.json'), null).catch(() => null)
  if (home && home.sessionId && home.title) map.set(String(home.sessionId), String(home.title))
  const rooms = await readChannels(root).catch(() => [])
  for (const r of Array.isArray(rooms) ? rooms : []) {
    if (!r || !r.sessionId) continue
    if (!map.has(String(r.sessionId))) {
      map.set(String(r.sessionId), r.title || (r.scene === 'group' ? '群聊房' : '私聊房'))
    }
  }
  // 自定义名压过 home/channels 的标题：用户改的名字就是检索时要看到的名字。
  for (const [sid, r] of Object.entries(names)) map.set(String(sid), r.name)
  return map
}

function statusLabelOf(b) {
  if (!b) return '旧话'
  if (b.status === 'active') return '现在还算数'
  if (b.status === 'refined') return '已改口'
  if (b.status === 'refuted') return '已被推翻'
  return '旧话'
}

/**
 * 版本链：只按事件自己的 refs / refuted 表接，不靠文本猜。
 *
 * 一个旧 belief 被 revise 后，新句的 refs 通常仍指向旧句；refuted 表也记了
 * oldId→newText。两条都认，找不到就只显示状态，不硬编一条「后来改成」。
 */
export function relatedChain(model, ref) {
  const all = [...(Array.isArray(model?.beliefs) ? model.beliefs : []), ...(Array.isArray(model?.beliefsHistory) ? model.beliefsHistory : [])]
  const byId = new Map(all.map((b) => [b.id, b]))
  let hit = null
  for (const b of all) {
    if (Array.isArray(b.refs) && b.refs.includes(ref)) { hit = b; break }
  }
  if (!hit) return null
  const active = Array.isArray(model?.beliefs) ? model.beliefs : []
  let next = active.find((b) => Array.isArray(b.refs) && b.refs.includes(hit.id)) || null
  if (!next) {
    const r = (Array.isArray(model?.refuted) ? model.refuted : []).find((x) => x.oldId === hit.id)
    if (r) next = all.find((b) => b.status === 'active' && b.text === r.newText) || null
  }
  const prev = all.find((b) => b.id !== hit.id && Array.isArray(hit.refs) && hit.refs.includes(b.id)) || null
  return {
    id: hit.id,
    text: String(hit.text || ''),
    status: statusLabelOf(hit),
    reviewAt: String(hit.reviewAt || '').slice(0, 10),
    next: next ? { id: next.id, text: String(next.text || '') } : null,
    prev: prev ? { id: prev.id, text: String(prev.text || ''), status: statusLabelOf(prev) } : null,
  }
}

export function framePath(root, sessionId, ts) {
  const d = new Date(Number(ts) || nowMs())
  return join(
    archivePaths(root).frames,
    String(d.getFullYear()),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
    `${safeSession(sessionId)}.jsonl`,
  )
}

async function ensureDir(file) {
  await fsp.mkdir(dirname(file), { recursive: true })
}

function cleanText(text, max = ARCHIVE_LIMIT) {
  let s = String(text ?? '').replace(/\r\n/g, '\n')
  try {
    s = redactSensitive(s)
  } catch {
    // guard 不可用时宁可不写，也不把可能的凭据落盘。
    s = ''
  }
  s = scrubUnicode(s)
  if (s.length > max) s = clipText(s, max, '') + '\n…（档案截断）'
  return s.trim()
}

function splitChunks(text, max = ARCHIVE_LIMIT) {
  const s = cleanText(text, Number.MAX_SAFE_INTEGER)
  if (!s) return []
  if (s.length <= max) return [s]
  const out = []
  let i = 0
  while (i < s.length) {
    let end = Math.min(i + max, s.length)
    if (end < s.length) {
      const code = s.charCodeAt(end - 1)
      if (code >= 0xD800 && code <= 0xDBFF) end -= 1
    }
    if (end <= i) end = Math.min(i + max, s.length)
    out.push(s.slice(i, end))
    i = end
  }
  return out
}

function stampOf(ts) {
  const t = Number(ts) || nowMs()
  return { ts: t, day: dayKey(t) }
}

const SCENE_LABELS = {
  desk: '书房',
  private: '私聊',
  group: '群聊',
  external: '外部',
  unknown: '来源不明',
}

function sceneLabel(scene) {
  return SCENE_LABELS[String(scene || '')] || ''
}

/**
 * 群聊正文进来时，`say.js` 会在开头拼「某某在群里说：」。
 * 这里只认这个固定前缀，不从上下文猜人；认不出就写「群里有人」。
 */
function speakerOfText(text, scene) {
  const s = String(text || '').trim()
  if (scene === 'group') {
    const m = /^([^\n：:]{1,40}?)(?:在群里说|说)[：:]/.exec(s)
    if (m) return m[1].trim().slice(0, 40)
    return '群里有人'
  }
  if (scene === 'private') return '私聊'
  if (scene === 'desk') return '你'
  return '来源不明'
}

function sceneOf(home, room, sessionId) {
  if (room?.scene === 'group') return 'group'
  if (room?.scene === 'private') return 'private'
  if (home?.sessionId && sameSessionId(home.sessionId, sessionId)) return 'desk'
  // 换下来的旧书房还是书房（2026-12-30）：他一直在旧窗口说话时，屋子早搬走了，
  // 不认的话那边说的全记成「来源不明」，按「我说的」翻就翻不到。名单和 home.js 的 isPastRoom 同一份。
  const past = [home?.rotatedFrom, ...(Array.isArray(home?.pressureRoomIds) ? home.pressureRoomIds : [])]
  return !isRetiredSession(sessionId) && past.some((id) => id && sameSessionId(id, sessionId)) ? 'desk' : 'unknown'
}

// 帧里存的已经是占位符；这里看的是「原来这段有没有被抹过」。
// 单独标一个 redacted，是给旁路检索方判断「这句话不完整」用的，不写回原文。
function wasRedacted(text) {
  const s = String(text || '')
  if (!s) return false
  try {
    return redactSensitive(s) !== s
  } catch {
    return false
  }
}

// 停写只说一次（每个状态目录、每个进程）：每轮都说会把日志刷满。选好来源之后再停，重新说。
const toldNeedsChoice = new Set()

/**
 * 写一轮。返回写入的 frame id；开关关着、空 turn 返回空数组。
 * 调用方负责只传书房/允许的群房会话。
 */
export async function appendFrame(root, turn = {}) {
  // 调用方要能分清「这轮没内容」和「该写却没写进去」：导入时前者可以报成功，
  // 后者报成功就是谎报（2026-12-08，审计）。
  const skip = (reason) => {
    try { turn.onSkip?.(reason) } catch { /* 回调失败不影响主流程 */ }
    return []
  }
  const { config: cfg } = await loadConfig(root)
  if (cfg?.archive?.enabled !== true) return skip('disabled')
  const provider = await resolveArchiveProvider(root, cfg)
  if (!provider.needsChoice) toldNeedsChoice.delete(root)
  else if (!toldNeedsChoice.has(root)) {
    toldNeedsChoice.add(root)
    logLine('warn', ['对话原文档案停写了：装了 trillion-context，它自己也记一份，先等你选来源。去 设置 → 大肥鱼 → 记忆，在「原文从哪儿来」里选一个；选之前的对话不会进档案。'], root)
  }
  if (provider.id !== 'native') return skip('provider')
  // 同根多开：第二个实例不写，只读。锁失败时宁可少记一轮，也不让两份 state 打架。
  const writer = await ensureArchiveWriter(root)
  if (!writer.ok) return skip('writer')
  const sessionId = String(turn.sessionId || '')
  if (!sessionId) return skip('no-session')
  const rooms = await readChannels(root).catch(() => [])
  const room = (Array.isArray(rooms) ? rooms : []).find((r) => r && sameSessionId(r.sessionId, sessionId))
  const home = await readJson(join(root, 'home.json'), null).catch(() => null)
  const isHome = Boolean(home?.sessionId && sameSessionId(home.sessionId, sessionId))
  // 字符串比对会把带/不带 `session-` 前缀的同一间房拆开：房间闸门只看登记表漏掉的
  // 群会话会绕开关闭的群聊开关，home 也会被误判成别人（2026-12-17，审计 G14-02）。
  if (cfg?.archive?.includeGroup !== true && !isHome) {
    // 只读现有索引/pending，不调 roomTable：那会借 loadIndex 顺手重建索引，
    // 给 appendFrame 多出一次写盘和锁（也改变了「刚写完还没索引」的 doctor 状态）。
    let inGroups = false
    try {
      const idx = await readJson(archivePaths(root).index, null)
      const rows = [
        ...(Array.isArray(idx?.entries) ? idx.entries : []),
        ...readPendingSync(archivePaths(root).pending),
      ]
      inGroups = rows.some((r) => r && r.scene === 'group' && sameSessionId(r.sessionId, sessionId))
    } catch { /* 读不到就只按登记表与 turn.scene 判断 */ }
    if (room?.scene === 'group' || turn.scene === 'group' || inGroups) return skip('group-off')
  }
  const scene = turn.scene || sceneOf(home, room, sessionId)
  const speaker = String(turn.speaker || speakerOfText(turn.text ?? turn.me ?? '', scene)).slice(0, 40)
  // 场次本身能说明身份：书房/私聊是主人，群聊/外部是别人；只有来源不明才留 unknown。
  // 强制 --scene external 的旧房没有逐句身份，帧级 identity 不能落成 unknown，否则
  // identity=other 查不到它（2026-12-09，审计 P3）。
  const identity = String(turn.identity || (scene === 'desk' || scene === 'private'
    ? 'owner'
    : scene === 'group' || scene === 'external' ? 'other' : 'unknown')).slice(0, 20)
  const ts = Number(turn.ts) || nowMs()
  const originSeq = Number(turn.originSeq) || 0
  // 宿主这一轮 turn/end 事件的 seq。它和档案自己的 seq 不是一回事：seq 是本地编号，
  // originSeq 才对应宿主会话里的事件序号，外部按轮次对齐时用它。
  const hostSeq = Number(turn.hostSeq) || 0
  // 导入没有宿主 turn/end.seq 的旧会话时，帧上不写 originSeq（它不知道真实锚点），
  // 但幂等游标仍要往前走；用 cursor 单独记账，别拿导入序号冒充 originSeq。
  const cursor = Number(turn.cursor) || 0
  const mark = Math.max(originSeq, cursor)
  const rawText = turn.text ?? turn.me
    ?? (Array.isArray(turn.turns) ? turn.turns.map((t) => t?.text || '').filter(Boolean).join('\n') : '')
  const chunks = splitChunks(rawText)
  if (!chunks.length) return skip('empty')
  // turns 和 text 是同一段原文的两种写法。两个都存，展示/检索都会把一句话算两遍；
  // 短轮优先存 turns（能逐句认人），长轮退回 text（分块后 turns 会重复整段）。
  // 旧帧不改，frameText 读的时候仍兼容「只有 text」。
  const useTurns = Array.isArray(turn.turns) && turn.turns.length > 0 && chunks.length === 1
  // 逐句上限 8，并保证 her 一定在（她的话比第 5 句旁白重要）。
  // 原来固定 slice(0,4)：他一轮说满 4 句时，最后那句和她的回复会被整条丢掉，
  // 而 text 在 useTurns 时是空的，等于这一轮后半段从档案里消失。
  const keptTurns = useTurns
    ? turn.turns.filter((t) => t && ['owner', 'her', 'other', 'unknown'].includes(t.role) && String(t.text || '').trim())
    : []
  const herTurn = keptTurns.find((t) => t.role === 'her')
  const cappedTurns = keptTurns.slice(0, 8)
  if (herTurn && !cappedTurns.includes(herTurn)) cappedTurns[cappedTurns.length - 1] = herTurn
  // 只标布尔值，不存被抹掉的内容，也不标长度（长度本身会泄露信息）。
  const redacted = wasRedacted(rawText) || (Array.isArray(turn.turns) && turn.turns.some((t) => wasRedacted(t?.text)))
  // 跨进程锁：两个 DSH 实例同时写同一份档案时，state.seq 与索引不能各写各的。
  // 锁失败不硬写；用户丢一轮原话，比两份账互相覆盖好。
  const result = await withFileLock(archiveLockPath(root), async () => {
    if (mark > 0) {
      const prev = await readJson(archivePaths(root).state, null)
      if (Number(prev?.imported?.[sessionId] || 0) >= mark) return skip('duplicate')
    }
    const frames = []
    const pendingMetas = []
    const beforeSizes = new Map()
    // 先用掉号、再写帧：帧先落盘而号没落盘的窗口，是重复 id 的根。
    // 这里失败就整轮不写；空号可以接受，撞号不行。
    const seqMap = await readSeqMap(root)
    const base = Number(seqMap[sessionId] || 0)
    seqMap[sessionId] = base + chunks.length
    try {
      await writeSeqMap(root, seqMap)
    } catch {
      return skip('seq')
    }
    await mutateJson(archivePaths(root).state, async () => {
    const state = await readJson(archivePaths(root).state, null)
    const st = state && typeof state === 'object' ? state : { v: 1, seq: {}, imported: {}, frames: 0, lastAt: 0 }
    if (!st.seq || typeof st.seq !== 'object') st.seq = {}
    if (!st.imported || typeof st.imported !== 'object') st.imported = {}
    for (let i = 0; i < chunks.length; i++) {
      const seq = base + i + 1
      const id = `ar_${safeSession(sessionId)}_${String(seq).padStart(6, '0')}`
      const frame = {
        v: FRAME_VERSION,
        id,
        ts,
        day: dayKey(ts),
        sessionId,
        seq,
        scene,
        speaker,
        identity,
        text: useTurns ? '' : chunks[i],
        turns: useTurns
          ? cappedTurns.map((t) => ({
              role: t.role,
              speaker: cleanText(
                t.speaker || (t.role === 'owner' ? speakerOfText(t.text, scene) : t.role === 'her' ? '她' : t.role === 'other' ? speakerOfText(t.text, 'group') : '来源不明'),
                40,
              ),
              identity: cleanText(
                t.identity || (t.role === 'owner' ? 'owner' : t.role === 'her' ? 'her' : t.role === 'other' ? 'other' : 'unknown'),
                20,
              ),
              text: cleanText(t.text, ARCHIVE_LIMIT),
            }))
          : [],
        tools: Array.isArray(turn.tools)
          ? turn.tools
              .filter((t) => t && String(t.name || '').trim())
              .slice(0, 12)
              .map((t) => ({
                name: cleanText(t.name, 60),
                action: cleanText(t.action || '', 120),
                pointer: cleanText(t.pointer || '', 160),
                ok: t.ok ?? null,
              }))
          : [],
        refs: Array.isArray(turn.refs) ? [...new Set(turn.refs.filter((x) => typeof x === 'string' && x))].slice(0, 12) : [],
        ...(hostSeq > 0 ? { originSeq: hostSeq } : {}),
        source: turn.source || 'settle',
        // 导入时记下宿主原本的会话格式，方便以后换解析器时知道这帧是谁解的。
        ...(turn.srcV ? { srcV: cleanText(turn.srcV, 20) } : {}),
        ...(redacted ? { redacted: true } : {}),
        // 逐句视角的条数；没有 turns 的长轮按 1 条算（它是一整段，块只是切分）。
        turnCount: useTurns ? cappedTurns.length : 1,
        batch: String(turn.batchId || '').slice(0, 80),
      }
      const file = framePath(root, sessionId, ts)
      await ensureDir(file)
      if (!beforeSizes.has(file)) {
        let size = 0
        try { size = fs.statSync(file).size } catch { /* 新文件从 0 起 */ }
        beforeSizes.set(file, size)
      }
      await appendJsonLine(file, JSON.stringify(frame), root)
      frames.push(frame)
      pendingMetas.push(metaOfFrame({ ...frame, file }))
    }
    st.seq[sessionId] = Math.max(Number(st.seq[sessionId] || 0), base + chunks.length)
    st.frames = Number(st.frames || 0) + chunks.length
    if (mark > 0) st.imported[sessionId] = Math.max(Number(st.imported[sessionId] || 0), mark)
    // 导入旧房时 ts 是会话当时的时间；直接覆盖会把 lastAt 拉回过去，
    // 设置页的「上次写入」和备份调度都跟着倒退（2026-12-09，用户 m03117）。
    st.lastAt = Math.max(Number(st.lastAt) || 0, ts)
    st.updatedAt = nowMs()
    try {
      await writeAtomic(archivePaths(root).state, JSON.stringify(st, null, 2))
    } catch (err) {
      // 帧已经落盘、state 没写成功时，下一轮会从旧 seq 续写，生出同 id 的第二条
      // 不同原文，索引只认第一条——把这次追加的行截回去，宁可整轮不记。
      for (const [file, size] of beforeSizes) {
        try { fs.truncateSync(file, size) } catch { /* 截不回去就交给 doctor 报重复 */ }
      }
      throw err
    }
    // 索引不再存全文；新帧只追加一条元数据到 pending，避免每轮把整份 index.json 重写。
    // pending 写失败也不回滚帧和 state：loadIndex 看到数量对不上会全量重建。
    const pendingPath = archivePaths(root).pending
    for (const meta of pendingMetas) {
      await appendJsonLine(pendingPath, JSON.stringify(meta), root)
    }
    // 缓存键带 mtime+size，新帧自然读不到旧键；不再整表清空——那会让同一轮
    // 之后的检索把所有文件从头再解析一遍（2026-12-08，审计）。
    return st
    })
    return frames
  }, { timeout: Number(turn.lockTimeout) > 0 ? Number(turn.lockTimeout) : 5000 })
  if (result && result.locked === false) return skip('locked')
  indexCache = null
  return Array.isArray(result) ? result : []
}

function* walkFiles(dir) {
  let ents = []
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const ent of ents) {
    const p = join(dir, ent.name)
    if (ent.isDirectory()) yield* walkFiles(p)
    else if (ent.isFile() && ent.name.endsWith('.jsonl')) yield p
  }
}

export function listFrameFiles(root) {
  return [...walkFiles(archivePaths(root).frames)]
}

/**
 * 给设置页看的体积信息。只统计本地文件，不重建索引、不读全文。
 * maxMB 仍是软阈值：只提示，不自动删——用户明确要“看得见 + 自己处理”。
 * @param {string} [root]
 * @param {any} [cfg]
 */
export async function archiveUsage(root = rootDir(), cfg = null) {
  await ensureArchiveWriter(root).catch(() => {})
  const files = listFrameFiles(root)
  let bytes = 0
  for (const file of files) {
    try {
      bytes += fs.statSync(file).size
    } catch {
      // 文件刚好被移走就跳过；下次刷新会重算。
    }
  }
  const state = (await readJson(archivePaths(root).state, null)) || {}
  const config = cfg || (await loadConfig(root)).config
  const maxMB = Math.max(0, Math.min(20480, Number(config?.archive?.maxMB) || 500))
  const index = await readJson(archivePaths(root).index, null).catch(() => null)
  const entries = Array.isArray(index?.entries) ? index.entries : []
  const batches = await readBatches(root).catch(() => ({}))
  const batchList = Object.values(batches || {})
  const metrics = await readArchiveMetrics(root, { limit: 50 }).catch(() => ({ total: 0, last: null, counts: {} }))
  const sessionIds = Object.keys(state.seq && typeof state.seq === 'object' ? state.seq : {})
  const rooms = await roomTitleMap(root).catch(() => new Map())
  const roomsResolved = sessionIds.filter((id) => rooms.has(String(id))).length
  const skips = await readSkips(root, { days: 7 }).catch(() => ({ total: 0, byReason: {} }))
  return {
    dir: archivePaths(root).dir,
    bytes,
    frames: Number(state.frames || 0),
    lostFrames: Number(state.lost || 0),
    // 近 7 天「该记却没记成」的轮数：设置页只显示数字，不显示正文。
    skips7d: skips.total,
    skipReasons: skips.byReason,
    sessions: sessionIds.length,
    lastAt: Number(state.lastAt || 0),
    maxMB,
    overLimit: maxMB > 0 && bytes > maxMB * 1024 * 1024,
    writer: archiveWriterStatus(root),
    metrics,
    quality: {
      indexedFrames: entries.length,
      refsFrames: entries.filter((e) => Array.isArray(e.refs) && e.refs.length).length,
      toolFrames: entries.filter((e) => Array.isArray(e.tools) && e.tools.length).length,
      roomsResolved,
      batchesDone: batchList.filter((b) => b && b.status === 'done').length,
      batchesPartial: batchList.filter((b) => b && (b.status === 'partial' || b.status === 'failed' || b.status === 'cancelled')).length,
      batchesRunning: batchList.filter((b) => b && b.status === 'running').length,
    },
  }
}

function frameChars(f) {
  if (Array.isArray(f?.turns) && f.turns.length) {
    return f.turns.reduce((n, t) => n + String(t?.text || '').length, 0)
  }
  return String(f?.text || '').length
}

/**
 * 修复重复 id：同 id 的多行里，按内容长度留最完整的一条，其余重新编号。
 *
 * 为什么重编号而不是删：原文只增不删；重复行是崩溃窗口的产物，两条内容可能
 * 不同，删掉哪条都可能丢话。重编号后两条都进索引，只是其中一条换了 id。
 * 编号从该会话已用的最大 seq 往后接，不动别的帧。（2026-12-08，用户 m01919）
 */
async function repairDuplicateIds(root, firsts, duplicates, maxSeq) {
  if (!duplicates.length) return 0
  const groups = new Map()
  // firsts 里只有元数据（没有 f）；以前直接用它当回写内容，重复行更长时
  // 会把原来的首帧覆盖成空壳。这里只存定位，回写时按行号重读原文（2026-12-17，审计 G14-01）。
  for (const [id, row] of firsts) {
    groups.set(id, [{ file: row.file, line: row.line, sid: String(row.sessionId || ''), ts: Number(row.ts) || 0, len: row.len || 0 }])
  }
  for (const d of duplicates) {
    if (!groups.has(d.id)) groups.set(d.id, [])
    groups.get(d.id).push({
      file: d.file,
      line: d.line,
      sid: String(d.f?.sessionId || ''),
      ts: Number(d.f?.ts) || 0,
      len: frameChars(d.f),
    })
  }
  const used = new Set(groups.keys())
  const byFile = new Map()
  let fixed = 0
  for (const [id, rows] of groups) {
    if (rows.length < 2) continue
    rows.sort((a, b) => (b.len || 0) - (a.len || 0) || (a.ts || 0) - (b.ts || 0))
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i]
      const sid = String(row.sid || '')
      let seq = Number(maxSeq[sid] || 0)
      let nextId = ''
      for (;;) {
        seq += 1
        nextId = `ar_${safeSession(sid)}_${String(seq).padStart(6, '0')}`
        if (!used.has(nextId)) break
      }
      maxSeq[sid] = seq
      used.add(nextId)
      if (!byFile.has(row.file)) byFile.set(row.file, new Map())
      byFile.get(row.file).set(row.line, { seq, id: nextId })
      fixed += 1
    }
  }
  for (const [file, reps] of byFile) {
    const text = await fsp.readFile(file, 'utf8')
    const lines = text.split(/\r?\n/)
    for (const [line, rep] of reps) {
      let f = null
      try { f = JSON.parse(lines[line - 1]) } catch { continue }
      if (!f || typeof f !== 'object') continue
      lines[line - 1] = JSON.stringify({ ...f, seq: rep.seq, id: rep.id })
    }
    await writeAtomic(file, lines.join('\n'))
  }
  return fixed
}

/**
 * 自检：只读，不修原始帧。repair=true 也只重建派生索引/state，不删任何原文。
 * 返回的 issues 里 raw=true 的项只能人工处理（坏行、缺字段）；重复 id 可以在
 * repair=true 时重编号，不再只报不修。
 */
async function archiveDoctorRun(root, repair) {
  const files = listFrameFiles(root)
  const seen = new Set()
  const firsts = new Map()
  const duplicates = []
  const badLines = []
  const missing = []
  const maxSeq = {}
  let total = 0
  for (const file of files) {
    let text = ''
    try { text = await fsp.readFile(file, 'utf8') } catch { continue }
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!line.trim()) continue
      total++
      let f = null
      try { f = JSON.parse(line) } catch { badLines.push({ file, line: i + 1 }); continue }
      if (!f || !f.id || !f.sessionId || !f.ts) { missing.push({ file, line: i + 1 }); continue }
      const id = String(f.id)
      if (seen.has(id)) { duplicates.push({ id, file, line: i + 1, f }); continue }
      seen.add(id)
      firsts.set(id, { file, line: i + 1, ts: Number(f.ts) || 0, len: frameChars(f), sessionId: String(f.sessionId) })
      const sid = String(f.sessionId)
      maxSeq[sid] = Math.max(Number(maxSeq[sid] || 0), Number(f.seq) || 0)
    }
  }
  const st = (await readJson(archivePaths(root).state, null)) || {}
  const idx = await readJson(archivePaths(root).index, null).catch(() => null)
  const issues = []
  if (Number(st.lost || 0) > 0) issues.push({ code: 'frames-lost', count: Number(st.lost), raw: true })
  if (badLines.length) issues.push({ code: 'bad-lines', count: badLines.length, raw: true, sample: badLines.slice(0, 3) })
  if (duplicates.length) issues.push({ code: 'duplicate-ids', count: duplicates.length, raw: true, sample: duplicates.slice(0, 3) })
  if (missing.length) issues.push({ code: 'missing-fields', count: missing.length, raw: true, sample: missing.slice(0, 3) })
  if (!idx) issues.push({ code: 'index-missing', raw: false })
  else if (idx.v !== INDEX_VERSION) issues.push({ code: 'index-version', version: idx.v, expected: INDEX_VERSION, raw: false })
  if (Number(st.frames || 0) !== seen.size) issues.push({ code: 'state-frames', state: Number(st.frames || 0), actual: seen.size, raw: false })
  for (const [sid, n] of Object.entries(maxSeq)) {
    if (Number(st.seq?.[sid] || 0) < n) { issues.push({ code: 'state-seq', sessionId: sid, state: Number(st.seq?.[sid] || 0), actual: n, raw: false }); break }
  }
  // pending 是正常的“新帧元数据还没压实”状态，查询时 loadIndex 会合并，不算故障。
  // 以前只要文件存在就报 pending-unmerged，于是每次写入后 doctor 都恒假（2026-12-08，审计）。
  const writer = archiveWriterStatus(root)
  if (!writer.ok && writer.owner) issues.push({ code: 'read-only-writer', owner: writer.owner, raw: true })
  // 没落档的轮不是坏档，但它解释了「为什么这段查不到」。raw 只是提示，不算阻塞。
  const skips = await readSkips(root, { days: 7 }).catch(() => ({ total: 0, byReason: {} }))
  if (skips.total > 0) issues.push({ code: 'archive-skips', count: skips.total, byReason: skips.byReason, raw: true })
  let repaired = null
  if (repair) {
    const w = await ensureArchiveWriter(root, 'doctor').catch(() => null)
    if (!w?.ok) repaired = { ok: false, why: '这个实例不是 writer，不能修派生索引；先让另一个实例退出。' }
    else {
      const duplicatesFixed = await repairDuplicateIds(root, firsts, duplicates, maxSeq)
      // 调用方已持有 archive 锁；这里不能再调 rebuildIndex（它会再次拿锁），
      // 否则自锁超时，修完原始帧却重建失败（2026-12-17，审计 G14-03）。
      const rebuilt = await rebuildIndexUnlocked(root)
      repaired = { ok: true, frameCount: rebuilt.frameCount, duplicatesFixed }
      await noteArchiveMetric(root, 'doctor-repair', { frames: rebuilt.frameCount, issues: issues.length, duplicatesFixed })
    }
  }
  const blocking = issues.filter((x) => !x.raw && x.code !== 'read-only-writer')
  return { ok: blocking.length === 0, files: files.length, total, frames: seen.size, issues, repaired }
}

export async function archiveDoctor(root = rootDir(), { repair = false, lockTimeout = 8000 } = {}) {
  if (!repair) return archiveDoctorRun(root, false)
  // 扫描、重编号、重建必须同一把锁：扫描完到写回之间若有新帧追加，旧快照回写会把它盖掉
  // （2026-12-17，审计 G14-03 / G15-02）。
  const result = await withFileLock(
    archiveLockPath(root),
    () => archiveDoctorRun(root, true),
    { timeout: Number(lockTimeout) > 0 ? Number(lockTimeout) : 8000 },
  )
  if (result && result.locked === false) {
    const base = await archiveDoctorRun(root, false)
    return { ...base, repaired: { ok: false, why: '档案正被另一个操作占用，这次没有修复；稍后再试。' } }
  }
  return result
}

/**
 * 导出清单：逐文件 sha256，供用户核对导出包有没有少/坏。
 * 只读，不生成大 JSONL；导出流仍由 WebUI/客户端单独做。
 */
export async function archiveExportManifest(root = rootDir()) {
  const files = listFrameFiles(root)
  let bytes = 0
  let frames = 0
  const items = []
  for (const file of files) {
    const buf = await fsp.readFile(file)
    let n = 0
    for (const line of buf.toString('utf8').split(/\r?\n/)) if (line.trim()) n++
    bytes += buf.length
    frames += n
    items.push({ path: file.slice(archivePaths(root).dir.length + 1).replace(/\\/g, '/'), bytes: buf.length, frames: n, sha256: createHash('sha256').update(buf).digest('hex') })
  }
  return { v: 1, generatedAt: nowMs(), files: items.length, frames, bytes, items }
}

export async function migrateArchive(root = rootDir(), { dryRun = false } = {}) {
  const paths = archivePaths(root)
  const idx = await readJson(paths.index, null).catch(() => null)
  const from = Number(idx?.v || 0)
  if (from === INDEX_VERSION) return { ok: true, from, to: INDEX_VERSION, changed: false }
  const backup = `${paths.index}.v${from || 'none'}.bak`
  if (dryRun) return { ok: true, from, to: INDEX_VERSION, changed: true, backup, dryRun: true }
  try { await fsp.copyFile(paths.index, backup) } catch { /* 没有旧索引就不备份 */ }
  const rebuilt = await rebuildIndex(root)
  if (rebuilt?.rebuilt === false) {
    return {
      ok: false,
      from,
      to: INDEX_VERSION,
      changed: false,
      backup,
      locked: rebuilt.locked === true,
      error: rebuilt.error || '索引迁移没有完成，稍后再试。',
    }
  }
  await noteArchiveMetric(root, 'migrate', { from, to: INDEX_VERSION, frames: rebuilt.frameCount })
  return { ok: true, from, to: INDEX_VERSION, changed: true, backup, frameCount: rebuilt.frameCount }
}

/**
 * 重建索引。调用方必须已持有 archive 锁（archiveLockPath）；只供锁内流程复用。
 */
export async function rebuildIndexUnlocked(root) {
  const files = listFrameFiles(root)
  // 重建前一秒的账：如果账上记着 N 帧、盘上只扫到 M 帧，少掉的是原文文件，
  // 不能让 state.frames 悄悄改成 M 就当没发生过——那会把“文件丢了”洗成“本来就没有”。
  const before = (await readJson(archivePaths(root).state, null)) || null
  const entries = []
  const sessions = new Set()
  const seenIds = new Set()
  let scanned = 0
  for (const file of files) {
    let text = ''
    try {
      text = await fsp.readFile(file, 'utf8')
    } catch {
      continue
    }
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      try {
        const f = JSON.parse(line)
        if (!f || !f.id) continue
        scanned++
        // 崩在“写完 frame、没来得及写 state”的窗口里会留下同 id 的重复行。
        // 索引按 id 只收第一条；原文仍留在文件里，不为了去重删东西。
        if (seenIds.has(String(f.id))) continue
        seenIds.add(String(f.id))
        // 与 appendFrame 的 pending 元数据共用一张表，免得重建一次索引就丢字段。
        entries.push({ ...metaOfFrame(f), file })
        if (f.sessionId) sessions.add(String(f.sessionId))
      } catch {
        // 坏行跳过；原文仍留在文件里，不因为索引失败丢。
      }
    }
  }
  entries.sort((a, b) => a.ts - b.ts || a.seq - b.seq)
  // 事件编号 → 第一帧原文编号。交接页只拿得到 heard/utterance 的 ev_，没有这张表
  // 就只能显示事件号，显示不出「哪一帧原文」。（2026-12-08，用户 m10443）
  const byRef = {}
  for (const e of entries) {
    for (const ref of Array.isArray(e.refs) ? e.refs : []) {
      if (ref && !byRef[ref]) byRef[ref] = e.id
    }
  }
  const bySession = {}
  const byDay = {}
  for (const e of entries) {
    const sid = String(e.sessionId || '')
    const day = String(e.day || '')
    if (sid) bySession[sid] = (Number(bySession[sid]) || 0) + 1
    if (day) byDay[day] = (Number(byDay[day]) || 0) + 1
  }
  const index = {
    v: INDEX_VERSION,
    builtAt: nowMs(),
    frameCount: entries.length,
    sessions: [...sessions].slice(0, 500),
    byId: Object.fromEntries(entries.map((e) => [e.id, { ts: e.ts, day: e.day, sessionId: e.sessionId, seq: e.seq, file: e.file }])),
    bySession,
    byDay,
    byRef,
    entries,
  }
  const paths = archivePaths(root)
  const p = paths.index
  await fsp.mkdir(dirname(p), { recursive: true })
  const tmp = `${p}.tmp-${process.pid}-${nowMs()}`
  await fsp.writeFile(tmp, JSON.stringify(index), 'utf8')
  try {
    await fsp.rename(tmp, p)
  } catch {
    await fsp.rm(tmp, { force: true })
    throw new Error('index rename failed')
  }
  // 增量 pending 已经并进 base；清掉，下一次 append 从空开始。
  await fsp.rm(paths.pending, { force: true }).catch(() => {})
  // 索引和 state 必须对齐：state 丢了/被手改过时，loadIndex 会一直认为索引过期，
  // 每次查询都全量重扫。重建是唯一知道真实帧数的时刻，顺手把 state 拉回真实值。
  const st = (await readJson(paths.state, null)) || {
    v: 1,
    seq: {},
    imported: {},
    frames: 0,
    lastAt: 0,
  }
  if (!st.seq || typeof st.seq !== 'object') st.seq = {}
  if (!st.imported || typeof st.imported !== 'object') st.imported = {}
  // 只补 frames 不补 seq 的“自愈”是假的：state 丢了之后 seq 从 0 开始，
  // 下一轮会拿 ar_x_000001 去撞已经存在的 000001。按实际帧把每间房的最大 seq 拉回来。
  const seq = {}
  for (const e of entries) {
    const sid = String(e.sessionId || '')
    if (!sid) continue
    seq[sid] = Math.max(Number(seq[sid] || 0), Number(e.seq) || 0)
  }
  st.seq = seq
  // seq.json 是编号的真相源；重建只能把它往上抬，不能因为索引里少了几帧
  // 就把已经用掉的号退回去。（2026-12-08，用户 m01919）
  try {
    const seqMap = await readSeqMap(root, before)
    for (const [sid, n] of Object.entries(seq)) {
      seqMap[sid] = Math.max(Number(seqMap[sid] || 0), Number(n) || 0)
    }
    await writeSeqMap(root, seqMap)
  } catch {
    // 写不了 seq.json 不阻塞重建；下一次写帧会再尝试。
  }
  const prevFrames = Number(before?.frames || 0)
  if (prevFrames > scanned) st.lost = Number(st.lost || 0) + (prevFrames - scanned)
  st.frames = entries.length
  st.updatedAt = nowMs()
  await writeAtomic(paths.state, JSON.stringify(st, null, 2))
  indexCache = { root, at: nowMs(), index }
  await noteArchiveMetric(root, 'rebuild', { frames: entries.length, sessions: sessions.size }).catch(() => {})
  return index
}

/**
 * 清空档案库里的数据，保留设置和写锁。
 *
 * 为什么不是让用户去删文件夹：帧文件名是哈希，房间名、批次、跳过记录分散在
 * 多个 json/jsonl 里；普通用户既不知道哪些能删，也容易把 writer.lock 一起删掉，
 * 下次开两个实例时两边抢写。锁必须留着——清空不是退出档案。
 *
 * 不删：config.json（开关与上限）、writer.lock/.lock（进程锁）。其余档案数据
 * 全部删掉，帧目录整棵移除。清空后下一轮实时记录会从空目录重新长出来。
 * （2026-12-09，用户 m06145）
 */
export async function clearArchive(root = rootDir(), { timeout = 8000 } = {}) {
  const writer = await ensureArchiveWriter(root)
  if (!writer.ok) return { ok: false, error: writer.reason || '另一个实例正在写这份档案；这个实例只读，不能清空。' }
  const paths = archivePaths(root)
  const state = (await readJson(paths.state, null)) || {}
  const files = listFrameFiles(root)
  let bytes = 0
  for (const file of files) {
    try { bytes += fs.statSync(file).size } catch { /* 文件刚好不在就算了 */ }
  }
  const before = {
    frames: Number(state.frames || 0),
    sessions: Object.keys(state.seq && typeof state.seq === 'object' ? state.seq : {}).length,
    bytes,
  }
  const result = await withFileLock(archiveLockPath(root), async () => {
    await fsp.rm(paths.frames, { recursive: true, force: true })
    for (const key of ['index', 'pending', 'state', 'seq', 'batches', 'rooms', 'metrics', 'skips']) {
      await fsp.rm(paths[key], { force: true })
    }
    // 内存里还留着清空前的索引和帧缓存；不清掉会继续命中旧数据。
    indexCache = null
    frameCache.clear()
  }, { timeout: Number(timeout) > 0 ? Number(timeout) : 8000 })
  if (result && result.locked === false) {
    // 没拿到锁就说没清空——之前直接报成功，档案实际上还在（2026-12-17，审计 G14-04）。
    return { ok: false, locked: true, error: '档案正被另一个操作占用，没有清空。请稍后再试。', ...before }
  }
  return { ok: true, ...before }
}

export async function rebuildIndex(root) {
  // 只读实例不重建：读旧索引；没有就回空表，不能跟 writer 抢 index.json。
  const emptyIndex = () => ({
    v: INDEX_VERSION, builtAt: nowMs(), frameCount: 0, sessions: [],
    byId: {}, bySession: {}, byDay: {}, byRef: {}, entries: [],
  })
  const failed = (old, locked, error) => ({
    ...(old && old.v === INDEX_VERSION ? old : emptyIndex()),
    ok: false,
    rebuilt: false,
    locked: locked === true,
    error,
  })
  const writer = await ensureArchiveWriter(root, 'rebuild')
  if (!writer.ok) {
    const old = await readJson(archivePaths(root).index, null).catch(() => null)
    // 写锁没拿到时旧代码悄悄回旧索引/空表，调用方把它当重建成功
    // （2026-12-17，审计 G14-07）。必须带回执，路由/还原/迁移才知道失败了。
    return failed(
      old,
      Boolean(writer?.owner),
      writer?.reason || '档案写入锁拿不到，索引这次没有重建；稍后再试。',
    )
  }
  const result = await withFileLock(archiveLockPath(root), () => rebuildIndexUnlocked(root), { timeout: 5000 })
  if (result && result.locked === false) {
    // 另一个实例正在重建：先读旧索引顶一下；没有旧索引就回空表，不硬写。
    const old = await readJson(archivePaths(root).index, null).catch(() => null)
    return failed(old, true, '档案正被另一个操作占用，索引这次没有重建；稍后再试。')
  }
  return { ...result, rebuilt: true }
}

/**
 * 只读地看一眼现有索引 + pending，不触发 rebuildIndex，也不写任何文件。
 * dry-run 预检只需要 originSeq；没有索引就返回 null，让调用方按「未知」处理。
 */
export async function readIndexReadOnly(root = rootDir()) {
  const base = await readJson(archivePaths(root).index, null).catch(() => null)
  const pending = readPendingSync(archivePaths(root).pending)
  const baseOk = base && base.v === INDEX_VERSION && Array.isArray(base.entries) ? base : null
  if (!baseOk && !pending.length) return null
  const entries = dedupeEntries([...(baseOk ? baseOk.entries : []), ...pending])
  return {
    ...(baseOk || { v: INDEX_VERSION, builtAt: 0, frameCount: 0, sessions: [], byId: {}, bySession: {}, byDay: {}, byRef: {}, entries: [] }),
    entries,
    readonly: true,
  }
}

export async function loadIndex(root, { force = false } = {}) {
  const p = archivePaths(root).index
  const st = await readJson(archivePaths(root).state, null)
  if (!force && indexCache && indexCache.root === root && nowMs() - indexCache.at < INDEX_FLUSH_MS) return indexCache.index
  const base = await readJson(p, null)
  if (!base || base.v !== INDEX_VERSION) return rebuildIndex(root)
  const pending = readPendingSync(archivePaths(root).pending)
  const entries = dedupeEntries([...(Array.isArray(base.entries) ? base.entries : []), ...pending])
  // 数量对不上：可能是崩在“帧已写、state 没写”或 pending 丢了；两个方向都要重建
  // （只判 < 时，索引里多出来的孤儿帧会一直留着，doctor 却按 id 去重报不出问题）。
  if (entries.length !== Number(st?.frames ?? 0)) return rebuildIndex(root)
  // pending 太长就压实回 base，避免每次查询都合并几千行。
  if (pending.length > INDEX_PENDING_MAX) return rebuildIndex(root)
  const byRef = {}
  const bySession = {}
  const byDay = {}
  for (const e of entries) {
    for (const ref of Array.isArray(e.refs) ? e.refs : []) {
      if (ref && !byRef[ref]) byRef[ref] = e.id
    }
    const sid = String(e.sessionId || '')
    const day = String(e.day || '')
    if (sid) bySession[sid] = (Number(bySession[sid]) || 0) + 1
    if (day) byDay[day] = (Number(byDay[day]) || 0) + 1
  }
  const index = {
    ...base,
    frameCount: entries.length,
    sessions: [...new Set(entries.map((e) => String(e.sessionId || '')).filter(Boolean))].slice(0, 500),
    byId: Object.fromEntries(entries.map((e) => [e.id, { ts: e.ts, day: e.day, sessionId: e.sessionId, seq: e.seq, file: e.file }])),
    bySession,
    byDay,
    byRef,
    entries,
  }
  indexCache = { root, at: nowMs(), index }
  return index
}

const QUERY_STOP = new Set([
  '什么', '是不是', '有没有', '怎么', '为什么', '哪里', '哪个', '哪儿', '哪天', '哪些', '多少',
  '这个', '那个', '这些', '那些', '一下', '以前', '后来', '然后', '就是', '不是', '我们', '你们',
  '他们', '她们', '我的', '你的', '他的', '她的', '吗', '呢', '吧', '啊',
  // 「时候/时间」单查等于没查：档案里几乎每条都带这两个字，别让通用词刷屏。
  '时候', '时间',
])

function termsOf(text) {
  const s = String(text || '').toLowerCase().trim()
  if (!s) return []
  const out = new Set()
  for (const w of s.split(/[\s,，。；;：:、!！?？"'“”‘’（）()\[\]【】「」『』《》〈〉—…]+/)) {
    if (!w) continue
    out.add(w)
    const cjk = [...w].filter((ch) => /[\u4e00-\u9fff]/.test(ch))
    if (cjk.length >= 2) for (let i = 0; i < cjk.length - 1; i++) out.add(cjk[i] + cjk[i + 1])
  }
  return [...out]
}

/**
 * 问句里「什么/是不是」这类词会把真正的关键词稀释，单独标出来；
 * 只有出现至少一个「实词」才算有证据，避免只凭虚词返回一条旧话。
 */
const SINGLE_STOP = new Set([...'的了在是我你他她它和与就都而及着过把被让给对从到为以于'])
const PARTICLE_STOP = new Set([...'吗呢吧啊呀嘛啦'])
function isStrongTerm(term) {
  const t = String(term || '')
  if (!t || /^\d+$/.test(t)) return false
  if (t.length >= 2) {
    if (QUERY_STOP.has(t)) return false
    if ([...t].every((ch) => SINGLE_STOP.has(ch) || PARTICLE_STOP.has(ch))) return false
    return true
  }
  return /[\u4e00-\u9fff]/.test(t) && !SINGLE_STOP.has(t) && !PARTICLE_STOP.has(t)
}

/**
 * 承诺类问句要同时查「你答应」和「我答应」两种人称。
 * 原话可能是「我答应过你」，她问的却是「你答应过我什么」；
 * 只翻一遍会漏。只在这类词上翻转，普通问句不动。
 */
function flipPromiseQuery(query) {
  const q = String(query || '').trim()
  if (!/(答应|承诺|保证|说好|约好)/.test(q)) return ''
  if (!/[你我]/.test(q)) return ''
  const flipped = q.replace(/[你我]/g, (ch) => (ch === '你' ? '我' : '你'))
  return flipped === q ? '' : flipped
}

function queryVariants(query) {
  const q = String(query || '').trim()
  if (!q) return []
  const variants = [termsOf(q)]
  const flipped = flipPromiseQuery(q)
  if (flipped) variants.push(termsOf(flipped))
  return variants
}

function metaOfFrame(f) {
  return {
    id: f.id,
    ts: Number(f.ts) || 0,
    day: f.day || dayKey(f.ts),
    sessionId: f.sessionId || '',
    seq: Number(f.seq) || 0,
    originSeq: Number(f.originSeq) || 0,
    scene: String(f.scene || 'unknown'),
    speaker: String(f.speaker || '来源不明').slice(0, 40),
    identity: String(f.identity || 'unknown').slice(0, 20),
    tools: Array.isArray(f.tools) ? f.tools : [],
    refs: Array.isArray(f.refs) ? f.refs.filter((x) => typeof x === 'string').slice(0, 12) : [],
    // 这几项不参与检索打分，但旁路检索方要知道「这帧从哪来、几句、有没有被抹」。
    source: String(f.source || ''),
    srcV: String(f.srcV || ''),
    turnCount: Number(f.turnCount) || 0,
    // 帧里有没有她自己的回合。身份过滤按帧级 identity 只能分出主人/别人，
    // 「her」必须看 turns；长轮只剩 text 的帧拿不到，这一点在工具说明里保留边界。
    hasHer: Array.isArray(f.turns) && f.turns.some((t) => t?.role === 'her'),
    redacted: f.redacted === true,
    batch: String(f.batch || ''),
    file: f.file || '',
  }
}

function dedupeEntries(entries) {
  const byId = new Map()
  for (const e of entries) {
    if (!e || !e.id) continue
    if (!byId.has(String(e.id))) byId.set(String(e.id), e)
  }
  return [...byId.values()]
}

function readPendingSync(file) {
  try {
    const text = fs.readFileSync(file, 'utf8')
    const out = []
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      try {
        const e = JSON.parse(line)
        if (e && e.id) out.push(e)
      } catch {
        // 半行/prepend 写坏就跳过；rebuild 会从 frame 文件补回来。
      }
    }
    return out
  } catch {
    return []
  }
}

async function readFrameRows(root, entries) {
  const now = nowMs()
  for (const [k, v] of frameCache) {
    if (now - v.at > FRAME_CACHE_MS) frameCache.delete(k)
  }
  const out = new Map()
  const byFile = new Map()
  for (const e of entries) {
    if (!e || !e.file) continue
    if (!byFile.has(e.file)) byFile.set(e.file, [])
    byFile.get(e.file).push(e)
  }
  for (const [file, list] of byFile) {
    let st = null
    try {
      st = fs.statSync(file)
    } catch {
      continue
    }
    const key = `${file}:${st.mtimeMs}:${st.size}`
    let hit = frameCache.get(key)
    if (hit) hit.at = now
    if (!hit) {
      try {
        const text = await fsp.readFile(file, 'utf8')
        const map = new Map()
        for (const line of text.split(/\r?\n/)) {
          if (!line.trim()) continue
          try {
            const f = JSON.parse(line)
            if (f && f.id) map.set(String(f.id), f)
          } catch {
            // 坏行跳；原文件不动，重建会再读。
          }
        }
        hit = { at: nowMs(), map }
        frameCache.set(key, hit)
        // 一个文件刚刚被追加后旧 key 会失效；这里顺手清掉同文件的旧缓存，避免只增不减。
        for (const k of frameCache.keys()) {
          if (k.startsWith(`${file}:`) && k !== key) frameCache.delete(k)
        }
      } catch {
        continue
      }
    }
    for (const e of list) {
      const f = hit.map.get(String(e.id))
      if (f) out.set(String(e.id), f)
    }
  }
  return out
}

async function readFrameRow(root, entry) {
  if (!entry?.file) return null
  const map = await readFrameRows(root, [entry])
  return map.get(String(entry.id)) || null
}

const COMPACTED_SUMMARY_RE = /^(?:\[Compressed conversation section\]|📦\s*\[ACP\]\s*Compressed\b)/i

function isCompactedSummaryEntry(entry) {
  if (!entry) return false
  if (entry.kind === 'compaction' || entry.compacted === true) return true
  if (Array.isArray(entry.turns) && entry.turns.length) {
    return entry.turns.every((t) => COMPACTED_SUMMARY_RE.test(String(t?.text || '').trim()))
  }
  return COMPACTED_SUMMARY_RE.test(String(entry.text || '').trim())
}

function archiveOwnerLabel(cfg) {
  // 档案用「她」标她自己。没有明确的称呼时，两边仍要分得开。
  return slotNameOf(cfg) || '对方'
}

function frameText(entry, ownerWord = '') {
  // 新帧只存 turns，旧帧只存 text。两个都有的是 1.3.0 之前的旧帧/导入帧，
  // 那时 text 是整轮、turns 是逐句，拼起来会把同一句读两遍。
  if (Array.isArray(entry?.turns) && entry.turns.length) {
    const ownerWho = ownerWord ? fillOwner('{T}', ownerWord) : fillOwner('{T}')
    return entry.turns
      .filter((t) => t && t.text)
      .map((t) => {
        // 认人先认 role：speaker 在书房里存的是「你」，直接透出去会让模型
        // 把主人的原话当成自己说的（她读到「你：…」会往自己身上认）。
        const who = t.role === 'owner' ? ownerWho : t.role === 'her' ? '你' : (t.speaker || '来源不明')
        return `${who}：${t.text}`
      })
      .join('\n')
  }
  return String(entry?.text || '')
}

function windowsOf(text) {
  const s = String(text || '')
  if (!s) return [{ start: 0, end: 0, text: '' }]
  if (s.length <= WINDOW_CHARS) return [{ start: 0, end: s.length, text: s }]
  const out = []
  const step = Math.max(1, WINDOW_CHARS - WINDOW_OVERLAP)
  for (let start = 0; start < s.length; start += step) {
    let a = start
    let b = Math.min(s.length, start + WINDOW_CHARS)
    // 别把代理对切成两半；中文常见，但 emoji 也不能坏。
    if (a > 0 && a < s.length) {
      const c = s.charCodeAt(a)
      if (c >= 0xdc00 && c <= 0xdfff) a -= 1
    }
    if (b > 0 && b < s.length) {
      const c = s.charCodeAt(b - 1)
      if (c >= 0xd800 && c <= 0xdbff) b -= 1
    }
    out.push({ start: a, end: b, text: s.slice(a, b) })
    if (b >= s.length) break
  }
  return out
}

function excerptAround(text, terms, max = EXCERPT_CHARS) {
  const s = String(text || '')
  if (s.length <= max) return s
  let at = -1
  for (const t of terms) {
    const i = s.toLowerCase().indexOf(String(t).toLowerCase())
    if (i >= 0 && (at < 0 || i < at)) at = i
  }
  if (at < 0) return s.slice(0, max)
  let start = Math.max(0, at - Math.floor(max / 3))
  let end = Math.min(s.length, start + max)
  if (end - start < max) start = Math.max(0, end - max)
  return s.slice(start, end)
}

function scoreText(hay, terms, entities = [], dfMap = null, poolLen = 0) {
  let n = 0
  let strong = 0
  let points = 0
  let last = 0
  const logDenom = poolLen > 1 ? Math.log(1 + poolLen) : 1
  for (const t of terms) {
    const at = hay.indexOf(t)
    if (at >= 0) {
      n++
      if (isStrongTerm(t)) {
        strong++
        const rarity = dfMap && poolLen > 1
          ? Math.log(1 + poolLen / (1 + (dfMap.get(t) || 0))) / logDenom
          : 1
        points += 100 + Math.round(40 * rarity)
      } else {
        points += 15
      }
      last = Math.max(last, at)
    }
  }
  const alias = aliasBonus(hay, terms, entities)
  if (!n && !alias) return { score: 0, matched: 0, alias: 0, strong: 0 }
  return {
    score: points + Math.min(40, Math.floor(300 / (last + 20))) + alias,
    matched: n,
    alias,
    strong,
  }
}

/**
 * 一轮先切成 800 字窗口，取命中最好的那一段作为摘录；整轮文本仍留着，
 * 只影响排序和展示，不重写 frame。这样长回合不会因为开头一句无关话
 * 把真正的关键段稀释掉。
 */
function bestHit(entry, variants, entities = [], query = '', { ownerWord = '', dfMap = null, poolLen = 0, preText = null, preLower = null } = {}) {
  const text = preText !== null ? preText : frameText(entry, ownerWord)
  const singleWindow = text.length <= WINDOW_CHARS
  const windows = singleWindow ? [{ start: 0, end: text.length, text }] : windowsOf(text)
  const raw = String(query || '').toLowerCase().trim().replace(/^[!！?？"'“”‘’「」『』《》]+|[!！?？"'“”‘’「」『』《》]+$/g, '').trim()
  let best = { score: 0, matched: 0, alias: 0, strong: 0, coverage: 0, exact: false, excerpt: '', terms: [] }
  for (const terms of variants) {
    if (!terms.length) continue
    const denomTerms = terms.filter((t) => isStrongTerm(t) && !/^[\u4e00-\u9fff]{5,}$/.test(t))
    const denom = Math.max(1, denomTerms.length)
    for (const w of windows) {
      const hay = singleWindow && preLower !== null ? preLower : String(w.text || '').toLowerCase()
      const hit = scoreText(hay, terms, entities, dfMap, poolLen)
      let denomMatched = 0
      for (const t of denomTerms) if (hay.includes(t)) denomMatched++
      const matched = hit.matched + (hit.alias ? 1 : 0)
      const effectiveMatched = (denomTerms.length ? denomMatched : hit.matched) + (hit.alias ? 1 : 0)
      const rawCoverage = Math.min(1, effectiveMatched / denom)
      const coverage = denom > 8 && denomMatched >= 3
        ? Math.max(rawCoverage, Math.min(1, denomMatched / 8))
        : rawCoverage
      const exact = Boolean(raw) && hay.includes(raw)
      if (hit.score > best.score || (hit.score === best.score && (coverage > best.coverage || (exact && !best.exact)))) {
        best = { ...hit, matched, coverage, exact, excerpt: excerptAround(w.text, terms), terms }
      }
    }
  }
  return best
}

/**
 * 从事件流里攒一张「同一个人叫过的名字」表，只做查询加权，不落盘。
 *
 * 为什么从 who 的历史里攒、而不是只读 people：people 只留最近那个名字，
 * 她改口叫「张哥」之后，旧帧里的「老张」就再也对不上了。事件流是只追加的，
 * 里面的 who.name 正好留着同一个人用过的每个名字。id 对得上才算同一个人；
 * 只有名字的按名字建组（与 people.js 的口径一致，宁可并错也不拆错）。
 *
 * 只返回「至少两个名字」的组；单个名字不需要别名加权。
 */
export function entityTable(events = [], model = null) {
  const groups = new Map()
  const add = (key, name) => {
    const k = String(key || '').trim()
    const n = String(name || '').trim().toLowerCase().slice(0, 40)
    if (!k || n.length < 2) return
    if (!groups.has(k)) groups.set(k, new Set())
    groups.get(k).add(n)
  }
  for (const e of Array.isArray(events) ? events : []) {
    const who = e && typeof e === 'object' ? e.who : null
    if (!who || typeof who !== 'object') continue
    const id = String(who.id || '').trim()
    const name = String(who.name || '').trim()
    if (!name) continue
    add(id ? `id:${id}` : `name:${name}`, name)
  }
  for (const name of Array.isArray(model?.ownerNames) ? model.ownerNames : []) add('id:owner', name)
  if (model?.name) add('id:owner', model.name)
  for (const p of Array.isArray(model?.people) ? model.people : []) {
    if (!p || !p.name) continue
    add(p.id ? `id:${p.id}` : `name:${p.name}`, p.name)
  }
  return [...groups.values()].map((s) => [...s]).filter((names) => names.length >= 2)
}

/**
 * 查询词命中某个别名、而这一帧用的是同组另一个名字时，补一点分。
 * 只补 40/组、最多 80，低于一个普通词（100），所以它帮「换个叫法」，
 * 不会把只沾了别名边的帧顶到真有原词的前面。
 */
function aliasBonus(hay, terms, entities) {
  let bonus = 0
  for (const names of Array.isArray(entities) ? entities : []) {
    if (!names.some((n) => terms.includes(n))) continue
    const other = names.filter((n) => !terms.includes(n) && hay.includes(n))
    if (other.length) bonus += Math.min(80, other.length * 40)
  }
  return Math.min(80, bonus)
}

function clip(s, n) {
  return clipLine(s, n)
}

export async function searchFrames(root, opts = {}) {
  const index = await loadIndex(root)
  const q = String(opts.query || '').trim()
  const variants = queryVariants(q)
  const now = Number(opts.now) || nowMs()
  const days = Math.max(0, Math.min(3650, Number(opts.days) || 0))
  // days 和 from 都是“起点”约束；一起给时取更晚的那个（交集），
  // 不让 days 悄悄盖掉 from。只给一个时行为不变（2026-12-09，用户 m04844）。
  const from = Math.max(days ? now - days * 86400000 : 0, Number(opts.since) || 0)
  const until = Number(opts.until) > 0 ? Number(opts.until) : Infinity
  const sessionId = String(opts.sessionId || '')
  const exclude = new Set((Array.isArray(opts.excludeSessionIds) ? opts.excludeSessionIds : []).map((s) => bareSessionId(s)))
  // 工具侧默认 3、最多 10；旧房检索页需要一次多摆几行再按房间分组，
  // 所以只在那条路由里显式传 maxLimit，不把这个口子开给 her_archive。
  const hardMax = Math.max(1, Math.min(200, Number(opts.maxLimit) || QUERY_MAX))
  const limit = Math.max(1, Math.min(hardMax, Number(opts.limit) || QUERY_DEFAULT))
  const offset = Math.max(0, Math.min(100000, Number(opts.offset) || 0))
  const entities = Array.isArray(opts.entities) ? opts.entities : []
  const wantSpeaker = String(opts.speaker || '').toLowerCase().trim()
  const wantScene = String(opts.scene || '').trim()
  const wantIdentity = String(opts.identity || '').trim()
  // 关掉「群聊房也存原文」之后，旧群帧不能再靠 channels.json 判——那个名单会
  // 因群房被移除/改名而漏掉；直接按帧自己记下的 scene 收口。
  const excludeGroup = opts.excludeGroup === true
  const audience = (index.entries || []).filter((e) =>
    (!sessionId || sameSessionId(e.sessionId, sessionId)) &&
    !exclude.has(bareSessionId(e.sessionId)) &&
    (!excludeGroup || String(e.scene || '') !== 'group') &&
    (!wantSpeaker || String(e.speaker || '来源不明').toLowerCase().includes(wantSpeaker)) &&
    (!wantScene || String(e.scene || 'unknown') === wantScene) &&
    // her 不是帧级 identity：一帧可能既有他的话又有她的回，按「含她的回合」算。
    (!wantIdentity || (wantIdentity === 'her' ? e.hasHer === true : String(e.identity || 'unknown') === wantIdentity)),
  )
  // 零命中时说的“档案最新到”必须是当前这双眼睛能看到的范围；
  // 拿全库最新时间会把她带到别的房间，误报“还没记到”。
  // 不用 Math.max(...list)：条目上万后参数个数会顶到 V8 上限直接抛栈溢出。
  let latestAt = 0
  for (const e of audience) {
    const ts = Number(e.ts) || 0
    if (ts > latestAt) latestAt = ts
  }
  const poolMeta = audience
    .filter((e) => e.ts >= from && e.ts <= until)
    .sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0))
  const scanMax = Math.max(1, Math.min(200000, Number(opts.scanLimit) || SEARCH_SCAN_MAX))
  const scanPool = poolMeta.length > scanMax ? poolMeta.slice(0, scanMax) : poolMeta
  const frameRows = await readFrameRows(root, scanPool)
  const pool = scanPool
    .map((e) => ({ ...e, ...(frameRows.get(String(e.id)) || {}) }))
    .filter((e) => !isCompactedSummaryEntry(e))
  let ownerWord = String(opts.ownerLabel || opts.ownerPronoun || '').trim()
  if (!ownerWord && root) {
    const rawCfg = await readJson(join(root, 'config.json'), null).catch(() => null)
    if (rawCfg?.owner && (rawCfg.owner.slotName || rawCfg.owner.pronoun)) {
      ownerWord = archiveOwnerLabel(rawCfg)
    }
  }
  let dfMap = null
  let scored = []
  const uniqueStrong = new Set()
  if (q) {
    for (const terms of variants) {
      for (const t of terms) if (isStrongTerm(t)) uniqueStrong.add(t)
    }
    const allQueryTerms = new Set()
    for (const terms of variants) {
      for (const t of terms) if (t) allQueryTerms.add(t)
    }
    const activeAliases = []
    for (const names of entities) {
      if (!Array.isArray(names) || !names.some((n) => allQueryTerms.has(n))) continue
      for (const n of names) {
        if (n && !allQueryTerms.has(n)) activeAliases.push(n)
      }
    }
    if (uniqueStrong.size > 0 || activeAliases.length > 0) {
      const needDf = uniqueStrong.size > 1 && pool.length > 1
      if (needDf) {
        dfMap = new Map()
        for (const t of uniqueStrong) dfMap.set(t, 0)
      }
      const candidates = []
      for (const e of pool) {
        const preText = frameText(e, ownerWord)
        const preLower = preText.toLowerCase()
        let hitStrong = false
        for (const t of uniqueStrong) {
          if (preLower.includes(t)) {
            hitStrong = true
            if (needDf) dfMap.set(t, (dfMap.get(t) || 0) + 1)
            else break
          }
        }
        const hitAlias = !hitStrong && activeAliases.some((a) => preLower.includes(a))
        if (hitStrong || hitAlias) candidates.push({ e, preText, preLower })
      }
      for (const c of candidates) {
        const hit = bestHit(c.e, variants, entities, q, {
          ownerWord,
          dfMap,
          poolLen: pool.length,
          preText: c.preText,
          preLower: c.preLower,
        })
        // 只靠「的/了/什么」这类虚词不算证据；至少一个实词或一个别名。
        if (hit.score > 0 && (hit.strong > 0 || hit.alias > 0)) {
          scored.push({ e: c.e, ...hit })
        }
      }
    }
  } else {
    scored = pool.map((e) => ({
      e,
      score: 0,
      matched: 0,
      alias: 0,
      strong: 0,
      coverage: 1,
      exact: false,
      excerpt: clip(frameText(e, ownerWord), EXCERPT_CHARS),
      terms: [],
    }))
  }
  const hasQueryTerms = variants.some((v) => v.length > 0)
  const hasStrongQueryTerm = uniqueStrong.size > 0
  const tooBroad = Boolean(q) && hasQueryTerms && !hasStrongQueryTerm && scored.length === 0
  scored.sort((a, b) => b.score - a.score || b.e.ts - a.e.ts)
  // 每间房命中多少条：房间表/「这间房还有 N 条」要用全量计数，
  // 不能只数当前这一页摆出来的。计数只遍历内存里的 scored，不额外读盘。
  const roomCounts = {}
  for (const hit of scored) {
    const sid = String(hit.e.sessionId || '')
    if (sid) roomCounts[sid] = (Number(roomCounts[sid]) || 0) + 1
  }
  // 计数只有 sessionId；房间名要让结果页能直接念出来。名字走同一张房间表，
  // 包括重名追加的「 · 2」，否则「这间房还有 N 条」会指向一个用户认不出的 id。
  let roomLabels = {}
  if (Object.keys(roomCounts).length) {
    const names = await readRoomNames(root).catch(() => ({}))
    const rooms = roomsFrom(index, names)
    for (const sid of Object.keys(roomCounts)) {
      const room = rooms.find((r) => sameSessionId(r.sessionId, sid))
      if (room) roomLabels[sid] = room.name
    }
  }
  const picked = opts._allScored === true ? scored : scored.slice(offset, offset + limit)
  const maxCoverage = scored.length
    ? scored.reduce((m, x) => (x.coverage > m ? x.coverage : m), 0)
    : 0
  const out = []
  const batches = picked.some(hit => hit.e.batch) ? await readBatches(root).catch(() => ({})) : {}
  const bySessionSeq = new Map()
  // 只为本页需要展开的房间建相邻帧索引。聚合查询和空页都不需要它。
  if (opts.expand !== false && picked.length) {
    const sessions = new Set(picked.map(hit => hit.e.sessionId))
    for (const e of index.entries || []) {
      if (e.sessionId && sessions.has(e.sessionId)) bySessionSeq.set(`${e.sessionId}:${e.seq}`, e)
    }
  }
  for (const hit of picked) {
    const e = hit.e
    const row = {
      ...e,
      coverage: q ? hit.coverage : 1,
      grade: !q ? 'all' : hit.exact ? 'exact' : hit.coverage >= 0.6 ? 'phrase' : 'weak',
      excerpt: hit.excerpt || clip(frameText(e, ownerWord), EXCERPT_CHARS),
      expanded: '',
    }
    const batch = e.batch ? batches[e.batch] : null
    row.batchStatus = batch?.status || ''
    if (opts.expand !== false) {
      try {
        const around = []
        const ownerWho = ownerWord ? fillOwner('{T}', ownerWord) : fillOwner('{T}')
        for (const delta of [-1, 1]) {
          let seqCursor = Number(e.seq) + delta
          let meta = bySessionSeq.get(`${e.sessionId}:${seqCursor}`)
          let f = meta ? ((await readFrameRow(root, meta)) || meta) : null
          let hops = 0
          while (meta && isCompactedSummaryEntry(f) && hops < 16) {
            seqCursor += delta
            meta = bySessionSeq.get(`${e.sessionId}:${seqCursor}`)
            f = meta ? ((await readFrameRow(root, meta)) || meta) : null
            hops += 1
          }
          if (!meta || !f || isCompactedSummaryEntry(f)) continue
          const who = Array.isArray(f.turns) && f.turns.length
            ? f.turns
                .map((t) => `${t.role === 'owner' ? ownerWho : t.role === 'her' ? '你' : (t.speaker || '来源不明')}：${t.text}`)
                .join('\n')
            : String(f.text || '')
          // 同一轮被 20000 字切块时 seq 相邻但 ts 相同，不能叫「前一轮」。
          const label = Number(f.ts) === Number(e.ts) ? '同一轮' : (delta < 0 ? '前一轮' : '后一轮')
          around.push(`${label}：${clip(who, AROUND_CHARS)}`)
        }
        row.expanded = around.join('\n')
      } catch {
        row.expanded = ''
      }
    }
    out.push(row)
  }
  return {
    query: q,
    total: scored.length,
    tooBroad,
    limit,
    offset,
    roomCounts,
    roomLabels,
    rows: out,
    maxCoverage,
    latestAt,
    until: Number.isFinite(until) ? until : 0,
    index,
    now,
    scanned: scanPool.length,
    truncated: poolMeta.length > scanPool.length,
  }
}

function whenLabel(ts) {
  const d = new Date(Number(ts) || 0)
  if (!Number.isFinite(d.getTime())) return ''
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function dateNoteOf(ts, now = nowMs()) {
  const value = Number(ts)
  if (!Number.isFinite(value)) return ''
  const one = 86400000
  const a = new Date(value)
  const b = new Date(now)
  const da = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime()
  const db = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime()
  const days = Math.round((db - da) / one)
  if (days < 0) return ''
  if (days === 0) return '（今天）'
  if (days === 1) return '（昨天）'
  if (days < 7) return `（${days} 天前）`
  if (days < 30) return `（${Math.floor(days / 7)} 周前）`
  if (days < 365) return `（${Math.floor(days / 30)} 个月前）`
  return `（${Math.floor(days / 365)} 年前）`
}

export function archiveStateLines(query, { notes = [], model = null, limit = 3 } = {}) {
  const q = String(query || '').trim()
  if (!q) return []
  const rawTerms = termsOf(q).filter(
    (t) => [...t].length >= 2 || (/[\u4e00-\u9fff]/.test(t) && !SINGLE_STOP.has(t) && !PARTICLE_STOP.has(t)),
  )
  if (!rawTerms.length) return []
  const matches = (text) => {
    const low = String(text || '').toLowerCase()
    return rawTerms.some((t) => low.includes(t))
  }
  const lines = []
  for (const n of Array.isArray(notes) ? notes : []) {
    if (!n || (!matches(n.text) && !matches(n.doneNote))) continue
    const ref = noteRef(n)
    const sup = n.supersededBy ? ` → 已接续至 ${String(n.supersededBy).trim()}` : ''
    const state = n.status === 'done'
      ? '已划掉'
      : n.status === 'dropped'
        ? '已放下'
        : n.due
          ? `进行中，到期 ${n.due}`
          : '进行中'
    lines.push(`便条 ${ref}「${clip(n.text, 32)}」（${state}）${sup}`)
    if (lines.length >= limit) return lines
  }
  const allBeliefs = Array.isArray(model?.beliefsHistory) && model.beliefsHistory.length
    ? model.beliefsHistory
    : Array.isArray(model?.beliefs)
      ? model.beliefs
      : []
  const seenBeliefIds = new Set()
  for (const b of allBeliefs) {
    if (!b || !b.id || seenBeliefIds.has(b.id)) continue
    if (!matches(b.text) && !matches(b.topic)) continue
    seenBeliefIds.add(b.id)
    const tag = b.status === 'active'
      ? (b.verdict === 'refined' ? '现行修订' : '现行判断')
      : b.status === 'refuted'
        ? '已推翻'
        : '已被新说法接替'
    lines.push(`判断 ${b.id}「${clip(b.text, 36)}」（${tag}）`)
    if (lines.length >= limit) return lines
  }
  return lines
}

export function renderArchive(result, { budget = QUERY_BUDGET, ownerPronoun = '他', ownerLabel = '', stateLines = null } = {}) {
  const ownerWord = fillOwner('{T}', ownerLabel || ownerPronoun)
  const head = '对话原文，不是当前判断。引用前先用 her_recall 核对现在算不算数；这里只回答「发生过什么」。'
  // 封存在别处的旧会话不会自己进来：不导入就永远搜不到。零命中时明说一句，
  // 免得把「没导入」当成「没发生过」。（2026-12-08，用户 m02401）
  const sealedHint = '（这里只翻已经导入的原文；更早的旧会话如果还封在别处，要先在设置页「对话原文」里导入。）'
  const extraState = Array.isArray(stateLines) ? stateLines : Array.isArray(result?.stateLines) ? result.stateLines : []
  const stateBlock = extraState.length ? `\n\n关联便条与当前判断：\n${extraState.slice(0, 3).map((l) => `- ${l}`).join('\n')}` : ''
  if (!result?.rows?.length) {
    // offset 翻过末尾不是「没有」：总数还在，只是这一页翻空了。说清楚，
    // 免得她把翻页翻空读成「档案里没发生过」。（2026-12-09，审计）
    const past = Number(result?.total) > 0 || Number(result?.offset) > 0
    if (past) {
      const all = Number(result?.total) || 0
      const off = Number(result?.offset) || 0
      return `${head}\n\n这一页没有更多了：共 ${all} 条，已经翻过 ${off} 条。想看前面，把 offset 调小或从 0 重来。`
    }
    const latest = Number(result?.latestAt) > 0 ? whenLabel(result.latestAt) : ''
    const capped = result?.truncated ? `（档案太多，这次只翻了最近 ${result.scanned} 条；更早的没翻，别当成没有）` : ''
    if (result?.tooBroad) {
      return `${head}\n\n查询词「${clip(result.query, 24)}」太宽（只有常用虚词或泛指词），按它没翻到具体原文，不是档案里没有；换个更具体的实词、人名或日期再试。${capped}${stateBlock}\n\n${sealedHint}`
    }
    if (latest && Number(result?.until) > Number(result?.latestAt) + 60000) {
      return `${head}\n\n档案最新到 ${latest}；你说的那段时间还没记到，不是没有。${capped}${stateBlock}\n\n${sealedHint}`
    }
    if (latest) {
      return `${head}\n\n档案里确实没有；档案最新到 ${latest}。别把「没翻到」读成「没发生」；换个更具体的词、人名或日期再试。${capped}${stateBlock}\n\n${sealedHint}`
    }
    return `${head}\n\n还没记下任何对话原文。别把「没翻到」读成「没发生」。${capped}${stateBlock}\n\n${sealedHint}`
  }
  if (result.query && Number.isFinite(result.maxCoverage) && result.maxCoverage > 0 && result.maxCoverage < MIN_COVERAGE) {
    const pct = Math.round(result.maxCoverage * 100)
    return `${head}\n\n没有很像的：${result.total} 条里最高只对上了 ${pct}% 的字面。换个词，或者把要翻的那句话说得更具体一点。${stateBlock}`
  }
  const lines = [head, '']
  let used = head.length + 1
  // 不给词时是按时间从近到远摆，不是「最相关」；把挑法说出来，
  // 免得被当成按问题找过（2026-12-09，用户转来反馈 m04566）。
  if (!result.query) {
    const hint = '（没给词，按时间从近到远摆；想按词找就给 query。）'
    lines.push(hint, '')
    used += hint.length + 1
  }
  for (const r of result.rows) {
    const fallback = Array.isArray(r.turns) && r.turns.length
      ? r.turns
          .map((t) => {
            const who = t.role === 'owner' ? ownerWord : t.role === 'her' ? '你' : (t.speaker || '来源不明')
            return `${who}：${t.text}`
          })
          .join('\n')
      : String(r.text || '')
    const excerpt = clip(r.excerpt || fallback, EXCERPT_CHARS)
    const context = r.expanded
      ? r.expanded.split('\n').map((line) => clip(line, AROUND_CHARS + 12)).join('\n')
      : ''
    const body = [excerpt, context].filter(Boolean).join('\n')
    const coverage = r.coverage != null && r.coverage < 1 ? `（对上 ${Math.round(r.coverage * 100)}% 的字面）` : ''
    const grade = !result.query
      ? ''
      : r.grade === 'exact'
        ? '【原文命中】'
        : r.grade === 'phrase'
          ? `【词组命中 ${Math.round((r.coverage || 0) * 100)}%】`
          : `【线索 ${Math.round((r.coverage || 0) * 100)}%，只当线索】`
    const dateNote = dateNoteOf(r.ts, result.now || nowMs())
    const room = r.room ? `｜${clip(r.room, 18)}` : ''
    const scene = r.scene && r.scene !== 'unknown' ? `｜${sceneLabel(r.scene)}` : ''
    // 行头也按 role 归一：书房 owner 帧存下来的 speaker 是「你」，照抄会让
    // 这条原文看起来像她自己的话。群聊的 third-party 说话人仍用存下来的名字。
    const whoLabel = r.identity === 'owner' ? ownerWord : r.identity === 'her' ? '你' : r.speaker
    const who = whoLabel ? `｜${clip(whoLabel, 18)}` : ''
    const batchLine = r.batchStatus && r.batchStatus !== 'done'
      ? `\n批次：${r.batch || '?'}（${r.batchStatus === 'running' ? '导入中' : r.batchStatus === 'cancelled' ? '已取消' : r.batchStatus === 'failed' ? '失败' : '未完成'}）`
      : ''
    const rel = r.related
    const related = rel
      ? `\n相关判断：${rel.id}｜${clip(rel.text, 60)}` +
        `\n状态：${rel.status || '旧话'}${rel.reviewAt ? `；重看：${rel.reviewAt}` : ''}` +
        (rel.prev ? `\n前一条：${clip(rel.prev.text, 60)}（${rel.prev.id}｜${rel.prev.status}）` : '') +
        (rel.next ? `\n后来改成：${clip(rel.next.text, 60)}（${rel.next.id}）` : '')
      : ''
    const add = `${grade}【${r.day}${room}${scene}${who}｜${r.id}】${coverage}${dateNote}\n${body}${r.tools?.length ? `\n工具：${r.tools.map((t) => `${t.name || '?'}${t.action && t.action !== t.name ? ` ${clip(t.action, 40)}` : ''} ${t.ok === true ? 'ok' : t.ok === false ? '失败' : '未确认'}${t.pointer ? `｜${clip(t.pointer, 80)}` : ''}`).join('；')}` : ''}${batchLine}${related}`
    if (used + add.length > budget) break
    lines.push(add, '')
    used += add.length
  }
  // 跨房时把「哪间房还有几条」摆出来，她才知道要往哪间房继续翻；按名字或 id 再查。
  const counts = result.roomCounts && typeof result.roomCounts === 'object' ? result.roomCounts : {}
  const labels = result.roomLabels || {}
  const hitRooms = Object.entries(counts).filter(([, n]) => Number(n) > 0)
  if (hitRooms.length > 1) {
    const tag = Number(result.offset) ? '共' : '还有'
    const parts = hitRooms.map(([sid, n]) => `${labels[sid] || sid} ${tag} ${n} 条`)
    lines.push(`（这次翻到 ${hitRooms.length} 间房：${parts.join('；')}。只看其中一间时带 room 或 sessionId，再用 offset 接着翻。）`)
  }
  const shown = result.rows.length + (Number(result.offset) || 0)
  if (result.total > shown) {
    // 默认 3 条是为了不让宽问题淹没上下文；她明确想多看时自己会把 limit 调大。
    const more = result.limit && result.limit < QUERY_MAX ? `；真想多看时把 limit 给到 ${QUERY_MAX}` : ''
    const where = hitRooms.length === 1 ? '这间房' : ''
    lines.push(`（${where}还有 ${result.total - shown} 条没摆出来${more}）`)
  }
  // 档案大到一次翻不完时，直说只翻了最近的一段，别让「没翻完」看起来像「没有」。
  if (result.truncated) lines.push(`（档案太多，这次只翻了最近 ${result.scanned} 条；更早的没翻，结果可能不全）`)
  return `${lines.join('\n').trim()}${stateBlock}`.trim()
}

/** trillion 没有“列出全部会话”，只查调用方给的 id。这里只从本地房间表拼 id。 */
export async function remoteConversationIds(root, fixed, cfg) {
  // trillion 的 conversationId 是插件里的短 id；宿主的 `session-` 前缀它不认。
  // 本地房间表还可能是带前缀的旧写法，统一抹掉再发。（2026-12-09，真机契约）
  const bare = trimmedSessionId
  const includeGroup = cfg?.archive?.includeGroup === true
  if (fixed) {
    const target = bare(fixed)
    if (!target) return { ids: [], capped: false }
    // 固定会话（群房/私聊房）也要过群聊开关：不能因为它不是“书房跨房查”
    // 就从 sessionId 这条缝里把群房原文递出去。（2026-12-10，阶段 4）
    // 家会话即使在 rooms 里标了 group 也不能挡——它本来就是书房。（2026-12-10，7c2dcdf）
    if (!includeGroup) {
      const rooms = await roomTable(root).catch(() => [])
      const channels = await readChannels(root).catch(() => [])
      const home = await readJson(join(root, 'home.json'), null).catch(() => null)
      const isHome = Boolean(home?.sessionId && sameSessionId(home.sessionId, target))
      const isGroupRoom = !isHome && (
        (Array.isArray(rooms) && rooms.some((r) => r && r.scene === 'group' && sameSessionId(r.sessionId, target))) ||
        (Array.isArray(channels) && channels.some((c) => c && c.scene === 'group' && sameSessionId(c.sessionId, target)))
      )
      // 两个调用点分别认 blocked 与 groupBlocked，同一次拒绝两个键都给，免得再分叉。
      if (isGroupRoom) return { ids: [], capped: false, groupBlocked: true, blocked: 'group' }
    }
    return { ids: [target], capped: false }
  }
  // 同一间房可能有带前缀和不带前缀的两条记录。群房标记不能被另一条的时间盖掉。
  const latest = new Map()
  const groups = new Set()
  const touch = (sid, ts, scene) => {
    const id = bare(sid)
    if (!id) return
    if (scene === 'group') groups.add(id)
    latest.set(id, Math.max(latest.get(id) ?? 0, Number(ts) || 0))
  }
  const rooms = await roomTable(root).catch(() => [])
  for (const r of rooms) touch(r.sessionId, r.lastAt, r.scene)
  const channels = await readChannels(root).catch(() => [])
  for (const c of channels) touch(c.sessionId, Date.parse(c.lastAt || c.at || ''), c.scene)

  // 只开 trillion 时，旧书房可能既没有本机帧也没有桥记录。只认换房时写下的这一步，
  // 不从时间猜上一间，也不把所有历史房间都加进来。固定房间的请求已在上面返回。
  const home = await readJson(join(root, 'home.json'), null).catch(() => null)
  const current = bare(home?.sessionId)
  const previous = current && home.status !== 'archived' ? bare(home.pressureRoomLinks?.[home.sessionId]) : ''
  const recent = [...latest].sort((a, b) => b[1] - a[1]).map(([id]) => id)
  const ids = [...new Set([current, previous, ...recent])]
    .filter((id) => id && (id === current || includeGroup || !groups.has(id)))
  return { ids: ids.slice(0, TRILLION_MAX_CONVERSATIONS), capped: ids.length > TRILLION_MAX_CONVERSATIONS }
}

function renderRemoteArchive(result) {
  const head = '对话原文，不是当前判断。这里走 trillion 的只读账本，展开时分来信、她的内容和工具回执。「不是她」可能来自不同的人。'
  const lines = [head, '']
  if (result.note) lines.push(`（${result.note}）`, '')
  if (result.capped) lines.push(TRILLION_ROOMS_NOTICE)
  if (result.truncated) lines.push('（trillion 只返回了部分结果，没翻到的不能当成「没有」。）')
  if (!result.rows.length) {
    if (result.tooBroad) {
      lines.push(`查询词「${clip(result.query, 24)}」太宽（只有常用虚词或泛指词），按它没翻到具体原文，不是档案里没有；换个更具体的实词或日期再试。`)
      return lines.join('\n').trim()
    }
    // 没结果时更要说清“只翻了哪一段”：8 房截断和 undated 都可能让它看起来像没有。
    if (result.undated > 0) {
      lines.push(`trillion 里这段有 ${result.undated} 条没有发生时间的旧块，默认没摆出来。要一起看就加 includeUndated:true。`)
    }
    if (result.indexState && result.indexState !== 'ready') {
      lines.push(`trillion 的索引现在不是 ready（${result.indexState}），这段可能没翻全。`)
    }
    if (!result.capped && !result.truncated && !(result.undated > 0) && (!result.indexState || result.indexState === 'ready')) {
      lines.push('trillion 原文账本里这段确实没有。别把「没翻到」读成「没发生」；换个更具体的词或日期再试。')
    }
    return lines.join('\n').trim()
  }
  for (const r of result.rows) {
    const room = r.room ? `｜${clip(r.room, 18)}` : ''
    const day = r.day || '时间不明'
    const when = r.ts ? `${day}${dateNoteOf(r.ts, result.now)}` : '时间不明（没有发生时间）'
    const body = [r.excerpt, r.expanded].filter(Boolean).join('\n')
    lines.push(`【${when}${room}｜${r.id}】`, body, '')
  }
  if (result.hasMore) {
    const next = Number.isFinite(result.nextOffset) ? result.nextOffset : Number(result.offset) + result.rows.length
    lines.push(`（还有更多；用 offset:${next} 接着翻。）`)
  }
  if (result.undated > 0) lines.push(`（另有 ${result.undated} 条没有发生时间的旧块，默认没摆；要一起看加 includeUndated:true。）`)
  return lines.join('\n').trim()
}

/**
 * provider=trillion 时的只读检索。和本地档案分开渲染：远端的摘要、身份口径、
 * 分页语义都不一样，混进 renderArchive 会让「原文命中」看起来像本机逐字比对。
 */
async function searchRemoteArchive(root, args, { cfg, sessionId, fromMs, toMs }) {
  const plan = remoteRolePlan({ speaker: args?.speaker, identity: args?.identity, scene: args?.scene })
  if (!plan.ok) return { ok: false, text: plan.error, total: 0 }
  const picked = await remoteConversationIds(root, sessionId, cfg)
  if (picked.blocked === 'group') {
    return { ok: false, text: '群房原文没有开档案；先在设置里打开「群聊房也存原文」。', total: 0 }
  }
  if (!picked.ids.length) {
    return {
      ok: false,
      text: 'trillion 模式要先说查哪间房（room 或 sessionId）；它没有“全库列出会话”的接口，不能一次翻所有房。',
      total: 0,
    }
  }
  let body
  try {
    body = buildSearchRequest({
      query: args?.query,
      conversationIds: picked.ids,
      days: args?.days,
      fromMs,
      toMs,
      limit: Math.min(QUERY_MAX, Math.max(1, Number(args?.limit) || QUERY_DEFAULT)),
      offset: args?.offset,
      includeUndated: args?.includeUndated === true,
      includeUnfolded: args?.includeUnfolded === true,
      excludeGroup: cfg?.archive?.includeGroup !== true,
      roles: plan.roles,
    })
  } catch (err) {
    return { ok: false, text: err?.message || '参数不对。', total: 0 }
  }
  const ep = readTrillionEndpoint()
  if (!ep.discovered) {
    return {
      ok: false,
      text: ep.originFound && !ep.tokenFound
        ? '找到了 trillion 的代理地址，但读不到 history-token。trillion 1.1.x 在 history.enabled=false 时不会写这个文件；先在它的设置里打开历史入口再重启。'
        : '没找到 trillion 的代理状态（proxy-origin / history-token）。先把 trillion 跑起来，或确认它的状态目录没被改。',
      total: 0,
    }
  }
  const client = makeTrillionClient({ origin: ep.origin, token: ep.token, tokenFile: ep.tokenFile })
  let json
  try {
    json = await client.search(body)
  } catch (err) {
    if (err instanceof TrillionError) return { ok: false, text: err.message, total: 0 }
    return { ok: false, text: `连不上 trillion（${ep.origin}）；确认代理还在跑。`, total: 0 }
  }
  const result = normalizeSearchResponse(json, { offset: Number(args?.offset) || 0 })
  const rooms = await roomTable(root).catch(() => [])
  const byRoom = new Map()
  for (const r of rooms) {
    byRoom.set(String(r.sessionId || ''), r)
    byRoom.set(bareSessionId(r.sessionId), r)
  }
  const slotName = slotNameOf(cfg)
  const ownerLabel = archiveOwnerLabel(cfg)
  for (const row of result.rows) {
    const room = byRoom.get(row.sessionId)
    row.room = room?.name || ''
    row.roomId = row.sessionId
    row.text = row.excerpt
  }
  if (args?.expand !== false) {
    // trillion 的 user 里混着主人和群友；开了群聊原文时不能把所有人都写成「你」。
    const userLabel = cfg?.archive?.includeGroup === true ? '不是她' : ownerLabel
    const ownerIds = Array.isArray(cfg?.bridge?.ownerIds) ? cfg.bridge.ownerIds : []
    const includeGroup = cfg?.archive?.includeGroup === true
    for (const row of result.rows) {
      if (!row.expandable) continue
      try {
        // `__tail__` 直接传 `blockId: '__tail__'`；按 ref 区间展开且超过 2,000 条时钳制到最新 2,000 条。
        // ref 必须是 {start,end} 对象（buildExpandRequest 里拼），单点给字符串会被代理判 400。
        const out = await client.expand(buildExpandRequest(row, { includeGroup }))
        row.expanded = formatExpandedMessages(out?.messages, out?.missing, {
          truncated: out?.truncated,
          ownerLabel: userLabel,
          slotName,
          ownerIds,
          includeGroup,
        })
      } catch (err) {
        row.expanded = err instanceof TrillionError && err.code === 'block_not_found'
          ? '（这个块被更高的摘要盖住了，只有摘要）'
          : '（原文没取到，只有摘要；可以稍后再翻）'
      }
    }
  }
  return {
    ok: true,
    items: result.rows.map((r) => ({ id: String(r.id || ''), sessionId: String(r.sessionId || ''), day: String(r.day || ''), ts: Number(r.ts) || null })),
    text: renderRemoteArchive({
      ...result,
      query: String(args?.query || '').trim(),
      note: plan.note,
      capped: picked.capped,
      now: nowMs(),
      offset: Number(args?.offset) || 0,
    }),
    total: result.total,
  }
}

async function aggregateRemoteArchive(root, args, { cfg, sessionId, fromMs, toMs }) {
  const plan = remoteRolePlan({ speaker: args?.speaker, identity: args?.identity, scene: args?.scene })
  if (!plan.ok) return { ok: false, text: plan.error, total: 0 }
  const picked = await remoteConversationIds(root, sessionId, cfg)
  if (picked.groupBlocked) {
    return { ok: false, text: '群房原文没有开档案；先在设置里打开「群聊房也存原文」。', total: 0 }
  }
  if (!picked.ids.length) {
    return {
      ok: false,
      text: 'trillion 模式要先说查哪间房（room 或 sessionId）；它没有“全库列出会话”的接口，不能一次翻所有房。',
      total: 0,
    }
  }
  const includeGroup = cfg?.archive?.includeGroup === true
  let body
  try {
    body = buildAggregateRequest({
      mode: args?.aggregate,
      query: args?.query,
      conversationIds: picked.ids,
      days: args?.days,
      fromMs,
      toMs,
      limit: Math.min(100, Math.max(1, Number(args?.limit) || 30)),
      includeUndated: args?.includeUndated === true,
      includeUnfolded: args?.includeUnfolded !== false,
      excludeGroup: !includeGroup,
      roles: plan.roles,
    })
  } catch (err) {
    return { ok: false, text: err?.message || '参数不对。', total: 0 }
  }
  const ep = readTrillionEndpoint()
  if (!ep.discovered) {
    return {
      ok: false,
      text: '没找到 trillion 的代理状态（proxy-origin / history-token）。先把 trillion 跑起来，或确认它的状态目录没被改。',
      total: 0,
    }
  }
  const client = makeTrillionClient({ origin: ep.origin, token: ep.token, tokenFile: ep.tokenFile })
  let json
  try {
    json = await client.aggregate(body)
  } catch (err) {
    if (err instanceof TrillionError) return { ok: false, text: err.message, total: 0 }
    return { ok: false, text: `连不上 trillion（${ep.origin}）；确认代理还在跑。`, total: 0 }
  }
  const total = Number(json?.summary?.totalMessages) || 0
  const ownerLabel = archiveOwnerLabel(cfg)
  return {
    ok: true,
    total,
    summary: json?.summary || null,
    text: renderRemoteAggregate(json, { note: plan.note, capped: picked.capped, ownerLabel, includeGroup }),
  }
}

export async function aggregateFrames(root, opts = {}) {
  const mode = ['count', 'by_day', 'timeline'].includes(String(opts.mode)) ? String(opts.mode) : 'count'
  const limit = Math.max(1, Math.min(100, Number(opts.limit) || 30))
  let ownerLabel = String(opts.ownerLabel || '').trim()
  if (!ownerLabel) {
    if (opts.ownerPronoun) {
      ownerLabel = fillOwner('{T}', opts.ownerPronoun)
    } else {
      const rawCfg = root ? await readJson(join(root, 'config.json'), null).catch(() => null) : null
      ownerLabel = (rawCfg?.owner && (rawCfg.owner.slotName || rawCfg.owner.pronoun))
        ? archiveOwnerLabel(rawCfg)
        : '对方'
    }
  }
  const res = await searchFrames(root, { ...opts, ownerLabel, _allScored: true, offset: 0, expand: false })
  const rows = [...(res.rows || [])].sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0))
  const daysSet = new Set()
  const byDayMap = new Map()
  for (const r of rows) {
    const dk = String(r.day || dayKey(r.ts))
    if (dk) {
      daysSet.add(dk)
      const cur = byDayMap.get(dk) || { key: dk, count: 0, sampleIds: [] }
      cur.count++
      if (cur.sampleIds.length < 3) cur.sampleIds.push(String(r.id || ''))
      byDayMap.set(dk, cur)
    }
  }
  const sortedDays = [...daysSet].sort()
  let maxDayGap = null
  for (let i = 1; i < sortedDays.length; i++) {
    const a = Date.parse(`${sortedDays[i - 1]}T00:00:00Z`)
    const b = Date.parse(`${sortedDays[i]}T00:00:00Z`)
    if (Number.isFinite(a) && Number.isFinite(b)) {
      const gap = Math.round((b - a) / 86400000)
      if (maxDayGap === null || gap > maxDayGap) maxDayGap = gap
    }
  }
  const summary = {
    total: res.total,
    sampled: rows.length,
    distinctDays: sortedDays.length,
    firstDay: sortedDays[0] || null,
    lastDay: sortedDays[sortedDays.length - 1] || null,
    maxDayGap,
  }
  const allBuckets = [...byDayMap.values()].sort((a, b) => a.key.localeCompare(b.key))
  const buckets = allBuckets.slice(0, limit)
  const timeline = rows.slice(0, limit).map((r) => {
    const whoLabel = r.identity === 'owner'
      ? ownerLabel
      : r.identity === 'her'
        ? '你'
        : String(r.speaker || '')
    return {
      id: String(r.id || ''),
      day: String(r.day || dayKey(r.ts)),
      ts: Number(r.ts) || 0,
      speaker: whoLabel,
      excerpt: clip(r.excerpt || frameText(r, ownerLabel), 120),
    }
  })
  const listTruncated = mode === 'by_day' ? allBuckets.length > limit : mode === 'timeline' ? rows.length > limit : false
  return {
    mode,
    query: res.query,
    tooBroad: Boolean(res.tooBroad),
    summary,
    buckets,
    timeline,
    truncated: Boolean(res.truncated) || listTruncated,
    scanTruncated: Boolean(res.truncated),
    scanned: res.scanned,
  }
}

/**
 * 第三方只读来源的检索结果 → 她读的回执。
 * 契约只有三样：`{ ok?, total?, text? }`；其余字段不解释、不合并进本地档案。
 * @param {any} source
 * @param {any} result
 */
function renderRegisteredArchive(source, result) {
  if (!result || typeof result !== 'object') {
    return { ok: false, text: '登记来源没有返回可读结果。', total: 0 }
  }
  if (result.ok === false) {
    return { ok: false, text: String(result.text || '登记来源拒绝了这次检索。'), total: 0 }
  }
  const body = String(result.text || '').trim()
  const total = Number(result.total) || 0
  return {
    ok: true,
    total,
    text: `对话原文，不是当前判断。这里走「${source.label || source.id}」的只读账本。\n${body || '（这次没翻到原文。）'}`,
  }
}

function renderArchiveAggregate(agg) {
  const s = agg.summary
  const head = '对话原文跨段聚合（在当前可见的已导入档案范围内汇总，不是当前判断）：'
  if (!s.total) {
    if (agg.tooBroad) {
      return `${head}\n查询词「${clip(agg.query, 24)}」太宽（只有常用虚词或泛指词），未做泛匹配统计；请换更具体的实词，或不传 query 直接汇总当前可见范围的全部原文。`
    }
    return `${head}\n这段范围内命中 0 条。`
  }
  const gap = s.maxDayGap !== null ? `，相邻两次最长隔了 ${s.maxDayGap} 天` : ''
  const span = s.firstDay && s.lastDay ? `（${s.firstDay} 至 ${s.lastDay}${gap}）` : ''
  const lines = [head, `共命中 ${s.total} 条，横跨 ${s.distinctDays} 天${span}。`]
  if (agg.mode === 'by_day' && agg.buckets.length) {
    lines.push('')
    for (const b of agg.buckets) {
      lines.push(`- ${b.key}：${b.count} 条${b.sampleIds.length ? `（例：${b.sampleIds.join(', ')}）` : ''}`)
    }
  } else if (agg.mode === 'timeline' && agg.timeline.length) {
    lines.push('')
    for (const it of agg.timeline) {
      lines.push(`- ${it.day}${it.speaker ? ` · ${it.speaker}` : ''} [${it.id}] ${it.excerpt}`)
    }
  }
  if (agg.scanTruncated) lines.push(`（档案超过单次扫描上限，仅统计了最近 ${agg.scanned} 条范围内的命中。）`)
  else if (agg.truncated) lines.push('（明细较多，展示列表已按 limit 截断；上方总条数与跨天数为完整汇总。）')
  return lines.join('\n')
}

function makeArchiveTool(root) {
  return defineTool({
    name: 'her_archive',
    description:
      '翻对话原文：以前说过什么、做过什么、调过什么工具。' +
      '当前这间房直接看上下文就够了；换过房、上下文被压缩、或想翻别的房，再用这个工具。' +
      '只读，不写判断，也不进身份段。翻到的是当时的话，不是现在的判断；' +
      '要确认她现在还认不认，用 her_recall。默认带前后各一轮；不要前后文传 expand:false。' +
      '默认先给最相关的 3 条；要更多就用 days/from/to 或 room/sessionId 缩到具体日期、房间再翻，一次最多 10 条。' +
      'trillion 原文账本模式没有“全库列会话”，要先给 room 或 sessionId；它也只分「她/不是她」，不能按名字或场合筛；具体看回执。' +
      '外部原文来源模式只传 query/sessionId/room/from/to/limit/includeUndated（默认 30 条）；days/speaker/scene/identity/offset/expand/aggregate 不支持，给了会被拒绝。',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要找的词或一句话。不传就按时间倒序看最近的原文。' },
        days: { type: 'number', description: '只看最近多少天；不传=全部。和 from 一起给时取更晚的起点，两个条件都生效。' },
        from: { type: 'string', description: '从哪天开始，YYYY-MM-DD；和 days 一起给时取更晚的起点。' },
        to: { type: 'string', description: '到哪天结束，YYYY-MM-DD；不传=到现在。' },
        sessionId: { type: 'string', description: '只看某一间房（房间 id）。' },
        room: { type: 'string', description: '按房间名找，例如「书房 · 11 月 2 日」；名字从房间表里来，和 sessionId 二选一。' },
        speaker: { type: 'string', description: '只看某个人说的话，例如「小月」「你」。' },
        scene: { type: 'string', description: '只看某种场合：desk（书房）/ private（私聊）/ group（群聊）/ external（外部）/ unknown（来源不明）。' },
        identity: { type: 'string', description: '只看某种身份：owner（对方）/ her（她自己）/ other（别人）/ unknown（不明）；her 按帧内是否有她的回话判断。' },
        limit: { type: 'number', description: `最多几条，默认 ${QUERY_DEFAULT}（aggregate 模式默认 30）；明确想多看时最多 ${QUERY_MAX}（aggregate 模式下最多 100）。` },
        offset: { type: 'number', description: '跳过前几条；结果说「还有 N 条」时用它接着翻。' },
        includeUndated: { type: 'boolean', description: '只在 trillion 模式且给了 days/from/to 时有效：把没有发生时间的旧块也带上；默认 false。' },
        includeUnfolded: { type: 'boolean', description: '只在 trillion 模式下有效：把近期尚未折叠进摘要块的最新原文也纳入检索；默认 aggregate 为 true、普通检索可传 true 开启。' },
        aggregate: { type: 'string', enum: ['count', 'by_day', 'timeline'], description: '可选：在当前可见的已导入档案范围内按条件汇总（count 命中条数与相邻最长间隔天数 / by_day 按天分布 / timeline 按时间顺序排摘录）；不传则照常返回原文摘录。' },
        expand: { type: 'boolean', description: '带前后各一轮，默认 true。' },
      },
      required: [],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          text: { type: 'string' },
          total: { type: 'number' },
          items: { type: 'array', items: { type: 'object' } },
        },
        required: ['ok', 'text'],
      },
      render: (_a, r) => [{ type: 'text', text: r?.text || '' }],
    },
    async execute(args, exec) {
      const { config: cfg } = await loadConfig(root)
      if (cfg?.archive?.enabled !== true) return { ok: false, text: '档案没开。', total: 0 }
      // Provider 只决定“以后还写不写”；已经写在 native 里的旧档案仍然能读。
      // 不然用户一装 trillion，之前攒的原文就全被锁死了。
      const provider = await resolveArchiveProvider(root, cfg)
      const providerNote = provider.id === 'native'
        ? ''
        : `（${provider.reason || '原文来源还没接上'}）\n`
      const who = checkCaller(root, exec, {
        herDir: paths(root).herDir,
        tool: 'her_archive',
        outsideOk: false,
        read: true,
        isHerSession: (sid) => isHerSessionId(sid, paths(root).herDir),
      })
      if (!who.ok) return { ok: false, text: who.why || '这条会话不在她屋里。', total: 0 }
      let events = []
      try {
        const loaded = await readEvents(root)
        events = Array.isArray(loaded?.events) ? loaded.events : []
      } catch {
        events = []
      }
      const scope = await archiveReadScope(root, who, cfg, { ctx: archiveCtx, exec, events })
      if (!scope.ok) return { ok: false, text: scope.why || '这里不能翻对话原文。', total: 0 }
      let sessionId = String(args?.sessionId || '')
      if (scope.fixed) {
        // 调用方给的 id 可能带 `session-` 前缀，和宿主里的短 id 是同一条房。
        if (sessionId && !sameSessionId(sessionId, scope.fixed)) {
          return { ok: false, text: '群房/私聊房只能翻本房原文；跨房请在书房里查。', total: 0 }
        }
        sessionId = scope.fixed
      }
      if (args?.room) {
        if (sessionId) return { ok: false, text: '房间名和 sessionId 二选一，不要同时给。', total: 0 }
        const found = await resolveRoomName(root, args.room)
        if (!found.ok) return { ok: false, text: found.why || '没找到这间房。', total: 0 }
        sessionId = found.room.sessionId
        // 群房/私聊房的固定视角只能翻本房；房间名不能把视角带到别的房。
        if (scope.fixed && !sameSessionId(sessionId, scope.fixed)) {
          return { ok: false, text: '群房/私聊房只能翻本房原文；跨房请在书房里查。', total: 0 }
        }
      }
      if (scope.all && sessionId && cfg?.archive?.includeGroup !== true) {
        // channels 只登记桥房；旧档案里可能还有只出现在房间表里的群房。
        // 两处都看一眼，别让「手工导入/旧索引留下的群房」从这条缝里漏出去。
        const channels = await readChannels(root).catch(() => [])
        const hitChannel = (Array.isArray(channels) ? channels : []).find((r) => r && sameSessionId(r.sessionId, sessionId))
        const archiveRooms = await roomTable(root).catch(() => [])
        const hitRoom = (Array.isArray(archiveRooms) ? archiveRooms : []).find((r) => r && sameSessionId(r.sessionId, sessionId))
        if (hitChannel?.scene === 'group' || hitRoom?.scene === 'group') {
          return { ok: false, text: '群房原文没有开档案；先在设置里打开「群聊房也存原文」。', total: 0 }
        }
      }
      const fromMs = args?.from ? dayStartMs(args.from) : NaN
      const toMs = args?.to ? dayStartMs(args.to) : NaN
      if (args?.from && !Number.isFinite(fromMs)) return { ok: false, text: '开始日期要写成 YYYY-MM-DD。', total: 0 }
      if (args?.to && !Number.isFinite(toMs)) return { ok: false, text: '结束日期要写成 YYYY-MM-DD。', total: 0 }
      if (Number.isFinite(fromMs) && Number.isFinite(toMs) && fromMs > toMs) {
        return { ok: false, text: '开始日期不能晚于结束日期。', total: 0 }
      }
      // provider=trillion 时本地不写帧，读也要走远端；回执单独渲染，
      // 免得把远端的摘要命中写成“本机原文命中”。（2026-12-09，用户 m06556）
      // 只是「检测到 trillion、还没选」时不能把本地旧档案锁死：那种情况
      // provider.needsChoice=true，写路径已经停写，读路径照旧读本机。
      // 只有用户明确选了 provider=trillion 才改走远端。（2026-12-09，用户 m06556）
      if (provider.id === 'trillion' && provider.needsChoice !== true) {
        if (!provider.available) return { ok: false, text: provider.reason || 'trillion 原文账本没接上。', total: 0 }
        if (args?.aggregate) {
          return await aggregateRemoteArchive(root, args, { cfg, sessionId, fromMs, toMs })
        }
        return await searchRemoteArchive(root, args, { cfg, sessionId, fromMs, toMs })
      }
      // 第三方登记的只读原文来源：它自己实现 search，本插件只渲染，不写、不合并。
      // 登记来源拿不到或抛错时直接说清楚，不回退 native 读一份不同源的原文。
      // （2026-12-14，用户 m06838）
      if (provider.source) {
        if (!provider.available) return { ok: false, text: provider.reason || '这个原文来源现在不可用。', total: 0 }
        // 外部来源契约只认 query/sessionId/room/from/to/limit/includeUndated；
        // 其它筛选以前静默丢掉，她以为按条件筛过，拿回的是全量（2026-12-17，审计 G31-09）。
        const unsupported = ['days', 'speaker', 'scene', 'identity', 'offset', 'expand', 'aggregate']
          .filter((k) => args?.[k] !== undefined && args?.[k] !== null)
        if (unsupported.length) {
          return {
            ok: false,
            text: `这个外部原文来源不支持这些筛选：${unsupported.join(' / ')}；它只支持 query/sessionId/room/from/to/limit/includeUndated。`,
            total: 0,
          }
        }
        try {
          const result = await provider.source.search({
            query: String(args?.query ?? ''),
            sessionId,
            room: String(args?.room ?? ''),
            from: String(args?.from ?? ''),
            to: String(args?.to ?? ''),
            limit: Number(args?.limit) || 30,
            includeUndated: args?.includeUndated === true,
          })
          return renderRegisteredArchive(provider.source, result)
        } catch (err) {
          return {
            ok: false,
            text: `「${provider.label || provider.id}」检索失败：${String(/** @type {any} */ (err)?.message ?? err).slice(0, 160)}`,
            total: 0,
          }
        }
      }
      const excludeSessionIds = scope.all && cfg?.archive?.includeGroup !== true ? scope.groupSessions : []
      const ownerLabel = archiveOwnerLabel(cfg)
      // 实体表只用来抬「同一个人换个叫法」的帧，不新增关键词、不改原文。
      // 读失败就退回纯词面，别让别名把它拖红。
      let model = null
      let entities = []
      try {
        model = deriveSelf(events)
        entities = entityTable(events, model)
      } catch {
        // 只少一层别名加权，不影响原文检索。
      }
      if (args?.aggregate) {
        const agg = await aggregateFrames(root, {
          mode: args.aggregate,
          query: args?.query,
          days: args?.days,
          since: Number.isFinite(fromMs) ? fromMs : 0,
          until: Number.isFinite(toMs) ? toMs + 86399999 : 0,
          sessionId,
          excludeSessionIds,
          excludeGroup: cfg?.archive?.includeGroup !== true,
          speaker: args?.speaker,
          scene: args?.scene,
          identity: args?.identity,
          limit: args?.limit,
          entities,
          ownerLabel,
        })
        return {
          ok: true,
          total: agg.summary.total,
          items: agg.timeline.map((t) => ({ id: t.id, day: t.day, ts: t.ts })),
          text: providerNote + renderArchiveAggregate(agg),
        }
      }
      const result = await searchFrames(root, {
        query: args?.query,
        days: args?.days,
        since: Number.isFinite(fromMs) ? fromMs : 0,
        until: Number.isFinite(toMs) ? toMs + 86399999 : 0,
        sessionId,
        excludeSessionIds,
        excludeGroup: cfg?.archive?.includeGroup !== true,
        speaker: args?.speaker,
        scene: args?.scene,
        identity: args?.identity,
        limit: args?.limit,
        offset: args?.offset,
        expand: args?.expand !== false,
        entities,
        ownerLabel,
      })
      // 房间名只在读出口补，不写进 frame；档案仍然可搬到别的机器。
      // 用房间表而不是 roomTitleMap：旧房没有 home/channels 标题时也要有
      // 「书房 · 11 月 2 日」这种能让人认出来的名字。（2026-12-09，用户 m03783）
      const rooms = await roomTable(root).catch(() => [])
      const byRoom = new Map(rooms.map((r) => [r.sessionId, r]))
      for (const row of result.rows) {
        const room = byRoom.get(String(row.sessionId || ''))
        row.room = room?.name || ''
        row.roomId = row.sessionId || ''
      }

      // 相关判断只做“有 refs 对得上”的一行，不按文本猜。这样她翻到旧话时
      // 知道当时认过什么，但不会把档案变成第二套判断库。
      try {
        if (!model) {
          model = deriveSelf(events)
        }
        for (const row of result.rows) {
          for (const ref of Array.isArray(row.refs) ? row.refs : []) {
            const hit = relatedChain(model, ref)
            if (hit) {
              row.related = hit
              break
            }
          }
        }
      } catch {
        // 派生失败只少一行指针，不影响原文检索。
      }
      let stateLines = []
      if (scope.mode !== 'group' && args?.scene !== 'group' && String(args?.query ?? '').trim()) {
        try {
          if (!model) model = deriveSelf(events)
          const notes = await readNotes(root).catch(() => [])
          stateLines = archiveStateLines(args.query, { notes, model })
        } catch {
          stateLines = []
        }
      }
      return {
        ok: true,
        items: result.rows.map((r) => ({ id: String(r.id || ''), sessionId: String(r.sessionId || ''), day: String(r.day || ''), ts: Number(r.ts) || null })),
        text: providerNote + renderArchive(result, { ownerLabel, stateLines }),
        total: result.total,
      }
    },
  })
}

export function registerArchive(ctx, deps = {}) {
  archiveCtx = ctx
  archiveRoot = deps.root || rootDir()
  if (archiveHandle) disposeArchive()
  if (deps.enabled === false) return null
  // 启动时不 await：先让插件立起来，第一次真正写之前再等 writer 锁结果。
  void ensureArchiveWriter(archiveRoot).catch(() => {})
  archiveHandle = withUseDuringRegistration(ctx, archiveRoot, () => {
    const tool = makeArchiveTool(archiveRoot)
    return ctx.tools.register(tool)
  })
  noteRegisteredTool('her_archive')
  return archiveHandle
}

export function disposeArchive() {
  const h = archiveHandle
  archiveHandle = null
  try {
    if (typeof h === 'function') h()
    else if (h && typeof h.dispose === 'function') h.dispose()
  } catch {
    // 卸载失败不阻塞设置页；下次保存会再试。
  }
  releaseArchiveWriter(archiveRoot)
  forgetRegisteredTool('her_archive')
}

export function syncArchive(root = rootDir(), enabled = false) {
  if (!archiveCtx) return { ok: false, on: false, changed: false, why: 'no-context' }
  const was = Boolean(archiveHandle)
  const on = enabled === true
  if (was === on) return { ok: true, on, changed: false }
  if (!on) {
    disposeArchive()
    return { ok: true, on: false, changed: true }
  }
  registerArchive(archiveCtx, { root, enabled: true })
  return { ok: true, on: true, changed: true }
}

export function archiveEnabled(root, cfg) {
  return cfg?.archive?.enabled === true && Boolean(root)
}

export function archiveSessionHash(sessionId) {
  return createHash('sha256').update(String(sessionId || '')).digest('hex').slice(0, 12)
}
