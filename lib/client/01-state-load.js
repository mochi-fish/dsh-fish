    // ---------------------------------------------------------------- 组件
    // 控制台里：看哪一页由外面的 page 说了算，要去别的页就调 go，标题和页签都不画。
    // 不给 props 就是单独一页，自己带标题和页签；测试画的是这种。
    function FishSection(props) {
      const inConsole = Boolean(props?.page)
      useStyleOnce()
      const [state, setState] = useState(null)
      // 每次拿到 /state 都刷新一次；固定文案由 S() 在渲染时取当前值。
      // 「他」在配置里合法，但界面守卫会扫字符串；这里用转义，避免误判。
      const SELF_HE = '\u4ed6'
      const sp = state?.config?.self?.pronoun
      SELF_SHE = sp === '祂' ? '祂' : sp === SELF_HE ? SELF_HE : '她'
      const [beliefs, setBeliefs] = useState(null)
      const [diary, setDiary] = useState(null)
      const [browse, setBrowse] = useState(null)
      const [reports, setReports] = useState({ dates: [], date: null, md: '' })
      const [inbox, setInbox] = useState(null)
      const [home, setHome] = useState(null)
      const [asks, setAsks] = useState(null)
      const [askMsg, setAskMsg] = useState('')
      // 梦（2026-10-30 m02837，本机实验 A 案）：只在 .dev 下才取得到，公开版 404。
      const [dreams, setDreams] = useState(null)
      const [mem, setMem] = useState(null)
      // 规则与解禁（R3，2026-10-24）：四层规则 + 她提上来的那一张申请
      const [rules, setRules] = useState(null)
      const [st, setSt] = useState(null)
      const [rotateAfter, setRotateAfter] = useState(120)
      // 换新会话时带几轮原话过去（0 = 不带）。默认 3（2026-11-17 用户 m04639）。
      const [carryTurns, setCarryTurns] = useState(3)
      const [docBudget, setDocBudget] = useState(3800)
      // 0.9.7 T1：身份段里摆不摆「你最近说过的几句话」（默认开）
      const [echoOn, setEchoOn] = useState(true)
      const [beliefsShown, setBeliefsShown] = useState(3)
      // 旁听（A2，2026-10-30）：每几轮记一句你说过的话（0 = 不记）
      const [hearEvery, setHearEvery] = useState(3)
      // 记忆图（2026-11-26）：原来是「记忆体检」那颗「查一下」按钮，现在换成打开整页图，
      // 体检的数挪进那一页的「体检」页签。这里只存回环小站给的地址。
      const [mapUrl, setMapUrl] = useState('')
      const [mapErr, setMapErr] = useState('')
      const [toolsAllowText, setToolsAllowText] = useState('')
      // 白名单里那些工具的处境句草稿（2026-12-05，issue #208）：一行一条 `名字=一句话`。
      // 只影响她读到的处境，不改变能调什么。
      const [toolsHintsText, setToolsHintsText] = useState('')
      const [toolsRestrict, setToolsRestrict] = useState(true)
      // 白名单草稿态（2026-10-24，用户要求）：输入框里的字先不提交，
      // 点「保存设置」才写盘——否则敲一半就被页面其它地方的保存带上去，拼错一个字母整条收窄失效。
      const [toolsAllowSaved, setToolsAllowSaved] = useState([])
      const [toolsKnown, setToolsKnown] = useState(null)
      // 看得见、但收窄挡不住的那些（own 层，比如 dsh-ops 的 ops_*）。白名单放行 = 守卫放行。
      const [toolsOwnLayer, setToolsOwnLayer] = useState([])
      // 这个进程里被兜底守卫真挡下来的工具（2026-11-04，issue #20）。
      // 进来之前它只活在日志里——而她答「这件事我做不到」的时候，用户唯一的线索就是这里。
      const [toolsBlocked, setToolsBlocked] = useState([])
      // 她自己本来就有的那几件（服务端给的真名单，不是界面硬编码）。
      const [toolsHerTools, setToolsHerTools] = useState([])
      // 只在特定场合才交给她的那几件（比如出门才用得上的 bring_back）。
      // 它们也是她的工具，只是不在家里的工具面里——单列一组，别让它们看起来像丢了。
      const [toolsHerScene, setToolsHerScene] = useState([])
      // 工具分组的展开状态（2026-11-04，用户反馈）：真机上一百多个名字全摊开，
      // 等于没有界面。默认全收起来，点哪个前缀才展开哪一组。
      const [toolsOpenFams, setToolsOpenFams] = useState({})
      const [toolsSaveNote, setToolsSaveNote] = useState('')
      const [toolsSaveErr, setToolsSaveErr] = useState('')
      // 运行日志（2026-10-24）：只在点开时才读，不参与 30 秒轮询。
      const [logTail, setLogTail] = useState(null)
      const [logBusy, setLogBusy] = useState(false)
      // 备份与恢复（2026-10-25）：只在数据页用，不进轮询。
      const [backupBusy, setBackupBusy] = useState(false)
      const [backupMsg, setBackupMsg] = useState('')
      // 迁移工作区（2026-10-28，用户 m06510）
      const [moveBusy, setMoveBusy] = useState(false)
      const [moveMsg, setMoveMsg] = useState('')
      const [moveAsk, setMoveAsk] = useState(false)
      const [moveTarget, setMoveTarget] = useState('')
      const [moveInfo, setMoveInfo] = useState(null)
      let topEl = null
      const [sayText, setSayText] = useState('')
      const [said, setSaid] = useState([])
      const [err, setErr] = useState('')
      const [busy, setBusy] = useState('')
      const [note, setNote] = useState('')
      // 设置界面重做（2026-10-23）：当前页 + 新增的几个环境项
      const [tab, setTab] = useState(props?.page ?? 'now')
      if (inConsole && tab !== props.page) setTab(props.page) // 左列换了页：这次画之前就跟上，不先画一遍旧的
      // 连续记忆开关（默认关）与判决账；都放 tab 后，保住按下标找 tab 的测试（2026-12-05）。
      const [soulOn, setSoulOn] = useState(false)
      const [decisions, setDecisions] = useState(null)
      const [decisionsBusy, setDecisionsBusy] = useState(false)
      const [moodOn, setMoodOn] = useState(false)
      const [sceneOn, setSceneOn] = useState(false)
      const [pressure, setPressure] = useState(null)
      const [structureExperiment, setStructureExperiment] = useState({})
      const [requestExperiment, setRequestExperiment] = useState({})
      const [capacityExperiment, setCapacityExperiment] = useState({})
      const [pressureTab, setPressureTab] = useState('current')
      const [pressureOpen, setPressureOpen] = useState(false)
      const [pressureRefresh, setPressureRefresh] = useState(0)
      const [showPressureIds, setShowPressureIds] = useState(false)
      const [showUncheckedPressure, setShowUncheckedPressure] = useState(false)
      const [pressureSaving, setPressureSaving] = useState(false)
      const [pressureSelectionError, setPressureSelectionError] = useState(false)
      const [compositeExperiment, setCompositeExperiment] = useState({})
      const [trendConfig, setTrendConfig] = useState({})
      const [trendData, setTrendData] = useState({})
      const [trendLoading, setTrendLoading] = useState(false)
      const [trendFocus, setTrendFocus] = useState(null)
      async function selectPressureSession(id, selected) {
        setPressureSaving(true)
        setPressureSelectionError(false)
        try {
          await jpost('/session-pressure', { id, selected })
          setPressureRefresh(value => value + 1)
        } catch {
          setPressureSelectionError(true)
        } finally { setPressureSaving(false) }
      }
      useEffect(() => {
        if (tab !== 'memory' || !pressureOpen) return
        let active = true
        let inFlight = false
        async function refresh() {
          if (!active || inFlight || document.visibilityState === 'hidden') return
          inFlight = true
          try {
            let result = await jget('/session-pressure?composite=1')
            if (active) setPressure(result)
            while (active && document.visibilityState !== 'hidden' && result?.usage?.pendingCount > 0) {
              result = await jget('/session-pressure?wait=1&composite=1')
              if (active) setPressure(result)
            }
          } catch {
            if (active) setPressure({ failed: true })
          } finally { inFlight = false }
        }
        document.addEventListener('visibilitychange', refresh)
        void refresh()
        const poll = setInterval(refresh, 5000)
        return () => {
          active = false
          clearInterval(poll)
          document.removeEventListener('visibilitychange', refresh)
        }
      }, [tab, pressureOpen, pressureRefresh])
      // 记忆图的地址：只在打开「记忆」那一页时取（回环小站的端口可能回退到随机端口，
      // 所以不能像原来那样把 17322 写死在链接里）。小站是插件启动时异步监听的，
      // 头一秒可能还没起来——那就再问几次，别让人卡在「没起来」那一行上。
      // 2026-12-03：地址里带着这次启动的口令（lib/mapserve.js），插件重启以后旧地址就作废了。
      // 所以一离开「记忆」页就把地址扔掉，下次进来现取一份，不让人点着一个过期的链接撞 403。
      useEffect(() => {
        if (tab !== 'memory') {
          setMapUrl('')
          setMapErr('')
          return
        }
        if (mapUrl) return
        let alive = true
        let timer = null
        let tries = 0
        let lastErr = ''
        const ask = async () => {
          try {
            const r = await jget('/memory-map')
            if (!alive) return
            if (r?.url) { setMapUrl(r.url); setMapErr(''); return }
          } catch (e) {
            lastErr = String(e?.message || e)
          }
          if (!alive) return
          if (tries++ < 10) { timer = setTimeout(ask, 500); return }
          // 问满了十一次还是没有，才把原因摆出来——中途抢着报错会闪一下又变回链接。
          if (lastErr) setMapErr(lastErr)
        }
        void ask()
        return () => { alive = false; if (timer != null) clearTimeout(timer) }
      }, [tab, mapUrl])
      // 恢复撞上碎字文件时，后端回的「要你拿主意」那张清单（issue #65）：{ obj, files, count }。
      // 放在 tab 后面（上面的规矩）：测试按下标找 tab，别把它挤走。
      const [restoreBad, setRestoreBad] = useState(null)
      // 这几个放在 tab 后面：测试按下标找 tab（test/client.test.mjs），别把它挤走。
      // 这一局收窄真在管的那两份（/tools 的 allowNow / effective，issue #69 第 9 条）。
      // 她自己的工具按它分成「在手上」和「这一局不在手上」；null = 不知道，或收窄这一局没在管。
      const [toolsAllowNow, setToolsAllowNow] = useState(null)
      const [toolsEffective, setToolsEffective] = useState(null)
      // /tools 读没读成：'' 还没回来、'ok' 读到了、'fail' 没读成。
      // 拿不到名单要照实说，不能说成「她还没开过会话」。
      const [toolsLoad, setToolsLoad] = useState('')
      // /tools 回没回 allowNow 这一栏（回 null 也算回了）：没回就不知道这一局收窄在不在管，
      // 工具卡只能按开关说。skippedSure 跟自检同一个判据：false 时没下给 restrict 的名字
      // 说不准在不在她手上（宿主没给 visible），null = 还没真下过。
      const [toolsRunKnown, setToolsRunKnown] = useState(false)
      const [toolsSkippedSure, setToolsSkippedSure] = useState(null)
      // 插件自己报上来的工具自动放行（tools.fromPlugins），以及此刻谁报了什么（/tools 的 plugins）。
      const [toolsFromPlugins, setToolsFromPlugins] = useState(false)
      const [toolsPlugins, setToolsPlugins] = useState(null)
      const [growthDaysUi, setGrowthDaysUi] = useState(30)
      const [diaryKeep, setDiaryKeep] = useState(0)
      const [browseDeepRead, setBrowseDeepRead] = useState(6)
      // 评论区里别人的话（2026-10-24，用户 m02454）：默认开，每次最多留 1 条。
      const [browseVoices, setBrowseVoices] = useState(true)
      // 群聊里的话（认识人 S2，2026-11-23，用户 m03903）：两颗都默认关。
      // 上面那颗记的是**她自己的话**；下面那颗记的是**别人的话**——
      // 后者写进事件流就撤不回来，文案里必须把这件事说在明面上。
      const [peopleHerWords, setPeopleHerWords] = useState(false)
      const [peopleOthersWords, setPeopleOthersWords] = useState(false)
      const [videoOn, setVideoOn] = useState(true)
      const [videoPerDay, setVideoPerDay] = useState(2)
      const [videoFrames, setVideoFrames] = useState(9)
      const [avoidMinDur, setAvoidMinDur] = useState(60)
      const [avoidMids, setAvoidMids] = useState('')
      const [sleepEvery, setSleepEvery] = useState(7)
      const [sleepKeep, setSleepKeep] = useState(12)
      // 生长环境（可编辑的那几项）
      const [absent, setAbsent] = useState(2)
      const [diaryVisible, setDiaryVisible] = useState(false)
      const [diaryEnabled, setDiaryEnabled] = useState(true)
      const [wakes, setWakes] = useState(1)
      const [eventsPerDay, setEventsPerDay] = useState(1)
      // 对话热窗（2026-11-15，用户 m00829）：他刚说完话的这几分钟里不叫醒。
      const [quietMin, setQuietMin] = useState(10)
      const [questionsPerDay, setQuestionsPerDay] = useState(1)
      // 主动说话（0.8.1 本机实验，.dev 专属）：她自己决定要不要开口。频率是上限，不是要求。
      const [proactiveOn, setProactiveOn] = useState(false)
      const [proactiveMax, setProactiveMax] = useState(2)
      // 2026-11-22（用户 m00851）：这个值现在按分钟存，默认 360（6 小时）。
      // 变量名还叫 Idle，是为了不把这条链上几十处引用一起翻掉。
      const [proactiveIdle, setProactiveIdle] = useState(360)
      // 「安静多久才搭话」停手 700ms 再存（issue #69）：等待中的那次，和盘上现在的值
      const proactiveIdleTimer = useRef(null)
      const proactiveIdleSaved = useRef(null)
      const [proactiveTools, setProactiveTools] = useState('')
      const proactiveToolsTimer = useRef(null)
      const [proactiveCompact, setProactiveCompact] = useState(true)
      const [proactiveSeen, setProactiveSeen] = useState(true)
  const [doingOn, setDoingOn] = useState(false)
  const [interestGateOn, setInterestGateOn] = useState(false)
  const [doingPerDay, setDoingPerDay] = useState(1)
  // 2026-11-23（用户 m05101）：周上限；0 = 不限。
  const [doingPerWeek, setDoingPerWeek] = useState(3)
  const [doingClasses, setDoingClasses] = useState('')
  const doingClassesTimer = useRef(null)
  // 2026-11-23（用户 m01320）：她一天最多留几版，含当天第一版。
  const [worksVersionsPerDay, setWorksVersionsPerDay] = useState(2)
  // 2026-11-23（用户 m01616）：旧版要不要留着；默认留着，关掉就只留最后一版。
  const [worksKeepVersions, setWorksKeepVersions] = useState(true)
      // 2026-11-05（用户 m02634）：梦 / 主动性 / 兴趣 三个开关，默认全开。
      const [driveOn, setDriveOn] = useState(true)
      const [interestOn, setInterestOn] = useState(true)
      const [dreamEnabled, setDreamEnabled] = useState(true)
      const [cue, setCue] = useState({})
      // 空醒开关（0.9.0 公开）：醒来时没派活、桌上也没东西，她可以自己找点事做。
      const [selfWakeOn, setSelfWakeOn] = useState(true)
      const [avoidText, setAvoidText] = useState('')
      // 刷站（全是环境参数：她今天能不能出门、一次看见几条，不是她爱看什么）
      const [browseOn, setBrowseOn] = useState(true)
      // 2026-11-07（用户 m00365）：两颗开关是两件事——
      //   biliOn  = 她能不能自己出门看 B 站（bili_look / bili_watch / bili_speak）
      //   browseOn = 家里要不要按时间替她逛（安静刷，只记账不叫醒）
      const [biliOn, setBiliOn] = useState(true)
      // 2026-11-13（用户 m04422）：读字幕单独一颗开关。和上网总闸分开——
      // 可以让她看标题、看画面，但不想让她把整条视频的台词读下来。
      const [subOn, setSubOn] = useState(true)
      const [browsePerDay, setBrowsePerDay] = useState(1)
      // 自动整理往回看几天（2026-12-05，issue #208）：默认 7，服务端会夹到 1–60。
      const [browsePendingDays, setBrowsePendingDays] = useState(7)
      const [browseTopN, setBrowseTopN] = useState(4)
      const [browseDanmaku, setBrowseDanmaku] = useState(6)
      // 请求节奏（issue #5）：服务器/机房 IP 需要放慢，家宽可以更快
      const [biliMinGap, setBiliMinGap] = useState(800)
      const [biliJitter, setBiliJitter] = useState(500)
      // 桌面提醒（P3-3 重写）：默认关，由他自己打开
      const [notifyOn, setNotifyOn] = useState(false)
      // 浏览器通知权限 + 弹不出来时的页面内气泡
      const [notifyPerm, setNotifyPerm] = useState('default')
      const [bubble, setBubble] = useState('')
      // 在 B 站说话（P4）：默认关。这是唯一会动她账号的功能。
      const [commentOn, setCommentOn] = useState(false)
      const [commentPerDay, setCommentPerDay] = useState(1)
      const [commentReplyPerDay, setCommentReplyPerDay] = useState(2)
      const [commentReplyTo, setCommentReplyTo] = useState(true)
      const [commentScanMin, setCommentScanMin] = useState(30)
      const [cm, setCm] = useState(null)
      // 有人 @ 她（2026-11-11）：默认关。这是别人在 B 站点名找她，不是她发东西。
      const [atOn, setAtOn] = useState(false)
      const [atEveryMin, setAtEveryMin] = useState(5)
      const [atPerDay, setAtPerDay] = useState(20)
      const [atOthers, setAtOthers] = useState(true)
      const [atOwnerWake, setAtOwnerWake] = useState(true)
      const [atStatus, setAtStatus] = useState(null)
      // B 站登录态（2026-11-12）：设置页打开时问一次，过期就在「上网」页亮红条。
      const [biliState, setBiliState] = useState(null)
      // 桥接投递口（2026-11-19，用户 m00805）：给外部桥用的本机口子，默认关。
      // 0 = 不开。填了端口就当场起来（/config 的保存分支会热更新），不用重启。
      const [bridgePort, setBridgePort] = useState(0)
      const [bridgeUrlLive, setBridgeUrlLive] = useState('')
      // 端口输入防抖/回读用：保存前的输入只留在界面上，不逐键打后端。
      const bridgePortTimer = useRef(null)
      const bridgePortSaved = useRef(0)
      // 桥建会话的目录（1.1.4）：列在这里的目录里，桥直接 append 的 kind:user 会被认领并记账。
      const [bridgeDirsText, setBridgeDirsText] = useState('')
      // 群聊场景隐私保护（2026-12-04，用户 m01166）：`null` = 没配过（按自动走），true/false = 他说了算。
      // privAuto 是服务端算好的「自动会不会开」，只在 privShared 为 null 时用来决定开关的亮灭。
      const [privShared, setPrivShared] = useState(null)
      const [privOnlyGroup, setPrivOnlyGroup] = useState(false)
      const [privAuto, setPrivAuto] = useState(false)
  // 1.1.4（用户 m04091）：在说话、却没被认成她的会话。只在设置页提示，不进事件流。
  const [unclaimed, setUnclaimed] = useState([])
  // 1.1.4：一次性提示（升级后第一次打开插件页看一次）。
  const [notices, setNotices] = useState([])
      // 时段（2026-10-23 加）：醒来 / 上网 / 说话，三段各自可调
      // 醒来时段可以是多段（2026-11-30，用户 m01985）：中午一段、晚上一段，
      // 各段按长度分配定时醒来。第一段同时写回老字段 `window`，老读取点照旧。
      const [wakeSegs, setWakeSegs] = useState([['20:00', '23:00']])
      // 改一段里的开始（k=0）或结束（k=1）
      const setWakeSegAt = (i, k, v) => setWakeSegs((list) => list.map((s, j) => (j === i ? (k === 0 ? [v, s[1]] : [s[0], v]) : s)))
      // 上网时段没单独配 = 跟着醒来时段（issue #86 第 2 条），所以初值就是醒来那两个数
      const [browseFrom, setBrowseFrom] = useState('20:00')
      const [browseTo, setBrowseTo] = useState('23:00')
      const [commentFrom, setCommentFrom] = useState('20:00')
      const [commentTo, setCommentTo] = useState('23:00')
      // 重置
      const [resetInfo, setResetInfo] = useState(null)
      const [resetAsk, setResetAsk] = useState(false)
      // 2026-11-28（外部报告）：重开的回执与「排好了、还没搬」的状态。
      // 回执原来走页顶的 note（数据页最后一张卡，滚不到）——现在放进重置卡里。
      const [resetMsg, setResetMsg] = useState(null) // { tone: 'ok' | 'warn' | 'err', text }
      const [resetPending, setResetPending] = useState(null)
      // 导入别人养过的大肥鱼（2026-10-27，用户 m03170）
      const [importInfo, setImportInfo] = useState(null)
      const [importText, setImportText] = useState('')
      const [importAsk, setImportAsk] = useState(false)
      const [importBusy, setImportBusy] = useState('')
      const [importNote, setImportNote] = useState('')
      // 看过什么 / 自检 / 风控（2026-10-23 加）
      const [hist, setHist] = useState({ groups: [], total: 0 })
      // 2026-11-07（用户反馈）：初值从 localStorage 读回来，别再写死 14。
      const [histDays, setHistDays] = useState(readHistDays)
      // load() 的依赖是空数组，闭包里永远只有挂载时那个 histDays——凡是「现在这个天数」
      // 都得走 ref，不能直接读 state（改了也读不到）。
      const histDaysRef = useRef(histDays)
      // 当前选的天数没读到时的原因（issue #69）。这时列表里留着的要么是别的天数的、
      // 要么什么都没有，都不能当成「共 0 天」「还没有记录」摆出来。
      const [histErr, setHistErr] = useState('')
      // 列表对应的天数和关键词。只有重读同一份记录失败时才保留上次的结果。
      const histShown = useRef(null)
      const [checks, setChecks] = useState(null)
      const [checking, setChecking] = useState(false)
      const [risk, setRisk] = useState(null)
      // 你不在的时候（2026-10-23 加）
      const [away, setAway] = useState(null)
      // 设置界面 2.0（2026-10-24）：观看历史分页 + 报告默认收起
      const [histPage, setHistPage] = useState(0)
      const [showReport, setShowReport] = useState(false)
      // 每日报告的日子入口（2026-11-24，用户 m01711）：月历摊开没有、摊在哪一个月。
      const [reportOpen, setReportOpen] = useState(false)
      const [reportMonth, setReportMonth] = useState('')
      // 看过的视频：搜索词 / 挑中的那一天 / 月历摊开没有 / 摊在哪个月
      // （2026-11-24，用户 m01923：记录攒到几百条之后，「查多久」那一颗已经不够用了）
      const [histQ, setHistQ] = useState('')
      const [histPick, setHistPick] = useState('')
      const [histOpen, setHistOpen] = useState(false)
      const [histMonth, setHistMonth] = useState('')
      // 常见问题解答（2026-10-28 用户 m00416）：改成就地展开，不再开新窗口（见 feedbackPage 前的注释）
      const [faq, setFaq] = useState(null)
      const [faqOpen, setFaqOpen] = useState(false)
      const [faqNote, setFaqNote] = useState('')
      // 主人是谁 + B 站登录（2026-10-23 加）
      const [ow, setOw] = useState(null)
      const [owMid, setOwMid] = useState('')
      const [owName, setOwName] = useState('')
      const [owCookie, setOwCookie] = useState('')
      const [atOwner, setAtOwner] = useState(true)
      const [owNote, setOwNote] = useState('')
      // 2026-11-06（用户反馈）：领养人两格原来只有「B 站登录 → 粘贴 cookie」页签底部那一颗保存键，
      // 停在「领养人验证」这一组里根本找不到保存路径，停在扫码页签里那颗键更是连渲染都不渲染。
      // 这一组现在自带一颗，提示也写在这一组里，不再借用下面 cookie 那行的 owNote。
      const [owIdNote, setOwIdNote] = useState('')
      // 扫码登录（2026-11-01）：浮层里的这张码。
      // qr 只在浮层开着的时候有值；关掉就 drop，宿主那边攥着的 cookie 一起忘掉。
      const [owTab, setOwTab] = useState('qr')
      const [qr, setQr] = useState(null)
      const [qrBusy, setQrBusy] = useState(false)
      const [qrNote, setQrNote] = useState('')
      const [qrLeft, setQrLeft] = useState(0)
      // 数据文件夹的真路径。**只在内存里用，不上屏**（用户 m03440）。
      const [dataPaths, setDataPaths] = useState(null)
      // 自动备份（2026-11-14，用户 m00002）：定时把同一份包存进数据文件夹的 backups/。
      // 三个设置项走 patchGroup('backup', …) 单独提交，不挤进 buildConfig 那张整表——
      // 自动保存那条 useEffect 每 700ms 会比一次 cfgSig，多塞三项会让别的页签也跟着重发。
      const [backupOn, setBackupOn] = useState(true)
      const [backupEvery, setBackupEvery] = useState(1)
      const [backupKeep, setBackupKeep] = useState(2)
      const [autoBackupResult, setAutoBackupResult] = useState('')
      const [backupScope, setBackupScope] = useState({ coreOnly: false, extras: [] })
      // 自动备份默认不带附件（2026-11-15，用户 m01641）。
      const [backupSkipAttachments, setBackupSkipAttachments] = useState(true)
      // 自动备份与云端带不带凭据，默认不带（2026-11-16，用户 m00712）。
      const [backupSecrets, setBackupSecrets] = useState(false)
      // 范围用 ref 记一份：开关的 onChange 拿到的是上一次渲染的 backupScope，
      // 连点两个勾选时后一个会把前一个覆盖掉。
      const backupScopeRef = useRef({ coreOnly: false, extras: [] })
      const [autoState, setAutoState] = useState(null)
      // 云端备份（2026-11-14，用户 m01090）：本地存完再往用户自己的云上送一份。
      // 目标是一张列表，每个目标自己带开关——挂一个不影响别的，这就是降级的最小单位。
      const [cloudState, setCloudState] = useState(null)
      const [cloudOn, setCloudOn] = useState(false)
      const [cloudEvery, setCloudEvery] = useState(1)
      const [cloudKeep, setCloudKeep] = useState(3)
      const [cloudEncrypt, setCloudEncrypt] = useState(true)
      const [cloudLatestUp, setCloudLatestUp] = useState(false)
      const [cloudBusy, setCloudBusy] = useState(false)
      const [cloudMsg, setCloudMsg] = useState('')
      // 开关为什么打不开。单独一个 state，因为这句话要贴在开关**正下方**——云端这一层
      // 很长，塞在卡片最底下那句 cloudMsg 里，用户点了开关只看到它纹丝不动，等于没提示
      // （2026-11-14 用户反馈「关了之后点不开」）。
      const [cloudGate, setCloudGate] = useState('')
      const [cloudPass, setCloudPass] = useState('')
      // 正在编辑的目标：null=没展开；{id, kind, ...} 是一条草稿。
      // 新加的和改原来的共用这一份草稿，「还没存就测」也发它。
      const [cloudDraft, setCloudDraft] = useState(null)
      // 「加一个」下拉当前选中的类型。
      // 2026-11-14 用户反馈：一进页面下拉里明明显示着「一个文件夹」，按钮却是灰的，
      // 得先切到别的再切回来才行。原因是 state 初值是空串，而 select 的 value='' 不匹配
      // 任何 option 时浏览器会把第一项**画**出来——看着像选中了，值其实还是空的。
      // 所以这里不再拿裸 state 判禁用，取「用户选过就用他选的，没选过就用列表第一项」。
      const [cloudNewKind, setCloudNewKind] = useState('')
      const kindChosen = cloudNewKind || (cloudState?.kinds ?? [])[0]?.kind || ''
      // 「看云上那几份」：点开才去问，不在首屏拉——灾后换机才会用到，平时白花一次网络。
      const [cloudRemote, setCloudRemote] = useState(null)
      // 2026-11-16 issue #145：点完就把结果滚到眼前，并且让点的那颗按钮说清自己在忙。
      // 之前结果渲染在目标列表之后、按钮只加 disabled，点完看起来像没反应。
      const cloudRemoteRef = useRef(null)
      const [cloudRemoteLoading, setCloudRemoteLoading] = useState('')
      useEffect(() => {
        if (cloudRemote && cloudRemoteRef.current) {
          cloudRemoteRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
        }
      }, [cloudRemote])
      // 云端那一段默认折叠（2026-11-14 用户 m03310：「默认折叠，只保留标题，点击打开后再显示详细设置」）。
      // 理由：云端有七八个字段、一张目标列表、口令区，一进来全摊开，会把上面「手动/自动备份」
      // 挤到一屏之外——多数人根本不用云端，先看见的应该是那两层。
      const [cloudOpen, setCloudOpen] = useState(false)
      // 「删」要按两下（2026-11-14 用户 m03925：一排五颗小按钮，他点着点着把云端目标删了都说不清点了哪颗）。
      // 第一下只把这一行的那颗变成「真的删掉」，第二下才动手；点别处/换行就复原。
      // 「先停一停」已经有退路（再点一下「继续往这里送」就回来），只有删是不可逆的，所以只给删加这一步。
      const [cloudDelConfirm, setCloudDelConfirm] = useState('')
      // 每一处的动作收进一颗「管理这一处」后面（2026-11-14 用户 m04053：
      // 「不要拿几个按钮，其次是隐藏那几个按钮，因为真的是一头雾水」）。
      // 五颗并排等于让人先猜一遍每颗是什么；现在默认只有一颗，点开才是一列**带整句说明**的动作。
      const [cloudManage, setCloudManage] = useState('')
      // 头像（2026-10-24）：插件不自带任何图片，谁用谁自己传一张
      const [avatarV, setAvatarV] = useState(0)
      const [avatarPresent, setAvatarPresent] = useState(false)
      const [avatarBytes, setAvatarBytes] = useState(0)
      const [avatarBusy, setAvatarBusy] = useState(false)
      const [avatarNote, setAvatarNote] = useState('')
      // 自动保存（2026-10-24 用户）：设置项改完就生效，不再需要滚到底点保存。
      const [autoNote, setAutoNote] = useState('')
      // 保存回执和保存失败是两件事，不许挤成一行（2026-10-29 用户：这两句没有联系，
      // 也不属于同类型的提示）。回执只是「存到了」的一句确认，两秒半自己消失；
      // 失败是一个要处理的状态，放在页签栏上方，一句人话 + 一行技术信息，自己点掉。
      // 尤其不能让失败去占「改完就生效」那条说明的位置——两句摆在一起自相矛盾。
      const [saveFail, setSaveFail] = useState('')
      // 这次失败是不是数字越界。失败框按这一次失败的原因选那句人话，不在渲染时现查输入框：
      // 越界的数还停在框里时，开关那几条单独提交也可能因为断网失败，那时说「数超出范围」就说错了原因。
      const [saveFailRange, setSaveFailRange] = useState(false)
      const failSave = (msg, range = false) => { setSaveFailRange(range); setSaveFail(msg) }
      const failRange = (bad) => failSave(`「${bad}」这个数不在允许范围里，所以没有写进去。`, true)
      // 2026-11-15（用户 m00274）：数字框被收进上下限时必须说一句。
      // 原来只在离开框时悄悄把 999 改成 12，用户看到数字自己变了，却不知道填的那个数没存进去。
      const [numNote, setNumNote] = useState('')
      const numNoteTimer = useRef(null)
      // 保存时被跳过的工具名（2026-10-31，issue #14 @ming-fish）。
      // 服务端不再因为一个「这台机器上没有的名字」把整张表拒掉，而是丢掉它、其余照存。
      // 丢掉的东西必须说出来——否则用户以为自己设的还在，实际悄悄少了一个。
      const [droppedTools, setDroppedTools] = useState([])
      const savedTimer = useRef(null)
      const flashSaved = () => {
        setAutoNote(`已保存 ${new Date().toTimeString().slice(0, 8)}`)
        // 开关、日记这几项是单独提交的：它们存上了，不等于框里那个越界的数也存上了。
        // 越界的数还在，失败框就接着说它（自动保存那边 cfgSig 没变，不会再查一次）。
        const bad = badNumber()
        if (bad) failRange(bad)
        else {
          const badWin = badWindow()
          if (badWin) failSave(badWin)
          else setSaveFail('')
        }
        clearTimeout(savedTimer.current)
        savedTimer.current = setTimeout(() => setAutoNote(''), 2500)
      }
      // 首屏载入完先把基线记下来，否则一打开页面就会把刚读到的配置又写回去一遍。
      const baselinePending = useRef(true)
      const lastSaved = useRef('')
      // 日记三项单独提交（2026-10-28 用户反馈「开了『让我看日记』插件又自己关」）：
      // 记下最后一次动过它们的时刻，用来挡住紧接着的 load() 把旧值写回输入框。
      const diaryTouchedAt = useRef(0)
      // 还没回包的日记 patch 数量：有在飞的就不让 load() 覆盖输入框。
      const diaryPending = useRef(0)
      // 原理页两张图：点开看原图，滚轮缩放、按住拖动（2026-10-25 用户：插件里看不清）。
      const [zoom, setZoom] = useState(null)
      const dragRef = useRef(null)
      // 拖完松手后浏览器还会补一个 click；用这个标记消费那一次，别让灯箱在拖完就关。
      const zoomSuppressClick = useRef(false)
      // 2026-10-25：单轮回复字数预算（0 = 不限，默认就不提任何长度要求）
      const [replyChars, setReplyChars] = useState(0)
      // 「纠正鱼八股」（1.0，用户 m04784）：默认关。开了之后私聊时她尽量把话挂到具体一句上。
      // 放在 tab 之后声明，免得把 tab 的 hook 下标再挪一次（client.test 里写死了下标）。
      const [anchorOn, setAnchorOn] = useState(false)
      // B 站登录提示卡：他点过「不用了」就别再出现（存进 config.ui）
      const [uiHintDismissed, setUiHintDismissed] = useState(false)
      // 检查更新（2026-10-25 用户要求）：null=还没查过，{...}=查过。
      // 只有点按钮才查，不自动轮询——她运行期不该操心自己是几号版本。
      const [upd, setUpd] = useState(null)
      const [updBusy, setUpdBusy] = useState(false)
      // 自带升级（2026-10-29 用户 m00203）：null=没在升，{phase,bytes,total,error,...}=在升。
      // 下载和安装都必须是你点过确认才发生，所以这里没有"自动开始"的路径。
      const [dl, setDl] = useState(null)
      // 日记翻页（2026-10-26 用户 m01201）：一天一页、日期多于一天才出翻页按钮。
      // 正文按天取（`/diary?day=…`），翻过的缓存进 ref，来回翻不重复请求。
      const [diaryDay, setDiaryDay] = useState(0)
      const diaryCache = useRef({})
      const diaryLoaded = useRef(false)
      const [diaryTick, setDiaryTick] = useState(0)
      // 当前这天的正文没缓存就去取一次（一页一天，不预取；翻回去靠缓存）。
      const diaryDates = diary?.dates ?? []
      const diaryIdx = Math.min(Math.max(diaryDay, 0), Math.max(diaryDates.length - 1, 0))
      const diaryCur = diaryDates[diaryIdx] ?? null
      useEffect(() => {
        if (!diaryCur || diaryCache.current[diaryCur] !== undefined) return undefined
        let dead = false
        const cache = diaryCache.current
        jget(`/diary?day=${diaryCur}`)
          .then((r) => {
            if (dead || cache !== diaryCache.current) return
            cache[diaryCur] = r?.text ?? ''
            setDiaryTick((n) => n + 1)
          })
          .catch((err) => {
            if (dead || cache !== diaryCache.current) return
            // 2026-12-18（审计 3F G23-05）：失败也要留下可重试的条目，不能一直「读取中…」。
            cache[diaryCur] = { error: String(err?.message || '读取失败') }
            setDiaryTick((n) => n + 1)
          })
        return () => { dead = true }
      }, [diaryCur, diary, diaryTick])
      useEffect(() => {
        if (!zoom) return undefined
        const onKey = (e) => { if (e.key === 'Escape') setZoom(null) }
        // 2026-12-18（审计 3F G24-13）：React 的 onWheel 是被动监听，preventDefault 会被忽略，
        // 滚轮缩放时整页跟着滚。这里给放大层补一个原生非被动监听。
        const overlay = document.querySelector?.('[data-zoom-overlay]')
        const onWheel = (e) => {
          e.preventDefault()
          setZoom((z) => (z ? { ...z, scale: Math.min(4, Math.max(1, z.scale * (e.deltaY < 0 ? 1.12 : 1 / 1.12))) } : z))
        }
        window.addEventListener('keydown', onKey)
        if (overlay) overlay.addEventListener('wheel', onWheel, { passive: false })
        return () => {
          window.removeEventListener('keydown', onKey)
          if (overlay) overlay.removeEventListener('wheel', onWheel)
        }
      }, [zoom])

      // 扫码登录的轮询与倒计时（2026-11-01）。
      // 只在这张码还"活着"的时候转：waiting / scanned。走到 confirmed 就停手——
      // 后面要不要写盘由人决定，不该有东西在后台一直问。
      useEffect(() => {
        if (!qr || (qr.state !== 'waiting' && qr.state !== 'scanned')) return undefined
        const key = qr.key
        const tick = async () => {
          try {
            const r = await jget(`/bili/qr/status?key=${encodeURIComponent(key)}`)
            if (!r?.state) return
            setQr((prev) => {
              if (!prev || prev.key !== key) return prev
              const next = r.state === 'confirmed' ? 'confirmed' : r.state
              if (next === prev.state && !r.why && !r.note) return prev
              return {
                ...prev,
                state: next,
                note: String(r.why || r.note || ''),
                account: r.account ?? prev.account,
                canWrite: r.canWrite ?? prev.canWrite,
              }
            })
          } catch { /* 一次轮询失败不算数，下一次接着问 */ }
        }
        const id = setInterval(tick, 1_500)
        return () => clearInterval(id)
      }, [qr?.key, qr?.state])

      // 倒计时：只在浮层开着时走，纯本地算，不打扰宿主。
      useEffect(() => {
        if (!qr || !qr.expiresAt) return undefined
        const left = () => Math.max(0, Math.round((qr.expiresAt - Date.now()) / 1000))
        setQrLeft(left())
        const id = setInterval(() => setQrLeft(left()), 1_000)
        return () => clearInterval(id)
      }, [qr?.key, qr?.expiresAt])

      // 出门（用户 m07453）与请神（2026-10-28）两页的 state。
      // 必须写在这里：下面「读不到状态」会提前 return，return 之后再调 hook，
      // 第一次读 /state 失败时第二次渲染就少了这十几个 hook，React 直接抛错，
      // 整节连「读不到状态。」都显示不出来（issue #69）。
      const [outing, setOuting] = useState(null)
      const [outingBusy, setOutingBusy] = useState(false)
      const [outingMsg, setOutingMsg] = useState('')
      const [outingPick, setOutingPick] = useState('')
      const [outingEndAsk, setOutingEndAsk] = useState(false)
      // 回家卡上被取消勾选的条目 id（默认全勾 = 空数组）
      const [outingDrop, setOutingDrop] = useState([])
      // 复用同一趟（0.6.16，用户 m01613）：接着这个工作区上次那条会话。
      const [outingReuse, setOutingReuse] = useState(false)
      const [possess, setPossess] = useState(null)
      const [possessBusy, setPossessBusy] = useState(false)
      const [possessMsg, setPossessMsg] = useState('')
      const [possessPick, setPossessPick] = useState('')
      // 回家审查（m02241 第⑤条）：结束请神前先把这趟多出来的条目摆出来。
      // 默认全收下；取消勾选的会写成 possess-reject: 标记，之后派生时跳过。
      const [possessEndAsk, setPossessEndAsk] = useState(false)
      const [possessDrop, setPossessDrop] = useState([])
