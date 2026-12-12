import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveHostAgent } from '../lib/host-compat/sessions.js'
import { deliverWake, ensureSessionLive } from '../lib/deliver.js'
import { resolveSessionAgent } from '../lib/observe-trip.js'
import { readObservationEvents } from '../lib/host-compat/observations.js'

const context = services => ({ get: name => services[name] })

test('public agent lookup restores exactly the requested Session without creating one', async () => {
  const agent = { id: 'cold' }
  const seen = []
  const ctx = context({ typert: { lookups: { get: key => key === 'agent' ? { resolve: async id => {
    seen.push(id)
    return agent
  } } : null } } })
  const sc = { create() { throw new Error('must not create') }, resolveAgent() { throw new Error('lookup owns policy') } }
  assert.equal(await resolveHostAgent(sc, 'cold', ctx), agent)
  assert.equal(await resolveSessionAgent(sc, 'cold', ctx), agent)
  assert.deepEqual(await ensureSessionLive(sc, 'cold', ctx), { live: true, agent })
  assert.deepEqual(seen, ['cold', 'cold', 'cold'])
})

test('lookup errors and identity mismatches never fall through to another resolver', async () => {
  const failure = new Error('session/writer-held')
  const sc = { resolveAgent() { throw new Error('must not bypass') } }
  const ctx = resolve => context({ typert: { lookups: { get: () => ({ resolve }) } }, agents: { get: () => ({ id: 'cold' }) } })
  await assert.rejects(resolveHostAgent(sc, 'cold', ctx(() => { throw failure })), err => err === failure)
  for (const value of [undefined, { id: 'different' }]) {
    await assert.rejects(resolveHostAgent(sc, 'cold', ctx(() => value)), /请求的会话/)
  }
})

test('legacy resolver keeps its receiver and propagates Host failures', async () => {
  const agent = { id: 'old' }
  const sc = { agent, resolveAgent() { return { agent: this.agent } } }
  assert.equal(await resolveHostAgent(sc, 'old'), agent)
  assert.equal(await resolveHostAgent({ agents: sc }, 'old'), agent)
  const failure = new Error('denied')
  await assert.rejects(resolveHostAgent({ resolveAgent: () => ({ error: failure }) }, 'old'), err => err === failure)
})

test('wake delivery uses the public adapter and keeps fish source metadata', async () => {
  const messages = []
  const agent = { id: 'fish', followup: msg => messages.push(msg) }
  const ctx = context({ typert: { lookups: { get: () => ({ resolve: () => agent }) } } })
  const result = await deliverWake(ctx, {}, 'fish', { text: 'wake', rpcId: 'wake-test' })
  assert.equal(result.ok, true)
  assert.equal(messages.length, 1)
  assert.equal(messages[0].source.kind, 'fish-wake')
  assert.equal(messages[0].source.rpcId, 'wake-test')
})

test('observation reader pins the cursor rather than the growing data length', async () => {
  const events = [{ seq: 0 }, { seq: 1 }, { seq: 2 }]
  const observation = { cursor: 1, data: { seq: 30, async readEvents(start, end) {
    assert.deepEqual([start, end], [0, 2])
    observation.cursor = 20
    await Promise.resolve()
    return events.slice(start, end)
  } }, get events() { throw new Error('deprecated events must not be read') } }
  assert.deepEqual(await readObservationEvents(observation), events.slice(0, 2))
  assert.deepEqual(await readObservationEvents({ cursor: -1, data: { readEvents: async (from, to) => {
    assert.deepEqual([from, to], [0, 0])
    return []
  } } }), [])
  assert.deepEqual(await readObservationEvents({ cursor: 0, events }), [events[0]])
})

test('observation read failures and malformed readers never become a stale or empty success', async () => {
  const failure = new Error('read failed')
  await assert.rejects(readObservationEvents({ cursor: 0, events: [], data: { readEvents: async () => { throw failure } } }), error => error === failure)
  for (const observation of [{}, { cursor: 0, events: [], data: { readEvents: true } },
    { cursor: -2, data: { readEvents() { throw new Error('must not read') } } },
    { cursor: 0, data: { readEvents: async () => ({ items: [] }) } }]) {
    await assert.rejects(readObservationEvents(observation), TypeError)
  }
})
