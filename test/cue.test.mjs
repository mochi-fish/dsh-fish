import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cueLineFrom, cueBullet, cuePick, rememberHuman, clearHuman, cueFor, flashFor, takeFlash, flushFlash, materialFlash, CUE_TTL_MS, cleanCueInput, ANAPHORA_CUE_RE, openTurn, closeTurn, prepareFlash, noteFlashShown, finishFlashStep } from '../lib/cue.js'
import { beginTurn, recordSections } from '../lib/projection.js'
import { beliefOrigin } from '../lib/persona.js'
import { writeNotes } from '../lib/note.js'
import { noteScene } from '../lib/shared.js'
import { resetMatchState, shownToday } from '../lib/match.js'
import { primeLoops, resetLoopsCache } from '../lib/loops.js'
import { updateConfig } from '../lib/settings.js'
import { logFile } from '../lib/log.js'
import { readEvents } from '../lib/store.js'
import { markShown, resetShown, seedShown } from '../lib/shown.js'

const SINCE = '2026-11-01T04:00:00.000Z'

function belief(over = {}) {
  return {
    status: 'active',
    topic: '叫老大',
    text: '我想叫他老大。',
    since: SINCE,
    ...over,
  }
}

test('他这句话碰到 topic：摆一条原话和日期，不判对错', () => {
  const line = cueLineFrom({ beliefs: [belief()] }, '今天还是叫老大吧')
  assert.match(line, /^## 这一句碰到的旧话/)
  assert.match(line, /你以前说过：「我想叫他老大。」（2026-11-01，书房）/)
  assert.match(line, /这是当时的一段，不是全文/)
  assert.match(line, /不代表现在也这么想/)
  assert.doesNotMatch(line, /对|错|正确|错误/)
})

test('没有碰到 topic / 没有判断：不摆', () => {
  assert.equal(cueLineFrom({ beliefs: [belief()] }, '今天天气不错'), '')
  assert.equal(cueLineFrom({ beliefs: [] }, '叫老大'), '')
  assert.equal(cueLineFrom(null, '叫老大'), '')
  assert.equal(cueLineFrom({ beliefs: [belief()] }, ''), '')
})

test('同一个 topic 有多条：取最近的一条', () => {
  const line = cueLineFrom({
    beliefs: [
      belief({ text: '早先那句。', since: '2026-10-01T04:00:00.000Z' }),
      belief({ text: '后来那句。', since: '2026-11-03T04:00:00.000Z' }),
    ],
  }, '叫老大')
  assert.match(line, /后来那句/)
  assert.doesNotMatch(line, /早先那句/)
})

test('旧话太长：按码点截到 80 字，带省略号', () => {
  const long = '叫'.repeat(100)
  const line = cueLineFrom({ beliefs: [belief({ text: long })] }, '叫老大')
  assert.match(line, /…/)
  assert.equal([...line].filter((c) => c === '叫').length, 80)
})

test('规矩、单字 topic、已改口、空正文都不摆', () => {
  assert.equal(cueLineFrom({ beliefs: [belief({ topic: '规矩' })] }, '规矩'), '')
  assert.equal(cueLineFrom({ beliefs: [belief({ topic: '人' })] }, '人'), '')
  assert.equal(cueLineFrom({ beliefs: [belief({ status: 'refined' })] }, '叫老大'), '')
  assert.equal(cueLineFrom({ beliefs: [belief({ text: '   ' })] }, '叫老大'), '')
})

test('这一轮的 cue 在 clear 之后不再留着', () => {
  rememberHuman('s1', '叫老大')
  // 这个文件没有调用过 deriveSelf，lastDerived 为空：不摆，但也不能抛。
  assert.equal(cueFor('s1'), '')
  clearHuman('s1')
  assert.equal(cueFor('s1'), '')
})

test('turn/end 丢了也有兜底：15 分钟后不再摆上一句', () => {
  const model = { beliefs: [belief()] }
  const t0 = Date.parse(SINCE) + 1000
  openTurn('ttl', 1)
  rememberHuman('ttl', '叫老大', { at: t0 })
  assert.match(cueFor('ttl', { now: t0 + 1000, model }), /你以前说过/)
  assert.match(flashFor('ttl', { now: t0 + 1000, model }), /你以前说过/)
  assert.equal(flashFor('ttl', { now: t0 + CUE_TTL_MS + 1, model }), '')
  assert.equal(cueFor('ttl', { now: t0 + CUE_TTL_MS + 1, model }), '')
  clearHuman('ttl')
  closeTurn('ttl')
})

test('换个说法也碰得上：topic 的近义词算 0.7', () => {
  const model = { beliefs: [belief({ topic: '害怕', text: '我有点怕黑。' })] }
  assert.match(cueLineFrom(model, '今天走夜路有点慌'), /你以前说过/)
  assert.equal(cueLineFrom(model, '今天走了很远的路'), '')
})

test('原话里的关键词也认：三个二字组以上才算', () => {
  const model = { beliefs: [belief({ topic: '搬家', text: '每次搬家都要收拾箱子，太折腾了。' })] }
  assert.match(cueLineFrom(model, '这两天收拾箱子收拾得腰疼'), /你以前说过/)
  // 只撞一个「收拾」，不够
  assert.equal(cueLineFrom(model, '收拾东西'), '')
})

test('cue.enabled 关掉之后不再摆，打开又摆', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cue-'))
  const model = { beliefs: [belief()] }
  const t0 = Date.parse(SINCE) + 1000
  try {
    await updateConfig({ cue: { enabled: false } }, root)
    rememberHuman('sw', '叫老大', { at: t0 })
    assert.equal(cueFor('sw', { now: t0 + 1000, model, root }), '')
    await updateConfig({ cue: { enabled: true } }, root)
    rememberHuman('sw', '叫老大', { at: t0 })
    assert.match(cueFor('sw', { now: t0 + 1000, model, root }), /你以前说过/)
  } finally {
    clearHuman('sw')
    await updateConfig({ cue: { enabled: true } }, root).catch(() => {})
    await rm(root, { recursive: true, force: true })
  }
})

