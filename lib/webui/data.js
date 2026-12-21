// @ts-check
/**
 * 观测站只读数据层。复用事件派生函数，不修复或改名损坏文件。
 * 总览共享一次事件读取；派生结果按事件引用、配置和 30 秒有效期缓存。
 * 缺失数据返回空结构，配置损坏通过 meta.dataReady 与 broken 标记。
 * 接口及维护说明见 docs/webui.md。
 */

import fs from 'node:fs'
import { join } from 'node:path'
import { readEvents, paths, readDaily, listDiary, diaryDatesWritten } from '../store.js'
import { withoutRejectedHeard } from '../shared.js'
import { editableValues, readConfigView } from './config-view.js'
import { selfPronounOf, fillSelf } from '../selfpronoun.js'
import { deriveSelf } from '../derive.js'
import { deriveStatus } from '../status.js'
import { examine } from '../health.js'
import { countEvents, isNoiseMeta } from '../meta.js'
import { listWorks, worksSummary, worksDir, workDir, WORK_LIST_MAX } from '../works.js'
import { homeStatus } from '../home.js'
import { selfDocStatus } from '../selfdoc.js'
import { personaBudget, BELIEF_SHOWN, shownCount, keepCount, worldBeliefsOf } from '../persona.js'
import { buildStances, stanceSummary } from '../stance.js'
import { avatarFile } from '../avatar.js'

const DAY_MS = 86_400_000
/** 事件列表默认条数。 */
const EVENTS_LIST_DEFAULT = 80
const EVENTS_LIST_MAX = 500
/** 总览最近事件上限。 */
const RECENT_EVENTS = 20
/** 各类搜索结果上限。 */
const SEARCH_MAX = 20
/** 日记搜索扫描最近 30 篇，限制磁盘读取量。 */
const SEARCH_DIARY_FILES = 30
/** 作品列表默认条数。 */
const WORKS_DEFAULT = 20

/** 取事件时间戳：ts 有 ISO 字符串也有毫秒数（两条历史路径都写过）。 */
function tsOf(ev) {
  const raw = ev?.ts
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  const t = Date.parse(String(raw ?? ''))
  return Number.isFinite(t) ? t : 0
}

/** 夹一个整数；非数字回默认。 */
function intIn(v, lo, hi, dflt) {
  const n = Math.round(Number(v))
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt
}

/** 读盘/派生失败一律回退，不把异常交给路由层。 */
async function guard(fn, fallback) {
  try {
    return await fn()
  } catch {
    return fallback
  }
}

function guardSync(fn, fallback) {
  try {
    return fn()
  } catch {
    return fallback
  }
}

/* ------------------------------------------------------------------ *
 * createData
 * ------------------------------------------------------------------ */

/**
 * 建一个只读数据门面。同一个 root 建一次、长期复用即可（不缓存事件，store 层已有缓存）。
 *
 * @param {string} root 数据目录（一般是 ~/.dsh-fish）
 * @param {{ version?: string, mode?: 'ui' | 'full' }} [opts]
 */
