// 档案 Provider / 旧会话导入的边界测试。
// 为什么单独测：导入会一次写很多轮，且 provider 选错会写第二份原文；
// 这里不碰真实 ~/.dsh/sessions，只用临时 root 和明确 provider。
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import * as zlibMod from 'node:zlib'

// zstd 只有 Node 22.15+ 才有；CI 的 Node 20 跑不了这几条，按运行时跳过而不是让整份文件语法失败。
const zstdCompressSync = typeof zlibMod.zstdCompressSync === 'function' ? zlibMod.zstdCompressSync : null
const ZSTD_SKIP = zstdCompressSync ? false : '这个 Node 运行时没有 zstd（Node 22.15+ 才有）'
import {
  PROVIDER_NATIVE,
  PROVIDER_TRILLION,
  clearArchiveProviderCache,
  resolveArchiveProvider,
  archiveProviderInfo,
} from '../lib/archive-provider.js'
import { importSession, importSessions, startImportJob, getImportJob, cancelImportJob, listImportCandidates, importClosedRoom } from '../lib/archive-import.js'
import { appendFrame, archiveLockPath, listFrameFiles, readBatches, roomTable, searchFrames } from '../lib/archive.js'
import { repairArchive } from '../lib/archive-repair.js'
import { hasSayTask, unwrapSayTask } from '../lib/archive-say-task.js'
import { loadConfig } from '../lib/settings.js'
import { withFileLock } from '../lib/tenant.js'
import { runChecks } from '../lib/selfcheck.js'

const execFileAsync = promisify(execFile)
const CLI = fileURLToPath(new URL('../scripts/archive-import.mjs', import.meta.url))

async function tempRoot() {
  return fsp.mkdtemp(join(os.tmpdir(), 'fish-archive-import-'))
}

async function writeConfig(root, patch) {
  await fsp.writeFile(join(root, 'config.json'), JSON.stringify(patch), 'utf8')
}

