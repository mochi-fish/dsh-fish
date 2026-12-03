/**
 * 记忆星图小站（lib/mapserve.js）的守卫（2026-12-03）。
 *
 * 星图吐的是她的记忆本身，光靠 Host 头和「不认浏览器」挡不住本机别的程序直接来读，
 * 所以每次起服务生成一个随机口令，交出去的地址带着它。这里守的是：
 *   1. 没带口令、带错口令一律 403，而且 403 之前不去渲染那张图；
 *   2. 带对口令 200（GET / HEAD，/、/map、/map.html 都一样）；
 *   3. 口令每次起服务换一个，重复启动不换，关了旧地址作废；
 *   4. /dsh-fish/memory-map 交回的地址带口令、不许缓存；栅栏不放行时连地址都不给。
 * 测试一律用随机端口（port: 0），不碰 17322。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { startMapServer, closeMapServer, mapUrl } from '../lib/mapserve.js'
import { registerObserve } from '../lib/observe.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const KEY_RE = /^http:\/\/127\.0\.0\.1:(\d+)\/\?key=([0-9a-f]{64})$/

async function up(opts) {
  const st = startMapServer(opts)
  for (let i = 0; i < 200 && !st.url; i++) await sleep(10)
  assert.ok(st.url, '服务必须在 2 秒内起来')
  return st
}

/** 能指定 Host / Origin 的最小请求器：fetch 不让改 Host。路径带上查询串。 */
function get(url, { method = 'GET', host, headers } = {}) {
  const u = new URL(url)
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      method,
      headers: { ...(host ? { host } : {}), ...(headers || {}) },
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    req.end()
  })
}

/** 从带口令的地址里拆出 origin 和口令。 */
function parts(url) {
  const m = KEY_RE.exec(url)
  assert.ok(m, `地址的样子不对：${url.replace(/key=[^&]*/, 'key=…')}`)
  return { origin: `http://127.0.0.1:${m[1]}`, key: m[2] }
}

test('交出去的地址带口令：64 位十六进制，参数叫 key，不撞页面自己认的那几个参数', async () => {
  const st = await up({ port: 0, getHtml: () => '<p>星图</p>' })
  const { key } = parts(st.url)
  assert.equal(mapUrl(), st.url, 'mapUrl() 交的就是这个带口令的地址')
  // 页面脚本按 location.href 认 t= / z= / sim=，还会整串找 static、showpanel：口令不能碰上
  assert.doesNotMatch(st.url, /[?&](t|z|sim)=/)
  assert.doesNotMatch(key, /static|showpanel/i)
  closeMapServer()
  assert.equal(mapUrl(), '', '停掉之后不该还留着一个能点的地址')
})

test('没带口令、口令不对一律 403，而且不去渲染那张图；带对才 200', async () => {
  let rendered = 0
  const st = await up({ port: 0, getHtml: () => { rendered += 1; return '<p>星图正文</p>' } })
  const { origin, key } = parts(st.url)
  const other = key.replace(/./g, (c) => (c === '0' ? '1' : '0'))
  const wrong = [
    `${origin}/`, // 不带
    `${origin}/map`,
    `${origin}/?key=`, // 空的
    `${origin}/?key=${other}`, // 一样长、不一样
    `${origin}/?key=${key.slice(0, 32)}`, // 只带一半
    `${origin}/?key=${key}0`, // 多一位
    // 大小写也算不一样（口令里一个字母都没有时这一条跳过）
    ...(key.toUpperCase() !== key ? [`${origin}/?key=${key.toUpperCase()}`] : []),
    `${origin}/?k=${key}`, // 参数名不对
    `${origin}/nope`, // 没这一页、也没口令：先 403，不告诉它有没有这一页
  ]
  for (const url of wrong) {
    const r = await get(url)
    assert.equal(r.status, 403, `应当 403：${url.replace(key, '<口令>').replace(other, '<错口令>')}`)
    assert.match(r.body, /重新点「打开记忆星图」/, '403 要告诉人怎么拿到新地址')
    assert.doesNotMatch(r.body, /星图正文/)
  }
  const head = await get(`${origin}/`, { method: 'HEAD' })
  assert.equal(head.status, 403, 'HEAD 不带口令也一样')
  assert.equal(rendered, 0, '口令不对时一次都不该去渲染')

  for (const path of ['/', '/map', '/map.html']) {
    const r = await get(`${origin}${path}?key=${key}`)
    assert.equal(r.status, 200, `${path} 带对口令应当 200`)
    assert.match(r.body, /星图正文/)
    assert.equal(r.headers['cache-control'], 'no-store')
    assert.equal(r.headers['referrer-policy'], 'no-referrer', '带口令的地址不能经 Referer 带出去')
  }
  const okHead = await get(st.url, { method: 'HEAD' })
  assert.equal(okHead.status, 200)
  assert.equal(okHead.body, '')
  const nf = await get(`${origin}/nope?key=${key}`)
  assert.equal(nf.status, 404, '口令对了，才轮到「有没有这一页」')
  closeMapServer()
})

