/**
 * owner-name.test.mjs —— 称呼的两条修补（2026-11-30，用户 m01825 拍板的 A+B）
 *
 * 外部那台机器：导入人设时把**她的名字**填进了「她管那个人叫什么」那一栏，
 * `import-name:林汐` 当场被当成高置信称呼，身份文档从此每轮都写
 * 「你管他叫「林汐」」，她照着把对方喊成自己。而他能做的只有一句「以后叫我俊儇」，
 * 那句话原来一个字都不算数（认称呼只读她的话）。
 *
 * A：导入带来的名字只是一次猜——只在这局还没有称呼时采用，而且只算低置信。
 * B：他本人在会话里定的称呼（`owner-name:`）压过它；但这条路要等**她**第一次
 *    正式给他起过名才开——起名这件事本身留给她，他只能在之后改口。
 *    2026-12-02 起只认私聊/书房（群聊、外客、群消息转述都不算），旧标记
 *    `name-set:` 显式忽略（那两天里可能把群友的自我介绍写成了他的称呼）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { appendEvent, readEvents } from '../lib/store.js'
import { noteOwnerRename } from '../lib/turns.js'
import { deriveSelf, pickNameHit, pickOwnerRename, pickNameWithdraw, NAME_SET_PREFIX, NAME_CLEAR_PREFIX, LEGACY_NAME_SET_PREFIX, IMPORT_NAME_PREFIX } from '../lib/derive.js'
import { personaLine } from '../lib/persona.js'

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-owner-name-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

const meta = (root, text) => appendEvent({ type: 'meta', text }, { day: 1, stage: 1, source: 'system' }, root)
const said = (root, text) => appendEvent({ type: 'utterance', text }, { day: 1, stage: 1, source: 'tool' }, root)
const model = async (root) => deriveSelf((await readEvents(root)).events)

test('他本人的第一人称说法认得出来：叫我 X / 我叫 X', () => {
  const yes = [
    ['以后叫我俊儇。', '俊儇'],
    ['叫我阿辰就行', '阿辰'],
    ['你以后就叫我老张吧', '老张'],
    ['以后叫我「阿辰」', '阿辰'],
    ['我叫俊儇', '俊儇'],
    ['我的名字是俊儇', '俊儇'],
    ['我名字是俊儇', '俊儇'],
  ]
  for (const [text, want] of yes) {
    assert.equal(pickOwnerRename(text)?.name ?? null, want, text)
  }
  // 否定、转述别人的要求、祈使句、复述别人的话，都不是他在给自己定名
  const no = [
    '以后别叫我老大',
    '他让我叫你阿辰',
    '以后叫我起床',
    '他没说以后叫我什么',
    '把变量改叫 total',
    '我说「以后叫我阿辰」的是别人',
    // 2026-12-07（用户 m03082 转来的外部报告）：「我是 X」是自我介绍，不是起名。
    // 原来「我是咖啡因敏感体质」会被写成 owner-name:咖啡因敏感体质，而且改不回来。
    '我是咖啡因敏感体质',
    '我也是咖啡因敏感体质',
    '我是程序员',
    '我是老张',
  ]
  for (const text of no) {
    assert.equal(pickOwnerRename(text), null, text)
  }
})

test('A：导入带来的名字只在这局还没有称呼时采用', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await meta(root, `${IMPORT_NAME_PREFIX}林汐`)
    const m = await model(root)
    assert.equal(m.name, '林汐', '还没有称呼：旧档照样读得出导入名')
    assert.equal(m.namedByHer, false, '导入的名字不是她起的名')
  })
})

test('A：导入带来的名字不会盖掉她已经定好的称呼', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await said(root, '以后叫你「阿辰」。')
    await meta(root, `${IMPORT_NAME_PREFIX}林汐`)
    const m = await model(root)
    assert.equal(m.name, '阿辰', '她先定了名，后来那条导入名不该再改它')
    assert.equal(m.namedByHer, true)
  })
})

test('A：导入名是低置信的，她自己叫出一个名字就能改掉', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await meta(root, `${IMPORT_NAME_PREFIX}林汐`)
    await said(root, '以后叫你「阿辰」。')
    const m = await model(root)
    assert.equal(m.name, '阿辰')
    assert.equal(m.namedByHer, true)
  })
})

test('B：他本人定的称呼压过导入名，也压过她后来认的名字', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await meta(root, `${IMPORT_NAME_PREFIX}林汐`)
    await said(root, '以后叫你「阿辰」。')
    await meta(root, `${NAME_SET_PREFIX}俊儇`)
    await said(root, '以后叫你「小月」。')
    const m = await model(root)
    assert.equal(m.name, '俊儇', '他说过一次，以他为准')
    assert.equal(m.namedByHer, true, '她起过名这件事仍然算数（通道已经开过了）')
  })
})

test('B：只有她正式起过名才落 owner-name（这条由 turns 那边判断，这里钉住依据）', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await meta(root, `${IMPORT_NAME_PREFIX}林汐`)
    // 她的低置信猜测不算正式起名
    await said(root, '我叫他起来。')
    assert.equal((await model(root)).namedByHer, false)
    await said(root, '以后叫你「阿辰」。')
    assert.equal((await model(root)).namedByHer, true)
  })
})

test('上一版写下的 name-set: 不再生效（群里别人的话当时被当成了他改口）', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await said(root, '以后叫你「阿辰」。')
    // 2026-12-02 之前，群友一句「喊我汐就好」也可能写成这条；新版本不认它
    await meta(root, 'name-set:汐')
    await meta(root, `${LEGACY_NAME_SET_PREFIX}没看过三国`)
    const m = await model(root)
    assert.equal(m.name, '阿辰', '旧标记不再压过她定好的称呼')
    assert.equal(m.namedByHer, true)
  })
})

test('日常句不会截出假名字（2026-12-02 全面排查）', () => {
  // 这两类句子原来会被当成「他在给自己定名」：一个截出「车」，一个截出「说真的」
  for (const s of ['我叫车了', '我叫了个外卖。', '我是说真的。', '我是认真的', '我是不是该睡了', '我叫你去吃饭。']) {
    assert.equal(pickOwnerRename(s), null, `不该从「${s}」里认出一个称呼`)
  }
  // 单字只认「叫我 X」——「叫我陈」可以，「我是陈」不认（「我叫车了」那种句子太多）
  assert.equal(pickOwnerRename('叫我陈')?.name, '陈')
  assert.equal(pickOwnerRename('我是陈'), null)
})

test('前一个「叫我 X」被否定挡掉时，接着看后一个（2026-12-02 全面排查）', () => {
  assert.equal(pickOwnerRename('以后别叫我老张，叫我阿辰')?.name, '阿辰')
  assert.equal(pickOwnerRename('以后别叫我老张')?.name, undefined)
})


test('虚词不是称呼：因为 / 所以 / 但是 一律不认（2026-12-02 外部报告）', () => {
  // 1.1.6 的一局把「因为」记成了他的称呼，身份文档每天写「你管他叫「因为」」。
  // 逐字判据挡不住这两个字，改成整词否决。她的话和他本人的话两条路都要挡住。
  for (const s of [
    '你管他叫因为。',
    '我管他叫因为',
    '以后叫你因为。',
    '我叫他所以。',
    '叫他但是',
    '我叫他所以然',
    '叫他伯母',
  ]) {
    assert.equal(pickNameHit(s, '他'), null, `不该从「${s}」里认出一个称呼`)
  }
  for (const s of ['叫我因为', '我叫因为', '以后叫我所以']) {
    assert.equal(pickOwnerRename(s), null, `「${s}」也不是改口`)
  }
  // 正常的称呼照旧
  assert.equal(pickNameHit('以后叫你阿辰。', '他')?.name, '阿辰')
  assert.equal(pickNameHit('我叫他老张', '他')?.name, '老张')
  assert.equal(pickOwnerRename('以后叫我俊儇。')?.name, '俊儇')
})

test('名字被写成「因为」的那一局：升级后不再按那个词叫她（2026-12-02）', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await meta(root, 'name-set:因为')
    let m = await model(root)
    assert.equal(m.name ?? null, null, '旧标记本身不生效')
    // 她自己那句话里的真名会被认出来（低置信，但这一局本来就没有别的名字）
    await said(root, '今天下午叫你吸溜，叫了好几回，那才是真的。')
    m = await model(root)
    assert.equal(m.name, '吸溜')
  })
})

// issue #234（2026-12-11，作者 mxc881031）：她撤称呼。
test('issue #234：撤称呼只认窄句式，日常句不误伤', () => {
  for (const s of ['这个名字我撤了。', '把称呼收回吧', '以后不叫你了', '名字先待定']) {
    assert.equal(pickNameWithdraw(s), true, `「${s}」应该被认成撤回`)
  }
  for (const s of ['以后不叫外卖了', '他说把名字撤了', '你叫什么名字？', '我只是随便说说']) {
    assert.equal(pickNameWithdraw(s), false, `「${s}」不该被认成撤回`)
  }
})

test('issue #234：owner-name-clear 清掉她起的名字；他锁定的名她撤不掉', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await meta(root, `${IMPORT_NAME_PREFIX}林汐`)
    assert.equal((await model(root)).name, '林汐')

    await meta(root, NAME_CLEAR_PREFIX)
    assert.equal((await model(root)).name ?? null, null, '她起的名字可以被撤掉')

    await meta(root, `${NAME_SET_PREFIX}阿辰`)
    assert.equal((await model(root)).name, '阿辰')
    await meta(root, NAME_CLEAR_PREFIX)
    assert.equal((await model(root)).name, '阿辰', '他定过的名她撤不掉')

    await meta(root, `${NAME_SET_PREFIX}俊儇`)
    assert.equal((await model(root)).name, '俊儇', '他再说一次仍然能覆盖')
  })
})

// 2026-12-12（用户 m06982）：聊天里的明确命名只留证、不改称呼；但足够让他改口。
test('m06982：聊天里明确叫过一次只点亮 namedInChat，不改称呼、不进信念', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await appendEvent(
      { type: 'utterance', text: '以后叫你「阿岸」吧。', flags: ['uncommitted'] },
      { day: 1, stage: 1, source: 'system' },
      root,
    )
    const m = await model(root)
    assert.equal(m.namedInChat, true)
    assert.equal(m.chatName, '阿岸')
    assert.equal(m.namedByHer, false, '没认领的话不算正式起名')
    assert.equal(m.name ?? null, null, '聊天行不改称呼')
    assert.equal(m.beliefs.filter((b) => b.status === 'active').length, 0, '聊天行不进信念')
    assert.match(personaLine(m, { budget: 4000 }), /你在聊天里叫.+「阿岸」/, '叫过就不该再说还没想好')
  })
})

test('m06982：群聊、外客、群消息转述都不点亮 namedInChat', async () => {
  const cases = [
    [{ scene: 'group' }, '以后叫你「阿岸」吧。'],
    [{ guest: true }, '以后叫你「阿岸」吧。'],
    [{ who: { id: 'member' } }, '以后叫你「阿岸」吧。'],
    [{}, '他在群里跟你说话了（林汐）：以后叫你「阿岸」吧。'],
  ]
  for (const [extra, text] of cases) {
    await withRoot(async (root) => {
      await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
      await appendEvent(
        { type: 'utterance', text, flags: ['uncommitted'], ...extra },
        { day: 1, stage: 1, source: 'system' },
        root,
      )
      assert.equal((await model(root)).namedInChat, false, JSON.stringify(extra))
    })
  }
})

test('m06982：她只在聊天里叫过，他就能改口；没叫过仍然挡', async () => {
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    const logs = []
    assert.equal(
      await noteOwnerRename(root, '以后叫我俊儇。', { scene: 'private' }, (m) => logs.push(m)),
      false,
      '她还没叫过，先不动',
    )
    await appendEvent(
      { type: 'utterance', text: '以后叫你「阿岸」吧。', flags: ['uncommitted'] },
      { day: 1, stage: 1, source: 'system' },
      root,
    )
    assert.equal(await noteOwnerRename(root, '以后叫我俊儇。', { scene: 'private' }), true)
    assert.equal((await model(root)).name, '俊儇')
    // 同名再改一次：不写事件，但要留一行日志
    assert.equal(await noteOwnerRename(root, '以后叫我俊儇。', { scene: 'private' }, (m) => logs.push(m)), true)
    assert.ok(logs.some((l) => l.includes('他要的称呼与当前一致（俊儇），不写事件')), logs.join('|'))
  })
})

// issue #296（2026-12-28）：称呼误抽——否定/转述句不再被认成称呼，主人转发的
// 「也可以叫我 X」自我介绍不再落成 owner-name。
test('issue #296：否定与转述句不再被认成称呼', () => {
  assert.equal(pickNameHit('我今天拒绝叫他「主人」的时候，没道歉也没改口。', '他'), null)
  assert.equal(pickNameHit('你要我叫你「主人」。我没叫。', '他'), null)
  // 转述要求即使认得出名字，也只能是低置信，盖不掉已经定下的称呼
  assert.ok(!pickNameHit('你要我叫你阿辰。', '他')?.confident)
  assert.equal(pickNameHit('我拒绝叫他阿辰。', '他'), null)
  // 她自己明确叫的照旧
  assert.deepEqual(pickNameHit('以后叫你「阿辰」。', '他'), { name: '阿辰', confident: true })
  assert.equal(pickNameHit('我叫他主人', '他')?.name, '主人')
})

test('issue #296：主人转发的「也可以叫我 X」不再落成 owner-name', async () => {
  assert.equal(pickOwnerRename('你看这个现在的状态应该是：我是鲸鲸，也可以叫我小鲸。'), null)
  assert.equal(pickOwnerRename('也可以叫我小鲸。'), null)
  assert.equal(pickOwnerRename('你可以叫我阿辰。'), null, '软介绍没有时间壳时宁可不认')
  // 明确改口照旧
  assert.equal(pickOwnerRename('以后叫我阿辰。')?.name, '阿辰')
  assert.equal(pickOwnerRename('以后也可以叫我阿辰。')?.name, '阿辰')
  assert.equal(pickOwnerRename('叫我陈')?.name, '陈')
  await withRoot(async (root) => {
    await appendEvent({ type: 'seed', text: '起点' }, { day: 1, stage: 1, source: 'system' }, root)
    await said(root, '以后叫你「阿辰」。')
    const changed = await noteOwnerRename(root, '你看这个现在的状态应该是：我是鲸鲸，也可以叫我小鲸。', { scene: 'private' })
    assert.equal(changed, false, '转述的自我介绍不该落 owner-name')
    assert.equal((await model(root)).name, '阿辰', '原来的称呼不被盖掉')
    const { events } = await readEvents(root)
    assert.equal(events.filter((e) => e.type === 'meta' && String(e.text ?? '').startsWith(NAME_SET_PREFIX)).length, 0)
    // 否定/转述句也不改称呼，聊天证词只认高置信
    await said(root, '我今天拒绝叫他「主人」的时候，没道歉也没改口。')
    await appendEvent(
      { type: 'utterance', text: '你要我叫你「主人」。我没叫。', flags: ['uncommitted'] },
      { day: 1, stage: 1, source: 'system' },
      root,
    )
    const m = await model(root)
    assert.equal(m.name, '阿辰')
    assert.equal(m.namedInChat, false)
    assert.equal(m.chatName ?? null, null)
    // 真改口仍然能写
    assert.equal(await noteOwnerRename(root, '以后叫我俊儇。', { scene: 'private' }), true)
    assert.equal((await model(root)).name, '俊儇')
  })
})

test('只在他请人改口时才算：讲经过、讲别人、问话、假设都不记（2026-12-30）', () => {
  // 原来见到「叫我 X」就认：这些话都会把称呼改掉，而且她会一直这么叫下去
  for (const s of [
    '因为你叫我早点睡，所以我躺下了',
    '停止叫我木木',
    '你昨天叫我木木，我听见了',
    '你叫我木木，我就知道你心情不错',
    '同事都叫我老周',
    '我妈一直叫我阿满',
    '她发消息说：叫我小雨',
    '帮我写一句台词：以后叫我大侠',
    '如果你叫我木木，我就答应',
    '为什么叫我木木',
    '以后叫我阿辰吗',
    '叫我阿辰？',
    '以后叫我准点下班',
    '以后睡前叫我刷牙',
    '> 以后叫我阿满',
    '请叫我雷锋',
    '我的昵称是一串数字',
    '我昵称叫啥好',
    'They call me Leo',
    'please call me back',
  ]) {
    assert.equal(pickOwnerRename(s), null, `不该从「${s}」里认出一个称呼`)
  }
})

test('请人改口的几种常见说法都认得出来（2026-12-30）', () => {
  for (const [text, want] of [
    ['能叫我阿辰吗', '阿辰'],
    ['以后管我叫阿辰', '阿辰'],
    ['从今天起请称呼我为阿辰', '阿辰'],
    ['把对我的称呼改成阿辰', '阿辰'],
    ['可以的话叫我「小太阳」好吗', '小太阳'],
    ['今天好累 叫我阿辰吧', '阿辰'],
    ['[图片:一只猫]以后叫我阿辰', '阿辰'],
    ['Call me Leo from now on', 'Leo'],
    ['叫我阿辰就好~', '阿辰'],
    ['以后叫我"小雨点"好不好？', '小雨点'],
    ['我的昵称是阿辰，叫这个就行', '阿辰'],
    ['记住，我名字叫阿辰', '阿辰'],
    // 一段话里有两处时，取后说的那个
    ['以前叫我木木，现在叫我阿辰吧', '阿辰'],
  ]) {
    assert.equal(pickOwnerRename(text)?.name ?? null, want, text)
  }
})

test('很长的话不会把判称呼那一步卡住（2026-12-30）', () => {
  // 请求词的正则里词和词会重叠，不限长度时重复几十遍就回溯不完；这里只要跑得完就算过
  assert.equal(pickOwnerRename(`${'哈'.repeat(3000)}你昨天叫我木木`), null)
  assert.equal(pickOwnerRename(`${'请你'.repeat(3000)}呀叫我木木`), null)
  assert.equal(pickOwnerRename('以后你叫我一声，'.repeat(3000)), null)
  // 处处都认得出来的也一样：每认出一处就从头数一遍引号的话，二十万字要翻十几秒
  assert.equal(pickOwnerRename('叫我阿辰。'.repeat(40000))?.name, '阿辰')
})

test('讲经过、跟别人说的话：后半句单看和请她改口一模一样，也不记（2026-12-30）', () => {
  for (const s of [
    // 主语在前一小句
    '老师走过来，叫我小陈',
    '她抱着我，叫我宝贝',
    '他记不住我名字，就叫我小胖',
    '同事觉得我老成，就叫我老陈',
    '她输了赌局，从此叫我姐姐',
    // 话是说给别人听的
    '我告诉他，以后叫我陈哥',
    '我跟新来的说了，叫我老周就行',
    '我对新来的说：以后叫我老李',
    '有个网友问我：可以叫我妹妹吗',
    '大家好，叫我阿辰就行',
    '小雨 10:21\n以后叫我小雨吧\n阿明 10:22\n好的',
    '〔引用 · 以后叫我小雨 · 编号 5〕\n在吗',
    '```\n以后叫我阿辰\n```',
    // 是不许
    '以后叫我笨蛋，后果自负',
    '以后叫我' + ' '.repeat(80) + '阿辰，后果自负',
    '我叫' + ' '.repeat(80) + '小李，他还在路上',
    '以后叫我大叔 我跟你没完',
    // 要做的事、时间
    '从明天起叫我七点半',
    '以后叫我画图',
    '以后叫我做题',
    '以后叫我锁门',
    // 玩笑
    '跑完十公里了，叫我飞毛腿',
    '请叫我锦鲤',
    // 叫的是人
    '我叫小李了，他不来',
    '我叫表弟，他没空',
    'Call me ASAP',
    'Please call me Monday',
    'Call me Leo?',
  ]) {
    assert.equal(pickOwnerRename(s), null, `不该从「${s}」里认出一个称呼`)
  }
})

test('要她改成什么就记什么：不被后面的「我叫 X」盖掉，名字不多字少字（2026-12-30）', () => {
  for (const [text, want] of [
    ['以后叫我阿辰吧。我的名字是陈辰。', '阿辰'],
    ['叫我阿辰就好。我叫陈辰，今年三十', '阿辰'],
    ['以后叫我阿辰好嘛', '阿辰'],
    ['叫我`阿辰`就行', '阿辰'],
    ['以后叫我 J.K', 'J.K'],
    ['Call me Mr. Lee', 'Mr. Lee'],
    ['以后叫我先生', '先生'],
    ['以后叫我亲爱的', '亲爱的'],
    ['以后叫我阿辰，不然我不理你', '阿辰'],
    ['别叫我陈哥了，叫我阿辰', '阿辰'],
    ['我妈叫我囡囡，你就叫我阿囡吧', '阿囡'],
    // 繁体照样认
    ['以後請叫我阿辰', '阿辰'],
    ['還是叫我小嵐吧', '小嵐'],
    ['可以叫我小嵐嗎', '小嵐'],
  ]) {
    assert.equal(pickOwnerRename(text)?.name ?? null, want, text)
  }
})

test('先报大名、再请她改口：认的是请求里那个，不拿大名顶上（2026-12-30）', () => {
  for (const [text, want] of [
    ['我叫陈建国，以后记得叫我阿国', '阿国'],
    ['我叫陈建国，以后别忘了叫我阿国', '阿国'],
    ['我叫陈建国，以后叫我阿国吧，我要睡了', '阿国'],
    // 他还提了另一个叫法，只是没认准是不是在请她：宁可不记，也别记成他多半不想要的那个
    ['我叫陈建国，朋友都叫我阿国', null],
    ['我叫陈建国，但别这么叫我', null],
    // 另一处是不许、是抱怨，不影响前面报的名字
    ['我叫阿辰，别再叫我老张了', '阿辰'],
    ['我叫阿辰，你怎么老叫我老张', '阿辰'],
    ['我叫阿辰，朋友都这么叫我', '阿辰'],
    ['我叫阿辰，记得明早叫我起床', '阿辰'],
  ]) {
    assert.equal(pickOwnerRename(text)?.name ?? null, want, text)
  }
})

test('请求说得很明白时，前后多说几句也认（2026-12-30）', () => {
  for (const s of [
    '以后记得叫我阿辰', '以后要叫我阿辰哦', '以后你得叫我阿辰', '以后只叫我阿辰', '以后必须叫我阿辰', '以后应该叫我阿辰',
    '以后全都叫我阿辰', '明天开始叫我阿辰', '记住以后叫我阿辰',
    // 前一小句整句是一声称呼：那是在喊她，不是在说别人
    '老婆，以后叫我阿辰', '姐姐，以后叫我阿辰', '不对，叫我阿辰', '错了，叫我阿辰', '来，叫我阿辰',
    // 后半句是接着聊，不是「后果自负」那种不许
    '以后叫我阿辰，我要睡了', '以后叫我阿辰吧！我会努力记住你的', '叫我阿辰吧，我会很高兴', '以后叫我阿辰，我就叫你小鱼', '以后叫我阿辰，你就记住这个',
  ]) {
    assert.equal(pickOwnerRename(s)?.name, '阿辰', s)
  }
})

test('随口提的小名、改法的要求、放狠话，都不记（2026-12-30）', () => {
  for (const s of [
    '我小名叫狗蛋，但别这么叫我',
    '我小名叫狗蛋，小时候最烦别人这么叫',
    '我本名叫陈建国',
    '帮我看看这封信：\n您好，我叫陈建国，想应聘贵公司的岗位',
    '把对我的称呼改成中文吧',
    '把我的称呼改成默认',
    '能不能叫我亲热些',
    '记得叫我面试', '别忘了叫我起床', '你要叫我木木，我就知道你心情不错',
    '以后叫我笨蛋，我就哭给你看', '以后叫我胖子，我就告你', '以后叫我胖子，你就死定了', '以后叫我大叔，你就别想吃饭', '以后叫我大叔，我记仇的',
  ]) {
    assert.equal(pickOwnerRename(s), null, `不该从「${s}」里认出一个称呼`)
  }
})