test('provider：native 明确可用；trillion 只读，没找到代理时说明原因', async () => {
  const root = await tempRoot()
  try {
    clearArchiveProviderCache()
    const native = await resolveArchiveProvider(root, { archive: { provider: PROVIDER_NATIVE } })
    assert.equal(native.id, PROVIDER_NATIVE)
    assert.equal(native.available, true)

    const trillion = await resolveArchiveProvider(root, { archive: { provider: PROVIDER_TRILLION } })
    assert.equal(trillion.id, PROVIDER_TRILLION)
    // 测试机可能真的装着 trillion；这里只断言“不会退回 native”，
    // 可用时必须是只读账本，不可用时必须说清是代理状态没找到。
    assert.match(trillion.reason, /trillion|代理/)
    if (trillion.available) assert.match(trillion.reason, /只读|账本/)
    else assert.match(trillion.reason, /没找到|代理/)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

async function holdArchiveLock(root, fn) {
  let release
  const held = new Promise((resolve) => { release = resolve })
  let acquired
  const ready = new Promise((resolve) => { acquired = resolve })
  const running = withFileLock(archiveLockPath(root), async () => {
    acquired()
    await held
  }, { timeout: 1000, ttl: 5000 })
  await ready
  try {
    return await fn()
  } finally {
    release()
    await running
  }
}

test('档案锁被占时 importSession 停在这一轮，不把锁超时当成功，释放后可重试', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const file = join(root, 'two-turns.zstd')
    const raw = [
      { type: 'turn/start', time: 1764700000000 },
      {
        type: 'user/message',
        time: 1764700000001,
        data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: '第一句。' }] } },
      },
      { type: 'turn/end', time: 1764700000002, seq: 7 },
      { type: 'turn/start', time: 1764700001000 },
      {
        type: 'user/message',
        time: 1764700001001,
        data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: '第二句。' }] } },
      },
      { type: 'turn/end', time: 1764700001002, seq: 8 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    const progress = []
    await holdArchiveLock(root, async () => {
      const blocked = await importSession(root, 'sess-locked', {
        file,
        lockTimeout: 40,
        onProgress: (p) => { if (p.phase === 'turn') progress.push(p) },
      })
      assert.equal(blocked.ok, false)
      assert.equal(blocked.locked, true)
      assert.equal(blocked.imported, 0)
      assert.match(String(blocked.error), /锁|稍后重试/)
      assert.equal(progress.length, 0)
    })
    const retried = await importSession(root, 'sess-locked', { file })
    assert.equal(retried.ok, true)
    assert.equal(retried.imported, 2)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('档案锁被占时 repairArchive apply 不改盘并报锁，释放后可正常修', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const wrapped = ['## 这次', '', '## 他跟你说话了', '', '该保留的正文。', '', '先把话回给他。'].join('\n')
    await appendFrame(root, { sessionId: 'sess-repair-lock', ts: 1764700000000, text: wrapped, source: 'import' })
    const frames = await listFrameFiles(root)
    const before = await fsp.readFile(frames[0], 'utf8')
    await holdArchiveLock(root, async () => {
      const blocked = await repairArchive(root, { dryRun: false, unwrap: true, scene: 'desk', source: 'import', lockTimeout: 40 })
      assert.equal(blocked.ok, false)
      assert.equal(blocked.locked, true)
      assert.match(String(blocked.error), /占用|稍后/)
      assert.equal(await fsp.readFile(frames[0], 'utf8'), before)
    })
    const applied = await repairArchive(root, { dryRun: false, unwrap: true, scene: 'desk', source: 'import' })
    assert.equal(applied.ok, true)
    assert.equal(applied.changed, 1)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('provider：有 proxy-origin、没 history-token 时提示历史入口没开', async () => {
  const root = await tempRoot()
  const home = await tempRoot()
  const oldHome = process.env.TRILLION_HOME
  const oldXdg = process.env.XDG_STATE_HOME
  try {
    await fsp.mkdir(join(home, 'state'), { recursive: true })
    await fsp.writeFile(join(home, 'state', 'proxy-origin'), JSON.stringify({ origin: 'http://127.0.0.1:18888' }))
    process.env.TRILLION_HOME = home
    process.env.XDG_STATE_HOME = join(home, 'xdg-empty')
    clearArchiveProviderCache()
    const p = await resolveArchiveProvider(root, { archive: { provider: PROVIDER_TRILLION } })
    assert.equal(p.id, PROVIDER_TRILLION)
    assert.equal(p.available, false)
    assert.match(p.reason, /history-token|历史入口/)
  } finally {
    if (oldHome === undefined) delete process.env.TRILLION_HOME
    else process.env.TRILLION_HOME = oldHome
    if (oldXdg === undefined) delete process.env.XDG_STATE_HOME
    else process.env.XDG_STATE_HOME = oldXdg
    clearArchiveProviderCache()
    await fsp.rm(root, { recursive: true, force: true })
    await fsp.rm(home, { recursive: true, force: true })
  }
})

test('provider：auto 在没有 trillion 的环境里回 native', async () => {
  const root = await tempRoot()
  try {
    clearArchiveProviderCache()
    const p = await resolveArchiveProvider(root, { archive: { provider: 'auto' } })
    assert.equal(p.id, PROVIDER_NATIVE)
  } finally {
    clearArchiveProviderCache()
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('providerInfo 返回 id/label/available/reason 与选择状态', async () => {
  const root = await tempRoot()
  try {
    const info = await archiveProviderInfo(root, { archive: { provider: PROVIDER_NATIVE } })
    assert.deepEqual(Object.keys(info).sort(), ['available', 'choice', 'duplicate', 'id', 'label', 'mode', 'needsChoice', 'reason'])
    assert.equal(info.id, PROVIDER_NATIVE)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('旧会话导入只按能配对的回执记结果，工具正常返回不等于作品保存成功', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: PROVIDER_NATIVE } })
    const file = join(root, 'actions.zstd')
    const call = (callId, action = 'save') => ({ type: 'tool/call', data: { callId, name: 'her_make', arguments: JSON.stringify({ action }) } })
    const events = [
      { type: 'turn/start' },
      { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '木雕收在哪里' }] } } },
      call('a'), call('b'), call('c'), call('list', 'list'),
      { type: 'tool/result', data: { message: { toolCallId: 'b', isError: true } } },
      { type: 'tool/result', data: { message: { toolCallId: 'a', isError: false } } },
      { type: 'turn/end', seq: 8 },
    ]
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(events.map(e => JSON.stringify(e)).join('\n') + '\n')))
    const imported = await importSession(root, 'sess-actions', { file })
    assert.equal(imported.imported, 1)
    const found = await searchFrames(root, { query: '木雕' })
    assert.deepEqual(found.rows[0].tools.map(t => t.ok), [null, false, null])
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('导入保留旧会话里的 scene/speaker/identity', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: PROVIDER_NATIVE, includeGroup: true } })
    const file = join(root, 'one.zstd')
    const raw = [
      { type: 'turn/start', time: 1764700000000 },
      {
        type: 'user/message',
        time: 1764700000001,
        data: {
          message: {
            source: { kind: 'user', scene: 'group', speakerName: '小月' },
            content: [{ type: 'text', text: '熬夜没什么，我天天三点睡。' }],
          },
        },
      },
      {
        type: 'assistant/message',
        time: 1764700000002,
        data: { message: { content: [{ type: 'text', text: '嗯，知道了。' }] } },
      },
      { type: 'turn/end', time: 1764700000003, seq: 7 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    const one = await importSession(root, 'sess-source', { file })
    assert.equal(one.ok, true)
    assert.equal(one.imported, 1)
    const found = await searchFrames(root, { query: '熬夜' })
    const row = found.rows[0]
    assert.equal(row.scene, 'group')
    assert.equal(row.turns[0].speaker, '小月')
    assert.equal(row.turns[0].identity, 'other')
    assert.equal(row.turns[1].role, 'her')
    assert.equal(row.originSeq, 7)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('CLI 导入写批次记录，设置页能看到导过谁、失败为什么', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: PROVIDER_NATIVE } })
    const file = join(root, 'cli.zstd')
    const raw = [
      { type: 'turn/start', time: 1764700000000 },
      {
        type: 'user/message',
        time: 1764700000001,
        data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: '今天翻到一张旧照片。' }] } },
      },
      { type: 'turn/end', time: 1764700000003, seq: 9 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI, '--root', root, '--session', 'sess-cli', '--file', file, '--scene', 'desk'])
    const rows = JSON.parse(stdout)
    assert.equal(rows[0].ok, true)
    assert.equal(rows[0].imported, 1)
    const batches = Object.values(await readBatches(root))
    assert.equal(batches.length, 1)
    assert.equal(batches[0].via, 'cli')
    assert.equal(batches[0].status, 'done')
    assert.equal(batches[0].sessions[0].sessionId, 'sess-cli')
    assert.equal(batches[0].imported, 1)
    assert.match(stderr, /批次：ibc_/)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('CLI --dry-run=false 真的写盘，不再被布尔开关当成预检', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: PROVIDER_NATIVE } })
    const file = join(root, 'cli-false.zstd')
    const raw = [
      { type: 'turn/start', time: 1764701000000 },
      {
        type: 'user/message',
        time: 1764701000001,
        data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: '预检关掉也要写。' }] } },
      },
      { type: 'turn/end', time: 1764701000002, seq: 10 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    const { stdout } = await execFileAsync(process.execPath, [CLI, '--root', root, '--session', 'sess-cli-false', '--file', file, '--scene', 'desk', '--dry-run=false'])
    const rows = JSON.parse(stdout)
    assert.equal(rows[0].ok, true)
    assert.equal(rows[0].imported, 1)
    const found = await searchFrames(root, { query: '预检关掉也要写' })
    assert.equal(found.rows.length, 1)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('导入可按批指定来源，不把整批都当成主人', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: PROVIDER_NATIVE } })
    const file = join(root, 'batch.zstd')
    const raw = [
      { type: 'turn/start', time: 1764700000000 },
      {
        type: 'user/message',
        time: 1764700000001,
        data: {
          message: {
            source: { kind: 'user', scene: 'desk', clientTimeZone: 'Asia/Shanghai' },
            content: [{ type: 'text', text: '这是一段转述。' }],
          },
        },
      },
      { type: 'turn/end', time: 1764700000002 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    const one = await importSession(root, 'sess-batch', { file, scene: 'external' })
    assert.equal(one.ok, true)
    const found = await searchFrames(root, { query: '转述' })
    const row = found.rows[0]
    assert.equal(row.scene, 'external')
    // 帧级 identity 也要跟场次一致，否则 identity=other 的检索查不到这帧。
    assert.equal(row.identity, 'other')
    assert.equal(row.turns[0].role, 'other')
    assert.equal(row.turns[0].identity, 'other')
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('截断的 zstd 会话报失败，不伪装成导入 0 条成功', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const file = join(root, 'broken.zstd')
    await fsp.writeFile(file, Buffer.concat([Buffer.from([0x28, 0xb5, 0x2f, 0xfd]), Buffer.from('not a frame')]))
    const r = await importSession(root, 'sess-broken', { file })
    assert.equal(r.ok, false)
    assert.match(r.error, /读不出来/)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('导入来源只认预设值，乱填不启动任务', async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: PROVIDER_NATIVE } })
    const r = await startImportJob(root, ['sess-any'], { scene: '随便' })
    assert.equal(r.ok, false)
    assert.match(r.error, /不认识的来源/)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('档案没开时导入直接拒绝，不读会话文件', async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: false } })
    const r = await importSessions(root, ['s-nope'])
    assert.equal(r.ok, false)
    assert.match(r.error, /档案没开/)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('档案开了但找不到会话文件时逐个返回失败，不抛出', async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const r = await importSessions(root, ['s-nope'])
    assert.equal(r.ok, true)
    assert.equal(r.results.length, 1)
    assert.equal(r.results[0].ok, false)
    assert.match(r.results[0].error, /找不到/)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('后台导入：先返回 job，可取消，已写的保留', async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const started = await startImportJob(root, ['s1'], {
      run: async (_root, _ids, opts) => {
        opts.onProgress({ phase: 'session-start', index: 0, total: 1, sessionId: 's1' })
        opts.onProgress({ phase: 'turn', index: 0, total: 1, sessionId: 's1', imported: 1 })
        await gate
        if (opts.shouldStop()) return { ok: false, cancelled: true, results: [] }
        return { ok: true, results: [{ ok: true, sessionId: 's1', imported: 1 }] }
      },
    })
    assert.equal(started.ok, true)
    assert.equal(started.job.status, 'running')
    const running = getImportJob(started.jobId)
    assert.equal(running.total, 1)
    assert.equal(running.current, 's1')
    const cancelled = cancelImportJob(started.jobId)
    assert.equal(cancelled.status, 'running')
    release()
    await new Promise((resolve) => setTimeout(resolve, 120))
    const done = getImportJob(started.jobId)
    assert.equal(done.status, 'cancelled')
    assert.equal(done.finishedAt > 0, true)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('读取旧会话：只列鱼家（含归档），不列别的项目', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  const sessions = await tempRoot()
  const archived = await tempRoot()
  const clean = () => Promise.all([root, sessions, archived].map((p) => fsp.rm(p, { recursive: true, force: true })))
  try {
    const write = async (base, scope, dir, cwd, title) => {
      const d = join(base, scope, dir)
      await fsp.mkdir(d, { recursive: true })
      const lines = [
        { type: 'session', version: 4, id: dir.replace(/^session-/, ''), createdAt: 1, cwd },
        { type: 'session/title', time: 2, data: { title } },
      ].map((x) => JSON.stringify(x)).join('\n') + '\n'
      await fsp.writeFile(join(d, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(lines)))
    }
    await write(sessions, '--scope-fish--', 'session-aaa', join(root, 'home'), '鱼家新房')
    await write(sessions, '--scope-deepseekagent--', 'session-bbb', join(os.tmpdir(), 'not-fish-project'), '工程会话')
    // 归档里的目录名不带 session- 前缀，按 id 也要找得到。
    await write(archived, '--scope-fish--', 'fish-wake-old', root, '鱼家旧房')
    await write(archived, '--scope-other--', 'session-ccc', join(os.tmpdir(), 'other-project'), '别家会话')
    // 换过电脑：旧会话头里的 cwd 还是旧机器的路径，也要认得出来。
    await write(archived, '--scope-old-pc--', 'session-oldpc', 'C:\\Users\\OLD\\.dsh-fish\\home', '旧电脑的家')

    const got = await listImportCandidates(root, { fishRoot: root, liveRoot: sessions, sessionRoots: [sessions, archived] })
    assert.deepEqual(got.candidates.map((c) => c.sessionId).sort(), ['aaa', 'fish-wake-old', 'oldpc'])
    const old = got.candidates.find((c) => c.sessionId === 'fish-wake-old')
    assert.equal(old.archived, true)
    assert.equal(old.title, '鱼家旧房')
    assert.equal(got.candidates.find((c) => c.sessionId === 'aaa').archived, false)
  } finally {
    await clean()
  }
})

test('读取旧会话认 DSH_HOME：数据根搬走后不再扫空目录', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  const dsh = await tempRoot()
  const previous = process.env.DSH_HOME
  try {
    process.env.DSH_HOME = dsh
    const write = async (base, scope, dir, cwd, title) => {
      const d = join(base, scope, dir)
      await fsp.mkdir(d, { recursive: true })
      const lines = [
        { type: 'session', version: 4, id: dir.replace(/^session-/, ''), createdAt: 1, cwd },
        { type: 'session/title', time: 2, data: { title } },
      ].map((x) => JSON.stringify(x)).join('\n') + '\n'
      await fsp.writeFile(join(d, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(lines)))
    }
    await write(join(dsh, 'sessions'), '--scope-fish--', 'session-newhome', join(root, 'home'), '搬家后的家')
    await write(join(dsh, 'sessions-archive-20261212'), '--scope-old--', 'fish-wake-oldhome', 'C:\\Users\\OLD\\.dsh-fish\\home', '搬家前的归档')

    const got = await listImportCandidates(root, { fishRoot: root })
    assert.deepEqual(got.candidates.map((c) => c.sessionId).sort(), ['fish-wake-oldhome', 'newhome'])
    assert.equal(got.candidates.find((c) => c.sessionId === 'newhome').title, '搬家后的家')
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await Promise.all([root, dsh].map((p) => fsp.rm(p, { recursive: true, force: true })))
  }
})

