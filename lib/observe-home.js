// @ts-check
/**
 * observe-home.js —— 观测台屋子、叫醒、桥接投递、信箱、头像、静态图、交接导入与重置/换房路由
 *
 * 路由：
 *   /wake · /say · /whoami · /claim · /release · /inbox · /home · /paths · /notify · /avatar · /media
 *   /import · /reset · /home/rebuild · /home/rotate
 * 仅本机桥投递口：/delivered
 */

import fs from 'node:fs'
import { join } from 'node:path'
import { timingSafeEqual } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { readEvents, paths } from './store.js'
import { claimBridgeSession, releaseBridgeSession } from './bridgeclaim.js'
import { setRetiredSessions } from './claim.js'
import { loadConfig, updateConfig, dateKey } from './settings.js'
import { selfPronounOf, fillSelf } from './selfpronoun.js'
import { deriveSelf } from './derive.js'
import { wakeNow } from './scheduler.js'
import { sayToHer } from './say.js'
import { channelKey } from './channels.js'
import { looksLikeRewriting } from './guard.js'
import { readInbox, markRead, writeInboxFile } from './inbox.js'
import { avatarFile, avatarInfo, saveAvatar, removeAvatar } from './avatar.js'
import { describeState, markRetired, retiredSessionIds } from './reset.js'
import { armPending, attemptPending, cancelPending, clearPending, pendingSummary } from './reset-pending.js'
import { applyHandover, hasOwnStart, IMPORT_TEMPLATE } from './import.js'
import { bridgeUrl } from './bridgeserve.js'
import { otherHomeSessionIds, readHomeRecord } from './retire.js'
import { bootstrapHome, homeStatus, wakeIfBlank, rotateTalkSession, rememberTimezone } from './home.js'
import { validTimeZone } from './persona.js'
import { selfDocStatus, refreshSelfDoc } from './selfdoc.js'
import { ensureDataReadme } from './readme.js'
import { readPending, markShown } from './notify.js'
import { decodeBase64Image, saveImage } from './media.js'
import { PREFIX, send, sentTooLarge, readBody, readOnlyDenied } from './observe-http.js'

/**
 * 桥的处理程序。宿主只注册 buildHomeRoutes 列出的路由。
 *
 * @param {import('./types.js').ObserveEnv} env
 */
