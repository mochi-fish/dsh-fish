// provider=trillion 的 her_archive 接入：只走远端 search/expand，不写本地帧。
// 为什么用本地 HTTP：测试不依赖真代理；只验证参数翻译、回执和不退回 native。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import { join } from 'node:path'
import { appendFrame, disposeArchive, registerArchive, remoteConversationIds } from '../lib/archive.js'
import { readTrillionEndpoint } from '../lib/trillion-client.js'
import { mutateJson, writeAtomic } from '../lib/store.js'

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

test('trillion 只查最近 8 间房，群房默认排除', async () => {
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'fish-trillion-rooms-'))
  const state = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-state-'))
  const old = process.env.TRILLION_HOME
  try {
    await writeAtomic(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, provider: 'trillion', includeGroup: false } }))
    const list = Array.from({ length: 10 }, (_, i) => ({
      key: `k${i + 1}`,
      sessionId: `s${i + 1}`,
      scene: i === 9 ? 'group' : 'desk',
      lastAt: `2026-12-${String(i + 1).padStart(2, '0')}T10:00:00+08:00`,
    }))
    await writeAtomic(join(root, 'channels.json'), JSON.stringify({ version: 1, list }))

    let searchBody = null
    await withServer((req, res) => {
      let raw = ''
      req.on('data', (c) => { raw += c })
      req.on('end', () => {
        if (req.url === '/__trillion/v1/history/search') {
          searchBody = JSON.parse(raw || '{}')
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ v: 1, results: [], perConversation: [], indexState: 'ready' }))
          return
        }
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'not_found' }))
      })
    }, async (origin) => {
      await fsp.writeFile(join(state, 'proxy-origin'), JSON.stringify({ origin }))
      await fsp.writeFile(join(state, 'history-token'), 'tok')
      process.env.TRILLION_HOME = state
      const defs = []
      const ctx = { tools: { register(def) { defs.push(def); return () => {} } } }
      registerArchive(ctx, { root, enabled: true })
      // 没有会话 id = 书房里的系统视角，才会跨房查；有 id 会被收成单房。
      const exec = { agent: { session: { header: { cwd: root } } } }
      const res = await defs[0].execute({ query: 'x' }, exec)
      assert.equal(res.ok, true, res.text)
      assert.equal(searchBody.conversationIds.length, 8)
      assert.equal(searchBody.conversationIds.includes('s10'), false)
      assert.match(res.text, /最近 8 间/)
    })
  } finally {
    if (old === undefined) delete process.env.TRILLION_HOME
    else process.env.TRILLION_HOME = old
    disposeArchive()
    await fsp.rm(root, { recursive: true, force: true })
    await fsp.rm(state, { recursive: true, force: true })
  }
})

test('her_archive 在 provider=trillion 时走远端，按「你」降级并展开', async () => {
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'fish-trillion-'))
  const state = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-state-'))
  await mutateJson(join(root, 'config.json'), async () => {
    const body = { archive: { enabled: true, provider: 'trillion', includeGroup: false } }
    await writeAtomic(join(root, 'config.json'), JSON.stringify(body))
    return body
  })

  let searchBody = null
  await withServer((req, res) => {
    let raw = ''
    req.on('data', (c) => { raw += c })
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {}
      if (req.url === '/__trillion/v1/history/search') {
        searchBody = body
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          v: 1,
          results: [{
            conversationId: 's1',
            blockId: 'b1',
            ref: { start: 'm00001', end: 'm00002' },
            occurredAt: { at: Date.parse('2026-12-09T01:00:00+08:00') },
            roles: ['user'],
            score: 8,
            summary: '安灵雨来过',
            expandable: true,
          }],
          perConversation: [{ conversationId: 's1', undated: 0, state: 'ready' }],
          truncated: true,
          hasMore: false,
          indexVersion: 'i1',
          indexState: 'ready',
        }))
        return
      }
      if (req.url === '/__trillion/v1/history/expand') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          v: 1,
          messages: [
            { role: 'user', ref: 'm00001', text: '安灵雨来过' },
            { role: 'assistant', ref: 'm00002', text: '嗯' },
          ],
          missing: [],
        }))
        return
      }
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'not_found' }))
    })
  }, async (origin) => {
    await fsp.writeFile(join(state, 'proxy-origin'), JSON.stringify({ origin }))
    await fsp.writeFile(join(state, 'history-token'), 'tok')
    const old = process.env.TRILLION_HOME
    process.env.TRILLION_HOME = state
    try {
      const defs = []
      const ctx = { tools: { register(def) { defs.push(def); return () => {} } } }
      registerArchive(ctx, { root, enabled: true })
      const exec = { agent: { session: { id: 's1', header: { cwd: root } } } }
      // 宿主会给 sessionId 加 `session-`；发给 trillion 前必须抹掉，否则它认不出这家。
      const hit = await defs[0].execute({ query: '安灵雨', sessionId: 'session-s1', speaker: '你', includeUndated: true, limit: 3 }, exec)
      assert.equal(hit.ok, true, hit.text)
      assert.equal(hit.total, 1)
      assert.match(hit.text, /只返回了部分结果/)
      assert.doesNotMatch(hit.text, /8 间/)
      assert.match(hit.text, /安灵雨来过/)
      assert.match(hit.text, /她：嗯/)
      assert.match(hit.text, /对方：安灵雨来过/)
      assert.doesNotMatch(hit.text, /主人/)
      assert.match(hit.text, /不是她|只分/)
      assert.equal(hit.text.includes('原文命中'), false)
      assert.equal(searchBody.includeUndated, true)
      assert.deepEqual(searchBody.roles, ['user'])
      assert.deepEqual(searchBody.conversationIds, ['s1'])

      const named = await defs[0].execute({ query: '安灵雨', speaker: '小月' }, exec)
      assert.equal(named.ok, false)
      assert.match(named.text, /小月/)
      assert.match(named.text, /不是档案里没有/)
    } finally {
      if (old === undefined) delete process.env.TRILLION_HOME
      else process.env.TRILLION_HOME = old
      disposeArchive()
      await fsp.rm(root, { recursive: true, force: true })
      await fsp.rm(state, { recursive: true, force: true })
    }
  })
})

