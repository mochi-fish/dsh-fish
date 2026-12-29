/** 重启宿主以后，要多久她才能用。每次都是全新的进程，从加载插件算到启动日志那一行。 */
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { lastMidnight, makeFrames, makeLedger, writeHome } from '../data.mjs'
import { speed } from '../lib.mjs'
import { probe } from '../probe.mjs'

export default async function run({ events, frames, reps, home }) {
  const root = await home()
  const end = lastMidnight()
  await writeHome(root, { ledger: makeLedger({ events, end }), frames: makeFrames({ frames, end }), end })
  // 第一次起要建索引和各种小文件，那是新装的账，不算在重启里。
  await probe(root)
  const again = []
  const fresh = []
  for (let i = 0; i < reps(7); i++) {
    again.push((await probe(root)).ms)
    // 「她是谁」的缓存按天作废，删掉它就等于隔天第一次开机。
    await rm(join(root, 'derive-cache.json'), { force: true })
    fresh.push((await probe(root)).ms)
  }
  const params = { events, frames }
  return [
    speed('start.restart', '同一天里重启', again, params),
    speed('start.next-day', '隔天第一次启动（要重算她是谁）', fresh, params),
  ]
}
