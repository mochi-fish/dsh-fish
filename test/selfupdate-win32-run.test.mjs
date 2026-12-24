/**
 * 在 Windows 上真的执行一遍自更新脚本（issue #279）。
 *
 * test/selfupdate.test.mjs 只核对脚本文本；这里走真实的 armInstall → wscript + .vbs → .cmd。
 * 进程全是 node.exe 的改名副本，没有 Electron：
 *   主进程（副本）→ 非 detached 起 host（同一个副本）→ host 调 armInstall；
 *   另起一个同名的无关进程当「同机另一个实例」。
 * profile、备份都在临时目录，pnpm 是假的，不联网。收尾只碰这里自己起的进程。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

const PKG = '@ssamurias/dsh-fish'
const VERSION = '9.9.9'
const SELFUPDATE = new URL('../lib/selfupdate.js', import.meta.url).href
const skip = process.platform === 'win32' ? false : '只在 Windows 上跑'

// 主进程：起 host，host 没了就留下记录——真主进程正是在这一刻弹崩溃框。
const MAIN = `
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
const { FISH_APP, FISH_HOST, FISH_OUT } = process.env
const host = spawn(FISH_APP, [FISH_HOST], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
writeFileSync(FISH_OUT + '/host.pid', String(host.pid))
host.once('exit', (code) => writeFileSync(FISH_OUT + '/host-exit-seen.json', JSON.stringify({ code })))
setTimeout(() => process.exit(9), 120000)
`

const HOST = `
import { basename } from 'node:path'
const { armInstall } = await import(process.env.FISH_SELFUPDATE)
await armInstall({
  root: process.env.FISH_ROOT, version: '${VERSION}', profileDir: process.env.FISH_PROFILE,
  exe: process.execPath, hostName: basename(process.execPath),
  nodeBin: process.env.FISH_NODE, pnpmScript: process.env.FISH_PNPM,
})
setTimeout(() => process.exit(9), 120000)
`

// 假 pnpm：只在 profile 里摆出「装好了」的样子，顺手记下安装阶段的环境与当时谁还活着。
const PNPM = `
import { mkdirSync, writeFileSync, readFileSync, appendFileSync } from 'node:fs'
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const out = process.env.FISH_OUT
appendFileSync(out + '/pnpm.jsonl', JSON.stringify({
  args: process.argv.slice(2), runAsNode: process.env.ELECTRON_RUN_AS_NODE ?? null,
  hostAlive: alive(Number(readFileSync(out + '/host.pid', 'utf8'))),
}) + '\\n')
if (process.argv[2] === 'add') {
  mkdirSync('node_modules/${PKG}', { recursive: true })
  writeFileSync('node_modules/${PKG}/package.json', JSON.stringify({ name: '${PKG}', version: '${VERSION}' }))
}
`

// 脚本最后一步是不带参数地重开 exe；靠 NODE_OPTIONS 预加载认出这一次，记下来就退出。
const PRELOAD = `
const { basename } = require('node:path')
const { writeFileSync, renameSync } = require('node:fs')
if (basename(process.execPath) === basename(process.env.FISH_APP || '') && process.argv.length === 1) {
  const file = process.env.FISH_OUT + '/relaunch.json'
  writeFileSync(file + '.part', JSON.stringify({ runAsNode: process.env.ELECTRON_RUN_AS_NODE ?? null }))
  renameSync(file + '.part', file)
  process.exit(0)
}
`

const alive = (pid) => {
  try { process.kill(pid, 0); return true } catch { return false }
}

async function until(check, ms) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return true
    await new Promise((r) => setTimeout(r, 200))
  }
  return false
}

/** 跑一遍；parentIsApp=false 时 host 的父进程用原名 node.exe（相当于从终端起的）。 */
async function run({ parentIsApp }) {
  // 目录带中文和空格：真实用户的数据目录就长这样（issue #97 / #279）。
  const base = await mkdtemp(join(tmpdir(), 'fish-run-'))
  const root = join(base, '大肥鱼 data')
  const profile = join(base, 'profile')
  const out = join(base, 'out')
  const app = join(base, `Fish ${crypto.randomBytes(4).toString('hex')}.exe`)
  const file = (name) => join(base, name)
  const started = []
  try {
    for (const dir of [root, profile, out]) await mkdir(dir, { recursive: true })
    await copyFile(process.execPath, app)
    await writeFile(file('main.mjs'), MAIN)
    await writeFile(file('host.mjs'), HOST)
    await writeFile(file('pnpm.mjs'), PNPM)
    await writeFile(file('preload.cjs'), PRELOAD)
    await writeFile(file('idle.mjs'), 'setTimeout(() => process.exit(9), 120000)\n')
    await writeFile(join(profile, 'package.json'), JSON.stringify({
      dependencies: { [PKG]: '9.9.8' }, dsh: { profile: { bundles: [PKG] } },
    }))
    const env = {
      ...process.env,
      FISH_APP: app, FISH_HOST: file('host.mjs'), FISH_OUT: out, FISH_ROOT: root, FISH_PROFILE: profile,
      FISH_NODE: process.execPath, FISH_PNPM: file('pnpm.mjs'), FISH_SELFUPDATE: SELFUPDATE,
      NODE_OPTIONS: `--require "${file('preload.cjs').replaceAll('\\', '/')}"`,
    }
    // 模拟 PATH 里排在前面的同名工具（Git for Windows 的 GNU find / timeout）：脚本必须用系统自带的。
    const shadow = join(base, 'shadow')
    await mkdir(shadow)
    for (const name of ['find.cmd', 'timeout.cmd']) await writeFile(join(shadow, name), '@exit /b 1\r\n')
    const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH')
    env[pathKey] = `${shadow};${env[pathKey]}`
    delete env.ELECTRON_RUN_AS_NODE
    delete env.NODE_TEST_CONTEXT
    const start = (exe, script) => {
      const child = spawn(exe, [script], { env, stdio: ['ignore', 'inherit', 'inherit'] })
      started.push(child)
      return child
    }
    const other = start(app, file('idle.mjs'))
    const main = start(parentIsApp ? app : process.execPath, file('main.mjs'))

    const relaunched = await until(() => existsSync(join(out, 'relaunch.json')), 90_000)
    const log = await readFile(join(root, 'updates', 'last.log'), 'utf8').catch(() => '（没有 last.log）')
    assert.ok(relaunched, `脚本要跑到重开那一步。last.log：\n${log}`)
    const read = async (name) => JSON.parse(await readFile(join(out, name), 'utf8'))
    return {
      log,
      relaunch: await read('relaunch.json'),
      pnpm: (await readFile(join(out, 'pnpm.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line)),
      hostExitSeen: existsSync(join(out, 'host-exit-seen.json')) ? await read('host-exit-seen.json') : null,
      hostAlive: alive(Number(await readFile(join(out, 'host.pid'), 'utf8'))),
      mainAlive: main.exitCode === null && main.signalCode === null,
      otherAlive: other.exitCode === null && other.signalCode === null && alive(other.pid),
      mainPid: main.pid,
      installed: JSON.parse(await readFile(join(profile, 'node_modules', PKG, 'package.json'), 'utf8')).version,
    }
  } finally {
    // 只按进程号收自己起的；host 的号可能已被系统复用，所以再核对一次这个独有的镜像名。
    for (const child of started) if (child.exitCode === null && child.signalCode === null) child.kill()
    const hostPid = await readFile(join(out, 'host.pid'), 'utf8').catch(() => '')
    if (hostPid) spawnSync('taskkill', ['/F', '/FI', `PID eq ${hostPid}`, '/FI', `IMAGENAME eq ${basename(app)}`], { stdio: 'ignore' })
    await rm(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
  }
}

function assertInstalled(r) {
  assert.match(r.log, /\[2\/6\] host exited/)
  assert.match(r.log, /\[6\/6\] installed OK/, r.log)
  assert.equal(r.installed, VERSION)
  assert.ok(r.pnpm.some((call) => call.args[0] === 'add'), '真的走到了安装')
  assert.ok(r.pnpm.every((call) => !call.hostAlive), 'host 没了才能动文件')
  assert.equal(r.hostAlive, false)
  assert.equal(r.otherAlive, true, '同名的另一个实例不能被带走')
  assert.ok(r.pnpm.every((call) => call.runAsNode === '1'), '脚本确实从 host 继承了 ELECTRON_RUN_AS_NODE')
  assert.equal(r.relaunch.runAsNode, null, '重开时不能再带着它')
}

test('Windows 实跑：主进程先没、host 后没，脚本装完并重开，同名的另一个实例还在（issue #279）', { skip, timeout: 150_000 }, async () => {
  const r = await run({ parentIsApp: true })
  assertInstalled(r)
  assert.match(r.log, /close desktop app first/)
  assert.equal(r.mainAlive, false, '主进程要被关掉')
  assert.equal(r.hostExitSeen, null, '主进程不能有机会看到 host 退出，否则就会弹崩溃框')
})

test('Windows 实跑：父进程不是同名应用时只关 host（issue #279）', { skip, timeout: 150_000 }, async () => {
  const r = await run({ parentIsApp: false })
  assertInstalled(r)
  assert.doesNotMatch(r.log, /close desktop app first/)
  assert.equal(r.mainAlive, true, '父进程镜像名对不上就不能碰它')
  assert.deepEqual(r.hostExitSeen, { code: 1 }, '对照：这就是以前主进程看到的退出码')
})
