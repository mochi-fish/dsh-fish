/**
 * name-lock.test.mjs —— 主人手动锁定/解锁称呼（2026-12-27，用户 m00266）
 *
 * 锁定后所有自动改名的路都停：她从聊天/判断里认出的名字、他说「叫我 X」、
 * 撤回句和导入名，在锁定期里写下的都不再改动称呼；解锁后只认新写下的事件。
 * 锁定状态走事件流（owner-name-lock: / owner-name-unlock:），不是配置。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Readable } from 'node:stream'

import { appendEvent, readEvents } from '../lib/store.js'
import {
  deriveSelf,
  NAME_LOCK_PREFIX,
  NAME_UNLOCK_PREFIX,
  NAME_SET_PREFIX,
  NAME_CLEAR_PREFIX,
} from '../lib/derive.js'
import { noteOwnerRename } from '../lib/turns.js'
import { buildStateRoutes } from '../lib/observe-state.js'

const HERE = dirname(fileURLToPath(import.meta.url))

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-name-lock-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

const meta = (root, text) => appendEvent({ type: 'meta', text }, { day: 1, stage: 1, source: 'system' }, root)
const said = (root, text) => appendEvent({ type: 'utterance', text }, { day: 1, stage: 1, source: 'tool' }, root)
const chatLine = (root, text) => appendEvent(
  { type: 'utterance', text, flags: ['uncommitted'] },
  { day: 1, stage: 1, source: 'system' },
  root,
)
const model = async (root) => deriveSelf((await readEvents(root)).events)

async function call(root, method, path, body, extra = {}) {
  const handler = buildStateRoutes({ root, deps: {} }).find(([p]) => p === path)?.[1]
  assert.ok(handler, `没有路由 ${path}`)
  const req = Object.assign(
    method === 'GET'
      ? Readable.from([])
      : Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body), 'utf8')]),
    {
      method,
      url: `/dsh-fish${path}`,
      headers: { 'content-type': 'application/json', 'x-fish-webui': '1', ...(extra.headers ?? {}) },
      admittedPeer: extra.peer ?? { principal: { kind: 'owner' } },
    },
  )
  let status = 0
  let text = ''
  await handler(req, {
    writeHead: (code) => { status = code },
    end: (chunk) => { text = String(chunk ?? '') },
    setHeader: () => {},
  })
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status, json }
}

const locked = async (root, name) => meta(root, `${NAME_LOCK_PREFIX}${name}`)
const unlocked = async (root) => meta(root, NAME_UNLOCK_PREFIX)

test('锁定称呼后，她的判断、聊天、他改口、撤回都改不动它', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await said(root, '以后叫你「阿辰」。')
    let m = await model(root)
    assert.equal(m.name, '阿辰')
    assert.equal(m.nameFrozen, false, '默认没锁')

    await locked(root, '阿辰')
    m = await model(root)
    assert.equal(m.name, '阿辰')
    assert.equal(m.nameFrozen, true)

    await said(root, '以后叫你「小月」。')
    await chatLine(root, '以后叫你「阿岸」吧。')
    await meta(root, `${NAME_SET_PREFIX}俊儇`)
    await meta(root, NAME_CLEAR_PREFIX)
    m = await model(root)
    assert.equal(m.name, '阿辰', '锁定期内自动改名的路全部停用')
    assert.equal(m.nameFrozen, true)
    assert.equal(m.namedInChat, false, '锁定期里的聊天证词也不记')
    assert.equal(m.chatName, null)
    assert.equal(m.namedByHer, true, '锁之前起过名这件事还在')
  })
})

test('解锁后只认之后说的话，锁定期里的命名事件不补算', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await said(root, '以后叫你「阿辰」。')
    await locked(root, '阿辰')
    await said(root, '以后叫你「小月」。')
    await meta(root, `${NAME_SET_PREFIX}俊儇`)
    await chatLine(root, '以后叫你「阿岸」吧。')

    await unlocked(root)
    let m = await model(root)
    assert.equal(m.name, '阿辰', '解锁后名字仍是锁住的那个')
    assert.equal(m.nameFrozen, false)
    assert.equal(m.namedInChat, false, '锁定期里的聊天证词不补算')

    await said(root, '以后叫你「小星」。')
    m = await model(root)
    assert.equal(m.name, '小星', '解锁后新说的话重新生效')
    assert.equal(m.nameFrozen, false, '解锁状态本身不会被命名事件改回去')

    await chatLine(root, '以后叫你「阿岸」吧。')
    m = await model(root)
    assert.equal(m.namedInChat, true, '解锁后的聊天证词恢复记录')
    assert.equal(m.chatName, '阿岸')
  })
})

test('锁定事件缺名字或名字不像名字时不生效', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await meta(root, NAME_LOCK_PREFIX)
    let m = await model(root)
    assert.equal(m.nameFrozen, false, '空锁定不生效')
    await meta(root, `${NAME_LOCK_PREFIX}因为`)
    m = await model(root)
    assert.equal(m.nameFrozen, false, '虚词不是名字，锁不了')
  })
})

test('锁定期里 noteOwnerRename 不写事件，日志说明已锁定', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await said(root, '以后叫你「阿辰」。')
    await locked(root, '阿辰')
    const before = (await readEvents(root)).events.length
    const logs = []
    assert.equal(
      await noteOwnerRename(root, '以后叫我俊儇。', { scene: 'private' }, (m) => logs.push(m)),
      false,
      '锁定期间他改口不生效',
    )
    assert.equal((await readEvents(root)).events.length, before, '不该写任何 meta 事件')
    assert.ok(logs.some((l) => l.includes('称呼已锁定')), logs.join('|'))
    assert.equal((await model(root)).name, '阿辰')

    await unlocked(root)
    assert.equal(await noteOwnerRename(root, '以后叫我俊儇。', { scene: 'private' }), true)
    assert.equal((await model(root)).name, '俊儇', '解锁后他的改口恢复生效')
  })
})

test('/name-lock：锁定要已有称呼；已锁/已解锁幂等；写事件可追溯', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    let r = await call(root, 'GET', '/state')
    assert.equal(r.status, 200)
    assert.equal(r.json.nameFrozen, false)

    r = await call(root, 'POST', '/name-lock', { locked: true })
    assert.equal(r.status, 409, '还没称呼时锁不了')
    assert.match(r.json.error, /还没有称呼/)
    let metaEvents = (await readEvents(root)).events.filter((e) => e.type === 'meta' && String(e.text).startsWith(NAME_LOCK_PREFIX))
    assert.equal(metaEvents.length, 0, '失败时不写锁定事件')

    await said(root, '以后叫你「阿辰」。')
    r = await call(root, 'POST', '/name-lock', { locked: true })
    assert.equal(r.status, 200)
    assert.deepEqual(r.json, { ok: true, nameFrozen: true, name: '阿辰' })
    let events = (await readEvents(root)).events
    metaEvents = events.filter((e) => e.type === 'meta' && String(e.text).startsWith(NAME_LOCK_PREFIX))
    assert.equal(metaEvents.length, 1)
    assert.equal(metaEvents[0].text, `${NAME_LOCK_PREFIX}阿辰`)
    r = await call(root, 'GET', '/state')
    assert.equal(r.json.nameFrozen, true)
    assert.equal(r.json.name, '阿辰')

    const count = events.length
    r = await call(root, 'POST', '/name-lock', { locked: true })
    assert.equal(r.status, 200)
    assert.equal(r.json.nameFrozen, true)
    assert.equal((await readEvents(root)).events.length, count, '已锁定时重复点击不追加事件')

    r = await call(root, 'POST', '/name-lock', { locked: false })
    assert.equal(r.status, 200)
    assert.deepEqual(r.json, { ok: true, nameFrozen: false, name: '阿辰' })
    events = (await readEvents(root)).events
    assert.equal(events[events.length - 1].text, NAME_UNLOCK_PREFIX)
    assert.equal((await model(root)).nameFrozen, false)
    assert.equal((await model(root)).name, '阿辰', '解锁不改名字')
    const unlockedCount = events.length
    r = await call(root, 'POST', '/name-lock', { locked: false })
    assert.equal(r.status, 200)
    assert.equal((await readEvents(root)).events.length, unlockedCount, '已解锁时重复点击不追加事件')
  })
})

test('/name-lock：只认主人、只收 POST 与布尔 locked', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await said(root, '以后叫你「阿辰」。')
    let r = await call(root, 'GET', '/name-lock')
    assert.equal(r.status, 405)
    r = await call(root, 'POST', '/name-lock', { locked: 'yes' })
    assert.equal(r.status, 400)
    r = await call(root, 'POST', '/name-lock', { locked: true }, { headers: { 'x-fish-webui': '' } })
    assert.equal(r.status, 403)
    r = await call(root, 'POST', '/name-lock', { locked: true }, { peer: { principal: { kind: 'guest' } } })
    assert.equal(r.status, 403)
    const metaEvents = (await readEvents(root)).events.filter((e) => String(e.text ?? '').startsWith(NAME_LOCK_PREFIX))
    assert.equal(metaEvents.length, 0, '被拒的请求不能写事件')
  })
})

test('状态页有锁定按钮、空名禁用，提示语用约定原文', async () => {
  const client = await readFile(join(HERE, '..', 'lib', 'client.js'), 'utf8')
  assert.ok(client.includes('插件会自动从聊天和起名记录里认称呼，不专门加工具，省她的注意力和 token；但偶尔会认错、把名字改掉。觉得现在这个称呼对，就锁定；锁定后自动改名会全部停用，代价是她以后想改名并在会话里提出也不会自动生效。'))
  assert.ok(client.includes('锁定称呼'))
  assert.ok(client.includes('已锁定'))
  assert.match(client, /disabled: !s\.name \|\| nameLockBusy/)
  assert.match(client, /jpost\('\/name-lock', \{ locked: s\.nameFrozen !== true \}\)/)
})
