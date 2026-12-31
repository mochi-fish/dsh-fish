/**
 * scrub.test.mjs —— 正文里漏出的工具调用语法要被洗掉（2026-11-10）
 *
 * 案发：外部用户两个人都看到「正文」里明晃晃夹着
 *   <her_note action="list" filter="open"/>
 * 和成串的 `</｜｜DSML｜｜ invoke>`。她自己的账本是干净的（markup.js 早就挡了），
 * 脏的只是会话里那条 assistant 原文。这是最后一道：模型吐出 chunk 的时候洗掉。
 *
 * 两条底线钉在这里：
 *   1. 正常正文一个字符都不许动（`a < b`、`<div>`、中文标点）；
 *   2. 清洗自己炸了必须原样放行——少洗一次只是多一行脏字，
 *      把流打断了是她这一轮整个说不出来。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  EMPTY_AFTER_SCRUB,
  attachStreamScrub,
  hasLeakedToolSyntax,
  scrubbedToolNames,
  stripLeakedToolSyntax,
} from '../lib/scrub.js'
import { noteRegisteredTool } from '../lib/toolreg.js'

const DSML = '｜｜DSML｜｜'

// 工具名要靠活体注册记录才认得全；测试里没有那套注册流程，直接喂一遍。
noteRegisteredTool('her_note')
noteRegisteredTool('her_recall')

test('自闭合的工具标签整段拿掉，前后真话留着', () => {
  const raw = '那你有话就说，没话就歇着。\n<her_note action="list" filter="open"/>\n我这边不用你陪着我。'
  const out = stripLeakedToolSyntax(raw)
  assert.equal(out, '那你有话就说，没话就歇着。\n我这边不用你陪着我。')
})

test('带参数的成对标签连里面的参数一起拿掉（那不是话）', () => {
  const raw = '我想想。<her_recall query="上次说的那件事">{"limit":3}</her_recall>嗯，记起来了。'
  assert.equal(stripLeakedToolSyntax(raw), '我想想。嗯，记起来了。')
})

test('只剩收尾标签也认得', () => {
  assert.equal(stripLeakedToolSyntax('前半句</her_note>后半句'), '前半句后半句')
})

test('成串的 DSML 收尾标记洗掉，前面的真话不留残渣', () => {
  const raw = `不是说手气差。${DSML}` // 截在这里，后面没写完
  assert.equal(stripLeakedToolSyntax(raw), '不是说手气差。')
  const chain = `</${DSML} parameter> </${DSML} invoke> </${DSML} calls>`
  assert.equal(stripLeakedToolSyntax(chain), '')
})

test('只有标记的一步返回空串（意思是这一步她没有正文）', () => {
  assert.equal(stripLeakedToolSyntax(`</${DSML} invoke>`), '')
  assert.equal(stripLeakedToolSyntax('<her_note action="list"/>'), '')
  assert.equal(stripLeakedToolSyntax(''), '')
})

test('参数壳出现在正文任意位置都认（issue #166 跟进）', () => {
  // 上一版只认「整段被包住」，这几种 hasLeakedToolSyntax 判 false、静默漏出去
  const shapes = [
    ['好，我记下了。\n\n<parameter name="text">明天九点。</parameter>\n</invoke>', '好，我记下了。\n\n明天九点。'],
    ['我先说一句。<parameter name="text">明天九点。</parameter>后面还有话。', '我先说一句。明天九点。后面还有话。'],
    ['<parameter name="text">明天九点。</parameter></invoke>。', '明天九点。'],
    ["<parameter name='text'>明天九点。</parameter>", '明天九点。'],
    [
      '<invoke name="her_note"><parameter name="action">add</parameter>'
      + '<parameter name="text">明天九点。</parameter></invoke>',
      '明天九点。',
    ],
  ]
  for (const [raw, want] of shapes) {
    assert.equal(hasLeakedToolSyntax(raw), true, `该认出来：${raw}`)
    assert.equal(stripLeakedToolSyntax(raw), want, `该洗干净：${raw}`)
  }
  // 参数名不该被剥进正文（G 的旧症状）
  assert.equal(stripLeakedToolSyntax(shapes[4][0]).includes('add'), false)
})

test('参数壳整段包住时剥壳留话（issue #166）', () => {
  const raw = '<parameter name="text">我把窗关上了。</parameter>\n</invoke>'
  assert.equal(stripLeakedToolSyntax(raw), '我把窗关上了。')
  assert.equal(hasLeakedToolSyntax(raw), true)
  // 正文中间提到不算壳，一个字都不动
  const prose = '模板里写的是 <parameter name="text"> 这一段。'
  assert.equal(stripLeakedToolSyntax(prose), prose)
  assert.equal(hasLeakedToolSyntax(prose), false)
})

test('正常正文一个字符都不改', () => {
  const cases = [
    '他写了一句 a < b && c > d，还有 <div> 这种标签。',
    '1 < 2 是对的，2 > 1 也是对的。',
    '我看了那期视频，UP 主讲的是 <b>排版</b> 这件事。',
    '嗯。',
    '',
  ]
  for (const s of cases) assert.equal(stripLeakedToolSyntax(s), s, `不该动：${s}`)
})

test('别的工具的 XML 不碰（只认我们自己注册过的名字）', () => {
  const raw = '他发来 <qq_send_message to="123"/> 这么一句。'
  assert.equal(stripLeakedToolSyntax(raw), raw)
})

test('流式增量里各自 trim 会把词粘成一片，所以增量那一路要关掉 trim', () => {
  const a = stripLeakedToolSyntax('我 们', { trim: false })
  const b = stripLeakedToolSyntax(' 在 这', { trim: false })
  assert.equal((a + b).trim(), '我 们 在 这')
})

test('没闭合的残标从它开始切到行尾（后面跟着的是参数，不是话）', () => {
  assert.equal(stripLeakedToolSyntax('我先看看。<her_note action="li'), '我先看看。')
})

/* ---------------------------------------------------------------------------
 * issue #193（2026-12-02）：裸壳标签在记录层和流式层都要被认出来
 *
 * `hasLeakedToolSyntax` 原来先看 `｜｜`、再看 `stripToolShell(raw) !== raw`、
 * 最后跑工具名正则——三条都不认 `</invoke>`（不含 DSML、markup 原样返回、
 * 又不是任何一个注册过的工具名），于是它判 false：既不洗、也不打日志，
 * 就那样当正文落盘。修法在 markup.js（壳标签收成一处写法 + 剥首尾 + 丢整行壳），
 * 这里守的是 scrub 这一侧的三个出口别各自走偏。
 * ------------------------------------------------------------------------- */

