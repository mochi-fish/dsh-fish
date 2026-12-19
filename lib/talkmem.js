/**
 * talkmem.js —— 换会话时带走的那几句话（2026-10-23）
 *
 * 为什么需要：
 *   她的侧栏会话不可能无限长——上下文会撑爆。但换新会话有个残酷的副作用：
 *   上一段对话里「我们说到哪了」全部消失。她会像一个刚失忆的人面对你。
 *
 * 为什么不是「让 AI 总结上一段」：
 *   总结出来的东西是**别人替她讲的**。这份东西要做的只是把**原话**搬过去，
 *   一句都不改。搬运是诚实的，总结是不诚实的。
 *
 * 为什么存得少而不是刚好够：
 *   每句都截断，条数由设置页的「换会话时带几轮原话」决定（默认 4）。
 *   盘上按上限存（CARRY_MAX），这样用户把设置调大时立刻就有货，
 *   不必等下一次轮换才开始攒；带过去的仍然只按设置里那几条。
 *   更老的事她该用 her_recall 自己翻——翻到的才是记得的。
 *
 * 2026-11-11（外部用户反馈）：轮数以前写死 4，聊得稀的人够用，聊得勤的人
 *   换窗口时只接得上最后四句，等于断在半句话上。改为 config.chat.carry。
 *
 * 2026-11-03（一条鱼多间房）：分两桶。
 *   群里说的话不能挤掉书房里的近况——"上次我们说到这"是给换会话用的，
 *   换的永远是书房那条，所以只有书房（含桥过来的私聊）的话该进带。
 *   群聊单独存一份，观测台要看得到，但不参与换会话的搬运。
 */

import { join } from 'node:path'
import { appendEvent, rootDir, paths, readJson, writeAtomic, mutateJson } from './store.js'
import { dateKey, CARRY_MAX, loadConfig } from './settings.js'
import { channelKey } from './channels.js'
import { envelopeOf } from './derive.js'
import { fillOwner } from './pronoun.js'
import { DIGEST_FLAG, looksLikeSystemHeard, normalizeScene } from './schema.js'
import { cleanText, clipText } from './clip.js'

/** 默认带几轮：老版本写死的 4，现在只是「没设过时的默认值」。 */
export const TALK_KEEP = 4
/** 落盘上限 = 设置页上限。设置调大不用等新对话攒，盘上本来就有。 */
export const TALK_MAX = CARRY_MAX
export const TALK_SNIPPET = 160

/** 桶名：书房（desk/private 合为一桶）与群聊。 */
export const BUCKET_HOME = 'home'
export const BUCKET_GROUP = 'group'

/**
 * 群房分桶的前缀（1.1.4，外部报告 B7）。
 *
 * 以前所有群房共用一个 `group` 桶：三个群同时说话时，一个群的闲话会把另一个群的
 * 近况挤掉，想看「上周谁在哪个群说过什么正经事」根本分不开。
 * 现在每间群房一个桶 `group:<channelKey>`；认不出 channel 的仍落回 `group`。
 */
export const GROUP_PREFIX = 'group:'

/** 一间房最多留几桶——群特别多时只在盘上留最近说话的这些。 */
const BUCKETS_MAX = 40

/** 同一天同一间房最多折一次。 */
const DAY_MS = 86_400_000

/** 折叠出来的那一句最多多长（比一条原话长，但仍然是一屏能读完的） */
export const DIGEST_MAX = 600

function file(root) {
  return join(paths(root).root, 'talk-recent.json')
}

function cut(s) {
  const t = cleanText(String(s ?? '')).replace(/\s+/g, ' ').trim()
  if (t.length <= TALK_SNIPPET) return t
  // 优先切在句末（2026-12-13，外部反馈 B9）：原来固定切 159 字，会把半句话
  // 甚至 emoji 代理对留在「最近聊过什么」里。只在最后一段窗口里找标点，
  // 避免句子太短时把整句砍成一个「好。」。
  const head = t.slice(0, TALK_SNIPPET - 1)
  const at = Math.max(
    head.lastIndexOf('。'),
    head.lastIndexOf('！'),
    head.lastIndexOf('？'),
    head.lastIndexOf('；'),
    head.lastIndexOf('…'),
  )
  if (at >= Math.floor(TALK_SNIPPET / 2)) return `${head.slice(0, at + 1)}…`
  // 找不到句末（或太靠前）：按字符边界硬截，交给 clipText 处理代理对。
  return clipText(t, TALK_SNIPPET)
}

