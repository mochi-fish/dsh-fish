/**
 * 「等一封外面来的信，再认这条会话是她」的登记处（2026-11-23）。
 *
 * 背景：1.0.8 起按会话 id 认人。她自己那条会话 id 由建会话的路（`asHerSession`）
 * 记进台账；可**桥自建的会话**不在我们的建会话路上——桥装成独立进程，用自己的
 * 账号起一条 DSH 会话，再把 QQ / Telegram 的话 prompt 进去。那条会话 cwd 就是她的
 * 屋子，id 却不在册，于是身份段没挂、工具面也没收窄，读起来像换了一条鱼。
 *
 * 为什么不退回「cwd 一样就是她」：那正是 1.0.8 修掉的误伤——他本人在「大肥鱼的家」
 * 这个工作区里开会话，也会被当成她。所以判据不能只看目录。
 *
 * 判据换成**来信**：他自己开在那个工作区的会话，收的是客户端打的字（带
 * `clientTimeZone`）或插件自己的东西；桥转进来的话一定带着桥的记号（群聊 / 群里的
 * 他 / 没有时区的 `human`）。第一封那样的信到达时，这条会话才算她——那时候再把
 * 身份段与工具面补挂上去。
 *
 * 这个模块**不 import 项目里的别的模块**（`realdir.js` 除外，它只用 node 自带的）：
 * identity.js 与 restrict.js 都往里登记回调，turns.js 只负责认出来信后调 `claimSession`。
 * 避免 turns → identity 那条已经存在的依赖再绕回来成环。
 */

import { underRealDir } from './realdir.js'

const waiters = new Map() // 「家 + 会话 id」→ Set<() => void>
// 显式认领（桥调 /claim）用的两本账。会话一建出来就记下 agent，等桥点名再装备；
// 与 waiters 分开：waiters 只给「目录命中 + 第一封来信」那条自动路，显式认领要能
// 认任何目录里的会话，但不能让来信自己触发——否则他普通窗口里收到一条插件消息
// 也会被认成她。
const agents = new Map() // 归一后的会话 id → WeakRef<agent>
const claimers = new Map() // 归一后的会话 id → Set<() => boolean>
const claimedNow = new Set() // 这一次跑起来后被显式认领过的 id（1.1.1：给 /release 与日志用）
// 2026-11-26（issue #180）：被桥认领过的会话——**记账侧**要认的第三本账。
// 认领解决的是「这条会话是不是她」，记账解决的是「这条来信算不算他来过」。
// 桥用 `plugin:<名字>` 投进来的消息在 classifyMessage 里是 context（别的插件
// 也这么投，不能一概算人）；只有当这条会话**本身就是桥的**、并且来信的 kind
// 正是当初认领它的那个 kind，才把这种来信放回 human。台账从 bridge.json 读回，
// 重启之后仍然有效。
//
// 为什么连 kind 一起记：同一条会话里还会有别的插件投消息（叫醒、补丁、别的
// 工具）。只认「会话是桥的」等于把那些也一并算成他来过——issue #180 要的是
// 认回桥的那一句，不是把门开给所有插件。`/claim` 是桥显式点名、说不出 kind 的
// 那条路，它记成「不限 kind」，由点名这件事本身担保。
const bridgeSessions = new Map() // 归一后的会话 id → Set<kind>（空集 = 不限）
// 2026-12-01（外部反馈）：重开一局之前建出来的会话。桥拿着老 sessionId 继续投、
// 或者有人从「已归档」里把旧会话放回来，这些 id 都不许再被认成她的房间——
// 否则新鱼一睁眼就在上一局的对话里。id 由 lib/reset.js 的戳记（reset.json）给，
// 启动时灌一次、重开成功后当场再灌一次。
const retired = new Set()

function stripSid(sessionId) {
  return String(sessionId ?? '').replace(/^session-/, '')
}

