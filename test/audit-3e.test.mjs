// 审计批次 3E 的 P3 修复回归：G20-08..17 / G21-07..10 / G30-05..07、G30-09。
// 每一条都用行为断言锁住，不只做源码字符串检查；确实没法从外部把错误条件造出来的
// （注释口径、registerObserve 里的单条路由）、才退回读源码断言。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, existsSync, chmodSync, openSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { Writable } from 'node:stream'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { normTarget } from '../lib/cloudtargets.js'
import { publicOwner, parseCookieInput } from '../lib/owner.js'
import { git, webdav, command, fillCmdTpl } from '../lib/clouddrive.js'
import { SMTPSender } from '../lib/cloudsmtp.js'
import { runCloudBackup, queuePath, cloudSizeText, cloudLine } from '../lib/cloudbackup.js'
import { runAutoBackup, runLatestBackup, LATEST_NAME } from '../lib/autobackup.js'
import { send, readOnlyDenied } from '../lib/observe-http.js'
import { buildStateRoutes } from '../lib/observe-state.js'
import { buildDataRoutes } from '../lib/observe-data.js'
import { buildHomeRoutes } from '../lib/observe-home.js'
import { buildBiliRoutes } from '../lib/observe-bili.js'
import { buildOutingRoutes } from '../lib/observe-outing.js'
import { avatarInfo } from '../lib/avatar.js'
import { recordBridgeClaim, bridgeRecordFile, bridgeSessions, withBridgeLock } from '../lib/bridgeclaim.js'
import { setRetiredSessions, isRetiredSession, markBridgeSession, isBridgeSessionId, seedBridgeSessions } from '../lib/claim.js'
import { noteImOwnerDelivery, resetHeardBusState } from '../lib/hearin.js'
import { logFile } from '../lib/log.js'

const execFileP = promisify(execFile)
const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT_LIB = resolve(HERE, '..', 'lib')

function withRoot(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-fish-audit3e-'))
  try {
    return fn(dir)
  } finally {
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* 清不掉也没关系 */ }
  }
}

async function withRootAsync(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-fish-audit3e-'))
  try {
    return await fn(dir)
  } finally {
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* 清不掉也没关系 */ }
  }
}

/** 最小数据根：events/config/owner/diary，够让 runAutoBackup 打出一份历史档。 */
function makeRoot(root) {
  writeFileSync(join(root, 'config.json'), '{}', 'utf8')
  writeFileSync(join(root, 'owner.json'), JSON.stringify({ name: '主人' }), 'utf8')
  mkdirSync(join(root, 'diary'), { recursive: true })
  writeFileSync(join(root, 'diary', '2026-11-14.md'), '今天也在。', 'utf8')
  writeFileSync(join(root, 'events.jsonl'), `${JSON.stringify({ v: 1, t: '2026-11-14T06:00:00.000Z', kind: 'meta', note: 'test' })}\n`, 'utf8')
}

function setCloud(root, cloud) {
  const file = join(root, 'config.json')
  let cfg = {}
  try { cfg = JSON.parse(readFileSync(file, 'utf8')) } catch { cfg = {} }
  cfg.cloud = { ...(cfg.cloud ?? {}), ...cloud }
  writeFileSync(file, JSON.stringify(cfg, null, 2), 'utf8')
}

/** 装一个可控的 fetch 桩：handler(call) 返回 {ok,status,json|text|buf,headers}。 */
function mockFetch(handler) {
  const prev = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, opts = {}) => {
    const call = {
      url: String(url),
      method: String(opts.method ?? 'GET').toUpperCase(),
      body: opts.body === undefined ? undefined : String(opts.body),
      headers: opts.headers ?? {},
    }
    calls.push(call)
    const out = (await handler(call)) ?? {}
    const ok = out.ok !== false
    const status = out.status ?? (ok ? 200 : 404)
    const text = out.text ?? (out.json !== undefined ? JSON.stringify(out.json) : '')
    const bytes = out.buf ?? (text ? Buffer.from(text) : new Uint8Array(0))
    return {
      ok,
      status,
      headers: out.headers ?? {},
      text: async () => text,
      arrayBuffer: async () => bytes,
    }
  }
  return { calls, restore: () => { globalThis.fetch = prev } }
}

/** 一个够用的 res 桩：记下状态码、头和 body，供路由 handler 调用。 */
function resOf() {
  return {
    code: 0,
    headers: {},
    body: '',
    writableEnded: false,
    destroyed: false,
    writeHead(code, headers = {}) { this.code = code; this.headers = headers; return this },
    end(chunk = '') {
      if (chunk !== undefined && chunk !== null) this.body += String(chunk)
      this.writableEnded = true
      return this
    },
  }
}

