/**
 * plugin-tools.test.mjs —— 插件自己报名，她就能用（`dsh-fish/tools` 事件）
 *
 * 起因：工具面收窄缺省开着，装了 fish-bridge、fish-live 的人得自己把工具名抄进白名单，
 * 抄漏了她只会答「这件事我做不到」。现在插件报名字，这边现问现用。
 *
 * 要守的几件事：
 *   ① 收什么、不收什么：形状不对的、能跑命令改文件的、另有规矩管着的名字，谁报都不放；
 *   ② 每次现问：插件比会话晚加载、中途卸载、改主意，下一次伸手就按新的来；
 *   ③ 只对她自己的会话：别人的会话、她派出去的子会话不因此多一件工具；
 *   ④ 只有主人和她自己起头的那几轮能用；别人的、认不清的只能更少，`im_send`、`compress` 和直播要用的那几样除外；
 *   ⑤ 提示词：名单没变就逐字节不变；
 *   ⑥ 开关关掉，回到只看白名单。
 *
 * 都按真的调用链测：registerToolRestrict + agent/created，再从守卫、提示词、/config、/tools 看结果。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  HER_TOOLS, OPTIONAL_LEDGER_TOOLS, blockedTools, currentAllowTools, currentToolSurface, forgetBlockedTools, knownToolNames,
  pluginToolsReport, recheckToolRestrict, refreshToolRestrict, registerToolRestrict, rememberHerSession, rememberKnownTools,
  toolSurfaceFor, toolSurfaceText,
} from '../lib/restrict.js'
import {
  LIVE_TURN_TOOLS, NEVER_AUTO_PREFIXES, NEVER_AUTO_TOOLS, NEVER_HELD_TOOLS, PLUGIN_TOOLS_EVENT, askPluginTools, endTurnVoices,
  heldThisTurn, neverAuto, noteTurnVoice, resetPluginTools, voiceOf,
} from '../lib/plugin-tools.js'
import { registerMemoryTools } from '../lib/memory-events.js'
import { forgetRegisteredTools } from '../lib/toolreg.js'
import { DEFAULTS, normalizeConfig, sanitizeToolNames, validateToolNames } from '../lib/settings.js'
import { readConfig, writeConfig } from '../lib/store.js'
import { registerObserve } from '../lib/observe.js'
import { runChecks } from '../lib/selfcheck.js'
import { SETTINGS_GROUPS } from '../lib/webui/settings-schema.js'

const GATE = Symbol.for('fish-ledger/bridge-gate')

/**
 * 假事件总线，照宿主的规矩：每个监听器都跑完，再把同步抛出来的错合成一个抛出来。
 */
function busCtx() {
  const listeners = new Map()
  return {
    on(ev, fn) {
      const list = listeners.get(ev) ?? []
      listeners.set(ev, [...list, fn])
      return () => listeners.set(ev, (listeners.get(ev) ?? []).filter((x) => x !== fn))
    },
    emit(ev, ...args) {
      const errors = []
      for (const fn of listeners.get(ev) ?? []) {
        try { fn(...args) } catch (err) { errors.push(err) }
      }
      if (errors.length) throw new AggregateError(errors, '有监听器抛错')
    },
  }
}

/**
 * 像真宿主那样分两层的 agent：
 *   `names()` 是继承来的（restrict 点得了名、收窄之后看不见的那些），
 *   `own()` 是她自己那一层（收窄管不着，只有守卫能拦）。
 * 她的会话缺省正在跑主人起头的一轮；要别的，用 noteTurnVoice / endTurnVoices 改。
 */
function hostAgent(cwd, { id = 's1', names, own = () => [], hers = true } = {}) {
  if (hers) {
    rememberHerSession(id)
    noteTurnVoice(id, 'own')
  }
  const knives = []
  const guards = []
  const agent = {
    session: { header: { cwd, id } },
    ctx: {
      effect() {},
      tools: {
        view: () => {
          const all = names()
          const seen = knives.length ? all.filter((n) => knives.every((k) => (k.allow ? k.allow.includes(n) : !k.deny.includes(n)))) : all
          return {
            restrictableNames: new Set(all),
            visible: new Map([...seen, ...own()].map((n) => [n, {}])),
          }
        },
        guard: (fn) => { guards.push(fn); return () => {} },
        restrict: (spec) => {
          const unknown = (spec.allow ?? spec.deny).filter((n) => !names().includes(n))
          if (unknown.length) throw new Error(`tools.restrict() names unknown inherited tools ${unknown.map((n) => `"${n}"`).join(', ')}`)
          knives.push(spec)
          return () => { const i = knives.indexOf(spec); if (i >= 0) knives.splice(i, 1) }
        },
      },
    },
  }
  return {
    agent,
    knives,
    guards,
    call: (name, by = agent) => guards.length ? guards[0]({ name, agent: by }) : undefined,
    seen: () => [...agent.ctx.tools.view().visible.keys()],
  }
}

function reset() {
  forgetRegisteredTools()
  rememberKnownTools([])
  forgetBlockedTools()
  resetPluginTools()
  delete globalThis[GATE]
}

