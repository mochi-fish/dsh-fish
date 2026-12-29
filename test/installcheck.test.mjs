import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  inspectProfile,
  parseFileDep,
  readDep,
  readDepEntry,
  findProfiles,
  isRegistryDep,
  ownName,
  pkgNames,
  countJs,
  versionOf,
  PKG_NAME,
  collectUpdateDiagnostics,
  formatUpdateDiagnostics,
  redactDiagnosticText,
  main,
} from '../tools/check-install.mjs'

// 2026-10-30（m02961）：房客那次「升级失败」的真因是 node_modules 里落了空副本——
// 插件自己这时候根本没跑，所以只能从外面查。这个脚本就是那把外面的尺子。
//
// 2026-11-24：一把查不出东西的尺子。包里叫 @ssamurias/dsh-fish（0.8.10 起改名），
// 脚本却只认裸名 dsh-fish，于是每个 profile 都「没装过」，一律退出码 2。
// 下面每处 fixture 都写真实包名；裸名单独留一条，给还没改名的老 profile 用。

const PKG = PKG_NAME
const LEGACY = 'dsh-fish'

function tmp(t, prefix = 'fish-install-') {
  const root = mkdtempSync(join(tmpdir(), prefix))
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  return root
}

const normalize = (p) => String(p).replace(/\\/g, '/').toLowerCase()

function writePkg(dir, obj) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify(obj, null, 2))
}

function fillJs(dir, n) {
  mkdirSync(join(dir, 'lib'), { recursive: true })
  for (let i = 0; i < n; i += 1) writeFileSync(join(dir, 'lib', `m${i}.js`), '// x\n')
}

/** 带 scope 的包落在 node_modules/@scope/name，不能拿短名去拼。 */
const copyDir = (profile) => join(profile, 'node_modules', ...PKG.split('/'))

test('包名：脚本认的是 package.json 里的真名，裸名只作历史兼容', () => {
  assert.equal(ownName(), PKG)
  assert.equal(pkgNames()[0], PKG)
  assert.ok(pkgNames().includes(LEGACY))
  assert.equal(PKG_NAME, '@ssamurias/dsh-fish')
})

test('依赖写法：只认 file:，link: 与 npm 版本号都不算副本', () => {
  // 返回的是 resolve 过的绝对路径，Windows 上是反斜杠，所以按「规范化后相等」比。
  assert.equal(normalize(parseFileDep('file:D:/DSH/plugins-src/dsh-fish', 'C:/p')), 'd:/dsh/plugins-src/dsh-fish')
  assert.equal(normalize(parseFileDep('file:../src/fish', 'C:/p/desktop')), 'c:/p/src/fish')
  assert.equal(parseFileDep('link:D:/x', 'C:/p'), '')
  assert.equal(parseFileDep('^0.8.1', 'C:/p'), '')
  assert.equal(parseFileDep(undefined, 'C:/p'), '')
})

test('readDep：坏 JSON 返回 null，没有这个包返回空串', () => {
  assert.equal(readDep('{oops'), null)
  assert.equal(readDep('{"dependencies":{"other":"1"}}'), '')
  assert.equal(readDep(`{"devDependencies":{${JSON.stringify(PKG)}:"file:D:/x"}}`), 'file:D:/x')
})

test('readDepEntry：命中哪条依赖，就按哪条的键去拼副本路径', () => {
  assert.deepEqual(readDepEntry(`{"dependencies":{${JSON.stringify(PKG)}:"file:D:/x"}}`), {
    name: PKG,
    dep: 'file:D:/x',
  })
  // 老 profile 里还是裸名，认它，免得把老装的说成「没装过」
  assert.deepEqual(readDepEntry(`{"dependencies":{"dsh-fish":"file:D:/y"}}`), {
    name: LEGACY,
    dep: 'file:D:/y',
  })
  assert.deepEqual(readDepEntry('{"dependencies":{}}'), { name: '', dep: '' })
})

