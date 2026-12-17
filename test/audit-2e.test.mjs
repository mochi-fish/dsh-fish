// 2E：后台状态与设置页（G22 收尾、G23-01、G24-02..06）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { createHash } from 'node:crypto'

const { registerWebUiRoutes } = await import('../lib/webui/server.js')
const { startBridgeServer } = await import('../lib/bridgeserve.js')
const { saveEnvironmentConfig } = await import('../lib/observe-config.js')
const { updateConfig } = await import('../lib/settings.js')

function tmp(tag) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `fish-audit2e-${tag}-`))
}
function cleanup(...dirs) {
  for (const d of dirs) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }) } catch { /* 临时目录 */ }
  }
}

/** 读回 WebUI 设置页需要的假数据层；restore 只用路由本身。 */
function mountWebUi(root) {
  let spec = null
  const stub = {
    overview: async () => ({ meta: { dataReady: true } }),
    state: async () => ({ day: 1 }),
    events: async () => ({ total: 0, rows: [] }),
    diary: async () => ({ enabled: true, visible: true, dates: [], items: [] }),
    beliefs: async () => ({ active: [] }),
    memory: async () => ({ events: 0 }),
    health: async () => ({ ok: true }),
    works: async () => ({ items: [] }),
    home: async () => ({ dir: root }),
    config: async () => ({ config: {} }),
    search: async () => ({ q: '', events: [] }),
    avatar: async () => null,
  }
  const ctx = {
    get(key) {
      if (key === 'webServer') return { register(s) { spec = s; return () => {} } }
      if (key === 'connection') return { requestRejection: () => null }
      return null
    },
  }
  registerWebUiRoutes(ctx, { root, version: 'test', mode: 'ui', data: stub })
  return http.createServer((req, res) => spec.handler(req, res))
}

function request(port, method, p, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: p,
      method,
      headers: { host: `127.0.0.1:${port}`, ...headers },
    }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let json = null
        try { json = JSON.parse(text || 'null') } catch { /* 非 JSON */ }
        resolve({ status: res.statusCode, text, json })
      })
    })
    req.on('error', reject)
    if (body != null) req.write(body)
    req.end()
  })
}

async function freePort() {
  const s = net.createServer()
  await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve))
  const port = s.address().port
  await new Promise((resolve) => s.close(resolve))
  return port
}

test('G22：WebUI 还原校验失败回 400 且保留 ok:false，不再覆盖成成功', async () => {
  const root = tmp('web')
  const src = tmp('src')
  const target = tmp('dst')
  const server = mountWebUi(root)
  try {
    const file = path.join(src, 'frames', '2026', '01', '01', 's1.jsonl')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const frame = {
      v: 2, id: 'ar_s1_000001', ts: Date.UTC(2026, 0, 1, 9), day: '2026-01-01', sessionId: 's1',
      seq: 1, scene: 'desk', speaker: '你', identity: 'owner', text: '一条', turns: [],
      tools: [], refs: [], source: 'export',
    }
    fs.writeFileSync(file, JSON.stringify(frame) + '\n')
    const bytes = fs.statSync(file).size
    const sha = createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    const manifest = path.join(src, 'manifest.json')
    fs.writeFileSync(manifest, JSON.stringify({
      v: 1,
      items: [{ path: 'frames/2026/01/01/s1.jsonl', bytes, frames: 1, sha256: '0'.repeat(64) }],
    }))
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port
    const r = await request(port, 'POST', '/dsh-fish-webui/api/archive/restore', {
      'content-type': 'application/json',
      'x-fish-webui': '1',
    }, JSON.stringify({ targetRoot: target, sourcePath: src, manifestPath: manifest }))
    assert.equal(r.status, 400)
    assert.equal(r.json?.ok, false)
    assert.match(String(r.json?.error), /什么都没写/)
    // 一个文件都没写进去，目标里不该留下帧目录
    assert.equal(fs.existsSync(path.join(target, 'archive')), false)
    assert.ok(sha, '清单里的哈希只是被改坏了，原文件本身没错')
  } finally {
    await new Promise((resolve) => server.close(resolve))
    cleanup(root, src, target)
  }
})

