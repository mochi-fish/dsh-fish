/**
 * webui-data.test.mjs —— 只读数据层 lib/webui/data.js 的冒烟测试
 *
 * 四件事：overview 的字段形状、事件列表的筛选/原文不动、config 递归脱敏、
 * 以及「数据目录不存在 / 空 / config 损坏」时不抛、不写盘（尤其不能被
 * store.readJson 把坏 config 改名）。
 *
 * 只跑这一个文件：
 *   node --test test/webui-data.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createData } from '../lib/webui/data.js'
import { resetEventsCache } from '../lib/store.js'

const DAY = 86_400_000
const iso = (ms) => new Date(ms).toISOString()

const NOW = Date.now()
const BASE = NOW - 3 * DAY
/** 事件原文必须原样返回：这条 > 80 字，任何截断都会被断言抓到。 */
const LONG_TEXT = '这一句要一字不差地留在事件流里，不能改写也不能截断。'.repeat(6)

const CONFIG = {
  growthDays: 45,
  window: ['21:00', '23:30'],
  diary: { enabled: true, visible: true },
  // 下面这些一律不许出现在 /api/config 里
  owner: { pronoun: '她', slotName: '老板' },
  bridge: { token: 'sk-very-secret-token', port: 7788, ownerIds: ['10001', '10002'], claim: true, dirs: ['D:/bridge'] },
  cloud: { password: 'hunter2', secret: 's3cr3t', apiKey: 'cloud-key', endpoint: 'https://cloud.example.test' },
  bili: { enabled: false, apiKey: 'bili-key' },
  avoid: { keywords: ['恐怖', '血腥'], minDuration: 90 },
  proactive: { enabled: true, maxPerDay: 3 },
}

/** 最小事件流：5 条她的事 + 1 条普通 meta + 1 条纯记账（noise）。 */
function eventLines() {
  return [
    { id: 'e1', v: 1, ts: iso(BASE), type: 'seed', text: '起点。', day: 1, stage: 1, source: 'system' },
    { id: 'e2', v: 1, ts: iso(BASE + 1000), type: 'utterance', text: '今天想把这件事想清楚。', day: 1, stage: 1, source: 'self' },
    { id: 'e3', v: 1, ts: iso(BASE + 2000), type: 'meta', text: `seen:${iso(BASE + 2000)}`, day: 1, stage: 1, source: 'system' },
    { id: 'e4', v: 1, ts: iso(BASE + 3000), type: 'meta', text: 'quiet:2026-01-01', day: 1, stage: 1, source: 'system' },
    { id: 'e5', v: 1, ts: iso(BASE + 4000), type: 'refusal', text: '这件事我不想做。', day: 1, stage: 1, source: 'self' },
    { id: 'e6', v: 1, ts: iso(BASE + 5000), type: 'utterance', text: LONG_TEXT, day: 1, stage: 1, source: 'self', flags: ['uncommitted'] },
    { id: 'e7', v: 1, ts: iso(BASE + 6000), type: 'heard', text: '他在群里说：晚上好。', day: 1, stage: 1, source: 'system', scene: 'group' },
  ]
}

async function makeRoot({ withEvents = true, config = CONFIG, diary = null } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'fish-webui-data-'))
  if (config !== null) {
    await writeFile(join(root, 'config.json'), typeof config === 'string' ? config : JSON.stringify(config, null, 2))
  }
  if (withEvents) {
    await writeFile(join(root, 'events.jsonl'), eventLines().map((l) => JSON.stringify(l)).join('\n') + '\n')
  }
  if (diary) {
    await mkdir(join(root, 'diary'), { recursive: true })
    for (const [date, text] of Object.entries(diary)) {
      await writeFile(join(root, 'diary', `${date}.md`), text)
    }
  }
  resetEventsCache()
  return root
}

async function cleanup(root) {
  await rm(root, { recursive: true, force: true }).catch(() => {})
}

