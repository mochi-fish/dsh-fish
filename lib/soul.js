/**
 * soul.js —— 「这一阵我接得上什么」的只读视图（2026-12-05，用户 m02670 / m02712）
 *
 * 为什么单独有一个视图，而不是把摘要塞进身份段：
 *   身份段每轮都带、只有 3800 字预算；把「站住 / 看法 / 这一阵 / 下次先接」再抄一遍，
 *   既挤掉已有的段，也会变成第二套说法。这里只做**选取与排序**，原料仍是事件流、
 *   判断、立场、便条与约定——不新开账本，不写任何东西。
 *
 * 什么时候用：
 *   长间隔（≥7 天没见）、换房、或者她自己觉得接不上时。它不是每轮都该看的仪表盘；
 *   所以身份段只在长间隔加一行指路，正文不常驻。
 *
 * 边界：
 *   - 只读；不写 events.jsonl、不写 state、不改判断；
 *   - 只服务 home/private（群房里不摆她的私事；工具面由宿主按会话收窄）；
 *   - 开关 `soul.enabled` 默认关；关着时**根本不注册**这个工具，设置页保存后当场挂/卸
 *     （2026-12-05，用户 m03565：关着时她不该知道有这个工具）。
 */

import { defineTool } from './tool.js'
import { clipLine } from './clip.js'
import { toJsonSchema } from './toolschema.js'
import { readEvents, rootDir } from './store.js'
import { deriveSelf } from './derive.js'
import { buildStances, shownStances, stanceLine } from './stance.js'
import { readNotes } from './note.js'
import { readAppointments, openAppointments } from './appoint.js'
import { loadConfig } from './settings.js'
import { monthDayOf } from './daykey.js'
import { fillOwner, pronounFor } from './pronoun.js'
import { guardRead } from './tenant.js'
import { readChannels } from './channels.js'
import { noteRegisteredTool, forgetRegisteredTool } from './toolreg.js'
import { ANCHOR_MAX, anchorRefsOf, pinnedBeliefs } from './pin.js'

/** 一条最多多少字；总卡最多多少字。数字不是品格，是防她一次读太长。 */
const SOUL_ITEM_MAX = 60
const SOUL_TEXT_MAX = 700
const ANCHOR_TEXT_MAX = 1600

function clip(text, max = SOUL_ITEM_MAX) {
  return clipLine(text, max)
}

function dayOf(iso) {
  return monthDayOf(iso)
}

function uniqPush(out, seen, line) {
  const text = String(line ?? '').trim()
  if (!text) return
  // 同一句话在不同层重复出现（比如立场代表句也是判断）时只留第一次。
  const key = text.replace(/^[-*]\s*/, '').replace(/\s+/g, '').slice(0, 28)
  if (seen.has(key)) return
  seen.add(key)
  out.push(text)
}

/**
 * 锚视图：只摆当前还站着的 pin。立场先摆，吸收掉的判断不重复摆。
 *
 * 为什么不做成新工具（1.2.1，2026-12-06，用户 m06720）：
 *   第三个记忆入口会让「该问谁」变成选择题；锚本来就是 her_soul 的一种看法，
 *   只是这次只摆她认下的那几条。
 */
