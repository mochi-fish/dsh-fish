#!/usr/bin/env node
// 安装自查：插件没跑起来的时候用这个。
//
// 为什么需要它：DSH 加载的是 node_modules 里那份**副本**，不是 profile 里写的那条源目录；
// 而 pnpm 装到一半失败时，副本可能是个空目录。插件自己这时候根本没被执行，
// 所以它「自检」看不见自己没装进来——只能从外面查。
//
// 用法（零依赖，node 18+ 就能跑，不需要插件已加载）：
//   node check-install.mjs
//   node check-install.mjs --home D:/DSH --profile desktop
// 不写 --home 时用环境变量 DSH_HOME，没设就是 ~/.dsh。
//
// 退出码：0 = 看着没问题；1 = 查到不对劲；2 = 参数/环境问题。

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join, posix, resolve } from 'node:path'

export const PKG_NAME = '@ssamurias/dsh-fish'
// 改名（0.8.10）之前的裸名。老 profile 里留下的还是它，认它只为把「装的是哪条鱼」查清楚。
const LEGACY_NAMES = ['dsh-fish']
const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies']
const SYSTEM_USERNAME = (() => { try { return userInfo().username } catch { return '' } })()

/** 这个脚本自己所属的包名：跟着 package.json 走，以后再改名不用回来改这里。 */
export function ownName() {
  try {
    const name = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))?.name
    if (typeof name === 'string' && name.trim()) return name.trim()
  } catch {
    // 落在只拷贝了 tools/ 的地方时读不到，用默认值
  }
  return PKG_NAME
}

/** 认哪些依赖键：自己的名字优先，再认改名前的裸名。 */
export function pkgNames() {
  const own = ownName()
  return LEGACY_NAMES.includes(own) ? [own] : [own, ...LEGACY_NAMES]
}

/** 形如 `D:/x`、`D:\x`、`\\server\share` 的 Windows 绝对路径 */
function isWinAbs(p) {
  return /^[A-Za-z]:[\\/]/.test(p) || /^\\\\/.test(p)
}

/** 按 Windows 语义拼相对路径——POSIX 上的 path.resolve 认不得盘符 */
function winResolve(base, rel) {
  const b = base.replace(/\\/g, '/')
  const drive = /^([A-Za-z]:)/.exec(b)?.[1] ?? ''
  const rest = b.slice(drive.length) || '/'
  return drive + posix.resolve(rest, rel.replace(/\\/g, '/'))
}

/** `file:D:/x` / `file:/d/x` / `file:../../x` → 绝对路径；`link:` 和其它协议返回 ''。 */
export function parseFileDep(spec, profileDir) {
  if (typeof spec !== 'string') return ''
  const m = /^file:(.+)$/.exec(spec.trim())
  if (!m) return ''
  const raw = m[1].trim()
  if (!raw) return ''
  // Windows 绝对路径（`D:/x`、`D:\x`、`\\server\share`）在 POSIX 上也必须原样保留：
  // `path.resolve('/home/runner', 'D:/x')` 会把它当成相对路径，拼成
  // `/home/runner/D:/x`（CI 上 3 个 ubuntu job 就是这么红的，2026-10-30）。
  if (isWinAbs(raw)) return raw.replace(/\\/g, '/')
  // profile 目录本身是 Windows 路径（Windows 上跑、或在 Linux 上核对 Windows 的配置）：
  // 按 Windows 语义拼，否则 POSIX 的 resolve 会把 `C:/p/desktop` 也当相对路径。
  if (isWinAbs(String(profileDir ?? ''))) return winResolve(String(profileDir), raw)
  return resolve(profileDir, raw)
}

/** `link:D:/x` / `link:../fish` → 解析后的源目录；其它协议返回 ''。 */
export function parseLinkDep(spec, profileDir) {
  if (typeof spec !== 'string') return ''
  const m = /^link:(.+)$/.exec(spec.trim())
  if (!m) return ''
  const raw = m[1].trim()
  if (!raw) return ''
  if (isWinAbs(raw)) return raw.replace(/\\/g, '/')
  if (isWinAbs(String(profileDir ?? ''))) return winResolve(String(profileDir), raw)
  return resolve(profileDir, raw)
}

/**
 * 从 package.json 文本里找出这个包是哪条依赖。
 * 返回 {name, dep}：name 是命中的依赖键（决定 node_modules 里的副本在哪），dep 是写法。
 * 坏 JSON 返回 null；没装这个包返回 {name:'', dep:''}。
 */
