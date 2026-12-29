// 档案库规模基准：只量，不优化。
// 用合成帧建 1 万 / 5 万条，分别量：
//   1. rebuildIndex（冷启动全量重建）
//   2. loadIndex（没有 pending 的冷读；index.json 解析 + 派生表）
//   3. searchFrames（首次查询含帧文件读取，之后走 frameCache）
//   4. pending 合并（100 条，走 loadIndex 的合并路径）
//   5. pending 压实（1100 条，超过 INDEX_PENDING_MAX 触发全量重建）
// 每一项都单独 import 模块实例，避免进程内 indexCache 把测量吃掉。
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'

const FRAMES = [10000, 50000]
const ITER = 5
const QUERIES = ['明天', '胸口', 'frame 123', '2026-12', 'alpha-777', '不想熬夜']
const PENDING_MERGE = 100
const PENDING_COMPACT = 1000

function archivePathsOf(root) {
  // 只为了读 index.json 的大小；不 import 模块，避免多一个实例。
  return { index: join(root, 'archive', 'index.json') }
}

function pct(xs, p) {
  const a = [...xs].sort((x, y) => x - y)
  return a[Math.min(a.length - 1, Math.max(0, Math.ceil((p / 100) * a.length) - 1))]
}

function memMB() {
  // 只在量内存前收一次，读到的才是「还留着的」，不是 31 次查询堆出来的峰值。
  globalThis.gc?.()
  const m = process.memoryUsage()
  return { rss: +(m.rss / 1048576).toFixed(1), heap: +(m.heapUsed / 1048576).toFixed(1) }
}

async function makeRoot(n) {
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'fish-archive-bench-'))
  const { archivePaths, framePath } = await import('../lib/archive.js')
  const dir = archivePaths(root).dir
  await fsp.mkdir(join(dir, 'frames'), { recursive: true })
  const sessions = 100
  const per = Math.ceil(n / sessions)
  let made = 0
  let ts = Date.UTC(2026, 0, 1, 9, 0, 0)
  for (let s = 0; s < sessions && made < n; s++) {
    const sid = `bench-session-${s}`
    const lines = []
    for (let i = 0; i < per && made < n; i++, made++) {
      const t = ts + made * 60000
      const id = `ar_${sid}_${String(i + 1).padStart(6, '0')}`
      lines.push(JSON.stringify({
        v: 2,
        id,
        ts: t,
        day: new Date(t).toISOString().slice(0, 10),
        sessionId: sid,
        seq: i + 1,
        scene: s % 3 === 0 ? 'desk' : s % 3 === 1 ? 'private' : 'group',
        speaker: s % 3 === 0 ? '你' : '群里有人',
        identity: s % 3 === 2 ? 'other' : 'owner',
        text: `第 ${made} 条合成原文：明天要不要把这件事再说一遍？alpha-${made % 97}`,
        turns: [],
        tools: made % 11 === 0 ? [{ name: 'bili_search', action: '搜“明天”', pointer: 'BV1xx', ok: true }] : [],
        refs: [],
        source: 'bench',
      }))
    }
    const file = framePath(root, sid, ts)
    await fsp.mkdir(join(file, '..'), { recursive: true })
    await fsp.writeFile(file, lines.join('\n') + '\n')
  }
  await fsp.writeFile(join(dir, 'state.json'), JSON.stringify({ v: 1, seq: {}, imported: {}, frames: n, lastAt: Date.now() }))
  return { root, n }
}

/**
 * 往当前 root 追加 count 条“只进 pending、还没进 index”的帧。
 * 帧本体也写盘，后面的压实/重建能扫到它们；state.frames 同步加上 count。
 */
async function addPending(root, count, startSeq) {
  const { archivePaths, framePath } = await import('../lib/archive.js')
  const dir = archivePaths(root).dir
  const sid = 'bench-session-0'
  const pending = []
  const byFile = new Map()
  const baseTs = Date.UTC(2026, 2, 1)
  for (let i = 0; i < count; i++) {
    const t = baseTs + (startSeq + i) * 60000
    const frame = {
      v: 2,
      id: `ar_${sid}_${String(startSeq + i).padStart(6, '0')}`,
      ts: t,
      day: new Date(t).toISOString().slice(0, 10),
      sessionId: sid,
      seq: startSeq + i,
      scene: 'desk',
      speaker: '你',
      identity: 'owner',
      text: `pending ${startSeq + i}`,
      turns: [],
      tools: [],
      refs: [],
      source: 'bench',
    }
    const file = framePath(root, sid, t)
    if (!byFile.has(file)) byFile.set(file, [])
    byFile.get(file).push(JSON.stringify(frame))
    pending.push(JSON.stringify({
      id: frame.id, sessionId: sid, ts: t, day: frame.day, seq: frame.seq,
      scene: frame.scene, speaker: frame.speaker, identity: frame.identity,
      refs: [], tools: [], batch: '', file,
    }))
  }
  for (const [file, lines] of byFile) {
    await fsp.mkdir(join(file, '..'), { recursive: true })
    await fsp.appendFile(file, lines.join('\n') + '\n')
  }
  const pendingPath = archivePaths(root).pending
  const old = fs.existsSync(pendingPath) ? await fsp.readFile(pendingPath, 'utf8') : ''
  await fsp.writeFile(pendingPath, old + pending.join('\n') + '\n')
  const statePath = join(dir, 'state.json')
  const st = JSON.parse(await fsp.readFile(statePath, 'utf8'))
  st.frames = Number(st.frames || 0) + count
  st.lastAt = Date.now()
  await fsp.writeFile(statePath, JSON.stringify(st))
}