async function withRoot(fn) {
  reset()
  const root = await mkdtemp(join(tmpdir(), 'fish-plugin-tools-'))
  try {
    return await fn(root, join(root, 'home'))
  } finally {
    reset()
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

/** 收窄开着、她那条会话建好。`extra`、`config` 照启动时的样子给。 */
function boot(herDir, { names = [], own = () => [], extra = [], fromPlugins = true, log = () => {}, bus = busCtx(), id = 's1' } = {}) {
  const config = normalizeConfig({ tools: { allow: extra, fromPlugins } })
  registerToolRestrict(bus, { herDir, extra, dream: true, log, config })
  const host = hostAgent(herDir, { id, names: () => [...HER_TOOLS, ...(typeof names === 'function' ? names() : names)], own })
  bus.emit('agent/created', { agent: host.agent })
  return { bus, host, config }
}

const refused = (r) => typeof r === 'string' && r.startsWith('这件事我做不到。')

// ---------------------------------------------------------------------------
// ① 问和收
// ---------------------------------------------------------------------------

test('问一遍：带着宿主原样的会话 id，名字去重排好序，记得是谁报的', () => {
  const bus = busCtx()
  let got = null
  bus.on(PLUGIN_TOOLS_EVENT, (ask) => {
    got = ask
    ask.add('fish-live', ['live_say', 'live_end'])
    ask.add('fish-live', ['live_say'])
  })
  bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('fish-bridge', ['im_send', 'live_say']))
  const r = askPluginTools(bus, 'session-abc')
  assert.equal(PLUGIN_TOOLS_EVENT, 'dsh-fish/tools', '事件名是跟别的插件约好的，不能改')
  assert.equal(got.sessionId, 'session-abc', '会话 id 原样给，不抹前缀')
  assert.ok(Object.isFrozen(got), '传出去的对象是冻住的，别的插件改不了')
  assert.deepEqual(r.names, ['im_send', 'live_end', 'live_say'])
  assert.deepEqual(r.reports.filter((x) => x.from === 'fish-live').map((x) => x.name), ['live_end', 'live_say'])
  assert.deepEqual(r.reports.filter((x) => x.from === 'fish-bridge').map((x) => x.name), ['im_send', 'live_say'])
})

test('形状不对的名字丢掉，好名字照收；短名太长的截短', () => {
  const bus = busCtx()
  bus.on(PLUGIN_TOOLS_EVENT, (ask) => {
    ask.add('x'.repeat(200), ['ok_tool', '', ' ', 'a b', '一句话', 'x'.repeat(129), null, 7, { name: 'y' }, 'Dot.and-dash_1'])
    ask.add('not-array', 'live_say')
    ask.add('nothing')
  })
  const r = askPluginTools(bus, 's1')
  assert.deepEqual(r.names, ['Dot.and-dash_1', 'ok_tool'])
  assert.equal(r.reports[0].from.length, 64)
})

test('能跑命令、改文件、装插件、开终端的名字，谁报都不收；大小写不同也一样', () => {
  const bus = busCtx()
  const bad = [...NEVER_AUTO_TOOLS, ...NEVER_AUTO_PREFIXES.map((p) => `${p}x`), 'Bash', 'MCP__files__write']
  for (const n of ['bash', 'pwsh', 'powershell', 'cmd', 'shell', 'write', 'edit', 'apply_patch', 'multi_edit',
    'plugin_manager', 'subagent', 'subagent_fork', 'workflow', 'run_code', 'python', 'node', 'terminal_x', 'job_x', 'mcp__x']) {
    assert.ok(bad.includes(n), `约好的名单里要有 ${n}`)
    assert.equal(neverAuto(n), true, n)
  }
  assert.equal(neverAuto('live_say'), false, '对照：普通名字不算')
  assert.equal(neverAuto('job'), false, '对照：前缀要带下划线')
  const said = []
  bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('某插件', [...bad, 'live_say']))
  const r = askPluginTools(bus, 's1', { log: (m) => said.push(m) })
  assert.deepEqual(r.names, ['live_say'])
  assert.equal(r.reports.filter((x) => x.why === 'never').length, bad.length, '没收的也要记着是谁报的，设置页要列')
  assert.ok(said.some((m) => m.includes('bash') && m.includes('tools.allow')), `日志要说清怎么给：${said[0]}`)
  const n = said.length
  askPluginTools(bus, 's1', { log: (m) => said.push(m) })
  assert.equal(said.length, n, '同一句话只说一次，别把日志刷满')
})

test('有插件抛错：别的插件报的照收，日志记一次', () => {
  const bus = busCtx()
  const said = []
  bus.on(PLUGIN_TOOLS_EVENT, (ask) => { ask.add('坏插件', ['half_done']); throw new Error('没准备好') })
  bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('fish-bridge', ['im_send']))
  assert.deepEqual(askPluginTools(bus, 's1', { log: (m) => said.push(m) }).names, ['half_done', 'im_send'])
  askPluginTools(bus, 's1', { log: (m) => said.push(m) })
  assert.equal(said.length, 1)
  assert.match(said[0], /没准备好/)
})

test('问完就收口：晚到的报名不算；没有 emit、没有会话 id 时当作没人报', async () => {
  const bus = busCtx()
  let late = null
  bus.on(PLUGIN_TOOLS_EVENT, (ask) => { late = Promise.resolve().then(() => ask.add('慢插件', ['late_tool'])) })
  const r = askPluginTools(bus, 's1')
  await late
  assert.deepEqual(r, { names: [], reports: [] })
  assert.deepEqual(askPluginTools({}, 's1').names, [])
  assert.deepEqual(askPluginTools(bus, '').names, [])
})

// ---------------------------------------------------------------------------
// ② 她自己的会话：报了就能用，说收就收
// ---------------------------------------------------------------------------

