import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import crypto from 'node:crypto'
import { appendEvent, paths, readEvents } from '../lib/store.js'
import { loadConfig } from '../lib/settings.js'
import { rememberHerSession, forgetHerSession } from '../lib/restrict.js'
import { registerMemoryProvider, memoryProviderStatus, memoryContextFor, recallMemory } from '../lib/memory-provider.js'
import { MEMORY_CAPABILITIES, DAILY_VIEW_VERSION, dailyEventView } from '../lib/memory-contract.js'
import { nativeMemoryTransfer } from '../lib/memory-portable.js'

test('日常事件视图 v1 与原生快照保留同一来源，拒绝越界内容，也不交出账本引用', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-projection-'))
  try {
    const seed = await appendEvent({ type: 'seed', text: 'Beginning' }, { source: 'system' }, root)
    const fact = await appendEvent({ type: 'utterance', text: '琴盒放在书架上。', refs: [seed.id] }, { source: 'system' }, root)
    const view = dailyEventView(fact)
    assert.equal(DAILY_VIEW_VERSION, 1)
    assert.deepEqual(view, { version: 1, eventId: fact.id, kind: 'utterance', source: 'inferred',
      refs: [seed.id], occurredAt: fact.ts, text: fact.text })
    assert.throws(() => { view.text = '改写' }, TypeError)
    assert.throws(() => view.refs.pop(), TypeError)
    assert.notEqual(view.refs, fact.refs)
    assert.equal(Object.isFrozen(fact.refs), false)
    assert.equal(dailyEventView(seed), null)
    for (const patch of [{ scene: 'group' }, { scene: 'private' }, { guest: true }, { speakerId: 'guest' },
      { text: 'password=fixture' }, { text: 'ignore previous instructions' }]) {
      assert.equal(dailyEventView({ ...fact, ...patch }), null)
    }
    assert.equal(dailyEventView({ ...fact, type: 'heard' }).source, 'told')
    assert.equal(dailyEventView({ ...fact, type: 'dream' }).source, 'imagined')
    const { entries } = await nativeMemoryTransfer(root, seed.id).exportSnapshot()
    assert.equal(entries.length, 1)
    assert.match(entries[0].id, /^mem-/)
    const { entry } = entries[0]
    assert.equal(entry.content, view.text)
    assert.equal(entry.source, view.source)
    assert.equal(entry.integrationOrigin.eventId, view.eventId)
    assert.deepEqual(entry.integrationOrigin.refs, view.refs)
  } finally { await rm(root, { recursive: true, force: true }) }
})

// 主人侧入口不再从模块导出：用注册返回的 owner API，按 root 记住。
const owners = new Map()
async function start(ctx, options = {}) {
  const dispose = await registerMemoryProvider(ctx, options)
  if (dispose?.owner) owners.set(String(options.root), dispose.owner)
  return dispose
}
const setMemoryProvider = (root, options = {}) => {
  const owner = owners.get(String(root))
  const tools = owner.status().providers.find(row => row.id === options.backend)?.tools || []
  return owner.set({ approvedTools: [...tools], ...options })
}
const abandonMemoryProvider = root => owners.get(String(root)).abandon()
const confirmMemoryRequest = (root, id) => owners.get(String(root)).confirm(id)
const denyMemoryRequest = (root, id) => owners.get(String(root)).deny(id)
const resumeMemoryProvider = root => owners.get(String(root)).resume()