function anchorCard(model, { pronoun } = {}) {
  const stances = buildStances(model, { limit: 200 }).filter((s) => s.pin === true)
  const absorbed = new Set(stances.flatMap((s) => s.members ?? []))
  const beliefs = pinnedBeliefs(model).filter((b) => !absorbed.has(String(b.id)))
  const items = [
    ...stances.map((s) => ({ text: s.text, refs: s.members, reviewAt: s.reviewAt, since: s.since })),
    ...beliefs.map((b) => ({ text: b.text, refs: b.refs, reviewAt: b.reviewAt, since: b.since })),
  ]
    .sort((a, b) => {
      const ax = String(a.reviewAt || '').trim()
      const bx = String(b.reviewAt || '').trim()
      if (ax && bx && ax !== bx) return ax.localeCompare(bx)
      if (ax && !bx) return -1
      if (!ax && bx) return 1
      return (Date.parse(b.since) || 0) - (Date.parse(a.since) || 0)
    })
    .slice(0, ANCHOR_MAX)
  const lines = items.map((it) => {
    const refs = anchorRefsOf({ refs: it.refs }).map((id) => id.slice(-6)).join(' / ') || '（未写）'
    return `- ${clip(it.text, 34)}｜依据 ${refs}｜重看 ${String(it.reviewAt || '').trim() || '未定'}`
  })
  const body = lines.length
    ? lines.join('\n')
    : '- 还没有锚。要立锚，用 growth_commit、stand 写 hold、带上 refs，再写 pin=true。'
  const text = fillOwner(
    `我这 ${items.length} 个锚（现在认下的，不是原话；要核对用 her_recall 翻）：\n\n${body}`,
    pronoun,
  )
  return {
    enabled: true,
    text: text.length > ANCHOR_TEXT_MAX ? `${text.slice(0, ANCHOR_TEXT_MAX - 1)}…` : text,
    counts: { holds: stances.length, views: beliefs.length, narrative: 0, next: 0, anchors: items.length },
  }
}

/**
 * 组装一张「我这一阵接得上什么」。只读，不抛。
 *
 * @param {string} root
 * @param {{ now?: number, mode?: 'default' | 'anchor' }} [opts]
 * @returns {Promise<{ enabled: boolean, text: string, counts: { holds: number, views: number, narrative: number, next: number, anchors?: number } }>}
 */