test('overview：字段形状、计数口径、一次读盘后的派生块', async () => {
  const root = await makeRoot({ diary: { '2026-05-20': '今天写得不错。', '2026-05-19': '昨天也可以。' } })
  try {
    const data = createData(root, { version: '0.1.0-test', mode: 'ui' })
    const o = await data.overview()

    // meta
    assert.equal(o.meta.version, '0.1.0-test')
    assert.equal(o.meta.mode, 'ui')
    assert.equal(o.meta.root, root)
    assert.equal(o.meta.dataReady, true)
    assert.equal(o.meta.skippedLines, 0)
    assert.ok(Number.isFinite(Date.parse(o.meta.generatedAt)), 'generatedAt 要是可解析的时间')

    // identity
    assert.equal(typeof o.identity.name, 'string')
    assert.equal(typeof o.identity.day, 'number')
    assert.equal(o.identity.growthDays, 45)
    assert.equal(typeof o.identity.stage, 'number')
    assert.ok(o.identity.stage >= 1 && o.identity.stage <= 4)
    assert.equal(typeof o.identity.stageName, 'string')
    assert.ok(o.identity.stageName.length > 0)
    assert.equal(typeof o.identity.stagePeak, 'number')
    assert.equal(typeof o.identity.stageForced, 'boolean')
    assert.equal(typeof o.identity.beliefCount, 'number')
    assert.equal(typeof o.identity.stanceCount, 'number')
    assert.equal(typeof o.identity.solidCount, 'number')
    assert.equal(typeof o.identity.scarCount, 'number')
    assert.equal(typeof o.identity.absenceDays, 'number')
    assert.equal(o.identity.tension, null)

    // counts：total=她的事（非 meta），meta 单独算，noise 是纯记账
    assert.deepEqual(o.identity.counts, {
      utterance: 2, chat: 1, revise: 0, refusal: 1, reunion: 0,
      total: 5, all: 7, meta: 2, noise: 1,
    })

    // status：deriveStatus 原样
    assert.equal(typeof o.status.phase, 'string')
    assert.equal(typeof o.status.label, 'string')
    assert.deepEqual(Object.keys(o.status.today).sort(), ['browsed', 'chat', 'comments', 'dairies', 'idleWakes', 'said', 'wakes'].sort())

    // memory：和 fish /memory 同口径
    assert.equal(typeof o.memory.selfDoc.bytes, 'number')
    assert.equal(o.memory.selfDoc.budget, 3600)
    assert.equal(o.memory.events, 5)
    assert.equal(o.memory.eventsAll, 7)
    assert.equal(o.memory.diaries, 2)
    assert.equal(o.memory.diariesWritten, 2)
    assert.equal(typeof o.memory.sections.beliefsTotal, 'number')
    assert.equal(o.memory.sections.narrative, 0)
    assert.equal(typeof o.memory.session.turns, 'number')
    assert.equal(typeof o.memory.sleep.everyDays, 'number')

    // health：examine 原样
    assert.equal(o.health.ok, true)
    assert.equal(typeof o.health.events, 'number')

    // recent：倒序、纯记账不摆、scene 原样带出来、日记给最新一篇
    assert.equal(o.recent.events.length, 6, '7 条里 quiet 那条纯记账不摆')
    assert.equal(o.recent.events[0].id, 'e7')
    assert.equal(o.recent.events[0].type, 'heard')
    assert.equal(o.recent.events[0].scene, 'group')
    assert.equal(o.recent.events[0].ts, iso(BASE + 6000), 'ts 原样，不改成毫秒数')
    assert.equal(typeof o.recent.events[0].text, 'string')
    assert.deepEqual(o.recent.diary, { date: '2026-05-20', text: '今天写得不错。' })

    // works / home / paths
    assert.deepEqual(o.works, { count: 0, items: [] })
    assert.equal(o.home.dir, join(root, 'home'))
    assert.equal(o.home.selfDoc.exists, false)
    assert.equal(o.paths.root, root)
    assert.equal(o.paths.events, join(root, 'events.jsonl'))
    assert.equal(o.paths.diary, join(root, 'diary'))
    assert.equal(o.paths.home, join(root, 'home'))
    assert.equal(o.paths.log, join(root, 'logs', 'dsh-fish.log'))

    // state()：identity 那一块
    const s = await data.state()
    assert.deepEqual(s, o.identity)
  } finally {
    await cleanup(root)
  }
})

