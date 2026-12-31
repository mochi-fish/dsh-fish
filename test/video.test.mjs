/**
 * video.test.mjs —— 抽帧管道（2026-10-30 按 GitHub issue #13 重写后的回归）
 *
 * issue #13 的核心断言有两条，这个文件逐条盯着：
 *   1. **子进程不需要写权限**：帧和拼图都从 stdout 拿，落盘由插件自己做。
 *      所以「ffmpeg 跑得起来但写不了文件」不该再表现成「被风控」。
 *   2. **失败原因是真实的**：带退出码 + stderr 前两行，并落到 media/ffmpeg.log。
 *
 * 前 5 条不需要真 ffmpeg（用注入的 ffmpeg 探测结果 + 一个跑不起来的 bin 模拟），
 * 最后一条真跑一遍管道，环境里没有 ffmpeg 时自动跳过——它验的是「不写盘也能出图」，
 * 而没有真 ffmpeg 就没法验这件事。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { grabFrames, sampleTimes, normalizeAt, watchBlocked, headersFor, appendFfmpegLog, FFMPEG_LOG_MAX, cannotOpen } from '../lib/video.js'
import { detectFfmpeg, mediaDir } from '../lib/media.js'
import { createClient, playurlCandidates } from '../lib/bili.js'
import { writeOwner } from '../lib/store.js'

const BVID = 'BV1ph4y1g75E'
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

async function tmpRoot(t) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-fish-video-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))
  return root
}

/** 一个假客户端：view/playurl 两条都按 B 站形状返回，可由用例覆盖 */
function fakeClient(over = {}) {
  return {
    async view() { return { ok: true, data: { cid: 1, duration: 6, title: '测试片' } } },
    async playurl() { return { ok: true, data: { url: 'D:/nowhere/clip.mp4', duration: 6 } } },
    ...over,
  }
}

/** 恒失败的 ffmpeg：指向一个不存在的二进制，spawn 会发 'error' */
const NO_SUCH_BIN = { ok: true, bin: join(tmpdir(), 'definitely-not-ffmpeg-xyz', 'ffmpeg.exe') }

// ---- 帧时刻（2026-11-01 用户 m02712：等距九帧 → 分段抖动 + at）----
// 等距的问题是每次取到的都是那同九张图，反复看等于看同一张拼图。

test('sampleTimes：分段抖动，每段必有帧、严格递增、不出头尾 4%', () => {
  const duration = 600
  const seq = [0.1, 0.9, 0.5, 0.3, 0.7, 0.0, 0.99, 0.42, 0.61]
  let i = 0
  const rand = () => seq[i++ % seq.length]
  const times = sampleTimes(duration, 9, rand)

  assert.equal(times.length, 9)
  for (let k = 0; k < times.length; k++) {
    assert.ok(times[k] >= duration * 0.04, `第 ${k} 帧不许落回片头黑场：${times[k]}`)
    assert.ok(times[k] <= duration * 0.96, `第 ${k} 帧不许落进片尾下滑栏：${times[k]}`)
    if (k > 0) assert.ok(times[k] > times[k - 1], '时刻要严格递增，别让 ffmpeg 来回 seek')
  }
  // 每段都落到了（覆盖不丢）：第 k 帧应落在第 k 段里
  const seg = (duration * 0.96 - duration * 0.04) / 9
  for (let k = 0; k < 9; k++) {
    const from = duration * 0.04 + seg * k
    assert.ok(times[k] >= from && times[k] <= from + seg, `第 ${k} 帧跑到别的段去了`)
  }
})

test('sampleTimes：每次取到的时刻不一样（这正是要修的病）', () => {
  const a = sampleTimes(600, 9)
  const b = sampleTimes(600, 9)
  // 随机源独立，九帧全同的概率是 0；真同了就说明根本没抖
  assert.notDeepEqual(a, b)
})

test('sampleTimes：不知道时长就按固定间隔退回去，不崩', () => {
  assert.deepEqual(sampleTimes(0, 3), [0, 5, 10])
  assert.deepEqual(sampleTimes(-1, 2), [0, 5])
})

test('normalizeAt：夹回片内、丢掉乱写、排好序', () => {
  assert.deepEqual(normalizeAt(90, 600), [90])
  assert.deepEqual(normalizeAt([90, 30], 600), [30, 90])
  assert.deepEqual(normalizeAt([99999], 600), [599.5], '越界要夹回片尾前，不能交给 ffmpeg 去失败')
  assert.deepEqual(normalizeAt([-5, 'x', null], 600), [], '乱写的全丢掉')
  assert.deepEqual(normalizeAt(undefined, 600), [])
  assert.deepEqual(normalizeAt([], 600), [])
  assert.deepEqual(normalizeAt([100, 100, 100], 0), [100, 100, 100], '没时长就不夹，重复保留')
})

test('grabFrames：点了名却一个合法时刻都没有，就别悄悄退回随机', async (t) => {
  // 悄悄退回随机最坏：她以为看的是自己点的那一秒，其实看的是别处
  const root = await tmpRoot(t)
  const r = await grabFrames({ bvid: BVID, root, client: fakeClient(), at: ['不是秒数'], ffmpeg: NO_SUCH_BIN })
  assert.equal(r.ok, false)
  assert.match(r.why, /时间点看不懂/)
})

