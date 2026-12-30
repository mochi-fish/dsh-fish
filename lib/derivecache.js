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

import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { retryRenameSync } from './rename.js'

/**
 * 缓存格式。派生结构或含义变了就 +1。
 * 第 2 版重算引文影响过的自述；第 3 版 voice 文本派生时过 guard（审计 G17-01），
 * 旧的派生缓存里可能还留着没清洗的评论，必须作废重算。
 * 第 4 版去掉 beliefs/faded 的重复序列化（审计 G33 O-03），旧缓存整份作废重算。
 * 第 5 版（issue #269）系统标签块不再算她听过的话，旧的派生缓存里可能还留着它，必须作废重算。
 * 第 6 版（2026-12-27，用户 m00063）认错计数补同族词根并排除引文与否定转述，旧缓存里的 corrected 要重算。
 */
export const DERIVE_CACHE_FORMAT = 6

/** 文件名放在数据目录根下，跟 events.jsonl、state.json 同一层。 */
export const DERIVE_CACHE_FILE = 'derive-cache.json'

/** 一秒内只落一次盘：首屏那几条路由会连着 miss 好几个不同的 key，没必要逐个写。 */
const SAVE_MIN_INTERVAL_MS = 1000

/** 防御性上限：真出现超大模型就当没算出来，不往盘上扔。 */
const SAVE_MAX_BYTES = 8 * 1024 * 1024

/**
 * 写盘前去掉同一个数组的重复序列化（审计 G33 O-03）。
 *
 * `model.beliefs` 与 `model.ranked` 是同一个数组，`model.faded` 是 `ranked` 的子集
 * （同一批对象引用）。都不删字段、不改值，只把引用关系记进 `__refs`，读盘时照原样接回去：
 * beliefs 直接指回 ranked，faded 按索引从 ranked 取回同一批对象，顺序不变。
 * 不是这种形状的 model（外部手写、旧结构）原样保存，load 也原样读回。
 *
 * @param {any} model
 * @returns {any}
 */
export function packModel(model) {
  if (!model || typeof model !== 'object' || Array.isArray(model)) return model
  const ranked = model.ranked
  if (!Array.isArray(ranked)) return model
  const out = { ...model }
  /** @type {Record<string, any>} */
  const refs = {}
  if (model.beliefs === ranked) {
    delete out.beliefs
    refs.beliefs = 'ranked'
  }
  if (Array.isArray(model.faded)) {
    const idx = []
    let start = 0
    let ok = true
    for (const b of model.faded) {
      const i = ranked.indexOf(b, start)
      if (i < 0) { ok = false; break }
      idx.push(i)
      start = i + 1
    }
    if (ok) {
      delete out.faded
      refs.faded = idx
    }
  }
  if (Object.keys(refs).length) out.__refs = refs
  return out
}

/**
 * load 时把 packModel 收走的引用关系接回来。
 *
 * @param {any} raw
 * @returns {any}
 */
export function unpackModel(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const out = { ...raw }
  const refs = out.__refs
  delete out.__refs
  if (!refs || typeof refs !== 'object' || !Array.isArray(out.ranked)) return out
  if (refs.beliefs === 'ranked') out.beliefs = out.ranked
  if (Array.isArray(refs.faded)) {
    out.faded = refs.faded
      .filter((i) => Number.isInteger(i) && i >= 0 && i < out.ranked.length)
      .map((i) => out.ranked[i])
  }
  return out
}

/** 以 stat 拼出解析缓存的版本号；外部改文件、rename 顶上都会换版本。 */
function parseVersion(st) {
  return `${st.dev}:${st.ino}:${st.ctimeMs}:${st.mtimeMs}:${st.size}`
}

/**
 * 给 `deriveSelf()` 装一个磁盘缓存。
 *
 * @param {string} root 数据目录（`~/.dsh-fish` 或测试里的临时目录）
 * @param {{ log?: ((msg: string) => void) | null, debug?: ((msg: string) => void) | null }} [opts]
 * @returns {{ file: string, load: (key: string) => any, save: (key: string, model: any) => void, clear: () => void }}
 */
