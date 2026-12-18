#!/usr/bin/env node
/**
 * .github/doc-check.mjs —— 文档里写死的基线数字，必须等于实际条数（2026-11-13，用户 m04019）
 *
 * 为什么要有这个：`README.md`、`AGENTS.md`、`CONTRIBUTING.md`、PR 模板里都写着
 * 「全量 N 条」「当前基线 N 个」这种数字。它不是文档修辞，是别人判断「我这儿跑出来
 * 的是不是对的」的唯一参照。写错了，别人看到 2502 而文档说 2473，第一反应是自己装坏了。
 *
 * 这类数字只会往一个方向漂：往上。每次加测试都得记得手改五处，漏一处没人发现——
 * 2026-11-13 一次排查里就抓到过 1674、1512、2473 三个不同年代的陈年数字同时躺在仓库里。
 * 所以交给 CI：对不上就红，红在 PR 上，而不是红在某个读者的终端里。
 *
 * 只查「当前基线」这一种说法，不碰历史记录：
 *   - `CHANGELOG.md` / `RELEASE-NOTES-*.md` 里每一条都带着当时那一版的条数，
 *     那些数字**本来就该不一样**，查它们是错的。
 *   - 同理 `docs/` 下的说明文字不查。
 *
 * 用法：
 *   node .github/doc-check.mjs              # 跑一遍全量测试，拿实际条数来比
 *   node .github/doc-check.mjs --actual 2521 # 已知条数时跳过跑测试（本地快查）
 *   node .github/doc-check.mjs --write       # 对不上时直接把文档里的数字改成实际值
 *   同时校 version：package.json / lib/index.js / 两个 README 的当前版本 /
 *   CHANGELOG 与 docs/releases 的顶部版本 / 逐版说明与索引链接必须一致。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** 只查这几个文件——它们的读者会把里面的数字当成「当下的事实」。 */
const FILES = [
  'README.md',
  'AGENTS.md',
  'CONTRIBUTING.md',
  '.github/PULL_REQUEST_TEMPLATE.md',
]

/**
 * 三种写法，都是「现在有多少条测试」：
 *   全量 2480 条 / 当前基线 **2490 个** / `node --test` 2490 全绿
 * 加上第四种：`173 个测试文件`（这是文件数，不是条数，单列一条规则）。
 */
const CASE_PATTERNS = [
  { re: /全量\s*\**\s*(\d{3,5})/g, what: '全量 N' },
  { re: /基线\s*\**\s*(\d{3,5})/g, what: '基线 N' },
  { re: /(\d{3,5})\s*全绿/g, what: 'N 全绿' },
]
const FILE_COUNT_RE = /(\d{2,4})\s*个测试文件/g

function actualCases() {
  const arg = process.argv.indexOf('--actual')
  if (arg > -1) {
    const n = Number(process.argv[arg + 1])
    if (!Number.isFinite(n) || n <= 0) {
      console.error('--actual 后面要跟一个正整数')
      process.exit(2)
    }
    return n
  }
  console.log('跑全量测试拿实际条数…（约 35 秒）')
  let out = ''
  try {
    out = execFileSync(process.execPath, ['--test', '--test-reporter=tap'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 128 * 1024 * 1024,
    })
  } catch (e) {
    // 测试本身红了也要能读到输出——这里报的是文档的事，测试的红由 test job 负责。
    out = String(e?.stdout ?? '')
    if (!out) {
      console.error('跑不起来 node --test：', e?.message ?? e)
      process.exit(2)
    }
  }
  const fail = /^# fail (\d+)$/m.exec(out)
  if (fail && Number(fail[1]) > 0) {
    console.error(`注意：这次跑测试本身有 ${fail[1]} 条失败，数字仅供参照。`)
  }
  // 用 `# tests` 而不是 `# pass`（2026-11-14 用户在 CI 上抓到）：有几条用例是按平台跳过的
  // ——只读属性挡不住 rename、路径大小写不敏感这类只在 Windows 上成立的事。
  // 在 ubuntu 的 CI 上 `# pass` 会少 6 条，可文档里那个数字说的是「一共有多少条测试」，
  // 跟平台无关；跳过的也算一条。`# tests` 把 skipped / todo 都算进去，跨平台一致。
  const total = /^# tests (\d+)$/m.exec(out)
  if (!total) {
    console.error('没从 TAP 输出里读到 "# tests N"。换一个 --test-reporter 的话，这个脚本要跟着改。')
    process.exit(2)
  }
  const skipped = /^# skipped (\d+)$/m.exec(out)
  if (skipped && Number(skipped[1]) > 0) {
    console.log(`（本平台跳过了 ${skipped[1]} 条，跨平台也算在总数里）`)
  }
  return Number(total[1])
}

function actualFiles() {
  return fs.readdirSync(path.join(ROOT, 'test')).filter((f) => /\.test\.(mjs|cjs|js)$/.test(f)).length
}

/**
 * 版本一致性：发版准备、README 横幅、两个 CHANGELOG 的顶部版本、逐版说明和索引
 * 必须指向同一个版本。返回问题列表（不 console、不退出），便于测试直接导入。
 */
