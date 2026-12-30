/**
 * transcript.test.mjs —— 她自己续写的对话记录不该被当成她的话（2026-11-11，W49）
 *
 * 案发：外部用户两天内从 0% 爬到 19%。形态是她的回复末尾接着往下写
 *   <她真说的话>
 *   user <凭空编的、对方「下一句」会说的话>
 *   assistant <她接着编的、自己「下一句」会说的话>
 * 后半段纯虚构，下一轮还会被她自己当既成事实引用（`talk-recent.json` →
 * 提示词 → 再写一遍，自增强）。
 *
 * 两条底线钉在这里：
 *   1. 只切不改写——从标记那一行起整段丢，前面一个字符都不动；
 *   2. 正常正文一个字符都不许动（`user experience`、`AI agent`、行中的 assistant）。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  hasTranscriptTail,
  IDENTITY_TITLES,
  MARK_WORDS,
  partialMarkTail,
  promptEchoHint,
  promptEchoStart,
  stripPromptEcho,
  stripTranscriptTail,
  stripTwoVoiceTail,
  transcriptStart,
  twoVoiceTailStart,
} from '../lib/transcript.js'

test('末尾接了一段假对话：从 user 那行起全切掉，前面的真话一字不动', () => {
  const raw = [
    '石柱、梯田、电线、蓝天，都在。',
    'user 是的，不过我只是骑到这边，然后休息的时候拍的照片，浙西川藏线',
    'assistant',
  ].join('\n')
  assert.equal(stripTranscriptTail(raw), '石柱、梯田、电线、蓝天，都在。')
})

test('中文形态的标记也认（真机早期用例是「用户 嗯嗯」）', () => {
  assert.equal(stripTranscriptTail('我刚吃完饭。\n用户 嗯嗯'), '我刚吃完饭。')
  assert.equal(stripTranscriptTail('用户 嗯嗯'), '')
})

test('标记在中间、后面还有她的话：也一并切掉（宁可少留一句真话）', () => {
  const raw = '去吧\n（什么情况？）\nuser 门的事\nassistant 嗯，去看吧\n真有事，就照咱们说好的那三步来'
  assert.equal(stripTranscriptTail(raw), '去吧\n（什么情况？）')
})

test('正常正文一个字符都不改', () => {
  const cases = [
    '他写了一句 user experience 是用户体验的意思。',
    '我用的是一个 AI agent，不是 assistant 那种。',
    '我在行中说到 assistant 这个词，不算标记。',
    '嗯。',
    '',
    'line1\nline2\nline3',
  ]
  for (const s of cases) assert.equal(stripTranscriptTail(s), s, `不该动：${s}`)
})

test('行首允许前置的引用符、列表符、井号', () => {
  assert.equal(stripTranscriptTail('好的\n> user 你好'), '好的')
  assert.equal(stripTranscriptTail('- 用户 嗯'), '')
  assert.equal(stripTranscriptTail('## 助手 在'), '')
})

test('标记行前面多余的空行一起收掉，不留半截空行', () => {
  assert.equal(stripTranscriptTail('好的\n\nassistant'), '好的')
  assert.equal(stripTranscriptTail('嗯。\nuser: 你好'), '嗯。')
})

test('没有标记就原样返回（连空白都不动）', () => {
  const raw = ' 前面有空格\n后面也有空格  '
  assert.equal(stripTranscriptTail(raw), raw)
})

test('hasTranscriptTail 认得出脏的、认不出干净的', () => {
  assert.equal(hasTranscriptTail('真话\nuser 假话'), true)
  assert.equal(hasTranscriptTail('真话\n用户 假话'), true)
  assert.equal(hasTranscriptTail('他说 user experience 很重要'), false)
  assert.equal(hasTranscriptTail(''), false)
  // 连着调两次也要判对（带 g 的正则会记 lastIndex）
  assert.equal(hasTranscriptTail('真话\nassistant 假话'), true)
  assert.equal(hasTranscriptTail('真话\nassistant 假话'), true)
})

test('transcriptStart 给的是行首下标，不是换行本身', () => {
  assert.equal(transcriptStart('ab\nuser 你好'), 3)
  assert.equal(transcriptStart('user 你好'), 0)
  assert.equal(transcriptStart('abc'), -1)
})

test('partialMarkTail：半个标记词要压住，写完的完整词也要压一压', () => {
  assert.equal(partialMarkTail('us'), 2)
  assert.equal(partialMarkTail('用户'), 2)
  assert.equal(partialMarkTail('user'), 4)
  // 已经带标点/空格，不再是半个词
  assert.equal(partialMarkTail('user 你好'), 0)
  assert.equal(partialMarkTail('好的'), 0)
  assert.equal(partialMarkTail(''), 0)
})

test('MARK_WORDS 覆盖报告里出现过的两种形态', () => {
  for (const w of ['user', 'assistant', '用户', '助手']) {
    assert.ok(MARK_WORDS.includes(w), `漏了 ${w}`)
  }
})

/* 标记词直接贴着汉字（2026-11-26 外部报告：`user它们像人堆人一样堆成的`） */

