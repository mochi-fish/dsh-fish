#!/usr/bin/env node
import fs from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const PACKAGE_NAMES = ['@ssamurias/dsh-fish', 'dsh-fish']
const BACKUP_RE = /^backup-v[\w.-]+$/i

export function parseArgs(argv = process.argv.slice(2), env = process.env) {
  const values = new Map()
  const flags = new Set()
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i]
    if (item === '--dry-run' || item === '--to-release') {
      flags.add(item)
      continue
    }
    if (!['--data-dir', '--profile', '--backup-dir', '--pnpm-node', '--pnpm-script'].includes(item)) {
      throw new Error(`未知参数：${item}`)
    }
    const value = argv[++i]
    if (!value || value.startsWith('--')) throw new Error(`${item} 后面需要路径`)
    values.set(item, value)
  }
  const dataDir = path.resolve(values.get('--data-dir') || env.DSH_FISH_HOME || path.join(os.homedir(), '.dsh-fish'))
  const profileDir = values.get('--profile') ? path.resolve(values.get('--profile')) : ''
  if (!profileDir) throw new Error('必须指定 --profile <profile目录>')
  return {
    dataDir,
    profileDir,
    backupDir: values.has('--backup-dir') ? path.resolve(values.get('--backup-dir')) : '',
    pnpmNode: values.get('--pnpm-node') || '',
    pnpmScript: values.get('--pnpm-script') || '',
    dryRun: flags.has('--dry-run'),
    toRelease: flags.has('--to-release'),
  }
}

function inside(parent, target) {
  const rel = path.relative(parent, target)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
}

function samePath(left, right) {
  const a = path.resolve(left)
  const b = path.resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

async function readOptionalRegularFile(file, label) {
  let stat
  try { stat = await fs.lstat(file) } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`${label} 必须是普通文件`)
  return fs.readFile(file)
}

function parseJson(text, label) {
  try { return JSON.parse(text.replace(/^\uFEFF/, '')) } catch { throw new Error(`${label} 不是合法 JSON`) }
}

function packageNameOf(pkgJson) {
  const name = String(pkgJson?.name ?? '')
  if (!PACKAGE_NAMES.includes(name)) throw new Error(`备份包名不受支持：${name || '空'}`)
  return name
}

function dependencyLocation(profileJson) {
  // 先找 scoped 新包名、再退回旧裸名：两种键同时存在时，选中的必须是能过
  // --to-release 校验的那条，同时 releaseProfile 会把旧键一并收敛掉。
  for (const name of PACKAGE_NAMES) {
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      if (profileJson?.[field] && Object.hasOwn(profileJson[field], name)) return { field, name }
    }
  }
  return null
}

function releaseProfile(profileJson, version) {
  const next = structuredClone(profileJson)
  // 依赖原来挂在哪条字段就写回哪条；多个字段都有鱼时优先 dependencies（插件包在主依赖里）。
  const field = ['dependencies', 'devDependencies', 'optionalDependencies'].find((depField) => {
    const deps = profileJson?.[depField]
    return deps && typeof deps === 'object' && PACKAGE_NAMES.some((name) => Object.hasOwn(deps, name))
  }) ?? 'dependencies'
  if (!next[field] || typeof next[field] !== 'object') next[field] = {}
  // 历史上新旧包名可能同时挂在 dependencies / devDependencies / optionalDependencies 里；
  // 只改第一条会留下裸名 `dsh-fish`，下次安装两条鱼打架。这里把它们收敛成唯一一条 scoped 依赖。
  for (const depField of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    if (!next[depField] || typeof next[depField] !== 'object') continue
    for (const name of PACKAGE_NAMES) delete next[depField][name]
  }
  next[field][PACKAGE_NAMES[0]] = version
  return next
}

function lockSections(lines) {
  const sections = new Map()
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^([A-Za-z][\w-]*):\s*$/.exec(lines[i])
    if (match) sections.set(match[1], i)
  }
  return sections
}

