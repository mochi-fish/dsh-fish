/**
 * recall-claim.test.mjs —— 「说做完了，可那一轮没动手」这本账她能不能翻到（2026-12-05，阿留 m01089）
 *
 * 覆盖：
 *   1. 不传 kind 的时候一个字都不掺进来（她要的是开口前对一遍，不是每次都摆一道）
 *   2. 传 kind:"claim" 才放行，而且翻出来是人话，不是 `claim:` 原文
 *   3. 只放 unchecked 这一种——borrowed / unbacked 是取证分级，带评判味，不放
 *
 * 界线：这本账能被她检索，不等于「成长变成了自我审计」。她要的是当轮核对
 * （回执说「画完一笔」，纸上没墨点），不是有人拿它打分。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { registerRecall } from '../lib/recall.js'
import { appendEvent } from '../lib/store.js'

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-claim-recall-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

function recallTool(root) {
  const box = {}
  const ctx = { tools: { register: (t) => { box.tool = t; return t } } }
  registerRecall(ctx, { root })
  return box.tool
}

test('回忆：不传 kind 时，那本「没动手」的账一个字都不掺进来', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'meta', text: 'claim:2026-12-04 unchecked 查过了' }, { source: 'system' }, root)
    const tool = recallTool(root)
    const hit = await tool.execute({ query: '查过了' })
    assert.equal(hit.found, false)
    assert.ok(!hit.text.includes('一次工具都没调'))
  })
})

test('回忆：kind=claim 翻得到，而且读得成人话', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'meta', text: 'claim:2026-12-04 unchecked 查过了' }, { source: 'system' }, root)
    const tool = recallTool(root)
    const hit = await tool.execute({ kind: 'claim', query: '查过了' })
    assert.equal(hit.found, true)
    // 机器写法不能原样摆给她看
    assert.ok(!hit.text.includes('claim:2026-12-04'))
    assert.match(hit.text, /你在 12 月 4 日说过「查过了」/)
    assert.match(hit.text, /一次工具都没调/)
    // 回执要说清这次只看了哪一档（KIND_LABELS）
    assert.match(hit.text, /这次只看/)
  })
})

test('回忆：borrowed / unbacked 那两级即使传了 kind=claim 也不放行', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'meta', text: 'claim:2026-12-04 borrowed 画完了 那盏灯' }, { source: 'system' }, root)
    await appendEvent({ type: 'meta', text: 'claim:2026-12-04 unbacked 改好了 那份稿' }, { source: 'system' }, root)
    await appendEvent({ type: 'meta', text: 'claim:2026-12-04 unchecked 擦掉了' }, { source: 'system' }, root)
    const tool = recallTool(root)
    const hit = await tool.execute({ kind: 'claim', query: '画完' })
    // 只剩 unchecked 那条能出来；两个取证分级的一条都不摆
    assert.ok(!hit.text.includes('那盏灯'))
    assert.ok(!hit.text.includes('那份稿'))
    const all = await tool.execute({ kind: 'claim' })
    assert.match(all.text, /擦掉了/)
    assert.ok(!all.text.includes('那盏灯'))
    assert.ok(!all.text.includes('那份稿'))
  })
})

test('回忆：kind=claim 的时间线、关键词和编号都不混入普通对话', async () => {
  await withRoot(async (root) => {
    const claim = await appendEvent({ type: 'meta', text: 'claim:2026-12-04 unchecked 查过了' }, { source: 'system' }, root)
    const chat = await appendEvent({ type: 'utterance', text: '我查过了这份清单。' }, { source: 'system' }, root)
    const tool = recallTool(root)
    for (const query of ['', '查过了']) {
      const hit = await tool.execute({ kind: 'claim', query })
      assert.deepEqual(hit.items.map(r => r.id), [claim.id])
    }
    assert.equal((await tool.execute({ kind: 'claim', id: chat.id })).found, false)
    assert.equal((await tool.execute({ kind: 'claim', id: claim.id })).found, true)
    assert.equal((await tool.execute({ id: chat.id })).found, true)
  })
})

test('回忆：不认识的 kind 当场报错，不回「没翻到」', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'meta', text: 'claim:2026-12-04 unchecked 查过了' }, { source: 'system' }, root)
    const tool = recallTool(root)
    // 2026-12-05，外部报告 @t2972746：在还没发版的机器上传 kind:"claim"，
    // 拿到的却是「你翻了，没翻到」——「没这个功能」和「那天没记」不能同一句。
    await assert.rejects(
      () => tool.execute({ kind: 'claimx', query: '查过了' }),
      (err) => {
        assert.match(err.message, /claimx/)
        assert.match(err.message, /utterance/)
        assert.match(err.message, /claim/)
        assert.ok(!err.message.includes('没翻到'))
        return true
      },
    )
  })
})

test('回忆：认识的那几类照旧不报错', async () => {
  await withRoot(async (root) => {
    const tool = recallTool(root)
    for (const kind of ['utterance', 'revise', 'heard', 'diary', 'claim']) {
      const hit = await tool.execute({ kind, query: '随便什么' })
      assert.equal(typeof hit.found, 'boolean', kind)
    }
  })
})

test('回忆零命中：说清账本记到哪一天，不把没翻到说成没发生', async () => {
  await withRoot(async (root) => {
    const tool = recallTool(root)
    const empty = await tool.execute({ query: '望远镜' })
    assert.equal(empty.found, false)
    assert.match(empty.text, /账本里还什么都没有/)

    await appendEvent({ type: 'utterance', text: '晚上风很大。' }, { source: 'system' }, root)
    const latest = await tool.execute({ query: '望远镜' })
    assert.equal(latest.found, false)
    assert.match(latest.text, /账本里最新记到 \d{4}-\d{2}-\d{2}/)
    assert.match(latest.text, /别把「没翻到」读成「没发生」/)

    const future = await tool.execute({ query: '望远镜', since: '2099-01-01' })
    assert.equal(future.found, false)
    assert.match(future.text, /你说的那段时间还没记到/)
  })
})

test('回忆：线上写入的成长日有单位', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'meta', text: 'claim:42 unchecked 查过了' }, { day: 42, source: 'system' }, root)
    const hit = await recallTool(root).execute({ kind: 'claim', query: '查过了' })
    assert.match(hit.text, /第\s*42\s*天说过「查过了」/)
  })
})