/**
 * 场次 → 桶。desk/private 都算书房：私聊是"直接接进来"，本来就该在带里。
 * 群聊按渠道分桶（1.1.4）；不给 channel 就还是那个共用桶。
 */
export function bucketOf(scene, channel = '') {
  if (normalizeScene(scene) !== 'group') return BUCKET_HOME
  const key = channelKey(channel)
  return key ? `${GROUP_PREFIX}${key}` : BUCKET_GROUP
}

/**
 * 把盘上的旧格式读成桶表。
 * 老档只有 `{list:[...]}`：那时没有群聊，全部并进书房，一句不丢。
 * 认不出的桶名（清理过、或手改坏了）原样保留但不参与搬运。
 */
function readBuckets(saved) {
  /** @type {Record<string, any[]>} */
  const out = { [BUCKET_HOME]: [], [BUCKET_GROUP]: [] }
  const b = saved?.buckets
  if (b && typeof b === 'object') {
    for (const [k, v] of Object.entries(b)) {
      if (Array.isArray(v)) out[k] = v.filter((r) => r && typeof r === 'object')
    }
    return out
  }
  if (Array.isArray(saved?.list)) out[BUCKET_HOME] = saved.list.filter((r) => r && typeof r === 'object')
  return out
}

/** 桶太多时先丢最久没说话的那几个（书房与共用群桶永不丢）。 */
function trimBuckets(buckets) {
  const names = Object.keys(buckets).filter((k) => k !== BUCKET_HOME && k !== BUCKET_GROUP)
  if (names.length <= BUCKETS_MAX) return buckets
  const lastAt = (k) => {
    const list = buckets[k] ?? []
    const last = list[list.length - 1]
    const t = Date.parse(String(last?.at ?? ''))
    return Number.isFinite(t) ? t : 0
  }
  names.sort((a, b) => lastAt(a) - lastAt(b))
  for (const k of names.slice(0, names.length - BUCKETS_MAX)) delete buckets[k]
  return buckets
}

/**
 * 把一间群房最旧的一半折成一条「要点」（1.1.4，外部报告 B7）。
 *
 * 三条边界（用户 m01799 定的）：
 *   1. 落 `voice` + `flags:['digest']`——凭据，永不进判断，也永不进 beliefs/stance；
 *   2. 开头就写明「不是谁的原话」，她翻到时第一眼看到这句；
 *   3. 原话不删：这只动「最近聊过什么」这一层，事件流一条不动。
 *
 * 只折「谁都不认识」的闲话没有意义，也不该越过产品边界——所以两颗开关都开着才折：
 * `people.others.enabled`（她的话落不落盘）与 `rememberOthers`（别人的话落不落盘）。
 */