export function createBridgeHandlers(env) {
  const { ctx, root, deps, flog } = env

  /**
   * @param {import('./types.js').HttpRequest} req
   * @param {import('./types.js').HttpResponse} res
   */
  const sayHandler = async (req, res) => {
    if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
    const raw = await readBody(req, 12_000_000)
    /** @type {Record<string, any>} */
    let body = {}
    try { body = JSON.parse(raw || '{}') } catch { return send(res, 400, { error: 'body 不是 JSON' }) }
    const text = String(body.text ?? '').trim()

    let imagePath = ''
    if (body.image) {
      const dec = decodeBase64Image(body.image)
      if (!dec.ok || !dec.buf) return send(res, 400, { error: dec.why })
      const saved = await saveImage(root, dec.buf, { prefix: 'him' })
      if (!saved.ok || !saved.path) return send(res, 400, { error: saved.why })
      imagePath = saved.path
    }

    if (!text && !imagePath) return send(res, 400, { error: 'text 不能为空' })
    // 2026-12-13（外部反馈 P0）：桥所在的宿主可能是 VPS，系统时区不是用户所在时区。
    // `/say` 可以带一次 IANA 时区，写进 home.json，之后 clockLine/dateLine 都按它算；
    // config.chat.timezone 钉死时优先用配置。传错就明确拒掉，不静默退回系统时区。
    const askedZone = String(body.timezone ?? '').trim()
    if (askedZone) {
      const zone = validTimeZone(askedZone)
      if (!zone) return send(res, 400, { error: 'timezone 必须是 IANA 时区名，比如 Asia/Shanghai' })
      const changed = await rememberTimezone(root, zone)
      if (changed) {
        const { config } = await loadConfig(root)
        // 配置里钉了时区时，日期行等下一次自然写入即可；没钉时立刻重写身份文档，
        // 让她下一轮读到的「今天」已经是对的那一天。
        if (!config?.chat?.timezone) refreshSelfDoc(root, { log: flog('info') }).catch(() => {})
      }
    }
    const r = await sayToHer(ctx, text, {
      root,
      imagePath,
      scene: body.scene,
      channel: body.channel,
      speaker: body.speaker,
      speakerId: body.speakerId,
      room: body.room,
      title: body.title,
      guest: body.guest,
      owner: body.owner,
      // 2026-12-03（用户 m04727）：桥标明「这条是他转来的」，只影响标记与渲染。
      relay: body.relay,
      // 2026-12-13（外部反馈 B2）：桥要能按这一条设等待预算（翻材料、画图
      // 可能超过默认 75 秒）；不传就沿用插件的默认值。
      waitMs: body.waitMs,
      // 2026-12-13（外部反馈 F1/F2）：桥攒着发或转旧消息时，把真实时间一并给她；
      // 不传时 say.js 不加任何时间说明，老桥行为不变。
      at: body.at,
      batch: body.batch,
      // 2026-12-13（外部反馈 F3，用户 m01715）：群里这句是不是点她的、群里刚才
      // 多热闹。都由桥给；不传时她按「不一定是在叫你」自己判断。
      addressed: body.addressed,
      groupNote: body.groupNote,
      log: flog('info'),
    })
    send(res, 200, r)
  }

  /**
   * @param {import('./types.js').HttpRequest} req
   * @param {import('./types.js').HttpResponse} res
   */
  const whoamiHandler = async (req, res) => {
    if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' })
    const h = await homeStatus(root)
    const tenant = deps.tenancy?.tenant ?? { ok: true }
    send(res, 200, {
      ok: true,
      plugin: 'dsh-fish',
      version: deps.version ?? '',
      root,
      home: Boolean(h.sessionId),
      sessionId: h.sessionId ?? '',
      writable: tenant.ok !== false,
      bridge: bridgeUrl(),
    })
  }

  const tokenOk = (req, want) => {
    if (!want) return false
    const got = String(req?.headers?.['x-fish-token'] ?? '')
    if (!got || got.length !== want.length) return false
    try { return timingSafeEqual(Buffer.from(got), Buffer.from(want)) } catch { return false }
  }

  /** 认领口与 /say 共用 token；配置没开、没配 token 都当不存在。 */
  const claimGate = async () => {
    const { config } = await loadConfig(root)
    const b = config?.bridge ?? {}
    if (!b.claim) return { code: 'disabled', status: 404, error: '认领口没开' }
    if (!b.token) return { code: 'no_token', status: 503, error: '没有配置 bridge.token，认领口不接客' }
    return { token: String(b.token) }
  }

  const claimHandler = async (req, res) => {
    if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
    const gate = await claimGate()
    if (gate.code) return send(res, gate.status, { ok: false, code: gate.code, error: gate.error })
    if (!tokenOk(req, gate.token)) return send(res, 401, { ok: false, code: 'bad_token', error: 'token 不对' })
    const raw = await readBody(req, 20_000)
    /** @type {Record<string, any>} */
    let body = {}
    try { body = JSON.parse(raw || '{}') } catch { return send(res, 400, { ok: false, code: 'bad_body', error: 'body 不是 JSON' }) }
    const r = await claimBridgeSession({
      root,
      sessionId: body?.sessionId,
      herDir: paths(root).herDir,
      log: flog('warn'),
    })
    const status = r.ok ? 200 : r.code === 'unknown_session' ? 400 : 409
    return send(res, status, { ...r, error: r.ok ? undefined : (r.why ?? r.code) })
  }

  const releaseHandler = async (req, res) => {
    if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
    const gate = await claimGate()
    if (gate.code) return send(res, gate.status, { ok: false, code: gate.code, error: gate.error })
    if (!tokenOk(req, gate.token)) return send(res, 401, { ok: false, code: 'bad_token', error: 'token 不对' })
    const raw = await readBody(req, 20_000)
    /** @type {Record<string, any>} */
    let body = {}
    try { body = JSON.parse(raw || '{}') } catch { return send(res, 400, { ok: false, code: 'bad_body', error: 'body 不是 JSON' }) }
    const r = await releaseBridgeSession({ root, sessionId: body?.sessionId, herDir: paths(root).herDir })
    const status = r.ok ? 200 : r.code === 'unknown_session' ? 404 : 409
    return send(res, status, { ...r, error: r.ok ? undefined : (r.why ?? r.code) })
  }

  /**
   * 桥回传「刚才那句到底递出去没有」：POST /delivered（走专用桥端口，不套宿主栅栏）。
   * 桥是投递方——只有它知道对面发没发出去。这里只把这条流水追加到
   * `<root>/delivery.jsonl`，下一次 /say 时由 say.js 的 readLastDelivery 读出，
   * 有失败才在给她的正文里提一句（见 say.js 的 deliveryHint）。
   */
  const deliveredHandler = async (req, res) => {
    if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
    const raw = await readBody(req, 20_000)
    /** @type {Record<string, any>} */
    let body = {}
    try { body = JSON.parse(raw) } catch { return send(res, 400, { error: 'body 不是 JSON' }) }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { error: 'body 不是 JSON 对象' })
    const channel = typeof body.channel === 'string' ? channelKey(body.channel) : ''
    if (!channel || looksLikeRewriting(channel).hit) return send(res, 400, { error: '请填与 /say 相同的 channel' })
    const count = (v) => Number.isFinite(v) && v > 0 ? Math.floor(v) : 0
    const okCount = count(body.okCount)
    const failCount = count(body.failCount)
    const rec = {
      at: typeof body.at === 'string' && body.at ? body.at.slice(0, 64) : new Date().toISOString(),
      ok: failCount === 0 && (body.ok === true || okCount > 0),
      okCount,
      failCount,
      channel,
    }
    try {
      await fs.promises.appendFile(join(root, 'delivery.jsonl'), JSON.stringify(rec) + '\n', 'utf8')
    } catch {
      return send(res, 500, { ok: false, error: 'delivery.jsonl 写不进去' })
    }
    return send(res, 200, { ok: true })
  }

  return { sayHandler, whoamiHandler, claimHandler, releaseHandler, deliveredHandler }
}

