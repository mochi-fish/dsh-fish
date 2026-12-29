// @ts-check
/**
 * 跑分的公共件：攒结果、核对格式、和基线比、打印。
 * 不碰被测代码，也不读写任何数据目录。
 */
import { execFileSync } from 'node:child_process'
import os from 'node:os'

const SCHEMA = 'mochi-bench/1'
const MODES = ['smoke', 'default', 'full']

const KINDS = ['speed', 'quality']
const BETTER = ['lower', 'higher']

/** 慢了不到这么多就不提：同一台机器连跑两次也会差出这点。 */
const NOISE = { ms: 3, MB: 5 }

const round = (x) => (Math.abs(x) >= 100 ? Math.round(x) : Math.round(x * 100) / 100)

export function percentile(xs, p) {
  const a = [...xs].sort((x, y) => x - y)
  return a[Math.min(a.length - 1, Math.max(0, Math.ceil((p / 100) * a.length) - 1))]
}

/** 一组耗时（毫秒）。 */
export function speed(id, title, xs, params = {}) {
  return {
    id, title, kind: 'speed', unit: 'ms', better: 'lower', n: xs.length,
    p50: round(percentile(xs, 50)), p95: round(percentile(xs, 95)), min: round(Math.min(...xs)), params,
  }
}

/** 一个数就说得清的大小：内存、文件、字数。 */
export function size(id, title, unit, value, params = {}, n = 1) {
  return { id, title, kind: 'speed', unit, better: 'lower', n, value: round(value), params }
}

/**
 * 对不对、漏没漏。floor 是最差能接受到哪儿：better 是 higher 时不许低于它，lower 时不许高于它。
 * @param {string} id @param {string} title @param {number} value
 * @param {{ n: number, unit?: string, better?: string, floor?: number, params?: Record<string, any> }} o
 */
export function quality(id, title, value, { n, unit = '%', better = 'higher', floor, params = {} }) {
  return { id, title, kind: 'quality', unit, better, value: round(value), n, ...(floor === undefined ? {} : { floor }), params }
}

/** 反复跑同一件事，返回每次的毫秒数；prep 不计时。 */
export async function sample(n, fn, prep) {
  const xs = []
  for (let i = 0; i < n; i++) {
    const input = prep ? await prep(i) : undefined
    const t = performance.now()
    await fn(i, input)
    xs.push(performance.now() - t)
  }
  return xs
}

function git(cwd, ...args) {
  try { return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() } catch { return null }
}

/** 报告的外壳：哪个提交、什么机器、什么时候。 */
export function envelope({ repo, cwd, mode, results }) {
  const cpus = os.cpus()
  return {
    schema: SCHEMA,
    repo,
    commit: git(cwd, 'rev-parse', 'HEAD') ?? 'unknown',
    dirty: Boolean(git(cwd, 'status', '--porcelain')),
    date: new Date().toISOString(),
    env: { runtime: `node ${process.version}`, cpu: cpus[0]?.model ?? 'unknown', cores: cpus.length, os: `${os.type()} ${os.release()} ${os.arch()}` },
    mode,
    results,
  }
}

/** 核对一份报告的格式，返回问题清单（空 = 合格）。 */
export function problems(report) {
  const out = []
  const need = (ok, what) => { if (!ok) out.push(what) }
  const text = (v) => typeof v === 'string' && v !== ''
  const num = (v) => typeof v === 'number' && Number.isFinite(v)
  need(report?.schema === SCHEMA, `schema 应该是 ${SCHEMA}`)
  for (const k of ['repo', 'commit', 'date']) need(text(report?.[k]), `缺 ${k}`)
  need(typeof report?.dirty === 'boolean', 'dirty 要是布尔')
  need(MODES.includes(report?.mode), 'mode 不认识')
  for (const k of ['runtime', 'cpu', 'os']) need(text(report?.env?.[k]), `缺 env.${k}`)
  need(num(report?.env?.cores), '缺 env.cores')
  const rows = Array.isArray(report?.results) ? report.results : []
  need(rows.length > 0, 'results 是空的')
  const seen = new Set()
  for (const r of rows) {
    const at = r?.id ?? '（没有 id）'
    need(/^[a-z]+(\.[a-z0-9-]+)+$/.test(at), `${at}：id 要写成 area.case`)
    need(!seen.has(keyOf(r)), `${at}：同样的 id 和参数出现了两次`)
    seen.add(keyOf(r))
    need(text(r.title) && text(r.unit), `${at}：缺 title 或 unit`)
    need(KINDS.includes(r.kind) && BETTER.includes(r.better), `${at}：kind 或 better 不认识`)
    need(num(r.n) && r.n > 0, `${at}：n 要大于 0`)
    need(r.params && typeof r.params === 'object', `${at}：缺 params`)
    need(num(r.value) || (r.kind === 'speed' && num(r.p50) && num(r.p95) && num(r.min)), `${at}：没有数`)
    need(r.floor === undefined || num(r.floor), `${at}：floor 要是数字`)
  }
  return out
}

