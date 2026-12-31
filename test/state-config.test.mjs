/**
 * state-config.test.mjs —— 设置页回填的那份 config 不能少键（2026-11-26）
 *
 * 外部反馈：把「一天最多几版」填成 10，关掉界面再打开、重启之后又回到 2。
 * 盘上存的是 10（`updateConfig` 深合并，`works` 不在整表保存里），坏的是读：
 * `/state` 的 `config` 是一份手写白名单，里面没有 `works`，客户端
 * `Number(s.config?.works?.versionsPerDay ?? 2)` 就只能落回默认值。
 *
 * 所以这里守两件事：
 *   1. 盘上是什么，`/state` 就原样说什么（works / 梦 / 回引 / 定时醒 …）；
 *   2. 客户端从 `s.config?.X` 读的每一个键，`/state` 都得给——以后加设置项
 *      忘了同步这份白名单时，这条会先红。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { writeConfig, writeAtomic } from '../lib/store.js'
import { registerObserve } from '../lib/observe.js'
import { buildStateRoutes } from '../lib/observe-state.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_DIR = join(HERE, '..', 'lib', 'client')

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-state-config-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

function fakeObserveCtx() {
  const routes = []
  const ctx = {
    get: (k) => (k === 'connection'
      ? { requestRejection: () => null }
      : k === 'webServer'
        ? { register: (def) => { routes.push(def); return () => {} } }
        : undefined),
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  }
  return { ctx, routes }
}

/** 启动一次，返回一个能反复读 /state 的函数 */
function started(root) {
  const { ctx, routes } = fakeObserveCtx()
  registerObserve(ctx, { root, version: '0.0.0-test', tenancy: { tenant: { ok: true, instanceId: 'me' } } })
  const route = routes.find((r) => String(r.path || '').endsWith('/state'))
  assert.ok(route, '必须有 /state 路由')
  return async () => {
    let status = 0
    let body = ''
    const res = { writeHead: (s) => { status = s }, setHeader: () => {}, end: (s) => { body = String(s ?? '') } }
    await route.handler({ method: 'GET', url: route.path, headers: {} }, res)
    assert.equal(status, 200, `/state 要 200，实际 ${status}`)
    return { state: JSON.parse(body), webuiRoute: routes.some((r) => r.path === '/dsh-fish-webui') }
  }
}

const stateOf = async (root) => (await started(root)()).state

async function eventPage(root, query = '') {
  const handler = buildStateRoutes({ root, deps: {} }).find(([route]) => route === '/events')[1]
  let status
  let body
  await handler({ method: 'GET', url: `/dsh-fish/events${query}` }, {
    writeHead: (code) => { status = code },
    end: (text) => { body = text },
  })
  assert.equal(status, 200)
  return JSON.parse(body)
}

