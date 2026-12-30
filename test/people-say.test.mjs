/**
 * people-say.test.mjs —— 她在这间房说的话也落一笔（认识人 S2-a，2026-11-23）
 *
 * 要守住的是五件事，缺一条这个功能就不该开：
 *   1. **关着的时候一条都不留。** 开关管的是落盘，不只是展示——
 *      默认关，那么多人只有书房，开着也是空的。
 *   2. **落的是她自己的话**，不是别人的。群友说的话一条都不进（那是 S2-b，没做）。
 *   3. **同一个 people 当天最多一条。** 她要的是「今天和这人说过话」，不是十句流水账。
 *   4. **`uncommitted` 语义一个字不改**：只留证，不进信念、不算成长。
 *      这条最容易被后来的改动弄丢——一旦进了 beliefs，群聊噪音就开始改她的人格。
 *   5. **出口脱敏之后才落盘**：她叫主人的名字不能进群聊记忆。
 *
 * 另外守一条老行为：书房（desk）里说话，即使开关开着，也不走这条路——
 * 书房那条路是 `lib/turns.js` 的补写，两者不能重复记同一条。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { appendEvent, readEvents } from '../lib/store.js'
import { deriveSelf } from '../lib/derive.js'
import { sayToHer } from '../lib/say.js'

async function tmpRoot() {
  return mkdtemp(join(tmpdir(), 'fish-psay-'))
}

async function seed(root) {
  await appendEvent({ type: 'seed', text: '你不是助手。' }, { day: 1, stage: 1, source: 'system' }, root)
}

async function config(root, others, extra = {}) {
  await writeFile(join(root, 'config.json'), JSON.stringify({ ...extra, people: { others } }), 'utf8')
}

/**
 * 假宿主：能建会话、能改名、能投递，并且有一条 `session/event` 总线。
 * `prompt` 里自己 emit `assistant/message` 再 emit `turn/end`——
 * say.js 是先投递再等 turn/end，同步 emit 会被漏掉。
 */
function fakeCtx() {
  const calls = []
  const handlers = new Map()
  const ws = { id: 'ws-house', path: 'X:\\fake\\home', title: '大肥鱼的家', sessionIds: ['s-house'], archivedSessionIds: [] }
  const sc = {
    async create(o = {}) {
      calls.push({ op: 'create', ...o })
      if (!o.workspaceId) return {}
      const n = calls.filter((c) => c.op === 'create' && c.workspaceId).length
      return { sessionId: n === 1 ? 's-house' : `s-room-${n - 1}` }
    },
    async rename(p) { calls.push({ op: 'rename', ...p }) },
    async prompt(req, signal) { calls.push({ op: 'prompt', req, signal }) },
  }
  const workspaceRegistry = {
    list: () => [ws],
    get: (id) => (id === ws.id ? ws : null),
    create: async () => ws,
    update: async () => {},
  }
  const ctx = {
    sessionController: sc,
    calls,
    on(ev, fn) {
      if (!handlers.has(ev)) handlers.set(ev, new Set())
      handlers.get(ev).add(fn)
      return () => handlers.get(ev)?.delete(fn)
    },
    get: (k) => (k === 'workspaceRegistry' ? workspaceRegistry : undefined),
  }
  const emit = (sessionId, event) => {
    for (const fn of handlers.get('session/event') ?? []) fn({ header: { id: sessionId } }, event)
  }
  return { ctx, calls, emit }
}

/** 让她「真的说出几句」：assistant/message 才是正文，工具参数不算。 */
function speak(ctx, emit, ...texts) {
  ctx.sessionController.prompt = async (req) => {
    let n = 0
    for (const text of texts) {
      n += 1
      emit(req?.sessionId, { type: 'assistant/message', data: { message: { id: `m-${n}`, content: [{ type: 'text', text }] } } })
    }
    emit(req?.sessionId, { type: 'turn/end' })
  }
}

async function groupLines(root) {
  const { events } = await readEvents(root)
  return events.filter((e) => e.type === 'utterance' && e.scene === 'group')
}

