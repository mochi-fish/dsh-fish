/**
 * owner-slotname.test.mjs —— 可选的 owner.slotName
 *
 * 填了，写给她看的字里指主人的 `{T}` 就填这个称呼（比如「兔」），不填代称；
 * 没写这个键、写了认不出，一切和以前一字不差。
 * 只认配置里明写的字，不从事件流派生。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  OWNER_SLOT, fillOwner, fillOwnerDeep, normalizeSlotName, ownerWordOf, pronounFor, pronounOf,
  resetPronounCache, slotNameOf,
} from '../lib/pronoun.js'
import { loadConfig, normalizeConfig, updateConfig } from '../lib/settings.js'
import { appendEvent, readEvents, writeConfig } from '../lib/store.js'
import { withUseDuringRegistration } from '../lib/use.js'
import { forgetRegisteredTools } from '../lib/toolreg.js'
import { registerHerPerson } from '../lib/herperson.js'
import { registerHerPeople } from '../lib/herpeople.js'
import { registerAsk } from '../lib/ask.js'
import { registerRecall } from '../lib/recall.js'
import { renderSelfDoc } from '../lib/selfdoc.js'
import { renderPeopleDoc } from '../lib/peopledoc.js'
import { deriveSelf } from '../lib/derive.js'

function tmpHome(config) {
  const root = mkdtempSync(join(tmpdir(), 'fish-slotname-'))
  writeFileSync(join(root, 'events.jsonl'), '', 'utf8')
  writeFileSync(join(root, 'config.json'), JSON.stringify(config), 'utf8')
  resetPronounCache()
  return root
}
function drop(root) {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  resetPronounCache()
}

/** 照真机那样注册（走 withUse，说明和返回值都填 {T}），交回名字 → 定义。 */
function register(root, fns) {
  const defs = new Map()
  const ctx = { tools: { register(def) { defs.set(def.name, def); return () => {} } } }
  forgetRegisteredTools()
  withUseDuringRegistration(ctx, root, () => { for (const f of fns) f(ctx, { root }) })
  forgetRegisteredTools()
  return defs
}

test('normalizeSlotName：只收 1–12 个字母 / 数字 / 汉字（外加中点、连字符、下划线）', () => {
  assert.equal(normalizeSlotName('兔'), '兔')
  assert.equal(normalizeSlotName(' 兔 '), '兔')
  assert.equal(normalizeSlotName('阿兔'), '阿兔')
  assert.equal(normalizeSlotName('Alex'), 'Alex')
  assert.equal(normalizeSlotName('阿·尔'), '阿·尔')
  assert.equal(normalizeSlotName('一二三四五六七八九十甲乙'), '一二三四五六七八九十甲乙', '12 个字收')
  assert.equal(normalizeSlotName('一二三四五六七八九十甲乙丙'), '', '13 个字不收')
  for (const bad of ['', '   ', 'a b', '兔）', '（兔', '「兔」', '{T}', '兔{', '兔\n兔', '兔，', 'a/b', '兔。']) {
    assert.equal(normalizeSlotName(bad), '', `不该收：${JSON.stringify(bad)}`)
  }
  for (const bad of [undefined, null, 1, true, ['兔'], { a: 1 }]) assert.equal(normalizeSlotName(bad), '')
})

test('slotNameOf / ownerWordOf：没写这个键时就是代称，和 pronounOf 一样', () => {
  for (const cfg of [{}, null, undefined, { owner: { pronoun: '她' } }, { owner: { pronoun: 'TA' } }, { owner: '她' }, { owner: ['兔'] }]) {
    assert.equal(slotNameOf(cfg), '')
    assert.equal(ownerWordOf(cfg), pronounOf(cfg))
  }
  assert.equal(ownerWordOf({ owner: { pronoun: '她', slotName: '兔' } }), '兔')
  assert.equal(ownerWordOf({ owner: { slotName: '兔' } }), '兔', '没写代称也照样认称呼')
  assert.equal(ownerWordOf({ owner: { pronoun: '她', slotName: '兔 照叫' } }), '她', '认不出就当没写')
  assert.equal(ownerWordOf({ owner: { pronoun: '她', slotName: '' } }), '她')
  assert.equal(pronounOf({ owner: { pronoun: '她', slotName: '兔' } }), '她', 'pronounOf 还是代称（认称呼的规则用它）')
})

