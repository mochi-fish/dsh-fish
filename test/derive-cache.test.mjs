// @ts-check
/**
 * 派生缓存的磁盘那一层（2026-12-06，issue #184）。
 *
 * 这些用例守的不是「快不快」，是**「什么时候不许用盘上那份」**：
 * 凭据对不上、文件坏了、格式换了，都必须老老实实重算。拿旧报告当新的，
 * 比多算 0.9 秒严重得多。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deriveSelf, resetDeriveCache, setDeriveDiskCache } from '../lib/derive.js'
import { DERIVE_CACHE_FILE, DERIVE_CACHE_FORMAT, installDeriveCache } from '../lib/derivecache.js'

/** 落盘是下一个 tick 的事，等它一下。 */
const settle = () => new Promise((r) => setTimeout(r, 60))

/**
 * 每个用例都自己拿一个临时目录，用完删掉；最后一定要卸挂钩，
 * 否则同进程后面的用例会莫名其妙读到这个目录。
 * @param {(ctx: { root: string, file: string, cache: ReturnType<typeof installDeriveCache> }) => Promise<void>} fn
 */
async function withCache(fn) {
  const root = await mkdtemp(join(tmpdir(), 'fish-derive-cache-'))
  const cache = installDeriveCache(root)
  const file = join(root, DERIVE_CACHE_FILE)
  try {
    setDeriveDiskCache(cache)
    resetDeriveCache()
    await fn({ root, file, cache })
  } finally {
    setDeriveDiskCache(null)
    resetDeriveCache()
    await rm(root, { recursive: true, force: true })
  }
}

test('算完落盘：下一个进程第一次派生直接拿盘上那份，不再重算', async () => {
  await withCache(async ({ file }) => {
    const first = deriveSelf([], { growthDays: 30 })
    assert.equal(typeof first.day, 'number')
    await settle()
    assert.ok(existsSync(file), '算完应当写一份到盘上')

    const saved = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(saved.fmt, DERIVE_CACHE_FORMAT)
    assert.equal(typeof saved.key, 'string')
    // 改一个只有缓存里才可能出现的值：如果第二个进程真的用了缓存，就会读到它。
    saved.model.name = '盘上那份'
    await writeFile(file, JSON.stringify(saved), 'utf8')

    resetDeriveCache() // 模拟「进程重启」：内存里那份没了
    const again = deriveSelf([], { growthDays: 30 })
    assert.equal(again.name, '盘上那份')
  })
})

// 2026-12-30：以前每派生一次就当场把整份模型拼成字（两万条事件时一次四十多毫秒），
// 一秒内连着几次，前面几份拼完就扔。
test('拼成字不在派生那一刻做：连着几次只拼最后一份', async () => {
  await withCache(async ({ file, cache }) => {
    let spelled = 0
    const model = (name) => ({ name, get seed() { spelled += 1; return '' } })
    for (const name of ['一', '二', '三']) cache.save(`键${name}`, model(name))
    assert.equal(spelled, 0, '正在回话的这一趟不该等它拼完')
    await settle()
    assert.equal(spelled, 1)
    const saved = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(saved.key, '键三')
    assert.equal(saved.model.name, '三')
  })
})

test('凭据对不上就重算：盘上那份一个字都不用', async () => {
  await withCache(async ({ file }) => {
    deriveSelf([], { growthDays: 30 })
    await settle()
    const saved = JSON.parse(await readFile(file, 'utf8'))
    saved.model.name = '不该被用到的旧报告'
    saved.key = 'another-key'
    await writeFile(file, JSON.stringify(saved), 'utf8')

    resetDeriveCache()
    const again = deriveSelf([], { growthDays: 30 })
    assert.notEqual(again.name, '不该被用到的旧报告')
  })
})