test('user 后面直接贴汉字也算标记：整行切掉，前面的真话一字不动', () => {
  const raw = [
    '你们觉得它们是什么呢？',
    '',
    'user它们像人堆人一样堆成的，聚在一起。名字很直观',
  ].join('\n')
  assert.equal(stripTranscriptTail(raw), '你们觉得它们是什么呢？')
  assert.equal(hasTranscriptTail(raw), true)
  assert.equal(transcriptStart(raw), '你们觉得它们是什么呢？'.length + 2)
})

test('assistant / human 贴汉字也认，中文标记不受影响', () => {
  assert.equal(stripTranscriptTail('好\nassistant名字很直观'), '好')
  assert.equal(stripTranscriptTail('好\nhuman嗯，我在'), '好')
  assert.equal(stripTranscriptTail('好\n用户 嗯嗯'), '好')
})

test('英文单词后面跟拉丁字母仍然不算标记（userland / users / assistants）', () => {
  for (const s of ['我在说 userland 那个词。', '这几 users 都算。', '两个 assistants 在说话。']) {
    assert.equal(stripTranscriptTail(s), s, `不该动：${s}`)
  }
})

test('已知误伤：段落首行「user体验」这种中英混写会被切（判据 6.1 的代价）', () => {
  // 报告 §6.1 明确接受这条代价：她自己的正文几乎不出现行首中英混写。
  // 本机 1654 条真机正文里这种形态 0 条，所以宁可按标记处理。
  assert.equal(stripTranscriptTail('第一段\n\nuser体验很重要。'), '第一段')
})

test('全角标点、CJK 标点紧贴也算（它们，/ 它们。）', () => {
  assert.equal(stripTranscriptTail('好\nuser，我在'), '好')
  assert.equal(stripTranscriptTail('好\nuser。我在'), '好')
})

test('中文标记仍按原判据：冒号、空白、行尾才算；「用户，我在」这种散文不算', () => {
  assert.equal(stripTranscriptTail('好\n用户：我在'), '好')
  assert.equal(stripTranscriptTail('好\n助手 '), '好')
  // 中文标记后面直接贴汉字不放宽——`用户们`、`助手们` 是真词
  assert.equal(stripTranscriptTail('好\n用户们在排队'), '好\n用户们在排队')
  assert.equal(stripTranscriptTail('好\n用户，我在'), '好\n用户，我在')
})

test('流式清洗：user 被拆成 us + er它们 也要接住', () => {
  // partialMarkTail 压住半个词，下一块拼上再判；这里只验判据本身。
  assert.equal(partialMarkTail('us'), 2)
  assert.equal(partialMarkTail('user'), 4)
  assert.equal(transcriptStart('user它们像人堆人'), 0)
})

/* 末尾「一个人告别 + 另一个人应答」：没有标记，只有空行分段（2026-11-21 外部报告） */

const BODY = '这次没有一个人扛得住，只能全部一起重来。'

test('末尾那对告别对白要整段切掉，前面一个字都不动', () => {
  const raw = `${BODY}\n\n明天再和你玩吧，我得出门了\n\n好，那你先忙。回来再接着聊。`
  assert.equal(twoVoiceTailStart(raw), BODY.length + 2)
  assert.equal(stripTwoVoiceTail(raw), BODY)
})

