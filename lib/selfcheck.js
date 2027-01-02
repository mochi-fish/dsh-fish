/**
 * 环境自检 —— 回答一个很具体的问题：**它现在到底能不能工作。**
 *
 * 为什么需要（2026-10-23 用户提）：
 * 插件零依赖（只用 Node 内置模块，`package.json` 里没有 dependencies），
 * 所以不存在"一键安装依赖"这件事；真正会失败的是别的：状态库写不进去、
 * cookie 过期、宿主没给 sessionController、B 站风控、网络不通。
 * 这些失败以前都只写进日志，用户在界面上看到的却是"她今天什么都没说"。
 *
 * 每条检查都给三样东西：成没成、看到了什么、不成时怎么办。
 * 只读：除了状态目录里一个临时文件，不改任何东西。
 */

import { promises as fs, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { readEvents, readOwner } from './store.js'
import { loadConfig, inWindow, dateKey } from './settings.js'
import { detectFfmpeg } from './media.js'
import { FISH_TOOLS, HER_TOOLS, blockedTools, fishToolsNow, herToolsNow, pluginToolsReport } from './restrict.js'
import { resolveArchiveProvider } from './archive-provider.js'
import { normalizeSelfPronoun, selfPronounFor } from './selfpronoun.js'
import { START_PREFIX, firstEventAt, growthDay, seedStartAt, startAtOf } from './derive.js'

// 与 package.json 的 engines.node（>=20）保持同一口径：这里的自检说通过，
// 就得真的跑得起来，别报「环境没问题」之后在旧 Node 上炸。
const MIN_NODE_MAJOR = 20

/**
 * 同机还跑过别的 B 站 / 养成插件吗。
 *
 * 为什么用「家目录里的状态库」当判据，而不是读 DSH 的插件清单：
 * 插件清单在 profile 里，插件自己拿不到那个路径（`import.meta.url` 通过
 * link: 安装时指回源码目录）；而**每个插件都会在自己的状态库留脚印**，
 * 这是路径稳定、零副作用、不需要宿主 API 的信号。
 *
 * 只认被读，不做任何事。看到别的插件不等于要拦——但两套同时在跑，
 * 请求会叠加（同一个 IP，可能还是同一个账号），B 站更容易判风控。
 */
export function peersOnMachine(home = homedir()) {
  try {
    return readdirSync(home, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\.dsh-(bili|fish)/.test(d.name) && !/^\.dsh-fish($|-)/.test(d.name))
      .map((d) => d.name)
  } catch {
    return []
  }
}

async function checkStateDir(root) {
  const probe = join(root, `.selfcheck-${process.pid}`)
  try {
    await fs.mkdir(root, { recursive: true })
    await fs.writeFile(probe, 'ok', 'utf8')
    await fs.unlink(probe).catch(() => {})
    return { ok: true, detail: root }
  } catch (err) {
    return {
      ok: false,
      detail: String(err?.message ?? err),
      fix: '确认这个目录可写；如果被安全软件拦住，给它加白名单，或者换一个 DSH_FISH_HOME。',
    }
  }
}

/**
 * @param {{root:string, config?:object, host?:object, client?:object, net?:boolean, now?:Date}} o
 * @returns {Promise<{ok:boolean, checkedAt:string, items:Array}>}
 */
export async function runChecks(o = {}) {
  const root = String(o.root ?? '')
  const now = o.now ?? new Date()
  const items = []
  // 旁观者视角的第三人称（issue #139）：只换**展示文案**，默认「她」时输出一字节不变。
  // 她说过的话、事件原文、日志都不从这里过。
  let SHE = selfPronounFor(root)
  if (o.config) SHE = normalizeSelfPronoun(o.config?.self?.pronoun)
  const push = (id, label, r) => {
    if (SHE !== '她') {
      const swap = (v) => (typeof v === 'string' ? v.split('她').join(SHE) : v)
      label = swap(label)
      r = { ...r, detail: swap(r.detail), fix: swap(r.fix) }
    }
    items.push({ id, label, ok: r.ok === true, detail: String(r.detail ?? ''), fix: String(r.fix ?? '') })
  }

  // 1. Node 版本
  const major = Number(String(process.versions?.node ?? '0').split('.')[0]) || 0
  push('node', '运行环境', major >= MIN_NODE_MAJOR
    ? { ok: true, detail: `Node ${process.versions.node}` }
    : { ok: false, detail: `Node ${process.versions.node} 太旧`, fix: `需要 Node ${MIN_NODE_MAJOR} 或更新；升级 DSH 一般会一起升。` })

  // 2. 状态目录可写
  push('state-dir', '状态库可写', await checkStateDir(root))

  // 2b. ffmpeg（只有"看画面"需要它）
  // 规矩：**只探测，不安装**。本机已有的直接用；没有就如实报红并给出装法，
  // 不往插件包里塞几十 MB 的二进制（要跟平台分发，还要处理杀软误报）。
  // 插件本体是零依赖的，ffmpeg 是唯一的外部工具。
  {
    const ff = detectFfmpeg()
    push('ffmpeg', '看视频画面用的 ffmpeg', ff.ok
      ? { ok: true, detail: `${ff.bin}${ff.version ? ` · ${ff.version}` : ''}` }
      : {
        ok: false,
        detail: ff.why,
        fix: '要让她看视频画面才需要它。装法二选一：① winget install Gyan.FFmpeg ② 下载 https://www.gyan.dev/ffmpeg/builds/ 解压后把 bin 目录加进 PATH。装完重启 DSH。不想装也行——把「看视频画面」关掉，她照样能读文字。',
      })
  }

  // 3. 配置能读
  let cfg = o.config
  try {
    if (!cfg) {
      // 必须走 loadConfig：它才知道文件是「不存在」还是「坏了」，
      // 直接 readConfig 只拿到 null/对象，r.broken 永远读不到（2026-12-17 审计 G03-04）。
      const r = await loadConfig(root)
      cfg = r.config
      if (r.broken) {
        push('config', '配置文件', { ok: false, detail: '配置文件读不出来，先按默认值运行（原文件没动）', fix: '备份并修好 config.json 后再保存设置；修好前不会覆盖它。' })
      } else {
        push('config', '配置文件', { ok: true, detail: `成长 ${cfg?.growthDays ?? '?'} 天 · 每天最多醒 ${cfg?.wakesPerDay ?? '?'} 次` })
      }
    } else {
      push('config', '配置文件', { ok: true, detail: '已在内存中' })
    }
  } catch (err) {
    push('config', '配置文件', { ok: false, detail: String(err?.message ?? err), fix: '删掉 config.json 会回到默认值（不会动她的经历）。' })
  }

  // 4. 事件流
  let loopEvents = null
  try {
    const { events, skipped } = await readEvents(root)
    loopEvents = events
    const bad = Number(skipped) || 0
    push('events', '她的经历', bad
      ? { ok: false, detail: `${events.length} 条，有 ${bad} 条坏行被跳过`, fix: '坏行不影响她继续，但可以备份 events.jsonl 后手动删掉那几行。' }
      : { ok: true, detail: `${events.length} 条` })
  } catch (err) {
    push('events', '她的经历', { ok: false, detail: String(err?.message ?? err), fix: '确认状态库目录存在且可读。' })
  }

  // 4b. 起点完整性（2026-12-23，用户实例）：非空账本缺 seed 或 seed 晚于最早事件时，不能再补默认 seed；
  // 自检只如实指出起点是哪来的、有没有和已记录的天数打架。
  if (loopEvents) {
    const hasSeed = loopEvents.some((e) => e?.type === 'seed')
    const hasStart = loopEvents.some((e) => e?.type === 'meta' && String(e?.text ?? '').startsWith(START_PREFIX))
    const seedAt = seedStartAt(loopEvents)
    const firstAt = firstEventAt(loopEvents)
    const startAt = startAtOf(loopEvents)
    const day = growthDay(loopEvents, now.getTime())
    const maxDay = loopEvents.reduce((m, e) => Math.max(m, Number(e?.day) || 0), 0)
    const seedLate = seedAt > 0 && firstAt > 0 && seedAt - firstAt > 1000
    const startLate = startAt > 0 && firstAt > 0 && startAt - firstAt > 1000
    const tsText = (t) => `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC`
    let item
    if (loopEvents.length === 0) {
      item = { ok: true, detail: '还没有经历；首次启动会写入默认起点' }
    } else if (!hasSeed) {
      item = {
        ok: false,
        detail: `经历 ${loopEvents.length} 条，但没有 seed；${hasStart ? `起点已由 meta start 校准为第 ${day} 天` : '起点只能按记录里的最大天数兜底'}。`,
        fix: '这通常是只搬了 home 文件夹，或恢复的备份里缺了最早那条 seed。请把整份数据文件夹（含 events.jsonl）一起搬，或用数据页的完整备份恢复；不要靠自动补种“重开”，那会把天数从 1 重算。',
      }
    } else if (!hasStart && seedAt <= 0) {
      item = {
        ok: false,
        detail: `有 seed，但它的时间读不出来，起点只能按记录里的第 ${Math.max(1, maxDay)} 天兜底。`,
        fix: '如果这是从旧备份恢复的，换一份完整备份；不要手工改 events.jsonl（只追加，乱改会打乱起点和天数）。',
      }
    } else if (startLate) {
      item = {
        ok: false,
        detail: hasStart
          ? `起点（meta start）在 ${tsText(startAt)}，最早一条事件在 ${tsText(firstAt)}；起点比经历晚，会按最早事件重新校准。`
          : `seed 在 ${tsText(seedAt)}，最早一条事件在 ${tsText(firstAt)}；seed 比经历晚，起点会按最早事件校准。`,
        fix: '起点本应不晚于最早那条记录；它比经历晚，说明这份账本半路被搬过、或上一版在缺 seed 时补过默认 seed。启动时会写 meta start 按最早事件校准；想找回原来的天数，只能用完整备份恢复。',
      }
    } else if (day < maxDay) {
      item = {
        ok: false,
        detail: `按起点算现在是第 ${day} 天，但记录里已经出现过第 ${maxDay} 天。`,
        fix: '起点比已活过的天数晚，通常是恢复/合并账本时只带了部分数据。用完整备份恢复，或在数据页重新恢复；不要依赖快照里的天数。',
      }
    } else {
      item = {
        ok: true,
        detail: `第 ${day} 天${hasStart ? ' · 起点已校准' : ''}${hasStart && seedLate ? ' · seed 晚于最早事件（已校准）' : ''}`,
      }
    }
    push('seed', '起点', item)
  }

  // 5. 宿主能力
  const host = o.host ?? {}
  const need = ['sessionController', 'webServer', 'connection']
  const missing = need.filter((k) => !host[k])
  push('host', '宿主接口', missing.length
    ? { ok: false, detail: `缺 ${missing.join(' / ')}`, fix: '这通常意味着插件没被宿主正常装载，重启 DSH；仍然缺就贴日志给我。' }
    : { ok: true, detail: need.join(' / ') })

  // 6. 时段配置（她能不能按你说的点醒）
  try {
    const w = Array.isArray(cfg?.window) ? cfg.window : null
    if (w && w.length === 2) {
      const inside = inWindow({ window: w, chat: cfg?.chat }, now)
      push('window', '醒来的时段', { ok: true, detail: `${w[0]}–${w[1]}（现在${inside ? '在里面' : '不在里面'}，今天 ${dateKey(now, cfg?.chat?.timezone)}）` })
    } else {
      push('window', '醒来的时段', { ok: false, detail: '没有时段配置', fix: '去设置页把「每天几点醒」填上。' })
    }
  } catch (err) {
    push('window', '醒来的时段', { ok: false, detail: String(err?.message ?? err), fix: '把两个时间重新填一遍。' })
  }

  // 7. B 站登录（只看存没存，不在这里验登录）
  try {
    // 2026-10-25 修：readOwner 是 async，这一行原来漏了 await —— 拿到的是 Promise，
    // 于是「存过 cookie」永远判成「还没存」。用户确实保存成功、也登录上了，
    // 自检却一直报红。下面 net 那条也是同一类错误（见 8）。
    const ow = await readOwner(root)
    const has = Boolean(ow?.cookie)
    const csrf = /(?:^|;\s*)bili_jct=/.test(String(ow?.cookie ?? ''))
    push('cookie', 'B 站登录', has
      ? (csrf
        ? { ok: true, detail: `已存${ow?.account?.name ? `（登录账号：${ow.account.name}）` : ''}` }
        : { ok: false, detail: '有 SESSDATA，但缺 bili_jct', fix: '重新粘一次完整 cookie；发评论必须有 bili_jct。' })
      : { ok: false, detail: '还没存', fix: '到设置页「B 站登录」粘一次 cookie——不粘就只能看，不能说。' })
  } catch (err) {
    push('cookie', 'B 站登录', { ok: false, detail: String(err?.message ?? err), fix: '重新粘一次 cookie。' })
  }

  // 8. 能不能连上 B 站（要真发一次请求；o.net === false 时跳过）
  if (o.net !== false && o.client) {
    try {
      // 2026-10-25 修：popular() 返回的是 { ok, code, message, data:[…] }，
      // 不是数组。原来用 Array.isArray(r) 判，永远为 false，于是不管通不通
      // 都报「有响应但没有内容」。现在按形状判，并把失败码原样说出来。
      const r = await o.client.popular(1)
      const n = Array.isArray(r?.data) ? r.data.length : 0
      if (r?.ok === false) {
        const code = String(r?.code ?? '?')
        push('net', '连着 B 站', {
          ok: false,
          detail: `请求被拒（${code}）${r?.message ? `：${r.message}` : ''}`,
          fix: code === '-352' || code === '-412' || code === '-509'
            ? '刚撞上风控，正在冷却，过一阵会自己恢复。'
            : '检查网络；如果浏览器能开 B 站而这里不行，可能是代理没走同一个出口。',
        })
      } else {
        push('net', '连着 B 站', n
          ? { ok: true, detail: `通了，拿到 ${n} 条` }
          : { ok: false, detail: '有响应但没有内容', fix: '多半是风控，过一会再试；频繁失败就把「每天刷几次」调低。' })
      }
    } catch (err) {
      const code = String(err?.code ?? err?.message ?? err)
      push('net', '连着 B 站', {
        ok: false,
        detail: code,
        fix: code === 'COOLDOWN'
          ? '刚撞上风控，正在冷却，过一阵会自己恢复。'
          : '检查网络；如果浏览器能开 B 站而这里不行，可能是代理没走同一个出口。',
      })
    }
  } else {
    push('net', '连着 B 站', { ok: true, detail: '跳过（没要求联网检查）' })
  }

  // 9. 同机还有别的 B 站插件吗（2026-10-24 加）
  // 用户问：装了别的大肥鱼/刷站插件，我们的设置会不会对那个生效？
  // 答：不会（状态库和 config.json 各归各的，cookie 也各存各的）。
  // 但两套同时在跑会叠加请求——同一个出口 IP，可能还是同一个账号，
  // B 站更容易判风控。这条只提醒，不拦。
  const peers = o.peers ?? peersOnMachine()
  push('peers', '同机的其他插件', peers.length
    ? {
      ok: true,
      detail: `还看到 ${peers.join(' / ')} 的状态库。设置不会互相串（各自的 config.json 与 cookie 分开存），但两套同时在跑会叠加对 B 站的请求，更容易撞风控。建议只留一套在跑。`,
    }
    : { ok: true, detail: '没看到别的' })

  // 10. 她手上能用什么（2026-10-24 加，同日改为以 tools.restrict 为准）
  // 用户问：已装插件/技能的工具会不会进她上下文？会不会莫名调工具？
  // 答：会。实测她那条会话里有 37 个工具，只有 6 个是我们给的。
  // agent preset 那条路走过三次都失败（会话首行写对了，首轮宿主又改回 standard，
  // 见 docs/B-技术契约.md §24），改用 agent.ctx.tools.restrict() 在 agent/created
  // 里只关她一个。这里报的是**真的挂上没有**，不是“注册了没有”。
  // 2026-10-25：这一项以前看的是**配置里的名单**，于是「工具全都没注册上」也报绿——
  // 用全新 profile 装 tarball 时正是这样：日志里 6 个工具注册失败，自检还说没问题。
  // 现在只要有真宿主，就按 registry 里**真的在不在**判断。
  const T = o.tools ?? null
  // 2026-10-30（0.8.1 发版前自查）：这里必须按「公开版真的注册了哪些」来查。
  // `her_dream` 只在 `.dev` 存在时才由 `lib/index.js` 注册（梦是本机实验功能，
  // 对外公开版不带）。可 `FISH_TOOLS` 是**白名单来源**，9 个名字里一直含它，
  // 于是公开版装完自检必然报红：「有 1 个工具没注册上：her_dream」——
  // 和 2026-10-28 那次 read_image 误报同一类错误（拿「名单」当「真装上」的反面，
  // 这次是拿「本机清单」当「公开版清单」）。判据与注册处同一份：`devModeSync`。
  // 0.9.0 起 her_dream 也恒注册，清单就是清单本身。
  //
  // 2026-11-08（用户 m00002）：改成**现算**——按这一版真的注册了哪些工具来查
  // （lib/toolreg.js 在注册期记的账）。以前这里是手抄的 FISH_TOOLS，
  // 加一个工具忘了抄，自检就永远不查它、数目也永远是对的，
  // 看起来「检测过了没问题」，其实那件工具根本没被检测。
  const expected = fishToolsNow()
  const notRegistered = T && typeof T.get === 'function' ? expected.filter((n) => !T.get(n)) : []
  // read_image 是宿主的工具，别人的机器上可能没有。
  // 2026-10-28：以前它只是跟在「手上的工具」后面一句附注，而且那一项还是绿的。
  // 结果用户那边「ffmpeg 装了、额度也没用完，就是看不到画面」只能靠人肉翻日志——
  // 日志里那句「宿主没给 read_image，她看不了图——不影响说话」写在绿行末尾，没人会注意。
  // 它其实是「看画面」的前提：抽帧她能抽，打不开图就等于白抽。所以单列一项。
  //
  // 2026-10-28 深夜修正（用户 m05885）：上面那个判据 `!T.get('read_image')` 是**必然误报**。
  // 宿主把 read_image 注册在 agent 平面（由 attachments 服务挂着；preset 的工具是祖先层贡献），
  // 全局工具表 `tools.get()` 里根本查不到它 —— 所以任何真机都会报「宿主没给 read_image」。
  // 反证：用户本机同一条会话里 read_image 取到了 1096x622 的 PNG，她还照着画面把内容讲了出来
  // （「画面是黑的底，白符号是实心的。橙色小人被夹在两个 −1 中间……」）。
  // 现在改成「有旁证就算有」，绝不再凭全局表缺席就去说她瞎：
  //   · 全局表里直接看到 → 有；
  //   · restrict 真的挂上了（applied > 0）且**真下给宿主的那份**（effective）里有这个名字 → 有。
  //     restrict 遇到不存在的名字会抛错，所以这等于宿主亲口认过这个名字。
  //     不能看配置的 allow：issue #61 之后，宿主这次没有的名字会被剔出收窄名单、照常收窄，
  //     allow 里有、effective 里没有的 read_image 恰恰是「宿主没有」。
  //   · 同上，但 read_image 落在她自己那一层（view 的 visible 里有、restrictableNames 里没有，
  //     所以没交给 restrict，也不算 skipped）→ 有。宿主亲手把它摆进了她的工具表。
  //   · 都查不到 → 判不准，如实说判不准，不说她看不了图。
  const globalHasImage = !!(T && typeof T.get === 'function' && T.get('read_image'))
  const R = o.restrict ?? null
  const allowNames = Array.isArray(R?.allow) ? R.allow : []
  // 老的结论对象没有 effective 这一栏时退回 allow（readRestrictState() 一直带着它）。
  const effNames = Array.isArray(R?.effective) ? R.effective : allowNames
  const skippedNames = Array.isArray(R?.skipped) ? R.skipped : []
  const want = effNames.length > 0 ? effNames.length : expected.length
  // allow 里有、没下给宿主的分两种：宿主这次没有的（skipped），和她自己那一层的
  // （restrict 点不了名，她照样看得见，守卫也放行）。view 没给 visible 时（skippedSure 为 false）
  // 分不清，这时没下的全记在 skipped 里，own 层这一份是空的。
  const notGiven = allowNames.filter((n) => !effNames.includes(n))
  const absentNames = notGiven.filter((n) => skippedNames.includes(n))
  const ownLayerNow = R?.skippedSure === false ? [] : notGiven.filter((n) => !skippedNames.includes(n))
  if (notRegistered.length > 0) {
    push('tools', '手上的工具', {
      ok: false,
      detail: `有 ${notRegistered.length} 个工具没注册上：${notRegistered.join(' / ')}。她现在说不出话、也记不下东西。`,
      fix: '把「运行日志导出」发给插件作者；日志里会有 unsupported JSON schema 之类的注册报错。不想导出就直接看 ~/.dsh-fish/logs/dsh-fish.log。',
    })
  } else if (o.restrictEnabled === false) {
    push('tools', '手上的工具', {
      ok: true,
      // 关着时既不收窄也不挂守卫：不光是 DSH 的标准工具，别的插件的工具她也全看得见。
      detail: `收窄是关掉的：不收窄也不挂守卫，DSH 给的标准工具和别的插件的工具她全看得见，加上我们给的 ${expected.length} 个。`,
      fix: '想要她干净一点，把「工具面收窄」打开。',
    })
  } else if (R?.failed) {
    push('tools', '手上的工具', {
      ok: false,
      detail: `收窄没挂上：${R.failed}`,
      fix: '把这条报错发给插件作者；同时她此刻能看到全部标准工具。',
    })
  } else if (Number(R?.applied) > 0) {
    // 个数与名单按真下给宿主的那份说（issue #61 之后它可能比配置的 allow 少）。
    const sure = R?.skippedSure !== false
    const tail = [
      absentNames.length
        ? (sure
            ? `${absentNames.join(' / ')} 这台机器上这次没有，没算进去。`
            : `${absentNames.join(' / ')} 不在宿主认得的收窄名单里，没算进去：可能这次没注册，也可能在她自己那一层（那样她照样看得见，守卫也放行）。`)
        : '',
      ownLayerNow.length ? `${ownLayerNow.join(' / ')} 在她自己那一层，收窄管不着：她照样看得见，守卫也放行。` : '',
    ].join('')
    push('tools', '手上的工具', {
      ok: true,
      detail: `已收窄：下给宿主的收窄名单里有 ${want} 个工具（${effNames.join(' / ')}）。${tail}`,
    })
  } else {
    push('tools', '手上的工具', {
      ok: true,
      detail: '已注册，等她的会话下一次启动就生效（现在这条是她之前开的）。',
    })
  }

  // 「看画面」单列一项（2026-10-28）。
  // 只在真有宿主工具表的时候才判——没有 tools 说明是假环境（测试/预检），不冒充结论。
  //
  // 判据的顺序（都是「有正面证据才下结论」）：
  //   1. 全局表里看到 read_image            → 有（green）
  //   2. restrict 真挂上了且 effective 含它  → 有（green，宿主认过这个名字，不存在会抛错）
  //      或者它在她自己那一层（view 的 visible 里有）→ 有（green，「手上的工具」也这么说）
  //   3. 宿主没有 attachments 服务           → 一定没有（red，这是宿主原文的前提：
  //      "read_image registers only while a durable ctx.attachments service is mounted"）
  //   4. 都没有                              → 判不准（green，写清楚「让她看一次就知道」）
  // 第 4 条刻意不报红：全局表里查不到**不能**证明她没有（用户 m05885 真机上
  // read_image 明明好用，却被旧判据冤枉成「看不了图」）。
  if (T && typeof T.get === 'function') {
    const applied = Number(R?.applied) > 0
    const restrictProved = applied && effNames.includes('read_image')
    // 跟「手上的工具」用同一个判据：那边说它在她自己那一层、她照样看得见，这边就不能说查不准。
    const ownLayerProved = applied && ownLayerNow.includes('read_image')
    if (globalHasImage || restrictProved || ownLayerProved) {
      push('read-image', '看图片', {
        ok: true,
        detail: globalHasImage
          ? '宿主给了 read_image，她能打开你发的图、本机图片和自己抽出来的帧（模型本身也得支持图像输入，否则还是会被拒）。'
          : restrictProved
            ? '宿主认了 read_image：她能打开你发的图、本机图片和自己抽出来的帧（模型本身也得支持图像输入，否则还是会被拒）。'
            : '宿主给了 read_image（在她自己那一层，收窄管不着）：她能打开你发的图、本机图片和自己抽出来的帧（模型本身也得支持图像输入，否则还是会被拒）。',
      })
    } else if (o.attachments === false) {
      push('read-image', '看图片', {
        ok: false,
        detail: '宿主没挂附件服务，read_image 注册不上：她能抽到视频帧，但打不开那张图。装不装 ffmpeg 都一样。',
        fix: '① 给这个 profile 装上带图片能力的插件（官方附件/图片那类），让宿主把 attachments 与 read_image 注出来；② 或者换一个声明了图像输入的模型再用；③ 弄好后重启 DSH，这一项就不再是红的。',
      })
    } else {
      push('read-image', '看图片', {
        ok: true,
        detail: '查不准（宿主把 read_image 挂在会话那一层，这里看不见）。让她看一次图就知道：能把画面内容讲出来，就是好的。',
      })
    }
  }

  // 「被挡住的调用」单列一项（2026-11-04，issue #20）。
  // 以前她被拦下时只写一行日志：用户看到的是她答「这件事我做不到」，然后没有任何线索——
  // issue 里那位翻了四小时日志才查出来是白名单少了一个名字。
  // 只在**确实拦过东西**时才出这一项：没拦过就不摆一条绿条占地方。
  const blockedNow = blockedTools()
  if (blockedNow.length) {
    const names = blockedNow.map((b) => b.name)
    const worst = blockedNow[0]
    // 她自己的工具也可能被挡：设置页把它们摆在「她自己的，这一局不在她手上」那组，
    // 不在「被挡下来过」里——修法要指对地方。
    //   · her_dream（关着梦启动）不走白名单：#64 定下收窄里的梦跟着「允许她记梦」走，
    //     白名单里填上它，守卫就一直放行，关掉梦也挡不住，身份文档和工具自己的回答又对不上。
    //     修法只指那颗开关加重启。
    //   · 别的（新启动时不在名单里的 her_say 之类）在那组里能点进白名单。
    const mine = new Set(herToolsNow())
    const ownBlocked = names.filter((n) => mine.has(n))
    const dreamBlocked = ownBlocked.includes('her_dream')
    const ownRest = ownBlocked.filter((n) => n !== 'her_dream')
    const others = names.filter((n) => !mine.has(n))
    const dreamOnNow = cfg?.dream?.enabled !== false
    const fix = [
      others.length
        ? `侧栏「大肥鱼」→ 插件 →「她能用的工具（第三方插件兼容）」里点一下 ${others.slice(0, 6).join(' / ')}${others.length > 6 ? ` 等 ${others.length} 个` : ''} 加进白名单，按「保存设置」存好就放开（当场生效，不用重启）。不想让她用就留着——她本来也不该碰到它们。`
        : '',
      ownRest.length
        ? `${others.length ? ' ' : ''}${ownRest.join(' / ')} 是她自己的工具，这一局启动时没交到她手上：在设置页「她自己的，这一局不在她手上」那组里能点进白名单，存好就回到她手上（当场生效，不用重启）。`
        : '',
      dreamBlocked
        ? `${others.length || ownRest.length ? ' ' : ''}her_dream 是她自己的工具，跟着「允许她记梦」走，不走白名单：这一局 DSH 启动时梦是关着的，守卫没放行它。${dreamOnNow ? '「允许她记梦」现在开着，重启 DSH 就回到她手上。' : '想让她记梦，在设置页打开「允许她记梦」再重启 DSH；不想就留着。'}白名单里不用填它。`
        : '',
    ].join('')
    push('tools-blocked', '被白名单挡住的调用', {
      ok: false,
      detail: `${names.length} 个工具被她伸手够过、但不在白名单里：${names.slice(0, 6).join(' / ')}${names.length > 6 ? ` 等 ${names.length} 个` : ''}。最常见的是 ${worst.name}（${worst.count} 次）。这几次她答的是「这件事我做不到」——不是坏了，是白名单没放行。`,
      fix,
    })
  }

  // trillion-context 的压缩工具在她那条会话上、却没放给她：摘要由那边代写，她自己写不了。
  // 能放行的时候不出这一项（开关开着、那边也报了名）。
  const gap = pluginToolsReport().compressGap
  if (gap) {
    push('compress', '她自己写压缩摘要', {
      // 开关是你自己关的，不算毛病；那边没报名多半是版本旧，值得提醒一句。
      ok: gap === 'off',
      detail: `她这条会话上有 compress（trillion-context 的压缩工具），但没放给她：${gap === 'off' ? '「插件报上来的工具自动放行」关着' : '那边没报名，多半是 trillion-context 版本旧'}。快装满时摘要由 trillion-context 代写，不是她写的；那边关了代写（noGhostwrite）的话，装满就卡住。`,
      fix: gap === 'off'
        ? '想让她自己写：侧栏「大肥鱼」→ 插件，打开「插件报上来的工具自动放行」，或者把 compress、acp_status 填进白名单。'
        : '想让她自己写：把 trillion-context 升到会报名的版本；或者在侧栏「大肥鱼」→ 插件，把 compress、acp_status 填进白名单，按「保存设置」。',
    })
  }

  // 档案开着、却因为装了 trillion-context 又没选来源而停写：不说的话，人以为一直在记。
  if (cfg?.archive?.enabled === true) {
    const provider = await resolveArchiveProvider(root, cfg).catch(() => null)
    if (provider?.needsChoice) {
      push('archive-source', '对话原文档案', {
        ok: false,
        detail: '停写了：这台机器上装了 trillion-context，它自己也记一份原文。两份不重复写，所以先停下来等你选。选之前的对话不会进档案。',
        fix: '侧栏「大肥鱼」→ 记忆，在「原文从哪儿来」里选一个：只用本地、只用 trillion，或者两个都存。选完当场生效。',
      })
    }
  }

  const bad = items.filter((x) => !x.ok)
  return {
    ok: bad.length === 0,
    checkedAt: now.toISOString(),
    items,
    summary: bad.length
      ? `${bad.length} 项要注意：${bad.map((x) => x.label).join('、')}`
      : '全部正常',
  }
}
