/**
 * audit-2c.test.mjs —— 批次 2C（G17-05～13，B站线路与记账）的回归
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { fetchCover } from '../lib/cover.js'
import { createQrLogin } from '../lib/biliqr.js'
import { createClient } from '../lib/bili.js'
import { gather } from '../lib/browse.js'
import { quietBrowse } from '../lib/scheduler.js'
import { readRisk } from '../lib/risk.js'
import { recordMentions } from '../lib/at.js'
import { readEvents, appendEvent } from '../lib/store.js'
import { registerWatch } from '../lib/watch.js'
import { updateConfig, normalizeConfig, dateKey } from '../lib/settings.js'
import { writeFileSync, readFileSync } from 'node:fs'

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-au2c-'))
  try {
    await mkdir(root, { recursive: true })
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
}

const BV = 'BV1xx411c7mD'

// ---------------------------------------------------------------- G17-05 cover

test('G17-05 cover：流式读取超过 maxBytes 就取消并返回空，不再一口气读完整个 body', async () => {
  await withRoot(async (root) => {
    let canceled = 0
    let reads = 0
    const fetchImpl = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      body: {
        getReader() {
          return {
            async read() {
              reads += 1
              return { done: false, value: new Uint8Array(600) }
            },
            async cancel() { canceled += 1 },
          }
        },
      },
    })
    const r = await fetchCover({ root, bvid: BV, pic: '//i0.hdslb.com/a.jpg', fetchImpl, maxBytes: 1000 })
    assert.equal(r, '')
    assert.equal(canceled, 1)
    assert.ok(reads <= 3, `超过上限后应立刻停，实际读了 ${reads} 次`)
  })
})

test('G17-05 cover：读 body 卡住时 timeoutMs 会中止并返回空', async () => {
  await withRoot(async (root) => {
    const fetchImpl = async (_url, { signal }) => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      body: {
        getReader() {
          return {
            read() {
              return new Promise((_, reject) => {
                if (signal.aborted) return reject(new Error('aborted'))
                signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
              })
            },
            cancel: async () => {},
          }
        },
      },
    })
    const t0 = Date.now()
    const r = await fetchCover({ root, bvid: BV, pic: '//i0.hdslb.com/a.jpg', fetchImpl, timeoutMs: 25 })
    assert.equal(r, '')
    assert.ok(Date.now() - t0 < 1000, '超时应覆盖 body 读取，而不是等满 12 秒')
  })
})

// ---------------------------------------------------------------- G17-05 biliqr

test('G17-05 biliqr：body 读不出来时 timeoutMs 会中止，start 很快失败', async () => {
  await withRoot(async () => {
    const fetchImpl = async (_url, { signal }) => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text() {
        return new Promise((_, reject) => {
          if (signal.aborted) return reject(new Error('aborted'))
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
        })
      },
    })
    const qr = createQrLogin({ fetchImpl, timeoutMs: 25, now: () => Date.now() })
    const t0 = Date.now()
    const r = await qr.start()
    assert.equal(r.ok, false)
    assert.match(r.why, /连不上 B 站/)
    assert.ok(Date.now() - t0 < 1000)
  })
})

// ---------------------------------------------------------------- G17-13 跳转

test('G17-13 resolveUrl：第二跳 302 指向站外也不跟，cookie 不发出去', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(String(url))
    const first = String(url) === 'https://b23.tv/one'
    return {
      status: 302,
      url: String(url),
      headers: { get: (n) => (String(n).toLowerCase() === 'location'
        ? (first ? 'https://b23.tv/two' : 'https://evil.example/steal')
        : null) },
      text: async () => '',
      json: async () => ({}),
    }
  }
  const c = createClient({ fetchImpl, cookie: 'SESSDATA=SECRET', minIntervalMs: 1, jitterMs: 0, random: () => 0 })
  const r = await c.resolveUrl('https://b23.tv/one')
  assert.equal(r.ok, false)
  assert.equal(r.code, 'NOT_BILI')
  assert.deepEqual(calls, ['https://b23.tv/one', 'https://b23.tv/two'])
})

// ---------------------------------------------------------------- G17-06/07/08 风控与额度

test('G17-07 gather：所有来源都被风控时把 -412 带回来', async () => {
  await withRoot(async (root) => {
    const fail = async () => ({ ok: false, code: -412, message: '风控', data: [] })
    const client = { popular: fail, ranking: fail, precious: fail, search: fail, related: fail }
    const r = await gather(client, { name: '她' }, normalizeConfig({ browse: { enabled: true, perDay: 4, topN: 1 } }), {
      root,
      dk: '2026-12-18',
      events: [],
    })
    assert.equal(r.ok, false)
    assert.equal(r.code, -412)
  })
})

test('G17-07 quietBrowse：抓到风控码会写进 risk.json，下一趟能减半/冷却', async () => {
  await withRoot(async (root) => {
    const fail = async () => ({ ok: false, code: -412, message: '风控', data: [] })
    const client = { popular: fail, ranking: fail, precious: fail, search: fail, related: fail }
    const cfg = normalizeConfig({
      bili: { enabled: true },
      browse: { enabled: true, perDay: 4, topN: 1, deepRead: 0, danmaku: 0, voices: false, window: ['00:00', '23:59'] },
    })
    const now = new Date('2026-12-18T12:00:00+08:00')
    const r = await quietBrowse(root, { name: '她' }, cfg, dateKey(now), { client, now })
    assert.equal(r.ok, false)
    assert.equal(readRisk(root, now).strikes, 1)
  })
})

test('G17-08 quietBrowse：被风控记过一次后按 browsePlan 的降额判断，不留原 perDay 的空子', async () => {
  await withRoot(async (root) => {
    const cfg = normalizeConfig({
      bili: { enabled: true },
      browse: { enabled: true, perDay: 4, topN: 1, deepRead: 0, danmaku: 0, voices: false, window: ['00:00', '23:59'] },
    })
    const now = new Date('2026-12-18T12:00:00+08:00')
    const dk = dateKey(now)
    await writeFile(join(root, 'risk.json'), JSON.stringify({ until: 0, code: '-412', at: now.toISOString(), strikes: 1 }))
    await appendEvent({ type: 'meta', text: `browse:${dk} []`, ts: now.toISOString() }, { day: 1, stage: 1, source: 'system' }, root)
    let touched = 0
    const client = { popular: async () => { touched += 1; return { ok: true, data: [] } } }
    const r = await quietBrowse(root, { name: '她' }, cfg, dk, { client, now })
    assert.equal(r.ok, false)
    assert.match(r.note, /次数用完了/)
    assert.equal(touched, 0)
  })
})

// ---------------------------------------------------------------- G17-09 @ 去重

test('G17-09 recordMentions：同一条 @ 重复投递只记一次 heard/voice', async () => {
  await withRoot(async (root) => {
    const item = { id: 9001, fromOwner: true, text: '来看这个', bvid: BV }
    await recordMentions(root, [item])
    await recordMentions(root, [item])
    const { events } = await readEvents(root)
    assert.equal(events.filter((e) => e.type === 'heard').length, 1)
    assert.equal(events.filter((e) => e.type === 'meta' && String(e.text) === 'atrec:9001').length, 1)
  })
})

// ---------------------------------------------------------------- G17-11 watch 锁与记账

function fakeCtx() {
  const tools = []
  return {
    tools: { register: (t) => { tools.push(t); return { dispose() {} } } },
    _tools: tools,
  }
}

const okGrab = async () => ({
  ok: true,
  path: '/tmp/x.png',
  title: '一条视频',
  up: '某UP',
  duration: 120,
  view: 100,
  cid: 1,
  times: [1],
})

test('G17-11 bili_watch：并发两次 perDay=1 时串行，只有一次成功记账', async () => {
  await withRoot(async (root) => {
    await updateConfig({ bili: { enabled: true }, video: { enabled: true, perDay: 1 } }, root)
    const ctx = fakeCtx()
    let grabs = 0
    registerWatch(ctx, {
      root,
      lockTimeoutMs: 5000,
      grabFrames: async () => { grabs += 1; await new Promise((r) => setTimeout(r, 60)); return okGrab() },
    })
    const run = () => ctx._tools[0].execute({ bvid: BV })
    const [a, b] = await Promise.all([run(), run()])
    const oks = [a, b].filter((x) => x.ok)
    assert.equal(oks.length, 1, `应恰好一次成功：${JSON.stringify([a, b])}`)
    assert.equal(grabs, 1)
    const { events } = await readEvents(root)
    assert.equal(events.filter((e) => e?.type === 'meta' && String(e.text).startsWith('watched:')).length, 1)
  })
})

test('G17-11 bili_watch：watched 记账失败不能静默当成功', async () => {
  await withRoot(async (root) => {
    await updateConfig({ bili: { enabled: true }, video: { enabled: true, perDay: 1 } }, root)
    const ctx = fakeCtx()
    registerWatch(ctx, {
      root,
      lockTimeoutMs: 2000,
      grabFrames: okGrab,
      append: async () => { throw new Error('disk full') },
    })
    const out = await ctx._tools[0].execute({ bvid: BV })
    assert.equal(out.ok, false)
    assert.match(out.note, /没记下来/)
    assert.match(readFileSync(join(root, 'logs', 'dsh-fish.log'), 'utf8').toString(), /记账失败/)
  })
})

test('G17-11 bili_watch：根级锁等不到时给出明确忙碌回执，不抽帧', async () => {
  await withRoot(async (root) => {
    await updateConfig({ bili: { enabled: true }, video: { enabled: true, perDay: 1 } }, root)
    await writeFileSync(join(root, 'watch.lock'), JSON.stringify({ pid: process.pid, at: Date.now(), token: 'other' }))
    let grabs = 0
    const ctx = fakeCtx()
    registerWatch(ctx, {
      root,
      lockTimeoutMs: 50,
      grabFrames: async () => { grabs += 1; return okGrab() },
    })
    const out = await ctx._tools[0].execute({ bvid: BV })
    assert.equal(out.ok, false)
    assert.match(out.note, /正忙/)
    assert.equal(grabs, 0)
  })
})

// ---------------------------------------------------------------- G17-12 media sweep

test('G17-12 video.js 写新拼图后会调用 sweepMedia（清理 3 天前的旧图）', async () => {
  const src = await readFile(new URL('../lib/video.js', import.meta.url), 'utf8')
  assert.match(src, /await sweepMedia\(root\)\.catch\(\(\) => \{\}\)/)
})
