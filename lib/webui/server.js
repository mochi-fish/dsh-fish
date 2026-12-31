// @ts-check
/** 观测站同源路由：静态资源、只读数据和经确认的环境配置写入，统一使用宿主信任栅栏。 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeGuarded, readBody } from '../observe-http.js'
import { renderMemoryMapHtml } from '../memorymap.js'
import { knownToolNames } from '../restrict.js'
import { readConfigView } from './config-view.js'
import { listImportCandidates, startImportJob, getImportJob, cancelImportJob } from '../archive-import.js'
import { archiveUsage, listFrameFiles, rebuildIndex } from '../archive.js'
import { restoreArchive } from '../archive-restore.js'
import { safeGet } from '../host-compat/services.js'
import { disposerOf } from '../host-compat/lifecycle.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const UI_DIR = path.join(HERE, 'ui')
export const PREFIX = '/dsh-fish-webui'
const API = PREFIX + '/api'

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
}

/** 浏览器与服务端共用的设置字段定义。 */
const SCHEMA_FILE = path.join(UI_DIR, 'settings-schema.js')
const schemaCache = { mtimeMs: 0, body: /** @type {Buffer | null} */ (null), etag: '' }

function readSchema() {
  try {
    const st = fs.statSync(SCHEMA_FILE)
    if (schemaCache.body && schemaCache.mtimeMs === st.mtimeMs) return schemaCache
    const body = fs.readFileSync(SCHEMA_FILE)
    schemaCache.mtimeMs = st.mtimeMs
    schemaCache.body = body
    schemaCache.etag = '"' + st.mtimeMs.toString(36) + '-' + body.length.toString(36) + '"'
    return schemaCache
  } catch {
    return null
  }
}

const ASSETS = new Set([
  'index.html',
  'app.css',
  'app.js',
  'demo-data.js',
  'icons.svg',
])

/** @type {Map<string, { mtimeMs: number, size: number, body: Buffer, etag: string }>} */
const assetCache = new Map()

/** @param {string} name */
function readAsset(name) {
  if (!ASSETS.has(name)) return null
  const file = path.join(UI_DIR, name)
  let stat
  try { stat = fs.statSync(file) } catch { return null }
  if (!stat.isFile()) return null
  const hit = assetCache.get(name)
  if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit
  const body = fs.readFileSync(file)
  const etag = '"' + stat.mtimeMs.toString(36) + '-' + stat.size.toString(36) + '"'
  const entry = { mtimeMs: stat.mtimeMs, size: stat.size, body, etag }
  assetCache.set(name, entry)
  return entry
}

/**
 * @param {import('../types.js').HttpResponse} res
 * @param {number} code
 * @param {any} obj
 */
function json(res, code, obj) {
  if (res.writableEnded) return
  const body = Buffer.from(JSON.stringify(obj), 'utf8')
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  })
  res.end(body)
}

/**
 * @param {import('../types.js').HttpResponse} res
 * @param {number} code
 * @param {string} text
 */
function page(res, code, text) {
  const body = Buffer.from(text, 'utf8')
  res.writeHead(code, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'SAMEORIGIN',
  })
  res.end(body)
}

