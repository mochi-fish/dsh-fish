// 从导出包还原档案：manifest.json + frames（目录或拼好的 JSONL）。
//
// 为什么只允许空目录：还原不是合并。实时房已经有 state.seq、索引和正在写的帧，
// 把另一台机器的旧帧倒进去，最轻是 id 撞车，最重是把实时房的 state 覆盖回旧账。
// 所以这里宁可拒绝，也不做“智能合并”；真要搬，先还原到空目录，再让用户自己决定
// 要不要替换（2026-12-08，用户 m11860）。
//
// 为什么先写临时目录再整体换名：直接往目标 archive 里写，写到一半进程被杀就会留半份包；
// 下次重试被“不是空目录”挡住，用户只能自己找目录删（2026-12-08，用户 m02218）。
// 现在帧全部写进同级的 .restore-staging-*，写完才 rename 成 archive/——rename 是原子的，
// 崩在换名之前目标里什么都没有，可以原地重试；崩在换名之后则是一份完整档案，
// 索引缺失会在下次 loadIndex 时重建，不会出现“一半”的状态。
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { createHash } from 'node:crypto'
import os from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { archivePaths, framePath, FRAME_VERSION, rebuildIndex, releaseArchiveWriter } from './archive.js'
import { localDateKey } from './daykey.js'

const DAY = 86400000
const STAGING_PREFIX = '.restore-staging-'
// 暂存目录的归属标记：只清得出“确实是我家还原崩掉留下的”那个，
// 用户自己建的同名目录或另一台机器上的还原不能被按前缀+mtime 顺手删掉
// （2026-12-17，审计 G15-08）。
const STAGING_OWNER = '.restore-owner.json'
// 崩溃留下的临时目录一小时后再清：太短可能误删另一个正在写的还原（同机两个窗口），
// 太长会白占一块磁盘。清理失败不影响重试，只是留到下次。
const STAGING_STALE_MS = 3600000

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

// 本地日，和 framePath/dayKey 同口径；不用 toISOString（那是 UTC，UTC+8 的凌晨会归前一天）。
function dayOf(ts) {
  return localDateKey(ts)
}

function isFrame(x) {
  return Boolean(
    x
    && typeof x === 'object'
    && typeof x.id === 'string'
    && x.id.startsWith('ar_')
    && typeof x.sessionId === 'string'
    && x.sessionId
    && Number.isFinite(Number(x.ts))
    && (typeof x.text === 'string' || Array.isArray(x.turns))
    // 不认识的更高版本不写进来：旧读取路径按旧字段解释，会读出错内容。
    && !(Number(x.v) > FRAME_VERSION),
  )
}

async function readJsonl(file) {
  const raw = await fsp.readFile(file, 'utf8')
  const out = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const x = JSON.parse(line)
      if (isFrame(x)) out.push(x)
    } catch {
      // 坏行不阻塞其它帧；报告里会算 skipped。
    }
  }
  return out
}

// 只认「items 真能落到文件上」的清单：导出按钮给的是扁平 JSONL，旁边那份清单
// 记的却是分片路径，对不上就忽略，免得整包被当成「全部校验失败」（2026-12-08，用户 m01020）。
async function guessManifest(sourcePath) {
  const file = join(sourcePath, 'manifest.json')
  try {
    const m = JSON.parse(await fsp.readFile(file, 'utf8'))
    if (m?.v !== 1 || !Array.isArray(m.items) || !m.items.length) return ''
    const base = await fsp.realpath(resolve(sourcePath))
    const first = resolve(base, String(m.items[0]?.path || '').split(/[\\/]+/).filter(Boolean).join(sep))
    if (first !== base && !first.startsWith(base + sep)) return ''
    const real = await fsp.realpath(first)
    return real === base || real.startsWith(base + sep) ? file : ''
  } catch { return '' }
}

async function walkJsonl(dir) {
  const out = []
  const stack = [dir]
  while (stack.length) {
    const d = stack.pop()
    let ents = []
    try {
      ents = await fsp.readdir(d, { withFileTypes: true })
    } catch {
      continue
    }
    for (const ent of ents) {
      const p = join(d, ent.name)
      if (ent.isDirectory()) stack.push(p)
      else if (ent.isFile() && ent.name.endsWith('.jsonl')) out.push(p)
    }
  }
  return out.sort()
}