test('readDepEntry：带 BOM 的 package.json 也能认出依赖（Windows 编辑器常见）', () => {
  assert.deepEqual(readDepEntry(`\uFEFF{"dependencies":{${JSON.stringify(PKG)}:"file:D:/x"}}`), {
    name: PKG,
    dep: 'file:D:/x',
  })
})

test('副本与源目录版本一致、文件数相当 → ok（副本在 @ssamurias 下）', (t) => {
  const root = tmp(t)
  const src = join(root, 'src')
  const profile = join(root, 'profiles', 'desktop')
  writePkg(src, { name: PKG, version: '1.1.1' })
  fillJs(src, 10)
  writePkg(profile, { name: 'p', dependencies: { [PKG]: `file:${src}` } })
  writePkg(copyDir(profile), { name: PKG, version: '1.1.1' })
  fillJs(copyDir(profile), 10)

  const r = inspectProfile(profile)
  assert.equal(r.verdict, 'ok')
  assert.equal(r.pkgName, PKG)
  assert.equal(normalize(r.copy), normalize(copyDir(profile)))
  assert.equal(r.copyVersion, '1.1.1')
  assert.equal(countJs(r.source), 10)
  assert.equal(versionOf(r.copy), '1.1.1')
})

test('node_modules 里只有个空目录 → empty-copy，并给出修法依据', (t) => {
  const root = tmp(t)
  const src = join(root, 'src')
  const profile = join(root, 'profiles', 'desktop')
  writePkg(src, { name: PKG, version: '1.1.1' })
  fillJs(src, 10)
  writePkg(profile, { name: 'p', dependencies: { [PKG]: `file:${src}` } })
  mkdirSync(copyDir(profile), { recursive: true })

  const r = inspectProfile(profile)
  assert.equal(r.verdict, 'empty-copy')
  assert.match(r.why, /空的|一半/)
  assert.equal(r.sourceVersion, '1.1.1')
  // 文案里得是真实路径，不然让人去删一个不存在的目录
  assert.match(r.why, /@ssamurias/)
})

test('副本只落了一半文件（版本号还在）→ 仍判 empty-copy', (t) => {
  const root = tmp(t)
  const src = join(root, 'src')
  const profile = join(root, 'profiles', 'desktop')
  writePkg(src, { name: PKG, version: '1.1.1' })
  fillJs(src, 20)
  writePkg(profile, { name: 'p', dependencies: { [PKG]: `file:${src}` } })
  writePkg(copyDir(profile), { name: PKG, version: '1.1.1' })
  fillJs(copyDir(profile), 3)

  const r = inspectProfile(profile)
  assert.equal(r.verdict, 'empty-copy')
  assert.equal(r.copyJs, 3)
})

test('源目录换了新版、副本还是旧的 → stale-copy', (t) => {
  const root = tmp(t)
  const src = join(root, 'src')
  const profile = join(root, 'profiles', 'desktop')
  writePkg(src, { name: PKG, version: '1.1.1' })
  fillJs(src, 10)
  writePkg(profile, { name: 'p', dependencies: { [PKG]: `file:${src}` } })
  writePkg(copyDir(profile), { name: PKG, version: '1.0.10' })
  fillJs(copyDir(profile), 10)

  const r = inspectProfile(profile)
  assert.equal(r.verdict, 'stale-copy')
  assert.match(r.why, /1\.0\.10/)
})

test('link: 安装：源目录与 node_modules 软链都可用才判 linked', (t) => {
  const root = tmp(t)
  const src = join(root, 'src')
  const profile = join(root, 'profiles', 'desktop')
  writePkg(src, { name: PKG, version: '1.2.3' })
  fillJs(src, 5)
  writePkg(profile, { name: 'p', dependencies: { [PKG]: `link:${src}` } })
  mkdirSync(join(profile, 'node_modules', '@ssamurias'), { recursive: true })
  symlinkSync(src, copyDir(profile), process.platform === 'win32' ? 'junction' : 'dir')

  const r = inspectProfile(profile)
  assert.equal(r.verdict, 'linked')
  assert.match(r.why, /软链/)
})

