// @ts-check
/**
 * hearin.js —— 桥接侧洗净原话的总线入口（`dsh-fish/heard`）
 *
 * 边界（全部 fail-closed，永不向外抛异常）：
 *   1. 只收 `who.id === 'owner'`、`scene` 为 `'private' | 'group'`、且 `rpcId` 形如 `sys-im-<ch>-<n>[-<n>]-a`；
 *   2. 必须在 `session/event` 上亲眼见过同一个 `rpcId` 的 `user/message` 落进她的主会话（未到最多等 15 分钟）；
 *   3. `requireShared !== false` 时，必须已开启或已锁存 `privacy.sharedSession`，否则拒写 `not-shared`；
 *   4. 独立计数与去重存 `~/.dsh-fish/hear-in.json`（不改书房 `hearTurn` 的尺子），按 `root` 串行排队；
 *   5. 不碰 `turns`、`talk-recent`、`seen:`、`utterance` 与 `fish:wake`。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { appendEvent, paths, readEvents, readJson, rootDir, writeAtomic } from './store.js'
import { movedTo } from './locate.js'
import { loadConfig } from './settings.js'
import { looksLikeSystemHeard, normalizeHeardRoom, normalizeHeardVia } from './schema.js'
import { HEAR_EVERY, pickHearSentence } from './hear.js'
import { sanitizeForeign } from './guard.js'
import { envelopeOf, gateStageOf } from './derive.js'
import { refreshSelfDoc } from './selfdoc.js'
import { inBridgeDir, inHerHome, isBridgeSessionId, isRetiredSession } from './claim.js'
import { isHerSessionId } from './restrict.js'
import { isSharedSession, noteScene, sharedNow } from './shared.js'
import { rootKeyForCompare } from './rootkey.js'
import { trimmedSessionId } from './sid.js'

export const IM_OWNER_RPC_RE = /^sys-im-[a-z0-9]+-\d+(?:-\d+)?-a$/
export const HEAR_IN_FILE = 'hear-in.json'
export const HEAR_IN_SEEN_MAX = 500
export const DELIVERED_RPC_MAX = 2000
export const DEFAULT_DELIVERY_TIMEOUT_MS = 15 * 60_000

/** @type {Map<string, Map<string, { sessionId: string, at: number }>>} */
const deliveredByRoot = new Map()

/** @type {Map<string, Map<string, Set<(rec: { sessionId: string, at: number } | null) => void>>>} */
const waitersByRoot = new Map()

/** @type {Map<string, Promise<any>>} */
const queuesByRoot = new Map()

/** @type {Map<string, { writeSeq: number, drySeq: number, seenWriteIds: string[], seenDryIds: string[], updatedAt: string }>} */
const memStateByRoot = new Map()

/**
 * 上一次写入时「藏不藏」判成什么。只有翻转时才重写身份文档——`hideOnlyInGroup` 打开后
 * 群聊轮与私聊轮会来回翻，每写一条就重写一次太浪费（那是全量派生），翻转才值得。
 * 进程内状态，重启后第一次一定重写（`undefined !== true|false`）。
 */
let lastHeardDecision

function normRootKey(root) {
  // 旧行为无条件小写（G01-07 / G30-10 修复前先保留），统一走 rootkey 入口
  return rootKeyForCompare(paths(root).root ?? root ?? '', { foldCase: 'always' })
}

function normSessionId(sid) {
  return trimmedSessionId(sid)
}

function sameSession(a, b) {
  const na = normSessionId(a)
  const nb = normSessionId(b)
  return Boolean(na && nb && na === nb)
}

/**
 * 判断 `session/event` 里的会话是不是她的主会话（或已认领的桥会话）。
 * 有 `home.json` 时严格核对会话 id；单测未建 `home.json` 时按 `cwd`（若提供了 `cwd`）把关。
 */
