/**
 * restrict-runtime.test.mjs —— 「她此刻手上有什么」各处说的是同一份（0.9.5 核对出的余项，接 #61 #64 #69）
 *
 * 收窄的名单在 DSH 启动那一刻算定；0.9.8（2026-11-11）起，设置页存白名单会当场换刀
 * （守卫、身份文档同一轮跟着换），手改 config.json 没有 watcher，仍要重启或再存一次才换。
 * 0.9.5 里另外几处各看各的：
 *   ① 身份文档存完设置就当场重写，白名单、梦、定时三段却按配置写——从存完到重启这段时间，
 *      文档说她有，她一伸手就是「这件事我做不到」；
 *   ② /tools 只给 herTools（按注册记录现算、不看梦的开关），不给守卫真用的名单，界面没法照实摆；
 *   ③ 自检拿配置的 allow 当「宿主认过」的证据，可 #61 之后宿主这次没有的名字会被剔出收窄名单；
 *   ④ view 不给 visible 的宿主上，外部名字照旧整份交给 restrict，一次都收不窄（#61 的老样子）；
 *   ⑤ her_dream 跟着「允许她记梦」走（#64），自检、身份文档都不能把白名单当成它的修法或来路。
 *
 * 这里都按真的调用链测：registerToolRestrict + agent/created，再走 writeSelfDoc / /config / /tools / runChecks。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { HER_TOOLS, FISH_TOOLS, registerToolRestrict, refreshToolRestrict, readRestrictState, currentAllowTools, visibleAllowTools, forgetBlockedTools, rememberKnownTools, rememberHerSession, toolsByConfig } from '../lib/restrict.js'
import { forgetRegisteredTools, noteRegisteredTool } from '../lib/toolreg.js'
import { writeSelfDoc, selfDocPath } from '../lib/selfdoc.js'
import { writeConfig } from '../lib/store.js'
import { normalizeConfig } from '../lib/settings.js'
import { DREAM_BRIEF, scheduleBrief } from '../lib/persona.js'
import { registerSoul, syncSoul } from '../lib/soul.js'
import { registerScene, syncScene } from '../lib/scene.js'
import { registerShelf, syncShelf } from '../lib/shelf.js'
import { registerObserve } from '../lib/observe.js'
import { runChecks } from '../lib/selfcheck.js'

const DREAM_LINE = DREAM_BRIEF.split('\n')[0]
const SCHEDULE_LINE = scheduleBrief(['schedule_create']).split('\n')[0]
// 2026-12-05（用户 m08747）：措辞从「{T}放行了这几样」改成「{T}还给了这几样」——
// 她要读的是「这是她的家当」，不是「谁批准了一项权限」。
const EXTRA_HEAD = '还给了这几样：'

/** 能 on / emit 的假插件 ctx（registerToolRestrict 只用这两样）。 */
function busCtx() {
  const listeners = new Map()
  return {
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, [])
      listeners.get(ev).push(fn)
      return () => {}
    },
    emit(ev, payload) {
      for (const fn of listeners.get(ev) ?? []) fn(payload)
    },
  }
}

/**
 * 一个像真宿主的 agent：restrict 遇到不认识的名字就抛错（宿主原文的报错形状），
 * view 给 restrictableNames，`visible: false` 时模仿老宿主不给 visible。
 * `own` 是她自己那一层的名字：view 的 visible 里有、restrictableNames 里没有，restrict 点不了名。
 * `viewMode`：'both' 两种都给；'visible-only' 只有 visible、没有 restrictableNames 的那一版老宿主；
 * 'none' 连 view 都不给（`bucket()` 里 catch 到、退回全量 allow 的那一支）。后两种是 2026-12-12 加的。
 * 'getall'：0.3.0 的形状——没有 `view`，只有 `getAll(scope)` 与 private `names(scope)`；
 * `getAll` 会在 restrict 成功后只返回被放行的名字（模拟真宿主「已过刀」的视图）。
 * 'getall-nonames'：同上，但 `names(scope)` 也拿不到（private 被藏起来的那一版），
 * 只能靠 `getAll` + `rememberFromView` 记下的旧名册。
 * （2026-12-13，DSH 0.3.0-rc.1 升级）
 * `restrictKnown`：restrict 实际认的名字（缺省同 `names()`）。真机上 view 报的 inherited 名单
 * 与 restrict 的校验不完全是一回事，用它造「view 说认得、restrict 当场抛」的那一拍（2026-12-12）。
 * `calls` 记**每一次** restrict 调用（含抛错的那些）——「第一拍就干净」和「先抛错再剔名重试」
 * 是两回事，只看 `sent` 分不出来。
 */
function hostAgent(cwd, names, { visible = true, own = [], viewMode = 'both', restrictKnown = null } = {}) {
  // 2026-11-22 起按会话 id 认人：这个假宿主的 id 固定是 s1，先记进台账。
  rememberHerSession('s1')
  const sent = []
  const calls = []
  const guards = []
  const ownSet = new Set(own)
  const visibleNow = new Set([...names(), ...ownSet])
  const agent = {
    session: { header: { cwd, id: 's1' } },    ctx: {
      effect() {},
      tools: {
        ...(viewMode === 'getall' || viewMode === 'getall-nonames'
          ? {
              getAll: () => [...visibleNow].map((n) => ({ name: n })),
              ...(viewMode === 'getall'
                ? { names: () => ({ restrictable: new Set(names()), known: new Set([...names(), ...own]) }) }
                : {}),
            }
          : {
              view: () => {
                if (viewMode === 'none') throw new Error('view() unavailable in this host build')
                if (!visible) return { restrictableNames: new Set(names()) }
                const table = new Map([...names(), ...own].map((n) => [n, {}]))
                if (viewMode === 'visible-only') return { visible: table }
                return { restrictableNames: new Set(names()), visible: table }
              },
            }),
        guard: (fn) => { guards.push(fn); return () => {} },
        restrict: ({ allow }) => {
          calls.push(allow.slice())
          const known = new Set(restrictKnown ? restrictKnown() : names())
          // 宿主原文的形状：**一口气列出全部**不认得的名字（不是只报第一个）。
          // 剔名重试要能一次剔干净，所以这里必须照真的那样写全。
          const unknown = allow.filter((n) => !known.has(n))
          if (unknown.length) {
            throw new Error(`tools.restrict() names unknown inherited tools ${unknown.map((n) => `"${n}"`).join(', ')}; known inherited tools: ${[...known].join(', ')}`)
          }
          sent.push(allow.slice())
          if (viewMode === 'getall' || viewMode === 'getall-nonames') {
            visibleNow.clear()
            for (const n of allow) visibleNow.add(n)
            for (const n of own) visibleNow.add(n)
          }
          return () => {}
        },
      },
    },
  }
  return { agent, sent, calls, guards }
}

