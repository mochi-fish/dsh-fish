/**
 * 跑分工具自己有没有坏：每一项跑得起来、存出来的格式对、和基线比得出好坏。
 * 不看快慢——CI 机器的时间说明不了什么；「对不对」那几项有底线，没过就红。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compare, problems, quality, size, speed, underFloor } from '../tools/bench/lib.mjs'

const BENCH = fileURLToPath(new URL('../tools/bench.mjs', import.meta.url))
const bench = (...args) => spawnSync(process.execPath, [BENCH, ...args], { encoding: 'utf8' })

const ENV = { runtime: 'node v22', cpu: 'x', cores: 4, os: 'x' }
const report = (results, env = ENV) => ({
  schema: 'mochi-bench/1', repo: 'dsh-fish', commit: 'abc', dirty: false, date: '2026-12-29T00:00:00.000Z', env, mode: 'default', results,
})
const states = (now, base) => compare(report(now), report(base)).rows.map((d) => d.state)

test('跑分 --smoke：每一块都跑得完，格式对，对不对那几项都过底线', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-bench-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))
  const file = join(dir, 'out.json')
  const run = bench('--smoke', '--json', file)
  assert.equal(run.status, 0, run.stderr + run.stdout)
  const out = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(problems(out), [])
  assert.equal(out.mode, 'smoke')
  assert.deepEqual([...new Set(out.results.map((r) => r.id.split('.')[0]))].sort(),
    ['archive', 'backup', 'mem', 'panel', 'prompt', 'recall', 'start', 'turn'])
  assert.deepEqual(out.results.filter(underFloor).map((r) => `${r.id} ${r.value}`), [])
  assert.ok(out.results.filter((r) => r.floor !== undefined).length >= 10, '底线不该悄悄没了')
})

test('跑分 --compare：质量变差退出码 1，比不了或参数写错退出码 2', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-bench-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))
  const file = join(dir, 'base.json')
  const pretend = (events) => writeFileSync(file, JSON.stringify(report([quality('prompt.stable', '稳', 101, { n: 1, params: { events } })])))
  // 假装以前一百分以上：这次再好也算退步，正好走到退出码 1 那条路。
  pretend(300)
  const worse = bench('--smoke', '--only', 'prompt', '--compare', file)
  assert.equal(worse.status, 1, worse.stderr)
  assert.match(worse.stdout, /质量变差：prompt\.stable/)
  assert.match(worse.stdout, /不是同一个环境/)
  pretend(4000)
  const other = bench('--smoke', '--only', 'prompt', '--compare', file)
  assert.equal(other.status, 2, '一项都没对上，不能当成「没有变差」')
  assert.match(other.stdout, /一项都比不了/)
  assert.equal(bench('--compare', join(dir, 'nosuch.json')).status, 2)
  assert.equal(bench('--only', 'nosuch').status, 2)
  assert.equal(bench('--smoke', '--write-baseline').status, 2)
})

test('和基线比：速度要同时超过三成和噪声才算慢，质量一退就算', () => {
  const ms = (p50) => [speed('a.b', '快慢', [p50])]
  assert.deepEqual(states(ms(140), ms(100)), ['worse'])
  assert.deepEqual(states(ms(120), ms(100)), ['ok'], '两成以内是正常波动')
  assert.deepEqual(states(ms(9), ms(1)), ['ok'], '倍数再大也才几毫秒')
  assert.deepEqual(states([size('a.b', '大小', 'MB', 20)], [size('a.b', '大小', 'MB', 10)]), ['worse'])
  assert.deepEqual(states([quality('a.b', '对', 99, { n: 9 })], [quality('a.b', '对', 100, { n: 9 })]), ['worse'])
  const wrong = (n) => [quality('a.b', '错几道', n, { n: 9, better: 'lower' })]
  assert.deepEqual(states(wrong(1), wrong(0)), ['worse'])
  assert.deepEqual(states(wrong(0), wrong(1)), ['ok'])
})

test('和基线比：参数不同的不放在一起比，环境不同会说出来', () => {
  const small = speed('a.b', '快慢', [1], { events: 1, frames: 2 })
  const big = speed('a.b', '快慢', [100], { events: 9, frames: 2 })
  const same = speed('a.b', '快慢', [1], { frames: 2, events: 1 })
  assert.deepEqual(states([big], [small]), ['new'])
  assert.deepEqual(compare(report([big]), report([small, speed('c.d', '别的', [1])])).gone, ['a.b', 'c.d'])
  assert.deepEqual(compare(report([small]), report([big])).gone, ['a.b'], '同 id 但参数变了，旧参数那一项也算不见了')
  assert.deepEqual(states([same], [small]), ['ok'], '参数写的先后不算不同')
  assert.deepEqual(compare(report([small], { ...ENV, cpu: 'y' }), report([small])).envDiff, ['cpu'])
})

test('格式检查：缺字段、没有数、同一项出现两次都查得出来', () => {
  const good = speed('a.b', '快慢', [1, 2, 3])
  assert.deepEqual(problems(report([good])), [])
  assert.equal(problems(report([])).length, 1)
  assert.equal(problems(report([good, good])).length, 1)
  assert.equal(problems(report([{ ...good, p50: undefined }])).length, 1)
  assert.equal(problems(report([{ ...good, id: '没有点' }])).length, 1)
  assert.ok(problems({}).length > 5)
})
