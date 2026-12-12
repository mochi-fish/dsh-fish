#!/usr/bin/env node
/** Isolated shipped-profile smoke using an npm tarball and a loopback-only mock model. */
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, open, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'

const args = process.argv.slice(2)
const option = name => {
  const value = args[args.indexOf(name) + 1]
  if (!value || value.startsWith('--')) throw new Error(name + ' requires a value')
  return value
}
if (!args.includes('--harness') || !args.includes('--package')) {
  console.error('Usage: node scripts/check-host-runtime.mjs --harness <checkout> --package <npm-tarball> [--output <evidence-directory>]')
  process.exit(2)
}
const harness = resolve(option('--harness'))
const tarball = resolve(option('--package'))
const evidence = args.includes('--output') ? resolve(option('--output')) : await mkdtemp(join(tmpdir(), 'fish-runtime-'))
if (args.includes('--output')) await mkdir(evidence)
const home = join(evidence, 'home')
const profile = join(home, 'profiles', 'fish-probe')
const fishRoot = join(evidence, 'fish-data')
const packageRoot = join(profile, 'node_modules', '@ssamurias', 'dsh-fish')
await mkdir(packageRoot, { recursive: true })
execFileSync('tar', ['-xf', tarball, '--strip-components', '1', '-C', packageRoot], { windowsHide: true })
const manifest = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'))
const hostManifest = JSON.parse(await readFile(join(harness, 'packages/boot/app-boot/package.json'), 'utf8'))
const report = { host: hostManifest.version,
  hostCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: harness, encoding: 'utf8' }).trim(),
  node: process.version, plugin: manifest.version, checks: [] }
const check = name => { report.checks.push(name); console.log('PASS: ' + name) }
const readJson = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
const pause = ms => new Promise(done => setTimeout(done, ms))
const syntheticNote = 'fish-runtime-note-probe'
const syntheticPrompt = 'fish-runtime-tool-probe'
const requests = []
const mock = createServer(async (req, res) => {
  try {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const tools = (body.tools ?? []).map(tool => tool.function?.name)
    const wantsTool = body.messages?.some(message => message.role === 'user' && JSON.stringify(message.content).includes(syntheticPrompt))
    const toolDone = body.messages?.some(message => message.role === 'tool'
      && message.tool_call_id === 'fish-probe-call' && JSON.stringify(message.content).includes(syntheticNote))
    const tool = wantsTool && !toolDone
    requests.push({ tools, wantsTool, toolDone, identity: JSON.stringify(body.messages).includes('你是谁') })
    const chunk = (delta, finish_reason = null) => ({ id: 'fish-mock', object: 'chat.completion.chunk',
      created: 1, model: 'fish-mock', choices: [{ index: 0, delta, finish_reason }] })
    const content = tool ? { tool_calls: [{ index: 0, id: 'fish-probe-call', type: 'function',
      function: { name: 'her_note', arguments: JSON.stringify({ action: 'add', text: syntheticNote }) } }] }
      : { content: 'Runtime probe completed.' }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const event of [chunk({ role: 'assistant' }), chunk(content),
      { ...chunk({}, tool ? 'tool_calls' : 'stop'), usage: { prompt_tokens: 80, completion_tokens: 10, total_tokens: 90 } }]) {
      res.write('data: ' + JSON.stringify(event) + '\n\n')
    }
    res.end('data: [DONE]\n\n')
  } catch { res.writeHead(500); res.end('mock request failed') }
})
await new Promise(done => mock.listen(0, '127.0.0.1', done))
const mockPort = mock.address().port
await writeFile(join(profile, 'package.json'), JSON.stringify({ name: 'fish-isolated-probe', private: true,
  dependencies: { [manifest.name]: manifest.version },
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', manifest.name] } },
}, null, 2))
await writeFile(join(profile, 'cordis.yml'), '[]\n')
await writeFile(join(profile, 'cordis.patch.yml'), `- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      fish-mock:
        api: openai-completions
        baseURL: http://127.0.0.1:${mockPort}/v1
        headers:
          Authorization: Bearer local-mock
        models:
          - id: fish-mock
            name: Isolated mock
            contextWindow: 128000
            maxTokens: 4096
            reasoningEfforts: false
- id: agent-default-model
  config:
    provider: fish-mock
    model: fish-mock
`)
await mkdir(fishRoot, { recursive: true })
await writeFile(join(fishRoot, 'config.json'), JSON.stringify({ wakesPerDay: 0,
  browse: { enabled: false }, diary: { enabled: false }, backup: { enabled: false },
  cloud: { enabled: false }, comment: { enabled: false }, at: { enabled: false },
  proactive: { enabled: false }, webui: { enabled: true }, bridge: { port: 0 },
}))
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/(API[_-]?KEY|TOKEN|SECRET|CREDENTIAL|PASSWORD|^DSH_|PROXY|^NODE_OPTIONS$|^NODE_PATH$)/i.test(key)))
const env = { ...environment, DSH_HOME: home, DSH_FISH_HOME: fishRoot,
  DSH_TELEMETRY_DISABLED: '1', NO_PROXY: '127.0.0.1,localhost' }
