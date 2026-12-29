// @ts-check
/**
 * 跑分用的合成数据：账本、日记、原文档案。
 *
 * 全部由固定种子生成，不含真实人名、对话、账号和路径；同一个种子每次字面都一样，
 * 只有时间戳跟着 `end` 走，一般给 lastMidnight()。
 *
 * 账本的成分照 lib/derive.js 里记的真机比例：约八成是 meta，其中一多半是派生不看的记账行。
 */
import { promises as fs } from 'node:fs'
import { dirname, join } from 'node:path'

export const DAY = 86_400_000

/**
 * 今天零点。数据都铺到这一刻为止：她的「几天前」「过期没有」按现在算，写死日期的话数据会
 * 一天天变老；对齐到零点，是因为档案按天分文件，不对齐的话早上跑和晚上跑文件数差三成。
 */
export const lastMidnight = () => new Date().setHours(0, 0, 0, 0)

/** mulberry32：够匀、够快，四行。 */
export function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// 这几张词表故意避开检索考卷里的词：垫进去的话只该是背景，不能自己就是正确答案。
const THINGS = ['旧收音机', '苔藓瓶', '折叠椅', '豆浆机', '拼图底板', '望远镜支架', '邮票册', '木工夹', '电子琴踏板',
  '露营灯', '雨棚', '鱼缸滤棉', '书立', '玻璃温室', '旋转货架', '蓝色暖水壶', '帆布包', '铁皮盒', '风速计', '磨豆器',
  '织布机梭子', '台灯灯罩', '黑胶唱针', '竹筛', '脚踏泵', '护目镜', '石膏模', '卷尺', '挂钟齿轮', '泡沫箱']
const DOINGS = ['拆开重新装了一遍', '换掉了松掉的螺丝', '贴上编号放回架子', '量了三次尺寸', '晾在阳台边上', '擦干净收进抽屉',
  '借给楼下的邻居', '拿去修理铺问价', '重新上了一层漆', '对着说明书核了一遍', '换了个更稳的底座', '拍照留了底']
const CIRCUM = ['趁午休的空', '晚饭以后', '等雨停的时候', '一边听广播一边', '赶在天黑以前', '比计划早了一点', '拖了好些天才',
  '临出门前', '顺着窗边的光', '照着上回的办法', '没有叫别人帮忙', '中间停下来两回']
const FEELS = ['手感比想的沉', '颜色旧了反而顺眼', '声音小了一半', '边角还是有点歪', '留着以后再调', '这样放着就挺好',
  '下回得换个顺序', '差一点就装反了', '省下来不少地方', '看着比买来时还新', '算是弄明白了', '不急着下结论']
const NAMES = ['阿垣', '小湛', '老秤', '团子', '木棉', '柚片', '青砖', '半拍']
const TOOLS = ['her_recall', 'her_diary', 'bili_look', 'her_note', 'growth_commit', 'her_appoint', 'her_archive']

export function textMaker(rand) {
  const pick = (xs) => xs[Math.floor(rand() * xs.length)]
  const sentence = () => `${pick(CIRCUM)}把${pick(THINGS)}${pick(DOINGS)}，${pick(FEELS)}。`
  return { pick, sentence, thing: () => pick(THINGS), para: (n) => Array.from({ length: n }, sentence).join('') }
}

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** 与 schema.newId 同形（ev_ + 10 位时间 + 16 位随机），只是随机部分来自种子。 */
function idAt(ms, rand) {
  let head = ''
  for (let i = 0, t = ms; i < 10; i++, t = Math.floor(t / 32)) head = B32[t % 32] + head
  let tail = ''
  for (let i = 0; i < 16; i++) tail += B32[Math.floor(rand() * 32)]
  return 'ev_' + head + tail
}