test('link: 源目录不在或 node_modules 里的软链断了 → broken-link', (t) => {
  const root = tmp(t)
  const profile = join(root, 'profiles', 'desktop')
  writePkg(profile, { name: 'p', dependencies: { [PKG]: `link:${join(root, 'missing')}` } })
  const gone = inspectProfile(profile)
  assert.equal(gone.verdict, 'broken-link')
  assert.match(gone.why, /源目录不存在|package\.json/)

  const src = join(root, 'src')
  writePkg(src, { name: PKG, version: '1.2.3' })
  writePkg(profile, { name: 'p', dependencies: { [PKG]: `link:${src}` } })
  const noCopy = inspectProfile(profile)
  assert.equal(noCopy.verdict, 'broken-link')
  assert.match(noCopy.why, /node_modules/)
})

test('CLI 把 broken-link 算成问题并退 1', (t) => {
  const home = tmp(t, 'fish-home-')
  const profile = join(home, 'profiles', 'desktop')
  writePkg(profile, { name: 'p', dependencies: { [PKG]: `link:${join(home, 'missing')}` } })
  assert.equal(main(['--home', home]), 1)
})

test('profile 里没这个包 / 没有 package.json → 不炸', (t) => {
  const root = tmp(t)
  const p1 = join(root, 'a')
  writePkg(p1, { name: 'p', dependencies: {} })
  assert.equal(inspectProfile(p1).verdict, 'no-dep')

  const p2 = join(root, 'b')
  mkdirSync(p2, { recursive: true })
  assert.equal(inspectProfile(p2).verdict, 'no-profile')
})

// ↓ 这条是这个 bug 的回归：装的是真名，脚本却一个 profile 都找不出来 → 退出码 2。
test('findProfiles：装的是 @ssamurias/dsh-fish 也能被找到（不再一律退出码 2）', (t) => {
  const home = tmp(t, 'fish-home-')
  writePkg(join(home, 'profiles', 'desktop'), { name: 'p', dependencies: { [PKG]: 'file:D:/x' } })
  writePkg(join(home, 'profiles', 'web'), { name: 'p', dependencies: { other: '1.0.0' } })
  writePkg(join(home, 'profiles', 'whale'), { name: 'p', dependencies: { [LEGACY]: 'file:D:/y' } })

  const found = findProfiles(home).map((d) => d.split(/[\\/]/).pop())
  assert.deepEqual(found.sort(), ['desktop', 'whale'])
})

test('更新诊断导出包含日志、检查目标与备份清单，且脱敏本机路径和用户名', (t) => {
  const root = tmp(t, 'fish-update-diagnostics-')
  const dataDir = join(root, 'fish-data')
  const updates = join(dataDir, 'updates')
  const backup = join(updates, 'backup-v1.3.2-beta0-test')
  mkdirSync(join(backup, 'pkg'), { recursive: true })
  writeFileSync(join(updates, 'last.log'), [
    '==== install ====',
    'C:\\Users\\Alice Example\\AppData\\DSH\\node.exe pnpm install',
    `data root ${dataDir} failed to verify`,
  ].join('\n'))
  writeFileSync(join(updates, 'verified-target.json'), JSON.stringify({ version: '1.3.2', channel: 'beta', source: 'npm', commit: 'a'.repeat(40),
    checkedAt: '2026-12-11T00:00:00.000Z', at: 123, integrity: 'sha512-abc' }))
  writePkg(join(backup, 'pkg'), { name: PKG, version: '1.3.1' })
  writeFileSync(join(backup, 'package.json'), '{}')
  writeFileSync(join(backup, 'pnpm-lock.yaml'), 'lockfileVersion: 9')
  writeFileSync(join(backup, 'pkg', '.dsh-update.json'), JSON.stringify({ channel: 'beta', commit: 'b'.repeat(40) }))

  const diagnostics = collectUpdateDiagnostics(dataDir)
  const output = formatUpdateDiagnostics(dataDir, diagnostics)
  assert.equal(diagnostics.found, true)
  assert.equal(diagnostics.target.version, '1.3.2')
  assert.equal(diagnostics.backups[0].version, '1.3.1')
  assert.match(output, /last\.log|install/)
  assert.match(output, /verified-target|1\.3\.2/)
  assert.match(output, /backup-v1\.3\.2-beta0-test/)
  assert.doesNotMatch(output, /Alice Example/)
  assert.doesNotMatch(output, /C:\\Users\\Alice/)
  assert.equal(output.includes(dataDir), false)
})