export function installDeriveCache(root, { log = null, debug = null } = {}) {
  const dir = String(root ?? '').trim()
  const file = dir ? join(dir, DERIVE_CACHE_FILE) : ''
  /** @type {(msg: string) => void} */
  const say = typeof log === 'function' ? log : () => {}
  /** @type {(msg: string) => void} */
  const dbg = typeof debug === 'function' ? debug : () => {}
  if (!file) return { file: '', load: () => null, save: () => {}, clear: () => {} }

  let warned = false
  /** @param {string} why */
  const warnOnce = (why) => {
    if (warned) return
    warned = true
    say(`派生缓存没写成（不影响结果，只是下次还要重算）：${why}`)
  }

  /** 待写的那一份（同一时刻最多一份）。 */
  /** @type {{ key: string, model: any } | null} */
  let pending = null
  let scheduled = false
  /** @type {any} */
  let timer = null
  let lastKey = ''
  let lastAt = 0
  // 上一次拼加写花了多久。账本大了一次要几十毫秒，见 save 里怎么错开。
  let lastCost = 0
  /**
   * 最近一次整份解析的结果（审计 G33 O-04）。
   * 文件没变（stat 版本一致）且问的是同一个 key 时直接返回，不再同步重读重解析；
   * 读失败也按同一个版本记住 null，免得同一个坏文件每次 miss 都再解析一遍。
   * @type {{ version: string, key: string, model: any } | null}
   */
  let parsed = null

  /** 落盘：先写一个只有本进程会用的临时名，再改名顶上。 */
  const writeOnce = (text) => {
    const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.tmp`
    try {
      writeFileSync(tmp, text, 'utf8')
      // Windows 上杀毒/索引服务偶尔正占着目标文件：统一走带退避的重试；
      // 仍失败就放弃这次落盘并清掉临时文件——不能退成直接覆写：reader 并发读到半截 JSON，
      // 进程中途退出也会把目标文件留成坏的（2026-12-18 审计 G10-05）。
      retryRenameSync(tmp, file)
    } catch (err) {
      try { unlinkSync(tmp) } catch { /* 没有就没有 */ }
      throw err
    }
  }

  const flush = () => {
    scheduled = false
    timer = null
    const job = pending
    pending = null
    if (!job || job.key === lastKey) return
    const started = Date.now()
    try {
      // 数据目录已经不在（被删/测试收尾清掉了）就别为了缓存把它重新建回来。
      if (!existsSync(dir)) return
      mkdirSync(dir, { recursive: true })
      const text = JSON.stringify({ fmt: DERIVE_CACHE_FORMAT, key: job.key, at: started, model: packModel(job.model) })
      // 按 UTF-8 字节数算：中文一个字占 3 字节，按 UTF-16 码元算会把 8MB 上限放大 3 倍。
      if (Buffer.byteLength(text, 'utf8') > SAVE_MAX_BYTES) {
        // 超过上限以前直接静默 return：大模型永远没缓存，日志里也看不出为什么（审计 G33 O-10）
        warnOnce('模型超过缓存上限（8MB 字节），磁盘缓存未写入')
        return
      }
      writeOnce(text)
      lastKey = job.key
      lastAt = Date.now()
      // 文件刚被自己换过，下一次 load 必须重新看盘
      parsed = null
    } catch (err) {
      warnOnce(String(err?.message ?? err))
    } finally {
      lastCost = Date.now() - started
    }
  }

  return {
    file,

    /**
     * @param {string} key 当前这次派生算出来的 key
     * @returns {any} 命中返回缓存里的模型；任何不对都返回 null
     */
    load(key) {
      let st
      try {
        st = statSync(file)
      } catch {
        parsed = null
        lastKey = ''
        return null
      }
      const version = parseVersion(st)
      if (parsed && parsed.version === version && parsed.key === key) return parsed.model
      /** @type {any} */
      let model = null
      try {
        const obj = JSON.parse(readFileSync(file, 'utf8'))
        if (!obj || obj.fmt !== DERIVE_CACHE_FORMAT) {
          lastKey = ''
          dbg(`派生缓存格式不符（fmt=${obj?.fmt}，当前 ${DERIVE_CACHE_FORMAT}），重算`)
        } else if (String(obj.key ?? '') !== key) {
          dbg('派生缓存 key 不匹配，重算')
        } else {
          const unpacked = unpackModel(obj.model)
          // 手改/截断但 JSON 还合法的缓存不能直接交出去：调用方会访问 beliefs.push 之类
          // 直接抛错。至少核对派生结果的关键结构（2026-12-18 审计 G10-05）。
          if (!unpacked || typeof unpacked !== 'object' || Array.isArray(unpacked)
            || !Number.isFinite(unpacked.day) || !Number.isFinite(unpacked.growthDays)
            || !Array.isArray(unpacked.beliefs) || !Array.isArray(unpacked.beliefsHistory)
            || !unpacked.facts || typeof unpacked.facts !== 'object' || Array.isArray(unpacked.facts)) {
            lastKey = ''
            dbg('派生缓存结构不对（缺 day），重算')
          } else {
            model = unpacked
          }
        }
      } catch (err) {
        // 文件被删或读坏后，同 key 的下一次 save 不能再被 lastKey 挡住，否则缓存永不修复。
        lastKey = ''
        dbg(`派生缓存读失败（${String(err?.code ?? err?.message ?? err)}），重算`)
      }
      parsed = { version, key, model }
      return model
    },

    /**
     * 写回：不在请求路径上做 IO，攒到后面再拼、再落盘。
     *
     * 2026-12-30：连 `JSON.stringify` 也挪到后面。原来每派生一次就当场拼一遍整份模型
     * （两万条事件时一次四十多毫秒），一秒内连着几次，前面几份拼完就扔。模型算完就定稿、
     * 没人再改，晚一点拼是同一份字。上一次花得久，就多等一会儿再写，让开正在回话的这一趟；
     * 等的这一两秒里进程没了，只是下次启动多算一遍。
     * @param {string} key
     * @param {any} model
     */
    save(key, model) {
      if (!model || key === lastKey) return
      pending = { key, model }
      if (scheduled) return
      scheduled = true
      const wait = Math.max(lastCost * 20, SAVE_MIN_INTERVAL_MS - (Date.now() - lastAt))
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
      parsed = null
      try {
        unlinkSync(file)
      } catch {
        /* 没有就没有 */
      }
    },
  }
}
