// Small post-commit/lifecycle bus; storage and claim registries have no backend dependency.
const listeners = new Set()
const humanRequests = new Map()
export function trustHumanRequest(root, requestId, context) {
  for (const [entry, value] of humanRequests) if (Date.now() - value.at >= 300000) humanRequests.delete(entry)
  const key = `${root}\0${requestId}`
  humanRequests.set(key, { ...context, at: Date.now() })
  return () => humanRequests.delete(key)
}
export function trustedHumanRequest(root, requestId) {
  const value = humanRequests.get(`${root}\0${requestId}`)
  return value && Date.now() - value.at < 300000 ? value : null
}
const providerTools = new Map()
/**
 * 后端声明的工具名：核对形状、保留名单与命名空间，再去重。
 *
 * 2026-12-10（PR #223 评审 2）：原来只查字符形状，插件声明 `bash`、`computer_use`
 * 也会原样进她的白名单。协议写的是「仅私有记忆工具」，所以这里要核对归属：
 * 属于 fish 自己的（`FISH_TOOLS`）和宿主的通用执行工具别名一律挡掉。
 * 保留名单由调用方给——这一层不认识宿主，也不该
 * 反过来 import `restrict.js`（那会成环）。
 * @param {string[]} tools
 * @param {string[]} [reserved]
 * @returns {string[]}
 */
// 宿主执行类的前缀：即使主人点了确认，也不该把这类名字摆进她的白名单。
const RESERVED_PATTERN = /^(her_|growth_|bili_|ask_|ops_|bash|shell|exec|run_|computer_|powershell|cmd|terminal|python|node|read_|write_|edit_|apply_|web_|browser|open_url)/i
export function memoryToolNames(tools, reserved = []) {
  const blocked = new Set((Array.isArray(reserved) ? reserved : []).map(name => String(name)))
  // 名字形状与保留名单只挡掉明显不该进来的；真正的授权是主人在设置页
  // 确认连接时看到的工具清单（config.memory.approvedTools）。
  const names = (Array.isArray(tools) ? tools : [])
    .filter(name => typeof name === 'string' && /^[a-zA-Z0-9_]{1,48}$/.test(name) && !blocked.has(name) && !RESERVED_PATTERN.test(name))
  return [...new Set(names)]
}
export function registerMemoryTools(id, tools, reserved = []) {
  const names = memoryToolNames(tools, reserved)
  providerTools.set(id, names)
  return () => { if (providerTools.get(id) === names) providerTools.delete(id) }
}
/** 所有记忆后端声明过的工具名（没确认的也算）：别的放行口不许替它们绕过确认。 */
export function declaredMemoryTools() {
  return [...providerTools.values()].flat()
}
export function integrationTools(config) {
  if (config?.memory?.paused) return []
  const backend = config?.memory?.backend
  const declared = providerTools.get(backend) || []
  // 只有主人在设置页批准过的名单才进她的白名单；插件自己声明的名字不算授权。
  const approved = config?.memory?.approvedTools?.[backend]
  return Array.isArray(approved) ? declared.filter(name => approved.includes(name)) : []
}
export function onMemoryEvent(fn) { listeners.add(fn); return () => listeners.delete(fn) }
export function emitMemoryEvent(event) {
  for (const listener of listeners) { try { listener(event) } catch { /* listener owns its diagnostics */ } }
}