function isHerMainSessionSync(root, sessionId, cwd = '') {
  const sid = String(sessionId ?? '').trim()
  if (!sid) return false
  // 2026-12-16（G20-16）：「重开一局」后 retired 里的旧会话不再是她的房间；
  // 之前这里不看 retired，旧桥消息仍会被当成递进了主会话。
  if (isRetiredSession(sid)) return false
  const p = paths(root)
  let home = null
  try {
    const raw = readFileSync(join(p.root, 'home.json'), 'utf8')
    home = raw ? JSON.parse(raw) : null
  } catch {
    home = null
  }
  const mainId = String(home?.sessionId ?? '').trim()
  if (mainId) {
    if (sameSession(sid, mainId)) return true
    if (home?.rotatedTo && sameSession(sid, home.rotatedTo)) return true
    if (home?.rotatedFrom && sameSession(sid, home.rotatedFrom)) return true
    if (isBridgeSessionId(sid)) return true
    if (isHerSessionId(sid, p.herDir)) return true
    return false
  }
  if (isBridgeSessionId(sid) || isHerSessionId(sid, p.herDir)) return true
  const dir = String(cwd ?? '').trim()
  if (dir) {
    return inHerHome(dir, p.herDir) || inBridgeDir(dir)
  }
  // 2026-12-16（G20-16）：认会话 id、不认 cwd。没有 home.json、没有 mainId、也没给
  // cwd 时无从证明它是她的会话，必须 fail-closed，不能放任意会话的 rpcId 进来。
  return false
}

/**
 * 在 `session/event` 收到 `user/message` 时登记已落进主会话的 `-a` 消息 `rpcId`。
 * 幂等：同一个 `(root, rpcId)` 多次调用只保留第一次落地的会话并唤醒挂起等待者。
 *
 * @param {string} root
 * @param {{ rpcId?: unknown, sessionId?: unknown, cwd?: unknown, at?: number }} info
 * @returns {boolean}
 */
export function noteImOwnerDelivery(root, info = {}) {
  const rpcId = typeof info?.rpcId === 'string' ? info.rpcId.trim() : ''
  const sessionId = typeof info?.sessionId === 'string' ? info.sessionId.trim() : ''
  if (!rpcId || !sessionId || !IM_OWNER_RPC_RE.test(rpcId)) return false
  const cwd = typeof info?.cwd === 'string' ? info.cwd : ''
  if (!isHerMainSessionSync(root, sessionId, cwd)) return false

  const rk = normRootKey(root)
  let book = deliveredByRoot.get(rk)
  if (!book) {
    book = new Map()
    deliveredByRoot.set(rk, book)
  }
  let rec = book.get(rpcId)
  if (!rec) {
    rec = { sessionId, at: Number(info?.at) || Date.now() }
    book.set(rpcId, rec)
    while (book.size > DELIVERED_RPC_MAX) {
      const oldest = book.keys().next()
      if (oldest.done) break
      book.delete(oldest.value)
    }
  }
  const wmap = waitersByRoot.get(rk)
  const set = wmap?.get(rpcId)
  if (set && set.size > 0) {
    wmap?.delete(rpcId)
    for (const fn of [...set]) {
      try { fn(rec) } catch { /* ignore */ }
    }
  }
  return true
}

