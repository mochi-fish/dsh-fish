/**
 * herpeople.js —— 让她能回头翻「她认识的人」：her_people 工具（1.1.0 S3-c）
 *
 * 和 `lib/herdiary.js` 同一个形状：只开一扇很窄的窗，**不是**给她一个读文件工具。
 *   - 参数只有一个名字（或名字里的几个字），或 `list`；
 *   - **不收路径**——`../`、绝对路径在这里没有入口；
 *   - 一次一份，正文截断到 `PEOPLE_READ_MAX`；
 *   - 读到的**不参与**身份文档拼装，也**不进** `her_recall`：
 *     身份文档里那一段只有三个人一行，完整的内容在事件流里，只有她主动翻才看得到。
 *
 * 为什么不能返回空字符串：返回空串，她会以为「翻成功了，但是空的」；
 * 名单为空时得直接说清「你自己的名单里还没记下谁」——那是事实，不是失败。
 */

import { toJsonSchema } from './toolschema.js'
import { rootDir, readEvents } from './store.js'
import { loadConfig } from './settings.js'
import { defineTool } from './tool.js'
import { guardRead } from './tenant.js'
import { deriveSelf } from './derive.js'
import { renderPerson, PEOPLE_READ_MAX } from './people.js'
import { fillOwner, ownerWordOf } from './pronoun.js'
import { looksLikeSystemHeard, normalizeScene } from './schema.js'
import { audienceVerdict, isHeardAllowed, isSharedSession, withheldHeardNotice, withoutRejectedHeard } from './shared.js'

/** 名字匹配词最长多少个字（防止她拿一整段话当名字）。 */
const WANT_MAX = 40

/**
 * 这一行在名单里怎么写。
 *
 * 2026-11-24 审计：从前这里写死「主人（你说的那个人）」，而她照名单里的字去查
 * 却查不到（那一行的 `name` 是空串，`findPerson` 比对的是名字）——名单在教她
 * 用一个查不到的说法。现在用她自己的称呼：她叫他「猫」，名单里就是「猫」。
 */
function labelOf(p, call) {
  if (p.id !== 'owner') return p.name || '（没留下名字）'
  return p.name || call || '你说的那个人'
}

function nameLine(p, call) {
  const n = labelOf(p, call)
  const aliases = Array.isArray(p.aliases) && p.aliases.length
    ? `（也叫「${p.aliases.join('」「')}」）`
    : ''
  const j = p.judgments[0]
  return j ? `- ${n}${aliases}：${j.guess ? '你猜过' : '你写过'}「${j.text.slice(0, 30)}」` : `- ${n}${aliases}`
}

/**
 * 注册 her_people 工具。
 *
 * @param {object} ctx dsh ctx
 * @param {object} deps `{ root }`
 */