/** 观测台路由用的假 ctx（同 test/p5.test.mjs）。 */
function observeCtx(root) {
  const routes = []
  const webServer = { register: (def) => { routes.push(def); return () => {} } }
  return {
    routes,
    get: (k) => (k === 'connection' ? { requestRejection: () => null } : k === 'webServer' ? webServer : undefined),
    webServer,
    tools: { register: () => {} },
    slots: { inject: () => {}, register: () => {} },
    effect: (fn) => fn(),
    on: () => {},
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    log: () => {},
    root,
  }
}

async function hit(routes, path, method = 'GET', body) {
  const route = routes.find((r) => String(r.path || '').endsWith(path))
  assert.ok(route, `要有 ${path} 路由`)
  const raw = body === undefined ? '' : JSON.stringify(body)
  let status = 0
  let payload = null
  await route.handler({
    method,
    url: `/dsh-fish${path}`,
    headers: { 'content-type': 'application/json', 'x-fish-webui': '1' },
    on: (ev, fn) => { if (ev === 'data' && raw) fn(Buffer.from(raw, 'utf8')); if (ev === 'end') fn() },
  }, {
    writeHead: (s) => { status = s },
    setHeader: () => {},
    end: (s) => { payload = s ? JSON.parse(s) : null },
  })
  return { status, payload }
}

/** restrict.js / toolreg.js 的进程内记账复位：同一进程连着跑别的测试文件时，别让上一条的注册、快照、被挡记录串进来。 */
function resetModuleState() {
  forgetRegisteredTools()
  rememberKnownTools([])
  forgetBlockedTools()
}

async function withRoot(fn) {
  resetModuleState()
  const root = await mkdtemp(join(tmpdir(), 'fish-restrict-runtime-'))
  const herDir = join(root, 'home')
  try {
    return await fn(root, herDir)
  } finally {
    resetModuleState()
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

const docOf = async (root) => readFile(selfDocPath(root), 'utf8')
const until = async (cond, ms = 2000) => {
  const end = Date.now() + ms
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 5))
}

// ---------------------------------------------------------------------------
// ① 身份文档：白名单、梦、定时三段，收窄开着时按运行中的名单写
// ---------------------------------------------------------------------------

test('存了新的白名单，当场就换刀：守卫立刻放行，身份文档同一轮就念出来（2026-11-11）', async () => {
  await withRoot(async (root, herDir) => {
    forgetBlockedTools()
    await writeConfig(normalizeConfig({}), root)
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, extra: [], dream: true, log: () => {} })
    const host = hostAgent(herDir, () => [...HER_TOOLS, 'her_say', 'bash', 'schedule_create'])
    bus.emit('agent/created', { agent: host.agent })
    assert.equal(host.sent.length, 1, '前提：这一局真收窄了')
    assert.match(host.guards[0]({ name: 'bash' }), /^这件事我做不到。/, '前提：存之前守卫挡着')

    const ctx = observeCtx(root)
    const obs = registerObserve(ctx, { root })
    try {
      // 设置页存白名单就是这一下：存完当场换刀，不用重启。
      const r = await hit(ctx.routes, '/config', 'POST', { tools: { restrict: true, allow: ['bash', 'schedule_create'] } })
      assert.equal(r.status, 200, JSON.stringify(r.payload))
      assert.deepEqual(r.payload.config.tools.allow, ['bash', 'schedule_create'], '前提：配置真的存进去了')
      assert.equal(r.payload.toolsLive?.ok, true, '回包要说换了刀，界面才能说「现在就生效」')

      const doc = await docOf(root)
      // 守卫当场就放行——不用等重启……
      assert.equal(host.guards[0]({ name: 'bash' }), undefined, '存完当场换刀，守卫立刻放行 bash')
      assert.equal(host.guards[0]({ name: 'schedule_create' }), undefined, '存完当场换刀，守卫立刻放行 schedule_create')
      // ……身份文档同一轮就得照实说她有，不能跟守卫说两样。
      assert.ok(doc.includes(`${EXTRA_HEAD}bash、schedule_create。`), `换刀之后身份文档要同步念出来：\n${doc}`)
      assert.ok(doc.includes(SCHEDULE_LINE), '定时那一段也该跟着挂上')
    } finally {
      obs?.dispose?.()
    }
  })
})

test('打开连续记忆：her_soul 当场挂上并重下收窄，她立刻能伸手（2026-12-06，用户 m06418）', async () => {
  await withRoot(async (root, herDir) => {
    await writeConfig(normalizeConfig({ tools: { restrict: true, allow: [] } }), root)
    // 启动时 her_soul 关着：注册记录里不该有它，收窄名单也不该有它。
    for (const n of HER_TOOLS.filter((x) => x !== 'her_soul')) noteRegisteredTool(n)
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, extra: [], dream: true, log: () => {} })
    const host = hostAgent(herDir, () => [...HER_TOOLS, 'her_soul'])
    bus.emit('agent/created', { agent: host.agent })
    assert.notEqual(host.guards[0]({ name: 'her_soul' }), undefined, '前提：关着时守卫拦着')

    // 设置页打开开关：syncSoul 挂工具，observe-config 必须顺手重下收窄。
    registerSoul({ tools: { register: () => () => {} } }, { root, enabled: false })
    const ctx = observeCtx(root)
    const obs = registerObserve(ctx, { root })
    try {
      const r = await hit(ctx.routes, '/config', 'POST', { soul: { enabled: true } })
      assert.equal(r.status, 200, JSON.stringify(r.payload))
      assert.equal(host.guards[0]({ name: 'her_soul' }), undefined, '打开之后守卫当场放行')
      assert.ok(host.sent.at(-1)?.includes('her_soul'), `收窄名单要重下给她：${JSON.stringify(host.sent.at(-1))}`)
    } finally {
      obs?.dispose?.()
      syncSoul(root, false)
    }
  })
})