function emptyPage(reason) {
  const message = String(reason || '静态资源不可用。').replace(/[&<>"']/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>观测站正在准备</title>' +
    '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F5F7FB;color:#0F172A;' +
    'font:15px/1.7 "PingFang SC","Microsoft YaHei",system-ui,sans-serif}.b{max-width:560px;padding:28px 32px;' +
    'border:1px solid #E2E8F0;border-radius:8px;background:#fff;box-shadow:0 8px 30px rgba(15,23,42,.06)}' +
    'h1{font-size:19px;margin:0 0 10px}p{margin:8px 0;color:#55657D;font-size:14px}</style>' +
    '<div class="b"><h1>观测站暂不可用</h1><p>' + message + '</p>' +
    '<p>请刷新重试。详细原因见插件日志中的 [dsh-fish-webui] 记录。</p></div></html>'
}

/**
 * 注册同源路由；缺少 webServer 时返回空生命周期句柄。mounted 说这次到底挂上没有。
 * @param {import('../types.js').HostContext} ctx
 * @param {{ root: string, version?: string, mode?: 'ui' | 'full', data?: any,
 *   syncBridgePort?: (port: number, source: string) => any }} opts
 */
export function registerWebUiRoutes(ctx, opts) {
  const root = opts.root
  const mode = opts.mode === 'ui' ? 'ui' : 'full'
  const version = String(opts.version ?? '')

  /** @type {any} */
  let data = null
  /** @type {string} */
  let dataError = ''
  const ready = (async () => {
    if (opts.data) { data = opts.data; return }
    try {
      const mod = await import('./data.js')
      data = mod.createData(root, {
        version,
        mode,
      })
    } catch (err) {
      dataError = String(/** @type {any} */ (err)?.message ?? err)
      console.warn('[dsh-fish-webui] 数据层没加载起来：' + dataError)
    }
  })()

  /** @type {any} */
  let settingsStore = null
  /** @type {string} */
  let settingsError = ''
  const readySettings = (async () => {
    try {
      const mod = await import('./settings-store.js')
      settingsStore = mod.createSettings(root, {
        ctx,
        syncBridgePort: opts.syncBridgePort,
        knownTools: () => {
          try { return knownToolNames(ctx) } catch { return null }
        },
      })
    } catch (err) {
      settingsError = String(/** @type {any} */ (err)?.message ?? err)
      console.warn('[dsh-fish-webui] 设置层没加载起来：' + settingsError)
    }
  })()

  const webServer = safeGet(ctx, 'webServer') ?? ctx?.webServer
  if (!webServer || typeof webServer.register !== 'function') return { mounted: false, dispose() {} }

  // WebUI 有自己的只读门禁（dispatch 里非写路由一律 405）和写入口校验；
  // 这里不能再套 observe 的统一写边界，否则 POST 只读接口会先得到 415 而不是 405。
  const guarded = makeGuarded(ctx, root, { writeGuard: false })

  /** 设置页和旧会话导入共用的写请求边界。返回 null 表示可写。 */
  function writeDenied(req) {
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

  /** @param {import('../types.js').HttpRequest} req */
  function urlOf(req) {
    try { return new URL(String(req.url || '/'), 'http://127.0.0.1') } catch { return null }
  }

  /** @param {import('../types.js').HttpRequest} req @param {import('../types.js').HttpResponse} res */
  async function handleApi(req, res) {
    const u = urlOf(req)
    if (!u) return json(res, 400, { ok: false, error: 'bad url' })
    const sub = u.pathname.slice(API.length).replace(/\/+$/, '') || '/'
    const q = u.searchParams
    const method = String(req.method || 'GET').toUpperCase()

    if (sub === '/ping') {
      await Promise.all([ready, readySettings])
      return json(res, 200, {
        ok: true,
        version,
        mode,
        root,
        dataReady: Boolean(data),
        settingsReady: Boolean(settingsStore),
        dataError: dataError || undefined,
      })
    }

    // 配置读写独立于事件派生模块的初始化。
    if (sub === '/settings') {
      await readySettings
      if (!settingsStore) return json(res, 503, { ok: false, error: settingsError || '设置层还没就绪' })
      if (method === 'POST') return saveSettings(req, res)
      try {
        const result = await settingsStore.get()
        return json(res, 200, { ok: true, ...result, meta: { ...result.meta, version, mode } })
      } catch (err) {
        const msg = String(/** @type {any} */ (err)?.message ?? err)
        console.warn('[dsh-fish-webui] settings 出错：' + msg)
        return json(res, 500, { ok: false, error: msg })
      }
    }

    if (sub === '/archive/candidates') {
      if (method !== 'GET') return json(res, 405, { ok: false, error: '候选列表只接受 GET' })
      try {
        const got = await listImportCandidates(root)
        return json(res, 200, { ok: true, ...got })
      } catch (err) {
        return json(res, 500, { ok: false, error: String(/** @type {any} */ (err)?.message ?? err) })
      }
    }

    if (sub === '/archive/usage') {
      if (method !== 'GET') return json(res, 405, { ok: false, error: '用量只接受 GET' })
      try {
        return json(res, 200, { ok: true, ...(await archiveUsage(root)) })
      } catch (err) {
        return json(res, 500, { ok: false, error: String(/** @type {any} */ (err)?.message ?? err) })
      }
    }

    if (sub === '/archive/rebuild') {
      if (method !== 'POST') return json(res, 405, { ok: false, error: '重建索引只接受 POST' })
      const denied = writeDenied(req)
      if (denied) return json(res, denied.code, { ok: false, error: denied.error })
      try {
        const index = await rebuildIndex(root)
        if (index?.rebuilt === false) {
          return json(res, index.locked ? 409 : 503, {
            ok: false,
            locked: index.locked === true,
            error: index.error || '索引这次没有重建，稍后再试。',
          })
        }
        return json(res, 200, { ok: true, frames: Number(index?.frameCount) || 0 })
      } catch (err) {
        return json(res, 500, { ok: false, error: String(/** @type {any} */ (err)?.message ?? err) })
      }
    }

    if (sub === '/archive/export') {
      if (method !== 'GET' && method !== 'HEAD') return json(res, 405, { ok: false, error: '导出只接受 GET' })
      const files = listFrameFiles(root)
      const name = `dsh-fish-archive-${new Date().toISOString().slice(0, 10)}.jsonl`
      res.writeHead(200, {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'content-disposition': `attachment; filename="${name}"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      })
      if (method === 'HEAD') return res.end()
      const buffered = []
      for (const file of files) {
        let buf
        try {
          buf = await fs.promises.readFile(file)
        } catch {
          continue
        }
        if (typeof res.write === 'function') {
          res.write(buf)
          if (!buf.length || buf[buf.length - 1] !== 0x0a) res.write('\n')
        } else {
          buffered.push(buf)
          if (!buf.length || buf[buf.length - 1] !== 0x0a) buffered.push(Buffer.from('\n'))
        }
      }
      if (buffered.length) return res.end(Buffer.concat(buffered))
      return res.end()
    }

    if (sub === '/archive/restore') {
      if (method !== 'POST') return json(res, 405, { ok: false, error: '还原只接受 POST' })
      const denied = writeDenied(req)
      if (denied) return json(res, denied.code, { ok: false, error: denied.error })
      let body
      try {
        body = JSON.parse(await readBody(req))
      } catch {
        return json(res, 400, { ok: false, error: '还原参数不是 JSON' })
      }
      const targetRoot = String(body?.targetRoot || '')
      const sourcePath = String(body?.sourcePath || '')
      const manifestPath = body?.manifestPath ? String(body.manifestPath) : ''
      if (!targetRoot || !sourcePath) return json(res, 400, { ok: false, error: '要给出 targetRoot 和 sourcePath' })
      // 还原只允许写到别处的空目录；本机实时房不能当目标。
      const target = path.resolve(targetRoot)
      const live = path.resolve(root)
      // Windows 路径大小写不敏感：D:\FISH 和 d:\fish 是同一个目录，别让它绕过去。
      const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
      if (norm(target) === norm(live) || norm(target).startsWith(norm(live) + path.sep)) {
        return json(res, 400, { ok: false, error: '不能还原到数据文件夹里面；请选一个空目录，避免覆盖实时房。' })
      }
      try {
        const r = await restoreArchive(target, { sourcePath, manifestPath, dryRun: body?.dryRun === true })
        // restoreArchive 用 ok:false 报告「空包/校验失败」，不能在这里覆盖成成功。
        return json(res, r?.ok === false ? 400 : 200, { ...r })
      } catch (err) {
        return json(res, 400, { ok: false, error: String(/** @type {any} */ (err)?.message ?? err) })
      }
    }

    const cancelMatch = sub.match(/^\/archive\/import\/([^/]+)\/cancel$/)
    if (cancelMatch) {
      if (method !== 'POST') return json(res, 405, { ok: false, error: '取消只接受 POST' })
      const denied = writeDenied(req)
      if (denied) return json(res, denied.code, { ok: false, error: denied.error })
      const job = cancelImportJob(cancelMatch[1])
      if (!job) return json(res, 404, { ok: false, error: '没有这个导入任务' })
      return json(res, 200, { ok: true, job })
    }

    const jobMatch = sub.match(/^\/archive\/import\/([^/]+)$/)
    if (jobMatch) {
      if (method !== 'GET' && method !== 'HEAD') return json(res, 405, { ok: false, error: '任务只接受 GET' })
      const job = getImportJob(jobMatch[1])
      if (!job) return json(res, 404, { ok: false, error: '没有这个导入任务' })
      return json(res, 200, { ok: true, job })
    }

    if (sub === '/archive/import') {
      if (method !== 'POST') return json(res, 405, { ok: false, error: '导入只接受 POST' })
      const denied = writeDenied(req)
      if (denied) return json(res, denied.code, { ok: false, error: denied.error })
      let body
      try {
        body = JSON.parse(await readBody(req, 65536))
      } catch (err) {
        const code = Number(/** @type {any} */ (err)?.statusCode) || 400
        return json(res, code, { ok: false, error: String(/** @type {any} */ (err)?.message ?? err) })
      }
      const ids = Array.isArray(body?.sessionIds) ? body.sessionIds.filter((x) => typeof x === 'string') : []
      if (!ids.length) return json(res, 400, { ok: false, error: '要选至少一个旧会话' })
      if (ids.length > 20) return json(res, 400, { ok: false, error: '一次最多导 20 个会话' })
      try {
        const result = await startImportJob(root, ids, { scene: body?.scene })
        return json(res, result.ok === false ? (result.busy ? 409 : 400) : 202, result)
      } catch (err) {
        return json(res, 500, { ok: false, error: String(/** @type {any} */ (err)?.message ?? err) })
      }
    }

    await ready
    if (!data) return json(res, 503, { ok: false, error: dataError || '数据层还没就绪' })

    try {
      switch (sub) {
        case '/overview': return json(res, 200, { ok: true, ...(await data.overview()) })
        case '/state': return json(res, 200, { ok: true, ...(await data.state()) })
        case '/events': return json(res, 200, { ok: true, ...(await data.events({
          days: q.get('days'), limit: q.get('limit'), type: q.get('type'), q: q.get('q'),
        })) })
        case '/diary': return json(res, 200, { ok: true, ...(await data.diary(q.get('day'))) })
        case '/beliefs': return json(res, 200, { ok: true, ...(await data.beliefs()) })
        case '/memory': return json(res, 200, { ok: true, ...(await data.memory()) })
        case '/health': return json(res, 200, { ok: true, ...(await data.health()) })
        case '/works': return json(res, 200, { ok: true, ...(await data.works(q.get('limit'))) })
        case '/home': return json(res, 200, { ok: true, ...(await data.home()) })
        case '/config': return json(res, 200, { ok: true, ...(await data.config()) })
        case '/search': return json(res, 200, { ok: true, ...(await data.search(String(q.get('q') || ''))) })
        case '/avatar': {
          const got = await data.avatar()
          if (!got || !got.file) return json(res, 404, { ok: false, error: '还没有头像' })
          let buf
          try { buf = fs.readFileSync(got.file) } catch { return json(res, 404, { ok: false, error: '头像读不出来' }) }
          const ext = path.extname(got.file).toLowerCase()
          res.writeHead(200, {
            'content-type': CONTENT_TYPES[/** @type {keyof typeof CONTENT_TYPES} */ (ext)] || 'application/octet-stream',
            'content-length': buf.length,
            'cache-control': 'no-cache',
            'x-content-type-options': 'nosniff',
          })
          return res.end(buf)
        }
        default: return json(res, 404, { ok: false, error: '没有这个接口' })
      }
    } catch (err) {
      const msg = String(/** @type {any} */ (err)?.message ?? err)
      console.warn('[dsh-fish-webui] ' + sub + ' 出错：' + msg)
      return json(res, 500, { ok: false, error: msg })
    }
  }

  /**
   * 保存环境参数，复用原配置接口的校验、事件留痕与运行时刷新。
   * @param {import('../types.js').HttpRequest} req
   * @param {import('../types.js').HttpResponse} res
   */
  async function saveSettings(req, res) {
    const ct = String(req.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase()
    if (ct !== 'application/json') return json(res, 415, { ok: false, error: 'content-type 必须是 application/json' })
    if (String(req.headers?.['x-fish-webui'] || '') !== '1') return json(res, 403, { ok: false, error: '缺少 x-fish-webui 头' })
    const origin = String(req.headers?.origin || '').trim()
    const site = String(req.headers?.['sec-fetch-site'] || '').toLowerCase()
    if (site && site !== 'same-origin' && site !== 'none') return json(res, 403, { ok: false, error: '仅接受同源请求' })
    if (origin) {
      let host = ''
      try { host = new URL(origin).host.toLowerCase() } catch { host = '' }
      if (!host || host !== String(req.headers?.host || '').toLowerCase()) {
        return json(res, 403, { ok: false, error: '不认这个来源' })
      }
    }
    let body
    try {
      body = JSON.parse(await readBody(req, 131072))
    } catch (err) {
      const code = Number(/** @type {any} */ (err)?.statusCode) || 400
      return json(res, code, { ok: false, error: String(/** @type {any} */ (err)?.message ?? err) })
    }
    if (!body || typeof body !== 'object' || !body.patch || typeof body.patch !== 'object' || Array.isArray(body.patch)) {
      return json(res, 400, { ok: false, error: 'body 里要有 patch 对象' })
    }
    let result
    try { result = await settingsStore.save({
      patch: body.patch,
      strictTools: body.strictTools === true,
      allowShrink: body.allowShrink === 'confirm',
      confirmDanger: body.confirmDanger === true,
    }) } catch (err) {
      return json(res, 500, { ok: false, error: String(/** @type {any} */ (err)?.message ?? err) })
    }
    if (!result || result.ok !== true) {
      const code = Number(result?.code) || 400
      return json(res, code, { ok: false, ...result })
    }
    return json(res, 200, { ok: true, ...result })
  }

  /** @param {import('../types.js').HttpRequest} req @param {import('../types.js').HttpResponse} res */
  async function dispatch(req, res) {
    const method = String(req.method || 'GET').toUpperCase()

    const u = urlOf(req)
    if (!u) return json(res, 400, { ok: false, error: 'bad url' })
    let pathname
    try { pathname = decodeURIComponent(u.pathname).replace(/\/+$/, '') || '/' }
    catch { return json(res, 400, { ok: false, error: 'bad url' }) }
    const isSettingsApi = pathname === API + '/settings'
    const isArchiveWrite = pathname === API + '/archive/import'
      || pathname.startsWith(API + '/archive/import/')
      || pathname === API + '/archive/rebuild'
      || pathname === API + '/archive/restore'
    if (method !== 'GET' && method !== 'HEAD' && !(method === 'POST' && (isSettingsApi || isArchiveWrite))) {
      return json(res, 405, { ok: false, error: '这里只读；写操作只接受设置、旧会话导入/取消、重建索引和还原' })
    }

    if (pathname === PREFIX + '/settings-schema.js') {
      const hit = readSchema()
      if (!hit?.body) return json(res, 404, { ok: false, error: 'schema 还没就绪' })
      if (String(req.headers?.['if-none-match'] || '') === hit.etag) {
        res.writeHead(304, { etag: hit.etag, 'cache-control': 'no-cache' })
        return res.end()
      }
      res.writeHead(200, {
        'content-type': 'text/javascript; charset=utf-8',
        'content-length': hit.body.length,
        etag: hit.etag,
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
      })
      return res.end(method === 'HEAD' ? undefined : hit.body)
    }

    if (pathname.startsWith(API + '/')) return handleApi(req, res)

    if (u.pathname === PREFIX) {
      res.writeHead(302, { location: u.pathname + '/' + u.search, 'cache-control': 'no-store' })
      return res.end()
    }
    if (pathname === PREFIX || pathname === PREFIX + '/') {
      const hit = readAsset('index.html')
      if (!hit) return page(res, 503, emptyPage('lib/webui/ui/index.html 还没生成。'))
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-length': hit.body.length,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'x-frame-options': 'SAMEORIGIN',
        'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
      })
      return res.end(method === 'HEAD' ? undefined : hit.body)
    }

    if (pathname === PREFIX + '/map' || pathname === PREFIX + '/map/') {
      try {
        const { config } = await readConfigView(root)
        const html = await renderMemoryMapHtml(root, { config })
        const body = Buffer.from(html, 'utf8')
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-length': body.length,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'no-referrer',
          'x-frame-options': 'SAMEORIGIN',
          'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'",
        })
        return res.end(method === 'HEAD' ? undefined : body)
      } catch (err) {
        return page(res, 500, emptyPage('星图没生成出来：' + String(/** @type {any} */ (err)?.message ?? err)))
      }
    }

    const name = pathname.slice(PREFIX.length + 1)
    if (name && !name.includes('/') && ASSETS.has(name)) {
      const hit = readAsset(name)
      if (!hit) return json(res, 404, { ok: false, error: 'no asset' })
      if (String(req.headers?.['if-none-match'] || '') === hit.etag) {
        res.writeHead(304, { etag: hit.etag, 'cache-control': 'no-cache' })
        return res.end()
      }
      const ext = path.extname(name).toLowerCase()
      res.writeHead(200, {
        'content-type': CONTENT_TYPES[/** @type {keyof typeof CONTENT_TYPES} */ (ext)] || 'application/octet-stream',
        'content-length': hit.body.length,
        etag: hit.etag,
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      })
      return res.end(method === 'HEAD' ? undefined : hit.body)
    }

    return json(res, 404, { ok: false, error: '没有这一页' })
  }

  let dispose = null
  try {
    // `auth: 'required'` 是给 0.2.3+ 宿主的显式声明（旧宿主忽略）：观测站不公开，
    // 让 WebServer 在进 handler 前就挡掉没认证的请求。
    const d = webServer.register({ kind: 'prefix', path: PREFIX, auth: 'required', handler: guarded(dispatch) })
    dispose = disposerOf(d)
  } catch (err) {
    console.warn('[dsh-fish-webui] 路由注册失败：' + String(/** @type {any} */ (err)?.message ?? err))
  }

  return {
    mounted: dispose !== null,
    dispose() { try { dispose?.() } catch { /* ignore */ } },
  }
}
