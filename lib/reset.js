/**
 * reset.js —— 把她放回第一天（旧的一切不删，只封存）
 *
 * 用户要的是「重开一局」，不是「删档」。所以：
 *   1. 整个状态库目录**改名**到 `backups/reset-<时间戳>/`，一个字节都不删；
 *   2. 新状态库是空的，下次启动时 seed 会重新落下「你刚开始存在」；
 *   3. 她的屋子（`home/`）也在被搬走的目录里。**但 DSH 里的会话记录不在这里**——
 *      会话存在 `~/.dsh/storages/workspace.json` 和 `~/.dsh/sessions/`，
 *      所以重置后旧会话要由调用方归档（`lib/retire.js` 的 retireHomeSessions）。
 *      这条注释原来写的是「会话记忆一起封存了」，2026-10-25 被用户实测打脸后改掉。
 *
 * ⚠️ 唯一真正要做的事是「改名」，不是复制也不是删除。
 *    在 Windows 上跨盘改名会失败，所以只在同盘内用 rename；
 *    失败就退回「建新目录 + 中止」，绝不部分搬走（半搬状态比不搬更糟）。
 */

import { rename, mkdir, readdir, stat, cp, rm, readFile, writeFile } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import { rootDir, paths, writeAtomic, mutateJson } from './store.js'

/**
 * 生成封存目录路径。
 * 放在状态库的**同级**目录下的 `backups/`，这样状态库整体被改名时不会把它一起带走。
 *
 * 同一秒内重置两次会撞名 —— `rename` 到已存在且非空的目录会失败（EPERM/ENOTEMPTY），
 * 那会让用户看到"重置失败"却什么都没发生。所以**自动加序号**直到空位。
 * 这条不是假想：单测里两个用例在同一秒内跑，就撞上了。
 */
export async function backupDirFor(root = rootDir(), now = new Date()) {
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('')
  const base = join(dirname(resolve(root)), 'dsh-fish-backups')
  let target = join(base, `reset-${stamp}`)
  for (let i = 2; i <= 99; i++) {
    try {
      await stat(target)
      target = join(base, `reset-${stamp}-${i}`)
    } catch {
      return target
    }
  }
  return join(base, `reset-${stamp}-${Date.now()}`)
}

/** 状态库里大概有什么（给确认框显示"你将封存这些东西"） */
/**
 * 这一局是从哪一刻开始的（2026-12-01，外部反馈）。
 *
 * 重开一局搬走的是状态库，搬不走**宿主那边的会话记录**：旧会话只是被归档，原文还在。
 * 于是有两种「旧话漏进新一局」：
 *   ① 旧会话被重新认回来（桥拿着老 sessionId 继续投、或者从「已归档」放回来），
 *      新鱼一睁眼就在一段旧对话里；
 *   ② 交接页从 talk-recent.json 里把重开之前的原话又摆了出来。
 * 这份戳记就是「这一局的第一天」：交接页只摆它之后的话，认领与投递拒绝它之前建的会话。
 * 文件写在新状态库里（随重开重建），也列在核心备份清单里（autobackup.js 顶层台账）：
 * 换机器恢复这一局时戳记跟着回来，上一局的旧话仍被它挡在门外。
 */
export const RESET_MARK = 'reset.json'

/** 戳记文件的绝对路径。 */
export function resetMarkPath(root = rootDir()) {
  return join(paths(root).root, RESET_MARK)
}

/** 读这一局的戳记；没有（老档、或从没重开过）就返回 null。 */
export async function readResetMark(root = rootDir()) {
  try {
    const raw = await readFile(resetMarkPath(root), 'utf8')
    const o = JSON.parse(raw)
    return o && typeof o === 'object' ? o : null
  } catch {
    return null
  }
}

