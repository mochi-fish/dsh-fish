// @ts-check
/**
 * store.js —— 状态库读写（只追加，不改写）
 *
 * 目录结构（~/.dsh-fish）：
 *   events.jsonl   事件流，一行一条，永远只追加
 *   state.json     派生快照（可随时由 events.jsonl 重算删除，不是真相源）
 *   owner.json     主人身份（mid / 昵称 / cookie），0644→0600
 *   diary/YYYY-MM-DD.md   她的日记（可见性由设置决定）
 *   out/YYYY-MM-DD.md     刷站报告
 *
 * 铁律：state.json 是**派生品**。任何「改 state 就当改了她」的写法都不允许。
 *       rebuild() 必须能从 events.jsonl 完全复原，这条由 test 守住。
 *
 * API 全部 async：原子写用「写 tmp → rename」，避免断电留半行。
 */

import { randomBytes } from 'node:crypto'
import { promises as fs, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { cleanText } from './clip.js'
import { validateEvent } from './schema.js'
import { defaultRoot, readLocationSync, movedTo, MOVED_NOTE } from './locate.js'
import { logLine } from './log.js'
import { bumpConfigStamp } from './configstamp.js'
import { emitMemoryEvent } from './memory-events.js'
import { withFileLock } from './filelock.js'
import { markEventSnapshot } from './eventtoken.js'
import { rootKeyForCompare } from './rootkey.js'

/**
 * 状态库的根目录。
 *
 * 2026-10-28（用户 m06510）：加一层「迁移指针」——用户可以把整个数据目录搬到
 * D 盘 / E 盘，位置记在 `~/.dsh-fish-location.json`（在数据目录**之外**，
 * 否则搬家时门牌号会被一起搬走）。这里必须保持**同步**：它被
 * `paths(root = rootDir())` 这种默认参数调用，几十处，不可能全改成 await。
 *
 * 顺序：环境变量 → 指针文件 → `~/.dsh-fish`。指针坏了等于没迁过，不抛。
 */
export function rootDir() {
  return process.env.DSH_FISH_HOME || readLocationSync() || defaultRoot()
}

export function paths(root = rootDir()) {
  return {
    root,
    events: join(root, 'events.jsonl'),
    state: join(root, 'state.json'),
    owner: join(root, 'owner.json'),
    config: join(root, 'config.json'),
    diaryDir: join(root, 'diary'),
    outDir: join(root, 'out'),
    // 她自己的房间：会话 cwd 指向这里，**不是 root**。
    // 理由（原实现与 B 文档矛盾，已修）：cwd=root 等于让她站在自己的
    // events.jsonl / config.json 旁边，`cat` 一下就读到全部历史与参数，
    // 而 N3「读自己的参数」本该是做不到的。给她一个空目录，状态库是它的**父目录**，
    // 仍需主动 `cd ..` 才能碰到——把「顺手看见」降级成「刻意去找」。
    //
    // 2026-10-23 P3 修订：这个目录**就是** `home/`，不再单独开 `her/`。
    // 原因：她的身份文件原本是 `home/AGENTS.md`（宿主每轮重读 cwd 链上的它），
    // 而 P3 之后她的会话 = home 工作区里那个「跟她说话」的会话，cwd 由宿主定在 `home/`。
    // 曾经 `her/` 与 `home/` 并存：主路径没问题（会话已存在，cwd 参数被忽略），
    // 但**降级路径**（宿主没有 workspaceRegistry，退回每天一个 `fish-talk-*` 会话）
    // 会把 cwd 定在 `her/` —— 那里没有身份文件，她一降级就**没有身份**。
    // 2026-10-25 起身份改走 systemPrompt.section（`home/她的身份.md` 只是落盘副本），
    // 不再依赖 cwd 链，但两个目录仍然合一——她住在自己的房间里这件事没变。
    // 两个目录合一，降级路径也落在有身份文件的房间里。
    herDir: join(root, 'home'),
  }
}

// 2026-11-21（用户 m00612）：events.jsonl 偶发「silent 分支跑了、事件没落盘」。
// 失败点在 `ensureDir`：它在 `appendEvent` 的 try 外，抛错时连「事件没写进去」
// 都不会打；调用方又普遍 `.catch(() => {})`，于是整条静默丢写。
// Windows 上目录被另一个句柄/杀软短暂占住会返回 EPERM/EACCES/EBUSY，隔几十毫秒
// 重试通常就过——和 writeAtomic 的 rename 重试同一个理由。
// 只重试这类瞬时错误；目录被一个文件占住（EEXIST/ENOTDIR）重试没用，直接抛。
const ENSURE_WAIT = [0, 20, 60, 120]
const ENSURE_RETRY = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY', 'EAGAIN'])

async function ensureDir(dir) {
  for (let i = 0; i < ENSURE_WAIT.length; i++) {
    if (ENSURE_WAIT[i]) await new Promise((r) => setTimeout(r, ENSURE_WAIT[i]))
    try {
      await fs.mkdir(dir, { recursive: true })
      return
    } catch (err) {
      if (!ENSURE_RETRY.has(err?.code) || i === ENSURE_WAIT.length - 1) throw err
    }
  }
}

/**
 * 建好（并返回）她自己的工作目录。会话 cwd 用它，不用 root。
 * 幂等：目录已存在就直接返回。
 */
export async function ensureHer(root = rootDir()) {
  const dir = paths(root).herDir
  await ensureDir(dir)
  return dir
}

/**
 * 原子写：写 tmp 再 rename（同盘 rename 是原子的）。
 *
 * Windows 上 rename 覆盖目标时，若目标正被另一个句柄读（宿主读 home.json、
 * 杀软扫目录、另一个进程 readJson），会偶发 EPERM/EACCES/EBUSY —— 不是权限
 * 问题，隔几十毫秒重试就好。以前这里不重试，失败被上层 catch 吞掉，表现为
 * home.json 偶发丢写（turns 停住、wokeFor 不见了），只在机器忙时才复现。
 */
const RENAME_WAIT = [0, 20, 60, 120, 240]
const RENAME_RETRY = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'])

export async function writeAtomic(file, text, mode) {
  await ensureDir(dirname(file))
  // 随机后缀：同一进程同一毫秒的两次写不能共用一个临时文件，否则内容会交错，写出坏 JSON
  const tmp = `${file}.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}.tmp`
  // 写 tmp 自己失败（盘满、权限、目录被删）时把半截临时文件清掉：
  // 只清理 rename 失败那份，会在磁盘上越积越多写坏的 .tmp（2026-12-18 审计 G04-12）。
  try {
    await fs.writeFile(tmp, text, 'utf8')
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => {})
    throw err
  }
  if (mode) await fs.chmod(tmp, mode).catch(() => {})
  for (let i = 0; i < RENAME_WAIT.length; i++) {
    if (RENAME_WAIT[i]) await new Promise(r => setTimeout(r, RENAME_WAIT[i]))
    try {
      await fs.rename(tmp, file)
      return
    } catch (err) {
      const last = i === RENAME_WAIT.length - 1
      if (!RENAME_RETRY.has(err?.code) || last) {
        await fs.rm(tmp, { force: true }).catch(() => {})
        throw err
      }
    }
  }
}

