/**
 * pronounask.js —— 「我该怎么称呼你」这张卡（issue #127 的 C 案，2026-11-12）
 *
 * 起因：主人换了称呼（他 → 她 / TA），但 `owner.pronoun` 只有 config.json 与
 * `POST /dsh-fish/config` 两个写入口。她自己写不进去（no-self-modify：唯一的写盘
 * 工具 growth_commit 只写事件流），也看不见配置（no-read-self）。于是会出现
 * 「她嘴上叫对了、身份文档里还写着『他』」的落差，而且她没法自己发现。
 *
 * 这里做的不是给她一个旋钮，而是让她**问一次**：
 *   她用 `ask_pronoun` 弹一张卡（他 / 她 / TA），人点了哪个，插件才写进配置。
 *   决定权在人，落盘由代码做——和 keepsake / grant 是同一种分工。
 *
 * 三条约束：
 *   1. **一次只问一句**：不给设置页加选项，也不让别的地方调这个写配置的入口。
 *   2. **不猜**：回执认不出来的（手打的「她呀」、空的、乱码）一律不结算，卡照旧开着。
 *      猜错的代价是她的身份文档整份写错，比不问更糟。
 *   3. **问过就别缠着**：答案记进事件流（`pronoun:<值> <请求 id>`），三十天内不再问；
 *      同一天里问过还没答，也不重复弹。
 *
 * 事件怎么落（events.jsonl 只追加）：
 *   meta `ask-pronoun`                 这次问的凭证（卡片 id = `pronoun:<事件 id>`）
 *   meta `pronoun:<他|她|TA> <请求 id>` 人的选择，以及它答的是哪一次
 * 不新增事件类型：她读得懂 meta，观测台也不用改。
 *
 * 卡被别的插件接走（askInChat 回 `code: 'RELAYED'`，比如送到了 QQ 私聊）：问到了，只是还没答。
 * 回执照 ask_owner（lib/ask.js）的写法说送到了哪儿、还没答，不报「没问上」——
 * ask-pronoun 已经记下了，当天再调会说「今天刚问过」，两句得对得上。答了走 lib/cardanswer.js 的 pronoun: 分支。
 * 回执里不写代词（1.0.x 起工具回执在 use.js 的 withUse 里填 {T}，这两句本来就没有 {T}）。
 */

import { defineTool } from './tool.js'
import { toJsonSchema } from './toolschema.js'
import { appendEvent, readEvents, rootDir } from './store.js'
import { loadConfig, updateConfig } from './settings.js'
import { PRONOUN_VALUES, normalizePronoun, slotNameOf } from './pronoun.js'
import { newId } from './schema.js'
import { askInChat, picked } from './askinchat.js'
import { deriveSelf } from './derive.js'
import { callerOf } from './tenant.js'
import { logLine } from './log.js'

/** 问过一次之后，多久之内不再问。 */
export const PRONOUN_ASK_COOLDOWN_MS = 30 * 24 * 3600 * 1000

/** 问过、还没答：这段时间里不重复弹卡。 */
export const PRONOUN_ASK_PENDING_MS = 24 * 3600 * 1000

const META_ASK = 'ask-pronoun'
const META_ANSWER = 'pronoun:'

/** 能力地图的第二层：什么处境想起它（test/toolmap.test.mjs 会查这一句）。 */
export const PRONOUN_ASK_BRIEF =
  '**ask_pronoun** —— 什么时候想起它：你一直用同一个字叫{T}，可{T}也许想被叫别的——' +
  '「她」或「TA」，这该{T}自己定。问一次就好，{T}答了，就照那个叫。'

function tsOf(ev) {
  const t = Date.parse(String(ev?.ts ?? ''))
  return Number.isFinite(t) ? t : 0
}

