/**
 * turnexport.js —— 把「此刻她读到的身份文档」导出成一份 markdown
 *
 * 为什么要有这个（2026-11-13，用户 m04163 认可缩小后的版本）：
 *   她每说一句话，背后同时有判断、疤、原话、素材、八股锚在供料，而身份文档的
 *   字数是有上限的（默认 2400 字）。超了怎么办？**整段不塞，不是截断**——
 *   所以「她为什么没提到我上周说的那件事」的答案，很可能只是那一段被挤掉了。
 *   这一点在界面上看不出来，只能把「这一轮的账」摊开给人看。
 *
 *   做成文件而不是面板，是为了守住「没有人格设置界面」：文件是死的，只能读。
 *   一旦做成面板，下一步就会有人想加「删掉她这条判断」的按钮，那就绕过事件流了。
 *
 * 两件事刻意不做：
 *   · 不往她的提示词里加任何东西（这份文件她读不到）
 *   · 不改人格逻辑（只读现成的 persona 装配结果）
 *
 * 谁调它：`GET /dsh-fish/turn/export`（设置页「说话」那一节底下的一颗只读按钮）。
 */

import { promises as fs } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { rootDir, paths, readEvents, writeAtomic } from './store.js'
import { loadConfig } from './settings.js'
import { tsMs } from './schema.js'
import { deriveSelf } from './derive.js'
import { isSharedSession } from './shared.js'
import { buildSections, assembleWithPlan, SELF_DOC_BUDGET, worldBeliefsOf, shownCount, timeZoneOf } from './persona.js'
import { basisText } from './basis.js'
import { selfDocPath, writeSelfDoc, continuityOf } from './selfdoc.js'
import { ownerWordOf } from './pronoun.js'
import { worksForDesk } from './works.js'

const pad = (n) => String(n).padStart(2, '0')

/** 文件名用的本地时刻：20261113-2315。用本地时间，因为人看的是本机的钟。 */
export function turnStamp(now = new Date()) {
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
}