async function patchResetMark(root, mutate) {
  let out = null
  await mutateJson(resetMarkPath(root), async () => {
    const prev = (await readResetMark(root)) ?? {}
    const next = await mutate(prev)
    await writeAtomic(resetMarkPath(root), JSON.stringify(next, null, 2))
    out = next
  })
  return out
}

/** 合并着写这份戳记（原子、并发安全）；写不进去也不抛（重开本身已经成功了）。 */
export async function writeResetMark(root = rootDir(), patch = {}) {
  const prev = (await readResetMark(root)) ?? {}
  try {
    return await patchResetMark(root, (cur) => ({ ...cur, ...patch }))
  } catch {
    return prev
  }
}

/**
 * 记下一批「这一局之前建出来的会话」，之后不许再认。
 *
 * 只记 id，不记内容：宿主那边的原文由 `lib/retire.js` 负责归档，插件这边只需知道
 * 「这几条不是新鱼的房间」——桥拿着老 id 再投、或者有人从「已归档」里放回来，
 * 认领判据直接拒掉，她就不会凭空多出一段旧记忆。
 * @param {string} root
 * @param {string[]} ids
 */
export async function markRetired(root = rootDir(), ids = []) {
  const clean = [...new Set((Array.isArray(ids) ? ids : []).map((x) => String(x ?? '').trim()).filter(Boolean))]
  if (!clean.length) return (await readResetMark(root)) ?? null
  try {
    return await patchResetMark(root, (prev) => {
      const old = Array.isArray(prev.retired) ? prev.retired.map(String) : []
      const next = [...new Set([...old, ...clean])].slice(-500)
      return { ...prev, retired: next }
    })
  } catch {
    return (await readResetMark(root)) ?? null
  }
}

/** 戳记里那一批已退役的会话 id（启动时灌给认领判据）。 */
export async function retiredSessionIds(root = rootDir()) {
  const m = await readResetMark(root)
  return Array.isArray(m?.retired) ? m.retired.map(String) : []
}

/**
 * 这一局的起点（毫秒）。没有戳记时返回 0——老档没有「新一局」这回事，
 * 所有旧东西照旧摆出来，不能因为升级就突然把她的话全藏了。
 */
export async function resetEpoch(root = rootDir()) {
  const m = await readResetMark(root)
  const t = Date.parse(String(m?.at ?? ''))
  return Number.isFinite(t) ? t : 0
}
export async function describeState(root = rootDir()) {
  const p = paths(root)
  const out = { exists: false, events: 0, diaries: 0, reports: 0, hasHome: false, bytes: 0 }
  try {
    const st = await stat(p.root)
    out.exists = st.isDirectory()
  } catch {
    return out
  }
  const count = async (dir, filter) => {
    try {
      const names = await readdir(dir)
      return names.filter(filter).length
    } catch {
      return 0
    }
  }
  out.diaries = await count(p.diaryDir, (n) => n.endsWith('.md'))
  out.reports = await count(p.outDir, (n) => n.endsWith('.md'))
  try {
    const names = await readdir(p.root)
    out.hasHome = names.includes('home')
  } catch {}
  try {
    const ev = await stat(p.events)
    out.bytes = ev.size
    const { readEvents } = await import('./store.js')
    out.events = (await readEvents(root)).events.length
  } catch {}
  return out
}

/**
 * 「钥匙」：重置时**不跟着人生一起搬走**的那几样东西。
 *
 * 2026-10-26 修（用户 m00751）：`owner.json` 存的是这台机器上那个 B 站账号的
 * 登录凭据（SESSDATA 等），不是她的记忆。旧实现把整个 root 一起 rename，
 * 于是「重开一局」之后 cookie 进了备份目录，B 站当场变成未登录——
 * 用户得重新导一次 cookie 才能让她继续刷。
 * 她是换了一辈子，不是换了台机器；钥匙还是同一把。
 *
 * 2026-10-26 再修（用户 m01201）：`config.json` 也留下。设置页上那些旋钮
 * （上网时段、每天几醒、刷站额度、成长节奏）说的是「这台机器怎么待她」，
 * 不是「她经历过什么」。重开一局不该顺手把人家的养法也恢复出厂——
 * 那更像换了个主人，不像重新活一次。
 *
 * 2026-11-28 再补（issue #213）：`cloud-key.txt` 也留下。它是云备份的口令，
 * 和 `owner.json` 是同一类东西——属于「这台机器上的钥匙」，不属于「她这一辈子」。
 * 漏了它，重开一局之后云端配置还在、口令却没了：`cloudDue` 每次想送都在
 * 解口令那一步静默失败，界面上看起来像「自动备份自己停了」。
 */