test('首步只省掉同轮身份段中已有的整条判断，保留来路不同的旧话', () => {
  const sid = 'cue-already-visible'
  const b = belief()
  const model = { beliefs: [b] }
  const line = `- ${b.text}${beliefOrigin(b)}`
  try {
    beginTurn(sid)
    openTurn(sid, 1)
    recordSections(sid, [{ name: 'fish:beliefs', text: '## 你自己说过的话\n' + line }])
    prepareFlash(sid, 1, '叫老大')
    assert.equal(flashFor(sid, { model }), '')
    assert.equal(takeFlash(sid).cue, undefined)
    beginTurn(sid)
    openTurn(sid, 2)
    recordSections(sid, [{ name: 'fish:beliefs', text: line.replace('）', ' 改的口）') }])
    prepareFlash(sid, 2, '叫老大')
    assert.match(flashFor(sid, { model }), /我想叫他老大/)
    // 「你反复想起过的事」印的也是「- 原话＋来路」，单列在 fish:reflections 里，一样算看到了。
    beginTurn(sid)
    openTurn(sid, 3)
    recordSections(sid, [{ name: 'fish:reflections', text: '## 你反复想起过的事\n' + line }])
    prepareFlash(sid, 3, '叫老大')
    assert.equal(flashFor(sid, { model }), '')
  } finally {
    closeTurn(sid)
    clearHuman(sid)
  }
})

test('首步刷新和重试复用一次命中，正式接纳才结账，工具后和下一轮不沿用', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cue-refresh-'))
  const sid = 'cue-refresh'
  const model = { beliefs: [belief()] }
  try {
    resetShown()
    openTurn(sid, 1)
    assert.equal(flashFor(sid, { model }), '')
    prepareFlash(sid, 1, '叫老大')
    assert.match(flashFor(sid, { model }), /我想叫他老大/)
    await flushFlash(sid, root)
    assert.equal((await readEvents(root)).events.length, 0, '未提交的候选不占冷却')

    openTurn(sid, 2)
    finishFlashStep(sid, 1)
    prepareFlash(sid, 1, '迟到的内容')
    assert.equal(flashFor(sid, { model }), '')
    prepareFlash(sid, 2, '叫老大')
    const line = flashFor(sid, { model })
    assert.match(line, /我想叫他老大/)
    rememberHuman(sid, '叫老大')
    noteFlashShown(sid)
    assert.equal(flashFor(sid, { model: null }), line)
    finishFlashStep(sid, 2)
    rememberHuman(sid, '又说了叫老大')
    assert.equal(flashFor(sid, { model }), '')
    const pending = takeFlash(sid)
    closeTurn(sid)
    seedShown([])
    openTurn(sid, 3)
    prepareFlash(sid, 3, '叫老大')
    assert.equal(flashFor(sid, { model }), '', '上一轮已展示，异步结账前冷却已生效')
    await flushFlash(sid, root, pending)
    assert.equal((await readEvents(root)).events.filter(e => e.text.startsWith('cueshown:')).length, 1)
    assert.equal(flashFor(sid, { model: { beliefs: [belief({ text: '一条新判断' })] } }), '', '空命中也不重算')
  } finally {
    clearHuman(sid)
    closeTurn(sid)
    resetShown()
    await rm(root, { recursive: true, force: true })
  }
})

