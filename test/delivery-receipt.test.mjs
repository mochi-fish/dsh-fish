import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { appendEvent } from '../lib/store.js'
import { readLastDelivery, deliveryHint, sayToHer } from '../lib/say.js'
import { createBridgeHandlers } from '../lib/observe-home.js'

async function tmpRoot() {
  return mkdtemp(join(tmpdir(), 'fish-delivery-'))
}

function fakeCtx() {
  const calls = []
  const handlers = new Map()
  const ws = { id: 'ws-house', path: 'X:\\fake\\home', title: '大肥鱼的家', sessionIds: ['s-house'], archivedSessionIds: [] }
  const sc = {
    async create(o = {}) {
      calls.push({ op: 'create', ...o })
      if (!o.workspaceId) return {}
      const n = calls.filter((c) => c.op === 'create' && c.workspaceId).length
      return { sessionId: n === 1 ? 's-house' : `s-room-${n - 1}` }
    },
    async rename(p) { calls.push({ op: 'rename', ...p }) },
    async prompt(req, signal) {
      calls.push({ op: 'prompt', req, signal })
      const sid = String(req?.sessionId ?? '')
      setTimeout(() => {
        for (const fn of handlers.get('session/event') ?? []) fn({ header: { id: sid } }, { type: 'turn/start' })
        for (const fn of handlers.get('session/event') ?? []) fn({ header: { id: sid } }, { type: 'turn/end' })
      }, 0)
    },
  }
  const workspaceRegistry = {
    list: () => [ws],
    get: (id) => (id === ws.id ? ws : null),
    create: async () => ws,
    update: async () => {},
  }
  const ctx = {
    sessionController: sc,
    on(ev, fn) {
      if (!handlers.has(ev)) handlers.set(ev, new Set())
      handlers.get(ev).add(fn)
      return () => handlers.get(ev)?.delete(fn)
    },
    get: (k) => (k === 'workspaceRegistry' ? workspaceRegistry : undefined),
  }
  return { ctx, calls }
}

test('readLastDelivery 只认同渠道最近一条，坏行和缺文件都不抛', async () => {
  const root = await tmpRoot()
  try {
    assert.equal(readLastDelivery(root, 'qq-private:1'), null)
    await writeFile(join(root, 'delivery.jsonl'), [
      JSON.stringify({ at: 't1', channel: 'qq-private:1', okCount: 1, failCount: 0 }),
      '{坏行',
      JSON.stringify({ at: 't2', channel: 'qq-group:2', okCount: 0, failCount: 1 }),
      JSON.stringify({ at: 't3', channel: 'qq-private:1', okCount: 0, failCount: 2 }),
      '',
    ].join('\n'), 'utf8')
    assert.equal(readLastDelivery(root, 'qq-private:1')?.at, 't3')
    assert.equal(readLastDelivery(root, 'qq-group:2')?.at, 't2')
    assert.equal(readLastDelivery(root, 'qq-group:9'), null)
    assert.equal(readLastDelivery(root, ''), null)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('deliveryHint：失败才提示、同一条只提一次、成功不提', async () => {
  const root = await tmpRoot()
  try {
    await writeFile(join(root, 'delivery.jsonl'), JSON.stringify({ at: 't1', channel: 'qq-private:1', okCount: 1, failCount: 0 }) + '\n', 'utf8')
    assert.equal(deliveryHint(root, 'qq-private:1'), '')
    await writeFile(join(root, 'delivery.jsonl'), JSON.stringify({ at: 't2', channel: 'qq-private:1', okCount: 1, failCount: 2 }) + '\n', 'utf8')
    const first = deliveryHint(root, 'qq-private:1')
    assert.match(first, /2 段没递出去/)
    assert.equal(deliveryHint(root, 'qq-private:1'), '', '同一条回执只提一次')
    assert.equal(deliveryHint(root, 'qq-group:2'), '', '别的渠道不串')
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('sayToHer：有失败回执时下一句正文带上提示，不改变入参/返回值', async () => {
  const root = await tmpRoot()
  try {
    await appendEvent({ type: 'seed', text: '你不是助手。' }, { day: 1, stage: 1, source: 'system' }, root)
    const channel = 'qq-private:10001'
    await writeFile(join(root, 'delivery.jsonl'), JSON.stringify({ at: 't-fail', channel, okCount: 0, failCount: 1 }) + '\n', 'utf8')
    const { ctx, calls } = fakeCtx()
    const r = await sayToHer(ctx, '你刚才说的我没收到', { root, waitMs: 5_000, channel, scene: 'private' })
    assert.equal(r.ok, true)
    const prompt = calls.find((c) => c.op === 'prompt')?.req
    const text = prompt.content.map((b) => b.text).join('')
    assert.match(text, /上一句你回的话有 1 段没递出去/)
    assert.match(text, /你刚才说的我没收到/)
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('POST /delivered：追加 delivery.jsonl；GET 405；坏 JSON 400', async () => {
  const root = await tmpRoot()
  const handler = createBridgeHandlers({ root, ctx: {}, deps: {}, flog: () => () => {} }).deliveredHandler
  const call = async (method, body) => {
    const req = Readable.from(body == null ? [] : [Buffer.from(body, 'utf8')])
    req.method = method
    const out = { status: 0, body: '' }
    const res = {
      writableEnded: false,
      writeHead(code) { out.status = code },
      end(text) { out.body = String(text ?? ''); this.writableEnded = true },
    }
    await handler(req, res)
    return out
  }
  try {
    assert.equal((await call('GET')).status, 405)
    assert.equal((await call('POST', '{bad')).status, 400)
    const r = await call('POST', JSON.stringify({ ok: true, okCount: 2, failCount: 1, channel: 'qq-group:9', targetId: '9', at: 't9' }))
    assert.equal(r.status, 200)
    assert.deepEqual(JSON.parse(r.body), { ok: true })
    const rec = JSON.parse((await readFile(join(root, 'delivery.jsonl'), 'utf8')).trim())
    assert.equal(rec.at, 't9')
    assert.equal(rec.channel, 'qq-group:9')
    assert.equal(rec.okCount, 2)
    assert.equal(rec.failCount, 1)
    assert.equal(rec.ok, false)
  } finally { await rm(root, { recursive: true, force: true }) }
})