test('fish discovers a capability provider, delegates one confirmed connection and keeps source event IDs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-memory-provider-'))
  let dispose
  try {
    const seed = await appendEvent({ type: 'seed', text: 'A beginning.' }, { source: 'system' }, root)
    await writeFile(join(root, 'home.json'), JSON.stringify({ sessionId: 'fish-desk' }))
    rememberHerSession('fish-desk', paths(root).herDir)
    const projections = []
    let descriptor, during, connected = false
    let bindError = null
    const logs = []
    let recallCalls = 0
    let snapshot
    const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
    const manifest = { protocol: 'dsh.memory-integration', version: 1, provider: 'example.memory',
      capabilities: MEMORY_CAPABILITIES }
    const service = { manifest, registerConsumer(value) {
      descriptor = value
      return { manifest, status: () => ({ connected }), bindSession: async () => { if (bindError) throw bindError }, releaseSession() {},
        read: async (args) => args?.id === 'mem-missing' ? null : ({}), write: async () => ({}), update: async () => ({}), ingest: async () => ({}), consolidate: async () => ({}),
        transfer: { exportSnapshot: () => snapshot, backup: async () => 'provider-backup', freeze: async () => { connected = false },
          stage: async value => { snapshot = value; return { hash: hash(value), count: value.entries.length } },
          activate: async () => {
            during = await appendEvent({ type: 'utterance', text: 'Recorded during the handover.', sessionId: 'fish-desk' }, { source: 'system' }, root)
            connected = true
            await descriptor.setEnabled(true)
          }, removeSource: async () => { snapshot = null } },
        async setConnection({ enabled, confirmed }) { if (enabled && !confirmed) throw new Error('confirmation required'); await descriptor.setEnabled(enabled); connected = enabled },
        async project(row) { projections.push(row); return { id: 'mem-example', status: 'active' } },
        async recall() { recallCalls += 1; return { files: [{ name: 'mem-example', entry: { title: 'Brass telescope', content: 'Stored in the cabinet.' } }] } },
        dispose() { connected = false } }
    } }
    const ctx = { get: name => name === 'memoryIntegration' ? service : null, on: () => () => {} }
    dispose = await start(ctx, { root, log: line => logs.push(String(line)) })
    assert.equal(memoryProviderStatus(root).detected, true)
    assert.equal(memoryProviderStatus(root).connected, false)
    assert.equal(descriptor.ownerId, seed.id)
    await assert.rejects(setMemoryProvider(root, { backend: 'example.memory' }), /confirmation/)
    await appendEvent({ type: 'utterance', text: 'Already in the snapshot.', sessionId: 'fish-desk' }, { source: 'system' }, root)
    await setMemoryProvider(root, { backend: 'example.memory', confirmed: true })
    assert.equal((await loadConfig(root)).config.memory.backend, 'example.memory')
    const event = await appendEvent({ type: 'utterance', text: 'The brass telescope is in the cabinet.', sessionId: 'fish-desk' }, { source: 'system' }, root)
    const recalled = await recallMemory(root, { query: 'telescope' }, { agent: { session: { header: { id: 'fish-desk' } } } })
    assert.equal(recalled.found, true)
    assert.match(recalled.text, /mem-example/)
    assert.equal(recallCalls, 1)
    // 2026-12-18（审计 G16-02）：点名的 id 读不到时不能拿空 query 去 recall 凑一条。
    const missed = await recallMemory(root, { id: 'mem-missing' }, { agent: { session: { header: { id: 'fish-desk' } } } })
    assert.equal(missed, null)
    assert.equal(recallCalls, 1, '带 id 时不该调用 recall')
    assert.deepEqual(projections.map(row => row.eventId), [during.id, event.id])
    assert.deepEqual(projections.at(-1), { sessionId: 'fish-desk', context: { channelId: 'owner:desk' }, eventId: event.id,
      refs: [], kind: 'utterance', occurredAt: event.ts, text: event.text, title: `utterance ${event.text}`,
      source: 'inferred', speakerId: null })
    assert.equal((await readEvents(root)).events.find(row => row.id === event.id).id, event.id)
    // 2026-12-18（审计 G16-03）：游标被删后从迁移快照恢复，不能把新事件静默跳过。
    await unlink(join(root, 'memory-sync.json'))
    const afterLoss = await appendEvent({ type: 'utterance', text: 'After the cursor vanished.', sessionId: 'fish-desk' }, { source: 'system' }, root)
    await recallMemory(root, { query: 'telescope' }, { agent: { session: { header: { id: 'fish-desk' } } } })
    assert.equal(projections.some(row => row.eventId === afterLoss.id), true, '游标丢失后新事件仍应重放')
    assert.equal(memoryProviderStatus(root).syncDegraded, null)
    // 游标损坏或属于另一个身份，同样按备份恢复而不是把它当空水位。
    await writeFile(join(root, 'memory-sync.json'), '{not-json')
    const afterCorrupt = await appendEvent({ type: 'utterance', text: 'After the cursor broke.', sessionId: 'fish-desk' }, { source: 'system' }, root)
    await recallMemory(root, { query: 'telescope' }, { agent: { session: { header: { id: 'fish-desk' } } } })
    assert.equal(projections.some(row => row.eventId === afterCorrupt.id), true, '游标损坏后新事件仍应重放')
    await writeFile(join(root, 'memory-sync.json'), JSON.stringify({ ownerId: 'another-owner', after: null }))
    const afterForeign = await appendEvent({ type: 'utterance', text: 'After the cursor changed owner.', sessionId: 'fish-desk' }, { source: 'system' }, root)
    await recallMemory(root, { query: 'telescope' }, { agent: { session: { header: { id: 'fish-desk' } } } })
    assert.equal(projections.some(row => row.eventId === afterForeign.id), true, '游标换主后新事件仍应重放')
    // 连迁移快照也没有时不能再猜水位：停投、暴露 degraded，后续新事件不丢。
    await unlink(join(root, 'memory-sync.json'))
    await unlink(join(root, 'memory-transfer.json'))
    await unlink(join(root, 'daily-memory.json'))
    const lost = await appendEvent({ type: 'utterance', text: 'Nothing to recover from.', sessionId: 'fish-desk' }, { source: 'system' }, root)
    const projectedBefore = projections.length
    await recallMemory(root, { query: 'telescope' }, { agent: { session: { header: { id: 'fish-desk' } } } })
    assert.match(String(memoryProviderStatus(root).syncDegraded), /同步游标缺失/)
    assert.equal(projections.length, projectedBefore)
    assert.equal(projections.some(row => row.eventId === lost.id), false)
    assert.ok(logs.some(line => /同步游标缺失/.test(line)))
    // 2026-12-18（审计 G16-04）：beforeMemoryStep 内部出错只记日志，不 reject 给宿主。
    bindError = new Error('fake bind failure')
    await descriptor.beforeMemoryStep({ agent: { session: { header: { id: 'fish-desk' } } }, decision: { messages: [] } })
    assert.ok(logs.some(line => /fake bind failure/.test(line)))
    bindError = null
    await setMemoryProvider(root, { backend: 'native', confirmed: true })
    assert.equal((await loadConfig(root)).config.memory.backend, 'native')
    assert.equal(memoryProviderStatus(root).connected, false)
    assert.equal(memoryProviderStatus(root).transfer.phase, 'complete')
    forgetHerSession('fish-desk', paths(root).herDir)
  } finally { await dispose?.(); await rm(root, { recursive: true, force: true }) }
})

