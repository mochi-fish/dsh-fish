/**
 * 旧会话回填：把 DSH 的 v4 会话原文按轮灌进档案。
 *
 * 为什么单独放在 lib：命令行脚本和设置页的“旧会话导入”要共用同一套解析，
 * 不能一边改了跳过规则、另一边还按旧规则导。这里只做一次性回填，不跟实时
 * 写抢；当前 home 房默认跳过，重复跑按 originSeq 幂等。
 */
// @ts-check
import fsp from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { homedir } from 'node:os'
import * as zlibMod from 'node:zlib'

// zstd 解压是较新 Node 才有的导出，@types/node 还没声明，按 any 取。
const zstdDecompressSync = /** @type {any} */ (zlibMod).zstdDecompressSync
import { appendFrame, archivePaths, archiveToolStatus, ensureArchiveWriter, isArchiveAction, loadIndex, readIndexReadOnly, setBatchStatus } from './archive.js'
import { readChannels } from './channels.js'
import { bareSessionId, sameSessionId } from './sid.js'
import { resolveArchiveProvider } from './archive-provider.js'
import { loadConfig } from './settings.js'
import { paths, readJson, rootDir } from './store.js'
import { underRealDir } from './realdir.js'
import { argsOf } from './doing.js'
import { sayTaskFromOutsider, unwrapSayTask } from './archive-say-task.js'

// DSH 允许用 DSH_HOME 把数据根搬走（issue #235：换到 D:\.dsh 后旧房全在那边，
// 插件还盯着 ~/.dsh，候选列表当然空）。每次现算，不在模块加载时定死。
function dshHome() {
  const fromEnv = String(process.env.DSH_HOME || '').trim()
  return fromEnv ? resolve(fromEnv) : join(homedir(), '.dsh')
}
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
const HEAD_BYTES = 64 * 1024
// 标题只在候选列表里显示，没必要为它把整份 20MB 会话读进内存。
// 标题总在最后几帧（换房改名也是后写），读尾部 4MB 足够；读不到就退回「未命名对话」。
const TITLE_TAIL_BYTES = 4 * 1024 * 1024
const MAX_IMPORT = 20
const JOB_KEEP_MS = 30 * 60 * 1000
// 写不进去时 CLI 只回「没写进去：writer」，对用户等于没说；
// 每种原因给一句下一步怎么做（2026-12-09，用户 m03117）。
const SKIP_HINTS = {
  writer: '档案正被运行中的 DSH 占着写入锁；请到设置页用「后台导入」，或先退出 DSH 再跑命令。不要手动删 writer.lock',
  disabled: '档案没开：先在设置页打开「原始对话档案」',
  provider: '原文来源还没接上：当前只有 native',
  'group-off': '群房导入没开：先在设置页打开「包含群聊」',
  seq: '编号文件写不进去：检查档案目录权限',
  locked: '档案正被另一个操作占着，这一轮等不到锁；稍后重试即可从这一轮继续。',
  empty: '这一轮没有可导入的正文',
}
const jobs = new Map()
let jobSeq = 0
const titleCache = new Map()

/**
 * 从会话原文里读最后一次 `session/title`。
 *
 * 候选列表只拿得到 zstd 文件，拿不到宿主活会话对象；标题又不在文件名/header 里，
 * 只能解帧找。标题基本都在最后几帧（换房改名也是后写），所以从后往前解，
 * 命中就停；找不到再退回空串，由界面显示「未命名对话」。
 * @param {string} file
 * @param {number} mtime
 * @returns {Promise<string>}
 */
async function titleOfFile(file, mtime) {
  const key = `${file}\u0000${mtime}`
  if (titleCache.has(key)) return titleCache.get(key)
  let title = ''
  try {
    const st = await fsp.stat(file)
    const start = st.size > TITLE_TAIL_BYTES ? st.size - TITLE_TAIL_BYTES : 0
    const len = Math.max(0, st.size - start)
    const buf = Buffer.alloc(len)
    const fh = await fsp.open(file, 'r')
    try {
      await fh.read(buf, 0, len, start)
    } finally {
      await fh.close()
    }
    const offs = []
    for (let i = 0; i + 3 < buf.length; i++) {
      if (buf[i] === MAGIC[0] && buf[i + 1] === MAGIC[1] && buf[i + 2] === MAGIC[2] && buf[i + 3] === MAGIC[3]) offs.push(i)
    }
    for (let i = offs.length - 1; i >= 0; i--) {
      const s = offs[i]
      const e = i + 1 < offs.length ? offs[i + 1] : buf.length
      let frame
      try {
        frame = zstdDecompressSync(buf.subarray(s, e)).toString('utf8')
      } catch {
        continue
      }
      const lines = frame.split(/\r?\n/)
      for (let j = lines.length - 1; j >= 0; j--) {
        const line = lines[j].trim()
        if (!line) continue
        try {
          const ev = JSON.parse(line)
          if (ev?.type !== 'session/title') continue
          const got = String(ev?.data?.title ?? '').trim()
          if (got) { title = got; break }
        } catch {
          // 坏行跳过
        }
      }
      if (title) break
    }
  } catch {
    // 读不到标题不影响导入本身
  }
  if (titleCache.size > 500) titleCache.clear()
  titleCache.set(key, title)
  return title
}


function publicJob(job) {
  return {
    id: job.id,
    batchId: job.batchId,
    status: job.status,
    total: job.total,
    done: job.done,
    imported: job.imported,
    current: job.current,
    currentImported: job.currentImported,
    failed: job.failed.slice(),
    error: job.error,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  }
}

function pruneJobs() {
  const now = Date.now()
  for (const [id, job] of jobs) {
    if (job.status !== 'running' && now - Number(job.finishedAt || 0) > JOB_KEEP_MS) jobs.delete(id)
  }
  if (jobs.size > 20) {
    const done = [...jobs.values()].filter((j) => j.status !== 'running').sort((a, b) => a.startedAt - b.startedAt)
    for (const j of done.slice(0, jobs.size - 20)) jobs.delete(j.id)
  }
}


