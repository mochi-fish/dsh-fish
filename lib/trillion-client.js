/**
 * trillion-context v1 history 的只读 HTTP 客户端。
 *
 * 为什么单独一层：状态目录、proxy-origin、history-token 都是代理自己的事；
 * archive.js 不该知道端口怎么发现、401 为什么要重读 token。这里只发请求、
 * 把错误码翻译成可读原因，不写任何文件、不碰 DSH 会话。
 *
 * 边界：只走回环；不读代理内部 index.db；不把 search_context 的结果灌进来。
 */
// @ts-check
import fs from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const TRILLION_DEFAULT_ORIGIN = 'http://127.0.0.1:18787'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

/**
 * 只接受本机回环 origin（2026-12-18，审计 G16-01）。
 *
 * 发现逻辑读的是磁盘上的 proxy-origin / instances 文件，客户端还会带口令发请求；
 * 非回环地址（哪怕只是被别的进程写进了状态目录）不能连，也不能把 token 送出去。
 */
export function loopbackOrigin(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    if (!LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) return ''
    return url.origin
  } catch {
    return ''
  }
}

export class TrillionError extends Error {
  constructor(message, { code = 'trillion_error', status = 0, body = null } = {}) {
    super(message)
    this.name = 'TrillionError'
    this.code = code
    this.status = status
    this.body = body
  }
}

/** 兼容从 billion-context 升上来的机器：先找 trillion，再找旧目录。 */
export function trillionStateDirs({ env = process.env, home = homedir() } = {}) {
  const dirs = []
  const push = (dir) => {
    const value = String(dir || '').trim()
    if (value && !dirs.includes(value)) dirs.push(value)
  }
  if (env.TRILLION_HOME) {
    // 1.1.0 起 TRILLION_HOME 是「安装根」，状态在 <home>/state；直接把根当状态目录
    // 会找不到 proxy-origin/history-token，然后静默回落到 XDG 的旧代理。
    // 根目录仍保留在候选里，兼容把 TRILLION_HOME 直接指到 state 的老用法。
    // 设了 TRILLION_HOME 就只认它：再往 XDG / ~/.local/state 回落，会在临时
    // home 还没落状态文件时连到旧代理，用户以为是新代理。（2026-12-09，用户 m09438）
    push(join(env.TRILLION_HOME, 'state'))
    push(env.TRILLION_HOME)
    return dirs
  }
  if (env.XDG_STATE_HOME) {
    push(join(env.XDG_STATE_HOME, 'trillion-context'))
    push(join(env.XDG_STATE_HOME, 'billion-context'))
  }
  push(join(home, '.local', 'state', 'trillion-context'))
  push(join(home, '.local', 'state', 'billion-context'))
  return dirs
}

function readText(path) {
  try {
    return fs.readFileSync(path, 'utf8').trim()
  } catch {
    return ''
  }
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    // Windows 上对别的用户/受保护进程会报 EPERM；它仍活着，不能当死进程丢掉。
    return Boolean(err && err.code === 'EPERM')
  }
}

/**
 * 读 instances/<uuid>.json：
 * 1.1.x 的原生代理把实例写在 state/instances 下，字段 origin/pid/startedAt/lane/portReleasedAt。
 * 这里只负责“哪一个还活着、最新的是谁”：先取同 lane（DSH 这条线默认 dsh），
 * 没有同 lane 时只回落到没有 lane 的手动 daemon，绝不把 claude/codex 的代理当成我们的。
 * portReleasedAt 存在表示监听已关、进程还在排空，不能算活入口。
 */
function readLiveInstance(dir, { isAlive = pidAlive, lane = 'dsh' } = {}) {
  const instancesDir = join(dir, 'instances')
  let names = []
  try {
    names = fs.readdirSync(instancesDir).filter((name) => name.endsWith('.json'))
  } catch {
    return null
  }
  const live = []
  for (const name of names) {
    const file = join(instancesDir, name)
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      const origin = loopbackOrigin(parsed?.origin)
      if (!origin) continue
      if (parsed.pid !== undefined && !isAlive(Number(parsed.pid))) continue
      // 优雅退出会先关监听、再排空连接；这个字段在就说明端口已经不能用了。
      if (parsed.portReleasedAt !== undefined && parsed.portReleasedAt !== null) continue
      live.push({
        origin,
        lane: typeof parsed.lane === 'string' ? parsed.lane.trim() : '',
        startedAt: Number(parsed.startedAt) || 0,
        pid: Number(parsed.pid) || 0,
        file,
        mtimeMs: fs.statSync(file).mtimeMs,
      })
    } catch {
      // 代理正在写的半截 JSON：跳过，下一轮再读。
    }
  }
  if (live.length === 0) return null
  const newest = (rows) => rows.sort((a, b) => (b.startedAt - a.startedAt) || (b.mtimeMs - a.mtimeMs))[0]
  const sameLane = live.filter((row) => row.lane === lane)
  const manualLane = live.filter((row) => !row.lane)
  const pool = sameLane.length > 0 ? sameLane : manualLane
  return pool.length > 0 ? newest(pool) : null
}

