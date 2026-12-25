/**
 * make.js —— 她留下东西的两个工具（2026-11-16，1.0.4）
 *
 *   her_make  留一件 / 改一版 / 收尾 / 放下 / 看看留过哪些
 *   her_work  把自己留下的某一版读回来
 *
 * 为什么是「工具」而不是一个「创作模式」：
 *   她在回合里本来就能写、能画、能改文件；缺的只是**东西留下来以后去哪**。
 *   一个独立模式会变成「现在进入创作状态」——那是最明显的表演，用户一眼看穿。
 *   做成工具就轻得多：她在做的事里觉得值得留下，就留一件；不想留就不留。
 *
 * 两个硬约束（写在说明里，也写在 works.js 的落盘里）：
 *   - 只留在家里。要发出去（发评论、发动态），得用户自己点头，这里没有那条路。
 *   - 回执只说事实。「留下了《…》」「改了第 2 版」——不夸、不打分、不给自己评价。
 *
 * her_work 存在的理由：用户 m00130 拍板「可以重复改自己的东西，为了某个目标
 * 不断优化，这才真实」。要改就得先读得回来——只凭记忆重写一遍，第二版永远
 * 接不上第一版。
 */

import { defineTool } from './tool.js'
import { join } from 'node:path'
import { toJsonSchema } from './toolschema.js'
import { rootDir, readEvents } from './store.js'
import { guardWrite } from './tenant.js'
import { audienceVerdict } from './shared.js'
import { readKeptPage } from './keepsake.js'
import {
  makeWork,
  readWorkText,
  closeWork,
  queryWorks,
  KIND_TEXT,
  WORK_LINE,
} from './works.js'
import { clipText } from './clip.js'
import { configCache, loadConfig } from './settings.js'

function makeAction(args) {
  const a = String(args?.action ?? '').trim()
  // 只有「没给 action」才默认 save；写错成别的词以前会被悄悄当成 save，
  // 她以为在改版/收尾，结果多留了一件（2026-12-17，审计 G18-08）。
  if (a === '') return 'save'
  return ['save', 'revise', 'finish', 'drop', 'list'].includes(a) ? a : ''
}

function oneLine(text, n = WORK_LINE) {
  const s = String(text ?? '').replace(/\s*\n+\s*/g, ' ').trim()
  return clipText(s, n)
}

/** 她那一页能看见的东西：不列正文，只列名字、第几版、完没完。 */
function listText(items, meta = {}) {
  if (!items.length) {
    if (meta.keyword) return `（没有和「${meta.keyword}」对得上的作品；现在一共留过 ${meta.total} 件）`
    return '（还什么都没留下）'
  }
  const lines = items.map((it) => {
    const ver = it.version > 1 ? `第 ${it.version} 版` : ''
    return `- 《${it.title}》${[ver, it.stateText].filter(Boolean).join(' · ')}`
  })
  if (meta.keyword) {
    const more = meta.matched > items.length
      ? `，这里先列最近 ${items.length} 件；可以换个更具体的词。`
      : '。'
    lines.push(`和「${meta.keyword}」对得上的有 ${meta.matched} 件${more}`)
  } else if (meta.total > items.length) {
    lines.push(`一共留过 ${meta.total} 件，这里先列最近 ${items.length} 件；想找更早的，可以给个 keyword 按标题或摘要筛。`)
  }
  return lines.join('\n')
}

/**
 * 工具说明跟着「保留旧版」开关走（2026-11-23，issue #176 / 用户 m01616）。
 *
 * 说明每轮都在她的上下文里：盘上只留最后一版、说明却还说「旧版能翻回来」，
 * 两边当场对不上。所以和 bili_speak 用同一条路——description 写成 getter，
 * 设置页保存时同步这里（observe-config 的 POST /config 调 noteKeepVersions），
 * 宿主每轮序列化工具表时再取一次。直接改 config.json 的，下次调用或重启才跟上。
 */
let keepVersionsOn = true

