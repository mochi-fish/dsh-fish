// @ts-check
/**
 * 审计 G33 批次 3 优化项的回归测试（2026-12-18）：
 * O-01 events 缓存维护 / O-03 派生模型去重 / O-04 解析缓存与 debug /
 * O-05 appendEvent 参数守卫 / O-06 sid·路径 helper / O-07 clipLine /
 * O-08 日期 helper。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendEvent, readEvents } from '../lib/store.js'
import { DERIVE_CACHE_FORMAT, installDeriveCache, packModel, unpackModel } from '../lib/derivecache.js'
import { bareSessionId, trimmedSessionId, sameSessionId } from '../lib/sid.js'
import { rootKeyForCompare } from '../lib/rootkey.js'
import { clipLine, hasLoneSurrogate } from '../lib/clip.js'
import { localDayKey, localDateKey, monthDayLabel, monthDayOf, yearMonthOf } from '../lib/daykey.js'

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-audit-3opt-'))
  try { await fn(root) } finally { await rm(root, { recursive: true, force: true }) }
}

test('O-01：append 之后 events 缓存原地合并，旧数组不被改写', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'utterance', text: 'first' }, { day: 1, stage: 1 }, root)
    const first = (await readEvents(root)).events
    assert.equal(first.length, 1)
    const added = await appendEvent({ type: 'utterance', text: 'second' }, { day: 1, stage: 1 }, root)
    const second = (await readEvents(root)).events
    assert.equal(first.length, 1, '旧缓存结果不能被子改动')
    assert.equal(second.length, 2)
    assert.equal(second[0], first[0], '旧事件对象复用，不是整份重解析')
    assert.equal(second[1].id, added.id)
  })
})

test('O-05：appendEvent 参数错位在写入口直接抛 TypeError', async () => {
  await withRoot(async (root) => {
    const raw = { type: 'utterance', text: 'x' }
    await assert.rejects(() => appendEvent(raw, root), TypeError)
    await assert.rejects(() => appendEvent(raw, null), TypeError)
    await assert.rejects(() => appendEvent(raw, [], root), TypeError)
    await assert.rejects(() => appendEvent(raw, {}, ''), TypeError)
    await assert.rejects(() => appendEvent(raw, {}, 123), TypeError)
  })
})

test('O-03：派生模型同引用去重可无损还原，且缓存版本已升到 6', () => {
  assert.equal(DERIVE_CACHE_FORMAT, 6)
  const ranked = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
  const model = { day: 1, ranked, beliefs: ranked, faded: [ranked[0], ranked[2]] }
  const packed = packModel(model)
  assert.equal('beliefs' in packed, false)
  assert.equal('faded' in packed, false)
  assert.deepEqual(packed.__refs, { beliefs: 'ranked', faded: [0, 2] })
  const back = unpackModel(JSON.parse(JSON.stringify(packed)))
  assert.equal(back.beliefs, back.ranked)
  assert.equal(back.faded[0], back.ranked[0])
  assert.equal(back.faded[1], back.ranked[2])
  assert.equal(back.__refs, undefined)
})

test('O-03：不像同一批引用的 model 原样保存，不强行去重', () => {
  const ranked = [{ id: 'a' }]
  const model = { day: 1, ranked, beliefs: [{ id: 'a' }], faded: [{ id: 'x' }] }
  const packed = packModel(model)
  assert.equal(packed.beliefs, model.beliefs)
  assert.ok('faded' in packed)
  assert.equal(packed.__refs, undefined)
})

test('O-04/O-10：格式不符 / key 不符 / 坏文件都重算并走 debug，同一版本同 key 不重复解析', async () => {
  await withRoot(async (root) => {
    const dbg = []
    const cache = installDeriveCache(root, { debug: (m) => dbg.push(m) })
    const file = join(root, 'derive-cache.json')

    await writeFile(file, JSON.stringify({ fmt: 3, key: 'k', model: { day: 1 } }), 'utf8')
    assert.equal(cache.load('k'), null)
    assert.ok(dbg.some((m) => m.includes('格式不符')), '旧格式要留 debug 线索')

    await writeFile(file, JSON.stringify({
      fmt: DERIVE_CACHE_FORMAT, key: 'k',
      model: { day: 1, growthDays: 1, name: 'ok', beliefs: [], beliefsHistory: [], facts: {} },
    }), 'utf8')
    assert.equal(cache.load('k').name, 'ok')
    const before = dbg.length
    assert.equal(cache.load('k').name, 'ok')
    assert.equal(dbg.length, before, '同一文件版本、同一 key 直接走进程内解析缓存')

    await writeFile(file, JSON.stringify({ fmt: DERIVE_CACHE_FORMAT, key: 'other', model: { day: 1 } }), 'utf8')
    assert.equal(cache.load('k'), null)
    assert.ok(dbg.some((m) => m.includes('key 不匹配')))

    await writeFile(file, '{broken', 'utf8')
    assert.equal(cache.load('k'), null)
    assert.ok(dbg.some((m) => m.includes('读失败')))
  })
})

test('O-06：sid helper 去前缀/裁剪/同会话判定一致', () => {
  assert.equal(bareSessionId('session-abc'), 'abc')
  assert.equal(bareSessionId(null), '')
  assert.equal(trimmedSessionId(' session-abc '), 'abc')
  assert.equal(sameSessionId('session-a', 'a'), true)
  assert.equal(sameSessionId('a', 'b'), false)
  assert.equal(sameSessionId('Session-a', 'a'), false, '大小写不折叠')
})

test('O-06：rootKeyForCompare 分隔符/尾斜杠/平台大小写口径', () => {
  assert.equal(rootKeyForCompare('C:\\Fish\\Home\\', { platform: 'win32' }), 'c:/fish/home')
  assert.equal(rootKeyForCompare('C:\\Fish\\Home\\', { platform: 'linux' }), 'C:/Fish/Home')
  assert.equal(rootKeyForCompare('/Fish/Home/', { platform: 'linux' }), '/Fish/Home')
  assert.equal(rootKeyForCompare('/Fish/Home/', { foldCase: 'always' }), '/fish/home')
  assert.equal(rootKeyForCompare('/Fish/Home/', { platform: 'linux', foldCase: 'never' }), '/Fish/Home')
})

test('O-07：clipLine 折空白、总长含结尾标记、不切开代理对', () => {
  assert.equal(clipLine('  a  b\nc ', 10), 'a b c')
  assert.equal(clipLine('abcdef', 4), 'abc…')
  assert.equal(clipLine('abcd', 4), 'abcd')
  assert.equal(clipLine('abcdef', 4, ''), 'abcd')
  const cut = clipLine('xxxx😀yy', 6)
  assert.ok(cut.length <= 6)
  assert.equal(hasLoneSurrogate(cut), false)
})

test('O-08：本地日期 helper 口径固定（不补零日键 / 补零展示键 / 月日标签）', () => {
  const ms = new Date(2026, 0, 5, 12, 0, 0).getTime()
  assert.equal(localDayKey(ms), '2026-1-5')
  assert.equal(localDateKey(ms), '2026-01-05')
  assert.equal(localDayKey(0), '')
  assert.equal(localDateKey('nope'), '')
  assert.equal(monthDayLabel(ms), '1 月 5 日')
  assert.equal(monthDayOf('2026-01-05T00:00:00'), '01-05')
  assert.equal(monthDayOf('bad'), '')
  assert.equal(yearMonthOf('2026-01-05'), '2026-01')
})