function isNoise(text) {
  const s = String(text || '').trim()
  return !s || /^(?:<system-reminder>|Current runtime context|Time sampled|Browser time zone|Current time zone|Today's date|Elapsed|The system is waking|\[Compressed conversation section\]|📦\s*\[ACP\]\s*Compressed\b)/i.test(s)
}

function hasZstdMagic(buf) {
  for (let i = 0; i + 3 < buf.length; i++) {
    if (buf[i] === MAGIC[0] && buf[i + 1] === MAGIC[1] && buf[i + 2] === MAGIC[2] && buf[i + 3] === MAGIC[3]) return true
  }
  return false
}

/**
 * zstd 帧结构是否完整。
 * Node 22 的 zstdDecompressSync 遇到截断帧会静默返回空 buffer 而不抛错，
 * 只靠 try/catch 会把坏帧当成好帧、把损坏的会话报成导入成功（2026-12-19，CI 红项）。
 * @param {Buffer} buf
 */
function zstdFrameComplete(buf) {
  if (!buf || buf.length < 5) return false
  if (buf[0] !== MAGIC[0] || buf[1] !== MAGIC[1] || buf[2] !== MAGIC[2] || buf[3] !== MAGIC[3]) return false
  const desc = buf[4]
  if (desc & 0x08) return false // Reserved bit 必须为 0
  const fcsFlag = desc >> 6
  const single = (desc & 0x20) !== 0
  const checksum = (desc & 0x04) !== 0
  const dictFlag = desc & 0x03
  let pos = 5
  if (!single) pos += 1
  pos += dictFlag === 1 ? 1 : dictFlag === 2 ? 2 : dictFlag === 3 ? 4 : 0
  pos += fcsFlag === 0 ? (single ? 1 : 0) : fcsFlag === 1 ? 2 : fcsFlag === 2 ? 4 : 8
  if (pos > buf.length) return false
  for (;;) {
    if (pos + 3 > buf.length) return false
    const h = buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16)
    pos += 3
    const last = (h & 1) !== 0
    const type = (h >> 1) & 3
    const size = h >>> 3
    if (type === 3) return false
    pos += type === 1 ? 1 : size
    if (pos > buf.length) return false
    if (last) break
  }
  if (checksum) pos += 4
  return pos <= buf.length
}

function framesOf(buf) {
  const out = []
  let failed = 0
  // Node 20 没有 zstd 解压；这里不假装读到 0 帧，调用方用 hasZstdMagic() 报清楚。
  if (typeof zstdDecompressSync !== 'function') return { frames: out, failed }
  const offs = []
  for (let i = 0; i + 3 < buf.length; i++) {
    if (buf[i] === MAGIC[0] && buf[i + 1] === MAGIC[1] && buf[i + 2] === MAGIC[2] && buf[i + 3] === MAGIC[3]) offs.push(i)
  }
  for (let i = 0; i < offs.length; i++) {
    const s = offs[i]
    const e = i + 1 < offs.length ? offs[i + 1] : buf.length
    const seg = buf.subarray(s, e)
    if (!zstdFrameComplete(seg)) {
      // Node 22 解压截断帧不抛错；结构不完整时直接按坏帧记，不依赖解压器抛错。
      failed++
      continue
    }
    try {
      out.push(zstdDecompressSync(seg))
    } catch {
      // 坏帧记数；不能静默跳过还报完全成功（2026-12-17，审计 G14-08）。
      failed++
    }
  }
  return { frames: out, failed }
}

function messagesOf(event) {
  if (event.type !== 'user/message' && event.type !== 'assistant/message') return []
  const content = event.data?.message?.content ?? event.data?.content
  if (!Array.isArray(content)) return []
  const out = []
  for (const block of content) {
    if (block?.type === 'text' && block.text) out.push(String(block.text))
  }
  return out
}

const IMPORT_SCENES = new Set(['desk', 'private', 'group', 'external'])

/** 旧会话里的 source 可能藏在 message.source，也可能在 data.source。 */
function sourceOf(event) {
  return event?.data?.message?.source ?? event?.data?.source ?? null
}

/** 只认旧会话明确写过的场次；没写就空着，交给 appendFrame 的会话映射。 */
function sceneOfSource(src) {
  const s = String(src?.scene || '')
  return IMPORT_SCENES.has(s) ? s : ''
}

function speakerOfSource(src) {
  const who = src?.who
  const name = src?.speakerName ?? src?.speaker ?? src?.name ?? (who && typeof who === 'object' ? who.name : who)
  return String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40)
}

function identityOfSource(src, scene) {
  if (!src) return ''
  if (src.guest === true) return 'other'
  if (scene === 'group') return src.owner === true ? 'owner' : 'other'
  if (scene === 'desk' || scene === 'private') return 'owner'
  // 老宿主没有 scene 时，只有明确是桌面打字的（带时区）才敢当主人；
  // 别的来源不猜，留给 appendFrame 按会话落 unknown。
  if (src.kind === 'user' && src.clientTimeZone) return 'owner'
  return ''
}

function speechOfTurn(turns) {
  const out = []
  let scene = ''
  for (const ev of turns) {
    if (ev.type === 'user/message') {
      if (sourceOf(ev)?.kind !== 'user' && ev.data?.source?.kind !== 'user') continue
      // say.js 给她的「这一轮任务」不是{T}说的话；实时写入不动，只在导入旧房时剥。
      const raw = messagesOf(ev).join('\n').trim()
      const text = unwrapSayTask(raw)
      if (!text || isNoise(text)) continue
      const src = sourceOf(ev)
      const s = sceneOfSource(src)
      if (!scene && s) scene = s
      const outsider = sayTaskFromOutsider(raw)
      const identity = outsider ? 'other' : identityOfSource(src, s)
      const role = identity === 'owner' ? 'owner' : identity === 'other' ? 'other' : 'unknown'
      out.push({ role, speaker: speakerOfSource(src), identity, text, outsider })
    } else if (ev.type === 'assistant/message') {
      const text = messagesOf(ev).join('\n').trim()
      if (text) out.push({ role: 'her', speaker: '她', identity: 'her', text })
    }
  }
  return { scene, turns: out }
}