// ---- 合并出口：悬着的事和旧判断摆在同一块里 ----

test('预览旧话不登记命中，真正展示后只结算一次', () => {
  const sessionId = 'cue-preview'
  const model = { beliefs: [belief()] }
  try {
    assert.match(cueLineFrom(model, '叫老大', { sessionId }), /你以前说过/)
    assert.equal(takeFlash(sessionId).cue, undefined)
    rememberHuman(sessionId, '叫老大')
    assert.match(flashFor(sessionId, { model }), /你以前说过/)
    assert.equal(takeFlash(sessionId).cue.text, model.beliefs[0].text)
    assert.equal(takeFlash(sessionId).cue, undefined)
  } finally { clearHuman(sessionId) }
})

test('总开关与三路分项的 16 种组合：只给实际摆出的内容记冷却，材料不依赖聊天开关', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cue-channels-'))
  const now = Date.parse('2026-11-21T03:00:00.000Z')
  const text = '为什么海水看起来是蓝色的？'
  const material = '怎么校准赤道仪的极轴'
  const model = { beliefs: [belief({ topic: '海水', text: '我更喜欢山里的水。' })] }
  const events = [text, material].map((question, i) => ({ id: `ev${i}`, type: 'utterance', ts: new Date(now - 1000).toISOString(), text: question }))
  try {
    const candidates = await primeLoops({ root, events, model, now })
    assert.equal(candidates.length, 2)
    for (let mask = 0; mask < 16; mask++) {
      const [enabled, judge, flash, showMaterial] = [1, 2, 4, 8].map(bit => Boolean(mask & bit))
      const cue = { enabled, judge, flash, material: showMaterial }
      const label = JSON.stringify(cue)
      await updateConfig({ cue }, root)
      resetMatchState()
      resetShown()
      const before = (await readEvents(root)).events.length
      rememberHuman('channels', text, { at: now })
      const out = flashFor('channels', { root, now, model })
      assert.equal(out.includes('你以前说过'), enabled && judge, label)
      assert.equal(out.includes('你之前记着'), enabled && flash, label)
      assert.equal(Boolean(out), enabled && (judge || flash), label)
      assert.equal(flashFor('channels', { root, now, model }), '', label)
      await flushFlash('channels', root)
      const tail = await materialFlash({ root, now, text: material })
      assert.equal(tail.includes(material), enabled && showMaterial, label)
      const added = (await readEvents(root)).events.slice(before)
      const matches = enabled ? Number(flash) + Number(showMaterial) : 0
      assert.equal(shownToday(now, root), matches, label)
      assert.equal(added.filter(e => e.text.startsWith('cmatch:')).length, matches, label)
      assert.equal(added.filter(e => e.text.startsWith('cueshown:')).length, matches + Number(enabled && judge), label)
    }
  } finally {
    clearHuman('channels')
    resetMatchState()
    resetLoopsCache()
    resetShown()
    await rm(root, { recursive: true, force: true })
  }
})