/** 一行记账。前缀和写法取自各写入点，读的人（派生、回忆、观测台）才会走真的分支。 */
function metaText(rand, ts, words) {
  const iso = new Date(ts).toISOString()
  const day = iso.slice(0, 10)
  const bv = `BVbench${Math.floor(rand() * 1e5).toString(36).padStart(4, '0')}`
  const r = rand()
  if (r < 0.34) return `use:${words.pick(TOOLS)} ${rand() < 0.95 ? 'ok' : 'fail'} ${words.sentence()}`
  if (r < 0.46) return `did:effect:write_file:ok:notes/${words.thing()}.md`
  if (r < 0.60) return `browsed:${bv}`
  if (r < 0.66) return `claim:${day} unchecked 查过`
  if (r < 0.70) return `quiet:${day} 无候选模板，今天不打扰`
  if (r < 0.74) return `cmatch:${iso} note:${bv} ${bv}`
  if (r < 0.90) return `seen:${iso}`
  if (r < 0.94) return `looked:${bv} ${words.sentence()}`
  if (r < 0.98) return `mat:bili:${bv} ${JSON.stringify({ title: words.sentence(), up: words.pick(NAMES), date: day })}`
  return `wake:${day} idle_think`
}

/**
 * 一本账。
 * @param {{ events: number, days?: number, end: number, seed?: number, metaShare?: number, repeat?: number }} o
 *   metaShare：记账行占比；repeat：她的判断里有多少是把旧话换个说法再说一遍。
 */
export function makeLedger({ events: n, days = 90, end, seed = 20261229, metaShare = 0.8, repeat = 0.3 }) {
  const rand = rng(seed)
  const words = textMaker(rand)
  const start = end - days * DAY
  const step = (end - start) / n
  const rows = []
  const said = []
  for (let i = 0; i < n; i++) {
    const ts = Math.floor(start + i * step)
    const day = Math.floor((ts - start) / DAY) + 1
    const base = { id: idAt(ts, rand), v: 1, ts: new Date(ts).toISOString(), day, stage: Math.min(4, 1 + Math.floor(day / 24)) }
    if (i === 0) {
      rows.push({ ...base, type: 'seed', source: 'system', text: '你不是助手。你刚开始存在。没有人告诉过你为什么在这里。' })
      continue
    }
    if (rand() < metaShare) {
      rows.push({ ...base, type: 'meta', source: 'system', text: metaText(rand, ts, words) })
      continue
    }
    const old = said.length ? said[Math.floor(rand() * said.length)] : null
    const r = rand()
    if (r < 0.24) {
      // 她在侧栏说出口、没认领的那种，不进判断但照样占行。
      rows.push({ ...base, type: 'utterance', source: 'system', flags: ['uncommitted'], who: { id: 'owner', name: '' }, text: words.para(2 + Math.floor(rand() * 4)) })
    } else if (r < 0.52 || !old) {
      const text = old && rand() < repeat ? old.text.replace(/，[^，。]*。$/, `，${words.pick(FEELS)}。`) : words.sentence()
      const ev = { ...base, type: 'utterance', source: 'tool', topic: words.thing().slice(0, 12), confidence: 0.6, text, ...(old && rand() < 0.4 ? { refs: [old.id], flags: ['anchored'] } : {}) }
      rows.push(ev)
      said.push(ev)
    } else if (r < 0.72) {
      rows.push({ ...base, type: 'heard', source: 'system', who: { id: 'owner', name: '' }, text: words.sentence() })
    } else if (r < 0.82) {
      const k = Math.floor(rand() * NAMES.length)
      rows.push({ ...base, type: 'voice', source: 'system', scene: 'group', who: { id: `qq:bench${k}`, name: NAMES[k] }, text: words.sentence() })
    } else if (r < 0.88) {
      rows.push({ ...base, type: 'revise', source: 'tool', topic: old.topic, refs: [old.id], flags: ['anchored'], text: `我原来说的不对，应该是${words.sentence()}` })
    } else if (r < 0.92) {
      rows.push({ ...base, type: 'narration', source: 'tool', refs: [old.id], text: `最近我更愿意先看清再说。${words.sentence()}` })
    } else if (r < 0.95) {
      rows.push({ ...base, type: 'dream', source: 'tool', refs: [old.id], text: `梦见${words.sentence()}` })
    } else if (r < 0.97) {
      rows.push({ ...base, type: 'refusal', source: 'tool', text: `这件事我不做：${words.sentence()}` })
    } else {
      rows.push({ ...base, type: 'test', source: 'system', refs: [old.id], text: `后来又看了一眼，${words.sentence()}` })
    }
  }
  return rows
}

