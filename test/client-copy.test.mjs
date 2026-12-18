/**
 * client-copy.test.mjs —— 设置页的说明要跟 0.9.5 的代码对得上（接 #59）
 *
 * 这些用例不查源码里有没有某个字符串，而是真的把设置页渲染出来、按按钮、往数字框里打字，
 * 再看用户在页面上读到的是什么：说明、悬停提示、回执、保存失败框。
 *
 * 和 client.test.mjs 的假 React 不一样的地方：这里的 state 跨渲染保留，setter 真的改值，
 * 所以「点一下 → 再渲染一次」能看到回执；useEffect 只收集不执行，需要哪一个就手动跑哪一个
 * （自动保存那一个按依赖认出来），别的定时器、轮询一个都不起。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT = join(HERE, '..', 'lib', 'client.js')
const SRC = await readFile(CLIENT, 'utf8')

// ---------------------------------------------------------------------------
// 渲染工具
// ---------------------------------------------------------------------------

/** FishSection 里每个 useState 的下标，按变量名取，免得用例里写死数字。 */
function stateIndex(src) {
  const start = src.indexOf('function FishSection()')
  const end = src.indexOf('function apply(ctx)', start)
  assert.ok(start > 0 && end > start, '要能定位 FishSection')
  // FishSection 之后、apply 之前还定义着别的组件（压力胶囊等），它们自己的 useState
  // 不该算进设置页的下标表；切到 FishSection 自己的结尾。
  const body = src.slice(start, end)
  const cut = body.indexOf('\n    function ')
  const scope = cut > 0 ? body.slice(0, cut) : body
  const out = {}
  let i = 0
  for (const line of scope.split('\n')) {
    if (/^\s*\/\//.test(line) || !line.includes('useState(')) continue
    const m = line.match(/const \[(\w*),\s*set\w+\] = useState\(/)
    if (m && m[1]) out[m[1]] = i
    i += 1
  }
  return out
}
const IDX = stateIndex(SRC)

test('更新结果按真实来源显示，切回 release 不捏造已锁定提交', async () => {
  for (const source of ['npm', 'npmmirror 镜像', 'GitHub API']) {
    for (const flags of [{ hasUpdate: true }, { hasUpdate: true, local: true }, { hasUpdate: false, known: false }]) {
      const app = await mount({ state: stateWith(), tab: 'env', upd: { ok: true, current: '1.3.1', latest: '1.3.2', source, ...flags } })
      const copy = text(app.render())
      const expected = source === 'GitHub API' ? 'GitHub 上' : source === 'npm' ? 'npm 上' : 'npmmirror 镜像上'
      assert.ok(copy.includes(`${expected}${flags.known === false ? '最新是' : '已经是'} 1.3.2`), copy)
    }
  }
  const app = await mount({ state: stateWith(), tab: 'env', upd: { ok: true, hasUpdate: true, installedChannel: 'beta', channel: 'release', latest: '1.3.2' } })
  const copy = text(app.render())
  assert.match(copy, /现在装的是 beta；正式版是 v1\.3\.2/)
  assert.ok(!copy.includes('已锁定提交'))
})

function liveReact(seed = {}) {
  const vals = new Map()
  for (const [name, v] of Object.entries(seed)) {
    assert.ok(name in IDX, `FishSection 里没有叫 ${name} 的 state`)
    vals.set(IDX[name], v)
  }
  const refs = []
  let si = 0
  let ri = 0
  let effects = []
  const h = (type, props, ...children) => ({
    type,
    props: props || {},
    children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false),
  })
  return {
    createElement: h,
    useState(init) {
      const i = si++
      if (!vals.has(i)) vals.set(i, typeof init === 'function' ? init() : init)
      return [vals.get(i), (v) => { vals.set(i, typeof v === 'function' ? v(vals.get(i)) : v) }]
    },
    useRef(init) {
      const i = ri++
      if (!(i in refs)) refs[i] = { current: init }
      return refs[i]
    },
    useEffect(fn, deps) { effects.push({ fn, deps }) },
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    begin() { si = 0; ri = 0; effects = [] },
    effects: () => effects,
  }
}

async function mount(seed = {}) {
  const react = liveReact(seed)
  const loaded = []
  const window = { __ModuleLoader__: { load(spec) { loaded.push(spec) } } }
  const document = {
    querySelector: () => null,
    createElement: () => ({ setAttribute() {}, textContent: '' }),
    head: { appendChild() {} },
  }
  const req = (id) => {
    if (id === 'react') return react
    throw new Error(`unexpected require: ${id}`)
  }
  new Function('window', 'require', 'document', SRC)(window, req, document)
  const ex = loaded[0].factory(req)
  const render = () => { react.begin(); return ex.FishSection() }
  // 自动保存那一个 effect：依赖以 [cfgSig, state] 开头（后面再多一个依赖也认得出）
  const runAutosave = () => {
    const e = react.effects().find((x) => Array.isArray(x.deps) && x.deps.length >= 2
      && typeof x.deps[0] === 'string' && x.deps[0].startsWith('{') && x.deps[1] === seed.state)
    assert.ok(e, '要能认出自动保存那个 effect')
    e.fn()
  }
  const runLoad = async () => {
    // 读盘那一个 effect：useEffect(() => { load() }, [load])，load 是 useCallback 过的 async function
    const e = react.effects().find((x) => Array.isArray(x.deps) && x.deps.length === 1
      && typeof x.deps[0] === 'function' && x.deps[0].constructor.name === 'AsyncFunction')
    assert.ok(e, '要能认得读盘那一个 effect')
    await e.deps[0]()
  }
  const runTabLoad = async () => {
    const e = react.effects().find((x) => Array.isArray(x.deps) && x.deps.length === 2
      && typeof x.deps[0] === 'string' && typeof x.deps[1] === 'function')
    assert.ok(e, '要能认出页签取数那个 effect')
    await e.deps[1](e.deps[0])
  }
  return { render, runAutosave, runLoad, runTabLoad, effects: () => react.effects() }
}

/** 假的同源接口：没登记的路径一律 404。 */
function stubFetch(routes) {
  const prev = globalThis.fetch
  globalThis.fetch = async (url, opts = {}) => {
    const path = String(url).replace(/^\/dsh-fish/, '')
    const key = Object.keys(routes).find((k) => path === k || path.startsWith(`${k}?`))
    if (!key) return { ok: false, status: 404, json: async () => ({ error: 'not found' }) }
    const body = typeof routes[key] === 'function' ? routes[key](path, opts) : routes[key]
    // 想造一个失败的接口：route 回 { __status: 500 }
    if (body && typeof body === 'object' && body.__status) {
      return { ok: body.__status < 400, status: body.__status, json: async () => ({ error: 'boom' }) }
    }
    return { ok: true, status: 200, json: async () => body }
  }
  return () => { globalThis.fetch = prev }
}

function textOf(node, out = []) {
  if (node == null || node === false) return out
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
  if (Array.isArray(node)) { for (const n of node) textOf(n, out); return out }
  if (node.children) for (const c of node.children) textOf(c, out)
  return out
}
const text = (node) => textOf(node).join('')

function findAll(node, pred, out = []) {
  if (node == null || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const n of node) findAll(n, pred, out); return out }
  if (pred(node)) out.push(node)
  for (const c of node.children || []) findAll(c, pred, out)
  return out
}
const hasClass = (n, c) => String(n?.props?.className || '').split(/\s+/).includes(c)

/** 一个设置项（Num / Sel / Toggle / Text / TimeRange）：按控件上的名字找。 */
function field(tree, label) {
  const hit = findAll(tree, (n) => hasClass(n, 'fld')
    && findAll(n, (x) => hasClass(x, 'flabel') && text(x) === label).length > 0)
  assert.equal(hit.length, 1, `页面上要正好有一个叫「${label}」的设置项`)
  return hit[0]
}
const hintOf = (tree, label) => text(findAll(field(tree, label), (x) => hasClass(x, 'fhint'))[0])

/** 一张卡（group / groupFull）：按标题找，返回 { note, all } */
function card(tree, title) {
  const hit = findAll(tree, (n) => hasClass(n, 'card')
    && n.children.some((c) => c && c.type === 'h3' && text(c) === title))
  assert.equal(hit.length, 1, `页面上要正好有一张叫「${title}」的卡`)
  const c = hit[0]
  const p = c.children.find((x) => x && x.type === 'p' && hasClass(x, 'hint'))
  return { note: p ? text(p) : '', all: text(c), node: c }
}

/** 状态卡里一行「名称 — 值 ⓘ」的值和悬停说明 */
function row(tree, name) {
  const hit = findAll(tree, (n) => n.type === 'div' && n.children.length >= 2
    && n.children[0]?.type === 'span' && text(n.children[0]) === name)
  assert.ok(hit.length >= 1, `状态卡里要有「${name}」这一行`)
  const r = hit[0]
  const tip = findAll(r, (x) => typeof x.props?.title === 'string' && x.props.title)[0]
  return { value: text(r.children[1]).replace(/ⓘ$/, ''), tip: tip ? tip.props.title : '' }
}

function button(tree, label) {
  const hit = findAll(tree, (n) => n.type === 'button' && text(n) === label)
  assert.ok(hit.length >= 1, `页面上要有「${label}」这颗按钮`)
  return hit[0]
}

