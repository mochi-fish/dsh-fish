import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const source = await readFile(new URL('../lib/webui/ui/app.js', import.meta.url), 'utf8')

// 在启动前暴露真实应用闭包，使用宿主桩验证请求与保存行为。
function app(fetch, confirm = () => true) {
  const injected = source.replace(';(function init() {', `
    globalThis.fixture = { state, api, buildPatch, doSave, confirmModal, changeMemoryProvider,
      loadArchiveUsage, pollArchiveJob, loadMemoryProvider, memoryProviderHtml,
      clearCache: function () { cache = {} },
      cached: function (key) { return cache[key] && cache[key].value } };
    return;
    ;(function init() {`)
  const context = vm.createContext({
    location: { protocol: 'http:', pathname: '/prefix/dsh-fish-webui/', search: '' },
    URLSearchParams, fetch, console, setTimeout, clearTimeout,
    window: { addEventListener() {}, confirm },
    document: { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener() {} },
  })
  vm.runInContext(injected, context)
  return context.fixture
}

test('独立网页确认绑定展示的工具快照，取消时不提交', async () => {
  let request, confirmed = false, shown
  const fixture = app(async (_, options) => {
    request = JSON.parse(options.body)
    return { ok: true, json: async () => ({ backend: 'memu' }) }
  }, text => {
    shown = text
    fixture.state.memoryProvider.providers[0].tools.push('memu_later')
    return confirmed
  })
  const reset = () => { fixture.state.memoryProvider = { backend: 'native', providers: [{ id: 'memu', tools: ['memu_search'] }] } }
  reset()
  fixture.changeMemoryProvider('memu')
  assert.equal(request, undefined)
  reset()
  confirmed = true
  fixture.changeMemoryProvider('memu')
  await new Promise(resolve => setImmediate(resolve))
  assert.match(shown, /memu_search/)
  assert.ok(!shown.includes('memu_later'))
  assert.deepEqual(request, { backend: 'memu', confirmed: true, approvedTools: ['memu_search'] })
})

function settings(fixture) {
  fixture.state.settings = {
    schema: [{ fields: [{ path: 'daily.quietMin', type: 'number' }] }],
    values: { daily: { quietMin: 11 } }, original: { daily: { quietMin: 10 } },
    errors: {}, meta: {}, confirmed: {}, saving: false,
  }
  fixture.state.route = 'overview'
}

test('配置补丁使用点路径，保存携带严格工具校验与同源凭据', async () => {
  let request
  const fixture = app(async (url, opts) => {
    request = { url, opts }
    return { status: 200, json: async () => ({ ok: true, config: { daily: { quietMin: 11 } } }) }
  })
  settings(fixture)
  assert.equal(JSON.stringify(fixture.buildPatch()), '{"daily.quietMin":11}')
  fixture.doSave()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(request.url, '/prefix/dsh-fish-webui/api/settings')
  assert.equal(request.opts.credentials, 'same-origin')
  assert.equal(request.opts.headers['x-fish-webui'], '1')
  assert.equal(JSON.parse(request.opts.body).strictTools, true)
  assert.equal(fixture.state.settings.original.daily.quietMin, 11)
})

test('不把错误的 2xx 响应当作保存成功', async () => {
  const fixture = app(async () => ({ status: 200, json: async () => ({ ok: false, error: '保存失败' }) }))
  settings(fixture)
  fixture.doSave()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(fixture.state.settings.original.daily.quietMin, 10)
  assert.equal(fixture.state.settings.saving, false)
})

test('组合确认保留之前的确认标记', async () => {
  let body
  const fixture = app(async (_, opts) => {
    body = JSON.parse(opts.body)
    return { status: 200, json: async () => ({ ok: true, config: { daily: { quietMin: 11 } } }) }
  })
  settings(fixture)
  fixture.state.settings.confirmed = { confirmDanger: true }
  fixture.state.settings.modal = { kind: 'shrink' }
  fixture.confirmModal()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(body.confirmDanger, true)
  assert.equal(body.allowShrink, 'confirm')
})

