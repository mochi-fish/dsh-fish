/**
 * 每轮都要发给模型的那段系统提示词：有多长，隔一会儿再聊还是不是原来那段。
 *
 * 它排在整段对话的最前面，变一个字，后面所有内容的提示词缓存就全作废，那一轮又慢又贵。
 */
import { mock } from 'node:test'
import { DAY, rng, textMaker } from '../data.mjs'
import { quality, size } from '../lib.mjs'
import { wakeFish } from './turn.mjs'

const STEP = 20 * 60_000

export default async function run({ events, reps, home }) {
  // 时钟拨到昨天上午十点，从那儿一轮一轮往后走，几点跑分结果都一样。
  // 只能往过去拨：文件锁拿现在的时间减文件时间来判断锁是不是陈的，拨到将来会把新锁当旧锁。
  const start = new Date(Date.now() - DAY).setHours(10, 0, 0, 0)
  mock.timers.enable({ apis: ['Date'], now: start })
  const words = textMaker(rng(6))
  const host = await wakeFish(await home(), { events, frames: 0 })
  const turns = reps(25)
  const seen = []
  for (let i = 0; i < turns; i++) {
    mock.timers.setTime(start + (i + 1) * STEP)
    seen.push((await host.turn(words.sentence(), words.para(3))).system)
  }
  mock.timers.reset()
  const same = seen.slice(1).filter((s, i) => s === seen[i]).length
  const params = { events }
  return [
    size('prompt.size', '每轮发给模型的系统提示词', '字', seen[turns - 1].length, params),
    // 底线留一成：过了某个整点该换的一句换掉是正常的，每轮都换就是把会跳的字写进去了。
    quality('prompt.stable', '隔二十分钟聊一句、她没记新东西，系统提示词没变的轮数', (same / (turns - 1)) * 100, { n: turns - 1, floor: 90, params }),
  ]
}
