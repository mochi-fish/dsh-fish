#!/usr/bin/env node
/**
 * 跑分：她每一轮多等多久、翻旧事准不准、启动和面板慢不慢、备份丢不丢东西。
 *
 *   node tools/bench.mjs                      # 默认，一两分钟
 *   node tools/bench.mjs --smoke              # 几秒，只看每一项跑不跑得起来
 *   node tools/bench.mjs --full               # 再加一档大账本
 *   node tools/bench.mjs --only archive       # 只跑 id 以它开头的
 *   node tools/bench.mjs --json out.json      # 存结果
 *   node tools/bench.mjs --compare old.json   # 和以前比；质量变差时退出码 1（加 --strict-speed 则变慢也算）
 *   node tools/bench.mjs --write-baseline     # 写 tools/bench/baseline.json
 *
 * 每一项是什么意思、量不到什么，见 tools/bench/README.md。
 */
import { fork } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, loadavg, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { compare, envelope, problems, render, underFloor } from './bench/lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const BASELINE = join(HERE, 'bench', 'baseline.json')

/** 一块对应 tools/bench/cases/ 里的一个文件，也是结果 id 的前半截。 */
const AREAS = ['turn', 'prompt', 'recall', 'archive', 'start', 'mem', 'panel', 'backup']

/** 账本条数和档案轮数。daily 是用了几个月的量级，large 是再用几年。 */
const DAILY = { events: 4000, frames: 20000 }
const LARGE = { events: 20000, frames: 50000 }
const SCALES = { smoke: [{ events: 300, frames: 150 }], default: [DAILY], full: [DAILY, LARGE] }

function fail(why) {
  console.error(why)
  process.exit(2)
}

function options() {
  try {
    const { values } = parseArgs({
      options: {
        json: { type: 'string' }, compare: { type: 'string' }, only: { type: 'string', default: '' },
        smoke: { type: 'boolean' }, full: { type: 'boolean' }, 'write-baseline': { type: 'boolean' }, 'strict-speed': { type: 'boolean' },
      },
    })
    return values
  } catch (err) { return fail(`${err.message}\n怎么用见 tools/bench/README.md`) }
}

/** 子进程的环境：HOME、数据目录、临时目录全指到这次新建的目录里；外面设的 DSH_*、代理和 Node 选项一个不带。 */
function sandbox(home) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(DSH_|FISH_|XDG_|NODE_)|_PROXY$/i.test(k)))
  return {
    ...env,
    HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    TMPDIR: home, TEMP: home, TMP: home,
    DSH_HOME: join(home, '.dsh'), DSH_FISH_HOME: join(home, '.dsh-fish'), DSH_FISH_HOMES: join(home, 'homes.json'),
    TZ: 'Asia/Shanghai',
  }
}

/** 还在跑的子进程：中途按 Ctrl+C 时要一起收掉，不然它会接着往删掉的目录里写。 */
const running = new Set()

/** @returns {Promise<any[]>} */
function runArea(area, scale, home) {
  return new Promise((ok, no) => {
    const child = fork(join(HERE, 'bench', 'worker.mjs'), [area, JSON.stringify(scale)], {
      env: sandbox(home), execArgv: ['--expose-gc', '--disable-warning=ExperimentalWarning'],
      // 标准输出留给结果表；插件自己打的东西都走标准错误。
      stdio: ['ignore', 2, 2, 'ipc'],
    })
    running.add(child)
    let results = null
    child.on('message', (m) => { results = m })
    child.on('error', no)
    child.on('exit', (code) => {
      running.delete(child)
      if (results && code === 0) ok(results)
      else no(new Error(`${area} 没跑完（退出码 ${code}）`))
    })
  })
}

