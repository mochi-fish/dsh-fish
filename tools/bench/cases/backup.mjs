/**
 * 备份：后台那份半小时就可能刷一次，刷的时候她是卡着的；手动导出的那份，恢复回来一个字都不能少。
 */
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { runLatestBackup } from '../../../lib/autobackup.js'
import { restoreBackup } from '../../../lib/backup.js'
import { quality, sample, size, speed } from '../lib.mjs'
import { wakeFish } from './turn.mjs'

/** 丢了就再也补不回来的：账本、日记、聊天原文。索引和各种缓存能重建，不在里面。 */
async function precious(root) {
  const all = await readdir(root, { recursive: true, withFileTypes: true })
  return all.filter((e) => e.isFile()).map((e) => join(e.parentPath ?? e.path, e.name).slice(root.length + 1).replaceAll('\\', '/'))
    .filter((p) => p === 'events.jsonl' || p.startsWith('diary/') || p.startsWith('archive/frames/'))
}

export default async function run({ events, frames, reps, home }) {
  const root = await home()
  const host = await wakeFish(root, { events, frames })
  await host.turn('备份之前先聊一句。', '好，聊完再备份。')
  const config = { backup: { enabled: true } }
  let auto = { ok: false, bytes: 0 }
  const background = await sample(reps(8), async () => { auto = await runLatestBackup(root, { config }) })
  if (!auto.ok) throw new Error(`自动备份没做成：${JSON.stringify(auto)}`)

  const web = await host.serve()
  let file = ''
  const exports = await sample(reps(5), async () => { file = (await web.get('/dsh-fish/backup')).body })
  const homes = await Promise.all(Array.from({ length: reps(4) }, home))
  const bundle = JSON.parse(file)
  const restores = await sample(homes.length, async (i) => {
    const r = await restoreBackup(bundle, homes[i])
    if (!r.ok) throw new Error(`恢复没做成：${r.why}`)
  })

  const paths = await precious(root)
  let kept = 0
  for (const p of paths) {
    const [a, b] = await Promise.all([readFile(join(root, p)), readFile(join(homes[0], p)).catch(() => null)])
    if (b?.equals(a)) kept++
  }
  const params = { events, frames }
  return [
    speed('backup.auto', '后台刷一次自动备份', background, params),
    size('backup.auto-size', '自动备份那份文件', 'MB', auto.bytes / 1e6, params),
    speed('backup.export', '手动导出一份完整备份', exports, params),
    size('backup.export-size', '手动导出的那份文件', 'MB', Buffer.byteLength(file) / 1e6, params),
    speed('backup.restore', '从备份恢复', restores, params),
    quality('backup.kept', '导出再恢复，账本、日记、聊天原文一字不差的文件', (kept / paths.length) * 100, { n: paths.length, floor: 100, params }),
  ]
}
