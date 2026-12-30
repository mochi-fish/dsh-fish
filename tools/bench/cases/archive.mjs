/**
 * 翻聊天原文（her_archive）：要等多久，几万轮里还找不找得到那一句。
 *
 * 两份考卷和判分用现成的 tools/archive-recall.mjs、tools/archive-eval-v2.mjs，
 * 索引那几项用 scripts/archive-bench.mjs；这里多考一次「把题混进上万轮不相干的对话里」。
 */
import { appendFile, copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as zlib from 'node:zlib'
import { importSession } from '../../../lib/archive-import.js'
import { measureIndex, measurePending } from '../../../scripts/archive-bench.mjs'
import { runArchiveEvalV2 } from '../../archive-eval-v2.mjs'
import { runArchiveEval } from '../../archive-recall.mjs'
import { lastMidnight, makeFrames, rng, textMaker, writeFrames } from '../data.mjs'
import { quality, sample, speed } from '../lib.mjs'
import { wakeFish } from './turn.mjs'

const FIXTURES = fileURLToPath(new URL('../../../test/fixtures/', import.meta.url))
const ASKS = ['旧收音机 螺丝', '说明书', '等雨停的时候 磨豆器', '潜水证考试']

/** 底线用考卷自己写着的那几条，不另立一套。 */
async function thresholds(name) {
  return JSON.parse(await readFile(join(FIXTURES, name, 'queries.json'), 'utf8')).thresholds
}

function exam(id, title, out, floor, params = {}) {
  return [
    quality(`${id}.found`, `${title}：前五条里有答案`, out.recall5 * 100, { n: out.positives, floor: floor.recall5 * 100, params }),
    quality(`${id}.rank`, `${title}：排名（100 = 答案都排第一）`, out.mrr5 * 100, { n: out.positives, unit: '分', floor: floor.mrr5 * 100, params }),
  ]
}

/** 翻错了几道：没有的事也翻出了东西、一个「什么」就刷屏、按人按房间过滤却没滤对。 */
function wrong(id, title, bad, n, params = {}) {
  return quality(`${id}.wrong`, `${title}：不该翻出来的翻了出来`, bad, { n, unit: '题', better: 'lower', floor: 0, params })
}

/** v2 考卷另有五道通用词题，不算进来：它限「不超过五条」，而一次本来就只取五条，怎么改都不会错。 */
const wrongV2 = (id, title, out, params) => wrong(id, title, out.falseHits.length + out.filterFails.length, out.negatives + out.filters, params)

/** 把 v2 考卷的语料和填充对话放进同一份档案。填充的日期和语料铺在同一段时间里，不能靠新旧分出来。 */
async function buried(frames) {
  const from = join(FIXTURES, 'archive-eval-v2')
  const dir = await mkdtemp(join(tmpdir(), 'buried-'))
  const corpus = (await readFile(join(from, 'frames.jsonl'), 'utf8')).trim().split(/\r?\n/).map((l) => JSON.parse(l).ts)
  const [first, last] = [Math.min(...corpus), Math.max(...corpus)]
  await copyFile(join(from, 'queries.json'), join(dir, 'queries.json'))
  await copyFile(join(from, 'frames.jsonl'), join(dir, 'frames.jsonl'))
  const filler = makeFrames({ frames, end: last, days: (last - first) / 86_400_000 })
  await appendFile(join(dir, 'frames.jsonl'), filler.map((f) => JSON.stringify(f)).join('\n') + '\n')
  return dir
}

/** 宿主存的会话文件是 zstd 压的，Node 20 没有这个函数，插件自己在那里也导不了。 */
const { zstdCompressSync } = /** @type {any} */ (zlib)

const OLD_TURNS = 10

/** 一间还没导过的旧房：照宿主会话文件的样子写十轮。 */
async function oldRoom(i, words) {
  const sid = `bench-old-${i}`
  const dir = join(tmpdir(), 'old-rooms', sid)
  const lines = []
  for (let n = 0; n < OLD_TURNS; n++) {
    const time = lastMidnight() - (OLD_TURNS - n) * 60_000
    lines.push(
      { type: 'turn/start', time },
      { type: 'user/message', time, data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: words.sentence() }] } } },
      { type: 'assistant/message', time, data: { message: { content: [{ type: 'text', text: words.para(3) }] } } },
      { type: 'turn/end', time, seq: n * 4 + 3 },
    )
  }
  await mkdir(dir, { recursive: true })
  const file = join(dir, 'session.v4.jsonl.zstd')
  await writeFile(file, zstdCompressSync(Buffer.from(lines.map((l) => JSON.stringify(l)).join('\n') + '\n')))
  return { sid, file }
}

