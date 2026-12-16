import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { paths, readJson, writeAtomic, readEvents } from './store.js'
import { sanitizeForeign, looksLikeSecret } from './guard.js'
import { fillOwner } from './pronoun.js'
import { dailyEventView } from './memory-projection.js'

const FILE = root => path.join(paths(root).root, 'daily-memory.json')
const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
const validateTransaction = value => { if (!/^[a-zA-Z0-9-]{1,80}$/.test(value)) throw new Error('invalid memory transaction'); return value }

async function snapshotFrom(root, ownerId, saved) {
  const { events } = await readEvents(root)
  const after = saved?.throughEventId ? events.findIndex(event => event.id === saved.throughEventId) : -1
  if (saved?.throughEventId && after < 0) throw new Error('native memory checkpoint is missing from the growth ledger')
  if (saved && saved.ownerId !== ownerId) throw new Error('native memory belongs to another identity')
  const entries = [...(saved?.snapshot?.entries || [])]
  const ids = new Set(entries.map(row => row.id))
  for (const event of events.slice(after + 1)) {
    const view = dailyEventView(event)
    if (!view) continue
    const { eventId, refs, kind, occurredAt, text: content, source } = view
    const id = `mem-${hash([`dsh-fish:${ownerId}`, ownerId, eventId]).slice(0, 24)}`
    if (ids.has(id)) continue
    entries.push({ id, entry: { content, title: content.slice(0, 120), layer: 'long_term', status: 'active', domain: 'general',
      context: { characterId: ownerId, channelId: 'owner:desk' }, visibility: 'shared', disclosure: 'can_tell',
      source, createdAt: occurredAt, updatedAt: occurredAt, strength: 0.8,
      integrationOrigin: { consumerId: `dsh-fish:${ownerId}`, ownerId, eventId, refs: [...refs], kind, occurredAt, who: event.who || null } } })
    ids.add(id)
  }
  return { schema: 'dsh.memory-snapshot', version: 1, ownerId, entries, assets: saved?.snapshot?.assets || [],
    extensions: saved?.snapshot?.extensions || {}, throughEventId: events.at(-1)?.id || null }
}

export function nativeMemoryTransfer(root, ownerId) {
  let staged = null
  return {
    async exportSnapshot() { return snapshotFrom(root, ownerId, await readJson(FILE(root), null)) },
    async backup(snapshot, transactionId) {
      transactionId = validateTransaction(transactionId)
      const file = path.join(paths(root).root, 'memory-transfer-backups', `${transactionId}.json`)
      await fs.mkdir(path.dirname(file), { recursive: true })
      await writeAtomic(file, JSON.stringify({ hash: hash(snapshot), snapshot }))
      const read = await readJson(file, null)
      if (read?.hash !== hash(snapshot) || hash(read.snapshot) !== hash(snapshot)) throw new Error('native memory backup verification failed')
      return file
    },
    async stage(snapshot, transactionId) {
      transactionId = validateTransaction(transactionId)
      if (snapshot?.schema !== 'dsh.memory-snapshot' || snapshot.version !== 1 || snapshot.ownerId !== ownerId) throw new Error('unsupported memory snapshot')
      const current = await readJson(FILE(root), null)
      if (current?.snapshot && current.transactionId !== transactionId) throw new Error('native target already contains daily memory')
      const file = path.join(paths(root).root, `daily-memory-${transactionId}.pending.json`)
      await writeAtomic(file, JSON.stringify(snapshot))
      if (hash(await readJson(file, null)) !== hash(snapshot)) throw new Error('native target verification failed')
      staged = { file, snapshot }
      return { count: snapshot.entries.length, hash: hash(snapshot) }
    },
    async activate(transactionId, throughEventId) {
      transactionId = validateTransaction(transactionId)
      const previous = await readJson(FILE(root), null)
      if (previous?.transactionId === transactionId && previous.snapshot) return
      const file = path.join(paths(root).root, `daily-memory-${transactionId}.pending.json`)
      const data = staged?.file === file ? staged.snapshot : await readJson(file, null)
      if (!data || data.ownerId !== ownerId) throw new Error('native staged memory is unavailable')
      await writeAtomic(FILE(root), JSON.stringify({ ownerId, transactionId, throughEventId, snapshot: data }))
      await fs.unlink(file)
      staged = null
    },
    async removeSource(expected, transactionId) {
      transactionId = validateTransaction(transactionId)
      const previous = await readJson(FILE(root), null)
      if (previous?.transferred && previous.transactionId === transactionId) return
      const current = await snapshotFrom(root, ownerId, previous)
      if (hash(current) !== hash(expected)) throw new Error('native memory changed during transfer; source retained')
      await writeAtomic(FILE(root), JSON.stringify({ ownerId, transferred: true, transactionId, throughEventId: current.throughEventId }))
      const check = await readJson(FILE(root), null)
      if (check?.snapshot || check?.transactionId !== transactionId) throw new Error('native source cleanup failed')
    },
    async restore(snapshot, throughEventId = snapshot.throughEventId || null) {
      await writeAtomic(FILE(root), JSON.stringify({ ownerId, throughEventId, snapshot }))
    },
  }
}

