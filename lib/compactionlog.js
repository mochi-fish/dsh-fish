// @ts-check
/**
 * compactionlog.js —— 她这条会话被宿主压缩时，往事件流留一条能查的账
 *
 * 为什么要有（1.1.4，外部报告 B1 轻量版）：
 *   宿主的自动压缩与 `/compact` 默认就在链上（`@deepseek-ai/dsh-base` 挂了
 *   `dsh-compaction-basic` 与 `dsh-command-compact`），可是**压过没有**这件事
 *   在插件这边完全看不出来——事件流里一条记录都没有，只能去解宿主的会话文件。
 *   于是「她要紧的记忆是不是被折过」这个问题，谁也答不上来。
 *
 * 为什么只记一条账、不贴补丁：
 *   《清单》原文要的是「压缩前自动抽增量补丁、压缩后贴回提示词」。那等于让
 *   系统替她总结一段话塞进她眼前，与「她读到的判断只能是她自己的原话或凭据」
 *   这条底线冲突。这里只写 `meta`——系统账，不进判断、不进身份段，
 *   `her_recall` 也不放行（`lib/recall.js` 的 `SKIP_TYPES` 只认几种白名单 meta）。
 *
 * 数字从哪来：`compaction/summary` 的载荷里有 `shadowedSeqs`（被遮蔽的条数）
 *   与 `shadowedTokenCount`（估算释放的 token）。`compaction/end` 自己没有数量，
 *   所以先在 summary 上记下，等 end 落定（没带 error）再写一条。
 *
 * 幂等：同一次压缩按 `compactionId` 只写一条。本进程用 Set 挡重复投递，
 *   跨重启靠事件流里已有的 `compaction:<id>` 前缀。
 */

import { join } from 'node:path'
import { appendEvent, readEvents, readJson, rootDir } from './store.js'
import { envelopeOf } from './derive.js'
import { loadConfig } from './settings.js'
import { readChannels } from './channels.js'
import { isBridgeSessionId } from './claim.js'
import { logLine } from './log.js'

/** 这条账的文本前缀。`her_recall` 不放行它，只作审计用。 */
export const COMPACTION_MARK = 'compaction:'

/** 未落定的压缩最多记几个：压缩很稀，这个上限只防异常重放撑爆内存。 */
const PENDING_MAX = 64

/**
 * 这条会话是不是她的（自己那间房，或 channels.json 里登记过的群房）。
 * 别人在这台机器上跟别的 agent 说话时也会走到这个监听，不该记进她的账。
 *
 * @param {string} root
 * @param {string} sessionId
 */
async function isHerRoom(root, sessionId) {
  const sid = String(sessionId ?? '').trim()
  if (!sid) return false
  try {
    const saved = await readJson(join(root, 'home.json'), null)
    if (String(saved?.sessionId ?? '') === sid) return true
  } catch {
    /* 读不到就继续看群房 */
  }
  // 桥的会话也是她的一间房（2026-12-07，审查报告 P1-12）：channels.json 只登记
  // 群房/客访房，桥自建的那条不在这里，漏了它等于把她在 QQ 上的压缩全丢掉。
  if (isBridgeSessionId(sid)) return true
  const rooms = await readChannels(root).catch(() => [])
  return rooms.some((room) => String(room?.sessionId ?? '') === sid)
}

/**
 * 一条压缩记录写成一句人话。她读不到，但翻日志的人要看得懂。
 *
 * @param {string} marker
 * @param {{count?: number, tokens?: number, provider?: string, model?: string}} [info]
 */
export function compactionLine(marker, info = {}) {
  const parts = []
  const count = Number(info.count) || 0
  const tokens = Number(info.tokens) || 0
  if (count > 0) parts.push(`收起 ${count} 条历史`)
  if (tokens > 0) parts.push(`估算释放 ${tokens} token`)
  const route = [info.provider, info.model].filter(Boolean).join('/')
  const detail = parts.length ? parts.join('、') : '这一次没留摘要记录（可能是裁剪那一档）'
  return `${String(marker).trimEnd()} 宿主压缩了一次：${detail}${route ? `（${route}）` : ''}`
}

/**
 * 挂上压缩记账。只监听、只写 `meta`，不改任何派生。
 *
 * @param {any} ctx
 * @param {string} [root]
 */