async function foldRoom(root, bucket, list, now) {
  if (!bucket.startsWith(GROUP_PREFIX) || list.length < 2) return { folded: 0 }
  let config = null
  try {
    ;({ config } = await loadConfig(root))
  } catch {
    return { folded: 0 }
  }
  const gate = config?.people?.others ?? {}
  if (gate.enabled !== true || gate.rememberOthers !== true) return { folded: 0 }
  const room = bucket.slice(GROUP_PREFIX.length)
  const { events } = await readEventsForFold(root)
  // 一天一间房只折一次：不然热闹的群每说一句就多一条账。
  const recent = events.filter(
    (ev) =>
      ev?.type === 'voice' &&
      Array.isArray(ev?.flags) &&
      ev.flags.includes(DIGEST_FLAG) &&
      Number(Date.parse(String(ev?.ts ?? ''))) > now - DAY_MS,
  )
  if (recent.some((ev) => String(ev.text ?? '').includes(`（${room} `))) return { folded: 0 }

  const take = list.slice(0, Math.max(1, Math.floor(list.length / 2)))
  const lines = take
    .map((r) => {
      const me = String(r.me ?? '').trim()
      // issue #269：折叠时也不能把宿主塞进用户轮的系统材料当成「有人说过」。
      return me && !looksLikeSystemHeard(me) ? `有人说过「${me}」` : ''
    })
    .filter(Boolean)
  if (!lines.length) return { folded: 0 }
  let text = `（${room} 这几天的要点，不是谁的原话，是我自己拢的）${lines.join('；')}`
  if (text.length > DIGEST_MAX) text = text.slice(0, DIGEST_MAX - 1) + '…'
  const stamp = envelopeOf(events, { growthDays: config?.growthDays, now })
  try {
    // ts 跟着这一轮的时间走，不用墙上时钟：补灌历史（addExchange 带 now）时，
    // 24 小时的门要按那条时间轴算，否则同一批补进来的账会以为「已经隔了一天」。
    await appendEvent({ type: 'voice', text, scene: 'group', flags: [DIGEST_FLAG] }, { ...stamp, source: 'system', now }, root)
  } catch {
    return { folded: 0 }
  }
  return { folded: take.length }
}

/** 折叠要读事件流；读不到就当没有（宁可不折，不留半条账）。 */
async function readEventsForFold(root) {
  try {
    const { readEvents } = await import('./store.js')
    return await readEvents(root)
  } catch {
    return { events: [] }
  }
}

/**
 * 记一轮。her 为空也记（"他没说话"本身也是那天的样子），但只留 he 那句。
 * scene 不给就按书房算——老调用点（观测台）一字不变。
 * channel 给了就按渠道分桶（1.1.4，B7）；不给仍落共用群桶。
 */
export async function addExchange(root = rootDir(), { me, her, scene = 'desk', channel = '', now = Date.now(), sessionId = '', refs = [] } = {}) {
  const a = cut(me)
  if (!a) return { ok: false, kept: 0 }
  // issue #269：宿主注入的系统材料不能当成他说过的话写进交接原文；
  // 事件流只追加，原文层面挡在写入侧，读端再过滤旧账。
  if (looksLikeSystemHeard(me)) return { ok: false, kept: 0 }
  const bucket = bucketOf(scene, channel)
  try {
    let fold = { folded: 0 }
    // 排队：两条会话同时结账时，以前后写的那一轮把先写的那一轮盖掉。
    const out = await mutateJson(file(root), async () => {
      const saved = await readJson(file(root), null)
      const buckets = readBuckets(saved)
      const list = buckets[bucket] ?? []
      const row = {
        at: new Date(now).toISOString(),
        me: a,
        her: cut(her),
        // 1.3.0 交接页要指回原文/事件；老行没有这两个字段，只能显示“没有编号”。
        ...(sessionId ? { sessionId: String(sessionId).slice(0, 160) } : {}),
        ...(Array.isArray(refs) && refs.length ? { refs: [...new Set(refs.filter(Boolean))].slice(-12) } : {}),
      }
      if (bucket !== BUCKET_HOME) {
        row.scene = 'group'
        if (channel) row.channel = channelKey(channel)
      }
      list.push(row)
      // 满了才折：把最旧的那一半折成一条要点，剩下的继续留在盘上。
      if (list.length > TALK_MAX) {
        fold = await foldRoom(root, bucket, list, now)
        buckets[bucket] = list.slice(fold.folded > 0 ? fold.folded : list.length - TALK_MAX)
      } else {
        buckets[bucket] = list
      }
      trimBuckets(buckets)
      await writeAtomic(file(root), JSON.stringify({ version: 3, buckets }, null, 2))
      return { ok: true, kept: buckets[bucket].length, bucket }
    })
    return { ...out, folded: fold.folded }
  } catch {
    return { ok: false, kept: 0 }
  }
}

/**
 * 把她后来才说出口的话补进书房桶的最后一轮（宿主 0.2.2-rc.2 的「继续」）。
 *
 * 一轮因为限流、断流失败时，那一轮已经按「her 为空」记下了；他点「继续」，
 * 她这才答上。那不是新的一轮——他没有再说话——所以不新开一条，只把她的话
 * 接在那一轮后面（失败前已经说出口半句的，接在半句后面）。
 *
 * `me` 必须对得上最后一轮他说的那句：中间要是插进了别的一轮（/say、观测台），
 * 就不补，免得把她的话安到别的问题下面。
 */