const keyOf = (r) => `${r?.id} ${JSON.stringify(Object.entries(r?.params ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)))}`
export const mainValue = (r) => r.p50 ?? r.value

/** 过没过自己的底线。 */
export const underFloor = (r) => r.floor !== undefined && (r.better === 'higher' ? r.value < r.floor : r.value > r.floor)

/**
 * 和基线比。按 id 加参数配对，参数不同的数不能放在一起比。
 * 速度要同时越过相对幅度和绝对噪声才算变慢；质量只要变差就算。
 */
export function compare(now, base, { margin = 0.3 } = {}) {
  const old = new Map(base.results.map((r) => [keyOf(r), r]))
  const rows = now.results.map((r) => {
    const was = old.get(keyOf(r))
    if (!was) return { r, was: null, delta: 0, state: 'new' }
    const a = mainValue(was)
    const b = mainValue(r)
    const worse = r.better === 'lower' ? b - a : a - b
    const bad = r.kind === 'quality' ? worse > 0 : worse > Math.abs(a) * margin && worse > (NOISE[r.unit] ?? 0)
    return { r, was, delta: a ? (b - a) / Math.abs(a) : 0, state: bad ? 'worse' : 'ok' }
  })
  const envDiff = ['runtime', 'cpu', 'cores', 'os'].filter((k) => now.env[k] !== base.env[k])
  const ran = new Set(now.results.map((r) => r.id))
  const gone = [...new Set(base.results.map((r) => r.id))].filter((id) => !ran.has(id))
  return { rows, gone, envDiff }
}

/** 中文占两格，对齐时要按显示宽度算。 */
const wide = (s) => [...String(s)].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e7f ? 2 : 1), 0)
const pad = (s, n) => String(s) + ' '.repeat(Math.max(0, n - wide(s)))
const padL = (s, n) => ' '.repeat(Math.max(0, n - wide(s))) + String(s)

export function table(head, rows) {
  const widths = head.map((h, i) => Math.max(wide(h), ...rows.map((r) => wide(r[i]))))
  const line = (r) => r.map((c, i) => (i < 3 ? pad(c, widths[i]) : padL(c, widths[i]))).join('  ').trimEnd()
  return [line(head), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(line)].join('\n')
}

const paramText = (p) => Object.entries(p).map(([k, v]) => `${k}=${v}`).join(' ')

/**
 * 速度和质量分两张表：前一张看慢没慢，后一张看对不对。
 * @param {any[]} results @param {ReturnType<typeof compare> | null} [diff]
 */
export function render(results, diff = null) {
  const was = new Map((diff?.rows ?? []).map((d) => [d.r, d]))
  const change = (r) => {
    const d = was.get(r)
    if (!d) return ''
    if (d.state === 'new') return '基线里没有'
    const pct = `${d.delta >= 0 ? '+' : ''}${(d.delta * 100).toFixed(0)}%`
    return `${mainValue(d.was)} → ${pct}${d.state === 'worse' ? ' 变差' : ''}`
  }
  const tail = (r) => (diff ? [change(r)] : [])
  const head = (...h) => [...h, ...(diff ? ['对比基线'] : [])]
  const speeds = results.filter((r) => r.kind === 'speed')
  const goods = results.filter((r) => r.kind === 'quality')
  const out = []
  if (speeds.length) {
    out.push('速度和大小（都是越小越好）', table(head('id', '量的是什么', '参数', '次数', 'p50', 'p95', 'min', '单位'), speeds.map((r) => [
      r.id, r.title, paramText(r.params), r.n, mainValue(r), r.p95 ?? '', r.min ?? '', r.unit, ...tail(r)])))
  }
  if (goods.length) {
    out.push('', '对不对', table(head('id', '量的是什么', '参数', '题数', '结果', '底线', '单位'), goods.map((r) => [
      r.id, r.title, paramText(r.params), r.n, r.value, r.floor === undefined ? '' : `${r.better === 'higher' ? '≥' : '≤'} ${r.floor}`, r.unit, ...tail(r)])))
  }
  return out.join('\n')
}