test('插件报了名：继承来的看得见、自己那层的守卫放行，都不用写进白名单', async () => {
  await withRoot(async (_root, herDir) => {
    const bus = busCtx()
    bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('trillion-context', ['compress', 'acp_status']))
    bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('fish-bridge', ['im_send']))
    const { host } = boot(herDir, { bus, names: ['compress', 'acp_status', 'subagent', 'write'], own: () => ['im_send', 'qq'] })
    assert.ok(host.seen().includes('compress'), '继承来的那件要进收窄名单，不然她看不见')
    assert.ok(!host.seen().includes('subagent') && !host.seen().includes('write'), '没人报的照旧收着')
    assert.equal(host.call('compress'), undefined)
    assert.equal(host.call('im_send'), undefined, '自己那层的靠守卫放行')
    assert.ok(refused(host.call('qq')), '同一座桥没报的那件照旧拦')
    assert.ok(currentAllowTools().includes('im_send') && currentAllowTools().includes('compress'), '「她手上有什么」跟着算')
    assert.ok(!currentAllowTools().includes('qq'))
  })
})

test('报了 bash、她自己关掉的工具、闹钟、记忆后端的工具：都不会从这条路放出来', async () => {
  await withRoot(async (_root, herDir) => {
    const drop = registerMemoryTools('demo', ['demo_memory_find'])
    try {
      const bus = busCtx()
      const names = ['bash', 'mcp__fs__write', 'schedule_create', 'demo_memory_find', 'her_dream', 'bring_back', 'ok_tool']
      bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('某插件', names))
      registerToolRestrict(bus, { herDir, extra: [], dream: false, log: () => {}, config: normalizeConfig({ dream: { enabled: false }, tools: { fromPlugins: true } }) })
      const host = hostAgent(herDir, { names: () => [...new Set([...HER_TOOLS, ...names])] })
      bus.emit('agent/created', { agent: host.agent })
      for (const n of names.slice(0, -1)) {
        assert.ok(refused(host.call(n)), `${n} 不能因为有人报名就放行`)
        assert.ok(!host.seen().includes(n), `${n} 也不该看得见`)
      }
      assert.equal(host.call('ok_tool'), undefined, '对照：同一次报的普通名字照放')
      const tools = Object.fromEntries(pluginToolsReport().groups[0].tools.map((t) => [t.name, t.state]))
      assert.equal(tools.bash, 'never')
      assert.equal(tools.schedule_create, 'reserved')
      assert.equal(tools.her_dream, 'reserved')
      assert.equal(tools.demo_memory_find, 'reserved')
      assert.equal(tools.ok_tool, 'on')
    } finally {
      drop()
    }
  })
})

test('主人自己写进白名单的 bash 照旧放行：不放的只是「自动」那条路', async () => {
  await withRoot(async (_root, herDir) => {
    const { host } = boot(herDir, { names: ['bash'], extra: ['bash'] })
    assert.equal(host.call('bash'), undefined)
  })
})

test('插件比会话晚加载、中途卸载：守卫下一次就按新的来，提示词和看得见的名单在下一轮跟上', async () => {
  await withRoot(async (_root, herDir) => {
    const have = []
    const { bus, host } = boot(herDir, { names: () => have, own: () => (have.includes('compress') ? ['im_send'] : []) })
    assert.ok(refused(host.call('im_send')), '前提：还没装')

    have.push('compress')
    const off = bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('晚来的', ['im_send', 'compress']))
    assert.equal(host.call('im_send'), undefined, '装上就能用，不用重开会话')
    recheckToolRestrict()
    assert.ok(host.seen().includes('compress'), '下一轮开头对一次名册，看得见的名单补上')
    assert.match(toolSurfaceFor(host.agent, { herDir }), /compress、im_send/)

    off()
    assert.ok(refused(host.call('im_send')), '卸载当场就收')
    assert.ok(refused(host.call('compress')), '还在看得见的名单里也一样拦')
    recheckToolRestrict()
    assert.ok(!host.seen().includes('compress'), '看得见的名单跟着收回去')
    assert.doesNotMatch(toolSurfaceFor(host.agent, { herDir }), /碰到的[^\n]*(?:compress|im_send)/)
  })
})

test('名单没变，提示词逐字节不变；谁先报、怎么排都一样', async () => {
  await withRoot(async (_root, herDir) => {
    let order = [['b-plugin', ['zz_tool', 'im_send']], ['a-plugin', ['compress']]]
    const bus = busCtx()
    bus.on(PLUGIN_TOOLS_EVENT, (ask) => { for (const [f, n] of order) ask.add(f, n) })
    const { host } = boot(herDir, { bus, names: ['zz_tool', 'compress'], own: () => ['im_send'] })
    const a = toolSurfaceFor(host.agent, { herDir })
    order = [['a-plugin', ['compress']], ['b-plugin', ['im_send', 'zz_tool']]]
    recheckToolRestrict()
    assert.equal(toolSurfaceFor(host.agent, { herDir }), a)
    assert.match(a, /compress、im_send、zz_tool/, '按名字排，不按报名的先后')
    order = [['a-plugin', ['compress']]]
    recheckToolRestrict()
    assert.notEqual(toolSurfaceFor(host.agent, { herDir }), a, '对照：名单真变了，提示词要跟着变')
  })
})