export async function amendLastExchange(root = rootDir(), { me, her } = {}) {
  const a = cut(me)
  const more = cut(her)
  if (!a || !more) return { ok: false }
  try {
    // 和 addExchange 排同一队：不排的话，补话和另一轮结账（/say、群聊那一桶）撞上时
    // 各读各的旧快照，后落盘的把先落盘的整份盖掉，两边都回 ok。
    return await mutateJson(file(root), async () => {
      const saved = await readJson(file(root), null)
      const buckets = readBuckets(saved)
      const list = buckets[BUCKET_HOME]
      const last = list[list.length - 1]
      if (!last || last.me !== a) return { ok: false }
      last.her = cut([last.her, more].filter(Boolean).join(' '))
      await writeAtomic(file(root), JSON.stringify({ version: 3, buckets }, null, 2))
      return { ok: true }
    })
  } catch {
    return { ok: false }
  }
}

/**
 * 读最近 N 轮（默认 4）。
 * 默认读书房那一桶；要看群聊就传 scene='group'
 * （第四个参数 channel 是 1.1.4 加的，不给 channel 时把**所有**群房合起来按时间排）。
 *
 * n <= 0 返回空数组：设置里写 0 表示「换会话时不带」，不能因为
 * slice(-1) 恰好也返回最后一条就变成「带一轮」。
 */
export async function recentExchanges(root = rootDir(), n = TALK_KEEP, scene = 'desk', channel = '') {
  const want = Math.max(0, Math.trunc(Number(n) || 0))
  if (!want) return []
  /** issue #269：老版本已经把系统材料写进 talk-recent.json，读的时候跳过（文件不删不改）。 */
  const keep = (r) => r && typeof r === 'object' && !looksLikeSystemHeard(r.me)
  try {
    const saved = await readJson(file(root), null)
    const buckets = readBuckets(saved)
    if (normalizeScene(scene) !== 'group') return (buckets[bucketOf(scene)] ?? []).filter(keep).slice(-want)
    // 群房按渠道分了桶（1.1.4，B7）之后，不点名要看哪一间时给的是「所有群合起来的最近几轮」：
    // 观测台问的是「群里都聊了什么」，不是一个群的账。
    const key = channelKey(channel)
    if (key) return (buckets[`${GROUP_PREFIX}${key}`] ?? []).filter(keep).slice(-want)
    const all = Object.entries(buckets)
      .filter(([k]) => k === BUCKET_GROUP || k.startsWith(GROUP_PREFIX))
      .flatMap(([, v]) => v)
      .filter(keep)
    const at = (r) => {
      const t = Date.parse(String(r?.at ?? ''))
      return Number.isFinite(t) ? t : 0
    }
    all.sort((a, b) => at(a) - at(b))
    return all.slice(-want)
  } catch {
    return []
  }
}

/**
 * 渲染成给下一段会话看的那几句。
 * 只放原话与时间，不加任何"她当时的心情是…"这类解释。
 */
export function renderCarry(list) {
  const rows = (list ?? []).filter((r) => r && (r.me || r.her) && !looksLikeSystemHeard(r.me))
  if (!rows.length) return ''
  const lines = ['## 上次我们说到这', '（会话刚换过，这些是原话。更早的事你自己去翻。）']
  for (const r of rows) {
    // 2026-11-03（issue #19）：`String(r.at).slice(0,10)` 切的是 UTC 日期，
    // 东八区晚上聊的话会被记成前一天。dateKey 走本地钟。
    const at = Date.parse(String(r.at ?? ''))
    const day = dateKey(new Date(Number.isFinite(at) ? at : Date.now()))
    if (r.me) lines.push(`- ${day} {T}说：${r.me}`)
    if (r.her) lines.push(`  ${day} 你说：${r.her}`)
  }
  return fillOwner(lines.join('\n'))
}
