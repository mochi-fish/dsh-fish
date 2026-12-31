/**
 * 档案索引留在内存里用：没变就不重读，变了一定认得出来。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { appendFile, copyFile, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  appendFrame, archiveLockPath, archivePaths, archiveUsage, clearArchive, listFrameFiles, loadIndex, readArchiveMetrics,
  readIndexReadOnly, rebuildIndex, roomTable, searchFrames,
} from '../lib/archive.js'
import { withFileLock } from '../lib/tenant.js'

const START = new Date(2026, 4, 2, 9).getTime()

async function homeOf(t) {
  const root = await mkdtemp(join(tmpdir(), 'fish-held-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await writeFile(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, includeGroup: false, provider: 'native' } }))
  return root
}

let clock = 0
const say = (root, sessionId, text, more = {}) => appendFrame(root, { sessionId, scene: 'private', ts: START + (clock += 1) * 60_000, text, ...more })

const idsIn = (index) => index.entries.map((e) => e.id).sort()

/** 盘上的原文里到底有哪几条。 */
async function idsOnDisk(root) {
  const all = await Promise.all(listFrameFiles(root).map((f) => readFile(f, 'utf8')))
  return all.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l).id).sort()
}

test('记新的一轮、看用量、列房间、翻原文，都不再把整份索引重读一遍', async (t) => {
  const root = await homeOf(t)
  for (let i = 0; i < 5; i++) await say(root, 'room-old', `旧话 ${i}`)
  await rebuildIndex(root)
  const { index } = archivePaths(root)
  const read = t.mock.method(fs.promises, 'readFile')
  for (let i = 0; i < 4; i++) {
    assert.equal((await say(root, 'room-new', `新话 ${i}`)).length, 1)
    assert.equal((await archiveUsage(root)).frames, 6 + i)
    assert.equal((await roomTable(root)).find((r) => r.sessionId === 'room-new').frames, i + 1)
    assert.equal((await searchFrames(root, { query: '新话' })).total, i + 1)
  }
  const whole = read.mock.calls.filter((c) => c.arguments[0] === index)
  assert.equal(whole.length, 0, '刚重建过，手上就是全的')
})

test('只有索引里记得它是群聊的房间，照样拦得住', async (t) => {
  const root = await homeOf(t)
  await say(root, 'desk-1', '书房里的一句')
  await writeFile(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, includeGroup: true, provider: 'native' } }))
  assert.equal((await say(root, 'session-crowd', '群里的一句', { scene: 'group' })).length, 1)
  await writeFile(join(root, 'config.json'), JSON.stringify({ archive: { enabled: true, includeGroup: false, provider: 'native' } }))
  const why = []
  const tryAgain = () => say(root, 'crowd', '同一间房，这次没说是群', { onSkip: (r) => why.push(r) })
  assert.deepEqual(await tryAgain(), [], '还没压实')
  await rebuildIndex(root)
  assert.deepEqual(await tryAgain(), [], '压实以后')
  assert.deepEqual(why, ['group-off', 'group-off'])
  assert.equal((await say(root, 'desk-1', '别的房照记')).length, 1)
})

test('别处重建过、删过、换回过旧的一份，拿到的都和盘上的原文一致', async (t) => {
  const root = await homeOf(t)
  const { index, pending } = archivePaths(root)
  const old = join(root, 'index.old.json')
  const agree = async (when) => {
    const want = await idsOnDisk(root)
    assert.deepEqual(idsIn(await loadIndex(root)), want, when)
    assert.deepEqual(idsIn(await loadIndex(root, { force: true })), want, `${when}，再从头读一遍`)
    assert.deepEqual(idsIn(await readIndexReadOnly(root)), want, `${when}，只看不写`)
  }
  for (let i = 0; i < 3; i++) await say(root, 'a', `第 ${i} 句`)
  await agree('头一次')
  await copyFile(index, old)
  await say(root, 'a', '又一句')
  await say(root, 'b', '另一间')
  await agree('多了两轮')

  // 别的进程压实了一次：文件换了，手上那份作废
  const whole = JSON.parse(await readFile(index, 'utf8'))
  whole.entries.push(...(await readFile(pending, 'utf8')).trim().split('\n').map((l) => JSON.parse(l)))
  await writeFile(`${index}.other`, JSON.stringify(whole))
  await fs.promises.rename(`${index}.other`, index)
  await rm(pending)
  await agree('别的进程压实过')
  assert.equal((await readArchiveMetrics(root)).counts.rebuild, 1, '认得出来，不用自己再建一遍')

  await copyFile(old, index)
  await agree('换回了旧的一份')
  await say(root, 'a', '再一句')
  await appendFile(pending, '{"id":"ar_a_0000')
  await agree('末尾有半行')
  await say(root, 'a', '半行后面接着写')
  await agree('半行后面又写了一轮')
  await rm(index)
  await agree('索引没了')
  await writeFile(index, '{坏的')
  await agree('索引坏了')
  await clearArchive(root)
  assert.deepEqual(idsIn(await loadIndex(root)), [])
  await say(root, 'a', '清空以后的头一句')
  await agree('清空以后')
})

