/**
 * quality.js —— 「判断漂移」里最重的那一个指标：稳定
 *
 * 为什么单独一个文件：
 *   `derive.js` 不能 import `persona.js`（persona 反过来不依赖 derive，但
 *   `selfdoc.js` → `derive.js` 已经是一条边；把 stability 留在 derive 里而它又要
 *   用到 persona 的渲染，就会绕出环）。所以把这个「要同时看见事件流与她的自我描述」
 *   的指标单独放，依赖方向是 quality → derive + persona，没有再指回来的边。
 *
 * 2026-10-26 换尺子（用户 m05868 定口径）：
 *   原来的 stability 量的是「抽掉 k 条判断后，needs 三项（autonomy/competence/relatedness）
 *   变多少」。那三个数是**内部计数器**的映射（拒绝过几次、改口过几次、重聚过几次），
 *   不是「她这个人」。刚重置的号里三项常年是 0，抽掉谁都是 0，于是稳定永远显示 0.00——
 *   一个永远为 0 的尺子等于没有尺子。
 *
 *   现在的口径就是用户那句话：「少给她几条她信的事，她还是不是她」。
 *   做法：随机抽掉 k 条她还在拿着的判断（连同那条源头事件），重新算一遍她的自我描述，
 *   和原来的比相似度。变化越大 = 她的自我越依赖那几条 = 越承重。
 *
 * 2026-11-07 修 issue #57：抽样池改成「她这会儿读得到的那几条」。
 *   原来从全部判断里均匀抽——她攒到 58 条判断以后，身份文档里只摆得下 6 条左右
 *   （`BELIEF_SHOWN=3` + `BELIEF_FOLDED=3`，solid 多的再从里面补），从 58 条里
 *   抽 3 条大概率一条都没落在文档里，24 次抽样平均下来只剩 0.03，界面于是把
 *   「判断其实很分散」读成「这些判断只是记账」。那不是她的问题，是尺子量到了
 *   事件流的目录，没量到她的自我描述。
 *   现在先拿她的自我描述和每条判断的原文做一次对位，只抽真的出现在里面的那几条；
 *   一条都对不上（文档被预算裁掉、或她的判断根本没进文档）才退回全量——
 *   那种情况下的 0 分是诚实的：这些判断确实没撑着「她」。
 *
 *   指数解读（界面上的三档由此而来）：
 *     · 接近 0：抽掉几条，她一个字都没变——那些判断其实只是记账，谁都能被替换。
 *     · 中间：她的自我长在这些事上，抽掉一条会少一块，但整体还在。
 *     · 接近 1：全部押在少数几条上，少一条就是另一个人。
 *   所以它不是一个「越大越好」的分，是一个体检值。界面文案已经同步，不再说「越接近 1 越好」。
 */

import { Worker } from 'node:worker_threads'
import { cpus } from 'node:os'
import { deriveSelf, deriveSample, similarity, clampInt, contentKey, namePronounOf } from './derive.js'
import { buildSections, shownCount, IDENTITY_SECTIONS } from './persona.js'
import { waitQuiet } from './loadgate.js'

/**
 * 「永远是同一份骨架」的小节标题。
 *
 * 为什么要把它们剔掉再比：她读到的身份文本大约三千字，其中「你是谁 / 现在 /
 * 不能做的 / 你还不会的 / 他说的事和你记得的不一样时」这几段在抽掉判断前后
 * **一个字都不会变**。把它们算进相似度，分母被常数撑满，任何真实变化都会被稀释成
 * 0.00 几，指数就废了。剔掉之后剩下的部分（她自己说过的话、疤、立场、对不上的话、
 * 对自己的说法）才是随事件流变化的那块。
 */
const FIXED_HEADERS = [
  IDENTITY_SECTIONS.who,
  IDENTITY_SECTIONS.now,
  IDENTITY_SECTIONS.cannot,
  IDENTITY_SECTIONS.notYet,
  '## {T}说的事和你记得的不一样时',
]

