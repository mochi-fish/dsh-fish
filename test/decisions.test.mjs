// 判决账（2026-11-29，用户 m00311）：只记不用，坏了不能连累她。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  DECISION_KINDS,
  decisionCodeOf,
  decisionsFile,
  readDecisions,
  recordDecision,
  summarizeDecisions,
} from '../lib/decisions.js'

const tempRoot = () => mkdtemp(join(tmpdir(), 'fish-decisions-'))

test('原因码：中文原因压成稳定码，改了文案也不散', () => {
  // 2026-12-18（审计 3C G11B-13）：recordDecision 对未知 kind 的回退值就是 'other'，
  // 这个集合原先漏了它，旧断言锁的正是这个不一致。现在 'other' 是合法取值。
  assert.deepEqual(DECISION_KINDS, ['human', 'continuation', 'proactive', 'wake', 'other'])
  assert.equal(decisionCodeOf('主动性关着'), 'off')
  assert.equal(decisionCodeOf('这半天没有新东西（七天没为它起过）'), 'no_new')
  assert.equal(decisionCodeOf('你还在说话（3 分钟前）'), 'hot')
  assert.equal(decisionCodeOf('别的插件说她在忙（dsh-fish/busy）'), 'busy')
  assert.equal(decisionCodeOf('投递没有落成（超时）'), 'deliver_fail')
  assert.equal(decisionCodeOf('从没见过的原因'), 'other')
  assert.equal(decisionCodeOf(''), 'other')
})

test('记一笔：字段齐全、时间新、只追加', async () => {
  const root = await tempRoot()
  try {
    assert.equal(await recordDecision(root, {
      kind: 'human',
      why: '他说话了',
      woke: true,
      replied: true,
      model: true,
      source: 'settle',
    }), true)
    assert.equal(await recordDecision(root, {
      kind: 'proactive',
      why: '你还在说话（3 分钟前）',
      code: 'hot',
    }), true)

    const raw = await readFile(decisionsFile(root), 'utf8')
    const lines = raw.trim().split('\n')
    assert.equal(lines.length, 2)
    const first = JSON.parse(lines[0])
    assert.equal(first.v, 1)
    assert.equal(first.kind, 'human')
    assert.equal(first.code, 'human')
    assert.equal(first.woke, true)
    assert.equal(first.replied, true)
    assert.equal(first.model, true)
    assert.equal(first.source, 'settle')
    assert.ok(!Number.isNaN(Date.parse(first.at)))
    assert.ok(!('text' in first), '不记原文')

    const second = JSON.parse(lines[1])
    assert.equal(second.code, 'hot')
    assert.equal(second.woke, false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('读回来：坏行跳过、按时间倒序、天数与条数都夹住', async () => {
  const root = await tempRoot()
  try {
    const old = new Date(Date.now() - 40 * 24 * 3600_000).toISOString()
    const recent = new Date(Date.now() - 3600_000).toISOString()
    await writeFile(decisionsFile(root), [
      JSON.stringify({ v: 1, at: old, kind: 'human', code: 'human', why: '旧的' }),
      '这不是 JSON',
      JSON.stringify({ v: 1, at: recent, kind: 'proactive', code: 'hot', why: '新的' }),
      '',
    ].join('\n'))

    const r = await readDecisions(root, { days: 7, limit: 10 })
    assert.equal(r.days, 7)
    assert.equal(r.total, 1)
    assert.equal(r.decisions[0].why, '新的')

    const wide = await readDecisions(root, { days: 90, limit: 10 })
    assert.equal(wide.total, 2)
    assert.equal(wide.decisions[0].why, '新的')
    assert.equal(wide.decisions[1].why, '旧的')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('末端没有换行时先补一个，别把两行粘成一行', async () => {
  const root = await tempRoot()
  try {
    await writeFile(decisionsFile(root), '{"v":1,"at":"2026-01-01T00:00:00.000Z","code":"other"')
    await recordDecision(root, { kind: 'human', why: '他说话了', code: 'human' })
    const raw = await readFile(decisionsFile(root), 'utf8')
    assert.ok(raw.startsWith('{"v":1'), raw.slice(0, 40))
    assert.ok(raw.includes('\n{"v":1'), '补的换行要在两行之间')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('聚合：按原因码数次数、醒/回各算各的，不排成「谁更重要」', () => {
  const groups = summarizeDecisions([
    { code: 'hot', woke: false, replied: false },
    { code: 'hot', woke: false, replied: false },
    { code: 'turn', woke: true, replied: true },
    { code: 'silent', woke: true, replied: false },
    { code: '没见过的码' },
  ])
  assert.equal(groups[0].code, 'hot')
  assert.equal(groups[0].count, 2)
  assert.equal(groups[0].label, '你还在说话')
  const turn = groups.find((g) => g.code === 'turn')
  assert.equal(turn.woke, 1)
  assert.equal(turn.replied, 1)
  const unknown = groups.find((g) => g.code === '没见过的码')
  assert.equal(unknown.label, '没见过的码')
})
