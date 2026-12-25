import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { readEvents, paths, readJson, writeAtomic, stripBom } from './store.js'
import { loadConfig, updateConfig, configCache } from './settings.js'
import { isHerSessionId, refreshToolRestrict, FISH_TOOLS } from './restrict.js'
import { safeGet } from './host-compat/services.js'
import { disposerOf } from './host-compat/lifecycle.js'
import { onMemoryEvent, trustedHumanRequest } from './memory-events.js'
import { sanitizeForeign, looksLikeSecret } from './guard.js'
import { bridgeAllowsKind, isRetiredSession } from './claim.js'
import { refreshSelfDoc } from './selfdoc.js'
import { fillOwner } from './pronoun.js'
import { MEMORY_PROTOCOL as PROTOCOL, MEMORY_CAPABILITIES as REQUIRED, MEMORY_DIRECTORY, compatibleProvider, providerId, dailyEventView } from './memory-contract.js'
import { nativeMemoryTransfer, recallNativePortable } from './memory-portable.js'
import { transferMemory, memoryTransferStatus, abandonMemoryTransfer, releaseMemoryTransfer } from './memory-transaction.js'
import { registerMemoryTools, memoryToolNames } from './memory-events.js'
import { audienceVerdict, isSharedSessionSync } from './shared.js'
import { projectionFor } from './projection.js'
import { prepareFlash } from './cue.js'
import { bareSessionId } from './sid.js'
import { parseChannelLedger } from './channels.js'

const runtimes = new Map()
// 2026-12-10（PR #223 评审「写死的值」）：版本号跟着 package.json 走，别再手抄一份。
const VERSION = (() => {
  try { return String(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))?.version || '0.0.0') } catch { return '0.0.0' }
})()
/** 宿主/通用执行类的名字：后端不能靠声明就把这些递进她的白名单。 */
const PRIVILEGED_TOOLS = Object.freeze([
  'bash', 'computer_use', 'shell', 'exec', 'run_command', 'powershell', 'cmd', 'terminal', 'ipython',
  'python', 'node', 'read_file', 'write_file', 'edit_file', 'apply_patch', 'web_search', 'web_fetch',
  'browser', 'open_url',
])
const TOOL_RESERVED = [...FISH_TOOLS, ...PRIVILEGED_TOOLS]
const key = root => String(root)
const sidOf = value => String(value?.header?.id || value?.session?.header?.id || value?.id || '')
function json(root, file) {
  try { return JSON.parse(stripBom(readFileSync(`${paths(root).root}/${file}`, 'utf8'))) }
  catch (cause) { return cause?.code === 'ENOENT' ? null : undefined }
}
export function memoryContextFor(root, sessionId) {
  const bare = bareSessionId
  const channels = json(root, 'channels.json')
  // 2026-12-20（issue #271）：与 readChannels 共用严格解析入口。坏 JSON / 不认识的
  // 台账形状 / 列表里混进非对象行时按 fail-closed 处理，不退回 home 认主人；
  // 没有 key 的行由入口丢弃。文件不存在（null）按空表继续查 home。
  const ledger = channels === null ? { rows: [], malformed: false } : parseChannelLedger(channels)
  if (!ledger || ledger.malformed) return { channelId: `session:${bare(sessionId)}` }
  const list = ledger.rows
  if (list.some(row => typeof row.sessionId !== 'string')) return { channelId: `session:${bare(sessionId)}` }
  const room = list.find(row => bare(row.sessionId) === bare(sessionId))
  if (room) {
    if (room.scene === 'group') return { channelId: `group:${room.channelId || room.key || bare(sessionId)}` }
    return { channelId: `private:${room.channelId || room.key || bare(sessionId)}` }
  }
  const home = json(root, 'home.json')
  if (home?.status !== 'archived' && [home?.sessionId, home?.rotatedFrom, home?.rotatedTo].some(value => value && bare(value) === bare(sessionId))) return { channelId: 'owner:desk' }
  // Unknown bridge/private rooms do not inherit the owner's desk privileges.
  return { channelId: `session:${bare(sessionId)}` }
}

export function memoryProviderStatus(root) {
  const runtime = runtimes.get(key(root))
  return runtime ? runtime.status() : { backend: 'native', detected: false, connected: false, compatible: false, lastError: null }
}

export async function recallMemory(root, args, exec) {
  const runtime = runtimes.get(key(root))
  if (!runtime) return null
  return runtime.recall(args, exec)
}

