/**
 * 档案库的原文来源。
 *
 * 为什么单独一层：档案只该有一个“原文源”。用户可能同时装 trillion-context
 * 或别的长期上下文插件，它们也存原话；两套各写一份，既浪费空间，又会在
 * 检索时给出不一致的原文。这里只做“选谁”，不碰具体的读写实现。
 *
 * 边界：trillion 只接只读原文检索；检测到但没选时明确回“待选择”，
 * 而不是退回 native 再写一份。auto 只负责检测，不自动安装/调用外部插件。
 */
// @ts-check
import fs from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readJson } from './store.js'
import { readTrillionEndpoint } from './trillion-client.js'
import { getArchiveSource, getArchiveSources } from './capabilities.js'

export const PROVIDER_NATIVE = 'native'
export const PROVIDER_TRILLION = 'trillion'
export const PROVIDER_VALUES = ['auto', PROVIDER_NATIVE, PROVIDER_TRILLION]
export const TRILLION_CHOICES = ['unset', 'local', 'trillion', 'both']

/** 设置校验用：内置三档 + 当前代码登记的第三方来源。 */
export function providerValues() {
  return ['auto', PROVIDER_NATIVE, PROVIDER_TRILLION, ...getArchiveSources().map((s) => s.id)]
}

const DETECT_TTL = 60_000
let detectCache = null

const NATIVE = Object.freeze({
  id: PROVIDER_NATIVE,
  label: '本机对话原文',
  available: true,
  reason: '',
  needsChoice: false,
})

const TRILLION_LABEL = 'trillion-context 只读原文账本'
// 只读接通：不读代理内部 index.db，只认它写出来的 proxy-origin / history-token。
// 找不到状态目录时仍然回 trillion（不退回 native 写一份），但 available=false，
// 让写路径继续跳过、读路径说清“代理没跑”，而不是假装没有原文。
async function trillionProvider() {
  const ep = readTrillionEndpoint()
  if (!ep.discovered) {
    // 有 proxy-origin、没有 history-token：多半是 1.1.0 的 history.enabled=false，
    // 不是「代理没跑」。分开说，免得用户去查端口。（2026-12-09，真 1.1.0 烟测）
    const reason = ep.originFound && !ep.tokenFound
      ? '找到了 trillion 的代理地址，但读不到 history-token。trillion 1.1.x 在 history.enabled=false 时不会写这个文件；先在它的设置里打开历史入口再重启。'
      : '没找到 trillion 的代理状态（proxy-origin / history-token）；先把 trillion 跑起来，或确认状态目录没被改。'
    return {
      id: PROVIDER_TRILLION,
      label: TRILLION_LABEL,
      available: false,
      reason,
      needsChoice: false,
    }
  }
  return {
    id: PROVIDER_TRILLION,
    label: TRILLION_LABEL,
    available: true,
    reason: '原文只读 trillion 的账本；本地档案不再写第二份。它只分「她/不是她」，没有场合和逐句说话人。',
    needsChoice: false,
  }
}

// 用户选了“两个都用”：本地照写，同时保留 trillion。明确告知会重复，不假装没这回事。
const NATIVE_BOTH = Object.freeze({
  id: PROVIDER_NATIVE,
  label: '本机对话原文（同时保留 trillion）',
  available: true,
  reason: '你选了“两个都用”：本地会继续记一份原文；但 her_archive 仍只读本地，不会把 trillion 的结果合并进来。要查 trillion 的账本，把原文来源切到“只用 trillion”。',
  needsChoice: false,
  duplicate: true,
})

// 检测到 trillion、但用户还没选：先停写，避免默认又写一份；UI 给三选一。
const NEEDS_CHOICE = Object.freeze({
  id: PROVIDER_TRILLION,
  label: 'trillion-context（待选择）',
  available: false,
  reason: '检测到 trillion-context。它可能也有一份原文账本；先选“用本地 / 只用 trillion / 两个都用”，再决定写不写。',
  needsChoice: true,
})

function looksLikeTrillion(name) {
  return /(?:^|\/)(?:@mochi-fish\/)?trillion-context$/.test(String(name || ''))
}

// DSH 的数据根可以用 DSH_HOME 搬走，跟 archive-import.js 的 dshHome() 同一个口径。
function profilesDir() {
  const fromEnv = String(process.env.DSH_HOME || '').trim()
  return join(fromEnv ? resolve(fromEnv) : join(homedir(), '.dsh'), 'profiles')
}