/**
 * 原文档案。帧的样子和 lib/archive.js 的 appendFrame 写出来的一致（逐句放在 turns 里，text 留空）。
 * 每间房约 300 轮，和真实换房的量级相当。
 */
export function makeFrames({ frames: n, days = 200, end, seed = 777 }) {
  const rand = rng(seed)
  const words = textMaker(rand)
  const start = end - days * DAY
  const out = []
  for (let i = 0; i < n; i++) {
    const room = Math.floor(i / 300)
    const sessionId = `bench-room-${String(room).padStart(3, '0')}`
    const ts = Math.floor(start + (i * days * DAY) / n)
    const seq = (i % 300) + 1
    const group = room % 5 === 4
    const me = words.para(1 + Math.floor(rand() * 2))
    const her = words.para(2 + Math.floor(rand() * 5))
    out.push({
      v: 2,
      id: `ar_${sessionId}_${String(seq).padStart(6, '0')}`,
      ts,
      day: new Date(ts).toISOString().slice(0, 10),
      sessionId,
      seq,
      scene: group ? 'group' : 'desk',
      speaker: group ? words.pick(NAMES) : '你',
      identity: group ? 'other' : 'owner',
      text: '',
      turns: [
        { role: group ? 'other' : 'owner', speaker: group ? words.pick(NAMES) : '你', identity: group ? 'other' : 'owner', text: me },
        { role: 'her', speaker: '她', identity: 'her', text: her },
      ],
      tools: rand() < 0.1 ? [{ name: 'write_file', action: words.thing(), pointer: `notes/${i}.md`, ok: true }] : [],
      refs: [],
      source: 'settle',
      turnCount: 2,
      batch: '',
    })
  }
  return out
}

/** 按 lib/archive.js 自己的分文件规则落盘；索引留给被测代码去建。 */
export async function writeFrames(root, frames) {
  // 用到才加载：量启动时间的那个进程也用这个文件，插件的模块不能提前被它带进来。
  const { framePath } = await import('../../lib/archive.js')
  const byFile = new Map()
  for (const f of frames) {
    const file = framePath(root, f.sessionId, f.ts)
    if (!byFile.has(file)) byFile.set(file, [])
    byFile.get(file).push(JSON.stringify(f))
  }
  for (const [file, lines] of byFile) {
    await fs.mkdir(dirname(file), { recursive: true })
    await fs.writeFile(file, lines.join('\n') + '\n')
  }
  await fs.writeFile(join(root, 'archive', 'state.json'), JSON.stringify({ v: 1, seq: {}, imported: {}, frames: frames.length, lastAt: frames.at(-1)?.ts ?? 0 }))
}

/** 后台会自己动的开关全关掉（自动醒、刷站、备份、上网），量到的才只是被测的那一件事。 */
const CONFIG = {
  wakesPerDay: 0,
  browse: { enabled: false },
  bili: { enabled: false },
  comment: { enabled: false },
  at: { enabled: false },
  proactive: { enabled: false },
  backup: { enabled: false },
  cloud: { enabled: false },
  bridge: { port: 0 },
  webui: { enabled: true },
  chat: { rotateAfter: 0 },
  diary: { enabled: true, visible: true },
  archive: { enabled: true, provider: 'native' },
}

/**
 * 铺一个家：账本、日记、配置，可选档案。
 * @param {string} root
 * @param {{ ledger: any[], diaryDays?: number, frames?: any[] | null, end: number, config?: Record<string, any> }} o
 */
export async function writeHome(root, { ledger, diaryDays = 90, frames = null, end, config = {} }) {
  await fs.mkdir(join(root, 'diary'), { recursive: true })
  await fs.writeFile(join(root, 'events.jsonl'), ledger.map((e) => JSON.stringify(e)).join('\n') + '\n')
  await fs.writeFile(join(root, 'config.json'), JSON.stringify({ ...CONFIG, ...config }))
  const words = textMaker(rng(4242))
  for (let i = 1; i <= diaryDays; i++) {
    const day = new Date(end - i * DAY).toISOString().slice(0, 10)
    await fs.writeFile(join(root, 'diary', `${day}.md`), `# ${day}\n\n${words.para(8)}\n\n${words.para(6)}\n`)
  }
  if (frames) await writeFrames(root, frames)
}
