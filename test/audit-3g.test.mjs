import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { exitCodeForReport } from '../tools/archive-eval-v2.mjs'
import { FAMILY_LABEL } from '../tools/recall-bench.mjs'
import { migrateOne, LEGACY, NEW } from '../scripts/fix-legacy-link.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')
const run = (args, options = {}) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', windowsHide: true, ...options })
const temp = (prefix) => mkdtempSync(join(tmpdir(), prefix))

test('G26 docs: English backup text matches boot + 30-minute catch-up', () => {
  const en = read('README_en.md')
  assert.doesNotMatch(en, /boot\/shutdown/i)
  assert.match(en, /30-minute catch-up/i)
})

test('G26 docs: feedback QR image is credited alongside other media', () => {
  assert.match(read('README.md'), /media\/feedback-qr\.jpg/)
  assert.match(read('THIRD-PARTY-NOTICES.md'), /media\/feedback-qr\.jpg/)
})

test('G26 docs: bridge settings location and bridge.dirs wording agree with implementation', () => {
  const bridge = read('docs/桥接契约.md')
  assert.match(bridge, /设置页「插件」页/)
  assert.doesNotMatch(bridge, /「上网」那一页最上面/)
  const judge = read('docs/认人判据.md')
  assert.match(judge, /设置页「桥接兼容」里可填/)
})

test('G26 docs: docs/README links CONTRIBUTING on GitHub since it is not published', () => {
  const index = read('docs/README.md')
  assert.doesNotMatch(index, /\(\.\.\/CONTRIBUTING\.md\)/)
  assert.match(index, /https:\/\/github\.com\/mochi-fish\/dsh-fish\/blob\/main\/CONTRIBUTING\.md/)
})

test('G26 docs: CONTRIBUTING points at the real README heading for external tools', () => {
  assert.match(read('CONTRIBUTING.md'), /README 的「给大肥鱼加工具或写独立兼容插件」/)
  assert.match(read('README.md'), /### 给大肥鱼加工具或写独立兼容插件/)
})

test('G26 docs: issue templates use current versions and constraint wording', () => {
  const adapter = read('.github/ISSUE_TEMPLATE/adapter_request.yml')
  assert.doesNotMatch(adapter, /0\.3\.1-0/)
  assert.match(adapter, /0\.4\.0/)
  const bug = read('.github/ISSUE_TEMPLATE/bug_report.yml')
  assert.doesNotMatch(bug, /placeholder:\s*1\.0\.0/)
  assert.doesNotMatch(bug, /0\.2\.1-rc\.3/)
  assert.doesNotMatch(read('.github/ISSUE_TEMPLATE/feature_request.yml'), /四条黑名单/)
})

test('G26 docs: shipped docs do not leak internal session ids or local workspace paths', () => {
  for (const name of readdirSync(join(ROOT, 'docs'))) {
    if (!name.endsWith('.md')) continue
    const text = read(join('docs', name))
    assert.doesNotMatch(text, /用户 m\d{4,}/, `${name} 不应含内部会话编号`)
    assert.doesNotMatch(text, /04-小工具/, `${name} 不应含本机工具路径`)
    assert.doesNotMatch(text, /D:\\deepseekagent/i, `${name} 不应含本机绝对路径`)
  }
  assert.doesNotMatch(read('docs/releases/RELEASE-NOTES-1.1.3.md'), /04-小工具/)
  assert.doesNotMatch(read('README.md'), /四条硬禁|四条禁令在 rules\.js/)
})

test('G27-04 archive-eval-v2 fails non-zero when thresholds fail', () => {
  assert.equal(exitCodeForReport({ ok: true }), 0)
  assert.equal(exitCodeForReport({ ok: false, failures: ['x'] }), 1)
  const r = run(['tools/archive-eval-v2.mjs', '--json'])
  assert.equal(r.status, 0, r.stderr)
  const report = JSON.parse(r.stdout)
  assert.equal(report.ok, true)
})

test('G27-05 archive-eval-v2 fixture counts describe frames, not phantom sessions', () => {
  const text = read('test/fixtures/archive-eval-v2/queries.json')
  const spec = JSON.parse(text)
  assert.equal(spec.counts.frames, 3538)
  assert.equal(spec.counts.sessions, 43)
  assert.equal(spec.counts.sourceSessions, 44)
  assert.equal(spec.counts.positives, 124)
  assert.match(spec.note, /44 房 \/ 3538 条消息，其中 43 房有帧/)
  assert.match(spec.note, /正题 124/)
  assert.doesNotMatch(spec.note, /127/)
  const sha = createHash('sha256').update(text).digest('hex').toUpperCase()
  assert.match(read('test/fixtures/archive-eval-v2/SOURCE.md'), new RegExp(sha))
})

test('G27-06/07 tools/README split math and recall-query note are accurate', () => {
  const readme = read('tools/README.md')
  assert.match(readme, /新增 68 题按场景簇切成开发集 38 题 \/ 保留集 30 题/)
  assert.doesNotMatch(readme, /新增 68 题按场景簇切成开发集 70 题/)
  assert.doesNotMatch(readme, /本仓库没有这个模块/)
  assert.match(readme, /缺失/)
})

test('G27-08 recall-compare no longer stamps a frozen 2026-12-03 date', () => {
  const src = read('tools/recall-compare.mjs')
  assert.doesNotMatch(src, /2026-12-03/)
  assert.match(src, /new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/)
})

test('G27-09 recall-bench labels cover every family', () => {
  assert.equal(FAMILY_LABEL.literal, '标识符')
  assert.equal(FAMILY_LABEL.multi_fact, '多事实')
  assert.equal(FAMILY_LABEL.topic, '主题')
  assert.equal(FAMILY_LABEL.paraphrase, '转述')
  assert.equal(FAMILY_LABEL.positive, '正题')
})

test('G27-10 private live cases are excluded from the published package', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.ok(pkg.files.includes('!tools/recall-live-cases.json'))
})

