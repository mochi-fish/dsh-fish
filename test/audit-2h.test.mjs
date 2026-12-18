/**
 * audit-2h.test.mjs —— 批次 2H 回归（审计 G04-02..08 / G07-01/02 / G10-02/03）
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { appendEvent, paths, readEvents, resetEventsCache, touchEvents, writeAtomic, writeConfig, writeDaily } from '../lib/store.js'
import { validateEvent } from '../lib/schema.js'
import { appendFrame } from '../lib/archive.js'
import { registerTurns } from '../lib/turns.js'
import { recentExchanges } from '../lib/talkmem.js'
import { registerSessionPressure } from '../lib/session-pressure.js'
import { deskFor } from '../lib/desk.js'
import { pickReckon } from '../lib/reckon.js'

const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
const EV_ID = `ev_${'A'.repeat(26)}`
const BAD_ID = `ev_${'B'.repeat(26)}`
const CTX = { day: 1, stage: 1, source: 'system' }

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-audit2h-'))
  try { return await fn(root) } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 }) }
}

test('G04-02 档案长文本不会把 emoji 切成孤立代理项', async () => {
  await withRoot(async (root) => {
    await writeConfig({ archive: { enabled: true } }, root)
    const text = '😀'.repeat(10001)
    const frames = await appendFrame(root, { sessionId: 's-unicode', ts: Date.now(), text })
    assert.ok(frames.length >= 2, '超过上限要切成多帧')
    for (const f of frames) assert.equal(LONE.test(String(f.text ?? '')), false)
  })
})

test('G04-02 她这一轮的人话超长且切到 emoji 时不留孤立代理项', async () => {
  await withRoot(async (root) => {
    await writeAtomic(join(paths(root).root, 'home.json'), JSON.stringify({ sessionId: 's-her', turns: 0 }))
    const ctx = turnCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      const long = 'a'.repeat(1999) + '😀' + '尾巴'
      await ctx.emit('session/event', { header: { id: 's-her' }, id: 's-her' },
        human('s-her', long))
      await ctx.emit('session/event', { header: { id: 's-her' }, id: 's-her' },
        her('s-her', '收到。'))
      await ctx.emit('session/event', { header: { id: 's-her' }, id: 's-her' }, { type: 'turn/end' })
      const rows = await waitFor(async () => {
        const r = await recentExchanges(root)
        return r.length ? r : null
      })
      for (const r of rows) assert.equal(LONE.test(String(r.me ?? '')), false)
    } finally {
      off()
    }
  })
})

test('G04-03/04 scene 与 utterance 的 hold/pin 必须指回真实事件', () => {
  const known = new Set([EV_ID])
  const scene = { type: 'scene', text: '她坐在窗边看雨，玻璃上有一道细细的水痕慢慢滑下来，灯影落在桌角。', refs: [EV_ID] }
  assert.ok(validateEvent(scene, { day: 1, stage: 1, source: 'system', knownIds: known }).id)
  assert.throws(() => validateEvent({ ...scene, refs: [BAD_ID] }, { day: 1, stage: 1, source: 'system', knownIds: known }),
    (err) => err.code === 'REF_NOT_FOUND')
  const hold = { type: 'utterance', text: '我认下这件事。', stand: 'hold', refs: [EV_ID] }
  assert.ok(validateEvent(hold, { day: 1, stage: 1, knownIds: known }).id)
  assert.throws(() => validateEvent({ ...hold, refs: [BAD_ID] }, { day: 1, stage: 1, knownIds: known }),
    (err) => err.code === 'REF_NOT_FOUND')
  assert.throws(() => validateEvent({ ...hold, refs: [BAD_ID], pin: true }, { day: 1, stage: 1, knownIds: known }),
    (err) => err.code === 'REF_NOT_FOUND')
})

test('G04-04 appendEvent 落盘时也按已存在事件校验 scene 的 refs', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, CTX, root)
    await assert.rejects(
      appendEvent({ type: 'scene', text: '她坐在窗边看雨，玻璃上有一道细细的水痕慢慢滑下来，灯影落在桌角。', refs: [BAD_ID] }, CTX, root),
      (err) => err.code === 'REF_NOT_FOUND',
    )
  })
})

test('G04-05 writeDaily 读旧稿失败时拒绝覆盖，不把旧日记吞掉', async (t) => {
  const fsmod = (await import('node:fs')).promises
  await withRoot(async (root) => {
    const dir = join(paths(root).diaryDir, '2026-12-18.md')
    await writeAtomic(dir, '旧稿不能丢')
    const read = fsmod.readFile.bind(fsmod)
    t.mock.method(fsmod, 'readFile', async (p, ...args) => {
      if (String(p) === dir) {
        const err = new Error('disk busy')
        err.code = 'EACCES'
        throw err
      }
      return read(p, ...args)
    })
    await assert.rejects(() => writeDaily('diaryDir', '2026-12-18', '新的一篇', root), /disk busy/)
    assert.equal(await readFile(dir, 'utf8'), '旧稿不能丢')
  })
})

test('G04-06 开轮时事件流读失败，不把旧事件当成她这一轮认下的话', async (t) => {
  const fsmod = (await import('node:fs')).promises
  await withRoot(async (root) => {
    await writeAtomic(join(paths(root).root, 'home.json'), JSON.stringify({ sessionId: 's-her', turns: 0 }))
    const eventsFile = paths(root).events
    await writeAtomic(eventsFile, JSON.stringify({ id: EV_ID, type: 'utterance', text: '旧话不该被认领', ts: new Date().toISOString() }) + '\n')
    resetEventsCache()
    const read = fsmod.readFile.bind(fsmod)
    let failedOnce = false
    t.mock.method(fsmod, 'readFile', async (p, ...args) => {
      if (!failedOnce && String(p) === eventsFile) {
        failedOnce = true
        const err = new Error('暂时读不到')
        err.code = 'EACCES'
        throw err
      }
      return read(p, ...args)
    })
    const ctx = turnCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      await ctx.emit('session/event', { header: { id: 's-her' }, id: 's-her' }, human('s-her', '你好'))
      await ctx.emit('session/event', { header: { id: 's-her' }, id: 's-her' }, her('s-her', '这一轮她说的。'))
      await ctx.emit('session/event', { header: { id: 's-her' }, id: 's-her' }, { type: 'turn/end' })
      const rows = await waitFor(async () => {
        const r = await recentExchanges(root)
        return r.length ? r : null
      })
      assert.equal(rows.at(-1).her, '这一轮她说的。')
      assert.doesNotMatch(rows.at(-1).her, /旧话不该被认领/)
    } finally {
      off()
    }
  })
})

test('G04-07 touchEvents 只建空文件不写空行，随后追加事件正常', async () => {
  await withRoot(async (root) => {
    await touchEvents(root)
    assert.equal(await readFile(paths(root).events, 'utf8'), '')
    await appendEvent({ type: 'seed', text: '起点' }, CTX, root)
    const lines = (await readFile(paths(root).events, 'utf8')).trim().split('\n')
    assert.equal(lines.length, 1)
    assert.equal(JSON.parse(lines[0]).text, '起点')
  })
})

test('G04-08 同一轮超过五条人话和五条回复时合并尾条而不是丢掉', async () => {
  await withRoot(async (root) => {
    await writeAtomic(join(paths(root).root, 'home.json'), JSON.stringify({ sessionId: 's-her', turns: 0 }))
    const ctx = turnCtx()
    const off = registerTurns(ctx, { root, log: () => {} })
    try {
      for (let i = 1; i <= 6; i++) {
        await ctx.emit('session/event', { header: { id: 's-her' }, id: 's-her' }, human('s-her', `他说的第${i}句`))
        await ctx.emit('session/event', { header: { id: 's-her' }, id: 's-her' }, her('s-her', `她答的第${i}句`))
      }
      await ctx.emit('session/event', { header: { id: 's-her' }, id: 's-her' }, { type: 'turn/end' })
      const rows = await waitFor(async () => {
        const r = await recentExchanges(root)
        return r.length ? r : null
      })
      const row = rows.at(-1)
      assert.match(row.me, /他说的第1句/)
      assert.match(row.me, /他说的第6句/)
      assert.match(row.her, /她答的第1句/)
      assert.match(row.her, /她答的第6句/)
    } finally {
      off()
    }
  })
})

test('G07-01 压缩前量测的 logRevision 只要不落后于当前轮就收下', async () => {
  await withRoot(async (root) => {
    await writeAtomic(join(paths(root).root, 'home.json'), JSON.stringify({ sessionId: 'active', wsId: 'fish' }))
    let listener
    const meter = { measure: () => ({ logRevision: 900, totalTokens: 120 }) }
    const ctx = {
      on: (_type, fn) => { listener = fn; return () => { listener = null } },
      get: (name) => ({
        tokenMeter: meter,
        workspaceRegistry: { archivedSessionIds: [], get: (id) => id === 'fish'
          ? { path: join(root, 'home'), sessionIds: ['active'] } : undefined },
        sessionQuery: { listSessions: async () => [], readTitleSnapshots: async (ids) => ids.map((sessionId) => ({
          sessionId, status: 'fulfilled', value: { title: { title: 'Title' } },
        })), observeSession: async () => ({ header: {}, cursor: 0, events: [] }) },
      })[name],
    }
    const session = {
      header: { id: 'active' },
      requestContext: () => ({ provider: 'demo', model: 'small', contextWindow: 500 }),
      eventAt: (seq) => [
        { type: 'turn/start' },
        { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '在。' }] } } },
      ][seq] ?? { type: 'turn/start' },
    }
    const observer = registerSessionPressure(ctx, root)
    try {
      listener(session, { type: 'turn/end', seq: 3, time: Date.now(), data: { turn: 1 } })
      for (let i = 0; i < 100 && !(await observer.view()).current; i++) {
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      await observer.waitForIdle()
      const view = await observer.view()
      assert.equal(view.current?.tokens, 120)
    } finally {
      observer.dispose()
    }
  })
})

test('G10-02 桌面去重按原文比较，不因展示装饰把同一句塞两遍', () => {
  const now = Date.parse('2026-12-18T06:00:00+08:00')
  const out = deskFor({
    gaps: [{ text: '看海', hits: 1, lastAt: now - 3600_000 }],
    favorite: '看海',
    at: now,
  })
  assert.equal(out.match(/看海/g)?.length, 1)
  assert.doesNotMatch(out, /最近你总回到它/)
})

test('G10-03 二次改口的 revise 链能回溯到最早的 utterance', () => {
  const now = Date.parse('2026-12-18T12:00:00+08:00')
  const day = 86_400_000
  const iso = (ms) => new Date(ms).toISOString()
  const OLD = `ev_${'C'.repeat(26)}`
  const R1 = `ev_${'D'.repeat(26)}`
  const R2 = `ev_${'E'.repeat(26)}`
  const NEW = `ev_${'F'.repeat(26)}`
  const events = [
    { id: OLD, type: 'utterance', text: '他答应过周末陪我去河边。', ts: iso(now - 100 * day) },
    { id: R1, type: 'revise', text: '改成下周。', refs: [OLD], ts: iso(now - 60 * day) },
    { id: R2, type: 'revise', text: '再改成下下周。', refs: [R1], ts: iso(now - 40 * day) },
  ]
  const model = { beliefs: [{
    id: NEW, text: '他说的是下下周。', status: 'active', since: iso(now - 30 * day),
    lastMentionAt: now - 30 * day, verdict: 'refuted', refs: [R2],
  }] }
  const r = pickReckon({ events, model, now })
  assert.ok(r)
  assert.equal(r.kind, 'change')
  assert.match(r.text, /他答应过周末陪我去河边/)
})

function human(sessionId, text) {
  return {
    type: 'user/message',
    data: {
      id: `m-${Math.random().toString(36).slice(2)}`,
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'user', rpcId: 'rpc-test', clientTimeZone: 'Asia/Shanghai' },
    },
  }
}

function her(sessionId, text) {
  return {
    type: 'assistant/message',
    data: {
      turn: 1,
      step: 1,
      message: {
        id: `a-${Math.random().toString(36).slice(2)}`,
        role: 'assistant',
        content: [{ type: 'text', text }],
      },
    },
  }
}

function turnCtx() {
  const handlers = new Map()
  const pending = new Set()
  return {
    on(ev, fn) {
      const set = handlers.get(ev) ?? new Set()
      set.add(fn)
      handlers.set(ev, set)
      return () => set.delete(fn)
    },
    async emit(ev, ...args) {
      const tasks = []
      for (const fn of handlers.get(ev) ?? []) {
        const task = fn(...args)
        if (task?.then) {
          pending.add(task)
          task.finally(() => pending.delete(task))
          tasks.push(task)
        }
      }
      return Promise.all(tasks)
    },
    get: () => null,
    sessionController: { async list() { return { items: [] } }, async prompt() { return { ok: true } } },
  }
}

async function waitFor(fn, timeout = 5000) {
  const t0 = Date.now()
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() - t0 > timeout) throw new Error('等超时了：条件一直没成立')
    await new Promise((r) => setTimeout(r, 10))
  }
}