test('裸壳标签：记录层洗完是空串，且判得出脏（issue #193）', () => {
  for (const raw of ['</invoke>', '</invoke>。', '</invoke>\n</calls>', '</parameter>', '<function_calls>']) {
    assert.equal(hasLeakedToolSyntax(raw), true, `该认出来：${raw}`)
    assert.equal(stripLeakedToolSyntax(raw), '', `该洗干净：${raw}`)
  }
  // 真话留在一边
  assert.equal(stripLeakedToolSyntax('我把窗关上了。</invoke>'), '我把窗关上了。')
  assert.equal(stripLeakedToolSyntax('</invoke>我把窗关上了。'), '我把窗关上了。')
  assert.equal(stripLeakedToolSyntax('第一段\n</invoke>\n第二段'), '第一段\n第二段')
})

test('裸壳标签：夹在真话中间的不动，也不判脏（宁可漏判，不替她删字）', () => {
  const mid = '前半句</invoke>后半句'
  assert.equal(stripLeakedToolSyntax(mid), mid)
  assert.equal(hasLeakedToolSyntax(mid), false)
  const prose = '模板里写的是 </invoke> 这个闭合标签。'
  assert.equal(stripLeakedToolSyntax(prose), prose)
  assert.equal(hasLeakedToolSyntax(prose), false)
})

test('裸壳标签：`<` `/` 后面带空格的写法也认（issue #193 复查）', () => {
  assert.equal(hasLeakedToolSyntax('</ invoke>'), true)
  assert.equal(stripLeakedToolSyntax('</ invoke>'), '')
  assert.equal(stripLeakedToolSyntax('话。</ invoke>'), '话。')
})

test('llm/stream：整段只有裸壳标签时 finish 改写成 error，让宿主重来（issue #193）', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)

  const chunks = [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: '</invoke>' },
    { type: 'block-end', index: 0, block: { type: 'text', text: '</invoke>' } },
    { type: 'finish', reason: 'stop' },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  const deltas = out.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
  assert.equal(deltas, '')
  assert.equal(out.find((c) => c.type === 'block-end').block.text, '')
  const fin = out.at(-1)
  assert.equal(fin.reason?.kind, 'error')
  assert.equal(fin.reason?.failure?.code, EMPTY_AFTER_SCRUB)
})

test('llm/stream：`</` 后面带空格的半个标记也要压住，别先放半截出去', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)

  const chunks = [
    { type: 'text-delta', index: 0, text: '</ inv' },
    { type: 'text-delta', index: 0, text: 'oke>' },
    { type: 'finish', reason: 'end' },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  assert.equal(out.filter((c) => c.type === 'text-delta').map((c) => c.text).join(''), '')
})

test('hasLeakedToolSyntax 认得出脏的、认不出干净的', () => {
  assert.equal(hasLeakedToolSyntax('<her_note action="list"/>'), true)
  assert.equal(hasLeakedToolSyntax(`</${DSML} invoke>`), true)
  assert.equal(hasLeakedToolSyntax('他写了一句 a < b，还有 <div>。'), false)
  // 连着调两次也要判对（带 g 的正则会记 lastIndex）
  assert.equal(hasLeakedToolSyntax('<her_note action="list"/>'), true)
  assert.equal(hasLeakedToolSyntax('<her_note action="list"/>'), true)
})

test('scrubbedToolNames 里至少有她自己那十二件', () => {
  const names = scrubbedToolNames()
  for (const n of ['her_note', 'her_recall', 'her_leave', 'bili_look', 'ask_owner']) {
    assert.ok(names.includes(n), `漏了 ${n}`)
  }
})

/** 造一条假的模型流。 */
async function* streamOf(chunks) {
  for (const c of chunks) yield c
}

async function collect(iter) {
  const out = []
  for await (const c of iter) out.push(c)
  return out
}

