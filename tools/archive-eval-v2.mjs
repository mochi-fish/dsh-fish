#!/usr/bin/env node
/**
 * 档案检索考卷 v2（只读）。
 *
 * 为什么另起一套：原来的 archive-eval 只有 17 题，只能证明「短语找得回」。
 * 这套把 trillion 的合成语料（44 间房 / 3538 条消息，其中 43 间有帧）转成档案帧，再从中
 * 抽 124 道正题、10 道真负题、5 道噪声题、4 道过滤题，用来量规模化的
 * 检索质量；不碰真实 ~/.dsh-fish，也不依赖 trillion 的 API。
 *
 * 为什么不是把 169 题原样搬过来：trillion 的 negative / absence 是
 * 「前提为假」题（例如「陶土杯是在北门花市买的吗？」），它的语义检索应该
 * 返回空；档案检索的正确行为却是把那句「在植物园捡到」找出来。照搬会把
 * 正确行为记成假命中。这里只保留正题，负题另取语料里确实不存在的词。
 *
 * 来源：mochi-fish/trillion-context 的 tests/fixtures/history-corpus-v2，
 * 作者 ssamurias，MIT；语料全虚构。转换脚本只做字段映射，不改原文。
 */
// @ts-check
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_FIXTURE = join(HERE, '..', 'test', 'fixtures', 'archive-eval-v2')
const ARCHIVE = pathToFileURL(join(HERE, '..', 'lib', 'archive.js')).href

/** 语料里确实没有的词；用于「真负题」，不是前提为假。 */
const TRUE_NEGATIVES = [
  '驾照科目二', '芒果过敏', '钢琴考级', '股票分红', '签证材料',
  '潜水证', '滑雪', '搬家', '考试', '疫苗',
]

/** 通用词；只要求不刷屏，不要求零命中。 */
const NOISE = ['什么', '时候', '那个', '怎么', '天气']

/** 过滤题：语料里有明确说话人 / 房间，用来考参数组合。 */
const FILTERS = [
  { id: 'F01', query: '带划痕的投影仪', filters: { speaker: '许野' }, expect: ['tr_sess-01-m00015'] },
  { id: 'F02', query: '陶土杯', filters: { sessionId: 'sess-01' }, expect: ['tr_sess-01-m00010'] },
  { id: 'F03', query: '陶土杯', filters: { sessionId: 'sess-02' }, expect: [] },
  { id: 'F04', query: '带划痕的投影仪', filters: { speaker: '不存在的人' }, expect: [] },
]

/** @param {string} file */
function readJsonl(file) {
  return fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
}

/** @param {string} dir */
function fixtureRoot(dir) {
  return resolve(dir || DEFAULT_FIXTURE)
}

/**
 * 把 trillion 语料转成档案帧与考题。
 * @param {{sourceDir: string, outDir?: string}} opts
 */
