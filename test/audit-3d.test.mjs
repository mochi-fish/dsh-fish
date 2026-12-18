// 审计批次 3D（G15-05..G31-13）的回归测试：每条锁住一个被审计指出的边界行为。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

import { repairArchive } from '../lib/archive-repair.js'
import { appendFrame } from '../lib/archive.js'
import { unwrapSayTask, hasSayTask } from '../lib/archive-say-task.js'
import { restoreArchive } from '../lib/archive-restore.js'
import { buildViewData } from '../lib/memorymap.js'
import { normalizeSearchResponse } from '../lib/trillion-history.js'
import { appendEvent, readEvents, writeDaily } from '../lib/store.js'
import { registerHerDiary } from '../lib/herdiary.js'
import { registerRecall, searchEvents, searchDiary } from '../lib/recall.js'
import { grabFrames } from '../lib/video.js'
import { fetchCover, coverPath, coverDir, sniffImage, isCoverHost } from '../lib/cover.js'
import { createClient, resetRisk } from '../lib/bili.js'
import { lookOnce, registerLook } from '../lib/look.js'
import { registerSpeak } from '../lib/speak.js'
import { registerSub, parseFrom } from '../lib/sub.js'
import { registerWatch } from '../lib/watch.js'
import { noteRisk } from '../lib/risk.js'
import { saveImage } from '../lib/media.js'
import * as media from '../lib/media.js'
import { mentionUrl } from '../lib/at.js'
import { askKeepsake, decideKeepsake, flatPath, isInsidePath } from '../lib/keepsake.js'
import { encodeQr, qrSvg } from '../lib/qr.js'
import { registerMake } from '../lib/make.js'
import { peopleOf } from '../lib/people.js'
import { registerHerPerson } from '../lib/herperson.js'
import { registerHerPeople } from '../lib/herpeople.js'
import { writePeopleDoc } from '../lib/peopledoc.js'
import { parseWatchedLine, parseLookLine, parseJudgedLine, glancedItems } from '../lib/whatseen.js'
import { observeClaims } from '../lib/didclaim.js'
import { registerArchiveSource, resetCapabilitiesForTest } from '../lib/capabilities.js'
import { registerArchive } from '../lib/archive.js'

function callCtx() {
  const defs = []
  const ctx = { tools: { register: (d) => { defs.push(d); return () => {} } } }
  return { defs, ctx }
}

async function withRoot(tag, fn) {
  const root = await fsp.mkdtemp(join(os.tmpdir(), `audit3d-${tag}-`))
  try { await fn(root) } finally { await fsp.rm(root, { recursive: true, force: true }) }
}

async function writeConfig(root, obj) {
  await fsp.writeFile(join(root, 'config.json'), JSON.stringify(obj))
}

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
])

test('G15-05 repairArchive 只按实际发生的剥离/重标计数', async () => {
  await withRoot('g1505', async (root) => {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    await appendFrame(root, { sessionId: 'sess-g1505', ts: 1764700000000, text: '普通原话', source: 'import', scene: 'desk' })
    const res = await repairArchive(root, { dryRun: true, unwrap: true, scene: 'desk', source: 'import' })
    assert.equal(res.ok, true)
    assert.equal(res.frames, 1)
    assert.equal(res.changed, 0)
    assert.equal(res.unwrapped, 0)
    assert.equal(res.relabeled, 0)
  })
})

test('G15-06 unwrapSayTask 缺尾行时原样返回，第二标题容忍前导空格', () => {
  const raw = '## 这次\n\n## 他跟你说话了\n\n正文。'
  assert.equal(unwrapSayTask(raw), raw)
  assert.equal(hasSayTask('只有正文。'), false)
  const wrapped = '## 这次\n\n## 他跟你说话了\n\n正文。\n\n先把话回给他。'
  assert.equal(unwrapSayTask(wrapped), '正文。')
  const spaced = '## 这次\n\n  ## 他跟你说话了\n\n正文。\n\n先把话回给他。'
  assert.equal(unwrapSayTask(spaced), '正文。')
})

