// @ts-check
/**
 * observe-config.js —— 观测台生长环境配置、工具白名单与规则裁决路由
 *
 * 路由：
 *   /config · /tools · /rules · /decide
 */

import { readEvents } from './store.js'
import { loadConfig, updateConfig, configFileInfo, validateToolNames, sanitizeToolNames, windowProblem, windowsProblem, cuePreferences } from './settings.js'
import { fillSelf, selfPronounFor } from './selfpronoun.js'
import { deriveSelf } from './derive.js'
import { noteSpeakEnabled, speakOn } from './speak.js'
import { noteKeepVersions } from './make.js'
import { refreshSelfDoc } from './selfdoc.js'
import { syncSoul } from './soul.js'
import { syncScene } from './scene.js'
import { syncArchive } from './archive.js'
import { syncShelf } from './shelf.js'
import { backfillCurrent } from './archive-import.js'
import { clearArchiveProviderCache } from './archive-provider.js'
import { rulesByLayer } from './rules.js'
import { ruleStatus, offerHistory, pendingOffer, offerLimits } from './unlock.js'
import { recordGrant } from './grant.js'
import { readRestrictState, knownToolNames, ownLayerNames, blockedTools, herToolsNow, herToolsVisibleNow, herSceneToolsNow, currentAllowTools, refreshToolRestrict, pluginToolsReport } from './restrict.js'
import { bridgeUrl } from './bridgeserve.js'
import { isSharedSession } from './shared.js'
import { logLine } from './log.js'
import { send, readBody } from './observe-http.js'
import { publicTarget } from './cloudtargets.js'

/**
 * 回给设置页的配置要脱敏（2026-12-17 审计 G21-01）。
 * bridge.token 与云备份目标的密码/自定义请求头是凭据，页面本身不需要读它们；
 * 以前 GET /config 与保存回执把整份 config 原样回吐，日志导出却已经擦过。
 * 云目标沿用 /cloud 的 publicTarget 口径，只回「填过了没有」。
 */
function publicConfig(config) {
  if (!config || typeof config !== 'object') return config
  const bridge = { ...(config.bridge && typeof config.bridge === 'object' ? config.bridge : {}) }
  const hasToken = String(bridge.token ?? '').trim() !== ''
  bridge.token = ''
  bridge.hasToken = hasToken
  const out = { ...config, bridge }
  if (config.cloud && typeof config.cloud === 'object') {
    out.cloud = {
      ...config.cloud,
      targets: (Array.isArray(config.cloud.targets) ? config.cloud.targets : []).map(publicTarget).filter(Boolean),
    }
  }
  return out
}

/** /config 允许保存的键：只放生长环境，任何指向她本人的键都不在这里（test/p5.test.mjs、test/agents-rules.test.mjs 反查这张表）。 */
export const CONFIG_KEYS = ['growthDays', 'wakesPerDay', 'window', 'windows', 'daily', 'diary', 'absenceAfterDays', 'avoid', 'browse', 'bili', 'video', 'comment', 'at', 'people', 'notify', 'chat', 'rooms', 'memory', 'soul', 'mood', 'scene', 'archive', 'shelf', 'tools', 'observe', 'ui', 'proactive', 'drive', 'interest', 'dream', 'cue', 'works', 'claim', 'owner', 'self', 'backup', 'cloud', 'bridge', 'privacy']

/**
 * 上网类工具在不在她手上，由哪几颗开关决定（/config 保存后要不要当场换刀的判据之一）。
 *
 * 为什么单独抽出来：这几颗开关决定的是「工具在不在她眼前」，而白名单只是加法。
 * 少一颗，改它就得重启才生效，说明与工具面还会不一致——2026-12-06 复核抓到的就是
 * `bili.sub` 漏在这里。新增任何一颗管工具可见性的开关，都要加进来。
 * @param {{ bili?: { enabled?: boolean, sub?: boolean }, video?: { enabled?: boolean }, comment?: { enabled?: boolean } }|null|undefined} c
 */
export function netSwitchesOf(c) {
  return JSON.stringify([
    c?.bili?.enabled !== false,
    c?.bili?.sub !== false,
    c?.video?.enabled !== false,
    c?.comment?.enabled === true,
  ])
}

