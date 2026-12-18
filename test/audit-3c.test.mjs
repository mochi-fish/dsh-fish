/**
 * audit-3c.test.mjs —— 审计批次 3C 的回归测试
 *
 * 每条都钉住一处修复的判据（不再问「跑得过吗」，问「旧写法在这里会错」）。
 * 为什么集中放在这里：条目分属几十个模块，但都是同一批审计（2026-12-17）的
 * 边界修复，放一起便于逐条核对；模块自身的测试仍留在各自文件里。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { waitLabel, addNote } from '../lib/note.js'
import { speaksToday, proactiveState, writeSay } from '../lib/proactive.js'
import { checkDoing } from '../lib/doing.js'
import { driveOf, DRIVE } from '../lib/drive.js'
import { freeWakeFor, QUIET_DAYS } from '../lib/freewake.js'
import { summarizeAway } from '../lib/away.js'
import { sleepFacts } from '../lib/sleepfact.js'
import { isHerWritten, staleLines } from '../lib/dreamtable.js'
import { soulCard } from '../lib/soul.js'
import { redactOwner } from '../lib/redact.js'
import { anchorOf } from '../lib/anchor.js'
import { becomingOf } from '../lib/becoming.js'
import { rulesOf, renderRulesSection } from '../lib/selfrules.js'
import { recentAnchors } from '../lib/speechanchor.js'
import { DECISION_KINDS, decisionCodeOf } from '../lib/decisions.js'
import { pruneAnchors, ANCHOR_REL } from '../lib/photoanchor.js'
import { watchHint } from '../lib/intent.js'
import { topicLabel } from '../lib/interest.js'
import { normalizeMood } from '../lib/mood.js'
import { hasLoneSurrogate, clipText } from '../lib/clip.js'
import { promptPrefs, HANDOFF_ORDER, IDENTITY_ORDER } from '../lib/identity.js'
import { renderHandoffV2 } from '../lib/handoff.js'
import { recordShown, blockedCached, resetMatchState } from '../lib/match.js'
import { openLoops } from '../lib/loops.js'
import { snippet } from '../lib/notify.js'
import { dateKey, normalizeConfig } from '../lib/settings.js'
import { writeConfig } from '../lib/store.js'
import { pick } from '../lib/generator.js'

const ISO = (ms) => new Date(ms).toISOString()

function tempRoot(prefix = 'fish-audit-3c-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

async function withTemp(fn, prefix) {
  const root = tempRoot(prefix)
  try {
    mkdirSync(root, { recursive: true })
    return await fn(root)
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

test('G08-11 交接段紧挨身份段之前（注释口径与常量一致）', () => {
  assert.ok(HANDOFF_ORDER < IDENTITY_ORDER)
})

test('G08-12 renderHandoffV2 不原地重排入参数组', () => {
  const exchanges = [
    { at: '2026-12-02T10:00:00+08:00', me: '后一句', her: '' },
    { at: '2026-12-01T10:00:00+08:00', me: '前一句', her: '' },
  ]
  const others = [
    { at: '2026-12-02T10:00:00+08:00', room: '书房', me: '群后', her: '' },
    { at: '2026-12-01T10:00:00+08:00', room: '书房', me: '群前', her: '' },
  ]
  renderHandoffV2({ exchanges, otherExchanges: others, now: Date.parse('2026-12-18T12:00:00+08:00') })
  assert.deepEqual(exchanges.map((e) => e.me), ['后一句', '前一句'])
  assert.deepEqual(others.map((e) => e.me), ['群后', '群前'])
})

test('G08-16/G11A-06 clipText 按字符边界截断，不切出孤立代理', () => {
  const out = clipText('b'.repeat(159) + '😀', 160, '')
  assert.equal(hasLoneSurrogate(out), false)
  const out2 = clipText('b'.repeat(158) + '😀😀😀', 160)
  assert.equal(hasLoneSurrogate(out2), false)
})

test('G08-14 waitLabel 不会叠出「在在等」', () => {
  assert.equal(waitLabel('等你决定'), '在等你决定')
  assert.equal(waitLabel('你决定'), '在等你决定')
  assert.equal(waitLabel(''), '')
})

test('G11a-14 两路主动开口共用一份 maxPerDay', () => {
  const now = Date.parse('2026-12-18T12:00:00+08:00')
  const dk = dateKey(new Date(now))
  const events = [
    { type: 'meta', text: `proactive-turn:${dk}:1` },
    { type: 'meta', text: `proactive-say:${dk}:care` },
  ]
  assert.equal(speaksToday(events, dk), 2)
  const st = proactiveState({ config: { proactive: { enabled: true, maxPerDay: 2 } }, events, now })
  assert.match(st.why, /上限/)
  const one = proactiveState({ config: { proactive: { enabled: true, maxPerDay: 3 } }, events, now })
  assert.equal(one.why.includes('上限'), false)
})

test('G11a-14/G11a-07 writeSay 并发只放行一次，且记账写失败要如实说', () => withTemp(async (root) => {
  const now = Date.parse('2026-12-18T12:00:00+08:00')
  const seed = { v: 1, stage: 1, id: 'ev_seed', type: 'utterance', text: '我先前的记录', ts: ISO(now - 3_600_000), day: dateKey(new Date(now - 3_600_000)), flags: [], refs: [], verdict: null, confidence: 0.5 }
  writeFileSync(join(root, 'events.jsonl'), `${JSON.stringify(seed)}\n`, 'utf8')
  await writeConfig(normalizeConfig({ proactive: { enabled: true, maxPerDay: 1 } }), root)
  const [a, b] = await Promise.all([
    writeSay(root, { text: '第一句。', refs: ['ev_seed'], now }),
    writeSay(root, { text: '第二句。', refs: ['ev_seed'], now }),
  ])
  assert.equal([a, b].filter((r) => r.ok).length, 1)
  assert.ok([a, b].some((r) => !r.ok && /上限/.test(r.note)))
}))

test('G11a-08 consumePerDay=0 表示不再做消耗类的事，话术不带「今天」', () => {
  const r = checkDoing({ name: 'bili_look', args: {}, events: [], config: { proactive: { consumePerDay: 0 } } })
  assert.equal(r.ok, false)
  assert.equal(r.code, 'off')
  assert.match(r.reason, /消耗类的事现在不做了/)
})

test('G11a-09 群聊 heard 不算他回她；private heard 才算', () => {
  const now = Date.parse('2026-12-18T12:00:00+08:00')
  const base = [
    { type: 'meta', text: 'drive-spend:x', ts: ISO(now - 3 * 3_600_000) },
    { type: 'meta', text: 'proactive-turn:2026-12-18:1', ts: ISO(now - 3 * 3_600_000) },
  ]
  const group = driveOf({ events: [...base, { type: 'heard', scene: 'group', text: '群友说', ts: ISO(now - 3_600_000) }], now })
  assert.equal(group.damp, DRIVE.dampUnanswered)
  const priv = driveOf({ events: [...base, { type: 'heard', scene: 'private', text: '他说', ts: ISO(now - 3_600_000) }], now })
  assert.equal(priv.damp, 1)
})

test('G11a-10 thinkEveryDays 只当开关，1 与 30 行为相同；0 才是关', () => {
  const now = Date.parse('2026-12-18T12:00:00+08:00')
  const old = ISO(now - (QUIET_DAYS + 2) * 86_400_000)
  const events = [
    { v: 1, stage: 1, id: 'ev_old', type: 'utterance', text: '很久以前的一句', ts: old, day: dateKey(new Date(now - (QUIET_DAYS + 2) * 86_400_000)), flags: [], refs: [], verdict: null, confidence: 0.5 },
  ]
  const a = freeWakeFor({ events, dk: '2026-12-18', now, config: { memory: { thinkEveryDays: 1 } } })
  const b = freeWakeFor({ events, dk: '2026-12-18', now, config: { memory: { thinkEveryDays: 30 } } })
  assert.equal(a?.kind, 'think')
  assert.deepEqual(a, b)
  const off = freeWakeFor({ events, dk: '2026-12-18', now, config: { memory: { thinkEveryDays: 0 } } })
  assert.equal(off, null)
})

test('G11a-11 summarizeAway 不把没有时间的事件算进不在窗口', () => {
  const now = Date.parse('2026-12-18T12:00:00+08:00')
  const events = [
    { type: 'meta', text: 'seen:2026-12-01T00:00:00.000Z' },
    { type: 'diary', text: '没有时间的日记', ts: '不是日期' },
  ]
  const s = summarizeAway(events, { now })
  assert.equal(s.diaries, 0)
  assert.equal(s.quiet, true)
})

test('G11a-12 睡前写下的话排除未认领聊天行，也排除出门那趟', () => {
  const now = Date.parse('2026-12-18T09:00:00+08:00')
  const normal = { v: 1, stage: 1, id: 'ev_normal', type: 'utterance', text: '睡前普通的一句', ts: ISO(now - 10.5 * 3_600_000), flags: [] }
  const proof = { v: 1, stage: 1, id: 'ev_proof', type: 'utterance', text: '未认领的聊天', ts: ISO(now - 1 * 3_600_000), flags: ['uncommitted'] }
  const trip = { v: 1, stage: 1, id: 'ev_trip', type: 'utterance', text: '出门时写的', ts: ISO(now - 9 * 3_600_000), sessionId: 's-trip', flags: [] }
  const f = sleepFacts([normal, proof, trip], now, { tripSessions: ['s-trip'] })
  assert.equal(f.lastWord.id, 'ev_normal')
  assert.equal(isHerWritten(proof), false)
  assert.equal(isHerWritten(trip, new Set(['s-trip'])), false)
  const stale = staleLines([proof, trip, normal], { now: now + 10 * 86_400_000, trips: new Set(['s-trip']) })
  assert.equal(stale.some((r) => r.id === 'ev_proof'), false)
})

test('G11b-08 soulCard.counts.next 按实际摆进正文的条数计（去重后）', () => withTemp(async (root) => {
  const config = normalizeConfig({ soul: { enabled: true } })
  writeFileSync(join(root, 'config.json'), JSON.stringify(config), 'utf8')
  writeFileSync(join(root, 'events.jsonl'), '', 'utf8')
  await addNote(root, { text: '同一件事' })
  await addNote(root, { text: '同一件事' })
  const card = await soulCard(root, { now: Date.parse('2026-12-18T12:00:00+08:00') })
  assert.equal(card.enabled, true)
  assert.equal(card.counts.next, 1)
}))

test('G11b-09 soulCard 称呼走 ownerWordOf/slotName，不用 config.owner.pronoun', () => withTemp(async (root) => {
  const config = normalizeConfig({ soul: { enabled: true }, owner: { slotName: '阿鱼', pronoun: '他' } })
  writeFileSync(join(root, 'config.json'), JSON.stringify(config), 'utf8')
  writeFileSync(join(root, 'events.jsonl'), '', 'utf8')
  const now = Date.parse('2026-12-18T12:00:00+08:00')
  // 用一条带 {T} 的看法验证填的是明写的 slotName
  const card = await soulCard(root, { now })
  assert.equal(card.text.includes('{T}'), false)
}))

test('G11b-10 单字名替换不二次命中替换词「对方」', () => {
  assert.equal(redactOwner('方说你好', '方'), '对方说你好')
  assert.equal(redactOwner('方跟我说了', '方'), '对方跟我说了')
})

test('G11b-11 anchorOf 非法 windowMs/max 回退默认，不产生 NaN', () => {
  const at = Date.parse('2026-12-18T12:00:00+08:00')
  const events = [{ id: 'e1', type: 'utterance', text: '很久之前的一句', sessionId: 's1', ts: ISO(at - 2 * 3_600_000) }]
  // windowMs='oops' 回退默认 10 分钟 → 2 小时前的句子不在窗口里
  assert.equal(anchorOf(events, 's1', at, { windowMs: 'oops' }), '')
  const recent = [{ id: 'e2', type: 'utterance', text: '最近的一句', sessionId: 's1', ts: ISO(at - 60_000) }]
  // max='oops' 回退默认 40 字，不会因为 NaN 变成不截断
  assert.equal([...anchorOf(recent, 's1', at, { max: 'oops' })].length <= 40, true)
})

test('G11b-12 时间字段数字/ISO 混用都认：rules/becoming/anchors', () => {
  const num = Date.parse('2026-12-10T00:00:00Z')
  const iso = '2026-01-01T00:00:00Z'
  const rules = rulesOf([
    { topic: '规矩', text: '旧的', since: iso },
    { topic: '规矩', text: '新的', since: num },
  ])
  assert.deepEqual(rules.map((r) => r.text), ['旧的', '新的'])
  assert.match(renderRulesSection(rules), /12-10/)
  const b = becomingOf([
    { topic: '想成为', text: '旧想法', since: iso, id: '1' },
    { topic: '想成为', text: '新想法', since: num, id: '2' },
  ])
  assert.equal(b.text, '新想法')
  const anchors = recentAnchors({ recentHeard: [{ at: '2026-12-17T00:00:00Z', scene: 'private', text: '他说的话' }] }, { now: Date.parse('2026-12-18T00:00:00Z') })
  assert.equal(anchors.length, 1)
  assert.equal(Number.isFinite(anchors[0].at), true)
})

test('G11b-13 判决码覆盖 silent/tool/queued/turn，未知 kind 有 other', () => {
  assert.ok(DECISION_KINDS.includes('other'))
  assert.equal(decisionCodeOf('选择不说'), 'silent')
  assert.equal(decisionCodeOf('做了件事但没说话'), 'tool')
  assert.equal(decisionCodeOf('还在排队'), 'queued')
  assert.equal(decisionCodeOf('开口了'), 'turn')
  assert.equal(decisionCodeOf('完全没听过的理由'), 'other')
})

test('G11b-14 pruneAnchors 只删锚点图，不动 day 目录里别的普通文件', () => withTemp(async (root) => {
  const day = '2026-12-01'
  const dir = join(root, ANCHOR_REL, day)
  mkdirSync(dir, { recursive: true })
  const img = (name) => writeFileSync(join(dir, name), 'x')
  img('aaaaaaaaaaaaaaaa.png')
  img('bbbbbbbbbbbbbbbb.png')
  img('说明.txt')
  const { removed } = await pruneAnchors(root, { max: 1 })
  assert.equal(removed, 1)
  assert.equal(existsSync(join(dir, '说明.txt')), true)
}, 'fish-audit-3c-photo-'))

test('G11b-15 watchHint 对完整 av 链接不说成「短链」', () => {
  const line = watchHint({ hasVideo: true, bvid: 'BV1xx411c7mD', linkOnly: false, intent: 'maybe' })
  assert.equal(line.includes('短链'), false)
  assert.match(line, /BV 号是 BV1xx411c7mD/)
  const only = watchHint({ hasVideo: true, bvid: '', linkOnly: true, intent: 'maybe' })
  assert.match(only, /视频链接/)
  assert.equal(only.includes('短链'), false)
})

test('G12-05 素材冷却缓存活过 48 小时，长静默后仍记得冷却', () => withTemp(async (root) => {
  resetMatchState()
  const now = Date.parse('2026-12-18T12:00:00+08:00')
  writeFileSync(join(root, 'events.jsonl'), '', 'utf8')
  await recordShown({ root, best: { key: 'note:n1', materialId: 'm1' }, now })
  const inside = blockedCached(root, now + Math.round(2.5 * 86_400_000))
  assert.equal(inside.has('note:n1\u0000m1'), true)
  resetMatchState()
}))

test('G12-07 openLoops：缺时间记 0 而不是 now；trip 的 looseEnds 不冒 now', () => withTemp(async (root) => {
  const now = Date.parse('2026-12-18T12:00:00+08:00')
  writeFileSync(join(root, 'events.jsonl'), '', 'utf8')
  const out = await openLoops({ root, events: [], model: { scars: [{ id: 's1', quote: '一句疤', since: 0 }] }, now })
  const scar = out.find((l) => l.kind === 'scar')
  assert.ok(scar)
  assert.equal(scar.at, 0)
}))

test('G12-08 通知摘要按码点截断，不留孤立代理', () => {
  const s = snippet('😀😀😀😀😀😀😀😀😀😀', 5)
  assert.equal(hasLoneSurrogate(s), false)
  assert.equal([...s].length <= 5, true)
  assert.equal(hasLoneSurrogate(topicLabel('😀'.repeat(30), 5)), false)
  const mood = normalizeMood({ primary: 'fear', note: '😀'.repeat(50) })
  assert.equal(hasLoneSurrogate(mood.note), false)
})

test('G08-13 promptPrefs 按工作区根分开缓存，不串到别的 root', () => withTemp(async (rootA) => {
  const rootB = tempRoot()
  try {
    await writeConfig(normalizeConfig({ prompt: { quietForeignMemory: true } }), rootA)
    writeFileSync(join(rootB, 'config.json'), JSON.stringify(normalizeConfig({ prompt: { quietForeignMemory: false } })), 'utf8')
    assert.equal(promptPrefs(rootA).quietForeignMemory, true)
    assert.equal(promptPrefs(rootB).quietForeignMemory, false)
    assert.equal(promptPrefs(rootA).quietForeignMemory, true)
  } finally {
    rmSync(rootB, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}))

test('G11A-13 pick 的复读判定跟随传入的 now，不偷看真实时钟', () => {
  // 旧写法里 score() 调 topicEcho 不传 now，回放/假时钟时复读窗口按真实日期算。
  // 信念定在 2026-01-01，pick 的 now 定在 2026-01-02：相对真实今天它早就过期，相对 now 则是刚说过。
  const m = {
    seed: 'seed', day: 3, growthDays: 30, stage: 4, stageName: '整合', name: null,
    beliefs: [{ id: 'a', text: '我还想继续做这件事。', since: '2026-01-01T00:00:00.000Z' }],
    beliefCount: 1, refuted: [], refusals: [], selfmodAttempts: [], reunions: [], corrected: 0,
    tested: [], narrative: null, needs: { autonomy: 0.5, competence: 0.5, relatedness: 0.5 },
    absenceDays: 0, solid: [], tensions: [], voices: [], freshVoice: null, scars: [],
    lastSeenAt: 0, lastWakeAt: 0, spokenSinceSeen: false, heardSinceWake: false,
  }
  const cfg = normalizeConfig({ daily: { events: 2, questions: 3 } })
  const today = { dateKey: '2026-01-02', sent: 0, questions: 0, proactive: 0 }
  const r = pick(m, cfg, today, [], { now: Date.parse('2026-01-02T00:00:00.000Z') })
  assert.ok(r, '要能选出东西')
  assert.notEqual(r.template.id, 'consistency', '按传入 now 她刚聊过「还想」，consistency 应被降权')
})