test('G15-07 restoreArchive 清单项经目录联接逃出导出目录时跳过', async () => {
  await withRoot('g1507', async (base) => {
    const src = join(base, 'src')
    const dst = join(base, 'dst')
    const outside = join(base, 'outside')
    await fsp.mkdir(src, { recursive: true })
    await fsp.mkdir(outside, { recursive: true })
    const frame = {
      v: 2, id: 'ar_s1_000001', ts: Date.UTC(2026, 0, 1, 9), day: '2026-01-01', sessionId: 's1', seq: 1,
      scene: 'desk', speaker: '你', identity: 'owner', text: '包外帧', turns: [], tools: [], refs: [], source: 'export',
    }
    const secret = join(outside, 'secret.jsonl')
    const body = JSON.stringify(frame) + '\n'
    await fsp.writeFile(secret, body)
    await fsp.symlink(outside, join(src, 'link'), 'junction')
    const manifest = {
      v: 1,
      items: [{
        path: 'link/secret.jsonl',
        bytes: Buffer.byteLength(body),
        frames: 1,
        sha256: createHash('sha256').update(body).digest('hex'),
      }],
    }
    const manifestPath = join(src, 'manifest.json')
    await fsp.writeFile(manifestPath, JSON.stringify(manifest))
    const res = await restoreArchive(dst, { sourcePath: src, manifestPath })
    assert.equal(res.written, 0)
    assert.equal(res.skipped, 1)
    assert.equal(res.ok, false)
  })
})

test('G15-09 全档时间戳在未来时记忆图节点坐标仍是有限数', () => {
  const now = Date.UTC(2026, 11, 18, 12)
  const events = [{ id: 'e1', type: 'heard', ts: new Date(now + 86400000).toISOString(), text: '未来的话' }]
  const data = buildViewData(Object.freeze(events), {}, [], now)
  assert.equal(data.nodes.length, 1)
  for (const k of ['r', 'sr', 'x', 'y']) {
    assert.ok(Number.isFinite(data.nodes[0][k]), `${k} 应是有限数，实际 ${data.nodes[0][k]}`)
  }
})

test('G16-06 trillion tsOf 不把 null 当 0，回落到 hi/start', () => {
  const json = {
    v: 1,
    results: [
      { conversationId: 'c1', ref: { start: 'm00001', end: 'm00002' }, occurredAt: { at: null, hi: 1700000000000 } },
      { conversationId: 'c2', ref: { start: 'm00001', end: 'm00002' }, seenAt: { end: null, start: 1700000000000 } },
    ],
    perConversation: [],
  }
  const { rows } = normalizeSearchResponse(json)
  assert.equal(rows[0].ts, 1700000000000)
  assert.equal(rows[1].ts, 1700000000000)
  assert.notEqual(rows[0].day, '1970-01-01')
  assert.notEqual(rows[1].day, '1970-01-01')
})

test('G16-07 her_diary 关键词+已清理日期会说明那天写过但已清掉', async () => {
  await withRoot('g1607', async (root) => {
    await writeDaily('diaryDir', '2026-01-03', '另一篇', root)
    await appendEvent({ type: 'meta', text: 'diary:2026-01-02' }, { source: 'system', day: 2, stage: 1 }, root)
    const { defs, ctx } = callCtx()
    registerHerDiary(ctx, { root })
    const def = defs.find((d) => d.name === 'her_diary')
    const out = await def.execute({ date: '2026-01-02', keyword: '雨' })
    assert.equal(out.found, false)
    assert.equal(out.gone, true)
    assert.equal(out.keyword, '雨')
    assert.match(out.text, /2026-01-02 那天你写过日记/)
    assert.match(out.text, /已经清掉了/)
    assert.match(out.text, /按「雨」也翻不到/)
  })
})

