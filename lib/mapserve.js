/**
 * 记忆图的出口：一个只在本机回环上的小 HTTP 服务（2026-11-26 用户 m03077）。
 *
 * 和 wikiserve.js 同一个理由：宿主对 http(s) 一律 openExternal + deny，
 * 而信任栅栏要的 cookie 只有 App 自己的 webContents 带着。想要「点一下就
 * 在浏览器里看」，只能自己起一个只监听回环、只认 GET、只吐一份 HTML 的服务。
 *
 * 端口写死 17322（wiki 是 17321，别撞）。被占了就退回系统分配的随机端口。
 *
 * 口令（2026-12-03）：和说明站不一样，这一页吐的是她的记忆本身。光靠 Host 头和
 * 「不认浏览器」挡不住本机别的程序直接来读（别的插件、她自己能调的命令行、同机别的账号），
 * 所以每次起服务都生成一个随机口令，只放在内存里，交出去的地址带着它（`?key=…`）；
 * 没带、带错一律 403。口令只经 `/dsh-fish/memory-map` 交给设置页，那条路由在宿主的
 * 信任栅栏后面，外部进程拿不到。插件重启就换一个，旧地址作废。
 */
import { createServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { isSharedSessionSync } from './shared.js'

const HOST = '127.0.0.1'
const DEFAULT_PORT = 17322

/**
 * 口令放在地址的哪个参数里。别用 t / z / sim：页面脚本拿 location.href 认这几个。
 * 口令本身用十六进制：页面还会在整串地址里找 static / showpanel 两个词（不分大小写），
 * 十六进制拼不出这两个词，base64 有可能拼出来。
 */
const KEY_PARAM = 'key'

let STATE = null

/** 每次起服务一份，32 字节随机数写成 64 位十六进制。 */
function newKey() {
  return randomBytes(32).toString('hex')
}

/**
 * 比口令：定长比较，不按第一个不同的字节提前返回。
 * 长度不是秘密（总是 64 位），长度不等直接算错（timingSafeEqual 遇到不等长会抛错）。
 */
function keyOk(got, st) {
  if (typeof got !== 'string' || !got || !st.keyBuf) return false
  const a = Buffer.from(got, 'utf8')
  if (a.length !== st.keyBuf.length) return false
  return timingSafeEqual(a, st.keyBuf)
}

function hostOk(raw, port) {
  const h = String(raw || '').trim().toLowerCase()
  return h === `${HOST}:${port}` || h === `localhost:${port}`
}

function send(res, code, headers, body) {
  res.writeHead(code, headers)
  res.end(body)
}

function plain(res, code, text) {
  const body = Buffer.from(text, 'utf8')
  send(res, code, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
  }, body)
}

/**
 * 起服务。可重复调用：已经在跑就只把新的 getHtml 换上。
 * 共用会话档（`privacy.sharedSession` 或事件流锁存）下不绑定端口；运行中一旦进入共用会话档，请求立即 403 并关服。
 * @param {{getHtml?: () => string | Promise<string>, port?: number, root?: string, sharedSession?: boolean, isBlocked?: () => boolean}} opts
 */
