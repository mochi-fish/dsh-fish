/**
 * audit-2m.test.mjs —— 2026-12-18 审计批次 2M 回归
 *
 * 覆盖：G18-02 台账空会话 id、G18-03/04 作品上限与状态字段、G18-05 头像多格式、
 * G19-02 别名认人、G19-03 问代称失败不留凭证、G19-04 旧 pid 复活。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { outingsFile, readOutings } from '../lib/outing.js'
import { closeWork, makeWork, readWorks, worksFile, WORK_TOTAL_MAX } from '../lib/works.js'
import { avatarFile, removeAvatar, saveAvatar } from '../lib/avatar.js'
import { registerHerPerson } from '../lib/herperson.js'
import { registerHerPeople } from '../lib/herpeople.js'
import { registerPronounAsk, pronounAskGate } from '../lib/pronounask.js'
import { readEvents } from '../lib/store.js'

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/gGkY8H1AAAAAElFTkSuQmCC'

function tmp(t) {
  const root = mkdtempSync(join(tmpdir(), 'fish-audit-2m-'))
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }))
  return root
}

test('G18-02 没写会话 id 的在途出门台账读成空串，不是 "undefined"', async (t) => {
  const root = tmp(t)
  writeFileSync(outingsFile(root), JSON.stringify({
    version: 1,
    outings: [
      { outNo: 'o-1', status: 'active', startedAt: 10 },
      { outNo: 'o-2', status: 'done', sessionId: 's-1', startedAt: 20 },
    ],
  }), 'utf8')
  const { outings } = await readOutings(root)
  assert.equal(outings.length, 2)
  assert.equal(outings[0].sessionId, '')
  assert.equal(outings[1].sessionId, 's-1')
})

test('G18-03 满 200 件时仍能改手里的；G18-04 收尾/放下字段互斥', async (t) => {
  const root = tmp(t)
  const old = new Date(2026, 10, 1, 10, 0, 0).getTime()
  const items = Array.from({ length: WORK_TOTAL_MAX }, (_, i) => ({
    id: `w-${i}`,
    title: `作品${i}`,
    state: 'done',
    createdAt: old,
    updatedAt: old,
    versions: [{ v: 1, at: old, kind: 'text', file: '', title: `作品${i}`, chars: 1 }],
    rev: 0,
    revDays: ['2026-11-01'],
  }))
  writeFileSync(worksFile(root), JSON.stringify({ version: 1, items }), 'utf8')
  const full = await makeWork(root, { title: '新的一件', text: '想写点新的', now: Date.now() })
  assert.equal(full.ok, false)
  assert.match(full.note, /已经留了 200 件/)
  const edit = await makeWork(root, { title: '作品199', text: '改一版', now: Date.now() })
  assert.equal(edit.ok, true)
  assert.equal(edit.version, 2)

  const bad = await closeWork(root, { title: '作品0', state: 'whatever' })
  assert.equal(bad.ok, false)
  assert.match(bad.note, /只能收尾（done）或放下（dropped）/)
  const done = await closeWork(root, { title: '作品0', state: 'done', now: 111 })
  assert.equal(done.ok, true)
  let row = (await readWorks(root)).items.find((it) => it.id === 'w-0')
  assert.equal(row.finishedAt, 111)
  assert.equal(row.droppedAt, 0)
  assert.equal(row.droppedReason, '')
  const dropped = await closeWork(root, { title: '作品0', state: 'dropped', reason: '不想弄了', now: 222 })
  assert.equal(dropped.ok, true)
  row = (await readWorks(root)).items.find((it) => it.id === 'w-0')
  assert.equal(row.droppedAt, 222)
  assert.equal(row.finishedAt, 0)
  assert.equal(row.droppedReason, '不想弄了')
  const doneAgain = await closeWork(root, { title: '作品0', state: 'done', now: 333 })
  assert.equal(doneAgain.ok, true)
  row = (await readWorks(root)).items.find((it) => it.id === 'w-0')
  assert.equal(row.finishedAt, 333)
  assert.equal(row.droppedAt, 0)
  assert.equal(row.droppedReason, '')
})

test('G18-05 头像多格式：读最新一张，删除全删，旧格式删失败不静默', (t) => {
  const root = tmp(t)
  const png = join(root, 'avatar.png')
  const jpg = join(root, 'avatar.jpg')
  writeFileSync(png, 'old', 'utf8')
  writeFileSync(jpg, 'new', 'utf8')
  const base = Math.floor(Date.now() / 1000) - 100
  utimesSync(png, base, base)
  utimesSync(jpg, base + 50, base + 50)
  assert.equal(avatarFile(root), jpg, '旧格式还在也不能永远读第一张')
  const removed = removeAvatar(root)
  assert.equal(removed.ok, true)
  assert.equal(removed.removed, true)
  assert.equal(existsSync(png), false)
  assert.equal(existsSync(jpg), false)

  // 用同名目录让 unlink 失败：saveAvatar 不能假装成功
  mkdirSync(jpg)
  const saved = saveAvatar(root, { data: PNG, mime: 'image/png' })
  assert.equal(saved.ok, false)
  assert.match(saved.why, /avatar\.jpg/)
  assert.equal(existsSync(png), true)
})

function toolFor(root, register, deps = {}) {
  let def = null
  const ctx = { tools: { register: (d) => ((def = d), d) } }
  register(ctx, { root, ...deps })
  return def
}

function herExec() {
  return { session: { header: { id: 's-1' } }, agent: { session: { id: 's-1' } } }
}

test('G19-02/G19-04 别名认人，并把 drop 掉的旧 id 记回来', async (t) => {
  const root = tmp(t)
  const tool = toolFor(root, registerHerPerson)
  const exec = herExec()
  const add = await tool.execute({ action: 'add', name: '小周', nature: 'real', note: '他朋友，嘴硬' }, exec)
  assert.equal(add.ok, true)
  const alias = await tool.execute({ action: 'alias', id: add.id, alias: '周哥' }, exec)
  assert.equal(alias.ok, true)
  const list = await tool.execute({ action: 'list' }, exec)
  assert.match(list.note, /小周（也叫「周哥」）/)

  const other = await tool.execute({ action: 'add', name: '周兄弟', nature: 'real', note: '记重的那一条' }, exec)
  assert.equal(other.ok, true)
  const merge = await tool.execute({ action: 'merge', id: other.id, into: add.id }, exec)
  assert.equal(merge.ok, true)
  const mergedAdd = await tool.execute({ action: 'add', id: other.id, name: '另一个人', nature: 'real', note: '这是另一个人的说明' }, exec)
  assert.equal(mergedAdd.ok, false)
  assert.match(mergedAdd.note, /并掉/)
  const activeAdd = await tool.execute({ action: 'add', id: add.id, name: '另一个人', nature: 'real', note: '这是另一个人的说明' }, exec)
  assert.equal(activeAdd.ok, false)
  assert.match(activeAdd.note, /还在名单里/)

  const drop = await tool.execute({ action: 'drop', name: '周哥' }, exec)
  assert.equal(drop.ok, true, '别名也能指到同一个人')
  const revive = await tool.execute({ action: 'add', id: add.id, name: '小周', nature: 'real', note: '他朋友，嘴硬' }, exec)
  assert.equal(revive.ok, true)
  assert.equal(revive.id, add.id, '还是原来那个人，判断才接得上')
  const reList = await tool.execute({ action: 'list' }, exec)
  assert.match(reList.note, /小周（也叫「周哥」）/)
})

test('G19-02 her_people 名单与查询都认别名和 id', async (t) => {
  const root = tmp(t)
  writeFileSync(join(root, 'events.jsonl'), [
    { id: 'ev_01PERSON000000000000000A', type: 'person_add', ts: '2026-11-01T10:00:00.000Z', text: '他朋友，嘴硬', pid: 'p_zhou001', name: '小周', nature: 'real' },
    { id: 'ev_01ALIAS00000000000000000A', type: 'person_alias', ts: '2026-11-02T10:00:00.000Z', text: '周哥', pid: 'p_zhou001' },
    { id: 'ev_01SAY00000000000000000003', type: 'utterance', ts: '2026-11-02T10:00:00.000Z', text: '周哥其实挺软的。', about: 'p_zhou001' },
  ].map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8')
  writeFileSync(join(root, 'config.json'), JSON.stringify({ people: { others: { enabled: true } } }), 'utf8')
  const tool = toolFor(root, registerHerPeople)
  const list = await tool.execute({ list: true })
  assert.equal(list.found, true)
  assert.match(list.text, /小周（也叫「周哥」）/)
  const one = await tool.execute({ name: '周哥' })
  assert.equal(one.found, true)
  assert.match(one.text, /小周/)
  const byId = await tool.execute({ name: 'p_zhou001' })
  assert.equal(byId.found, true, '名单里给出的 id 也要能查到')
  assert.match(byId.text, /小周/)
  assert.match(tool.description, /名单里给出的 id/)
  assert.match(tool.parameters.properties.name.description, /p_ 开头 id/)
})

test('G19-03 弹卡失败不留 ask-pronoun，之后还能再问', async (t) => {
  const root = tmp(t)
  const agent = { id: 'session-abc' }
  const ctx = {
    get: (name) => (name === 'agents' ? { get: (id) => (id === 'session-abc' ? agent : undefined) } : undefined),
    userQuestions: { ask: async () => ({ answers: [] }) },
    tools: { register: (spec) => { ctx.spec = spec; return () => {} } },
  }
  registerPronounAsk(ctx, { root })
  const exec = { session: { header: { id: 'session-abc' } }, agent: { session: { id: 'session-abc' } } }
  const out = await ctx.spec.execute({}, exec)
  assert.equal(out.ok, false)
  assert.match(out.note, /没问上/)
  const { events } = await readEvents(root)
  assert.equal(events.filter((e) => e.type === 'meta' && e.text === 'ask-pronoun').length, 0)
  assert.equal(pronounAskGate(events).ok, true, '没问上就不该占掉二十四小时')
})