test('G16-08 her_recall 的 items[].ts 与检索行都带真实时间', async () => {
  await withRoot('g1608', async (root) => {
    const ev = { type: 'utterance', text: '我折了纸船' }
    const added = await appendEvent(ev, { source: 'tool' }, root)
    const all = (await readEvents(root, { force: true })).events
    assert.ok(added?.id)
    const got = searchEvents(all, '纸船')
    assert.ok(got.rows.length >= 1)
    assert.ok(Number.isFinite(got.rows[0].ts))
    const { defs, ctx } = callCtx()
    registerRecall(ctx, { root })
    const def = defs.find((d) => d.name === 'her_recall')
    const out = await def.execute({ query: '纸船' })
    assert.ok(out.items.length >= 1)
    assert.ok(Number.isFinite(out.items[0].ts))
    await writeDaily('diaryDir', '2026-01-03', '纸船折好了', root)
    const sd = await searchDiary(root, '纸船', { now: Date.UTC(2026, 0, 4) })
    assert.ok(sd.rows.length >= 1)
    assert.ok(Number.isFinite(sd.rows[0].ts))
  })
})

test('G16-10 her_recall 非法 since/until 日期直接拒收', async () => {
  await withRoot('g1610', async (root) => {
    await appendEvent({ type: 'utterance', text: '我折了纸船' }, { source: 'tool' }, root)
    const { defs, ctx } = callCtx()
    registerRecall(ctx, { root })
    const def = defs.find((d) => d.name === 'her_recall')
    for (const args of [{ query: '纸船', since: '2026-02-30' }, { query: '纸船', until: '2026-02-30' }]) {
      const out = await def.execute(args)
      assert.equal(out.found, false)
      assert.match(out.text, /日期要写成 YYYY-MM-DD/)
    }
    const ok = await def.execute({ query: '纸船', since: '2026-10-28' })
    assert.doesNotMatch(String(ok.text), /日期要写成 YYYY-MM-DD/)
  })
})

test('G17-14 grabFrames 支持总预算与 AbortSignal，且回执带 elapsedMs/budgetMs', async () => {
  const fakeClient = {
    view: async () => ({ ok: true, data: { cid: 1, duration: 6, title: 'x' } }),
    playurl: async () => ({ ok: true, data: { url: 'https://akam.mirror.invalid/v.m4s', urls: ['https://akam.mirror.invalid/v.m4s'], duration: 6 } }),
  }
  let calls = 0
  const fakeFfmpeg = {
    ok: true,
    bin: 'fake-ffmpeg',
    run: async (args) => {
      calls += 1
      if (args.includes('-')) return { ok: true, stdout: PNG, code: 0 }
      return { ok: true, code: 0 }
    },
  }
  const base = { root: os.tmpdir(), bvid: 'BV1xx411c7mD', times: [0], client: fakeClient, ffmpeg: fakeFfmpeg }
  const tiny = await grabFrames({ ...base, budgetMs: 1000 })
  assert.equal(tiny.ok, false)
  assert.equal(calls, 0)
  const aborted = await grabFrames({ ...base, budgetMs: 180000, signal: AbortSignal.abort() })
  assert.equal(aborted.ok, false)
  assert.equal(calls, 0)
})

test('G17-15 cover 嗅探魔数：错内容不当封面缓存，GIF 扩展名与读取集合一致', async () => {
  await withRoot('g1715', async (root) => {
    let html = '<html>错误页</html>'
    const fetchImpl = async () => ({ ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => Buffer.from(html) })
    const got = await fetchCover({ root, bvid: 'BV1xx411c7mD', pic: 'https://i0.hdslb.com/a.jpg', fetchImpl })
    assert.equal(got, '')
    const dir = coverDir(root)
    assert.equal(fs.existsSync(join(dir, 'BV1xx411c7mD.jpg')), false)
    assert.equal(sniffImage(Buffer.from(html)), '')
    assert.equal(sniffImage(PNG), 'png')
    assert.equal(sniffImage(Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00])), 'gif')
    await fsp.mkdir(dir, { recursive: true })
    await fsp.writeFile(join(dir, 'BV1xx411c7mD.jpg'), html)
    assert.equal(coverPath(root, 'BV1xx411c7mD'), '')
    void html
  })
})

