/**
 * herperson.js —— 她自己记人（1.1.4，issue #183）
 *
 * 从前「人」只有一个来源：事件里的 `who`。而他的原话几乎不带 `who`，
 * 于是身份段里永远只有{T}一个，她写过「小周这人嘴硬」也挂不到小周名下。
 *
 * 这个工具只做一件事：让她把一个人**显式**记下来（名字、是哪一种人、一句这是谁），
 * 之后 `growth_commit` 的 `about` 就能按那个 `p_` 开头的 id 挂判断。
 *
 * 三条边界：
 *   - **不猜**：同名命中多个时不替她挑，直接说清候选；建人也不从正文里自动认人。
 *   - **只写事件流**：人是一条 `person_add` 事件，和别的东西一样只能追加、不能改。
 *   - **不读文件、不收路径**：和 her_people 一样是一扇窄窗。
 */

import { toJsonSchema } from './toolschema.js'
import { rootDir, readEvents, appendEvent } from './store.js'
import { loadConfig } from './settings.js'
import { fillOwner, ownerWordOf, slotNameOf } from './pronoun.js'
import { defineTool } from './tool.js'
import { guardWrite } from './tenant.js'
import { logLine } from './log.js'
import { deriveSelf } from './derive.js'
import { normalizeScene } from './schema.js'
import { audienceVerdict, isHeardAllowed, isSharedSession, withheldHeardNotice, withoutRejectedHeard } from './shared.js'
import {
  PERSON_ANON_MAX,
  PERSON_REGISTRY_MAX,
  PERSON_NATURE_TEXT,
  PERSON_NAME_MAX,
  PERSON_NOTE_MAX,
  freshPersonId,
  normalizeNature,
  normalizePersonName,
  normalizePid,
} from './person.js'

/** `nature` 的取值，回给模型时用同一套词。 */
const NATURES = Object.keys(PERSON_NATURE_TEXT)

/**
 * 把一条人事件说成一句人话（回执/名单共用）。
 * 只描述机器状态，不写成完整句子——她不会把回执当成自己的话。
 */
function describe(row, call) {
  const nature = PERSON_NATURE_TEXT[row.nature] || PERSON_NATURE_TEXT.real
  const name = row.name || row.id
  return `${name}（${nature}）${row.note ? `：${row.note}` : ''}`
}

/**
 * 名单里的一行：名字、哪一种人、一句「这是谁」（只留开头），和 id。
 *
 * 2026-11-29（用户 m03353）：名单从前只回前 24 条，实名 50 个时后 26 个会查不到。
 * 每人一行、note 只留开头，70 行也放得下——名单是给她看的，不该有查不到的人。
 */
function listLine(row) {
  const nature = PERSON_NATURE_TEXT[row.nature] || PERSON_NATURE_TEXT.real
  const name = row.name || '（没名字）'
  const aliases = Array.isArray(row.aliases) && row.aliases.length
    ? `（也叫「${row.aliases.join('」「')}」）`
    : ''
  const note = String(row.note ?? '').replace(/\s+/g, ' ').trim()
  const brief = note.length > 40 ? `${note.slice(0, 40)}…` : note
  return `- ${name}${aliases}（${nature}）${brief ? `：${brief}` : ''}　${row.id}`
}

/** 已登记的人（按先后顺序，同 id 以后写的为准；被并掉的并进目标那一个）。
 *
 * `person_drop`（1.1.4，用户 m02973）只把这一行从名单里拿掉，不删事件：
 * 她再 add 一次同一个 pid 就复活——所以这里按事件顺序算，drop 之后再 add 能加回来。
 */
