/**
 * avatar.js —— 状态卡右上角那张头像
 *
 * 铁律：**插件包里不带任何头像图片**（2026-10-24 用户定）。
 * 界面上的圆头像来自 `<数据文件夹>/avatar.<ext>`，谁用谁自己传一张；
 * 没有这张文件时，客户端只画一个空框（一个圆圈 + 「鱼」字），不回落任何内置图片。
 * 原因写在 docs/B-技术契约.md §41：美术资源一旦打进包，开源分发时就变成授权问题，
 * 而这张图到底是谁的、能不能再分发，本机查不清。
 *
 * 只认四种格式，且上限 2MB —— 头像不需要更大，太大只会让 /avatar 每次读盘都变慢。
 */

import fs from 'node:fs'
import path from 'node:path'
import { retryRenameSync } from './rename.js'

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024

/** mime → 扩展名。只收浏览器里常见的四种图片。 */
export const AVATAR_TYPES = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
})

/** 扩展名 → mime（读盘时用）。 */
const EXT_MIME = Object.freeze({
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
})

/** 按顺序找，先找到的那个就是当前头像。 */
const PROBE = ['png', 'jpg', 'webp', 'gif']

/**
 * 按文件头认格式（2026-12-07，审查报告 P1-12）。
 *
 * 为什么不能只信 `mime`：这个字段是客户端自己填的，填错、或者干脆把别的文件
 * base64 一遍说「这是 image/png」，插件会原样存成 `avatar.png` 再以 `image/png`
 * 回给浏览器。浏览器对图片通常只会画不出来，但同一套判据以后要是挪到别处
 * （比如当附件），「信后缀」就是可被利用的那一环。这里与 photoanchor 收图同一条规矩：
 * 扩展名要跟字节对得上。
 */
function sniffImage(buf) {
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png'
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
  if (buf.length >= 4 && buf.subarray(0, 4).toString('latin1') === 'GIF8') return 'gif'
  if (buf.length >= 12
    && buf.subarray(0, 4).toString('latin1') === 'RIFF'
    && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp'
  return ''
}

function rootOf(root) {
  return String(root || '')
}

/**
 * 当前头像文件（绝对路径），没有就 null。
 *
 * 2026-12-18（审计 G18-05）：以前固定按 PROBE 顺序取第一个——换过格式但旧图
 * 没删掉时会一直读旧的那张。现在多张并存时取最近写入的一张；删掉多张的入口
 * 也不再只删第一张。
 */
export function avatarFile(root) {
  const dir = rootOf(root)
  if (!dir) return null
  let best = null
  let bestAt = -Infinity
  for (const ext of PROBE) {
    const file = path.join(dir, `avatar.${ext}`)
    try {
      const st = fs.statSync(file)
      if (st.isFile() && st.mtimeMs > bestAt) {
        best = file
        bestAt = st.mtimeMs
      }
    } catch { /* 不存在就试下一个 */ }
  }
  return best
}

/** 供 /avatar 路由与界面用的元信息。永远不抛。 */
export function avatarInfo(root) {
  const file = avatarFile(root)
  if (!file) return { present: false, mime: '', bytes: 0, at: '' }
  try {
    const st = fs.statSync(file)
    const ext = path.extname(file).slice(1).toLowerCase()
    return {
      present: true,
      mime: EXT_MIME[ext] || 'application/octet-stream',
      bytes: st.size,
      at: new Date(st.mtimeMs).toISOString(),
    }
  } catch {
    return { present: false, mime: '', bytes: 0, at: '' }
  }
}

/**
 * 存一张头像。
 *
 * 入参是客户端读出来的 `{ data: base64, mime }`（不用 multipart，理由与 /config 一样：
 * 这一层没有表单解析器，少一个解析器就少一处能出错的地方）。
 *
 * 返回 `{ ok: true, mime, bytes }` 或 `{ ok: false, why }`，**永不抛**。
 */
export function saveAvatar(root, input) {
  const dir = rootOf(root)
  if (!dir) return { ok: false, why: '没有数据文件夹' }
  const body = input && typeof input === 'object' ? input : {}
  const mime = String(body.mime || '').toLowerCase()
  const ext = AVATAR_TYPES[mime]
  if (!ext) return { ok: false, why: '只支持 png / jpg / webp / gif' }
  const raw = String(body.data || '')
  if (!raw) return { ok: false, why: '没有收到图片内容' }
  // 允许带 data URL 前缀，直接切掉
  const base64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw
  let buf
  try {
    buf = Buffer.from(base64, 'base64')
  } catch {
    return { ok: false, why: '图片内容不是合法的 base64' }
  }
  if (!buf || !buf.length) return { ok: false, why: '图片内容为空' }
  if (buf.length > AVATAR_MAX_BYTES) {
    return { ok: false, why: `图片太大（${Math.round(buf.length / 1024)}KB），上限 2MB` }
  }
  const actual = sniffImage(buf)
  if (!actual) return { ok: false, why: '这不是一张真图片：文件头对不上 png / jpg / webp / gif' }
  if (actual !== ext) return { ok: false, why: `这张图的格式和它的扩展名对不上（字节是 ${actual}，说的是 ${ext}）` }
  const file = path.join(dir, `avatar.${ext}`)
  const tmp = `${file}.tmp`
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(tmp, buf)
    retryRenameSync(tmp, file)
    // 换格式时把旧格式清掉，免得 /avatar 读到两张里的旧那张；删失败不能静默
    // （2026-12-18，审计 G18-05）。
    for (const other of PROBE) {
      if (other === ext) continue
      try {
        fs.unlinkSync(path.join(dir, `avatar.${other}`))
      } catch (e) {
        if (e?.code === 'ENOENT') continue
        return { ok: false, why: `新头像写进去了，但旧格式 avatar.${other} 没删掉：${e?.message || e}` }
      }
    }
    return { ok: true, mime, bytes: buf.length }
  } catch (e) {
    try { fs.unlinkSync(tmp) } catch { /* 清临时文件失败不影响结论 */ }
    return { ok: false, why: `写不进去：${e?.message || e}` }
  }
}

/** 删掉当前头像。没有也不算错。 */
export function removeAvatar(root) {
  const dir = rootOf(root)
  if (!dir) return { ok: true, removed: false }
  let removed = false
  for (const ext of PROBE) {
    const file = path.join(dir, `avatar.${ext}`)
    try {
      fs.unlinkSync(file)
      removed = true
    } catch (e) {
      if (e?.code === 'ENOENT') continue
      // 2026-12-18（审计 G18-05）：多格式并存时只删第一张会留下旧头像，
      // 失败的图具体是哪一张要说出来。
      return { ok: false, removed, why: `avatar.${ext} 删不掉：${e?.message || e}` }
    }
  }
  return { ok: true, removed }
}
