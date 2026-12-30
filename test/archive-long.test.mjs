/**
 * 档案攒大以后翻得到、翻得准：不给日期也要翻到第一天，真没翻完要说停在哪一天，
 * 而且谁能看哪几条还是最先判。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { aggregateFrames, framePath, rebuildIndex, renderArchive, renderArchiveAggregate, searchFrames } from '../lib/archive.js'

const FIRST_DAY = new Date(2026, 0, 5, 9).getTime()
const DAY = 86_400_000

const dayOf = (ts) => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 一轮：缺的字段按书房里主人说的一句补。 */
function frame(seq, over = {}) {
  const ts = over.ts ?? FIRST_DAY + seq * 60_000
  const sessionId = over.sessionId || 's-desk'
  return {
    v: 2, id: `ar_${sessionId}_${String(seq).padStart(6, '0')}`, ts, day: dayOf(ts), sessionId, seq,
    scene: 'desk', speaker: '你', identity: 'owner', text: '',
    turns: [{ role: 'owner', speaker: '你', identity: 'owner', text: over.say || `第 ${seq} 轮，说了说晚饭` }],
    tools: [], refs: [], source: 'settle', turnCount: 1, batch: '', ...over,
  }
}

/** 不走 appendFrame：几万轮逐条落盘太慢，这里只考翻。`raw` 是要原样写进文件的行。 */
async function archiveOf(t, frames, raw = []) {
  const root = await mkdtemp(join(tmpdir(), 'fish-long-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, provider: 'native' } }))
  const files = new Map()
  const put = (f, line) => {
    const file = framePath(root, f.sessionId, f.ts)
    files.set(file, [...(files.get(file) || []), line])
  }
  const byFile = new Map()
  for (const f of frames) {
    const file = framePath(root, f.sessionId, f.ts)
    if (!byFile.has(file)) byFile.set(file, [])
    byFile.get(file).push(JSON.stringify(f))
  }
  for (const [file, lines] of byFile) files.set(file, lines)
  for (const [f, line] of raw) put(f, line)
  for (const [file, lines] of files) {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, lines.join('\n') + '\n')
  }
  await rebuildIndex(root)
  return root
}

const idsOf = (result) => result.rows.map((r) => r.id).sort()

test('档案过了两万轮，不给日期也翻得到第一天说的话', async (t) => {
  const frames = Array.from({ length: 20_400 }, (_, i) => frame(i + 1))
  frames[0] = frame(1, { say: '床底下那台旧收音机，等搬家再修' })
  const root = await archiveOf(t, frames)

  const got = await searchFrames(root, { query: '旧收音机' })
  assert.deepEqual(idsOf(got), ['ar_s-desk_000001'])
  assert.equal(got.scanned, 20_400)
  assert.equal(got.truncated, false)
  assert.doesNotMatch(renderArchive(got, {}), /这次只翻了/)

  const days = await aggregateFrames(root, { mode: 'summary', query: '晚饭' })
  assert.equal(days.summary.total, 20_399)
  assert.equal(days.scanTruncated, false)
})

test('没翻完就说停在哪一天；照它说的带上 to 再翻，正好接得上', async (t) => {
  // 每天一轮。只许翻最近五轮，停在第六近的那天。
  const frames = Array.from({ length: 12 }, (_, i) => frame(i + 1, { ts: FIRST_DAY + i * DAY, say: i === 6 ? '旧收音机修好了' : `第 ${i} 天的晚饭` }))
  const root = await archiveOf(t, frames)
  const stopped = dayOf(FIRST_DAY + 6 * DAY)
  const told = new RegExp(`只翻了最近 5 条，翻到 ${stopped} 就停了.*to:${stopped}`)

  const miss = await searchFrames(root, { query: '旧收音机', scanLimit: 5 })
  assert.equal(miss.total, 0)
  assert.match(renderArchive(miss, {}), told, '没翻到')
  assert.doesNotMatch(renderArchive(miss, {}), /确实没有/, '还有没翻的，不能一口咬定')
  assert.match(renderArchive(await searchFrames(root, { query: '晚饭', scanLimit: 5 }), {}), told, '翻到了一些')
  // 对上的字太少也算没翻到，以前这一句里不提没翻完
  const faint = await searchFrames(root, { query: '晚饭 螺丝 灯塔 帐篷 雨靴', scanLimit: 5 })
  assert.match(renderArchive(faint, {}), /没有很像的/)
  assert.match(renderArchive(faint, {}), told, '翻到的都不像')
  assert.match(renderArchive(await searchFrames(root, { query: '晚饭', scanLimit: 5, offset: 9 }), {}), told, '往后翻页翻空了')

  // 只数条数、列日子时也一样：「命中 0 条」不能听着像从来没有过
  const count = async (query, more = {}) => renderArchiveAggregate(await aggregateFrames(root, { mode: 'count', query, scanLimit: 5, ...more }))
  assert.match(await count('旧收音机'), /命中 0 条/)
  assert.match(await count('旧收音机'), told, '一条都没数到')
  assert.match(await count('晚饭'), told, '数到了一些')
  assert.doesNotMatch(await count('旧收音机', { scanLimit: 12 }), /就停了/, '全翻完了就不提')

  const until = new Date(`${stopped}T00:00:00`).getTime() + DAY - 1
  assert.deepEqual(idsOf(await searchFrames(root, { query: '旧收音机', scanLimit: 5, until })), ['ar_s-desk_000007'])
})

test('不给看的那几条不翻也不数：条数、停在哪天、最新到哪天都只按给看的算', async (t) => {
  const mine = Array.from({ length: 8 }, (_, i) => frame(i + 1, { ts: FIRST_DAY + i * DAY, say: '收音机响了' }))
  const group = Array.from({ length: 8 }, (_, i) => frame(i + 1, {
    ts: FIRST_DAY + i * DAY + 3_600_000, sessionId: 's-group', scene: 'group', identity: 'other', say: '群里也说收音机',
  }))
  const other = [frame(1, { ts: FIRST_DAY + 20 * DAY, sessionId: 's-other', scene: 'private', say: '私下说的收音机' })]
  const root = await archiveOf(t, [...mine, ...group, ...other])

  for (const see of [{ excludeGroup: true, excludeSessionIds: ['s-other'] }, { sessionId: 's-desk' }]) {
    const got = await searchFrames(root, { query: '收音机', limit: 10, scanLimit: 3, ...see })
    assert.deepEqual([got.total, got.scanned, got.latestAt], [3, 3, mine[7].ts])
    assert.equal(got.stoppedAt, mine[4].ts)
    assert.deepEqual(Object.keys(got.roomCounts), ['s-desk'])
    assert.doesNotMatch(renderArchive(got, {}), /群里也说|私下说的/)
    const sum = await aggregateFrames(root, { mode: 'timeline', query: '收音机', scanLimit: 3, ...see })
    assert.equal(sum.summary.total, 3)
    assert.equal(sum.stoppedAt, mine[4].ts)
    // 别的房里的话，换个词也问不出来有没有
    assert.equal((await searchFrames(root, { query: '私下', ...see })).total, 0)
  }
})

test('为了快先看一眼原始行，不能因此漏掉显示时才认得出来的那几条', async (t) => {
  const at = (n) => FIRST_DAY + n * 60_000
  // 单放一间房：文件里有转义过的字就会整份拆开，别的几条跟它同一个文件就等于没考
  const escaped = frame(6, { sessionId: 's-import', say: '灯塔 看海/看星' })
  const root = await archiveOf(t, [
    frame(1, { say: '他说要买 Radio' }),
    frame(2, { turns: [{ role: 'unknown', speaker: '', text: '这句不知道谁说的' }] }),
    frame(3, { turns: [{ role: 'other', speaker: '阿树', text: '带了帐篷' }] }),
    frame(4, { say: '她念了一句 "晚安" 和 C:\\tmp\\cat' }),
    frame(5, { turns: [], text: '旧格式只有一整段：雨靴' }),
    frame(7, { turns: [], text: '📦 [ACP] Compressed 灯塔 灯塔 灯塔' }),
    frame(8, { ts: at(8), say: '第一次写的蜂蜜' }),
    frame(9, { turns: [], text: '画了三条：🐟🐟🐟' }),
  ], [
    // 别的程序写的 JSON 可以把汉字和斜杠转义，拆开以后是同一句话
    [escaped, JSON.stringify(escaped).replace(/[\u4e00-\u9fff]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`).replaceAll('/', '\\/')],
    // 崩过一次留下的半行；同一个 id 写了两遍时认后面那条
    [frame(8), '{"id":"ar_s-desk_000008","ts":17'],
    [frame(8), JSON.stringify(frame(8, { ts: at(8), say: '第二次写的蜂蜜和松饼' }))],
  ])
  const ask = async (query, more = {}) => {
    const got = await searchFrames(root, { query, limit: 10, ownerLabel: '小满', ...more })
    return idsOf(got).map((id) => Number(id.slice(-6))).sort((a, b) => a - b)
  }
  assert.deepEqual(await ask('radio'), [1], '大小写')
  assert.deepEqual(await ask('小满'), [1, 4, 6, 8], '主人的称呼是显示时才换上去的')
  assert.deepEqual(await ask('来源不明'), [2])
  assert.deepEqual(await ask('阿树'), [3])
  assert.deepEqual(await ask('tmp\\cat'), [4], '反斜杠写进文件是两个')
  assert.deepEqual(await ask('雨靴'), [5])
  assert.deepEqual(await ask('灯塔'), [6], '折叠摘要不算原话')
  assert.deepEqual(await ask('海/看'), [6])
  assert.deepEqual(await ask('松饼'), [8])
  assert.deepEqual(await ask('🐟🐟'.slice(0, 3)), [9], '查询词从 emoji 中间被截断')
  assert.deepEqual(await ask('旅行帐', { entities: [['旅行帐', '雨靴']] }), [5], '换个叫法')
  assert.deepEqual(await ask(''), [1, 2, 3, 4, 5, 6, 8, 9])
})
