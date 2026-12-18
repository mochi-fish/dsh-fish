import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { buildRecoveryPlan, cleanCodeloadLock, parseArgs, recoverUpdate } from '../scripts/recover-update.mjs'
import { recoverLastCmd } from '../lib/selfupdate.js'

async function fixture() {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'fish-recover-'))
  const dataDir = path.join(base, 'data')
  const profileDir = path.join(base, 'profile')
  const backupDir = path.join(dataDir, 'updates', 'backup-v1.3.2-beta.0-abc123-transaction')
  const pkgDir = path.join(backupDir, 'pkg')
  await fs.mkdir(pkgDir, { recursive: true })
  await fs.mkdir(path.join(profileDir, 'node_modules', '@ssamurias', 'dsh-fish'), { recursive: true })
  await fs.writeFile(path.join(backupDir, 'package.json'), JSON.stringify({
    name: 'test-profile',
    dependencies: { '@ssamurias/dsh-fish': 'github:mochi-fish/dsh-fish#' + 'a'.repeat(40), other: '1.0.0' },
  }))
  await fs.writeFile(path.join(pkgDir, 'package.json'), JSON.stringify({ name: '@ssamurias/dsh-fish', version: '1.3.2' }))
  await fs.mkdir(path.join(pkgDir, 'lib'), { recursive: true })
  await fs.writeFile(path.join(pkgDir, 'lib', 'index.js'), 'export default {}\n')
  await fs.writeFile(path.join(pkgDir, '.dsh-update.json'), JSON.stringify({ channel: 'beta', commit: 'a'.repeat(40), version: '1.3.2' }))
  const lock = [
    "lockfileVersion: '9.0'",
    'importers:',
    '  .:',
    '    dependencies:',
    "      '@ssamurias/dsh-fish':",
    '        specifier: github:mochi-fish/dsh-fish#' + 'a'.repeat(40),
    '        version: 1.3.2',
    'packages:',
    "  '@ssamurias/dsh-fish@1.3.2':",
    '    resolution: {tarball: https://codeload.github.com/mochi-fish/dsh-fish/tar.gz/' + 'a'.repeat(40) + '}',
    '  other@1.0.0:',
    '    resolution: {integrity: sha512-other}',
    'snapshots:',
    "  '@ssamurias/dsh-fish@1.3.2': {}",
    '  other@1.0.0: {}',
    '',
  ].join('\n')
  await fs.writeFile(path.join(backupDir, 'pnpm-lock.yaml'), lock)
  await fs.writeFile(path.join(profileDir, 'package.json'), '{"dependencies":{"@ssamurias/dsh-fish":"1.3.1"}}')
  await fs.writeFile(path.join(profileDir, 'pnpm-lock.yaml'), 'currently broken')
  await fs.writeFile(path.join(profileDir, 'node_modules', '@ssamurias', 'dsh-fish', 'broken'), 'broken')
  return { base, dataDir, profileDir, backupDir, pkgDir, lock }
}

test('CLI validates required profile and parses explicit recovery options', () => {
  assert.throws(() => parseArgs([]), /--profile/)
  const opts = parseArgs(['--profile', 'C:\\dsh\\profiles\\desktop', '--data-dir', 'D:\\fish-data', '--dry-run', '--to-release'])
  assert.equal(opts.profileDir, path.resolve('C:\\dsh\\profiles\\desktop'))
  assert.equal(opts.dataDir, path.resolve('D:\\fish-data'))
  assert.equal(opts.dryRun, true)
  assert.equal(opts.toRelease, true)
})

test('--to-release removes fish codeload lock records and changes the importer specifier', () => {
  const lock = [
    'importers:', '  .:', '    dependencies:', "      '@ssamurias/dsh-fish':", '        specifier: github:mochi-fish/dsh-fish#abc', '        version: 1.3.2',
    'packages:', "  '@ssamurias/dsh-fish@1.3.2':", '    resolution: {tarball: https://codeload.github.com/mochi-fish/dsh-fish/archive/abc}',
    '  other@1.0.0:', '    resolution: {integrity: sha512-other}',
    '  another-package@git+https://codeload.github.com/example/another-package#abc:', '    resolution: {tarball: https://codeload.github.com/example/another-package/archive/abc}',
    'snapshots:', "  '@ssamurias/dsh-fish@1.3.2': {}", '  other@1.0.0: {}', '',
  ].join('\n')
  const result = cleanCodeloadLock(lock, '1.3.2')
  assert.doesNotMatch(result.text, /dsh-fish[^\n]*codeload\.github\.com/i)
  assert.doesNotMatch(result.text, /specifier: github:/)
  assert.doesNotMatch(result.text.split('packages:')[0], /@ssamurias\/dsh-fish/)
  assert.match(result.text, /other@1\.0\.0/)
  assert.match(result.text, /another-package@git\+https:\/\/codeload\.github\.com/)
  assert.match(result.text, /tarball: https:\/\/codeload\.github\.com\/example\/another-package/)
  assert.deepEqual(result.removed, ['@ssamurias/dsh-fish@1.3.2'])
})