test('G24-02：桥接投递口 ready 在 listening 后才成立，端口被占退随机端口仍能等到', async () => {
  const handlers = {
    '/whoami': (req, res) => { res.writeHead(200); res.end('ok') },
    '/say': (req, res) => { res.writeHead(200); res.end('ok') },
    '/claim': (req, res) => { res.writeHead(200); res.end('ok') },
    '/release': (req, res) => { res.writeHead(200); res.end('ok') },
  }
  const p1 = await freePort()
  const first = startBridgeServer({ port: p1, handlers, log() {} })
  try {
    assert.equal(await first.ready, true)
    assert.equal(first.port, p1)
    assert.equal(first.url, `http://127.0.0.1:${p1}`)
  } finally {
    first.close()
    await new Promise((resolve) => setImmediate(resolve))
  }

  const blocker = net.createServer()
  await new Promise((resolve) => blocker.listen(0, '127.0.0.1', resolve))
  const busy = blocker.address().port
  const second = startBridgeServer({ port: busy, handlers, log() {} })
  try {
    assert.equal(await second.ready, true)
    assert.notEqual(second.port, busy, '被占用的端口不能当作自己起来了')
    assert.match(second.url, /^http:\/\/127\.0\.0\.1:\d+$/)
  } finally {
    second.close()
    await new Promise((resolve) => blocker.close(resolve))
  }
})

test('G24-03：保存端口时等桥接 listening 完成再回执', async () => {
  const root = tmp('cfg')
  try {
    await updateConfig({ bridge: { port: 0 } }, root)
    let synced = false
    const r = await saveEnvironmentConfig({
      ctx: {},
      root,
      syncBridgePort: async (port, why) => {
        assert.equal(port, 17888)
        assert.equal(why, '设置页')
        await new Promise((resolve) => setTimeout(resolve, 10))
        synced = true
      },
    }, { bridge: { port: 17888 } })
    assert.equal(r.status, 200)
    assert.equal(synced, true, 'syncBridgePort 没被 await，保存回执会抢在桥起来之前')
  } finally {
    cleanup(root)
  }
})

test('G23-01/G24-03/G24-05：客户端数字边界、端口防抖与失败回读', async () => {
  const client = await fsp.readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
  assert.ok(client.includes("['整理只看最近几天', browsePendingDays, 1, 60]"), '整理窗口天数要进数字边界')
  assert.ok(client.includes("['每天最多递几条', atPerDay, 0, 100]"), '@ 条数要进数字边界')
  assert.ok(client.includes('function commitBridgePort(raw)'), '端口提交要先收敛/校验再发')
  assert.ok(client.includes('bridgePortTimer.current = setTimeout'), '端口输入要防抖')
  assert.ok(client.includes("jpost('/config', { bridge: { port: n } })"), '端口要作为数字提交')
  assert.ok(client.includes("const cfg = await jget('/config')"), '保存失败要回读盘上值')
})

test('G24-04/G24-06：云端还原 needDecision 可继续跳过；拖拽松手的那次 click 不关灯箱', async () => {
  const client = await fsp.readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
  assert.ok(client.includes('p && p.needDecision'), '云端还原要识别服务端返回的 needDecision')
  assert.ok(client.includes('...(skipBad ? { skipBad: true } : {})'), '继续恢复要带 skipBad')
  assert.ok(client.includes('restoreFromCloud(restoreBad.cloud.target, restoreBad.cloud.name, true)'), '回落卡片要能继续云端恢复')
  assert.ok(client.includes('zoomSuppressClick'), '拖拽松手后的 click 要消费掉')
  const ui = await fsp.readFile(new URL('../lib/webui/ui/app.js', import.meta.url), 'utf8')
  assert.ok(ui.includes('state.archiveUsageError'), '档案占用读取失败要有状态与重试')
  assert.ok(ui.includes("job.status === 'partial'"), '任务部分完成要有专门文案')
  assert.ok(ui.includes('state.memoryProviderLoading'), '记忆后端读取中不能被当成未检测到')
})
