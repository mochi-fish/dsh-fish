/** 打开设置页、观测台、星图、原文档案页，各要等多久。走真的 HTTP，浏览器自己画图的时间不在里面。 */
import { setTimeout as delay } from 'node:timers/promises'
import { rng, textMaker } from '../data.mjs'
import { sample, size, speed } from '../lib.mjs'
import { wakeFish } from './turn.mjs'

/** 每一页打开时浏览器会要的那几样，照 lib/client/01-tab-load.js 和 lib/webui/ui 的 index.html、app.js 抄的。 */
const PAGES = {
  settings: ['state', 'notices', 'unclaimed', 'avatar/info', 'config', 'rules', 'away', 'quality'].map((p) => `/dsh-fish/${p}`),
  archive: ['archive/usage', 'archive/rooms'].map((p) => `/dsh-fish/${p}`),
  webui: ['', 'app.css', 'demo-data.js', 'app.js', 'api/overview'].map((p) => `/dsh-fish-webui/${p}`),
  map: ['/dsh-fish-webui/map'],
}

export default async function run({ events, frames, reps, home }) {
  const words = textMaker(rng(10))
  const host = await wakeFish(await home(), { events, frames })
  const web = await host.serve()
  const open = (page) => Promise.all(PAGES[page].map((p) => web.get(p)))
  // 每次打开之前都聊过一句，不然第二次起量的全是缓存。
  const chat = () => host.turn(words.sentence(), words.para(3))
  const times = {}
  for (const page of ['archive', 'webui', 'map']) {
    await open(page)
    times[page] = await sample(reps(10), () => open(page), chat)
  }

  // 设置页回了话，「稳定」那一项还要在后台线程里算一阵。放最后量，每次都等它算完，
  // 不然下一次、下一页都是在跟上一次抢 CPU。等的这段也记下来：重启后头一次打开时，
  // 「正在量」就显示这么久；之后刚聊过一句再打开，页面先给上次的数，这是它跟上来要的时间。
  const stable = []
  const settled = async () => {
    const from = performance.now()
    while (JSON.parse((await web.get('/dsh-fish/quality')).body).stability.stale) {
      if (performance.now() - from > 120_000) throw new Error('设置页的后台计算两分钟还没完')
      await delay(100)
    }
    return performance.now() - from
  }
  await open('settings')
  await settled()
  times.settings = []
  for (let i = 0; i < reps(5); i++) {
    times.settings.push(...await sample(1, () => open('settings'), chat))
    stable.push(await settled())
  }
  const map = (await open('map'))[0].bytes / 1e6
  const params = { events, frames }
  return [
    speed('panel.settings', '打开设置页首屏（刚聊过一句）', times.settings, params),
    speed('panel.stability', '设置页打开后，「稳定」要多久才算完（刚聊过一句）', stable, params),
    speed('panel.archive', '设置页里看原文档案的占用和房间（刚聊过一句）', times.archive, params),
    speed('panel.webui', '打开观测台首屏（刚聊过一句）', times.webui, params),
    speed('panel.map', '打开星图（刚聊过一句）', times.map, params),
    size('panel.map-size', '星图那一页有多大', 'MB', map, params),
  ]
}
