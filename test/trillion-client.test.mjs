// trillion v1 客户端：状态目录发现、token 401 重读、错误码翻译。
// 为什么用本地 HTTP：只测协议边界，不需要真代理；不碰用户 ~/.local/state。
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fsp from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import {
  TrillionError,
  TRILLION_DEFAULT_ORIGIN,
  makeTrillionClient,
  readTrillionEndpoint,
  trillionStateDirs,
} from '../lib/trillion-client.js'

async function withServer(handler, fn) {
  const server = http.createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    return await fn(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

test('trillionStateDirs / readTrillionEndpoint：TRILLION_HOME 的 state 目录优先', async (t) => {
  const base = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-client-'))
  t.after(() => fsp.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const home = join(base, 'home')
  const state = join(home, 'state')
  const xdg = join(base, 'xdg', 'trillion-context')
  await fsp.mkdir(state, { recursive: true })
  await fsp.mkdir(xdg, { recursive: true })
  await fsp.writeFile(join(state, 'history-token'), 'tok-1\n')
  await fsp.writeFile(join(state, 'proxy-origin'), JSON.stringify({ origin: 'http://127.0.0.1:19999/' }))
  // 诱饵：旧目录里放另一个代理，不能被选中
  await fsp.writeFile(join(xdg, 'history-token'), 'decoy\n')
  await fsp.writeFile(join(xdg, 'proxy-origin'), JSON.stringify({ origin: 'http://127.0.0.1:39999' }))
  const env = { TRILLION_HOME: home, XDG_STATE_HOME: join(base, 'xdg') }
  assert.equal(trillionStateDirs({ env, home: base })[0], state)
  const ep = readTrillionEndpoint({ env, home: base })
  assert.equal(ep.dir, state)
  assert.equal(ep.origin, 'http://127.0.0.1:19999')
  assert.equal(ep.token, 'tok-1')
  assert.equal(ep.discovered, true)
})

test('TRILLION_HOME 独占：空 home 也不回落到 XDG 的旧代理', async (t) => {
  const base = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-client-'))
  t.after(() => fsp.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const home = join(base, 'home')
  const xdg = join(base, 'xdg', 'trillion-context')
  await fsp.mkdir(home, { recursive: true })
  await fsp.mkdir(xdg, { recursive: true })
  // 诱饵：旧目录里有一个活着的代理；TRILLION_HOME 已设，就不该看它。
  await fsp.writeFile(join(xdg, 'history-token'), 'decoy\n')
  await fsp.writeFile(join(xdg, 'proxy-origin'), JSON.stringify({ origin: 'http://127.0.0.1:39999' }))
  const env = { TRILLION_HOME: home, XDG_STATE_HOME: join(base, 'xdg') }
  assert.deepEqual(trillionStateDirs({ env, home: base }), [join(home, 'state'), home])
  const ep = readTrillionEndpoint({ env, home: base })
  assert.equal(ep.dir, join(home, 'state'))
  assert.equal(ep.origin, 'http://127.0.0.1:18787')
  assert.equal(ep.discovered, false)
  assert.equal(ep.originFound, false)
})

test('TRILLION_HOME 直接指向 state 的旧用法仍兼容', async (t) => {
  const dir = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-client-'))
  t.after(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  await fsp.writeFile(join(dir, 'history-token'), 'tok-legacy\n')
  await fsp.writeFile(join(dir, 'proxy-origin'), JSON.stringify({ origin: 'http://127.0.0.1:18888' }))
  const ep = readTrillionEndpoint({ env: { TRILLION_HOME: dir }, home: dir })
  assert.equal(ep.origin, 'http://127.0.0.1:18888')
  assert.equal(ep.token, 'tok-legacy')
  assert.equal(ep.discovered, true)
})

test('只有 proxy-origin、没有 history-token：能区分“历史入口没开”', async (t) => {
  const dir = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-client-'))
  t.after(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  await fsp.writeFile(join(dir, 'proxy-origin'), JSON.stringify({ origin: 'http://127.0.0.1:18787' }))
  const ep = readTrillionEndpoint({ env: { TRILLION_HOME: dir }, home: dir })
  assert.equal(ep.originFound, true)
  assert.equal(ep.tokenFound, false)
  assert.equal(ep.discovered, false)
})

test('health 503 原样返回，不抛错', async (t) => {
  await withServer((req, res) => {
    res.writeHead(503, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: false, state: 'starting' }))
  }, async (origin) => {
    const client = makeTrillionClient({ origin, token: 't' })
    const out = await client.health()
    assert.equal(out.status, 503)
    assert.equal(out.body.state, 'starting')
  })
})

test('401 后重读 tokenFile 再试一次；403 翻译成 forbidden_audience', async (t) => {
  const dir = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-client-'))
  t.after(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const tokenFile = join(dir, 'history-token')
  await fsp.writeFile(tokenFile, 'old')
  let calls = 0
  await withServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      calls += 1
      if (req.url === '/__trillion/v1/history/search' && req.headers['x-trillion-token'] === 'old') {
        res.writeHead(401, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'unauthorized' }))
        return
      }
      if (req.headers['x-trillion-token'] !== 'new' && req.headers['x-trillion-token'] !== 'old') {
        res.writeHead(403, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'forbidden_audience' }))
        return
      }
      const body = JSON.parse(raw || '{}')
      if (body.audience !== 'owner') {
        res.writeHead(403, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'forbidden_audience' }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ v: 1, results: [], perConversation: [] }))
    })
  }, async (origin) => {
    const client = makeTrillionClient({ origin, token: 'old', tokenFile })
    await fsp.writeFile(tokenFile, 'new')
    const out = await client.search({ audience: 'owner', conversationIds: ['a'] })
    assert.equal(out.v, 1)
    assert.equal(calls, 2)

    const bad = makeTrillionClient({ origin, token: 'evil' })
    await assert.rejects(
      () => bad.search({ audience: 'guest', conversationIds: ['a'] }),
      (err) => err instanceof TrillionError && err.code === 'forbidden_audience',
    )
  })
})