function textOfTurn(turns) {
  const his = []
  const her = []
  for (const ev of turns) {
    if (ev.type === 'user/message') {
      if (ev.data?.message?.source?.kind !== 'user' && ev.data?.source?.kind !== 'user') continue
      const t = unwrapSayTask(messagesOf(ev).join('\n').trim())
      if (t && !isNoise(t)) his.push(t)
    } else if (ev.type === 'assistant/message') {
      const t = messagesOf(ev).join('\n').trim()
      if (t) her.push(t)
    }
  }
  return [his.join('\n\n'), her.join('\n\n')].filter(Boolean).join('\n\n')
}

function toolsOf(turns) {
  const calls = new Map()
  for (const ev of turns) {
    if (ev.type === 'tool/call') {
      const name = String(ev.data?.name || '')
      if (!isArchiveAction(name, argsOf(ev.data))) continue
      calls.set(String(ev.data?.callId || ''), { name, ok: null })
    } else if (ev.type === 'tool/result') {
      const id = String(ev.data?.toolCallId || ev.data?.message?.toolCallId || '')
      const rec = id && calls.get(id)
      if (rec) rec.ok = archiveToolStatus(ev.data)
    }
  }
  return [...calls.values()].slice(0, 20)
}

function turnsOf(events) {
  const out = []
  let cur = null
  let n = 0
  for (const ev of events) {
    if (ev.type === 'turn/start') {
      cur = []
      n++
      continue
    }
    if (cur) cur.push(ev)
    if (ev.type === 'turn/end') {
      const text = cur ? textOfTurn(cur) : ''
      if (text) {
        const refs = [...new Set((cur || []).map((x) => String(x?.id || '')).filter(Boolean))].slice(-12)
        const speech = speechOfTurn(cur || [])
        out.push({
          n,
          // 宿主这一轮 turn/end 事件的 seq：实时写入和导入都拿它当 originSeq。
          endSeq: Number(ev.seq) || 0,
          ts: Number(ev.time) || Date.now(),
          text,
          tools: toolsOf(cur),
          refs,
          scene: speech.scene,
          turns: speech.turns,
        })
      }
      cur = null
    }
  }
  return out
}

function stripPrefix(name) {
  return bareSessionId(name || '')
}

// 宿主新会话的 id 带 `session-` 前缀，老会话/测试里可能没有；两边碰面时按
// 去掉前缀后的同一个 id 比较，否则实时帧和导入帧会被当成两间房。（2026-12-09，审计）
function sameSid(a, b) {
  return sameSessionId(a, b)
}

// 帧上的 sessionId 用会话目录名，而不是剥掉前缀的裸 id：实时写帧用的是宿主 id
// （带 session-），导入帧沿用目录名才能和它落在同一间房；测试里直接把文件放在
// 临时目录下、目录名不等于 id 时，退回调用方传进来的 id。
function frameSidOf(file, sid) {
  try {
    const base = basename(dirname(file))
    return stripPrefix(base) === sid ? base : sid
  } catch {
    return sid
  }
}

/**
 * 会话原文的根：当前目录 + 所有 `sessions-archive-*`。
 *
 * 根不是写死的 `~/.dsh`，而是 `DSH_HOME`（没设才退回 `~/.dsh`）；否则用户把
 * 数据根搬到别的盘后，这里只会看一个空抽屉（2026-12-12，issue #235）。
 * 为什么连归档一起扫：换电脑、清会话后旧房原文会被搬进归档目录；只扫
 * `sessions` 会让「归档了也应该能查到」落空。归档只是搬家，文件格式不变。
 * （2026-12-08，用户 m00606）
 */
async function sessionRootsOf() {
  const home = dshHome()
  const roots = [join(home, 'sessions')]
  let list = []
  try { list = await fsp.readdir(home, { withFileTypes: true }) } catch { return roots }
  for (const d of list) {
    if (d.isDirectory() && /^sessions-archive-/.test(d.name)) roots.push(join(home, d.name))
  }
  return roots
}

const headCache = new Map()

/**
 * 会话头的 cwd。
 *
 * 为什么读头而不按目录名猜：工作区槽名是路径转义出来的，跨平台、搬家、旧版本
 * 房间名（`her`、`home`）都不一样；`cwd` 是宿主写进第一帧的原文，按它判断
 * 「是不是鱼家」最准，也不怕目录被改名（归档里就有 `fish-wake-…` 这种名字）。
 * 只读前 64KB，避免为了一个字段把几 MB 原文全读进来。
 * （2026-12-08，用户 m00606）
 */
async function cwdOfSession(file, mtime) {
  const key = `${file}\u0000${mtime}`
  if (headCache.has(key)) return headCache.get(key)
  let cwd = ''
  let fh
  try {
    fh = await fsp.open(file, 'r')
    const buf = Buffer.alloc(HEAD_BYTES)
    const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0)
    const b = buf.subarray(0, bytesRead)
    const offs = []
    for (let i = 0; i + 3 < b.length; i++) {
      if (b[i] === MAGIC[0] && b[i + 1] === MAGIC[1] && b[i + 2] === MAGIC[2] && b[i + 3] === MAGIC[3]) offs.push(i)
    }
    if (offs.length) {
      const end = offs.length > 1 ? offs[1] : b.length
      const text = zstdDecompressSync(b.subarray(offs[0], end)).toString('utf8')
      const line = text.split(/\r?\n/).find((x) => x.trim())
      const ev = line ? JSON.parse(line) : null
      if (ev?.type === 'session' && typeof ev.cwd === 'string') cwd = ev.cwd
    }
  } catch {
    // 读不到头就当不是鱼家会话，宁缺勿错。
  } finally {
    try { await fh?.close() } catch { /* 已经关了 */ }
  }
  if (headCache.size > 2000) headCache.clear()
  headCache.set(key, cwd)
  return cwd
}

/** 路径比较：Windows 不分大小写，Linux/macOS 分。 */
function sameOrUnder(child, parent) {
  const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
  const c = norm(resolve(child))
  const p = norm(resolve(parent))
  return c === p || c.startsWith(p.endsWith(sep) ? p : p + sep)
}

