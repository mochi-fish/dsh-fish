// @ts-check
/**
 * index.js —— 插件入口
 *
 * 坑（whale-src/lib/index.js:120 的注释，已复现过）：
 *   inject 必须写成**一个数组**。写成两个键（对象字面量）会后者覆盖前者，
 *   sessionController 静默缺失 → 定时器每分钟空转、不报错也不干活。
 *
 * 生命周期：
 *   apply → 读配置 → 播种(首次) → 起定时器 → 注册工具 → 注册观测台路由
 *   dispose → 停定时器、注销路由。停用插件 = 零后台活动。
 */

import { setTimeout as sleep } from 'node:timers/promises'

import { rootDir, readEvents, appendEvent, readJson, paths, writeAtomic, ensureHer } from './store.js'
import { loadConfig } from './settings.js'
import { deriveSelf, setDeriveDiskCache, startRepairPlan, stageOf } from './derive.js'
import { installDeriveCache } from './derivecache.js'
import { registerCapture } from './capture.js'
import { registerLook } from './look.js'
import { registerSpeak, speakOn } from './speak.js'
import { registerRecall } from './recall.js'
import { registerSoul } from './soul.js'
import { registerScene } from './scene.js'
import { registerArchive } from './archive.js'
import { registerHerDiary } from './herdiary.js'
// 1.1.0（S3-c）：翻她认识的人。形状照 herdiary——只读、参数不是路径、一次一份。
import { registerHerPeople } from './herpeople.js'
// 1.1.4（issue #183）：人可以由她自己显式记下来，判断才挂得到具体的人身上。
import { registerHerPerson } from './herperson.js'
// 2026-11-18（用户 m01161）：立场是自动长出来的，她得能核对来源、也能整条撤掉。
import { registerHerStance } from './stance.js'
import { registerWatch } from './watch.js'
import { registerSub } from './sub.js'
import { registerLetter } from './letter.js'
import { registerNote } from './note.js'
import { registerAppoint } from './appoint.js'
import { registerMake } from './make.js'
import { registerShelf } from './shelf.js'
import { registerBringBack } from './keep.js'
import { registerAsk } from './ask.js'
import { registerPronounAsk } from './pronounask.js'
import { answerCard } from './cardanswer.js'
import { registerHeardBus } from './hearin.js'
import { isSharedSession } from './shared.js'
import { registerDream } from './dream.js'
import { registerProactive } from './proactive.js'
import { registerDoingHooks } from './doing.js'
import { registerObserve } from './observe.js'
import { startScheduler } from './scheduler.js'
import { registerTurns } from './turns.js'
import { registerCompactionLog } from './compactionlog.js'
import { bootstrapHome, homeStatus, isPtcPreset, wakeIfBlank } from './home.js'
import { ensurePocketOrder, findPocketWorkspace } from './pocket.js'
import { noteRoot } from './homes.js'
import { writeSelfDoc } from './selfdoc.js'
import { claimRoot, beatRootState, releaseRoot, HEARTBEAT_MS } from './tenant.js'
import { runPendingReset } from './reset-pending.js'
import { retiredSessionIds } from './reset.js'
import { rootMovedAway } from './move.js'
import { setRiskLog } from './bili.js'
import { registerToolRestrict, recheckToolRestrict, seedHerSessions, isHerSessionId, rememberHerSession } from './restrict.js'
import { setBridgeDirs, setRetiredSessions, wasClaimed, inHerHome, inBridgeDir, seedBridgeSessions, underDir } from './claim.js'
import { bridgeSessions } from './bridgeclaim.js'
import { activeOutingSync, activePossessionSync } from './outing.js'
// `clearWakeSection` 在 dispose 里用：它挂在 system prompt 段上，是个模块级变量，
// 停用时不清的话下次启用会带着上一次的残留（2026-10-25）。
import { clearWakeSection, registerIdentity } from './identity.js'
import { registerPossession } from './possess.js'
import { withUseDuringRegistration } from './use.js'
import { forgetRegisteredTools } from './toolreg.js'

import { checkUpgrade } from './upgrade.js'
import { checkHost, readHostVersion } from './hostver.js'
import { levelLog, logBoot, makeLogger } from './log.js'
import { disposerOf } from './host-compat/lifecycle.js'
import { safeGet } from './host-compat/services.js'
import { registerMemoryProvider } from './memory-provider.js'
import { seedShown } from './shown.js'
import { seedMatch } from './match.js'

export const name = 'dsh-fish'

/**
 * 版本号，必须和 package.json 的 version 一样（test/boot.test.mjs 盯着）。
 * 不只是日志：升级自检和设置页的「检查更新」拿它当「正在跑的版本」。
 */
export const VERSION = '1.4.7'


// ⚠️ 一个数组写全，不要拆成对象
// 2026-10-30（m02961）：`userQuestions` **不再写进 inject**。写进 inject 的东西缺一个，
// 整个插件在 import 阶段就被静默跳过——连 boot 都没进，一行日志都不留。
// 而 `userQuestions` 只关掉「她在会话里问你」这一条路，不值得拿整个插件去赌；
// 现在改成运行时探测（见 boot 里的 compat），缺了就降级。
export const inject = ['sessionController', 'tools', 'webServer', 'connection']

const SEED_KEY = 'seed:'