test('llm/stream：text-delta 洗干净，block-end 的正文也洗一遍', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)
  assert.equal(typeof handler, 'function')

  const chunks = [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: '那你有话就说。' },
    { type: 'text-delta', index: 0, text: '<her_note action="list" filter="open"/>' },
    { type: 'text-delta', index: 0, text: '我不用你陪着。' },
    {
      type: 'block-end',
      index: 0,
      block: { type: 'text', text: '那你有话就说。<her_note action="list" filter="open"/>我不用你陪着。' },
    },
    { type: 'finish', reason: 'end' },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))

  const deltas = out.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
  assert.equal(deltas, '那你有话就说。我不用你陪着。')
  const block = out.find((c) => c.type === 'block-end').block
  assert.equal(block.text, '那你有话就说。我不用你陪着。')
  // 别的字段一个不动
  assert.equal(out.filter((c) => c.type === 'block-start').length, 1)
  assert.equal(out.at(-1).type, 'finish')
})

test('llm/stream：标记被切在两个 chunk 之间也能接上', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)

  const chunks = [
    { type: 'text-delta', index: 0, text: '前半句<her_' },
    { type: 'text-delta', index: 0, text: 'note action="list"/>后半句' },
    { type: 'finish', reason: 'end' },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  const text = out.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
  assert.equal(text, '前半句后半句')
})

test('llm/stream：压着的半截在流结束时放出来，不许吞字', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)

  // '1 < 2' 里的 '<' 后面不像标记，当场就放行；'<div' 这种也不压
  const chunks = [
    { type: 'text-delta', index: 0, text: 'a < b' },
    { type: 'finish', reason: 'end' },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  assert.equal(out.filter((c) => c.type === 'text-delta').map((c) => c.text).join(''), 'a < b')
})

test('llm/stream：反引号里那半截标签是她正在讲的，流里也不许吞（issue #193 复查）', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)

  // 一块 delta 的开头不等于整段话的开头：`</invoke` 前面有个反引号，是她在讲这个标签。
  // 早先拿孤立的一块去剥，会把 `</invoke` 当末尾残骸切掉，界面上只剩一个反引号。
  const chunks = [
    { type: 'text-delta', index: 0, text: '`</invoke`' },
    { type: 'block-end', index: 0, block: { type: 'text', text: '`</invoke`' } },
    { type: 'finish', reason: 'end' },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  assert.equal(out.filter((c) => c.type === 'text-delta').map((c) => c.text).join(''), '`</invoke`')
  assert.equal(out.find((c) => c.type === 'block-end')?.block?.text, '`</invoke`')
})

test('llm/stream：一块的末尾不是整段话的末尾，别把后面的活剥掉', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)

  const chunks = [
    { type: 'text-delta', index: 0, text: '你可以写 </invoke>' },
    { type: 'text-delta', index: 0, text: '\n这个标签' },
    { type: 'finish', reason: 'end' },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  assert.equal(out.filter((c) => c.type === 'text-delta').map((c) => c.text).join(''), '你可以写 </invoke>\n这个标签')
})

test('llm/stream：句末后面那串壳压到下一块再判——换行就是残骸，接着字就是在讲', async () => {
  const run = async (chunks) => {
    let handler = null
    const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
    attachStreamScrub(agent)
    const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
    return out.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
  }
  // 换行收尾 = 模型把调用壳吐成了正文，删
  assert.equal(
    await run([
      { type: 'text-delta', index: 0, text: '今天风挺大。</invoke>' },
      { type: 'text-delta', index: 0, text: '\n明天可能下雨。' },
      { type: 'finish', reason: 'end' },
    ]),
    '今天风挺大。\n明天可能下雨。',
  )
  // 接着她的字 = 她在讲这个标签，留
  assert.equal(
    await run([
      { type: 'text-delta', index: 0, text: '你可以写 </invoke>' },
      { type: 'text-delta', index: 0, text: ' 这个标签' },
      { type: 'finish', reason: 'end' },
    ]),
    '你可以写 </invoke> 这个标签',
  )
})

test('llm/stream：整块就是一个壳时，也等下一块再判是残骸还是她在讲（issue #193 复查二）', async () => {
  const run = async (chunks) => {
    let handler = null
    const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
    attachStreamScrub(agent)
    const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
    return {
      deltas: out.filter((c) => c.type === 'text-delta').map((c) => c.text).join(''),
      block: out.find((c) => c.type === 'block-end')?.block?.text,
    }
  }
  const at = (texts) => [
    ...texts.map((text) => ({ type: 'text-delta', index: 0, text })),
    { type: 'block-end', index: 0, block: { type: 'text', text: texts.join('') } },
    { type: 'finish', reason: 'end' },
  ]

  // 真话说完，下一块整个就是壳：残骸，两边都不许留。
  const gone = await run(at(['把窗关上了。', '</invoke>']))
  assert.equal(gone.deltas, '把窗关上了。')
  assert.equal(gone.block, '把窗关上了。')

  // 下一块接着写字：她在讲这个标签，两个字都不能少。
  const kept = await run(at(['她把标签切开写：', '</invoke>', ' 这个要缩进']))
  assert.equal(kept.deltas, '她把标签切开写：</invoke> 这个要缩进')
  assert.equal(kept.block, '她把标签切开写：</invoke> 这个要缩进')

  // 壳块后面换行接下一段：壳是残骸，换行（段落结构）留着。
  const next = await run(at(['</invoke>', '\n下一段真话']))
  assert.equal(next.block, '下一段真话')
})

