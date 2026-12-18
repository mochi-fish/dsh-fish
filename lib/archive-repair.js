/**
 * 旧档案的一次性修补：剥掉 say.js 任务包装、重标 scene/identity/speaker。
 *
 * 为什么单独放开：导入逻辑只能管以后；已经导进来的帧（767 帧）如果不修，
 * `## 这次` 会一直当原话被检索，scene=unknown 也一直认不出人。这里只动
 * 被明确点名的范围（默认只看 source=import 的帧），先 dry-run 报数，
 * 写盘前把原文件备份到 archive/.repair-backup-<时间>/，不删任何帧。
 */
// @ts-check
import fsp from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import {
  archiveLockPath,
  archivePaths,
  ensureArchiveWriter,
  listFrameFiles,
  rebuildIndexUnlocked,
  releaseArchiveWriter,
} from './archive.js'
import { readJson, rootDir, writeAtomic } from './store.js'
import { withFileLock } from './tenant.js'
import { hasSayTask, unwrapSayTask } from './archive-say-task.js'

const SCENES = new Set(['desk', 'private', 'group', 'external', 'unknown'])

function speakerOf(text, scene) {
  if (scene === 'desk') return '你'
  if (scene === 'private') return '私聊'
  if (scene === 'group') {
    const m = /^([^\n：:]{1,40}?)(?:在群里说|说)[：:]/.exec(String(text || ''))
    return m ? m[1].trim().slice(0, 40) : '群里有人'
  }
  if (scene === 'external') return '外面的人'
  return '来源不明'
}

function identityFor(scene, fallback = '') {
  if (scene === 'desk' || scene === 'private') return 'owner'
  if (scene === 'group' || scene === 'external') return 'other'
  return fallback
}

function roleFor(scene, identity) {
  if (identity === 'owner') return 'owner'
  if (identity === 'other') return 'other'
  return scene === 'desk' || scene === 'private' ? 'owner' : 'unknown'
}

/**
 * 只改这次点名要改的字段；没点名就原样留着。
 * 返回两个计数分开记：帧可能本来就没有包装 / 本来就已经是对的场景，
 * 只按开关计会把“扫描过”报成“改过”（2026-12-17，审计 G15-05）。
 */
function repairFrame(frame, { unwrap, scene, identity }) {
  let touched = false
  let unwrapped = false
  let relabeled = false
  if (unwrap) {
    if (typeof frame.text === 'string' && frame.text) {
      const next = unwrapSayTask(frame.text)
      if (next !== frame.text) { frame.text = next; touched = true; unwrapped = true }
    }
    if (Array.isArray(frame.turns)) {
      for (const t of frame.turns) {
        if (!t || typeof t.text !== 'string') continue
        const next = unwrapSayTask(t.text)
        if (next !== t.text) { t.text = next; touched = true; unwrapped = true }
      }
      const kept = frame.turns.filter((t) => t && String(t.text || '').trim())
      if (kept.length !== frame.turns.length) { frame.turns = kept; touched = true }
    }
  }
  const beforeLabel = JSON.stringify([frame.scene, frame.identity, frame.speaker, frame.turns])
  if (scene) {
    if (frame.scene !== scene) { frame.scene = scene; touched = true }
    const id = identityFor(scene, String(frame.identity || ''))
    if (id && frame.identity !== id) { frame.identity = id; touched = true }
    const sp = speakerOf(frame.text || '', scene)
    if (sp && frame.speaker !== sp) { frame.speaker = sp; touched = true }
    if (Array.isArray(frame.turns)) {
      for (const t of frame.turns) {
        if (!t || t.role === 'her') continue
        const tid = identityFor(scene, String(t.identity || ''))
        if (tid && t.identity !== tid) { t.identity = tid; touched = true }
        const role = roleFor(scene, tid)
        if (role && t.role !== role) { t.role = role; touched = true }
        const sp = speakerOf(t.text || '', scene)
        if (sp && t.speaker !== sp) { t.speaker = sp; touched = true }
      }
    }
  } else if (identity) {
    if (frame.identity !== identity) { frame.identity = identity; touched = true }
    if (Array.isArray(frame.turns)) {
      for (const t of frame.turns) {
        if (!t || t.role === 'her') continue
        if (t.identity !== identity) { t.identity = identity; touched = true }
        const role = roleFor(scene || String(frame.scene || ''), identity)
        if (role && t.role !== role) { t.role = role; touched = true }
      }
    }
  }
  if (touched && beforeLabel !== JSON.stringify([frame.scene, frame.identity, frame.speaker, frame.turns])) relabeled = true
  return { touched, unwrapped, relabeled }
}

function frameHasWrap(frame) {
  if (hasSayTask(frame.text)) return true
  if (Array.isArray(frame.turns) && frame.turns.some((t) => t && hasSayTask(t.text))) return true
  return false
}

async function backupFile(root, file, backupDir) {
  if (!backupDir) return
  const rel = relative(archivePaths(root).dir, file)
  const dest = join(backupDir, rel)
  await fsp.mkdir(dirname(dest), { recursive: true }).catch(() => {})
  await fsp.copyFile(file, dest)
}

/**
 * @param {string} [root]
 * @param {{dryRun?:boolean,unwrap?:boolean,scene?:string,identity?:string,sessions?:string[],source?:string,all?:boolean,backup?:boolean,lockTimeout?:number}} [opts]
 */