/** 记下「这条会话是桥的」；认领成功与 /claim 都会调它。`kind` 是认领它的那种来信。 */
/** 灌入「上一局的会话」名单（reset.json 的 retired 字段）。 */
export function setRetiredSessions(ids) {
  retired.clear()
  for (const id of Array.isArray(ids) ? ids : []) {
    const sid = stripSid(id)
    if (sid) retired.add(sid)
  }
  return retired.size
}

/** 这条会话是不是上一局留下的（不许认、不许当她的房间）。 */
export function isRetiredSession(sessionId) {
  const sid = stripSid(sessionId)
  return Boolean(sid) && retired.has(sid)
}

export function markBridgeSession(sessionId, kind = '') {
  const sid = stripSid(sessionId)
  if (!sid) return false
  // 2026-12-16（G20-16）：上一局退役下来的会话不再登记成桥的——重启灌入与自动认领
  // 走同一个入口，挡在这里比各调用点分别记得更稳。
  if (isRetiredSession(sid)) return false
  const isNew = !bridgeSessions.has(sid)
  const set = bridgeSessions.get(sid) ?? new Set()
  const k = String(kind ?? '')
  if (k) set.add(k)
  bridgeSessions.set(sid, set)
  return isNew
}

/** 这条会话是不是桥的（记账侧用）。 */
export function isBridgeSessionId(sessionId) {
  return bridgeSessions.has(stripSid(sessionId))
}

/**
 * 这条来信在记账侧能不能算人：会话得是桥的，并且 kind 对得上。
 * 认领时说不出 kind（`/claim`）的会话不限 kind；自动认领的按认领它的那种 kind 认。
 */
export function bridgeAllowsKind(sessionId, kind) {
  const sid = stripSid(sessionId)
  if (!bridgeSessions.has(sid)) return false
  const set = bridgeSessions.get(sid)
  if (!set || !set.size) return true
  return set.has(String(kind ?? ''))
}

/** 启动时把 bridge.json 里的认领记录灌进来（字符串或 { sessionId, kind | via }）。 */
export function seedBridgeSessions(records) {
  let n = 0
  for (const rec of records ?? []) {
    const id = typeof rec === 'string' ? rec : rec?.sessionId
    // 2026-12-06（issue #213）：优先读 kind。老记录只有 via，而 /claim 的 via
    // 写的是「从哪条路进来」的 'claim'，不是来信 kind——这里按空（不限）处理，
    // 否则重启后桥用 kind=user 投的话全被挡在门外。
    const raw = typeof rec === 'string' ? '' : (rec?.kind !== undefined ? rec.kind : rec?.via)
    const kind = String(raw ?? '') === 'claim' ? '' : String(raw ?? '')
    if (markBridgeSession(id, kind)) n += 1
  }
  return n
}

function keyOf(sessionId, herDir) {
  const home = String(herDir ?? '')
    .replace(/[\\/]+$/, '')
    .replace(/\\/g, '/')
    .toLowerCase()
  const sid = String(sessionId ?? '').replace(/^session-/, '')
  return `${home}\u0000${sid}`
}

/**
 * 登记一条「这条会话要是她的，就这么装备它」的回调。
 *
 * 同一个会话、同一个家登记多次会被去重；一个家下的多条会话互不影响。
 *
 * @param {string} sessionId
 * @param {string} herDir
 * @param {() => void} fn 认领后要跑的事（挂身份段、下收窄刀、挂兜底守卫）
 */
export function whenHers(sessionId, herDir, fn) {
  const sid = String(sessionId ?? '').replace(/^session-/, '')
  if (!sid || typeof fn !== 'function') return
  const key = keyOf(sid, herDir)
  let set = waiters.get(key)
  if (!set) waiters.set(key, set = new Set())
  set.add(fn)
}

/**
 * 这封信是外面来的：把这条会话认下来，跑掉登记的回调。
 *
 * 只跑一次（跑完就清），后面的来信不再重复装备。返回是否真的认领了。
 */