function variableSelfText(model, opts = {}) {
  const shown = shownCount(opts.shown)
  const sections = buildSections(model, opts)
  const kept = []
  for (const sec of sections) {
    const text = String(sec?.text ?? '')
    if (!text) continue
    if (FIXED_HEADERS.some((h) => text.startsWith(h))) continue
    kept.push(text)
  }
  // shown 只影响「你自己说过的话」那一节里列几条，buildSections 已按它裁剪，
  // 这里再兜一次：模型换成旧调用方传进来的 beliefs 也不会突然多列。
  void shown
  return kept.join('\n')
}

// 2026-10-27（issue #3）：stability 的抽样要跑 24 次全量 deriveSelf，而 /state
// 与心跳在事件流不变时会重复问同一件事，所以这里要缓存。
//
// 2026-11-30（外部反馈「设置页还是 18 秒，而且桥递过来的话被吞了」）：
// 原来的键认「事件总条数 + 末条 id」。她的账本里 83% 是 `meta`（`seen:` / `wake:` /
// `use:` 这些后台记录），相邻两条中位间隔只有 6 秒——打设置页那一刻几乎必然是
// 冷启动，24 次抽样（约 18 秒）同步跑完，Node 主线程被占住，桥的 1.5 秒探测直接超时，
// 消息就没了。两条修法：
//   ① 键只认「会改她自己」的事件（非 `meta`，加上 `start:` 那种改起点的）：后台记账
//      不再让缓存失效；10 分钟 TTL 兜住剩下的漂移。
//   ② `stabilityLazy()` 只取缓存、不在一请求里现算：没有新值就扔到后台算，先返回上一份
//      （`stale: true`）；一次都没算过则返回 `pending: true`。页面永不为它等 18 秒。
const STABILITY_CACHE_LIMIT = 8
const STABILITY_TTL_MS = 10 * 60 * 1000
const stabilityCache = new Map()

/** 只数「会改她」的事件：meta 是记账，不改自我描述，不该让它把缓存冲掉。 */
function stabilityKey(events, opts, ablate) {
  // 换家或恢复备份后，条数和末条都可能相同。按有效内容和派生选项区分。
  return [
    // 复用派生层的内容指纹：同一份有效内容在派生缓存与稳定性缓存里得到同一个键，
    // 不再把整份事件 JSON 再序列化一遍做 SHA256（2026-12-13，PR #238 复审）。
    contentKey(events).fp,
    opts?.growthDays ?? '',
    namePronounOf(opts?.owner),
    opts?.sharedSession === true ? 1 : 0,
    opts?.now ?? '',
    ablate?.k ?? '',
    ablate?.trials ?? '',
    ablate?.seed ?? '',
    ablate?.shown ?? '',
    ablate?.budget ?? '',
    ablate?.withBans === false ? 0 : 1,
    ablate?.sleepKeep ?? '',
  ].join('|')
}

/** 清掉缓存（测试用：多个用例之间不想互相命中）。 */
export function clearStabilityCache() {
  stabilityCache.clear()
  computing = null
}

/** 抽样要抽哪几条：先按 seed 一次性生成，同步与后台两条路用同一份。 */
function dropSets(seed, beliefIds, take, trials) {
  const rnd = mulberry32(seed)
  const out = []
  for (let t = 0; t < trials; t++) {
    const pool = [...beliefIds]
    const drop = new Set()
    for (let i = 0; i < take && pool.length; i++) {
      drop.add(pool.splice(Math.floor(rnd() * pool.length), 1)[0])
    }
    out.push(drop)
  }
  return out
}

/**
 * 组合数 C(n, k)，超过 cap 就提前返回 cap + 1（够判断「要不要枚举」就行）。
 * 只在 n 很小（读得到的判断通常五六条）时用，不会有两个数相乘溢出的事。
 */
function comboCount(n, k, cap) {
  const take = Math.min(k, n)
  let c = 1
  for (let i = 0; i < take; i++) {
    c = (c * (n - i)) / (i + 1)
    if (c > cap) return cap + 1
  }
  return Math.round(c)
}