function reqOf(method, path, extra = {}) {
  return { method, url: `/dsh-fish${path}`, headers: {}, ...extra }
}

test('G20-08 normTarget 只认明确的布尔写法，字符串 false/0 不再被 Boolean() 转成 true', () => {
  const off = normTarget({ kind: 'git', repo: 'a/b', token: 't', enabled: 'false', releaseAssets: 'true' }, 0)
  assert.equal(off.enabled, false)
  assert.equal(off.releaseAssets, true)

  const zero = normTarget({ kind: 'git', repo: 'a/b', token: 't', enabled: '0', releaseAssets: '0' }, 0)
  assert.equal(zero.enabled, false)
  assert.equal(zero.releaseAssets, false)

  // 认不出的值退回默认，不把用户的开关随便当成 true/false
  const unknown = normTarget({ kind: 'git', repo: 'a/b', token: 't', enabled: 'maybe', releaseAssets: 'maybe' }, 0)
  assert.equal(unknown.enabled, true)
  assert.equal(unknown.releaseAssets, false)

  const real = normTarget({ kind: 'git', repo: 'a/b', token: 't', enabled: false, releaseAssets: true }, 0)
  assert.equal(real.enabled, false)
  assert.equal(real.releaseAssets, true)
})

test('G20-09 空值 cookie 不算已提供：hasCookie/hasCsrf 与 parseCookieInput 的 missing', () => {
  const blank = publicOwner({ cookie: 'SESSDATA=; bili_jct=' })
  assert.equal(blank.hasCookie, false)
  assert.equal(blank.hasCsrf, false)

  const half = publicOwner({ cookie: 'SESSDATA=abc; bili_jct=' })
  assert.equal(half.hasCookie, true)
  assert.equal(half.hasCsrf, false)

  const parsed = parseCookieInput('SESSDATA=abc; bili_jct=')
  assert.match(parsed.cookie, /SESSDATA=abc/)
  assert.ok(parsed.missing.includes('bili_jct'), `missing 应包含空值键: ${JSON.stringify(parsed.missing)}`)

  const empty = parseCookieInput('SESSDATA=; bili_jct=')
  assert.equal(empty.cookie, '')
  assert.ok(empty.missing.includes('SESSDATA'))

  // 真实值照样保留
  const good = publicOwner({ cookie: 'SESSDATA=abc; bili_jct=xyz' })
  assert.equal(good.hasCookie, true)
  assert.equal(good.hasCsrf, true)
})

test('G20-10 git.probe 缺 private 字段不给绿勾；GitLab tree 翻页；WebDAV 无命名空间前缀与块内取长度', async () => {
  // 1) 非 GitLab API 缺 private 字段：不能报「确认是私有」
  {
    const mock = mockFetch(() => ({ json: { default_branch: 'main' } }))
    try {
      const r = await git.probe({ kind: 'git', repo: 'me/repo', token: 'tok' })
      assert.equal(r.ok, false)
      assert.equal(r.public, false)
      assert.match(r.note, /没有 private 字段/)
    } finally { mock.restore() }
  }
  {
    const mock = mockFetch(() => ({ json: { private: true, default_branch: 'main' } }))
    try {
      const r = await git.probe({ kind: 'git', repo: 'me/repo', token: 'tok' })
      assert.equal(r.ok, true)
      assert.equal(r.public, false)
    } finally { mock.restore() }
  }
  {
    const mock = mockFetch(() => ({ json: { private: false, default_branch: 'main' } }))
    try {
      const r = await git.probe({ kind: 'git', repo: 'me/repo', token: 'tok' })
      assert.equal(r.ok, false)
      assert.equal(r.public, true)
    } finally { mock.restore() }
  }

  // 2) GitLab tree 按 x-next-page 翻页，第二页也要收进来
  {
    const page1 = Array.from({ length: 100 }, (_, i) => ({ id: `a${i}`, type: 'blob', name: `old-${i}.json` }))
    const mock = mockFetch((call) => {
      if (call.url.includes('page=2')) {
        return { json: [{ id: 'b1', type: 'blob', name: 'new.json' }], headers: { 'x-next-page': '' } }
      }
      return { json: page1, headers: { 'x-next-page': '2' } }
    })
    try {
      const out = await git.list({ kind: 'git', repo: 'gitlab.com/me/repo', token: 'tok', branch: 'main' })
      assert.equal(out.length, 101)
      assert.ok(out.some((x) => x.name === 'new.json'))
      assert.equal(mock.calls.length, 2)
      assert.match(mock.calls[1].url, /page=2/)
    } finally { mock.restore() }
  }

  // 3) WebDAV list：无前缀/任意前缀、href 与 length 只在各自 response 块里配
  {
    const xml = `<?xml version="1.0"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/backup/a%20b.json</D:href>
    <D:propstat><D:prop><D:getcontentlength>123</D:getcontentlength></D:prop></D:propstat>
  </D:response>
  <response>
    <href>/backup/plain-one.enc</href>
    <getcontentlength>44</getcontentlength>
  </response>
  <d:response>
    <d:href>/backup/no-len.json</d:href>
  </d:response>
  <D:response>
    <D:href>/backup/z.json</D:href>
    <D:getcontentlength>99</D:getcontentlength>
  </D:response>
</D:multistatus>`
    const mock = mockFetch(() => ({ text: xml }))
    try {
      const out = await webdav.list({ kind: 'webdav', url: 'https://dav.example/x', user: 'u', pass: 'p', dir: '' })
      const byName = Object.fromEntries(out.map((x) => [x.name, x.bytes]))
      assert.equal(byName['a b.json'], 123)
      assert.equal(byName['plain-one.enc'], 44)
      assert.equal(byName['no-len.json'], 0, '没有 length 的块不能蹭到下一块的长度')
      assert.equal(byName['z.json'], 99)
    } finally { mock.restore() }
  }
})