/**
 * 这条会话是不是鱼家的。
 *
 * 先按当前家的路径判断；换电脑/搬家后会话头里的 cwd 还是旧机器路径，
 * 但路径里仍带 `.dsh-fish` 这一段，所以再按这一段兜底——否则换台机器
 * 读到的旧房全会被筛掉（2026-12-08，用户 m00606）。
 */
function isFishCwd(cwd, root) {
  if (!cwd) return false
  if (sameOrUnder(cwd, root)) return true
  // 数据目录是个链接时，会话头里记的是她屋子的真地址。
  if (underRealDir(cwd, paths(root).herDir)) return true
  const p = String(cwd).replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '')
  return p.endsWith('/.dsh-fish') || p.includes('/.dsh-fish/')
}

/** @param {string} sessionId @param {{fishRoot?:string}} [opts] */
export async function sessionFileOf(sessionId, opts = {}) {
  const id = stripPrefix(sessionId)
  if (!id) return ''
  const fishRoot = opts.fishRoot ? resolve(opts.fishRoot) : ''
  const roots = await sessionRootsOf()
  let best = ''
  let bestMtime = -1
  // 同一个 id 可能在多个根里各有一份（复制/恢复配置后很常见）。先挑 cwd 在
  // 鱼家根下的那份，否则最新的可能是别的项目的同名会话，导入会被误拒。
  let bestFish = ''
  let bestFishMtime = -1
  for (const root of roots) {
    let scopes = []
    try { scopes = await fsp.readdir(root, { withFileTypes: true }) } catch { continue }
    for (const s of scopes) {
      if (!s.isDirectory()) continue
      let dirs = []
      try { dirs = await fsp.readdir(join(root, s.name), { withFileTypes: true }) } catch { continue }
      for (const d of dirs) {
        if (!d.isDirectory() || stripPrefix(d.name) !== id) continue
        const p = join(root, s.name, d.name, 'session.v4.jsonl.zstd')
        try {
          const st = await fsp.stat(p)
          if (st.mtimeMs > bestMtime) { bestMtime = st.mtimeMs; best = p }
          if (fishRoot && st.mtimeMs > bestFishMtime) {
            const cwd = await cwdOfSession(p, st.mtimeMs)
            if (isFishCwd(cwd, fishRoot)) { bestFishMtime = st.mtimeMs; bestFish = p }
          }
        } catch {
          // 没有原文文件的目录跳过
        }
      }
    }
  }
  return bestFish || best
}

/**
 * 给设置页的「未认领会话」用：按 sessionId 找会话文件，读它的标题。
 *
 * 标题不在文件名里，只在 `session/title` 事件里；和导入候选走同一个
 * `titleOfFile`，所以两处显示的是同一份标题。找不到文件/标题就回空串，
 * 由界面退回「未命名对话」。
 * @param {string} sessionId
 * @returns {Promise<string>}
 */
export async function sessionTitleOf(sessionId) {
  const sid = String(sessionId || '').trim()
  if (!sid) return ''
  const file = await sessionFileOf(sid)
  if (!file) return ''
  let mtime = 0
  try { mtime = (await fsp.stat(file)).mtimeMs } catch { return '' }
  return titleOfFile(file, mtime)
}

/**
 * @param {string} root
 * @param {{limit?:number, fishRoot?:string, sessionRoots?:string[], liveRoot?:string}} [opts]
 */
