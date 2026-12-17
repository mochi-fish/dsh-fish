// 批次 2D（2026-12-18）：G20-02～07、G21-03～06 的回归。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { claimBridgeSession, releaseBridgeSession } from '../lib/bridgeclaim.js'
import { saveChannel } from '../lib/channels.js'
import { rememberGroupWord, rememberGroupMemberWord } from '../lib/hear.js'
import { folder, redactUrl } from '../lib/clouddrive.js'
import { tlsServername } from '../lib/cloudsmtp.js'
import { drainQueue, pushTo, queuePath } from '../lib/cloudbackup.js'
import { updateConfig } from '../lib/settings.js'
import { repliesKey } from '../lib/observe-bili.js'
import { buildStateRoutes } from '../lib/observe-state.js'
import { buildDataRoutes } from '../lib/observe-data.js'

function withRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), 'fish-audit-2d-'))
  return Promise.resolve()
    .then(() => fn(root))
    .finally(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
}

function reqStream(method, url, body) {
  const r = body === undefined
    ? Readable.from([])
    : Readable.from([Buffer.from(JSON.stringify(body))])
  r.method = method
  r.url = url
  r.headers = {}
  return r
}

function resOf() {
  return {
    code: 0,
    body: '',
    writeHead(c) { this.code = c },
    end(t) { this.body = String(t ?? '') },
  }
}

test('群房不归 /claim 与 /release 管：带 session- 前缀的登记也能挡住', async () => withRoot(async (root) => {
  await saveChannel(root, { channel: 'qq-group-1', scene: 'group', sessionId: 'session-qq-group-1' })
  const c = await claimBridgeSession({ root, sessionId: 'session-qq-group-1', herDir: join(root, 'her') })
  assert.equal(c.ok, false)
  assert.equal(c.code, 'refused')
  const r = await releaseBridgeSession({ root, sessionId: 'session-qq-group-1', herDir: join(root, 'her') })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'refused')
}))

test('旁听记忆：memory.paused / 外部后端 时群记两个入口都不写', async () => withRoot(async (root) => {
  for (const config of [
    { memory: { paused: true, hearEvery: 1 } },
    { memory: { backend: 'example.memory', hearEvery: 1 } },
  ]) {
    const a = await rememberGroupWord(root, {
      text: '这是一句足够长的群聊原话，用来测试旁听记忆的闸门是否真的生效。',
      sessionId: 's-group-1',
      config,
    })
    assert.equal(a.written, false)
    const b = await rememberGroupMemberWord(root, {
      text: '这是一句足够长的群聊原话，用来测试旁人记忆的闸门是否真的生效。',
      who: { id: 'u1', name: '张三' },
      config: { ...config, people: { others: { rememberOthers: true } } },
    })
    assert.equal(b.written, false)
  }
  assert.equal(existsSync(join(root, 'events.jsonl')), false)
}))

test('folder 驱动：写文件不许带路径；删除失败不能假装成功', async () => withRoot(async (root) => {
  const dir = join(root, 'drive')
  mkdirSync(dir, { recursive: true })
  const t = { kind: 'folder', dir, name: '测试' }
  await assert.rejects(() => folder.put(t, '../escape.json', Buffer.from('x')), /文件名不对/)
  assert.equal(existsSync(join(root, 'escape.json')), false)
  mkdirSync(join(dir, '拿走不掉的目录'), { recursive: true })
  await assert.rejects(() => folder.remove(t, '拿走不掉的目录'), /删不掉/)
}))

