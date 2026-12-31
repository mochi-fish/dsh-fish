// @ts-check
/**
 * 档案索引只在它变了的时候重读（2026-12-30）。
 *
 * index.json 两万轮就有十几 MB，拆一次要 0.1 秒。以前他每说一句、导旧房每导一轮、
 * 设置页每刷一次都整份重拆，有时只为问一句「这间是不是群房」：导十轮要将近一秒。
 *
 * 现在拆过的留在内存里，拿文件的编号、大小、改动时间认它：没变就接着用，别的进程重建过、
 * 从备份恢复过也认得出来。新写的几轮在 index-pending.jsonl 里，它只往后追加，接着上次读到的地方读。
 * 磁盘上的格式一个字没动。
 */
import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'
import { bareSessionId } from './sid.js'
import { readJson } from './store.js'

/** 这几样成千上万条都一样，拆开时却各存了一份：两万条光文件路径就是十几 MB。 */
const SHARED = ['sessionId', 'day', 'scene', 'speaker', 'identity', 'source', 'srcV', 'batch']

/**
 * @typedef {{ id: string, ts: number, sessionId: string, scene: string, file: string, [key: string]: any }} Entry
 * @typedef {{ v: number, entries: Entry[], [key: string]: any }} Index
 * @typedef {object} Held
 * @property {string} file
 * @property {string} stamp
 * @property {Index} index 压实过的那一份，不含新写的几轮
 * @property {Set<string>} ids
 * @property {Set<string>} groups 哪几间记着群聊
 * @property {(path: string) => string} placed 见 placeIn
 * @property {Grown | null} grown 并进新写的几轮以后
 *
 * @typedef {object} Grown
 * @property {string | null} stamp null = 这次没读成，下次再读
 * @property {number} [ino]
 * @property {number} read 读到第几个字节；没写完的半行不算
 * @property {Buffer} last 读到的最后一整行，连换行。接着读之前拿它认还是不是同一个文件
 * @property {Entry[]} rows 压实过的那份里没有的
 * @property {Set<string>} ids
 * @property {Index} index
 */

/** 只留最近用的那一份：一个进程平时只有一个家。 @type {Held | null} */
let held = null
/** 设置页一打开好几处同时要：等同一次就行。 @type {{ key: string, work: Promise<Held> } | null} */
let reading = null

async function statOf(file) {
  try {
    return await fs.stat(file)
  } catch (err) {
    if (/** @type {any} */ (err)?.code === 'ENOENT') return null
    throw err
  }
}

const stampOf = (st) => (st ? `${st.ino}:${st.size}:${st.mtimeMs}` : '')

/** 没有这个文件给空串。先取这个再读文件：读的时候它又变了，下一次就会重读。 */
export const indexStamp = async (file) => stampOf(await statOf(file))

/**
 * 一条原文在这个家里的哪个文件。索引里记的是写下那一刻的全路径，家搬过、改过名、从别的机器
 * 恢复过，那条路径就不在了：原文一条没少，翻起来却说「档案里确实没有」。所以只认后半截的
 * 年月日和房间，前半截按现在的家算；照旧全路径写回去，老版本认得。
 */
function placeIn(index) {
  const frames = join(dirname(index), 'frames')
  /** @type {Map<string, string>} */
  const known = new Map()
  /** @param {string} path */
  return (path) => {
    let here = known.get(path)
    if (here === undefined) {
      const tail = /[\\/](\d{4})[\\/](\d\d)[\\/](\d\d)[\\/]([^\\/]+\.jsonl)$/.exec(String(path ?? ''))
      here = tail ? join(frames, ...tail.slice(1)) : path
      known.set(path, here)
    }
    return here
  }
}

/** @returns {Held} */
function take(file, stamp, index) {
  // 编号查帧、按房按天的条数这几张表留在磁盘上给别的读法用，内存里没人查，不留。
  const { entries, sessions, byId, bySession, byDay, byRef, ...rest } = index || {}
  /** @type {Entry[]} */
  const kept = []
  const ids = new Set()
  const groups = new Set()
  const same = new Map()
  const placed = placeIn(file)
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e?.id || ids.has(String(e.id))) continue
    ids.add(String(e.id))
    e.file = placed(e.file)
    for (const key of SHARED) {
      const had = same.get(e[key])
      if (had !== undefined) e[key] = had
      else same.set(e[key], e[key])
    }
    if (e.scene === 'group') groups.add(bareSessionId(e.sessionId))
    kept.push(e)
  }
  return { file, stamp, index: { v: 0, ...rest, entries: kept }, ids, groups, placed, grown: null }
}