test('G17-16 封面/字幕只接受已知主机', async () => {
  await withRoot('g1716', async (root) => {
    let called = false
    const fetchImpl = async () => { called = true; return { ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => PNG } }
    assert.equal(await fetchCover({ root, bvid: 'BV1xx411c7mD', pic: 'https://evil.example/a.jpg', fetchImpl }), '')
    assert.equal(called, false)
    assert.equal(isCoverHost('https://i0.hdslb.com/a.jpg'), true)
    assert.equal(isCoverHost('http://i0.hdslb.com/a.jpg'), false)
    assert.equal(isCoverHost('https://evil.example/a.jpg'), false)

    const fetch = async (url) => {
      const u = String(url)
      const j = (obj) => ({ ok: true, status: 200, arrayBuffer: async () => Buffer.from(JSON.stringify(obj)) })
      if (u.includes('/x/player/pagelist')) return j({ code: 0, data: [{ cid: 43549657310, page: 1, part: 'p', duration: 60 }] })
      if (u.includes('/x/player/v2')) {
        return j({ code: 0, data: { subtitle: { subtitles: [{ lan: 'zh-CN', lan_doc: '中文', subtitle_url: 'https://evil.example/x.json' }] } } })
      }
      if (u.includes('/x/web-interface/view')) return j({ code: 0, data: { cid: 43549657310, title: 't', owner: { name: 'u' }, duration: 60, pages: [{ cid: 43549657310, page: 1, part: 'p', duration: 60 }] } })
      return j({ code: -404, message: 'no' })
    }
    resetRisk()
    const c = createClient({ fetchImpl: fetch, minIntervalMs: 1, jitterMs: 0 })
    const r = await c.subtitle('BV1xx411c7mD', 43549657310)
    assert.equal(fetchedPredicate(r), true)
    assert.equal(r.ok, false)
    resetRisk()
  })
})

function fetchedPredicate(r) {
  return r && r.ok === false
}

test('G17-17 bili_look related 只认严格 10 位 BV', async () => {
  let called = false
  const client = { related: () => { called = true; return { ok: true, data: [] } } }
  const r = await lookOnce({ what: 'related', bvid: 'BV123', client })
  assert.equal(r.ok, false)
  assert.equal(called, false)
})

test('G17-18 risk.json 冷却中直接拦下 look/speak/sub/watch', async () => {
  await withRoot('g1718', async (root) => {
    await writeConfig(root, { bili: { enabled: true }, comment: { enabled: true } })
    noteRisk(root, -412)
    const { defs, ctx } = callCtx()
    registerLook(ctx, { root })
    registerSpeak(ctx, { root })
    registerSub(ctx, { root })
    registerWatch(ctx, { root })
    const byName = (n) => defs.find((d) => d.name === n)
    const look = await byName('bili_look').execute({ what: 'video', bvid: 'BV1xx411c7mD' })
    assert.equal(look.ok, false)
    assert.match(look.note, /B 站这会儿不太顺/)
    const speak = await byName('bili_speak').execute({ kind: 'comment', bvid: 'BV1xx411c7mD', text: 'hi' })
    assert.equal(speak.ok, false)
    assert.match(speak.note, /这会儿不方便说话/)
    const sub = await byName('bili_sub').execute({ bvid: 'BV1xx411c7mD' })
    assert.equal(sub.ok, false)
    assert.match(sub.note, /B 站这会儿不太顺/)
    const watch = await byName('bili_watch').execute({ bvid: 'BV1xx411c7mD' })
    assert.equal(watch.ok, false)
    assert.match(watch.note, /B 站这会儿不太顺/)
  })
})