function lockMapping(line) {
  const match = /^(\s*)(?:'((?:[^']|'')+)'|"((?:[^"\\]|\\.)+)"|([^:\s][^:]*)):\s*(?:.*)?$/.exec(line)
  if (!match) return null
  return { indent: match[1].length, key: String(match[2] ?? match[3] ?? match[4]).replace(/''/g, "'") }
}

function removeFishLockEntries(lines, sectionStart, sectionEnd) {
  const output = []
  const removed = []
  for (let i = sectionStart + 1; i < sectionEnd;) {
    const mapping = lockMapping(lines[i])
    if (!mapping || mapping.indent !== 2) {
      output.push(lines[i++])
      continue
    }
    let end = i + 1
    while (end < sectionEnd) {
      if (!lines[end].trim()) { end += 1; continue }
      const next = lockMapping(lines[end])
      if (next && next.indent <= mapping.indent) break
      end += 1
    }
    const fishKey = mapping.key.startsWith('@ssamurias/dsh-fish@') || mapping.key.startsWith('dsh-fish@')
    if (fishKey) removed.push(mapping.key)
    else output.push(...lines.slice(i, end))
    i = end
  }
  return { lines: [...lines.slice(0, sectionStart + 1), ...output, ...lines.slice(sectionEnd)], removed }
}

function removeFishImporterEntries(lines, sectionStart, sectionEnd) {
  const output = []
  for (let i = sectionStart + 1; i < sectionEnd;) {
    const mapping = lockMapping(lines[i])
    if (!mapping || mapping.indent < 6 || !PACKAGE_NAMES.includes(mapping.key)) {
      output.push(lines[i++])
      continue
    }
    let end = i + 1
    while (end < sectionEnd) {
      if (!lines[end].trim()) { end += 1; continue }
      const next = lockMapping(lines[end])
      if (next && next.indent <= mapping.indent) break
      end += 1
    }
    i = end
  }
  return [...lines.slice(0, sectionStart + 1), ...output, ...lines.slice(sectionEnd)]
}

export function cleanCodeloadLock(lockText, version) {
  const eol = lockText.includes('\r\n') ? '\r\n' : '\n'
  let lines = lockText.split(/\r?\n/)
  const removed = []
  for (const section of ['packages', 'snapshots']) {
    const starts = lockSections(lines)
    const start = starts.get(section)
    if (start === undefined) continue
    const next = [...starts.values()].filter(index => index > start).sort((a, b) => a - b)[0] ?? lines.length
    const result = removeFishLockEntries(lines, start, next)
    lines = result.lines
    removed.push(...result.removed)
  }

  const starts = lockSections(lines)
  const importers = starts.get('importers')
  if (importers !== undefined) {
    const next = [...starts.values()].filter(index => index > importers).sort((a, b) => a - b)[0] ?? lines.length
    lines = removeFishImporterEntries(lines, importers, next)
  }
  const result = lines.join(eol)
  return { text: result, removed: [...new Set(removed)] }
}

async function noSymlinks(root) {
  const rootStat = await fs.lstat(root)
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('备份包目录无效或包含链接')
  const stack = [root]
  while (stack.length) {
    const current = stack.pop()
    const entries = await fs.readdir(current, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.isSymbolicLink()) throw new Error(`备份包含链接项，拒绝恢复：${entry.name}`)
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === 'node_modules') throw new Error('备份包包含嵌套 node_modules，拒绝恢复')
        stack.push(path.join(current, entry.name))
      }
    }
  }
}