/**
 * 按文件排队的「读整份 → 改一项 → 写回去」。
 *
 * writeAtomic 只保证盘上那份不是半截；两次读-改-写并发时，两边读到的是同一份
 * 旧快照，后落盘的那份照样把先落盘的整个盖掉，而两边都回 ok、没有任何痕迹。
 * home.json / channels.json 原先各有一条进程内的 promise 链；便条、约定、
 * 最近对话、交接句、config.json 与日记使用此处的共用队列。
 * 现在这些台账统一按文件排队：同一个文件的 fn 顺序执行，不同文件互不等待。
 *
 * 用法：把「读 + 改 + 写」整段放进 fn。fn 抛错只让这一次调用失败，不堵后面的。
 * **fn 里不要再对同一个文件调 mutateJson**（会等自己，永远不返回）。
 * 只管进程内；跨进程仍然只有 withFileLock 那几处。
 */
const jsonQueues = new Map()

function queueKey(file) {
  return rootKeyForCompare(file, { absolute: true })
}

export function mutateJson(file, fn) {
  const key = queueKey(file)
  const prev = jsonQueues.get(key) ?? Promise.resolve()
  const run = prev.then(fn, fn)
  const tail = run.then(() => {}, () => {})
  jsonQueues.set(key, tail)
  // 排空了就把这一项拿掉：日记一天一个文件名，不清的话 Map 只增不减。
  tail.then(() => { if (jsonQueues.get(key) === tail) jsonQueues.delete(key) })
  return run
}