/** 页签栏上方那条 note（<pre class="ok">） */
const noteOf = (tree) => findAll(tree, (n) => n.type === 'pre' && hasClass(n, 'ok')).map(text).join('\n')

function stateWith(extra = {}) {
  return {
    day: 12, growthDays: 30, stage: 2, stageName: '自主', stageForced: false,
    pendingGate: 'autonomy', name: null, beliefCount: 3, absenceDays: 0,
    counts: { utterance: 5, chat: 2, revise: 1, refusal: 1, reunion: 0, total: 9, meta: 4 },
    quality: {
      stability: { score: 0.4, sample: 10, k: 1, beliefs: 3, visible: 3 },
      consistency: { score: 0.6, pairs: 4 },
      novelty: { score: 0.5, recent: 2, older: 3 },
    },
    config: { window: ['20:00', '23:00'], daily: { events: 1, questions: 1 }, diary: {}, absenceAfterDays: 3 },
    ...extra,
  }
}

// ---------------------------------------------------------------------------
// 成长页 / 状态卡：阶段与瓶颈
// ---------------------------------------------------------------------------

test('阶段说明写明成长期满后没过的瓶颈会放行，不再只说「要自己突破」', async () => {
  const { render } = await mount({ state: stateWith() })
  const tip = row(render(), '当前阶段').tip
  assert.match(tip, /成长期满后没过的自动放行/, `当前阶段的悬停说明：${tip}`)
  assert.doesNotMatch(tip, /但每个瓶颈要自己突破/, '只说要自己突破，等于说永远卡着')
})

test('第四阶段没有瓶颈：阶段卡说清楚整合是按天数进的', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'grow' })
  const c = card(render(), '四个阶段与三道瓶颈')
  assert.ok(c.all.includes('整合没有瓶颈'), `阶段卡：${c.all}`)
  // 用户定的四行一字不动
  assert.ok(c.all.includes('4 整合 · 回顾过去经历，有意识地发现自己的改变'))
})

// ---------------------------------------------------------------------------
// 成长页：主动搭话、主观能动性、兴趣、空醒、字数、时段
// ---------------------------------------------------------------------------

test('主观能动性：劲儿按时间攒，只在醒的时段里看，桌上没东西不开', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'grow' })
  const note = card(render(), '主观能动性').note
  assert.doesNotMatch(note, /桌上越有可说的东西，攒得越快/, '桌上的东西是一次性加一点，不是越攒越快')
  assert.match(note, /她醒着的时间段/, '要说只在醒的时段里看')
  assert.match(note, /半小时/, '要说多久看一次')
  assert.match(note, /桌上也有东西，才自己开一轮/, '空桌不开要写出来')
})

test('主动搭话：开不开这一轮由闸门定，开了以后说不说才由她', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'grow' })
  const note = card(render(), '主动搭话').note
  assert.doesNotMatch(note, /那是她的判断/, `开不开一轮不是她判断的：${note}`)
  assert.match(note, /开了之后说不说，由她/)
})

test('兴趣：桌上摆的东西写全，关掉以后主动搭话照样能开', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'grow' })
  const note = card(render(), '兴趣').note
  assert.doesNotMatch(note, /你回没回/, '回音只看你后来来没来过，不看回没回')
  assert.doesNotMatch(note, /她只会按时被叫醒/, '主动搭话不读这个开关')
  assert.match(note, /手上没有的东西/, '够不着的、撞过墙的也会摆')
  assert.match(note, /主动搭话开不开一轮不看这个开关/)
})

test('空醒：写出真正的触发条件，摆旧句子的那种不归这个开关', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'grow' })
  const hint = hintOf(render(), '醒着没事时，自己找点事做')
  assert.doesNotMatch(hint, /桌上也没有东西/, `触发条件不是「桌上没东西」：${hint}`)
  assert.match(hint, /过去 7 天她一件自己的事都没做/)
  assert.match(hint, /归「兴趣」管/)
})

test('字数上限只加在事件卡和 /say 递进来的话上', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'grow' })
  const hint = hintOf(render(), '她一轮最多写多少字')
  assert.doesNotMatch(hint, /对随后的对话生效/, `会话里直接聊不带长度要求：${hint}`)
  assert.match(hint, /事件卡/)
  assert.match(hint, /主动搭话那一轮不带/)
})

test('醒的时段：说清哪些会自己醒、过了结束时间不再醒、哪些随时能叫醒', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'grow' })
  const hint = hintOf(render(), '她醒着的时间段')
  assert.match(hint, /定时醒来、空醒、主动搭话/, `说明：${hint}`)
  assert.match(hint, /过了结束时间，她不会再自己醒/)
  assert.match(hint, /任何时间都能把她叫醒/)
  assert.doesNotMatch(hint, /20:00–23:00/, '不再说会被静默换回默认值')
})

test('醒的时段：起止填成同一时刻就地报错，并告诉用户全天怎么写', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'grow', wakeSegs: [['08:00', '08:00']] })
  const box = text(field(render(), '她醒着的时间段'))
  assert.match(box, /开始和结束不能是同一时刻/)
  assert.match(box, /要全天，请设 00:00–23:59/)
})

test('醒的时段可以多加一段：两段各自独立，删掉只剩一段', async () => {
  const { render, react } = await mount({ state: stateWith(), tab: 'grow' })
  const before = text(render())
  assert.match(before, /再加一段/)
  assert.doesNotMatch(before, /删掉这段/, '只有一段时不给删')
})

// ---------------------------------------------------------------------------
// 状态页
// ---------------------------------------------------------------------------

test('互动计数：改口里修正、确认也算', async () => {
  const { render } = await mount({ state: stateWith() })
  const tip = row(render(), '互动计数').tip
  assert.match(tip, /推翻或修正/, `互动计数的口径：${tip}`)
  assert.match(tip, /确认还成立也算一次/)
})

test('一致：说清只比字面，不判断矛盾', async () => {
  const { render } = await mount({ state: stateWith() })
  const tip = row(render(), '一致').tip
  assert.doesNotMatch(tip, /打不打架/, `它量的不是矛盾：${tip}`)
  assert.match(tip, /字面/)
})

test('新鲜：只数她自己写下的话，侧栏里聊过天也不算', async () => {
  const quiet = stateWith({ quality: { ...stateWith().quality, novelty: { score: 0, recent: 0, older: 3 } } })
  const { render } = await mount({ state: quiet })
  const r = row(render(), '新鲜')
  assert.equal(r.value, '最近一周没写下自己的话', '一周里只聊过天时，不能说成「没说过话」')
  assert.match(r.tip, /对话里回你的不算/)
})

test('规则约束：条件够了不等于一定会提，驳回到上限后不再写「等她开口」', async () => {
  const rules = {
    pending: null,
    offersOn: true,
    layers: [{ name: '成长层', mutable: true, note: '可以自己申请。', rules: [{ id: 'r1', title: '试一件新事', inPrompt: true }] }],
    status: [{ id: 'r1', active: false, ready: true }],
  }
  const { render } = await mount({ state: stateWith(), rules })
  const tree = render()
  const line = findAll(tree, (n) => n.type === 'div' && text(n).startsWith('· 试一件新事'))[0]
  assert.ok(line, '规则那一行要在')
  assert.doesNotMatch(text(line), /等她开口/, `${text(line)}`)
  assert.match(text(line), /条件够了/)
  const tip = String(line.props.title || '')
  assert.match(tip, /驳回到上限/, '悬停要说清什么时候不会再提')
  // 挂在一条规则上，说的就是这一条：不写成「条件够了的」那一类。
  // 到期日（证据日加 1–3 天）可能已经过了，那就是下一次醒来就提，不写「过几天」。
  assert.match(tip, /^条件够了，她之后醒来时会提一次申请/, `悬停：${tip}`)
  assert.doesNotMatch(tip, /过几天/, `到期日可能已经过了：${tip}`)

  // 悬停要按这条规则现在的处境说，不能一律写「过几天会提」
  const tipFor = async (over) => {
    const app = await mount({ state: stateWith(), rules: { ...rules, ...over } })
    const l = findAll(app.render(), (n) => n.type === 'div' && text(n).startsWith('· 试一件新事'))[0]
    return String(l?.props?.title || '')
  }
  // 申请已经挂在卡上
  const pendingTip = await tipFor({
    pending: { id: 'o3', rule: 'r1', why: '我想试试「试一件新事」这件事。' },
    status: [{ id: 'r1', active: false, ready: true, pending: 'o3' }],
  })
  assert.doesNotMatch(pendingTip, /醒来时会提/, `已经提了还说之后会提：${pendingTip}`)
  assert.match(pendingTip, /在上面等你答/)
  // 已经驳回两次（到上限）
  const capTip = await tipFor({
    history: [
      { id: 'o1', rule: 'r1', verdict: 'reject' },
      { id: 'o2', rule: 'r1', verdict: 'reject' },
    ],
  })
  assert.doesNotMatch(capTip, /醒来时会提/, `到上限了还说之后会提：${capTip}`)
  assert.match(capTip, /已经驳回到上限，她不会再自动提/)
  // 申请通道关着
  const offTip = await tipFor({ offersOn: false })
  assert.match(offTip, /申请通道现在关着，她不会自动提/, `通道关着：${offTip}`)
})