test('打开画面：her_scene 注册并重下收窄，设置页不再报缺 output（2026-12-06，用户 m06418）', async () => {
  await withRoot(async (root, herDir) => {
    await writeConfig(normalizeConfig({ tools: { restrict: true, allow: [] } }), root)
    for (const n of HER_TOOLS.filter((x) => x !== 'her_scene')) noteRegisteredTool(n)
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, extra: [], dream: true, log: () => {} })
    const host = hostAgent(herDir, () => [...HER_TOOLS, 'her_scene'])
    bus.emit('agent/created', { agent: host.agent })

    registerScene({ tools: { register: () => () => {} } }, { root, enabled: false })
    const ctx = observeCtx(root)
    const obs = registerObserve(ctx, { root })
    try {
      const r = await hit(ctx.routes, '/config', 'POST', { scene: { enabled: true } })
      assert.equal(r.status, 200, JSON.stringify(r.payload))
      assert.equal(host.guards[0]({ name: 'her_scene' }), undefined, '打开之后守卫当场放行')
      assert.ok(host.sent.at(-1)?.includes('her_scene'), `收窄名单要重下给她：${JSON.stringify(host.sent.at(-1))}`)
    } finally {
      obs?.dispose?.()
      syncScene(root, false)
    }
  })
})

test('打开书架：her_shelf 当场挂上并重下收窄，关掉后当场卸下', async () => {
  await withRoot(async (root, herDir) => {
    await writeConfig(normalizeConfig({ tools: { restrict: true, allow: [] } }), root)
    for (const n of HER_TOOLS.filter((x) => x !== 'her_shelf')) noteRegisteredTool(n)
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, extra: [], dream: true, log: () => {} })
    const host = hostAgent(herDir, () => [...HER_TOOLS, 'her_shelf'])
    bus.emit('agent/created', { agent: host.agent })
    assert.notEqual(host.guards[0]({ name: 'her_shelf' }), undefined, '前提：书架关着时守卫拦着')

    registerShelf({ tools: { register: () => () => {} } }, { root, enabled: false })
    const ctx = observeCtx(root)
    const obs = registerObserve(ctx, { root })
    try {
      const on = await hit(ctx.routes, '/config', 'POST', { shelf: { enabled: true } })
      assert.equal(on.status, 200, JSON.stringify(on.payload))
      assert.equal(host.guards[0]({ name: 'her_shelf' }), undefined, '打开之后守卫当场放行')
      assert.ok(host.sent.at(-1)?.includes('her_shelf'), `收窄名单要重下给她：${JSON.stringify(host.sent.at(-1))}`)

      const off = await hit(ctx.routes, '/config', 'POST', { shelf: { enabled: false } })
      assert.equal(off.status, 200, JSON.stringify(off.payload))
      assert.notEqual(host.guards[0]({ name: 'her_shelf' }), undefined, '关掉之后守卫当场拦住')
      assert.ok(!host.sent.at(-1)?.includes('her_shelf'), '关掉之后的新名单里不再有 her_shelf')
    } finally {
      obs?.dispose?.()
      syncShelf(root, false)
    }
  })
})

test('启动时放行了、之后从配置里删掉：重启前她手上还有，身份文档照实说（#64 / 0.9.5）', async () => {
  await withRoot(async (root, herDir) => {
    await writeConfig(normalizeConfig({ tools: { restrict: true, allow: [] } }), root)
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, extra: ['bash', 'schedule_create'], dream: true, log: () => {} })
    const host = hostAgent(herDir, () => [...HER_TOOLS, 'her_say', 'bash', 'schedule_create'])
    bus.emit('agent/created', { agent: host.agent })
    assert.equal(host.guards[0]({ name: 'bash' }), undefined, '前提：守卫这一局放行 bash')

    await writeSelfDoc(root)
    const doc = await docOf(root)
    assert.ok(doc.includes(`${EXTRA_HEAD}bash、schedule_create。`), `运行中的白名单要念给她：\n${doc}`)
    assert.ok(doc.includes(SCHEDULE_LINE), '守卫放行着 schedule_create，定时那一段就该在')
  })
})

test('白名单里填了 her_say：工具注册前后，「还放行了这几样」那句不改口', async () => {
  await withRoot(async (root, herDir) => {
    // index.js 的顺序：先注册收窄、写身份文档，之后才注册工具（toolreg 的记账这时才有）。
    await writeConfig(normalizeConfig({ tools: { restrict: true, allow: ['her_say', 'bash'] } }), root)
    registerToolRestrict(busCtx(), { herDir, extra: ['her_say', 'bash'], dream: true, log: () => {} })
    await writeSelfDoc(root)
    const before = (await docOf(root)).split('\n').find((l) => l.includes(EXTRA_HEAD)) ?? ''
    assert.ok(before.includes('bash'), `前提：启动时那句念了白名单：${before}`)

    for (const n of [...FISH_TOOLS, 'her_say', 'bring_back']) noteRegisteredTool(n)
    await writeSelfDoc(root)
    const after = (await docOf(root)).split('\n').find((l) => l.includes(EXTRA_HEAD)) ?? ''
    assert.equal(after, before, '同一个进程、同一份守卫名单，那句话不能注册前一个说法、注册后另一个说法')
  })
})

