/**
 * bili.js —— B 站只读客户端（她"刷站"的唯一入口）
 *
 * 为什么不用第三方库：插件不能有 dependencies（避坑指南：多装一个包就可能把旧核心包拖进来）。
 * 所以这里只用 Node 内置的 fetch + crypto + zlib。
 *
 * 实测结论（2026-10-22 在本机逐条探过，见维护者本地的探测脚本（没随仓库发布））：
 *   ✅ 无需登录：popular / ranking / view / reply(type=1&oid=aid) / tags / related
 *                / popular/precious / 弹幕 xml(oid=cid, deflate-raw)
 *   ⚠️ 需 wbi 签名：search/**、space/**、player/wbi/v2
 *        —— 不签名会拿到 -412「request was banned」；签名后**不带 cookie 也能用**
 *   ⚠️ 需 buvid：/x/frontend/finger/spi 拿 buvid3/buvid4，带上能显著降低被风控概率
 *   ❌ 需登录：字幕（AI 字幕）、AI 总结、空间页 arc/search、历史/收藏
 *        —— 所以 P2 **不依赖字幕**，她"看视频"靠的是 标题/简介/标签/热评/弹幕
 *
 * 设计约束：
 *   1. **永不抛出**。任何方法都返回 { ok, data, code, message }。一次失败不能污染唤醒流程。
 *   2. **限流**。串行 + 最小间隔（默认 800ms + 0–500ms 抖动，设置页可调），
 *      避免把本机 IP 刷成 -412。机房 IP 需要更慢——所以间隔不写死。
 *   3. **风控熔断**（issue #5 重做）。读/写两级分开，读 60 秒起、写 5 分钟起，
 *      连续复发才翻倍；**只关自己那一级**。签名接口的 -412 先当"密钥过期"重试一次，
 *      仍失败才算真风控。以前是一刀切 30 分钟全局冷却，一次偶发失败能把插件打死半天。
 *   4. **不下载视频**。只读元数据与文本——没有版权面，也不需要 1GB 转写模型。
 */

import { createHash } from 'node:crypto'
import { inflateRawSync, inflateSync, gunzipSync } from 'node:zlib'

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

const API = 'https://api.bilibili.com'

/**
 * 登录态只发往 `https://api.bilibili.com`（README「登录与 Cookie 隐私边界」写的就是这一处）。
 *
 * 2026-12-06（issue #211）：以前 raw() 对任何地址都默认带 cookie，resolveUrl 又只看 `^https?://`，
 * 于是她「看一个链接」，那个主机就收到整串 SESSDATA / bili_jct。现在按地址判：
 * 不是 https、主机不是 api.bilibili.com、带了非默认端口，一律不带（连匿名 buvid 也不带）。
 * 现有的请求里只有字幕轨（hdslb.com）和短链（b23.tv）因此不再带 cookie，这两处本来就不需要登录态。
 */
export function cookieAllowed(url) {
  let u
  try { u = new URL(String(url ?? '')) } catch { return false }
  return u.protocol === 'https:' && u.hostname === 'api.bilibili.com' && u.port === ''
}

/**
 * resolveUrl 肯去打开的主机：B 站自己的短链和页面（issue #211）。
 * 别的地址里没有 BV 号就不联网，直接说不是 B 站的链接——
 * 不替她去请求任意主机（本机、内网、第三方页面都算）。
 */
export function biliLinkHost(url) {
  let u
  try { u = new URL(String(url ?? '')) } catch { return false }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
  if (u.username || u.password || u.port !== '') return false
  const h = u.hostname
  return h === 'b23.tv' || h === 'bili2233.cn' || h === 'bilibili.com' || h.endsWith('.bilibili.com')
}

/** wbi 混淆表（B 站前端写死的常量，不是密钥） */
const MIXIN = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61,
  26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36,
  20, 34, 44, 52,
]

/** 这些返回码代表"被风控了"，不是"接口坏了" */
const RISK_CODES = new Set([-352, -412, -509])

/**
 * 风控熔断（issue #5 重做，2026-10-28）。
 *
 * 原来的写法是**全局一个 30 分钟闸**：任何一次 -412 就把所有接口一起关掉。
 * 在机房 IP / 无 cookie 的场景下，搜索这类"本来就容易 -412"的接口只要踩一次，
 * 接下来的热门、看视频、看画面、写评论全被挡在门外半小时——
 * 一次偶发失败被放大成"插件半小时不干活"。issue #5 报的就是这个。
 *
 * 现在分两级，且**只关自己那一级**：
 *   - 读：起点 60 秒，连续复发翻倍，上限 10 分钟。读请求不该被一次失手打死。
 *   - 写：起点 5 分钟，翻倍，上限 30 分钟。写被风控的代价高，保守些。
 * 任意一次同类请求成功就把该级的连击计数清零——"恢复正常"要能被感知到。
 */
const RISK_READ_BASE_MS = 60_000
const RISK_READ_MAX_MS = 10 * 60_000
const RISK_WRITE_BASE_MS = 5 * 60_000
const RISK_WRITE_MAX_MS = 30 * 60_000

function freshRisk() {
  return { until: 0, streak: 0 }
}
const RISK = { read: freshRisk(), write: freshRisk() }

/**
 * 熔断的日志出口（2026-11-20，用户 m03134 第 12 轮）。
 *
 * 熔断发生在模块层、早于 `createClient`，所以拿不到任何 logger：一次 -412 之后
 * 「读接口关了 60 秒」在日志里一个字都没有，用户只看到「她今天没动静」，
 * 和「她不想说话」「设置没开」长得一样。这里留一个可注入的出口，
 * 由 `createClient` 建的时候接一次（谁最后建就记到哪条日志上）。
 */
let riskLog = () => {}

/** 接上熔断的日志出口：`fn(level, message)`，level 为 'warn' | 'info'。 */
export function setRiskLog(fn) {
  riskLog = typeof fn === 'function' ? fn : () => {}
}

/**
 * 请求节奏（issue #5 第二条诉求：间隔可配置）。
 *
 * 放在模块级而不是 createClient 的参数里：客户端被 look / watch / scheduler /
 * comment / video 等七八处各自 new 出来，逐个传参会漏（漏一处就是固定 800ms）。
 * 启动时由 index.js 读设置调一次 setPacing，**所有**客户端跟着变。
 */
const PACE = { minIntervalMs: 800, jitterMs: 500 }
// issue #67：排队状态提到模块级。翻视频、查回复、看画面各自 new 一个 client，
// 原来各排各的，等于没排队；现在共用一条链。
const PACE_STATE = { lastReq: 0, chain: Promise.resolve() }

/**
 * 弹幕解压的上限（2026-12-07，用户 m03116）。
 *
 * 弹幕接口是公开的，返回的是 deflate 压缩流；解压前看不出它有多大，
 * 一个几百 KB 的压缩包能解出几个 GB 把主线程卡死。热门视频的全部弹幕
 * 实测也就几 MB，16 MB 留足余量；超了就把这一份当成「读不了」报出来。
 */
const DANMAKU_MAX_BYTES = 16 * 1024 * 1024

/**
 * 坏值一律回默认，**绝不当成 0**：0 间隔等于把限速关掉，是最危险的错值。
 * null / '' 也算坏值（Number(null) === 0，不特判就会静默变成不限速）。
 */
function paceNum(v, dflt) {
  if (v === null || v === undefined || v === '') return dflt
  const n = Number(v)
  return Number.isFinite(n) ? n : dflt
}

export function setPacing(o = {}) {
  PACE.minIntervalMs = Math.max(200, Math.min(120_000, paceNum(o.minIntervalMs, 800)))
  PACE.jitterMs = Math.max(0, Math.min(60_000, paceNum(o.jitterMs, 500)))
}

export function getPacing() {
  return { ...PACE }
}

/** 测试用：清掉熔断状态 */
export function resetRisk() {
  RISK.read = freshRisk()
  RISK.write = freshRisk()
}

/** @param {'read'|'write'} kind */
export function inCooldown(kind = 'read', now = Date.now()) {
  const r = RISK[String(kind) === 'write' ? 'write' : 'read']
  return now < r.until
}