test('驳回上限：界面数到的次数和调度器用的冷却档数是同一个数', async () => {
  // 悬停和回执里的「驳回到上限（N 次）」是前端按历史数的；调度器拿 offerLimits(config) 的 retryDays，
  // 驳回次数到了档数就不再自动提（offerDueDay 回 null）。哪边改了档数，这里要红。
  const { offerLimits } = await import('../lib/unlock.js')
  const max = offerLimits({}).retryDays.length
  for (const cooldownDays of [1, 3, 30, 'x']) {
    assert.equal(offerLimits({ rules: { cooldownDays } }).retryDays.length, max,
      `cooldownDays=${cooldownDays} 只改天数，不改档数`)
  }
  const tipAfter = async (rejects) => {
    const rules = {
      pending: null,
      offersOn: true,
      layers: [{ name: '成长层', mutable: true, note: '可以自己申请。', rules: [{ id: 'r1', title: '试一件新事', inPrompt: true }] }],
      status: [{ id: 'r1', active: false, ready: true }],
      history: Array.from({ length: rejects }, (_, i) => ({ id: `o${i}`, rule: 'r1', verdict: 'reject' })),
    }
    const app = await mount({ state: stateWith(), rules })
    const l = findAll(app.render(), (n) => n.type === 'div' && text(n).startsWith('· 试一件新事'))[0]
    return String(l?.props?.title || '')
  }
  const below = await tipAfter(max - 1)
  assert.match(below, new RegExp(`驳回到上限（${max} 次）之后就不会再自动提`), `差一次到上限：${below}`)
  assert.doesNotMatch(below, /已经驳回到上限/, `差一次到上限：${below}`)
  const at = await tipAfter(max)
  assert.match(at, /已经驳回到上限，她不会再自动提/, `驳回了 ${max} 次：${at}`)
})

test('裁决她的申请之后有回执', async () => {
  const pending = { id: 'o1', rule: 'r1', why: '我想试试「试一件新事」这件事。不是现在就要，是想问问你。' }
  const rules = { pending, offersOn: true, layers: [], status: [] }
  // 第二次驳回就到上限了（unlock.js 的 offerLimits 只有两档冷却）
  const once = { ...rules, history: [{ id: 'o0', rule: 'r1', verdict: 'reject' }, { id: 'o1', rule: 'r1', verdict: 'pending' }] }
  for (const [label, rs, want, not] of [
    ['可以', rules, /答应了/],
    ['这次不行', rules, /记下了「这次不行」。条件还够的话，过几天她可能再提一次；再驳回 1 次就不再自动提/],
    ['这次不行', once, /这条已经驳回到上限，以后她不会再自动提了/, /过几天她可能再提一次/],
    ['这次不行', { ...rules, offersOn: false }, /申请通道现在关着，她不会再自动提/, /过几天她可能再提一次/],
  ]) {
    const s = stateWith()
    const restore = stubFetch({ '/decide': { ok: true }, '/state': s })
    try {
      const app = await mount({ state: s, rules: rs })
      await button(app.render(), label).props.onClick()
      const note = noteOf(app.render())
      assert.match(note, want, `点「${label}」之后的回执：${note || '（没有）'}`)
      if (not) assert.doesNotMatch(note, not, `这一次之后不会再提了：${note}`)
    } finally { restore() }
  }
})

test('B 站登录提示卡：只有发评论和回复必须登录', async () => {
  const { render } = await mount({ state: stateWith(), ow: { hasCookie: false } })
  const c = card(render(), '还没存 B 站登录')
  assert.doesNotMatch(c.all, /看视频画面、读评论、回评都要用到它/, `读热评、看画面不带 cookie 也会去做：${c.all}`)
  assert.match(c.all, /发评论和回复要用到它/)
  // 看画面没有 cookie 也会去取，可直链缺登录态可能拉不到：不能说看画面用不着它
  assert.match(c.all, /看画面没有它也会试着取，但不一定取得到/, `${c.all}`)
})

test('页头的数叫「记录」，悬停不再把日记算进去', async () => {
  const s = stateWith()
  const { render } = await mount({ state: s, tab: 'memory', mem: { events: s.counts.total, diaries: 2 } })
  const tree = render()
  const sub = findAll(tree, (n) => n.type === 'p' && hasClass(n, 'sub'))[0]
  assert.ok(sub, '页头那行要在')
  assert.ok(text(sub).includes(`记录 ${s.counts.total} 条`), `页头：${text(sub)}`)
  assert.ok(!text(sub).includes('她记下'), '对话里回的话、她读到的别人说法都在这个数里，不只是她记下的')
  assert.match(sub.props.title, /日记写在文件里/, `页头悬停：${sub.props.title}`)
  assert.doesNotMatch(sub.props.title, /她自己写的判断、留话、日记/, '日记不在这个数里')
  // 记忆页那一行说的是同一个数，叫法要对得上
  const memRow = findAll(tree, (n) => typeof n.props?.title === 'string' && text(n).startsWith('· 记录：'))[0]
  assert.ok(memRow, '记忆页「记录」那一行要在')
  assert.match(memRow.props.title, /页头的「记录」/)
})

// ---------------------------------------------------------------------------
// 上网页
// ---------------------------------------------------------------------------

test('每次翻几条：挑中的都整条取来，不是她挑着细读', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'bili' })
  const hint = hintOf(render(), '每次翻几条')
  assert.doesNotMatch(hint, /想读的才会细读/, `说明：${hint}`)
  assert.match(hint, /整条取来/)
})

test('评论区那颗开关只管记不记那一句，热评照样给她读', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'bili' })
  const tree = render()
  assert.equal(findAll(tree, (n) => hasClass(n, 'flabel') && text(n) === '把评论区的话也给她读').length, 0,
    '关掉也读得到热评，开关不能叫「给她读」')
  const hint = hintOf(tree, '记下评论区的一句话')
  assert.match(hint, /热评照样跟着视频给她读/)
  // 记下的那句不只摆进自我描述，还会让「你今天在评论区读到一个人写…」那张事件卡出得来（events.js 的 someone_said）
  assert.match(hint, /事件卡/, `关掉的后果要说全：${hint}`)
  assert.doesNotMatch(hint, /关掉只是不再记这一句/, '关掉连那张卡和自我描述里那一行也没了，不只是少记一句')
  assert.match(hint, /已经记下的那句最多再摆 7 天/, '已经记下的不会因为关掉就立刻消失')
  assert.match(hint, /每条读几条热评/, '真想不让她读，要指到管热评的那一项')
})

test('up 主黑名单是你填的，她没有拉黑的工具', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'bili' })
  const hint = hintOf(render(), 'up主黑名单')
  assert.doesNotMatch(hint, /已被大肥鱼拉黑/, `说明：${hint}`)
  assert.match(hint, /她自己拉黑不了/)
})

test('领养人验证：@ 用昵称、uid 认回复；没存的会被重读换掉', async () => {
  const ow = { hasCookie: true, hasCsrf: true, account: { mid: 4242, name: '小号' } }
  const { render } = await mount({ state: stateWith(), tab: 'bili', ow, owMid: '4242', owName: '小号' })
  const tree = render()
  const c = card(tree, '领养人验证')
  assert.doesNotMatch(c.note, /存 cookie、点测试都不会改这两格/, `「保存 cookie」会顺带提交这两格：${c.note}`)
  assert.match(c.note, /uid 用来认出你在她评论下的回复/)
  assert.match(c.note, /换回已存的值/)
  assert.doesNotMatch(c.all, /改成你要 @ 的 uid/, '@ 只用昵称')
  const testHint = findAll(tree, (n) => n.type === 'span' && hasClass(n, 'hint') && text(n).startsWith('测试只查'))[0]
  assert.ok(testHint, '测试键旁边那句要在')
  assert.match(text(testHint), /没存的会换回已存的值/)
})

test('查多久的记录：数的是有记录的日子，选 1 不叫「今天」', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'bili' })
  const f = field(render(), '查多久的记录')
  const options = findAll(f, (n) => n.type === 'option').map(text)
  assert.ok(!options.includes('今天'), `选 1 列的是最近一个有记录的日子，不一定是今天：${options.join(' / ')}`)
  assert.ok(options.includes('7 个有记录的日子'), `选项：${options.join(' / ')}`)
  assert.match(text(findAll(f, (x) => hasClass(x, 'fhint'))[0]), /不按日历/)
})

// ---------------------------------------------------------------------------
// 记忆页
// ---------------------------------------------------------------------------

test('换新会话带过去的是最近几轮原话，不是核心认知', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'memory' })
  const hint = hintOf(render(), '聊满多少轮换新会话')
  assert.doesNotMatch(hint, /核心认知和初始信息/, `说明：${hint}`)
  assert.match(hint, /最近几轮原话/)
})

// 2026-11-11（外部用户反馈）：带几轮要能自己调，0 得说清楚是不带 —— 否则
// 填 0 的人会以为「省一点」，实际是换完窗口一句旧话都接不上。
test('换新会话时最多带几轮原话：有自己的说明，写 0 等于不带', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'memory' })
  const hint = hintOf(render(), '换新会话时最多带几轮原话')
  assert.match(hint, /原话/)
  assert.match(hint, /0 = 不带/)
  assert.match(hint, /2000 字/)
})

