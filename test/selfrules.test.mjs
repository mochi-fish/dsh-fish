/**
 * selfrules.test.mjs —— 她自己定的规矩（2026-11-15，用户 m01412）
 *
 * 覆盖：
 *   1. 筛选：只认 topic「规矩」、撤掉/改口的不列、按立下的先后排
 *   2. 身份文档里的那一段：最多 6 条，更早的折成一行；放最末（`## 这次` 之前）
 *   3. 写入口：立满 6 条就不再收新的（revise 不拦）
 *   4. RULES.md：只读镜像跟着身份文档一起刷新
 *   5. her_recall：搜「规矩」能翻到——即使那句话本身没出现这两个字
 *   6. 跨会话/跨房间：同一个 root 的事件流天然继承，不需要搬家
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { RULES_SHOWN, RULE_TOPIC, rulesOf, renderRulesSection } from '../lib/selfrules.js'
import { personaLine } from '../lib/persona.js'
import { rulesFilePath, writeSelfDoc } from '../lib/selfdoc.js'
import { registerCapture } from '../lib/capture.js'
import { appendEvent, readEvents } from '../lib/store.js'
import { deriveSelf } from '../lib/derive.js'
import { searchEvents } from '../lib/recall.js'

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-rules-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

function model(over = {}) {
  return {
    day: 9,
    stage: 2,
    seed: '你不是助手。',
    name: null,
    absenceDays: 0,
    beliefs: [],
    refuted: [],
    refusals: [],
    selfmodAttempts: [],
    narrative: null,
    ...over,
  }
}

function rule(text, since, over = {}) {
  return { id: `ev_${text}`, text, since, topic: RULE_TOPIC, status: 'active', ...over }
}

function fakeCtx() {
  const regs = new Map()
  return {
    regs,
    tools: {
      register(spec) {
        regs.set(spec.name, spec)
        return () => regs.delete(spec.name)
      },
    },
  }
}

// ---------------------------------------------------------------- 筛选

test('规矩只认自己标的那一类，撤掉/改口的不再列，按立下的先后排', () => {
  const beliefs = [
    rule('后立的', '2026-11-12T09:00:00.000Z'),
    { id: 'x', text: '普通的判断', since: '2026-11-10T09:00:00.000Z', topic: '叫老大', status: 'active' },
    rule('撤掉的', '2026-11-11T09:00:00.000Z', { status: 'refuted' }),
    rule('先立的', '2026-11-10T09:00:00.000Z'),
    rule('改口的', '2026-11-09T09:00:00.000Z', { status: 'refined' }),
  ]
  assert.deepEqual(
    rulesOf(beliefs).map((r) => r.text),
    ['先立的', '后立的'],
  )
  assert.deepEqual(rulesOf([]), [])
})

// ---------------------------------------------------------------- 身份文档

test('一条规矩都没有时，这一段整个不出现', () => {
  assert.equal(renderRulesSection([]), '')
  assert.equal(renderRulesSection(), '')
  const text = personaLine(model(), { budget: 4000 })
  assert.doesNotMatch(text, /## 你自己定的规矩/)
})

test('规矩里提到人名，也不会从身份文档里消失（和 RULES.md 同源）', () => {
  // 复现：规矩正文提到「枫哥」，people 层把它挂进 personBeliefIds；
  // worldBeliefsOf 会把它当成「对人的判断」剔掉，但规矩段必须仍读全量 beliefs。
  const id = 'ev_改资料前先问枫哥'
  const m = model({
    beliefs: [rule('改自己的资料前先问枫哥。', '2026-11-14T09:00:00.000Z', { id })],
    peopleNames: ['枫哥'],
    personBeliefIds: [id],
  })
  const text = personaLine(m, { budget: 4000 })
  assert.match(text, /## 你自己定的规矩/)
  assert.match(text, /改自己的资料前先问枫哥/)
})

test('规矩放最末：在「你对自己的说法」之后、「## 这次」之前', () => {
  const m = model({
    beliefs: [rule('以后所有进程按长任务来', '2026-11-14T09:00:00.000Z')],
    narrative: { text: '我是个还在学的人。' },
  })
  const text = personaLine(m, { budget: 4000, task: '回他一句。' })
  const at = text.indexOf('## 你自己定的规矩')
  assert.ok(at > 0, '要有这一节')
  assert.ok(at > text.indexOf('## 你对自己的说法'), '要排在后面')
  assert.ok(at < text.indexOf('## 这次'), '要在「这次」之前')
  assert.match(text, /以后所有进程按长任务来/)
  assert.equal(text.split('以后所有进程按长任务来').length - 1, 1, '规矩在专门一节里，不再占普通判断的位置')
  assert.match(text, /和眼前的事对得上就按它来/)
})

test('规矩带立下的月日，段尾说明现在还作数', () => {
  const text = renderRulesSection(rulesOf([rule('别乱花钱。', '2026-12-01T12:00:00.000Z')]))
  assert.match(text, /- 别乱花钱。（12-01 立的）/)
  assert.match(text, /这些是你自己定的，现在还作数/)
  assert.doesNotMatch(text, /12-01 立的）.*12-01 立的）/, '每条只写一次日期')
})

test('超过 6 条：只摆最新 6 条，更早的折成一行并指路 her_recall', () => {
  const beliefs = Array.from({ length: 8 }, (_, i) =>
    rule(`第 ${i + 1} 条规矩`, `2026-11-${String(10 + i).padStart(2, '0')}T09:00:00.000Z`),
  )
  const text = renderRulesSection(rulesOf(beliefs))
  assert.ok(text.includes('第 8 条规矩'))
  assert.ok(text.includes('第 3 条规矩'))
  assert.ok(!text.includes('第 2 条规矩'), '最旧的两条不该摆出来')
  assert.ok(!text.includes('第 1 条规矩'))
  assert.match(text, /还有 2 条更早的规矩/)
  assert.match(text, /her_recall/)
})

// ---------------------------------------------------------------- 写入口

test('立满 6 条就不再收新的；revise 换文不拦、同文不再立', async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx()
    registerCapture(ctx, { root })
    const tool = ctx.regs.get('growth_commit')
    const ids = []
    for (let i = 0; i < RULES_SHOWN; i++) {
      const out = await tool.execute({ type: 'utterance', text: `规矩 ${i + 1}`, topic: RULE_TOPIC })
      assert.equal(out.ok, true)
      ids.push(out.id)
    }

    const over = await tool.execute({ type: 'utterance', text: '第 7 条规矩', topic: RULE_TOPIC })
    assert.equal(over.ok, false)
    assert.match(over.note, /立满规矩/)

    // 不是规矩的照写不误。
    const normal = await tool.execute({ type: 'utterance', text: '今天风很大。' })
    assert.equal(normal.ok, true)

    // revise 指向旧的那条是换掉，不是新增，不拦。
    const revised = await tool.execute({ type: 'revise', text: '规矩 1（改）', refs: [ids[0]], verdict: 'refined', topic: RULE_TOPIC })
    assert.equal(revised.ok, true)
    assert.equal(revised.rule, 'replaced')

    // 满 6 条时，revise 指向一条**非规矩**再带 topic「规矩」会净增到第 7 条——必须拦。
    const sneaky = await tool.execute({ type: 'revise', text: '新规矩', refs: [normal.id], verdict: 'refuted', topic: RULE_TOPIC })
    assert.equal(sneaky.ok, false)
    assert.match(sneaky.note, /立满规矩/)

    // 再改同一条（旧 id 已 refuted）且原文和现有规矩相同：只撤不立，不能攒出重复。
    const again = await tool.execute({ type: 'revise', text: '规矩 1（改）', refs: [ids[0]], verdict: 'refuted', topic: RULE_TOPIC })
    assert.equal(again.ok, true)
    assert.equal(again.rule, 'deduped')

    const { events } = await readEvents(root)
    const rules = rulesOf(deriveSelf(events, { growthDays: 30 }).beliefs)
    assert.equal(rules.length, RULES_SHOWN)
    assert.equal(new Set(rules.map((r) => r.text)).size, RULES_SHOWN)
  })
})

test('revise 指向非规矩、带 topic「规矩」：净增一条，回执说 added', async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx()
    registerCapture(ctx, { root })
    const tool = ctx.regs.get('growth_commit')
    for (let i = 0; i < RULES_SHOWN - 1; i++) {
      await tool.execute({ type: 'utterance', text: `规矩 ${i + 1}`, topic: RULE_TOPIC })
    }
    const normal = await tool.execute({ type: 'utterance', text: '今天风很大。' })
    const out = await tool.execute({
      type: 'revise', text: '新立的规矩', refs: [normal.id], verdict: 'refuted', topic: RULE_TOPIC,
    })
    assert.equal(out.ok, true)
    assert.equal(out.rule, 'added')

    const { events } = await readEvents(root)
    const rules = rulesOf(deriveSelf(events, { growthDays: 30 }).beliefs)
    assert.equal(rules.length, RULES_SHOWN)
    assert.ok(rules.some((r) => r.text === '新立的规矩'))
  })
})

test('规矩里带着一次性说法：只提醒一句，不拦也不改写法', async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx()
    registerCapture(ctx, { root })
    const tool = ctx.regs.get('growth_commit')

    const oneOff = await tool.execute({
      type: 'utterance', text: '这次先这样，明天再说。', topic: RULE_TOPIC,
    })
    assert.equal(oneOff.ok, true)
    assert.match(oneOff.note, /便条|约定/, '要提示这一次的约定另有落点')
    assert.match(oneOff.note, /「这次」/, '要点出命中的那个词')

    // 长期做法不能被误判成一次性：提醒词表宁可漏，不要把「先核对」这种规则也劝走。
    const longTerm = await tool.execute({
      type: 'utterance', text: '收尾的时候都要先核对一遍。', topic: RULE_TOPIC,
    })
    assert.equal(longTerm.ok, true)
    assert.doesNotMatch(longTerm.note, /便条|约定/)

    // 不是规矩（没标 topic），带着「这次」也不提醒。
    const plain = await tool.execute({ type: 'utterance', text: '这次风很大。' })
    assert.equal(plain.ok, true)
    assert.doesNotMatch(plain.note, /便条|约定/)

    const { events } = await readEvents(root)
    const rules = rulesOf(deriveSelf(events, { growthDays: 30 }).beliefs)
    assert.ok(rules.some((r) => r.text === '这次先这样，明天再说。'), '提醒归提醒，仍按规矩存下')
  })
})

// ---------------------------------------------------------------- RULES.md

test('规矩说明写清场合怎么写：条件放进句子，判断另起 topic', () => {
  const ctx = fakeCtx()
  registerCapture(ctx, { root: tmpdir() })
  const tool = ctx.regs.get('growth_commit')
  const topic = tool.parameters.properties.topic
  assert.match(topic.description, /句子前半句/, '要告诉她条件只能长在句子里')
  assert.match(topic.description, /普通判断/, '要告诉她带判断的话另有落点')
  assert.match(topic.description, /不受 6 条限制/, '另一条通道不占规矩名额')
  assert.equal(tool.parameters.properties.when, undefined, '不新增 when 字段')
  assert.equal(tool.parameters.properties.then, undefined, '不新增 then 字段')
})

test('RULES.md 跟着身份文档刷新：只读镜像，写明真源与上限', async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx()
    registerCapture(ctx, { root })
    const tool = ctx.regs.get('growth_commit')
    await tool.execute({ type: 'utterance', text: '删除前先想一想', topic: RULE_TOPIC })
    await tool.execute({ type: 'utterance', text: '私聊群聊一次只开一个', topic: RULE_TOPIC })

    const file = rulesFilePath(root)
    const text = await readFile(file, 'utf8')
    assert.match(text, /^# 她给自己的规矩/)
    assert.match(text, /只读镜像/)
    assert.match(text, /删除前先想一想/)
    assert.match(text, /私聊群聊一次只开一个/)
    assert.match(text, /上限 6/)
  })
})

test('一条规矩都没有时，RULES.md 也不假装有', async () => {
  await withRoot(async (root) => {
    await writeSelfDoc(root)
    const text = await readFile(rulesFilePath(root), 'utf8')
    assert.match(text, /现在一条也没有/)
  })
})

// ---------------------------------------------------------------- 翻得到

test('她搜「规矩」时翻得到，即使那句话里没有这两个字', async () => {
  await withRoot(async (root) => {
    await appendEvent(
      { type: 'utterance', text: '删除前先想一想', topic: RULE_TOPIC },
      { source: 'tool' },
      root,
    )
    const { events } = await readEvents(root)
    const { rows } = searchEvents(events, RULE_TOPIC)
    assert.equal(rows.length, 1)
    assert.match(rows[0].text, /删除前先想一想/)
  })
})

// ---------------------------------------------------------------- 跨会话

test('换会话不搬家：同一个 root 里，规矩从事件流重新长出来', async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx()
    registerCapture(ctx, { root })
    const tool = ctx.regs.get('growth_commit')
    await tool.execute({ type: 'utterance', text: '以后所有进程按长任务来', topic: RULE_TOPIC })

    // 另一间房里重新派生（等价于宿主开了新会话再读事件流）。
    const { events } = await readEvents(root)
    const rebuilt = deriveSelf(events, { growthDays: 30 })
    assert.deepEqual(
      rulesOf(rebuilt.beliefs).map((r) => r.text),
      ['以后所有进程按长任务来'],
    )
  })
})
