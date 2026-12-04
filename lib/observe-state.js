// @ts-check
/**
 * observe-state.js —— 观测台状态、认知、日记、作品、记忆与日报只读路由
 *
 * 路由：
 *   /session-pressure · /status · /state · /events · /beliefs · /diary
 *   /works · /works-open · /work-file · /memory · /health · /reports · /templates
 */

import fs from 'node:fs'
import { resolve, sep } from 'node:path'
import { readEvents, paths, readDaily, listDiary, diaryDatesWritten } from './store.js'
import { loadConfig, dateKey } from './settings.js'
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
import { send, readBody } from './observe-http.js'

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

  return [
    // 1.1.4（用户 m04091）：没被认领的会话，设置页拿来做提醒。
    ['/unclaimed', async (req, res) => {
      if (req.method !== 'GET') return send(res, 405, { ok: false })
      return send(res, 200, { ok: true, list: listUnclaimed(root) })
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

    ['/status', async (_req, res) => {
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

    ['/state', async (_req, res) => {
      const { events, skipped } = await readEvents(root)
      const { config, fresh, broken } = await loadConfig(root)
      const m = deriveSelf(events, { growthDays: config.growthDays, owner: config.owner })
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
        quality: (() => {
          const st = stabilityLazy(events, { growthDays: config.growthDays }, {
            shown: config?.memory?.beliefsShown,
            budget: config?.memory?.docBudget,
            withBans: m?.persona?.imported !== true,
            sleepKeep: config?.memory?.sleepKeep,
          })
          return { stability: { ...st, band: stabilityBand(st) }, consistency: consistency(events), novelty: novelty(events) }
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
          cue: { enabled: config.cue.enabled },
          memory: { selfWake: config.memory.selfWake, echo: config.memory.echo },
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

    ['/events', async (req, res) => {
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

    ['/beliefs', async (_req, res) => {
      const { events } = await readEvents(root)
      const { config } = await loadConfig(root)
      const m = deriveSelf(events, { growthDays: config.growthDays, owner: config.owner })
      send(res, 200, {
        active: m.beliefs.map((b) => ({ id: b.id, text: b.text, since: b.since, confidence: b.confidence })),
        refuted: m.refuted,
        refusals: m.refusals,
        selfmod: m.selfmodAttempts,
      })
    }],

    ['/diary', async (req, res) => {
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

    ['/work-file', async (req, res) => {
      if (req.method && req.method !== 'GET') return send(res, 405, { error: '只认 GET' })
      const url = new URL(req.url ?? '/', 'http://x')
      const want = String(url.searchParams.get('p') || '')
      const base = resolve(worksDir(root))
      const file = resolve(root, want)
      if (!want || !(file === base || file.startsWith(base + sep))) return send(res, 404, { error: '没有这个文件' })
      let buf
      try { buf = fs.readFileSync(file) } catch { return send(res, 404, { error: '没有这个文件' }) }
      const ext = String(file.split('.').pop() || '').toLowerCase()
      res.writeHead(200, {
        'content-type': WORK_CONTENT_TYPES[ext] || 'application/octet-stream',
        'content-length': buf.length,
        'cache-control': 'private, max-age=86400',
      })
      res.end(buf)
    }],

    ['/memory', async (_req, res) => {
      const { config } = await loadConfig(root)
      const { events } = await readEvents(root)
      const model = deriveSelf(events, {
        growthDays: config.growthDays,
        owner: config.owner,
        sharedSession: isSharedSession(config, events),
      })
      const doc = await selfDocStatus(root)
      const h = await homeStatus(root)
      const budget = Number(config?.memory?.docBudget ?? 3600)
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
        session: { turns: h.turns, rotateAfter: Number(config?.chat?.rotateAfter ?? 0), rotatedAt: h.rotatedAt },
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

    ['/templates', async (_req, res) => {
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