test('后台导入：进度与完成结果', async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const started = await startImportJob(root, ['s1'], {
      run: async (_root, _ids, opts) => {
        opts.onProgress({ phase: 'session-start', index: 0, total: 1, sessionId: 's1' })
        opts.onProgress({ phase: 'turn', index: 0, total: 1, sessionId: 's1', imported: 2 })
        opts.onProgress({ phase: 'session-done', index: 1, total: 1, sessionId: 's1', imported: 2, ok: true })
        return { ok: true, results: [{ ok: true, sessionId: 's1', imported: 2 }] }
      },
    })
    assert.equal(started.ok, true)
    await new Promise((resolve) => setTimeout(resolve, 80))
    const job = getImportJob(started.jobId)
    assert.equal(job.status, 'done')
    assert.equal(job.done, 1)
    assert.equal(job.imported, 2)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('档案没开时单会话导入报失败，不谎报 0 帧成功', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: false, provider: 'native' } })
    const file = join(root, 'off.zstd')
    const raw = [
      { type: 'turn/start', time: 1764700000000 },
      {
        type: 'user/message',
        time: 1764700000001,
        data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: '这一句写不进去。' }] } },
      },
      { type: 'turn/end', time: 1764700000002 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    const one = await importSession(root, 'sess-off', { file })
    assert.equal(one.ok, false)
    assert.equal(one.imported, 0)
    assert.match(String(one.error), /没写进去/)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('导入解掉 say.js 的任务包装：只留正文，包装不污染原话', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const file = join(root, 'wrapped.zstd')
    const wrapped = [
      '## 这次',
      '',
      '## 他跟你说话了',
      '',
      '今天翻到一张旧照片。',
      '',
      '先把话回给他。',
      '只写你自己说的话，不要提这行以外的设定。',
    ].join('\n')
    const raw = [
      { type: 'turn/start', time: 1764700000000 },
      {
        type: 'user/message',
        time: 1764700000001,
        data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: wrapped }] } },
      },
      { type: 'turn/end', time: 1764700000002 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    const one = await importSession(root, 'sess-wrapped', { file })
    assert.equal(one.imported, 1)
    const hit = await searchFrames(root, { query: '今天翻到一张旧照片' })
    assert.equal(hit.rows.length, 1)
    const frameText = (hit.rows[0].turns || []).map((t) => t.text).join('\n')
    assert.equal(frameText, '今天翻到一张旧照片。')
    assert.equal((await searchFrames(root, { query: '这次' })).rows.length, 0)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

// 书房那条会话里也有群友和来客的轮次（桥走 /say 递进来的）。包装里写明了是外人的话，
// 导入时不能因为在书房就算成主人说的——不然「只看他说过的」会翻出别人的话。
for (const way of ['scene', 'config']) test(`导入书房旧会话（${way}）：群友和来客的话不算主人说的，主人自己从 QQ 递来的照旧翻得到（2026-12-30）`, { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    const wrap = (...lines) => ['## 这次', '', ...lines, '', '只写你自己说的话——不要替对方写台词。'].join('\n')
    const says = [
      '榴莲：我在桌面打的',
      wrap('## 他跟你说话了', '', '榴莲：我从 QQ 递来的', '', '先把话回给他。'),
      wrap('## 有个不是他的人跟你说话', '', '（这是外面的人发来的私聊，不是他本人。这里的话不算"他来找过你"。）', '', '阿树说：', '榴莲：来客说的', '', '回一句给这个人。'),
      wrap('## 群里有人说话', '', '（这是外部群聊，不是他私下跟你说话。这里的话不算"他来找过你"。）', '', '小满在群里说：', '榴莲：群友说的', '', '回一句给群里。'),
      // 正文里自己打出这几个字的，不算外人
      wrap('## 他跟你说话了', '', '榴莲：你看这行', '（这是外部群聊，不是我编的）', '', '先把话回给他。'),
    ]
    const T = 1764700000000
    const raw = says.flatMap((text, i) => [
      { type: 'turn/start', time: T + i * 60_000 },
      { type: 'user/message', time: T + i * 60_000 + 1, data: { message: { source: { kind: 'user', rpcId: `say-${i}` }, content: [{ type: 'text', text }] } } },
      { type: 'turn/end', time: T + i * 60_000 + 2 },
    ]).map((x) => JSON.stringify(x)).join('\n') + '\n'
    const file = join(root, 'study.zstd')
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    // 一次在导入时指定这间是书房，一次开着「旧房默认书房」
    await writeConfig(root, { archive: { enabled: true, provider: 'native', oldImportAsDesk: way === 'config' } })
    assert.equal((await importSession(root, 'sess-study', { file, ...(way === 'config' ? {} : { scene: 'desk' }) })).imported, 5)
    const texts = async (q) => (await searchFrames(root, { query: '榴莲', limit: 20, expand: false, ...q })).rows.map((r) => r.turns[0].text).join('\n')
    const his = await texts({ identity: 'owner' })
    assert.match(his, /我在桌面打的/)
    assert.match(his, /我从 QQ 递来的/)
    assert.match(his, /你看这行/)
    assert.doesNotMatch(his, /来客说的|群友说的/)
    const others = await texts({ identity: 'other' })
    assert.match(others, /来客说的/)
    assert.match(others, /群友说的/)
    assert.doesNotMatch(others, /我在桌面打的|我从 QQ 递来的/)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('旧房默认书房：开关打开才把无来源的消息标成主人', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const make = async (name, text) => {
      const file = join(root, name)
      const raw = [
        { type: 'turn/start', time: 1764700000000 },
        {
          type: 'user/message',
          time: 1764700000001,
          data: { message: { source: { kind: 'user' }, content: [{ type: 'text', text }] } },
        },
        { type: 'turn/end', time: 1764700000002 },
      ].map((x) => JSON.stringify(x)).join('\n') + '\n'
      await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
      return file
    }
    const first = await importSession(root, 'sess-old-a', { file: await make('a.zstd', '苹果派。') })
    assert.equal(first.ok, true)
    let hit = await searchFrames(root, { query: '苹果派' })
    assert.equal(hit.rows.length, 1)
    assert.equal(hit.rows[0].scene, 'unknown')

    await writeConfig(root, { archive: { enabled: true, provider: 'native', oldImportAsDesk: true } })
    const second = await importSession(root, 'sess-old-b', { file: await make('b.zstd', '香蕉船。') })
    assert.equal(second.ok, true)
    hit = await searchFrames(root, { query: '香蕉船' })
    assert.equal(hit.rows.length, 1)
    assert.equal(hit.rows[0].scene, 'desk')
    assert.equal(hit.rows[0].identity, 'owner')
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('迁移旧档案：dry-run 不改盘，apply 解包装并备份，重复跑不再改', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const wrapped = ['## 这次', '', '## 他跟你说话了', '', '该保留的正文。', '', '先把话回给他。'].join('\n')
    // 模拟升级前已经导进来的旧帧：appendFrame 原样存，不走导入解包装。
    await appendFrame(root, { sessionId: 'sess-migrate', ts: 1764700000000, text: wrapped, source: 'import' })

    const framesBefore = await listFrameFiles(root)
    const before = await fsp.readFile(framesBefore[0], 'utf8')
    const dry = await repairArchive(root, { dryRun: true, unwrap: true, scene: 'desk', source: 'import' })
    assert.equal(dry.changed, 1)
    assert.equal(await fsp.readFile(framesBefore[0], 'utf8'), before)

    const applied = await repairArchive(root, { dryRun: false, unwrap: true, scene: 'desk', source: 'import' })
    assert.equal(applied.ok, true)
    assert.equal(applied.changed, 1)
    assert.equal(applied.remainingWrapped, 0)
    assert.ok(applied.backupDir)
    const after = await fsp.readFile(framesBefore[0], 'utf8')
    assert.equal(after.includes('## 这次'), false)
    assert.equal(after.includes('该保留的正文。'), true)
    const again = await repairArchive(root, { dryRun: true, unwrap: true, scene: 'desk', source: 'import' })
    assert.equal(again.changed, 0)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('迁移修补后 lastAt 取全档最大帧时间，而不是只看改过的帧', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const oldTs = 1764700000000
    const liveTs = 1764800000000
    await appendFrame(root, { sessionId: 's-live', ts: liveTs, text: '实时里最新的一句话。' })
    const wrapped = ['## 这次', '', '## 他跟你说话了', '', '旧的正文。', '', '先把话回给他。'].join('\n')
    await appendFrame(root, { sessionId: 's-old', ts: oldTs, text: wrapped, source: 'import' })
    // 模拟 1.3.1 的残留：state.lastAt 被迁移/导入留在旧值，而帧已经更新到 liveTs。
    const statePath = join(root, 'archive', 'state.json')
    const st = JSON.parse(await fsp.readFile(statePath, 'utf8'))
    st.lastAt = oldTs
    await fsp.writeFile(statePath, JSON.stringify(st, null, 2), 'utf8')

    const applied = await repairArchive(root, { dryRun: false, unwrap: true, scene: 'desk', source: 'import' })
    assert.equal(applied.ok, true)
    assert.equal(applied.remainingWrapped, 0)
    const after = JSON.parse(await fsp.readFile(statePath, 'utf8'))
    assert.equal(after.lastAt, liveTs)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('apply 没有改帧也把 lastAt 修到全档最大值', async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const liveTs = 1764810000000
    await appendFrame(root, { sessionId: 's-live-2', ts: liveTs, text: '没有包装的实时帧。' })
    const statePath = join(root, 'archive', 'state.json')
    const st = JSON.parse(await fsp.readFile(statePath, 'utf8'))
    st.lastAt = 1764700000000
    await fsp.writeFile(statePath, JSON.stringify(st, null, 2), 'utf8')

    const applied = await repairArchive(root, { dryRun: false, unwrap: true, source: 'import' })
    assert.equal(applied.ok, true)
    assert.equal(applied.changed, 0)
    const after = JSON.parse(await fsp.readFile(statePath, 'utf8'))
    assert.equal(after.lastAt, liveTs)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})


test('导入旧房不把 lastAt 拉回过去', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const live = 1764800000000
    await appendFrame(root, { sessionId: 's-live', ts: live, text: '刚才说的话。' })
    const file = join(root, 'older.zstd')
    const raw = [
      { type: 'turn/start', time: 1764700000000 },
      {
        type: 'user/message',
        time: 1764700000001,
        data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: '很久以前的话。' }] } },
      },
      { type: 'turn/end', time: 1764700000002 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    await importSession(root, 's-old', { file })
    const st = JSON.parse(await fsp.readFile(join(root, 'archive', 'state.json'), 'utf8'))
    assert.equal(st.lastAt, live)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('旧格式把尾行和 growth_commit 说明拼在同一行：按行首截断', () => {
  const raw = [
    '## 这次',
    '',
    '## 他跟你说话了',
    '',
    'hi',
    '哈喽',
    '先把话回给他。回完了，如果这一轮里有什么是你自己想留下的，再用 growth_commit 记下来——不回也不记，也可以。',
  ].join('\n')
  assert.equal(unwrapSayTask(raw), 'hi\n哈喽')
  assert.equal(hasSayTask(raw), true)
  assert.equal(hasSayTask('hi\n哈喽'), false)
})

test('已被本地脚本剥掉标题、只剩尾行的旧帧也能再剥', () => {
  const raw = [
    'hi',
    '哈喽',
    '先把话回给他。回完了，如果这一轮里有什么是你自己想留下的，再用 growth_commit 记下来——不回也不记，也可以。',
  ].join('\n')
  assert.equal(unwrapSayTask(raw), 'hi\n哈喽')
})

test('旧包装里的写作提示行也一起剥掉', () => {
  const raw = [
    '## 这次',
    '',
    '## 他跟你说话了',
    '',
    '正文。',
    '只写你自己说的话——不要替对方写台词……',
    '哪件小事让你心里咯噔一下……',
    '回一句给群里。 / 回一句给这个人。',
  ].join('\n')
  assert.equal(unwrapSayTask(raw), '正文。')
})

test('纯图片占位不算他说过的话', () => {
  const raw = '## 这次\n\n## 他跟你说话了\n\n（他没写字，只发了张图。）\n\n先把话回给他。\n只写你自己说的话。'
  assert.equal(unwrapSayTask(raw), '')
  assert.equal(unwrapSayTask('## 这次\n\n## 他跟你说话了\n\n（只发了图。）\n\n回一句给群里。'), '')
})

test('群友闲聊的新包装（F3）：标题/热闹统计/「自己判断」收尾都剥掉，正文留下', () => {
  const raw = [
    '## 这次',
    '',
    '## 群里有人说话',
    '',
    '（这是外部群聊，不是{T}私下跟你说话。这里的话不算"{T}来找过你"。这句没点你，回不回你自己判断；想接就回一句给群里。）',
    '',
    '张三在群里说：',
    '今天好热',
    '',
    '（群里最近 5 分钟有 12 条消息、5 个人说话，你刚说过 2 次。）',
    '',
    '（这条是 3 分钟前说的。）',
    '（这 2 条是从 5 分钟前到刚才陆续说的，都是同一个人说的。）',
    '',
    '回不回你自己判断；想接就回一句给群里。',
    '只写你自己说的话——不要替对方写台词。',
  ].join('\n')
  assert.equal(unwrapSayTask(raw), '张三在群里说：\n今天好热')
  assert.equal(hasSayTask(raw), true)
})

test('1.0.x 旧消息包着整段身份提示：剥掉身份段和 growth_commit 说明', () => {
  const raw = [
    '## 你是谁',
    '你是鱼。',
    '',
    '## 这次',
    '## 他跟你说话了',
    '',
    '今天有点累，随便说句话就行',
    '',
    '（你想回就回。可以用 growth_commit 把你想说的留下来；不想说也可以不说。）',
    '',
    '你有一个工具 growth_commit，用来把说出的话留下来。',
    '它只能新增，不能修改或删除。',
  ].join('\n')
  assert.equal(unwrapSayTask(raw), '今天有点累，随便说句话就行')
  // 没有正文的旧消息（例如只发图或乱码）：整轮跳过，不把身份段当原话。
  const empty = ['## 你是谁', '你是鱼。', '', '## 这次', '## 他跟你说话了', '', '（你想回就回。可以用 growth_commit 记。）'].join('\n')
  assert.equal(unwrapSayTask(empty), '')
})

test('旧房默认书房是个显式开关：默认关，只有写 true 才开', async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    let { config } = await loadConfig(root)
    assert.equal(config.archive.oldImportAsDesk, false)
    await writeConfig(root, { archive: { enabled: true, provider: 'native', oldImportAsDesk: true } })
    ;({ config } = await loadConfig(root))
    assert.equal(config.archive.oldImportAsDesk, true)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('同一份会话导两次：第二次只报重复，不算失败', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const file = join(root, 'twice.zstd')
    const raw = [
      { type: 'turn/start', time: 1764700000000 },
      {
        type: 'user/message',
        time: 1764700000001,
        data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: '只该记一遍。' }] } },
      },
      { type: 'turn/end', time: 1764700000002 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    const first = await importSession(root, 'sess-twice', { file })
    assert.equal(first.ok, true)
    assert.equal(first.imported, 1)
    const second = await importSession(root, 'sess-twice', { file })
    assert.equal(second.ok, true)
    assert.equal(second.imported, 0)
    assert.equal(second.skipped, 1)
    const found = await searchFrames(root, { query: '只该记一遍' })
    assert.equal(found.rows.length, 1)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})
test('换房自动归档：只补实时写帧之后的尾巴，不开新帧重复整间房', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const live = 1764900000000
    // 实时帧已经记过第一轮（hostSeq=7），换房时不该再导一遍。
    await appendFrame(root, { sessionId: 's-rotate', ts: live, text: '实时说过的话。', hostSeq: 7 })
    const file = join(root, 'rotate.zstd')
    const raw = [
      { type: 'turn/start', time: 1764800000000 },
      {
        type: 'user/message',
        time: 1764800000001,
        data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: '实时说过的话。' }] } },
      },
      { type: 'assistant/message', time: 1764800000002, data: { message: { content: [{ type: 'text', text: '嗯。' }] } } },
      { type: 'turn/end', time: 1764800000003, seq: 7 },
      { type: 'turn/start', time: 1764800001000 },
      {
        type: 'user/message',
        time: 1764800001001,
        data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: '补进来的尾巴。' }] } },
      },
      { type: 'turn/end', time: 1764800001003, seq: 9 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    const res = await importClosedRoom(root, 's-rotate', { file })
    assert.equal(res.ok, true)
    assert.equal(res.imported, 1)
    assert.equal(res.skipped, 1)
    const first = await searchFrames(root, { query: '实时说过的话' })
    assert.equal(first.rows.length, 1)
    const tail = await searchFrames(root, { query: '补进来的尾巴' })
    assert.equal(tail.rows.length, 1)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('实时帧写过的房再手动导入：按宿主 seq 跳过，不在档案里多一条', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const ts = 1764900000000
    await appendFrame(root, { sessionId: 's-live-again', ts, text: '实时说过的话。', hostSeq: 7 })
    const file = join(root, 'live-again.zstd')
    const raw = [
      { type: 'turn/start', time: ts },
      {
        type: 'user/message',
        time: ts + 1,
        data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: '实时说过的话。' }] } },
      },
      { type: 'turn/end', time: ts + 2, seq: 7 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    const res = await importSession(root, 's-live-again', { file })
    assert.equal(res.ok, true)
    assert.equal(res.imported, 0)
    assert.equal(res.skipped, 1)
    const found = await searchFrames(root, { query: '实时说过的话' })
    assert.equal(found.rows.length, 1)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('换房自动归档：宿主 id 带 session- 前缀时，实时轮次也按 seq 跳过', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    const hostSid = 'session-rotate-host-0001'
    const base = 1764900000000
    for (let i = 1; i <= 3; i++) {
      await appendFrame(root, { sessionId: hostSid, ts: base + i * 1000, text: `原话${i}`, hostSeq: 100 + i * 4 })
    }
    const dir = join(root, hostSid)
    await fsp.mkdir(dir, { recursive: true })
    const file = join(dir, 'session.v4.jsonl.zstd')
    const raw = []
    for (let i = 1; i <= 3; i++) {
      raw.push(
        { type: 'turn/start', time: base + i * 1000 },
        {
          type: 'user/message',
          time: base + i * 1000 + 1,
          data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: `原话${i}` }] } },
        },
        { type: 'turn/end', time: base + i * 1000 + 2, seq: 100 + i * 4 },
      )
    }
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw.map((x) => JSON.stringify(x)).join('\n') + '\n')))
    const res = await importClosedRoom(root, hostSid, { file })
    assert.equal(res.ok, true)
    assert.equal(res.imported, 0)
    assert.equal(res.skipped, 3)
    const found = await searchFrames(root, { query: '原话' })
    assert.equal(found.rows.length, 3)
    const rooms = await roomTable(root)
    assert.equal(rooms.length, 1)
    assert.equal(rooms[0].sessionId, hostSid)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('换房自动归档：channels 用宿主 id 时，群房仍然按 includeGroup 拦住', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native', includeGroup: false } })
    const hostSid = 'session-group-host-0002'
    await fsp.writeFile(join(root, 'channels.json'), JSON.stringify({
      v: 1,
      list: [{ key: 'qq:1', scene: 'group', sessionId: hostSid }],
    }))
    const dir = join(root, hostSid)
    await fsp.mkdir(dir, { recursive: true })
    const file = join(dir, 'session.v4.jsonl.zstd')
    const raw = [
      { type: 'turn/start', time: 1764900000000 },
      {
        type: 'user/message',
        time: 1764900000001,
        data: { message: { source: { kind: 'user', scene: 'group', speakerName: '阿留' }, content: [{ type: 'text', text: '群里说的话' }] } },
      },
      { type: 'turn/end', time: 1764900000002, seq: 8 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    const res = await importClosedRoom(root, hostSid, { file })
    assert.equal(res.skipped, 'group-off')
    assert.equal((await searchFrames(root, { query: '群里说的话' })).rows.length, 0)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('手动导入群房也认「包含群聊」开关，不让显式导入绕过隐私闸门', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: 'native', includeGroup: false } })
    const sid = 'sess-group-manual'
    await fsp.writeFile(join(root, 'channels.json'), JSON.stringify({
      v: 1,
      list: [{ key: 'qq:9', scene: 'group', sessionId: sid }],
    }))
    const file = join(root, 'group-manual.zstd')
    const raw = [
      { type: 'turn/start', time: 1764910000000 },
      {
        type: 'user/message',
        time: 1764910000001,
        data: { message: { source: { kind: 'user', scene: 'group', speakerName: '阿留' }, content: [{ type: 'text', text: '手动也不该进来。' }] } },
      },
      { type: 'turn/end', time: 1764910000002, seq: 9 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    const auto = await importSession(root, sid, { file })
    assert.equal(auto.ok, false)
    assert.match(String(auto.error), /包含群聊/)
    const explicit = await importSession(root, sid, { file, scene: 'group' })
    assert.equal(explicit.ok, false)
    const found = await searchFrames(root, { query: '手动也不该进来' })
    assert.equal(found.rows.length, 0)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('换房自动归档：档案关着就跳过，不硬写', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: false, provider: 'native' } })
    const file = join(root, 'off-rotate.zstd')
    const raw = [
      { type: 'turn/start', time: 1764800000000 },
      {
        type: 'user/message',
        time: 1764800000001,
        data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: '不该进档案。' }] } },
      },
      { type: 'turn/end', time: 1764800000002, seq: 3 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    const res = await importClosedRoom(root, 's-off', { file })
    assert.equal(res.ok, true)
    assert.equal(res.skipped, 'disabled')
    const found = await searchFrames(root, { query: '不该进档案' })
    assert.equal(found.rows.length, 0)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('补当前房预检：按宿主 seq 扣掉已进档案的轮次，只报还差几轮', { skip: ZSTD_SKIP }, async () => {
  const root = await tempRoot()
  try {
    await writeConfig(root, { archive: { enabled: true, provider: PROVIDER_NATIVE } })
    const file = join(root, 'current.zstd')
    const raw = [
      { type: 'turn/start', time: 1764810000000 },
      {
        type: 'user/message',
        time: 1764810000001,
        data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: '第一句。' }] } },
      },
      { type: 'assistant/message', time: 1764810000002, data: { message: { content: [{ type: 'text', text: '听见了。' }] } } },
      { type: 'turn/end', time: 1764810000003, seq: 11 },
      { type: 'turn/start', time: 1764810000010 },
      {
        type: 'user/message',
        time: 1764810000011,
        data: { message: { source: { kind: 'user', scene: 'desk' }, content: [{ type: 'text', text: '第二句。' }] } },
      },
      { type: 'turn/end', time: 1764810000013, seq: 12 },
    ].map((x) => JSON.stringify(x)).join('\n') + '\n'
    await fsp.writeFile(file, zstdCompressSync(Buffer.from(raw)))
    // 只把第一轮当成已经在档案里，第二轮才是开档案之前缺的那段。
    const first = await importSession(root, 'sess-current', { file, skipHostSeqs: [12] })
    assert.equal(first.imported, 1)
    const dry = await importSession(root, 'sess-current', { file, dryRun: true })
    assert.equal(dry.ok, true)
    assert.equal(dry.total, 2)
    assert.equal(dry.skipped, 1)
    assert.equal(dry.pending, 1)
    // 真补之后不应再把同一轮算成待补。
    const done = await importSession(root, 'sess-current', { file })
    assert.equal(done.ok, true)
    const after = await importSession(root, 'sess-current', { file, dryRun: true })
    assert.equal(after.pending, 0)
    const hit = await searchFrames(root, { query: '第二句' })
    assert.equal(hit.rows.length, 1)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------- 装了 trillion 又没选来源