test('fillOwner：代称照旧收；认得的称呼原样填；别的退回默认', () => {
  assert.equal(fillOwner('{T}说{T}今天很累。', '兔'), '兔说兔今天很累。')
  assert.equal(fillOwner('{T}没来。', 'ta'), 'TA没来。', '代称的写法照旧收')
  assert.equal(fillOwner('{T}没来。', '她'), '她没来。')
  assert.equal(fillOwner('{T}没来。', ''), '他没来。')
  assert.equal(fillOwner('{T}没来。', '兔）'), '他没来。', '带括号的不是称呼')
  assert.equal(fillOwner('我喜欢吉他，{T}说改天教我。', '兔'), '我喜欢吉他，兔说改天教我。', '只填记号，别的字不碰')
  assert.equal(fillOwner(fillOwner('{T}来了', '兔'), '她'), '兔来了', '幂等')
  assert.deepEqual(fillOwnerDeep({ a: '{T}的', b: ['等{T}'] }, '兔'), { a: '兔的', b: ['等兔'] })
})

test('pronounFor(root)：配置写了称呼就交回称呼；改了不用重启', () => {
  const root = tmpHome({ owner: { pronoun: '她' } })
  try {
    assert.equal(pronounFor(root), '她')
    assert.equal(fillOwner('等{T}点头'), '等她点头', '默认参数跟着最近一次读到的走')
    writeFileSync(join(root, 'config.json'), JSON.stringify({ owner: { pronoun: '她', slotName: '兔' } }), 'utf8')
    const later = new Date(Date.now() + 5000)
    utimesSync(join(root, 'config.json'), later, later)
    assert.equal(pronounFor(root), '兔')
    assert.equal(fillOwner('等{T}点头'), '等兔点头')
  } finally {
    drop(root)
  }
})

test('settings：没写这个键就不加；写了认得的照存；认不出存成空串；设置页只改代称时称呼还在', async () => {
  assert.equal(Object.hasOwn(normalizeConfig({ owner: { pronoun: '她' } }).owner, 'slotName'), false, '没写就不加，config.json 一字不差')
  assert.equal(Object.hasOwn(normalizeConfig({}).owner, 'slotName'), false)
  assert.equal(normalizeConfig({ owner: { pronoun: '她', slotName: ' 兔 ' } }).owner.slotName, '兔')
  assert.equal(normalizeConfig({ owner: { pronoun: '她', slotName: '兔（）' } }).owner.slotName, '')
  const root = tmpHome({})
  try {
    await writeConfig(normalizeConfig({ owner: { pronoun: '她', slotName: '兔' } }), root)
    await updateConfig({ owner: { pronoun: 'TA' } }, root)
    const { config } = await loadConfig(root)
    assert.equal(config.owner.pronoun, 'TA')
    assert.equal(config.owner.slotName, '兔', '只改代称不该把称呼冲掉')
    const raw = JSON.parse(readFileSync(join(root, 'config.json'), 'utf8'))
    assert.equal(raw.owner.slotName, '兔')
  } finally {
    drop(root)
  }
})

test('工具说明、参数说明：写了称呼就填称呼，一个 {T} 也不剩；没写照旧填代称', () => {
  for (const [cfg, want, notWant] of [[{ owner: { pronoun: '她', slotName: '兔' } }, '兔', '她'], [{ owner: { pronoun: '她' } }, '她', '兔']]) {
    const root = tmpHome(cfg)
    try {
      const defs = register(root, [registerHerPerson, registerAsk])
      const person = defs.get('her_person')
      assert.ok(!person.description.includes(OWNER_SLOT))
      assert.ok(!person.description.includes(`${notWant}提过的朋友`))
      assert.ok(person.description.includes(`${want}提过的朋友`))
      const ask = defs.get('ask_owner')
      assert.ok(ask.description.includes(`到点会按${want}当时的答复`), ask.description)
      assert.ok(!JSON.stringify(ask.parameters).includes(OWNER_SLOT))
    } finally {
      drop(root)
    }
  }
})

test('her_people 与 peopledoc：owner 那一节填的是称呼', async () => {
  const root = tmpHome({ owner: { pronoun: '她', slotName: '兔' } })
  try {
    const model = deriveSelf([], {})
    const doc = renderPeopleDoc(model, { pronoun: ownerWordOf({ owner: { pronoun: '她', slotName: '兔' } }) })
    assert.ok(!doc.includes(OWNER_SLOT))
    const t = register(root, [registerHerPeople]).get('her_people')
    const out = await t.execute({ action: 'get', id: 'owner' }, {}).catch((err) => ({ err }))
    assert.ok(!JSON.stringify(out).includes(OWNER_SLOT), JSON.stringify(out).slice(0, 200))
  } finally {
    drop(root)
  }
})

test('身份文档：写了称呼时 {T} 都填成称呼，「那个字是默认的」那句不出', () => {
  const model = deriveSelf([], {})
  const withName = renderSelfDoc(model, { pronoun: ownerWordOf({ owner: { pronoun: '他', slotName: '兔' } }), pronounSet: true })
  assert.ok(!withName.includes(OWNER_SLOT))
  assert.ok(withName.includes('兔'))
  assert.ok(!withName.includes('文档里写着的那个字是默认的'))
  const plain = renderSelfDoc(model, { pronoun: '她', pronounSet: true })
  assert.equal(renderSelfDoc(model, { pronoun: ownerWordOf({ owner: { pronoun: '她' } }), pronounSet: true }), plain, '没写称呼时和直接给代称一字不差')
})