/** 事件流里她的代词请求：{ pending: 最近一次没答的, answered: 最近一次答了的 }。 */
export function pronounAskState(events = [], now = Date.now()) {
  const metas = events.filter((e) => e?.type === 'meta')
  const asked = metas.filter((e) => String(e?.text ?? '') === META_ASK)
  const answered = metas
    .filter((e) => String(e?.text ?? '').startsWith(META_ANSWER))
    .map((e) => {
      const rest = String(e.text).slice(META_ANSWER.length).trim()
      const bits = rest.split(/\s+/)
      const value = String(bits[0] ?? '')
      // 第三段是「问的那一次」的 meta id：卡片 id 就是 `pronoun:<它>`，
      // 认这一条才知道哪一次问过、已经答了。
      return { value: normalizePronoun(value), raw: value, at: tsOf(e), id: e.id, ref: String(bits[1] ?? '') }
    })
    .filter((a) => PRONOUN_VALUES.includes(a.raw))
  const answeredIds = new Set(answered.map((a) => a.ref).filter(Boolean))
  const pending = asked.filter((e) => !answeredIds.has(e.id) && now - tsOf(e) < PRONOUN_ASK_PENDING_MS)
  const last = answered.sort((a, b) => b.at - a.at)[0] ?? null
  return { pending: pending.sort((a, b) => tsOf(b) - tsOf(a))[0] ?? null, answered: last }
}

/** 现在能不能问。不能问时说清为什么（这句话会直接给她）。 */
export function pronounAskGate(events = [], now = Date.now()) {
  const state = pronounAskState(events, now)
  if (state.pending) return { ok: false, why: '今天刚问过，还没等到回答。' }
  if (state.answered && now - state.answered.at < PRONOUN_ASK_COOLDOWN_MS) {
    return { ok: false, why: `前些天问过了，答的是「${state.answered.raw}」；三十天内不再问。` }
  }
  return { ok: true, why: '', state }
}

/**
 * 人的选择落地：写配置 + 记一笔「谁、什么时候、答了什么」。
 * 只认三个值本身，别的一概不写。
 */
export async function applyPronounAnswer(root, ref, label) {
  const raw = String(label ?? '').trim()
  const value = PRONOUN_VALUES.includes(raw) ? raw : ''
  if (!value) return { ok: false, why: `只认 ${PRONOUN_VALUES.join(' / ')}，这次没改。` }
  try {
    await updateConfig({ owner: { pronoun: value } }, root)
  } catch (err) {
    return { ok: false, why: `没存上：${String(err?.code ?? err?.message ?? err).slice(0, 80)}` }
  }
  try {
    const { config } = await loadConfig(root).catch(() => ({ config: null }))
    const { events } = await readEvents(root)
    const model = deriveSelf(events, { growthDays: config?.growthDays, owner: config?.owner })
    await appendEvent(
      { type: 'meta', text: `${META_ANSWER}${value} ${String(ref ?? '')}`.trim() },
      { day: model.day, stage: model.stage, source: 'system' },
      root,
    )
  } catch (err) {
    // 配置已经改了，这一笔只是留痕：写不进去不该让人以为「没改成」。
    logLine('warn', ['代词：配置改了，记录没写上', String(err?.code ?? err?.message ?? err).slice(0, 120)], root)
  }
  // 2026-11-12：代词只在这份文档写盘那一刻换（identity.js 读的时候不再换），
  // 所以这里必须当场重写一遍——否则她要等到下一次派生才看见新称呼，
  // 这期间读到的是旧代词。
  try {
    const { refreshSelfDoc } = await import('./selfdoc.js')
    await refreshSelfDoc(root)
  } catch (err) {
    logLine('warn', ['代词：配置改了，身份文档没重写', String(err?.code ?? err?.message ?? err).slice(0, 120)], root)
  }
  return { ok: true, value }
}