function instanceFile(name) {
  // writer.lock / .tmp / .corrupt.* 是实例启动时就会建的管理文件，不算“已经有帧”。
  // 否则一个从没写过的实时房会永远还原不进去。
  return (
    name === 'writer.lock'
    || name === '.lock'
    || name.startsWith('.tmp')
    || name.startsWith('.corrupt')
  )
}

function emptyArchive(root) {
  const dir = archivePaths(root).dir
  if (!fs.existsSync(dir)) return true
  try {
    return fs.readdirSync(dir).every(instanceFile)
  } catch {
    return false
  }
}

// 上一次还原崩在写临时目录的阶段，会留下 .restore-staging-*。它们不在 archive 里，
// 不影响重试；这里只把确认孤儿的清掉，免得越积越多。
// 不按“前缀 + mtime”直接删：那会误删用户自己建的目录、另一个正在慢跑的还原，
// 甚至软链指向的地方（2026-12-17，审计 G15-08）。
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    // EPERM 说明进程存在只是没权限发信号；ESRCH 才是真的没了。
    return e?.code === 'EPERM'
  }
}

async function cleanStaleStaging(root) {
  let ents = []
  try {
    ents = await fsp.readdir(root, { withFileTypes: true })
  } catch {
    return
  }
  const now = Date.now()
  for (const ent of ents) {
    if (!ent.isDirectory() || !ent.name.startsWith(STAGING_PREFIX)) continue
    const dir = join(root, ent.name)
    try {
      const st = await fsp.lstat(dir)
      if (!st.isDirectory() || st.isSymbolicLink()) continue
      let owner = null
      try { owner = JSON.parse(await fsp.readFile(join(dir, STAGING_OWNER), 'utf8')) } catch { owner = null }
      // 认不出归属的目录不碰：宁可留垃圾，也不能删错别人的东西。
      if (!owner || typeof owner !== 'object') continue
      if (now - st.mtimeMs <= STAGING_STALE_MS) continue
      if (owner.host === os.hostname() && pidAlive(Number(owner.pid))) continue
      await fsp.rm(dir, { recursive: true, force: true })
    } catch {
      // 清不掉就留着，不影响这次还原。
    }
  }
}

/**
 * @param {string} root 目标空目录（会创建 archive/）
 * @param {{manifestPath?:string, sourcePath:string, dryRun?:boolean}} opts
 * @returns {Promise<{ok:boolean, dryRun:boolean, files:number, frames:number, skipped:number, duplicates:number, written:number, target:string}>}
 */
