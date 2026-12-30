/**
 * qq-private-words.test.mjs —— 从 QQ 私聊里取他自己的话：取得一样，又不会被一长串怪字卡住（2026-12-30）
 *
 * 以前用两条正则认信封和引用。没有收尾的 `<user_message ` 连着来十万字要停 0.3～0.6 秒，
 * 信封里空十万行要停五秒多，这段时间她谁都不理。现在从头到尾只走一遍，这里守两件事：
 *   1. 认出来的和换之前一样——老写法原样抄在下面当标准答案，拿随机拼的正文比；
 *   2. 几种卡得住老写法的正文，都很快走完。
 * 改口记不记、谁说的才算，见 turns.test.mjs。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { ownerWordsInQQPrivate } from '../lib/hearin.js'

const HEAD = '（QQ 私聊 · 小满 · qq:private:10001）'
const SAID = '19:36 小满（QQ 10001）私聊你，这条编号 123：'

test('认出来的话和换写法之前一样', () => {
  let seed = 17
  const int = (n) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
    return (seed >>> 8) % n
  }
  const bits = [
    '<user_message', '<user_message ', '<user_message qq="10001">', '<user_message qq="10001" nickname="小满" mid="1">', '<user_message qq="10002">',
    '<user_messages>', '</user_message>', '</user_message>', '</user_message>', '</user_message', '>', '<', ' ', '"', '\n', '\n', '\n\n', '\r\n', '\r', '\u2028', '\t', '\u3000\u3000', '\u3000\u3000',
    '以后叫我阿满吧', '在吗', '[引用]', '引用了 阿明 的话：', '引用了一句：', '一段合并转发', SAID, `${SAID}\n\u3000\u3000`, '19:36 阿明（QQ 10002）私聊你：', '（QQ 群 示例群 · qq:group:20002）',
  ]
  const seen = { words: 0, carried: 0, none: 0 }
  for (let i = 0; i < 30_000; i++) {
    const body = Array.from({ length: 1 + int(12) }, () => bits[int(bits.length)]).join('')
    // 一半给一封写全了的，不然多半凑不成
    const text = `${HEAD}\n${int(2) ? `<user_message qq="10001">${body}</user_message>${int(2) ? body : ''}` : body}`
    const want = before(text)
    assert.deepEqual(ownerWordsInQQPrivate(text), want, JSON.stringify(text))
    if (want) seen.words++
    else if (/引用|转发/.test(text)) seen.carried++
    else seen.none++
  }
  for (const [k, n] of Object.entries(seen)) assert.ok(n > 1000, `随机正文里要真有${k}，只有 ${n}`)
})

test('没有收尾的信封、几万行空行：一样很快走完', () => {
  const cases = {
    开头没写完: '<user_message '.repeat(30_000),
    '开头写全了，没有收尾': '<user_message>'.repeat(30_000),
    '前面有一封好的，后面全没收尾': `<user_message qq="10001">在吗</user_message>${'<user_message>'.repeat(30_000)}`,
    信封里一大片空行: `<user_message qq="10001">在${'\n'.repeat(100_000)}吗</user_message>`,
    抬头底下一大片空行: `${SAID}\n\u3000\u3000在\n${'\u3000\u3000\n'.repeat(100_000)}\u3000\u3000吗`,
  }
  for (const [what, body] of Object.entries(cases)) {
    // 数 CPU 不数钟，别的进程挤占不算在它头上。实际几毫秒，老写法要一秒往上
    const from = process.cpuUsage()
    ownerWordsInQQPrivate(`${HEAD}\n${body}`)
    const { user, system } = process.cpuUsage(from)
    assert.ok(user + system < 500_000, `${what}：${(user + system) / 1000} ms`)
  }
})

// ---- 换写法之前的那一段，原样抄来当标准答案 ----

const QQ_PRIVATE_HEAD_RE = /^（QQ 私聊 · [^\n]{1,80} · qq:private:(\d{1,20})）$/
const QQ_SAID_HEAD_RE = /^\d{2}:\d{2} [^（\n]{1,40}（QQ (\d{1,20})）私聊你(?:，这条编号 [^\s：，]{1,40})?：$/
const QQ_OTHER_HEAD_RE = /^\d{2}:\d{2} [^\n]{1,80}：$|^（[^\n]* · [a-z][a-z0-9]*:[^\s）]+）$/
const QQ_ENVELOPE_RE = /<user_message\b([^>]*)>([\s\S]*?)<\/user_message>/g
const QQ_CARRIED_RE = /\[引用\]|\[合并转发|^\s*(?:引用了(?: [^\n]{1,80} 的话|一句)：|一段合并转发)/m

function before(text) {
  const [head, ...lines] = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const id = QQ_PRIVATE_HEAD_RE.exec(head)?.[1]
  if (!id) return null
  const own = []
  const rest = lines.join('\n')
  const envelopes = [...rest.matchAll(QQ_ENVELOPE_RE)]
  if (envelopes.length) {
    for (const [, attrs, body] of envelopes) {
      if (/\bqq="([^"]*)"/.exec(attrs)?.[1] !== id) return null
      own.push(body)
    }
    if (rest.replace(QQ_ENVELOPE_RE, '').split('\n').some((line) => QQ_OTHER_HEAD_RE.test(line))) return null
  } else {
    let mine = false
    for (const line of lines) {
      if (line.startsWith('\u3000\u3000')) {
        if (mine) own.push(line.slice(2))
        continue
      }
      mine = QQ_SAID_HEAD_RE.exec(line)?.[1] === id
      if (!mine && QQ_OTHER_HEAD_RE.test(line)) return null
    }
  }
  const words = own.join('\n').trim()
  return words && !QQ_CARRIED_RE.test(words) ? { id, words } : null
}
