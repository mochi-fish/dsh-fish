/**
 * photoanchor.js：判断事件的图片凭据。
 *
 * 2026-12-03 自写版（issue #194 评估之后，用户 m05294 定的三条：只认她这一轮真收到的图、
 * 独立目录名、有上限与淘汰）。与那份 PR 只差一件事——**不按时间窗猜**：PR 的做法是
 * 「半小时内最新一张没被引用过的图就归她」，于是她随手写的「我饿了」也会被标成「当时看着
 * 一张猫的照片」，假证据比没有证据更伤；这里只认她自己点名的图。
 *
 * 仅接受 growth_commit.photo 显式指定且通过输入检查的图片，不按时间窗推测关联。
 * 图片复制到 home/seen/<日期>/<sha 前16>.<ext>，事件保存 see: { sha, ext, at, day? }。
 * day 保留归档日期，兼容旧事件时再按既有路径规则查找。
 *
 * 按 ANCHOR_MAX 和 ANCHOR_MAX_BYTES 限制附件，超限淘汰最久未修改的图片。
 * 淘汰不删除判断，召回时提示附件缺失。自动备份默认跳过附件目录。
 */
import fs from 'node:fs/promises'
import { existsSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { extname, isAbsolute, join } from 'node:path'
import { logLine } from './log.js'
import { localDateKey } from './daykey.js'

/** 图相对 root 放哪儿（事件里写正斜杠） */
export const ANCHOR_REL = 'home/seen'
/** 最多留多少张 */
export const ANCHOR_MAX = 500
/** 图总共占多少字节 */
export const ANCHOR_MAX_BYTES = 200 * 1024 * 1024
/** 认哪些扩展名（与 lib/media.js 的白名单一致，jpeg 归一成 jpg） */
export const ANCHOR_EXT = new Set(['png', 'jpg', 'webp', 'gif'])
/** 只收一小时以内碰过的文件：再早的，她那一轮多半不是在说这张 */
export const ANCHOR_FRESH_MS = 60 * 60 * 1000
/** 单张大小上限，与宿主递图的口径一致 */
export const ANCHOR_FILE_MAX = 6 * 1024 * 1024

/** @param {string} root */
export function anchorDir(root) {
  return join(root, 'home', 'seen')
}

/** 事件里记的那条相对路径（正斜杠，跨平台一致）。日期按**本地**日历日，
 *  跟她的日记、召回行同一口径——UTC 的话凌晨那几张会落到前一天。 */
export function anchorRelOf(see, root = '') {
  const savedDay = /^\d{4}-\d{2}-\d{2}$/.test(String(see?.day ?? '')) ? see.day : ''
  const day = savedDay || dayOf(see?.at)
  const sha = String(see?.sha ?? '').slice(0, 16)
  const ext = String(see?.ext ?? 'png')
  const rel = `${ANCHOR_REL}/${day}/${sha}.${ext}`
  // 旧事件没有存储日：换时区后按同一个哈希在旧日期目录找回，不改账本。
  if (!savedDay && root && !existsSync(join(root, rel))) {
    try {
      const days = readdirSync(anchorDir(root)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
      for (const d of days) {
        const candidate = `${ANCHOR_REL}/${d}/${sha}.${ext}`
        if (existsSync(join(root, candidate))) return candidate
      }
    } catch { /* 没有附件仍返回原路径，由召回说明已经不在 */ }
  }
  return rel
}

/**
 * 取本地日历日。`at` 可能是 ISO 时刻，也可能已经是 `YYYY-MM-DD`。
 * @param {any} at
 */
export function dayOf(at) {
  const s = String(at ?? '')
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  return localDateKey(Date.parse(s)) || '0000-00-00'
}

/** @param {string} root @param {any} see */
export function anchorAbsOf(root, see) {
  return join(root, ...anchorRelOf(see, root).split('/'))
}

/** @param {string} ext */
function normExt(ext) {
  const e = String(ext ?? '').toLowerCase().replace(/^\./, '')
  return e === 'jpeg' || e === 'jpe' ? 'jpg' : e
}

/**
 * 文件头对不对得上扩展名。
 *
 * 只看扩展名等于相信别人递过来的名字：把一份别的文件改名叫 .png，也会被原样收进来，
 * 之后当「她当时看着的图」摆出来。这里按真文件头认（2026-12-07，审查报告 P0-6）。
 * @param {Buffer} buf
 * @param {string} ext
 */
export function looksLikeImage(buf, ext) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false
  const head = buf.subarray(0, 12)
  if (ext === 'png') return head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47
  if (ext === 'jpg') return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff
  if (ext === 'gif') return head.subarray(0, 4).toString('latin1') === 'GIF8'
  if (ext === 'webp') {
    return head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP'
  }
  return false
}

/**
 * 把她点名的图收进来。失败只返回原因，不抛——判断本身必须照常写下去。
 * @param {string} root
 * @param {{path?:string, now?:number}} o
 * @returns {Promise<{ok:true, see:{sha:string,ext:string,at:string,day:string}, rel:string, abs:string}|{ok:false, why:string}>}
 */
export async function keepPhoto(root, o = {}) {
  const raw = String(o?.path ?? '').trim()
  if (!raw) return { ok: false, why: '没有给路径' }
  // 网络共享（\\主机\共享、//主机/共享、\??\UNC\…）和设备路径（\\?\、\\.\）在碰文件系统之前就拒：
  // 对 UNC 路径 stat 会让插件进程去连那台主机的文件共享（Windows 上还可能拿当前用户的身份去认证）。
  // 和 works.js 收作品那条同一个判据。
  //
  // 2026-12-07：这条必须排在 isAbsolute 之前。`\\host\share\a.png` 在 Linux 上不是绝对路径，
  // 先过 isAbsolute 会退回「要完整的路径」，看起来拒了、其实走的是另一条判据；而这句判断
  // 是防它去连文件共享的，得先于任何「路径是否合法」的分支。
  if (/^(?:[\\/]{2}|[\\/]\?\?[\\/])/.test(raw)) return { ok: false, why: '网络共享和设备路径不收' }
  // 相对路径会被当成宿主进程的当前目录，收到哪儿完全看运气；只认用户给的完整路径。
  if (!isAbsolute(raw)) return { ok: false, why: '要完整的路径' }
  const ext = normExt(extname(raw))
  if (!ANCHOR_EXT.has(ext)) return { ok: false, why: `不是认识的图（${ext || '没有扩展名'}）` }
  let st
  try {
    st = await fs.stat(raw)
  } catch {
    return { ok: false, why: '这个路径读不到' }
  }
  if (!st.isFile()) return { ok: false, why: '这不是一个文件' }
  if (st.size <= 0) return { ok: false, why: '这张图是空的' }
  if (st.size > ANCHOR_FILE_MAX) return { ok: false, why: '这张图太大了' }
  const now = Number(o?.now) || Date.now()
  // 未来时间不是「刚收到的」：改过系统时钟、或者有人手改 mtime，都不该当成这一轮收到的图。
  // 比的是真实当下，不是传进来的 now —— now 在测试里可以往回拨来验时区。
  if (st.mtimeMs > Date.now() + 60_000) return { ok: false, why: '这张图的时间不对' }
  if (now - st.mtimeMs > ANCHOR_FRESH_MS) return { ok: false, why: '这张图不是最近收到的' }

  let buf
  try {
    buf = await fs.readFile(raw)
  } catch {
    return { ok: false, why: '图读不出来' }
  }
  if (!looksLikeImage(buf, ext)) return { ok: false, why: '这不是一张真的图' }
  const sha = createHash('sha256').update(buf).digest('hex')
  const see = { sha, ext, at: new Date(now).toISOString(), day: dayOf(new Date(now).toISOString()) }
  const abs = anchorAbsOf(root, see)
  try {
    await fs.mkdir(join(abs, '..'), { recursive: true })
    await fs.writeFile(abs, buf)
  } catch (err) {
    return { ok: false, why: '图没存下来：' + String(/** @type {any} */ (err)?.message ?? err) }
  }
  await pruneAnchors(root).catch(() => {})
  return { ok: true, see, rel: anchorRelOf(see), abs }
}

/**
 * 超出上限就按最久没动过的删，只删图。
 * @param {string} root
 * @param {{max?:number, maxBytes?:number}} o
 */
export async function pruneAnchors(root, o = {}) {
  const max = Math.max(1, Number(o.max) || ANCHOR_MAX)
  const maxBytes = Math.max(1024 * 1024, Number(o.maxBytes) || ANCHOR_MAX_BYTES)
  const dir = anchorDir(root)
  /** @type {{path:string, size:number, at:number}[]} */
  const files = []
  let days
  try {
    days = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return { removed: 0 }
  }
  const touchedDay = new Set()
  for (const d of days) {
    if (!d.isDirectory()) continue
    const dayDir = join(dir, d.name)
    let names
    try {
      names = await fs.readdir(dayDir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const n of names) {
      if (!n.isFile()) continue
      // 只认锚点图本身：keepPhoto 只写「sha 前 16 位 + 白名单扩展名」；day 目录里
      // 出现人工放的文件或临时文件时，不能当成图锚点按最旧删掉（注释原话「只删图」）。
      const m = /^([0-9a-f]{16})\.([a-z0-9]+)$/i.exec(n.name)
      if (!m || !ANCHOR_EXT.has(m[2].toLowerCase())) continue
      const p = join(dayDir, n.name)
      try {
        const st = await fs.stat(p)
        files.push({ path: p, size: st.size, at: st.mtimeMs, dayDir })
      } catch { /* 读不到就跳过 */ }
    }
  }
  files.sort((a, b) => a.at - b.at)
  let total = files.reduce((s, f) => s + f.size, 0)
  let removed = 0
  for (const f of files) {
    if (files.length - removed <= max && total <= maxBytes) break
    try {
      await fs.unlink(f.path)
      total -= f.size
      removed += 1
      touchedDay.add(f.dayDir)
    } catch { /* ignore */ }
  }
  // 清掉被删空的 day 目录，避免 home/seen 下留一地空壳日期目录。
  for (const dayDir of touchedDay) {
    await fs.rmdir(dayDir).catch(() => {})
  }
  if (removed) {
    logLine('info', ['图锚点超出上限，清掉了', `removed=${removed}`, `keep<=${max}`, `bytes<=${maxBytes}`], root)
  }
  return { removed }
}

/** 召回时跟一句；图不在了由调用方决定怎么说 */
export function seeLine(see) {
  return `〔当时看着一张图：${anchorRelOf(see)}〕`
}
