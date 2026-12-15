// issue #213 P1-5（2026-12-07，用户 m03828）：按编号直取要走和检索同一条「能不能给她看」的判据。
//
// 以前 id= 这一支是直接在全量账里 find，再只过滤 heard——`quiet:` / `sched:` 这类
// 内部记账没有 SKIP_TYPES 之外的出口，按编号就能原样翻出来。她照编号去取时，
// 要么拿到一句机器写给机器看的话，要么拿到一半（被 heard 规则削过）的上下文。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerRecall } from '../lib/recall.js'
import { appendEvent } from '../lib/store.js'

async function withRecall(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-recall-id-'))
  try {
    let tool
    registerRecall({ tools: { register: (t) => { tool = t; return t } } }, { root })
    return await fn({ root, tool })
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
}

test('按编号直取也只给她的记忆：内部记账不给', async () => {
  await withRecall(async ({ root, tool }) => {
    const quiet = await appendEvent({ type: 'meta', text: 'quiet: 他还在忙，先不打扰。' }, { source: 'system' }, root)
    const out = await tool.execute({ id: quiet.id })
    assert.equal(out.found, false, '内部记账不该按编号翻得出来')
    assert.match(out.text, /没找到/)
  })
})

test('按编号翻到群要点，要标清不是谁的原话', async () => {
  await withRecall(async ({ root, tool }) => {
    const digest = await appendEvent({ type: 'voice', text: '这几天群里在聊搬家的事。', flags: ['digest'] }, { source: 'system' }, root)
    const out = await tool.execute({ id: digest.id })
    assert.equal(out.found, true)
    assert.match(out.text, /不是谁的原话/, '按编号翻也要像列表里那样说清来路')
  })
})

test('按编号直取也带一跳改口关系：旧句能看到被谁改，改口句能看到改的是谁', async () => {
  await withRecall(async ({ root, tool }) => {
    const old = await appendEvent({ type: 'utterance', text: '我不吃辣。' }, { source: 'tool' }, root)
    const change = await appendEvent({ type: 'revise', refs: [old.id], verdict: 'refuted', text: '其实我还是不吃辣。' }, { source: 'tool' }, root)

    const oldOut = await tool.execute({ id: old.id })
    assert.equal(oldOut.found, true)
    assert.match(oldOut.text, /后来你推翻了这句（\d{4}-\d{2}-\d{2}），改说：其实我还是不吃辣。/)
    assert.ok(oldOut.text.includes(`（${change.id}）`), '关系行要给出线尾编号')

    const changeOut = await tool.execute({ id: change.id })
    assert.equal(changeOut.found, true)
    assert.match(changeOut.text, /这句推翻的是（\d{4}-\d{2}-\d{2}）：我不吃辣。/)
    assert.ok(changeOut.text.includes(`（${old.id}）`), '关系行要给出旧句编号')
  })
})

test('按编号直取旧句也带状态短标，链尾 confirmed 不标', async () => {
  await withRecall(async ({ root, tool }) => {
    const refined = await appendEvent({ type: 'utterance', text: '我不吃辣。' }, { source: 'tool' }, root)
    await appendEvent({ type: 'revise', refs: [refined.id], verdict: 'refined', text: '我现在能吃一点辣。' }, { source: 'tool' }, root)
    const refinedOut = await tool.execute({ id: refined.id })
    assert.match(refinedOut.text, new RegExp(`｜已改口（${refined.id}）`))

    const refuted = await appendEvent({ type: 'utterance', text: '我爱熬夜。' }, { source: 'tool' }, root)
    await appendEvent({ type: 'revise', refs: [refuted.id], verdict: 'refuted', text: '其实我早睡了。' }, { source: 'tool' }, root)
    const refutedOut = await tool.execute({ id: refuted.id })
    assert.match(refutedOut.text, new RegExp(`｜已被推翻（${refuted.id}）`))

    const confirmed = await appendEvent({ type: 'utterance', text: '我喜欢猫。' }, { source: 'tool' }, root)
    await appendEvent({ type: 'revise', refs: [confirmed.id], verdict: 'confirmed', text: '还是喜欢猫。' }, { source: 'tool' }, root)
    const confirmedOut = await tool.execute({ id: confirmed.id })
    assert.doesNotMatch(confirmedOut.text, /｜(已改口|已被推翻)/)
  })
})
