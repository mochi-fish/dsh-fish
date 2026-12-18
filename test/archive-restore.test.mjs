// 从导出包还原到空目录：dry-run、重复 id、manifest 校验、拒绝实时房。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import { basename, join } from 'node:path'
import { createHash } from 'node:crypto'
import { restoreArchive } from '../lib/archive-restore.js'
import { archivePaths, loadIndex } from '../lib/archive.js'

function frame(id, ts, text) {
  return { v: 2, id, ts, day: new Date(ts).toISOString().slice(0, 10), sessionId: 's1', seq: Number(id.slice(-3)) || 1, scene: 'desk', speaker: '你', identity: 'owner', text, turns: [], tools: [], refs: [], source: 'export' }
}

test('JSONL 还原：dry-run 不写，真还原后索引能查到', async () => {
  const src = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-src-'))
  const dst = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-dst-'))
  const file = join(src, 'all.jsonl')
  const a = frame('ar_s1_000001', Date.UTC(2026, 0, 1, 9), '第一条')
  const b = frame('ar_s1_000002', Date.UTC(2026, 0, 1, 10), '第二条')
  await fsp.writeFile(file, [a, b].map((x) => JSON.stringify(x)).join('\n') + '\n')
  const dry = await restoreArchive(dst, { sourcePath: file, dryRun: true })
  assert.equal(dry.frames, 2)
  assert.equal(dry.written, 0)
  assert.ok(dry.willWrite.length > 0, 'dry-run 必须列出将要写入的帧文件')
  assert.ok(dry.willWrite.every((rel) => rel.endsWith('.jsonl')), '预演清单里都是档案帧文件')
  assert.equal(fs.existsSync(archivePaths(dst).frames), false)
  const got = await restoreArchive(dst, { sourcePath: file })
  assert.equal(got.written, 2)
  const idx = await loadIndex(dst, { force: true })
  assert.equal(idx.frameCount, 2)
  await fsp.rm(src, { recursive: true, force: true })
  await fsp.rm(dst, { recursive: true, force: true })
})

test('重复 id 跳过；目标不是空目录就拒绝', async () => {
  const src = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-src-'))
  const dst = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-dst-'))
  const file = join(src, 'all.jsonl')
  const a = frame('ar_s1_000001', Date.UTC(2026, 0, 1, 9), '同一条')
  await fsp.writeFile(file, [a, a].map((x) => JSON.stringify(x)).join('\n') + '\n')
  const got = await restoreArchive(dst, { sourcePath: file })
  assert.equal(got.written, 1)
  assert.equal(got.duplicates, 1)
  await assert.rejects(() => restoreArchive(dst, { sourcePath: file }), /目标不是空目录/)
  await fsp.rm(src, { recursive: true, force: true })
  await fsp.rm(dst, { recursive: true, force: true })
})