test('账本那几件和她自己的工具名单没动', () => {
  assert.deepEqual([...OPTIONAL_LEDGER_TOOLS], ['context_search', 'context_query', 'context_aggregate'])
  assert.ok(!HER_TOOLS.includes('im_send'))
})

// ---------------------------------------------------------------------------
// ③ 别的会话、她派出去的子会话
// ---------------------------------------------------------------------------

test('只对她的会话问：别人的会话不问、不多一件工具', async () => {
  await withRoot(async (root, herDir) => {
    const asked = []
    const bus = busCtx()
    bus.on(PLUGIN_TOOLS_EVENT, (ask) => { asked.push(ask.sessionId); ask.add('fish-bridge', ['im_send']) })
    const { host } = boot(herDir, { bus, own: () => ['im_send'] })
    const other = hostAgent(join(root, 'elsewhere'), { id: 'work-1', names: () => ['bash', 'read'], hers: false })
    bus.emit('agent/created', { agent: other.agent })
    host.call('im_send')
    assert.ok(asked.length > 0)
    assert.deepEqual([...new Set(asked)], ['s1'], '只拿她的会话去问')
    assert.equal(other.guards.length, 0, '别人的会话照旧不挂守卫、不收窄')
    assert.deepEqual(currentAllowTools('work-1'), null)
  })
})

test('她派出去的子会话：守卫传过去也不因此放行', async () => {
  await withRoot(async (_root, herDir) => {
    const bus = busCtx()
    bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('fish-bridge', ['im_send']))
    const { host } = boot(herDir, { bus, own: () => ['im_send'] })
    const child = { session: { header: { id: 'child-1', cwd: herDir } } }
    assert.equal(host.call('im_send'), undefined, '前提：她自己能用')
    assert.ok(refused(host.call('im_send', child)), '子会话伸手照旧拦')
  })
})

test('会话 id 原样递给插件：插件只认其中一条时，另一条拿不到', async () => {
  await withRoot(async (_root, herDir) => {
    const bus = busCtx()
    bus.on(PLUGIN_TOOLS_EVENT, (ask) => { if (ask.sessionId === 'session-live') ask.add('fish-live', ['live_say']) })
    const { host } = boot(herDir, { bus, own: () => ['live_say'], id: 'session-home' })
    const live = hostAgent(herDir, { id: 'session-live', names: () => [...HER_TOOLS], own: () => ['live_say'] })
    bus.emit('agent/created', { agent: live.agent })
    assert.ok(refused(host.call('live_say')))
    assert.equal(live.call('live_say'), undefined)
  })
})

// ---------------------------------------------------------------------------
// ④ 这一轮是谁引起的
// ---------------------------------------------------------------------------

test('有别人在场、没装按轮判的门：报上来的先收着，回话的 im_send 除外；下一轮是主人的就恢复', async () => {
  await withRoot(async (_root, herDir) => {
    const bus = busCtx()
    bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('某桥', ['im_send', 'telegram', 'qq_history']))
    const { host } = boot(herDir, { bus, own: () => ['im_send', 'telegram', 'qq_history', 'web_note'], extra: ['web_note'] })
    assert.equal(host.call('telegram'), undefined, '前提：只有主人的时候能用')

    noteTurnVoice('session-s1', 'others')
    for (const n of ['telegram', 'qq_history']) {
      const r = host.call(n)
      assert.ok(refused(r), `${n} 这一轮不放`)
      assert.match(r, /能用的只有/, '只说手上能用的，不泄露「这一轮有别人」')
      assert.doesNotMatch(r, /有别人在|认不清是谁在说话|先收着/)
    }
    assert.equal(host.call('im_send'), undefined, '回话要靠它，任何时候都不收')
    assert.equal(host.call('web_note'), undefined, '主人自己写进白名单的不归这里管')
    assert.deepEqual(blockedTools(), [], '不记进「被挡过」：那本账会劝人加白名单，加了群里就真放开了')

    endTurnVoices('s1')
    noteTurnVoice('s1', 'own')
    assert.equal(host.call('telegram'), undefined, '主人的下一轮就恢复')
  })
})

test('弹幕引起的那一轮：直播要用的五样照放，别的都收着；同一轮里混进群友的话就连那五样也收', async () => {
  await withRoot(async (_root, herDir) => {
    const bus = busCtx()
    const live = ['live_say', 'live_block', 'live_end', 'mc_do', 'mc_chat']
    const always = ['im_send', 'compress']
    const rest = ['live_peek', 'acp_status', 'search_context', 'decompress', 'telegram']
    bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('fish-live', [...live, ...rest, ...always]))
    const { host } = boot(herDir, { bus, own: () => [...live, ...rest, ...always] })
    assert.deepEqual([...LIVE_TURN_TOOLS], live)
    endTurnVoices('s1')

    noteTurnVoice('s1', 'live')
    for (const n of [...live, ...always]) assert.equal(host.call(n), undefined, `弹幕那一轮要能用 ${n}`)
    for (const n of rest) assert.ok(refused(host.call(n)), `弹幕那一轮不放 ${n}`)
    noteTurnVoice('s1', 'own')
    assert.ok(refused(host.call('telegram')), '主人插了一句，观众的话还在这一轮里')

    noteTurnVoice('s1', 'others')
    for (const n of [...live, ...rest]) assert.ok(refused(host.call(n)), `混进群友的话以后不放 ${n}`)
    for (const n of always) assert.equal(host.call(n), undefined, `混进群友的话以后照样能用 ${n}`)
  })
})