/** 索引整份重建、冷读一份现成索引各要多久（毫秒）。tools/bench.mjs 也用它。 */
export async function measureIndex(root, n, iter = ITER) {
  const mod = await import('../lib/archive.js')
  const rebuild = []
  for (let i = 0; i < iter; i++) {
    const t = performance.now()
    await mod.rebuildIndex(root)
    rebuild.push(performance.now() - t)
  }

  // 重建后 pending 已清空：量“冷读一份现成索引”的底价。
  const load = []
  for (let i = 0; i < iter; i++) {
    const fresh = await import('../lib/archive.js?load=' + n + '-' + i)
    const t = performance.now()
    await fresh.loadIndex(root)
    load.push(performance.now() - t)
  }
  return { rebuild, load }
}

/** 攒着还没并进索引的帧：少的时候合并着读，多到上限就整份压实一次。 */
export async function measurePending(root, n, iter = ITER) {
  await addPending(root, PENDING_MERGE, 100000)
  const merge = []
  for (let i = 0; i < iter; i++) {
    const fresh = await import('../lib/archive.js?merge=' + n + '-' + i)
    const t = performance.now()
    const idx = await fresh.loadIndex(root)
    merge.push(performance.now() - t)
    if (Number(idx.frameCount) !== n + PENDING_MERGE) throw new Error(`merge frameCount ${idx.frameCount} != ${n + PENDING_MERGE}`)
  }

  await addPending(root, PENDING_COMPACT, 200000)
  const freshCompact = await import('../lib/archive.js?compact=' + n)
  const tc = performance.now()
  const idxCompact = await freshCompact.loadIndex(root)
  const compactMs = performance.now() - tc
  if (Number(idxCompact.frameCount) !== n + PENDING_MERGE + PENDING_COMPACT) {
    throw new Error(`compact frameCount ${idxCompact.frameCount} != ${n + PENDING_MERGE + PENDING_COMPACT}`)
  }
  return { merge, compactMs, frameCount: idxCompact.frameCount }
}

async function main() {
  const rows = []
  for (const n of FRAMES) {
    const { root } = await makeRoot(n)
    const mod = await import('../lib/archive.js')
    const { rebuild, load } = await measureIndex(root, n)

    const memBefore = memMB()
    const indexBytes = (await fsp.stat(archivePathsOf(root).index)).size
    const first = performance.now()
    await mod.searchFrames(root, { query: QUERIES[0], limit: 5 })
    const firstSearchMs = performance.now() - first
    const warm = []
    for (let i = 0; i < ITER; i++) {
      for (const q of QUERIES) {
        const t = performance.now()
        await mod.searchFrames(root, { query: q, limit: 5 })
        warm.push(performance.now() - t)
      }
    }
    const memAfter = memMB()

    const { merge, compactMs, frameCount } = await measurePending(root, n)

    rows.push({
      n,
      rebuild,
      load,
      warm,
      firstSearchMs,
      merge,
      compactMs,
      rssBeforeSearch: memBefore.rss,
      rssAfterSearch: memAfter.rss,
      heapBeforeSearch: memBefore.heap,
      heapAfterSearch: memAfter.heap,
      indexBytes,
      frameCount,
    })
    await fsp.rm(root, { recursive: true, force: true }).catch(() => {})
  }

  const out = {
    at: new Date().toISOString(),
    node: process.version,
    platform: process.platform + ' ' + process.arch,
    iter: ITER,
    queries: QUERIES,
    rows: rows.map((r) => ({
      frames: r.n,
      rebuildIndexP50ms: +pct(r.rebuild, 50).toFixed(1),
      rebuildIndexP95ms: +pct(r.rebuild, 95).toFixed(1),
      loadIndexP50ms: +pct(r.load, 50).toFixed(1),
      loadIndexP95ms: +pct(r.load, 95).toFixed(1),
      firstSearchMs: +r.firstSearchMs.toFixed(1),
      searchP50ms: +pct(r.warm, 50).toFixed(1),
      searchP95ms: +pct(r.warm, 95).toFixed(1),
      indexBytes: r.indexBytes,
      rssBeforeSearchMB: r.rssBeforeSearch,
      rssAfterSearchMB: r.rssAfterSearch,
      heapBeforeSearchMB: r.heapBeforeSearch,
      heapAfterSearchMB: r.heapAfterSearch,
      pendingMergeP50ms: +pct(r.merge, 50).toFixed(1),
      pendingMergeP95ms: +pct(r.merge, 95).toFixed(1),
      pendingMergeFrames: r.n + PENDING_MERGE,
      pendingCompactMs: +r.compactMs.toFixed(1),
      pendingCompactPending: PENDING_MERGE + PENDING_COMPACT,
      frameCountAfterCompact: r.frameCount,
    })),
  }
  console.log(JSON.stringify(out, null, 2))
  const file = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '03-我的文档', '长期记忆评估', '档案库检索基准-2026-12-08.json')
  try { await fsp.writeFile(file, JSON.stringify(out, null, 2)) } catch (e) { console.warn(`结果写不进 ${file}：${e.message}`) }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((e) => { console.error(e); process.exit(1) })
}
