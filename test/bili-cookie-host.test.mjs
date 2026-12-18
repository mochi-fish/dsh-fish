/**
 * bili-cookie-host.test.mjs —— 登录态只发往 https://api.bilibili.com（issue #211）。
 *
 * 以前 raw() 对任何地址都默认带 cookie，resolveUrl 只看 `^https?://`：
 * 她「看一个链接」，那个主机就收到整串 SESSDATA / bili_jct。
 * 全部用假 fetch，不碰真网络。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createClient, cookieAllowed, biliLinkHost, normalizeCookie } from '../lib/bili.js'
import { lookOnce } from '../lib/look.js'
import { normalizeConfig } from '../lib/settings.js'

const COOKIE = 'SESSDATA=SECRET_SESS; bili_jct=SECRET_JCT; DedeUserID=1; buvid3=B3'
const VIEW = { code: 0, data: { bvid: 'BV1xx411c7mD', aid: 1, cid: 2, title: 't', owner: { name: 'up' } } }

/** 假 fetch：记下每次请求的地址和 cookie 头；落地地址由 land 决定 */
function mkFetch(land = (u) => u) {
  const calls = []
  const f = async (url, init = {}) => {
    calls.push({ url: String(url), cookie: init.headers?.cookie ?? '' })
    const text = JSON.stringify(VIEW)
    return { url: land(String(url)), status: 200, text: async () => text, json: async () => VIEW }
  }
  f.calls = calls
  return f
}

const client = (fetchImpl) =>
  createClient({ fetchImpl, cookie: COOKIE, minIntervalMs: 1, jitterMs: 0, random: () => 0 })

test('cookieAllowed：只认 https://api.bilibili.com（默认端口）', () => {
  assert.equal(cookieAllowed('https://api.bilibili.com/x/web-interface/view?bvid=BV1xx411c7mD'), true)
  for (const u of [
    'http://api.bilibili.com/x/web-interface/view',
    'https://api.bilibili.com:8443/x',
    'https://api.bilibili.com.example.org/x',
    'https://www.bilibili.com/video/BV1xx411c7mD',
    'https://b23.tv/abc123',
    'https://aisubtitle.hdslb.com/bfs/subtitle/x.json',
    'http://127.0.0.1:8080/',
    'https://evil.example/?api.bilibili.com',
    '不是链接',
    '',
  ]) {
    assert.equal(cookieAllowed(u), false, u)
  }
})

test('biliLinkHost：B 站自己的短链和页面才算', () => {
  for (const u of ['https://b23.tv/abc123', 'http://b23.tv/abc123', 'https://bili2233.cn/x', 'https://www.bilibili.com/festival/x', 'https://m.bilibili.com/x']) {
    assert.equal(biliLinkHost(u), true, u)
  }
  for (const u of [
    'http://127.0.0.1:8080/',
    'https://evil.example/b23.tv/abc',
    'https://b23.tv@evil.example/abc',
    'https://b23.tv:8443/abc',
    'https://bilibili.com.evil.example/',
    'https://notbilibili.com/',
    'ftp://b23.tv/abc',
  ]) {
    assert.equal(biliLinkHost(u), false, u)
  }
})

test('api.bilibili.com 的请求照旧带登录态', async () => {
  const f = mkFetch()
  const r = await client(f).view('BV1xx411c7mD')
  assert.equal(r.ok, true)
  const api = f.calls.filter((c) => c.url.startsWith('https://api.bilibili.com/'))
  assert.ok(api.length >= 1)
  for (const c of api) assert.match(c.cookie, /SESSDATA=SECRET_SESS/)
})

test('resolveUrl：别的主机不联网，cookie 一个字都不出去（#211 的复现）', async () => {
  const f = mkFetch()
  const c = client(f)
  for (const u of ['http://127.0.0.1:12345/', 'https://evil.example/watch?x=1', 'https://b23.tv@evil.example/abc']) {
    const r = await c.resolveUrl(u)
    assert.equal(r.ok, false, u)
    assert.equal(r.code, 'NOT_BILI', u)
  }
  assert.equal(f.calls.length, 0)
})

test('resolveUrl：b23 短链照常解开，但请求不带登录态', async () => {
  const f = mkFetch(() => 'https://www.bilibili.com/video/BV1xx411c7mD?p=1')
  const r = await client(f).resolveUrl('https://b23.tv/abc123')
  assert.equal(r.ok, true)
  assert.equal(r.data.bvid, 'BV1xx411c7mD')
  assert.deepEqual(f.calls.map((c) => c.url), ['https://b23.tv/abc123'])
  assert.equal(f.calls[0].cookie, '')
})

test('bili_look what=video：递来的不是 B 站链接就直说，不去打开', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cookiehost-'))
  try {
    const f = mkFetch()
    const r = await lookOnce({ what: 'video', bvid: 'http://127.0.0.1:12345/', root, client: client(f), cfg: normalizeConfig({}) })
    assert.equal(r.ok, false)
    assert.match(r.note, /不是 B 站的链接/)
    assert.equal(f.calls.length, 0)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('normalizeCookie：Netscape 导出只收 bilibili 域的 cookie（审计 G17-03）', () => {
  const raw = [
    '# Netscape HTTP Cookie File',
    '.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\tok1',
    'api.bilibili.com\tFALSE\t/\tTRUE\t0\tbili_jct\tyes',
    '#HttpOnly_.bilibili.com\tTRUE\t/\tTRUE\t0\tDedeUserID\t1',
    'evil.com\tFALSE\t/\tFALSE\t0\tSESSDATA\tsteal',
    'notbilibili.com\tFALSE\t/\tFALSE\t0\tbili_jct\tsteal2',
  ].join('\n')
  const out = normalizeCookie(raw)
  assert.match(out, /SESSDATA=ok1/)
  assert.match(out, /bili_jct=yes/)
  assert.match(out, /DedeUserID=1/)
  assert.doesNotMatch(out, /steal/)
  assert.equal(normalizeCookie('SESSDATA=inline; other=1'), 'SESSDATA=inline; other=1')
})
