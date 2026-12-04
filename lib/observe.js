// @ts-check
/**
 * observe.js —— 观测台入口与路由装配器（唯一的"看"，没有"改"）
 *
 * 原则（B §8）：这里是**观察窗**，不是养成面板。
 *   - 允许看：她现在第几天 / 阶段 / 她说过的话 / 日记（若放开）/ 事件原文 / 消耗统计
 *   - 不允许：任何滑条、任何"好感度"数字、任何"调性格"的表单
 *   - 唯一可改的东西：配置（时间窗、配额、黑名单、日记可见性）——这些是**她的生长环境**，
 *     不是她的性格。改环境 ≠ 改她。
 *
 * 路由全部 fail-closed：拿不到 connection 服务就 503，不放行。
 * 具体路由按职责拆在 `observe-*.js` 中，本文件只负责共享上下文、栅栏挂载与生命周期清理。
 */

import { rootDir } from './store.js'
import { loadConfig } from './settings.js'
import { selfPronounOf, fillSelf, selfPronounFor } from './selfpronoun.js'
import { registerSessionPressure } from './session-pressure.js'
import { createQrLogin } from './biliqr.js'
import { renderWikiPage } from './wiki.js'
import { startWikiServer, closeWikiServer } from './wikiserve.js'
import { startMapServer, closeMapServer, mapUrl } from './mapserve.js'
import { isSharedSessionSync } from './shared.js'
import { renderMemoryMapHtml } from './memorymap.js'
import { startBridgeServer, closeBridgeServer } from './bridgeserve.js'
import { restoreBackup, RESTORE_MAX_BYTES } from './backup.js'
import { logLine } from './log.js'
import { createSelfUpdater, runtimeBins } from './selfupdate.js'

import { PREFIX, safeGet, openFolderInSystem, send, makeGuarded } from './observe-http.js'
import { metaIdLines, settleTripReview, resolveSessionAgent } from './observe-trip.js'
import { buildStateRoutes } from './observe-state.js'
import { buildConfigRoutes } from './observe-config.js'
import { buildBiliRoutes } from './observe-bili.js'
import { createBridgeHandlers, buildHomeRoutes } from './observe-home.js'
import { buildDataRoutes } from './observe-data.js'
import { buildOutingRoutes } from './observe-outing.js'
import { registerWebUiRoutes } from './webui/server.js'

export { metaIdLines, settleTripReview, resolveSessionAgent }

/**
 * @param {import('./types.js').HostContext} ctx
 * @param {import('./types.js').ObserveDeps} [deps]
 */