test('her_recall 的结果：写了称呼时类名、标签里的 {T} 填成称呼', async () => {
  const root = tmpHome({ owner: { pronoun: '她', slotName: '兔' } })
  try {
    const t = register(root, [registerRecall]).get('her_recall')
    const out = await t.execute({ kind: 'heard', query: '没有的东西' }, {})
    const s = JSON.stringify(out)
    assert.ok(!s.includes(OWNER_SLOT), s.slice(0, 200))
    assert.ok(!/她(?:说|对你说的话|回你的话)/.test(s), s.slice(0, 200))
    assert.ok(s.includes('兔'), '至少有一处真填成了称呼：' + s.slice(0, 200))
  } finally {
    drop(root)
  }
})

test('ask_pronoun 当场答了：写了称呼时照实说「代称记下了、字里照旧叫兔」；没写照旧', async () => {
  const { registerPronounAsk } = await import('../lib/pronounask.js')
  for (const [cfg, want] of [
    [{ owner: { pronoun: '她', slotName: '兔' } }, '好，代称记成「她」了；写给你的字里照旧叫「兔」（这是配置里明写的称呼）。'],
    [{ owner: { pronoun: '她' } }, '好，以后就按「她」来叫。'],
  ]) {
    const root = tmpHome(cfg)
    try {
      const agent = { id: 'session-abc' }
      const ctx = {
        get: (name) => (name === 'agents' ? { get: (id) => (id === 'session-abc' ? agent : undefined), list: () => [agent], roots: () => [agent] } : undefined),
        userQuestions: { ask: async (req) => ({ answers: (req.questions ?? []).map((q) => ({ id: q.id, selected: ['她'] })) }) },
        tools: { register: (spec) => { ctx.spec = spec; return () => {} } },
      }
      registerPronounAsk(ctx, { root })
      const out = await ctx.spec.execute({}, { session: { header: { id: 'session-abc' } }, agent: { session: { id: 'session-abc' } } })
      assert.equal(out.ok, true)
      assert.equal(out.note, want)
      const { config } = await loadConfig(root)
      assert.equal(config.owner.slotName, cfg.owner.slotName, '答代称不碰称呼')
    } finally {
      drop(root)
    }
  }
})

test('称呼只换填进 {T} 的字，不参与认称呼（认称呼仍看 owner.pronoun）', async () => {
  // 2026-12-04：这条守的是「两套名字」的边界——`owner.slotName` 只是替换 {T} 的填字，
  // 她怎么称呼你（`model.name`）仍由 `owner.pronoun` 与事件流决定。
  const root = tmpHome({ owner: { pronoun: '她', slotName: '兔' } })
  try {
    await appendEvent({ type: 'utterance', text: '以后叫你阿辰。' }, { day: 1, stage: 1, source: 'tool' }, root)
    const { events } = await readEvents(root)
    assert.equal(pronounFor(root), '兔', '填 {T} 用的是称呼')

    const model = deriveSelf(events, { owner: { pronoun: '她', slotName: '兔' } })
    assert.equal(model.name, '阿辰', '认称呼只看事件流与 owner.pronoun，不看 slotName')
    assert.equal(model.namedByHer, true)
  } finally {
    drop(root)
  }
})

test('settings：owner.namePronoun 没写不加；认得的照存；认不出存成空串，不收成「他」', () => {
  assert.equal(Object.hasOwn(normalizeConfig({ owner: { pronoun: '她' } }).owner, 'namePronoun'), false)
  for (const [raw, want] of [['他', '他'], [' 她 ', '她'], ['ta', 'TA'], ['祂', ''], ['', ''], [null, '']]) {
    assert.equal(normalizeConfig({ owner: { pronoun: '她', namePronoun: raw } }).owner.namePronoun, want, JSON.stringify(raw))
  }
})

test('her_person 名单第一行：写了称呼时不说「兔（兔本人）」；没写照旧', async () => {
  for (const [cfg, want] of [
    [{ owner: { pronoun: '她', slotName: '兔' } }, '- 兔（这一行就是兔）'],
    [{ owner: { pronoun: '她' } }, '- 兔（她本人）'],
  ]) {
    const root = tmpHome(cfg)
    try {
      await appendEvent({ type: 'utterance', text: '以后叫你兔。' }, { day: 1, stage: 1, source: 'system' }, root)
      const out = await register(root, [registerHerPerson]).get('her_person').execute({ action: 'list' }, {})
      const s = JSON.stringify(out)
      assert.ok(s.includes(want), s.slice(0, 300))
    } finally {
      drop(root)
    }
  }
})