test('记得很牢不是永远：90 天没碰会掉档，身份段只列 3 条', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'memory', mem: { events: 3, diaries: 0 } })
  const c = card(render(), '她记得多少')
  assert.doesNotMatch(c.all, /固定只代表她忘不掉/, '固定会掉档，也可能被挤出身份段')
  assert.match(c.all, /90 天没再被提起或检验/)
  assert.match(c.all, /最多列 3 条/)
})

// ---------------------------------------------------------------------------
// 保存失败框：越界报错里的名字、标题那句话
// ---------------------------------------------------------------------------

/** 往一个数字框里打一个越界的数，跑一次自动保存，返回失败框里的字（带上 app，好接着点别的）。 */
async function typeOutOfRangeApp(tab, label) {
  const s = stateWith()
  const app = await mount({ state: s, tab })
  app.render()
  app.runAutosave() // 首屏只记基线
  const input = findAll(field(app.render(), label), (n) => n.type === 'input' && n.props.type === 'number')[0]
  assert.ok(input, `「${label}」要是一个数字框`)
  input.props.onChange({ target: { value: String(Number(input.props.max) + 1) } })
  app.render()
  app.runAutosave()
  const box = findAll(app.render(), (n) => n.type === 'div' && hasClass(n, 'err'))[0]
  assert.ok(box, `「${label}」越界之后要出保存失败框`)
  return { box: text(box), app }
}
const typeOutOfRange = async (tab, label) => (await typeOutOfRangeApp(tab, label)).box
const errBox = (tree) => text(findAll(tree, (n) => n.type === 'div' && hasClass(n, 'err'))[0] || '')

test('数字越界时，报错里的名字和控件上的一样', async () => {
  for (const [tab, label] of [
    ['grow', '成长周期'],
    ['grow', '冷落天数'],
    ['grow', '她一轮最多写多少字'],
    ['grow', '回头想间隔'],
    ['grow', '总共留几条自述'],
    ['bili', '最短时长'],
    ['bili', '两次请求最少隔多久'],
    ['bili', '随机多等'],
    ['bili', '每天回复几条'],
    ['memory', '聊满多少轮换新会话'],
    ['memory', '身份段字数'],
  ]) {
    const box = await typeOutOfRange(tab, label)
    assert.ok(box.includes(`「${label}（`), `改的是「${label}」，报错要用同一个名字：${box}`)
  }
})

test('数字越界进了失败框，就别再说「不是你填错了」；之后别的保存失败，照这一次的原因说', async () => {
  const { box, app } = await typeOutOfRangeApp('grow', '冷落天数')
  assert.doesNotMatch(box, /不是你填错了/, `这次确实是数填错了：${box}`)
  assert.match(box, /超出了允许的范围/)

  // 越界的数还停在框里，这时点一个单独提交的开关、偏偏断网：
  // 失败框要按这一次失败的原因说，不能还说「数超出范围」。
  const prev = globalThis.fetch
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
  try {
    const sw = findAll(field(app.render(), '让她自己攒这股劲'), (n) => n.type === 'button' && n.props.role === 'switch')[0]
    assert.ok(sw, '「让她自己攒这股劲」要是一个开关')
    sw.props.onClick()
    await new Promise((r) => setTimeout(r, 20))
  } finally { globalThis.fetch = prev }
  const after = errBox(app.render())
  assert.match(after, /Failed to fetch/, `失败框要换成这一次的失败：${after}`)
  assert.doesNotMatch(after, /超出了允许的范围/, `这一次是断网，不是数填错了：${after}`)
  assert.match(after, /这一项没存上/)
})

test('越界的数改回原来存的值，失败框自己收起来', async () => {
  // 最常见的路：多打一位、再删掉。改回的正好是盘上的值，自动保存不会再写一次，
  // 框要是还挂着「超出了允许的范围…改回就会自动再存」，说的就不对了。
  const s = stateWith()
  const app = await mount({ state: s, tab: 'grow' })
  app.render()
  app.runAutosave() // 首屏只记基线
  const inputOf = () => findAll(field(app.render(), '冷落天数'), (n) => n.type === 'input' && n.props.type === 'number')[0]
  const saved = String(inputOf().props.value)
  const posts = []
  const restore = stubFetch({ '/config': (path, opts) => { posts.push(opts.body); return { ok: true } } })
  try {
    inputOf().props.onChange({ target: { value: String(Number(inputOf().props.max) + 1) } })
    app.render()
    app.runAutosave()
    assert.match(errBox(app.render()), /超出了允许的范围/, '先得出越界的失败框')
    inputOf().props.onChange({ target: { value: saved } })
    app.render()
    app.runAutosave()
    assert.equal(errBox(app.render()), '', `数已经改回 ${saved}，失败框还在：${errBox(app.render())}`)
    assert.equal(posts.length, 0, '改回的就是盘上的值，不用再写一次')
  } finally { restore() }
})

test('越界的数还在框里时，别的开关存上了，失败框接着说那个数', async () => {
  // 开关是单独提交的，存上的只是开关；越界的那个数没写盘，自动保存那边也不会再查一次。
  const { app } = await typeOutOfRangeApp('grow', '冷落天数')
  const posts = []
  const restore = stubFetch({ '/config': (path, opts) => { posts.push(JSON.parse(opts.body)); return { ok: true } } })
  try {
    const sw = findAll(field(app.render(), '让她自己攒这股劲'), (n) => n.type === 'button' && n.props.role === 'switch')[0]
    assert.ok(sw, '「让她自己攒这股劲」要是一个开关')
    await sw.props.onClick()
    await new Promise((r) => setTimeout(r, 20))
  } finally { restore() }
  assert.equal(posts.length, 1, '只发出开关那一次')
  assert.ok(!('absenceAfterDays' in posts[0]), `开关那次不带冷落天数：${JSON.stringify(posts[0])}`)
  const box = errBox(app.render())
  assert.match(box, /超出了允许的范围/, `冷落天数还没存上，失败框不能跟着开关一起消失：${box || '（没有失败框）'}`)
  assert.ok(box.includes('「冷落天数（'), `说的还是那个数：${box}`)
})

// ---------------------------------------------------------------------------
// 住所页、数据页
// ---------------------------------------------------------------------------

test('她的请求：放一天没人答会自动记成以后再说，之后还能再答一次（2026-12-06，用户 m01762）', async () => {
  const { render } = await mount({ state: stateWith(), tab: 'home' })
  const note = card(render(), '她的请求').note
  assert.match(note, /24 小时没人答的会自动记成「以后再说」/, `说明：${note}`)
  assert.match(note, /之后还能再答一次/)
  assert.match(note, /不能改了/, '已经答过「可以/这次不行」的要说清不能改')
})

test('她的请求：「以后再说」结的那张卡还能再答，答过的不给入口（2026-12-06，用户 m01762）', async () => {
  const later = { id: 'ask_1', question: '想要一个能读 PDF 的工具', verdict: 'later', done: false }
  const doneOne = { id: 'ask_2', question: '想换一个作息', verdict: 'reject', done: false }
  const { render } = await mount({
    state: stateWith(),
    tab: 'home',
    asks: { pending: [], items: [later, doneOne] },
  })
  const html = render()
  const cardText = card(html, '她的请求').all
  assert.ok(cardText.includes('改一下：'), '「以后再说」那张要给重新答的入口')
  assert.equal((cardText.match(/改一下：/g) || []).length, 1, '答过「这次不行」的不给入口')
})

test('这事已经过去了：第一下只把话说明白，按了确定才记账', async () => {
  // 2026-11-20 用户 m00849：不加撤销，改成二次确认——先把这一笔记什么、记完她会怎样说清楚。
  const ask = { id: 'ask_1', question: '想要一个能读 PDF 的工具', verdict: null, done: false }
  const posted = []
  const restore = stubFetch({
    '/ask': (path, opts) => {
      if (opts && opts.method === 'POST') { posted.push(JSON.parse(opts.body)); return { ok: true } }
      return { pending: [], items: [ask] }
    },
  })
  try {
    const app = await mount({ state: stateWith(), tab: 'home', asks: { pending: [], items: [ask] } })
    const first = card(app.render(), '她的请求')
    assert.ok(first.all.includes('这事已经过去了'), `按钮：${first.all}`)
    assert.ok(!first.all.includes('这件事已经解决了'), '不再替她宣布「这件事已经解决了」')
    button(first.node, '这事已经过去了').props.onClick()
    const second = card(app.render(), '她的请求').all
    assert.equal(posted.length, 0, '点第一下不该写账')
    assert.match(second, /后来的结局/)
    assert.match(second, /这一笔也撤不回来/)
    assert.match(second, /确定这件事已经为她解决了吗/)
    button(app.render(), '确定，这事已经过去了').props.onClick()
    for (let i = 0; i < 8 && !posted.length; i += 1) await Promise.resolve()
    assert.deepEqual(posted, [{ action: 'done', askId: 'ask_1' }])
  } finally { restore() }
})

test('已经过去的那张卡：状态字换了，也不再出按钮', async () => {
  const ask = { id: 'ask_9', question: '想换个作息', verdict: 'later', done: true }
  const { render } = await mount({ state: stateWith(), tab: 'home', asks: { pending: [], items: [ask] } })
  const c = card(render(), '她的请求')
  assert.ok(c.all.includes('已经过去'), `状态字：${c.all}`)
  assert.equal(findAll(c.node, (n) => n.type === 'button' && text(n) === '这事已经过去了').length, 0)
  assert.ok(!c.all.includes('已经解决'), '状态字不再说「已经解决」')
})