test('--to-release removes the fish importer lock entry to force cached release resolution', async () => {
  const f = await fixture()
  try {
    const lock = f.lock.replace('version: 1.3.2', 'version: https://codeload.github.com/mochi-fish/dsh-fish/tar.gz/abc')
    await fs.writeFile(path.join(f.backupDir, 'pnpm-lock.yaml'), lock)
    const plan = await buildRecoveryPlan({ ...f, dryRun: true, toRelease: true })
    assert.doesNotMatch(plan.lockText, /codeload\.github\.com\/mochi-fish\/dsh-fish/)
    const importer = plan.lockText.split('packages:')[0]
    assert.doesNotMatch(importer, /@ssamurias\/dsh-fish/)
    assert.match(importer, /dependencies:/)
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('dry run shows the selected backup but does not change profile files', async () => {
  const f = await fixture()
  try {
    const before = await fs.readFile(path.join(f.profileDir, 'package.json'), 'utf8')
    const plan = await recoverUpdate({ ...f, dryRun: true, toRelease: true })
    assert.equal(plan.dryRun, true)
    assert.equal(plan.meta.channel, 'release')
    assert.equal(await fs.readFile(path.join(f.profileDir, 'package.json'), 'utf8'), before)
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('offline recovery restores exact backup bytes and writes channel marker only after pnpm install', async () => {
  const f = await fixture()
  let installed = false
  try {
    const result = await recoverUpdate({ ...f, dryRun: false, toRelease: false }, {
      install: async (plan) => {
        const marker = path.join(plan.targetPackageDir, '.dsh-update.json')
        await assert.rejects(fs.access(marker), 'the marker must not exist during pnpm install')
        const lock = await fs.readFile(path.join(plan.profileDir, 'pnpm-lock.yaml'), 'utf8')
        assert.match(lock, /codeload\.github\.com/, 'ordinary rollback keeps the saved lock untouched')
        installed = true
        return { status: 0 }
      },
    })
    assert.equal(installed, true)
    assert.equal(result.meta.channel, 'beta')
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(result.targetPackageDir, '.dsh-update.json'), 'utf8')), {
      channel: 'beta', commit: 'a'.repeat(40), version: '1.3.2',
    })
    assert.equal(await fs.readFile(path.join(result.targetPackageDir, 'lib', 'index.js'), 'utf8'), 'export default {}\n')
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('offline restore uses the regular pnpm metadata cache without forcing minimumReleaseAge', async () => {
  const f = await fixture()
  try {
    const probe = path.join(f.base, 'pnpm-probe.mjs')
    await fs.writeFile(probe, "import fs from 'node:fs'; fs.writeFileSync('pnpm-args.json', JSON.stringify(process.argv.slice(2)))\n")
    await recoverUpdate({ ...f, dryRun: false, toRelease: false, pnpmNode: process.execPath, pnpmScript: probe })
    const args = JSON.parse(await fs.readFile(path.join(f.profileDir, 'pnpm-args.json'), 'utf8'))
    assert.deepEqual(args, ['install', '--offline', '--ignore-scripts'])
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('offline recovery refuses to mark a same-version package whose files changed during pnpm install', async () => {
  const f = await fixture()
  try {
    await assert.rejects(recoverUpdate({ ...f, dryRun: false, toRelease: false }, {
      install: async (plan) => {
        await fs.writeFile(path.join(plan.targetPackageDir, 'lib', 'index.js'), 'different bytes\n')
        return { status: 0 }
      },
    }), /文件与恢复备份不一致/)
    await assert.rejects(fs.access(path.join(f.profileDir, 'node_modules', '@ssamurias', 'dsh-fish', '.dsh-update.json')))
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('offline pnpm failure leaves the channel marker unwritten', async () => {
  const f = await fixture()
  try {
    const manifestBefore = await fs.readFile(path.join(f.profileDir, 'package.json'))
    const lockBefore = await fs.readFile(path.join(f.profileDir, 'pnpm-lock.yaml'))
    const previousPackage = await fs.readFile(path.join(f.profileDir, 'node_modules', '@ssamurias', 'dsh-fish', 'broken'))
    await assert.rejects(recoverUpdate({ ...f, dryRun: false, toRelease: false }, {
      install: async (plan) => {
        const ignored = path.join(plan.profileDir, 'node_modules', '.ignored', '@ssamurias', 'dsh-fish')
        await fs.mkdir(path.dirname(ignored), { recursive: true })
        await fs.rename(plan.targetPackageDir, ignored)
        return { status: 1 }
      },
    }), /已回滚到恢复前状态/)
    assert.deepEqual(await fs.readFile(path.join(f.profileDir, 'package.json')), manifestBefore)
    assert.deepEqual(await fs.readFile(path.join(f.profileDir, 'pnpm-lock.yaml')), lockBefore)
    assert.deepEqual(await fs.readFile(path.join(f.profileDir, 'node_modules', '@ssamurias', 'dsh-fish', 'broken')), previousPackage)
    await assert.rejects(fs.access(path.join(f.profileDir, 'node_modules', '.ignored', '@ssamurias', 'dsh-fish')))
    await assert.rejects(fs.access(path.join(f.profileDir, 'node_modules', '@ssamurias', 'dsh-fish', '.dsh-update.json')))
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('failed recovery restores the previous package links without dereferencing them', async (t) => {
  const f = await fixture()
  const outside = path.join(f.base, 'outside')
  const link = path.join(f.profileDir, 'node_modules', '@ssamurias', 'dsh-fish', 'linked-dir')
  try {
    await fs.mkdir(outside)
    await fs.writeFile(path.join(outside, 'outside-only'), 'keep link intact')
    try { await fs.symlink(outside, link, 'junction') } catch (error) {
      if (['EPERM', 'EACCES', 'UNKNOWN'].includes(error?.code)) { t.skip('directory links are unavailable'); return }
      throw error
    }
    await assert.rejects(recoverUpdate({ ...f, dryRun: false, toRelease: false }, {
      install: async () => ({ status: 1 }),
    }), /已回滚到恢复前状态/)
    const restoredLink = await fs.lstat(link)
    assert.equal(restoredLink.isSymbolicLink(), true)
    assert.equal(await fs.readFile(path.join(link, 'outside-only'), 'utf8'), 'keep link intact')
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('recovery preserves pre-existing pnpm .ignored content when offline install fails', async () => {
  const f = await fixture()
  const ignored = path.join(f.profileDir, 'node_modules', '.ignored', '@ssamurias', 'dsh-fish')
  try {
    await fs.mkdir(ignored, { recursive: true })
    await fs.writeFile(path.join(ignored, 'previous'), 'keep this ignored package')
    await assert.rejects(recoverUpdate({ ...f, dryRun: false, toRelease: false }, {
      install: async (plan) => {
        const target = path.join(plan.profileDir, 'node_modules', '.ignored', '@ssamurias', 'dsh-fish')
        await fs.mkdir(path.dirname(target), { recursive: true })
        await fs.rename(plan.targetPackageDir, target)
        return { status: 1 }
      },
    }), /已回滚到恢复前状态/)
    assert.equal(await fs.readFile(path.join(ignored, 'previous'), 'utf8'), 'keep this ignored package')
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('recovery rejects nested node_modules in backup packages before touching the profile', async () => {
  const f = await fixture()
  try {
    await fs.mkdir(path.join(f.pkgDir, 'lib', 'node_modules', 'nested'), { recursive: true })
    await fs.writeFile(path.join(f.pkgDir, 'lib', 'node_modules', 'nested', 'index.js'), 'unexpected')
    const before = await fs.readFile(path.join(f.profileDir, 'package.json'))
    await assert.rejects(buildRecoveryPlan({ ...f, dryRun: true, toRelease: false }), /嵌套 node_modules/)
    assert.deepEqual(await fs.readFile(path.join(f.profileDir, 'package.json')), before)
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('recovery refuses symlinked backup manifests and lockfiles', async (t) => {
  const f = await fixture()
  const external = path.join(f.base, 'external.json')
  try {
    await fs.writeFile(external, '{}')
    await fs.rm(path.join(f.backupDir, 'package.json'))
    try { await fs.symlink(external, path.join(f.backupDir, 'package.json'), 'file') } catch (error) {
      if (['EPERM', 'EACCES', 'UNKNOWN'].includes(error?.code)) { t.skip('file symlinks are unavailable'); return }
      throw error
    }
    await assert.rejects(buildRecoveryPlan({ ...f, dryRun: true, toRelease: false }), /备份 package\.json 必须是普通文件/)
    await fs.rm(path.join(f.backupDir, 'package.json'))
    await fs.writeFile(path.join(f.backupDir, 'package.json'), JSON.stringify({ dependencies: { '@ssamurias/dsh-fish': '1.3.2' } }))
    await fs.rm(path.join(f.backupDir, 'pnpm-lock.yaml'))
    await fs.symlink(external, path.join(f.backupDir, 'pnpm-lock.yaml'), 'file')
    await assert.rejects(buildRecoveryPlan({ ...f, dryRun: true, toRelease: false }), /备份 pnpm-lock\.yaml 必须是普通文件/)
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('--to-release scans the installed package and rolls back nested node_modules', async () => {
  const f = await fixture()
  try {
    await assert.rejects(recoverUpdate({ ...f, dryRun: false, toRelease: true }, {
      install: async (plan) => {
        await fs.mkdir(path.join(plan.targetPackageDir, 'node_modules', 'unexpected'), { recursive: true })
        await fs.writeFile(path.join(plan.targetPackageDir, 'node_modules', 'unexpected', 'index.js'), 'unexpected')
        return { status: 0 }
      },
    }), /嵌套 node_modules.*已回滚/)
    assert.equal(await fs.readFile(path.join(f.profileDir, 'node_modules', '@ssamurias', 'dsh-fish', 'broken'), 'utf8'), 'broken')
    await assert.rejects(fs.access(path.join(f.profileDir, 'node_modules', '@ssamurias', 'dsh-fish', '.dsh-update.json')))
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('--to-release scans the installed package for internal links before writing the marker', async () => {
  const f = await fixture()
  const outside = path.join(f.base, 'outside')
  try {
    await fs.mkdir(outside)
    await fs.writeFile(path.join(outside, 'secret'), 'outside')
    await assert.rejects(recoverUpdate({ ...f, dryRun: false, toRelease: true }, {
      install: async (plan) => {
        await fs.symlink(outside, path.join(plan.targetPackageDir, 'linked-dir'), 'junction')
        return { status: 0 }
      },
    }), /包含链接项.*已回滚/)
    assert.equal(await fs.readFile(path.join(f.profileDir, 'node_modules', '@ssamurias', 'dsh-fish', 'broken'), 'utf8'), 'broken')
    await assert.rejects(fs.access(path.join(f.profileDir, 'node_modules', '@ssamurias', 'dsh-fish', '.dsh-update.json')))
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('recovery does not write the marker through a package link outside the profile', async () => {
  const f = await fixture()
  try {
    await assert.rejects(recoverUpdate({ ...f, dryRun: false, toRelease: false }, {
      install: async (plan) => {
        await fs.rm(plan.targetPackageDir, { recursive: true, force: true })
        await fs.symlink(path.join(plan.backupDir, 'pkg'), plan.targetPackageDir, 'junction')
        return { status: 0 }
      },
    }), /不在 profile node_modules/)
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(f.pkgDir, '.dsh-update.json'), 'utf8')), {
      channel: 'beta', commit: 'a'.repeat(40), version: '1.3.2',
    })
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('--to-release rewrites profile and lock offline, then records release metadata', async () => {
  const f = await fixture()
  try {
    const result = await recoverUpdate({ ...f, dryRun: false, toRelease: true }, {
      install: async (plan) => {
        const manifest = JSON.parse(await fs.readFile(path.join(plan.profileDir, 'package.json'), 'utf8'))
        assert.equal(manifest.dependencies['@ssamurias/dsh-fish'], '1.3.2')
        const lock = await fs.readFile(path.join(plan.profileDir, 'pnpm-lock.yaml'), 'utf8')
        assert.doesNotMatch(lock, /codeload\.github\.com/)
        assert.doesNotMatch(lock, /specifier: github:/)
        assert.doesNotMatch(lock.split('packages:')[0], /@ssamurias\/dsh-fish/)
        return { status: 0 }
      },
    })
    assert.equal(result.meta.channel, 'release')
    assert.equal(result.meta.commit, null)
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(result.targetPackageDir, '.dsh-update.json'), 'utf8')), {
      channel: 'release', commit: null, version: '1.3.2',
    })
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('--to-release accepts the cached release package when its same-version bytes differ from the beta backup', async () => {
  const f = await fixture()
  try {
    const result = await recoverUpdate({ ...f, dryRun: false, toRelease: true }, {
      install: async (plan) => {
        await fs.writeFile(path.join(plan.targetPackageDir, 'lib', 'index.js'), 'cached release bytes\n')
        return { status: 0 }
      },
    })
    assert.equal(result.meta.channel, 'release')
    assert.equal(await fs.readFile(path.join(result.targetPackageDir, 'lib', 'index.js'), 'utf8'), 'cached release bytes\n')
    assert.equal(JSON.parse(await fs.readFile(path.join(result.targetPackageDir, '.dsh-update.json'), 'utf8')).channel, 'release')
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('recovery rejects a backup outside data-dir/updates', async () => {
  const f = await fixture()
  try {
    await assert.rejects(buildRecoveryPlan({ ...f, backupDir: f.base, dryRun: true }), /updates/)
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('--to-release rejects a legacy package name before modifying the profile', async () => {
  const f = await fixture()
  try {
    const backupPkgManifest = path.join(f.pkgDir, 'package.json')
    await fs.writeFile(backupPkgManifest, JSON.stringify({ name: 'dsh-fish', version: '1.3.2' }))
    const before = await fs.readFile(path.join(f.profileDir, 'package.json'), 'utf8')
    await assert.rejects(buildRecoveryPlan({ ...f, dryRun: true, toRelease: true }), /仅支持 scoped/)
    assert.equal(await fs.readFile(path.join(f.profileDir, 'package.json'), 'utf8'), before)
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('recover-last.cmd pins profile, backup, runtime node and pnpm paths', () => {
  const cmd = recoverLastCmd({
    dataDir: 'C:\\Users\\Ada Lovelace\\.dsh-fish',
    profileDir: 'D:\\DSH\\profiles\\desktop',
    backupDir: 'C:\\Users\\Ada Lovelace\\.dsh-fish\\updates\\backup-v1.3.2-tx',
    nodeBin: 'D:\\DSH\\runtime\\node.exe',
    pnpmScript: 'D:\\DSH\\runtime\\pnpm\\bin\\pnpm.mjs',
  })
  assert.match(cmd, /--profile "D:\\DSH\\profiles\\desktop"/)
  assert.match(cmd, /--backup-dir "C:\\Users\\Ada Lovelace\\\.dsh-fish\\updates\\backup-v1\.3\.2-tx"/)
  assert.match(cmd, /--pnpm-node "D:\\DSH\\runtime\\node\.exe"/)
  assert.match(cmd, /--pnpm-script "D:\\DSH\\runtime\\pnpm\\bin\\pnpm\.mjs"/)
  assert.match(cmd, /set "RC=%errorlevel%"[\s\S]*exit \/b %RC%/)
  assert.match(cmd, /pause/)
  const trailingSlash = recoverLastCmd({ dataDir: 'C:\\', profileDir: 'D:\\Profiles\\desktop\\', backupDir: 'C:\\data\\updates\\backup\\' })
  assert.ok(trailingSlash.includes('--data-dir "C:\\." --profile "D:\\Profiles\\desktop" --backup-dir "C:\\data\\updates\\backup"'))
})

test('explicit backup path comparison is case-insensitive for Windows drive letters', { skip: process.platform !== 'win32' }, async () => {
  const f = await fixture()
  try {
    const explicit = f.backupDir.replace(/^([A-Z]):/, (_, drive) => `${drive.toLowerCase()}:`)
    const plan = await buildRecoveryPlan({ ...f, backupDir: explicit, dryRun: true, toRelease: false })
    assert.equal(plan.version, '1.3.2')
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})

test('--to-release converges duplicate legacy and scoped profile dependency keys', async () => {
  const f = await fixture()
  try {
    await fs.writeFile(path.join(f.backupDir, 'package.json'), JSON.stringify({
      name: 'test-profile',
      dependencies: { 'dsh-fish': 'link:/old/fish', other: '1.0.0' },
      devDependencies: { '@ssamurias/dsh-fish': 'github:mochi-fish/dsh-fish#' + 'a'.repeat(40) },
    }))
    const plan = await buildRecoveryPlan({ ...f, dryRun: true, toRelease: true })
    const pkg = plan.profileJson
    assert.equal(pkg.dependencies['@ssamurias/dsh-fish'], '1.3.2')
    assert.equal(pkg.dependencies['dsh-fish'], undefined)
    assert.equal(pkg.dependencies.other, '1.0.0')
    assert.deepEqual(Object.keys(pkg.devDependencies ?? {}), [])
    // 同一包名只能留一个依赖字段，否则 pnpm 清理时两条 fish 会互相打架。
    const fields = ['dependencies', 'devDependencies', 'optionalDependencies'].filter((field) =>
      pkg[field] && Object.keys(pkg[field]).some((name) => name === 'dsh-fish' || name === '@ssamurias/dsh-fish'))
    assert.deepEqual(fields, ['dependencies'])
  } finally { await fs.rm(f.base, { recursive: true, force: true }) }
})