test('口令对也照旧认 Host、不认浏览器，也照旧只读', async () => {
  const st = await up({ port: 0, getHtml: () => 'x' })
  assert.equal((await get(st.url, { host: 'evil.example.com' })).status, 403, 'Host 不对照旧 403（DNS rebinding）')
  assert.equal((await get(st.url, { headers: { origin: 'http://evil.example.com' } })).status, 403, '带 Origin 的照旧 403')
  assert.equal((await get(st.url, { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403)
  assert.equal((await get(st.url, { host: `localhost:${st.port}` })).status, 200, 'localhost 与 127.0.0.1 都算自己')
  assert.equal((await get(st.url, { method: 'POST' })).status, 405)
  closeMapServer()
})

test('口令每次起服务换一个；重复启动不换；关了旧地址作废', async () => {
  const a = await up({ port: 0, getHtml: () => '第一版' })
  const again = startMapServer({ getHtml: () => '第二版' })
  assert.equal(again.url, a.url, '服务还在跑时再调一次，只换 getHtml，口令和端口都不动')
  assert.equal((await get(a.url)).body, '第二版')
  const oldKey = parts(a.url).key
  closeMapServer()

  const b = await up({ port: 0, getHtml: () => '新的一次' })
  const { origin, key } = parts(b.url)
  assert.notEqual(key, oldKey, '重新起服务要换一个口令')
  assert.equal((await get(`${origin}/?key=${oldKey}`)).status, 403, '上一次的口令到这一次不认')
  assert.equal((await get(b.url)).status, 200)
  closeMapServer()
})

// ---- /dsh-fish/memory-map：地址只从信任栅栏后面交出去 ----

/** 把 observe.js 的路由收下来；connection 的驳回值由调用方给。 */
async function withRoutes(rejection, fn) {
  const box = await mkdtemp(join(tmpdir(), 'fish-mapkey-'))
  const root = join(box, 'dsh-fish')
  const routes = []
  const ctx = {
    get: (k) => (k === 'connection'
      ? { requestRejection: () => rejection }
      : k === 'webServer'
        ? { register: (def) => { routes.push(def); return () => {} } }
        : undefined),
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  }
  // 先在随机端口上起好：registerObserve 里那次 startMapServer 只换 getHtml，不去占 17322
  await up({ port: 0, getHtml: () => 'x' })
  const handle = registerObserve(ctx, { root })
  const call = async (url) => {
    const route = routes
      .filter((r) => url === r.path || url.startsWith(`${r.path}/`) || url.startsWith(`${r.path}?`))
      .sort((a, b) => b.path.length - a.path.length)[0]
    assert.ok(route, `没有接 ${url} 的路由`)
    const out = { status: 0, headers: {}, body: '' }
    const res = {
      writableEnded: false,
      writeHead: (s, h) => { out.status = s; out.headers = h || {} },
      setHeader: () => {},
      end: (s) => { out.body = String(s ?? ''); out.writableEnded = true },
    }
    await route.handler({ method: 'GET', url, headers: { host: '127.0.0.1:4695' } }, res)
    return out
  }
  try {
    return await fn({ call })
  } finally {
    handle.dispose()
    closeMapServer()
    await rm(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

test('/dsh-fish/memory-map 交回的地址带口令、不许缓存，拿着它能打开那一页', async () => {
  await withRoutes(null, async ({ call }) => {
    const r = await call('/dsh-fish/memory-map')
    assert.equal(r.status, 200)
    assert.equal(r.headers['cache-control'], 'no-store', '带口令的回包不许被缓存')
    const { url } = JSON.parse(r.body)
    assert.equal(url, mapUrl())
    const { origin } = parts(url)
    assert.equal((await get(url)).status, 200, '设置页拿到的地址点开就能看')
    assert.equal((await get(`${origin}/`)).status, 403, '同一个端口，不带口令照样 403')
  })
})

test('信任栅栏不放行时，/dsh-fish/memory-map 连地址都不给', async () => {
  await withRoutes(403, async ({ call }) => {
    const r = await call('/dsh-fish/memory-map')
    assert.equal(r.status, 403)
    assert.doesNotMatch(r.body, /key=/, '口令不能从被拒的回包里漏出去')
  })
})
