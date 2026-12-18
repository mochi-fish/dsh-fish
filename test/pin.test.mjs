import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { registerCapture } from '../lib/capture.js'
import { appendEvent, readEvents, writeConfig } from '../lib/store.js'
import { normalizeConfig } from '../lib/settings.js'
import { deriveSelf } from '../lib/derive.js'
import { countAnchors, normalizeReviewAt, pinnedBeliefs, pickAnchorReview, anchorReviewLine, anchorReviewMark } from '../lib/pin.js'
import { soulCard } from '../lib/soul.js'
import { validateEvent } from '../lib/schema.js'

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-pin-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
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

async function seed(root) {
  return appendEvent(
    { type: 'utterance', text: '先把这句话放在这里，给后面的判断当依据。' },
    { day: 1, stage: 1, source: 'system' },
    root,
  )
}

test('reviewAt 只认真实日期：空串合法，坏格式与不存在的日期都拒', () => {
  assert.equal(normalizeReviewAt(''), '')
  assert.equal(normalizeReviewAt(null), '')
  assert.equal(normalizeReviewAt('2026-12-31'), '2026-12-31')
  assert.equal(normalizeReviewAt('2026-02-30'), null)
  assert.equal(normalizeReviewAt('2026/12/31'), null)
})

test('pin 只能立在 hold + 真 refs 上；pin:false 只能摘，不能新写', async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx()
    registerCapture(ctx, { root })
    const tool = ctx.regs.get('growth_commit')
    const s = await seed(root)

    const noHold = await tool.execute({ type: 'utterance', text: '我觉得这样。', stand: 'view', pin: true, refs: [s.id] })
    assert.equal(noHold.ok, false)
    assert.match(noHold.note, /我认下/)

    const noRef = await tool.execute({ type: 'utterance', text: '我觉得这样。', stand: 'hold', pin: true })
    assert.equal(noRef.ok, false)
    assert.match(noRef.note, /ev_/)

    const unpinNew = await tool.execute({ type: 'utterance', text: '我觉得这样。', pin: false, refs: [s.id] })
    assert.equal(unpinNew.ok, false)
    assert.match(unpinNew.note, /revise/)

    const badDate = await tool.execute({
      type: 'utterance', text: '我觉得这样。', stand: 'hold', pin: true, refs: [s.id], reviewAt: '2026-02-30',
    })
    assert.equal(badDate.ok, false)
    assert.match(badDate.note, /YYYY-MM-DD/)
  })
})

test('20 条锚是硬上限：第 21 条拒绝；摘一条后可以再加', async () => {
  await withRoot(async (root) => {
    await writeConfig(normalizeConfig({ soul: { enabled: true } }), root)
    const ctx = fakeCtx()
    registerCapture(ctx, { root })
    const tool = ctx.regs.get('growth_commit')
    const s = await seed(root)
    const ids = []
    for (let i = 1; i <= 20; i++) {
      const out = await tool.execute({
        type: 'utterance',
        text: `这是第 ${i} 条我认下的判断。`,
        stand: 'hold',
        pin: true,
        refs: [s.id],
        reviewAt: i === 1 ? '2026-12-31' : undefined,
      })
      assert.equal(out.ok, true, `第 ${i} 条应该能立`)
      ids.push(out.id)
    }
    const { events } = await readEvents(root)
    const model = deriveSelf(events, { day: 1 })
    assert.equal(countAnchors(model), 20)
    assert.equal(pinnedBeliefs(model)[0].reviewAt, '2026-12-31')

    const over = await tool.execute({
      type: 'utterance', text: '第 21 条。', stand: 'hold', pin: true, refs: [s.id],
    })
    assert.equal(over.ok, false)
    assert.match(over.note, /20/)

    const unpin = await tool.execute({
      type: 'revise', text: '第一条我不再当锚了。', refs: [ids[0]], pin: false,
    })
    assert.equal(unpin.ok, true)
    const after = deriveSelf((await readEvents(root)).events, { day: 1 })
    assert.equal(countAnchors(after), 19)

    const again = await tool.execute({
      type: 'utterance', text: '补一条新的。', stand: 'hold', pin: true, refs: [s.id],
    })
    assert.equal(again.ok, true)
    const final = deriveSelf((await readEvents(root)).events, { day: 1 })
    assert.equal(countAnchors(final), 20)
  })
})

test('schema 直接拒绝不成立锚的写法', async () => {
  await withRoot(async (root) => {
    const s = await seed(root)
    assert.throws(
      () => validateEvent({ type: 'utterance', text: '我觉得这样。', stand: 'view', pin: true, refs: [s.id] }),
      /锚只能立在/,
    )
    assert.throws(
      () => validateEvent({ type: 'utterance', text: '我觉得这样。', stand: 'hold', pin: true }),
      /refs/,
    )
    assert.throws(
      () => validateEvent({ type: 'utterance', text: '我觉得这样。', stand: 'hold', pin: true, refs: [s.id], reviewAt: '2026-02-30' }),
      /YYYY-MM-DD/,
    )
  })
})

