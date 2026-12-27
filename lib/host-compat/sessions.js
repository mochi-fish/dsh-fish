// @ts-check
import { safeGet } from './services.js'

/**
 * 当前活着的 agent 列表。启动补挂用：宿主可能已经在我们注册监听之前
 * 把冷会话恢复出来了，`agent/created` 不会补发。
 * 注册表不可用或形状不对时返回空数组，不抛。
 * @param {import('../types.js').HostContext | null | undefined} ctx
 * @returns {any[]}
 */
export function liveAgents(ctx) {
  try {
    const reg = safeGet(ctx, 'agents')
    const list = typeof reg?.list === 'function' ? reg.list() : []
    return Array.isArray(list) ? list.filter(Boolean) : []
  } catch {
    return []
  }
}

/**
 * Resolve an existing identity without creating another Session. A resolver's
 * rejection is authoritative: do not bypass writer/archive/ownership policy.
 * @param {any} controller
 * @param {string} sessionId
 * @param {import('../types.js').HostContext | null} [ctx]
 * @returns {Promise<any>}
 */
export async function resolveHostAgent(controller, sessionId, ctx = null) {
  const lookup = safeGet(ctx, 'typert')?.lookups?.get?.('agent')
  if (typeof lookup?.resolve === 'function') {
    const agent = await lookup.resolve(sessionId)
    if (!agent || String(agent.id ?? agent.session?.header?.id) !== String(sessionId)) {
      throw new Error('宿主没有返回请求的会话 agent')
    }
    return agent
  }
  let got
  if (typeof controller?.resolveAgent === 'function') {
    got = await controller.resolveAgent(sessionId)
  } else {
    const live = safeGet(ctx, 'agents')?.get?.(sessionId)
    if (live) return live
    // Older releases exposed only this internal controller. Keep that debt in
    // one adapter; current releases always select the public Typert lookup.
    if (typeof controller?.agents?.resolveAgent === 'function') got = await controller.agents.resolveAgent(sessionId)
    else throw new Error('宿主没有会话恢复接口（typert.lookup.agent / sessionController.resolveAgent）')
  }
  if (got?.error) throw got.error
  if (!got?.agent) throw new Error('宿主说恢复好了，但没把 agent 交出来')
  return got.agent
}

/**
 * 这个宿主有没有可用的 agent 查找接口（给“要不要走 deliverWake”判断用）。
 * 和 resolveHostAgent 的入口保持一致，私有 resolver 访问留在适配层里。
 * @param {any} controller
 * @param {import('../types.js').HostContext | null} [ctx]
 * @returns {boolean}
 */
export function canResolveHostAgent(controller, ctx = null) {
  try {
    if (typeof safeGet(ctx, 'typert')?.lookups?.get?.('agent')?.resolve === 'function') return true
    if (typeof controller?.resolveAgent === 'function') return true
    if (typeof controller?.agents?.resolveAgent === 'function') return true
    return false
  } catch {
    return false
  }
}