test('压缩上下文的 compress 哪一轮都放，能翻旧话的照旧收；没报名、关了开关、子会话伸手，一样拿不到', async () => {
  const names = ['compress', 'acp_status', 'search_context', 'decompress']
  const say = (from, list) => (ask) => ask.add(from, list)
  await withRoot(async (_root, herDir) => {
    const bus = busCtx()
    bus.on(PLUGIN_TOOLS_EVENT, say('trillion-context', names))
    const { host } = boot(herDir, { bus, names, own: () => ['her_own_note'] })
    // 只在群里或直播间用的会话，一轮主人的都没有。
    for (const [what, voices] of Object.entries({ 群友: ['others'], 弹幕: ['live'], 弹幕里混进群友: ['live', 'others'], 没人认领: [] })) {
      endTurnVoices('s1')
      for (const v of voices) noteTurnVoice('s1', v)
      assert.equal(host.call('compress'), undefined, `${what}的那一轮也要压得了，不然只在那边用的会话她一直压不了`)
      for (const n of names.slice(1)) assert.ok(refused(host.call(n)), `${what}的那一轮不放 ${n}`)
    }
    const told = host.call('her_own_note')
    assert.match(told, /compress/, '念给她听的清单里，这一轮真能用的才列')
    assert.doesNotMatch(told, /search_context|decompress|acp_status/)
    const child = { session: { header: { id: 'child-1', cwd: herDir } } }
    assert.ok(refused(host.call('compress', child)), '她派出去的子会话不因此多一件')
  })
  await withRoot(async (_root, herDir) => {
    const { host } = boot(herDir, { names })
    assert.ok(refused(host.call('compress')), '没人报名，主人自己的轮也不放')
  })
  await withRoot(async (_root, herDir) => {
    const bus = busCtx()
    bus.on(PLUGIN_TOOLS_EVENT, say('trillion-context', names))
    const { host } = boot(herDir, { bus, names, fromPlugins: false })
    assert.ok(refused(host.call('compress')), '关了自动放行就只看白名单')
  })
  assert.deepEqual([...NEVER_HELD_TOOLS], ['im_send', 'compress'], '哪一轮都放的只有这两件，要加先想清楚群友能借它做什么')
  assert.ok(NEVER_HELD_TOOLS.every((n) => !neverAuto(n)))
})

test('没人说过话的那一轮、没有记录的会话：先收着', () => {
  resetPluginTools()
  assert.equal(heldThisTurn('telegram', 's1'), true, '热更新之后记录没了，这一轮是谁的说不清')
  noteTurnVoice('s1', '')
  assert.equal(heldThisTurn('telegram', 's1'), true, '只有宿主塞的上下文，等于没人认领')
  noteTurnVoice('s1', 'own')
  assert.equal(heldThisTurn('telegram', 's1'), false)
  assert.equal(heldThisTurn('telegram', 's2'), true, '对照：别的会话不跟着放')
  assert.equal(heldThisTurn('im_send', 's2'), false)
  for (let i = 0; i < 200; i++) noteTurnVoice(`more-${i}`, 'own')
  assert.equal(heldThisTurn('telegram', 's1'), true, '记的条数有上限；挤掉的按没有记录算')
  resetPluginTools()
})

test('点「继续」接着上一轮：上一轮是群友引起的照旧收，是主人的照旧放，没有上一轮就收', () => {
  resetPluginTools()
  const again = (voices) => {
    for (const v of voices) noteTurnVoice('s1', v)
    endTurnVoices('s1')
    noteTurnVoice('s1', 'again')
    return heldThisTurn('telegram', 'session-s1')
  }
  assert.equal(again([]), true)
  resetPluginTools()
  assert.equal(again(['others']), true, '群里那一轮失败了再继续，不能多出工具来')
  assert.equal(again([]), true, '连着继续两次也一样')
  resetPluginTools()
  assert.equal(again(['own']), false)
  assert.equal(again([]), false)
  resetPluginTools()
  assert.equal(again(['live']), true)
  assert.equal(heldThisTurn('live_say', 's1'), false, '弹幕那一轮接着来，照样能出声')
  resetPluginTools()
})

test('装了按轮判的门：它管着的会话交给它判；它不管的那条，这边照旧收', () => {
  resetPluginTools()
  noteTurnVoice('s1', 'others')
  noteTurnVoice('room-elsewhere', 'others')
  try {
    assert.equal(heldThisTurn('telegram', 's1'), true, '前提：没有门时收着')
    globalThis[GATE] = { ok: true }
    assert.equal(heldThisTurn('telegram', 's1'), false, '看不出它管哪几条，就信它')
    globalThis[GATE] = { bySession: new Map([['session-s1', { n: 1 }]]) }
    assert.equal(heldThisTurn('telegram', 's1'), false)
    assert.equal(heldThisTurn('telegram', 'session-s1'), false, '会话 id 带不带前缀都认')
    assert.equal(heldThisTurn('telegram', 'room-elsewhere'), true, '房间放在她家目录外面，门不判那一条')
    noteTurnVoice('room-mine', 'own')
    assert.equal(heldThisTurn('telegram', 'room-mine'), false, '对照：主人的那一轮照放')
  } finally {
    reset()
  }
})

