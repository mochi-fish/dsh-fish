/**
 * 说一句话，插件自己多花多少时间。模型不在里面（假宿主立刻回话），量到的全是插件的。
 */
import { apply } from '../../../lib/index.js'
import { lastMidnight, makeFrames, makeLedger, rng, textMaker, writeHome } from '../data.mjs'
import { makeHost } from '../host.mjs'
import { sample, speed } from '../lib.mjs'

/** 铺好家、起好插件。跑分里凡是要「一条活着的鱼」的都从这儿进。 */
export async function wakeFish(root, { events, frames, metaShare, config }) {
  const end = lastMidnight()
  await writeHome(root, { ledger: makeLedger({ events, end, metaShare }), frames: frames ? makeFrames({ frames, end }) : null, end, config })
  const host = makeHost()
  const { dispose } = apply(host.ctx, { root })
  await host.booted
  return Object.assign(host, { dispose })
}

export default async function run({ events, frames, reps, home, once }) {
  const words = textMaker(rng(5))
  const params = { events, frames }
  const host = await wakeFish(await home(), { events, frames })
  const chat = (fish) => fish.turn(words.sentence(), words.para(3))
  // 头几轮要读配置、建身份文档，那是启动的账，不算在每轮里。
  for (let i = 0; i < reps(5); i++) await chat(host)

  const turns = []
  for (let i = 0; i < reps(60); i++) turns.push(await chat(host))

  const commit = (h) => async () => {
    const r = await h.call('growth_commit', { type: 'utterance', topic: '修东西', text: words.sentence() })
    if (r?.ok === false) throw new Error(`growth_commit 没记下：${JSON.stringify(r).slice(0, 200)}`)
  }
  const commits = await sample(reps(12), commit(host), () => chat(host))

  // 桥（聊天软件、直播、游戏）投来的话走 /say，落在给这个渠道单开的一间房里。
  const web = await host.serve()
  const say = async () => {
    const r = JSON.parse((await web.post('/dsh-fish/say', { text: words.sentence(), scene: 'private', channel: 'bench:1', room: 'channel', title: '跑分' })).body)
    if (!r.said?.length) throw new Error(`/say 没等到回话：${JSON.stringify(r).slice(0, 200)}`)
  }
  for (let i = 0; i < 2; i++) await say()
  // 等上一轮结完账再开口：人不会在那几十毫秒里接着说。
  const says = await sample(reps(20), say, host.idle)
  await web.close()
  await host.dispose()

  const results = [
    speed('turn.before', '她开口前多等的时间（装提示词、想起旧事）', turns.map((t) => t.before), params),
    speed('turn.settle', '她说完后记账的时间（写账本、写档案）', turns.map((t) => t.settle), params),
    speed('turn.commit', '她记下一句判断（重算她是谁）', commits, params),
    speed('turn.say', '从桥投一句话到拿到回话，插件占的时间', says, params),
  ]
  if (once) {
    // 八成都是她自己的判断：重算她是谁的开销跟着判断数走，而且涨得比判断数快，
    // 所以只在日常那么大的账本上量，大账本上一次就要十几秒。
    const dense = await wakeFish(await home(), { events, metaShare: 0.2 })
    results.push(speed('turn.commit-dense', '同上，账本里八成都是判断时', await sample(reps(5), commit(dense), () => chat(dense)), { events, meta: '20%' }))
  }
  return results
}
