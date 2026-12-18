/**
 * update.js —— 「有没有新版本」
 *
 * 为什么这件事得放在插件里做（用户 2026-10-25 提）：这个插件是从 GitHub 装的，
 * 装完之后**没有任何东西会告诉用户作者又发了新版**——DSH 面板不管插件的升级，
 * `dsh plugin add github:...` 也不会自己去比对。于是用户永远停在装的那一天。
 *
 * 五条约束（和 B §8 那套一致：这不是"她"的事，是"插件维护"的事）：
 *   1. **只读、只出网、不落盘。** 不写任何文件、不产生子进程、不改自己的代码。
 *   2. **地址全部硬编码。** 不接受客户端传进来的 URL —— 否则这就是一个现成的 SSRF 口子。
 *   3. **永不抛。** 连不通是常态（国内 GitHub 时通时不通），失败要如实说出来，
 *      不能让设置页因为一次网络失败就崩掉一整节。
 *   4. **不自动检查。** 只在用户点「检查更新」时跑一次。她运行期一次都不查版本——
 *      她不需要知道自己是几号版本，那是装她的人的事。
 *   5. **稳定多源，通道分开。** release 以 npm 官方源为准，不可达时并发查询镜像与
 *      GitHub 正式发布，镜像不超过可用的 GitHub 正式版；不读 main 快照或任意 tag。
 *      beta 锁定 main 最近 CI 成功的完整 commit。未发布的 package.json 不冒充 release。
 *
 * 注：0.6.14 起「下载并把包换上去」是另一条链路（`lib/selfupdate.js`），只在用户点了
 * 确认之后才跑；**这个文件仍旧只查版本号**，不下载、不落盘、不起子进程。
 */

/** 仓库：所有请求都指向这里。改仓库只改这一处。 */
export const REPO = 'mochi-fish/dsh-fish'
export const REPO_URL = `https://github.com/${REPO}`
export const RELEASES_URL = `${REPO_URL}/releases`

/**
 * npm 包名（2026-11-05 起官方安装源）。
 * `dsh-fish` 这个裸名在 2026-09-11 被别的账号占走了，所以发的是 scoped 全名。
 * release 以 npm 官方源为准，下载包仍核对包名、版本、入口与官方提供的摘要。
 */
export const NPM_PKG = '@ssamurias/dsh-fish'
export const NPM_URL = `https://www.npmjs.com/package/${NPM_PKG}`

/**
 * 版本号来源：都是「已经发出去、装得到」的稳定源，官方优先，其余并发兜底。
 *
 * 2026-12-10（PR #223 评审 5）：这里一度只剩 GitHub 的 releases/latest 一个。
 * api.github.com 在国内时通时不通，未登录还有每小时 60 次的限额——一个源挂了，
 * 「检查更新」就整块失败。恢复多源，但**不恢复**原来那套 main 分支快照与任意 tag：
 * `main/package.json`、`main` 的镜像和 `tags?per_page=1` 都可能代表还没正式发布的代码，
 * 与 release / beta 分离的目标冲突。
 *
 * 保留的三条都只回答「正式发布的稳定版是哪个」：
 * - npm 官方 registry：装得到的那一版，也是下载链路的权威来源
 * - npmmirror 镜像：官方源在国内不稳时的等价副本（同步有几十秒到几分钟滞后）
 * - GitHub 正式 Release：作者的发版记录，附带排除 draft / prerelease
 */
const NPM_PATH = NPM_PKG.replace('/', '%2F')
const NPM_LATEST_URL = `https://registry.npmjs.org/${NPM_PATH}/latest`
const RELEASE_SOURCES = [
  { name: 'npm', url: NPM_LATEST_URL, pick: (j) => j?.version },
  { name: 'npmmirror 镜像', url: `https://registry.npmmirror.com/${NPM_PATH}/latest`, pick: (j) => j?.version },
  { name: 'GitHub API', url: `https://api.github.com/repos/${REPO}/releases/latest`, pick: (j) => j?.tag_name },
]
// beta 只跟「main 上一次 CI 成功的提交」：红着的提交不进 beta，代价只是晚一个提交。
const BETA_SOURCE = { name: 'GitHub Actions', url: `https://api.github.com/repos/${REPO}/actions/workflows/test.yml/runs?branch=main&event=push&status=success&per_page=1` }
export const updateChannel = value => value === 'beta' ? 'beta' : 'release'
export const commitId = value => /^[a-f0-9]{40}$/i.test(String(value || '')) ? String(value).toLowerCase() : ''

/**
 * 完整语义版本（2026-12-18 审计 G06-12）：`v?x.y.z[-pre][+build]`，整串必须匹配。
 * 以前只认前三段、后面不管，`1.3.10-beta.1`、`1.3.10+meta`、`1.3.10.4` 都会被
 * 归一成 `1.3.10`，界面展示的「当前版本」就和实际装的那版对不上。
 */
