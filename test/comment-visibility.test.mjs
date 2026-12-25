/**
 * comment-visibility.test.mjs —— 发出去的评论到底看不看得见（外部反馈）
 *
 * 守两件事：
 *   1. 写给主人的 `@昵称` 会同时带上 `at_name_to_mid` 映射，让提及更确定；
 *      昵称匹配时纯文本 @ 也能被 B 站识别，映射不是必需条件。
 *   2. 接口回 0 只代表「收下了」。读回 state 为 17/11/18 时要如实告诉她，
 *      不能把「仅自己可见」报成「说出去了」。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createClient } from '../lib/bili.js'
import { postComment, postReply } from '../lib/comment.js'
import { speakOnce, registerSpeak } from '../lib/speak.js'
import { normalizeConfig, dateKey } from '../lib/settings.js'
import { appendEvent, paths, writeConfig, writeOwner } from '../lib/store.js'

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-cvis-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

async function enableComment(root, patch = {}) {
  await mkdir(paths(root).root, { recursive: true })
  await writeConfig(normalizeConfig({
    comment: { enabled: true, perDay: 10, replyPerDay: 10, window: ['00:00', '23:59'], ...patch },
  }), root)
}

async function seedLook(root, dk, bvid) {
  await appendEvent({ type: 'meta', text: `look:${dk} ${bvid}` }, { day: 1, stage: 1, source: 'system' }, root)
}

const json = (o) => ({ status: 200, ok: true, text: async () => JSON.stringify(o), json: async () => o })
const realClient = (fetchImpl) =>
  createClient({ cookie: 'SESSDATA=x; bili_jct=y', fetchImpl, minIntervalMs: 1, jitterMs: 0, random: () => 0 })

test('replyAdd：给主人的 @ 映射按 B 站要的 JSON 字符串提交，没映射就不带这个字段', async () => {
  const forms = []
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url))
    if (u.pathname === '/x/frontend/finger/spi') return json({ code: 0, data: { b_3: 'b3', b_4: 'b4' } })
    if (u.pathname === '/x/v2/reply/add') {
      forms.push(new URLSearchParams(String(init.body ?? '')))
      return json({ code: 0, message: '0', data: { rpid: 90001 } })
    }
    return json({ code: -404, message: '啥都木有', data: null })
  }
  const client = realClient(fetchImpl)

  const withMap = await client.replyAdd(1001, '@主人 你好', { atNameToMid: { '主人': 12345 } })
  assert.equal(withMap.ok, true)
  assert.equal(forms[0].get('at_name_to_mid'), '{"主人":12345}')
  assert.equal(forms[0].get('message'), '@主人 你好')

  const withoutMap = await client.replyAdd(1001, '你好')
  assert.equal(withoutMap.ok, true)
  assert.equal(forms[1].has('at_name_to_mid'), false)
})

test('replyStatus：state 17/11/18/0 分别读成 self/audit/gone/public', async () => {
  const cases = [[17, 'self'], [11, 'audit'], [18, 'gone'], [0, 'public']]
  for (const [state, want] of cases) {
    const fetchImpl = async (url) => {
      const u = new URL(String(url))
      if (u.pathname === '/x/frontend/finger/spi') return json({ code: 0, data: { b_3: 'b3', b_4: 'b4' } })
      if (u.pathname === '/x/v2/reply/main') {
        return json({
          code: 0,
          data: { replies: [{ rpid: 90001, state, invisible: state === 17, attr: 514, replies: [] }] },
        })
      }
      return json({ code: -404, message: '啥都木有', data: null })
    }
    const r = await realClient(fetchImpl).replyStatus(1001, 90001)
    assert.equal(r.ok, true)
    assert.equal(r.data.found, true)
    assert.equal(r.data.state, state)
    assert.equal(r.data.visibility, want)
  }
})

test('replyStatus：楼中楼新回复在最后一页；第一页没找到就去最后一页，不靠 jump 碰运气', async () => {
  const pages = []
  let jumps = 0
  const replies = Array.from({ length: 20 }, (_, i) => ({ rpid: 1000 + i, state: 0 }))
  const fetchImpl = async (url) => {
    const u = new URL(String(url))
    if (u.pathname === '/x/frontend/finger/spi') return json({ code: 0, data: { b_3: 'b3', b_4: 'b4' } })
    if (u.pathname === '/x/v2/reply/reply') {
      const pn = Number(u.searchParams.get('pn'))
      pages.push(pn)
      if (pn === 1) {
        return json({ code: 0, data: { page: { num: 1, size: 20, count: 25 }, replies } })
      }
      return json({
        code: 0,
        data: { page: { num: 2, size: 20, count: 25 }, replies: [{ rpid: 90001, state: 17, invisible: true }] },
      })
    }
    if (u.pathname === '/x/v2/reply/jump') {
      jumps++
      return json({ code: 0, data: { replies: [] } })
    }
    return json({ code: -404, message: '啥都木有', data: null })
  }

  const r = await realClient(fetchImpl).replyStatus(1001, 90001, { rootRpid: 111 })
  assert.equal(r.ok, true)
  assert.equal(r.data.found, true)
  assert.equal(r.data.visibility, 'self')
  assert.deepEqual(pages, [1, 2])
  assert.equal(jumps, 0)
})

test('replyStatus：真没找到时返回 unknown，不把「没读到」误报成「自见」', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    const u = new URL(String(url))
    calls.push(u.pathname)
    if (u.pathname === '/x/frontend/finger/spi') return json({ code: 0, data: { b_3: 'b3', b_4: 'b4' } })
    if (u.pathname === '/x/v2/reply/main') return json({ code: 0, data: { replies: [] } })
    if (u.pathname === '/x/v2/reply/jump') return json({ code: 0, data: { replies: [] } })
    return json({ code: -404, message: '啥都木有', data: null })
  }

  const r = await realClient(fetchImpl).replyStatus(1001, 90001)
  assert.equal(r.ok, true)
  assert.equal(r.data.found, false)
  assert.equal(r.data.visibility, 'unknown')
  assert.ok(calls.includes('/x/v2/reply/main'))
  assert.ok(calls.includes('/x/v2/reply/jump'))
})

test('postComment：读回的状态带在返回值里；speakOnce 按状态如实告诉她，不再一律说「说出去了」', async () => {
  await withRoot(async (root) => {
    const dk = dateKey()
    await enableComment(root)
    await seedLook(root, dk, 'BV1')
    await writeOwner({ mid: 12345, nickname: '主人昵称', cookie: 'SESSDATA=x; bili_jct=y' }, root)
    let visibility = 'self'
    const client = {
      view: async () => ({ ok: true, data: { aid: 1001 } }),
      replyAdd: async () => ({ ok: true, data: { rpid: 90001 } }),
      replyStatus: async () => ({ ok: true, data: { found: true, visibility } }),
    }

    const posted = await postComment({
      root, client, bvid: 'BV1', dateKey: dk, text: '第一句',
      prefix: '@主人昵称 ',
    })
    assert.equal(posted.ok, true)
    assert.equal(posted.visibility, 'self')

    const notes = {
      self: '这句话发出去了，但只有你自己看得见；别人看不到。',
      audit: '这句话发出去了，不过还在审核，别人暂时看不到。',
      gone: '这句话发出去了，可它已经被删掉了；别人看不到。',
      public: '说出去了。',
    }
    let def = null
    const ctx = { tools: { register(d) { def = d; return () => {} } } }
    registerSpeak(ctx, { root, client })
    for (const [vis, want] of Object.entries(notes)) {
      visibility = vis
      const out = await speakOnce({ root, client, kind: 'comment', bvid: 'BV1', text: `说一句 ${vis}`, dateKey: dk })
      assert.equal(out.ok, true)
      assert.equal(out.note, want)
      assert.equal(out.visibility, vis)
      const rendered = def.output.render({}, out)[0].text
      if (vis === 'public') assert.equal(rendered, `说出去了：「${out.said}」`)
      else assert.match(rendered, new RegExp(want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    }
  })
})

test('postReply：楼中楼发完同样读回状态，并把 root 交给读回接口', async () => {
  await withRoot(async (root) => {
    const dk = dateKey()
    await enableComment(root)
    await appendEvent({ type: 'meta', text: `comment:${dk} BV1 111` }, { day: 1, stage: 1, source: 'system' }, root)
    await writeOwner({ mid: 555, nickname: '他', account: { mid: 999 }, cookie: 'SESSDATA=x; bili_jct=y' }, root)
    const seen = []
    const client = {
      view: async () => ({ ok: true, data: { aid: 1001 } }),
      subReplies: async () => ({ ok: true, data: [{ rpid: 222, mid: 555 }], root: { rpid: 111, mid: 999 } }),
      replyReply: async () => ({ ok: true, data: { rpid: 90002 } }),
      replyStatus: async (...args) => {
        seen.push(args)
        return { ok: true, data: { found: true, state: 17, visibility: 'self' } }
      },
    }

    const r = await postReply({ root, client, bvid: 'BV1', parentRpid: 222, dateKey: dk, text: '嗯' })
    assert.equal(r.ok, true)
    assert.equal(r.visibility, 'self')
    assert.deepEqual(seen, [[1001, 90002, { rootRpid: 111 }]])
  })
})
