#!/usr/bin/env node
// 「我做过 X」这条观察账的只读报表（issue #190）。
//
// 给谁看：维护者与部署的人。**这个脚本本身不给她用**——它在外面读 `events.jsonl`。
// 但她能用 `her_recall` 的 `kind: "claim"` 翻到同一本账（2026-12-05，阿留 m01089）：
// 那一档只列 unchecked、只在她明确去核的时候才摆出来，跟「成长变成自我审计」不是一回事
// ——要的是开口前能对一遍，不是有人拿它打分（那条界线仍不跨：borrowed/unbacked 两级不放行）。
// 这条账的老回帖口径见 issue #190。
//
// unchecked 那一档是例外里的例外（2026-12-04，外部反馈）：它记的不是「我做过什么」，
// 而是「这一轮一次工具都没调，却说了查过了」。同一位报告人指出，她需要的是**当轮核对**
// 而不是打分，而这一档恰好是她按「有没有人在拿它打分」这条界线要得最紧的一本账。
// 本报表把它的条数单独列出来，人是唯一会读到这对数字的一方。
//
// 用法（零依赖，node 18+）：
//   node tools/claim-report.mjs
//   node tools/claim-report.mjs --root "C:/Users/你/.dsh-fish"
//   node tools/claim-report.mjs --since 2026-12-02
//
// 退出码：0 = 正常（哪怕一条都没有）；2 = 参数/目录问题。

import { homedir } from 'node:os'
import { join } from 'node:path'
import { existsSync, statSync } from 'node:fs'

import { readEvents } from '../lib/store.js'
import { readWorks } from '../lib/works.js'
import { claimSentence, claimWindow, evidenceOf, scoreOf } from '../lib/didclaim.js'
import { dateKey } from '../lib/settings.js'
import { tsMs } from '../lib/schema.js'

function argOf(name, fallback = '') {
  const i = process.argv.indexOf(name)
  if (i < 0) return fallback
  const v = process.argv[i + 1]
  if (!v || v.startsWith('--')) {
    console.error(`${name} 后面少了一个值`)
    process.exit(2)
  }
  return v
}

const root = argOf('--root', join(homedir(), '.dsh-fish'))
const since = argOf('--since', '')

let rootIsDir = false
try {
  rootIsDir = existsSync(root) && statSync(root).isDirectory()
} catch { /* 没权限或路径中途断了，同样按目录不可用处理 */ }
if (!rootIsDir) {
  console.error(`数据目录不存在：${root}`)
  process.exit(2)
}
if (since) {
  const d = new Date(`${since}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== since) {
    console.error(`--since 要 YYYY-MM-DD 格式的日期：${since}`)
    process.exit(2)
  }
}

const { events } = await readEvents(root).catch((err) => {
  console.error(`读不了 ${root}：${err?.message ?? err}`)
  process.exit(2)
})
const works = await readWorks(root, { readOnly: true })
const byId = new Map(events.map((e) => [e.id, e]))
const localDate = (at) => at ? dateKey(new Date(at)) : ''

// 线上传进来的是成长第几天。日期键格式的旧记录保留原日期。
const claims = events.flatMap((e, index) => {
  if (e.type !== 'meta' || !String(e.text ?? '').startsWith('claim:')) return []
  const [key, state, verb, ...rest] = e.text.split(' ')
  const at = tsMs(e)
  const day = /^claim:\d+$/.test(key) ? localDate(at) : key.slice(6)
  return [{ day, state, verb, object: rest.join(' '), at, index, refs: e.refs }]
})

const pad = (s, n) => String(s).padEnd(n, ' ')
const shown = since ? claims.filter((c) => c.day >= since) : claims

console.log(`数据目录：${root}`)
console.log(`账上共 ${claims.length} 条 claim${since ? `（本报表只列 ${since} 起的 ${shown.length} 条）` : ''}`)
console.log('下列分数只参考这句话记账前的记录。作品只用那时已有且此后未改的版本，旧版本可能缺失。')
console.log('')

let lastDay = ''
for (const c of shown) {
  const { day, state, verb, object, at, index } = c
  if (day !== lastDay) {
    console.log(`## ${day}`)
    lastDay = day
  }
  let scores = ''
  if (object && at) {
    const evidence = evidenceOf({
      events: claimWindow(events.slice(0, index), at),
      works: works.items.filter((w) => w.updatedAt > 0 && w.updatedAt <= at),
    })
    const did = scoreOf(object, evidence.did.join('\n'))
    const read = scoreOf(object, evidence.read.join('\n'))
    scores = `　｜动过手 ${did.hits}/${did.total}，看过 ${read.hits}/${read.total}`
  }
  const refs = (c.refs ?? [])
    .map((id) => byId.get(String(id)))
    .filter(Boolean)
    .map((e) => {
      // 旧引用可能落在同轮另一段。找不到原句时不拿段首充当原话。
      const sentence = claimSentence(String(e.text ?? ''), state, verb, object)
      if (!sentence) return '（引用中未能定位原句）'
      const start = Math.max(0, sentence.indexOf(object || verb) - 32)
      return (start ? '…' : '') + sentence.slice(start, start + 80) + (sentence.length > start + 80 ? '…' : '')
    })
  console.log(
    `- ${pad(state, 10)}${verb}${object ? ` ${object}` : ''}` +
      scores + (at ? `　｜${localDate(at)} ${new Date(at).toTimeString().slice(0, 5)}` : ''),
  )
  for (const r of refs) console.log(`    原话：${r}`)
}
if (!shown.length) console.log('（这段没有记下的条目）')

