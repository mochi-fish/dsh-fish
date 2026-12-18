/**
 * audit-2g.test.mjs —— 2026-12-17 全量审计 P2 批次 2G 的回归测试
 *
 * 覆盖：停用等待异步清理/停用后不再继续启动（G01-01/G01-02）、工具收窄结果带上
 * 没下发的名字（G01-03）、按会话 id 认她自己的调用（G03-02）、旧分钟键不再写回、
 * 坏 config.json 不改名不覆盖（G03-04）、收拾现场读 BOM 的 package.json（G06-04）、
 * 回滚失败要喊出来（G06-05）、交接单名字/工具/正文有界（G06-06/G06-07）、
 * 数据目录里出现联接/快捷方式拒绝搬运（G06-08）、并发搬家与目标非空拒绝（G06-09）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

import { apply } from '../lib/index.js'
import { parseHandover } from '../lib/import.js'
import { loadConfig, updateConfig, normalizeConfig } from '../lib/settings.js'
import { saveEnvironmentConfig } from '../lib/observe-config.js'
import { runChecks } from '../lib/selfcheck.js'
import { writeSelfDoc } from '../lib/selfdoc.js'
import { registerScene } from '../lib/scene.js'
import { appendEvent, paths } from '../lib/store.js'
import { rememberHerSession, resetHerSessions, registerToolRestrict, refreshToolRestrict, rememberKnownTools, forgetBlockedTools } from '../lib/restrict.js'
import { forgetRegisteredTools } from '../lib/toolreg.js'
import { planMove, moveRoot } from '../lib/move.js'
import { invalidateLocation } from '../lib/locate.js'
import { scriptFor, normalizeScript } from '../lib/selfupdate.js'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-audit-2g-'))
  const oldHomes = process.env.DSH_FISH_HOMES
  process.env.DSH_FISH_HOMES = join(root, 'homes.json')
  try {
    return await fn(root)
  } finally {
    if (oldHomes === undefined) delete process.env.DSH_FISH_HOMES
    else process.env.DSH_FISH_HOMES = oldHomes
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

function pluginCtx({ on } = {}) {
  const routes = []
  const tools = new Set()
  const prompts = []
  const sessions = new Set()
  const ctx = {
    tools: { register: (spec) => { tools.add(spec.name); return () => tools.delete(spec.name) } },
    webServer: { register: (r) => { routes.push(r); return () => {} } },
    connection: { requestRejection: () => null },
    sessionController: {
      async create({ sessionId }) { if (sessions.has(sessionId)) throw new Error('exists'); sessions.add(sessionId) },
      async prompt(p) { prompts.push(p) },
      async resolveAgent() {
        return { agent: { followup(m) { prompts.push(m) } } }
      },
    },
    logger: { info() {}, warn() {}, error() {} },
    on: on ?? (() => {}),
    get(key) { return ctx[key] },
  }
  return { ctx, routes, tools, prompts }
}

test('G01-01 停用等待异步 disposer；G01-02 停用后启动不再继续落盘', async () => {
  await withRoot(async (root) => {
    // 异步清理：以前 for 循环调用 disposer 不 await，宿主在清理还没做完时就继续
    let cleaned = 0
    const { ctx, routes } = pluginCtx({
      on: (name) => {
        if (name === 'dispose') return undefined
        return () => new Promise((resolve) => setTimeout(() => { cleaned += 1; resolve() }, 25))
      },
    })
    const h = apply(ctx, { root })
    for (let i = 0; i < 300 && routes.length === 0; i += 1) await sleep(10)
    assert.ok(routes.length > 0, '前提：启动走完并挂了路由')
    await h.dispose()
    assert.ok(cleaned > 0, '异步 disposer 必须等它跑完')

    // 停用后启动流程不应继续注册路由/工具
    const second = pluginCtx()
    const h2 = apply(second.ctx, { root: join(root, 'second') })
    await h2.dispose()
    await sleep(120)
    assert.equal(second.routes.length, 0, '停用后不再挂路由')
    assert.equal(second.tools.size, 0, '停用后不再注册工具')
  })
})

test('G01-03 refreshToolRestrict 把没见过的名字带出来（skipped）', async () => {
  await withRoot(async (root) => {
    const herDir = join(root, 'home')
    await mkdir(herDir, { recursive: true })
    forgetRegisteredTools()
    rememberKnownTools([])
    forgetBlockedTools()
    resetHerSessions()
    rememberHerSession('s1', herDir)
    const names = ['growth_commit', 'her_note', 'her_say', 'bash']
    const restricted = []
    const listeners = new Map()
    const bus = {
      on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); return () => {} },
      emit(ev, p) { for (const fn of listeners.get(ev) ?? []) fn(p) },
    }
    const agent = {
      session: { header: { cwd: herDir, id: 's1' } },
      ctx: {
        effect() {},
        tools: {
          view: () => ({ restrictableNames: new Set(names), visible: new Map(names.map((n) => [n, {}])) }),
          guard: () => () => {},
          restrict: ({ allow }) => { restricted.push(allow.slice()); return () => {} },
        },
      },
    }
    try {
      registerToolRestrict(bus, { herDir, extra: [], dream: true, log: () => {}, retryMs: 20, retryMax: 3 })
      bus.emit('agent/created', { agent })
      for (let i = 0; i < 100 && restricted.length === 0; i += 1) await sleep(10)
      assert.ok(restricted.length > 0, '前提：已收窄')
      const r = refreshToolRestrict({
        extra: ['bash', 'ghost_tool'],
        config: normalizeConfig({ tools: { restrict: true, allow: ['bash', 'ghost_tool'] } }),
      })
      assert.equal(r.ok, true)
      assert.ok(r.skipped.includes('ghost_tool'), '没下发的名字要带出来')
      assert.equal(r.skippedSure, true)
    } finally {
      forgetRegisteredTools()
      rememberKnownTools([])
      forgetBlockedTools()
      resetHerSessions()
    }
  })
})

test('G03-02 她自己的会话按 id 放行，即使 cwd 在外面', async () => {
  await withRoot(async (root) => {
    const herDir = paths(root).herDir
    await mkdir(herDir, { recursive: true })
    await updateConfig({ scene: { enabled: true } }, root)
    const seed = await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    resetHerSessions()
    rememberHerSession('s-home', herDir)
    try {
      const regs = new Map()
      registerScene({ tools: { register: (spec) => { regs.set(spec.name, spec); return () => {} } } }, { root, enabled: true })
      const tool = regs.get('her_scene')
      assert.ok(tool)
      const outside = join(root, 'not-home')
      await mkdir(outside, { recursive: true })
      const r = await tool.execute(
        { text: '桌上那杯水还热着，杯沿留着他刚才碰过的一点指纹，窗外的风把窗帘吹起了一角。', refs: [seed.id] },
        { session: { id: 's-home', header: { cwd: outside } } },
      )
      assert.equal(r.ok, true, '她自己的会话应放行：' + (r.note || ''))

      const doc = await writeSelfDoc(root, {
        log: () => {},
        exec: { session: { id: 's-home', header: { cwd: outside } } },
      })
      assert.equal(doc.ok, true, '身份文件也按 id 认她')
    } finally {
      resetHerSessions()
      registerScene({ tools: {} }, { root, enabled: false })
    }
  })
})

test('G03-03 老分钟键只读换算，不再被 LIMITS 写回', async () => {
  await withRoot(async (root) => {
    await writeFile(join(root, 'config.json'), JSON.stringify({ proactive: { enabled: true, minIdleHours: 12 } }))
    const { config } = await loadConfig(root)
    assert.equal(config.proactive.quietMinutes, 720)
    assert.equal(config.proactive.minIdleHours, undefined)
    await updateConfig({ proactive: { ...config.proactive, minIdleHours: 3 } }, root)
    const raw = JSON.parse(await readFile(join(root, 'config.json'), 'utf8'))
    assert.equal(raw.proactive.minIdleHours, undefined, '旧键不能再被写回')
    assert.equal(raw.proactive.quietMinutes, 720)
  })
})

test('G03-04 坏 config.json 不改名、不覆盖，报 broken', async () => {
  await withRoot(async (root) => {
    const file = join(root, 'config.json')
    await writeFile(file, '{"growthDays": 30, 坏掉的')
    const r = await loadConfig(root)
    assert.equal(r.broken, true)
    assert.equal(r.fresh, false)
    assert.equal(await readFile(file, 'utf8'), '{"growthDays": 30, 坏掉的', '原文件一字节都不能动')
    const files = await readdir(root)
    assert.ok(!files.some((n) => n.includes('config.json.corrupt')), '不生成改名副本')
    await assert.rejects(updateConfig({ growthDays: 45 }, root), { code: 'CONFIG_BROKEN' })
    assert.equal(await readFile(file, 'utf8'), '{"growthDays": 30, 坏掉的', '拒绝保存后原文件仍在')

    const saved = await saveEnvironmentConfig({ ctx: { get: () => undefined }, root, syncBridgePort: () => {} }, { growthDays: 45 })
    assert.equal(saved.status, 409)
    assert.equal(saved.body.broken, true)

    const checks = await runChecks({ root })
    const item = checks.items.find((x) => x.id === 'config')
    assert.ok(item, '要有配置检查项')
    assert.equal(item.ok, false)
    assert.match(item.detail, /默认值/)
    assert.match(item.fix, /修好/)
  })
})

test('G06-04 normalizeScript 读带 BOM 的 package.json', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fish-audit-bom-'))
  try {
    await mkdir(join(dir, 'node_modules', 'dsh-fish'), { recursive: true })
    await writeFile(join(dir, 'package.json'), '\uFEFF' + JSON.stringify({
      dependencies: { 'dsh-fish': 'file:updates/x.tgz', other: '1' },
      dsh: { profile: { bundles: ['dsh-fish'] } },
    }, null, 2))
    const f = join(dir, 'normalize.cjs')
    await writeFile(f, normalizeScript(), 'utf8')
    execFileSync(process.execPath, [f, dir, '@ssamurias/dsh-fish'], { encoding: 'utf8' })
    const j = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
    assert.deepEqual(Object.keys(j.dependencies), ['other'])
    assert.deepEqual(j.dsh.profile.bundles, ['@ssamurias/dsh-fish'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('G06-05 回滚失败要喊出来（ROLLBACK_FAILED 标记 + 手动恢复提示）', () => {
  const script = scriptFor({
    version: '1.3.10',
    profileDir: 'C:\\P',
    exe: 'C:\\App\\dsh.exe',
    backupDir: 'C:\\BK',
    nodeBin: 'C:\\node.exe',
  })
  const rb = script.slice(script.indexOf(':rollback\r\n'))
  assert.ok(rb.includes('set "ROLLBACK_FAILED=0"'))
  assert.ok((rb.match(/if errorlevel 1 set "ROLLBACK_FAILED=1"/g) ?? []).length >= 5)
  assert.ok(rb.includes('if "%ROLLBACK_FAILED%"=="0" goto rollbackok'))
  assert.ok(rb.includes('rollback FAILED - restore from %BK% manually'))
  assert.ok(rb.includes(':rollbackok\r\necho [4/6] rollback done'))
})

test('G06-06/G06-07 交接单：正文/称呼/工具都有界', () => {
  const body = '甲'.repeat(2001)
  const tooLong = parseHandover(`# 交接单\n\n## 你是谁\n\n${body}`)
  assert.equal(tooLong.ok, false)
  assert.match(tooLong.why, /2000/)

  const tools = Array.from({ length: 60 }, (_, i) => `t${i}`)
  tools[0] = 'BadName!'
  tools[1] = '-bad'
  const overName = '名'.repeat(30)
  const raw = `# 交接单\n\n## 你是谁\n\n你是安静的。\n\n## 称呼\n\n${overName}\n\n## 工具\n\n${tools.join(', ')}`
  const p = parseHandover(raw)
  assert.equal(p.ok, true)
  assert.equal(p.name.length, 12, '称呼截到 12 字')
  assert.equal(p.droppedName, true)
  assert.equal(p.tools.length, 50, '工具最多 50 个')
  assert.ok(p.droppedTools.includes('BadName!'))
  assert.ok(p.droppedTools.includes('-bad'))
  assert.equal(p.toolsDropped, 10)
})

test('G06-08 数据目录里的目录联接/快捷方式拒绝搬运，且不写位置指针', async (t) => {
  const box = await mkdtemp(join(tmpdir(), 'fish-audit-link-'))
  const src = join(box, 'src')
  const dst = join(box, 'dst')
  try {
    await mkdir(src, { recursive: true })
    await mkdir(join(box, 'outside'), { recursive: true })
    await writeFile(join(src, 'events.jsonl'), '{"id":"ev_1"}\n')
    const link = join(src, 'linked')
    try {
      await symlink(join(box, 'outside'), link, process.platform === 'win32' ? 'junction' : 'dir')
    } catch (e) {
      t.skip(`这个环境不能建目录链接：${e.code ?? e.message}`)
      return
    }
    await mkdir(dst, { recursive: true })
    const prevLoc = process.env.DSH_FISH_LOCATION
    const loc = join(box, 'loc.json')
    process.env.DSH_FISH_LOCATION = loc
    invalidateLocation()
    try {
    const plan = await planMove(src, dst)
    assert.equal(plan.ok, true, 'planMove 是纯路径规划，不扫数据内容')
    const r = await moveRoot(null, { root: src, target: dst })
    assert.equal(r.ok, false)
    assert.equal(r.code, 'SYMLINK_IN_DATA')
    assert.match(r.why, /快捷方式|目录联接/)
    assert.ok((await readdir(src)).includes('events.jsonl'), '源目录不动')
    assert.equal(existsSync(loc), false, '没搬成就不写位置指针')
    } finally {
      if (prevLoc === undefined) delete process.env.DSH_FISH_LOCATION
      else process.env.DSH_FISH_LOCATION = prevLoc
      invalidateLocation()
    }
  } finally {
    await rm(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {})
  }
})

test('G06-09 同时搬两次只许一个，目标被占后拒绝', async () => {
  const box = await mkdtemp(join(tmpdir(), 'fish-audit-move-'))
  const src = join(box, 'src')
  const dst1 = join(box, 'dst1')
  const dst2 = join(box, 'dst2')
  const prevLoc = process.env.DSH_FISH_LOCATION
  try {
    process.env.DSH_FISH_LOCATION = join(box, 'loc.json')
    invalidateLocation()
    await mkdir(join(src, 'home'), { recursive: true })
    await writeFile(join(src, 'events.jsonl'), '{"id":"ev_1"}\n')
    await mkdir(dst1, { recursive: true })
    await mkdir(dst2, { recursive: true })
    const p1 = moveRoot(null, { root: src, target: dst1 })
    const p2 = moveRoot(null, { root: src, target: dst2 })
    const [r1, r2] = await Promise.all([p1, p2])
    const list = [r1, r2]
    assert.equal(list.filter((r) => r.ok).length, 1, '只能有一个成功')
    assert.equal(list.filter((r) => r.code === 'BUSY').length, 1, '另一个要明确说正在搬')

    // 目标在 planMove 之后被占：moveRoot 还要再拦一次
    const src2 = join(box, 'src2')
    const dst3 = join(box, 'dst3')
    await mkdir(join(src2, 'home'), { recursive: true })
    await writeFile(join(src2, 'events.jsonl'), '{"id":"ev_2"}\n')
    await mkdir(dst3, { recursive: true })
    const plan = await planMove(src2, dst3)
    assert.equal(plan.ok, true)
    await mkdir(join(dst3, 'dsh-fish'), { recursive: true })
    await writeFile(join(dst3, 'dsh-fish', 'intruder.txt'), 'x')
    const r3 = await moveRoot(null, { root: src2, target: dst3 })
    assert.equal(r3.ok, false)
    assert.match(r3.why, /非空|已经有/)
  } finally {
    if (prevLoc === undefined) delete process.env.DSH_FISH_LOCATION
    else process.env.DSH_FISH_LOCATION = prevLoc
    invalidateLocation()
    await rm(box, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {})
  }
})