export function parseVersion(v) {
  const m = String(v ?? '').trim().match(/^[vV]?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/)
  if (!m) return null
  return {
    nums: [Number(m[1]), Number(m[2]), Number(m[3])],
    pre: m[4] ? m[4].split('.') : [],
    build: m[5] ?? '',
  }
}

/** 规范化成完整版本号（去掉 v 前缀与首尾空白，保留预发布/构建后缀），认不出给空串。 */
export function normalizeVersion(v) {
  const p = parseVersion(v)
  if (!p) return ''
  return `${p.nums.join('.')}${p.pre.length ? `-${p.pre.join('.')}` : ''}${p.build ? `+${p.build}` : ''}`
}

/**
 * 严格的语义版本比较（2026-12-18 审计 G06-13，update 与 upgrade 共用）：
 * a 比 b 新返回 1，一样返回 0，更旧返回 -1；任一认不出返回 null（调用方必须
 * 把 null 当「不知道」，不能当「一样/更旧」去报更新状态）。
 * 预发布按 semver：没有 pre 的比有的大；数字段按数值比、数字段比字母段小。
 */
export function compareSemver(a, b) {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (!pa || !pb) return null
  for (let i = 0; i < 3; i += 1) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] > pb.nums[i] ? 1 : -1
  }
  if (!pa.pre.length || !pb.pre.length) {
    if (pa.pre.length === pb.pre.length) return 0
    return pa.pre.length ? -1 : 1
  }
  for (let i = 0; i < Math.max(pa.pre.length, pb.pre.length); i += 1) {
    const x = pa.pre[i]
    const y = pb.pre[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    const nx = /^\d+$/.test(x)
    const ny = /^\d+$/.test(y)
    if (nx && ny) {
      const d = Number(x) - Number(y)
      if (d) return d > 0 ? 1 : -1
    } else if (nx !== ny) {
      return nx ? -1 : 1
    } else {
      return x > y ? 1 : -1
    }
  }
  return 0
}

/**
 * 比版本：a 比 b 新返回 1，一样返回 0，更旧返回 -1。
 * 认不出的版本一律返回 0（当成"说不清"，不要因此谎报有更新）。
 */
export function compareVersion(a, b) {
  return compareSemver(a, b) ?? 0
}

async function probe(src, fetchImpl, signal) {
  const res = await fetchImpl(src.url, {
    signal,
    headers: {
      accept: 'application/json',
      // GitHub API 没有 UA 会直接 403。
      'user-agent': 'dsh-fish-update-check',
    },
  })
  if (!res || !res.ok) throw new Error(`${src.name} 返回 ${res ? res.status : '没有响应'}`)
  const json = typeof res.json === 'function' ? await res.json() : null
  if (json?.prerelease === true || json?.draft === true || !/^[vV]?\d+\.\d+\.\d+$/.test(String(src.pick(json) || '').trim())) throw new Error('not a stable release')
  const version = normalizeVersion(src.pick(json))
  if (!version) throw new Error(`${src.name} 里没有版本号`)
  // Only the official registry can vouch for a release package digest.
  const dist = src.name === 'npm' && json?.dist && typeof json.dist === 'object' ? json.dist : {}
  return { version, source: src.name,
    integrity: typeof dist.integrity === 'string' ? dist.integrity : '',
    shasum: typeof dist.shasum === 'string' ? dist.shasum : '' }
}

/**
 * 查一次有没有新版。
 *
 * @param {{current?:string, channel?:string, installed?:{channel?:string, commit?:string|null}|null, timeoutMs?:number, fetchImpl?:Function}} [opts]
 * @returns {Promise<{ok:boolean, current:string, channel:string, installedChannel:string, latest?:string,
 *   hasUpdate?:boolean, known?:boolean, commit?:string, source?:string, integrity?:string, shasum?:string, repo:string, url:string,
 *   checkedAt:string, error?:string}>}
 *
 * 注意 timeoutMs 是整个并发批次的预算，不是每个源的：用户点一下只该等这么久。
 * 这里**故意不 unref 定时器**——2026-10-25 在 lib/say.js 上踩过这个坑：
 * 当它可能是唯一还挂着的句柄时，unref 会让事件循环提前收尾、Promise 永远等不到 resolve。
 * 定时器在 finally 里 clearTimeout，正常运行不会拖住进程。
 */