test('并发读取共用请求，清空缓存后旧响应不回填', async () => {
  const resolvers = []
  const fixture = app(() => new Promise(resolve => resolvers.push(resolve)))
  const first = fixture.api('overview')
  const shared = fixture.api('overview')
  assert.equal(resolvers.length, 1)
  fixture.clearCache()
  const fresh = fixture.api('overview')
  assert.equal(resolvers.length, 2)
  const response = version => ({ ok: true, json: async () => ({ ok: true, version }) })
  resolvers[1](response('fresh'))
  await fresh
  resolvers[0](response('old'))
  await Promise.all([first, shared])
  assert.equal(fixture.cached('overview').version, 'fresh')
})

const tick = () => new Promise((resolve) => setImmediate(resolve))

test('G22：档案占用读取失败留下原因，重试成功后清掉', async () => {
  let fail = true
  const fixture = app(async (url) => {
    if (url.endsWith('/archive/usage')) {
      if (fail) return { status: 500, ok: false, json: async () => ({ error: '磁盘忙' }) }
      return { status: 200, ok: true, json: async () => ({ bytes: 10, frames: 3, sessions: 1 }) }
    }
    return { status: 200, ok: true, json: async () => ({ ok: true }) }
  })
  fixture.state.route = 'overview'
  fixture.loadArchiveUsage()
  await tick()
  assert.match(fixture.state.archiveUsageError, /磁盘忙/)
  fail = false
  fixture.loadArchiveUsage()
  await tick()
  assert.equal(fixture.state.archiveUsageError, '')
  assert.equal(fixture.state.archiveUsage.frames, 3)
})

test('G22：部分完成的导入任务把失败会话数列出来', async () => {
  const fixture = app(async (url) => {
    if (url.endsWith('/archive/import/j1')) {
      return {
        status: 200,
        ok: true,
        json: async () => ({
          ok: true,
          job: {
            id: 'j1',
            status: 'partial',
            imported: 3,
            failed: [{ sessionId: 's1', error: '坏行' }, { sessionId: 's2', error: '读不出来' }],
            error: '有会话没导进去',
          },
        }),
      }
    }
    if (url.endsWith('/archive/candidates')) return { status: 200, ok: true, json: async () => ({ ok: true, candidates: [] }) }
    if (url.endsWith('/archive/usage')) return { status: 200, ok: true, json: async () => ({ bytes: 0, frames: 0, sessions: 0 }) }
    return { status: 200, ok: true, json: async () => ({ ok: true }) }
  })
  fixture.state.route = 'overview'
  fixture.state.archiveImport = {
    job: { id: 'j1', status: 'running' },
    busy: true,
    result: '',
    error: '',
    candidates: [],
  }
  fixture.pollArchiveJob('j1')
  await tick()
  await tick()
  assert.match(fixture.state.archiveImport.result, /部分完成：已导入 3 轮，失败 2 个会话/)
  assert.equal(fixture.state.archiveImport.error, '有会话没导进去')
  assert.equal(fixture.state.archiveImport.busy, false)
})

test('G22：记忆后端读取失败有提示和重试按钮，成功后恢复', async () => {
  let fail = true
  const fixture = app(async (url) => {
    if (url.endsWith('/memory-provider')) {
      if (fail) return { status: 503, ok: false, json: async () => ({ error: '桥不在' }) }
      return {
        status: 200,
        ok: true,
        json: async () => ({ backend: 'native', connected: true, provider: 'native', providers: [] }),
      }
    }
    return { status: 200, ok: true, json: async () => ({ ok: true }) }
  })
  fixture.state.route = 'overview'
  fixture.loadMemoryProvider()
  await tick()
  assert.equal(fixture.state.memoryProviderLoading, false)
  assert.match(fixture.state.memoryProviderError, /桥不在/)
  const bad = fixture.memoryProviderHtml()
  assert.match(bad, /读不到记忆后端状态：桥不在/)
  assert.match(bad, /data-action="memory-provider-reload"/)
  fail = false
  fixture.loadMemoryProvider()
  await tick()
  assert.equal(fixture.state.memoryProviderError, '')
  assert.match(fixture.memoryProviderHtml(), /已连接 native/)
})
