      // /config 灌进界面一次就加一。自动保存靠它在「盘上的值刚灌进来」那一帧重记基线：
      // /state 先回来、/config 后到，只在 /state 那一帧记基线的话，/config 一到界面就和基线不同，
      // 什么都没动也会整表回写一遍（issue #69）。值没变时 cfgSig 不变、effect 不跑，所以要单独一个数。
      const [cfgLoads, setCfgLoads] = useState(0)
      // cfgLoads 还是 0（/config 一次都没灌进来：打开页面时 /beliefs、/diary、/config、/browse
      // 有一个失败，Promise.all 整个拒掉）时，界面上除了 /state 带的那几项都还是初值，
      // 整表写下去会把盘上的 atOwner 写回 true、屏蔽词和工具白名单清空。这时不整表保存，用这句说清楚。
      const CFG_MISSING = '设置还没从盘上读全，这次不整表保存，免得拿界面上的初值盖掉盘上的设置。重新打开这一页再改。'
      // 「导出这一轮她读到的」（2026-11-13，用户 m04163）。放在最后声明：client.test
      // 里按 hook 下标找东西，新钩子只许往后加，不许插在中间。
      const [exportBusy, setExportBusy] = useState(false)
      const [exportNote, setExportNote] = useState('')
      // 她的东西（1.0.4）：她自己愿意留下的那些，只读、点开看正文。
      // 同样放在最后声明——上面那几条注释说的 hook 下标不能动。
      const [works, setWorks] = useState(null)
      const [workOpen, setWorkOpen] = useState(null)
      const [workMsg, setWorkMsg] = useState('')
      // 「这事已经过去了」的二次确认（2026-11-20 用户 m00849）：只存那一张卡的 id。
      // 点第一下只把确认框摆出来，按了「确定」才记账——这一笔写了撤不回来，
      // 所以要先把它的作用念清楚。同样放在最后声明：hook 下标不能往前挪。
      const [askDoneAsk, setAskDoneAsk] = useState('')
      // 2026-12-18（审计 3F G24-09/G24-10）：补答/记账防重入，自检失败要留下提示。
      // 放在 askDoneAsk 之后，不挪前面测试按固定下标取的 state（tab 仍是下标 47）。
      const [askBusy, setAskBusy] = useState('')
      const [checkErr, setCheckErr] = useState('')
      // 字幕一次读多少（2026-11-21，用户 m01746 / issue #155）：'page' | 'whole'。
      // 只能加在 hook 列表末尾：test/client.test.mjs 按下标找 hook，往前挪会把别人错位。
      const [subRead, setSubRead] = useState('page')
      // 日期 UI 的三处收尾（2026-11-24，用户 m02329）：请求序号、筛选提示、取数中的忙态。
      // 同样只加在末尾，hook 下标不能往前挪。
      const reportSeq = useRef(0)
      const [reportHint, setReportHint] = useState('')
      const histSeq = useRef(0)
      const histQRef = useRef('')
      const histQTimer = useRef(null)
      const [histBusy, setHistBusy] = useState(false)
      const [histHint, setHistHint] = useState('')
      const tabRef = useRef(tab)
      tabRef.current = tab
      const tabLoads = useRef({})
      // 2026-12-04（issue #184）：判断漂移那三个体检值已经从 /state 拆到 /quality，只跟着
      // 「状态」页签取。它不并进 state——state 的身份要留给自动保存那个 effect 比依赖。
      const [quality, setQuality] = useState(null)
      const [archiveOn, setArchiveOn] = useState(false) // 对话原文档案（2026-12-07，m07142）；放在最后，下标不能挪
      const [archiveGroupOn, setArchiveGroupOn] = useState(false)
      const [archiveHearEveryAdjusted, setArchiveHearEveryAdjusted] = useState(false) // 首次开档案问过一次，问过不再弹
      const [archivePanel, setArchivePanel] = useState({ usage: null, candidates: null, busy: false, msg: '', job: null, selected: {}, scene: 'auto', dateFrom: '', dateTo: '', calMonth: '', rangeAnchor: '', calOpen: false, oldAsDesk: false, roomsOpen: false, roomTable: null, roomRows: null, roomQ: '', roomBusy: false, roomMsg: '', roomDrill: null, roomCounts: {}, roomHit: '', roomDrafts: {}, clearArmed: false, clearBusy: false, clearMsg: '' })
      // 她的书架（2026-12-25，用户 m03887）：DSH 原生设置里也要能开关。和主线开关一样单独 patch 提交，不挤进 buildConfig 整表；新钩子只往后加，保住前面按固定下标找的测试。
      const [shelfOn, setShelfOn] = useState(false)
      // 锁定/解锁称呼（2026-12-27，用户 m00265 拍板）：按钮忙态与失败说明。新钩子只往后加，保住前面按固定下标找的测试。
      const [nameLockBusy, setNameLockBusy] = useState(false)
      const [nameLockErr, setNameLockErr] = useState('')
      // 读一次「看过的视频」（issue #69）。回来时天数已经换了（在路上时用户又选了别的）就丢掉，
      // 别盖住新选的列表；当前这个天数没读到、列表里也不是这个天数的，就记下原因。
      // 2026-11-24（用户 m02329）：搜索走后端，词也一起存；两件事都可能变，所以按序号判先后。
      const readHist = async (days, q = '') => {
        const seq = (histSeq.current += 1)
        const word = String(q || '').trim()
        setHistBusy(true)
        try {
          const r = await jget(`/history?days=${days}${word ? `&q=${encodeURIComponent(word)}` : ''}`)
          if (seq !== histSeq.current) return
          histShown.current = { days, word }
          setHist(r)
          setHistErr('')
        } catch (e) {
          if (seq !== histSeq.current) return
          const shown = histShown.current
          setHistErr(shown?.days === days && shown.word === word ? '' : e.message)
        } finally {
          if (seq === histSeq.current) setHistBusy(false)
        }
      }

      // 打字不用每一下都发请求：停手 300ms 再搜（用户 m02329）。
      const searchHist = (word) => {
        // 输入发生时旧请求就过期，不能等到下一次真正发出查询才作废。
        histSeq.current += 1
        histQRef.current = String(word || '')
        setHistBusy(true)
        if (histQTimer.current) clearTimeout(histQTimer.current)
        histQTimer.current = setTimeout(() => {
          histQTimer.current = null
          void readHist(histDaysRef.current, histQRef.current)
        }, 300)
      }

      const loadTab = useCallback((id, force = false) => {
        const cached = tabLoads.current[id]
        if (cached?.pending) return cached.pending
        if (!force && cached && Date.now() - cached.at < 30_000) return Promise.resolve()
        const entry = { at: 0, pending: null }
        tabLoads.current[id] = entry
        const current = () => tabLoads.current[id] === entry
        let failed = false
        const get = (path, apply) => jget(path).then((r) => current() ? apply(r) : undefined).catch(() => { failed = true })
        const tasks = []
        if (id === 'now') {
          tasks.push(get('/rules', setRules), get('/away', setAway))
          // 2026-12-04（issue #184）：这三个体检值只有「状态」页签里那一块看得见，
          // 服务端已经从 /state 拆到 /quality——页签一打开才取，不跟着首屏一起等。
          // 稳定那一项是后台算的，首轮多半只回「正在量」；拆出来之后没人替它重取，不补这一下
          // 就得重新点一次页签才看得到数（以前挂在首屏，翻到这一页时后台早算完了）。
          // 隔两秒再取，最多三轮；页签换走或重读盘之后登记表一换，旧的回包自己作废。
          const readQuality = (tries = 0) => jget('/quality').then((r) => {
            if (!current()) return
            setQuality(r)
            if (r?.stability?.pending && tries < 3) {
              window.setTimeout(() => { if (current()) void readQuality(tries + 1) }, 2000)
            }
          }).catch(() => { failed = true })
          tasks.push(readQuality())
        }
        if (id === 'home') {
          tasks.push(get('/beliefs', setBeliefs), get('/home', setHome),
            get('/inbox?limit=60', setInbox), get('/works?limit=30', setWorks),
            get('/ask', setAsks), get('/dream', setDreams), get('/diary', (d) => {
              setDiary(d)
              for (const it of d?.items ?? []) diaryCache.current[it.date] = it.text
              if (!diaryLoaded.current) { setDiaryDay(0); diaryLoaded.current = true }
            }))
        }
        if (id === 'bili') {
          tasks.push(get('/browse', setBrowse), get('/risk', setRisk), get('/away', setAway),
            get('/comment', setCm), get('/at', setAtStatus), get('/bili/state', setBiliState),
            get('/owner', (o) => { setOw(o); setOwMid(String(o?.mid ?? '')); setOwName(String(o?.name ?? '')) }),
            readHist(histDaysRef.current, histQRef.current))
        }
        if (id === 'memory') {
          // 2026-12-18（审计 3F G23-04）：占用数据也走当前页签的作废守卫（旧回包不灌回上一局）；
          // 它只是补充信息，失败不把整页签标成失败——否则每次重访记忆页都会被强制重取一遍。
          tasks.push(get('/memory', setMem), jget('/archive/usage')
            .then((u) => { if (current()) setArchivePanel((p) => ({ ...p, usage: u })) })
            .catch(() => {}))
        }
        if (id === 'outing') tasks.push(get('/outing', setOuting), get('/possession', setPossess))
        if (id === 'data') {
          tasks.push(get('/paths', setDataPaths), get('/backup/auto', setAutoState), get('/cloud', setCloudState),
            get('/reset', (i) => { setResetInfo(i); setResetPending(i?.pending ?? null) }),
            get('/log?lines=40', setLogTail), get('/decisions?days=7', setDecisions),
            get('/reports', async (r) => {
              setReports(r)
              if (r.dates?.length) {
                const latest = await jget(`/reports?date=${r.dates[0]}`)
                if (current()) setReports(latest)
              }
            }), get('/move', (mv) => {
              setMoveInfo(mv)
              if (mv?.sizing) window.setTimeout(() => { if (current()) void get('/move', setMoveInfo) }, 4000)
            }))
        }
        if (id === 'env' || id === 'grow') {
          const markToolsFail = () => { if (current()) setToolsLoad((v) => (v === 'ok' ? v : 'fail')) }
          tasks.push(jget('/tools').then((r) => {
            if (!current()) return
            if (!r) { failed = true; return markToolsFail() }
            setToolsKnown(Array.isArray(r.known) ? r.known : null)
            setToolsOwnLayer(Array.isArray(r.ownLayer) ? r.ownLayer : [])
            setToolsHerTools(Array.isArray(r.herTools) ? r.herTools : [])
            setToolsHerScene(Array.isArray(r.herSceneTools) ? r.herSceneTools : [])
            setToolsBlocked(Array.isArray(r.blocked) ? r.blocked : [])
            setToolsAllowNow(Array.isArray(r.allowNow) ? r.allowNow : null)
            setToolsEffective(Array.isArray(r.effective) ? r.effective : null)
            setToolsRunKnown(Object.prototype.hasOwnProperty.call(r, 'allowNow'))
            setToolsSkippedSure(typeof r.skippedSure === 'boolean' ? r.skippedSure : null)
            setToolsPlugins(r.plugins ?? null)
            setToolsLoad('ok')
          }).catch(() => { failed = true; markToolsFail() }))
        }
        entry.pending = Promise.all(tasks).then(() => {
          if (!failed) entry.at = Date.now()
        }).finally(() => { entry.pending = null })
        return entry.pending
      }, [])

      const load = useCallback(async (clearData = false) => {
        setErr('')
        // 重新读盘之后要重新记基线（撤销 / 刷新都走这里）。
        baselinePending.current = true
        // 换掉请求登记表，旧请求晚到时不能重新灌回重读前的数据。
        tabLoads.current = {}
        const generation = tabLoads.current
        const current = () => tabLoads.current === generation
        histSeq.current += 1
        reportSeq.current += 1
        if (clearData) {
          diaryCache.current = {}
          diaryLoaded.current = false
          histShown.current = null
          setHist({ groups: [], total: 0 })
          setHistErr('')
          setHistBusy(false)
          setBeliefs(null); setDiary(null); setHome(null); setInbox(null)
          setWorks(null); setWorkOpen(null); setAsks(null); setDreams(null)
          setBrowse(null); setMem(null); setOuting(null); setPossess(null)
          setQuality(null)
          setReports({ dates: [], date: null, md: '' })
        }
        void loadTab(tabRef.current, true)
        if (inConsole) void news.pull() // 刚做完的事也要反映到侧栏的角标上
        jget('/state').then((r) => { if (current()) setState(r) }).catch((e) => { if (current()) setErr(String(e?.message || e)) })
        jget('/notices').then((r) => { if (current()) setNotices(Array.isArray(r?.list) ? r.list : []) }).catch(() => {})
        jget('/unclaimed').then((u) => { if (current()) setUnclaimed(Array.isArray(u?.list) ? u.list : []) }).catch(() => {})
        jget('/avatar/info').then((r) => {
          if (!current()) return
          setAvatarPresent(Boolean(r?.present))
          setAvatarBytes(Number(r?.bytes) || 0)
        }).catch(() => {})
        try {
          // 整份配置独立应用；状态和页签读不到也不阻止它，读不全仍禁止整表保存。
          const c = await jget('/config')
          if (!current()) return
          const cfgOk = Boolean(c && c.config && typeof c.config === 'object' && !Array.isArray(c.config))
          if (!cfgOk) { failSave(CFG_MISSING); return }
          const cfg = c.config
          // 刚点过日记开关就别用服务端的旧值把它压回去（下面的 patchDiary 已经存过盘了）
          if (!diaryPending.current && Date.now() - diaryTouchedAt.current > 3000) {
            // 服务端没给这个字段（undefined）不等于 false，别把空值当成「关掉」写回界面
            const dv = cfg.diary?.visible
            const de = cfg.diary?.enabled
            if (typeof dv === 'boolean') setDiaryVisible(dv)
            if (typeof de === 'boolean') setDiaryEnabled(de)
          }
          // 主动说话（.dev 专属）：没这个字段就是没开过，保持默认关闭。
          const pr = cfg.proactive
          if (pr && typeof pr === 'object') {
            setProactiveOn(pr.enabled === true)
            setProactiveMax(Number(pr.maxPerDay ?? 2))
            {
              // 新键按分钟；老配置只有 minIdleHours（小时），读的时候换算一次。
              const legacyHours = Number(pr.minIdleHours)
              const minutes = Number(pr.quietMinutes ?? (Number.isFinite(legacyHours) ? legacyHours * 60 : 360))
              setProactiveIdle(Number.isFinite(minutes) ? minutes : 360)
              proactiveIdleSaved.current = Number.isFinite(minutes) ? minutes : 360
            }
            setProactiveTools(Array.isArray(pr.sendTools) ? pr.sendTools.join(', ') : '')
            setProactiveCompact(pr.foldSilent !== false)
            setProactiveSeen(pr.idleCountsSeen !== false)
            setDoingOn(pr.allowDoing === true)
            setInterestGateOn(pr.interestGate === true)
            setDoingPerDay(Number(pr.consumePerDay ?? 1))
            setDoingPerWeek(Number(pr.consumePerWeek ?? 3))
            setWorksVersionsPerDay(Number(cfg.works?.versionsPerDay ?? 2))
            setWorksKeepVersions(cfg.works?.keepVersions !== false)
            setDoingClasses(Object.entries(pr.toolClasses && typeof pr.toolClasses === 'object' ? pr.toolClasses : {})
              .map(([k, v]) => `${k}=${v}`).join('\n'))
          }
          // 2026-11-28：/config 回的是 `{config, file}`。要是空体、坏 JSON 或是别的形状，
          // `c.config` 就不在——这时候界面只能停在初值上。这种情况**不许当成「读全了」**：
          // 不计数、把原因摆在设置页上（CFG_MISSING），自动保存也会被它挡住，
          // 免得拿界面上的初值去盖掉盘上的设置（用户看到的就是「设置全变回默认」）。
          setAbsent(Number(cfg.absenceAfterDays ?? 2))
          setWakes(Number(cfg.wakesPerDay ?? 1))
          setQuietMin(Number(cfg.daily?.quietMin ?? 10))
          setEventsPerDay(Number(cfg.daily?.events ?? 1))
          setQuestionsPerDay(Number(cfg.daily?.questions ?? 1))
          setAvoidText(((cfg.avoid?.keywords) || []).join('，'))
          // 拆成两颗开关，各读各的闸门。
          // bili.enabled 管「她自己能不能出门看」；browse.enabled 管「家里会不会按时间替她逛」。
          // 以前合成一颗，关掉之后她照样能翻（甚至能看画面），用户看到的就是一颗假开关。
          setBiliOn(cfg.bili?.enabled !== false)
          setSubOn(cfg.bili?.sub !== false)
          // 一次读多少：老配置里没有这一项 = 'page'（最省的那档）。
          setSubRead(cfg.bili?.read === 'whole' ? 'whole' : 'page')
          setBrowseOn(cfg.browse?.enabled !== false)
          setBrowsePerDay(Number(cfg.browse?.perDay ?? 1))
          setBrowsePendingDays(Number(cfg.browse?.pendingDays ?? 7) || 7)
          setBrowseTopN(Number(cfg.browse?.topN ?? 4))
          setBrowseDanmaku(Number(cfg.browse?.danmaku ?? 6))
          setBiliMinGap(Number(cfg.bili?.minIntervalMs ?? 800))
          setBiliJitter(Number(cfg.bili?.jitterMs ?? 500))
          setDriveOn(cfg.drive?.enabled !== false)
          setInterestOn(cfg.interest?.enabled !== false)
          setDreamEnabled(cfg.dream?.enabled !== false)
          // 旧配置里 cue 可能只有总开关，甚至没有这一段；三路新开关默认是开的。
          // 直接塞 cfg.cue 会让界面把缺席的键读成关（2026-12-14，PR #244 回归）。
          setCue({ enabled: true, judge: true, flash: true, material: true, withExternalMemory: false, ...(cfg.cue ?? {}) })
          setSelfWakeOn(cfg.memory?.selfWake !== false)
          setEchoOn(cfg.memory?.echo !== false)
          setSoulOn(cfg.soul?.enabled === true)
          setMoodOn(cfg.mood?.enabled === true)
          setSceneOn(cfg.scene?.enabled === true)
          setArchiveOn(cfg.archive?.enabled === true)
          setShelfOn(cfg.shelf?.enabled === true)
          setArchiveGroupOn(cfg.archive?.includeGroup === true)
          setArchiveHearEveryAdjusted(cfg.archive?.hearEveryAdjusted === true); setArchivePanel((p) => ({ ...p, oldAsDesk: cfg.archive?.oldImportAsDesk === true, backfillAuto: cfg.archive?.backfillCurrent === true }))
          setNotifyOn(cfg.notify?.enabled === true)
          setCommentOn(cfg.comment?.enabled === true)
          setCommentPerDay(Number(cfg.comment?.perDay ?? 1))
          setCommentReplyPerDay(Number(cfg.comment?.replyPerDay ?? 2))
          setCommentReplyTo(cfg.comment?.replyToReplies !== false)
          // 「评论开头 @ 你」也随整表提交，就得和别的项一样从 /config 读（issue #69）。
          // 以前只在下面 /owner 成功时才设，/owner 一失败，界面停在初值 true，
          // 下一次自动保存就把盘上关着的它写回 true。判据和 GET /owner 同一个。
          setAtOwner(cfg.comment?.atOwner !== false)
          setCommentScanMin(Number(cfg.comment?.scanEveryMin ?? 30))
          const bp = Number(cfg.bridge?.port ?? 0)
          setBridgePort(bp)
          bridgePortSaved.current = bp
          setBridgeUrlLive(typeof c.bridge === 'string' ? c.bridge : '')
          setBridgeDirsText((Array.isArray(cfg.bridge?.dirs) ? cfg.bridge.dirs.map(String) : []).join('\n'))
          // 群聊场景隐私保护（2026-12-04，用户 m01166）：三态照搬，别把「没配过」压成「关」——
          // 压平之后界面会显示成他关过，其实系统还该替他自动打开。
          const pv = /** @type {any} */ (cfg.privacy)
          setPrivShared(pv && typeof pv === 'object'
            ? (pv.sharedSession === true ? true : pv.sharedSession === false ? false : null)
            : null)
          setPrivOnlyGroup(pv?.hideOnlyInGroup === true)
          if (typeof c.privacyAuto === 'boolean') setPrivAuto(c.privacyAuto)
          setAtOn(cfg.at?.enabled === true)
          setAtEveryMin(Number(cfg.at?.scanEveryMin ?? 5))
          setAtPerDay(Number(cfg.at?.perDayMax ?? 20))
          setAtOthers(cfg.at?.others !== false)
          setAtOwnerWake(cfg.at?.ownerWake !== false)
          setRotateAfter(Number(cfg.chat?.rotateAfter ?? 120))
          setCarryTurns(Number(cfg.chat?.carry ?? 3))
          setReplyChars(Number(cfg.chat?.replyChars ?? 0))
          setAnchorOn(cfg.chat?.anchor === true)
          setUiHintDismissed(cfg.ui?.ownerHintDismissed === true)
          setToolsAllowText((cfg.tools?.allow ?? []).join(', '))
          // 「什么时候想起它」（2026-12-05，issue #208）：一行一条 `名字=一句话`。
          // 只写处境的草稿，跟白名单一样按「保存设置」一起提交。
          setToolsHintsText(
            Object.entries(cfg.tools?.hints ?? {})
              .map(([k, v]) => `${k}=${v}`)
              .join('\n'),
          )
          setToolsAllowSaved(Array.isArray(cfg.tools?.allow) ? cfg.tools.allow.map(String) : [])
          setToolsRestrict(cfg.tools?.restrict !== false)
          setToolsFromPlugins(cfg.tools?.fromPlugins === true)
          setDocBudget(Number(cfg.memory?.docBudget ?? 3800))
          setBeliefsShown(Number(cfg.memory?.beliefsShown ?? 3))
          setHearEvery(Number(cfg.memory?.hearEvery ?? 3))
          setGrowthDaysUi(Number(cfg.growthDays ?? 30))
          setDiaryKeep(Number(cfg.diary?.keepDays ?? 0))
          setBrowseDeepRead(Number(cfg.browse?.deepRead ?? 6))
          setBrowseVoices(cfg.browse?.voices !== false)
          setPeopleHerWords(cfg.people?.others?.enabled === true)
          setPeopleOthersWords(cfg.people?.others?.rememberOthers === true)
          setVideoOn(cfg.video?.enabled !== false)
          setVideoPerDay(Number(cfg.video?.perDay ?? 2))
          setVideoFrames(Number(cfg.video?.frames ?? 9))
          setAvoidMinDur(Number(cfg.avoid?.minDuration ?? 60))
          setAvoidMids(((cfg.avoid?.upMids) || []).join('，'))
          setSleepEvery(Number(cfg.memory?.sleepEveryDays ?? 7))
          setSleepKeep(Number(cfg.memory?.sleepKeep ?? 12))
          // 自动备份（2026-11-14，用户 m00002）：三项设置 + 现在攒了几份。
          // 状态取不到就当没有（数据页照常显示设置项，只是不列文件）。
          setBackupOn(cfg.backup?.enabled !== false)
          setBackupEvery(Number(cfg.backup?.everyDays ?? 1))
          setBackupKeep(Number(cfg.backup?.keep ?? 2))
          const scope = {
            coreOnly: cfg.backup?.coreOnly === true,
            extras: Array.isArray(cfg.backup?.extras) ? cfg.backup.extras : [],
          }
          backupScopeRef.current = scope
          setBackupScope(scope)
          setBackupSkipAttachments(cfg.backup?.skipAttachments !== false)
          setBackupSecrets(cfg.backup?.withSecrets === true)
          // 云端备份（2026-11-14，用户 m01090）：同样是单独提交，不进整表。
          setCloudOn(cfg.cloud?.enabled === true)
          setCloudEvery(Number(cfg.cloud?.everyDays ?? 1))
          setCloudKeep(Number(cfg.cloud?.keep ?? 3))
          setCloudEncrypt(cfg.cloud?.encrypt !== false)
          setCloudLatestUp(cfg.cloud?.latestUp === true)
          // 时段：醒来 / 上网 / 说话。坏值由服务端兜底，这里只做展示。
          const w0 = Array.isArray(cfg.window) ? cfg.window : ['20:00', '23:00']
          // 多段（2026-11-30）：`windows` 是全量，老配置只有 `window` 时按一段处理。
          const ws = Array.isArray(cfg.windows) && cfg.windows.length
            ? cfg.windows.filter((x) => Array.isArray(x) && x.length === 2).map((x) => [String(x[0]), String(x[1])])
            : []
          setWakeSegs(ws.length ? ws : [[String(w0[0]), String(w0[1])]])
          // 上网时段：没单独配（null）就是跟着醒来时段，界面上直接显示醒来那两个数。
          const b0 = Array.isArray(cfg.browse?.window) ? cfg.browse.window : w0
          setBrowseFrom(b0[0]); setBrowseTo(b0[1])
          const c0 = Array.isArray(cfg.comment?.window) ? cfg.comment.window : ['20:00', '23:00']
          setCommentFrom(c0[0]); setCommentTo(c0[1])
          // 盘上的值刚灌进界面：这一帧重记基线，不当成「改过了」再写回去（见 cfgLoads）。
          // 只有真读到了整份配置才算读全；否则基线不动、发送照样被 CFG_MISSING 挡着。
          if (cfgOk) {
            baselinePending.current = true
            setCfgLoads((n) => n + 1)
            // 读全了：之前那句「还没从盘上读全」不再成立，收起来（别的失败原因照留）
            setSaveFail((m) => (m === CFG_MISSING ? '' : m))
          }
        } catch (e) {
          if (current()) setErr(e.message)
        }
      }, [])

      useEffect(() => {
        load()
        return () => {
          histSeq.current += 1
          if (histQTimer.current) clearTimeout(histQTimer.current)
        }
      }, [load])

      useEffect(() => {
        void loadTab(tab, tab === 'home')
      }, [tab, loadTab])

      // 查询范围变更后立即刷新列表，并持久化选择。
      const pickHistDays = useCallback(async (v) => {
        const n = Number(v)
        const days = HIST_DAYS_OPTIONS.includes(n) ? n : 14
        histDaysRef.current = days
        setHistDays(days)
        setHistPage(0)
        setHistErr('')
        // 换了查询范围，原来挑的那一天多半已经不在这段记录里了：一起清掉，
        // 不然会停在「对上的 0 条」上，还以为是搜坏了（2026-11-24，用户 m02329 的第 1 条）。
        setHistPick('')
        setHistOpen(false)
        setHistHint('')
        if (histQTimer.current) { clearTimeout(histQTimer.current); histQTimer.current = null }
        storeHistDays(days)
        // 先选 90 再选 7，90 那次晚到时下拉框是 7、列表却是 90 天的：readHist 对不上就丢掉（issue #69）。
        // 只读卡片，失败不打断别处，只在这张卡里说没读到。
        await readHist(days, histQRef.current)
      }, [])

      // 在线状态每 30 秒刷一次；页面在后台就不轮询（省电，也不制造无谓请求）。
      // 2026-10-23 加：他要能看见「醒了但没做什么」这种状态，而不是只有结果。
      useEffect(() => {
        let stop = false
        const peek = async () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
          try { const r = await jget('/status'); if (!stop) setSt(r) }
          catch { if (!stop) setSt({ phase: 'offline', label: '离线', detail: '服务没开，或者插件没加载' }) }
        }
        peek()
        const t = setInterval(peek, 30_000)
        return () => { stop = true; clearInterval(t) }
      }, [])
