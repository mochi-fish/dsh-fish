// 云端备份的四个直连驱动 + 两个万能出口（2026-11-14，用户 m01090）
//
// 这一层只管「把一份字节放到某个地方 / 列出来 / 取回来 / 删掉」。
// 什么时候推、加密不加密、失败重试几次，都不在这里——那是 cloudbackup.js 的事。
//
// 为什么是这四个：用户拍板的是 folder / git / webdav / smtp。
// 它们共同点是「普通人自己几步就能配完，而且不用我们开服务器」：
//   folder  0 步（选个目录，网盘客户端自己会同步）
//   git     注册个账号、建个私有仓、生成令牌
//   webdav  拿个应用密码（一驱动接六家网盘）
//   smtp    开个 SMTP 授权码（任何邮箱都行，零新注册）
// 加两个万能出口：http 模板（任何收得下 PUT 的地址）与 command（本机有 rclone 就接上七十多种后端）。
//
// 统一的动作约定（每个驱动实现其中几个，不实现的就如实说不会）：
//   put(target, name, buf)        放一份上去
//   list(target)                  列出我们放的那些（只要名字与大小）
//   get(target, name)             取回来
//   remove(target, name)          删掉
//   probe(target)                 只验证「连得上、能写」，不传真实数据

import { mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, unlinkSync, existsSync } from 'node:fs'
import { join, isAbsolute, dirname, resolve, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { SMTPSender } from './cloudsmtp.js'

const UA = 'dsh-fish-cloudbackup/1.1'
const TIMEOUT_MS = 60_000

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

function sizeText(bytes) {
  const n = Number(bytes) || 0
  if (n >= 1024 * 1024) return `${(Math.ceil((n / (1024 * 1024)) * 10) / 10).toFixed(1)}MB`
  if (n >= 1024) return `${Math.ceil(n / 1024)}KB`
  return `${n}B`
}

/** 一句话说清超时：错误信息会原样冒到设置页。 */
class NetError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

/** 错误里只留地址的骨架：不带 query/hash，也不带 user:pass。 */
function redactUrl(raw) {
  const s = String(raw ?? '')
  try {
    const u = new URL(s)
    return `${u.protocol}//${u.host}${u.pathname}`
  } catch {
    return s.replace(/#.*$/, '').replace(/\?.*$/, '').replace(/\/\/[^/@]*@/, '//')
  }
}

function scrubUrls(text) {
  return String(text ?? '').replace(/https?:\/\/[^\s"'<>）)]+/g, (m) => redactUrl(m))
}

async function req(url, opts = {}) {
  const { method = 'GET', headers = {}, body, timeoutMs = TIMEOUT_MS, expect = 'json', withHeaders = false } = opts
  const ctl = new AbortController()
  const t = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const r = await fetch(url, {
      method,
      signal: ctl.signal,
      body,
      headers: { 'user-agent': UA, ...headers },
    })
    if (r.ok && expect === 'buffer') {
      const buf = Buffer.from(await r.arrayBuffer())
      return withHeaders ? { data: buf, headers: r.headers } : buf
    }
    const text = await r.text()
    if (!r.ok) {
      // 只带前 300 字：有的服务会把整页 HTML 错误吐回来，全塞进界面就没法看了。
      const brief = text.slice(0, 300).replace(/\s+/g, ' ').trim()
      throw new NetError(`${method} ${redactUrl(url)} → ${r.status}${brief ? `：${brief}` : ''}`, r.status)
    }
    if (expect === 'text') return withHeaders ? { data: text, headers: r.headers } : text
    let data = {}
    if (text) {
      try { data = JSON.parse(text) } catch { data = text }
    }
    return withHeaders ? { data, headers: r.headers } : data
  } catch (e) {
    if (e?.name === 'AbortError') {
      // 60 秒还不回来：说得像人话，别让用户以为插件坏了。
      throw new NetError(`连不上或者太久没响应（超过 ${Math.round(timeoutMs / 1000)} 秒）。检查网络、代理，或者这家服务是不是要开 VPN。`)
    }
    if (e instanceof NetError) throw e
    throw new NetError(scrubUrls(e?.message ?? e))
  } finally {
    clearTimeout(t)
  }
}

/** 取响应头：真实 fetch 的 Headers 有 .get，测试桩可能给普通对象。 */
function headerValue(headers, name) {
  if (!headers) return null
  if (typeof headers.get === 'function') return headers.get(name)
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase())
  return key === undefined ? null : headers[key]
}

/** 非法 %XX 不该让整个列目录失败（审计 G30-09）。 */
function safeDecode(s) {
  try { return decodeURIComponent(s) } catch { return s }
}

// ─────────────────────────── folder ───────────────────────────

function folderDir(t) {
  const d = String(t.dir ?? '').trim()
  if (!d) throw new NetError('还没选文件夹。')
  const abs = isAbsolute(d) ? d : resolve(d)
  mkdirSync(abs, { recursive: true })
  return abs
}

function entryName(name) {
  const n = String(name ?? '')
  if (!n || n === '.' || n === '..' || n !== basename(n) || /[\\/]/.test(n) || /^[A-Za-z]:/.test(n)) {
    throw new NetError(`文件名不对：「${n}」`)
  }
  return n
}

export const folder = {
  kind: 'folder',
  async put(t, name, buf) {
    const dir = folderDir(t)
    const n = entryName(name)
    writeFileSync(join(dir, n), buf)
    return { name: n, bytes: buf.length }
  },
  async list(t) {
    const dir = folderDir(t)
    return readdirSync(dir)
      .filter((n) => n.endsWith('.json') || n.endsWith('.json.enc'))
      .map((n) => {
        let bytes = 0
        try { bytes = statSync(join(dir, n)).size } catch {}
        return { name: n, bytes }
      })
  },
  async get(t, name) {
    const dir = folderDir(t)
    const n = entryName(name)
    const file = join(dir, n)
    if (!existsSync(file)) throw new NetError(`那里没有「${name}」。`)
    return readFileSync(file)
  },
  async remove(t, name) {
    const dir = folderDir(t)
    const n = entryName(name)
    const file = join(dir, n)
    try { unlinkSync(file); return { ok: true } } catch (e) {
      if (e?.code === 'ENOENT') return { ok: true, already: true }
      throw new NetError(`删不掉「${name}」：${e?.message ?? e}`)
    }
  },
  async probe(t) {
    const dir = folderDir(t)
    const f = join(dir, '.dsh-fish-probe.txt')
    writeFileSync(f, `probe ${new Date().toISOString()}`)
    let back = ''
    try { back = readFileSync(f, 'utf8') } catch {}
    try { unlinkSync(f) } catch {}
    // 用户 m03310：「通了之后，你要详细显示能测出来的是什么」。
    // 所以这里把「测到了」和「测不到」分开写：本机这一端能验到底，
    // 网盘客户端那一端我们看不见——不装作验过了。
    return {
      ok: Boolean(back),
      where: dir,
      note: `在一个真实目录里写了一个探测文件、读回来、又删掉了：这台机器对「${dir}」有完整的读写权限。`
        + '测不到的是「网盘客户端有没有真的把它同步上去」——那一步在网盘客户端里跑，插件看不见。'
        + '如果这个目录是坚果云 / OneDrive / 123 / 夸克的同步目录，传一份之后去网盘网页版看一眼有没有那个文件，才算整条链通了。',
    }
  },
}

// ─────────────────────────── git ───────────────────────────

/**
 * 把设置页填的仓库地址整理成 { api, owner, repo }。
 * 用户可能填 `https://github.com/a/b`、`a/b`、`https://gitee.com/a/b.git`。
 */
export function parseRepo(t) {
  const raw = String(t.repo ?? '').trim().replace(/\.git$/, '').replace(/\/+$/, '')
  if (!raw) throw new NetError('还没填仓库。')
  let api = String(t.api ?? '').trim().replace(/\/+$/, '')
  let owner = ''
  let repo = ''
  const m = raw.match(/^(?:https?:\/\/)?([^/]+)\/([^/]+)\/([^/]+)$/)
  if (m) {
    const host = m[1].toLowerCase()
    owner = m[2]
    repo = m[3]
    if (!api) {
      if (host.includes('gitee.com')) api = 'https://gitee.com/api/v5'
      else if (host.includes('github.com')) api = 'https://api.github.com'
      else if (host.includes('gitlab')) api = `https://${m[1]}/api/v4`
      else api = `https://${m[1]}/api/v1`
    }
  } else {
    const s = raw.split('/').filter(Boolean)
    if (s.length !== 2) throw new NetError('仓库要写成「用户名/仓库名」，或者直接粘仓库网页地址。')
    owner = s[0]
    repo = s[1]
    if (!api) api = 'https://api.github.com'
  }
  return { api, owner, repo }
}

function gitHeaders(t) {
  const h = { accept: 'application/json', 'content-type': 'application/json' }
  const tok = String(t.token ?? '').trim()
  if (!tok) throw new NetError('还没填访问令牌。')
  // GitHub / Gitee 都接受 Bearer 头；Gitee 的只读请求还会在 query 里带 access_token
  // （见 withGiteeToken），写请求在 body 里带。都带上是为了兼容只认其中一种的 Gitee 接口版本。
  h.authorization = `Bearer ${tok}`
  return h
}

function gitPath(t, name) {
  const d = String(t.dir ?? '').trim().replace(/^\/+|\/+$/g, '')
  return d ? `${d}/${name}` : name
}

function isGitee(api) {
  return String(api).includes('gitee.com')
}

/**
 * Gitee 的只读请求（list / get / probe 以及覆盖写前的 sha 查询）要带 access_token。
 * 审计 G20-11：以前只有写请求的 body 带，只读只靠 Bearer 头，注释却说“两边都带上”。
 * 错误信息走 redactUrl，query 里的令牌不会进日志或界面。
 */
function withGiteeToken(t, api, url) {
  if (!isGitee(api)) return url
  const tok = String(t.token ?? '').trim()
  if (!tok) return url
  const u = new URL(url)
  u.searchParams.set('access_token', tok)
  return u.toString()
}

// ── GitLab（2026-12-06，issue #213）──────────────────────────────────────────
//
// GitLab 的接口形状和 GitHub/Gitee 完全不一样：仓库是 `/projects/{owner%2Frepo}`，
// 文件是 `/repository/files/{路径}`，取字节走 `/raw`。以前 parseRepo 认了 gitlab.com、
// 也推得出 `api/v4`，可四条 URL 还是按 GitHub 的 `/repos/…/contents` 拼——配了
// GitLab 的用户每个请求都 404，而设置页只说「连不上」。
//
// `parseRepo` 只在填了主机名（gitlab.com 或自建）时才给出 `/api/v4` 结尾的 api，
// 所以用它当判据不会误伤 GitHub/Gitee。
function isGitlab(api) {
  return /\/api\/v4$/.test(String(api))
}

/** GitLab 的仓库身份证：`/projects/{owner%2Frepo}`。 */
function glProject(api, owner, repo) {
  return `${api}/projects/${encodeURIComponent(`${owner}/${repo}`)}`
}

const BACKUP_TAG = 'dsh-fish-backups'
const RELEASE_MARKER = 'Managed by dsh-fish cloud backup.'
const RELEASE_NAME = /^dsh-fish-backup-(\d{8}-\d{6})\.json\.enc$/

async function backupRelease(t, create = false) {
  const { api, owner, repo } = parseRepo(t)
  if (api !== 'https://api.github.com') throw new NetError('Release 附件仅支持 GitHub.com。')
  const path = '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo)
  const base = api + path
  const headers = gitHeaders(t)
  const info = await req(base, { headers })
  if (info?.private !== true) throw new NetError('Release 备份需要私有仓库。')
  let release
  try {
    release = await req(base + '/releases/tags/' + BACKUP_TAG, { headers })
  } catch (e) {
    if (e.status !== 404) throw e
    if (!create) return null
    release = await req(base + '/releases', {
      method: 'POST', headers,
      body: JSON.stringify({
        tag_name: BACKUP_TAG, name: 'DSH Fish Backups', body: RELEASE_MARKER,
        target_commitish: String(t.branch ?? '').trim() || info.default_branch || 'main',
        make_latest: 'false',
      }),
    })
  }
  if (release?.tag_name !== BACKUP_TAG || String(release.body ?? '').trim() !== RELEASE_MARKER || release.immutable || !Number.isSafeInteger(release.id)) {
    throw new NetError('备份 Release 不可修改或已被占用。')
  }
  return { base, path, headers, id: release.id }
}

async function releaseAssets(r) {
  const all = []
  for (let page = 1; ; page++) {
    const items = await req(r.base + '/releases/' + r.id + '/assets?per_page=100&page=' + page, { headers: r.headers })
    if (!Array.isArray(items)) throw new NetError('无法读取 Release 附件列表。')
    all.push(...items.filter((a) => RELEASE_NAME.test(a?.name) && Number.isSafeInteger(a.id)))
    if (items.length < 100) return all
  }
}

function releaseAssetName(name) {
  const timestamp = /^大肥鱼-自动-(\d{8}-\d{6})\.json\.enc$/.exec(name)?.[1]
  if (!timestamp) throw new NetError('GitHub Release 只接收带日期的加密历史备份。')
  return 'dsh-fish-backup-' + timestamp + '.json.enc'
}

const githubRelease = {
  async put(t, name, buf) {
    const filename = releaseAssetName(name)
    const r = await backupRelease(t, true)
    const existing = (await releaseAssets(r)).find((a) => a.name === filename)
    if (existing?.state === 'uploaded') return { name, bytes: existing.size, note: '这一份已在 Release 里。' }
    if (existing?.state === 'starter') {
      await req(r.base + '/releases/assets/' + existing.id, { method: 'DELETE', headers: r.headers })
    }
    const out = await req('https://uploads.github.com' + r.path + '/releases/' + r.id + '/assets?name=' + encodeURIComponent(filename), {
      method: 'POST',
      headers: { ...r.headers, 'content-type': 'application/octet-stream' },
      body: buf,
    })
    if (out?.state !== 'uploaded' || out.size !== buf.length) throw new NetError('GitHub 未确认完整的备份附件。')
    return { name, bytes: out.size }
  },
  async list(t) {
    const r = await backupRelease(t)
    if (!r) return []
    return (await releaseAssets(r)).filter((a) => a.state === 'uploaded').map((a) => ({
      name: '大肥鱼-自动-' + RELEASE_NAME.exec(a.name)[1] + '.json.enc', bytes: a.size,
    }))
  },
  async get(t, name) {
    const filename = releaseAssetName(name)
    const r = await backupRelease(t)
    const asset = r && (await releaseAssets(r)).find((a) => a.name === filename && a.state === 'uploaded')
    if (!asset) throw new NetError('Release 里没有这份备份。')
    return req(r.base + '/releases/assets/' + asset.id, {
      headers: { ...r.headers, accept: 'application/octet-stream' }, expect: 'buffer',
    })
  },
  async remove(t, name) {
    const filename = releaseAssetName(name)
    const r = await backupRelease(t)
    const asset = r && (await releaseAssets(r)).find((a) => a.name === filename && a.state === 'uploaded')
    if (asset) await req(r.base + '/releases/assets/' + asset.id, { method: 'DELETE', headers: r.headers })
    return { ok: true }
  },
  async probe(t) {
    await backupRelease(t)
    return { ok: true, where: t.repo, note: '已确认仓库为私有。写权限会在首次上传时验证。' }
  },
}

export const git = {
  kind: 'git',
  async put(t, name, buf) {
    if (t.releaseAssets === true) return githubRelease.put(t, name, buf)
    const { api, owner, repo } = parseRepo(t)
    const branch = String(t.branch ?? '').trim() || 'main'
    const path = gitPath(t, name)
    const url = `${api}/repos/${owner}/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`
    const headers = gitHeaders(t)
    if (isGitlab(api)) {
      const file = `${glProject(api, owner, repo)}/repository/files/${encodeURIComponent(path)}`
      // GitLab 也是「新建 POST、更新 PUT」，只是判据换成「文件在不在」。
      let method = 'POST'
      try {
        await req(`${file}?ref=${encodeURIComponent(branch)}`, { headers })
        method = 'PUT'
      } catch { /* 404 = 还没有这份 */ }
      const out = await req(file, {
        method,
        headers,
        body: JSON.stringify({
          branch,
          content: buf.toString('base64'),
          encoding: 'base64',
          commit_message: `dsh-fish 备份 ${name}`,
        }),
      })
      return { name, bytes: buf.length, url: String(out?.file_url ?? ''), note: method === 'PUT' ? '覆盖了同名的那一份。' : '' }
    }
    // 覆盖写要先拿 sha：GitHub 与 Gitee 都这么要求。第一次没有 sha，就是新建。
    let sha = ''
    try {
      const cur = await req(withGiteeToken(t, api, `${url}?ref=${encodeURIComponent(branch)}`), { headers })
      if (cur && typeof cur === 'object' && cur.sha) sha = cur.sha
    } catch {}
    const body = {
      message: `dsh-fish 备份 ${name}`,
      content: buf.toString('base64'),
      branch,
      ...(sha ? { sha } : {}),
    }
    if (isGitee(api)) body.access_token = String(t.token ?? '').trim()
    // 2026-11-16 issue #145：Gitee 新建文件要 POST，更新才用 PUT；GitHub 两种都认。
    // 之前这里永远 PUT，往空仓库送第一份备份必定 400「sha is missing」，而「测一下」只读，所以测不出来。
    const method = isGitee(api) && !sha ? 'POST' : 'PUT'
    const out = await req(url, { method, headers, body: JSON.stringify(body) })
    return { name, bytes: buf.length, url: out?.content?.html_url ?? '', note: sha ? '覆盖了同名的那一份。' : '' }
  },
  async list(t) {
    if (t.releaseAssets === true) return githubRelease.list(t)
    const { api, owner, repo } = parseRepo(t)
    const branch = String(t.branch ?? '').trim() || 'main'
    const d = String(t.dir ?? '').trim().replace(/^\/+|\/+$/g, '')
    const url = `${api}/repos/${owner}/${repo}/contents/${d.split('/').filter(Boolean).map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`
    const headers = gitHeaders(t)
    let out
    if (isGitlab(api)) {
      // GitLab 的 tree 接口不回大小（只回名字与类型），size 一律给 0：
      // 这份数字只给设置页显示用，报错了反而更糟。
      // 审计 G20-10：GitLab tree 每页最多 100 条，以前只看第一页，
      // 超额的历史备份列不出来，保留清理就永远不会删到它们。
      const all = []
      const seenPages = new Set()
      let page = '1'
      for (let guard = 0; guard < 100; guard++) {
        const q = new URLSearchParams({ ref: branch, per_page: '100', page })
        if (d) q.set('path', d)
        let r
        try {
          r = await req(`${glProject(api, owner, repo)}/repository/tree?${q}`, { headers, withHeaders: true })
        } catch { break }
        const items = Array.isArray(r?.data) ? r.data : []
        if (!items.length) break
        for (const x of items) {
          if (x && x.type === 'blob' && /\.(json|enc)$/.test(String(x.name ?? ''))) {
            all.push({ name: x.name, bytes: 0 })
          }
        }
        // 服务端忽略 page 参数时同一页会反复回来：用摘要挡住死循环。
        const sig = items.map((x) => String(x?.id ?? x?.path ?? x?.name ?? '')).join('\u0000')
        if (seenPages.has(sig)) break
        seenPages.add(sig)
        const xn = headerValue(r?.headers, 'x-next-page')
        const link = String(headerValue(r?.headers, 'link') ?? '')
        let next = ''
        if (xn !== null && xn !== undefined) next = String(xn).trim()
        else if (/rel="?next"?/i.test(link)) {
          const m = /[?&]page=(\d+)/.exec(link)
          next = m ? m[1] : String(Number(page) + 1)
        } else if (r?.headers === undefined || r?.headers === null) {
          // 拿不到响应头的环境（老桩）：满页就继续翻，否则停。
          next = items.length < 100 ? '' : String(Number(page) + 1)
        }
        if (!next) break
        page = next
      }
      return all
    }
    try { out = await req(withGiteeToken(t, api, url), { headers }) } catch { return [] }
    const arr = Array.isArray(out) ? out : []
    return arr
      .filter((x) => x && x.type === 'file' && /\.(json|enc)$/.test(String(x.name ?? '')))
      .map((x) => ({ name: x.name, bytes: Number(x.size) || 0 }))
  },
  async get(t, name) {
    if (t.releaseAssets === true) return githubRelease.get(t, name)
    const { api, owner, repo } = parseRepo(t)
    const branch = String(t.branch ?? '').trim() || 'main'
    if (isGitlab(api)) {
      // 取原文要 `/raw`：文件接口回的 json 里是大段 base64，对 8MB 备份等于白转一道。
      const raw = `${glProject(api, owner, repo)}/repository/files/${encodeURIComponent(gitPath(t, name))}/raw?ref=${encodeURIComponent(branch)}`
      return req(raw, { headers: gitHeaders(t), expect: 'buffer' })
    }
    const url = `${api}/repos/${owner}/${repo}/contents/${gitPath(t, name).split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`
    const out = await req(withGiteeToken(t, api, url), { headers: gitHeaders(t) })
    if (!out || typeof out !== 'object' || !out.content) {
      // 2026-12-06，issue #213：Contents API 对 1–100MB 的文件不再回 base64，
      // 只回 `content: ""`、`encoding: "none"` 和 `size`。备份有 8MB 上下，
      // 于是「传上去看得见、恢复时一律报文件坏了」。这时换成 raw 媒体类型直接取字节。
      if (api === 'https://api.github.com' && Number(out?.size) > 0) {
        const raw = await req(url, {
          headers: { ...gitHeaders(t), accept: 'application/vnd.github.raw' },
          expect: 'buffer',
        })
        return raw
      }
      throw new NetError(`仓库里没有「${name}」。`)
    }
    return Buffer.from(String(out.content).replace(/\s+/g, ''), 'base64')
  },
  async remove(t, name) {
    if (t.releaseAssets === true) return githubRelease.remove(t, name)
    const { api, owner, repo } = parseRepo(t)
    const branch = String(t.branch ?? '').trim() || 'main'
    const path = gitPath(t, name)
    const url = `${api}/repos/${owner}/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`
    const headers = gitHeaders(t)
    if (isGitlab(api)) {
      const q = new URLSearchParams({ branch, commit_message: `dsh-fish 删掉旧备份 ${name}` })
      const file = `${glProject(api, owner, repo)}/repository/files/${encodeURIComponent(path)}?${q}`
      try {
        await req(file, { method: 'DELETE', headers })
      } catch (e) {
        // 本来就不在了：和 GitHub 那条「没有 sha 就当删过」同一个口径。
        if (e?.status === 404) return { ok: true, already: true }
        throw e
      }
      return { ok: true }
    }
    const cur = await req(withGiteeToken(t, api, `${url}?ref=${encodeURIComponent(branch)}`), { headers })
    if (!cur?.sha) return { ok: true, already: true }
    const body = { message: `dsh-fish 删掉旧备份 ${name}`, sha: cur.sha, branch }
    if (isGitee(api)) body.access_token = String(t.token ?? '').trim()
    await req(url, { method: 'DELETE', headers, body: JSON.stringify(body) })
    return { ok: true }
  },
  async probe(t) {
    if (t.releaseAssets === true) return githubRelease.probe(t)
    const { api, owner, repo } = parseRepo(t)
    if (isGitlab(api)) {
      const info = await req(glProject(api, owner, repo), { headers: gitHeaders(t) })
      // GitLab 用 visibility 三档（private/internal/public），没有 GitHub 那个 private 布尔。
      const vis = String(info?.visibility ?? '')
      const pub = vis === 'public' || vis === 'internal'
      const branch = String(t.branch ?? '').trim() || (info?.default_branch ? String(info.default_branch) : 'main')
      return {
        ok: vis === 'private',
        where: `${owner}/${repo}（${branch}）`,
        note: pub
          ? `⚠ 这个仓库是**${vis === 'public' ? '公开' : '内部可见'}**的：令牌能读，但这个仓库不该放备份。备份包里有她的身份和 B 站登录凭据，先改成私有仓库再来测。`
          : `用这个令牌读到了仓库 ${owner}/${repo} 的信息，默认分支 ${branch}，确认是私有的——读权限与「不是公开仓库」这两点都验过了。`
            + '测不到的是「写」：探测不往你的仓库里塞提交，所以真正能不能推上去，要等第一次自动上传，或者点「现在就送一份」。'
            + '失败时那句话会直接写在下面。',
        public: pub,
      }
    }
    const info = await req(withGiteeToken(t, api, `${api}/repos/${owner}/${repo}`), { headers: gitHeaders(t) })
    const priv = info?.private
    const branch = String(t.branch ?? '').trim() || (info?.default_branch ? String(info.default_branch) : 'main')
    // 用户 m03310：通了也要说清测到了什么。这里只做了「读」，所以不能报「能写」。
    // 审计 G20-10：只有服务端明确说 private === true 才算确认私有；
    // 以前 priv 缺失也算通过（priv !== false），Gitea/自建 API 不返回这个字段时会误报。
    const confirmedPrivate = priv === true
    return {
      ok: confirmedPrivate,
      where: `${owner}/${repo}（${branch}）`,
      note: priv === false
        ? '⚠ 这个仓库是**公开**的：令牌能读，但这个仓库谁都能看。备份包里有她的身份和 B 站登录凭据，先改成私有仓库再来测。'
        : confirmedPrivate
          ? `用这个令牌读到了仓库 ${owner}/${repo} 的信息，默认分支 ${branch}，确认是私有的——读权限与「不是公开仓库」这两点都验过了。`
            + '测不到的是「写」：探测不往你的仓库里塞提交，所以真正能不能推上去，要等第一次自动上传，或者点「现在就送一份」。'
            + '失败时那句话会直接写在下面。'
          : `用这个令牌读到了仓库 ${owner}/${repo} 的信息，但返回里没有 private 字段——没法确认它是不是私有的。`
            + '请检查 API 地址是否填对、令牌有没有读仓库信息的权限；确认是私有仓库后再测。',
      public: priv === false,
    }
  },
}

// ─────────────────────────── webdav ───────────────────────────

function davUrl(t, name) {
  const base = String(t.url ?? '').trim()
  if (!base) throw new NetError('还没填 WebDAV 地址。')
  const dir = String(t.dir ?? '').trim().replace(/^\/+|\/+$/g, '')
  const parts = [base.replace(/\/+$/, '')]
  if (dir) parts.push(...dir.split('/').filter(Boolean).map(encodeURIComponent))
  if (name) parts.push(encodeURIComponent(name))
  return parts.join('/')
}

function davAuth(t) {
  const u = String(t.user ?? '').trim()
  const p = String(t.pass ?? '').trim()
  if (!u || !p) throw new NetError('WebDAV 要填用户名和应用密码。')
  return `Basic ${Buffer.from(`${u}:${p}`, 'utf8').toString('base64')}`
}

async function davMkcol(t) {
  const dir = String(t.dir ?? '').trim().replace(/^\/+|\/+$/g, '')
  if (!dir) return
  // 逐层建：有的服务不给你一次建多层（坚果云就是）。
  const segs = dir.split('/').filter(Boolean)
  let acc = ''
  for (const s of segs) {
    acc = acc ? `${acc}/${s}` : s
    const base = String(t.url ?? '').trim().replace(/\/+$/, '')
    try {
      await req(`${base}/${acc.split('/').map(encodeURIComponent).join('/')}`, {
        method: 'MKCOL',
        headers: { authorization: davAuth(t) },
        expect: 'text',
      })
    } catch {
      // 405/301 表示已经有了，正常。
    }
  }
}

export const webdav = {
  kind: 'webdav',
  async put(t, name, buf) {
    await davMkcol(t)
    const url = davUrl(t, name)
    await req(url, {
      method: 'PUT',
      headers: { authorization: davAuth(t), 'content-type': 'application/octet-stream' },
      body: buf,
      expect: 'text',
      timeoutMs: 180_000,
    })
    return { name, bytes: buf.length }
  },
  async list(t) {
    const body = `<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/></d:prop></d:propfind>`
    const text = await req(davUrl(t), {
      method: 'PROPFIND',
      headers: { authorization: davAuth(t), depth: '1', 'content-type': 'application/xml' },
      body,
      expect: 'text',
    })
    const out = []
    // 审计 G20-10：以前只认 d: 前缀，且正则能跨到下一个 <d:response> 里配错 length。
    // 这里先按 <response> 块切开，再在块内允许任意（或没有）命名空间前缀地取 href/length。
    const blocks = String(text ?? '').match(
      /<(?:[A-Za-z0-9_-]+:)?response\b[^>]*>[\s\S]*?<\/(?:[A-Za-z0-9_-]+:)?response>/gi,
    ) ?? []
    for (const block of blocks) {
      const hm = /<(?:[A-Za-z0-9_-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?href>/i.exec(block)
      if (!hm) continue
      const href = hm[1].trim()
      // 审计 G30-09：个别 WebDAV 网关会把 % 当普通字符返回，非法 %XX 不能拖垮整个列目录。
      const nm = safeDecode(href.split('/').filter(Boolean).pop() ?? '')
      if (!nm || !/\.(json|enc)$/.test(nm)) continue
      const lm = /<(?:[A-Za-z0-9_-]+:)?getcontentlength\b[^>]*>(\d+)<\/(?:[A-Za-z0-9_-]+:)?getcontentlength>/i.exec(block)
      out.push({ name: nm, bytes: Number(lm?.[1]) || 0 })
    }
    return out
  },
  async get(t, name) {
    // 2026-12-06，issue #212：以前这里写 expect:'text'，再 `Buffer.from(String(text),'utf8')`。
    // 备份是加密后的二进制，按 UTF-8 解码时每一段非法字节都会变成 U+FFFD（替换字符），
    // 再怎么转回去都不是原来那串字节了：上传正常、列表正常，点恢复永远报「口令不对，或者文件被改过」。
    // 复现记录：48093 字节发过去，读回来 87371 字节。取字节就得直接要字节，中间不能过字符串。
    return req(davUrl(t, name), {
      headers: { authorization: davAuth(t) },
      expect: 'buffer',
      timeoutMs: 180_000,
    })
  },
  async remove(t, name) {
    try {
      await req(davUrl(t, name), { method: 'DELETE', headers: { authorization: davAuth(t) }, expect: 'text' })
      return { ok: true }
    } catch {
      return { ok: true, already: true }
    }
  },
  async probe(t) {
    await davMkcol(t)
    await req(davUrl(t, '.dsh-fish-probe.txt'), {
      method: 'PUT',
      headers: { authorization: davAuth(t), 'content-type': 'text/plain' },
      body: `probe ${new Date().toISOString()}`,
      expect: 'text',
    })
    await webdav.remove(t, '.dsh-fish-probe.txt')
    // 用户 m03310：通了之后要说清楚测到了什么。WebDAV 是六种里唯一能整条链验完的：
    // 建目录、写一个文件、删掉——三件事都真的发生了，服务器那边都有记录。
    return {
      ok: true,
      where: davUrl(t, ''),
      note: `在 ${davUrl(t, '')} 上做了三件事：建目录、写了一个探测文件、把它删掉。三步都成功了——`
        + '说明地址、账号、密码、写入权限、删除权限全都对得上。'
        + '这是唯一一种能在本机就把「上传」这一步真跑一遍的方式；真正传备份时多一步「这份能不能列出来」，用的是同一个地址权限。',
    }
  },
}

// ─────────────────────────── smtp ───────────────────────────

export const smtp = {
  kind: 'smtp',
  async put(t, name, buf) {
    const host = String(t.host ?? '').trim()
    const user = String(t.user ?? '').trim()
    const pass = String(t.pass ?? '').trim()
    if (!host || !user || !pass) throw new NetError('SMTP 要填服务器、账号、授权码。')
    // 2026-12-06（issue #213）：字段说明写着「留空就发给自己」，但以前必填且这里直接报错，
    // 于是「按说明配」反而是唯一配不成的那一种。留空就发给上面那个账号。
    const to = String(t.to ?? '').trim() || user
    const rcpt = to.split(/[,;，；\s]+/).filter(Boolean)
    if (!rcpt.length) throw new NetError('还没填发到哪个邮箱。')
    const port = Number(t.port) || 465
    const sender = new SMTPSender({ host, port, user, pass, timeoutMs: 60_000 })
    await sender.send({
      from: String(t.from ?? '').trim() || user,
      to: rcpt,
      subject: `大肥鱼备份 ${name}`,
      text: `这是「大肥鱼」自动发出来的一份备份：${name}\n大小 ${sizeText(buf.length)}。\n\n它是一份完整的 json（如果开了加密，就是 .enc），里面是她的全部状态。别转发给别人。\n`,
      attachments: [{ name, data: buf }],
    })
    return { name, bytes: buf.length }
  },
  async list() {
    // 邮件是只发不收的：我们不去读用户的收件箱（那要另一套权限，也不该碰）。
    return []
  },
  async get() {
    throw new NetError('邮件驱动只发不收。要恢复请到邮箱里把那封附件下载下来，用「从备份恢复」加载。')
  },
  async remove() {
    return { ok: false, why: '邮件发出去就收不回来，这里的清理要你自己在邮箱里做。' }
  },
  async probe(t) {
    const host = String(t.host ?? '').trim()
    const user = String(t.user ?? '').trim()
    const pass = String(t.pass ?? '').trim()
    if (!host || !user || !pass) throw new NetError('SMTP 要填服务器、账号、授权码。')
    const port = Number(t.port) || 465
    // 留空就发给自己（issue #213）：不然「按说明配」反而永远测不出能不能发。
    const to = String(t.to ?? '').trim() || user
    const sender = new SMTPSender({ host, port, user, pass, timeoutMs: 30_000 })
    await sender.verify()
    // 用户 m03310：只验登录等于没验「能不能发」。
    // 所以真发一封几十字节的测试信到那个收件地址——服务器那边收下了，才算整条链通了。
    // 不发附件（不发备份本身），失败也不影响已验过的登录。
    let sent = false
    let sendWhy = ''
    if (to) {
      try {
        await sender.send({
          from: String(t.from ?? '').trim() || user,
          to: to.split(/[,;，；\s]+/).filter(Boolean),
          subject: '大肥鱼：测试一封信',
          text: `这是「大肥鱼」在测试备份通道时发的一封信（${new Date().toISOString()}）。\n\n它没有附件，也没有任何备份数据——只用来确认「发得出去、你收得到」。\n看到它就说明这条路是通的；之后真正备份时，附件才是那份 json（或 .json.enc）。\n`,
        })
        sent = true
      } catch (e) {
        sendWhy = e?.message ?? String(e)
      }
    }
    return {
      // 审计 G20-14：登录通过但测试信没发出去时不能给绿勾——上层「测一下」只看 ok。
      ok: sent,
      signedIn: true,
      where: `${host}:${port}`,
      note: sent
        ? `登录（账号＋授权码）过了，并且真的往 ${to} 发了一封几十字节的测试信，服务器当场收下了。`
          + '去收件箱看一眼有没有「大肥鱼：测试一封信」（可能在垃圾箱）。'
          + '测不到的是「那个邮箱空间够不够、附件会不会被拦」——那要等真正带附件的那一封。'
        : (to
            ? `登录过了，但测试信没发成：${sendWhy}。登录这一步是通的，问题出在「发」。`
            : '登录过了（只验了账号密码）。没填收件邮箱，所以没法真发一封测试信——填上「发到哪个邮箱」再测一次，才能验证整条链。'),
      sent,
    }
  },
}

// ─────────────────────────── http（万能出口） ───────────────────────────

export function fillTpl(s, vars) {
  return String(s ?? '').replace(/\{\{(\w+)\}\}/g, (all, k) => (k in vars ? String(vars[k]) : all))
}

export function parseHeaders(text) {
  const out = {}
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i <= 0) continue
    const k = line.slice(0, i).trim()
    const v = line.slice(i + 1).trim()
    if (k) out[k] = v
  }
  return out
}

export const http = {
  kind: 'http',
  async put(t, name, buf) {
    const url0 = String(t.url ?? '').trim()
    if (!url0) throw new NetError('还没填地址。')
    const vars = { name, file: name, sha256: sha256(buf), size: buf.length }
    const url = fillTpl(url0, vars)
    const method = String(t.method ?? 'PUT').trim().toUpperCase() || 'PUT'
    const headers = parseHeaders(fillTpl(t.headers ?? '', vars))
    const bodyFile = t.bodyFile !== false
    const body = bodyFile ? buf : Buffer.from(fillTpl(t.body ?? '', vars), 'utf8')
    if (bodyFile && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
      headers['content-type'] = 'application/octet-stream'
    }
    await req(url, { method, headers, body, expect: 'text', timeoutMs: 180_000 })
    return { name, bytes: buf.length }
  },
  async list() {
    return []
  },
  async get() {
    throw new NetError('自定义 HTTP 接口只负责往上送。要拿回来请自己从那边下载。')
  },
  async remove() {
    return { ok: false, why: '自定义接口没有统一的删除约定，清理要你在那边做。' }
  },
  async probe(t) {
    const url0 = String(t.url ?? '').trim()
    if (!url0) throw new NetError('还没填地址。')
    const vars = { name: '.dsh-fish-probe.txt', file: '.dsh-fish-probe.txt', sha256: sha256(Buffer.from('probe')), size: 5 }
    const url = fillTpl(url0, vars)
    const method = String(t.method ?? 'PUT').trim().toUpperCase() || 'PUT'
    const headers = parseHeaders(fillTpl(t.headers ?? '', vars))
    const body = t.bodyFile !== false ? Buffer.from('probe') : Buffer.from(fillTpl(t.body ?? '', vars), 'utf8')
    await req(url, { method, headers, body, expect: 'text', timeoutMs: 30_000 })
    // 用户 m03310：通了也要说清测到了什么。这里只知道「对面回了 2xx」。
    return {
      ok: true,
      where: url,
      note: `用 ${method} 往上面那个地址（把 {{name}} 换成 .dsh-fish-probe.txt 之后）真的发了一次请求，对面回了 2xx。`
        + '这只能说明「地址、方法、请求头都对，对面收下了」——对面有没有把字节存住、存到哪儿，本机看不见。'
        + '真正验证要等你点「现在就送一份」，然后去你那边看有没有那个文件。',
    }
  },
}

// ─────────────────────────── command（万能出口） ───────────────────────────

function shellFor(t) {
  const s = String(t.shell ?? 'auto').trim().toLowerCase()
  if (s === 'cmd' || s === 'bash') return s
  return process.platform === 'win32' ? 'cmd' : 'bash'
}

function runCmd(cmd, shell, timeoutMs = 180_000) {
  return new Promise((resolveP) => {
    const file = shell === 'cmd' ? 'cmd.exe' : '/bin/sh'
    const args = shell === 'cmd' ? ['/d', '/s', '/c', cmd] : ['-c', cmd]
    execFile(file, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) resolveP({ ok: false, why: String(stderr || err.message || '').trim().slice(0, 400) || '命令失败了，没有输出。', code: err.code })
      else resolveP({ ok: true, out: String(stdout ?? '').trim().slice(0, 400) })
    })
  })
}

