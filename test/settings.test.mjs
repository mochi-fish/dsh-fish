import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig, DEFAULTS, inWindow, dateKey, wakeDayKey, windowProblem, pickWakeTime, updateConfig, loadConfig, configCache, biliOn, CARRY_MAX } from '../lib/settings.js'
import { promises as fs } from 'node:fs'
import { mkdtemp, rm, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('书架默认关：只认配置里明确写的布尔 true', () => {
  assert.equal(DEFAULTS.shelf.enabled, false)
  assert.equal(normalizeConfig({}).shelf.enabled, false)
  assert.equal(normalizeConfig({ shelf: { enabled: 'yes' } }).shelf.enabled, false)
  assert.equal(normalizeConfig({ shelf: { enabled: true } }).shelf.enabled, true)
})

test('空配置得到完整默认值（含用户新加的 three 配额项）', () => {
  const c = normalizeConfig({})
  assert.equal(c.growthDays, 30)
  assert.equal(c.daily.events, 2, '2026-10-25 默认 1→2（配额修好之后）')
  assert.equal(c.daily.questions, 1)
  // daily.proactive 已并入 wakesPerDay（两个旋钮管同一件事，必有一个是死键）
  assert.equal(c.daily.proactive, undefined, 'proactive 不应再存在')
  assert.equal(c.wakesPerDay, 1, '唤醒次数唯一旋钮')
  assert.equal(c.diary.enabled, true)
  assert.equal(c.diary.visible, false, '日记默认不给看')
  assert.ok(Array.isArray(c.avoid.keywords) && c.avoid.keywords.includes('恐怖'))
})

test('部分配置自动补全其余键（可扩展性的核心）', () => {
  const c = normalizeConfig({ growthDays: 60, diary: { visible: true } })
  assert.equal(c.growthDays, 60)
  assert.equal(c.diary.visible, true)
  assert.equal(c.diary.enabled, true, '没传的键必须从默认值补回')
  assert.deepEqual(c.window, DEFAULTS.window)
})

test('未知键不会被丢弃（向前兼容：以后加的配置项老版本也不炸）', () => {
  const c = normalizeConfig({ somethingNew: { a: 1 } })
  assert.deepEqual(c.somethingNew, { a: 1 })
})

test('越界值被夹到合法区间', () => {
  const c = normalizeConfig({ growthDays: 9999, wakesPerDay: -5, daily: { events: 99 } })
  assert.equal(c.growthDays, 180)
  assert.equal(c.wakesPerDay, 0)
  assert.equal(c.daily.events, 12) // 2026-11-15：与 wakesPerDay 同步放宽到 12
  // 2026-12-07（审查报告 P0-4）：这一行原来被并进上一行的注释里，LIMITS 里根本没有它，
  // 于是填多少都原样写下去（0.5 天在 store 里会被 floor 成 0 天，历史日记全删）。
  assert.equal(normalizeConfig({ diary: { keepDays: 9999 } }).diary.keepDays, 3650)
  assert.equal(normalizeConfig({ diary: { keepDays: -5 } }).diary.keepDays, 0)
})

// 2026-11-11（外部用户反馈）：换会话带几轮原话要能调，上限跟 talkmem 的落盘上限是同一个数。
// 2026-11-17（用户 m04639）：默认从 4 改成 3，设置页改用 0/3/6/12 档。
test('换会话带几轮原话：默认 3，夹在 0..CARRY_MAX', () => {
  assert.equal(normalizeConfig({}).chat.carry, 3)
  assert.equal(normalizeConfig({ chat: { carry: 99 } }).chat.carry, CARRY_MAX)
  assert.equal(normalizeConfig({ chat: { carry: -1 } }).chat.carry, 0)
  assert.equal(normalizeConfig({ chat: { carry: 7 } }).chat.carry, 7)
  // 写坏了不崩，回默认
  assert.equal(normalizeConfig({ chat: { carry: 'abc' } }).chat.carry, 3)
})

// 2026-12-13（用户 m02525）：桥没带 waitMs 时，用配置里的等待上限；默认 75 秒。
test('一轮最多等多久：默认 75 秒，夹在 1–180 秒', () => {
  assert.equal(normalizeConfig({}).chat.replyWaitMs, 75_000)
  assert.equal(normalizeConfig({ chat: { replyWaitMs: 120_000 } }).chat.replyWaitMs, 120_000)
  assert.equal(normalizeConfig({ chat: { replyWaitMs: 300_000 } }).chat.replyWaitMs, 180_000)
  assert.equal(normalizeConfig({ chat: { replyWaitMs: 100 } }).chat.replyWaitMs, 1_000)
  assert.equal(normalizeConfig({ chat: { replyWaitMs: 'abc' } }).chat.replyWaitMs, 75_000)
})

// 2026-11-23（用户 m01320）：一天最多几版从写死的 2 改成设置项，默认保持 2。
test('一天最多几版：默认 2，夹在 1..20', () => {
  assert.equal(normalizeConfig({}).works.versionsPerDay, 2)
  assert.equal(normalizeConfig({ works: { versionsPerDay: 0 } }).works.versionsPerDay, 1)
  assert.equal(normalizeConfig({ works: { versionsPerDay: 99 } }).works.versionsPerDay, 20)
  assert.equal(normalizeConfig({ works: { versionsPerDay: 7 } }).works.versionsPerDay, 7)
  // 写坏了不崩，回默认
  assert.equal(normalizeConfig({ works: { versionsPerDay: 'abc' } }).works.versionsPerDay, 2)
})

// 2026-11-23（issue #176 / 用户 m01616）：默认还留每一版；设 false 才只留最后一版。
test('作品只留最后一版：默认 true，明确写 false 才是 false', () => {
  assert.equal(normalizeConfig({}).works.keepVersions, true)
  assert.equal(normalizeConfig({ works: { keepVersions: false } }).works.keepVersions, false)
  assert.equal(normalizeConfig({ works: { keepVersions: true } }).works.keepVersions, true)
  // 写坏了不崩，回默认「都留着」
  assert.equal(normalizeConfig({ works: { keepVersions: 'no' } }).works.keepVersions, true)
})

test('非法时间窗回落到默认，不抛错', () => {
  assert.deepEqual(normalizeConfig({ window: ['25:00', 'abc'] }).window, DEFAULTS.window)
  assert.deepEqual(normalizeConfig({ window: ['09:00', '09:00'] }).window, DEFAULTS.window)
  assert.deepEqual(normalizeConfig({ window: ['09:00', '12:30'] }).window, ['09:00', '12:30'])
})

test('黑名单可追加、去重、去空', () => {
  const c = normalizeConfig({ avoid: { keywords: ['恐怖', '恐怖', ' ', '新的禁忌'] } })
  assert.deepEqual(c.avoid.keywords, ['恐怖', '新的禁忌'])
})

test('inWindow 普通与跨零点都正确', () => {
  const at = (h, m) => new Date(2026, 9, 22, h, m)
  const day = normalizeConfig({ window: ['20:00', '23:00'] })
  assert.equal(inWindow(day, at(19, 59)), false)
  assert.equal(inWindow(day, at(20, 0)), true)
  assert.equal(inWindow(day, at(23, 0)), true)
  assert.equal(inWindow(day, at(23, 1)), false)

  const night = normalizeConfig({ window: ['22:00', '02:00'] })
  assert.equal(inWindow(night, at(23, 30)), true)
  assert.equal(inWindow(night, at(1, 30)), true)
  assert.equal(inWindow(night, at(12, 0)), false)
})

test('pickWakeTime 落在窗内', () => {
  const cfg = normalizeConfig({ window: ['20:00', '23:00'] })
  for (const s of [0, 0.25, 0.5, 0.999]) {
    const t = pickWakeTime(cfg, s)
    assert.ok(t >= 20 * 60 && t <= 23 * 60, `${t}`)
  }
})

test('windowProblem：合法时段返回空，起止相同说清要全天怎么写', () => {
  assert.equal(windowProblem(['20:00', '23:00']), '')
  assert.equal(windowProblem(['22:00', '02:00']), '')
  assert.match(windowProblem(['08:00', '08:00']), /同一时刻/)
  assert.match(windowProblem(['08:00', '08:00']), /00:00–23:59/)
  assert.match(windowProblem(['8:00', '22:00']), /HH:MM/)
  assert.match(windowProblem(['20:00']), /两个时间/)
  assert.match(windowProblem('20:00–23:00'), /两个时间/)
})

test('wakeDayKey：普通窗口按当天，跨零点的凌晨归前一天', () => {
  const day = { window: ['20:00', '23:00'] }
  assert.equal(wakeDayKey(day, new Date(2026, 9, 22, 22, 0)), '2026-10-22')
  assert.equal(wakeDayKey(day, new Date(2026, 9, 23, 0, 30)), '2026-10-23')

  const night = { window: ['22:00', '02:00'] }
  assert.equal(wakeDayKey(night, new Date(2026, 9, 22, 23, 0)), '2026-10-22')
  assert.equal(wakeDayKey(night, new Date(2026, 9, 23, 1, 30)), '2026-10-22', '凌晨这一段属于前一天')
  assert.equal(wakeDayKey(night, new Date(2026, 9, 23, 2, 0)), '2026-10-22', '结束点也算前一天')
  assert.equal(wakeDayKey(night, new Date(2026, 9, 23, 12, 0)), '2026-10-23')

  assert.equal(wakeDayKey({ window: ['bad'] }, new Date(2026, 9, 23, 1, 30)), '2026-10-23', '坏窗口回退到日历日')
})

test('dateKey 用本地时区', () => {
  assert.equal(dateKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05')
})

test('updateConfig 是合并而不是覆盖，且落盘后能被 loadConfig 读回', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cfg-'))
  try {
    await updateConfig({ growthDays: 45 }, root)
    await updateConfig({ diary: { visible: true } }, root)
    const { config } = await loadConfig(root)
    assert.equal(config.growthDays, 45, '第二次更新不该把第一次的改动冲掉')
    assert.equal(config.diary.visible, true)
    assert.equal(config.daily.events, 2, '默认值仍然在（2 条）')
    const onDisk = JSON.parse(await readFile(join(root, 'config.json'), 'utf8'))
    assert.equal(onDisk.growthDays, 45)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('配置文件不存在时返回默认值，且不主动写盘', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cfg2-'))
  try {
    const r = await loadConfig(root)
    assert.equal(r.fresh, true)
    await assert.rejects(readFile(join(root, 'config.json'), 'utf8'))
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('updateConfig：保存完成前不发布新缓存，写盘失败时保持已保存值', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cfg-cache-'))
  const file = join(root, 'config.json')
  const originalWrite = fs.writeFile.bind(fs)
  try {
    await updateConfig({ cue: { enabled: false } }, root)
    t.mock.method(fs, 'writeFile', async (target, ...args) => {
      if (String(target).startsWith(file + '.')) {
        assert.equal(configCache().cue.enabled, false, '未落盘的值不能供同步调用方读取')
        throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
      }
      return originalWrite(target, ...args)
    })
    await assert.rejects(updateConfig({ cue: { enabled: true } }, root), { code: 'ENOSPC' })
    assert.equal(configCache().cue.enabled, false)
    assert.equal(JSON.parse(await readFile(file, 'utf8')).cue.enabled, false)
    fs.writeFile.mock.restore()
    await updateConfig({ cue: { enabled: true } }, root)
    assert.equal(configCache().cue.enabled, true, '失败不能阻塞下一次保存')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('cue 三路：只写总开关时子键不落盘；显式开关会被记住', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-cfg-cue-paths-'))
  try {
    const legacy = await updateConfig({ cue: { enabled: false } }, root)
    assert.equal(legacy.cue.enabled, false)
    assert.equal(Object.hasOwn(legacy.cue, 'judge'), false, '没动过的子键不该被写成 false')

    const explicit = await updateConfig({ cue: { enabled: true, judge: false, material: false, withExternalMemory: true } }, root)
    assert.equal(explicit.cue.enabled, true)
    assert.equal(explicit.cue.judge, false)
    assert.equal(explicit.cue.flash, undefined, '没写的这一路继续跟总闸')
    assert.equal(explicit.cue.material, false)
    assert.equal(explicit.cue.withExternalMemory, true)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('两个家的配置各记各的，同步入口不串家（issue #213）', async () => {
  const rootA = await mkdtemp(join(tmpdir(), 'fish-cfg-a-'))
  const rootB = await mkdtemp(join(tmpdir(), 'fish-cfg-b-'))
  try {
    await updateConfig({ works: { keepVersions: false } }, rootA)
    await updateConfig({ works: { keepVersions: true } }, rootB)
    assert.equal(configCache(rootA).works.keepVersions, false, 'A 家的设置')
    assert.equal(configCache(rootB).works.keepVersions, true, 'B 家的设置不能被 A 盖掉')
    // 后读 B 不影响 A：这正是以前单槽时「谁最后读谁说了算」的那个 bug
    assert.equal(configCache(rootA).works.keepVersions, false)
  } finally {
    await rm(rootA, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    await rm(rootB, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('白名单解析：半角/全角逗号、空格、换行都算分隔，去重保序', async () => {
  const { parseToolNames } = await import('../lib/settings.js')
  assert.deepEqual(parseToolNames('skill, web_search，read_image\nskill'), ['skill', 'web_search', 'read_image'])
  assert.deepEqual(parseToolNames(''), [])
  assert.deepEqual(parseToolNames(null), [])
  assert.deepEqual(parseToolNames(['web_search', ' web_search ']), ['web_search'])
})

test('白名单校验：拼错的名字与不存在的工具都不许过，拿不到名单时不做存在性判断', async () => {
  const { validateToolNames } = await import('../lib/settings.js')
  const known = ['web_search', 'read_image', 'skill']

  const ok = validateToolNames('skill, read_image', known)
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.names, ['skill', 'read_image'])
  assert.equal(ok.checked, true)

  // 拼错一个字母：形状合法但名单里没有 —— 这正是会让她退回全量工具面的那种
  const typo = validateToolNames('web_serch', known)
  assert.equal(typo.ok, false)
  assert.deepEqual(typo.unknown, ['web_serch'])

  // 大写/空格/中文：连形状都不对
  const shape = validateToolNames('Web_Search', null)
  assert.equal(shape.ok, false)
  assert.deepEqual(shape.unknown, ['Web_Search'])

  // known 为 null：只做形状校验，checked:false（不把「不知道」当「不存在」）
  const blind = validateToolNames('some_future_tool', null)
  assert.equal(blind.ok, true)
  assert.equal(blind.checked, false)

  // 空输入永远合法（留空 = 不额外给）
  assert.equal(validateToolNames('', known).ok, true)
})

// ---- issue #38：带 BOM 的 JSON 不能被当成坏文件 ----
// PowerShell 5.1 的 `Set-Content -Encoding UTF8` 与记事本都会在开头写一个 U+FEFF。
// 以前 `readJson` 直接 JSON.parse → SyntaxError → 文件被改名成 `.corrupt.<时间>`，
// 配置回默认值（看起来像「设置全丢了」）、owner.json 变 null、home.json 变成新会话。
test('配置文件带 UTF-8 BOM 也要读得出来，不能当成坏文件改名', async () => {
  const root = await mkdtemp(join(tmpdir(), 'fish-bom-'))
  try {
    const body = JSON.stringify({ growthDays: 66, diary: { visible: true } }, null, 2)
    await writeFile(join(root, 'config.json'), '\uFEFF' + body, 'utf8')

    const r = await loadConfig(root)
    assert.equal(r.fresh, false, '读到了文件，不是「没有配置文件」')
    assert.equal(r.broken, false, '也不是「文件坏了退回默认」')
    assert.equal(r.config.growthDays, 66, '值要读出来（修之前这里会退回默认 30）')
    assert.equal(r.config.diary.visible, true)

    // 关键：不能被改名成 .corrupt.*——那等于把她好好的设置封存掉
    const files = await readdir(root)
    assert.deepEqual(files.filter((f) => f.includes('.corrupt.')), [], `不该产生坏文件副本：${files.join(', ')}`)
    assert.ok(files.includes('config.json'), '原文件名要还在')
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

// ---- issue #62：上网开关只留一处判据 ----
// 以前四条路各认各的：看列表认 bili.enabled、看画面认 browse.enabled、身份文档认 browse.enabled、
// 说话认 comment.enabled。同一份配置能同时说「出不去」和「能出去」。
// 现在统一过 biliOn()：只有 bili.enabled === false 才算断网；没写这一节一律当开着。
test('biliOn：只有 bili.enabled 明确为 false 才算断网（issue #62）', () => {
  assert.equal(biliOn(undefined), true, '没有配置 = 没关过')
  assert.equal(biliOn({}), true)
  assert.equal(biliOn({ bili: {} }), true)
  assert.equal(biliOn({ bili: { enabled: true } }), true)
  assert.equal(biliOn({ bili: { enabled: false } }), false)
  // 别的开关不参与这个判断：它们各管一摊，在 biliOn 之后
  assert.equal(biliOn({ browse: { enabled: false } }), true)
  assert.equal(biliOn({ comment: { enabled: false } }), true)
})

test('她一次读多少字幕：只认 page / whole，坏值退回 page（issue #155）', () => {
  assert.equal(DEFAULTS.bili.read, 'page', '默认是最省的那档')
  assert.equal(normalizeConfig({}).bili.read, 'page', '老配置没有这一项 = 一页')
  assert.equal(normalizeConfig({ bili: { read: 'whole' } }).bili.read, 'whole')
  assert.equal(normalizeConfig({ bili: { read: 'page' } }).bili.read, 'page')
  // 认不出来就按一页算：宁可她多翻几页，也别一次把几万 token 塞进上下文。
  assert.equal(normalizeConfig({ bili: { read: 'all' } }).bili.read, 'page')
  assert.equal(normalizeConfig({ bili: { read: '' } }).bili.read, 'page')
})

test('观测站默认关，只有明确写 true 才开（2026-12-04）', () => {
  // 第二套前端还是本地 beta：缺项与坏值（字符串 true、1、null）一律按关闭处理。
  assert.equal(DEFAULTS.webui.enabled, false)
  assert.equal(normalizeConfig({}).webui.enabled, false)
  for (const bad of [1, 'true', null, [], {}]) {
    assert.equal(normalizeConfig({ webui: { enabled: bad } }).webui.enabled, false, String(bad))
  }
  assert.equal(normalizeConfig({ webui: { enabled: true } }).webui.enabled, true)
})