test('更新诊断的路径脱敏覆盖 Windows 与 POSIX 用户目录', () => {
  const text = redactDiagnosticText('C:\\Users\\Mika\\AppData\\Local\\DSH\\node.exe /home/mika/.dsh-fish/updates/last.log')
  assert.doesNotMatch(text, /Mika|mika/)
  assert.doesNotMatch(text, /C:\\Users\\/)
  assert.doesNotMatch(text, /\/home\//)
  assert.match(redactDiagnosticText('path=/tmp/local-build/dsh-fish'), /log line omitted/)
})

test('更新诊断脱敏覆盖凭据、域账户、file URL、UNC 与常见本机路径', () => {
  const text = redactDiagnosticText([
    'Authorization: Bearer ghp_1234567890abcdefghijklmnop',
    'Authorization: Basic U2VjcmV0UGFzc3dvcmQ=',
    'token=github_pat_1234567890abcdefghijklmnop',
    'NPM_TOKEN=npm_1234567890abcdefghijklmnop',
    'url=https://alice:SuperSecretPass99@proxy.corp.local:8080/pkg',
    'source: "https://alice:ProxySecret@registry.internal.corp/npm"',
    'Cookie: SESSDATA=secret-cookie; sid=another-secret',
    'secret=SecretValue password=Password Value with spaces; api_key=ApiKeyValue',
    'username=Alice Example',
    'account DESKTOP-MYPC\\Alice connected',
    'file:///home/alice/secret-workspace/foo.js',
    'file:///Users/Alice Example/private/file.txt',
    'prefix_C:\\Users\\Alice Example\\secret\\file.txt',
    '//fileserver01/shared/Users/Alice/backup',
    '/root/private/file /Volumes/Private/secret',
  ].join('\n'))
  for (const secret of ['ghp_123', 'U2VjcmV0UGFzc3dvcmQ=', 'github_pat_', 'npm_123', 'SuperSecretPass99', 'ProxySecret', 'SESSDATA=secret-cookie', 'another-secret',
    'SecretValue', 'Password Value with spaces', 'ApiKeyValue', 'Alice Example', 'DESKTOP-MYPC\\Alice', 'fileserver01', '/root/private', '/Volumes/Private']) {
    assert.equal(text.includes(secret), false, `leaked ${secret}: ${text}`)
  }
  assert.equal((text.match(/log line omitted because it contains a local path/g) || []).length, 5)
})

test('更新诊断会脱敏 backup.version 中意外混入的本机路径', (t) => {
  const root = tmp(t, 'fish-update-sensitive-version-')
  const dataDir = join(root, 'data')
  const backup = join(dataDir, 'updates', 'backup-v1.3.2-private')
  mkdirSync(join(backup, 'pkg'), { recursive: true })
  writePkg(join(backup, 'pkg'), { name: PKG, version: '1.3.2-C:\\Users\\Alice\\secret' })
  const diagnostics = collectUpdateDiagnostics(dataDir)
  assert.match(diagnostics.backups[0].version, /log line omitted/)
  assert.doesNotMatch(JSON.stringify(diagnostics), /Alice|C:\\\\Users/)
})

test('--updates 只输出脱敏诊断，不把常规安装检查中的本机路径混入报告', (t) => {
  const root = tmp(t, 'fish-update-cli-')
  const dataDir = join(root, 'private-data')
  const updates = join(dataDir, 'updates')
  const home = join(root, 'dsh-home')
  writePkg(join(home, 'profiles', 'desktop'), { dependencies: { [PKG]: 'file:D:/private/source' } })
  mkdirSync(updates, { recursive: true })
  writeFileSync(join(updates, 'last.log'), `failed at ${dataDir}\\updates\\install.cmd\n`)
  const originalLog = console.log
  const output = []
  try {
    console.log = (value) => output.push(String(value))
    assert.equal(main(['--updates', '--home', home, '--data-dir', dataDir]), 0)
  } finally { console.log = originalLog }
  assert.equal(output.length, 1)
  assert.match(output[0], /更新诊断/)
  assert.doesNotMatch(output[0], /private-data|dsh-home|D:\\private\\source/)
  assert.doesNotMatch(output[0], /正常|没有找到任何装过/)
})

/** 跑一遍命令行，收回退出码和它印的字。 */
function runMain(argv) {
  const out = []
  const keep = { log: console.log, error: console.error }
  try {
    console.log = (v) => out.push(String(v))
    console.error = (v) => out.push(String(v))
    return { code: main(argv), text: out.join('\n') }
  } finally { Object.assign(console, keep) }
}

test('从 npm 装的（版本号写法）：给它自己的「正常」，不再说「不是这套装法」', (t) => {
  const home = tmp(t, 'fish-home-')
  const profile = join(home, 'profiles', 'web')
  const copy = join(profile, 'node_modules', ...PKG.split('/'))
  writePkg(profile, { name: 'p', dependencies: { [PKG]: '^1.4.6' } })
  assert.equal(inspectProfile(profile).verdict, 'empty-copy', '写了依赖却没装上，要算问题')
  writePkg(copy, { name: PKG, version: '1.4.6' })
  assert.equal(inspectProfile(profile).verdict, 'empty-copy', '只有 package.json 是装了一半')
  mkdirSync(join(copy, 'lib'), { recursive: true })
  writeFileSync(join(copy, 'lib', 'index.js'), '')
  const r = inspectProfile(profile)
  assert.equal(r.verdict, 'registry')
  assert.match(r.why, /从 npm 装的 1\.4\.6/)
  const { code, text } = runMain(['--home', home])
  assert.equal(code, 0)
  assert.match(text, /\[web\] 正常（从 npm 装的）/)
  assert.doesNotMatch(text, /不是这套装法|没法定位源目录/)
})

test('只有版本号、标签、npm: 算从 npm 装的；GitHub、网址、本地路径照旧', () => {
  for (const s of ['1.4.6', '^1.4.6', '>=1.4.0 <2', 'latest', 'npm:@ssamurias/dsh-fish@1.4.6']) assert.equal(isRegistryDep(s), true, s)
  for (const s of ['', 'github:mochi-fish/dsh-fish', 'https://example.com/x.tgz', 'file:../fish', 'link:D:/fish', 'mochi-fish/dsh-fish', 'workspace:*']) assert.equal(isRegistryDep(s), false, s)
})

test('DSH 的数据目录搬过家（DSH_HOME）：不写 --home 也找得到；没找到时印的路径按本机写法', (t) => {
  const home = tmp(t, 'fish-home-')
  const profile = join(home, 'profiles', 'web')
  writePkg(profile, { name: 'p', dependencies: { [PKG]: '1.4.6' } })
  const old = process.env.DSH_HOME
  t.after(() => { if (old === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = old })
  process.env.DSH_HOME = home
  assert.deepEqual(findProfiles(), [profile])
  assert.match(runMain([]).text, /\[web\]/)
  const empty = tmp(t, 'fish-empty-')
  const { code, text } = runMain(['--home', empty])
  assert.equal(code, 2)
  assert.ok(text.includes(join(empty, 'profiles')), text)
  assert.match(text, /--home/, '要说清数据目录不在这儿时怎么办')
})