export async function soulCard(root = rootDir(), opts = {}) {
  const { config } = await loadConfig(root).catch(() => ({ config: {} }))
  const enabled = config?.soul?.enabled === true
  if (!enabled) {
    return {
      enabled: false,
      text: '连续记忆没开。要用的话，在设置里打开「连续记忆（只读）」。',
      counts: { holds: 0, views: 0, narrative: 0, next: 0 },
    }
  }
  // 2026-12-15（性能报告）：显式传 now 会让 deriveSelf 走 hasNow 分支——缓存键是
  // 精确毫秒、磁盘缓存也跳过，于是 her_soul 每调一次就全量重算约 18 秒。
  // 只有调用方真的指定了时刻（测试/确定性用途）才传 now；平时沿用派生的缓存桶。
  const hasNow = opts.now !== undefined && opts.now !== null
  const now = hasNow ? Number(opts.now) : Date.now()
  const { events } = await readEvents(root).catch(() => ({ events: [] }))
  // growthDays 必须跟配置走（2026-12-07，审查报告 P1-2）：写死 30 会让缓存键
  // 与全仓其它调用点对不上，同一份事件被算两遍，改了「成长周期」这一页也不跟着变。
  const model = deriveSelf(events, { ...(hasNow ? { now } : {}), growthDays: config?.growthDays, owner: config?.owner })
  // 与其余出口同一口径：明写 owner.slotName 就用它，否则才是代称（G11b-09）。
  const pronoun = pronounFor(root)
  if (opts.mode === 'anchor') return anchorCard(model, { pronoun })
  const lines = []
  const seen = new Set()

  // 1) 站住：只摆「我绝不 / 我喜欢」这种立场；拒绝不进来——那是发生过的事，
  //    不是「我这一阵拿它当尺子」。没有就空着。
  const stances = buildStances(model, { limit: 8 })
  const standLines = shownStances(stances)
    .filter((s) => s.kind === 'never' || s.kind === 'like')
    .slice(0, 3)
  for (const s of standLines) uniqPush(lines, seen, stanceLine(s))

  // 2) 看法：还没升成锚的判断；guess 不进——没出处的猜测不该被摆成「我怎么想」。
  const holdIds = new Set(stances.flatMap((s) => s.members ?? []))
  const views = (model.beliefs ?? [])
    .filter((b) => (b.status ?? 'active') === 'active')
    .filter((b) => !holdIds.has(String(b.id)))
    .filter((b) => b.pin !== true)
    .filter((b) => (b.stand ?? 'view') !== 'guess')
    .sort((a, b) => (Date.parse(b.since) || 0) - (Date.parse(a.since) || 0))
    .slice(0, 4)
  for (const b of views) {
    const when = dayOf(b.since)
    uniqPush(lines, seen, `- ${when ? `（${when}）` : ''}${clip(b.text)}`)
  }

  // 3) 这一阵：当前一段 + 上一段；只各一行，不把整篇叙事搬过来。
  const narr = []
  if (model.narrative?.text) narr.push(model.narrative)
  if (model.prevNarrative?.text) narr.push(model.prevNarrative)
  for (const n of narr.slice(0, 2)) {
    const when = dayOf(n.at)
    uniqPush(lines, seen, `- ${when ? `（${when}）` : ''}${clip(n.text, 80)}`)
  }

  // 4) 下次先接：便条在前，约定其次；各取最近的，最多三条。
  const notes = await readNotes(root).catch(() => [])
  const openNotes = notes
    .filter((n) => n.status === 'open')
    .sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')))
    .slice(0, 2)
  let shownNotes = 0
  for (const n of openNotes) {
    if (lines.length >= 11) break
    const what = clip(n.text, 46)
    const due = n.due ? `（${n.due}）` : n.waiting ? `（在等：${clip(n.waiting, 16)}）` : ''
    const before = lines.length
    uniqPush(lines, seen, `- ${what}${due}`)
    if (lines.length > before) shownNotes += 1
  }
  const appts = await readAppointments(root).catch(() => [])
  let shownAppts = 0
  for (const a of openAppointments(appts, { now }).slice(0, 2)) {
    if (lines.length >= 11) break
    const before = lines.length
    uniqPush(lines, seen, `- ${clip(a.what, 46)}（${a.due}${a.time ? ` ${a.time}` : ''}）`)
    if (lines.length > before) shownAppts += 1
  }

  const body = lines.length
    ? lines.slice(0, 11).join('\n')
    : '- 这一阵还没有什么非接不可的。'
  const text = fillOwner(
    '这是我这一阵的摘要，不全是原话，可能被截断；要核对原话，用 her_recall 翻。\n\n' + body,
    pronoun,
  )
  return {
    enabled: true,
    text: text.length > SOUL_TEXT_MAX ? `${text.slice(0, SOUL_TEXT_MAX - 1)}…` : text,
    counts: {
      holds: standLines.length,
      views: views.length,
      narrative: Math.min(narr.length, 2),
      // 按实际摆进正文的条数计（截断与去重之后），不按候选池长度（G11b-08）。
      next: shownNotes + shownAppts,
    },
  }
}

/**
 * 身份段里的那一行「接不上时看一眼」。默认不出现；只有长间隔才加，
 * 不占常驻预算，也不把摘要抄进提示词。
 *
 * @param {any} model
 * @param {{ config?: any }} [opts]
 */
export function soulHint(model, { config } = {}) {
  if (config?.soul?.enabled !== true) return ''
  const days = Number(model?.absenceDays ?? 0)
  if (!Number.isFinite(days) || days < 7) return ''
  return '接不上这一阵时，可以看一眼 her_soul：我站住什么、手上接着什么。'
}

/**
 * 当前挂着的工具句柄。
 *
 * 2026-12-05（用户 m03565）：开关关着时不再注册 `her_soul`——只回一句「没开」不够，
 * 她的工具说明里每轮都写着这个工具，等于告诉她「有一扇门，只是锁着」。这里按开关
 * 挂/卸，设置页保存后由 observe-config 调 `syncSoul()` 当场生效。
 */
let soulCtx = null
let soulRoot = ''
let soulHandle = null
let soulTenant = null