test('events：默认 80 条、倒序、筛选、原文一字不动', async () => {
  const root = await makeRoot()
  try {
    const data = createData(root, { version: '0.1.0-test' })
    const got = await data.events({})
    assert.equal(got.total, 5)
    assert.equal(got.all, 7)
    assert.equal(got.meta, 2)
    assert.equal(got.noise, 1)
    assert.equal(got.rows.length, 6, '只剔掉纯记账那条')
    assert.equal(got.rows[0].id, 'e7', '最新的一条在最前')
    assert.equal(got.rows[got.rows.length - 1].id, 'e1')
    assert.ok(!got.rows.some((r) => r.id === 'e4'), 'quiet: 不摆出来')

    const long = got.rows.find((r) => r.id === 'e6')
    assert.equal(long.text, LONG_TEXT, '这句话必须原样返回')
    assert.ok(long.text.length > 80, '不能被截断')

    assert.equal((await data.events({ limit: 2 })).rows.length, 2)
    assert.equal((await data.events({ limit: '2' })).rows.length, 2, '路由层传进来的是字符串')
    assert.equal((await data.events({ type: 'meta' })).rows.length, 1)
    assert.equal((await data.events({ type: 'meta' })).rows[0].id, 'e3')
    const byQ = await data.events({ q: '不想做' })
    assert.equal(byQ.rows.length, 1)
    assert.equal(byQ.rows[0].id, 'e5')
    assert.equal((await data.events({ q: '根本没有这个词' })).rows.length, 0)
    assert.equal((await data.events({ days: 1 })).rows.length, 0, '三天前的事件不在最近一天里')
    assert.equal((await data.events({ days: 7 })).rows.length, 6)
    assert.equal((await data.events({ days: null, limit: null, type: null, q: null })).rows.length, 6, 'null 参数等于没传')
  } finally {
    await cleanup(root)
  }
})

test('diary：两种形态 + 不可见时不给内容', async () => {
  const root = await makeRoot({ diary: { '2026-05-20': '今天写得不错。', '2026-05-19': '昨天也可以。' } })
  try {
    const data = createData(root, { version: '0.1.0-test' })
    const list = await data.diary()
    assert.equal(list.enabled, true)
    assert.equal(list.visible, true)
    assert.deepEqual(list.dates, ['2026-05-20', '2026-05-19'])
    assert.equal(list.items.length, 1, '列表只展开最新一篇')
    assert.deepEqual(list.items[0], { date: '2026-05-20', text: '今天写得不错。' })

    const one = await data.diary('2026-05-19')
    assert.equal(one.date, '2026-05-19')
    assert.equal(one.text, '昨天也可以。')

    const missing = await data.diary('2026-05-18')
    assert.equal(missing.text, null)
    assert.equal(typeof missing.error, 'string')

    const bad = await data.diary('随便写的')
    assert.equal(bad.text, null, '格式不对也不抛')

    assert.equal((await data.overview()).recent.diary.date, '2026-05-20')
  } finally {
    await cleanup(root)
  }

  const hidden = await makeRoot({
    config: { diary: { enabled: true, visible: false } },
    diary: { '2026-05-20': '这篇不给看。' },
  })
  try {
    const data = createData(hidden, { version: '0.1.0-test' })
    const list = await data.diary()
    assert.equal(list.visible, false)
    assert.deepEqual(list.items, [])
    assert.deepEqual(list.lockedDates, ['2026-05-20'])
    assert.equal((await data.overview()).recent.diary, null, '关掉可见就不许从总览漏出去')
    const s = await data.search('不给看')
    assert.deepEqual(s.diary, [], '搜索也不许漏')
  } finally {
    await cleanup(hidden)
  }
})

test('config：仅投影环境白名单，不下发身份、凭据或未知地址', async () => {
  const root = await makeRoot()
  try {
    const data = createData(root, { version: '0.1.0-test' })
    const got = await data.config()
    assert.equal(got.broken, false)
    assert.equal(got.fresh, false)

    const c = got.config
    assert.equal(c.growthDays, 45)
    assert.deepEqual(c.window, ['21:00', '23:30'])
    assert.deepEqual(c.avoid.keywords, ['恐怖', '血腥'], 'avoid.keywords 是环境参数，不许被 key 规则误伤')
    assert.equal(c.avoid.minDuration, 90)
    assert.equal(c.bili.enabled, false)
    assert.equal(c.proactive.maxPerDay, 3)
    assert.equal(c.diary.visible, true)

    assert.equal(c.owner, undefined, 'owner 整组不给')
    assert.equal(c.bridge.token, undefined)
    assert.equal(c.bridge.ownerIds, undefined)
    assert.equal(c.bridge.port, 7788, '端口是环境参数，留着')
    assert.equal(c.bridge.claim, true)
    assert.deepEqual(c.bridge.dirs, ['D:/bridge'])
    assert.equal(c.cloud.password, undefined)
    assert.equal(c.cloud.secret, undefined)
    assert.equal(c.cloud.apiKey, undefined)
    assert.equal(c.cloud.endpoint, undefined, '不下发白名单以外的地址，避免 URL 内嵌凭据泄露')
    assert.equal(c.bili.apiKey, undefined)

    const text = JSON.stringify(c)
    for (const leak of ['sk-very-secret-token', 'hunter2', 's3cr3t', 'cloud-key', 'bili-key', '10001', '10002', '老板']) {
      assert.ok(!text.includes(leak), `配置里漏了 ${leak}`)
    }
  } finally {
    await cleanup(root)
  }
})