test('单点 ref 展开也传 {start,end}，不传字符串', async () => {
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'fish-trillion-single-'))
  const state = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-state-'))
  const old = process.env.TRILLION_HOME
  try {
    await writeAtomic(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, provider: 'trillion', includeGroup: false } }))
    await writeAtomic(join(root, 'channels.json'), JSON.stringify({ version: 1, list: [{ key: 'k', sessionId: 's1', scene: 'desk' }] }))
    let expandBody = null
    await withServer((req, res) => {
      let raw = ''
      req.on('data', (c) => { raw += c })
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : {}
        if (req.url === '/__trillion/v1/history/search') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            v: 1,
            results: [{
              conversationId: 's1',
              blockId: 'b1',
              ref: 'm00050',
              occurredAt: { at: 1000 },
              roles: ['user'],
              summary: '单点',
              expandable: true,
            }],
            perConversation: [{ conversationId: 's1', state: 'ready', undated: 0 }],
            indexState: 'ready',
          }))
          return
        }
        if (req.url === '/__trillion/v1/history/expand') {
          expandBody = body
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ v: 1, messages: [{ role: 'user', ref: 'm00050', text: '单点原文' }], missing: [] }))
          return
        }
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'not_found' }))
      })
    }, async (origin) => {
      await fsp.writeFile(join(state, 'proxy-origin'), JSON.stringify({ origin }))
      await fsp.writeFile(join(state, 'history-token'), 'tok')
      process.env.TRILLION_HOME = state
      const defs = []
      registerArchive({ tools: { register(def) { defs.push(def); return () => {} } } }, { root, enabled: true })
      const res = await defs[0].execute({ query: '单点' }, { agent: { session: { header: { cwd: root } } } })
      assert.equal(res.ok, true, res.text)
      assert.deepEqual(expandBody.ref, { start: 'm00050', end: 'm00050' })
      assert.match(res.text, /单点原文/)
    })
  } finally {
    if (old === undefined) delete process.env.TRILLION_HOME
    else process.env.TRILLION_HOME = old
    disposeArchive()
    await fsp.rm(root, { recursive: true, force: true })
    await fsp.rm(state, { recursive: true, force: true })
  }
})