test('G20-11 Gitee 只读请求也带 access_token；GitHub 请求不带', async () => {
  const seen = []
  const mock = mockFetch((call) => {
    seen.push(call)
    if (call.method === 'GET' && call.url.includes('/contents/')) {
      if (call.url.includes('/contents/x.json')) {
        return { json: { content: Buffer.from('{}').toString('base64'), encoding: 'base64', sha: 'abc' } }
      }
      return { json: [] }
    }
    if (call.method === 'GET') return { json: { private: true } }
    if (call.method === 'POST' || call.method === 'PUT') return { json: { content: { sha: 'new' } } }
    if (call.method === 'DELETE') return { json: { ok: true } }
    return { json: {} }
  })
  try {
    const t = { kind: 'git', repo: 'gitee.com/me/repo', token: 'tok', branch: 'main' }
    await git.list(t)
    const got = await git.get(t, 'x.json')
    assert.equal(got.toString('utf8'), '{}')
    await git.put(t, 'x.json', Buffer.from('{}'))
    await git.remove(t, 'x.json')
    const probe = await git.probe(t)
    assert.equal(probe.ok, true)
    assert.ok(seen.length >= 4)
    // 只读请求（GET）在 query 带令牌；写请求（PUT/POST/DELETE）在 body 带令牌
    for (const c of seen.filter((x) => x.method === 'GET')) {
      assert.match(c.url, /access_token=tok/, `Gitee 只读请求缺 access_token: ${c.method} ${c.url}`)
    }
    const write = seen.find((c) => c.method === 'POST' || c.method === 'PUT')
    assert.ok(write)
    const body = JSON.parse(write.body)
    assert.equal(body.access_token, 'tok')
    const del = seen.find((c) => c.method === 'DELETE')
    assert.ok(del)
    assert.equal(JSON.parse(del.body).access_token, 'tok')

    seen.length = 0
    await git.list({ kind: 'git', repo: 'me/repo', token: 'tok', branch: 'main' })
    assert.equal(seen.length, 1)
    assert.ok(!seen[0].url.includes('access_token='), 'GitHub 不应把令牌塞进 query')
  } finally { mock.restore() }
})