// QQ 桥递进来的私聊长什么样（只认这几种整行；桥那边的写法见 fish-bridge 的 qqPlainMessages 与 wrapUserMessage）
const QQ_PRIVATE_HEAD_RE = /^（QQ 私聊 · [^\n]{1,80} · qq:private:(\d{1,20})）$/
const QQ_SAID_HEAD_RE = /^\d{2}:\d{2} [^（\n]{1,40}（QQ (\d{1,20})）私聊你(?:，这条编号 [^\s：，]{1,40})?：$/
// 抬头和别的聊天的来处：同一轮里只要混进一行，就分不清哪句是谁说的
const QQ_OTHER_HEAD_RE = /^\d{2}:\d{2} [^\n]{1,80}：$|^（[^\n]* · [a-z][a-z0-9]*:[^\s）]+）$/
// 行首只许空格，不许换行：`\s*` 会一行行往下吃，信封里空几万行就卡住她好几秒
const QQ_CARRIED_RE = /\[引用\]|\[合并转发|^[^\S\n\r\u2028\u2029]*(?:引用了(?: [^\n]{1,80} 的话|一句)：|一段合并转发)/m

/**
 * 正文里一封一封的信封，和信封外面剩下的字。
 *
 * 认的就是 `<user_message …>…</user_message>`，不用正则写是因为缺了收尾的时候，正则会从每个开头
 * 重新找到底：他贴来十万字的 `<user_message `，她得停半秒。这里找不到收尾就到此为止，
 * 后面的开头照样不会有。
 * @param {string} text
 */
function qqEnvelopes(text) {
  const [open, close] = ['<user_message', '</user_message>']
  const found = []
  let outside = ''
  let kept = 0
  for (let at = text.indexOf(open); at >= 0; at = text.indexOf(open, at)) {
    const attrsAt = at + open.length
    if (/^\w/.test(text.charAt(attrsAt))) {
      at = attrsAt
      continue
    }
    const bodyAt = text.indexOf('>', attrsAt) + 1
    const end = bodyAt ? text.indexOf(close, bodyAt) : -1
    if (end < 0) break
    found.push({ attrs: text.slice(attrsAt, bodyAt - 1), body: text.slice(bodyAt, end) })
    outside += text.slice(kept, at)
    kept = at = end + close.length
  }
  return { found, outside: outside + text.slice(kept) }
}

/**
 * 主人在 QQ 私聊里自己打的字（2026-12-30）。只给「他改口」用，见 turns.js。
 *
 * 调用方先用 `noteImOwnerDelivery` 确认记号是 `-a`、会话是她的；这里再看正文：
 * 来处那一行是 QQ 私聊，每条消息的抬头（或信封）上都是同一个号，才把下面缩进的原话取出来。
 * 桥自己加的话不缩进，不取。引用和转发里有别人的字，又看不出到哪一行为止，整轮不取。
 * 有一样对不上就返回 null：少认一次，他再说一遍就行；认错一次，她会一直叫错。
 *
 * @param {unknown} text
 * @returns {{ id: string, words: string } | null}
 */
export function ownerWordsInQQPrivate(text) {
  const [head, ...lines] = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const id = QQ_PRIVATE_HEAD_RE.exec(head)?.[1]
  if (!id) return null
  /** @type {string[]} */
  const own = []
  const { found, outside } = qqEnvelopes(lines.join('\n'))
  if (found.length) {
    for (const { attrs, body } of found) {
      if (/\bqq="([^"]*)"/.exec(attrs)?.[1] !== id) return null
      own.push(body)
    }
    if (outside.split('\n').some((line) => QQ_OTHER_HEAD_RE.test(line))) return null
  } else {
    let mine = false
    for (const line of lines) {
      if (line.startsWith('\u3000\u3000')) {
        if (mine) own.push(line.slice(2))
        continue
      }
      mine = QQ_SAID_HEAD_RE.exec(line)?.[1] === id
      if (!mine && QQ_OTHER_HEAD_RE.test(line)) return null
    }
  }
  const words = own.join('\n').trim()
  return words && !QQ_CARRIED_RE.test(words) ? { id, words } : null
}

/** 测试辅助：清理某个 `root`（或全部）的内存送达记录与状态。 */
export function resetHeardBusState(root) {
  if (root === undefined) {
    for (const [, wmap] of waitersByRoot) {
      for (const [, set] of wmap) {
        for (const fn of [...set]) {
          try { fn(null) } catch { /* ignore */ }
        }
      }
    }
    deliveredByRoot.clear()
    waitersByRoot.clear()
    queuesByRoot.clear()
    memStateByRoot.clear()
    return
  }
  const rk = normRootKey(root)
  const wmap = waitersByRoot.get(rk)
  if (wmap) {
    for (const [, set] of wmap) {
      for (const fn of [...set]) {
        try { fn(null) } catch { /* ignore */ }
      }
    }
    waitersByRoot.delete(rk)
  }
  deliveredByRoot.delete(rk)
  queuesByRoot.delete(rk)
  memStateByRoot.delete(rk)
}

function enqueueRoot(root, fn) {
  const rk = normRootKey(root)
  const prev = queuesByRoot.get(rk) ?? Promise.resolve()
  const run = prev.then(fn, fn)
  const settled = run.then(() => undefined, () => undefined)
  queuesByRoot.set(rk, settled)
  return run
}

function pushBounded(list, item, max = HEAR_IN_SEEN_MAX) {
  if (!list.includes(item)) list.push(item)
  if (list.length > max) list.splice(0, list.length - max)
}