test('一条消息算谁说的：要有凭据才算主人，看不出来的一律算别人', () => {
  const own = {
    桌面上打的字: { cls: 'human', source: { kind: 'user', rpcId: 'r-1', clientTimeZone: 'Asia/Shanghai' } },
    桌面上提到群聊: { cls: 'human', source: { kind: 'user', rpcId: 'r-2', clientTimeZone: 'Asia/Shanghai' }, text: '你在群里发个通知' },
    桥写明是私聊: { cls: 'human', source: { kind: 'qq', scene: 'private' } },
    桥写明是主人: { cls: 'human', source: { kind: 'qq', owner: true } },
    桥登记过是私聊: { cls: 'human', source: { kind: 'user', rpcId: 'b-1' }, declared: { scene: 'private' } },
    桥登记过是主人: { cls: 'human', source: { kind: 'user', rpcId: 'sys-im-x-1-1-a' }, declared: { owner: true, scene: '' } },
    主人走say: { cls: 'plugin', source: { kind: 'user', rpcId: 'say-owner-2026-01-01-1-1' } },
    她自己醒来: { cls: 'context', source: { kind: 'fish-wake' } },
    她自己主动: { cls: 'plugin', source: { kind: 'user', rpcId: 'proactive-1' } },
    开播: { cls: 'plugin', source: { kind: 'fish-live', rpcId: 'sys-proactive-live-1-1' } },
    到点的提醒: { cls: 'context', source: { kind: 'schedule', form: 'notice' } },
  }
  const others = {
    群友: { cls: 'group', source: { kind: 'user', rpcId: 'b-2' } },
    主人在群里: { cls: 'group-owner', source: { kind: 'qq', scene: 'group', owner: true } },
    认不清来源: { cls: 'unknown', source: { kind: 'user' } },
    看分享的人: { cls: 'context', source: { kind: 'user', clientTimeZone: 'Asia/Shanghai', principal: { kind: 'guest' } } },
    看分享的人点继续: { cls: 'human', source: { kind: 'retry', principal: { kind: 'guest' } } },
    桥什么都没说: { cls: 'human', source: { kind: 'user', rpcId: 'b-3' } },
    桥自己起的来源名: { cls: 'human', source: { kind: 'qq' } },
    走say的群聊: { cls: 'plugin', source: { kind: 'user', rpcId: 'say-group-2026-01-01-1-1' } },
    走say的外客私聊: { cls: 'plugin', source: { kind: 'user', rpcId: 'say-guest-2026-01-01-1-1' } },
    登记过期的桥来信: { cls: 'plugin', source: { kind: 'user', rpcId: 'sys-im-qq-1-1-m' } },
    聊完有人接话: { cls: 'plugin', source: { kind: 'user', rpcId: 'sys-after-1-r' } },
    分出去的活带回来的话: { cls: 'context', source: { kind: 'agent-message', form: 'relay' } },
    重启后自动续跑: { cls: 'human', source: { kind: 'session-auto-resume' } },
    选项卡片晚到的回答: { cls: 'human', source: { kind: 'user-question-reply', callId: 'c' } },
    网络钩子: { cls: 'context', source: { kind: 'webhook', form: 'notice' } },
    插件转来的群消息: { cls: 'context', source: { kind: 'plugin:某桥' }, relayed: true },
    编号像弹幕但没有抬头: { cls: 'human', source: { kind: 'user', rpcId: 'sys-im-live-1-1-m' }, text: '你好' },
    抬头像弹幕但编号不是: { cls: 'group', source: { kind: 'user', rpcId: 'b-4' }, text: '（直播 · live:danmaku）\n你好' },
  }
  const none = {
    现在几点: { cls: 'context', source: { kind: 'time-context', form: 'snapshot' } },
    技能说明: { cls: 'human', source: { kind: 'skill-invocation' } },
    记忆插件递的材料: { cls: 'human', source: { kind: 'nowledge-mem' } },
    别的插件写的上下文: { cls: 'context', source: { kind: 'plugin:某插件' } },
    便条: { cls: 'plugin', source: { kind: 'user', fish: 'note' } },
    桥的定时提醒: { cls: 'plugin', source: { kind: 'user', rpcId: 'b-5' }, declared: { owner: false, scene: '' } },
    没有来源: { cls: 'context' },
  }
  for (const [what, m] of Object.entries(own)) assert.equal(voiceOf(m), 'own', what)
  for (const [what, m] of Object.entries(others)) assert.equal(voiceOf(m), 'others', what)
  for (const [what, m] of Object.entries(none)) assert.equal(voiceOf(m), '', what)
  // 派出去的活交回来：认得出是她自己派的才算她自己；消息上写明是别人、是群聊的，认得出也不算。
  for (const kind of ['subagent-settled', 'agent-message']) {
    assert.equal(voiceOf({ cls: 'context', source: { kind }, errand: true }), 'own', kind)
    assert.equal(voiceOf({ cls: 'context', source: { kind }, errand: false }), 'others', kind)
    assert.equal(voiceOf({ cls: 'context', source: { kind, principal: { kind: 'guest' } }, errand: true }), 'others', kind)
    assert.equal(voiceOf({ cls: 'group', source: { kind }, errand: true }), 'others', kind)
  }
  assert.equal(voiceOf({ cls: 'human', source: { kind: 'retry', rpcId: 'r-3' } }), 'again')
  assert.equal(voiceOf({ cls: 'group', source: { kind: 'user', rpcId: 'sys-im-live-1-1-m' }, text: '（直播 · live:danmaku）\n有人说：你好' }), 'live')
})