test('正常的收尾不许切', () => {
  // 正常的两段收尾：后段没有约下一次的词
  assert.equal(stripTwoVoiceTail(`${BODY}\n\n好了，你该走了。`), `${BODY}\n\n好了，你该走了。`)
  // 只有两段（没有真正的正文）
  assert.equal(stripTwoVoiceTail('我今天先出门了。\n\n好，那你先忙，回来再聊。'), '我今天先出门了。\n\n好，那你先忙，回来再聊。')
  // 她自己的一句告别式独白：后段不是应答
  assert.equal(stripTwoVoiceTail(`${BODY}\n\n我先去睡了。\n\n明天再聊。`), `${BODY}\n\n我先去睡了。\n\n明天再聊。`)
  // 前段没有「我」，读不出是谁要走
  assert.equal(stripTwoVoiceTail(`${BODY}\n\n出门了啊\n\n好，你忙你的，回头聊。`), `${BODY}\n\n出门了啊\n\n好，你忙你的，回头聊。`)
  // 单换行不是分段
  assert.equal(stripTwoVoiceTail(`${BODY}\n明天再和你玩吧，我得出门了\n好，那你先忙。回来再接着聊。`), `${BODY}\n明天再和你玩吧，我得出门了\n好，那你先忙。回来再接着聊。`)
})

test('两段里有一段太长就不当对白', () => {
  const long = `明天再和你玩吧，我得出门了${'，顺便把昨天没说完的那件事也一起说完再走'.repeat(2)}`
  const raw = `${BODY}\n\n${long}\n\n好，那你先忙。回来再接着聊。`
  assert.equal(twoVoiceTailStart(raw), -1)
  assert.equal(stripTwoVoiceTail(raw), raw)
})

test('没有这个形状就原样返回（连空白都不动）', () => {
  const raw = ' 前面有空格\n\n后面也有空格  '
  assert.equal(twoVoiceTailStart(raw), -1)
  assert.equal(stripTwoVoiceTail(raw), raw)
  assert.equal(twoVoiceTailStart(''), -1)
  assert.equal(stripTwoVoiceTail(''), '')
})

/* 正文里续写出宿主的时间头 + 整份提示词（2026-11-21 晚，另一份外部报告） */

const SAY = '不是我懂。评论区最上面两条就在那儿：一条求「主包出一期泳装大肥鱼」，一条算「那尾巴一下全力横扫，对面上半身都没了」。'

/** 真机形态：真话 + 编出来的下一轮抬头 + 逐字默写的提示词。 */
const ECHOED = [
  SAY,
  '',
  'Time sampled while preparing turn 51, step 1: 2026-11-21T23:29:09+08:00[Asia/Shanghai]',
  'Browser time zone for this call: unavailable. Ask the user to clarify.',
  'Elapsed since the preceding model-visible message: 25m 20s.',
  '',
  '## 你是谁',
  '你是一个……',
  '## 现在',
  '## 这些天',
  '## 现在能做什么',
].join('\n')

test('正文里带回时间头：从那一行起切掉，前面的真话一字不动', () => {
  assert.equal(promptEchoStart(ECHOED), SAY.length + 2)
  assert.equal(stripPromptEcho(ECHOED), SAY)
})

test('时间头的另两行也认（行首结构本身就是证据）', () => {
  assert.equal(stripPromptEcho(`${SAY}\n\nBrowser time zone for this request: Asia/Shanghai.`), SAY)
  assert.equal(stripPromptEcho(`${SAY}\n\nElapsed since the preceding model-visible message: 3m 2s.`), SAY)
  // 整段就是编出来的抬头：整条丢掉，一个字都不留
  assert.equal(stripPromptEcho('Time sampled while preparing turn 9, step 1: 2026-11-04T19:21:30+08:00[Asia/Shanghai]'), '')
})

test('正文里正常提到时间头这几个词，不许切', () => {
  const quoted = '宿主注入的那行叫 Time sampled while preparing turn，我照着写就行。'
  assert.equal(promptEchoStart(quoted), -1)
  assert.equal(stripPromptEcho(quoted), quoted)
  // 句中出现（不是行首）也不算
  const inline = `${SAY}\n这一行是 Elapsed since the preceding model-visible message，我抄下来的。`
  assert.equal(stripPromptEcho(inline), inline)
})

