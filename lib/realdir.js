// @ts-check
/**
 * realdir.js —— 一个目录的真地址，只用来认「这条会话在不在这个目录里」
 *
 * 数据目录可能是个链接：Windows 上把它挪到别的盘再链回来，或者家目录本身就在链接下面
 * （macOS 的 /tmp、/var 也是）。宿主记会话和工作区的目录时先换成真地址，这边手里的还是
 * 字面那个，只比字面就认不出她：她的工具全被当成别人的遮掉，宿主的工具也不收窄。
 *
 * 所以按目录认的地方，字面对不上时再拿真地址比一次。只多认同一个目录，别的不放宽：
 *   - 补上分隔符再比，名字开头一样的别的目录不算；
 *   - Windows 不分大小写，别的系统分；
 *   - 真地址是整个盘的根时不算，不然那个盘上谁的会话都成了她的。
 *
 * 只对自己手里的目录取真地址，不对会话报来的目录取：宿主已经换过了，而且那可能是连不上的网络盘。
 * 这个文件只用 node 自带的，谁都可以引，不会绕成环。
 */

import { realpathSync } from 'node:fs'
import { isAbsolute, parse, resolve } from 'node:path'

const isWin = process.platform === 'win32'
/** 记一分钟，不用每来一句话就读一次盘。 */
const TTL_MS = 60_000
/** 取不到、又等了这么久的，多半是连不上的网络盘。 */
const SLOW_MS = 1000
const CACHE_MAX = 100
/** @type {Map<string, { at: number, keys: string[] }>} */
const cache = new Map()

/** 比对用的样子：绝对路径、末尾带一个分隔符。不是绝对路径的给空串。 @param {unknown} p */
function keyOf(p) {
  const s = String(p ?? '')
  if (!s || !isAbsolute(s)) return ''
  let out = resolve(s)
  if (isWin) out = out.replace(/\\/g, '/').toLowerCase()
  return out.endsWith('/') ? out : `${out}/`
}

/**
 * 这个目录的真地址。两种 realpath 都取：Windows 上的短名、subst 出来的盘，只有 native 那种会换掉。
 * 目录还没建好时取不到，不记，下次再问。等了半天才说取不到的照样记：桥的目录填在断了的
 * 网络盘上时，不能每来一句话就让整个 DSH 停在那儿等一回。
 * @param {unknown} dir
 * @returns {string[]}
 */
function realKeysOf(dir) {
  const name = String(dir ?? '')
  if (!name || !isAbsolute(name)) return []
  const now = performance.now()
  const hit = cache.get(name)
  if (hit && now - hit.at < TTL_MS) return hit.keys
  /** @type {Set<string>} */
  const keys = new Set()
  let found = false
  for (const real of [realpathSync, realpathSync.native]) {
    try {
      const at = real(name)
      found = true
      if (keyOf(at) !== keyOf(parse(at).root)) keys.add(keyOf(at))
    } catch { /* 目录还没建好，或者连不上 */ }
  }
  cache.delete(name)
  if (!found && performance.now() - now < SLOW_MS) return []
  if (cache.size >= CACHE_MAX) cache.clear()
  cache.set(name, { at: performance.now(), keys: [...keys] })
  return [...keys]
}

/** 这个地址是不是 dir 的真地址。 @param {unknown} at @param {unknown} dir */
export function atRealDir(at, dir) {
  const k = keyOf(at)
  return Boolean(k) && realKeysOf(dir).includes(k)
}

/** 这个地址在不在 dir 的真地址里（含它自己）。 @param {unknown} at @param {unknown} dir */
export function underRealDir(at, dir) {
  const k = keyOf(at)
  return Boolean(k) && realKeysOf(dir).some((d) => k.startsWith(d))
}

/** 测试用：忘掉记着的真地址。 */
export function resetRealDirs() {
  cache.clear()
}