// ---------------------------------------------------------------------------
// ⑤ 提示词那句「哪些不是我的」不跟第一行打架
// ---------------------------------------------------------------------------

test('手边能碰到的那一行念过的名字，后面不再说它不是我的', () => {
  const text = toolSurfaceText(['her_recall', 'compress', 'subagent', 'skill'])
  const notMine = text.split('\n').find((l) => l.includes('那些不是我的'))
  for (const n of ['compress', 'subagent', 'skill']) assert.ok(!notMine.includes(n), `${n} 刚说过能碰到：${notMine}`)
  assert.match(notMine, /ops_、team_、workflow 这类/)
  const plain = toolSurfaceText(['her_recall']).split('\n').find((l) => l.includes('那些不是我的'))
  assert.match(plain, /ops_、team_、subagent、workflow、skill、compress 这类/, '没放行时原句不变')
})

// ---------------------------------------------------------------------------
// ⑥ 开关
// ---------------------------------------------------------------------------

test('tools.fromPlugins：缺省关，只有明写 true 才算开', () => {
  assert.equal(DEFAULTS.tools.fromPlugins, false)
  assert.equal(normalizeConfig({}).tools.fromPlugins, false, '老配置没有这个键，照缺省关')
  assert.equal(normalizeConfig({ tools: { fromPlugins: true } }).tools.fromPlugins, true)
  assert.equal(normalizeConfig({ tools: { fromPlugins: false } }).tools.fromPlugins, false)
  assert.equal(normalizeConfig({ tools: { fromPlugins: 'x' } }).tools.fromPlugins, false)
  const field = SETTINGS_GROUPS.flatMap((g) => g.fields).find((f) => f.path === 'tools.fromPlugins')
  assert.equal(field?.type, 'toggle', '独立设置页里也要有这颗')
  assert.match(field?.hint ?? '', /只对专门对接过「报名」的插件生效/)
  assert.match(field?.hint ?? '', /不是关闭上面的「收窄她的工具面」/)
})

test('关掉开关：回到只看白名单，拨回来又放行', async () => {
  await withRoot(async (_root, herDir) => {
    const bus = busCtx()
    bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('fish-bridge', ['im_send', 'compress']))
    const { host } = boot(herDir, { bus, names: ['compress'], own: () => ['im_send', 'telegram'], extra: ['telegram'], fromPlugins: false })
    assert.ok(refused(host.call('im_send')))
    assert.ok(!host.seen().includes('compress'))
    assert.equal(host.call('telegram'), undefined, '白名单照旧有效')
    assert.doesNotMatch(currentToolSurface(), /im_send/)

    refreshToolRestrict({ extra: ['telegram'], config: normalizeConfig({ tools: { allow: ['telegram'], fromPlugins: true } }) })
    assert.equal(host.call('im_send'), undefined)
    assert.ok(host.seen().includes('compress'))
    refreshToolRestrict({ extra: ['telegram'], config: normalizeConfig({ tools: { allow: ['telegram'], fromPlugins: false } }) })
    assert.ok(refused(host.call('im_send')))
    assert.ok(!host.seen().includes('compress'))
  })
})

// ---------------------------------------------------------------------------
// 设置页：存盘、列名单
// ---------------------------------------------------------------------------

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

async function withRoutes(root, fn) {
  const ctx = observeCtx(root)
  const obs = registerObserve(ctx, { root })
  try {
    return await fn((path, method, body) => hit(ctx.routes, path, method, body))
  } finally {
    obs?.dispose?.()
  }
}

test('设置页拨开关：存盘、当场换刀，/tools 列出谁报了什么、此刻放行了没有', async () => {
  await withRoot(async (root, herDir) => {
    await writeConfig(normalizeConfig({ tools: { allow: ['telegram'], fromPlugins: true } }), root)
    const bus = busCtx()
    bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('fish-bridge', ['im_send', 'telegram', 'not_here', 'bash']))
    const { host } = boot(herDir, { bus, own: () => ['im_send', 'telegram'], extra: ['telegram'] })
    await withRoutes(root, async (call) => {
      const states = (r) => Object.fromEntries(r.payload.plugins.groups[0].tools.map((t) => [t.name, t.state]))
      const on = await call('/tools')
      assert.equal(on.payload.plugins.on, true)
      assert.equal(on.payload.plugins.groups[0].from, 'fish-bridge')
      assert.deepEqual(states(on), { bash: 'never', im_send: 'on', not_here: 'absent', telegram: 'listed' })

      const saved = await call('/config', 'POST', { tools: { fromPlugins: false } })
      assert.equal(saved.status, 200, JSON.stringify(saved.payload))
      assert.equal(saved.payload.toolsLive?.ok, true, '拨这颗要当场换刀，不等重启')
      assert.equal((await readConfig(root)).tools.fromPlugins, false)
      assert.deepEqual((await readConfig(root)).tools.allow, ['telegram'], '白名单一个字不动')
      assert.ok(refused(host.call('im_send')))
      assert.deepEqual(states(await call('/tools')), { bash: 'never', im_send: 'off', not_here: 'off', telegram: 'listed' })
    })
  })
})

test('收窄没在管时：/tools 说清没在管，不列名单', async () => {
  await withRoot(async (_root, herDir) => {
    const bus = busCtx()
    bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('fish-bridge', ['im_send']))
    registerToolRestrict(bus, { herDir, enabled: false, log: () => {} })
    assert.deepEqual(pluginToolsReport(), { running: false, on: null, asked: 0, groups: [], compressGap: '' })
  })
})