/** 压实过的那一份；没有文件或文件坏了就是空的，`v` 为 0。 @returns {Promise<Held>} */
async function baseOf(file) {
  const stamp = await indexStamp(file)
  if (held && held.file === file && held.stamp === stamp) return held
  const key = `${file}:${stamp}`
  if (reading?.key !== key) {
    reading = { key, work: (async () => take(file, stamp, stamp ? await readJson(file, null) : null))() }
  }
  const { work } = reading
  try {
    const got = await work
    held = got
    return got
  } finally {
    if (reading?.work === work) reading = null
  }
}

const NOTHING = Buffer.alloc(0)

/** 从第 `from` 个字节读到末尾；读不成给 null。 */
async function tailOf(file, from) {
  let fh = null
  try {
    fh = await fs.open(file, 'r')
    const { size } = await fh.stat()
    const buf = Buffer.alloc(Math.max(0, size - from))
    const { bytesRead } = await fh.read(buf, 0, buf.length, from)
    return buf.subarray(0, bytesRead)
  } catch {
    return null
  } finally {
    await fh?.close()
  }
}

/** @param {Held} base @param {string} file @returns {Promise<Grown>} */
async function grow(base, file) {
  const st = await statOf(file)
  const stamp = stampOf(st)
  const was = base.grown
  if (was && was.stamp === stamp) return was
  let more = was && st && was.ino === st.ino && st.size >= was.read ? was : null
  let from = more ? more.read - more.last.length : 0
  let tail = st ? await tailOf(file, from) : NOTHING
  // 同步盘、手改会在原地把内容换掉，编号照旧、大小照样变大。上次那一行不在原处，就从头读
  if (more && tail && !tail.subarray(0, more.last.length).equals(more.last)) {
    more = null
    from = 0
    tail = await tailOf(file, 0)
  }
  // 刚好被别人压实掉了、或者一时打不开：先按没有新的算，不记住，下次再读。条数对不上时外面会再看一眼
  const unread = tail === null
  if (tail === null) tail = more ? more.last : NOTHING
  const rows = more ? [...more.rows] : []
  const ids = new Set(more?.ids)
  for (const line of tail.toString('utf8').split('\n')) {
    if (!line.trim()) continue
    let e = null
    // 半行、坏行跳过：重建时会从原文补回来
    try { e = JSON.parse(line) } catch { continue }
    const id = String(e?.id || '')
    if (!id || base.ids.has(id) || ids.has(id)) continue
    ids.add(id)
    e.file = base.placed(e.file)
    rows.push(e)
  }
  const entries = rows.length ? [...base.index.entries, ...rows] : base.index.entries
  const end = tail.lastIndexOf(0x0a) + 1
  base.grown = {
    stamp: unread ? null : stamp, ino: st?.ino, read: from + end, rows, ids,
    last: Buffer.from(tail.subarray(end > 1 ? tail.lastIndexOf(0x0a, end - 2) + 1 : 0, end)),
    index: { ...base.index, frameCount: entries.length, entries },
  }
  return base.grown
}

/**
 * 索引现在的样子，并好了新写的几轮。只读：不重建，也不写任何文件。
 * 两次之间什么都没变，拿到的就是同一个对象，照着它算出来的东西可以接着用。
 *
 * @param {{ index: string, pending: string }} paths
 */
export async function heldIndex({ index: file, pending }) {
  const base = await baseOf(file)
  const { rows, index } = await grow(base, pending)
  return { base: base.index, pending: rows, index, groups: base.groups }
}

/** 刚重建完：手上就是全的，不必再把写出去的那份读回来。`stamp` 见 indexStamp。 */
export function holdIndex(file, stamp, index) {
  held = take(file, stamp, index)
}

/** 放掉手上的：档案清空了，或者有人就要重读一遍。 */
export function dropIndex() {
  held = null
}
