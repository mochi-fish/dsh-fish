/**
 * 没被认领的会话（1.1.4，用户 m04091）。
 *
 * 起因：改成按会话 id 认人之后，有些桥自己建会话、又不带任何可辨识的来信标记，
 * 插件只会写一条「认识的会话之外的动静，只记他来过」的日志。日志没人看，
 * 用户就以为她还在正常长——其实轮数、他说的话、她的回复全断了。
 *
 * 这里把这类会话记下来，设置页那块「桥建会话的目录」旁边能看见、能一键填入。
 * 只是提示用的台账：不进事件流、不参与认人判据，删了也不影响功能。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { retryRenameSync } from './rename.js'
import { bareSessionId } from './sid.js'
import { stripBom } from './store.js'

const FILE_NAME = 'unclaimed.json'
/** 只留最近 14 天：太久以前的会话再出现，目录也未必还是那个。 */
const KEEP_MS = 14 * 24 * 60 * 60 * 1000
/** 最多记 20 条，够摆一屏；每来一条新消息都写盘也太吵。 */
const MAX = 20

/** 数据目录下的文件名。 */
export function unclaimedFile(root) {
  return join(String(root ?? ''), FILE_NAME)
}

function readRaw(root) {
  try {
    const parsed = JSON.parse(stripBom(readFileSync(unclaimedFile(root), 'utf8')))
    const list = Array.isArray(parsed?.list) ? parsed.list : []
    return list
      .map((x) => ({
        sessionId: String(x?.sessionId ?? ''),
        cwd: String(x?.cwd ?? ''),
        kind: String(x?.kind ?? ''),
        at: Number(x?.at ?? 0) || 0,
      }))
      .filter((x) => x.sessionId)
  } catch {
    return []
  }
}

function writeRaw(root, list) {
  const file = unclaimedFile(root)
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, JSON.stringify({ version: 1, list }, null, 0), 'utf8')
  retryRenameSync(tmp, file)
}

function prune(list, now = Date.now()) {
  return list
    .filter((x) => x.at > 0 && now - x.at <= KEEP_MS)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX)
}

/** 会话 id 统一去掉宿主加的 `session-` 前缀，展示和比较都用短的。 */
function shortId(id) {
  return bareSessionId(id)
}

/**
 * 记下一条「在说话、但没被认领」的会话。
 *
 * 同一条会话十分钟内只写一次；只记确实像桥的东西（kind 是 user、又没时区也没 rpcId，
 * 或者别的插件 kind）——本机别的会话里他自己打的字不记，不然提示会被正常使用塞满。
 *
 * @param {string} root
 * @param {{ sessionId?: string, cwd?: string, kind?: string, at?: number }} [info]
 * @returns {boolean} 真的写了盘才 true
 */
export function noteUnclaimed(root, { sessionId = '', cwd = '', kind = '', at = Date.now() } = {}) {
  const sid = shortId(sessionId)
  if (!sid) return false
  const list = readRaw(root)
  const i = list.findIndex((x) => x.sessionId === sid)
  const prev = i >= 0 ? list[i] : null
  if (prev && at - prev.at < 10 * 60 * 1000 && prev.cwd === String(cwd ?? '')) return false
  const next = prev
    ? list.map((x, n) => (n === i ? { ...x, cwd: String(cwd ?? ''), kind: String(kind ?? ''), at } : x))
    : [...list, { sessionId: sid, cwd: String(cwd ?? ''), kind: String(kind ?? ''), at }]
  writeRaw(root, prune(next, at))
  return true
}

/**
 * 现在还没被认领的会话，最近说话的在前。
 * @param {string} root
 * @param {number} [now]
 */
export function listUnclaimed(root, now = Date.now()) {
  return prune(readRaw(root), now)
}

/** 认领成功 / 用户处理完，把这条从提示里摘掉。 */
export function forgetUnclaimed(root, sessionId) {
  const sid = shortId(sessionId)
  const list = readRaw(root)
  const next = list.filter((x) => x.sessionId !== sid)
  if (next.length === list.length) return false
  writeRaw(root, next)
  return true
}