const opts = options()
if (opts.smoke && opts.full) fail('--smoke 和 --full 只能选一个')
if (opts['write-baseline'] && (opts.smoke || opts.only)) fail('基线要完整跑一遍，不能和 --smoke、--only 一起用')
const mode = opts.smoke ? 'smoke' : opts.full ? 'full' : 'default'
const areas = AREAS.filter((a) => a.startsWith(opts.only) || opts.only.startsWith(`${a}.`))
if (!areas.length) fail(`没有 id 以「${opts.only}」开头的项目。可选：${AREAS.join('、')}`)
/** 要读的、要写的先看一眼：别白跑几分钟才发现不行。 */
function readBase(file) {
  try {
    const got = JSON.parse(readFileSync(resolve(file), 'utf8'))
    const bad = problems(got)
    return bad.length ? fail(`${file} 不是一份能比的结果：\n  ${bad.join('\n  ')}`) : got
  } catch (err) { return fail(`${file} 读不出来：${err.message}`) }
}
const base = opts.compare ? readBase(opts.compare) : null
if (opts.json && !existsSync(dirname(resolve(opts.json)))) fail(`存不进 ${opts.json}：没有这个文件夹`)
/** 开跑前就有别的程序占着一半以上的核，时间会成倍地虚高。（Windows 上这个数恒为 0，看不出来。） */
const busy = loadavg()[0] > cpus().length / 2

const temp = mkdtempSync(join(tmpdir(), 'fish-bench-'))
process.on('exit', () => {
  for (const child of running) child.kill('SIGKILL')
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(130))

const broken = []
const jobs = SCALES[mode].flatMap((scale, i) => areas.map((area) => async () => {
  const started = Date.now()
  const home = join(temp, `${area}-${i}`)
  mkdirSync(home)
  let rows = []
  try {
    rows = await runArea(area, { ...scale, mode, once: i === 0 }, home)
  } catch (err) {
    broken.push(err.message)
  }
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  console.error(`${area}（${scale.events} 条事件、${scale.frames} 轮档案）${((Date.now() - started) / 1000).toFixed(1)} 秒`)
  return rows
}))
// 正经量的时候一块一块来，互相不抢 CPU；smoke 不看时间，一起跑省得等。
const groups = []
if (mode === 'smoke') groups.push(...await Promise.all(jobs.map((job) => job())))
else for (const job of jobs) groups.push(await job())
const results = groups.flat()

const report = envelope({ repo: 'dsh-fish', cwd: join(HERE, '..'), mode, results: results.filter((r) => r.id.startsWith(opts.only)) })
const diff = base ? compare(report, base) : null
console.log(render(report.results, diff))
for (const why of [...broken, ...(broken.length ? [] : problems(report))]) console.error(`\n出错：${why}`)

const low = report.results.filter(underFloor)
for (const r of low) console.log(`\n没过底线：${r.id} 是 ${r.value}${r.unit}，底线 ${r.floor}${r.unit}`)
if (busy && mode !== 'smoke') console.log('\n注意：开跑前这台机器就在忙别的，时间会虚高，只能参考。等它闲下来再量。')
let slower = false
let worse = low.length > 0
let matched = true
if (diff) {
  matched = diff.rows.some((d) => d.was)
  const bad = (kind) => diff.rows.filter((d) => d.state === 'worse' && d.r.kind === kind).map((d) => d.r.id)
  const gone = diff.gone.filter((id) => id.startsWith(opts.only))
  if (diff.envDiff.length) console.log(`\n注意：和基线不是同一个环境（${diff.envDiff.map((k) => `${k}：${base.env[k]} → ${report.env[k]}`).join('；')}），速度只能参考。`)
  if (gone.length) console.log(`\n基线里有、这次没跑：${gone.join('、')}`)
  if (bad('speed').length) console.log(`\n变慢或变大：${bad('speed').join('、')}`)
  if (bad('quality').length) console.log(`\n质量变差：${bad('quality').join('、')}`)
  if (broken.length) console.log('\n有没跑完的，对比不完整。')
  else if (!matched) console.log('\n一项都比不了：id 和参数没有对得上的。两次要用同一档（默认、--smoke 或 --full）。')
  else if (!bad('speed').length && !bad('quality').length) console.log('\n和基线比，没有变差的项。')
  worse ||= bad('quality').length > 0
  slower = bad('speed').length > 0 && !diff.envDiff.length
}
if (opts.json) writeFileSync(resolve(opts.json), JSON.stringify(report, null, 2) + '\n')
if (broken.length || problems(report).length || !matched) process.exitCode = 2
else if (worse || (slower && opts['strict-speed'])) process.exitCode = 1
if (opts['write-baseline']) {
  if (process.exitCode) console.log('\n有没过的项，基线没有写。')
  else {
    writeFileSync(BASELINE, JSON.stringify(report, null, 2) + '\n')
    console.log(`\n基线写好了：${BASELINE}`)
  }
}