test('群房只在帧里、没有 channels 记录时，trillion 检索也排除它', async () => {
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'fish-trillion-group-'))
  const state = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-state-'))
  const old = process.env.TRILLION_HOME
  try {
    // 先用 native 把一书房、一群聊两帧写进档案，群房故意不写 channels。
    await writeAtomic(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, provider: 'native', includeGroup: true } }))
    const desk = await appendFrame(root, { sessionId: 's-desk', turns: [{ role: 'owner', text: '书房的句子' }], ts: 1000 })
    const group = await appendFrame(root, { sessionId: 's-group', scene: 'group', turns: [{ role: 'owner', text: '群里的句子' }], ts: 2000 })
    assert.equal(desk.length, 1)
    assert.equal(group.length, 1)
    // 切到 trillion 并关掉群聊原文；rooms.json 只留名字，不给 channels。
    await writeAtomic(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, provider: 'trillion', includeGroup: false } }))
    await writeAtomic(join(root, 'archive', 'rooms.json'), JSON.stringify({ rooms: { 's-group': { name: '群房' } } }))

    let searchBody = null
    await withServer((req, res) => {
      let raw = ''
      req.on('data', (c) => { raw += c })
      req.on('end', () => {
        if (req.url === '/__trillion/v1/history/search') {
          searchBody = JSON.parse(raw || '{}')
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ v: 1, results: [], perConversation: [], indexState: 'ready' }))
          return
        }
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'not_found' }))
      })
    }, async (origin) => {
      await fsp.writeFile(join(state, 'proxy-origin'), JSON.stringify({ origin }))
      await fsp.writeFile(join(state, 'history-token'), 'tok')
      process.env.TRILLION_HOME = state
      const defs = []
      const ctx = { tools: { register(def) { defs.push(def); return () => {} } } }
      registerArchive(ctx, { root, enabled: true })
      const exec = { agent: { session: { header: { cwd: root } } } }
      const res = await defs[0].execute({ query: '句子' }, exec)
      assert.equal(res.ok, true, res.text)
      assert.ok(searchBody)
      assert.deepEqual(searchBody.conversationIds, ['s-desk'])
      assert.equal(searchBody.conversationIds.includes('s-group'), false)
    })
  } finally {
    if (old === undefined) delete process.env.TRILLION_HOME
    else process.env.TRILLION_HOME = old
    disposeArchive()
    await fsp.rm(root, { recursive: true, force: true })
    await fsp.rm(state, { recursive: true, force: true })
  }
})

test('provider=both 只读本地，不请求 trillion', async () => {
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'fish-both-'))
  const home = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-home-'))
  const state = join(home, 'state')
  await fsp.mkdir(state, { recursive: true })
  const old = process.env.TRILLION_HOME
  try {
    // “两个都存”在配置里是 provider=auto + trillionChoice=both；写 provider=both
    // 会退回 auto 的待选择，测试就测不到两个都存这条路径了。（2026-12-10，阶段 4）
    await writeAtomic(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, provider: 'auto', trillionChoice: 'both', includeGroup: true } }))
    const frames = await appendFrame(root, { sessionId: 's-local', turns: [{ role: 'owner', text: '本地独有的句子' }], ts: 3000 })
    assert.equal(frames.length, 1)
    let searched = 0
    await withServer((req, res) => {
      searched += 1
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ v: 1, results: [], perConversation: [], indexState: 'ready' }))
    }, async (origin) => {
      await fsp.writeFile(join(state, 'proxy-origin'), JSON.stringify({ origin }))
      await fsp.writeFile(join(state, 'history-token'), 'tok')
      process.env.TRILLION_HOME = home
      assert.equal(readTrillionEndpoint().discovered, true, '测试前提：trillion 必须被发现，否则退回 native 就测不到 both')
      const defs = []
      const ctx = { tools: { register(def) { defs.push(def); return () => {} } } }
      registerArchive(ctx, { root, enabled: true })
      const exec = { agent: { session: { header: { cwd: root } } } }
      const res = await defs[0].execute({ query: '本地独有' }, exec)
      assert.equal(res.ok, true, res.text)
      assert.match(res.text, /本地独有的句子/)
      assert.equal(searched, 0)
    })
  } finally {
    if (old === undefined) delete process.env.TRILLION_HOME
    else process.env.TRILLION_HOME = old
    disposeArchive()
    await fsp.rm(root, { recursive: true, force: true })
    await fsp.rm(home, { recursive: true, force: true })
  }
})

