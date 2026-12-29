/**
 * linked-home.test.mjs —— 数据目录是个链接，也认得出她
 *
 * 真机上的样子：把 `~/.dsh-fish` 挪到别的盘再链回来（Windows 上常见），或者家目录本身在链接下面。
 * 宿主记会话和工作区的目录时先换成真地址，这边只比字面，于是她那条会话被当成别人的：
 * 她的工具一件都看不见，宿主的 bash、write 反倒没收起来。
 *
 * 要守的几件事：
 *   ① 字面和真地址都认；名字开头一样的别的目录、数据目录里别的地方，不跟着认；
 *   ② 目录还没建好时不记，建好了马上认；记住以后一段时间不用再读盘；
 *   ③ 认出来就按她的规矩收窄；你自己开在同一个目录里的会话照旧不算她；
 *   ④ 按目录认的地方都一样：桥的目录、出门、写入守卫、记账、压力面板、工作区、重来、搬家、旧会话。
 *
 * 链接用 junction 建，Windows 上不要管理员；别的系统上就是普通的软链接。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { mkdir, mkdtemp, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { Readable } from 'node:stream'
import * as zlib from 'node:zlib'

import { claimSession, inBridgeDir, inHerHome, resetClaimWaiters, setBridgeDirs, underDir } from '../lib/claim.js'
import { resetRealDirs } from '../lib/realdir.js'
import { asHerSession, isHerAgent, isHerSessionId, registerToolRestrict, resetHerSessions } from '../lib/restrict.js'
import { registerIdentity } from '../lib/identity.js'
import { startOuting } from '../lib/outing.js'
import { ensurePocket, findPocketWorkspace } from '../lib/pocket.js'
import { callerInRoot, checkCaller } from '../lib/tenant.js'
import { registerSessionPressure } from '../lib/session-pressure.js'
import { ensureWorkspace } from '../lib/home.js'
import { registerObserve } from '../lib/observe.js'
import { retireHomeSessions } from '../lib/retire.js'
import { moveRoot } from '../lib/move.js'
import { invalidateLocation } from '../lib/locate.js'
import { listImportCandidates } from '../lib/archive-import.js'
import { apply } from '../lib/index.js'

const link = (to, at) => symlink(to, at, 'junction')

/** 数据目录链到别处。root 是字面的那个，real 是宿主会记的那个。 */
async function withLinked(fn, { made = true } = {}) {
  resetRealDirs()
  resetHerSessions()
  resetClaimWaiters()
  const base = await realpath(await mkdtemp(join(tmpdir(), 'fish-linked-')))
  const real = join(base, 'Disk2', 'big fish')
  const root = join(base, '.dsh-fish')
  await mkdir(real, { recursive: true })
  if (made) {
    await mkdir(join(real, 'home'))
    await link(real, root)
  }
  try {
    return await fn({ base, root, real, herDir: join(root, 'home'), realHome: join(real, 'home') })
  } finally {
    setBridgeDirs([])
    resetRealDirs()
    resetHerSessions()
    resetClaimWaiters()
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
}

function busCtx() {
  const handlers = new Map()
  return {
    on(ev, fn) { handlers.set(ev, [...handlers.get(ev) ?? [], fn]); return () => {} },
    emit(ev, ...args) { for (const fn of handlers.get(ev) ?? []) fn(...args) },
  }
}

function agentAt(cwd, id = '') {
  const knives = []
  const guards = []
  const sections = []
  return {
    knives,
    guards,
    sections,
    agent: {
      session: { header: { cwd, ...id && { id } } },
      ctx: {
        effect: () => {},
        systemPrompt: { section: (o) => { sections.push(o); return () => {} }, context: (o) => { sections.push(o); return () => {} } },
        tools: { restrict: (k) => { knives.push(k); return () => {} }, guard: (g) => { guards.push(g); return () => {} } },
      },
    },
  }
}

test('字面和真地址都认；名字开头一样的别的目录、数据目录里别的地方不算', async () => {
  await withLinked(async ({ base, root, real, herDir, realHome }) => {
    assert.equal(inHerHome(herDir, herDir), true)
    assert.equal(inHerHome(realHome, herDir), true, '宿主记的是真地址')
    assert.equal(inHerHome(join(realHome, 'works'), herDir), true, '屋子里面的也算')
    for (const [what, dir] of Object.entries({
      开头一样的: join(real, 'home2'), 带后缀的: `${realHome}-notes`, 数据目录本身: real, 别的项目: join(real, 'project'),
      上一层: base, 跳出去的: join(realHome, 'x') + '/../../project', 相对路径: 'home', 空的: '',
    })) assert.equal(inHerHome(dir, herDir), false, `${what}：${dir}`)
    assert.equal(underDir(realHome.replace('Disk2', 'disk2'), herDir), process.platform === 'win32', '真地址只在 Windows 上不分大小写')
    assert.equal(underDir(root, herDir), false)
  })
})

test('目录还没建好时不记：建好以后马上认得', async () => {
  await withLinked(async ({ root, real, herDir, realHome }) => {
    assert.equal(inHerHome(realHome, herDir), false)
    await mkdir(realHome)
    await link(real, root)
    assert.equal(inHerHome(realHome, herDir), true)
  }, { made: false })
})

test('取到以后记一阵子：不用每来一句话就读一次盘', async () => {
  await withLinked(async ({ root, herDir, realHome }) => {
    assert.equal(inHerHome(realHome, herDir), true)
    await unlink(root)
    assert.equal(inHerHome(realHome, herDir), true, '链接都没了还答得上来，说明没再去读')
    resetRealDirs()
    assert.equal(inHerHome(realHome, herDir), false, '对照：忘掉以后就要重新读')
  })
})

test('等了半天才说取不到（断了的网络盘）：记一阵子，不能每来一句话就卡一回', async () => {
  const real = { js: fs.realpathSync, now: performance.now }
  let late = 0
  let reads = 0
  // 假装每次都要等三秒才报错；表跟着拨快，不真等。
  const stuck = () => { reads += 1; late += 3000; throw Object.assign(new Error('连不上'), { code: 'UNKNOWN' }) }
  resetRealDirs()
  performance.now = () => real.now.call(performance) + late
  fs.realpathSync = Object.assign(stuck, { native: stuck })
  syncBuiltinESMExports()
  try {
    const share = join(tmpdir(), 'fish-share')
    setBridgeDirs([share])
    assert.equal(inBridgeDir(join(tmpdir(), 'work')), false)
    const first = reads
    assert.ok(first > 0)
    for (let i = 0; i < 20; i += 1) assert.equal(inBridgeDir(join(tmpdir(), 'work')), false)
    assert.equal(reads, first, '记住了，后面的话不再等')
    assert.equal(inBridgeDir(join(share, 'room')), true, '对照：字面在里面的照旧认')
    late += 61_000
    inBridgeDir(join(tmpdir(), 'work'))
    assert.ok(reads > first, '过一阵子再试，网络盘接回来了就认得')
  } finally {
    fs.realpathSync = real.js
    syncBuiltinESMExports()
    performance.now = real.now
    setBridgeDirs([])
    resetRealDirs()
  }
})

// Windows 上不跑：不把整个盘链进一个等下要整份删掉的临时目录。
test('链到整个盘的根上：不能把那个盘上谁的会话都认成她的', { skip: process.platform === 'win32' }, async () => {
  await withLinked(async ({ base, realHome }) => {
    const whole = join(base, 'whole')
    await link(parse(base).root, whole)
    try {
      assert.equal(underDir(realHome, whole), false)
      assert.equal(underDir(parse(base).root, whole), false)
      assert.equal(underDir(join(whole, 'x'), whole), true, '对照：字面在里面的照旧算')
    } finally { await unlink(whole) }
  })
})

test('桥的目录也可以是链接，目录名里有大写也认得', async () => {
  await withLinked(async ({ base }) => {
    const real = join(base, 'Real Bridge')
    await mkdir(real)
    await link(real, join(base, 'Bridge'))
    setBridgeDirs([join(base, 'Bridge')])
    assert.equal(inBridgeDir(join(real, 'room')), true)
    assert.equal(inBridgeDir(join(base, 'Bridge', 'room')), true)
    assert.equal(inBridgeDir(join(base, 'Real Bridge 2')), false)
  })
})

test('建她那条会话：认得出，按她的白名单收窄；你自己开在同一个目录、别处的，照旧不算她', async () => {
  await withLinked(async ({ root, real, herDir, realHome }) => {
    const bus = busCtx()
    registerToolRestrict(bus, { root, herDir, log: () => {} })
    registerIdentity(bus, { root, herDir, log: () => {} })
    const hers = agentAt(realHome, 's-her')
    const elsewhere = agentAt(join(real, 'project'), 's-work')
    await asHerSession(herDir, async () => {
      bus.emit('agent/created', { agent: elsewhere.agent })
      bus.emit('agent/created', { agent: hers.agent })
    })
    assert.equal(isHerSessionId('s-her', herDir), true)
    assert.ok(hers.knives.some((k) => k.allow?.includes('her_recall')), '给她的是白名单，她自己的工具在里面')
    assert.ok(!hers.knives.some((k) => k.deny), '不能当别人的会话遮掉')
    assert.ok(!hers.knives.some((k) => k.allow?.includes('bash')))
    assert.ok(hers.guards.length > 0 && hers.sections.length > 0, '守卫和身份都要挂上')

    assert.equal(isHerSessionId('s-work', herDir), false, '同一时刻你在别处开的，不算她')
    assert.ok(elsewhere.knives.every((k) => !k.allow) && !elsewhere.sections.length)

    const mine = agentAt(realHome, 's-mine')
    bus.emit('agent/created', { agent: mine.agent })
    assert.equal(isHerSessionId('s-mine', herDir), false, '目录一样也不算：不是她建会话那一下开的')
    assert.ok(mine.knives.every((k) => !k.allow) && !mine.guards.length && !mine.sections.length)
    assert.equal(isHerAgent({ session: { header: { cwd: realHome } } }, herDir), true, '宿主没给会话 id 的，还是按目录认')
    assert.equal(isHerAgent({ session: { header: { cwd: real } } }, herDir), false)
  })
})

test('桥建在她屋里的会话：等到外面来的信，照样认下来', async () => {
  await withLinked(async ({ root, herDir, realHome }) => {
    const bus = busCtx()
    registerToolRestrict(bus, { root, herDir, log: () => {} })
    registerIdentity(bus, { root, herDir, log: () => {} })
    const room = agentAt(realHome, 's-bridge')
    bus.emit('agent/created', { agent: room.agent })
    assert.equal(room.sections.length, 0, '没来信之前不认')
    assert.equal(claimSession('s-bridge', herDir, 'qq'), true)
    assert.ok(room.sections.length > 0 && room.guards.length > 0)
  })
})

test('出门：台账记的是链接，会话记的是真地址，也认得是她', async () => {
  await withLinked(async ({ base, root, herDir }) => {
    const real = join(base, 'Pocket')
    const pocket = join(base, 'pocket-link')
    await mkdir(real)
    await link(real, pocket)
    await startOuting(root, { sessionId: '', workspaceName: '口袋', cwd: pocket })
    const bus = busCtx()
    registerToolRestrict(bus, { root, herDir, log: () => {} })
    registerIdentity(bus, { root, herDir, log: () => {} })
    const other = agentAt(join(base, 'Pocket2'), 's-other')
    bus.emit('agent/created', { agent: other.agent })
    assert.equal(other.sections.length, 0)
    const out = agentAt(real, 's-out')
    bus.emit('agent/created', { agent: out.agent })
    assert.ok(out.sections.length > 0, '身份要跟着她出门')
    assert.ok(out.guards.length > 0, '外面那条要有兜底守卫')
    assert.equal(out.knives.length, 0, '她的工具不能当别人的遮掉')
  })
})

test('弹卡问主人：出门那条会话的目录是真地址，也认得是她在问', async () => {
  await withLinked(async ({ base, root }) => {
    const pocket = join(base, 'pocket-link')
    await mkdir(join(base, 'Pocket'))
    await link(join(base, 'Pocket'), pocket)
    await startOuting(root, { sessionId: '', workspaceName: '口袋', cwd: pocket })
    const specs = new Map()
    const ctx = {
      on: () => () => {}, logger: { info() {}, warn() {}, error() {} }, webServer: { register: () => () => {} },
      connection: { requestRejection: () => null }, userQuestions: { ask: async () => ({ answers: [] }) },
      tools: { register: (spec) => { specs.set(spec.name, spec); return () => {} } },
      get: (k) => ctx[k],
    }
    const before = process.env.DSH_FISH_HOMES
    process.env.DSH_FISH_HOMES = join(base, 'homes.json')
    const h = apply(ctx, { root })
    try {
      for (let i = 0; i < 500 && !specs.has('ask_owner'); i += 1) await new Promise((r) => setTimeout(r, 10))
      const ask = async (cwd) => (await specs.get('ask_owner').execute({ question: '' }, { agent: { session: { id: 's-1', header: { id: 's-1', cwd } } }, session: { header: { id: 's-1', cwd } } })).note
      assert.match(await ask(join(base, 'Pocket')), /把想问的那句话写出来/)
      assert.match(await ask(join(base, 'Pocket2')), /得从她自己的那条会话里说/)
    } finally {
      h.dispose?.()
      if (before === undefined) delete process.env.DSH_FISH_HOMES
      else process.env.DSH_FISH_HOMES = before
    }
  })
})

test('写入守卫和记账：真地址只认她的屋子，不认数据目录里别的地方', async () => {
  await withLinked(async ({ root, real, herDir, realHome }) => {
    const from = (cwd) => ({ agent: { session: { id: 's-1', header: { cwd } } } })
    assert.equal(checkCaller(root, from(realHome), { herDir }).ok, true)
    assert.equal(callerInRoot(root, from(realHome)), true)
    for (const dir of [join(real, 'project'), `${realHome}2`]) {
      assert.equal(checkCaller(root, from(dir), { herDir }).ok, false, dir)
      assert.equal(callerInRoot(root, from(dir)), false, dir)
    }
  })
})

test('压力面板：她这间房的会话认得出，别处的不算', async (t) => {
  await withLinked(async ({ root, real, realHome }) => {
    await writeFile(join(root, 'home.json'), JSON.stringify({ sessionId: 'active', pressureRoomIds: ['active', 'moved-in'] }))
    const at = { active: realHome, 'moved-in': join(real, 'project') }
    const observer = registerSessionPressure({ get: (name) => name === 'sessionQuery' ? {
      listSessions: async () => Object.entries(at).map(([id, cwd]) => ({ header: { id, cwd } })),
      observeSession: async () => ({ header: {}, cursor: 0, events: [] }),
    } : undefined }, root)
    t.after(observer.dispose)
    assert.notEqual((await observer.view(false, 'active')).availability, 'not-fish')
    assert.equal((await observer.view(false, 'moved-in')).availability, 'not-fish')
    await observer.waitForIdle()
  })
})

test('工作区：宿主登记的是真地址，认得出是她的家、是口袋', async () => {
  await withLinked(async ({ base, root, real, realHome }) => {
    const pocket = join(base, 'pocket-link')
    await mkdir(join(base, 'Pocket'))
    await link(join(base, 'Pocket'), pocket)
    const rows = [{ id: 'w-near', path: `${realHome}2` }, { id: 'w-data', path: real }, { id: 'w-home', path: realHome, title: '大肥鱼的家' }, { id: 'w-pocket', path: join(base, 'Pocket'), title: '工作园区' }]
    const ctx = { get: (k) => k === 'workspaceRegistry' ? { list: () => rows, create: async () => { throw new Error('不该新建') } } : null }
    const home = await ensureWorkspace(ctx, { root })
    assert.deepEqual([home.ok, home.wsId, home.created], [true, 'w-home', false], home.why)
    assert.equal(findPocketWorkspace(ctx, { outingPocket: pocket }).wsId, 'w-pocket')
    assert.equal((await ensurePocket(ctx, root, { outingPocket: pocket })).wsId, 'w-pocket')
  })
})

test('出门页：不把她的家列成去处，口袋显示已经登记', async () => {
  await withLinked(async ({ base, root, real, realHome }) => {
    const pocket = join(base, 'pocket-link')
    await mkdir(join(base, 'Pocket'))
    await link(join(base, 'Pocket'), pocket)
    await writeFile(join(root, 'config.json'), JSON.stringify({ outingPocket: pocket }))
    const rows = [{ id: 'w-home', path: realHome }, { id: 'w-data', path: real }, { id: 'w-pocket', path: join(base, 'Pocket') }]
    const routes = new Map()
    registerObserve({ get: (k) => ({
      connection: { requestRejection: () => null },
      webServer: { register: (r) => { routes.set(r.path, r.handler); return () => {} } },
      workspaceRegistry: { list: () => rows },
    })[k] }, { root })
    let text = ''
    const res = { writableEnded: false, writeHead() {}, end(chunk) { text = String(chunk ?? ''); res.writableEnded = true } }
    await routes.get('/dsh-fish/outing')(Object.assign(Readable.from([]), { method: 'GET', headers: { 'x-fish-webui': '1' } }), res)
    const got = JSON.parse(text)
    assert.deepEqual(got.workspaces.map((w) => w.id), ['w-data', 'w-pocket'])
    assert.deepEqual([got.pocket.registered, got.pocket.workspaceId], [true, 'w-pocket'])
  })
})

test('重来一局、搬家：旧工作区按真地址找得到，别的工作区不动', async () => {
  await withLinked(async ({ base, root, real, realHome }) => {
    await writeFile(join(root, 'events.jsonl'), '{"id":"ev_1"}\n')
    const rows = [{ id: 'w-data', path: real, sessionIds: ['s-work'] }, { id: 'w-home', path: realHome, sessionIds: ['s-old'] }]
    const archived = []
    const deleted = []
    const ctx = { get: (k) => ({
      workspaceRegistry: { list: () => rows, archiveSession: async (id) => { archived.push(id); return [] } },
      workspaceController: { delete: async ({ workspaceId }) => { deleted.push(workspaceId) } },
    })[k] }
    assert.equal((await retireHomeSessions(ctx, { root })).ok, true)
    assert.deepEqual(archived, ['s-old'])

    const before = process.env.DSH_FISH_LOCATION
    process.env.DSH_FISH_LOCATION = join(base, 'loc.json')
    invalidateLocation()
    try {
      await mkdir(join(base, 'new'))
      const moved = await moveRoot(ctx, { root, target: join(base, 'new') })
      assert.equal(moved.ok, true, moved.why)
      assert.deepEqual(deleted, ['w-home'])
    } finally {
      if (before === undefined) delete process.env.DSH_FISH_LOCATION
      else process.env.DSH_FISH_LOCATION = before
      invalidateLocation()
    }
  })
})

test('读取旧会话：她屋子的真地址也认，数据目录里别的地方不列', { skip: zlib.zstdCompressSync ? false : '这个 Node 运行时没有 zstd（Node 22.15+ 才有）' }, async () => {
  await withLinked(async ({ base, root, real, realHome }) => {
    const sessions = join(base, 'sessions')
    for (const [id, cwd] of Object.entries({ hers: realHome, work: join(real, 'project'), near: `${realHome}2` })) {
      const dir = join(sessions, '--scope--', `session-${id}`)
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'session.v4.jsonl.zstd'), zlib.zstdCompressSync(Buffer.from(`${JSON.stringify({ type: 'session', version: 4, id, createdAt: 1, cwd })}\n`)))
    }
    const got = await listImportCandidates(root, { fishRoot: root, liveRoot: sessions, sessionRoots: [sessions] })
    assert.deepEqual(got.candidates.map((c) => c.sessionId), ['hers'])
  })
})