test('G20-12 兜底档走 pushTo：结果进 results、失败进队列并记录兜底文件名', async () => {
  await withRootAsync(async (root) => {
    makeRoot(root)
    const now = new Date('2026-11-14T07:00:00Z')
    await runAutoBackup(root, { now })
    await runLatestBackup(root, { now })
    const remote = join(root, 'remote')
    const target = normTarget({ kind: 'folder', dir: remote, name: '我的文件夹' }, 0)
    setCloud(root, { enabled: true, encrypt: false, latestUp: true, targets: [target], keep: 3 })

    const r = await runCloudBackup(root, { force: true, now })
    assert.equal(r.ok, true)
    const latest = r.results.filter((x) => x.latest === true)
    assert.equal(latest.length, 1)
    assert.equal(latest[0].ok, true)
    assert.equal(latest[0].backupName, LATEST_NAME)
    assert.ok(existsSync(join(remote, LATEST_NAME)), '兜底文件应真的落到远端文件夹')

    // 失败路径：远端目录指向一个已存在的普通文件，mkdirSync 失败 → 主/兜底都失败
    const blocked = join(root, 'blocked-remote')
    writeFileSync(blocked, 'i am a file', 'utf8')
    const badTarget = normTarget({ kind: 'folder', dir: blocked, name: '坏目录' }, 0)
    setCloud(root, { enabled: true, encrypt: false, latestUp: true, targets: [badTarget], keep: 3 })
    const failed = await runCloudBackup(root, { force: true, now })
    assert.equal(failed.ok, false)
    const failedLatest = failed.results.find((x) => x.latest === true)
    assert.ok(failedLatest, '兜底档的失败结果也要进 results')
    assert.equal(failedLatest.ok, false)
    const q = JSON.parse(readFileSync(queuePath(root), 'utf8'))
    assert.ok(q.items[badTarget.id], '失败要写进队列')
    assert.equal(q.items[badTarget.id].backupName, LATEST_NAME)
  })
})

test('G20-13 cloudSizeText/cloudLine 不再把「配置了几个目标」说成「推到过几个地方」，并列出欠送数', () => {
  const st = (over = {}) => ({
    enabled: true,
    targets: [{ id: 't1', enabled: true, ready: true }],
    lastAt: '2026-11-14T07:00:00.000Z',
    queue: [],
    due: false,
    dueWhy: '3 天后',
    ...over,
  })
  assert.equal(cloudSizeText(st()), '配置了 1 个目标')
  assert.equal(cloudSizeText(st({ queue: [{ id: 't1' }] })), '配置了 1 个目标，还有 1 个没送成')
  assert.match(cloudLine(st({ queue: [{ id: 't1' }] })), /配置了 1 个目标，还有 1 个没送成/)
  assert.match(cloudLine(st()), /配置了 1 个目标/)
  // 非 ready / 禁用目标在队列里也不算欠送
  const off = st({ targets: [{ id: 't1', enabled: true, ready: true }, { id: 't2', enabled: false, ready: true }], queue: [{ id: 't2' }] })
  assert.equal(cloudSizeText(off), '配置了 1 个目标')
})

test('G20-13 同一份历史档去重跳过时带 reason/pushed，调用方能区分「刚上传」', async () => {
  await withRootAsync(async (root) => {
    makeRoot(root)
    const now = new Date('2026-11-14T07:00:00Z')
    await runAutoBackup(root, { now })
    const remote = join(root, 'remote')
    setCloud(root, { enabled: true, encrypt: false, targets: [normTarget({ kind: 'folder', dir: remote, name: 'f' }, 0)], keep: 3 })
    const first = await runCloudBackup(root, { force: true, now })
    assert.equal(first.ok, true)
    const second = await runCloudBackup(root, { now })
    assert.equal(second.ok, true)
    assert.equal(second.reason, 'skipped')
    assert.equal(second.pushed, false)
    assert.equal(second.skipped, '跟上次推的是同一份')
  })
})

test('G20-14 SMTP 信封地址拒绝 CRLF 注入，登录通过但测试信没发时 probe 不给绿勾', async () => {
  const sender = new SMTPSender({ host: 'smtp.example', port: 465, user: 'u', pass: 'p' })
  const writes = []
  let replies = []
  const fakeConn = {
    write(s) { writes.push(s) },
    async reply() { return replies.shift() ?? { code: 250, text: 'ok' } },
    end() {},
  }
  const origConnect = SMTPSender.prototype.connect
  const origHello = SMTPSender.prototype.hello
  const origAuth = SMTPSender.prototype.auth
  SMTPSender.prototype.connect = async () => fakeConn
  SMTPSender.prototype.hello = async () => {}
  SMTPSender.prototype.auth = async () => {}
  try {
    replies = [{ code: 250, text: 'ok' }, { code: 250, text: 'ok' }, { code: 354, text: 'go' }, { code: 250, text: 'ok' }]
    await assert.rejects(
      () => sender.send({ from: 'a@example.com\r\nRCPT TO:<evil@example.com>', to: 'b@example.com', subject: 's', text: 't' }),
      /地址里不能有换行|地址不合法/,
    )
    assert.ok(!writes.some((w) => /RCPT TO:<evil/.test(w)), '注入的第二条命令行不能写进连接')
    assert.ok(!writes.some((w) => /MAIL FROM:/.test(w)), '地址不合法时连 MAIL FROM 都不该写')

    writes.length = 0
    replies = [{ code: 250, text: 'ok' }, { code: 250, text: 'ok' }, { code: 354, text: 'go' }, { code: 250, text: 'ok' }]
    await sender.send({ from: 'a@example.com', to: 'b@example.com', subject: 's', text: 't' })
    assert.ok(writes.includes('MAIL FROM:<a@example.com>\r\n'))
    assert.ok(writes.includes('RCPT TO:<b@example.com>\r\n'))
  } finally {
    SMTPSender.prototype.connect = origConnect
    SMTPSender.prototype.hello = origHello
    SMTPSender.prototype.auth = origAuth
  }

  // probe：登录通过但发信失败 → ok:false、signedIn:true
  const mock = mockFetch(() => ({}))
  try {
    const probeSender = new SMTPSender({ host: 'smtp.example', port: 465, user: 'u', pass: 'p' })
    // smtp.probe 内部会 new SMTPSender 并调 verify/send；直接替换原型 verify/send 来模拟
    const SV = SMTPSender.prototype
    const ov = SV.verify
    const os = SV.send
    SV.verify = async () => 'ok'
    SV.send = async () => { throw new Error('550 拒收') }
    try {
      const { smtp } = await import('../lib/clouddrive.js')
      const r = await smtp.probe({ kind: 'smtp', host: 'smtp.example', port: 465, user: 'u', pass: 'p', to: 'to@example.com' })
      assert.equal(r.ok, false)
      assert.equal(r.signedIn, true)
    } finally {
      SV.verify = ov
      SV.send = os
    }
    void probeSender
  } finally { mock.restore() }
})

