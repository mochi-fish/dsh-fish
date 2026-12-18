#!/usr/bin/env node
/**
 * 成对对照：把同一份考卷同时喂给两个检出，只比排名，不比耗时结论。
 *
 * 这是诊断工具，不是门槛：默认退出码 0，失败题打印出来给人看，别接成 CI 必过门。
 *
 * baseline 必须是官方检出（按 tools/recall-cases-100.freeze.json 里钉死的 commit 逐字节校验），
 * 防止「拿着改过的自己当基线」。candidate 默认就是本仓库。
 *
 * 候选侧的可选源文件（例如 lib/recall-query.js）缺失时按「没有」处理，不当成错误——
 * 对照的是 lib/recall.js 的行为本身。这一条在 1.1.x 时写过「本仓库没有 recall-query.js」，
 * 1.2.0 起它已经在仓库里了（2026-12-07 改掉旧注释，审查报告 P3）。
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'
import { execFileSync } from 'node:child_process'
import { sha256, readJson, loadSuite, runSuite, summarize, compareRows } from './recall-eval.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const arg = (name, fallback = '') => {
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : fallback
}
const suiteFile = resolve(arg('--cases', join(ROOT, 'tools/recall-cases-100.json')))
const freezeFile = suiteFile.replace(/\.json$/, '.freeze.json')
const suite = loadSuite(suiteFile)
if (argv.includes('--freeze')) {
  writeFileSync(freezeFile, JSON.stringify({
    version: 1, frozenOn: new Date().toISOString().slice(0, 10), hashes: suite.hashes,
    originalCases: 32, expandedCases: 68, development: 70, holdout: 30,
    officialCommit: suite.provenance.officialCommit,
    protocol: 'Freeze before implementation. No tuning on holdout results. Author-created diagnostic suite, not independent validation.',
  }, null, 2) + '\n')
  console.log(`Frozen ${suite.cases.length} cases: ${freezeFile}`)
  process.exit(0)
}
const freeze = readJson(freezeFile)
if (JSON.stringify(freeze.hashes) !== JSON.stringify(suite.hashes)) throw new Error('Frozen suite hash mismatch')
const baselineRoot = resolve(arg('--baseline') || (() => { throw new Error('--baseline <official checkout> is required') })())
const officialFile = join(baselineRoot, 'lib/recall.js')
// A same-named source file is not enough: verify byte-for-byte against the pinned Git commit.
const officialBytes = execFileSync('git', ['show', `${freeze.officialCommit}:lib/recall.js`], { cwd: ROOT, maxBuffer: 4 * 1024 * 1024 })
if (sha256(readFileSync(officialFile)) !== sha256(officialBytes)) throw new Error('Baseline is not the pinned official recall.js')
process.env.TZ = suite.timezone
suite.asOf = argv.includes('--as-of') ? suite.now : undefined
const baseline = await import(pathToFileURL(officialFile).href)
// C1 remains reproducible after new experiments change the working branch.
const candidateRoot = resolve(arg('--candidate', ROOT))
const candidateFile = join(candidateRoot, 'lib/recall.js')
const candidate = await import(pathToFileURL(candidateFile).href)
// 可选源：上游把它拆成独立模块，我们这边没有就是没有，不写进哈希、也不拦。
const optionalSource = (file) => (existsSync(file) ? sha256(readFileSync(file)) : null)
const candidateQueryFile = join(candidateRoot, 'lib/recall-query.js')
const candidateHashes = {
  recall: sha256(readFileSync(candidateFile)),
  query: optionalSource(candidateQueryFile),
}
const candidateFreezeFile = join(ROOT, 'tools/recall-candidate.freeze.json')
if (argv.includes('--seal')) {
  writeFileSync(candidateFreezeFile, JSON.stringify({
  sealedOn: new Date().toISOString().slice(0, 10), beforeHoldout: true,
    sources: candidateHashes, dataset: suite.hashes,
    note: 'Sealed after development and regression checks, before inspecting holdout retrieval results. Same author wrote the synthetic holdout; not an external blind test.',
  }, null, 2) + '\n')
  console.log(`Sealed candidate sources: ${candidateFreezeFile}`)
  process.exit(0)
}
if (splitNeedsSeal()) {
  const sealed = readJson(candidateFreezeFile)
  if (JSON.stringify(sealed.sources) !== JSON.stringify(candidateHashes)) throw new Error('Candidate changed after sealing')
}
// 封存是「我先承诺不改了」的可选动作，不是跑对照的前提：只要 seam 文件在，看 holdout 就必须对得上；
// 文件不在就照跑，只在输出里记一句「这次没有封存」。诊断卷不该因为有门槛而让人放弃跑它。
function splitNeedsSeal() {
  return existsSync(candidateFreezeFile) && ['all', 'holdout'].includes(arg('--split', 'all'))
}
// Match the original examiner's default, and share the same derived IDs between engines.
suite.solidByCorpus = Object.fromEntries(Object.entries(suite.corpora)
  .map(([name, events]) => [name, [...baseline.solidIdsOf(events, 30)]]))
const split = arg('--split', 'all')
if (!['all', 'development', 'holdout', 'original'].includes(split)) throw new Error('Invalid --split')
const cases = suite.cases.filter((c) => split === 'all' || (split === 'original' ? c.original : c.split === split))
const before = runSuite(suite, baseline.searchEvents, cases)
const after = runSuite(suite, candidate.searchEvents, cases)
const grouped = (predicate) => {
  const b = before.filter(predicate)
  const a = after.filter(predicate)
  return { baseline: summarize(b), candidate: summarize(a), comparison: compareRows(b, a) }
}
const familyNames = [...new Set(cases.map((c) => c.family))]

function percentile(values, p) {
  const sorted = values.slice().sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

function latency(search, events, query) {
  const options = { now: suite.now, ...(suite.asOf === undefined ? {} : { asOf: suite.asOf }), limit: 5, solidIds: new Set() }
  const firstStart = performance.now()
  search(events, query, options)
  const firstMs = performance.now() - firstStart
  for (let i = 0; i < 12; i++) search(events, query, options)
  const times = []
  for (let i = 0; i < 45; i++) {
    const start = performance.now()
    search(events, query, options)
    times.push(performance.now() - start)
  }
  return { firstMs, p50Ms: percentile(times, 0.5), p95Ms: percentile(times, 0.95), samples: times.length }
}

let timing
if (argv.includes('--perf')) {
  timing = []
  for (const count of [1000, 5000, 10000, 20000]) {
    const events = Array.from({ length: count }, (_, i) => ({
      id: `perf-${i}`, ts: new Date(suite.now - (count - i) * 60000).toISOString(),
      type: i % 7 === 0 ? 'voice' : 'utterance',
      ...(i % 7 === 0 ? { who: { id: `qq:${i % 101}`, name: `群友${i % 101}` } } : {}),
      text: i % 3 === 0 ? '画布导出 api/note 记下计划' : '散步回来，把书放到桌上。',
    }))
    for (const query of ['画布', 'api/note', '群友7说画布', '']) {
      // Alternate order to reduce one-sided warmup bias. These are in-process function timings.
      const order = count % 2000 === 0 ? ['candidate', 'baseline'] : ['baseline', 'candidate']
      const result = { events: count, query }
      for (const key of order) result[key] = latency(key === 'baseline' ? baseline.searchEvents : candidate.searchEvents, events, query)
      timing.push(result)
    }
  }
}
const payload = {
  protocol: 'C1-100-v1', runDate: new Date().toISOString().slice(0, 10), node: process.version, platform: process.platform,
  clock: new Date(suite.now).toISOString(), timezone: process.env.TZ, split,
  cutoffMode: suite.asOf === undefined ? 'existing API (no asOf)' : 'new optional asOf=now',
  hashes: { ...suite.hashes, baselineSource: sha256(officialBytes), candidateSource: sha256(readFileSync(candidateFile)),
    candidateQuerySource: optionalSource(candidateQueryFile),
    harnessSource: sha256(readFileSync(fileURLToPath(import.meta.url))),
    scoringSource: sha256(readFileSync(join(ROOT, 'tools/recall-eval.mjs'))) },
  officialCommit: freeze.officialCommit,
  solidByCorpus: suite.solidByCorpus,
  cases: cases.length, corpusSizes: Object.fromEntries(Object.entries(suite.corpora).map(([k, v]) => [k, v.length])),
  note: 'Both engines receive identical raw events, query, now, kind, days, solidIds and limit=5. Only --as-of adds the identical asOf=now argument to both; the official implementation ignores that new option. Default results measure the existing API contract. No prefiltering future events, LLM, disk index, live private ledger or answer generation.',
  overall: grouped(() => true), original: grouped((r) => r.original),
  expanded: grouped((r) => !r.original), development: grouped((r) => r.split === 'development'),
  holdout: grouped((r) => r.split === 'holdout'),
  byFamily: Object.fromEntries(familyNames.map((f) => [f, grouped((r) => r.family === f)])),
  results: before.map((b, i) => ({ id: b.id, baseline: b, candidate: after[i] })),
  ...(timing ? { timing, timingNote: '45 warm samples after 12 warmups, first-call latency excludes process/module loading; synthetic performance corpus, not retrieval-accuracy evidence.' } : {}),
}
const output = arg('--output')
if (output) {
  const path = resolve(output)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(payload, null, 2) + '\n')
}
if (argv.includes('--json')) console.log(JSON.stringify(payload, null, 2))
else {
  for (const key of ['overall', 'original', 'expanded', 'development', 'holdout']) {
    const { baseline: b, candidate: c, comparison: d } = payload[key]
    if (!b.total) continue
    console.log(`${key}: pass ${b.passed}/${b.total} -> ${c.passed}/${c.total}; hit@5 ${b.hit}/${b.positive} -> ${c.hit}/${c.positive}; MRR ${b.mrrAt5?.toFixed(4)} -> ${c.mrrAt5?.toFixed(4)}; wins/losses ${d.wins}/${d.losses}`)
  }
  for (const r of payload.results.filter((r) => !r.candidate.passed)) {
    console.log(`FAIL ${r.id}: ${r.candidate.query} -> ${r.candidate.got.join(', ') || '(empty)'}`)
  }
  if (output) console.log(`Saved: ${resolve(output)}`)
}