const human = (now) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`

/**
 * 写一份 `out/turn-<时间戳>.md`。
 *
 * 先 `writeSelfDoc(root)` 再读文件：身份文档是派生物，落盘时才顺手重算；
 * 这样导出里的原文与「她此刻真读到的那份」是同一份，不是另算一遍。
 * 记账那部分（哪些段被裁）用 persona 装配时的同一套计算，避免两套数字。
 *
 * 永不抛：导出是调试用的旁路，失败只回报原因，不打断调用方。
 */
export async function writeTurnExport(root = rootDir(), now = new Date()) {
  const stamp = turnStamp(now)
  const file = join(paths(root).outDir, `turn-${stamp}.md`)
  try {
    // 2026-12-18 审计 G07-06：writeSelfDoc 失败时返回 {ok:false} 而不是抛错。
    // 以前丢掉返回值，磁盘上旧的「她的身份.md」会被当成此刻读到的那份导出。
    const written = await writeSelfDoc(root)
    const selfOk = written?.ok !== false
    const selfWhy = selfOk ? '' : String(written?.why ?? '身份文档没刷新')

    let text = ''
    let readOld = false
    try {
      text = await fs.readFile(selfDocPath(root), 'utf8')
      readOld = !selfOk && text.length > 0
    } catch {
      // 第一次还没写出身份文件：下面照常出账，原文留空并说明。
    }

    const { events } = await readEvents(root)
    const { config } = await loadConfig(root)
    const model = deriveSelf(events, {
      growthDays: config.growthDays,
      owner: config.owner,
      sharedSession: isSharedSession(config, events),
    })
    const sections = buildSections(model, {
      budget: config?.memory?.docBudget,
      shown: config?.memory?.beliefsShown,
      sleepKeep: config?.memory?.sleepKeep,
      echo: config?.memory?.echo !== false,
      anchor: config?.chat?.anchor === true,
      pronoun: ownerWordOf(config), // 明写了 owner.slotName 就填它
      continuity: await continuityOf(root, now.getTime(), events),
      // 导进来的这一位跳过我方那两条提示词禁令（与 writeSelfDoc 同一判定：只看 model）
      withBans: model?.persona?.imported !== true,
      // 2026-12-06（issue #213）：导出这一份必须跟 writeSelfDoc 的输入一模一样，
      // 否则算出来的「哪段被裁」对不上她真读到的那份——works / peopleOthers / soul / scene
      // 少传一个，那一段在计划里就不存在，导出会把「本来就没建」印成「被预算挤掉了」。
      works: await worksForDesk(root, { now: now.getTime() }).catch(() => ({ wip: null })),
      peopleOthers: config?.people?.others?.enabled === true,
      soul: config?.soul?.enabled === true,
      scene: config?.scene?.enabled === true,
      now: now.getTime(),
      timeZone: timeZoneOf(root, config),
    })
    const budget = Number(config?.memory?.docBudget ?? SELF_DOC_BUDGET)
    const plan = assembleWithPlan(sections, budget)
    const dropped = plan.plan.filter((s) => !s.kept)
    const shrunk = plan.plan.filter((s) => s.shrunk)

    // ---- 这张账是哪一刻的（2026-12-10，用户 m00187）----
    // 这份导出不是某一轮留下的快照：它是在导出这一刻重算的。以前标题写「这一轮」，
    // 读的人会以为能和某次对话逐字对上。现在把事件游标和配置指纹一起印出来：
    // 同一份游标 + 同一份指纹，重算出来才是同一份；换一个游标，就不是「那一轮」了。
    const lastEvent = events.length ? events[events.length - 1] : null
    const lastAt = lastEvent ? tsMs(lastEvent) : 0
    const cursor = `${events.length} 条${lastEvent
      ? `，最后一条 ${String(lastEvent.id ?? '')}（${lastAt > 0 ? human(new Date(lastAt)) : '时间未知'}）`
      : ''}`
    const fingerprint = createHash('sha256').update(JSON.stringify(config)).digest('hex').slice(0, 12)

    // ---- 每段去了哪（2026-11-28，外部报告 P1-7）----
    // 原来结果列只有三态，「长版放不下、换了短版」被显示成「保留」——
    // 于是「本来 412 字，被压成 60 字的指针版」看起来和完整保留一模一样。
    // 这里拆成四态，并多一列「账」：这一段是靠哪几条事件撑起来的。
    const outcome = (s) => {
      if (s.keep) return '核心（必留）'
      if (!s.kept) return '**裁掉**'
      if (s.shrunk) return `退短版（原 ${s.was ?? '?'} 字 → 现 ${s.chars} 字）`
      return '完整'
    }
    // 「账」列只报她真读到的量：有 lines 就用 lines（那几行），
    // 否则有 id 就写段名（说明这一段是通的，只是不按条数算）。都没有就写 `—`。
    const ledger = (s) => {
      if (!s.kept) return '—'
      const id = String(s.id ?? '')
      if (!id) return '—'
      if (Number.isFinite(Number(s.lines)) && Number(s.lines) > 0) return `\`${id}\` ${s.lines} 条`
      return `\`${id}\``
    }
    const rows = plan.plan
      .map((s) => `| ${s.label} | ${s.chars} | ${outcome(s)} | ${ledger(s)} |`)
      .join('\n')

    // ---- 判断的来路（2026-12-03，用户 m04463）----
    // 导出是给外人看的：她这一轮读到的三条判断，是从哪儿来的？
    //
    // 为什么要把「哪天写下的」和「来源」摆在一起：判断行本身只有内容和
    // `（12-02）` 这样的日期，读的人分不清那是她亲眼见的，还是别人转述、
    // 评论区看来的。听说的被印成知道的，是这份导出最容易误导的一处。
    //
    // 只列她**真读到**的那几条：这一段被预算挤掉时，一条都不列——列出来
    // 反而会让人以为她脑子里有这些。来源为空的**不补「没说来源」**：
    // 多数判断本来就来自亲眼所见，每行挂一句是噪声。
    const shownJudgments = (() => {
      // 2026-12-06（issue #213）：这里以前用 `some(id === 'beliefs' && kept && lines > 0)` 判「她读到了判断」，
      // 两处都错：① 她一条判断都还没有时，persona 根本不建这一段，`some` 为假 →
      // 导出说「整段被预算挤掉了」，可这一轮的预算一分都没花在它身上；
      // ② `lines > 0` 这个门槛让「有这一段但一条都没印」也落进「挤掉」，
      // 「她还没有自己的判断」那句因此永远走不到。现在把三种情形分开说。
      const sec = plan.plan.find((s) => String(s.id ?? '') === 'beliefs')
      if (!sec) return { mode: 'none' }
      if (!sec.kept) return { mode: 'cut' }
      return { mode: 'ok', list: worldBeliefsOf(model).slice(0, shownCount(config?.memory?.beliefsShown)) }
    })()
    const mmddOf = (b) => {
      const t = Date.parse(String(b?.since ?? ''))
      if (!Number.isFinite(t)) return ''
      const d = new Date(t)
      return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    }
    const judgmentSection = (() => {
      if (shownJudgments.mode === 'cut') {
        return [
          '## 判断的来路',
          '',
          '这一轮「你自己说过的话」整段被预算挤掉了——她一条判断都没读到。',
          '',
        ]
      }
      if (shownJudgments.mode === 'none') {
        return ['## 判断的来路', '', '她还没有自己的判断。', '']
      }
      const list = shownJudgments.list
      if (!list.length) {
        // 段建出来了（persona 会给空段印一句「还没有」），里面一条判断都没有。
        return ['## 判断的来路', '', '她还没有自己的判断。', '']
      }
      return [
        '## 判断的来路',
        '',
        '她此刻真读到的判断，都在下面。括号里是「哪天写下的」；有来源的会另外标出来。',
        '「听人转述的」「别人写的字」这类，说明这句话不是她亲眼见的。',
        '',
        ...list.map((b) => {
          const stamp = mmddOf(b)
          const src = basisText(b?.basis)
          return `- ${b.text}${stamp ? `（${stamp} 那天写下的）` : ''}${src ? ` · 来源：${src}` : ''}`
        }),
        '',
      ]
    })()

    const md = [
      '# 此刻，她读到的身份文档',
      '',
      `导出于 ${human(now)}（本机时间）。这份是导出时按当前事件与配置重算的，不是某一轮的快照。`,
      '',
      ...(selfOk
        ? []
        : [`**身份文档刷新失败**（${selfWhy}）：下面原文${readOld ? '是磁盘上最近一次成功写出的版本，不是她此刻读到的那份' : '不可用'}。`, '']),
      `**事件游标**：${cursor}。**配置指纹**：\`${fingerprint}\`。`,
      '',
      `**预算**：用了 ${plan.used} / ${plan.budget} 字；留下 ${plan.kept} 段，裁掉 ${dropped.length} 段。`,
      ...(shrunk.length ? [`其中 ${shrunk.length} 段退成了短版。`] : []),
      '',
      '## 每段去了哪',
      '',
      '| 段 | 字数 | 结果 | 账 |',
      '| --- | --- | --- | --- |',
      rows,
      '',
      '四态的意思：**核心（必留）** = 字数再紧也不裁；**完整** = 整段塞进去了；',
      '**退短版** = 这段有更短的版本，长版放不下时换了短版——她读到的是短那版，不是完整那段；',
      '**裁掉** = 那几句她此刻一个字都没看到（不是截断，是整段都没放进去）。',
      '',
      '「账」列是这一段的来路：`id` 是段表里的标识，后面的数字是这一段此刻带着几条。',
      '写 `—` 的段是「通的、但不按条数算」或者「这次没进去」。',
      '',
      dropped.length
        ? '被裁掉的段不是截断——那几句她此刻完全没看到。'
        : '这次导出没有段被裁掉：预算够，所有段都塞进去了。',
      '',
      ...judgmentSection,
      '## 原文',
      '',
      selfOk
        ? '下面这一份和她此刻读到的一致（也就是 `她的身份.md` 本身；导出时重算，不是某一轮的快照）。'
        : `**身份文档刷新失败**（${selfWhy}）：下面${readOld ? '这份是磁盘上最近一次成功写出的版本，不是她此刻读到的那份；' : '没有可用的身份文档原文；'}导出其余数字仍是按当前事件与配置重算的。`,
      '',
      '---',
      '',
      text || (selfOk ? '（这一次还没写出身份文件。）' : `（身份文档刷新失败：${selfWhy}。）`),
      '',
    ].join('\n')

    await writeAtomic(file, md)
    return {
      ok: selfOk,
      ...(selfOk ? {} : { why: `身份文档刷新失败（${selfWhy}），导出附的是磁盘上的旧版本` }),
      file,
      used: plan.used,
      budget: plan.budget,
      kept: plan.kept,
      total: plan.plan.length,
      dropped: dropped.map((s) => s.label),
      shrunk: shrunk.map((s) => s.label),
    }
  } catch (e) {
    return { ok: false, why: String(e?.message || e), file }
  }
}