test('G20-15 bridge.json 并发认领不丢记录；写失败返回 false、留 warn 日志且不抛', async () => {
  await withRootAsync(async (root) => {
    const claimUrl = pathToFileURL(join(ROOT_LIB, 'bridgeclaim.js')).href
    const code = `
      const { recordBridgeClaim } = await import(process.argv[1]);
      for (let i = 0; i < 15; i++) recordBridgeClaim({ root: process.argv[2], sessionId: 'sess-p' + process.argv[3] + '-' + i, via: 'user' });
    `
    await Promise.all([0, 1, 2, 3].map((p) => execFileP(process.execPath, ['--input-type=module', '-e', code, claimUrl, root, String(p)], { timeout: 30000 })))
    const rec = JSON.parse(readFileSync(bridgeRecordFile(root), 'utf8'))
    assert.equal(Object.keys(rec.sessions).length, 60, '4 个进程 × 15 条应全部留存')
    assert.equal(existsSync(`${bridgeRecordFile(root)}.lock`), false, '写锁要清掉')
  })

  await withRootAsync(async (root) => {
    mkdirSync(bridgeRecordFile(root), { recursive: true })
    const ok = recordBridgeClaim({ root, sessionId: 'sess-writefail-1', via: 'user' })
    assert.equal(ok, false)
    assert.ok(!existsSync(`${bridgeRecordFile(root)}.lock`))
    const logs = readFileSync(logFile(root), 'utf8')
    assert.match(logs, /桥台账 bridge\.json 没写成/)
  })
})

test('G20-15（确定性）写锁遇到 EPERM/EACCES/EBUSY 按忙锁重试，非预期错误立即失败', () => {
  withRoot((root) => {
    const codes = ['EPERM', 'EACCES', 'EBUSY']
    let opens = 0
    let clock = 0
    const value = withBridgeLock(root, () => 'body-ok', {
      open(p, flags) {
        const code = codes[opens++]
        if (code) {
          const e = new Error(code)
          e.code = code
          throw e
        }
        return openSync(p, flags)
      },
      now: () => clock,
      sleep: (ms) => { clock += ms },
      waitMs: 1000,
    })
    assert.equal(value, 'body-ok')
    assert.equal(opens, 4, '前三次被当忙锁重试，第四次成功')
    assert.equal(existsSync(`${bridgeRecordFile(root)}.lock`), false, '成功路径照常解锁')

    const bad = withBridgeLock(root, () => 'should-not-run', {
      open() {
        const e = new Error('disk gone')
        e.code = 'EIO'
        throw e
      },
      now: () => 0,
    })
    assert.equal(bad.ok, false)
    assert.match(bad.why, /建不了写锁/)
    assert.match(readFileSync(logFile(root), 'utf8'), /桥台账 bridge\.json 没写成/)

    const timeout = withBridgeLock(root, () => 'never', {
      open() {
        const e = new Error('lock busy')
        e.code = 'EEXIST'
        throw e
      },
      stat() {
        const e = new Error('no lock')
        e.code = 'ENOENT'
        throw e
      },
      now: () => clock,
      sleep: (ms) => { clock += ms },
      waitMs: 25,
    })
    assert.equal(timeout.ok, false)
    assert.equal(timeout.why, '等 bridge.json 写锁超时')
  })
})