test('第三个选项不再被记成一句空的「以后再说」：点中的原文跟着走（用户 m03230）', async () => {
  const ask = { id: 'ask_c', question: '那条评论是我去删还是你来？', options: ['可以', '这次不行', '我来改'], verdict: null, done: false }
  const posted = []
  const restore = stubFetch({
    '/ask': (path, opts) => {
      if (opts && opts.method === 'POST') { posted.push(JSON.parse(opts.body)); return { ok: true } }
      return { pending: [ask], items: [] }
    },
  })
  try {
    const app = await mount({ state: stateWith(), tab: 'home', asks: { pending: [ask], items: [] } })
    button(app.render(), '我来改').props.onClick()
    for (let i = 0; i < 8 && !posted.length; i += 1) await Promise.resolve()
    assert.deepEqual(posted, [{ action: 'answer', askId: 'ask_c', verdict: 'later', reason: '我来改' }])
    // 2026-12-18（审计 3F G24-09）：补答现在有防重入，等第一次请求收尾再点第二次。
    await new Promise((r) => setTimeout(r, 0))
    posted.length = 0
    button(app.render(), '以后再说').props.onClick()
    for (let i = 0; i < 8 && !posted.length; i += 1) await Promise.resolve()
    assert.deepEqual(posted, [{ action: 'answer', askId: 'ask_c', verdict: 'later', reason: '' }], '真的「以后再说」不该带原文')
  } finally { restore() }
})

test('重开、重新搭一间之后，指到「状态」页的「现在叫醒大肥鱼」', async () => {
  // 重置卡本身
  {
    const { render } = await mount({ state: stateWith(), tab: 'data' })
    const c = card(render(), '重置大肥鱼')
    assert.doesNotMatch(c.all, /再点一下「叫醒大肥鱼」/, '按钮叫「现在叫醒大肥鱼」，而且不在这一页')
    assert.match(c.all, /到「状态」页点一下「现在叫醒大肥鱼」/)
  }
  // 重开之后的回执
  {
    const s = stateWith()
    const restore = stubFetch({ '/reset': { ok: true, movedTo: 'dsh-fish-backups/old' }, '/state': s })
    try {
      const app = await mount({ state: s, tab: 'data', resetAsk: true })
      await button(app.render(), '确定，重开').props.onClick()
      const note = noteOf(app.render())
      assert.doesNotMatch(note, /上面的「叫醒大肥鱼」/, `回执：${note}`)
      assert.match(note, /到「状态」页点一下「现在叫醒大肥鱼」/)
    } finally { restore() }
  }
  // 本来就没有档时重开：服务端回 movedTo 为空，note 里是它自己那句（按钮名字是旧的）。
  // 回执不拿它当开头，免得一条回执里叫醒的说法出现两遍、两个名字。
  {
    const s = stateWith()
    const serverNote = '旧的一切已经封存，旧会话移进「已归档」。新的一局已经开好；点一下「叫醒大肥鱼」，侧栏里才会出现那条会话。'
    const restore = stubFetch({ '/reset': { ok: true, movedTo: '', note: serverNote }, '/state': s })
    try {
      const app = await mount({ state: s, tab: 'data', resetAsk: true })
      await button(app.render(), '确定，重开').props.onClick()
      const note = noteOf(app.render())
      assert.match(note, /^已重开。/, `回执：${note}`)
      assert.doesNotMatch(note, /点一下「叫醒大肥鱼」/, `回执里夹着旧按钮名：${note}`)
      assert.equal(note.split('现在叫醒大肥鱼').length - 1, 1, `叫醒那一步只说一遍：${note}`)
    } finally { restore() }
  }
  // 会话被收起来之后「重新搭一间」的回执
  {
    const s = stateWith({ home: { status: 'archived' } })
    const restore = stubFetch({ '/home/rebuild': { ok: true, woke: false }, '/state': s })
    try {
      const app = await mount({ state: s, tab: 'data' })
      await button(app.render(), '重新搭一间').props.onClick()
      const note = noteOf(app.render())
      assert.doesNotMatch(note, /点一下上面的/, `回执：${note}`)
      assert.match(note, /到「状态」页点一下「现在叫醒大肥鱼」/)
    } finally { restore() }
  }
})

test('重开成功之后这一屏要重新读一遍盘：看过的视频、账本行数都从 0 开始（2026-12-02，外部反馈）', async () => {
  // 用户报的原话：重置之后看视频的历史记录不会更新。
  // 数据其实已经随整个目录搬进 dsh-fish-backups/reset-*，/history 也早回空了；
  // 坏在界面上这张卡是 load() 灌的，而 load() 只在打开设置页时跑一次——
  // 重置成功却不再读一遍，用户看到的就是「重置没生效」。
  const s = stateWith()
  const seen = { history: 0, resetGet: 0 }
  const restore = stubFetch({
    '/reset': (path, opts) => {
      if (opts && opts.method === 'POST') return { ok: true, movedTo: 'dsh-fish-backups/reset-20261202-180000' }
      seen.resetGet += 1
      // 第一次（重置前）账本两千多行；第二次（重置后）该是空的
      return seen.resetGet === 1
        ? { exists: true, events: 2440, diaries: 12, reports: 5, hasHome: true, bytes: 500000 }
        : { exists: false, events: 0, diaries: 0, reports: 0, hasHome: false, bytes: 0 }
    },
    '/state': s,
    // 读盘那一段会 await 这四条（别的都自己 catch 住了），缺一条整段就中断，
    // 走到 /reset 之前就进了 catch——那样这条用例会以「读不到重置前的账本」红。
    '/beliefs': {},
    '/diary': {},
    '/config': { config: {} },
    '/browse': {},
    '/history': () => { seen.history += 1; return { days: 14, q: '', total: 0, groups: [] } },
  })
  const flush = async () => { for (let i = 0; i < 16; i += 1) await Promise.resolve() }
  try {
    const app = await mount({ state: s, tab: 'data', resetAsk: true })
    // 假 React 的 effect 是渲染时才收集的：先渲染一次，才认得读盘那一个。
    app.render()
    await app.runLoad()
    await flush()
    button(app.render(), '上网').props.onClick()
    app.render()
    await app.runTabLoad()
    button(app.render(), '数据').props.onClick()
    app.render()
    const before = seen.history
    assert.match(card(app.render(), '重置大肥鱼').all, /账本 2440 行/, '重置前的这一份要读得到')
    await button(app.render(), '确定，重开').props.onClick()
    await flush()
    // 回执还在，没有被重新读盘冲掉
    assert.match(noteOf(app.render()), /^已重开。/, '重新读盘不该把回执挤掉')
    assert.match(card(app.render(), '重置大肥鱼').all, /账本 0 行/, '账本行数要跟着回到 0')
    button(app.render(), '上网').props.onClick()
    app.render()
    await app.runTabLoad()
    assert.ok(seen.history > before, '重置后再次进入上网页要重新拉 /history，不能复用上一局缓存')
  } finally { restore() }
})

test('升级卡：新包名的副本在 node_modules 下多一层 @ssamurias', async () => {
  const s = stateWith({ upgrade: { stale: true, why: '源目录里是 0.9.6，正在跑的却是 0.9.5', sourcePath: 'D:/src/dsh-fish' } })
  const { render } = await mount({ state: s, tab: 'data' })
  const c = card(render(), '升级没有真正装进去')
  assert.ok(c.all.includes('node_modules\\@ssamurias\\dsh-fish'), `profile 里的键是新包名时副本在这里：${c.all}`)
  assert.doesNotMatch(c.all, /删掉 node_modules\\dsh-fish/, '只删老目录名，用新包名装的人删不到')
})

test('导出报告时没有正文：别让人去点只管显示的「展开报告」', async () => {
  const reports = { dates: ['2026-11-08'], date: '2026-11-08', md: '' }
  const app = await mount({ state: stateWith(), tab: 'data', reports })
  button(app.render(), '导出报告').props.onClick()
  const note = noteOf(app.render())
  assert.ok(note, '没有正文时要说一句')
  assert.doesNotMatch(note, /展开报告/, `「展开报告」只切换显示，不取数据：${note}`)
})

// ---------------------------------------------------------------------------
// 字幕一次读多少（issue #155，2026-11-21 用户 m01746）
// ---------------------------------------------------------------------------

test('她一次读多少字幕：页面上两档可选，选完界面跟着变', async () => {
  const s = stateWith({
    config: {
      window: ['20:00', '23:00'], daily: { events: 1, questions: 1 }, diary: {}, absenceAfterDays: 3,
      bili: { enabled: true, sub: true, read: 'page' },
    },
  })
  const app = await mount({ state: s, tab: 'bili' })
  app.render()
  app.runAutosave() // 首屏只记基线

  const selOf = () => findAll(field(app.render(), '她一次读多少字幕'), (n) => n.type === 'select')[0]
  const sel = selOf()
  assert.ok(sel, '要有一个「她一次读多少字幕」的下拉')
  assert.deepEqual(sel.children.map((o) => o.props.value), ['page', 'whole'], '只有两档')
  assert.match(text(sel), /一页 2800 字/)
  assert.match(text(sel), /一次读完（单条上限 3 万字）/)
  assert.equal(sel.props.value, 'page', '盘上是一页，就显示一页')

  const hint = hintOf(app.render(), '她一次读多少字幕')
  assert.match(hint, /一小时的视频约 10 页/)
  assert.match(hint, /单条上限 3 万字，超过就退回一页页读/)
  assert.match(hint, /整篇会一次占掉几万 token/, '代价要说在人能看见的地方')

  sel.props.onChange({ target: { value: 'whole' } })
  assert.equal(selOf().props.value, 'whole', '选了整篇，界面上的值要跟着变')
})

