// @ts-check
/**
 * derivecache.js —— 把 `deriveSelf()` 的结果存一份到磁盘（2026-12-06，issue #184）
 *
 * 为什么单独一个文件，不写进 derive.js：
 * `derive.js` 的头部写着「不写盘、不缓存、不读环境变量」——那条守的是「派生是
 * 纯函数」。磁盘缓存不该长在派生里：`derive.js` 只留一个挂钩
 * （`setDeriveDiskCache`），真正的读写都在这个文件里。把这一行挂钩删掉，派生
 * 照常跑，只是每次从零算。
 *
 * 为什么能安全地存：文件里存的是 `deriveSelf()` 自己算出来的 key（事件内容指纹
 * ＋周期天数＋代称＋五分钟时间桶）。读回来第一件事就是拿当前 key 跟它对比，
 * 对不上整份不用。宁可重算一次，也不能把「昨天的她」当今天显示。
 *
 * 为什么版本号写死在这里：派生逻辑变了（比如多算了一类疤），旧报告就不能再用。
 * 这个数不跟插件版本走——插件发一个只改文档的版本，缓存本来还是对的；反过来
 * 改了派生却没发版，这里也必须手动加一。
 *
 * 失败哲学：读不到、读坏了、写不进去，一律当没有。缓存是加速，不是真相。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 缓存格式。派生结构或含义变了就 +1。
 * 第 2 版重算引文影响过的自述；第 3 版 voice 文本派生时过 guard（审计 G17-01），
 * 旧的派生缓存里可能还留着没清洗的评论，必须作废重算。
 */
export const DERIVE_CACHE_FORMAT = 3

/** 文件名放在数据目录根下，跟 events.jsonl、state.json 同一层。 */
export const DERIVE_CACHE_FILE = 'derive-cache.json'

/** 一秒内只落一次盘：首屏那几条路由会连着 miss 好几个不同的 key，没必要逐个写。 */
const SAVE_MIN_INTERVAL_MS = 1000

/** 防御性上限：真出现超大模型就当没算出来，不往盘上扔。 */
const SAVE_MAX_BYTES = 8 * 1024 * 1024

/**
 * 给 `deriveSelf()` 装一个磁盘缓存。
 *
 * @param {string} root 数据目录（`~/.dsh-fish` 或测试里的临时目录）
 * @param {{ log?: ((msg: string) => void) | null }} [opts]
 * @returns {{ file: string, load: (key: string) => any, save: (key: string, model: any) => void, clear: () => void }}
 */
export function installDeriveCache(root, { log = null } = {}) {
  const dir = String(root ?? '').trim()
  const file = dir ? join(dir, DERIVE_CACHE_FILE) : ''
  /** @type {(msg: string) => void} */
  const say = typeof log === 'function' ? log : () => {}
  if (!file) return { file: '', load: () => null, save: () => {}, clear: () => {} }

  let warned = false
  /** @param {string} why */
  const warnOnce = (why) => {
    if (warned) return
    warned = true
    say(`派生缓存没写成（不影响结果，只是下次还要重算）：${why}`)
  }

  /** 待写的那一份（同一时刻最多一份）。 */
  /** @type {{ key: string, text: string } | null} */
  let pending = null
  let scheduled = false
  /** @type {any} */
  let timer = null
  let lastKey = ''
  let lastAt = 0

  /** 落盘：先写一个只有本进程会用的临时名，再改名顶上。 */
  const writeOnce = (text) => {
    const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`
    try {
      writeFileSync(tmp, text, 'utf8')
      // Windows 上杀毒/索引服务偶尔正占着目标文件，rename 会 EPERM/EBUSY；
      // 重试两次再退成直接写——缓存能少一份，不该让这次落盘整个失败。
      for (let i = 0; ; i++) {
        try {
          renameSync(tmp, file)
          return
        } catch (err) {
          const code = String(/** @type {any} */ (err)?.code ?? '')
          if (i >= 2 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err
        }
      }
    } catch (err) {
      try {
        writeFileSync(file, text, 'utf8')
        return
      } catch {
        try { unlinkSync(tmp) } catch { /* 没有就没有 */ }
        throw err
      }
    }
  }

  const flush = () => {
    scheduled = false
    timer = null
    const job = pending
    pending = null
    if (!job) return
    try {
      // 数据目录已经不在（被删/测试收尾清掉了）就别为了缓存把它重新建回来。
      if (!existsSync(dir)) return
      mkdirSync(dir, { recursive: true })
      writeOnce(job.text)
      lastKey = job.key
      lastAt = Date.now()
    } catch (err) {
      warnOnce(String(err?.message ?? err))
    }
  }

  return {
    file,

    /**
     * @param {string} key 当前这次派生算出来的 key
     * @returns {any} 命中返回缓存里的模型；任何不对都返回 null
     */
    load(key) {
      try {
        const obj = JSON.parse(readFileSync(file, 'utf8'))
        if (!obj || obj.fmt !== DERIVE_CACHE_FORMAT) return null
        if (String(obj.key ?? '') !== key) return null
        const model = obj.model
        if (!model || typeof model !== 'object' || typeof model.day !== 'number') return null
        return model
      } catch {
        return null
      }
    },

    /**
     * 写回：不在请求路径上做 IO，攒到下一个 tick 再落盘。
     * @param {string} key
     * @param {any} model
     */
    save(key, model) {
      if (!model || key === lastKey) return
      let text = ''
      try {
        text = JSON.stringify({ fmt: DERIVE_CACHE_FORMAT, key, at: Date.now(), model })
      } catch {
        return
      }
      if (text.length > SAVE_MAX_BYTES) return
      pending = { key, text }
      if (scheduled) return
      scheduled = true
      const wait = Math.max(0, SAVE_MIN_INTERVAL_MS - (Date.now() - lastAt))
      timer = /** @type {any} */ (setTimeout(flush, wait))
      // 测试进程/短命进程不该因为一个缓存文件而不肯退出。
      if (typeof timer?.unref === 'function') timer.unref()
    },

    clear() {
      pending = null
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      scheduled = false
      lastKey = ''
      lastAt = 0
      try {
        unlinkSync(file)
      } catch {
        /* 没有就没有 */
      }
    },
  }
}