test('grabFrames：不是 BV 号就直说，不去联网', async (t) => {
  const root = await tmpRoot(t)
  let touched = false
  const client = fakeClient({ async view() { touched = true; return { ok: false } } })
  const r = await grabFrames({ bvid: 'nope', root, client })
  assert.equal(r.ok, false)
  assert.equal(r.why, '不是 BV 号')
  assert.equal(touched, false)
})

test('grabFrames：本机没有 ffmpeg 时，理由与「跑起来失败」分开', async (t) => {
  const root = await tmpRoot(t)
  const r = await grabFrames({
    bvid: BVID, root, client: fakeClient(),
    ffmpeg: { ok: false, bin: '', why: 'PATH 上没有 ffmpeg' },
  })
  assert.equal(r.ok, false)
  assert.match(r.why, /没有可用的 ffmpeg/)
  assert.match(r.why, /PATH 上没有 ffmpeg/)
})

test('grabFrames：本机没有 ffmpeg 时，也要先说清上游到底怎么了', async (t) => {
  // 2026-10-30 CI 上 4 个 job 同时红就是这条：ffmpeg 探测以前在最前面，
  // runner 没装 ffmpeg → 412、要登录这些真实原因全被「本机没有可用的 ffmpeg」盖掉。
  // 装在用户机器上同样害人：视频被删了，她却说「装个 ffmpeg 吧」。
  const root = await tmpRoot(t)
  const r = await grabFrames({
    bvid: BVID, root,
    ffmpeg: { ok: false, bin: '', why: 'PATH 上没有 ffmpeg' },
    client: fakeClient({ async view() { throw new Error('接口 412：请求被拦截') } }),
  })
  assert.equal(r.ok, false)
  assert.equal(r.why, '接口 412：请求被拦截')
})

test('grabFrames：取不到视频信息时，把上游那句话原样透出来', async (t) => {
  const root = await tmpRoot(t)
  const r = await grabFrames({
    bvid: BVID, root,
    client: fakeClient({ async view() { throw new Error('接口 412：请求被拦截') } }),
  })
  assert.equal(r.ok, false)
  assert.equal(r.why, '接口 412：请求被拦截')
})

test('grabFrames：拿不到播放地址时不当成抽帧失败', async (t) => {
  const root = await tmpRoot(t)
  const r = await grabFrames({
    bvid: BVID, root,
    client: fakeClient({ async playurl() { return { ok: false, message: '要登录' } } }),
  })
  assert.equal(r.ok, false)
  assert.equal(r.why, '要登录')
})

test('grabFrames：ffmpeg 跑不起来时，理由带真实原因而不是「被风控」', async (t) => {
  const root = await tmpRoot(t)
  const r = await grabFrames({ bvid: BVID, root, client: fakeClient(), ffmpeg: NO_SUCH_BIN, frames: 4 })

  assert.equal(r.ok, false)
  // 这是 issue #13 咬得最狠的一句：以前不管什么原因都说「可能被风控」
  assert.doesNotMatch(r.why, /风控/)
  assert.match(r.why, /一帧都没取到/)
  assert.match(r.why, /启动失败|退出码/)

  // 原始细节要落一份到 media/ffmpeg.log，导日志时才能查
  const logPath = join(await mediaDir(root), 'ffmpeg.log')
  const log = await readFile(logPath, 'utf8')
  assert.match(log, new RegExp(BVID))
  assert.match(log, /grab/)
})