export async function buildArchiveEvalV2(opts) {
  const sourceDir = resolve(opts.sourceDir)
  const outDir = fixtureRoot(opts.outDir ?? '')
  const sessions = readJsonl(join(sourceDir, 'sessions-v2.jsonl'))
  const questions = readJsonl(join(sourceDir, 'questions-v2.jsonl'))

  const frames = []
  const frameOf = new Map()
  for (const session of sessions) {
    const list = Array.isArray(session.messages) ? session.messages : []
    list.forEach((message, i) => {
      const id = `tr_${message.mid}`
      const ts = Date.parse(message.ts)
      if (!Number.isFinite(ts)) return
      const frame = {
        v: 2,
        id,
        ts,
        day: message.ts.slice(0, 10),
        sessionId: String(session.id || ''),
        seq: i + 1,
        scene: String(session.scene || 'desk'),
        speaker: String(message.speaker || '来源不明'),
        identity: String(message.role || 'unknown'),
        text: String(message.text || ''),
        turns: [],
        tools: [],
        refs: [],
        source: 'trillion-corpus-v2',
        batch: 'b-trillion-v2',
      }
      frames.push(frame)
      frameOf.set(message.mid, id)
    })
  }

  const queries = []
  for (const q of questions) {
    const type = String(q.type || '')
    // 前提为假的题不搬；它们考的是语义问答，不是档案检索。
    if (type === 'negative' || type === 'noise' || type === 'absence') continue
    const ids = (q.expect?.messageIds || []).map((mid) => frameOf.get(mid)).filter(Boolean)
    if (!ids.length) continue
    queries.push({
      id: `Q_${q.id}`,
      kind: type,
      query: String(q.query || ''),
      expect: { ids, empty: false },
      sourceId: q.id,
      note: String(q.note || ''),
    })
  }

  for (const [i, query] of TRUE_NEGATIVES.entries()) {
    queries.push({ id: `N${String(i + 1).padStart(2, '0')}`, kind: 'negative', query, expect: { ids: [], empty: true } })
  }
  for (const [i, query] of NOISE.entries()) {
    queries.push({ id: `Z${String(i + 1).padStart(2, '0')}`, kind: 'noise', query, tolerance: 5, expect: { ids: [], empty: false } })
  }
  for (const item of FILTERS) {
    queries.push({
      id: item.id,
      kind: 'filter',
      query: item.query,
      filters: item.filters,
      expect: { ids: item.expect, empty: item.expect.length === 0 },
    })
  }

  // 说明里的数字全部从本批真实数据算，不写死：上游语料一变，旧数字会被当成事实。
  const framesBySessions = new Set(frames.map((f) => f.sessionId)).size
  const positiveCount = queries.filter((q) => q.kind !== 'negative' && q.kind !== 'noise' && q.kind !== 'filter').length
  const spec = {
    note: `档案检索考卷 v2：帧来自 trillion 的虚构语料（${sessions.length} 房 / ${frames.length} 条消息，其中 ${framesBySessions} 房有帧），正题 ${positiveCount}、真负题 ${TRUE_NEGATIVES.length}、噪声 ${NOISE.length}、过滤 ${FILTERS.length}。`,
    source: 'trillion-context history-corpus-v2 (MIT, ssamurias)',
    thresholds: { recall5: 0.9, mrr5: 0.7, negativeFalseHits: 0, noiseRows: 5, filterFailures: 0 },
    counts: {
      frames: frames.length,
      sessions: framesBySessions,
      sourceSessions: sessions.length,
      positives: positiveCount,
      negatives: TRUE_NEGATIVES.length,
      noise: NOISE.length,
      filters: FILTERS.length,
    },
    queries,
  }

  await fsp.mkdir(outDir, { recursive: true })
  await fsp.writeFile(join(outDir, 'frames.jsonl'), frames.map((f) => JSON.stringify(f)).join('\n') + '\n', 'utf8')
  await fsp.writeFile(join(outDir, 'queries.json'), JSON.stringify(spec, null, 2) + '\n', 'utf8')
  await fsp.writeFile(join(outDir, 'SOURCE.md'), [
    '# archive-eval-v2',
    '',
    '合成语料来自 `mochi-fish/trillion-context` 的 `tests/fixtures/history-corpus-v2`',
    '（作者 ssamurias，MIT；对话、人物、地点、日期全虚构）。',
    '',
    '转换只做字段映射：一条消息 = 一帧，`mid` 变 `tr_<mid>`，`ts` 转毫秒，',
    '`role` 原样放进 `identity`，说话人原样放进 `speaker`。',
    '',
    '考题只保留正题；trillion 的 `negative` / `absence` 是前提为假，',
    '在档案检索里应该返回事实帧，不能当负题。真负题、噪声与过滤题另写。',
    '',
  ].join('\n'), 'utf8')

  return { outDir, ...spec.counts }
}

/**
 * 跑 v2 考卷。
 * @param {{fixtureDir?: string}} [opts]
 */