function currentProfileDir() {
  try {
    const here = fileURLToPath(import.meta.url).replace(/\\/g, '/')
    const m = /\/profiles\/([^/]+)\/node_modules\//.exec(here)
    if (m) return join(profilesDir(), m[1])
  } catch {
    // 源码目录跑测试时没有 profile 路径，退回 env。
  }
  const name = process.env.DSH_PROFILE || process.env.DSH_PROFILE_NAME || ''
  if (name) return join(profilesDir(), String(name))
  return ''
}

async function profileHasTrillion(profileDir) {
  if (!profileDir) return false
  const pkg = await readJson(join(profileDir, 'package.json'), null)
  const names = [
    ...Object.keys(pkg?.dependencies || {}),
    ...Object.keys(pkg?.bundles || {}),
    ...(Array.isArray(pkg?.bundles) ? pkg.bundles : []),
  ]
  if (names.some(looksLikeTrillion)) return true
  return (
    fs.existsSync(join(profileDir, 'node_modules', '@mochi-fish', 'trillion-context', 'package.json')) ||
    fs.existsSync(join(profileDir, 'node_modules', 'trillion-context', 'package.json'))
  )
}

async function detectHasTrillion() {
  if (detectCache && Date.now() - detectCache.at < DETECT_TTL) return detectCache.has
  // 包名不一定直接挂在 profile 上（可能被别的插件带进来）；状态目录里已经有
  // proxy-origin + history-token，就说明原文本事已经在跑，不能再默认写第二份。
  const has = (await profileHasTrillion(currentProfileDir())) || readTrillionEndpoint().discovered
  detectCache = { at: Date.now(), has }
  return has
}

/** 清掉检测缓存；配置里明确改了 provider 或用户选了 trillion 方案时用。 */
export function clearArchiveProviderCache() {
  detectCache = null
}

/**
 * @param {string} root
 * @param {any} cfg
 * @returns {Promise<{id:string,label:string,available:boolean,reason:string,needsChoice:boolean,duplicate?:boolean,source?:any}>}
 */
export async function resolveArchiveProvider(root, cfg) {
  const mode = String(cfg?.archive?.provider || 'auto')
  const registered = getArchiveSource(mode)
  if (registered) {
    let available = true
    try {
      available = typeof registered.available === 'function' ? await registered.available() : true
    } catch {
      available = false
    }
    return {
      id: registered.id,
      label: registered.label || registered.id,
      available,
      reason: available
        ? '原文只读这个登记来源；本地档案不再写第二份。'
        : '这个登记来源报告自己不可用；本地档案仍不写，先检查它。',
      needsChoice: false,
      source: registered,
    }
  }
  if (mode === PROVIDER_NATIVE) return NATIVE
  if (mode === PROVIDER_TRILLION) return trillionProvider()
  // 用户明确选过某个第三方来源、但现在登记表里找不到它（插件被卸载/禁用）：
  // 不能悄悄落回 auto 再变成本机 native，否则用户以为还在用那个来源，本地却
  // 又开始写第二份原文。保留选择的 id、明确说不可用，让写入和导入都停下。
  if (mode !== 'auto') {
    return {
      id: mode,
      label: '未登记的原文来源',
      available: false,
      reason: `原文来源「${mode}」没有登记（插件可能被卸载或禁用）；本地档案不会悄悄改回本机写入。请重新启用那个插件，或在设置里切回内置来源。`,
      needsChoice: false,
    }
  }
  const has = await detectHasTrillion()
  if (!has) return NATIVE
  const choice = String(cfg?.archive?.trillionChoice || 'unset')
  if (choice === 'local') return NATIVE
  if (choice === 'both') return NATIVE_BOTH
  if (choice === 'trillion') return trillionProvider()
  return NEEDS_CHOICE
}

/** 只给 UI / 诊断用，不带原文。 */
export async function archiveProviderInfo(root, cfg) {
  const p = await resolveArchiveProvider(root, cfg)
  return {
    id: p.id,
    label: p.label,
    available: p.available,
    reason: p.reason,
    needsChoice: p.needsChoice === true,
    choice: String(cfg?.archive?.trillionChoice || 'unset'),
    mode: String(cfg?.archive?.provider || 'auto'),
    duplicate: p.duplicate === true,
  }
}