export function readDepEntry(text) {
  let pkg
  try {
    // profile 的 package.json 可能带 BOM（Windows 编辑器常见）；不剥掉会被当成坏 JSON，
    // 把装着 fish 的 profile 误判成「没装」。与 findPackageJsonVersion 保持一致。
    pkg = JSON.parse(String(text).replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
  for (const name of pkgNames()) {
    for (const f of DEP_FIELDS) {
      const v = pkg?.[f]?.[name]
      if (typeof v === 'string') return { name, dep: v }
    }
  }
  return { name: '', dep: '' }
}

/** 从 package.json 文本里取依赖写法；坏 JSON 返回 null，没装返回空串。 */
export function readDep(text) {
  const entry = readDepEntry(text)
  return entry === null ? null : entry.dep
}

/** 从 npm 装的写法：`^1.4.6`、`1.4.6`、`latest`、`npm:包@版本`。带路径、网址或别的协议的都不算。 */
export function isRegistryDep(spec) {
  const s = String(spec ?? '').trim()
  return /^npm:/.test(s) || (Boolean(s) && !/[:/\\]/.test(s))
}

/** 读一个目录里 package.json 的版本号；读不到返回 ''。 */
export function versionOf(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))?.version ?? ''
  } catch {
    return ''
  }
}