/** 记一次风控命中，返回本次冷却时长（毫秒） */
function noteRisk(kind, now) {
  const k = kind === 'write' ? 'write' : 'read'
  const r = RISK[k]
  r.streak = Math.min(20, r.streak + 1)
  const base = k === 'write' ? RISK_WRITE_BASE_MS : RISK_READ_BASE_MS
  const cap = k === 'write' ? RISK_WRITE_MAX_MS : RISK_READ_MAX_MS
  const ms = Math.min(cap, base * 2 ** (r.streak - 1))
  r.until = now + ms
  // 2026-11-20（用户 m03134 第 12 轮）：这一行以前没有——命中风控后所有读/写
  // 都被静默挡在门外，日志里看不出「刚才被挡过、什么时候恢复」。
  riskLog('warn', `${k === 'write' ? '写' : '读'}接口被风控（连击 ${r.streak} 次），暂停 ${fmtWait(ms)}`)
  return ms
}

/** 一次成功就说明已经恢复，连击清零 */
function noteOk(kind) {
  const r = RISK[kind === 'write' ? 'write' : 'read']
  const wasBlocked = r.streak > 0 || r.until > 0
  r.streak = 0
  r.until = 0
  // 只在真的从冷却里回来时记一行：正常请求每一次都记会把日志刷满。
  if (wasBlocked) riskLog('info', `${kind === 'write' ? '写' : '读'}接口恢复了`)
}

/** 冷却多久（给日志/提示用，0 = 没在冷却） */
export function cooldownLeft(kind = 'read', now = Date.now()) {
  const r = RISK[String(kind) === 'write' ? 'write' : 'read']
  return Math.max(0, r.until - now)
}

/**
 * 内存里还剩多久（毫秒）。给观测台用：这一层是进程内的，重启就没了，
 * 和 risk.js 落盘的那份是两个口径，界面要把两句话分开说。
 */
export function memoryCooldown(now = Date.now()) {
  return {
    readMs: Math.max(0, RISK.read.until - now),
    writeMs: Math.max(0, RISK.write.until - now),
    readStreak: RISK.read.streak,
    writeStreak: RISK.write.streak,
  }
}

const fmtWait = (ms) => (ms >= 60_000 ? `${Math.ceil(ms / 60_000)} 分钟` : `${Math.ceil(ms / 1000)} 秒`)

/**
 * wbi 签名密钥：从 nav 接口的 img_url / sub_url 各取文件名，按 MIXIN 表打成 32 位。
 * @param {string} imgKey
 * @param {string} subKey
 */
export function mixinKey(imgKey, subKey) {
  const s = String(imgKey ?? '') + String(subKey ?? '')
  let out = ''
  for (const i of MIXIN) out += s[i] ?? ''
  return out.slice(0, 32)
}

/**
 * 给参数签名，返回可直接拼到 URL 后面的 query 串。
 * 规则：按键名排序 → 值去掉 !'()* → encodeURIComponent → 拼 mk 后取 md5 → w_rid
 */
export function signQuery(params, mk, wts = Math.floor(Date.now() / 1000)) {
  const all = { ...params, wts }
  const q = Object.keys(all)
    .sort()
    .map((k) => {
      const v = String(all[k] ?? '').replace(/[!'()*]/g, '')
      return `${encodeURIComponent(k)}=${encodeURIComponent(v)}`
    })
    .join('&')
  const w_rid = createHash('md5').update(q + mk).digest('hex')
  return `${q}&w_rid=${w_rid}`
}

/** 弹幕/评论里常见的 HTML 实体 */
export function unescapeHtml(s) {
  // 2026-12-07（审查报告 P1-13）：原来连做五次 replace，`&amp;lt;` 会被解成 `<`——
  // 一次解码变成两次，转义过的标签能穿过 stripEm 的标签过滤。改成一次扫描、只解一层。
  const map = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }
  return String(s ?? '').replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m, k) => map[k] ?? m)
}

/** 搜索结果标题里带 <em class="keyword"> 高亮，去掉标签 */
export function stripEm(s) {
  return unescapeHtml(String(s ?? '').replace(/<[^>]*>/g, ''))
}

/** 秒 → 3:07 / 1:02:03 */
export function fmtDur(sec) {
  const n = Math.max(0, Math.round(Number(sec) || 0))
  const h = Math.floor(n / 3600)
  const m = Math.floor((n % 3600) / 60)
  const s = n % 60
  const pad = (x) => String(x).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/**
 * 解析弹幕 XML（<d p="时间,模式,字号,颜色,时间戳,池,uid,rowid">内容</d>）
 * @returns {{t:number,text:string}[]} 按时间升序
 */
export function parseDanmaku(xml) {
  const out = []
  const re = /<d\s+p="([^"]*)"[^>]*>([\s\S]*?)<\/d>/g
  let m
  while ((m = re.exec(String(xml ?? '')))) {
    const p = m[1].split(',')
    const t = Number(p[0])
    const text = unescapeHtml(m[2]).trim()
    if (!Number.isFinite(t) || !text) continue
    if (text.length > 60) continue
    out.push({ t, text })
  }
  out.sort((a, b) => a.t - b.t)
  return out
}

/**
 * 从一堆弹幕里均匀抽 n 条，返回带时间标签的"观众在第 X 分 Y 秒说"。
 * 为什么不按热度：弹幕没有赞数；均匀采样更接近"真的在看"。
 * 过滤掉纯符号、纯数字、复读机（同一文本出现 >3 次只留一次）。
 */
export function sampleDanmaku(list, n = 8, durationSec = 0) {
  const clean = []
  const seen = new Map()
  for (const d of list) {
    const t = String(d.text ?? '')
    if (!t || /^[\s\p{P}\p{S}\d]+$/u.test(t)) continue
    if (t.length <= 1) continue
    const c = (seen.get(t) ?? 0) + 1
    seen.set(t, c)
    if (c > 3) continue
    clean.push(d)
  }
  if (!clean.length) return []
  const want = Math.max(0, Math.min(Number(n) || 0, clean.length))
  if (!want) return []
  // 按时间分桶，每桶取一条 —— 这样抽出来的是"贯穿全片"的，不是开头挤成一堆
  const dur = Number(durationSec) > 0 ? Number(durationSec) : clean[clean.length - 1].t || 1
  const buckets = Array.from({ length: want }, () => [])
  for (const d of clean) {
    const idx = Math.min(want - 1, Math.floor((d.t / dur) * want))
    buckets[idx].push(d)
  }
  const picked = []
  for (let i = 0; i < want; i++) {
    const b = buckets[i]
    if (!b.length) continue
    // 桶内取中间那条，避开最吵的第一条
    picked.push(b[Math.floor(b.length / 2)])
  }
  // 桶不够（弹幕集中在中间）时用剩下的补满
  if (picked.length < want) {
    for (const d of clean) {
      if (picked.length >= want) break
      if (!picked.includes(d)) picked.push(d)
    }
  }
  return picked.sort((a, b) => a.t - b.t)
}

/**
 * 把 cookie 串整理干净（允许从 Netscape cookies.txt 或 "a=1; b=2" 传入）
 */
export function normalizeCookie(raw) {
  const s = String(raw ?? '').trim()
  if (!s) return ''
  if (s.includes('\t')) {
    const pairs = []
    for (const line of s.split(/\r?\n/)) {
      const rawLine = line.trim()
      // Netscape cookies.txt 把 HttpOnly cookie 写成 `#HttpOnly_.domain...`。
      // 这一行仍是 cookie，不是注释；SESSDATA 常用的就是这种形状。
      const cookieLine = rawLine.startsWith('#HttpOnly_')
        ? rawLine.slice('#HttpOnly_'.length)
        : rawLine
      if (!cookieLine || cookieLine.startsWith('#')) continue
      const p = cookieLine.split('\t')
      // 2026-12-18（审计 G17-03）：导入的 cookies.txt 里可能混着别的域。
      // 以前只取 name=value，不管第一列的域，外域 cookie 会被一起带给 B 站。
      // 只收 bilibili.com 本身及其子域（前导点按 Netscape 写法处理）。
      const host = String(p[0] ?? '').trim().toLowerCase().replace(/^\.+/, '')
      if (host !== 'bilibili.com' && !host.endsWith('.bilibili.com')) continue
      if (p.length >= 7 && p[5]) pairs.push(`${p[5]}=${p[6]}`)
    }
    return pairs.join('; ')
  }
  return s
}

