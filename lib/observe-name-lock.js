// @ts-check
/**
 * observe-name-lock.js —— 观测台称呼锁定/解锁路由（2026-12-27，用户 m00266）
 *
 * 路由：/name-lock
 */

import { readEvents, appendEvent } from './store.js'
import { loadConfig } from './settings.js'
import { deriveSelf, NAME_LOCK_PREFIX, NAME_UNLOCK_PREFIX } from './derive.js'
import { isSharedSession } from './shared.js'
import { send, readBody, writeDenied, ownerDenied } from './observe-http.js'

/**
 * 锁定/解锁称呼：只往事件流里追加 meta，不改配置。
 * 锁定要已有称呼；已锁或已解锁时重复提交不追加事件。
 * @param {import('./types.js').ObserveEnv} env
 * @returns {import('./types.js').ObserveRouteEntry[]}
 */
export function buildNameLockRoutes(env) {
  const { root } = env
  return [
    ['/name-lock', async (req, res) => {
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
      const denied = writeDenied(req)
      if (denied) return send(res, denied.code, { error: denied.error })
      const owner = ownerDenied(req)
      if (owner) return send(res, owner.code, { error: owner.error })
      let body
      try { body = JSON.parse((await readBody(req)) || '{}') } catch { return send(res, 400, { error: 'body 不是合法 JSON' }) }
      if (typeof body?.locked !== 'boolean') return send(res, 400, { error: 'locked 只能是 true 或 false' })
      const { events } = await readEvents(root)
      const { config } = await loadConfig(root)
      const m = deriveSelf(events, {
        growthDays: config.growthDays,
        owner: config.owner,
        sharedSession: isSharedSession(config, events),
      })
      if (body.locked) {
        if (m.nameFrozen) return send(res, 200, { ok: true, nameFrozen: true, name: m.name })
        if (!m.name) return send(res, 409, { error: '现在还没有称呼，先锁不了。' })
        await appendEvent(
          { type: 'meta', text: `${NAME_LOCK_PREFIX}${m.name}` },
          { day: 0, stage: 1, source: 'system' },
          root,
        )
        return send(res, 200, { ok: true, nameFrozen: true, name: m.name })
      }
      if (!m.nameFrozen) return send(res, 200, { ok: true, nameFrozen: false, name: m.name })
      await appendEvent(
        { type: 'meta', text: NAME_UNLOCK_PREFIX },
        { day: 0, stage: 1, source: 'system' },
        root,
      )
      return send(res, 200, { ok: true, nameFrozen: false, name: m.name })
    }],
  ]
}