export function versionProblems(root = ROOT) {
  const problems = []
  const read = (rel) => {
    try {
      return fs.readFileSync(path.join(root, rel), 'utf8')
    } catch {
      problems.push(`${rel}：文件不存在`)
      return ''
    }
  }
  let pkgVersion = ''
  try {
    const pkg = JSON.parse(read('package.json'))
    pkgVersion = String(pkg?.version ?? '')
  } catch {
    problems.push('package.json：读不出 JSON 或 version')
    return problems
  }
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkgVersion)) {
    problems.push(`package.json：version=${JSON.stringify(pkgVersion)} 不是合法版本号`)
    return problems
  }
  const expect = (rel, got, what) => {
    if (got !== pkgVersion) problems.push(`${rel}：${what}=${JSON.stringify(got)}，package.json 是 ${pkgVersion}`)
  }

  const index = read('lib/index.js')
  const idx = /export const VERSION = ['"]([^'"]+)['"]/.exec(index)
  if (!idx) problems.push('lib/index.js：找不到 VERSION 常量')
  else expect('lib/index.js', idx[1], 'VERSION')

  const zh = /^\s*>\s*\*\*当前版本\s+([^\s*]+)\*\*/m.exec(read('README.md'))
  if (!zh) problems.push('README.md：找不到「**当前版本 X**」')
  else expect('README.md', zh[1], '当前版本')

  const en = /^\s*>\s*\*\*Current Version:\s*`([^`]+)`\*\*/m.exec(read('README_en.md'))
  if (!en) problems.push('README_en.md：找不到「**Current Version: `X`**」')
  else expect('README_en.md', en[1], 'Current Version')

  const checkHeading = (rel, doc) => {
    const m = /^##\s+([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)\s+—\s+\d{4}-\d{2}-\d{2}/m.exec(doc)
    if (!m) problems.push(`${rel}：找不到「## X.Y.Z — YYYY-MM-DD」形式的顶部版本`)
    else expect(rel, m[1], '顶部版本')
  }
  const rootLog = read('CHANGELOG.md')
  checkHeading('CHANGELOG.md', rootLog)
  checkHeading('docs/releases/CHANGELOG.md', read('docs/releases/CHANGELOG.md'))

  const notes = `docs/releases/RELEASE-NOTES-${pkgVersion}.md`
  if (!fs.existsSync(path.join(root, notes))) problems.push(`${notes}：当前版本的逐版说明不存在`)
  if (!rootLog.includes(`RELEASE-NOTES-${pkgVersion}.md`)) {
    problems.push('CHANGELOG.md：缺少当前版本 RELEASE-NOTES 的链接')
  }
  const indexDoc = read('docs/releases/README.md')
  if (!indexDoc.includes(`[${pkgVersion}](RELEASE-NOTES-${pkgVersion}.md)`)) {
    problems.push('docs/releases/README.md：缺少当前版本的逐版说明链接')
  }
  return problems
}

function main() {
  const cases = actualCases()
  const files = actualFiles()
  console.log(`实际：${cases} 条测试 / ${files} 个测试文件\n`)

  const baselineProblems = []
  for (const rel of FILES) {
    const abs = path.join(ROOT, rel)
    if (!fs.existsSync(abs)) {
      baselineProblems.push(`${rel}：文件不存在（FILES 表要不要更新？）`)
      continue
    }
    const lines = fs.readFileSync(abs, 'utf8').split('\n')
    lines.forEach((line, i) => {
      const where = `${rel}:${i + 1}`
      for (const { re, what } of CASE_PATTERNS) {
        re.lastIndex = 0
        for (const m of line.matchAll(re)) {
          if (Number(m[1]) !== cases) baselineProblems.push(`${where}  ${what} = ${m[1]}，实际 ${cases}`)
        }
      }
      FILE_COUNT_RE.lastIndex = 0
      for (const m of line.matchAll(FILE_COUNT_RE)) {
        if (Number(m[1]) !== files) baselineProblems.push(`${where}  测试文件数 = ${m[1]}，实际 ${files}`)
      }
    })
  }

  // `--write`：只自动改测试基线数字（只动匹配到的那几个数，别的字不碰）；
  // 版本号属于发版决定，不能由 `--write` 顺手改，必须人工对齐。
  if (baselineProblems.length && process.argv.includes('--write')) {
    for (const rel of FILES) {
      const abs = path.join(ROOT, rel)
      if (!fs.existsSync(abs)) continue
      const before = fs.readFileSync(abs, 'utf8')
      let after = before
      for (const { re } of CASE_PATTERNS) after = after.replace(re, (all, n) => all.replace(n, String(cases)))
      after = after.replace(FILE_COUNT_RE, (all, n) => all.replace(n, String(files)))
      if (after !== before) {
        fs.writeFileSync(abs, after)
        console.log(`改了 ${rel}`)
      }
    }
    console.log(`✔ 已改成 ${cases} 条 / ${files} 个测试文件。`)
    const versionIssues = versionProblems()
    if (versionIssues.length) {
      console.error('版本一致性还有问题（--write 不改版本号）：')
      for (const p of versionIssues) console.error(`  ✖ ${p}`)
      process.exit(1)
    }
    console.log('✔ 版本号一致。')
    process.exit(0)
  }

  const problems = [...baselineProblems, ...versionProblems()]
  if (problems.length) {
    if (baselineProblems.length) {
      console.error('文档里的基线数字和实际对不上：')
      for (const p of baselineProblems) console.error(`  ✖ ${p}`)
      console.error(`\n改法：把上面这些数字改成 ${cases} 条 / ${files} 个测试文件，或者加上 --write 让脚本直接改。`)
      console.error('如果只是加了几条测试，动文档就够；如果数字差得远，先确认测试真的跑全了。')
    }
    const versionIssues = problems.filter((p) => !baselineProblems.includes(p))
    if (versionIssues.length) {
      console.error('版本一致性有问题：')
      for (const p of versionIssues) console.error(`  ✖ ${p}`)
    }
    process.exit(1)
  }
  console.log('✔ 文档里的基线数字都对得上，版本号一致。')
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (invokedDirectly) main()
