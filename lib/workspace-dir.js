/**
 * workspace-dir.js —— 一个工作区在哪个目录。
 *
 * DSH 0.4 起工作区不再直接带 `path`：目录归它的默认环境管，要用
 * `registry.environments.mainDirectory(ws.defaultEnvironmentId)` 问。0.3 及以前没有
 * `environments`，照旧读 `ws.path`。按路径找工作区的地方都走这里，
 * 否则 0.4 上一个也对不上：出门页认不出口袋、插件源码目录也不再标「有风险」。
 *
 * 宿主登记工作区时先换成真地址。拿它跟自己手里的目录比，字面不一样时还要用
 * `realdir.js` 的 `atRealDir` 再比一次，不然数据目录是个链接就认不出她的家。
 */

/**
 * @param {any} reg 宿主的 workspaceRegistry
 * @param {any} ws  它 list()/get() 给出的工作区
 * @returns {string} 目录；问不出来就是空串
 */
export function workspaceDir(reg, ws) {
  if (!ws) return ''
  if (ws.path) return String(ws.path)
  try {
    return String(reg?.environments?.mainDirectory?.(ws.defaultEnvironmentId) ?? '')
  } catch { return '' } // 环境刚被删掉时宿主会抛
}