test('llm/stream：别人的会话一个字节都不碰', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)

  const chunks = [
    { type: 'text-delta', index: 0, text: '<her_note action="list"/>' },
    { type: 'finish', reason: 'end' },
  ]
  const out = await collect(handler({ sessionId: 'other' }, () => streamOf(chunks)))
  assert.equal(out.filter((c) => c.type === 'text-delta')[0].text, '<her_note action="list"/>')
})

test('llm/stream：认不出这是哪一间会话时，宁可不动', async () => {
  let handler = null
  // agent 上既没有 session，也没传 sessionId：未知就应该放行原样
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } } }
  attachStreamScrub(agent)

  const chunks = [
    { type: 'text-delta', index: 0, text: '<her_note action="list"/>' },
    { type: 'finish', reason: 'end' },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  assert.equal(out.filter((c) => c.type === 'text-delta')[0].text, '<her_note action="list"/>')
})

test('llm/stream：洗的时候炸了也原样放行，不许把她这一轮带塌', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)

  // text 是个会在取的时候炸的东西：走到清洗里就抛
  const evil = {
    type: 'text-delta',
    index: 0,
    get text() { throw new Error('boom') },
  }
  const chunks = [evil, { type: 'finish', reason: 'end' }]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  assert.equal(out.length, 2)
  assert.equal(out.at(-1).type, 'finish')
})

test('attachStreamScrub：老宿主没有 ctx.on 时返回 undefined，不抛', () => {
  assert.equal(attachStreamScrub({ ctx: {} }), undefined)
  assert.equal(attachStreamScrub({}), undefined)
  assert.equal(attachStreamScrub(undefined), undefined)
  assert.equal(attachStreamScrub({ ctx: { on: () => { throw new Error('unsupported') } } }), undefined)
})

test('llm/stream：她自己续写的 user/assistant 假对话不该进这一轮正文（W49）', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)

  const fake = '石柱、梯田、电线、蓝天，都在。\nuser 是的，我只是骑到这边拍的\nassistant 嗯'
  const chunks = [
    { type: 'text-delta', index: 0, text: '石柱、梯田、电线、蓝天，都在。\n' },
    { type: 'text-delta', index: 0, text: 'user 是的，我只是骑到这边拍的\n' },
    { type: 'text-delta', index: 0, text: 'assistant 嗯' },
    { type: 'block-end', index: 0, block: { type: 'text', text: fake } },
    { type: 'finish', reason: 'end' },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  const deltas = out.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
  assert.equal(deltas.trimEnd(), '石柱、梯田、电线、蓝天，都在。')
  assert.equal(out.find((c) => c.type === 'block-end').block.text, '石柱、梯田、电线、蓝天，都在。')
})

test('llm/stream：user 被切成 us + er 两半也认得出（不能各放一半）', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)

  const chunks = [
    { type: 'text-delta', index: 0, text: '好的。\n' },
    { type: 'text-delta', index: 0, text: 'us' },
    { type: 'text-delta', index: 0, text: 'er 你好' },
    { type: 'finish', reason: 'end' },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  const deltas = out.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
  assert.equal(deltas.trimEnd(), '好的。')
})

test('llm/stream：正常正文里 per-user 这种词一个字都不动', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)

  const chunks = [
    { type: 'text-delta', index: 0, text: '这是 user experience 与 assistant 的差别。' },
    { type: 'finish', reason: 'end' },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  assert.equal(
    out.filter((c) => c.type === 'text-delta').map((c) => c.text).join(''),
    '这是 user experience 与 assistant 的差别。',
  )
})

/** 造一个能同时拿两个监听的 agent。 */
function scrubAgent(id = 's1') {
  const hooks = {}
  const agent = {
    ctx: {
      on: (evt, fn) => {
        hooks[evt] = fn
        return () => { delete hooks[evt] }
      },
    },
    session: { header: { id } },
  }
  attachStreamScrub(agent)
  return { agent, hooks }
}

test('llm/stream：整段都是工具标记、洗完一个字不剩时，finish 改写成 error（让宿主重来）', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)

  const chunks = [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: '<her_note action="list" filter="open"/>' },
    { type: 'block-end', index: 0, block: { type: 'text', text: '<her_note action="list" filter="open"/>' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  const tail = out.at(-1)
  assert.equal(tail.type, 'finish')
  assert.equal(tail.reason.kind, 'error')
  assert.equal(tail.reason.failure.code, EMPTY_AFTER_SCRUB)
  assert.ok(tail.reason.failure.message.length > 0)
})