export function registerObserve(ctx, deps = {}) {
  const root = deps.root ?? rootDir()
  /** @type {Array<() => void>} */
  const disposers = []

  /** @param {'info' | 'warn' | 'error' | 'debug'} [level] */
  const flog = (level = 'info') => (/** @type {unknown[]} */ ...a) => {
    logLine(level, ['[dsh-fish]', ...a.map((x) => String(x))], root)
  }

  const reclaimTenant = async () => {
    try { await deps.tenancy?.reclaim?.() } catch { /* 下一拍心跳会再试 */ }
  }

  /** @type {<T>(fn: () => Promise<T> | T) => Promise<T> | T} */
  const awayFromBeat = (fn) => (typeof deps.tenancy?.quiet === 'function' ? deps.tenancy.quiet(fn) : fn())
  const restoreLimit = Number(deps.restoreLimit) > 0 ? Number(deps.restoreLimit) : RESTORE_MAX_BYTES

  /** @type {Map<string, number>} */
  const inflight = new Map()
  const offInflight = ctx.on?.('session/event', (/** @type {any} */ session, /** @type {any} */ event) => {
    const id = session?.header?.id ?? session?.id
    if (!id) return
    if (event?.type === 'turn/start') inflight.set(String(id), Date.now())
    else if (event?.type === 'turn/end') inflight.delete(String(id))
  })
  if (typeof offInflight === 'function') disposers.push(offInflight)

  /**
   * @param {any} bundle
   * @param {boolean} skipBad
   */
  const runRestore = async (bundle, skipBad) => {
    const r = await awayFromBeat(() => restoreBackup(bundle, root, { skipBad }))
    await reclaimTenant()
    return r
  }

  /**
   * @param {import('./types.js').HttpResponse} res
   * @param {any} r
   */
  const replyRestore = (res, r) => {
    if (!r.ok) {
      if (r.needDecision) {
        return send(res, 409, { ok: false, needDecision: true, error: r.why, badFiles: r.badFiles, badCount: r.badCount })
      }
      return send(res, 409, { ok: false, error: r.why })
    }
    return send(res, 200, {
      ok: true,
      restored: r.restored,
      quarantined: r.quarantined,
      skipped: r.skipped,
      skippedCount: r.skippedCount,
      skippedUnlisted: r.skippedUnlisted,
      skippedBad: r.skippedBad,
      note: fillSelf('重启 DSH 之后{S}才是这份档的样子。', selfPronounFor(root)),
    })
  }

  const selfUpdater = deps.selfUpdater ?? createSelfUpdater(/** @type {any} */ ({
    root,
    current: deps.version,
    exe: process.execPath,
    ...runtimeBins({ exe: process.execPath }),
  }))

  const qrLogin = deps.qrLogin ?? createQrLogin({ log: flog('info') })
  const openFolder = deps.openFolder ?? openFolderInSystem
  const guarded = makeGuarded(ctx, root)
  const pressure = registerSessionPressure(ctx, root)
  disposers.push(pressure.dispose)

  let bridgePortLive = 0
  /** @type {{ sayHandler: import('./types.js').ObserveHandler, whoamiHandler: import('./types.js').ObserveHandler, claimHandler: import('./types.js').ObserveHandler, releaseHandler: import('./types.js').ObserveHandler } | null} */
  let bridgeHandlers = null

  /**
   * @param {unknown} portRaw
   * @param {string} [why]
   */
  function syncBridgePort(portRaw, why = '启动') {
    const port = Number(portRaw) || 0
    if (!(port > 0)) {
      if (bridgePortLive) {
        try { closeBridgeServer() } catch { /* 已经关了 */ }
        logLine('info', ['桥接投递口已关', `（${why}）`], root)
        bridgePortLive = 0
      }
      return
    }
    if (port === bridgePortLive || !bridgeHandlers) return
    try { closeBridgeServer() } catch { /* 没起过 */ }
    const st = startBridgeServer({
      port,
      handlers: {
        '/say': bridgeHandlers.sayHandler,
        '/whoami': bridgeHandlers.whoamiHandler,
        '/claim': bridgeHandlers.claimHandler,
        '/release': bridgeHandlers.releaseHandler,
      },
      log: (/** @type {unknown[]} */ ...a) => logLine('warn', ['桥接投递口：', ...a.map((x) => String(x))], root),
    })
    bridgePortLive = port
    if (st?.url) logLine('info', ['桥接投递口开着：', st.url, `（${why}）`], root)
  }

  /** @type {import('./types.js').ObserveEnv} */
  const env = {
    ctx,
    root,
    deps,
    flog,
    pressure,
    selfUpdater,
    qrLogin,
    openFolder,
    syncBridgePort,
    inflight,
    restoreLimit,
    runRestore,
    replyRestore,
    awayFromBeat,
    reclaimTenant,
  }

  bridgeHandlers = createBridgeHandlers(env)

  /** @type {import('./types.js').ObserveRouteEntry[]} */
  const routes = [
    ...buildStateRoutes(env),
    ...buildConfigRoutes(env),
    ...buildBiliRoutes(env),
    ...buildHomeRoutes(env, bridgeHandlers),
    ...buildDataRoutes(env),
    ...buildOutingRoutes(env),
    ['/memory-map', async (_req, res) => {
      if (isSharedSessionSync(root)) {
        try { closeMapServer() } catch { /* ignore */ }
        try {
          res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ error: '共用会话档下不开记忆图' }))
        } catch { /* ignore */ }
        return
      }
      // 页面本身在独立端口上，这里只把地址告诉前端。地址里带着这次启动的口令
      // （lib/mapserve.js），只从这条栅栏后面的路由交出去，也不许被缓存。
      const url = mapUrl()
      try {
        res.writeHead(url ? 200 : 503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify(url ? { url } : { error: '记忆图没起来' }))
      } catch { /* ignore */ }
    }],
  ]

  const webServer = safeGet(ctx, 'webServer')
  if (!webServer?.register) return { dispose: pressure.dispose }

  // 观测站（2026-12-04）：默认关，只有 `config.webui.enabled === true` 才挂路由。
  // 读配置是异步的，这里等它一下——**关着就一条路由都不注册**，不是注册完再挡回去：
  // 一个默认开着的第二套界面，等于替他决定「这插件现在长什么样」。
  let observeStopped = false
  void loadConfig(root)
    .then(({ config: wc }) => {
      if (observeStopped || wc?.webui?.enabled !== true) return
      const webui = registerWebUiRoutes(ctx, { root, version: deps.version, syncBridgePort })
      disposers.push(() => webui.dispose())
    })
    .catch((err) => {
      logLine('warn', ['观测站开关没读出来，按关闭处理：', String(/** @type {any} */ (err)?.message ?? err).slice(0, 120)], root)
    })

  for (const [p, h] of routes) {
    const ex = p === '/' ? { kind: 'exact', path: PREFIX, handler: guarded(h) } : { kind: 'prefix', path: PREFIX + p, handler: guarded(h) }
    try {
      const d = webServer.register(ex)
      if (typeof d === 'function') disposers.push(d)
      else if (d && typeof d.dispose === 'function') disposers.push(() => d.dispose())
    } catch (err) {
      logLine('warn', ['路由注册失败', p, String(/** @type {any} */ (err)?.message ?? err)], root)
    }
  }

  startWikiServer({
    getHtml: async () => {
      let she = '她'
      try {
        const { config: c } = await loadConfig(root)
        she = selfPronounOf(c)
      } catch { /* ignore */ }
      return renderWikiPage({ pronoun: she })
    },
  })
  disposers.push(() => { try { closeWikiServer() } catch { /* ignore */ } })

  if (!isSharedSessionSync(root)) {
    startMapServer({
      root,
      getHtml: async () => {
        if (isSharedSessionSync(root)) {
          closeMapServer()
          throw new Error('共用会话档下不开记忆图')
        }
        try {
          return await renderMemoryMapHtml(root)
        } catch (err) {
          logLine('warn', ['记忆图生成失败', String(/** @type {any} */ (err)?.message ?? err)], root)
          throw err
        }
      },
    })
  }
  disposers.push(() => { try { closeMapServer() } catch { /* ignore */ } })

  void (async () => {
    try {
      const { config: bc } = await loadConfig(root)
      syncBridgePort(bc?.bridge?.port, '启动')
      disposers.push(() => { try { closeBridgeServer() } catch { /* ignore */ } })
    } catch (err) {
      logLine('warn', ['桥接投递口没起来：', String(/** @type {any} */ (err)?.message ?? err).slice(0, 120)], root)
    }
  })()

  return {
    dispose() {
      observeStopped = true
      try { qrLogin.clear() } catch { /* ignore */ }
      for (const d of disposers) { try { d() } catch { /* ignore */ } }
    },
  }
}

