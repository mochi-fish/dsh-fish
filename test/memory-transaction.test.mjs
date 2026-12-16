import test from 'node:test'
import assert from 'node:assert/strict'
import fs, { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import crypto from 'node:crypto'
import { transferMemory, memoryTransferStatus, abandonMemoryTransfer, releaseMemoryTransfer } from '../lib/memory-transaction.js'
import { nativeMemoryTransfer, recallNativePortable } from '../lib/memory-portable.js'
import { appendEvent, readEvents } from '../lib/store.js'

const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')

test('迁移记录被占用时放弃和解除暂停都不能报成功，解锁后可重试', async t => {
  const root = await mkdtemp(join(tmpdir(), 'fish-transfer-busy-'))
  try {
    const file = join(root, 'memory-transfer.json')
    const busy = t.mock.method(fs, 'rm', async (target, ...args) => {
      if (target === file) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      return rm(target, ...args)
    })
    const journal = { id: 'tx-busy', phase: 'prepared', from: 'native', to: 'external' }
    await writeFile(file, JSON.stringify(journal))
    for (const finish of [abandonMemoryTransfer, releaseMemoryTransfer]) {
      await assert.rejects(finish(root), { code: 'EBUSY' })
      assert.deepEqual(await memoryTransferStatus(root), journal)
    }
    busy.mock.restore()
    assert.equal((await releaseMemoryTransfer(root)).phase, 'released')
    assert.equal(await memoryTransferStatus(root), null)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('failed target verification retains the native source; retry uses verified backup and removes only daily memory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-transfer-'))
  try {
    const seed = await appendEvent({ type: 'seed', text: 'Beginning' }, { source: 'system' }, root)
    const fact = await appendEvent({ type: 'utterance', text: 'The cedar violin is in the music room.', scene: 'desk' }, { source: 'system' }, root)
    const source = nativeMemoryTransfer(root, seed.id)
    let bad = true, live = null, selected = 'native', paused = false
    const target = { backup: source.backup, stage: async snapshot => { live = snapshot; return { hash: bad ? 'bad' : hash(snapshot), count: snapshot.entries.length } }, activate: async () => {} }
    const options = { root, from: 'native', to: 'example', source, target, pause: async () => { paused = true }, commit: async id => { selected = id; paused = false } }
    await assert.rejects(transferMemory(options), /verification/)
    assert.equal(selected, 'native'); assert.equal(paused, true)
    assert.equal((await source.exportSnapshot()).entries.length, 1)
    const failed = await memoryTransferStatus(root)
    assert.equal(failed.phase, 'backed-up')
    assert.equal(JSON.parse(await readFile(failed.backup, 'utf8')).snapshot.entries[0].entry.integrationOrigin.eventId, fact.id)
    bad = false
    const done = await transferMemory(options)
    assert.equal(done.id, failed.id); assert.equal(done.phase, 'complete'); assert.equal(selected, 'example')
    assert.equal((await source.exportSnapshot()).entries.length, 0)
    assert.equal(live.entries.length, 1)
    assert.ok((await readEvents(root)).events.some(event => event.id === fact.id))
  } finally { await rm(root, { recursive: true, force: true }) }
})

for (const recovery of ['retry', 'abandon']) test(`activation failure after source removal: ${recovery} preserves the snapshot and events added while paused`, async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-transfer-retry-'))
  try {
    const seed = await appendEvent({ type: 'seed', text: 'Beginning' }, { source: 'system' }, root)
    const source = nativeMemoryTransfer(root, seed.id)
    await appendEvent({ type: 'utterance', text: 'Older, absent from the returning snapshot.' }, { source: 'system' }, root)
    const snapshot = { schema: 'dsh.memory-snapshot', version: 1, ownerId: seed.id, assets: [], extensions: {}, entries: [
      { id: 'mem-returned', entry: { content: 'A brass telescope', title: 'Telescope', status: 'active', context: { channelId: 'owner:desk' } } },
      { id: 'mem-held', entry: { content: 'A brass telescope disputed', status: 'pending_review' } },
      { id: 'mem-secret', entry: { content: 'A brass telescope secret', disclosure: 'never_say' } },
    ] }
    let exists = true, fail = true
    const target = { ...source, activate: async (...args) => { if (fail) throw new Error('activation unavailable'); await source.activate(...args) } }
    const external = { freeze: async () => {}, exportSnapshot: async () => { assert.ok(exists); return snapshot }, backup: source.backup,
      removeSource: async () => { exists = false } }
    const options = { root, from: 'external', to: 'native', source: external, target, pause: async () => {}, commit: async () => {} }
    await assert.rejects(transferMemory(options), /activation/)
    assert.equal(exists, false)
    await assert.rejects(abandonMemoryTransfer(root), /restore is required/)
    assert.equal((await memoryTransferStatus(root)).phase, 'source-removed')
    const late = await appendEvent({ type: 'utterance', text: 'New during the interruption.' }, { source: 'system' }, root)
    await appendEvent({ type: 'utterance', text: 'Not for the desk.', scene: 'group', speakerId: 'guest' }, { source: 'system' }, root)
    if (recovery === 'abandon') {
      await abandonMemoryTransfer(root, { restore: source.restore })
    } else {
      fail = false
      await transferMemory(options)
    }
    const { entries } = await source.exportSnapshot()
    assert.deepEqual(entries.map(row => row.entry.integrationOrigin?.eventId ?? row.id), ['mem-returned', 'mem-held', 'mem-secret', late.id])
    const result = await recallNativePortable(root, seed.id, 'telescope', { channelId: 'owner:desk' })
    assert.match(result.text, /mem-returned/); assert.doesNotMatch(result.text, /mem-held|mem-secret/)
    const desk = { channelId: 'owner:desk' }
    for (const query of ['什么', '！？']) assert.equal((await recallNativePortable(root, seed.id, query, desk)).found, false)
    assert.equal((await recallNativePortable(root, seed.id, ' ', desk)).found, true)
    assert.equal((await recallNativePortable(root, seed.id, 'violin', desk, false, 'mem-returned')).found, true)
    assert.equal((await recallNativePortable(root, seed.id, '', desk, false, 'mem-held')).found, false)
    assert.equal((await recallNativePortable(root, seed.id, 'telescope', { channelId: 'group:1' })).found, false)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('日常记忆按正文或标题里完整的一天匹配，不把共享年月或更新时间当命中', async t => {
  const root = await mkdtemp(join(tmpdir(), 'fish-transfer-date-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const entries = [
    { id: 'mem-a', entry: { content: '发生日 2026-11-06 桥边 蓝风筝', updatedAt: '2026-11-08' } },
    { id: 'mem-b', entry: { title: '2026年11月7日', content: '河岸 蓝风筝', updatedAt: '2026-11-09' } },
  ]
  await writeFile(join(root, 'daily-memory.json'), JSON.stringify({ ownerId: 'fish', snapshot: { entries } }))
  const find = query => recallNativePortable(root, 'fish', query, { channelId: 'owner:desk' })
  for (const query of ['2026-11-06', '11月6日', '11月6日蓝风筝', '11月6号去了哪里？']) {
    const result = await find(query)
    assert.match(result.text, /mem-a/)
    assert.doesNotMatch(result.text, /mem-b/)
  }
  assert.match((await find('2026-11-07')).text, /mem-b/)
  for (const query of ['2026-11-09', '2025-11-06', '11月16日蓝风筝']) assert.equal((await find(query)).found, false)
  assert.match((await find('桥边蓝风筝')).text, /mem-a[\s\S]*mem-b/)
})
