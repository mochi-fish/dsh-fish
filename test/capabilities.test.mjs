/**
 * 可替换来源与只读路由的登记处（1.4.0）
 *
 * 只盯三件事：登记能不能被消费方看到、dispose 后是不是干净、可写/重名/坏路径会不会被拒。
 * 不做端到端 HTTP 测试——路由挂载在 observe.js 里，由现有的 observe 测试覆盖栅栏。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  capabilities,
  registerArchiveSource,
  registerMaterialSource,
  registerObserveRoute,
  resetCapabilitiesForTest,
} from '../lib/capabilities.js'
import { resolveArchiveProvider } from '../lib/archive-provider.js'
import { allSources } from '../lib/sources.js'

test('登记的原文来源能被选中，dispose 后不再冒充内置档', async () => {
  resetCapabilitiesForTest()
  const dispose = registerArchiveSource({
    id: 'demo-archive',
    version: 1,
    label: '演示账本',
    readOnly: true,
    search: async () => ({ ok: true, total: 0, text: '' }),
  })
  const picked = await resolveArchiveProvider('', { archive: { provider: 'demo-archive' } })
  assert.equal(picked.id, 'demo-archive')
  assert.equal(picked.label, '演示账本')
  assert.equal(picked.available, true)
  assert.equal(typeof picked.source?.search, 'function')
  assert.equal(capabilities().archiveSources[0].id, 'demo-archive')

  dispose()
  const after = await resolveArchiveProvider('', { archive: { provider: 'demo-archive' } })
  // 来源插件被卸载/禁用后不能悄悄退回本地，也不能假装还能读（2026-12-17，审计 G15-04）。
  assert.equal(after.id, 'demo-archive')
  assert.equal(after.available, false)
  assert.equal(after.needsChoice, false)
  assert.equal(after.source, undefined)
  assert.match(after.reason, /没有登记/)
  resetCapabilitiesForTest()
})

test('可写能力、重名和坏观测路径都当场拒绝', () => {
  resetCapabilitiesForTest()
  assert.throws(
    () => registerArchiveSource({ id: 'writable', version: 1, readOnly: false, search: () => ({}) }),
    /readOnly/,
  )
  const dispose = registerObserveRoute({ id: 'demo-route', version: 1, readOnly: true, path: '/demo', handler: () => ({}) })
  assert.throws(
    () => registerObserveRoute({ id: 'demo-route', version: 1, readOnly: true, path: '/other', handler: () => ({}) }),
    /已被占用/,
  )
  assert.throws(
    () => registerObserveRoute({ id: 'bad-path', version: 1, readOnly: true, path: '/a/../b', handler: () => ({}) }),
    /path/,
  )
  dispose()
  resetCapabilitiesForTest()
})

test('登记的素材来源并进 allSources，内置重名仍优先', () => {
  resetCapabilitiesForTest()
  const dispose = registerMaterialSource({
    id: 'demo-notes',
    version: 1,
    readOnly: true,
    sourceKind: 'opinion',
    tool: 'demo_tool',
    label: '演示笔记',
  })
  const list = allSources({ tools: { sources: [{ name: 'mine', kind: 'fact' }] } })
  const names = list.map((s) => s.name)
  assert.ok(names.includes('bili'))
  assert.ok(names.includes('demo-notes'))
  assert.ok(names.includes('mine'))
  // bili 是内置来源，第三方不能借同名覆盖它的分级。
  assert.equal(list.find((s) => s.name === 'bili').kind, 'fact')

  dispose()
  assert.equal(allSources({}).some((s) => s.name === 'demo-notes'), false)
  resetCapabilitiesForTest()
})

test('能力表是深冻结的只读快照', () => {
  resetCapabilitiesForTest()
  const report = capabilities()
  assert.equal(report.readOnly, true)
  assert.equal(report.version, 1)
  assert.ok(Object.isFrozen(report))
  assert.ok(Object.isFrozen(report.archiveSources))
  assert.throws(() => {
    report.version = 2
  }, TypeError)
  resetCapabilitiesForTest()
})

test('观测扩展只登记元信息，渲染由 /ext 统一负责', () => {
  resetCapabilitiesForTest()
  const dispose = registerObserveRoute({
    id: 'demo-route',
    version: 2,
    readOnly: true,
    path: '/demo',
    label: '演示只读页',
    handler: () => ({ ok: true }),
  })
  const route = capabilities().observeRoutes[0]
  assert.equal(route.id, 'demo-route')
  assert.equal(route.path, '/demo')
  assert.equal(route.version, 2)
  assert.equal(Object.hasOwn(route, 'handler'), false)
  dispose()
  assert.equal(capabilities().observeRoutes.length, 0)
  resetCapabilitiesForTest()
})
