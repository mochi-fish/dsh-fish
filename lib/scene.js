/**
 * scene.js —— 她留下的一个具体画面
 *
 * 为什么单独一件工具，而不是塞进 growth_commit：画面不是判断，也不能变成判断。
 * 它只记「那一刻看见/听见了什么」——一个物件、一句原话、一个动作；30–80 字，
 * 至少指回一条真实发生过的事。不进 beliefs、不进立场、不进身份段，默认也不混进
 * 普通回忆，只有她明确按 kind="scene" 翻，或问「那天什么画面」时才出现。
 *
 * 为什么跟开关走：这是 1.2.0 的新入口，默认关；关着时工具根本不注册，她不会
 * 每轮在工具面里看见一扇锁着的门（同 her_soul，2026-12-05，用户 m03565）。
 */

import { defineTool } from './tool.js'
import { appendEvent, paths, readEvents, rootDir } from './store.js'
import { envelopeOf, gateStageOf, rememberGateStage } from './derive.js'
import { loadConfig } from './settings.js'
import { checkCaller, guardWrite } from './tenant.js'
import { trimmedSessionId } from './sid.js'
import { isHerSessionId } from './restrict.js'
import { readChannels } from './channels.js'
import { noteRegisteredTool, forgetRegisteredTool } from './toolreg.js'
import { withUseDuringRegistration } from './use.js'

const SCENE_MIN = 30
const SCENE_MAX = 80
const SCENE_SOFT_COUNT = 10
const SCENE_SOFT_CHARS = 400

function clipText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

async function inGroupRoom(root, sessionId) {
  if (!sessionId) return false
  // 账本里的会话号有的带 `session-` 前缀、有的不带（2026-12-07，审查报告 P1-1）：
  // 比之前先归一，否则群房里记的画面会漏拦成私房画面。
  const rooms = await readChannels(root).catch(() => [])
  return rooms.some((r) => trimmedSessionId(r.sessionId) === trimmedSessionId(sessionId) && r.scene === 'group')
}

/**
 * @param {string} root
 * @param {{ text: string, refs: string[], sessionId?: string }} input
 */
export async function writeScene(root, input) {
  const { config } = await loadConfig(root)
  if (config?.scene?.enabled !== true) {
    return { ok: false, id: '', note: '画面记录没开。' }
  }
  const text = clipText(input.text)
  if (text.length < SCENE_MIN) {
    return { ok: false, id: '', note: `画面至少写 ${SCENE_MIN} 字：一个物件、一句原话，或者一个动作。` }
  }
  if (text.length > SCENE_MAX) {
    return { ok: false, id: '', note: `画面最多 ${SCENE_MAX} 字：只留这一瞬，不要写解释。` }
  }
  const refs = (Array.isArray(input.refs) ? input.refs : [])
    .map((x) => String(x ?? '').trim())
    .filter(Boolean)
    .slice(0, 6)
  if (!refs.length) {
    return { ok: false, id: '', note: '画面要指回具体的那件事：refs 里至少放一条 ev_… 的 id。' }
  }

  const { events } = await readEvents(root)
  // refs 必须指向真实发生过的事：her_dream / her_say 都查，her_scene 以前只管截到 6 条，
  // 于是假编号也能写进事件、召回时溯源不到（2026-12-18 审计 G31-14）。
  const known = new Set((events ?? []).map((e) => e?.id).filter(Boolean))
  const missing = refs.filter((id) => !known.has(id))
  if (missing.length) {
    return { ok: false, id: '', note: `这几条翻不到：${missing.join('、')}。场景没记；refs 只填你翻得到的事。` }
  }
  const gate = await gateStageOf(root)
  // 少传 root 会让门坎落在「最近一次记下的」而不是这一次的（2026-12-07，审查报告 P1-1）。
  rememberGateStage(root, gate)
  const stamp = envelopeOf(events, { growthDays: config.growthDays, gateStage: gate })
  const today = (events ?? []).filter((e) => e?.type === 'scene' && Number(e.day) === Number(stamp.day))
  const chars = today.reduce((n, e) => n + String(e.text ?? '').length, 0)
  const over = today.length >= SCENE_SOFT_COUNT || chars + text.length > SCENE_SOFT_CHARS

  const ev = await appendEvent(
    { type: 'scene', text, refs, sessionId: input.sessionId },
    { ...stamp, source: 'system' },
    root,
  )
  return {
    ok: true,
    id: ev?.id ?? '',
    note: over
      ? '记下了。今天记得有点多，挑最想留的那一瞬；这条还是写下了。'
      : '记下了。',
  }
}