export function createData(root, { version = '', mode = 'ui' } = {}) {
  const rootPath = String(root || '')
  const fixedVersion = String(version || '')
  const fixedMode = mode === 'full' ? 'full' : 'ui'

  function pathsNow() {
    return paths(rootPath)
  }

  function rootReady() {
    if (!rootPath) return false
    try {
      return fs.statSync(rootPath).isDirectory()
    } catch {
      return false
    }
  }

  function eventsReady() {
    try {
      return fs.statSync(pathsNow().events).isFile()
    } catch {
      return false
    }
  }

  /** @returns {Promise<{ events: any[], skipped: number }>} */
  async function readEventsSafe() {
    const got = await guard(() => readEvents(rootPath), /** @type {any} */ ({ events: [], skipped: 0 }))
    const events = withoutRejectedHeard(Array.isArray(got?.events) ? got.events : [])
    return { events, skipped: Number(got?.skipped ?? 0) || 0 }
  }

  /**
   * 只读配置并规范化，不触发损坏文件修复或运行时配置缓存。
   *
   * @returns {Promise<{ config: any, fresh: boolean, broken: boolean }>}
   */
  function readConfigSafe() {
    return readConfigView(rootPath)
  }

  function metaOf(dataReady, skipped, config) {
    return {
      version: fixedVersion,
      mode: fixedMode,
      root: rootPath,
      generatedAt: new Date().toISOString(),
      dataReady: dataReady === true,
      skippedLines: Number(skipped) || 0,
      selfPronoun: selfPronounOf(config),
    }
  }

  /* ---------------------------------------------------------------- *
   * overview 的各个块
   * ---------------------------------------------------------------- */

  /**
   * 身份块。和 fish 的 /state 同口径，但只留契约里这几个字段。
   * @param {any[]} events
   * @param {any} config
   * @param {any} [model]
   */
  function identityOf(events, config, model) {
    const m = model ?? guardSync(() => deriveSelf(events, { growthDays: config?.growthDays, owner: config?.owner }), null)
    const counts = countEvents(events)
    let utterance = 0
    let chat = 0
    let revise = 0
    let refusal = 0
    let reunion = 0
    for (const ev of events) {
      const type = String(ev?.type ?? '')
      if (type === 'utterance') {
        utterance += 1
        if (Array.isArray(ev?.flags) && ev.flags.includes('uncommitted')) chat += 1
      } else if (type === 'revise') revise += 1
      else if (type === 'refusal') refusal += 1
      else if (type === 'reunion') reunion += 1
    }
    const stanceCount = m ? guardSync(() => buildStances(m).length, 0) : 0
    const tension = m?.tensions?.[0]
      ? {
          count: Number(m.tensionsTotal ?? m.tensions.length) || 0,
          a: String(m.tensions[0]?.a?.text ?? ''),
          b: String(m.tensions[0]?.b?.text ?? ''),
        }
      : null
    return {
      name: String(m?.name ?? ''),
      day: Number(m?.day ?? 0) || 0,
      growthDays: Number(m?.growthDays ?? 0) || 0,
      stage: Number(m?.stage ?? 0) || 0,
      stageName: String(m?.stageName ?? ''),
      stagePeak: Number(m?.stagePeak ?? m?.stage ?? 0) || 0,
      stageForced: m?.stageForced === true,
      beliefCount: Number(m?.beliefCount ?? 0) || 0,
      stanceCount,
      solidCount: Number(m?.solidTotal ?? m?.solid?.length ?? 0) || 0,
      scarCount: Number(m?.scars?.length ?? m?.scarCount ?? 0) || 0,
      absenceDays: Number(m?.absenceDays ?? 0) || 0,
      tension,
      counts: {
        utterance,
        chat,
        revise,
        refusal,
        reunion,
        total: counts.real,
        all: counts.all,
        meta: counts.meta,
        noise: counts.noise,
      },
    }
  }

  /**
   * 记忆块。逐条照 fish 的 /memory 算，数字口径不许在这里另起一套。
   * @param {any[]} events
   * @param {any} config
   * @param {any} [model]
   */
  async function memoryOf(events, config, model) {
    const m = model ?? guardSync(() => deriveSelf(events, { growthDays: config?.growthDays, owner: config?.owner }), null)
    const [doc, h, dates] = await Promise.all([
      guard(() => selfDocStatus(rootPath), /** @type {any} */ ({ exists: false, bytes: 0, mtime: null })),
      guard(() => homeStatus(rootPath, { readOnly: true }), /** @type {any} */ ({ turns: 0, rotatedAt: null })),
      guard(() => listDiary(rootPath), /** @type {string[]} */ ([])),
    ])
    const budget = Number(config?.memory?.docBudget ?? 3800) || 3800
    const shownCap = shownCount(config?.memory?.beliefsShown ?? BELIEF_SHOWN)
    const pb = m
      ? guardSync(() => personaBudget(m, {
          budget,
          withBans: m?.persona?.imported !== true,
          shown: shownCap,
          sleepKeep: config?.memory?.sleepKeep,
        }), /** @type {any} */ (null))
      : null
    const beliefs = Array.isArray(m?.beliefs) ? m.beliefs : []
    const world = worldBeliefsOf(m).length
    const laid = pb?.beliefs ?? null
    const shown = laid ? Number(laid.lines) || 0 : 0
    const keepCap = keepCount(config?.memory?.sleepKeep)
    const kept = keepCap === null ? beliefs.length : Math.min(beliefs.length, Math.max(keepCap, shownCap))
    const lastSleep = [...events].reverse()
      .find((e) => e?.type === 'meta' && String(e?.text ?? '').startsWith('sleep:'))
    const counts = countEvents(events)
    const stance = m ? guardSync(() => stanceSummary(buildStances(m)), {}) : {}
    const t0 = m?.tensions?.[0]
    const refusalRows = Array.isArray(m?.refusals) ? m.refusals : []
    const scar0 = Array.isArray(m?.scars) ? m.scars[0] : null
    const voice0 = Array.isArray(m?.voices) ? m.voices[m.voices.length - 1] : null
    return {
      selfDoc: {
        bytes: Number(doc?.bytes ?? 0) || 0,
        chars: Number(pb?.used ?? 0) || 0,
        budget,
        usedRatio: Number(pb?.usedRatio ?? 0) || 0,
        dropped: Array.isArray(pb?.dropped) ? pb.dropped : [],
      },
      sections: {
        beliefsShown: shown,
        beliefsFolded: Math.max(0, world - shown),
        beliefsDropped: Math.max(0, world - kept),
        // 判断那一段这一轮有没有真的进文档（没进时 beliefsShown 恒为 0）。
        beliefsKept: laid ? laid.kept === true : false,
        // budget=字数紧被整段省掉 / placed=判断有专门的段落 / none=她还没有判断。
        beliefsReason: laid ? String(laid.reason ?? 'none') : 'none',
        beliefsDeclared: laid ? Number(laid.declared ?? 0) || 0 : 0,
        beliefsTotal: beliefs.length,
        refuted: Array.isArray(m?.refuted) ? m.refuted.length : 0,
        refused: Number(m?.facts?.refused ?? (Array.isArray(m?.refusals) ? m.refusals.length : 0)) || 0,
        narrative: m?.narrative ? 1 : 0,
        tensions: Number(m?.tensionsTotal ?? (Array.isArray(m?.tensions) ? m.tensions.length : 0)) || 0,
        tensionFirst: t0
          ? { a: String(t0?.a?.text ?? ''), b: String(t0?.b?.text ?? ''), sim: Number(t0?.sim ?? 0) || 0 }
          : null,
        solid: Number(m?.solidTotal ?? (Array.isArray(m?.solid) ? m.solid.length : 0)) || 0,
        reactions: m?.facts?.reactions ?? { accept: 0, insist: 0, hurt: 0, leave: 0, other: 0 },
        hurts: Number(m?.facts?.hurts ?? 0) || 0,
        refusals: refusalRows.slice(-3).map((r) => ({
          at: r?.at ?? null,
          quote: String(r?.quote ?? r?.what ?? ''),
          act: String(r?.act ?? ''),
          object: String(r?.object ?? ''),
          reaction: r?.reaction ?? null,
        })),
        scars: Array.isArray(m?.scars) ? m.scars.length : 0,
        scarsResolved: Number(m?.facts?.scarsResolved ?? 0) || 0,
        scarFirst: scar0
          ? {
              at: scar0?.at ?? null,
              quote: String(scar0?.quote ?? ''),
              reaction: scar0?.reaction ?? null,
              conceded: scar0?.concedeText ?? null,
            }
          : null,
        voices: Number(m?.facts?.voices ?? 0) || 0,
        voicesEchoed: Number(m?.facts?.voicesEchoed ?? 0) || 0,
        voiceLast: voice0
          ? { at: voice0?.at ?? null, text: String(voice0?.text ?? ''), echoed: Boolean(voice0?.echoed) }
          : null,
        ...stance,
      },
      events: counts.real,
      eventsAll: counts.all,
      diaries: dates.length,
      diariesWritten: (guardSync(() => diaryDatesWritten(dates, events), /** @type {string[]} */ ([])) || []).length,
      session: {
        turns: Number(h?.turns ?? 0) || 0,
        rotateAfter: Number(config?.chat?.rotateAfter ?? 0) || 0,
        rotatedAt: h?.rotatedAt ?? null,
      },
      sleep: {
        everyDays: Number(config?.memory?.sleepEveryDays ?? 0) || 0,
        last: lastSleep ? String(lastSleep.text).slice(6, 16) : '',
      },
    }
  }

  /**
   * 最近发生：事件倒序取 20 条（纯记账的 meta 不摆，和 fish 的 /events 同口径），
   * 外加最新一篇日记（设置里不可见就不给内容）。
   * @param {any[]} events
   * @param {any} config
   */
  async function recentOf(events, config) {
    /** @type {any[]} */
    const rows = []
    for (let i = events.length - 1; i >= 0 && rows.length < RECENT_EVENTS; i -= 1) {
      const ev = events[i]
      if (!ev || isNoiseMeta(ev)) continue
      /** @type {Record<string, any>} */
      const row = {
        id: String(ev.id ?? ''),
        ts: ev.ts,
        type: String(ev.type ?? ''),
        text: String(ev.text ?? ''),
      }
      if (ev.scene) row.scene = String(ev.scene)
      rows.push(row)
    }
    /** @type {{ date: string, text: string } | null} */
    let diary = null
    if (config?.diary?.enabled === true && config?.diary?.visible === true) {
      const dates = await guard(() => listDiary(rootPath), /** @type {string[]} */ ([]))
      const date = dates[0]
      if (date) {
        const text = await guard(() => readDaily('diaryDir', date, rootPath), null)
        if (typeof text === 'string') diary = { date, text }
      }
    }
    return { events: rows, diary }
  }

  /**
   * 作品。列表来自 listWorks（标题、版本、类型、一句话），mtime 取目录的修改时间，
   * 目录没了就退回它自己的 updatedAt。
   * @param {number | string | null} [limit]
   */
  async function worksOf(limit) {
    const n = Number(limit)
    const capped = Number.isFinite(n) && n > 0 ? intIn(n, 1, WORK_LIST_MAX, WORKS_DEFAULT) : WORKS_DEFAULT
    const [items, summary] = await Promise.all([
      guard(() => listWorks(rootPath, { limit: capped, readOnly: true }), /** @type {any[]} */ ([])),
      guard(() => worksSummary(rootPath, { readOnly: true }), /** @type {any} */ ({ count: 0, wip: 0, first: null, latest: null })),
    ])
    return { items: Array.isArray(items) ? items : [], summary, dir: worksDir(rootPath) }
  }

  /** 作品目录的 mtime（毫秒），退回 updatedAt。 */
  function workMtime(item) {
    const fallback = Number(item?.updatedAt ?? 0) || 0
    try {
      return Math.round(fs.statSync(workDir(rootPath, String(item?.id ?? ''))).mtimeMs)
    } catch {
      return fallback
    }
  }

  async function homeOf() {
    const [h, doc] = await Promise.all([
      guard(() => homeStatus(rootPath, { readOnly: true }), /** @type {any} */ ({ dir: join(rootPath, 'home'), wsId: '', sessionId: '' })),
      guard(() => selfDocStatus(rootPath), /** @type {any} */ ({ exists: false, bytes: 0, mtime: null })),
    ])
    return {
      dir: String(h?.dir ?? join(rootPath, 'home')),
      wsId: String(h?.wsId ?? ''),
      sessionId: String(h?.sessionId ?? ''),
      selfDoc: {
        exists: doc?.exists === true,
        bytes: Number(doc?.bytes ?? 0) || 0,
        mtime: doc?.mtime ?? null,
      },
    }
  }

  function pathsOf() {
    const p = pathsNow()
    return {
      root: p.root,
      events: p.events,
      diary: p.diaryDir,
      home: p.herDir,
      log: join(p.root, 'logs', 'dsh-fish.log'),
    }
  }

  /* ---------------------------------------------------------------- *
   * 派生缓存
   * ---------------------------------------------------------------- */

  /**
   * 事件引用、文件版本及相关配置共同确定缓存键。
   * 有效期限制随时间变化的派生状态；避免多页重复执行判断相似度计算。
   */
  const DERIVE_TTL_MS = 30_000
  /** @type {{ key: string, events: any[], at: number, model: any, identity: any, health: any } | null} */
  let derivedCache = null

  function eventsVersion() {
    try {
      const st = fs.statSync(pathsNow().events)
      return `${st.mtimeMs}:${st.size}`
    } catch {
      return 'missing'
    }
  }

  /** @param {any} config */
  function deriveKeyOf(config) {
    return [
      eventsVersion(),
      config?.growthDays ?? '',
      JSON.stringify(config?.owner ?? {}),
      config?.memory?.docBudget ?? '',
      config?.memory?.beliefsShown ?? '',
      config?.memory?.sleepKeep ?? '',
      config?.chat?.rotateAfter ?? '',
    ].join('|')
  }

  /**
   * @param {any[]} events
   * @param {any} config
   * @returns {{ key: string, events: any[], at: number, model: any, identity: any, health: any }}
   */
  function derivedOf(events, config) {
    const key = deriveKeyOf(config)
    const at = Date.now()
    if (derivedCache && derivedCache.events === events && derivedCache.key === key && at - derivedCache.at < DERIVE_TTL_MS) return derivedCache
    const model = guardSync(() => deriveSelf(events, { growthDays: config?.growthDays, owner: config?.owner }), null)
    const identity = identityOf(events, config, model)
    const health = guardSync(
      () => examine(events, { growthDays: config?.growthDays }),
      examine([], { growthDays: config?.growthDays }),
    )
    derivedCache = { key, events, at, model, identity, health }
    return derivedCache
  }

  /* ---------------------------------------------------------------- *
   * 对外接口
   * ---------------------------------------------------------------- */

  /** 总览：一次读事件流，其余全部在内存里派生。 */
  async function overview() {
    const [{ events, skipped }, cfg] = await Promise.all([readEventsSafe(), readConfigSafe()])
    const config = cfg.config
    const dataReady = rootReady() && eventsReady() && cfg.broken !== true
    // 派生一次就够：identity / health / memory 全挂在同一份 model 上（30 秒缓存）。
    const { model, identity, health } = derivedOf(events, config)
    const status = guardSync(
      () => deriveStatus({ events, config, now: new Date() }),
      deriveStatus({ events: [], config, now: new Date() }),
    )
    const [memory, recent, works, home] = await Promise.all([
      memoryOf(events, config, model),
      recentOf(events, config),
      worksOf(WORKS_DEFAULT),
      homeOf(),
    ])
    return {
      meta: metaOf(dataReady, skipped, config),
      identity,
      status,
      memory,
      health,
      recent,
      works: {
        count: Number(works.summary?.count ?? works.items.length) || 0,
        items: works.items.map((it) => ({
          id: String(it?.id ?? ''),
          title: String(it?.title ?? ''),
          version: Number(it?.version ?? 0) || 0,
          kind: String(it?.kind ?? 'text'),
          mtime: workMtime(it),
        })),
      },
      home,
      paths: pathsOf(),
    }
  }

  /** 状态页用的字段子集（契约：同 overview.identity + counts）。 */
  async function state() {
    const [{ events }, cfg] = await Promise.all([readEventsSafe(), readConfigSafe()])
    return derivedOf(events, cfg.config).identity
  }

  /**
   * 事件流（倒序）。默认 80 条；days 只影响列表，不影响 total/all/meta/noise 的统计口径
   * （和 fish 的 /events 一致）。事件原文原样返回，不改写、不截断。
   *
   * @param {{ days?: number | string | null, limit?: number | string | null, type?: string | null, q?: string | null }} [params]
   */
  async function events({ days, limit, type, q } = {}) {
    const { events: list } = await readEventsSafe()
    const counts = countEvents(list)
    const n = Number(limit)
    const wantLimit = Number.isFinite(n) && n > 0 ? intIn(n, 1, EVENTS_LIST_MAX, EVENTS_LIST_DEFAULT) : EVENTS_LIST_DEFAULT
    const daysNum = Number(days)
    const cutoff = Number.isFinite(daysNum) && daysNum > 0 ? Date.now() - daysNum * DAY_MS : null
    const wantType = String(type ?? '').trim()
    const needle = String(q ?? '').trim().toLowerCase()
    /** @type {any[]} */
    const rows = []
    for (let i = list.length - 1; i >= 0 && rows.length < wantLimit; i -= 1) {
      const ev = list[i]
      if (!ev) continue
      if (isNoiseMeta(ev)) continue
      if (wantType && String(ev.type ?? '') !== wantType) continue
      if (cutoff !== null && tsOf(ev) < cutoff) continue
      if (needle && !String(ev.text ?? '').toLowerCase().includes(needle)) continue
      rows.push(ev)
    }
    return { total: counts.real, all: counts.all, meta: counts.meta, noise: counts.noise, rows }
  }

  /**
   * 日记。两种形态：
   *   - diary()        → { enabled, visible, dates, items:[{date,text}], note? }
   *   - diary('日期')   → { date, text }（这天没有时 text=null 并带 error，不抛）
   *
   * @param {string | null} [day]
   */
  async function diary(day) {
    const cfg = await readConfigSafe()
    const config = cfg.config
    const dcfg = config?.diary ?? {}
    if (dcfg.enabled !== true) {
      return {
        enabled: false,
        visible: false,
        dates: [],
        items: [],
        note: fillSelf('{S}没在写日记', selfPronounOf(config)),
      }
    }
    const dates = await guard(() => listDiary(rootPath), /** @type {string[]} */ ([]))
    if (dcfg.visible !== true) {
      return {
        enabled: true,
        visible: false,
        dates: [],
        items: [],
        lockedDates: dates,
        note: '日记已写，但设置为不可见',
      }
    }
    const want = String(day ?? '').trim()
    if (want) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(want) || !dates.includes(want)) {
        return { enabled: true, visible: true, date: want, text: null, dates, items: [], error: '这天没有日记' }
      }
      const text = await guard(() => readDaily('diaryDir', want, rootPath), null)
      return { enabled: true, visible: true, date: want, text: text ?? '' }
    }
    /** @type {{ date: string, text: string }[]} */
    const items = []
    const first = dates[0]
    if (first) {
      const text = await guard(() => readDaily('diaryDir', first, rootPath), null)
      items.push({ date: first, text: typeof text === 'string' ? text : '' })
    }
    return { enabled: true, visible: true, dates, items }
  }

  /** 判断、被推翻的、拒绝记录、改自己的尝试（fish /beliefs 同口径）。 */
  async function beliefs() {
    const [{ events }, cfg] = await Promise.all([readEventsSafe(), readConfigSafe()])
    const config = cfg.config
    const m = derivedOf(events, config).model
    if (!m) return { active: [], refuted: [], refusals: [], selfmod: [] }
    return {
      active: (Array.isArray(m.beliefs) ? m.beliefs : []).map((b) => ({
        id: String(b?.id ?? ''),
        text: String(b?.text ?? ''),
        since: b?.since ?? null,
        confidence: Number(b?.confidence ?? 0) || 0,
      })),
      refuted: Array.isArray(m.refuted) ? m.refuted : [],
      refusals: Array.isArray(m.refusals) ? m.refusals : [],
      selfmod: Array.isArray(m.selfmodAttempts) ? m.selfmodAttempts : [],
    }
  }

  /** 记忆块（同 overview.memory，另含 sections）。 */
  async function memory() {
    const [{ events }, cfg] = await Promise.all([readEventsSafe(), readConfigSafe()])
    const config = cfg.config
    return memoryOf(events, config, derivedOf(events, config).model)
  }

  /** 体检（examine 原样）。 */
  async function health() {
    const [{ events }, cfg] = await Promise.all([readEventsSafe(), readConfigSafe()])
    return derivedOf(events, cfg.config).health
  }

  /** 作品列表：{ items, summary, dir }，默认 20 条。 */
  async function works(limit) {
    return worksOf(limit)
  }

  /** 屋子（同 overview.home）。 */
  async function home() {
    return homeOf()
  }

  /** 只返回可编辑环境字段，不下发身份、云端地址和凭据。 */
  async function config() {
    const cfg = await readConfigSafe()
    return { config: editableValues(cfg.config), fresh: cfg.fresh === true, broken: cfg.broken === true }
  }

  /**
   * 全站搜一个词：事件、判断、日记、作品各最多 20 条。
   * 日记在设置里不可见时，一条都不给。
   * @param {string} query
   */
  async function search(query) {
    const q = String(query ?? '').trim()
    /** @type {{ q: string, events: any[], beliefs: any[], diary: any[], works: any[] }} */
    const empty = { q, events: [], beliefs: [], diary: [], works: [] }
    if (!q) return empty
    const needle = q.toLowerCase()
    const [{ events }, cfg] = await Promise.all([readEventsSafe(), readConfigSafe()])
    const config = cfg.config

    /** @type {any[]} */
    const hits = []
    for (let i = events.length - 1; i >= 0 && hits.length < SEARCH_MAX; i -= 1) {
      const ev = events[i]
      if (!ev || isNoiseMeta(ev)) continue
      if (!String(ev.text ?? '').toLowerCase().includes(needle)) continue
      hits.push(ev)
    }

    const m = derivedOf(events, config).model
    const beliefHits = (Array.isArray(m?.beliefs) ? m.beliefs : [])
      .filter((b) => String(b?.text ?? '').toLowerCase().includes(needle))
      .slice(0, SEARCH_MAX)
      .map((b) => ({
        id: String(b?.id ?? ''),
        text: String(b?.text ?? ''),
        since: b?.since ?? null,
        confidence: Number(b?.confidence ?? 0) || 0,
      }))

    /** @type {{ date: string, text: string }[]} */
    const diaryHits = []
    if (config?.diary?.enabled === true && config?.diary?.visible === true) {
      const dates = await guard(() => listDiary(rootPath), /** @type {string[]} */ ([]))
      for (const date of dates.slice(0, SEARCH_DIARY_FILES)) {
        if (diaryHits.length >= SEARCH_MAX) break
        const text = await guard(() => readDaily('diaryDir', date, rootPath), null)
        if (typeof text === 'string' && text.toLowerCase().includes(needle)) diaryHits.push({ date, text })
      }
    }

    const allWorks = await worksOf(WORK_LIST_MAX)
    const workHits = allWorks.items
      .filter((it) => String(it?.title ?? '').toLowerCase().includes(needle)
        || String(it?.line ?? '').toLowerCase().includes(needle))
      .slice(0, SEARCH_MAX)

    return { q, events: hits, beliefs: beliefHits, diary: diaryHits, works: workHits }
  }

  /** 头像文件：有 → {file}，没有 → null（路由层据此回 404）。 */
  function avatar() {
    const file = guardSync(() => avatarFile(rootPath), null)
    return file ? { file } : null
  }

  return { overview, state, events, diary, beliefs, memory, health, works, home, config, search, avatar }
}