export async function checkUpdate({ current = '', channel = 'release', installed = null, timeoutMs = 6000, fetchImpl = globalThis.fetch } = {}) {
  const checkedAt = new Date().toISOString()
  // 版本号统一规范化：调用方传 `v0.3.0` 还是 `0.3.0` 都一样。
  // 认不出来就是空串 —— 那时**不能**谎报"有新版"（见下面 hasUpdate）。
  const cur = normalizeVersion(current)
  channel = updateChannel(channel)
  // installedChannel：界面要区分「真的有新版」和「只是从 beta 切回正式版」。
  const base = { current: cur || String(current ?? ''), channel, installedChannel: updateChannel(installed?.channel), repo: REPO_URL, url: RELEASES_URL, checkedAt }

  if (typeof fetchImpl !== 'function') {
    return { ...base, ok: false, error: '这个环境里没有 fetch，查不了。' }
  }

  let results
  try {
    if (channel === 'beta') {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), Math.max(200, Number(timeoutMs) || 6000))
      try {
        const response = await fetchImpl(BETA_SOURCE.url, { signal: ctrl.signal, headers: { accept: 'application/json', 'user-agent': 'dsh-fish-update-check' } })
        if (!response?.ok) throw new Error('CI status lookup failed')
        const runs = (await response.json())?.workflow_runs
        const commit = commitId(Array.isArray(runs) && runs[0]?.head_sha)
        if (!commit) throw new Error('main has no successful CI run yet')
        const packageResponse = await fetchImpl(`https://raw.githubusercontent.com/${REPO}/${commit}/package.json`, { signal: ctrl.signal, headers: { 'user-agent': 'dsh-fish-update-check' } })
        if (!packageResponse?.ok) throw new Error('commit package lookup failed')
        const pkg = await packageResponse.json()
        if (pkg?.name !== NPM_PKG || !normalizeVersion(pkg.version)) throw new Error('invalid commit package')
        return { ...base, ok: true, known: true, latest: normalizeVersion(pkg.version), commit, source: BETA_SOURCE.name,
          url: `${REPO_URL}/commit/${commit}`, hasUpdate: installed?.channel !== 'beta' || commitId(installed.commit) !== commit }
      } finally { clearTimeout(timer) }
    }
    // 2026-12-10（PR #226 评审 1）：npm 官方源能连上就以它为准——镜像可以谎报版本，
    // 而且下载时镜像给的包不比对 npm 的 integrity。官方源不可达时才让镜像兜底。
    const totalMs = Math.max(200, Number(timeoutMs) || 6000)
    const deadline = Date.now() + totalMs
    const probeWithinBudget = async (src, budgetMs = totalMs) => {
      const remaining = deadline - Date.now()
      if (remaining <= 0) throw new Error('update probe budget exhausted')
      const local = new AbortController()
      const timer = setTimeout(() => local.abort(), Math.min(remaining, Math.max(200, budgetMs)))
      try { return await probe(src, fetchImpl, local.signal) } finally { clearTimeout(timer) }
    }
    try {
      const official = await probeWithinBudget(RELEASE_SOURCES[0], Math.floor(totalMs / 2))
      results = [{ status: 'fulfilled', value: official }]
    } catch {
      results = await Promise.allSettled(RELEASE_SOURCES.slice(1).map(src => probeWithinBudget(src)))
    }
  } catch (error) {
    return { ...base, ok: false, error: `连不上 GitHub 或无法校验更新目标：${String(error?.message || error).slice(0, 160)}` }
  }

  // 多个源都成功时取版本号最大的：镜像和 jsDelivr 都有缓存，可能比直连旧。
  // When the official npm registry is unavailable, a mirror may be stale or
  // dishonest. If GitHub has a stable release, a mirror cannot outrank it.
  const github = results.find(r => r.status === 'fulfilled' && r.value?.source === 'GitHub API')?.value || null
  let best = null
  for (const r of results) {
    if (r.status !== 'fulfilled' || !r.value) continue
    if (github && r.value.source === 'npmmirror 镜像' && compareVersion(r.value.version, github.version) > 0) continue
    if (!best || compareVersion(r.value.version, best.version) > 0) best = r.value
  }

  if (!best) {
    return {
      ...base,
      ok: false,
      error: `连不上 GitHub（等了 ${Math.round((Number(timeoutMs) || 6000) / 1000)} 秒）。国内时通时不通，过一会儿再试，或者开一下网络工具。`,
    }
  }

  return {
    ...base,
    ok: true,
    latest: best.version,
    source: best.source,
    integrity: best.source === 'npm' ? best.integrity || '' : '',
    shasum: best.source === 'npm' ? best.shasum || '' : '',
    // 不知道当前版本（读不到）时**不下判断**：既不说有新版本，也不说已经最新。
    // 谎报"有更新"会让人白下一趟；谎报"最新"更糟——他可能就一直停在旧版。
    known: Boolean(cur),
    hasUpdate: installed?.channel === 'beta' || (cur ? compareVersion(best.version, cur) > 0 : false),
  }
}
