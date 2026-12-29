/**
 * 一个干净的新进程：只起插件，报告起了多久；带 mem 参数时再聊几轮、翻一次原文，报告占多少内存。
 * 启动时间和内存都不能在跑分进程里量：那边已经加载过模块，还留着造数据用的内存。
 */
import { fork } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { rng, textMaker } from './data.mjs'
import { makeHost } from './host.mjs'
import { assertOffline } from './netguard.mjs'

const SELF = fileURLToPath(import.meta.url)

/** @returns {Promise<{ ms: number, idle: number, searched: number, peak: number }>} */
export function probe(root, what = '') {
  return new Promise((ok, no) => {
    const child = fork(SELF, [root, what], { stdio: ['ignore', 2, 2, 'ipc'] })
    child.on('message', ok)
    child.on('error', no)
    child.on('exit', (code) => no(new Error(`新进程没起来（退出码 ${code}）`)))
  })
}

/** 先回收再读，读到的才是还占着的。 */
function heapMB() {
  globalThis.gc?.()
  return process.memoryUsage().heapUsed / 1048576
}

if (process.argv[1] === SELF) {
  // 跑分被中途停掉时跟着退，别留在后台。
  process.on('disconnect', () => process.exit(1))
  const [root, what] = process.argv.slice(2)
  const host = makeHost()
  const saved = await readFile(join(root, 'home.json'), 'utf8').catch(() => '')
  if (saved) host.reopen(JSON.parse(saved), join(root, 'home'))
  const t = performance.now()
  const { apply } = await import('../../lib/index.js')
  apply(host.ctx, { root })
  await host.booted
  const out = { ms: performance.now() - t, idle: 0, searched: 0, peak: 0 }
  if (what === 'mem') {
    const words = textMaker(rng(9))
    for (let i = 0; i < 10; i++) await host.turn(words.sentence(), words.para(3))
    out.idle = heapMB()
    await host.call('her_archive', { query: words.thing() })
    out.searched = heapMB()
    out.peak = process.resourceUsage().maxRSS / 1024
  }
  // 「她是谁」的缓存是稍后才写盘的，等它落下再退，下一次启动才读得到。
  await new Promise((ok) => setTimeout(ok, 300))
  assertOffline()
  process.send?.(out, () => process.exit(0))
}
