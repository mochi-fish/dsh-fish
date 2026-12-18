/**
 * homes.test.mjs —— 「这次住在哪个家」的记账（0.6.8，房客日志 m01863）
 *
 * 守三件事：
 *   ① 第一次启动只记下位置，不算「换家」（否则每次全新安装都往事件流里灌一条假消息）；
 *   ② 换了 root 才算换家，并且**不会**去动老地方（不迁移、不删除）；
 *   ③ 同一个家换个写法（大小写 / 尾斜杠 / 相对与绝对）不算换家。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'

import { noteRoot, readHomesSync, normRoot, homesFile } from '../lib/homes.js'

async function tmpDir() {
  return mkdtemp(join(tmpdir(), 'fish-homes-'))
}

test('第一次只是记下位置，不算换家', async () => {
  const dir = await tmpDir()
  try {
    const file = join(dir, 'homes.json')
    const r = await noteRoot(join(dir, 'a'), { file })
    assert.equal(r.changed, false, '没有上一次，谈不上换家')
    assert.equal(r.from, '')
    const back = readHomesSync(file)
    assert.equal(back.lastRoot, join(dir, 'a'))
    assert.equal(back.homes.length, 1)
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('换了 root 就记一次换家，老位置留在清单里', async () => {
  const dir = await tmpDir()
  try {
    const file = join(dir, 'homes.json')
    const a = join(dir, 'C家')
    const b = join(dir, 'D家')
    await noteRoot(a, { file })
    const r = await noteRoot(b, { file })
    assert.equal(r.changed, true)
    assert.equal(normRoot(r.from), normRoot(a))
    assert.equal(normRoot(r.to), normRoot(b))

    const back = readHomesSync(file)
    assert.equal(back.lastRoot, b)
    assert.equal(back.homes.length, 2, '老家的记录不能被抹掉')
    assert.deepEqual(back.homes.map((h) => normRoot(h.root)).sort(), [normRoot(a), normRoot(b)].sort())

    // 不迁移：老目录原样还在
    await assert.doesNotReject(readFile(file, 'utf8'))
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('平台语义显式参数化：Windows 折叠大小写、POSIX 保留，尾斜杠都不算换家', async () => {
  const dir = await tmpDir()
  try {
    const a = join(dir, 'Home')
    const winFile = join(dir, 'homes-win.json')
    await noteRoot(a, { file: winFile, platform: 'win32' })
    assert.equal((await noteRoot(a + '\\', { file: winFile, platform: 'win32' })).changed, false)
    assert.equal((await noteRoot(a.toUpperCase(), { file: winFile, platform: 'win32' })).changed, false,
      'Windows 路径大小写不敏感')
    assert.equal(readHomesSync(winFile).homes.length, 1, 'Windows 上大小写不同仍是同一个家')

    const posixFile = join(dir, 'homes-posix.json')
    await noteRoot(a, { file: posixFile, platform: 'linux' })
    assert.equal((await noteRoot(a + '\\', { file: posixFile, platform: 'linux' })).changed, false)
    assert.equal((await noteRoot(a.toUpperCase(), { file: posixFile, platform: 'linux' })).changed, true,
      'POSIX 路径大小写敏感')
    assert.equal(readHomesSync(posixFile).homes.length, 2, 'POSIX 上大小写不同是两间屋')

    assert.equal(normRoot(a, { platform: 'win32' }), normRoot(a.toUpperCase(), { platform: 'win32' }))
    assert.notEqual(normRoot(a, { platform: 'linux' }), normRoot(a.toUpperCase(), { platform: 'linux' }))
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('记录文件坏了也不炸，当成没有记录', async () => {
  const dir = await tmpDir()
  try {
    const file = join(dir, 'homes.json')
    await rm(file, { force: true })
    const back = readHomesSync(file)
    assert.equal(back.lastRoot, '')
    assert.deepEqual(back.homes, [])
    const r = await noteRoot(join(dir, 'x'), { file })
    assert.equal(r.ok, true)
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
})

test('homesFile 默认在数据目录之外（可被 env 覆盖）', () => {
  const old = process.env.DSH_FISH_HOMES
  try {
    delete process.env.DSH_FISH_HOMES
    assert.ok(!homesFile().includes('.dsh-fish' + sep), '不能落在数据目录里')
    process.env.DSH_FISH_HOMES = join(tmpdir(), 'x.json')
    assert.equal(homesFile(), join(tmpdir(), 'x.json'))
  } finally {
    if (old === undefined) delete process.env.DSH_FISH_HOMES
    else process.env.DSH_FISH_HOMES = old
  }
})

test('临时目录里的家不写进真实家谱（2026-10-29：全量测试灌了 20 个 fish-boot-*）', async () => {
  // 事故：test/boot.test.mjs 用 mkdtemp 造 root 再 apply()，apply 里的 noteRoot 写的是
  // 默认账本 → 之后每次真启动都把最后一条临时家当「上次的家」，记假「家换了」。
  const old = process.env.DSH_FISH_HOMES
  try {
    delete process.env.DSH_FISH_HOMES
    const dir = await mkdtemp(join(tmpdir(), 'fish-scratch-'))
    try {
      const r = await noteRoot(join(dir, 'home'))
      assert.equal(r.ok, true)
      assert.equal(r.skipped, 'temp', '临时家应当被跳过，不写默认账本')
      assert.equal(r.changed, false)
    } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
  } finally {
    if (old === undefined) delete process.env.DSH_FISH_HOMES
    else process.env.DSH_FISH_HOMES = old
  }
})