export function registerCompactionLog(ctx, root = rootDir()) {
  /** @type {Map<string, {count: number, tokens: number, provider: string, model: string}>} */
  const pending = new Map()
  /** 本进程已经处理过的：重试投递不再读盘。 */
  const written = new Set()
  /**
   * 正在写的那几个。`compaction/end` 被重投时两条 `settle` 会同时跑，
   * 只靠 `written` 挡不住——它要等读完盘才填。所以在第一个 await 之前就占位。
   */
  const busy = new Set()
  let disposed = false

  /** @param {any} event */
  function remember(event) {
    const compactionId = String(event?.data?.compactionId ?? '').trim()
    if (!compactionId) return
    const seqs = Array.isArray(event?.data?.shadowedSeqs) ? event.data.shadowedSeqs.length : 0
    const tokens = Number(event?.data?.shadowedTokenCount)
    pending.set(compactionId, {
      count: seqs,
      tokens: Number.isFinite(tokens) && tokens > 0 ? Math.round(tokens) : 0,
      provider: String(event?.data?.provider ?? ''),
      model: String(event?.data?.model ?? ''),
    })
    if (pending.size > PENDING_MAX) pending.delete(/** @type {string} */ (pending.keys().next().value))
  }

  /**
   * 把一条压缩落成账。调用方已经同步占好了 `busy`，这里只管写。
   *
   * @param {any} session
   * @param {string} compactionId
   * @param {{count: number, tokens: number, provider: string, model: string}} info
   */
  async function writeOne(session, compactionId, info) {
    const sessionId = String(session?.header?.id ?? '').trim()
    if (!(await isHerRoom(root, sessionId))) {
      written.add(compactionId)
      return
    }
    const { events } = await readEvents(root)
    const marker = `${COMPACTION_MARK}${compactionId}`
    if (events.some((ev) => ev?.type === 'meta' && String(ev?.text ?? '').startsWith(marker))) {
      written.add(compactionId)
      return
    }
    const { config } = await loadConfig(root)
    const stamp = envelopeOf(events, { growthDays: config?.growthDays })
    await appendEvent(
      { type: 'meta', text: compactionLine(marker, info), ...(sessionId ? { sessionId } : {}) },
      { ...stamp, source: 'system' },
      root,
    )
    written.add(compactionId)
  }

  /** 会话事件里有没有这次压缩的 summary（进程重启后 pending 为空时用来区分「只裁剪」与「摘要丢了」）。 */
  function summaryInSession(session, compactionId) {
    try {
      const rows = Array.isArray(session?.log)
        ? session.log
        : typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : null
      if (!Array.isArray(rows)) return false
      return rows.some((ev) => String(ev?.type ?? '') === 'compaction/summary' &&
        String(ev?.data?.compactionId ?? '').trim() === compactionId)
    } catch {
      return false
    }
  }

  /**
   * `compaction/end` 到了：先同步占位，再异步写。
   * 占位必须在第一个 `await` 之前——重投的两条事件是同一个 tick 里分发下来的，
   * 等到读完盘再判断就已经写了两条。
   *
   * @param {any} session
   * @param {any} event
   */
  function settle(session, event) {
    const compactionId = String(event?.data?.compactionId ?? '').trim()
    if (!compactionId) return
    const had = pending.get(compactionId)
    // 失败的那次不记账：`compaction/end` 带 error 说明这一压没落成。
    if (event?.data?.error) return
    if (written.has(compactionId) || busy.has(compactionId)) return
    // 2026-12-18 审计 G07-09：summary 曾出现过但现在没有缓存（进程重启/被上限挤掉），
    // 不能再补一条 0 值假记录——跳过并留日志；只裁剪、从没有 summary 的仍照旧记一笔。
    if (!had && summaryInSession(session, compactionId)) {
      logLine('warn', ['压缩记账：找不到这次压缩的摘要缓存，跳过', compactionId], root)
      return
    }
    const info = had ?? { count: 0, tokens: 0, provider: '', model: '' }
    busy.add(compactionId)
    void writeOne(session, compactionId, info)
      .then(() => { pending.delete(compactionId) })
      .catch((err) => {
        // 2026-12-18 审计 G07-09：失败时保留 pending，下一拍重投还能写出正确数字。
        logLine('warn', ['压缩记账没写进去，摘要先保留等重投', compactionId, String(err?.message ?? err).slice(0, 120)], root)
      })
      .finally(() => busy.delete(compactionId))
  }

  const off = ctx?.on?.('session/event', (/** @type {any} */ session, /** @type {any} */ event) => {
    if (disposed) return
    const type = String(event?.type ?? '')
    if (type === 'compaction/summary') {
      try { remember(event) } catch { /* 记不下就不记，压缩本身不等我们 */ }
      return
    }
    if (type === 'compaction/end') {
      try {
        settle(session, event)
      } catch {
        /* 写不进去只影响这一条账 */
      }
    }
  })

  return {
    dispose: () => {
      disposed = true
      pending.clear()
      off?.()
    },
  }
}