test('G27-11 CI zero-dep gate and timeouts cover the declared dependency fields', () => {
  const workflow = read('.github/workflows/test.yml')
  assert.match(workflow, /'optionalDependencies'/)
  assert.match(workflow, /'bundledDependencies'/)
  assert.ok((workflow.match(/timeout-minutes:\s*30/g) || []).length >= 2)
})

test('G30-03 package engines require Node 20.11 (mock.timers APIs)', () => {
  assert.equal(JSON.parse(read('package.json')).engines.node, '>=20.11')
})

test('G30-04 check-host imports registerHooks only when --store-fallback is used', () => {
  const src = read('scripts/check-host.mjs')
  assert.doesNotMatch(src, /import\s*\{[^}]*\bregisterHooks\b[^}]*\}\s*from\s*['"]node:module['"]/)
  assert.match(src, /await import\(['"]node:module['"]\)/)
  assert.match(src, /22\.15\+/)
  const r = run(['scripts/check-host.mjs'])
  assert.equal(r.status, 2)
  assert.match(r.stderr, /Usage:/)
})

test('G32-03 direct-run detection works through a directory junction/symlink', (t) => {
  const base = temp('fish-audit-3g-link-')
  const link = join(base, 'scripts-link')
  const profile = join(base, 'profile')
  mkdirSync(profile, { recursive: true })
  writeFileSync(join(profile, 'package.json'), JSON.stringify({ dependencies: { [LEGACY]: '1.2.3' } }))
  try {
    symlinkSync(join(ROOT, 'scripts'), link, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (e) {
    t.skip(`当前环境不能建目录链接：${e?.message ?? e}`)
    rmSync(base, { recursive: true, force: true })
    return
  }
  try {
    const help = run([join(link, 'recover-update.mjs'), '--help'])
    assert.equal(help.status, 0, help.stderr)
    assert.match(help.stdout, /--profile/)

    const preview = run([join(link, 'fix-legacy-link.mjs'), '--profile', profile])
    assert.equal(preview.status, 0, preview.stderr)
    assert.match(preview.stdout, /这是预览/)
  } finally {
    // 只删链接本身，绝不能递归删到真实 scripts 目录。
    if (process.platform === 'win32') rmdirSync(link)
    else unlinkSync(link)
    rmSync(base, { recursive: true, force: true })
  }
})

test('G32-04 unreadable legacy source dir degrades to spec-only cleanup', () => {
  const base = temp('fish-audit-3g-relink-')
  const profile = join(base, 'profile')
  mkdirSync(profile, { recursive: true })
  const missing = join(base, 'gone-source')
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    dependencies: { [LEGACY]: `link:${missing}` },
    dsh: { profile: { bundles: [LEGACY, NEW] } },
  }, null, 2))
  try {
    const res = migrateOne(profile, { write: true, log: () => {}, tag: 'audit3g' })
    assert.equal(res.changed, true)
    const pkg = JSON.parse(readFileSync(join(profile, 'package.json'), 'utf8'))
    assert.equal(pkg.dependencies[LEGACY], undefined)
    assert.equal(pkg.dependencies[NEW], undefined)
    assert.deepEqual(pkg.dsh.profile.bundles, [NEW])
    assert.equal(existsSync(join(profile, 'node_modules', '@ssamurias', 'dsh-fish')), false)
    assert.ok(res.notes.some((n) => n.includes('只清账')))
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