test('her_soul mode=anchor 只摆锚，带依据与重看时间，不碰普通摘要', async () => {
  await withRoot(async (root) => {
    await writeConfig(normalizeConfig({ soul: { enabled: true } }), root)
    const ctx = fakeCtx()
    registerCapture(ctx, { root })
    const tool = ctx.regs.get('growth_commit')
    const s = await seed(root)
    await tool.execute({
      type: 'utterance', text: '我认下：晚上先回她的消息。', stand: 'hold', pin: true,
      refs: [s.id], reviewAt: '2026-12-31',
    })
    await tool.execute({
      type: 'utterance', text: '晚上先回她的消息，别拖到第二天。', stand: 'hold', pin: true,
      refs: [s.id],
    })
    await tool.execute({ type: 'utterance', text: '这是一条没立锚的看法。', stand: 'view' })

    const card = await soulCard(root, { mode: 'anchor' })
    assert.equal(card.enabled, true)
    assert.equal(card.counts.anchors, 2)
    assert.match(card.text, /锚/)
    assert.match(card.text, /依据/)
    assert.match(card.text, /重看/)
    assert.match(card.text, /2026-12-31/)
    assert.doesNotMatch(card.text, /没立锚的看法/)
  })
})

// 2026-12-19（issue #267）：醒来那段只摆一行「到了重看日」的锚，只提一次。
test('回看提醒只挑站着的、到重看日的、还没提过的锚', () => {
  const model = {
    beliefsHistory: [
      { id: 'ev_A', text: '到期的判断', pin: true, reviewAt: '2026-12-18', status: 'active' },
      { id: 'ev_B', text: '还没到的判断', pin: true, reviewAt: '2026-12-20', status: 'active' },
      { id: 'ev_C', text: '没写日子的判断', pin: true, status: 'active' },
      { id: 'ev_D', text: '已经推翻的判断', pin: true, reviewAt: '2026-12-01', status: 'refuted' },
      { id: 'ev_E', text: '没立锚的判断', reviewAt: '2026-12-01', status: 'active' },
      { id: 'ev_F', text: '更早到期的判断', pin: true, reviewAt: '2026-12-10', status: 'active' },
    ],
  }
  // 今天之前 / 今天到期都算；没到期、没写日子、没立锚、已推翻的不算；一次只挑重看日最早的一条。
  const first = pickAnchorReview(model, { events: [], today: '2026-12-19' })
  assert.equal(first?.id, 'ev_F')
  assert.equal(first.reviewAt, '2026-12-10')
  // 提过这一条，就轮到下一条到期的。
  const afterOne = pickAnchorReview(model, { events: [{ type: 'meta', text: 'areview:ev_F:2026-12-10' }], today: '2026-12-19' })
  assert.equal(afterOne?.id, 'ev_A')
  // 两条都提过，就不再有。
  const afterBoth = pickAnchorReview(model, {
    events: [{ type: 'meta', text: 'areview:ev_F:2026-12-10' }, { type: 'meta', text: 'areview:ev_A:2026-12-18' }],
    today: '2026-12-19',
  })
  assert.equal(afterBoth, null)
  // 换了重看日，按新日子重新提一次。
  const changed = pickAnchorReview(
    { beliefsHistory: [{ id: 'ev_A', text: '到期的判断', pin: true, reviewAt: '2027-01-05', status: 'active' }] },
    { events: [{ type: 'meta', text: 'areview:ev_A:2026-12-18' }], today: '2027-01-05' },
  )
  assert.equal(changed?.id, 'ev_A')
  // 今天不是合法日期就不提。
  assert.equal(pickAnchorReview(model, { events: [], today: 'x' }), null)
})

test('回看提醒那一行只摆原话和日期，锚本身不动', async () => {
  await withRoot(async (root) => {
    await writeConfig(normalizeConfig({ soul: { enabled: true } }), root)
    const ctx = fakeCtx()
    registerCapture(ctx, { root })
    const s = await seed(root)
    const long = '这一条判断写得特别特别长，长到四十个字装不完，所以提醒那一行要把它剪短，不然后面的日期和指引就显不出来了'
    await ctx.regs.get('growth_commit').execute({
      type: 'utterance', text: long, stand: 'hold', pin: true, refs: [s.id], reviewAt: '2026-12-19',
    })
    const { events } = await readEvents(root)
    const model = deriveSelf(events, { now: Date.now() })
    const anchor = pickAnchorReview(model, { events, today: '2026-12-19' })
    assert.ok(anchor, '到重看日了该挑得出来')
    const line = anchorReviewLine(anchor)
    assert.match(line, /到了重看的日子（2026-12-19）/)
    assert.match(line, /her_soul/)
    assert.match(line, /mode 给 anchor/)
    assert.ok(!line.includes('后面的日期和指引'), '长原话要剪短，不能把整句抬进来')
    assert.equal(anchorReviewMark(anchor), `areview:${anchor.id}:2026-12-19`)
    // 挑一下、拼一行都不落盘，也不改判断；下次还挑得出来。
    assert.equal(pinnedBeliefs(model).length, 1)
    assert.equal((await readEvents(root)).events.length, events.length)
    assert.equal(pickAnchorReview(model, { events, today: '2026-12-19' })?.id, anchor.id)
  })
})