/**
 * 这一局收窄真在管的那两份名单（/tools 用）。
 * @returns {{ allowNow: string[]|null, effective: string[]|null, skipped: string[], skippedSure: boolean|null }}
 */
export function toolsNowOf() {
  const allowNow = currentAllowTools()
  const R = /** @type {any} */ (readRestrictState())
  const applied = allowNow !== null && Number(R?.applied) > 0
  return {
    allowNow,
    effective: applied && Array.isArray(R.effective) ? R.effective.slice() : null,
    skipped: applied && Array.isArray(R.skipped) ? R.skipped.slice() : [],
    skippedSure: applied ? R.skippedSure !== false : null,
  }
}

/**
 * 保存环境配置，统一校验、白名单确认和运行时刷新。
 * @param {{ ctx: import('./types.js').HostContext, root: string, syncBridgePort: (port: number, source: string) => any, knownTools?: () => string[] | null }} env
 * @param {Record<string, any>} patch
 */
export async function saveEnvironmentConfig(env, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { status: 400, body: { error: '配置补丁必须是对象' } }
  const { ctx, root, syncBridgePort } = env
  const getKnownTools = env.knownTools ?? (() => knownToolNames(ctx))
  if (Object.hasOwn(patch, 'memory') && (!patch.memory || typeof patch.memory !== 'object' || Array.isArray(patch.memory))) {
    return { status: 400, body: { error: '记忆配置补丁必须是对象。' } }
  }
  if (patch.memory && (Object.hasOwn(patch.memory, 'backend') || Object.hasOwn(patch.memory, 'paused') || Object.hasOwn(patch.memory, 'approvedTools'))) {
    return { status: 400, body: { error: '请在记忆后端选项中确认连接或断开。' } }
  }
  const reply = (status, body) => ({ status, body })
  const strictTools = patch.strictTools === true
  delete patch.strictTools
  // 白名单整份替换会撤销已有能力；删除有效工具必须显式确认（issue #191）。
  const allowShrink = patch.allowShrink === 'confirm'
  delete patch.allowShrink
  // 白名单：只允许改"环境"，不允许任何指向她本人的键（test/p5.test.mjs 反查这张表）
  const bad = Object.keys(patch).filter((k) => !CONFIG_KEYS.includes(k))
  if (bad.length) {
    logLine('warn', [
      '/config 保存被白名单挡回：',
      `拒了 ${bad.join('、')}`,
      `提交的键 ${Object.keys(patch).join('、')}`,
    ], root)
    return reply(400, { error: `这一版还不支持保存：${bad.join('、')}` })
  }
  // 老客户端只发 `window`，新客户端两样都发。无论哪一样缺，都补齐另一份，
  // 否则 normalizeConfig 会以 `windows` 为准、把只改 `window` 的保存吞掉。
  if (patch.windows === undefined && Array.isArray(patch.window) && patch.window.length === 2) {
    patch.windows = [patch.window]
  }
  if (patch.window === undefined && Array.isArray(patch.windows) && patch.windows[0]) {
    patch.window = patch.windows[0]
  }
  /** @type {[string, unknown][]} */
  const ranges = [
    [fillSelf('{S}醒着的时间段', selfPronounFor(root)), patch.window],
    ['上网时段', patch.browse?.window],
    ['评论时段', patch.comment?.window],
  ]
  for (const [label, w] of ranges) {
    if (w === undefined || w === null) continue
    const problem = windowProblem(w)
    if (problem) return reply(400, { error: `${label}：${problem}` })
  }
  if (patch.windows !== undefined && patch.windows !== null) {
    const problem = windowsProblem(patch.windows)
    if (problem) return reply(400, { error: `${fillSelf('{S}醒着的时间段', selfPronounFor(root))}：${problem}` })
  }
  // 先读盘上那份，再核对名字：已经存过的不因为此刻没见到就丢掉。
  const before = await loadConfig(root).catch(() => null)
  if (!before || before.broken) {
    return reply(409, {
      error: 'config.json 无法读取，请先修复配置文件后重试',
      broken: true,
    })
  }
  const savedAllow = (Array.isArray(before.config?.tools?.allow) ? before.config.tools.allow : []).map(String)
  /** @type {string[]} */
  let droppedTools = []
  if (patch.tools && patch.tools.allow !== undefined) {
    if (strictTools) {
      const check = validateToolNames(patch.tools.allow, getKnownTools(), savedAllow)
      if (!check.ok) {
        logLine('warn', ['/config 保存被工具名校验挡回：', `不存在的名字 ${check.unknown.join('、')}`], root)
        return reply(400, {
          error: `这些工具名不存在：${check.unknown.join('、')}`,
          unknown: check.unknown,
        })
      }
      patch.tools.allow = check.names
    } else {
      const clean = sanitizeToolNames(patch.tools.allow, getKnownTools(), savedAllow)
      patch.tools.allow = clean.names
      droppedTools = clean.dropped
      if (droppedTools.length) {
        logLine('warn', [
          '/config 里的工具名在这台机器上不存在，已跳过：',
          droppedTools.join('、'),
          `保留 ${clean.names.length} 个`,
        ], root)
      }
    }
  }
  // 仅对 registry 中仍有效的工具执行收缩保护和审计。
  const knownNow = getKnownTools()
  const knownNowSet = Array.isArray(knownNow) && knownNow.length ? new Set(knownNow.map(String)) : null
  // 按集合比较；新增名称不能抵消删除。清理失效工具名不算收缩（issue #14）。
  if (patch.tools && patch.tools.allow !== undefined && !allowShrink) {
    const prevAllow = savedAllow
    const nextList = patch.tools.allow.map(String)
    const nextSet = new Set(nextList)
    const droppedSet = new Set(droppedTools.map(String))
    const knownSet = knownNowSet
    const gone = prevAllow.filter((n) => !nextSet.has(n) && !droppedSet.has(n) && (!knownSet || knownSet.has(n)))
    if (gone.length) {
      logLine('error', [
        '白名单要收缩，已挡回（没有写盘、也没有换刀）：',
        `少了 ${gone.length} 项：${gone.join('、')}`,
        `${prevAllow.length} → ${nextList.length}`,
        '要真删，请带 allowShrink:"confirm" 再提交一次；设置页里亲手删名字会自动带上。',
      ], root)
      return reply(409, {
        error: `这次提交会把白名单从 ${prevAllow.length} 项缩到 ${nextList.length} 项（少了：${gone.join('、')}）。没有保存。确实要删，请带 allowShrink:"confirm" 再提交一次。`,
        shrinking: true,
        removed: gone,
        before: prevAllow.length,
        after: nextList.length,
      })
    }
  }
  // 保存前先记下「她手上实际有什么」。her_soul / her_scene 是运行时可挂可卸的
  // 工具，白名单本身可能一个字都没变；只看 allow 会把这一拍漏掉（2026-12-06，
  // 用户 m06418 的 1.1.9 现场）。名单从注册记录现算，以后再加动态工具也不用
  // 回来补一行判断。
  const liveBefore = herToolsNow()
  const next = await updateConfig(patch, root)
  // 连续记忆的开关不是普通配置：它决定 her_soul 这个工具在不在她的工具面上。
  // 关着时只回一句「没开」不够——工具说明每轮都写着，等于告诉她有一扇锁着的门
  // （2026-12-05，用户 m03565）。保存完当场挂/卸，不用重启。
  const beforeSoul = before?.config?.soul?.enabled === true
  const nextSoul = next?.soul?.enabled === true
  if (beforeSoul !== nextSoul) {
    const r = syncSoul(root, nextSoul)
    logLine('info', [
      'soul.enabled',
      beforeSoul ? 'on' : 'off',
      '->',
      nextSoul ? 'on' : 'off',
      `工具=${r.on ? '挂上' : '卸下'}${r.ok ? '' : '（宿主工具面还没就绪，下次启动生效）'}`,
    ], root)
  }
  const beforeScene = before?.config?.scene?.enabled === true
  const nextScene = next?.scene?.enabled === true
  if (beforeScene !== nextScene) {
    const r = syncScene(root, nextScene)
    logLine('info', [
      'scene.enabled',
      beforeScene ? 'on' : 'off',
      '->',
      nextScene ? 'on' : 'off',
      `工具=${r.on ? '挂上' : '卸下'}${r.ok ? '' : '（宿主工具面还没就绪，下次启动生效）'}`,
    ], root)
  }
  // 原文档案也决定 her_archive 在不在她手上；开关关着时不应留一扇锁着的门。
  const beforeArchive = before?.config?.archive?.enabled === true
  const nextArchive = next?.archive?.enabled === true
  if (beforeArchive !== nextArchive) {
    const r = syncArchive(root, nextArchive)
    logLine('info', [
      'archive.enabled',
      beforeArchive ? 'on' : 'off',
      '->',
      nextArchive ? 'on' : 'off',
      `工具=${r.on ? '挂上' : '卸下'}${r.ok ? '' : '（宿主工具面还没就绪，下次启动生效）'}`,
    ], root)
  }
  // 书架也决定 her_shelf 在不在她手上；默认关，关着时不注册、提示词里也不出现。
  const beforeShelf = before?.config?.shelf?.enabled === true
  const nextShelf = next?.shelf?.enabled === true
  if (beforeShelf !== nextShelf) {
    const r = syncShelf(root, nextShelf)
    logLine('info', [
      'shelf.enabled',
      beforeShelf ? 'on' : 'off',
      '->',
      nextShelf ? 'on' : 'off',
      `工具=${r.on ? '挂上' : '卸下'}${r.ok ? '' : '（宿主工具面还没就绪，下次启动生效）'}`,
    ], root)
  }
  // 开档案时补当前房（2026-12-10，用户 m10251）：只在这一刻补一次，
  // 之后靠实时帧和换房自动归档。不能在请求里等它读完——当前会话可能很长，
  // 设置页保存会超时；丢到下一个宏任务，失败只留日志。
  if (!beforeArchive && nextArchive && next?.archive?.backfillCurrent === true) {
    setTimeout(() => {
      backfillCurrent(root).then((r) => {
        // `backfillCurrent` 的几种失败分支没有 imported/skipped，TS 的联合类型
        // 不允许直接读；这里用 in 窄化，失败分支就按 0 / 原样原因记。
        const got = r && 'imported' in r ? Number(r.imported) || 0 : 0
        const why = r && 'skipped' in r && r.skipped ? r.skipped : r?.error || '未知原因'
        logLine('info', [
          'archive.backfillCurrent',
          r?.ok ? `补了 ${got} 轮` : `没补：${why}`,
          r?.pending !== undefined ? `待补 ${Number(r.pending) || 0}` : '',
        ], root)
      }).catch((err) => logLine('warn', ['archive.backfillCurrent 失败', String(err?.message || err)], root))
    }, 0)
  }
  const beforeProvider = JSON.stringify([before?.config?.archive?.provider, before?.config?.archive?.trillionChoice])
  const nextProvider = JSON.stringify([next?.archive?.provider, next?.archive?.trillionChoice])
  if (beforeProvider !== nextProvider) clearArchiveProviderCache()
  // her_soul / her_scene 是“挂上/卸下”的工具，不只是配置值。它们变了，白名单本身
  // 可能一个字都没动，但这一局 agent 的收窄名单必须重下；否则新挂上的工具在
  // 注册表里、在设置页里，却不在她手上（2026-12-06，用户 m06418 的 1.1.9 现场）。
  const toolVisibilityChanged = liveBefore.join('\n') !== herToolsNow().join('\n')
  const beforeAllow = JSON.stringify(before?.config?.tools?.allow ?? [])
  const nextAllow = JSON.stringify(next?.tools?.allow ?? [])
  // 上网类工具在不在她手上，看的是四颗开关（2026-12-06，用户 m01224 / m01651）。只比白名单
  // 会让「刚关掉允许上网」这一拍漏掉——名字没变，可那几件已经该从她眼前消失了。
  // `bili.sub` 是后补上的：只切「允许她读字幕」时 bili_sub 也该跟着走，漏了它就要等重启。
  // 抽成导出只为让回归测试直接盯这组判据（2026-12-06 复核就是在这里漏的）。
  const netSwitches = netSwitchesOf
  // 确认后仍记录被删除的有效名称，供权限变化排查。
  let shrankFrom = 0
  let shrankGone = []
  {
    const prev = (Array.isArray(before?.config?.tools?.allow) ? before.config.tools.allow : []).map(String)
    const now = new Set((Array.isArray(next?.tools?.allow) ? next.tools.allow : []).map(String))
    shrankGone = prev.filter((n) => !now.has(n) && (!knownNowSet || knownNowSet.has(n)))
    if (shrankGone.length) shrankFrom = prev.length
  }
  // 「插件报上来的工具自动放行」也当场换刀：关掉它，她手上那几件就该当场收走。
  const fromPluginsChanged = (before?.config?.tools?.fromPlugins !== false) !== (next?.tools?.fromPlugins !== false)
  let toolsLive = null
  if (beforeAllow !== nextAllow || fromPluginsChanged || netSwitches(before?.config) !== netSwitches(next) || toolVisibilityChanged) {
    try {
      const r = /** @type {any} */ (refreshToolRestrict({ extra: next?.tools?.allow ?? [], config: next }))
      toolsLive = { ok: r?.ok === true, deferred: r?.deferred?.length ?? 0 }
      const shrunk = shrankGone.length > 0
      const parts = shrunk
        ? [
            '白名单被收缩（已按 confirm 放行）：',
            `${shrankFrom} → ${(next?.tools?.allow ?? []).length}`,
            `少了 ${shrankGone.join('、')}`,
          ]
        : [
            'tools.allow 已当场生效',
            `allow=${(next?.tools?.allow ?? []).join(',') || '(空)'}`,
            ...(fromPluginsChanged ? [`fromPlugins=${next?.tools?.fromPlugins !== false ? 'on' : 'off'}`] : []),
          ]
      logLine(shrunk ? 'error' : 'info', [
        ...parts,
        `换刀=${r?.applied?.length ?? 0}`,
        r?.deferred?.length ? `延后=${r.deferred.length}` : '',
      ].filter(Boolean), root)
    } catch (err) {
      logLine('warn', ['白名单热更新没成（下次新建会话照样生效）：', String(/** @type {any} */ (err)?.message ?? err).slice(0, 200)], root)
    }
  }
  await refreshSelfDoc(root).catch(() => {})
  noteSpeakEnabled(speakOn(next))
  // 工具说明跟着「保留旧版」开关走：保存完就换文字，下一轮她读到的说明和盘上一致。
  noteKeepVersions(next?.works?.keepVersions !== false)
  const wasVisible = before?.config?.diary?.visible === true
  const nowVisible = next?.diary?.visible === true
  if (wasVisible !== nowVisible) {
    logLine('info', [
      'diary.visible',
      wasVisible ? 'on' : 'off',
      '->',
      nowVisible ? 'on' : 'off',
      `by=${Object.keys(patch).join(',')}`,
    ], root)
  }
  const beforePort = Number(before?.config?.bridge?.port) || 0
  const nextPort = Number(next?.bridge?.port) || 0
  if (beforePort !== nextPort) {
    try {
      // 等桥真正 listening 再回执，设置页才能立刻拿到地址，而不是把「还在起」说成「没起来」。
      await syncBridgePort(nextPort, '设置页')
    } catch (err) {
      logLine('warn', ['桥接投递口热更新没成：', String(/** @type {any} */ (err)?.message ?? err).slice(0, 200)], root)
    }
  }
  try {
    const c = /** @type {any} */ (next ?? {})
    const on = (/** @type {unknown} */ v) => (v === true ? 'on' : 'off')
    logLine('info', [
      'config',
      `by=${Object.keys(patch).join(',')}`,
      `bili=${on(c.bili?.enabled)}`,
      `comment=${on(c.comment?.enabled)}`,
      `perDay=${Number(c.comment?.perDay) || 0}`,
      `reply=${on(c.comment?.replyToReplies)}`,
      `browse=${on(c.browse?.enabled)}`,
      `proactive=${on(c.proactive?.enabled)}`,
      `bridge=${Number(c.bridge?.port) || 0}`,
    ], root)
  } catch { /* 快照失败不影响保存 */ }
  return reply(200, { ok: true, config: publicConfig(next), droppedTools, toolsLive, bridge: bridgeUrl() })
}

