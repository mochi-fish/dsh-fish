/**
 * herpeople.test.mjs —— `her_people` 这一扇窄窗（1.1.0 S3-c）
 *
 * 这一组守五件事：
 *   ① 不给名字就回一份名单；给名字就回那一个人（也能用名字里的几个字）；
 *   ② **不收路径**：`../`、绝对路径都没有入口（参数只有名字）；
 *   ③ 名单为空时说人话，**不返回空字符串**——空串她会以为「翻成功了，但是空的」；
 *   ④ 找不到那个人时，把认识的人列出来给她看；
 *   ⑤ 开关关着时，身份文档不摆别人，但自己登记过的人仍翻得到。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { registerHerPeople } from '../lib/herpeople.js'

const OWNER = { id: 'owner', name: '' }
const WANG = { id: 'bili:1001', name: '老王' }

const T1 = '2026-11-01T10:00:00.000Z'
const T2 = '2026-11-02T10:00:00.000Z'

async function tmpRoot(events = [], config = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'fish-herpeople-'))
  const lines = events.map((e) => JSON.stringify(e)).join('\n')
  await writeFile(join(dir, 'events.jsonl'), lines ? `${lines}\n` : '', 'utf8')
  await writeFile(join(dir, 'config.json'), JSON.stringify(config), 'utf8')
  return dir
}

function toolFor(root) {
  let def = null
  const ctx = { tools: { register: (d) => ((def = d), d) } }
  registerHerPeople(ctx, { root })
  return def
}

const EVENTS = [
  { id: 'ev_01AAAAAAAAAAAAAAAAAAAAAAAA', type: 'heard', ts: T1, text: '今天有点累。', who: OWNER },
  { id: 'ev_01BBBBBBBBBBBBBBBBBBBBBBBB', type: 'voice', ts: T2, text: '我一般两点才睡。', who: WANG },
  { id: 'ev_01CCCCCCCCCCCCCCCCCCCCCCCC', type: 'utterance', ts: T2, text: '老王是个能熬夜的人。', who: WANG },
]

test('给名字就回那一个人；不给名字就回一份名单', async () => {
  const root = await tmpRoot(EVENTS, { people: { others: { enabled: true } } })
  try {
    const t = toolFor(root)

    const one = await t.execute({ name: '老王' })
    assert.equal(one.found, true)
    assert.match(one.text, /老王/)
    assert.match(one.text, /能熬夜/)

    const like = await t.execute({ name: '王' })
    assert.equal(like.found, true, '名字里的几个字也要认')

    const list = await t.execute({ list: true })
    assert.equal(list.found, true)
    assert.match(list.text, /你自己的名单里现在记着 2 个人/)
    assert.match(list.text, /老王/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('只收名字，不收路径——../ 传进来也只会被当成「找不到这个人」', async () => {
  const root = await tmpRoot(EVENTS, { people: { others: { enabled: true } } })
  try {
    const t = toolFor(root)
    const out = await t.execute({ name: '../../etc/passwd' })
    assert.equal(out.found, false)
    assert.match(out.text, /没找到/)
    // 没有 path 这个参数：传了也不认
    const out2 = await t.execute({ path: 'C:\\Windows\\win.ini' })
    assert.equal(out2.found, true, 'path 不是参数，等于没给名字 → 回名单')
    assert.match(out2.text, /你自己的名单里/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('名单为空时说人话，不返回空字符串', async () => {
  const root = await tmpRoot([], { people: { others: { enabled: true } } })
  try {
    const t = toolFor(root)
    const out = await t.execute({})
    assert.equal(out.found, false)
    assert.ok(out.text.length > 0, '绝不能返回空串')
    assert.match(out.text, /还没记下谁/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('找不到那个人时，把认识的人列出来', async () => {
  const root = await tmpRoot(EVENTS, { people: { others: { enabled: true } } })
  try {
    const t = toolFor(root)
    const out = await t.execute({ name: '张阿姨' })
    assert.equal(out.found, false)
    assert.match(out.text, /没找到「张阿姨」/)
    assert.match(out.text, /老王/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('开关关着：没登记过的别人不出现，自己登记过的人仍在名单里', async () => {
  const root = await tmpRoot(EVENTS, { people: { others: { enabled: false } } })
  try {
    const t = toolFor(root)
    const out = await t.execute({ list: true })
    assert.equal(out.found, true)
    assert.doesNotMatch(out.text, /老王/, '开关关着时身份段不摆别人，未登记的也不翻出来')
    assert.match(out.text, /你自己的名单里现在记着 1 个人/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('开关关着：名单是她亲手记下的入口，登记过的人照旧在（issue #266）', async () => {
  const events = [
    ...EVENTS,
    {
      id: 'ev_01DDDDDDDDDDDDDDDDDDDDDDDD',
      type: 'person_add',
      ts: T2,
      pid: 'p_friend90',
      name: '阿李',
      nature: 'real',
      text: '楼下的邻居',
    },
  ]
  const root = await tmpRoot(events, { people: { others: { enabled: false } } })
  try {
    const t = toolFor(root)
    const list = await t.execute({ list: true })
    assert.match(list.text, /你自己的名单里现在记着 2 个人/)
    assert.match(list.text, /阿李/)
    assert.doesNotMatch(list.text, /老王/)
    const one = await t.execute({ name: '阿李' })
    assert.equal(one.found, true)
    assert.match(one.text, /阿李/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

/**
 * 2026-11-24 审计：从前这里自己调 `peopleOf(events)`，不传她给{T}起的称呼，
 * 于是三件事同时错——主人那一行没名字、靠 `topic` 写称呼的判断挂不上、
 * 她按名单里写的字去查还查不到。身份段里摆着「你对猫有过一句准话」，
 * 翻出来却是空的；名单写着「主人」，查「主人」却「没找到」。
 */
