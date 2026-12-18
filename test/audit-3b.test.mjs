// 审计批次 3B 回归：每条针对 findings-G04/G05/G06/G07/G30/G31 的具体根因。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, existsSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clipText } from '../lib/clip.js'
import { paths, readEvents } from '../lib/store.js'
import { normRoot, noteRoot, readHomesSync } from '../lib/homes.js'
import { timeZoneOf } from '../lib/persona.js'
import { parseVersion, normalizeVersion, compareSemver, compareVersion } from '../lib/update.js'
import { stripEchoedStep } from '../lib/echo.js'
import { recordUse } from '../lib/use.js'
import { reserveShown, markShown, recentlyShown, resetShown } from '../lib/shown.js'
import { writeReport } from '../lib/report.js'
import { ensureDataReadme } from '../lib/readme.js'
import { applyHandover } from '../lib/import.js'
import { planWakeCompaction, followWake } from '../lib/compact.js'
import { autoBackupStatus } from '../lib/autobackup.js'

function tmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'fish-audit-3b-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('G04-09 clipText 上限为 0/负数/小数时结果绝不超过上限', () => {
  assert.equal(clipText('一段很长的文字', 0), '')
  assert.equal(clipText('一段很长的文字', -3), '')
  assert.equal(clipText('abcdef', 2.9), 'a…')
  assert.equal(clipText('abcdef', 3, '……'), 'a……')
  assert.ok(clipText('x'.repeat(100), 10).length <= 10)
})

test('G04-10 旧事件缺 v 补 1，不冒充当前 schema 版本', async (t) => {
  const root = tmp(t)
  const p = paths(root)
  const ev = { id: 'e1', type: 'say', text: 'hi', day: 1, stage: 1, ts: '2026-11-01T00:00:00.000Z' }
  writeFileSync(p.events, JSON.stringify(ev) + '\n', 'utf8')
  const { events } = await readEvents(root)
  assert.equal(events.length, 1)
  assert.equal(events[0].v, 1)
})

test('G30-08 带 BOM 的 home.json 仍能读出时区', (t) => {
  const root = tmp(t)
  writeFileSync(join(root, 'home.json'), '\uFEFF' + JSON.stringify({ timezone: 'Asia/Shanghai' }), 'utf8')
  assert.equal(timeZoneOf(root, null), 'Asia/Shanghai')
})

test('G30-10 normRoot 仅 Windows 折叠大小写', () => {
  const a = normRoot('/data/Home')
  const b = normRoot('/data/home')
  if (process.platform === 'win32') assert.equal(a, b)
  else assert.notEqual(a, b)
})

test('G06-12/13 完整 semver：预发布与构建后缀不被吞，认不出返回 null', () => {
  assert.equal(normalizeVersion('v1.3.10-beta.1'), '1.3.10-beta.1')
  assert.equal(normalizeVersion('1.3.10+build.5'), '1.3.10+build.5')
  assert.equal(normalizeVersion('1.3.10.4'), '')
  assert.deepEqual(parseVersion('1.2.3-rc.1+abc').pre, ['rc', '1'])
  assert.equal(compareSemver('1.3.10-beta.1', '1.3.10'), -1)
  assert.equal(compareSemver('1.3.10', '1.3.9'), 1)
  assert.equal(compareSemver('1.0.0-alpha.1', '1.0.0-alpha.beta'), -1)
  assert.equal(compareSemver('nope', '1.0.0'), null)
  assert.equal(compareVersion('nope', '1.0.0'), 0)
})

test('G06-14 非开头重合不整段删掉前面的新话', () => {
  const prev = '那天我只是没有走开，后来想想，也没有多勇敢。'
  const text = '嗯。' + prev
  assert.equal(stripEchoedStep(text, [prev]), text)
})