test('白名单里填了她自己的名字（her_dream、her_say）：身份文档不念成「还放行了这几样」，梦那一段照旧跟开关走', async () => {
  await withRoot(async (root, herDir) => {
    // 关着梦启动，白名单里却填着 her_dream：守卫放行它，工具自己答「梦这一项关着」。
    // 身份文档要是写「还放行了这几样：her_dream」，就跟没写梦那一段、跟工具的回答自相矛盾。
    await writeConfig(normalizeConfig({ dream: { enabled: false }, tools: { restrict: true, allow: ['her_dream', 'her_say', 'bash'] } }), root)
    registerToolRestrict(busCtx(), { herDir, extra: ['her_dream', 'her_say', 'bash'], dream: false, log: () => {} })
    await writeSelfDoc(root)
    const doc = await docOf(root)
    const line = doc.split('\n').find((l) => l.includes(EXTRA_HEAD)) ?? ''
    assert.ok(line.includes('bash'), `别人的工具照旧念：${line}`)
    assert.ok(!/her_dream|her_say/.test(line), `她自己的名字不念成「另外还放行了」：${line}`)
    assert.ok(!doc.includes(DREAM_LINE), '梦关着，梦那一段不写')

    // 收窄关着时按配置写，同样不念她自己的名字。
    await writeConfig(normalizeConfig({ dream: { enabled: false }, tools: { restrict: false, allow: ['her_dream', 'bash'] } }), root)
    registerToolRestrict(busCtx(), { herDir, enabled: false, log: () => {} })
    await writeSelfDoc(root)
    const off = (await docOf(root)).split('\n').find((l) => l.includes(EXTRA_HEAD)) ?? ''
    assert.ok(off.includes('bash') && !off.includes('her_dream'), off)
  })
})

test('收窄关着时身份文档照旧按配置写（工具面没被收窄，也没有守卫）', async () => {
  await withRoot(async (root, herDir) => {
    await writeConfig(normalizeConfig({ tools: { restrict: false, allow: ['bash'] } }), root)
    registerToolRestrict(busCtx(), { herDir, enabled: false, log: () => {} })
    assert.equal(currentAllowTools(), null, '前提：收窄这一局没在管')
    await writeSelfDoc(root)
    const doc = await docOf(root)
    assert.ok(doc.includes(`${EXTRA_HEAD}bash。`), doc)
  })
})

test('关着梦启动、之后在设置页打开：重启前身份文档不写 her_dream，守卫也拦（#64 / 0.9.5）', async () => {
  await withRoot(async (root, herDir) => {
    forgetBlockedTools()
    await writeConfig(normalizeConfig({ dream: { enabled: false } }), root)
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, dream: false, log: () => {} })
    const host = hostAgent(herDir, () => [...HER_TOOLS, 'her_say'])
    bus.emit('agent/created', { agent: host.agent })
    assert.ok(!host.sent[0].includes('her_dream'), '前提：关着梦启动，名单里没有 her_dream')

    const ctx = observeCtx(root)
    const obs = registerObserve(ctx, { root })
    try {
      const r = await hit(ctx.routes, '/config', 'POST', { dream: { enabled: true } })
      assert.equal(r.status, 200, JSON.stringify(r.payload))
      const doc = await docOf(root)
      assert.match(host.guards[0]({ name: 'her_dream' }), /^这件事我做不到。/, '守卫要到重启才放 her_dream')
      assert.ok(!doc.includes(DREAM_LINE), `守卫还拦着 her_dream，身份文档不能先说她有：\n${doc}`)
    } finally {
      obs?.dispose?.()
    }
  })
})

test('开着梦启动：开关开着就写 her_dream，关掉当场不写（#64 的取舍不变）', async () => {
  await withRoot(async (root, herDir) => {
    await writeConfig(normalizeConfig({}), root)
    registerToolRestrict(busCtx(), { herDir, dream: true, log: () => {} })
    await writeSelfDoc(root)
    assert.ok((await docOf(root)).includes(DREAM_LINE), '开着梦启动，her_dream 在她手上')

    await writeConfig(normalizeConfig({ dream: { enabled: false } }), root)
    await writeSelfDoc(root)
    assert.ok(!(await docOf(root)).includes(DREAM_LINE), '关掉梦当场生效（工具自己也会答梦关着）')
  })
})

// ---------------------------------------------------------------------------
// ② /tools 把守卫真用的名单和真下给宿主的那份交给界面
// ---------------------------------------------------------------------------

test('/tools 交出 allowNow 与 effective：关着梦时没有 her_dream，宿主没有的 read_image 不算下过（#69 / 0.9.5）', async () => {
  await withRoot(async (root, herDir) => {
    forgetBlockedTools()
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, dream: false, log: () => {} })
    const names = HER_TOOLS.filter((n) => n !== 'read_image') // 没挂附件服务
    const host = hostAgent(herDir, () => names)
    bus.emit('agent/created', { agent: host.agent })
    assert.equal(host.sent.length, 1, '前提：照常收窄了')

    const ctx = observeCtx(root)
    const obs = registerObserve(ctx, { root })
    try {
      const { status, payload } = await hit(ctx.routes, '/tools')
      assert.equal(status, 200)
      assert.ok(Array.isArray(payload.allowNow), `/tools 要给守卫真用的那份：${JSON.stringify(payload)}`)
      assert.deepEqual(payload.allowNow, currentAllowTools())
      assert.ok(!payload.allowNow.includes('her_dream'), '关着梦启动，守卫名单里没有 her_dream')
      assert.ok(payload.herTools.includes('her_dream'), 'herTools 仍然说「哪些是她的」，语义不变')
      assert.ok(Array.isArray(payload.effective), '/tools 要给真下给宿主的那份')
      assert.deepEqual(payload.effective, host.sent[0])
      assert.ok(!payload.effective.includes('read_image'), '宿主没有的名字没下过')
      assert.deepEqual(payload.skipped, ['read_image'])
      assert.equal(payload.skippedSure, true, '给了 visible 的宿主上，没下的名字说得准是这次没有')
    } finally {
      obs?.dispose?.()
    }
  })
})

test('/tools：宿主没给 visible 时 skippedSure 是 false，界面跟自检一样不说定论', async () => {
  await withRoot(async (root, herDir) => {
    const bus = busCtx()
    const seen = []
    registerToolRestrict(bus, { herDir, dream: true, retryMs: 5, log: () => {}, onResult: (r) => seen.push(r) })
    const names = HER_TOOLS.filter((n) => n !== 'read_image')
    const host = hostAgent(herDir, () => names, { visible: false })
    bus.emit('agent/created', { agent: host.agent })
    await until(() => seen.some((r) => r.why === 'deferred' || r.why.startsWith('applied')), 1500)
    assert.ok(host.sent.length >= 1, '前提：收窄了')

    const ctx = observeCtx(root)
    const obs = registerObserve(ctx, { root })
    try {
      const { payload } = await hit(ctx.routes, '/tools')
      assert.deepEqual(payload.skipped, ['read_image'])
      assert.equal(payload.skippedSure, false, '分不清没注册还是在她自己那一层')
    } finally {
      obs?.dispose?.()
    }
  })
})