function normalizeHearInState(raw) {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const cleanIds = (arr) =>
    (Array.isArray(arr) ? arr : [])
      .filter((x) => typeof x === 'string' && x.length > 0 && x.length <= 160)
      .slice(-HEAR_IN_SEEN_MAX)
  const writeSeq = Number.isSafeInteger(obj.writeSeq) && obj.writeSeq >= 0 ? obj.writeSeq : 0
  const drySeq = Number.isSafeInteger(obj.drySeq) && obj.drySeq >= 0 ? obj.drySeq : 0
  return {
    writeSeq,
    drySeq,
    seenWriteIds: cleanIds(obj.seenWriteIds),
    seenDryIds: cleanIds(obj.seenDryIds),
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
  }
}

export function hearInPath(root = rootDir()) {
  return join(paths(root).root, HEAR_IN_FILE)
}

export async function readHearInState(root = rootDir()) {
  const rk = normRootKey(root)
  const disk = await readJson(hearInPath(root), null).catch(() => null)
  if (disk && typeof disk === 'object') {
    const norm = normalizeHearInState(disk)
    memStateByRoot.set(rk, norm)
    return norm
  }
  const cached = memStateByRoot.get(rk)
  return cached ? normalizeHearInState(cached) : normalizeHearInState(null)
}

async function saveHearInState(root, state) {
  const rk = normRootKey(root)
  const norm = normalizeHearInState(state)
  memStateByRoot.set(rk, norm)
  await writeAtomic(hearInPath(root), JSON.stringify(norm, null, 2) + '\n')
}

function dedupKeyOf(rpcId, batchIndex) {
  if (batchIndex === undefined) return { ok: true, key: rpcId }
  if (Number.isSafeInteger(batchIndex) && batchIndex >= 0 && batchIndex <= 64) {
    return { ok: true, key: `${rpcId}#${batchIndex}` }
  }
  return { ok: false, key: '' }
}

/**
 * 注册 `dsh-fish/heard` 总线入口（及配套的 `session/event` 送达记录）。
 *
 * @param {any} ctx
 * @param {{
 *   root?: string,
 *   tenant?: (() => any) | any,
 *   requireClaimed?: boolean,
 *   waitBoot?: (() => Promise<any>) | null,
 *   deliveryTimeoutMs?: number,
 *   log?: (...a: any[]) => void,
 * }} [deps]
 */