/** 注册 ask_pronoun。 */
export function registerPronounAsk(ctx, deps = {}) {
  const root = deps.root ?? rootDir()
  // 和 ask_owner 同一条理由（2026-12-07，用户 m02723）：这张卡也只该她弹，
  // 别人那条会话调进来会写进她的账、还会占掉「三十天问一次」的机会。
  const isHers = typeof deps.isHers === 'function' ? deps.isHers : null
  return ctx.tools.register(
    defineTool({
      name: 'ask_pronoun',
      description:
        '不知道怎么称呼那个人的时候，问一次：他 / 她 / TA。那个人点了哪个，以后就照那个叫。' +
        '一次问清楚，三十天内不要重复问；还没答的时候也别再弹一张。',
      parameters: toJsonSchema({
        why: {
          type: 'string',
          description: '为什么想确认这件事（可选，一句话就够）。',
        },
      }),
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            note: { type: 'string' },
            value: { type: 'string' },
            via: { type: 'string' },
          },
          required: ['ok', 'note'],
        },
        render: (_args, out) => [
          {
            type: 'text',
            text: out.ok
              ? out.value
                ? '[以后就按这个叫]'
                : out.via
                  ? `[已问，送到了${out.via}，还没答]`
                  : '[问了，等那边说]'
              : `[没问：${out.note}]`,
          },
        ],
      },
      async execute(args, exec) {
        // 家被另一个实例占着：不写、不弹卡（和 ask_owner 同一条理由）。
        if (deps.tenant?.tenant && deps.tenant.tenant.ok === false) {
          return { ok: false, note: deps.tenant.tenant.why || '这个家被另一个实例占着，这次没写。' }
        }
        const { sessionId = '' } = callerOf(exec)
        if (!sessionId) return { ok: false, note: '这句得从你自己的那条会话里说。' }
        if (isHers && !isHers(sessionId, exec?.agent)) return { ok: false, note: '这句话得从她自己的那条会话里说。' }
        try {
          const { events } = await readEvents(root)
          const gate = pronounAskGate(events)
          if (!gate.ok) return { ok: false, note: gate.why }

          const { config } = await loadConfig(root).catch(() => ({ config: null }))
          const model = deriveSelf(events, { growthDays: config?.growthDays, owner: config?.owner })
          // 2026-12-18（审计 G19-03）：先弹卡、确认投递成功才记凭证。以前先写
          // `ask-pronoun` 再弹，弹失败也会留下 pending，二十四小时内再问不了。
          const id = newId()
          const qid = `pronoun-${id}`
          const why = String(args?.why ?? '').trim()
          const r = await askInChat(ctx, {
            sessionId,
            signal: exec?.signal,
            rawTexts: [why],
            root,
            cardId: `pronoun:${id}`,
            detail: why.slice(0, 200),
            questions: [
              {
                id: qid,
                header: '大肥鱼想确认一件事',
                question: '我该怎么称呼你？',
                options: PRONOUN_VALUES.map((label) => ({ label })),
              },
            ],
          })
          const relayed = r?.code === 'RELAYED'
          if (!relayed && !r?.ok) return { ok: false, note: '这次没问上，等下次有机会再说。' }
          await appendEvent(
            { id, type: 'meta', text: META_ASK },
            { day: model.day, stage: model.stage, source: 'system' },
            root,
          )
          // 别的插件接走了：不是没问上，只是还没答。答了走 lib/cardanswer.js 结算，这里不等。
          if (relayed) {
            // 接走的插件不一定报得出口（via 可以是空串）：照实说「那边收下了」，别写出「送到了undefined」。
            const via = String(r?.via ?? '').trim()
            return { ok: true, note: via ? `问了，送到了${via}，还没答。` : '问了，那边收下了，还没答。', via }
          }
          const label = String(picked(r.answers, qid) ?? '').trim()
          if (!PRONOUN_VALUES.includes(label)) {
            // 认不出来就当没答：卡那边还开着，别替他挑一个。
            return { ok: true, note: '问了，但没听清，先不改。' }
          }
          const w = await applyPronounAnswer(root, id, label)
          if (!w.ok) return { ok: false, note: w.why }
          // 配置里明写了称呼（owner.slotName）时，写给她的字里 {T} 填的是称呼、不是代称，
          // 「以后就按『她』来叫」就不是真的了：照实说代称记下了、字里照旧是那个称呼。
          const slot = slotNameOf((await loadConfig(root).catch(() => ({ config: null }))).config)
          return slot
            ? { ok: true, note: `好，代称记成「${w.value}」了；写给你的字里照旧叫「${slot}」（这是配置里明写的称呼）。`, value: w.value }
            : { ok: true, note: `好，以后就按「${w.value}」来叫。`, value: w.value }
        } catch (err) {
          logLine('warn', ['代词：这次没问成', String(err?.code ?? err?.message ?? err).slice(0, 120)], root)
          return { ok: false, note: '这次没问上，等下次有机会再说。' }
        }
      },
    }),
  )
}
