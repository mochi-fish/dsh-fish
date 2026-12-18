/**
 * filelock.js —— 跨进程文件锁（2026-10-29 m02162；2026-12-18 审计 G04-07 提到顶层复用）
 *
 * 原来只住在 tenant.js：占用权解决不了两个实例同时启动，所以用 `wx` 独占创建一把锁。
 * 2026-12-18 审计 G04-07 指出事件流追加也只靠进程内队列，故把实现提到独立模块，
 * tenant / store 共用同一份。
 *
 * 取舍：
 *   - 不引依赖（零依赖铁律），只用 `wx` + mtime 判陈旧。
 *   - 等不到就**不硬建**（返回 locked:false），交给调用方决定要不要只读复用。
 *   - 接管陈旧锁前先 rename 到唯一名字再核对 mtime，绝不误删新鲜锁（G03-01，2026-12-18）。
 */

import { promises as fs } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

export const LOCK_TTL_MS = 30_000

export async function withFileLock(file, fn, { ttl = LOCK_TTL_MS, timeout = 8_000, wait = 40, mkdir = true, heartbeat = true } = {}) {
  const started = Date.now()
  const token = randomUUID()
  // 调用方已经建好目录时可传 mkdir:false（如 store.appendLine，前面刚过 ensureDir），
  // 免得一次追加多出一次 mkdir 调用（append-failure 的瞬时失败重试用例在数调用次数）。
  if (mkdir) {
    try { await fs.mkdir(dirname(String(file)), { recursive: true }) } catch { /* 建不出来就让 open 去报 */ }
  }
  for (;;) {
    let fh = null
    try {
      fh = await fs.open(file, 'wx')
      await fh.writeFile(JSON.stringify({ pid: process.pid, at: Date.now(), token }))
      break
    } catch (err) {
      // issue #37：Windows 上文件正在被删除时，`open(file,'wx')` 返回 EPERM 而不是
      // EEXIST。以前这会直接抛出去，ensureTalkSession 接住就返回「建会话的锁没拿到」，
      // 这一次换会话就此失败；`test/tenant.test.mjs` 那条偶发红也是同一个原因。
      //
      // EPERM 不作为锁存在或陈旧的证据，只在 win32 上限时重试；
      // POSIX 上通常是真正的权限错误，仍原样抛出（issue #37）。
      if (err?.code === 'EPERM' && process.platform === 'win32') {
        if (Date.now() - started > timeout) throw err
        await new Promise((r) => setTimeout(r, wait))
        continue
      }
      if (err?.code !== 'EEXIST') throw err
      // 锁文件的 mtime 太老 = 上一任进程死在临界区里了（没来得及 unlink），直接接管。
      //
      // 接管必须是原子的（2026-12-07，审查报告 P1-10）：先 stat 再 unlink 的写法里，
      // 两步之间别的实例可能刚把锁释放、又有一条新的进来建出一把**新鲜**的锁，
      // 这一下 unlink 就把活人的锁删了——两边都以为自己拿到了，同时进临界区。
      // rename 到唯一名字是原子的：只有一个实例搬得动，其余只会拿到 ENOENT。
      try {
        const st = await fs.stat(file)
        if (Date.now() - st.mtimeMs > ttl) {
          const tomb = `${file}.${process.pid}.${Date.now().toString(36)}.${token.slice(0, 8)}.stale`
          await fs.rename(file, tomb)
          // 2026-12-18（审计 G03-01）：stat 与 rename 之间仍可能换锁——持有者刚释放、
          // 另一实例随即建出一把新锁，上面的 rename 会把新鲜锁搬走。搬到唯一 tomb 后
          // 立刻核对它自己的 mtime：仍陈旧才删；是新鲜的就在锁名空缺时原样放回（用
          // link 独占恢复，绝不覆盖别人刚建的锁），并当作这次没抢到。
          let fresh = false
          try {
            const tst = await fs.stat(tomb)
            fresh = Date.now() - tst.mtimeMs <= ttl
          } catch { /* tomb 不见了：按已搬走处理 */ }
          if (fresh) {
            try {
              await fs.link(tomb, file)
              await fs.unlink(tomb).catch(() => {})
            } catch {
              // 锁名已被别人占住（或放不回去）：不覆盖新锁，也不删 tomb，留给事后核对。
            }
          } else {
            await fs.rm(tomb, { force: true }).catch(() => {})
          }
        }
      } catch {
        // ENOENT 可能是其他实例已释放、或陈旧锁刚被别人搬走；检查失败不等于锁已陈旧。
        // 搬不走也必须经过下方的超时与退避，避免持续占用文件系统。
      }
      if (Date.now() - started > timeout) {
        return { ok: false, locked: false, why: '另一个实例正在使用这份文件，等了 8 秒还没交还' }
      }
      await new Promise((r) => setTimeout(r, wait))
    } finally {
      if (fh) await fh.close().catch(() => {})
    }
  }
  // 临界区可能超过 ttl（重建索引、导入大文件）。光写一次 at 不够，别的实例会在
  // 30 秒后把活人的锁当陈旧锁搬走；隔一会儿刷一次 mtime。释放时也只删自己那把，
  // 防止锁已经被接管后，把别人的锁删掉。（2026-12-08，审计）
  // 短临界区（如事件流追加）可传 heartbeat:false：几十毫秒内就结束，
  // 不值得每 10 秒起一个定时器，也避免停用时被还没结束的追加挂着。
  const beat = heartbeat
    ? setInterval(() => {
      const now = new Date()
      fs.utimes(file, now, now).catch(() => {})
    }, Math.max(1000, Math.floor(ttl / 3)))
    : null
  beat?.unref?.()
  try {
    return await fn()
  } finally {
    if (beat) clearInterval(beat)
    try {
      const cur = JSON.parse(await fs.readFile(file, 'utf8'))
      if (cur?.token === token) await fs.unlink(file)
    } catch {
      // 锁已经不在（被接管/已释放），不要盲删。
    }
  }
}