// ---------------------------------------------------------------------------
// 每日报告的日期条：收成两行（2026-11-24，用户 m01411 / m01579）
// ---------------------------------------------------------------------------

/** 往前数 n 天，写成 YYYY-MM-DD（含当天）。 */
function daysBack(n, end = '2026-11-24') {
  const out = []
  const d = new Date(`${end}T00:00:00Z`)
  for (let i = 0; i < n; i += 1) {
    out.push(d.toISOString().slice(0, 10))
    d.setUTCDate(d.getUTCDate() - 1)
  }
  return out
}

test('每日报告：最近十天在外面，更早的收进「选一个日子」，不再铺一长条', async () => {
  const dates = daysBack(40)
  const app = await mount({ state: stateWith(), tab: 'data', reports: { dates, date: dates[0], md: '正文' } })
  const c = card(app.render(), '每日报告')
  const dateBtns = findAll(c.node, (n) => n.type === 'button' && /^\d{4}-\d{2}-\d{2}$/.test(text(n)))
  assert.deepEqual(dateBtns.map(text), dates.slice(0, 10), '只有最近十天是按钮')
  assert.equal(
    findAll(c.node, (n) => n.type === 'button' && /^(前|后)一天$/.test(text(n))).length, 0,
    '前一天 / 后一天不要了（用户 m01579）',
  )
  assert.equal(findAll(c.node, (n) => n.type === 'select').length, 0, '40 份日子不再铺成一条长下拉（用户 m01711）')
  assert.match(text(c.node), /共 40 份/, '总数写在旁边，不用数按钮')

  // 更早的收在一颗按钮后面；没展开时页面上没有月历，也不占地方。
  assert.ok(button(c.node, '选一个日子'), '更早的日子要有一个入口')
  assert.equal(findAll(c.node, (n) => n.type === 'input' && n.props.type === 'date').length, 0, '没展开时不该有月历')
  const openRow = findAll(c.node, (n) => Array.isArray(n.children) && n.children.some((x) => x && x.type === 'button' && text(x) === '选一个日子'))[0]
  assert.ok(openRow, '入口要在自己那一行里')
  assert.match(text(openRow), /近十天在上一行；更早的从这里挑/, '这一行要说明更早的日子去哪了')
})

test('每日报告：展开月历，一屏一个月，没报告的日子灰着且点不了', async () => {
  const dates = daysBack(40)  // 2026-11-24 → 2026-10-16
  const app = await mount({ state: stateWith(), tab: 'data', reports: { dates, date: dates[0], md: '正文' } })
  button(card(app.render(), '每日报告').node, '选一个日子').props.onClick()
  const c = card(app.render(), '每日报告')
  assert.match(text(c.node), /2026 年 11 月/, '先落在正在看的那个月')
  const dayBtns = findAll(c.node, (n) => n.type === 'button' && /^\d{1,2}$/.test(text(n)))
  // dates 是连着 40 天：2026-11-01…24 都有报告，25…30 没有。
  assert.deepEqual(dayBtns.map(text), Array.from({ length: 24 }, (_, i) => String(i + 1)),
    '有报告的日子才是按钮（2026-11 里是 1 到 24 号）')
  assert.ok(dayBtns.every((b) => typeof b.props.onClick === 'function'), '有报告的日子点得动')
  const grey = findAll(c.node, (n) => n.type === 'span' && hasClass(n, 'dim') && /^\d{1,2}$/.test(text(n)))
  assert.equal(grey.length, 6, '2026 年 11 月 30 天，24 天有报告，其余 6 天灰着')
  assert.ok(grey.every((s) => typeof s.props.onClick !== 'function'), '没报告的日子不该能点')
  const input = findAll(c.node, (n) => n.type === 'input' && n.props.type === 'date')[0]
  assert.ok(input, '还要能直接写哪天')
  assert.equal(input.props.defaultValue, dates[0], '日期框里先是正在看的那天')
})

test('每日报告：点月历里的日子，那天的报告直接打开，也能导出', async () => {
  const dates = daysBack(15)  // 2026-11-24 → 2026-11-10
  const restore = stubFetch({
    '/reports': (path) => {
      const date = String(path).split('date=')[1]
      return { dates, date, md: `正文 ${date}` }
    },
  })
  try {
    const app = await mount({ state: stateWith(), tab: 'data', reports: { dates, date: dates[0], md: `正文 ${dates[0]}` } })
    assert.match(text(card(app.render(), '每日报告').node), /点一个日期，那天的报告就在下面打开/, '没选之前先说清这块怎么用')
    button(card(app.render(), '每日报告').node, '选一个日子').props.onClick()
    const c = card(app.render(), '每日报告')
    const day = findAll(c.node, (n) => n.type === 'button' && text(n) === '12')[0]
    assert.ok(day, '2026-11-12 有报告，月历里要有这一格')
    day.props.onClick()
    await new Promise((r) => setTimeout(r, 0))
    const after = card(app.render(), '每日报告')
    assert.match(text(after.node), /正在看 2026-11-12/, '要说清现在看的是哪一天')
    assert.match(text(after.node), /正文 2026-11-12/, '选完就把那天的报告打开，不用再点一次「展开报告」')
    assert.ok(button(after.node, '导出报告'), '导出的还是当前这一天')
    assert.doesNotMatch(text(after.node), /2026 年 11 月/, '选完就把月历收起来，别挡着报告')
  } finally { restore() }
})

test('每日报告：直接写一个日期——没报告的那天跳到那个月，有报告的直接打开', async () => {
  const dates = daysBack(40)
  const restore = stubFetch({
    '/reports': (path) => {
      const date = String(path).split('date=')[1]
      return { dates, date, md: `正文 ${date}` }
    },
  })
  try {
    const app = await mount({ state: stateWith(), tab: 'data', reports: { dates, date: dates[0], md: `正文 ${dates[0]}` } })
    button(card(app.render(), '每日报告').node, '选一个日子').props.onClick()
    let input = findAll(card(app.render(), '每日报告').node, (n) => n.type === 'input' && n.props.type === 'date')[0]
    // 9 月一份报告都没有：不该硬打开一份空的，而是把月历翻过去——
    // 让她看见「这个月她没醒过」，而不是以为按钮坏了。
    input.props.onChange({ target: { value: '2026-09-03' } })
    const sep = card(app.render(), '每日报告')
    assert.match(text(sep.node), /2026 年 9 月/, '写到哪个月就翻到哪个月')
    const sepDays = findAll(sep.node, (n) => n.type === 'button' && /^\d{1,2}$/.test(text(n)))
    assert.equal(sepDays.length, 0, '9 月没有报告，一格能点的都没有')

    // 有报告的那天：写完直接打开。
    input = findAll(sep.node, (n) => n.type === 'input' && n.props.type === 'date')[0]
    input.props.onChange({ target: { value: dates[20] } })
    await new Promise((r) => setTimeout(r, 0))
    const after = card(app.render(), '每日报告')
    assert.match(text(after.node), new RegExp(`正在看 ${dates[20]}`), '写完就打开那一天')
    assert.match(text(after.node), new RegExp(`正文 ${dates[20]}`))
  } finally { restore() }
})


// ---------------------------------------------------------------------------
// 看过的视频：搜索 / 挑一天 / 三类分开标（2026-11-24，用户 m01923）
// ---------------------------------------------------------------------------

function histSample() {
  return {
    total: 4,
    groups: [
      { date: '2026-11-20', items: [
        { bvid: 'BV1aa411a7aa', title: '讲判断器的', up: '甲UP', how: 'watch' },
        { bvid: 'BV1bb411b7bb', title: '讲别的东西', up: '乙UP', how: 'look' },
      ] },
      { date: '2026-11-19', items: [
        { bvid: 'BV1cc411c7cc', title: '随便翻到的', up: '丙UP', how: 'browse' },
        { bvid: 'BV1dd411d7dd', title: '另一条翻到的', up: '丁UP', how: 'browse' },
      ] },
    ],
  }
}

/** 服务端那侧的形状：`?q=` 的每个词都要命中标题 / UP / BV（2026-11-24，用户 m02329）。 */
function histQ(q) {
  const sample = histSample()
  const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return { days: 14, ...sample }
  const groups = sample.groups.map((g) => ({
    date: g.date,
    items: g.items.filter((it) => {
      const hay = `${it.title} ${it.up} ${it.bvid}`.toLowerCase()
      return words.every((w) => hay.includes(w))
    }),
  })).filter((g) => g.items.length)
  return { days: 14, total: groups.reduce((n, g) => n + g.items.length, 0), groups }
}
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms))