test('外部后端、暂停和高级项只影响旧判断，单行与合并出口一致', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cue-backend-'))
  const model = { beliefs: [belief()] }
  try {
    for (const [backend, paused, withExternalMemory, allowed] of [
      ['native', false, false, true], ['other', false, false, false], ['other', false, true, true],
      ['native', true, true, false], ['other', true, true, false],
    ]) {
      for (const judge of [true, false]) {
        await updateConfig({ memory: { backend, paused }, cue: { judge, withExternalMemory } }, root)
        rememberHuman('backend', '叫老大')
        assert.equal(cueFor('backend', { root, model }).includes('你以前说过'), judge && allowed)
        assert.equal(flashFor('backend', { root, model }).includes('你以前说过'), judge && allowed)
      }
    }
  } finally {
    clearHuman('backend')
    await updateConfig({ memory: { backend: 'native', paused: false }, cue: { judge: true, withExternalMemory: false } }, root)
    await rm(root, { recursive: true, force: true })
  }
})

test('悬着的事排在前头，旧判断跟在后面，最多两条', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cue-merge-'))
  const now = Date.parse('2026-11-21T03:00:00.000Z')
  const events = [
    { id: 'ev1', type: 'utterance', ts: '2026-11-20T09:00:00.000Z', text: '为什么海水看起来是蓝色的？' },
  ]
  const model = { beliefs: [belief({ topic: '海水', text: '我更喜欢山里的水。' })] }
  try {
    resetShown()
    resetMatchState()
    resetLoopsCache()
    await primeLoops({ root, events, model, now })
    rememberHuman('m1', '海水看起来真的是蓝的', { at: now })
    const out = flashFor('m1', { now, model, root })
    assert.match(out, /^## 这一句碰到的旧东西/)
    const lines = out.split('\n').filter((l) => l.startsWith('- '))
    assert.equal(lines.length, 2)
    assert.match(lines[0], /你之前记着/)
    assert.match(lines[1], /你以前说过/)
    assert.doesNotMatch(out, /0\.\d|分数|阈值/)
    // 「今天比对了什么」：这一轮比了几件事、命中没有，日志里要能翻到。
    assert.match(readFileSync(logFile(root), 'utf8'), /match look via=turn loops=1 shown=2 hit=curiosity/)
  } finally {
    clearHuman('m1')
    resetMatchState()
    resetLoopsCache()
    await rm(root, { recursive: true, force: true })
  }
})

test('三路拆开：judge / flash / material 各关各的，外部记忆默认只挡 judge', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cue-paths-'))
  const now = Date.parse('2026-11-21T03:00:00.000Z')
  const events = [
    { id: 'ev1', type: 'utterance', ts: '2026-11-20T09:00:00.000Z', text: '为什么海水看起来是蓝色的？' },
  ]
  const model = { beliefs: [belief({ topic: '海水', text: '我更喜欢山里的水。' })] }
  try {
    resetMatchState()
    resetLoopsCache()
    await primeLoops({ root, events, model, now })
    await updateConfig({ cue: { enabled: true, judge: true, flash: true, material: true } }, root)

    rememberHuman('p1', '海水看起来真的是蓝的', { at: now })
    const both = flashFor('p1', { now, model, root })
    assert.match(both, /你之前记着/)
    assert.match(both, /你以前说过/)
    clearHuman('p1')

    await updateConfig({ cue: { judge: false } }, root)
    rememberHuman('p2', '海水看起来真的是蓝的', { at: now })
    const noJudge = flashFor('p2', { now, model, root })
    assert.match(noJudge, /你之前记着/, 'judge 关掉不影响还悬着的事')
    assert.doesNotMatch(noJudge, /你以前说过/)
    clearHuman('p2')

    await updateConfig({ cue: { judge: true, flash: false } }, root)
    rememberHuman('p3', '海水看起来真的是蓝的', { at: now })
    const noFlash = flashFor('p3', { now, model, root })
    assert.match(noFlash, /你以前说过/, 'flash 关掉不影响旧判断')
    assert.doesNotMatch(noFlash, /你之前记着/)
    clearHuman('p3')

    // 外部记忆后端只挡 judge；悬着的事照旧。
    await updateConfig({ memory: { backend: 'memu' }, cue: { judge: true, flash: true, material: true } }, root)
    rememberHuman('p4', '海水看起来真的是蓝的', { at: now })
    const ext = flashFor('p4', { now, model, root })
    assert.match(ext, /你之前记着/)
    assert.doesNotMatch(ext, /你以前说过/)
    clearHuman('p4')

    // 高级项显式打开后，judge 这一路保留。
    await updateConfig({ cue: { withExternalMemory: true } }, root)
    rememberHuman('p5', '海水看起来真的是蓝的', { at: now })
    assert.match(flashFor('p5', { now, model, root }), /你以前说过/)
    clearHuman('p5')

    await updateConfig({ cue: { withExternalMemory: false, material: false } }, root)
    const matOff = await materialFlash({
      root, text: '海水看起来是蓝的，因为红光先被吸掉了。', materialId: 'bili_sub:BV1:1', now,
    })
    assert.equal(matOff, '')
    await updateConfig({ cue: { material: true } }, root)
    const matOn = await materialFlash({
      root, text: '海水看起来是蓝的，因为红光先被吸掉了。', materialId: 'bili_sub:BV1:2', now,
    })
    assert.match(matOn, /这段碰到了/)
  } finally {
    for (const sid of ['p1', 'p2', 'p3', 'p4', 'p5']) clearHuman(sid)
    resetShown()
    resetMatchState()
    resetLoopsCache()
    await updateConfig({
      memory: { backend: 'native' },
      cue: { enabled: true, judge: true, flash: true, material: true, withExternalMemory: false },
    }, root).catch(() => {})
    await rm(root, { recursive: true, force: true })
  }
})