test('G20-16 retired 会话不再回到桥身份；无凭据时 noteImOwnerDelivery fail-closed', () => {
  try {
    setRetiredSessions(['sess-ret', 'sess-ret2', 'session-ret3'])
    assert.equal(isRetiredSession('sess-ret'), true)
    assert.equal(isRetiredSession('sess-ret2'), true)
    assert.equal(isRetiredSession('ret3'), true, 'session- 前缀在退役登记时会被剥掉')
    assert.equal(markBridgeSession('sess-ret', 'user'), false)
    assert.equal(isBridgeSessionId('sess-ret'), false)
    seedBridgeSessions([{ sessionId: 'sess-ret', kind: 'user' }])
    assert.equal(isBridgeSessionId('sess-ret'), false)

    withRoot((root) => {
      const now = Date.now()
      writeFileSync(join(root, 'bridge.json'), JSON.stringify({
        version: 1,
        sessions: {
          'sess-live': { claimedAt: now, via: 'user', kind: 'user' },
          'sess-ret': { claimedAt: now, via: 'user', kind: 'user' },
        },
      }), 'utf8')
      const list = bridgeSessions(root)
      assert.deepEqual(list, [{ sessionId: 'sess-live', kind: 'user' }])

      resetHeardBusState(root)
      // 没有 home.json、没有 cwd：没有凭据，不许把任意会话的 rpcId 当成递进主会话
      assert.equal(noteImOwnerDelivery(root, { rpcId: 'sys-im-qq-123-a', sessionId: 'sess-x' }), false)
      writeFileSync(join(root, 'home.json'), JSON.stringify({ sessionId: 'sess-main' }), 'utf8')
      assert.equal(noteImOwnerDelivery(root, { rpcId: 'sys-im-qq-124-a', sessionId: 'sess-main' }), true)
      assert.equal(noteImOwnerDelivery(root, { rpcId: 'sys-im-qq-125-a', sessionId: 'sess-other' }), false)
      setRetiredSessions(['sess-main'])
      assert.equal(noteImOwnerDelivery(root, { rpcId: 'sys-im-qq-126-a', sessionId: 'sess-main' }), false)
      resetHeardBusState(root)
    })
  } finally {
    setRetiredSessions([])
  }
})

test('G20-17 注释口径与实现一致：claim token 写 claimGate，SMTP 写 AUTH LOGIN', () => {
  const bc = readFileSync(join(ROOT_LIB, 'bridgeclaim.js'), 'utf8')
  assert.ok(bc.includes('同一个 claimGate'))
  assert.ok(bc.includes('不校验 token'))
  assert.ok(!bc.includes('与 /say 同一个 token'))
  const smtp = readFileSync(join(ROOT_LIB, 'cloudsmtp.js'), 'utf8')
  assert.ok(smtp.includes('AUTH LOGIN'))
  assert.ok(!smtp.includes('AUTH PLAIN'))
})

