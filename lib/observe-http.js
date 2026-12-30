// @ts-check
/**
 * observe-http.js —— 观测台 HTTP 读写、信任栅栏与宿主辅助函数
 *
 * 从 observe.js 拆出：只管请求体解码、JSON 响应、连接信任校验与打开系统目录，
 * 不掺杂具体业务路由。
 */

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { resolve, dirname, basename } from 'node:path'
import { looksMojibake } from './guard.js'
import { logLine } from './log.js'
import { enterLoad, leaveLoad } from './loadgate.js'
import { checkHttpAccess } from './host-compat/http.js'
export { safeGet } from './host-compat/services.js'

export const PREFIX = '/dsh-fish'

/** 路径段解码失败返回 null（G21-04：畸形编码不再 500）。 */
export function safeDecode(s) {
  try { return decodeURIComponent(s) } catch { return null }
}

/** 逐级找最近已存在的祖先做 realpath：目标目录可能还没建（还原到空目录）。 */
export function realOfMaybe(p) {
  let cur = resolve(p)
  const tail = []
  for (;;) {
    try {
      const realpath = /** @type {any} */ (fs.realpathSync)
      const rp = realpath.native ? realpath.native(cur) : realpath(cur)
      return resolve(rp, ...tail)
    } catch (e) {
      if (e?.code !== 'ENOENT' && e?.code !== 'ENOTDIR') return resolve(p)
      const parent = dirname(cur)
      if (parent === cur) return resolve(p)
      tail.unshift(basename(cur))
      cur = parent
    }
  }
}

/**
 * 用系统文件管理器打开一个目录（2026-11-17）。
 * win32 = explorer，darwin = open，其它 = xdg-open。
 * 只接受服务端算好的目录；explorer.exe 成功时也常回非 0 退出码，所以不看退出码。
 *
 * @param {string} dir
 * @returns {Promise<boolean>}
 */
export function openFolderInSystem(dir) {
  const cmd = process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(cmd, [dir], { detached: true, stdio: 'ignore', windowsHide: false })
    } catch {
      resolve(false)
      return
    }
    let settled = false
    /** @param {boolean} ok */
    const done = (ok) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(ok)
    }
    const timer = setTimeout(() => done(true), 800)
    child.on('spawn', () => done(true))
    child.on('error', () => done(false))
    child.unref()
  })
}

/**
 * @param {import('./types.js').HttpResponse} res
 * @param {number} code
 * @param {unknown} obj
 */
export function send(res, code, obj) {
  if (res.writableEnded) return
  // 2026-12-16（G21-10）：生产响应统一紧凑 JSON。两空格缩进把 /events?limit=500、/memory
  // 这类大响应放大近一倍，而界面只消费解析后的对象；同时补上 nosniff 与 content-length，
  // 前者使浏览器不把 JSON 猜成 HTML，后者省得传输层分块。
  const body = JSON.stringify(obj)
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

/**
 * 只读路由的统一方法闸门（2026-12-16，G21-07）：以前一批读接口不看方法，
 * POST/PUT/DELETE 也会照常执行读取甚至触发外部请求。GET（与 HEAD）之外一律 405。
 * @param {import('./types.js').HttpRequest} req
 * @param {import('./types.js').HttpResponse} res
 * @returns {boolean} true = 已经回过 405，调用方直接 return
 */
export function readOnlyDenied(req, res) {
  const m = String(req?.method || 'GET').toUpperCase()
  if (m === 'GET' || m === 'HEAD') return false
  send(res, 405, { error: 'method not allowed' })
  return true
}

/**
 * readBody 超限（413）时原样回 413，返回 true；别的错误返回 false，交给调用方原来的处理。
 *
 * @param {import('./types.js').HttpResponse} res
 * @param {any} err
 * @returns {boolean}
 */
export function sentTooLarge(res, err) {
  if (err?.statusCode !== 413) return false
  send(res, 413, { error: String(err.message ?? 'body too large') })
  return true
}

/**
 * 读请求体（Buffer 数组拼完一次性按 UTF-8 解码，防止多字节汉字跨 TCP chunk 碎成 \uFFFD）。
 *
 * @param {import('./types.js').HttpRequest} req
 * @param {number} [maxBytes]
 * @param {{ mojibake?: boolean }} [opts]
 * @returns {Promise<string>}
 */
export function readBody(req, maxBytes = 1_000_000, { mojibake = true } = {}) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = []
    let size = 0
    let over = false
    req.on('data', (c) => {
      const b = Buffer.isBuffer(c) ? c : Buffer.from(c)
      size += b.length
      if (over) {
        if (size > 2 * maxBytes) req.destroy?.()
        return
      }
      if (size > maxBytes) {
        over = true
        chunks.length = 0
        const err = /** @type {Error & { statusCode?: number }} */ (new Error('body too large'))
        err.statusCode = 413
        reject(err)
        return
      }
      chunks.push(b)
    })
    req.on('end', () => {
      if (over) return
      const text = Buffer.concat(chunks).toString('utf8')
      if (mojibake && looksMojibake(text)) {
        const err = /** @type {Error & { statusCode?: number }} */ (new Error('正文不是 UTF-8，没递给她'))
        err.statusCode = 400
        return reject(err)
      }
      resolve(text)
    })
    req.on('error', reject)
  })
}