test('并发 her_archive 各查各的，不串结果', async () => {
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'fish-trillion-conc-'))
  const state = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-state-'))
  const old = process.env.TRILLION_HOME
  try {
    await writeAtomic(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, provider: 'trillion', includeGroup: false } }))
    await writeAtomic(join(root, 'channels.json'), JSON.stringify({
      version: 1,
      list: Array.from({ length: 8 }, (_, i) => ({
        key: `k${i + 1}`,
        sessionId: `s${i + 1}`,
        scene: 'desk',
        lastAt: `2026-12-09T1${i}:00:00+08:00`,
      })),
    }))
    const bodies = []
    await withServer((req, res) => {
      let raw = ''
      req.on('data', (c) => { raw += c })
      req.on('end', () => {
        if (req.url !== '/__trillion/v1/history/search') {
          res.writeHead(404, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: 'not_found' }))
          return
        }
        const body = JSON.parse(raw || '{}')
        bodies.push(body)
        const q = String(body.query || '')
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            v: 1,
            results: [{
              conversationId: 's1',
              blockId: `b-${q}`,
              ref: 'm00001',
              occurredAt: { at: Date.parse('2026-12-09T01:00:00+08:00') },
              roles: ['user'],
              score: 5,
              summary: `结果-${q}`,
              expandable: false,
            }],
            perConversation: [{ conversationId: 's1', undated: 0, state: 'ready' }],
            indexState: 'ready',
          }))
        }, 30)
      })
    }, async (origin) => {
      await fsp.writeFile(join(state, 'proxy-origin'), JSON.stringify({ origin }))
      await fsp.writeFile(join(state, 'history-token'), 'tok')
      process.env.TRILLION_HOME = state
      const defs = []
      const ctx = { tools: { register(def) { defs.push(def); return () => {} } } }
      registerArchive(ctx, { root, enabled: true })
      const exec = { agent: { session: { header: { cwd: root } } } }
      const queries = ['一', '二', '三', '四', '五', '六', '七', '八']
      const got = await Promise.all(queries.map((q) => defs[0].execute({ query: q, limit: 1 }, exec)))
      assert.equal(bodies.length, 8)
      for (const body of bodies) assert.equal(body.conversationIds.length, 8)
      for (let i = 0; i < queries.length; i += 1) {
        assert.equal(got[i].ok, true, got[i].text)
        assert.match(got[i].text, new RegExp(`结果-${queries[i]}`))
        for (const other of queries) {
          if (other !== queries[i]) assert.equal(got[i].text.includes(`结果-${other}`), false)
        }
      }
    })
  } finally {
    if (old === undefined) delete process.env.TRILLION_HOME
    else process.env.TRILLION_HOME = old
    disposeArchive()
    await fsp.rm(root, { recursive: true, force: true })
    await fsp.rm(state, { recursive: true, force: true })
  }
})

