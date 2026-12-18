// 一次性提示（2026-11-29，用户 m04096 / m04349）。
//
// 只放「升级之后第一次打开才该看见一次」的话：不是设置项，也不是她读的东西。
// 已读标记单独落在 notice-seen.json，不进事件流、不进 state.json——那两份都有各自的
// 语义（事件是她的账，state 是她的状态），一条给用户看的提示不该混进去。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { retryRenameSync } from './rename.js'
import { stripBom } from './store.js'

const NOTICES = [
  {
    id: 'bridge-dirs-1.1.4',
    title: '注意：桥接插件可能兼容失效',
    body: [
      '最近几个版本的更新，调整了按会话 ID 认大肥鱼的机制，有部分桥接插件可能会兼容失效。如果失效，可能出现的情况包括不加说话次数、没记判断，影响成长等等。',
      '请检查一下你的桥接插件是否有问题。已提供兼容接口，具体在「插件」页：对于起独立端口的桥接插件，给了一个自定义端口功能；对于起独立会话目录的桥接插件，给了一个自定义对话目录的功能。设置一次并重启即可生效。',
      '谢谢！如果有问题也可以联系作者。',
    ],
  },
]

/** 当前这版要提示的全部条目（给测试与路由用）。 */
export function currentNotices() {
  return NOTICES.map((n) => ({ id: n.id, title: n.title, body: [...n.body] }))
}

function seenFile(root) {
  return join(root, 'notice-seen.json')
}

function readSeen(root) {
  try {
    const parsed = JSON.parse(stripBom(readFileSync(seenFile(root), 'utf8')))
    const seen = parsed?.seen
    return seen && typeof seen === 'object' && !Array.isArray(seen) ? seen : {}
  } catch {
    // 读不出来就当没提示过：宁可再提示一次，也不要让一条提示永远不出现。
    return {}
  }
}

/** 还没点过「知道了」的条目。 */
export function listNotices(root) {
  const seen = readSeen(root)
  return NOTICES.filter((n) => !seen[n.id]).map((n) => ({ id: n.id, title: n.title, body: [...n.body] }))
}

/**
 * 点过「知道了」：记下 id，返回剩下的条目。
 * 不认识的 id 原样返回——前端传错不该把提示全清掉。
 */
export function dismissNotice(root, id) {
  const want = String(id ?? '')
  if (!NOTICES.some((n) => n.id === want)) return listNotices(root)
  const seen = { ...readSeen(root), [want]: new Date().toISOString() }
  mkdirSync(root, { recursive: true })
  const tmp = `${seenFile(root)}.tmp`
  writeFileSync(tmp, JSON.stringify({ version: 1, seen }, null, 2))
  retryRenameSync(tmp, seenFile(root))
  return listNotices(root)
}
