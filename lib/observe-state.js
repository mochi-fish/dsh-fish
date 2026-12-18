// @ts-check
/**
 * observe-state.js —— 观测台状态、认知、日记、作品、记忆与日报只读路由
 *
 * 路由：
 *   /host-compat · /session-pressure · /status · /state · /events · /beliefs · /diary
 *   /works · /works-open · /work-file · /memory · /health · /reports · /templates
 */

import fs from 'node:fs'
import { resolve, sep, dirname, basename } from 'node:path'
import { readEvents, paths, readDaily, listDiary, diaryDatesWritten } from './store.js'
import { loadConfig, dateKey, cuePreferences } from './settings.js'
import { selfPronounOf, fillSelf } from './selfpronoun.js'
import { deriveSelf, consistency, novelty, gateNeed } from './derive.js'
import { examine } from './health.js'
import { countEvents, isNoiseMeta } from './meta.js'
import { stabilityLazy, stabilityBand } from './quality.js'
import { firedLog, CATALOG } from './events.js'
import { listReports, buildReport } from './report.js'
import { listWorks, worksSummary, readWorkText, worksDir, WORK_LIST_MAX } from './works.js'
import { seenOn } from './whatseen.js'
import { awayNow, awayLine, tripDays } from './outing.js'
import { homeStatus } from './home.js'
import { selfDocStatus } from './selfdoc.js'
import { personaBudget, BELIEF_SHOWN, shownCount, keepCount } from './persona.js'
import { isSharedSession } from './shared.js'
import { buildStances, gatesDone, stanceSummary } from './stance.js'
import { ruleById } from './rules.js'
import { listUnclaimed } from './unclaimed.js'
import { dismissNotice, listNotices } from './notice.js'
import { ruleStatus, pendingOffer, offerLimits, activeGrants } from './unlock.js'
import { deriveStatus } from './status.js'
import { normalizeVersion } from './update.js'
import { archivePaths, archiveUsage, archiveDoctor, archiveExportManifest, clearArchive, listFrameFiles, migrateArchive, rebuildIndex, roomTable, setRoomName, searchFrames } from './archive.js'
import { restoreArchive } from './archive-restore.js'
import { archiveProviderInfo } from './archive-provider.js'
import { listImportCandidates, sessionTitleOf, startImportJob, getImportJob, cancelImportJob, runningImportJob, backfillCurrent } from './archive-import.js'
import { send, readBody, writeDenied, ownerDenied, readOnlyDenied } from './observe-http.js'
import { hostCapabilities } from './host-compat/services.js'
import { memoryProviderStatus } from './memory-provider.js'

// 补当前房是一个会读整份会话、逐轮写帧的请求；连点两次会互相追尾。
// 不并进导入任务队列：它只跑一间房，失败要立刻回给按钮。
let backfillBusy = false

function safeDecode(s) {
  try { return decodeURIComponent(s) } catch { return null }
}