/**
 * 消息中心「@ 我的」一条 → 内部形状。
 *
 * 2026-11-19 实打 `/x/msgfeed/at` 核对过的字段（用户反馈「@ 了看不见正文、也回不了」）：
 * - 正文在 `item.source_content`；`item.desc` 现在不给了，`item.title` 是视频标题。
 * - `item.uri` 已经是 https 视频链接，BV 号从这里取；`item.subject_id` 是 aid。
 * - `item.native_uri` 形如 `bilibili://video/<aid>?page=0&comment_root_id=<楼根>[&comment_secondary_id=<楼中楼>]`：
 *   顶层评论里 @ 时只有 root，且等于 `source_id`；楼中楼里 @ 时 root 是楼根、secondary 是 `source_id`。
 * - `item.business` 是**本地化文案**（中文「评论」），不能拿来判断类型；`item.type` 才是稳定的 `reply`。
 *
 * 单独抽成函数是为了能直接拿一份真实形状喂单测，不用起假服务器。
 */
export function mapMentionItem(it = {}) {
  const item = it?.item ?? {}
  const native = String(item?.native_uri ?? '').trim()
  const q = (name) => {
    const m = new RegExp(`[?&]${name}=(\\d+)`).exec(native)
    return m ? Number(m[1]) : 0
  }
  const sourceId = Number(item?.source_id) || 0
  const secondary = q('comment_secondary_id')
  const uri = String(item?.uri ?? '').trim()
  const bvid = (/\/video\/(BV[0-9A-Za-z]+)/.exec(uri) ?? [])[1] ?? ''
  return {
    id: String(it?.id ?? ''),
    mid: Number(it?.user?.mid) || 0,
    uname: String(it?.user?.nickname ?? it?.user?.uname ?? '').trim(),
    title: String(item?.title ?? '').trim(),
    desc: String(item?.desc ?? '').trim(),
    sourceContent: String(item?.source_content ?? '').trim(),
    type: String(item?.type ?? ''),
    business: String(item?.business ?? '').trim(),
    uri,
    nativeUri: native,
    bvid,
    aid: Number(item?.subject_id) || 0,
    // 被 @ 的那条评论：顶层评论里 @ → root == parent；楼中楼里 @ → root 是楼根、parent 是楼中楼那条。
    rootRpid: q('comment_root_id') || (secondary ? 0 : sourceId),
    parentRpid: secondary || sourceId,
    hideReplyButton: item?.hide_reply_button === true,
    atTime: Number(it?.at_time) || 0,
  }
}

/**
 * playurl 回包里的候选播放地址，按该试的先后排好、去重（issue #228）。
 *
 * B 站同一个回包里常常给好几条镜像：`dash.video[0]` 的 `baseUrl` 是主地址，
 * `backupUrl` 里是别家 CDN（issue #228 贴的回包里一条腾讯云、一条 Akamai）。以前只取 `baseUrl`，
 * 它被拒（Akamai 那条对有的网络固定回 403）时抽帧整次失败，可用的镜像就在同一个回包里。
 *
 * 顺序：dash 的 `baseUrl` / `base_url` → `backupUrl` / `backup_url`；
 * 再是 durl 的 `url` → `backup_url` / `backupUrl`（老格式，只在没有 dash 时有）。
 * 驼峰和下划线两种写法都认（回包里两样常常并列，值一样），重复的只留第一次出现的那个。
 * 只收非空字符串；只看 `video[0]`——后面的是别的清晰度 / 编码，不是同一条流的镜像。
 *
 * @param {any} d playurl 回包的 data
 * @returns {string[]}
 */
export function playurlCandidates(d) {
  const out = []
  const add = (u) => {
    const s = typeof u === 'string' ? u.trim() : ''
    if (s && !out.includes(s)) out.push(s)
  }
  const list = (x) => (Array.isArray(x) ? x : x ? [x] : [])
  const v = d?.dash?.video?.[0]
  if (v) {
    add(v.baseUrl)
    add(v.base_url)
    for (const u of [...list(v.backupUrl), ...list(v.backup_url)]) add(u)
  }
  const f = d?.durl?.[0]
  if (f) {
    add(f.url)
    for (const u of [...list(f.backup_url), ...list(f.backupUrl)]) add(u)
  }
  return out
}

/**
 * 建一个客户端。fetch 可注入（单测不打真网）。
 */
