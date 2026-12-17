// 批次 2B 回归：档案导入/索引/房间/来源选择与记忆图模板（2026-12-17，审计 G14-06~09、G15-03~04）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import zlib from 'node:zlib'
import { join } from 'node:path'
import {
  appendFrame,
  archivePaths,
  releaseArchiveWriter,
  rebuildIndex,
  resolveRoomName,
  roomTable,
  searchFrames,
  setRoomName,
} from '../lib/archive.js'
import { importSession } from '../lib/archive-import.js'
import { renderMemoryMapHtml } from '../lib/memorymap.js'

const zstdCompressSync = typeof zlib.zstdCompressSync === 'function' ? zlib.zstdCompressSync : null
const ZSTD_SKIP = zstdCompressSync ? false : '这个 Node 运行时没有 zstd（Node 22+ 才有）'

async function tmpRoot(t) {
  const root = await fsp.mkdtemp(join(os.tmpdir(), 'fish-audit-2b-'))
  t.after(() => fsp.rm(root, { recursive: true, force: true }))
  return root
}

function sessionRaw(text) {
  return [
    { type: 'turn/start', time: 1764810000000 },
    {
      type: 'user/message',
      time: 1764810000001,
      data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text }] } },
    },
    { type: 'assistant/message', time: 1764810000002, data: { message: { content: [{ type: 'text', text: '听见了。' }] } } },
    { type: 'turn/end', time: 1764810000003, seq: 11 },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n'
}

test('G14-06 预检不建 archive 目录、不写索引/writer 锁', { skip: ZSTD_SKIP }, async (t) => {
  const root = await tmpRoot(t)
  await fsp.writeFile(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, provider: 'native' } }), 'utf8')
  const file = join(root, 'current.zstd')
  await fsp.writeFile(file, zstdCompressSync(Buffer.from(sessionRaw('预检这一句。'))))
  const before = fs.readdirSync(root, { recursive: true }).sort()
  const dry = await importSession(root, 's-dry', { file, dryRun: true })
  assert.equal(dry.ok, true)
  assert.equal(dry.pending, 1)
  assert.deepEqual(fs.readdirSync(root, { recursive: true }).sort(), before)
  assert.equal(fs.existsSync(join(root, 'archive')), false)
})

test('G14-07 rebuildIndex 失败时返回显式失败并保留旧索引', async (t) => {
  const root = await tmpRoot(t)
  await fsp.writeFile(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, provider: 'native' } }), 'utf8')
  releaseArchiveWriter(root)
  await appendFrame(root, { sessionId: 's-lock', ts: 1764810000000, text: '旧索引还在。' })
  await searchFrames(root, { query: '旧索引' })
  releaseArchiveWriter(root)
  const lock = join(root, 'archive', 'writer.lock')
  t.after(() => {
    try { fs.rmSync(lock, { force: true }) } catch { /* 已清掉 */ }
    releaseArchiveWriter(root)
  })
  fs.mkdirSync(join(root, 'archive'), { recursive: true })
  // 用一个活着的“另一个进程”占住 writer 锁（父进程）。
  fs.writeFileSync(lock, JSON.stringify({ pid: process.ppid, host: os.hostname(), role: 'other', startedAt: 1 }), 'utf8')
  const oldIndex = await fsp.readFile(archivePaths(root).index, 'utf8')
  const res = await rebuildIndex(root)
  assert.equal(res.ok, false)
  assert.equal(res.rebuilt, false)
  assert.equal(res.locked, true)
  assert.match(res.error, /写入锁|另一个实例|没有重建/)
  assert.equal(await fsp.readFile(archivePaths(root).index, 'utf8'), oldIndex)
})

test('G14-08 非 zstd 不支持格式明确报错，混合坏帧报 partial 且保留好帧', { skip: ZSTD_SKIP }, async (t) => {
  const root = await tmpRoot(t)
  await fsp.writeFile(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, provider: 'native' } }), 'utf8')
  const plain = join(root, 'plain.jsonl')
  await fsp.writeFile(plain, sessionRaw('明文。'), 'utf8')
  const bad = await importSession(root, 's-plain', { file: plain })
  assert.equal(bad.ok, false)
  assert.match(bad.error, /不是 v4 zstd 格式/)
  assert.equal(fs.existsSync(join(root, 'archive')), false)

  const partialFile = join(root, 'partial.zstd')
  const good = zstdCompressSync(Buffer.from(sessionRaw('好帧这一句。')))
  const truncatedBadFrame = Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x01, 0x02])
  await fsp.writeFile(partialFile, Buffer.concat([good, truncatedBadFrame]))
  const partial = await importSession(root, 's-partial', { file: partialFile })
  assert.equal(partial.ok, false)
  assert.equal(partial.partial, true)
  assert.equal(partial.failedFrames, 1)
  assert.equal(partial.imported, 1)
  assert.match(partial.error, /1 个损坏的 zstd 帧/)
  const hit = await searchFrames(root, { query: '好帧这一句' })
  assert.equal(hit.rows.length, 1)
  // 预检遇到同一份坏帧文件，也要报 partial 而不是假装全绿。
  const preview = await importSession(root, 's-partial', { file: partialFile, dryRun: true })
  assert.equal(preview.ok, false)
  assert.equal(preview.partial, true)
  assert.equal(preview.failedFrames, 1)
})

test('G14-09 session- 前缀变体在房间表/选房/标签里合成一间', async (t) => {
  const root = await tmpRoot(t)
  await fsp.writeFile(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, provider: 'native' } }), 'utf8')
  const a = await appendFrame(root, { sessionId: 'session-dupkey', ts: 1764810000000, scene: 'desk', text: '书房里的第一句。' })
  const b = await appendFrame(root, { sessionId: 'dupkey', ts: 1764810000060, scene: 'desk', text: '书房里的第二句。' })
  assert.equal(a.length, 1)
  assert.equal(b.length, 1)
  await setRoomName(root, 'session-dupkey', '自定义群名')
  const rows = await roomTable(root)
  const same = rows.filter((r) => r.sessionId === 'session-dupkey' || r.sessionId === 'dupkey')
  assert.equal(same.length, 1)
  assert.equal(same[0].frames, 2)
  assert.equal(same[0].name, '自定义群名')
  assert.equal(same[0].sessionId, 'session-dupkey')
  const picked = await resolveRoomName(root, 'dupkey')
  assert.equal(picked.ok, true)
  assert.equal(picked.room.name, '自定义群名')
  const hit = await searchFrames(root, { query: '书房里的', limit: 10 })
  assert.equal(hit.rows.length, 2)
  assert.equal(hit.roomLabels['session-dupkey'], '自定义群名')
  assert.equal(hit.roomLabels['dupkey'], '自定义群名')
})

test('G15-03 记忆图内联数据里的 $ 替换序列原样保留', async (t) => {
  const root = await tmpRoot(t)
  const special = "钱 $& 还有 $$ 与 $' 和 $` 结尾"
  await fsp.writeFile(
    join(root, 'events.jsonl'),
    JSON.stringify({ id: 'e-special', v: 1, type: 'utterance', ts: '2026-12-17T00:00:00.000Z', text: special }) + '\n',
    'utf8',
  )
  const html = await renderMemoryMapHtml(root)
  // scriptJson 会把 & 写成 \u0026；这里盯的是 $$、$'、$` 没被 String.replace 展开。
  assert.ok(html.includes("钱 $\\u0026 还有 $$ 与 $' 和 $` 结尾"))
  assert.ok(html.includes('window.__VIEW__='))
})