function registered(events) {
  const byId = new Map()
  const mergeTo = new Map()
  const aliasesById = new Map()
  for (const e of Array.isArray(events) ? events : []) {
    if (e?.type === 'person_merge') {
      const from = normalizePid(e.pid)
      const into = normalizePid(e.into)
      if (from && into && from !== into) mergeTo.set(from, into)
      continue
    }
    if (e?.type === 'person_drop') {
      const id = normalizePid(e.pid)
      if (id) byId.delete(id)
      continue
    }
    if (e?.type === 'person_alias') {
      const id = normalizePid(e.pid)
      const alias = normalizePersonName(e.text)
      if (id && alias) {
        const arr = aliasesById.get(id) || []
        if (!arr.includes(alias)) arr.push(alias)
        aliasesById.set(id, arr)
      }
      continue
    }
    if (e?.type !== 'person_add') continue
    const id = normalizePid(e.pid)
    if (!id) continue
    byId.set(id, {
      id,
      name: normalizePersonName(e.name) || '',
      nature: normalizeNature(e.nature),
      note: String(e.text ?? '').slice(0, PERSON_NOTE_MAX),
      at: Number(Date.parse(String(e.ts ?? ''))) || 0,
    })
  }
  const fold = (id) => {
    let cur = id
    for (let i = 0; i < 8; i += 1) {
      const next = mergeTo.get(cur)
      if (!next || next === cur) return cur
      cur = next
    }
    return cur
  }
  const rows = [...byId.values()].filter((r) => fold(r.id) === r.id)
  for (const row of rows) {
    const aliases = []
    for (const [pid, arr] of aliasesById) {
      if (fold(pid) !== row.id) continue
      for (const alias of arr) {
        if (alias !== row.name && !aliases.includes(alias)) aliases.push(alias)
      }
    }
    if (aliases.length) row.aliases = aliases
  }
  return rows.sort((a, b) => a.at - b.at)
}

/**
 * 事件流里出现过的所有 pid（含已 drop、已被 merge 掉的）。
 *
 * 为什么连放掉的也算：`person_drop` 只把人从名单里拿掉，同 id 再 add 会复活旧人
 * （见上面 registered 的说明）。新登记如果复用这种 id，复活出来的是另一个人，
 * 旧判断也会跟着挂过来。
 */
function usedPids(events) {
  const used = new Set()
  for (const e of Array.isArray(events) ? events : []) {
    if (e?.type !== 'person_add' && e?.type !== 'person_drop' && e?.type !== 'person_merge') continue
    const id = normalizePid(e?.pid)
    if (id) used.add(id)
    if (e?.type === 'person_merge') {
      const into = normalizePid(e?.into)
      if (into) used.add(into)
    }
  }
  return used
}

/** 按 id 或名字找到唯一一个人；找不到返回 ``，同名多个返回 `ambiguous`。 */
function resolveOne(rows, want) {
  const key = String(want ?? '').trim()
  if (!key) return { id: '', why: '没说要记的是谁。' }
  const pid = normalizePid(key)
  if (pid) {
    const hit = rows.find((r) => r.id === pid)
    return hit ? { id: hit.id } : { id: '', why: `没有 ${pid} 这个人。` }
  }
  const name = normalizePersonName(key)
  const hits = rows.filter((r) => r.name === name || (Array.isArray(r.aliases) && r.aliases.includes(name)))
  if (hits.length === 1) return { id: hits[0].id }
  if (hits.length > 1) {
    return {
      id: '',
      why: `叫「${name}」的不止一个人：${hits.map((r) => `${r.id}（${PERSON_NATURE_TEXT[r.nature] || ''}）`).join('、')}。用 id 说是哪一个。`,
    }
  }
  return { id: '', why: `还没有叫「${name}」的人。` }
}

/** 一个 pid 在事件流里的登记史（审计 G19-04：允许把 drop 掉的人按原 id 记回来）。 */
function pidHistory(events, pid) {
  let seenAdd = false
  let seenDrop = false
  let active = false
  let merged = false
  for (const e of Array.isArray(events) ? events : []) {
    if (e?.type === 'person_add' && normalizePid(e.pid) === pid) {
      seenAdd = true
      active = true
    } else if (e?.type === 'person_drop' && normalizePid(e.pid) === pid) {
      seenDrop = true
      active = false
    } else if (e?.type === 'person_merge') {
      if (normalizePid(e.pid) === pid) {
        merged = true
        active = false
      }
    }
  }
  return { seenAdd, seenDrop, active, merged }
}

