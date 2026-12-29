/**
 * 在单独的进程里跑一块，把结果发回给 tools/bench.mjs。
 *
 * 一块一个进程：前一块留下的缓存、热身和内存不会算到后一块头上，单跑一块和全跑一遍的数也才可比。
 * 数据目录和 HOME 由父进程换成临时目录，外网由 netguard.mjs 堵上。
 */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { assertOffline } from './netguard.mjs'

// 跑分那边没了（被强行杀掉）就跟着退，别留在后台。
process.on('disconnect', () => process.exit(1))

const [area, options] = process.argv.slice(2)
const { events, frames, mode, once } = JSON.parse(options)

let homes = 0
const { default: run } = await import(`./cases/${area}.mjs`)
const results = await run({
  events,
  frames,
  smoke: mode === 'smoke',
  full: mode === 'full',
  /** 该重复几次；smoke 只看跑不跑得起来，压到最少。 */
  reps: (n) => (mode === 'smoke' ? 2 : n),
  /** 和账本多大无关的考卷，同一次跑分里只考一遍。 */
  once,
  /** 一个还不存在的空家。 */
  async home() {
    const dir = join(process.env.HOME ?? '', `home-${++homes}`)
    await mkdir(dir, { recursive: true })
    return join(dir, '.dsh-fish')
  },
})
assertOffline()
// 插件起的本机服务还开着，不等它们自己停。
process.send?.(results, () => process.exit(0))
