/**
 * allow-shrink.test.mjs —— 白名单不能悄悄缩水（issue #191 第九节、方案 D1 / D3，2026-12-02）
 *
 * 真机（specteryang，dsh-fish 1.0.6 / dsh-master 0.2.4，macOS）：他拿
 * `POST /dsh-fish/config` 试某个名字认不认，body 里 `tools.allow` 只写了两个玩具名字。
 * 接口当场 200、白名单从 48 项换成那两项，两条正在跑的会话一起失语——连 bash 都调不动，
 * 而她只会答「这件事我做不到」，用户看不出是自己刚刚把名单换掉了。
 *
 * 契约（这一版定下来的三条，改代码前先看这里）：
 *   1. 提交的名单里**少了盘上原有的任何一个名字** = 一次收缩，默认 409、不写盘、不换刀；
 *   2. 要真删，提交方带 `allowShrink: "confirm"`——设置页在用户亲手删名字时自动带上，
 *      外部脚本拿一份小列表试形状不会带，那正是要挡住的那一下；
 *   3. 带 confirm 删掉的那一次也要留一条 error 级的账，写清「少了哪几个」，
 *      不能只有一条 info、也不能只有总数（D3：两天后翻日志得能看出少了什么）。
 *
 * 两处不能误伤（同样有测试盯着）：
 *   · 少了的那几个正好是这次被 sanitize 丢掉的坏名字 —— issue #14 那条要求必须存进去；
 *   · 提交的就是盘上那份（设置页自动保存每次整表回传）—— 不能天天 409。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { registerObserve } from '../lib/observe.js'
import { loadConfig, updateConfig } from '../lib/settings.js'
import { logFile } from '../lib/log.js'
import { rememberFromView, HER_TOOLS } from '../lib/restrict.js'

function fakeCtx() {
  const routes = []
  const cfg = { connection: { requestRejection: () => null } }
  const webServer = { register: (def) => { routes.push(def); return () => {} } }
  return {
    routes,
    cfg,
    get: (k) => (k === 'connection' ? cfg.connection : k === 'webServer' ? webServer : undefined),
    webServer,
    tools: { register: () => {} },
    slots: { inject: () => {}, register: () => {} },
    effect: (fn) => fn(),
    on: () => {},
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    log: () => {},
  }
}

/** 挂起 /config，返回一个能 POST 的把手。 */
async function mounted(root) {
  // 让白名单里的名字都算「这台机器上有」——否则非 strict 那条会把它们当坏名字丢掉，
  // 那测的就不是收缩保护了。
  rememberFromView({
    restrictableNames: new Set([...HER_TOOLS, 'master_search', 'master_fetch', 'master_crawl', 'web_search']),
    visible: new Map([...HER_TOOLS, 'master_search', 'master_fetch', 'master_crawl', 'web_search'].map((n) => [n, {}])),
  })
  const ctx = fakeCtx()
  registerObserve(ctx, { root })
  const route = ctx.routes.find((r) => String(r.path || '').endsWith('/config'))
  assert.ok(route, '必须有 /config 路由')
  return async (payload) => {
    const body = JSON.stringify(payload)
    const req = {
      method: 'POST',
      url: '/dsh-fish/config',
      headers: { 'content-type': 'application/json', 'x-fish-webui': '1' },
      on: (ev, fn) => { if (ev === 'data') fn(Buffer.from(body, 'utf8')); if (ev === 'end') fn() },
    }
    let status = 0
    let out = null
    await route.handler(req, {
      writeHead: (s) => { status = s },
      end: (s) => { out = JSON.parse(s || '{}') },
      setHeader: () => {},
    })
    return { status, out }
  }
}

const FULL = ['master_search', 'master_fetch', 'master_crawl', 'web_search']

test('提交的名单比盘上少东西：409 挡回，盘上一个字都没动', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-shrink-'))
  try {
    await updateConfig({ tools: { allow: FULL } }, root)
    const post = await mounted(root)

    // 报告人那一下：只想试某个名字认不认，body 里只写两个玩具名。
    const { status, out } = await post({ tools: { restrict: true, allow: ['master_search', 'master_fetch'] } })
    assert.equal(status, 409, `少了名字就该挡回：${JSON.stringify(out)}`)
    assert.equal(out.shrinking, true, '要明说是「这次会把名单缩小」')
    assert.deepEqual(out.removed, ['master_crawl', 'web_search'], '少了哪几个要一个不落地交出来')
    assert.equal(out.before, 4, '缩之前有几项')
    assert.equal(out.after, 2, '缩之后会剩几项')

    const after = await loadConfig(root)
    assert.deepEqual(after.config.tools.allow, FULL, '被挡回的那次不许写盘')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('带 allowShrink:"confirm" 就放行——这是他亲手删的，不是脚本试出来的', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-shrink-ok-'))
  try {
    await updateConfig({ tools: { allow: FULL } }, root)
    const post = await mounted(root)

    const { status, out } = await post({
      tools: { restrict: true, allow: ['master_search', 'master_fetch'] },
      allowShrink: 'confirm',
    })
    assert.equal(status, 200, `确认过就该存进去：${JSON.stringify(out)}`)
    assert.deepEqual(out.config.tools.allow, ['master_search', 'master_fetch'])

    const after = await loadConfig(root)
    assert.deepEqual(after.config.tools.allow, ['master_search', 'master_fetch'])
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('确认收缩的那一次要留一条能查的账：少了哪几个、从几项变几项', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-shrink-log-'))
  try {
    await updateConfig({ tools: { allow: FULL } }, root)
    const post = await mounted(root)
    const { status } = await post({
      tools: { allow: ['master_search'] },
      allowShrink: 'confirm',
    })
    assert.equal(status, 200)

    const text = await readFile(logFile(root), 'utf8')
    const hit = text.split('\n').find((l) => l.includes('白名单被收缩'))
    assert.ok(hit, `日志里要有一条收缩记录：${text.slice(-800)}`)
    assert.match(hit, /\[error\]/, '收缩是异常事件，不能记成 info')
    assert.ok(hit.includes('master_fetch') && hit.includes('master_crawl') && hit.includes('web_search'), `少了哪几个要写全：${hit}`)
    assert.ok(hit.includes('4 → 1'), `条数变化要写出来：${hit}`)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('提交的就是盘上那份（自动保存每次整表回传）：照常 200，不挡', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-shrink-same-'))
  try {
    await updateConfig({ tools: { allow: FULL } }, root)
    const post = await mounted(root)

    const { status, out } = await post({ tools: { restrict: true, allow: [...FULL] }, wakesPerDay: 2 })
    assert.equal(status, 200, `名单没动，不该挡：${JSON.stringify(out)}`)
    assert.equal(out.config.wakesPerDay, 2, '同一张表里别的设置照常存')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('少了的那几个本来就不是这台机器上的工具：不算收缩，照旧 200（issue #14）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-shrink-sane-'))
  try {
    // 盘上留着两个这台机器上从来没有过的名字（用户手改过 config.json）。
    await updateConfig({ tools: { allow: ['read_image', 'delete', 'remove'] } }, root)
    const post = await mounted(root)

    const { status, out } = await post({ tools: { restrict: true, allow: ['read_image'] } })
    assert.equal(status, 200, `丢掉一行废字不算收缩，不能 409：${JSON.stringify(out)}`)
    assert.deepEqual(out.config.tools.allow, ['read_image'])
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