test('/tools：收窄关着时 allowNow 是 null（不知道 ≠ 一件都没有）', async () => {
  await withRoot(async (root, herDir) => {
    registerToolRestrict(busCtx(), { herDir, enabled: false, log: () => {} })
    const ctx = observeCtx(root)
    const obs = registerObserve(ctx, { root })
    try {
      const { payload } = await hit(ctx.routes, '/tools')
      assert.equal(payload.allowNow, null)
      assert.equal(payload.effective, null)
    } finally {
      obs?.dispose?.()
    }
  })
})

// ---------------------------------------------------------------------------
// ③ 自检看真下给宿主的那份
// ---------------------------------------------------------------------------

test('没挂附件服务、read_image 被剔出收窄名单：「看画面」报红，「手上的工具」按真下给宿主的数（#61 / 0.9.5）', async () => {
  await withRoot(async (root, herDir) => {
    forgetBlockedTools()
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, dream: true, log: () => {} })
    const names = HER_TOOLS.filter((n) => n !== 'read_image')
    const host = hostAgent(herDir, () => names)
    bus.emit('agent/created', { agent: host.agent })
    const R = readRestrictState()
    assert.ok(R.applied > 0 && R.allow.includes('read_image') && !R.effective.includes('read_image'), '前提：allow 里有、真下的没有')

    const res = await runChecks({
      root,
      config: normalizeConfig({}),
      host: {},
      tools: { get: (n) => (names.includes(n) ? { name: n } : undefined) },
      restrict: R,
      attachments: false,
      net: false,
    })
    const img = res.items.find((i) => i.id === 'read-image')
    assert.equal(img.ok, false, `宿主没有 read_image，「看画面」不能报绿：${img.detail}`)
    const tools = res.items.find((i) => i.id === 'tools')
    assert.ok(tools.detail.includes(`${R.effective.length} 个工具`), tools.detail)
    assert.ok(!tools.detail.includes(`${R.allow.length} 个工具`), `不能按配置的 allow 数：${tools.detail}`)
    assert.ok(tools.detail.includes('read_image 这台机器上这次没有'), tools.detail)
  })
})

test('read_image 真下过：「看画面」照旧报绿（宿主认过这个名字）', async () => {
  await withRoot(async (root, herDir) => {
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, dream: true, log: () => {} })
    const host = hostAgent(herDir, () => [...HER_TOOLS])
    bus.emit('agent/created', { agent: host.agent })
    const R = readRestrictState()
    const res = await runChecks({
      root,
      config: normalizeConfig({}),
      host: {},
      tools: { get: (n) => (n === 'read_image' ? undefined : { name: n }) },
      restrict: R,
      net: false,
    })
    const img = res.items.find((i) => i.id === 'read-image')
    assert.equal(img.ok, true, img.detail)
    assert.match(img.detail, /宿主认了 read_image/)
  })
})

test('read_image 在她自己那一层（看得见、restrict 点不了名）：「看画面」和「手上的工具」说的是同一件事', async () => {
  await withRoot(async (root, herDir) => {
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, dream: true, log: () => {} })
    const names = HER_TOOLS.filter((n) => n !== 'read_image')
    const host = hostAgent(herDir, () => names, { own: ['read_image'] })
    bus.emit('agent/created', { agent: host.agent })
    const R = readRestrictState()
    assert.ok(R.applied > 0 && !R.effective.includes('read_image') && !R.skipped.includes('read_image'), '前提：它在 own 层，没下给 restrict，也不算宿主没有')

    const res = await runChecks({
      root,
      config: normalizeConfig({}),
      host: {},
      tools: { get: (n) => (names.includes(n) ? { name: n } : undefined) },
      restrict: R,
      attachments: true,
      net: false,
    })
    const tools = res.items.find((i) => i.id === 'tools')
    assert.match(tools.detail, /read_image 在她自己那一层/, tools.detail)
    const img = res.items.find((i) => i.id === 'read-image')
    assert.equal(img.ok, true, img.detail)
    assert.ok(!img.detail.includes('查不准'), `「手上的工具」说她照样看得见 read_image，这里不能说查不准：${img.detail}`)
    assert.match(img.detail, /她自己那一层/, img.detail)
  })
})

test('关着梦启动、her_dream 被挡过：自检只指「允许她记梦」加重启，不叫人填白名单（#64：梦跟着开关走）', async () => {
  await withRoot(async (root, herDir) => {
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, dream: false, log: () => {} })
    const host = hostAgent(herDir, () => [...HER_TOOLS])
    bus.emit('agent/created', { agent: host.agent })
    assert.match(host.guards[0]({ name: 'her_dream' }), /^这件事我做不到。/, '前提：守卫拦了 her_dream')

    const check = (dream) => runChecks({
      root,
      config: normalizeConfig({ dream: { enabled: dream } }),
      host: {},
      tools: { get: (n) => ({ name: n }) },
      restrict: readRestrictState(),
      net: false,
    }).then((res) => res.items.find((i) => i.id === 'tools-blocked'))

    // 梦现在还关着：想让她记梦就打开开关再重启。
    const off = await check(false)
    assert.ok(off, '被挡过就要有这一项')
    assert.match(off.fix, /her_dream 是她自己的工具/, off.fix)
    assert.match(off.fix, /打开「允许她记梦」再重启 DSH/, off.fix)
    // 白名单里填 her_dream 会让守卫一直放行它，关掉梦也挡不住：修法里不能出现这条路。
    assert.ok(!/加进白名单|点进白名单/.test(off.fix), `her_dream 不走白名单：${off.fix}`)

    // 已经在设置页打开了梦：重启就回到她手上。
    const on = await check(true)
    assert.match(on.fix, /「允许她记梦」现在开着，重启 DSH 就回到她手上/, on.fix)
    assert.ok(!/加进白名单|点进白名单/.test(on.fix), on.fix)
  })
})

