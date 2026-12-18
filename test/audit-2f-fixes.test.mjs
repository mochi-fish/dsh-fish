/**
 * audit-2f-fixes.test.mjs —— 审计批次 2F（G31 工具契约）回归
 *
 * G31-01 growth_commit 不收 dream/person_*；G31-02 due 列全天；
 * G31-03 her_diary 说明与 her_recall 实际能力一致；G31-04 her_scene 走 guardWrite；
 * G31-05 her_soul 走 guardRead（拒绝话术是「没读」）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { registerCapture } from '../lib/capture.js'
import { registerAppoint, listAppointments, makeAppointment } from '../lib/appoint.js'
import { registerHerDiary } from '../lib/herdiary.js'
import { registerScene, syncScene } from '../lib/scene.js'
import { registerSoul } from '../lib/soul.js'
import { appendEvent, readEvents, writeConfig } from '../lib/store.js'
import { normalizeConfig } from '../lib/settings.js'

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-2f-'))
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

const asSession = (id, cwd) => ({ agent: { session: { id, header: { cwd } } } })

test('G31-01 growth_commit 只收她自己的话与日记；dream/person_* 被拒', async () => {
  await withRoot(async (root) => {
    const ctx = fakeCtx()
    registerCapture(ctx, { root })
    const tool = ctx.regs.get('growth_commit')
    assert.deepEqual(tool.parameters.properties.type.enum, [
      'utterance', 'revise', 'reunion', 'narration', 'refusal', 'diary',
    ])
    const first = await tool.execute({ type: 'utterance', text: '先把眼前这件小事做好。' })
    assert.equal(first.ok, true)
    const before = (await readEvents(root)).events.filter((e) => e.type !== 'meta').length

    const dream = await tool.execute({ type: 'dream', text: '梦见一条河。' })
    assert.equal(dream.ok, false)
    assert.match(dream.note, /her_dream/)

    const person = await tool.execute({ type: 'person_add', text: '认识了一个人。', name: '小李' })
    assert.equal(person.ok, false)
    assert.match(person.note, /her_person/)

    const after = (await readEvents(root)).events.filter((e) => e.type !== 'meta').length
    assert.equal(after, before, '被拒的类型不能落盘')
  })
})

test('G31-02 list 带 due 时列全那天的约定，不再被默认 5 条截断', async () => {
  await withRoot(async (root) => {
    const now = new Date(2026, 10, 8, 10, 0, 0).getTime()
    for (let i = 0; i < 7; i += 1) {
      const r = await makeAppointment(root, {
        what: `第 ${i + 1} 件当天的事`,
        due: '2026-11-20',
        time: `${String(8 + i).padStart(2, '0')}:00`,
        now,
      })
      assert.equal(r.ok, true)
    }
    const day = await listAppointments(root, { due: '2026-11-20', now })
    assert.equal(day.ok, true)
    const lines = day.text.split('\n')
    assert.equal(lines.length, 7, '那一天的 7 条全列')
    for (let i = 1; i <= 7; i += 1) assert.ok(day.text.includes(`第 ${i} 件当天的事`))
    assert.doesNotMatch(day.text, /还有没列出来的|带 due 再问/)

    const recent = await listAppointments(root, { now })
    assert.equal(recent.text.split('\n').length, 6, '不带 due 仍是默认 5 条 + 提示')
    assert.match(recent.text, /还有没列出来的/)

    const limited = await listAppointments(root, { due: '2026-11-20', limit: 3, now })
    assert.equal(limited.text.split('\n').length, 3, '显式 limit 仍生效')

    const ctx = fakeCtx()
    registerAppoint(ctx, { root })
    assert.match(ctx.regs.get('her_appoint').description, /不受默认 5 条限制/)
  })
})

test('G31-03 her_diary 说明与 her_recall 的 kind="diary" 对齐', async () => {
  const ctx = fakeCtx()
  registerHerDiary(ctx, { root: tmpdir() })
  const desc = ctx.regs.get('her_diary').description
  assert.match(desc, /her_recall/)
  assert.match(desc, /kind="diary"/)
  assert.doesNotMatch(desc, /her_recall 翻不到/)
})

test('G31-04 her_scene 走 guardWrite：家被别人占着时不写，别的屋也不写', async () => {
  await withRoot(async (root) => {
    const cfg = normalizeConfig({})
    cfg.scene.enabled = true
    await writeConfig(cfg, root)
    const seed = await appendEvent(
      { type: 'utterance', text: '他把杯子放在桌角。' },
      { day: '2026-12-05', source: 'system' },
      root,
    )
    const ctx = fakeCtx()
    registerScene(ctx, {
      root,
      enabled: true,
      tenant: {
        root,
        herDir: join(root, '她'),
        tenant: { ok: false, instanceId: 'other-instance', why: '这个家已经被另一个实例占着，之后不再写入。' },
        ctx: null,
        isHerSession: () => false,
      },
    })
    try {
      const tool = ctx.regs.get('her_scene')
      const blocked = await tool.execute({
        text: '他把杯子放在桌角，杯口朝外，手指在杯沿上停了一下。',
        refs: [seed.id],
      })
      assert.equal(blocked.ok, false)
      assert.match(blocked.note, /另一个实例/, 'tenant 不归自己管时不能用 checkCaller 放行')
      const { events } = await readEvents(root)
      assert.equal(events.filter((e) => e.type === 'scene').length, 0)

      const other = await mkdtemp(join(tmpdir(), 'fish-2f-elsewhere-'))
      try {
        registerScene(ctx, {
          root,
          enabled: true,
          tenant: {
            root,
            herDir: join(root, '她'),
            tenant: { ok: true, instanceId: 'this-instance', why: '' },
            ctx: null,
            isHerSession: () => false,
          },
        })
        const active = ctx.regs.get('her_scene')
        const foreign = await active.execute(
          {
            text: '他把杯子放在桌角，杯口朝外，手指在杯沿上停了一下。',
            refs: [seed.id],
          },
          asSession('sess-other', other),
        )
        assert.equal(foreign.ok, false)
        assert.match(foreign.note, /没有落盘/)
      } finally {
        await rm(other, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
      }
    } finally {
      syncScene('', false)
    }
  })
})

test('G31-05 her_soul 走只读守卫：别的屋调用被拒且说「这次没有去读」', async () => {
  await withRoot(async (root) => {
    await writeFile(join(root, 'config.json'), JSON.stringify({ soul: { enabled: true } }, null, 2), 'utf8')
    const ref = 'ev_01K9Z8Q3M4N5P6R7S8T9V0W1X2'
    await writeFile(
      join(root, 'events.jsonl'),
      `${JSON.stringify({
        v: 1,
        id: 'ev_01K9Z8Q3M4N5P6R7S8T9V0W1X3',
        type: 'utterance',
        text: '我认下：先把今天的事做完。',
        at: '2026-12-01T10:00:00+08:00',
        day: '2026-12-01',
        stand: 'hold',
        refs: [ref],
      })}\n`,
      'utf8',
    )
    const ctx = fakeCtx()
    registerSoul(ctx, { root, enabled: true })
    try {
      const tool = ctx.regs.get('her_soul')
      const other = await mkdtemp(join(tmpdir(), 'fish-2f-soul-elsewhere-'))
      try {
        const out = await tool.execute({}, asSession('sess-other', other))
        assert.equal(out.enabled, false)
        assert.match(out.text, /这次没有去读/)
        assert.doesNotMatch(out.text, /没有落盘/)
      } finally {
        await rm(other, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
      }
      const own = await tool.execute({}, asSession('sess-her', root))
      assert.equal(own.enabled, true)
      assert.doesNotMatch(own.text, /这次没有去读/)
    } finally {
      registerSoul(ctx, { root, enabled: false })
    }
  })
})