/**
 * 收原始字节，**不解码**（给 `.json.enc` 二进制加密备份恢复用）。
 *
 * @param {import('./types.js').HttpRequest} req
 * @param {number} [maxBytes]
 * @returns {Promise<Buffer>}
 */
export function readBodyBuffer(req, maxBytes = 1_000_000) {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = []
    let size = 0
    let over = false
    req.on('data', (c) => {
      const b = Buffer.isBuffer(c) ? c : Buffer.from(c)
      size += b.length
      if (over) {
        if (size > 2 * maxBytes) req.destroy?.()
        return
      }
      if (size > maxBytes) {
        over = true
        chunks.length = 0
        const err = /** @type {Error & { statusCode?: number }} */ (new Error('body too large'))
        err.statusCode = 413
        reject(err)
        return
      }
      chunks.push(b)
    })
    req.on('end', () => {
      if (over) return
      resolve(Buffer.concat(chunks))
    })
    req.on('error', reject)
  })
}

/**
 * 路由慢过这个毫秒数就留一行日志（2026-11-29，issue #184）。
 *
 * 为什么要有它：`slowDeriveNote` 只挂在写身份文档那一处，设置页首屏那几条路由
 * 跑 600ms 一个字都不会留——外部用户报「越用越慢」时，日志里只有五条来自
 * 另一条路径的记录，真实的首屏成本完全看不见。闸门放在 `makeGuarded` 里，
 * 一处就能覆盖全部路由，不必改几十个 handler。
 */
export const SLOW_ROUTE_MS = 1000

/**
 * 信任栅栏与业务异常处理。宿主版本差异由 host-compat/http.js 负责；
 * 本模块只管理响应、负载让路和慢请求日志。路由必须声明 auth:'required'。
 *
 * @param {import('./types.js').HostContext} ctx
 * @param {string} root
 * @param {{ slowMs?: number }} [opts] 慢日志阈值，只有测试会改（默认 SLOW_ROUTE_MS）
 */
/**
 * 写请求边界：与设置页同一套（content-type / 自定义头 / 同源）。
 * @param {import('./types.js').HttpRequest} req
 */