/** 逐级找最近已存在的祖先做 realpath：目标目录可能还没建（还原到空目录）。 */
function realOfMaybe(p) {
  let cur = resolve(p)
  const tail = []
  for (;;) {
    try {
      const rp = fs.realpathSync.native ? fs.realpathSync.native(cur) : fs.realpathSync(cur)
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

/** @type {Record<string, 'belief' | 'refuse' | 'revise'>} */
const FORCED_GATE_MAP = { trust: 'belief', autonomy: 'refuse', competence: 'revise' }

/** @type {Record<string, string>} */
const WORK_CONTENT_TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', flac: 'audio/flac',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8',
}

/**
 * @param {import('./types.js').ObserveEnv} env
 * @returns {import('./types.js').ObserveRouteEntry[]}
 */
export function buildStateRoutes(env) {
  const { root, deps, pressure, openFolder } = env
  const modelOptions = (config, events) => ({
    growthDays: config.growthDays,
    owner: config.owner,
    sharedSession: isSharedSession(config, events),
  })
  // 主人侧的记忆入口由插件注册时交给观测路由；模块本身不再导出这些函数。
  const memoryOwner = deps.memoryOwner

  return [
    ['/memory-provider', async (req, res) => {
      if (req.method === 'GET') return send(res, 200, { ok: true, ...memoryProviderStatus(root) })
      if (req.method !== 'POST') return send(res, 405, { ok: false })
      // 与设置页同一套写边界：content-type / 自定义头 / 同源；只有主人能操作。
      const denied = writeDenied(req)
      if (denied) return send(res, denied.code, { ok: false, error: denied.error })
      const owner = ownerDenied(req)
      if (owner) return send(res, owner.code, { ok: false, error: owner.error })
      try {
        const body = JSON.parse(await readBody(req))
        // 2026-12-10（PR #223 评审 4）：没做完的迁移要有一个受支持的出口，
        // 不能只留「重试」——目标插件卸载后重试永远失败。
        if (!memoryOwner) return send(res, 503, { error: '记忆集成未启动' })
        if (body.action === 'abandon') return send(res, 200, { ok: true, ...await memoryOwner.abandon() })
        // 插件只能申请；确认/拒绝/解除暂停都是主人的动作。
        if (body.action === 'confirm') return send(res, 200, { ok: true, ...await memoryOwner.confirm(body.requestId) })
        if (body.action === 'deny') return send(res, 200, { ok: true, ...memoryOwner.deny(body.requestId) })
        if (body.action === 'resume') return send(res, 200, { ok: true, ...await memoryOwner.resume() })
        return send(res, 200, { ok: true, ...await memoryOwner.set({ backend: body.backend, confirmed: body.confirmed === true, approvedTools: body.approvedTools }) })
      } catch (error) { return send(res, 400, { ok: false, error: String(error?.message || error).slice(0, 240) }) }
    }],
    ['/host-compat', (req, res) => {
      if (req.method !== 'GET') return send(res, 405, { ok: false })
      return send(res, 200, { ok: true, host: deps.install?.host ?? null, capabilities: hostCapabilities(env.ctx) })
    }],
    // 1.1.4（用户 m04091）：没被认领的会话，设置页拿来做提醒。
    ['/unclaimed', async (req, res) => {
      if (req.method !== 'GET') return send(res, 405, { ok: false })
      // 2026-12-08（用户 m10762）：列表以会话标题为主，session id 只作附注。
      // 标题不在 unclaimed.json 里，只能按 sessionId 回会话文件里读；读不到就空着，
      // 由界面显示「未命名对话」，不让路径/哈希当标题。
      const list = await Promise.all(listUnclaimed(root).map(async (x) => ({
        ...x,
        title: await sessionTitleOf(x.sessionId).catch(() => ''),
      })))
      return send(res, 200, { ok: true, list })
    }],
    // 1.1.4（用户 m04349）：升级后第一次打开插件页看一次，点「知道了」不再出现。
    ['/notices', async (req, res) => {
      if (req.method === 'POST') {
        let body
        try { body = JSON.parse(await readBody(req)) } catch { return send(res, 400, { ok: false }) }
        return send(res, 200, { ok: true, list: dismissNotice(root, body?.id) })
      }
      if (req.method !== 'GET') return send(res, 405, { ok: false })
      return send(res, 200, { ok: true, list: listNotices(root) })
    }],
    ['/session-pressure', async (req, res) => {
      if (req.method === 'POST') {
        let body
        try { body = JSON.parse(await readBody(req)) } catch { return send(res, 400, { ok: false }) }
        const ok = await pressure.select(body?.id, body?.selected)
        return send(res, ok ? 200 : 400, { ok })
      }
      if (req.method !== 'GET') return send(res, 405, { ok: false })
      const options = new URL(req.url ?? '/', 'http://x').searchParams
      if (options.has('trend')) {
        const result = await pressure.trend(options.get('trend') ?? '', options.get('diagnostics') === '1')
        return send(res, result ? 200 : 404, result ?? { ok: false })
      }
      if (options.get('wait') === '1') await pressure.waitForIdle()
      return send(res, 200, await pressure.view(options.get('composite') === '1', /** @type {any} */ (options.get('session') || null), options.get('light') === '1'))
    }],

    ['/status', async (req, res) => {
      if (readOnlyDenied(req, res)) return
      const { events } = await readEvents(root)
      const { config } = await loadConfig(root)
      const st = deriveStatus({ events, config, now: new Date() })
      let away = null
      try {
        const a = await awayNow(root)
        if (a?.kind) {
          const rec = a.kind === 'outing' ? a.outing : a.possession
          away = { kind: a.kind, since: rec?.startedAt, line: awayLine(a), tripDays: a.kind === 'outing' ? tripDays(a.outing, { now: Date.now() }) : 0 }
        }
      } catch { /* 读台账失败不影响状态本身 */ }
      /** @type {import('./types.js').ObserveStatusPayload} */
      const payload = { ...st, away, running: true }
      send(res, 200, payload)
    }],

    ['/state', async (req, res) => {
      if (readOnlyDenied(req, res)) return
      const { events, skipped } = await readEvents(root)
      const { config, fresh, broken } = await loadConfig(root)
      const m = deriveSelf(events, modelOptions(config, events))
      const need = gateNeed(m.growthDays)
      /** @type {import('./types.js').ObserveStatePayload} */
      const payload = {
        day: m.day,
        growthDays: m.growthDays,
        dev: true,
        stage: m.stage,
        stageName: m.stageName,
        stagePeak: m.stagePeak,
        stageForced: m.stageForced,
        pendingGate: m.stageGate?.pending ?? null,
        gateTimes: { belief: need.trust, refuse: need.autonomy, revise: need.competence },
        forcedGates: (m.stageGate?.forced ?? [])
          .map((g) => FORCED_GATE_MAP[g])
          .filter(Boolean),
        name: m.name,
        beliefCount: m.beliefCount,
        absenceDays: m.absenceDays,
        tension: m.tensions?.[0]
          ? { count: m.tensionsTotal ?? m.tensions.length, a: m.tensions[0].a.text, b: m.tensions[0].b.text }
          : null,
        solidCount: m.solidTotal ?? m.solid?.length ?? 0,
        scarCount: m.scars?.length ?? 0,
        stanceCount: buildStances(m).length,
        stanceReady: gatesDone(m),
        counts: (() => {
          const c = countEvents(events)
          const kinds = { utterance: 0, chat: 0, revise: 0, refusal: 0, reunion: 0 }
          for (const e of events) {
            if (e.type === 'utterance') {
              kinds.utterance += 1
              if (Array.isArray(e.flags) && e.flags.includes('uncommitted')) kinds.chat += 1
            } else if (e.type === 'revise') kinds.revise += 1
            else if (e.type === 'refusal') kinds.refusal += 1
            else if (e.type === 'reunion') kinds.reunion += 1
          }
          return {
            ...kinds,
            total: c.real,
            all: c.all,
            meta: c.meta,
            noise: c.noise,
          }
        })(),
        rules: ruleStatus(events, m, Date.now(), offerLimits(config)),
        pending: (() => {
          const p = pendingOffer(events, Date.now(), offerLimits(config))
          if (!p) return null
          const r = ruleById(p.grant?.rule)
          return { id: p.id, rule: p.grant?.rule, title: r?.title ?? '', text: p.text ?? '', day: p.day ?? null }
        })(),
        grants: activeGrants(events, Date.now()),
        // 观测站开着没有（2026-12-04）：客户端据此决定侧栏那条入口出不出现。
        // 不靠「请求一下 404 再藏」——那会在控制台留一条假错误，也会让人以为坏了。
        webui: { enabled: config.webui?.enabled === true },
        // 2026-11-26（外部反馈「一天最多几版」填 10、重开又回 2）：这一份是设置页的
        // 回填白名单。客户端 `s.config?.X` 读到的每个键都必须在这儿出现——缺一个，
        // 界面就落回硬编码默认值（`?? 2`），用户看到的是「没生效」，下一次整表保存
        // 还可能把默认值写回盘上。加设置项时两边一起加；下面有 guard 测试盯着。
        config: {
          window: config.window,
          windows: config.windows,
          wakesPerDay: config.wakesPerDay,
          daily: config.daily,
          diary: { enabled: config.diary.enabled, visible: config.diary.visible },
          absenceAfterDays: config.absenceAfterDays,
          works: { versionsPerDay: config.works.versionsPerDay, keepVersions: config.works.keepVersions },
          drive: { enabled: config.drive.enabled },
          interest: { enabled: config.interest.enabled },
          dream: { enabled: config.dream.enabled },
          cue: cuePreferences(config.cue),
          memory: { backend: config.memory.backend, selfWake: config.memory.selfWake, echo: config.memory.echo },
          updates: config.updates,
          proactive: config.proactive,
          self: { pronoun: selfPronounOf(config) },
        },
        meta: { root, skippedLines: skipped, configFresh: fresh, configBroken: broken, dateKey: dateKey(), version: normalizeVersion(deps.version) || String(deps.version ?? '') },
        tenancy: (() => {
          const t = deps.tenancy
          if (!t) return null
          return {
            ok: t.tenant?.ok !== false,
            instanceId: String(t.tenant?.instanceId ?? ''),
            why: String(t.tenant?.why ?? ''),
            dataDir: String(t.tenant?.owner?.dataDir ?? t.root ?? root ?? ''),
          }
        })(),
        homes: (() => {
          const h = deps.tenancy?.homes
          if (!h) return null
          return { changed: h.changed === true, from: String(h.from ?? ''), to: String(h.to ?? '') }
        })(),
        home: {
          ...(await homeStatus(root)),
          blocked: deps.tenancy?.home?.blocked === true,
          blockedWhy: deps.tenancy?.home?.blocked === true ? String(deps.tenancy?.home?.why ?? '') : '',
        },
        compat: {
          checked: deps.compat?.checked === true,
          userQuestions: deps.compat?.userQuestions !== false,
        },
        host: (() => {
          const h = deps.install?.host
          if (!h) return null
          return {
            ok: h.ok === true,
            status: String(h.status ?? 'unknown'),
            version: String(h.version ?? ''),
            range: String(h.range ?? ''),
            why: String(h.why ?? ''),
          }
        })(),
        upgrade: (() => {
          const u = deps.install?.upgrade
          if (!u) return null
          return {
            stale: u.stale === true,
            older: u.older === true,
            skipped: u.skipped === true,
            running: String(u.running ?? ''),
            source: String(u.source ?? ''),
            sourcePath: String(u.sourcePath ?? ''),
            profile: String(u.profile ?? ''),
            why: String(u.why ?? ''),
          }
        })(),
      }
      send(res, 200, payload)
    }],

    // 2026-12-04（issue #184，外部报告把 /state 逐项拆开量过）：这三个值只有「状态」页签
    // 里那一块看得见，却一直跟着首屏一起算——页面为它们多等的那部分占了大头，稳定那一项
    // 还是唯一进后台线程的。搬到这儿由页签懒取之后，首屏塌回只算 /state 本身。
    // 客户端另存一份（不并进 state），渲染那侧 `quality ?? s.quality` 两种都认。
    ['/quality', async (req, res) => {
      if (readOnlyDenied(req, res)) return
      const { events } = await readEvents(root)
      const { config } = await loadConfig(root)
      const opts = modelOptions(config, events)
      const m = deriveSelf(events, opts)
      const st = stabilityLazy(events, opts, {
        shown: config?.memory?.beliefsShown,
        budget: config?.memory?.docBudget,
        withBans: m?.persona?.imported !== true,
        sleepKeep: config?.memory?.sleepKeep,
      })
      /** @type {import('./types.js').ObserveQualityPayload} */
      const payload = { stability: { ...st, band: stabilityBand(st) }, consistency: consistency(events), novelty: novelty(events) }
      send(res, 200, payload)
    }],

    ['/events', async (req, res) => {
      if (readOnlyDenied(req, res)) return
      const { events } = await readEvents(root)
      const url = new URL(req.url ?? '/', 'http://x')
      const want = Number(url.searchParams.get('limit') ?? 80)
      const limit = Number.isFinite(want) && want >= 1 ? Math.min(500, Math.floor(want)) : 80
      const type = url.searchParams.get('type')
      const withNoise = url.searchParams.get('noise') === '1'
      const rows = []
      // 只收集所需的最新记录，避免为一页结果分配整份账本的筛选副本。
      for (let i = events.length - 1; i >= 0 && rows.length < limit; i--) {
        const e = events[i]
        if ((!type || e.type === type) && (withNoise || !isNoiseMeta(e))) rows.push(e)
      }
      const c = countEvents(events)
      send(res, 200, { total: c.real, all: c.all, meta: c.meta, noise: c.noise, rows })
    }],

    ['/beliefs', async (req, res) => {
      if (readOnlyDenied(req, res)) return
      const { events } = await readEvents(root)
      const { config } = await loadConfig(root)
      const m = deriveSelf(events, modelOptions(config, events))
      send(res, 200, {
        active: m.beliefs.map((b) => ({ id: b.id, text: b.text, since: b.since, confidence: b.confidence })),
        refuted: m.refuted,
        refusals: m.refusals,
        selfmod: m.selfmodAttempts,
      })
    }],

    ['/diary', async (req, res) => {
      if (readOnlyDenied(req, res)) return
      const { config } = await loadConfig(root)
      if (!config.diary.enabled) return send(res, 200, { enabled: false, visible: false, items: [], note: fillSelf('{S}没在写日记', selfPronounOf(config)) })
      const dates = await listDiary(root)
      if (!config.diary.visible) {
        return send(res, 200, { enabled: true, visible: false, items: [], lockedDates: dates, note: '日记已写，但设置为不可见' })
      }
      const url = new URL(req.url ?? '/', 'http://x')
      const day = url.searchParams.get('day')
      if (day) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !dates.includes(day)) return send(res, 404, { error: '这天没有日记' })
        return send(res, 200, { date: day, text: await readDaily('diaryDir', day, root) })
      }
      const items = []
      for (const d of dates.slice(0, 1)) items.push({ date: d, text: await readDaily('diaryDir', d, root) })
      send(res, 200, { enabled: true, visible: true, dates, items })
    }],

    ['/works', async (req, res) => {
      if (!req.method || req.method === 'GET') {
        const url = new URL(req.url ?? '/', 'http://x')
        const want = Number(url.searchParams.get('limit') ?? 0)
        const limit = Number.isSafeInteger(want) && want > 0 ? Math.min(want, WORK_LIST_MAX) : WORK_LIST_MAX
        const [items, summary] = await Promise.all([listWorks(root, { limit }), worksSummary(root)])
        return send(res, 200, { items, summary, dir: worksDir(root) })
      }
      if (req.method === 'POST') {
        let body = {}
        try { body = JSON.parse((await readBody(req, 20_000)) || '{}') } catch { return send(res, 400, { error: 'body 不是合法 JSON' }) }
        const id = typeof body.id === 'string' ? body.id : ''
        const title = typeof body.title === 'string' ? body.title : ''
        const version = Number(body.version) || 0
        const got = await readWorkText(root, { id, title, version })
        if (!got.ok) return send(res, 404, { error: got.note || '翻不到这件东西' })
        return send(res, 200, { ok: true, id: got.id, title: got.title, state: got.state, version: got.version, versions: got.versions, kind: got.kind || 'text', file: got.file || '', text: got.text })
      }
      return send(res, 405, { error: '只认 GET 与 POST' })
    }],

    ['/works-open', async (req, res) => {
      if (req.method !== 'POST') return send(res, 405, { error: '只认 POST' })
      const made = worksDir(root)
      let dir = made
      try {
        if (!fs.statSync(made).isDirectory()) dir = paths(root).root
      } catch { dir = paths(root).root }
      if (!(await openFolder(dir))) return send(res, 200, { ok: false, error: '这个环境打不开文件夹，路径就在界面上，手动复制一下就行。' })
      return send(res, 200, { ok: true, dir })
    }],

    // 1.3.0（用户 m08550）：原文档案也是「路径写在明面上 + 一颗打开文件夹」。
    ['/archive-open', async (req, res) => {
      if (req.method !== 'POST') return send(res, 405, { error: '只认 POST' })
      const dir = archivePaths(root).dir
      try { fs.mkdirSync(dir, { recursive: true }) } catch { /* 打不开就只报路径 */ }
      if (!(await openFolder(dir))) return send(res, 200, { ok: false, error: '这个环境打不开文件夹，路径就在界面上，手动复制一下就行。' })
      return send(res, 200, { ok: true, dir })
    }],

    // 1.3.0（用户 m08550）：档案管理走旧客户端，不再依赖未启用的 WebUI。
    ['/archive/usage', async (req, res) => {
      if (req.method !== 'GET') return send(res, 405, { error: '只认 GET' })
      const { config } = await loadConfig(root)
      const usage = await archiveUsage(root, config)
      const provider = await archiveProviderInfo(root, config)
      return send(res, 200, { ...usage, provider })
    }],

    // 补当前这间房（2026-12-10，用户 m10251）：开档案之前的那段没进档案，
    // 这是补一次的口子。dryRun 只报「还差几轮」，不写盘；真补要再确认一次。
    ['/archive/backfill-current', async (req, res) => {
      if (req.method !== 'POST') return send(res, 405, { error: '只认 POST' })
      const { config } = await loadConfig(root)
      const provider = await archiveProviderInfo(root, config)
      if (provider.id !== 'native') {
        return send(res, 400, { ok: false, pending: 0, error: '现在用的是外部原文来源，当前房不在本机档案里；这里不补。' })
      }
      let body = {}
      try { body = JSON.parse((await readBody(req, 5000)) || '{}') } catch { return send(res, 400, { ok: false, pending: 0, error: 'body 不是合法 JSON' }) }
      const dry = body.dryRun === true
      if (!dry) {
        if (backfillBusy || runningImportJob()) {
          return send(res, 409, { ok: false, pending: 0, busy: true, error: '已经有一个导入/补写在跑，等它结束再补。' })
        }
        backfillBusy = true
      }
      try {
        const out = await backfillCurrent(root, { dryRun: dry })
        return send(res, out.ok === false ? 409 : 200, out)
      } finally {
        if (!dry) backfillBusy = false
      }
    }],

    // 清空档案库：让用户能「删掉重导」，不必去找隐藏文件夹。
    // 只在 native 档案上开放；外部来源的原文不归这里管，删了也不代表对方删了。
    // 有导入在跑时拒绝，避免边写边删留下半份数据。（2026-12-09，用户 m06145）
    ['/archive/clear', async (req, res) => {
      if (req.method !== 'POST') return send(res, 405, { error: '只认 POST' })
      const { config } = await loadConfig(root)
      const provider = await archiveProviderInfo(root, config)
      if (provider.id !== 'native') {
        return send(res, 400, { ok: false, error: '现在用的是外部原文来源，档案库不在本机；这里不提供清空。' })
      }
      const running = runningImportJob()
      if (running) {
        return send(res, 409, { ok: false, error: '有一个导入任务正在跑；等它完成或先取消，再清空。', job: running })
      }
      const out = await clearArchive(root)
      return send(res, out.ok === false ? 409 : 200, out)
    }],

    ['/archive/candidates', async (req, res) => {
      if (req.method !== 'GET') return send(res, 405, { error: '只认 GET' })
      const url = new URL(req.url ?? '/', 'http://x')
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 50))
      return send(res, 200, await listImportCandidates(root, { limit }))
    }],

    // 旧房检索：给人看的搜索 + 房间表。只读档案，不写帧、不动实时房。
    ['/archive/rooms', async (req, res) => {
      if (req.method !== 'GET') return send(res, 405, { error: '只认 GET' })
      const rooms = await roomTable(root)
      const { config } = await loadConfig(root)
      const frames = rooms.reduce((n, r) => n + (Number(r.frames) || 0), 0)
      return send(res, 200, { ok: true, rooms, total: rooms.length, frames, enabled: config.archive?.enabled === true })
    }],

    ['/archive/search', async (req, res) => {
      if (req.method !== 'GET') return send(res, 405, { error: '只认 GET' })
      const url = new URL(req.url ?? '/', 'http://x')
      const q = String(url.searchParams.get('q') || '').trim().slice(0, 200)
      const sessionId = String(url.searchParams.get('sessionId') || '').trim().slice(0, 200)
      const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit')) || 20))
      const offset = Math.max(0, Math.min(100000, Number(url.searchParams.get('offset')) || 0))
      const result = await searchFrames(root, { query: q, sessionId, limit, offset, maxLimit: 50, expand: false })
      const rooms = await roomTable(root).catch(() => [])
      const byRoom = new Map(rooms.map((r) => /** @type {[string, any]} */ ([r.sessionId, r])))
      const rows = result.rows.map((r) => ({
        id: r.id, ts: r.ts, day: r.day, sessionId: r.sessionId,
        room: byRoom.get(String(r.sessionId || ''))?.name || '',
        roomId: r.sessionId,
        scene: r.scene, speaker: r.speaker, identity: r.identity,
        excerpt: r.excerpt, grade: r.grade, coverage: r.coverage,
        tools: Array.isArray(r.tools) ? r.tools.map((t) => ({ name: t.name, ok: t.ok })) : [],
      }))
      return send(res, 200, {
        ok: true, query: q, total: result.total, limit: result.limit, offset: result.offset,
        rows, roomCounts: result.roomCounts, rooms,
      })
    }],

    ['/archive/room-name', async (req, res) => {
      if (req.method !== 'POST') return send(res, 405, { error: '只认 POST' })
      let body = {}
      try { body = JSON.parse((await readBody(req, 5000)) || '{}') } catch { return send(res, 400, { error: 'body 不是合法 JSON' }) }
      try {
        const saved = await setRoomName(root, body.sessionId, body.name)
        return send(res, 200, saved)
      } catch (e) {
        return send(res, 400, { ok: false, error: String(e?.message || e) })
      }
    }],

    ['/archive/import', async (req, res) => {
      if (req.method === 'GET') {
        const m = String(req.url ?? '').match(/\/archive\/import\/([^/?#]+)/)
        if (!m) return send(res, 400, { ok: false, error: '要带任务号' })
        const id = safeDecode(m[1])
        if (id === null) return send(res, 400, { ok: false, error: '地址编码不对' })
        const job = getImportJob(id)
        return job ? send(res, 200, { ok: true, job }) : send(res, 404, { ok: false, error: '没有这个导入任务' })
      }
      if (req.method !== 'POST') return send(res, 405, { error: '只认 GET 与 POST' })
      const url = new URL(req.url ?? '/', 'http://x')
      if (/\/cancel\/?$/.test(url.pathname)) {
        const m = url.pathname.match(/\/archive\/import\/([^/]+)\/cancel/)
        if (!m) return send(res, 400, { ok: false, error: '要带任务号' })
        const id = safeDecode(m[1])
        if (id === null) return send(res, 400, { ok: false, error: '地址编码不对' })
        const job = cancelImportJob(id)
        return job ? send(res, 200, { ok: true, job }) : send(res, 404, { ok: false, error: '没有这个导入任务' })
      }
      let body
      try { body = JSON.parse(await readBody(req)) } catch { return send(res, 400, { ok: false, error: 'body 不是 JSON' }) }
      // 内置界面的「这一批的来源」下拉要透传；丢了 scene 时这个下拉会静默失效，
      // 导入的旧房仍是 auto 推断（2026-12-09，审计 P2）。
      const out = await startImportJob(root, body?.sessionIds, { scene: body?.scene })
      return send(res, out.ok ? 202 : 400, out)
    }],

    ['/archive/rebuild', async (req, res) => {
      if (req.method !== 'POST') return send(res, 405, { error: '只认 POST' })
      const index = await rebuildIndex(root)
      if (index?.rebuilt === false) {
        return send(res, index.locked ? 409 : 503, {
          ok: false,
          locked: index.locked === true,
          error: index.error || '索引这次没有重建，稍后再试。',
        })
      }
      return send(res, 200, { ok: true, frameCount: index?.frameCount ?? 0, sessions: Object.keys(index?.sessions || {}).length })
    }],

    ['/archive/export/manifest', async (req, res) => {
      if (req.method !== 'GET') return send(res, 405, { error: '只认 GET' })
      return send(res, 200, await archiveExportManifest(root))
    }],

    ['/archive/doctor', async (req, res) => {
      if (req.method !== 'GET' && req.method !== 'POST') return send(res, 405, { error: '只认 GET 与 POST' })
      let repair = false
      if (req.method === 'POST') {
        let body = {}
        try { body = JSON.parse((await readBody(req, 5000)) || '{}') } catch { return send(res, 400, { error: 'body 不是合法 JSON' }) }
        repair = body.repair === true
      }
      return send(res, 200, await archiveDoctor(root, { repair }))
    }],

    ['/archive/migrate', async (req, res) => {
      if (req.method !== 'POST') return send(res, 405, { error: '只认 POST' })
      let body = {}
      try { body = JSON.parse((await readBody(req, 5000)) || '{}') } catch { return send(res, 400, { error: 'body 不是合法 JSON' }) }
      return send(res, 200, await migrateArchive(root, { dryRun: body.dryRun === true }))
    }],

    ['/archive/restore', async (req, res) => {
      if (req.method !== 'POST') return send(res, 405, { error: '只认 POST' })
      let body = {}
      try { body = JSON.parse((await readBody(req, 8000)) || '{}') } catch { return send(res, 400, { error: 'body 不是合法 JSON' }) }
      const targetRoot = String(body.targetRoot || '')
      const sourcePath = String(body.sourcePath || '')
      const manifestPath = body.manifestPath ? String(body.manifestPath) : ''
      if (!targetRoot || !sourcePath) return send(res, 400, { error: '要给出 targetRoot 和 sourcePath' })
      // 词法 resolve 挡不住 junction/symlink 指回数据根；用真实路径再判一次。
      const target = realOfMaybe(targetRoot)
      const live = realOfMaybe(root)
      const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
      if (norm(target) === norm(live) || norm(target).startsWith(norm(live) + sep)) {
        return send(res, 400, { error: '不能还原到数据文件夹里面；请选一个空目录，避免覆盖实时房。' })
      }
      try {
        const r = await restoreArchive(target, { sourcePath, manifestPath, dryRun: body.dryRun === true })
        // restoreArchive 用 ok:false 表示「校验失败/一个文件都没还原」；这里不能把它
        // 包装成 200 ok:true，否则客户端会显示「还原好了：0 条」（2026-12-09，审计 P2）。
        return send(res, r.ok === false ? 400 : 200, r)
      } catch (e) {
        return send(res, 400, { ok: false, error: String(e?.message || e) })
      }
    }],

    ['/archive/export', async (req, res) => {
      if (readOnlyDenied(req, res)) return
      const files = listFrameFiles(root)
      /** @type {any} */
      const out = res
      res.writeHead(200, {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'content-disposition': 'attachment; filename="dsh-fish-archive.jsonl"',
        'cache-control': 'no-store',
      })
      let aborted = false
      for (const file of files) {
        if (aborted || out.destroyed || out.writableEnded) break
        // 2026-12-16（G21-09）：逐个文件用流写、靠 pipe 的背压等 drain。以前用
        // readFileSync + res.write 在事件循环里同步读整份档案，大档案会卡住整个进程，
        // 客户端断开后循环还继续读；这里断开就销毁当前流并提前结束。
        await new Promise((resolve) => {
          const stream = fs.createReadStream(file)
          let settled = false
          const finish = () => {
            if (settled) return
            settled = true
            stream.unpipe(out)
            stream.destroy()
            out.removeListener?.('close', onAbort)
            resolve(undefined)
          }
          const onAbort = () => { aborted = true; finish() }
          out.on?.('close', onAbort)
          // 文件被移走/换掉就跳过这一份，不让整次导出失败。
          stream.on('error', finish)
          stream.on('end', finish)
          stream.on('close', finish)
          stream.pipe(out, { end: false })
        })
      }
      if (!out.destroyed && !res.writableEnded) res.end()
    }],

    ['/work-file', async (req, res) => {
      if (req.method && req.method !== 'GET') return send(res, 405, { error: '只认 GET' })
      const url = new URL(req.url ?? '/', 'http://x')
      const want = String(url.searchParams.get('p') || '')
      const base = resolve(worksDir(root))
      const file = resolve(root, want)
      if (!want || !(file === base || file.startsWith(base + sep))) return send(res, 404, { error: '没有这个文件' })
      // 词法前缀挡不住 links：作品目录里若有一个指向外面的目录联接，前缀仍成立。
      // 所以读之前先解析真实路径，再按真实路径比一次（2026-12-07，审查报告 P0-2）。
      let real = ''
      try {
        real = fs.realpathSync(file)
      } catch {
        return send(res, 404, { error: '没有这个文件' })
      }
      let realBase = base
      try { realBase = fs.realpathSync(base) } catch { /* 作品目录还没建：退回词法路径 */ }
      if (!(real === realBase || real.startsWith(realBase + sep))) return send(res, 404, { error: '没有这个文件' })
      let buf
      try { buf = fs.readFileSync(real) } catch { return send(res, 404, { error: '没有这个文件' }) }
      const ext = String(real.split('.').pop() || '').toLowerCase()
      const head = {
        'content-type': WORK_CONTENT_TYPES[ext] || 'application/octet-stream',
        'content-length': buf.length,
        'cache-control': 'private, max-age=86400',
        // 浏览器不许自己猜类型：一个改了名的文件不该被当成网页或脚本执行。
        'x-content-type-options': 'nosniff',
      }
      // SVG 是同源直出里唯一会「当文档解析」的一种：里面的 <script> 一加载就跑起来了。
      // 用 CSP sandbox 关掉脚本与外部引用，图仍然画得出来（2026-12-07，审查报告 P0-2）。
      if (ext === 'svg') head['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
      res.writeHead(200, head)
      res.end(buf)
    }],

    ['/memory', async (req, res) => {
      if (readOnlyDenied(req, res)) return
      const { config } = await loadConfig(root)
      const { events } = await readEvents(root)
      const model = deriveSelf(events, modelOptions(config, events))
      const doc = await selfDocStatus(root)
      const h = await homeStatus(root)
      const budget = Number(config?.memory?.docBudget ?? 3800)
      const shownCap = shownCount(config?.memory?.beliefsShown ?? BELIEF_SHOWN)
      const pb = personaBudget(model, { budget, withBans: model?.persona?.imported !== true, shown: shownCap, sleepKeep: config?.memory?.sleepKeep })
      const diary = await listDiary(root).catch(() => [])
      const keepCap = keepCount(config?.memory?.sleepKeep)
      const kept = keepCap === null ? model.beliefs.length : Math.min(model.beliefs.length, Math.max(keepCap, shownCap))
      // 2026-11-23（外部报告）：原来这里按**设置**算「眼前几条」——可判断那一段是可选段，
      // 预算紧的时候会被整段挤掉，于是面板说「最显著的 4 条在眼前」，她其实一条也没看到。
      // 现在按装配计划报：那一段没进文档就是 0 条，另给 beliefsKept 让界面改口。
      const laid = pb.beliefs ?? null
      const shown = laid ? laid.lines : 0
      const folded = Math.max(0, model.beliefs.length - shown)
      const lastSleep = events.findLast((e) => e?.type === 'meta' && String(e.text ?? '').startsWith('sleep:'))
      const eventCounts = countEvents(events)
      send(res, 200, {
        selfDoc: { bytes: doc.bytes, chars: pb.used, budget, usedRatio: pb.usedRatio, dropped: pb.dropped, mtime: doc.mtime },
        sections: {
          beliefsShown: shown,
          beliefsFolded: folded,
          beliefsDropped: Math.max(0, model.beliefs.length - kept),
          // 判断那一段这一轮有没有真的进文档（没进时 beliefsShown 恒为 0）。
          beliefsKept: laid ? laid.kept : false,
          // 没进的原因：budget=字数紧被整段省掉 / placed=判断全在某个人名下、摆在别处 /
          // none=她还没有判断。界面按这个改口，别把「摆到别处」说成「字不够」。
          beliefsReason: laid ? laid.reason : 'none',
          beliefsDeclared: laid ? laid.declared : 0,
          beliefsTotal: model.beliefs.length,
          refuted: model.refuted.length,
          refused: model.facts?.refused ?? model.refusals.length,
          narrative: model.narrative ? 1 : 0,
          tensions: model.tensionsTotal ?? model.tensions?.length ?? 0,
          tensionFirst: model.tensions?.[0]
            ? { a: model.tensions[0].a.text, b: model.tensions[0].b.text, sim: model.tensions[0].sim }
            : null,
          solid: model.solidTotal ?? model.solid?.length ?? 0,
          reactions: model.facts?.reactions ?? { accept: 0, insist: 0, hurt: 0, leave: 0, other: 0 },
          hurts: model.facts?.hurts ?? 0,
          refusals: model.refusals.slice(-3).map((r) => ({
            at: r.at, quote: r.quote ?? r.what, act: r.act ?? '', object: r.object ?? '', reaction: r.reaction ?? null,
          })),
          scars: model.scars?.length ?? 0,
          scarsResolved: model.facts?.scarsResolved ?? 0,
          scarFirst: model.scars?.[0]
            ? { at: model.scars[0].at, quote: model.scars[0].quote, reaction: model.scars[0].reaction, conceded: model.scars[0].concedeText ?? null }
            : null,
          voices: model.facts?.voices ?? 0,
          voicesEchoed: model.facts?.voicesEchoed ?? 0,
          voiceLast: model.voices?.length
            ? {
                at: model.voices[model.voices.length - 1].at,
                text: model.voices[model.voices.length - 1].text,
                echoed: Boolean(model.voices[model.voices.length - 1].echoed),
              }
            : null,
          ...stanceSummary(buildStances(model)),
        },
        events: eventCounts.real,
        eventsAll: eventCounts.all,
        diaries: diary.length,
        diariesWritten: diaryDatesWritten(diary, events).length,
        session: { turns: h.turns, roomTurns: h.roomTurns, rotateAfter: Number(config?.chat?.rotateAfter ?? 0), rotatedAt: h.rotatedAt },
        sleep: {
          everyDays: Number(config?.memory?.sleepEveryDays ?? 0),
          last: lastSleep ? String(lastSleep.text).slice(6, 16) : '',
        },
        recall: { days: 30, limit: 5 },
      })
    }],

    ['/health', async (req, res) => {
      if (req.method !== 'GET') return send(res, 405, { error: '只接受 GET' })
      const { config } = await loadConfig(root)
      const { events } = await readEvents(root)
      send(res, 200, examine(events, { growthDays: config?.growthDays }))
    }],

    ['/reports', async (req, res) => {
      if (readOnlyDenied(req, res)) return
      const url = new URL(req.url ?? '/', 'http://x')
      const want = String(url.searchParams.get('date') ?? '').trim()
      const dates = await listReports(root)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(want)) {
        return send(res, 200, { dates, date: null, md: '' })
      }
      const { events } = await readEvents(root)
      const { config } = await loadConfig(root)
      const diary = await readDaily('diaryDir', want, root).catch(() => null)
      const md = buildReport(/** @type {any} */ ({
        dateKey: want,
        selfPronoun: selfPronounOf(config),
        seen: seenOn(events, want),
        events,
        diary,
        diaryVisible: config?.diary?.visible === true,
      }))
      send(res, 200, { dates, date: want, md })
    }],

    ['/templates', async (req, res) => {
      if (readOnlyDenied(req, res)) return
      const { events } = await readEvents(root)
      const fired = firedLog(events)
      send(res, 200, {
        rows: CATALOG.map((t) => ({
          id: t.id,
          stage: t.stage,
          asks: t.asks,
          once: Boolean(t.once),
          everyDays: Number(/** @type {any} */ (t).repeat?.everyDays ?? 0) || null,
          fired: fired.has(t.id),
          count: Number(fired.get(t.id)?.count ?? 0),
          lastAt: fired.get(t.id)?.lastAt ? new Date(fired.get(t.id).lastAt).toISOString() : null,
        })),
      })
    }],
  ]
}
