#!/usr/bin/env node
/** Read-only source-contract smoke against an installed Harness checkout. */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, basename, isAbsolute } from 'node:path'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const self = fileURLToPath(import.meta.url)
const args = process.argv.slice(2)
const at = args.indexOf('--harness')
if (at < 0 || !args[at + 1]) {
  console.error('Usage: node scripts/check-host.mjs --harness <checkout> [--store-fallback]')
  process.exit(2)
}
const harness = resolve(args[at + 1])
if (!args.includes('--child')) {
  const requireHost = createRequire(join(harness, 'package.json'))
  const result = spawnSync(process.execPath, ['--import', pathToFileURL(requireHost.resolve('tsx/esm')).href,
    self, ...args, '--child'], { cwd: harness, stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  process.exit(result.status ?? 1)
}

// Diagnostic opt-in for an incompletely linked pnpm checkout. It reads the
// existing dependency store and never installs packages or edits the Host.
if (args.includes('--store-fallback')) {
  // registerHooks 是 Node 22.15+ 才有的 API；静态 import 会让 Node 20 / 老 22 连
  // 不带 --store-fallback 都直接崩，所以只在真正用到时动态取。
  const moduleApi = await import('node:module')
  if (typeof moduleApi.registerHooks !== 'function') {
    console.error(`--store-fallback 需要 Node.js 22.15+（提供 module.registerHooks）；当前 ${process.version}`)
    process.exit(2)
  }
  const parentURL = pathToFileURL(join(harness, 'node_modules/.pnpm/node_modules/_fish_probe.mjs')).href
  moduleApi.registerHooks({ resolve(specifier, context, next) {
    try { return next(specifier, context) } catch (error) {
      if (error.code !== 'ERR_MODULE_NOT_FOUND' || specifier.startsWith('.') || specifier.startsWith('/') || specifier.includes(':')) throw error
      return next(specifier, { ...context, parentURL })
    }
  } })
  console.log('Dependency resolution: explicit pnpm store fallback (diagnostic only)')
}
const hostImport = path => import(pathToFileURL(join(harness, path)).href)
const fishImport = path => import(new URL('../lib/' + path, import.meta.url))
const { Context } = await hostImport('vendor/cordis/src/index.ts')
const { default: Loader } = await hostImport('vendor/loader/src/index.ts')
const { default: Include } = await hostImport('vendor/include/src/index.ts')
const { default: Credentials } = await hostImport('packages/credentials/credentials-local/src/index.ts')
const { default: WebServer } = await hostImport('packages/host/webserver/src/index.ts')
const Connection = await hostImport('packages/client/connection/src/index.ts')
const Token = await hostImport('packages/host/authentication-token/src/index.ts')
const { BrowserAuth } = await hostImport('packages/host/authentication-token/src/browser-auth.ts')
const { default: Typert } = await hostImport('packages/typert/registry/src/index.ts')
const { default: Projections } = await hostImport('packages/session/session-projection/src/index.ts')
const { default: SystemPrompt } = await hostImport('packages/core/system-prompt/src/index.ts')
const { default: Tools } = await hostImport('packages/core/tools/src/index.ts')
const NativeTools = await hostImport('packages/core/tool-registry-native/src/index.ts')
const { registerObserve } = await fishImport('observe.js')
const { registerWebUiRoutes } = await fishImport('webui/server.js')
const { resolveHostAgent } = await fishImport('host-compat/sessions.js')
const { deliverWake } = await fishImport('deliver.js')
const { withUseDuringRegistration } = await fishImport('use.js')
const { disposerOf } = await fishImport('host-compat/lifecycle.js')
const { readObservationEvents } = await fishImport('host-compat/observations.js')
const { checkHost, SUPPORTED_RANGE } = await fishImport('hostver.js')
const { evaluatePluginCompatibility, getDshRuntimeVersion } = await hostImport('packages/boot/app-boot/src/plugin-compatibility.ts')
const { ArraySessionData, SessionDataService } = await hostImport('packages/core/session-data/src/index.ts')
class ProbeData extends SessionDataService {
  createData() { throw new Error('probe does not persist') }
  open() { throw new Error('probe does not open storage') }
}

const fishManifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
assert.equal(evaluatePluginCompatibility(fishManifest), undefined)
const semver = createRequire(join(harness, 'packages/boot/app-boot/package.json'))('semver')
for (const version of ['0.2.0-rc.1', '0.2.0-rc.10', '0.2.1-rc.3', '0.2.3-alpha.4',
  '0.3.0-alpha.1', '0.3.0-alpha.1+fixture', '0.3.0-alpha.2', '0.3.0-alpha.10', '0.3.0-beta.1',
  '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0', '0.3.1-alpha.1', '0.3.1', '0.4.0-rc.1',
  '0.4.0-alpha.1', '0.4.0']) {
  const admitted = evaluatePluginCompatibility(fishManifest, {}, version) === undefined
  assert.equal(checkHost({ version }).ok, admitted, version)
  console.log(`RANGE: ${version}; npm=${semver.satisfies(version, SUPPORTED_RANGE)}; host=${admitted}`)
}
console.log(`PASS: manifest admission and runtime diagnostics agree with Host ${getDshRuntimeVersion()}`)

const root = await mkdtemp(join(tmpdir(), 'fish-host-compat-'))
const ctx = new Context()
let observe
let webui
try {
  const config = join(root, 'cordis.yml')
  const rows = [
    { name: 'cordis:credentials', config: { path: join(root, '.credentials.yaml'), watch: false } },
    { name: 'cordis:webserver', config: { host: '127.0.0.1', port: 0 } },
    { name: 'cordis:connection' }, { name: 'cordis:token', config: { cookieMaxAgeDays: 30 } },
    { name: 'cordis:typert' }, { name: 'cordis:sessionData' }, { name: 'cordis:projections' }, { name: 'cordis:systemPrompt' },
    { name: 'cordis:tools' }, { name: 'cordis:nativeTools' },
  ]
  await writeFile(config, rows.map(row => '- ' + JSON.stringify(row)).join('\n') + '\n')
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, credentials: Credentials, webserver: WebServer,
    connection: Connection, token: Token, typert: Typert, sessionData: ProbeData, projections: Projections, systemPrompt: SystemPrompt, tools: Tools, nativeTools: NativeTools })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  const origin = `http://127.0.0.1:${ctx.webServer.port}`
  const auth = await BrowserAuth.create(ctx[Context.root], ctx.credentials, 30)
  const exchange = await fetch(auth.authenticatedUrl(origin), { redirect: 'manual' })
  assert.equal(exchange.status, 303)
  const cookie = exchange.headers.get('set-cookie')?.split(';', 1)[0]
  assert.ok(cookie)
  const headers = { cookie }
  observe = registerObserve(ctx, { root })
  webui = registerWebUiRoutes(ctx, { root })
  assert.equal((await fetch(origin + '/dsh-fish/host-compat')).status, 401)
  const diagnostics = await fetch(origin + '/dsh-fish/host-compat', { headers })
  assert.equal(diagnostics.status, 200)
  assert.equal((await diagnostics.json()).capabilities.httpAuth, 'connection.admit')
  assert.equal((await fetch(origin + '/dsh-fish/host-compat', { headers: { cookie: 'invalid=1' } })).status, 401)
  assert.equal((await fetch(origin + '/dsh-fish/host-compat', { headers: { cookie, origin: 'http://untrusted.invalid' } })).status, 403)
  assert.equal((await fetch(origin + '/dsh-fish-webui/api/ping', { headers })).status, 200)
  const reloadedAuth = await BrowserAuth.create(ctx[Context.root], ctx.credentials, 30)
  const acceptsCookie = instance => typeof instance.authenticateBrowser === 'function'
    ? instance.authenticateBrowser({ headers: { host: new URL(origin).host, cookie } }, false) !== undefined
    : instance.isAuthenticated({ headers: { host: new URL(origin).host, cookie } }, false)
  assert.equal(acceptsCookie(reloadedAuth), true)
  const nextProcessAuth = await BrowserAuth.create({}, ctx.credentials, 30)
  assert.ok(nextProcessAuth.authenticatedUrl(origin) !== auth.authenticatedUrl(origin), 'new process owners rotate launch credentials')
  assert.equal(acceptsCookie(nextProcessAuth), true)
  console.log('PASS: Loader + WebServer + Token + Fish routes; 200/401/403 and stored signing credential')

  const registrations = [
    ['capture.js', 'registerCapture'], ['look.js', 'registerLook'], ['speak.js', 'registerSpeak'],
    ['recall.js', 'registerRecall'], ['soul.js', 'registerSoul'], ['scene.js', 'registerScene'],
    ['archive.js', 'registerArchive'], ['herdiary.js', 'registerHerDiary'], ['herpeople.js', 'registerHerPeople'],
    ['herperson.js', 'registerHerPerson'], ['stance.js', 'registerHerStance'], ['watch.js', 'registerWatch'],
    ['sub.js', 'registerSub'], ['letter.js', 'registerLetter'], ['note.js', 'registerNote'],
    ['appoint.js', 'registerAppoint'], ['make.js', 'registerMake'], ['shelf.js', 'registerShelf'], ['keep.js', 'registerBringBack'],
    ['ask.js', 'registerAsk'], ['pronounask.js', 'registerPronounAsk'], ['dream.js', 'registerDream'],
    ['proactive.js', 'registerProactive'],
  ]
  const off = []
  for (const [file, name] of registrations) {
    const mod = await fishImport(file)
    const disposer = withUseDuringRegistration(ctx, root, () => mod[name](ctx, { root, enabled: true, log() {} }))
    off.push(disposerOf(disposer))
  }
  const registered = ctx.tools.getAll()
  assert.equal(registered.length, 24, 'registerMake contributes both her_make and her_work; registerShelf contributes her_shelf')
  for (const definition of registered) assert.equal(definition.parameters.type, 'object')
  for (const dispose of off) await dispose()
  assert.equal(ctx.tools.getAll().length, 0)
  console.log(`PASS: ${registered.length} Fish tools registered and removed through real Host tools service`)

  const { buildSessionHeader, checkSessionLog } = await hostImport('packages/core/session/src/index.ts')
  const { Session } = await hostImport('packages/core/session-store/src/index.ts')
  const dataCtx = new Context()
  try {
    await dataCtx.plugin(ProbeData)
    const seed = [
      { seq: 0, time: 0, type: 'turn/start', data: { turn: 1 } },
      { seq: 1, time: 1, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
    ]
    const data = new ArraySessionData(checkSessionLog('fish-seed-probe', buildSessionHeader('fish-seed-probe'), seed, undefined, 'snapshot'), dataCtx.sessionData)
    assert.ok(data.getStates())
    const session = Session.fromData(data, { mode: 'create' })
    const cursor = session.seq - 1
    const events = await readObservationEvents({ data, cursor })
    assert.deepEqual(events.slice(0, 2).map(event => event.type), ['turn/start', 'turn/end'])
    assert.equal(events.at(-1).type, 'session/end-seed')
    assert.equal(events.length, cursor + 1)
    console.log('PASS: service-bound SessionData states, Session.fromData seed boundary and async observation cut')
  } finally { await dataCtx.fiber.dispose() }

  // Real Typert registry and API-domain resolution with a deterministic Agent;
  // model execution and persistence are deliberately outside this smoke.
  const { ApiSessionAgentController } = await hostImport('packages/api/session-controller/src/agent.ts')
  const messages = []
  const agent = { id: 'fish-probe', session: { header: { id: 'fish-probe', cwd: root } }, followup: message => messages.push(message) }
  ctx.provide('agents', { get: id => id === agent.id ? agent : undefined })
  ctx.typert.lookups.register('agent', { parameter: 'agent', wire: 'agentId',
    hostTypeSymbol: '@deepseek-ai/dsh-agent#Agent', wireTypeSymbol: '@deepseek-ai/dsh-session/types#SessionId',
    resolve: () => undefined })
  const controller = new ApiSessionAgentController(ctx)
  controller.initialize()
  assert.equal(await resolveHostAgent({}, agent.id, ctx), agent)
  assert.equal((await deliverWake(ctx, {}, agent.id, { text: 'probe', rpcId: 'wake-probe' })).ok, true)
  assert.equal(messages[0].source.kind, 'fish-wake')
  let resumes = 0
  ctx.agents.resume = async request => {
    assert.equal(request.resumeSessionId, 'cold-probe')
    resumes++
    return { agent: { ...agent, id: 'cold-probe' } }
  }
  ctx.provide('sessions', { get: () => undefined })
  ctx.provide('sessionQuery', { observeSession: async id => ({ header: { id, cwd: root },
    projections: { values: {} }, [Symbol.dispose]() {} }) })
  ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'fixture', model: 'no-api' }) })
  assert.equal((await resolveHostAgent({}, 'cold-probe', ctx)).id, 'cold-probe')
  assert.equal(resumes, 1)
  console.log('PASS: real Typert + API Agent resolver + Fish wake delivery; cold resume with deterministic storage/Agent factory')

  webui.dispose()
  webui = null
  observe.dispose()
  observe = null
  assert.equal((await fetch(origin + '/dsh-fish/host-compat', { headers })).status, 404)
  console.log('PASS: Fish routes removed after disposal')
  const pkg = JSON.parse(await readFile(join(harness, 'packages/core/agent/package.json'), 'utf8'))
  console.log(`Host contract smoke passed: ${pkg.version}; no model/API calls; temporary fixture only`)
} finally {
  webui?.dispose()
  observe?.dispose()
  await ctx.fiber.dispose()
  if (!isAbsolute(root) || dirname(root) !== resolve(tmpdir()) || !basename(root).startsWith('fish-host-compat-')) {
    throw new Error('Unexpected smoke cleanup path: ' + root)
  }
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