test('源码守门：失败原因要先过 scrub 再交出去（stderr 里可能有签名播放地址）', async () => {
  // describe() 的输出有两个去处都不该带凭据：media/ffmpeg.log（日志）
  // 和 watch.js 的 note（直接交给模型看）。日志那条自己有 scrub，
  // 交给模型那条只有 describe 这一道关。
  const src = await readFile(new URL('../lib/video.js', import.meta.url), 'utf8')
  const body = src.slice(src.indexOf('function describe'))
  assert.match(body.slice(0, 500), /scrub\(/, 'describe() 里的 stderr 必须先过 scrub')
  assert.match(
    body.slice(0, 500),
    /scrub\(firstLines\(/,
    'scrub 要套在 firstLines 外面（先取前两行再脱敏，两件事都要做）',
  )
})

test('源码守门：不给 ffmpeg 任何文件路径输出（issue #13 的核心）', async () => {
  // #13 的根因是「沙箱不让 ffmpeg 子进程写 ~/.dsh-fish」。修法不是给 ffmpeg 换个能写的路径，
  // 而是**根本不让它写文件**：帧和拼图都走 stdout，落盘由插件自己做。
  // 这条守门就是防止以后有人「顺手」把输出路径加回去——加了在完整权限下照样绿，
  // 只有在 workspace-write 的真机上才会炸，那时候就很难查了。
  const src = await readFile(new URL('../lib/video.js', import.meta.url), 'utf8')

  // 旧写法留下过 tmp-* 临时目录，这个不该再出现
  assert.doesNotMatch(src, /tmp-\$\{/, '不该再建 tmp-* 临时帧目录')

  // 每一处 ffmpeg 调用都必须以 image2pipe 输出到 `-` 结尾
  // 只数调用点（`runFfmpeg(` 后面紧跟参数），不算函数定义那一行
  const runs = (src.match(/runFfmpeg\((?!bin, args, o)/g) ?? []).length
  const pipes = (src.match(/'image2pipe', '-vcodec', 'png'/g) ?? []).length
  assert.ok(runs >= 2, `至少要两处 ffmpeg 调用（抽帧 + 拼图），实际 ${runs}`)
  assert.equal(
    pipes, runs,
    `每个 ffmpeg 调用都要走 image2pipe→stdout（调用 ${runs} 处，管道输出 ${pipes} 处）`,
  )

  // -i 的入参只能是 url 或 `-`（stdin），不能是 join(...) 拼出来的文件路径
  for (const m of src.matchAll(/-'?i'?,\s*([^\],\n]+)/g)) {
    const arg = m[1].trim()
    assert.ok(
      arg === 'url' || arg === "'-'" || arg === '"-"',
      `-i 只该吃 url 或 stdin（'-'），实际是 ${arg}`,
    )
  }
})

test('源码守门：回报的时刻是重试时真取到的那一秒（issue #213）', async () => {
  // 抽帧失败会往后/往前挪 1.5 秒重试一次。以前回报的是计划表上的 `times`，
  // 她拿「1:30 那一帧」去核对画面，看到的却是 1:28.5，还以为自己记错了。
  const src = await readFile(new URL('../lib/video.js', import.meta.url), 'utf8')
  assert.match(src, /times: took\.map\(/, '交出去的 times 必须是实际取到的那几秒')
  assert.doesNotMatch(src, /times: times\.map\(/, '不能再把计划表上的时刻当成实际时刻')
})

test('源码守门 / headersFor：不把登录 cookie 交给 ffmpeg（2026-11-16 外部安全报告）', async () => {
  // ffmpeg 的 -headers 原样发给播放地址那个主机，跟随后续重定向也照带；
  // 播放地址可能指向第三方 CDN，证书不校验时谁都能冒充。整串 cookie
  // （SESSDATA 登录态 + bili_jct 写操作 token）不该出现在这里。
  const h = headersFor('BV1ph4y1g75E')
  assert.match(h, /^Referer: https:\/\/www\.bilibili\.com\/video\/BV1ph4y1g75E/)
  assert.match(h, /User-Agent:/)
  assert.doesNotMatch(h, /cookie/i, 'ffmpeg 的 -headers 绝不能带凭据')

  const src = await readFile(new URL('../lib/video.js', import.meta.url), 'utf8')
  assert.doesNotMatch(src, /headersFor\(bvid, cookie\)/, 'headersFor 不该再收 cookie 参数')
  assert.doesNotMatch(src, /Cookie: \$\{cookie\}/, '不该再把整串 cookie 拼进请求头')
})

test('源码守门：证书校验默认就开，CA 只是追加项', async () => {
  // 2026-11-16 起反过来：https 默认 `-tls_verify 1`。
  // 以前是「给了 CA 才校验」，只传 -ca_file 不开校验时 CA 根本用不上
  // （2026-10-30 实测：传一个不存在的 CA 文件也照样出图）。
  const src = await readFile(new URL('../lib/video.js', import.meta.url), 'utf8')

  const ca = (src.match(/'-ca_file'/g) ?? []).length
  assert.equal(ca, 1, `-ca_file 只该出现一处（紧随默认校验之后），实际 ${ca}`)
  assert.match(
    src,
    /if \(https\) \{\s*netArgs\.push\('-tls_verify', '1'\)\s*if \(caFile\) netArgs\.push\('-ca_file', caFile\)/,
    'https 默认开校验；给了 caFile 再追加 -ca_file',
  )
  assert.match(
    src,
    /looseArgs\.push\('-tls_verify', '0'\)/,
    '退回不校验必须显式关掉校验（新版 ffmpeg 默认也会校验证书）',
  )
})

test('grabFrames：帧与拼图都从 stdout 拿，mp4 在本地也能跑通（不写盘给子进程）', async (t) => {
  const ff = detectFfmpeg()
  if (!ff.ok) {
    t.skip(`本机没有 ffmpeg（${ff.why}），跳过真跑管道`)
    return
  }

  const root = await tmpRoot(t)
  const src = join(root, 'clip.mp4')
  // 造一段 3 秒的测试片：不联网，也不需要外部素材
  const { spawnSync } = await import('node:child_process')
  const mk = spawnSync(ff.bin, [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10:duration=3',
    '-pix_fmt', 'yuv420p', '-y', src,
  ], { windowsHide: true, timeout: 60_000 })
  if (mk.status !== 0) {
    t.skip('造测试片失败，跳过')
    return
  }

  const dir = await mediaDir(root)
  await mkdir(dir, { recursive: true })

  const client = fakeClient({
    async view() { return { ok: true, data: { cid: 1, duration: 3, title: '本地测试片' } } },
    async playurl() { return { ok: true, data: { url: src, duration: 3 } } },
  })

  const r = await grabFrames({ bvid: BVID, root, client, ffmpeg: ff, frames: 9 })

  assert.equal(r.ok, true, `抽帧应成功，实际：${r.why}`)
  assert.equal(r.shots, 9)
  assert.equal(r.title, '本地测试片')
  // 交给模型的路径必须是正斜杠（反斜杠写进 markdown 图片显示不出来）
  assert.doesNotMatch(r.path, /\\/)
  assert.match(r.path, /^.+media\/sheet-BV1ph4y1g75E-.+\.png$/)

  const nativePath = process.platform === 'win32' ? r.path.replace(/\//g, '\\') : r.path
  const st = await stat(nativePath)
  assert.ok(st.size > 1024, `拼图应该不是空的，实际 ${st.size} 字节`)
  const buf = await readFile(nativePath)
  assert.equal(buf.subarray(0, 8).toString('hex'), PNG_MAGIC.toString('hex'))

  // 旧实现会在 media/ 下留 tmp-* 临时帧目录；新实现不落中间文件
  const names = await readdir(dir)
  assert.equal(names.filter((x) => x.startsWith('tmp-')).length, 0, '不该再留下临时帧目录')
})

test('grabFrames：给了 at 就只取那几个时刻（真跑本地片）', async (t) => {
  const ff = detectFfmpeg()
  if (!ff.ok) {
    t.skip(`本机没有 ffmpeg（${ff.why}），跳过`)
    return
  }
  const root = await tmpRoot(t)
  const src = join(root, 'clip.mp4')
  const { spawnSync } = await import('node:child_process')
  const mk = spawnSync(ff.bin, [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=15:duration=4',
    '-pix_fmt', 'yuv420p', '-y', src,
  ], { windowsHide: true, timeout: 60_000 })
  if (mk.status !== 0) {
    t.skip('造测试片失败，跳过')
    return
  }
  await mkdir(await mediaDir(root), { recursive: true })
  const client = fakeClient({
    async view() { return { ok: true, data: { cid: 1, duration: 4, title: '点名看' } } },
    async playurl() { return { ok: true, data: { url: src, duration: 4 } } },
  })

  const r = await grabFrames({ bvid: BVID, root, client, ffmpeg: ff, at: [1, 2.5] })
  assert.equal(r.ok, true, `应成功，实际：${r.why}`)
  assert.equal(r.shots, 2, '只取她点名的两个时刻')
  assert.deepEqual(r.times, [1, 2.5], '要把实际取的时刻回给她')
})

test('grabFrames：拼图失败时不把 ffmpeg 的报错当成图落盘', async (t) => {
  const ff = detectFfmpeg()
  if (!ff.ok) {
    t.skip(`本机没有 ffmpeg（${ff.why}），跳过`)
    return
  }
  const root = await tmpRoot(t)

  // 给一个「能读、但不是视频」的输入：ffmpeg 会失败并把原因写 stderr
  const notVideo = join(root, 'not-a-video.mp4')
  await writeFile(notVideo, 'this is definitely not a video file', 'utf8')

  const client = fakeClient({
    async view() { return { ok: true, data: { cid: 1, duration: 3, title: '坏文件' } } },
    async playurl() { return { ok: true, data: { url: notVideo, duration: 3 } } },
  })

  const r = await grabFrames({ bvid: BVID, root, client, ffmpeg: ff, frames: 4 })
  assert.equal(r.ok, false)
  assert.doesNotMatch(r.why, /风控/)
  assert.match(r.why, /一帧都没取到/)

  // 失败时不能留下 sheet 文件（以前可能落一个 0 字节或一段报错文本）
  const dir = await mediaDir(root)
  const sheets = (await readdir(dir).catch(() => [])).filter((x) => x.startsWith('sheet-'))
  assert.equal(sheets.length, 0, `失败时不该留下拼图文件，实际有 ${sheets.join(',')}`)
})

// issue #62：点名看画面以前不看黑名单，只有自动刷站 rankVideos 才过 avoidHit。
// 于是「这条我不想看」能被一句「看看 BVxxx」绕过去。现在抽帧前统一过 watchBlocked()。
test('watchBlocked：黑名单里的 UP 与关键词都拦得住（issue #62）', () => {
  const cfg = { avoid: { upMids: ['42'], keywords: ['鬼畜'] } }
  assert.equal(watchBlocked({ mid: 42, title: '随便什么' }, cfg), '这条我不想看。')
  assert.equal(watchBlocked({ mid: '42', title: '随便什么' }, cfg), '这条我不想看。', 'mid 数字/字符串都要认')
  assert.equal(watchBlocked({ mid: 7, title: '【鬼畜】全明星' }, cfg), '这条我不想看。')
  assert.equal(watchBlocked({ mid: 7, up: '某某鬼畜区' }, cfg), '这条我不想看。', 'UP 名里带关键词也拦')
  assert.equal(watchBlocked({ mid: 7, title: '普通视频' }, cfg), '')
})

test('watchBlocked：太短的先拦，且黑名单优先（issue #62）', () => {
  const cfg = { avoid: { keywords: ['鬼畜'] } }
  assert.equal(watchBlocked({ title: '一条很短的', duration: 20 }, cfg, 60), '这条太短了，不想看。')
  assert.equal(watchBlocked({ title: '一条很长的', duration: 600 }, cfg, 60), '')
  assert.equal(watchBlocked({ title: '一条很短的', duration: 20 }, cfg, 0), '', '没设最短时长就不拦')
  assert.equal(watchBlocked({ title: '鬼畜短片', duration: 20 }, cfg, 60), '这条我不想看。', '两样都占时先说黑名单')
})

test('ffmpeg 日志不会无限长大：满 1 MB 翻成 .1，只留两份（用户 m03620）', async (t) => {
  const root = await tmpRoot(t)
  try {
    const dir = await mediaDir(root)
    const old = 'x'.repeat(FFMPEG_LOG_MAX + 10)
    await writeFile(join(dir, 'ffmpeg.log'), old, 'utf8')
    await appendFfmpegLog(root, 'grab BV1xx failed: 一段失败说明')
    const cur = await readFile(join(dir, 'ffmpeg.log'), 'utf8')
    const kept = await readFile(join(dir, 'ffmpeg.log.1'), 'utf8')
    assert.equal(kept.length, old.length, '满的那一份整份翻成 .1，不是截断')
    assert.match(cur, /grab BV1xx failed/)
    assert.ok(cur.length < FFMPEG_LOG_MAX, '翻完从零开始写新的一份')
    // 再写一次不会再翻（新的一份还没满），.1 保持不变。
    await appendFfmpegLog(root, 'grab BV1xx failed: 第二条')
    assert.equal((await readFile(join(dir, 'ffmpeg.log.1'), 'utf8')).length, old.length)
    assert.match(await readFile(join(dir, 'ffmpeg.log'), 'utf8'), /第二条/)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

// ---- issue #228：主地址打不开就换 backupUrl 里的镜像 ----
// B 站同一个 playurl 回包里给了好几条镜像（主地址 + backupUrl），以前只用第一条；
// 分到 Akamai 那条时有的网络固定 403，抽帧整次失败。
// 主机一律用 .invalid（保留域名，解析不了也连不上）；签名参数是假的，正好验它不会被交出去。
const SIG = 'deadline=10001&upsig=SIGFAKE10001&uparams=e,deadline'
const M_AKAM = `https://akam.mirror.invalid/upgcxcode/01/10001/10001-1-16.m4s?${SIG}`
const M_COS = `https://cos.mirror.invalid/upgcxcode/01/10001/10001-1-16.m4s?${SIG}`
const M_HW = `https://hw.mirror.invalid/upgcxcode/01/10001/10001-1-16.m4s?${SIG}`
const H_AKAM = 'akam.mirror.invalid'
const H_COS = 'cos.mirror.invalid'
const H_HW = 'hw.mirror.invalid'

/** playurl 按新形状回：data.url 是第一条，data.urls 是全部候选 */
const mirrorClient = (urls) =>
  fakeClient({ async playurl() { return { ok: true, data: { url: urls[0], urls, duration: 6 } } } })

/**
 * 假 ffmpeg：不起子进程、不联网（grabFrames 的 o.ffmpeg.run）。
 * 按 `-i` 后面那条地址的主机名查 plan，决定这一下怎么回；假时钟按这一下花了多久往前拨，
 * 超时就拨满给它的那段超时。拼图那一步（`-i -`）一律吐一张假图。
 *   ok       吐一张假 PNG
 *   403      ffmpeg 8 打不开时的原话（stderr 里带整条签名地址，正好验脱敏）
 *   timeout  照 runFfmpeg 超时的样子回 -1
 *   tls      证书对不上
 *   bad      打开了但不是视频（换地址也没用的那一类）
 * plan 的值也可以是函数：(这条主机第几次被问到，从 0 数；这一次的参数) => 上面几种之一。
 */
function fakeFfmpeg(plan = {}) {
  const clock = { t: 0 }
  const calls = []
  const seen = {}
  const png = Buffer.concat([PNG_MAGIC, Buffer.alloc(4096, 7)])
  const run = async (_bin, args, o = {}) => {
    const src = args[args.indexOf('-i') + 1]
    if (src === '-') return { code: 0, stderr: '', stdout: png }
    const host = new URL(src).host
    seen[host] = (seen[host] ?? -1) + 1
    const p = plan[host] ?? 'ok'
    const how = typeof p === 'function' ? p(seen[host], args) : p
    calls.push({ host, how, ss: args[args.indexOf('-ss') + 1], timeoutMs: o.timeoutMs, args })
    const bad = (code, stderr) => ({ code, stderr, stdout: Buffer.alloc(0) })
    if (how === 'timeout') {
      clock.t += o.timeoutMs
      return bad(-1, '\n(timeout)')
    }
    clock.t += 400
    if (how === 'ok') return { code: 0, stderr: '', stdout: png }
    if (how === '403') {
      return bad(8, `[in#0 @ 0x1] Error opening input: Server returned 403 Forbidden (access denied)\nError opening input file ${src}.\n`)
    }
    if (how === 'tls') return bad(1, `[tls @ 0x1] SSL routines::certificate verify failed\nError opening input file ${src}.\n`)
    return bad(1, '[in#0 @ 0x1] Error opening input: Invalid data found when processing input\n')
  }
  return { ff: { ok: true, bin: 'fake-ffmpeg', run }, calls, clock, now: () => clock.t }
}

const rmRoot = (root) => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })

test('playurlCandidates：dash 的 baseUrl 打头，backupUrl 去重接在后面，驼峰和下划线都认（issue #228）', () => {
  // 回包里两种写法常常并列、值一样；video[1] 是别的清晰度，不是同一条流的镜像
  const d = {
    dash: {
      video: [
        { baseUrl: M_AKAM, base_url: M_AKAM, backupUrl: [M_COS, M_AKAM, M_HW], backup_url: [M_COS, M_HW] },
        { baseUrl: 'https://other.mirror.invalid/q2.m4s', backupUrl: ['https://other2.mirror.invalid/q2.m4s'] },
      ],
    },
  }
  assert.deepEqual(playurlCandidates(d), [M_AKAM, M_COS, M_HW], '主地址在前、镜像按原顺序、重复的只留一次')
  assert.deepEqual(
    playurlCandidates({ dash: { video: [{ base_url: M_HW, backup_url: [M_COS] }] } }),
    [M_HW, M_COS],
    '只有下划线写法',
  )
  assert.deepEqual(playurlCandidates({ dash: { video: [{ baseUrl: M_COS, backupUrl: null }] } }), [M_COS], '没有镜像就只有主地址')
  assert.deepEqual(
    playurlCandidates({ dash: { video: [{ baseUrl: M_COS, backupUrl: ['', 7, null, ` ${M_AKAM} `] }] } }),
    [M_COS, M_AKAM],
    '空串、非字符串丢掉，两头空白去掉',
  )
})

test('playurlCandidates：durl（老格式）的 url 打头、backup_url 接在后面；什么都没有就是空表（issue #228）', () => {
  assert.deepEqual(playurlCandidates({ durl: [{ url: M_AKAM, backup_url: [M_COS, M_AKAM] }] }), [M_AKAM, M_COS])
  assert.deepEqual(playurlCandidates({ durl: [{ url: M_AKAM, backupUrl: [M_HW] }] }), [M_AKAM, M_HW], '驼峰写法也认')
  assert.deepEqual(playurlCandidates({ durl: [{ url: M_HW }, { url: M_COS }] }), [M_HW], 'durl[1] 是下一段，不是镜像')
  assert.deepEqual(
    playurlCandidates({ dash: { video: [{ baseUrl: M_COS }] }, durl: [{ url: M_HW }] }),
    [M_COS, M_HW],
    '两样都有时 dash 在前',
  )
  for (const d of [undefined, null, {}, { dash: {} }, { dash: { video: [] } }, { durl: [] }, { dash: { video: [{}] } }]) {
    assert.deepEqual(playurlCandidates(d), [], JSON.stringify(d))
  }
})

test('client.playurl：data.urls 是全部候选，data.url 仍是第一条；只问 B 站接口（issue #228）', async () => {
  const asked = []
  const body = {
    code: 0,
    data: {
      timelength: 6000,
      dash: { video: [{ baseUrl: M_AKAM, backupUrl: [M_COS, M_AKAM], backup_url: [M_COS], width: 640, height: 360 }] },
    },
  }
  const fetchImpl = async (url) => {
    asked.push(String(url))
    const text = JSON.stringify(body)
    return { url: String(url), status: 200, text: async () => text, json: async () => JSON.parse(text) }
  }
  // cookie 里自带 buvid3 / buvid4：不去另取匿名指纹，整条只有 playurl 这一个请求
  const client = createClient({ fetchImpl, cookie: 'buvid3=B3; buvid4=B4', minIntervalMs: 1, jitterMs: 0, random: () => 0 })
  const r = await client.playurl(BVID, 1)
  assert.equal(r.ok, true)
  assert.deepEqual(r.data.urls, [M_AKAM, M_COS])
  assert.equal(r.data.url, M_AKAM, '老调用方读 data.url，拿到的仍是主地址')
  assert.equal(r.data.duration, 6)
  assert.equal(r.data.width, 640)
  assert.deepEqual(asked.map((u) => new URL(u).host), ['api.bilibili.com'], '取地址只问 B 站接口，镜像一条都不碰')

  body.data = { timelength: 6000 }
  const none = await client.playurl(BVID, 1)
  assert.equal(none.ok, false)
  assert.equal(none.message, '没有可用的视频地址')
  assert.deepEqual(none.data.urls, [])
})

test('cannotOpen：只有「这条地址打不开」才换镜像，别的失败换了也没用（issue #228）', () => {
  const r = (code, stderr) => ({ code, stderr, stdout: Buffer.alloc(0) })
  for (const [x, why] of [
    [r(-1, '\n(timeout)'), '超时'],
    [r(8, '[in#0 @ 0x1] Error opening input: Server returned 403 Forbidden (access denied)'), '403'],
    [r(8, '[in#0 @ 0x1] Error opening input: Server returned 404 Not Found'), '404'],
    [r(8, '[https @ 0x1] HTTP error 502 Bad Gateway'), '5xx'],
    [r(1, '[tcp @ 0x1] Connection to tcp://a.mirror.invalid:443 failed: Connection refused'), '连不上'],
    [r(1, '[tcp @ 0x1] Connection to tcp://a.mirror.invalid:443 failed: Error number -138 occurred'), 'Windows 上的连接超时'],
    [r(1, '[tcp @ 0x1] Failed to resolve hostname a.mirror.invalid: Name or service not known'), '主机名解析不了'],
    [r(1, '[tls @ 0x1] SSL routines::certificate verify failed'), '证书对不上'],
  ]) {
    assert.equal(cannotOpen(x), true, why)
  }
  for (const [x, why] of [
    [null, '没有结果'],
    [r(-2, 'spawn fake-ffmpeg ENOENT'), 'ffmpeg 起不来'],
    [r(-4, '(stdout 超过上限，已丢弃)'), '输出太大'],
    [r(0, ''), '正常退出却没吐图（seek 到片尾外）'],
    [r(1, '[in#0 @ 0x1] Error opening input: Invalid data found when processing input'), '打开了但不是视频'],
  ]) {
    assert.equal(cannotOpen(x), false, why)
  }
})

test('grabFrames：主地址 403 就换下一条镜像、同一时刻再试，认准后不再换；请求头照旧不带 cookie（issue #228）', async (t) => {
  const root = await tmpRoot(t)
  try {
    // owner.json 里存着登录 cookie：换到哪条镜像都不能跟着去
    await writeOwner({ cookie: 'SESSDATA=FAKESESS10001; bili_jct=FAKEJCT10001' }, root)
    const f = fakeFfmpeg({ [H_AKAM]: '403' })
    const r = await grabFrames({ bvid: BVID, root, client: mirrorClient([M_AKAM, M_COS, M_HW]), ffmpeg: f.ff, now: f.now, frames: 4 })

    assert.equal(r.ok, true, `应换到镜像取成功，实际：${r.why}`)
    assert.equal(r.shots, 4)
    assert.deepEqual(
      f.calls.map((c) => c.host),
      [H_AKAM, H_COS, H_COS, H_COS, H_COS],
      '第一帧在主地址上 403 → 换第二条；之后都用它，第三条用不着',
    )
    assert.equal(f.calls[0].ss, f.calls[1].ss, '换镜像是同一时刻再试，不挪时刻')
    for (const c of f.calls) {
      assert.equal(c.args[c.args.indexOf('-headers') + 1], headersFor(BVID), '每条镜像都只带 Referer + UA + Accept')
      assert.doesNotMatch(c.args.join(' '), /SESSDATA|bili_jct|FAKESESS|FAKEJCT|cookie/i, '登录态一个字都不出去')
      assert.ok(c.args.includes('-tls_verify'), '证书校验照开')
    }

    const log = await readFile(join(await mediaDir(root), 'ffmpeg.log'), 'utf8')
    assert.match(log, /换了播放地址：akam\.mirror\.invalid（ffmpeg 退出码 8：[^）]*403 Forbidden/)
    assert.match(log, /→ cos\.mirror\.invalid/)
    assert.doesNotMatch(log, /upsig|SIGFAKE|https?:\/\//, '日志里只留主机名，签名参数不落盘')
  } finally {
    await rmRoot(root)
  }
})

test('grabFrames：几条地址都打不开时，逐条说清怎么了，只报主机名（issue #228）', async (t) => {
  const root = await tmpRoot(t)
  try {
    const f = fakeFfmpeg({ [H_AKAM]: '403', [H_COS]: '403', [H_HW]: 'timeout' })
    const r = await grabFrames({ bvid: BVID, root, client: mirrorClient([M_AKAM, M_COS, M_HW]), ffmpeg: f.ff, now: f.now, frames: 2 })

    assert.equal(r.ok, false)
    assert.match(r.why, /^一帧都没取到：3 个播放地址都试过了——/)
    assert.match(r.why, /akam\.mirror\.invalid：ffmpeg 退出码 8：[^；]*403 Forbidden/)
    assert.match(r.why, /cos\.mirror\.invalid：ffmpeg 退出码 8：[^；]*403 Forbidden/)
    assert.match(r.why, /hw\.mirror\.invalid：超时/)
    assert.doesNotMatch(r.why, /upsig|SIGFAKE|deadline=|https?:\/\//, '签名播放地址不交给她')
    assert.doesNotMatch(r.why, /风控/)

    const log = await readFile(join(await mediaDir(root), 'ffmpeg.log'), 'utf8')
    assert.match(log, /grab BV1ph4y1g75E failed: 3 个播放地址都试过了/)
    assert.doesNotMatch(log, /upsig|SIGFAKE|https?:\/\//)
  } finally {
    await rmRoot(root)
  }
})

test('grabFrames：镜像全超时也不多等，一遍的总等待仍是「帧数 × 2 × 25 秒」（issue #228）', async (t) => {
  const budget = 2 * 2 * 25_000 // 两帧，以前每帧最多两次、每次最多 25 秒
  const root = await tmpRoot(t)
  try {
    const f = fakeFfmpeg({ [H_AKAM]: 'timeout', [H_COS]: 'timeout', [H_HW]: 'timeout' })
    const r = await grabFrames({ bvid: BVID, root, client: mirrorClient([M_AKAM, M_COS, M_HW]), ffmpeg: f.ff, now: f.now, at: [1, 3] })
    assert.equal(r.ok, false)
    assert.ok(f.clock.t <= budget, `总等待不该超过以前的最坏值 ${budget} ms，实际 ${f.clock.t}`)
    for (const c of f.calls) assert.ok(c.timeoutMs <= 25_000, `单次超时不变长，实际 ${c.timeoutMs}`)
    assert.deepEqual(
      f.calls.map((c) => c.host),
      [H_AKAM, H_COS, H_HW, H_HW],
      '三条镜像各等一次、再挪时刻重试一次，预算就用完了；不会再按镜像条数翻倍',
    )
    assert.match(r.why, /3 个播放地址都试过了/)

    // 只有一条地址时和以前一样：每帧两次（原时刻 + 挪 1.5 秒）
    const g = fakeFfmpeg({ [H_COS]: 'timeout' })
    const one = await grabFrames({ bvid: BVID, root, client: mirrorClient([M_COS]), ffmpeg: g.ff, now: g.now, at: [1, 3] })
    assert.equal(one.ok, false)
    assert.equal(g.calls.length, 4)
    assert.ok(g.clock.t <= budget)
    assert.match(one.why, /^一帧都没取到：超时/, '只试过一条时照旧只说那一句')
  } finally {
    await rmRoot(root)
  }
})

test('grabFrames：认准一条之后不再换；「打开了但不是视频」也不换（issue #228）', async (t) => {
  const root = await tmpRoot(t)
  try {
    // 主地址第一帧就成了，第二帧超时两次：照旧只挪时刻重试，不去碰镜像；第三帧照常
    const f = fakeFfmpeg({ [H_COS]: (n) => (n === 1 || n === 2 ? 'timeout' : 'ok') })
    const r = await grabFrames({ bvid: BVID, root, client: mirrorClient([M_COS, M_AKAM]), ffmpeg: f.ff, now: f.now, frames: 3 })
    assert.equal(r.ok, true, r.why)
    assert.equal(r.shots, 2)
    assert.deepEqual(f.calls.map((c) => c.host), [H_COS, H_COS, H_COS, H_COS], '认准之后一次都不碰镜像')

    // 主地址打得开、但不是视频：换地址也没用，跟以前一样只挪时刻重试
    const g = fakeFfmpeg({ [H_COS]: 'bad' })
    const bad = await grabFrames({ bvid: BVID, root, client: mirrorClient([M_COS, M_AKAM]), ffmpeg: g.ff, now: g.now, frames: 2 })
    assert.equal(bad.ok, false)
    assert.deepEqual(g.calls.map((c) => c.host), [H_COS, H_COS, H_COS, H_COS])
    assert.match(bad.why, /^一帧都没取到：ffmpeg 退出码 1：.*Invalid data found/)
  } finally {
    await rmRoot(root)
  }
})

test('grabFrames：证书对不上先换镜像（校验照开），条条都对不上才退回不校验（issue #228）', async (t) => {
  const root = await tmpRoot(t)
  const verifies = (args) => {
    const i = args.indexOf('-tls_verify')
    return i >= 0 && args[i + 1] !== '0'
  }
  try {
    // 只有主地址证书不对：换到下一条，校验一直开着，不退回不校验
    const f = fakeFfmpeg({ [H_AKAM]: 'tls' })
    const r = await grabFrames({ bvid: BVID, root, client: mirrorClient([M_AKAM, M_COS]), ffmpeg: f.ff, now: f.now, frames: 2 })
    assert.equal(r.ok, true, r.why)
    assert.deepEqual(f.calls.map((c) => c.host), [H_AKAM, H_COS, H_COS])
    for (const c of f.calls) assert.ok(verifies(c.args), '换镜像时证书校验照开')
    const log1 = await readFile(join(await mediaDir(root), 'ffmpeg.log'), 'utf8')
    assert.doesNotMatch(log1, /退回不校验/)

    // 条条都对不上（这台机器没有系统证书库）：退回一遍不校验，从主地址重新试
    const strictOnly = (_n, args) => (verifies(args) ? 'tls' : 'ok')
    const g = fakeFfmpeg({ [H_AKAM]: strictOnly, [H_COS]: strictOnly })
    const loose = await grabFrames({ bvid: BVID, root, client: mirrorClient([M_AKAM, M_COS]), ffmpeg: g.ff, now: g.now, frames: 2 })
    assert.equal(loose.ok, true, loose.why)
    const looseCalls = g.calls.filter((c) => !verifies(c.args))
    assert.deepEqual(looseCalls.map((c) => c.host), [H_AKAM, H_AKAM], '不校验那一遍从主地址开始')
    for (const c of looseCalls) {
      const i = c.args.indexOf('-tls_verify')
      assert.equal(c.args[i + 1], '0', '不校验那一遍要显式传 -tls_verify 0')
      assert.equal(c.args[c.args.indexOf('-headers') + 1], headersFor(BVID), '不校验时也只带这一份头')
    }
    const log2 = await readFile(join(await mediaDir(root), 'ffmpeg.log'), 'utf8')
    assert.match(log2, /证书校验失败，退回不校验/)
    assert.doesNotMatch(log2, /upsig|SIGFAKE|https?:\/\//)
  } finally {
    await rmRoot(root)
  }
})