test('目录 + manifest：sha256 对不上就跳过该文件', async () => {
  const src = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-src-'))
  const dst = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-dst-'))
  const file = join(src, 'frames', '2026', '01', '01', 's1.jsonl')
  await fsp.mkdir(join(file, '..'), { recursive: true })
  const a = frame('ar_s1_000001', Date.UTC(2026, 0, 1, 9), '清单里的那条')
  await fsp.writeFile(file, JSON.stringify(a) + '\n')
  const item = { path: 'frames/2026/01/01/s1.jsonl', bytes: fs.statSync(file).size, frames: 1, sha256: createHash('sha256').update(fs.readFileSync(file)).digest('hex') }
  const manifest = join(src, 'manifest.json')
  await fsp.writeFile(manifest, JSON.stringify({ v: 1, items: [item] }))
  const ok = await restoreArchive(dst, { sourcePath: src, manifestPath: manifest })
  assert.equal(ok.written, 1)
  const badDst = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-dst-'))
  await fsp.writeFile(manifest, JSON.stringify({ v: 1, items: [{ ...item, sha256: '0'.repeat(64) }] }))
  const bad = await restoreArchive(badDst, { sourcePath: src, manifestPath: manifest })
  assert.equal(bad.written, 0)
  assert.equal(bad.skipped, 1)
  // 一个都没还原进去时要报失败，不能报“还原好了 0 帧”。
  assert.equal(bad.ok, false)
  assert.match(String(bad.error), /什么都没写/)
  // 清单里用 ../ 指到导出目录外面：文件存在、sha256 也对得上，也不读。
  const outside = join(src, '..', `fish-restore-outside-${process.pid}-${Date.now()}.jsonl`)
  await fsp.writeFile(outside, JSON.stringify(a) + '\n')
  const escapeDst = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-dst-'))
  await fsp.writeFile(manifest, JSON.stringify({ v: 1, items: [{
    path: `../${basename(outside)}`,
    bytes: fs.statSync(outside).size,
    sha256: createHash('sha256').update(fs.readFileSync(outside)).digest('hex'),
  }] }))
  const escaped = await restoreArchive(escapeDst, { sourcePath: src, manifestPath: manifest })
  assert.equal(escaped.written, 0)
  assert.equal(escaped.skipped, 1)
  assert.equal(escaped.ok, false)
  await fsp.rm(outside, { force: true })
  await fsp.rm(src, { recursive: true, force: true })
  await fsp.rm(dst, { recursive: true, force: true })
  await fsp.rm(badDst, { recursive: true, force: true })
  await fsp.rm(escapeDst, { recursive: true, force: true })
})
test('目录里有扁平导出包：只读它，不扫别的 jsonl', async () => {
  const src = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-src-'))
  const dst = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-dst-'))
  const a = frame('ar_s1_000001', Date.UTC(2026, 0, 1, 9), '导出包里的')
  const b = frame('ar_s1_000002', Date.UTC(2026, 0, 1, 10), '别的文件')
  await fsp.writeFile(join(src, 'dsh-fish-archive.jsonl'), JSON.stringify(a) + '\n')
  await fsp.writeFile(join(src, 'unrelated.jsonl'), JSON.stringify(b) + '\n')
  // 导出按钮旁边那份清单记的是分片路径，对不上当前目录；应当忽略，而不是整包判失败。
  await fsp.writeFile(join(src, 'manifest.json'), JSON.stringify({ v: 1, items: [{ path: 'frames/2026/01/01/s1.jsonl', bytes: 1, frames: 1, sha256: '0'.repeat(64) }] }))
  const got = await restoreArchive(dst, { sourcePath: src })
  assert.equal(got.written, 1)
  assert.equal(got.skipped, 0)
  const idx = await loadIndex(dst, { force: true })
  assert.equal(idx.frameCount, 1)
  await fsp.rm(src, { recursive: true, force: true })
  await fsp.rm(dst, { recursive: true, force: true })
})

test('活档案目录和 writer.lock 的边界', async () => {
  const src = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-src-'))
  const file = join(src, 'all.jsonl')
  const a = frame('ar_s1_000001', Date.UTC(2026, 0, 1, 9), '一条')
  await fsp.writeFile(file, JSON.stringify(a) + '\n')
  // 有 events.jsonl 就是活的鱼家，哪怕 archive 还没建也不许写。
  const live = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-live-'))
  await fsp.writeFile(join(live, 'events.jsonl'), '')
  await assert.rejects(() => restoreArchive(live, { sourcePath: file }), /活的会话档案/)
  // 从没写过帧、只有实例管理文件的空房，不能被 writer.lock 挡住。
  const clean = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-clean-'))
  await fsp.mkdir(join(clean, 'archive'), { recursive: true })
  await fsp.writeFile(join(clean, 'archive', 'writer.lock'), '{"pid":1}')
  const got = await restoreArchive(clean, { sourcePath: file })
  assert.equal(got.written, 1)
  await fsp.rm(src, { recursive: true, force: true })
  await fsp.rm(live, { recursive: true, force: true })
  await fsp.rm(clean, { recursive: true, force: true })
})

