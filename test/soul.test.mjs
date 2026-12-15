/**
 * soul.test.mjs —— 连续记忆只读视图与 stand/why 的守门测试
 *
 * 2026-12-05（用户 m02670 / m02712 / m02854）：1.1.9 只做「这一阵接得上什么」，
 * 不做整本注入、不写账、不进群房。这里盯三件事：
 *   1. 开关关着时只回一句「没开」，不读事件；
 *   2. 开着时只选四块、去重、限长；
 *   3. stand/why 是承诺档位，不是分数；认下没有真实 refs 必须被拒。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { soulCard, soulHint, registerSoul, syncSoul } from '../lib/soul.js'
import { validateEvent } from '../lib/schema.js'
import { lastDerived, resetDeriveCache } from '../lib/derive.js'

const IDS = [
  'ev_01K9Z8Q3M4N5P6R7S8T9V0W1X2',
  'ev_01K9Z8Q3M4N5P6R7S8T9V0W1X3',
  'ev_01K9Z8Q3M4N5P6R7S8T9V0W1X4',
  'ev_01K9Z8Q3M4N5P6R7S8T9V0W1X5',
]

function fixture(events, config = {}) {
  const root = mkdtempSync(join(tmpdir(), 'fish-soul-'))
  writeFileSync(join(root, 'config.json'), JSON.stringify(config, null, 2))
  writeFileSync(join(root, 'events.jsonl'), `${events.map((e) => JSON.stringify(e)).join('\n')}\n`)
  return root
}

function ev(id, type, text, extra = {}) {
  return { v: 1, id, type, text, at: '2026-12-01T10:00:00+08:00', day: '2026-12-01', ...extra }
}

test('开关关着：只回一句没开，不读事件', async () => {
  const root = fixture([])
  try {
    const card = await soulCard(root, { now: Date.parse('2026-12-05T12:00:00+08:00') })
    assert.equal(card.enabled, false)
    assert.match(card.text, /没开/)
    assert.equal(card.counts.holds, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('不传 now 时沿用派生缓存，不把每次调用当成新的毫秒时刻重算', async (t) => {
  const events = [
    ev(IDS[0], 'utterance', '我今天想明白了一件事：先把眼前的小事做好。', { stand: 'view' }),
    ev(IDS[1], 'utterance', '我昨天还在想那只猫到底去哪了。'),
  ]
  const root = fixture(events, { soul: { enabled: true } })
  resetDeriveCache()
  t.after(() => {
    resetDeriveCache()
    t.mock.timers.reset()
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  })
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 5, 12, 0, 0) })
  await soulCard(root)
  const first = lastDerived()
  assert.ok(first, '第一次调用应当派生')
  t.mock.timers.setTime(new Date(2026, 11, 5, 12, 0, 0, 500).getTime())
  await soulCard(root)
  assert.equal(lastDerived(), first, '同一个五分钟桶内应命中同一份派生结果')
})

test('开着：站住、看法、这一阵、下次先接各取一条，去重且限长', async () => {
  const events = [
    ev(IDS[0], 'utterance', '我不拿旧账压人。', { stand: 'hold', refs: [IDS[2]], why: '11-30 那次我拿旧话驳了他，他停了一下。' }),
    ev(IDS[1], 'utterance', '我最近觉得，家里的事要先落成动作。', { stand: 'view' }),
    ev(IDS[2], 'narration', '我这一阵在学着把关心落到具体的事上。', { refs: [IDS[0]] }),
    ev(IDS[3], 'utterance', '我猜他今天会晚一点回来。', { stand: 'guess' }),
  ]
  const root = fixture(events, { soul: { enabled: true } })
  try {
    const card = await soulCard(root, { now: Date.parse('2026-12-05T12:00:00+08:00') })
    assert.equal(card.enabled, true)
    assert.match(card.text, /摘要/)
    assert.match(card.text, /不全是原话/)
    assert.match(card.text, /截断/)
    assert.match(card.text, /her_recall/)
    assert.match(card.text, /我不拿旧账压人/)
    assert.match(card.text, /我最近觉得/)
    assert.match(card.text, /我这一阵在学着/)
    assert.doesNotMatch(card.text, /我猜他今天/)
    assert.ok(card.text.length <= 700)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('长间隔指路：7 天才出现，关着不出现', () => {
  const on = { soul: { enabled: true } }
  assert.match(soulHint({ absenceDays: 7 }, { config: on }), /her_soul/)
  assert.equal(soulHint({ absenceDays: 6 }, { config: on }), '')
  assert.equal(soulHint({ absenceDays: 7 }, { config: { soul: { enabled: false } } }), '')
})

test('stand 只认三档；认下必须有真实 refs', () => {
  assert.throws(
    () => validateEvent({ type: 'utterance', text: '我认下。', stand: 'hold', refs: [] }, { day: '2026-12-05' }),
    /我认下的那条要指回具体的事/,
  )
  assert.throws(
    () => validateEvent({ type: 'utterance', text: '我认下。', stand: 'certain' }, { day: '2026-12-05' }),
    /stand 只认这几种/,
  )
  const e = validateEvent(
    { type: 'utterance', text: '我认为先落动作。', stand: 'view', why: '  说多了容易空  ' },
    { day: '2026-12-05' },
  )
  assert.equal(e.stand, 'view')
  assert.equal(e.why, '说多了容易空')
})

test('开关关着不注册；保存后当场挂/卸', () => {
  const root = fixture([])
  let tool = null
  const ctx = { tools: { register: (t) => { tool = t; return () => { tool = null } } } }
  try {
    registerSoul(ctx, { root, enabled: false })
    assert.equal(tool, null)

    const on = syncSoul(root, true)
    assert.equal(on.ok, true)
    assert.equal(on.on, true)
    assert.equal(tool?.name, 'her_soul')

    const off = syncSoul(root, false)
    assert.equal(off.ok, true)
    assert.equal(off.on, false)
    assert.equal(tool, null)
  } finally {
    // 模块级句柄是单例；别让这一条把工具留给下一条测试。
    registerSoul(ctx, { root, enabled: false })
    rmSync(root, { recursive: true, force: true })
  }
})

test('群房里不看她的私事；私聊单间照常', async () => {
  const root = fixture([ev(IDS[0], 'utterance', '我认下：家里的事先落动作。', { stand: 'hold', refs: [IDS[1]] })], {
    soul: { enabled: true },
  })
  writeFileSync(
    join(root, 'channels.json'),
    JSON.stringify({
      list: [
        { key: 'qq-group:1', scene: 'group', sessionId: 's-group', title: '群' },
        { key: 'qq:dm:1', scene: 'private', sessionId: 's-private', title: '私聊' },
      ],
    }),
  )
  let tool = null
  registerSoul({ tools: { register: (t) => { tool = t; return t } } }, { root })
  try {
    const inGroup = await tool.execute({}, { session: { id: 's-group', header: { cwd: root } } })
    assert.equal(inGroup.enabled, false)
    assert.match(inGroup.text, /群房里不摆/)
    const inPrivate = await tool.execute({}, { session: { id: 's-private', header: { cwd: root } } })
    assert.equal(inPrivate.enabled, true)
    assert.match(inPrivate.text, /家里的事先落动作/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