export function writeDenied(req) {
  const ct = String(req.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase()
  if (ct !== 'application/json') return { code: 415, error: 'content-type 必须是 application/json' }
  if (String(req.headers?.['x-fish-webui'] || '') !== '1') return { code: 403, error: '缺少 x-fish-webui 头' }
  const site = String(req.headers?.['sec-fetch-site'] || '').toLowerCase()
  if (site && site !== 'same-origin' && site !== 'none') return { code: 403, error: '仅接受同源请求' }
  const origin = String(req.headers?.origin || '').trim()
  if (origin) {
    let host = ''
    try { host = new URL(origin).host.toLowerCase() } catch { host = '' }
    if (!host || host !== String(req.headers?.host || '').toLowerCase()) return { code: 403, error: '不认这个来源' }
  }
  return null
}

/**
 * Owner-only mutation boundary. Browser headers are only a CSRF guard;
 * ownership comes from the host-admitted peer.
 * @param {import('./types.js').HttpRequest} req
 */
export function ownerDenied(req) {
  const peer = req?.admittedPeer
  const kind = peer?.principal?.kind
  if (kind === 'owner') return null
  // 0.2.2 没有 Peer：requestRejection 通过就说明宿主已经放行这个浏览器，
  // 旧版 browserPeer 固定是 owner；过渡版 WebServer 也是先鉴权再进路由。
  // 只认「宿主放行」这个来源标记；调用方自带一个没有 principal 的 Peer 仍然拒绝。
  if (kind === undefined && req?.hostAdmission === 'host-verified') return null
  return { code: 403, error: '仅主人可以执行这个操作' }
}

export function makeGuarded(ctx, root, opts = {}) {
  const slowMs = Number.isFinite(Number(opts.slowMs)) ? Number(opts.slowMs) : SLOW_ROUTE_MS
  const writeGuard = opts.writeGuard !== false
  /**
   * @param {(req: import('./types.js').HttpRequest, res: import('./types.js').HttpResponse) => Promise<any> | any} handler
   */
  return function guarded(handler) {
    /**
     * @param {import('./types.js').HttpRequest} req
     * @param {import('./types.js').HttpResponse} res
     * @param {any} [admittedPeer]
     */
    return async (req, res, admittedPeer) => {
      // 路由要判断「这是不是主人」时能拿到宿主给的身份；不改变原有调用签名。
      req.admittedPeer = admittedPeer
      // 测试会复用同一个 req 对象；每次请求先清掉上一次的旧宿主准入标记。
      req.hostAdmission = undefined
      try {
        const rejection = checkHttpAccess(ctx, req, admittedPeer)
        if (rejection) return send(res, rejection.status, { error: rejection.message, code: rejection.code })
      } catch (err) {
        logLine('warn', [
          '信任校验抛错，这次请求没进处理',
          String(/** @type {any} */ (err)?.name ?? 'Error'),
        ], root)
        return send(res, 503, { error: 'trust check failed', code: 'host/auth-unavailable' })
      }
      // 写边界统一收在这一层（2026-12-17 审计 G21-02）：
      // 以前只有四条路由各自查 CSRF 与主人判定，其余写路由只靠外层宿主准入。
      // 新宿主下同源页面/旧宿主下被放行的浏览器都能直接触发 reset、restore、move。
      // 所有非 GET/HEAD 请求先过写边界，路由本身仍可再做更细的检查。
      if (writeGuard && String(req?.method || 'GET').toUpperCase() !== 'GET' && String(req?.method || 'GET').toUpperCase() !== 'HEAD') {
        const denied = writeDenied(req) || ownerDenied(req)
        if (denied) return send(res, denied.code, { error: denied.error })
      }
      // 只量 handler 自己：信任校验是被挡掉的请求，和「这一页慢」是两件事。
      const t0 = Date.now()
      // 有人在等的时候，后台的重活（稳定指标）让路——见 lib/loadgate.js。
      enterLoad()
      try {
        await handler(req, res)
      } catch (err) {
        const code = /** @type {any} */ (err)?.statusCode ?? 500
        logLine(code >= 500 ? 'error' : 'warn', [
          '处理这条请求时抛错',
          `${req?.method ?? ''} ${req?.url ?? ''}`.trim(),
          `-> ${code}`,
          String(/** @type {any} */ (err)?.message ?? err).slice(0, 200),
        ], root)
        send(res, code, { error: String(/** @type {any} */ (err)?.message ?? err) })
      } finally {
        leaveLoad()
        const ms = Date.now() - t0
        if (ms >= slowMs) {
          logLine('warn', ['route slow', `${req?.method ?? ''} ${req?.url ?? ''}`.trim(), { ms }], root)
        }
      }
    }
  }
}

/**
 * 独立页面的替代品（浏览器直接敲 /dsh-fish 且带了认证时的说明页）。
 */
export const PAGE = [
  '<!doctype html>',
  '<html lang="zh-CN"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width,initial-scale=1">',
  '<title>鱼 · 观测台搬进 App 了</title>',
  '<style>',
  'body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0e1116;color:#d7dde5;',
  '  font:14px/1.7 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}',
  '.box{max-width:540px;padding:26px 30px;border:1px solid #262d36;border-radius:12px;background:#12161c}',
  'h1{font-size:16px;margin:0 0 12px;font-weight:600}',
  'p{margin:9px 0;color:#9aa4b2;font-size:13px;line-height:1.75}',
  'code{background:#1b212a;border:1px solid #262d36;border-radius:5px;padding:1px 6px;font-size:12px;color:#d7dde5}',
  '</style></head>',
  '<body><div class="box">',
  '  <h1>观测台搬进 App 里了</h1>',
  '  <p>这一页只能从 App 内部打开 —— 在浏览器里直接访问会被登录栅栏拦下。这是设计如此，不是坏了。</p>',
  '  <p>请到 <code>侧栏的「大肥鱼」</code>：她的状态、她自己说过的话、日记、生长环境，都在那里。</p>',
  '  <p>她的数据仍然全部在 <code>~/.dsh-fish</code>，可以直接看文件。</p>',
  '</div></body></html>',
].join('\n')