/**
 * @param {import('./types.js').ObserveEnv} env
 * @param {ReturnType<typeof createBridgeHandlers>} bridgeHandlers
 * @returns {import('./types.js').ObserveRouteEntry[]}
 */
export function buildHomeRoutes(env, bridgeHandlers) {
  const { ctx, root, flog, inflight, awayFromBeat, reclaimTenant } = env
  const { sayHandler, whoamiHandler, claimHandler, releaseHandler } = bridgeHandlers

  return [
    ['/wake', async (req, res) => {
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
      // focus 是旧版 /wake?focus=browse 的遗留参数，wakeNow 早已不读它（2026-12-18 审计 G13-07）。
      // 解析出来再传只会让人以为这个开关还在；刷站走 forceBrowse 那条路。
      const r = /** @type {any} */ (await wakeNow(ctx, { root, log: flog('info') }))
      send(res, r.ok ? 200 : 409, r.ok ? r : { ...r, error: r.why || '这次没叫醒' })
    }],

    ['/say', sayHandler],
    ['/whoami', whoamiHandler],
    ['/claim', claimHandler],
    ['/release', releaseHandler],

    ['/inbox', async (req, res) => {
      if (req.method === 'POST') {
        const r = await markRead(root)
        await writeInboxFile(root).catch(() => null)
        return send(res, 200, r)
      }
      const url = new URL(req.url ?? '/', 'http://x')
      const limit = Math.min(500, Number(url.searchParams.get('limit') ?? 200) || 200)
      const box = await readInbox(root, { limit })
      // 2026-12-02（issue #184 第四条）：把刚读到的这份传进去，别再读一遍事件流。
      await writeInboxFile(root, { limit: 60, box }).catch(() => null)
      send(res, 200, box)
    }],

    ['/home', async (req, res) => {
      if (readOnlyDenied(req, res)) return
      const h = await homeStatus(root)
      const d = await selfDocStatus(root)
      let wsTitle = ''
      try {
        const reg = ctx.get?.('workspaceRegistry')
        wsTitle = String(reg?.get?.(h.wsId)?.title ?? '')
      } catch { wsTitle = '' }
      send(res, 200, {
        workspace: { id: h.wsId, ok: Boolean(h.wsId), title: wsTitle },
        session: { id: h.sessionId, ok: Boolean(h.sessionId) },
        dir: h.dir,
        createdAt: h.createdAt,
        selfDoc: { exists: d.exists, bytes: d.bytes, mtime: d.mtime },
      })
    }],

    ['/paths', async (req, res) => {
      if (readOnlyDenied(req, res)) return
      const p = paths(root)
      await ensureDataReadme(root)
      send(res, 200, {
        root: p.root,
        events: p.events,
        out: p.outDir,
        diary: p.diaryDir,
        home: p.herDir,
        inbox: join(p.root, 'inbox.md'),
        log: join(p.root, 'logs', 'dsh-fish.log'),
      })
    }],

    ['/notify', async (req, res) => {
      const { config } = await loadConfig(root)
      if (req.method === 'POST') {
        const raw = await readBody(req)
        /** @type {Record<string, any>} */
        let body = {}
        try { body = JSON.parse(raw || '{}') } catch { return send(res, 400, { error: 'body 不是 JSON' }) }
        if (body.shown === true) {
          const r = await markShown(root, dateKey())
          return send(res, 200, { ok: r.ok, lastShown: r.lastShown, today: dateKey() })
        }
        if (typeof body.enabled !== 'boolean') return send(res, 400, { error: 'enabled 必须是 true/false，或 shown:true' })
        const next = await updateConfig({ notify: { enabled: body.enabled } }, root)
        return send(res, 200, {
          enabled: next.notify?.enabled === true,
          lastShown: next.notify?.lastShown ?? '',
          today: dateKey(),
        })
      }
      const p = await readPending(root, { today: dateKey() })
      send(res, 200, { ...p, enabled: config.notify?.enabled === true })
    }],

    ['/avatar', async (req, res) => {
      // 2026-12-16（G21-08）：改为精确匹配 pathname——以前 startsWith 会让
      // /avatar/infoXYZ、/avatar/info/anything 也返回元数据，且任何方法都命中。
      // URL 里的查询串不妨碍匹配，先剥掉再比。
      const pathname = String(req.url ?? '').split('?')[0]
      if (pathname === PREFIX + '/avatar/info') {
        if (readOnlyDenied(req, res)) return
        send(res, 200, avatarInfo(root)); return
      }
      if (req.method === 'POST') {
        /** @type {Record<string, any>} */
        let body = {}
        try {
          const raw = await readBody(req, 4_000_000)
          body = raw ? JSON.parse(raw) : {}
        } catch (err) {
          if (sentTooLarge(res, err)) return
          body = {}
        }
        const r = /** @type {any} */ (body && body.remove ? removeAvatar(root) : saveAvatar(root, body))
        if (!r || r.ok === false) { send(res, 400, { error: (r && r.why) || '没存上' }); return }
        send(res, 200, { ok: true, removed: Boolean(r.removed), ...avatarInfo(root) })
        return
      }
      // 非 POST 走的是读头像文件，只接受 GET/HEAD。
      if (readOnlyDenied(req, res)) return
      const file = avatarFile(root)
      if (!file) { send(res, 404, { error: 'no avatar' }); return }
      try {
        const buf = fs.readFileSync(file)
        const ext = (file.split('.').pop() || '').toLowerCase()
        const ct = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg'
        res.writeHead(200, { 'content-type': ct, 'content-length': buf.length, 'cache-control': 'no-store' })
        res.end(buf)
      } catch { send(res, 404, { error: 'no avatar' }) }
    }],

    ['/media', async (req, res) => {
      const m = String(req.url ?? '').match(/^\/dsh-fish\/media\/((?:principle-[a-z]+\.svg)|(?:feedback-qr\.jpg))(?:\?[^#]*)?$/)
      if (!m) { send(res, 404, { error: 'no file' }); return }
      try {
        const file = fileURLToPath(new URL(`../media/${m[1]}`, import.meta.url))
        const buf = fs.readFileSync(file)
        const isJpg = m[1].endsWith('.jpg')
        res.writeHead(200, {
          'content-type': isJpg ? 'image/jpeg' : 'image/svg+xml; charset=utf-8',
          'content-length': buf.length,
          'cache-control': 'private, max-age=3600',
        })
        res.end(buf)
      } catch { send(res, 404, { error: 'no file' }) }
    }],

    ['/import', async (req, res) => {
      if (req.method === 'GET') {
        const { events } = await readEvents(root).catch(() => ({ events: [] }))
        const blocked = hasOwnStart(events)
        const { config } = await loadConfig(root).catch(() => ({ config: null }))
        const model = deriveSelf(events, { growthDays: config?.growthDays, owner: config?.owner })
        return send(res, 200, {
          canImport: !blocked,
          reason: blocked ? '她已经有自己的起点了。想换成别人养的那一位，先重置成新的一局。' : '',
          persona: { imported: model?.persona?.imported === true, source: model?.persona?.source ?? '' },
          template: IMPORT_TEMPLATE,
        })
      }
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
      const raw = await readBody(req, 200_000)
      /** @type {Record<string, any>} */
      let b = {}
      try { b = JSON.parse(raw || '{}') } catch { return send(res, 400, { error: 'body 不是合法 JSON' }) }
      const r = /** @type {any} */ (await applyHandover(b.text, root, /** @type {any} */ ({
        log: flog('info'),
        source: b.source ? String(b.source) : '',
      })))
      if (!r.ok) return send(res, 409, { ok: false, error: r.why })
      await refreshSelfDoc(root).catch(() => {})
      const { events } = await readEvents(root).catch(() => ({ events: [] }))
      const cfgNow = await loadConfig(root).then((x) => x.config, () => undefined)
      const model = deriveSelf(events, cfgNow)
      send(res, 200, {
        ok: true,
        name: r.name,
        tools: r.tools,
        toolsAdded: r.toolsAdded ?? [],
        toolsError: r.toolsError ?? '',
        bodyChars: r.bodyChars,
        day: model.day,
        stage: model.stage,
        called: model.name,
        note: fillSelf('人设已经接过来。{S}是从第 1 天开始的，往后按你和她的事自己长。', selfPronounOf(cfgNow)),
      })
    }],

    ['/reset', async (req, res) => {
      if (req.method === 'GET') {
        const info = await describeState(root)
        return send(res, 200, { ...info, root, pending: pendingSummary(root) })
      }
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
      const body = await readBody(req)
      /** @type {Record<string, any>} */
      let b = {}
      try { b = JSON.parse(body || '{}') } catch { return send(res, 400, { error: 'body 不是合法 JSON' }) }
      if (b.confirm !== 'reset') return send(res, 400, { error: '要带 confirm:"reset"' })
      // 2026-11-28（外部报告）：先写意向书，再当场试搬。
      // 为什么要先写：运行中插件的日志 / 压力缓存 / 心跳（instance.json）/ 自动备份
      // 都可能正开着 root 里的文件，Windows 上父目录 rename 会 EPERM。意向书存在
      // root 之外，搬不成也留着，下次 boot() 第一行兑现（那一刻没有写入者）。
      // 旧会话的登记（home.json）就在 root 里，搬走之后读不到了一并记进意向书。
      const home = await readHomeRecord(root)
      const before = await describeState(root)
      // 2026-12-01（外部反馈）：家门口那条之外，群房/私聊房、桥的会话、没认领的会话
      // 也都住着上一局的话。先收 id，写进意向书——搬不成时下次启动也照样归档。
      const extra = await otherHomeSessionIds(root).catch(() => [])
      const armed = armPending({ root, expect: before, retire: home, extra })
      if (!armed?.ok) {
        flog('warn')(`重开意向书没写下去：${armed?.why || '?'}；数据没有动，root=${root}`)
        return send(res, 500, {
          ok: false,
          pending: false,
          code: 'arm_failed',
          error: armed?.why || '写不了重开意向书',
          note: '没能记下「下次启动再搬」的意向书，这次没有动数据。先把占用文件的窗口关掉再试一次。',
          pendingInfo: pendingSummary(root),
        })
      }
      const r = /** @type {any} */ (await awayFromBeat(() => attemptPending({
        root,
        ctx,
        log: flog('info'),
      })))
      if (!r.ok || r.code !== 'done') {
        // 失败三处都要留痕：日志（原来这里只 send，日志里一个字都没有）、
        // 意向书（下次启动继续）、回执（界面把它显示在卡片里，不是页顶）。
        const skipped = r.skipped === true || (r.ok && r.code !== 'done')
        const pending = !skipped && r.pending === true
        flog('warn')(`重开没搬成（${r.code || '?'}）：${r.why || ''}；${skipped ? '这次跳过' : pending ? '已排到下次启动' : '停在 failed，不自动重试'}，root=${root}`)
        return send(res, 200, {
          ok: false,
          pending,
          skipped,
          code: r.code || '',
          error: r.why || '没搬成',
          note: skipped
            ? (r.code === 'locked'
              ? '另一个实例正在搬，这次先不动；等它搬完再看。'
              : r.code === 'other_root'
                ? '排着的是另一个数据目录的重开，这里先不搬。'
                : '没有排着的重开，这次没有搬。')
            : pending
              ? `这一刻有文件正被读写，没搬成${r.code ? `（${r.code}）` : ''}。已经排好：下次启动 DSH 时会先搬。想现在生效，就完全退出 DSH 再打开。`
              : `没搬成：${r.why || '上一次中途停了'}。这次不会自动重试，到设置页点「再试一次」。`,
          pendingInfo: pendingSummary(root),
        })
      }
      try { await fs.promises.mkdir(root, { recursive: true }) } catch { /* ignore */ }
      await reclaimTenant()
      // 旧会话已经由 attemptPending 归档（它拿的是意向书里的快照）；这里不再重复调。
      const retired = /** @type {any} */ (r.retired ?? { ok: true, archived: [], failed: [], why: '' })
      const { config: cfg } = await loadConfig(root)
      const fresh = /** @type {any} */ (await bootstrapHome(ctx, /** @type {any} */ ({
        root,
        preset: cfg?.tools?.preset ?? '',
        log: flog('info'),
        force: true,
      })))
      const woke = fresh.ok
        ? await wakeIfBlank(ctx, /** @type {any} */ ({ sessionId: fresh.sessionId, root, log: flog('info'), freshOnly: !fresh.reused, verify: true }))
        : { woke: false }
      // 搬完了：意向书收掉（boot 看到 done 也会收，这里收得更早一点）。
      clearPending()
      // 2026-12-01：把旧房间记成「上一局的会话」，并当场灌给认领判据——不用等重启，
      // 桥下一秒拿着老 sessionId 再投也认不回来。归档失败的那几条也记上。
      try {
        await markRetired(root, [...(retired.archived ?? []), ...(retired.failed ?? []), ...extra])
        setRetiredSessions(await retiredSessionIds(root))
      } catch { /* 记不上只影响挡旧会话，不影响这一局已经开好 */ }
      send(res, 200, {
        ok: true,
        movedTo: r.movedTo,
        archived: retired.archived,
        retiredError: retired.ok ? '' : retired.why,
        fresh: fresh.ok ? { wsId: fresh.wsId, sessionId: fresh.sessionId, title: fresh.reused ? '' : '跟大肥鱼说话', woke: woke.woke === true } : null,
        freshError: fresh.ok ? '' : fresh.why,
        note: fresh.ok
          ? (retired.ok
            ? '旧的一切已经封存，旧会话移进「已归档」。新的一局已经开好；点一下「叫醒大肥鱼」，侧栏里才会出现那条会话。'
            : '状态库已封存，新的一局也开好了；只有旧会话没全收进「已归档」。点一下「叫醒大肥鱼」，侧栏里才会出现会话。')
          : '状态库已封存，但新会话没建出来（重启 DSH 会自动建）。',
      })
    }],

    ['/reset/cancel', async (req, res) => {
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
      const body = await readBody(req)
      /** @type {Record<string, any>} */
      let b = {}
      try { b = JSON.parse(body || '{}') } catch { return send(res, 400, { error: 'body 不是合法 JSON' }) }
      if (b.confirm !== 'reset') return send(res, 400, { error: '要带 confirm:"reset"' })
      const out = cancelPending({ root })
      if (!out.ok) return send(res, 409, { ok: false, error: out.why || '没取消成' })
      flog('info')(`重开意向撤销（removed=${out.removed}）`)
      send(res, 200, {
        ok: true,
        removed: out.removed === true,
        pending: pendingSummary(root),
        note: out.removed ? '已取消，什么都没动。' : '没有排着的重开。',
      })
    }],

    ['/home/rebuild', async (req, res) => {
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
      const body = await readBody(req)
      /** @type {Record<string, any>} */
      let b = {}
      try { b = JSON.parse(body || '{}') } catch { return send(res, 400, { error: 'body 不是合法 JSON' }) }
      if (b.confirm !== 'rebuild') return send(res, 400, { error: '要带 confirm:"rebuild"' })
      const { config: cfg } = await loadConfig(root)
      const fresh = /** @type {any} */ (await bootstrapHome(ctx, /** @type {any} */ ({
        root,
        preset: cfg?.tools?.preset ?? '',
        log: flog('info'),
        force: true,
      })))
      const woke = fresh.ok
        ? await wakeIfBlank(ctx, /** @type {any} */ ({ sessionId: fresh.sessionId, root, log: flog('info'), freshOnly: !fresh.reused, verify: true }))
        : { woke: false }
      send(res, fresh.ok ? 200 : 409, {
        ok: fresh.ok,
        sessionId: fresh.sessionId ?? '',
        wasArchived: fresh.wasArchived === true,
        woke: woke.woke === true,
        error: fresh.ok ? '' : fresh.why,
        note: fresh.ok
          ? '新的一局搭好了。点一下「叫醒大肥鱼」，侧栏里才会出现这条会话。'
          : fresh.why,
      })
    }],

    ['/home/rotate', async (req, res) => {
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
      const body = await readBody(req)
      /** @type {Record<string, any>} */
      let b = {}
      try { b = JSON.parse(body || '{}') } catch { return send(res, 400, { error: 'body 不是合法 JSON' }) }
      if (b.confirm !== 'rotate') return send(res, 400, { error: '要带 confirm:"rotate"' })
      const h = await homeStatus(root)
      const current = String(h.sessionId ?? '')
      const busyAt = inflight.get(String(b.from ?? current))
      if (busyAt && Date.now() - busyAt < 15 * 60_000) {
        return send(res, 409, { ok: false, busy: true, error: '她这轮还没说完，等这句话出来再换。' })
      }
      const out = /** @type {any} */ (await rotateTalkSession(ctx, {
        root,
        from: current,
        log: flog('info'),
      }))
      if (!out.ok) return send(res, 409, { ok: false, error: out.why || '没换成。' })
      const woke = await wakeIfBlank(ctx, /** @type {any} */ ({
        sessionId: out.sessionId,
        root,
        log: flog('info'),
        freshOnly: true,
        verify: true,
      })).catch(() => ({ woke: false }))
      send(res, 200, {
        ok: true,
        sessionId: out.sessionId ?? '',
        old: out.old ?? '',
        skipped: out.skipped === true,
        woke: woke?.woke === true,
        note: woke?.woke === true
          ? '新的一间开好了，也叫了她一声——侧栏里等她说出第一句就会出现。'
          : out.reused === true && out.asleep === true
          ? '上次换房开好的那间还空着，这回搬进那间，也叫了她一声——等她说出第一句，侧栏里就会出现；一直没有的话，到「状态」页点「现在叫醒大肥鱼」。'
          : out.reused === true
          ? '上次换房开好的那间还空着，这回搬进那间，没有再开一间——它就在侧栏里。'
          : '新的一间开好了。到「状态」页点一下「现在叫醒大肥鱼」，她开一次口，侧栏里才看得见。',
      })
    }],
  ]
}