test('llm/stream：有工具调用块的那一轮不改写（工具调用本来就是正常收尾）', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)

  const chunks = [
    { type: 'text-delta', index: 0, text: '<her_note action="list" filter="open"/>' },
    { type: 'block-end', index: 0, block: { type: 'text', text: '<her_note action="list" filter="open"/>' } },
    { type: 'block-end', index: 1, block: { type: 'tool-call', id: 'c1', name: 'her_note', arguments: '{}' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  assert.equal(out.at(-1).reason.kind, 'stop')
})

test('llm/stream：正常说了话的一轮不改写 finish', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)

  const chunks = [
    { type: 'text-delta', index: 0, text: '嗯，我在。' },
    { type: 'block-end', index: 0, block: { type: 'text', text: '嗯，我在。' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  assert.equal(out.at(-1).reason.kind, 'stop')
})

test('agent/request-error：EMPTY_AFTER_SCRUB 同一个 turn 只重试一次，第二次交给宿主', async () => {
  const { agent, hooks } = scrubAgent()
  const err = hooks['agent/request-error']
  assert.equal(typeof err, 'function')

  let nexts = 0
  const next = () => { nexts += 1; return Promise.resolve('host') }
  const payload = { agent, turn: 7, step: 2, failure: { code: EMPTY_AFTER_SCRUB } }

  assert.deepEqual(await err(payload, next), { kind: 'retry' })
  assert.equal(nexts, 0)
  assert.deepEqual(await err(payload, next), 'host')
  assert.equal(nexts, 1)

  // 换一个 turn：还能再来一次
  assert.deepEqual(await err({ ...payload, turn: 8 }, next), { kind: 'retry' })
})

test('agent/request-error：别的错误码、别的 agent 一律放行', async () => {
  const { agent, hooks } = scrubAgent()
  const err = hooks['agent/request-error']
  let nexts = 0
  const next = () => { nexts += 1; return Promise.resolve('host') }

  assert.equal(await err({ agent, turn: 1, step: 1, failure: { code: 'STREAM_BROKE' } }, next), 'host')
  assert.equal(await err({ agent: { other: true }, turn: 1, step: 1, failure: { code: EMPTY_AFTER_SCRUB } }, next), 'host')
  assert.equal(nexts, 2)
})

test('agent/request-finish（DSH 0.4）：错误在 reason.failure 里，只重试一次；成功的请求不碰', async () => {
  const { agent, hooks } = scrubAgent()
  const finish = hooks['agent/request-finish']
  let nexts = 0
  const next = () => { nexts += 1; return Promise.resolve('host') }
  const payload = { agent, turn: 7, step: 2, reason: { kind: 'error', failure: { code: EMPTY_AFTER_SCRUB } } }

  assert.equal(await finish({ agent, turn: 7, step: 1, reason: { kind: 'stop' } }, next), 'host')
  assert.deepEqual(await finish(payload, next), { kind: 'retry' })
  assert.equal(await finish(payload, next), 'host')
  assert.equal(nexts, 2)
})

test('attachStreamScrub：返回的 disposer 把监听都摘掉', () => {
  const hooks = {}
  const offs = []
  const agent = {
    ctx: {
      on: (evt, fn) => {
        hooks[evt] = fn
        const off = () => { delete hooks[evt]; offs.push(evt) }
        return off
      },
    },
    session: { header: { id: 's1' } },
  }
  const dispose = attachStreamScrub(agent)
  assert.equal(typeof dispose, 'function')
  assert.deepEqual(Object.keys(hooks).sort(), ['agent/request-error', 'agent/request-finish', 'llm/stream'])
  dispose()
  assert.deepEqual(hooks, {})
  assert.deepEqual(offs.sort(), ['agent/request-error', 'agent/request-finish', 'llm/stream'])
})

/* ---------------------------------------------------------------------------
 * 2026-12-03 复查（issue #193 上下游）：工具标记这一层的三处边角
 * ------------------------------------------------------------------------- */

test('围栏和行内反引号里的是她要给人看的代码，不许删', () => {
  const block = '看这个：\n```\n<her_note action="list"/>\n```\n就是这样。'
  assert.equal(stripLeakedToolSyntax(block), block)
  const inline = '这样写：`<her_note action="list"/>` 就行。'
  assert.equal(stripLeakedToolSyntax(inline), inline)
  // 围栏外的照洗
  const mixed = '先看代码：\n```\n<her_note action="list"/>\n```\n然后 <her_note action="list"/> 这句是漏出来的。'
  assert.equal(stripLeakedToolSyntax(mixed), '先看代码：\n```\n<her_note action="list"/>\n```\n然后  这句是漏出来的。')
})

test('没闭合的残标只切它自己那一行，后面的话留着（2026-12-03 复查）', () => {
  // 旧版切到整段末尾，把第二段真话一起吞了
  assert.equal(
    stripLeakedToolSyntax('我先说一句。<her_note action="list"\n第二段真话。'),
    '我先说一句。\n第二段真话。',
  )
  // 整行只有半个标记：连行一起丢，不留空行
  assert.equal(
    stripLeakedToolSyntax('第一段。\n<her_note action="list"\n第三段真话。'),
    '第一段。\n第三段真话。',
  )
  // 半个标记后面是中文 → 她在讲这个名字，一个字都不动
  const prose = '那个标签是 <her_note 这样的。'
  assert.equal(stripLeakedToolSyntax(prose), prose)
})

test('残标清洗是幂等的：洗完再洗一遍还是一样', () => {
  const cases = [
    '我先说一句。<her_note action="list"\n第二段真话。',
    '第一段。\n<her_note action="list"\n第三段真话。',
    '我先看看。<her_note action="li',
    '那个标签是 <her_note 这样的。',
  ]
  for (const raw of cases) {
    const once = stripLeakedToolSyntax(raw)
    assert.equal(stripLeakedToolSyntax(once), once, `不是幂等：${raw}`)
  }
})


test('她在写正则、不是调工具：半个标记后面跟的不是属性名就不动（2026-12-03）', () => {
  // 属性名一定从字母开始，自闭合是 /。别的 ASCII 都不是——
  // 这条是上一版「名字后面是 ASCII 就切」过宽带出来的
  const cases = [
    '正则里写 <her_note\\b 就能认。',
    '那个标签是 <her_note 这样的。',
    '那个标签是 <her_note 这样',
  ]
  for (const raw of cases) assert.equal(stripLeakedToolSyntax(raw), raw, `不该动：${raw}`)
  // 真被截断的调用（后面是属性 / 自闭合）照切
  assert.equal(stripLeakedToolSyntax('我先看看。<her_note action="li'), '我先看看。')
  assert.equal(stripLeakedToolSyntax('我先看看。<her_note/'), '我先看看。')
})

/* ---------------------------------------------------------------------------
 * issue #213（2026-12-06）：围栏状态要跨 delta 活着
 *
 * 案发：一块 delta 可能整块都落在代码块里，`cutOutsideFence` 原来每次调用都从
 * `fenced=false` 重来——块里的调用样例被当成漏出来的工具语法删掉，流式显示与
 * 最终正文对不上；流断在半路时，账本里连那行样例都没了。
 * ------------------------------------------------------------------------- */

test('llm/stream：代码块跨 delta 时块里的调用样例不被删（issue #213）', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent, { log: () => {} })

  const full = '这么写：\n```html\n<her_note action="list"/>\n```\n'
  const chunks = [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: '这么写：\n```html\n' },
    { type: 'text-delta', index: 0, text: '<her_note action="list"/>\n' },
    { type: 'text-delta', index: 0, text: '```\n' },
    { type: 'block-end', index: 0, block: { type: 'text', text: full } },
    { type: 'finish', reason: 'stop' },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  const text = out.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
  assert.match(text, /<her_note action="list"\/>/, '块里的示例被当成脏字删了')
  assert.match(out.find((c) => c.type === 'block-end').block.text, /<her_note action="list"\/>/)
})

