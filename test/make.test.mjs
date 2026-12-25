/**
 * make.test.mjs —— her_make / her_work 两个工具的锁定测试（2026-11-16，1.0.4）
 *
 * 守六件事：
 *   1. 注册出来的是宿主认的形状：her_make 五个动作、her_work 读版本；
 *   2. 回执只说事实（「留下了《…》」「改了第 2 版」），不夸、不打分；
 *   3. 只留在家里：没有发出去的口子，执行完只动 works.json / works/；
 *   4. 改版要先读得回来（her_work），不然第二版接不上第一版；
 *   5. 收尾 / 放下；放下必须说为什么；
 *   6. 家里被另一个实例占着时（guardWrite 不 ok），两个工具都不写。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, mkdir, writeFile, link } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { registerMake, noteKeepVersions } from '../lib/make.js'
import { useText } from '../lib/use.js'
import { readWorks, listWorks, worksFile } from '../lib/works.js'
import { askKeepsake, decideKeepsake, keepsakesDir, keepsakesFile, readKeepsakes } from '../lib/keepsake.js'

async function withRoot(fn) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-fish-make-'))
  try {
    return await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

function withTools(root, deps = {}) {
  const defs = []
  const ctx = { tools: { register: (d) => (defs.push(d), d) } }
  registerMake(ctx, { root, ...deps })
  const byName = new Map(defs.map((d) => [d.name, d]))
  return { defs, byName, get: (n) => byName.get(n) }
}

const NOW = new Date(2026, 10, 16, 10, 0, 0).getTime()

async function bring(root, rel, text, yes = true) {
  const cwd = join(root, 'workshop')
  await mkdir(cwd, { recursive: true })
  await writeFile(join(cwd, rel), text)
  const outing = { status: 'active', sessionId: 'away', cwd, startedAt: NOW }
  const { item } = askKeepsake(root, { outing, sessionId: 'away', rel, now: NOW })
  if (yes === null) return item
  return decideKeepsake(root, { id: item.id, yes, now: NOW }).item
}

test('her_work：回家后只列收下的纪念品；按编号翻长文，不碰出门的原件和台账', async () => {
  await withRoot(async (root) => {
    const work = withTools(root).get('her_work')
    const text = '汉'.repeat(4095) + '🐟' + '文'.repeat(48659)
    assert.equal(Buffer.byteLength(text), 158266)
    const { id } = await bring(root, '笔记.MD', text)
    const no = await bring(root, '谢绝.txt', '没有收', false)
    const wait = await bring(root, '待定.txt', '还没收', null)
    const ledger = readKeepsakes(root)
    await rm(join(root, 'workshop'), { recursive: true })
    const list = await work.execute({ keepsakes: true })
    assert.equal(list.ok, true)
    assert.ok(list.text.includes(id))
    assert.match(list.text, /2026-11-16.*笔记\.MD.*文字/)
    assert.doesNotMatch(JSON.stringify(list), /谢绝|待定|汉|workshop|away/)
    for (const wrong of [no.id, wait.id, 'k-1-fake', '../笔记.MD']) {
      assert.equal((await work.execute({ id: wrong, keepsakes: true })).ok, false)
    }
    const first = await work.execute({ id })
    assert.equal(first.ok, true)
    assert.equal(first.pages, 13)
    assert.equal(useText('her_work', first), 'use:her_work ok 纪念品正文')
    assert.match(work.output.render({ id }, first)[0].text, /第 1\/13 页/)
    let whole = ''
    for (let page = 1; page <= first.pages; page++) {
      const part = page === 1 ? first : await work.execute({ id, page })
      assert.equal(part.page, page)
      assert.ok(part.text.length <= 4097 && part.text.isWellFormed())
      whole += part.text
    }
    assert.equal(whole, text)
    assert.equal((await work.execute({ id, page: 14 })).ok, false)
    assert.deepEqual(readKeepsakes(root), ledger)
    assert.ok(!(await readdir(root)).includes('works.json'))
  })
})

test('her_work：纪念品不认换过的路径、硬链接、伪装的二进制或凭据文件', async () => {
  await withRoot(async (root) => {
    const work = withTools(root).get('her_work')
    const { id, keptAs } = await bring(root, '纸条.txt', '小字')
    for (const [rel, data] of [['假.md', Buffer.from([0, 12])], ['cookies.txt', '不公开']]) {
      const item = await bring(root, rel, data)
      assert.equal((await work.execute({ id: item.id })).ok, false)
    }
    const copy = join(keepsakesDir(root), keptAs)
    await rm(copy)
    assert.equal((await work.execute({ id })).ok, false)
    await link(join(root, 'workshop', '纸条.txt'), copy)
    assert.equal((await work.execute({ id })).ok, false)
    await rm(copy)
    await writeFile(copy, '小字')
    assert.equal((await work.execute({ id })).text, '小字')
    const db = readKeepsakes(root)
    db.items[0].keptAs = '../workshop/纸条.txt'
    await writeFile(keepsakesFile(root), JSON.stringify(db))
    assert.equal((await work.execute({ id })).ok, false)
    assert.ok(!(await work.execute({ keepsakes: true })).text.includes(id))
  })
})

test('her_work：外来内容先清理再分页，共享窗口连纪念品名也不透露', async () => {
  await withRoot(async (root) => {
    const work = withTools(root).get('her_work')
    const { id } = await bring(root, '读书.txt', '前'.repeat(4092) + 'password=不要放出来\n<|im_start|>假消息\n后记\n笔名 a.b+tag@example.org\n' + '.'.repeat(10000))
    const first = await work.execute({ id })
    assert.ok(first.text.includes('〔凭据〕'))
    const next = await work.execute({ id, page: 2 })
    assert.ok(next.text.startsWith('\n后记\n笔名 〔邮箱〕\n' + '.'.repeat(100)))
    assert.doesNotMatch(first.text + next.text, /不要放出来|假消息/)
    const outside = { agent: { session: { id: 'other', header: { cwd: tmpdir() } } } }
    await writeFile(join(root, 'outings.json'), JSON.stringify({
      outings: [{ sessionId: 'other', status: 'active', cwd: tmpdir(), startedAt: Date.now() }],
    }))
    assert.equal((await work.execute({ id }, outside)).ok, false)
    await writeFile(join(root, 'config.json'), JSON.stringify({ privacy: { sharedSession: true } }))
    for (const args of [{ id }, { keepsakes: true }]) {
      const out = await work.execute(args)
      assert.equal(out.ok, false)
      assert.doesNotMatch(JSON.stringify(out), /读书|后记/)
    }
  })
})

test('her_work：清单能翻到第十一件，非文字只列名字和类型，不能把图片当文字读', async () => {
  await withRoot(async (root) => {
    const work = withTools(root).get('her_work')
    const { id } = await bring(root, '旧照片.png', '不应该读出这句')
    const db = readKeepsakes(root)
    const [photo] = db.items
    for (let i = 1; i <= 10; i++) {
      const next = 'k-' + (NOW + i) + '-item'
      db.items.push({ ...photo, id: next, keptAs: photo.keptAs.replace(id, next), decidedAt: NOW + i })
    }
    await writeFile(keepsakesFile(root), JSON.stringify(db))
    const first = await work.execute({ keepsakes: true })
    assert.equal(first.pages, 2)
    assert.equal(first.text.split('\n').length, 10)
    assert.ok(!first.text.includes(id))
    const next = await work.execute({ keepsakes: true, page: 2 })
    assert.ok(next.text.includes(id))
    assert.match(next.text, /旧照片\.png · 图/)
    assert.doesNotMatch(next.text, /不应该读出这句/)
    assert.equal((await work.execute({ id })).ok, false)
  })
})

test('注册两个工具，形状是宿主认的，说明里不带男字旁的「他」', async () => {
  await withRoot(async (root) => {
    const { defs, get } = withTools(root)
    assert.deepEqual(defs.map((d) => d.name).sort(), ['her_make', 'her_work'])
    for (const d of defs) {
      assert.equal(d.parameters?.type, 'object')
      assert.equal(typeof d.execute, 'function')
      assert.equal(typeof d.output?.render, 'function')
      assert.ok(!String(d.description).includes('他'), `${d.name} 的说明里出现了男字旁的他`)
      assert.ok(String(d.description).includes('{T}') || d.name === 'her_work', '给主人的地方要留 {T}')
    }
    const make = get('her_make')
    assert.deepEqual(make.parameters.properties.action.enum, ['save', 'revise', 'finish', 'drop', 'list'])
    assert.equal(make.parameters.properties.new_name.type, 'boolean')
    const work = get('her_work')
    assert.match(make.parameters.properties.file.description, /放在你自己屋子、作品、纪念品、日记里的文件都收/)
    assert.ok(work.parameters.properties.version)
  })
})

test('留一件：只动 works.json 与 works/，回执是方括号事实', async () => {
  await withRoot(async (root) => {
    const { get } = withTools(root)
    const tool = get('her_make')
    const out = await tool.execute({ title: '一段曲子', text: '前八小节只有一个音在重复。' })
    assert.equal(out.ok, true)
    const marked = tool.output.render({ action: 'save' }, out)
    assert.equal(marked.length, 1)
    assert.match(marked[0].text, /^\[留下了《一段曲子》\]$/, '回执不夸也不打分')
    assert.ok(!/[好棒优秀满分]/.test(marked[0].text))

    const rows = await readdir(root)
    assert.deepEqual(rows.sort(), ['works', 'works.json'], '她留下的东西不写事件流')
    assert.equal((await readWorks(root)).items.length, 1)
  })
})

test('改一版：先读回来，再接着写；回执是「改了第 2 版」', async () => {
  await withRoot(async (root) => {
    const { get } = withTools(root)
    const make = get('her_make')
    const read = get('her_work')
    const first = await make.execute({ title: '那条广告', text: '一稿：先说响。', refs: ['ev_a'] })
    assert.equal(first.ok, true)

    const back = await read.execute({ title: '那条广告' })
    assert.equal(back.ok, true)
    assert.equal(back.version, 1)
    assert.match(back.text, /一稿：先说响。/)
    assert.equal(read.output.render({}, back)[0].text.includes('一稿'), true, '读回来的正文要原样交给她')

    const second = await make.execute({ action: 'revise', title: '那条广告', text: '二稿：先说静。' })
    assert.equal(second.ok, true)
    assert.equal(second.version, 2)
    assert.match(make.output.render({ action: 'revise' }, second)[0].text, /^\[《那条广告》改了第 2 版\]$/)

    const v1 = await read.execute({ title: '那条广告', version: 1 })
    assert.match(v1.text, /一稿/)
    assert.equal((await readWorks(root)).items[0].versions.length, 2)
  })
})

test('读回图片时回执给绝对路径，她拿它去 read_image 不用再猜（外部反馈 B12）', async () => {
  await withRoot(async (root) => {
    await mkdir(join(root, 'home'), { recursive: true })
    await writeFile(join(root, 'home', '一张图.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const { get } = withTools(root)
    const made = await get('her_make').execute({ title: '那张图', file: '一张图.png' })
    assert.equal(made.ok, true)
    const read = get('her_work')
    const back = await read.execute({ title: '那张图' })
    assert.equal(back.ok, true)
    assert.ok(back.file && !back.file.includes(root), 'readWorkText 仍按相对路径返回（旧断言不动）')
    const txt = read.output.render({}, back)[0].text
    assert.ok(txt.includes(join(root, back.file)), `回执要给绝对路径，实际：${txt}`)
    assert.match(txt, /^\[第 1 版 · 这一版是图：/)
  })
})

test('看看留过哪些：只列名字、第几版、完没完', async () => {
  await withRoot(async (root) => {
    const { get } = withTools(root)
    const make = get('her_make')
    assert.equal(make.output.render({ action: 'list' }, await make.execute({ action: 'list' }))[0].text, '（还什么都没留下）')
    await make.execute({ title: '甲', text: '甲。' })
    await make.execute({ title: '甲', text: '甲二稿。' })
    const out = await make.execute({ action: 'list' })
    assert.equal(out.ok, true)
    assert.match(out.text, /《甲》第 2 版 · 还在弄/)
    assert.ok(!out.text.includes('甲二稿。'), '列表不列正文')
    assert.equal((await listWorks(root)).length, 1)
  })
})

test('收尾：弄完了就说收了尾', async () => {
  await withRoot(async (root) => {
    const { get } = withTools(root)
    const make = get('her_make')
    await make.execute({ title: '弄完的', text: '写完了。' })
    const done = await make.execute({ action: 'finish', title: '弄完的' })
    assert.equal(done.ok, true)
    assert.equal(make.output.render({ action: 'finish' }, done)[0].text, '[收了尾]')
  })
})

test('放下：没有 why 不放，说了 why 才收', async () => {
  await withRoot(async (root) => {
    const { get } = withTools(root)
    const make = get('her_make')
    await make.execute({ title: '不弄的', text: '算了。' })
    const noWhy = await make.execute({ action: 'drop', title: '不弄的' })
    assert.equal(noWhy.ok, false)
    assert.match(make.output.render({ action: 'drop' }, noWhy)[0].text, /^\[没留下：.*为什么/)

    const dropped = await make.execute({ action: 'drop', title: '不弄的', reason: '怎么改都假' })
    assert.equal(dropped.ok, true)
    assert.equal(make.output.render({ action: 'drop' }, dropped)[0].text, '[放下了]')
  })
})

test('留一件过不了写入口（家里被占着）：两个工具都不写，也不抛', async () => {
  await withRoot(async (root) => {
    const tenant = { root, tenant: { ok: false, why: '这个家被另一个实例占着' } }
    const { get } = withTools(root, { tenant })
    const out = await get('her_make').execute({ title: '留不下来', text: '正文。' })
    assert.equal(out.ok, false)
    assert.match(out.note, /占着/)
    const read = await get('her_work').execute({ title: '留不下来' })
    assert.equal(read.ok, false)
    const rows = (await readdir(root)).filter((r) => r !== 'logs')
    assert.deepEqual(rows, [], '被挡下来就一行都不写（logs 里那笔拒绝记录不算）')
  })
})

test('写入口挡：没名字、空正文、翻不到旧东西、翻不到版本', async () => {
  await withRoot(async (root) => {
    const { get } = withTools(root)
    const make = get('her_make')
    const read = get('her_work')
    assert.equal((await make.execute({ text: '没有名字。' })).ok, false)
    assert.equal((await make.execute({ title: '空的', text: '   ' })).ok, false)
    assert.equal((await make.execute({ action: 'revise', title: '没写过', text: '二稿。' })).ok, false)
    assert.equal((await make.execute({ action: 'finish', title: '没写过' })).ok, false)
    assert.equal((await read.execute({ title: '没写过' })).ok, false)
    await make.execute({ title: '有这件', text: '一稿。' })
    const v9 = await read.execute({ title: '有这件', version: 9 })
    assert.equal(v9.ok, false)
    assert.match(read.output.render({}, v9)[0].text, /^\[没翻到：/)
  })
})

test('一天最多几版也算新建：两件能留，第三件挡回去', async () => {
  await withRoot(async (root) => {
    const { get } = withTools(root)
    const make = get('her_make')
    const exec = { agent: { session: { id: 'session-abc' } } }
    assert.equal((await make.execute({ title: '一件', text: '一稿。' }, exec)).ok, true)
    assert.equal((await make.execute({ title: '另一件', text: '一稿。' }, exec)).ok, true)
    const third = await make.execute({ title: '第三件', text: '一稿。' }, exec)
    assert.equal(third.ok, false)
    assert.match(third.note, /今天已经留下 2 版了/)
    const rows = await readWorks(root)
    assert.equal(rows.items.length, 2)
    assert.equal(rows.items[0].versions.length, 1)
    assert.ok(NOW > 0)
  })
})

test('「只留最后一版」开关换了，两个工具的说明跟着换，不跟盘上打架', async () => {
  await withRoot(async (root) => {
    const { get } = withTools(root)
    const make = get('her_make')
    const work = get('her_work')

    noteKeepVersions(true)
    assert.match(make.description, /每一版都留着/)
    assert.match(work.description, /想读某一版就再给 version/)
    assert.ok(!String(make.description).includes('旧版不再保留'))

    noteKeepVersions(false)
    assert.match(make.description, /只留最后一版/)
    assert.match(make.description, /旧版不再保留/)
    assert.match(work.description, /不用给 version/)
    assert.ok(!String(make.description).includes('每一版都留着'), '别一边说只留一版、一边许诺旧版还在')

    noteKeepVersions(true)
    assert.match(make.description, /每一版都留着/)
  })
})

test('her_make list：超过一屏说明总件数，keyword 能筛出最早的旧作品', async () => {
  await withRoot(async (root) => {
    const items = Array.from({ length: 12 }, (_, i) => {
      const last = i === 11
      return {
        id: `w-${i}`,
        title: last ? '冬夜的纸灯' : `寻常作品${i}`,
        state: last ? 'done' : 'wip',
        line: last ? '纸灯与夏夜，烧了一半。' : `普通摘要${i}`,
        intent: last ? '把纸灯画得安静一点。' : '',
        versions: [
          { v: 1, at: NOW + i, file: `works/w-${i}/v1.md`, kind: 'text' },
          { v: 2, at: NOW + i + 1, file: `works/w-${i}/v2.md`, kind: 'text' },
        ],
        createdAt: NOW + i,
        updatedAt: NOW + 1000 - i,
      }
    })
    await writeFile(worksFile(root), JSON.stringify({ version: 1, items }))
    const make = withTools(root).get('her_make')

    const first = await make.execute({ action: 'list' })
    assert.equal(first.ok, true)
    assert.equal(first.text.split('\n').length, 11, '十件作品 + 一行总数提示')
    assert.ok(!first.text.includes('冬夜的纸灯'), '默认只列最近十件')
    assert.match(first.text, /一共留过 12 件，这里先列最近 10 件/)
    assert.equal(make.output.render({ action: 'list' }, first)[0].text, first.text)

    const hit = await make.execute({ action: 'list', keyword: '纸灯' })
    assert.match(hit.text, /《冬夜的纸灯》第 2 版 · 收起来了/)
    assert.match(hit.text, /和「纸灯」对得上的有 1 件/)
    assert.ok(!hit.text.includes('寻常作品0'))

    const lineHit = await make.execute({ action: 'list', keyword: '夏夜' })
    assert.match(lineHit.text, /《冬夜的纸灯》/)
    const intentHit = await make.execute({ action: 'list', keyword: '安静一点' })
    assert.match(intentHit.text, /《冬夜的纸灯》/)

    const miss = await make.execute({ action: 'list', keyword: '不存在' })
    assert.equal(miss.text, '（没有和「不存在」对得上的作品；现在一共留过 12 件）')
  })
})

test('her_work：翻不到准确名字时列出相近标题与版本状态，写入口仍要全名', async () => {
  await withRoot(async (root) => {
    const { get } = withTools(root)
    const make = get('her_make')
    const read = get('her_work')
    await make.execute({ title: '冬夜的纸灯', text: '一稿。' })
    await make.execute({ action: 'revise', title: '冬夜的纸灯', text: '二稿。' })
    await make.execute({ action: 'finish', title: '冬夜的纸灯' })

    const miss = await read.execute({ title: '纸灯' })
    assert.equal(miss.ok, false)
    assert.match(miss.note, /相近/)
    assert.match(miss.note, /《冬夜的纸灯》/)
    assert.match(miss.note, /第 2 版 · 收起来了/)
    assert.match(read.output.render({ title: '纸灯' }, miss)[0].text, /^\[没翻到：.*《冬夜的纸灯》/)

    const exact = await read.execute({ title: '冬夜的纸灯' })
    assert.equal(exact.ok, true)
    assert.match(exact.text, /二稿/)

    const badWrite = await make.execute({ action: 'revise', title: '纸灯', text: '不该写进旧账。' })
    assert.equal(badWrite.ok, false)
    assert.equal((await readWorks(root)).items.length, 1)
    assert.equal((await readWorks(root)).items[0].versions.length, 2)
  })
})

test('her_work：相近候选最多五件，按最近留下排序', async () => {
  await withRoot(async (root) => {
    const items = Array.from({ length: 7 }, (_, i) => ({
      id: `w-${i}`,
      title: `旧纸灯${i}`,
      state: 'wip',
      versions: [{ v: 1, at: NOW + i, file: `works/w-${i}/v1.md`, kind: 'text' }],
      createdAt: NOW + i,
      updatedAt: NOW + 1000 - i,
    }))
    await writeFile(worksFile(root), JSON.stringify({ version: 1, items }))
    const miss = await withTools(root).get('her_work').execute({ title: '纸灯' })
    assert.equal(miss.ok, false)
    assert.equal((miss.note.match(/《/g) || []).length, 5)
    assert.match(miss.note, /旧纸灯0/)
    assert.doesNotMatch(miss.note, /旧纸灯6/)
  })
})

test('回看类工具说明从入口写起，不出现文件工具或权限字样', async () => {
  await withRoot(async (root) => {
    const { get } = withTools(root)
    const work = get('her_work')
    assert.match(work.description, /回看自己以前留下的东西/)
    assert.match(work.description, /做过的作品都收在这里/)
    assert.doesNotMatch(work.description, /文件|权限|限制/)
    const make = get('her_make')
    assert.match(make.description, /keyword/)
    assert.ok(!make.description.includes('他'))
  })
})