function disposeSoul() {
  const h = soulHandle
  soulHandle = null
  try {
    if (typeof h === 'function') h()
    else if (h && typeof h.dispose === 'function') h.dispose()
  } catch {
    // 卸载失败不影响下一次挂载；宿主自己会清掉旧工具。
  }
  // 收窄名单按注册记录现算：卸下之后也要把名字销账，否则关掉开关后
  // 设置页的「她本来就有的工具」还留着它，重启前都像是一直在。
  if (h) forgetRegisteredTool('her_soul')
}

function mountSoul(root) {
  if (!soulCtx?.tools?.register || soulHandle) return
  soulHandle = soulCtx.tools.register(makeSoulTool(root))
  if (soulHandle) noteRegisteredTool('her_soul')
}

function makeSoulTool(root) {
  return defineTool({
    name: 'her_soul',
    description:
      '看一眼「我这一阵接得上什么」：我站住什么、现在怎么看、这一阵在哪、下次先接什么。' +
      '长间隔（好些天没说话）、换房、或者觉得接不上时用；不是每轮都看。' +
      '传 mode="anchor" 只看我认下的锚：每条的判断、依据、打算哪天再看。' +
      '只读，不改账，也不替你下结论。',
    parameters: toJsonSchema({
      mode: {
        type: 'string',
        enum: ['default', 'anchor'],
        required: false,
        description: '不传=看这一阵的摘要；anchor=只看我认下的锚（最多 20 条）。',
      },
    }),
    output: {
      schema: {
        type: 'object',
        properties: {
          enabled: { type: 'boolean' },
          text: { type: 'string' },
        },
        required: ['text'],
      },
      render: (_args, out) => [{ type: 'text', text: out.text }],
    },
    async execute(args, exec) {
      try {
        const who = guardRead(root, exec, 'her_soul', {
          outsideOk: false,
          ctx: soulCtx,
          herDir: soulTenant?.herDir ?? '',
        })
        if (!who.ok) {
          return { enabled: false, text: who.note || '这一眼没接上：这条会话不在她屋里。' }
        }
        if (who.sessionId) {
          const rooms = await readChannels(root).catch(() => [])
          const room = rooms.find((r) => r.sessionId === who.sessionId)
          // 2026-12-05（用户 m02712）：群房里不摆她的私事；私聊单间照常。
          if (room?.scene === 'group') {
            return { enabled: false, text: '群房里不摆这些私事。回到家里再看。' }
          }
        }
        const card = await soulCard(root, { mode: args?.mode === 'anchor' ? 'anchor' : 'default' })
        return { enabled: card.enabled, text: card.text }
      } catch {
        return { enabled: false, text: '这一眼没接上（读的时候出了点问题），先别把这份当成全部。' }
      }
    },
  })
}

/**
 * 启动时挂一次。`enabled` 默认 true，调用方（index.js）按当时配置显式传。
 * 返回句柄，便于旧的测试/调用方继续拿到它。
 */
export function registerSoul(ctx, deps = {}) {
  soulCtx = ctx
  soulRoot = deps.root ?? rootDir()
  soulTenant = deps.tenant ?? null
  disposeSoul()
  if (deps.enabled !== false) mountSoul(soulRoot)
  return soulHandle
}

/**
 * 设置页保存后调用：按最新开关当场挂/卸。同步、不抛。
 *
 * @param {string} [root]
 * @param {boolean} [enabled]
 * @returns {{ ok: boolean, on: boolean, changed: boolean }}
 */
export function syncSoul(root = rootDir(), enabled = false) {
  soulRoot = root || soulRoot
  if (!soulCtx?.tools?.register) return { ok: false, on: false, changed: false }
  const before = Boolean(soulHandle)
  if (enabled === true) mountSoul(soulRoot)
  else disposeSoul()
  return { ok: true, on: Boolean(soulHandle), changed: before !== Boolean(soulHandle) }
}
