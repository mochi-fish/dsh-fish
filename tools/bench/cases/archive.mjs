/**
 * 翻聊天原文（her_archive）：要等多久，几万轮里还找不找得到那一句。
 *
 * 两份考卷和判分用现成的 tools/archive-recall.mjs、tools/archive-eval-v2.mjs，
 * 索引那几项用 scripts/archive-bench.mjs；这里多考一次「把题混进上万轮不相干的对话里」。
 */
import { appendFile, copyFile, mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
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

/** 不该翻出来的：语料里没有的事、一翻就刷屏的通用词、按人按房间过滤却没滤掉的。 */
function wrong(id, title, out, params = {}) {
  const bad = out.falseHits.length + out.noiseOver.length + out.filterFails.length
  return quality(`${id}.wrong`, `${title}：不该出现的翻了出来`, bad, { n: out.negatives + out.noise + out.filters, unit: '题', better: 'lower', floor: 0, params })
}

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

export default async function run({ events, frames, reps, home, once, smoke, full }) {
  const params = { frames }
  const words = textMaker(rng(8))
  const bare = await home()
  await writeFrames(bare, makeFrames({ frames, end: lastMidnight() }))
  const { rebuild } = await measureIndex(bare, frames, reps(4))
  const { merge } = await measurePending(bare, frames, reps(5))

  const host = await wakeFish(await home(), { events, frames })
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
  if (once) {
    const few = smoke ? 150 : 10000
    const v2 = await thresholds('archive-eval-v2')
    const long = await runArchiveEvalV2()
    const deep = await runArchiveEvalV2({ fixtureDir: await buried(few) })
    results.push(
      ...exam('archive.exam-short', '短语卷', await runArchiveEval(), await thresholds('archive-eval')),
      ...exam('archive.exam-long', '四十三间房卷', long, v2),
      wrong('archive.exam-long', '四十三间房卷', long),
      ...exam('archive.buried', '同一份卷，混进不相干的对话', deep, v2, { frames: few }),
      wrong('archive.buried', '同一份卷，混进不相干的对话', deep, { frames: few }),
    )
  }
  if (full) {
    // 一次最多往回翻两万轮（lib/archive.js 的 SEARCH_SCAN_MAX），更早的要她给日期才翻得到。
    // 档案越大，不给日期就问不到的旧事越多；这一项量的就是这个，不设底线。
    const all = await runArchiveEvalV2({ fixtureDir: await buried(frames) })
    results.push(quality('archive.all-time.found', '不给日期，随便问一件档案里有的旧事：翻得到', all.recall5 * 100, { n: all.positives, params }))
  }
  return results
}