/** 一台 DSH 数据目录搬过家、profile 里装着 trillion-context 的机器。 */
async function withMovedTrillion(fn) {
  const root = await tempRoot()
  const dsh = await fsp.mkdtemp(join(os.tmpdir(), 'fish-dsh-home-'))
  const old = { DSH_HOME: process.env.DSH_HOME, DSH_PROFILE: process.env.DSH_PROFILE }
  await fsp.mkdir(join(dsh, 'profiles', 'p1'), { recursive: true })
  await fsp.writeFile(join(dsh, 'profiles', 'p1', 'package.json'), JSON.stringify({ dependencies: { '@mochi-fish/trillion-context': '^1.0.0' } }), 'utf8')
  try {
    process.env.DSH_HOME = dsh
    process.env.DSH_PROFILE = 'p1'
    clearArchiveProviderCache()
    return await fn(root)
  } finally {
    for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
    clearArchiveProviderCache()
    await fsp.rm(root, { recursive: true, force: true })
    await fsp.rm(dsh, { recursive: true, force: true })
  }
}

test('DSH 的数据目录搬过家（DSH_HOME）：照样认得出 profile 里装了 trillion', async () => {
  await withMovedTrillion(async (root) => {
    const p = await resolveArchiveProvider(root, { archive: { enabled: true, provider: 'auto' } })
    assert.equal(p.needsChoice, true, '认不出来就会悄悄写第二份原文')
  })
})

