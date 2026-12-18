#!/usr/bin/env node
/**
 * C1 检索考卷：只读，不改 events.jsonl，不改排序。
 *
 * 用法：
 *   node tools/recall-bench.mjs                 # 冻结夹具（默认）
 *   node tools/recall-bench.mjs --live          # 对当前 ~/.dsh-fish 跑真实事件
 *   node tools/recall-bench.mjs --json          # 机器可读结果
 *   node tools/recall-bench.mjs --verbose       # 每题都打印前 5 条
 *
 * 两类考卷：
 *   fixture：题目、事件、时间全在 JSON 里，今天跑和半年后跑结果一样。
 *   live：题目对当前事件流跑，事件会随她生长而变化；用来观察漂移，不当 CI 门槛。
 *
 * 指标：
 *   R@5       命中的题里，期望条目出现在前 5 条的比例
 *   MRR@5     第一条命中的排名的倒数（1/1、1/2……）
 *   首条命中   期望“第一条就是它”的题，实际第一条对不对
 *   假命中     负题/噪声题返回了任何一条
 *
 * 已知缺口（题目里写 `knownGap`）：
 *   题目描述的是明确的缺口，但这一版**故意不修**。它仍然会被跑、被打印，但不算失败，
 *   不会把整份考卷带成一片红，也不会诱使谁为了它去改排序。
 *   题目恢复成普通题（或修好）时，把 `knownGap` 删掉即可。
 *
 * A01「小月说熬夜」就是一条已知缺口：排序里没有「谁说的」这一维。复查触发条件（两条都不满足就不动）：
 *   ① 有用户报「她把我群友的话当成你说的」；
 *   ② 我们自己的 live 账本里（那台开了 `people.others.rememberOthers` 的），
 *      出现非 owner 的 `voice` 进入某次问「他说」的查询的前三条。
 *
 * 不改排序、不写账、不调用模型。零依赖。
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readEvents, rootDir } from '../lib/store.js'
import { searchEvents, solidIdsOf } from '../lib/recall.js'
import { loadSuite, scoreCase } from './recall-eval.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULTS = {
  fixture: join(HERE, 'recall-cases.json'),
  live: join(HERE, 'recall-live-cases.json'),
}

export const FAMILY_LABEL = {
  positive: '正题',
  negative: '负题',
  time: '时间',
  attribution: '归属',
  revise: '改口',
  noise: '噪声',
  literal: '标识符',
  multi_fact: '多事实',
  topic: '主题',
  paraphrase: '转述',
}

function argOf(argv, name, fallback = '') {
  const i = argv.indexOf(name)
  if (i < 0) return fallback
  const v = argv[i + 1]
  return v && !v.startsWith('--') ? v : fallback
}

function loadJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

function loadInput(file) {
  const raw = loadJson(file)
  if (raw.extends) {
    const suite = loadSuite(file)
    return { name: suite.name, now: suite.now, cases: suite.cases, corpora: suite.corpora, timezone: suite.timezone }
  }
  return {
    name: raw.name ?? 'fixture',
    now: raw.now ? Date.parse(raw.now) : Date.now(),
    cases: Array.isArray(raw.cases) ? raw.cases : [],
    corpora: { main: Array.isArray(raw.events) ? raw.events : [] },
    timezone: raw.timezone ?? '',
  }
}

function rankOf(got, id) {
  const i = got.indexOf(String(id))
  return i >= 0 ? i + 1 : 0
}

function fmtPct(n, d) {
  if (!d) return '—'
  return `${((n / d) * 100).toFixed(0)}%`
}

function fmtNum(n, digits = 2) {
  return Number.isFinite(n) ? n.toFixed(digits) : '—'
}

function runCase(c, events, now, solidIds) {
  const limit = Math.max(1, Math.min(20, Number(c.limit ?? 5)))
  const out = searchEvents(events, c.query ?? '', {
    days: c.days,
    kind: c.typeFilter,
    limit,
    now,
    solidIds,
    weigh: c.weigh !== false,
  })
  const scored = scoreCase(c, out)
  const rawFailed = !scored.passed
  // 已知缺口：题目写明了「这一版故意不修」。跑、打印，但不计入失败。
  const knownGap = typeof c.knownGap === 'string' ? c.knownGap.trim() : ''
  const gap = rawFailed && knownGap !== ''

  return {
    id: c.id,
    family: c.family ?? 'positive',
    query: c.query ?? '',
    note: c.note ?? '',
    knownGap,
    expect: (c.expect ?? []).map(String),
    expectAll: (c.expectAll ?? []).map(String),
    expectFirst: c.expectFirst ?? '',
    forbid: (c.forbid ?? []).map(String),
    expectLinks: (c.expectLinks ?? []).map(String),
    forbidLinks: (c.forbidLinks ?? []).map(String),
    got: scored.got,
    links: scored.links,
    forbidden: scored.forbidden,
    missingLinks: scored.missingLinks,
    forbiddenLinks: scored.forbiddenLinks,
    total: out.total,
    timeline: out.timeline,
    hit: scored.hit,
    hitAll: scored.hitAll,
    falseHit: scored.falseHit,
    firstOk: scored.firstOk,
    rr: scored.rr,
    passedRaw: scored.passed,
    gap,
    failed: rawFailed && !gap,
  }
}

function summarize(results) {
  const byFamily = new Map()
  for (const r of results) {
    const f = r.family
    if (!byFamily.has(f)) byFamily.set(f, [])
    byFamily.get(f).push(r)
  }
  const positive = results.filter((r) => r.family !== 'negative' && r.family !== 'noise')
  const negatives = results.filter((r) => r.family === 'negative' || r.family === 'noise')
  const hit = positive.filter((r) => r.hit).length
  const rr = positive.reduce((s, r) => s + r.rr, 0) / Math.max(1, positive.length)
  const firstAsked = positive.filter((r) => r.expectFirst)
  const firstOk = firstAsked.filter((r) => r.firstOk).length
  const falseHit = negatives.filter((r) => r.falseHit).length
  return {
    total: results.length,
    passed: results.filter((r) => !r.failed).length,
    positive: positive.length,
    negatives: negatives.length,
    hit,
    rAt5: positive.length ? hit / positive.length : 0,
    mrr: rr,
    firstAsked: firstAsked.length,
    firstOk,
    falseHit,
    gaps: results.filter((r) => r.gap).length,
    byFamily: [...byFamily.entries()].map(([family, rows]) => ({
      family,
      label: FAMILY_LABEL[family] ?? family,
      total: rows.length,
      hit: rows.filter((r) => r.hit).length,
      firstAsked: rows.filter((r) => r.expectFirst).length,
      firstOk: rows.filter((r) => r.firstOk).length,
      falseHit: rows.filter((r) => r.falseHit).length,
      failed: rows.filter((r) => r.failed).length,
      gaps: rows.filter((r) => r.gap).length,
    })),
  }
}

function printReport(title, results, summary) {
  console.log(`\n${title}`)
  console.log('='.repeat(64))
  console.log(`题目 ${summary.total} · 正题/时间/归属/改口 ${summary.positive} · 负题/噪声 ${summary.negatives}`)
  console.log(`R@5 ${fmtPct(summary.hit, summary.positive)} (${summary.hit}/${summary.positive}) · MRR@5 ${fmtNum(summary.mrr)}`)
  console.log(`首条命中 ${summary.firstAsked ? `${summary.firstOk}/${summary.firstAsked}` : '—'} · 假命中 ${summary.falseHit}/${summary.negatives}`)
  console.log('')
  console.log('按类：')
  for (const f of summary.byFamily) {
    const bits = [
      `${f.label} ${f.total}`,
      `命中 ${f.hit}/${f.total}`,
    ]
    if (f.firstAsked) bits.push(`首条 ${f.firstOk}/${f.firstAsked}`)
    if (f.falseHit) bits.push(`假命中 ${f.falseHit}`)
    console.log(`  ${bits.join(' · ')}`)
  }

  const failed = results.filter((r) => r.failed)
  if (failed.length) {
    console.log(`\n失败 ${failed.length} 题：`)
    for (const r of failed) {
      const want = r.expectFirst ? `第一 ${r.expectFirst}` : r.expect.length ? `命中 ${r.expect.join('/')}` : '不返回'
      const got = r.got.length ? r.got.slice(0, 5).join(', ') : '（空）'
      const why = []
      if (r.forbidden.length) why.push(`返回禁用 ${r.forbidden.join('/')}`)
      if (r.missingLinks.length) why.push(`缺链接 ${r.missingLinks.join('/')}`)
      if (r.forbiddenLinks.length) why.push(`禁用链接 ${r.forbiddenLinks.join('/')}`)
      console.log(`- [${r.family}] ${r.id} 「${r.query || '（空 query）'}」 期望：${want}；实际：${got}${why.length ? `（${why.join('；')}）` : ''}`)
      if (r.note) console.log(`  ${r.note}`)
    }
  } else {
    console.log('\n失败 0 题。')
  }

  const gaps = results.filter((r) => r.gap)
  if (gaps.length) {
    console.log(`\n已知缺口 ${gaps.length} 题（不算失败，等真实案例再评估）：`)
    for (const r of gaps) {
      const want = r.expectFirst ? `第一 ${r.expectFirst}` : r.expect.length ? `命中 ${r.expect.join('/')}` : '不返回'
      const got = r.got.length ? r.got.slice(0, 5).join(', ') : '（空）'
      console.log(`- [${r.family}] ${r.id} 「${r.query || '（空 query）'}」 期望：${want}；实际：${got}`)
      console.log(`  ${r.knownGap}`)
    }
  }
}

async function main() {
  const argv = process.argv.slice(2)
  const live = argv.includes('--live')
  const asJson = argv.includes('--json')
  const verbose = argv.includes('--verbose')
  const casesFile = resolve(argOf(argv, '--cases', live ? DEFAULTS.live : DEFAULTS.fixture))
  const suite = loadInput(casesFile)
  if (suite.timezone) process.env.TZ = suite.timezone
  const now = Number.isFinite(suite.now) ? suite.now : Date.now()

  let events
  let title
  let corpora = suite.corpora
  if (live) {
    const root = argOf(argv, '--root', rootDir())
    const r = await readEvents(root)
    events = r.events
    corpora = { main: events }
    title = `C1 检索考卷 · live · ${root}`
  } else {
    title = `C1 检索考卷 · ${suite.name ?? 'fixture'}`
  }

  const cases = suite.cases
  const solidByCorpus = Object.fromEntries(Object.entries(corpora)
    .map(([name, evs]) => [name, new Set([...solidIdsOf(evs, 30)].map(String))]))
  if (live) solidByCorpus.main = new Set([...solidIdsOf(events, 30)].map(String))
  if (!Object.values(corpora).some((evs) => evs.length)) throw new Error('没有事件可跑')
  if (!cases.length) throw new Error('没有题目可跑')

  const results = cases.map((c) => {
    const corpus = c.corpus ?? 'main'
    const evs = corpora[corpus]
    if (!evs) throw new Error(`题目 ${c.id} 找不到语料 ${corpus}`)
    const solidIds = Array.isArray(c.solidIds) && c.solidIds.length
      ? new Set(c.solidIds.map(String))
      : solidByCorpus[corpus]
    return runCase(c, evs, now, solidIds)
  })
  const summary = summarize(results)
  const eventsCount = Object.values(corpora).reduce((n, evs) => n + evs.length, 0)
  const payload = { title, casesFile, now: new Date(now).toISOString(), events: eventsCount, summary, results }

  if (asJson) {
    console.log(JSON.stringify(payload, null, 2))
    return
  }

  printReport(`${title} · 事件 ${eventsCount} 条`, results, summary)
  if (verbose) {
    console.log('\n逐题：')
    for (const r of results) {
      console.log(`- ${r.id} [${r.family}] 「${r.query || '（空 query）'}」 → ${r.got.join(', ') || '（空）'}`)
    }
  }
  console.log('\n（只读：没有改 events.jsonl，也没有改排序。）')
}

main().catch((err) => {
  console.error(`跑不动：${err?.message ?? err}`)
  process.exitCode = 1
})