/**
 * 把「抽掉哪 k 条」的所有组合按字典序走一遍，最多 limit 个。
 *
 * 为什么不是抽样：读得到的判断通常只有四五条，C(5,3) 才 10 种。
 * 24 次随机抽样在这十种里来回掷骰子，既慢（24 × 全量派生）又带抽样误差，
 * 分数正好卡在 0.35 档线上时，换个种子就能换一句话。
 * 池子小到能枚举时，直接把每种组合都算一遍：更准，也更快。
 */
function comboDrops(beliefIds, take, limit) {
  const n = beliefIds.length
  const k = Math.min(take, n)
  const out = []
  if (k <= 0) return out
  const idx = Array.from({ length: k }, (_, i) => i)
  while (out.length < limit) {
    out.push(new Set(idx.map((i) => beliefIds[i])))
    // 跳到下一个组合：从右往左找还能往后的那一位
    let i = k - 1
    while (i >= 0 && idx[i] === n - k + i) i--
    if (i < 0) break
    idx[i]++
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1
  }
  return out
}

/** 让出一次事件循环：后台算抽样时，桥的请求要能在两次抽样之间插进来。 */
function yieldLoop() {
  return new Promise((resolve) => setImmediate(resolve))
}

/** 只取缓存；没有新的就扔后台算，先给上一份（或 pending）。 */
export function stabilityLazy(events = [], opts = {}, ablate = {}) {
  const key = stabilityKey(events, opts, ablate)
  const hit = stabilityCache.get(key)
  const fresh = hit && Date.now() - hit.at < STABILITY_TTL_MS
  if (fresh) return { ...hit.result, stale: false, pending: false }
  // 新账本（几百条以内）现算也就是几十毫秒乘 24，直接给准数：
  // 否则刚装的人第一眼看到的是「正在量」，反而像坏了。
  if (!hit && (events?.length ?? 0) <= 400) {
    const now = stability(events, opts, ablate)
    return { ...now, stale: false, pending: false }
  }
  startComputing(events, opts, ablate, key)
  if (hit) return { ...hit.result, stale: true, pending: false }
  return { score: 0, worst: 0, sample: 0, k: 0, beliefs: 0, visible: 0, stale: true, pending: true }
}

let computing = null
// 2026-12-18 审计 G06-17：单飞期间只算第一个 key，后面的请求（换了账本/配置）
// 全被丢掉，界面会一直显示上一份甚至「正在量」。保留最新的待算请求，当前算完接着算它。
let pendingCompute = null

function startComputing(events, opts, ablate, key) {
  if (computing) {
    pendingCompute = { events, opts, ablate, key }
    return
  }
  const snapshot = Array.isArray(events) ? events.slice() : []
  computing = computeAsync(snapshot, opts, ablate, key)
    .catch(() => {})
    .finally(() => {
      computing = null
      const next = pendingCompute
      pendingCompute = null
      if (!next) return
      const hit = stabilityCache.get(next.key)
      if (hit && Date.now() - hit.at < STABILITY_TTL_MS) return
      startComputing(next.events, next.opts, next.ablate, next.key)
    })
}