export async function listImportCandidates(root = rootDir(), opts = {}) {
  // 候选必须读会话头的 cwd 才能认出鱼家；Node 20 没有 zstd 解压时，以前会
  // 静默返回空列表，看起来像「没有旧会话」。直接说清楚要升级什么（2026-12-09，审计）。
  if (typeof zstdDecompressSync !== 'function') {
    throw new Error('当前 Node 读不了 zstd 会话（需要 Node 22.15 或更新的 DSH 内置 Node）；升级后再回来读旧会话')
  }
  const fishRoot = resolve(opts.fishRoot || root)
  const roots = Array.isArray(opts.sessionRoots) && opts.sessionRoots.length
    ? opts.sessionRoots.map((x) => resolve(x))
    : await sessionRootsOf()
  const liveRoot = opts.liveRoot ? resolve(opts.liveRoot) : join(dshHome(), 'sessions')
  const home = await readJson(join(root, 'home.json'), null)
  const homeSid = stripPrefix(home?.sessionId || '')
  const state = await readJson(join(root, 'archive', 'state.json'), null)
  const imported = state?.imported && typeof state.imported === 'object' ? state.imported : {}
  const byId = new Map()
  for (const rootDir of roots) {
    let scopes = []
    try {
      scopes = await fsp.readdir(rootDir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const s of scopes) {
      if (!s.isDirectory()) continue
      let dirs = []
      try {
        dirs = await fsp.readdir(join(rootDir, s.name), { withFileTypes: true })
      } catch {
        continue
      }
      for (const d of dirs) {
        if (!d.isDirectory()) continue
        const sid = stripPrefix(d.name)
        const file = join(rootDir, s.name, d.name, 'session.v4.jsonl.zstd')
        let st
        try {
          st = await fsp.stat(file)
        } catch {
          continue
        }
        // 只认 cwd 落在鱼家根下的会话：别的项目也在同一个 ~/.dsh/sessions 下，
        // 不筛就会把工作区里所有项目的对话都摆出来（2026-12-08，用户 m00606）。
        const cwd = await cwdOfSession(file, st.mtimeMs)
        if (!isFishCwd(cwd, fishRoot)) continue
        const row = {
          sessionId: sid,
          scope: s.name,
          file,
          mtime: st.mtimeMs,
          bytes: st.size,
          importedSeq: Number(imported[sid] || 0),
          current: sid === homeSid,
          archived: rootDir !== liveRoot,
        }
        const prev = byId.get(sid)
        if (!prev || row.mtime > prev.mtime || (row.mtime === prev.mtime && prev.archived && !row.archived)) byId.set(sid, row)
      }
    }
  }
  // 列表只用于挑一个导入；一次解 100+ 份会话的标题会把请求拖到十几秒，
  // 50 条已经足够翻，翻不到可以再按需要加筛选（2026-12-08，审计 P1）。
  const candidates = [...byId.values()].sort((a, b) => b.mtime - a.mtime).slice(0, Math.max(1, Math.min(200, Number(opts.limit) || 50)))
  // 标题只在要展示候选时读；同一文件+mtime 缓存，刷新列表不重解。
  for (const row of candidates) row.title = await titleOfFile(row.file, row.mtime)
  return { currentHome: homeSid, candidates }
}

/**
 * @param {string} root
 * @param {string} sessionId
 * @param {{file?:string,dryRun?:boolean,scene?:string,batchId?:string,onProgress?:(p:any)=>void,shouldStop?:()=>boolean,skipHostSeqs?:Set<number>|number[],lockTimeout?:number}} [opts]
 */
export async function importSession(root, sessionId, opts = {}) {
  const sid = stripPrefix(sessionId)
  if (!sid) return { ok: false, sessionId: sid, error: '缺少会话 id' }
  const file = opts.file || await sessionFileOf(sid, { fishRoot: root })
  if (!file) return { ok: false, sessionId: sid, error: '找不到这个会话的原文文件' }
  // 帧挂会话目录名（宿主 id），不挂裸 id：实时帧写的是宿主 id，两边要能对上。
  const frameSid = frameSidOf(file, sid)
  // 按 id 导入时也过一遍「是不是鱼家」：同一个 ~/.dsh/sessions 下混着别的项目，
  // 不能让一条手填的 id 把工程会话灌进来（2026-12-08，用户 m00606）。
  if (!opts.file) {
    let mtime = 0
    try { mtime = (await fsp.stat(file)).mtimeMs } catch { /* 让 cwdOfSession 自己回空 */ }
    const cwd = await cwdOfSession(file, mtime)
    if (!isFishCwd(cwd, root)) return { ok: false, sessionId: sid, error: '这个会话不是大肥鱼家里的，不导入' }
  }
  let buf
  try {
    buf = await fsp.readFile(file)
  } catch (err) {
    return { ok: false, sessionId: sid, error: String(/** @type {any} */ (err)?.message ?? err) }
  }
  const hasMagic = hasZstdMagic(buf)
  if (typeof zstdDecompressSync !== 'function' && hasMagic) {
    return { ok: false, sessionId: sid, error: '当前 Node 版本不支持 zstd 解压（需要 Node 22+）；升级 Node 或先解压会话语料再导入' }
  }
  if (!hasMagic) {
    return {
      ok: false,
      sessionId: sid,
      imported: 0,
      total: 0,
      error: buf.length
        ? '这个会话文件不是 v4 zstd 格式（没找到 zstd 帧），不能导入；原文件没动'
        : '会话文件是空的，没有可导入的内容',
    }
  }
  const { frames, failed: failedFrames } = framesOf(buf)
  // 有 zstd 魔数却一帧都解不开：文件被截断或不是完整的 zstd 流。以前这里当成
  // 「空会话、导入 0 条成功」，CLI 退出码 0，用户以为导完了（2026-12-09，审计 P2）。
  if (!frames.length) {
    return { ok: false, sessionId: sid, imported: 0, total: 0, error: '会话文件读不出来（截断或损坏），没有导入任何内容' }
  }
  const events = []
  for (const frame of frames) {
    for (const line of frame.toString('utf8').split(/\r?\n/)) {
      if (!line.trim()) continue
      try {
        events.push(JSON.parse(line))
      } catch {
        // 坏行跳过
      }
    }
  }
  const turns = turnsOf(events)
  if (!turns.length) {
    return {
      ok: failedFrames === 0,
      sessionId: sid,
      imported: 0,
      total: 0,
      ...(failedFrames > 0
        ? {
            partial: true,
            failedFrames,
            error: `会话文件里有 ${failedFrames} 个损坏的 zstd 帧没读出来，也没有可导入的对话；原文件没动`,
          }
        : {}),
    }
  }
  const { config } = await loadConfig(root)
  // provider=trillion 时 her_archive 不读本地帧；再往本机导入只会写一份
  // 永远看不到的副本，违反「不双写」。未选择（needsChoice）也一样先停。
  const provider = await resolveArchiveProvider(root, config)
  // 任何非 native 的原文来源都是只读账本；本地导入写进去也看不到，直接拒绝。
  // （2026-12-14，用户 m06838）
  if (provider.id !== 'native') {
    return {
      ok: false,
      sessionId: sid,
      imported: 0,
      total: 0,
      error: provider.needsChoice === true
        ? '检测到 trillion，但原文来源还没选；先在设置里选「只用本地」或「只用 trillion」，再导入。'
        : provider.available === false && provider.reason
          ? provider.reason
        : `现在原文来源是「${provider.label || provider.id}」，只读它的账本；本地导入不会生效。先切回「只用本地」再导入。`,
    }
  }
  // 旧房普遍没有 scene；用户确认「旧房默认书房」时给一个显式开关，
  // 不用 auto→desk 那种无条件猜测（旧群房也会被标成主人，2026-12-09，用户 m03117）。
  const oldAsDesk = config?.archive?.oldImportAsDesk === true
  const forcedBase = opts.scene && opts.scene !== 'auto' ? opts.scene : ''
  // 群聊隐私闸门不能只在自动归档里拦：手动导入若按「自动」来源把群房灌进来，
  // 就等于绕过了「群聊也记原文」关闭。显式选 group 也不放行——写入后检索会按
  // 同一个开关把群帧排除，结果就是「导进去了却搜不到」，比直接拒绝更糟。
  if (config?.archive?.includeGroup !== true) {
    const rooms = await readChannels(root).catch(() => [])
    const room = (Array.isArray(rooms) ? rooms : []).find((r) => r && sameSid(r.sessionId, sid))
    if ((room && room.scene === 'group') || turns.some((t) => t.scene === 'group')) {
      return {
        ok: false,
        sessionId: sid,
        error: '这间房是群聊，当前设置不记群聊原文；先在设置里打开「包含群聊」再导入',
      }
    }
  }
  let imported = 0
  let skippedTurns = 0
  const skipReasons = []
  let skipHostSeqs = opts.skipHostSeqs instanceof Set ? opts.skipHostSeqs : new Set(opts.skipHostSeqs || [])
  // 手动导入也要认「这间房已经实时写过」的轮次：实时帧没有更新 state.imported
  // （它按导入序号去重），只靠 originSeq 拦不住；不按宿主 seq 收口，同一句话会在
  // 档案里出现两条，换过房的旧房尤其容易再被手动导一次。（2026-12-09，审计）
  if (opts.skipHostSeqs === undefined) {
    // dry-run 的承诺是不写盘；loadIndex 在没有索引/版本不对时会顺手 rebuild，
    // 建 writer 锁、写 index/state/seq/metrics。预检只看现有 index + pending，
    // 不存在就按「未知」处理，绝不触发重建（2026-12-17，审计 G14-06）。
    const index = opts.dryRun
      ? await readIndexReadOnly(root).catch(() => null)
      : await loadIndex(root).catch(() => null)
    for (const e of index?.entries || []) {
      if (sameSid(e?.sessionId, sid) && Number(e.originSeq) > 0) skipHostSeqs.add(Number(e.originSeq))
    }
  }
  // 补当前房要先知道「还差几轮」：预检也要按宿主 seq 扣掉已写过的轮次，
  // 否则界面上永远显示整间房的轮数，点下去才发现其实只补 2 条。
  if (opts.dryRun) {
    const pending = turns.filter((t) => !(t.endSeq > 0 && skipHostSeqs.has(t.endSeq))).length
    return {
      ok: failedFrames === 0,
      sessionId: sid,
      imported: 0,
      total: turns.length,
      skipped: turns.length - pending,
      pending,
      dry: true,
      ...(failedFrames > 0
        ? {
            partial: true,
            failedFrames,
            error: `会话文件里有 ${failedFrames} 个损坏的 zstd 帧没读出来；预览只算了能读的部分，原文件没动`,
          }
        : {}),
    }
  }
  for (let i = 0; i < turns.length; i++) {
    if (opts.shouldStop?.()) {
      return { ok: true, sessionId: sid, imported, total: turns.length, cancelled: true }
    }
    const t = turns[i]
    // 换房自动归档：这一间开档案之后是实时逐轮写的，已经写过的轮次不再重导。
    // 用宿主 turn/end 的 seq 对齐（实时帧和导入帧都记在 hostSeq 里）。
    if (t.endSeq > 0 && skipHostSeqs.has(t.endSeq)) {
      skippedTurns++
      continue
    }
    const forcedScene = forcedBase || (oldAsDesk && !t.scene ? 'desk' : '')
    const frameTurns = forcedScene
      ? (t.turns || []).map((x) => {
        // 整间房指定成书房或私聊，里面写明了是外人说的那几句仍然是外人的
        if (x.role === 'her' || x.outsider) return x
        if (forcedScene === 'desk' || forcedScene === 'private') return { ...x, role: 'owner', identity: 'owner' }
        if (forcedScene === 'group' || forcedScene === 'external') return { ...x, role: 'other', identity: 'other' }
        return { ...x, role: 'unknown', identity: 'unknown' }
      })
      : t.turns
    const turnSkips = []
    const got = await appendFrame(root, {
      sessionId: frameSid,
      ts: t.ts,
      text: t.text,
      tools: t.tools,
      refs: t.refs,
      scene: forcedScene || t.scene,
      turns: frameTurns,
      source: 'import',
      // 宿主会话格式版本：现在只认 v4，写进帧里，以后换解析器时能追。
      srcV: 'v4',
      // 帧上的 originSeq 由 appendFrame 用 hostSeq 写入；这里保持同值，
      // 避免「导入序号 t.n」和「宿主轮次」两个名字在代码里漂移。
      originSeq: t.endSeq || 0,
      // 同一件事的另一个名字：外部工具按宿主轮次对齐时读帧上的 originSeq。
      hostSeq: t.endSeq || 0,
      // 没有 turn/end.seq 的旧会话不往帧上写假锚点；t.n 只用来防重复导入。
      cursor: t.n,
      batchId: opts.batchId || '',
      // 写不进去时 appendFrame 的静默 [] 会把「档案没开/被占用」伪装成成功。
      onSkip: (reason) => {
        const r = String(reason || 'unknown')
        skipReasons.push(r)
        turnSkips.push(r)
      },
      // 测试或上层需要更短等待时可传入；默认仍走 appendFrame 的 5 秒。
      ...(Number(opts.lockTimeout) > 0 ? { lockTimeout: Number(opts.lockTimeout) } : {}),
    })
    if (got.length) imported++
    else {
      const why = turnSkips[turnSkips.length - 1] || 'unknown'
      // 没写进去的原因是「这轮本来就没内容/已经导过」可以接着看下一轮；
      // 锁超时、开关关着、编号写不进去这些不是这一轮的问题，继续往下只会
      // 把剩下的轮次也静默丢掉，所以立刻停在这一轮（2026-12-17，审计 G14-05）。
      if (why !== 'duplicate' && why !== 'empty') {
        const hint = SKIP_HINTS[why] || ''
        return {
          ok: false,
          sessionId: sid,
          imported,
          total: turns.length,
          skipped: turns.length - imported,
          stoppedAt: i + 1,
          ...(why === 'locked' ? { locked: true } : {}),
          error: `没写进去：${why}${hint ? `。${hint}` : ''}；已写入 ${imported} 轮，重试会从这一轮继续。`,
        }
      }
    }
    opts.onProgress?.({
      phase: 'turn',
      sessionId: sid,
      turn: i + 1,
      turns: turns.length,
      imported,
    })
  }
  // 全是「这轮已经导过」才允许报成功；开关没开、来源没接上、写锁被占都不能
  // 混成 imported:0 的成功（2026-12-08，审计 P1）。
  if (turns.length > 0 && imported === 0 && skippedTurns === 0) {
    const onlyDup = skipReasons.length >= turns.length && skipReasons.every((r) => r === 'duplicate')
    if (!onlyDup) {
      const reason = [...new Set(skipReasons)].join('/') || 'unknown'
      const hints = [...new Set(skipReasons)].map((r) => SKIP_HINTS[r]).filter(Boolean)
      return {
        ok: false,
        sessionId: sid,
        imported: 0,
        total: turns.length,
        error: `没写进去：${reason}${hints.length ? `。${hints.join('；')}` : ''}`,
      }
    }
  }
  if (failedFrames > 0) {
    return {
      ok: false,
      partial: true,
      failedFrames,
      sessionId: sid,
      imported,
      total: turns.length,
      skipped: turns.length - imported,
      error: `会话文件里有 ${failedFrames} 个损坏的 zstd 帧没读出来；已导入能读的 ${imported} 轮，原文件没动`,
    }
  }
  return { ok: true, sessionId: sid, imported, total: turns.length, skipped: turns.length - imported }
}

/**
 * 换房时把刚换下来的旧房补进档案（2026-12-09，用户 m04545）。
 *
 * 为什么不在设置页里让用户自己导：开了档案之后每轮本来就实时写帧，换房只是
 * 给「档案开得比这间房晚」补一段尾巴；换房又是旧房唯一不再增长的时点，
 * 此刻补不会追着写。已经实时写过的轮次按 hostSeq 跳过，不重导整间房。
 *
 * 边界：档案关着、来源不是 native、群房没开「包含群聊」时直接跳过并说明原因；
 * 读不到会话文件只记一条，不影响换房本身。
 *
 * @param {string} root
 * @param {string} sessionId
 * @param {{file?:string,log?:(msg:string)=>void,dryRun?:boolean}} [opts]
 */
export async function importClosedRoom(root, sessionId, opts = {}) {
  const rawSid = String(sessionId || '')
  const sid = stripPrefix(rawSid)
  if (!sid) return { ok: false, sessionId: '', skipped: 'no-session' }
  const { config } = await loadConfig(root)
  if (config?.archive?.enabled !== true) return { ok: true, sessionId: rawSid, skipped: 'disabled' }
  const provider = await resolveArchiveProvider(root, config)
  if (provider.id !== 'native') return { ok: true, sessionId: rawSid, skipped: 'provider' }
  // 群房默认不记；实时写帧在 appendFrame 里也按 channels 判，这里提前判一次，
  // 免得把整份群会话读进来再一条条丢。channels 里存的是宿主 id，带不带
  // session- 前缀都可能，按去前缀后的 id 比，别因为前缀差把闸门绕过去。
  const rooms = await readChannels(root).catch(() => [])
  const room = (Array.isArray(rooms) ? rooms : []).find((r) => r && sameSid(r.sessionId, rawSid))
  if (room && room.scene === 'group' && config?.archive?.includeGroup !== true) {
    return { ok: true, sessionId: rawSid, skipped: 'group-off' }
  }
  // 从索引里取这一间已经写过的帧，按宿主 seq 精确跳过。不能用「最后一条 seq」，
  // 那会把开档案之前的轮次一起跳过——它们正是要补的那段。
  const index = await loadIndex(root).catch(() => null)
  const entries = Array.isArray(index?.entries) ? index.entries : []
  const skipHostSeqs = new Set()
  let hasUnsequencedLive = false
  for (const e of entries) {
    if (!e || !sameSid(e.sessionId, rawSid)) continue
    if (Number(e.originSeq) > 0) skipHostSeqs.add(Number(e.originSeq))
    else if (e.source === 'settle') hasUnsequencedLive = true
  }
  const st = await readJson(archivePaths(root).state, null).catch(() => null)
  // 旧版本写的实时帧没有 originSeq，整份重导会和已有帧重复；宁可不补，
  // 也不把同一句话在档案里记两遍（用户第一次手动导入过的房间也走这一支）。
  const seq = Math.max(Number(st?.seq?.[rawSid] || 0), Number(st?.seq?.[sid] || 0))
  if (hasUnsequencedLive || (skipHostSeqs.size === 0 && seq > 0)) {
    return { ok: true, sessionId: rawSid, skipped: 'no-host-seq' }
  }
  const file = opts.file || (await sessionFileOf(sid, { fishRoot: root }))
  if (!file) return { ok: false, sessionId: rawSid, skipped: 'no-file', error: '找不到这个会话的原文文件' }
  return importSession(root, rawSid, { ...opts, file, skipHostSeqs })
}

/**
 * 补当前这间房：开档案之前的那段对话，按宿主 seq 去重后补进来。
 *
 * 为什么不让调用方自己读 home.json：设置页/自动补都只想知道「还差几轮」，
 * 当前房的 id 只存 home.json；统一在这里读，免得两边各写一遍可能漏前缀。
 *
 * @param {string} root
 * @param {{dryRun?:boolean}} [opts]
 */
export async function backfillCurrent(root, opts = {}) {
  const home = await readJson(join(root, 'home.json'), null).catch(() => null)
  const sid = stripPrefix(home?.sessionId || '')
  if (!sid) return { ok: false, pending: 0, error: '现在还没有一间正在用的房' }
  const out = await importClosedRoom(root, sid, { dryRun: opts.dryRun === true })
  return { ...out, sessionId: sid }
}

/**
 * @param {string} root
 * @param {string[]} sessionIds
 * @param {{dryRun?:boolean,includeCurrent?:boolean,scene?:string,batchId?:string,onProgress?:(p:any)=>void,shouldStop?:()=>boolean}} [opts]
 */
export async function importSessions(root, sessionIds, opts = {}) {
  const list = [...new Set((Array.isArray(sessionIds) ? sessionIds : []).map(stripPrefix).filter(Boolean))]
  if (!list.length) return { ok: false, error: '没有选会话', results: [] }
  if (list.length > MAX_IMPORT) return { ok: false, error: `一次最多导 ${MAX_IMPORT} 个会话`, results: [] }
  const { config } = await loadConfig(root)
  if (config?.archive?.enabled !== true) return { ok: false, error: '档案没开，先打开对话原文档案', results: [] }
  const provider = await resolveArchiveProvider(root, config)
  if (provider.id !== 'native' || !provider.available) return { ok: false, error: provider.reason || '原文来源还没接上', results: [] }
  const home = await readJson(join(root, 'home.json'), null)
  const homeSid = stripPrefix(home?.sessionId || '')
  const results = []
  for (let i = 0; i < list.length; i++) {
    if (opts.shouldStop?.()) {
      return { ok: false, error: '已取消', cancelled: true, results }
    }
    const sid = list[i]
    opts.onProgress?.({ phase: 'session-start', index: i, total: list.length, sessionId: sid })
    if (sid === homeSid && opts.includeCurrent !== true) {
      results.push({ ok: true, sessionId: sid, skipped: 'current-home' })
      opts.onProgress?.({ phase: 'session-done', index: i + 1, total: list.length, sessionId: sid, done: true })
      continue
    }
    const one = await importSession(root, sid, {
      dryRun: opts.dryRun === true,
      shouldStop: opts.shouldStop,
      scene: opts.scene || 'auto',
      batchId: opts.batchId || '',
      onProgress: (p) => opts.onProgress?.({ ...p, index: i, total: list.length }),
    })
    results.push(one)
    opts.onProgress?.({
      phase: 'session-done',
      index: i + 1,
      total: list.length,
      sessionId: sid,
      imported: Number(one.imported) || 0,
      ok: one.ok !== false,
      error: one.error || '',
    })
    if (one.cancelled || opts.shouldStop?.()) {
      return { ok: false, error: '已取消', cancelled: true, results }
    }
  }
  return { ok: true, results }
}

/** 最近一次导入任务（设置页轮询用）。 */
export function getImportJob(jobId) {
  const job = jobs.get(String(jobId || ''))
  return job ? publicJob(job) : null
}

/** 取消导入：只置标记，当前这一轮写完就停。 */
export function runningImportJob() {
  return [...jobs.values()].find((j) => j.status === 'running') || null
}

export function cancelImportJob(jobId) {
  const job = jobs.get(String(jobId || ''))
  if (!job) return null
  if (job.status === 'running') job.cancelRequested = true
  return publicJob(job)
}

/**
 * 后台导入：立即返回 jobId，跑完在 jobs 里更新。
 * 前置校验仍同步做（档案没开、provider 未接、数量不对），避免“任务创建了才失败”。
 * @param {string} root
 * @param {string[]} sessionIds
 * @param {{scene?:string, run?:Function, includeCurrent?:boolean}} [opts]
 */
export async function startImportJob(root, sessionIds, opts = {}) {
  pruneJobs()
  const list = [...new Set((Array.isArray(sessionIds) ? sessionIds : []).map(stripPrefix).filter(Boolean))]
  if (!list.length) return { ok: false, error: '要选至少一个旧会话' }
  if (list.length > MAX_IMPORT) return { ok: false, error: `一次最多导 ${MAX_IMPORT} 个会话` }
  const { config } = await loadConfig(root)
  if (config?.archive?.enabled !== true) return { ok: false, error: '档案没开，先打开对话原文档案' }
  const provider = await resolveArchiveProvider(root, config)
  if (provider.id !== 'native' || !provider.available) return { ok: false, error: provider.reason || '原文来源还没接上' }
  const writer = await ensureArchiveWriter(root, 'import')
  if (!writer.ok) return { ok: false, error: writer.reason || '另一个实例正在写档案；这个实例只读。' }
  const scene = String(opts.scene || 'auto')
  if (!['auto', 'desk', 'private', 'group', 'external', 'unknown'].includes(scene)) {
    return { ok: false, error: '不认识的来源；只能是自动、书房、私聊、群聊、外部或来源不明' }
  }
  const running = [...jobs.values()].find((j) => j.status === 'running')
  if (running) return { ok: false, busy: true, error: '已经有一个导入在跑', job: publicJob(running) }

  const id = `imp_${Date.now().toString(36)}_${++jobSeq}`
  const batchId = `ib_${Date.now().toString(36)}_${jobSeq}`
  const job = {
    id,
    batchId,
    scene,
    status: 'running',
    total: list.length,
    done: 0,
    imported: 0,
    current: '',
    currentImported: 0,
    failed: /** @type {Array<{sessionId:string, error:string}>} */ ([]),
    error: '',
    cancelRequested: false,
    startedAt: Date.now(),
    finishedAt: 0,
  }
  jobs.set(id, job)
  await setBatchStatus(root, batchId, { status: 'running', total: list.length, done: 0, failed: 0 }).catch(() => null)
  const runner = typeof opts.run === 'function' ? opts.run : importSessions
  Promise.resolve()
    .then(() => runner(root, list, {
      includeCurrent: opts.includeCurrent === true,
      scene,
      batchId,
      onProgress: (p) => {
        if (!p || job.status !== 'running') return
        if (p.phase === 'session-start') {
          job.current = String(p.sessionId || '')
          job.currentImported = 0
        } else if (p.phase === 'turn') {
          job.currentImported = Number(p.imported) || 0
        } else if (p.phase === 'session-done') {
          job.done = Number(p.index) || job.done + 1
          job.imported += Number(p.imported) || 0
          if (p.ok === false && p.error) job.failed.push({ sessionId: String(p.sessionId || ''), error: String(p.error) })
          job.current = ''
          job.currentImported = 0
        }
      },
      shouldStop: () => job.cancelRequested,
    }))
    .then(async (result) => {
      if (job.status !== 'running') return
      if (job.cancelRequested || result?.cancelled) {
        job.status = 'cancelled'
        job.error = ''
      } else if (result?.ok === false) {
        job.status = 'failed'
        job.error = String(result.error || '导入失败')
      } else if (job.failed.length) {
        job.status = 'partial'
      } else {
        job.status = 'done'
      }
      job.finishedAt = Date.now()
      await setBatchStatus(root, batchId, {
        status: job.status,
        total: job.total,
        done: job.done,
        failed: job.failed.length,
      }).catch(() => null)
    })
    .catch(async (err) => {
      if (job.status !== 'running') return
      job.status = 'failed'
      job.error = String(/** @type {any} */ (err)?.message ?? err)
      job.finishedAt = Date.now()
      await setBatchStatus(root, batchId, {
        status: 'failed',
        total: job.total,
        done: job.done,
        failed: job.failed.length,
        error: job.error,
      }).catch(() => null)
    })
  return { ok: true, jobId: id, job: publicJob(job) }
}

export const ARCHIVE_IMPORT_MAX = MAX_IMPORT