export default async function run({ events, frames, reps, home, once, smoke, full }) {
  const params = { frames }
  const words = textMaker(rng(8))
  const bare = await home()
  await writeFrames(bare, makeFrames({ frames, end: lastMidnight() }))
  const { rebuild } = await measureIndex(bare, frames, reps(4))
  const { merge } = await measurePending(bare, frames, reps(5))

  const root = await home()
  const host = await wakeFish(root, { events, frames })
  const look = async (query) => {
    const r = await host.call('her_archive', { query })
    if (r?.ok !== true) throw new Error(`her_archive 没给结果：${JSON.stringify(r).slice(0, 200)}`)
  }
  await look(ASKS[0])
  const first = []
  const again = []
  for (let i = 0; i < reps(5) * ASKS.length; i++) {
    await host.turn(words.sentence(), words.para(3))
    first.push(...await sample(1, () => look(ASKS[i % ASKS.length])))
    again.push(...await sample(1, () => look(ASKS[(i + 1) % ASKS.length])))
  }

  const results = [
    speed('archive.search', '她翻一次原文（刚聊过一句，索引要重读）', first, { events, frames }),
    speed('archive.search-again', '紧接着再翻一次', again, { events, frames }),
    speed('archive.load', '冷读一份索引（还有一百轮没并进去）', merge, params),
    speed('archive.rebuild', '索引整份重建', rebuild, params),
  ]
  if (zstdCompressSync) {
    const imports = await sample(reps(5), async (_, { sid, file }) => {
      const r = await importSession(root, sid, { file })
      if (r.imported !== OLD_TURNS) throw new Error(`旧房没导全：${JSON.stringify(r)}`)
    }, (i) => oldRoom(i, words))
    results.push(speed('archive.import', '把一间十轮的旧房导进来', imports, params))
  }
  if (once) {
    const few = smoke ? 150 : 10000
    const v2 = await thresholds('archive-eval-v2')
    const short = await runArchiveEval()
    const flood = short.noise.filter((x) => x.rows > x.tolerance)
    const long = await runArchiveEvalV2()
    const deep = await runArchiveEvalV2({ fixtureDir: await buried(few) })
    results.push(
      ...exam('archive.exam-short', '短语卷', short, await thresholds('archive-eval')),
      wrong('archive.exam-short', '短语卷', short.falseHits.length + flood.length, short.rows.length - short.positives),
      ...exam('archive.exam-long', '四十三间房卷', long, v2),
      wrongV2('archive.exam-long', '四十三间房卷', long),
      ...exam('archive.buried', '同一份卷，混进不相干的对话', deep, v2, { frames: few }),
      wrongV2('archive.buried', '同一份卷，混进不相干的对话', deep, { frames: few }),
    )
  }
  if (full) {
    // 一次最多往回翻多少轮有个上限（lib/archive.js 的 SEARCH_SCAN_MAX），更早的要她给日期才翻得到。
    // 上限以前是两万，五万轮的档案里一百件旧事只问得到一件（2026-12-30）；这一项盯着它别再退回去，不设底线。
    const all = await runArchiveEvalV2({ fixtureDir: await buried(frames) })
    results.push(quality('archive.all-time.found', '不给日期，随便问一件档案里有的旧事：翻得到', all.recall5 * 100, { n: all.positives, params }))
  }
  return results
}