async function packageDigests(root) {
  const rootStat = await fs.lstat(root)
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('恢复后的插件包目录无效或包含链接')
  const files = new Map()
  const stack = [{ dir: root, prefix: '' }]
  while (stack.length) {
    const { dir, prefix } = stack.pop()
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name
      const absolute = path.join(dir, entry.name)
      if (entry.isSymbolicLink()) throw new Error('恢复后的插件包包含链接项')
      if (relative === '.dsh-update.json') {
        if (!entry.isFile()) throw new Error('恢复后的通道标记必须是普通文件')
        continue
      }
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === 'node_modules') throw new Error('插件包包含嵌套 node_modules，拒绝恢复')
        stack.push({ dir: absolute, prefix: relative })
      }
      else if (entry.isFile()) {
        const digest = crypto.createHash('sha256').update(await fs.readFile(absolute)).digest('hex')
        files.set(relative, digest)
      }
    }
  }
  return files
}

async function packageMatchesBackup(backupDir, installed) {
  const backup = await packageDigests(backupDir)
  if (backup.size !== installed.size) return false
  for (const [file, digest] of backup) if (installed.get(file) !== digest) return false
  return true
}

async function assertInstalledTargetInProfile(profileDir, targetPackageDir) {
  const modulesDir = await fs.realpath(path.join(profileDir, 'node_modules'))
  const installedDir = await fs.realpath(targetPackageDir)
  if (!inside(modulesDir, installedDir)) throw new Error('pnpm 安装后的插件路径不在 profile node_modules 中')
  return installedDir
}

async function assertSafeParents(root, target) {
  const rel = path.relative(root, path.dirname(target))
  let current = root
  for (const part of rel.split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    try {
      const stat = await fs.lstat(current)
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`profile 包路径父目录不安全：${current}`)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
  }
}

async function atomicWrite(file, text) {
  const temp = `${file}.recover-${process.pid}-${crypto.randomUUID()}.tmp`
  await fs.writeFile(temp, text)
  await fs.rename(temp, file)
}

async function selectBackup(dataDir, explicit) {
  const updatesDir = path.resolve(dataDir, 'updates')
  if (explicit) {
    if (!inside(updatesDir, explicit) || !samePath(path.dirname(explicit), updatesDir)) throw new Error('备份目录必须是 --data-dir/updates 下的直接子目录')
    return explicit
  }
  let entries
  try { entries = await fs.readdir(updatesDir, { withFileTypes: true }) } catch { throw new Error(`找不到更新备份目录：${updatesDir}`) }
  const candidates = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !BACKUP_RE.test(entry.name)) continue
    const dir = path.join(updatesDir, entry.name)
    try {
      const st = await fs.lstat(dir)
      if (st.isSymbolicLink()) continue
      await fs.access(path.join(dir, 'package.json'))
      await fs.access(path.join(dir, 'pkg', 'package.json'))
      candidates.push({ dir, mtimeMs: st.mtimeMs })
    } catch { /* 半成品备份不可恢复 */ }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)
  if (!candidates.length) throw new Error('没有找到含 package.json 与 pkg/ 的完整 backup-v* 备份')
  return candidates[0].dir
}