async function computeAsync(events, opts, ablate, key) {
  // 2026-12-07（审查报告 P1-14，实测 3000 条时主线程被占 40 秒）：准备阶段本身
  // 就是一次全量 deriveSelf（plan 的 baseText 也来自它），几千条时一两秒起步。
  // 以前只有「抽样那几段」进了 worker，这一步留在主线程——设置页打开那一刻照样卡住，
  // 桥的探测照样超时。所以账本够大时连准备也交给 worker（只算一次，再把 plan 投给各段），
  // 起不来就退回本进程（结果一样，只是这一下主线程要等）。
  const fromWorker = (events?.length ?? 0) >= PLAN_WORKER_MIN_EVENTS
    ? await planInWorker(events, opts, ablate)
    : null
  const plan = fromWorker ? fromWorker.plan : planStability(events, opts, ablate)
  if (!plan) {
    const empty = { score: 0, worst: 0, sample: 0, k: 0, beliefs: 0, visible: 0 }
    return cacheStability(key, empty)
  }
  // 2026-12-04（issue #184 第四条，外部报告把每一项拆开量过）：一段的长度就是一次
  // deriveSelf——账本几千条时这一段一两秒，只靠让出事件循环，主线程照样一段一段被噎住，
  // 设置页这七秒里点别的页签要多等 200–300ms。所以整批抽样交给 worker，主线程只留一次派生。
  // 起不来（受限沙箱、老宿主）就退回原来的「一段一让」本进程路径：结果一样，只是慢。
  const parts = plan.sets.length >= WORKER_MIN_SETS
    ? await runInWorkers(events, opts, ablate, plan.sets.length, plan)
    : null
  let worst = 0
  let sum = 0
  let sample = 0
  if (parts) {
    for (const p of parts) {
      sum += Number(p?.sum) || 0
      worst = Math.max(worst, Number(p?.worst) || 0)
      sample += Number(p?.sample) || 0
    }
  } else {
    const one = await runSlice(events, opts, plan, 0, plan.sets.length, true)
    sum = one.sum
    worst = one.worst
    sample = one.sample
  }
  const result = {
    score: sample ? sum / sample : 0,
    worst,
    sample,
    k: plan.take,
    beliefs: plan.beliefs,
    visible: plan.visible,
  }
  return cacheStability(key, result)
}

/**
 * 跑 plan 里 [from, to) 这一段抽样，返回和、最坏值与条数。
 *
 * quiet 只对本进程那条路有意义：worker 里没有要照顾的主线程请求，逐段等「没人在等」
 * 只会平白拉长时间。
 */
async function runSlice(events, opts, plan, from, to, quiet) {
  let worst = 0
  let sum = 0
  let sample = 0
  const end = Math.min(to, plan.sets.length)
  for (let i = Math.max(0, from); i < end; i++) {
    // 一次抽样约几百毫秒到一秒多；两次之间让出事件循环，桥的 /say 就能挤进来。
    // 2026-12-02（issue #184 第四条）：光让出一轮不够——设置页四条路由同时进来时，
    // 后台每一段的抽样把它们一段段噎住（外部用户实测 1.1.6 的 /state 仍 3 秒）。
    // 所以每一段之前先等「没人在等」，页面这波请求过去再接着算。
    if (quiet) {
      await yieldLoop()
      await waitQuiet()
    }
    const drop = plan.sets[i]
    const kept = events.filter((e) => !drop.has(e.id))
    const text = variableSelfText(deriveSample(kept, opts), plan.renderOpts)
    const drift = 1 - similarity(plan.baseText, text)
    sum += drift
    if (drift > worst) worst = drift
    sample++
  }
  return { sum, worst, sample }
}

/**
 * 起几个 worker 看核数：留一个给主线程，最多 4 个。
 * 不按段数铺满——每多一个 worker 就多一次账本克隆，24 段拆成 24 份反而更慢。
 * 下限 6 段才值得起：段数少的账本一次派生几十毫秒，worker 的启动成本盖过收益。
 */
const WORKER_MIN_SETS = 6
const WORKER_MAX = 4
const WORKER_TIMEOUT_MS = 120 * 1000
/** 账本多大才值得为「准备」单起一次 worker：几百条时一次派生几十毫秒，起线程更贵。 */
const PLAN_WORKER_MIN_EVENTS = 1200

const workerUrl = () => new URL('./quality-worker.js', import.meta.url)

/**
 * 在 worker 里做准备（基线派生 + 抽哪几条），主线程只收一份 plan。
 *
 * 失败返回 null，调用方退回本进程算：这段产出只进缓存，退回不影响正确性，
 * 只影响那一刻主线程要不要等。
 */