/** 名额（1.1.4，用户 m02973）：实名 50 个、没名字的 20 个，分开算。 */
function countsOf(rows) {
  const anon = rows.filter((r) => r.nature === 'anonymous').length
  return { real: rows.length - anon, anon }
}

/**
 * 名额满了的时候给她几个「可以放掉」的候选（1.1.4，用户 m02973）。
 *
 * 判据只有两条：挂的判断少的先放、最久没被提到的先放。
 * 只列不挑——放掉哪个是她的事，工具不替她决定。
 */
function dropCandidates(events, rows, limit = 4) {
  const lastSeen = new Map()
  const judged = new Map()
  for (const e of Array.isArray(events) ? events : []) {
    const at = Number(Date.parse(String(e?.ts ?? ''))) || 0
    const pid = normalizePid(e?.about)
    if (pid) {
      if (at > (lastSeen.get(pid) || 0)) lastSeen.set(pid, at)
      if (e?.type === 'utterance' || e?.type === 'revise') judged.set(pid, (judged.get(pid) || 0) + 1)
    }
    const wid = normalizePid(e?.who?.id)
    if (wid && at > (lastSeen.get(wid) || 0)) lastSeen.set(wid, at)
  }
  return rows
    .slice()
    .sort((a, b) => {
      const ja = judged.get(a.id) || 0
      const jb = judged.get(b.id) || 0
      if (ja !== jb) return ja - jb
      return (lastSeen.get(a.id) || 0) - (lastSeen.get(b.id) || 0)
    })
    .slice(0, limit)
    .map((r) => `${r.name || '（没名字）'}（${r.id}${judged.get(r.id) ? `，挂着 ${judged.get(r.id)} 条判断` : '，没挂过判断'}）`)
}

/**
 * 注册 her_person 工具。
 *
 * @param {object} ctx dsh ctx
 * @param {object} deps `{ root, tenant }`
 */