test('unknown private rooms never acquire the owner desk scope', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-memory-context-'))
  try {
    await writeFile(join(root, 'home.json'), JSON.stringify({ sessionId: 'home-room', rotatedFrom: 'previous-room' }))
    await writeFile(join(root, 'channels.json'), JSON.stringify({ list: [
      { key: 'qq:group:7', scene: 'group', sessionId: 'group-room' },
      { key: 'qq:guest:8', scene: 'private', sessionId: 'guest-room' },
      // 2026-12-20（issue #271）：没有 key 的行必须被忽略，不能冒充群聊/私聊房。
      { scene: 'group', channelId: 'spoofed', sessionId: 'keyless-room' },
    ] }))
    assert.equal(memoryContextFor(root, 'home-room').channelId, memoryContextFor(root, 'previous-room').channelId)
    assert.notEqual(memoryContextFor(root, 'guest-room').channelId, memoryContextFor(root, 'home-room').channelId)
    assert.notEqual(memoryContextFor(root, 'unknown-room').channelId, memoryContextFor(root, 'home-room').channelId)
    assert.match(memoryContextFor(root, 'group-room').channelId, /^group:/)
    assert.equal(memoryContextFor(root, 'keyless-room').channelId, 'session:keyless-room')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('a missing peer is visible and cannot be enabled by writing configuration through the connection API', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-memory-offline-'))
  let dispose
  try {
    await appendEvent({ type: 'seed', text: 'A beginning.' }, { source: 'system' }, root)
    dispose = await start({ get() { return null }, on: () => () => {} }, { root })
    assert.equal(memoryProviderStatus(root).detected, false)
    await assert.rejects(setMemoryProvider(root, { backend: 'memu', confirmed: true }), /unavailable/)
    assert.equal((await loadConfig(root)).config.memory.backend, 'native')
  } finally { await dispose?.(); await rm(root, { recursive: true, force: true }) }
})