/** 数一个目录里 .js 文件的个数（副本是空的 / 只落了一半，这个数字会明显偏低）。 */
export function countJs(dir) {
  let n = 0
  const walk = (d, depth) => {
    if (depth > 3) return
    let items = []
    try {
      items = readdirSync(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const it of items) {
      if (it.name === 'node_modules') continue
      if (it.isDirectory()) walk(join(d, it.name), depth + 1)
      else if (it.name.endsWith('.js') || it.name.endsWith('.mjs')) n += 1
    }
  }
  walk(dir, 0)
  return n
}

/**
 * 查一个 profile。
 * 返回 {profile, pkgName, source, sourceVersion, copy, copyVersion, sourceJs, copyJs, verdict, why}
 * verdict: ok | registry | linked | empty-copy | stale-copy | no-dep | no-profile
 */
export function inspectProfile(profileDir) {
  const pkgFile = join(profileDir, 'package.json')
  const out = {
    profile: profileDir,
    pkgName: '',
    source: '',
    sourceVersion: '',
    copy: '',
    copyVersion: '',
    sourceJs: 0,
    copyJs: 0,
    verdict: 'no-profile',
    why: '',
  }
  if (!existsSync(pkgFile)) {
    out.why = '这个 profile 里没有 package.json'
    return out
  }
  let text
  try {
    text = readFileSync(pkgFile, 'utf8')
  } catch (err) {
    out.why = `package.json 读不了：${err?.message ?? err}`
    return out
  }
  const entry = readDepEntry(text)
  if (entry === null) {
    out.why = 'package.json 不是合法 JSON'
    return out
  }
  if (!entry.dep) {
    out.verdict = 'no-dep'
    out.why = `profile 的 dependencies 里没有 ${pkgNames().join(' 或 ')}`
    return out
  }
  const dep = entry.dep
  out.pkgName = entry.name
  // 副本按**命中的依赖键**拼：带 scope 的包落在 node_modules/@scope/name，
  // 不能拿短名去猜（0.8.10 改名后这里一直指着一个不存在的路径）。
  out.copy = join(profileDir, 'node_modules', entry.name)
  out.verdict = 'no-dep'
  out.why = `依赖写法是 ${dep}`
  if (dep.startsWith('link:')) {
    out.source = parseLinkDep(dep, profileDir)
    if (!out.source || !existsSync(out.source) || !statSync(out.source).isDirectory() || !versionOf(out.source)) {
      out.verdict = 'broken-link'
      out.why = `依赖是 ${dep}，但 link 源目录不存在或没有可读的 package.json（${out.source || '路径解析不出来'}）`
      return out
    }
    out.sourceVersion = versionOf(out.source)
    out.sourceJs = countJs(out.source)
    if (!existsSync(out.copy) || !versionOf(out.copy)) {
      out.verdict = 'broken-link'
      out.why = `link 源目录在 ${out.source}，但 node_modules 里的 ${entry.name} 不存在或解析不到源目录（软链断了或没装）`
      return out
    }
    out.copyVersion = versionOf(out.copy)
    out.copyJs = countJs(out.copy)
    out.verdict = 'linked'
    out.why = `依赖写法是 ${dep}（软链指向 ${out.source}，副本与源目录都是 ${out.copyVersion}）`
    return out
  }

  // 从 npm 装的没有源目录可比，看装没装上就够了。
  if (isRegistryDep(dep)) {
    out.copyVersion = versionOf(out.copy)
    out.copyJs = countJs(out.copy)
    if (!out.copyVersion || !out.copyJs) {
      out.verdict = 'empty-copy'
      out.why = `依赖写法是 ${dep}，但 node_modules/${entry.name} 里没有装好的包：没装成功，或只落了一半`
    } else {
      out.verdict = 'registry'
      out.why = `从 npm 装的 ${out.copyVersion}（依赖写法 ${dep}，${out.copyJs} 个 js 文件）`
    }
    return out
  }

  out.source = parseFileDep(dep, profileDir)
  if (!out.source) {
    out.why = `依赖写法是 ${dep}（不是 file:，没法定位源目录）`
    return out
  }
  out.sourceVersion = versionOf(out.source)
  out.copyVersion = versionOf(out.copy)
  out.sourceJs = countJs(out.source)
  out.copyJs = countJs(out.copy)

  if (!existsSync(out.copy)) {
    out.verdict = 'empty-copy'
    out.why = `node_modules 里没有 ${entry.name}：pnpm 根本没装成功`
  } else if (!out.copyVersion) {
    out.verdict = 'empty-copy'
    out.why = `node_modules/${entry.name} 里没有能读的 package.json：副本是空的或只落了一半`
  } else if (out.copyJs < out.sourceJs * 0.8) {
    out.verdict = 'empty-copy'
    out.why = `副本只有 ${out.copyJs} 个 js 文件，源目录有 ${out.sourceJs} 个：装了一半`
  } else if (out.copyVersion !== out.sourceVersion) {
    out.verdict = 'stale-copy'
    out.why = `源目录是 ${out.sourceVersion || '?'}，跑的是 ${out.copyVersion}（副本没跟上）`
  } else {
    out.verdict = 'ok'
    out.why = `副本与源目录都是 ${out.copyVersion}（${out.copyJs} 个 js 文件）`
  }
  return out
}

/** DSH 的数据根：先看环境变量 DSH_HOME，没设就是 ~/.dsh。 */
export function dshHome() {
  const fromEnv = String(process.env.DSH_HOME || '').trim()
  return fromEnv ? resolve(fromEnv) : join(homedir(), '.dsh')
}

/** 找出一个 DSH_HOME 下所有装过这个包的 profile。 */
export function findProfiles(home = dshHome()) {
  const root = join(home, 'profiles')
  if (!existsSync(root)) return []
  const out = []
  for (const name of readdirSync(root)) {
    const dir = join(root, name)
    try {
      if (!statSync(dir).isDirectory()) continue
    } catch {
      continue
    }
    if (!existsSync(join(dir, 'package.json'))) continue
    const entry = readDepEntry(readFileSync(join(dir, 'package.json'), 'utf8'))
    if (entry?.dep) out.push(dir)
  }
  return out
}

function readJsonFile(file) {
  try { return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) } catch { return null }
}