test('开关关着：群里说的话一条都不留', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: false })
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '听得见。')
    const r = await sayToHer(ctx, '在吗', { root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三' })
    assert.equal(r.ok, true)
    assert.equal(r.said.length, 1, '返回值照旧要带回来')
    assert.deepEqual(await groupLines(root), [], '关着就不许往硬盘写')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('打开后：落一条她的话，带 who、带 scene、标 uncommitted', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: true })
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '听得见，你说。')
    const r = await sayToHer(ctx, '在吗', { root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三' })
    assert.equal(r.ok, true)

    const lines = await groupLines(root)
    assert.equal(lines.length, 1)
    assert.equal(lines[0].text, '听得见，你说。')
    assert.equal(lines[0].scene, 'group')
    assert.equal(lines[0].who.name, '张三')
    assert.equal(lines[0].who.id, '', '桥只给名字，不给 id，按名字归并')
    assert.deepEqual(lines[0].flags, ['uncommitted'], '只留证：不进信念、不算成长')
    assert.equal(lines[0].source, 'system', '宿主写的，不是她写的——换成 tool 会被 schema 拒掉')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

// 桥给了 id 就按 id 记：群里有两个人同名时，没有 id 会并成一个人。
test('给了 speakerId：落的是 id，同名的两个人各记一条', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: true })
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '对第一个张三说的。')
    await sayToHer(ctx, '在吗', { root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三', speakerId: 'qq:10001' })

    speak(ctx, emit, '对第二个张三说的。')
    await sayToHer(ctx, '我也在', { root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三', speakerId: 'qq:10002' })

    const lines = await groupLines(root)
    assert.equal(lines.length, 2, '同名不同 id 是两个人，不该并成一条')
    assert.deepEqual(lines.map((l) => l.who.id), ['qq:10001', 'qq:10002'])
    assert.deepEqual(lines.map((l) => l.who.name), ['张三', '张三'])
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

// 2026-11-24（用户 m05215）：桥只给名字、不给 id 时，别把同一个人记成两个。
// 群消息那条（S2-b）走 source 声明里的 id，会落成 `qq:777`；这里再按名字落一条
// `name:张三`，身份段里就成了两个人，一个有判断、一个只剩凭据。
test('只给名字：按名字反查已经记下来过的 id，不把人拆成两个', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: true })
    // 先前那条群消息已经带着 id 落过了（S2-b 那条路）
    await appendEvent(
      { type: 'voice', text: '我先说一句', scene: 'group', who: { id: 'qq:777', name: '张三' } },
      { day: 1, stage: 1, source: 'system' },
      root,
    )
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '听得见。')
    await sayToHer(ctx, '在吗', { root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三' })

    const lines = await groupLines(root)
    assert.equal(lines.length, 1)
    assert.equal(lines[0].who.id, 'qq:777', '按名字反查到了已有的 id，就不再另起一个 name: 键')
    assert.equal(lines[0].who.name, '张三')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('同一个人当天只记一条；换了人各记一条', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: true })
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '第一句。')
    await sayToHer(ctx, '在吗', { root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三' })

    speak(ctx, emit, '第二句。')
    await sayToHer(ctx, '又问一句', { root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三' })
    assert.equal((await groupLines(root)).length, 1, '同一个人今天已经记过，就不再写')

    speak(ctx, emit, '对李四说的。')
    await sayToHer(ctx, '换人说话', { root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '李四' })
    const lines = await groupLines(root)
    assert.equal(lines.length, 2, '另一个人有自己的一条')
    assert.deepEqual(lines.map((l) => l.who.name), ['张三', '李四'])
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('一天八条封顶：第九个人不再落', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: true, perDayMax: 8 })
    const { ctx, emit } = fakeCtx()
    for (let i = 1; i <= 9; i++) {
      speak(ctx, emit, `第 ${i} 个人。`)
      await sayToHer(ctx, '在吗', { root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: `路人${i}` })
    }
    assert.equal((await groupLines(root)).length, 8, '8 × 300 字是这一档的上限，不是无底洞')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

// 2026-11-27：她自己调 growth_commit 认下来的判断，在群房里现在也会带 scene:'group'。
// 那是另一件事，不该占掉「她今天在群里说过几句话」的名额——否则她越认真想事儿，
// 这里越快封顶，真正说出口的话反而留不下来。
test('她自己写下的判断不占「她在群里说过的话」的额度（2026-11-27）', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: true, perDayMax: 1 })
    // 先有一条她认下来的判断（source:'tool'、没有 uncommitted，带群聊场次）
    await appendEvent(
      { type: 'utterance', text: '张三这人说话不绕。', scene: 'group' },
      { day: 1, stage: 1, source: 'tool' },
      root,
    )
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '听得见。')
    await sayToHer(ctx, '在吗', { root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三' })
    const lines = await groupLines(root)
    assert.equal(lines.length, 2, '封顶数的是被动落下来的那些，她自己的判断不算')
    assert.equal(lines.filter((l) => (l.flags ?? []).includes('uncommitted')).length, 1)
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('一条超字数就截断，不整条丢', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: true, charMax: 50 })
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '这句话一共有好多字。'.repeat(10))
    await sayToHer(ctx, '在吗', { root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三' })
    const lines = await groupLines(root)
    assert.equal(lines.length, 1)
    assert.equal(lines[0].text.length, 50)
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('书房不落这条：开关开着也不重复记（书房走 turns.js 那条路）', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: true })
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '书房里说的话。')
    await sayToHer(ctx, '在吗', { root, waitMs: 5_000 })
    assert.deepEqual(await groupLines(root), [])
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('落下的那条不进信念：uncommitted 只留证', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: true })
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '张三这人挺有意思的。')
    await sayToHer(ctx, '在吗', { root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三' })
    const lines = await groupLines(root)
    assert.equal(lines.length, 1)
    const { events } = await readEvents(root)
    const model = deriveSelf(events, {})
    assert.ok(model.beliefs.every((b) => b.text !== '张三这人挺有意思的。'), '群聊里的寒暄不许变成她的判断')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('出口脱敏在前：她叫主人的名字不进群聊记忆', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await appendEvent(
      { type: 'utterance', text: '以后叫他时梦尘。' },
      { day: 1, stage: 1, source: 'tool' },
      root,
    )
    await config(root, { enabled: true })
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '时梦尘跟我说过这句话。')
    await sayToHer(ctx, '在吗', { root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三' })
    const lines = await groupLines(root)
    assert.equal(lines.length, 1)
    assert.doesNotMatch(lines[0].text, /时梦尘/, '名字只留在私下')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

// 2026-11-26（外部报告 m06323）：桥把群消息统一投 `/say`，这条路原来只记了他的那句
// （`isGroup && isOwner`），于是「记下群里别人说的话」这颗开关对 /say 桥完全无效——
// 开着事件流里也一条都没有。群友那一句现在落成 `voice`（不是 `heard`：heard 是「他说的」）。
test('/say 这条路上，群友的话也落一笔：开关开着才落，落成 voice 不是 heard', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: true, rememberOthers: true })
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '嗯，我在听。')
    await sayToHer(ctx, '老王今天在群里刷了一整晚的屏，你们看见没', {
      root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三', speakerId: 'qq:10001',
    })
    const { events } = await readEvents(root)
    const voices = events.filter((e) => e.type === 'voice' && e.scene === 'group')
    assert.equal(voices.length, 1, '开关开着，群友那句要落一条')
    assert.match(voices[0].text, /刷了一整晚的屏/)
    assert.deepEqual(voices[0].who, { id: 'qq:10001', name: '张三' })
    assert.equal(events.filter((e) => e.type === 'heard').length, 0, '群友的话不许冒充他说的')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('/say 这条路上，开关关着就一条都不落（也不冒充他）', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: true })
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '嗯。')
    await sayToHer(ctx, '老王今天在群里刷了一整晚的屏，你们看见没', {
      root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三',
    })
    const { events } = await readEvents(root)
    assert.equal(events.filter((e) => e.type === 'voice').length, 0, '默认关着，一条都不留')
    assert.equal(events.filter((e) => e.type === 'heard').length, 0, '群友的话不许冒充他说的')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

// 2026-11-28（外部报告 P2-9）：回执要写明「这条被认成谁」。
// 「群里几十个人的话全成了他的原话」那次事故，最难查的一段就是回执里
// 只有 `scene`（在哪儿说），没有「当成谁说的」——桥只能靠猜。
test('回执写明这条被认成谁：本人 / 群友 / 外客', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: false, rememberOthers: false })
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '嗯。')

    // 书房：本机客户端与他自己私聊都不带 owner 字段，按本人处理
    const home = await sayToHer(ctx, '在吗', { root, waitMs: 5_000 })
    assert.equal(home.as, 'owner', '书房里说话就是他本人')

    // 群里带了 owner:true：还是他本人，但场次是群
    const ownerInGroup = await sayToHer(ctx, '我回来了', {
      root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', owner: true,
    })
    assert.equal(ownerInGroup.as, 'owner')
    assert.equal(ownerInGroup.scene, 'group', 'as 与 scene 是两件事，别混')

    // 群里没带 owner:true：判成群友（宁可少记，不能记歪）
    const member = await sayToHer(ctx, '今天群里真热闹', {
      root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三', speakerId: 'qq:10001',
    })
    assert.equal(member.as, 'member')
    assert.match(member.asNote, /owner: true/, '要告诉桥怎么改才能让他本人的话进来')

    // 外客私聊：群友来找她单聊
    const guest = await sayToHer(ctx, '我单独问你个事', {
      root, waitMs: 5_000, scene: 'private', guest: true, speaker: '张三', speakerId: 'qq:10001',
    })
    assert.equal(guest.as, 'guest')
    assert.match(guest.asNote, /不要带 guest/, '外客私聊的提示不能写成「按群友处理」')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

