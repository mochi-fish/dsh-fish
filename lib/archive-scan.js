// @ts-check
/**
 * 把原文档案从新到旧翻一遍（2026-12-30）。
 *
 * 以前是把要翻的帧整份拆开留在内存里再比字，五万轮要占四百多 MB，所以只敢往回翻两万轮，
 * 更早的她怎么问都问不到。其实多半的行里根本没有要找的词：先拿还没拆的那行字比一眼，
 * 没有就不拆，翻过的文件随手放掉。五万轮全翻完不到半秒，不留内存。
 *
 * 只管读和挑，不认得谁能看什么：给它哪几条，它就只翻哪几条（见 archive.js 的 findFrames）。
 */
import { promises as fs } from 'node:fs'
import { setImmediate as yieldToHost } from 'node:timers/promises'

/** 先读着几个文件：一个一个等，时间全花在来回上；读太多，内存又上去了。 */
const AHEAD = 4
/** 连着算这么久就让一让：她在等，宿主和桥也在同一个线程上等。 */
const SLICE_MS = 10

/**
 * @template {{ id?: any, file?: string }} E
 * @param {E[]} entries 要翻的那几条，排在前面的先翻
 * @param {object} want
 * @param {string[] | null} want.needles 小写的词；一行里一个都没有就不拆。null = 每行都拆
 * @param {RegExp} [want.marks] 一行里有它也要拆（不能带 g）
 * @param {(at: number, frame: any, line: number) => void} visit at 是 `entries` 里的第几条，line 是文件里第几行
 */
export async function scanFrames(entries, { needles, marks }, visit) {
  /** @type {Map<string, Map<string, number>>} */
  const files = new Map()
  entries.forEach((e, at) => {
    if (!e?.file) return
    let own = files.get(e.file)
    if (!own) files.set(e.file, (own = new Map()))
    own.set(String(e.id), at)
  })
  // 没有大小写之分的词（汉字），就不必把整份原文转一遍小写
  const cased = needles?.some((w) => w.toUpperCase() !== w.toLowerCase()) === true
  const queue = [...files]
  /** @type {{ own: Map<string, number>, text: Promise<string> }[]} */
  const ahead = []
  let since = performance.now()
  for (let next = 0; next < queue.length || ahead.length;) {
    while (ahead.length < AHEAD && next < queue.length) {
      const [file, own] = queue[next++]
      // 文件刚好被移走就当这几条没有原文，不让整次检索失败
      ahead.push({ own, text: fs.readFile(file, 'utf8').catch(() => '') })
    }
    const { own, text: reading } = /** @type {(typeof ahead)[number]} */ (ahead.shift())
    const text = await reading
    const lines = text.split('\n')
    const low = cased ? text.toLowerCase().split('\n') : lines
    // 转义过的字（\\u4f60、\\/）在这行里长得和拆开以后不一样，不能靠比字来跳过
    const all = needles === null || text.includes('\\u') || text.includes('\\/')
    const marked = marks?.test(text) === true
    // 同一个文件里 id 重了（老版本崩在半路留下的），认写在后面的那条
    const found = new Map()
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i]) continue
      if (!all && !needles.some((w) => low[i].includes(w)) && !(marked && marks?.test(lines[i]))) continue
      let frame = null
      // 坏行跳过，原文件不动
      try { frame = JSON.parse(lines[i]) } catch { continue }
      const at = own.get(String(frame?.id))
      if (at !== undefined) found.set(at, { frame, line: i })
      if (performance.now() - since > SLICE_MS) {
        await yieldToHost()
        since = performance.now()
      }
    }
    for (const [at, { frame, line }] of found) {
      visit(at, frame, line)
      if (performance.now() - since > SLICE_MS) {
        await yieldToHost()
        since = performance.now()
      }
    }
  }
}

/**
 * 一次提问里要用到的那几帧全文。同一个文件只读一次，问完就放掉。
 */
export function frameReader() {
  /** @type {Map<string, Promise<string[]>>} */
  const files = new Map()
  const linesOf = (file) => {
    let got = files.get(file)
    if (!got) files.set(file, (got = fs.readFile(file, 'utf8').then((s) => s.split('\n'), () => [])))
    return got
  }
  const parse = (line) => {
    try { return JSON.parse(line) } catch { return null }
  }
  /**
   * @param {{ id?: any, file?: string } | null | undefined} entry
   * @param {number} [line] 翻的时候看见它在第几行；不知道就按 id 找
   */
  return async (entry, line = -1) => {
    if (!entry?.file) return null
    const id = String(entry.id)
    const lines = await linesOf(entry.file)
    const there = line >= 0 && lines[line] ? parse(lines[line]) : null
    if (there && String(there.id) === id) return there
    const mark = JSON.stringify(id)
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes(mark)) continue
      const frame = parse(lines[i])
      if (frame && String(frame.id) === id) return frame
    }
    return null
  }
}