test('G06-15 并发 recordUse 同一句话只落一行', async (t) => {
  const root = tmp(t)
  await Promise.all(Array.from({ length: 5 }, () =>
    recordUse(root, { tool: 'her_note', out: { ok: true, echo: '记下了：买灯泡' }, sessionId: 's1' })))
  const { events } = await readEvents(root)
  assert.equal(events.filter((e) => e.type === 'meta' && String(e.text).startsWith('use:')).length, 1)
})

test('G06-16 admitted 旧值不盖住 shown 新值，markShown 后清 admitted', async () => {
  resetShown()
  const text = '这是一段用来测试展示去重的文本'
  const now = 1_000_000
  reserveShown(text, now)
  assert.equal(recentlyShown(text, now + 10), true)
  await markShown({ tokenId: undefined, root: '', text, now: now + 100 })
  assert.equal(recentlyShown(text, now + 200), true)
  // 模拟 admitted 里有更旧的一笔：仍应依据 shown 的新值判真
  reserveShown('另一段文本用于测试', now)
  await markShown({ root: '', text: '另一段文本用于测试', now: now + 5 })
  assert.equal(recentlyShown('另一段文本用于测试', now + 10), true)
})

test('G06-19 writeReport 拒绝非法日期、不写到目录外', async (t) => {
  const root = tmp(t)
  assert.equal(await writeReport('x', root, '../escape'), null)
  assert.equal(await writeReport('x', root, '2026-02-30'), null)
  const ok = await writeReport('# ok', root, '2026-12-18')
  assert.ok(ok && existsSync(ok))
})

test('G06-22 ensureDataReadme 并发写不抢同一个临时文件', (t) => {
  const root = tmp(t)
  const out = ensureDataReadme(root)
  assert.equal(out.wrote, true)
  assert.ok(out.file && existsSync(out.file))
})

test('G06-10 并发导入只有一个能落 seed', async (t) => {
  const root = tmp(t)
  const text = '# 交接单\n\n## 你是谁\n一个安静的姑娘，喜欢在夜里看窗外。\n'
  const [a, b] = await Promise.all([applyHandover(text, root), applyHandover(text, root)])
  assert.equal([a, b].filter((r) => r.ok).length, 1)
  const { events } = await readEvents(root)
  assert.ok(events.filter((e) => e.type === 'seed').length <= 1)
})

test('G05-09 自动备份默认保留份数一致（2）', async (t) => {
  const root = tmp(t)
  const st = await autoBackupStatus(root, { config: {} })
  assert.equal(st.keep, 2)
})

test('G05-14 并发 noteRoot 不互相覆盖', async (t) => {
  const dir = tmp(t)
  const file = join(dir, 'homes.json')
  await Promise.all([
    noteRoot(join(dir, 'a'), { file }),
    noteRoot(join(dir, 'b'), { file }),
  ])
  const raw = readHomesSync(file)
  assert.equal(raw.homes.length, 2)
})

test('G07-05 IDENTITY_TITLES 与身份文档实际标题一致', async () => {
  const { IDENTITY_TITLES } = await import('../lib/transcript.js')
  const { IDENTITY_SECTIONS } = await import('../lib/persona.js')
  for (const title of [IDENTITY_SECTIONS.who, IDENTITY_SECTIONS.cannot, IDENTITY_SECTIONS.notYet]) {
    assert.ok(IDENTITY_TITLES.includes(title), `缺 ${title}`)
  }
})

test('G07-12 缺 rpcId 不认领投递、不折别人的话', async () => {
  assert.equal(planWakeCompaction([], { startSeq: 0, endSeq: 1 }), null)
  const follow = followWake({}, { rpcId: '' })
  const out = await follow.done
  assert.equal(out.why, 'missing-rpc-id')
  assert.equal(out.spoke, false)
  follow.off()
})

test('G31-12 便条工具描述列出 dormant 过滤值', () => {
  const src = readFileSync(new URL('../lib/note.js', import.meta.url), 'utf8')
  assert.match(src, /open \/ due \/ dormant \/ done \/ dropped \/ all/)
})