// ---------------------------------------------------------------------------
// 盘上已有的名字不丢；核对名字看她所有活着的会话
// ---------------------------------------------------------------------------

test('只改一个不相干的设置：盘上白名单里此刻没见到的名字照留', async () => {
  await withRoot(async (root, herDir) => {
    const saved = ['im_send', 'live_say', 'telegram', 'compress']
    await writeConfig(normalizeConfig({ tools: { allow: saved } }), root)
    // 最近建的是别人的会话：它的工具表里只有 compress，没有只挂在她那条会话上的那几件。
    const bus = busCtx()
    registerToolRestrict(bus, { herDir, extra: saved, log: () => {}, config: normalizeConfig({ tools: { allow: saved } }) })
    const other = hostAgent(join(root, 'elsewhere'), { id: 'work-1', names: () => ['compress', 'read'], hers: false })
    bus.emit('agent/created', { agent: other.agent })
    assert.ok(!(knownToolNames() ?? []).includes('im_send'), '前提：此刻真没见到 im_send')
    await withRoutes(root, async (call) => {
      const auto = await call('/config', 'POST', { wakesPerDay: 2, tools: { restrict: true, allow: saved } })
      assert.equal(auto.status, 200, JSON.stringify(auto.payload))
      assert.deepEqual((await readConfig(root)).tools.allow, saved, '自动保存不许顺手删掉别的插件的工具名')
      assert.deepEqual(auto.payload.droppedTools ?? [], [])

      const strict = await call('/config', 'POST', { tools: { allow: [...saved, 'read'] }, strictTools: true })
      assert.equal(strict.status, 200, `手动保存也不拦盘上已有的：${JSON.stringify(strict.payload)}`)
      assert.deepEqual((await readConfig(root)).tools.allow, [...saved, 'read'])

      const typo = await call('/config', 'POST', { tools: { allow: [...saved, 'read', 'im_sned'] }, strictTools: true })
      assert.equal(typo.status, 400, '对照：这次新敲的错名字照旧拦')
      const autoTypo = await call('/config', 'POST', { tools: { allow: [...saved, 'read', 'im_sned'] } })
      assert.deepEqual(autoTypo.payload.droppedTools, ['im_sned'], '对照：自动保存照旧丢掉没见过的新名字')
    })
  })
})

test('校验函数：盘上已有的放过，别的规矩不变', () => {
  assert.deepEqual(validateToolNames('im_send, nope', ['read'], ['im_send']).unknown, ['nope'])
  assert.deepEqual(sanitizeToolNames(['im_send', 'nope', 'read'], ['read'], ['im_send']), { names: ['im_send', 'read'], dropped: ['nope'], checked: true })
  assert.deepEqual(sanitizeToolNames(['im_send'], ['read']).dropped, ['im_send'], '对照：盘上没有的照旧丢')
})

test('核对名字看她所有活着的会话，不只看最近建的那条', async () => {
  await withRoot(async (root, herDir) => {
    const own = []
    const { bus } = boot(herDir, { own: () => own })
    const other = hostAgent(join(root, 'elsewhere'), { id: 'work-1', names: () => ['bash', 'read'], hers: false })
    bus.emit('agent/created', { agent: other.agent })
    own.push('im_send') // 桥在两条会话都建好之后才把工具挂到她那条上
    assert.ok(knownToolNames().includes('im_send'), '她手上明明有，不能说成不存在')
    assert.ok(knownToolNames().includes('bash'), '别的会话认得的照旧在')
  })
})

// ---------------------------------------------------------------------------
// 自检：compress 没放给她的两种情形
// ---------------------------------------------------------------------------

test('自检：compress 在她那条会话上却没放给她时说清原因和补法，放给她了就不出这一项', async () => {
  const item = async (root) => (await runChecks({ root, net: false, host: {}, peers: [] })).items.find((i) => i.id === 'compress')
  await withRoot(async (root, herDir) => {
    boot(herDir, { names: ['compress'] })
    const old = await item(root)
    assert.equal(old.ok, false)
    assert.match(old.detail, /没报名/)
    assert.match(old.fix, /升到会报名的版本.*compress、acp_status 填进白名单/)
  })
  await withRoot(async (root, herDir) => {
    const bus = busCtx()
    bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('trillion-context', ['compress', 'acp_status']))
    boot(herDir, { bus, names: ['compress'], fromPlugins: false })
    const off = await item(root)
    assert.equal(off.ok, true, '开关是你自己关的，不算毛病')
    assert.match(off.detail, /「插件报上来的工具自动放行」关着/)
    assert.match(off.fix, /打开「插件报上来的工具自动放行」/)
  })
  await withRoot(async (root, herDir) => {
    const bus = busCtx()
    bus.on(PLUGIN_TOOLS_EVENT, (ask) => ask.add('trillion-context', ['compress', 'acp_status']))
    boot(herDir, { bus, names: ['compress'] })
    assert.equal(await item(root), undefined, '放给她了就不出这一项')
  })
  await withRoot(async (root, herDir) => {
    boot(herDir, { names: ['compress'], extra: ['compress'] })
    assert.equal(await item(root), undefined, '主人自己填了白名单也算')
  })
  await withRoot(async (root, herDir) => {
    boot(herDir, { names: ['bash'] })
    assert.equal(await item(root), undefined, '没装 trillion-context 的人不该看见这一项')
  })
})