// 2026-12-02（B+A，用户 m03134）：桥可以登记「谁是他」。
// 不填 = 老行为；填了之后私聊只认名单，没带 id 也按外客算（严格档）。
// 这条守的是「别人私聊不会被记成他」——认错一次就是把别人的话写进他的记忆。
test('bridge.ownerIds：填了名单，私聊只认名单里的人', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: false }, { bridge: { ownerIds: ['qq:10001', ' qq:10001 ', ''] } })
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '嗯。')

    // 名单里那个号：按他本人
    const mine = await sayToHer(ctx, '在吗', {
      root, waitMs: 5_000, scene: 'private', speaker: '老张', speakerId: 'qq:10001',
    })
    assert.equal(mine.as, 'owner')

    // 加了别人好友：同一个入口进来，但号不在名单里 → 外客
    const friend = await sayToHer(ctx, '你好呀，我是你新加的朋友', {
      root, waitMs: 5_000, scene: 'private', speaker: '张三', speakerId: 'qq:99999',
    })
    assert.equal(friend.as, 'guest', '不在名单里的私聊不许认成他')
    assert.match(friend.asNote, /bridge\.ownerIds/, '要告诉部署方去哪加这个 id')

    // 严格档：名单填了、这条却没带 speakerId → 也按外客
    const noId = await sayToHer(ctx, '我是本人', { root, waitMs: 5_000, scene: 'private' })
    assert.equal(noId.as, 'guest')
    assert.match(noId.asNote, /没带 speakerId/)

    // 群聊不受名单影响：还是只看 owner:true
    const inGroup = await sayToHer(ctx, '我回来了', {
      root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', owner: true, speaker: '老张', speakerId: 'qq:10001',
    })
    assert.equal(inGroup.as, 'owner')

    // 朋友那句话一个字都不许进他的记忆
    const { events } = await readEvents(root)
    assert.equal(events.filter((e) => e.type === 'heard' && e.text.includes('新加的朋友')).length, 0)

    // 名单清空 = 完全走老路（私聊不带 guest 就是他），老部署不用改任何东西
    await config(root, { enabled: false }, { bridge: { ownerIds: [] } })
    const legacy = await sayToHer(ctx, '在吗', { root, waitMs: 5_000, scene: 'private' })
    assert.equal(legacy.as, 'owner')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

