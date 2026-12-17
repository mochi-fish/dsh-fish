/**
 * route-slow.test.mjs —— 路由慢过阈值就留一行日志（issue #184）
 *
 * 守住的事：
 *   1. 慢请求留一行 `route slow`，带方法、路径、毫秒数
 *   2. 快的请求一个字都不留（不然日志刷屏，等于没日志）
 *   3. 信任校验没过的请求不算「这一页慢」，不该去量 handler
 *   4. handler 抛错时慢日志照样能记，不是抛了就不管耗时
 *   5. 0.2.3+ 没有 requestRejection 时不在这层拦（由 WebServer 准入）；服务缺失或形态不对仍 503
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { makeGuarded } from '../lib/observe-http.js'
import { logFile } from '../lib/log.js'

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-route-slow-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

/** 一个只肯放行的假 connection：看得出「没被挡」。宿主那边是从 ctx.get('connection') 取的 */
const ctxWith = (connection) => ({ get: (key) => (key === 'connection' ? connection : null) })

function fakeRes() {
  return {
    code: 0,
    body: '',
    headersSent: false,
    writeHead(code) { this.code = code; this.headersSent = true },
    end(b) { this.body = String(b ?? '') },
  }
}

const logText = async (root) => {
  try {
    return await readFile(logFile(root), 'utf8')
  } catch {
    return ''
  }
}

test('慢请求留一行 route slow：带方法、路径、毫秒数', async () => {
  await withRoot(async (root) => {
    const guarded = makeGuarded(ctxWith({ requestRejection: () => null }), root, { slowMs: 0 })
    const h = guarded(async (_req, res) => {
      res.writeHead(200)
      res.end('ok')
    })
    await h({ method: 'GET', url: '/dsh-fish/state' }, fakeRes())
    const log = await logText(root)
    assert.match(log, /route slow/)
    assert.match(log, /GET \/dsh-fish\/state/)
    assert.match(log, /"ms"/)
  })
})

test('快请求一个字都不留', async () => {
  await withRoot(async (root) => {
    const guarded = makeGuarded(ctxWith({ requestRejection: () => null }), root, { slowMs: 60_000 })
    const h = guarded(async (_req, res) => {
      res.writeHead(200)
      res.end('ok')
    })
    await h({ method: 'GET', url: '/dsh-fish/state' }, fakeRes())
    assert.equal(await logText(root), '', '没超阈值就不该写日志')
  })
})

test('信任校验没过：不量、不记 route slow', async () => {
  await withRoot(async (root) => {
    const ctx = ctxWith({ requestRejection: () => 'no-cookie' })
    const guarded = makeGuarded(ctx, root, { slowMs: 0 })
    let called = false
    const h = guarded(async (_req, res) => {
      called = true
      res.writeHead(200)
      res.end('ok')
    })
    const res = fakeRes()
    await h({ method: 'GET', url: '/dsh-fish/state' }, res)
    assert.equal(called, false, '被挡的请求不该进 handler')
    assert.ok(res.code >= 400)
    assert.ok(!(await logText(root)).includes('route slow'), '挡掉的请求不是「这一页慢」')
  })
})

test('connection 在但没有 requestRejection：0.2.3+ 宿主交给 WebServer 准入，不在这层 503', async () => {
  await withRoot(async (root) => {
    let called = false
    const res = fakeRes()
    await makeGuarded(ctxWith({}), root)(async (_req, r) => {
      called = true
      r.writeHead(200)
      r.end('ok')
    })({ method: 'GET', url: '/dsh-fish/state' }, res)
    assert.equal(called, true, '新宿主把栅栏挪到 WebServer，插件不该再拦一道')
    assert.equal(res.code, 200)
  })
})

test('conn 服务拿不到、或字段在但不是函数：仍然 503，不放行', async () => {
  await withRoot(async (root) => {
    for (const conn of [null, { requestRejection: true }]) {
      let called = false
      const res = fakeRes()
      await makeGuarded(ctxWith(conn), root)(() => { called = true })({ method: 'GET' }, res)
      assert.equal(res.code, 503)
      assert.equal(called, false)
    }
  })
})

test('handler 抛错时耗时照样记', async () => {
  await withRoot(async (root) => {
    const guarded = makeGuarded(ctxWith({ requestRejection: () => null }), root, { slowMs: 0 })
    const h = guarded(async () => {
      throw Object.assign(new Error('boom'), { statusCode: 500 })
    })
    const res = fakeRes()
    await h({ method: 'POST', url: '/dsh-fish/state', headers: { 'content-type': 'application/json', 'x-fish-webui': '1' } }, res)
    const log = await logText(root)
    assert.match(log, /处理这条请求时抛错/)
    assert.match(log, /route slow/, '抛错了也要知道自己慢')
  })
})