const CARRIED = ['owner.json', 'config.json', '.dev', 'cloud-key.txt']

/** 把「钥匙」从封存目录里抄回新状态库（rename 之后调用）。抄失败不影响重置成功。 */
async function carryKeys(from, root, log) {
  for (const name of CARRIED) {
    try {
      const buf = await readFile(join(from, name))
      await mkdir(root, { recursive: true })
      await writeFile(join(root, name), buf)
    } catch (err) {
      if (String(err?.code ?? '') !== 'ENOENT') log?.(`钥匙没抄回来（${name}）：${String(err?.message ?? err)}`)
    }
  }
}

/**
 * 执行重置。返回 { ok, movedTo, code?, why?, carried? }。
 *
 * 顺序很关键：
 *   ① 先把「封存目录」的父目录建好；
 *   ② rename 整个状态库过去（同盘 → 原子、瞬间、不占额外空间）；
 *   ③ rename 失败（跨盘 / 被占用）→ **立刻中止**并把可能的半成品状态说清楚；
 *   ④ 成功后由调用方（或下次启动）重新 seed。
 *
 * 2026-11-28（外部报告）：失败时为什么也把 `code` 带回去 —— 设置页要把
 * 「这一刻有文件正被读写（EPERM）」和「跨盘（EXDEV）」分开说，只说一句
 * 「有文件正被占用」时用户不知道是该关窗口、还是该等一等。
 */