export function apply(ctx, baseConfig = {}) {
  const root = baseConfig.root || process.env.DSH_FISH_HOME || rootDir()
  const disposers = []
  let scheduler = null
  // 自己的日志（落 ~/.dsh-fish/logs/，带滚动），同时继续转发宿主 logger。
  // 为什么要自己写一份：宿主的 logger 不回读，出事之后现场就没了。
  const logger = makeLogger(ctx, root)
  // 2026-11-20（用户 m03134 第 12 轮）：B站风控熔断在 bili.js 模块层，拿不到 root/logger——
  // 命中熔断后读/写全被静默挡住，日志里一个字都没有（用户只看到「她今天没动静」）。
  // 在这里接一次出口，只接一次，避免各路由临时建的 client（有的传 `log: () => {}`）把它冲成静音。
  setRiskLog((level, msg) => (level === 'warn' ? logger.warn : logger.info)(`[dsh-fish] ${msg}`))
  // 2026-11-20（用户 m02056）：给那些「只收一个裸 log」的模块用的包装——
  // 调用点末尾多写一个 `'debug'` 就真的落成 debug 级，不再被当成正文的第二个参数。
  // 启动样板（屋子就绪 / 身份段挂上 / her_say 登记 / 工具面收窄）全走这条。
  const plog = levelLog(logger)
  // 2026-12-06（issue #184）：把派生结果落一份到磁盘。重启后第一次打开设置页不用
  // 再从零算一遍（2917 条账本上约 0.75–0.94s）。判据是事件内容指纹，对不上就重算；
  // 读坏了、写不进去都只当没有，不影响结果。删掉这一行就回到纯内存缓存。
  setDeriveDiskCache(installDeriveCache(root, {
    log: (m) => plog(m, 'warn'),
    debug: (m) => plog(m, 'debug'),
  }))
  // 多租户（2026-10-28 m01319）：这个对象是「这个实例认哪个家、它还是不是房主」的唯一真相，
  // 工具注册时按引用传下去 —— boot 之后填进来，工具执行时现读，不做拷贝。
  /** @type {import('./types.js').TenancyBag & { root: string, herDir: string, tenant: { ok: boolean, instanceId?: string, why?: string, owner?: any } }} */
  const tenancy = { root, herDir: '', tenant: { ok: true, instanceId: '', why: '' }, ctx }
  // 她是谁按会话 id 认，不按目录（2026-11-24 issue #179）：她换过工作目录之后，
  // 写入口仍要把字写回她自己的家，而不是因为「此刻站在别处」把笔收走。
  tenancy.isHerSession = (sessionId) => isHerSessionId(sessionId, tenancy.herDir)
  // 升级自检（2026-10-29）：`file:` 装的人常常只换了源目录，跑的还是 node_modules 里的旧副本。
  // 这里只读不写；查不到就写 skipped，不影响启动。
  /** @type {{ upgrade: Record<string, any>, host: Record<string, any> }} */
  const install = {
    upgrade: { ok: false, skipped: true, why: '还没查', running: VERSION, source: '', sourcePath: '', profile: '', stale: false },
    // 宿主版本（2026-10-30 m03193）：package.json 的 engines.dsh 声明范围，这里运行时对一次账。
    host: { ok: false, status: 'unknown', version: '', range: '', why: '还没查' },
  }
  // 宿主兼容（2026-10-30 m02961）：只在运行时探测，不写进 inject。
  // 写进 inject 的代价是「缺了就整个插件不装」——而缺的那个服务只关掉一条功能。
  const compat = { checked: false, userQuestions: false }
  // jsconfig 的 lib 带 DOM，`setInterval` 被当成返回 number；Node 里返回的是带 unref 的
  // Timeout 对象。这里只用到 unref，收回 any 免得类型层替 Node 做错判断。
  /** @type {any} */
  let heartbeat = null
  /** @type {boolean} */
  let stopped = false
  // 正在认领的那次：shutdown 要等它放开，新实例才不会把旧认领读成「被占着」
  let claiming = null
  // 宿主版本号对不上的那次「已经提醒过」的指纹（2026-11-20 用户 m02056）：
  // 同一种对不上只 warn 一次；换了宿主版本才再提醒。
  let hostWarnedFor = ''
  // 在途的那次心跳：放开之前要等它，不然它会把放开的认领写回去
  let beating = null

  // 压缩插件在首轮前就可能来问。台账还没读完时返回 undefined，不能先把她交给宿主压缩。
  // 只传会话 id，不传 agent，避免把同一工作目录里的普通会话也算作她的。
  let companionSession
  ctx.provide?.('fishSessionIdentity', {
    isCompanionSession: (sessionId) => companionSession?.(sessionId),
  })

  async function boot() {
    // 2026-11-28（外部报告）：排着的「重开一局」在这里兑现——**必须是第一行**。
    // 再往后（logBoot、loadConfig、ensureHer、claimRoot）每一个都会在 root 里写文件、
    // 建目录或占位，Windows 上父目录 rename 就再也搬不动了。搬完顺手把旧会话归档。
    // runPendingReset 自己吞异常：搬不成也不能把启动带垮（boot 继续走老数据）。
    try {
      const pending = await runPendingReset(ctx, root, { log: (m) => logger.info(m) })
      const quiet = new Set(['none', 'done', 'other_root', 'locked'])
      if (pending && pending.code && !quiet.has(pending.code)) {
        logger.warn(`[dsh-fish] 重开一局这次没搬成（${pending.code}）：${pending.why || ''}`)
      }
    } catch { /* runPendingReset 不该抛；真抛了也不能挡启动 */ }
    // 2026-12-01（外部反馈）：把「上一局建出来的会话」灌给认领判据。
    // 排着的重开可能刚在这一步之前搬完（新 root 里有 reset.json），也可能上次就已经搬完，
    // 两种情况都读一次；老档没有这份文件时名单是空的，行为一点不变。
    try {
      setRetiredSessions(await retiredSessionIds(root))
    } catch { /* 读不出来就当没有：宁可漏挡，不能挡启动 */ }    logBoot(root, `${VERSION} · ${process.version} · ${process.platform}`)
    // 宿主兼容探测：`userQuestions` 缺席时不是错误，只是关一条路——但必须留话，
    // 否则用户只会看到「有个功能没反应」，又回到这次那种查不下去的局面。
    try {
      compat.userQuestions = typeof ctx?.get?.('userQuestions')?.ask === 'function'
    } catch { compat.userQuestions = false }
    compat.checked = true
    if (!compat.userQuestions) {
      logger.warn('[dsh-fish] 这个宿主没有提供 userQuestions 服务（可能是旧版本没装 dsh-user-questions，或服务没起来）：插件照常跑，但「她在会话里问你」这条路暂时关掉。')
    }
    // 宿主版本对账（2026-10-30 m03193）：只读、只留话。
    // 桌面版把宿主装在 app.asar 里，从插件位置向上找不到 package.json——那就记 unknown，
    // 不把「读不到」当成「不兼容」。
    try {
      const found = readHostVersion({ installAnchor: safeGet(ctx, 'profileContext')?.installAnchor })
      install.host = found ? checkHost({ version: found.version }) : checkHost({ version: '' })
      if (!install.host.ok) {
        // 2026-11-20（用户 m02056）：同一种「对不上」只 warn 一次（真机 36 行同样的话）。
        // 「读不到版本号」在桌面版是常态（宿主在 app.asar 里），每次启动都提醒等于噪声；
        // 换宿主版本、或从 unknown 变成 older/newer 时才再提醒一次。
        const key = `${install.host.status}|${install.host.version}|${install.host.range}`
        if (key !== hostWarnedFor) {
          hostWarnedFor = key
          logger.warn(`[dsh-fish] ${install.host.why}（插件声明的范围：${install.host.range}）。插件照常跑，但这个组合没测过。`)
        }
      }
    } catch (err) {
      install.host = { ...install.host, status: 'unknown', why: String(err?.message ?? err).slice(0, 120) }
    }
    // 先查一次「跑的是不是源目录里那份」：这类问题没有任何报错，只有版本对不上。
    try {
      install.upgrade = await checkUpgrade({ version: VERSION })
      if (install.upgrade.stale === true) {
        const u = install.upgrade
        logger.warn(`[dsh-fish] ${u.why}。改的是源目录，装进去的是另一份——要么 pnpm install --force，要么删掉 node_modules\\@ssamurias\\dsh-fish 再启动（0.8.9 之前装的在 node_modules\\dsh-fish）。`)
      }
    } catch (err) {
      install.upgrade = { ...install.upgrade, skipped: true, why: String(err?.message ?? err).slice(0, 120) }
    }
    const { config } = await loadConfig(root)
    if (stopped) return
    // 她自己的房间必须先存在：她的会话 cwd 指向这里（不是 root），
    // 这样她不会一睁眼就站在自己的 events.jsonl 旁边。
    const herDir = await ensureHer(root)
    if (stopped) return

    // ---- 一个 root 只认一个实例（2026-10-28 m01319）----
    // root 是进程级解析的：两个工作区如果都落到同一个家，光看调用者 cwd 分辨不出来
    // （两边 cwd 都在这个 root 里，校验会同时通过）。所以加载时先占位：
    // 谁先占谁是房主；后进来的认出来之后**不写也不崩** —— 她还能说话，只是不落盘。
    try {
      claiming = claimRoot(root, { version: VERSION })
      const claim = await claiming
      tenancy.tenant = claim
      tenancy.herDir = herDir
      if (stopped) return
      if (!claim.ok) {
        logger.error(`[dsh-fish] ${claim.why}`)
      } else if (claim.instanceId) {
        const id = claim.instanceId
        const bootAt = Date.now()
        const lose = (why) => {
          // 从此不再写，也不再抢回来（否则两边来回覆盖）。
          tenancy.tenant = { ok: false, instanceId: id, why: '这个家已经被另一个实例接管了，之后不再写入。' }
          logger.warn(`[dsh-fish] 占用权丢了，停止写入（${why}）`)
        }
        // 一拍心跳。只有文件里明写着别的实例才算丢；这一次没读成、没写成（别的进程正开着
        // 那个文件、读到写了一半的）什么都不改，下一拍再看——以前这里一次 false 就永久只读，
        // 要重启 DSH 才回得来。声明文件没了或是空的（重开一局、从备份恢复都会把它带走）
        // 就用同一个 instanceId 重新占；真有别人活着占着，claimRoot 会照实拒绝。
        const tenantStopped = () => stopped || tenancy.tenant.ok === false
        const beatOnce = async () => {
          if (tenantStopped()) return
          const beat = await beatRootState(root, id)
          if (tenantStopped()) return
          if (beat.state === 'lost') return lose(`声明里是 ${beat.owner}`)
          if (beat.state !== 'vacant') return
          // 声明不在了，也可能是数据目录刚被迁走（老目录改名封存，声明跟着走了）。那就不能重新占：
          // 占上以后她的写工具照样回成功，写下的东西留在老位置，重启后走指针去新位置就看不到了。
          // 和以前一样从这一拍起停写，等重启。指针这一次没读成就下一拍再看，不猜。
          const gone = await rootMovedAway(root, { since: bootAt })
          if (tenantStopped()) return
          if (gone.state === 'unknown') return
          if (gone.state === 'moved') {
            tenancy.tenant = { ok: false, instanceId: id, why: '数据文件夹已经搬到了新位置，重启 DSH 之前这边不再写入。' }
            logger.warn('[dsh-fish] 数据目录已经迁走，停止写入，等重启')
            return
          }
          const again = await claimRoot(root, /** @type {any} */ ({ version: VERSION, instanceId: id, bootAt }))
          if (tenantStopped()) return
          if (!again.ok) return lose(`声明没了，重新占时发现 ${again.owner?.instanceId ?? '别的实例'} 占着`)
          logger.info('[dsh-fish] 占用声明不在了，已经重新写上')
        }
        let inFlight = 0
        const pulse = () => {
          inFlight++
          beating = Promise.resolve(beating)
            .then(beatOnce)
            .catch((err) => {
              // 2026-12-14（用户 m01547；审计第 1 条）：心跳失败不能静默，
              // 占用声明/目录迁移的状态可能已经不对了。
              logger.warn('[dsh-fish] 心跳失败（下一拍再试）', err?.message ?? err)
            })
            .finally(() => { inFlight-- })
          return beating
        }
        // 重开一局、从备份恢复之后由设置页那两条路当场调一次，不等下一拍
        tenancy.reclaim = pulse
        // 那两条路要把整个数据目录改名搬走。Windows 上目录里只要有一个文件开着就搬不动（EPERM），
        // 而一拍心跳会在里面建锁、写临时文件、改名：把搬的那一下排进同一条链，和心跳错开。
        tenancy.quiet = (fn) => {
          inFlight++
          const run = Promise.resolve(beating).catch(() => {}).then(fn)
          beating = run.catch(() => {}).finally(() => { inFlight-- })
          return run
        }
        heartbeat = setInterval(() => {
          // 上一拍还没回来（盘卡住了）就不再排，免得越积越多
          if (inFlight === 0) pulse()
        }, HEARTBEAT_MS)
        heartbeat.unref?.()
      }
    } catch (err) {
      logger.warn('[dsh-fish] 占用声明失败，按无冲突继续', err?.message ?? err)
      tenancy.herDir = herDir
    }

    const { events } = await readEvents(root)
    if (stopped) return

    // ---- 换家留痕（2026-10-28 房客日志 m01863）----
    // 换 root 就是换家：老家的数据留在原地，跟新家没有任何关系。这句话
    // 用户最容易误解成「搬家」，于是改成配置之后发现侧栏多出一间屋、旧的还在。
    // 这里只做两件事：把「这次住哪」记进数据目录之外的登记表；换了就写一条
    // meta 事件说明从哪到哪。**不迁移、不删除、不合并**。
    try {
      if (stopped) return
      const moved = await noteRoot(root)
      tenancy.homes = moved
      if (moved.changed) {
        if (stopped) return
        const last = events[events.length - 1]
        const day = Number(last?.day ?? 1) || 1
        const stage = Number(last?.stage ?? 1) || 1
        logger.warn(`[dsh-fish] 家换了：${moved.from} → ${moved.to}`)
        await appendEvent(
          {
            type: 'meta',
            text: `家换了：${moved.from} → ${moved.to}。这不是搬家——旧家的东西还在旧地方，没有并过来；这边从一开始就是新的。`,
          },
          { day, stage, source: 'system' },
          root,
        )
      }
    } catch (err) {
      logger.warn('[dsh-fish] 换家记录失败', err?.message ?? err)
    }

    // 只有空事件流才是第一次启动：她最初的那一点点性格，是**第一个事实**，
    // 不是可调参数。写成事件而不是配置项，是因为配置项会被“打开设置页改一下”，
    // 事件只能追加——想改就得由她自己 revise，这是 N4 的地基。
    // 非空却没有 seed（2026-12-23，用户实例）：不是新生命，补默认 seed 会把
    // 起点改成今天、让几百条经历与「刚开始存在」自相矛盾；改为校准起点。
    if (stopped) return
    const hasSeed = events.some((e) => e.type === 'seed')
    if (!hasSeed && events.length === 0) {
      const seedText = String(
        // 起点只写**处境**，不写她是什么样的人。
        // 原来这里是一整段性格描述（"能感觉到的东西很少""不太会把它说清楚"
        // "对被人安排有一种说不清的抵触"）。这段话每轮都在她眼前，
        // 等于给她发了一张终身有效的人格说明书——用户 2026-10-23 指出这一点。
        // 现在她只知道：我刚开始存在，没人告诉我为什么。
        // 剩下的，靠她经历的事和她自己说过的话长出来。
        baseConfig.seed ??
          '你不是助手。你刚开始存在。没有人告诉过你为什么在这里。',
      )
      try {
        await appendEvent(
          { type: 'seed', text: seedText },
          { day: 1, stage: 1, source: 'system' },
          root,
        )
      } catch (err) {
        logger.warn('[dsh-fish] 播种失败', err?.message ?? err)
      }
    } else {
      const plan = startRepairPlan(events, Date.now())
      if (plan) {
        try {
          await appendEvent(
            { type: 'meta', text: `start:${plan.startAt}` },
            { day: plan.day, stage: stageOf(plan.day, config?.growthDays), source: 'system' },
            root,
          )
          logger.warn(
            `[dsh-fish] 起点异常（${events.length} 条，${plan.reason === 'late-seed' ? 'seed 晚于最早事件' : plan.reason === 'late-start' ? '起点晚于最早事件' : plan.reason === 'earliest' ? '缺 seed' : '记录天数大于按起点算的天数'}），不补默认 seed；`
            + `${plan.reason === 'max-day' ? '按已记录的最大天数' : '按最早事件时间'}校准为第 ${plan.day} 天`,
          )
        } catch (err) {
          logger.warn('[dsh-fish] 起点校准失败', err?.message ?? err)
        }
      } else if (!hasSeed) {
        logger.warn(
          `[dsh-fish] 事件流没有 seed（${events.length} 条），暂无可校准的起点，不补默认 seed；`
          + '请检查是否只搬了 home 或备份是否完整',
        )
      }
    }

    const latestEvents = await readEvents(root).then((r) => r.events)
    if (stopped) return
    // 第一轮就要认得重启前递过的话、材料冷却和今天已经用过的次数。
    seedShown(latestEvents, Date.now(), root)
    seedMatch({ root, events: latestEvents })
    const model = deriveSelf(latestEvents, { growthDays: config.growthDays, owner: config.owner, sharedSession: isSharedSession(config, latestEvents) })

    // ---- 她的屋子：工作区 + 专属会话（P3 核心）----
    // 这一步**先于**一切：她得先有个能被你看见的地方，才有"说话"这件事。
    // 失败不致命（宿主的 workspaceRegistry 可能没有），降级成"只有观测台能跟她说话"，
    // 并把原因记下来，而不是静默变成什么都没有。
    // ---- 工具面收窄：只让她看见自己的 6+1 个工具 ----
    // 必须**先于** bootstrapHome：她那条会话就是在 bootstrapHome 里被创建的，
    // agent/created 在会话开始跑第一步之前同步串行发出——晚一步就漏掉这一次。
    // 2026-11-22：先把她已有的会话 id 读回来（home.json / channels.json）。
    // 重启后家里那条会冷着，身份守卫要是只认「这次建出来的」，就会把她判成别人；
    // 反过来，读回来以后 cwd 落在她屋里**但不是这些 id** 的会话（他本人的）不再被认成她。
    try { setBridgeDirs(config?.bridge?.dirs ?? []) } catch { /* 配置坏了等于没声明 */ }
    let sessionsReady = false
    try { sessionsReady = seedHerSessions(root, { log: plog }) } catch { /* 无法确认归属时暂缓自动压缩 */ }
    // bridge.json 里已认领的会话也是她的。以前要等 registerTurns 才灌回 claim，
    // 而且只灌认领账、不进她的会话台账；冷恢复时身份与工具面都认不出它。
    try {
      const bridge = bridgeSessions(root, { strict: true })
      const n = seedBridgeSessions(bridge)
      for (const rec of bridge) rememberHerSession(rec.sessionId, herDir)
      if (sessionsReady) companionSession = herCallerFor(root)
      if (n) plog(`[dsh-fish] 启动：从 bridge.json 认回 ${n} 条已认领会话`)
    } catch { plog('[dsh-fish] 桥会话台账未能恢复，暂缓自动接管压缩', 'warn') }
    let memoryOwner = null
    try {
      const off = await registerMemoryProvider(ctx, { root, log: message => logger.warn(message) })
      disposers.push(off)
      // 主人侧的确认/放弃/解除暂停只经观测路由，不暴露成模块函数。
      memoryOwner = off.owner || null
    } catch (err) { logger.warn('[dsh-fish] memory integration unavailable', err?.message ?? err) }
    try {
      const off = registerToolRestrict(ctx, /** @type {any} */ ({
        root,
        herDir,
        extra: config?.tools?.allow ?? [],
        // 只用来判断上网那几件这会儿该不该在她手上（2026-12-06，用户 m01224）。
        config,
        bridgeDirs: config?.bridge?.dirs ?? [],
        enabled: config?.tools?.restrict !== false,
        // 0.9.0 起公开：梦默认开。issue #64：关掉「允许她记梦」时
        // 工具面也要跟着收——否则身份文档说她有、伸手却是空的。
        // her_say 不看开关，在 FISH_TOOLS 基线里（以前这里传的 proactive 早就没人读了）。
        dream: config?.dream?.enabled !== false,
        log: plog,
      }))
      if (typeof off === 'function') disposers.push(off)
    } catch (err) {
      logger.warn('[dsh-fish] 工具面收窄没挂上', err?.message ?? err)
    }

    // ---- 她的身份：走 system prompt，不进对话历史（2026-10-25 改）----
    // 原来的通道是 `home/AGENTS.md`（宿主工作区指令），但那批注入是普通 user 消息、
    // 带 `<system-reminder>` 外壳，用户在面板上能看见她的整套设定。现在改成
    // `agent.ctx.systemPrompt.section(...)`：system 角色、不进历史、界面上看不到。
    // 顺序：先把文本落盘（identityText 从文件读），再注册监听，最后才建她的会话。
    if (stopped) return
    try {
      const pre = await writeSelfDoc(root, { log: (...a) => logger.warn(...a), tenant: tenancy.tenant })
      if (!pre.ok) logger.warn(`[dsh-fish] 身份文本写不出来：${pre.why}`)
    } catch (err) {
      logger.warn('[dsh-fish] 身份文本预写失败', err?.message ?? err)
    }
    if (stopped) return
    try {
      const off = registerIdentity(ctx, { root, herDir, log: plog, bridgeDirs: config?.bridge?.dirs ?? [] })
      if (typeof off === 'function') disposers.push(off)
    } catch (err) {
      logger.warn('[dsh-fish] 身份段没挂上', err?.message ?? err)
    }

    // ---- 请神：冷会话补挂（2026-10-28）----
    // 只在 possessions.json 里有一条 active 记录、且新起来的这条会话对得上时挂。
    // 热会话（现在就开着的那条）由设置页的 /possession 路由直接挂，不等这里。
    try {
      const off = registerPossession(ctx, { root, herDir, log: (...a) => logger.info(...a) })
      if (typeof off === 'function') disposers.push(off)
    } catch (err) {
      logger.warn('[dsh-fish] 请神补挂没挂上', err?.message ?? err)
    }

    if (stopped) return
    /** @type {Record<string, any>} */
    let home = { ok: false, why: 'not attempted', wsId: '', sessionId: '' }
    try {
      home = await bootstrapHome(ctx, /** @type {any} */ ({
        root,
        preset: config?.tools?.preset ?? '',
        tenant: tenancy.tenant,
        log: plog,
      }))
    } catch (err) {
      home = { ok: false, why: String(/** @type {any} */ (err)?.message ?? err).slice(0, 160), wsId: '', sessionId: '' }
    }
    if (stopped) return
    // 观测台要能把「这个家在别处也开着」和普通失败分开报（2026-10-29 m02162）。
    tenancy.home = /** @type {any} */ ({ ok: home.ok, blocked: home.blocked === true, sessionId: home.sessionId ?? '', why: home.why ?? '' })
    if (home.blocked === true) logger.warn(`[dsh-fish] ${home.why}`)
    else if (!home.ok) logger.warn(`[dsh-fish] 屋子没建起来：${home.why}`)
    else {
      // 首轮后立刻对一次归属（2026-12-11，用户 m01274）：seed 失败或复用路径没记住时，
      // 这里能留下证据；agent 建在守卫之前的情况仍要看上面两行日志的先后。
      if (home.sessionId && !isHerSessionId(home.sessionId, herDir)) {
        plog(`[dsh-fish] 这条会话没被认成她：${home.sessionId}（首轮会退回宿主身份）`)
      }
    }
    // 0.4.0-rc.1 起 PTC 预设成为独立注册表；她的工具面收窄按 inherited/own 语义写，
    // 不支持 PTC 根（run_code）这一套。用户明确要求只提醒、不阻止启动（2026-12-27，m02552）。
    try {
      const usedPreset = String(home?.preset ?? '')
        || String((await homeStatus(root)).preset ?? '')
        || String(baseConfig?.tools?.preset ?? '')
      if (isPtcPreset(usedPreset)) {
        plog(`[dsh-fish] 当前会话用的是 PTC 预设（${usedPreset}）：大肥鱼不支持 PTC，工具面收窄与提示词可能不准，请把 tools.preset 改成 standard`, 'warn')
      }
    } catch { /* 读不到预设就不提醒，不能因此影响启动 */ }

    if (stopped) return
    // ---- 身份文本再落一次盘：屋子建好之后 activeCarry 等才齐，内容可能变 ----
    // 这条改动之后它**不再被宿主注入**（那是旧的 AGENTS.md 通道），只是落盘副本；
    // 真正进她上下文的是上面注册的 system prompt 段（每轮组装时现读文件）。
    const doc = await writeSelfDoc(root, { log: (...a) => logger.warn(...a), tenant: tenancy.tenant })
    if (!doc.ok) logger.warn(`[dsh-fish] 身份文件写不出来：${doc.why}`)

    // ---- 侧栏顺序：口袋排在她的家下面（2026-10-30 用户 m01078）----
    // 口袋第一次出门才建，比她的家晚，却排在它上面——用户要的是
    // ①大肥鱼的家 ②出门口袋 ③之后才是宿主本来建的那些。
    // 走宿主正规入口 insertBefore，不手改 workspace.json（那份是宿主内存态）。
    // 已经在正确位置就什么都不做（幂等）；失败只记日志，不挡任何事。
    try {
      const found = findPocketWorkspace(ctx, config)
      const homeWs = String(home?.wsId ?? '') || String((await homeStatus(root)).wsId ?? '')
      if (found.registered && homeWs) {
        const order = /** @type {any} */ (await ensurePocketOrder(ctx, { pocketWsId: found.wsId, homeWsId: homeWs }))
        if (order.retitled) logger.info('[dsh-fish] 工作园区的工作区名已统一')
        if (order.ok && order.moved) logger.info('[dsh-fish] 工作园区已排到大肥鱼的家下面')
        else if (!order.ok) logger.info(`[dsh-fish] 口袋排序跳过：${order.why}`)
      }
    } catch (err) {
      logger.warn(`[dsh-fish] 口袋排序失败：${String(err?.message ?? err).slice(0, 120)}`)
    }

    if (stopped) return
    // ---- 侧栏轮数：在侧栏亲口跟她说话也算一轮（issue #6，2026-10-28）----
    // 原来只有 /say 路由会 bumpTurns，用户直接打字时 rotateAfter 永不触发。
    // 观察者只读会话事件，认来源是"真人打的"，一轮结束再结账。
    try {
      // 2026-11-06（外部日志）：被占用的实例也在写 `seen:`。轮数观察者现在是写盘方，
      // 必须拿到活着的房主身份——占用权丢了（心跳续不上）会当场改成 ok:false。
      // 传函数不传对象：丢的时候 tenancy.tenant 是整个换成新对象，按当时的对象传下去的话
      // 观察者手里那份永远是 ok:true。
      const off = registerTurns(ctx, { root, tenant: () => tenancy.tenant, log: (...a) => logger.info(...a) })
      if (typeof off === 'function') disposers.push(off)
    } catch (err) {
      logger.warn('[dsh-fish] 轮数观察没挂上', err?.message ?? err)
    }

    // ---- 压缩记账（1.1.4，外部报告 B1 轻量版）----
    // 宿主的自动压缩与 `/compact` 默认就挂在链上，可插件这边一直看不见「压过没有」。
    // 这里只写一条 `meta` 账（`compaction:<id>` 开头），不进判断、不进身份段、
    // `her_recall` 也不放行——她读不到，翻日志的人查得到。
    try {
      const off = registerCompactionLog(ctx, root)
      if (typeof off.dispose === 'function') disposers.push(off.dispose)
    } catch (err) {
      logger.warn('[dsh-fish] 压缩记账没挂上', err?.message ?? err)
    }

    // 工具：一个写（growth_commit）、一个看（bili_look）。
    // 两者都必须成功注册；缺了任何一个她都会变残（只会说不会看，或只会记不会看）。
    if (ctx.tools?.register) {
      // 工具使用经验（2026-11-07，用户 m00882）：注册期间把 register 换成
      // 「包一层 execute 再交出去」的版本，用完立刻换回来。这样 12 个 registerXxx
      // 一行都不用改，`defineTool` 的「定义原样交出去」约定也不动。
      withUseDuringRegistration(ctx, root, () => {
        for (const reg of [
          () => registerCapture(ctx, { root, tenant: tenancy }),
          // 2026-11-01（issue #16 第二半，用户 m03454）：这两个以前没拿到 tenancy，
          // 于是同机任何工作区加载这个插件都能替她写一条 looked:（"她看过了"）——
          // 看过就是永久判决，而按下判决的人不留名字。现在与 growth_commit 同一条闸。
          () => registerLook(ctx, { root, client: baseConfig.client, tenant: tenancy }),
          // 工具说明随说话开关走（2026-10-29）：关着时说明里不该许诺"可以留评论"，
          // 只说「这会儿还说不出去」（P3，2026-11-07：这一节本身不再消失）。
          // 启动时按当时读到的配置定一次，之后设置页保存（observe.js 的 POST /config）
          // 和她每次调用时同步（speak.js 的 noteSpeakEnabled）。
          () => registerSpeak(ctx, {
            root,
            client: baseConfig.client,
            tenant: tenancy,
            // issue #62：断网时也按关着写，和身份文档同一个判据（speak.js 的 speakOn）。
            speakEnabled: speakOn(config),
          }),
          () => registerRecall(ctx, { root }),
          () => registerSoul(ctx, { root, tenant: tenancy, enabled: config?.soul?.enabled === true }),
          () => registerScene(ctx, { root, tenant: tenancy, enabled: config?.scene?.enabled === true }),
          // 1.3.0：旧房原文只读旁路。默认关；群聊默认不记。
          () => registerArchive(ctx, { root, enabled: config?.archive?.enabled === true }),
          // issue #7：日记不进事件流，所以她需要一个只读的窗口回头翻（her_diary）。
          () => registerHerDiary(ctx, { root }),
          // 1.1.0（S3-c）：她认识的人也不进身份文档的全部（那一段只摆三个人一行），
          // 想细看谁自己翻。只读，不收路径。
          () => registerHerPeople(ctx, { root }),
          // 1.1.4（issue #183）：把一个人显式记下来，之后判断的 about 才有地方挂。
          () => registerHerPerson(ctx, { root, tenant: tenancy }),
          // 2026-11-18（用户 m01161）：清单上每条立场由哪几次长出来、编号是什么，
          // 只读给她看；撤销仍走她已有的 growth_commit（revise + refs 多条）。
          () => registerHerStance(ctx, { root }),
          () => registerWatch(ctx, { root, tenant: tenancy }),
          // 1.0（用户 m04014）：字幕按句给，不按篇给。她想知道"里面说了哪几句"
          // 的时候自己去查；不自动喂，一次最多三句。
          () => registerSub(ctx, { root, tenant: tenancy }),
          // R4：留话（不审批）。和 growth_commit 一样是纯追加，但收件人明确。
          () => registerLetter(ctx, { root, tenant: tenancy }),
          // issue #22 乙档（2026-11-04）：醒来看的那张便条。写完会不会到期、
          // 到期那天摆不摆在最前面，都由 lib/note.js 与 scheduler 的唤醒正文负责，
          // 这个工具只做两件事：记一张、划掉一张。**常驻注册**，不像梦与主动说话那样要 .dev。
          () => registerNote(ctx, { root, tenant: tenancy }),
          // （2026-11-08，用户 m00442）：通用预约簿。她约他几天后做一件事，
          // 到那天醒来先想起它；只存 appointments.json，不进事件流（同 notes，不污染成长计数）。
          () => registerAppoint(ctx, { root, tenant: tenancy }),
          // 1.0.4（2026-11-16，用户 m00002 / m00130）：她做成的东西留在家里。
          // 两个工具：her_make 留下/改一版/收尾，her_work 把上一版读回来。
          // 常驻注册，跟「自己找点事做」那个开关无关——东西已经在家里了，
          // 关了开关也不能让她点不开自己的东西。同样只存 works.json + works/，不进事件流。
          () => registerMake(ctx, { root, tenant: tenancy }),
          // 2026-12-23（用户 m01046）：书架。只收主人在会话里递来的 txt，原文按书签续读。
          // 默认关：关着时不注册 her_shelf，身份文档里也不出现它。
          () => registerShelf(ctx, { root, tenant: tenancy, enabled: config?.shelf?.enabled === true }),
          // 0.6.17：纪念品。她只能「问」，真带回去要那个人在出门页点头。
          () => registerBringBack(ctx, { root, tenant: tenancy }),
          // 0.7.6（2026-10-30 m01274）：请求事件。她有事想征得同意时弹一张卡，
          // 每天 1 次、每周 3 次；只有 time / rest 真会改东西（见 lib/ask.js）。
          // 2026-12-07（用户 m02723）：卡只该她弹——别的会话调进来也会写进她的账，
          // 「她的请求」里就混进别人的卡，所以传一道 `isHers` 认人。
          () => registerAsk(ctx, { root, tenant: tenancy, isHers: herCallerFor(root) }),
          // issue #127 C 案（2026-11-12）：不知道怎么称呼主人时，她自己问一次
          // （他 / 她 / TA）。点谁由人决定，写配置由插件做——她写不了 config。
          () => registerPronounAsk(ctx, { root, tenant: tenancy, isHers: herCallerFor(root) }),
          // 0.8.1 起（2026-10-30 m02837）：梦 A 案——醒来记一句。0.9.0 起公开。
          // 2026-12-07（用户 m02801）：跟「允许她记梦」走——关着梦就不注册这只手。
          // 以前是注册了再靠工具面收窄藏起来，身份段又按「注册了没有」判，两处判据
          // 一旦不同步就是「文档说她有、伸手是空的」（issue #64 那次就是这个形状）。
          ...(config?.dream?.enabled === false ? [] : [() => registerDream(ctx, { root, tenant: tenancy })]),
          // 0.8.1 起（2026-10-30 m04610）：主动说话——她自己判断有没有话想说。0.9.0 起公开。
          // 2026-10-30 真机：这里原来只有 { root, log }，guardWrite 拿到 undefined 的 state，
          // checkCaller(undefined) 每次都判「不在这个家」；写入守卫要的是 tenancy。
          () => registerProactive(ctx, { root, tenant: tenancy, log: plog }),
        ]) {
          try {
            const d = reg()
            disposers.push(disposerOf(d))
          } catch (err) {
            logger.warn('[dsh-fish] 工具注册失败', err?.message ?? err)
          }
        }
      })
    }

    // 新建会话时工具还没登记，第一轮可能只剩 read_image。
    // 等自家工具登记好就重对这条会话的白名单，再发首次唤醒。
    if (home.ok && !home.blocked) {
      // 并行启动时压缩器可能还在登记工具。只共享它已有的限时等待，
      // 没装或停用时没有监听者，照常启动。
      await ctx.bail?.('trillion-context/tools-ready')
      if (stopped) return
      recheckToolRestrict(home.sessionId)
      // 屋子是空的（上一次开了但从没说过话）时，侧栏不会显示它——见 sessionVisible。
      // 启动时就叫一声，免得用户重启后以为"人不见了"。
      try {
        const woke = await wakeIfBlank(ctx, /** @type {any} */ ({ sessionId: home.sessionId, root, log: plog, freshOnly: !home.reused }))
        if (woke.woke) logger.info('[dsh-fish] 屋子是空的，已经叫了她一声')
      } catch (err) {
        logger.warn(`[dsh-fish] 启动唤醒失败：${String(/** @type {any} */ (err)?.message ?? err).slice(0, 120)}`)
      }
    }
    if (stopped) return

    // 观测台路由
    const obs = registerObserve(ctx, { root, version: VERSION, tenancy, install, compat, memoryOwner })
    if (obs?.dispose) disposers.push(() => obs.dispose())

    // 动手回合的闸与记账（2026-11-14，用户 m01237）：只在主动回合里生效，
    // 他自己找她、定时叫醒都不经过；拿不到会话时一律放行。
    const doingOff = registerDoingHooks(ctx, /** @type {any} */ ({ root, log: (/** @type {any[]} */ ...a) => logger.info(...a) }))
    if (doingOff) disposers.push(doingOff)

    // 生物钟：把屋子信息一起传下去。她每晚醒来说话要落进**同一个**会话，
    // 不是每晚新开一个藏起来的会话（用户定案：打开侧栏就该看见她）。
    //
    // 2026-11-03（用户 m01596）：sessionId 在这里只是**退路**，不是缓存。
    // scheduler 每次开口前都会自己现取 talkSessionId()（跟着 40 轮轮换走）；
    // 只有屋子读不到时才用这一份启动时的快照。
    scheduler = startScheduler(ctx, {
      root,
      herDir,
      wsId: home.wsId,
      sessionId: home.sessionId,
      log: (...a) => logger.info(...a),
      // 2026-11-20（用户 m02056）：调度器以前只有一条 info 车道，tick/wake/proactive
      // 这些真失败也写成 info，`grep warn` 一条抓不到。现在给它两条真车道。
      logWarn: (...a) => logger.warn(...a),
      logError: (...a) => logger.error(...a),
    })

    // 2026-11-20（用户 m02056）：这行每次启动都一模一样（真机 282 行），降 debug。
    // 想看回来：设 DSH_FISH_LOG_DEBUG=1 再启动。
    logger.debug(
      `[dsh-fish] 启动 · 第 ${model.day} 天 · 阶段 ${model.stage}(${model.stageName}) · 判断 ${model.beliefCount} 条 · 根 ${root}`,
    )
  }

  // 宿主可能不 await apply，所以自己兜住异常：启动失败不能带走整个插件树
  const booted = boot().catch((err) => {
    logger.error('[dsh-fish] 启动失败', err?.stack ?? err)
    console.error('[dsh-fish] 启动失败', err)
  })

  // 卡片被别的插件接走之后（dsh-fish/card），人的回答从这里回来（lib/cardanswer.js）。
  // 同步挂上：宿主重启后 IM 插件可能先连上、先收到人的回答，这时启动还没走完。等它走完才知道这个家是不是自己的。
  // 没认领到就不写，和那些工具同一条理由：被占着，或者启动没走到认领那一步（默认值 ok 是真的，不能信）。
  const offAnswer = ctx.on?.('dsh-fish/answer', async (answer) => {
    await booted
    if (stopped) return { ok: false, why: '插件已停用，这次没写。' }
    if (tenancy.tenant?.ok === false || !tenancy.tenant?.instanceId) {
      return { ok: false, why: tenancy.tenant?.why || '启动没走完，不知道这个家是不是自己的，这次没写。' }
    }
    return answerCard(root, answer)
  })
  disposers.push(disposerOf(offAnswer))

  try {
    const offHeard = registerHeardBus(ctx, {
      root,
      tenant: () => tenancy.tenant,
      requireClaimed: true,
      waitBoot: () => booted,
      deliveryTimeoutMs:
        baseConfig._testDeliveryTimeoutMs ?? baseConfig.deliveryTimeoutMs,
      log: (...a) => logger.warn(...a),
    })
    if (typeof offHeard === 'function') disposers.push(offHeard)
  } catch (err) {
    logger.warn('[dsh-fish] heard 总线入口没挂上', err?.message ?? err)
  }

  function shutdown() {
    if (stopped) return
    stopped = true
    try { clearInterval(heartbeat) } catch { /* ignore */ }
    // 返回给 cordis：它等完 effect 才重新 apply，下一次认领一定在放开之后
    const released = Promise.resolve(claiming)
      .then(async (claim) => {
        await beating
        return claim?.ok && claim.instanceId ? releaseRoot(root, claim.instanceId) : false
      })
      .catch((err) => {
        logger.warn('[dsh-fish] 卸载时释放占用失败', err?.message ?? err)
      })
    try { scheduler?.dispose?.() } catch { /* ignore */ }
    try { clearWakeSection() } catch { /* ignore */ }
    const pending = []
    for (const d of disposers) {
      try {
        const r = d()
        if (r && typeof r.then === 'function') {
          pending.push(Promise.resolve(r).catch((err) => {
            logger.warn('[dsh-fish] 卸载清理失败', err?.message ?? err)
          }))
        }
      } catch (err) {
        logger.warn('[dsh-fish] 卸载清理失败', err?.message ?? err)
      }
    }
    // 卸载后这个进程里她已经没有手边这些工具了；不清账，下一次收窄/设置页
    // 还会按旧名单算，关掉插件也像还在。放在 disposers 循环之后是为了让
    // 逐项 dispose 先跑完（它们可能自己 forget 某个名字）。
    try { forgetRegisteredTools() } catch { /* ignore */ }
    // 临走前抢刷一次兜底备份（用户 m00597）：谁也不知道哪次启动是最后一次，
    // 关机前这一下是最后的机会。跟 released 一起 race，且自带 2 秒上限——
    // 磁盘卡住时不能把卸载也挂住，依赖这个插件的服务还在等它。
    const flushed = Promise.resolve()
      .then(() => scheduler?.flushBackup?.())
      .catch((err) => {
        logger.warn('[dsh-fish] 卸载前刷新备份失败', err?.message ?? err)
      })
    // 磁盘卡住时别把卸载也挂住，依赖这个插件的服务要等它。用不 ref 的定时器，它不该拖住进程
    return Promise.race([Promise.all([released, flushed, ...pending]), sleep(2000, undefined, { ref: false })])
  }

  // 旧版 Cordis 用 new 调用 apply，不会收集它返回的清理函数，仍需 ctx.effect。
  if (typeof ctx.effect === 'function') ctx.effect(() => shutdown, 'dsh-fish.shutdown')
  else ctx.on?.('dispose', shutdown)

  // 新版 Cordis 要求返回合法的 effect。直接调用方仍可用 .dispose()，shutdown 只执行一次。
  return Object.assign(shutdown, { dispose: shutdown })
}

