/**
 * media.js —— 让她「看得见」：图片落盘 + 视频抽帧拼图
 *
 * 为什么这么做（2026-10-23 定案，已实测）：
 *   她的会话是一个正常的 DSH 会话，**有 read_image 工具**。实测把一张写着 7
 *   的图片路径递给她，她用 read_image 读出来答「七」——原生多模态是通的。
 *   所以这里完全不需要去拼 `image` content block（那套 attachment 体系是给
 *   附件上传用的，插件侧没有稳定入口）。我们要做的只有一件事：
 *   **把画面变成她磁盘上的一个文件，然后把路径告诉她。**
 *
 * 依赖只有 ffmpeg（本机已有）。装/查的规矩（用户 2026-10-23 要求）：
 *   - 先探测，本机已装就直接用，不重复安装；
 *   - 没装时不静默失败，也不往插件包里塞二进制（几十 MB 且要跟着平台分发），
 *     而是把「怎么装」原样交给自检面板显示。
 */

import { spawnSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const FFMPEG_ENV = 'DSH_FISH_FFMPEG'

// 允许 MIME 白名单：与宿主 ImageAttachmentRef 的枚举一致
export const IMAGE_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

// 单张图上限。base64 会膨胀 4/3，太大会把请求体撑爆（观测台那边 8MB 上限）
export const MAX_IMAGE_BYTES = 6 * 1024 * 1024

/** 按魔数判类型；不信浏览器给的 mime（它会骗人，也会给空） */
export function sniffMime(buf) {
  if (!buf || buf.length < 12) return null
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  if (buf.slice(0, 3).toString('latin1') === 'GIF') return 'image/gif'
  return null
}

/**
 * 探测 ffmpeg 是否可用。**只读**，不安装任何东西。
 * @returns {{ok:boolean, bin:string, version:string, why:string}}
 */
export function detectFfmpeg(env = process.env) {
  // 环境变量被设成空串时要退回默认值：spawn('') 会直接抛
  // `TypeError: The argument 'file' cannot be empty`，而不是走「没找到 ffmpeg」这条路
  // （2026-10-30 在 CI 上把 ffmpeg 从 PATH 拿掉时踩到）。
  const bin = String(env[FFMPEG_ENV] ?? '').trim() || 'ffmpeg'
  const r = spawnSync(bin, ['-version'], { encoding: 'utf8', windowsHide: true, timeout: 8000 })
  if (r.error) {
    const missing = r.error.code === 'ENOENT'
    // 用户自己指过路径（DSH_FISH_FFMPEG）时要说清是哪一条不成立，
    // 否则他会对着 PATH 里的 ffmpeg 反复怀疑自己。
    const why = !missing
      ? String(r.error.message ?? r.error)
      : bin !== 'ffmpeg'
        ? `没找到 ffmpeg（DSH_FISH_FFMPEG 指向的 ${bin} 不可用）`
        : '没找到 ffmpeg'
    return { ok: false, bin, version: '', why }
  }
  const first = String(r.stdout ?? '').split('\n')[0] ?? ''
  const m = first.match(/ffmpeg version (\S+)/)
  return { ok: Boolean(m), bin, version: m?.[1] ?? '', why: m ? '' : '跑起来了但不是 ffmpeg' }
}

/** 媒体目录（她看过的画面都在这），返回绝对路径 */
export async function mediaDir(root) {
  const dir = join(root, 'media')
  await fs.mkdir(dir, { recursive: true })
  return dir
}

/**
 * 把一张图落到磁盘，返回路径。她之后用 read_image 读这个路径。
 * @param {string} root 状态库根
 * @param {Buffer} buf 图片字节
 * @param {{prefix?:string}} o
 */
export async function saveImage(root, buf, o = {}) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return { ok: false, why: '空图' }
  if (buf.length > MAX_IMAGE_BYTES) {
    return { ok: false, why: `图太大了（${(buf.length / 1048576).toFixed(1)}MB，上限 ${MAX_IMAGE_BYTES / 1048576}MB）` }
  }
  const mime = sniffMime(buf)
  if (!mime) return { ok: false, why: '这不是 png/jpg/webp/gif，或者文件坏了' }
  const dir = await mediaDir(root)
  // prefix 来自调用方，若不净化就能用 `../` 把文件写到 media/ 外面
  // （2026-12-17，审计 G17-19）：只留字母数字、横线和下划线。
  const prefix = String(o.prefix ?? 'img').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'img'
  const name = `${prefix}-${Date.now()}-${randomUUID().slice(0, 8)}.${IMAGE_MIME[mime]}`
  const path = join(dir, name)
  await fs.writeFile(path, buf)
  return { ok: true, path, mime, bytes: buf.length, name }
}

/** 从 base64（可带 data: 前缀）还原成 Buffer */
export function decodeBase64Image(data) {
  const s = String(data ?? '')
  const m = s.match(/^data:([^;]+);base64,(.*)$/s)
  const b64 = m ? m[2] : s
  if (!b64) return { ok: false, why: '没有图的数据' }
  try {
    return { ok: true, buf: Buffer.from(b64, 'base64'), declared: m?.[1] ?? '' }
  } catch (e) {
    return { ok: false, why: String(e?.message ?? e) }
  }
}

/** 用 ffmpeg 打印的 stderr 里抓时长（不额外依赖 ffprobe） */
export function parseDuration(stderr) {
  const m = String(stderr).match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/)
  if (!m) return 0
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
}

/** 图片/截图留在硬盘上的时间。三天够她"回头看那天看到的东西"，也不会积成垃圾。 */
export const MEDIA_TTL_MS = 3 * 24 * 60 * 60 * 1000

/**
 * 清掉过期的图片与截图。**只删自己写在 media/ 下的文件**，不碰别处。
 * 返回 {removed, kept}。删不掉不算错（可能正被别的程序占着），静默跳过。
 */
export async function sweepMedia(root, { now = Date.now(), ttlMs = MEDIA_TTL_MS } = {}) {
  const dir = await mediaDir(root)
  let removed = 0
  let kept = 0
  let names = []
  try {
    names = await fs.readdir(dir)
  } catch {
    return { removed, kept }
  }
  for (const name of names) {
    const p = join(dir, name)
    try {
      const st = await fs.stat(p)
      if (!st.isFile()) continue
      if (now - st.mtimeMs > ttlMs) {
        await fs.unlink(p)
        removed++
      } else kept++
    } catch {
      kept++
    }
  }
  return { removed, kept }
}
