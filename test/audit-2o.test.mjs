/**
 * audit-2o.test.mjs —— 2026-12-18 审计批次 2O 的回归
 *
 * G30-02：所有同步改名落盘点统一走带 EPERM/EBUSY 退避重试的 retryRenameSync，
 * 不允许再出现裸 renameSync 调用；这里做静态扫描 + 模拟一次短暂占用。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { retryRenameSync } from '../lib/rename.js'

const SITES = [
  'avatar.js', 'backup.js', 'bridgeclaim.js', 'derivecache.js', 'keepsake.js',
  'log.js', 'notice.js', 'readme.js', 'reset-pending.js', 'schedules.js', 'unclaimed.js',
]

test('G30-02 静态：11 处落盘点都改走 retryRenameSync，不再裸调 renameSync', () => {
  for (const name of SITES) {
    const src = readFileSync(new URL(`../lib/${name}`, import.meta.url), 'utf8')
    assert.match(src, /retryRenameSync/, `${name} 没接共享改名重试`)
    assert.doesNotMatch(src, /(?<![\w.])renameSync\s*\(/, `${name} 还留着裸 renameSync`)
  }
})

test('G30-02 行为：EPERM 短暂占用自动重试，第三次成功；非重试错误立即抛', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fish-audit-2o-'))
  const src = join(dir, 'a.tmp')
  const dst = join(dir, 'a.json')
  fs.writeFileSync(src, '{"ok":true}\n')
  const realRename = fs.renameSync.bind(fs)
  let calls = 0
  const m = t.mock.method(fs, 'renameSync', (from, to) => {
    calls += 1
    if (calls <= 2) {
      const err = new Error('resource busy')
      err.code = 'EBUSY'
      throw err
    }
    return realRename(from, to)
  })
  try {
    retryRenameSync(src, dst, [0, 1, 1])
    assert.equal(calls, 3, '前两次 EBUSY 后应重试到成功')
    assert.equal(readFileSync(dst, 'utf8'), '{"ok":true}\n')
    m.mock.restore()
    let noRetry = 0
    const m2 = t.mock.method(fs, 'renameSync', () => {
      noRetry += 1
      const err = new Error('not found')
      err.code = 'ENOENT'
      throw err
    })
    try {
      assert.throws(() => retryRenameSync(src, dst, [0, 1, 1]), /not found/)
      assert.equal(noRetry, 1, '不是暂时占用就立刻抛，不该白等')
    } finally {
      m2.mock.restore()
    }
  } finally {
    m.mock.restore()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  }
})
