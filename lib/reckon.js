// @ts-check
/**
 * reckon.js —— 旧判断对账卡（2026-12-13，WASP 报告）
 *
 * 报告里那条实验是：三个月前写下的判断，后来被现实推翻/修正，再让她读。
 * 这里只负责在桌上摆**一条**，不新增工具、不改判断：
 *   · 改过口的：用她后来那句（active）带出更早那句原话，说明是「改过」还是「推翻」；
 *   · 很久没提的：用她当时那句原话，说明是多久前写下的。
 *
 * 四条边界：
 *   1. 只引原话，不总结、不评价，也不说「你应该重新想想」。
 *   2. 一次只摆一条；同一条七天内不重复摆（meta `reckon:<id>`）。
 *   3. 只读 active 判断——梦不是判断，旧话里指向梦的条目会被跳过。
 *   4. 选取是纯函数，不落盘；冷却由调用方写 meta。
 */

import { clipText, stripProactive } from './clip.js'
import { localDaysAgo, tsMs } from './schema.js'

/** 同一条判断两次上桌之间至少隔这么多天。 */
export const RECKON_COOLDOWN_DAYS = 7
/** 改过口的判断，至少过这么多天才摆——刚改完就摆等于催她复盘。 */
export const RECKON_CHANGE_MIN_DAYS = 21
/** 很久没提的门槛。 */
export const RECKON_STALE_DAYS = 90
/** 一行原话最多多少字。 */
export const RECKON_TEXT_MAX = 70

const DAY = 86_400_000

function agoText(at, now) {
  const days = localDaysAgo(at, now)
  if (days <= 0) return '今天'
  if (days === 1) return '昨天'
  return `${days} 天前`
}

function oneLine(text, max = RECKON_TEXT_MAX) {
  const t = String(text ?? '').trim().replace(/\s*\n+\s*/g, ' ')
  return clipText(t, max)
}

/** 最近七天内摆过的判断 id。 */
function recentlyReckoned(events, now) {
  const out = new Set()
  for (const e of events ?? []) {
    if (e?.type !== 'meta') continue
    const text = String(e.text ?? '')
    if (!text.startsWith('reckon:')) continue
    const at = tsMs(e)
    if (!Number.isFinite(at) || at <= 0) continue
    if (now - at >= RECKON_COOLDOWN_DAYS * DAY) continue
    const id = text.slice('reckon:'.length).split(':')[0]
    if (id) out.add(id)
  }
  return out
}

/**
 * 挑一条可以摆到桌上的旧判断。
 *
 * @param {object} o
 * @param {object[]} [o.events] 全量事件（用来回查旧原话与冷却）
 * @param {{beliefs?:object[]}|null} [o.model] deriveSelf 的结果
 * @param {number} [o.now]
 * @returns {{id:string, kind:'change'|'stale', text:string, since:number}|null}
 */
export function pickReckon({ events = [], model = null, now = Date.now() } = {}) {
  const beliefs = Array.isArray(model?.beliefs) ? model.beliefs : []
  if (!beliefs.length) return null
  const at0 = Number(now)
  if (!Number.isFinite(at0)) return null
  const byId = new Map()
  for (const e of events ?? []) if (e?.id) byId.set(String(e.id), e)
  const shown = recentlyReckoned(events, at0)

  /** @type {{id:string, kind:'change'|'stale', text:string, since:number}[]} */
  const changes = []
  /** @type {{id:string, kind:'change'|'stale', text:string, since:number}[]} */
  const stales = []
  for (const b of beliefs) {
    const id = String(b?.id ?? '')
    if (!id || b?.status !== 'active' || shown.has(id)) continue
    const since = Date.parse(String(b?.since ?? '')) || 0
    if (!since) continue
    const refs = Array.isArray(b?.refs) ? b.refs.map(String) : []
    // 改过口的那条：新句子是 active，refs 指向被它换下的旧句子。
    if (b?.verdict && refs.length && at0 - since >= RECKON_CHANGE_MIN_DAYS * DAY) {
    // 2026-12-18（审计 G10-03）：改口可以再改口——refs 指向上一条 revise 时，
    // 沿链回溯到最早的 utterance，别因为旧话不是直接 utterance 就把这张卡漏掉。
    const old = (() => {
      const found = []
      const visited = new Set()
      const walk = (ids, depth) => {
        if (depth > 20) return
        for (const rid of ids) {
          if (visited.has(rid)) continue
          visited.add(rid)
          const ev = byId.get(rid)
          if (!ev) continue
          if (ev.type === 'utterance' && ev.text) found.push(ev)
          if (ev.type === 'revise' && Array.isArray(ev.refs) && ev.refs.length) {
            walk(ev.refs.map(String), depth + 1)
          }
        }
      }
      walk(refs, 0)
      return found.sort((a, b) => (Date.parse(String(a.ts ?? '')) || 0) - (Date.parse(String(b.ts ?? '')) || 0))[0] ?? null
    })()
      const oldAt = old ? Date.parse(String(old.ts ?? '')) || 0 : 0
      if (old && oldAt) {
        const head = `- 「${oneLine(b.text)}」是你在 ${agoText(since, at0)}`
        const oldLine = `「${oneLine(stripProactive(old.text))}」（${agoText(oldAt, at0)}）`
        const text = b.verdict === 'refuted'
          ? `${head}写的；它推翻了那句${oldLine}。（${id}）`
          : `${head}改过的；更早那句是${oldLine}。（${id}）`
        changes.push({ id, kind: 'change', text, since })
      }
    }
    // 很久没提的那条：没有改口，最后一次被提起也已经过了门槛。
    const last = Number(b?.lastMentionAt) || since
    if (!b?.verdict && at0 - last >= RECKON_STALE_DAYS * DAY && at0 - since >= RECKON_STALE_DAYS * DAY) {
      stales.push({
        id,
        kind: 'stale',
        text: `- 「${oneLine(b.text)}」是你在 ${agoText(since, at0)}写下的，之后没再提起。（${id}）`,
        since,
      })
    }
  }
  // 先摆最老的：旧账放得越久，越值得看一眼；同一天写的再按 id 定序。
  changes.sort((a, b) => a.since - b.since || a.id.localeCompare(b.id))
  stales.sort((a, b) => a.since - b.since || a.id.localeCompare(b.id))
  return changes[0] ?? stales[0] ?? null
}