test('损坏的 home 与作品索引保持原字节，不生成修复副本', async () => {
  const root = await makeRoot()
  try {
    const files = ['home.json', 'works.json']
    for (const file of files) await writeFile(join(root, file), '{broken')
    const before = (await readdir(root)).sort()
    const data = createData(root)
    await data.overview()
    await data.home()
    await data.works()
    await data.search('想')
    assert.deepEqual((await readdir(root)).sort(), before)
    for (const file of files) assert.equal(await readFile(join(root, file), 'utf8'), '{broken')
  } finally { await cleanup(root) }
})

test('空目录 / 不存在的目录：返回空结构，不抛', async () => {
  const empty = await mkdtemp(join(tmpdir(), 'fish-webui-empty-'))
  const missing = join(empty, 'not-there')
  try {
    for (const root of [empty, missing]) {
      const data = createData(root, { version: '0.1.0-test' })
      const o = await data.overview()
      assert.equal(o.meta.dataReady, false)
      assert.equal(o.meta.root, root)
      assert.equal(o.identity.counts.all, 0)
      assert.equal(o.identity.counts.total, 0)
      assert.deepEqual(o.recent.events, [])
      assert.equal(o.recent.diary, null)
      assert.deepEqual(o.works, { count: 0, items: [] })
      assert.equal(o.paths.root, root)
      assert.equal(o.health.ok, true)

      const ev = await data.events({})
      assert.deepEqual({ total: ev.total, all: ev.all, rows: ev.rows }, { total: 0, all: 0, rows: [] })

      assert.deepEqual(await data.beliefs(), { active: [], refuted: [], refusals: [], selfmod: [] })
      assert.equal((await data.memory()).events, 0)
      assert.equal((await data.home()).wsId, '')
      assert.deepEqual(await data.search('随便'), { q: '随便', events: [], beliefs: [], diary: [], works: [] })
      assert.equal(await data.avatar(), null)
      const d = await data.diary()
      assert.equal(d.items.length, 0)
    }
  } finally {
    await cleanup(empty)
  }
})

test('config 损坏：dataReady=false、broken=true，且绝不改动文件', async () => {
  const badText = '{ "growthDays": 30, oops'
  const root = await makeRoot({ config: badText })
  try {
    const data = createData(root, { version: '0.1.0-test' })
    const o = await data.overview()
    assert.equal(o.meta.dataReady, false)
    assert.equal(o.identity.counts.all, 7, '事件还是读得到的，只是不许当成就绪')

    const got = await data.config()
    assert.equal(got.broken, true)
    assert.equal(got.config.growthDays, 30, '坏了就退回默认值')

    // 关键：store.readJson 会把坏 config 改名成 .corrupt.<时间戳>，那是写操作。
    assert.equal(await readFile(join(root, 'config.json'), 'utf8'), badText, '坏文件要原样留着')
    const names = await readdir(root)
    assert.ok(!names.some((n) => n.includes('.corrupt.')), '不许生成 .corrupt 副本')
  } finally {
    await cleanup(root)
  }
})

test('全程只读：调完所有接口，数据目录一个字节都没变', async () => {
  const root = await makeRoot({ diary: { '2026-05-20': '今天写得不错。' } })
  try {
    const before = await readdir(root)
    const eventsBefore = await readFile(join(root, 'events.jsonl'), 'utf8')
    const configBefore = await readFile(join(root, 'config.json'), 'utf8')
    const statBefore = await stat(join(root, 'events.jsonl'))

    const data = createData(root, { version: '0.1.0-test' })
    await data.overview()
    await data.state()
    await data.events({ days: 30, limit: 10, type: 'utterance', q: '想' })
    await data.diary()
    await data.diary('2026-05-20')
    await data.beliefs()
    await data.memory()
    await data.health()
    await data.works(5)
    await data.home()
    await data.config()
    await data.search('想')
    await data.avatar()

    assert.deepEqual(await readdir(root), before)
    assert.equal(await readFile(join(root, 'events.jsonl'), 'utf8'), eventsBefore)
    assert.equal(await readFile(join(root, 'config.json'), 'utf8'), configBefore)
    const statAfter = await stat(join(root, 'events.jsonl'))
    assert.equal(statAfter.size, statBefore.size)
    assert.equal(statAfter.mtimeMs, statBefore.mtimeMs, 'events.jsonl 没被动过')
  } finally {
    await cleanup(root)
  }
})