// issue #38：手改过的 JSON 常带 UTF-8 BOM（PowerShell 5.1 的
// `Set-Content -Encoding UTF8`、记事本「带 BOM 的 UTF-8」都会写）。
// `JSON.parse` 见到 BOM 直接抛 SyntaxError，于是**内容完好的文件**被下面的
// 坏文件分支改名成 `.corrupt.<时间>`，config.json 退回全默认、owner.json 变 null、
// home.json 直接新建一条会话——用户以为自己的改动丢了。
// 只剥开头这一个字符；不动其余内容，也不改行号之外的任何字节。
export function stripBom(text) {
  return typeof text === 'string' && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

export async function readJson(file, fallback = null, { repair = true, onCorrupt = null } = {}) {
  try {
    return JSON.parse(stripBom(await fs.readFile(file, 'utf8')))
  } catch (err) {
    if (/** @type {any} */ (err).code === 'ENOENT') return fallback
    // 坏文件不静默吞：留证据，返回 fallback 让上层能用
    if (err instanceof SyntaxError) {
      if (typeof onCorrupt === 'function') {
        try { /** @type {any} */ (onCorrupt)(err) } catch { /* 回调失败不影响读取回退 */ }
      }
      if (repair) await fs.rename(file, `${file}.corrupt.${Date.now()}`).catch(() => {})
      return fallback
    }
    throw err
  }
}

/** 读全量事件流。坏行跳过但计数（不阻塞启动）。 */
/**
 * 事件里的孤立代理项一律换成 U+FFFD（2026-11-10，外部真机）。
 *
 * 半个 emoji（\ud83d）写进事件流以后，她每次翻到这条、把它带进上下文，服务端都会
 * 400。写的时候拦一次、读的时候也过一次：旧文件里已经有的那几行不动（只追加），
 * 但进内存的字符串必须是合法的。
 */
const cleanStrings = (v) => {
  if (typeof v === 'string') return cleanText(v)
  if (Array.isArray(v)) return v.map(cleanStrings)
  if (v && typeof v === 'object') {
    const out = {}
    for (const [k, x] of Object.entries(v)) out[k] = cleanStrings(x)
    return out
  }
  return v
}

/**
 * 读全量事件流的进程内缓存（2026-11-29，issue #184）。
 *
 * 为什么要有它：设置页首屏一次打开会并发十几条请求，其中 `/state`、`/beliefs`、
 * `/memory`、`/rules`、`/status`、`/templates` 每条都要一份**同一份**事件流。
 * 以前每次都重读整个 events.jsonl 再逐行 JSON.parse、再过一遍 cleanStrings——
 * 两千多条时一次几十毫秒，六条加起来就上百毫秒，全花在把同样的字解析六遍。
 *
 * 失效判据是 `(mtimeMs, size)` 而不是自己记账：写入口只有一个（appendLine），
 * 但还原备份、导入、迁移、别的进程都可能换掉这个文件，只有 stat 看得见。
 * 事件流只追加，所以 size 变了 mtime 一定也变了；反过来某些文件系统 mtime 粒度粗，
 * 同一秒内两次追加靠 size 才分得开——两个一起比才不漏。
 *
 * 缓存**按 root 分开**：同一个进程里测试会开一堆临时 root，串味比慢严重得多。
 * 上限 32 个 root，超了丢最久没读的那个（正常只有一两个）。
 *
 * @type {Map<string, { version: string, result: { events: any[], skipped: number, legacy?: number } }>}
 */
const eventsCache = new Map()
const eventsFlights = new Map()
const EVENTS_CACHE_ROOTS = 32
const eventVersion = (st) => `${st.dev}:${st.ino}:${st.ctimeMs}:${st.mtimeMs}:${st.size}`

/** 测试用：清掉缓存（改完文件又想让下一次读真的回盘）。 */
export function resetEventsCache() {
  eventsCache.clear()
  eventsFlights.clear()
}

export async function readEvents(root = rootDir()) {
  const p = paths(root).events
  const key = queueKey(p)
  let stat = null
  try {
    stat = await fs.stat(p)
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  if (!stat) {
    const empty = { events: [], skipped: 0 }
    markEventSnapshot(empty.events)
    eventsCache.delete(key)
    eventsFlights.delete(key)
    return empty
  }
  const version = eventVersion(stat)
  const hit = eventsCache.get(key)
  if (hit && hit.version === version) {
    // 命中就把它挪到队尾（Map 保插入序，等于 LRU）
    eventsCache.delete(key)
    eventsCache.set(key, hit)
    logLine('debug', ['events 缓存命中', `events=${hit.result.events.length}`, `skipped=${hit.result.skipped}`], root)
    return hit.result
  }
  const active = eventsFlights.get(key)
  if (active?.version === version) return active.promise
  logLine('debug', ['events 缓存未命中，回盘解析', `size=${stat.size}`], root)
  /** @type {{ version: string, promise: Promise<{ events: any[], skipped: number, legacy: number }> | null }} */
  const flight = { version, promise: null }
  flight.promise = readEventFile(p).then(async (result) => {
    markEventSnapshot(result.events)
    const after = await fs.stat(p).catch(() => null)
    // 读盘途中换过文件，或 reset 过缓存，就不把旧结果挂到新版本上。
    if (eventsFlights.get(key) === flight && after && eventVersion(after) === version) {
      eventsCache.delete(key)
      eventsCache.set(key, { version, result })
      while (eventsCache.size > EVENTS_CACHE_ROOTS) {
        const oldest = eventsCache.keys().next()
        if (oldest.done) break
        eventsCache.delete(oldest.value)
      }
    }
    return result
  }).finally(() => {
    if (eventsFlights.get(key) === flight) eventsFlights.delete(key)
  })
  eventsFlights.set(key, flight)
  return flight.promise
}

/**
 * 同步看一眼缓存里那份事件快照（2026-12-30）。
 *
 * 只在盘上文件的版本和缓存对得上时给；没读过、别的进程刚写过、被换掉或截短，一律给 null，
 * 由调用方自己回盘。只给离不了异步的地方用，别的地方照旧 `readEvents`。
 * @param {string} [root]
 * @returns {any[] | null}
 */
export function peekEvents(root = rootDir()) {
  const p = paths(root).events
  const hit = eventsCache.get(queueKey(p))
  if (!hit) return null
  try {
    return eventVersion(statSync(p)) === hit.version ? hit.result.events : null
  } catch {
    return null
  }
}

async function readEventFile(p) {
  const raw = await fs.readFile(p, 'utf8')
  const events = []
  let skipped = 0
  let legacy = 0
  for (const line of raw.split('\n')) {
    const s = line.trim()
    if (!s) continue
    try {
      const ev = JSON.parse(s)
      if (ev && typeof ev === 'object' && ev.id) {
        // v 字段是 2026-10-25 才加的：更早写的事件没有它，语义就是 v1。
        // 补上再进内存，下游就不用到处写 `ev.v ?? 1`。
        // 这里补的是「当时那版」的语义版本，必须写死 1：写当前常量会把老事件
        // 冒充成新结构，迁移判断随之失真（2026-12-18 审计 G04-10）。
        if (!Number.isInteger(ev.v)) {
          ev.v = 1
          legacy++
        }
        events.push(cleanStrings(ev))
      } else skipped++
    } catch {
      skipped++
    }
  }
  // legacy：这批事件里有多少条是「加版本号之前」写的。备份与自检会显示它。
  return { events, skipped, legacy }
}

/**
 * 往事件流末尾写一行。文件不以换行结尾时（上次写到一半进程没了、盘满、被截断、
 * 手改时删掉了末尾换行）先补一个换行，和这一行一起一次写进去：只追加，不改已有的字。
 *
 * 不补的话新行会粘在上一行后面：appendEvent 照常返回带 id 的事件，readEvents 却读不回来
 * （和那半行一起算进 skipped）；上一行本身完整、只是缺换行时，连它也一起读不出来。
 * 以前只有出门 / 请神的结算标记（observe.js）在写之前补，这里是唯一写入口，放在这里才全。
 *
 * 每次都看，不在进程里记「上次是我写的」：还原备份、导入、别的进程都可能在两次写之间
 * 换掉这个文件。用同一个句柄看最后一个字节，比直接 appendFile 多一次 fstat 加一次 1 字节的读。
 */
/** 同一份事件流既用追加写又要在追加/触碰前建目录，目录由调用方先 ensureDir。 */
async function withAppendLock(file, fn) {
  const res = await withFileLock(`${file}.lock`, async () => ({ ok: true, value: await fn() }), { timeout: 8_000, mkdir: false, heartbeat: false })
  if (!res || res.ok === false) {
    const err = /** @type {any} */ (new Error(res?.why || '另一个实例正在写这份文件，等了 8 秒还没交还'))
    err.code = 'ELOCKED'
    throw err
  }
  return res.value
}

/**
 * 追加一行，并带回追加前后的 stat。
 *
 * 前后 stat 必须在锁里取：锁外取「之前」会把别的进程刚追加的行算漏，
 * 缓存版本号却跟着变成新版本，旧内容就此被钉死在缓存里。
 */
async function appendLineWithStats(file, line, root) {
  return withAppendLock(file, async () => {
    // 2026-12-18 审计 G06-21：封根检查（appendEventUnlocked 开头）在拿锁之前。
    // 这条追加可能已经过了那道检查、正卡在锁前等前一笔写完；拿到锁时再确认一次，
    // 封根之后它就不会再落进老目录（否则搬家补完尾巴它才写，重启后这条丢）。
    if (root && file === paths(root).events && movedTo(root)) {
      const err = /** @type {any} */ (new Error(MOVED_NOTE))
      err.code = 'EFISHMOVED'
      throw err
    }
    const fh = await fs.open(file, 'a+')
    let glued = false
    let before = null
    try {
      before = await fh.stat()
      const { size } = before
      if (size > 0) {
        const last = Buffer.alloc(1)
        const { bytesRead } = await fh.read(last, 0, 1, size - 1)
        glued = bytesRead === 1 && last[0] !== 0x0a
      }
      await fh.appendFile((glued ? '\n' : '') + line + '\n', 'utf8')
    } finally {
      await fh.close()
    }
    const after = await fs.stat(file).catch(() => null)
    return { glued, before, after }
  })
}

async function appendLine(file, line, root) {
  const { glued } = await appendLineWithStats(file, line, root)
  if (glued) logLine('warn', ['事件流末尾不是换行（上一行可能没写完），先补了一个换行再写'], root)
}

/**
 * 追加成功后把这条事件合进进程内缓存（2026-12-18 审计 G33 O-01）。
 *
 * 只有「写入前的 stat 正好等于缓存版本」才并：缓存结果就是那一刻的盘上内容，
 * 锁里拿到的前 stat 与它一致，说明中间没人改过。对不上就丢掉缓存，下次重读。
 * 事件按冷读同一条路（JSON 往返 + cleanStrings）生成，免得命中热路径与冷读差字段。
 */
function rememberAppended(file, { before, after }, line, root) {
  const key = queueKey(file)
  const afterVersion = after ? eventVersion(after) : null
  const hit = eventsCache.get(key)
  if (afterVersion && hit && hit.version === afterVersion) {
    // 并发的冷读已经把我们这条读进去了，不动它
  } else if (afterVersion && hit && before && hit.version === eventVersion(before)) {
    let event
    try {
      event = cleanStrings(JSON.parse(line))
    } catch {
      event = null
    }
    if (event) {
      const merged = {
        events: [...hit.result.events, event],
        skipped: hit.result.skipped,
        legacy: hit.result.legacy ?? 0,
      }
      markEventSnapshot(merged.events)
      eventsCache.delete(key)
      eventsCache.set(key, { version: afterVersion, result: merged })
      logLine('debug', ['events 缓存已追加合入', `events=${merged.events.length}`], root)
    } else {
      eventsCache.delete(key)
    }
  } else {
    eventsCache.delete(key)
  }
  const active = eventsFlights.get(key)
  if (active && afterVersion && active.version !== afterVersion) eventsFlights.delete(key)
}

/** 只碰一下事件流（建文件/验证可写），同样走跨进程锁，给 ask 的事前检查用（G04-07）。 */
export async function touchEvents(root = rootDir()) {
  const file = paths(root).events
  await ensureDir(paths(root).root)
  await withAppendLock(file, async () => {
    const fh = await fs.open(file, 'a')
    await fh.close()
    return true
  })
}

/**
 * 等事件流的跨进程锁真正空闲一次（2026-12-18 审计 G06-21）。
 * 搬家封根后用它在补尾巴前做屏障：拿到并放回这把锁，说明封根前已经拿锁的那笔写完了，
 * 封根后想拿锁的追加会在锁内复检 movedTo 并被拒（见 appendLine）。
 */
export async function waitEventWrites(root = rootDir()) {
  const file = paths(root).events
  await withAppendLock(file, async () => true)
}

/**
 * 档案帧复用事件流的追加语义：只加行，末尾粘住先补换行。
 * 不校验事件 schema，调用方自己保证行是合法 JSON。
 */
export async function appendJsonLine(file, line, root) {
  return appendLine(file, line, root)
}

/**
 * 追加一条事件。唯一写入口。
 * @param {object} raw 未校验的事件
 * @param {{ day?: number, stage?: number, source?: string, [key: string]: any }} [ctx] { day, stage, source }
 * @param {string} [root] 状态库根目录
 */
export async function appendEvent(raw, ctx = {}, root = rootDir()) {
  // 2026-12-18（审计 G33 O-05）：参数错位（把 root 塞进第二个位置）时，
  // 过去会被当成 ctx 静默合并进事件、再写到错误目录。宁可在写入口直接报错。
  if (ctx === null || typeof ctx !== 'object' || Array.isArray(ctx)) {
    throw new TypeError('appendEvent 第二参数 ctx 必须是普通对象（root 是第三个参数）')
  }
  if (typeof root !== 'string' || root.trim() === '') {
    throw new TypeError('appendEvent 第三参数 root 必须是非空字符串')
  }
  const event = await mutateJson(paths(root).events, () => appendEventUnlocked(raw, ctx, root))
  emitMemoryEvent({ type: 'committed', root, event })
  return event
}

async function appendEventUnlocked(raw, ctx, root) {
  // 迁移写完指针之后、重启之前：这个 root 已经搬走了（老目录改名封存）。
  // 以前这里照写——ensureDir 把老位置重新建出来，写出一份只有新事件的 events.jsonl，
  // 重启后走指针去新位置，这几条就丢了。现在直接拒：没写成要让调用方知道。
  if (movedTo(root)) {
    logLine('warn', [
      '事件没写（数据目录已经迁走，等重启）：',
      `type=${String(raw?.type ?? '') || '?'}`,
      `source=${String(ctx?.source ?? '?')}`,
    ], root)
    const err = /** @type {any} */ (new Error(MOVED_NOTE))
    err.code = 'EFISHMOVED'
    throw err
  }
  // 2026-10-27（0.5.8）：把「已有事件的 id 集合」交给校验器，让 refs 能真的查到。
  //
  // 只在写带「必须真实存在」refs 义务的事件时才去读一遍全量事件流：
  // revise / narration / scene / dream，以及带 hold/pin 的 utterance（2026-12-18 审计 G04-04）。
  // 别的写（meta、diary、voice…）占绝大多数，不该为它们多读一次盘。
  // 读失败当「不知道有哪些 id」处理（knownIds = null），退化成 0.5.7 的只查非空，
  // 不能因为查不了就拒收她的正常写入。
  let knownIds = null
  const type = String(raw?.type ?? '')
  // 2026-12-07（审查报告 P1-1）：`scene` / `dream` 也带 refs（画面要指回具体那件事），
  // 以前它们不在名单里，refs 只查了「非空」、没查「真的有这一条」。
  // 2026-12-18（审计 G04-04）：hold/pin 的 utterance 同样要查。
  if (type === 'revise' || type === 'narration' || type === 'scene' || type === 'dream'
    || (type === 'utterance' && (raw?.stand === 'hold' || Boolean(raw?.pin)))) {
    try {
      const { events } = await readEvents(root)
      knownIds = new Set(events.map((e) => e.id).filter(Boolean))
    } catch {
      knownIds = null
    }
  }
  let ev
  try {
    ev = cleanStrings(validateEvent(raw, { ...ctx, knownIds }))
  } catch (err) {
    // 2026-10-29（用户 m02241）：校验拒收以前也不落盘日志。
    // `capture.js` 只把 err.message 变成给她看的 note（「你不可以写 meta 类事件…」），
    // 现场无痕——她说了写不进去，日志里却什么都没有。
    logLine('warn', [
      '事件被校验拒收：',
      `type=${type || '?'}`,
      // 2026-11-22（外部 issue）：只记 type=? 看不出「是漏了字段还是值写错」。
      // 补上收到的键名（type 缺失时这里就是现场），排查不用再翻会话日志。
      `keys=${raw && typeof raw === 'object' ? Object.keys(raw).join(',') || '（空对象）' : typeof raw}`,
      `source=${String(ctx?.source ?? '?')}`,
      String(err?.message ?? err).slice(0, 300),
    ], root)
    throw err
  }
  const p = paths(root)
  try {
    // 2026-11-21（用户 m00612）：ensureDir 原来在 try 外，失败时连一行日志都没有。
    // 放进 try，和 appendLine 共用同一个「事件没写进去」出口；错误继续往上抛。
    await ensureDir(p.root)
    const line = JSON.stringify(ev)
    const stats = await appendLineWithStats(p.events, line, root)
    if (stats.glued) logLine('warn', ['事件流末尾不是换行（上一行可能没写完），先补了一个换行再写'], root)
    rememberAppended(p.events, stats, line, root)
  } catch (err) {
    // 2026-10-29（用户 m02241）：写失败以前是**完全静默**的——磁盘满、权限、文件被独占，
    // 调用方普遍写成 `.catch(() => {})`，于是「她说了但没落盘」这种最典型的故障
    // 在日志里一个字都不留。0.7.4 那三个 appendEvent 参数错位 bug 能潜伏整个 0.6.x，
    // 就是因为这一层没有声音。这里补一行，错误继续往上抛（调用方的语义不变）。
    logLine('error', [
      '事件没写进去：',
      `type=${type || '?'}`,
      `source=${String(ctx?.source ?? '?')}`,
      `${err?.code ?? ''} ${String(err?.message ?? err).slice(0, 300)}`,
    ], root)
    throw err
  }
  return ev
}

export async function writeState(state, root = rootDir()) {
  await writeAtomic(paths(root).state, JSON.stringify(state, null, 2))
}

/**
 * state.json 的真身：**从 events.jsonl 重算出来的派生快照**。
 *
 * 这个函数以前不存在，只有第 12 行注释声称"rebuild() 这条由 test 守住"，
 * 属于注释撒谎。补上它，并让 test/store.test.mjs 真的去做
 * 「删掉 state.json → rebuild → 内容与之前一致」的往返验证，
 * 才配得上「真相源只有事件流」这句话。
 *
 * @returns {Promise<object>} 写入的 state
 */
export async function rebuild(root = rootDir(), opts = {}) {
  const { events } = await readEvents(root)
  // 惰性 import：避免 store ←→ derive 的静态循环（derive 不依赖 store，但这样更稳）
  const { deriveSelf } = await import('./derive.js')
  const model = deriveSelf(events, opts)
  const state = {
    builtAt: new Date().toISOString(),
    events: events.length,
    day: model.day,
    stage: model.stage,
    stageName: model.stageName,
    stageForced: model.stageForced,
    name: model.name,
    beliefCount: model.beliefCount,
    absenceDays: model.absenceDays,
    // needs 落盘只是为了排查，观测台与提示词都不会返回它（N2）
    needs: model.needs,
  }
  await writeState(state, root)
  return state
}

/** 读派生快照。不存在/坏掉都返回 null（调用方应改用 rebuild）。 */
export async function readState(root = rootDir()) {
  return readJson(paths(root).state, null)
}

/** 主人身份：0600 权限（cookie 在里面） */
export async function readOwner(root = rootDir()) {
  return readJson(paths(root).owner, null)
}

export async function writeOwner(owner, root = rootDir()) {
  await writeAtomic(paths(root).owner, JSON.stringify(owner, null, 2), 0o600)
}

export async function readConfig(root = rootDir()) {
  return (await readConfigStatus(root)).raw
}

/**
 * 配置的读取状态：不把坏文件改名/覆盖，交给调用方决定怎么提示与保护。
 * raw 为 null 且 corrupt=false 表示文件不存在（fresh）；corrupt=true 表示文件在但读不懂
 * （语法错误或根不是对象），此时 raw 固定为 null、原文件保持原样。
 * 为什么单独给状态（2026-12-17 审计 G03-04）：readJson 的修复分支会把 config.json
 * 改名，而 loadConfig 只看 raw===null 分不出「没有文件」与「文件坏了」，
 * broken 分支永远到不了，设置页随后保存还可能把坏文件覆盖成默认值。
 */
export async function readConfigStatus(root = rootDir()) {
  const file = paths(root).config
  let text
  try {
    text = await fs.readFile(file, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return { raw: null, corrupt: false }
    throw err
  }
  try {
    const raw = JSON.parse(stripBom(text))
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { raw: null, corrupt: true }
    return { raw, corrupt: false }
  } catch {
    return { raw: null, corrupt: true }
  }
}

export async function writeConfig(cfg, root = rootDir()) {
  await writeAtomic(paths(root).config, JSON.stringify(cfg, null, 2))
  // 同一进程里连着写两次可能落在同一个 mtime 上（Windows 只到毫秒），
  // 带缓存的读取方（selfpronoun.js）靠这个版本号认出「刚写过」。
  bumpConfigStamp()
}

/**
 * 日记 / 报告落盘。
 *
 * issue #7（2026-10-28）：日记按日期命名，同一天写第二次原来是**整篇覆盖**，
 * 前一版永久丢失，而界面只显示「有日记」，主人在界面上完全无感。当时的修法是
 * 覆盖前把旧稿归档到 `diary/archive/`——但归档版界面上看不到，用户仍然觉得
 * 「被盖掉了」（0.6.28 的反馈，用户 m01952）。
 *
 * 2026-10-29 起改成**同日追加**（方案 B）：
 *   - 同一天再写一次，不再覆盖，而是在当天文件末尾接一段，中间一行 `---` 隔开；
 *     旧稿原样留在文件里，不用再去 archive 里找；
 *   - 内容与最后一版完全一样时不追加（重写同一篇仍幂等）；
 *   - 「一天一篇」的语义不变：客户端按日期分页，listDiary 只认顶层
 *     `YYYY-MM-DD.md`，**跨天**才出现翻页键；
 *   - 老归档（archive/）不动也不清：那是 0.6.4–0.6.27 留下的历史。
 * 报告（out/）仍然整篇覆盖：它是派生品，随时能由事件流重算。
 */
export const DAILY_JOIN = '\n\n---\n\n'

export async function writeDaily(dirName, dateKey, text, root = rootDir()) {
  const dir = paths(root)[dirName]
  const file = join(dir, `${dateKey}.md`)
  if (dirName === 'diaryDir') {
    // 「读旧稿 → 接一段 → 写回」排队：同一天的两次写并发时，以前后写的那段
    // 接在它读到的旧稿后面，把先写的那段盖掉。
    return mutateJson(file, async () => {
      const prev = await readDaily(dirName, dateKey, root)
      if (prev !== null) {
        const old = String(prev).replace(/\r\n/g, '\n').trimEnd()
        const body = String(text).replace(/\r\n/g, '\n').trim()
        if (old === body) return file
        await writeAtomic(file, `${old}${DAILY_JOIN}${body}\n`)
        return file
      }
      await writeAtomic(file, text)
      return file
    })
  }
  await writeAtomic(file, text)
  return file
}

export async function readDaily(dirName, dateKey, root = rootDir()) {
  try {
    return await fs.readFile(join(paths(root)[dirName], `${dateKey}.md`), 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
}

/**
 * 按 `diary.keepDays` 清掉超期的日记（2026-11-08，用户 m00585）。
 *
 * 这个设置从 0.1.0 就摆在设置页上，写着「超期的日记按天清掉」，但从来没有
 * 一行代码读它——用户把 30 天改成 365 天、或者改成永久，文件一个都不会动。
 * 现在由写日记那一步顺手清理（一天最多跑一次，不需要定时器）。
 *
 * 三条边界：
 *   - `keepDays <= 0` = 永久保留（设置页的默认值就是这个意思），一个都不删；
 *   - 只删**顶层**形如 `YYYY-MM-DD.md` 的文件，`archive/`（0.6.4–0.6.27 的旧稿）
 *     与别的文件一律不碰；
 *   - 按日期键比大小，不按 mtime——mtime 会被备份恢复、复制、编辑器重写改掉。
 *
 * @returns {Promise<number>} 删掉几篇
 */
export async function pruneDiary(keepDays, todayKey, root = rootDir()) {
  const days = Number(keepDays)
  if (!Number.isFinite(days) || days <= 0) return 0
  // 不到一整天的数按「还没到」算（2026-12-07，审查报告 P0-4）：0.5 天在下面
  // `Math.floor(days)` 会变成 0，cutoff 就成了今天，历史日记一次全删。
  // 宁可当它还没到清理的时候，也不替用户删东西。
  if (days < 1) return 0
  const today = Date.parse(`${String(todayKey).slice(0, 10)}T00:00:00Z`)
  if (!Number.isFinite(today)) return 0
  const cutoff = today - Math.floor(days) * 86400000
  let removed = 0
  let names = []
  try {
    names = await fs.readdir(paths(root).diaryDir)
  } catch (err) {
    if (err.code === 'ENOENT') return 0
    throw err
  }
  for (const name of names) {
    const m = /^(\d{4}-\d{2}-\d{2})\.md$/.exec(name)
    if (!m) continue
    const at = Date.parse(`${m[1]}T00:00:00Z`)
    if (!Number.isFinite(at) || at >= cutoff) continue
    try {
      await fs.unlink(join(paths(root).diaryDir, name))
      removed++
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
    }
  }
  return removed
}

/**
 * 写过日记的日期（新→旧）：diary/ 里现存的文件，并上事件流里每篇写下时留的 `diary:<日期>` 记录。
 *
 * 「日记留多久」只删文件、不动事件流（issue #67），所以被清掉的那些也还算写过；同一天写两次只算一篇。
 * 身份文档的「写过几篇」、her_diary 的「一共写过几篇」、记忆页的篇数都用这一个口径，别各数各的。
 * 纯函数。files 传 listDiary 的结果；它不是数组（读不到目录）时原样返回，调用方自己当「不知道」。
 */
export function diaryDatesWritten(files, events = []) {
  if (!Array.isArray(files)) return files
  const meta = (Array.isArray(events) ? events : [])
    .filter((e) => e?.type === 'meta')
    .map((e) => /^diary:(\d{4}-\d{2}-\d{2})/.exec(String(e.text ?? ''))?.[1])
    .filter(Boolean)
  return [...new Set([...files, ...meta])].sort().reverse()
}

/** 列出已有的日记日期（新→旧） */
export async function listDiary(root = rootDir()) {
  try {
    const names = await fs.readdir(paths(root).diaryDir)
    return names.filter((n) => /^\d{4}-\d{2}-\d{2}\.md$/.test(n)).map((n) => n.slice(0, 10)).sort().reverse()
  } catch (err) {
    if (err.code === 'ENOENT') return []
    throw err
  }
}
