/**
 * 她翻旧事（her_recall）和翻日记（her_diary）：要等多久，翻到的对不对。
 *
 * 考卷和判分都用现成的 tools/recall-bench.mjs，这里只多做一件事：把题目埋进几千条
 * 不相干的事件里再考一遍，看账本变大以后还找不找得到。
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeLedger, rng, textMaker } from '../data.mjs'
import { quality, sample, speed } from '../lib.mjs'
import { wakeFish } from './turn.mjs'

const TOOLS = fileURLToPath(new URL('../../', import.meta.url))

// 一个词、两个词、一句话、只有时间、账本里根本没有的事，各来一种。
const ASKS = ['旧收音机', '豆浆机 螺丝', '我把磨豆器收进抽屉了', '最近', '潜水证考试']

/** 跑一份考卷，返回「全对的题」和「排名分」两项。 */
function exam(id, title, file, params = {}) {
  const out = JSON.parse(execFileSync(process.execPath, [join(TOOLS, 'recall-bench.mjs'), '--cases', file, '--json'], { encoding: 'utf8', maxBuffer: 1 << 28 }))
  const right = out.results.filter((r) => r.passedRaw).length
  return [
    quality(`${id}.passed`, `${title}：答对`, (right / out.summary.total) * 100, { n: out.summary.total, params }),
    quality(`${id}.rank`, `${title}：排名（100 = 该找到的都排第一）`, out.summary.mrr * 100, { n: out.summary.positive, unit: '分', params }),
  ]
}

/** 把一份考卷的事件埋进填充事件里，写成新的考卷文件；edit 用来改题目。 */
function buried(name, events, tag = 'buried', edit = (cases) => cases) {
  const raw = JSON.parse(readFileSync(join(TOOLS, name), 'utf8'))
  const filler = makeLedger({ events, end: Date.parse(raw.now) - 3_600_000 })
  const file = join(tmpdir(), `${tag}-${events}-${name}`)
  writeFileSync(file, JSON.stringify({
    ...raw,
    events: [...filler, ...raw.events].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts)),
    // 不带关键词的题问的是「最近有什么」，填充事件一进来，正确答案就真的变了，不能再按原答案判。
    cases: edit(raw.cases.filter((c) => c.query)),
  }))
  return file
}

/**
 * 考卷里的题多半只有一两个词，可她也会拿整句话去翻。整句里那些「什么」「时候」既会让没有的事
 * 翻出一堆不相干的（issue #209），也会把有的事冲淡到一条不给，两头都在这一项里。
 * 问时间的题不改：再接一句「什么时候」，问的就不是原来那件事了。
 */
const asSentence = (cases) => cases.filter((c) => c.family !== 'time').map((c) => ({ ...c, query: `${c.query}是什么时候的事` }))

export default async function run({ events, reps, home, once }) {
  const words = textMaker(rng(7))
  const params = { events }
  const host = await wakeFish(await home(), { events, frames: 0 })
  // 每翻一次之前先聊一句：账本变了，上一次留下的缓存就用不上，和真的用起来一样。
  const chat = () => host.turn(words.sentence(), words.para(3))
  await chat()
  // 认错会话、读不到账本时，工具也会很快回一句「没找到」；不先看一眼，就会被当成「变快了」。
  const first = await host.call('her_recall', { query: ASKS[0] })
  if (!first.found) throw new Error(`账本里应该有「${ASKS[0]}」：${first.text}`)
  const recalls = await sample(reps(8) * ASKS.length, (i) => host.call('her_recall', { query: ASKS[i % ASKS.length] }), chat)
  const diaries = await sample(reps(20), async () => {
    const r = await host.call('her_diary', { keyword: words.thing() })
    if (!r.found) throw new Error(`日记里应该有这个词：${r.text}`)
  }, chat)

  return [
    speed('recall.search', '她翻一次旧事（刚聊过一句）', recalls, params),
    speed('recall.diary', '她按词翻九十篇日记（刚聊过一句）', diaries, { ...params, diaries: 90 }),
    ...(once ? [
      ...exam('recall.exam-100', '百题卷', join(TOOLS, 'recall-cases-100.json')),
      ...exam('recall.exam-user', '真实用法卷', join(TOOLS, 'recall-cases-user.json')),
    ] : []),
    ...exam('recall.buried-32', '三十二题卷，混进不相干的事件', buried('recall-cases.json', events), params),
    exam('recall.sentence', '三十二题卷，换成整句问（……是什么时候的事）', buried('recall-cases.json', events, 'sentence', asSentence), params)[0],
    ...exam('recall.buried-user', '真实用法卷，混进不相干的事件', buried('recall-cases-user.json', events), params),
  ]
}