test('新启动时 her_say 已经在基线里（#84）：守卫不拦它，自检也不把它当被挡的', async () => {
  await withRoot(async (root, herDir) => {
    // index.js 的顺序：先注册收窄、工具后注册——这一刻还没有注册记录，靠 FISH_TOOLS 基线兜底。
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, dream: true, log: () => {} })
    for (const n of [...FISH_TOOLS, 'bring_back']) noteRegisteredTool(n)
    const host = hostAgent(herDir, () => [...HER_TOOLS, 'bring_back', 'web_search'])
    bus.emit('agent/created', { agent: host.agent })
    // 0.9.5 的坑：基线漏了 her_say，她每次重启都够不着自己那个工具（#84 已修）。
    // 这一条钉住「第一拍的名册里就有它」，防止改基线时又漏回去。
    assert.equal(host.guards[0]({ name: 'her_say' }), undefined, '前提：第一拍的名册里就有 her_say')
    assert.match(host.guards[0]({ name: 'web_search' }), /^这件事我做不到。/)

    const res = await runChecks({
      root,
      config: normalizeConfig({}),
      host: {},
      tools: { get: (n) => ({ name: n }) },
      restrict: readRestrictState(),
      net: false,
    })
    const blk = res.items.find((i) => i.id === 'tools-blocked')
    assert.match(blk.fix, /点一下 web_search 加进白名单/, `别人的工具单独点名：${blk.fix}`)
    assert.ok(!/her_say/.test(blk.fix + blk.detail), `her_say 没被挡，就不该出现在这条里：${blk.fix}`)
    assert.ok(!blk.fix.includes('her_dream'), '没挡过 her_dream 就不提它')
  })
})

// ---------------------------------------------------------------------------
// ④ view 不给 visible 的宿主：别人的名字按 restrictableNames 剔掉，照常收窄
// ---------------------------------------------------------------------------

test('老宿主（view 不给 visible）没有 read_image、白名单多一个没注册的名字：宽限几拍后照常收窄，不再一直延后到 deferred（#61 / 0.9.5）', async () => {
  await withRoot(async (root, herDir) => {
    const bus = busCtx()
    const seen = []
    const logs = []
    registerToolRestrict(bus, {
      herDir,
      extra: ['qq_send_message'],
      dream: true,
      retryMs: 5,
      retryMax: 15,
      log: (m) => logs.push(m),
      onResult: (r) => seen.push(r),
    })
    // 2026-12-06（用户 m01224）：bili_speak 跟着「发评论」开关走，默认关着就不在她手上。
    const names = toolsByConfig(HER_TOOLS, null).filter((n) => n !== 'read_image')
    const host = hostAgent(herDir, () => names, { visible: false })
    bus.emit('agent/created', { agent: host.agent })
    await until(() => seen.some((r) => r.why === 'deferred' || r.why.startsWith('applied')), 1500)

    assert.ok(host.sent.length >= 1, `应该收窄一次，而不是每拍都抛错直到 deferred：${seen.map((r) => r.why).join(',')}`)
    const sent = host.sent.at(-1)
    assert.ok(!sent.includes('read_image') && !sent.includes('qq_send_message'), '不在 restrictableNames 里的别人的名字不交给 restrict')
    for (const n of names) assert.ok(sent.includes(n), `${n} 是她的，一个都不能少`)
    assert.equal(host.guards[0]({ name: 'qq_send_message' }), undefined, '守卫照旧按配置放行：真在 own 层的她照样用得上')
    assert.ok(logs.some((m) => m.includes('qq_send_message') && m.includes('没交给它')), '剔掉的名字留一行日志，且不说成「这台机器上没有」')
  })
})

test('老宿主上外部名字比 agent/created 晚到一点：宽限里等到了就收进名单，不在第一拍剔掉', async () => {
  await withRoot(async (root, herDir) => {
    const bus = busCtx()
    const seen = []
    registerToolRestrict(bus, { herDir, extra: ['qq_send_message'], dream: true, retryMs: 40, retryMax: 15, log: () => {}, onResult: (r) => seen.push(r) })
    const own = [...HER_TOOLS]
    let names = own.slice()
    const host = hostAgent(herDir, () => names, { visible: false })
    // 桥的工具晚一点才注册（自家工具一开始就齐）。
    setTimeout(() => { names = [...own, 'qq_send_message'] }, 10)
    bus.emit('agent/created', { agent: host.agent })
    await until(() => seen.some((r) => r.why === 'applied-late'), 2000)

    assert.ok(host.sent.length >= 1, seen.map((r) => r.why).join(','))
    assert.ok(host.sent.some((s) => s.includes('qq_send_message') && s.includes('growth_commit')), `晚到一点的外部名字要等到、收进名单，不然这一局她调不到：${host.sent.at(-1)}`)
    // 负载高时 narrowed 的唯一回调可能比 applied-late 晚一点落到 seen 里；
    // 这里要证明的是「等到过完整名单」，不是「最后一拍恰好叫这个名字」。
    const late = seen.find((r) => r.why === 'applied-late')
    assert.ok(late, seen.map((r) => r.why).join(','))
    assert.ok(late.effective.includes('qq_send_message'))
  })
})

