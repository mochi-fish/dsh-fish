/**
 * 封面图：把视频的门面留下来。
 *
 * 为什么是封面而不是视频里的某一帧：
 *   她读的是标题、简介、评论、弹幕、字幕——全是文字。给她一张"某一帧"，
 *   是在暗示她看过画面，而她没看过。封面不一样：封面是这条视频对外的样子，
 *   是任何人点进去之前看到的同一张图，送她不撒谎。
 *
 * 落盘在 `out/covers/<BV>.jpg`，跟着状态库走（重开也不删）。
 * 单张上限 4MB、超时 8 秒；拿不到就返回空串，绝不因为一张图拖垮一次唤醒。
 */
import fs from 'node:fs'
import path from 'node:path'
import { paths } from './store.js'
import { slashed } from './posix.js'

const MAX_BYTES = 4 * 1024 * 1024
const TIMEOUT_MS = 8000
const REFERER = 'https://www.bilibili.com/'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

/** BV 号白名单：只认这个形状，别的一律当不认识（不拼打不开的地址） */
export function isBvid(x) {
  return /^BV[0-9A-Za-z]{10}$/.test(String(x ?? ''))
}

export function coverDir(root) {
  return path.join(paths(root).outDir, 'covers')
}

// 只认 B 站自己的图片域名：pic 来自外部接口/事件，若原样去取，等于让一条
// 内容把本地进程当代理去打内网或任意主机（2026-12-17，审计 G17-16）。
const COVER_HOSTS = ['hdslb.com', 'biliimg.com']

export function isCoverHost(url) {
  try {
    const u = new URL(String(url))
    if (u.protocol !== 'https:') return false
    const h = u.hostname.toLowerCase()
    return COVER_HOSTS.some((d) => h === d || h.endsWith(`.${d}`))
  } catch {
    return false
  }
}

/** 看魔数认图，不认 content-type（2026-12-17，审计 G17-15）：CDN 坏页/HTML 错误页
 *  可能带着 image/jpeg 的头，存成 .jpg 以后永远当封面用。 */
export function sniffImage(buf) {
  if (!buf || buf.length < 3) return ''
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png'
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  if (buf.toString('ascii', 0, 4) === 'GIF8') return 'gif'
  return ''
}

const IMAGE_EXTS = ['jpg', 'png', 'webp', 'gif']

/** 已经存过的返回绝对路径，没存过返回空串 */
export function coverPath(root, bvid) {
  if (!isBvid(bvid)) return ''
  for (const ext of IMAGE_EXTS) {
    const p = path.join(coverDir(root), `${bvid}.${ext}`)
    try {
      if (fs.statSync(p).size > 0) {
        // 扩展名与魔数对不上的是历史坏缓存（G17-15）：不能复用，让 fetchCover 重下。
        if (sniffImage(fs.readFileSync(p)) === ext) return p
      }
    } catch { /* 没有就试下一个扩展名 */ }
  }
  return ''
}

/** B 站返回的 pic 常常是 `//i0.hdslb.com/...`，补成 https */
export function normPic(url) {
  const s = String(url ?? '').trim()
  if (!s) return ''
  if (s.startsWith('//')) return `https:${s}`
  if (/^https?:\/\//i.test(s)) return s
  return ''
}

/**
 * 下载封面。已有就复用；失败返回空串（调用方按"没有图"处理）。
 * @returns {Promise<string>} 绝对路径
 */
export async function fetchCover({ root, bvid, pic, fetchImpl = fetch, log, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES } = {}) {
  const url = normPic(pic)
  if (!url || !isBvid(bvid) || !isCoverHost(url)) return ''
  const hit = coverPath(root, bvid)
  if (hit) return hit
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), Math.max(1, Number(timeoutMs) || TIMEOUT_MS))
  const limit = Number(maxBytes) > 0 ? Number(maxBytes) : MAX_BYTES
  try {
    const res = await fetchImpl(url, {
      signal: ac.signal,
      headers: { referer: REFERER, 'user-agent': UA },
    })
    if (!res?.ok) {
      log?.('cover http', `${bvid} ${res?.status}`)
      return ''
    }
    const len = Number(res.headers?.get?.('content-length') ?? 0)
    if (len > limit) {
      log?.('cover too big', bvid)
      return ''
    }
    let buf
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader()
      const chunks = []
      let total = 0
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        total += value.byteLength
        if (total > limit) {
          log?.('cover too big', bvid)
          try { await reader.cancel() } catch { /* 已经超限了，取消失败也只是断流 */ }
          return ''
        }
        chunks.push(Buffer.from(value))
      }
      buf = Buffer.concat(chunks)
    } else {
      buf = Buffer.from(await res.arrayBuffer())
    }
    if (!buf.length || buf.length > limit) return ''
    const ext = sniffImage(buf)
    if (!ext) {
      log?.('cover not image', bvid)
      return ''
    }
    const dir = coverDir(root)
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, `${bvid}.${ext}`)
    fs.writeFileSync(file, buf)
    return file
  } catch (err) {
    log?.('cover failed', `${bvid} ${String(err?.message ?? err).slice(0, 60)}`)
    return ''
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 她开口时随消息带出去的图。
 *
 * 用本地绝对路径的 markdown 图片：宿主自己就是这么显示图的，
 * 不依赖图床、不依赖外网能连、不受 B 站防盗链影响（图已经在本机了）。
 * 最多带两张——多了就成了相册，不是她想说什么。
 */
export function coverLines(picks, root, max = 2) {
  const out = []
  for (const p of (picks ?? []).slice(0, max)) {
    const file = coverPath(root, p?.bvid)
    if (!file) continue
    const title = String(p?.title ?? '').replace(/[\[\]]/g, '').slice(0, 40) || p?.bvid
    // 正斜杠：宿主渲染 markdown 图片时按 /api/file 取文件，反斜杠写法在客户端会取不到
    //（2026-10-26 实测：同一张图 C:\ 版显示「图片无法预览」、C:/ 版正常）。
    out.push(`![${title}](${slashed(file)})`)
  }
  return out
}