// 只对照标题和正文写明的日期。没有年份的查询可跨年，不能从记录时间补年份。
const DAY = /(?<!\d)(?:(\d{4})-(\d{2})-(\d{2})(?!\d)|(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号])/g
function mentionedDays(text) {
  return Array.from(text.matchAll(DAY), ([, y, m, d, year, month, day]) => {
    const md = `${m ?? month.padStart(2, '0')}-${d ?? day.padStart(2, '0')}`
    return y || year ? `${y ?? year}-${md}` : md
  })
}

export async function recallNativePortable(root, ownerId, query, context, brief = false, memoryId = null) {
  const saved = await readJson(FILE(root), null)
  if (saved?.transferred) return { found: false, text: '日常记忆已移交，当前连接不可用。成长事件仍可按 ev_ 编号核对。' }
  if (!saved?.snapshot || saved.ownerId !== ownerId) return null
  // 中文按二元组切：单字重合不算命中；高频功能词/疑问词不参与打分，
  // 否则「在哪」这类词会让无关记忆命中（PR #225 复审）。
  const STOP = new Set(["在哪","什么","怎么","是否","可以","我们","你们","他们","这个","那个","一个","没有","就是","还是","因为","所以","但是","如果","现在","今天","昨天","明天","时候","东西","事情","地方","知道","觉得","真的","一下","有点","已经","自己"])
  const words = []
  const term = memoryId ? '' : String(query ?? '').trim().toLowerCase()
  const days = new Set(mentionedDays(term))
  for (const chunk of term.replace(DAY, ' ').match(/[a-z0-9_]+|[\u3400-\u9fff]+/g) || []) {
    if (/^[a-z0-9_]+$/.test(chunk) || chunk.length === 1) words.push(chunk)
    else for (let i = 0; i + 1 < chunk.length; i += 1) { const bigram = chunk.slice(i, i + 2); if (!STOP.has(bigram)) words.push(bigram) }
  }
  // 只有留空才浏览最近的记忆。非空但没有检索词时，交回成长账本继续找。
  if (term && !days.size && !words.length) return { found: false, text: '这份日常记忆中没有找到这件事。' }
  const snapshot = await snapshotFrom(root, ownerId, saved)
  const rows = snapshot.entries.filter(row => (!row.entry.status || row.entry.status === 'active')
    && (!memoryId || row.id === memoryId)
    && (!row.entry.disclosure || row.entry.disclosure === 'can_tell')
    && !['private', 'internal', 'secret'].includes(row.entry.visibility)
    && (!row.entry.known_by?.length || row.entry.known_by.includes(ownerId))
    && !row.entry.context?.worldId && !row.entry.context?.branchId
    && (!row.entry.context?.knownBy?.length || row.entry.context.knownBy.includes(ownerId))
    && (!row.entry.context?.channelId ? context.channelId === 'owner:desk' : row.entry.context.channelId === context.channelId)
    && (!row.entry.context?.characterId || row.entry.context.characterId === ownerId)
    && !looksLikeSecret(row.entry.content).hit)
    .filter(({ entry }) => !days.size || mentionedDays(`${entry.title || ''}\n${entry.content}`)
      .some(date => days.has(date) || days.has(date.slice(-5))))
    .map(row => {
      const text = words.length ? JSON.stringify([row.entry.title, row.entry.content]).toLowerCase() : ''
      return { ...row, score: words.reduce((n, word) => n + (text.includes(word) ? 1 : 0), 0) }
    })
    // 写明了哪一天时，其他词给同日候选排序。
    .filter(row => days.size > 0 || !words.length || row.score > 0).sort((a, b) => b.score - a.score || String(b.entry.updatedAt).localeCompare(String(a.entry.updatedAt))).slice(0, brief ? 8 : 5)
  return { found: rows.length > 0, text: rows.length ? fillOwner(rows.map(row => `- ${row.id} · ${sanitizeForeign(row.entry.title || '').text}\n  ${sanitizeForeign(row.entry.content).text.slice(0, brief ? 100 : 1200)}`).join('\n')) : '这份日常记忆中没有找到这件事。' }
}
