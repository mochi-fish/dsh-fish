/**
 * rename.js —— 同步改名带短重试（2026-12-18，审计 G30-02）。
 *
 * Windows 上目标文件正被宿主、杀软或同步盘读着时，renameSync 会偶发
 * EPERM/EACCES/EBUSY/ENOTEMPTY。store.writeAtomic 早已有同样的退避重试，
 * 其余直接 renameSync 的落盘点也要走同一套节奏，否则会出现「写都成功、
 * 就差最后一步被吞掉」的丢记录。
 */
import fs from 'node:fs'

const RENAME_WAIT = [0, 20, 60, 120, 240]
const RENAME_RETRY = new Set(['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'])
const sleepCell = new Int32Array(new SharedArrayBuffer(4))

function pause(ms) {
  if (ms > 0) Atomics.wait(sleepCell, 0, 0, ms)
}

/** 从 from 改名到 to；短暂占用按 [0, 20, 60, 120, 240]ms 重试，最终失败原样抛出。 */
export function retryRenameSync(from, to, waits = RENAME_WAIT) {
  let lastErr
  for (let i = 0; i < waits.length; i++) {
    pause(waits[i])
    try {
      fs.renameSync(from, to)
      return
    } catch (err) {
      lastErr = err
      if (!RENAME_RETRY.has(String(err?.code ?? '')) || i === waits.length - 1) throw err
    }
  }
  throw lastErr
}