test('搜索：事件/判断/日记/作品各最多 20 条', async () => {
  const root = await makeRoot({ diary: { '2026-05-20': '今天想把这件事想清楚。' } })
  try {
    const data = createData(root, { version: '0.1.0-test' })
    const got = await data.search('想')
    assert.equal(got.q, '想')
    assert.equal(got.events.length, 2, 'e2「想清楚」与 e5「不想做」；e6 的长句里没有这个字')
    assert.ok(got.events.every((e) => e.text.includes('想')))
    assert.equal(got.diary.length, 1)
    assert.equal(got.diary[0].date, '2026-05-20')
    // 「今天想把这件事想清楚。」会被派生当成一条判断；它含这个词，所以搜得到。
    assert.deepEqual(got.beliefs.map((b) => b.text), ['今天想把这件事想清楚。'])
    assert.deepEqual(got.works, [])

    const none = await data.search('没有这样的词')
    assert.deepEqual(none, { q: '没有这样的词', events: [], beliefs: [], diary: [], works: [] })
    assert.deepEqual(await data.search(''), { q: '', events: [], beliefs: [], diary: [], works: [] })
  } finally {
    await cleanup(root)
  }
})

test('avatar：没有就 null，有就给文件路径', async () => {
  const root = await makeRoot()
  try {
    const data = createData(root, { version: '0.1.0-test' })
    assert.equal(await data.avatar(), null)
    await writeFile(join(root, 'avatar.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const got = await data.avatar()
    assert.ok(got && got.file, '有头像时要给 { file }')
    assert.equal(got.file, join(root, 'avatar.png'))
  } finally {
    await cleanup(root)
  }
})

test('性能：1 万条事件（九成是记账）冷启动可接受、30 秒缓存命中 < 1.5s', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-webui-perf-'))
  try {
    await writeFile(join(root, 'config.json'), JSON.stringify(CONFIG))
    const lines = []
    for (let i = 0; i < 10_000; i += 1) {
      // 真实账本约九成是 meta（见 lib/meta.js：443 行里 400 行是记账），
      // 派生成本主要来自她说过的话两两比相似度，所以按这个比例量，不拿一半一半当基准。
      const isMeta = i % 10 !== 0
      lines.push(JSON.stringify({
        id: `p${i}`, v: 1, ts: iso(BASE + i * 1000),
        type: isMeta ? 'meta' : 'utterance',
        text: isMeta ? `seen:${iso(BASE + i * 1000)}` : `第 ${i} 句话，长度差不多就这样。`,
        day: 1, stage: 1, source: isMeta ? 'system' : 'self',
      }))
    }
    await writeFile(join(root, 'events.jsonl'), lines.join('\n') + '\n')
    resetEventsCache()

    const data = createData(root, { version: '0.1.0-test' })
    const t0 = Date.now()
    const cold = await data.overview()
    const coldMs = Date.now() - t0
    assert.equal(cold.identity.counts.all, 10_000)
    assert.equal(cold.meta.dataReady, true)
    assert.equal(cold.identity.counts.utterance, 1_000)
    // 冷启动要真读 1 万行 + 派生一次；这台机器上约 2–3s，给 8s 上限只挡「退化成分钟级」。
    assert.ok(coldMs < 8000, `冷启动 ${coldMs}ms，超出 8s`)

    // 同一份账本、30 秒内再问一次：命中派生缓存，这一次才该是 < 1.5s 的那种请求。
    const t1 = Date.now()
    const warm = await data.overview()
    const warmMs = Date.now() - t1
    assert.equal(warm.identity.counts.all, 10_000)
    assert.ok(warmMs < 1500, `命中缓存仍然用了 ${warmMs}ms`)
    console.log(`[perf] 1 万条（10% 是她的话）overview cold=${coldMs}ms warm=${warmMs}ms`)
  } finally {
    await cleanup(root)
  }
})
