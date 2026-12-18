// @ts-check
/**
 * 可替换来源与只读路由的登记处。
 *
 * 为什么存在：1.4.0 起，第三方可以登记「档案原文来源」「素材来源」「观测只读路由」，
 * 但不允许改动她的事件流、派生和人格。这里只存元信息和只读函数，登记即返回 dispose，
 * 断开插件时一并清掉，不把第三方对象留在全局里过夜。
 *
 * 边界：所有登记项必须 `readOnly: true`；这里不写盘、不碰 `events.jsonl`、不注册可写路由。
 * 观测扩展路由只接受 GET，返回值由 `/dsh-fish/ext/<id>` 统一包上 `schemaVersion`。
 *
 * 关键数字：`CAPABILITIES_VERSION = 1`，和《第三方适配指南》里的兼容矩阵同一版。
 *
 * 溯源：2026-12-14 用户 m06838 批准「只做 capability registry + 四个面 + 只读数据 + 模板」。
 */

import { SOURCE_KINDS } from './contract.js'

export const CAPABILITIES_VERSION = 1

/** @typedef {'archiveSource' | 'materialSource' | 'observeRoute'} CapabilityKind */

/** @type {Record<CapabilityKind, Map<string, any>>} */
const registries = {
  archiveSource: new Map(),
  materialSource: new Map(),
  observeRoute: new Map(),
}

const ID_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/

/** @param {string} message */
function reject(message) {
  throw new Error(`能力登记被拒：${message}`)
}

/** @param {unknown} value */
function cleanId(value) {
  const id = String(value ?? '').trim()
  if (!ID_RE.test(id)) reject(`id 只能是 1-40 位小写字母、数字、点、下划线或短横线：${id || '(空)'}`)
  return id
}

/** @param {unknown} value */
function cleanVersion(value) {
  const version = Number(value)
  if (!Number.isInteger(version) || version < 1) reject('version 必须是正整数')
  return version
}

/**
 * @param {CapabilityKind} kind
 * @param {any} descriptor
 */
function register(kind, descriptor) {
  if (!descriptor || typeof descriptor !== 'object') reject('缺少能力描述')
  const id = cleanId(descriptor.id)
  if (descriptor.readOnly !== true) reject(`${id} 必须声明 readOnly: true；可写能力不走这张表`)
  if (registries[kind].has(id)) reject(`id 已被占用：${id}`)
  const entry = Object.freeze({
    ...descriptor,
    id,
    kind,
    readOnly: true,
    version: cleanVersion(descriptor.version),
  })
  registries[kind].set(id, entry)
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    registries[kind].delete(id)
  }
}

/**
 * 档案原文来源。只读：给 `search(input)`，由 `her_archive` 在 provider 选中时调用。
 * @param {{ id: string, version: number, label?: string, available?: () => boolean | Promise<boolean>, search: (input: any) => any }} descriptor
 */
export function registerArchiveSource(descriptor) {
  if (!descriptor || typeof descriptor.search !== 'function') reject('archiveSource 需要 search(input) 函数')
  return register('archiveSource', descriptor)
}

/**
 * 素材来源。只读：登记 name/kind/tool，`allSources()` 会把它并进来。
 * @param {{ id: string, version: number, label?: string, sourceKind: string, tool?: string }} descriptor
 */
export function registerMaterialSource(descriptor) {
  if (!descriptor || !SOURCE_KINDS.includes(String(descriptor.sourceKind ?? ''))) {
    reject(`materialSource 需要合法的 sourceKind（${SOURCE_KINDS.join(' / ')} 之一）`)
  }
  return register('materialSource', descriptor)
}

/**
 * 观测只读路由。只允许 GET；返回对象会由 `/dsh-fish/ext/<id>` 包上 `schemaVersion`。
 * @param {{ id: string, version: number, path: string, label?: string, handler: (input: { req: any, url: URL, path: string }) => any }} descriptor
 */
export function registerObserveRoute(descriptor) {
  const path = String(descriptor?.path ?? '')
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('..')) {
    reject(`observeRoute 的 path 必须是从 / 开始、不含 .. 的只读路径：${path || '(空)'}`)
  }
  if (typeof descriptor?.handler !== 'function') reject('observeRoute 需要 handler')
  return register('observeRoute', { ...descriptor, path })
}

/** @param {string} id */
export function getArchiveSource(id) {
  return registries.archiveSource.get(String(id ?? '')) ?? null
}

export function getArchiveSources() {
  return [...registries.archiveSource.values()]
}

export function getMaterialSources() {
  return [...registries.materialSource.values()]
}

export function getObserveRoutes() {
  return [...registries.observeRoute.values()]
}

/**
 * 只读快照，给观测台和 issue 模板用；不含函数，深冻结。
 */
export function capabilities() {
  const project = (/** @type {any} */ entry) => ({
    id: entry.id,
    kind: entry.kind,
    readOnly: true,
    version: entry.version,
    label: String(entry.label ?? ''),
    ...(entry.kind === 'materialSource' ? { sourceKind: entry.sourceKind, tool: String(entry.tool ?? '') } : {}),
    ...(entry.kind === 'observeRoute' ? { path: entry.path } : {}),
  })
  const report = {
    version: CAPABILITIES_VERSION,
    readOnly: true,
    archiveSources: getArchiveSources().map(project),
    materialSources: getMaterialSources().map(project),
    observeRoutes: getObserveRoutes().map(project),
  }
  return deepFreeze(report)
}

/** @param {any} value */
function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
  for (const key of Object.keys(value)) deepFreeze(value[key])
  return Object.freeze(value)
}

/** 测试专用：清空登记，避免用例互相污染。 */
export function resetCapabilitiesForTest() {
  for (const map of Object.values(registries)) map.clear()
}