/**
 * 「这句话是不是从她自己的会话里说出来的」。
 *
 * 2026-12-07（用户 m02723）：别的用户的机器上，别的工作区的助手也看得见 `ask_owner`
 * （工具是全局注册的，1.2.0 那版还没按会话遮），它一问就写进她的 events.jsonl，
 * 「她的请求」里就混进别人的卡，还占掉她一天一次、一周三次的额度。遮罩只对装好之后
 * 新建的会话生效，还有子代理本来就遮不到，所以只该她用的工具在执行时再认一次人。
 *
 * 认法跟 `lib/restrict.js` 与 `lib/identity.js` 一套：台账里的会话 id → 显式认领过的
 * 桥会话 → 她家 / 桥目录里的 cwd → 出门与请神那两条（outings.json / possessions.json，
 * 先对 id，台账还没绑 id 时再对目录）。**认不出是谁的时候不拦**：老宿主、没 cwd 的
 * 假 ctx 都不该把她自己的卡拦掉；真拦住别人这件事，遮罩与这里一道做。
 */
function herCallerFor(root) {
  const herDir = paths(root).herDir
  const same = (a, b) => Boolean(a && b) && (a === b || a.replace(/^session-/, '') === b.replace(/^session-/, ''))
  return (sessionId, agent) => {
    const sid = String(sessionId ?? '')
    if (!sid) return false
    try {
      if (isHerSessionId(sid, herDir)) return true
      if (wasClaimed(sid)) return true
      const cwd = String(agent?.session?.header?.cwd ?? '')
      // 她自己屋里建的会话（手动开窗口也是这条）与桥建会话的目录。
      if (cwd && (inHerHome(cwd, herDir) || inBridgeDir(cwd))) return true
      // 出门 / 请神：人在别的工作区，会话 id 或 cwd 记在台账上。
      const outing = activeOutingSync(root)
      if (outing) {
        if (same(sid, String(outing.sessionId ?? ''))) return true
        if (underDir(cwd, String(outing.cwd ?? ''))) return true
      }
      if (same(sid, String(activePossessionSync(root)?.sessionId ?? ''))) return true
    } catch {
      // 判不出来就别拦：宁可漏一次，也不把她自己那张卡挡回去。
      return true
    }
    return false
  }
}