test('事件接口：无效或小数 limit 不绕过条数上限，始终按最新在前返回', async () => {
  await withRoot(async (root) => {
    const events = Array.from({ length: 650 }, (_, i) => ({ id: `e${i}`, type: 'utterance', text: `记录${i}` }))
    await writeAtomic(join(root, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n')
    for (const [query, count] of [
      ['', 80], ['?limit=-1', 80], ['?limit=-Infinity', 80], ['?limit=0', 80],
      ['?limit=NaN', 80], ['?limit=Infinity', 80], ['?limit=0.5', 80],
      ['?limit=2.9', 2], ['?limit=999999', 500], ['?limit=2', 2],
    ]) {
      const result = await eventPage(root, query)
      assert.equal(result.total, 650)
      assert.equal(result.rows.length, count, query)
      assert.deepEqual(result.rows.map((e) => e.id), events.slice(-count).reverse().map((e) => e.id), query)
    }
  })
})

test('事件接口：先按类型与噪音筛选再限量，统计保持完整事件流口径', async () => {
  await withRoot(async (root) => {
    const events = [
      { id: 'e1', type: 'utterance', text: '一句话' },
      { id: 'e2', type: 'meta', text: 'quiet:2026-12-04' },
      { id: 'e3', type: 'revise', text: '改过口' },
      { id: 'e4', type: 'meta', text: 'sleep:2026-12-04' },
      { id: 'e5', type: 'voice', text: '听来的话' },
      { id: 'e6', type: 'meta', text: '家换了：A → B' },
    ]
    await writeAtomic(join(root, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n')
    for (const [query, ids] of [
      ['?limit=3', ['e5', 'e4', 'e3']],
      ['?limit=2&noise=1', ['e6', 'e5']],
      ['?limit=2&type=meta', ['e4']],
      ['?limit=2&type=meta&noise=1', ['e6', 'e4']],
      ['?type=missing', []],
    ]) {
      const { rows, ...counts } = await eventPage(root, query)
      assert.deepEqual(rows.map((e) => e.id), ids, query)
      assert.deepEqual(counts, { total: 3, all: 6, meta: 3, noise: 2 })
    }
    assert.equal(await readFile(join(root, 'events.jsonl'), 'utf8'), events.map((e) => JSON.stringify(e)).join('\n') + '\n')
  })
})

test('设置页的 config：盘上存成什么，/state 就说什么', async () => {
  await withRoot(async (root) => {
    await writeConfig({
      wakesPerDay: 5,
      works: { versionsPerDay: 10, keepVersions: false },
      drive: { enabled: false },
      interest: { enabled: false },
      dream: { enabled: false },
      cue: { enabled: false, flash: false },
      memory: { selfWake: false, echo: false },
    }, root)
    const st = await stateOf(root)
    const c = st.config ?? {}
    assert.equal(c.works?.versionsPerDay, 10, '一天最多几版：存 10 就要说 10（不是回填默认的 2）')
    assert.equal(c.works?.keepVersions, false, '旧版留不留：关着就要说关着')
    assert.equal(c.wakesPerDay, 5, '每天定时醒几次：存 5 就要说 5')
    assert.equal(c.drive?.enabled, false, '梦/主动性这些开关也一样，不能回填成默认开')
    assert.equal(c.interest?.enabled, false)
    assert.equal(c.dream?.enabled, false)
    assert.equal(c.cue?.enabled, false)
    assert.deepEqual(c.cue, { enabled: false, judge: true, flash: false, material: true, withExternalMemory: false })
    assert.equal(c.memory?.selfWake, false)
    assert.equal(c.memory?.echo, false)

    // 观测站还要多说一样：这次启动真把路由挂上没有。改完开关要重启才挂，
    // 只报盘上的 enabled，界面会先摆出一个点开是空白的入口（2026-12-31）。
    const read = started(root)
    const off = await read()
    assert.deepEqual([off.state.webui, off.webuiRoute], [{ enabled: false, ready: false }, false])
    await writeConfig({ webui: { enabled: true } }, root)
    const unready = await read()
    assert.deepEqual([unready.state.webui, unready.webuiRoute], [{ enabled: true, ready: false }, false], '没重启就还没挂')
    const restarted = await started(root)()
    assert.deepEqual([restarted.state.webui, restarted.webuiRoute], [{ enabled: true, ready: true }, true])
  })
})

test('状态计数：未提交对话属于 utterance，系统 meta 与纯记账分别统计', async () => {
  await withRoot(async (root) => {
    const events = [
      { type: 'utterance', flags: ['uncommitted'] }, { type: 'utterance' },
      { type: 'revise' }, { type: 'refusal' }, { type: 'reunion' },
      { type: 'meta', text: 'sleep:2026-12-04' }, { type: 'meta', text: 'quiet:2026-12-04' },
    ].map((e, i) => ({ id: `e${i}`, text: '记录', ts: '2026-12-04T00:00:00Z', ...e }))
    await writeAtomic(join(root, 'events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n')
    const st = await stateOf(root)
    assert.deepEqual(st.counts, { utterance: 2, chat: 1, revise: 1, refusal: 1, reunion: 1, total: 5, all: 7, meta: 2, noise: 1 })
  })
})

test('设置页的 config：客户端读的每一个键，/state 都得给（防以后加设置项忘了同步）', async () => {
  const files = (await readdir(CLIENT_DIR)).filter((f) => f.endsWith('.js'))
  assert.ok(files.length > 0, '前提：lib/client 下要有分片')
  const reads = new Set()
  for (const f of files) {
    const text = await readFile(join(CLIENT_DIR, f), 'utf8')
    for (const m of text.matchAll(/(?:^|[^\w$])(?:s|state)\??\.config\?\.([A-Za-z_$][\w$]*)(?:\?\.([A-Za-z_$][\w$]*))?/g)) {
      reads.add(m[2] ? `${m[1]}.${m[2]}` : m[1])
    }
  }
  assert.ok(reads.size > 0, '前提：客户端确实从状态页里读配置')
  await withRoot(async (root) => {
    const st = await stateOf(root)
    for (const path of reads) {
      const [head, sub] = path.split('.')
      const v = st.config?.[head]
      assert.notEqual(v, undefined, `客户端读 s.config.${head}，/state 却没给这一个键`)
      if (sub) assert.notEqual(v?.[sub], undefined, `客户端读 s.config.${path}，/state 里缺 ${path}`)
    }
  })
})

async function configOf(root) {
  const { ctx, routes } = fakeObserveCtx()
  registerObserve(ctx, { root, version: '0.0.0-test', tenancy: { tenant: { ok: true, instanceId: 'me' } } })
  const route = routes.find((r) => String(r.path || '').endsWith('/config'))
  assert.ok(route, '必须有 /config 路由')
  let status = 0
  let body = ''
  const res = { writeHead: (s) => { status = s }, setHeader: () => {}, end: (s) => { body = String(s ?? '') } }
  await route.handler({ method: 'GET', url: route.path, headers: {} }, res)
  assert.equal(status, 200, `/config 要 200，实际 ${status}`)
  return JSON.parse(body)
}

test('设置页 /config 的 cue：旧配置只有总开关时补齐三路默认开', async () => {
  await withRoot(async (root) => {
    await writeConfig({ cue: { enabled: false } }, root)
    const got = await configOf(root)
    assert.deepEqual(got.config?.cue, { enabled: false, judge: true, flash: true, material: true, withExternalMemory: false })
  })
})