test('她自己在正文里用 ## 小标题，一个字符都不许动', () => {
  const own = '## 我今天的打算\n\n先把本子收拾一下。'
  assert.equal(promptEchoStart(own), -1)
  assert.equal(stripPromptEcho(own), own)
  // 软信号只数身份文档里真有的那几个标题，且要整行相等
  assert.equal(promptEchoHint(own), 0)
})

test('软信号：身份小节标题只数、不切（她引用自己设定时会中）', () => {
  // 审计 G07-05：旧断言用的是身份文档里并不存在的旧标题「## 现在能做什么」，
  // 锁住了「标题表与实际小节不匹配」的 bug；改用 persona 实际生成的小节标题。
  const echoing = `${SAY}\n\n## 你是谁\n\n## 这些天\n\n## 你还不会的（不是不许，是还没到）`
  assert.equal(promptEchoHint(echoing), 3)
  // 没有硬判据，原样返回
  assert.equal(stripPromptEcho(echoing), echoing)
  assert.ok(IDENTITY_TITLES.includes('## 你是谁'))
  // 同行里带别的内容不算（整行必须完全相等）
  assert.equal(promptEchoHint('## 你是谁呀，我是大肥鱼。'), 0)
})

/* 续写出桥的来信抬头（2026-12-26 真机）：编号是编的，对方没发过 */

const FAKE_LETTER = [
  '（QQ 私聊 · 阿明 · qq:private:10001）',
  '10:04 阿明（QQ 10001）私聊你，这条编号 40001：',
  '　　那你明天几点来',
  '<system-reminder>',
  'The following information describes your current context.',
  '</system-reminder>',
].join('\n')

test('续写的来信抬头：从地址行、来信行或系统提醒那行起切掉，前面的真话留着', () => {
  const real = '嗯，说了「明天见」。'
  assert.equal(stripTranscriptTail(`${real}\n\n${FAKE_LETTER}`), real)
  const lines = FAKE_LETTER.split('\n')
  assert.equal(stripTranscriptTail(`${real}\n${lines.slice(1).join('\n')}`), real)
  assert.equal(stripTranscriptTail(`${real}\n${lines.slice(3).join('\n')}`), real)
  assert.equal(stripTranscriptTail(`${real}\n（QQ 群 · qq:group:20002）\n10:01 阿明（QQ 10001，成员）在群里@了你，这条编号 2：`), real)
  assert.equal(stripTranscriptTail(`${real}\n（Telegram 私聊 · 主人 · 这条编号 701 · telegram:owner）\n在吗`), real)
  assert.equal(hasTranscriptTail(`${real}\n${FAKE_LETTER}`), true)
})

test('提到来信抬头不算：句中、引用、代码块、长得像的普通话都不动', () => {
  const cases = [
    '他刚才那条写着（QQ 私聊 · 阿明 · qq:private:10001），我看到了。',
    '（QQ 上他还没回我）',
    '（QQ 私聊 · 阿明 · qq:private:10001）这个括号是系统写的。',
    '10:04 他还没来',
    '10:04 阿明（QQ 10001）说他到了',
    '那段 <system-reminder> 是系统给我的。',
    '<system-reminder> 这个标签是系统写的。',
    `> ${FAKE_LETTER.split('\n')[1]}`,
    `抬头长这样：\n\`\`\`\n${FAKE_LETTER}\n\`\`\`\n看懂了吗`,
  ]
  for (const s of cases) assert.equal(stripTranscriptTail(s), s, `不该动：${s}`)
})

test('直播、我的世界、桌面这些来信抬头也认（2026-12-30）', () => {
  const real = '嗯，说了「明天见」。'
  for (const fake of [
    '（直播 · live:danmaku）\n【直播间】\n- 弹幕 "小鹿"："主播晚上好"',
    '【直播间】\n- 礼物 "小鹿"："小花花 3 个"（一共 0.3 元）',
    '【游戏公屏】\n- "Steve_01"："谁有铁"',
    '【导播】冷场了，找点新话题说两句。',
    '【导播】主人想请你说这句："明天休息"。你认就直接用自己的话跟观众说',
    '【想起来了】你问自己"阿满是谁"，平时的你说：常来的观众',
    '【通话】你说到「那只猫后来」就被打断了。\n主人：你刚说什么',
    '（MC 公屏 · mc:chat）\n<Steve_01> 谁有铁',
    '（MC 私聊 · 小满（Steve_01） · mc:Steve_01）\n来一下',
    '（杀戮尖塔 · sts:game）\n第 3 回合',
    '（VRChat · vrc:chatbox）\n有人进来了',
    '（桌面 · 小满直接打的，写在这里小满看得到）\n在吗',
    '（Claude（替主人搭 QQ 路由、帮手、回复器这些的那个 AI，不是主人） · claude:desk）\n路由换好了',
    '（教学模式 · 主人 · qq:private:10001）\n刚才那句换个说法',
  ]) {
    assert.equal(stripTranscriptTail(`${real}\n\n${fake}`), real, fake)
    assert.equal(stripTranscriptTail(`${real}\n${fake}`), real, fake)
  }
})