export function redactDiagnosticText(value, roots = []) {
  let text = String(value ?? '')
  if (SYSTEM_USERNAME.length > 1) {
    const escapedUser = SYSTEM_USERNAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    text = text.replace(new RegExp(escapedUser, 'gi'), '<USER>')
  }
  const uniqueRoots = [...new Set(roots.map((root) => String(root ?? '').trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
  for (const root of uniqueRoots) {
    for (const variant of new Set([root, root.replace(/\\/g, '/'), root.replace(/\//g, '\\')])) {
      if (!variant) continue
      const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      text = text.replace(new RegExp(escaped, 'gi'), '<LOCAL_PATH>')
    }
  }
  text = text
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s"'<>]+@/gi, '$1<REDACTED>@')
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/-]+=*/gi, '<REDACTED>')
    .replace(/(?:github_pat_|ghp_|npm_|sk-)[A-Za-z0-9_-]{8,}/gi, '<REDACTED>')
    .replace(/(\b[A-Za-z0-9_.-]*(?:token|secret|password|passwd|pwd|api[_-]?key|pat|credential)\b\s*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^,\r\n;}\]]+)/gi, '$1<REDACTED>')
    .replace(/(\b(?:cookie|set-cookie)\b\s*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\r\n]+)/gi, '$1<REDACTED>')
    .replace(/(\b(?:authorization|proxy-authorization|cookie|set-cookie|password|passwd|pwd|token|access[_-]?token|refresh[_-]?token|api[_-]?key|secret|client[_-]?secret|credential)\b\s*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^,\r\n;}\]]+)/gi, '$1<REDACTED>')
    .replace(/(\b(?:username|user|profile)\s*[=:]\s*)(?:"[^"]*"|'[^']*'|[^,;\r\n}\]]+)/gi, '$1<REDACTED>')
    .replace(/(?<![A-Za-z0-9_.-])[A-Za-z0-9_.-]+\\[A-Za-z0-9_$.-]+/g, '<USER>')
  const localPath = /(?<![A-Za-z])[A-Za-z]:[\\/]|\\\\[^\\/\s]+[\\/][^\\/\s]+[\\/]|(?<!:)\/\/[^/\s]+\/[^/\s]+(?:\/|(?=\s|$))|\bfile:\/\/\/?(?:[A-Za-z]:)?[\\/]|(?<![\w.])\/(?:home|Users|root|Volumes|tmp|private|mnt|opt|var|workspace|workspaces|etc|srv|media|run|proc|dev)\//i
  text = text.split(/\r?\n/).map(line => localPath.test(line) ? '[log line omitted because it contains a local path]' : line).join('\n')
  text = text.split(/\r?\n/).map((line) =>
    /\b[A-Za-z]:[\\/]|\\\\[^\\\s]+\\|(?:^|[\s=:"'(])\/(?:home|Users|tmp|private|mnt|opt|var)\//i.test(line)
      ? '[log line omitted because it contains a local path]'
      : line,
  ).join('\n')
  return text
    .replace(/([A-Za-z]:[\\/]Users[\\/])[^\\/\s"']+/gi, '$1<USER>')
    .replace(/([\\]{2}[^\\]+[\\][^\\]+[\\]Users[\\])[^\\/\s"']+/gi, '$1<USER>')
    .replace(/\/(?:Users|home)\/[^/\s"']+/g, '/<USER>')
    .replace(/\b(?:user(name)?|profile)\s*[=:]\s*[^\s,;]+/gi, (match) => `${match.split(/[=:]/)[0]}=<REDACTED>`)
}

export function collectUpdateDiagnostics(dataDir = process.env.DSH_FISH_HOME || join(homedir(), '.dsh-fish'), { maxLines = 60, profileDirs = [] } = {}) {
  const updates = join(dataDir, 'updates')
  if (!existsSync(updates)) return { found: false, logs: [], target: null, backups: [] }
  const roots = [dataDir, homedir(), ...profileDirs]
  const logs = []
  const logFile = join(updates, 'last.log')
  if (existsSync(logFile)) {
    try {
      const lines = readFileSync(logFile, 'utf8').split(/\r?\n/).filter((line) => line.trim())
      logs.push(...lines.slice(-Math.max(1, Math.min(120, Number(maxLines) || 60))).map((line) => redactDiagnosticText(line, roots)))
    } catch { logs.push('[last.log unreadable]') }
  }

  const rawTarget = readJsonFile(join(updates, 'verified-target.json'))
  const target = rawTarget && typeof rawTarget === 'object'
    ? Object.fromEntries(['version', 'channel', 'commit', 'source', 'checkedAt', 'at', 'integrity', 'shasum']
      .filter((key) => rawTarget[key] !== undefined && ['string', 'number'].includes(typeof rawTarget[key]))
      .map((key) => [key, typeof rawTarget[key] === 'string' ? redactDiagnosticText(rawTarget[key], roots) : rawTarget[key]]))
    : null

  let entries = []
  try { entries = readdirSync(updates, { withFileTypes: true }) } catch { /* directory disappeared */ }
  const backups = entries
    .filter((entry) => entry.isDirectory() && /^backup-v/i.test(entry.name))
    .map((entry) => {
      const dir = join(updates, entry.name)
      const marker = readJsonFile(join(dir, 'pkg', '.dsh-update.json'))
      return {
        name: redactDiagnosticText(entry.name, roots),
        hasProfileManifest: existsSync(join(dir, 'package.json')),
        hasLock: existsSync(join(dir, 'pnpm-lock.yaml')),
        hasPackage: existsSync(join(dir, 'pkg', 'package.json')),
        version: redactDiagnosticText(versionOf(join(dir, 'pkg')) || '', roots),
        channel: marker?.channel === 'beta' ? 'beta' : marker ? 'release' : '',
        commit: marker?.channel === 'beta' ? redactDiagnosticText(marker.commit ?? '', roots) : '',
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))

  return { found: true, logs, target, backups }
}

export function formatUpdateDiagnostics(dataDir, diagnostics = collectUpdateDiagnostics(dataDir)) {
  if (!diagnostics.found) return '更新诊断：未找到 updates 目录。'
  const lines = ['更新诊断（路径与用户名已脱敏）', '', '最近安装日志：']
  lines.push(...(diagnostics.logs.length ? diagnostics.logs : ['（没有 last.log）']))
  lines.push('', '最近检查目标：', diagnostics.target ? JSON.stringify(diagnostics.target) : '（没有有效的 verified-target.json）')
  lines.push('', '更新备份：')
  if (!diagnostics.backups.length) lines.push('（没有 backup-v* 目录）')
  else for (const backup of diagnostics.backups) lines.push(JSON.stringify(backup))
  return lines.join('\n')
}

const LABEL = {
  ok: '正常',
  registry: '正常（从 npm 装的）',
  linked: '软链安装（已确认指向可用源目录）',
  'broken-link': '软链断了或源目录不可用',
  'stale-copy': '装的是旧副本',
  'empty-copy': '副本空的/装了一半',
  'no-dep': '不是这套装法',
  'no-profile': '没找到 profile',
}

export function main(argv = process.argv.slice(2)) {
  const arg = (name, dflt = '') => {
    const i = argv.indexOf(`--${name}`)
    return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt
  }
  const home = arg('home', dshHome())
  const dataDir = arg('data-dir', process.env.DSH_FISH_HOME || join(homedir(), '.dsh-fish'))
  const includeUpdates = argv.includes('--updates')
  const only = arg('profile', '').toLowerCase()
  const names = pkgNames().join(' 或 ')
  if (includeUpdates) {
    const dirs = findProfiles(home)
    const diagnostics = collectUpdateDiagnostics(dataDir, { profileDirs: dirs })
    console.log(formatUpdateDiagnostics(dataDir, diagnostics))
    return diagnostics.found ? 0 : 2
  }
  let dirs = findProfiles(home)
  if (only) {
    dirs = dirs.filter((d) => d.split(/[\\/]/).pop().toLowerCase() === only)
    if (!dirs.length) {
      console.error(`在 ${home} 里没找到 profile「${only}」，或者它没装 ${names}`)
      return 2
    }
  }
  if (!dirs.length) {
    console.error(`在 ${join(home, 'profiles')} 里没找到任何装过 ${names} 的 profile。数据目录不在这儿的话，加 --home <目录> 再跑一次`)
    return 2
  }

  let bad = 0
  for (const dir of dirs) {
    const r = inspectProfile(dir)
    const name = dir.split(/[\\/]/).pop()
    console.log(`\n[${name}] ${LABEL[r.verdict] ?? r.verdict}`)
    if (r.source) console.log(`  源目录  ${r.source}`)
    if (r.copy && existsSync(r.copy)) console.log(`  实际跑  ${r.copy}`)
    console.log(`  说明    ${r.why}`)
    if (r.verdict === 'empty-copy' || r.verdict === 'stale-copy' || r.verdict === 'broken-link') {
      bad += 1
      if (r.verdict === 'broken-link') {
        console.log('  修法    先确认 link: 指向的源目录与 package.json 还在 → 关掉 DSH → 在 profile 目录里 pnpm install → 再启动')
      } else {
        const rel = `node_modules/${r.pkgName || ownName()}`
        console.log(`  修法    关掉 DSH → 在 profile 目录里 pnpm install --force（或删掉 ${rel}）→ 再启动`)
      }
    }
  }
  console.log(bad ? '\n有问题：上面标出来的那几条按「修法」重装一次。' : '\n看着没问题。')
  return bad ? 1 : 0
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('check-install.mjs')) {
  process.exitCode = main()
}