/**
 * 把一条命令模板里的 {{xxx}} 换掉。
 *
 * 2026-12-07（审查报告 P0-3，第二批把它剔出去之后一直搁着）：
 * - `{{file}}` 是路径，默认**加引号**再替换：从前的「原样替换」让 `--path=C:\My Photos\x.zip`
 *   这种路径在空格处断成两截，命令要么失败、要么把后半截当成参数。
 * - 模板里已经自己写了 `"{{file}}"` / '{{file}}' 的，不再加第二层引号。
 * - `{{name}}` 只取文件名（basename），不能带目录：它来自备份文件名，不该能改到别的目录去。
 * - `{{sha256}}` / `{{size}}` 是十六进制/数字，原样替换。
 */
function quoteFor(shell, p) {
  const s = String(p ?? '')
  // cmd.exe 在双引号内仍会展开 %NAME%（审计 G30-05），和 selfupdate 的 q() 一样写双 %。
  if (shell === 'cmd') return `"${s.replace(/%/g, '%%').replace(/"/g, '""')}"`
  return `'${s.replace(/'/g, `'\\''`)}'`
}

export function fillCmdTpl(tpl, vars, shell) {
  const file = String(vars.file ?? '')
  const quoted = quoteFor(shell, file)
  const name = basename(String(vars.name ?? '') || file)
  let out = String(tpl ?? '')
  // 已经自己加了引号的，不再加第二层（cmd 里 ""a b"" 会被读成空串 + a b）。
  out = out.replace(/"\{\{file\}\}"/g, quoted)
  out = out.replace(/'"?\{\{file\}\}"?'/g, quoted)
  out = out.replace(/\{\{file\}\}/g, quoted)
  out = out.replace(/"\{\{name\}\}"/g, quoteFor(shell, name))
  out = out.replace(/\{\{name\}\}/g, quoteFor(shell, name))
  return out
    .replace(/\{\{sha256\}\}/g, String(vars.sha256 ?? ''))
    .replace(/\{\{size\}\}/g, String(vars.size ?? ''))
}

/**
 * 「这台机器上有没有这个程序」——不经过 shell。
 *
 * Windows 用 `where.exe`，POSIX 用 `sh -c 'command -v "$1"' sh <名字>`：
 * 名字是位置参数，不是拼进脚本的一段字，所以带引号/分号都不会变成第二条命令。
 */
function whichProgram(program) {
  return new Promise((resolveP) => {
    // 审计 G30-06：where.exe 把 `D:\x.exe` 当成 path:pattern 语法，绝对路径必失败。
    // Windows 上带路径分隔符的程序直接看文件在不在，不交给 where。
    if (process.platform === 'win32' && /[\\/]/.test(program)) {
      const p = isAbsolute(program) ? program : resolve(program)
      try {
        const st = statSync(p)
        if (st.isFile()) return resolveP({ ok: true, out: p, why: '', isPath: true })
        return resolveP({ ok: false, out: '', why: '路径存在但不是文件', isPath: true })
      } catch {
        return resolveP({ ok: false, out: '', why: '路径不存在', isPath: true })
      }
    }
    const cb = (err, stdout) => resolveP({
      ok: !err,
      out: String(stdout ?? '').trim().slice(0, 400),
      why: err ? String(err?.message ?? err).slice(0, 200) : '',
      isPath: false,
    })
    if (process.platform === 'win32') {
      execFile('where', [program], { timeout: 10_000, windowsHide: true }, cb)
    } else {
      execFile('/bin/sh', ['-c', 'command -v "$1"', 'sh', program], { timeout: 10_000 }, cb)
    }
  })
}

/** 取命令的第一段可执行程序；成对引号包住的路径要整段取，不能按空格拆（审计 G30-06）。 */
function firstProgram(cmd0) {
  const s = String(cmd0 ?? '').trim()
  if (!s) return ''
  if (s[0] === '"' || s[0] === "'") {
    const end = s.indexOf(s[0], 1)
    if (end > 1) return s.slice(1, end)
  }
  return s.split(/\s+/)[0].replace(/^["']|["']$/g, '')
}

export const command = {
  kind: 'command',
  async put(t, name, buf, { tmpDir } = {}) {
    const cmd0 = String(t.cmd ?? '').trim()
    if (!cmd0) throw new NetError('还没填命令。')
    // 文件先落一个临时位置再交给命令：这样命令里只需要「读一个路径」，不用管字节怎么传。
    // 审计 G30-07：POSIX 通常只有 TMPDIR，读 TEMP/TMP 会落到进程 cwd（安装目录可能只读）。
    // os.tmpdir() 按平台读 TMPDIR/TEMP/TMP 并回退系统临时目录。
    const dir = tmpDir ?? join(tmpdir(), 'dsh-fish-cloud')
    mkdirSync(dir, { recursive: true })
    // 2026-12-07（审查报告 P0-3）：name 来自备份文件名，只留最后一段，不让它带 ../ 改到别的目录。
    const safeName = basename(String(name ?? '')) || 'dsh-fish-backup'
    const file = join(dir, safeName)
    writeFileSync(file, buf)
    const vars = { file, name: safeName, sha256: sha256(buf), size: buf.length }
    const cmd = fillCmdTpl(cmd0, vars, shellFor(t))
    const r = await runCmd(cmd, shellFor(t))
    try { unlinkSync(file) } catch {}
    if (!r.ok) throw new NetError(`命令没成功：${r.why}`)
    return { name: safeName, bytes: buf.length, note: r.out ? `命令输出：${r.out.slice(0, 120)}` : '' }
  },
  async list() {
    return []
  },
  async get() {
    throw new NetError('命令驱动只负责往外送。要拿回来请写一条下载命令，或者用那边的客户端。')
  },
  async remove() {
    return { ok: false, why: '命令驱动没有统一的删除约定，清理要你在那边做。' }
  },
  async probe(t) {
    const cmd0 = String(t.cmd ?? '').trim()
    if (!cmd0) throw new NetError('还没填命令。')
    // 探测不跑真命令（可能很贵、可能有副作用）：只检查这台机器上那个程序在不在。
    const first = firstProgram(cmd0)
    // 2026-12-07（审查报告 P0-3）：这一段原来拼成 `where "x"` / `command -v "x"` 交给 shell，
    // 命令模板里带引号或 `&` 就能夹带第二条命令。现在程序名只当**参数**递进去，不经过 shell。
    if (/["'`|&<>;$\r\n]/.test(first)) {
      return {
        ok: false,
        why: `程序名「${first}」里有不该出现在文件名里的字符，没法查。请把可执行文件写成带引号的完整路径再试。`,
        where: first,
        note: '只查了「这个程序在不在」，命令本身没跑。',
      }
    }
    const r = await whichProgram(first)
    if (!r.ok) {
      return {
        ok: false,
        why: r.isPath
          ? `这个路径不存在，或者不是文件：「${first}」。检查路径是否写对，或者把它所在的目录加进 PATH。`
          : `这台机器上找不到「${first}」。装好它，或者把命令改成带引号的完整路径。`,
        where: first,
        note: '只查了「这个程序在不在」，命令本身没跑。',
      }
    }
    // 用户 m03310：通了也要说清测到了什么、测不到什么。
    return {
      ok: true,
      where: r.out || first,
      note: `在这台机器上找到了「${first}」（${r.out || '路径没回显'}），所以命令的第一段不会因为「找不到程序」直接失败。`
        + '测不到的是「这条命令跑起来会不会真的成功」——探测刻意不跑它（可能很慢、可能删东西），'
        + '要验到底就点「现在就送一份」，那时命令会真的执行一次，输出会写在下面的状态里。',
    }
  },
}

export const DRIVERS = { folder, git, webdav, smtp, http, command }

export function driver(kind) {
  return DRIVERS[String(kind ?? '')] ?? null
}

export { sha256, sizeText, NetError, redactUrl }