test('看过的视频：三类分开标，搜索框只留对得上的，还能清掉', async () => {
  const stop = stubFetch({ '/history': (path) => histQ(decodeURIComponent(/[?&]q=([^&]*)/.exec(path)?.[1] || '')) })
  try {
    const app = await mount({ state: stateWith(), tab: 'bili', hist: histSample(), histDays: 14 })
    const all = text(card(app.render(), '看过的视频').node)
    assert.match(all, /看过画面/, '抽帧看过的那条要标出来')
    assert.match(all, /点开读过/, '她自己点开的单独一档')
    assert.match(all, /只是翻到过/, '自动逛翻到的单独一档')
    assert.match(all, /共 2 天 · 4 条/)

    const box = findAll(field(app.render(), '找一条'), (n) => n.type === 'input')[0]
    box.props.onChange({ target: { value: '判断器' } })
    await wait(350)  // 输入是防抖的：300ms 之后才去问
    const one = text(card(app.render(), '看过的视频').node)
    assert.match(one, /讲判断器的/)
    assert.doesNotMatch(one, /讲别的东西/, '没对上的不摆')
    assert.match(one, /对上的 1 条/, '筛选后要说清对上了几条')

    button(card(app.render(), '看过的视频').node, '清掉筛选').props.onClick()
    await wait()
    const back = text(card(app.render(), '看过的视频').node)
    assert.match(back, /讲别的东西/, '清掉筛选要回来')
    assert.match(back, /共 2 天 · 4 条/)
  } finally { stop() }
})

test('看过的视频：换查询范围要清掉旧的「只看某一天」', async () => {
  const stop = stubFetch({ '/history': () => histQ('') })
  try {
    const app = await mount({ state: stateWith(), tab: 'bili', hist: histSample(), histDays: 14, histPick: '2026-01-01' })
    assert.match(text(card(app.render(), '看过的视频').node), /只看 2026-01-01/, '先摆着旧的选择')
    // 旧的选中日在 14 天范围里根本不存在：换范围时必须清掉，否则永远是「0 条」
    const sel = findAll(field(app.render(), '查多久的记录'), (n) => n.type === 'select')[0]
    sel.props.onChange({ target: { value: '30' } })
    await wait()
    const after = text(card(app.render(), '看过的视频').node)
    assert.doesNotMatch(after, /只看 2026-01-01/)
    assert.match(after, /讲判断器的/)
  } finally { stop() }
})

test('看过的视频：挑一天只看那天的；没记录的日子灰着点不了', async () => {
  const app = await mount({ state: stateWith(), tab: 'bili', hist: histSample(), histDays: 14 })
  button(card(app.render(), '看过的视频').node, '挑一天').props.onClick()
  const open = card(app.render(), '看过的视频')
  const days = findAll(open.node, (n) => n.type === 'button' && /^\d{1,2}$/.test(text(n)))
  assert.deepEqual(days.map(text), ['19', '20'], '只有有记录的那两天能点')
  // 没有记录的那几天是灰格子：span、没有 onClick
  const gray = findAll(open.node, (n) => n.type === 'span' && n.props?.title === '这一天没有记录——没上网就没有这一条。')
  assert.ok(gray.length >= 20, '11 月其余的日子都灰着')

  days[1].props.onClick()
  const one = card(app.render(), '看过的视频')
  assert.match(text(one.node), /只看 2026-11-20/, '选完要说清只看哪一天')
  assert.match(text(one.node), /讲判断器的/)
  assert.doesNotMatch(text(one.node), /随便翻到的/, '别把别的天混进来')
  assert.doesNotMatch(text(one.node), /2026 年 11 月/, '选完就把月历收起来')

  const stop = stubFetch({ '/history': () => histQ('') })
  try {
    button(one.node, '清掉筛选').props.onClick()
    await wait()
    assert.match(text(card(app.render(), '看过的视频').node), /随便翻到的/, '清掉之后全回来')
  } finally { stop() }
})