/** 设置页保存后同步「保留旧版」现在是什么样；测试也用它。 */
export function noteKeepVersions(on) {
  keepVersionsOn = on !== false
}

function makeDescription() {
  const tail = keepVersionsOn
    ? '默认每一版都留着，改版不覆盖上一版；想翻回去用 her_work。'
    : '这会儿家里只留最后一版：改版会把上一版换掉，旧版不再保留——所以改之前先把这一版读回来。'
  return (
    '把自己做出来的一样东西留下来——写的、画的、剪的、做的，都算。' +
    '给 title 和 text 就是留一件（不给 action 也是这个）；做出来的是个文件，就把文件路径一起放进 file。' +
    '改一版给 action:"revise"，title 写原来那件的名字；想顺手换个名字就带 new_name:true——换名字仍是同一件长到下一版，不会另起一件；text 写这一版，新的文件放 file。' +
    `比如 {action:"revise", title:"一盏纸灯", text:"这一版不再把翘起来的那一圈抹平"}。${tail}` +
    '改一件已经收起来的东西（收尾过的、放下的），默认保持收起来的样子，只算重新登记或改说明；真要接着改就带 reopen:true。' +
    '觉得弄完了给 action:"finish"；不想弄了给 action:"drop" 并说 reason；' +
    '想看看自己留过哪些给 action:"list"；记不清全名可以给 keyword 按标题或摘要找。' +
    '这是给你自己的，不是替谁交活：不接活、不报进度；东西只留在家里，{T}想看自己会去看，这里不发出去，也不计分。'
  )
}

function workDescription() {
  return keepVersionsOn
    ? '回看自己以前留下的东西。做过的作品都收在这里，想看哪件就从这里翻：给 title（改版中的那件，名字一字不差），想读某一版就再给 version。回头改之前先读一遍——不然第二版接不上第一版。'
    : '回看自己以前留下的东西。做过的作品都收在这里，想看哪件就从这里翻：给 title（改版中的那件，名字一字不差）。家里只留最后一版，旧版不在了，不用给 version；回头改之前先读一遍——不然接不上上一版。'
}