test('云端队列：注入路径的 backupName 不会落盘，记录被丢弃', async () => withRoot(async (root) => {
  const out = join(root, 'remote')
  mkdirSync(out, { recursive: true })
  const target = { kind: 'folder', dir: out, name: '测试' }
  const bad0 = await pushTo(root, target, '../escape.json', { cloud: { encrypt: false } })
  assert.equal(bad0.ok, false)
  assert.match(bad0.why, /不是备份文件名/)
  await updateConfig({ cloud: { enabled: true, encrypt: false, targets: [{ ...target }] } }, root)
  const cfg = JSON.parse(readFileSync(join(root, 'config.json'), 'utf8'))
  const id = cfg.cloud.targets[0].id
  writeFileSync(queuePath(root), JSON.stringify({
    items: { [id]: { tries: 0, why: '', nextAt: '2000-01-01T00:00:00.000Z', backupName: '../escape.json' } },
  }))
  const r = await drainQueue(root, { now: new Date() })
  assert.deepEqual(r, { tried: 0, ok: 0 })
  assert.equal(existsSync(join(root, 'escape.json')), false)
  assert.deepEqual(JSON.parse(readFileSync(queuePath(root), 'utf8')).items, {})

  const direct = await pushTo(root, { ...target, id }, '../escape.json', { cloud: { encrypt: false } })
  assert.equal(direct.ok, false)
  assert.match(direct.why, /不是备份文件名/)
}))

test('SMTP：IP 地址不传 TLS servername，域名照传', () => {
  assert.equal(tlsServername('127.0.0.1'), undefined)
  assert.equal(tlsServername('::1'), undefined)
  assert.equal(tlsServername('smtp.example.com'), 'smtp.example.com')
})

test('错误地址脱敏：去掉账号密码、query 和 hash', () => {
  assert.equal(redactUrl('https://user:secret@example.com/path?token=1#frag'), 'https://example.com/path')
})

test('评论扫描缓存键含 cookie 摘要：换 cookie 不会命中旧答案', () => {
  const a = repliesKey('D:\\root', '2026-12-18', 'cookie-a')
  const b = repliesKey('D:\\root', '2026-12-18', 'cookie-b')
  assert.notEqual(a, b)
  assert.equal(repliesKey('D:\\root', '2026-12-18', 'cookie-a'), a)
  assert.ok(!a.includes('cookie-a'))
})

test('还原目标：junction 指回数据根也要挡住；畸形 URL 编码回 400', async () => withRoot(async (root) => {
  const routes = buildStateRoutes({ root, deps: {} })
  const restore = routes.find(([p]) => p === '/archive/restore')[1]
  const res = resOf()
  const outside = join(root, 'outside')
  const live = join(root, 'live')
  mkdirSync(outside, { recursive: true })
  mkdirSync(live, { recursive: true })
  const link = join(outside, 'alias')
  symlinkSync(live, link, process.platform === 'win32' ? 'junction' : 'dir')
  await restore(reqStream('POST', '/dsh-fish/archive/restore', {
    targetRoot: join(link, 'restore-here'),
    sourcePath: join(root, 'src'),
    dryRun: true,
  }), res)
  assert.equal(res.code, 400)
  assert.match(JSON.parse(res.body).error, /数据文件夹/)

  const imp = routes.find(([p]) => p === '/archive/import')[1]
  const res2 = resOf()
  await imp(reqStream('GET', '/dsh-fish/archive/import/%E0%A4%A'), res2)
  assert.equal(res2.code, 400)
  assert.match(JSON.parse(res2.body).error, /地址编码不对/)
}))

test('/cloud/target 并发添加两个目标：都要留下', async () => withRoot(async (root) => {
  const handler = buildDataRoutes({ root, deps: {} }).find(([p]) => p === '/cloud/target')[1]
  const add = (target) => new Promise((resolve) => {
    const res = resOf()
    const done = () => resolve({ code: res.code, body: JSON.parse(res.body || '{}') })
    const r = reqStream('POST', '/dsh-fish/cloud/target', { target })
    Promise.resolve(handler(r, res)).then(done, (e) => resolve({ code: 500, error: String(e?.message ?? e) }))
  })
  const [a, b] = await Promise.all([
    add({ kind: 'folder', dir: join(root, 'one'), name: '一号' }),
    add({ kind: 'folder', dir: join(root, 'two'), name: '二号' }),
  ])
  assert.equal(a.code, 200, JSON.stringify(a))
  assert.equal(b.code, 200, JSON.stringify(b))
  const cfg = JSON.parse(readFileSync(join(root, 'config.json'), 'utf8'))
  const names = (cfg.cloud?.targets ?? []).map((t) => t.name).sort()
  assert.deepEqual(names, ['一号', '二号'])
}))