export function claimSession(sessionId, herDir, via = '') {
  const sid = stripSid(sessionId)
  if (!sid) return false
  // 上一局的房间：不装备、不记桥、不写台账。调用方照常投递，只是她不会把它当成新家。
  if (retired.has(sid)) return false
  const key = keyOf(sid, herDir)
  const set = waiters.get(key)
  if (!set || !set.size) return false
  waiters.delete(key)
  for (const fn of set) {
    try { fn() } catch { /* 一个钩子挂了不能连累另一个 */ }
  }
  markBridgeSession(sid, via)
  return true
}

/**
 * 这封来信是不是「外面来的」——桥转进来的话。
 *
 * 三条认法：
 *   ① 桥显式声明 `source.bridge === true`（给以后的桥用；只有插件投递才写得出来）；
 *   ② 插件中转：`source.kind` 是 `plugin:<插件名>`。有些桥（dsh-onebot-qq）直接把
 *      消息 `followup` 进会话，kind 写自己的前缀，不经过宿主的 prompt()。
 *   ③ 宿主 `prompt()` 送进来的：kind 固定 `user`；群聊、群里的他、没有
 *      `clientTimeZone` 的 human 才算。
 *
 * 为什么仍要死守 `kind === 'user'` 这一条（2026-11-23 对抗复核抓到的）：宿主的
 * `prompt()` 在正文为空时把 kind 写成 `retry`，classifyMessage 的最后一条又会把
 * 不认识的 kind 全当人。他屋里那条普通会话只要点一次「重试」，`human` + 无时区
 * 就长得跟桥来信一模一样，于是被认成她——1.0.8 修掉的那种误伤会从这道门再进来。
 * 所以 ③ 只认 user；`retry`、空 kind、自己起名的 kind 都不算。
 *
 * ② 的取舍（2026-11-24，issue #179 之后的外部报告）：插件中转是 QQ 私聊唯一
 * 的来信形状，不放行就等于每换一次房、每重启一次都把她的人设弄丢。代价是
 * 「别的插件往一条建在她屋里、还没认领的会话里投消息」也会触发认领——这比
 * 每个私聊新会话都裸跑轻得多。自己插件的记账（`plugin:dsh-fish`、`fish:'note'`）
 * 排除在外。
 *
 * @param {string} cls `classifyMessage()` 的结论
 * @param {{ kind?: string, clientTimeZone?: string, bridge?: boolean, fish?: string } | undefined} source 事件的 `data.source`
 */
export function isBridgeMessage(cls, source) {
  const src = source ?? {}
  const kind = String(src.kind ?? '')

  // ① 新契约：桥自己说「这是转进来的」。
  if (src.bridge === true && kind !== 'retry' && kind !== '') return true

  // ② 插件中转：kind 带 plugin: 前缀。宿主 prompt() 不写这种 kind，本地客户端也不写。
  if (kind.startsWith('plugin:') && !kind.startsWith('plugin:dsh-fish') && !src.fish) return true

  // ③ 宿主 prompt() 进来的。
  if (kind !== 'user') return false
  return cls === 'group' || cls === 'group-owner'
    || (cls === 'human' && !src.clientTimeZone)
}

/**
 * 路径归一（只给「算不算同一个目录 / 在不在这个目录下」用）。
 * 反斜杠转正斜杠、去尾斜杠、小写；Windows 上大小写不敏感，Unix 上也按同一套算——
 * 宁可把 `C:\Fish` 与 `c:\fish` 当同一个，也不要因为盘符大小写让桥认不回来。
 */