export async function repairArchive(root = rootDir(), opts = {}) {
  const dryRun = opts.dryRun !== false
  const unwrap = opts.unwrap === true
  const scene = opts.scene ? String(opts.scene) : ''
  const identity = opts.identity ? String(opts.identity) : ''
  if (scene && !SCENES.has(scene)) return { ok: false, error: '--scene 只能是 desk / private / group / external / unknown' }
  if (!unwrap && !scene && !identity) return { ok: false, error: '至少给 --unwrap / --scene / --identity 之一' }
  const sessions = new Set((Array.isArray(opts.sessions) ? opts.sessions : []).map(String).filter(Boolean))
  const source = opts.source === undefined ? 'import' : String(opts.source || '')
  const backup = opts.backup !== false

  const scanOpts = { unwrap, scene, identity, sessions, source }
  if (dryRun) {
    const dry = await scanArchiveForRepair(root, scanOpts).catch((e) => ({ error: e }))
    if (!dry || 'error' in dry) {
      const err = /** @type {any} */ (dry)?.error
      return { ok: false, error: String(err?.message || err || '读取档案失败') }
    }
    return {
      ok: true,
      dryRun: true,
      frames: dry.scanned,
      changed: dry.changedFrames,
      files: dry.writes.length,
      unwrapped: dry.unwrapped,
      relabeled: dry.relabeled,
      remainingWrapped: dry.remainingWrapped,
    }
  }

  const writer = await ensureArchiveWriter(root, 'repair')
  if (!writer.ok) {
    return { ok: false, dryRun: false, error: `档案正被占用（${writer.reason || 'writer'}）；先退出 DSH 再跑，或到设置页用后台导入` }
  }
  try {
    // 扫描、写回、重建索引、改 lastAt 全在同一把锁里：之前扫描在锁外，
    // 期间追加的帧会被旧快照覆盖（2026-12-17，审计 G15-02）。
    const result = await withFileLock(archiveLockPath(root), async () => {
      const scan = await scanArchiveForRepair(root, scanOpts)
      const stats = {
        ok: true,
        dryRun: false,
        frames: scan.scanned,
        changed: scan.changedFrames,
        files: scan.writes.length,
        unwrapped: scan.unwrapped,
        relabeled: scan.relabeled,
        remainingWrapped: scan.remainingWrapped,
      }
      const paths = archivePaths(root)
      const stBefore = await readJson(paths.state, null)
      const needsState = !!(stBefore && typeof stBefore === 'object' && scan.archiveMaxTs > (Number(stBefore.lastAt) || 0))
      if (!scan.writes.length && !needsState) return stats
      const backupDir = backup && scan.writes.length ? join(paths.dir, `.repair-backup-${Date.now()}`) : ''
      for (const { file, out } of scan.writes) {
        await backupFile(root, file, backupDir)
        await writeAtomic(file, out.join('\n') + '\n')
      }
      if (scan.writes.length) await rebuildIndexUnlocked(root)
      const st = await readJson(paths.state, null)
      if (st && typeof st === 'object' && scan.archiveMaxTs > (Number(st.lastAt) || 0)) {
        st.lastAt = scan.archiveMaxTs
        await writeAtomic(paths.state, JSON.stringify(st, null, 2))
      }
      return { ...stats, backupDir }
    }, { timeout: Number(opts.lockTimeout) > 0 ? Number(opts.lockTimeout) : 8000 })
    if (result && result.locked === false) {
      return { ok: false, dryRun: false, locked: true, error: '档案正被另一个操作占用，没有修补；稍后再试。' }
    }
    return result
  } finally {
    releaseArchiveWriter(root)
  }
}

async function scanArchiveForRepair(root, { unwrap, scene, identity, sessions, source }) {
  const files = await listFrameFiles(root)
  const writes = []
  let scanned = 0
  let changedFrames = 0
  let unwrapped = 0
  let relabeled = 0
  let remainingWrapped = 0
  // 归档里所有帧的最大 ts，而不是“这次改过的帧”的最大 ts：迁移后最新一帧
  // 可能本来就干净、没被改，只看改过的帧会把 lastAt 留在旧日期
  // （2026-12-10，用户反馈 1.3.1 迁移后 lastAt 比实际帧旧）。
  let archiveMaxTs = 0
  for (const file of files) {
    let text = ''
    try { text = await fsp.readFile(file, 'utf8') } catch { continue }
    const lines = text.split(/\r?\n/).filter((line) => line.trim())
    let changed = false
    const out = []
    for (const line of lines) {
      let frame
      try { frame = JSON.parse(line) } catch { out.push(line); continue }
      if (!frame || typeof frame !== 'object') { out.push(line); continue }
      archiveMaxTs = Math.max(archiveMaxTs, Number(frame.ts) || 0)
      if (sessions.size && !sessions.has(String(frame.sessionId || ''))) { out.push(line); continue }
      if (source && frame.source !== source) { out.push(line); continue }
      scanned++
      const before = JSON.stringify(frame)
      const { touched, unwrapped: didUnwrap, relabeled: didRelabel } = repairFrame(frame, { unwrap, scene, identity })
      if (touched) {
        changed = true
        changedFrames++
        if (didUnwrap) unwrapped++
        if (didRelabel) relabeled++
      }
      if (frameHasWrap(frame)) remainingWrapped++
      out.push(touched ? JSON.stringify(frame) : before)
    }
    if (changed) writes.push({ file, out })
  }
  return { writes, scanned, changedFrames, unwrapped, relabeled, remainingWrapped, archiveMaxTs }
}