export async function resetAll(root = rootDir(), opts = {}) {
  const target = await backupDirFor(root, opts.now ?? new Date())
  const p = paths(root)

  let exists = false
  try {
    exists = (await stat(p.root)).isDirectory()
  } catch {
    return { ok: true, movedTo: '', why: '本来就没有档，等于已经重开了' }
  }
  if (!exists) return { ok: true, movedTo: '', why: '本来就没有档，等于已经重开了' }

  await mkdir(dirname(target), { recursive: true })

  try {
    await rename(p.root, target)
    await carryKeys(target, p.root, opts.log)
    // 2026-10-27：这里原来要清一个 config 里的「导入豁免」标记。
    // 现在不需要了——「这一局是不是接别人养的」只由事件流里那条 meta 决定，
    // 而事件流整体被 rename 走了，新的一局天生没有那条记录（用户 m03769 的要求：
    // 豁免必须来自导入动作本身，不能是能被备份/恢复搬运的状态）。
    // 2026-12-01：顺手把「这一局从哪一刻开始」钉下来（交接页与认领判据都靠它）。
    await writeResetMark(p.root, { at: new Date().toISOString(), movedTo: target })
    return { ok: true, movedTo: target, why: '', carried: CARRIED }
  } catch (err) {
    // EPERM / EXDEV / EBUSY：一般是文件被占用（服务还开着）或跨盘
    const code = String(err?.code ?? '')
    const hint =
      code === 'EXDEV'
        ? '状态库和备份不在同一个盘，没法整体搬走'
        : code === 'EBUSY' || code === 'EPERM'
          ? `这一刻有文件正被读写，没搬成（${code}）。等一下再点；或者关掉 DSH 再打开——下次启动时它会自己搬。`
          : String(err?.message ?? err)
    // 尝试跨盘兜底：先复制再删——但只在确实没有半成品时做
    if (code === 'EXDEV') {
      const staging = `${target}.partial-${process.pid}-${Date.now()}`
      let copied = false
      try {
        // 2026-12-14（用户 m01547；审计第 3 条）：真正 rm 之前先列出将删除的文件，
        // 回执与日志都带上；清单列不出来时也照原流程搬，不额外制造失败。
        const doomed = await listFilesForDelete(p.root)
        opts.log?.('reset EXDEV 即将复制后删除这些文件：', doomed.files.slice(0, 30).join('、'), doomed.truncated ? `…共 ${doomed.total} 个` : '')
        await cp(p.root, staging, { recursive: true, errorOnExist: true, force: false })
        const [srcStat, dstStat] = await Promise.all([dirFootprint(p.root), dirFootprint(staging)])
        if (srcStat.files !== dstStat.files || srcStat.bytes !== dstStat.bytes) {
          const mismatch = new Error(`跨盘复制校验不一致：源 ${srcStat.files} 个文件/${srcStat.bytes} 字节，副本 ${dstStat.files} 个文件/${dstStat.bytes} 字节`)
          mismatch.code = 'EXDEV_COPY_MISMATCH'
          throw mismatch
        }
        await rename(staging, target)
        copied = true
        try {
          await rm(p.root, { recursive: true, force: true })
        } catch (rmErr) {
          return {
            ok: false,
            code: String(rmErr?.code ?? 'EXDEV_RM'),
            movedTo: target,
            halfMoved: true,
            why: `已复制到 ${target}，但旧目录删除失败（${String(rmErr?.code ?? rmErr?.message ?? rmErr)}）；旧档可能只剩一部分，这次不再自动重试。`,
          }
        }
        await carryKeys(target, p.root, opts.log)
        await writeResetMark(p.root, { at: new Date().toISOString(), movedTo: target })
        return { ok: true, movedTo: target, why: '跨盘，已复制后清空', carried: CARRIED, deleted: doomed.files, deletedTruncated: doomed.truncated }
      } catch (err2) {
        if (!copied) await rm(staging, { recursive: true, force: true }).catch(() => {})
        return {
          ok: false,
          code: String(err2?.code ?? code),
          movedTo: copied ? target : '',
          ...(copied ? { halfMoved: true } : {}),
          why: copied
            ? `已复制到 ${target}，但后续收尾失败：${String(err2?.message ?? err2)}`
            : `跨盘复制失败：${String(err2?.message ?? err2)}`,
        }
      }
    }
    return { ok: false, code, movedTo: '', why: hint }
  }
}

/** 跨盘复制前后的文件数/字节数校验，防止把半截副本当成功。 */
async function dirFootprint(dir) {
  const out = { files: 0, bytes: 0 }
  async function walk(abs) {
    const entries = await readdir(abs, { withFileTypes: true })
    for (const ent of entries) {
      const child = join(abs, ent.name)
      if (ent.isDirectory()) await walk(child)
      else {
        const st = await stat(child).catch(() => null)
        if (st?.isFile()) {
          out.files += 1
          out.bytes += st.size
        }
      }
    }
  }
  await walk(dir)
  return out
}

/** 执行 rm 前给人看的清单：相对路径、排序、截断时带总数（2026-12-14，用户 m01547）。 */
async function listFilesForDelete(dir, limit = 200) {
  const files = []
  let total = 0
  async function walk(abs, rel) {
    let entries = []
    try {
      entries = await readdir(abs, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const ent of entries) {
      const childAbs = join(abs, ent.name)
      const childRel = rel ? `${rel}/${ent.name}` : ent.name
      if (ent.isDirectory()) await walk(childAbs, childRel)
      else {
        total += 1
        if (files.length < limit) files.push(childRel)
      }
    }
  }
  await walk(dir, '')
  return { files, total, truncated: total > files.length }
}