export async function buildRecoveryPlan(options) {
  const dataDir = path.resolve(options.dataDir)
  const profileDir = path.resolve(options.profileDir)
  const backupDir = await selectBackup(dataDir, options.backupDir || '')
  if (!inside(path.resolve(dataDir, 'updates'), backupDir) || !samePath(path.dirname(backupDir), path.resolve(dataDir, 'updates'))) {
    throw new Error('备份目录必须位于数据目录 updates 下')
  }
  const backupStat = await fs.lstat(backupDir)
  if (!backupStat.isDirectory() || backupStat.isSymbolicLink()) throw new Error('备份目录无效')
  const profileStat = await fs.stat(profileDir).catch(() => null)
  if (!profileStat?.isDirectory()) throw new Error('profile 目录不存在')
  await noSymlinks(path.join(backupDir, 'pkg'))
  const savedProfileBytes = await readOptionalRegularFile(path.join(backupDir, 'package.json'), '备份 package.json')
  if (!savedProfileBytes) throw new Error('备份缺少 package.json')
  const savedProfile = parseJson(savedProfileBytes.toString('utf8'), '备份 package.json')
  const savedFishBytes = await readOptionalRegularFile(path.join(backupDir, 'pkg', 'package.json'), '备份插件 package.json')
  if (!savedFishBytes) throw new Error('备份缺少插件 package.json')
  const savedFish = parseJson(savedFishBytes.toString('utf8'), '备份插件 package.json')
  const packageName = packageNameOf(savedFish)
  const version = String(savedFish.version ?? '')
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error('备份插件版本无效')
  if (options.toRelease && !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('备份包不是正式版本，不能用 --to-release 标记为正式版')
  await fs.access(path.join(backupDir, 'pkg', 'lib', 'index.js'))

  const originalMeta = await fs.readFile(path.join(backupDir, 'pkg', '.dsh-update.json'), 'utf8').then(text => parseJson(text, '备份通道标记')).catch(error => {
    if (error?.code === 'ENOENT') return { channel: 'release', commit: null, version }
    throw error
  })
  const meta = options.toRelease
    ? { channel: 'release', commit: null, version }
    : { channel: originalMeta.channel === 'beta' ? 'beta' : 'release', commit: originalMeta.channel === 'beta' ? String(originalMeta.commit || '') : null, version }
  if (meta.channel === 'beta' && !/^[a-f0-9]{40}$/i.test(meta.commit)) throw new Error('备份 beta 通道标记缺少完整 commit')

  let profileJson = savedProfile
  const dependency = dependencyLocation(profileJson)
  if (!dependency) throw new Error('备份 profile package.json 未声明大肥鱼依赖')
  if (options.toRelease && (packageName !== PACKAGE_NAMES[0] || dependency.name !== PACKAGE_NAMES[0])) {
    throw new Error('--to-release 仅支持 scoped 插件包与对应的 profile 依赖')
  }
  if (options.toRelease) profileJson = releaseProfile(profileJson, version)
  const lockPath = path.join(backupDir, 'pnpm-lock.yaml')
  let lockText = ''
  const lockBytes = await readOptionalRegularFile(lockPath, '备份 pnpm-lock.yaml')
  if (lockBytes) lockText = lockBytes.toString('utf8')
  let cleanedEntries = []
  if (options.toRelease && lockText) {
    const cleaned = cleanCodeloadLock(lockText, version)
    lockText = cleaned.text
    cleanedEntries = cleaned.removed
  }
  const targetPackageDir = path.join(profileDir, 'node_modules', ...packageName.split('/'))
  await assertSafeParents(profileDir, targetPackageDir)
  return { dataDir, profileDir, backupDir, packageName, version, meta, profileJson, lockText, hasLock: Boolean(lockText), cleanedEntries, targetPackageDir, toRelease: Boolean(options.toRelease) }
}

function runPnpm(plan, options) {
  const args = ['install', '--offline', '--ignore-scripts']
  if (options.pnpmNode && options.pnpmScript) {
    return spawnSync(options.pnpmNode, [options.pnpmScript, ...args], { cwd: plan.profileDir, stdio: 'inherit', windowsHide: true })
  }
  if (process.platform === 'win32') {
    return spawnSync('cmd.exe', ['/d', '/s', '/c', `pnpm ${args.join(' ')}`], { cwd: plan.profileDir, stdio: 'inherit', windowsHide: true })
  }
  return spawnSync('pnpm', args, { cwd: plan.profileDir, stdio: 'inherit' })
}

export async function recoverUpdate(options, { install = runPnpm } = {}) {
  const plan = await buildRecoveryPlan(options)
  if (options.dryRun) return { ...plan, dryRun: true }

  const profileManifest = path.join(plan.profileDir, 'package.json')
  const profileLock = path.join(plan.profileDir, 'pnpm-lock.yaml')
  const previousManifest = await readOptionalRegularFile(profileManifest, 'profile package.json')
  const previousLock = await readOptionalRegularFile(profileLock, 'profile pnpm-lock.yaml')
  const previousTarget = await fs.lstat(plan.targetPackageDir).then(() => true).catch(error => {
    if (error?.code === 'ENOENT') return false
    throw error
  })
  const nodeModulesDir = path.join(plan.profileDir, 'node_modules')
  const realNodeModulesDir = await fs.realpath(nodeModulesDir).catch(error => {
    if (error?.code === 'ENOENT' && !previousTarget) return ''
    throw error
  })
  if (previousTarget) {
    const realPreviousTarget = await fs.realpath(plan.targetPackageDir)
    if (!inside(realNodeModulesDir, realPreviousTarget)) throw new Error('现有插件目录的真实路径不在 profile node_modules 中，拒绝快照')
  }
  const ignoredTarget = path.join(nodeModulesDir, '.ignored', ...plan.packageName.split('/'))
  await assertSafeParents(plan.profileDir, ignoredTarget)
  const previousIgnored = await fs.lstat(ignoredTarget).then(() => true).catch(error => {
    if (error?.code === 'ENOENT') return false
    throw error
  })
  const transactionDir = path.join(plan.profileDir, `.dsh-recovery-${process.pid}-${crypto.randomUUID()}`)
  const savedTarget = path.join(transactionDir, 'previous-package')
  const savedIgnored = path.join(transactionDir, 'previous-ignored')
  const stagedPackage = path.join(path.dirname(plan.targetPackageDir), `.${path.basename(plan.targetPackageDir)}-recover-${crypto.randomUUID()}`)
  let targetTouched = false
  let targetMoved = false
  let ignoredMoved = false
  let ignoredPrepared = false
  await fs.mkdir(transactionDir)
  const restoreIgnored = async () => {
    if (!ignoredPrepared) return
    await fs.rm(ignoredTarget, { recursive: true, force: true })
    if (ignoredMoved) {
      await fs.mkdir(path.dirname(ignoredTarget), { recursive: true })
      await fs.rename(savedIgnored, ignoredTarget)
      ignoredMoved = false
      ignoredPrepared = false
      return
    }
    let current = path.dirname(ignoredTarget)
    while (inside(nodeModulesDir, current)) {
      await fs.rmdir(current).catch(() => {})
      current = path.dirname(current)
    }
    ignoredPrepared = false
  }
  try {
    await fs.mkdir(path.dirname(plan.targetPackageDir), { recursive: true })
    if (previousIgnored) {
      await fs.mkdir(path.dirname(savedIgnored), { recursive: true })
      await fs.rename(ignoredTarget, savedIgnored)
      ignoredMoved = true
      ignoredPrepared = true
    }
    if (previousTarget) {
      await fs.rename(plan.targetPackageDir, savedTarget)
      targetMoved = true
    }
    await fs.rm(stagedPackage, { recursive: true, force: true })
    await fs.cp(path.join(plan.backupDir, 'pkg'), stagedPackage, { recursive: true, verbatimSymlinks: false })
    await fs.rm(path.join(stagedPackage, '.dsh-update.json'), { force: true })
    await fs.rename(stagedPackage, plan.targetPackageDir)
    targetTouched = true
    await atomicWrite(profileManifest, Buffer.from(`${JSON.stringify(plan.profileJson, null, 2)}\n`))
    if (plan.hasLock) await atomicWrite(profileLock, plan.lockText)
    else await fs.rm(profileLock, { force: true })
    ignoredPrepared = true
    const result = await install(plan, options)
    if (result?.error || (Number.isInteger(result?.status) && result.status !== 0) || result?.signal) {
      throw new Error(`pnpm install --offline 失败（${result.error || result.signal || result.status}）`)
    }
    const installedDir = await assertInstalledTargetInProfile(plan.profileDir, plan.targetPackageDir)
    const installedFiles = await packageDigests(installedDir)
    const installedManifest = parseJson(await fs.readFile(path.join(installedDir, 'package.json'), 'utf8'), '恢复后的插件 package.json')
    if (installedManifest.name !== plan.packageName || String(installedManifest.version) !== plan.version) {
      throw new Error('pnpm install 后的插件包与恢复备份不一致')
    }
    await fs.access(path.join(installedDir, 'lib', 'index.js'))
    if (!plan.toRelease && !await packageMatchesBackup(path.join(plan.backupDir, 'pkg'), installedFiles)) {
      throw new Error('pnpm install 后的插件文件与恢复备份不一致')
    }
    if (!installedFiles.size) throw new Error('pnpm install 后的插件包为空')
    await restoreIgnored()
    await atomicWrite(path.join(plan.targetPackageDir, '.dsh-update.json'), `${JSON.stringify(plan.meta)}\n`)
  } catch (error) {
    const rollbackErrors = []
    await fs.rm(stagedPackage, { recursive: true, force: true }).catch(rollbackError => rollbackErrors.push(rollbackError))
    if (targetMoved || targetTouched || !previousTarget) {
      await fs.rm(plan.targetPackageDir, { recursive: true, force: true }).catch(rollbackError => rollbackErrors.push(rollbackError))
    }
    if (targetMoved) {
      await fs.mkdir(path.dirname(plan.targetPackageDir), { recursive: true }).catch(rollbackError => rollbackErrors.push(rollbackError))
      await fs.rename(savedTarget, plan.targetPackageDir).catch(rollbackError => rollbackErrors.push(rollbackError))
    }
    await restoreIgnored().catch(rollbackError => rollbackErrors.push(rollbackError))
    const restoreFile = async (file, bytes) => {
      if (bytes === null) await fs.rm(file, { force: true })
      else await atomicWrite(file, bytes)
    }
    await restoreFile(profileManifest, previousManifest).catch(rollbackError => rollbackErrors.push(rollbackError))
    await restoreFile(profileLock, previousLock).catch(rollbackError => rollbackErrors.push(rollbackError))
    if (!rollbackErrors.length) {
      await fs.rm(transactionDir, { recursive: true, force: true }).catch(rollbackError => rollbackErrors.push(rollbackError))
    }
    if (rollbackErrors.length) {
      const details = rollbackErrors.map(item => item?.message ?? String(item)).join('; ')
      throw new Error(`${error?.message ?? error}；回滚未能完整恢复（${details}），现场快照保留于 ${transactionDir}`)
    }
    throw new Error(`${error?.message ?? error}；已回滚到恢复前状态`)
  }
  await fs.rm(transactionDir, { recursive: true, force: true }).catch(() => {})
  return { ...plan, dryRun: false }
}

export function usage() {
  return '用法：node scripts/recover-update.mjs --profile <profile目录> [--data-dir <数据目录>] [--backup-dir <backup-v*目录>] [--dry-run] [--to-release]'
}

async function main(argv = process.argv.slice(2)) {
  if (argv.includes('--help') || argv.includes('-h')) { console.log(usage()); return 0 }
  try {
    const options = parseArgs(argv)
    const result = await recoverUpdate(options)
    console.log(`${result.dryRun ? '预览' : '恢复完成'}：${path.basename(result.backupDir)} → profile；版本 ${result.version}，通道 ${result.meta.channel}${result.toRelease ? '；已清理 beta/codeload 锁定' : ''}`)
    if (result.cleanedEntries?.length) console.log(`移除锁文件条目：${result.cleanedEntries.join(', ')}`)
    if (result.dryRun) console.log('没有写入文件。确认以上 profile 与备份无误后，去掉 --dry-run 执行。')
    return 0
  } catch (error) {
    console.error(`恢复失败：${error?.message ?? error}`)
    return 1
  }
}

const invoked = (() => {
  try {
    const argvPath = process.argv[1]
    if (!argvPath) return false
    // 经目录联接 / 符号链接调用时 argv[1] 与 import.meta.url 是两种写法，取 realpath 再比。
    return realpathSync(argvPath) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  }
})()
if (invoked) process.exitCode = await main()
