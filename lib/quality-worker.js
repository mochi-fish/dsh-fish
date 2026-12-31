/**
 * quality-worker.js —— 「稳定」在别的线程上量的那一半。
 *
 * 为什么要有它：把全本算一遍，账本几千条时要一两秒。后台算的时候哪怕中间让出事件循环，
 * 主线程照样被一段段噎住——设置页那七秒里点别的页签要多等 200–300ms（issue #184 第四条，
 * 外部报告逐项拆开量过）。整件事交给这里之后，主线程只把事件流递过来、把几个数收回去。
 *
 * 边界：它只算数、不落盘；`stability()` 顺手记的缓存只在这个线程里，用完就跟着线程一起没了，
 * 真正给页面用的缓存和 `computing` 那把闸都在主线程那边。
 *
 * 失败怎么办：出错就把原因发回去，主线程收到后退回本进程的路径重算，
 * 结果一样，只是慢——这段产出只进缓存，退回不影响正确性。
 *
 * 溯源：（2026-12-04，issue #184；主线程那侧见 lib/quality.js 的 measureInWorker）
 */

import { parentPort } from 'node:worker_threads'
import { stability } from './quality.js'

parentPort?.on('message', (msg) => {
  try {
    parentPort?.postMessage({ ok: true, result: stability(msg?.events ?? [], msg?.opts ?? {}, msg?.ablate ?? {}) })
  } catch (e) {
    parentPort?.postMessage({ ok: false, why: String(e?.message || e) })
  }
})
