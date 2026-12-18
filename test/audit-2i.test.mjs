import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'

import { registerCapture } from '../lib/capture.js'
import { notesTailText, splitVolatileIdentity, attachIdentity, resetIdentityCache } from '../lib/identity.js'
import { renderHandoff, renderHandoffV2 } from '../lib/handoff.js'
import { normalizeNote, noteAction, notesPath } from '../lib/note.js'
import { resetPronounCache } from '../lib/pronoun.js'
import { stripLeakedToolSyntax, hasLeakedToolSyntax } from '../lib/scrub.js'
import { stripToolMarkup } from '../lib/markup.js'
import { stanceDetail } from '../lib/stance.js'
import { reserveShown, recentlyShown, resetShown } from '../lib/shown.js'
import { dayMax, cooldownDays, resetMatchState } from '../lib/match.js'
import { loadConfig, normalizeConfig } from '../lib/settings.js'
import { readEvents, writeConfig, paths } from '../lib/store.js'
import { writeSelfDoc } from '../lib/selfdoc.js'
import { sealRoot, unsealRoot } from '../lib/locate.js'
import { assembleWithPlan } from '../lib/persona.js'
import { renderRulesSection, rulesOf } from '../lib/selfrules.js'

async function withRoot(fn) {
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'fish-audit-2i-'))
  try {
    return await fn(root)
  } finally {
    await fsp.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

const hasLone = (s) => /[\uD800-\uDFFF]/.test(String(s ?? ''))
const BAD = '坏\ud83d字'

test('G08-01/08 便条尾段填称呼，并洗净孤立代理', async () => {
  await withRoot(async (root) => {
    await writeConfig(normalizeConfig({ owner: { pronoun: '她' } }), root)
    resetPronounCache()
    fs.mkdirSync(paths(root).herDir, { recursive: true })
    fs.writeFileSync(notesPath(root), JSON.stringify([
      { text: '{T}的便条 ' + BAD, created: '2026-12-18T00:00:00.000Z', status: 'open' },
    ]))
    const text = notesTailText(root)
    assert.match(text, /她的便条/)
    assert.ok(!text.includes('{T}'))
    assert.ok(!hasLone(text), '尾段不应带孤立代理')
  })
})

test('G08-02 立场展示能从 beliefsHistory 找回被 refined 的旧句', () => {
  const detail = stanceDetail({
    stage: 4,
    beliefs: [
      {
        id: 'b2', text: '我不喜欢吃甜的。', status: 'active',
        since: '2026-01-02T00:00:00Z', refs: ['b1'],
      },
      {
        id: 'b3', text: '我不喜欢吃甜食。', status: 'active',
        since: '2026-01-02T12:00:00Z',
      },
    ],
    beliefsHistory: [{
      id: 'b2', text: '我不喜欢吃甜的。', status: 'active', since: '2026-01-02T00:00:00Z',
    }, {
      id: 'b3', text: '我不喜欢吃甜食。', status: 'active', since: '2026-01-02T12:00:00Z',
    }, {
      id: 'b1', text: '我不喜欢吃甜食。', status: 'refined',
      since: '2026-01-01T00:00:00Z',
    }],
    events: [],
    now: Date.parse('2026-01-03T00:00:00Z'),
  })
  const member = detail.flatMap((row) => row.members ?? []).find((m) => m.id === 'b1')
  assert.ok(member, '旧句应出现在成员里')
  assert.equal(member.text, '我不喜欢吃甜食')
})

test('G08-03 交接 V2 的固定段压到对话后面也不被挤掉', () => {
  const long = '话说'.repeat(70)
  const exchanges = Array.from({ length: 10 }, (_, i) => ({
    at: `2026-12-08T0${i % 10}:00:00+08:00`,
    me: long, her: long,
  }))
  const works = {
    wip: {
      id: 'w1', title: '修好那台旧收音机', intent: '让它重新出声',
      at: '2026-12-07T00:00:00+08:00', stale: false,
    },
  }
  const notes = [{ text: '记得把线收好', status: 'open', created: '2026-12-07T00:00:00+08:00' }]
  const v2 = renderHandoffV2({ exchanges, works, notes, now: Date.parse('2026-12-08T12:00:00+08:00') })
  assert.match(v2, /上次停下的时候/)
  assert.match(v2, /还挂着的事/)
  assert.match(v2, /修好那台旧收音机/)
  assert.ok(v2.length <= 2000)
})

test('G08-04 增长提交的 why 与 near 清洗且截断', async () => {
  await withRoot(async (root) => {
    const regs = new Map()
    const ctx = { tools: { register(spec) { regs.set(spec.name, spec); return () => regs.delete(spec.name) } } }
    registerCapture(ctx, { root })
    const tool = regs.get('growth_commit')
    const out1 = await tool.execute({
      type: 'utterance',
      text: '我有点担心' + BAD,
      confidence: 0.4,
      why: '理'.repeat(180),
    })
    assert.equal(out1.ok, true)
    const out2 = await tool.execute({ type: 'utterance', text: '第二句。', confidence: 0.4 })
    assert.equal(out2.ok, true)
    assert.ok(Array.isArray(out2.near) && out2.near.length >= 1)
    for (const item of out2.near) {
      assert.ok(!hasLone(item.text), 'near 不应带孤立代理')
      assert.ok(item.text.length <= 30)
    }
    const { events } = await readEvents(root)
    const ev = events.find((e) => e.type === 'utterance')
    assert.ok(ev)
    assert.ok(ev.why.length <= 160)
    assert.ok(!hasLone(ev.why))
  })
})

test('G08-05/06 缺 id 便条 id 稳定，未知 action 拒绝', async () => {
  const a = normalizeNote({ text: ' 一件 事 ', created: '2026-12-18T00:00:00.000Z' }, 0)
  const b = normalizeNote({ text: ' 一件 事 ', created: '2026-12-18T00:00:00.000Z' }, 0)
  assert.ok(a && b)
  assert.equal(a.id, b.id)
  assert.equal(noteAction({ action: '乱写' }), 'invalid')
  assert.equal(noteAction({}), 'add')
  assert.match('不认识这个动作（只能 add/list/update/log/drop/done）', /不认识这个动作/)
})

test('G08-07/09 身份分块认 CRLF，挂载失败回滚后可重试', async () => {
  const split = splitVolatileIdentity('## 你读到的一句话\r\n今天读到一句话。\r\n')
  assert.match(split.volatile, /## 你读到的一句话/)
  assert.ok(!split.stable.includes('你读到的一句话'))
  assert.ok(!split.volatile.includes('\r'))

  await withRoot((root) => {
    resetIdentityCache()
    let calls = 0
    const disposers = []
    let failAt = 2
    const agent = {
      session: { header: { id: 's-attach-2i' } },
      ctx: {
        systemPrompt: {
          section(opts) {
            calls += 1
            if (calls === failAt) throw new Error('挂第二段时失败')
            disposers.push(opts.name)
            return () => {}
          },
        },
      },
    }
    const r1 = attachIdentity(agent, root)
    assert.equal(r1.ok, false)
    assert.equal(disposers.length, 1, '已挂上的段应被拆掉')
    failAt = -1
    const r2 = attachIdentity(agent, root)
    assert.equal(r2.ok, true, '回滚后重试应能挂上')
  })
})

test('G08-10 交接页先填称呼再截断，不切坏代理', async () => {
  await withRoot(async (root) => {
    await writeConfig(normalizeConfig({ owner: { pronoun: '她' } }), root)
    resetPronounCache()
    const out = renderHandoff({
      exchanges: [{ at: '2026-12-08T00:00:00+08:00', me: '{T} ' + '话'.repeat(400), her: '嗯' }],
      now: Date.parse('2026-12-08T12:00:00+08:00'),
    })
    assert.ok(!out.includes('{T}'))
    assert.ok(!hasLone(out))
  })
})

test('G09-01 流式摘标记时 trim:false 保留原有空白', () => {
  assert.equal(stripLeakedToolSyntax(' 甲 <her_note action="list"/> 乙 ', { trim: false }), ' 甲  乙 ')
  assert.equal(stripLeakedToolSyntax(' 甲 <her_note action="list"/> 乙 '), '甲  乙')
  assert.equal(stripToolMarkup(' 甲 乙 ', { trim: false }), ' 甲 乙 ')
})

test('G09-02 围栏与行内代码里的 DSML 不被改写，外面的照清', () => {
  const dsml = '<｜｜DSML｜｜ parameter name="text">坏</parameter></invoke>'
  const fenced = '```\n' + dsml + '\n```'
  assert.equal(stripLeakedToolSyntax(fenced, { trim: false }), fenced)
  assert.equal(hasLeakedToolSyntax(fenced), false)
  const inline = '看看 `' + dsml + '` 就行'
  assert.equal(stripLeakedToolSyntax(inline, { trim: false }), inline)
  const cleaned = stripLeakedToolSyntax('前文 ' + dsml + ' 后文')
  assert.ok(!cleaned.includes('DSML'))
  assert.match(cleaned, /前文 .* 后文/)
})

test('G09-04 家已迁走时写身份文件要拒绝，不把稿子落到旧目录', async () => {
  await withRoot(async (root) => {
    fs.mkdirSync(paths(root).herDir, { recursive: true })
    const from = root
    const to = join(root, 'new-home')
    sealRoot(from, to)
    try {
      const r = await writeSelfDoc(root)
      assert.equal(r.ok, false)
      assert.match(String(r.why), /搬到|迁走|换位置/)
      assert.equal(r.changed, false)
    } finally {
      unsealRoot(from)
    }
  })
})

test('G09-05 展示去重与匹配限额按 root 分桶', async () => {
  resetShown()
  reserveShown('同一句', 1000, '/root-a')
  assert.equal(recentlyShown('同一句', 1000, '/root-a'), true)
  assert.equal(recentlyShown('同一句', 1000, '/root-b'), false)
  reserveShown('同一句', 1000, '/root-b')
  reserveShown('另一句', 1000, '/root-b')
  assert.equal(recentlyShown('另一句', 1000, '/root-a'), false)
  assert.equal(recentlyShown('另一句', 1000, '/root-b'), true)
  resetShown()

  resetMatchState()
  await withRoot(async (base) => {
    const ra = join(base, 'a')
    const rb = join(base, 'b')
    fs.mkdirSync(ra)
    fs.mkdirSync(rb)
    await writeConfig(normalizeConfig({ match: { dayMax: 1, cooldownDays: 5 } }), ra)
    await writeConfig(normalizeConfig({ match: { dayMax: 3, cooldownDays: 9 } }), rb)
    await loadConfig(ra)
    await loadConfig(rb)
    assert.equal(dayMax(ra), 1)
    assert.equal(cooldownDays(ra), 5)
    assert.equal(dayMax(rb), 3)
    assert.equal(cooldownDays(rb), 9)
  })
})

test('G09-03 预算紧时规矩段作为核心段保留，不做逐条去日期退让', () => {
  const rules = rulesOf([
    { id: 'r1', topic: '规矩', text: '每天睡前把桌面收好', status: 'active', since: '2026-12-16T08:00:00Z' },
  ])
  const text = renderRulesSection(rules)
  assert.match(text, /12-16 立的/)
  const out = assembleWithPlan([{ id: 'rules', keep: true, text }], 1)
  const row = out.plan.find((p) => p.id === 'rules')
  assert.equal(row.kept, true, '规矩段是核心段，预算再紧也要留')
  assert.equal(row.keep, true)
  assert.match(out.text, /## 你自己定的规矩/)
  assert.match(out.text, /12-16 立的/, '整段取舍，不退化成撤日期')
})