test('stripLeakedToolSyntax：从代码块中间开始的一块也认得围栏（issue #213）', () => {
  const raw = '<her_note action="list"/>\n```\n真话'
  const out = stripLeakedToolSyntax(raw, { fencedStart: { ch: '`', len: 3 } })
  assert.match(out, /<her_note action="list"\/>/, '上一块开着的围栏没被接住')
  assert.match(out, /真话/)
})

test('hasLeakedToolSyntax：没闭合的残标也判脏，别让账本原样收下（issue #213）', () => {
  assert.equal(hasLeakedToolSyntax('我先看看。<her_note action="li'), true)
  assert.equal(hasLeakedToolSyntax('第一段\n<her_note action="li'), true)
  // 她在讲这个标签、后面没有属性名，不算脏
  assert.equal(hasLeakedToolSyntax('那个标签是 <her_note 这样的。'), false)
})

/* ---------------------------------------------------------------------------
 * issue #260（2026-12-16）：上下文层的消息定位标记漏进正文
 *
 * 模型会把 `<cp tokens="1" text="2026-12-16 18:01:14">m01287</cp>` 这种
 * 定位标记当正文抄出来。它既不是 DSML，也不是注册过的工具名，所以原来的
 * 只认 DSML + 工具名的清洗看不到它。
 * ------------------------------------------------------------------------- */

test('上下文层的 cp 定位标记整段删掉（issue #260）', () => {
  const raw = '你过了就好——先恭喜。\n舍友要再一轮，那还得再紧张一次。是什么复试？\n\n'
    + '<cp tokens="1" text="2026-12-16 18:01:14">m01287</cp>'
  assert.equal(stripLeakedToolSyntax(raw), '你过了就好——先恭喜。\n舍友要再一轮，那还得再紧张一次。是什么复试？')
  assert.equal(hasLeakedToolSyntax(raw), true)
  assert.equal(stripLeakedToolSyntax('前文。<cp tokens="1" text="x">m00001</cp>后文。'), '前文。后文。')
  // 属性先后、单引号、别的编号也一样认
  assert.equal(stripLeakedToolSyntax('a<cp text="x" tokens=\'2\'>m12</cp>b'), 'ab')
  // 没有 tokens 的普通 cp 标签不是这条标记
  const plain = '他在讲 <cp> 标签和 </cp>。'
  assert.equal(stripLeakedToolSyntax(plain), plain)
  assert.equal(hasLeakedToolSyntax(plain), false)
  const xml = '普通标签 <cp-test tokens="1">原文</cp-test> 和 <cp data-tokens="1">示例</cp>。'
  assert.equal(stripLeakedToolSyntax(xml), xml)
  assert.equal(hasLeakedToolSyntax(xml), false)
  // 代码块里的示例要保持原样
  const fenced = '```\n<cp tokens="1" text="x">m00001</cp>\n```'
  assert.equal(stripLeakedToolSyntax(fenced), fenced)
  assert.equal(hasLeakedToolSyntax(fenced), false)
  // 提到一半的标记也判脏
  assert.equal(hasLeakedToolSyntax('话。<cp tokens="1"'), true)
})