test('部分文件校验不符：写入好的，但标 partial 不装完整', async () => {
  const src = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-src-'))
  const a = join(src, 'frames', '2026', '01', '01', 's1.jsonl')
  const b = join(src, 'frames', '2026', '01', '02', 's1.jsonl')
  await fsp.mkdir(join(a, '..'), { recursive: true })
  await fsp.mkdir(join(b, '..'), { recursive: true })
  const f1 = frame('ar_s1_000001', Date.UTC(2026, 0, 1, 9), '好的那条')
  const f2 = frame('ar_s1_000002', Date.UTC(2026, 0, 2, 9), '坏的那条')
  await fsp.writeFile(a, JSON.stringify(f1) + '\n')
  await fsp.writeFile(b, JSON.stringify(f2) + '\n')
  const item = (rel, file, sha) => ({ path: rel, bytes: fs.statSync(file).size, frames: 1, sha256: sha || createHash('sha256').update(fs.readFileSync(file)).digest('hex') })
  await fsp.writeFile(join(src, 'manifest.json'), JSON.stringify({ v: 1, items: [
    item('frames/2026/01/01/s1.jsonl', a),
    item('frames/2026/01/02/s1.jsonl', b, '0'.repeat(64)),
  ] }))
  const dst = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-dst-'))
  const got = await restoreArchive(dst, { sourcePath: src })
  assert.equal(got.written, 1)
  assert.equal(got.skipped, 1)
  assert.equal(got.ok, true)
  assert.equal(got.partial, true)
  await fsp.rm(src, { recursive: true, force: true })
  await fsp.rm(dst, { recursive: true, force: true })
})

test('目录里的 manifest 能对上时自动按清单校验', async () => {
  const src = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-src-'))
  const file = join(src, 'frames', '2026', '01', '01', 's1.jsonl')
  await fsp.mkdir(join(file, '..'), { recursive: true })
  const a = frame('ar_s1_000001', Date.UTC(2026, 0, 1, 9), '清单里的那条')
  await fsp.writeFile(file, JSON.stringify(a) + '\n')
  const item = { path: 'frames/2026/01/01/s1.jsonl', bytes: fs.statSync(file).size, frames: 1, sha256: createHash('sha256').update(fs.readFileSync(file)).digest('hex') }
  await fsp.writeFile(join(src, 'manifest.json'), JSON.stringify({ v: 1, items: [item] }))
  const okDst = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-dst-'))
  const ok = await restoreArchive(okDst, { sourcePath: src })
  assert.equal(ok.written, 1)
  await fsp.writeFile(join(src, 'manifest.json'), JSON.stringify({ v: 1, items: [{ ...item, sha256: '0'.repeat(64) }] }))
  const badDst = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-dst-'))
  const bad = await restoreArchive(badDst, { sourcePath: src })
  assert.equal(bad.written, 0)
  assert.equal(bad.skipped, 1)
  await fsp.rm(src, { recursive: true, force: true })
  await fsp.rm(okDst, { recursive: true, force: true })
  await fsp.rm(badDst, { recursive: true, force: true })
})