async function homeLines(root) {
  const { events } = await readEvents(root)
  return events.filter((e) => e.type === 'utterance' && !e.scene
    && Array.isArray(e.flags) && e.flags.includes('uncommitted'))
}

// 2026-11-30（外部报告）：桥整套走宿主 /dsh-fish/say 时，她的回话只活在返回值里。
// /say 的 rpcId 是 say-，classifyMessage 判 plugin，turns.js 的 settle 不跑；
// 群聊那半边早就有，书房这边一直没人写。这里守住「书房也落一条」。
test('书房里经 /say 说的话：也落一条 uncommitted（1.1.5）', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '在的，你说。')
    const r = await sayToHer(ctx, '在吗', { root, waitMs: 5_000, owner: true })
    assert.equal(r.ok, true)

    const lines = await homeLines(root)
    assert.equal(lines.length, 1)
    assert.equal(lines[0].text, '在的，你说。')
    assert.equal(lines[0].who.id, 'owner')
    assert.deepEqual(lines[0].flags, ['uncommitted'], '只留证：不进信念、不算成长')
    assert.equal(lines[0].source, 'system')
    assert.equal(lines[0].scene, undefined, '书房不是群聊场次')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('书房里没带 owner 也照样落：多数桥只传正文', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '听见了。')
    const r = await sayToHer(ctx, '在吗', { root, waitMs: 5_000 })
    assert.equal(r.ok, true)
    const lines = await homeLines(root)
    assert.equal(lines.length, 1)
    assert.equal(lines[0].text, '听见了。')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('一轮说了两段：合成一条，不写两条', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '第一句。', '第二句。')
    const r = await sayToHer(ctx, '在吗', { root, waitMs: 5_000, owner: true })
    assert.equal(r.ok, true)
    const lines = await homeLines(root)
    assert.equal(lines.length, 1)
    assert.equal(lines[0].text, '第一句。\n\n第二句。')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