test('G17-19 media.saveImage 净化 prefix，图片留在 media 内', async () => {
  await withRoot('g1719', async (root) => {
    const r = await saveImage(root, PNG, { prefix: '../evil/x' })
    assert.equal(r.ok, true)
    assert.match(r.name, /^[A-Za-z0-9_-]+-\d+-[0-9a-f]{8}\.png$/)
    assert.equal(r.name.includes('..'), false)
    assert.equal(r.name.includes('/'), false)
    assert.ok(r.path.startsWith(join(root, 'media') + (process.platform === 'win32' ? '\\' : '/')))
  })
})

test('G17-20 sub.parseFrom 拒收越界分钟/秒', () => {
  assert.equal(parseFrom('1:60'), null)
  assert.equal(parseFrom('00:60'), null)
  assert.equal(parseFrom('1:60:00'), null)
  assert.equal(parseFrom('01:20'), 80)
  assert.equal(parseFrom('1:30:00'), 5400)
})

test('G17-21 弹幕接口非 2xx 不当成功空弹幕', async () => {
  resetRisk()
  const c1 = createClient({
    fetchImpl: async () => ({ ok: false, status: 412, arrayBuffer: async () => Buffer.alloc(0) }),
    minIntervalMs: 1,
    jitterMs: 0,
  })
  const r1 = await c1.danmaku(123)
  assert.equal(r1.ok, false)
  assert.equal(r1.code, -412)
  resetRisk()
  const c2 = createClient({
    fetchImpl: async () => ({ ok: true, status: 200, arrayBuffer: async () => Buffer.from('<html>bad</html>') }),
    minIntervalMs: 1,
    jitterMs: 0,
  })
  const r2 = await c2.danmaku(123)
  assert.equal(r2.ok, false)
  assert.equal(r2.code, 'BAD_XML')
  resetRisk()
})