export async function runArchiveEvalV2(opts = {}) {
  const fixtureDir = fixtureRoot(opts.fixtureDir ?? '')
  const spec = JSON.parse(fs.readFileSync(join(fixtureDir, 'queries.json'), 'utf8'))
  const frames = readJsonl(join(fixtureDir, 'frames.jsonl'))
  const { framePath, rebuildIndex, searchFrames } = await import(ARCHIVE)
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'fish-archive-eval-v2-'))
  try {
    const byFile = new Map()
    for (const f of frames) {
      const file = framePath(root, f.sessionId, f.ts)
      if (!byFile.has(file)) byFile.set(file, [])
      byFile.get(file).push(JSON.stringify(f))
    }
    for (const [file, lines] of byFile) {
      await fsp.mkdir(dirname(file), { recursive: true })
      await fsp.writeFile(file, lines.join('\n') + '\n', 'utf8')
    }
    await rebuildIndex(root)

    const rows = []
    for (const item of spec.queries) {
      const filters = item.filters || {}
      const started = performance.now()
      const got = await searchFrames(root, { query: item.query, limit: 5, ...filters })
      rows.push({ ...item, rows: got.rows, total: got.total, ms: performance.now() - started })
    }

    const positives = rows.filter((r) => r.kind !== 'negative' && r.kind !== 'noise' && r.kind !== 'filter')
    const negatives = rows.filter((r) => r.kind === 'negative')
    const noises = rows.filter((r) => r.kind === 'noise')
    const filters = rows.filter((r) => r.kind === 'filter')
    const byKind = {}
    let hit5 = 0
    let hit1 = 0
    let mrr = 0
    const misses = []
    for (const r of positives) {
      const wanted = new Set(r.expect?.ids || [])
      const rank = r.rows.findIndex((x) => wanted.has(x.id)) + 1
      const stat = byKind[r.kind] || (byKind[r.kind] = { n: 0, hit5: 0, hit1: 0 })
      stat.n += 1
      if (rank >= 1 && rank <= 5) { hit5 += 1; stat.hit5 += 1 }
      if (rank === 1) { hit1 += 1; stat.hit1 += 1 }
      if (rank >= 1) mrr += 1 / rank
      if (!rank) misses.push({ id: r.id, kind: r.kind, query: r.query, top: r.rows[0]?.id || '' })
    }
    const falseHits = negatives.filter((r) => r.total > 0 || r.rows.length > 0)
    const noiseOver = noises.filter((r) => r.rows.length > (Number(r.tolerance) || spec.thresholds.noiseRows))
    const filterFails = filters.filter((r) => {
      if (r.expect?.empty) return r.total > 0 || r.rows.length > 0
      const wanted = new Set(r.expect?.ids || [])
      return !r.rows.some((x) => wanted.has(x.id))
    })
    const thr = spec.thresholds
    const recall5 = positives.length ? hit5 / positives.length : 0
    const mrr5 = positives.length ? mrr / positives.length : 0
    const failures = []
    if (recall5 < thr.recall5) failures.push(`R@5 ${recall5.toFixed(3)} < ${thr.recall5}`)
    if (mrr5 < thr.mrr5) failures.push(`MRR@5 ${mrr5.toFixed(3)} < ${thr.mrr5}`)
    if (falseHits.length > thr.negativeFalseHits) failures.push(`负题假命中 ${falseHits.length} > ${thr.negativeFalseHits}`)
    if (noiseOver.length) failures.push(`噪声超过容忍：${noiseOver.map((r) => `${r.id} ${r.rows.length}`).join('，')}`)
    if (filterFails.length > thr.filterFailures) failures.push(`过滤题失败：${filterFails.map((r) => r.id).join('，')}`)

    return {
      ok: failures.length === 0,
      failures,
      frameCount: frames.length,
      sessions: new Set(frames.map((f) => f.sessionId)).size,
      positives: positives.length,
      negatives: negatives.length,
      noise: noises.length,
      filters: filters.length,
      recall5,
      mrr5,
      hit1,
      misses,
      falseHits: falseHits.map((r) => r.id),
      noiseOver: noiseOver.map((r) => ({ id: r.id, rows: r.rows.length })),
      filterFails: filterFails.map((r) => r.id),
      byKind,
      slowest: rows.slice().sort((a, b) => b.ms - a.ms).slice(0, 3).map((r) => ({ id: r.id, ms: Math.round(r.ms) })),
    }
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
}

/** 考卷带阈值门槛：FAIL 必须映射成非零退出码，别让 CI 把它当成功。 */
export function exitCodeForReport(report) {
  return report && report.ok ? 0 : 1
}

async function main() {
  const args = process.argv.slice(2)
  const json = args.includes('--json')
  const sourceIndex = args.indexOf('--build')
  if (sourceIndex >= 0) {
    const sourceDir = args[sourceIndex + 1]
    if (!sourceDir) throw new Error('--build <sourceDir>')
    const built = await buildArchiveEvalV2({ sourceDir })
    process.stdout.write(JSON.stringify(built, null, 2) + '\n')
    return
  }
  const report = await runArchiveEvalV2()
  if (json) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n')
    process.exitCode = exitCodeForReport(report)
    return
  }
  process.stdout.write([
    `frames ${report.frameCount} / sessions ${report.sessions}`,
    `positives ${report.positives}  R@5 ${report.recall5.toFixed(3)}  MRR@5 ${report.mrr5.toFixed(3)}  首条 ${report.hit1}`,
    `negatives ${report.negatives}  false ${report.falseHits.length}`,
    `noise ${report.noise}  over ${report.noiseOver.length}`,
    `filters ${report.filters}  fail ${report.filterFails.length}`,
    `slowest ${report.slowest.map((x) => `${x.id} ${x.ms}ms`).join(' ')}`,
    report.ok ? 'PASS' : `FAIL: ${report.failures.join('；')}`,
  ].join('\n') + '\n')
  process.exitCode = exitCodeForReport(report)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((err) => {
    console.error(err)
    process.exit(1)
  })
}