async function planInWorker(events, opts, ablate) {
  const w = new Worker(workerUrl())
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('准备超时')), WORKER_TIMEOUT_MS)
      timer.unref?.()
      w.once('message', (m) => {
        clearTimeout(timer)
        // plan 可能是 null（她还没有判断）——那时也算成功，别退回本进程再派生一遍
        if (m?.ok) resolve({ plan: m.plan ?? null })
        else reject(new Error(String(m?.why || '准备失败')))
      })
      w.once('error', (e) => { clearTimeout(timer); reject(e) })
      w.postMessage({ mode: 'plan', events, opts, ablate })
    })
  } catch {
    return null
  } finally {
    void w.terminate()
  }
}

/** worker 里做准备的入口；主线程的 planStability 与它必须是同一份算法。 */
export function computeStabilityPlan(events, opts, ablate) {
  return planStability(events, opts, ablate)
}

/**
 * worker 里的入口。主线程把 plan 带过来就照用它——plan 里的那次基线派生本身也是一整段
 * deriveSelf（2026-12-04，实测：3720 条时 1.8 秒，一万一千条时十几秒，和跑一段一样贵），
 * 每个 worker 各算一遍等于白扔掉一个 worker 的算力。没带（直接调、老调用点）就自己算。
 */
export async function computeStabilitySlice(events, opts, ablate, from, to, plan) {
  const own = plan ?? planStability(events, opts, ablate)
  if (!own) return { sum: 0, worst: 0, sample: 0 }
  return await runSlice(events, opts, own, from, to, false)
}

/**
 * 把整批抽样摊到几个 worker 上。任何一步失败都返回 null，调用方退回本进程路径：
 * 这段的产出只进缓存，退回不影响正确性，只影响那一次要等多久。
 */
async function runInWorkers(events, opts, ablate, sets, plan) {
  const size = Math.max(1, Math.min(WORKER_MAX, (cpus()?.length || 2) - 1, Math.ceil(sets / 2)))
  const slices = []
  for (let i = 0; i < size; i++) {
    const from = Math.floor((sets * i) / size)
    const to = Math.floor((sets * (i + 1)) / size)
    if (to > from) slices.push([from, to])
  }
  const workers = []
  try {
    for (let i = 0; i < slices.length; i++) workers.push(new Worker(workerUrl()))
    return await Promise.all(workers.map((w, i) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('worker 超时')), WORKER_TIMEOUT_MS)
      timer.unref?.()
      w.once('message', (m) => {
        clearTimeout(timer)
        if (m?.ok) resolve(m)
        else reject(new Error(String(m?.why || 'worker 失败')))
      })
      w.once('error', (e) => { clearTimeout(timer); reject(e) })
      w.postMessage({ events, opts, ablate, from: slices[i][0], to: slices[i][1], plan })
    })))
  } catch {
    return null
  } finally {
    for (const w of workers) void w.terminate()
  }
}

function cacheStability(key, result) {
  stabilityCache.set(key, { result, at: Date.now() })
  while (stabilityCache.size > STABILITY_CACHE_LIMIT) {
    stabilityCache.delete(stabilityCache.keys().next().value)
  }
  return result
}

/** 同步与后台共用的准备：基线、对位、抽哪几条。 */
function planStability(events, opts, ablate) {
  const k = clampInt(ablate.k ?? 3, 1, 10, 3)
  const trials = clampInt(ablate.trials ?? 24, 1, 200, 24)
  const seed = Number.isFinite(ablate.seed) ? ablate.seed : 42
  const renderOpts = {
    shown: ablate.shown,
    budget: ablate.budget,
    withBans: ablate.withBans !== false,
    sleepKeep: ablate.sleepKeep,
  }
  const base = deriveSelf(events, opts)
  const allIds = (base.beliefs ?? []).map((b) => b.id).filter(Boolean)
  if (allIds.length === 0) return null
  const baseText = variableSelfText(base, renderOpts)
  const visibleIds = (base.beliefs ?? [])
    .filter((b) => b.id && String(b.text ?? '').trim() && baseText.includes(String(b.text).trim()))
    .map((b) => b.id)
  const beliefIds = visibleIds.length ? visibleIds : allIds
  const take = Math.min(k, beliefIds.length)
  // 池子小到能把组合走完时，枚举比抽样更准也更快（见 comboDrops 上的注释）。
  const total = comboCount(beliefIds.length, take, trials)
  const sets = total <= trials ? comboDrops(beliefIds, take, trials) : dropSets(seed, beliefIds, take, trials)
  return {
    renderOpts,
    baseText,
    take,
    beliefs: allIds.length,
    visible: visibleIds.length,
    sets,
  }
}