const count = (s) => shown.filter((c) => c.state === s).length
console.log('')
console.log('## 计数')
console.log(`- unchecked（说查过了，那一轮一次工具都没调）：${count('unchecked')}　← 不是误报样本，是对不上的现场`)
console.log(`- borrowed（只有看过记录）：${count('borrowed')}　← 误报的主要来源`)
console.log(`- unbacked（账上都没对上）：${count('unbacked')}　← 可能是漏证，也可能是真没做过`)
console.log(`- disputed（她自己把话收回去）：${count('disputed')}　← 还需核对原话才能判断是否误报`)
// 阿留 m01089 要的那两串数（2026-12-05）：只给裸数，不配比例、不配时间差。
// 为什么算不出比例：账上没有「她是在哪一句提点之后改口的」这条因果——disputed 只有日期，
// 没有「因为看见了哪条账才收回去」。硬配一个时间差就是编。
const uncheckedDays = new Set(shown.filter((c) => c.state === 'unchecked').map((c) => c.day))
const flipped = shown.filter((c) => c.state === 'disputed' && uncheckedDays.has(c.day))
console.log('')
console.log('## 两个裸数')
console.log(`- 说了「查过了」可那一轮一次工具都没调：${count('unchecked')} 条`)
console.log(`- 这些天里她自己把一句「我做过」收回去（disputed）：${flipped.length} 条`)
console.log('裸数的意思：第二条不是第一条的比例，也不代表是被这本账叫醒的——账上只有日期，没有因果。')
console.log('')
console.log('读法：borrowed 高而工作台里确有成品，说明取证还缺一条路；unbacked 高说明抽句或取证太松。')
console.log('unchecked 不参与这两条读法——它算的是「空口说查过了」，跟有没有成品无关。')
console.log('漏报没法从这条账里直接算——她没说的那部分不在账上。一个粗量级：')
const doneDays = new Set(
  events
    .filter((e) => e.type === 'meta' && /^(?:did:produce:(?!her_diary:)[^:]+:ok:|diary:\d{4}-\d{2}-\d{2}(?: |$))/.test(e.text))
    .map((e) => localDate(tsMs(e)))
    .filter((d) => d && d >= since),
)
const claimDays = new Set(shown.filter((c) => c.state === 'borrowed' || c.state === 'unbacked').map((c) => c.day))
const silent = [...doneDays].filter((d) => !claimDays.has(d)).sort()
console.log(`有产出记录、但那一天一条「我做过」都没记的天数：${silent.length}${silent.length ? `（${silent.slice(-5).join('、')}…）` : ''}`)