export function registerHeardBus(ctx, deps = {}) {
  const root = deps.root ?? rootDir()
  const rk = normRootKey(root)
  const requireClaimed = deps.requireClaimed === true
  const tenantNow = typeof deps.tenant === 'function' ? deps.tenant : () => deps.tenant ?? null
  const defaultTimeout =
    Number.isFinite(Number(deps.deliveryTimeoutMs)) && Number(deps.deliveryTimeoutMs) >= 0
      ? Number(deps.deliveryTimeoutMs)
      : DEFAULT_DELIVERY_TIMEOUT_MS

  let disposed = false
  /** @type {Set<() => void>} */
  const localCancels = new Set()

  const isWritable = () => {
    if (movedTo(root)) return false
    let t = null
    try { t = tenantNow() } catch { t = null }
    if (t && t.ok === false) return false
    if (requireClaimed && !t?.instanceId) return false
    return true
  }

  const waitDelivery = (rpcId, wantSession, timeoutMs) => {
    const existing = deliveredByRoot.get(rk)?.get(rpcId) ?? null
    if (existing) {
      if (wantSession && !sameSession(existing.sessionId, wantSession)) return Promise.resolve(null)
      return Promise.resolve(existing)
    }
    if (disposed || timeoutMs <= 0) return Promise.resolve(null)
    return new Promise((resolve) => {
      let settled = false
      /** @type {any} */
      let timer = null
      const finish = (rec) => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        localCancels.delete(cancel)
        const wmap = waitersByRoot.get(rk)
        const set = wmap?.get(rpcId)
        if (set) {
          set.delete(onArrive)
          if (set.size === 0) wmap?.delete(rpcId)
        }
        if (!rec) {
          resolve(null)
          return
        }
        if (wantSession && !sameSession(rec.sessionId, wantSession)) {
          resolve(null)
          return
        }
        resolve(rec)
      }
      const onArrive = (rec) => finish(rec)
      const cancel = () => finish(null)
      localCancels.add(cancel)

      let wmap = waitersByRoot.get(rk)
      if (!wmap) {
        wmap = new Map()
        waitersByRoot.set(rk, wmap)
      }
      let set = wmap.get(rpcId)
      if (!set) {
        set = new Set()
        wmap.set(rpcId, set)
      }
      set.add(onArrive)

      timer = setTimeout(() => finish(null), timeoutMs)
      if (timeoutMs > 5_000) timer.unref?.()
    })
  }

  const offSession = ctx?.on?.('session/event', (session, event) => {
    try {
      if (disposed) return
      if (String(event?.type ?? '') !== 'user/message') return
      const sessionId = String(session?.header?.id ?? session?.id ?? '')
      if (!sessionId) return
      const cwd = String(session?.header?.cwd ?? session?.cwd ?? '')
      const rpcId = event?.data?.source?.rpcId
      noteImOwnerDelivery(root, { rpcId, sessionId, cwd })
    } catch {
      /* 观察失败绝不抛给宿主 */
    }
  })

  const handleHeard = async (payload) => {
    try {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return { written: false, why: 'bad-payload', id: null }
      }
      const who = payload.who
      if (!who || typeof who !== 'object' || Array.isArray(who) || who.id !== 'owner') {
        return { written: false, why: 'bad-who', id: null }
      }
      const scene = payload.scene
      if (scene !== 'private' && scene !== 'group') {
        return { written: false, why: 'bad-scene', id: null }
      }
      const rpcId = typeof payload.rpcId === 'string' ? payload.rpcId : ''
      if (!IM_OWNER_RPC_RE.test(rpcId)) {
        return { written: false, why: 'bad-rpc-id', id: null }
      }
      const dedup = dedupKeyOf(rpcId, payload.batchIndex)
      if (!dedup.ok) {
        return { written: false, why: 'bad-batch-index', id: null }
      }
      let via = 'qq'
      if (payload.via !== undefined && payload.via !== null && payload.via !== '') {
        try {
          via = normalizeHeardVia(payload.via) || 'qq'
        } catch {
          return { written: false, why: 'bad-via', id: null }
        }
      }
      let room = ''
      if (payload.room !== undefined && payload.room !== null && payload.room !== '') {
        try {
          room = normalizeHeardRoom(payload.room)
        } catch {
          return { written: false, why: 'bad-room', id: null }
        }
      }
      if (payload.sessionId !== undefined && payload.sessionId !== null && typeof payload.sessionId !== 'string') {
        return { written: false, why: 'bad-session', id: null }
      }
      const wantSession = typeof payload.sessionId === 'string' ? payload.sessionId.trim() : ''

      if (typeof deps.waitBoot === 'function') {
        try { await deps.waitBoot() } catch { /* ignore */ }
      }
      if (disposed) {
        return { written: false, why: 'not-delivered', id: null }
      }

      // 先关读才能写：未开共用会话档且未锁存时，不必傻等 15 分钟送达，直接拒回 not-shared
      if (payload.requireShared !== false) {
        const [{ config: preCfg }, { events: preEvs }] = await Promise.all([
          loadConfig(root).catch(() => ({ config: null })),
          readEvents(root).catch(() => ({ events: [] })),
        ])
        if (!isSharedSession(preCfg, preEvs)) {
          return { written: false, why: 'not-shared', id: null }
        }
      }

      const delivered = await waitDelivery(rpcId, wantSession, defaultTimeout)
      if (!delivered || disposed) {
        return { written: false, why: 'not-delivered', id: null }
      }

      return await enqueueRoot(root, async () => {
        try {
          const [{ config }, { events }] = await Promise.all([
            loadConfig(root).catch(() => ({ config: null })),
            readEvents(root).catch(() => ({ events: [] })),
          ])
          const wasShared = isSharedSession(config, events)
          if (payload.requireShared !== false && !wasShared) {
            return { written: false, why: 'not-shared', id: null }
          }

          const state = await readHearInState(root)
          const isDry = payload.dry === true
          if (isDry) {
            if (state.seenDryIds.includes(dedup.key)) {
              return { written: false, wouldWrite: false, why: 'duplicate', id: null }
            }
          } else if (state.seenWriteIds.includes(dedup.key)) {
            return { written: false, why: 'duplicate', id: null }
          }

          const every = Math.trunc(Number(config?.memory?.hearEvery ?? HEAR_EVERY))
          if (!(every > 0)) {
            return isDry
              ? { written: false, wouldWrite: false, why: 'disabled', id: null }
              : { written: false, why: 'disabled', id: null }
          }

          const rawText = typeof payload.text === 'string' ? payload.text : ''
          // 桥递进来的是外面世界的原话，跟 B 站评论走同一道门槛（2026-12-05，AGENTS §3：
          // 任何新输入口都必须过 guard.js）。只删冒充系统消息、试图改掉她是谁的那几行；
          // 「以后回话别超过三行」这种明确要求不在名单里，照原样留着。
          // 清洗器会补一句「这段里有 N 行没能读懂」——那是给她看的旁白，不是他说的话，
          // 挑句子之前必须摘掉，否则整条都是越狱句时这句旁白会被当成他的原话记下来。
          const { text: foreign } = sanitizeForeign(rawText)
          const cleaned = foreign.replace(/（这段里有\s*\d+\s*行没能读懂，跳过了。）\s*$/, '').trim()
          const picked = pickHearSentence(cleaned)
          if (!picked || looksLikeSystemHeard(picked)) {
            return isDry
              ? { written: false, wouldWrite: false, why: 'no-sentence', id: null }
              : { written: false, why: 'no-sentence', id: null }
          }

          if (isDry) {
            state.drySeq += 1
            pushBounded(state.seenDryIds, dedup.key)
            state.updatedAt = new Date().toISOString()
            const wouldWrite = state.drySeq % every === 0
            if (isWritable()) {
              await saveHearInState(root, state).catch(() => {})
            } else {
              memStateByRoot.set(rk, normalizeHearInState(state))
            }
            return {
              written: false,
              wouldWrite,
              why: wouldWrite ? 'dry-would-write' : 'dry-skip-every',
              id: null,
            }
          }

          if (!isWritable()) {
            return { written: false, why: 'not-writable', id: null }
          }

          // 2026-12-18（审计 G20-01）：场次记在真正投递、且可写之后，用最终解析出的
          // 会话 id（wantSession 可能补上 delivered.sessionId）。以前在 loadConfig 前
          // 就用 payload.sessionId 记，既可能记成空会话，也可能给已被拒绝的消息留场次。
          const sid = wantSession || delivered.sessionId || ''
          noteScene(sid, scene)
          state.writeSeq += 1
          pushBounded(state.seenWriteIds, dedup.key)
          state.updatedAt = new Date().toISOString()
          if (state.writeSeq % every !== 0) {
            await saveHearInState(root, state)
            return { written: false, why: 'skip-every', id: null }
          }

          const { day, stage } = envelopeOf(events, {
            growthDays: config?.growthDays,
            gateStage: gateStageOf(root),
          })
          const ev = await appendEvent(
            {
              type: 'heard',
              text: picked,
              scene,
              who: { id: 'owner' },
              via: via || 'qq',
              ...(room ? { room } : {}),
              ...(sid ? { sessionId: sid } : {}),
            },
            { day, stage, source: 'system' },
            root,
          )
          await saveHearInState(root, state)
          // 判定翻转时才重写身份文档（2026-12-04，用户 m01166）：以前只要「第一次从单机变成藏」写一次就够，
          // 现在 `hideOnlyInGroup` 打开后群聊轮与私聊轮会来回翻，盘上那份文档必须跟着翻——
          // 不翻的话她手里留着上一轮的说法，私聊轮还照旧说「别提」。
          const nowHidden = sharedNow(config, events, scene)
          if (!wasShared || nowHidden !== lastHeardDecision) {
            lastHeardDecision = nowHidden
            await refreshSelfDoc(root).catch(() => {})
          }
          return { written: true, why: 'written', id: ev.id }
        } catch (err) {
          deps.log?.('[dsh-fish] heard 总线写入失败', err?.message ?? err)
          return { written: false, why: 'failed', id: null }
        }
      })
    } catch {
      return { written: false, why: 'failed', id: null }
    }
  }

  const offHeard = ctx?.on?.('dsh-fish/heard', handleHeard)

  const dispose = () => {
    if (disposed) return
    disposed = true
    for (const cancel of [...localCancels]) {
      try { cancel() } catch { /* ignore */ }
    }
    localCancels.clear()
    try { if (typeof offSession === 'function') offSession() } catch { /* ignore */ }
    try { if (typeof offHeard === 'function') offHeard() } catch { /* ignore */ }
  }

  return dispose
}
