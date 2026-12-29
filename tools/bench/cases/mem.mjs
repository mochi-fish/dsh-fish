/** 插件占多少内存。她和宿主住在同一个进程里，占多了整个应用都跟着卡。 */
import { lastMidnight, makeFrames, makeLedger, writeHome } from '../data.mjs'
import { percentile, size } from '../lib.mjs'
import { probe } from '../probe.mjs'

export default async function run({ events, frames, reps, home }) {
  const root = await home()
  const end = lastMidnight()
  await writeHome(root, { ledger: makeLedger({ events, end }), frames: makeFrames({ frames, end }), end })
  await probe(root)
  const runs = []
  for (let i = 0; i < reps(3); i++) runs.push(await probe(root, 'mem'))
  const mid = (key) => percentile(runs.map((r) => r[key]), 50)
  const params = { events, frames }
  return [
    size('mem.idle', '聊了十轮之后，JS 堆里还占着的', 'MB', mid('idle'), params, runs.length),
    size('mem.searched', '刚翻完一次原文，JS 堆里还占着的（下次再翻才放掉）', 'MB', mid('searched'), params, runs.length),
    size('mem.peak', '整个进程到过的最高内存（含 Node 自己）', 'MB', mid('peak'), params, runs.length),
  ]
}