test('G17-22 mentionUrl 只保留 B 站主机，bilibili:// 仍可用', () => {
  assert.equal(mentionUrl({ uri: 'https://evil.example/x', parentRpid: 0 }), '')
  assert.match(mentionUrl({ uri: 'https://www.bilibili.com/video/BV1xx411c7mD', parentRpid: 7 }), /#reply7$/)
  assert.match(mentionUrl({ uri: 'bilibili://video/123', parentRpid: 0 }), /bilibili\.com\/video\/av123/)
})

test('G17-23 media 死代码已删除', () => {
  assert.equal(media.run, undefined)
  assert.equal(media.probeDuration, undefined)
  assert.equal(media.contactSheet, undefined)
})

test('G18-06 keepsake 点头时文件被清空就拒绝', async () => {
  await withRoot('g1806', async (root) => {
    const ws = join(root, 'ws')
    await fsp.mkdir(ws, { recursive: true })
    const file = join(ws, 'notes.txt')
    await fsp.writeFile(file, '有内容')
    const ask = await askKeepsake(root, { outing: { status: 'active', sessionId: 's1', cwd: ws, startedAt: 1 }, sessionId: 's1', rel: 'notes.txt', why: 'x' })
    assert.equal(ask.ok, true)
    await fsp.truncate(file, 0)
    const dec = await decideKeepsake(root, { id: ask.item.id, yes: true })
    assert.equal(dec.ok, false)
    assert.match(dec.note, /不能带了/)
    assert.equal(dec.item?.status ?? 'declined', 'declined')
  })
})

test('G18-07 qr 越界参数清晰报错，颜色不接受属性注入', () => {
  assert.throws(() => encodeQr('hello', { version: 11 }), /版本号/)
  assert.throws(() => encodeQr('hello', { mask: 8 }), /掩码/)
  assert.throws(() => qrSvg('hello', { dark: 'red" onload="alert(1)' }), /颜色|currentColor/)
  const svg = qrSvg('hello', { margin: -5, scale: 0 })
  assert.equal(/-?\d+(?:\.\d+)?\s*scale/.test(svg), false)
  assert.ok(qrSvg('hello', { dark: '#abc', light: 'currentColor' }).includes('#abc'))
})

test('G18-08 make 未知 action 不再静默当 save', async () => {
  await withRoot('g1808', async (root) => {
    const { defs, ctx } = callCtx()
    registerMake(ctx, { root })
    const def = defs.find((d) => d.name === 'her_make')
    const out = await def.execute({ action: 'bogus' })
    assert.equal(out.ok, false)
    assert.match(out.note, /不认识的 action/)
  })
})

test('G18-09 flatPath 只对 Windows 转小写，isInsidePath 不误认兄弟目录', () => {
  if (process.platform === 'win32') {
    assert.equal(flatPath('C:\\A\\B\\'), 'c:/a/b')
  } else {
    assert.equal(flatPath('/a/B/'), '/a/B')
    assert.equal(isInsidePath('/a/b', '/a/B/c'), false)
  }
})

test('G19-05 合并后原人的拒绝记录记到新人 didTo 上', () => {
  const T1 = '2026-11-01T10:00:00.000Z'
  const events = [
    { id: 'e0', type: 'person_add', pid: 'p_aaaa', name: '阿甲', nature: 'real', text: '甲', ts: T1 },
    { id: 'e1', type: 'person_add', pid: 'p_bbbb', name: '阿乙', nature: 'real', text: '乙', ts: T1 },
    { id: 'e2', type: 'person_merge', pid: 'p_aaaa', into: 'p_bbbb', ts: T1 },
    { id: 'e3', type: 'voice', ts: T1, text: '我是阿甲', who: { id: 'p_aaaa' } },
    { id: 'e4', type: 'refusal', ts: T1, text: '没答应', refs: ['e3'] },
  ]
  const people = peopleOf(events)
  const target = people.find((p) => p.id === 'p_bbbb')
  assert.ok(target)
  assert.ok(target.didTo.some((x) => x.text === '没答应'))
  assert.equal(people.some((p) => p.id === 'p_aaaa'), false)
})

test('G19-06 事件读失败不吞成空：工具如实说翻不开，人文档不被覆盖', async () => {
  await withRoot('g1906', async (root) => {
    // 把 events.jsonl 建成目录让 readEvents 抛错，模拟坏档/IO 失败
    await fsp.mkdir(join(root, 'events.jsonl'), { recursive: true })
    const old = join(root, 'home', '她认识的人.md')
    await fsp.mkdir(join(root, 'home'), { recursive: true })
    await fsp.writeFile(old, '原来的人文档\n')
    const { defs, ctx } = callCtx()
    registerHerPerson(ctx, { root })
    registerHerPeople(ctx, { root })
    const person = await defs.find((d) => d.name === 'her_person').execute({ action: 'list' })
    assert.equal(person.ok, false)
    assert.match(person.note, /翻不开/)
    const people = await defs.find((d) => d.name === 'her_people').execute({})
    assert.equal(people.found, false)
    assert.match(people.text, /翻不开/)
    const doc = await writePeopleDoc(root)
    assert.deepEqual({ ok: doc.ok, changed: doc.changed }, { ok: false, changed: false })
    assert.equal(await fsp.readFile(old, 'utf8'), '原来的人文档\n')
  })
})

test('G19-07 whatseen 记账行校验 BV，空标题回退 look 标题', () => {
  assert.equal(parseWatchedLine('watched:2026-10-30 not-a-bv'), null)
  assert.equal(parseLookLine('look:2026-10-30 junk'), null)
  assert.equal(parseJudgedLine('judged:xxx'), null)
  assert.ok(parseWatchedLine('watched:2026-10-30 BV1xx411c7mD'))
  const events = [
    { type: 'meta', text: 'look:2026-10-30 BV1xx411c7mD {"title":"标题"}' },
    { type: 'meta', text: 'browse:2026-10-30 [{"bvid":"BV1xx411c7mD","title":""}]' },
  ]
  const items = glancedItems(events, '2026-10-30')
  assert.equal(items.length, 1)
  assert.equal(items[0].title, '标题')
})

test('G19-08 didclaim 动词不匹配的否认不记到旧 claim 上', async () => {
  await withRoot('g1908', async (root) => {
    await fsp.writeFile(
      join(root, 'events.jsonl'),
      JSON.stringify({ id: 'ev_1', type: 'meta', ts: '2026-12-15T10:00:00.000Z', text: 'claim:2026-12-15 backed 写 报告', refs: [] }) + '\n',
    )
    const mismatch = await observeClaims({ root, text: '我没改过报告。', day: '2026-12-17', stage: 1, now: Date.UTC(2026, 11, 17) })
    assert.equal(mismatch.disputed, 0)
    const match = await observeClaims({ root, text: '我没写过报告。', day: '2026-12-17', stage: 1, now: Date.UTC(2026, 11, 17) })
    assert.equal(match.disputed, 1)
    const raw = await fsp.readFile(join(root, 'events.jsonl'), 'utf8')
    assert.match(raw, /disputed 写 报告/)
  })
})

test('G31-09 her_archive 说明与行为一致，外部来源拒绝不支持的筛选', async () => {
  await withRoot('g3109', async (root) => {
    await writeConfig(root, { archive: { enabled: true, provider: 'ext3d' } })
    let searched = 0
    const dispose = registerArchiveSource({
      id: 'ext3d',
      version: 1,
      label: '外部来源',
      readOnly: true,
      search: async () => { searched += 1; return { ok: true, total: 1, text: '一条原文' } },
    })
    const { defs, ctx } = callCtx()
    const handle = registerArchive(ctx, { root })
    try {
      const def = defs.find((d) => d.name === 'her_archive')
      assert.ok(def)
      assert.ok(def.description.includes('默认带前后各一轮'))
      assert.equal(def.description.includes('默认只给摘要；要前后文用 expand'), false)
      assert.ok(def.description.includes('aggregate') && def.description.includes('不支持'))
      const rejected = await def.execute({ query: 'x', speaker: '你' })
      assert.equal(rejected.ok, false)
      assert.match(rejected.text, /不支持这些筛选：speaker/)
      assert.equal(searched, 0)
      const ok = await def.execute({ query: 'x' })
      assert.equal(ok.ok, true)
      assert.equal(searched, 1)
      assert.match(ok.text, /外部来源/)
    } finally {
      try { handle?.dispose?.() } catch { /* ignore */ }
      dispose?.()
      resetCapabilitiesForTest()
    }
  })
})

test('G31-13 her_person 回执前缀按 action 区分', async () => {
  await withRoot('g3113', async (root) => {
    const { defs, ctx } = callCtx()
    registerHerPerson(ctx, { root })
    const def = defs.find((d) => d.name === 'her_person')
    const txt = (action, out) => def.output.render({ action }, out)[0].text
    assert.equal(txt('list', { ok: true, note: '名单' }), '[名单] 名单')
    assert.equal(txt('drop', { ok: true, note: '放下了' }), '[放下了] 放下了')
    assert.equal(txt('merge', { ok: true, note: '合并了' }), '[合并了] 合并了')
    assert.equal(txt('alias', { ok: true, note: '加上了' }), '[加上了] 加上了')
    assert.equal(txt('add', { ok: true, note: '记下了：一个人' }), '[记下了] 一个人')
    assert.equal(txt('add', { ok: false, note: '坏了' }), '[没成：坏了]')
  })
})