test('拿这些抬头当小标题、在句子里提到、贴在引用和代码块里，都不动（2026-12-30）', () => {
  for (const s of [
    '【直播间】今天人好多。',
    '【直播间】\n- 今天来了三个新朋友\n- 有人送了花',
    '【直播间】\n\n今天聊了什么：',
    '【游戏公屏】\n有人问我要铁。',
    '【游戏】\n- 挖到铁了\n- 天黑了',
    '【导播】说开播了，我就去打招呼。',
    '【通话】记录我放本子里了。',
    '【想起来了】原来是他。',
    '- 弹幕 "小鹿"："主播晚上好"',
    '（MC 里天黑了）',
    '（桌面 · 有点乱）',
    '（直播 · live:danmaku）这个括号是程序写的。',
    '那行写着（桌面 · 主人直接打的，写在这里主人看得到），我就知道是你。',
    '> （MC 公屏 · mc:chat）',
    '> 【导播】开播了。跟大家打个招呼。',
    '直播那边递来的长这样：\n```\n（直播 · live:danmaku）\n【直播间】\n- 弹幕 "小鹿"："晚上好"\n```\n就这样。',
  ]) assert.equal(stripTranscriptTail(s), s, `不该动：${s}`)
})

test('user 开头、但是在讲这个词的句子不切（2026-12-30）', () => {
  // 原来只要行首是 user 加空格加汉字，就从这一行起整段切掉
  for (const s of [
    'user 这个词在代码里是小写的。',
    'user 和 assistant 是两种角色。',
    'user、assistant、system，一共三种。',
    'user 的头像还没换，我提醒过一次。',
    'user的头像还没换。',
    'user 字段填错了，改成你的就行。',
    'user（用户）在这里就是你。',
    '你看这两个词：\nuser 是用户的意思\nassistant 是助手的意思\n都不是我',
    'human 指的是人类。',
    'user 表里多了三行。',
    'user 权限不够，先提一级。',
    'user 代表用户，assistant 代表我。',
    'user 前面少了个冒号。',
    '用户 ID 填错了，应该是 7 位。',
    '用户 A 和用户 B 都登不上。',
  ]) assert.equal(stripTranscriptTail(s), s, `不该动：${s}`)
  // 分不清是在讲这个词、还是替对方说话的，照旧切
  for (const s of [
    'user 是谁啊', 'user 的确是这样', 'user 的话我都记着', 'user 和你一起去', 'user 这个好看吗', 'user 3点见', '用户 3点见', '用户 A了一把',
    // 开头像在讲字段、讲意思，其实是在接话
    'user 权限给你开了，你试试', 'user 角色扮演好玩吗', 'user 目录在哪', 'user 参数怎么调', 'user 表示理解', 'user 后面加一句晚安',
  ]) {
    assert.equal(stripTranscriptTail(`好\n${s}`), '好', `该切：${s}`)
  }
})

test('代码块里的 user: 是她贴给人看的，不切（2026-12-30）', () => {
  for (const s of [
    '配置这样写：\n```yaml\nuser: xiaoman\npassword: "***"\n```\n保存就行。',
    '对话是这样存的：\n~~~\nuser: 你好\nassistant: 在\n~~~\n看懂了吗',
  ]) assert.equal(stripTranscriptTail(s), s, `不该动：${s}`)
  assert.equal(stripTranscriptTail('```\nuser: a\n```\n改好了。\nuser 谢谢'), '```\nuser: a\n```\n改好了。', '代码块后面的照切')
})
