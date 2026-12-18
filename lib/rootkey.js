// @ts-check
/**
 * rootkey.js —— 路径比对 key 的唯一入口（2026-12-18 审计 G33 O-06）
 *
 * 路径归一散落在 9 个模块里，语义并不一致：有的 resolve、有的不 resolve；
 * 有的总小写、有的按平台。这里把两个层次固定下来：
 *   - rootPath(p)：resolve + 去掉尾部斜杠（给展示/落盘用，保留原平台分隔符）；
 *   - rootKeyForCompare(p, opts)：只用于「是不是同一个路径」的比对，统一 `/`
 *     分隔符、去尾斜杠，大小写默认按平台折叠（Windows 折叠、POSIX 保留大小写）。
 *
 * 旧调用点里「无条件小写」（hearin/locate/retire/homes）的几处在 G01-07 / G30-10
 * 的修复落地前仍传 { foldCase: 'always' } 保持原行为，不在本批顺手改语义。
 */
import { resolve } from 'node:path'

/**
 * resolve 并去掉尾部斜杠；不折叠大小写、不改分隔符。
 * @param {unknown} p
 * @returns {string}
 */
export function rootPath(p) {
  let s = resolve(String(p ?? ''))
  while (s.length > 1 && /[\\/]$/.test(s)) s = s.slice(0, -1)
  return s
}

/**
 * 路径比对用的 key。
 * @param {unknown} p
 * @param {{ platform?: string, absolute?: boolean, foldCase?: 'platform' | 'always' | 'never' }} [opts]
 * @returns {string}
 */
export function rootKeyForCompare(p, { platform = process.platform, absolute = false, foldCase = 'platform' } = {}) {
  let s = absolute ? rootPath(p) : String(p ?? '')
  s = s.replace(/\\/g, '/').replace(/\/+$/, '')
  const lower = foldCase === 'always' || (foldCase === 'platform' && platform === 'win32')
  return lower ? s.toLowerCase() : s
}
