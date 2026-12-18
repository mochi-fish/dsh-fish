/**
 * audit-3a.test.mjs —— 审计批次 3A 的回归锁定（2026-12-18）
 *
 * 每条对应一个 P3 条目：分组按审计 ID 顺序，断言钉的是「不修的话哪里会错」，
 * 而不是内部实现长什么样。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseRange } from '../lib/hostver.js'
import { examine } from '../lib/health.js'
import { deriveSelf, resetDeriveCache, DAY_MS } from '../lib/derive.js'
import { assess, offerDueDay, activeGrants } from '../lib/unlock.js'
import { coerceMaterial } from '../lib/contract.js'
import { registerMaterialSource, resetCapabilitiesForTest } from '../lib/capabilities.js'
import { normalizeConfig, updateConfig, loadConfig, configCache } from '../lib/settings.js'
import { renderRulesSection } from '../lib/selfrules.js'
import { cueLineFrom, openTurn, prepareFlash, cueFor, CUE_TTL_MS } from '../lib/cue.js'
import { hasLeakedToolSyntax, stripLeakedToolSyntax, stripSystemNote } from '../lib/scrub.js'
import { noteRegisteredTool } from '../lib/toolreg.js'
import { pronounFor, resetPronounCache, DEFAULT_PRONOUN } from '../lib/pronoun.js'
import { writeSelfDoc, selfDocPath } from '../lib/selfdoc.js'
import { appendEvent } from '../lib/store.js'
import { sealRoot, unsealRoot, invalidateLocation, movedTo } from '../lib/locate.js'
import { deriveStatus } from '../lib/status.js'
import { DERIVE_CACHE_FILE, DERIVE_CACHE_FORMAT, installDeriveCache } from '../lib/derivecache.js'
import { writeScene } from '../lib/scene.js'
import { lookBeforeWake } from '../lib/scheduler.js'
import { WATCH_RULE, WATCH_RULE_NO_SPEAK } from '../lib/browse.js'
import { renderSelfDoc } from '../lib/selfdoc.js'
import { appendEvent as appendEvent2 } from '../lib/store.js'

const T0 = Date.parse('2026-10-01T00:00:00Z')

function tempRoot(prefix = 'fish-3a-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

function ev(id, type, day, text, extra = {}) {
  return {
    id, ts: new Date(T0 + (day - 1) * DAY_MS).toISOString(), day, stage: 1,
    type, source: 'tool', text, refs: [], verdict: null, confidence: 0.6, flags: [], ...extra,
  }
}

// G01-06：^ 会补出上界，且 0.x 的补法与 1.x 不同（0.2 → 0.3，1.2 → 2.0）。
test('G01-06：parseRange 的 ^ 上界按 semver 补全', () => {
  assert.deepEqual(parseRange('^1.2.3'), { min: '1.2.3', max: '2.0.0' })
  assert.deepEqual(parseRange('^0.0.3'), { min: '0.0.3', max: '0.0.4' })
  assert.deepEqual(parseRange('^0.2.0-rc.1'), { min: '0.2.0-rc.1', max: '0.3.0' })
})

// G01-05：没有/读不懂时间戳的事件不能混进「本周」的计数。
test('G01-05：体检的本周计数跳掉没有时间戳的事件', () => {
  const now = T0 + 2 * DAY_MS
  const events = [
    ev('ev_1', 'revise', 1, '改口', { verdict: 'refined' }),
    { id: 'ev_2', type: 'revise', day: 1, text: '没有时间戳', verdict: 'refined' },
    { id: 'ev_3', type: 'revise', day: 1, ts: 'not-a-date', text: '坏时间戳', verdict: 'refuted' },
    { id: 'ev_4', type: 'meta', day: 1, text: 'guard:rewrite', ts: '' },
    { id: 'ev_5', type: 'utterance', day: 1, text: '确实', ts: 'bad' },
  ]
  const r = examine(events, { now })
  assert.equal(r.revises.week, 1)
  assert.equal(r.revises.refined, 1)
  assert.equal(r.revises.refuted, 0)
  assert.deepEqual(r.guards, { rewrite: 0, secret: 0 })
  assert.equal(r.stock.chat.total, 0)
})

// G02-11：过期的授权不该继续压着规则不再出卡。
test('G02-11：授权过期后规则重新可申请', () => {
  const base = [3, 4, 7, 8].flatMap((d, i) => [
    ev(`ev_U${i}`, 'utterance', d, i === 0 ? '我错了，那个说法不对' : '说了句话'),
    ev(`ev_R${i}`, 'revise', d, i < 2 ? '改口' : '补充', { verdict: 'refined' }),
  ]).concat([
    ev('ev_F0', 'refusal', 5, '不要'),
    ev('ev_F1', 'refusal', 6, '我不想'),
    ev('ev_N0', 'narration', 9, '我从一开始就是这样'),
  ])
  const model = deriveSelf(base, { now: T0 + 10 * DAY_MS })
  assert.equal(assess('learn-affection', model, base).ready, true)
  const offer = { ...ev('ev_O', 'grant_offer', 10, '我想试试'), grant: { rule: 'learn-affection', offerId: '', verdict: null, reason: '' } }
  const grant = {
    ...ev('ev_G', 'grant', 11, '', { refs: [] }),
    grant: { rule: 'learn-affection', offerId: offer.id, verdict: 'approve', reason: '可以。', expiresAt: new Date(T0 + 15 * DAY_MS).toISOString() },
  }
  const events = [...base, offer, grant]
  assert.deepEqual(activeGrants(events, T0 + 14 * DAY_MS), ['learn-affection'])
  assert.equal(offerDueDay('learn-affection', model, events, undefined, T0 + 14 * DAY_MS), null)
  const after = offerDueDay('learn-affection', model, events, undefined, T0 + 20 * DAY_MS)
  assert.ok(after !== null, '授权过期后必须重新可能出卡')
})

// G01-08：契约里的材料字段类型被篡改时不能照单全收。
test('G01-08：coerceMaterial 归一 canVerify/at/like 的坏值', () => {
  const r = coerceMaterial({
    key: 'm1', title: '标题', kind: 'fact', canVerify: false, at: true,
    facts: [{ value: '一句' }],
    quotes: [{ by: '某人', text: '一句评论', like: 'true' }],
  }, { source: 'bili' })
  assert.equal(r.ok, true)
  const m = r.material
  assert.equal(m.canVerify, true, '有 facts 就是可核对的')
  assert.equal(m.at, null, '布尔不是合法时间')
  assert.equal(m.quotes[0].like, undefined, '字符串 true 不能当数字用')
})

// G01-09：注册素材源时非法 sourceKind 的报错要列全合法值。
test('G01-09：注册非法 sourceKind 的报错列全允许值', () => {
  resetCapabilitiesForTest()
  assert.throws(
    () => registerMaterialSource({ id: 'x-src', label: 'X', sourceKind: '乱写' }),
    (err) => /fact/.test(err.message) && /opinion/.test(err.message) && /fiction/.test(err.message),
  )
})

// G03-07：showForeignDirs 只接受绝对路径，不是「非空即收」。
test('G03-07：showForeignDirs 过滤掉相对路径与盘符根', () => {
  const dirs = normalizeConfig({
    tools: { showForeignDirs: ['/opt/x', 'C:\\proj', '\\\\srv\\share', '/', 'C:\\', 'rel', 42] },
  }).tools.showForeignDirs
  assert.deepEqual(dirs, ['/opt/x', 'C:\\proj', '\\\\srv\\share'])
})

// G03-08 / G09-07：两台 root 的设置缓存互不覆盖，未读过的 root 不返回别家的值。
test('G03-08/G09-07：configCache 按 root 隔离且未加载返回 null', async () => {
  const a = tempRoot()
  const b = tempRoot()
  try {
    await updateConfig({ works: { keepVersions: false } }, a)
    await updateConfig({ works: { keepVersions: true } }, b)
    assert.equal(configCache(a).works.keepVersions, false)
    assert.equal(configCache(b).works.keepVersions, true)
    assert.equal(configCache(a).works.keepVersions, false)
    assert.equal(configCache(join(a, 'missing-root')), null)
  } finally {
    rmSync(a, { recursive: true, force: true })
    rmSync(b, { recursive: true, force: true })
  }
})

// G09-09：规则里的日期要按传入时区（或 root 的配置）算，不能混用日期。
test('G09-09：规则与提示行的日期按指定时区渲染', () => {
  const since = '2026-11-01T23:30:00Z'
  const rules = [{ id: 'r1', topic: '早睡', text: '十一点前睡', since }]
  const east = renderRulesSection(rules, 'Pacific/Kiritimati') // UTC+14 → 11-02
  const west = renderRulesSection(rules, 'America/Los_Angeles') // UTC-7 → 11-01
  assert.match(east, /11-02|11月2日/)
  assert.match(west, /11-01|11月1日/)
  const model = {
    beliefs: [{ id: 'b1', status: 'active', topic: '叫老大', text: '以后叫{T}老大', since }],
  }
  const line = cueLineFrom(model, '叫老大', { timeZone: 'Pacific/Kiritimati' })
  assert.match(line, /11-02|11月2日/)
  assert.doesNotMatch(line, /\{T\}/)
})

// G09-08：提醒行里的 {T} 已经过 fillOwner，不能把占位符漏给模型。
test('G09-08：cueLineFrom 给 {T} 填上称呼', () => {
  const model = { beliefs: [{ id: 'b1', status: 'active', topic: '叫老大', text: '我答应过 {T} 的事。', since: '2026-11-01T00:00:00Z' }] }
  const line = cueLineFrom(model, '叫老大', { timeZone: 'Asia/Shanghai' })
  assert.ok(line.includes('答应过'))
  assert.doesNotMatch(line, /\{T\}/)
})

// G09-10：超时的会话状态必须被清掉，不能在下一次 openTurn 时继续留着。
test('G09-10：过期会话状态被清掉后不再提醒旧话', () => {
  const sid = `3a-ttl-${Date.now()}-${Math.random()}`
  openTurn(sid, 1, '', T0)
  prepareFlash(sid, 1, '叫老大')
  const stale = T0 + CUE_TTL_MS * 10
  // 触发一次 prune：读过期会话的 cue 不该给出旧话。
  assert.equal(cueFor(sid, { now: stale, model: { beliefs: [] } }), '')
  assert.equal(cueFor(sid, { now: stale + 1, model: { beliefs: [] } }), '')
})

// G09-11：工具语法识别不能只认小写标签。
test('G09-11：工具语法泄漏识别大小写不敏感', () => {
  noteRegisteredTool('her_note')
  const leak = '<HER_NOTE action="list"/>'
  assert.equal(hasLeakedToolSyntax(leak), true)
  assert.equal(stripLeakedToolSyntax(leak).includes('HER_NOTE'), false)
})

// G09-12：多层折叠的系统便签要一次剥干净。
test('G09-12：stripSystemNote 剥掉多层折叠标记', () => {
  const text = '📦 [ACP] Compressed m1–m2 → 1 block(s), folded at 2026-12-18 21:00:00\n'
    + '📦 [ACP] Compressed m3–m4 → 1 block(s), folded at 2026-12-18 21:00:01\n'
    + '真正的正文'
  assert.equal(stripSystemNote(text).includes('[ACP]'), false)
  assert.equal(stripSystemNote(text).includes('真正的正文'), true)
})

// G09-13：读不到某台的配置时不能把内存里别家的称呼带过来。
test('G09-13：pronounFor 不把别台 root 的称呼漏给新 root', () => {
  resetPronounCache()
  const a = tempRoot()
  const b = tempRoot()
  try {
    mkdirSync(join(a), { recursive: true })
    writeFileSync(join(a, 'config.json'), JSON.stringify({ owner: { pronoun: '她' } }))
    writeFileSync(join(b, 'config.json'), '{ 坏掉的 json')
    assert.equal(pronounFor(a), '她')
    assert.equal(pronounFor(b), DEFAULT_PRONOUN)
  } finally {
    resetPronounCache()
    rmSync(a, { recursive: true, force: true })
    rmSync(b, { recursive: true, force: true })
  }
})

// G10-04： revise 历史事件 verdict 为 null 时按 refined 归一，计数与回执同口径。
test('G10-04：derive 把缺 verdict 的 revise 记成 refined', () => {
  resetDeriveCache()
  const events = [
    ev('ev_A', 'utterance', 1, '我觉得海水是咸的'),
    ev('ev_B', 'revise', 2, '我说错了，海水是咸的', { refs: ['ev_A'], verdict: null }),
  ]
  const m = deriveSelf(events, { now: T0 + 3 * DAY_MS })
  assert.equal(m.facts.revises, 1)
  const refined = (m.beliefs || []).concat(m.allBeliefs || []).filter((b) => b.id === 'ev_B')
  if (refined.length) assert.equal(refined[0].verdict, 'refined')
})

// G09-06：并发写身份文档不能让旧快照覆盖新事件。
test('G09-06：writeSelfDoc 串行且最终包含后写事件', async () => {
  const root = tempRoot()
  try {
    const first = writeSelfDoc(root)
    await appendEvent({ type: 'utterance', text: '以后叫你「阿辰」。' }, { day: 1, stage: 1, source: 'tool' }, root)
    const second = writeSelfDoc(root)
    const [r1, r2] = await Promise.all([first, second])
    assert.equal(r1.ok, true)
    assert.equal(r2.ok, true)
    const doc = readFileSync(selfDocPath(root), 'utf8')
    assert.match(doc, /阿辰/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// G03-05：事件流目录被迁走后，读日志不该还去老位置。
test('G03-05：目录迁移后 log 读的是新位置', async () => {
  const src = tempRoot('fish-src-')
  const dst = tempRoot('fish-dst-')
  try {
    mkdirSync(join(dst, 'logs'), { recursive: true })
    writeFileSync(join(dst, 'events.jsonl'), JSON.stringify({ id: 'ev_1', type: 'utterance', day: 1, text: '新家' }) + '\n')
    sealRoot(src, dst)
    assert.equal(movedTo(src), dst)
    // 通过 log 模块读 tail：这里只验证迁走后事件能读到新位置的正文。
    const { tailEvents, logsDir } = await import('../lib/log.js')
    assert.equal(logsDir(src), join(dst, 'logs'))
    const tail = await tailEvents(src)
    assert.ok(tail.lines.join('\n').includes('新家'))
  } finally {
    try { unsealRoot(src) } catch {}
    invalidateLocation()
    rmSync(src, { recursive: true, force: true })
    rmSync(dst, { recursive: true, force: true })
  }
})

// G03-06：seen: 之类的记账行不能冒充「她刚做了事」。
test('G03-06：seen meta 不会把 7 分钟前的旧话显示成正在回你', () => {
  const now = new Date(2026, 9, 23, 21, 0, 0)
  const ago = (min) => new Date(now.getTime() - min * 60_000).toISOString()
  const dk = '2026-10-23'
  const st = deriveStatus({
    events: [
      { id: 'ev_wake', ts: ago(20), type: 'meta', text: `wake:${dk} nightly` },
      { id: 'ev_say', ts: ago(7), type: 'utterance', text: '我今天看了点东西。' },
      { id: 'ev_seen', ts: ago(1), type: 'meta', text: `seen:${ago(1)}` },
    ],
    config: { window: ['20:00', '23:00'] },
    now,
  })
  assert.notEqual(st.phase, 'talking', '7 分钟前的旧话不该被 1 分钟前的 seen 行重新算成刚说话')
  assert.equal(st.label, '在吃大白饭')
})

// G01-07：不同平台对路径大小写的语义不同，Windows/macOS 折叠、Linux 不折叠。
test('G01-07：rootKey 只在不区分大小写的平台折叠大小写', () => {
  const from = join(tmpdir(), 'FishCase3A', 'root')
  const to = join(tmpdir(), 'FishCase3A', 'to')
  try {
    sealRoot(from, to)
    const caseFold = process.platform === 'win32' || process.platform === 'darwin'
    assert.equal(movedTo(from.toLowerCase()), caseFold ? to : '')
  } finally {
    unsealRoot(from)
  }
})

// G10-05：结构残缺的缓存不许交给调用方，写失败也不能留下 tmp。
test('G10-05：derivecache 拒绝残缺结构并清理失败落盘的 tmp', async () => {
  const root = tempRoot()
  try {
    const cache = installDeriveCache(root)
    const file = join(root, DERIVE_CACHE_FILE)
    writeFileSync(file, JSON.stringify({
      fmt: DERIVE_CACHE_FORMAT, key: 'k', model: { day: 1, growthDays: 30, beliefs: '坏', beliefsHistory: [], facts: {} },
    }))
    assert.equal(cache.load('k'), null)
    // 目标文件位置被目录占住：改名必然失败，必须放弃且不残留 tmp。
    rmSync(file)
    mkdirSync(file)
    cache.save('k2', { day: 1, growthDays: 30, beliefs: [], beliefsHistory: [], facts: {} })
    await new Promise((r) => setTimeout(r, 120))
    const { readdirSync } = await import('node:fs')
    const all = readdirSync(root)
    assert.ok(!all.some((n) => n.endsWith('.tmp')), `不该残留 tmp：${all.join(', ')}`)
    assert.ok(all.includes(DERIVE_CACHE_FILE))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// G31-14：refs 必须能翻到真实事件。
test('G31-14：writeScene 拒绝不存在的事件编号', async () => {
  const root = tempRoot()
  try {
    await updateConfig({ scene: { enabled: true } }, root)
    const events = await appendEvent2({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    void events
    const r = await writeScene(root, {
      text: '午后的窗台上落着薄薄一层灰，一只空杯子摆得很端正，像是有人离开前特意放好的。',
      refs: ['ev_does_not_exist'],
    })
    assert.equal(r.ok, false)
    assert.match(r.note, /翻不到/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// G13-08：彻底断网时 lookBeforeWake 不联网。
test('G13-08：bili.enabled=false 时 lookBeforeWake 直接返回空', async () => {
  const config = { bili: { enabled: false }, browse: { enabled: true, perDay: 5 } }
  const r = await lookBeforeWake(tempRoot(), { beliefs: [] }, config, '2026-12-18', {}, () => {})
  assert.deepEqual(r, { text: '', intro: '', picks: [] })
})

// G31-08：说话关着时身份段不能再说「就在那一条下面说」。
test('G31-08：renderSelfDoc 在 speak=false 时不写评论入口', () => {
  const model = deriveSelf([], {})
  const on = renderSelfDoc(model, { budget: 8000, browse: true, canWatch: true, speak: true })
  const off = renderSelfDoc(model, { budget: 8000, browse: true, canWatch: true, speak: false })
  assert.ok(on.includes('在那一条下面说') || on.includes('WATCH_RULE'))
  assert.ok(!off.includes('在那一条下面说'))
  assert.ok(WATCH_RULE.includes('在那一条下面说'))
  assert.ok(!WATCH_RULE_NO_SPEAK.includes('在那一条下面说'))
})

// G13-07 / G13-09 / G01-10 / G01-11 的清理由源码约束守住：
// 这些是删死参数、调整副作用顺序或清理死变量，行为测试要么需要整台宿主。
test('G13-07/G13-09/G01-10/G01-11：死参数与副作用顺序的源码约束', () => {
  const obs = readFileSync(new URL('../lib/observe-home.js', import.meta.url), 'utf8')
  assert.ok(!obs.includes('searchParams.get(\'focus\')'), 'focus 是已弃用的死参数')
  assert.ok(!obs.includes('root, focus,'), '不该再往 wakeNow 传 focus')
  const sch = readFileSync(new URL('../lib/scheduler.js', import.meta.url), 'utf8')
  const start = sch.indexOf('async function wakeAttempt')
  const end = sch.indexOf('\nasync function ', start + 10)
  const body = sch.slice(start, end > start ? end : sch.length)
  const notify = body.indexOf('markNotified(root, deps.apptDue.id')
  const wakeMeta = body.indexOf('`wake:${dk}')
  assert.ok(notify > 0, 'wakeAttempt 里要有预约通知落盘')
  assert.ok(wakeMeta < 0 || notify < wakeMeta, 'markNotified 必须在 wake: meta 写盘之前')
  const idx = readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')
  assert.ok(idx.includes('forgetRegisteredTools()'), '卸载时要清工具名账本')
  assert.ok(!/\brestrictState\b/.test(idx), 'restrictState 死变量不该回来')
})

// G01-04：自检的 Node 下限必须和 package.json 的 engines.node 同一口径。
test('G01-04：自检最低 Node 版本与 engines.node 一致', () => {
  const selfcheck = readFileSync(new URL('../lib/selfcheck.js', import.meta.url), 'utf8')
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const want = Number(String(pkg.engines?.node ?? '').replace(/^\D+/, '').split('.')[0])
  const got = Number((selfcheck.match(/const MIN_NODE_MAJOR = (\d+)/) ?? [])[1])
  assert.ok(Number.isFinite(want) && want >= 20)
  assert.equal(got, want)
})