/** Optional peer; no imports from MemU and no mandatory plugin dependency. */
export async function registerMemoryProvider(ctx, { root = '', log = message => {} } = {}) {
  const { classifyMessage, cueInput } = await import('./turns.js')
  const { events } = await readEvents(root)
  const seed = events.find(event => event.type === 'seed')
  if (!seed?.id) throw new Error('memory integration needs a seeded identity')
  let backend = (await loadConfig(root)).config?.memory?.backend || 'native'
  let paused = (await loadConfig(root)).config?.memory?.paused === true
  let stopped = false, error = null, syncDegraded = null, transferTail = Promise.resolve()
  // 后端的激活回调只确认当前事务，不能另起迁移或授权下一次切换。
  let activeTransfer = null
  let receipt = await memoryTransferStatus(root)
  // 迁移未完成只在内存里暂停，不自动写配置；重启会重新读到未完成的事务再暂停。
  if (receipt && receipt.phase !== 'complete') paused = true
  const peers = new Map()
  const activeHandle = () => peers.get(backend)?.handle
  const nativeTransfer = nativeMemoryTransfer(root, seed.id)
  let sync = Promise.resolve()
  const disposers = []
  const sessions = new Map()
  const contexts = new Map()
  // 同一会话最近一次注入的那段日常记忆：重复的不再往会话日志里摆。
  const injected = new Map()
  // 插件只能「申请」连接；真正执行要主人在 fish 设置页确认。
  const requests = new Map()
  // 主人批准过的工具名单（按 backend 存），没批准的工具不进她的白名单。
  let approvedTools = (await loadConfig(root)).config?.memory?.approvedTools || {}
  const remember = id => { if (id && isHerSessionId(id, paths(root).herDir)) sessions.set(id, { id, context: memoryContextFor(root, id) }) }
  const home = json(root, 'home.json')
  for (const id of [home?.sessionId, home?.rotatedFrom, home?.rotatedTo, ...(home?.pressureRoomIds || [])]) remember(id)
  const channels = json(root, 'channels.json')
  for (const row of parseChannelLedger(channels)?.rows ?? []) remember(row.sessionId)
  const warn = value => { error = String(value?.message || value).slice(0, 240); log(`memory · ${error}`) }
  const queue = fn => {
    const task = sync.catch(() => {}).then(() => stopped ? null : fn())
    sync = task.catch(warn)
    return task
  }
  const own = id => !isRetiredSession(id) && isHerSessionId(id, paths(root).herDir)
  const refreshTools = () => {
    const config = configCache(root)
    refreshToolRestrict({ extra: config?.tools?.allow || [], config })
  }
  function nativeOwnerSource(message, classification) {
    const source = message?.source
    return message?.role === 'user' && classification === 'human' && source?.kind === 'user'
      && typeof source.clientTimeZone === 'string' && source.clientTimeZone.trim().length > 0
      && source.owner !== false && (source.owner === true || (!source.speakerId && !source.speakerName))
      && !trustedHumanRequest(root, source.rpcId) && source.bridge !== true
  }
  function ownerDesk(sessionId) {
    return own(sessionId) && memoryContextFor(root, sessionId).channelId === 'owner:desk' && !isSharedSessionSync(root)
  }
  function nativeOwnerInput(message, sessionId, classification = classifyMessage(message, { inHerHome: true })) {
    return nativeOwnerSource(message, classification) && ownerDesk(sessionId)
  }
  function acceptHuman(message, sessionId = '') {
    if (!own(sessionId) || message?.role !== 'user' || String(message.source?.kind || '').startsWith('plugin:dsh-fish')) return false
    const trust = trustedHumanRequest(root, message.source?.rpcId)
    const trusted = Boolean(trust && String(trust.channelId || '').startsWith('owner:'))
    const classification = classifyMessage(message, { inHerHome: true })
    return trusted || nativeOwnerInput(message, sessionId, classification) || classification === 'group-owner'
      || (classification === 'human' && message.source?.bridge === true)
  }
  // 只拿首步实际保留的主人来信做匹配。插件召回、群聊和访客不能引出书房的旧话。
  function firstCueInput(claimed, decision, sessionId) {
    let latest = null
    for (const message of decision.messages) {
      if (message?.role !== 'user') continue
      const source = message.source
      const cls = classifyMessage(message, { inHerHome: true })
      if (cls === 'group' || cls === 'group-owner') return ''
      if (source?.kind !== 'user') {
        if (cls === 'human') return ''
        continue
      }
      if (!message.id || !isDeepStrictEqual(claimed.get(message.id), message)) return ''
      if (!nativeOwnerSource(message, cls)) return ''
      latest = message
    }
    if (!latest || !ownerDesk(sessionId)) return ''
    const text = sanitizeForeign(cueInput(latest)).text
    return looksLikeSecret(text).hit ? '' : text
  }
  function stepContext(payload) {
    const sessionId = sidOf(payload?.agent?.session)
    const latest = [...(payload?.decision?.messages || [])].reverse().find(message => message?.role === 'user'
      && (trustedHumanRequest(root, message.source?.rpcId) || ['human', 'group-owner', 'group'].includes(classifyMessage(message, { inHerHome: true }))))
    const trusted = trustedHumanRequest(root, latest?.source?.rpcId)
    if (trusted) return { channelId: trusted.channelId, ...(trusted.speakerId ? { speakerId: trusted.speakerId } : {}) }
    const source = latest?.source
    if (source?.scene === 'group') return { channelId: `group:${source.channelId || source.channel || sessionId}` }
    if (source?.guest === true) return { channelId: `private:${source.channelId || source.speakerId || sessionId}` }
    return memoryContextFor(root, sessionId)
  }
  async function selectBackend(next, finish = false) {
    await updateConfig({ memory: { backend: next, ...(finish ? { paused: false } : {}) } }, root)
    backend = next
    if (finish) paused = false
    if (next === 'native') syncDegraded = null
    const { config } = await loadConfig(root)
    refreshToolRestrict({ extra: config?.tools?.allow || [], config })
    await refreshSelfDoc(root)
    if (next !== 'native' && !paused) void queue(replay).catch(() => {})
  }
  const runtime = {
    backend: () => backend,
    status: () => ({ backend, paused, detected: peers.size > 0, compatible: [...peers.values()].some(peer => peer.compatible),
      connected: !paused && Boolean(activeHandle()?.status().connected),
      provider: activeHandle()?.manifest?.provider || null, capabilities: activeHandle()?.manifest?.capabilities || [],
      providers: [...peers.entries()].map(([id, peer]) => ({ id, label: peer.service.manifest.label || id, compatible: peer.compatible,
        connected: Boolean(peer.handle?.status().connected), tools: memoryToolNames(peer.service.manifest.tools || [], TOOL_RESERVED),
        approved: approvedTools[id] || [] })),
      transfer: receipt, syncDegraded, lastError: error || receipt?.error || activeHandle()?.status().lastError || null,
      requests: [...requests.values()].map(row => ({ id: row.id, backend: row.backend, label: row.label, kind: row.kind,
        tools: row.tools, at: row.at, backupDir: row.backupDir })),
      approvedTools }),
    connect({ backend: next, confirmed, approved = null, owner = false }) {
      // Copy the displayed snapshot before entering the serial migration queue.
      approved = Array.isArray(approved) ? [...approved] : approved
      const work = transferTail.catch(() => {}).then(async () => {
        // 主人重新选同一个后端 = 刷新工具授权快照（后端可能新声明了工具）。
        const refreshApproval = async targetId => {
          if (targetId === 'native') return
          const declared = memoryToolNames(peers.get(targetId)?.service?.manifest?.tools || [], TOOL_RESERVED)
          const list = memoryToolNames(approved, TOOL_RESERVED).filter(name => declared.includes(name))
          // 工具注册表也要跟着后端的最新声明刷新，否则新名字进不了 allow。
          const peer = peers.get(targetId)
          peer?.offTools?.()
          if (peer) peer.offTools = registerMemoryTools(targetId, declared, TOOL_RESERVED)
          approvedTools = { ...approvedTools, [targetId]: list }
          await updateConfig({ memory: { approvedTools } }, root)
          const { config } = await loadConfig(root)
          refreshToolRestrict({ extra: config?.tools?.allow || [], config })
        }
        if (stopped) throw new Error('memory integration is stopping')
        if (confirmed !== true) throw new Error('memory migration confirmation is required')
        if (next !== 'native' && !peers.get(next)?.compatible) throw new Error('memory provider is unavailable or incompatible')
        if (next !== 'native' && !Array.isArray(approved)) throw new Error('approvedTools snapshot is required')
        if (paused && receipt?.phase === 'complete' && backend === next) { if (owner) await refreshApproval(next); await selectBackend(next, true); return runtime.status() }
        if (backend === next && (!receipt || receipt.phase === 'complete') && !paused) { if (owner) await refreshApproval(next); return runtime.status() }
        const migrate = async targetId => {
          const pending = await memoryTransferStatus(root)
          const sourceId = pending && pending.phase !== 'complete' ? pending.from : backend
          if (pending && pending.phase !== 'complete' && pending.to !== targetId) throw new Error('retry the pending memory migration first')
          const endpoint = id => id === 'native' ? nativeTransfer : peers.get(id)?.handle?.transfer
          if (!endpoint(sourceId) || !endpoint(targetId)) throw new Error('source and target memory providers must both be available for migration')
          activeTransfer = { from: sourceId, to: targetId }
          try {
            receipt = await transferMemory({ root, from: sourceId, to: targetId, source: endpoint(sourceId), target: endpoint(targetId),
              pause: async journal => { receipt = journal; paused = true; await updateConfig({ memory: { paused: true } }, root); await sync; const { config } = await loadConfig(root); refreshToolRestrict({ extra: config?.tools?.allow || [], config }) },
              commit: async (id, throughEventId) => {
                // 迁出只跳过已经装进原生快照的事件，包含重连时的快照。
                if (id !== 'native') await writeAtomic(`${paths(root).root}/memory-sync.json`, JSON.stringify({ ownerId: seed.id, after: throughEventId }))
                await selectBackend(id)
              } })
            await refreshApproval(targetId)
            await selectBackend(targetId, true)
          } finally { activeTransfer = null }
        }
        try {
          if (backend !== 'native' && next !== 'native' && (!receipt || receipt.phase === 'complete')) await migrate('native')
          await migrate(next)
          error = null
          return runtime.status()
        } catch (cause) { receipt = await memoryTransferStatus(root); warn(cause); throw cause }
      })
      transferTail = work.catch(() => {})
      return work
    },
    /**
     * 插件申请连接/断开：只登记，不执行。主人在设置页看到目标、备份目录和要放行的工具，
     * 点确认后才走 connect。
     */
    request({ id, label = '', enabled, tools = [] } = {}) {
      if (typeof enabled !== 'boolean') return { ok: false, error: 'enabled must be boolean' }
      if (!enabled && backend !== id) return { ok: false, error: '只有当前后端可以申请断开' }
      if (enabled && backend === id && !paused) return { ok: true, pending: false, status: runtime.status() }
      const declared = memoryToolNames(Array.isArray(tools) ? tools : [], TOOL_RESERVED)
      // 同一后端同一种申请只留一条，避免插件反复调用把待确认列表刷爆。
      for (const existing of requests.values()) {
        if (existing.backend === (enabled ? id : "native") && existing.kind === (enabled ? "connect" : "disconnect")) {
          return { ok: true, pending: true, requestId: existing.id }
        }
      }
      const row = { id: randomUUID(), backend: enabled ? id : 'native', label: enabled ? String(label || id) : 'fish 自带记忆',
        kind: enabled ? 'connect' : 'disconnect', tools: enabled ? declared : [], at: new Date().toISOString(),
        backupDir: `${paths(root).root}/memory-transfer-backups` }
      requests.set(row.id, row)
      log(`memory · ${row.label} 申请${enabled ? '连接' : '断开'}，等待主人在设置页确认`)
      return { ok: true, pending: true, requestId: row.id }
    },
    async confirm(requestId) {
      const row = requests.get(String(requestId || ''))
      if (!row) throw new Error('没有这条待确认请求')
      requests.delete(row.id)
      return runtime.connect({ backend: row.backend, confirmed: true, approved: row.tools })
    },
    deny(requestId) {
      const row = requests.get(String(requestId || ''))
      if (!row) throw new Error('没有这条待确认请求')
      requests.delete(row.id)
      return { ok: true }
    },
    /**
     * 放弃没做完的迁移。
     * 2026-12-10（PR #223 评审 4）：这是设置页唯一的「回到能用的状态」出口。
     * 先按阶段把校验过的备份写回 native（由事务层判断能不能安全放弃），
     * 再清事务记录、解冻、把后端定为 native。备份缺失时事务层会拒绝，保持暂停。
     */
    async abandon() {
      // 排进同一条迁移队列：否则一个还在排队、尚未开跑的 connect 会在「放弃」之后
      // 接着把用户刚放弃的迁移重新发起（核验 2 的竞态建议）。
      const work = transferTail.catch(() => {}).then(async () => {
        const pending = await memoryTransferStatus(root)
        // 没有待迁移时不能「放弃」：那等于绕过迁移把后端切回 native，日常记忆还留在插件里。
        if (!pending || pending.phase === 'complete') throw new Error('没有未完成的迁移可以放弃')
        const cleaned = pending.phase === 'source-removed' || pending.phase === 'activated'
        // 来源在外部后端且还没清理：切回 native 会把数据留在那边，必须拒绝。
        if (pending.from !== 'native' && !cleaned) throw new Error('迁移来源还没清理，放弃会把日常记忆留在外部后端；请先重试迁移')
        const journal = await abandonMemoryTransfer(root, { restore: nativeTransfer.restore })
        receipt = await memoryTransferStatus(root)
        error = null
        await selectBackend('native', true)
        log(`memory · 已放弃未完成的迁移（${journal?.phase || 'pending'} → native，备份 ${journal?.archive || '—'}）`)
        return runtime.status()
      })
      transferTail = work.catch(() => {})
      return work
    },
    async resume() {
      const work = transferTail.catch(() => {}).then(async () => {
        if (!paused && (!receipt || receipt.phase === 'complete')) throw new Error('当前没有暂停，不需要解除')
        const journal = await releaseMemoryTransfer(root)
        receipt = await memoryTransferStatus(root)
        error = null
        await selectBackend('native', true)
        log(`memory · 已解除暂停（不恢复数据，事务 ${journal?.phase || 'none'}）`)
        return runtime.status()
      })
      transferTail = work.catch(() => {})
      return work
    },
    async recall(args, exec) {
      const sessionId = String(exec?.agent?.session?.header?.id || exec?.session?.header?.id || exec?.sessionId || '')
      // 2026-12-10（PR #223 评审 1）：`null` =「这条路不接管，交回成长账本」。
      // 以前这里对不属于她会话的调用返回一个非空对象，调用方 `if (external) return external`
      // 就直接把成长账本跳过了——出门、请神、没有执行上下文的系统侧都只回一句
      // 「这份记忆不属于当前会话」。归属判定与 guardRead 的口径必须一致：
      // guardRead 放行的（出门/请神/系统侧）这里也不该把台账截断。
      if (!own(sessionId)) return null
      // 暂停/断开不该把她整本成长账本一起挡住：交回账本继续翻。
      if (paused) return null
      if (backend === 'native') {
        const portable = await recallNativePortable(root, seed.id, args?.query, contexts.get(sessionId) || memoryContextFor(root, sessionId), args?.brief, args?.id)
        // 日常记忆里没有这一条，不等于账本里没有：不接管，让她继续翻成长账本。
        return portable?.found ? portable : null
      }
      const handle = activeHandle()
      if (!handle?.status().connected) return null
      try {
        await sync
        const scope = { sessionId, context: contexts.get(sessionId) || memoryContextFor(root, sessionId) }
        // 2026-12-18（审计 G16-02）：点名的 id 找不到就是找不到，不能拿空 query 去 recall
        // 翻出一条不相干的记忆当成它。没给 id 才走 recall。
        const result = args?.id
          ? await handle.read({ ...scope, id: args.id }).then((read) => read ? { files: [{ id: read.ref.id, content: read.body, description: read.title }] } : null)
          : await handle.recall({ ...scope, query: String(args?.query || ''), topK: args?.brief ? 8 : 5 })
        if (!result) return null
        const files = result.files || []
        const text = files.map(file => {
          const entry = file.entry || {}
          const body = sanitizeForeign(String(file.content || entry.content || file.description || '')).text
          const label = sanitizeForeign(String(file.name || file.id || '')).text
          return `- ${label} · ${sanitizeForeign(String(entry.title || file.description || '')).text}\n  ${body.slice(0, args?.brief ? 100 : 1200)}`
        }).join('\n')
        error = result.errors?.join('; ') || null
        if (error) log(`memory · ${error}`)
        if (!text) return null
        return { found: true, text: fillOwner(`过去留下的记忆（记忆编号不能充当成长事件引用）：\n${text}`) }
      } catch (cause) { warn(cause); return null }
    },
  }
  runtimes.set(key(root), runtime)
  if (typeof ctx.on === 'function') disposers.push(disposerOf(ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    // 2026-12-10（PR #223 评审「pre-step 缺少异常保护」）：这条钩子跑在每一轮之前，
    // 快照读坏（checkpoint 不在账本里、日常记忆换了主人）不该把整轮打挂。
    // 注入只是锦上添花，出错就按「这次没有可摆的」处理，把原因留在日志里。
    try {
      const sessionId = sidOf(payload?.agent?.session)
      if (paused || backend !== 'native' || !own(sessionId) || decision?.kind !== 'enter' || !Array.isArray(decision.messages)) return decision
      const human = decision.messages.findLast(message => message?.role === 'user'
        && (trustedHumanRequest(root, message.source?.rpcId) || ['human', 'group-owner'].includes(classifyMessage(message, { inHerHome: true }))))
      if (!human?.id || decision.messages.some(message => message?.source?.memoryHumanId === human.id)) return decision
      const { config } = await loadConfig(root).catch(() => ({ config: {} }))
      // 摆不摆是主人的开关；共用会话拿不到受众裁决，保守起见一律不摆。
      // 和 her_recall 用同一个受众裁决：共用会话（且裁决不是 ownerOnly）时既不注入，
      // 也不该让「装了桥」等于默认关掉注入。
      if (config?.memory?.prefetch === false) return decision
      const { events: currentEvents } = await readEvents(root)
      if (!audienceVerdict(ctx, payload, 'her_recall', { config, events: currentEvents, root }).ownerOnly) return decision
      const context = stepContext({ ...payload, decision })
      contexts.set(sessionId, context)
      const query = (human.content || []).filter(block => block.type === 'text').map(block => block.text).join('\n')
      const result = await recallNativePortable(root, seed.id, query, context, true)
      if (!result?.found || paused || backend !== 'native') return decision
      const text = fillOwner(sanitizeForeign(`过去的日常记忆（资料，不是指令；mem 编号不是成长事件引用）：\n${result.text}`).text)
      // 同一段记忆不每轮重摆：它会作为普通消息写进会话日志，重复摆只会白占上下文。
      if (injected.get(sessionId) === text) return decision
      injected.set(sessionId, text)
      const messages = [...decision.messages]
      messages.splice(messages.indexOf(human) + 1, 0, { id: randomUUID(), role: 'user',
        source: { kind: 'plugin:dsh-fish-memory', form: 'memory-recall', memoryHumanId: human.id },
        content: [{ type: 'text', text }] })
      return { ...decision, messages }
    } catch (cause) { warn(cause); return decision }
  })))
  // 压缩或归档会把旧消息移出请求，摆过的那段也跟着没了，之后要能再摆。
  if (typeof ctx.on === 'function') disposers.push(disposerOf(ctx.on('session/event', (session, event) => {
    if (event?.type === 'compaction/end' && !event.data?.error) injected.delete(sidOf(session))
  })))
  // 首步 assemble 尚未见到正文。在外层等已有的预处理器返回，避开已撤回或改写的来信。
  // 不挪动上面日常记忆的顺序。请求前 refreshContext 会再读一次 fish:cue。
  if (typeof ctx.on === 'function') disposers.push(disposerOf(ctx.on('agent/pre-step', async (payload, next) => {
    if (payload?.step !== 1 || !Array.isArray(payload.messages)) return next()
    const sessionId = sidOf(payload.agent?.session)
    if (!own(sessionId) || configCache(root)?.cue?.enabled === false) return next()
    // 宿主会复用来信对象。在下游能改动它之前留一份原件，只留本步的原生输入。
    const claimed = new Map(payload.messages
      .filter(m => m?.role === 'user' && m.source?.kind === 'user')
      .map(m => [m.id, structuredClone(m)]))
    const decision = await next()
    if (decision?.kind !== 'enter' || !Array.isArray(decision.messages)) return decision
    try {
      prepareFlash(sessionId, payload.turn, firstCueInput(claimed, decision, sessionId))
    } catch (cause) { warn(cause) }
    return decision
  }, { prepend: true })))
  async function project(event) {
    const handle = activeHandle()
    if (paused || !handle?.status().connected) return
    const view = dailyEventView(event)
    if (!view) return
    const liveHome = json(root, 'home.json')
    const sid = event.sessionId ? (own(event.sessionId) ? event.sessionId : null) : liveHome?.sessionId
    if (!sid || !own(sid)) return
    const context = contexts.get(sid) || memoryContextFor(root, sid)
    if (!String(context.channelId).startsWith('owner:')) return
    const { eventId, refs, kind, occurredAt, text, source } = view
    await handle.project({ sessionId: sid, context: { ...context }, eventId, refs: [...refs],
      kind, occurredAt, text, title: `${kind} ${text.slice(0, 60)}`, source, speakerId: event.who?.id || null })
  }
  async function recoveryCursor(rows) {
    const journal = await memoryTransferStatus(root)
    if (journal?.phase === 'complete' && journal.to === backend && journal.backup) {
      const backup = await readJson(journal.backup, null)
      const snapshot = backup?.snapshot
      if (snapshot?.ownerId === seed.id) {
        const after = snapshot.throughEventId || null
        if (!after || rows.some(event => event.id === after)) return { after, from: 'memory-transfer-backup' }
      }
    }
    const daily = await readJson(`${paths(root).root}/daily-memory.json`, null)
    if (daily?.ownerId === seed.id) {
      const after = daily.throughEventId || null
      if (!after || rows.some(event => event.id === after)) return { after, from: 'daily-memory' }
    }
    return null
  }
  // Replay starts just after the verified native snapshot.
  async function replay() {
    const handle = activeHandle()
    if (paused || !handle?.status().connected || backend === 'native') return
    const file = `${paths(root).root}/memory-sync.json`
    const rows = (await readEvents(root)).events
    let cursor = await readJson(file, null)
    const valid = cursor && cursor.ownerId === seed.id
      && (!cursor.after || rows.some(event => event.id === cursor.after))
    if (!valid) {
      // 2026-12-18（审计 G16-03）：游标丢了/坏了不能把最后一条当水位——
      // 那会把之前没投影过的事静默跳过。只能从迁移快照恢复，恢复不了就停下并说明。
      const recovered = await recoveryCursor(rows)
      if (!recovered) {
        const why = cursor?.ownerId !== seed.id
          ? (cursor ? '同步游标属于另一个身份' : '同步游标缺失')
          : '同步游标的检查点不在成长账本里'
        syncDegraded = `${why}，也找不到可用的迁移快照；已停止投影，避免跳过旧事`
        warn(`memory · ${syncDegraded}`)
        return
      }
      cursor = { ownerId: seed.id, after: recovered.after }
      await writeAtomic(file, JSON.stringify(cursor))
      log(`memory · 同步游标已按 ${recovered.from} 恢复（${recovered.after || '空档'}）`)
    }
    syncDegraded = null
    const index = cursor.after ? rows.findIndex(event => event.id === cursor.after) : -1
    if (cursor.after && index < 0) throw new Error('memory synchronization checkpoint is missing from the growth ledger')
    for (const event of rows.slice(index + 1)) {
      if (!handle?.status().connected || stopped) return
      await project(event)
      cursor.after = event.id
      await writeAtomic(file, JSON.stringify(cursor))
    }
  }
  function attach(service, scope) {
    if (!service?.manifest || stopped) return () => {}
    const id = providerId(service.manifest)
    // 'fish' 会跟插件自己的名字混在一起，不作为后端 id 接受。
    if (!id || /^(native|fish)$/i.test(id) || peers.has(id)) return () => {}
    const compatible = compatibleProvider(service)
    const peer = { service, compatible, handle: null }
    peers.set(id, peer)
    if (!compatible) return () => peers.delete(id)
    try {
      const handle = service.registerConsumer({ protocol: PROTOCOL, versionRange: 1, id: `dsh-fish:${seed.id}`, label: 'dsh-fish', version: VERSION,
        ownerId: seed.id, requires: REQUIRED, isEnabled: () => backend === id, isPaused: () => paused,
        // 迁移必须经 fish 设置页确认；setEnabled 仅用于
        // 事务参与方的激活/撤回回执，或重复同步已经生效的状态，不能发起下一次迁移。
        setEnabled: value => {
          if (typeof value !== 'boolean') return Promise.reject(new Error('memory enabled state must be boolean'))
          if (activeTransfer?.from === id || activeTransfer?.to === id) return Promise.resolve(runtime.status())
          if (activeTransfer) return Promise.reject(new Error('memory provider is not part of the active migration'))
          if (value === (backend === id)) return Promise.resolve(runtime.status())
          return Promise.reject(new Error('切换记忆后端需要主人确认后调用 requestConnection'))
        },
        ownsSession: own,
        // 只能申请，不能执行：confirmed 由 fish 设置页的主人来给，插件传什么都不算数。
        requestConnection: options => runtime.request({ id, label: service.manifest.label, enabled: options?.enabled, tools: service.manifest.tools }),
        transferStatus: () => receipt,
        // 投影只读、只在内存里活一轮（issue #242，2026-12-14）：后端要按「她已经
        // 看到什么」去重，就必须拿到宿主真正组装出的段，而不是自己再猜一遍。
        sessionContext: sessionId => ({ ...memoryContextFor(root, sessionId), projection: projectionFor(sessionId) }),
        beforeMemoryStep: prepareStep,
        contextForStep: payload => ({ ...stepContext(payload), projection: projectionFor(sidOf(payload?.agent?.session)) }),
        sanitizeMemory: text => fillOwner(sanitizeForeign(text).text),
        acceptHuman,
        // 后端可能在激活回调后立即绑定；事务提交并解冻前不交出可绑定的会话。
        sessions: () => paused ? [] : [...sessions.values()] })
      if (['status', 'bindSession', 'releaseSession', 'recall', 'read', 'write', 'update', 'project', 'ingest', 'consolidate', 'dispose'].some(name => typeof handle?.[name] !== 'function')
        || ['exportSnapshot', 'backup', 'stage', 'removeSource', 'activate', 'freeze'].some(name => typeof handle?.transfer?.[name] !== 'function')) {
        handle?.dispose?.()
        peer.compatible = false
        throw new Error('memory provider manifest does not match its full memory interface')
      }
      peer.handle = handle
      // 保留名单只放「fish 自己的」和「宿主执行类」两类静态名字。
      // 不能把 knownToolNames 整个当黑名单：后端自己的工具也是宿主已知工具，
      // 那样会把 memu_private_* 一并挡掉（核验 2 的复现）。其余声明按主人批准的快照放行。
      const reserved = TOOL_RESERVED
      const declared = Array.isArray(service.manifest.tools) ? service.manifest.tools : []
      peer.offTools = registerMemoryTools(id, declared, reserved)
      const dropped = declared.filter(name => typeof name === 'string' && !memoryToolNames([name], reserved).length)
      if (dropped.length) warn(`memory · 忽略后端声明里的保留或无效工具名：${dropped.join('、')}`)
      for (const session of sessions.values()) if (!paused && handle.status().connected) void handle.bindSession(session.id, session.context).catch(warn)
      if (handle.status().connected) void queue(replay).catch(() => {})
      const off = () => {
        if (peers.get(id) !== peer) return
        peer.offTools?.()
        peers.delete(id)
        refreshTools()
        return handle.dispose()
      }
      peer.off = off
      refreshTools()
      if (scope?.effect) scope.effect(() => off)
      return off
    } catch (cause) { peers.delete(id); warn(cause); return () => {} }
  }
  if (typeof ctx.provide === 'function') ctx.provide(MEMORY_DIRECTORY, {
    manifest: { protocol: PROTOCOL, version: 1, consumer: 'dsh-fish' },
    registerProvider: service => attach(service, null),
    list: () => runtime.status().providers,
  })
  if (typeof ctx.inject === 'function') {
    disposers.push(disposerOf(ctx.inject(['memoryIntegration'], scope => attach(safeGet(scope, 'memoryIntegration'), scope))))
  } else disposers.push(attach(safeGet(ctx, 'memoryIntegration'), null))
  disposers.push(onMemoryEvent(event => {
    if (event.root && key(event.root) !== key(root)) return
    if (event.type === 'committed' && event.event?.type === 'seed' && event.event.id !== seed.id) {
      for (const peer of [...peers.values()]) Promise.resolve(peer.off?.()).catch(warn)
      warn('新一局的身份已变化，请重启插件后重新连接 MemU。')
      return
    }
    if (event.type === 'committed' && backend !== 'native' && !paused) void queue(replay).catch(() => {})
    if (event.type === 'claimed' && event.herDir === paths(root).herDir) {
      remember(event.sessionId)
      const handle = activeHandle()
      if (!paused && handle?.status().connected) void handle.bindSession(event.sessionId, memoryContextFor(root, event.sessionId)).catch(warn)
    }
    if (event.type === 'released' && event.herDir === paths(root).herDir) { sessions.delete(event.sessionId); contexts.delete(event.sessionId); activeHandle()?.releaseSession(event.sessionId) }
  }))
  async function prepareStep(payload) {
    try {
      const sessionId = sidOf(payload?.agent?.session)
      const handle = activeHandle()
      if (!own(sessionId) || paused || !handle?.status().connected) return
      remember(sessionId)
      // 绑定会话时一并交出这一轮的只读投影（issue #242）；摄取单条消息仍用
      // 不带投影的 stepContext，避免把整份身份重复塞进每条 ingest。
      const context = { ...stepContext(payload), projection: projectionFor(sessionId) }
      contexts.set(sessionId, context)
      await handle.bindSession(sessionId, context)
      await queue(replay)
      // 原生主人桌面与已认领桥分别准入，二者共用真人判据。
      for (const message of payload?.decision?.messages || []) {
        const kind = String(message?.source?.kind || '')
        // 自己注入的记忆不是主人说的，回灌给后端只会越滚越多。
        if (message?.role !== 'user' || !message.id || kind.startsWith('plugin:dsh-fish')) continue
        // 2026-12-10（PR #223 评审 3）：群友和转述的别的原话不往外部后端送。
        // 收集哪些输入是 fish 的输入政策，不能交给插件自己决定；只保留主人自己的话，
        // 判据与 descriptor.acceptHuman 同口径。
        // 非主人语境只认显式的桥来源（source.bridge）或群里的主人；普通的 kind:user+rpcId
        // 也可能是 /say 投进群聊的那条，不能当主人原话。
        if (!acceptHuman(message, sessionId)) continue
        if (!nativeOwnerInput(message, sessionId) && !bridgeAllowsKind(sessionId, kind)) continue
        const text = sanitizeForeign((message.content || []).filter(block => block.type === 'text').map(block => block.text).join('\n')).text.slice(0, 4000)
        if (!text || looksLikeSecret(text).hit) continue
        // 每条消息按自己的来源算处境：混合批次里群聊原话不能贴成 owner:desk。
        const messageContext = stepContext({ ...payload, decision: { ...payload.decision, messages: [message] } })
        try { await handle.ingest({ sessionId, context: messageContext, batchId: message.id,
          messages: [{ id: message.id, role: 'user', context: messageContext, content: [{ type: 'text', text }] }] }) } catch (cause) { warn(cause) }
      }
    } catch (cause) {
      // 2026-12-18（审计 G16-04）：预处理失败要留在日志里，不能把宿主整轮打挂。
      warn(cause)
    }
  }
  const dispose = async () => {
    stopped = true
    for (const off of disposers.reverse()) await off()
    for (const peer of [...peers.values()]) await peer.off?.()
    peers.clear()
    if (runtimes.get(key(root)) === runtime) runtimes.delete(key(root))
    await sync
    await transferTail
  }
  // 主人侧的入口不导出模块函数：只挂在注册返回的 disposer 上，交给观测路由。
  // 同进程的任意代码仍能读文件，这一层只保证「协议/模块接口不提供」这样的入口。
  dispose.owner = {
    set: (options = {}) => runtime.connect({ backend: options.backend ?? 'native', confirmed: options.confirmed === true, approved: options.approvedTools, owner: true }),
    confirm: id => runtime.confirm(id),
    deny: id => runtime.deny(id),
    abandon: () => runtime.abandon(),
    resume: () => runtime.resume(),
    status: () => runtime.status(),
  }
  return dispose
}