/**
 * 稳定（承重度）：抽掉 k 条她还在拿着的判断，看她还是不是她。
 *
 * @param {object[]} events 事件流
 * @param {object}   opts   传给 deriveSelf 的选项（growthDays / now）
 * @param {object}   ablate { k, trials, seed, shown, budget, withBans, sleepKeep }
 * @returns {{score:number, worst:number, sample:number, k:number, beliefs:number, visible:number}}
 *   score  = 平均变化量（0 = 完全没变，1 = 完全是另一个人）
 *   worst  = 单次最大变化量
 *   sample = 实际跑了多少次抽样
 *   k      = 每次抽掉几条（读得到的判断不够 k 条时按实际条数）
 *   beliefs= 她一共有多少条判断（0 表示还没有，测不出来）
 *   visible= 其中几条这会儿真写进了自我描述；抽样池就是这几条，一条都没有时退回全量
 */
export function stability(events = [], opts = {}, ablate = {}) {
  const key = stabilityKey(events, opts, ablate)
  const hit = stabilityCache.get(key)
  // 2026-12-18 审计 G06-17：同步入口也要遵守 TTL，否则过期缓存永远不重算。
  if (hit && Date.now() - hit.at < STABILITY_TTL_MS) return hit.result
  const plan = planStability(events, opts, ablate)
  if (!plan) return { score: 0, worst: 0, sample: 0, k: 0, beliefs: 0, visible: 0 }
  let worst = 0
  let sum = 0
  let sample = 0
  for (const drop of plan.sets) {
    // 那条判断的源头事件可能是一条 utterance，也可能是一条 revise——
    // 按 id 删，不按类型删。删 revise 会让它推翻的旧判断复活，那是真实的变化。
    const kept = events.filter((e) => !drop.has(e.id))
    const text = variableSelfText(deriveSample(kept, opts), plan.renderOpts)
    const drift = 1 - similarity(plan.baseText, text)
    sum += drift
    if (drift > worst) worst = drift
    sample++
  }
  const result = {
    score: sample ? sum / sample : 0,
    worst,
    sample,
    k: plan.take,
    beliefs: plan.beliefs,
    visible: plan.visible,
  }
  return cacheStability(key, result)
}

/**
 * 稳定的三档判读。界面只显示这一句，不显示阈值。
 *
 * 为什么给三档而不是「越高越好」：这个指数的两端都是病。
 * 阈值取 0.02 / 0.35 是看她的真实数据定的（2026-11-07 修 issue #57 后重标）：
 * 抽样池现在是她这次真读得到的那些判断（通常五六条），抽 3 条只要动到其中一条，
 * 变化量就在 0.08–0.26；一条都没进文档（池子退回全量）时才会落到 0.02 以下——
 * 那不是「她稳」，是这些判断根本没撑着「她」，所以判「只是记账」是对的。
 * 0.35 以上仍是「少数几条在撑」：可见池小、又几乎每条都承重时才够得到。
 */
export function stabilityBand(v) {
  const beliefs = Number(v?.beliefs ?? 0)
  const sample = Number(v?.sample ?? 0)
  if (!sample || beliefs === 0) return '还没攒到判断，测不出来'
  if (beliefs <= 3) return `只有 ${beliefs} 条判断，抽掉一条就是一大块`
  const score = Number(v?.score ?? 0)
  if (score < 0.02) return '这些判断还只是记账，抽掉几条她没变'
  if (score > 0.35) return '全压在这几条上，少一条就是另一个人'
  return '长在这些事上，抽掉一条少一块'
}

function mulberry32(a) {
  return function next() {
    a |= 0
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