test('疤不进这一块：只在后台收着，不往外摆', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cue-scar-'))
  const now = Date.parse('2026-11-21T03:00:00.000Z')
  const model = {
    beliefs: [],
    scars: [{ id: 's1', quote: '我说过不熬夜的。', since: '2026-11-19T03:00:00.000Z', resolvedAt: null }],
  }
  try {
    resetMatchState()
    resetLoopsCache()
    await primeLoops({ root, events: [], model, now })
    rememberHuman('sc', '今晚又熬到三点，熬夜真难受', { at: now })
    assert.equal(flashFor('sc', { now, model, root }), '')
  } finally {
    clearHuman('sc')
    resetMatchState()
    resetLoopsCache()
    await rm(root, { recursive: true, force: true })
  }
})

test('工具返回那一刻：命中的旧事附在材料后面，同一对不重复附', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cue-mat-'))
  const now = Date.parse('2026-11-21T03:00:00.000Z')
  const events = [
    { id: 'ev1', type: 'utterance', ts: '2026-11-20T09:00:00.000Z', text: '为什么海水看起来是蓝色的？' },
  ]
  try {
    resetMatchState()
    resetLoopsCache()
    await primeLoops({ root, events, model: null, now })
    const flash = await materialFlash({ root, text: '海水看起来是蓝的，因为红光先被吸掉了。', materialId: 'bili_sub:BV1:0', now })
    assert.match(flash, /这段碰到了你之前记着的一件事/)
    assert.match(flash, /为什么海水看起来是蓝色的/)
    assert.match(readFileSync(logFile(root), 'utf8'), /match look via=material loops=1 hit=curiosity/)
    const again = await materialFlash({ root, text: '海水看起来是蓝的，因为红光先被吸掉了。', materialId: 'bili_sub:BV1:0', now })
    assert.equal(again, '')
  } finally {
    clearHuman('mt')
    resetMatchState()
    resetLoopsCache()
    await rm(root, { recursive: true, force: true })
  }
})

test('规矩也进比对：碰上就按「你现在就认的那条线」摆（1.1.6，用户 m06547）', () => {
  const rule = belief({ topic: '规矩', text: '答应人家的事一定要做到，做不到就别应。' })
  const line = cueBullet({ beliefs: [rule] }, '这次是答应人家的事，但真的做不到')
  assert.match(line, /这是你自己定下的规矩/)
  assert.doesNotMatch(line, /不代表现在也这么想/)
})

test('同分时规矩排在判断前头：硬约束先于「当时说过」', () => {
  const rule = belief({ topic: '规矩', text: '答应人家的事一定要做到，做不到就别应。' })
  const said = belief({ topic: '答应的事', text: '答应人家的事，我一般会做到。', since: '2026-10-01T04:00:00.000Z' })
  const pick = cuePick({ beliefs: [rule, said] }, '这次是答应人家的事，但真的做不到')
  assert.equal(pick.kind, 'rule')
})

test('碰不上就不摆：规矩不因为它是规矩就每轮念一遍', () => {
  const rule = belief({ topic: '规矩', text: '十一点以后不接活，先睡。' })
  assert.equal(cueBullet({ beliefs: [rule] }, '今天天气不错'), '')
})