export function startMapServer(opts = {}) {
  const getHtml = typeof opts.getHtml === 'function' ? opts.getHtml : () => '<!doctype html><meta charset="utf-8"><p>记忆图还没准备好。</p>'
  const checkBlocked = () => {
    try {
      if (opts.sharedSession === true) return true
      if (typeof opts.isBlocked === 'function' && opts.isBlocked() === true) return true
      if (opts.root && isSharedSessionSync(opts.root)) return true
    } catch {
      return true
    }
    return false
  }
  if (checkBlocked()) {
    closeMapServer()
    return { url: '', port: 0, stopped: true, close() {} }
  }
  if (STATE) {
    STATE.getHtml = getHtml
    STATE.isBlocked = checkBlocked
    return api(STATE)
  }

  const key = newKey()
  const st = { getHtml, isBlocked: checkBlocked, port: 0, url: '', server: null, triedFallback: false, key, keyBuf: Buffer.from(key, 'utf8') }

  const server = createServer(async (req, res) => {
    if (st.isBlocked?.()) {
      plain(res, 403, '共用会话档下不开记忆图。')
      closeMapServer()
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      plain(res, 405, '只读。')
      return
    }
    if (!hostOk(req.headers.host, st.port)) {
      plain(res, 403, '不认这个地址。')
      return
    }
    // 浏览器替别人来敲门的一律不认：正常用它的人是从插件里点开的那个页签（同源、无 Origin），
    // 别的网站发起的 fetch / <img> / <iframe> 会带 Origin 或 Sec-Fetch-Site: cross-site。
    // 这挡不住「本机某个程序直接 curl」，只是不给网页一个顺手可用的入口。
    if (req.headers.origin || req.headers['sec-fetch-site'] === 'cross-site') {
      plain(res, 403, '不认这个来路。')
      return
    }
    let u = null
    try { u = new URL(req.url || '/', 'http://127.0.0.1') } catch { u = null }
    // 口令在路径之前查：没带口令的，连「有没有这一页」都问不出来。
    if (!u || !keyOk(u.searchParams.get(KEY_PARAM), st)) {
      plain(res, 403, '这个地址不对，或者已经过期了（插件每次启动都会换一个）。回到插件的「记忆」页，重新点「打开记忆星图」。')
      return
    }
    const path = u.pathname
    if (path !== '/' && path !== '/map' && path !== '/map.html') {
      plain(res, 404, '没有这一页。')
      return
    }
    let html = ''
    try {
      html = await st.getHtml()
    } catch (err) {
      plain(res, 500, `这张图没读出来：${err?.message ?? err}`)
      return
    }
    const body = Buffer.from(String(html), 'utf8')
    send(res, 200, {
      'content-type': 'text/html; charset=utf-8',
      'content-length': body.length,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      // 这一页里是她自己的话：不许被别的站嵌进 iframe，也不许当跨源资源读。
      'x-frame-options': 'DENY',
      'cross-origin-resource-policy': 'same-origin',
    }, req.method === 'HEAD' ? undefined : body)
  })
  st.server = server

  server.on('error', (err) => {
    if (err?.code === 'EADDRINUSE' && !st.triedFallback) {
      st.triedFallback = true
      try { server.listen(0, HOST) } catch { /* 下一层还有 error 事件 */ }
      return
    }
    console.warn('[dsh-fish] 记忆图服务起不来', err?.message ?? err)
  })
  server.on('listening', () => {
    const addr = server.address()
    st.port = typeof addr === 'object' && addr ? addr.port : 0
    st.url = `http://${HOST}:${st.port}/?${KEY_PARAM}=${st.key}`
  })
  server.unref?.()

  const wanted = Number.isInteger(opts.port) && opts.port >= 0 ? opts.port : DEFAULT_PORT
  try { server.listen(wanted, HOST) } catch (err) {
    console.warn('[dsh-fish] 记忆图服务起不来', err?.message ?? err)
  }

  STATE = st
  return api(st)
}

function api(st) {
  return {
    /** 起来之前是空串。UI 那一头拿到空串就显示「正在准备」。起来以后带着口令。 */
    get url() { return st.url },
    get port() { return st.port },
    close() {
      if (STATE === st) STATE = null
      try { st.server?.close() } catch { /* 已经关了 */ }
      st.url = ''
      st.keyBuf = null // 关了就作废：还挂着的长连接也不再认这枚口令
    },
  }
}

/** 给界面用：现取，不缓存。带着这次启动的口令，只能经信任栅栏后面的路由交出去。 */
export function mapUrl() {
  if (STATE?.isBlocked?.()) {
    closeMapServer()
    return ''
  }
  return STATE?.url || ''
}

export function closeMapServer() {
  const st = STATE
  STATE = null
  if (!st) return
  try { st.server?.close() } catch { /* 已经关了 */ }
  st.url = ''
  st.keyBuf = null
}

export const MAP_PORT = DEFAULT_PORT
