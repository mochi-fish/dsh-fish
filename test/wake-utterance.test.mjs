import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { startScheduler } from '../lib/scheduler.js'
import { appendEvent, readEvents, writeConfig } from '../lib/store.js'
import { normalizeConfig, dateKey } from '../lib/settings.js'
import { clearWakeSection } from '../lib/identity.js'
import { registerCapture } from '../lib/capture.js'

const at = (h, m, day = 29) => new Date(2026, 9, day, h, m).getTime()

function fakeHost() {
  const listeners = []
  const prompts = []
  const ctx = {
    on: (ev, fn) => {
      if (ev !== 'session/event') return () => {}
      listeners.push(fn)
      return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1) }
    },
    sessionController: {
      resolveAgent: async (sessionId) => ({
        agent: {
          followup: (message) => {
            prompts.push({ req: { sessionId, message }, text: message?.content?.[0]?.text })
          },
        },
      }),
    },
  }
  const emit = (type, extra = {}) => {
    for (const fn of [...listeners]) fn({ header: { id: 's-main' }, id: 's-main' }, { type, ...extra })
  }
  return { ctx, prompts, emit, listeners }
}

async function withRoot(fn, baseNow = at(12, 0)) {
  const root = await mkdtemp(join(tmpdir(), 'fish-wake-utter-'))
  const oldHomes = process.env.DSH_FISH_HOMES
  process.env.DSH_FISH_HOMES = join(root, 'homes.json')
  const realNow = Date.now
  const realST = globalThis.setTimeout
  let offset = 0
  Date.now = () => baseNow + offset
  globalThis.setTimeout = (f, ms, ...a) => realST(f, [2000, 30_000, 90_000].includes(ms) ? 5 : ms, ...a)
  try {
    await writeConfig(normalizeConfig({
      window: ['00:00', '23:59'],
      daily: { events: 2 },
      wakesPerDay: 4,
      browse: { enabled: false },
      comment: { enabled: false },
      rules: { offers: false },
      memory: { sleepEveryDays: 0 },
    }), root)
    await appendEvent({ type: 'meta', text: `sched:${dateKey(new Date(Date.now()))} ${new Date(Date.now() - 10 * 60_000).toISOString()}` }, { day: 0, stage: 1, source: 'timer' }, root)
    return await fn(root, { advance: (ms) => { offset += ms }, sleep: (ms) => new Promise((r) => realST(r, ms)) })
  } finally {
    Date.now = realNow
    globalThis.setTimeout = realST
    clearWakeSection()
    if (oldHomes === undefined) delete process.env.DSH_FISH_HOMES
    else process.env.DSH_FISH_HOMES = oldHomes
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

function growthCommit(root) {
  const regs = new Map()
  registerCapture(
    { tools: { register: (spec) => { regs.set(spec.name, spec); return () => {} } } },
    { root, tenant: { root } },
  )
  return regs.get('growth_commit')
}

test('叫醒回合她说出口的话进事件流：uncommitted、source=timer、带 sessionId', async () => {
  await withRoot(async (root, { sleep }) => {
    const h = fakeHost()
    const s = startScheduler(h.ctx, { root, sessionId: 's-main', log: () => {} })
    try {
      await s.tick()
      assert.equal(h.prompts.length, 1)
      const msg = h.prompts[0].req.message
      assert.match(msg.source.rpcId, /^wake-/)
      h.emit('user/message', { seq: 1, data: { source: { rpcId: msg.source.rpcId } } })
      h.emit('assistant/message', { seq: 2, data: { message: { content: [{ type: 'text', text: '我自己醒来说了一句。' }] } } })
      h.emit('turn/end', { seq: 3 })
      await sleep(60)
      const { events } = await readEvents(root)
      const ut = events.filter((e) => e.type === 'utterance')
      assert.equal(ut.length, 1)
      assert.equal(ut[0].text, '我自己醒来说了一句。')
      assert.deepEqual(ut[0].flags, ['uncommitted'])
      assert.equal(ut[0].source, 'timer')
      assert.equal(ut[0].who?.id, 'owner')
      assert.equal(ut[0].sessionId, 's-main')
    } finally { s.dispose() }
  })
})

test('叫醒回合同轮 growth_commit 认领过的话，不再以 uncommitted 记一遍', async () => {
  await withRoot(async (root, { sleep }) => {
    const h = fakeHost()
    const s = startScheduler(h.ctx, { root, sessionId: 's-main', log: () => {} })
    try {
      await s.tick()
      assert.equal(h.prompts.length, 1)
      const msg = h.prompts[0].req.message
      const commit = growthCommit(root)
      const out = await commit.execute(
        { type: 'utterance', text: '认下来的那句。' },
        { session: { id: 's-main', header: { cwd: root } } },
      )
      assert.equal(out.ok, true, `growth_commit 应写成功：${out.note ?? ''}`)
      h.emit('user/message', { seq: 1, data: { source: { rpcId: msg.source.rpcId } } })
      h.emit('assistant/message', {
        seq: 2,
        data: { message: { content: [{ type: 'text', text: '认下来的那句。\n\n没认下来的那句。' }] } },
      })
      h.emit('turn/end', { seq: 3 })
      await sleep(60)
      const { events } = await readEvents(root)
      const ut = events.filter((e) => e.type === 'utterance')
      const committed = ut.filter((e) => e.source === 'tool')
      const uncommitted = ut.filter((e) => Array.isArray(e.flags) && e.flags.includes('uncommitted'))
      assert.equal(committed.length, 1)
      assert.equal(committed[0].text, '认下来的那句。')
      assert.equal(uncommitted.length, 1, '同轮认领过的句子不能又以 uncommitted 写一遍')
      assert.equal(uncommitted[0].text, '没认下来的那句。')
    } finally { s.dispose() }
  })
})

test('叫醒回合只是醒着没说话：不写 utterance', async () => {
  await withRoot(async (root, { sleep }) => {
    const h = fakeHost()
    const s = startScheduler(h.ctx, { root, sessionId: 's-main', log: () => {} })
    try {
      await s.tick()
      const msg = h.prompts[0].req.message
      h.emit('user/message', { seq: 1, data: { source: { rpcId: msg.source.rpcId } } })
      h.emit('assistant/message', { seq: 2, data: { message: { content: [{ type: 'text', text: '这一轮我没什么要说的。' }] } } })
      h.emit('turn/end', { seq: 3 })
      await sleep(60)
      const { events } = await readEvents(root)
      assert.equal(events.filter((e) => e.type === 'utterance').length, 0)
    } finally { s.dispose() }
  })
})