test('她怎么称呼{T}，这一页就怎么写：判断挂得上、名单里是那个称呼、能查得到', async () => {
  const named = [
    { id: 'ev_01DDDDDDDDDDDDDDDDDDDDDDDD', type: 'heard', ts: T1, text: '我叫阿明。', who: OWNER },
    { id: 'ev_01EEEEEEEEEEEEEEEEEEEEEEEE', type: 'utterance', ts: T1, text: '以后叫你猫。' },
    { id: 'ev_01FFFFFFFFFFFFFFFFFFFFFFFF', type: 'utterance', ts: T2, text: '猫这人嘴硬心软。', topic: '猫' },
  ]
  const root = await tmpRoot(named, { people: { others: { enabled: false } } })
  try {
    const t = toolFor(root)

    const one = await t.execute({ name: '猫' })
    assert.equal(one.found, true, '名单里写的是哪个字，就得能用那个字查到')
    assert.match(one.text, /^## 猫/m, '标题跟着称呼走，不再退回代词')
    assert.match(one.text, /嘴硬心软/, '身份段里摆着的那条判断，翻出来也要在')

    const list = await t.execute({ list: true })
    assert.match(list.text, /猫/)
    assert.doesNotMatch(list.text, /主人/, '不写死「主人」——他和大肥鱼是什么关系是他们自己定的')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('名字对上好几个人时摆候选，不替她挑（2026-11-29，用户 m03353）', async () => {
  const events = [
    { id: 'ev_01PLAIN00000000000000000A', type: 'person_add', ts: T1, pid: 'p_xiao01', name: '小周', nature: 'real', text: '楼下那个小周，做木工的' },
    { id: 'ev_01PLAIN00000000000000000B', type: 'person_add', ts: T1, pid: 'p_xiao02', name: '小周明', nature: 'real', text: '公司里的小周明，爱讲冷笑话' },
    { id: 'ev_01SAY00000000000000000001', type: 'utterance', ts: T2, about: 'p_xiao01', text: '他做木工很耐心。' },
    { id: 'ev_01SAY00000000000000000002', type: 'utterance', ts: T2, about: 'p_xiao02', text: '他爱讲冷笑话。' },
  ]
  const root = await tmpRoot(events, { people: { others: { enabled: true } } })
  try {
    const tool = toolFor(root)
    const one = await tool.execute({ name: '小周' })
    assert.equal(one.found, true)
    assert.match(one.text, /## 小周/, '全名说清了就是那一个人')
    const two = await tool.execute({ name: '小' })
    assert.equal(two.found, true)
    assert.match(two.text, /都对得上/)
    assert.match(two.text, /p_xiao01/)
    assert.match(two.text, /p_xiao02/)
    const byId = await tool.execute({ name: 'p_xiao02' })
    assert.equal(byId.found, true, '候选里给出的 id 应能直接查回本人')
    assert.match(byId.text, /爱讲冷笑话/)
    assert.doesNotMatch(byId.text, /做木工/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('登记过的人就算还没写过判断，也要在名单里（2026-11-29）', async () => {
  const events = [
    { id: 'ev_01PLAIN00000000000000000C', type: 'person_add', ts: T1, pid: 'p_only01', name: '只登记过的人', nature: 'author', text: '一本她读过的书的作者' },
  ]
  const root = await tmpRoot(events, { people: { others: { enabled: true } } })
  try {
    const tool = toolFor(root)
    const list = await tool.execute({ list: true })
    assert.equal(list.found, true)
    assert.match(list.text, /只登记过的人/)
    await writeFile(join(root, 'config.json'), '{}')
    // issue #266：her_people 是管理入口，开关关掉只收起身份段里的别人；
    // 她亲手登记过的人仍在名单里，按名字或 id 都翻得到。
    const still = await tool.execute({ list: true })
    assert.equal(still.found, true)
    assert.match(still.text, /只登记过的人/)
    assert.equal((await tool.execute({ name: 'p_only01' })).found, true)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('名字短的那个不许把长名的人顶掉（issue #213）', async () => {
  const events = [
    { id: 'ev_01SHORT000000000000000A', type: 'person_add', ts: T1, pid: 'p_friend02', name: '朋友2', nature: 'author', text: '楼下那家店的老板' },
    { id: 'ev_01LONG0000000000000000B', type: 'person_add', ts: T2, pid: 'p_friend26', name: '朋友26', nature: 'friend', text: '一起打球的人' },
  ]
  const root = await tmpRoot(events, { people: { others: { enabled: true } } })
  try {
    const t = toolFor(root)
    const out = await t.execute({ name: '朋友26' })
    assert.equal(out.found, true)
    assert.match(out.text, /朋友26/, '要回的是朋友26 那一份')
    assert.doesNotMatch(out.text, /朋友2(?!6)/, '不许把朋友2 的那份混进来')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})

test('登记超过 50 个人时，后登记的也能在 her_people 里翻到（审计 G19-01）', async () => {
  const events = Array.from({ length: 60 }, (_, i) => ({
    id: `ev_01MANY${String(i).padStart(20, '0')}`,
    type: 'person_add',
    ts: T1,
    pid: `p_friend${String(i + 1).padStart(2, '0')}`,
    name: `朋友${i + 1}`,
    nature: 'friend',
    text: `第 ${i + 1} 个认识的人`,
  }))
  const root = await tmpRoot(events, { people: { others: { enabled: true } } })
  try {
    const t = toolFor(root)
    const list = await t.execute({ list: true })
    assert.equal(list.found, true)
    assert.match(list.text, /你自己的名单里现在记着 60 个人/, '名单不能只数到前 50 个')
    assert.match(list.text, /朋友60/, '第 60 个人要在名单里')
    const one = await t.execute({ name: '朋友60' })
    assert.equal(one.found, true, '第 60 个人也要能按名字翻到')
    assert.match(one.text, /朋友60/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 })
  }
})