test('看过的视频：搜到一个都没有时说清是没有，不是没读到', async () => {
  const stop = stubFetch({ '/history': (path) => histQ(decodeURIComponent(/[?&]q=([^&]*)/.exec(path)?.[1] || '')) })
  try {
    const app = await mount({ state: stateWith(), tab: 'bili', hist: histSample(), histDays: 14 })
    const box = findAll(field(app.render(), '找一条'), (n) => n.type === 'input')[0]
    box.props.onChange({ target: { value: '根本没有这个词' } })
    await wait(350)
    const empty = text(card(app.render(), '看过的视频').node)
    assert.match(empty, /没有对得上的/, '要给出「换个词/放宽日子」的出口')
    assert.doesNotMatch(empty, /还没?\s*有记录/, '不能说成没有记录')
  } finally { stop() }
})
test('看过的视频：两列大图卡片，一天装不下时翻页还接着这一天往下数', async () => {
  // 2026-12-01（用户要求参考 dsh-bili-scroll）：单列小图改成两列 16:9 大封面。
  // 一天刷很多条时一页只放 6 条（3 行），日期头要报「本页 n / 共 N 条」，
  // 翻到第二页还得是同一天、接着往下数——不能把日期头丢掉、也不能重头再列。
  const many = { total: 25, groups: [{
    date: '2026-11-30',
    items: Array.from({ length: 25 }, (_, i) => ({
      bvid: `BV1aa411a7a${String(i).padStart(2, '0')}`,
      title: `今天第 ${i + 1} 条`,
      up: '甲UP',
      how: i % 2 ? 'look' : 'watch',
      url: `https://www.bilibili.com/video/BV1aa411a7a${String(i).padStart(2, '0')}`,
    })),
  }] }
  const app = await mount({ state: stateWith(), tab: 'bili', hist: many, histDays: 14 })
  const first = card(app.render(), '看过的视频').node
  const grids = findAll(first, (n) => hasClass(n, 'histgrid'))
  assert.equal(grids.length, 1, '每天一个网格')
  const cards = findAll(grids[0], (n) => n.type === 'a' && hasClass(n, 'histcard'))
  assert.equal(cards.length, 6, '一天 25 条、两列三行')
  assert.ok(findAll(cards[0], (n) => n.type === 'img' && hasClass(n, 'histcover')).length === 1,
    '每张卡都要有一张封面')
  assert.match(String(cards[0].props.href), /^https:\/\/www\.bilibili\.com\/video\//)
  assert.match(text(first), /11-30/, '日期头要在')
  assert.match(text(first), /本页 6 \/ 共 25 条/, '要说清是这一天的一部分')
  assert.match(text(first), /第 1 \/ 5 页 · 一页 6 条/, '两列之后一页是偶数')

  button(first, '更早').props.onClick()
  const second = card(app.render(), '看过的视频').node
  assert.match(text(second), /11-30/, '翻页之后还是这一天')
  assert.match(text(second), /本页 6 \/ 共 25 条/)
  assert.equal(findAll(second, (n) => n.type === 'a' && hasClass(n, 'histcard')).length, 6)
})

test('看过的视频：一天一页装得下时不多出翻页条，每天各起一个块', async () => {
  // 7 条/2 天：按条数一页放得下（不足 8 条全放），不该出「第 1 / 1 页」这种噪音；
  // 两天的条目要分成两个日期块，各自标总条数，而不是混在一个网格里。
  const app = await mount({ state: stateWith(), tab: 'bili', hist: {
    total: 7,
    groups: [
      { date: '2026-11-20', items: Array.from({ length: 4 }, (_, i) => ({
        bvid: `BV1bb411b7b${i}`, title: `二十号第 ${i + 1} 条`, up: '乙UP', how: 'watch' })) },
      { date: '2026-11-19', items: Array.from({ length: 3 }, (_, i) => ({
        bvid: `BV1cc411c7c${i}`, title: `十九号第 ${i + 1} 条`, up: '丙UP', how: 'browse' })) },
    ],
  }, histDays: 14 })
  const node = card(app.render(), '看过的视频').node
  const grids = findAll(node, (n) => hasClass(n, 'histgrid'))
  assert.equal(grids.length, 2, '两天各一个网格')
  assert.deepEqual(grids.map((g) => findAll(g, (n) => hasClass(n, 'histcard')).length), [4, 3])
  assert.match(text(node), /11-20/)
  assert.match(text(node), /11-19/)
  assert.doesNotMatch(text(node), /第 \d+ \/ \d+ 页/, '装得下就不出翻页条')
})


// ---------------------------------------------------------------------------
// 成长天数（2026-11-25，用户 m00361 选 A）
// 天数没有上限：走过成长周期就是 31、50、100 天。分母 growthDays 是「成长周期」
// （7–180 可调的节奏参数），不是配额，所以不能拼成「31 / 30」——那看着像进度溢出。
// ---------------------------------------------------------------------------

test('成长天数：天数在前，周期是后面的小字；满期标「已满」，不写成 31 / 30', async () => {
  const { render } = await mount({
    state: stateWith({ day: 31, growthDays: 30, stage: 4, stageName: '整合', stageForced: true, pendingGate: null }),
  })
  const r = row(render(), '已成长天数')
  assert.match(r.value, /^31 天/, `天数要在最前面：${r.value}`)
  assert.match(r.value, /成长周期 30 天 · 成长期已满/, `走过周期要标「已满」：${r.value}`)
  assert.doesNotMatch(r.value, /31\s*\/\s*30/, '别再写成进度条式的 31 / 30')
  assert.match(r.tip, /不封顶/, `悬停要说清天数不封顶：${r.tip}`)
})

test('成长天数：周期改成 20 / 60 / 90 天，副注跟着变；没满期不写「已满」', async () => {
  for (const g of [20, 60, 90]) {
    const { render } = await mount({ state: stateWith({ day: 12, growthDays: g }) })
    const v = row(render(), '已成长天数').value
    assert.match(v, /^12 天/, `天数在前：${v}`)
    assert.match(v, new RegExp(`成长周期 ${g} 天`), `周期要跟着配置变（${g} 天）：${v}`)
    assert.doesNotMatch(v, /已满/, `第 12 天还没满 ${g} 天的周期：${v}`)
  }
})

test('页头也按天数直接写，不再出现「x / y 天」', async () => {
  const { render } = await mount({
    state: stateWith({ day: 31, growthDays: 30, stage: 4, stageName: '整合', stageForced: true }),
  })
  const sub = findAll(render(), (n) => hasClass(n, 'sub')).map(text).join('')
  assert.match(sub, /已成长 31 天/, `页头要给总天数：${sub}`)
  assert.doesNotMatch(sub, /31\s*\/\s*30/, `页头别再写 31 / 30：${sub}`)
})

// ---------------------------------------------------------------------------
// 设置页读盘（2026-11-28，外部反馈：七项全显示默认值）
// ---------------------------------------------------------------------------

test('读盘：/state 挂了，设置页也要从 /config 把值灌进来，不许停在默认值', async () => {
  // 用户那边看到 1 / 1 / 20:00-23:00，全是 useState 的初值——因为 /state 一失败，
  // 后面 /config 那一段整段被跳过。设置页的值本来就该由 /config 决定。
  const s = stateWith()
  const restore = stubFetch({
    '/state': { __status: 500 },
    '/beliefs': {},
    '/diary': {},
    '/browse': {},
    '/config': {
      config: {
        wakesPerDay: 8,
        daily: { events: 8, questions: 1, quietMin: 10 },
        window: ['18:00', '09:00'],
        absenceAfterDays: 2,
      },
      file: 'config.json',
    },
  })
  try {
    const app = await mount({ state: s, tab: 'grow' })
    app.render()
    await app.runLoad()
    const tree = app.render()
    const val = (label) => {
      const box = findAll(field(tree, label), (n) => n.type === 'input')[0]
      assert.ok(box, `「${label}」要有一个输入框`)
      return String(box.props.value ?? '')
    }
    assert.equal(val('每天定时醒几次'), '8', '盘上是 8 次，页面不能显示默认的 1')
    assert.equal(val('每天几张事件卡'), '8', '盘上是 8 张，页面不能显示默认的 1')
    const win = findAll(field(tree, '她醒着的时间段'), (n) => n.type === 'input').map((n) => String(n.props.value ?? ''))
    assert.deepEqual(win, ['18:00', '09:00'], `盘上是 18:00-09:00，不许停在默认的 20:00-23:00`)
  } finally {
    restore()
  }
})

test('读盘：/config 没回整份配置，就得当场说「还没读全」，不能假装读全了', async () => {
  // 空体 / 坏 JSON 时 jget 回 {}，以前照样算「读全了」——下一次自动保存就会拿初值盖盘。
  const s = stateWith()
  const posts = []
  const restore = stubFetch({
    '/state': s,
    '/beliefs': {},
    '/diary': {},
    '/browse': {},
    '/config': (path, opts) => { if (opts.method === 'POST') posts.push(opts.body); return {} },
  })
  try {
    const app = await mount({ state: s, tab: 'grow' })
    app.render()
    await app.runLoad()
    const tree = app.render()
    assert.match(text(tree), /还没从盘上读全/, '读不到配置要当场说出来，不能静默显示默认值')
    // 这时候动一下设置，也不许写盘
    app.runAutosave()
    assert.equal(posts.length, 0, '没读全就不写盘')
  } finally {
    restore()
  }
})

test('重开失败：回执留在重置卡里（说清已排好），不是页顶一行红字', async () => {
  const s = stateWith()
  const restore = stubFetch({
    '/reset': {
      ok: false, pending: true, code: 'EPERM',
      note: '这一刻有文件正被读写，没搬成（EPERM）。已经排好：下次启动 DSH 时会先搬。想现在生效，就完全退出 DSH 再打开。',
      pendingInfo: { phase: 'armed', armedAt: '2026-11-28T10:00:00.000Z' },
    },
    '/state': s,
  })
  try {
    const app = await mount({ state: s, tab: 'data', resetAsk: true })
    await button(app.render(), '确定，重开').props.onClick()
    const tree = app.render()
    const c = card(tree, '重置大肥鱼')
    assert.match(c.all, /没搬成/)
    assert.match(c.all, /下次启动 DSH 时会先搬/)
    assert.match(c.all, /取消这次重开/)
    assert.equal(findAll(tree, (n) => n.type === 'pre' && hasClass(n, 'err')).length, 0, '失败回执不该再甩到页顶')
  } finally { restore() }
})

test('排好了还没搬：卡片上说清「下次启动先搬」，并且能取消', async () => {
  const s = stateWith()
  const seen = []
  const restore = stubFetch({
    '/state': s,
    '/reset/cancel': (path, opts) => {
      seen.push(JSON.parse(opts.body))
      return { ok: true, removed: true, note: '已取消，什么都没动。', pending: null }
    },
  })
  try {
    const app = await mount({ state: s, tab: 'data', resetPending: { phase: 'armed', armedAt: '2026-11-28T10:00:00.000Z' } })
    let c = card(app.render(), '重置大肥鱼')
    assert.match(c.all, /下次启动 DSH 时会先搬/)
    assert.match(c.all, /取消这次重开/)
    await button(app.render(), '取消这次重开').props.onClick()
    c = card(app.render(), '重置大肥鱼')
    assert.match(c.all, /已取消/)
    assert.deepEqual(seen, [{ confirm: 'reset' }])
  } finally { restore() }
})

test('上一次没搬成：卡片上给出原因和「再试一次」', async () => {
  const s = stateWith()
  const app = await mount({
    state: s, tab: 'data',
    resetPending: { phase: 'failed', lastRun: { ok: false, code: 'EPERM', why: '有文件正被占用' } },
  })
  const c = card(app.render(), '重置大肥鱼')
  assert.match(c.all, /上次没搬成/)
  assert.match(c.all, /有文件正被占用/)
  assert.match(c.all, /再试一次/)
})

test('记忆星图的地址带着口令：离开「记忆」页就扔掉，回来现取一份新的（2026-12-03）', async () => {
  // 地址里的口令每次插件启动都换（lib/mapserve.js），手上那份可能已经过期；
  // 所以不能一直留着第一次取到的地址，离开这一页就扔，回来再问 /memory-map。
  const OLD = `http://127.0.0.1:17322/?key=${'a'.repeat(64)}`
  const NEW = `http://127.0.0.1:17322/?key=${'b'.repeat(64)}`
  let asked = 0
  const restore = stubFetch({ '/memory-map': () => { asked += 1; return { url: NEW } } })
  const tick = () => new Promise((r) => setImmediate(r))
  try {
    const app = await mount({ state: stateWith(), tab: 'memory', mapUrl: OLD, mapErr: '上一回的报错' })
    const link = (tree) => findAll(tree, (n) => n.type === 'a' && text(n).includes('打开记忆星图'))[0]
    const tabBtn = (tree, name) => {
      const hit = findAll(tree, (n) => n.type === 'button' && hasClass(n, 'tab') && text(n) === name)
      assert.equal(hit.length, 1, `页签栏上要有「${name}」`)
      return hit[0]
    }
    // 取星图地址的那个 effect：依赖正好是 [tab, mapUrl] 两项（扫码那两个也是两项，头一项不是页签名）
    const mapEffect = (tab) => {
      const hit = app.effects().filter((e) => Array.isArray(e.deps) && e.deps.length === 2
        && e.deps[0] === tab && typeof e.deps[1] === 'string')
      assert.equal(hit.length, 1, '要能认出取星图地址的那个 effect')
      return hit[0]
    }

    let tree = app.render()
    assert.equal(link(tree)?.props.href, OLD, '手上有地址时给链接')
    mapEffect('memory').fn()
    assert.equal(asked, 0, '手上有地址、人还在这一页时不重取')

    // 离开「记忆」页：地址和上一回的报错一起扔掉，不发请求
    tabBtn(tree, '数据').props.onClick()
    app.render()
    assert.equal(mapEffect('data').deps[1], OLD)
    mapEffect('data').fn()
    app.render()
    assert.equal(mapEffect('data').deps[1], '', '离开这一页以后手上不再留着旧地址')
    assert.equal(asked, 0)

    // 回到「记忆」页：先说「正在准备」（旧报错不再冒出来），再现取一份
    tabBtn(app.render(), '记忆').props.onClick()
    tree = app.render()
    assert.equal(link(tree), undefined, '旧地址不能再当链接给出去')
    assert.match(text(tree), /正在准备地址/)
    assert.doesNotMatch(text(tree), /上一回的报错/)
    mapEffect('memory').fn()
    for (let i = 0; i < 50 && !link(app.render()); i++) await tick()
    assert.equal(asked, 1, '回到这一页现取一次')
    assert.equal(link(app.render())?.props.href, NEW, '链接换成新取到的地址')
  } finally { restore() }
})