export function registerHerPeople(ctx, deps = {}) {
  const root = deps.root ?? rootDir()
  return ctx.tools.register(
    defineTool({
      name: 'her_people',
      description:
        '翻你自己的名单：你怎么看这个人、这个人说过什么、你拒绝过什么。' +
        '名单里是你亲手记下的人，和跟你实在有过来往的人——不是世上所有人的名册。' +
        '不给名字就回一份名单；给一个名字（或者名字里的几个字、名单里给出的 id）就回那一个人；对上好几个会把候选摆出来。' +
        '一次一份，太长的会截断。',
      parameters: toJsonSchema({
        name: {
          type: 'string',
          required: false,
          description: '想看谁。全名、名字里的几个字，或者名单里给出的 p_ 开头 id 都行。不写就回一份名单。',
        },
        list: {
          type: 'boolean',
          required: false,
          description: '只想要一份名单：给 true 就只回名字，不出正文。',
        },
      }),
      output: {
        schema: {
          type: 'object',
          properties: {
            found: { type: 'boolean' },
            text: { type: 'string' },
            items: { type: 'array', items: { type: 'object' } },
          },
          required: ['found', 'text'],
        },
        render: (_args, out) => [{ type: 'text', text: out.text }],
      },
      async execute(args, exec) {
        // 2026-12-07（用户 m02895）：她对人的判断也是私事，和写类工具同一道门。
        const guard = guardRead(root, exec, 'her_people')
        if (!guard.ok) return { found: false, text: guard.note }
        try {
          // 读失败由外层 catch 统一说「翻不开」；不能吞成空事件假装名单是空的
          // （2026-12-17，审计 G19-06）。
          const { events: rawEvents } = await readEvents(root)
          const { config } = await loadConfig(root).catch(() => ({ config: {} }))
          const word = ownerWordOf(config)
          const cleanEvents = withoutRejectedHeard(Array.isArray(rawEvents) ? rawEvents : [])
          const shared = isSharedSession(config, rawEvents)
      const verdict = audienceVerdict(ctx, exec, 'her_people', { config, events: rawEvents, root })
          const withheldOwnerHeard =
            shared && !verdict.ownerOnly
              ? cleanEvents.filter(
                  (e) =>
                    e?.type === 'heard' &&
                    normalizeScene(e.scene) !== 'group' &&
                    (!e?.who?.id || String(e.who.id).trim() === 'owner') &&
                    String(e.text ?? '').trim() &&
                    !looksLikeSystemHeard(e.text),
                ).length
              : 0
          const events = shared && !verdict.ownerOnly
            ? cleanEvents.filter((e) => isHeardAllowed(e, verdict))
            : cleanEvents
          // 2026-11-24 审计：这里从前自己调 `peopleOf(events)`，**不传她的称呼**，
          // 于是主人那一行永远没有名字、靠 `topic` 写称呼的判断一条也挂不上——
          // 身份段里摆着「你对猫有过一句准话」，翻出来却没有这句；她按名单里的字
          // 去查也查不到。现在跟身份段走同一个派生（`deriveSelf`），一个真相源。
          const model = deriveSelf(events, {
            growthDays: config?.growthDays,
            owner: config?.owner,
          })
          const call = String(model?.name ?? '').trim().slice(0, WANT_MAX)
          // 2026-12-19（issue #266 关联）：her_people 是管理入口，不是世界展示窗。
          // 开关关掉只收起身份段里的别人；她自己登记过的人仍留在名单里，随时翻得到。
          const others = config?.people?.others?.enabled === true
          const all = Array.isArray(model?.people) ? model.people : []
          // 只有称呼、没有任何往来记录的人不摆：一个空壳子页面对她没信息量，
          // 还会让「你自己的名单里现在记着 N 个人」这个数虚高。
          const hasContent = (p) =>
            p.registered === true ||
            p.times > 0 || p.judgments.length > 0 || p.changed.length > 0 || p.said.length > 0 || p.didTo.length > 0
          const people = (others ? all : all.filter((p) => p.id === 'owner' || p.registered === true)).filter(hasContent)

          if (!people.length) {
            if (withheldOwnerHeard > 0) {
              return { found: false, text: fillOwner(withheldHeardNotice(withheldOwnerHeard), word) }
            }
            return {
              found: false,
              text:
                '你自己的名单里还没记下谁。哪天对某个人心里有了一句准话，' +
                '用 growth_commit 写下来、topic 填那个人的名字，这里就会有了。',
            }
          }

          const want = String(args?.name ?? '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, WANT_MAX)

          if (args?.list === true || !want) {
            // 2026-11-29（用户 m03353）：名单不再截 24 条——50 个实名的人里，
            // 后 26 个从前她永远看不见。名字本身很短，全列出来比藏一半有用。
            const listLines = [`你自己的名单里现在记着 ${people.length} 个人：`, ...people.map((p) => nameLine(p, call))]
            if (withheldOwnerHeard > 0) listLines.push(fillOwner(withheldHeardNotice(withheldOwnerHeard), word))
            return {
              found: true,
              items: people.map((p) => ({ id: String(p.id ?? ''), kind: 'person', name: labelOf(p, call) })),
              text: listLines.join('\n'),
            }
          }

          // 名单里写的是哪个字，就得能用那个字查到（见 `labelOf`）。
          // 2026-11-29（用户 m03353）：先认全名，再认几个字；几个字对上多个人的时候
          // 不替她挑——把候选摆出来，让她自己说清是哪一个。
          const label = (p) => labelOf(p, call)
          const namesOf = (p) => {
            const list = [label(p), ...(Array.isArray(p.aliases) ? p.aliases : [])].filter(Boolean)
            return [...new Set(list)]
          }
          const candidates = (list) =>
            list
              .map((p) => {
                const j = p.judgments[0]
                const tail = j ? `：你写过「${String(j.text ?? '').slice(0, 30)}」` : ''
                return `- ${label(p)}（${p.id}）${tail}`
              })
              .join('\n')
          const ambiguous = (list) =>
            [`有 ${list.length} 个人都对得上「${want}」：`, candidates(list), '要看哪一个，name 填全名或名字后面的 id。'].join('\n')
          let hit = people.filter((p) => p.id === want || namesOf(p).includes(want))
          if (hit.length > 1) return { found: true, text: ambiguous(hit) }
          if (!hit.length) {
            // issue #213：只认「名字里含她打的字」，不认「她打的字里含某个名字」。
            // 反方向会把「朋友26」当成在叫「朋友2」——名字短的那个把长名的人顶掉。
            const fuzzy = people.filter((p) => {
              return namesOf(p).some((n) => n && n.includes(want))
            })
            if (fuzzy.length > 1) return { found: true, text: ambiguous(fuzzy) }
            hit = fuzzy
          }
          if (!hit.length) {
            if (withheldOwnerHeard > 0 && (want === call || want === word || want === '你说的那个人')) {
              return { found: false, text: fillOwner(withheldHeardNotice(withheldOwnerHeard), word) }
            }
            return {
              found: false,
              text:
                `没找到「${want}」。你现在的名单里是：` +
                people.map((p) => labelOf(p, call)).join('、') +
                '。',
            }
          }
          // 明写了 owner.slotName 就填它（ownerWordOf）
          let text = hit.map((p) => renderPerson(p, { pronoun: word, startAt: model?.startAt })).join('\n\n')
          if (withheldOwnerHeard > 0 && hit.some((p) => p.id === 'owner')) {
            text += `\n${fillOwner(withheldHeardNotice(withheldOwnerHeard), word)}`
          }
          const items = hit.flatMap((p) => [
            { id: String(p.id ?? ''), kind: 'person', name: label(p) },
            ...p.judgments.map((j) => ({
              id: String(j.id ?? ''),
              kind: 'judgment',
              ts: j.at || null,
              verdict: j.verdict ?? null,
            })),
            ...(Array.isArray(p.changed) ? p.changed : []).map((c) => ({
              id: String(c.id ?? ''),
              kind: 'changed',
              ts: c.at || null,
              verdict: c.verdict ?? null,
              supersededBy: c.supersededBy || null,
            })),
          ])
          return {
            found: true,
            items,
            text: text.length > PEOPLE_READ_MAX ? `${text.slice(0, PEOPLE_READ_MAX)}…` : text,
          }
        } catch {
          // 读不出来就是读不出来，不说教、不假装成功。
          return { found: false, text: '这会儿翻不开，稍后再试。' }
        }
      },
    }),
  )
}