export function registerHerPerson(ctx, deps = {}) {
  const root = deps.root ?? rootDir()
  return ctx.tools.register(
    defineTool({
      name: 'her_person',
      description:
        '哪天你心里把一个人跟别的人分开了——{T}提过的朋友、你读到的作者、群里那个人——就先把这个人记进你自己的名单：' +
        '叫什么、是哪一种人、一句话说清这是谁。以后写**关于这个人的**判断时，growth_commit 的 about 填这个 id；' +
        '写事情、写你自己、写世界的判断都不要填——填错会挂到那个人名下。' +
        'add 记一个人；list 看你自己记下的名单（第一行永远是{T}本人，写着你现在怎么叫{T}）；alias 给同一个人再加一个叫法；merge 把记重的两个人并成一个；' +
        'drop 把不再需要单独记的人放掉（判断与材料都还在，只是不再摆出来）。' +
        '这份名单只归你自己：你亲手记下的，一直都在这里。',
      parameters: toJsonSchema({
        action: {
          type: 'string',
          required: true,
          enum: ['add', 'list', 'alias', 'merge', 'drop'],
          description: '要做哪件事：add 记一个人、list 看名单、alias 加一个叫法、merge 并掉重复的那个、drop 放掉一个。',
        },
        name: {
          type: 'string',
          required: false,
          description: `add 时要记的人叫什么（${PERSON_NAME_MAX} 字以内；没名字的人可以不填）。alias/merge/drop 也可以用它代替 id。`,
        },
        nature: {
          type: 'string',
          required: false,
          enum: NATURES,
          description: 'add 时必填：这是哪一种人。real 现实里的人 / fictional 作品里的角色 / author 写东西的人 / group 群里的人 / self 我自己 / anonymous 没有名字的人。',
        },
        note: {
          type: 'string',
          required: false,
          description: `add 时必填：一句话说清这是谁（${PERSON_NOTE_MAX} 字以内），比如「{T}的朋友，嘴硬」。只写名字，以后就想不起来了。`,
        },
        id: {
          type: 'string',
          required: false,
          description: 'alias/merge/drop 时指认原来那个人：填 p_ 开头的 id。add 时可选：填一个以前被 drop 掉的 id，把那个人记回来。',
        },
        alias: {
          type: 'string',
          required: false,
          description: 'alias 时必填：同一个人的另一个叫法（比如「周哥」）。',
        },
        into: {
          type: 'string',
          required: false,
          description: 'merge 时必填：并到哪一个人（p_ 开头）。被并掉的那个 id 以后不再使用。',
        },
      }),
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            id: { type: 'string' },
            note: { type: 'string' },
          },
          required: ['ok', 'id', 'note'],
        },
        render: (args, out) => {
          if (!out.ok) return [{ type: 'text', text: `[没成：${out.note}]` }]
          // 不同 action 的回执前缀要对应真实动作：查名单/放下/合并不该都说「记下了」
          // （2026-12-17，审计 G31-13）。
          const act = String(args?.action ?? '').trim()
          if (act === 'list') return [{ type: 'text', text: `[名单] ${out.note}` }]
          if (act === 'drop') return [{ type: 'text', text: `[放下了] ${out.note}` }]
          if (act === 'merge') return [{ type: 'text', text: `[合并了] ${out.note}` }]
          if (act === 'alias') return [{ type: 'text', text: `[加上了] ${out.note}` }]
          return [{ type: 'text', text: `[记下了] ${String(out.note ?? '').replace(/^记下了：/, '')}` }]
        },
      },
      async execute(args, exec) {
        const who = guardWrite(deps.tenant, exec, 'her_person')
        if (!who.ok) return { ok: false, id: '', note: who.note }
        try {
          // 读失败不要当空事件：否则会误报名额、误报「还没记过」（2026-12-17，审计 G19-06）。
          let rawEvents
          try {
            ({ events: rawEvents } = await readEvents(root))
          } catch {
            return { ok: false, id: '', note: '这会儿翻不开记录，稍后再试。' }
          }
          const { config } = await loadConfig(root).catch(() => ({ config: {} }))
          const rawList = Array.isArray(rawEvents) ? rawEvents : []
          const cleanList = withoutRejectedHeard(rawList)
          const shared = isSharedSession(config, rawList)
      const verdict = audienceVerdict(ctx, exec, 'her_person', { config, events: rawList, root })
          const withheldPrivate =
            shared && !verdict.ownerOnly
              ? cleanList.filter((e) => e?.type === 'heard' && normalizeScene(e.scene) !== 'group' && String(e.text ?? '').trim()).length
              : 0
          const list = shared && !verdict.ownerOnly ? cleanList.filter((e) => isHeardAllowed(e, verdict)) : cleanList
          const model = deriveSelf(list, { growthDays: config?.growthDays, owner: config?.owner })
          const rows = registered(list)
          const action = String(args?.action ?? '').trim()
          const call = String(model?.name ?? '').trim()
          // 2026-12-01（用户 m01484）：名单第一行永远是{T}本人。
          // 名字取 `model.name`——她此刻怎么叫，就写什么；改了称呼这里自动跟着换，
          // 不回退旧名。查人时也只认这个名字，免得她拿着旧称呼还找得到。
          const ownerRow = (model?.people || []).find((p) => p.id === 'owner')
          // 这一行是写给她看的，「你」在这里是她自己；没起过称呼时写{T}，不写「你」。
          const ownerName = call || '{T}'
          const ownerLast = ownerRow?.judgments?.[0]
          const ownerBrief = ownerLast
            ? String(ownerLast.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
            : ''
          // 明写了 owner.slotName 时 {T} 填的就是称呼，「兔（兔本人）」读着像两个人，换个说法。
          const ownerLine =
            (slotNameOf(config) ? `- ${ownerName}（这一行就是{T}）` : `- ${ownerName}（{T}本人）`) +
            (ownerRow?.judged ? `${ownerRow.judged} 条判断` : '还没有判断') +
            (ownerBrief ? `，最近一条：「${ownerBrief}${ownerBrief.length >= 40 ? '…' : ''}」` : '')
          const resolvePerson = (want) => {
            const key = String(want ?? '').trim()
            if (call && key === call) return { id: 'owner' }
            return resolveOne(rows, want)
          }

          if (action === 'list') {
            const lines = rows.map((r) => listLine(r))
            // 名额（1.1.4，用户 m02973）：两个名额分开报，快满的时候她自己心里有数。
            const n = countsOf(rows)
            const head = rows.length
              ? `除了{T}，你自己记下的名单里现在记着 ${rows.length} 个人（实名 ${n.real}/${PERSON_REGISTRY_MAX}、没名字的 ${n.anon}/${PERSON_ANON_MAX}）：`
              : '除了{T}，你自己记下的名单里还没单独记过别人。哪天有人被你从「大家」里分出来，用 her_person add 记一下：叫什么、是哪一种人、一句话说清这是谁。'
            const outLines = [head, ownerLine, ...lines]
            if (withheldPrivate > 0) outLines.push(fillOwner(withheldHeardNotice(withheldPrivate), ownerWordOf(config)))
            return { ok: true, id: 'owner', note: outLines.join('\n') }
          }

          if (action === 'add') {
            if (!String(args?.nature ?? '').trim()) {
              return { ok: false, id: '', note: '要说清这是哪一种人：现实里的、作品里的、写东西的、群里的、你自己，还是没名字的人。' }
            }
            const nature = normalizeNature(args?.nature)
            // 没名字的人（1.1.4，用户 m02973）：可以不留名字，但那句「怎么认出来的」必须留着，
            // 否则下次见面她自己也不知道是不是同一个。
            const name = normalizePersonName(args?.name)
            if (!name && nature !== 'anonymous') return { ok: false, id: '', note: '先说要记的人叫什么。' }
            const note = String(args?.note ?? '').trim()
            if (note.length < 4) {
              return { ok: false, id: '', note: '再说一句这是谁——只写一个名字，以后就想不起来了。' }
            }
            // 名额（1.1.4，用户 m02973）：实名 50、没名字的 20，分开算。
            // 满了不静默丢，回一句人话并给几个可以放掉的候选——她自己决定放谁。
            const n = countsOf(rows)
            const cap = nature === 'anonymous' ? PERSON_ANON_MAX : PERSON_REGISTRY_MAX
            const used = nature === 'anonymous' ? n.anon : n.real
            if (used >= cap) {
              const pool = rows.filter((r) => (r.nature === 'anonymous') === (nature === 'anonymous'))
              const hints = dropCandidates(list, pool)
              return {
                ok: false,
                id: '',
                note:
                  (nature === 'anonymous'
                    ? `没名字的人已经记满了（${PERSON_ANON_MAX} 个）。`
                    : `记的人已经太多了（实名 ${PERSON_REGISTRY_MAX} 个），记满了。`) +
                  `要腾位置就把其中一个放掉：her_person drop。<br>可以先看这几个：${hints.join('；')}`.replace('<br>', '\n'),
              }
            }
            // 同名（1.1.4，用户 m02973）：允许记两个同名的人，但必须用那句「这是谁」区分开。
            // 同一句话再说一遍就是记过了，回原来的 id，不新增。
            const dup = name ? rows.find((r) => r.name === name) : null
            if (dup && dup.note === note) {
              return { ok: false, id: dup.id, note: `已经记过叫「${name}」的了：${dup.id}。如果是同一个人，用 alias 加叫法。` }
            }
            let pid = ''
            const wantedId = String(args?.id ?? '').trim()
            if (wantedId) {
              const oldPid = normalizePid(wantedId)
              if (!oldPid) return { ok: false, id: '', note: '要复活旧人请给 p_ 开头的 id。' }
              const hist = pidHistory(rawList, oldPid)
              if (hist.active) return { ok: false, id: oldPid, note: `这个 id 还在名单里（${oldPid}）。要给同一个人改叫法，用 alias。` }
              if (hist.merged) return { ok: false, id: '', note: `这个 id 已经被并掉了（${oldPid}），不能再拿来记新的人。` }
              if (!hist.seenAdd || !hist.seenDrop) {
                return { ok: false, id: '', note: `这个 id 没在名单里（${oldPid}）。要记新的人，不用给 id。` }
              }
              pid = oldPid
            } else {
              pid = freshPersonId(usedPids(rawList))
            }
            await appendEvent(
              {
                type: 'person_add',
                text: note.slice(0, PERSON_NOTE_MAX),
                pid,
                name,
                nature,
                ...(who.sessionId ? { sessionId: who.sessionId } : {}),
              },
              { day: model.day, stage: model.stage, source: 'tool' },
              root,
            )
            logLine('info', ['her_person: 记下一个人', `id=${pid}`, `name=${name || '(没名字)'}`, `nature=${nature}`], root)
            const tail = dup
              ? `现在有两个叫「${name}」的人（${dup.id} 和 ${pid}），写判断时用 id 说清是哪一个。`
              : `以后写**关于这个人的**判断时，about 填 ${pid}；写别的事不要填这个。`
            return { ok: true, id: pid, note: `记下了：${name || '（没名字）'}（${PERSON_NATURE_TEXT[nature] || ''}）。${tail}` }
          }

          if (action === 'drop') {
            const target = resolvePerson(args?.id || args?.name)
            if (!target.id) return { ok: false, id: '', note: target.why }
            if (target.id === 'owner') return { ok: false, id: '', note: '这一行说的是{T}本人，不能从名单里放掉。' }
            await appendEvent(
              {
                type: 'person_drop',
                text: '不再单独记这个人',
                pid: target.id,
                ...(who.sessionId ? { sessionId: who.sessionId } : {}),
              },
              { day: model.day, stage: model.stage, source: 'tool' },
              root,
            )
            return {
              ok: true,
              id: target.id,
              note: `放掉了 ${target.id}：名单里不再摆出来。写过的判断与材料都还在账本里，以后再想记这个人，用同一个 id 记一次就回来了。`,
            }
          }

          if (action === 'alias') {
            const target = resolvePerson(args?.id || args?.name)
            if (!target.id) return { ok: false, id: '', note: target.why }
            if (target.id === 'owner') return { ok: false, id: '', note: '这一行说的是{T}本人，不用再起别的叫法；你想怎么叫{T}，下次直接叫就行。' }
            const alias = normalizePersonName(args?.alias)
            if (!alias) return { ok: false, id: '', note: '要加的叫法没写。' }
            await appendEvent(
              {
                type: 'person_alias',
                text: alias,
                pid: target.id,
                ...(who.sessionId ? { sessionId: who.sessionId } : {}),
              },
              { day: model.day, stage: model.stage, source: 'tool' },
              root,
            )
            return { ok: true, id: target.id, note: `「${alias}」也算 ${target.id} 了。` }
          }

          if (action === 'merge') {
            const from = resolvePerson(args?.id || args?.name)
            if (!from.id) return { ok: false, id: '', note: from.why }
            const into = resolvePerson(args?.into)
            if (!into.id) return { ok: false, id: '', note: into.why }
            if (from.id === 'owner' || into.id === 'owner') return { ok: false, id: '', note: '这一行说的是{T}本人，不能并到别人身上，也不能被别人并进来。' }
            if (from.id === into.id) return { ok: false, id: from.id, note: '这两个是同一个人，不用并。' }
            await appendEvent(
              {
                type: 'person_merge',
                text: `并到 ${into.id}`,
                pid: from.id,
                into: into.id,
                ...(who.sessionId ? { sessionId: who.sessionId } : {}),
              },
              { day: model.day, stage: model.stage, source: 'tool' },
              root,
            )
            return { ok: true, id: into.id, note: `把 ${from.id} 并到 ${into.id} 了；以后都算这一个人。` }
          }

          return { ok: false, id: '', note: 'action 只有 add / list / alias / merge / drop 五种。' }
        } catch (err) {
          logLine('warn', ['her_person: 没写成', err?.message ?? err], root)
          return { ok: false, id: '', note: '这条没记下。' }
        }
      },
    }),
  )
}