test('老宿主上自己的工具晚到：照旧等它们登记齐，晚到的外部名字宽限过后剔掉（#61 / 0.9.5）', async () => {
  await withRoot(async (root, herDir) => {
    const bus = busCtx()
    const seen = []
    // 档案默认关，her_archive 这一局不注册；它不在“她自己的工具晚到”的集合里。
    const own = HER_TOOLS.filter((n) => n !== 'read_image' && n !== 'her_archive')
    for (const n of own) noteRegisteredTool(n)
    registerToolRestrict(bus, { herDir, dream: true, retryMs: 5, retryMax: 30, log: () => {}, onResult: (r) => seen.push(r) })
    // 名字什么时候到，按「宿主被看了几眼」算，不按墙上的毫秒数算（2026-12-12 修抖动）：
    // 全量跑的时候机器一忙，20ms 的定时器会被推迟到 30 拍重试（5ms×30）全跑完才响，
    // 于是这一局只报出 narrowed-late，永远等不到 applied-late。改成第 3 次 view 才看见
    // 它们——「晚到」的意思本来就是「晚于第一拍」，不依赖计时器快慢。
    let names = ['web_search']
    let views = 0
    const host = hostAgent(herDir, () => {
      views += 1
      if (views >= 3) names = [...own, 'web_search']
      return names
    }, { visible: false })
    bus.emit('agent/created', { agent: host.agent })
    await until(() => seen.some((r) => r.why === 'applied-late'), 2000)

    assert.ok(host.sent.length >= 1)
    assert.ok(host.sent.some((s) => s.includes('growth_commit')), '自己的工具到了才收，不能少')
    assert.ok(host.sent.every((s) => !s.includes('read_image')), '一直没来的 read_image 剔掉')
    const late = seen.find((r) => r.why === 'applied-late')
    assert.ok(late, seen.map((r) => r.why).join(','))
    assert.ok(late.effective.includes('growth_commit'))
  })
})

test('收窄关着时，她这一局真看得见的工具仍然答得出（#58 的遗留，2026-11-09）', async () => {
  await withRoot(async (root, herDir) => {
    await writeConfig(normalizeConfig({ tools: { restrict: false, allow: ['read_image'] } }), root)
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, enabled: false, log: () => {} })
    assert.equal(visibleAllowTools(), null, '还没见到她的 agent：不知道，不筛')
    // 宿主这一局给的是「她自己那几样（没有 read_image）+ 一个外部工具」，
    // 白名单里写的 read_image 只是配置，不算到手。
    const host = hostAgent(herDir, () => [...HER_TOOLS.filter((n) => n !== 'read_image'), 'web_search'])
    bus.emit('agent/created', { agent: host.agent })
    assert.equal(currentAllowTools(), null, '前提：收窄关着，白名单不是答案')
    const vis = visibleAllowTools()
    assert.ok(Array.isArray(vis), '见到 agent 之后要给得出工具表')
    assert.ok(vis.includes('web_search') && vis.includes('her_note'), JSON.stringify(vis))
    assert.ok(!vis.includes('read_image'), '白名单里有、宿主没给的名字不算她手上有')
  })
})

// ---------------------------------------------------------------------------
// ⑤ 宿主当场拒收的名字：剔掉、重试一次，不许整条刀失效（1.3.3，2026-12-12，用户 m01235）
//
// 真机报告《工具收窄失败》：白名单里夹着一个宿主不认识的名字（可选功能关着时没注册的、
// 手抄时拼错的），宿主抛 `names unknown inherited tools …`，整批拒绝，一条刀都下不成，
// 她那一局退回全量工具表。用户看到的只是「工具变少了」，日志里只有宿主的内部报错形状。
// 三条：① 只给 visible 的老宿主也要剔；② 连 view 都不给的那一支也要剔；
// ③ 剔完要把「真下成了哪一份」报出去，并且给一句人话，不是宿主原文。
// ---------------------------------------------------------------------------

test('宿主当场拒收一个名字：剔掉它、用剩下的重试一次，照样收窄（2026-12-12，用户 m01235）', async () => {
  await withRoot(async (root, herDir) => {
    const bus = busCtx()
    const seen = []
    const logs = []
    // 只给 visible、不给 restrictableNames 的老宿主：bucket() 走 named=false 那一支，
    // 以前是 `allow.slice()` 整份上（白名单里填的东西一件不落交给 restrict）。
    const names = HER_TOOLS.filter((n) => n !== 'read_image')
    registerToolRestrict(bus, {
      herDir,
      extra: ['web_serch'],
      dream: true,
      log: (m) => logs.push(m),
      onResult: (r) => seen.push(r),
    })
    // 白名单里的 web_serch 是拼错的名字：我们这边认它（用户明示填的），
    // restrict 那边不认——宿主整批拒收。
    const host = hostAgent(herDir, () => names, { viewMode: 'visible-only' })
    bus.emit('agent/created', { agent: host.agent })
    await until(() => seen.some((r) => r.ok && r.applied > 0), 2000)

    const ok = seen.find((r) => r.ok && r.applied > 0)
    assert.ok(ok, `要下成一把刀，不能整条失效：${JSON.stringify(seen.map((r) => [r.ok, r.why, r.applied]))}`)
    assert.ok(host.calls.length >= 2, '第一拍被拒、剔名后重试一次 —— 真下过两次')
    assert.ok(host.calls[0].includes('web_serch'), '第一拍带着那个名字')
    assert.ok(host.sent.length >= 1, '剔名之后真下成了')
    // 剔名后交给宿主的那一份：不该再有 web_serch；第一拍带的其余名字一件不少。
    const sent = host.sent.at(-1)
    assert.ok(!sent.includes('web_serch'), `不认得的名字不该再交下去：${JSON.stringify(sent)}`)
    // 这个假宿主的 known 里没有 read_image，所以第一拍被拒的是 read_image + web_serch 两个；
    // 重试这一份必须是「第一拍剔掉宿主点名的那些名字，别的原样」。
    assert.deepEqual([...sent].sort(), host.calls[0].filter((n) => n !== 'web_serch' && n !== 'read_image').sort(), `重试这一份 = 第一拍剔掉被点名的那几个，别的原样｜sent=${sent.join(',')}`)
    assert.ok(sent.includes('her_note') && sent.includes('her_recall'), sent.join(','))
    assert.ok(!ok.effective.includes('web_serch'), '报出去的 effective 是剔名后真下的那一份')
    assert.ok(ok.effective.includes('her_note'), ok.effective.join(','))
    // 日志要留一行（不是 debug）：她手上少了一件，事后得查得出为什么。
    assert.ok(logs.some((m) => m.includes('web_serch') && m.includes('剔掉')), logs.join('\n'))
  })
})