test('instances：死 pid 跳过，同 lane 最新胜出', async (t) => {
  const dir = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-client-'))
  t.after(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const instances = join(dir, 'instances')
  await fsp.mkdir(instances, { recursive: true })
  const write = (name, body) => fsp.writeFile(join(instances, name), JSON.stringify(body))
  await write('dead.json', {
    origin: 'http://127.0.0.1:1111', pid: 2147483647, startedAt: 999, lane: 'dsh',
  })
  await write('dsh-old.json', {
    origin: 'http://127.0.0.1:2222', pid: process.pid, startedAt: 200, lane: 'dsh',
  })
  await write('dsh-new.json', {
    origin: 'http://127.0.0.1:3333', pid: process.pid, startedAt: 300, lane: 'dsh',
  })
  await write('claude.json', {
    origin: 'http://127.0.0.1:4444', pid: process.pid, startedAt: 400, lane: 'claude',
  })
  await fsp.writeFile(join(dir, 'history-token'), 'tok\n')
  const ep = readTrillionEndpoint({ env: { TRILLION_HOME: dir }, home: dir })
  assert.equal(ep.origin, 'http://127.0.0.1:3333')
  assert.equal(ep.source, 'instance')
  assert.equal(ep.instanceFile, join(instances, 'dsh-new.json'))
  assert.equal(ep.discovered, true)
})

test('instances 优先于 proxy-origin；proxy-origin 只作回落', async (t) => {
  const dir = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-client-'))
  t.after(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const instances = join(dir, 'instances')
  await fsp.mkdir(instances, { recursive: true })
  await fsp.writeFile(join(instances, 'a.json'), JSON.stringify({
    origin: 'http://127.0.0.1:5555', pid: process.pid, startedAt: 900, lane: 'dsh',
  }))
  await fsp.writeFile(join(dir, 'proxy-origin'), JSON.stringify({ origin: 'http://127.0.0.1:6666/' }))
  await fsp.writeFile(join(dir, 'history-token'), 'tok\n')
  const ep = readTrillionEndpoint({ env: { TRILLION_HOME: dir }, home: dir })
  assert.equal(ep.origin, 'http://127.0.0.1:5555')
  assert.equal(ep.source, 'instance')
})

test('proxy-origin 的 pid 已死、lane 不对或端口已释放时不采用', async (t) => {
  const dir = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-client-'))
  t.after(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  await fsp.writeFile(join(dir, 'proxy-origin'), JSON.stringify({
    origin: 'http://127.0.0.1:6666', pid: 2147483647, lane: 'dsh',
  }))
  await fsp.writeFile(join(dir, 'history-token'), 'tok\n')
  let ep = readTrillionEndpoint({ env: { TRILLION_HOME: dir }, home: dir })
  assert.equal(ep.discovered, false)
  assert.equal(ep.origin, TRILLION_DEFAULT_ORIGIN)

  await fsp.writeFile(join(dir, 'proxy-origin'), JSON.stringify({
    origin: 'http://127.0.0.1:6666', pid: process.pid, lane: 'claude',
  }))
  ep = readTrillionEndpoint({ env: { TRILLION_HOME: dir }, home: dir })
  assert.equal(ep.discovered, false)

  await fsp.writeFile(join(dir, 'proxy-origin'), JSON.stringify({
    origin: 'http://127.0.0.1:6666', pid: process.pid, lane: 'dsh', portReleasedAt: 1,
  }))
  ep = readTrillionEndpoint({ env: { TRILLION_HOME: dir }, home: dir })
  assert.equal(ep.discovered, false)
})

test('instances：portReleasedAt 跳过；没有 dsh 时不用 claude 实例', async (t) => {
  const dir = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-client-'))
  t.after(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const instances = join(dir, 'instances')
  await fsp.mkdir(instances, { recursive: true })
  const write = (name, body) => fsp.writeFile(join(instances, name), JSON.stringify(body))
  await write('dsh-old.json', {
    origin: 'http://127.0.0.1:2222', pid: process.pid, startedAt: 200, lane: 'dsh',
  })
  await write('dsh-draining.json', {
    origin: 'http://127.0.0.1:3333', pid: process.pid, startedAt: 300, lane: 'dsh', portReleasedAt: 1,
  })
  await write('claude.json', {
    origin: 'http://127.0.0.1:4444', pid: process.pid, startedAt: 400, lane: 'claude',
  })
  await fsp.writeFile(join(dir, 'history-token'), 'tok\n')
  let ep = readTrillionEndpoint({ env: { TRILLION_HOME: dir }, home: dir })
  assert.equal(ep.origin, 'http://127.0.0.1:2222')
  assert.equal(ep.source, 'instance')

  await fsp.rm(join(instances, 'dsh-old.json'))
  ep = readTrillionEndpoint({ env: { TRILLION_HOME: dir }, home: dir })
  assert.equal(ep.discovered, false)
  assert.equal(ep.origin, TRILLION_DEFAULT_ORIGIN)
})

test('instances 有入口但没有 token：originFound 真、discovered 假', async (t) => {
  const dir = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-client-'))
  t.after(() => fsp.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  const instances = join(dir, 'instances')
  await fsp.mkdir(instances, { recursive: true })
  await fsp.writeFile(join(instances, 'a.json'), JSON.stringify({
    origin: 'http://127.0.0.1:7777', pid: process.pid, startedAt: 100,
  }))
  const ep = readTrillionEndpoint({ env: { TRILLION_HOME: dir }, home: dir })
  assert.equal(ep.origin, 'http://127.0.0.1:7777')
  assert.equal(ep.originFound, true)
  assert.equal(ep.tokenFound, false)
  assert.equal(ep.discovered, false)
})