test('因为没选来源而停写：日志里说一次怎么补，不双写，也不每轮都说', async () => {
  await withMovedTrillion(async (root) => {
    await writeConfig(root, { archive: { enabled: true, provider: 'auto' } })
    const log = async () => (await fsp.readFile(join(root, 'logs', 'dsh-fish.log'), 'utf8').catch(() => '')).split('\n').filter((l) => l.includes('档案停写了'))
    const why = []
    const turn = { sessionId: 's1', me: '今天去看海', onSkip: (r) => why.push(r) }
    assert.deepEqual(await appendFrame(root, turn), [], '「不双写」这个决定不变')
    assert.deepEqual(why, ['provider'])
    const first = await log()
    assert.equal(first.length, 1)
    assert.match(first[0], /\[warn\].*trillion-context.*记忆.*「原文从哪儿来」/)
    await appendFrame(root, turn)
    assert.equal((await log()).length, 1, '同一件事只说一次')

    // 选好了就照写，不再说；以后又停下来，重新说一次。
    await writeConfig(root, { archive: { enabled: true, provider: 'native' } })
    assert.ok((await appendFrame(root, turn)).length > 0)
    assert.equal((await log()).length, 1)
    await writeConfig(root, { archive: { enabled: true, provider: 'auto' } })
    await appendFrame(root, turn)
    assert.equal((await log()).length, 2)
  })
})

test('自检：档案开着却在等你选来源，报红并指到「原文从哪儿来」；选好了、没开档案都不出这一项', async () => {
  await withMovedTrillion(async (root) => {
    const item = async (archive) => (await runChecks({ root, config: { archive }, net: false, host: {}, peers: [] })).items.find((i) => i.id === 'archive-source')
    const it = await item({ enabled: true, provider: 'auto' })
    assert.equal(it?.ok, false)
    assert.match(it.detail, /停写了.*trillion-context/)
    assert.match(it.fix, /侧栏「大肥鱼」→ 记忆.*「原文从哪儿来」/)
    assert.equal(await item({ enabled: true, provider: 'native' }), undefined)
    assert.equal(await item({ enabled: false, provider: 'auto' }), undefined)
  })
})