function makeSceneTool(root) {
  return defineTool({
    name: 'her_scene',
    description:
      '把这一刻的画面留下来：一个物件、一句原话、一个动作，30–80 字。' +
      '只写你看见/听见的，不写解释，也不写「我很感动」这种判断。' +
      '它不进判断、不进身份段，平时翻回忆不会混进来；只有你按 kind="scene" 翻，或问「那天什么画面」时才看得到。' +
      '至少用 refs 指回一条真实发生过的事。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '30–80 字；只留一个瞬间。' },
        refs: {
          type: 'array',
          items: { type: 'string' },
          description: '至少一条 ev_…，指回这件事的原话/事件。',
        },
      },
      required: ['text', 'refs'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          id: { type: 'string' },
          note: { type: 'string' },
        },
        required: ['ok', 'note'],
      },
      render: (_args, out) => [{ type: 'text', text: out.note }],
    },
    async execute(args, exec) {
      try {
        const who = sceneTenant
          ? guardWrite(sceneTenant, exec, 'her_scene')
          : checkCaller(root, exec, {
            herDir: paths(root).herDir,
            tool: 'her_scene',
            outsideOk: false,
            isHerSession: (sid) => isHerSessionId(sid, paths(root).herDir),
          })
        if (!who.ok) return { ok: false, id: '', note: who.note || who.why || '这条会话不在她屋里。' }
        if (await inGroupRoom(root, who.sessionId)) {
          return { ok: false, id: '', note: '群房里不记这种私人的画面。' }
        }
        return await writeScene(root, {
          text: args?.text,
          refs: args?.refs,
          sessionId: who.sessionId,
        })
      } catch {
        return { ok: false, id: '', note: '这一瞬没记上（写的时候出了点问题）。' }
      }
    },
  })
}

let sceneCtx = null
let sceneRoot = ''
let sceneHandle = null
let sceneTenant = null

function disposeScene() {
  const h = sceneHandle
  sceneHandle = null
  if (!h) return
  try {
    if (typeof h === 'function') h()
    else if (typeof h.dispose === 'function') h.dispose()
  } catch {
    // 卸不下也不能挡启动；下一次挂载会再试。
  }
  // 同 her_soul：收窄名单按注册记录现算，卸下之后必须销账。
  forgetRegisteredTool('her_scene')
}

function mountScene(root) {
  if (!sceneCtx?.tools?.register) return null
  // 设置页保存时会走 syncScene：已经挂着就先卸再挂（2026-12-07，审查报告 P1-1）。
  // 不卸的话同一条 ctx 上会留下两份 her_scene，收窄名单也记两笔。
  if (sceneHandle) disposeScene()
  sceneHandle = sceneCtx.tools.register(makeSceneTool(root))
  if (sceneHandle) noteRegisteredTool('her_scene')
  return sceneHandle
}

/**
 * 启动时按开关决定挂不挂。返回句柄，便于调用方/测试。
 * @param {object} ctx
 * @param {{ root?: string, enabled?: boolean, tenant?: any }} deps
 */
export function registerScene(ctx, deps = {}) {
  sceneCtx = ctx
  sceneRoot = deps.root ?? rootDir()
  sceneTenant = deps.tenant ?? null
  disposeScene()
  if (deps.enabled !== false) mountScene(sceneRoot)
  return sceneHandle
}

/**
 * 设置页保存后当场挂/卸，不用重启。
 * @param {string} root
 * @param {boolean} enabled
 * @returns {{ ok: boolean, on: boolean, changed: boolean }}
 */
export function syncScene(root = rootDir(), enabled = false) {
  sceneRoot = root || sceneRoot
  if (!sceneCtx?.tools?.register) return { ok: false, on: false, changed: false }
  const before = Boolean(sceneHandle)
  // 2026-12-07（审查报告 P1-1）：热挂载也要经过 `withUse`。
  // 启动那次是包在 `withUseDuringRegistration` 里注册的，所以能记下「她用过 her_scene」；
  // 设置页保存这条路径从前直接 `mountScene`，同一个工具经它挂上就永远不记使用经验。
  if (enabled === true) withUseDuringRegistration(sceneCtx, sceneRoot, () => mountScene(sceneRoot))
  else disposeScene()
  return { ok: true, on: Boolean(sceneHandle), changed: before !== Boolean(sceneHandle) }
}
