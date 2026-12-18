/**
 * audit-0c-fixes.test.mjs —— 2026-12-17 审计批次 0C 的回归
 *
 * 这里守三个口子：
 *   1. /config 的 GET 与保存回执不再把 bridge.token、云备份密码与请求头回吐给页面；
 *   2. 所有 /dsh-fish/* 路由的非 GET/HEAD 请求统一过写边界（CSRF 头 + 主人判定）；
 *   3. 记忆图判断悬停提示里的 why 进 innerHTML 前转义。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { registerObserve } from '../lib/observe.js'
import { writeConfig } from '../lib/store.js'
import { MEMORY_MAP_HTML_B64 } from '../lib/memorymap-html.js'

const BRIDGE_TOKEN = 'AUDIT_SECRET_BRIDGE_TOKEN_9f3a'
const WEBDAV_PASS = 'AUDIT_SECRET_WEBDAV_PASS_7c1d'
const HTTP_HEADER = 'Authorization: Bearer AUDIT_SECRET_HEADER_TOKEN_5521'

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-audit-0c-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
}

function harness(root) {
  const routes = new Map()
  const ctx = {
    get(name) {
      if (name === 'connection') return { requestRejection: () => null }
      if (name === 'webServer') {
        return { register(ex) { routes.set(ex.path, ex.handler); return () => {} } }
      }
      return undefined
    },
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  }
  const obs = registerObserve(ctx, { root, version: '0.0.0-test' })
  return { routes, obs }
}

async function call(handler, method, path, { body = '', headers = {} } = {}) {
  const req = Object.assign(Readable.from(body ? [Buffer.from(body)] : []), {
    method,
    url: path,
    headers,
  })
  let status = 0
  let text = ''
  const res = {
    writableEnded: false,
    writeHead(code) { status = code },
    end(chunk) { text = String(chunk ?? ''); res.writableEnded = true },
  }
  await handler(req, res)
  return { status, text, json: text ? JSON.parse(text) : null }
}

async function seededRoot(root) {
  await writeFile(join(root, 'events.jsonl'), '')
  await writeFile(join(root, 'owner.json'), '{"mid":"1"}\n')
  await writeConfig({
    bridge: { port: 0, token: BRIDGE_TOKEN },
    cloud: {
      enabled: false,
      targets: [
        { id: 'dav1', kind: 'webdav', name: '备份盘', url: 'https://dav.example.test/dav/', user: 'u', pass: WEBDAV_PASS },
        { id: 'http1', kind: 'http', name: '对象存储', url: 'https://up.example.test/{{name}}', headers: HTTP_HEADER },
      ],
    },
  }, root)
}

test('/config 的 GET 与保存回执不回吐 bridge.token、云备份密码与请求头', () => withRoot(async (root) => {
  await seededRoot(root)
  const { routes, obs } = harness(root)
  try {
    const route = [...routes.entries()].find(([p]) => p.endsWith('/config'))?.[1]
    assert.ok(route, '必须有 /config 路由')
    const get = await call(route, 'GET', '/dsh-fish/config')
    assert.equal(get.status, 200, get.text)
    const raw = get.text
    assert.ok(!raw.includes(BRIDGE_TOKEN), 'GET 回执里不能出现桥令牌')
    assert.ok(!raw.includes(WEBDAV_PASS), 'GET 回执里不能出现 WebDAV 密码')
    assert.ok(!raw.includes(HTTP_HEADER), 'GET 回执里不能出现自定义请求头')
    assert.equal(get.json.config.bridge.token, '')
    assert.equal(get.json.config.bridge.hasToken, true)
    const dav = get.json.config.cloud.targets.find((t) => t.id === 'dav1')
    assert.equal(dav.pass, '')
    assert.equal(dav.filled.pass, true)
    const http = get.json.config.cloud.targets.find((t) => t.id === 'http1')
    assert.equal(http.headers, '')
    assert.equal(http.filled.headers, true)

    const post = await call(route, 'POST', '/dsh-fish/config', {
      body: JSON.stringify({ growthDays: 31 }),
      headers: { 'content-type': 'application/json', 'x-fish-webui': '1' },
    })
    assert.equal(post.status, 200, post.text)
    assert.ok(!post.text.includes(BRIDGE_TOKEN), '保存回执里不能出现桥令牌')
    assert.ok(!post.text.includes(WEBDAV_PASS), '保存回执里不能出现 WebDAV 密码')
    assert.ok(!post.text.includes(HTTP_HEADER), '保存回执里不能出现自定义请求头')
    assert.equal(post.json.config.bridge.hasToken, true)
  } finally {
    obs.dispose()
  }
}))

test('写边界：所有 /dsh-fish/* 路由的非 GET/HEAD 请求缺头一律 415', () => withRoot(async (root) => {
  await seededRoot(root)
  const { routes, obs } = harness(root)
  try {
    const fish = [...routes.entries()].filter(([p]) => p.startsWith('/dsh-fish') && !p.startsWith('/dsh-fish-webui'))
    assert.ok(fish.length >= 10, `应该有足的 /dsh-fish 路由，实际 ${fish.length}`)
    for (const [path, handler] of fish) {
      const r = await call(handler, 'POST', path)
      assert.equal(r.status, 415, `${path} 的 POST 缺头应被 415 挡下，实际 ${r.status}`)
    }
  } finally {
    obs.dispose()
  }
}))

test('写边界：/owner 无写边界头不落盘，带齐同源头才放行', () => withRoot(async (root) => {
  await seededRoot(root)
  const { routes, obs } = harness(root)
  try {
    const handler = [...routes.entries()].find(([p]) => p.endsWith('/owner'))?.[1]
    assert.ok(handler, '必须有 /owner 路由')
    const before = await readFile(join(root, 'owner.json'), 'utf8')
    const noHeaders = await call(handler, 'POST', '/dsh-fish/owner', { body: JSON.stringify({ nickname: 'BAD' }) })
    assert.notEqual(noHeaders.status, 200)
    assert.equal(await readFile(join(root, 'owner.json'), 'utf8'), before, '缺头请求不能改写 owner.json')
    const badOrigin = await call(handler, 'POST', '/dsh-fish/owner', {
      body: JSON.stringify({ nickname: 'BAD' }),
      headers: { 'content-type': 'application/json', 'x-fish-webui': '1', 'sec-fetch-site': 'cross-site' },
    })
    assert.equal(badOrigin.status, 403)
    const ok = await call(handler, 'POST', '/dsh-fish/owner', {
      body: JSON.stringify({ nickname: 'GOOD' }),
      headers: { 'content-type': 'application/json', 'x-fish-webui': '1', 'sec-fetch-site': 'same-origin' },
    })
    assert.equal(ok.status, 200, ok.text)
  } finally {
    obs.dispose()
  }
}))

test('记忆图判断悬停提示：why 进 innerHTML 前要转义（行为测试）', () => {
  const h = Buffer.from(MEMORY_MAP_HTML_B64, 'base64').toString('utf8')
  const src = h.match(/function standTipHtml\(n\)\s*\{[\s\S]*?\n  \}/)?.[0] ?? ''
  assert.ok(src, '找不到 standTipHtml')
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const build = new Function('escAttr', 'STAND_TEXT', 'standOf', 'dt', `${src}\nreturn standTipHtml`)(
    esc, { view: '她的看法', hold: '她认可的', guess: '她的猜测' }, () => 'view', () => '2026-12-18',
  )
  const payload = '"><img src=x onerror=alert(1)><script>alert(2)</script>'
  const out = build({ why: payload, at: 1 })
  assert.ok(out.includes('&lt;img'), `why 里的标签必须实体化：${out}`)
  assert.ok(!out.includes('<img'), `why 里的裸标签不能进 innerHTML：${out}`)
  assert.ok(!out.includes('<script>'), `why 里的脚本标签不能进 innerHTML：${out}`)
})