test('G21-07 只读路由拒绝写方法（405），不再只挡 pathname 不管方法', async () => {
  // 直接测 helper
  assert.equal(readOnlyDenied({ method: 'GET' }, resOf()), false)
  assert.equal(readOnlyDenied({ method: 'HEAD' }, resOf()), false)
  assert.equal(readOnlyDenied({}, resOf()), false)
  {
    const res = resOf()
    assert.equal(readOnlyDenied({ method: 'POST' }, res), true)
    assert.equal(res.code, 405)
    assert.deepEqual(JSON.parse(res.body), { error: 'method not allowed' })
  }

  await withRootAsync(async (root) => {
    makeRoot(root)
    const env = { root, deps: {}, ctx: {}, flog: () => () => {}, qrLogin: null }
    const state = new Map(buildStateRoutes(env))
    const data = new Map(buildDataRoutes(env))
    const home = new Map(buildHomeRoutes(env, {}))
    const bili = new Map(buildBiliRoutes(env))
    const outing = new Map(buildOutingRoutes(env))

    const readonly = [
      [state, ['/status', '/state', '/quality', '/events', '/beliefs', '/diary', '/memory', '/reports', '/templates', '/archive/export']],
      [data, ['/selfcheck', '/cloud']],
      [home, ['/home', '/paths']],
      [bili, ['/history', '/away', '/cover', '/comment']],
      [outing, ['/faq.data', '/faq', '/wiki.data', '/wiki', '/']],
    ]
    for (const [routes, paths] of readonly) {
      for (const p of paths) {
        const h = routes.get(p)
        assert.ok(h, `路由缺失: ${p}`)
        const res = resOf()
        await h(reqOf('POST', p), res)
        assert.equal(res.code, 405, `${p} 的 POST 应被 405 挡住，实际 ${res.code}`)
      }
    }

    // 头像：/avatar 的 DELETE、/avatar/info 的 POST 都要 405
    {
      const res = resOf()
      await home.get('/avatar')(reqOf('DELETE', '/avatar'), res)
      assert.equal(res.code, 405)
      const res2 = resOf()
      await home.get('/avatar')(reqOf('POST', '/avatar/info'), res2)
      assert.equal(res2.code, 405)
    }

    // registerObserve 里的 /memory-map 只能从源码确认 readOnlyDenied 是第一步
    const src = readFileSync(join(ROOT_LIB, 'observe.js'), 'utf8')
    assert.match(src, /\['\/memory-map', async \(req, res\) => \{\s*\n\s*if \(readOnlyDenied\(req, res\)\) return/)
  })
})

test('G21-08 /avatar/info 精确匹配 pathname：infoXYZ 不再是元数据接口，查询串不妨碍匹配', async () => {
  await withRootAsync(async (root) => {
    makeRoot(root)
    const home = new Map(buildHomeRoutes({ root, ctx: {}, flog: () => () => {} }, {}))
    const avatar = home.get('/avatar')

    const r1 = resOf()
    await avatar({ method: 'GET', url: '/dsh-fish/avatar/infoXYZ' }, r1)
    assert.equal(r1.code, 404)
    assert.deepEqual(JSON.parse(r1.body), { error: 'no avatar' })

    const r2 = resOf()
    await avatar({ method: 'GET', url: '/dsh-fish/avatar/info?x=1' }, r2)
    assert.equal(r2.code, 200)
    assert.deepEqual(JSON.parse(r2.body), avatarInfo(root))

    const r3 = resOf()
    await avatar({ method: 'GET', url: '/dsh-fish/avatar/info/sub' }, r3)
    assert.equal(r3.code, 404)
  })
})

test('G21-09 /archive/export 流式写出多份档案；客户端中途断开时不挂死', async () => {
  await withRootAsync(async (root) => {
    makeRoot(root)
    const frames = join(root, 'archive', 'frames')
    mkdirSync(frames, { recursive: true })
    writeFileSync(join(frames, 'a.jsonl'), '{"a":1}\n', 'utf8')
    writeFileSync(join(frames, 'b.jsonl'), '{"b":2}\n', 'utf8')
    const exportHandler = new Map(buildStateRoutes({ root, deps: {}, ctx: {}, flog: () => () => {} })).get('/archive/export')

    // 1) 正常：流式拼出所有文件（listFrameFiles 排序若为 a→b 则按序；只断言集合和长度）
    {
      const chunks = []
      const res = new Writable({
        write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb() },
      })
      res.code = 0
      res.headers = {}
      res.writeHead = function (code, headers = {}) { this.code = code; this.headers = headers; return this }
      const finished = new Promise((resolveP) => res.on('finish', resolveP))
      await exportHandler({ method: 'GET', url: '/dsh-fish/archive/export' }, res)
      await finished
      assert.equal(res.code, 200)
      assert.match(res.headers['content-type'], /application\/x-ndjson/)
      const body = Buffer.concat(chunks).toString('utf8')
      assert.ok(body.includes('{"a":1}'))
      assert.ok(body.includes('{"b":2}'))
    }

    // 2) 客户端第一块还没收完就断开：handler 必须自己结束，不能卡在 pipe 上
    {
      let res
      const chunks = []
      res = new Writable({
        highWaterMark: 1,
        write(chunk, _enc, cb) {
          chunks.push(Buffer.from(chunk))
          cb()
          // 写完第一块就让连接断掉（模拟浏览器取消导出）
          setImmediate(() => res.destroy())
        },
      })
      res.code = 0
      res.headers = {}
      res.writeHead = function (code, headers = {}) { this.code = code; this.headers = headers; return this }
      const done = exportHandler({ method: 'GET', url: '/dsh-fish/archive/export' }, res)
      await Promise.race([
        done,
        new Promise((_, rej) => setTimeout(() => rej(new Error('客户端断开后导出 handler 挂死')), 3000).unref()),
      ])
      assert.equal(res.destroyed, true)
      assert.equal(res.code, 200)
    }
  })
})

test('G21-10 send 输出紧凑 JSON，带 nosniff 与正确的 content-length', () => {
  const res = resOf()
  send(res, 200, { a: 1, b: { c: 2 } })
  assert.equal(res.code, 200)
  assert.equal(res.body, '{"a":1,"b":{"c":2}}')
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.equal(res.headers['x-content-type-options'], 'nosniff')
  assert.equal(res.headers['content-length'], Buffer.byteLength(res.body))
  // 非 ASCII 的 content-length 要按字节算，不是字符数
  const res2 = resOf()
  send(res2, 200, { msg: '你好，大肥鱼' })
  assert.equal(res2.headers['content-length'], Buffer.byteLength(res2.body))
  assert.equal(res2.body, '{"msg":"你好，大肥鱼"}')
})

test('G30-05 cmd 模板里的路径与文件名，% 变量展开符要写成双 %%', () => {
  const out = fillCmdTpl('send {{file}}', { file: 'C:\\tmp\\100%\\a.json', name: 'a.json' }, 'cmd')
  assert.equal(out, 'send "C:\\tmp\\100%%\\a.json"')
  const out2 = fillCmdTpl('upload {{name}}', { file: 'x', name: '100%.json' }, 'cmd')
  assert.equal(out2, 'upload "100%%.json"')
  const bash = fillCmdTpl('send {{file}}', { file: "/tmp/it's/a.json", name: 'a.json' }, 'bash')
  assert.equal(bash, "send '/tmp/it'\\''s/a.json'")
})

test('G30-06 command.probe 支持带引号、带空格的路径；不存在的路径报错', async () => {
  await withRootAsync(async (root) => {
    const exeName = process.platform === 'win32' ? 'my sender.cmd' : 'my sender.sh'
    const exe = join(root, exeName)
    if (process.platform === 'win32') writeFileSync(exe, '@echo off\r\n', 'utf8')
    else {
      writeFileSync(exe, '#!/bin/sh\nexit 0\n', 'utf8')
      chmodSync(exe, 0o755)
    }
    const ok = await command.probe({ kind: 'command', cmd: `"${exe}" --flag` })
    assert.equal(ok.ok, true, `带空格路径应通过探测: ${JSON.stringify(ok)}`)
    assert.equal(ok.where, exe)

    const missing = join(root, 'no-such-program-xyz.cmd')
    const bad = await command.probe({ kind: 'command', cmd: `"${missing}" --flag` })
    assert.equal(bad.ok, false)
    assert.match(bad.why, /不存在|不是文件|找不到/)
  })
})

test('G30-07 command.put 临时文件落在 os.tmpdir() 下（POSIX 不只读 TEMP/TMP）', async () => {
  await withRootAsync(async (root) => {
    const cmd = 'echo {{file}}'
    const r = await command.put(
      { kind: 'command', cmd, shell: process.platform === 'win32' ? 'cmd' : 'bash' },
      'x.json', Buffer.from('{"x":1}'),
    )
    assert.match(r.note, /命令输出/)
    const expected = resolve(join(tmpdir(), 'dsh-fish-cloud', 'x.json'))
    assert.ok(r.note.includes(expected), `临时文件应在 os.tmpdir() 下: ${r.note}，期望含 ${expected}`)
    // 默认目录不能再读 process.env.TEMP || process.env.TMP || '.'（POSIX 常只有 TMPDIR）
    const src = readFileSync(join(ROOT_LIB, 'clouddrive.js'), 'utf8')
    assert.ok(src.includes("join(tmpdir(), 'dsh-fish-cloud')"))
    assert.ok(!src.includes("process.env.TEMP || process.env.TMP || '.'"))
    void root
  })
})

test('G30-09 WebDAV 列目录遇到非法 % 转义不抛错，文件名原样保留', async () => {
  const xml = `<D:multistatus xmlns:D="DAV:">
  <D:response><D:href>/x/bad%ZZ.json</D:href></D:response>
  <D:response><D:href>/x/ok%20name.json</D:href></D:response>
  <D:response><D:href>/x/enc%ZZ.enc</D:href></D:response>
</D:multistatus>`
  const mock = mockFetch(() => ({ text: xml }))
  try {
    const out = await webdav.list({ kind: 'webdav', url: 'https://dav.example/x', user: 'u', pass: 'p', dir: '' })
    const names = out.map((x) => x.name)
    assert.ok(names.includes('bad%ZZ.json'), `非法转义文件名应原样列出: ${names}`)
    assert.ok(names.includes('ok name.json'))
    assert.ok(names.includes('enc%ZZ.enc'))
  } finally { mock.restore() }
})