/**
 * @param {import('./types.js').ObserveEnv} env
 * @returns {import('./types.js').ObserveRouteEntry[]}
 */
export function buildConfigRoutes(env) {
  const { ctx, root, syncBridgePort } = env

  return [
    ['/config', async (req, res) => {
      if (req.method === 'GET') {
        const { config } = await loadConfig(root)
        const info = await configFileInfo(root)
        // privacyAuto（2026-12-04，用户 m01166）：这股会不会自己开保护，按他现在的配置与事件流算给界面看。
        // 设置页只在 privacy.sharedSession 是 null（他没表过态）时拿它决定开关亮不亮；
        // 他一点，那个键就成了 true/false，从此以他的为准。
        const auto = isSharedSession(config, await readEvents(root))
        // cue 的 GET 也按生效值给：旧配置可能只有总开关，界面拿原始对象会把
        // 三路新开关显示成关（2026-12-14，PR #244 回归）。保存仍只写补丁里的键。
        return send(res, 200, { config: { ...publicConfig(config), cue: cuePreferences(config.cue) }, file: info, privacyAuto: auto, bridge: bridgeUrl() })
      }
      if (req.method === 'POST' || req.method === 'PUT') {
        const body = await readBody(req)
        let patch
        try { patch = JSON.parse(body || '{}') } catch { return send(res, 400, { error: 'body 不是合法 JSON' }) }
        const result = await saveEnvironmentConfig(env, patch)
        return send(res, result.status, result.body)
      }
      send(res, 405, { error: 'method not allowed' })
    }],

    ['/tools', async (req, res) => {
      if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' })
      const known = knownToolNames(ctx)
      const { config } = await loadConfig(root).catch(() => ({ config: null }))
      return send(res, 200, {
        ok: Boolean(known && known.length),
        known: known ?? [],
        ownLayer: ownLayerNames(),
        blocked: blockedTools(),
        herTools: herToolsVisibleNow(config),
        herSceneTools: herSceneToolsNow(),
        plugins: pluginToolsReport(),
        ...toolsNowOf(),
      })
    }],

    ['/rules', async (req, res) => {
      if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' })
      const { events } = await readEvents(root).catch(() => ({ events: [] }))
      const { config } = await loadConfig(root)
      const model = deriveSelf(events, config)
      return send(res, 200, {
        layers: rulesByLayer(),
        status: ruleStatus(events, model, Date.now(), offerLimits(config)),
        history: offerHistory(events).slice(-20),
        pending: (() => {
          const p = pendingOffer(events, Date.now(), offerLimits(config))
          return p ? { id: p.id, rule: p.grant?.rule || '', why: p.text || '' } : null
        })(),
        offersOn: config?.rules?.offers !== false,
      })
    }],

    ['/decide', async (req, res) => {
      if (req.method !== 'POST') return send(res, 405, { error: 'method not allowed' })
      const raw = await readBody(req)
      let body
      try { body = JSON.parse(raw || '{}') } catch { return send(res, 400, { error: 'body 不是合法 JSON' }) }
      const verdict = body.verdict === 'approve' || body.verdict === 'reject' ? body.verdict : null
      if (!verdict) return send(res, 400, { error: 'verdict 只能是 approve 或 reject' })
      const { events } = await readEvents(root).catch(() => ({ events: [] }))
      const held = await loadConfig(root).catch(() => ({ config: null }))
      const p = pendingOffer(events, Date.now(), offerLimits(held.config ?? undefined))
      if (!p) return send(res, 409, { error: '现在没有待裁决的申请' })
      const r = await recordGrant(root, {
        offerId: p.id,
        rule: p.grant?.rule || '',
        verdict,
        reason: typeof body.reason === 'string' ? body.reason : '',
      })
      if (!r.ok) return send(res, 400, { error: r.error })
      return send(res, 200, { ok: true, verdict })
    }],
  ]
}