export function normClaimDir(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/** cwd 是否就在这个目录里（含它自己）。目录是个链接时，宿主记的 cwd 是真地址，也认。 */
export function underDir(cwd, dir) {
  const c = normClaimDir(cwd)
  const d = normClaimDir(dir)
  if (!c || !d) return false
  return c === d || c.startsWith(`${d}/`) || underRealDir(cwd, dir)
}

// 用户明确声明「桥建会话的目录」（`config.bridge.dirs`）。只给记账侧用：
// 这些目录里 `kind:'user'`、又没有 `clientTimeZone`、也没有 `rpcId` 的消息，
// 既不是桌面客户端打的（一定带时区），也不是宿主 `prompt()` 送的（一定带 rpcId），
// 只剩「桥自己 append 进来」这一种可能。声明是显式的，所以不靠猜。
// 记原样，不记归一后的：归一会改大小写，Linux 上就找不到那个目录、取不出真地址了。
const declaredBridgeDirs = new Set()

/** 由 `index.js` 在注册时灌入；空数组 = 不认任何桥目录。 */
export function setBridgeDirs(dirs) {
  declaredBridgeDirs.clear()
  for (const d of Array.isArray(dirs) ? dirs : []) {
    if (normClaimDir(d)) declaredBridgeDirs.add(String(d))
  }
}

/** cwd 是否落在用户声明的桥目录里。 */
export function inBridgeDir(cwd) {
  if (!normClaimDir(cwd)) return false
  for (const d of declaredBridgeDirs) if (underDir(cwd, d)) return true
  return false
}

/**
 * cwd 是不是就在她自己家里（含 home 本身）。
 *
 * 1.1.4（用户 m04091）：桥没有填 `bridge.dirs`、但把会话建在她家目录里时，
 * 这一条让那句「kind:user、没有时区、没有 rpcId」的来信仍然按桥来信算。
 * 本地客户端打的字一定带时区，所以这里不会误认。
 */
export function inHerHome(cwd, herDir) {
  if (!herDir) return false
  return underDir(cwd, herDir)
}

/** 会话一建出来就记下 agent：显式认领要能按 id 找到它。 */
export function rememberAgent(sessionId, agent) {
  const sid = String(sessionId ?? '').replace(/^session-/, '')
  if (!sid || !agent) return
  agents.set(sid, new WeakRef(agent))
}

/** 按会话 id 取活着的 agent；被回收了就顺手清掉。 */
export function agentFor(sessionId) {
  const sid = String(sessionId ?? '').replace(/^session-/, '')
  if (!sid) return null
  const ref = agents.get(sid)
  if (!ref) return null
  const agent = ref.deref()
  if (!agent) {
    agents.delete(sid)
    return null
  }
  return agent
}

/**
 * 登记「桥点名认领这条会话」时要跑的事。与 whenHers 不同：**不按目录筛**，
 * 只由 `/claim` 主动触发；自动来信那条路不会碰它。
 */
export function whenClaimed(sessionId, fn) {
  const sid = String(sessionId ?? '').replace(/^session-/, '')
  if (!sid || typeof fn !== 'function') return
  let set = claimers.get(sid)
  if (!set) claimers.set(sid, set = new Set())
  set.add(fn)
}

/**
 * 桥点名认领：把登记的装备跑一遍，跑完就清（同一条会话只认一次）。
 * 返回真的跑过几件事（0 = 这条没有可认领的装备，比如它本来就是她、或 agent 已经没了）。
 */
export function equipClaimed(sessionId) {
  const sid = String(sessionId ?? '').replace(/^session-/, '')
  if (!sid) return 0
  const set = claimers.get(sid)
  if (!set || !set.size) return 0
  claimers.delete(sid)
  let ran = 0
  for (const fn of set) {
    try {
      if (fn() !== false) ran += 1
    } catch { /* 一个装备挂了不能连累另一个 */ }
  }
  if (ran) {
    claimedNow.add(sid)
    markBridgeSession(sid)
  }
  return ran
}

/** 这条会话这一趟是不是被显式认领过的（/release 与日志用）。 */
export function wasClaimed(sessionId) {
  return claimedNow.has(String(sessionId ?? '').replace(/^session-/, ''))
}

/** 撤回显式认领的标记（不再按她的身份对待）。 */
export function forgetClaimed(sessionId) {
  const sid = stripSid(sessionId)
  bridgeSessions.delete(sid)
  return claimedNow.delete(sid)
}

/** 测试用：清空登记。 */
export function resetClaimWaiters() {
  waiters.clear()
  claimers.clear()
  agents.clear()
  claimedNow.clear()
  bridgeSessions.clear()
}

/** 测试用：看还有没有人在等（不暴露回调本身）。 */
export function pendingClaimCount() {
  let n = 0
  for (const set of waiters.values()) n += set.size
  return n
}