export function createClient(opts = {}) {
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch
  const now = opts.now ?? (() => Date.now())
  // 间隔与抖动（issue #5：要可配）。显式传了就听传入的；没传就**运行时**读 PACE——
  // 这样设置页改完不需要重建客户端，已经在排队的请求也会用新节奏。
  const minInt = () => {
    const v = Number(opts.minIntervalMs)
    return Number.isFinite(v) && v > 0 ? v : PACE.minIntervalMs
  }
  const jitInt = () => {
    if (opts.jitterMs !== undefined && opts.jitterMs !== null) {
      const v = Number(opts.jitterMs)
      return Number.isFinite(v) && v >= 0 ? v : PACE.jitterMs
    }
    return PACE.jitterMs
  }
  const rnd = opts.random ?? Math.random
  const timeoutMs = opts.timeoutMs ?? 12_000
  const logger = opts.log ?? (() => {})
  // 2026-11-20（用户 m02056，A+B 日志体检）：以前 api()/apiPost() 里
  // BAD_JSON / NETWORK / 非风控的失败码都是「静默 return」，上层只看到
  // 「查不到」，日志里一行都没有——真机上「评论发不出去」查了半天就是卡在这。
  // 现在这些失败各记一行；风控码本来就有专门一行，不重复。
  const warnLog = (...a) => (typeof logger.warn === 'function' ? logger.warn : logger)(...a)

  let cookie = normalizeCookie(opts.cookie)
  let buvid = ''
  let buvidFailAt = 0
  let mk = ''
  let mkAt = 0

  /** 串行 + 最小间隔 + 随机抖动：所有请求排队，避免并发把 IP 刷红 */
  function throttle(fn) {
    const run = PACE_STATE.chain.then(async () => {
      const gap = minInt() + Math.floor(rnd() * Math.max(0, jitInt()))
      const wait = gap - (now() - PACE_STATE.lastReq)
      // PR #75：队列共用之后，上一条可能是另一个时钟的客户端发的（测试注入 now、
      // 系统时间回拨），算出的间隔会是负的。那时只等一个间隔，不照差值等满。
      const pause = wait > 0 ? Math.min(wait, gap) : 0
      if (pause > 0) await new Promise((r) => setTimeout(r, pause))
      PACE_STATE.lastReq = now()
      return fn()
    })
    PACE_STATE.chain = run.catch(() => {})
    return run
  }

  /**
   * cookie 里的字段名（小写）。用来避免同一名字发两遍：
   * 浏览器不会给同一个域名同时带两个 `buvid3`，服务端取第一个——
   * 把匿名 buvid 排在用户 cookie 前面，登录态就被匿名设备顶掉了。
   */
  function cookieNames(s) {
    const set = new Set()
    for (const part of String(s ?? '').split(';')) {
      const k = part.split('=')[0].trim()
      if (k) set.add(k.toLowerCase())
    }
    return set
  }

  function cookieHeader() {
    // 2026-11-13（外部反馈 BUG-bili-sub-NO_SUB）：以前这里是
    // `buvid3=<匿名>; buvid4=<匿名>; <用户 cookie>`，用户 cookie 里本来就带 buvid3，
    // 于是请求里出现两个 buvid3，服务端认的是排在前面的匿名那个——登录有效，
    // 但字幕这类"要登录才给"的接口仍按未登录处理（need_login_subtitle: true）。
    // 现在只补用户 cookie 里没有的那几个。
    const mine = cookieNames(cookie)
    const anon = buvid
      ? buvid
          .split(';')
          .map((p) => p.trim())
          .filter((p) => p && !mine.has(p.split('=')[0].trim().toLowerCase()))
      : []
    const parts = [...anon]
    if (cookie) parts.push(cookie)
    return parts.join('; ')
  }

  async function raw(url, { referer, cookieOverride, method = 'GET', body, redirect } = {}) {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), timeoutMs)
    t.unref?.()
    // 2026-12-07（审查报告 P1-13）：
    // 1) 超时原来只盖到「响应头回来」——finally 里就把定时器清了，body 还在流里读的时候
    //    对面慢慢吐字节就能一直拖下去。现在把清除动作挂到 body 真被读完（或读失败）之后。
    // 2) redirect 可传 'manual'：短链解析要自己看一眼 302 落到哪个主机，不能默认跟过去。
    try {
      const r = await fetchImpl(url, {
        method,
        signal: ctl.signal,
        body,
        ...(redirect ? { redirect } : {}),
        headers: {
          'user-agent': UA,
          referer: referer ?? 'https://www.bilibili.com/',
          accept: 'application/json, text/plain, */*',
          'accept-language': 'zh-CN,zh;q=0.9',
          ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
          ...(cookieOverride !== null && cookieAllowed(url) && (cookieOverride ?? cookieHeader())
            ? { cookie: cookieOverride ?? cookieHeader() }
            : {}),
        },
      })
      for (const k of /** @type {const} */ (['json', 'text', 'arrayBuffer'])) {
        const orig = r?.[k]
        if (typeof orig !== 'function') continue
        r[k] = (...a) => {
          const p = Promise.resolve(orig.apply(r, a))
          p.then(() => clearTimeout(t), () => clearTimeout(t))
          return p
        }
      }
      return r
    } catch (err) {
      clearTimeout(t)
      throw err
    }
  }

  /**
   * csrf 令牌 = cookie 里的 bili_jct。**没有它所有写操作都会被拒**（-111 / -101）。
   * 从 cookie 串里抠出来，不从别处拿 —— 它是登录凭据的一部分，不单独存。
   */
  function csrf() {
    const m = /(?:^|;\s*)bili_jct=([^;]+)/.exec(String(cookie ?? ''))
    return m ? m[1] : ''
  }

  /**
   * 写操作统一出口（发评论 / 回复评论 / 点赞）。**全部走 POST 表单**。
   *
   * 三条硬约束（写操作比读操作危险得多）：
   *   1. **必须登录**：没 cookie 一律返回 NOT_LOGIN，不试探。
   *   2. **必须有 csrf**：取不到就 NO_CSRF，不发请求（发了也只会拿到 -111）。
   *   3. **风控冷却期间宁可不写**：写操作被风控的代价远大于少发一条评论。
   */
  async function apiPost(path, form = {}, o = {}) {
    if (!cookie) return { ok: false, code: 'NOT_LOGIN', message: '没有登录凭据', data: null }
    const token = csrf()
    if (!token) return { ok: false, code: 'NO_CSRF', message: 'cookie 里没有 bili_jct，写不了', data: null }
    if (now() < RISK.write.until) {
      return { ok: false, code: 'COOLDOWN', message: `B站风控冷却中，还要约 ${fmtWait(RISK.write.until - now())}才能写`, data: null }
    }
    try {
      const body = new URLSearchParams({ ...form, csrf: token, csrf_token: token }).toString()
      const r = await throttle(() => raw(API + path, { referer: o.referer, method: 'POST', body }))
      const text = await r.text()
      let j
      try {
        j = JSON.parse(text)
      } catch {
        warnLog('bili 写接口回了非 JSON', path, `HTTP ${r.status}`)
        return { ok: false, code: 'BAD_JSON', message: `非 JSON（HTTP ${r.status}）`, data: null }
      }
      if (j?.code !== 0) {
        if (RISK_CODES.has(j?.code)) {
          const ms = noteRisk('write', now())
          logger(`写操作风控 ${j?.code}，${fmtWait(ms)}后再试`)
        } else {
          warnLog('bili 写接口被拒', path, `code ${j?.code}`, String(j?.message ?? '').slice(0, 80))
        }
        return { ok: false, code: j?.code, message: j?.message ?? String(j?.code), data: null }
      }
      noteOk('write')
      return { ok: true, code: 0, message: 'OK', data: j?.data ?? null }
    } catch (err) {
      warnLog('bili 写接口连不上', path, String(err?.message ?? err).slice(0, 120))
      return { ok: false, code: 'NETWORK', message: String(err?.message ?? err), data: null }
    }
  }

  /** 拿 buvid3/buvid4（不带它搜索容易被 -412） */
  async function ensureBuvid() {
    if (buvid) return true
    // 用户 cookie 里已经带了完整的设备指纹，就不要再拿一份匿名的：
    // 两份 buvid3 同时发出去，登录态会被排在前面的匿名设备顶掉（见 cookieHeader）。
    // 2026-11-13：只带 buvid3 不够——浏览器发的是 buvid3 + buvid4，两个都缺时才补。
    const has3 = /buvid3=/.test(cookie)
    const has4 = /buvid4=/.test(cookie)
    if (has3 && has4) return true
    // 拿不到就 10 分钟内别再试：普通接口每次请求前都会走到这里，失败不能让请求数翻倍
    if (buvidFailAt && now() - buvidFailAt < 10 * 60_000) return false
    try {
      const r = await throttle(() => raw(`${API}/x/frontend/finger/spi`))
      const j = await r.json()
      const b3 = j?.data?.b_3
      const b4 = j?.data?.b_4
      if (!b3) { buvidFailAt = now(); return false }
      buvid = `buvid3=${b3}${b4 ? `; buvid4=${b4}` : ''}`
      return true
    } catch (err) {
      buvidFailAt = now()
      logger('buvid failed', err?.message ?? err)
      return false
    }
  }

  /** 拿 wbi 密钥（缓存 6 小时；密钥按天轮换） */
  async function ensureMk(force = false) {
    if (!force && mk && now() - mkAt < 6 * 3600_000) return true
    try {
      await ensureBuvid()
      const r = await throttle(() => raw(`${API}/x/web-interface/nav`))
      const j = await r.json()
      const w = j?.data?.wbi_img ?? {}
      const imgKey = String(w.img_url ?? '').split('/').pop().split('.')[0]
      const subKey = String(w.sub_url ?? '').split('/').pop().split('.')[0]
      if (!imgKey || !subKey) return false
      mk = mixinKey(imgKey, subKey)
      mkAt = now()
      return true
    } catch (err) {
      logger('wbi failed', err?.message ?? err)
      return false
    }
  }

  /**
   * 统一出口：GET 一个 JSON 接口，吞掉所有异常。
   * @param {string} path 以 / 开头
   * @param {object} params
   * @param {{signed?:boolean, referer?:string, label?:string}} o
   */
  async function api(path, params = {}, o = {}) {
    if (now() < RISK.read.until) {
      return {
        ok: false,
        code: 'COOLDOWN',
        message: `风控冷却中，${fmtWait(RISK.read.until - now())}后再试`,
        data: null,
      }
    }
    try {
      let url = API + path
      if (o.signed) {
        if (!(await ensureMk(o.forceMk))) return { ok: false, code: 'NO_WBI', message: '取不到签名密钥', data: null }
        url += `?${signQuery(params, mk, Math.floor(now() / 1000))}`
      } else {
        // 不签名的接口也要带 buvid3（2026-10-29 实测）：一个 cookie 都不带时，
        // /x/web-interface/view 多半直接回 -412，读熔断随即把这一轮的标签/热评/弹幕全关掉，
        // 定时刷站拼出来的素材只剩标题和播放量。带上匿名 buvid 就正常，不需要登录。
        if (!/(?:^|;\s*)buvid3=/.test(cookie)) await ensureBuvid()
        const q = Object.keys(params)
          .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
          .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(params[k]))}`)
          .join('&')
        if (q) url += `?${q}`
      }
      const r = await throttle(() => raw(url, { referer: o.referer }))
      const text = await r.text()
      let j
      try {
        j = JSON.parse(text)
      } catch {
        warnLog('bili 读接口回了非 JSON', path, `HTTP ${r.status}`)
        return { ok: false, code: 'BAD_JSON', message: `非 JSON（HTTP ${r.status}）`, data: null }
      }
      const code = j?.code
      if (code !== 0) {
        if (RISK_CODES.has(code)) {
          /**
           * 签名接口的 -412 有两种原因：真的被风控；以及 wbi 密钥过期/换了。
           * 后者换一次密钥重试就能好（密钥按天轮换，进程开着一整天就会踩到）。
           * 以前一律当风控处理 → 整整半小时所有接口全死。issue #5 的第一现场。
           * 所以：签名接口先强制刷一次密钥重试；仍失败才认作真风控。
           */
          if (o.signed && !o.retried) {
            logger(`签名接口 ${code}，刷新 wbi 后重试一次`)
            return api(path, params, { ...o, forceMk: true, retried: true })
          }
          const ms = noteRisk('read', now())
          logger(`风控代码 ${code}，${fmtWait(ms)}内不再请求`)
        } else {
          // 不是风控、也不是正常返回：以前这里静默 return，上层只知道「没有数据」。
          warnLog('bili 读接口失败', path, `code ${code}`, String(j?.message ?? '').slice(0, 80))
        }
        return { ok: false, code, message: j?.message ?? String(code), data: null }
      }
      noteOk('read')
      return { ok: true, code: 0, message: 'OK', data: j?.data ?? null }
    } catch (err) {
      warnLog('bili 读接口连不上', path, String(err?.message ?? err).slice(0, 120))
      return { ok: false, code: 'NETWORK', message: String(err?.message ?? err), data: null }
    }
  }

  // ---------------- 具体接口 ----------------

  /** 热门：全站综合热门 */
  async function popular(ps = 20) {
    const r = await api('/x/web-interface/popular', { ps: Math.min(50, ps), pn: 1 })
    return r.ok ? { ...r, data: (r.data?.list ?? []).map(toVideo) } : { ...r, data: [] }
  }

  /** 排行榜：rid=0 全站，其它是分区 */
  async function ranking(rid = 0, type = 'all') {
    const r = await api('/x/web-interface/ranking/v2', { rid, type })
    return r.ok ? { ...r, data: (r.data?.list ?? []).map(toVideo) } : { ...r, data: [] }
  }

  /** 入站必刷（老片，自带"时间感"） */
  async function precious(pageSize = 20) {
    const r = await api('/x/web-interface/popular/precious', { page_size: Math.min(50, pageSize), page: 1 })
    return r.ok ? { ...r, data: (r.data?.list ?? []).map(toVideo) } : { ...r, data: [] }
  }

  /** 搜索（必须签名） */
  async function search(keyword, { page = 1, pageSize = 10 } = {}) {
    const kw = String(keyword ?? '').trim().slice(0, 40)
    if (!kw) return { ok: false, code: 'EMPTY', message: '关键词是空的', data: [] }
    const r = await api(
      '/x/web-interface/search/type',
      { search_type: 'video', keyword: kw, page, page_size: Math.min(20, pageSize) },
      { signed: true, referer: `https://search.bilibili.com/all?keyword=${encodeURIComponent(kw)}` },
    )
    if (!r.ok) return { ...r, data: [] }
    const list = (r.data?.result ?? []).map((v) => ({ ...toVideo(v), title: stripEm(v.title) }))
    return { ...r, data: list }
  }

  /** 相关推荐（"她看完一条，平台又推给她什么"） */
  async function related(bvid, limit = 10) {
    const r = await api('/x/web-interface/archive/related', { bvid })
    return r.ok ? { ...r, data: (r.data ?? []).slice(0, limit).map(toVideo) } : { ...r, data: [] }
  }

  /** 视频详情（简介全文在这里） */
  async function view(bvid) {
    const r = await api('/x/web-interface/view', { bvid })
    if (!r.ok) return r
    const d = r.data ?? {}
    return {
      ok: true,
      code: 0,
      message: 'OK',
      data: {
        ...toVideo(d),
        desc: String(d.desc ?? ''),
        pubdate: d.pubdate ? new Date(d.pubdate * 1000).toISOString() : null,
        cid: d.pages?.[0]?.cid ?? null,
        replyCount: d.stat?.reply ?? 0,
      },
    }
  }

  /** 标签（比标题更能说明"这是什么") */
  async function tags(bvid) {
    const r = await api('/x/tag/archive/tags', { bvid })
    return r.ok ? { ...r, data: (r.data ?? []).map((t) => t.tag_name).filter(Boolean) } : { ...r, data: [] }
  }

  /**
   * 评论。sort=1 按时间，sort=2 按热度。
   * 注意：oid 要传 **aid**（数字），传 bvid 会 -404「啥都木有」。
   *
   * sort=2 是 B 站自己的热度序，**不是赞数序**（实测赞数是 30/55/44/348…，
   * 不单调。issue #135，2026-11-13）。调用方要按赞排就自己排，别照着顺序当赞数。
   *
   * 置顶评论不走 `replies`：它在 `data.top` / `data.upper.top` 里。不读的话
   * 她看到的那组热评和网页上的不是同一组，置顶那条她永远看不见。
   */
  async function replies(aid, { sort = 2, ps = 10, pn = 1 } = {}) {
    const r = await api('/x/v2/reply', { type: 1, oid: aid, sort, ps: Math.min(20, ps), pn })
    if (!r.ok) return { ...r, data: [], top: [] }
    const one = (x) => {
      if (!x || typeof x !== 'object') return null
      return {
        rpid: Number(x.rpid) || 0,
        mid: Number(x.mid) || 0,
        like: Number(x.like) || 0,
        user: x.member?.uname ?? '',
        text: String(x.content?.message ?? ''),
        replies: Number(x.rcount) || 0,
        ctime: Number(x.ctime) || 0,
      }
    }
    const list = (r.data?.replies ?? []).map(one).filter(Boolean)
    const top = []
    for (const t of [r.data?.top, r.data?.upper?.top]) {
      const c = one(t)
      if (c && c.text && !list.some((x) => x.rpid === c.rpid)) top.push({ ...c, pinned: true })
    }
    return { ...r, data: list, top, total: r.data?.page?.count ?? 0 }
  }

  /**
   * 某条评论下面的楼中楼（只支持两层，B 站就两层）。
   * root 是**那条主评论的 rpid**（不是 aid）。
   *
   * 回包里的 `data.root` 是那条主评论本身，这里带出 `root: { rpid, mid }`（issue #63）：
   * 下面 `data` 换成了回复数组，不单独带出来，调用方就再也拿不到楼主。查她自己的
   * 评论楼时，楼主就是她发那条评论用的号，没记下登录号时靠它认她自己。回包里没有就是 null。
   */
  async function subReplies(aid, rootRpid, { ps = 20, pn = 1 } = {}) {
    const r = await api('/x/v2/reply/reply', { type: 1, oid: aid, root: rootRpid, ps: Math.min(20, ps), pn })
    if (!r.ok) return { ...r, data: [], root: null }
    const list = (r.data?.replies ?? []).map((x) => ({
      rpid: Number(x.rpid) || 0,
      mid: Number(x.mid) || 0,
      user: x.member?.uname ?? '',
      text: String(x.content?.message ?? ''),
      ctime: Number(x.ctime) || 0,
    }))
    const top = r.data?.root
    const root = top && typeof top === 'object' ? { rpid: Number(top.rpid) || 0, mid: Number(top.mid) || 0 } : null
    return { ...r, data: list, root, total: r.data?.page?.count ?? 0 }
  }

  /**
   * 弹幕。oid 要传 **cid**（不是 aid，不是 bvid）。
   * 返回 deflate-raw 压缩的 XML，需要手动解压。
   */
  async function danmaku(cid) {
    if (!cid) return { ok: false, code: 'NO_CID', message: '没有 cid', data: [] }
    if (now() < RISK.read.until) {
      return { ok: false, code: 'COOLDOWN', message: `风控冷却中，${fmtWait(RISK.read.until - now())}后再试`, data: [] }
    }
    try {
      const r = await throttle(() =>
        raw(`https://api.bilibili.com/x/v1/dm/list.so?oid=${cid}`, {
          referer: 'https://www.bilibili.com/',
        }),
      )
      // 2026-12-17（审计 G17-21）：以前不管 HTTP 状态，把 412/503 的 HTML 当 XML 去解，
      // 解压失败就退回明文，parseDanmaku 从 HTML 里抠不出 <d>，对外报「成功 0 条」。
      // 现在非 2xx 直接说清楚，并把 412/429 当作一次读接口风控。
      // 用 === false：有的调用方/测试的 fetch 替身只给 arrayBuffer，没有 ok 字段；
      // 真 fetch 的非 2xx 一定是 false，status 兜底也只是给替身用（2026-12-17，审计 G17-21）。
      if (r.ok === false || Number(r.status) >= 400) {
        const st = Number(r.status) || 0
        const riskCode = st === 412 ? -412 : st === 429 ? -509 : st
        if (st === 412 || st === 429) noteRisk('read', now())
        return { ok: false, code: riskCode, message: `弹幕接口回了 HTTP ${st || '?'}`, data: [] }
      }
      const buf = Buffer.from(await r.arrayBuffer())
      let xml = ''
      for (const fn of [inflateRawSync, inflateSync, gunzipSync]) {
        try {
          // 2026-12-07（审查报告 P0，用户 m03116 批）：解压要有上限。没有上限时
          // 一个几百 KB 的压缩包能解出几个 GB，主线程当场卡死；弹幕接口又是公开的，
          // 不该把「对面返回什么」当成可信输入。16 MB 足够放热门视频的全部弹幕。
          xml = fn(buf, { maxOutputLength: DANMAKU_MAX_BYTES }).toString('utf8')
          break
        } catch (e) {
          if (e?.code === 'ERR_BUFFER_TOO_LARGE') {
            return { ok: false, code: 'TOO_BIG', message: '这份弹幕解出来超过 16 MB，不读了', data: [] }
          }
          /* 换下一种 */
        }
      }
      if (!xml) xml = buf.toString('utf8')
      // 接口偶尔在 200 里塞 JSON 风控码或错误页：不是 XML 就不要装作「0 条弹幕」。
      const text = xml.trimStart()
      if (text.startsWith('{')) {
        try {
          const j = JSON.parse(text)
          if (j && Number(j.code) < 0) {
            if ([-352, -412, -509].includes(Number(j.code))) noteRisk('read', now())
            return { ok: false, code: Number(j.code), message: String(j.message ?? j.msg ?? '弹幕接口报错'), data: [] }
          }
        } catch { /* 不是 JSON，继续按 XML 看 */ }
      }
      if (!/<i[\s>]/.test(text) && !/<d[\s>]/.test(text)) {
        return { ok: false, code: 'BAD_XML', message: '弹幕接口回的不是弹幕 XML', data: [] }
      }
      return { ok: true, code: 0, message: 'OK', data: parseDanmaku(xml) }
    } catch (err) {
      return { ok: false, code: 'NETWORK', message: String(err?.message ?? err), data: [] }
    }
  }

  /**
   * 字幕轨的偏好顺序：**人工中文 CC 最准**，其次人工英文/繁体，最后才是 AI 识别。
   * 2026-11-14（issue #138）：原来把 `ai-zh` 排第一，人工轨永远轮不到；而 AI 轨的错字
   * 会直接进她的引用——实测「蛋鸡存栏」被识别成「氮气存栏」、「红原鸡」成「无烟机」。
   * 这条工具给的是可以核对的一级材料，宁可读人工 CC 的短轨，也不读错字更多的 AI 长轨。
   */
  const SUB_LAN_ORDER = ['zh-CN', 'zh-Hans', 'zh', 'zh-TW', 'ai-zh', 'en', 'en-US', 'ai-en', 'ai-ja', 'ja']

  /**
   * 字幕地址可能是协议相对的（`//aisubtitle.hdslb.com/...`，issue #33 的原样返回）。
   * 以前只收 `http` 开头，这种地址会被直接跳过 → 轨道明明有、正文一条没拉到，
   * 对外还说「这条没有字幕轨」。补成 https 再取。
   */
  function absSubUrl(url) {
    const u = String(url ?? '')
    if (u.startsWith('//')) return `https:${u}`
    if (u.startsWith('http://')) return `https://${u.slice(7)}`
    return u
  }

  // 字幕正文地址由接口给出：只允许 B 站字幕 CDN，避免外部轨道把请求带去任意主机
  // （2026-12-17，审计 G17-16）。
  function subUrlOk(url) {
    try {
      const u = new URL(url)
      if (u.protocol !== 'https:') return false
      const h = u.hostname.toLowerCase()
      return ['hdslb.com', 'biliapi.net', 'bilibili.com'].some((d) => h === d || h.endsWith(`.${d}`))
    } catch {
      return false
    }
  }

  function trackUrl(s) {
    const u = absSubUrl(s?.subtitle_url || s?.subtitle_url_v2)
    return subUrlOk(u) ? u : ''
  }

  function pickSubTracks(subs) {
    const rank = (s) => {
      const i = SUB_LAN_ORDER.indexOf(String(s?.lan ?? ''))
      return i < 0 ? SUB_LAN_ORDER.length : i
    }
    return subs
      .filter((s) => trackUrl(s).startsWith('http'))
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, 2)
  }

  /**
   * 字幕（需要登录）。P2 不依赖它，但保留：一旦用户把有效 cookie 填进来，
   * 她就能读到官方/AI 字幕，比弹幕扎实得多。
   *
   * 三种「没有」必须分开（2026-11-13 外部反馈 BUG-bili-sub-NO_SUB）：
   *   NO_SUB      接口说这条视频没有字幕轨
   *   NEED_LOGIN  接口说「要登录才给」（`need_login_subtitle: true`）——
   *               cookie 无效、或者登录有效但这台机器的指纹/风控没被放行
   *   SUB_FETCH   轨道地址拿到了，正文没拉下来（地址带 token，会过期）
   * 以前三种都写成「这条没有字幕轨（或需要登录）」，用户看到只会以为自己没开字幕。
   *
   * referer 用视频页（浏览器播播放器就是这么发的），比固定首页更像真人。
   */
  async function subtitle(bvid, cid) {
    const page = `https://www.bilibili.com/video/${bvid}`
    const ask = () => api('/x/player/wbi/v2', { bvid, cid }, { signed: true, referer: page })
    let r = await ask()
    if (!r.ok) return { ...r, data: [] }
    let box = r.data?.subtitle ?? {}
    let subs = Array.isArray(box.subtitles) ? box.subtitles : []
    // 轨道空的时候重问一次（2026-11-14 issue #138）：外部反馈实测同一接口约 1/4 概率
    // 偶发返回空数组；另外「带凭据、接口却说 need_login_subtitle」也走这里——换一把
    // wbi 钥匙（签名跟钥匙绑，旧钥匙是这条路上唯一可能"看起来不对"的东西）。
    // 手里没凭据就不重问：匿名重问多少次都是空，只是白花一次请求。
    if (!subs.length && cookie) {
      logger(`字幕：轨道 0，换钥匙重问一次（${bvid} / ${cid}，need_login=${r.data?.need_login_subtitle === true}）`)
      if (await ensureMk(true)) {
        r = await ask()
        if (!r.ok) return { ...r, data: [] }
        box = r.data?.subtitle ?? {}
        subs = Array.isArray(box.subtitles) ? box.subtitles : []
      }
    }
    if (!subs.length) {
      const needLogin = r.data?.need_login_subtitle === true
      logger(`字幕：轨道 0，need_login_subtitle=${needLogin}（${bvid} / ${cid}，lan=${String(box.lan ?? '')}）`)
      return needLogin
        ? { ok: false, code: 'NEED_LOGIN', message: 'B站要登录才给这条的字幕轨', data: [] }
        : { ok: false, code: 'NO_SUB', message: '这条没有字幕轨', data: [] }
    }
    const out = []
    for (const s of pickSubTracks(subs)) {
      const url = trackUrl(s)
      try {
        const rr = await throttle(() => raw(url, { referer: page }))
        const j = await rr.json()
        for (const line of j?.body ?? []) {
          out.push({ t: Number(line.from) || 0, text: String(line.content ?? '').trim() })
        }
      } catch {
        /* 单轨失败不影响其它 */
      }
      if (out.length) break
    }
    return out.length
      ? { ok: true, code: 0, message: 'OK', data: out }
      : { ok: false, code: 'SUB_FETCH', message: `${subs.length} 条字幕轨的正文都没拉下来`, data: [] }
  }

  /** 是否登录（只用于观测台显示"能不能读字幕"，不参与 persona） */
  async function whoami() {
    const r = await api('/x/web-interface/nav')
    return {
      ok: Boolean(r.ok),
      // 2026-12-06，issue #213：把失败原因带出去。以前只回 isLogin:false，
      // 于是断网、风控冷却、被限流全被上层读成「cookie 过期了」——
      // 用户会去重新登录，而真正的毛病在网络上。`ok:false` 才代表"这一趟没问成"。
      code: r.ok ? 0 : r.code,
      message: r.ok ? '' : String(r.message ?? ''),
      isLogin: Boolean(r.data?.isLogin),
      uname: r.data?.uname ?? '',
      mid: r.data?.mid ?? 0,
    }
  }

  /**
   * 发一条评论（在视频下面）。**写操作，需要登录 cookie + bili_jct**。
   *
   * @param {number} aid 视频 aid（不是 bvid —— bvid 会 -404）
   * @param {string} message 正文
   * @returns {Promise<{ok:boolean, code:any, message:string, data:{rpid:number}|null}>}
   */
  async function replyAdd(aid, message, { atNameToMid } = {}) {
    const msg = String(message ?? '').trim()
    if (!msg) return { ok: false, code: 'EMPTY', message: '评论是空的', data: null }
    if (msg.length > 1000) return { ok: false, code: 'TOO_LONG', message: '太长了（B 站上限 1000 字）', data: null }
    const form = { oid: aid, type: 1, message: msg, plat: 1 }
    if (atNameToMid && typeof atNameToMid === 'object') {
      const pairs = Object.entries(atNameToMid)
        .map(([name, mid]) => [String(name).trim(), Number(mid) || 0])
        .filter(([name, mid]) => name && mid > 0)
      // 显式带上 B 站可选的提及映射，让「昵称→uid」的对应关系更确定；
      // 正文里的 `@昵称` 在昵称匹配时也能被服务端识别（2026-12-25 复核
      // dsh-bili-whale#26 的 A/B 实测与本仓库 0.9.1 记录；用户 m00461）。
      // 收窄 12-23 的旧口径：这不是补一个原先完全失效的开关，只是多一层保险。
      if (pairs.length) form.at_name_to_mid = JSON.stringify(Object.fromEntries(pairs))
    }
    const r = await apiPost('/x/v2/reply/add', form, {
      referer: `https://www.bilibili.com/video/av${aid}`,
    })
    if (!r.ok) return r
    return { ok: true, code: 0, message: 'OK', data: { rpid: Number(r.data?.rpid) || 0 } }
  }

  /**
   * 回复**别人的一条评论**（楼中楼）。
   *
   * 参数必须是两个不同的 rpid：
   *   root   = 这条楼的**主评论** rpid（她那条评论本身）
   *   parent = 要回的那一条 rpid
   * 传错（比如两个都传主评论）B 站不会报错，但回复会平铺在主楼下而不是挂在被回复者下面
   * —— 看起来像"她对着空气说话"，很容易被当成"没回"。
   */
  async function replyReply(aid, rootRpid, parentRpid, message) {
    const msg = String(message ?? '').trim()
    if (!msg) return { ok: false, code: 'EMPTY', message: '回复是空的', data: null }
    if (msg.length > 1000) return { ok: false, code: 'TOO_LONG', message: '太长了（B 站上限 1000 字）', data: null }
    if (!rootRpid || !parentRpid) return { ok: false, code: 'NO_TARGET', message: '不知道在回哪一条', data: null }
    const r = await apiPost('/x/v2/reply/add', {
      oid: aid, type: 1, message: msg, root: rootRpid, parent: parentRpid, plat: 1,
    }, { referer: `https://www.bilibili.com/video/av${aid}` })
    if (!r.ok) return r
    return { ok: true, code: 0, message: 'OK', data: { rpid: Number(r.data?.rpid) || 0 } }
  }

  /**
   * 读回一条刚发出去的评论，看看别人到底能不能看见。
   *
   * 为什么不能只看 replyAdd 返回 ok：B 站可能已经收下评论，却把它放进
   * 「仅自己可见」（state=17）或审核（11）状态。只看接口成功，就会把
   * 自言自语当成「说出去了」。
   *
   * 顶层评论走 `/x/v2/reply/main` 的按时间流；楼中楼 `/x/v2/reply/reply`
   * 按时间正序分页，新回复在最后一页，只看第一页会漏掉。两条路都没找到时
   * 再试一次 jump（可能已经沉出首屏）。读不到只返回 found:false / 失败，
   * 由调用方决定要不要提示，不把「没读到」误报成「被自见」。
   *
   * 折叠（attr bit38）不在这里当异常：外部反馈已说明折叠不用管，只报
   * 真正影响别人能不能看见的状态。
   */
  async function replyStatus(aid, rpid, { rootRpid = 0 } = {}) {
    const a = Number(aid) || 0
    const id = Number(rpid) || 0
    if (!a || !id) return { ok: false, code: 'NO_TARGET', message: '不知道是哪条评论', data: null }
    const find = (list) => {
      for (const x of Array.isArray(list) ? list : []) {
        if (Number(x?.rpid) === id) return x
        const hit = find(x?.replies)
        if (hit) return hit
      }
      return null
    }
    const root = Number(rootRpid) || 0
    let hit = null
    let readOk = false
    let lastFail = null
    if (root) {
      const first = await api('/x/v2/reply/reply', { type: 1, oid: a, root, pn: 1, ps: 20 })
      if (first.ok) {
        readOk = true
        hit = find(first.data?.replies)
        if (!hit) {
          const count = Number(first.data?.page?.count) || 0
          const pages = Math.max(1, Math.ceil(count / 20))
          if (pages > 1) {
            const last = await api('/x/v2/reply/reply', { type: 1, oid: a, root, pn: pages, ps: 20 })
            if (last.ok) hit = find(last.data?.replies)
            else lastFail = last
          }
        }
      } else lastFail = first
    } else {
      const main = await api('/x/v2/reply/main', { type: 1, oid: a, mode: 2, next: 0 })
      if (main.ok) {
        readOk = true
        hit = find(main.data?.replies)
      } else lastFail = main
    }
    if (!hit) {
      const jump = await api('/x/v2/reply/jump', { type: 1, oid: a, rpid: id })
      if (jump.ok) {
        readOk = true
        hit = find(jump.data?.replies)
      } else if (!lastFail) lastFail = jump
    }
    if (!hit) {
      if (readOk) {
        return {
          ok: true,
          code: 0,
          message: 'OK',
          data: { found: false, rpid: id, state: null, invisible: false, attr: 0, visibility: 'unknown' },
        }
      }
      return lastFail ?? { ok: false, code: 'NOT_FOUND', message: '没读到这条评论', data: null }
    }
    const rawState = hit.state
    const state = rawState === null || rawState === undefined ? null : Number(rawState)
    const normalized = Number.isFinite(state) ? state : null
    const visibility =
      normalized === 17 ? 'self' : normalized === 11 ? 'audit' : normalized === 18 ? 'gone' : 'public'
    return {
      ok: true,
      code: 0,
      message: 'OK',
      data: {
        found: true,
        rpid: id,
        state: normalized,
        invisible: hit.invisible === true,
        attr: Number(hit.attr) || 0,
        visibility,
      },
    }
  }

  /**
   * 消息中心里 @ 她的条目（2026-11-11，用户 m00767）。
   *
   * 为什么单独一个方法：现有接口全是「视频 / 评论」视角，消息中心不属于
   * 任何一条视频，没有可复用的 path。这里只负责把 B 站给的字段读出来，
   * 读不到就给空值；主人判定、清洗、去重全放在 lib/at.js——这一层不做猜测。
   *
   * 需要登录：未登录时 B 站回 -101，原样返回，由调用方决定怎么退避。
   */
  async function mentions({ pn = 1, ps = 20 } = {}) {
    const r = await api('/x/msgfeed/at', { pn, ps })
    if (!r.ok) return r
    const items = Array.isArray(r.data?.items) ? r.data.items : []
    return {
      ok: true,
      code: 0,
      message: 'OK',
      data: {
        items: items.map(mapMentionItem).filter((m) => m.id && m.mid),
      },
    }
  }

  /** 是否已登录 + mid（写操作前的自检，观测台也用它显示"能不能发"） */
  async function me() {
    if (!cookie) return { ok: false, isLogin: false, mid: 0, uname: '', canWrite: false, why: '没有 cookie' }
    const w = await whoami()
    // 这一趟没问到 —— 断网、冷却、限流都走这里。绝不能报「cookie 已失效」：
    // 那会让用户删掉还能用的登录，去重新导一遍 cookie，而问题根本不在 cookie 上。
    if (!w.ok) {
      return {
        ...w,
        isLogin: false,
        canWrite: false,
        why: `这次没问到 B 站（${w.message || w.code}），不是 cookie 的问题`,
        offline: true,
      }
    }
    return { ...w, canWrite: Boolean(w.isLogin && csrf()), why: w.isLogin ? (csrf() ? '' : 'cookie 里没有 bili_jct') : 'cookie 已失效' }
  }

  /**
   * 取播放地址。**只用来抽几帧看画面**，不下载整段视频。
   * fnval=16 → DASH（视频轨与音频轨分开），我们只要视频轨，音频一点都不要。
   * 返回的 url 带有效期（约两小时），拉的时候要带 Referer + UA。
   * **不要带 cookie**（2026-11-16）：ffmpeg 的 -headers 会原样发给这个 url 指向的主机，
   * 而它可能是第三方 CDN、证书又不校验，整串登录态塞进去等于送人；实测只带 Referer + UA 就够。
   * 这两样由调用方（video.js 的 headersFor）拼进 ffmpeg 的 -headers。
   *
   * 2026-12-10（issue #228）：`data.urls` 是全部候选（主地址在前，backupUrl 里的镜像依次在后，
   * 见 playurlCandidates），抽帧时第一条打不开就换下一条；`data.url` 仍是第一条，老调用方照旧能用。
   */
  async function playurl(bvid, cid, o = {}) {
    if (!bvid || !cid) return { ok: false, code: 'BAD_ARG', message: '缺 bvid 或 cid', data: null }
    const r = await api('/x/player/playurl', { bvid, cid, qn: o.qn ?? 64, fnval: 16, fourk: 0 })
    if (!r.ok) return r
    const d = r.data ?? {}
    const v = d.dash?.video?.[0]
    const urls = playurlCandidates(d)
    const url = urls[0] ?? ''
    return {
      ok: Boolean(url),
      code: r.code,
      message: url ? 'OK' : '没有可用的视频地址',
      data: { url, urls, duration: d.timelength ? d.timelength / 1000 : 0, width: v?.width ?? 0, height: v?.height ?? 0 },
    }
  }

  /**
   * 短链 / 页面链接 → BV 号（2026-10-28，用户 m01284：他递来一条链接，她得打得开）
   *
   * b23.tv 会 302 到 www.bilibili.com/video/BV…，raw() 默认跟随重定向，
   * 所以 r.url 就是落地地址；跟随被关掉时再从正文里抠一次。
   * 只认 BV：详情接口只吃 bvid，av 号在这里一律不接。
   */
  async function resolveUrl(url) {
    const u = String(url ?? '').trim().replace(/[)\],。；;，]+$/, '')
    if (!u) return { ok: false, code: 'BAD_ARG', message: '没有链接', data: null }
    const short = /^(?:https?:\/\/)?(?:b23\.tv|bili2233\.cn)\//i.test(u)
    const have = /BV[0-9A-Za-z]{10}/.exec(u)
    if (have && !short) return { ok: true, code: 0, message: 'OK', data: { bvid: have[0], url: u } }
    if (!/^https?:\/\//i.test(u)) return { ok: false, code: 'BAD_URL', message: '这不是链接', data: null }
    // issue #211：只打开 B 站自己的链接；别的主机不联网（以前会带着登录态去请求任意地址）
    if (!biliLinkHost(u)) return { ok: false, code: 'NOT_BILI', message: '不是 B 站的链接', data: null }
    if (now() < RISK.read.until) {
      return { ok: false, code: 'COOLDOWN', message: `风控冷却中，${fmtWait(RISK.read.until - now())}后再试`, data: null }
    }
    try {
      // 2026-12-07（审查报告 P1-13）：不再默认跟随跳转。
      // b23.tv 会 302 到 www.bilibili.com/video/BV…，但「落到哪」由对面决定：
      // 先只要 302、看 Location 还是不是 B 站，是才跟一步；落到别处一律不跟。
      // 2026-12-18（审计 G17-13）：第二跳及以后也必须 manual——只要有一跳默认跟随，
      // 对面就能把 Location 指向站外，让请求先落到外站再事后检查 final。
      let r = await throttle(() => raw(u, { redirect: 'manual' }))
      let current = u
      for (let hops = 0; hops <= 5; hops += 1) {
        const status = Number(r?.status) || 0
        const loc = status >= 300 && status < 400 ? String(r.headers?.get?.('location') ?? '') : ''
        if (!loc) break
        if (hops === 5) return { ok: false, code: 'NOT_VIDEO', message: '这个链接点开跳得太多次了', data: null }
        let next = ''
        try { next = new URL(loc, current).toString() } catch { next = '' }
        if (!next) return { ok: false, code: 'NOT_VIDEO', message: '这个链接点开不是一条视频', data: null }
        if (!biliLinkHost(next)) {
          return { ok: false, code: 'NOT_BILI', message: '这个短链跳到了 B 站以外的地方，不跟', data: null }
        }
        current = next
        r = await throttle(() => raw(next, { redirect: 'manual' }))
      }
      let final = String(r?.url ?? current)
      if (final && !biliLinkHost(final)) {
        return { ok: false, code: 'NOT_BILI', message: '这个短链跳到了 B 站以外的地方，不跟', data: null }
      }
      const hit = /BV[0-9A-Za-z]{10}/.exec(final)
      if (hit) return { ok: true, code: 0, message: 'OK', data: { bvid: hit[0], url: final } }
      const text = await r.text().catch(() => '')
      const hit2 = /BV[0-9A-Za-z]{10}/.exec(text)
      if (hit2) return { ok: true, code: 0, message: 'OK', data: { bvid: hit2[0], url: final } }
      return { ok: false, code: 'NOT_VIDEO', message: '这个链接点开不是一条视频', data: null }
    } catch (err) {
      return { ok: false, code: 'NETWORK', message: String(err?.message ?? err).slice(0, 120), data: null }
    }
  }

  return {
    popular,
    ranking,
    precious,
    search,
    related,
    resolveUrl,
    view,
    playurl,
    tags,
    replies,
    subReplies,
    replyAdd,
    replyReply,
    replyStatus,
    me,
    mentions,
    danmaku,
    subtitle,
    whoami,
    // 测试用
    _internal: { ensureMk, ensureBuvid, get mk() { return mk }, get cookie() { return cookie }, csrf },
    setCookie(c) {
      cookie = normalizeCookie(c)
      return cookie
    },
  }
}

/** 各种来源的视频对象字段不统一，统一成一个形状 */
function toVideo(v) {
  const stat = v.stat ?? {}
  const owner = v.owner ?? {}
  return {
    bvid: String(v.bvid ?? ''),
    aid: Number(v.aid) || 0,
    title: String(v.title ?? '').trim(),
    duration: Number(v.duration) || parseDur(v.duration),
    up: String(owner.name ?? v.author ?? '').trim(),
    mid: Number(owner.mid ?? v.mid) || 0,
    view: Number(stat.view ?? v.play) || 0,
    like: Number(stat.like ?? v.like) || 0,
    reply: Number(stat.reply ?? v.video_review) || 0,
    danmaku: Number(stat.danmaku ?? v.danmaku) || 0,
    tname: String(v.tname ?? '').trim(),
    pic: String(v.pic ?? '').trim(),
  }
}

/** "12:34" → 754 */
function parseDur(x) {
  const m = String(x ?? '').match(/^(\d+):(\d{1,2})$/)
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0
}