test('cleanCueInput 剥掉代码块、URL 与多行引用，防止长贴把无关旧话撞进 cue', () => {
  const pasted = [
    '```js',
    'const topic = "叫老大"',
    '```',
    '> 每次搬家都要收拾箱子，太折腾了。',
    'https://example.com/叫老大?q=收拾箱子',
  ].join('\n')
  assert.equal(cleanCueInput(pasted), '')
  assert.equal(cueLineFrom({ beliefs: [belief()] }, pasted), '')
  assert.equal(cleanCueInput('```txt\n叫老大\n```\n帮我看下这段报错'), '帮我看下这段报错')
})

test('ANAPHORA_CUE_RE：词面未命中且明确指代前情时带一条活跃锚，群聊/外客轮不触发', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cue-ana-'))
  try {
    // 固定到一个具体时刻：便条日期断言写的是 2026-12-12，用真实时钟会随日期漂移（2026-12-13 全量红）。
    const now = Date.parse('2026-12-12T12:00:00+08:00')
    assert.equal(ANAPHORA_CUE_RE.test('上次说的那件事怎么样了'), true)
    assert.equal(ANAPHORA_CUE_RE.test('今天天气真好'), false)

    await writeNotes(root, [
      { id: 'note-1', text: '周五前把赤道仪校准表发给他', status: 'open', created: new Date(now - 3600_000).toISOString() },
    ])
    const model = { beliefs: [belief({ text: '我想早点睡。', topic: '作息' })] }

    // 书房/私聊：词面未命中，命中指代 -> 优先摆最近未静默的 open 便条
    noteScene('s-home-ana', 'private')
    const lineNote = cueLineFrom(model, '上次说的那件事怎么样了', { root, sessionId: 's-home-ana', now })
    // 便条是一小时前写的，跨零点时日期会变；按同一时刻算本地日期，别写死（2026-12-13 全量红）
    const day = new Date(now - 3600_000)
    const dayKey = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
    assert.ok(lineNote.includes(`你最近记挂过：「周五前把赤道仪校准表发给他」（${dayKey}）——不一定指眼前这件，对得上再翻 her_note 或 her_recall 核对；这段只是片段。`), lineNote)

    // 没有 root/便条时退回 active model.beliefs[0]
    const lineBelief = cueLineFrom(model, '按之前说的办吧', { now })
    assert.match(lineBelief, /你最近记挂过：「我想早点睡。」（2026-11-01）——不一定指眼前这件/)

    // 群聊轮必须抑制，不跨房带出私聊便条/判断
    noteScene('s-grp-ana', 'group')
    assert.equal(cueLineFrom(model, '上次说的那件事怎么样了', { root, sessionId: 's-grp-ana', now }), '')
    // 关闭未了事项后，指代可以回到判断，不能从便条再取一遍。
    await updateConfig({ cue: { flash: false } }, root)
    rememberHuman('s-home-ana', '上次说的那件事怎么样了', { at: now })
    const history = flashFor('s-home-ana', { root, model, now })
    assert.match(history, /我想早点睡/)
    assert.doesNotMatch(history, /赤道仪/)
    await updateConfig({ cue: { judge: false, flash: true } }, root)
    rememberHuman('s-home-ana', '上次说的那件事怎么样了', { at: now })
    assert.equal(cueFor('s-home-ana', { root, model, now }), '')
    const note = flashFor('s-home-ana', { root, model, now })
    assert.match(note, /赤道仪/)
    assert.doesNotMatch(note, /我想早点睡/)
    rememberHuman('s-grp-ana', '上次说的那件事怎么样了', { at: now })
    assert.equal(flashFor('s-grp-ana', { root, model, now }), '')
  } finally {
    clearHuman('s-home-ana')
    clearHuman('s-grp-ana')
    await updateConfig({ cue: { judge: true, flash: true } }, root)
    await rm(root, { recursive: true, force: true })
  }
})