test('连 view 都不给的老宿主：白名单里夹着不认得的名字，也照剔照收（2026-12-12，用户 m01235）', async () => {
  await withRoot(async (root, herDir) => {
    const bus = busCtx()
    const seen = []
    const logs = []
    registerToolRestrict(bus, {
      herDir,
      extra: ['bridge_ping'],
      dream: true,
      log: (m) => logs.push(m),
      onResult: (r) => seen.push(r),
    })
    // viewMode 'none'：宿主连 view 都不给，bucket() 里退回全量 allow。
    const host = hostAgent(herDir, () => [...HER_TOOLS], { viewMode: 'none' })
    bus.emit('agent/created', { agent: host.agent })
    await until(() => seen.some((r) => r.ok && r.applied > 0), 2000)

    const ok = seen.find((r) => r.ok && r.applied > 0)
    assert.ok(ok, `要下成一把刀：${JSON.stringify(seen.map((r) => [r.ok, r.why, r.applied, r.failed]))}`)
    assert.ok(host.sent.length >= 1, host.calls.map((c) => c.length).join(','))
    assert.ok(!host.sent.at(-1).includes('bridge_ping'), JSON.stringify(host.sent.at(-1)))
    assert.ok(ok.effective.includes('her_recall'), ok.effective.join(','))
    assert.ok(logs.some((m) => m.includes('bridge_ping')), '剔掉谁要留一行，别静悄悄')
  })
})

test('宿主报错点名好几个：一次全剔，不留半个（2026-12-12，用户 m01235）', async () => {
  await withRoot(async (root, herDir) => {
    const bus = busCtx()
    const seen = []
    registerToolRestrict(bus, {
      herDir,
      extra: ['web_serch', 'her_arcive'],
      dream: true,
      log: () => {},
      onResult: (r) => seen.push(r),
    })
    const host = hostAgent(herDir, () => [...HER_TOOLS], { visible: false, restrictKnown: () => HER_TOOLS.filter((n) => !['her_soul', 'her_archive'].includes(n)) })
    bus.emit('agent/created', { agent: host.agent })
    await until(() => seen.some((r) => r.ok && r.applied > 0), 2000)

    const ok = seen.find((r) => r.ok && r.applied > 0)
    assert.ok(ok, JSON.stringify(seen.map((r) => [r.ok, r.why, r.failed])))
    const sent = host.sent.at(-1)
    for (const bad of ['web_serch', 'her_arcive', 'her_soul', 'her_archive']) {
      assert.ok(!sent.includes(bad), `${bad} 不认得，不该出现在刀里：${JSON.stringify(sent)}`)
    }
  })
})

test('0.3.0 只剩 tools.getAll：冷启动第一拍就收窄，fish 自己的名字不交给 restrict（2026-12-13）', async () => {
  await withRoot(async (root, herDir) => {
    await writeConfig(normalizeConfig({}), root)
    const bus = busCtx()
    const logs = []
    registerToolRestrict(bus, { herDir, extra: [], dream: true, log: (m) => logs.push(m) })
    // 0.3.0 的 names(scope) 只报 inherited；鱼自己的工具在 own 层，visible 里看得见、restrict 点不了名。
    const host = hostAgent(herDir, () => ['read_image', 'bash', 'schedule_create'], { viewMode: 'getall', own: [...FISH_TOOLS] })
    bus.emit('agent/created', { agent: host.agent })
    await until(() => host.sent.length > 0, 2000)

    assert.equal(host.sent.length, 1, `${logs.join('\n')}\n${host.calls.map((c) => JSON.stringify(c)).join('\n')}`)
    const sent = host.sent[0]
    assert.ok(sent.includes('read_image'), JSON.stringify(sent))
    for (const n of FISH_TOOLS) {
      assert.ok(!sent.includes(n), `${n} 是自家 own 层，不该交给 restrict：${JSON.stringify(sent)}`)
    }
    assert.match(host.guards[0]({ name: 'bash' }), /^这件事我做不到。/)
  })
})

test('0.3.0 热更新放宽白名单：旧刀裁窄了 getAll，也能用 names() 点出新名字（2026-12-13）', async () => {
  await withRoot(async (root, herDir) => {
    const cfg = normalizeConfig({ tools: { restrict: true, allow: ['schedule_create'] } })
    await writeConfig(cfg, root)
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, extra: ['schedule_create'], dream: true, log: () => {} })
    const host = hostAgent(herDir, () => ['read_image', 'bash', 'schedule_create'], { viewMode: 'getall', own: [...FISH_TOOLS] })
    bus.emit('agent/created', { agent: host.agent })
    await until(() => host.sent.length === 1, 2000)
    assert.ok(host.sent[0].includes('schedule_create'), JSON.stringify(host.sent))

    const next = normalizeConfig({ tools: { restrict: true, allow: ['schedule_create', 'bash'] } })
    const r = refreshToolRestrict({ extra: ['schedule_create', 'bash'], config: next })
    assert.equal(r.ok, true)
    await until(() => host.sent.length === 2, 2000)
    assert.equal(host.sent.length, 2, JSON.stringify(r))
    assert.ok(host.sent[1].includes('schedule_create'), JSON.stringify(host.sent[1]))
    assert.ok(host.sent[1].includes('bash'), JSON.stringify(host.sent[1]))
  })
})

test('0.3.0 连 names() 都拿不到：靠 getAll 之后记住的名册，热更新也能放宽（2026-12-13）', async () => {
  await withRoot(async (root, herDir) => {
    const cfg = normalizeConfig({ tools: { restrict: true, allow: ['schedule_create'] } })
    await writeConfig(cfg, root)
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, extra: ['schedule_create'], dream: true, log: () => {} })
    const host = hostAgent(herDir, () => ['read_image', 'bash', 'schedule_create'], { viewMode: 'getall-nonames', own: [...FISH_TOOLS] })
    bus.emit('agent/created', { agent: host.agent })
    await until(() => host.sent.length === 1, 2000)

    const next = normalizeConfig({ tools: { restrict: true, allow: ['schedule_create', 'bash'] } })
    const r = refreshToolRestrict({ extra: ['schedule_create', 'bash'], config: next })
    assert.equal(r.ok, true)
    await until(() => host.sent.length === 2, 2000)
    assert.equal(host.sent.length, 2, JSON.stringify(r))
    assert.ok(host.sent[1].includes('schedule_create'), JSON.stringify(host.sent[1]))
    assert.ok(host.sent[1].includes('bash'), JSON.stringify(host.sent[1]))
  })
})