test('llm/stream：cp 定位标记被拆进多个 chunk 时也不漏出来（issue #260）', async () => {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent, { log: () => {} })
  const full = '先恭喜。\n\n<cp tokens="1" text="2026-12-16 18:01:14">m01287</cp>'
  const chunks = [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: '先恭喜。\n\n<cp tokens="1" text="2026-12-16 18:01:14">' },
    { type: 'text-delta', index: 0, text: 'm01287</c' },
    { type: 'text-delta', index: 0, text: 'p>' },
    { type: 'block-end', index: 0, block: { type: 'text', text: full } },
    { type: 'finish', reason: 'stop' },
  ]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  const deltas = out.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
  assert.equal(deltas, '先恭喜。\n\n')
  assert.equal(out.find((c) => c.type === 'block-end').block.text, '先恭喜。')

  // 逐字到达时，定位标记里的换行、代码的边界和长属性都可能正好被切开。
  const tag = '<cp tokens="1" text="x">m00142</cp>'
  for (const [text, want] of [
    ['前文。<cp tokens="1">\nm00142\n</cp>后文。', '前文。后文。'],
    ['<cp tokens="1">\nm00142\n</cp>后文。', '后文。'],
    ['前文。\r\n  ' + tag + '  \r\n后文。', '前文。\r\n后文。'],
    ['行内 `示例`' + tag + '\n后文。', '行内 `示例`\n后文。'],
    ['前文。<cp tokens="1" type="tool:search_context" time="2026-10-04 17:21:14" mode="time">m00142</cp>后文。', '前文。后文。'],
    ['前文。<cp tokens="1"\n type="tool:search_context">m00142</cp>后文。', '前文。后文。'],
    ['前文。<cp tokens="2.1K"\n type="tool:search_context" time="2026-10-04 17:21:14" mode="time">m00142</cp>后文。', '前文。后文。'],
    ['前文。<cp tokens="1"\r\n下一段写 3 > 2。', '前文。\r\n下一段写 3 > 2。'],
    ['前文。<cp tokens="1"\n> 引用\n后文。', '前文。\n> 引用\n后文。'],
    ['前文。<cp tokens="1"\n>m1</cp>后文。', '前文。后文。'],
    ['前文。<cp tokens="1"\n>m1 是编号。', '前文。\n>m1 是编号。'],
    ['前文。<cp tokens="1"\r\n/>后文。', '前文。后文。'],
    ['行内 `引用' + tag + '`，正文' + tag + '。', '行内 `引用' + tag + '`，正文。'],
    ['```\n' + tag + '\n```\n正文' + tag + '。', '```\n' + tag + '\n```\n正文。'],
  ]) {
    const pieces = [
      { type: 'block-start', index: 0, blockType: 'text' },
      ...Array.from(text, (s) => ({ type: 'text-delta', index: 0, text: s })),
      { type: 'block-end', index: 0, block: { type: 'text', text } },
      { type: 'finish', reason: 'stop' },
    ]
    const result = await collect(handler({ sessionId: 's1' }, () => streamOf(pieces)))
    assert.equal(result.filter((c) => c.type === 'text-delta').map((c) => c.text).join(''), want)
    assert.equal(result.find((c) => c.type === 'block-end').block.text, want)
  }
})

/** 把一段话切成每块 `size` 字喂进流里，拿回放出去的增量和最后那一整块。 */
async function washStream(text, size) {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)
  const chunks = []
  for (let i = 0; i < text.length; i += size) chunks.push({ type: 'text-delta', index: 0, text: text.slice(i, i + size) })
  chunks.push({ type: 'block-end', index: 0, block: { type: 'text', text } }, { type: 'finish', reason: 'stop' })
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  return {
    deltas: out.filter((c) => c.type === 'text-delta').map((c) => c.text).join(''),
    block: out.find((c) => c.type === 'block-end').block.text,
  }
}

test('llm/stream：续写的来信抬头，不管怎么切块都不会露出来，普通文字一个字不少（2026-12-26）', async () => {
  const real = '嗯，说了「明天见」。'
  const letter = [
    '（QQ 私聊 · 阿明 · qq:private:10001）',
    '10:04 阿明（QQ 10001）私聊你，这条编号 40001：',
    '　　那你明天几点来',
    '<system-reminder>',
    'The following information describes your current context.',
    '</system-reminder>',
  ]
  const kept = [
    '10:04 他还没来，`10:05` 也没来。\n（QQ 上他没回我）\n12 点了\n<system-reminder> 这个标签是系统写的。',
    `抬头长这样：\n\`\`\`\n${letter.join('\n')}\n\`\`\`\n看懂了吗`,
    '那条写着（QQ 私聊 · 阿明 · qq:private:10001），我看到了',
    '现在是\n10:04',
  ]
  for (const size of [1, 2, 3, 5, 7, 11, 16, 40, 1000]) {
    for (const from of [0, 1, 3]) {
      const got = await washStream(`${real}\n\n${letter.slice(from).join('\n')}`, size)
      assert.equal(got.deltas.trimEnd(), real, `每块 ${size} 字，从第 ${from} 行起`)
      assert.equal(got.block, real)
    }
    for (const text of kept) {
      const got = await washStream(text, size)
      assert.equal(got.deltas, text, `每块 ${size} 字，不该动：${text}`)
      assert.equal(got.block, text)
    }
  }
})