test('先写临时目录：成功后不留 staging，崩掉的旧 staging 不挡住重试', async () => {
  const src = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-src-'))
  const dst = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-dst-'))
  const file = join(src, 'all.jsonl')
  const a = frame('ar_s1_000001', Date.UTC(2026, 0, 1, 9), '第一条')
  const b = frame('ar_s1_000002', Date.UTC(2026, 0, 2, 10), '第二条')
  await fsp.writeFile(file, [a, b].map((x) => JSON.stringify(x)).join('\n') + '\n')
  // 模拟上次在写包阶段崩了：留下一个临时目录（不在 archive/ 里）。
  const stale = join(dst, '.restore-staging-crashed')
  await fsp.mkdir(join(stale, 'archive', 'frames'), { recursive: true })
  await fsp.writeFile(join(stale, 'archive', 'frames', 'half.jsonl'), '')
  // 新版本崩掉的暂存目录会带归属标记；这里模拟“标记里的进程已经不在了”。
  await fsp.writeFile(join(stale, '.restore-owner.json'), JSON.stringify({ pid: 2147483646, host: os.hostname(), at: 1 }))
  const old = new Date(Date.now() - 2 * 3600 * 1000)
  await fsp.utimes(stale, old, old)
  // 刚建的临时目录属于另一次还没结束的还原，保鲜期内不动它。
  const fresh = join(dst, '.restore-staging-running')
  await fsp.mkdir(fresh)
  // 没有归属标记的同名目录是用户自己的东西，哪怕很旧也不能按前缀删
  // （2026-12-17，审计 G15-08）。
  const unknown = join(dst, '.restore-staging-mine')
  await fsp.mkdir(unknown)
  await fsp.utimes(unknown, old, old)
  // 标记里的进程还活着：可能是慢跑中的另一次还原，不能删。
  const alive = join(dst, '.restore-staging-alive')
  await fsp.mkdir(alive)
  await fsp.writeFile(join(alive, '.restore-owner.json'), JSON.stringify({ pid: process.pid, host: os.hostname(), at: 1 }))
  await fsp.utimes(alive, old, old)
  const got = await restoreArchive(dst, { sourcePath: file })
  assert.equal(got.written, 2)
  const idx = await loadIndex(dst, { force: true })
  assert.equal(idx.frameCount, 2)
  // 过了保鲜期的清掉；刚建的不碰；本次自己的临时目录已随成功删除。
  assert.equal(fs.existsSync(stale), false)
  assert.equal(fs.existsSync(fresh), true)
  assert.equal(fs.existsSync(unknown), true)
  assert.equal(fs.existsSync(alive), true)
  const leftovers = fs.readdirSync(dst).filter((n) => n.startsWith('.restore-staging-') && !['.restore-staging-running', '.restore-staging-mine', '.restore-staging-alive'].includes(n))
  assert.deepEqual(leftovers, [])
  // archive/ 是一次整体换名来的完整结构，两天的帧都在。
  assert.equal(fs.existsSync(join(archivePaths(dst).frames, '2026', '01', '01', 's1.jsonl')), true)
  assert.equal(fs.existsSync(join(archivePaths(dst).frames, '2026', '01', '02', 's1.jsonl')), true)
  await fsp.rm(src, { recursive: true, force: true })
  await fsp.rm(dst, { recursive: true, force: true })
})

test('写到一半失败：目标 archive 不出现，可以原地重试', async () => {
  const src = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-src-'))
  const dst = await fsp.mkdtemp(join(os.tmpdir(), 'fish-restore-dst-'))
  const file = join(src, 'all.jsonl')
  const a = frame('ar_s1_000001', Date.UTC(2026, 0, 1, 9), '第一天')
  const b = frame('ar_s1_000002', Date.UTC(2026, 0, 2, 10), '第二天')
  await fsp.writeFile(file, [a, b].map((x) => JSON.stringify(x)).join('\n') + '\n')
  // 写到第二个帧文件时炸（同一天会并进一个文件，所以用两天逼出两次 writeFile）。
  const real = fsp.writeFile
  let n = 0
  fsp.writeFile = async (...args) => {
    n += 1
    if (n === 2) throw new Error('boom')
    return real.apply(fsp, args)
  }
  try {
    await assert.rejects(() => restoreArchive(dst, { sourcePath: file }), /boom/)
  } finally {
    fsp.writeFile = real
  }
  // 换名之前失败：目标里没有 archive，也没有留下这次自己的临时目录。
  assert.equal(fs.existsSync(archivePaths(dst).dir), false)
  assert.deepEqual(fs.readdirSync(dst).filter((x) => x.startsWith('.restore-staging-')), [])
  // 同一个空目录直接重试，不需要换目录或手删。
  const got = await restoreArchive(dst, { sourcePath: file })
  assert.equal(got.written, 2)
  const idx = await loadIndex(dst, { force: true })
  assert.equal(idx.frameCount, 2)
  await fsp.rm(src, { recursive: true, force: true })
  await fsp.rm(dst, { recursive: true, force: true })
})