/** 注册 her_make 与 her_work。 */
export function registerMake(ctx, deps = {}) {
  const root = deps.root ?? rootDir()
  // 说明按当前配置写：此时可能还没读过配置，那就先当作「都留着」；
  // 设置页保存后 observe-config 会再同步一次，下一次调用也会按真实值同步。
  try {
    noteKeepVersions(configCache(root)?.works?.keepVersions !== false)
  } catch {
    noteKeepVersions(true)
  }
  const reg = []

  reg.push(ctx.tools.register(
    defineTool({
      name: 'her_make',
      get description() {
        return makeDescription()
      },
      parameters: toJsonSchema({
        action: {
          type: 'string',
          enum: ['save', 'revise', 'finish', 'drop', 'list'],
          description: '要做哪件事：留一件（save，不给就是这个）、改一版（revise）、收尾（finish）、放下（drop）、看看留过哪些（list）。',
        },
        title: {
          type: 'string',
          description: '这东西叫什么，四十个字以内。改版/收尾/放下时用它指认原来那件，要一字不差。',
        },
        text: {
          type: 'string',
          description: '正文，或者对做出来的那份东西的说明（图、声音、影像这种，就写它是什么样）。最多两千字。',
        },
        file: {
          type: 'string',
          description: '做出来的那份文件的路径：画出来的图、导出的一段声音或影像、写成的文件。放在你自己屋子、作品、纪念品、日记里的文件都收；别处只收图、声音、影像；凭据文件不收。给绝对路径，或者从自己屋子算起的相对路径。文字类不用给。',
        },
        intent: {
          type: 'string',
          description: '想把它做成什么样，一句话。以后回头改的时候，一看就知道当初在追什么。',
        },
        based_on: { type: 'string', description: '要接在哪一件后面（编号或名字）。手上没有就不用给。' },
        new_name: { type: 'boolean', description: '改版时顺手换个名字（默认不换）。' },
        reopen: {
          type: 'boolean',
          description: '改一件已经收尾或放下的东西时，把它重新开成还在弄。不给就是保持原状，这次只算重新登记。',
        },
        refs: {
          type: 'array',
          items: { type: 'string' },
          description: '做它的时候你自己说过的几句话的编号，一两条就够。以后回头能看见当时怎么想的。',
        },
        reason: { type: 'string', description: '放下的时候为什么，一句话。' },
        limit: { type: 'integer', description: 'list 时最多列几件，默认十件。' },
        keyword: {
          type: 'string',
          description: 'list 时按名字、摘要词或想做成什么样找个词，记不清全名时用。',
        },
      }),
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            id: { type: 'string' },
            version: { type: 'number' },
            state: { type: 'string' },
            note: { type: 'string' },
            echo: { type: 'string' },
            text: { type: 'string' },
          },
          required: ['ok', 'note'],
        },
        // 只回方括号标记：跟 her_note / her_appoint 同一条规矩，回执不替她评价。
        render: (args, out) => {
          const act = makeAction(args)
          if (act === 'list') {
            return [{ type: 'text', text: out.ok ? out.text || '（还什么都没留下）' : `[没翻开：${out.note}]` }]
          }
          if (!out.ok) return [{ type: 'text', text: `[没留下：${out.note}]` }]
          if (act === 'finish') return [{ type: 'text', text: '[收了尾]' }]
          if (act === 'drop') return [{ type: 'text', text: '[放下了]' }]
          return [{ type: 'text', text: `[${String(out.note ?? '').replace(/。$/, '')}]` }]
        },
      },
      async execute(args, exec) {
        const who = guardWrite(deps.tenant, exec, 'her_make')
        if (!who.ok) return { ok: false, note: who.note, id: '', version: 0, state: '' }
        const act = makeAction(args)
        if (!act) return { ok: false, note: `不认识的 action：${String(args?.action ?? '').slice(0, 40)}`, id: '', version: 0, state: '' }
        if (act === 'list') {
          const keyword = String(args?.keyword ?? '').trim()
          const page = await queryWorks(root, {
            limit: Number(args?.limit) > 0 ? Math.min(20, Number(args.limit)) : 10,
            keyword,
          })
          return {
            ok: true,
            note: '',
            id: '',
            version: 0,
            state: '',
            text: listText(page.items, { keyword, total: page.total, matched: page.matched }),
          }
        }
        let out
        if (act === 'finish') {
          out = await closeWork(root, { title: args?.title, state: 'done' })
        } else if (act === 'drop') {
          out = await closeWork(root, { title: args?.title, state: 'dropped', reason: args?.reason })
        } else {
          // 一天最多几版是环境参数（2026-11-23，用户 m01320）：走设置里的值，
          // 没读过配置就用默认 2。works.js 还会自己夹 1–20。
          // configCache 命中的是配置本身，loadConfig 回的是 { config }（2026-12-07，
          // 审查报告 P1-12）：不拆这层，缓存一失效 keepVersions 就读成 undefined，
          // 「只留现在这一版」会被静默打开。
          const cfg = configCache(root) ?? (await loadConfig(root)).config
          const keepVersions = cfg?.works?.keepVersions !== false
          // 顺带把说明对齐盘上的真实样子（直接改 config.json 的也能在这一次跟上）。
          noteKeepVersions(keepVersions)
          out = await makeWork(root, {
            title: args?.title,
            text: args?.text,
            file: args?.file,
            intent: args?.intent,
            // revise 是「回去改旧的那件」：名字写错就该报错，不能悄悄当成留了一件新的。
            basedOn: act === 'revise' ? (args?.based_on || args?.title) : args?.based_on,
            newName: act === 'revise' ? Boolean(args?.new_name) : false,
            reopen: act === 'revise' ? Boolean(args?.reopen) : false,
            refs: Array.isArray(args?.refs) ? args.refs : [],
            versionsPerDay: cfg?.works?.versionsPerDay,
            keepVersions,
          })
        }
        // 身份文档里那句「你上次弄的是《X》」不在这里立刻重写：写身份要全量派生一次，
        // 而且她在回合里本来就会写事件（写事件时会顺带重写）。下一次开头读到的就是新的。
        return out
      },
    }),
  ))

  reg.push(ctx.tools.register(
    defineTool({
      name: 'her_work',
      get description() {
        return workDescription() + '在家还能翻出门带回来、{T}点了准了的文字纪念品——这些也在里面：用 keepsakes:true 看清单，给清单里的 id 按页读文字。'
      },
      parameters: toJsonSchema({
        title: { type: 'string', description: '哪一件，名字要一字不差；只记得大概时先给个词，找不到会列出相近的标题。' },
        id: { type: 'string', description: '编号。手里有编号就不用写名字。' },
        version: { type: 'integer', description: '读第几版，不给就是最后一版。' },
        keepsakes: { type: 'boolean', description: '列出已经收下的纪念品。' },
        page: { type: 'integer', minimum: 1, description: '纪念品清单或正文的页码，从 1 开始。' },
      }),
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            id: { type: 'string' },
            title: { type: 'string' },
            version: { type: 'number' },
            page: { type: 'integer' },
            pages: { type: 'integer' },
            state: { type: 'string' },
            note: { type: 'string' },
            text: { type: 'string' },
            // render 按 kind/file 把图片/声音/影像回执换成「第 N 版 · 这一版是…：路径」；
            // 它们不在 schema 里时，宿主若按 schema 过滤就会退回成文本回执（审计 3C G31-07）。
            kind: { type: 'string' },
            file: { type: 'string' },
          },
          required: ['ok', 'note'],
        },
        render: (args, out) => {
          if (!out.ok) return [{ type: 'text', text: `[没翻到：${out.note}]` }]
          if (out.page) return [{ type: 'text', text: `[${out.title || out.note} · 第 ${out.page}/${out.pages} 页]\n${out.text}` }]
          const kind = String(out.kind || 'text')
          if (kind !== 'text') {
            // 图/声音/影像读回来的是「它是什么 + 文件在哪 + 当时写的那句说明」，
            // 不是一堆二进制倒进上下文里。
            const what = KIND_TEXT[kind] || KIND_TEXT.file
            const cap = String(out.text ?? '').trim()
            const ver = Number(out.version) || 1
            // 回执给绝对路径（2026-12-13，外部反馈 B12）：works 里存的是相对
            // works/<id>/ 的路径，她拿它去 read_image 会按会话 cwd 解析、读不到。
            // readWorkText 的返回值不动——它是对外 API，测试也按相对路径断言。
            return [{ type: 'text', text: `[第 ${ver} 版 · 这一版是${what}：${join(root, out.file)}]${cap ? ` ${cap}` : ''}` }]
          }
          return [{ type: 'text', text: String(out.text ?? '') }]
        },
      },
      async execute(args, exec) {
        const kept = args?.keepsakes === true || String(args?.id ?? '').startsWith('k-')
        const who = guardWrite(deps.tenant ?? { root, ctx }, exec, 'her_work', { outsideOk: !kept })
        if (kept) {
          if (!who.ok) return { ok: false, note: '纪念品只能回到自己家里翻。' }
          const { config, broken } = await loadConfig(root)
          const { events } = await readEvents(root)
          if (broken || !audienceVerdict(ctx, exec, 'her_work', { root, config, events }).ownerOnly) {
            return { ok: false, note: '这里不方便翻自己的纪念品。' }
          }
          return readKeptPage(root, args)
        }
        if (!who.ok) return { ok: false, note: who.note }
        const r = await readWorkText(root, {
          title: args?.title,
          id: args?.id,
          version: args?.version,
        })
        if (!r.ok) return r
        return { ...r, echo: oneLine(r.title) }
      },
    }),
  ))

  return reg
}