/** 按给定的块喂进流里，拿回逐字放出去的那份。 */
async function washPieces(pieces) {
  let handler = null
  const agent = { ctx: { on: (evt, fn) => { if (evt === 'llm/stream') handler = fn; return () => {} } }, session: { header: { id: 's1' } } }
  attachStreamScrub(agent)
  const text = pieces.join('')
  const chunks = [...pieces.map((t) => ({ type: 'text-delta', index: 0, text: t })), { type: 'block-end', index: 0, block: { type: 'text', text } }, { type: 'finish', reason: 'stop' }]
  const out = await collect(handler({ sessionId: 's1' }, () => streamOf(chunks)))
  return out.filter((c) => c.type === 'text-delta').map((c) => c.text).join('')
}

test('llm/stream：句子中间的三个反引号单独成一块，不当成开了代码块（2026-12-30）', async () => {
  // 当成开了代码块的话，后面编出来的对话就整段露在屏幕上
  const fake = '\nuser 好的，谢谢你\nassistant 不客气'
  assert.equal(await washPieces(['正文\n? us', 'er 你好']), '正文\n? user 你好')
  assert.equal((await washPieces(['正文\n> us', 'er 你好'])).trimEnd(), '正文')
  for (const [real, pieces] of [
    ['用三个反引号```包起来就行。', ['用三', '个反引号', '```', '包起来', '就行。']],
    ['在波浪线~~~里面写。', ['在波浪线', '~~~', '里面写。']],
    ['命令写成```npm i```就行。', ['命令写成', '```', 'npm i', '```', '就行。']],
  ]) {
    assert.equal((await washPieces([...pieces, fake])).trimEnd(), real)
  }
  // 真的另起一行开的代码块，里面的 user: 照旧留着，哪怕缩进和反引号分两块来
  const code = ['配置：\n', '  ', '```', 'yaml\nuser: xiaoman\n', '  ```', '\n就这样。']
  assert.equal(await washPieces(code), code.join(''))
})

test('llm/stream：直播和游戏的抬头切得掉，user 开头的普通句子一个字不少（2026-12-30）', async () => {
  const real = '嗯，说了「明天见」。'
  const cut = [
    '（直播 · live:danmaku）\n【直播间】\n- 弹幕 "小鹿"："主播晚上好"',
    '【直播间】\n- 醒目留言 "小鹿"："唱首歌吧"（一共 30 元）',
    '【游戏公屏】\n- "Steve_01"："谁有铁"',
    '【导播】冷场了，找点新话题说两句。',
    '（MC 私聊 · Steve_01 · mc:Steve_01）\n来一下',
    '（桌面 · 主人直接打的，写在这里主人看得到）\n在吗',
    'user 是的，不过我只是骑到这边\nassistant 嗯',
    'user 的确是这样',
    // 夹着环节名、游戏名的那几句，fish-live 真会发
    '【导播】现在是第 2 个环节「聊聊天」，大约 10 分钟。',
    '【导播】「聊聊天」的时间到了，收个尾。',
    '【导播】Minecraft 开了，这一场边播边玩，已经进服了。',
    '【导播】Minecraft 关了。',
  ]
  const kept = [
    // 逐字来的时候，写到「user」就停一下，原来会当成标记，后面整段都没了
    'users 表里多了三行。',
    'user experience 是用户体验的意思。',
    '用户们在排队，用户，我在。',
    'user 是用户的意思，assistant 是助手。',
    'user 的头像还没换。\n我提醒过一次。',
    '【直播间】\n- 弹幕好多\n- 有人送了花',
    '【直播间】\n今天人好多。',
    '（桌面 · 有点乱）\n收拾一下。',
    '配置这样写：\n```yaml\nuser: xiaoman\n```\n保存就行。',
    'user `name` 要小写，`user` 也是。',
    // 反引号落在还没判清的那一截里：不能当场切，也不能把行内代码的状态数两次
    'user 是 `assistant` 的反义词，写成 `<b>` 也行。',
    '上句落了一个 `\nuser 和 `assistant` 是两种角色，下面写 `<cp>m123</cp>`。',
    'user 和 `assistant` 是两种角色。\n下一行还在。',
    '【导播】是谁呀\n我不认识。',
    '- 一\n- 二\n---\n* 三',
  ]
  for (const size of [1, 2, 3, 5, 7, 11, 16, 40, 1000]) {
    for (const text of cut) {
      const got = await washStream(`${real}\n\n${text}`, size)
      assert.equal(got.deltas.trimEnd(), real, `每块 ${size} 字，该切：${text}`)
      assert.equal(got.block, real)
    }
    for (const text of kept) {
      const got = await washStream(text, size)
      assert.equal(got.deltas, text, `每块 ${size} 字，不该动：${text}`)
      assert.equal(got.block, text)
    }
  }
})