test('上一轮没有结账时，新消息不复用旧提示，也不把旧命中记到新一轮', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cue-next-'))
  const sid = 'missing-end'
  const model = { beliefs: [belief()] }
  try {
    rememberHuman(sid, '叫老大')
    assert.match(flashFor(sid, { model }), /我想叫他老大。/)
    rememberHuman(sid, '今天天气真好')
    assert.equal(flashFor(sid, { model }), '')
    await flushFlash(sid, root)
    assert.equal((await readEvents(root)).events.length, 0)
    rememberHuman(sid, '叫老大')
    assert.match(flashFor(sid, { model }), /我想叫他老大。/)
  } finally {
    clearHuman(sid)
    await rm(root, { recursive: true, force: true })
  }
})

test('第一步求值时还没有他这句话：工具返回后的第二步不再补（2026-12-13 Step 2 迟到注入）', () => {
  const sid = 'late-step2'
  const model = { beliefs: [belief()] }
  try {
    openTurn(sid)
    // 宿主组装第一步 runtime-context 时，他这句话还没被记下来：第一步是空的。
    assert.equal(flashFor(sid, { model }), '')
    // 工具返回前/后，这句话才被记下来。
    rememberHuman(sid, '叫老大')
    // 第二步（工具返回后的收尾步）不能再补一段「## 这一句碰到的旧东西」——
    // 那一段会读起来像新的一轮，撞在 growth_commit 的「不必回复」后面。
    assert.equal(flashFor(sid, { model }), '')
  } finally {
    clearHuman(sid)
    closeTurn(sid)
  }
})

test('同一轮里只摆一次：第二步再求值不再重复', () => {
  const sid = 'once-per-turn'
  const model = { beliefs: [belief()] }
  try {
    rememberHuman(sid, '叫老大')
    assert.match(flashFor(sid, { model }), /我想叫他老大。/)
    assert.equal(flashFor(sid, { model }), '')
  } finally {
    clearHuman(sid)
  }
})

test('摆出来的旧话带完整日期和房间：群聊/私聊/老数据书房', () => {
  const group = cueLineFrom({ beliefs: [belief({ scene: 'group' })] }, '叫老大')
  assert.match(group, /（2026-11-01，群聊）/)
  const priv = cueLineFrom({ beliefs: [belief({ scene: 'private' })] }, '叫老大')
  assert.match(priv, /（2026-11-01，私聊）/)
  const old = cueLineFrom({ beliefs: [belief()] }, '叫老大')
  assert.match(old, /（2026-11-01，书房）/)
})

test('同一句话 24h 内跨判断/规矩不再递，过了 24h 恢复', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cue-shown-'))
  const now = Date.parse('2026-12-12T02:00:00.000Z')
  const model = { beliefs: [belief()] }
  try {
    resetShown()
    rememberHuman('shown-a', '叫老大', { at: now })
    assert.match(cueFor('shown-a', { now, model, root }), /你以前说过/)
    await flushFlash('shown-a', root)

    // 下一轮从事件流重建：同一句还在 24h 内，换一个会话也不递
    seedShown(await readEvents(root), now + 1000, root)
    rememberHuman('shown-b', '叫老大', { at: now + 1000 })
    assert.equal(cueFor('shown-b', { now: now + 1000, model, root }), '')

    // 25 小时后恢复
    const later = now + 25 * 3600_000
    seedShown(await readEvents(root), later, root)
    rememberHuman('shown-c', '叫老大', { at: later })
    assert.match(cueFor('shown-c', { now: later, model, root }), /你以前说过/)
  } finally {
    clearHuman('shown-a')
    clearHuman('shown-b')
    clearHuman('shown-c')
    resetShown()
    await rm(root, { recursive: true, force: true })
  }
})

test('跨类型去重：同一句话先作为判断递过，规矩也不再递', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cue-shown-kind-'))
  const now = Date.parse('2026-12-12T02:00:00.000Z')
  const said = '每天十点前必须回家。'
  const model = { beliefs: [belief({ topic: '规矩', text: said, scene: 'desk' })] }
  try {
    resetShown()
    await markShown({ root, text: said, kind: 'belief', now })
    seedShown(await readEvents(root), now + 1000, root)
    rememberHuman('shown-rule', '十点前必须回家', { at: now + 1000 })
    assert.equal(cueFor('shown-rule', { now: now + 1000, model, root }), '')
  } finally {
    clearHuman('shown-rule')
    resetShown()
    await rm(root, { recursive: true, force: true })
  }
})