// 2026-12-03（用户 m04727）：桥标了「这条是他转来的」——账本要留痕，递给她的话要说清。
test('/say 标了 relay：账本里那句带 relay，递给她的话写着「转来的」', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: false }, { memory: { hearEvery: 1 } })
    const { ctx, calls, emit } = fakeCtx()
    speak(ctx, emit, '好，我记着。')
    // speak() 换掉了 prompt，calls 里就没有这一条了；自己记一份递进去的内容。
    const seen = []
    const deliver = ctx.sessionController.prompt
    ctx.sessionController.prompt = async (req, signal) => { seen.push(req); return deliver(req, signal) }
    const r = await sayToHer(ctx, '阿辰下周要去出差。', { root, waitMs: 5_000, relay: true })
    assert.equal(r.ok, true)
    const { events } = await readEvents(root)
    const heard = events.filter((e) => e.type === 'heard')
    assert.equal(heard.length, 1, 'hearEvery=1 时这一轮要落一句')
    assert.equal(heard[0].text, '阿辰下周要去出差', '拾句时句号会被去掉，正文不因此变')
    assert.deepEqual(heard[0].flags, ['relay'], '要能认出这是转来的')
    const sent = seen[0].content.map((p) => p.text ?? '').join('\n')
    assert.match(sent, /（他转来的）/, '递给她的话要说清是转来的')
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('/say 没标 relay：账本那句不带标记，递给她的话也不写「转来的」', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: false }, { memory: { hearEvery: 1 } })
    const { ctx, calls, emit } = fakeCtx()
    speak(ctx, emit, '好，我记着。')
    const seen = []
    const deliver = ctx.sessionController.prompt
    ctx.sessionController.prompt = async (req, signal) => { seen.push(req); return deliver(req, signal) }
    const r = await sayToHer(ctx, '今天下午开会开了三个小时，累死我了。', { root, waitMs: 5_000 })
    assert.equal(r.ok, true)
    const { events } = await readEvents(root)
    const heard = events.filter((e) => e.type === 'heard')
    assert.equal(heard.length, 1)
    assert.deepEqual(heard[0].flags, [], '老桥不传 relay，账本一个字都不该多')
    const sent = seen[0].content.map((p) => p.text ?? '').join('\n')
    assert.doesNotMatch(sent, /转来的/)
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('她这一轮既说了正文、又用 growth_commit 记了判断：said 只发说出口的正文', async () => {
  const root = await tmpRoot()
  try {
    await seed(root)
    await config(root, { enabled: false })
    const { ctx, emit } = fakeCtx()
    speak(ctx, emit, '这是我对你说的话。')
    const deliver = ctx.sessionController.prompt
    ctx.sessionController.prompt = async (req) => {
      await appendEvent(
        { type: 'utterance', text: '这是她心里记下的判断。' },
        { day: 1, stage: 1, source: 'tool' },
        root,
      )
      return deliver(req)
    }
    const r = await sayToHer(ctx, '在吗', { root, waitMs: 5_000, channel: 'qq-group:1', scene: 'group', speaker: '张三' })
    assert.equal(r.ok, true)
    assert.deepEqual(r.said.map((s) => s.text), ['这是我对你说的话。'], '内心判断不能并进给桥的 said')
    assert.equal(r.herReply, '这是我对你说的话。')
    assert.ok(!r.herReply.includes('心里记下的判断'))
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})