test('文件坏了、格式换了，都当没有', async () => {
  await withCache(async ({ file }) => {
    await writeFile(file, '{"fmt":1,"key":', 'utf8') // 写了一半的 JSON
    const a = deriveSelf([], { growthDays: 30 })
    assert.equal(typeof a.day, 'number')

    await settle()
    const saved = JSON.parse(await readFile(file, 'utf8'))
    saved.fmt = DERIVE_CACHE_FORMAT + 1 // 派生逻辑改过，旧报告作废
    saved.model.name = '旧格式'
    await writeFile(file, JSON.stringify(saved), 'utf8')

    resetDeriveCache()
    const b = deriveSelf([], { growthDays: 30 })
    assert.notEqual(b.name, '旧格式')
  })
})

test('显式传 now 的调用既不读盘也不写盘：它要的就是那一刻', async () => {
  await withCache(async ({ file }) => {
    deriveSelf([], { growthDays: 30, now: Date.now() })
    await settle()
    assert.equal(existsSync(file), false)
  })
})

test('不装挂钩时回到纯内存：不产生文件，也不报错', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-derive-cache-off-'))
  try {
    setDeriveDiskCache(null)
    resetDeriveCache()
    const m = deriveSelf([], { growthDays: 30 })
    assert.equal(typeof m.day, 'number')
    await settle()
    assert.equal(existsSync(join(root, DERIVE_CACHE_FILE)), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('盘上那份的桶按本地自然日归一化，不跟 UTC 走；空事件时 growthDay 恒为 1（2026-12-07 复审）', (t) => {
  // 背景：磁盘键原来用 `Date.now() / DAY_MS`，那是 UTC 日；在 UTC+8 要到早八点才翻页，
  // 午夜到八点之间会一直读回前一天那份 day，身份段里「你存在了 N 天」就停一天。
  // 这里钉住「本地零点归一化」这半边：同一个本地自然日里键不变；跨过本地零点键必须换。
  // growthDay 跨过 24h 滚动边界要换键由下一条用例单独钉（审计 G10-01 / G29-01）。
  const keys = []
  t.after(() => {
    setDeriveDiskCache(null)
    resetDeriveCache()
    t.mock.timers.reset()
  })
  setDeriveDiskCache({
    load: (k) => { keys.push(k); return null },
    save: (k) => { keys.push(k) },
  })
  resetDeriveCache()
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 7, 0, 30) })
  deriveSelf([], { growthDays: 30 })
  const first = keys.at(-1)
  assert.ok(first, '应当先问过盘上有不有一份')

  // 同一天 23:30：还是同一把键（那天里算过就不用重算）
  t.mock.timers.setTime(new Date(2026, 11, 7, 23, 30).getTime())
  deriveSelf([], { growthDays: 30 })
  assert.equal(keys.at(-1), first, '同一个本地自然日里不该换键')

  // 本地零点过了：必须换键，不能继续拿昨天那份
  t.mock.timers.setTime(new Date(2026, 11, 8, 0, 10).getTime())
  deriveSelf([], { growthDays: 30 })
  assert.notEqual(keys.at(-1), first, '跨过本地零点就该换键（UTC 日这时还没翻页）')
})

test('盘上那份的桶也含 growthDay：同一本地日跨过 24h 边界必须换键（审计 G10-01）', (t) => {
  const keys = []
  t.after(() => {
    setDeriveDiskCache(null)
    resetDeriveCache()
    t.mock.timers.reset()
  })
  setDeriveDiskCache({
    load: (k) => { keys.push(k); return null },
    save: (k) => { keys.push(k) },
  })
  resetDeriveCache()
  const start = new Date(2026, 11, 16, 20, 0).getTime()
  const events = [{ type: 'meta', text: `start:${start}` }]

  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 17, 8, 0) })
  const day1 = deriveSelf(events, { growthDays: 30 })
  const first = keys.at(-1)
  assert.equal(day1.day, 1)
  assert.ok(first)

  // 同一本地自然日（12-17）的 20:30：距起点已满 24 小时，成长日变 2
  t.mock.timers.setTime(new Date(2026, 11, 17, 20, 30).getTime())
  const day2 = deriveSelf(events, { growthDays: 30 })
  assert.notEqual(keys.at(-1), first, '成长日跨过边界就该换键，不能继续读 day1 的盘')
  assert.equal(day2.day, 2)
})
