/**
 * turnexport.js —— 把「这一轮她读到的身份文档」导出成一份 markdown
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
import { join } from 'node:path'
import { rootDir, paths, readEvents, writeAtomic } from './store.js'
import { loadConfig } from './settings.js'
import { deriveSelf } from './derive.js'
import { isSharedSession } from './shared.js'
import { buildSections, assembleWithPlan, SELF_DOC_BUDGET, worldBeliefsOf, shownCount } from './persona.js'
import { basisText } from './basis.js'
import { selfDocPath, writeSelfDoc, continuityOf } from './selfdoc.js'
import { ownerWordOf } from './pronoun.js'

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
    await writeSelfDoc(root)

    let text = ''
    try {
      text = await fs.readFile(selfDocPath(root), 'utf8')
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
      now: now.getTime(),
    })
    const budget = Number(config?.memory?.docBudget ?? SELF_DOC_BUDGET)
    const plan = assembleWithPlan(sections, budget)
    const dropped = plan.plan.filter((s) => !s.kept)
    const shrunk = plan.plan.filter((s) => s.shrunk)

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
      const kept = plan.plan.some((s) => String(s.id ?? '') === 'beliefs' && s.kept && Number(s.lines) > 0)
      if (!kept) return null
      return worldBeliefsOf(model).slice(0, shownCount(config?.memory?.beliefsShown))
    })()
    const mmddOf = (b) => {
      const t = Date.parse(String(b?.since ?? ''))
      if (!Number.isFinite(t)) return ''
      const d = new Date(t)
      return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    }
    const judgmentSection = (() => {
      if (shownJudgments === null) {
        return [
          '## 判断的来路',
          '',
          '这一轮「你自己说过的话」整段被预算挤掉了——她一条判断都没读到。',
          '',
        ]
      }
      if (!shownJudgments.length) {
        return ['## 判断的来路', '', '她还没有自己的判断。', '']
      }
      return [
        '## 判断的来路',
        '',
        '她这一轮真读到的判断，都在下面。括号里是「哪天写下的」；有来源的会另外标出来。',
        '「听人转述的」「别人写的字」这类，说明这句话不是她亲眼见的。',
        '',
        ...shownJudgments.map((b) => {
          const stamp = mmddOf(b)
          const src = basisText(b?.basis)
          return `- ${b.text}${stamp ? `（${stamp} 那天写下的）` : ''}${src ? ` · 来源：${src}` : ''}`
        }),
        '',
      ]
    })()

    const md = [
      '# 这一轮，她读到的身份文档',
      '',
      `导出于 ${human(now)}（本机时间）。`,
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
      '**裁掉** = 那几句她这一轮一个字都没看到（不是截断，是整段都没放进去）。',
      '',
      '「账」列是这一段的来路：`id` 是段表里的标识，后面的数字是这一段此刻带着几条。',
      '写 `—` 的段是「通的、但不按条数算」或者「这一轮没进去」。',
      '',
      dropped.length
        ? '被裁掉的段不是截断——那几句她这一轮完全没看到。'
        : '这一轮没有段被裁掉：预算够，所有段都塞进去了。',
      '',
      ...judgmentSection,
      '## 原文',
      '',
      '下面这一份和她这一轮读到的逐字相同（也就是 `她的身份.md` 本身）。',
      '',
      '---',
      '',
      text || '（这一次还没写出身份文件。）',
      '',
    ].join('\n')

    await writeAtomic(file, md)
    return {
      ok: true,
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