test('固定群房视角也受 includeGroup 约束，不能从 sessionId 漏出去', async () => {
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-fixed-group-'))
  try {
    await writeAtomic(join(root, 'channels.json'), JSON.stringify({
      version: 1,
      list: [
        { key: 'desk', sessionId: 's-desk', scene: 'desk' },
        { key: 'group', sessionId: 's-group', scene: 'group' },
      ],
    }))
    const closed = await remoteConversationIds(root, 'session-s-group', { archive: { includeGroup: false } })
    assert.deepEqual(closed.ids, [])
    assert.equal(closed.blocked, 'group')
    const open = await remoteConversationIds(root, 'session-s-group', { archive: { includeGroup: true } })
    assert.deepEqual(open.ids, ['s-group'])
    assert.equal(open.blocked, undefined)
    // 非群房固定视角照旧只查本房。
    const desk = await remoteConversationIds(root, 'session-s-desk', { archive: { includeGroup: false } })
    assert.deepEqual(desk.ids, ['s-desk'])
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('trillion 跨房候选：当前房排最前，群房默认排除，最多 8 间', async () => {
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-rooms-'))
  try {
    const list = Array.from({ length: 9 }, (_, i) => ({
      key: `ch-${i}`,
      scene: 'desk',
      sessionId: `session-s${i}`,
      title: `房 ${i}`,
      lastAt: `2026-12-0${(i % 8) + 1}T0${i % 10}:00:00.000Z`,
    }))
    list.push({ key: 'ch-group', scene: 'group', sessionId: 'session-g', title: '群', lastAt: '2026-12-09T00:00:00.000Z' })
    await writeAtomic(join(root, 'channels.json'), JSON.stringify({ list }))
    await writeAtomic(join(root, 'home.json'), JSON.stringify({ sessionId: 'session-home', lastAt: '2026-12-01T00:00:00.000Z' }))
    const r = await remoteConversationIds(root, null, { archive: { includeGroup: false } })
    assert.equal(r.capped, true)
    assert.equal(r.ids.length, 8)
    assert.equal(r.ids[0], 'home')
    assert.equal(r.ids.includes('g'), false)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('trillion 跨房会查刚换下来的书房，只跟当前房直接相连的一间', async () => {
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-previous-'))
  try {
    const home = {
      sessionId: 'session-new',
      pressureRoomLinks: { 'session-new': 'session-old', 'session-old': 'session-earlier', unrelated: 'other' },
    }
    await writeAtomic(join(root, 'home.json'), JSON.stringify(home))
    const list = Array.from({ length: 8 }, (_, i) => ({
      key: `ch-${i}`, scene: 'desk', sessionId: `s${i}`, lastAt: `2026-12-0${i + 1}T10:00:00Z`,
    }))
    await writeAtomic(join(root, 'channels.json'), JSON.stringify({ list }))
    const picked = await remoteConversationIds(root, null, {})
    assert.deepEqual(picked.ids, ['new', 'old', 's7', 's6', 's5', 's4', 's3', 's2'])
    assert.equal(picked.capped, true)
    assert.deepEqual((await remoteConversationIds(root, 's1', {})).ids, ['s1'])
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('trillion 上一间被标过群房时，更新的书房条目也不能让它混入候选', async () => {
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-previous-group-'))
  try {
    await writeAtomic(join(root, 'home.json'), JSON.stringify({ sessionId: 'new', pressureRoomLinks: { new: 'session-old' } }))
    const list = [
      { key: 'desk', scene: 'desk', sessionId: 'old', lastAt: '2026-12-08T10:00:00Z' },
      { key: 'group', scene: 'group', sessionId: 'session-old', lastAt: '2026-12-07T10:00:00Z' },
    ]
    await writeAtomic(join(root, 'channels.json'), JSON.stringify({ list }))
    assert.deepEqual((await remoteConversationIds(root, null, {})).ids, ['new'])
    assert.deepEqual((await remoteConversationIds(root, null, { archive: { includeGroup: true } })).ids, ['new', 'old'])
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('__tail__ 命中传 blockId:__tail__、超大 ref 区间钳制最新 2000 条且过滤折叠摘要行', async () => {
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'fish-trillion-tail-'))
  const state = await fsp.mkdtemp(join(os.tmpdir(), 'trillion-state-tail-'))
  const old = process.env.TRILLION_HOME
  try {
    await writeAtomic(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, provider: 'trillion', includeGroup: false } }))
    await writeAtomic(join(root, 'channels.json'), JSON.stringify({ version: 1, list: [{ key: 'k', sessionId: 's1', scene: 'desk' }] }))
    const expandBodies = []
    await withServer((req, res) => {
      let raw = ''
      req.on('data', (c) => { raw += c })
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : {}
        if (req.url === '/__trillion/v1/history/search') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            v: 1,
            results: [
              {
                conversationId: 's1',
                blockId: '__tail__',
                ref: { start: 'm00001', end: 'm02500' },
                occurredAt: { at: 2000 },
                roles: ['user'],
                score: 9,
                summary: '尾巴命中',
                expandable: true,
              },
              {
                conversationId: 's1',
                blockId: 'b-wide',
                ref: { start: 'm00002', end: 'm02600' },
                occurredAt: { at: 1000 },
                roles: ['user'],
                score: 5,
                summary: '宽区间命中',
                expandable: true,
              },
            ],
            perConversation: [{ conversationId: 's1', state: 'ready', undated: 0 }],
            indexState: 'ready',
          }))
          return
        }
        if (req.url === '/__trillion/v1/history/expand') {
          expandBodies.push(body)
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            v: 1,
            messages: [
              { role: 'assistant', ref: 'm02499', text: '[Compressed conversation section]\n摘要块内容' },
              { role: 'user', ref: 'm02500', text: '最新原话' },
            ],
            missing: [],
            truncated: true,
          }))
          return
        }
        res.writeHead(404)
        res.end('{}')
      })
    }, async (origin) => {
      await fsp.writeFile(join(state, 'proxy-origin'), JSON.stringify({ origin }))
      await fsp.writeFile(join(state, 'history-token'), 'tok')
      process.env.TRILLION_HOME = state
      const defs = []
      registerArchive({ tools: { register(def) { defs.push(def); return () => {} } } }, { root, enabled: true })
      const res = await defs[0].execute({ query: '原话' }, { agent: { session: { header: { cwd: root } } } })
      assert.equal(res.ok, true, res.text)
      assert.equal(expandBodies.length, 2)
      assert.equal(expandBodies[0].blockId, '__tail__')
      assert.equal('ref' in expandBodies[0], false)
      assert.deepEqual(expandBodies[1].ref, { start: 'm00601', end: 'm02600' })
      assert.match(res.text, /最新原话/)
      assert.match(res.text, /原文后面还有/)
      assert.equal(res.text.includes('[Compressed conversation section]'), false)
    })
  } finally {
    if (old === undefined) delete process.env.TRILLION_HOME
    else process.env.TRILLION_HOME = old
    disposeArchive()
    await fsp.rm(root, { recursive: true, force: true })
    await fsp.rm(state, { recursive: true, force: true })
  }
})