export async function restoreArchive(root, opts = {}) {
  const sourcePath = resolve(String(opts.sourcePath || ''))
  if (!sourcePath || !fs.existsSync(sourcePath)) throw new Error('没有找到导出源：' + sourcePath)
  // 有 events.jsonl 就是活的鱼家数据文件夹（HTTP 只挡了本实例的 live root，
  // CLI 换台机器也可能指到另一个活房）。还原只写空目录，绝不碰活档案。
  if (fs.existsSync(join(root, 'events.jsonl'))) {
    throw new Error('这个目录里有 events.jsonl，是活的会话档案，不能往里还原。请换一个空目录。')
  }
  if (!emptyArchive(root)) throw new Error('目标不是空目录：archive 已经有帧。还原只允许空目录，避免覆盖实时房。')

  const st = await fsp.stat(sourcePath)
  let manifestPath = opts.manifestPath ? resolve(String(opts.manifestPath)) : ''
  if (!manifestPath && st.isDirectory()) manifestPath = await guessManifest(sourcePath)
  let manifest = null
  if (manifestPath) {
    try {
      manifest = JSON.parse(await fsp.readFile(manifestPath, 'utf8'))
    } catch (e) {
      throw new Error('读不了 manifest.json：' + (e?.message || e))
    }
    if (!manifest || manifest.v !== 1 || !Array.isArray(manifest.items)) throw new Error('manifest.json 不是本档案库的导出清单（v1 + items）')
  }

  let files = []
  const frames = []
  let skipped = 0
  const skippedReasons = []
  const skip = (reason) => {
    skipped += 1
    if (skippedReasons.length < 50) skippedReasons.push(reason)
  }
  if (st.isDirectory()) {
    // 目录模式：按 manifest 的逐文件 sha256 验，再逐行读；这样能发现“少了个文件/文件被改过”。
    const items = manifest?.items || []
    const base = resolve(sourcePath)
    for (const item of items) {
      // 清单里的 path 一律是正斜杠（export 用 replace(/\\/g, '/') 写），
      // 这里按当前平台拼；再挡一次“../ 指到导出目录外面”，包是用户自己搬来的，
      // 但还原不该替一个坏清单去读包外的文件（2026-12-08，用户 m11860）。
      const rel = String(item?.path || '').split(/[\\/]+/).filter(Boolean).join(sep)
      const file = resolve(base, rel)
      if (file !== base && !file.startsWith(base + sep)) {
        skip(`清单路径越界：${item?.path || ''}`)
        continue
      }
      // 词法前缀挡不住指向包外的软链/目录联接：真读之前按真实路径再确认一次在包内
      // （2026-12-17，审计 G15-07）。
      let real = ''
      try {
        real = await fsp.realpath(file)
      } catch {
        skip(`清单里的文件不存在：${item?.path || ''}`)
        continue
      }
      let realBase = ''
      try { realBase = await fsp.realpath(base) } catch { realBase = '' }
      if (!realBase || (real !== realBase && !real.startsWith(realBase + sep))) {
        skip(`清单路径越界：${item?.path || ''}`)
        continue
      }
      let buf
      try {
        buf = await fsp.readFile(real)
      } catch {
        skip(`清单里的文件不存在：${item?.path || ''}`)
        continue
      }
      if (Number(item.bytes) !== buf.length || String(item.sha256 || '').toLowerCase().trim() !== sha256(buf)) {
        skip(`校验不符：${item?.path || ''}`)
        continue
      }
      files.push(file)
      frames.push(...(await readJsonl(file)))
    }
    if (!items.length) {
      // 没有可用清单：先认导出按钮产出的扁平包，别把整个文件夹里的 jsonl 都当原文。
      let direct = []
      try {
        direct = (await fsp.readdir(sourcePath, { withFileTypes: true }))
          .filter((e) => e.isFile() && /^dsh-fish-archive.*\.jsonl$/i.test(e.name))
          .map((e) => join(sourcePath, e.name)).sort()
      } catch { /* 目录读不了就退回递归扫 */ }
      files = direct.length ? direct : await walkJsonl(sourcePath)
      for (const file of files) frames.push(...(await readJsonl(file)))
    }
  } else {
    files = [sourcePath]
    frames.push(...(await readJsonl(sourcePath)))
  }

  const seen = new Set()
  const byFile = new Map()
  let duplicates = 0
  for (const frame of frames) {
    if (seen.has(frame.id)) {
      duplicates += 1
      continue
    }
    seen.add(frame.id)
    const ts = Number(frame.ts) || Date.now()
    // 目标路径按帧自己的 ts/sessionId 重算，不信导出包里的相对路径；
    // 这样导出的扁平 JSONL 和目录包都能还原成同一种结构。
    // 键存相对 archive/ 的路径：写入时要拼到临时目录下，最后整体换名，
    // 不能把 root 提前焊死在路径里。
    const rel = relative(archivePaths(root).dir, framePath(root, frame.sessionId, ts))
    if (!byFile.has(rel)) byFile.set(rel, [])
    byFile.get(rel).push({ ...frame, ts, day: frame.day || dayOf(ts) })
  }

  let written = 0
  // 2026-12-14（用户 m01547；审计第 3 条）：执行前列出将写入/清理的文件。
  // 只允许空档案，所以这里能清的只有实例管理文件；坏文件会在提交时当场拒绝。
  let willRemove = []
  try {
    const targetDir = archivePaths(root).dir
    if (fs.existsSync(targetDir)) willRemove = (await fsp.readdir(targetDir)).filter((name) => instanceFile(name))
  } catch { /* 列不出来时由提交阶段再拒绝 */ }
  const willWrite = [...byFile.keys()]
  if (opts.dryRun) {
    return { ok: true, dryRun: true, files: files.length, frames: frames.length, skipped, skippedReasons, duplicates, written: 0, target: archivePaths(root).dir, willRemove, willWrite }
  }
  // 一个文件都没还原进去时别报成功：全部哈希不符/路径越界和“还原好了”不是一回事。
  if (frames.length === 0) {
    return {
      ok: false, dryRun: false, files: files.length, frames: 0, skipped, skippedReasons, duplicates, written: 0,
      target: archivePaths(root).dir,
      error: skipped > 0
        ? '导出包里没有一个文件能还原（校验不符或路径越界），什么都没写。'
        : '导出包里没有会话帧，什么都没写。',
    }
  }

  const targetDir = archivePaths(root).dir
  await fsp.mkdir(root, { recursive: true })
  await cleanStaleStaging(root)
  // 先全部写进同级临时目录，最后 rename 成 archive/：rename 原子，
  // 崩在它之前目标里什么都没有（可重试），崩在它之后就是一份完整档案。
  const stageRoot = await fsp.mkdtemp(join(root, STAGING_PREFIX))
  let committed = false
  try {
    await fsp.writeFile(join(stageRoot, STAGING_OWNER), JSON.stringify({ pid: process.pid, host: os.hostname(), at: Date.now() }), 'utf8')
    for (const [rel, list] of byFile) {
      const file = join(stageRoot, 'archive', rel)
      await fsp.mkdir(dirname(file), { recursive: true })
      const body = list.map((x) => JSON.stringify(x)).join('\n') + '\n'
      // 临时目录是这次还原独占的；wx 仍然保留，防同一进程重入。
      await fsp.writeFile(file, body, { encoding: 'utf8', flag: 'wx' })
      written += list.length
    }
    // 目标里只允许实例管理文件（writer.lock 等），它们不是帧；换名前清掉。
    if (fs.existsSync(targetDir)) {
      for (const name of await fsp.readdir(targetDir)) {
        if (!instanceFile(name)) {
          throw new Error('目标 archive 在还原过程中多出了别的文件，已停止，什么都没覆盖。')
        }
        await fsp.rm(join(targetDir, name), { recursive: true, force: true })
      }
      try {
        await fsp.rmdir(targetDir)
      } catch (e) {
        throw new Error('目标 archive 目录清不掉：' + (e?.message || e))
      }
    }
    await fsp.rename(join(stageRoot, 'archive'), targetDir)
    committed = true
    const idx = await rebuildIndex(root)
    if (idx?.rebuilt === false) {
      throw new Error(`索引重建失败：${idx.error || '档案暂时被占用，稍后再试'}（已写入 ${written} 条，索引未更新）。`)
    }
    // 重建失败时上面已抛错；这里再核对帧数，不能让“还原成功”的名头盖住一个
    // 读不到全量帧的索引（2026-12-17，审计 G14-07）。
    if (Number(idx?.frameCount ?? 0) !== written) {
      throw new Error(`索引重建后帧数对不上（写入 ${written} 条，索引 ${Number(idx?.frameCount ?? 0)} 条）。`)
    }
    await fsp.rm(stageRoot, { recursive: true, force: true }).catch(() => {})
  } catch (err) {
    if (committed) {
      // 换名之后才失败的：目标里只有这次还原的帧，整个撤掉就能回到可重试的空目录。
      await fsp.rm(targetDir, { recursive: true, force: true }).catch(() => {})
      releaseArchiveWriter(root)
    }
    await fsp.rm(stageRoot, { recursive: true, force: true }).catch(() => {})
    throw err
  }
  // skipped>0 说明包不完整：写进去的部分可用，但不能当“完整还原”报成功。
  const partial = skipped > 0
  return { ok: true, dryRun: false, partial, files: files.length, frames: frames.length, skipped, skippedReasons, duplicates, written, target: archivePaths(root).dir, removed: willRemove, replaced: willWrite }
}

export function archiveRestoreSourceLabel(sourcePath) {
  const p = resolve(String(sourcePath || ''))
  return relative(process.cwd(), p) || '.'
}