let running
async function launch(label, extra) {
  const stdout = await open(join(evidence, label + '.stdout.log'), 'w')
  const stderr = await open(join(evidence, label + '.stderr.log'), 'w')
  const child = spawn(process.execPath, [join(harness, 'apps/cli/lib/bin.js'), '--profile', 'fish-probe', ...extra], {
    cwd: evidence, env, windowsHide: true, stdio: ['ignore', stdout.fd, stderr.fd],
  })
  await stdout.close(); await stderr.close()
  const closed = new Promise((done, reject) => { child.once('error', reject); child.once('close', code => done(code)) })
  return { child, closed, label }
}
async function stop(job) {
  if (!job || job.child.exitCode !== null) return
  job.child.kill('SIGTERM')
  let timer
  const ended = await Promise.race([job.closed.then(() => true), new Promise(done => { timer = setTimeout(() => done(false), 5000) })])
  clearTimeout(timer)
  if (!ended) {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(job.child.pid), '/T', '/F'], { windowsHide: true })
    else job.child.kill('SIGKILL')
    await job.closed
  }
}
async function waitFor(read, job, timeout = 60000) {
  const until = Date.now() + timeout
  while (Date.now() < until) {
    const value = await read()
    if (value) return value
    assert.equal(job.child.exitCode, null, `${job.label} exited before readiness; inspect local evidence`)
    await pause(200)
  }
  throw new Error(`${job.label} timed out; inspect local evidence`)
}
async function startWeb(label) {
  running = await launch(label, ['--no-open', '--host', '127.0.0.1', '--port', '0'])
  const entry = await waitFor(async () => (await readFile(join(evidence, label + '.stdout.log'), 'utf8')).match(/http:\/\/[^\s]+\?token=[^\s]+/)?.[0], running)
  const origin = new URL(entry).origin
  const response = await fetch(entry, { redirect: 'manual' })
  assert.equal(response.status, 303)
  const cookie = response.headers.getSetCookie().map(header => header.split(';')[0]).join('; ')
  assert.ok(cookie)
  await waitFor(async () => (await fetch(origin + '/dsh-fish/host-compat', { headers: { cookie } })).status === 200, running)
  return { origin, cookie, entry }
}
async function json(origin, cookie, route, data) {
  const response = await fetch(origin + route, { headers: { cookie, ...(data ? { 'content-type': 'application/json', 'x-fish-webui': '1' } : {}) },
    ...(data ? { method: 'POST', body: JSON.stringify(data) } : {}), signal: AbortSignal.timeout(60000) })
  assert.equal(response.status, 200, route)
  return response.json()
}
try {
  const dump = await launch('dump', ['--dump-config'])
  try {
    const code = await waitFor(async () => dump.child.exitCode !== null ? { value: await dump.closed } : null, dump, 30000)
    assert.equal(code.value, 0)
    const source = await readFile(join(evidence, 'dump.stdout.log'), 'utf8')
    assert.ok(source.includes(manifest.name))
    assert.doesNotMatch(await readFile(join(evidence, 'dump.stderr.log'), 'utf8'), /incompatible with dsh|skipping profile bundle/i)
    check('npm tarball accepted and composed through the real profile CLI')
  } finally { await stop(dump) }
  let { origin, cookie, entry } = await startWeb('web')
  const compat = await json(origin, cookie, '/dsh-fish/host-compat')
  assert.equal(compat.host.version, hostManifest.version)
  assert.equal(compat.host.status, 'supported')
  assert.equal(compat.capabilities.agentResolver, 'typert.lookup.agent')
  check('full plugin applied with running-application version and public agent lookup')
  assert.equal((await fetch(origin + '/dsh-fish/state')).status, 401)
  assert.equal((await fetch(origin + '/dsh-fish/state', { headers: { cookie, origin: 'http://foreign.invalid' } })).status, 403)
  assert.equal((await fetch(origin + '/dsh-fish-webui/api/ping', { headers: { cookie } })).status, 200)
  check('authenticated WebUI and unauthenticated / foreign-origin rejection')
  const html = await (await fetch(origin + '/', { headers: { cookie } })).text()
  const marker = 'globalThis["__DSH_BOOT__"] = '
  const start = html.indexOf(marker)
  assert.ok(start >= 0)
  const graph = JSON.parse(html.slice(start + marker.length, html.indexOf('</script>', start)))
  assert.ok(graph.entries.some(row => row.id === manifest.name))
  const batch = graph.batches.find(row => row.entries.includes(manifest.name))
  assert.ok(batch)
  const bundle = await fetch(new URL(batch.url, origin), { headers: { cookie } })
  assert.equal(bundle.status, 200)
  assert.ok((await bundle.arrayBuffer()).byteLength > 0)
  check('packed client module appears in the actual boot graph and downloadable application bundle')
  await json(origin, cookie, '/dsh-fish/config', { wakesPerDay: 0, absenceAfterDays: 3 })
  assert.equal((await json(origin, cookie, '/dsh-fish/config')).config.absenceAfterDays, 3)
  assert.equal((await readJson(join(fishRoot, 'config.json'))).absenceAfterDays, 3)
  check('environment setting saved and read back from HTTP and disk')
  await waitFor(async () => { try { return (await readJson(join(fishRoot, 'home.json'))).sessionId } catch { return null } }, running)
  const room = await readJson(join(fishRoot, 'home.json'))
  const result = await json(origin, cookie, '/dsh-fish/say', { text: syntheticPrompt })
  await writeFile(join(evidence, 'say-result.json'), JSON.stringify(result, null, 2))
  assert.equal(result.ok, true)
  const notes = await readJson(join(fishRoot, 'notes.json'))
  assert.ok(JSON.stringify(notes).includes(syntheticNote), 'model tool execution must persist the synthetic note')
  assert.ok(requests.some(request => request.wantsTool && request.tools.includes('her_note')))
  assert.ok(requests.some(request => request.wantsTool && request.toolDone))
  assert.ok(requests.filter(request => request.wantsTool).every(request => request.identity))
  check('real Agent request includes identity and tool schema, executes her_note and receives its result')
  const trend = await json(origin, cookie, '/dsh-fish/session-pressure?trend=' + encodeURIComponent(room.sessionId))
  assert.ok(trend.points.length > 0)
  check('pressure trend reads a completed real Session through observation data')
  if (args.includes('--browser-probe')) {
    await writeFile(join(evidence, 'browser-url.txt'), entry)
    console.log('Browser probe ready; local entry saved in evidence.')
    await waitFor(async () => { try { await readFile(join(evidence, 'browser.done')); return true } catch { return false } }, running, 180000)
  }
  await stop(running); running = null
  ;({ origin, cookie } = await startWeb('restart'))
  assert.equal((await json(origin, cookie, '/dsh-fish/config')).config.absenceAfterDays, 3)
  assert.equal((await readJson(join(fishRoot, 'home.json'))).sessionId, room.sessionId)
  assert.ok(JSON.stringify(await readJson(join(fishRoot, 'notes.json'))).includes(syntheticNote))
  check('restart retains the same room, persisted setting and tool result')
  report.ok = true
} catch (error) {
  report.ok = false
  report.error = { name: error.name, message: error.message }
  process.exitCode = 1
} finally {
  await stop(running)
  mock.closeAllConnections()
  await new Promise(done => mock.close(done))
  await writeFile(join(evidence, 'requests.json'), JSON.stringify(requests, null, 2))
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
}
