import crypto from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs/promises'
import { paths, readEvents, readJson, writeAtomic } from './store.js'

const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
const file = root => path.join(paths(root).root, 'memory-transfer.json')
export const memoryTransferStatus = root => readJson(file(root), null)

/** Both endpoints stay frozen until the verified target is the sole live owner. */
export async function transferMemory({ root, from, to, source, target, pause, commit }) {
  let journal = await memoryTransferStatus(root)
  if (journal && journal.phase !== 'complete' && (journal.from !== from || journal.to !== to)) throw new Error('finish the pending memory transfer before choosing another backend')
  if (!journal || journal.phase === 'complete') journal = { id: crypto.randomUUID(), from, to, phase: 'prepared', startedAt: new Date().toISOString() }
  // 迁回只认本地暂停前的账本位置。重试沿用原位置，不能用激活时的尾行跳过新事件。
  if (to === 'native' && journal.nativeThroughEventId === undefined) {
    const { events } = await readEvents(root)
    journal.nativeThroughEventId = events.at(-1)?.id || null
  }
  const save = async patch => { journal = { ...journal, ...patch }; await writeAtomic(file(root), JSON.stringify(journal)) }
  await save({ error: null })
  await pause(journal)
  try {
    await source.freeze?.()
    let snapshot
    if (journal.backup) {
      const backup = await readJson(journal.backup, null)
      if (!backup?.snapshot || hash(backup.snapshot) !== journal.hash || backup.hash !== journal.hash) throw new Error('memory transfer backup is missing or corrupt; source cleanup is blocked')
      snapshot = backup.snapshot
    } else {
      snapshot = await source.exportSnapshot()
      const backup = await source.backup(snapshot, journal.id)
      // A local verified recovery copy is mandatory even for an external provider.
      const local = await target.backup(snapshot, journal.id)
      const localFile = from === 'native' ? backup : local
      await save({ backup: typeof localFile === 'string' ? localFile : localFile.file, hash: hash(snapshot), count: snapshot.entries.length, phase: 'backed-up' })
    }
    if (['prepared', 'backed-up'].includes(journal.phase)) {
      const staged = await target.stage(snapshot, journal.id)
      if (staged?.hash !== journal.hash || staged.count !== journal.count) throw new Error('target memory verification failed; source retained')
      await save({ phase: 'staged' })
    }
    if (journal.phase === 'staged') {
      await source.removeSource(snapshot, journal.id)
      await save({ phase: 'source-removed' })
    }
    if (journal.phase === 'source-removed') {
      if (to === 'native') await target.activate(journal.id, journal.nativeThroughEventId)
      else await target.activate(journal.id)
      await save({ phase: 'activated' })
    }
    await commit(to, snapshot.throughEventId)
    await save({ phase: 'complete', completedAt: new Date().toISOString(), error: null })
    return journal
  } catch (error) {
    await save({ error: String(error?.message || error).slice(0, 240) })
    throw error
  }
}

/**
 * 不恢复、只解除暂停：备份丢了、目标也卸了时，主人仍能回到一个能用的 native。
 * 数据以插件/备份那边为准，这里只把事务记录留档并清掉，不写回任何快照。
 */
export async function releaseMemoryTransfer(root) {
  const journal = await memoryTransferStatus(root)
  if (!journal || journal.phase === 'complete') return null
  const dir = path.join(paths(root).root, 'memory-transfer-backups')
  await fs.mkdir(dir, { recursive: true })
  const archive = path.join(dir, `released-${journal.id}.json`)
  await writeAtomic(archive, JSON.stringify({ ...journal, phase: 'released', releasedAt: new Date().toISOString() }))
  await fs.rm(file(root), { force: true })
  return { ...journal, phase: 'released', archive }
}

/**
 * 放弃一份没做完的迁移，回到可以继续用的状态。
 *
 * 2026-12-10（PR #223 评审 4）：以前没有这个出口——事务停在 backed-up/staged 之后，
 * 改回 native 被「先重试未完成的迁移」挡住，重试又要求目标插件还在；设置页也不让改
 * paused，于是 hear 和关键词召回一起永久停摆。
 *
 * 分阶段处理，不做「把 paused 改成 false」这种假解冻：
 * - 还没清理来源（prepared / backed-up / staged）：来源仍在，直接解冻即可，不写回任何数据。
 * - 已经清理或激活（source-removed / activated）：必须先把**校验过的备份**写回 native，
 *   否则回到 native 看到的是空记忆。备份缺失或哈希不符时拒绝放弃，并保持暂停。
 *
 * 备份不删，另存一份 `abandoned-<id>.json` 留档；外部后端里那份副本不在这里删，
 * 由那个后端自己决定保留还是清掉。
 * @param {string} root
 * @param {{ restore?: (snapshot: any) => Promise<void> }} [options]
 */
export async function abandonMemoryTransfer(root, { restore } = {}) {
  const journal = await memoryTransferStatus(root)
  if (!journal || journal.phase === 'complete') return null
  const cleaned = journal.phase === 'source-removed' || journal.phase === 'activated'
  let snapshot = null
  if (journal.backup) {
    const backup = await readJson(journal.backup, null)
    if (!backup?.snapshot || hash(backup.snapshot) !== journal.hash || backup.hash !== journal.hash) {
      throw new Error('memory transfer backup is missing or corrupt; refusing to abandon')
    }
    snapshot = backup.snapshot
  } else if (cleaned) {
    throw new Error('memory transfer already removed its source and has no verified backup; refusing to abandon')
  }
  // 来源还没清理时只解冻：这时候写回备份会凭空造出一份 native 日常记忆，
  // 之后每轮的注入/召回遮挡都会打开（PR #225 评审 5）。
  if (cleaned) {
    if (typeof restore !== 'function') throw new Error('source already removed; restore is required to abandon memory transfer')
    await restore(snapshot, journal.nativeThroughEventId)
  }
  const dir = path.join(paths(root).root, 'memory-transfer-backups')
  await fs.mkdir(dir, { recursive: true })
  const archive = path.join(dir, `abandoned-${journal.id}.json`)
  await writeAtomic(archive, JSON.stringify({ ...journal, phase: 'abandoned', abandonedAt: new Date().toISOString() }))
  await fs.rm(file(root), { force: true })
  return { ...journal, phase: 'abandoned', archive }
}