/** proxy-origin 只作回落；JSON 形态也按 instances 的判据校验，不能把别的 lane 当成自己。 */
function proxyOriginOf(text, isAlive) {
  const raw = String(text || '').trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw)) return loopbackOrigin(raw)
  try {
    const parsed = JSON.parse(raw)
    const origin = loopbackOrigin(parsed?.origin)
    if (!origin) return ''
    const lane = typeof parsed?.lane === 'string' ? parsed.lane.trim() : ''
    if (lane && lane !== 'dsh') return ''
    if (parsed.pid !== undefined && !isAlive(Number(parsed.pid))) return ''
    if (parsed.portReleasedAt !== undefined && parsed.portReleasedAt !== null) return ''
    return origin
  } catch {
    return ''
  }
}

/**
 * 找状态目录、读基地址与口令。
 * 1.1.x 的推荐顺序：先看 instances/ 里同 lane 的活实例，读不到再回落 proxy-origin。
 * proxy-origin 是多 lane 共享、后写覆盖的；反过来优先会连到别的 lane 的代理。
 * 都读不到时退回 18787，但仍标记 discovered=false，让上层能说“端口是猜的”。
 */
export function readTrillionEndpoint({ env = process.env, home = homedir(), isAlive = pidAlive } = {}) {
  const dirs = trillionStateDirs({ env, home })
  for (const dir of dirs) {
    const originFile = join(dir, 'proxy-origin')
    const tokenFile = join(dir, 'history-token')
    const originText = readText(originFile)
    const token = readText(tokenFile)
    const instance = readLiveInstance(dir, { isAlive })
    if (!originText && !instance && !token) continue
    let origin = TRILLION_DEFAULT_ORIGIN
    let discovered = false
    let source = ''
    let liveInstanceFile = ''
    if (instance) {
      origin = instance.origin
      discovered = true
      source = 'instance'
      liveInstanceFile = instance.file
    }
    if (!discovered && originText) {
      const fallback = proxyOriginOf(originText, isAlive)
      if (fallback) {
        origin = fallback
        discovered = true
        source = 'proxy-origin'
      }
    }
    return {
      dir,
      origin,
      token,
      tokenFile,
      originFile,
      originFound: Boolean(originText) || Boolean(instance),
      tokenFound: Boolean(token),
      discovered: discovered && Boolean(token),
      source,
      instanceFile: liveInstanceFile,
    }
  }
  return {
    dir: dirs[0] || '',
    origin: TRILLION_DEFAULT_ORIGIN,
    token: '',
    tokenFile: dirs[0] ? join(dirs[0], 'history-token') : '',
    originFile: dirs[0] ? join(dirs[0], 'proxy-origin') : '',
    originFound: false,
    tokenFound: false,
    discovered: false,
  }
}

function parseBody(text) {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return { raw: text.slice(0, 500) }
  }
}

function errorFrom(res, body) {
  const code = String(body?.error || `http_${res.status}`)
  const reason = body?.reason ? `（${body.reason}）` : ''
  const map = {
    forbidden_audience: 'audience 不是 owner，trillion 拒绝了。',
    method_not_allowed: '请求方法不对。',
    internal_error: 'trillion 内部错误。',
    block_not_found: '这个块已经重折，按 ref 也找不到。',
    index_unavailable: 'trillion 的索引读不了。',
    storage_busy: 'trillion 的存储正忙。',
    unauthorized: 'trillion 口令不对。',
  }
  const text = map[code] || `trillion 返回 ${res.status}${reason}。`
  return new TrillionError(text, { code, status: res.status, body })
}

/**
 * @param {{origin?:string, token?:string, tokenFile?:string, fetchImpl?:Function, timeoutMs?:number}} opts
 */
export function makeTrillionClient({
  origin = TRILLION_DEFAULT_ORIGIN,
  token = '',
  tokenFile = '',
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('当前 Node 没有 fetch；trillion 客户端需要 Node 18+。')
  }
  const base = loopbackOrigin(origin || TRILLION_DEFAULT_ORIGIN)
  if (!base) {
    throw new TrillionError('trillion 只连接本机回环地址，已拒绝非本机 origin。', { code: 'trillion_non_loopback' })
  }
  let currentToken = String(token || '')

  async function request(path, { method = 'GET', body = null, retryAuth = true } = {}) {
    const send = async (tok) => {
      const headers = { 'x-trillion-token': tok }
      if (body != null) headers['content-type'] = 'application/json'
      const res = await fetchImpl(base + path, {
        method,
        headers,
        body: body == null ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      })
      const text = await res.text()
      return { res, body: parseBody(text) }
    }
    let out = await send(currentToken)
    if (out.res.status === 401 && retryAuth && tokenFile) {
      const fresh = readText(tokenFile)
      if (fresh && fresh !== currentToken) {
        currentToken = fresh
        out = await send(currentToken)
      }
    }
    if (!out.res.ok) throw errorFrom(out.res, out.body)
    return out.body
  }

  return {
    origin: base,
    hasToken: Boolean(currentToken),
    /** health 的 503 是“还没好”，不是致命错误；这里原样返回 body。 */
    async health() {
      const res = await fetchImpl(base + '/__trillion/v1/history/health', {
        headers: { 'x-trillion-token': currentToken },
        signal: AbortSignal.timeout(timeoutMs),
      })
      const body = parseBody(await res.text())
      if (res.ok || res.status === 503) return { status: res.status, body }
      throw errorFrom(res, body)
    },
    search(searchBody) {
      return request('/__trillion/v1/history/search', { method: 'POST', body: searchBody })
    },
    expand(expandBody) {
      return request('/__trillion/v1/history/expand', { method: 'POST', body: expandBody })
    },
    aggregate(aggBody) {
      return request('/__trillion/v1/history/aggregate', { method: 'POST', body: aggBody })
    },
  }
}
