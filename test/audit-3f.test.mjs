/**
 * audit-3f.test.mjs —— 审计批次 3F（P3）回归测试
 *
 * 覆盖 G22-05..07、G23-02..08、G24-07..13、G25-03..06。
 * 客户端 UI 交互在 client-render / client-copy 已有专门夹具的测试里验证，
 * 这里对只能整包加载的客户端行为断言生成产物里的关键结构，其余直接跑真实函数。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

import { renderWikiPage } from '../lib/wiki.js'
import { startWikiServer, closeWikiServer, wikiUrl, wikiError } from '../lib/wikiserve.js'
import { MEMORY_MAP_HTML_B64 } from '../lib/memorymap-html.js'
import { SETTINGS_GROUPS, readPath } from '../lib/webui/ui/settings-schema.js'

const CLIENT = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
const CHUNKS = {}
for (const f of ['00-shell.js', '00-zprovider.js', '01-state-load.js', '01-tab-load.js', '02-actions.js',
  '04-pressure-lab.js', '05-pressure-charts.js', '06-tab-status-grow.js', '07-tab-home-bili.js',
  '08-tab-memory-plugins.js', '10-data-handlers.js']) {
  CHUNKS[f] = await readFile(new URL(`../lib/client/${f}`, import.meta.url), 'utf8')
}
const WEBUI_APP = await readFile(new URL('../lib/webui/ui/app.js', import.meta.url), 'utf8')

function appFixture(fetch = async () => ({ status: 200, json: async () => ({}) })) {
  const injected = WEBUI_APP.replace(';(function init() {', `
    globalThis.fixture = { state, eventsQueryPath, loadEvents, eventsHtml, windowsControl };
    return;
    ;(function init() {`)
  const context = vm.createContext({
    location: { protocol: 'http:', pathname: '/prefix/dsh-fish-webui/', search: '' },
    URLSearchParams, fetch, console, setTimeout, clearTimeout,
    window: { addEventListener() {}, confirm: () => true },
    document: { querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener() {} },
  })
  vm.runInContext(injected, context)
  return context.fixture
}

test('G22-05 事件搜索带 q 请求服务端全集，并在卡片上标明搜索范围与总数', async () => {
  const urls = []
  const fx = appFixture(async (url) => {
    urls.push(String(url))
    return { ok: true, status: 200, json: async () => ({ rows: [{ id: 'e1', ts: '2026-12-17T10:00:00+08:00', type: 'utterance', text: '纸船' }], total: 1200 }) }
  })
  fx.state.eventQuery = ' 纸船 '
  fx.state.eventType = 'all'
  assert.equal(fx.eventsQueryPath(), 'events?limit=300&q=' + encodeURIComponent('纸船'))
  const html = await fx.loadEvents(true)
  assert.ok(urls.some((u) => u.includes('q=' + encodeURIComponent('纸船'))), `请求应带 q：${urls.join(',')}`)
  assert.match(html, /id="events-card"/)
  assert.match(html, /全部时间 · 搜索/)
  assert.match(html, /全部共 1,200 条/)
  assert.match(html, /value=" 纸船 "/)
})

test('G22-06 演示数据覆盖设置表单的每个字段路径', async () => {
  const src = await readFile(new URL('../lib/webui/ui/demo-data.js', import.meta.url), 'utf8')
  const window = {}
  vm.runInNewContext(src, { window, Date, Object, Array, String, Number, Math, JSON, isFinite, parseInt, parseFloat })
  const values = window.DEMO_DATA?.settings?.values
  assert.ok(values && typeof values === 'object', 'demo-data 应有 settings.values')
  const missing = []
  for (const g of SETTINGS_GROUPS) for (const f of g.fields) {
    if (readPath(values, f.path) === undefined) missing.push(f.path)
  }
  assert.deepEqual(missing, [], '设置表单没有默认值的字段')
})

test('G22-07 时间段控件的增删按钮带 data-window-path，不再把非 windows 路径写死', () => {
  const fx = appFixture()
  const html = fx.windowsControl({ path: 'daily.windows' }, [['21:00', '23:00']])
  assert.match(html, /data-window-path="daily\.windows"/)
  assert.ok(WEBUI_APP.includes("getAttribute('data-window-path') || 'windows'"))
})

test('G23-02/03/04/05/06/07/08 客户端修复结构仍在', () => {
  assert.match(CHUNKS['00-zprovider.js'], /setError\(''\)/)
  assert.match(CHUNKS['04-pressure-lab.js'], /const safeRoute = \(value\) =>/)
  assert.ok(!CHUNKS['04-pressure-lab.js'].includes('JSON.parse(point.snapshot.route)'))
  assert.match(CHUNKS['01-tab-load.js'], /jget\('\/archive\/usage'\)[\s\S]*current\(\)[\s\S]*setArchivePanel/)
  assert.match(CHUNKS['05-pressure-charts.js'], /safeRoute\(/)
  assert.match(CHUNKS['01-state-load.js'], /\[diaryCur, diary, diaryTick\]/)
  assert.match(CHUNKS['01-state-load.js'], /cache\[diaryCur\] = \{ error:/)
  assert.match(CHUNKS['07-tab-home-bili.js'], /日记没读出来/)
  assert.match(CHUNKS['07-tab-home-bili.js'], /setDiaryTick\(\(n\) => n \+ 1\)/)
  assert.ok(!CHUNKS['02-actions.js'].includes('const save = async (silent = false)'))
  assert.match(CHUNKS['01-state-load.js'], /\/session-pressure\?composite=1/)
  assert.match(CHUNKS['05-pressure-charts.js'], /role: 'tablist'/)
  assert.match(CHUNKS['05-pressure-charts.js'], /aria-selected/)
})

test('G24-07/08/09/10/11/12/13 客户端修复结构仍在', () => {
  const mem = CHUNKS['08-tab-memory-plugins.js']
  assert.match(mem, /loadArchiveUsage\(keepMsg = false\)/)
  assert.match(mem, /scanArchive\(keepMsg = false\)/)
  assert.match(mem, /setAP\(\{ busy: false, msg: doneMsg \}\)/)
  const shell = CHUNKS['00-shell.js']
  assert.match(shell, /const uiRuntime = \{ fieldTimers: Object\.create\(null\), workSeq: 0 \}/)
  const grow = CHUNKS['06-tab-status-grow.js']
  assert.match(grow, /fieldTimers\.proactiveMax = setTimeout/)
  assert.match(grow, /fieldTimers\.worksVersionsPerDay = setTimeout/)
  assert.match(grow, /const seq = \+\+uiRuntime\.workSeq/)
  const home = CHUNKS['07-tab-home-bili.js']
  assert.match(home, /if \(askBusy\) return/)
  assert.match(home, /答好了，但列表刷新失败/)
  assert.match(home, /自检没查成/)
  assert.match(CHUNKS['10-data-handlers.js'], /document\.body\.appendChild\(a\)[\s\S]*a\.click\(\)[\s\S]*a\.remove\(\)/)
  assert.match(shell, /data-window-path|document\.body\.appendChild\(a\)/)
  assert.match(CHUNKS['01-state-load.js'], /addEventListener\('wheel', onWheel, \{ passive: false \}\)/)
  assert.match(mem, /'data-zoom-overlay': '1'/)
})

test('G25-03 非法称呼（引号/反斜杠/结束脚本标签）不破坏内联 DATA', () => {
  for (const she of ['"', '\\', '</script>', '$&', 'a\nb']) {
    const html = renderWikiPage({ pronoun: she })
    const m = html.match(/var DATA = ([\s\S]*?);\n/)
    assert.ok(m, '页面应有内联 DATA')
    assert.doesNotThrow(() => JSON.parse(m[1]), `称呼 ${JSON.stringify(she)} 应可解析`)
    assert.ok(!m[1].includes('</script>'), '内联 JSON 里不能有裸的 </script>')
  }
})

test('G25-04 随包发布的星图模板不含开发机绝对路径', () => {
  const html = Buffer.from(MEMORY_MAP_HTML_B64, 'base64').toString('utf8')
  assert.ok(!html.includes('file:///'), '模板不应含 file:///')
  assert.ok(!html.includes('deepseekagent'), '模板不应含维护者本机目录')
})

test('G25-05 说明页 escRe 转义反斜杠，搜索词可安全进 RegExp', () => {
  const html = renderWikiPage()
  const m = html.match(/function escRe\(s\)\{[\s\S]*?return out\s*\}/)
  assert.ok(m, '页面应含 escRe')
  const escRe = new Function(`${m[0]}; return escRe`)()
  assert.equal(escRe('\\'), '\\\\')
  assert.equal(escRe('a.b'), 'a\\.b')
  assert.doesNotThrow(() => new RegExp(escRe('\\C:\\tmp')))
})

test('G25-06 说明服务拒绝越界端口并给出可显示的错误状态', () => {
  closeWikiServer('audit3f')
  try {
    const api = startWikiServer({ root: 'audit3f', port: 70000, getHtml: () => '<p>x</p>' })
    assert.equal(typeof api.error, 'string')
    // 70000 越界应回退到默认端口（可能被占再退回随机端口），但不能把异常吞掉后永远空地址。
    assert.ok(api.url === '' || api.url.startsWith('http://127.0.0.1:'), 'url 要么待监听要么是有效回环地址')
    assert.equal(wikiUrl('audit3f'), api.url)
    assert.equal(wikiError('audit3f'), api.error)
  } finally {
    closeWikiServer('audit3f')
  }
})