test('新写的那几轮被原地换过（同步盘、手改），或者有一次没读成：下一眼就对', async (t) => {
  const root = await homeOf(t)
  const { pending } = archivePaths(root)
  await say(root, 'a', '头一句')
  await rebuildIndex(root)
  for (let i = 0; i < 3; i++) await say(root, 'a', `第 ${i} 句`)
  const rows = (await readFile(pending, 'utf8')).trim().split('\n')
  const seen = async () => (await readIndexReadOnly(root)).entries.slice(1).map((e) => e.id)
  const want = (...at) => at.map((i) => JSON.parse(rows[i]).id)
  await writeFile(pending, `${rows[0]}\n`)
  assert.deepEqual(await seen(), want(0))

  // writeFile 是原地改写：文件编号没变，还比上次看见的长
  const { ino } = await stat(pending)
  await writeFile(pending, `${rows[1]}\n${rows[2]}\n`)
  assert.equal((await stat(pending)).ino, ino, '前提：还是同一个文件')
  assert.deepEqual(await seen(), want(1, 2))
  await writeFile(pending, `${rows[1]}\n`)
  assert.deepEqual(await seen(), want(1), '变短了')

  await appendFile(pending, `${rows[2]}\n`)
  const open = t.mock.method(fs.promises, 'open')
  open.mock.mockImplementationOnce(async () => { throw Object.assign(new Error('文件开得太多'), { code: 'EMFILE' }) })
  await seen()
  assert.equal(open.mock.callCount(), 1, '前提：真有一次没打开')
  assert.deepEqual(await seen(), want(1, 2), '一次没读成，不能记成「没有新的」')
})

test('正好看在一轮写到一半的时候：等它写完，不整份重建', async (t) => {
  const root = await homeOf(t)
  for (let i = 0; i < 3; i++) await say(root, 'a', `第 ${i} 句`)
  await loadIndex(root)
  const paths = archivePaths(root)
  const { ino } = await stat(paths.index)
  let looking = null
  await withFileLock(archiveLockPath(root), async () => {
    const state = JSON.parse(await readFile(paths.state, 'utf8'))
    const [file] = listFrameFiles(root)
    const last = JSON.parse((await readFile(file, 'utf8')).trim().split('\n').at(-1))
    const next = { ...last, id: 'ar_a_000004', seq: 4 }
    await appendFile(file, `${JSON.stringify(next)}\n`)
    await writeFile(paths.state, JSON.stringify({ ...state, frames: 4, seq: { a: 4 } }))
    // 等到它真的来敲锁，再把这一轮的最后一步写完。
    const open = fs.promises.open
    const waiting = new Promise((resolve) => {
      t.mock.method(fs.promises, 'open', (path, ...args) => {
        if (path === archiveLockPath(root)) resolve(true)
        return open(path, ...args)
      })
    })
    looking = loadIndex(root)
    assert.equal(await Promise.race([waiting, looking]), true, '读索引应等这一轮写完')
    await appendFile(paths.pending, `${JSON.stringify({ ...next, file })}\n`)
  })
  assert.equal((await looking).entries.length, 4)
  assert.equal((await stat(paths.index)).ino, ino)
})

test('家搬了地方、旧地方也没了：以前聊的照样翻得到', async (t) => {
  const old = await homeOf(t)
  await say(old, 'room-old', '潜水证考试改到周五')
  await rebuildIndex(old)
  await say(old, 'room-old', '潜水证的照片要重拍')
  const root = `${old}-moved`
  t.after(() => rm(root, { recursive: true, force: true }))
  await rename(old, root)
  const found = async () => (await searchFrames(root, { query: '潜水证' })).rows.map((r) => r.text)
  const want = ['潜水证的照片要重拍', '潜水证考试改到周五']
  assert.deepEqual((await found()).sort(), want.sort(), '压实过的、还没压实的都要在')

  // 别的系统上写的备份：路径用反斜杠
  const { index } = archivePaths(root)
  const kept = JSON.parse(await readFile(index, 'utf8'))
  for (const e of kept.entries) e.file = `X:\\fish\\archive\\frames\\${e.file.split(/[\\/]/).slice(-4).join('\\')}`
  await writeFile(index, JSON.stringify(kept))
  assert.deepEqual((await found()).sort(), want, '换过系统')
})
