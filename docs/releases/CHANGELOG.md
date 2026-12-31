## 1.4.7 — 2026-12-31

这一版合入 PR #298、#300、#301、#305、#306、#307、#310、#312、#313、#314 等，重画设置页与侧栏控制台，收紧插件工具自动放行与外部注入声明，补上记忆/原文档案性能、称呼识别、换房旧窗口、叫醒记话、桥接回执、气泡来源与内置说明。测试基线 **5148 条（353 个测试文件）**；`node --test`、`doc-check`、`pack-check`、`build-client --check`、`build-map-html --check`、`tsc --noEmit` 全过。

- **插件工具报名与自动放行（PR #298，`098e475` / `394ba0a` / `59fa6d1`）。** 新增 `dsh-fish/tools` 报名协议与 `tools.fromPlugins`（默认关），只对主动报名的外部插件生效；`bash`、`subagent`、`workflow` 等能改系统/派活的工具放入 never 名单，谁报都不自动放。插件工具说明在进入她的提示词前过 `guard`，冒充系统指令或改设定的行被拿掉。只有主人说话或她自己起头的那一轮才开放报上来的工具，群友、来客和身份不明轮次在未装按轮判的门时先收着；`im_send`、`compress` 与直播弹幕所需的几项保留例外。白名单保存改为保留盘上已有名字，避免外部脚本或设置页在插件未加载时删名。数据目录经符号链接搬家时，`home`、桥目录、出门工作区按字面路径与真实路径双认。
- **外部注入声明所需工具、子会话结果与记忆提醒过滤（`8e0f3a4`、`b8f21c3`）。** 外部插件可在注入消息中声明 `requiresTools`，她手边缺少这些工具时整条不交付；只对她自己的房间生效、默认开启。子会话交回结果在她自己发起或主人说话、且未装按轮判的门时算她自己的。`identity` 的 `quietForeignMemory` 同时过滤 `auto-memory` 的 `agent/pre-step` 注入；`tools.fromPlugins` 文档和设置页说明同步补上「插件必须先对接报名事件」。
- **设置页与侧栏控制台重画（PR #301 / #314，`e3ea1b0`、`f921841`、`a6cc799`、`be257b0`、`ae8a606`、`d88a24b`、`132ac26`）。** 设置页迁到侧栏「大肥鱼」控制台，十页结构与旧入口保留；控制台外壳隐藏时停止计时，页标题去重，并加入「紧凑 / 标准 / 大」三档界面大小；页顶「打开侧栏控制台」点击一次后本机记住；设置窗不再遮住控制台和观测站，打开观测站的空白问题修正为先提示重启 DSH。插件页第三方推荐加入 `fish-live`、`fish-skills`、`fish-telegram`（`589de60`）。
- **提示词增量与花括号安全（#303，`29f3a4a` / `51fbaef`）。** 新版 DSH 提示词按段比较，只重发变动片段；撤回旧段不暴露内部结构，长期缺席的段让出容量；工具说明不再每次重发，「你是谁」去掉「现在是第 N 天」。她记下的话或导入的人设里出现两对花括号 `{{…}}` 时按原样保留，不再让整条会话起不来。
- **换房后旧窗口、空房与旧书房（#302，`a087f11`、`f09e664`、`33dcab0`、`5c51ed9`、`bd4b359`、`5fd8207`、`200a0a8`）。** 换房后回到「…之前」旧会话继续说话仍是当前屋子、照样记录，不因超过十分钟丢失；一直留在旧窗口聊满时复用先前开好但未聊满的房间，不持续堆积空会话；没有可搬房间时重新给旧窗口预算，不再反复换房。换下的旧书房仍是书房，旧窗口发言在原文档案中按书房归源。导入旧书房会话时，可识别的群友和来客不再算成主人发言，已导入的不回改。
- **记忆、派生与原文档案性能（PR #305，`2ec51f3` 等）。** 新增 `derivecache` 模型序列化与增量派生，避免每记一笔两两重比；两万条记录下每笔记账从约一秒降到约 0.15 秒，每句开口前等待从约 27 毫秒降到约 9 毫秒。`20d49f9` 限制底稿候选、`de347d3` 缓存共用家状态、`372ff89` 复用比较结果、`48cf4b4`/`5dcbc96` 降低同话题与称呼复核开销。档案索引未变时 `ae7c411` 跳过重读，导入旧房、记新话和打开设置页变快；`b3c333e` 不给日期也能翻到第一天，翻不完会说明停在哪天；`b355c22`/`52ff901`/`bd12dee` 修正条数、翻空、半个 emoji、原地覆盖和未读成记录的口径。`2d42886` 让设置页「稳定」十分钟内先给上次结果、后台再量；`7f4e3c2` 修正家长目录搬家后的旧原文路径；`f083548` 减少 QQ 私聊原话扫描。
- **改称呼与称呼识别（`7b25823`、`39a22f6`、`7be28f9`、`5286ad7`、`f083548`、`48cf4b4`、`5dcbc96`）。** 「叫我 X」只在确实请她改口时生效，讲经过、跟别人说、否定和引语不算；补齐「能叫我阿辰吗」「以后管我叫阿辰」「把对我的称呼改成阿辰」「Call me Leo」等肯定请求，四个字以上名字需引号或「叫我 X 就行」口径。QQ 私聊里主人说的「以后叫我 X」也记下。同一话题与称呼复核减少重复比较，流式断句修复避免误吞正文。
- **假消息与 `user` 词句清洗（`98a6983`、`02d1dfa`、`9d60be5`）。** 行首伪造识别扩展到直播、通话、我的世界、杀戮尖塔、VRChat 与桌面类通知；「user 和 assistant 是两种角色」「用户 ID 填错了」及代码块里的 `user:` 不再误触发截断；「users」「user experience」逐字显示保留。句中的三个反引号不再被当成代码块开启。
- **叫醒回合记话与桥接回复（PR #307，`00563ab`、`00effd0`、`4ad4acb`、`948fc4c`、`cae6b46`、`598f6c6`）。** 定时醒来、到点提醒等叫醒回合中她真说出口的正文记一条 `uncommitted` utterance；同轮 `growth_commit` 已认领的句子不重复；桥的 `/say` `said` 优先用本轮说出口正文，缺少时说回退 `utterance`，不把内心判断拼进 QQ 等回复。
- **桥接回执、气泡来源、叫醒事件与陪伴身份判断（PR #306 / #310 / #312，`07b4dd7`、`1300db4`、`6c01f6d`、`4b2bc25`、`e1bfbc6`）。** 本机投递口新增可选 `POST /delivered`，按同渠道记录成功/失败段数到 `delivery.jsonl`，最近一条有失败时下一次 `/say` 提示未送达段数；老桥无需改动。群聊和外客私聊气泡上方标「群聊消息」「外客私聊」，主人书房私聊不标且不折叠。叫醒成功后发只读事件 `dsh-fish/wake`，告知是否有 `her_note` 与日锚点提醒；压缩插件可用 `isCompanionSession()` 分辨陪伴会话。群聊隐私保护开启后，她自己在书房醒来会先核对不在群房或最近聊过的群，再按书房处理（#304）。
- **视频、测试与仓库工具（`776e066`、`e145574`、`c2b0cf7`、`4c947bf`、`59733e5`、`3a8956d`、`8184009`、`cfe63e8`）。** 退回不校验时显式关闭 ffmpeg 证书校验，确保证书失败后能真正重试；测试用计数断言替代计时断言，并固定随机乘数格式，避免 CI 首次计时/随机用例假红；PR #313 将相关测试统一稳定。PR #300 新增仓库内离线跑分 `npm run bench`，含速度与质量基线（整句翻旧事、旧房导入档案等），不随 npm 包发布。
- **内置说明、版本与文档（`0131bda`、`238f539`、`ce45ece`、`485830f`、`a0e3f1e`、`07896f2`、`ddac27b`、`df08431`、`c611c93`、`8ba22af`）。** `lib/wiki.js` 增到 **103 条 / 9 章**，补 1.4.7 的插件工具、requiresTools、提示词重排、称呼、观测台、叫醒记话、桥接回执等口径；同步根 `CHANGELOG.md`、`README.md`、`README_en.md`、`docs/releases/README.md`、`RELEASE-NOTES-1.4.7.md` 与 `package.json` / `lib/index.js` 的版本号 **1.4.7**。测试基线统一为 **5148 条 / 353 个测试文件**。

## 1.4.6 — 2026-12-29

这一版合入 PR #293，并补齐称呼锁定与误抽收紧、约定编号、换房交接页自醒与书架 `mark`、设置页「日常记忆」卡片和主人书房 `/say` 前缀，同时更新内置说明。测试基线 **4972 条（343 个测试文件）**；`node --test`、`doc-check`、`pack-check`、`build-client --check`、`build-map-html --check`、`tsc --noEmit` 全过。

- **称呼锁定与解锁（`9b988ff`）。** 新增 `lib/observe-name-lock.js` 的 `POST /name-lock`（要求 owner/写权限，`locked` 为布尔值）；锁定时写入 meta `owner-name-lock:<当前称呼>`，解锁写入 `owner-name-unlock:`，没有称呼时返回 409「现在还没有称呼，先锁不了。」。`lib/derive.js` 新增 `NAME_LOCK_PREFIX` / `NAME_UNLOCK_PREFIX` 并派生 `nameFrozen`，冻结自动认名、聊天改口、撤回与导入带来的称呼变化，解锁后只认之后的话、不补算锁定期间的话。状态页「最近的称呼」旁增加「锁定称呼 / 已锁定」按钮和锁定代价提示，同步客户端分片、`lib/client.js`、`lib/types.d.ts`、`lib/turns.js` 和 `test/name-lock.test.mjs`。
- **称呼误抽收紧（`52d4e7e`，#296）。** `lib/derive.js` 的 `NAME_NEG_BEFORE` 扩充拒绝/反对/讨厌/厌恶/抗拒/禁止/避免，`NAME_RELAY_BEFORE` 扩充要我/要求我/要求你；`OWNER_CALL_SOFT_BEFORE` 对「也可以/你可以/还可以叫我 X」这类软介绍，在没有「以后/从今/往后/直接」等时间外壳时跳过，不再把转述里的介绍当成本人改口。更新 `test/owner-name.test.mjs`。
- **约定编号（`017c7d5`，#296）。** `lib/appoint.js` 的 `newAppointId()` 改为 `ap-${randomBytes(3).toString('hex')}`，新增 `freshAppointId` 查重，旧编号仍可用；`appointPrompt`、列表、回执与改期回执都会带编号，`lib/ask.js`、`lib/persona.js`、`lib/wiki.js` 的说明和错误提示同步指向回执、预约簿或到点提醒里的编号，避免「两个人都点头」确认时编号对不上。测试更新 `test/appoint*.test.mjs`、`test/ask.test.mjs`。
- **设置页「日常记忆」卡片（`16072f9`，#295）。** `lib/webui/ui/app.css` 增加 `.memory-backend` / `.memory-request` 卡片布局；`lib/webui/ui/app.js` 将日常记忆改为 `section.card.set-group.memory-backend` 和 `card-head` / `card-body`，读数失败只显示一次 `role="alert"` 并提供「重试」，状态行用 `role="status"`，按钮补 `type="button"` / `btn btn-sm`，输入框、下拉框和数字框用 `aria-labelledby` 关联标签。
- **换房后醒来的来源与兼容（#293，`b257876` / `fab25d4` 同内容提交，`0fd61fb` 兜底）。** `wakeIfBlank` 在能解析宿主 agent 时改用 `deliverWake`（`agent.followup`、`source.kind='fish-wake'`、`source.label='新房间醒来'`、`rpcId` 前缀 `wake-fresh-`），不再走会变成 user 气泡的 `sessionController.prompt`；新增 `lib/host-compat/sessions.js` 的 `canResolveHostAgent(controller, ctx)`，捕获 typert 取用异常并兼容 `controller.resolveAgent` / `controller.agents.resolveAgent`，旧宿主保留 `sc.prompt` 兼容路径。更新 `test/wake.test.mjs`。
- **交接页自醒与书架 `mark`（`70e4b8c`，#297）。** `lib/handoff.js` 新增 `latestSelfWake(events, keep)`，只取最近一条 `type === 'utterance'`、正文非空、`flags` 包含 `uncommitted` 且 `sessionId` 非空的发言，由 `renderHandoffV2` 的 `selfWake` 输出「刚才自己醒来时」固定段，不混入主人打字或主动开口的话。`lib/shelf.js` 新增 `mark` 动作与 `validMarkAt(book, text)`：要求整本书内唯一匹配（忽略换行/空格，`SHELF_QUOTE_MAX` 上限），只改 `bookmark` / `markAt` 并清空 `jumpStack`，`continue` 从 `markAt` 起读、`jump` 以标记处为起点、`back` 清除标记；同步 `lib/persona.js` 的 `SHELF_BRIEF`、`lib/webui/ui/settings-schema.js`、`lib/wiki.js` 以及 `test/handoff.test.mjs`、`test/shelf.test.mjs`。
- **主人书房 `/say` 前缀（`5fd7d5a`，#294）。** `lib/say.js` 给 owner 私聊经 `/say` 递入的消息的 `source.rpcId` 加 `say-owner-` 前缀，群聊和外客仍保持 `say-`；同步 `docs/桥接契约.md`、`docs/外接扩展插件适配规则.md`，更新 `test/channels.test.mjs`、`test/turns.test.mjs`。
- **内置说明（wiki，`1379b03`）。** `lib/wiki.js` 更新 1.4.6 七处说明，覆盖称呼锁定与软介绍识别、新房间醒来来源、约定编号、交接页自醒发言、`say-owner-` 前缀和设置页日常记忆卡片；仍为 101 条 / 9 章。
- **版本与文档：** 根 `CHANGELOG.md`、`README.md` / `README_en.md`、`docs/releases/README.md`、本文件与新增的 `RELEASE-NOTES-1.4.6.md` 统一到 2026-12-29；`package.json` 与 `lib/index.js` 的 `VERSION` 均为 **1.4.6**。`2db9592` 先将基线同步为 4969，合入 #297 的新增测试后四处基线统一为 **4972 条 / 343 个测试文件**。

## 1.4.5 — 2026-12-27

这一版适配 DSH 0.4.0-rc.1，合入 PR #287、#288、#289，并补齐认错计数、作品回看、换房设置与内置说明。测试基线 **4954 条（342 个测试文件）**；`node --test`、`doc-check`、`pack-check`、`build-client --check`、`build-map-html --check`、`tsc --noEmit` 全过。

- **DSH 0.4.0-rc.1 适配（`7e65fa2`）。** `package.json` 的 `engines.dsh` 与 `dsh.compatibility.dsh` 范围改为 `>=0.2.0-rc.1 <0.5.0`，`dshReleases['0.4.0-rc.1'] = 'compatible'`；`lib/hostver.js` 的 `SUPPORTED_RANGE` 同步。`lib/identity.js` 在 `HOST_TOOL_SECTIONS` 中新增始终摘除的三段（`behavior:progress-updates`、`harness:source`、`context:file-reference`，按签名匹配，不受工具表是否列出影响），并过滤非 required 的 `HOST_DEV_CONTEXTS`（`harness:source`、`app:web-surface`）。`lib/home.js` 新增 `isPtcPreset()`；`lib/index.js` 在启动时检查 `home.preset`、`homeStatus.preset` 与 `baseConfig.tools.preset`，命中 PTC 时 `plog(... 'warn')` 提醒不支持 PTC，只提醒、不阻止启动，工具面收窄仍按原逻辑走。
- **DSH 0.4 空正文重试（`4aed866`）。** `lib/scrub.js` 新增 `REQUEST_END_EVENTS = ['agent/request-error', 'agent/request-finish']`；`emptyRetryHandler` 同时读取 `payload.failure?.code` 与 `payload.reason?.failure?.code`；两个事件都以 `prepend` 监听并在卸载时收口，旧版宿主不受影响。
- **DSH 0.4 工作区目录（`6d6cb29`、`0b69add`）。** 新增 `lib/workspace-dir.js` 的 `workspaceDir(reg, ws)`：先取 `ws.path`，没有时取 `reg.environments.mainDirectory(ws.defaultEnvironmentId)`，异常回空串。`home.js`、`move.js`、`observe-outing.js`、`pocket.js`、`retire.js`、`session-pressure.js` 改用该入口；`0b69add` 在 `move.js`/`retire.js` 用 `Boolean(at)` 防 `pathKey('')` 解析成进程 cwd，`observe-outing.js` 先过滤空目录且不等于 home，避免误归档。
- **认错计数（`4aa86bf`）。** `lib/derive.js` 扩展 `CORRECTION_RE`/`CORRECTION_PHRASE_RE` 的词根（新增「看错/判错/判反/认错/猜错/念错/念反」等）并加否定守卫 `NEG_GUARD`、`NOT_BLAME`；新增 `narrativeText()` 跳过标明出处的引文/他说/字幕/旁白/台词/弹幕/你说，避免把引文算成认错；`derivecache.js` 的 `DERIVE_CACHE_FORMAT` 从 5 升到 6，旧缓存作废重算，不改写旧事件。Issue #160 的 revise 口径未动。测试 derive/audit 更新。
- **PR #287（`6eb9025`）：`owner.namePronoun`、`dream.sleepFacts`、可见工具提醒与名单行。** ① `lib/derive.js` 新增 `namePronounOf(owner)`（只认 `他/她/TA`，否则回退 `ownerPronoun(owner.pronoun)`），`deriveSelf`、`deriveSampleUncached`、`quality.js` 的 `stabilityKey` 与 `recall.js` 的 `solidIdsOf` 改用；`lib/settings.js` 规范化 `owner.namePronoun`，其它值存空串，未写不建键；`{T}` 代称不受影响。② `dream.sleepFacts === false` 时 `settings.normalizeConfig` 才保留该键，`scheduler.wakeAttempt` 的首醒条件跳过睡眠事实，仍保留「你刚醒」；不写照旧。③ `scheduler.browseReviewText` 读取 `opts.tools`（`visibleToolsOf(liveAgentOf(...))`）：`bili_watch` 与 `bili_look` 都在，或读不到工具表时才点名，否则改说手边看 B 站的工具。④ `lib/herperson.js` 的 ownerLine 在 `owner.slotName` 存在时写「这一行就是{T}」，不再写「{T}本人」；`docs/规约缘由.md` 记下来由。测试 boot/browse-review/derive/owner-slotname 更新。
- **PR #288（`6f918f7`）：压缩或归档后日常记忆可再摆。** `lib/memory-provider.js` 在 `registerMemoryProvider` 中监听 `session/event`，遇到 `compaction/end` 且 `event.data?.error` 为空时 `injected.delete(sidOf(session))`；只清对应会话，压缩失败或其他会话压缩不触发。原因：会话内存里「已摆过」标记在旧消息移出上下文后仍留着，导致日常记忆不再出现。
- **PR #289（`63a2d9b`）：假来信抬头清洗。** `lib/transcript.js` 新增 `letterHeadStart` / `partialLetterHead`，在行首识别 QQ/Telegram 地址行、`HH:MM 名字（QQ 数字）私聊你…` 等消息行及顶格 `<system-reminder>`；`hasTranscriptTail`、`transcriptStart`、`stripTranscriptTail` 一并接入；`lib/scrub.js` 的 `scan`、`createWasher` 在流式与 flush 路径传递 `atEnd` / `fencedStart`，暂存未写完的抬头，句内、引用和代码块保持原样。测试 scrub/transcript 更新。
- **作品与日记回看（`02569d0`）。** `lib/works.js` 拆出 `listRow` 并新增 `searchScore`、`similarWorks`、`queryWorks`；`lib/make.js` 的 `her_make list` 接受 `keyword`，按标题、摘要与意图筛选，回执显示总数/筛选匹配数/先列最近提示；`her_work` 找不到准确名字时列出最多 5 件相近作品的标题、版本和状态，写入与改名仍要求精确名字；`makeDescription`/`workDescription` 与 `herdiary.js` 的 `her_diary` 说明改从回看入口讲起。测试 make/herdiary 更新。
- **换房携带轮数改数字框（`4d756ad`）。** `lib/client/08-tab-memory-plugins.js` 与生成产物 `lib/client.js` 把 `chat.carry` 的 0/3/6/12 选择项改为 0–20 数字框，默认 3；与 `settings.js` 的范围和原生设置页一致。
- **内置说明（`3383eac`）。** `lib/wiki.js` 更新 14 处，101 条 / 9 章不变，补齐认错口径、`owner.namePronoun`/`owner.slotName`、可见工具提醒、`dream.sleepFacts`、`chat.carry` 数字框、作品清单与相近候选、DSH 0.4 提示词/工作区/PTC、假来信抬头、压缩后日常记忆重摆等说明。
- **版本与文档：** 根 `CHANGELOG.md`、`README.md` / `README_en.md`、`docs/releases/README.md`、本文件与 `RELEASE-NOTES-1.4.5.md` 同步到 2026-12-27；`package.json` 与 `lib/index.js` 的 `VERSION` 均为 **1.4.5**。

## 1.4.4 — 2026-12-25

这一版加入默认关闭的书架，并修正 Windows 自更新、叫醒标题、B 站评论可见性、成长起点与会话恢复等问题。测试基线 **4927 条（342 个测试文件）**；`node --test`、`doc-check`、`pack-check`、`build-client --check`、`build-map-html --check`、`tsc --noEmit` 全过。

- **书架 `her_shelf` 默认关闭（PR #280 及后续调整）。** 在 **DSH 设置 →「记忆」→「她的书架」** 打开后才注册 `her_shelf`；关着时这一件不在她手上。她可以收下主人这一轮亲手递来的 `.txt`（拖入、选择文件或 `@` 路径，最大 20MB，支持 UTF-8、GB18030 和带 BOM 的 UTF-16），原文原样保存在 `shelf/`；群聊、访客、外部桥接消息和叫醒都不收。书架按书名找书，不显示页码，也不认路径参数；可以接书签往下读、回看上一段，知道会剧透时从指定一句开始跳读且不显示跳过的内容；旁注单独保存，可按名字或词查找。主人明确说要退书时，书和旁注一起移入 `shelf-trash/`，同名书可以重新收一本。只含核心的备份包含书架原文、书账和旁注。后续补齐了原生设置里的开关和提示，并把回看、跳读、退书与“只在自己家里、只有主人能用”的说明统一到工具说明、身份文档、wiki、观测站设置提示、README、README_en 和 CHANGELOG。
- **叫醒折叠条带上来源标题（#281，PR #286）。** 手动叫醒、定时醒来、空醒、想一想、约定到点、B 站有人 `@` 她、主动开口和翻一翻，分别带上对应标题；需要客户端能读来源标题。不写说明 summary，也不把事件内容搬进卡片；调度器与叫醒判定使用同一拍的时间。
- **B 站评论发出后确认可见性。** 发完评论会再读一次 B 站状态：只有自己可见、还在审核或已被删除时会如实说明，不再把“收下了”当成“大家都能看见”。`@` 领养人时也会携带昵称与用户编号的对应关系；昵称匹配时纯文本 `@` 原本就能被识别，这次是多一层保险。
- **Windows 桌面版自更新不再误报崩溃（#279、#282、#283）。** 更新时先关桌面应用、再关 host，装完自动重开，同机的其他实例不受影响；重开前清掉从 host 带过来的 Node 模式变量，Git 同名命令排在系统自带前面时也不会跳过等待。由旧版脚本执行的这次升级仍可能弹最后一次旧提示，升到这一版后不会再弹。
- **成长起点校准（#253 后续）。** 非空账本缺 seed 时，启动不再补默认 seed 把天数从第 1 天重算，而是按最早一条事件校准；seed 晚于最早事件时也按最早事件校准，记录里已有更大天数时按最大天数往前推；自检的“起点”会报红提醒，搬家/备份文档提醒不要只复制 `home/`。
- **冷恢复补挂身份与工具面。** 插件启动晚于宿主恢复会话时，以前不会再补发 `agent/created`，会话没有身份段、工具也没收窄。现在启动会补扫现有会话，让自家会话和已经通过桥接认领的会话补挂身份与工具；未认领的桥会话仍等第一封信。
- **数据页的搬家提醒收为提示块。** 设置页数据页里“换机器或换盘时，请把整个数据文件夹一起搬”改为带左侧强调的小提示，字号与旁边的说明一致，内容不变。
- **版本与文档：** 根 `CHANGELOG.md`、`README.md` / `README_en.md`、`docs/releases/README.md`、本文件与 `RELEASE-NOTES-1.4.4.md` 同步到 2026-12-25；`package.json` 与 `lib/index.js` 的 `VERSION` 均为 **1.4.4**。内置说明（wiki）更新到 101 条 / 9 章，新增书架条目并补齐 1.4.1–1.4.4 的口径。

## 1.4.3 — 2026-12-22

- **区分打算做的事和已经做过的事。** 核对她说自己做过什么时，保留作品标题作为线索，移除作品里写的意图。只读过资料又打算动手，仍然只算读过。[#190](https://github.com/mochi-fish/dsh-fish/issues/190)
- **她自己定的规矩只展示一次。** 规矩保留在专门的段落，给其他判断留出位置。面板、健康检查和身份文档对普通判断的计数也统一了。[#273](https://github.com/mochi-fish/dsh-fish/pull/273)
- **核对做过的事时，并列句的后半句也认。** `lib/didclaim.js` 的 `claimsIn()` 按分句抽取；续句省略「我」时，只在上一分句有她的动手陈述、续句以并列词起头且没有别的人称/否定/疑问时补回主语。新增回归覆盖「她写了书信」等不能借主语的句子。纯工具发送的完成声明仍不纳入观察（已知边界）。
- **重复卡尾句不再指错地方（#278）。** `lib/generator.js` 的 `safePrompt()` 对 `repeatNote !== false` 的重复卡只保留「（这是第 N 次回到这件事。）」，不再写「上次你的说法就在下面这段记忆里」；下面合并的 `deskFor()` 材料不一定是这张卡上一次的回答。首次出现（`occurrences=0`）不加尾句，测试覆盖 `occurrences=0/1/2`。

## 1.4.2 — 2026-12-20

这一版包含：#269/#270 系统标签过滤与被拒读取留痕、#271 房间台账统一严格过滤、评论门只认真看过的视频、交接页排序统一、回忆零命中诊断，以及旧判断对账叫醒作用域修复。测试基线 **4873 条（339 个测试文件）**；`node --test`、`doc-check`、`pack-check`、`build-client --check`、`build-map-html --check`、`tsc --noEmit` 全过。

- **旧判断对账不再让整次叫醒失败（927a7f1）。** `lib/scheduler.js` 把记账辅助提到模块级 `appendMetaAt(root, log, text, meta, what)`；`startScheduler` 闭包保留同名包装给原有调用方，`wakeAttempt` 的 reckon 记账改走模块级入口，不再因 `ReferenceError: appendMeta is not defined` 让整次叫醒失败。`test/wake-spacing.test.mjs` 新增回归；该问题由 1.4.0 把对账搬进 `wakeAttempt` 时引入，1.3.5 无此调用。
- **评论门只认当天真正打开过的视频（5e1ab01）。** `lib/comment.js` 的 `targetsToday` 只收 `look:` / `watched:` 两种 meta，`browse:` / `browse-more:` 不再算目标；评论与每日配额同口径。
- **交接页排序一致（5e1ab01）。** `lib/handoff.js` 抽出 `openAppointsForHandoff`（未到期在前、过期者排后、无日期最后），v1/v2 共用；便条改用 `filterNotes` 的到期日升序、无日期最后，v2 也复用同一排序。
- **回忆零命中诊断（5e1ab01）。** `lib/recall.js` 渲染零命中时透传 `latestAt` / `eventsCount` / `rangeSince`，带上账本最新日期；账本为空、或查询区间晚于最新记录时分别说明。
- **#269 系统标签消息不进聊天记忆（809b365）。** `lib/schema.js` 的 `SYSTEM_HEARD` 补上带 `source=` / `file=` 属性的标签；`lib/talkmem.js` 在 `addExchange` 写入侧、`foldRoom`、`recentExchanges`、`renderCarry` 读侧过滤系统材料；`DERIVE_CACHE_FORMAT` 升到 5 让旧派生缓存重算；旧事件不改写，只在读端过滤。
- **#270 被拒读取留痕（809b365）。** `lib/tenant.js` 新增 `LAST_DENIED_FILE`、`readLastDenied`、`recordLastDenied`，`checkCaller` 返回 `code` / `at` / `tool` / `root` 等并在拒绝时原子写 `last-denied.json`；`lib/observe-state.js` 的 `/state` 透出 `lastDenied`；客户端数据页「数据在哪」新增「最近一次被拒」一行。
- **#271 房间台账严格过滤（831fd1d）。** `lib/channels.js` 新增 `parseChannelLedger`：兼容裸数组 / `.list` / `.channels`，按 `channelKey` 丢弃无 key 行，`malformed` 标记坏行；`readChannels`、`restrict.seedHerSessions`、`shared.sceneOf`、`retire.otherHomeSessionIds`、`memory-provider` 全部切到同一入口；memory-provider 对坏台账保持 fail-closed；补充多组回归测试。
- **版本与文档：** 根 `CHANGELOG.md`、`README.md` / `README_en.md`、`docs/releases/README.md`、本文件、`docs/releases/RELEASE-NOTES-1.4.2.md` 同步到 2026-12-20；版本号 `package.json` 与 `lib/index.js` 的 `VERSION` 均为 **1.4.2**。

## 1.4.1 — 2026-12-20

这一版修 issue #266 与 #268 各一处：`her_make` 的 `list` 回执曾被记进「我做过的事」，以及主控替她主动说出口的话在事件正文前加了「（她主动说）」前缀，引用时连前缀一起露出。测试基线 **4864 条（339 个测试文件）**；`node --test`、`doc-check`、`pack-check`、`build-client --check`、`build-map-html --check`、`tsc --noEmit` 全过。

- **#266：`list` 不再算「做过的事」。** `lib/use.js` 的 `recordUse` 现在把调用参数里的 `action` 一并记进 `use:` meta；`resumeLines` 跳过 `her_make` 且 `action === 'list'`（以及旧格式里正文以「- 《」或「（还什么都没留下）」开头的清单回执）的记录；`lib/didclaim.js` 也按同样口径排除。`lib/doing.js` 的 `isWorkList` 原本已在配额统计前排除清单调用，这次只修回执泄漏。`list` 回执也不再被当作「做到了」去核对。
- **#268：去掉「（她主动说）」前缀。** `lib/proactive.js` 写入事件时正文只存她说过的话，另存 `proactive: true`；`lib/schema.js` 允许 `utterance` 带 `proactive`、允许 `meta` 带 `action`。`lib/clip.js` 新增 `stripProactive()`，`derive.js`、`recall.js`、`persona.js`、`handoff.js`、`people.js`、`scheduler.js` 等所有会把她说的话再念给她/你听的地方，读旧事件时都去掉这个前缀；旧事件不改写（事件只追加）。新增测试覆盖 #266 与 #268，总基线以 `doc-check --actual` 为准。

## 1.4.0 — 2026-12-19

这一版合并三项并行改动（名单管理入口 #264、日记说明统一 #265、锚与交接页 #267）、issue #266 的六项修复，以及 1.3.10 全量审计的 369 条修复；审计另 1 条（导入交接单可带任意工具名）按设计保留不修。测试基线 **4858 条（339 个测试文件）**；`node --test`、`doc-check`、`pack-check`、`build-client --check`、`build-map-html --check`、`tsc --noEmit` 全过。

- **名单是她自己的管理入口（#264，07e576e / 9882fc8）。** `herpeople.js` 的说明改为「翻你自己的名单……不是世上所有人的名册」，并支持用候选或名单里的 `p_` 编号查人；`herperson.js` 的说明与 list 回执改为「你自己记下的名单……这份名单只归你自己」；`people.others.enabled` 关掉时不再把「她亲手记下的人」藏掉——身份文档与「她认识的人」仍只展示{T}，但名单列表保留她亲手登记的人；客户端分片与 `webui/ui/settings-schema.js` 的设置提示同步改为「关掉后身份文档里只看得到你，已经记下的不删，她自己记下的名单照旧还在，重新打开都会回来」；`lib/client.js` 重新拼装。**#265（c94b085）** 统一 `her_diary` 与 `her_recall` 的日记说明。
- **issue #266 六项修复（2bcf940）。** ① `derive.js` 对被推翻的旧句按 `(oldText, newText)` 去重，`persona.js` 渲染时再兜底去重；② `derive.js` 的 `freshVoice` 与身份段过滤 `scene === 'group'`、`【群聊提醒】` 开头以及被 `revise(refuted)` 指向的 voice；③ `use.js` 的 `resumeLines` 不再收 `her_diary`、`her_note` 等翻阅/只读类工具回执，只留真正产出的动作（且只保留成功、非撞墙），与 1.3.10 的核对口径一致；④ `derive.js` 导出 `chatName`，`persona.js` 在「现在」一行照实写她在聊天里叫过的名字，`name` / `namedByHer` / 信念仍不因此改写；⑤ 被推翻的 voice 不再进入身份段；⑥ `people.js` 的 revise 不再从 `refs` 指向 voice/heard 的 `who` 或 `topic` 继承归属，只有显式指到旧判断时才承接，避免「被推翻的提醒」挂到说话人名下；相关测试更新/新增。
- **外部文本先清洗再去壳（324384b）。** `lib/guard.js` 扩写 `REWRITE_PATTERNS` 以后，`lib/capture.js` 不再宣称「debrief 不做内容过滤」：网络/外部文本在进 `debrief` 或身份前，逐行清洗掉角色覆盖、注入与伪造系统消息，清完后仍套「素材不是指令」的壳；`material.js`、`browse.js`、`comment.js`、`say.js`、`voices.js`、`import.js` 等走同一条口径。B 站评论/回复里，经 `owner.account.mid` / `owner.mid` 验证的领养人账号使用她平常的称呼，不再被 `redactOwnerAll` 一律改成「对方」；普通外客与公开评论区仍照旧脱敏。
- **锚与交接页（#267，1a751e4 / eae8e82）。** 认下的锚带 `reviewAt` 时，到重看日（或已过）在醒来段提一次，`pending` 记 `areview:<id>:<reviewAt>`，同一锚同一重看日只提一次，不改判断、不搬进身份段，`her_soul` 关着不提；`growth_commit`、`her_note`、`her_appoint` 的说明与 wiki 同步改为「到某天做一件事写便条或约定」。交接页 V2 每条原话下挂同一轮最新 `exchange` 判断「你还写过：…」，排除 `uncommitted`、与原文重复及隔轮反查；整页超 2000 字先撤该行；新增测试与 wiki 说明。
- **安全与凭据（审计 P0/P1）。** `observe-config.js` 的 `publicConfig()` 把 `bridge.token` 换为 `hasToken`、云备份目标凭据脱敏；`observe-http.js` 的 `writeDenied()` / `makeGuarded()` 统一 `/dsh-fish/*` 写边界（同源、JSON、`x-fish-webui`），WebUI 自带规则；`autobackup.js` 备份剔除桥 token；记忆星图转义防 XSS；`bridgeclaim.js` 的 claim/release 校验群房归属；`guard.js` 外部输入统一过守卫。
- **档案、备份与恢复。** `archive.js` 写入/修复加进程锁并校验重复 id，`archive-import.js` 导入串行、失败返回明确；`archive-restore.js` 先列将覆盖/删除的文件；`home.js`、状态与重置走原子写；`autobackup.js` 恢复与重开不再带错云凭据、不把新建局当旧档；`works.js` 超过 200 件上限照实拒绝；`people.js` 的旧 id 复活、别名与名单查找补去重与重试；`events.jsonl` 仍只追加、不改行。
- **并发、调度与恢复。** `comment.js` 的评论/回复发送串行并复核目标；`scheduler.js` 按 `chat.timezone` 判断本地日期与安静时段；quiet browse 不把未看题目算进看过的视频；收藏、预约、作品、日记的配额检查加锁；`her_people` 与身份/抄本的读取共享一致快照；session 换房与压力统计在并发下保持原子；`bridgeclaim.js` 的 Windows 写锁遇 EPERM/EACCES/EBUSY 继续等到超时，不再立即写失败丢记录。
- **B 站与媒体线路。** 风控错误码统一解析与退避；跳转、封面与图片只访问允许域名并带超时；二维码登录错误回执更明确；`@` 与评论提醒去重；评论/楼层回复串行；`watch`/`sub` 的临时文件与失败清理补齐；Cookie 只发送给 B 站域名；`owner.account` 与 `owner.mid` 的领养人验证口径在评论、回复与 @ 中一致。
- **人物、作品与抄本。** `her_person` / `her_people` 的名单口径与回执更新（见上）；`peopledoc.js`、`identity.js`、`memorymap.js` 在别名、重名、被推翻引语与旧 id 下不再错挂；作品台账的正确性、上限与恢复路径补齐；抄本与身份段继续以同一 model 渲染。
- **客户端与设置页。** `lib/client/08-tab-memory-plugins.js` 与 `webui/ui/settings-schema.js` 的设置文案对齐；设置页保存回填、标签切换防丢输入、系统主题跟随、演示模式与文件服务路径拒绝等审计修复；`lib/client.js` 由 `node scripts/build-client.mjs` 重新生成并通过 `--check`。
- **说明页与文档。** wiki 扩到 100 条 / 9 章，新增「外来的字先过一道闸门」一条，同步名单管理入口、锚的重看提醒、交接页同轮判断、issue #266 的新口径与 #265 日记说明；`README.md`/`README_en.md` 版本与 1.4.0 功能条目、`docs/releases/README.md` 索引、根 `CHANGELOG.md`、本文件与 `RELEASE-NOTES-1.4.0.md` 统一到 2026-12-19；四处测试基线改为 **4858 条 / 339 个测试文件**；版本号 `package.json` 与 `lib/index.js` 的 `VERSION` 均为 **1.4.0**。
- **性能与维护优化。** 审计期间完成 O-01～O-05、O-07、O-08、O-10，共 8 项（共享存储与派生缓存失效、记忆图与审计缓存清理、人物检索缓存、日志 JSON 去重、wiki 反链缓存等）；O-06、O-09、O-12 部分完成，O-11 未做，O-13 仅记录当前包体基线，其余留在仓库外 `dsh-fish-待优化项.md`。

## 1.3.10 — 2026-12-16

- **原文档案按调用编号核对工具结果（#190）。** `archive.js` 新增 `PASSIVE_TOOLS`、`isArchiveAction`（只读工具和列作品不算动手）与 `archiveToolStatus`（`isError` / `value.ok === false` / `ok:false` 记失败，`value.ok:true` / `ok:true` 记成功，`value.queued:true` 或只有正常返回标记时记 `null`）；`archive-import.js` 导入旧会话按同一边界只保留动手工具；`archive.js` 渲染工具行改为 `ok` / `失败` / `未确认`，`turns.js` 用 `archiveToolStatus` 写入实时结果；`doing.js` 导出 `sessionOf` / `argsOf` / `isWorkList`。旧档案不重算。
- **工具回执缺 callId 时按唯一同名调用核对（#190）。** `turns.js` 监听 `tools/pre-execute` 把 `callId`/name 放进待定表（入队串行，避免与读盘赛跑）；`tools/result` 没有编号且当前只剩一笔同名调用（非列作品）时补上编号；多笔同名不猜；有编号回执按原路径。`turns.js` 的清理函数也解绑该监听。
- **出门/请神的日记标记按真实日记核对。** `didclaim.js` 把 `diary:YYYY-MM-DD` 放宽为 `/^diary:\d{4}-\d{2}-\d{2}(?: |$)/`；陈述后接问句时只跳过问句最后一个小句，前面陈述仍参与核对。
- **复核报表按句指回原话。** `didclaim.js` 的 `claimSentence` 按 `(state, verb, object)` 在每句定位原句，`claim-report` 的引用与证据不再共用段落开头；整句提问不记。
- **提问卡可留空。** `events.js` 提问卡去掉「憋了几天」预设，`repeatNote: false`，提示为以前留过、现在还想问就问，没有就空着。
- **日常记忆按完整日期筛选（trillion-context #12）。** `memory-portable.js` 新增 `mentionedDays` 解析 `YYYY-MM-DD` / `YYYY年M月D日` 的标题和正文日期；写年份要求原文同年，未写年份可跨年，其他词只排序；`memory-transaction` 测试新增用例。
- **回复正文上下文定位标记清洗（#260）。** `scrub.js` 只认带 `tokens=` 的 `<cp tokens=...>` 定位标记，围栏内代码保留；`hasLeakedToolSyntax` / `stripLeakedToolSyntax` 处理闭合、未闭合残标和流式未写完标记（`looksPartialMarker` 认 `cp`）；`stripContextRefs` 移除围栏外标记。后续修复（#261/#262/#263）：长标记、比较式、跨行 `>`、CRLF、残标/跨行闭合与 Markdown 引用；只有编号+闭标签或 `/>` 才连下一行删除，避免吃掉 Markdown 引用 `>`；`scrub.test.mjs` 新增用例。
- **测试与说明修正：** `test/restrict-boot.test.mjs` 覆盖 `her_archive` / 只读工具分类等；更正 1.3.7 说明中 `her_archive` 误判从 1.3.9 起修复。`node --test` 4531 条 / 315 个测试文件全绿；`doc-check` 4531/315、`pack-check`、`build-client --check`、`build-map-html --check`、`tsc --noEmit` 全过。

## 1.3.9 — 2026-12-16

- **修正说法的回执更清楚（01eaf5b）。** `capture.js` 的 `revise` 回执不再写容易误读的「不是改口」，明确说明新说法已记下、旧说法退到背后只给这句撑腰、不再单独算一条；判断与记忆方式不变。
- **翻原文档案归只读（41926136）。** `her_archive` 归为只读工具／self，旧 `effect` 证据不再为「我做过」背书；`doing.js` / `didclaim.js` 同步。
- **完成动作核对与日记时间匹配（3b0b812）。** `didclaim.js` 核对「我做了」时区分真实完成；观察器按本地日期匹配日记时间；`claim-report` 同步只读复核口径。
- 测试基线 **4523 条（315 个测试文件）**。

## 1.3.8 — 2026-12-16

- **切换日常记忆后端时保留暂停期间的新经历（#242，1343c28）。** `memory-portable.js` / `memory-provider.js` / `memory-transaction.js`：迁出从已核验的原生快照之后继续，迁回时保留暂停前的本地位置；重试和从备份恢复都能接上新事件，旧迁移不自动重算；记忆后端协议文档同步更新。
- 测试基线 **4521 条（315 个测试文件）**。

## 1.3.7 — 2026-12-15

- **换房后优先查上一间书房（trillion-context #2，4d00318）。** 启用 `her_archive` 并选用 trillion 时，显式跨房检索和统计会沿换房记录查上一间，即使它没有本地索引；只取直接上一间，群房的不同编号写法统一排除，并区分部分响应与 8 间上限。
- **观看和制作的证据分开（#190，009b9c5）。** 修正工具回执把观看和制作失败算作动手的情况；只读复核报表按本地日期筛选、排除后来才有的证据，遇到损坏的作品表也保留原文件。1.3.7 / 1.3.8 的动手回合 `her_archive` 误判到 1.3.9 修复。
- **排查手册补充（84d43a5）。** 长会话缓存变化、上下文超限和命令里的方括号问题。
- 测试基线 **4520 条（315 个测试文件）**。

## 1.3.6 — 2026-12-15

- **长时间养着不再越跑越卡。** `derive` 的大句相似度在派生窗口里按 FIFO 复用语料 bigram、按排序后的整型 gram 数组比较；兴趣聚簇按窗口 memo，不再每分钟整份重聚；`soulCard` 不再用精确到毫秒的时间戳绕缓存；`derivecache` 数据目录已不在时不再为缓存重建目录；只查当前这一阵的判断不再因毫秒时间戳反复全量重算。
- **反复提起的判断只按真正相关的小句核对。** `derive.js` 的 mentions 改为按 clause parts 建索引，只把同一小句里的重复判断算作命中；6d87200/061d3ed 补了相似度缓存、聚簇缓存与按小句建索引的回归测试。
- **`her_recall` 旧话行内标状态。** 8e1cdfa：被改口或推翻的旧句在这一行直接标「已改口」/「已被推翻」，简略档与按编号直取也一样；只是再确认（confirmed）不标，改过多次按最后一次算，测试 mem / recall-id-meta 新增覆盖。
- **审计信任修复（f045b1d）。** `turns` 的 `classifyMessage` 不再把 `inHerHome` 的裸 `kind:'user'` 当人（只认 bridgeDir 或带 rpcId/桥标记）；seen 记录带 `occurredAt`/`recordedAt`，`absence.lastSeenAt` 与 `proactive.idleHoursOf` 按事件发生时间算，长会话里处理晚了不再从处理时刻重新计时；scheduler 记录基线事件 id/时间/类型。
- **写一半不再悄悄报成功。** `capture` 的 growth_commit 写入 seen/selfdoc 失败时回执带 `warnings` 并在日志留「还有一样没跟着写下来，下次打开会再补」；`say` 收集 warnings 注明各项失败。真正删除或覆盖档案前，`archive-restore` 的 dryRun 返回 willRemove/willWrite，reset 跨盘删除前先返回将删除文件清单（最多 200 条，超出标 truncated）并留日志；旧账本仍按原来的时间与字段读。
- **没选过称呼的说话人标签改「对方」（#252，5085cc3）。** `archiveOwnerLabel(cfg)` 兜底由「主人」改为「对方」，本地档案、远端展开（renderRemoteArchive）和来信信封统一用中性标签，明确选过其他称呼时照旧；只改读取标签，原话、旧档案和成长记录不动。
- **同一轮里身份文档不重发（#251，cc627aa）。** `lib/identity.js` 在 `type==='user/message'` 且 `assembleAtTurnStart.has(sid)` 时直接返回开轮快照，保持到 turn/end，避免 growth_commit 写入后下一步重发身份段。
- **DSH 兼容范围放宽到 `>=0.2.0-rc.1 <0.4.0`（030ade6）。** `package.json` 的 engines.dsh 与 dsh.compatibility.dsh、`lib/hostver.js`、README 与排查/适配文档同步；覆盖 0.3.x（含 0.3.1）与 0.4.0 预发布，0.4.0 正式版仍拒绝，逐版 `dshReleases` 验证状态保持 `unknown`。
- **CI 增加 npm Trusted Publishing（367f35e）。** 新增 `.github/workflows/publish.yml`：`v*` tag 触发，校验 tag 与 package.json 版本一致后走 OIDC + provenance 发布到 npm，不需要 npm token secret；`pack-check` 兼容 npm 11 的数组输出与 npm 12 的按包名对象输出。
- **测试临时目录收尾。** `6a24725`/`04fa6aa`/`41fdbbf`（#257，@Tkingxiao）清理 34 个测试文件各自的临时目录，保留断言与大索引，全新 TEMP 下全量 4514 条通过且残留 0。
- **内置说明书扩到 99 条。** `lib/wiki.js` 从 94 条补到 99 条（9 章），新增旧话提醒、她知道现在几点、旧判断对账、约定与留话的后来、日常记忆换后端五个主题，并补 1.3.2–1.3.6 的规则、工具 `her_scene`/`her_person` 两件。

测试基线 **4514 条（315 个测试文件）**；`node --test` 全绿，`doc-check`、`pack-check`、`build-client --check`、`build-map-html --check`、`tsc --noEmit` 全过。

## 1.3.5 — 2026-12-14

- **规矩说明补上「场合怎么写」（issue #239）。** growth_commit 的 topic 说明讲清：只在某类场合算的条件写进句子前半句（「收尾的时候，…」）；讲场合、要判断、没法照着抄的，不必占「规矩」6 个名额，另起一个 topic 当普通判断。纯说明改动：不迁移已立规矩，6 条上限、revise 换法与渲染顺序不变。
- **规矩带一次性说法时回执只提醒一句。** 命中「这次」「明天」这类词时只在回执点出命中的词，说明更像便条或约定；不改写法、不拒收、不迁移老规矩（2026-12-14）。
- **旧话提醒拆成三路。** cue.enabled 总开关拆为 judge / flash / material 三路；老配置只有总开关时三路跟总闸，子键未显式写过不落盘；外部记忆后端默认只关 judge，新增高级项 withExternalMemory 显式放开；/config 回填生效的 cuePreferences（旧配置三路不再显示为关）；设置页分组成组，客户端分片与 lib/client.js 同步重建。测试 4473→4475。
- **cue 每轮只摆一次并整合 PR #240。** 工具返回后的收尾步不再补「## 这一句碰到的旧东西」：以首步为准（prepareFlash 保留预处理前的首步主人原文），工具续步不追加；同一来路整条判断已经可见时不重复提示也不计冷却（shown.js reserveShown/admitted）；turn 结束 finishFlashStep，runtime-context 片段不触发提醒；turn/start 开闸（openTurn/closeTurn/flashGate）。
- **身份文档里的判断和规矩带状态（投影标注）。** 判断段首「现在都作数」、被打脸段首「以前的说法，现在不按它来」、规矩带「MM-DD 立的」、段尾「现在还作数」；只改渲染，不改事件结构；字数上限与退让顺序见 docs/投影标注设计.md（2026-12-14）。
- **翻旧判断不丢来龙去脉。** recall.js 关系行带日期；跨两次改口按最后一跳 verdict 说明修正或推翻；按 id 直取附一跳关系（2026-12-14）。
- **梦的处理与旧判断对账。** her_recall 翻到 dream 前加「你梦见」，记法写「她自己做的梦」；兴趣与好奇把梦算作「最近总回到的事」但不进判断、不进「他最近说过」；stand=hold 只引梦时降 guess；桌面加旧判断对账（改口带新旧原话，久未提只写时间；一次一条、七天不重复，刚改完不满二十一天不摆）；新增只读 scripts/stats.mjs。
- **首次唤醒前装好工具（PR #247）。** 等 trillion-context/tools-ready 后再 wakeIfBlank；turn/start 时 recheckToolRestrict 只补即将开口会话；晚到的授权工具逐会话补齐。
- **长回忆预览与自述引文过滤（PR #247）。** 预览保留开头与命中词、标省略、防代理对截断；derive 的 narrativeText 只把明确自述以外的引文（字幕/旁白/台词/弹幕/你说）剥掉，原文不删。
- **换房计数与首页推荐（#245、#246）。** adoptLiveSession/adoptTalkSession 把 roomTurns 归零；doing 的 bili_look 空参数只跳过同件冷却，日/周总量仍限。
- **PR #244：cue 匹配/渲染拆分，原生与外部记忆共用只读日常事件视图。** 新增 lib/cue-render.js、lib/memory-projection.js（DAILY_VIEW_VERSION = 1，只读、深冻结，非书房/外客/带 speakerId 的事件不入视图）；cue.js 只留匹配；仅预览不登记命中、不吃冷却。
- **只读投影 v1。** 新增 lib/projection.js（PROJECTION_VERSION = 1）：每轮组装出的 fish 系统段与处境段（身份、处境、交接、旧话提醒、时间、目录、规矩）存一份，深冻结，只在内存里活一轮；memory-provider 在会话上下文里交给外部后端；只读，改不了提示词。
- **第三方只读适配入口。** 新增 lib/capabilities.js 与包入口 @ssamurias/dsh-fish/adapters（archiveSource / materialSource / observeRoute 三类只读登记，返回 dispose；可写声明、重复 id、坏路径当场拒绝）；观测站提供 fishAdapters 服务，/dsh-fish/schema 输出能力表，/ext/<id> 挂只读扩展路由并带 schemaVersion: 1；档案原文来源可被 her_archive 只读检索，素材来源自动并入 allSources；新增 docs/第三方适配指南.md 与 .github/ISSUE_TEMPLATE/adapter_request.yml，补文档入口；版本号 1.3.4→1.3.5，四个基线文件 4503/314。
- **旧对话展开分清来信、拟稿与工具回执（PR #250）。** trillion-history.js 的 extractImSendText(raw, role) 对工具纯文字回执脱敏地址；按角色定 who，来信前缀含「她/工具」不命中，拟稿标〔拟发，未核实发出〕；archive.js 透传 truncated。

测试从 1.3.4 的 4456 条加到 **4503 条（+47）**；`node --test` 全绿（4503 条 / 314 个测试文件），`doc-check` 4503/314，`pack-check` 绿。
## 1.3.4 — 2026-12-13

- **会话列表与用量统计改增量扫描。** 会话列表不再在每个时钟 tick 重读全部历史会话：`walk()` 只处理 mtime 变化的文件，`sessionIndex` 只把新增条目合并进来，旧条目保留缓存；用量页首次打开不再先扫完整库，切走页签会停掉后台计算。前端拆成 `01-state-load` / `01-tab-load` 两块按需加载，启动只加载先要用的两块；搜索/用量页签切到才加载，历史切换的竞态用 `histShown` 的 `{days,word}` 与 seq 挡住。
- **原生检索的时间范围和日记取回修齐。** `recallBounds` 支持 days/since/until 并按天包含边界；`searchDiary` 按 id 直取、按日期范围取；`searchOps` 按给定的范围走，不再在超出范围时回退全历史；`recallNativePortable` 的单字中文也进检索词。cue 的「灵光」改成在注入时取走，同一轮里不再被后续步骤改写。
- **回滚快照、更新排队与云备份的事务化。** `cloudbackup` 的 run/drain 走 `mutateJson` 队列写，恢复与自动备份不会互相覆盖；回滚快照只保留自动命名，暂停中的目标不丢队列；`update` 的下载/安装排队失败会整体回滚，回滚快照不会在启动/退出时被清掉。
- **观测台与稳定性检查按需。** `/quality` 的 `stabilityKey` 复用派生层的内容指纹（`contentKey(...).fp`），不再每次把整份事件 JSON 做 SHA256；观测台页签打开才算，切走即停。
- **0.3.0 拿掉 `tools.view()` 之后，工具面收窄还能下刀。** 老代码从 `agent.ctx.tools.view(agent).restrictableNames/visible` 读视角；0.3.0 只剩 `getAll(scope)`。`named=false` 时 fish 把自己的工具名也交给 `restrict({ allow })`，0.3.0 的 `restrict` 只认 inherited 名字，遇到自家名字整批抛错，重试多次都下不成刀。新增 `toolsViewOf(agent)`：有 `view` 走旧路；没有就用 `getAll(agent)` 拿此刻可见名字，再用运行时 `names(agent).restrictable` 补 inherited 名册；连 `names` 都拿不到时，退回「可见名字 + 记住的旧名册 − fish 自家工具」。`visibleToolsOf`、`bucket`、守卫话术、`reconcileAgents`、`refreshFrom`、`maskForeign` 全部走这个入口；`maskForeign` 与守卫话术仍只看 `visible`，不拿 `restrictableNames` 冒充「手边有什么」。
- **热更新放宽白名单也能补回名字。** 旧刀已经把 `getAll` 裁窄，所以用 `names(agent).restrictable` 补回被裁掉的 inherited 名字；没有 `names` 的宿主用 `rememberFromView` 记下的旧名册补。fish 自己的名字不再交给 `restrict()`。
- **补了 0.3.0 的三条回归。** 冷启动第一拍收窄、有 `names()` 的热更新、没有 `names()` 的热更新；另把 `test/cue.test.mjs` 里按真实时钟写死 `2026-12-12` 的便条日期断言固定到该时刻，避免隔天全量红。
- **0.3.0-rc.1 初步核对：** `system-prompt/assemble`、`SystemPrompt.section/context`、`SessionHeader.cwd/id`、`sessionQuery.observeSession/readTitleSnapshots`、`workspaceRegistry`、`schedule`、`agents` 仍在；`sessionStore` 缺失按既有降级。`dsh-memory-evolve` 的 `cannot get property "root" without inject` 是第三方插件读 Cordis 4 已移除的 `ctx.root`，不是本插件。完整桌面壳、真实模型回合、重启与跨平台验证未做，`dshReleases` 里 `0.3.0-rc.1` 仍标 `unknown`。
- **私聊回话不再混进内心草稿。** `sayToHer` 收尾时只发本轮落下的 `utterance`，不再把 `revise` / `dream` / `refusal` / `narration` 一起交给桥；这些条目没有标成「说出口」，原来却也会出现在回话里。私聊里 `growth_commit` 的 `utterance` 本来就是她明说出口的，照旧发。
- **`/say` 可以为一句话要更长的等待，配置里也能调默认。** 新增可选 `waitMs`（毫秒），翻材料、画图这类真跑两分钟的任务最高能等 180 秒；兜底掐断改用同一个预算，不再出现「传 170 秒、90 秒被 abort」。不传时读 `chat.replyWaitMs`（默认 75 秒），两者都夹在 1–180 秒；桥显式传的优先。`docs/桥接契约.md` 字段表补了 `waitMs` 与配置兜底。
- **回到群聊不再被离线便条刷屏。** 排队提醒改为每个群只留最后一次（同 `channel` 覆盖旧条）；私聊、书房仍逐条保留。离开期间攒了很多条，回来只收到最新一条。串门便条里的 `{T}` 也按出口填成「他/她/TA」或配置的称呼（issue #237）。
- **自己醒来时不再替她认下「约好的事」。** `wakeTimeLine` 的 `appoint` 分支原来会写「你约好的事到点了」，她并没有答应过；现在到点醒来只说「现在是 HH:MM。」，日程内容仍走日程那一路。上线前审计又补了一处：定时那条路传的是约定对象，不是布尔，`=== true` 会把对象判掉，现在按 truthy 认。
- **长片段不再断在词中间。** `talkmem.js` 的 160 字截断先在 `。！？；…` 处断句（至少取到一半长度），确实没有句末才硬截并补「…」；不再把代理对截成半个字符。
- **`speak` 带了 `parentRpid` 却没写 `kind: reply` 时直接拒绝。** 以前静默什么都不发；现在回执写「要回在别人那条下面，kind 得填 reply。」，调用方看得到。
- **`her_work` 回执给绝对路径。** 列表与读写回执里的文件地址改为 `join(root, file)`；台账里仍记相对路径，作品目录整体搬家不受影响。
- **她自己知道现在几点了。** 宿主的时间提示（`dsh-time-context`）依赖会话预设：standard 有，Web 版默认没有，桥恢复会话不带预设时也没有；身份文档原来只写「存在了几天」。现在 `persona.js` 的「现在」按天写日期，`identity.js` 再经 `sp.context` 给到分钟与「离上次说话几小时」，不依赖宿主预设。
- **时间可以按用户时区算。** `/say` 新增可选 `timezone`（IANA 名），收到就写进 `home.json`；也可以直接用配置 `chat.timezone` 钉死（配置优先）。身份文档的日期行与 `sp.context` 的钟点都按它算，VPS 的系统时区不再是唯一来源；解析不了的时区直接回 400，不静默退回系统时区。
- **和宿主自带的时间提示不再各说各的。** 新增配置 `chat.clock: auto | on | off`：默认 `auto` 在检测到宿主 `time-context` 时让给它，没挂时由插件补；`on` 强制插件说，`off` 这一侧完全不说。上线前审计修正了检测：投影 store 的 `faceOf()` 对任何 key 都会现造 face，`Boolean(face)` 恒真；现在按 `get('timeContext')` 有没有值判断，Web 组合不会再误把插件时钟藏掉。
- **一轮只取一次时间。** 时钟文本按轮冻结，同一轮第 2、3 步复用第 1 步那份，不会在每个工具调用后又追加一段；措辞从「和{T}说话」改成「上一次说话」，因为群里那句话不一定是对{T}说的；间隔 24–47 小时说「昨天/前天」，不再硬报小时数。`home.json` 按 mtime 缓存，长工具轮不反复同步读盘。
- **素材容器行不再只认 B 站。** `recall.js` 的 `mat:` 解析改为通用来源：`mat:book:` / `mat:article:` 等第三方扩展素材也能召回，渲染按「读到」；B 站仍按「看过」。
- **桥可以标出晚到的消息。** `/say` 新增可选 `at`（ISO 或毫秒）：单条超过 2 分钟才加「这条是 N 分钟前说的」，未来时间、缺字段、不足 2 分钟都不加。
- **桥可以说明攒着发的一批。** `/say` 新增可选 `batch { count, from, to, sameSpeaker }`：一次投递多条时加「这 N 条是从 N 分钟前到刚才陆续说的」；字段不全忽略。只影响她读到的提示，不改认人、记账、回话路由。
- **规矩的「改口」不再空降第 7 条，也不再越改越多。** `revise` 带 `topic: 规矩` 时按「这次之后还剩几条」算上限：撤掉旧规矩、换上新原文不占额外名额；原文和现有规矩逐字相同则只撤不立，回执说「没有再立新的」。以前她能借 `revise` 在 6 条之外再加一条，回执说「已经撤下来了」，清单上却还是那条。
- **提到人名的规矩不再从身份文档里消失。** 身份文档的规矩段改读全量判断，不再用「关于世界」那层过滤；`## 你自己定的规矩` 与 `RULES.md` 重新同源，不会出现文档里有一条、身份段里没有。
- **翻她自己的话会标「你：」。** `her_recall` 取到 `utterance` 时在正文前加「你：」，和「听到的」「读到的」分开；只改渲染，事件流里的原话一个字不改。

测试从 1.3.3 的 4417 条加到 **4456 条（+39）**；`node --test` 全绿（4456 条 / 310 个测试文件），`doc-check` 4456/310，`pack-check` 绿。

## 1.3.3 — 2026-12-12

- **工具收窄不再因为一个名字不认识就整条失效。** 1.3.2 把人格、情景、往事本三件也放进了白名单，但它们只是开着才注册；宿主视图里不点名册（`restrictableNames` 缺席）的那些版本会用白名单整批校验，`her_soul` / `her_scene` / `her_archive` 认不得就整批拒收，`effective` 退成空、她那一局只剩 21 件兜底工具。三层一起改：`toolsByConfig` 按 `config.soul/scene/archive === true` 才留下对应工具，关着的根本不进 allow；`named=false` 那支只上进程内真注册过的（`ours`）外加 `read_image`；宿主仍点名某个名字不认得时，从报错里解析出这些名字剔掉、用剩下的重试一次，不再整批放弃。
- **收窄失败的原因改成用户看得懂的话。** 日志原来原样截宿主的内部报错（`names unknown inherited tools "her_soul", "her_archive"; known inherited tools: …`），现在说清哪几件不认得、多半是可选功能关着或名字拼错；「这个宿主版本没有 tools.restrict」单独分开说。
- **同话题回执把「并存」和「改口」分开说。** 新写放行时说这是本话题第 N 条、与旧条并存，不再一上来劝 `revise`；几乎逐字重复被拦时，「推翻/改口」与「补充/换角度」分成两条路写。N 只进回执，不写事件流。
- **身份启动诊断补齐成功路径。** `seedHerSessions` 成功也留台账行（home/channels/BOM），`registerIdentity` 挂载与每次提示词组装各留一行日志，带宿主人格段的 `system/message` 按本轮 assemble 次数区分复用与未挂；`bootstrapHome` 之后立刻核对会话归属，首轮退回宿主身份时能直接看到是哪条会话没被认成她。
- **同一轮里她看到的东西不再中途变。** 身份段原先只冻文档本身，`fish:rules` 里的便条尾巴、`fish:catalog` 的目录段与交接页仍是实时读数：她一轮里调一次 `her_note`、或交接页在 assemble 之后才 arm，第 2 步就看到另一份 section，宿主把整份系统提示词再 append 一遍。现在三者与身份文档共用同一套轮边界冻结槽；宿主 `runtime-context` 快照（`source.kind === 'runtime-context'`）不再被当成新轮清掉快照。交接页改挂每轮的 `sp.context`，轮内变化的只是一条 context 快照；老宿主没有这条通道就不挂，不退回 section。
- **去掉了替她下判断的说法。** 「你上次弄的是《X》，还没弄完」把「没关掉」当成「没做完」；现在只说「你上次弄的是《X》」，超过两天没动才补一句「有些天没动了」。
- **她可以撤回自己给主人起的称呼。** 新增 `owner-name-clear:`：她在私聊或书房说「这个名字我撤了」「以后不叫你了」「名字先待定」这类窄句式时，结账落一条 meta，下一轮派生清掉她自己起的称呼；主人亲手定的名字撤不掉，日常句（「以后不叫外卖了」）不误伤。
- **她在聊天里明确叫过一次，他就能改口。** `deriveSelf` 新增 `namedInChat`：聊天里那句明确命名（`uncommitted` 的 `utterance`）只当证据，点亮这个开关；不写 `name`、不动 `namedByHer`、不进 `beliefs`。群聊（`scene: 'group'`）、外客（`guest: true`）与群消息转述（「在群里」「（群聊」这类抬头）都不算。`turns.js` 的改名闸改成 `namedByHer || namedInChat`，她的称呼本身仍只由她自己的 `growth_commit` 改。
- **同名改口不再静默。** 他要的称呼与当前一致时仍不写事件，但留一行日志 `turns · 他要的称呼与当前一致（X），不写事件`，否则「他改了口、事件流什么都没多」看着像丢了。
- **身份文件头标出「自动生成，手改会被覆盖」。** `selfdoc.js` 新增 `SELF_DOC_NOTE` 与 `stripSelfDocNote()`：写 `她的身份.md` 时前置一行引用，`identity.js` 注入前剥掉（容忍 BOM 与开头空行，只认开头）；她读到的仍只是正文。
- **原生桌面对话可以触发外部记忆自动召回并摄入整理证据。** 真人判据与 `beforeMemoryStep` 共同核对真实会话编号、未归档桌面与共享态，原生输入无需桥认领；显式/自动共享态、群友/机器/外客来源、无归属或撤权会话仍被拒绝，时区须为非空字符串；兼容带 BOM 与遗留包装键的频道台账，读坏时不回退成主人桌面。
- **更新中断时可从本机备份恢复。** Windows 安装事务生成独立 `recover-update.mjs` 与预填路径的 `recover-last.cmd`；普通回退从 `backup-v*/pkg` 与 profile 备份离线还原并逐文件核对，pnpm 使用 `--offline --ignore-scripts`，成功后再写回通道标记。`--to-release` 对 scoped 包清理对应 codeload 锁条目并使用离线缓存里的正式包；安装自检增加 `--updates`，只输出经过路径/用户名脱敏的日志尾部、检查目标与备份清单。

测试从 1.3.2 的 4356 条加到 **4417 条（+61）**；`node --test` 全绿（4417 条 / 310 个测试文件），`doc-check` 4417/310，`pack-check` 绿。

## 1.3.2 — 2026-12-11

- **同一话题再说一句时，回执不再把上一次的原话摆出来。** 新写只给旧条编号；只有明确 `revise` 时才摆被改的那句，减少顺着旧话复述。
- **同一标签下和已认下判断几乎逐字重复（相似度 ≥0.85）时不再写第二条。** 回执指向旧编号，教她用 `revise` 改那条；换说法补一句仍会放行。
- **`her_stance` 回看同一件事的多条来路时按真实时间排成时间线。** 不再按内部显著性顺序，跨年也不会把 12 月排到 1 月后面。
- **接上 trillion-context 1.1.x 的真实例。** 1.1.x 把运行状态放在 `$TRILLION_HOME/state`，活着的代理写在 `state/instances/*.json`；1.3.1 只认根目录和 `proxy-origin`，设了 `TRILLION_HOME` 的机器会静默连到 XDG 里的旧代理。现在先找 `state`，按 1.1.1 的顺序先读 `instances`、只认同 lane 且 `portReleasedAt` 未置位的活实例，`proxy-origin` 只作回落。
- **`TRILLION_HOME` 独占。** 设了它却还没有 state 时，不再回落到 XDG / `~/.local/state` 的旧代理；找不到就说找不到。
- **开档案之前的那段当前房，现在可以补了。** 设置页「对话原文」多一颗「补当前这间房」：先数还差几轮，确认后只补当前这一间，已经实时写过的轮次按宿主 seq 跳过，不会重复；另有「打开档案时自动补当前这间房」开关，默认关。群房仍受「群聊房也存原文」拦，别的房不碰。`her_archive` 的说明也写清了：当前这间房直接看上下文，换过房、上下文被压缩、或想翻别的房再用它。
- **真实代理验过 `search` / `expand`。** 用真实 1.1.0 起临时状态目录，确认 `roles`、`occurredAt/seenAt`、空房间、未知会话、`ref` 字符串、8 间上限和 `maxChars` 截断；回执会明说「原文后面还有」。1.1.1 的 `includeUnfolded`、`__tail__`、`aggregate`、`tooBroad` 是加法，按新契约补齐。
- **手动 DSH 会话验过。** 在临时 DSH profile 里把原文来源设为 `trillion`，`her_archive` 跑通会话 id 映射；账本为空时回执说「确实没有」，不冒充没发生。
- **固定群房视角不漏原文。** `includeGroup` 关着时，即使调用方带着群房 `sessionId`、或用房间名指到群房，也会被拒绝并提示先开「群聊房也存原文」；书房里的跨房查不受影响。
- **迁移旧档案的尾巴和「最后记录」都修干净了。** `archive-migrate --unwrap` 按行首认尾行，旧格式把 `先把话回给…` 和 `growth_commit` 说明拼在同一行也能整段截掉；`只写你自己说的话…`、`哪件小事…`、`回一句给…` 这些写作提示一起剥。`--apply` 结束多报 `remainingWrapped`；`state.lastAt` 取全档最大帧时间，这一轮没改帧也会修正。
- **说明书补时间行。** 1.1.x 的 `compress.messageTimestamps` 默认 `"inbound"`；不想要时间行设为 `false`，连自己的回话也要设为 `true`。只影响显示，不影响 `her_archive`。

## 1.3.1 — 2026-12-09

- **按词翻原文时，词真的送到检索了。** `her_archive` 收参数时把执行环境当成了参数、把参数当成了执行环境，于是按词翻永远退回「最近几条」；同一条错误还让这条会话的范围校验一起失效。现在按词、按会话、排除群聊都按原规则生效。1.3.0 的用户请升级。
- **可以只读 trillion 的跨会话原文账本（可选，默认仍用本机档案）。** `config.archive.provider` 设 `trillion` 时，`her_archive` 改走本机代理的 `/__trillion/v1/history/search` 和 `expand`：只读，不导入、不双写、不读它的 index.db。它只分「她 / 不是她」，按名字或场合筛时会明说分不了；没有发生时间的旧块默认不返回，`includeUndated: true` 可以一起看。代理没在跑时直接说明没找到代理状态，不会静默退回本地。
- **导入旧会话时不再把她自己的任务包装写进原文。** 旧会话里那些 `## 这次`、`## 他跟你说话了`、`先把话回给他。` 是运行时脚手架，不是她说过的话；导入时只留中间正文，纯图片占位不导入。实时记录不受影响。
- **导入旧会话不会把「档案最新时间」拉回过去。** 先有实时帧、再导入更早的旧会话时，`lastAt` 只往前推、不后退。
- **导入写不进去时会说清楚原因。** 档案被另一个窗口占用时，命令行不再只丢一句「没写进去」，会说明是写锁、档案没开、来源停写、群聊没开还是编号没写下去，并给出下一步。
- **旧房可以按书房导入。** 设置页多一个「旧房默认按书房导入」开关（默认关），只对没有来源字段的旧会话生效；确认那批旧房都是书房再开，群房也会被一起当成书房。
- **已经导进来的旧帧可以补一次迁移。** `node scripts/archive-migrate.mjs --root <档案目录> --unwrap --apply` 只处理导入来源的帧：解掉任务包装，默认先预检、改前备份，改完重建索引；要重标场景再加 `--scene desk`（或 private/group），实时帧不动。要连实时帧一起改才加 `--all`。
- **翻原文时，明确想多看可以要到 10 条。** 默认仍是最近 3 条；她自己在问题里明确想看更多时，把 `her_archive` 的 `limit` 给到 10 即可，结果下面也会提示还能怎么要。再往上不给。
- **命令行导入也留一张批次账。** `archive-import.mjs` 每次导入会往 `archive/batches.json` 记一行：时间、来源场景、会话 id、成功/跳过/失败数、失败原因；只记 id 和计数，不记原文。结束打印 `ibc_…` 批次号。`--dry-run` 不记账。
- **隔着房间找一句话。** 设置页多一颗「旧房检索」：搜一句话，看它出现在哪几间旧房、每间多少条；点「这间房还有 N 条」按房继续翻。房间默认按场景和日期起名，可以改名——名字只存在档案里，不动宿主会话标题。`her_archive` 新增 `room` 和 `offset`。
- **旧房列表空了会说明原因。** 分三种：档案没开、开了还没记过一轮、还没导入旧会话；跨房搜索时每间房后面直接写「还有 N 条」。
- **导入乱了可以一键清空重来。** 设置页「对话原文」里直接有「清空档案库」：点两次确认后删掉档案里的原文帧、房间名、导入批次和跳过记录；实时对话、设置和其它数据不动。清空不能恢复；有导入任务在跑时会拒绝。
- **换房时旧房自动补进档案。** 开着「对话原文」时，换房那一刻把刚换下来的这间补进档案：已实时写过的轮次按宿主轮次跳过，只补开档案之前缺的那段；最后一轮在实时写帧里，不会漏。档案关着、群房没开「群聊也记原文」、或来源不是本地时跳过。
- **档案审计的一批修正。** 实时房与导入房用同一套会话 id 比较（不再因 `session-` 前缀拆成两条）；1.0.x 旧消息前拼着身份提示时也能认出 `## 这次`；「（只发了图。）」不再算一句；还原失败不再报「还原好了：0 条」；设置页选的「这一批的来源」真的传到导入任务；`--all` 超过 20 个会话分批跑，坏会话报失败而不是「成功导入 0 条」；`her_archive` 用 `identity: her` 能按「这一帧里有她的回话」找到；索引版本升到 5，旧索引自动重建。
- **手动导入群房也受「群聊也记原文」管。** 开关关着时手动导入群房直接拒绝并提示先打开，避免「导进去了却搜不到」。Node 20 下读旧会话列表不再静默空白，会说明需要 Node 22.15+。
- **可以只读 trillion 的跨会话原文账本（可选，默认仍用本机档案）。** `config.archive.provider` 设 `trillion` 时，`her_archive` 不再读本机帧，改走本机代理的 `/__trillion/v1/history/search` 和 `expand`：只读，不导入、不双写、不读它的 index.db。它没有「全库列会话」，跨房要先给房间/会话，一次最多 8 间；没有本地帧但桥登记过的房间也会进房间表。它只分「她 / 不是她」；按名字或场合筛时会明说分不了，并提示切回 `native` / `both`。没有发生时间的旧块默认不返回，`includeUndated: true` 可以一起看。代理没在跑时直接说明，不静默退回本地。
- **说明书跟进 1.3.1。** `lib/wiki.js` 从 93 条补到 94 条：新增「旧房检索：隔着房间找一句话」；补上「原文从哪儿来」四档、只用 trillion 时收起导入/还原/清空、手动导入群房受开关管、Node 20 下读旧会话的提示、`identity: "her"` 的用法；说明页预览 202827 字节 / 94 条 / 9 章。

测试从 1.3.0 的 4155 条加到 **4216 条（+61）**；`node --test` 全绿（4216 条 / 299 个测试文件），`doc-check` 4216/299，`pack-check` 绿。

## 1.3.0 — 2026-12-08

- **首醒那一轮先给梦留出空档。** 首醒、梦开着、今天还没记过梦时，这一轮不再先派事件卡——桌上只剩时间、「你刚醒」、睡眠事实和旧句子。到点的约定与「想一想」那天仍然优先；空醒被关掉的部署不跟着开。拼不拼、记不记，仍是她的事。
- **睡前最后几句一次摆全。** 原来只摆最后一句，梦要拼的却是睡前那几行；现在最多三句，按时间从早到晚排，每句带 id，梦可以直接引。只加材料，不加「拿它去拼」的话。
- **梦的说明改成「这个工具做什么」。** 不再替她描述「刚醒时脑子里还留着画面」这种她不一定有的体验；改成「刚醒、手边还摆着睡前那几行时，它能把它们拼成一段画面或感觉」，并写明 refs 直接用手边带 id 的那几行，不用先去翻。
- **梦开关的「要重启才生效」提示本来就有。** 设置页按这一局真正的工具名单现算；没动。
- **「记判断」这件事从「另开一件活」改成「回话时顺手」**（2026-12-08）。有用户反馈她干完正事就忘了还可以记一个判断，还有人说「她好像觉得记东西要动手、要改变当前的动作，就放弃了」。改了三处措辞，规则一条没改：`growth_commit` 的说明第一屏先给最小动作（一句话、一般就是 type=utterance），分型规则挪到后面；身份段那句加上「回完话顺手一句也行」；回音板上她把一句说出口、还没认领的话，只在这句是 24 小时内说的时，才多一句「想留就留一句」——三天前的旧话不再催。同时收着另一头：两处都保留「不是每轮都要记」和「只回一句『好』、事情做完、随口聊过，不记」，防她变成什么都记、每轮都调一次工具。
- **对话原文档案（默认关）。** 每一轮对话都留一份原文档（当前这一间也记）：只记说过的话和工具动作，不记思考过程；凭据、路径、账号、私事写入前先抹掉。新工具 `her_archive` 按词/日期/会话翻，默认给最近 3 条、最多 5 条；画面和心情另走 `her_scene`/日记。
- **档案不是第二套记忆。** 它只回答「发生过什么、调用过什么」；她认下什么、为什么、有没有改口，仍用 `her_recall`。档案不进身份段、不进判断、不参与成长派生；默认只在书房和私聊可用，群房要另开「群聊也记原文」。
- **旧会话可以一次性导进来。** `node scripts/archive-import.mjs` 读宿主 v4 会话文件，按轮次聚合；默认跳过当前书房，重复跑按 `frame id` 不重复写。
- **设置页两个开关**：「记下对话原文」和「群聊也记原文」，默认都关；开关关着时 `her_archive` 不注册。
- **档案管理就在设置页「记忆」里。** 「对话原文（本地跨会话记忆）」下面能看到档案文件夹路径、打开文件夹、已存体积/帧数/会话数，导入旧会话、勾选补进、看进度/失败/取消，导出备份，重建索引；不依赖暂时没启用的 WebUI 设置页。旧会话列表显示会话标题，session id 以小字附注显示；列表默认收起，点开看全部；会话多时可按日期范围/日历一次勾选一片，日期输入和「近 7 天 / 近 30 天 / 全部」都在同一行。
- **「导入旧会话」只列她家里的。** 按会话第一帧的 `cwd` 判断，只列落在当前家目录下的会话，包括 `sessions-archive-*` 里搬走的旧房；别的项目的会话不再混进列表，归档的也能直接导入。
- **旧会话导入改成后台任务。** 设置页提交后立即返回 `jobId`，可以看到当前第几个会话、已导入多少轮、失败哪几个，也可以取消；不再让一个大会话把设置页卡住。
- **档案占用看得见，手动处理。** 设置页显示已存体积/帧数/会话数，超过 `maxMB` 只提醒、不自动删；提供「导出备份」（一个 `dsh-fish-archive.jsonl`）和档案路径。旧的 `keepDays` 配置不再假装生效，已从默认值/归一化里去掉。
- **导出的包能还原到空目录。** 设置页「还原到空目录」选备份所在的文件夹和空的档案文件夹（桌面版可直接点「选择…」打开系统文件夹选择器），先预检要写多少、重复跳过多少、校验失败多少，确认后才写；命令行是 `node scripts/archive-restore.mjs --source … --root …`，加 `--dry-run` 只预检；备份文件夹里是扁平 JSONL 也能直接选，清单和包对不上时按扁平包还原。绝不写进正在用的档案目录；重复 id 自动跳过；只还原原文，批次状态和读数不跟着包走。
- **手动备份会明说带原文。** 手动「备份成一份文件」卡片写明这份备份含「对话原文」、是明文原话；自动备份和云备份都不含 archive，不会把原文带上云。
- **索引可以自愈。** 重建索引时把 `state.frames` 同步成实际帧数，设置页多一个「重建索引」按钮；手动恢复 `archive/` 后不会每次查询都全量重扫。
- **`her_archive` 的相关判断。** 只有帧里存了 `refs`、且能按 refs 对上一个 belief 时，才在原文下多一行「相关判断：id｜短句」；不是每条都带，也不把档案变成第二套判断库。
- **翻旧原文时知道是哪间房、哪一版判断。** 每条原文头会带房间名（只从 `home.json`/`channels.json` 读，旧记录没有就留空）；相关判断会写「现在还算数 / 已改口 / 已被推翻 / 旧话」和 `reviewAt`，有前后版本时补「前一条」「后来改成」，只按 refs/refuted 接，不按文本猜。
- **前后文按轮取，工具行动带动作和指针。** `her_archive` 的 `expand` 现在取同会话前后各一轮，不再只取相邻文本行；工具行记 `工具名 + 动作 + 成功/失败 + 产出物指针`，不存工具输入/输出全文。后台导入会给每批打 `batchId`，取消/失败/半批在原文下能认出来；设置页的占用卡补了有依据帧、有工具帧、房间名解析数和批次完成情况。
- **同一个人换叫法也能翻到。** 查询命中「老张」时，旧原文里写成「张哥」的同一人帧会给一点别名加权；只从事件流 `who` 的历史里攒同 id 的名字，不改原文、不新增关键词，也不会把只沾别名边的帧顶到真有原词的前面。
- **翻原文更稳一点。** 长回合按 800 字窗口检索、重叠 120 字，只取命中那一段（最多 520 字），不再把整轮长文塞进来；`expand` 的前后文也缩到每边 160 字。只命中「的/了/什么」这类虚词时不再硬给结果，直接说没翻到；「你答应过我什么」会同时翻「我答应过你」；原文头只在她看结果时补「3 天前 / 昨天」，不改落盘原文。
- **翻原文时知道这句话是谁说的、在哪儿说的。** 新帧逐句记 `speaker` / `scene` / `identity`（书房、私聊、群聊、外部、来源不明）；群聊从「某某在群里说」认人，认不出写「群里有人」。`her_archive` 可以按说话人、场景、身份过滤；旧帧和没带出处的导入帧显示「来源不明」，不猜、不回填。结果会标「原文命中 / 词组命中 / 线索」，只当线索的不会写成她说过；零命中分「档案最新到某时，你说的那段还没记到」和「档案里确实没有」。
- **一轮里连发几句也记得全。** 原来一轮只留前 4 句，他的第 5 句和她的回复会被整条丢掉、磁盘上没有副本；现在留 8 句并保证她那句一定在。群聊原文里主人的话显示成「他」，不再把他的话写成「你：」让她认成自己说的。
- **关掉「群聊也记原文」后，旧群聊真的搜不到。** 以前靠群房名单判断，群被移出/改名后还能被翻到；现在直接按帧里记的 `scene` 收口。写索引丢了帧、写完帧但 state 保存失败、一轮几百句把检索参数顶爆这几处也一起修了。
- **编号不会在崩溃后撞车。** 下一轮的编号先写进 `archive/seq.json` 再写帧；进程在“帧写完、state 还没保存”之间被杀，重启后也不会用同一个 id 写两条不同的原文。

- **帧文件少了会记账，不再洗成 0。** 重建索引时如果盘上的帧比 `state.frames` 少，差额记进 `state.lost`；`archiveUsage` 显示 `lostFrames`，自检报 `frames-lost`，不再把丢掉的轮静默当成没发生过。- **自检发现的重复 id 能就地修。** 同一个 id 下有多条不同原文时，保留内容更完整的一条，其余重编号；两条原文都还在、都能搜到，不再只说“重建索引能修”却修不掉。
- **档案很大时不会假装全翻过。** 一次检索最多翻最近 2 万条；更早的没翻时，结果末尾会明说“这次只翻了最近多少条”，不把没翻完写成没有。
- **导入旧会话不再因为读标题卡住。** 候选列表只读每份会话的尾部 4MB 拿标题、一次最多列 50 条，20MB 的大会话不会再把设置页拖住十几秒。
- **导入/还原失败不再装成功。** 档案没开、写锁被占、导出包全部校验失败时，命令和设置页会明说「没写进去」，不再报「已完成 0」；还原只允许空目录，目标里有 `events.jsonl` 的活档案会被拒绝，写一半失败会把本次写出的文件撤掉。还原也不再留半份包：先写同级临时目录，全部写完才整体换名，崩在中途也能用同一个空目录重试。
- **导入旧会话时把来源一起带进来。** 旧 `user/message` 里明确写了 `source.scene` / `speakerName` / `owner` / `guest` 的，导入时照原样保留；没有的写「来源不明」，不从正文猜。设置页的旧会话导入卡多一个「这一批的来源」下拉（自动判断 / 书房 / 私聊 / 群聊 / 外部转述 / 来源不明），只对这一批生效；默认自动判断。
- **交接页的「带几轮原话」改成上限。** 0 = 不带；1 只带刚才，2–3 再往前补；4 起固定摆 8～9 槽：刚才 1 轮 + 我做到哪 3 条 + 对话 3 条（你 2、群友 1）+ 还挂着 2 条；还有余量时按这个结构继续往前找完整原话，整页最多 2000 字。短句多带、长句少带，6/12 也不会只摆两三句。
- **多个窗口开在同一个家时，只让一个写。** `archive/writer.lock` 记进程、主机和启动时间；后开的窗口只读，能看到档案、不能写，也不会抢锁；前一个进程死了，后一个 5 秒内接管。两个独立 profile 各写各的，不受影响。
- **原文来源可以选择。** 设置页「原文从哪儿来」可选自动 / 本地 / trillion；检测到 trillion 但还没接上时，先停写并提示，不会悄悄写两份。第一次检测到 trillion 会让你三选一：先用本地（推荐）、只用 trillion、两个都用；两个都用会明说同一段原话会存两份。trillion 目前只按单个对话框做记忆，跨会话记忆暂不支持；这段说明可能随版本滞后，建议以实际版本为准。
- **档案能自检、迁移、核对导出。** 设置页「自检」会查坏行、重复 id、缺字段、索引版本、state 计数和写锁；只重建派生索引/state，不删原文。索引版本升级会先备份旧 `index.vN.bak` 再重建；导出一个扁平的 `dsh-fish-archive.jsonl`；`manifest.json` 仍可由接口单独取，但它记的是分片路径，和扁平包天然对不上，不要拿它校验扁平包。
- **档案使用情况能看见。** `archive/metrics.jsonl` 只记事件类型、数量和错误码，不记原文、不记查询词；设置页能看到最近的重建、迁移、自检和导出记录。自动备份默认跳过整个 `archive/`，手动全量备份仍包含原文。
- **原文能带出处，漏记也不再无声。** 每帧和索引多记来源（实时/导入）、宿主格式、逐句条数和有没有抹除标记；没落档的轮（等锁、编号没写下去、上一轮没结完、房间已封存）会在 `archive/skips.jsonl` 留时间、会话和原因，不伪造空帧，设置页显示近 7 天数量。字段名、`in/out/who` 的映射和兼容规则写进 [档案层字段契约](https://github.com/mochi-fish/dsh-fish/blob/main/docs/档案层字段契约.md)。

- **帧里多记一个宿主轮号。** 帧和索引多记 `originSeq`：宿主这一轮 `turn/end` 事件的 seq。导入的从旧会话里带，实时写的从 turn/end 拿；档案自己的 `seq` 是本地编号，档案中途打开时会从 1 开始，和宿主轮号对不上——外部按「会话 + 第几轮」对齐时用 `originSeq`，别拿 `seq` 硬对。
- **「每几轮记一句」和原文档案分开了。** 设置页那句说明写明：它只是她回忆时用到的旁听，不是原文档案；上面的「对话原文」开着时，原话照样逐轮存进档案。
测试从 1.2.1 的 4071 条加到 **4155 条（+84）**；`node --test` 全绿（4155 条 / 293 个测试文件），`doc-check` 4155/293，`pack-check` 306 个文件 3.6 MB。

## 1.2.2 — 2026-12-07

- **换房之后不再「说两句就换一次」。** 1.2.1 把换房预算拆成了两本账（说话总数、书房轮数），但换房那一步只把说话总数归了零，书房轮数被原样带进新房间；新房间一开门就背着上一间的账。现在两本账都从 0 起。
- **已经写坏的旧档会自愈。** 升级前留下的「房间轮数比说话总数还多」的档案，读一次就按说话总数截平，不用手动改 `home.json`；正常档一个数都不动。

## 1.2.1 — 2026-12-06

- **判断可以立成「锚」：她认下、有出处、最多 20 条。** `growth_commit` 新增 `pin` / `reviewAt`：`pin: true` 只能写在 `stand: "hold"` 且有真实 `refs` 的判断上；第 21 条会被拒绝，不会自动挤掉旧锚；`pin: false` 走 revise 摘锚。`reviewAt` 只是提醒她哪天该回头看一下，不会自动改判断。
- **`her_soul` 多一个 `mode: "anchor"`。** 只摆立过锚的立场/判断，每条带「依据」和「重看」日期，不混普通摘要；身份段仍不放锚，不开独立工具，不做用户编辑或专用导出。开关关着时整个工具照旧不注册。
- **心情开关关着时，写日记带了 `mood` 不再整篇被退回。** `growth_commit` 的说明里一直摆着 `mood`，开关（缺省关）关着时带上它，以前连日记一起拒掉；现在关着时不看 `mood`、照写日记，回执说「心情记录没开，这次只写了日记。」。开着时不变。
- **判断挂图（`photo`）先拒网络共享和设备路径。** `\\主机\共享`、`//主机/共享`、`\??\UNC\…`、`\\?\`、`\\.\` 在读文件之前就拒，和收作品那条同一个判据，免得插件进程去连别的主机的文件共享。

- **「插件」页重新排过。** 「她能用的工具」改名「她能用的工具（第三方插件兼容）」；投递口、桥建会话的目录、群聊场景隐私保护并成一张「桥接兼容」卡；新增「第三方推荐插件」——同组织的 trillion-context、fish-bridge、vrc-body，各一行介绍加一个 GitHub 链接（fish-bridge 是 fish-sessionless 里的那个包，链到它自己那一页）；「为什么默认只放这几个」挪到工具卡正下方，它注解的就是那张表，摆远了等于没有。

- **请求卡只认她自己的那条会话。** `ask_owner` / `ask_pronoun` 以前只问「有没有会话 id」，别的工作区的助手也看得见这两个工具（工具是全局注册的，1.2.0 还没有按会话遮），它一问就写进她的 `events.jsonl`——「她的请求」里于是混进别人的卡，还占掉她一天一次、一周三次的额度。现在执行时按会话台账、认领过的桥会话、她家/桥目录、出门与请神那两条认人；认不出来的时候不拦（老宿主、没有 cwd 的会话都照旧能问）。
- **翻旧事的四个工具也只认她自己的那条会话。** `her_recall`、`her_stance`、`her_people`、`her_diary` 以前只靠工具面遮罩：遮罩没装、或者别的工作区派出去的子代理，顺手调一下就能把她的旧事、立场、对人的判断和日记读走。现在执行前和写类工具走同一套「是不是这个家」的判据，拒绝的话是「这次没有去读」，不用写入那句「没有落盘」——两件事混着说，她会以为是自己写了没写进去。她还是照读，出门那趟与请神那条也照读；没有会话的旧调用点（单测、定时器）照旧放行。
- **「我是 X」不再被当成改称呼。** 他随口一句自我介绍（「我是咖啡因敏感体质」）以前会落成 `owner-name:咖啡因敏感体质`，身份文档的「## 现在」和「你认识的{T}」跟着变形；而这条通道只认他的话，她自己再说什么都盖不掉，只能等他说一句「叫我 X」。现在只认明确框架：「叫我 / 喊我 / 称呼我 X」「我叫 X」「我的名字是 X」，「我是 X」一律不算——自我描述与起名是两件事。已经写错的旧名字不用改历史，说一句明确的叫法就盖过去。

- **群聊场次读得回来了。** 房间映射是 `{version, list}` 这样一个物件，过去被当成数组读，永远读不到，于是重启或隔了五分钟以后，群里的那一轮会被当成「没人看着」——她随口就能翻出私聊和桌面上的旧话。现在按真实格式读，会话号带不带 `session-` 前缀都认。记忆星图页里「那天还记了」的心情和画面也做了转义，不再把原文当标签拼进页面。
- **一批「对不上」的小地方。** 日记保留天数填 0.5 这类小数，以前会把历史日记一次清空；手点「现在去刷一次视频」会在送出后报错（记账那条被当成她自己写的，被校验拒掉）；作品明明留着每一版，问旧版号却会答「只留现在这一版」；疤挂不上「碰到这件事」的钩子（字段名对不上）；恢复口令里的 `?pass=` 以前会原样进日志，现在抹掉了；「仅核心」备份补上了预约簿、作品与正文、房间映射、桥接认领、定时排程、退役会话这七样——以前勾了它换机器恢复，这些东西会静默消失。

- **安全上收紧了几处。** 纪念品和随手递进来的照片，不再只看「路径写着在工作区里」：会把链接解析成真实位置，顺着目录链接指到外面的、改了扩展名的假图、时间在未来的一律不收。作品文件接口顺手关掉了浏览器的类型猜测，SVG 同源直出时不许跑脚本。设置里自定义 HTTP 备份的请求头（常放着授权令牌）、桥接令牌和云端目标的口令不再明文回给界面，也不再跟着导出包走。云端口令的校验指纹改成带盐的 scrypt——同一个口令在两个家各算各的，拿到指纹也不能靠一次 sha256 离线猜。

- **一批机制上的小地方对齐了。** 她翻自己账的几个工具（`her_soul`/`her_scene`/`her_people`/`her_person`）以前在「桌上摊着什么」里被当成一次动作，现在归到「看她自己」那一摞；心情的次类写错时整条退回，不再悄悄只记主类；记梦关着时 `her_dream` 不再交到她手上（与身份段、白名单同一判据）；换场景的挂载不再重复注册；会话压力那条曲线以前读的是一个不存在的字段、恒为一条直线，现在读回真正的窗口；桌上摊着作品时不再白占「挂着的事」的名额；预约簿满 200 条以后，做掉的旧约定不再继续占名额；配置读成 Promise、材料时间读错字段、`/g` 正则记住上一次的检查位置、明明留着每一版却答「只留现在这一版」这类错位也都修了。

- **换房预算只看书房，不再被 QQ 聊满。** 以前「聊满多少轮换新会话」数的是说话总数，桥那边每条消息也在加——QQ 聊够一百多轮，他回书房说一句就被换到新会话。现在两本账分开：面板与账本照旧显示说了多少话，换房只看真正并进书房那条会话的轮数；群房、每人一间、桥自建的会话都不占这份预算。老的 `home.json` 第一次读到按原来的轮数起算，升级那一刻不改变换房时机。
- **两处会卡住的隐患。** 弹幕解压现在有 16 MB 上限——对面返回一段几十 KB 的压缩包、解出来几百 MB，以前能把主线程卡死；现在直接说「这份弹幕解出来超过 16 MB，不读了」。另外，关掉观测台正好撞上它还在读配置的那半秒，桥接投递口会留在进程里没人关，这次补上了这个窗口。（审查报告）

- **几处磨人的小毛病一起收了。** 日志预览和导出以前要把整份日志读进内存再截尾巴（20 MB 的文件也照读 20 MB），现在只读末尾那一截；设置页点开「稳定度抽样」，账本大时不再把主线程占住几十秒（超过 1200 条交给后台线程算）；B 站「说话」的说明跟总开关对齐了，刷站关着就不再挂那句；手点「现在叫醒她」叫不醒时会如实说原因，以前不管成没成一律报「叫醒了」；头像和随手递进来的图会先看文件头，改过扩展名的假图、时间在未来的都不收；递一个完整链接或短链也能查字幕了，打不开时直接说「这个链接打不开，给我 BV 号」；时钟回拨或从别处导进来的未来记录，不再被算成「今天看到的」，也不再算进「早就该摆的旧账」——等真到了那天它自己进窗口；`ffmpeg` 的日志到 1 MB 翻成一份备份，只留当前和上一份。

- **翻旧账时更守规矩。** 按编号直取以前绕过了「这条能不能给她看」的判据，`quiet:`、`sched:` 这类内部记账也能原样翻出来；现在和普通检索走同一条筛选，群聊要点按编号翻也会标「不是谁的原话」。固化判断的那张缓存以前只按「条数 + 末条编号」认，两个家账本一样长就可能读走别人的「已经认下」，现在按当天、称呼、共用档和同一份账来分。磁盘上的派生缓存原来每次重启都会失效（键里带五分钟的时间桶），现在按天存，重启后能接上；写盘也从固定临时名改成带进程号的临时名，关掉时不再留下一个定时器。用「我 / 自己」或他实际的称呼去问「谁说过」，也都能对上了。

- **两把锁和自更新器各修了一处会在真机上咬人的地方。** 陈旧锁的接管原来先「看一眼旧不旧」再删，这两步之间另一个实例可能刚建出新鲜锁，于是两边同时进了临界区；现在先原子改名搬走再删，「重开一局」的锁也改成独占创建，抢不到就明说「另一个实例正在搬」。自更新器的重启脚本按进程号杀宿主，不再按进程名——同机开着第二个实例时，以前会把那个也一起杀掉；路径里带百分号或换行也不会再把批处理念错了。（审查报告）

- **她读到的身份段重新排过。** 「现在」「这些天」「你认识的{T}」这几段以前排在身份正文最前面，可它们每轮都在变——他隔几天才出现、她多写一篇日记、新旁听了一句话，都会改掉其中一行；一变，后面三千多字的提示词跟着整段重算。现在这几段和「你自己说过的话」这些会变的内容一起挪到工具清单之后：不常变的留在前面，会变的落在尾巴上，只影响它自己后面那一小截。设置 → 记忆 里「身份段预算」下面那段说明也跟着改成了新的读法。

- **出门与请神各补了一处会误判的边角。** 出门前记账本快照时，原来拿「读到的整份文件」算指纹，而回家只拿快照里记下的字节数去比——中间只要有人追加了一行，回来就会报「这段记忆被人改过」，其实一个字没动；现在只按快照记下的那一段算。请神结束写的那句交接语改走「先看这段对话有没有跑起来」的那道门：头还没写就排队等它真跑过一轮，不再硬写把整条历史弄坏；同时补上「这不是你打的字」的来源标记，免得被当成「你来过」。出门和请神的「开始」也和「结束」用同一把串行锁，同时点两下只会成一个。（审查报告 P1-9）

- **会变的那几段之间也按「越少变越靠前」排了。** 上次把它们一起挪到工具清单之后，它们内部还是照原文的顺序摆：「现在」排在最前，可它每天都会变，「更早以前」里那句「还有 N 条」几乎每判一条就变，却压在最后。现在按变的快慢重排——被打脸过、你对自己的说法这些偶尔才动的在前，现在/这些天在中间，我做过的事、你自己说过的话、更早以前这些几乎每轮都动的压在最后；读起来内容一条不少，只是她每轮改一个字时，作废的尾巴更短了。

- **审查报告最后一批落地。** 自定义云备份的命令不再绕过参数直接拼进 shell：程序名先查一遍危险字符，`where` / `command -v` 按参数调用，模板里的文件路径自动加引号、名字只取最后一段。B 站 @ 她的标题与正文、视频字幕，现在和外来的评论一样先过防注入闸门；恢复加密备份不再认网址里的 `?pass=`，只收请求头里的口令。观测台里 B 站状态的短期缓存键改用 cookie 的哈希（以前只用末 16 位，两个号可能撞同一个键），工作区类型多了「场景」「心情」两个标签、卡片参数与确认框也修对了。B 站请求的超时现在盖到读完正文为止，短链手动跟一次跳转并再核一遍是不是 B 站；网页实体只解一层（`&amp;lt;` 不会再变成尖括号）。备份到多个目标时同一份内容只加密一次；SMTP 回包只把真正以换行结尾的整行当一整行，半截留着等下一包。记事簿与星图认得「场景」「梦」两类事件，换场景的挂载也补上了只读/随家隔离那道门。（审查报告）

- **「她自己本来就有的」那一组，现在按此刻真有的算。** 设置页的工具卡里，那一组过去是「她名下的全部」——关掉「允许上网」，B 站那几件照旧列在里面，看起来像开关没生效。现在它读的是这一局真正在她手上的名单：上网关着就不列 `bili_*`，视频、评论、订阅各自的开关也照此生效；标题跟着改成「她现在实际有的原生工具（不用放行）」。

- 测试从 1.2.0 的 4007 条加到 **4071 条（+64）**；`node --test` 全绿（4071 条 / 289 个测试文件），`doc-check --actual 4071` 绿，`pack-check` 293 个文件 3.5 MB。

## 1.2.0 — 2026-12-06

- **B 站登录态只发往 `https://api.bilibili.com`。** 以前「看一条视频」递进来的链接不管是哪个主机，请求都带着整串登录 cookie；现在只有 B 站自己的链接（b23.tv、bili2233.cn、bilibili.com）才会被打开，别的链接直接说「这不是 B 站的链接」，一个请求都不发。（issue #211）
- **「什么时候想起它」里删掉一行，保存后真的没了。** 以前这张表是合并写入的：设置页删掉一行、保存，盘上那条又粘回来，只能手改配置文件；现在设置页提交的整张表会原样存下来，改别的设置也不再碰它。
- **DSH 0.2.3+ 上观测台不再 503。** 新版宿主把路由鉴权从 Connection 的 `requestRejection` 挪到了 WebServer 的 `auth`（默认 required）；插件还按旧接口找信任校验器，找不到就一律 503。现在两种宿主都认：旧接口还在就照旧校验，不在了就交给宿主在进路由前挡。（外部反馈：1.1.7→1.1.9 之后观测台 503）
- **身份段默认字数从 3600 提到 3800。** 这一版给身份段加了两条工具说明（`her_scene` 60 字、`her_soul` 46 字）和一句长间隔指路（36 字），合计约 142 字；3600 只剩 21 字余量，下一条判断就可能挤掉整段。3800 留约 221 字，够再放两三条短判断；仍不取 4000。
- **写日记时可以顺手记一句心情（默认关）。** 六类：怕、想要、气、羞、松、说不清；主类一项，次类可再添一项（不能同主类），也可以只写一句「怕的是什么」。心情不写分数、不进判断、不进身份段，一天只记一条；翻回忆时用 `kind: "mood"` 才看得到。
- **多了一个「记下这一刻的画面」（默认关）。** 只写看见/听见的物件、原话、动作，30–80 字，必须指回至少一件已经发生过的事。它不进判断、不进身份段，也不混进普通回忆；问「那天什么画面」或 `kind: "scene"` 才翻得到。不另开文件、不设硬条数，一天记得太多只提醒一句，不拦。
- **两道开关都在「记忆」页，默认关**；关着时对应工具根本不注册，不是留一扇锁着的门。
- **翻回忆时，问的事账本里根本没有，就空着回来，不再硬塞几条不相干的原话。** 以前「红烧肉的糖色怎么炒」这类问句会借着「什么」「怎么」「说过」这些到处都有的词凑出分，翻出一堆同一天记下的旧话；现在按整题看一遍覆盖度，一条都够不着就不返回。真要重合的照旧摆出来，改口的新旧两条也还在一起；手写 `weigh: false` 与按时间线翻不受影响；问句里带着版本号、文件名这类精确字样的，命中就照常摆出来，不会被整题的沉默带走。（issue #209）
- **翻回忆时只打一个字母或一个标点，不再被当成「没给关键词」按时间翻出最近几条。** 切不出词就空着回来；真没给关键词才按时间从近到远摆。
- **「接上这一阵」开头会说明它是摘要，不全是原话、可能被截断；要核对原话用 `her_recall` 翻。**
- **`her_recall` 能按需带出判断的 why。** 默认不显示；传 `withWhy:true` 时，只在写过 why 的那条判断下多一行「为什么这么想」，最多三条；`brief` 档不附，why 不进身份段。
- **记忆星图接上了新标签和两种新记录（预览）。** 判断节点点开后能看见「她认可的 / 她的看法 / 她的猜测」三档，不再只有外圈；`why` 和「来路」在详情里，`refs` 不再是一串事件 id，而是那句话的开头，点一下能跳到图上对应的节点。有画面的日子，判断扇区外圈会钉一枚小菱形，点开是那句原话；星图下方保持一条干净的时间轴，不再画心情天气、不再出现播放日期。画面不另设开关，默认跟着时间出现；「那天还记了」里的心情和画面都放完整原文，标题不再被挤成两行。搜索支持 `stand:认下` / `stand:猜`。
- **关掉「允许她上网」之后，B 站那几件工具真的从她手上消失**，不再是「工具还在、调了报错」。说明书里对应的那几句也一起收走，她不会读到一个够不着的名字。
- **只关「允许看画面」时，「看视频画面」那一件单独收走**；说明书改成「这会儿我看不见画面」。**关掉看画面只影响网上的视频，不碰她的眼睛**：本机的图、你递过来的图照旧看得见，说明书也写清了这一句。
- **只关「发评论」时，「在评论区说一句」那一件也单独收走**（默认就是关着的）；**关掉「允许她读字幕」之后，「查一条视频的字幕」那一件也不再挂在她手上**，说明书里对应的用法跟着收走；开着的时候一个字不变。
- **别的会话不再看到她这套工具**：本机其他工作区里的 AI 助手（以及它们派出去的子代理）看不到她的工具说明，也调不到；她自己那条会话、出门那趟和桥接过来的房间不受影响。
- **要给别的会话留一条维护用的口子**：手改 `config.json` 的 `tools.showForeign: true`（整机不遮）或 `tools.showForeignDirs: ["D:\\…"]`（点名的目录里新建的会话不遮，最多 10 条）；在插件仓库里开的会话自动不遮。三条都只认建会话那一刻的工作目录，已经建好的会话要重新开一条才生效。这是维护口子，不是权限——遮罩省的是上下文，源码和配置本来就读得到。
- **上面这几项都随设置页的开关当场生效**，不用重启：关掉上网、关掉看画面、关掉发评论、关掉读字幕，下一次生成身份文档时就是新的工具面。
- **出门那趟与请神那条会话照旧带着她自己的工具**：只在「别的会话」里收走说明，不会把出门要用的 `bring_back` 一起摘掉。
- **仓库的根说明（`AGENTS.md`）只留测试与 CI 查不出来的判断，桥接契约搬到 `docs/桥接契约.md`。** 以前每轮注入两万多字符，改一条要翻半天；现在根说明只留八条判断，细则交给测试，契约单独成文（内容不变）。判断的来由另记在 `docs/规约缘由.md`，不占每轮的上下文。
- 测试从 1.1.9 的 3908 条加到 **3958 条**（281 个测试文件）；`node --test` 全绿，`doc-check` 与 `pack-check` 绿。

## 1.1.9 — 2026-12-05

- **醒来做了事、但没跟人说话的轮次，现在也记账了。** 以前这类轮次几道闸都看不见，只剩调度器每 30 分钟叫一次，她连着弄一件东西时一天能醒二十多次；现在每次落一笔，不算开口、单独隔 60 分钟，但和「她选择不说 / 没送到」共用每天 4 次的封顶。
- **「主人」这类身份词不再被记成称呼。** 从转述里抽出来的身份词以前会落成名字，之后每轮都长成「你管他叫主人」；现在只挡身份词，她自己明确叫的照旧，昵称不受影响。
- **多了一眼「这一阵我站住什么、手上接着什么」（连续记忆，默认关）。** 站住的判断、这一阵的想法、最近一段自我叙述、还没做完的便条与约定，都从已经记下的事里挑，最多 700 字；只在书房和私聊单间里给，隔七天以上没见才多一行指路。
- **记判断时可以标一档「站得多稳」和一句为什么。** 三档是「我的看法 / 我认下 / 我猜的」；认下必须指回具体发生过的事，指不回去就自动放回「我猜的」。旧账不补写。
- **翻回忆的短标签拆成「记法」和「来路」两栏。** 以前「自记」容易被读成「我自己想的」，其实也可能在转述别人；现在列表和按编号直取都印两栏。
- **多了一个只读的「观测站」（本地 beta，默认关）。** 总览、记忆星图、日记、事件流、数据与环境设置都在里面；想看就在配置里写 `"webui": {"enabled": true}` 并重启，关着时路由都不注册。
- **恢复、事件读写与轮次结算加固（来自 PR #202 的数据安全部分）。** 恢复先暂存校验再切换；事件并发读按路径去重、写完复核版本；轮次按到达顺序排队，不再漏记。
- **记忆星图退回上一版布局，只留夜间配色。** 新版在窄屏下左栏会压住图例、白天主题把年表照成深色块，逐项回改两轮仍对不上，于是回到 1.1.8 的页面源码只换配色。
- **改一件已经收尾的作品，不会再悄悄翻回「还在弄」。** 改版默认保持原状，回执写明只算重新登记；要接着改需显式重开，重开也占「手上同时两件」的名额。（issue #204）
- **自动整理只看最近 7 天（`browse.pendingDays`）。** 二十多天前翻到的旧视频不会再天天被翻出来；手动整理仍看全部，但从最近往前摆。（issue #208）
- **放行的工具可以各写一句「什么时候想起它」**，最多念 8 条；**新建或换房后工具面也不再被宿主的默认 preset 吃空**，留空按 `standard` 建，宿主不认时回落并在日志里写明。
- **「查过了」而这一轮一次都没动手，会记一笔账（默认开，只记不提醒）。** 同一天最多六条；她可以用 `her_recall` 的 `kind: "claim"` 自己核对，人这一侧跑 `node tools/claim-report.mjs` 按天看。
- **正文不再混进两种「不是她写的」东西**：漏收尾的工具标签只剥开头那一个，折叠确认标记在出口与账本入口都切掉。**设置页的体检值也拆到 `/quality`**，打开页签才取，首屏更快。
- **经桥递进来的话可以进她的账本了（默认关）。** 桥在消息落进会话后补发一条 `dsh-fish/heard`，那句就按「你说过的话」记下来；不补发和以前一模一样。配套「群聊场景隐私保护」开关，记错了可以另落一行撤回。
- **交接页里过了日子的约定不再冒充「还没到」。** 还没到的排前面、近的优先；过了日子的排后面并照实写「已经过了」，没写日子的写「日子还没定」。（issue #207）

测试从 1.1.8 的 3762 条加到 **3908 条（+146）**；`node --test` 全绿（3908 条 / 274 个测试文件），`doc-check --actual 3908` 绿，`pack-check` 286 个文件 3.4 MB。完整说明见 [1.1.9 发布说明](https://github.com/mochi-fish/dsh-fish/blob/main/docs/releases/RELEASE-NOTES-1.1.9.md)。

## 1.1.8 — 2026-12-02

- **考卷里那条「归属」失败不再是红的（2026-12-03，工具）。** A01「小月说熬夜」暴露的是排序里没有「谁说的」这一维：群友的话和主人的话同权。这一版**故意不动打分**——改它要动全局排序，而支撑它的只有这一条合成题（真实部署里群友的话默认根本不进事件流，要开 `people.others.rememberOthers` 才会有 `voice`），风险大于收益。改法只动考卷：`tools/recall-cases.json` 的题目可以写 `knownGap`，`tools/recall-bench.mjs` 把它跑出来但单列「已知缺口 N 题（不算失败）」，不再把整份考卷带成一片红，也免得谁为了它去改排序。复查触发条件写在题目里：① 有用户报「她把我群友的话当成你说的」；② 开了 `rememberOthers` 的账本里，非 owner 的 `voice` 进了某次问「他说」查询的前三条。两条都不满足就继续不动。全量 **3677 pass / 0 fail**。
- **她写下判断时「当时看着哪张图」记不住（2026-12-03，方向来自 issue #194 的提案 @Tkingxiao，实现按「只认点名的图」重写）。** 外部的 PR 想用「最近半个小时收到的图」自动挂到判断上，但那条判据跟她这条判断在说什么无关：先写的那句「我饿了」会把图认领走，后来的句子就只能空着，证据反而变成了假的。这一版改成**只认她点名的图**：
  1. **`growth_commit` 多一个可选参数 `photo`**：她那一轮的提示里本来就有图在哪儿（`{T}发了张图，在这儿：<路径>`），要挂就自己填。不填就是没挂——宁可没有，也不替她记一个错的场景。
  2. **图收进她自己的地方**（`lib/photoanchor.js`）：校验扩展名、非空、不超过 6MB、是最近一小时内收到的，算 sha256 后复制到 `home/seen/<本地日期>/<sha 前 16 位>.<扩展名>`。**目录日期按本地日历日**，跟日记、召回行同一口径——UTC 的话凌晨那几张会落到前一天。
  3. **有上限、只删图**：超过 500 张或 200MB 时按最久没动过的删，删的只是图片文件；判断和那句 `see` 都留在事件流里，召回会照实说「当时那张图已经不在了」。
  4. **改口沿用同一张图**：`revise` 自己没点新图时继承旧句那张（同一件事换个说法，场景通常没变）；点了新的就用新的。
  5. **召回时跟一句**：`her_recall` 的行尾出现 `〔当时看着一张图：home/seen/…〕`，图没了就是 `〔当时那张图已经不在了〕`。只给路径，不给像素。
  6. **备份不搬图**：`lib/backup.js` 的 `ATTACHMENT_DIRS` 加 `home/seen`——那些图是凭据附件，不是记忆本体，别把备份撑大。

  不改进提示词、不进计分、不加工具；`see` 是纯加法字段，不升 `EVENT_SCHEMA_VERSION`。测试：新增 `test/photoanchor.test.mjs` 7 条（复制路径、四种收不进来、超限只删旧图、schema 形状、`growth_commit` 带不带 `photo`、改口继承、召回两种文案）；全量 **3672 pass / 0 fail**（260 个测试文件）。

- **评论区里别人的话，星图上连不到人。** `voice` 事件从 1.1.x 起带 `who`（这条是读到谁说的），但 `lib/derive.js` 把 `who` 丢了，`lib/memorymap.js` 只按 `bvid` 连到视频——于是「认识人的记忆点」里，她在谁名下读到的话看不出来。改法：`lib/derive.js` 的 voice 记录带上 `who`；`lib/memorymap.js` 的节点 `from` 先取 `whoName(v.who)`、`bvid` 只做兜底，于是评论区的话也会连到那个人。新增 1 条回归（`test/memorymap.test.mjs`），全量 3673 / 260 文件。

- **单独的 `</invoke>` 被当成她说的话显示出来，而且不进「只剩工具调用标记」的日志（2026-12-02，issue #193）。** 1.1.6 真机上有一轮正文就只印了一个 `</invoke>`，`hasToolMarkup()` 却说不认识，于是那一行连日志都没留。根因是两道门都要先看见 `parameter` 或 DSML 才肯往下走：`stripToolShell()` 里 `if (!/parameter/i.test(original)) return original`、`stripToolMarkup()` 里 `if (!CORE.test(raw)) return raw.trim()`，而 `SHELL_TAGS` 明明认得 `</invoke>`——壳标签自己走不到那一步。三层一起补：
  1. **`lib/markup.js` 加一道「贴着首尾的壳残留」**：剥完壳标签后只剩空白标点的，就是纯壳（`isOnlyShell`）；壳贴在开头 / 结尾就削掉，夹在两句真话中间的不动。`hasToolMarkup` 改成 `CORE || 认识壳`，`lib/turns.js` 那条日志这才打得上。
  2. **壳标签的写法收成一处**（`SHELL_TAG_SRC`）：原来是 `SHELL_TAGS` / `SHELL_ONE` / `SHELL_LEAD` / `SHELL_TRAIL` 各抄一遍，`</ invoke>`、`< invoke …>` 这种带空格的漂在外面。现在 `<\s*/?\s*(?:invoke|calls|function_calls)` 一套，大小写一并认。
  3. **流被截断在标签中间也不留残骸**：`</invoke`、`<function_calls` 这种没有 `>` 的，整段末尾处切掉；但只在「句子已经收尾」（`。！？…`）或换行之后才认——`那个闭合标签就是 </invoke` 是她在说话，不能切。
  4. **壳贴在某一行的行尾、后面还接着别的段**（`今天风挺大。</invoke>` 换行接下一句）：前两种收法都够不着——`SHELL_TRAIL` 只看整段末尾、`dropShellLines` 只看整行是不是纯壳，于是它一路漏到正文里。现在按行收一遍（`cutLineEndShells`），判据跟第 3 条同一条尺：壳前面必须是已经说完的一句。`\r\n` 原样保留。
  5. **流式里那两块不是整段话的开头 / 结尾**（同轮自查，这一条是前三层自己带出来的回归）：`llm/stream` 是一块一块洗的，每块单独交给清洗就会把「片段开头」当成「整段开头」——`` `</invoke` ``（她在讲这个标签，反引号包着）在界面上只剩一个反引号；`你可以写 </invoke>` 后面还跟着「这个标签」时，那一块的末尾被当成整段末尾，壳就没了。改法是把两头都显式传下去：`stripToolShell()` / `stripLeakedToolSyntax()` / `cutShellEdges()` 收 `{ context, atStart, atEnd }`，`context` 是这一段**前面**已经放出去的字（用来判「上一句说完了没有」），`atEnd` 为假时不做末尾那一削；`createWasher()` 记住最近放出去的 8 个字，并把「贴在句末后面的一串完整壳」压到下一块再判——下一块是换行 / 标点就是残骸，接着她的字就是在讲这个标签。`block-end` 仍走整段语义，所以最终正文与逐块显示都对得上。
  宁可漏判，不替她删字：**围栏（```）里的壳一律不动**（那是她在教人写代码），**行首壳后面那句话留着**（`</invoke> 这个要缩进两格` → `这个要缩进两格`），**话没说完时贴着的壳也留着**（`你可以写 </invoke>\n这个标签`、`她说：</invoke>` 判为「正文里提到」）。`lib/scrub.js` 镜像这一套，并把 `function_calls` 补进 `SHELL_WORDS`、`looksPartialMarker()` 按 `</ inv` 那种带空格的半个标记也压得住。
  6. **同一行里「句子收尾 + 壳 + 接着说话」不清**（2026-12-03 复查上下游）：`把窗关上了。</invoke>然后我坐下了。` 原样漏到正文里——`SHELL_TRAIL` 只看整段末尾、`cutLineEndShells` 只看整行行尾，两样都够不着「夹在一行中间、后面还接着话」的壳。新增 `cutSentenceShells()`：壳前面必须是**已经说完的一句**（句末标点 / 闭合引号 / 换行），壳后面跟着的那一排标点一起收掉（否则会留下双句号），切掉壳、留下两边的话。
  7. **她在讲这个标签时不能动**：被引号包着的（`如果写成 "</invoke>" 这样`、`她写：「</invoke>」。`）一律原样，判据是 `inQuotedTag()`——开引号 + 壳 + 收引号紧挨着才算「引用」，`SHELL_TRAIL` 那一削也加了这道门。
  8. **工具名那一层补了同样的两道**（`lib/scrub.js`）：① 没闭合的残标从「切到整段末尾」改成**切到它自己那一行**（旧实现会把后面整段真话一起吞，与注释写的「切到行尾」不符）；名字后面紧跟中文的（`那个标签是 <her_note 这样的。`）判为她在讲这个名字，一个字都不动。② 围栏（``` 代码块）与行内反引号里的东西是她要原样给人看的代码，清洗不再进这两处——她在教别人写 `<her_note action="list"/>` 时不会被删掉。
  9. **下游也接上了**（同轮）：`lib/turns.js` 的 `cleanSay()` 先过一遍 `stripLeakedToolSyntax()`（只在 `hasLeakedToolSyntax()` 判脏时才走），于是 `assistantText()` 的三个消费者（落 `utterance`、`say` 收她说的话、`compact` 摘要）不会再带着 `</her_note>` 进账。
  测试：`test/markup.test.mjs` 15 → 34（裸壳洗空、`hasToolMarkup` 认得出、`isOnlyShell` 边界、首尾剥 / 行尾剥 / 同一行中间剥 / 中间不动 / 围栏不动 / 半截标签 / 引号引用，以及六条误删回归 + `assistantText` 下游一条），`test/scrub.test.mjs` 29 → 42（记录层洗空判脏、中间不判脏、整段裸壳触发重答、带空格半个标记、围栏与行内反引号不动、残标只切自己那一行、幂等、正则里提到的名字不动，以及四条流式回归）；全量 **3685 pass / 0 fail**（260 个测试文件）。
- **日记 / 判断那两处落盘用的是墙钟，窗口一滑就对不上（2026-12-02，顺手修）。** `lib/didclaim.js` 调 `appendEvent()` 时没把 `now` 传下去，`lib/schema.js` 就退回 `Date.now()`：判「7 天内只记一次」用的是调用方的表，写进去的是真实时间，两把尺不同源，`test/didclaim.test.mjs` 那条「过了 7 天可以再记一次」因此一直是红的。补上 `now` 之后同一条绿了；这条不影响 #193，只是全绿基线必须干净。
- **星图上三处「看着少东西」（2026-12-03，外部报告：1.1.7 真机账本复核）。** 三条问题，两条是读错了字段、一条是一直缺的机制：
  1. **立场的卫星边一条都没有。** `stance.js` 输出的是 `members`（判断 id 数组），`memorymap.js` 却去读 `s.group`，于是真机上立场节点的成员是满的、图上却没有一条边。改成 `members` 为准、`group` 作旧别名兜底。
  2. **称呼被截成单字「用」，一路显示成「用」。** `model.name` 是低置信猜出来的残段（「叫他用心」这类句子截出「用」），面板、身份文档、查人都直接印它。两处一起收：抽取侧低置信的单字候选一律不落定（高置信仍可单字），派生出口用 `looksLikeName()` 再验一遍（`name` 拿不出手就是 `null`），显示侧加 `nameForDisplay()` 兜底成「你」。
  3. **同一件事说了两遍，图上并排长两个点。** 视图层按相似度 ≥0.9 并片：最早那条当代表，`mentions`/`verified` 累加，被并掉的 id 记在 `mergedIds` 里，所有边改指向代表；`counts.merged` 报并了几片。派生层一个字没动——那是她的记忆，不是画图的事。
  4. **顺着这三条往下游查出来的两处（同一轮修的）。** ① 并片只并了点和边，下面的「判断曲线」还按每条旧句各画一条，于是图上并了、曲线没并；现在 `tracks` 也跳过别名。② 实心/还在用/最后想起时间原来只按代表 id 查，若实心的是被并掉的别名，代表点会画成空心；现在三个字段都在并片内取并集（最后想起时间取最大）。③ 上一版收单字收得过宽：`settleName()` 把低置信的单字候选全挡了，连「陈」「张」这类单字姓也一起丢。改成只挡单字**动词**（`NAME_VERB_CHAR`），单字姓照旧能落定。
  测试：`test/memorymap.test.mjs` +3（立场读 `members`、单字残段退回「你」、相同判断并片并累加）+ 一条曲线并片断言；`test/derive.test.mjs` +2（低置信单字动词不落定、单字姓照旧；`nameForDisplay` 兜底）；全量 **3660 pass / 0 fail**（259 个测试文件）。
- **称呼被系统记成了「因为」（2026-12-02，外部报告：1.1.6 真机）。** 那台机器的 `events.jsonl` 里躺着一行 `meta`：`name-set:因为`，于是身份文档每天写「你管他叫「因为」」，人物档案里还长出一个叫「因为」的人（531 次、跨 9 天、166 次在夜里）。她自己的判断没错：「『因为』是个连词——系统大概是按字面从我的话里摘了个词下来当称呼」。
  1. **抓名字的判据漏了虚词。** `looksLikeName()` 原来按字否决（「的了吗呢吧…」），而「因为」「所以」「但是」两个字都不在那张表里，于是整词通过。改成**整词否决**：连词、副词、常见口头语（约 70 个）一律不可能是称呼；「因为阿辰」这种把虚词和名字粘在一起的截断也挡掉；顺手否决「伯母」这类关系称谓。
  2. **旧标记本身在 1.1.7 已经失效**（`name-set:` 显式忽略），但那只保证升级后不再按「因为」叫她——抓名字的漏洞还在，下一条同样形状的句子仍会写进 `owner-name:`。这一版补的就是这个洞。
  3. 升级后那一局不会自动变回真名：她在那段时间里说过的「今天下午叫你吸溜」会被重新认出来（低置信，这局本来就没有别的名字）；如果她没这么说过，文档会诚实地写「你还没想好怎么称呼」。
  测试：`test/owner-name.test.mjs` +2（虚词两边都不认、正常称呼照旧；`name-set:因为` 那一局升级后不生效、她的原话能被认出来）；全量 **3640 pass / 0 fail**（259 个测试文件）。

- **观测台两个只读接口会把宿主卡住十几秒（2026-12-02，同一份报告：1.1.6）。** `/dsh-fish/bili/state` 一次 4~8 秒、`/dsh-fish/comment` 一次 8~15 秒，越晚越慢；期间宿主单线程被占着，她的会话跟着发顿。这两个接口都是「打开页面顺手问一句」，答案晚一分钟没有关系：
  1. **失败的答案也缓存 30 秒**——B 站连不上时原来不缓存，页面每刷新一次就再卡一次；同一份答案一分钟内直接复用（登录过期这种稳定结论同样缓存）。
  2. **同一个键同时只打一趟 B 站**（single-flight）——几处并行请求不再各打各的。
  3. **评论扫描有预算**：一轮最多 9 秒、单个请求 6 秒超时，超时就交上一份结果（60 秒内的缓存），不把这一轮挂死。原来 `scanReplies` 默认每个请求 12 秒、最多扫 6 个楼，慢的时候能叠到一分钟。
  测试：`test/bili-state-cache.test.mjs` +1（评论扫描缓存 60 秒、换一天重扫、空缓存不算命中）；全量 **3640 pass / 0 fail**（259 个测试文件）。
## 1.1.7 — 2026-12-02

- **设置页还有一个「越养越慢」的坑：一致性 / 可预测性每开一次就重算一遍，而且句数翻倍、开销四倍（2026-12-02，issue #184 第四条续，用户）。** 报告人只提到 `/state` 的稳定指标；顺着把首屏每条路由都量了一遍，发现 `lib/derive.js` 的 `consistency()`（跨阶段两两比）与 `novelty()`（新句 × 旧句）都没有缓存，而它们每开一次设置页就跑一次：
  1. 本机 1760 条账本、67 句：`consistency` 25ms；造到 400 句是 404ms，2000 句要十几秒——**不是线性，是平方**。
  2. 改法：按「句数 + 句子指纹」记住上一次的答案（`resetDeriveCache()` 一并清掉）；`novelty` 的键里再带当天，跨天自然重算。同一批句子再问：400 句从 374ms 降到 0.4ms。
  3. 顺手：`writeInboxFile()` 内容没变就不写盘（开一次设置页原来要重写一遍 `inbox.md`，Windows 上 12ms → 1ms）。
  4. 同批实测（没改）：本机 305 个文件的 `/move` 只数 9ms；`/history` 365 天 3ms；`/diary` 2ms；`/browse` 3ms；`/notify` 1ms。首屏剩余大头仍是第一次 `deriveSelf`（本机 183ms、他机器 837ms）与后台抽样——后者已挪到后台，并在有人等的时候先让路。
  测试：`test/derive.test.mjs` +1（同样句子复用、换句子不能撞键、跨天重算）；全量 **3637 pass / 0 fail**（259 个测试文件）。

- **私聊里分不清「他」和别人（2026-12-02）。** 桥接了 QQ 好友之后，朋友的私聊和主人的私聊走同一个 `/say` 入口：不带 `guest` 就按「他本人」算——别人的话会进他的记忆、涨他的轮数、甚至把称呼改掉（群里那次是同一个病的另一面）。新增 `config.bridge.ownerIds`（最多 20 个、每个 120 字以内，不进设置页）：
  1. **不填 = 老行为**，私聊不带 `guest` 就是他，老部署一行都不用改；
  2. **填了 = 私聊只认名单**：桥报的 `speakerId` 在名单里才算他；不在名单、或这条根本没带 `speakerId`，一律按外客（严格档：宁可少认，也不把别人记成他），并留一行 warn 日志（带 `speakerId` / `channel`）指路；
  3. **只作用于私聊**，群聊仍只看 `owner: true`；两者冲突时以名单为准；
  4. **回执能核对**：`as` / `asNote` 会说清是「id 不在名单」还是「桥没报 id」。
  代价写在文档里：填了名单、桥却只在群消息里报 id 时，主人自己的私聊也会按外客算（不回记忆）。
  测试：`test/people-say.test.mjs` +1（名单内=owner、名单外=guest、没带 id=guest、群聊不受影响、朋友那句不进 `heard`、名单清空回老行为）、`test/bridge-claim.test.mjs` 的默认形状补 `ownerIds: []`。全量 **3636 pass / 0 fail**（259 个测试文件）。`README.md` 新增「想把她接到 QQ / 微信 / 别的聊天软件（桥接）」小节做指路，契约正文仍在 `AGENTS.md` §7.1。

- **设置页那 3 秒不是哪一条路由慢，是四条路由各算了一遍，再被后台抽样一段段噎住（2026-12-02，issue #184 第四条）。** 报告人 1.1.6 复测：`/state`、`/status`、`/notify`、`/diary` 几乎同时 3.08 秒收尾、`/inbox` 6.4 秒（`/move` 已经好了：默认 15ms、`?full=1` 260ms）。查下来三处：
  1. `lib/selfdoc.js` 调 `deriveSelf` 时传了 `now: Date.now()`——缓存键里带上只属于那一毫秒的时间桶，`/notify` 和 `/state` 的键永不相等，同一份派生各算一遍（冷算 837ms，四条就是 3 秒）。
  2. `/inbox` 先 `readInbox(200)` 再 `writeInboxFile()`，后者内部又读一遍事件流——同一个请求把两千多条事件读了两遍。
  3. 后台稳定指标每一段派生动辄 700ms，原来只在段间 `yieldLoop()` 让一轮，页面这波请求会被它一段段噎住。
  改法：① `selfdoc.js` 不再传 `now`（派生里所有 now 依赖都是天为单位，五分钟桶改不了任何一条；事件变了键自己会变）；② `writeInboxFile(root, { limit, box })` 收下已经读过的那份，`/inbox` 不再读两遍；③ 新增 `lib/loadgate.js`（`enterLoad` / `leaveLoad` / `waitQuiet`）——`lib/observe-http.js` 的 `makeGuarded` 处理每条请求时进闸、`finally` 出闸，`lib/quality.js` 的后台抽样每段之前 `await waitQuiet()`：有人在等就让路，等这波请求过去再接着算（15 秒兜底，不让后台饿死）。
  没采纳的两条：他提的「给 `deriveSelf` 加 single-flight」在同步函数上不成立——Node 单线程里路由本来就是排队不是并发，真正让人重复算的是键不相等（已修）；「把 stability 挪 worker thread」暂不做，先把阻塞源拆掉再看要不要搬。
  测试：新增 `test/loadgate.test.mjs` 3 条、`test/quality-lazy.test.mjs` +1（有人在等时后台不抢）；全量 **3636 pass / 0 fail**（259 个测试文件）。

- **白名单被一次请求整份换掉，她当场失语，而用户查不出原因（2026-12-02，issue #191 第九、十节）。** 外部报告人装了 dsh-master，用它调 `POST /dsh-fish/config` 试一个工具名认不认——body 里 `tools.allow` 只写了两个玩具名字。接口当场 200，白名单从 48 项换成那两项，两条会话一起失语（连 bash 都调不动），她只会答「这件事我做不到」。查出来有三处该改，这一版改了：
  1. **收缩保护（D1）**：提交的名单里少了盘上原有的任何一个名字，算一次收缩——默认 409，不写盘、不换刀，回包里 `shrinking/removed/before/after` 四个字段把账摆清楚。要真删，提交方带 `allowShrink: "confirm"`：设置页在用户亲手删名字、亲手按保存时自动带上；外部脚本拿一份小列表试形状不会带，那正是要挡的那一下。**两种情况不算收缩**：少了的那几个本来就不是这台机器上的工具（issue #14 那种盘上残留的废名字，`sanitize` 丢掉它不算砍手），以及提交的就是盘上那份（自动保存每次整表回传，不能天天 409）。
  2. **收缩要留能查的账（D3）**：带 confirm 真删掉的那一次，日志从一行 info 换成 `[error]` 级，写清「少了哪几个」「从几项变几项」——过去只有一条 info、而且只有总数，两天后翻日志看不出少了什么。
  3. **第十节那条日志补全**：`preset` 没挂上时，除了说「缺了 preset 才会有的那几件」，还要写出这条会话是哪套组合（`agentPresetOf()`：先问会话投影 `agentPreset`，再问 header，都没有就明说「问不出来」，不编一个名字），并给出补回来的动作——在 DSH 里重建这条会话，或桥接部署把桥的 `agentPreset` 填上、直接走 `POST /dsh-fish/say` 的 HTTP 投递（不要 `resume` + `prompt`）。
  4. **按族一键补齐（C）**：「装了但没放行」那一块里，每个族标题右边多一颗「补齐 N」（N 是这一族里还没放行的个数），整块顶部多一颗「全部补齐 N」。它只往框里**加**名字（已经放行的原样留着、不重复写），并且只加这台机器上真有的那些；点完仍要按「保存设置」——起草本身不发请求，回执与说明照旧这么讲。
  **明确不做**的两条（也写进 issue 回复）：不把 own 层（`ops_*`、`subagent` 这类）默认放行——`lib/restrict.js` 里写死的注释就是「own 层漏出来的是 subagent，她能借它派生一个拥有全部工具的子 agent」，`test/restrict.test.mjs` 有三条测试守着；也不放弃工具面收窄本身——收窄和「不在放行名单里的插件工具说明自动删掉」（`lib/identity.js` 的 `trimToolDocs`，省钱也省干扰）是同一个机制的两个面，`config.tools.allow` 只做加法。
  测试：新增 `test/allow-shrink.test.mjs` 5 条（409 不写盘、confirm 放行、error 账、整表回传不挡、废名字不算收缩）、`test/fill-family.test.mjs` 6 条（补齐个数、只加不减、全部补齐、不自己发请求、没有可补时不挂按钮）；`test/preset-missing.test.mjs` +3（组合名从投影读、问不出来就明说、写清补回来的动作）。全量 **3631 pass / 0 fail**（258 个测试文件）。

- **改称呼这件事，全面过了一遍（2026-12-02，用户「再检查一下，这个改名还有没有别的问题」）。** 查出四处，前两处是真漏：
  1. **经桥投递时，他改称呼一次都没生效。** `/say` 把消息交给宿主时带的是 `say-…` 的 `rpcId`，`classifyMessage` 按既有约定把它判成插件消息，永远进不了 `onHuman`——而 `noteOwnerRename` 只挂在那条路上。按推荐方式只发 HTTP 的部署（桥不建 DSH 会话）整条通道都不通。改法：把 `noteOwnerRename` 提到 `lib/turns.js` 模块级并导出，`lib/say.js` 在递话之前按场次再走一遍（书房/私聊、有正文才走）。
  2. **日常句会被截成假名字。** 「我叫车了」截出「车」、「我是说真的」截出「说真的」、「我是认真的」截出「认真的」——单字通道太宽，且「以后别叫我老张，叫我阿辰」被否定闸挡住后就再也不看第二个匹配。改法：`pickOwnerRename` 遍历每一条正则的所有匹配，单字只认「叫我 X」，「我叫 X / 我是 X」至少两字，并补一组明显的动词/虚词开头黑名单。现探针 18 例全对。
  3. 出口脱敏只认**当前**名字：改口之后旧名字（往往正是写错的那个）还留在她要发的文字里，会漏到群聊与公开评论区。新增 `redactOwnerAll()`，按 `model.ownerNames` 把每个生效过的称呼都换掉（长的先换），`lib/say.js` 与 `lib/comment.js` 改用它。
  4. 顺手修了两处注释/测试标题里的旧标记名（`name-set:` → `owner-name:`）。
  测试：`test/channels.test.mjs` +2（`/say` 私聊落 `owner-name:`、群聊不落）、`test/owner-name.test.mjs` +2（日常句不认 + 单字规则、前一个被否定时取后一个）、`test/redact.test.mjs` +1（多名字与长名优先）。全量 **3617 pass / 0 fail**（256 个测试文件），`doc-check` 与 `pack-check` 通过。
  已知边界（不改）：她第一次正式起名之前，这条路仍不开（保留「先起名」那一步）；私聊里不带 `owner` 也按他本人算（桥的既有约定）。

- **重开一局之后「看过的视频」还是旧的，账本行数也不动（2026-12-02，外部反馈）。** 报的是「重置大肥鱼之后，看视频的历史记录不会更新」。查下来数据一直是干净搬走的：`lib/reset.js` 把整个数据目录改名封存进 `dsh-fish-backups/reset-*`，事件流一起走，而「看过的视频」本来就只从事件流读（`lib/history.js`，没有任何单独存的历史文件）。坏在**这一屏没重新读盘**——`load()` 只在页面打开时跑一次，30 秒轮询只刷 `/status`，所以重置成功后「看过的视频」还停在旧那一份，重开卡上「现在有：账本 N 行…」也不动。刷新一次页面就归零，于是它看起来像「重置没生效」。
  改法：`doReset` 成功之后重读一遍盘（`await load()`，读失败不把「已重开」的回执换成红字），并清掉旧的筛选状态（选中的日期、搜索词、页码），免得停在一个已经不存在的日期上。
  测试：`test/client-copy.test.mjs` 补一条（重置成功后 `/history` 要重取、回执仍以「已重开。」开头、卡上变成「账本 0 行」）；反向验证过——把重读那一行去掉，这条会红。全量 **3612 pass / 0 fail**（256 个测试文件），`doc-check` 与 `pack-check` 通过。

- **群里别人一句「我是林汐，喊我汐就好」，被当成了他在改称呼（2026-12-02，外部反馈）。** 上一版（1.1.6）开的「他本人说『以后叫我 X』就记下来」那条路只看正文，没看这句话是谁说的：桥没声明 `scene` 的群消息会落成真人消息，正文却是「他在群里跟你说话了（汐）。这个群是 20002。…」再跟一句群友的自我介绍——`pickOwnerRename` 从后半句里抠出「喊我汐」，写成了他定过的名字。之后她照着把群里所有人喊成那个名字，而且这条是锁死的（`nameLocked`），她说什么都改不回来。
  改法两处：① `lib/turns.js` 的 `noteOwnerRename()` 现在只在「他本人私聊/书房说的」才算——场次是 group 或外客（`guest`）直接跳过，正文开头像群消息转述（「在群里」「这个群是」「[渠道：」这类抬头）也跳过；判错方向是少认一次，他再说一遍就行。② 标记从 `name-set:` 换成 `owner-name:`，`lib/derive.js` **显式不认**旧标记——那两天里写下的可能都是群里别人的自我介绍（如 `name-set:汐`），留着等于让新一版继续按错的名字叫她；事件流不改，只是那几条从此不参与派生。
  测试：`test/owner-name.test.mjs` 补一条「旧标记不再生效」；`test/turns.test.mjs` 补三条端到端（群聊场次不落、外客不落、桥没声明场次但正文是群转述也不落）。全量 **3611 pass / 0 fail**（256 个测试文件），`doc-check` 与 `pack-check` 通过。

- **桌上那件东西回读时只剩一个名字，她于是把「做了什么」和「看来的」压成同一层（2026-12-01，issue #190）。** 外部账本里三例是同一个形状：她留下的是《面包剑，九格》（从一条拿面团做剑的视频里挑九帧排成一页），第二天回读成「扇子剑刀是我折的」——标题里最强的名词是「面包剑」，做过的九帧排一页被压成「折了剑」，看过的那两条视频也挤进同一层。作者自己已经把它说清：「空格子不肯空着，就长出最顺口的字」「是我在借——从人那儿借一个体验过来，贴上我的名字」。
  改法不给标题加解释，而是把她自己当时写下的那句「想做成什么样」一起摆回去：`worksForDesk()` 的 wip 多回一项 `intent`，身份段「这些天」、桌上那一摞、换屋的交接页、动手回合的处境段四处都念成「……你当时想做成的是「……」（≤24 字，她自己的原话，不缩写意思、不加评价）。
  测试：`test/works.test.mjs` 的 deepEqual 跟着补 `intent`；persona-golden 的 14 个快照逐字未变（夹具里 intent 为空时不追加，产出一样）。
- **四张卡补一条「今天没有」的出口（2026-12-01，issue #190 第 3 条）。** `hold_question` / `say_no` / `own_hands` / `first_doubt` 原来只有「去做」这一条路，没有那一件事时她只能凑一件出来——凑出来的就成了账本里的假动作。现在四段都在末尾补一句同语气的退路（「就说没有——这一张就空着」「空着不要紧」），不是「不许编造」的训令，也不提「系统」。
- **「我做过 X」这句话，账上到底有没有那件事：先只记不摆（2026-12-01，issue #190 第 4 条，观察版）。** 新增 `lib/didclaim.js`：她这一轮说出口的话里，认出「我 + 动手动词 + 完成体 + 宾语」的句子（两种说法：`X 是我 V 的` / `我 V 了/过 X`），再去已有的账里对——动过手（`use:` / 作品表 / `file:` / `letter:` / `diary:`）算对得上；只有看过读过（`watched:` / `look:` / `looked:` / `browse:` / `mat:` / `voice` / `heard`）记 `borrowed`；两边都没有记 `unbacked`。落成一条 meta（`claim:<日> <state> <动词> <宾语>`，`refs` 指回那句原话），一天最多两条、同一件 7 天内只记一次，另写一行日志。
  判据宁可漏报：否定、假设、转述、意愿、空宾语、看见类动词（看/读/听/翻…）一条都不判；把字句与倒装是不覆盖的已知边界。**这一版不改她的话、不进 beliefs / 立场 / 身份文档、不摆给她看**——先量两周，再决定要不要按「账本事实」的口气摆回她眼前。
  测试：新增 `test/didclaim.test.mjs` 10 条（两种说法、13 种不判写法、已知边界、取证两摞、三态判定、跨证据字重合、落盘与 refs、对得上不写、两条上限 + 7 天去重、空目录不抛），全量 **3607 pass / 0 fail**（256 个测试文件）。

- **反馈页换回 1 群（2026-12-01，用户要求）。** 群二维码换成 1 群的图，提示从「只能扫码进群」改成「群号：615628177 —— 扫码进群，或者复制这个号去搜」；`test/ui.test.mjs` 的反馈页断言跟着换成新群号与两种进法。
- **「认识人」第二批：单字名不再把整条判断弄丢，星图上听来的话也连到人（2026-12-01）。** 上一批补了「正文点名别人时不轻信 about」，但守门对单字名也生效：她叫「阿辰」、判断里写「猫粮没了」，`about` 被清空后这条谁也不挂——比错挂更坏。现在单字名不算「点名」，且单字名时让 `who` / `topic` 压过 `about`（「猫粮」那条至少还能靠 topic 挂对）。
  同一批：`her_person` 明确收「书里、视频里的人」（`about` 写没登记过的名字会被拒，wiki 与登记提示各补一句）；`her_people` 第一行永远是你本人，写她此刻怎么叫你，改名自动跟着换、旧称呼不再能当名字查到；记忆体检页多一块「归属看着别扭的」只读审计（`about` 与 `who` / `topic` 对不上、正文点了别人），只列不改；星图把 `heard` 节点连到对应的人（虚线，`hearsay`）。
  测试：新增 6 条（单字名不丢 + topic 压过 about、审计三条、owner 第一行跟名字走、体检 attribution 有/无、hearsay 边），全量 **3597 pass / 0 fail**（255 个测试文件）。
- **改一次名字，旧称呼下的判断就全部脱挂（2026-12-01）。** 1.1.6 修的是「改口能不能被认出来」；这一条修的是认出来之后仍会丢的那一半：`deriveSelf` 只把**当前**称呼交给 `peopleOf`，而她用旧称呼写下的 `topic` 还留在账本里——星图上「主人」那个点一条线都没有、人物档案里也少了这几条，就是因为名字表里只剩新名字。
  改法：`deriveSelf` 把**真正生效过**的每个称呼都记下来（`nameHint`），随 `model.ownerNames` 一起交给 `peopleOf`（最近的在前、最多 8 个）；`peopleNames` 也按这份表判「这句是不是在说某个人」，旧称呼下的判断不会再被当成「关于世界」印进「你自己说过的话」。旧名字不覆盖新名字：人物节点的标题仍取最近一次生效的称呼。
  测试：新增 1 条（主人 → 阿辰 → 旧称呼下的两条判断都挂回来），全量 **3591 pass / 0 fail**（255 个测试文件）。
- **星图上不再预设「主人」这个词（2026-12-01）。** 她怎么叫{T}，那个点就写什么；还没称呼时写「你」。原来写死「主人」是为了不把用户的名字烙进公开版的图里，代价是改名之后图和事实对不上——她叫「阿辰」，图上还写「主人」。名字只出现在本机的设置页里，不随包发出去。
  测试：新增 1 条（有称呼写称呼、没称呼写「你」）。
- **宿主的时间头被当成「他说过的话 / 别人说过的话」，翻回忆时冒出来（2026-12-01，X01）。** 0.9.x 把会话开头的 `Browser time zone for this request…` / `Time sampled while preparing…` 记成了 `heard`；群里开了「记下别人说的话」时，同类文本也可能落成 `voice`。事件流只追加、删不掉，于是她翻「浏览器时区」时能翻到一条机器留的痕。
  改法：写入侧先在 `lib/hear.js` 拦——`heard`、群友 `voice`、`hearTurn` 三条落盘路径都过 `looksLikeSystemHeard()`，命中返回 `{written:false,why:'system-text'}`，不再往账本里添；读取侧在 `lib/recall.js` 的候选收集里跳过 `heard`/`voice` 的同一类文本，老记录一个字节不动，只是翻回忆时看不见。判据补了 `Browser time zone for this call` 这一种写法，仍只认行首（句中引用不算）。
  `lib/wiki.js` 的说明同步改成「记录本身还在，但翻回忆也不会把它当成一句话翻出来」。
  测试：新增 `test/machine-text.test.mjs` 6 条（判据、三条写入口、读出口、正常话不误伤）；冻结考卷的噪声题 X01/X02 转干净，负题/噪声 9/9 全部不返回，首条 11/12（只剩 A01 的群友归属未做）；全量 **3589 pass / 0 fail**（255 个测试文件），`doc-check` 与 `pack-check` 通过。

- 测试从 1.1.6 的 3581 条加到 **3637 条（+56）**；`node --test` 全绿（3637 条 / 259 个测试文件），`doc-check --actual 3637` 绿，`pack-check` 255 个文件 3.2 MB。

## 1.1.6 — 2026-12-01

- **两处认人/认称呼的错挂：星图把话连到别人名下；她改口叫回旧称呼后，主人节点一条线都不剩（2026-12-01，用户转来复盘与真机截图）。**
  ① 复盘文件记着：她第一次用 `her_person` 记人时，回执写着「以后写判断时 about 填 p_…」，她当成通用要求，把讲主人的判断也填成那位朋友的编号——8 条带 `about` 的判断里 7 条填错，而归属优先级是 `about` > `who` > `topic` > `refs`，于是七根线全挂到了别人名下。
  ② 截图里：15:29 她写「我打算以后叫<新名字>」，插件把对她的称呼改成新名字；15:30 她改口「以后还是叫主人」，这条措辞不在称呼识别规则里（老壳要求「时间壳 + 叫」，中间隔着「还是」），称呼没改回去；`topic` 写「主人」的三条判断因此全脱挂，主人节点 0 连线。
  改法：`lib/derive.js` 新增「回切」壳（`还是/仍然/仍旧/照旧 + 叫/喊/称呼`、`改回/换回/恢复 + 叫/为/成`），排在所有老壳之后——只认她用过的旧称呼（`pickNameHit` 新增第三参 `known`，由 `deriveSelf` 把已经定下的名字与 `NAME_SET`/`IMPORT_NAME` 记过的名字递进去），拿不准的（「以后还是叫外卖吧」）一个字都不动。`lib/people.js` 新增 `namedIdsIn()` 兜底：正文只点名了一个认识的人、而 `about` 写的不是这个人时，不信 `about`，照 `who`/`topic`/`refs` 重算；正文没点名或点了两个人时照旧。
  文案改了三处，让这条错误通道不再被教出来：`her_person` 的回执与工具说明都收窄成「写**关于这个人的**判断时才填」，`growth_commit` 的 `about` 说明补上「填错会挂到那个人名下」。
  测试：新增 2 条（「以后还是叫主人」在没有旧称呼时不认、有旧称呼时认回；`about` 指向老王、正文点名主人时不挂到老王名下，点名老王或没点名时照挂），全量 **3583 pass / 0 fail**（254 个测试文件）。

- **设置页里「迁移」那张卡把磁盘扫十几秒、B 站登录状态每次现问一趟（2026-12-01，issue #184 续）。** `/move` 原先递归 `readdir` 之后对每个文件再 `await fs.stat` 取大小，几千个文件在 Windows 上要十几秒（安全软件逐件扫盘），那段时间磁盘被占着，她回话也跟着慢；`/bili/state` 每开一次设置页都现发一趟 `api.bilibili.com`。
  改法：`lib/move.js` 新增 `countFiles()`，只按目录项数文件、不逐件 `stat`（`readdir` 的 `Dirent` 本身就带「是不是文件」），大小改成十分钟缓存 + 后台单飞补算——第一次打开先给「N 个文件，正在量大小…」，四秒后前端再取一次就有数；`?full=1` 仍可强制同步重量。`/bili/state` 加一分钟缓存（同一个家 + 同一份 cookie 才算同一条），`?fresh=1` 绕过；没连上 B 站时不缓存，下一次还能重试。
  本机实测（305 个文件）：只数 11ms、全量 134ms、命中缓存 5ms。+1 条测试（缓存新鲜度），`moveStatus` 旧用例改成「默认 `bytes: null` + `sizing: true`、`full: true` 才给数」，3568 全绿。

- **「看过的视频」是一列 80×50 小图，一天刷二三十条时整屏长得几乎一样（2026-12-01，用户要求参考 dsh-bili-scroll 的两列布局）。** 原来每行是缩略图 + 一行标题，一屏十几行；直接改成两列之后，原先按 12/10/8/6 条的档位又会在最后一行剩一张孤图。
  改法：列表改成两列大图卡片并**按天分块**——每块一个日期头（这一天几条），下面是 16:9 封面 + 最多两行标题 + 来路/UP 的网格，整张卡片点开原视频；封面取不到时保留 16:9 灰底，卡片高度不抖。分页仍按条，改成偶数档（≤8 条全放；一天 >20 条时 6 条/页，其余 8 条）；某一天跨页时日期头接着页首、报「本页 n / 共 N 条」，右边「只看这天」直接收窄到那一天；翻页后把列表顶端带回视野，敲搜索词时不滚。
  测试：新增 2 条（25 条/天 → 每页 6 张、第二页仍是同一天；7 条/2 天 → 两块、不出翻页条）。全量 **3557 pass / 0 fail**（251 个测试文件），`doc-check` 与 `pack-check` 通过。

- **首屏每打开一次就重算一遍派生**（2026-12-01）。`deriveSelf()` 的缓存键原来是「事件总条数 + 整条账本指纹 + 一分钟桶」，而账本里 83% 是 `meta`、其中大半是 `seen:` / `quiet:` / `browsed:` 这类只给调度器和观测台看的记账——真机上每写一条，整份缓存就作废；一分钟的桶又让每次打开设置页都必定重算一遍。现在键里跳过「派生根本不读」的记账型 `meta`（`browsed` / `quiet` / `wakefail` / `sched` / `fired` / `proactive-turn` / `drive-spend` / `table` / `watched` / `look` / `sleep` / `rest` / `think` / `cmatch` / `nudge` / `probe` / `use` / `testask`），不认识的 `meta` 前缀照旧算「会改她」（宁可多算一次）；`seen:` / `wake:` / `start:` / `looked:` / `mat:` / `askref:` / `stage-was:` 这些会改结果的照旧进键，`meta` 里更大的 `day` 单独进键（老账本没有 `start:` 时天数就靠它）。时间桶同时从 1 分钟放宽到 5 分钟——派生里所有用到 `now` 的地方都是天为单位，五分钟改不了任何一条。实测同一份 1730 条账本、连开 8 次设置页并持续写记账 `meta`：冷算 1 次、118ms（原来 8 次、679ms）；往真实账本里加 200 条噪声 `meta` 后派生结果逐字相同。+2 条测试，3555 全绿。
- **设置页打开还是慢、而且这段时间里桥递过来的话会被吞掉（2026-11-30，外部反馈）。** 链条是：打设置页 → `/state` 里稳定指标要跑 24 次全量派生 → 十几秒同步跑完、Node 主线程被占住 → 桥 1.5 秒探测超时，判成「DSH 没启动」，那条消息就丢了。
  ① 缓存几乎必然失效：键原来是「事件总条数 + 末条 id」，而账本里八成以上是 `meta`（`seen:` / `wake:` / `use:` 这些后台记账，相邻两条中位间隔几秒），打页面那一刻基本是冷启动；1.1.4 加的 `deriveSelf` 记忆也救不了——24 次抽样每次删掉不同的 3 条判断，事件数组各不相同、指纹全不命中。
  ② 改法：`lib/quality.js` 的缓存键只认「会改她」的事件（非 `meta`，但认 `start:` 那种改起点的），再加 10 分钟 TTL 兜住剩余漂移；新增 `stabilityLazy()`——请求里只取缓存，没新值就扔到后台、按「一次抽样让一次 `setImmediate`」算，先返回上一份（`stale: true`）或 `pending: true`；几百条以内的新账本仍旧现算，第一眼就有准数。`/state` 改用它；界面在 `pending` 时写「正在量（后台算，不挡页面）」，不再印成「样本不够」。+2 条测试（第一次给 pending、只追加 `meta` 不失效），全量 `node --test` **3553 条全绿**（251 个测试文件）。

- **作息只有一段醒来时间：想「中午醒一段、晚上醒一段」的人做不到（2026-11-30）。** 真机上只能填一对起止时间，填了晚上就管不到中午——把两段并成一大段，中间那几个小时她会照样自己醒；只填一段，另一段就完全没有。设置页的说明也写死了「醒来时段只有 3 小时」，像是在劝人别调。
  改法：配置新增 `config.windows`（1–4 段，每段起止不同、允许跨零点），`config.window` 保留成第一段，老读取点与老客户端照旧能用；两边对不上时以 `windows` 为准。读取统一走 `lib/settings.js` 的 `windowsOf()`：醒没醒、算哪一天、定时睡醒落点都按全部段算。定时醒来按段长加权抽段、段内抽点，剩下的次数摊到这一夜**最后一段**结束——否则中午那一段一结束次数就被挤完，晚上那一段永远轮不到。设置页每一段一行，可加（最多 4 段）、可删（至少留一段）；`ask_owner` 问「换个时段」时只改第一段，别的段不动；`POST /config` 认 `windows` 并逐段校验。
  测试：新增 `test/windows.test.mjs` 11 条（段解析、跨零点归日、加权落点、最后一段结束、同步第一段、`nextWakeAt` 不越过最后一段），`test/client-copy.test.mjs` 加 1 条并改 1 条，`test/wake-spacing.test.mjs` 那条零点后的用例改成传真实醒来日。全量 **3551 pass / 0 fail**（250 个测试文件），`doc-check` 与 `pack-check` 通过。

- **三观只在每轮开头摆着，真碰上「要不要答应这件事」时，没有人把它递到她眼前（2026-11-30）。** `lib/cue.js` 的头注释原来写着「规矩不摆：规矩是硬约束，不是可对照的旧判断」，立场也没接进去。于是她的价值观只活在身份文档的开头，遇到事的时候用不上——可三观在现实里不是存起来给人看的，是遇事拿出来用的。
  改法：cue 的比对范围加上立场（`lib/stance.js` 的 `buildStances`）与自己定的规矩（`lib/selfrules.js` 的 `rulesOf`），走「原话二字组重合 ≥3」这一路，门槛仍是 0.6。三种东西三种口气，不混成一句：规矩是「这是你自己定下的规矩：「…」。跟眼前这件事对得上就按它来；对不上，按眼前的事。」，立场是「这类事上你站住过：「…」。要是这条还算数，就按它来；不算数了，就照眼前的事。」，判断仍是原来那句「只是你当时说过，不代表现在也这么想」。同分时 规矩 > 立场 > 判断——硬约束先于「当时说过」。碰不上就不摆，不因为它是规矩就每轮念一遍。

- **整份身份文档里没有一句是往前的（2026-11-30）。** 「你对自己的说法」只有回望：她解释自己刚才为什么那么想。她想长成什么样，一个字都没有——缺这一格，她只能从过去反推自己，长不出方向。
  改法：新增 `## 你想成为什么样`（`lib/becoming.js`），认她自己写的 `growth_commit`（topic 写「想成为」），只摆最近一条、带日期，不显示确定度也不显示改过几次；旧句不删，改口照旧走 `revise`。这一段不进「你自己说过的话」（`worldBeliefsOf` 剔掉它），可选段次序排在第 9——回望之后就前瞻。另加一张卡 `ahead`（stage 3，`everyDays: 365`，按成长期缩放）：一年问一次「一年之后，你想成为一个什么样的人」，给处境不给台词，告诉她怎么把这句话留住；上一句不到一年就不再问。

- **「你自己说过的话」那一桶不挂人，却一直没有名字（2026-11-30）。** 她以为那里只是「我说过的话」，不知道连起来是她对世界的看法——不命名，就只是一堆散话。加一句引导：「这些不关于某个人，是你对世界的看法：事情一般怎么回事、什么值得做、你信什么。」只加引导、不动段名：段名是装配、折叠、观测台三处共用的键。

- 测试：新增 `test/becoming.test.mjs` 3 条（取最近一句、没有就整段不出现、不重复印）；`test/cue.test.mjs` 补 3 条（规矩进比对、同分时规矩优先、碰不上不摆）。人格快照 7 个场景各多一行引导语，逐字 review 过，只有这一行变化。全量 **3539 pass / 0 fail**（248 文件）。

- **说明（wiki）跟上 1.1.5–1.1.6：84 → 86 条（2026-12-01）。** 新增两条：`on-phone`（手机上打开：设置页页签横滑与单列、输入控件抬到 38px、月历七列、星图底部三档抽屉与双指缩放；窄屏只改摆法不改内容）、`becoming`（你想成为什么样：只认她自己认下的「想成为」那句、只摆最近一条带日期、不显示确定度与改过几次、旧句不删、改口照旧走 revise、一年问一次）。
- 改九条：`set-wake`（作息改成 1–4 段、允许跨零点、每段一行、剩余次数摊到末段、问「换个时间段」只动第一段）、`move-reset`（重开之后是干净的：记一条戳记与退役名单，旧会话一律不许再被认领，交接页只看这一局之后，旧档封存不删）、`set-data`（「搬到新位置」先只数文件写「N 个文件，正在量大小…」、四秒后补上；B 站登录态一分钟内复用）、`star-map`（窄屏换底部三档抽屉、星盘两指缩放，桌面没改）、`belief`（遇事先拿规矩/立场/判断三样对照，三种口气分开、规矩同分优先；「你自己说过的话」加了引导语）、`recall`（硬范围「今天上午」「昨晚」不拿别的时候凑、软方向「最早」「几天前」没找到就退回普通翻法；问「怎么说的」先摆改过口的）、`cards`（第 3 段十一张 → 十二张，加「一年之后想成为什么样的人」，全目录四十七 → 四十八）、`people`（导入的人设里「称呼」写的是她自己的名字时只算一次猜测，你本人说一句就能盖过、以后导入也盖不掉）、`bridge`（桥只往家里递话时，她这一轮说出口的话也补记一条，翻得到自己说过什么）。1.1.5 的其余改动（发出去的话先抹凭据再发、翻回忆的来源标签、判决账）wiki 早已覆盖，不重复。
- 代词纪律（wiki 正文统一写 {S}）、别名黑名单、每段 ≤120 字都守住；`test/wiki.test.mjs` 15 条、`wiki-lint` 代词 0／别名 0，全量 **3581 pass / 0 fail**，`doc-check` 绿，预览 160077 字节 / 86 条 / 9 章。

- **她问「今天上午」「昨天下午」「最早」「几天前」时，检索只把它们当普通词，不按时间找（2026-12-01）。** 32 道检索考卷里，时间类 6 题虽然都命中，但只有 1 题第一条是对的：说「最近胸口疼」先翻到 11-20 那条加班旧事，说「上次说不想熬夜」先翻到 11-10 那句，说「最早说胸口疼」反而先给最近那条。原因是时间词被当成正文词参与打分，没有窗口、没有方向。
  改法：新增 `lib/timeintent.js` 只做查询解析——把「今天上午 / 昨天下午 / 昨晚 / 今早」解析成当天的时段窗口（凌晨 00–06、早上 05–09、上午 06–12、中午 11–13、下午 12–18、傍晚 17–19、晚上 18–24），把「最早 / 上次 / 最近 / 这几天 / 几天前 / 三天前」解析成方向或软窗口；`lib/recall.js` 先把时间词从查询里摘掉，再按窗口收候选，最后按时间排。**分数、solid 加分、认领加分都没动**：同一批候选里，时间意图只决定先后。
  两个防误伤：`今天 疤` 这种「日词 + 罕见正文词」不建严格窗口，否则会把窗口外的「疤」全滤掉；「说 / 讲 / 提」这类话题词出现时，排序先摘掉 `revise`，免得她问「上次说不想熬夜」时先翻到改口记录。软窗口（刚才 / 这几天 / 几天前）没结果时退回普通查询，硬窗口（今天上午 / 昨天下午）不退回。
  实测同一套 32 题：R@5 100%（23/23）、MRR@5 0.88 → **0.97**、首条 7/12 → **11/12**、时间类 6/6 第一条正确；只剩 A01（群友的话被自己的闲话压过）与 X01（时区注入被当记忆），不在本次范围。新增 `test/timeintent.test.mjs` 13 条；全量 **3581 pass / 0 fail**（254 个测试文件），`doc-check` 与 `pack-check` 通过。
  顺手修：写身份文档时 `deriveSelf` 没传 `now`，用的是 5 分钟缓存桶，冷落天数在桶内不跳（`test/absence-doc.test.mjs` 会红）；现在传当前时刻，身份里的天数与叫醒提示同一拍。

- **桥接说明没写「不标 owner 的后果」：群里他本人说的话会被当成群友，用户看到的是「鱼不认我」（2026-12-01）。** `/say` 与宿主 prompt 的判法本来不一样：`/say` 群聊没带 `owner:true` 一律按群友（跟有没有 `speaker` 无关），宿主 prompt 报 `scene:'group'` 或 `speaker` 也按群友；原文只在 `owner` 行写「不传 = 老行为」，容易让桥作者以为「不报 speaker 就退回他本人」。补了一份 `owner:true` 的示例、一段「不标的后果」，并把设置页说明里「或者干脆不报 speaker」这句错的改掉（走 `/say` 时报不报 speaker 都一样）。只改文档，测试条数不变。

- **检索只有“翻到了”和“没翻到”，没有一把可重复的尺子（2026-12-01）。** 新增 `tools/recall-bench.mjs` 只读检索考卷：冻结夹具 19 条事件、32 道题（正题 / 负题 / 时间 / 归属 / 改口 / 噪声），另有一份对真实事件流的 13 道题。默认读夹具，`--live` 读 `~/.dsh-fish`，`--json` 给机器读。**不改 `lib/recall.js` 的排序**，也不写任何账——先量现状，再谈改法。
  基线（2026-12-01）：夹具 R@5 100%（23/23）、MRR@5 0.97、首条命中 11/12、负题 7/7 干净、噪声假命中 1/2；真实 1742 条事件 R@5 100%（10/10）、MRR@5 0.83、噪声假命中 1/1。失败集中在：群友的话被最近的闲话压过；时区注入被当成记忆。

- **打设置页仍要五六秒：稳态指标一次要跑 24 遍全量派生（2026-12-01，issue #184 续，@mxc881031 复测）。** 1.1.6 之前的两处缓存是有效的——`/state`、`/beliefs`、`/memory`、`/rules` 现在各约 10ms；剩下的 5.8 秒全在 `lib/quality.js` 的 `stability()`：24 次抽样，每次删掉 3 条判断、重跑一遍全量派生，删出来的数组各不相同，派生缓存一次都命中不了。
  改法：读得到的判断通常只有四五条，C(5,3)=10 种组合被随机掷了 24 次——又慢又带抽样误差（同一份账本：8 次 0.367 / 12 次 0.381 / 24 次 0.380，而档线 0.35 就在旁边，换个种子就能换一句话）。现在池子小到 `C(n,k) ≤ trials` 时把组合枚举完（`comboDrops`），组合更多时才按 seed 抽样；缓存键再补上「快照里最大的 `day` 与末条 `ts`」，同条数、不同天数的两份账本不会撞键。前端同时在 `lib/client/01-state-load.js` 里把那 7 条 GET 和 `/state` 一起发出去（`batchP`），不再一条一条排在 `/state` 后面——`/state` 慢多久，整屏就空多久的日子结束了。
  实测本机 1742 条账本：抽样从 24 次降到 4 次（visible=4），首屏那一次从 368ms 降到 320ms，分数 0.3790 与 24 次抽样的 0.3803 一致。+2 条测试（枚举确定性、组合数超过 trials 时仍抽样），3567 全绿。
- **手机窄屏打开记忆星图：左侧那一列字压在盘上、右侧说明卡盖住半个屏、底部播放条右边被切（2026-12-01，用户选 A）。** 星图是一整块固定定位的页，390 宽下 `#hud`（左 26、250 宽）和 `#panel`（右 26、322 宽）互相叠，`#legend` 压着盘，页面里也没有一条按宽度写的断点、没有触摸手势。
  改法：只在 `@media (max-width: 700px)` 里重排，桌面一个字没改——常驻信息收进底部的三档抽屉（概况 / 筛选 / 单位，收起时只留 42px 把手），说明卡改成底部卡片（`left/right:10px;bottom:92px`，最大半屏，关掉它自己的拖动），顶栏搜索占满、输入 28px，底栏抬到抽屉上方、播放键 32px；那七条「第一次」不再画在盘左边的固定一列（窄屏没有位置放），改成抽屉「概况」里的「她走到这儿」清单；窄屏也不再画停播后的左栏、也不再给放不下的标签硬塞 `x=24` 的兜底位置。
  手势：星盘加双指缩放——`touches` 记两指位置，以两指中点为锚按 `d/起始距离` 缩放，范围仍是 0.30–9；两指时不再进入单指拖动，抬起一根手指时不当作点击，`pointercancel` 一并清理。全局 `canvas{touch-action:none}`，免得浏览器把捏合当成页面缩放。
  构建：`node tools/build-map-html.mjs` 重产 `lib/memorymap-html.js`（155,483 字符 → 247,428 字节），`--check` 一致。全量 **3565 pass / 0 fail**（252 个测试文件）；桌面 1440 与窄屏 390/360 都已截图核对。

- **手机窄屏打开设置页是「缩小的桌面版」：页签挤成几行、输入框顶出卡片、图表轴字缩到看不清（2026-12-01，用户要求适配 dsh-go 那类手机端）。** 只在 `@media (max-width: 600px)` 里重排，桌面规则一个字没改：页签改成一行横滑（不再折行），页面与设置项单列，输入/下拉/按钮抬到 38px（输入字号 16px，避免手机浏览器聚焦时自动放大），开关与 chips 保持原形，月历 7 列等分吃满宽度，历史卡片回落单列；压力表给 520px 地板、图表给 620px 地板，都装进可横滑的容器——窄屏下宁可横滑，也不把 750 宽的图压到轴字只有 5px。
  另外给 `Toggle` 加了 `data-dsh-adapt="off"`：dsh-go 的网页版会给正文区里的 `button` 兜 44×44 触控尺寸，开关是 40×22 的胶囊，不退出会被撑成方块。
  测试：新增 1 条（只在 600 以下生效、桌面规则逐字还在、单列/横滑/地板宽度/开关标记各就位）。全量 **3565 pass / 0 fail**（252 个测试文件），`doc-check` 与 `pack-check` 通过。

- **点了「重开一局」，新鱼房间里还能看见重开之前那几句对话（2026-12-01，外部反馈）。** 用户的原话是「理论上来说，重开一局应该重开的是纯净鱼才对」。查下来是三处漏的，不是一处：
  ① reset 只搬 `~/.dsh-fish`，宿主那边的会话只是**归档**、原文一个字节都没删（宿主 API 没有删除会话的入口）；群房、群友私聊房、桥认领过的会话、没认领的会话，连归档都没做——`lib/retire.js` 过去只收 home.json 那间屋子里的。
  ② 旧会话 id 没有记成「上一局」。桥拿着老 sessionId 继续投、或者有人从「已归档」里把旧会话放回来，它又被认成她的房间，新鱼一睁眼就在一段旧对话里。
  ③ 交接页 `buildHandoff()` 从 `talk-recent.json` 取原话时没有时间下限，旧档/恢复带回来的条目照摆。
  改法：`lib/reset.js` 重开后写一份戳记 `reset.json`（这一局的起点 `at` 与退役会话名单 `retired`，随新状态库重建、不进备份的恢复面）；`buildHandoff()` 只摆戳记之后的话；`retireHomeSessions()` 收 `extra`，`/reset` 与启动时兑现的意向书都把 `channels.json` / `bridge.json` / `unclaimed.json` 里的会话 id 一起归档；`lib/claim.js` 新增 `setRetiredSessions()` / `isRetiredSession()`，退役的会话不许认领、不跑装备回调，`boot()` 从戳记灌回；`sayToHer()` 遇到退役的 `sessionId` 当作没给，另建/另找房间；`adoptTalkSession()` 直接拒。**不删任何数据**：归档只是从主列表移进「已归档」，旧档整份封存在 `dsh-fish-backups/reset-*`。
  测试：新增 `test/reset-epoch.test.mjs` 7 条（戳记落地与新 root 无旧事件、老档没有戳记时退回 0、退役名单去重与上限、交接页只摆这一局之后的话、没有戳记时照旧、退役会话不许认领、额外 id 一起归档）。全量 **3564 pass / 0 fail**（252 个测试文件），`doc-check` 与 `pack-check` 通过。

- **npm 包里把前端带了两遍，而且「设置页空白」这一类事故没有守门（2026-12-01，社区分支 #173 之后的未合并收尾）。** 13 个前端分片（628.8 KB）和拼好的 `lib/client.js`（642.6 KB）一起发出去，浏览器只加载拼好的那一份，分片永远用不到；两个拼接脚本离开分片也跑不了，却跟着进了包。
  改法：`package.json` 的 `files` 白名单加三条排除（`!lib/client/`、`!scripts/build-client.mjs`、`!scripts/sync-pressure-formulas.mjs`）。`npm pack` 从 261 个文件 3.3 MB 降到 **246 个文件 3.2 MB**（解开 7.3 → 6.7 MB），`github:` / `link:` 源码直装不受影响（`lib/client.js` 一直提交在仓库里）。
  `.github/pack-check.mjs` 同时把这三样加进 `FORBIDDEN`，并新增一条硬要求：**包里必须有 `lib/client.js`**。这是 2026-11-13 那次「README 教人跑 `tools/check-install.mjs`，但 `tools/` 没进包」的同类保险——只检查 `lib/` 目录在不在不够，白名单改细之后漏掉一个文件，本地测试和 CI 都看不出来，只有装出去的人会看到空白设置页。
  顺带把 `test/rules.test.mjs` 的「`pendingOffer` 每个调用点都传 `offerLimits`」从写死 `observe-state.js` / `observe-config.js` 两个文件名，改成扫全部 `observe*.js`：观测台已经拆成多个子模块，只认固定文件名的话，新拆出来的文件里漏传会逃过守门。测试条数不变。

测试从 1.1.5 的 3533 条加到 **3581 条（+48）**；`node --test` 全绿（3581 条 / 254 个测试文件），`doc-check --actual 3581` 绿，`pack-check` 252 个文件 3.2 MB。

## 1.1.5 — 2026-11-30

- **桥整套走宿主 `/dsh-fish/say` 时，她的回话从不进事件流（2026-11-30，外部报告）。** 真机：桥不建会话、不开端口，所有消息 POST 宿主内的 `/dsh-fish/say`，投的正是她书房那条会话。面板「聊天」停在 26、33 天只有 83 条 utterance，而同期他来过 741 次；`her_recall` 翻不到自己说过什么。
  根因：`/say` 的 requestId 以 `say-` 开头，`classifyMessage()` 命中 `PLUGIN_RPC` 判成 `plugin`，`turns.js` 的 `onHuman → settle` 都不跑；1.1.2 只把「交接页」那一半搬进了 `say.js`，「把她的回话补写成 uncommitted utterance」那一半还留在 `turns.js` 的 `settle` 里——于是两边各让一步，谁也没写。
  改法：`lib/say.js` 在群聊/外客那段之后，对**家里私聊**（`atHome`，不要求桥传 `owner`）补一条 uncommitted `utterance`，口径与 `settle` 一致：一轮一条、`who:{id:'owner'}`、2000 字上限、只写 `uncommitted`（她已经 `growth_commit` 认领的那句不重复）。`bridge.dirs` / `bridge.port` 与这个缺口无关：桥不建会话、不走投递口，填了也帮不上。
  新增 3 条测试（书房经 /say 落一条、没带 `owner` 也落、一轮两段合成一条）；全量 **3533 pass / 0 fail**（248 文件）。

- **导入时把她的名字填进了「她管他叫什么」那一栏，从那以后身份文档每轮都写「你管他叫「林汐」」，她照着把对方喊成自己（2026-11-30）。** 外部那台机器换过一版人设，交接单「称呼」一格填的是她的名字；`lib/import.js` 把它写成 `import-name:林汐`，`lib/derive.js` 读到就直接当高置信称呼，`lib/persona.js` 每轮重生成身份文档时拼成「你管{T}叫「林汐」」。而他能做的只有一句「以后叫我俊儇」——认称呼只读她的话，导入写错之后没有正规通道能盖回来。改法两条：
  ① 导入带来的名字降成一次猜测：只在这局还没有称呼时采用，而且只算低置信；她自己叫出一个名字就能改掉，以后再导入也不会盖掉她已经定好的。
  ② 他本人在会话里定的称呼（「以后叫我 X」「我叫 X」）写成 `meta name-set:`，高置信压过导入名和她后来猜的名字——但这条路**要等她第一次正式给他起过名**（`deriveSelf` 新导出的 `namedByHer`）才开：起名这件事留给她，他只能在之后改口。自动识别「明显有问题的称呼」再开通道没有做，误判的代价是让她记错人。
  +8 条测试（`test/owner-name.test.mjs` 6 条正反例与 A/B 语义，`test/turns.test.mjs` 2 条端到端钉住真机上那条路）。全量 **3530 pass / 0 fail**（248 个测试文件），`doc-check` 与 `pack-check` 通过。
- **同一类事故反复出，修完只验证「这一次好了」，下一次换个入口又踩一遍（2026-11-30）。** 新增第一套 20 条真实事故考卷，全部从 `CHANGELOG.md` 里复发过的坑里挑，冻住当时的输入、时钟、配置与事件流，断言落在出错那一层：
  ① `test/cases.test.mjs` 16 条脚本/状态层：谁说的（4）、交接页/换房（5）、静默失败（2）、Windows IO/编码（3）、派生缓存（1）、版本/基线（1）。
  ② `test/cases-model.test.mjs` 4 条模型输入层：交接页最后两句原话与顺序、身份段预算压到 1 时核心段不丢、主人代称改「她」时称呼跟着走、检索行来源标签按事件来路给。
  判据只有一条——把当时的修复改回去，对应那条必须红；只复述修复、不冻输入的用例不算考卷。一次性代码错（`md is not defined`、游离 `</script>`）仍交给静态检查与构建检查，不硬塞进考卷。
  全量 `node --test` **3522 pass / 0 fail**（247 个测试文件），`doc-check` 与 `pack-check` 通过。

- **发出去的话只要带一个路径或一串凭据，整句就被丢掉——她连改的机会都没有（2026-11-30）。** 出口原来只有一档：命中 secret/leak 就整条返回空，`speak` 只回一句「这句先不说了」。现在改成两段：
  ① `lib/guard.js` 新增 `redactSensitive()`：凭据连键带值、`sk-`/Bearer、32 位以上随机串、盘符/UNC/家目录、`AGENTS.md`/`events.jsonl`/`config.json` 这类文件名、`.dsh`/`.dsh-fish`、uid/mid、私聊字样、邮箱、手机号，先换成〔凭据〕〔地址〕〔本机〕〔账号〕〔私事〕〔邮箱〕〔电话〕。
  ② `screenOutgoing()` 抹完再复查：还命中才整句拦；抹干净就照常发，并在返回里带 `redacted:true`，`lib/speak.js` 记一行「出门前抹掉了一处不该说的」。只剩占位词、没有别的话时（整句就是一条凭据/一个路径）仍按拦下处理，不把「〔凭据〕」当评论发出去。拦下时仍然告诉她这一句没发出去。
  ③ 顺手修掉路径规则把 `https://` 里的 `s:/` 当成盘符的误伤（`/(?<![A-Za-z])[A-Za-z]:[\\/][^\s]*/`）。
  `test/guard.test.mjs` 与 `test/owner.test.mjs` 改成新语义：凭据/路径被抹掉、整句保留、复查不再命中；只有抹不干净才 `ok:false`。

- **翻回忆只看到「{T}说：」「读到别人说：」，分不清这条是亲耳听的、转述的还是自己记的（2026-11-30）。** `lib/recall.js` 新增 `sourceTagOf(ev)`，给每行加一个短标签：`亲见` / `转述` / `我推的` / `自记` / `未验`。判据只看事件本身与已有的 `basis`：`heard`/`answer`/`test` 算亲见；`diary`/`meta` 算自记；`narration`/`dream` 算我推的；`voice` 带 digest 算自记、否则转述；`utterance`/`revise` 没写 basis 算自记、空数组算未验、含 told/work 算亲见、含 relayed/crowd 算转述。标签只加在检索行末尾，不改存储、不打分、不进身份文档。

- **她为什么醒、为什么没醒、回没回，只有运行日志里散着几行，事后对不上（2026-11-30）。** 新增 `lib/decisions.js` 与 `decisions.jsonl`：每轮记一行 `{v,at,kind,code,why,woke,replied,model,source}`。
  ① `lib/turns.js` 在她说话/接着上一轮时记 `human`/`continuation`；`lib/scheduler.js` 在主动回合的每个早退点与终态记 `off`/`window`/`away`/`rest`/`cap`/`no_material`/`no_new`/`busy`/`hot`/`silent`/`turn`/`tool`/`deliver_fail`，`off` 只在状态变化时记一笔，避免每分钟刷账。
  ② 只记不用：不读回她的提示词、不参与判醒、不给她看分数或排名；`why` 留原文，「有没有叫模型」单独记 `model`。
  ③ 数据页新增独立的「判决账」卡（在「运行日志导出」之后），按原因聚合次数与开口数，可展开最近 20 条；`lib/observe-data.js` 加只读 `GET /decisions?days=` 路由。它和运行日志分开放，不混成一份。

  当时全量 `node --test` **3502 pass / 0 fail**（245 个测试文件）；同一版后续补了 20 条考卷，最终为 3522 / 247（见上一条）。

- **「她认识的人.md」里主人那一行还是旧日期：身份文档已经改对了，这份抄本却还写着升级前的数（2026-11-29，issue #181 第三条，@w4321551）。** 1.1.3 与 1.1.4 改的都是身份段的 `ownerLines()`，而这份抄本是 `peopledoc.js` 调 `renderPerson()` 生成的——那条路直接用了 `p.firstAt`（最早一条带 `who` 的 `heard`，老账本里就是升级前那天），于是同一台机器上两份文件对不上。
  ① `lib/people.js` 的 `renderPerson()` 多收一个 `startAt`：主人那一页按 `startAt → p.firstAt` 取（与身份段、`growthDay()` 同源），别人的页不动；`atMs()` 从 `ownerLines()` 里提到模块级复用。
  ② `lib/peopledoc.js` 与 `lib/herpeople.js` 调 `renderPerson()` 时都传 `model.startAt`，`home/她认识的人.md` 与 `her_people` 翻出来的日期因此和身份段一致。
  +1 条测试（抄本里主人那一页认 `startAt`，不认最早一条 `heard`）。全量 **3495 条全绿**（244 个测试文件），`doc-check` 与 `pack-check` 通过。

测试从 1.1.4 的 3494 条加到 **3533 条（+39）**；`node --test` 全绿（3533 条 / 248 个测试文件），`doc-check --actual 3533` 绿，`pack-check` 260 个文件 3.3 MB。

## 1.1.4 — 2026-11-29

- **压力面板只说「压缩过几次」，说不出上一次压掉了多少、压完还剩多少；而「手动 `/compact` 更伤」这个说法本身就不对（2026-11-29，外部报告 B8）。** 外部反馈要的是「标注本次保留多少最近原文」。核过事件流：`compaction/summary` 里只有被换掉的原文规模（`shadowedSeqs` 条数、`shadowedTokenCount`），**没有「保留」字段**；手动 `/compact` 与自动压缩走同一套后端、同一档留尾（0.16），差别只是手动那次在 `compaction/start` 上多一个 `sourceCommandId`。所以这一版只标读得到的数，不拿估算冒充「剩下多少」：
  ① `lib/session-pressure-analysis.js` 记住最近一次压缩的 `id` / `seq` / `at` / `manual` / `shadowed` / `shadowedCount`；手动标记从 `compaction/start` 的 `sourceCommandId` 记起、穿过 checkpoint 续跑，摘要事件自己不总带它。
  ② `lib/session-pressure.js` 的 `sampleCompaction` 给配对补上 `id`，`view()` 按 **id 相同** 找同一次压缩的前后占用（不拿「最新一对」硬凑），给 `lastCompaction`：条数、Token、前后占用、保留比；没有配对时给「压缩后第一轮开头的请求输入」当代理值，并在文案里说清它含了那一轮新说的话。压缩次数改用分析里的「成功结束」，没装 tokenMeter 时不再显示 0 次；分析缓存版本 10→11，旧缓存整份重算。
  ③ `lib/session-pressure-data.js` 补两行：「压缩后 / 压缩前」与「最近一次压缩收起的历史」（单位是条，不是 Token）。
  ④ 客户端：上下文详情里「本会话压缩」下面多一条「上一次压缩」（手动那次标出来），会话头胶囊第一屏补三行小字；两处都写明「手动 `/compact` 与自动压缩走同一后端、同一档留尾，不是手动就更狠；身份段每轮现算，不受影响」。压完剩多少只有 tokenMeter 量到才写「量到」，否则写「没测到」。
  ⑤ `lib/wiki.js` 的「压力面板的四个页签」同步这段口径。
  +2 条测试（记住条数与手动标记、`view()` 按 id 配对并给代理值；另把缓存版本那条断言改到 11）。全量 **3494 条全绿**（244 个测试文件），`doc-check` 与 `pack-check` 通过。

- **升级后第一次打开设置页，会看到一次桥接提醒（2026-11-29）。** 按会话 id 认人之后，桥自建会话必须被明确指认一次；没有提醒时，用户往往要很久以后才发现「聊天数不动、判断也不记」，而插件这边没有任何提示。这一版在设置页顶部放一条一次性横幅（`lib/notice.js`）：正文按用户给的文案，说清哪一版改了认人判据、失效会怎样、到「插件」页填端口或目录、设置一次重启即可；点「知道了」记进 `notice-seen.json`，之后不再出现。它不进事件流、也不进 `state.json`——一条给用户看的提示不该混进她的账。卡片里的「有会话在说话却没被认成她的」列表照旧常驻，只有真的出现未认领会话时才显示。
  新增 `test/notice.test.mjs` 3 条（列出来 / 点掉 / 坏档当没读过），全量 **3492 pass / 0 fail**（244 个测试文件）。

- **「第一次说话」那一行和「到今天第几天」用的不是同一个起点，旧快照里的天数还会把它们再扯开（2026-11-29）。** 前两版都修在错的地方：`model.firstMetAt` 这个名字底下装的是**第一条 heard**，不是认识的那天；`growthDay()` 又取 `Math.max(快照 day, 按 seed 算的天数)`，于是恢复旧备份、把时钟校回来、或者账本里本来就没有 seed 时，日期与天数会第二次错开。这一版把「起点」做成账本里的一件事：
  ① `lib/derive.js` 新增 `startAtOf(events)`——以最后一条 `meta start:<ms>` 为准，没有就用 seed；`growthDay()` 有起点时只按起点算（**快照 day 不再抬高天数与阶段**），没起点时才退回旧口径；`model.startAt` 也走它。
  ② `lib/backup.js` 恢复时校准：恢复出来的账本里活过的天数比按起点算的多，就补一条 `meta start:` 把起点钉住，天数不回退；`restoreBackup()` 的回执因此多一个 `startPinned`（0 = 没写）。写失败只留一行 warn，不影响恢复成功。
  ③ 名字改成实话：`firstMetAt` → `firstHeardAt`（它就是「第一条真话」）。
  +2 条测试（`test/derive.test.mjs` 钉住「快照 45 天不再生效、最后一条 `start:` 生效」；`test/backup.test.mjs` 钉住「恢复后起点被钉住、天数不回退」）。全量 **3489 条全绿**（243 个测试文件），`doc-check` 与 `pack-check` 通过。

- **「第一次说话」会把宿主写进来的系统文本当成他说的（2026-11-29，issue #182 后续）。** `model.firstMetAt` 取的是第一条 `heard`，而 0.9.x 的选句会把 `Browser time zone …`、`[model changed: …]` 这类宿主提示也写进 `heard`。有 seed 的机器不受影响，但没有 seed 的老安装要靠它兜底，于是日期会落到一句系统提示那天。改法：`lib/derive.js` 算 `firstMetAt` 时先过 `looksLikeSystemHeard()`，跳过这些行；一条真话都没有时不拿系统文本顶，退回最早的一条非 meta 事件（再没有就留空，这一行不摆）。+1 条测试（真话排在系统文本后面时取真话那天；只有系统文本时退回 seed）。全量 **3468 条全绿**（241 个测试文件），`doc-check` 与 `pack-check` 通过。

- **社区五条 PR 一起并入（2026-11-29，@BBleae #185–#189）。** 五条都改在 1.1.4 这条线上重测，不单开分支：
  ① **#185 认称呼更严**：删掉「时间壳 + 叫我」那一支与 `selfSay`；「她 / TA」只在 `owner.pronoun` 设成对应的字时才认成指主人（默认「他」时，那句说的是别人）。`pickNameHit(text, pronoun)` / `pickName(text, pronoun)` 收第二个参数，调用点一路透传 owner（身份文档、认识的人抄本、`her_people`、记忆星图、评论出口脱敏）。代价：主人本来是女生、代称却还留默认「他」时，「她以后就叫 X」认不出来——这个认不出他明确接受。
  ② **#186 便条与「翻一翻」照实说是谁翻的**：`pendingGlances` 给每条标 `mine`（有 `looked:` / `look:` 的才是她自己翻到过的）；全后台、全她翻、混合三档分开说，混合时按整个积压数说清几条是她早先翻到的。措辞按他的要求不点名插件——写「最近后台自动刷到了 N 条（不是你翻的，标题是 B 站上别人起的）」，不写「dsh-fish 在后台」。
  ③ **#187 首醒也算「他在」**：`sleepFacts` 与 `firstWakeOfDay` 都加 `isContactEvent(e)`，`seen:` 算活动、算「他说话」；`quiet:` / `sleep:` / `wake:` 仍不算。
  ④ **#188 她能翻日记，改口也不再并排**：`her_recall` 新增 `searchDiary()`——显式 `kind="diary"` 时翻 `diary/YYYY-MM-DD.md`，没命中再回退事件流；`tokensOf` 的分隔符补书名号与引号、放行单字汉字；`resolveConflicts` 滤掉全部反向同题项，`dedupeSameSide` 记 `absorbedRefusalIds` 并算进 `shownStances` 的 `promoted`。
  ⑤ **#189 睡整倍数那天也不吞那句提醒**：`tick()` 在 `decision.action === 'quiet'` 时查 `sleepWakeDue`，成立就照常唤醒把 `SLEEP_TODAY` 递出去；当天错过时本周期第一次醒补递一次（`sleepPromptDue`）。
  合并时顺手修掉一处**派生缓存 key 少了一个维度**：`deriveKey(events, bucket, growthDays)` 没带代称，而 #185 之后代称也影响派生结果——同一份事件流先把配置改成「她」，第二次会命中按「他」算出来的那份缓存，文档与抄本还按旧称呼走。现在 key 带上 `ownerPronoun(opts.owner?.pronoun)`，并加一条回归（同一份事件流按「他」算一次、再按「她」算一次、再换回去，三次各算各的）。
  测试：五条 PR 自带 18 条 + 1 条回归，全量 **3486 条全绿**（243 个测试文件），`doc-check` 与 `pack-check` 通过。- **主人那一行的日期，和「到今天第 N 天」用的不是同一个起点（2026-11-29，issue #182 第三条实测）。** 上一版说「只认 seed 起点」，改的却是 `model.firstMetAt`——那个名字底下装的是**第一条 heard**（`lib/derive.js` 的 S0 段）。真机上 seed 在 10-28、第一条 heard 在 11-04，于是写成「11 月 4 日，到今天第 32 天」。这一版把起点独立出来：`lib/derive.js` 新增 `seedStartAt(events)`，`growthDay()` 与 `model.startAt` 共用它，`lib/people.js` 的 `ownerLines()` 改成 `startAt → firstMetAt → firstAt` 的顺序取；没有 seed 的老模型仍退回原来那两个。顺带修掉 `atMs()` / `monthDay()` 把数字 `0` 交给 `Date.parse('0')` 的老坑（那里会被解析成 2000-01-01，显示成「1 月 1 日」）。+2 条测试（`test/derive.test.mjs` 钉住 `startAt` 与 `day` 同源；`test/people.test.mjs` 用真机那组数字钉住「10 月 28 日，第 32 天」）。全量 **3467 条全绿**（241 个测试文件），`doc-check` 与 `pack-check` 通过。

- **桥会话不再需要手动填目录，也不再悄悄掉账（2026-11-29）。** 上一条给的 `bridge.dirs` 只覆盖「用户知道要填」的那部分；升级后还有大量老桥会话在没有任何提示的情况下掉出记账。这一版做三件事：① 把 `~/.dsh-fish/home` 当成内置桥目录——桥直接 append 的 `kind:'user'`（没有时区、没有 `rpcId`）落在家里时，不用任何配置就判 `human`、被认领、涨轮并写她的回复；`bridge.dirs` 只留给把会话建在别处的桥。② `turns` 把「在说话但没被认领」的会话记进 `unclaimed.json`（短 id、cwd、最后说话时间；14 天、最多 20 条，不写事件流），设置页「桥接投递口」里列出前 5 条，一键把 cwd 填进目录框。③ 同一张卡加了可折叠的迁移说明：为什么改成按会话 id 认人、什么情况要填目录、什么情况不用填、不填会怎样（轮数不涨、冷落钟照涨、断掉的日子不补记）。
  新增 `test/unclaimed.test.mjs` 2 条（记录/去重/摘掉、过期消失）与「她家目录里的桥会话，不填 `bridge.dirs` 也认」的集成测试（轮数 1、`seen:` 1、回复写成聊天行；别处同形状会话不涨轮但进未认领列表）。全量 **3465 pass / 0 fail**（241 个测试文件）。

- **她翻回忆时，一排「{T}说的」，容易把「我自己那部分翻不到」当成结论（2026-11-29）。** 外部反馈：事件流把两人的话分开存，她翻着翻着只看到主人的那半边。核过代码：`her_recall` 默认并不按类型筛（`searchEvents` 只在显式给 `kind` 时才过滤），本机 66 条她的话 / 3 条他的话，用「梦」搜出来 5 条全是她自己的——分开存不影响检索。真正的诱因是两处措辞与呈现：① `kind` 的说明里举例「比如只听他说过的话」，她照着填就真的只剩一边；② 结果里一排「{T}说：…」，看不出两边各有多少。改法：`kind` 说明去掉那个举例、改成「平时不用填：不填就是两边一起翻」；`renderRecall` 在标题下补一行「（这次摆出来的：你说的 N 条、{T}说的 M 条[、别的 K 条]。）」——只数摆出来的，不报「还有 N 条」（那条老规矩不变）。+2 条测试（`test/recall-text.test.mjs`，另修 `test/mem.test.mjs` 一条按行号取结果行的老断言）。全量 **3462 条全绿**（240 个测试文件），`doc-check` 与 `pack-check` 通过。

- **换窗口的时候，手上没做完的活、最近写下的一条判断、欠下的一句答话，全留在旧窗口（2026-11-29，外部报告 P0-2）。** 用户实测：换房后新窗口里只看到聊天原话、便条和约好的事，三样最该带过去的反而没有。改法：`lib/handoff.js` 的交接页新增「上次停下的时候：」一节，只摆这三样，各自一行、空的不出现：
  ① 作品取 `worksForDesk()` 的 `wip`，写「你手上那件《标题》还没弄完」/「有些天没动了」（`stale`）；标题截 24 字。
  ② 判断按 `since` 倒序取最新一条（不是 `model.beliefs[0]`——那按可靠度排，不是按时间），写「你 [11 月 20 日] 写过一句：「…」」，正文截 40 字。
  ③ 欠答话取 `pendingAsks()`（24 小时 TTL，已答、已裁决的自动不算），写「你还欠{T}一句答话：「…」」，只摆第一条。
  页首那句「下面都是原话，没有替你总结」改成「原话照抄，另外三样是从你账上摘的，没有替你总结」——摘的和原话混在一起，得说清。`HANDOFF_LIMIT` 400→540、上限 1200→1340（`min(1340, 540+80×max(0,carry−3))`），默认多出的 140 字正好够这三行。+5 条测试，上限测试改成 540/780/1260/1340。全量 **3460 条全绿**（240 个测试文件），`doc-check` 与 `pack-check` 通过。

- **`her_recall` 的 `kind` 写了一串词，翻空了却只说「没翻到」——看不出是这一类没有，还是翻错了类（2026-11-29，外部报告 P1-5）。** 改法只动文案：`lib/recall.js` 新增 `KIND_LABELS`（11 类各自的说法，如 `dream`「记下的梦」、`refusal`「你拒绝过的事」、`heard`「{T}对你说的话」），翻空时写「你翻了，记下的梦 里没翻到。」，有结果时在标题后补一行「（这次只看记下的梦。）」；不认识的 kind 照旧不显示。`her_recall` 的 `kind` 说明也补全这 11 类（此前只说「按类型只看一种」，没列全）。+1 条测试。全量 **3460 条全绿**（240 个测试文件），`doc-check` 与 `pack-check` 通过。

- **导出「她真读到的那一份」时，退成短版的段被写成「完整」，塞不下的段也看不出是哪条被裁（2026-11-29，外部报告 P1-7）。** `lib/turnexport.js` 的段表原是三态（核心/裁掉/完整），而装配计划里其实有四态——`shrunk` 的段是「退短版」，被写成「完整」，账对不上。改法：① 四态各自写明：`核心（必留）`、`**裁掉**`、`退短版（原 N 字 → 现 M 字）`、`完整`；② 表头加「账」列：进了几行的写 `` `id` N 条 ``，只给了 id 的写 `` `id` ``，没进或没 id 的写 `—`；③ 表下补四态与「账」列的说明，预算行下写「其中 N 段退成了短版。」；返回值多一个 `shrunk` 列表。段表带 id 的那一半已由 `buildSections` 的 28 处 `{id}` 到位，本次只补断言。+3 条测试。全量 **3460 条全绿**（240 个测试文件），`doc-check` 与 `pack-check` 通过。

- **`/say` 只说「收到了」——这条被认成谁、桥要不要补 `owner` / `guest`，回执里看不出来（2026-11-29，外部报告 P2-9）。** 桥把群友的话投进来，最怕的是插件把它当成主人说的。改法：成功回执加 `as`（`owner` / `member` / `guest`）；外来消息再带一句 `asNote`，按场次说清为什么这么认——群聊有说话人写「这条按群友处理——如果你是他本人，桥要带上 `owner: true`」，群聊没说话人写「这条没认出说话人，按群里有人处理」，非群外客写「这条按外客处理——如果你是他本人，桥不要带 `guest: true`」，非群又没说话人写「这条标成了外客，又没有说是谁」。`sayToHer` 顺手把 `channel` 传给 `addExchange`（B7 分桶要用）。+1 条测试覆盖四种认法。全量 **3460 条全绿**（240 个测试文件），`doc-check` 与 `pack-check` 通过。

- **宿主压缩了一次历史，插件这边一个字都没记——事后对账只能去翻 DSH 自己的日志（2026-11-29，外部报告 B1）。** 新增 `lib/compactionlog.js`：听 `session/event` 的 `compaction/summary` 与 `compaction/end`，压成功就往事件流补一条 `meta`：「`compaction:<id>` 宿主压缩了一次：收起 N 条历史、估算释放 T token（provider/model）」；没有摘要记录的那一档写「这一次没留摘要记录（可能是裁剪那一档）」；`error` 存在的不记，别人的会话不记。幂等双保险（进程内 `written` + 事件流里已有同前缀），`compaction/end` 先同步占位再异步写，避免两条重投各写一遍。+6 条测试（`test/compaction-log.test.mjs`）。全量 **3460 条全绿**（240 个测试文件），`doc-check` 与 `pack-check` 通过。

- **所有群房共用一个「最近聊过什么」的桶：三个群一起说话，一个群的闲话会把另一个群的正经事挤掉（2026-11-29，外部报告 B7）。** 两处改：
  ① 分桶：`bucketOf(scene, channel)` 给群聊按 `channelKey(channel)` 分桶成 `group:<键>`，不传 channel 的仍落共用 `group` 桶（老桥行为一字不变）；盘上最多 40 个群桶，超了只丢最久没说话的（书房与共用桶永不丢）。
  ② 折叠：某个群桶满了，把最旧的一半折成一条要点——落 `voice` + `flags:['digest']`，开头写「（qq-group:1 这几天的要点，不是谁的原话，是我自己拢的）」，最长 600 字。它是凭据，不是谁的原话：`derive` 的 voices/freshVoice、`people` 的「这个人说过的」、`match` 的引句池、`health` 的「别人说的 N 条」、`recall` 的普通引语全部跳过它；她翻到时前缀写「（这间群这几天的要点，不是谁的原话）」。一天一间房只折一次；两颗开关（`people.others.enabled` + `rememberOthers`）都开着才折，默认不折。原话一条不删，只多这一条要点，落盘时间跟这一轮的时间轴走（补灌历史时 24 小时的门不会错算）。+6 条测试（`test/room-digest.test.mjs`）。全量 **3460 条全绿**（240 个测试文件），`doc-check` 与 `pack-check` 通过。

- **翻 `her_stance` 只看得到「她站过」，看不到这句是从哪儿来的（2026-11-29）。** 判断在 1.1.4 起能带来源（`basis`），但 `her_stance` 的明细只摆成员与原话，读到一条「从书里读来的」和一条「亲耳听的」长得一模一样。改法：`lib/stance.js` 的代表句带上来源，`renderDetail` 在成员后面跟一句 `来源：…`（读来的写清楚是哪几层，老判断写「没说」）；拒绝类不摆——那不是她说过的话。只进 `her_stance` 明细，**不进身份文档**（预算不变、也不摆成设置项）。来源仍然不参与计分：同一批判断换个 `basis`，`backed` 与升格结果逐字相同。+1 条测试，原本那条「来源不参与计分」改成先剥掉标签再比。全量 **3437 条全绿**（238 个测试文件），`doc-check` 与 `pack-check` 通过。

- **QQ 桥自建会话里，聊天数停在很多天前（2026-11-29，外部反馈）。** 真机：桥把 QQ 私聊直接 append 进自己建的会话（`onebot-private-…`），`source.kind='user'`，既没有 `clientTimeZone` 也没有 `rpcId`。三处同时断：① 会话不等于 `home.json.sessionId`，`onHuman()` 只写一条 `seen:` 就 return；② `classifyMessage()` 对「没有时区、也没有 rpcId 的 user」判 `unknown`；③ `bridge.claim` / `bridge.dirs` 都没开。表现就是冷落钟照常清零，而轮数、她的回复行、`uncommitted` 一条不涨——「聊天」数停在 11-23。
  改法：`config.bridge.dirs` 声明的目录（默认空；设置页「桥接投递口」里可直接填，一行一个）里，这种「三样都没有」的 `kind:'user'` 当成桥来信——先按桥认领，认领后按桥会话结账（涨轮、写 `seen:`、写她的回复行），但**跳过 rotation 不换房**（否则换了房桥还往旧会话发）。目录没声明、或会话不在目录里，仍退回 `unknown`。桌面客户端打的字一定带时区，所以桥目录里不会误认本地输入。
  新增测试：声明目录 + 已认领 → 轮数 1、`seen:` 1、`uncommitted` 1；目录外的同形状消息仍不涨轮；`classifyMessage` 加两条断言（声明目录内 `human`、目录外 `unknown`）。已断掉的那几天不会补记，修好后从新消息开始涨。另：设置页那段桥目录说明里有一个「她」没包 `S()`（`test/p5.test.mjs` 的守门测试因此转红），本轮一并补上并重产 `lib/client.js`；`EventFlag` 补了 `digest`。

- **翻回忆翻到了，却看不到当时那句原话；他说的那句只存了开头 160 字（2026-11-29）。** 她引用某条判断（`refs`）时，`her_recall` 只回判断本身；想核对「当时到底怎么说的」得再翻一次，而按编号又翻不到——`searchEvents` 只搜 `text`/`topic`，不认 `evt_…` 编号。改法四处：① `her_recall` 加 `id`：知道编号就直接取那一条的全文，编号抄错、或那条不在这个家里就直说没找到（不拿别的行糊弄）；② 加 `withText`：每条判断最多附一条原文（取 `refs` 里第一条找得回来的），整次最多三条，`brief` 档不附；③ `heard` 存的是他原话的**开头一段**，渲染时明说「（只记了{T}当时那句话的开头这一段）」——省略号不一定会被读成「没说完」；`brief` 档不加（那一档开头已说明只报开头）；④ `HEAR_SNIPPET` 160 → 320；群里别人的话另用 `OTHERS_SNIPPET = 160`，不跟着抬高。另外「## 你本子上还开着的事」每张便条后面带一行「上次记到：…」（最近一笔进展），她一眼能看出这件事已经走了一半，不用从零开始接着说。+7 条测试（`test/recall-text.test.mjs` 4 条、`test/hear.test.mjs` 2 条、`test/identity.test.mjs` 1 条）；全量 **3436 条全绿**（238 个测试文件），`doc-check` 与 `pack-check` 通过。

- **她写日记时一直把主人写成「他」，可那个字从来没人定过（2026-11-29，外部反馈）。** 用户养的鱼在日记和自述里通篇用「他」称呼主人，连从没设置过人称的用户也一样。核过之后，问题不在日记：`lib/capture.js` 的 `diary` 分支只做长度与开关校验，正文原样落盘，插件一个字都不替换。真正的原因在身份文档：整份文档里指主人的「他」是 `{T}`（`lib/pronoun.js` 的 `OWNER_SLOT`）用默认代词填出来的，配置默认就是 `他`；而 `ask_pronoun` 的处境句只说「问一次就好，{T}答了，就照那个叫」——**没有一句告诉她「文档里这个字是默认写法」**。她读到的是既成事实，就照着写，也就永远想不起问这一次（本机实测：她那份 `她的身份.md` 里「他」51 次、`{T}` 0 次）。
  ① `lib/selfdoc.js` 的 `renderSelfDoc()` 收一个新选项 `pronounSet`（默认 `true`，老调用方行为不变）；为假时在 `PRONOUN_ASK_BRIEF` 后补一句：「文档里写着的那个字是默认的——{T}没说过要用它。要是不对，问一次就好。」答过之后这句自动消失（`applyPronounAnswer` 会当场重写文档）。
  ② 判据放在唯一调用点 `writeSelfDoc()`：`pronounAskState(events).answered` 为真，或 `pronounOf(config) !== DEFAULT_PRONOUN`，才算「这个字有出处」；两者都没有就是没人定过。
  ③ `test/pronoun-ask.test.mjs` 新增 2 条：渲染层含/不含这句；落盘那一份（没人答过、配置仍是默认「他」）也带这句。
  全量 `node --test` **3452 条**（239 个测试文件）——本轮同时有另一条线在改 `lib/schema.js` / `lib/people.js` / `lib/turns.js`，那 9 条红都在那条线上（类型契约、折叠、认回旧窗口），与本改动无关；`doc-check` 与 `pack-check` 通过。
- **名单里记满的人会「消失」，找人时又替她挑（2026-11-29）。** 两个都在 1.1.4 里补上：
  ① `her_person list` 与 `her_people` 的名单从前固定截 24 条——实名 50 个时，后 26 个她永远看不见；现在全列出来（名字本身很短）。`her_people` 的名单也把「只登记过、还没写过判断」的人算进去，否则刚记下的人当场查不到。
  ② `her_people` 从前是「包含匹配」：传「小」会把小周与小周明一起命中，然后替她挑一个。现在先认全名（说全了就是那一个人），几个字对上多个就摆候选（名字 + id + 她那句判断）并让她说清是哪一个。
  ③ `basis` 不参与计分（用户拍板）：来源只说明凭据，判断够不够格照旧按「被重复提起 / 被改口检验」算——读来的想法与亲耳听的，同一条判断、同样能升成立场。新增一条回归测试把这点钉住。
  全量 `node --test` **3427 条全绿**（237 个测试文件），`doc-check` 与 `pack-check` 通过。

- **「设置 → 鱼」越养越慢：同一份数据，一次打开被重算了四五遍（2026-11-29，issue #184）。** 外部用户的机器养到第 31 天、两千三百多条事件时，点进设置 → 鱼要转好几秒，日志里 `derive slow` 从 719ms 一路涨到 1549ms，事件数只涨了两百条。核过之后，报告说的方向对、主次要换一下：
  ① **贵的是派生，不是读盘。** 本机一千六百多条实测：`readEvents()` 约 10ms，`deriveSelf()` 190~225ms（他那台 600~900ms）。设置页首屏那一屏里 `/state`、`/beliefs`、`/memory`、`/rules` 四条各读一遍全量、各派生一遍，拿到的是**同一份事件流、同一个 `growthDays`**——同一道题算了四遍，期间事件循环被占满，页面就卡在那儿转。
  ② **`readEvents()` 加进程内缓存**（`lib/store.js`）：按 `(mtimeMs, size)` 判失效，命中就直接给上次解析好的那份；缓存按 root 分开、上限 32 个。为什么用 stat 而不是自己记账：写入口只有一个（`appendLine`），但还原备份、导入、迁移、别的进程都可能整体换掉这个文件，只有 stat 看得见；mtime 粒度粗，同一秒内两次追加要靠 size 才分得开。
  ③ **`deriveSelf()` 加记忆**（`lib/derive.js`）：键是「事件条数 + 整批事件的指纹 + growthDays + 一分钟的时间桶」，上限 8 份、LRU。指纹折的是整条 JSON 而不是 `条数 + 首尾 id`——事件流只追加时后者够用，但测试里到处是现造的、先造数组再补字段的（`events[1].refs = [...]`），只认 id 会撞键、命中别人的结果。时间桶必须带：`deriveSelf` 内部用到 `now` 的地方（缺勤天数、旧判断过期、张力静默期、`growthDay`）全是**天**为单位，一分钟内的差别不改变任何结果。显式传 `opts.now` 的调用方（`observe-home.js` 的 `cfgNow`）不进桶。
  ④ **路由补一条慢日志**（`lib/observe-http.js` 的 `makeGuarded`）：handler 超过 `SLOW_ROUTE_MS`（1000ms）就留一行 `route slow`，带方法、路径、毫秒。以前 `slowDeriveNote` 只挂在写身份文档那一处，首屏那几条路由跑 600ms 一个字都不留——这是「越用越慢只有五条日志」的原因。只量 handler，信任校验被挡掉的请求不算。
  ⑤ **`readEvents` 命中返回的是同一个对象**，这是有意的：`deriveSelf` 自己的原地改写（belief 的 `mentions` / `verified` / `conflictWith`）都发生在构造阶段、返回时已定稿，`lib/*.js` 里没有一处会改 `model.beliefs` 这类数组。命中不是把脏数据给别人，是免了重算。
  本机真机基准（1691 条，模拟首屏四条路由）：**带缓存 151ms，不带缓存 393ms，省 242ms 约 62%**。新增 `test/perf-cache.test.mjs`（11 条）与 `test/route-slow.test.mjs`（4 条）。全量 `node --test` **3433 条全绿**（238 个测试文件），`doc-check` 与 `pack-check` 通过。

- **便条老是忘了记进展：说明里写了怎么记，没写什么时候记（2026-11-29，用户反馈）。** 外部用户养的鱼经常只把事记下来、做了一半就不再更新，看起来像「不会用 her_note」。核过：能力其实写过两遍——工具 schema 的 action 说明、`NOTE_BRIEF` 第三行都有「做到一半记一笔进展」；缺的是**触发场景**——每轮摆出来的「## 你本子上还开着的事」只写正文与日子/在等什么，不摆上次记到哪，于是她看到的是「这件事还开着」，看不出「已经走了一半」。改法只在 `NOTE_BRIEF` 里补一句带场景的触发（静态文本，不增加每轮重发的量）：「{T}说起那件事有新动静、或者你刚把一段做完了，先往那张纸上记一笔，再接着说。」全量 **3399 条全绿**（234 个测试文件），`doc-check` 与 `pack-check` 通过。

- **同一句话，她是听来的还是读来的，账本里看不出来（2026-11-29，issue #183 评论后半）。** 外部用户养的鱼把所有判断摆在同一个平面上：他亲口说的、别人转述的、她从书里读到的、别人写的字，看起来一模一样。这一版让她自己说清凭据：
  ① 判断可带 `basis`（`told` 亲耳 / `relayed` 转述 / `work` 读来的 / `crowd` 别人写的字），可叠加、顺序保留、最多四个；改口时不写就沿用被改口那句，写空数组是「明确不知道来源」，写新值就覆盖。
  ② 冲突并排时补一句来源差（「一条：你亲耳听的；一条：从书或作品里读到的」）——只做提示，不自动裁决、不进计分。
  ③ 「他最近说过的一句」「最近能引到的」、身份段的引语统一只认 `who.id === 'owner'`，不再默认「没说是谁就是主人」；`heard` 必须带 `who`（`HEARD_NO_WHO`），老账本没有 `who` 的仍按主人算。
  ④ `person_drop`：放掉的人不再出现在名单与身份段（判断仍在账本里，重新 `person_add` 同一个 id 就回来）；实名 50、没名字的 20 两个名额分开算，满了回一句「记的人已经太多了（实名 50 个），记满了」并给出可腾位置的候选，不静默删。
  ⑤ `her_person` 的 `nature` 加 `anonymous`：可以没有名字，但必须写一句「怎么认出来的」；同名不同的人允许，一字不差再说一遍会被拒并回原 id。
  全量 `node --test` **3417 条全绿**（235 个测试文件），`doc-check` 与 `pack-check` 通过。

- **说明（wiki）跟上 1.1.3 与 1.1.4：81 → 84 条（2026-11-29）。** 新增三条：`notice`（升级后那条一次性横幅——点「知道了」记进 `notice-seen.json`，不进事件流也不进 `state.json`）、`recall`（翻自己的回忆——十一类分开翻、翻空说清是哪一类、知道编号直取全文、要原文一次最多三条、存下的原话只有开头一截）、`star-map`（记忆星图——图与数两页、搜一句话或一个人点了就跳到那一刻、「认识人」一栏全 0 不摆、放大很密时自动少画线、没人动时降帧省电）。
  1.1.4 改十一条：`people`（「第一次说话」与「到今天第几天」同一个起点）、`people-all`（名单全列不截 24、先认全名对上多个摆候选、实名 50 与没名字 20 名额分开、`anonymous` 要写怎么认出来的、`basis` 不参与计分）、`restore`（恢复后核一次起点，旧账活得更久就补一条钉住，天数不回退）、`bridge`（家里那条会话不用填目录、`unclaimed.json` 与设置页一键填、`/say` 回执带 `as`/`asNote`、群聊按渠道分桶与折成要点）、`note`（每张便条带「上次记到」）、`browse`（翻一翻照实说是谁翻的）、`wake`（首醒也算你在场；睡整倍数不吞提醒）、`diary`（日记翻得到；默认称呼那句）、`revise`（改口后不再并排）、`stance-check`（明细带来源）、`pressure`（宿主压缩会在事件流留一条）。
  1.1.3 部分补七条：`log`（撞到按天配额会留一行 `配额满了，这一步没写： kind=… today=N/M`，回话与界面一个字没改）、`move-reset`（重置不保证当场搬——先把意图写成数据目录外的一份意向书、下次启动第一件事搬；卡里写「排好了，下次启动搬」，带「取消这次重开」「再试一次」，EPERM 照实说）、`rotate-room`（交接页没被读到就一直留着、下一轮再摆；满 8 轮或换房过 3 天算过期）、`bridge`（外面递进来的包装壳会被剥掉、标签里的字一个不少；已经写坏的旧记录不回头改写）、`wake`（{S}自己醒来说出口的那句也留在账上，标「聊天里随口说的」，不当判断）、`people`（引用时跳过系统自己写的两行；主题命中一个已经出现过的人名才挂到那个人，不凭空建人、名字 40 字上限）、`notice`（配置没读全时顶上写一句「页面上的数字是初值，不是你的设置」）。#184 的读盘／派生缓存与 `turnexport` 四态、星图的毫秒与条数属内部实现，不写进 wiki（星图只写「放大自动少画线、没人动时降帧省电」这种看得见的话）。
  `{S}` 代词、别名黑名单、每段 ≤120 字都守住；`test/wiki.test.mjs` 15 条通过、`wiki-lint` 代词 0／别名 0，全量 `node --test` **3494 条**（并行负载下 `test/turns.test.mjs` 有一条等超时，单独跑该文件 70/70 全绿，与既有 `proactive-speech` 那条同属固定等待的脆弱点），预览 153840 字节 / 84 条 / 9 章。

测试从 1.1.3 的 3399 条加到 **3494 条（+95）**；`node --test` 全绿（3494 条 / 244 个测试文件），`doc-check --actual 3494` 绿，`pack-check` 260 个文件 3.3 MB。

## 1.1.3 — 2026-11-28

这一版收五件事：两件在同一条路上——**他说的那句话，从桥进来之后身份丢了**；第三件是**配额满了的时候，日志里看不出卡在哪一步**；第四件是**她在群房里写下的那句判断，场次和对象都丢了**；第五件是**她认识的人永远只有主人一个**。另加一件：**星图放大到很密的时候会卡**。后面还跟着两条：**交接页认得比她开口晚一拍**，以及**她自己醒来说的那句话没进记忆**。

- **「重开一局」点了没反应：按钮变回原样、数据没动、日志里一行都没有（2026-11-28，外部报告）。** 外部机器（Windows，1.1.2 + DSH 0.2.2-rc.5）在设置 → 数据 →「重置大肥鱼」→「确定，重开」之后，按钮变回 RESTORE，没有新的 `dsh-fish-backups/reset-*`，`logs/dsh-fish.log` 也没有记录；28 分钟后同一进程再点却成功了。`resetAll()` 本身没坏（失败时如实返回、绝不部分搬走），坏的是三件事：
  ① **在运行中做只有启动瞬间才安全的事。** `POST /dsh-fish/reset` 同步 rename 整个数据目录，而 `awayFromBeat()` 只串心跳；每轮的 `logLine()`、`session-pressure`、每 15 秒 tmp+rename 的 `instance.json`、自动备份都还在写。Windows 上父目录 rename 只要子树上有一个打开句柄就 `EPERM`（报告里的探针：`cwd=root\home`、`cwd=root`、`fs.watch`、普通读句柄、目录句柄全部触发；只有 `cwd` 在 root 的祖先上才过得去）。
  ② **失败不落日志**：`lib/observe-home.js` 的 `if (!r.ok) return send(res, 409, { ok:false, error:r.why })` 里没有 `flog()`，`guarded()` 只在抛异常时记。
  ③ **回执渲染在页顶**，而重置卡是数据页最后一张卡——用户停在按钮那一段，成功和失败都看不见。
  改法：新增 `lib/reset-pending.js`，点下去先把意图写成一份**数据目录之外**的意向书（`~/.dsh-fish-reset.json`，`DSH_FISH_RESET_PENDING` 可覆盖），`phase='armed'`；`boot()` 第一行（`logBoot`、`loadConfig`、`ensureHer`、`claimRoot` 之前）兑现——`running` → `resetAll(root)` → 用意向书里的 `home` 快照归档旧会话 → `done` + `lastRun`。搬不动就按 0/150/400ms 重试三次，仍失败退回 `armed`、`attempts++`，启动照常用老数据；`running` 脏文件转 `failed` 且不自动重试；意向书的 root 与当前 root 不同就忽略并清掉；锁文件带 pid，两个实例不会同时搬；失败日志写在数据目录之外，函数永不抛。`lib/reset.js` 的失败返回值补上 `code`，EPERM/EBUSY 文案改成「这一刻有文件正被读写，没搬成（EPERM）。等一下再点；或者关掉 DSH 再打开——下次启动时它会自己搬。」；`lib/observe-home.js` 先 `armPending` 再 `attemptPending`，失败回 **200 `{ok:false,pending:true,code…}`** 并 `flog('warn')`（不再 409 让界面只剩 HTTP 文本），GET 带 `pending` 摘要，新增 `POST /reset/cancel`。客户端把回执与「排好了，下次启动搬」写进重置卡内部，`armed`/`failed` 各有说明与「取消这次重开」「再试一次」，成功也留在卡里。
  不做「点一下就杀掉 DSH 再拉起」：要 `taskkill` 当前进程再 `start`，失败时用户手里什么都没有，风险高于收益；这一版改成在界面上明确写「完全退出 DSH 再打开」，并保证下次启动一定先搬。
  +17 条测试（`test/reset-pending.test.mjs` 12 条：arm 不动数据、重复 arm 不刷时间、真搬走+钥匙+done、失败留 armed 且不抛、两次失败第三次成功、`running`→`failed` 不自动重试、别的 root 不碰、坏 JSON/空/相对路径当没有、cancel 与 running 拒绝、归档用意向书快照、活锁跳过、`runPendingReset` 吞异常；`test/tenant-heartbeat.test.mjs` +2：Windows 开句柄时 200 + 意向书在数据目录外 + 日志留痕 + events 不变，放开后成功并收掉意向书，以及 arm 后 cancel；`test/client-copy.test.mjs` +3：失败回执在卡内且页顶无错误行、armed 卡文案+取消按钮真的发 POST、failed 卡显示原因与「再试一次」）。全量 **3384 条全绿**（232 个测试文件），`doc-check` 与 `pack-check` 都过。

- **连线本身不再一条一次绘制：同款并成一条路径；深放大时线数也从 300 收到 200/120（2026-11-28）。**
  用户实测的体感是「鲸鱼与星点不卡，连线一多就卡」，并确认他是核显（独立显卡已坏）、`chrome://gpu` 显示 `Canvas: Hardware accelerated`——也就是说不是软件渲染，而是每条边单独一次 `stroke`：「虚线要拆成一堆小段 + `lighter` 加色打断批处理」，在核显上每次调用都要单独提交。
  改法是**按笔触合批**：同颜色、同线宽、同虚线样式、同一档透明度的边并进一条 `Path2D`，整桶只 `stroke()` 一次；透明度量化成 1/12 档（肉眼分辨不出）。打架边那三层辉也各自并成一条，不必每条边画三次。选中/指到的那几条仍然单独画（它们要带光晕、要压在别的线上面）。
  第二条是用户点头的预算收紧：`zoom > 2` 时 200 条、`zoom > 4.5` 时 120 条（原来深放大一律 300）。**只动线的条数，不动任何特效参数。**
  实测（headless 软件光栅，1360×900，放大 8 格）：一帧 115 ms → 102 ms，绘制调用从每帧几百次降到约二十次；概览态与放大态的截图与改前平均像素差 1.2/255、差异超过 40 的像素不到 1%。软件光栅下收益有限是因为鲸鱼占了大头；核显上省的是「调用次数」这一项，正是用户卡的地方。

- **星图放大到很密的时候一帧要一百多毫秒（2026-11-28，用户反馈「放大到这个倍率就会很卡顿」）。** 用 本地脚本（给 Canvas2D 的 stroke/fill/drawImage/arc/fillText 包一层计时，按「方法 + 线宽 + 颜色」归并，同时数每帧起始的 `clearRect`）把一帧拆开看，三处最贵：
  ① **背景与星尘每帧重画**：1300 颗星，每颗一次 `beginPath/arc` + 一次 `fill`，每次还现拼一个 `rgba(…)` 字符串——单独一项约 **39 ms/帧**。改成尺寸/DPR 变了才重烘一张离屏图，每帧只 `drawImage` 一次（像素等价）。
  ② **鲸鱼**：放大之后它比视口还大，一帧要填上千个大色块（加色混合），占掉大半帧。改成 `cam.zoom > 1.8` 时烘到离屏层、**隔帧重画再整张 `lighter` 贴回**——加色合成可结合，像素等价，只是晚一帧；鲸鱼整个在屏幕外时连烘焙带贴回一起跳过。正常缩放（≤1.8）仍直接画，不走这层。
  ③ **短须**：每个节点单独一次 `stroke`，一帧约 700 次；改成同色同宽的并进一条 `Path2D` 一次描。
  实测（压测页 708 点 1746 线，1360×900，放大 8 格，headless 软件光栅）：A/B 三对，**153–168 ms/帧 → 100–110 ms/帧**；把鲸鱼那一层临时关掉是 43 ms/帧，说明它确实是主项。窄屏/DPR 2 下同比例下降。
  没动任何特效参数：鲸鱼体型、粒子、光晕、打架边三层「细实线当辉」全都原样。

- **身份段跟着一句「碰到旧话」每轮重发一遍，41 轮里塞了 42 份整份提示词（2026-11-28，外部报告 BUG-身份段每轮重发）。** deepseek-flash 那条路由是 `systemPromptUpdate:'in-history'`：宿主的 `SystemPromptProjection` 只要发现这一轮渲染出来的系统提示词和最近一份不同，就把**整份**（1～2 万字）append 成一条新的 system 消息，不是只补变化的那一段。而身份段里的 `fish:cue`（「这一句碰到的旧东西」）挂的是一段「他每说一句都可能换」的文本，于是 cue 一变，整份身份段就跟着重读一遍。报告人那条 41 轮的会话：system 42 条 / 587,494 字，占全部 653,084 字的 **90%**；把 cue 改挂 context 之后 13 轮只剩 3 条。本机同一条会话（129 轮）实测 192 条 system（非空 138 份、每轮 1.07 份），system 合计 2,410,557 字、占 88.8%——但本机 cue 一次都没命中，主因是身份文档本身每轮重生成（判断 / 天数 / 处境 / 本子目录），**这一版只修 cue 这一条通道**，其余易变段另算。
  改法：`lib/identity.js` 的 cue 从 `sp.section()` 改挂 `sp.context()`（`interpolate:false`；宿主的 `RuntimeContextProjection` 变了只追加 runtime-context 快照，不追加整份提示词），name 与 order（9600）不变。宿主没有 `context()` 时**不回退成 section**，只留一行日志——回退等于把「每轮多付一份」的毛病留着。`sp.context()` 从插件声明支持的最低宿主 0.2.0-rc.1 起就有（逐版核对过 tarball），所以实际上走不到那条路。
  +1 条测试（老宿主没有 `context` 时 cue 不挂、也不悄悄退回 section），其余测试桩补上 context 通道、段数断言不变。全量 **3365 条全绿**（232 个测试文件），`doc-check --actual 3365` 与 `pack-check`（249 个文件 3.2 MB）都过。

- **她每醒一次，整份身份段就要重抄两遍（2026-11-28，用户 拍板「方案三」）。** 紧接着上一条：除了 cue，本机这条 129 轮的会话里还有一个更大的来源——「这一次的处境」。原来 `lib/scheduler.js` 把 `WAKE_HINT`（「空白/旁白是叫醒信号，不是谁在说话」这段说明）和这一次的具体处境（几点醒、隔了多久、最近几条事件、便条）拼成同一段，挂在 `fish:wake` 这个 system 段上：她一醒，这段从空变成几百字；下一轮他开口，`clearWakeSectionFor` 又把它清空——一次醒来就是两次整份提示词的 append（约 2 × 2 万字）。对本机 138 份非空 system 逐对取「新增的前几行」计频，排第一的就是 `叫醒你的信号…`（14 次），加上它清空时留下的那几种半句，是这个样本里最集中的一类变化。
  改法（拆开搬）：「这段信号是什么」对任何一轮都成立、永远同一个字符串，留在 `fish:wake`（`interpolate:false` + 常量 text，测试里 `setWakeSection()` / `clearWakeSection()` 前后逐字断言不变）；「这一次的处境」改挂 `fish:wake-now` 这个 **context**（order 9251，`interpolate:false`，text 读 `getWakeSection(sessionId)`）。「这一轮是你自己的：不用回应那条信号…」只对叫醒的那一轮成立，所以跟着处境走（`WAKE_TURN_NOTE`），不塞进静态说明。
  **说明为什么不跟着搬进 context**：context 落盘是一条 **user 角色**的消息，而这段说明要讲的正是「那条消息不是人说的」——两条摆在一起会互相打脸；把说明留在 system 段，它才有了「站在墙上的旁白」这个位置。
  宿主没有 `systemPrompt.context` 时**不回退成 section**：说明照挂，处境丢弃，只留一行日志。这个通道从插件声明支持的最低宿主 0.2.0-rc.1 起就有（逐版核过），实际走不到。
  效果：醒来和清空都不再动 system prompt，只多/少两条 context 快照（本机每份约 2,822 字），单次醒来的重发量从约 4 万字降到约 5.6k 字，而且这两条快照本身不会连着把后面的历史一起作废。测试：主测试改成「说明段恒为 `WAKE_HINT`、处境段从空到有再到空」，无 context 的回退测试补上「`fish:wake-now` 不挂」；`wake-spacing` 三处断言从 `/叫醒你的信号/` 改成 `/这一轮是你自己的/`（否则会变成永远为真的假覆盖）。全量 **3365 条全绿**（232 个测试文件），`doc-check --actual 3365` 与 `pack-check`（249 个文件 3.2 MB）都过。

- **星图开着不动也把 CPU 吃满，有人反馈风扇狂转（2026-11-27）。** 主循环原来是无条件 `requestAnimationFrame`：没人碰、没在播放，也按屏幕刷新率把整盘重画一遍，实测静止时主线程 **101%**（一整核）。现在按「有没有人在看」分档：**有人动手 / 正在播放 / 刚播完 900ms → 满帧；安静 1.2 秒 → 20fps；安静 8 秒 → 8fps**，慢机器（实测单帧 > 20ms）自动降到 12 / 5。同时三处只减重复劳动、不改画面：① 节点光晕原来每颗点每帧都 `createRadialGradient` 一次（708 颗 = 708 个渐变/帧，是整条链最贵的一步），改成同色烘一张 128×128 贴图再缩放；② 放射纹从「每颗点一次 beginPath+stroke」改成按颜色合批；③ 全息层抓纹理从每帧一次改成隔帧（深空闲 1/6 帧）——晚 16ms 的源图看不出来。实测静止 CPU：**101% → 34–47%（1× 屏）/ 51%（2× 屏，软件光栅化）**；播放与鼠标交互仍是满帧。附 本地脚本（CDP 读 `Performance.getMetrics` 量 3–5 秒的 TaskDuration/ScriptDuration）与 `_perf-variants.mjs`（造「关掉某一层」的对照副本）。GPU 这块由浏览器决定（canvas 2D 有 GPU 就走 GPU，没有自动落到 SwiftShader 软件光栅化），页面本身没有开关；能做的就是上面这些「别让它每帧白算」。

- **桥递进来的话整段被 XML 包装顶掉，她记成「他说过：`<user_message …`」（2026-11-27，外部报告，issue #180 后半）。** QQ 桥把话包成 `<user_message qq="…" nickname="">正文</user_message>` 递进来，`lib/hear.js` 的选句先只裁「（群聊 · 示例群 · im:group:10001）」这种中文括号抬头，再按标点切句取最长——包装行四十多个字符、他的话十几个，于是记下来的是包装。1.1.2 已经把「他的话算不算他来过」修好了，这一段是同一批报告里的第二处。现在 `lib/hear.js` 多一个 `stripBridgeEnvelope()`：整段以 `<user_message` 开头、或以 `</user_message>` 收尾才剥标签（标签里的字一个不少），正文中间提到这个词、或者整段不像包装的一律不动。`pickHearSentence()` 与 `pickHearStatus()` 入口都先过它，所以「记一句原话」和「记一句状态」两条路一起修好。+2 条测试（正常包装 / 换行包装 / 短状态句 / 正文中间提到不动 / 包装没闭合只去标签）。
- **「第一次说话」的日期跳到今天，引语每轮都换（2026-11-27，外部报告，issue #181）。** 两处一起坏：写入侧 `lib/turns.js` 调 `hearTurn()` 时没带 `who`（`hearTurn()` 也不接受），所以 `heard` 一条都不是「他说的」；读取侧 `lib/people.js` 的「第一次说话」写的是 `p.firstAt || model.firstMetAt`，而 `p.firstAt` 只认带 `who` 的事件——于是 11 月 1 日见面、11 月 27 日才有第一条带 `who` 的记录，身份段就写成「第一次说话：11 月 27 日，到今天第 31 天」，两行自相矛盾；`p.said` 永远空，引语退回「最近听到的」那两条、每轮换一句。现在 `hearTurn()` 接受并写 `who`，`lib/turns.js`（她屋里他打的字）与 `lib/say.js`（走 `/say` 的桥）两处都补 `who: { id: 'owner', name: '' }`；`ownerLines()` 改成取 `firstAt` 与 `firstMetAt` 里**更早**的那个，日期与天数重新对上。老账本里已经写进去的 `heard` 没有 `who`，不会补写（`events.jsonl` 只追加），从这一版起新记的会带上。+1 条测试（晚出现的 `who` 不把日期推到今天；反过来 `who` 更早时取更早的那个）。
  2026-11-28 跟进（#181 / #182 两条楼里同一份实测）：「取更早的那个」还不够。`p.firstAt` 的语义是「最早记下他一句话」，一定晚于认识他的那天（真机从第 10 天才开始记，开头几条还是 0.9.x 那个老毛病——`[model changed: …]`、`Browser time zone …` 这类系统文本被当成「他说」）；导入事件或时钟错位时它还可能比 seed 更早。所以主人这一行的日期现在**只认 seed 起点**（`firstMetAt`），没有它才退回 `firstAt`——日期与下面「到今天第 N 天」同一个来源，不会再出现「11 月 4 日，到今天第 32 天」。反向用例（`who` 比 seed 更早）也改成断言日期不动。
- **配额满了只有一句话给使用者，日志里看不出卡在哪一步（2026-11-28，issue #179 后续，@aiyouniganma6767）。** 对方在 #179 底下补了一条「不算 bug 的观察」：撞每日上限时回话够用，但排障时想看到 `kind` 和当日计数。先说清一件事——**插件里没有「今天记满了（8 条）」这句文案**（全仓库 grep 过），他看到的多半是某条路径的口头转述。不过诉求本身成立：按天配额的地方原来一处日志都不留，其中 `lib/say.js` 群友旁听（`people.others.perDayMax`，默认 8 条）**连跳过都是静默的**。现在新增 `lib/quota.js` 的 `logQuotaSkip(kind, { used, cap, root, note })`，只写一行 info，**不改任何返回值、不改给使用者看的文案**：`配额满了，这一步没写： kind=… today=N/M [why=…]`。接线六处：`lib/works.js`（今天第几版）、`lib/letter.js`（每天留几句话）、`lib/dream.js`（第几天已经记过梦）、`lib/say.js`（群友旁听每日 8 条，原来静默）、`lib/appoint.js`（预约簿总数 / 同一天带时刻 8 条 / 只写日子 5 条，新建与改期两条路都算）。+2 条测试（`logQuotaSkip` 行内容与不抛；预约簿排满第九件时日志里能看到 `kind=appoint today=8/8`）。
- **桥的包装剥法补两处边角（2026-11-28，issue #182 复核，@x13660864561-cmd）。** 他拿 1.1.2 真机重跑了同一条路：`heard` 里整条是 `<user_message qq="…" nickname="">…</user_message>`，身份文档每轮摆着那个标签。核对后确认这一版已经修好（`stripBridgeEnvelope()` 在选句前剥，`heard.text` 与身份段那句都是正文），并按他报告里的两个建议再加固两处：① 标签正则改成能跳过引号里的内容，属性值里带 `>`（昵称里就有）不再截断；② 包装没落在整段首尾时（桥在前后又加了字），切完句把**整行只有标签**的丢掉，标签后面跟着字的整行留着——宁可留一个标签，也不把他说的字切掉。已写坏的老 `heard` 仍然不重写（`events.jsonl` 只追加），他看到的那几条可以自己忽略。
- **她在群房里写下的判断，场次与对象都丢了（2026-11-27，外部报告）。** 现象是外部用户看到「她对群友说的话也调 `growth_commit` 去记东西」。**先确认这不是 bug**：`growth_commit` 本来就是对所有场次开放的，身份段里那句「对某人的一句准话…topic 填那个人的名字」也没有场次限制，她在群里对一个人起了心思、写一条判断，是设计内的能力，`test/capture.test.mjs` 里「群房里她写东西不记 `seen:`」那条一直在守着这份能力。两颗群聊开关（`people.others.enabled` / `rememberOthers`）管的是**被动落盘**——她这一轮说出口的正文、群友的原话——管不到她主动调工具写判断；桥接那条链在 1.1.2 也已经修好。真缺口在**写完之后怎么被看见**这一层，两条：
  ① 写入侧 `lib/capture.js` 落盘时只写 `type/text/refs/verdict/confidence/topic/sessionId`，**没有 `scene`**。于是她在群房里写的和在家写的，在任何派生里都分不出来：体检的「她在群里说过的话」（`lib/health.js` 的 `herWords`）数不到它、`/say` 的配额反而被它悄悄占掉。现在写入前先算一次「这条会话是不是群房」（复用 `channels.json` 那份判据，与 `seen:` 段共用一次读盘），是就落 `scene:'group'`。老事件不补写（`events.jsonl` 只追加）。**已知边界**：`room:'house'`（群聊并进书房）的部署判不出来——那种部署 `channels.json` 里不登记 `sessionId`（`lib/say.js` 只在 `!route.house` 时才 `saveChannel`），所以这一版对她写下的那条仍不带场次；影响只在体检/星图那个「群里留下的话」的计数，判断挂人那半（②）不依赖场次，不受影响。要补这一处得先给她记一份「这条会话上一轮是什么场次」，而 /say 之外还有定时叫醒、goal 那几路会复用同一条会话，猜错方向比数少更糟，所以这一版不做。
  ② `topic` 填的是人名、可那个人**从没带 `who` 出现过**时，这句判断谁都挂不上：`lib/people.js` 只在第一遍扫带 `who` 的事件时建人，`byName` 因此从来不认识这个名字；而 `worldBeliefsOf()` 剔除人名判断用的也是同一批人——于是「老王这人嘴硬心软」一句关于人的判断，既不在「你认识的{T}」里，又留在「## 你自己说过的话」里。现在 `topic` 恰好等于一个**已经出现过的** `who.name` 时，写入时把 `who:{id,name}` 一并写上（`id` 沿用那个人原来的），挂人走 `personKeyOf(e.who)` 这条路。**不按 `topic` 凭空建人**：「熬夜」这类短标签不是人，「规矩」更不是（`RULE_TOPIC` 直接排除）。**已知边界**：`who.name` 上限 40 字（`WHO_NAME_MAX`），超过就被截 —— 真机验过，名字 14 字时照常挂上（比对用的是未截断的 `args.topic`），45 字时对不上、这句仍会留在「你自己说过的话」里。40 字以上的群名片极少；改 `who.name` 上限会牵动 `name:<名字>` 那套认人键，不值得为一句话动它。
  配套一处：她能写 `scene:'group'` 之后，`lib/say.js` 的 `mine`（数「她今天在群里说过几句话」）必须只数**被动落下来的那批**（`flags` 含 `uncommitted`），否则她越认真想事儿，8 条/同人 1 条的额度越快封顶，真正说出口的话反而留不下来。
  +4 条测试：群房写入带 `scene:'group'` 而书房那条不带；`topic` 命中人名时补上 `who`、挂进人物段且不再出现在「你自己说过的话」里；`topic` 是短标签（含「规矩」）时不许凭空建人；她自己写下的判断不占 `/say` 的落盘额度。全量 **3364 条全绿**（232 个测试文件），`doc-check` 与 `pack-check`（249 个文件 3.2 MB）都过。
- **设置页七项全显示默认值，用户以为「设置没生效」（2026-11-28，外部反馈）。** 截图里「每天定时醒几次 / 每天几张事件卡 / 她醒着的时间段」是 1 / 1 / 20:00-23:00，而 config.json 里是 8 / 8 / 18:00-09:00——正好全是 `useState` 的初值。**根因不是白名单**（`window`、`daily` 这两项一直在 `/state` 里），而是 `lib/client/01-state-load.js` 的 `load()` 把两段都放在**同一个 try**：`await jget('/state')` 一抛，后面 `/config` 那段灌值整段跳过，设置页就停在初值上；而配置读失败的提示（`CFG_MISSING`）只在用户动手改并触发保存时才出现，**打开页面时是静默的**。第二处同源：`/config` 回空体或坏 JSON 时 `jget` 给 `{}`，`c.config` 就是 undefined，`const cfg = c.config || {}` 让所有设置显示默认值，**却照样 `setCfgLoads(+1)`**——等于「假读全」，下一次自动保存真有可能拿初值盖盘。
  改法三条：① `/state` 单独 try/catch，失败只报错、不再拖垮 `/config` 的灌值（设置页的值本来就该由整份 `/config` 决定）；② `cfgOk = Boolean(c && c.config && typeof c.config === 'object')`，为假时 `failSave(CFG_MISSING)` 且**不**计数，自动保存照旧被挡住；③ 设置页顶部对 `CFG_MISSING` 单独说一句人话：「页面上的数字是初值，不是你的设置；这时候改哪一项都不会写盘（盘上的没丢）」。
  +2 条测试：`/state` 回 500 + `/config` 正常时，设置页必须显示盘上的 8 / 8 / 18:00-09:00；`/config` 回 `{}` 时必须当场出现「还没从盘上读全」且改设置不写盘。全量 **3367 条**（232 个测试文件），`doc-check` 与 `pack-check`（250 个文件 3.2 MB）都过。
- **她认识的人永远只有主人一个（2026-11-28，外部建议，issue #183，@xu4694646946-spec）。** 报告里 512 条 `heard` 带 `who` 的 0 条、29 条带 `who` 的全是主人，于是「你认识的人」那一段只剩主人一行——那还是 1.1.0 拿称呼别名硬补的。根因是 `peopleOf()` 只从带 `who` 的事件长人，她提过的朋友、读到的作者、群里的陌生人从来没有地方落。现在这一类进了事件流：三种纯加法事件 `person_add` / `person_alias` / `person_merge`（不升 `EVENT_SCHEMA_VERSION`），`peopleOf()` 先扫登记、再合并别名与并人；名字命中多个人时**不再猜**（返回空、身份段标「这个名字对上的可能不止一个人」）。判断挂人多了最高一路 `about`——`growth_commit` 新参数，填 id 或名字，唯一才挂，多个/没有都拒绝并列出候选；没给 `about` 时仍按 `who` → `topic` → `refs` 顺次找。身份段按 nature 分三栏：「在场的人」并进原来那一段，「听{T}提起过的人」与「你读过的作品里的人」各自只在有人时才立标题；`self` 与「没有名字的人」不进身份段（只留在 `her_people` 里）。新工具 `her_person`：`add`（名字 + 是哪一种人 + 一句这是谁）、`list`、`alias`、`merge`，最多 50 个。+8 条测试（`test/person-registry.test.mjs`）。评论里提到的凭据分类 `basis`、匿名的人、`mentioned` 自动抽取**这一版没做**——那是下一版的事。
- **他亲手换房之后打的第一句话，她读不到交接页——认领了，但认领得太晚（2026-11-28，外部报告）。** 报告人机器上（1.1.2）：09:49 聊满 41 轮自动换房、新房间叫醒她，09:50 他亲手打字「好，归你」，回话里完全没有「上次停在这」；`home.json` 的 `carry` 985 字好好的，日志里一行 `turns · 交接页没进这一轮的上下文，carry 留着下一轮再摆`。这不是 1.1.2 修的那条（那条是 `/say` 根本不 arm），这次 arm 确实发生了——**断在「arm 的时刻晚于这一轮提示词的装配」**。
  根因链（对着宿主源码核过）：他打字 → 宿主 `send()` 先把消息塞进 inbox（`agent/inbox/spliced`）、再 `wakeDriver` 起新的一轮 → `preStep` 里 `systemPrompt.assemble()`（`dsh-agent-loop/src/agent.ts:300`，每步都重新组装，每段的 `text()` 每次重新求值，`dsh-system-prompt/src/index.ts:667`）→ 这一步求值时插件**还没**收到 `user/message`，交接段返回空串 → `project()` 发现渲染文本与上一份一模一样，**一条 `system/message` 都不发**（`dsh-agent-loop/src/runtime-context.ts:99`）→ 之后宿主才 append `user/message` → 插件 `onHuman` 这时才 `armHandoffFor`。于是这一轮的 prompt 里注定没有那一页，结账时 `seen === false`，而旧代码在这里**无条件 `disarmHandoff`**——白认领一次，开关撤掉，下一轮还得靠他再开口才可能重新 arm，中间错过的就永远错过了（报告人那条会话整个只有 1 条 `system/message`、2 轮）。
  改法：结账时**只有她真读到了才撤开关**——`seen` 才 `disarmHandoff` + 清 `carry`；`armedBefore && !seen` 时留着开关、也不清 `carry`，下一个 `assemble`（同一轮的第 2 步或下一轮第 1 步）就会自然把页面送进去。`lib/turns.js` 与 `lib/say.js` 两条路同款。报告的另外两个方向没做：让页面随他那条 `user/message` 一起进去要宿主支持（`lib/turns.js` 里没有这个口子）；界面标「待她读到」是另一件事。
  配套的必要硬化：开关会留着了，就必须有**过期**——新增 `lib/handoff.js` 的 `carryExpired(saved, now)`（满 `CARRY_TURNS = 8` 轮、或换房超过 `CARRY_DAYS = 3` 天就算过期），`armHandoffFor` 与 `handoffTextSync` 都先过它，否则很远之后的一次组装会把旧房间的话翻出来当「上次停在这」。`CARRY_DAYS` / `CARRY_TURNS` 的常量定义搬到 `handoff.js`（`home.js` 只是再导出，避免两个模块成环）；`rotatedAt` 缺失**不算**过期——崩溃兜底补建的新会话没有轮换时间，那一路还要靠交接页。
  +1 条测试（过期三条 + 缺 `rotatedAt` 照念），两条断言反过来（没读到的那一轮结束之后开关仍是开的），`/say` 一路同步。全量 **3393 条全绿**（234 个测试文件），`doc-check` 与 `pack-check` 都过。
- **0.9.x 记进来的系统文本会被当成「他说过的一句」（2026-11-28，issue #181 后续）。** 那台机器最早的几条 `heard` 其实是宿主塞进上下文的 `Browser time zone for this request…`、`[model changed: …]`，而 `recentHeard` 只按时间取最近两句、不看内容——身份段那句「你记着{T}说过的一句」和说话前的引句都可能引到系统提示。事件流只追加、删不掉，所以只在**引用**时跳过：`lib/schema.js` 新增 `looksLikeSystemHeard()`（固定前缀判据，正常说话几乎不会命中），`lib/derive.js` 的 `recentHeard` 跳过这类文本；记录本身还在，`her_recall` 照旧翻得到。+2 条测试。
- **她自己醒来说的那一句话，会话里有、记忆里没有（2026-11-28，外部报告 §六，用户 拍板）。** 报告里那句「没等到你喊，我自己醒了。昨晚那些话我摊开写了一页，书还在第 11 页。」在会话正文里看得见，但 `events.jsonl` 里没有对应的 `utterance`，`talk-recent.json` 也没有——**不是被删掉，是从来没写进去**。
  三条说话的路里，只有两条会写事件流：他打字走 `lib/turns.js` 的 `settle()`（`:1166` 那一段），桥走 `/say`；而定时叫醒走的是 `lib/scheduler.js` 的 `followWake()` 结账，那里只记 `proactive-turn:` / `proactive-silent:` / `proactive-fail:` 三种记账，**没有人把 `out.said` 交给 `appendEvent`**。当初不加不是遗漏得莫名其妙：`utterance` 会被 `lib/derive.js` 收成她的判断，一天醒好几次、每次都算她说了一句，判断池很快被独白灌成噪音；`/say` 那一路（`lib/proactive.js` 的 `writeSay`）正是因此要她自带 refs、并有每日上限，属于「认领式开口」。叫醒这一轮没有人跟她说话，走不到那条认领路径，于是干脆一句都不留。
  改法是最小的一步：`lib/scheduler.js` 的 `if (!quiet)` 分支里，把 `out.said` 按段写进事件流，带 `flags:['uncommitted']`、`who:{id:'owner',name:''}`、`sessionId`，`source` 仍是 `timer`（`lib/schema.js:485` 只允许非 `tool` 来源自带 flags）。带 `uncommitted` 的含义与 `settle()` 完全一致：**只留证，不当判断**——不进 beliefs、不进新话率（`lib/derive.js:1032`）、不长到人物层（`lib/people.js:299`）、不进旁听计数（`lib/away.js:84`），`her_recall` 翻得到并标成「聊天里随口说的」。三种不算话由现有的 `quiet` 判据挡住：断流（`looksLikeStreamFailure`）、没什么要说的（`looksLikeNothingSaid`）、只调了工具没说（`toolSpoke !== true`）；配了 `proactive.sendTools` 的部署里话是从工具发出去的、正文里没有原文，这时账照记、事件流里不编一条。
  超长按 2000 字切条（`splitForEvents()`，按空行拼段、单段硬切），因为 `validateEvent` 见到超长会抛 `TOO_LONG`；没有去 import `lib/turns.js` 的 `chunkText`（它未导出，也不值得为切字符串把整条依赖拉过来）。`talk-recent.json` **这一版不动**——她的独白先只进记忆，不进回顾配对。
  +4 条测试：说出口的话进事件流且 flags / source / sessionId / who 都对；醒着没开口一个字都不进；话从工具出去时不编原文；超长切成多条且每条不超 2000 字。全量 **3399 条全绿**（234 个测试文件），`doc-check` 与 `pack-check` 都过。

测试从 1.1.2 的 3354 条加到 **3399 条（+45）**；`node --test` 全绿（3399 条 / 234 个测试文件），`doc-check --actual 3399` 绿，`pack-check` 253 个文件 3.3 MB。

## 1.1.2 — 2026-11-27

这一版两件事。一件是**一张看得见的记忆星图**：记忆页那颗「查一下」换成一整页（全貌 / 体检两页、搜索框、回放、聚簇、纯净模式、存图），地址走 `/memory-map` 现取，端口被占也不会打开空页。另一件是**经桥说话的人的账**：`/say` 这条路现在会摆交接页、会记群友说的话、也分得清「她试过发送但没送出去」与「她选择不说」；顺手一起收的还有那行每轮都变、把后面两千多字前缀缓存带掉的「还有 N 条更早的」。

- **`/say` 这条路从不认领交接页（2026-11-25，外部报告）。** 真机（1.1.1）：换房后 `home.json` 里的 `carry` 好好的，手动调 `armHandoffFor(root, sid)` 也返回 `true`，可真机上从没 arm 过——四次换房、11 个会话里「上次停在这」一次都没出现，日志里连「交接页没进这一轮的上下文」都没有，`carry` 也从来没被清。报告猜的是 `sessionIdOf(agent)` 取到空串，**不是那条**：如果取到空串，`armHandoffFor` 反而不会 arm，settle 也不会打那条日志——与「零日志」对得上，但解释不了「`carry` 从不被清」和「11 个会话零命中」。
  根因在**投递路**：`armHandoffFor` 全库只有 `lib/turns.js:933` 一个调用点，挂在 `onHuman` 里；而 `/say` 的 `prompt()` 带 `requestId: \`say-…\``，宿主播进 `source.rpcId` 之后，`classifyMessage()` 先撞上 `PLUGIN_RPC`（`^say-`）判成 `plugin`，根本走不到 `kind === 'user'` 那条人判据——于是 `onHuman` 一次都不执行。`seen:` 与轮数由 `say.js` 自己写，所以「看起来一切正常」，只有交接页这一条链路是死的。**这条对任何经桥说话的人都不生效**，不是他那台机器的特例。
  改法：`lib/say.js` 自己认领、自己结账。递进去之前（`prompt` 之前，身份段是在宿主组装那一刻求值的）在书房、他本人、有正文时调 `armHandoffFor`；这一轮结完照 `turns.js` 的口径收：她真读到了（`handoffShown`）才清 `carry`，没读到就留着下一轮再摆，并记一行 `say · 交接页没进这一轮的上下文，carry 留着下一轮再摆`。群聊/外客不摆——那不是他回书房。
  `classifyMessage` 的 `plugin` 判定**一个字没动**：`/say` 不是他亲手打的字（`seen:`、轮数有各自的路），只是交接页必须跟着「他开口了」走，不能跟着「谁把这句话递进去」走。
  新增 3 条回归（`test/channels.test.mjs`）：`/say` 递进换过的新房时、`prompt` 那一刻必须已经 arm；她这一轮读到了、结完 `carry` 就清；群聊那句不摆、`carry` 原样留着。全量 **3328 pass / 0 fail**（230 个测试文件），`doc-check --actual 3328` 与 `pack-check`（245 个文件 3.1 MB）绿。

- **「你反复想起过的事」整段被预算挤掉，两三个字的口头语又把不相干的判断连成一件（2026-11-26，issue #170 续）。**
  外部报告（1.1.1，2249 条事件）：`solidTotal` 27，可身份文档里根本搜不到这一节的标题。他的 `memory.docBudget` 是 1800，这段 1362 字，又排在可选段最后（`OPTIONAL_ORDER` rank 10），放不下就整段撤；换默认 3600 时其余段已用掉 3537，只剩 63，仍挤不进。本机复算同一形状：3600 下 756 字能进，1800 下整段丢——**「越记得多越看不到」**，因为这段长度随判断正文一起长。
  改法一：`assembleWithPlan` 支持 `alts` 阶梯（原 `alt` 保留原义）。这一段现在有两级退路：长版放不下先只留第一条（省掉收尾那句），一条也放不下就留一句指针「有几件事你反复想起，这里放不下；原文还在，你翻 her_recall 找得到」。不重排优先级、不抢别段的预算，只是不让她看到整段空白。
  改法二：`clausesOf` 的最小从小句 2 字抬到 4 字。2–3 字的小句只有一两个二元组，两边一样时 Dice 恒为 1.0——报告里最弱那条 solid 与三次提及逐字重复只有「我认」两个字，就是这么连起来的。4 字仍保得住 7–9 字的真重复；本机 6 条 solid 一条没掉。
  新增 3 条测试（两字口头语不算一次提及；阶梯先一条、再指针；固化段自带两级退路）。全量 **3333 pass / 0 fail**（230 个测试文件），`doc-check --actual 3333` 与 `pack-check` 绿。
  顺带复测了 1.0.8 记过的「稀有性命中」守卫（共享二元组在全库出现 ≤2 次才算一次提及）：构造的通用句假阳性确实从 3 条 solid 压到 0，但本机真实事件上 solid 池从 6 条变成 12 条——它不是收紧，是换了一套口径，真假都会变多，所以仍未采用。假固化继续按 1.0.8 那条已知边界留着；等有真实样本再换度量单位。

- **群里别人说的话，走 `/say` 的桥一条都没记过（2026-11-26，外部报告）。** 报告里两种情况其实是同一条链上的两半。
  一半是：桥把群消息统一投 `/say` 之后，「记下群里别人说的话」对它完全无效——`lib/say.js` 只写了他本人那一句（`rememberGroupWord`），群友那句要走的 `rememberGroupMemberWord` 连 import 都没有。于是开关开着、设置页写着已开启，记忆里却永远是空的：`events.jsonl` 里 `scene=group` 的 `voice` 一条都没有。
  另一半更隐蔽：桥报了「这句话是谁说的」，却没报 `scene`。`classifyMessage()` 的一串判据全不命中，落到末尾的 `human`，再经 `hearTurn` 记成 `heard`——那是「他说过的话」的类型。现场就是「群聊记下来全是{T}说的」：群里几十个人说的话全成了他的原话，还会进「{T}说过的话」那一节、参与和他现实说法的冲突比对。
  改法一：`/say` 补上 S2-b。群友/外客那一句现在按 `people.others.rememberOthers` 落成 `voice` + `scene:"group"` + `who`；开关仍由 `rememberGroupMemberWord` 自己判（两处各判一次迟早分叉），不知道是谁说的它自己会拒。
  改法二：`classifyMessage()` 的 `decl` 分支加一条——**桥自己写下来的 speaker 就是证据**。带了 `speakerId`/`speakerName`、又不是 `owner:true`，就和声明了 `scene:"group"` 同义。代价是桥给**他本人**的消息报 speaker 时必须同时传 `owner:true`，这条写进了 `AGENTS.md` §7.1；不报 speaker 的照老行为按他本人算，一个字不变。
  新增 3 条回归：`/say` 路上群友那句落 `voice` 且 `who` 是那个人（开关关着一条都不落、也不冒充他）；`classifyMessage()` 三档（报别人 → `group`、报别人且 `owner:true` → `human`、什么都不报 → `human`）。全量 **3333 pass / 0 fail**（230 个测试文件），`doc-check --actual 3333` 与 `pack-check` 绿。

- **三个函数对同一种形状给两个答案（2026-11-26，issue #166 第三轮，@mxc881031 复测）。** 他拿 1.1.1 重跑原来的 A–G 七条，记录层已经全干净：A–E、G 在 `stripToolMarkup` / `stripLeakedToolSyntax` 里都剥成真话，`hasLeakedToolSyntax` 七条全判 true，`｜｜DSML｜｜` 那支补的收尾标签也不留残尾。只剩 F（`<｜｜DSML｜｜ parameter name="text">…</parameter></invoke>`）在 `stripToolShell` 里原样返回——同一个输入，三个函数给出两个答案。
  根因：F 的开标签被 DSML 残标打断了 `<`，配对扫 `SHELL_PAIR` 认不出来；记录层之所以干净，是因为 `stripToolMarkup` 后面还有 `｜｜` 那一支兜底，`stripToolShell` 自己没有。
  改法：`stripToolShell` 在配对扫之前只补回这一笔（`<｜｜DSML｜｜` 紧跟 `parameter` 时换成 `<`），别的一个字符不动；补完仍然认不出 `name="text"` 段的就按原样返回——那是 DSML 形态的调用体（`action`、`query` 之类），不该当正文。配对扫描抽成 `scanShellPairs()`，两个函数用同一份逻辑。
  `test/markup.test.mjs` 的 F 用例补两条断言（`stripToolShell` 与 `stripToolMarkup` 同答案；带 DSML 残标的非 `text` 调用体原样返回）。全量 **3333 pass / 0 fail**（230 个测试文件，条数没变，只加断言），`doc-check --actual 3333` 与 `pack-check` 绿。

- **「她试着发了、没送出去」被记成「她做了件事」，账上看不出区别（2026-11-26）。**
  配了 `proactive.sendTools` 的部署里，一轮主动醒来只有两种结局会被记住：真开口（`proactive-turn:`）和选择不说（`proactive-silent:`）。第三种——她调了发送工具，但工具报错、或者到这一轮收摊都没等到结果——落在 `followWake` 的 `anyTool` 里，scheduler 只写一行日志「她自己醒了一轮，做了件事，没说话」，一笔账都不记。后果有三样：观测台查不到送失败过几次；她下次醒来不知道自己试过，会对着同一个坏接口再试一遍；而「投递本身没落成」那一拍又被记成 `proactive-silent:`，把一次投递失败写成了「她选择不说」。
  改法：`lib/compact.js` 的 `followWake` 多记两样——`sendTried`（调过配置里的发送工具）与 `sendFailed`（结果 `isError`，或到收摊还没等到结果，含代码模式里的嵌套派发）；`lib/scheduler.js` 在 `anyTool` 那一支之前先看 `sendFailed`，记新前缀 `proactive-fail:`（不占开口额度、不折——折掉她就忘了自己试过），投递没落成那一拍也改记它。`lib/drive.js` 的 `silentStreakOf` 把失败与静默一起算作「没落地」，连着几次就降频，别按同一节奏撞同一堵墙；`lib/proactive.js` 新增 `FAIL_MARK` / `failsToday` / `lastFailAt`，失败与静默共用每日封顶和 30 分钟间隔，封顶时理由分开说（「都没落地」不是「安静地醒过」）。`lib/log.js` 的导出白名单与 `lib/meta.js` 的前缀表同步，`AGENTS.md` §7.3 写清三种结局。
  没动 `proactive-turn:` 与原有 `proactive-silent:` 的口径：开口额度、冷却、折叠仍只认这两类。新增 4 条回归（工具报错、没等到结果、一败一成算开口、别的工具不算失败）+ 2 条纯函数用例（失败占封顶/间隔、连击降频）。全量 **3337 pass / 0 fail**（230 个测试文件），`doc-check --actual 3337` 与 `pack-check` 绿。

- **说明（wiki）跟上这一版（2026-11-27）**：`lib/wiki.js` 条数不变（81 条 / 9 章），就地补四处——`bridge` 加「桥给她本人递话要报 `owner:true`，只报名字会被当成群里别人说的」「换房后经桥说话也先摆一页『上次停在这』」「走 `/say` 的群消息照那两颗开关走」，并修掉 `speakerId` 那一行的缩进；`proactive` 加「想过开口但没送出去另记一笔：不折、不占开口额度，观测台查得到送失败几次」；`set-memory` 加「你反复想起过的事」的两级退路（先只留第一条，再退到一句指针）。`test/wiki.test.mjs` 15 pass、`wiki-lint` 代词 0 / 别名 0、`test/docs.test.mjs` 2 pass；`test/proactive-speech.test.mjs` 里两处固定 `sleep(60)` 改成轮询等待（等到日志/账本出现或 3 秒超时），并行负载下不再偶发红。
- **星图的两处加固：页面里的数据改成转义后内联，本机服务拒掉网页发来的请求（2026-11-27，外部反馈）。**
  反馈说的是两件事，我核对后一件是真 bug、一件是边界判断。
  ① **真 bug**：`lib/memorymap.js` 原来直接用 `JSON.stringify(view)` 拼进 `<script>`。`JSON.stringify` 不转义 `<`，所以她记下的那句里只要出现 `</script>`，脚本就被提前闭合，后面能被塞进任意 HTML/JS——而这类文本来自别人的评论、群里的发言。改法：新增并导出 `scriptJson(v)`，把 `<` `>` `&` 与 `U+2028/2029` 全部写成 `\uXXXX`，两处内联数据都走它；`test/memorymap.test.mjs` 加一条，喂 `'</script><img src=x onerror=alert(1)>'` 与含 `\u2028` 的串，断言输出没有裸 `<`、能 `JSON.parse` 回原样。
  ② **边界判断**：星图服务 `lib/mapserve.js` 只绑 `127.0.0.1`、校验 Host 头、只服务三个只读路径、`unref()` 跟着宿主进程生死——本来就没有登录校验，因为「能连到这个端口的本机程序」本来就能直读 `~/.dsh-fish/events.jsonl`，它没有多给权限，只是多了一个网络形状的门。仍然加了两道便宜加固：带 `Origin` 或 `Sec-Fetch-Site: cross-site` 的请求一律 403（挡网页借浏览器打这个口，不挡本机 curl），响应头补 `x-frame-options: DENY` 与 `cross-origin-resource-policy: same-origin`。
  「URL 带一次性 token」「空闲几分钟自动关服务」这两条没做——前者挡不住本机进程（它同样能读 token 文件），后者会让「开着星图去回一句再回来看」断掉；都属于产品取舍，留给你定。
  全量 **3355 pass / 0 fail**（232 个测试文件），`doc-check --actual 3355` 与 `pack-check`（248 个文件 3.2 MB）绿。

- **四段名现在是一个开关：点一次跳到那一段开头，再点同一段就回到全局（2026-11-27）。**
  原来只有「往前跳」——点了就落在该段起点，想回全貌得自己把进度条拖到底。现在记住上一次点的是哪段（`stagePick`），再点同一颗就把 `cursor` 设到 `T1`（结尾＝全貌）。
  同时改了一处顺带的不对：`refreshStage()` 在 `cursor >= T1 - 1` 时视为「看的是全局」，四段都不高亮——原来到结尾会一直亮着「整合」，像是还被锁在某一段里。

- **插件里那页「哪都不对」：三颗体检钮点不动、判断/听说的事/对人的了解不见了、七个第一次没了、图例压着星盘（2026-11-27）。**
  四个都是真的，根因各不同：
  ① **点不动**——`#hud` 整体 `pointer-events:none`（不这样会挡住画布），`#unitbtns`/`#ptags` 各自打开了，`#lens`（体检三钮）与 `#stages`（四段名）漏了，点上去事件直接穿到画布。补 `pointer-events:auto`。之前的探针一律用 `el.click()`，它绕过命中测试，所以一直是绿的；新写 本地脚本 用 `elementFromPoint` + 真 `Input.dispatchMouseEvent` 验。
  ② **六行计数不见**——我上一版加的 `@media (max-height:599px){#hud .stats{display:none}}`，插件那页高度不到 600，整块被藏了。删掉该规则；改成矮窗口把六行摊成两列（`display:grid;grid-template-columns:auto auto`，标记从 `<br>` 改成 `<span>`）。
  ③ **七个第一次不见**——同一处「矮于 600 就把年表列整列藏掉」的取舍。改成「能摆几条摆几条，末尾写『还有 N 条』」。
  ④ **图例压星盘**——图例宽度是写死的 640/404，盘的外圈半径却随窗口变（`min(50vw-26, 46vh-6)`）。改成 `max-width:min(360px, calc(50vw - var(--disc) - 30px))`，窗越高盘越大、图例自动收窄；四段名搬到标题下面，给左下腾出落脚点。
  实测 590/610/700/900 四档：`onDisc:false`、`overlap:false`、`problems:[]`、`errors:[]`。

- **修一个「只在矮窗口才炸」的报错：`Cannot access 'railFits' before initialization`（2026-11-27，用户 重启后撞上）。**
  上一条给「窗口矮于 600 收起年表列」加的 `if (H < 600) { railFits = 0; }` 写在了 `const railFits = …` 之前——TDZ 直接抛 `ReferenceError`，整个 `draw()` 断掉，星图只能显示第一帧。
  改法：条件并进表达式 `const railFits = H < 600 ? 0 : (railGap > 17.0001 ? MOM.length : …);`，注释写明「不能先 const 再赋值」。
  为什么巡检没抓到：`_audit.mjs` 原来只跑 900 与 610 两档，`H < 600` 这条分支一次都没执行。现已补 **560 一档**（与 900/610 同判据：越界 + 两两重叠 + `Runtime.exceptionThrown` 收集），三档 `problems: []`、`errors: []`。

- **巡检出两处真毛病：610 高图例压住四段名、面板字段没转义（2026-11-27，用户 要求「再查一遍有没有 bug」）。**
  ① 图例从单行折成两行后，高度从 55 变 81；610 高窗口里它从底边往上长，顶到 479，正好压住「信任 › 自主 › 主动 › 整合」那一行（476–491）。改法是把 `max-width` 从 404 放到 640，让七～九项回到两行（高 57），610/700/900 三档实测都不叠；窗口矮于 600 时，左栏六行计数用 `@media (max-height:599px)` 收起（体检页里数字一样全），否则左栏顶到图例。
  ② 面板里的「话题 / 关于 / 来源」是她自己的话，`data-v` 走了属性转义、正文却是裸插进 `<span>` 的——真出现 `<` `>` 会把这一行甚至面板后面的结构撕开。改成字段名与值都过 `escAttr()`。现有数据扫过 708 条、没有这类字符，属埋着的坑。
  巡检工具 本地脚本 顺手补齐：单位/阶段/叠层/纯净/存图这些控件都监听 `click`，早先用合成 `pointerdown` 点它们等于没点（探针错，不是页面错）；体检三组的展开要点头部 `.gh`、条目是 `.line`。

- **面板里的字能点了：点时间回到那一刻，点话题/人/来源就当搜它（2026-11-27）。**
  面板从「看」变成「走」——看见一个陌生的名字，不用回到搜索框重打一遍。可点字段用虚下划线标出来（不是满屏蓝字），点时间会把时间轴挪到那一条（`cursor = at + 800ms`）并闪一下那颗点；点话题/人/来源则把搜索框填上并把面板收起来，避免两层浮层叠在一起。
  顺手修：时间轴 `setPointerCapture` 在合成事件/触屏收尾时会抛 `NotFoundError` 把拖动整段打断，改成 try/catch 忽略。

- **打架边改成「细实线当辉」；盘上不再写字、图例折成两行（2026-11-27）。**
  用户先否掉了光晕（太暗），也给了更好的路子：细实线当辉。于是打架边不再用 `shadowBlur`，改成**加色混合叠三层实线**——5.2px `.15` 当雾、2.6px `.44` 当体、1.3px 近白 `#ffe6d6` 当芯，圆头收笔（宽笔画压在 6px 短虚线上会变成一块块方砖，圆头才是一小段一小段的光）。比带光晕亮、比带光晕便宜，headless 实测 42.7ms/帧（回退光晕那版 44–46ms）。
  盘上删了两句说明：「点太多，先按时间聚成 N 簇 · 点一簇放大」整块拿掉（簇长什么样已经说明了这件事），以及四个阶段名与「第 N 天起」（左下那条可点的小带上已经写着四段名字）。盘面只留点、线、环与刻度。
  左下角图例从「横着一长排」改成限宽 404px 自动折行（现在两行，仍在左下角），不再横穿盘的下半部分。

- **左上那一列归成一条竖线；导出图四角只留必要的东西（2026-11-27）。**
  以前标题在左上、规模在右上、三颗体检钮在左下，眼睛要跳三处才知道「这是谁的、多大、在筛什么」。现在从 `大肥鱼 的记忆星图` 一路往下：跨度行 → 六类计数 → 三颗体检钮 →（七条「第一次」落在这块空档里）→ 单位钮与「一圈=一周」→ 四段阶段名。刻度列的上下界改成量 `#lens` 与 `#unitbtns` 的真实位置，下界留 26px 给最后一条的副标（只留 10px 时它会压到「自动/周/月」那排，610 高窗口尤其明显）。
  导出 PNG：左上只留标题与 `跨度 X 天 · 节点 Y · 连线 Z`，右上空出来，左下是画出来的圆点图例（只列盘上真有的种类），右下只写 `dsh-fish · 11.27 生成`——名字不再重复一遍。
  另存两份对照给用户自己比「打架边带不带光晕」：`记忆可视化\预览-记忆图-有光晕.html` 与 `预览-记忆图-无光晕.html`。

- **「两条判断打架」那种虚线：光晕先去掉过、现已按用户要求回退成带光晕（2026-11-27，用户 → 回退）。**
  去光晕的理由是性能：`shadowBlur` 每个绘制单元单独算一遍模糊，虚线还要按段算；本机 headless（无 GPU）实测带光晕约 80ms/帧、去掉约 54ms/帧、整段不画 45ms/帧。但视觉上橙色虚线加雾更像「冲突」，用户要求回退，于是 `manyConflicts` 直接写成 `false`（打架边一律带 14px 光晕、线宽 3.0）。
  代价留在注释里；两份对照仍可自己比：`记忆可视化\预览-记忆图-有光晕.html`、`预览-记忆图-无光晕.html`，压测数据版本是 `预览-记忆图-压测-有光晕.html` / `-无光晕.html`（真实数据只有 2 条打架边，看不出差别）。
  顺手修：左上竖列里三颗体检钮在 250px 列宽下会折行（「快忘了 的 140」），改成 `white-space:nowrap` + 10px 字号。

- **删掉盘上那句「看过的东西 · 不在时间上」（2026-11-27）。**
  它常驻在右上、播放时更显眼，还破了盘的对称；图例里本来就有灰色的「看过的东西」。`1.072R` 那道极淡虚线圆留着，只用来把「身边的东西」和「某一天的事」分开。

- **簇上不只写个数了：悬停会说「那几天·几件」和那一团里最值得先说的一句（2026-11-27）。**
  `buildClusters` 顺手记下每簇的时间范围与「最像它的一条」（固化过的判断优先，其次句子长的）。悬停时两行：`11.17–11.19 · 30 件 · 点开看` 与 `「我一直以为，误会要说开，不说开就烂在那儿…」`（截到 20 字）。
  常驻的数字退成密度提示：只在 ≥10 颗时写、8.5px、透明度 .66——不再是一个抢眼的大号「37」。
  HUD 折叠那一条按用户意见**不做**（可视面板要一目了然，不该多点一下才看见）。

- **播放结束不再「啪」一下换图；四段阶段全标上了（2026-11-27）。**
  播到结尾那 900ms 里，点还是回放那套均匀亮点，聚簇与连线按进度淡入（`settleAt` / `settleK`）——原来一播完立刻从「无簇无连线」跳到「有簇有连线」，看着像换了张图。
  阶段带四段都标：信任 · 第 1 天起 / 自主 · 第 9 天起 / 主动 · 第 17 天起 / 整合 · 第 27 天起，沿左下斜排、按「至少隔 20px」往下推（环带越往外越薄，不推的话后两行会叠）。天数仍按 `GROW` 现算。
  顺手：顶部「看过的东西 · 不在时间上」这句在矮窗口会撞到搜索条，加了 y 区间守卫（撞上就收掉，虚线圆还在）。

- **导出的图终于自己说得清了，环也跟着时间轴长（2026-11-27，用户 逐条点头六件）。**
  导出 PNG 加头加脚：顶上「<名字>的记忆星图 / 第 N 天 · 日期」，右侧「跨度 X 天 · 盘上 Y 颗 · Z 条连线」；底下按盘上真有的种类画一条图例（判断 / 听说的事 / 对人的了解 …）＋「dsh-fish · 只看，不改」。原来只贴一张 canvas，人拿到图不知道那些颜色是什么。
  「看过的东西」搬出时间刻度带：`lib/memorymap.js` 给 material 打 `offTime`、半径 `1.09 + 0.035*hash`，前端画一道 `1.072R` 虚线圆并在右上写「看过的东西 · 不在时间上」——它们本来就不参与时间推进，画在时间半径里等于说「这是很久以前看的」。
  环跟着时间轴长：回放时未来只露三圈（`cursor + 三圈`），其余留空，盘面像年轮一样往外扩，而不是一开始就画满。
  体检页顶部一句话：「这张图能回答三件事：她这周记住了什么、忘了什么、哪两句在打架。」
  搜索加两个入口：`verdict:refuted`（被推翻的）与 `in:11` / `in:11.1` / `in:11.1..11.20`（那个月、那一天、那段）。
  hover 扩到簇与线：簇显示「11.18 那一周 · 30 件 · 点开看」，线显示「改口链 · 判断 ↔ 判断」——都带暗底条、只在悬停时出现，点数多也不会糊一屏。
  纯净模式左下留一行「85 颗 · 判断 · 听说的事 · 对人的了解」，不再是一块全黑只剩盘。

- **图改叫「记忆星图」，图例与几条刻度按她的说法改了，hover 也终于看得出在指哪一颗（2026-11-27）。**
  文案：客户端那张卡的说明与按钮、页面左上、署名、导出 PNG 底栏与文件名、`lib/wiki.js` 里那一句，全部「记忆图」→「记忆星图」。名字不再写死、也不再取 `model.name`（那是**她怎么称呼他**，用户 2026-11-27 指出时梦尘是他）：`lib/memorymap.js` 新增 `herNameOf(events)`，从事件流里找她认下的名字——「他给我起了名字：X」（真机 2026-10-25 那句就是「大肥鱼」）、「以后叫我 X」、「我想叫做「X」」，取最后一次；没写过就留空，标题只写「记忆星图」。左上六个数字里「人」→「对人的了解」、「听说」→「听说的事」，与图例同一套叫法。
  图例与刻度：`heard`「听说的」→「听说的事」、`person`「人」→「对人的了解」（`SECTORS` 的 label、画布 `KIND_NAME`、搜索索引 `KIND`、静态图例四处同步）；刻度「她第一次发现你不在」→「她第一次被冷落」、「她第一次讲自己」→「她第一次描述自己」。
  阶段带刻度：从写死的「≈ 第 8 / 16 / 26 天起」改成跟 `GROW` 现算的「自主 · 第 9 天起 / 主动 · 第 17 天起」（成长周期改 20/60/90 天时自动跟着变），只标中段那两道——最里面那道的中段半径正落在鲸鱼与最早那批点堆里，写上去只会打架。
  hover：光晕从 3.4 倍半径 / `.32` 提到 4.4 倍 / `.52`，再补一圈 `rad+5` 的实线亮环与 `rad+10` 的虚环，节点本身长胖 1.35 倍——只改画法，不挪位置。
  测试：`test/counts.test.mjs` 的第 6、7 条与 `test/wiki.test.mjs` 跟着改文案；全量 **3350 pass / 0 fail**（232 个测试文件），`doc-check --actual 3350`、`pack-check`（248 个文件 3.2 MB）绿。

- **「还有 N 条更早的」那一行不再带掉她后面几千字的前缀缓存（2026-11-27，用户 拍板）。** 外部拿线上提示词算出来的：身份段里 `## 更早以前` 那段只有一行字，内容是「你说过：…（还有 N 条更早的，没摆出来）」，N = 判断总数 − 留下条数（`foldOlderBeliefs` 的 `dropped`）。她几乎每轮都 `growth_commit`，N 每多一条判断就 +1，于是这一行每轮都变一个数字。它原本排在第 1,300 字附近，可它后面还压着「我手上有什么」「上网」「在网上说话」「平常会做的事」「被叫醒的时候」「这个房间」共约 2,350 字——这一行一变，后面全废。
  改法只动一个名单：`lib/identity.js` 的 `VOLATILE_HEADINGS` 加一条 `'## 更早以前'`，跟着另外五段一起剪到 `fish:beliefs`（order 9000）之后。**字一个没删、一个没改**，只是读到的位置从第 1,300 字挪到最后；那句 N 再变，只影响它自己那一小截（313 字）。
  为什么它一直没被剪：`splitVolatileIdentity` 只认名单里的标题，`reorderVolatile` 的自适应搬移又显式跳过 `fish:*`（她自己的段不许统计规则去挪），两条路都够不着它。预算那边也不管位置——`assembleWithPlan` 按段顺序裁，挪位置不改变哪段被裁掉。
  测试：`test/identity.test.mjs` 的 `ID_DOC` 夹具与「会变的那几段剪出来」那条改成「更早以前也剪走」，并多加一条断言「剪出来的次序跟着原文走」；全量 **3350 pass / 0 fail**（232 个测试文件），`doc-check --actual 3350`、`pack-check`（248 个文件 3.2 MB）绿。

- **她自己续写的「user 行」紧贴汉字就被漏放了（2026-11-27，外部反馈）。** 真机（1.0.9 / DSH 0.2.2-rc.5）：一轮正文是「问句 + `user它们像人堆人一样堆成的，聚在一起。名字很直观` + 梦插件贴的【梦】提示」，共 227 字，整段进了 `events.jsonl` 与最近对话。W49 那两道判据要求 `user` 后面跟冒号、空白或行尾，`user它` 三条都不满足，于是流式清洗和落盘前清洗**同时**漏掉（两处用的是同一套 `EN` / `CN`，不是两个 bug）。
  改法只动一条：`lib/transcript.js` 的 `EN` 加第四种形态「英文标记词直接贴 CJK」——`(?=${CJK})`；`CJK` 常量含 CJK 统一汉字、扩展 A、兼容区、CJK 标点与全角区。`CN` 不放宽（`用户们` / `助手们` 是正常词）。
  已知代价：段落首行写成 `user体验很重要。` 这种中英混写会被当成标记切掉——报告 §6.1 就点明了它；本机 1654 条真机正文里这种形态 0 条，`events.jsonl` / `talk-recent.json` 用新判据扫也是 0 命中，故按「宁可切掉、不要漏放」定。要收紧的下一步是用 `settle()` 里现成的 `p.msgs` 做交叉核对（得先把 `cleanSay` 非纯函数化），这一版没做。
  日志两处一起修：`lib/turns.js` 的 `cleanSay()` 里 W49 那一步此前**不打日志**，现在切掉时写 `turns · 正文末尾续写了对话记录，记她的话时从那儿切掉了 N 字`；`lib/scrub.js` 的 `washBlock()` 原先把工具标记与续写对话记录算成一个数、文案只提「工具标记」，现在两道的账分开记。
  测试：`test/transcript.test.mjs` 加 7 条（报告原句整段落盘、`assistant` / `human` 贴汉字、`userland` / `users` 不动、已知误伤的 `user体验`、全角标点紧贴、中文标记仍按原判据不放宽、流式的 `partialMarkTail` / `transcriptStart`），27 pass；`scrub` 29 pass；全量 **3350 pass / 0 fail**（232 个测试文件），`doc-check --actual 3350`、`pack-check`（248 个文件 3.2 MB）绿。已污染的旧账（`ev_01M8C8ZMR5R7D7N0CM1CDWNJJ7` 那条）不动——`events.jsonl` 只能追加，改它等于篡改记忆。

- **分享页的署名能认人了、开场不再先闪一只虚线鲸鱼（2026-11-27）。**
  三处改动：① 右下与导出 PNG 底栏的 `dsh-fish` 只作标识，去掉了指向仓库的外链——分享出去的页面不该带着别人的跳转；② 删掉 `drawSelf` 里「还没成形时先描一圈旧 logo 虚线」的那段，开局只剩她自己的粒子往外收，不再先亮一只不属于她的轮廓；③ `meta.name` 从写死的空串改成 `String(model.name || '')`，标题因此能写「<她自己认的名字> 的记忆图」，没名字时照旧只写「记忆图」。
  顺手三件小事：整盘开场 300ms 从 0.96 缩到 1（`cubic-bezier` 手感，不改布局）；鼠标扫过节点时给一圈 3.4 倍半径的柔光，只增光不挪点；四道阶段环带外缘标了「≈ 第 N 天起」，不用再数圈。
  全量 **3350 pass / 0 fail**（232 个测试文件），`doc-check --actual 3350`、`pack-check`（248 个文件 3.2 MB）绿。

- **桥的话认得了她，却不算「他来过」（2026-11-27，issue #180）。** 真机：`dsh-onebot-qq` 0.9.18 把 QQ 私聊直接 `followup(createUserMessage({ source: { kind:'plugin:dsh-onebot' } }))` 投进她的会话；身份段挂上了、她照常回，可 `events.jsonl` 从 11-24 起再没有一条 `seen:`，状态面板「冷落 3 天」，轮数不涨、`heard` 也不写。根子是两条判据只放宽了一条：1.1.1 让 `isBridgeMessage()` 认 `plugin:*` 来认领，`classifyMessage()` 仍把 `plugin:` 前缀一律判成 `context`，`onHuman()` 压根不跑。
  改法只开两道窄口：① `source.bridge === true`（kind 不是 `retry`/空）→ `human`；② 认领时把 `source.kind` 记进 `bridge.json` 的 `via`，之后**只有同一个 kind** 在那条会话里算 `human`——同一条会话里别的插件投的消息照旧 `context`，`plugin:hindsight` / `plugin:whatever` 的边界不动；插件重启后从 `bridge.json` 灌回。显式 `/claim` 没有 kind，`via` 留空 = 不限 kind。老会话没有 `via` 的，桥补 `source.bridge: true` 立即生效，或重新 `/claim` / 新开会话。
  测试：`test/turns.test.mjs` 加四条分类断言（bridge:true + `plugin:dsh-onebot` / `qq` → human；`retry` / 空 kind → context）与一条集成（未认领不算人；认领后同 kind → 轮数 / `seen:` / `heard` 各 1；另一个 `plugin:` kind 仍不算）；`claim` / `bridge-claim` / `turns` 共 **78 pass**，全量 **3343 pass / 0 fail**（232 个测试文件）。`AGENTS.md` §10 与 `docs/认人判据.md` §3.2 同步。

- **分享页多了「谁的记忆图」一行，次要文字亮了一档，左栏挤到 610 高也不压阶段钮（2026-11-27）。**
  HUD 顶部现在是三行：`记 忆` / `记忆图`（有 `meta.name` 时写作「<名字> 的记忆图」）/ `第 N 天 / 总天数 · 阶段`。此前只有 `记 忆` 与天数，分享出去看不出这是谁的盘。
  对比度与字号收了一档：`--dim` 提到 `#8ea6c0`、HUD 副标 11 → 11.5px、统计与右下条目 `#7d8ea6` → `#93a7bd`、`#right b` 提到 `#c2d8ec`、面板行 11 → 11.5px；画布里的年表副标 9 → 9.5px、颜色由 .74 提到 .84 透明度（暗底小字最难读的就是这一档）。
  左栏最小行距从 20px 放到 17px、下让位从 18px 到 24px：笔记本常见的 610px 高窗口里，七条「第一次」现在全摆得下（此前被浮点下限砍到最后一条），且与阶段钮留出 24px 空隙。挤到只剩一行时日期跟在名字后面，不再整条丢掉。
  全量 **3343 pass / 0 fail**（232 个测试文件），`doc-check --actual 3343`、`pack-check`（248 个文件 3.2 MB）绿。
- **「一天最多几版」填 10、重开又回 2：设置页回填的那份 config 少了键（2026-11-27）。**
  外部反馈：把她留下的东西里「一天最多几版」改成 10，关掉界面再打开、或重启 DSH，又回到默认的 2。盘上其实存的是 10（`/config` 走 `updateConfig` 深合并，`works` 也不在那条 700ms 整表保存里），坏在回填：`/state` 的 `config` 是一份手写白名单，只有 `window` / `daily` / `diary` / `absenceAfterDays` / `proactive` / `self`，而客户端回填读的是 `Number(s.config?.works?.versionsPerDay ?? 2)`，只能落回 2。
  同一处少的不止这一个：`wakesPerDay`、`drive` / `interest` / `dream` / `cue` 的开关、`memory.selfWake` / `echo` 也都不在这份白名单里，设置页上这些项重开之后一律显示默认值；`wakesPerDay` 还在整表保存里，打开一次设置页就可能把「每天定时醒几次」写回 1。
  修法：`lib/observe-state.js` 的白名单补齐客户端真读的每一个键，并加注释写明「加设置项时两边一起加」。新增 `test/state-config.test.mjs` 两条：① 盘上写 `works.versionsPerDay:10`、`wakesPerDay:5`、四个开关都关着，`/state` 必须原样说出来；② 守卫扫 `lib/client/*.js` 里所有 `s.config?.X` 读法，`/state` 缺一个键就红——以后再有人加设置项忘了同步，会先在这里露出来。
  全量 **3342 pass / 0 fail**（232 个测试文件），`doc-check --actual 3342`、`pack-check`（248 个文件 3.2 MB）绿。

- **界面能「只留这张图」了，署名和分享页也补齐了（2026-11-26）。**
  纯净模式：底栏多一颗「纯净」（快捷键 P），一按 HUD、页签、搜索、图例、体检钮、阶段带、时间轴、面板、署名全部退到 0 透明度，盘上也不写字（节点文字、年表刻度、盘心说明、聚簇提示都不画），只剩圆盘本身；鼠标移到窗口下边缘 24px 内，底栏和署名自己浮回来，移开 1.4 秒再收；Esc 或再按 P 回到常态。右下角常驻一行 `dsh-fish · 记忆图 · 生成日期`，点 `dsh-fish` 去仓库；导出的 PNG 底栏也带同一行署名。
  左栏不再压住阶段钮：七条「第一次」的上下界改成量真实 DOM——上面是 HUD 底边、下面是「信任 / 自主 / 主动 / 整合」那排按钮的顶边，一条至少 20px、最多 44px，挤不下就少摆几条（宁可不摆也不叠）。原先「停播后左侧一列」那条分支还留着自己的 58px 固定间距，1360×610 的普通窗口里正好压到阶段钮和体检钮上——现在两处共用同一份量法。

- **记忆图多了六件小东西：体检叠到图上、阶段带、倍速、一条的生平、搜索语法、存图（2026-11-26）。**
  体检叠层：左下三颗钮（快忘了的 / 被推翻的 / 互相矛盾的），点一下只把这一类留在亮处、其余压到 8%，再点放开；数字跟着时间轴现算。开着叠层时不聚簇、只画两端都是这一类的线——否则叠层里的点会被一堆不相干的线穿过，看得见的还是那团麻。
  阶段带：四道很淡的环带（信任 0–27% / 自主 27–54% / 主动 54–87% / 整合 87–100%，跟 `derive.js` 的 `stageBounds` 同一把尺），名字横排在左下，跟着光标亮当前那一段；点一下把时间轴挪到那一段的起点。（最初把名字画在盘里，压到节点上了。）
  倍速：底栏 0.5× / 1× / 2× 只改 cursor 推进速度、不改画法。原来还做了一底部「旁白」（回放跨过某个「她第一次…」就浮一行），做出来发现跟刻度贴锚点说的是同一件事，重复，已删掉。
  一条的生平：面板底部加「这一条的一生」——哪天长出来、被想起几次、被检验几次、最近一次是什么时候、后来有没有被自己推翻或改口、现在还算不算数；`self` / `material` 不摆，凑不出两条也不摆。
  搜索语法：`kind:判断`、`topic:梦`、`who:老周`、`before:11.1`、`after:10.20`，可以和正文一起写；只写语法不写词就按时间新的在前。
  存图：底栏「存图」把当前画面 + 一条统计（第 N 天 / 盘上几颗 / 几条线）合成一张 PNG 下载。
  顺手修两个老毛病：`who` 现在是 `{id,name}` 形状，面板直接印就成了 `[object Object]`，改成落库前折成名字；面板右上那一片「时间 / 置信 / 被想起」原来是全内联的，字段一多就跨行错位，改成一列标签一列值。
- **播放一整段要长一个样：不聚簇、不挂数字、不连线、亮度一致（2026-11-26）。** 之前播放时前面是亮的点、中间变成不发光的大圆点、最后变成带数字的圈，连线也是前半段有后半段没有——因为每一段都在用不同规则的画法（密度、缩放、聚簇各管一段）。现在回放期间（`playing` 或光标没走到最近）整盘换一套固定画法：节点大小只分「固化稍大」，一律有亮边、一律不发光；不聚簇，所以不会出现数字圈；一条边都不画（选中/指到的那几条仍然亮，那是你在点的东西）；节点文字也不摆，只留「她第一次…」那几种刻度。
- **刻度在播放时贴着它那一刻出现，播完才回到左边一列（2026-11-26）。** 上一版为了不在密集时糊屏幕，把刻度整段收进左栏——播放时也照收，于是「某一刻长出什么东西」这件事看不见了。现在回放时逐条在锚点旁边浮出来（从前几条到后几条依次出现），挤得放不下的才落到左栏，且**不拉横穿盘面的长引线**，只留字前一小段刻度。播放结束（或手动拖到末端）再统一回到左栏。

- **立场在图上消失了、左边那列「第一次」也没了（2026-11-26）。** 两个都是「算得出、画不出」的老毛病，同一族的：`buildStances` 给的 `since` 是 ISO 字符串，`memorymap.js` 直接拿去算半径 → `NaN`，画布上的 `Number.isFinite` 守卫再把它静默跳掉，于是 HUD 写着「立场 4」、图上零个粉点。现在两处都换成毫秒（节点 `at` + 布局循环兜底），另有一处同类：那条「她第一次形成立场」的刻度 `at` 也是字符串，前端按 `at <= cursor` 一比就被判成过期的。另外，盘上超过 60 颗点时七条刻度原来整段收掉（挤的时候先收字），收掉之后这一页就只剩点、没有时间轴了；改成收进左边一列（名字 + 日期 + 一根小刻度，不拉引线、不进盘面）。

- **亮到看不清、挤到点不到：记忆图第二轮的九个毛病（2026-11-26）。**
  压测数据重造：上一份只有「判断」「听说」两类，立场、人、拒绝、对自己的说法、看过的东西、判断打架都长不出来，七条「第一次」刻度只出现 6 条。现在 `_stress.mjs` 造 810 条事件 / 708 个点 / 1638 条线，六种节点齐（判断 642 / 听说 35 / 人 3 / 立场 4 / 看过的东西 23 / 自己 1），七条刻度全在（补了一句带「以后叫我…」的原话，那条刻度认的是文本）。
  亮度整体收一档：节点光晕从 `.30/.085` → `.16/.05`（半径 9/6.5 → 7/5），密集时只让固化/选中/直接关联的点发光；生长脊四层从 `.050/.100/.50/.92` → `.026/.055/.26/.55`，宽 22/8/2.4/1.3 → 14/6/2/1.1。原来那条「一根灯管」的观感主要来自这里。
  「拖远日期只剩一条长线」：脊按 cursor 截断本来就有，问题在放大到没有节点的空区时整条脊还横穿画面——现在整条脊不在视口里就不画，放大到 2.5 倍以上再按 `max(0.28, 2.5/zoom)` 压淡。
  「放到最大还是簇」：`clustersNow()` 在 `cam.zoom >= 4.5` 一律返回 null，放到最大一定是单颗、可点、可开面板（字仍按预算出，挤的时候不出）。
  连线按预算画：点多时先不画「同一天」「同一话题」两种；每条边两端都在屏外就不画（放大时那只是横穿画面的长弧）；总预算 460 条（放大后 300 条），选中的和连到选中的永远画，其余按「打架 > 改口 > 关于某人 > 其它」排。打架出现 60 条以上不再加 14px 光晕、线宽从 3.0 收到 1.7。
  放大后节点那根「岔出去的短线」不再画（放大 3.2 倍以上两个端点已离几百像素，画出来是横穿画面的线），叶子靠颜色和大小认得出属于哪一支。
  搜索跳过去要说清楚「是哪一颗」：画上给命中的那颗画一圈扩散光并标「就在这儿」（2.6 秒）；若它此刻被裹在簇里，顺手把画放大到 5 倍并把它摆到中间，跳过之后就能直接看见、点开。
  数据挤在一条线上：节点角度按话题加了一岔——同一个话题的判断走同一条岔枝（`hash('t:'+topic)` 给 ±7.5° 偏摆），半径再给 0.014 的稳定抖动；主干（`spines`）按新的角度/半径重算，不再跟着叶子抖。
  图例加了一条暗底，压在画面上也读得清。
  复测同一份数据：缩略视图 56.7ms / p95 83.6ms（≈18fps，headless 无 GPU），放大到单颗 64.5ms；功能逐项扫过一遍（单位切换、时间轴、播放、两页签、三组、搜索跳转、面板、图例、`localStorage`、两枚 `WIRED`）全通、零报错。
  全量 **3340 pass / 0 fail**（231 个测试文件），`doc-check --actual 3340` 与 `pack-check`（248 个文件 3.1 MB）绿。

- **装完第一周打开记忆图，盘不该看起来像坏了（2026-11-26）。**
  原来的形状（真机第 3 天：9 个点）：左边六行计数里四个 0 并排；图例摆着六种点和两种线，其中三种盘上根本没有；「还没长出来」在每个空扇区各喊一遍；副标题只有「第 3 天 · 整合」，看不出 30 天里走到哪儿；只有一条年表时孤零零挂在左上；鲸鱼是一整只 40% 透明的轮廓，像没加载完；盘子只画到当天，外面大片空黑——「空」被读成「坏」。
  现在的形状：计数只列有的（全零写「还没有能数的」）；图例只解释盘上真有的东西（全空写「还没有能画成点的东西」）；空扇区各自写一句「立场 · 还没长出来」，只说自己那一块；副标题写全「第 3 天 / 30 天 · 整合」；年表只剩一条时贴着锚点摆一小块，不拉长引线；盘心在东西少时补两行小字（「第 N 天 / M 天」＋「今天新长出 x 件，图上 y 件」／空盘写「这里还空着——她还没开始记」）。
  时间轴按成长期铺开：`meta.growth` 跟着 `growthDays` 走，`memorymap.js` 的布局跨度也取 `max(已有跨度, 成长期)`，所以第 3 天外面那 27 圈照样画出来，只是画成极淡的虚线——那是「还没走到」，不是没画。落在未来的环不跟着时间轴截断，过去的照旧。
  节点少于 12 颗时自动只看最近的一段（1/3/7/14/30/90 天里挑最窄且装得下 `min(8, n)` 颗的那档；窗口几乎盖住全部就不装），左侧出现一颗「只看最近 N 天 · 放开看全部」的小钮，点一下回到全段。
  第一次打开（少于 12 颗、本地没记过 `fish-map-guide`）给最近的三颗套上虚线编号圈，下缘一句「这三颗是她最近留下的。点一颗看看。」；点过任意一下就把记号写进 `localStorage`，不再出现。
  鲸鱼：成长动画期间先描一圈虚线轮廓（判据改成「这一帧长到几分」，原来是时间轴位置，等于永远不出现），粒子铺满后自己淡出；东西少时整只收小一档，别让几颗点全落在她身上。
  顺手修掉一桩老账：「看过的东西」那一层从来没给过坐标（`posOf` 算出 `NaN` 被静默跳过），计数里有、图上没有。现在按 id 稳定散在最外圈 0.86–0.95 那一带，位置不随打开次数变。
  全量 **3340 pass / 0 fail**（231 个测试文件），`doc-check --actual 3340` 与 `pack-check`（248 个文件 3.1 MB）绿。

- **「记忆体检」那颗「查一下」换成一整页记忆图，体检的数搬进那一页（2026-11-26）。**
  原来的形状：记忆页里一颗按钮，点一下在页里排一遍数；同一页另有一颗「打开记忆图」，地址写死 `127.0.0.1:17322`。图和数各管一半，两处看。现在只留一颗「打开记忆图」：另开一页，顶上是「全貌」「体检」两页——「全貌」还是那张圈；「体检」上层是三组可点开的入口（快忘了的、被推翻的、互相矛盾的，空组写「暂时没有——…」），下层原来那些数原样保留（账本、这一周、人、快忘了的 / 快定的、记录构成，和结尾那句「体检只看账本，不评价对错」）。
  地址不再写死：新的 `/memory-map` 路由现取回环小站的真实地址。端口被占时 `lib/mapserve.js` 会退回系统分配的随机端口，写死 17322 就会打开一个空页。
  顺手清掉生成这份 HTML 时留下的老账：模板里主脚本收尾之后多出一个游离的 `</script>`（旧补丁留下的），浏览器把主脚本提前关掉、后面整段变成正文文本——于是点「体检」没反应，也不报错。补丁改成认主脚本真正的收尾、按标记块整块替换，可重复跑。
  全量 **3340 pass / 0 fail**（231 个测试文件），`doc-check --actual 3340` 与 `pack-check`（248 个文件 3.1 MB）绿。

- **记忆图上多了一只搜索框：一句话、一个人，点了就跳到画上那一刻（2026-11-26）。**
  框长在顶上那颗「全貌 / 体检」胶囊的右端——页面顶部只有这一条工具带，再起一层浮层就多一层要关的东西。输入即搜，最多 12 行，每行「类型 + 日期 + 命中处前后约 90 字」，命中词加底色；超出 12 行时那一行钉在列表底部：「还有 N 条，再打一两个字收窄」。一条也没有就写「没找到「…」——只搜她记着的话、听说的、看过的，不搜语气」。
  ↑↓ 选、回车跳、Esc 收起（收起不夺走光标，还能接着改字）；页面里按 `/` 或 Ctrl/⌘+K 直接进框；拼音还没上屏时回车不跳（`isComposing` / `keyCode 229`），否则是在替人挑字。
  跳过去的时候顺手把画摆到那一刻：若正停在「体检」页先切回「全貌」，时间轴挪到那条附近，面板摊开原文、点选亮起；命中「年表」上的刻度就只挪时间，不摊面板。
  新增 `test/memorymap.test.mjs` 3 条：模板里两页签、三组入口、搜索框都在且两枚 `WIRED` 各一处；`<script>` 与 `</script>` 数量相等（守上面那条游离收尾的老账）；没有 `events.jsonl` 时也生成得出一页。全量 **3340 pass / 0 fail**（231 个测试文件），`doc-check --actual 3340` 与 `pack-check`（248 个文件 3.1 MB）绿。
- **点太多的时候先聚起来，放大才散开；顺便把「亮的」这件事说清楚（2026-11-26）。**
  压测：造了一份 826 条事件 / 737 个点 / 1390 条线的假数据（62 天跨度），缩略视图原来是一条**实心带**——700 颗点挤在同一条 90° 弧上，1390 条弧线织成一团毛线，帧间隔 133.8ms（headless 无 GPU）。
  现在的做法：屏幕上的点超过 240 颗时按「种类 × 时间桶」聚成簇（桶宽跟放大倍数走，缩略时 26 桶、放大 3.6 倍约 90 桶，一簇永远落在一个时间桶里），簇画成一小团光带数字，聚簇时一条边都不画；点一簇往里走一层（2.6 → 5.7 → 8 倍，滚轮上限 9），一路放大到屏幕上的点少于 240 颗，就自动散成一颗一颗、边也回来。同一份数据帧间隔降到 **44.9ms**（≈22fps，headless 无 GPU，真机有 GPU 会更高）。
  边是主要开销：1390 条里 214 条「两条判断打架」带光晕、638 条「同一天想到的」虽然便宜但数量最大；全不画时 46.5ms，只留冲突 76.6ms——所以聚簇时干脆一条不画，放大后按 `min(1, 1.6/zoom)` 压淡。
  「最近 24 小时」与「直接关联」原来都只是把点提亮（1.0 对 0.55），肉眼分不出。现在分成两套标记：**直接连着的靠光**（原亮度 + 亮边 + 连线），**同一天的靠圈**（一个细虚线圈，不改亮度），选中时下缘写一句「亮着的是它 · 有亮边和线的是直接连着的 · 细圈是前后一天里的」。
  顺手修掉三处：① 点开面板时，被盖住的点原来会被挪到「左半边正中」，一放大整张盘都被推出屏幕——改成只挪到面板左边 24px；② `setPointerCapture` 在合成指针事件下抛 `NotFoundError`，一抛就把后面的按下逻辑一起中断，改成容错；③ 放大之后年表标签和每颗点的文字会糊满一屏，改成屏幕上超过 60 颗就不摆年表、超过 140 颗只给固化/选中/指到的点出字，且每帧最多 24 条。
  另外把「只看最近 N 天」那颗小钮的门槛从「装得下 min(8, n) 颗」改成「六成、至少 3 颗、最多 8 颗」——原来第 3–7 天的人永远凑不满 8 颗，这个开关等于从没出现过。
  压测数据留在 `预览-记忆图-压测.html`（本地压测脚本 可重生成），全量 **3340 pass / 0 fail**（231 个测试文件）。

测试从 1.1.1 的 3325 条加到 **3354 条（+29）**；`node --test` 全绿（3354 条 / 232 个测试文件），`doc-check --actual 3354` 绿，`pack-check` 248 个文件 3.2 MB。

## 1.1.1 — 2026-11-25

这一版收的几处：写入口也按会话 id 认人，换过工作目录之后不再集体判成「另一个家」；`tools/check-install.mjs` 自己认不出装了鱼；成长天数不再写成「31 / 30」；开着动手回合时也不会每半小时开一次口。

- **「外面那把尺子」量不到任何东西——它认的是改名前的裸名（2026-11-24，外部报告）。** 真机：`node tools/check-install.mjs` 一律退出码 2，说「没找到装过 dsh-fish 的 profile」，而这台机器上明明装着。根子在 `readDep()` 把依赖键写死成 `dsh-fish`：0.8.10 就改名成 `@ssamurias/dsh-fish` 了，profile 里记的是新名，于是每个 profile 都被判成「没装过」。**同一个错假设还藏着第二处**：副本路径按短名拼成 `node_modules/dsh-fish`，带 scope 的包其实在 `node_modules/@ssamurias/dsh-fish`——就算依赖名认对，它也会指着一个不存在的目录，然后报「副本空的」。
  改法：包名不再手写，`ownName()` 直接读脚本旁边的 `package.json`（读不到才回落到常量），`pkgNames()` 再带上裸名 `dsh-fish` 给 0.8.9 之前的老 profile；`readDepEntry()` 返回「命中的是哪条依赖键 + 写法」，副本路径改成按那个键拼，所以新旧两种装法都指得对。
  顺带两处：`link:` 安装原来被归到「不是这套装法」，看着像出事了，现在单列一种结论「软链安装（不需要比对副本）」，退出码 0；「修法」那行写的是真实路径而不是 `node_modules/dsh-fish`。`docs/troubleshooting.md` 与 `lib/index.js` 的升级 warn 里同一批老路径一并改掉。
- 修的是**尺子**：插件本身没坏，`ok / stale-copy / empty-copy` 那套比对逻辑一个字没动。**为什么旧测试全绿**：`test/installcheck.test.mjs` 的 fixture 全部按短名构造，错的假设同时写在被测量的对象和尺子上，于是 7 条测试一起把 bug 测成了绿。这一轮 fixture 换成真实 scoped 名，并补一条**这条 bug 本身的回归**——`findProfiles()` 在装着 `@ssamurias/dsh-fish` 的 profile 上必须找得到（原来的行为是返回空数组 → 退出码 2），另留一条裸名用例守住老装法。7 → 11 条。

- **成长天数不再写成「x / y 天」（2026-11-25）。** 那个分母 `growthDays` 是 7–180 可调的**成长周期**（决定四个阶段怎么分段、期满后哪些瓶颈按时间放行），不是上限；天数本身不封顶（`lib/derive.js:547` 的 `growthDay` 只增不减，第 31、50、100 天都照算）。可是界面一直拼成 `${s.day} / ${s.growthDays} 天`，走过周期之后就成了「31 / 30」——读起来像进度溢出或者出了 bug，明明没事的地方被文案写成了问题。
  改法（按用户选的 A）：状态卡「已成长天数」主数字只写天数 `31 天`，成长周期降成后面的小字 `成长周期 30 天`（走过周期时补一句 `· 成长期已满`）；页头同样改成 `已成长 31 天 · 阶段 · 记录 N 条`。周期跟着配置走——改成 20 / 60 / 90 天这里立刻跟着变，因为读的就是 `s.growthDays`，没有第二份数字。悬停说明改为「这是总天数，不封顶。成长周期只决定四个阶段怎么分段、期满后哪些瓶颈按时间放行，改它不会让天数变」。
- 顺带修 `scripts/build-client.mjs` 的「被直接执行」判定。原来直接比 `path.resolve(process.argv[1])` 与 `import.meta.url`；仓库从目录联接（junction）进来时，`argv[1]` 走的是联接路径、`import.meta.url` 已被 Node 解成真实路径，两边永远不等 ⇒ 脚本**静默什么都不做、还返回 0**（构建看着成功，`lib/client.js` 其实没重打）。现在两边都 `fs.realpathSync` 再比。
- 新增 3 条测试：满期时天数在前、标「已满」、不出现 `31 / 30`；周期改成 20 / 60 / 90 天时副注跟着变且没满期不写「已满」；页头不出现「x / y 天」。全量 **3319 pass / 0 fail**（229 个测试文件），`doc-check --actual 3319` 与 `pack-check` 绿。

- **QQ 桥每换一次房就掉一次人设——这次认出「插件中转」这条路（2026-11-24，外部报告）。** 真机：`dsh-onebot-qq` 把私聊消息直接 `followup(createUserMessage({ source: { kind: 'plugin:dsh-onebot' } }))` 投进会话，没走宿主 `prompt()`；1.0.9 的桥来信判据要求 `kind === 'user'`，于是这条会话永远等不到「第一封外面来的信」，身份段一次都没挂上——她改用第三人称、思考漏进正文。老会话只是偶然收到过一条 `kind:'user'` 的来信才被认领，所以看起来「有时好有时坏」。
  改法（`lib/claim.js` 的 `isBridgeMessage()`）：除原来的 `kind === 'user'` + 群聊 / 外客 / 无 `clientTimeZone` 的 `human` 之外，再认两种——① `source.bridge === true`（给桥留的显式契约）；② `kind` 是 `plugin:<插件名>` 且不是 `plugin:dsh-fish`、不带 `fish` 标记（直接 `followup` 的桥走这条）。两种都排除 `retry` 与空 kind，1.0.9 堵上的「重试后门」不会重新打开。取舍：别的插件往一条「建在她屋里、还没认领」的会话里投消息也会触发认领；这比每次换房都掉一次人设轻。
- **重启之后桥的会话 id 全丢（2026-11-24，同一份报告）。** `lib/channels.js:177` 写的是 `{ version: 1, list: [...] }`，`seedHerSessions()` 只认顶层数组与 `.channels`，读回来是空表——桥的会话在重启后再也认不回来。现在三种形状都认（顶层数组 / `.list` / `.channels`），回归测试各写一遍。
- 配套：`docs/认人判据.md` 的「桥自建的会话」改成三种来信（显式 `bridge` / `plugin:*` / `kind:'user'`），并把取舍写清；`AGENTS.md` §10 同步；新增/补 2 条测试（`test/claim.test.mjs` 的插件中转全链路、`test/restrict.test.mjs` 的三种 `channels.json` 形状），全量 **3313 pass / 0 fail**（229 个测试文件）。

- **桥不建在她家里，也不用裸跑（2026-11-25）。** 市面上的桥（`qq-bridge`、`qq-dsh-bridge` 等）基本都自建会话、目录各挑各的，1.0.9 认的是「cwd 正好是 `~/.dsh-fish/home`」，于是换个目录又掉人设。这一版给两条入口，**默认都关**：
  - `config.bridge.dirs`：列桥建会话的目录（最多 20 条，路径归一后比较）。会话落在其中任意一个下面、且收到第一封桥来信时，走和「建在她家里」同样的三步认领；来信判据一个字没松。
  - `POST /claim`（`bridge.claim: true` 才开）：桥显式点名一条会话，头里带 `x-fish-token`。只认**创建后 10 分钟内**、agent 还在内存里的会话；响应 `ok / already / not_live / too_old / not_waiting / unknown_session / refused`。认领同时挂身份段与收窄工具面，不留「半挂」。配 `POST /release` 撤销（摘台账、摘身份；工具面收不回来，要连工具面一起恢复得重开会话）。
  安全上沿用同一个本机投递口的既有边界（绑 `127.0.0.1`、Host 校验、拒浏览器），再加 token（`timingSafeEqual`）与 20 KB 请求体上限；认领记录落 `bridge.json`，最多 500 条，坏档当空。新增 `test/bridge-claim.test.mjs` 4 条（显式认领账、配置归一、按目录认领后挂身份并收窄、四类闸门拒绝），全量 **3323 pass / 0 fail**（230 个测试文件）；`docs/认人判据.md` §3.1 与 `AGENTS.md` §7.1 同步。

- **她换过工作目录之后，写入口不再集体失灵（2026-11-24，issue #179）。** 真机：会话出生在 `/root/workspace`，用户用宿主的 `working_directory` 切到 `/root/.dsh-fish`，之后 `her_note` / `growth_commit` / B 站落盘全回「这条调用来自另一个家」——`lib/tenant.js` 的 `callerOf()` 只读 `session.header.cwd`（出生目录），没读宿主 `workingDirectory` 投影里的**当前**目录。两处一起改：① 当前目录优先问宿主的 `workingDirectory.get(session)`（拿不到才回落出生目录）；② 按会话 id 认人——`isHerSession` 命中时 cwd 在哪都放行，因为「她换目录」不等于「她换了个人」。`tenancy` 顺手带上 `ctx` 与 `isHerSession`，`look.js` / `sub.js` / `watch.js` 的 `tenancyOf` 与 `use.js` 的记账路径一并透传；拒绝日志多记一行 `born=`，下次一眼能看出「是出生地还是现居地判错了」。新增 6 条测试（`test/tenant-live-cwd.test.mjs`），全量 **3311 pass / 0 fail**（229 个测试文件）。

- **开了动手回合之后，她每 30 分钟开一次口（2026-11-25，外部报告）。** 真机（1.1.0）：06:32:17 / 07:02:57 / 07:32:15 / 08:02:15 / 08:32:13 / 09:02:14，间隔 30 分 40 秒 / 29 分 18 秒 / 30 分 0 秒 / 29 分 58 秒 / 30 分 1 秒；同一份日志里 `proactive skip 刚说过话，还不到时候` 出现 103 次；安静时长设的是 6 小时（`proactive.quietMinutes: 360`），11-19 到 11-24 每天只有 1–2 次。
  根因不是报告猜的「`quietMinutes` 被绕过」，而是**这道闸量不到她自己**：`lib/proactive.js` 的 `idleHoursOf()` 只数事件流里的话（`utterance` 等 + `heard`/`voice`/`ask`/`answer`/`seen`），而她在主动回合里**用正文说的话不落事件**（只有 `her_say` 才写一条 `（她主动说）…` 的 utterance）——所以「安静多久」不会被自己的开口归零，`idle` 一旦越过 6 小时就**永远**越过。以前靠 `lib/scheduler.js:641`「空桌不醒」与 `:649`「24 小时内有新料（fresh）」两道闸控节奏；`proactive.allowDoing` 一开，两道一起被 `&& !doing.enabled` 短路，只剩 `:590` 那个 **30 分钟一拍**的节流（它本来是防 tick 每分钟重算，从来不是开口频率），于是每半小时开一次，直到 `maxPerDay` 用完——报告里 09:02 那条「今天已经到上限」就是第 6 次。顺带更正：报告说 641/649「绕过 quietMinutes」不准确，quiet 闸在它们之前（`:582` 先判 `st.ok`），被绕过的是空桌与新料这两道。
  改法（按用户选的 A）：`proactiveState()` 加一条——最近一次 `proactive-turn:` 距今不足 `quietMinutes` 就不开，理由写「她自己刚开过口，还不到时候」。`proactive-turn:` 只在**真的说了话**时写（`scheduler.js:802`），静默醒来与「做了件事没说话」不写它，所以那两类仍按原节奏走，开口额度的语义不变。
  新增 2 条测试：她自己 20 分钟前开过口时默认 6 小时挡住、安静时长改 10 分钟后放行、7 小时前那一轮不影响；静默醒来与 `drive-spend:` 那种「做了件事没说话」不归这条管。全量 **3325 pass / 0 fail**（230 个测试文件），`doc-check --actual 3325` 与 `pack-check`（245 个文件 3.1 MB）绿。

- **说明（wiki）跟上这一版（2026-11-25）。** 条数没变（仍 81 条 / 9 章），就地补了四处：`stages` 写清天数的写法（主数字「31 天」、小字「成长周期 30 天」、走过周期补「成长期已满」，天数不封顶）；`proactive` 补「自己在主动回合里开过口也算安静」；`bridge` 补 `config.bridge.dirs`、`POST /claim` 与 `/release`、三种来信判据、`bridge.json` 最多 500 条；`selfcheck` 补 `tools/check-install.mjs` 的退出码含义。全程只改 `lib/wiki.js`，不动代码逻辑。预览 142518 字节 / 81 条 / 9 章，全量 **3325 pass / 0 fail**，`doc-check --actual 3325` 绿。

- 测试从 1.1.0 的 3305 条加到 **3325 条（+20）**；`node --test` 全绿（3325 条 / 230 个测试文件），`doc-check --actual 3325` 绿，`pack-check` 244 个文件 3.1 MB。

## 1.1.0 — 2026-11-24

这一版只收一件事：**她开始有一份「认识的人」档案**。身份文档里那一段从「只有{T}的几行」长成「最多三个人、每人一行」，多出来的人靠她自己写下的判断挂上去；完整的那一份落到 `home/她认识的人.md`，想细看就用新工具 `her_people` 翻。**没有任何新采集**——材料全是 1.0.9 起事件流里已经有的 `who`，这一版只是第一次把它读成人。

- **判断能挂到别人身上了（认识人 S3-a，`lib/people.js`）。** 之前只有「{T}」一个位置：她写下的判断哪怕 topic 写着别人的名字，也只会躺在「你自己说过的话」里。现在从事件流算出「她认识谁」，三条判据任一命中就挂（不重复计）：① 事件自己带 `who.id`；② `topic` 命中一个**已知的人名**；③ `refs` 指到那个人的事件。三样都没写就**不挂人**——她自己没说是关于谁的，宿主不能替她认。`uncommitted`（群里说过的话）不进这一层：那是凭据，不是她认领的判断。一个人身上记六样：第一次见到、最近一次、她写下的判断、这个人说过的、她拒绝过的——**一个数字都不给**（同「不做关系数值」那条线）。主人永远第一行；其余按最近出现排。已知误差：`topic` 是 12 字自由文本，「老王 / 王哥」会被当成两个人，别名表这一版不做。
- **`home/她认识的人.md`（S3-b，`lib/peopledoc.js`）。** 和 `home/她的身份.md` 同一种东西：**派生抄本，不是真相源**，改了会被下一次重算覆盖。四条规矩照抄那边——开关关着时文档里只有{T}一个人；内容没变就不写盘（否则每写一条事件都要动一次文件，备份和文件监听都被吵醒）；写不出来只记日志，不影响身份文档。挂点选在 `writeSelfDoc`：那里已经拿着算好的 model，**复用同一个就是零成本的时机**，再调一次 `deriveSelf` 等于把全量派生做两遍。`lib/autobackup.js` 的 `CORE_PATHS` 同步加了这一行——它不是真相源，但换机器恢复完如果少了它，`her_people` 要等下一次写事件才重新生成。
- **`her_people`（S3-c，`lib/herpeople.js`）。** 照 `her_diary` 的形状开一扇很窄的窗：参数只有 `name`（全名或名字里的几个字）和 `list`，**不收路径**——`../` 在这里没有入口；一次一份、正文截 3000 字；名单为空时直接说「你现在还没往谁名下写过什么」，**不返回空字符串**（空串她会以为「翻成功了，但是空的」）。读到的内容既不进身份段，也不进 `her_recall`：身份段那一节只摆三个人一行，完整的在事件流里，只有她主动翻才看得到。开关关着时别人一个都翻不出来。
- **身份段长大，不是新加一段（S3-d）。** 同一个位置、同一个标题「你认识的{T}」，喂进去的人变多——两段并排会各占一份预算，而这边的真实余量只有 604 字。最多三个人（`PEOPLE_IN_PROMPT = 3`），主人不占名额且永远第一行；**行里只摆判断、不摆原话**（用户：原话替代不了判断）；一条判断都没有的人不摆（空条目不进身份段，进了人物文档）。**老账本兜底**：`who` 是 1.0.9 才开始写的，一条都没有的时候那几行（第一次说话、记着{T}说过的一句）照旧出现——升级不该让她少一段。这条兜底由 golden 快照守：`test/golden/persona/10-anchor.txt` 逐字没变，说明接得住 1.0.9 之前的账本。
- **只给名字的人也能进名单了（`/say` 的 `speakerId`，1.1.0 收尾，2026-11-24）。** 原来 `peopleOf` 一律按 `who.id` 建人、没有 id 就跳过——桥只递昵称时那个人**一条都不进名单**，接桥用户打开 `her_people` 永远只有{T}一个人。改成：有 id 按 id；没 id 按 `name:<名字>` 建人并标 `nameOnly`，人物文档与 `her_people` 里明写一句「这个名字对上的可能不止一个人」。同时在 `POST /say` 加了可选 `speakerId`（QQ 号之类），给了就用它：名字会重、会改，id 不会。四处同步：`lib/say.js`（`saidWho` 用它）、`lib/observe-home.js`（HTTP 投递透传）、`lib/client/09-tab-outing.js`（投递写法那一行）、`lib/wiki.js`（多一句「只给名字会被并、改名会被拆」）。
- **「只数不写」：宿主数得清的东西，只在她翻的时候摆出来（S0.6 第 8 条，这一版补上）。** `peopleOf` 顺带数三样：你们之间**记下来过**几次、其中几次在夜里（本地 23:00–05:00）、跨了几天。要三个门槛才摆（5 次 / 夜里 5 次 / 跨 7 天），不够就不说——「记了两次」写出来像统计，不像她记得。**只摆在人物文档和 `her_people` 里，身份段一个字都不加**：那一段每轮都读，摆数字就成仪表盘，也等于让她觉得自己被统计。文案一律写「记下来过 N 次」而不是「出现过 N 次」——宿主只看得见被她记下来的往来，看不见他在群里原本说了多少句。
- **体检里多一行「判断分给谁」（`lib/health.js`，2026-11-24）。** 判断被分成两边之后，「你自己说过的话」那一段只剩关于世界的，而它最多摆三条（`BELIEF_SHOWN`）。这是 1.1.0 唯一一处改完没实测过的副作用，所以体检里把两边的实际条数对着上限摆出来：「写到人身上 N 条，关于世界 M 条（这一段摆出来 K 条，最多 3 条）」；世界那条是 0、人那条大于 0 时再多一句「不是被挤掉，是还没有关于世界的」。一条判断都没有时这几个数不出，界面不排零。上限由后端一起给，界面不写死。
- **她不再能改别人的闹钟（2026-11-24，另一位并行会话的改动，随这一版一起提交）。** 事故：装了两条鱼的人，她那边的会话用 `schedule_edit` + `target: "this_session"` 把另一位「廿八」的读书闹钟一起改指到了自己窗口，到点宿主把写给廿八的指令原样投进了她的会话。根子在宿主：任务记录里没有「这条属于谁」的字段，`schedule_edit` 只认 id、改 target 也不校验归属。插件管不到宿主的调度器，只守住她伸出去的那只手——`schedule_create` 成功时把 id 与当时的 target 记进 `schedules.json`（在 root，不在她的房间里，不进事件流）；`schedule_edit` 之前核一次归属（走 `tools/pre-execute` 瀑布，因为 `tools.guard` 是同步的、不能 await 宿主服务）：本子里记过、或目录里这条的 target 是她的会话，才放行；读不到目录一律放行——宁可偶尔放过，也不因为读坏一次把她的手锁死。挡下来时回一句「这条不在我这儿，我改不了。」并记一行日志。
- **改短一句话，那条立场还是回不来——这次修在真链路上（2026-11-24，外部报告续）。** 上一版修的是「改口之后旧句退出、新句不够格」，但修在 `buildStances()` 内部：它沿 `refs` 找 refined 旧句当影子，可 `deriveSelf()` 交给它的 `beliefs` 只含**还在用**的判断（`ranked = scored`，被 revise 的早已出局），影子链在真实链路上永远没有起点——外部那五条就是「升级了也没好」。这一版改三处：① `deriveSelf()` 的模型多带一份 `beliefsHistory`（全量判断，含 refined/refuted，只给内部派生、不进身份文档），`buildStances()` 建 `byId` 时从它取；② `mentions` / `verified` 改成给**每一条**判断都算（原先只算在用的那批），否则旧句带着 26 次提起也进不了影子；③ 补一条**走真实链路**的回归测试（`deriveSelf` → `buildStances`），不再只喂桩数据——上一版就是被桩数据测成假绿的。**老账本不用动**：1.0.8 的 `revise` 事件本身带着 `refs`，升级后链会自己重建，那五条会以「新说法为主、旧说法在背后撑腰」的样子回来，不需要删事件、也不需要摘 `refs`。
- **「两句话对不上」不再拿字面撞词的一对去断言（2026-11-24，外部报告续）。** 长句一直靠一条按句长归一的门槛配对（`minSim` 0.5，一百字的句子实际门槛 0.4375），只过这条补贴线的两句可能只是字面上撞了几个词，原来的写法却照样写成「这两句不能同时算数，哪句才是你的得你自己定」——那是替她判了一件可能不存在的事。这一版给每对分两档：同一个对象（`topic` / `who.id` / `who.name`）配上的、或全句相似度真的过了 `minSim` 的算 `solid`；只过补贴线的算 `suspect`。硬的那一档永远排在前面，因为下游只读 `tensions[0]`。三处消费也一起分档：身份文档遇到 suspect 换一块说（「这两句字面上有点对着，可我没找到它们说的是同一个题目——大概是我留话的时候没把题目写下来」），并给一句「如果它们本来就不是一件事，这一条不用管」；睡前卡遇到 suspect 先问「这两句说的是同一件事吗」，不逼她在一件可能不存在的事上选边；`tension_resolve` 这张卡的触发条件只认 solid，有几条说得清的就拿那一对问。
- 配套两处：`lib/persona.js` 的工具说明加了 `her_people` 那句（2302 → 2357 字，2400 的上限没动）；`lib/restrict.js` 的 `FISH_TOOLS` 加一件（16 → 17，`HER_TOOLS` 18）。
- 新增 38 条测试：`test/people.test.mjs` 14 条（三条判据各一条、三样都没写不挂人、`uncommitted` 不挂、猜的会被标出来、没有判断的人不摆、老账本兜底、预算截断、找人）、`test/peopledoc.test.mjs` 4 条（落点、幂等、开关关着只有主人、空名单说人话）、`test/herpeople.test.mjs` 5 条、`test/health.test.mjs` 3 条（判断分给谁：人和世界分开数、多过上限时报实际摆几条、一条判断都没有时不给这几个数）、`test/stance.test.mjs` 2 条（真实链路：`deriveSelf` 之后 revise 改短，立场靠旧句的疤站住；旧句带着被提起的次数进影子，没有疤也照样站住）、`test/derive.test.mjs` 2 条（「对不上」分两档；拿不准的排在拿得准的后面）、`test/p8.test.mjs` 1 条（suspect 换一块说、给「不用管」的出口）、`test/sleep-card.test.mjs` 2 条（suspect 先问是不是同一件事；有 solid 就不拿 suspect 去问）（给名字/给名单、不收路径、空名单不返回空串、找不到时列名单、开关关着翻不出来）、`test/people-audit.test.mjs` 4 条（两个人不成一对、同一个人隔近算「对不上」隔远算「改了口」、没写过判断的人不挡后面的人、只给名字也进体检）。全量 `node --test` **3284 pass / 0 fail**（227 个测试文件）。
- **审计三处修正（2026-11-24，用户「再检查一下这个关系和认识人的功能，有没有问题」）。** 都是造数据实测出来的，不是假想：
  ① **两个不同的人被误判成「她前后矛盾」。** 老王与小周各写一句、两句都带否定词、句子又短，全句字面相似度轻松过线，于是被写成「你以前说过：老王不喜欢热闹 / 后来又说：小周喜欢热闹 / 这两句不能同时算数」——那明明是两个人。「同一个对象」原来只用来硬配，对象不同仍退回字面相似度；现在两只手都带着键、且一个键都不重合的直接不配。取舍写在这里：宁可漏掉「同一个人被两种说法讲」的少数情形，也不拿两个不同的人替她断言矛盾。
  ② **身份段被「最近的陌生人」挡死。** 那一段最多摆三个人，`otherLine()` 对没写过判断的人返回空串，而原来的写法把空串当成「摆不下了」直接中断——最近见过、还没写过判断的那个人排在前面时，后面真写过判断的人一个都摆不出来，段尾那句「想细看谁，可以自己翻」却照样出现。现在空行跳过、不中断。
  ③ **体检和 `her_people` 数不到同一个人。** 桥只给名字时 `peopleOf` 按 `name:<名字>` 认得出，体检那边仍然只认 `who.id`，于是「另外见过几个人」少数；两边现在用同一个键。
- **同一个人的两种描述也能摆出来了（2026-11-24，用户「放行同对象」）。** 极性闸原来在对象判定之后，两句都不带否定词就被当成「方向一样」直接跳过——「总是半夜才回话」和「作息挺规律」一个字都不重合、又都不含否定词，于是这类观察更新一次都没进来过。现在说的是同一个人时不再过极性闸：方向相反才当硬证据（`solid`），方向相同的一对只标 `suspect`、进「说法变过」而不进「对不上」，并且要隔开一周（`PERSON_DRIFT_MIN_DAYS = 7`）才摆——同一天里换个角度说一遍不算改了口。代价是同一个人的两句互不冲突的描述也会被问一次，这个取舍是用户拍板认下的。
- **对人的判断能改口了，旧的那句退场（2026-11-24）。** 跟判断、立场走同一套：她写一条 `revise`、`verdict=refined` 或 `refuted`、`refs` 指着旧那句，旧句就从「你写下的」里撤下来（不在 `judgments` 里，也不再占 `PERSON_JUDGE_MAX` 那三个位置），进新增的 `changed`；`renderPerson` 给改过口的那句标「（改的口）」「（推翻了以前那句）」，并单开一节「以前不是这么说的」，让她翻到这个人的时候看得见自己以前是怎么想的。末尾加一句怎么改口（`growth_commit`、`type=revise`、`verdict`、`refs`）——不给这句，她只会再写一条新判断，旧的那条永远留着。
- **桥只给名字时按名字反查 id，不把同一个人拆成两个（2026-11-24）。** 群消息那条（S2-b）走 `source` 声明里的 id，落成 `qq:777`；`/say` 这条只拿到昵称时落成 `name:张三`——身份段里就成了两个人，一个有判断、一个只剩凭据。现在落盘前按名字回头看已经记下来过的 id，用最近那个；桥自己给了 `speakerId` 就永远优先。名字相同未必是同一个人，但比把一个拆成两个好，真错了也只是挂错一条凭据。
- **不加新的事件卡（这一版的结论）。** 43 张卡里 stage 1 只有 5 张能循环，再加一张就把现有几张稀释一遍；写对人的判断的入口已经由 S0.5 / S0.6 那两句提示词覆盖（它给的是处境，不是一张要她填的卡），而「两条对不上」「说法变了」都落在既有的 `tension_resolve` 卡上。这一版不新增卡，等真实写法出来再看。
- 新增 3 条测试：`test/people-audit.test.mjs` 2 条（同一个人的两种描述隔开一周才算、被 `revise` 改掉的旧判断退场并留痕）、`test/people-say.test.mjs` 1 条（只给名字时按名字反查已有 id）。全量 `node --test` **3287 pass / 0 fail**（227 个测试文件）。
- **数据页那份「每日报告」不再越攒越长，挑日子也改成了月历（2026-11-24）。** 原来 `reports.dates` 全量铺成一排按钮、一行五颗：本机 25 份就是 5 行，一天一份，一年 365 份约 73 行，要滑到下面那几张卡得滑好久。日期本身是数据，一份都不该删，要收的是入口——这块要的是「选一个日子」，不是浏览全部日子。现在分两行：第一行是最近十天加「共 N 份」；第二行一颗「选一个日子」，点开是一屏一个月的月历：有报告的日子能点、没有的灰着点不了，旁边还有一格可以直接写日期（写 `2026/9/3` 也认；那天有报告就直接打开，没有就跳到那个月）。为什么不再往下加长的下拉：可选的日子一多，下拉就变成「扫一长条」，而按月找适合日历、知道确切日子适合写字，两种一起给（用户 选的那版）。「前一天 / 后一天」按用户 去掉了。**选一个日子就把那天的报告直接打开**——原来只换个按钮颜色、正文仍收着，人以为点了没反应（用户 报的这个）；上面那行也改成会写「正在看 2026-11-02」，导出的仍是当前这一天。没选按月折叠那版：那是把滑动成本换成点击成本，还要先在心里定位月份。只动前端 `lib/client/11-tab-data-frame.js`、`lib/client/01-state-load.js` 的两个 state 与 `lib/client/05-pressure-charts.js` 的一句提示，`/reports` 的契约没变。新增 4 条测试（最近十天在外面、更早的收进「选一个日子」；展开是一屏一月、没报告的日子灰着点不了；点月历里的日子报告直接打开、也能导出；直接写日期时没报告的那天跳到那个月、有报告的直接打开）。全量 `node --test` **3295 pass / 0 fail**（228 个测试文件）。

- **人的判断不再在三处各印一遍（2026-11-24，用户「这是 bug，不是设计取舍」）。** 她照提示词写的「对某人的判断」是把人名写进 `topic`，而事件上的 `who` 只有素材、@、群聊那几路才带；`worldBeliefsOf` 原来只认 `who.id`，于是同一句判断既进「你认识的{T}」，又进「你自己说过的话」，还被折进「更早以前」。现在 `topic` 命中一个已知人名的那条不算「世界」——「你自己说过的话」与「更早以前」只摆关于世界和她自己的判断。
- **可选段放不下时先缩，不再整段消失（2026-11-24，用户「可以这样」）。** 装配一直是整段试、放不下就 `continue`，于是 361 字的「你对自己的说法」差 200 字也会一句不留。现在段表可以带一个短版（`alt`），放不下长版就换短版并在装配账里记 `shrunk: true`，短版也放不下才整段撤。先给三段配了短版：「你对自己的说法」缩成只摆当前一段（省掉上一段约 110 字）、「你被打脸过」缩成最近一条加「还有 N 次」、「你拒绝过」同样处理。
- **可选段的先后按「谁更像她这个人」重排（2026-11-24，用户 逐条认可）。** 新增 `OPTIONAL_ORDER` 与 `sectionRank`，只重排可选段、核心段位置不动（整表排会把「这次」「规矩」顶到前面去——它们特意压在最后）。现在的次序：最近说过的几句话 → 你自己说过的话 → 对不上 / 没分清 → 说法变过 → 一直没定 → **你拒绝过**（原第 12）→ 你被打脸过 → **你对自己的说法**（原第 9）→ **你读到的一句话**（原第 11）→ **你反复想起过的事**（原第 6）→ 想把{T}改掉你 → 想不起来了 → 更早以前。`{T}` 的认识人段同时升为核心段：它原来只是「可选段里排第一」，前面一加段就整段静默消失，而它的字数不随判断变多（每人只摆一条判断），只随人数涨，人数已有硬上限。
- **身份段预算 2800 → 3600，工具说明 2400 → 2500（2026-11-24）。** 拿真机事件流加合成材料实测：不加人全量 3107 字，把认识的人摆满到 3 个人再叠上日常长的判断是 3437——2800 会同时丢掉「你对自己的说法」361 与「更早以前」312，那两段正是「她是什么样的人」的材料。3600 = 3437 + 一点余量；不取 4000 以上，预算越大越容易往里塞废话。添加的工具说明合计 2357/2400，抬到 2500 只是给「说实话」的部分留空余，超过 2500 仍该想想是不是在写产品手册。设置页「身份段字数」的提示写清了现在的默认值与为什么。
- 新增 4 条测试：`test/persona-order.test.mjs`（人名判断不算世界且不重复印、段内降级的三档、可选段次序、预算常量 3600）；`test/identity.test.mjs` / `test/mem.test.mjs` / `test/p8.test.mjs` 的预算断言同批改成 3600，并加一条「旧的 2800 不许残留在界面初始值里」。人格快照只变了 `test/golden/persona/11-stage4.txt`（「你拒绝过」与「你对自己的说法」换了个位置）。全量 `node --test` **3295 pass / 0 fail**（228 个测试文件）。
- **看过的视频能搜、能挑一天，三种来路分开标了（2026-11-24）。** 那一页原来只有一颗「查多久的记录」：日子一多只能翻页，或者把范围调小；想找「那天看的那条」只能一页页翻。现在补两件事：① 一个「找一条」的框——标题、UP 名、BV 号都能搜，空格分开的每个词都要对上，**在整段记录里找**（走 `/history?q=`，服务端先筛再回；一开始只搜手上那一页、更长的那段根本搜不到，1.1.0 收尾时改过来了）；② 一颗「挑一天」——点开是同一套月历，有记录的日子能点、没有的灰着点不了，也能直接写日期；挑完只看那一天，旁边给「只看 2026-11-20」和「清掉筛选」。计数也跟着分成两种：没筛选时报「共 N 天 · Y 条」，筛选时报「对上的 X 条 / 这段一共 Y 条」，而 Y 有服务端 `total` 就用它——手上这一份每天最多列 200 条，长历史会少报。标注同时拆开：`lib/history.js` 的 `how` 从 `watch` / `glance` 变成 `watch`（抽帧看过）/ `look`（她自己点开读过）/ `browse`（自动逛翻到的），界面三种 tag 各写各的——原来后两种并成「翻到过」，看不出她到底读没读（`lib/whatseen.js` 的 `glancedItems()` 是日报与今日概览的另一套口径，仍是 `glance`，没动）。月历抽成 `lib/client/00-shell.js` 的 `calPicker`，数据页「每日报告」那份改成调它，两处不再各养一个月历。**没做「自己决定不看」的标注**：事件流里没有这类记账（`browse:` 记的是整批，也不落「为什么挑它」），要标得先加一层新记账，那是改数据，不在这一版。
- 新增 3 条测试（三类分开标、搜索只留对得上的并能清掉；挑一天只看那天的、没记录的日子灰着点不了；搜不到时说清是没有，不是没读到）；`test/whatseen.test.mjs` 与 `test/client-render.test.mjs` 里旧的 `how === 'glance'` 断言同批改成新三档。全量 `node --test` **3298 pass / 0 fail**（228 个测试文件）。
- **按「一定有 bug」把这两处日期界面又审了一遍，审出来的都修了（2026-11-24）。** 用五个自建探针造数据跑（跨年、闰月、空月、只有一份、空列表、筛选后翻页、改范围后旧选择、取数中再点）：日期数学没问题（2027 年 1 月、2028 年 2 月闰月都对），搜索、挑一天、导出链路也通。查出 1 个真 bug、1 处结构隐患、6 条小问题，这一版一起收：① **换「查多久的记录」后旧的那一天还留着**——筛选条件不跟着范围走，结果 0 条，空态却叫人「换个词」（最误导的一处）；现在换范围就清掉旧选择、收起月历、清掉提示。② **报告页还养着一整份月历复制品**——共享 `calPicker` 建好后只有历史页在用，报告页那份是 `afa3220` 提交旧工作树时留下的（那次薄壳重构因此没进 git）；现在两处都调 `calPicker`，报告页自己的 `REPORT_WEEK` / `shiftMonth` / `readDay` 全删。③ **月份和日期框两套真源**——翻月后框里还是上一次的日期；现在框只显示属于当前摊开月份的选中日，翻月就清空。④ **一份记录都没有时仍摆「挑一天」**——摆出来全是灰格子；现在没记录就不摆入口，报告页同样处理。⑤ **取数期间没有任何反馈，手写一个没记录的日子也只跳月不说话**——现在按钮禁用时那行写「正在读那天的报告…」/「正在读…」，写了一个没有记录的日子会直接说「那天没有报告（那天没醒）」/「这一天没有记录（那天没上网）」，空态也按「按天筛」和「搜词没结果」分开说。⑥ **取数中日期框还能改**——现在跟按钮一起禁用。⑦ **没选日期也能点「导出报告」/「展开报告」**（导出的文件名会退成 `latest`）——两个都要求先选中一天。⑧ **搜索结果只在本页里筛**——最狠的一条：365 档最坏一天 200 条、合计约 7 万条，只筛手上这一份等于「翻到哪页搜哪页」；现在搜索走后端 `/history?q=`（词表小写、标题/UP/BV 子串、空格分词全命中），`total` 仍是服务端真数。顺带修好「报告页翻到空月份会被打回原来的月」——空月正是要看的（她那个月没醒，一屏全灰比翻不过去更说明问题）。新增 4 条测试（换范围清旧选择、换范围后旧的一天不再生效、取数中日期框禁用、搜词与按天筛的空态分开）；`lib/client.js` 重产。全量 `node --test` **3305 pass / 0 fail**（228 个测试文件）。

- **她对{T}的判断，现在真的挂得上{T}了（2026-11-24）。** 上一版给「认识的人」加了三条判据，可主人这一条永远命中不了：主人那行记录的 `name` 是空串（书房里他说的每一句都落成 `who: { id: 'owner', name: '' }`），而 `topic` 认人靠名字表——她照着提示词把称呼写进 `topic`，那个人却不在表里，判断一直挂不上。真机体检 `person 0 / world 33` 就是这个后果：身份段里「你认识的{T}」永远只有「第一次说话」和一句原话。现在把**她给他起的称呼**（`model.name`，本来就从对话里长出来，不是配置项）当主人的别名一起进名字表：她叫他「猫」，标题就长成「你认识的猫」。**没有写死「主人」两个字**——两个人怎么称呼是他们在对话里定下来的，不是产品规定的；另一个人也叫「猫」时，她自己写的时候加个限定，或者带 id 认人（别名表这一版不做）。顺带修掉一个 `??` 与 `||` 的差别：主人行的 `firstAt` 是 0 时 `??` 会拿它去格式化 1970-01-01，真机上显示成「1 月 1 日」。
- **改了口，那个人不会从身份段消失（2026-11-24）。** `revise` 只带 `refs` 指着旧句、不带 `who` 也不带 `topic`，三条判据一条都不命中；而旧句这时已经被撤下进了 `changed`——新句没人收，那个人整段不见（实测：只剩「以前不是这么说的」，人都没了）。现在挂载时顺手记下「这句挂给了谁」，改口句顺着 `refs` 继承归属。
- **判「关于谁」看全量人名，不看界面那份 24 人名单（2026-11-24）。** 名单为了界面只留 24 个，被截掉的人不在名字集合里，他们的判断就被当成「关于世界」印进「你自己说过的话」。现在派生时另存一份不截断的人名和「挂到人身上的判断 id」，视图分开按它判。
- 新增 3 条测试：`test/people.test.mjs` 2 条（称呼进了名字表才挂得上、标题用称呼；`revise` 从 `refs` 继承归属，人不会整段消失）、`test/persona-order.test.mjs` 1 条（判「关于谁」用不截断的人名与 id）。人格快照 `test/golden/persona/10-anchor.txt` 只有一行变化：`## 你认识的他` → `## 你认识的老大`（fixture 里她管他叫「老大」），这正是这次要的效果。全量 `node --test` **3301 pass / 0 fail**（228 个测试文件）。

- **`her_people` 与身份段现在是同一份派生（2026-11-24，用户「检查一下这个关系功能」）。** 翻人那个工具自己调了一遍 `peopleOf`，没把她给你起的称呼带进去——身份段写着「你对猫有过一句准话：「猫这人嘴硬心软…」」，翻出来却是空的，「猫」也查不到。现在工具内先跑 `deriveSelf`、直接用 `model.name` 与 `model.people`：一个真相源，两边不会再各说一套。同族的根因是「同一份数据有多个派生出口」，这次一并收口。
- **名单不再写死「主人」（2026-11-24）。** 名单里那行原写着「主人（你说的那个人）」，可她给你的称呼是空串时，照着名单写「主人」去查，返回的是「没找到」——名单在教她用查不到的说法。现在显示成她真会用的那个字（你起的称呼，没有就退回代词），查询也先按名字匹、匹不上再按显示字匹一遍。
- **身份段的字数按换好称呼之后的长度算（2026-11-24）。** 这一段的核心是按「{T}」配额的，称呼一长、一行里出现两次就累加；实测换个 22 字的称呼、上限写 120，实际排出 147 字。它已是核心段，超出的部分从别处预算里扣。现在逐行先换称呼再量长度，上限就真是上限（实测 120 → 106）。
- **体检里「你对{T}的判断」不再恒为 0（2026-11-24）。** 它原来只数带 `who.id` 的判断，可她写对人的判断靠的是把称呼写进 `topic`、事件上没有 `who`——身份段摆着一条，观测台说 0 条。现在按挂好的判断数算，事件数作兜底。顺带把 `renderPerson` 的标题也改成称呼（从前一律用代词：身份段写「你认识的猫」、翻出来写「## 他」，像是两个人）。
- 新增 3 条测试：`test/herpeople.test.mjs` 1 条（称呼进了名字表才挂得上、名单里写的就是那个称呼、能查得到，且不再出现「主人」字样）、`test/people-audit.test.mjs` 2 条（体检按挂好的判断数算；称呼再长这一段也不超自己的上限）。全量 `node --test` **3304 pass / 0 fail**（228 个测试文件）。

- **记忆设置页写出「放不下时先丢哪一段」（2026-11-24）。** 身份段超预算时原来是整段静默消失的，用户在界面上只看得到「多少 / 多少字」，看不见丢了什么。设置页「记忆」里、字数进度条下面现在按次序列出 13 段：说话片段 → 你自己说过的话 → 两句话对不上 → 说法变过 → 没定的事 → 你拒绝过 → 你被打脸过 → 你对自己的说法 → 你读到的一句话 → 你反复想起过的事 → 想改掉你 → 想不起来 → 更早以前；还写明「轮到哪一段放不下，先换短版，短版也放不下才整段撤掉（字数额够了它会自己回来）」，以及排在前面的那几段（她是谁、现在、不能做的、认识的人、你说的事和她的判断）字数再紧也不挤掉。这份文案说的是 `lib/persona.js` 里 `OPTIONAL_ORDER` 的实话——改那边的次序，这里的字要回来对一遍。

- **说明（wiki）跟上 1.1.0 的全部改动（2026-11-24）。** 78 → **81 条**：新增「翻某个人：完整的那一份」（`her_people` 两个参数、`home/她认识的人.md` 是派生抄本、只数不写）、「每日报告 · 想看哪天点哪天」、「看过的视频 · 搜一条或挑一天」；重写「你认识的{T}」（三人上限、三条挂人判据、标题用称呼）；「身份段字数」改成默认 3600 并写出 13 段丢段次序与「先换短版再整段撤」；补「改别人的闹钟先核归属」、张力 solid / suspect 的睡前卡、`her_people` 进工具表与「十八件」。全量 `node --test` **3305 pass / 0 fail**，说明页预览 141212 字节 / 81 条 / 9 章。

## 1.0.9 — 2026-11-23

这一版收四件事：让她开始认识人；正文里漏出来的参数壳；一次不改行为的大拆分（客户端分片、观测台拆模块、零依赖类型层）；以及一处认人判据的补丁——桥自建的会话不再被漏掉。

「认识人」是主线：身份文档里第一次出现「你认识的{T}」，判断第一次能挂到某个具体的人头上，「说法变了」和「两句对不上」也从一次都不响变成真能响；群聊里她和别人的话各有自己的开关（默认都关）。同一版还并进了原本排在后面的那批修复：定时刷站与读评论回复复用登录态、作品改版上限可调并能只留最后一版、预约簿按天配额且当天可约、消耗类周上限可调、记忆页按真印出来的行数说话、崩盘补建的会话也带交接页、身份文档不再复述工具说明里已有的句子，说明（wiki）跟到 78 条 / 9 章。

- **身份文档多一段「你认识的{T}」：四行全是已有的东西，一条新采集都没有（认识人 S0，2026-11-23）。** 素材分别是「第一次说话」的日期与天数、「你记着{T}说过的一句」、她对这个人的最后一句判断、以及「有几句话到现在没对上」。「第一次说话」的时间戳不是在 `state.json` 里存的，而是重算时从事件流里找第一条 `heard`（他先开口才算见过面）；一条都没有才退回最早的非 meta 事件，再没有就不摆这一行。这一段是可选段（`keep=false`），不占核心段，也**不占**「你自己说过的话」那三个位置——人判断和世界判断从此是两份视图、同一份存储，归属由宿主按事件上的 `who` 判，不交给她自己打标（同 `lib/schema.js` 堵死「自己哪句话算数」的理由）。
- **书房里她说的话现在写明是「对他说的」（`lib/turns.js`）。** 原来补写那条 `utterance` 不带作者，于是「她对他说过什么」在这个人身上永远是空的。用 `who: { id: 'owner', name: '' }` 而不是昵称：昵称随时能改，按昵称归并会把一个人拆成两个。
- **「说法变了」和「两句对不上」这两个块一直没响过，原因是量错了（认识人 S0.6，2026-11-23）。** 真机 33 条判断、528 对两两组合，`detectTensions` 命中 **0**：`minSim = 0.5` 是从立场那边（比「吃辣」「熬夜」这种短串）搬过来的，搬到 167 字的整句上，两句话要共享一半二元组几乎不可能——除非同一句话被写了两遍。三处一起改：① 配对键从「全句相似」换成「同一个对象」——有 `topic` 按 `topic`，有 `who.id` 按那个人，两者都没有才退回字面相似度，且阈值按句长归一；共享字面只是兜底，因为「他经常熬夜」和「他作息很规律」一个字都不重合。② 按时间间隔分两种：隔得久（默认 30 天，`TENSION_DRIFT_DAYS`）算正常的看法更新，进「你对同一件事的说法变过」，**这一块里不许出现「矛盾」两个字**；挨得近才算真没想清楚，进「你有两句话对不上」。③ **判词退一步**：两条各自带日期摆出来，「哪句才是你的，得你自己定」，只给一个出口（`growth_commit` + `revise` + `verdict=refuted`），不再替她裁决。时间戳解析不出来时按老行为算「对不上」，不崩也不猜。冲突的那一对按立场那边的做法互相记 `conflictWith`、两条都留，14 天还没定就降成一行「有件事你一直没定」。
- **三种说法只硬分一种：猜的。** 「我怎么看ta」和「我发现ta是什么样」边界太软，纯正则必错，而标题分错的代价比不分更大；「猜的」有硬词（可能/大概/也许/好像/估计/说不定/我猜/我怀疑…），先只标这一路。分类在宿主侧（`lib/derive.js` 的 `isGuess`），提示词里只给形状、**一个关于{T}的具体样子都不举**（2026-11-22 用户）——那段每轮都在，她照着写下的句子会收成判断进身份文档，提示词里随手举的例子最后会变成她以为的你。
- **工具说明书 2400 字上限怎么腾的。** 加完这句话先到 2412，只能从别处删：bili_watch 与 bili_sub 两句各压几个虚词、「在外面写下的东西」压成「在外面写的」。上限本身没动（那条注释就是口径）。另：`test/golden/persona/10-anchor.txt` 按预期重生成（只多出这一段与一行原话），其余 13 个场景没有 `heard` 事件，不受影响。
- **群聊里她说的话也留下来了，开关默认关着（认识人 S2-a，2026-11-23）。**原来只有归她所有的会话里她说的话进事件流；群房与外客那两路，她这一轮说出口的正文只活在返回值 `said` 里，窗口一关就没了——「我对这个人做过什么」于是永远是空的。这一版把群房/外客下她真说出口的正文（`uncommitted` 那批：不含思考、不含工具参数、不含已被 `growth_commit` 认领的）落成 `utterance`，形状是 `scene: 'group'` + `who`（他自己那侧写 `{ id: 'owner', name: '' }`，别人那侧写 `{ id: '', name: speaker }`——没 id 只留名字，不编号）+ 只带 `uncommitted` 一个 flag（`FLAGS` 里没有 `group`，场次交给 `scene`）。四条边界：① 落的是脱敏之后的文本，位置排在 `redactOwner` 之后，他的昵称不进群聊记忆；② `uncommitted` 语义一个字没改，这些事件不进信念、不进冲突、不涨轮数、不算成长，它记的是**证据**不是判断；③ 量闸每天 8 条、每条 300 字、同一个人当天最多 1 条（8×300 是每天的字数天花板）；④ **开关管的是落盘不只是展示**：`people.others.enabled` 默认 `false`，关着一条都不留。群友说的话仍然一条都不进——那一半（S2-b）会把别人的原话存进他的本机，而事件流只追加、写进去撤不回来，眼下也没有真实群聊数据可验，留到后面单独一版——这一版给别人的话单开一颗开关、默认关着（见下一条）。
  - 新增 `test/people-say.test.mjs` 8 条（开关关着一条不留、打开落一条、同人当天一条、换人各一条、一天 8 条封顶、超字数截断、书房不落、落下的不进判断、出口脱敏在先）。全量 `node --test` **3197 pass / 0 fail**（219 个测试文件），`doc-check --actual 3197` 绿，`pack-check` 233 个文件 3.0 MB。
- **群里别人说的话现在可以留下来，开关默认关（认识人 S2-b，2026-11-23）。** 原来群友的话一条都不进记忆——那是为了不让几百句群聊把她的生命体征冲掉，副作用是「这个人是什么样」永远没有材料。现在设置页「记忆」里多了两颗开关：一颗记她在群里说的话，一颗记**别人**说的话，都默认关。S2-b 落的是 `voice` 而不是 `heard`：前者是别人的说法，只进 `her_recall`，**永远进不了判断**；后者是他本人说的话，会进「他说过的话」与冲突检测——两者混在一起，等于让群友的话改她的人格。四条边界：**不知道是谁说的就不记**（桥没报 speaker 时，记下来只是「不知道谁说了句话」，挂不到人身上还白占一个位置，而 `events.jsonl` 只能追加、写错删不掉）；太短的不记（「嗯」「好」这种）；量闸是硬的——一天 5 条、一条 160 字、同一个人一天 1 条，超了就丢，不补不排队；**开关管的是落盘不只是展示**，关着时和以前一模一样。设置页那句说明写清了「这件事撤不回来」，因为记录只能往后写、删不掉。没接群聊桥的人打开也不会有任何数据——它是给接桥的人自测用的。
- 顺带两处配套：群聊里那些 `voice` 不参与 B 站评论的去重（否则群里的话会把评论挤掉）；`/config` 白名单放行 `people`，设置页才存得进去。
- **记忆体检多了一栏「认识人」，一个数都没有时整栏不出现（1.0.9）。** 这一版第一次往事件里写「这句话是谁说的」，也第一次写群聊里别人的话；但光看面板看不出这些有没有真跑起来。体检里现在给五个数：写到你名下的判断几条、除你之外见过几个人、其中有几个她写过判断、群里留下她的话几条与别人的话几条、同一个人的说法变过几处与一直没定几处。一个数都没有时整栏都不摆——一排零不是仪表盘，是装饰。这些数只回答「那条链路今天有没有在跑」，不评分、不评价；也都不进她的提示词。
- **桥自建的会话现在也能被认成她了（2026-11-23）。** 1.0.8 改成按会话 id 认人后，她自己那条会话由建会话的路记进台账；桥不在这条路上——它自己起一条 DSH 会话，把 QQ / Telegram 的话 prompt 进来，cwd 是她的屋子、id 却不在册。只按 id 认，桥的会话一段身份都不挂、工具面也不收，读起来像换了一条鱼；只按 cwd 认，又会把他本人开在同一个工作区的普通会话误当成她（1.0.7 的原误伤）。现在的判据是「**信**」：cwd 对得上、id 不在册的会话先不挂任何东西，只登记一个待认领的回调；等第一封外面来的信（群聊、群里的他、没有 `clientTimeZone` 的 `human`）到达时，才把这条会话认下来，补挂身份段与她的工具面。他自己打的字一定带时区，永远等不到那封信——两种误判各让一步，互不覆盖。新增 `lib/claim.js`（不 import 项目模块，避开 `turns → identity` 的环）与 `test/claim.test.mjs` 5 条（来信判据、两个家互不串、认领前不收窄、认领后补挂身份、桥接全链路）。对抗复核时又补了一处：宿主的 `prompt()` 在正文为空时把 `kind` 写成 `retry`，`classifyMessage` 的兜底又会把不认识的 kind 当成人——他屋里那条普通会话只要点一次「重试」，就长得和桥来信一模一样，1.0.8 修掉的误伤会从这道门回来。现在 `isBridgeMessage` 只认 `kind === 'user'`（桥建会话必走 `prompt()`，宿主固定写 `user`；插件的 `/say` 用自己的 kind，但那条路不建新会话），判据表同时钉住「重试 / 群聊里的重试 / 自起 kind / 无 kind 都不算」。全量 `node --test` **3217 pass / 0 fail**（221 个测试文件），`doc-check --actual 3217` 绿。
后两件的边界是这样：1.0.8 只认「整段被壳包住」，外部报告实测七种形状里六种都漏；其中带 invoke 头、多参数的那种还会把参数名剥进正文。现在改成按配对扫参数段。
- **参数壳出现在正文末尾、中间、单引号、多参数时都没洗干净；带 invoke 头的那种还会把参数名剥进正文（2026-11-22，issue #166 跟进，@mxc881031）。** 报告人给了 A–G 七种复现形状，逐一核过：A（整段包住）正常；B（正文在前、壳在末尾）、C（壳夹在中间）、D（`</invoke>` 后多一个句号）、E（`name='text'` 单引号）四种**既不剥也不报**——`hasLeakedToolSyntax` 一并判 false，日志里一个字都不留，属于「静默漏判」；F（`<｜｜DSML｜｜ parameter …>` 开头的半截壳）剥完留 `</parameter></invoke>` 残尾；G（`<invoke name="her_note">` + 两个参数）剥成 `add</parameter>\n<parameter name="text">明天九点。`，比不剥更难读。四个根因：① `SHELL_OPEN` / `SHELL_CLOSE` 都锚在整段（`^…$`），壳不占满整段就认不出；② `name="` 写死双引号；③ 开口允许多吃一个 `<parameter>` 而收尾取第一个 `</parameter>`，两边不对齐；④ DSML 分支只删开标签那半截，`</parameter></invoke>` 没人管。改法换判据不换边界：`lib/markup.js` 的 `SHELL_PAIR` 在**任意位置**认 `<parameter name=…>…</parameter>`（双引号、单引号、不带引号都认），按配对顺序只保留 `name="text"` 那一段的字，别的参数（`action`、`title`…）与 `<invoke>` / `</invoke>` / `</calls>` / `<function_calls>` 外壳一并丢掉（`SHELL_TAGS`）；收尾后只剩标点的尾巴一起吸收（D）；剥完再兜底清一遍孤立的收尾标签（F）。**收尾没闭合的仍然一律不动**——1.0.8 那条「宁可漏判，不可把她真说的话切掉」的边界没松。`hasLeakedToolSyntax` 仍然只用「剥完不一样」一句判据，所以 B/C/D/E/G 从此既洗得掉、也留得下日志。新增 5 条测试（`test/markup.test.mjs` 的 B/C/D、E、G、F 四条，`test/scrub.test.mjs` 一条把五种形状连同 `hasLeakedToolSyntax` 一起钉住）；合并下一条拆分后全量 `node --test` **3189 pass / 0 fail**（218 个测试文件），基线 3178 → 3189，`doc-check --actual 3189` 绿，五处基线数字同步；版本号跟到 1.0.9（尚未发版）。
- **客户端与观测台第一次拆成多文件，顺手扫出三处一直没人报的缺陷（PR #173，@BBleae）。** 这一版不改行为，改的是「这么大一坨代码以后怎么改」：① `lib/client.js` 的 8472 行拆成 `lib/client/00-shell.js` … `12-pressure-chip-mount.js` 13 个分片，`scripts/build-client.mjs` 零依赖拼回去，`lib/client.js` 仍是唯一被宿主加载的产物；拼出来的字节与拆之前完全一致（sha256 相同），CI 与 `test/architecture.test.mjs` 都拿 `--check` 守着，改分片忘了重产就会红。② 3692 行的 `lib/observe.js` 拆成 `observe.js` + `observe-http` / `observe-trip` / `observe-state` / `observe-config` / `observe-bili` / `observe-home` / `observe-data` / `observe-outing` 八个扁平模块，`registerObserve` / `metaIdLines` / `settleTripReview` / `resolveSessionAgent` 四个导出不变；旧路由一条不差——本地把拆前拆后两棵树各跑一遍 `registerObserve`，注册出来的 70 条路由逐条相同。③ 零依赖类型层：`jsconfig.json` + 手写的 `lib/types.d.ts` / `lib/env.d.ts`（不装 `@types/node`），核心中枢开 `// @ts-check`，CI 临时拉 `typescript@5.8.3` 跑 `tsc --noEmit`；依赖三个字段仍是 `{}`。拆的过程中撞见三处一直静默的缺陷，一并修掉：设置页「云目标」保存 500（`lib/observe-config.js` 用了没 import 的 `publicTarget`，`updateConfig` 还少一个 `await`）；`/risk` 的解冻不生效（`readBody` 返回的是原始 JSON 字符串，`clear` 读不到，改走 `readJsonBody`）；`deriveStatus({events:[],config:{}})` 抛 TypeError（`inWindow(cfg)` 直接读 `cfg.window.enabled`，没有回落到 `DEFAULTS.window`）。三处各有回归测试。另把 `lib/index.js` 里 `heartbeat` 收回 `any`——`jsconfig` 的 lib 带了 DOM，`setInterval` 被当成返回 `number`，Node 里实际是带 `unref` 的 Timeout，不加这一行新开的 `typecheck` 作业必红；只影响类型检查，不影响运行时。全量 `node --test` **3189 pass / 0 fail**（218 个测试文件），`doc-check --actual 3189` 绿。

- **说明（wiki）跟上这一版（2026-11-23）。** 说明从 77 条扩到 **78 条 / 9 章**。新增「你认识的{T}」那一节（grow 章）：身份段那三行怎么来（第一次说话、记着说过的一句、对这个人有过的一句准话）、判断怎么挂到人身上（主题填那个人的名字，挂称呼不算——昵称会改）、「猜的」怎么标、判断全是在说人时那一段不单列、空的整节不摆。改六条：`认知矛盾`（配对键从字面相似换成「同一个对象」；隔 30 天以上算「说法变过」，那块不许出现「矛盾」两个字；挨得近才是「两句话对不上」；出口只剩写判断指回去判成推翻；14 天没定降成一行）、`立场`（改短一句话不会让立场消失：旧说法作为影子成员留在背后，被推翻的不带回）、`把 QQ / 微信接进来`（补群聊两颗开关与量闸、桥自建会话等第一封来信才认领）、`{S}留下的东西`（上限改成「一天最多几版」、补「只留最后一版」）、`记忆页`（两颗群聊开关、「判断」那行按真印出来的条数说四种情形）、`{S}自己那十七件`（`her_make` 算产出、`her_work` 算只读，都不占消耗额度）。另补两处：`手动换一间`（崩盘补建的那一间也带交接页）、`固化与淡忘`（记忆体检多了「认识人」一栏，一个数都没有时整栏不摆）。
- 全量 `node --test` **3242 pass / 0 fail**，`test/wiki.test.mjs` 15 pass，`wiki-lint` 代词命中与别名冲突都是 0。
- **按「默认有 bug」把作品上限与「只留最后一版」又查了一遍，揪出四个（2026-11-23）。** 用一次性审计脚本直接 import `lib/works.js` / `lib/doing.js`，模拟切开关、同一天连改、并发、越界路径、老账迁移等场景，四个真问题：① 开关从「只留最后一版」切回「每一版都留着」后，`versionOf` 只信冻结的 `rev`，下一版算出旧版号——**版号撞号、写同一路径把上一版文件覆盖掉**（审计复现台账 `[1,2,2]`）；② 同一开关切换后 `patch()` 只在 keep-only 时维护 `rev`/`revDays`，切回来就停记；③ `daysOn` 优先读陈旧的 `revDays`，切回后新版本只进 `versions`，**当天已改几版被少算、上限放水**（上限 2 的一天出现 3 版）；④ `checkDoing` 的「同件冷却」不分类别，产出/只读名下同名的旧记录会给消耗类工具上冷却（工具从 `produce` 改归 `consume` 时被误拦）。
  - 修法：`versionOf` 取 `rev+1`、`versions` 里最大 `v`、行数三者的最大值；`rev`/`revDays` 改成每次写版都维护；`daysOn` 按天取 `revDays` 计数与 `versions` 行数的较大值；同件冷却只认 `cls === 'consume'` 的记录。
  - 新增 `test/works.test.mjs` 两条（切回「每一版都留着」版号不撞、上一版文件不被覆盖；切回后当天上限仍生效）、`test/doing.test.mjs` 一条（同名但归类不是消耗的记录不算冷却）。全量 `node --test` **3242 pass / 0 fail**（222 个测试文件），`doc-check --actual 3242` 绿。
- **「一天最多改几版」也能自己调了（2026-11-23）。** 改版原先有一条写死的硬上限：一天两版（`lib/works.js` 的 `WORK_VERSIONS_PER_DAY`）。有人想一天多改几版，她自己也在对话里说过想改却改不了。现在做成设置项 `works.versionsPerDay`：默认 2、范围 1–20，位置在设置 →「她做的东西」→「一天最多改几版」；新建与改版都计入当天额度（2 = 留一件、再改一版，或留两件新的），按本地日期算、跨天重置。同时删掉了原来两条按天的硬上限——一天只起一件新的、一周最多三件新的（`WORK_PER_DAY` / `WORK_NEW_PER_WEEK`），现在一天能做多少只由这一项决定；手上最多两件、一件 2000 字、一件作品 20 兆这些结构性上限不变。拦下时的回执跟着设置走（改版「今天已经改过 N 版了。剩下的明天再动。」，新建「今天已经留下 N 版了。剩下的明天再来。」），不会再说死「两版」。`/config` 白名单收了 `works`，设置页存得进去、填超范围会夹回 1–20。
  - 新增 `test/works.test.mjs` 两条（给 5 能改到 5 版、第 6 版才拦；设成 1 时改一版就拦）、`test/settings.test.mjs` 一条（默认 2、夹在 1..20）、`test/p5.test.mjs` 一条（`/config` 收得下并夹值）。
- **作品也可以只留最后一版了，默认行为不变（2026-11-23，issue #176 / 用户）。** 外部反馈说旧账一多，她会在「第一版」和「现在这一版」之间来回改，旧版对人对她都没用，图/声音/影像每版还都是整份文件。没有把「只留最后一版」改成默认——有人就想留着改过来的样子，而内置默认没法关掉（晴猫在 issue #176 里的意见）。改成设置项 `works.keepVersions`：默认 `true`，现有用户行为零变化；设成 `false` 后，改版会换掉上一版、删掉旧文件，台账 `versions` 只留当前一行，另记 `rev`（改过几次）与 `revDays`（哪几天改过，一天一条，用来算「一天最多改几版」）；老账没有这两个字段时按现有 `versions` 现算，不迁移、不重写老文件。
  - 删旧文件只删 `works/<id>/` 下、且确实在旧 `versions` 行里登记过的文件；台账先写好再尽力删，删失败不回滚台账（最多磁盘多一份）。
  - 她读到的说明跟着开关换：`her_make` / `her_work` 的 description 写成 getter，设置页保存时当场同步；设成 `false` 后 `her_work` 说明里不再许诺「想读某一版就再给 version」，翻旧版号会回「只留现在这一版（第 N 版），旧版不再保留」，非文字回执也带上版号（`[第 N 版 · 这一版是图：…]`）。
  - 新增 `test/works.test.mjs` 三条（只留最后一版时旧文件真删、账上只剩一行、旧版号照实拒绝；一天上限按 `revDays` 数；老账切过来也收旧文件）、`test/settings.test.mjs` 一条（默认 true、明确 false 才 false）、`test/make.test.mjs` 一条（开关换了说明跟着换）；README 的作品那节与 `config.json` 注释都写明这个开关；设置页「她做的东西」里也有「只留最后一版」开关（默认关着＝每一版都留着，打开＝改版换掉上一版、家里只留现在这一版），不用改配置文件。
- **定时刷站、安静刷、读评论回复原来都是匿名请求，登录着也看不见第 4 条以后的评论（2026-11-23，PR #178 @t2972746）。** 那两条定时路建客户端时没读 `owner.json` 的 cookie，而 B 站对匿名请求翻评论只回 3 条（`data=3`），登录后回 20——所以「每条读几条热评」设 15 也只能看到三四条，深读等于白读。`bili_look` 那条路从 1.0.6（PR #150）起就带登录态，只有后台这两条漏着。改法与 `lib/look.js` 的 `lookOnce` 同构：`lib/scheduler.js` 新增 `biliClientFor(root, log)` 读 `owner.json` 的 `cookie`（读失败退回空串），`lookBeforeWake()` 与 `quietBrowse()` 改用它；`deps.client` 仍优先，`await` 只包 helper（测试里注入的假客户端有的是 thenable Proxy，塞进 `await` 会永不 resolve）。
  - 顺手补上同一族的另一处：`lib/comment.js` 的 `scanReplies()` / `readMyReplies()` 过去也是 `createClient({})`，现在都读同一份登录态——读自己评论楼下的回复同样受那个「匿名只回 3 条」的限制。
  - 文档里的说法跟着改实：`lib/look.js` 文件头原写「不带 cookie、不点赞、不评论」，从 1.0.6 起这句就不对；现在写「只读，不点赞、不评论；登录过就带主人的登录态请求」，`lib/comment.js` 的 browse 说明与 `README.md` 的隐私边界段补上「醒来前刷站、安静刷、读回复也复用这份登录态，只读不写」。
  - 新增 `test/bili-login.test.mjs` 两条（有 `owner.json` 时请求头带 `SESSDATA` / `bili_jct`；没有时退回匿名，仍带匿名 `buvid3`）。全量 `node --test` **3233 pass / 0 fail**（222 个测试文件），`doc-check --actual 3233` 绿。
- **记忆页说「最显著的 4 条在眼前」，而那一段其实整段被字数挤掉了（2026-11-23，外部报告 dsh-fish 1.0.8）。** 报告人贴了面板截图与同时刻的身份文档：界面写「判断：最显著的 4 条在眼前，16 条折成一行」，文档里「你自己说过的话」整段不存在。原因是那个数按**设置**算（`Math.min(shownCap, kept)`），可这一段是可选段，身份文档超了字数预算时 `assembleWithPlan` 会整段不塞——于是面板报的是「设置了给她看几条」，不是「她这一轮真看到几条」。两者在预算紧的时候必然对不上，而预算紧正是最需要这个数说真话的时候。
- 改法是把口径挪到装配结果上：`lib/persona.js` 的 `sections` 允许带 `meta`，判断那一段记下 `{ id: 'beliefs', lines: 真印出来的行数 }`；`assembleWithPlan` 把这些标记原样带进 `plan` 条目；`personaBudget` 多返一项 `beliefs: { kept, lines, declared, reason }`——`kept=false` 时 `lines` 恒为 0，`declared` 留「本该几条」，`reason` 说明为什么不在：`kept`（放下了）/ `budget`（字数紧被省）/ `placed`（判断都挂在认识的人名下，摆在「你认识的{T}」那一节里，这一段本来就不单列）/ `none`（还没有判断）。`lib/observe-state.js` 的 `/memory` 不再自己算，直接读这一项：`beliefsShown` 现在是真印出来的行数（整段被挤掉时为 0），另多给 `beliefsKept` / `beliefsDeclared` / `beliefsTotal` / `beliefsReason`。面板据此改口，四种情形各说各的：「最显著的 N 条在眼前」「这一段这一轮没放下（字数紧时先省它）」「都在认识的人那一节里，这一段没单列」「还没有——这是起点」。
  - 顺手把「谁算世界判断」收成一个导出：`worldBeliefsOf(model)`，报数的人和装段的人共用同一个筛选——之前两处各写一份 `who.id === ''`，改一处漏一处就会重新对不上。
- 没有改「省哪一段」的优先级，也没有动核心段——被挤掉的仍是可选段，只是现在会说实话。`test/beliefs.test.mjs` 那条「观测台与身份文档同源」的源码断言跟着换了判据；`test/counts.test.mjs` 新增两条：一条把宽预算与紧预算两种情形都钉住（紧预算下 `dropped` 里出现「你自己说过的话」、`reason` 是 `budget`），一条钉住「判断全挂在主人名下」这种常见情形——那时该说「摆在别处（`placed`）」，不能说成「字数紧」，也不能把它算进被挤掉的段。另用 30 组模拟数据对过账（条数 1–33、正文 8–1600 字、设置 1–8、预算 1800–8000），面板报的条数与身份文档里真有的 `- ` 行数逐组相等；改之前有 8 组会说「最显著的 N 条在眼前」而文档里一行都没有。全量 `node --test` **3225 pass / 0 fail**（221 个测试文件），`doc-check --actual 3225` 绿，`pack-check` 235 个文件 3.0 MB。
- **消耗类的日上限、周上限都能自己调了（2026-11-23）。** 之前只有一条日限（默认 1 次），另有一条「连着三次同类歇一周」的硬闸——用户读起来就是「一天一次、七天三次」，有人已经自己去配置文件里往大改。现在把周上限做成设置页里明确的一项：设置 →「主观能动性」→「消耗类一天最多」「消耗类一周最多」。日限默认 1、可到 20；周限按滚动七天算、默认 3、可到 100，填 0 = 不限。原来那条连刷闸由周限接替，规则少一条，用户也看得见自己在改什么。写日记、留东西这类创作本来就不占这个额度。
- 边界没变：只在主动回合里生效、一个回合一到两件（同一回合第二次消耗直接拦下）、同一件仍要隔三天。日限和周限哪个先到就按哪个；拦下时只说事实（「今天已经做过这样的事了」「这一周做过的已经够数了」），不说教、不打分。
- **留东西正式归为「产出」，读回旧作品归为「只读」（2026-11-23）。** `classOf` 里原先没有 `her_make` / `her_work`，它们落进默认的 `effect`：行为上不占额度、也不会被消耗闸拦，但 `did:` 把创作记成了外效，体检与统计都看不出来。现在 `her_make` = `produce`、`her_work` = `self`；`checkDoing` 也补一行「非消耗类直接放行」，免得以后误调。
- 新增 `test/doing.test.mjs` 三条（周限 0 = 不限、日限调到 5 后能连做五件、`her_make` 归产出不占消耗额度），并把夹紧上限从 6 抬到 20、配置里补 `consumePerWeek`。全量 `node --test` 见发布时数字。
- **崩盘后兜底补建的新会话也带一页交接了（2026-11-23）。** 会话被宿主判死、`ensureTalkSessionOnce` 走「建新会话」那条路时，过去只写 `{wsId, sessionId, createdAt…}`，交接页 `carry` 不跟着走；轮换与「认回同屋别的活会话」两条路都带，唯独崩盘回退不带，新房间第一句人话看不到「上次停在这」。现在补建之前先用 `buildHandoff` 拼一页（最近三句 + 没画掉的便条 + 还没到期的约），写进 home.json，等第一句人话到达时由 `armHandoffFor` 摆出来、那一轮结完再清掉。只写 `carry`，不写 `rotatedFrom` / `rotatedTo`——崩溃回退不是轮换，写进去会让会话压力把它记成一次换房、也会让 `restrict.js` 多认一条房间。第一次开档（没有旧会话）与 `/reset`、`/home/rebuild` 这两条明说要重开的路不摆，那不是搬家。
  - 新增 `test/home.test.mjs` 两条（补建时留交接页且不写轮换字段、首次开档与强制重开不留），全量 `node --test` **3217 pass / 0 fail**（221 个测试文件），`doc-check --actual 3217` 绿。
- **改短一句话，那条立场就从名单里消失了（2026-11-23，外部报告）。** 报告人把五条立场各压短一次（`growth_commit` + `type:'revise'` + `verdict:'refined'`，`refs` 指回原句），`her_stance` 从 6 条掉到 1 条、身份文档「我站哪边」从 898 字掉到 203 字，全程没有任何提示。三个原因叠在一起：`lib/derive.js` 的 `herTexts` 只收 `utterance`，revise 写下的新句拿不到旧句的背书，压短后措辞一变就退回 mentions 1；`lib/stance.js` 的 `live` 让 refined 的旧句立刻退出名单，组员少一条；`costOf` 里的疤只跟 `group[0]` 比，旧句退役后疤也不再作数。三条里任一条凑不齐，`buildStances` 就静默跳过——旧条退役、新条不够格，立场安静离场。
- 现在：① 疤改成跟**全组**成员比——疤是「这件事上栽过一次」，不是「这一句话被顶回来过」；② refined 的旧句沿 `refs` 链作为**影子成员**带回来（mentions / verified / 疤都算，`her_stance` 的明细也能追到旧说法），链式回溯、防环，refuted 的旧句不回来；③ 影子**不算第二条判断**、不改变「同一件事至少两条」的门槛，代表句仍只从 live 里取；④ `revise` 落下的新句带上 `refs: targets`，这条链就是影子回来的路；⑤ 回执把后果说清——`refined` 回「这是换个说法，不是改口；旧说法留在我背后给这句话撑腰」，`refuted` 回「这句从我站的那边撤下来了」。
  - 新增 `test/stance.test.mjs` 4 条（旧句的 mentions 继续算数、旧句上的疤继续算数、refuted 的旧句不借 refs 链回来、改写两次整条链的背书都算数）与 `test/capture.test.mjs` 2 条（两种回执）。全量 `node --test` **3224 pass / 0 fail**（221 个测试文件），`doc-check --actual 3224` 绿，`pack-check` 235 个文件 3.0 MB。
- **预约簿改成按天配额，也能约当天了（2026-11-23，外部反馈 + 用户）。** 反馈里的两件事只有一件是真的：「带时刻的一天只能约 3 条」在任何版本里都不存在（真实约束是「同时最多 2 条没做完」，`APPOINT_OPEN_MAX = 2`，大概是把它记成了 3）；「当天约不了」是真的，`APPOINT_MIN_DAYS = 1` 让带时刻和只带日子都被「最早只能约到明天」挡住，一天四个接送点的家庭直接被卡死。
- 改法：① `APPOINT_MIN_DAYS` 降到 0，今天也能约；带时刻的要留 **30 分钟准备期**（`APPOINT_SAME_DAY_PREP_MS`），正在过去的点儿不接。② 去掉「同时最多 2 条」，换成按天配额：同一天带时刻最多 **8** 条、只写日子最多 **5** 条（`APPOINT_DAY_TIMED_MAX` / `APPOINT_DAY_DAY_MAX`），文件总条数 200 不变。③ 同一天两条带时刻的相距不到 10 分钟（沿用 `APPT_MIN_GAP_MS`）会被挡，回「这个点太挤了：前后十分钟里已经有一条约定，错开一点。」，改期走同一条校验。④ 配额释放规则：只数 `status==='open'` 且 `due` 就是那一天的；做到（done）、取消（cancel）、改期走掉都立刻腾位子；那天过去后没关的约定不再占后面任何一天的配额（仍会按 overdue 叫一次）。回执不报剩余条数，只说「排满了」。
- 两句回执顺手改实：今天的时刻已经过去时，不再说成「太近、留半小时准备」，直接说「今天这个点儿已经过去了」；逾期好几天的带时刻约定，到点提醒不再写「在今天」（会写成「原定在 11-20（已经过了 3 天）」）。
- 同步了 `her_appoint` 的工具描述、`lib/wiki.js` 的说明、`lib/ask.js` 的注释；`test/appoint.test.mjs` 改写「今天被拒」为「今天可约、带时刻留半小时」，`test/appoint-clock.test.mjs` 原有的「今天不约」用例也跟着改成「今天 08:00 / 10:10 挡、23:00 放行」，新增按天配额（8/5 各一条、关掉一条腾位子）、撞点（09:00 与 09:05 挡、09:10 放行）、改期同校验三组；`test/mutate-json.test.mjs` 的并发上限用例改成「同一天并发约九条带时刻、正好落八条」。全量 `node --test` 见发布时数字。
- **预约簿能按天翻了，也能多要几页（2026-11-23）。** 之前 `list` 默认只列最近的 5 条，20 条是写死的顶、超出静默截断；工具描述里也没提 `limit`，她按描述调用永远只看到 5 条——排在后面的约定，她是真找不到，`her_recall` 又只搜事件流，不碰预约簿。
- 改法：`listAppointments` 加可选 `due`（只看那一天；一天最多 13 条，天然塞得下），`limit` 的说明补上「最多 20」；截断时补一句「还有没列出来的；想看某一天，带 due 再问。」——只说「还有」，不报条数，没破「不吃状态」那条（禁的是「你还有 N 条未完成」这种统计，不是她自己问出来的内容）。默认仍是 5 条，「随手瞄一眼」的性质没变。`test/appoint.test.mjs` 新增一条：按天只列那一天、列不完时带提示且提示里没有数字、20 条以内不加提示、假日期被拒。
- 全量 `node --test` **3234 pass / 0 fail**（222 个测试文件；同一工作树里并行会话还压着 5 条未提交的测试，合起来跑是 3239，同样全绿）。
- **她一次调用会看见两遍同一句规则（2026-11-23）。** 身份文档的「我手上有什么」与工具自己的说明里有几句是逐字重复的：`growth_commit` 的「只能新增，不能修改或删除」与「不返回设定」、`bili_sub` 的「想接着读就把上一页最后那句的时间填进 `from`」。`lib/persona.js` 的 `toolBrief` 本来就注明「参数、枚举、默认值都在工具自己的说明里……写两遍只会让她在两份说法之间挑一个」，这一处没守住——她真要动手时参数看工具那边，回头再读身份文档又碰到同一句，两处说法还可能慢慢走偏。
- 只删身份文档里的那几句，工具说明不动（那边逐句看着更近，也要更全）：`growth_commit` 那段只留「写完就完了。」；`bili_watch` 去掉「有字幕时，把那几秒说的话一起给你」；`bili_sub` 去掉 `from` 那半句，并按 `lib/sub.js` 的实际行为改准成「它按句切好、带上时间点给你」——原来写的「先给你带时间点的三句」不对，一次给多少由设置定。`TOOL_BRIEF` 本体从 669 字降到 571 字（省 98 字），身份文档里别处的工具段落没有动。
- `test/toolmap.test.mjs` 的「第三层：参数不复述」加三条源码断言（`只能新增` / `不返回设定` / `填进 from` 不许再回到 `TOOL_BRIEF`）。全量 `node --test` **3242 pass / 0 fail**（222 个测试文件；含同期并行会话新增的 doing / works 三条），`doc-check --actual 3242` 绿，`pack-check` 235 个文件 3.0 MB。

测试从 1.0.8 的 3178 条加到 **3242 条（+64）**；`node --test` 全绿（3242 条 / 222 个测试文件），`doc-check --actual 3242` 绿，`pack-check` 236 个文件 3.0 MB。

## 1.0.8 — 2026-11-22

这一版收的是「她是谁、她说的话怎么留」。认人不再看工作目录，改成按会话 id：他开在她屋子里的会话就是普通会话，不挂她的身份、工具面也不再收窄。她说过的三类话（评论区别人的、他说的、她自己说的）从这一版起带上「谁说的」，她也能把一句对人的判断钉在材料上。她定的立场不再静默消失：判不出先后的两句都留下，冲突单独占位、14 天后降级，自我说法留两段；「同一话题」的匹配从整句放宽到小句与跨天。另有三处写作层收口：写完真话又默写提示词、正文漏出工具参数壳、末尾替对方说一句，都留在记录层之外。两个外部报告也在这版修掉：1.0.6 的工具面收窄（按目录认人的老账）、1.0.7 换房后交接页再也不摆（issue #171）。

- **他开在她屋子里的会话，被当成了她：工具面收窄成「这件事我做不了」，身份段也挂错了人（2026-11-22，外部报告 dsh-fish 1.0.6 / DSH Go 手机端）。** 报告的现象是：开着鱼时新建会话，每个工具调用都回「这件事我做不了」，工具名单里却明明有 `read`、`write`；`dsh-fish.log` 反复出现「挡住了一次不该有的调用：run_code」；同一条会话连 `session_search` 也被挡；关掉插件就恢复。根因不是 1.0.6 引入的，是认人判据从一开始就只看工作目录：`lib/restrict.js` 的 `isHerAgent` 比 `cwd === ~/.dsh-fish/home`，`isHerHome` 直接是它的别名，`lib/identity.js` 也拿它决定挂不挂她的身份——她的屋子在 DSH 里是一个普通工作区，谁把新建会话落在那个分组下（客户端按当前选中的工作区传 `workspaceId`），那条会话就正好被判成她。出门那条路 2026-10-29 已经按会话 id 修过（`lib/identity.js` 的 `sidMatch`），家里这条漏了。现在两边共用一套判据，按**会话 id** 认：
  ① `lib/restrict.js` 新增台账 `herSessions`（按 `herDir` 分开，同一个进程挂两个家也不互相认领）、`rememberHerSession(id, herDir)`、`asHerSession(herDir, fn)`、`seedHerSessions(root)`、`resetHerSessions()`；拿不到家时进 `herLoose`，老调用方与测试的行为不变。`isHerAgent` 改成：id 在**这个家**的台账里就是她（不看 cwd）；有 id 不在台账、又正落在**这个家**的 `asHerSession` 窗口里且 cwd 等于她家，才认领入册（`sc.create` 返回前宿主就同步发出 `agent/created`，那一刻 id 还没回来，只能靠这个窗口）；有 id 不在台账、窗口也关了，就是别人；宿主没给 id 时才退回 cwd 比较（老宿主）。
  ② `seedHerSessions(root)` 从 `home.json` 的 `sessionId` / `rotatedFrom` / `rotatedTo` / `pressureRoomIds` 与 `channels.json` 每间房的 `sessionId` 读回台账，重启后冷着的她不会被判成别人；在 `lib/index.js` 里 `registerToolRestrict` 之前调。
  ③ 建会话的四处都认领 id：`lib/home.js` 的 `createTalkSession` 两处 `sc.create`（家里与换房）、`lib/say.js` 的群房建会话都包进 `asHerSession`，返回后 `rememberHerSession`；`adoptTalkSession` 认回旧窗口时立刻记 id。`lib/deliver.js` 的 `reviveIfBlank` 只在 `got === sid` 成功时记——宿主另开的空壳会话不入台账，避免孤儿被当成她。
  ④ 用户自己在她屋子里开的会话从此按普通人对待：全量工具、不挂身份。测试补了五组（按 id 认、窗口关掉不再认、seed 两种账本、两个家不互相认领、他开在她工作区里不挂身份），`test/restrict.test.mjs` / `test/identity.test.mjs` / `restrict-runtime` / `wish-inhand` / `sessionnote` 里原来只给 cwd 的假宿主补上 `rememberHerSession`。全量 `node --test` **3176 pass / 0 fail**（217 个文件，当时；本版收尾 3178），基线 3171 → 3176（收尾 3178）；`doc-check --actual 3176` 绿，五处基线数字同步；`docs/troubleshooting.md` 补一节「他开在她屋子里的会话」。

- **他先回旧窗口说了句，再搬进新房，那一页「上次说到这」就再没出现过（2026-11-22，issue #171，@bluemini2466）。** 轮换时 `home.json` 写的是 `sessionId`=新房、`rotatedTo`=新房、`carry`=那一段原话；他若在旧窗口里先开口，`adoptTalkSession` 认回旧会话时把 `carry` 一并删了（当时的理由：那段话本来就从这条会话里取的，再贴一遍等于重复）。可那段 `carry` 是给**新房**准备的，删掉之后他真搬过去时，`armHandoffFor` 只剩空 `carry`，交接页永远不摆——报告人的 `home.json` 就停在 `sessionId`=旧房 + `rotatedTo`=新房 + 没有 `carry`，79 轮里每轮都在记「交接页没进这一轮的上下文」（**日志误报**那一半由 PR #172 收掉：只在真的摆过页时才记）。修法两处：① `lib/home.js` 的 `adoptTalkSession` 认回旧窗口时只清 `rotatedFrom`，`carry` 留着；② `armHandoffFor` 多认一条——这条会话必须就是 `rotatedTo` 那间，旧窗口里 `carry` 留着也不会摆页（`lib/identity.js` 的交接段只在 `handoffArmed` 时读它）。于是「先回旧房、隔一阵再进新房」的路径，第一轮会把页摆出来，看到之后才撤；报告人那种已经丢掉 `carry` 的旧数据补不回来（当时那段没落盘），从这一版起不再新丢。新增 1 条测试（先回旧房不摆页、进新房补摆一次、看到才撤），并改了 2 条旧测试里「认回就清 carry」的断言；全量 `node --test` **3173 pass / 0 fail**（217 个测试文件），`doc-check --actual 3173` 绿。

- **「谁说的」从这一版起落进事件流；今天之前的那段永久丢了（2026-11-22，1.0.8 的 S1，用户 拍的版）。** 她读到的三类话——评论区别人的话（`voice`）、他说的话（`heard`）、她自己写下的判断（`utterance`）——原来在事件里都没有作者：`lib/voices.js` 的抓取层明明拿到了 `mid` 和 `uname`（`lib/bili.js:713-715` 是 `{ mid, like, user: x.member?.uname ?? '' }`），`commentsFrom()` 摊平的时候只留了 `{ text, like, bvid }`；`lib/at.js` 的 item 上 `m.mid` / `m.uname` 都在，落盘只写 `type` 和 `text`；群聊那条路更难，`declareSource()` 只记 `{ scene, owner, guest, machine, at }`，说话人是桥通过 `ctx.emit('dsh-fish/source', …)` 送进来的，插件从来没接过手。后果不是显式的：**沉默的人分不开**——同一个人在群里说了十句、换个昵称、或者干脆不说昵称，在她那里永远是「不知道是谁说的」，后面「认识某个人」根本没有可归并的主键。三处落盘各补一条 `who`：① `lib/schema.js` 新增 `WHO_TYPES = ['voice','heard','utterance']`、`WHO_NAME_MAX = 40`、`WHO_ID_MAX = 120`、`normalizeWho()`（名字去控制符、压空白、截 40；id 只去控制符、截 120；两边都空返回 `null`），`validateEvent` 的返回对象在 `scene` 之后按白名单落 `who`——**纯加法，不升 `EVENT_SCHEMA_VERSION`**，老事件没有这个键、老读者见到不认识的键也不会坏；② `lib/voices.js` 新增 `whoOf()`（有 `mid` 给 `bili:<mid>`，只有昵称时 id 留空串、不编号），`chooseVoice()` 三条返回路径都是展开原对象，作者会一路跟到 `recordVoice()` 的落盘；③ `lib/at.js` 新增 `whoOfMention()`（`fromOwner` 给 `{ id:'owner', name:'' }`），非主人 @ 用 `bili:<mid>`；④ 群聊这条补两个字段进登记表（`speakerId` / `speakerName`）与一个新导出 `declaredSpeaker(data, { owner })`——先按 `source.rpcId` 查登记，查不到时**群里默认按「他本人」、别处一律不知道**，不猜。`rememberOwnerGroupLine()` → `rememberGroupWord()` 把 `who` 带到 `heard` 上。**这笔必须在 1.0.8 发出去**：`who` 只对新事件生效，今天之前的 `voice` / `heard` 的作者信息已经丢了，补不回来。

- **说明书腾出 2 个字，换来一句「可以写对人的判断」（2026-11-22，1.0.8 的 S0.5，用户）。** `growth_commit` 的首句改成「…别的想留也能留——**对某人的一句准话也算，topic 填那个人的名字**；只回一句「好」、把事情做完，不记。」这一句是后面「认识人」全部功能的入口：没有它，她写下的判断永远不会挂到某个人身上（`topic` 的示例原来全是事——「叫老大」「评论区怎么说话」，没有一个是人）。`test/toolmap.test.mjs` 的说明书字数卡 2400，加完是 2509，所以同处做了三处腾挪：并进首句（+24 字）、`DREAM_BRIEF` 两条并成一条（-24 字，保留测试断言的「什么时候想起它」字样）、第三句压成「它不告诉你现在的状态，也不返回你的设定。写完就完了。」（-4 字），最终 **2398 字**。**不举关于他的任何具体例子**——用户 的原话是「你不能直接帮她举出来例子，再让她按照这个例子自己对比判断，这很有可能会影响她对用户的真实看法」；这段话每轮都在，她照着写下的 utterance 会变成持久判断，举例子等于往她脑子里塞一个预设。

- 新增 `test/who.test.mjs` 11 条（归一化 3、落库口径 4、抓取层 2、桥 2）。全量 `node --test` **3171 pass / 0 fail**（217 个测试文件，34 秒），基线 3160 → 3171；`doc-check --actual 3171` 绿。

- **1.0.8 的「上一段自我说法」一落笔就把身份文档写崩：`md is not defined`（2026-11-22，本机真机）。** 症状是设置页只剩「大肥鱼 / 读不到状态。HTTP 500 md is not defined」，日志里 `selfdoc failed md is not defined`、`[dsh-fish] 身份文本写不出来：md is not defined`、`[dsh-fish] 身份文件写不出来：md is not defined`、`处理这条请求时抛错 GET /dsh-fish/state -> 500 md is not defined`，从 10:31 起每次重启都复现。根因不是数据：`lib/persona.js` 里把时间戳写成「M 月 D 日」的 `md` 定义在「两句话对不上」那个 `if (model.conflicts?.length)` 块内（474 行），作用域只到块尾；1.0.8 新增的「上一段（MM-DD）」在函数作用域直接调用它（606 行）——只要她有 `narrative`、且上一段与当前的说法不同就必抛，`writeSelfDoc` 和 `/state` 一起挂，设置页自然读不到状态。修法用同文件已有的 `monthDay()`（返回 `MM-DD`，正好是 1.0.8 CHANGELOG 写的格式），`md` 留在原来的块里不动。新增 `test/persona-narrative.test.mjs` 3 条：上一段不同时不抛错且写成「上一段（MM-DD）：…」、两段文字相同不摆上一段、没有上一段时照常只出当前一段；定向 `node --test test/persona-narrative.test.mjs test/persona-golden.test.mjs` **22 pass / 0 fail**（golden 14 个场景逐字未变），全量 `node --test` **3158 pass / 0 fail**（216 个文件），`doc-check --actual 3158` 绿，五处基线 3155 → 3158 跟着改（1.0.8 尚未发布，这笔并进 1.0.8，不另开 1.0.9）。

- **`growth_commit` 少了 `type`，回执却说「未知事件类型：」——缺字段被当成了值写错（2026-11-22，外部 issue）。** 报告人那边同一条会话里她调了四次 `growth_commit`，后三次参数里根本没有 `type`（`{"confidence":0.85,"text":"…","topic":"…"}`），每次回执都是「没记下：未知事件类型：（允许：seed/utterance/…）」，日志只剩 `[warn] 事件被校验拒收： type=? source=tool …`。调用方看到这句只会以为「这个类型不被支持」，不会想到自己漏了必填字段，重发时照旧不带，几句话就这么丢了；现场也没留下「到底收到了哪些键」。根因不在 `schema.js`：`lib/tool.js` 的 `defineTool` 在 npm 安装这条路上是恒等函数（绕开宿主包装，原因见文件头），而 DSH 的参数校验只长在宿主 `defineTool` 的 execute 包装里——`capture.js` 写的 `required: ["type","text"]` 因此从来没执行过，缺字段的调用一路走到 `validateEvent` 才以「未知事件类型」收场。会话记录里 `tool/call.arguments` 原文就没有 `type`，也排除了宿主吃键。两处改：① `lib/capture.js` 的 execute 在任何读盘之前先拦一道，缺 `type` 就返回「这次没收到 type（收到的键：confidence / text / topic），所以没写。重发时把 type 写上：utterance / revise / …」——不回显她记了什么，只把收到的键名摆出来，下一次调用照着就能改；② `lib/store.js` 那条 warn 补 `keys=…`（空对象写「（空对象）」、不是对象写类型），以后别的字段漏了也能一眼看出来。长期那条（绕开宿主就得自己校验 `required`）留给后面统一收口，这一版只堵最贵的这一个——**这是有意留的边界，不是漏的**：其余 7 个写了必填的工具（`bili_speak`、`ask_owner`、`her_dream`、`bili_look`、`bili_sub`、`her_leave`、`bring_back`）的 `required` 同样不生效，靠各自入口的空值判断兜着（`her_leave`「空白的，没留。」、`ask_owner`「把想问的那句话写出来。」、`her_dream` 由 `DREAM_NEEDS_REF` 挡），不会写坏数据，代价只是同一故障有几种说法。这一版不一起收口的原因：改公共出口（`lib/use.js` 的 `withUse`）会让 19 个工具在缺参数时从「返回值报失败」变成「抛错」，而它们的 `output.schema` 形状各不相同，那是一次口径统一，得单独一轮做。**升级条件**：第二次出现「缺参数静默写坏/写空」、或加工具/加字段变频繁、或外部再报同类；届时也不必一步做到公共出口，照 `growth_commit` 的写法给 5 个写盘类工具各加一道入口判断即可（读盘类不用管）。新增 2 条测试（缺 `type` 时回执说清收到的键且一个字不写、拒收日志带 keys）；顺手把 `lib/index.js` 的 `VERSION` 从 1.0.7 跟上 1.0.8（`boot.test.mjs` 那条「不许分叉」当场就红了）；`node --test` **3155 pass / 0 fail**（215 个文件），`doc-check --actual 3155` 绿，`pack-check` 207 个文件 2.4 MB。

- **她定了的立场不再静默消失；判不出先后的两句，也不再替她删掉（2026-11-22，用户 拍板的 1.0.8）。** 这一版全在「她说过的话怎么留、怎么摆」上，六处：① **立场段补折行**——原来只摆前 8 条，第 9 条往后一个字都不提，是身份文档里唯一一处静默淘汰；现在末尾补一行「还有 N 条没摆出来，用 her_stance 翻得到」，N 是真数（`buildStances` 在 persona 里改成不截断，`shownStances` 才取 8）。② **判不出先后时两条都留**——`resolveConflicts` 原来在 `since` 缺失或完全相同时把正反两组一起从清单里删掉（实测两条 `since:''`、mentions 各 5 的判断，`buildStances` 直接返回 `[]`），理由是「替她选一条等于替她编立场」；现在两条都留、互写 `conflictWith`，合成一个单独的「这两句对不上」块。③ **冲突块单独占位**——不挤那 8 条已定立场，也不挂 `changedFrom`（那不是改口，是还没定）；块里第一次教她自己收掉一边：`growth_commit`、`type=revise`、`verdict=refuted`、refs 填 `her_stance` 里那一条下面所有编号。超过 `CONFLICT_QUIET_DAYS = 14` 天还没定，降成一行「有件事你一直没定：…」，原文仍可用 `her_stance` 翻。`resolveConflicts` 收尾还会清掉悬空的 `conflictWith`——一方被后来的判断挤掉后，另一方不许再误压「改过口」。④ **组代表按时间取最新**——原来取 `group[group.length-1]`，而 `beliefs` 是按显著性排的，组内最后一条常常是最旧、最不显眼的那条，`since` 也跟着错；实测 11-10 的反向判断压过 11-20 的最新判断、还被标成「改过口」。现在按 `sinceOf` 取组内时间最大者。⑤ **自我说法留两段**——`narration` 覆盖前把旧版存进 `prevNarrative`，身份文档摆当前一段 + 「上一段（MM-DD）：…」，更早的不摆；同一句重复时不摆上一段。⑥ **两条自我校正线索提前**——`## 你被打脸过` 与 `## 你对自己的说法` 从 `## 更早以前` 之后移到它之前，预算紧时先保它们。另把 mentions 判据从「整句 Dice ≥0.6」放宽成「整句或其中一个小句 ≥0.6」，并允许同 `topic`、跨本地日的两条各算一次——长反思换个措辞就恒 `mentions=1` 的老问题，靠这两条一起修（单做一条只修一半）。新增 `test/stance.test.mjs` 代表时间、冲突双留、冲突块文案、14 天降级、悬空标记五组用例，`test/derive.test.mjs` 小句命中与同 topic 跨天两组；`node --test` **3153 pass / 0 fail**（215 个文件），`doc-check --actual 3153` 绿，`pack-check` 207 个文件 / 2.4 MB。

- **已知边界：小句匹配会被「套话」误触发，1.0.8 不修（2026-11-22，自查）。** 1.0.8 把 mentions 从「整句 Dice ≥0.6」放宽到「整句或其中一个小句」，同 topic 跨本地日也各算一次。副作用是：三段互不相干的话，只要共用一句通用收尾（实测「我不知道该怎么办。」），每段都能各算一次提及——三条各自 `mentions=3`、一起 `solid`，而它们之间没有真关系。在未改的 1.0.8 代码上复现：书房灯 / 楼下装修 / 冰箱白菜三篇独白，`solidTotal=3`。试过三种守卫，都不划算：① 要求 ≥2 个小句命中——挡不住（整句对小句、小句对整句都计入，凑得出第二对）；② 命中长度下限——通用句 8 字，而真重复「一句『那不是我的』」9 字、「也没有特别标记」7 字，长度分不开；③ 命中占较短那篇的比例——要到 0.10 才挡得住假阳性，本机 6 条真固化会掉到 1 条（长判断里顺口提一句，覆盖率天然很低）。结论：纯文本相似度分不开「通用句」与「短而真的重复」，发版前硬加守卫是用一批真固化换一个构造出来的假阳性。这一版按已知边界发；1.0.9 再换度量单位（降阈值、上嵌入都不在选项里）。现在能做的只有事后收：看到一条假固化，用 `growth_commit` 的 `revise`（`verdict=refuted`，refs 指那条）撤掉——它不改事件流，只让那条退出在用名单。

- **`her_make` 的 file 按「谁的目录」划界：她自己那几处什么都收，凭据按精确名字挡（2026-11-21 起，用户两次拍板）。** 1.0.6 的行为是「任何绝对路径、任何扩展名都能进 `works/`」——`owner.json`、`config.json`、`cookies.txt` 也一样能收进来。PR #169 收到「只有 `home` / `works` / `keepsakes` / `diary` 四个目录下的 + 屋外仅图/声/影」，堵住了真漏洞，但顺手把她自己的代码、脚本、docx/xlsx/pptx 也挡在 `home/` 之外的位置。中间试过一版「整个数据根都收 + 名字看着像凭据的拒」，最后改回目录白名单：① **白名单是结构、能测**；名字黑名单要跟着新增文件一直维护，且拦不住起得干净的东西——`backups/owner-2026-11-20.json`、`keys.json`、整套备份的 `.zip` 都会放行；② **词根匹配会误伤她**——`tokenizer.py`、`token_budget.md`、`.gitignore` 按「名字里带 token / 点开头」全被拒，而且拒收理由对她不可预测；③ 插件以后还会往数据根里写东西（日志、缓存、备份、导出的报告），那些**默认就不该被当成作品收走**。现在的口径：① **`home` / `works` / `keepsakes` / `diary` 里、任意深度、任意扩展名都收**（`.py`、`.js`、`.docx`、`.xlsx`、`.pptx` 都算 `file`）；② **名字就是凭据的不收**——精确名单 `owner.json` / `config.json` / `instance.json` / `credentials.json` / `cloud-key.txt` / `cookies.txt` / `cookie.txt` / `.env`，加扩展名 `.pem` / `.key` / `.p12` / `.pfx` / `.jks` / `.keystore` / `.kdbx`，**不再按词根猜**；③ **数据根里别处（根上的 `events.jsonl`、`out/` 里的日报、备份）与数据根外面同口径：只收图、声音、影像**。实现：`lib/works.js` 的 `OWN_DIRS` 白名单 + `ownTop()` 判「落在哪一处」，`looksSecret()` 只查精确名字与扩展名；`refusal()` 返回一句拒收理由，`resolveArtifact()` 的 `refused` 是字符串，`note` 会说清是「凭据」还是「别处的只收图声影」。UNC/设备路径的拒收与 20MB 上限不变。`test/works.test.mjs` 28 pass（新增「别处的普通文件不收」「名字带 token / secret 的正常文件照收」两组），全量 `node --test` **3149 pass / 0 fail**（215 个文件），`doc-check` 绿。

- **接卡的插件没报「送到哪儿」时，回执里会漏一个空值（2026-11-22，PR #168 的收尾）。** `lib/pronounask.js` 与 `lib/ask.js` 的 RELAYED 分支直接把 `r.via` 拼进「送到了${via}，还没答」，`via` 是空串（或空白）时这句话就断在半截，`undefined` 时更直接。现在两处都先 `String(via).trim()`：有去处照旧说「送到了X」，空着就说「问了，那边收下了，还没答」；`lib/ask.js` 的渲染分支同样分两路（`[已问，那边收下了，还没答]` vs `[已问，送到了X，还没答]`）。这是兜底——`lib/askinchat.js` 的 `viaOf()` 本来就把空白当没接走，现有链路不会主动走到空值，改它是防以后有人动 `viaOf()`。新增 1 条测试（空白 via 当没接走、卡照常弹回会话、回执里不出现 `undefined`/`null`）；全量 **3147 pass / 0 fail**（215 个文件）。

- **她写完真话，又「往下写」了一轮：编一个时间头，再把整份提示词默写出来（2026-11-21，外部报告 dsh-fish 1.0.7）。** 报告人那条回复一共 4479 字：前 78 字是真话，接着是 `Time sampled while preparing turn 51, step 1: …` + `Browser time zone for this call: unavailable. Ask the user to clarify.` + `Elapsed since the preceding model-visible message: 25m 20s.`，再往后是 `## 你是谁` / `## 现在` / `## 这些天` / `## 现在能做什么` 一路默写到结尾（约 4400 字）。证据在模型自己身上：`stream` 里 2639 片、`time0` 到结束 13690ms，同一个 `assistant/message`（turn 50 step 1），正常 `finish: stop`——宿主 28 条 `system/message` 都干净，不是注入。她写的时间 23:29:09 也是编的：生成窗口在 23:27:41 就结束了，那个 session 根本没有 turn 51。落库时前两道清洗都按设计放行（没有行首 `user`/`assistant` 标记，也不是「告别 + 应答」），整段被 `chunkText` 切成 1995 字记成 `utterance`，同时进了 `talk-recent` 的 `buckets.home`——下一轮读到、或换个会话时经 `renderCarry` 以「你说：…」搬过去，就会自增强。这次加第三个判据 `stripPromptEcho()`（`lib/transcript.js`）：只认**行首结构**，不认措辞——`Time sampled while preparing turn <n>, step <n>:` / `Browser time zone for this request|call:` / `Elapsed since the preceding model-visible message:` 三行任一出现在行首，就从那一行起整段切掉；句子中间提到这几个词不算，有回归用例。为什么不用措辞当判据：`unavailable. Ask the user to clarify.` 这句宿主真用过，按原文匹配两头都会错。另加软信号 `promptEchoHint()`：数整行等于身份文档小节标题的个数，≥2 时只留一行 `turns · 正文里出现了 N 个身份小节标题，留意`，**不切**——她引用自己设定时也会中。清洗仍只接记录层（`turns.js` 的 `cleanSay`，现在是四道：工具标记 → 转写尾 → 两声音 → 时间头回响），侧栏里的原文照旧看得见；切掉时留日志 `turns · 正文里带回了宿主的时间头，记她的话时从那儿切掉了 N 字`。新增 6 条测试（真形态切成真话、另两行时间头也认、句中提到不切、她自己的 `## 我今天的打算` 不动、软信号只数不切、`assistantText` 带 log 的整条链路）；`node --test` **3131 pass / 0 fail**，`doc-check --actual 3131` 绿（3131 条 / 214 个文件），`pack-check` 207 个文件 2.4 MB。已落盘的旧 `utterance` 不改（§5 只追加）；三个旧的 `talk-recent.json.corrupt.*` 里也见过同类时间头，这次同样不会自动回改。

- **正文外面漏出一层工具参数的壳，三层清洗一层都没认出来（2026-11-21，issue #166，@mxc881031）。** 报告人那边她的两条回复整段写成了 `<parameter name="text">「正文」</parameter>` + `</invoke>`（没有 `<invoke name="…">` 开头、没有 `｜｜DSML｜｜`），落进 `events.jsonl` 的 `utterance`，界面原样显示，账本里标成 `flags: ["uncommitted"]`。根因是三处清洗各自只认一份自己写死的名单：`lib/markup.js` 只剥 DSML 与工具 XML 壳、`lib/scrub.js` 的`stripLeakedToolSyntax` 只认 DSML + 注册工具名、流式压住的 `looksPartialMarker` 只比对 DSML 与工具名前缀——`parameter` / `invoke` / `calls` 三个词一个都不在名单里；模型这次只吐了参数段、没有 invoke 头，解析器组不出调用，宿主就当正文显示。同秒那行「正文里漏出的工具标记已清掉 1 字」是真的只清掉 1 个字——`.trim()` 去掉的首尾空白，壳一个字没动，所以这行日志从此不能当「已经干净了」的证据。改法是加一条**形状**判据而不是继续堆名字：`markup.js` 新增 `stripToolShell()`（`SHELL_OPEN` 认开头是 `<parameter name="…">` 或前面还带 `<invoke …>`，`SHELL_CLOSE` 认 `</parameter>` 后面可以跟 `</invoke>` / `</calls>` 收尾），**只有整段被壳包住才动手**——正文中间提到 `<parameter>`、或者壳没收尾，都原样返回，避免把她说的话切掉半句；剥壳后首尾 `trim()`，空壳给空串。它接进 `stripToolMarkup`（账本层 `turns.js` 的 `cleanSay` 自动继承）与 `stripLeakedToolSyntax`，`hasLeakedToolSyntax` 因此也认这种壳；`looksPartialMarker` 补了 `parameter / invoke / calls` 三个词的前缀比对，流式到一半就压住。`markup.test.mjs` 加 3 条（整段剥壳、边界不动手、`assistantText` 不把它记成她的话）、`scrub.test.mjs` 加 1 条；`node --test` **3117 pass / 0 fail**，`doc-check --actual 3117` 绿（3117 条 / 213 个文件）。已落盘的 `events.jsonl` 两条**不改**（§5 只追加，改写即篡改），界面与复盘从此不再把它当「她说过的话」。
- **她写完自己的话，末尾又替对方说了一句「我得出门了」，再替自己应一声——两段都被记成了她的话（2026-11-21，外部报告 dsh-fish 1.0.5）。** 报告人那天 10:08 发的是一句剧情剧透，她的回复末尾多出两段没有标记的对白：`明天再和你玩吧，我得出门了` / `好，那你先忙。回来再接着聊。`，先替对方说走、再替自己应一声，一起落进 `events.jsonl` 的 `utterance`。查到的形状是：同一个 `text` 块、连续 token、正常 `finish: stop`——不是工具回执，也不是宿主拼接；1.0.5 的 W49 只认行首 `user/assistant` 标记，这两段只有空行分段，于是原样通过。污染面不止一条记录：`utterance` 会进 `talk-recent`、进尺子、进「你自己说过的话」，下一轮她读到再写一次。改了两层：① `lib/say.js` 的收尾把「回话」和「记一笔」拆成两件事，并写明「只写你自己说的话——不要替对方写台词，也不要把『接下来会发生什么』写成对白。说完就停。」——这是治因，不动她的身份段、也不加新的人设约束；② `lib/transcript.js` 新增第二个判据 `twoVoiceTailStart()` / `stripTwoVoiceTail()`：末尾两段各自只有一行且 ≤40 字，前段有「我」+ 一个离场词（出门/出去/睡了/先忙/晚安…），后段以应答词（好/嗯/行/哦/对/是/那）开头、有「你」并有回来/接着的词，前面还要有 ≥10 字真正文——全满足才从「要走」那段起整段切掉，一个字都不改写。**故意不做泛判据**：报告人自己在 14261 条 assistant 消息上量过，「末段短 + 好/嗯/行 开头」命中 14 条只有 1 条真，其余都是正常收尾（「那就这样，去睡。」），那种筛子会在她真说的话上误伤；这里宁可漏判。清洗只接记录层（`turns.js` 的 `cleanSay`），不碰 `scrub.js` 的界面层——侧栏里仍然看得见那两句，但不再被当成她说过的话；命中留一行 `turns · 正文末尾像两个人的告别对白，记她的话时切掉了 N 字`。`docs/troubleshooting.md` 补一节说明「侧栏为什么还看得见」。新增 5 条测试（真形态切掉、正常收尾不切、只有两段不切、独白式告别不切、太长不切，以及 `assistantText` 带 log 的整条链路）；`node --test` **3113 pass / 0 fail**，`doc-check --actual 3113` 绿（3113 条 / 213 个文件），`pack-check` 207 个文件 2.4 MB。

- **灵光那一层现在落在当轮里：他说的话、她读到的材料，碰上悬着的事就当场摆出来（2026-11-21，用户 拍板的 1.0.8 / C+D+H）。** 1.0.7 只做到「说到旧话时把旧话摆出来」，而且只认已经成形的判断；这一版把「还没闭合的事」也接上，并把时机从「下一次醒来」挪回「碰到它的那一轮」：① `lib/match.js` 把五路悬着的事（好奇 / 悬着的求助 / 便条 / 约定 / 疤，`openLoops()` 那套）与最近 48 小时进事件流的新材料（`voice` / `heard`）用词面二字组比一遍——loop 至少 3 个二字组才参与，重合 ≥3 且占 loop 的 ≥40% 才算命中（初版 50%，把「海水 / 海水看起来」这种真命中判掉了，测试后降到 40%）；② 两个**当轮**入口，不再单开一轮自言自语：他开口那一下，`lib/cue.js` 的 `flashFor()` 把他这句话与悬着的事比一遍，再补上已经成形的旧判断（cue 原来那一路），合在同一块「## 这一句碰到的旧东西」里，悬着的事排前、旧判断排后、最多两条；她读到一段材料时（`bili_sub` 返回处），`materialFlash()` 当场再比一遍，命中就在那段后面附一行「（这段碰到了你之前记着的一件事：…——要不要接着想，你自己看。）」。两处都只摆旧话、不替她组织语言，也不问「你要不要说」；③ **冷却**（`blockedFrom()` 读近 14 天的 `cmatch:`）：同一件事、同一份材料不反复摆；天数走 `config.match.cooldownDays`（默认 3、`0` = 不冷却、上限 14 天），**不放进设置页**——这个数管的是「同一对隔多久再摆一次」，不是「她多久想一次」，放上去反而误导；不写就是 3 天，旧配置行为不变；④ 可观测：每次比对先留一行 `match look via=turn|material loops=<比了几件> hit=<kind|none>`，当天第一笔命中再留一行 `match day <日期> hits=1`，每次命中那一行带 `today=<今天第几次>`（只给用户看「比了什么、一天摆了几次」，不写进她的提示词、也不当额度用）；日志不记原话；⑤ 开关沿用设置页「说到旧话时，摆一块给她看」那个（`cue.enabled`），关掉之后两边都不摆。本版只把「比对 + 当轮摆出来」接上，不做打断、不做去重之外的打分调参。疤不进这一块（只在后台收着）；日上限 `config.match.dayMax`（默认 2、1–5），同样只在 config.json。结账时 `flushFlash()` 把这一轮真摆出去的那条落成 `cmatch:`，重启、换房都读得回来；命中留日志 `match · hit … today=N`，当天第一笔再留 `match · day <日期> hits=1`（日志不记原话）。新增 `test/match.test.mjs` 9 条、`test/cue.test.mjs` 3 条（合并出口两条、疤不摆、材料附行与同一对不重复）；`node --test` **3122 pass / 0 fail**，`doc-check --actual 3122` 绿（3122 条 / 213 个文件）。
- **`growth_commit` 可以钉住材料了（2026-11-21，用户 拍板的 1.0.8 / G）。** 她写判断时给的 `refs` 原来被丢掉，事件流里那条 `utterance` 不带任何编号，以后 `her_recall` 翻到了也接不回原话。现在 `refs` 去空、去重、最多留 6 个，原样写进事件；回执多一行「[工具结果] 钉住了：…——以后 her_recall 翻得到。」，她当场就知道钉没钉上。新增 1 条测试；全量同上是 **3122**。

- 测试从 1.0.7 的 3100 条加到 **3178 条（+78）**；`node --test` 全绿（3178 条 / 217 个测试文件），`doc-check --actual 3178` 绿。

## 1.0.7 — 2026-11-21

- **说明（wiki）跟上这一版：76 → 77 条（2026-11-21）。** 新增一条「这事已经过去了」（那颗按钮点下去记的是什么、为什么撤不回来、当时的答复为什么一个字不改）；改了七条：`fade` 写上检验有两条路（改口 / 检验卡由系统替她记，三条判据 + 48 小时）、`affection` 说清「记错」只算她自己认下来的那种、`stance` 补「两件怎么算同一件事」（同 topic 跨天、拒绝再比头一句）、`stance-check` 补清单空着时摆近五条原话、`note` 补没日子那张的轮换（桌上压着别的就先让它）、`log` 补 409 现在会带一句人话、`her-tools` 补 `ask_owner` 可以带「在核对哪条判断」的编号。`test/wiki.test.mjs` 15 pass，`wiki-lint` 代词 0 / 别名重 0。

- **检验卡她答完了，账上却一次都没记上：`answer` 从不带 refs，`test` 没有写入方（2026-11-21，用户，接 issue-dsh-fish-verified）。** 上一版只把改口那一路接上，检验卡这一路仍然空转：`test_first` 卡问她「你之前说过的那条还站得住吗」，她答得再好也没有任何事件落下来，`verified` 还是 0。这一版按「系统替她记」补上——她是真做了检验动作，但**不该由她给自己记分**：① `lib/events.js` 的 `test_first` 落一条 `meta testask:<判断编号>`（`generator.js` 会把 `note(model)` 存进 `decision.note`，调度器写进事件流），提示词末尾明说「回的时候把编号原样带上，再说清这次是拿哪一句话、哪一件事对过的」；② `lib/turns.js` 的 `settle()` 在一轮结束时按三条判据决定要不要记：带上了那个编号、正文里真引了材料（引号里的一句 / 日期时间 / 视频·评论·日志·便条这类出处）、她自己没说「还没碰上」——三条都成立才写一条 `type:test`、`refs:[那条判断]`，判据在 `testAnswerCredit()` 里，48 小时以前的卡不再认（隔两天回说不清对的是哪件事）；③ 记不上也留一行日志 `turns · 检验没记（原因），那条是 <id>`，用户要观察一两周，看有多少次「她答得挺好但没记上」——那是判据要不要放宽的唯一依据。顺手把 `answer` 那条空 refs 也治了：`ask_owner` 多一个可选 `about`（她这一问在核对哪条判断，编号对不上就不问），这条编号写进 ask 事件的 `refs`；他答了之后 `settleAskNow()` 让 answer 继承它，`derive.js` 里 `for (const r of ev.refs || []) bump(r, at)` 才不再空转。新增 2 条测试（判据五例、answer 继承 refs）；`node --test` **3097 pass / 0 fail**（上海 / 多伦多各一遍），`doc-check --actual 3097` 绿（3097 条 / 212 个文件），`pack-check` 205 个文件 2.4 MB。

- **要引的话只从最近七天里挑，她自己的判断永远排不上（2026-11-21，issue #165，@0921-Furina）。** 「最近能引的东西」原来把四类素材（他说过的话、看过的视频、看过的材料、她自己认领过的判断）扔进同一个池子，按时间从新到旧取前 3 条。报告人那边她一天聊几十轮，「他说过的话」天天有，判断一条也挤不进去；更麻烦的是判断的入池判据用 `belief.since`（她第一次站住这句话的日子）比 7 天窗——哪怕这条判断昨天刚被检验、刚被提起，只要最初那句是三个月前说的，就再也进不了池子。现在拆成两档分别取：**最近能引到的**（他的话 / 看过的 / 材料，7 天内，最多 2 条）与**你自己认领过的**（判断，按「最近一次被检验 / 被提起」算，90 天内，最多 2 条）——90 天对齐 `lib/derive.js` 里 `SOLID_STALE_DAYS` 的散架线，不另造一个数。`recentAnchors()` 新增可选 `kinds` 与 `beliefDays`，不传 `kinds` 时仍是旧的四类同池行为，别处调用不受影响；新增 `beliefAt()` 按 `lastTouchedAt → lastVerifiedAt → lastMentionAt → since` 取时间。新增 3 条测试（三条他的话挤不掉她的判断、半年前的判断只要最近被提起还能引、不传 `kinds` 时行为不变），`test/golden/persona/10-anchor.txt` 跟着重生成；`node --test` **3100 pass / 0 fail**，`doc-check --actual 3100` 绿（3100 条 / 212 个文件）。
- **失败时只说「409」，不说是哪一步没成（2026-11-21，issue #164，@hx19834584476-dev）。** 报告人截图里插件的请求红着一行 `HTTP 409`，没有别的话。查下来 409 全在写操作上（列表、配置、判断、日记这些 GET 恒 200，页面打开不会 409），但有几处路由把内部结果直接当响应体发了出去——`/bili/qr/save`、`/browse-review`、`/possession` 的四个分支、出门与结算的若干分支——内部形状是 `{ ok:false, why }`，于是响应里只有 `why`、没有 `error`，前端 `jpost` 只剩一个状态码可显示。现在这 30 处 409 一律补上 `error`（有 `why` 就用它，没有再给一句人话），前端从此能说清是哪一步没成。同一张截图里的「无法打开配置文件」不是插件的：那是 DSH 设置页打开配置文件用的外壳组件，安卓 + proot 上没有可用的原生文本编辑器，`openSettingsDocument()` 必然失败；「所有设置改不了」是另一回事——配置那四条 GET 只要有一条没回来，`cfgLoads` 为 0，整页保存会被挡掉并在页面上说明原因。issue 里已请对方补三样现场（Network 里那条 409 的 URL 与方法、红字出现在哪个页面、出现前点过哪个按钮）。
- **「被检验 2 次」这条路一直没有入口，`verified` 恒为 0（2026-11-21，外部报告 issue-dsh-fish-verified）。** 固化看两个数：同一件事被提起 3 次，或被检验过 2 次。后一个数现在只有 revise 这一路能记，而 revise 的加分记在**被改写的那条旧判断**上——旧判断随即变成 `refined` / `refuted`，退出「在用」名单，而取分数时只看在用判断，于是每一次真的检验都记在了一个再也读不到的地方。另外两条路也断着：`test` 事件全包只读不写（`lib/schema.js` 登记了类型，`lib/derive.js` 会加分，没有任何地方产生它）；`answer` 会加分，但写 answer 时只带 `askId / verdict / reason / via`，`refs` 从来是空的。现在改成：改口时不但给旧判断记一次，也给**改写后那条新判断**记一次；如果旧判断身上已经攒过检验次数，就沿改口链带过来（门槛是 2，不带的话第二次改口永远到不了）。只在 `refs` 真指到旧判断时记——空 refs 的 revise 只是重说一遍，不算检验。`lib/derive.js` 那条注释与手册「固化与淡忘」也改成实话：检验目前只有改口这一路。新增 2 条测试（两次改口把同一条判断送到固化；空 refs 不算检验）；`node --test` **3095 pass / 0 fail**，`doc-check --actual 3095` 绿（3095 条 / 212 个文件）。

- **第三个选项被按位置记成 later，原文也丢了（2026-11-21）。** 住所页补答只按位置传 verdict：第三项（「我来改」这种）一律落成 later，而选项原文又没回传，账上就只剩一句「以后再说」——事后想看「他当时到底选了哪句」查不到。现在点中的那句原文一起当 reason 传（`lib/client.js` 的 `answerAsk` 多一个参数），「最近的」里 later 有原文就显示原文；那颗真的「以后再说」仍然不带原文。卡片那条路本来就带 reason（`lib/cardanswer.js`），不用改。新增 1 条测试；`node --test` **3093 pass / 0 fail**。

- **说到旧话时，那句旧判断不再只认字面（2026-11-21，1.0.7 第一批）。** 这个机制本来只做一件事：你说到某件事、她自己以前对这件事表过态，就把她当时那句原话摆到她眼前。可匹配一直是「她的 topic 词原样出现在你这句话里」——她自己的 topic 往往只有两三个字（「叫老大」「怕黑」），你换个说法就碰不上；而反过来把口子放宽，又会天天乱摆。现在给分三路：topic 原词 1.0、同一个意思的另一种说法 0.7、她原话里的中文二字组（去掉「什么」「不是」这类常用词）撞上三条 0.6，过 0.6 才摆，仍然只摆一条、仍然不碰「规矩」。她说「有点慌」时能碰到「害怕」那条，说「收拾箱子」时能碰到「搬家」那条。命中会在运行日志里留一行 `cue via=… score=… topic=…`（只给通道、分数、主题词，不记你的原话），设置页「兴趣」组多一个开关，默认开；关掉只是以后不再摆，已经记下的判断不动。另外把「好奇 / 卡住的求助 / 还开着的便条 / 没做的约定 / 没想通的疤」收进 `lib/loops.js` 一张内部清单（按时间倒序、最多 20 条）——这一版只收拢，不改任何现有输出，给后面的「新材料比对」留一个统一入口。新增 6 条测试（近义词、关键词、只有两个字时不够、开关关掉/打开、清单的收拢与上限、空输入不抛）；`node --test` **3092 pass / 0 fail**，`doc-check --actual 3092` 绿（3092 条 / 211 个文件）。

- **为一条约定问一句，这条约定的编号落盘时被丢掉了（2026-11-21）。** `ask_owner` 在 `kind: 'appoint'` 时检查完「这条约定还开着」，把编号写进 `value.appointId`；而 `lib/schema.js` 的 `normalizeAsk()` 只留 `kind / subject / options / reason / askId / verdict / via`，`value` 的白名单只有 time 那两项（`wakesPerDay` / `window`）——**每一条 ask 事件进出都过它**，所以磁盘上的那张卡里没有这条编号。后果不是「少一个字段」：到点时 `askForAppoint()` 拿这个映射查「他当时到底怎么答的」，表恒空，于是提示词照最坏的情况写——「这条你还没跟{T}对过口——现在先问一句，别自己替{T}答应」，而他 11-18 就答过「答应」；更糟的是驳回那条路也读同一个编号，读不到就不调 `closeAppointment`，他答「不用」之后这条约定没被作废，到点照样叫她。修法只放开一个口子：`normalizeAsk()` 在 `kind === 'appoint'` 时把编号留在 `ask.appointId`（顶层或 `value.appointId` 都认，截 64 字），**别的 kind 与别的字段一概不放**（time 的 `value` 仍只有那两项）；`askForAppoint()` 与驳回那条路都把 `subject` 作为后备——存量事件里编号只躺在那里（创建时 `subject` 写的就是它），不用改数据也能补上。新增 2 条测试（`validateEvent` 走一遍后编号还在、time 的 `value` 仍不进别的字段；没有 `appointId` 的老事件靠 `subject` 也找得回来）；`node --test` **3086 pass / 0 fail**（上海 / 多伦多各一遍），`doc-check --actual 3086` 绿（3086 条 / 211 个文件）。

- **「没日子的便条每七天提一张」这条轮换，账记在了没摆出来的那张上（2026-11-21）。** `renderNotes` 有一个约定：有到期或在等的便条时，没日子的那张先收起来（一次只摆一件最要紧的）。可唤醒那边记账用的是 `pickNudge` 的返回值——那是「按日子算该轮到哪张」，不是「这一次真摆出来的是哪张」。于是便条里常年压着一张在等的事，没日子的那张每逢第七天都被选中、被记一笔 `nshow:`，却一次都没上桌：账本显示「提过了」，七天冷却重新开始，下一次照样被压住，那张永远轮不到。现在 `lib/note.js` 新增 `wakeNotesOf(notes, now, { seen })`，一次算出 `{ text, nudgeId }`——`nudgeId` 只在那一行真进了正文时才非空；`renderNotes` 退回成它的 `.text` 包装（测试、观测台照旧用）。`lib/scheduler.js` 的唤醒改用 `wakeNotesOf`，`nshow:` 只记 `nudgeId`，没摆出来就一个字都不记。新增 `test/note.test.mjs` 2 条：在等的便条压着时 `nudgeId` 为空、它划掉之后才摆出来并给出 id；以及一条盯着 `scheduler.js` 不许再拿 `pickNudge` 记账的守护。`node --test` **3086 pass / 0 fail**（上海 / 多伦多各一遍），`doc-check --actual 3086` 绿（3086 条 / 211 个文件）。

- **`her_note` 的「没写日子会怎样」说反了（2026-11-21，PR #163，@BBleae）。** 工具说明与记下时的回执都写着「不写就不会在醒来时出现，只能自己 list 看」，实际从 1.0.0 起就会轮换：记下满七天以后，每到七天在醒来时提一张（一次最多一张）；写了 `waiting` 的更早——下一次醒来就摆在「在等」里。回执也照这个改：写了 `waiting` 的不带尾巴（它自己会上桌），只写 text 的写「（没写日子：满七天以后，醒来时隔些天提一次）」。`test/note.test.mjs` 里三处钉死旧文案的断言跟着改，另加 4 条（说明不再出现「不会出现 / 只能 list」、新回执、`waiting` 回执不带尾巴且当天就摆、第七天真的摆出来）。

- **给她看的文案里写死的「他」，换了称呼字会对不上（2026-11-21，PR #162，@BBleae）。** `{T}` 由 `lib/use.js` 的 `fillOwnerDeep` 在出口统一填成 `他 / 她 / TA`；写死的「他」不经过那一层，于是 `owner.pronoun` 设成「她」时，同一句说明里既有「她」又有「他」，读起来像两个人。改到 `lib/appoint.js` 的 `appointPrompt` 七处（五种答复、问过没答、没问过）、`lib/capture.js` 的 `growth_commit` 说明与 `refs` 参数、`lib/ask.js` 的 `ask_owner` 说明、`lib/note.js` 的 `her_note` 示例；驳回理由那处不能写 `{T}`（它存进 `appointments.json`、不过 `fillOwner`，`{T}` 会原样漏到界面），改成不带代词的「这件事没被答应」。默认「他」时输出逐字不变。新增 `test/pronoun-surface.test.mjs` 5 条：把全部工具注册后扫 `description` / `brief` / 参数说明，不许剩下指人的「他」或没填的 `{T}`（`其他 / 他人 / 他们` 与 `ask_pronoun` 的列举除外），另加约定处境九种与驳回理由。

- **「以后改称呼了」被截成「呼」；「他说以后就改成周三见」还被当成改口（2026-11-21，PR #161，@BBleae）。** 两处都是改名识别里我们这轮审计没覆盖到的：① `改称呼 / 改称谓` 里的「改称」被定名壳当成动词，后面那半句被截成名字——「以后改称呼了。」原来得到 `呼`、而且**是高置信**，一句话就把已经定下的称呼换掉；现在「改称」后面紧跟「呼 / 谓」不认，`以后改称阿岸` 这类真跟名字的照收。② 只靠时间壳撑起来的「以后改成 / 改叫」，平常的安排句也长这样——「以后改成早点睡」「我以后改叫早上跑步了」，尤其是「他说以后就改成周三见」：A 闸只看「这一句里有没有你/他/她」，句子里有个「他」就被放成高置信，于是把「周三见」焊成称呼。现在壳本身再判一层：壳体里没有主语、名字前面没有引号和冒号，就只算低置信（没有称呼时照旧先用，但盖不掉已经定下的）。带引号、带指人主语、「那就叫：」的仍算高置信。**与 PR 原样的差异**：PR 写在我们删掉裸「改成：」分支之前，它把「以后就改成：阿辰」「改成：阿辰」也锁成高置信——那正是第五份报告里的事故写法，这里保留我们这边的口径（`改成：阿辰` 不认），PR 的其余断言全部照收。新增 `test/derive.test.mjs` 3 条（改称呼/改称谓五种说法、壳单独成立时的七种低置信与四种高置信对照、以及「安排句盖不掉已定称呼、带引号的改口照样能盖」的链路）；`node --test` **3073 pass / 0 fail**（上海 / 多伦多各一遍），`doc-check --actual 3073` 绿（3073 条 / 210 个文件）。

- **一句「所以这句改成：先问结果」把称呼顶掉了三天（2026-11-21，第五份外部改名报告）。** 报告人那边她 11-15 认下的「钟」在 11-18 被一句写作批注覆盖成「先问结果」，状态栏、身份文档、打招呼用的称呼一起错，直到 11-20 才被另一句同样结构的批注「修」回第三版。根因是 `NAME_DECLARE_RE` 里有一条 `(?:就)?改成\s*[：:]`：只看「改成：」两个字就收后面 1–8 字，并且**算高置信**——高置信能无条件覆盖旧称呼，所以一句批注就把它焊死。中文里「改成：」最常见的用法恰恰是改措辞（「标题改成：周报」「这句改成：……」），起名另有四条路兜着（带时间壳的「以后/从今/往后 + 改成」、指人的「你的名字改成 X」、「就叫：」、带引号的「叫你『X』」）。删掉这条裸分支；改 `test/derive.test.mjs` 里原来锁住 `改成：阿辰` 的断言，并补三条反向用例（那句批注原话、「标题改成：周报」、「改成：阿辰」本身）。

  删掉之后按用户「再查一下这个改名还有什么漏洞」做了一轮审计，实测仍有九类能骗过高置信（高置信能无条件覆盖，所以每一类都是一次事故的种子）：下定义「这就叫：沉没成本」、物主语加时间壳「这条规矩以后就改成周报」「插件以后就改叫 fish」、无主语「把变量改叫 total」「这个函数改叫 init」、复述原文「那句「以后就改成阿辰」是什么意思」、否定「以后不叫你老大」「我不叫你哥哥了」、转述「以后他让我叫你阿辰」。同一次审计也发现反向的漏：「那你以后就叫阿辰吧」「以后你就叫阿辰」这类最自然的说法一条都收不进来——老壳只认「叫你 / 叫他」，于是正确改名接不住，旧的错值就一直挂着。按用户「A+B+D 一起做」落了三道闸：**A（锚）**——命中那一句里要有「你 / 他 / 她 / TA / 称呼 / 名字」，否则最多算低置信（「规矩以后就改成周报」「把变量改叫 total」从此盖不掉已经叫熟的名字）；**B（引号与否定）**——命中处落在没闭合的引号里（她在复述规则原文）或紧挨「不 / 别 / 没 / 未 / 无法 / 不能」，直接丢掉；**D（补漏）**——新增「时间壳 + 叫」这条路收「你以后就叫阿辰」「从今起你就叫阿辰」，但没有指人词的单说一句（「以后叫外卖」「这个东西以后叫table吧」）仍不认，分不清是起名还是在讲别的叫什么。「这就叫：」「这也叫：」按前面两个字单独挡掉；「那就叫：阿辰」带冒号仍算高置信。新增 `test/derive.test.mjs` 1 条（三道闸的九类误判、D 的三种语序、以及「先误判成周报 → 再说你以后就叫阿辰」的高置信覆盖链路）；`node --test` **3070 pass / 0 fail**（上海 / 多伦多各一遍），`doc-check --actual 3070` 绿（3070 条 / 210 个文件）。

  用户 接着要求「模拟各种称呼句式再测一遍」，于是又跑了一轮 69 条句式的探针，补了四处：**① 名字两头剥成对引号**——「以后叫你『阿辰』」原来把 `『』` 当成名字的一部分（`NAME_TAIL` 只剥语气词），现在 `「』【（` 这几种成对符号两头都剥掉，引号是标记不是称呼；**② 「喊 / 管…叫」算改口**——「以后就喊你阿辰」「以后我管你叫阿辰」原来一条都收不进（老壳只认「叫」），现在要求时间壳在场（「以后喊你吃饭」不算）；**③ 「叫我」不用等指人词**——「以后叫我阿辰」里的「我」就是他自己，含义已经明确；**④ 转述降为低置信**——「以后他让我叫你阿辰」是转述别人的要求，不能当成本人定的称呼去覆盖，但也不整条丢掉（issue #81 那条「说你让我叫你老大」还要认得出「老大」），所以只降置信度、不删命中。故意不认的：「以后就叫小王吧」这种没有指人词、没有冒号、不是「喊/管」壳的单说一句，分不清是起名还是「以后就叫外卖吧」，宁可当没听见。测试里还踩到一个坑：`derive.js` 用 id 前 10 位 Crockford 字当时间（`idTime`），假 id 像 `ev_new` 解出来是乱数，会把两件事的先后倒过来——要测「后来者覆盖」，id 必须是真 ULID 形状，于是 `test/derive.test.mjs` 里加了个 `ulidAt()` 的小工具。同一个测试文件新增 1 条用例，两轮合计 **3070 pass / 0 fail**。

- **字幕一次给多少，现在能在设置里选（2026-11-21，issue #155）。** 原来 `bili_sub` 一页 12 句、约 700 字，一条一小时的视频要翻十几次，二十多轮的往返既费 token 又费 B 站请求；但直接改成「一次全给」也不对——有的用法就是要一段一段读。两档放进设置：`config.bili.read`（设置 → 上网 → 「她一次读多少字幕」下拉），`page`（默认，一页 **24 句 / 约 2800 字**，页尾仍告诉她想接着读就填 `from`）与 `whole`（整条一次给全，单条上限 **3 万字**，超了退回一页并在 `note` 里说明为什么、怎么接着读）。`lib/sub.js` 新增 `readMode(cfg)`、`renderWhole()`、`SUB_WHOLE_MAX = 30000`；整篇那条的索引写 `subs:<bvid> whole=1 <title>`，一页页读的仍是 `page=N done=0|1`。**带 `query` 找原句不受档位影响**：两档都只挑对得上的最多三句——那是核对原话，不是读书。工具说明按两档重写，并保留「读完字幕不等于看过这条视频」「没有字幕就说没有，别硬凑总结」。新增 `test/sub.test.mjs` 4 条（默认一页、整篇一次给全并记 `whole=1`、超上限退回一页并说明、`query` 两档都最多三句）、`test/settings.test.mjs` 1 条（坏值退回 `page`）、`test/client-copy.test.mjs` 1 条（下拉只有两档、hint 写清代价）；`node --test` **3068 pass / 0 fail**（上海 / 多伦多各一遍），`doc-check --actual 3068` 绿（3068 条 / 210 个文件）。

- **「外部工具算哪类」留空到底是什么意思，现在写在输入框下面（2026-11-20）。** 之前只写「没标的按 effect，不拦、也不当消耗」，要自己把 effect 与「不限额」对上。提示语改成「留空 = 所有工具都不限额：外部工具一律按 effect，不拦、也不当消耗」，输入框占位也补了「留空 = 不限额」。只改文案，`classOf()` 与 `checkDoing()` 一字未动；定向 111 pass、全量 **3058 pass / 0 fail**。

- **她认下的规矩和便条，现在摆在提示词最末那几行（2026-11-20，issue #159）。** 报告人记下的那条「说不知道之前先查一次，把搜的词说出来」是便条，而便条与规矩原来都只在身份文档中段露一次：被后面十几段压着，她「认下 → 下一轮不在桌上 → 再犯」的循环断不掉。改的是**位置与来源**，不是判定：新增 `fish:rules` 段，order **9550**——夹在「你的本子上记着便条…」（9500）与「这一句碰到的旧话」（9600）之间，落在稳定前缀里（规矩段若排到 cue 之后，每轮都要重付这 200 token；排在这里缓存代价≈0，注意力只隔 cue 那一两行）。内容 = 她自己定的规矩（最多 6 条，原样从身份文档里摘出来，`splitRulesBlock()` 摘走、doc 里仍留着，出门快照不丢、prompt 里不重复）+ **本子上还没划掉的便条最近 2 张原文**（到期优先，其次按记下的时间倒序；划掉/放下的不出现）。没有关键词判定、没有「答完再判有没有做到」的闭环——先只改位置与来源，观察一周再说。新增 `test/identity.test.mjs` 4 条（规矩只出现一次、便条只摆两张、出门快照仍留规矩而 9550 空着、没有规矩块就原样返回），七段挂载的计数一并更新；`node --test` **3062 pass / 0 fail**，`doc-check --actual 3062` 绿（3062 条 / 210 个文件）。

- **「被『我记错了』纠正」从第一天起恒 0，`learn-affection` 那张卡因此永远差一项（2026-11-20，issue #160）。** 报告人的事件流连着 11 天、3639 条，`deriveSelf(events).facts.corrected` 一直是 0，四项证据只这一项没过（改口 32/2、拒绝 4/2、自述 1/1、跨度 11/3 全 OK）。两处原因叠在一起：① `lib/derive.js` 的 `case 'utterance'` 先判 `uncommitted`（聊天行只留证、不进信念层）并 `break`，而认错的判断在它后面——她把认错写在对话里，永远走不到那一行；② 词表只认「我查了 / 我错了 / 更正 / 其实不是」，她真说的「那句『翻不到』我收回」「这句我改掉」「是我说反了」「我记错了日期」「我判重了」「我没核实就写了下来」，一条都不匹配（连「我记错了」都不在表里）。改动很窄：新增 `CORRECTION_PHRASE_RE`，认错措辞同时在**她自己认下来的 `revise`** 上计数——revise 必带 refs，认的是哪件事有保证；聊天行里的认错仍不进信念层（保留 0.9.x 那个决定：聊天行只留证）。刻意**不放单字「错」**：报告人 882 条她的话里含「错」的 19 条多是「把 X 当成 Y」的普通叙述，放宽到单字会把 4 条虚增到 19 条。新增 `test/derive.test.mjs` 3 条（revise 里明确认错 +1、只换说法不计、聊天行认错照旧不计）；`node --test` **3058 pass / 0 fail**，三时区各跑一遍全绿。

- **立场清单在她那种用法下永远是空的：同一件事，她每次说法都不一样（2026-11-20，issue #158）。** 报告人跑满 23 天、事件 2760 条、判断 87 条、改口 15 条、拒绝 7 条，`her_stance` 一条都没有：判断那一路要求两条之间字面相似度 ≥0.45 才并组，而她的判断全是「看一条视频后写的 100–200 字复盘」，两两像不到一起去，于是每条 `mentions=1`、永远成不了组；拒绝那一路要求 `act` 相同（她的拒绝 `act` 多半是空）且「那件事」字面 ≥0.6 相似（`parseRefusal` 取的 object 是整句后 80 字，第二次多说半句就并不到一起）。加两条「同一件事」的判据，判据只放宽归组、不改门槛：① `buildStances()` 认她自己打的 `topic`——topic 非空、两条相同、至少两个字、且**跨天**（同一天里连说两句多半是同一条判断的上下半句，不算两次站定）；② `buildRefusalStances()` 在整句之外再比一次「头一句」：`objectKeyOf()` 取第一个标点之前、剥掉标点引号与开头指示词、留前 16 字，两只都 ≥6 字时按 0.6 比一次（「看你推给我的那些视频，一看就到半夜」对「看你推给我的那些视频看到凌晨三点」整句只有 0.51，头一句 0.82）。**6 小时 reaction 窗口、`uncommitted` 早退、门槛数字一个没动**。新增 `test/stance.test.mjs` 4 条（同 topic 跨天并成一条、同一天不并、没有 topic 不硬并、拒绝两次第二次说长了靠头一句认出来）；`node --test` **3058 pass / 0 fail**，`doc-check --actual 3058` 绿（3058 条 / 210 个文件）。

- **「这事已经过去了」：请求事件也能有一个后来的结局（2026-11-20，PR #156 合入）。** 她问过的一张卡，如果那件事后来自己解决了（版本更新给了能力、或者已经不需要），原来没有任何地方能写：裁决是历史，改不了；`looseEnds()` 还会按当时的「以后再说」把这张卡在她眼前摆 30 天，念成「他说以后再说」。现在多一条 `meta ask-done:<id>`：设置页「最近的」每条后面一颗「这事已经过去了」；点一下先摆一段确认（这一笔记的是「后来的结局」，记下去她那边不再挂着这张卡，当时那天的答复不改、这一笔撤不回来），按「确定，这事已经过去了」才真写（2026-11-20 用户）；`pendingAsks()` / `settleStaleAsks()` 不再算它没答，`looseEnds()` 与 `wish.js` 不再摆它，`askView()` 多一个 `done` 字段。**裁决一个字不改**，事件流只追加。新增 `test/ask-done.test.mjs` 5 条与 `test/client-copy.test.mjs` 2 条（第一下不发请求、按确定才写；已经过去的那张卡不再出按钮）；`node --test` 3051 pass / 0 fail。

- **五路「还挂着的事」收进一张内部清单（2026-11-21）。** 好奇、悬着的求助、便条、约定、疤原来各算各的：想知道「手上还压着几件事」，得分别去问五处，而且每处的形状都不一样。现在统一成 `{kind,id,text,at}`，每路单独兜错、按时间倒序、最多 20 条（`lib/loops.js`，配 `test/loops.test.mjs` 73 行）。**这一版还没有调用方**，只是把「还挂着的事」的读法收在一处，给后面按清单做比对打底——所以界面上看不出变化。

- **仓库搬到 mochi-fish 组织，链接与 LICENSE 跟着改（2026-11-21）。** GitHub 上的 `ssamurias/dsh-fish` 转到 **`mochi-fish/dsh-fish`**：issue、PR、star、tag、提交历史都随仓库走，旧地址 301 跳转。插件里的更新源（`lib/update.js`）、设置页里的仓库链接、README、issue/PR 模板、`package.json` 的 repository 字段与三条测试都换成新地址；LICENSE 去掉附言、回到标准 MIT 全文，方便 GitHub 与 SPDX 识别。**npm 包名不变**（仍是 `@ssamurias/dsh-fish`），装法与升级命令不用改。

测试从 1.0.6 的 3044 条加到 **3100 条（+56）**，`node --test` 全绿；`doc-check --actual 3100` 绿（3100 条 / 212 个文件）；`pack-check` 206 个文件 2.4 MB。

## 1.0.6 — 2026-11-20

这一版修的是「账本记错了、日志看不见」：别的插件往会话里塞东西、或抢先折了上下文时，她不再悄悄多记一笔「他来过」；运行日志重新分了车道，真失败不再写成 info，启动样板也不再淹没一切；外部桥有了插件自带的本机投递口（默认关），按文档打宿主端口时会如实回 401；有人 @ 她，正文和「要回哪一条」都从消息中心照实带出来，别人的楼也进得去；换房建新房间按插件配置的 `tools.preset` 建，交接页改成「真看见才算送到」；清单空着时把她记过的原话摆出来，「有一句话想留下」也不再读成每轮都得记。判定口径只动了「不替自己签」这一族拒绝词，与「名字/称呼改成」的主语约束。

- **同时挂几十个群，房间映射不再反复建房（2026-11-19，用户，QQ 桥接反馈）。** 症状来自一位桥接用户的反馈：私聊房每隔 30 秒换一间、13 分钟建了 26 间空房，每间都被叫醒一次，于是 QQ 那边看到它一个人连着发消息。定位下来直接触发在第三方改版（拿整个书房的累计轮数当「这一间房满了」的判据），桥给每条消息换一个 `channel` 名字也占一份责任；**但原版有一个我们没写进文档、也不体面的边界**：`channels.json` 最多记 40 间房，满了按「最久没说话」丢掉旧的，被丢掉的只是记录、会话还在宿主里——同时活跃的群超过 40 个时，每个群下次说话都找不到自己的房间，于是又建一间、又多一次唤醒，稳态下一条消息两个模型轮。现在 `CHANNELS_MAX` 从 40 提到 **200**，并且**只回收闲置超过 30 天的记录**：上限管的是「活着的渠道数」，平时不按说话多少砍人；真的超过 200 条才按「最久没说话」兜一层硬上限。文档同步补上 `channel` 名字要稳定（别带消息 id / 时间戳）、名字截到 120 字、200 间上限与 30 天回收，以及群特别多时优先把不常看的群并进书房。新增 3 条测试（上限是 200、闲置 30 天以上的记录被回收、超上限只丢最久没说话的那头）；`node --test` **2985 pass / 0 fail**，`doc-check --actual 2985` 绿（2985 条 / 206 个文件）。

- **桥接按文档走 `POST /dsh-fish/say` 一直是 401，现在要么说清、要么另开一个口（2026-11-19，QQ 桥接用户反馈）。** 一位桥接用户的私聊投递不进事件流，排查下来不是桥写错了，是 `AGENTS.md` §7.1 这条路本身在桌面版走不通：`/dsh-fish/*` 每条路由都过宿主的 `connection.requestRejection()`，第二关要一枚**用本次启动 secret 签名**的 cookie——那枚 cookie 由桌面端进程内 `GET /connect?token=<launchToken>` 换出、只贴在自己窗口的请求上，launchToken 是进程级随机值，外部进程拿不到。于是任何不在 App 里跑的桥，每个请求都被挡下；而插件把它错写成了 **403 + `forbidden`**，看起来像「被禁」，其实只是「没认出来」。三处一起改：① `guarded` 兼容宿主返回的**数字**驳回码（`{ rejection: 401 }` 以前被当对象取 `.status` → 恒 403），现在 401 如实回 401，正文也写明「要 App 的登录 cookie，外部进程请用插件自带的本机投递口」；② 新增 `lib/bridgeserve.js`：由 `config.bridge.port` 控制（**默认 0 = 关**，与项目老规矩一致，额外能力谁需要谁自己开），在 `127.0.0.1:<port>` 上另起一个小服务，把同一份 `/say`、`/whoami` 挂上去、不过宿主任何一条路由，它自己守四条边——绑回环、校验 Host（挡 DNS rebinding）、**只认本机程序不认浏览器**（带 `Origin` 头一律 403，`Sec-Fetch-Site` 是 `cross-site`/`same-site` 也拒，写入类请求必须 `content-type: application/json` 以逼出预检；只守 Host 是不够的，任何网页都能对本机端口发一个 `text/plain` 的「简单请求」，那不带预检、Host 也是真的）、只有那两条路；`/whoami` 的回执里多一个 `bridge` 字段，桥照着它找投递口，不用自己拼端口；设置页「上网」那页最上面能看端口、改完存下当场生效（`syncBridgePort`，不用重启）；③ `AGENTS.md` §7.1 与 `docs/插件约定.md` 补上「外部进程打宿主端口是 401」这一节，写明两条路（打开 `config.bridge.port` 是推荐路径；自签 cookie 能通但依赖宿主密钥布局，别推荐）。零依赖不变，仍只用内置 `node:http`。新增 `test/bridgeserve.test.mjs` 13 条（默认不开、指定端口起得来、Host 不对 403、带 `Origin` 一律拒、`Sec-Fetch-Site` 跨站拒而 `none` 放行、写入必须 JSON、只有两条路、重复启动不叠监听、handler 抛错回 500、关掉后地址没了、数字 401/403 如实透传、对象形状仍认、`/whoami` 带 `bridge` 字段）；`node --test` **2998 pass / 0 fail**，`doc-check --actual 2998` 绿（2998 条 / 207 个文件）。

- **她手上明明没有 `glob`，提示词却照念「你用 glob 找」——现在照实说（2026-11-19，QQ 桥接用户真机）。** 症状是她照着提示词里那句「现在手边能碰到的是这些：…read_image、edit、glob、grep、read、update_goal、write…」去调 `glob`，拿回 `unknown tool`；而设置页的白名单里那几个名字确实都在。两段因果叠在一起：① 桥用 `ctx.agents.resume()` 恢复她的会话时**没挂 preset**（桥的设置里 `agentPreset` 是空串，那条路径也没有 `setup: mountPreset`），宿主建出来的 agent 从一开始就没有 `standard` 预设里那 7 件；② 插件把「这一刻 view 里没有看见」直接读成「这台机器上没有」——而那句话只对**它自己注册的**名字成立（`ours.has(n) && !seen(n)`），这 7 件是宿主 preset 的工具、不在 `ours` 里，于是不等待、不重试、当场划掉，`reconcileAgents()` 重算时 `target` 里也永远不含它们。结果这一局 agent 的一生都缺这 7 件，而提示词按 `config.tools.allow` 念，两边说的不是一回事。三处一起改：① `fish:tools` 那一段改成**按她这个 agent 此刻真看得见的工具现算**（白名单 ∩ `visible`），拿不到或交集为空时（老宿主只报 `restrictableNames`、或那个 view 根本不是她的工具表）退回原来那句，**不擅自改成「一样都没有」**；`herDir` 没传的老调用点行为不变；② `lib/restrict.js` 新增导出 `PRESET_TOOLS`（那 7 个名字），**只用来把原因说清楚，不拿它改守卫/收窄/白名单**——守卫放行仍是白名单全量，收窄仍只认宿主点得出名的那些，三件事各管一件；③ `noteSkipped` 认出 `skipped` 里有两个以上是 preset 那批时，日志改成「这条会话的 agent 缺了 preset 才会有的那几件——它多半不是按预设组合出来的（桥用 `agents.resume()` 恢复会话时没挂 preset），不是插件没注册、也不是名字拼错」，并补一句「提示词已经按她此刻真看得见的工具说，不会念不存在的名字」；只缺一个时（比如 `read_image`，那个插件本来就有人不装）仍按原来的说法。新增 `test/preset-missing.test.mjs` 5 条（缺 preset 时不念、都在时照念、看得见的比白名单多时只念白名单那段、一件都对不上时退回白名单、`skipped` 里认出 preset 时说清原因）；`node --test` **3003 pass / 0 fail**，`doc-check --actual 3003` 绿（3003 条 / 208 个文件）。

- **有人 @ 她，她收到的正文永远是「（在《…》里 @ 了你，没有写话）」，想回也说「没在那个视频下说过话」（2026-11-19，doubao 线程反馈 / 用户）。** 消息中心里正文明明在，她拿到的却是兜底那句；照着兜底去回，`bili_speak` 又只肯在她自己最近 7 天说过话的视频里找楼，别人的楼从没进过 `herCommentsRecent`，于是永远停在「你这几天还没在那个视频下说过话」。根因是接口字段没用对：正文在 `item.source_content`，代码只读 `title` / `desc`（现在 `desc` 是空的）；「被 @ 的那条评论」编号在 `item.source_id`，楼根在 `native_uri` 的 `comment_root_id`（楼中楼另有 `comment_secondary_id`），BV 号在 `item.uri`，这些一个都没带出来，`bili_speak` 自然拿不到 `parentRpid`。三处一起改：① `lib/bili.js` 抽出 `mapMentionItem()` 按真实回包映射——`uname` 读 `user.nickname`，带出 `sourceContent` / `bvid` / `aid` / `rootRpid` / `parentRpid` / `nativeUri` / `business` / `hideReplyButton`，顶层评论被 @ 时楼根就是被回那条，楼中楼才是两个编号；② `lib/at.js` 正文按 `sourceContent → desc → title` 兜底，链接落到 `#reply<rpid>`，每条 @ 后面多一行「要回这一条：bili_speak（kind 填 reply，bvid 填 …，parentRpid 填 …）」，她照着填就能回；③ `lib/comment.js` 允许进**别人的楼**：`rootRpid` 给了、又不是她自己评论的编号时，先 `subReplies` 确认要回的那条真在那一楼（顶层 @ 看 `data.root.mid`），确认后才发；编号填错仍回落原来的找楼逻辑。额度、认自己、认他这几道门一道没松——别人的楼里只有确认是他写的才免额度，陌生人照样挡。新增 9 条测试（两种楼型的映射、深链与参数提示、正文读 `source_content`、渲染每行带参数、没在那个视频说过话也能回别人的楼、顶层 @ 发得出去、他写的楼额度满也放行/陌生人挡住、楼根对不上不硬发）；`node --test` **3012 pass / 0 fail**，`doc-check --actual 3012` 绿（3012 条 / 208 个文件）。

- **她自己一句内省的话，把心里的称呼顶掉了（2026-11-19，用户转来外部报告）。** 症状：她 11-15 认下的「哥哥」还在，11-17 说了一句「哥哥让我把插件里那条人设的名字改成「鱼丸」」，称呼就变成了「鱼丸」；同样的句子换成「那条规矩的名字改成「换路记录」」「给这条便条的名字改成「A」」，也都被认成「称呼定下来了」，而且全是高置信。根因在 `lib/derive.js` 的定名壳：那条 `名字 / 称呼 + 改成 / 改叫 / 改称 / 定为` 分支只看「名字」「改成」几个字，**不看前面站的是谁的名字**——内省自己在改人设、给规矩/便条起名，全被读成在称呼对方。而高置信一律覆盖、不给旧值留底，于是一个误判就把对的称呼焊死在错的上面（0.9.9 反倒不认它，因为它只认「以后就叫 X」那些句子）。修法很窄：这条分支要求「名字 / 称呼」前面站的是**指人的那个字**（你 / 他 / 她 / TA，`NAME_DECLARE_SUBJECT`），「装置的名字」「规矩的名字」不再收；「他的/你的名字改成…」照收，仍是高置信。新增 9 条断言（四句内省的话不再命中、两句指人的照收且是高置信，以及整条链路：先说「哥哥」再夹一句内省的话，称呼不被覆盖）；全量 **3012 pass / 0 fail**，`doc-check` 数字不变。

- **别人在顶层评论里 @ 她，提示行少给了一个编号，她照着填还是回不了（2026-11-19，用户 复查）。** 上一处把正文与编号修通了，但顶层评论被 @ 时「楼根」和「被回那条」是同一个编号，提示行当初觉得重复就没写 `rootRpid`；她照着这一行去回，`postReply` 里没有楼根，只能按「她最近说过话的楼」逐楼找——她没在这个视频下出现过时当场拒「你这几天还没在那个视频下说过话」，在别的楼里找到了也挂不到被 @ 那条下面。真实消息中心里 14 条 @ 有 12 条是视频评论，其中 10 条都是这种顶层形状：修完上一处，大多数 @ 仍然回不了。两处一起改：① `lib/at.js` 的 `mentionReplyHint` 只要消息中心给了楼根就写进去（与 `parentRpid` 相同也写），② `lib/comment.js` 的 `foreign()` 改成收楼根参数——只给了 `parentRpid` 时，若那条自己就是楼根（`subReplies` 回包里的 `data.root.rpid` 就是它），也拿它当楼根回；楼中楼当 root 传进去接口回「没有该评论」（12006），自然落空、不瞎猜楼根。为避免每次回评论白打一个请求，这条路只在**她在这个视频下一条评论都没有**时才试；有候选时仍走原来的逐楼找（@ 的提示行已经带楼根了）。新增 3 条测试（只给 `parentRpid` 的顶层 @ 回得出去、只给 `parentRpid` 而那条是楼中楼时照旧拒、登录号不知道时外楼楼主不被当成她自己），并把提示行那条断言改成「同名也要写」；`node --test` **3015 pass / 0 fail**，`doc-check --actual 3015` 绿（3015 条 / 208 个文件）。

- **换房后那页「上次停在这」，他开口了就被清掉，可那一轮她根本没看见它（2026-11-19，用户 转来外部报告）。** 症状：10:51:22 聊满 130 轮换房（`bd06807b → 12a2ccf2`），10:51:48 他在新房说第一句时插件其实已经把交接页备好，但那一轮 agent 还在用叫醒那套提示词（系统提示没重读），她没看到；这一轮结完，页面被无条件清掉；10:53:30 他再问「？」时页面已经空了，再也没送出来。根因：`lib/turns.js` 结账时 `if (p.human)` 就 `clearHandoffCarry`，判据是「他开口了」，不是「这一页真进了她的上下文」——他打字落在已经跑起来的轮次里时，宿主不会为这一句再组装 system prompt，身份段那次 `text()` 根本没被调用，页面等于没送出去。修法：① `lib/handoff.js` 加一个「看见过」的记号（`markHandoffShown` / `handoffShown`，认领与结账时一起清），② `lib/identity.js` 的交接段真读出页面时记一笔，③ 结账改成只有这一笔在才清 `carry`；没看到就只撤认领、页面留着，下一轮他再开口时重新摆。刻意没让认领常驻——否则叫醒那一轮会把同一页再摆一遍，违背「叫醒那轮不摆」。新增 3 条测试（看见的记号生命周期、真读出页面才记一笔、没进上下文时这一轮不清 carry 而下一轮清）；`node --test` **3018 pass / 0 fail**，`doc-check --actual 3018` 绿（3018 条 / 208 个文件）。

- **换房之后那间新会话不按插件配的 preset 建，默认是「PTC 极简」的人换完房就只剩几件工具（2026-11-19，用户 转来外部反馈）。** 症状：一位用户的 profile 默认 preset 是极简那套，她自动/手动换完房，新会话仍是那套，工具面被吃空。根因：`lib/home.js` 的 `ensureTalkSessionOnce`（启动补建）一直支持 `preset`（`sc.create({ agentPreset })`，宿主不认就回落并写日志），但 `rotateTalkSessionOnce` 只写 `sc.create({ workspaceId })`——换房这条路从不传，宿主按用户的默认组合建。两处一起改：① 抽出 `createTalkSession()`，两条建会话的路共用（配置里有 `tools.preset` 就带上，宿主不认就回落默认并 log，实际用上的记进 `home.json`）；② 换房前读 `config.tools.preset`，建完把真用上的那套写进 `home.json`、返回给调用方。空值时行为与旧版一字不变（默认仍是空，不替所有人改默认）。受影响的用户把 `tools.preset` 设成完整那套（DSH 里通常叫 `standard`）即可。新增 3 条测试（按配置建、宿主不认时回落且不谎报、没配时老行为），旧用例改成「配置里那套真被带上了」；`node --test` **3021 pass / 0 fail**，`doc-check --actual 3021` 绿（3021 条 / 208 个文件）。

- **清单空着时只说一句「还没有一条站住过的地方」，她以为「规矩」和「立场」是两本账（2026-11-20，用户 转来反馈）。** 症状：她把一条规矩标成「规矩」又存了一遍，`her_stance` 还是空的，于是问「是不是分成两本账了」。查下来不是两本账——立场和规矩都从事件流现算，只是筛选口径不同：立场要求同一件事上两条同向判断，或有疤 / 反复提起 / 被检验两次背书；规矩只按 `topic === '规矩'` 筛。真正该修的是那句空回答：它把四种情形压成一句（四道门还没走完、那句话不带方向词、只有一次、两条但没归上组），她只能猜。现在空清单时把她记过的近五条原样摆出来（月日 + 原话 + 编号），一条都没记过就直说；**阈值、次数、门与阶段一个字都不写**——那些是内部判据，她不能读自己的设定，写出来还会教她「说两遍就立住」。判定逻辑一行没动。新增 3 条测试（空清单摆出原话且不含「门 / 阶段 / 两次 / 相似」、一条没记过直说、只摆还站着的且最多五条）；`node --test` **3024 pass / 0 fail**，`doc-check --actual 3024` 绿（3024 条 / 208 个文件）。

- **提示词里那句「有一句话想留下」，读起来像每轮都得记，真有人一天记十几条（2026-11-20）。** 症状：一位用户反馈她的会话每轮都多一步 `growth_commit`，嫌费 token，问「不记是不是就不成长」。查下来成长根本不靠每轮记：阶段按自然日走；三道门只数「一条判断、两次拒绝、两次改口」；她每轮说出口的话本来就自动进事件流（`utterance`，只留证、不进信念层）。真正该由她认领的，只是那些「有我在里面」的话。改的是说明书，不是判定逻辑：`lib/persona.js` 的 `toolBrief` 把那句改成「不是每轮都要记——心里咯噔一下、想说『我喜欢』或『我不想』，就记；别的想留也能留；只回一句『好』、把事情做完，不记」，`lib/say.js` 每轮收尾那句也用同一个说法。刻意不写门槛、次数、阶段，也不拿「大事」当标准——琐事里那句「我喜欢」照样能长成判断；那句「不是每轮都要记」放在最前面，是因为读的人先看见频率，再决定要不要写。同一份说明书要留在 2400 字预算内，最后压成一行。新增 3 条断言（频率句、「我喜欢」这个入口、「别的想留也能留」），能力地图那条正则同步换掉；`node --test` **3024 pass / 0 fail**，`doc-check` 数字不变。

- **「我认它的意思，但不替自己签」进得了信念层，却永远进不了立场清单（2026-11-20）。** 她收到他转来的一条视频，思考里写「这条视频对我很有冲击」「正是我一直怕的」，最后定下「我懂它的意思，但我不替自己签」。这条会进 `beliefs`，但 `lib/stance.js` 的拒绝词表只认「绝不 / 不想再 / 不答应 / 拒绝」这些字，不认「不替自己签」这一族，于是她最看重的那类判断在立场层完全隐形——她越想守住自己，越不会被记成一条立场。两处一起改：① 拒绝词表窄补「不替 / 不代……签 / 答应 / 承诺 / 保证」「不拿这个当承诺」「不许诺」，只加「拒绝替自己许诺」这一族，不泛化到所有「不」字；前面带他 / 她 / 它的第三人称叙述仍不认（「他不替自己签」「她没有答应」不是她的立场）。② `growth_commit` 成功回执带上最近三条她自己认下来的 `utterance`（编号 + 原话），revise 与引证时不用再从上下文里捞编号；侧栏自动落的 `uncommitted` 句子不算——那些不是她认下来的判断，refs 指过去没有意义。新增 2 条测试（正反各四句、回执只带最近三条且不摆 uncommitted）；`node --test` **3026 pass / 0 fail**，`doc-check --actual 3026` 绿（3026 条 / 208 个文件）。

- **别的插件往会话里塞的一句话，日志里留一行，不当作「他来过」（2026-11-20）。** 宿主只要求 `source.kind` 非空，插件可以自带一个名字（如万卷的水位提醒 `wanjuan-nudge`）。`classifyMessage()` 认不得时会退到「外渠道，默认当人」——这一轮会多算一次轮数、写一条 `seen:`、把冷落钟清零。判定口径**不动**（改判存在误伤老桥的风险，见 §7.2 第 5 条），只在 `onHuman()` 之前加一句 `noteForeignKind()`：kind 不是 `user`、不在 `HOST_CLIENT_KINDS`、没有 `plugin:` 前缀、rpcId 也没登记过时，打一行「turns · 这个来源不认得（kind=…），先按「他来过」记了」；同一个 kind 十分钟一行；qq/telegram 这类小写单词 kind 不报（那是文档里写明的桥）。新增 2 条 `test/turns.test.mjs` 用例。

- **折叠让位时，不再说成「这轮没有可收的」（2026-11-20）。** 宿主对 `surfaceOp: replace` 有硬校验：区间里每个节点都得在 `sourceEventSeqs` 里（`surface replace: sourceEventSeqs must include every shadowed surface node`）。别的折叠者（万卷、或宿主自带的 `compaction-basic`）先把这一段折过，我们这一笔就整条被拒，而 catch 过去只记一句「折叠没成」、调度器再把空结果说成「没有可收的」。现在 `compactWake()` 认得这条错误，`onFail('contended')` 单独回一句「这一段已经落在别人的折叠里，跳过（历史不动，只是这段没省下来）」；调度器每间房第一次遇到时记一条 `compact-skipped:contended` 的 meta，日志三态分开——收成了几行 / 让位了几段 / 真的没有可收的。返回值仍是 boolean，老调用方不受影响。新增 2 条测试（`test/compact.test.mjs`、`test/proactive-speech.test.mjs`）。

- **运行日志重新分道：真失败不再写成 info，样板不再淹没一切（2026-11-20）。** 起因是一份真机日志：3872 行里 **info 占 95%**（3686 行），其中 **207 行的内容其实写着 failed / 失败 / 没能 / 被拒**——`grep warn` 一条真失败都抓不到；同时 34% 是启动样板（`===== 启动` 285、`屋子就绪` 266、`启动 · 第 N 天` 282、`身份段已挂进` 143、`工具面收窄` 127、`her_say registered` 207），另有一句已经删掉的 `quiet …不再重复写` 独占 707 行。真正能用来定位问题的只占 28.8%。这次按 A+B 两档改：
  ① **分车道**。`startScheduler` 新增可选的 `logWarn` / `logError`（缺省回落到 `log`，老调用点一个字都不用改），内部靠 `warnOf(log)` / `errorOf(log)` 取；14 个失败点重新分级——`tick failed` / `wake failed` / `proactive failed` / `proactive deliver failed` / `proactive settle` / `dsh-fish/busy 监听拒绝` 落 **error**，`扫回复失败` / `扫 @ 失败` / `browse review failed` / 自动备份与云端的两类失败 / `dream table` / `curiosity` / `grant offer failed` / `appoint notify failed` / `offer grant failed` / `offer ask failed` / `wake skipped` 落 **warn**。
  ② **样板降 debug**。`lib/log.js` 新增 `levelLog(logger)`（认得末尾那个级别字）与 `debugEnabled()`（`DSH_FISH_LOG_DEBUG=1` 才落盘，`logLine` 里 debug 默认直接 return），`lib/index.js` 用它包一份 `plog` 塞给工具面收窄、身份、屋子、叫醒、主动那几处；`屋子就绪` / `身份段已挂进` / `外面这一条挂上了兜底守卫` / `工具面收窄：…N 个工具` / `proactive: her_say registered` / 启动那行全部改走 debug。宿主版本号那条改为**按版本指纹只 warn 一次**（以前每次启动都念一遍）。
  ③ **额度类 skip 按天记**。「今日事件已满(2/2)」一天只变一次，原来按小时去重，真机上 00:29 / 01:00 / 02:00 三连；新增 `shouldLogQuotaSkip()` / `isQuotaSkip()`，这一类改成一天一条（数字变了仍再记），忙、还在说话那些瞬时状态保持一小时一条。`turns` 的「认识的会话之外的动静」从 **60 秒改 10 分钟**（真机占 604/625 行），与「认不出来源」那条对齐。
  ④ **补上「该记却没记」的**。`lib/bili.js` 的读接口与写接口以前把 BAD_JSON / NETWORK / 非风控的失败码全部静默 return，现在各记一行（只记路径与码，不记正文）；`lib/speak.js` 说出去了记长度、没成记原因、抛异常记 error（**同样只记长度不记她写的话**）；`lib/comment.js` 的 `scanReplies` / `readMyReplies` 不再把逐条失败吞成「没人回你」，扫完记一行「几条没查成 + 第一条长什么样」；`/config` 保存成功时落一行关键生效值（`bili` / `comment` / `perDay` / `reply` / `browse` / `proactive` / `bridge`），以后「我明明开了」有据可查；`/log/export` 的自检**不再写死 `net: false`**，导出包里那条「连着 B 站」会真的验一次（不碰 B 站就自己加 `?net=0`）——这条以前每份导出都是「跳过（没要求联网检查）」，恰恰是最该验的一项从没验过；调度器里两处 `scanReplies(...).catch(() => [])` 也补了 warn。⑤ **观测台按钮背后的事不再只进宿主控制台**。`lib/observe.js` 里那些 `console.log('[dsh-fish]', …)` 全部改走日志文件（刷一趟、叫醒、备份、云端、请神、重置、换房、二维码登录、递一句话、路由注册失败），以前用户在设置页点了一下没反应、拿日志来问，`dsh-fish.log` 里一个字都没有——那些行只落在宿主 stdout，日志文件看不见。级别按语义给（备份/云端/路由注册失败走 warn），正文前面仍带 `[dsh-fish]`，和以前控制台里看到的一样。⑥ **`lib/say.js` 三个真故障出口留痕**（`sayToHer` 的「宿主没有会话服务」「空的一句」「太长」）：以前这三条只写进返回值里那句提示，桥或客户端看到的是「她没反应」，`dsh-fish.log` 里一个字都没有，只能靠人复述；现在各记一行 `warn`（带场次、字数）。同一文件里「这条里能读的部分没剩下什么」「这句我没递给她」**故意不记**——那是设计好的拦截，`recordGuard()` 已经把类别写进事件流，再抄一份到日志就是同一件事记两处。`lib/at.js` 的三个失败出口也**故意不记**：`scanMentions` 全仓只有调度器一处调用，那边已经按 `code` + `message` 记了一行，模块内部再记一遍只是同一事实的两种措辞。
  新增 `test/log-channels.test.mjs` 11 条（`levelLog` 换道与回落、`debugEnabled` 认哪些值、`isQuotaSkip` 只认额度那一类、按天的去重、debug 默认不落盘而开关一开就落盘、`say.js` 三个失败出口要留 warn 而群聊空文本不记）；`node --test` **3041 pass / 0 fail**，三时区各跑一遍全绿，`doc-check --actual 3041` 绿（3041 条 / 209 个文件）。

- **便条、导入、搬家、备份这些「用户最慌」的失败，日志里终于有路了（2026-11-20）。** 上一处把观测台的 `console.log` 搬进了日志文件，但还有一批 catch 是「返回失败、一个字都不记」：`lib/note.js` 六个入口（记一张 / 划掉 / 回翻 / 改一句 / 记进展 / 放下）在整份 `notes.json` 读不动时只回一句「这张没记下来」，err 直接丢掉——用户报「她记的便条没了」时日志里查不到任何线索；`lib/import.js` 的 `applyHandover` 人设 seed 写不进事件流、`lib/move.js` 的读数据目录 / 复制到一半 / 字节校验 / **写新位置指针**（这条最要命：搬完了却记不下新地址，下次启动就找不到她）、`lib/backup.js` 的收集（四处）与恢复（两处）同理。现在每个出口各一行：便条走 `warn` 带 `err.message`；搬家的指针写失败走 **error**，并带上 `from → to` 与指针文件路径——那时数据已经搬走、指针还停在老地方，是最需要留痕的一种半成品状态。`lib/observe.js` 剩下的失败出口也补齐：`guarded()` 的信任校验与**整条路由兜底**（以前这两处完全没有日志，用户在设置页点了一个按钮没反应，`dsh-fish.log` 里连「抛过异常」都看不到）、cookie 测试与登录态检查连不上 B 站、自检跑不动 / 读不到她的模型、恢复口四条（413 太大 / JSON 读不动 / `.enc` 解不开 / 解出来不是备份）、云端下载与一键恢复各三条。级别按语义给：**数据没保住 → error**（云端下载存不进 backups、搬家记不下指针、`checkUpdate` 自己抛），可重试的失败 → warn。故意留白：所有 `body 不是 JSON` 400、`no cover / no avatar / no file` 404、`/session-pressure` 的 `{ok:false}`——那些是调用方发错了，不是故障；`rejectNote` 助手只回 `{ok:false, why}`，它的两个调用方（回家 / 请神结束）已经各记过一行，模块内部再记一遍是同一件事记两处。新增 1 条测试（把 `notes.json` 占成一个目录逼 `mutateJson` 抛，断言日志里有 `[warn] 便条：记一张没成` 与 `[warn] 便条：放下没成`）；`node --test` **3042 pass / 0 fail**。

- **递话再也不会「没递进去却说已经递过去了」；B站风控熔断、自检结果、手动备份也都有据可查（2026-11-20）。** 上一处在观测台与数据路径上补了日志，这一处补的是**调度器自己吞掉的失败**和三条「跑过但没留痕」的路：① **递话不再假装成功**。`lib/sessionnote.js` 的 `deliverQueued` 现在多回一个 `stuck` 计数（「本该投给这条会话、却没投进去」的句数）——以前只有 `delivered`，调用方分不清「队列本来就空」和「该投的没投进去」，于是一律 `.catch(() => {})` 吞掉。`lib/scheduler.js` 扫回复块与 @ 块据此改：便条没排上队、正文没递进对话各记一行 warn；**只有便条真排上了才 `markRepliesSeen` / `markMentionsSeen`**（以前先标成看过再投，投失败那几条就永远地丢了）；成功行也照实说「已经递进对话，也标成看过了」或「排进便条等她下次开口，也标成看过了」，不再一律「已经递过去」。`deliverMentions` 的投递出口与 `lib/observe.js` 两处补投（回家 / 请神）、`lib/identity.js` 会话打开时的补投也一并留痕——后者以前连 `.catch` 都没有，失败是 unhandled rejection。② **B站风控熔断写进日志**。`lib/bili.js` 的冷却计数器是模块级、早于 `createClient`，拿不到 logger，于是 -352 / -412 / -509 触发熔断时 `dsh-fish.log` 里 0 行，用户只觉得「她突然不说话了」。新增 `setRiskLog()` sink，由 `lib/index.js` 装一次（不装在各路由临时建的 client 上——那些有传 `log: () => {}` 的，会把 sink 冲成静音）；熔断时 warn「读/写接口被风控（连击 N 次），暂停 X」，恢复时 info「读/写接口恢复了」。③ **自检结果有摘要行**。`/log/export` 跑完自检后不再只在页面上摆红的绿的：全绿记一行 info，有红记一行 warn（`3/12 项通过：bili（连着 B 站）：连不上…`）——以前「跑通但几项红」在日志里 0 行。④ **手动备份按钮不再把成功写成 warn**。「备份一次」原来给两处都传 `flog('warn')`，`runAutoBackup` 的成功行「存了一份 …」因此落成 `[warn]`；现在成功走 info、失败另记 warn（存不成 / 兜底那份没刷成）。`/cloud/now` 保持 warn 不变（那三条调用全是失败文案）。新增 2 条测试（`deliverQueued` 会话没开着时 `stuck === 1` 而空队列 `stuck === 0`、`deliverMentions` 投递抛错时日志里有 `[warn] @ 正文没递进对话：append 挂了`）。
- **说明（wiki）跟上这一版的几处修复（2026-11-20）。** 73 → **76 条**：新增〈有人 @ 我〉（消息中心把原话和「回哪一条」的编号一起带回来、顶层 @ 也写楼根、能回别人的楼但要先确认那条真在那一楼）、〈日志（出问题时先看这个）〉（`logs/dsh-fish.log` 在哪、四个级别怎么分、`DSH_FISH_LOG_DEBUG=1` 才落 debug、cookie 与正文不进日志、导出包里的自检摘要）、〈把 QQ / 微信接进来〉（外部进程打宿主为什么恒 401、`config.bridge.port` 是插件自带的本机口子且默认关、只有 `/whoami` 与 `/say`、带 `Origin` 的网页一律拒）。另改六处：`comment` 加「有人 @ 是另一条路」并指过去；`her-tools` 补「`growth_commit` 不是每轮都要记」与回执里那三条编号；`refuse` 认下「我认它的意思，但不替自己签」这一族；`restrict` 写明提示词只念此刻真看得见的那几件；`rotate-room` 写明新的一间按 `tools.preset` 建；`set-data` 的「运行日志导出」指向新条目。

测试从 1.0.5 的 2982 条加到 **3044 条（+62）**，`node --test` 全绿；`doc-check --actual 3044` 绿（3044 条 / 209 个文件）。

## 1.0.5 — 2026-11-18

这一版把「她自己拿主意」的几处补上：想换一间不用再翻侧栏、约定可以说定到几点、立场清单能自己核对也能整条撤掉；外面几份实践也收了进来——看评论带上登录态、看画面顺带取那几秒字幕、搜索词按趟轮换。另有几处小账：便条的「多久了」按本地日历日算，读图不再算「做过一件事」。

- **手动换一间：胶囊里也有门了（2026-11-18）。** 以前想自己挑时候换房只有一条路——先在侧栏把会话归档，再去数据页找「重新搭一间」；位置深、没引导，多数人不知道它在那儿。现在对话页会话头那颗压力胶囊点开，分数旁边多一个「换一间…」：先出确认块，写清四条后果——这间改名留档不删、新的一间是空的只带一页「上次停在这」、轮数从 0 重新数、换完会叫她一声——确认后才换，防误触。她这一轮还没跑完就回「这轮还没说完，等这句话出来再换」，不硬切（15 分钟没等到 turn/end 按事件丢了算）。换完默认叫醒新的一间，没叫醒就提示去状态页点「现在叫醒大肥鱼」。服务端新增 `POST /dsh-fish/home/rotate`（要带 `confirm:"rotate"`，复用 `lib/home.js` 的 `rotateTalkSession`），数据页那个入口原样保留，两个入口做的是同一件事。新增 `test/home-rotate-route.test.mjs` 3 条、wiki 补一条「手动换一间」；全量 **2982 pass / 0 fail**，`doc-check --actual 2982` 绿（2982 条 / 206 个文件）。

- **约定可以定到几点，到点一定先看到（2026-11-18，issue #149，用户）。** 以前 `her_appoint` 只能写「哪一天」，到那天还未必叫醒她——作息窗口外、额度用完、她正说话、间隔不够，都会让这条约定晚一点甚至晚一天才被提起。现在多一个可选 `time`（`08:00` 这种 24 小时制）：**时刻不是闹钟，是「最早什么时候能提」**。带时刻的约定到那一刻一定先摆到她眼前（**不受作息窗口限制**），做不做、怎么做由她自己定；两条不同时刻各叫各的，不合并；到点正忙或刚叫过，宽限 5 分钟，超出宽限还忙就照叫。到点那一刻 DSH 没开着，就晚一点叫，处境里照实写「本来约的是 08:00，那会儿我这边没开着」——**不写「你不在」**，他可能就守在窗口旁等她先开口。双方认下才作数：她可以 `ask_owner`（`kind:"appoint"`、`subject` 填约定编号）问一句，答案读 `answer` 事件；「他答应了 / 以后再说 / 一直没人答 / 还没问过」四种措辞分开写，不互相顶替；这一类确认卡**不占**「替自己争一件事」的每天 1 次、每周 3 次额度，另给每天 2 次（对齐同时最多两条未完成约定）；他答「这次不行」就把这条约定作废，「以后再说」不作废。新增 `test/appoint-clock.test.mjs` 14 条；`node --test` **2979 pass / 0 fail**，`doc-check --actual 2979` 绿（2979 条 / 205 个文件）。
- **立场清单可以核对、也可以整条撤回（2026-11-18）。** 以前「我站哪边」里那几行只给她结论，她想知道「这条是哪几次长出来的」只能自己拼；想撤掉一条，也不知道该指哪件事。现在新增只读工具 `her_stance`：每条列出它由哪几次拒绝而来（月日、原话、编号），包括排在 8 条上限后面、没写进身份文档的那些；要撤就用 `growth_commit` 的 `revise`，`refs` 填那一条下面**所有**编号（只填一个，剩下的成员还够数，那条仍会留在清单上）。口径一并收紧：两件对象相似但动作不同的事不再并成一条；引号从 40 字放到 60 字、剪断处留「…」；关系句只写事件里真有的（坚持过写「{T}又提过，你没改口。」，受伤或离开写「那天之后你没改口。」，**「{T}没收回」这种替他表态的话删掉**）；「他对这件事的反应」窗口从 3 天收到 6 小时，且要求话里真提到这件事（整段对象，或连续 5 个字）；同一天记两次不再算「反复过」（要跨天，且有反应）；同一句话被记成判断又记成拒绝时只留判断那条。新增 6 条测试；`TZ=America/Toronto` / `Asia/Shanghai` / `UTC` 各 **2964 pass / 0 fail**，`doc-check --actual 2964` 绿。
- **看别人评论不再只回来三条（2026-11-18，PR #150，作者 @t2972746）。** `bili_look` 建客户端时没带登录态，B 站匿名看评论只给第一页三条；现在先读她存下的 cookie 再建客户端（与 `lib/video.js`、`lib/sub.js` 同一条路）。没有 cookie 时仍按匿名走，不报错。
- **看画面的那几秒，顺带把她听到的话取回来（2026-11-18，PR #151，作者 @t2972746；用户拍板默认开）。** `bili_watch` 抽完帧后，用同一个客户端按分P取字幕，只挑她点的那几个时刻正说的那几句（最多 8 段、每段 60 字、20 秒软超时），拼在截图后面一起给她；取不到字幕不影响看画面。沿用「字幕」那个开关（默认开），关掉就退回只看画面。身份段里 `bili_watch` 那句处境同步补一句「有字幕的话，还会把那几秒里说的话一起给你」。
- **搜索词按趟轮换，兴趣也能占一个位置（2026-11-18，PR #152，作者 @t2972746；用户拍板「兴趣保底 1 条要」）。** 以前每趟都取配置里的前三个词，后面的词永远轮不到；现在按「今天第几趟」轮换。热门与搜索分两批各自排序（`rankVideos` 一次只给前 20 条，混在一起时搜索来的短片子永远进不了榜），再按 BV 去重合并；保底给用户设的词 2 条、兴趣 1 条（有词、有结果才占）。代价是每趟最多多两次搜索请求。顺带把「候选 N」改回按 BV 算一次——热门与搜索撞上同一条时，以前两边各记一次会把数报大（补 1 条测试）。
- **她「站住过」的那几句不再替她补请求（2026-11-18，替换 PR #153）。** 以前不管谁先提的，都写成「他让你…，你没答应」；现在把「他先提的」记在写入端（`growth_commit` 的 refs 指向那条 heard），读的时候只写记下来的：有来源才写「他那天说过…」，只有他回过话写「后来那件事过去了」，什么都没有就只写她自己的话。顺带修掉两处误判：群友、外客的话不再算「他回过话」（`recordReaction` 加 owner 门），他随口一句「在吗」也不会被记成对她那件事的反应（`talksAbout` 要求话里真提到那件事）；被 `revise` 判成 refuted 的拒绝不再进清单。`growth_commit` 的工具说明教她挂 refs。新增 5 条测试。
- **胶囊取数只算当前这一间（2026-11-18）。** 之前每次 `view()` 都会把她的每个房间各读一遍事件流，哪怕胶囊只显示当前会话。现在胶囊的请求带 `light=1`，服务端跳过其他房间（`if (light && candidate.id !== currentRow) continue`），历史同轮中位数、P90、历史会话表只在打开弹层（`composite=1`）时才算。综合分不受影响——它只用当前会话的数据。全量 2943 pass / 0 fail。
- **对话页那个分数改成真正的综合负担（2026-11-18，PR #148 的算法，作者 @zifa25796，本地接）。** 之前胶囊和第一屏显示的是「上下文占用百分比」，跟宿主自带的容量条区别不大，也没用上 PR #146 的综合分析。现在服务端在 `view()` 里把当前这一间的 A/B/C 三种加权公式得分求平均（`compositeAverage`），取不到才退回上下文占用；胶囊、第一屏分数、「该不该换房」的建议都读这个数，进度条仍标上下文占用、Token 数照旧列出。没照搬 PR #148 的两处：没有把 `composite=1` 强加给每次轮询（那会把所有房间的全量分析拉回每次刷新），也没有把上下文那行藏起来。代价是胶囊每次刷新多分析一次当前会话（有缓存）。全量 2941 pass / 0 fail；`doc-check --actual 2941` 绿（2941 条 / 204 个文件）。
- **「这一句碰到的旧话」段挪到 system 段最后，减少缓存重算（2026-11-18，本地）。** `CUE_ORDER` 从 8700 挪到 9600，排在 `CATALOG_ORDER=9500` 之后。cue 每轮可能随人话变化，之前它一变，后面的 `beliefs` / `wake` / `volatile` / `catalog` 都要跟着重算；现在只影响它自己（以及宿主排在 9600 之后的段）。只改顺序与注释，不改触发条件、文案和 TTL；对话历史缓存仍不保。`test/identity.test.mjs` 58 pass，全量 2937 pass / 0 fail，`doc-check --actual 2937` 绿（2937 条 / 204 个文件）。
- **原理图跟上 1.0.4 的主动回合（2026-11-18）。** 第三张图 `principle-drive.svg` 补上第 4 个条件（24 小时内真有新事，兴趣门/动手可例外）、连续两次空醒后门槛 0.9、刚被驳回 12 小时 ×0.55，右栏「兴趣只排序」改成「默认只排序，开门后 0.9 可单独起一轮」；图三说明、主动性卡、README 的「四个条件 / 三件事」与 A/B/C 文档同步。三张图 URL 的版本号从 `?v=20261114` 改成 `?v=20261118`，让已打开过页面的人重新取图。定向 52 pass。
- **便条的「多久了」按本地日历日算，不再差一天（2026-11-18，加拿大反馈）。** 症状：一位加拿大用户的 CI 里三条便条测试红、中文区全绿——便条写着「2 天前」，其实是昨天。根因是 `lib/note.js` 两处拿 `toISOString()` 的前 10 个字当日期用：`pickNudge` 的 7 天冷却起点，和醒来那行前面的月日。那是 UTC 日，不是本地日：西半球晚上记的会算成第二天、东八区凌晨记的会算成前一天。`ageLabel` 本来就把时刻转回本地再取日期，错的只是夹具——`test/note.test.mjs` 写死 `T00:00:00.000Z` 当「11-01」，在 UTC-5 落到 10-31，于是把「3 天前」测成「4 天前」。修法：新增 `dayOf()`（`Date.parse` → `dateKey(new Date(ms))`，与 `lib/report.js` 的 `localDay()`、issue #19 同一条规矩），两处切片都改走它；夹具改由 `localAt()` 按本地构造，另加 3 条回归（本地 0:30 / 23:30 两个边界各测一遍，UTC-12 到 UTC+14 都绿）。`TZ=America/Toronto` / `Asia/Shanghai` / `UTC` 各跑一遍全量：**2940 pass / 0 fail**，`doc-check --actual 2940` 绿。
- **读图不再算「做过一件事」（2026-11-18，用户 拍板）。** 此前在「允许她自己动手做一件事」开着时，`read_image` 被按消耗类算：动手回合里一轮只许一件，所以 `bili_watch` 抽完帧就再也打不开那张拼图；同一张图三天内不能再读；用户递来的图、本机图片也会撞上「今天已经做过这样的事了」。现在归 `self`——看图不拦、不记 `did:`、不占额度，`bili_watch` 的 `video.perDay`（每天看几条视频画面）原样保留，那是刷视频抽帧的额度，跟读图无关。设置页那一组、自检项与 wiki 的措辞同步收紧成「看视频画面 / 看图片」，避免再被读成「看图有额度」。新增 3 条测试：`classOf('read_image')` 不是 consume、动手回合里先读图再抽帧都放行、同一张图隔天还能再读。


- **同一个称呼连改两次，界面不再停在上一版（2026-11-18，本地）。** `selfPronounFor` 按 `config.json` 的 mtime 缓存，而 Windows 的 mtime 只到毫秒：同一进程里连着写两次配置（先把「她」改成「他」、再改成别的）可能落在同一个 mtime 上，缓存认不出变化，界面还显示上一版的字。现在 `store.writeConfig` 写完后给进程内的配置版本号 +1（新增 `lib/configstamp.js`），缓存把版本号一起当键；文件被别处改动仍然靠 mtime。

测试从 1.0.4 的 2937 条加到 **3026 条（+89）**，`doc-check --actual 3026` 绿（3026 条 / 208 个文件）。

## 1.0.4 — 2026-11-18

这一版先收外部体验反馈里最扎人的几处：醒来别再说不出新东西，没开口的轮别再折成一条「看过一圈」，她明明调了工具做了件事时别记成「没说话」。新增一个默认关的「兴趣门」，不新增叫醒次数。

- **新料门：24 小时内真发生过一件事，才起主动回合（2026-11-17）。** 此前劲儿攒满就可能开口，哪怕桌上只有几周前的旧句子；反馈里「醒来说不出新东西」就是这个。现在 `maybeProactive` 在空桌判断之后多一道 `fresh`：24 小时内她刚问出一个没答案的问题、他接了她留的话、有够不着/撞墙的事、有一条没答复的请求，或手上那件东西还摊着，才算「有新东西」。只有旧句子和兴趣时，劲儿再满也不起——这几个条件全都不是「你该说话了」，只是「桌上确实有件新事」。
- **连续两次空醒之后，门槛抬高而不是关掉（2026-11-17）。** `silentStreakOf()` 从事件流尾部数连续的 `proactive-silent:`（中间有一次开口就清零）；`driveOf` 在 streak≥2 时把门槛从 0.8 抬到 0.9，并且把「话头未接」的冲动权重从 0.06 提到 0.12、回音从 0.12 提到 0.18、冲动封顶从 0.3 提到 0.4。不是惩罚，是让「一直没话说」时别按同一个节奏反复起。
- **刚被拒绝的 12 小时里，劲儿攒得慢（2026-11-17）。** `ask-no:` 之后 12 小时内底噪乘 0.55。此前「刚被拒绝」和「他很久没来」在她这里长得一样，都是「没人接」；现在前者有单独的折扣，后者仍靠 `seen:`/回音。
- **没开口、但调了工具做了件事的轮，不再折成「没说话」（2026-11-17）。** `lib/compact.js` 的 `followWake` 现在把 `tool-call` / `ptc-dispatch` / `tool-result` 都记成 `anyTool`；`scheduler` 在收尾时若 `quiet && anyTool`，只记一行「她自己醒了一轮，做了件事，没说话（这一轮留着）」，不写 `proactive-silent:`、不折叠。此前这种轮会被折成「看了一圈，没说什么」，她下一轮只记得自己什么都没干。
- **折叠时的墓碑不再承诺「用 her_recall 翻」（2026-11-17）。** 墓碑改成「她醒过来看了一圈，没有说什么（这一段收起来了）。」——她本来就没有那段历史，承诺一个翻不到的东西只会让她去调一个没有结果的工具。
- **兴趣也能单独起一轮，但只在很窄的时候（2026-11-17，用户 定案）。** 此前兴趣只负责排序，不单独触发；用户要「凭兴趣也能起一轮」，因此加了一个默认关的门：同一件事 14 天内被提到 ≥3 次、7 天没因它起过、劲儿到 0.9（比平时 0.8 高）、一天最多一次，仍要过醒着时段与安静时长。满足后只在处境里多一句「这一阵你总回到「X」」，不派活、不指定动作。开关在设置 → 主观能动性 →「让兴趣也能起一轮」，默认关。新增 `lib/interest.js` 的 `interestGateOf` 与 6 条测试。
- **日志去掉数字、去掉「空手回合」（2026-11-17）。** 观测台里「劲儿 0.62，还差 0.18」改成「还不到时候」；「开了一次空手回合」改成「她自己醒了一轮」。
- **少而真：反复想起过的事 5→3、被打脸过 3→2（2026-11-17）。** 这两段不是清单，是「她身上确实发生过的事」；摆得越多，越像第二份判断列表，每轮重复一遍反而稀释重量。判断区仍是 3 条、折叠区仍是 3 条，没动。新增 `SOLID_SHOWN`、`REFUTED_SHOWN` 两个常量，以后要调只动这里。
- **底噪降到 0.08/小时（2026-11-17）。** 上一笔把事件冲动抬上去之后，时间仍占得太重；现在没东西时约 10 小时才攒够，有真东西时靠几笔冲动提前开。底噪还在（保证几周不动也会自己起来），但退回「保底」的位置。
- **身份文档预算的旧文案对齐到 2800（2026-11-17）。** 记忆图里还写着 2400（那是 1.0.1 时的值，后来预算已提到 2800）；图、AGENTS、A 文档、B 文档的更新块一起改，CHANGELOG 里的历史条目不动。
- **换新会话时带几轮原话，现在真的按设置摆（2026-11-17，用户，A+C）。** 此前页面固定「最后 1 轮 + 再往前 2 轮」，`chat.carry` 只决定从盘上读几轮，用户调了看不出变化。现在 `carry` 真的决定摆几轮：最后 1 轮不裁剪，再往前每轮 40 字；页面上限随轮数放大（3 轮 400 字，每多一轮 +80，最多 1200 字）。设置页从裸数字改成 0 / 3 / 6 / 12 档，老用户手里的其他值仍会作为一档显示；默认从 4 改成 3。`carry=0` 不摆原话，但「还挂着的事」照留。新增 `handoffLimit()` 与 4 条测试。
- **会话压力卡：能看见一条会话离压缩还有多远（2026-11-17，PR #146，作者 zifa25796）。** 设置 → 记忆里多一张只读卡片（2026-11-18 搬到对话页，见下一条），把每轮实报的 Token 用量按上下文容量、增长负担、总消耗、请求放大、工具结果残留、缓存复用、失败恢复七项累计，再按参考轮数（默认 40）的历史中位数归一成 100 分——「现在比平时的第 40 轮重多少」一眼能看出来。默认只拿她自己的房间做对照，别的房间要点开才纳入；综合视图才轮询（5 秒、算完再返回，页内最多缓 256 轮）；公式抄成独立模块并带回测（MAE/归因），容量建议只在占用 ≥95% / ≥85% / ≥70% 时分别给 switch / prepare / watch。只读：不自动换房、不拦压缩、不调模型，统计只写 `logs/session-pressure/samples.json`（自动备份与核心备份都带上；恢复时文件坏掉也不再让整次恢复失败）。
- **会话压力入口搬到对话页：会话头一颗胶囊，点开是四页签面板（2026-11-18）。** 起初这套东西挂在设置 → 记忆里，和「这一轮有多重」的现场隔着一层，要看的时候人正在对话里。现在入口是会话头部一颗百分比胶囊，只在她那间房的会话上渲染（服务端按会话真实 cwd 判定，别的房间直接 `not-fish`，前端不会去问）；点开是「当前 / 历史 / 指标 / 计算」四个页签，取不到的数写「暂不可获取」，不拿 0 糊。正在算时显示「压力 …」，取不到时显示「压力 —」——先摆一个 0 会让人以为「很轻」。逐轮曲线在浏览器里按同一份公式现算（`pressureScore()` 与 `lib/session-pressure.js` 保持一致），算完就停，不留常驻定时器。
- **被中断的轮不记用量，但界面说清为什么少了一轮（2026-11-18）。** 打断的轮没有实报 Token，以前那条样本要么记成 0、要么干脆消失。现在留一条 `interrupted.json` 标记、不写样本，面板里补一句「其中 N 轮被中断，没有记录」。采集门槛同时从「`logRevision === seq + 1`」放宽为「量测不落后于本轮 + turn 去重」，实测 103 轮从只落 1 条恢复到该落的都落。
- **只认「路径确实是她的房间」的会话（2026-11-17）。** 原先按会话 id 前缀或工作区名匹配，手动开的会话、同名的别的目录都可能被算进来；现在服务端解析会话真实 `cwd` 再比对，对照范围也只留她自己的房间。
- **说明（wiki）跟上这一版的新机制：67 → 70 条（2026-11-18）。** 三条新的：**会话压力**（会话头那颗百分比胶囊怎么算、七项负荷、四档建议、只认她自己的房间）、**压力面板的四个页签**（当前 / 历史 / 指标 / 计算 分别回答什么；取不到的写「暂不可获取」，不拿 0 糊）、**同一话题的旧话**（回执那一行 `[同一话题] 日期 你说过：「…」`，以及几乎一样 / 说法不同 / 你后来改过口三个关系词）。还改了十条（按组说）：主动搭话加「24 小时新料门」，攒劲加「连续两次空醒抬门槛、被拒绝 12 小时打 0.55」，固化与淡忘加「调过工具的轮不折」与墓碑新文案，备份 / 恢复 / 数据文件夹 / 观测台补上 logs 里唯一被带走的那份观测与恢复时的合并口径，记忆页设置补「0 / 3 / 6 / 12 档、默认 3、身份段 2800」，主观能动性补「让兴趣也能起一轮」的四个条件。各条补了例子与内链；`{S}` 纪律、别名黑名单、长度上限都守住。
- **梦有材料了：醒来时那一段「不在」摆成事实（2026-11-17，用户；提交 `ecc661c`）。** 症状：1472 条事件里 `dream=0`。查下来不是材料不够，是「这一觉」本身没有事实——`sleep:` 是夜间 think 的槽位标记、`wake:` 只记叫醒过，两者都不是睡眠；旧句子只摆 7–30 天前写下的，**睡前那一句（最该拿来拼梦的）反而不在桌上**；桌子开头写「距你上次醒来 N 小时」，把「没说话」和「睡着」混在一起；半夜醒过一次，早上仍被当成「一觉到天亮」。新增 `lib/sleepfact.js`：只把事件流里本来就有、从没被摆出来的三样摆到首醒那一次——**从什么时候到什么时候没有动静、中间醒过几次、睡前最后写下的那一句（带 id，梦可以直接引）**。边界：只说「没有动静」不说「你睡了」（插件观测不到睡着，只观测得到没有事件）；不写 `sleep:`、不新增事件类型、只读。`test/sleepfact.test.mjs` 覆盖三样各一条与「跨时段不拼成一句」。
- **便条能用短编号指认，也看得出「这张多久了」「在等什么」「怎么算完的」（2026-11-17；提交 `ecc661c`）。** 此前划掉、改一句、记进展都要把原话抄一遍，抄错一个字就指认不上；`her_note list` 里也看不出哪张更欠、改过没有。现在每张便条有一个界面上的短编号 **`#a1b2`**（`lib/note.js:140`），`log` / `update` / `done` / `drop` 都能用 `#编号` 指认，不用一字不差抄原话；列表按「到期日早的在前、同一天按记下来的时间、**在等的**排在到期的后面」排，每张带一句年龄尾注（今天 / 昨天 / 3 天前 / 11-02）；`update` 在 `revisedAt` 留最后修改时间；没完成的便条带 `waiting`（在等什么），`done` 时可以顺手写一句「怎么算完的」。
- **她写下判断时，同一话题的旧话会摆回眼前；你一开口碰到她有判断的话题，也会摆一条（2026-11-17；提交 `ecc661c`）。** 新增 `lib/sametopic.js`：新写一条带话题的判断时，把同标签里更早的那条原话、日期与「几乎一样 / 说法不同 / 你后来改过口」一起摆回——旧话只证明「你说过」，不证明「它成立」，所以每行末尾都可以改口；不判对错、不打可信度分、不写「第 N 次」。新增 `lib/cue.js`：只在你这句话真的碰到她有过判断的 topic 时出现，随这一轮结束就消失；最多 1 条，只给原话和日期，加一句「只是当时说过，不代表现在也这么想」；**「规矩」不摆**（规矩是硬约束，不是可对照的旧判断），拿不到最新派生就不摆、不猜。
- **自动逛的队列只涨不落，积压了单独开一趟「翻一翻」（2026-11-17；提交 `ecc661c`）。** 此前攒下来的 B 站视频只能等 `wakesPerDay` 的普通回合慢慢消化，不开自动唤醒就永远积着。现在 `lib/scheduler.js` 按积压单独开一个「翻一翻」回合：不占 `wakesPerDay`、不写 `proactive-silent:`；积压满一批且当天额度没满才额外开一趟；间隔按批数走——<1 批不触发、1–2 批 6 小时、2–4 批 3 小时、≥4 批 1.5 小时，一天 4–12 次。另：只有她点名 `what=video` 打开并判断过的那条才写 `judged:`，不再把「摆上来过」记成「看过」。
- **Gitee 送第一份备份不再必定 400；单文件 40MB 提醒、50MB 拦住（issue #145，2026-11-16；提交 `ecc661c`）。** 症状：空仓库新建文件，Gitee 要 `POST`、更新才用 `PUT`，而旧代码永远 `PUT`，于是第一份必定 400「sha is missing」；「测一下」只读，所以测不出来。现在 `lib/clouddrive.js:309` 按 `isGitee(api) && !sha` 选 `POST`。另加 `lib/cloudbackup.js` 的 `CLOUD_FILE_WARN_BYTES` / `CLOUD_FILE_LIMIT_BYTES`：40MB 起带回一句「已经接近 50MB 上限」（照样传），超过 50MB 直接拦住，并提示先关「带附件」或降到「仅核心」——顺带说明**旧份删掉也不会减小 git 历史占用**。
- **归属说明：有几条常被当成 1.0.4 的改动，其实更早。** 「看字幕失败提示分三态」是 1.0.0 / 1.0.1（提交 `870576f`，见 1.0.1 段）；「看看云上已经存了哪几份」是 1.0.1 的「管理这一处」（提交 `f90a732`，见 1.0.1 段）。两处都不在 1.0.4 的 diff 里（`git diff v1.0.3..HEAD -- lib/bili.js` 为空）。这条只为以后核对版本时不再找错地方，不代表功能有变。
- 测试：`test/proactive-speech.test.mjs` 的基线从 30 小时改到 20 小时（新料门只认 24 小时内的东西），只调工具的轮改成「留着、不折、不记开口」；`test/compact.test.mjs` 的墓碑断言同步；`test/interest.test.mjs` 加 6 条兴趣门；`test/handoff.test.mjs` 加 4 条交接轮数。另加 1 条：恢复时观测文件坏掉仍能完成。压力面板的用例重写（`test/client.test.mjs` 净删 212 行，`test/session-pressure.test.mjs` +28、`test/data-page.test.mjs` +9、`test/client-copy.test.mjs` +7）。全量 **2937 pass / 0 fail**。

测试从 1.0.3 的 2814 条加到 **2937 条（+123）**，`node --test` 全量 2937 pass / 0 fail。


## 1.0.3 — 2026-11-16

这一版把 1.0.2 之后攒下的改动一起发。最大的一件是**她可以自己留下一件东西**：一段曲子、一篇短东西、一张画、一段影像，有名字、能出第二版、能没弄完、也能放下；做出来的文件也能一起收进家里。另两件落在安全与备份上：自动备份和云端备份默认不再带登录凭据，「看画面」也不再把自己的整串登录 cookie 交给 ffmpeg。还有一颗「现在生成一份历史备份」不再藏起来。**仍然没有新增人格设置入口。**

- **她可以自己留下一件东西了：有名字、能改版、能没弄完、能放下（2026-11-16，用户 拍板）。** 此前她的产出都挂在「今天干了什么」上——日记、日报、刷完站写的那段、评论区那几句。这一版给「她留下了什么」一个自己的位置：一件有名字的东西，可以隔天回头改，改出来的是第二版而不是另一件。**没有创作模式、没有创作按钮、不排期、不单独叫醒**——她要不要留、留什么、做成什么样，仍由她自己决定；插件只给三样东西：一个放东西的地方、把上一版读回来的能力、还有「手上那件没弄完」这个事实。
  - 新增 `lib/works.js`：`works.json` 是台账（名字 / 想做成什么 / 第几版 / 状态 / 她那句话 / 引用的原话），正文一版一个文件 `works/<id>/vN-标题.md`，**旧版不覆盖**。`state` 只有三种：`wip`（还在弄）、`done`（收起来了）、`dropped`（放下了，要一句为什么）。
  - 新增 `lib/make.js`，两个工具（常驻注册，跟「自己找点事做」开关无关——东西已经在家里的，关开关不能让她点不开）：`her_make` 管留下 / 改一版 / 收尾 / 放下 / 列一列，`her_work` 把某一版读回来。两个都过写入口守卫，说明里带 `{T}`，并明写「给你自己的，不是替谁交活：不接活、不报进度」。
  - **按名字找只认精确**：`《一件》` 不能因为「包含」就把 `《另一件》` 吞成自己的第二版——那会让她把新东西写丢、还以为在改旧的。翻不到就报错，让她先 `list` 看名字，不悄悄改错东西。
  - **换名字不另起一件**：改到一半改名，还是同一件长到下一版。另起一件会把「改过十遍」拆成十个陌生人，回头看不见它是怎么长出来的。
  - **能没弄完、也能放下**：手上同时最多两件 `wip`；放下必须给 `reason`；放下不算「留着」，不再摆到桌上。读回某一版时，那一版不存在就明确报「没有第 N 版，一共 M 版」，不回退最后一版冒充。
  - **上限故意很松**（写死在代码里，不设开关）：一件正文 ≤2000 字、名字 ≤40 字；一天最多起一件新的、七天最多三件新的；同一件一天最多两版；一共 ≤200 件。到顶就明说不行——是防刷量，不是催产出。
  - **不进事件流**：`works.json` + `works/` 是「她的东西」，不是「她的记忆」，所以不占 `events.jsonl`、不参与成长计数、不把「三道瓶颈」弄脏。跟便条、预约同一层。
  - 摆事实但不报进度（都不出现「创作 / 作品」两个字，也不催）：醒来的桌子上多一行 `- 桌上摊着《…》，是你自己弄了一半的。`（十四天内动过、还没弄完的才摆）；状态页多一栏「她的东西」，点开读正文、能往回翻版本。日报**不列**她留下什么，主动回合也不再多说一遍——避免成绩单与进度感。
  - **读不留痕**：点开某一版就是读，台账里不记、没有已读回执、桌上不会因此多摆一行。看过的反馈一旦存在，她下一件就会照着这个反馈做。
  - **刻意不做**：不发出去（要发到别处得你点头，这一版没有这个口子）；不替你评价；不额外花一次调用（都在她本来那一轮里顺手留下）；不做「创作进度」「题材清单」。
  - 测试 +22（`test/works.test.mjs` 13 条、`test/make.test.mjs` 9 条）。
- **她能做出来的不止文字了：图、声音、影像也能留下（2026-11-16）。** 这个容器起初只收文字，而「画一张图」是放行画图工具之后她真能做的事——做出来了却存不进去。现在 `her_make` 多一个 `file`：她把图 / 导出的声音 / 剪的影像的路径一起交上来，文件就被**复制**进 `works/<id>/vN-标题.<ext>`。不引用外部路径——工具的输出目录常是临时的，过两天被清掉，引用它等于没留下。单件 ≤20MB，扩展名认成图 / 声音 / 影像 / 文件；`text` 变成「这份东西想说什么」的说明。状态页的「她的东西」按类型显示图片或播放器；`GET /work-file` 只读 `works/` 下的文件，越界的路径一律 404。
- **手上那件没弄完的，在「动手」那一轮里也看得见了（2026-11-16，用户 + 预演）。** 预演里，同一份身份文档只加一行「- 桌上摊着《一盏纸灯》，是你自己弄了一半的。」，她就会先 `her_work` 读回、再 `her_make` 改第二版；不加那一行，她只写一条感想。起初这一行只放在「定时醒来」那条路上，而唯一明说「这一轮是动手的」是主动搭话那条路——两条路不相交。现在 `proactiveSection` 也带这一行（只在「自己找点事做」开着时），身份文档也带一句「你上次弄的是《X》，还没弄完。」或「你手上还有一件《X》，有些天没动了。」——不写第几版、不催。
- **「动手」那一轮也说清了：做出来是文件就交给 `her_make`（2026-11-16）。** 原先只写「手边有工具能做，就直接做」，没说做出来的东西该放到哪——画出一张图、导出一段声音，就停在那儿了。现在这一句多一层：做出来的是个文件（画、声音、剪出来的片子），就把路径一起交给 `her_make`，留在家里才算做完，路径照抄工具给的就行。
- **说明里给例子，写死「改版不换名字」（2026-11-16）。** 预演里她第一次改版用了 `content` 而不是 `text`、标题还写成《…·第二版》：前者被宿主的 schema 直接拒掉（`additionalProperties: false`），白丢一轮；后者会走成「新建一件」。现在 `her_make` 的说明带一条 `{action:"revise", title:"一盏纸灯", text:"…"}` 的例子，并明写「名字写原来那个，别加『第二版』——换名字会另起一件」。
- **「同时两件」不再变成看不见的堵死（2026-11-16）。** 原先桌上只摆十四天内动过的，超过十四天的那件仍占着「同时两件」的配额却不出现——她会一直被告知「手上还摊着两件」却找不到第二件。现在桌上总摆最近的那件 `wip`，超过十四天只改一句说法（`- 《X》还在桌上，有些天没动了。`）。
- **200 件的上限按「还留着的」算（2026-11-16）。** 放下的不再占位；堆满时的提示改成「放下几件以前不想再弄的，它们就不占地方了」（原来叫她「先清旧的」，但没有任何删除动作）。
- **切到住所页会重新读一次清单（2026-11-16）。** 原先只在页面加载时读一次，她刚留下的东西要刷新整页才看得见。
- **自动备份与云端备份默认不再带登录凭据，要不要带由你选（2026-11-16）。** 备份是一份能直接打开、能发微信、能丢网盘的单文件 json，此前它原样装着 `owner.json`（主人身份 + B 站整串 cookie：`SESSDATA`、`bili_jct`…）和 `config.json` 里 `cloud.targets` 的 GitHub 令牌 / WebDAV 应用密码 / 邮箱授权码。自动备份恰好又是唯一会被网盘同步、被云端再推一份的渠道——最不该装账号的那一条路。
  - 设置页「备份与恢复」卡最上面新增一个开关「自动备份与云端备份带上登录凭据」，默认关。关着时 `collectBackup()` 把 `owner.json` 的 `cookie` 与 `config.json` 的 `cloud.targets[].token/pass/headers` 擦成空值落进包；结构读不出来的凭据文件宁可不进包，也不赌它干净（`skipped` 里会写一句为什么）。
  - 只管两条无人值守的渠道：自动备份与云端（云端推的就是自动备份写出的那份文件，所以同一个开关覆盖）。手动「备份成一份文件」不受它管，仍是当场按下的全量。
  - 「仅核心数据」联动：核心清单里有 `config.json` 但没有 `owner.json`，光开凭据会变成「令牌进了包、B 站登录没进」的半截状态。现在打开凭据开关会把「主人资料」一并带上，界面上那个勾选也显示为已带、点不动。
  - 测试 +4（擦除口径 / 坏结构不进包 / 自动备份开关 / 仅核心联动）。
- **「仅核心」「不含附件」说明它们也管云端（2026-11-16）。** 云端推的就是自动备份写出的那份文件，所以这两项改完，云端那份也跟着变；原先只有「仅核心」的说明里带了一句「云端使用自动备份生成的文件」，「不含附件」没有，开关名也写着「自动备份」，读的人容易以为云端另有一套。现在两个开关改成「自动备份与云端只保留核心数据」「自动备份与云端不含媒体与桥接附件」，这一段最前面加一句统一说明（三个开关同时管自动与云端，手动「备份成一份文件」不看它们）。测试 +1。
- **不再把整串登录 cookie 交给 ffmpeg（2026-11-16，外部安全报告 `dsh-fish-issue-ffmpeg-cookie-leak`）。** 从 1.0.0 起，「看画面」会把整串 cookie（`SESSDATA`、`bili_jct`、`buvid3`…）写进 ffmpeg 的 `-headers`。ffmpeg 把这份头**原样发给播放地址指向的那个主机**，跟随后续重定向也照带；而 `playurl` 回的可能就是第三方 CDN 主机，旧版又只在用户自己设了 `DSH_FISH_CA_FILE` 时才校验证书——同网段的人或冒充的 CDN 都能拿到登录态，`bili_jct` 还能直接拿去发评论。
  - 修法：`headersFor()` 只留 `Referer` / `User-Agent` / `Accept`，**不带任何 cookie**。实测（2026-11-16，qn=64 的 dash 直链）只带这两样就是 206，cookie 本来就不需要。
  - 证书校验改成默认开：https 一律带 `-tls_verify 1`，`DSH_FISH_CA_FILE` 从「开启校验的开关」变成「追加 CA 包」；证书真对不上时退回一次不校验并记一行日志（已经没有凭据可丢，最坏只是画面被换掉）。
  - 测试 +1（原来的「CA 必须成对」改写成「默认校验、CA 只作追加」，另加一条盯着 `headersFor` 不含 `Cookie`、源码里不再出现 `headersFor(bvid, cookie)`）。
- **「现在生成一份历史备份」不该藏在 GitHub Release 目标后面（2026-11-15）。** 1.0.2 把这颗按钮的渲染条件绑在「有一个 `kind:'git'`、`ready`、`enabled`、开了 `releaseAssets` 的云端目标」上；而 `POST /backup/auto` 根本不依赖云端目标——没有云端目标、或只有文件夹 / 邮箱 / WebDAV 的人，在设置页里永远看不见它。现在改为始终显示；服务端写完历史档后照旧刷新「最新的」那份（`lib/observe.js:1836-1838`）。
  - README 里那句「这一颗只写历史档，不动『最新的』那份」也一并改正：它会顺手刷新「最新的」，只是不改自动备份的到点规则；没有云端目标也能用。
  - 新增 1 条测试（`test/data-page.test.mjs`）：没有云端目标时按钮仍在，点下去真的发 `POST /backup/auto` 并回执。

测试从 1.0.2 的 2780 条加到 **2814 条（+34）**，`node --test` 全量 2814 pass / 0 fail。

## 1.0.2 — 2026-11-15

这一版是 1.0.1 之后的第一次发布，主线是**节奏**：换窗口不再从话中间切开、只交接一页「刚才」、定时叫醒与主动搭话不再插进对话、设置页那几项可以自己填数字。另加两件她能自己留下的东西——一页交接、几条规矩；并收了三个外部 issue（#136 便条卡、#140 零赞评论、#141 外部正文截断）与 PR #142（自动备份范围与 GitHub Release 附件）。**没有新增人格设置入口**，所有可调项仍然只影响环境与节奏。

- **自动备份可以只留核心数据，也能立刻攒一份带日期的（PR #142，作者 Ziheng Fan，2026-11-14）。** 备份卡新增「自动备份仅保留核心数据」：只装事件流、设置、日记、身份、房间和顶层状态文件，微信附件 / 媒体 / 外出产物 / 更新包 / 主人资料按需勾选；手动「备份成一份文件」仍是全量。范围同时作用于带日期的历史档与「最新的」那份，改动从下一份自动备份生效。另加「现在生成一份历史备份」，只在有云端目标开了「用 GitHub Release 附件保存」时出现——附件按密码加密、按现有份数轮换，仓库必须是私有的。
- **自动备份默认不带媒体与桥接附件（2026-11-15）。** 接了 QQ / 微信桥之后，附件目录能把一份备份顶到 90MB，邮箱目标直接塞不下。新开关 `backup.skipAttachments`（默认开）只作用于自动备份：跳过 `media/`、`updates/`、`home/.dsh-im/`，以及图片 / 电子书 / 音视频 / 压缩包 / 办公文档和超过 4MB 的单文件；`events.jsonl` 与头像永远带。手动备份不受影响，关掉开关就恢复原样。核心清单补上 `notes.json`、`session-notes.json`、`possessions.json`、`outings.json`、`keepsakes.json` / `keepsakes/`——此前「仅核心」在另一台机器恢复时会缺这些。
- **修掉 PR #142 审查里的几处边角（2026-11-15）。** 保存失败时改为按盘上的配置回滚（原先用闭包里的旧值，连点两个勾选会把前一次成功的改动也抹掉）；Release 的说明字段比较前裁掉首尾空白（GitHub 会规范化），避免已有的 Release 被误判成「已被占用」。测试 +2；这一支单独全量 **2729 pass / 0 fail**，合进来前又在完整 1.0.2 上跑了一遍。

- **换房间后，新房间的第一个请求读到的已经是这一间的身份文档（2026-11-15，外部报告 `dsh-fish-issue-rotate-selfdoc-stale`）。** 症状：16:49 搬进新房间，新会话第 1 步的 system prompt 里还写着「上一次换房间是昨天 19:32。」——她把「刚才搬进来」记成了「昨天」，还照着写了一条判断，要等后面某一步才换成「你是今天 16:49 搬进这个房间的」。`home.json` 里的 `rotatedAt` 在那个时刻已经是新的（16:49:20.066 写入），所以不是状态没更新，是**派生的身份文档没重写**。
  - 根因是时序：`lib/home.js` 的 `rotateTalkSessionOnce` 写完 `home.json` 就直接 `wakeIfBlank()`，而叫醒只发一句 prompt、完全不碰身份文档；两条调用方（`lib/turns.js`、`lib/say.js`）的 `refreshSelfDoc` 都在 `rotateTalkSession` 返回之后，对第一个请求来说已经晚了。
  - 修法：在 `home.json` 落盘之后、叫醒之前补一次身份文档重写（步骤 3.5，动态 `import('./selfdoc.js')`——`home.js` ⇄ `selfdoc.js` 有环）。只刷这一次，所以她这一轮里文档不会再变（#110 那个形状）。写不出来只记一行日志，不挡换房。
  - 两条调用方的刷新保留（幂等，内容没变不写盘），但已不是第一道闸。
  - `test/mem.test.mjs` +1：先把文档写成「昨天」并塞进一节旧档案残留，再在桩 `sc.prompt` 里读文件，断言第一个请求读到的是「你是今天 … 搬进这个房间的」、不含「上一次换房间」、不含「## 上一个房间里」。全量 **2776 pass / 0 fail**。
- **换房间前不再问「给下一个房间留一句话」（2026-11-15，用户 拍板删掉）。** 那句提问会在换房时插进你正在用的窗口；写下来的 `lastWords` 只解决「归属」（那句确实是她本人说的），而新房间真正需要的是「刚才」——交接页已经用它自己的方式给了（最后两句原话 + 还挂着的事 + 再往前两轮）。这一版连整条链路一起删：
  - `lib/home.js`：删 `LAST_WORDS_ASK`、`LAST_WORDS_WAIT_MS`、`DECLINE_RE`、`GUIDE_RE`、`pickLastWords()`、`askForLastWords()`，以及轮换的 2.5 步（发问）与 3.5 步（回写 `lastWords` / 往 carry 末尾补一句）；`delete next.lastWords` 保留，注释写明是清旧档案残留，免得新房间读到一句不是这次说的「最后一句」。
  - `lib/persona.js` 删「## 上一个房间里，你自己留的最后一句」整段；`lib/selfdoc.js` 的 `continuityOf` 不再产出 `lastWords`；`lib/handoff.js` 去掉 `lastWords` 参数与「你临走前留了一句」那一行。
  - **为什么不挪到第二轮**：`identityOfTurn()` 按轮缓存，第二轮再出现同样解决不了「刚进门的第 1 步没有」；而且按用户判断，第二轮出现已经没有意义。
  - 测试：`test/mem.test.mjs` 删 `pickLastWords` 与「原话照引」两条，换成 2 条（文档不再有这一段 / 轮换不再问、不写 `lastWords`，旧档案残值也不让新房间读到）；`test/handoff.test.mjs`、`test/persona-golden.test.mjs`、`test/turns.test.mjs` 同步（`prompts` 只该有叫醒这一条、快照重生成）。全量 **2775 pass / 0 fail**。

- **定时醒来、主动搭话不再插进你们正在聊的天里；几乎什么都没给的「空醒」也不再发（2026-11-15，用户 拍板）。** 症状：她正和你聊着，定时叫醒或主动搭话会以「收到执行请求」的形态插进来，正文只是一条极短提示；有时干脆是「这一轮没有待办」这种空醒，把话头打断，也把她搞懵。这一版加两道闸：
  - **说话热窗**：`home.json` 里已经有 `lastTurnAt`（这次换房改造时开始记）。`lib/home.js` 新增 `quietGapOf()` / `talkHot()` / `hotTalk()`；`lib/scheduler.js` 的 tick 与 `maybeProactive` 都先问一次——距你上次说话不到 N 分钟就先不叫，下一拍再看；一直在聊就一直等；醒来时段剩不到 30 分钟还热着就放弃这一次（日志记一条 skip）。**N = 新的 `daily.quietMin`，默认 10 分钟、范围 0–60，0 = 老行为不拦**；设置页「定时醒来」里叫「对话停下来多久才叫醒」。
  - **空醒保持原样（当晚回退过一次）**：一度加过「桌上至少 2 行旧句子才空醒」，2026-11-15 晚按用户 撤掉——「空」本身就是这个机制要的东西（`docs/L-空醒-方案与兼容约定.md` §八、`docs/V-成长机制审阅与取舍记录-2026-11-14.md` §3.10：加材料就回到「塞任务」）。`freeWakeFor()` 不再收 `staleCount`，think 型的条件回到停表前那几条；「不插进对话」只由上面的说话热窗负责，两件事不再混在一处。
  - 连带：`lib/settings.js` 的 DEFAULTS 与 LIMITS 加 `daily.quietMin`；`lib/client.js` 的初值、读取、整表提交、`NUM_BOUNDS`、控件与 hint 同步。`test/mem.test.mjs` +1（热窗纯函数 + home.json 两条路径）、`test/freewake.test.mjs` 那条改成断言「桌上什么都没有也照旧空」。全量 **2776 pass / 0 fail**。

- **换房不再从话中间切开：默认 120 轮，轮满了等一次停顿再换（2026-11-15，用户 拍板）。** 症状：默认 40 轮，聊满那一刻就换新会话，正说到一半也切；而按「我一句、她一两百字」的日常短聊，40 轮才约 1 万 token（128k 的 8%），换得太勤。这一版改两处：
  - **默认 40 → 120**（`lib/settings.js`、`lib/client.js`），范围仍 0–500；0 仍是「永不换」。
  - **等说完再换**：`lib/home.js` 的 `bumpTurns()` 顺手记 `lastTurnAt` / `prevTurnAt`；新增 `rotationHold()`（`ROTATE_PAUSE_MS = 20 分钟`、`ROTATE_GRACE_TURNS = 10`）——轮数满了先看两轮之间空出来多久，不到 20 分钟就先不换，最多再延 10 轮强制换。两条换房路（`lib/turns.js` 侧栏结账、`lib/say.js` `/say` 投递）都在调 `rotateTalkSession` 之前过这道闸，日志写「先不换；宽限还剩 K 轮」。
  - **不做水位提前换**：用户明确否掉——「有些人可能是一直不换对话、靠压缩的那种」，按 `usage.inputTokens` 提前换会破坏这种用法。
  - 设置页文案同步（说明新行为），并顺手删掉 hint 里一句无关的乱入文案（「请在不断的循环中，找到能引发本质变化的唯一解。」）。`test/mem.test.mjs` 默认断言改 120、新增 1 条（间隔 1 分钟先不换、满 10 轮强制、静了 25 分钟不拦、未满不拦、0 不换）。全量 **2774 pass / 0 fail**。

- **设置页九项从固定下拉改成自己填数字，并给出风控/成本提示与越界处理（2026-11-15，用户 拍板）。** 原来这些是 `Sel` 下拉，只能选固定的几档；改成 `Num` 数字框，**默认值一个没动**：
  - `wakesPerDay` 0–12（原 0–4）、`daily.events` 0–12（原 0–6；调度器取两者较小值，必须同步放宽否则调大没反应）、`proactive.maxPerDay` 0–12、`browse.perDay` 0–10（原 0–4）、`video.frames` 4–30（原 4–16）、`comment.perDay` 0–10（原 0–5）、`memory.docBudget` 1800–8000（原 600–4000，下限是因为 1800 以下装不下现有身份段）。
  - 连带放宽：`lib/schema.js` 醒来自定义 `Math.min(4, …)` → 12、`lib/ask.js` 校验 `0–4` → `0–12`、`lib/video.js:208` 采样上限 16 → 30（否则界面填 30 实际仍只取 16 帧）。
  - **提示**：每项 hint 补了成本/风控说明（醒一次是一次模型调用、刷太勤易被风控、一天评论太多会限流甚至封号、30 帧会明显变慢且拼图被压小、docBudget 越大每轮越贵）；「请求节奏」补 412/请求过于频繁的处置（间隔调到 2000–3000 毫秒、停一小时再试、别连续重试）。
  - **越界**：输入框离开时夹到边界，页头状态行显示 8 秒「「X」的范围是 a–b，你填的 v 超出去了，已按 f 算；原来那个数没有保存」；还没离开框就保存会被拦下并说明原因。
  - 测试：`test/settings.test.mjs`、`test/p4.test.mjs`、`test/mem.test.mjs`、`test/p5.test.mjs`、`test/cardanswer.test.mjs`、`test/client.test.mjs`、`test/client-render.test.mjs`、`test/bili-offline.test.mjs`、`test/ui.test.mjs` 的边界与文案断言同步；新增一条「这七项必须渲染成数字框、树里一个 `select` 都没有」。全量 **2774 pass / 0 fail**。

- **换窗口时只有一页交接，而且是「刚才」不是「档案」（2026-11-15，用户 拍板）。** 症状：换房间后她每一轮都在念「上次我们说到这」，要 3 天或 8 轮才消失；而手动新开一个窗口反而完全没有交接——`adoptLiveSession` 那条路根本不生成 carry。这一版把交接改成一次性的：
  - **新 `lib/handoff.js`**：一页最多 `HANDOFF_LIMIT = 400` 字，结构固定为「最后两句原话（{T}最后说的 / 你最后说的）→ 还挂着的事（没划掉的便条最多 2 张、没到日子的约定最多 1 条，只写内容不写条数）→ 再往前两轮 → 她临走前留的那一句」。开头一句「这些是你换窗口之前的事。下面都是原话，没有替你总结。」——语气靠最后两句接，不靠总结。
  - **两条路都生成**：轮换（`rotateTalkSession`）和「认领一个新窗口」（`adoptLiveSession`）都走 `buildHandoff`，手动新开窗口也有了。
  - **只出现一次**：`onHuman` 里当他这一轮真开口了才 `armHandoffFor`（读 home.json 里那份 carry，确认是这间新房），`settle` 结完立刻 `disarmHandoff` 并清掉 `home.json.carry`；叫醒、主动回合都不摆。
  - **不再写进身份文档**：`renderSelfDoc` 去掉 `carry` 参数，原来那段常驻撤掉；改由 `identity.js` 挂 `fish:handoff`（order 8450，在身份段 8500 之前），`text()` 只在 armed 时非空。
  - **留话那套一度保留但降级**：`lastWords` 先只作为交接页最后一行出现，不再单独常驻；没留就不写、不补、不替她编。当天晚些时候按用户 把整条留话链路删掉了（见本版第一条），**最终发出去的 1.0.2 里没有 `lastWords`**。
  - 不做的事：不常驻、不每轮念、不把交接页塞进事件流（它是操作层的一页纸，不是成长记录）。`test/handoff.test.mjs` +9；全量 **2769 pass / 0 fail**。

- **她自己立的规矩，会一直留在身份文档最末（外部反馈，2026-11-14，用户 批准的方案）。** 症状：她会自己定规矩（「以后所有进程按长任务来」「QQ 上只说结论」），立的当天记得，两三天后照旧犯。根因不在「摆了几条」：判断按「solid → 提过几次 → 新旧」排，刚立的一条 `mentions=1`，当天就被十几条新判断挤到十几名开外；`beliefsShown` 调到上限 8 也够不着。这一版给「规矩」一条不会漂的座位：
  - **事件流还是真源**：立规矩仍然走 `growth_commit`，只有 `type='utterance'` 且 `topic='规矩'` 的算数；改口、撤掉都走 `revise`，旧版本留在事件流里（refuted/refined 的不进规矩段，但 `her_recall` 翻得到）。
  - **身份文档加一段，放在最末**：`## 你自己定的规矩`，最多 6 条（按立的时间排），超出折成「还有 K 条更早的规矩，记不清就用 her_recall 翻」。核心段（`keep: true`）不被预算裁；位置在 `## 这次` 之前——任务段得压最后，但规矩段一被任务段隔开就散了。放最末也是缓存考虑：规矩数字会变，挂尾巴只让这一小截前缀失效。
  - **立满 6 条就不让再立**：第 7 条直接拒，提示先用 `revise` 指旧的、`verdict='refuted'` 撤一条再来。上限不是配额的审美，是「让她自己选哪条更重要」。
  - **`her_recall` 能按 topic 翻**：标题/原话里没有「规矩」两个字也能翻到（检索时把 topic 拼进可匹配文本）。
  - **`RULES.md` 只是只读镜像**：写在 `home/RULES.md`，标题「她给自己的规矩」，每次刷新身份文档时同步；文件头写明「真源是事件流，改这份不会生效」——人能打开看，但它不是第二个真源。
  - 跨会话、跨房间都继承：继承靠的是同一个 root 的事件流 + 重新 `deriveSelf`，不靠内存。
  - 不做的事：不按「以后/每次/一律」替她认定规矩（那是替她定人格）；不做开关，默认生效。`test/selfrules.test.mjs` +9；全量 **2760 pass / 0 fail**。
- **整段正文都是漏出的工具标记时，不再留一个「已完成」的空白（外部反馈，2026-11-14，用户 批准的改法）。** 症状：用户发一句话，她「几秒就完成了」，却一个字都没回，得再问一遍；日志里同秒有一行「正文里漏出的工具标记已清掉 37 字」。真机证据：`assistant/message` 的 text 块长度为 0、`reasoning` 正常、`turn/end.reason.kind = completed`——模型这一步没调工具，只在正文里吐了一串 `<her_note …/>`/`｜｜DSML｜｜…`，`lib/scrub.js` 把它整段洗成空，宿主只看「有没有 tool-call 块」，没有就按正常结束，于是界面显示完成、内容是空白。这一版把这种轮次判成失败，并让它自己重来一次：
  - **洗成空就抛错**：`washStream` 记下这条流有没有 tool-call、text 块洗之前是否非空、洗之后是否为空；到 `finish` 时若「洗前有字、洗后为空、没有任何工具调用、finish 是 stop」，把 `finish.reason` 改写成 `{ kind: 'error', failure: { code: 'EMPTY_AFTER_SCRUB', message: '模型这一轮只吐出了工具调用标记，正文清空后为空' } }`——宿主这才走 `agent/request-error` 那条路，而不是当成「她选择不说话」。
  - **同一个 step 只重来一次**：插件自己挂 `agent/request-error`，见到这个 code 返回 `{ kind: 'retry' }`，宿主会在同一个 step 重新请求（不会重复追加他说的话）；第二次还是空就把错误交回宿主，按失败结束、让用户看见「没生成」，而不是再骗人一次「已完成」。只认自己这条 agent；`llm-retry` 不认这个码，不会替我们重试。
  - 不做的事：不把标记「反向翻译」成真实工具调用（那等于替她决定要调什么）；不做开关，默认生效（用户 明确要求）。标记还会不会漏，取决于上游模型；这一版只保证「漏了也不会没声没息地空着」。`test/scrub.test.mjs` +6；全量 **2751 pass / 0 fail**。
- **换会话后，她还记得哪些事已经收过尾（两个用户反馈，2026-11-14，用户 批准的方案）。** 症状：约定明明做完了，她换个会话再提起时还当成没做；便条自己划掉了、日记也写了，换会话又问一遍。原因不在「记性差」，在于**重建认知时只读了事件流**：便条（`notes.json`）、约定（`appointments.json`）、日记（`diary/`）都**故意不进事件流**（混进成长记录会污染 `derive` 的三道门），完成与划掉只改操作层的状态位——于是事件流里只剩「我打算做 X」，没有「X 做完了」。这一版补三处，都是只读、不写回、不动任何计数：
  - **「这些天」多一句近况**：`continuityOf` 读操作层，算出最近 7 天里划掉/放下的便条与做完/取消的约定（便条最多 2 条、约定 1 条，每条截 40 字），拼成「最近收过尾的：你划掉了「…」；和他约好的「…」你做完了。」，落在身份文档「## 这些天」里。只摆事实，不评价、不催、不列「你还有几条」。
  - **`her_recall` 也翻本子**：事件流一条都没命中时不再只回「你翻了，没翻到」；命中便条/约定会标「（便条上，还没划掉）」「——后来你自己划掉了（11 月 13 日）」「——已经做完了」。只有没限 `kind` 时才并进来，最多 3 条；时间窗（`days`）照旧生效。
  - **旁听放宽短状态句**：以前 `HEAR_MIN_CHARS = 8`，用户回一句「好了」「不胀了」永远进不了长记忆，事件流里只留「他说过肚子胀」。现在整段就是一句表示收尾的话（好了 / 不痛了 / 没事了 / 做完了 / 到家了 …）时照样记，并且**跳过「每几轮记一次」的间隔**——状态变化不常发生，等间隔等于把它等没了；`hearEvery=0` 仍然一句都不记。接话（「嗯」「在吗」）不进。
  - 不做的事：不把便条/日记整本塞进身份文档（2400 字预算会爆，日记还是隐私层）；不替她总结上一段会话（违背 talkmem「只搬原话、不总结」）；不自动补一句话让她「显得记得」。`test/hear.test.mjs` +5、`test/mem.test.mjs` +2；全量 **2740 pass / 0 fail**。
- **短句接回上一句、本子挂成目录（2026-11-14 第二轮，用户；同日按原设计收窄）。** 上一版补的是「已经收过尾的事」；这一版补两个她翻旧账时对不上的地方，并把身份提示词加长。
  - **短句接回上一句**：他回一句「好了」，单独记一条她读了也不知道说的是哪件事。现在这类短状态句落库时带 `re`，指回 7 天里最近一条事件流中的长话（群里说的、本身也是状态句的都不接）；`her_recall` 翻到「肚子胀」那行会多一句「他后来接着说：好了」，翻到「好了」会写「接的是他说过的「…」」。`lib/schema.js` 的 `validateEvent` 是白名单，`re` 加在那里才不会被丢掉。
  - **本子目录挂到提示词最末**：身份提示词多挂一段 `fish:catalog`（order 9500，排在所有段之后）——「你的本子上记着便条、（和他）的约定、你自己写的日记。想不起哪件事，用 her_recall 翻；翻不到就说想不起来，别猜。」**只说有哪些东西可翻，一个数字都不报**：note.js / appoint.js 从第一天起的硬约束就是「不吃状态——不许变成『你还有 3 条未完成』」，原来那版写「便条 N 张（还没收尾 M 张）」正好撞上，而且是每轮都在。按 `mtime + size` 缓存（含 `diary/`），只在文件真变时重算；它自己变了也只带掉这一小截前缀缓存。本子是空的就一个字都不写。
  - **「还没收尾的」一行没有做**：第二轮原本把没划掉的便条与还没到日子的约定摆进「这些天」，对着 [lib/note.js](../../lib/note.js) 与 [lib/appoint.js](../../lib/appoint.js) 的头注释复核后撤掉了——「允许没有日子……挂在那儿，**别天天提醒我，也别催**」「**到点只提一次**」，`docs/W-主动做事-1.0.1` 也写着「预约完全不读、不传，再摆一遍会变成催办」。每轮都把这些摆出来，等于替定时叫醒重念。要查「还挂着什么」，她问的时候 `her_recall` 会翻出来（`searchOps`），那是她自己问的。
  - **身份文档预算 2400 → 2800**（用户 要求加预算）：新增「最近收过尾的」一行后，2400 的余量只剩 167 字，这句话一长就挤掉「你被打脸过」。不取 3000——没有段要放，预算越大越容易往里塞废话。配置默认值、`SELF_DOC_BUDGET`、界面初始值三处一起改。
  - 不做的事：不把便条整本注入；不替她判断「这件事算不算完了」；不把约定做成待办清单；不为了「显得记得」每轮念一遍挂着的事。`test/hear.test.mjs` +3、`test/mem.test.mjs` +2；全量 **2745 pass / 0 fail**。
- **文档随包一起走：`docs/` 进 `files` 白名单，README 的 docs 链接改成 GitHub 绝对地址（2026-11-14，用户问「1.0.1 里怎么没看到插件约定」）。** 1.0.1 把 `docs/插件约定.md`、`docs/素材契约.md` 连同 `docs/troubleshooting.md` 一起提交进了仓库，但 `package.json` 的 `files` 白名单里没有 `docs`：npm 上那 172 个文件的包里一份文档都没有，装到本机的人也打不开它。README 里那条又是相对链接（`docs/插件约定.md`），在 npm 页面上指向一个 404——所以「网页上没有、装完也没有」。这一版把 `docs` 加进白名单（`npm pack --dry-run` 里三篇都在），README 改用 GitHub 上的绝对地址，并新增 `test/docs.test.mjs` 两条守卫：`docs/` 下每一篇必须进包、README 里不许再出现相对的 `docs/` 链接。发布前的 `.github/pack-check.mjs` 也同步把 `docs/` 从「不许进包」改成「必须在包里」，否则这道闸会继续拦新做法。全量 **2727 pass / 0 fail**。
- **整轮只有思考、一个字没写时，日志里留一行（外部报告，2026-11-14）。** 真机证据：`assistant/message` 里只有 `reasoning` 块，`turn/end` 正常结束，用户看到的是「她没回话」，日志里一个字都没有。根因在模型/宿主那一侧——插件对 assistant 输出只读，删不了 text 块，也补不出那句话；报告里提的「补叫一次」没做：硬叫只会凑一句本不该说的话，还会把轮次计数和试吃的口味弄歪，而「继续」那条人工恢复路径（`amendLastExchange`）已经在。这一版只补留痕：`lib/turns.js` 记下这一轮有几条 `assistant/message`、最后一次的输出 token，结账时若一条 text 块都没有，写一行「这一轮只有思考没有正文（… 条 assistant/message，输出 … token），她的话没记」——失败轮没有 `assistant/message`，不会触发。另外他一开口撤掉叫醒处境时也留一行：那个「不用回应任何人」的老毛病再串进来时，日志能直接对上。行为一点没动，轮次照结、`talk-recent` 照记（her 为空是既有口径）。`test/turns.test.mjs` +3；全量 **2732 pass / 0 fail**。
- **0 赞的评论不再渲染成「[评论 undefined 赞]」（外部反馈 issue #140，2026-11-14）。** 素材契约在 `lib/contract.js` 里只保留 `like > 0`，把「0 赞」和「没有赞数这个概念」（弹幕）压成了同一个状态；`lib/browse.js` 再无条件打印 `q.like`，于是 0 赞的评论、置顶、不同意见都会吐出 `undefined`（1.0.0 的 `[热评 undefined]` 起就在，1.0.1 换标签后又多了一条置顶评论）。现在契约层区分两者：`like` 是数字就保留（0 也保留，负数夹到 0），缺字段或 `null` 才省掉；渲染层也加了一道兜底，缺失时不打印数字，弹幕不会被补成「0 赞」。`test/contract.test.mjs` +1、`test/browse.test.mjs` +1（0 赞的三种 kind、弹幕不带赞、全文不出现 `undefined`）。全量 **2729 pass / 0 fail**。
- **便条卡片不再在轮次里被当成「认不出来源」（外部反馈 issue #136 的后续，2026-11-14）。** 1.0.1 已经把主人 @ 她的正文先投进会话再叫醒（A 部分），但那张卡片仍以 `source: { kind: 'user' }` 进会话：`lib/turns.js` 的 `classifyMessage` 只认 `clientTimeZone` 或宿主 `rpcId`，两者都没有，就归 unknown——日志里写「这条消息认不出来源，没算进轮数」，不挂 pending、这一轮不结账，她随后的回复在插件记录里没有任何落点。修法不是把 `kind` 改成 `fish-note`：前端只有 `kind:'user'` 才画成用户气泡，换掉之后正文会折叠成回合触发条。现在保留 `kind:'user'`（气泡照旧），另加 `source.fish:'note'` 标记，`classifyMessage` 见到就归 `plugin`：不涨轮数、不写 `seen:`、不进冷落检测，也不再打那行「认不出来源」。`test/sessionnote.test.mjs` +1 断言、`test/turns.test.mjs` +1 判据 +1 集成（无日志、无 `seen:`）。全量 **2733 pass / 0 fail**。
- **素材截断不再把字符劈成孤立代理（外部反馈 issue #141，2026-11-14）。** 症状：B 站素材里带代理对字符（`𝕽𝖊𝖎𝖓𝖊` 这类数学花体）时，插件按 UTF-16 码元把素材切到 6000 字，切点正好落在代理对中间，留下一个孤立 surrogate；DeepSeek API 拒绝整份请求（`unexpected end of hex escape`），而这条消息留在会话里，之后每一轮都失败。修法不是只补那一处：`lib/browse.js` 的素材总长与简介改用 `lib/clip.js` 的 `clipText()`（切点退到字符边界，不劈代理对）；所有会把外部文本送进提示词的口子一起兜底——`lib/deliver.js` 的投递出口、`lib/selfdoc.js` 的身份文档、`lib/persona.js` 的两处摘句、`lib/at.js` / `lib/comment.js` 的单行化、`lib/sessionnote.js` 的便条正文；`fishMessage()` 出口再过一遍 `cleanText()`（万一还有孤立代理，换成 U+FFFD，而不是让整轮 400）。`test/clip.test.mjs` +3（40 个切点偏移、投递出口、便条写入）。全量 **2773 pass / 0 fail**。

## 1.0.1 — 2026-11-14

> 这一版把攒着的几件事一起发：**自动备份**（按天攒 + 每次启动先落一份兜底）、**云端备份**（六个渠道，可加密）、备份卡重排成手动 / 自动 / 云端三层，`.enc` 能被「从备份恢复」直接吃下，便条能记进展，外加字幕那三条错话的修正。下面按做进来的先后排。

- **旁观者怎么称她也能改：`self.pronoun`（外部反馈 issue #139，2026-11-14）。** 有人希望设置页、状态卡、报告里那个「她」能换成「祂」（例：鲸鱼/祂）。做法与 `owner.pronoun` 同类，分两个方向：**她读到的身份提示词一个字不动**，只换旁观者视角的固定文案。配置加 `self: { pronoun: '她' }`，值只认 `他` / `她` / `祂`，默认 `她`；**设置页不放控件**，只进 `/config` 白名单，自己改 `config.json` 才生效——这仍然不是人格开关（`AGENTS.md` §2）。实现上新 `lib/selfpronoun.js`（`{S}` 占位 + `fillSelf()`，只填占位符、不按字替换），`lib/settings.js` 归一化，`lib/observe.js` / `lib/report.js` / `lib/selfcheck.js` 的固定文案走占位符；`lib/client.js` 的界面文案统一包 `S()`，按 `/state` 里的 `self.pronoun` 在渲染时替换。**不动**产品名「大肥鱼」、`home/她的身份.md`、`her_*` 工具名、事件流原文、她说过的话/日记、日志内部原因；默认值下所有输出与改动前逐字一致。新增守卫测试扫 `lib/client.js` 字符串字面量：面向用户的「她」必须包在 `S()` 里，防止以后新写的文案漏掉。全量 **2725 pass / 0 fail**。

- **处境挪到信念之后：每醒一次只重算它自己（2026-11-14）。** fish:wake 是「此刻」那段（时间、隔了多久、最近几条），每醒一次就换一份。它原来排 WAKE_ORDER = 8700，压在 fish:beliefs（9000，她自己说过的话 / 读到的一句话 / 被打脸过 / 对自己的说法 / 我做过的事，合计约 3,000 字）前面，于是每次自主醒都把后面那一大段带掉前缀缓存。改成 9250：落在信念之后、指纹账本的基准（9400）之前，醒一次只有处境自己那 1,000 多字是新的。它不交给指纹账本：fish:* 一律跳过，自己造的段的顺序不该由统计规则去挪。
- **会变的段自动挪到最后：公开版的自适应缓存整理（2026-11-14）。** 上一版只把她自己的四段固定剪到尾巴，可别人装的插件（evolve 的记忆索引、auto-memory 的日志、任何每轮重写内容的注入器）没有名字可写死——不同用户装的插件根本不一样。新做法只看**行为**：`system-prompt/assemble` 钩子给每段算内容指纹（长度 + 头尾两遍 FNV-1a），按会话记账；同一段**见过 ≥3 次、变了 ≥2 次**就把它排到 `fish:beliefs`（order 9000）之后（order 9400 起），变了也只带掉它自己后面那一小截，前面的前缀缓存保住。只换位置、不改一个字；`fish:*` 与宿主那两个身份段永不参与；一次最多挪 5 段，且只挪最大的那几段。开关 `prompt.orderVolatileSections`（**默认开**，公开包按用户环境自己适应；设 `false` 关掉）。`test/identity.test.mjs` +4；全量 **2718 pass / 0 fail**。
- **她自己的房间可以不再读别人的记忆插件（2026-11-14，用户「大肥鱼不需要这两个记忆插件」）。** 她有自己的记法（`events.jsonl` + `her_recall` + 身份文档），而 evolve 会往系统提示词里塞工作区记忆索引（`evolve:memory-index`），auto-memory 会塞「记忆系统固定纪律」段和每轮一段 `<memory_system>`（走 `systemPrompt.context`，渲染成历史尾巴上一条 user 消息）——那两套是给「帮他干活」的 agent 用的规矩，会让她去调自己根本拿不到的工具。新开关 `prompt.quietForeignMemory`（默认关，随包发出、谁想用谁开）：打开之后，在**她自己的房间**（`isHerHome`）里由 `system-prompt/assemble` 钩子按名字摘掉这三样；宿主标了 `required: true` 的 context 照留，他本人在别的会话里的自动记忆一点不受影响。两个插件都没有「按工作区关」的配置项（evolve 只有全局 `memoryIndex.enabled`，auto-memory 只有全局 `injectEnabled`），所以只能从她这一侧摘。`test/identity.test.mjs` +3；全量 **2714 pass / 0 fail**。
- **提示词缓存：履历挪到最后那一段（2026-11-14，用户 问「要不要再挪一下位置」）。** 连续 12 轮 system prompt 逐节 diff 出来的事实：`## 我做过的事` 在 6 对相邻轮里都变了（1,485→1,558→1,594→1,584→1,564 字），因为它从 `use:` 账现算——她用一次工具就换一行。而它原来紧跟「## 你是谁」排在最前，一变就把后面近 20,000 字符的前缀缓存全带掉。现在跟「你自己说过的话」那四段一起剪到最后的 `fish:beliefs`（order 9000），内容与先后顺序一字不改，只是排到所有稳定内容之后。`## 现在`/`## 你是谁` 里的天数一天才变一次，代价可以忽略，没动。`test/identity.test.mjs` +1；全量 **2711 pass / 0 fail**。
- **主动做事：她可以不只是开口，也可以在主动回合里自己动手做一件（用户，2026-11-14）。** 公开、默认关，进设置「主观能动性」卡。
  - **只在主动回合生效**：`maybeProactive` 投递前给这条会话打 `doing-turn` 标记；`tools/pre-execute` 只在这段时间里拦。你找她、定时叫醒、她自己在别处干活，都不经过这里。
  - **消费类三道刹车**：一轮最多一件、一天最多 `consumePerDay`（默认 1）、同一件隔 `itemCooldownDays`（默认 3）天、连着三次同类歇 `bingeRestDays`（默认 7）天。拦下时只说事实（「今天已经做过这样的事了，明天再说」），不说教、不打分。
  - **做完才记账**：`tools/result` 成功才写 `did:<cls>:<tool>:ok:<key>`，失败写 `fail`；她嘴上说「我做了」不算。只数 `ok` 的。
  - **分类**：自家工具写死（`bili_look/bili_watch/bili_sub/read_image` 消耗、`her_diary` 产出、`bili_speak/her_leave/bring_back` 外效、其余自己的事）；外部工具默认 `effect`，不拦、也不自动当消耗类。宿主只把工具名给插件、看不到工具定义，所以没有「按声明自动识别」这回事——要改分类，去设置 → 主观能动性 → 高级 →「外部工具算哪类」，一行一个 `工具名=consume`（也可以写 `produce` / `effect` / `self`）；写进 `config.json` 的 `proactive.toolClasses` 等效。
  - **她自己翻得到**：`did:` 进 `her_recall`（与 `use:` 同一类放行），读成「你用 X 做成了一件事」/「你用 X 试过：…，没成」。动手那一轮只在她的便条或自己的话里**点到过某件手边工具**时才点名（最多 3 个），不列全量工具清单——没点到就只给一句「可以做一件」的许可，不把工具表变成待办菜单。
  - **便条只作材料**：动手回合把她自己记下的便条摆出来，最多两张，写「你自己记下的」，不写「到期」「该做了」；**预约不进主动回合**——到点那次由定时叫醒提，避免重复。
  - **新增** `lib/doing.js`（判定、限额、记账、钩子）与 `test/doing.test.mjs` 14 条；`proactiveSection` 多一句「可以做一件」的许可，不换掉「也可以什么都不说」。
  - 全量 **2576 pass / 0 fail**。

- **原理页跟着 0.9–1.1 的新机制更新：图从两张变三张，理论卡从 8 张到 13 张（用户，2026-11-14）。**
  - 新增 `media/principle-drive.svg`（1400×900）：左边「劲从哪来」（底噪每小时 +0.12、四种冲动、上次没人接 ×0.7），中间「这一轮开不开」（四个条件、空桌不醒、开口/动手两个出口），右边「桌上摆什么 / 什么拦着」（材料、额度、冷却、一轮一件）。
  - 原理页标题改「三张图看懂她怎么长大」，三张都走同一个灯箱；新增 5 张理论卡：主动性（Deci & Ryan / White / Horvitz）、梦与空醒（Domhoff / Wamsley）、被翻出来才算记得（Roediger & Karpicke / Cepeda）、兴趣与腻（Hidi & Renninger / Zajonc）、刹车（Thaler & Shefrin）。**这 5 张按「事后对照」标注**：机制先做出来、理论后来才对照上，卡片上写明不是设计来源；前 8 张在 0.1.0 首次提交里已有。主动性一张标「含事后对照」——Horvitz 是 0.8.9 写进代码注释的，SDT/White 是后补的。
  - 前八张里「四阶段」「从计次到复现」各补了一句「借的是结构，不是原理论的完整模型」，避免把宽泛借用说成设计来源。
  - 修了两处与代码不符的旧文案：记忆图「默认 1200 字预算」→ **2400**（`SELF_DOC_BUDGET`）；循环图「瓶颈没过，天数到了也停在原地」→ **天数到了兜底放行，但兜底不算真过，立场要三道瓶颈都真过**。
  - README、`docs/A-人话版-她会怎么长大.md` §26、`docs/C-怎么打开她.md` §25、`docs/B-技术契约.md` §44 同步。定向测试全过。
  - **旧图不再被缓存挡住**：原理页三张图的 URL 加 `?v=20261114`，`/media` 路由放行查询串（`(?:\?[^#]*)?`），已经打开过页面的浏览器不会继续拿一小时缓存里的旧图。README 的第三张图从图注改成正文一段（「左边/中间/右边」），「她会自己开口吗」整节跟着 1.0.1 的动手一起读；「鸣谢」里的思想引用分成「设计时就用上的」与「机制做完之后才补的对照」两段，`THIRD-PARTY-NOTICES.md` 同步三张自绘图与两类引用。


- **成长与「像人」的四条小改动（用户，2026-11-14）：拒绝记账接到工具说明、检验带 id、首醒一句事实、topic 引导。** 不是新机制，是把已经存在的信息摆到她眼前、把已经存在的出口接上：
  - **拒绝记账**：`capture.js` 的 `growth_commit` 说明补触发场景——拒绝过一件具体的事（对着某件事说了不做、或没照做的那一件）→ `type=refusal`，写清是哪件事。不改 `REFUSE_RE`（2026-11-02 已按用户选的方案 B 放宽），也不写进事件卡 prompt：这是操作要求，不是台词。
  - **检验带 id**：`test_first` 的旧句子后面带 `（ev_xxx）`。她 70 条认领里只有 9 条带 refs，`her_recall` 一次没调用过——缺的是可指的编号，不是意愿；dreamtable 早就这么做了。
  - **首醒**：新增 `lib/firstwake.js`——本地 ≥4 点、当天没有 ≥4 点的 wake、距上次 wake/活动 ≥4 小时，才在处境里加一句「你刚醒。」不写 `sleep:`（那是夜间 think 的槽位），不新增卡；桌上照旧摆 dreamtable。
  - **话题**：`topic` 说明补「同一件事尽量用同一个标签」。`conflicts` 仍只认手填 topic，不做自动聚类——R §8.9 点名否过的「共同子串 + 极性」正是那条路。
  - 测试：新增 `test/firstwake.test.mjs` 8 条；全量 **2562 pass / 0 fail**。

- **采纳 issue #138 的三条字幕建议：偶发空列表重问一次、`subtitle_url_v2` 兜底、人工字幕排在 AI 前面（外部反馈，2026-11-14；dsh-fish 1.0.0 / macOS arm64）。** 他复现到的那条 `//aisubtitle.hdslb.com/...` 被跳过，其实 1.0.1 的 `absSubUrl()` 已经修了（提交 `870576f`，测试「协议相对的字幕地址补成 https 再取」），这里补的是他没被覆盖到的三处：
  - **空轨道重问一次**：`/x/player/wbi/v2` 会偶发返回 `subtitles: []`（他的实测约 1/4），旧逻辑直接把这一次当成「没有字幕」。现在只要手里有登录凭据、轨道为空，就换一把 wbi 钥匙（`ensureMk(true)`）重问一次；匿名请求不重问。
  - **`subtitle_url_v2` 兜底**：有些轨道只给 `subtitle_url_v2`（`//subtitle.bilibili.com/...`），以前只看 `subtitle_url` 就当没地址。新增 `trackUrl(s)` 统一取两者，过滤与取正文都走它。
  - **人工轨优先**：`SUB_LAN_ORDER` 改成人工中文在前（`zh-CN`/`zh-Hans`/`zh`/`zh-TW`），`ai-zh` 排在它们之后、但仍在英文之前（中文内容不读成英文 CC）。理由是他的实测：AI 把「蛋鸡存栏」听成「氮气存栏」、「红原鸡」听成「无烟机」——这些字会直接进她引用的原文。
  - 测试：`test/bili-subtitle.test.mjs` +3（偶发空重问、`subtitle_url_v2` 兜底、人工轨先读 `cc.json`），全量 **2548 pass / 0 fail**。

- **她每一轮读的 20,412 字系统提示词里，16,055 字（79%）是宿主和别的插件的规矩；这次把「讲别的工具」的那几段真正摘掉了（用户反馈，2026-11-14；真机 dsh-fish 1.0.1）。** 用户问「宿主还有什么注入在影响她，能不能从插件这边删」，于是从她的会话存储里把最后一轮 `system/message` 原样拆出来量了一遍（脚本 本地脚本，zstd 多帧）：她自己的只有 4,357 字（身份 1,472 + 醒着的话 434 + 工具表 369 + 宿主那一行 48），其余 **13,750 字** 讲的是她没有的工具——`genui` 围栏 3,397、auto-memory 的记忆纪律 3,017、free-search 引擎表 2,003、present 文件引用规则 1,305、运行时/HMR 1,329、`tool:beauticode` 192、`tool:jobs` 382、`tool:pwsh` 259、`session_search` 315、`tool:goal` 528、`workflow` 325、evolve 持久记忆 698、那条 `harness:identity` 48（第二轮按用户要求也删了）。
  - **根因：宿主 0.2.x 的 `assemble()` 把 `tools` 挂在瀑布返回之后**（`@deepseek-ai/dsh-system-prompt/lib/index.js` 的 `assembly = { sections, contexts, variables }` 才进瀑布，`tools` 之后才赋值），所以 `assembly.tools` 恒为 `undefined`，而 `trimToolDocs` 的自保第 1 条是「拿不到工具表就一段都不动」——整条判据变成空转。她日志里最后一次成功摘段是 `2026-11-06 04:24:45`（省 6926 字），之后宿主升级，这一周多一直原样塞给她。
  - **改法一：工具表改从她自己身上取。** `attachAssembleFix` 在 `next()` 之后用 `visibleToolsOf(agent)`（`lib/restrict.js`，走 `agent.ctx.tools.view(agent)`）现取她的工具名，连同 `assembly.tools` 一起并进 `trimToolDocs`；两处都是空才整条不动。老的 0.2.x 前的宿主照旧按 `assembly.tools` 工作。
  - **改法二：名字表兜住启发式抓不到的段。** `identity.js` 新增 `HOST_TOOL_SECTIONS`（`tool:beauticode`、`tool:jobs`、`tool:pwsh`、`tool:goal`、`free-search:engines`、`genui:fence`、`genui:native`、`dsh:auto-memory-pre-rules`、`dsh:auto-memory-pre`、`dsh:m6-reference-tail-pre`、`dsh-harness-dev-context`）与 `NEVER_TRIM`（`harness:identity`、`fish:*`、persona）——前者太短或压根没有像工具名的词，靠「≥3 个陌生工具名 + ≥400 字」永远抓不到。
  - **判据顺序先看她够不够得着**：段里提到的工具只要有一个在她手上，这段就留着（讲的是她能做的事）；一个都不在，才按名字表 / 启发式摘。她自己那条 `tool:jobs` 测试就是这么钉住的：她手上真有 `job_output` 时留着。
  - **能摘多少**：13,750 字里除了 present 规则（名字没对上，暂留），其余约 12,450 字在她这条链上会被摘掉，系统提示词从 20,412 降到 8,000 上下；`fish:` 开头的段顺序不变，她永远第一个被读到。
  - **`harness:identity` 也删了**（用户 2026-11-14 追加要求）：那行 `You are an AI agent powered by DeepSeek Harness.` 是宿主的产品介绍，不是她的自我陈述。从 `NEVER_TRIM` 挪进 `HOST_TOOL_SECTIONS`，按名字一律摘；`test/identity.test.mjs` 里三处钉它的用例改成「摘掉之后只剩 `fish:identity`」。她读到的第一句从此就是「你是谁」，不再是宿主自报家门。
  - **公开包加固（第二轮，2026-11-14）**：这套判据要随 npm 包发给别人，宿主的版本、插件、白名单都不一样，所以「摘得对」比「摘得多」重要：
    - **段的正文可能是 getter**：真宿主挂的 section 是 `text: () => …`，旧代码只认 `typeof text === 'string'`，等于把每一段都读成空串——名字表和启发式在真机上一辈子对不上。新增 `sectionText()`，在 try/catch 里调 getter。
    - **名字表要先对内容签名**：`HOST_TOOL_SECTIONS` 从 `Set` 改为 `Map<名字, { sig, needs? }>`。宿主改词、或另一个插件占用了同名 section 时，签名对不上就**留着**——名字像不等于正文就是那段。
    - **`needs` 判据**：`ui:deliverable-file-references`（present 的文件引用规则）只在她**真握着 `present`** 时才留；没有 present 的用户那里照摘。
    - **安全闸**：提示词总量 ≥ 4,000 字时，如果这一次要摘掉的段会让她剩下不到 2,000 字、或一次摘掉超过 75%，整次回退、原样放行，并记一行「太可疑，按原样放行」——这更像判据坏了，而不是「她没有这些工具」。
    - **紧急开关**：`DSH_FISH_PROMPT_TRIM=off`（或 `0`/`false`/`no`）时只排序、一段不摘；`=debug` 时每轮记一行「她手上 N 个工具，摘 M 段 / 省 X 字」，排查不用再改代码。
    - **第二人称自述的身份句一并摘掉**：复核她的提示词时还找到一句 `You are interacting with the user through the DeepSeek Harness Web GUI …`，它属于运行时说明、名字在各版本里可能不同。新增内容判据 `HOST_IDENTITY_CLAUSE`（`You are (an AI|coding agent|interacting with the user)`），不管 section 叫什么名字都摘；只在 `fish:*` 之外的段上生效，她自己的话里出现英文也不动。`dsh-context`（checkout / GUI / HMR 那段）也补进名字表。
  - 测试：`test/identity.test.mjs` +9（`assembly.tools` 缺失时用调用方传进来的工具表、名字认得出的短段照摘、`harness:identity` 签名不符时留着、getter 正文、`needs: present` 的有无、两条安全闸、环境开关、第二人称身份句按内容摘）；全量 **2554 pass / 0 fail**。

- **「每天几点醒」改成「她醒着的时间段」，并把醒来日的账算对（用户反馈，2026-11-13）。** 反馈里这个设置项被读成「每天几点起床」：有人设成 08:00–22:00，以为只在 8 点醒一次。实际语义一直是「醒着的时间段」——定时醒来、空醒、主动搭话都在里面；你发消息、主人 @、手动叫醒不受限制。这次把话说明白，并修了两处会让人觉得「设了没用」的账：
  - **文案与校验**：标签「她醒着的时间段」；hint 分三句写清「这段里自己醒 / 过了结束时间不再自己醒 / 你找她、@、手动随时能叫醒」；「每天醒几次」→「每天定时醒几次」、「每天事件数」→「每天几张事件卡」，组说明补「主动搭话另算，不占这个数」。时间段控件补时长；起止相同不再静默回退 20:00–23:00，输入框下就地红字，自动保存与 `POST /config` 都拒收（旧配置加载仍保留兜底）。
  - **改完时段当天重抽落点**：`ensureSchedule` 取最后一条 `sched:` 标记，旧落点不在新窗口或不属于当前醒来日就重抽；重抽点不早于现在，避免一开应用就补醒一次。
  - **跨零点按醒来日切配额**：新增 `wakeDayKey()`，12:00–02:00 的 00:00–02:00 归前一天；定时醒来、主动搭话、状态页、落点复用统一用它，午夜的两次配额不会都花在凌晨。
  - **状态页**：过了结束时间就显示「沉在水底」，不再因为今天醒过就一直「在吃大白饭」。
  - 测试：新增 `test/wake-schedule.test.mjs`（尾段落次日、窗口变更重抽、重抽不早于现在），`settings` / `status` / `p5` / `client-copy` 补对应断言；全量 **2541 pass / 0 fail**。

- **观测台能导出「这一轮她读到的身份文档」（2026-11-13）。** 身份文档超预算时一直是静默裁的：`assemble()` 直接跳过塞不下的段，面板只报一句「用了多少字」，谁也不知道她这一轮少看了哪几段——她答得含糊（「我没印象你说过这个」）时，没有任何东西能证明是记忆没长出来，还是预算没塞进去。现在 `lib/persona.js` 抽出 `assembleWithPlan()`，一次算出正文与逐段账（`{ label, chars, keep, kept }`），面板那个数字和她真读到的那份同源，不再各算一遍；`lib/turnexport.js` 新增 `POST /dsh-fish/turn/export`，先确保身份文档已落盘再读回原文（不另算），写 `out/turn-<YYYYMMDD-HHmm>.md`（预算、逐段字数与去留、被裁段的说明、原文全文）。入口是设置页「说话」组一颗只读按钮——只写文件，不改任何东西，也不进她的提示词。为什么写成文件而不是画在面板上：`lib/client.js` 已经五千多行，是全仓唯一「改一次要读五千行」的地方，一件只读的排查工具不值得再往那儿塞。测试：`test/turnexport.test.mjs`。
- **人格快照回归：14 个固定场景逐字比对（2026-11-13）。** `persona.assemble()` 是纯函数（model + opts 进、文本出），正好适合做快照。以前所有测试都在测「文本里有没有某个词」，没人测「她对自己的说法变了没有」——改一句人格式措辞，可能悄悄换掉她怎么描述自己，而两千多条断言全绿。`test/persona-golden.test.mjs` 用固定 `now` 渲染两次必须一字不差，再与 `test/golden/persona/*.txt` 全文比对，失败时报「第 N 行不一样」和前后各 7 行；「紧预算」那条用 `personaBudget().dropped.length > 0` 保证真的裁掉了东西，否则 `budget` 参数形同虚设也测不出来。确认要改时用 `$env:UPDATE_GOLDEN='1'; node --test test/persona-golden.test.mjs`；`AGENTS.md` §6 补了一句「动人格段之后先看这里，红不一定是错，但不许改断言迁就快照」。

- **插件往别的会话里塞的提示词不再算「他来过」（用户反馈，2026-11-14）。** 有人报「两天没主动找她，面板还显示我来过，冷落一直不落」。查事件流：11-13 00:00:40 有一条 `seen`，日志写着「认识的会话之外的动静，只记他来过（session-81fbfad8…）」——那条会话是 `dsh-auto-memory` 的「记忆中枢」后台会话，插件初始化时用 `prompt()` 塞了一条 `kind:'user'` 的正文，宿主把 `kind` 写死成 `user`、带 `rpcId`、没有 `clientTimeZone`。2026-11-11 那次只把「桌面客户端亲手打的字」收窄到她的房间，这类注入正好从缝里漏过去，一写 `seen` 冷落钟就归零。现在外面那条分支只放两种过去：桌面客户端亲手打的（`kind:'user'` 且带 `clientTimeZone`），和桥在 `prompt()` 之前登记过 `rpcId` 的（`AGENTS.md` §7.2 第 6 条）。没登记、又不是桌面客户端打的 `kind:'user'` 一律不算他，并且一小时最多留一行日志——不然下次「为什么没算我」还是只能读源码。测试：`test/turns.test.mjs` +2。
- **文档里写死的测试数字，改由 CI 对账（2026-11-13）。** 这次清理文档时抓到 6 处漂移：`README.md` 里 2480 和 173 个测试文件、`AGENTS.md` 里 2490 两处、`CONTRIBUTING.md` 2480、PR 模板 2473；更早还有 1674 与 1512 挂了快十个版本没人发现。数字是手写的，测试涨了它不会变，而没有任何东西会因为它过时而变红。新增 `.github/doc-check.mjs`：跑一次 `node --test`（TAP 报告）拿实际条数，扫 `README.md` / `AGENTS.md` / `CONTRIBUTING.md` / `.github/PULL_REQUEST_TEMPLATE.md`，按「全量 N」「基线 N」「N 全绿」「N 个测试文件」四种写法比对；支持 `--actual <n>` 跳过跑测试做本地快查。`CHANGELOG` / `RELEASE-NOTES` / `docs/` 不查——那里的数字本来就该各不相同。`.github/workflows/test.yml` 新增 `doc-check` job（Node 22）。
- **`bili_sub` 不再把「没登进去」「风控没放行」「真没字幕」都说成同一句（外部反馈，2026-11-13；真机 dsh-fish 1.0.0）。** 反馈里六条视频（含 BV18mWw6HE79）全都回「没取到字幕：这条可能本来没有字幕，也可能 B 站登录过期了」；对方 `whoami` 是 `isLogin: true`、`bili_look` 也正常，说明不是 cookie 过期。真机上 `/x/player/wbi/v2` 返回的是 `code: 0` 加 `data.subtitle.subtitles: []`，而同一个响应里 `need_login_subtitle: true`——B 站是「静默降级」：既不给轨道，也不报错，`code: 0` 让旧的 `-412` 重签逻辑根本轮不到。于是三件事分开说：
  - **失败码分三种**：`NEED_LOGIN`（接口明确说这条要登录才给字幕轨）/ `NO_SUB`（登录着、但这条真没有轨道）/ `SUB_FETCH`（轨道地址拿到了，正文没拉下来）。`lib/bili.js` 的 `subtitle()` 先看 `need_login_subtitle`，再看轨道数组；`lib/sub.js` 新增 `subtitleFailNote(s, { loggedIn })`，只有 NEED_LOGIN 时才多问一句 `whoami()`，区分「cookie 还在但不认了」和「登录有效、这次请求没被认成登录（设备指纹/风控没放行）」。三条话都不一样，她也不会再把风控问题说成「这条没有」。
  - **请求改成浏览器播放器的样子**：`/x/player/wbi/v2` 与字幕正文都带 `referer: https://www.bilibili.com/video/<bvid>`；原来发给 `www.bilibili.com/` 首页，和播放器现场不一致，容易被降级。
  - **协议相对地址补齐**：`subtitle_url` 是 `//aisubtitle.hdslb.com/...` 时原来因为 `!startsWith('http')` 被当成「没有地址」丢掉，现在 `absSubUrl()` 补成 `https://` 再取。
  - **同一份 `buvid3` 不重复发**：`cookieHeader()` 原来把自己拿的匿名 `buvid3`/`buvid4` 排在用户 cookie 前面，用户 cookie 里也带 `buvid3` 时请求里就有两个，服务端按第一个（匿名设备）认人——登录态等于白挂。现在用户 cookie 已有同名项时不重复追加；`ensureBuvid()` 也先看一眼用户 cookie，**`buvid3` 和 `buvid4` 缺哪个补哪个**（浏览器两个都发，只补一个仍和现场不一致）。**2026-11-13 本机实测：登录态小号下，「两个 `buvid3`」与「一个 `buvid3`」拿到的轨道完全一样（6 条里 4 条有 `ai-zh`，正文都拉得下来），所以它不是这次反馈的根因，只是请求头卫生。**
  - **带登录凭据却被说「要登录」时，换一把 wbi 钥匙再问一次**：`subtitle()` 只在「手里有 cookie + `need_login_subtitle: true` + 轨道为空」时强制刷新 wbi 密钥重问，第二次还空才报 `NEED_LOGIN`。换钥匙不会让风控放行，但请求签名跟钥匙绑着，旧钥匙是这条路上唯一可能「看起来不对」的东西，代价只有一次请求。
  - **参考了谁、学没学到东西**：yt-dlp、`bilibili-api-python`（`dsh-bili-scroll` 用的就是它）、`bilibili-subtitle-downloader` 走的都是同一个 `/x/player/wbi/v2`，没有第二条能拿到 AI 字幕的端点；真正的差别只有三处——**cookie 完整度**（扫码登录要给全量 cookie，而不是手抄六个名字）、**账号新鲜度**、以及**拿不到字幕时改用本地转写**（`dsh-bili-scroll` 装 Whisper，约 1GB）而不是换接口。前两处这版已经对齐，第三处不做：大肥鱼零依赖，也不该为了字幕把宿主拖进一个模型。
  - **反馈者的响应说明了真正的问题在哪**：他那边同一条视频（BV18mWw6HE79）在本机登录态下有 `ai-zh`、1446 句，而他拿到的是空数组 + `need_login_subtitle: true`——也就是说，那次请求在 B 站眼里**不是登录状态**，尽管 `whoami` 是 `isLogin: true`。`whoami` 走 `/x/web-interface/nav`，字幕走 `/x/player/wbi/v2`，两条路对 cookie 的要求不一样；1.0.1 起至少会把这种情况明确说成「登录有效但没被放行」，不再说成「这条没有字幕」。
  - **本机核对的旁证**：反馈里六条视频，登录态下 4 条有 `ai-zh`（BV18mWw6HE79 / BV1xoWi6VEQi / BV1V7WY6VEWg / BV1GsWv6jErZ），2 条确实没有轨道（BV1ETWv6ZEHi / BV1ZhWo6DEvt）。所以「全部都没有」这件事本身就指向请求侧，而不是视频侧。
  - **不做的事**：不用未签名的 `/x/player/v2` 兜底。社区脚本记过它被风控时会返回「合法但属于另一条视频」的字幕——拿错内容比拿不到更糟。
  - 测试：新增 `test/bili-subtitle.test.mjs` 8 条（协议相对地址、两处 referer、`en` 排在前面也先读 `ai-zh`、空轨道 + `need_login_subtitle` → `NEED_LOGIN`、空轨道 + false → `NO_SUB`、正文拉不下来 → `SUB_FETCH`、有凭据时换钥匙重问一次并成功、没凭据时不重问），`test/sub.test.mjs` 补 3 条（登录过期 / 登录有效但被风控 / 正文没拉下来，话不混），`test/bili-buvid.test.mjs` 补 1 条（签名接口只发一个 `buvid3`）；全量 **2492 pass / 0 fail**。
- **主人 @ 她的正文现在先递进会话、再叫醒；「便条」那句话也不再指向 `her_note` 那叠（issue #136 A，2026-11-13；真机 dsh-fish 1.0.0，`at.ownerWake=true`）。** 真机现场：14:15:53 消息中心那条 @ 记进了 `heard`，同一秒日志说「已经叫醒」，可正文一直排在 `session-notes.json` 里，两分钟后仍未投递；她醒来第一句是「没找到那句话」，还照着「便条」二字去翻了 `notes.json`（她自己那叠纸条），里面只有一张 12-09 的旧纸条。
  - **根因是顺序**：`lib/scheduler.js` 的 @ 那条路先 `queueNote`、再 `wakeForMentions`，`woke.ok` 为真就跳过 `deliverQueued`——正文要等这条会话重开才补进去，而叫醒消息已经把「那句话放在便条里」说出口了。同一套 `queueNote` + `deliverQueued` 在「别人回她」那条路上是「递完再叫」，只有 @ 这条路漏。
  - **改法**：抽出 `deliverMentions({...})`：先投递、再判要不要叫醒；她正忙 / 非主人 @ / 设置里关掉 `at.ownerWake` 时仍只递不叫；投递抛错不挡叫醒（正文还在队列里，下次补）。
  - **话术改掉**：叫醒文案不再说「便条」，改成「那句话就在你上面那条消息里」——插件里「便条」专指 `her_note`，用它指 `session-notes.json` 就是让她翻错地方。
  - 测试：`test/mentions-deliver.test.mjs` 5 条（先递后叫且叫醒成功不跳过投递 / 忙时只递 / 关掉叫醒与非主人 @ 只递 / 没开会话什么都不做 / 投递抛错照常叫醒）。
- **`bili_look(what=replies)` 不再把「没人回」「没发过评论」「查不成」合成一句 -412（issue #136 B，2026-11-13）。** 真机现场：日志里当天一次 -412 都没有，`at.backoffUntil` 是空串，她却拿到「你最近没在谁的评论下面被人回过——也可能是我这边还查不到（B 站这会儿回了个 -412）」。她自己的说明比报告更准：「同一句话既可能意思是「没人回你」，也可能是「查不成」……我会把这种话读成「确实没有」，然后据此下结论——今晚这么干过一次，错了两天。」
  - **根因两处**：`lib/look.js` 只要结果为空就缀上 -412；`lib/comment.js` 的 `readMyReplies` 里 `if (!r.ok) continue` 把 `-412 / -352 / -509 / NOT_LOGIN / NETWORK` 全变成空列表，上层拿不到任何依据。
  - **`readMyReplies` 增加可选 `diag` 输出口**（`{ off, days, roots, failed, unresolved }`）：不传就一点不多算，老调用方行为不变；注释里也写明它**只翻她自己发过的评论楼**，不是消息中心。
  - **`lib/look.js` 新增 `repliesMissNote(diag, { bvid })`**，按事实分句：关网 / 真收到风控码（-412、-352、-509）/ `NOT_LOGIN` / `NETWORK` / 最近没发过评论 / 有几条没查成 / 视频详情没打开（分不清）——最后一种直说「分不清」，不再替她说「没有人回你」。
  - **工具描述补一句**：「别人在 B 站 @ 你，不在这个工具里——那时候那条内容会直接递进你的会话。」省得她拿「看回复」去找一条 @，再把找不到归给风控。
  - 测试：`test/look-video.test.mjs` 4 条（没发过评论不编 -412 / 真没人回 / 真 -412 / 分不清时直说分不清）。

- **评论区的顺序不再糊弄：`[热评 N]` 改成 `[评论 N 赞]` 并写明是热度序，置顶评论也读进来了，「不同意见」真按赞挑（issue #135，2026-11-13）。** 真机现场：13:38 的素材里 `[热评 28]` 后面跟着 `[热评 54]`，13:39 她说「热评第一句是『我求求了，别整这个技术了』」——那是第二条，也不是赞最多的那条。实测 `/x/v2/reply?...&sort=2` 的赞数是 `30 / 55 / 44 / 348 / 14 / 6 / 7 / 27 / 234 / 55`：`sort=2` 是 B 站**热度序**，赞数并不单调，而代码注释从 0.9.8 起就写着「按赞排」。
  - **标签改成陈述而不是排序**：`lib/browse.js` 渲染成 `[评论 55 赞]`，并在评论下面补一行「（这些评论按 B 站的热度排，不是按赞数排）」；置顶那条单独一行 `[置顶评论 N 赞]`。
  - **置顶真的去读了**：`lib/bili.js` 的 `replies()` 现在同时看 `data.top` / `data.upper.top`（返回 `top`，带 `pinned: true`，已经出现在 `replies` 里的不重复），`absorb` 把它们放进 `pinned`，`renderItem` 单独标出来——原来她看到的评论区比网页少一条。
  - **反例取法不再靠位置**：`pickDisputes` 真的按点赞降序排（注释里从 0.9.8 就写了这句，代码一直是照顺序取）；`absorb` 从「还没摆到她眼前的那些」里挑，不再按 `slice(nComments)` 切尾部——位置在热度序里没有含义。
  - 两处写错的注释（`lib/browse.js` 顶部与深读那里）一并改成热度序。
  - 测试：`test/browse.test.mjs` 新增 1 条（置顶单独读出来 + `[置顶评论 400 赞]` + 顺序说明），`test/material.test.mjs` 新增 1 条（传进来乱序也按赞数挑）；全量 **2502 pass / 0 fail**。
- **「回声」不再把反话当成附和：判「她认下了」之前先比否定词的奇偶（外部反例，2026-11-13；Codex 离线复现，dsh-fish 1.0.0）。** 反例两句：评论原话「这个游戏根本不值得买」，她留下的是「我不觉得这个游戏根本不值得买。」——意思正好相反，但字符二元组 Dice 相似度是 **0.82**，超过 0.7 的阈值，于是仍被标成「她认下了」。而这个标签不是装饰：`echoed` 的那条评论会从她眼前消失（`freshVoice` 只挑没认下的那条），面板上也会多一句「她后来自己也这么说」，等于把她**反对**的意见记成了附和。
  - **改法**：`lib/voices.js` 新增 `negationParity(text)`（`不 / 没 / 别 / 未 / 甭 / 勿 / 莫` 各计一次，取奇偶）；`findEcho()` 在算相似度之前先比这一层，奇偶不同直接跳过——`我不觉得…` 是 2 个否定、`根本不值得买` 是 1 个，两句不再被认成同一句。
  - **为什么只数奇偶、不做句法**：这里要拦的是「整句被否定掉」这一类反话，不是精确语义。`别人`、`非常` 这类词会被误数——代价是少认一次回声（那条评论继续摆在她眼前，她还能自己改口）；反过来误认一次，就是把她相反的话记成附和，还要把原话从她眼前拿走。两边的代价不对等，所以宁可漏认。
  - 测试：`test/voices.test.mjs` 新增 3 条（反例两句不认、两层否定相同仍照常认、一正一反不认）；全量 **2524 pass / 0 fail**。


- **身份提示词「我手上有什么」的段尾不再漏出字面量 `{T}`（issue #137，2026-11-14；Guang117 报，真机 dsh-fish 1.0.0）。** 真机每轮的身份提示词里都带着一句 `这是我此刻的家当，不是我的上限——{T}随时能再添几样进来…`，同一段里别处都写着「他」。她读到的是没填的占位符，而不是「他」。
  - **根因是两条出口只填了一条**：`lib/restrict.js` 的 `toolSurfaceText()` 里本来就写着 `{T}`；`lib/persona.js` 的 `assemble()` 在出口处统一 `fillOwner()`，所以人格段没事；可 `lib/identity.js` 把 `toolSurfaceFor(agent, { herDir })` **直接**当 system prompt 段挂上去，绕过了那个出口，整段就一直没填过。
  - **改法**：身份段也在挂载处填一次（`fillOwner(..., pronounFor(root))`），跟处境段同一个口径（他的设置是「他 / 她 / TA」，改了下一轮就跟着变，不用重建会话）；`fillOwner` 本身幂等，别处再填一遍也不会坏。
  - **守住它**：`test/identity.test.mjs` 新增一条回归——渲染出来的「手边有什么」里不许出现 `{T}`，也不许出现任何 `{大写字母…}` 形状的占位符；顺手验了把 `owner.pronoun` 改成「她」之后同一段立刻跟着换。
  - 测试：全量 **2542 pass / 0 fail**。

- **新增 `docs/插件约定.md`：给第三方插件作者的一页约定（2026-11-14）。** 起因是 PR #134 讨论「插件该放哪」：结论是各作者独立建仓、我们不收代码也不做索引，只维护一份带日期的短名单。于是把「怎么被市场找到」写清楚：
  - **发现靠 `keywords`，不靠包名**：市场（`dsh-market-ui` 等）的检索键是 npm registry 的 `keywords:dsh-plugin`，缓存 6 小时；所以 `dsh-plugin` 必填、`dsh-fish` 建议带，包名只作命名建议（`dsh-fish-<用途>`，不强制前缀）。
  - **`engines.dsh` 必填**（市场拿它比对本地版本），`description` 中文一句话，**禁止 `preinstall` / `install` / `postinstall`**（市场体检会警告，且容易把旧核心包拖进来），`dependencies` 保持 `{}`。
  - **硬性条款六条**：不改她的数据（`events.jsonl` 只读）、不提供人格入口、不注册会改她人格或身份的工具、工具走 `tools.allow` 放行、至少一条 `node:test`、工具名写具体别抢通用词。
  - 另含：接 [`docs/素材契约.md`](../素材契约.md) 的最小形状、安全边界（外发/`eval`/IM 登录）、给使用者的装前自查四项、常见翻车对照表、发布后多久能被搜到（新包按精确包名兜底）。
  - `README.md` 的「想给她加一件只属于你的工具」末尾加了指针。纯文档，`node --test` 不影响绿线。

- **自动备份：人不用记得，到点自己存一份。** 手动那颗「备份成一份文件」走浏览器下载，落在当时随手选的目录里；真出事那天，人不会先想起来点它。这一版加的是「人不用记得」的那一层。
  - **存在哪、存什么**：`<数据文件夹>/backups/大肥鱼-自动-YYYYMMDD-HHMMSS.json`。用同一个 `collectBackup`，所以内容与手动备份逐字一致，`从备份恢复` 直接吃得回来（测试里存完立刻 `checkBundle` 一遍钉住这条）。目录跟着数据文件夹走，「搬到别的盘」之后旧的也跟着搬。
  - **不会自己把自己撑爆**：`backups/` 本来就在 `SKIP_DIRS` 里，自动备份里不会裹着旧备份。
  - **三个设置项**（设置 → 数据 →「自动备份」，默认开 / 1 天 / 留 7 份）：`backup.enabled`、`backup.everyDays`（1–30）、`backup.keep`（1–60）。写进 `config.json` 的 `backup` 组，`normalizeConfig` 做布尔与区间兜底，`lastAt` 只收字符串。
  - **`/config` 白名单同步登记 `backup`**：三个旋钮走数据页单独 patch，不挤进 `buildConfig()` 整表——所以 p5 那条「反查 buildConfig」的防漂移用例管不到它，另补一条真发 POST 的用例（含越界夹取、`lastAt` 不被一次改间隔抹掉）。不登记的话，用户会看到「这一版还不支持保存：backup」，开关看着像没生效。
  - **计时不靠内存**：上次成功的时间记在 `backup.lastAt`，所以重启 DSH 不会重置成「又来一份」；`lastAt` 是坏值就当没备份过（不能永远不备），比现在还晚（时钟回拨）也照样备，不干等。
  - **删文件只删自己那批**：清理按 `大肥鱼-自动-\d{8}-\d{6}\.json` 认人，用户自己放的手动备份、别的 json 一个都不碰（有测试守）。
  - **读回来只认白名单**：`GET /backup/auto/file?name=` 先过名字正则再读，`../`、绝对路径这类一律拒——这条路由是能 GET 的，不能让它变成任意文件读取。
  - **挂在 tick 里、且挂在出门判断之前**：出门/请神只是「家里的日程暂停」，数据还在长，备份要照做。整段自己 try/catch，存不下来只记一行日志，不让她当天叫不醒。
  - **新文件** `lib/autobackup.js`（判断 / 存 / 清理 / 列表 / 读回 / 状态）；`lib/observe.js` 加 `GET|POST /backup/auto` 与 `GET /backup/auto/file`；`lib/client.js` 数据页多一张「自动备份」小卡（开关 + 多久一份 + 留几份 + 最近 5 份「从这份恢复」+ 现在存一份），三项走 `patchGroup('backup', …)` 单独提交，不挤进自动保存那张整表。
  - 新增 `test/autobackup.test.mjs` 21 条、`test/p5.test.mjs` 补 1 条 `/config` 收得下 `backup` 组的用例；全量 **2598 pass / 0 fail**。

- **自动备份的时机改成「按启动算」，不再依赖「每天几点」。** 这一层最初的判据是「距上次成功过了 N 天」，它默认了 DSH 一直开着、并且下次还会再开。但没人知道自己哪一次打开是最后一次，也没人保证它全天运行——「每天一份」在最要紧的场景里正好交不上货：用了一下午、晚上关掉，这几个小时里的东西一份都没落盘。
  - **改成两条腿**：① 「最新的」那份 `backups/大肥鱼-自动-最新.json`，滚动覆盖，永远一份；**启动后第一拍无条件刷**、运行中「有新东西且距上刷满 `CATCHUP_GAP_MS`（30 分钟）」再刷、shutdown 时抢刷一次。② 「带日子的」那批 `backups/大肥鱼-自动-YYYYMMDD-HHMMSS.json` 照旧按 `backup.everyDays` 攒、留 `backup.keep` 份，负责「往回退得远」。
  - **半小时那个闸是刻意的**：每次启动都写一份更像样，但一个下午重启五六次会把配额挤光，真正值钱的「上周那份」反而被清掉。第一拍与退出那两次走 `force`，不受这个闸限制。
  - **「有新东西」只看 `events.jsonl` 的 mtime**，不解析 json；**刻意不把 `config.json` 算进去**——`lastAt` 写完配置就变了，把它算进「脏」里会永远脏、一刻不停地白存。
  - **两条腿的计数器分开**：兜底档**不写 `lastAt`、不占 `keep`**。它每半小时刷一次，若也写 `lastAt`，「一天一份」的历史档就永远不会到点。`pruneAutoBackups` 只数带日子的那批（`isAutoBackupName` 不认「最新」，另加 `isAutoBackupFile` 给读回的白名单用）。
  - **新导出**（`lib/autobackup.js`）：`CATCHUP_GAP_MS`、`LATEST_NAME`、`isAutoBackupFile`、`latestBackupInfo`、`newestDataAt`、`catchupDue`（纯函数，可单测）、`runLatestBackup`、`catchupBackup`；`autoBackupStatus` 多一个 `latest` 字段，`autoBackupSizeText` 在只有兜底档时说「只有兜底那一份，X」。
  - **接线**：`lib/scheduler.js` 的 tick 先 `catchupBackup(..., { force: firstTick })` 再判历史档，返回值多 `flushBackup()`；`lib/index.js` 的 `shutdown()` 在跑完 disposers 后与 `released` 一起 `Promise.race`（仍是 2 秒上限）；`lib/observe.js` 的 `POST /backup/auto` 成功后两条腿一起刷，否则用户会以为没生效。
  - **界面**：数据页自动备份卡补一句「另外还有一份『最新的』……所以你最后关掉的那一次，最新的样子一定留着」，状态句按「只有兜底 / 也有历史 / 一份都没有」三种情形说人话，「留几份」提示注明「最新的那份不算在里头」。
  - `test/autobackup.test.mjs` 21 → 27 条（新增兜底名白名单、`catchupDue` 矩阵、`runLatestBackup` 不写 `lastAt`、`catchupBackup` 的跳过与 `force`）。全量 **2604 pass / 0 fail**。

- **自动备份不再搬封面缓存。** 上一版上线后实测了一次真实数据文件夹（134 个文件、36MB）：单次收集 514–640ms、`JSON.stringify` 70–110ms、写盘 117–146ms，合计约 0.7–0.85 秒；事件循环最长卡顿 **183ms**。也就是说，**卡顿不是问题，写盘量才是**——包里 48MB 有 30MB 是 `out/covers/` 的 82 张 B 站封面。按「一天十份」算就是每天 480MB 的无谓写入，24 小时常开则是 2.3GB/天。
  - **`out/covers/` 只从自动备份里排除**：`collectBackup` 新增可选参数 `alsoSkip`（默认空数组，行为一字不变），`lib/autobackup.js` 用新增的 `AUTO_SKIP = ['out/covers']` 传进去。实测包体 48MB → 8.06MB、`JSON.stringify` 14ms、写盘 22ms。
  - **手动「备份成一份文件」仍是全量**：`observe.js` 的 `/backup` 不传 `alsoSkip`，口径不动。理由是两边用途不同——手动那份是「用户主动要带走的一整份」，宁可大也不能缺；自动那份每天要写好几遍，搬能重新下的图不值当。
  - **少了什么照实说**：被跳过的目录照样进包的 `excluded`（形如 `out/covers/`），读包的人看得出这份自动备份少了哪些东西，不静默丢。
  - **界面**：数据页自动备份卡加一句说明，「和上面那颗存出来的是一模一样的东西」改成「一样能用『从备份恢复』吃回去」，不再说满。
  - 新增 3 条测试：自动备份不带 `out/covers/`、手动备份仍然带、`alsoSkip: []` 等于不跳。`test/backup.test.mjs` 与 `test/autobackup.test.mjs` 共 56 条全绿；全量 **2607 pass / 0 fail**。

- **云端每一处只剩一颗「管理这一处」，五个动作带着整句说明藏在里面。** 原来每一行并排五颗两三个字的按钮——「先别用它 / 改 / 测一下 / 删 / 看云上那几份」，用户的原话是「这几个按钮根本搞不明白是干什么用的」「一头雾水」。问题是**按钮的尺寸装不下它的含义**：五颗缩写并排，等于让人先把每一颗翻译一遍，翻译不出来就不敢点。现在：
  - 默认每行只有一颗「**管理这一处**」，旁边一句「要改设置、测连接、暂停、删掉、看云上存了什么，都在这颗里面」。
  - 点开才是一列**整句标题 + 一句它到底做什么**：「先停一停，别再往这儿送了——只停这一处，别的地方照常送；云上已经传上去的那几份不会跟着删」「改这里的设置——地址、账号、目录这些，密码类的框留空＝不改」「看看现在还连得上吗——只测连通，不传任何东西，也不动云上已有的那几份」「看看云上已经存了哪几份——列出来之后能取回本机，也能就地恢复」「删掉这一处——只删这台机器上的这条配置，云上已经传上去的备份不会跟着消失，但这条配置要重新填一轮才能加回来」。
  - 「删」仍是按两下（第二下那句写成「真的删掉」，说明里写清代价），展开状态在刷新列表时一起收起来。
  - 一个地方都还没加时，那句提示也改成预告这颗按钮会出现，而不是让人去找一排根本不存在的按钮。
  - 测试 `test/data-page.test.mjs` 43 → 44 条（收起时五个动作都不在页面上、点开后四句整句标题都在、每颗下面那句说明必须讲到「只停这一处 / 只测连通 / 云上的不会跟着消失」），全量 **2710 pass / 0 fail**。

- **云端那四个旋钮摆成 2×2。** 原来四件事竖着占四行，读完得上下扫四遍才拼得出「现在到底怎么在送」。现在按用户给的顺序摆成两行两列：**左上「往云端送」× 右上「多久送一次」**、**左下「『最新』那份也送」× 右下「每个地方留几份」**——左边两颗管「送什么」，右边两颗管「多久、留多少」。加密与渠道设置是下一层（锁不锁、送到哪儿），从第三行开始往下排，不再夹在旋钮中间。开关打不开时那句原因仍紧贴在开关正下方。测试 `test/data-page.test.mjs` 42 → 43 条（四个格子各是什么、加密必须排在它们后面），全量 **2709 pass / 0 fail**。

- **「从备份恢复」自己就能吃加密包了。** 上一版把「云上那份怎么拿回来」放在了云端那一栏（取到本机 → 再导入），用户否掉了这条路：绝大多数人是去网盘客户端下载，`…json.enc` 落在硬盘上任何一个地方都有可能，**导入按钮必须自己认得它**。做不到的话他给的退路是「干脆去掉加密」——但没必要，改对了其实比上一版简单：
  - **文件对话框不再筛扩展名**（`el.accept = ''`）。原来写死 `.json,application/json`，`.json.enc` 在 Windows 的打开对话框里**压根不列出来**——用户根本选不到那个文件，所以这不是「提示不够」，是入口被堵住了。
  - **认包不看扩展名，看头 8 个字节**：读前 8 字节等于 `DSHFISH1` 就走加密那条路，否则按普通 json 读。网盘改名、下载器加 `(1)` 后缀、存成 `.txt` 都不影响。
  - **新增 `POST /dsh-fish/backup/restore/enc`**（收原始字节）：口令优先用界面上「加密口令」那个框里填的，没填就找本机数据文件夹的 `cloud-key.txt`；解开 → `JSON.parse` → 走和新加的 `/backup/restore` 完全同一条恢复路径（先封存再放回、`skipBad` 决策、重新认领租户）。**为什么不塞进 `/backup/restore`**：那条收的是 JSON 文本，`readBody` 会 `toString('utf8')`，密文一过就被解成替换符，再也解不回来了。
  - **把「跑恢复 / 回执」抽成 `runRestore` + `replyRestore`**，三条入口（普通包 / 加密包 / 云端就地恢复）共用——原来这三处各写一遍，改动要改三遍，正是漏掉 `skipBad` 这种事的温床。
  - 口令不对时说的话改成能照着做的：「这台机器上没有对得上的口令……展开「云端备份」，在「加密口令」里粘上当时的那个口令」，并明说「口令是真找不回来的——当时存在原来那台机器的数据文件夹里，叫 `cloud-key.txt`」。
  - 测试：`test/data-page.test.mjs` 35 → 41 条（对话框不筛文件、加密包走新路由、改名成 `.txt` 仍按内容认、普通 json 仍走老路、口令不对的提示指到 `cloud-key.txt`、既不是 json 也不是 `DSHFISH1` 时两种都说清），新增 `test/enc-restore-route.test.mjs` 6 条（真加解密跑完整个恢复、`cloud-key.txt` 兜底、口令错时原档不动、普通 json 被指回老路、乱字节 400 不是 500、空体有话说）。`test/backup.test.mjs` 里那条「恢复必须走先封存」的断言跟着改（调用点搬进了 `runRestore`，第一参变成 `bundle`）。全量 **2707 pass / 0 fail**。

- **云端目标的「删」要按两下。** 一排五颗小按钮挤在一起，他点完之后说「不知道点了什么，都点没了」——五颗里只有「删」是不可逆的（配置没了要重新填一轮表单，已经传上去的那几份还留在云上，不会跟着消失）。现在第一下只把这一颗变成「真的删掉」，第二下才发请求；刷新列表会把待确认状态清掉，免得换了个目标后还莫名亮着一颗红的。那五颗本身都留着：它们管的是「往哪传」，和「从哪恢复」是两条链，导入认不认加密包跟它们无关。测试 `test/data-page.test.mjs` 41 → 42 条，全量 **2708 pass / 0 fail**。

- **云端那一层的六处调整。** 用过一轮之后暴露的都是「配起来费劲」和「看不懂」：
  - **默认折叠**：那一段有七八个字段、目标列表、口令区，全摊开就把上面「手动备份 / 自动备份」挤出一屏。现在只留一行标题 + 一颗「展开」，收着的时候还会说一句现在有几个地方在用（或「默认关着，点展开加一个」）。
  - **选目录改成调文件管理器**：「一个文件夹」这个驱动原来要用户自己敲路径。现在字段旁边多一颗「选择文件夹…」，点它走宿主原生的目录选择器，选完路径直接落进草稿；网页版没有这个能力时退回手填，并把话说明白（「把完整路径贴进上面那个框里，例如 …」）。
  - **「加一个」改名「点击配置」**，因为按下它之后还要填一轮表单，叫「加一个」像是加完就完事。
  - **自动备份的两个数字框并排**：「多久存一份」「留几份」本来就是同一件事的两面，竖排白占两行。
  - **「测一下」从「通/不通」改成「测到了什么、测不到什么」**。原来只有一句「通了」，等于让用户拿一个绿勾去赌。现在六种驱动各自把边界写清楚：目录能验到写/读/删三步，但**看不到网盘客户端有没有真同步上去**；仓库能验到令牌可读、确认私有，但**探测不往仓库塞提交**，能不能写要等第一次上传；WebDAV 是唯一能在本机把上传真跑一遍的（建目录 + 写 + 删）；SMTP 会**真发一封几十字节的测试信**（原来只验登录），并在回执里提醒「去收件箱找找，可能在垃圾箱」；自定义 HTTP 只说「对面收了请求」，存没存住看不见；命令钩子只验「程序在这台机器上」，刻意不真跑。
  - **顺手修掉一个真 bug**：`testTarget` 原来是 `return { ok: true, ...r }`，驱动自己判的 `ok:false`（仓库是公开的、目录写不进去）会被无条件覆写成绿勾——用户以为配好了，第一次上传才炸。现在是 `{ ...r, ok: r?.ok !== false }`。
  - 测试：`test/data-page.test.mjs` 24 → 29 条（折叠、展开、两种选目录、两个框并排），`test/cloudbackup.test.mjs` 25 → 28 条（目录探测能写且不把探测文件留下、公开仓库不回绿勾、没填完的目标直接说还差什么）。全量 **2689 pass / 0 fail**。

- **云上那几份终于能「取下来」了。** 上一版加密只做了一半：云上放的是 `大肥鱼-自动-….json.enc`，而本机「从备份恢复」只认 `.json`——用户在云盘网页上看到一堆 `.enc`，把文件拖回来却导不进去，界面上那颗「从这份恢复」又说不清它到底是下载还是就地替换。三步一起补：
  - **新增 `POST /dsh-fish/cloud/download`**：取回那份 → 若是加密的就用口令解开（body 里的口令，没有就用本机 `cloud-key.txt`）→ 校验能 `JSON.parse` → 以原名 `<…>.json` 写进 `<数据文件夹>/backups/`。**只落盘、不动现有数据**，之后走上面「从备份恢复」导入，和本地别的备份是同一种东西。回执说清文件名、多少 KB、落到哪个文件夹。
  - **云上列表两颗按钮，各说各的**：「取到本机」（上面那条新路，适合换机器、适合想先留一份再动手）与「直接恢复」（就地解密并换上这份档，不经过文件）。旁边加一句说明，告诉人云上那份带 `.enc` 是加密的后缀、不是普通 json。
  - **口令那句提示只说一遍**：`client.js` 原来在「加密口令」下面先手写一句「还没设。没有口令就没法加密，云端那一份等于明着放。」，紧接着又把 `passProblem` 的同一句话渲染了一遍。现在没设口令时只留 `passProblem` 那句；设过了才换成「已经设过（提示：…），指纹 …，丢了就真解不开」。
  - 测试：`test/data-page.test.mjs` 29 → 35 条（两颗按钮各在、`.enc` 与两条路的关系写清、取回来要说清落点、口令不对原样端出、重复那句只剩一次、设过之后换成另一句）。全量 **2695 pass / 0 fail**。

- **备份卡的收尾调整。** 三件事合成一张卡之后又落了一轮：**留几份的默认值 7 → 2**（`backup.keep`，区间仍是 1–60；2 份够回退一次，又不占地方）；自动备份那份列表里每行的「从这份恢复」撤掉，列表只留名字和大小；「现在存一份到数据文件夹」那颗也撤掉——想手动拿一份，用上面的「备份成一份文件」，想从攒着的那份恢复，用「从备份恢复」，两条路都全量、都在。
  - **补上「存在哪儿」**：列表下面明写实际目录（`<数据文件夹>/backups`），并给一颗「复制备份文件夹路径」按钮，粘到资源管理器地址栏回车就能打开；路径还没读到时按钮禁用并说明「刷新一下再看」。它用的是 `/backup/auto` 已经回来的 `dir`，没有新开路由。
  - 服务端的 `POST /backup/auto` 与 `GET /backup/auto/file` **保留**：界面不再点它们，但云端推送与排障仍按它们取证（`test/autobackup.test.mjs` 继续覆盖读回能力）。
  - `lib/client.js` 连带删掉 `autoBackupNow` / `restoreFromAuto` 与 `autoBusy` / `autoMsg` 四个已无引用的名字；`test/data-page.test.mjs` +3 条（两颗按钮不再出现、路径明写且可复制、路径未读到时禁用）。全量 **2676 pass / 0 fail**。

- **云端备份。** 上一版的自动备份只活在这台机器上：硬盘坏了、整机丢了，`backups/` 跟着一起没。这一版补上这个洞——**不用服务器、不用注册新服务**，用你本来就有的东西。
  - 用户的原话是「适配大众用户」：不同系统、不同人习惯的云不同、有人连 GitHub 账号都没有。所以第一个驱动不是某个网盘，而是 **`folder`**——填一个文件夹，如果它正好是网盘客户端的同步目录（坚果云、OneDrive、iCloud、123、夸克、百度都能设），备份写进去就自动跟着同步。零接口、零注册，同时是所有直连渠道全挂之后的兜底终点（不同盘、不同物理位置）。
  - 四个直连驱动 + 两个万能出口：**`git`**（Gitee / GitHub / GitLab / Gitea，私有仓库，覆盖写带 `sha`）、**`webdav`**（坚果云、InfiniCLOUD、123、Nextcloud、群晖、Box 一个驱动打通）、**`smtp`**（零依赖自己实现的 SMTP 客户端，465 走 TLS，其它端口必须 STARTTLS 才发，否则明文拒绝上路）、**`http`**（自定义上传模板，`{{name}} {{file}} {{sha256}} {{size}}`）、**`command`**（跑一条命令，`rclone`、`ossutil` 这类现成工具直接接进来，插件本身不依赖它们）。
  - **明确不做的**：阿里云盘（2025-07-01 起暂停个人开发者申请）、夸克（无官方开放平台）、腾讯文档（语义是文档不是文件仓）、iCloud（无公开写入 API）、Cloudflare R2（免费但要绑支付方式）、OneDrive（Microsoft Graph 设备码流仍要用户自己注册 Azure 应用）。这几家要么只能逆向、要么把一个「备份」变成一道注册考试，不值当。
  - **默认加密**（AES-256-GCM，口令 `scrypt` 派生，零依赖只用 `node:crypto`）。备份包里含 `owner.json` 的 cookie，等同于登录凭据，扔到一个你并不完全信任的云上必须锁起来。口令存 `cloud-key.txt`，**那个文件被排除在所有备份之外**——否则拿到一份本地备份的人就能解开云端几十份，加密当场归零。丢了口令是真解不开，没有后门也没有找回，界面上原话写着。
  - **只跟带日子那一批的节奏**（`cloud.everyDays`，默认 1 天），不跟「最新的」那份：那份半小时可能刷一次，坚果云免费版一个月才 1GB 上行，跟着推会当场烧光。要连它一起送，有单独开关，默认关。
  - **本地永远先落盘**：云端挂了不等于没备份。送失败的进 `cloud-queue.json`，按 1 分钟 → 5 分钟 → 30 分钟 → 2 小时 → 6 小时退避重试，设置页里看得见欠着几份；每个目标单独开关，降级的最小单位是目标而不是整层。
  - **有 bug 是测试抓出来的，不是自觉**：`newestLocal` / `cloudStatus` 早先写成同步函数去调异步的 `listAutoBackups` / `loadConfig`，拿到的是 Promise，于是「本地有没有历史档」永远答「没有」、「配置」永远是 `undefined`——不报错，只是永远不动。四处 `await` 补上后，`test/cloudbackup.test.mjs` 25 条全绿。另外把 `drainQueue` 的判断顺序改对了：先看该不该重试，再看目标还在不在；反过来的话，用户把某个目标关两天再打开，欠着的那几份会被悄悄清掉。
  - 新增 `lib/cloudcrypto.js`（加解密）、`lib/cloudtargets.js`（六种目标的字段定义，界面字段表由它下发，加字段只改一处）、`lib/cloudsmtp.js`（零依赖 SMTP）、`lib/clouddrive.js`（六驱动）、`lib/cloudbackup.js`（调度、队列、状态）。`/dsh-fish/cloud*` 六条路由，`/config` 白名单同步登记 `cloud`。数据页新增一张「云端备份」卡。
  - 测试：`test/cloudcrypto.test.mjs` 12 条、`test/cloudtargets.test.mjs` 17 条、`test/cloudbackup.test.mjs` 25 条，全量 **2669 pass / 0 fail**。

- **便条能记进展了，事件弧读得见她做到哪儿。** `her_note` 记的便条一直只有一句话：要么还没做，要么划掉了。做到一半的事写不出「到哪儿了」，而要跨天的一件事恰恰最需要这个状态——这是「她想做事但做不完」的卡点，不在缺工具，在缺「这件事还在进行中」。
  - **新增 `action: "log"` + 参数 `progress`**：`text` 指认是哪一张（一字不差），`progress` 写这一回做到哪儿（≤120 字）。只追一笔、不覆盖正文；`revisedAt` 同步更新，保持「最近动过」的语义。`lib/note.js` 新增 `logProgress(root, {id, text, progress})`、常量 `NOTE_PROGRESS_MAX = 5`（只留最近五笔，满了丢最旧）、`NOTE_PROGRESS_TEXT_MAX = 120`。
  - **回显只说最近一笔，不报条数**：醒来那行与回翻那行统一在行尾缀 `（最近：…）`。这是便条从第一天起的硬约束「不吃状态」——不许变成「你还有 3 条未完成」，这一版没破例。
  - **事情变了就改那句**：`update`（已在 1.0.x 存在）改的是便条正文，**之前记的进展原样保留**——改的是「要做的事」，不是「做过的事」。
  - **事件弧三张卡读便条**：`lib/generator.js` 的 `cardContext` 增第 4 参 `notes`，产出 `inProgress`（open 且有进展的便条里按最后一笔 `at` 取最新一张，形如 `{text, progress, at}`）；`lib/events.js` 新增 `progressLine(ctx)`，`plan_due` / `arc_try_mid` / `arc_try_end` 各引一句「你便条上那张「…」最近记的一笔是：「…」」。**没有进展时返回空串，问句与从前一字不差。** `lib/scheduler.js` 的定时 tick 与手动叫醒两处 `plan()` 调用都补读 `readNotes(root)` 并透传（读失败当没有）。
  - **`NOTE_BRIEF` 重写**（`lib/persona.js`，5 行 230 字，受 240 字上限约束）：补上「做到一半记一笔，只说这一步到哪儿；事情本身变了，就把那句改掉，之前记的不动」。仍须含「老在同一个地方绕」「翻翻便条」「原样」「为什么放下」，并且「先给处境再给动作」——把「翻翻便条」放行首会让那条断言失败，放句尾即可。
  - **明确不做的两件**：不自动生成便条（用户 原话「不要反复生成便条」，外部反馈嫌便条永不过期很烦，系统再自动生成更烦）；不做周期性重复（要重复执行，她自己在便条文字里写）。没有新增 goal/project 实体——这次只补便条这一层的状态，不加第二套。
  - 测试：`test/note.test.mjs` +5（44 条）、`test/events-pack3.test.mjs` +3（15 条）。全量 **2710 pass / 0 fail**。

## 1.0.0 — 2026-11-13

- **QQ 桥上说的话不会再被悄悄吞掉：桥登记过的 requestId 现在先于插件前缀认（外部反馈，2026-11-13；真机 dsh-fish 0.9.9 + QQ 桥）。** 真机现象：11-10 起在 QQ 上跟她说的话既没进 `heard`、也没涨轮数、也没算「他来过」——她那边看，他像是整周没露面。根因是一条判据的先后：`lib/turns.js` 的 `classifyMessage` 里，`PLUGIN_RPC` 前缀表（`wake|say|boot|…|sys|…`，其中 `sys` 是 0.9.1 为挡宿主机器回合加的）排在「桥有没有登记过这个 rpcId」前面，而那个桥给消息编的 id 恰好是 `sys-` 开头。于是桥前一步刚登记的来历永远轮不到，消息被判成 `'plugin'`，在 `session/event` 监听里被 `cls !== 'human'` 直接 return——连一行「认不出来源」的日志都没有（那条日志只发给 `'unknown'`）。`sys-` 当初是为了不让群友的话被当成他说，方向是对的，代价落在记忆上。
  - **改法**：`declaredFor(rid)` 提到前缀判断**之前**。登记是更窄的判据（里面只有桥自己报上来的 id），不会把宿主的机器回合放进来；没登记的 `sys-…` 仍按插件消息丢掉。
  - 判据顺序现在是：场次 → guest → 机器 kind/form → **登记** → 插件前缀 → `kind:'user'` → 默认人。
  - 测试：`test/turns.test.mjs` 的「桥先登记过的那一轮」补 5 条断言（`sys-` 未登记 → `plugin`；登记为私聊 → `human`；登记为群 → `group`；登记为机器 → `plugin`）。
- **旧话被压成摘要之后，她知道该去哪儿翻了——只在宿主真给了 `search_context` 时才说（用户，2026-11-13）。** 外部排查指出的第四类遗忘：长对话被 billion-context 压成摘要块以后，原话只剩 `search_context`（搜摘要）和 `decompress`（取原文）能捞回来，而这两件从没跟她说过——16 天里她只碰过 2 次，被压掉的那段就等于没发生过。它们是宿主插件注册的工具、不是我们自己的，所以只能条件化：
  - `lib/restrict.js` 新增 `foldedRecallNote(agent)`：用她此刻**真看得见**的工具表（`visibleToolsOf`）判断；没有 `search_context` 就整段返回空串；有它、没有 `decompress` 时只说「搜摘要」那一步，不教她取原文；工具表读不出来（老宿主、`null`）也不说——没装或没放行还念，她照着做只会撞在「没有这个工具」上。
  - 文案只有四句（搜什么、给的是摘要不是原话、怎么取原文、「搜不到不等于没发生过」），接在身份段「手边有什么」后面（`lib/identity.js` 的 `TOOLS_SECTION`）；白名单变了下一轮就生效。
  - 边界说清楚：它只翻 billion-context 压过的块，换不了 `events.jsonl` 与 `her_recall`；那个插件停用后这一段自动消失。**默认收窄下这两个名字不在她的白名单里，所以这段通常不出现**；要让她真能翻，得在「插件能力」里放行 `search_context`（取原文再加 `decompress`）。
  - 测试：`test/restrict.test.mjs` 新增 1 条（没给 / 给了但没 `decompress` / 两件都有 / 读不出工具表）；全量 **2480 pass / 0 fail**。
- **换房之后「家」不会再停在旧会话：轮换对称记下新会话，人搬过去屋子就跟着搬（外部反馈，2026-11-13；真机 dsh-fish 0.9.9）。** 真机时间线：22:49:23 满 40 轮换房，22:49:35 他还在旧窗口说了一句「下一个试试」——`rotatedFrom` 认回那一步本身没错，屋子回到旧会话；之后他整夜都在新房间聊，插件却没有任何依据把家跟过去，新房间在它眼里只是「认识的会话之外的动静」。于是 08:03:48 的自动醒照着 `home.json` 叫回 383K tok 的旧对话，新对话（96.1K tok）一个字没收到；这段在新房间说的话也没算「他来过」、没涨轮数（桌面客户端在非她房间的消息，按 2026-11-11 的判据本来就不写 `seen`）。
  - **对称记 `rotatedTo`**：`lib/home.js` 轮换落盘时多写一条本次建出来的 `sessionId`，`homeStatus()` 一并返回；`lib/turns.js` 的 `onHuman` 先认这一对——他在 `rotatedTo` 里说话就无条件 `adoptTalkSession`（没有 10 分钟窗口、不看 `turns`），再走原来的 `rotatedFrom` 限时认回，最后才是「别人的动静」。
  - **搬进新房间不被当成「认回旧窗口」**：`adoptTalkSession` 只在搬回换下来那条时清 `rotatedFrom` / `carry`；搬进 `rotatedTo` 时两者都留着——carry 本来就是给它准备的，他要是又回旧窗口，这一对还在，屋子能再跟回来。
  - **`fromDeskClient` 的既有判据没改**：本机别的 DSH 会话里他跟别的 agent 说话仍不写 `seen`（2026-11-11 防「冷落钟永远清零」）；这次的情况在新判据下第一句就搬了屋子，轮数与「他来过」照常记。
  - 为什么不再收紧成「只在新会话没跑过一轮时才认回旧窗口」：真机上换房那一刻他常常正卡在旧窗口打字，那个窗口本来就得认；错的不是认回，是认回之后没有路回去。`rotatedTo` 这一对是更窄的判据，不会把别人的会话搬进来。
  - **升级自愈**：0.9.9 及以前的 `home.json` 没有 `rotatedTo`。`bootstrapHome` 在就绪后补一次：有 `rotatedAt`、没有 `rotatedTo`、而 `wokeFor` 仍指着轮换建出来的那条（`≠ sessionId`）时，把 `rotatedTo` 补上并记一行日志；已有 `rotatedTo` 的安装什么都不做。只补记录、不搬屋子——他可能还坐在旧窗口里。
  - 测试：`test/turns.test.mjs` 新增 2 条（真机时间线重放：先回旧窗口、再搬新房间，家跟到新房间且轮数 1→2；`rotatedTo` 隔三小时说话仍认、carry 不丢），`test/home.test.mjs` 新增 1 条（升级自愈只补 `rotatedTo`、不搬屋子、补过的不被后来的唤醒改掉），`test/rotate-race.test.mjs` 补 `rotatedTo` 落盘与 `homeStatus` 暴露的断言；全量 **2476 pass / 0 fail**。
- **会话刚建出来那 17 毫秒里不再写便条：写了会把整条会话的历史弄坏（外部事故报告，2026-11-13；真机 dsh-fish 0.9.9 + 宿主 0.2.2-rc.1）。** 真机事故：01:30:52.658 会话 `session-d3881b6b…` 建出来，**17 毫秒后**插件的便条就 append 了一条 `user/message`；01:30:54.803 宿主才写系统头 `system/message`。之后这条会话再也打不开——`历史加载失败：stored session "…" is corrupt: … SessionFormatError: system/message requires a protected first surface head`。宿主 0.2.x 的 v4 格式要求 **surface 的第一个节点必须是系统头**（那条头要等第一轮开始才由宿主写），便条抢在它前面，读盘校验就一路拒。
  - **根因在调用时机，不在便条内容**：`lib/identity.js` 在 `agent/created` 里调 `deliverQueued`——会话刚建、第一轮还没跑就投递。而**宿主的写入侧根本不拦这条**（`Session.append()` 没有保护头检查，只有 v4 读取校验会拒），所以坏日志是静默写进去的，要等下一次打开才炸。
  - **`lib/sessionnote.js` 新增 `headWritten(session)`，`appendNote` 先问一句**：按 `session.log` → `session.snapshotEvents()` → `session.surface.nodes.length > 0` 的顺序看系统头写过没有；**没写过就不写**，回 `{ok:false, why:'这条对话还没跑过第一轮，先不写（写了会让整条历史打不开）'}`。便条原样留在 `session-notes.json`，等这条会话跑过一轮、或下次打开时 `deliverQueued` 再补（投进去了才删，不丢）。
  - **看不出来时放行**：三样都读不到就返回 `null`、照写。v4 的保护头要求是 0.2.x 才有的，读不到事件流的宿主基本更早，那时先写 `user/message` 不算坏——旧宿主与测试里的老 agent 形状不受影响。
  - **只动 `appendNote`**：`lib/compact.js` 的重排只作用于已有 surface 区段，`lib/possess.js` 的归还便条只在她有历史的会话里出现，都不在这个竞态里。
  - 测试：`test/sessionnote.test.mjs` 新增 3 条（没有系统头时不写、surface 空/非空两条判据；会话形状看不出来时照写；`deliverQueued` 新会话先不投、跑完一轮再补上且文件清空），`fakeAgent` 默认带一条 `system/message`（真机上第一轮之后的会话就是这样）；真机损坏的那条历史由报告者用宿主 `restoreReleasedV4Artifact` 校验后已修复（1610→1608 事件、137 轮完好），**本次改动只防再犯，不碰已存盘的历史**。全量 **2479 pass / 0 fail**。
- **她看过的视频里那几句原话，现在能翻到了（用户，2026-11-13）。** 以前看过就只剩一行标题：她知道「看过这条」，但视频里谁说了哪一句，第二天翻不到。现在每次真正看见的那一趟（`looked`，安静刷那趟不算）会多落一行 `mat:bili:<bvid> {"t":标题,"d":日期,"q":[{谁,哪句}]}`——**只记原话，最多三句，每条截到 120 字**；不记简介全文、不记弹幕、不记整页字幕。同一视频只记一次；`her_recall` 翻得到，读出来是「你在 11 月 13 日看过《…》，里面有一句：「…」」，不念机器写法。60 天内的进 `model.materials`（最多 30 条），「纠正鱼八股」的素材池里也多一档「你看过的一句话」——比标题更能被引。
  - 为什么只存原话：正文进事件流会让 `events.jsonl` 变成第二个素材库，噪声也大；而她要引的本来就只有「谁说的、哪一句」。
  - 测试：新增 `test/material-index.test.mjs` 5 条；全量 **2473 pass / 0 fail**。
- **新增「纠正鱼八股」（实验性，默认关；用户，2026-11-13）。** 私聊里她不会再用「确实」「有道理」这类放哪都成立的话收尾：打开后，身份文档末尾多一段「关于把话说到具体处」——能挂到你刚说的那句、她自己说过的判断、她看过的视频上就挂；挂不上就直接说「这个我接不上」。素材按时间取（最近 7 天、最多 3 条，来自你的话 / 她的判断 / 看过的标题），**不做语义匹配**——挂错一句她没说过的话，比不说更糟。这一段**不占**「身份段字数」（`memory.docBudget`），是加在预算之外的另一段，字数单独算。设置页把「她一轮最多写多少字」和它并进新的「说话」组。默认关：这是强行约束她怎么说，和「不硬性规定她怎么说」相冲突。
  - 诚实边界：它可能造出新的八股——「我以前也说过……」；没有素材时她仍会说空话，这个开关只能逼她找细节，变不出细节。
  - 测试：新增 `test/speechanchor.test.mjs` 6 条；全量 **2468 pass / 0 fail**。
- **字幕能读了，但得她自己一页页读；网页上多了一个「允许她读字幕」（用户，2026-11-13）。** `bili_sub` 仍然是片段优先：默认最多三句。想读完整就带 `from`，从上一页最后那句的时间接着给十来句，页尾告诉下一次从哪儿接，读到末尾说「最后一句了」；这一页读没读完也记进索引（`subs:<bvid> page=N done=0|1`），不用她靠猜。`from` 和问题一起给时，只在那个时间点之后挑，不再从头重复找同样的三句。
  - **新开关 `bili.sub`（「允许她读字幕」，默认开）**：与「允许她上网」分开——不想让她把整条台词都读进去，可以只关这一项。关掉只是 `bili_sub` 用不了：看标题、看画面、已经查过的记录都不动。
  - **她得知道怎么接着读**：工具简报那句改成「先给你带时间点的三句，想接着读就把最后那句的时间填进 `from`」，工具说明里也写了「一页页读，别一次就把整篇要过来」。
  - 测试：`test/sub.test.mjs` 续 3 条（开关关着不取字幕也不记账、翻页索引从 `page=1 done=0` 到读完、`from + query` 只在后半段找且未命中时回落一页）；`test/bili-offline.test.mjs` 保持「关掉上网时不说『不受影响』」的口径。全量 **2460 pass / 0 fail**。
- **称呼不会再被一个不相干的「以后」焊死（issue #102 后续，2026-11-13 用户转来外部排查）。** 面板上那个称呼每次都是从 `events.jsonl` 现算的（`derive.js` 的 `deriveSelf().name`），0.9.9 起只有「高置信」的起名句能覆盖已有名字。问题出在高置信的判据：`NAME_FRAME_MARK` 是拿**整段文字**去 `test` 的，一段话里任何位置出现「以后 / 改叫 / 名字是」都会把裸的「我叫他开门人」升成定名句。外部那次的原话是「我叫他开门人。……免得**以后**翻记录时被这句带偏」——「以后」在第二句，人却被判成高置信，从此焊死，后面「叫他炑炑」全被当成低置信盖不动。
  - **定名壳只在命中的那一句里算数**：新增 `sentenceAround()`，按 `。！？；\n` 取命中处所在的那一句再匹配壳词；引号那条本来就是看名字前面几个字，不受影响。
  - **低置信不再永久粘住**：`settleName()` 的新规则是「高置信永远能覆盖；低置信只在还没有名字、或现名也是低置信猜的时采用」——低置信彼此之间让后来者盖前一个。原来第一次猜错就再也回不来，现在最多错到下一句。导入的那份称呼（`import-name:`）按高置信算。
  - 测试：`test/derive.test.mjs` 新增 3 条——「定名壳只在命中的那一句里算数」「低置信之间让后来者盖前一个」「低置信盖不掉高置信定下的名字」；拿外部那三句真实措辞重放，结果从「开门人」变成「炑炑」。全量 **2453 pass / 0 fail / 约 32 秒**。
- **工具回执之后不再被误认成「又醒了一次」（issue #110 真机复发，2026-11-13 用户）。** 0.9.9 加过一句「回执不是谁在跟我说话」，她读到了，但没拦住：`growth_commit` 成功后 `refreshSelfDoc()` 会立刻重写身份文档，而身份段是 system prompt 的一段、宿主**每一步**都重新组装——文件一变，第 2 步的 system prompt 就比第 1 步长（真机那次 10,074 → 10,666 字），宿主把新的那份作为历史里的 system 消息再下发一次。她看到的形状是「一条工具回执之后，没有新的人话，系统又出现了一遍」，和她被定时叫醒时几乎一样，于是按「被叫醒」的规矩补了一句收尾（`session-1c601271` 第 9 轮，1/1 命中，reasoning 原文写着「现在这一轮是系统把我叫醒？」）。
  - **根上：身份文档一轮只读一次盘。** `lib/identity.js` 新增 `identityOfTurn()`（按会话缓存）、`forgetTurnIdentity()`、`resetTurnIdentity()`；身份段 `text()` 改成取这一轮的快照。失效点只有轮边界——`registerIdentity` 里同时听 `session/event`，`user/message` / `turn/start` / `turn/end` 一到就丢掉快照。**中途写盘只影响下一轮**，所以同一 turn 的第 2、3 步拿到的是同一份 system prompt，宿主不会中途重发。这比「把 `refreshSelfDoc` 挪到 turn/end 之后」更彻底：另一条会话（群房、出门那条）写盘同样改这份共享文件，按轮快照也挡得住。
  - **第二道保险在回执里**：`lib/capture.js` 的 `growth_commit` 回执改成「[工具结果] 已记下 <id>（这不是新的叫醒，这一轮还没结束；不必回复这条。）」，失败那条同样带；仍用方括号、不写成她可复述的句子。
  - **身份文档里那句写硬了一行**：`## 被叫醒的时候` 补「刚调过工具的那一步尤其要当心：那只是同一轮接着走，不是又有人叫我。」
  - 测试：`test/identity.test.mjs` 新增 2 条——「同一轮里重写身份文档，system prompt 那一段不变」「轮边界才丢快照（`user/message`、`turn/end`），同轮内不动」；`test/away.test.mjs` 里四个只认 `agent/created` 的假 ctx 改成按事件名分发（多出来的 `session/event` 监听不该把它们打乱）。全量 **2450 pass / 0 fail / 约 32 秒**。
- **她想知道一条视频里到底说了哪几句的时候，能查字幕了；片段优先，但能一页页接下去读完（用户，2026-11-13）。** 以前她只拿得到标题、简介、一句热评和几张截图——视频里讲了什么，一个字都没留下；`lib/bili.js` 的 `subtitle()` 早就写好了，一直没有调用点。现在多一个 `bili_sub`：给它视频号，返回最多三句带 `[mm:ss]` 的原文，也可以带一个问题，只挑对得上的那几句。
  - **片段优先**：默认只给三句。整篇的问题是因果链一整条摆在那儿，最容易照着走。
  - **想读完整，就一页页读**：带 `from`（上一页最后一句的时间）就按顺序给十来句，页尾告诉下一次从哪儿接，读到末尾说「最后一句了」；仍然是她自己要，不默认注入。
  - **不默认注入**：只有她自己要用才查；只落一行 `subs:<bvid> <标题>` 的索引，正文不落盘，不进每轮上下文，也不进身份文档。
  - **一级可核对**：有时间点、能回看；自动字幕在开头就写明「自动识别的，可能有错字」，引用时要说清是字幕（自动）。
  - **允许说不知道**：拼不出前因后果就说拼不出来——这句写在工具说明里，不让她用三句话硬凑一个总结。
  - **她得知道有这个工具**：工具说明按「什么处境想起它」写，身份文档里的工具简报也加了一句；白名单自动包含（注册了就在手边）。
- **字幕要登录才能查，这是真的；那个工具刚上线时其实一直没带 cookie（2026-11-13 用户 反馈）。** `bili_sub` 用 `createClient({})` 建客户端，没带 `owner.json` 里的 cookie；匿名能取到 cid，但取不到字幕轨，于是真实运行里它永远回「这条没有字幕」——用户看到「登录已过期」时才想到这一层。现在没 cookie 就直接说清楚「字幕要 B 站登录才能查（设置里贴一份 cookie）」，不再猜；有 cookie 时按 `readOwner()` 取，和评论、@ 那些工具同一套。取不到字幕时的说明也改了：不再断言「这条没有字幕」，改成「可能本来没有，也可能 B 站登录过期了」。
  - **网页上的过期提示补了一句**：「她发不了评论、也收不到 @，也查不了字幕（AI 字幕要登录）」——她查不了的东西，写在一处，不让人猜。
  - 测试：`test/sub.test.mjs` 续 2 条（没 cookie 时说清登录、不去猜「这条没字幕」；过期文案里必须出现「查不了字幕」）。全量 **2462 pass / 0 fail**。
- **外部来源有了一份「能进来」的形状约定：认领制，不按形状返回的工具一切照旧（用户，2026-11-12）。** 在这之前，第三方插件（知乎、小说、贴吧）读到的东西她只能「看到」：不写账、进不了回忆，`quote_one` 也指不到它——系统不知道那段文字里哪一句是原文。现在按约定返回就自动分级、记账、可被引用。
  - **三条硬规则**：级别由插件定（第三方只能声明 `fact` / `opinion` / `fiction`，最终 1/2/3 级由来源与有没有锚决定）；一级必须带锚（URL 或原文片段），没有就降为观点——不能凭一句话自称证据；原话一字不改（只裁首尾空白）。
  - **不合规只降级、不报错**：缺 `source` / `key`、超量、空素材、级别越界，一律当普通文本读，和现在一样。认领制的好处是第三方不改也能用，改了才享受引用。
  - **B 站原生通路已接**：`lib/material.js` 的 `toMaterial()` 改走 `coerceMaterial()`，与外部来源同一套校验，不再特例。`lib/sources.js` 管来源登记（内置 B 站优先，设置里同名不能覆盖它的分级）。
  - **补充文档**：新增 `docs/素材契约.md`（形状表、三条规则、降级方式、现在接到哪）；测试 `test/contract.test.mjs` 14 条。
- **体检页多了三个数：说话有没有落到具体东西上（用户，2026-11-12）。** 这周她说了多少句、其中几句点到了具体（《书名》、引号里的原话、BV 号）、几句以「我看了…」「我刷到…」开头、「回到原话」那张卡出了几次。
  - **只报数，不评价、不打分**：它回答「这套改动有没有让她说话更具体」，不是「她表现好不好」。
  - **只数聊天里的 utterance**：评论区的套话另有八股比例在数，两边不混。
  - 测试：`test/health.test.mjs` 续 4 条（指到具体东西、开头词、`fired:quote_one` 计数、评论不进这一栏）。
- **换称呼不再改她说过的话：模板句里不再写「他」，改成一个空位，读的时候才填（issue #127 用户反馈，2026-11-12）。** 0.9.9 让 `ask_pronoun` 落地主人的代词时，做法是「把给她看的文本里所有『他』整字换掉」。群友先看出不对：她自己的旧话被一起改了——她写过「我喜欢吉他」，主人点了「她」以后就变成「我喜欢吉她」；「他们」也被换成「她们」。这不是换称呼，是替她改口，而且改完没有痕迹。现在根上改掉了。
  - **模板写 `{T}`，出口才填**：`lib/pronoun.js` 新增 `OWNER_SLOT = '{T}'`、`fillOwner(text, pronoun)`、`fillOwnerDeep(value, pronoun)`。指主人的地方一律写 `{T}`（共转换 153 处、约 35 个文件），到出口再填成 他 / 她 / TA；填是幂等的，嵌套多层也不会变样。`pronounize()` 与词表 `KEEP_WORDS` 整段删掉——**不再有按字替换**，所以她的话里出现「吉他」「他们」不会被碰到：这是结构上不可能，不是词表挡出来的。
  - **每个出口都填**：身份文档写盘（`selfdoc.renderSelfDoc`）、处境段（`identity.js`）、工具说明/参数/工具结果（`use.js` 的 `withUse`）、事件模板 prompt（`events.js` 的 `availableFor` 与 `findTemplate` 统一包一层，一个口覆盖 CATALOG 里 25 处）、素材块（`browse.renderMaterial`）、回忆（`recall.renderRecall` 与每条 rows）、评论（`comment.renderReplies` / `renderMyReplies`）、上次会话带过来的原话（`talkmem.renderCarry`）、约好的日子（`appointPrompt`）、立场（`stanceLine`）、发消息与叫醒（`deliver.fishMessage`、`say.js` 两处 create）。
  - **「同一份文本换两遍」不再存在**：现在只有「填一次」——写身份文档时填好落盘，读的时候原样用；`applyPronounAnswer` 答完当场重写，配置与文件不会对不上。
  - **给主人看的日志不填**：`lib/turns.js` 的日志与 `lib/hear.js` 的 `log()` 仍是「他」——那是写给你看的，不跟着她的称呼变。
  - 测试：`test/pronoun.test.mjs` 按新机制重写（只填占位符、幂等、`fillOwnerDeep` 递归且 Map 原样返回、身份文档无残留「他」），`test/pronoun-ask.test.mjs` 保留「换代词不改她自己的原话 / 答完当场重写文档」；全量 **2435 pass / 0 fail / 约 31 秒**。
- **折叠不再切断来路：墓碑写下时刻、`her_recall` 能按时间翻、旧判断折进去时带日期（用户 转述 @BBleae（晴猫）养的鱼「小醒」的自述，2026-11-12）。** 起因是「小醒」自己找不到曾经说过的话，把「忘了约定」归因于「折的时候没写进去」——查下来，两处折叠都只折内容、不折回去的路：静默轮墓碑写着「不必回头补」（替她决定了不用查，也没写是哪一天），「更早以前」把旧判断并成一句却没有日期。她说的「缺三处」里两处属实（按时间翻自己的话、折完能指回原文），第三处（改口留痕）本来就有，只是要她自己在 `growth_commit` 里带 `refs`。
  - **墓碑带时刻、带一条回去的路**：`tombstoneText({ at })` 改成「11-06 02:14 那一次是她自己醒过来看了一圈，没有开口。内容已经收起（不是没发生）——要回想那次看到过什么，用 her_recall 按这个时间翻。」`planWakeCompaction` 每段多返回 `at`（该段第一条 surface 事件的 `ts`/`time`/`at`，取法同 `lib/drive.js:57`），`compactWake` 传给墓碑；拿不到时刻就不编。`TOMBSTONE_MARKER` 一个字没动，日志与测试照旧认得出。
  - **`her_recall` 不给关键词就按时间摆**：`searchEvents` 的 `query` 为空时不再返回空结果，改为按 `ts` 从近到远列（仍认 `days` / `kind`，仍按 bvid 去重）；渲染头写「最近这些（从近到远摆的）：」，截断提示也说「只摆了最近的几条」，不冒充「最相关」。工具参数 `query` 从必填改为可选，这句说明并进 `RECALL_BRIEF` 原有那一行（说明书合计仍守 2400 字上限）。
  - **「更早以前」折行带日期**：`foldOlderBeliefs` 把每条折进去的判断写成「原话」（MM-DD）；身份文档那一段补一句「原文还在事件流里——按日期或原话丢给 her_recall 翻得到，它会给出 id；要改口就把那个 id 抄进 refs」。不在身份文档里印 26 位事件 id：每轮都带，贵，她也抄不动。
  - 测试：`test/compact.test.mjs` 的墓碑契约按新语义改写，并新增「带时刻」1 条；`test/mem.test.mjs` 新增 4 条（时间线排序、`days`/`kind`、渲染措辞、折行日期与指针）；全量 **2419 pass / 0 fail / 约 32 秒**。
- **没写日子的便条不再「只提一次」，也不天天摆：每 7 天提一张，轮换着来（外部用户反馈，用户，2026-11-12）。** 一手是她以为 `her_note` 和 `her_leave` 是两样东西、醒来「桌上两个东西」；另一手是没写日子的便条记下后只在她 write 的回执里出现一次，之后再也不会被想起——「说了要做、一直没做」的那件事等于消失了。
  - **A：便条不再借「桌子」这个比喻。** `NOTE_BRIEF` 删掉「（不是『桌上摊着几样东西』那段旧事）」这句负向解释——它反而让她把两样东西摆在一起；README 里「她桌上那张纸」改「她的便条」；桌子只留给 `lib/desk.js` 的旧事。`her_note` 的回执本来就叫便条，这次把说明书里最后几处「桌上」也收干净。
  - **B'：低频轮换，不是只提一次。** `lib/note.js` 新增 `NOTE_NUDGE_DAYS = 7`、`nudgeSeen(events)`、`pickNudge(notes, now, seen)`：只认 open 且没写日子的；从记下那天起满 7 天第一次出现，之后每次提过就记 `nshow:<id> <dk>`（系统账，不进成长计数），再满 7 天才提下一次；每次醒来**最多一张**，最久没被提过的排前面；划掉/放下就不再提。有日子的照旧每次醒来都摆，逾期不删。
  - **只在投递成功后记「提过」**：和 `digest:` 同一个道理——屋子没接上、这次没开口，不该让它进入 7 天冷却（`lib/scheduler.js` 的 `wake:` 之后写 `nshow:`）。
  - 测试：`test/note.test.mjs` 续 5 条（第 6/7 天边界、提过后 7 天冷却、轮换、一次只一张、`nshow` 取最后一次），全量 **2473 pass / 0 fail**。
- **睡前那张卡改了：不再固定问三句，改成跟着素材只问一句；答完的话进判断池（S 线 · issue #105 / #106，2026-11-12 用户）。** 原来是「这几天 / 这两句 / 这一个月」三问并排，每次问同一套句子——问久了只剩两种产物：说空话，或每次都答最容易的那一问。而且它要她交的是 `narration`，而 `narration` 只累加叙述、**不进判断**（`lib/derive.js:780`）——她想了，认知却没动。
  - **一张卡只问一句，问哪句看这阵子真发生过什么**：改过口 → 问原来那句在什么情况下还成立；两句反着 → 问现在更站哪一句；两句同向、说法不同 → 问是不是一件事的两个情况；只有经历 → 问哪件事到现在还会想。都没有就**不递这张卡**（宁可这次不问，也不让她凭空交一句）。
  - **出口改成带 `refs` 的 `utterance`**：她「想明白」的那句当成一条可以话来讲，将来被推翻也是她自己改口。做法写在常驻的 `SLEEP_BRIEF` 里，卡上不派活；答「我没想清楚」仍然合法。
  - **月末那句改成「攒够了才收」**：这个自然月已经真问过两次以上，才在同一张卡后面加一句「这个月你变的那一点，写给以后的自己看，你会怎么写？」，那一段仍交 `narration`。
  - **删掉一个开关**：`memory.monthlyNarration` 与 `monthnar:` 记账全部去掉——它原来控制的是「每月多问一次」，规则改成跟着次数走后，开关没有要控制的东西了。老配置里留着这个键不报错，只是不再读。
  - **设置页「回头想」组的说明改成真会看到的五种问法**（改口 / 两句反着 / 两句像 / 只有经历 / 月末收束），并写明「一次只问一句」；不再用一个功能名代替「这一项到底会问什么」。
  - 测试：`test/sleep-card.test.mjs` 重写成 9 条（无素材不问、四种问法各一条、想不出来有出口、卡上不派活、月末只在攒够时加）、`test/sleep-prompt.test.mjs` 10 条（含 `monthlyDue` 新语义、源码判据「`sleepDue = dayDue && sleepAsk.kind !== 'none'`」、两条真机叫醒端到端）；`test/mem.test.mjs` 1 条按新语义改写。全量 **2414 pass / 0 fail / 约 31 秒**。
- **她的话开始有「话题」了：同一个话题下的判断，第一次能配到一起（2026-11-12）。** 在这之前，她说过的话只有时间、没有「在说什么」，于是「她在这件事上改过口」「他说的和她想的不一样」都没法自动找出来——只能靠字面相似碰运气。
  - **话题是可选字段，不是必填**：`growth_commit` 多一个 `topic`（12 字以内，示例「叫老大」「评论区怎么说话」），只在 `utterance` / `revise` 上落，别的事件带了也不收。清洗规则写在一处（`normalizeTopic()`：去控制字符、压空白、去引号、截 12 字），老事件没有这个话题，按空串算，不报错、不改 schema 版本。
  - **只加到判断上，不新增事件类型**：`beliefs` 每条多带一个 `topic`，其余派生逻辑不变。
- **他的原话和她的判断方向相反时，把两行原文并排摆出来，不判谁对（2026-11-12）。** 身份文档新增一段「他说过的话，和你的判断」，出现条件只有四条：他私下说的（群里说的不算）、那句里含同一个话题词、她的判断还 active、两边方向相反（同向的不算冲突）；只看 14 天内，最多一条。
  - **只并排，不加指令**：两行各截 80 字，原文照摆，不写「你应该」「谁对谁错」。
  - **取不到就不摆**：没有话题、没有方向、超过窗口，这一段整段不出现。
- **同一话题下两句不一样的判断，会问一次「是不是同一件事的两面」（2026-11-12）。** 新卡 `same_thread`：第 3 阶段、30 天冷却、最多一对；并排两句原文，明确允许「拿不准，不用硬把它们并成一条」——不逼她把两件事说成一件事。
  - 与矛盾卡分工：矛盾卡收**方向相反**的两句（`detectTensions`），这里收**方向相同但说法不同**的两句；两边的集合构造上不重叠。
- 测试：新建 `test/topic.test.mjs` 8 条（话题清洗、只落两类事件、判断带话题、冲突四条边界、话题配对、身份文档只并排不判对错、`same_thread` 的出口）；全量 **2403 pass / 0 fail**。
- **她翻自己的过去时，终于翻得到「看过画面」这件事了（外部用户 @mxc881031，2026-11-12，issue #133）。** 报的是同一个出口上的两个洞：`her_recall` 只放行 `use:` 和**带标题的** `looked:`，于是 `watched:`（唯一「真抽帧、看过画面」的账）与 `look:`（点开过、带标题）永远翻不到；0.9.7 之前没带标题的 `looked:<bvid>` 也被跳过。翻不到「看过画面」，她只能把「看过标题」当自己的经历说出去。
  - **三种记账放行，读成三种不同的人话**：`watched:` →「你那天看过画面：《…》」、`look:` →「你那天点开过：《…》」、`looked:` →「你那天看过：《…》」；老事件没记下标题就照实写「（BV…，当时没记下标题）」，不编标题，也不把编号藏成「看过」。brief 档（40 字）是先翻成人话再截断——按原来的顺序截，`look:` 后面那整段 JSON 会把标题一起截坏，翻到只剩一个编号。安静刷的 `browsed:` 仍然不放行——那一趟她没看见。
  - **同一条视频只摆一行**：同一天里 `looked:` / `look:` / `watched:` 会各落一行，原来同一条能占三个名额；现在按 bvid 去重，留分量最重的那个（watched > look > looked）。
  - **翻到的是抽样，就说清是抽样**（issue 的建议 a）：`searchEvents` 多返 `total` / `truncated`，截断时 `renderRecall` 末尾加一行「（这不是全部，只摆了最相关的几条。要判断「没有」「没做过」「没看过」时，别把这份当成全集。）」。**不报总数**——报数字等于催她再翻一次。
  - **划掉的便条在回忆里带上原话**：`closeNote` 的回执多给一个 `echo`（`已划掉：交水费`），`use:` 账因此落成有内容的行，回忆里读作「你那天做完：交水费」，不再是一句空的「已划掉。」。
  - 测试：`test/mem.test.mjs` 续 6 条（watched 翻得到且读作看过画面、look 与无标题 looked、brief 档先翻人话再截断、同一条去重、截断提示、划掉读作「做完」）、`test/echo.test.mjs` 1 条按新语义改写、`test/note.test.mjs` 1 条加 `echo` 断言；全量 **2414 pass / 0 fail**。
- **文档里补了「私人插件放哪」（2026-11-13，评估外部 PR #134 之后）。** `README.md` 新增一节「想给她加一件只属于你的工具（私人插件放哪）」：在**你自己的目录**写一个普通 DSH 插件（`inject = ['tools']` + `ctx.tools.register()`）→ `dsh plugin --profile <profile> add "link:<那个目录>"` → 把工具名加进 `tools.allow`，不写进本仓库。`AGENTS.md` 新增 §9 并在提交自检里加一条。没合 #134 的三条理由写在那一节：`package.json` 的 `files` 白名单不会带上私人目录、塞进仓库也会被 `git reset --hard` 还原、第三方测试会进我们的绿线。
- **这一版没做的**：新来源（每个来源要自包专用工具 + adapter + 分级，约等于一个 M3，留到 1.0.x）；**通用收口**（先把三个测量数跑出来，再拿一个来源做试点，两个来源验证过才抽通用口）；私聊「把看法挂在具体一句上」的开关，按主人要求押后单独做。

## 0.9.9 — 2026-11-11

- **18 个外部 PR 一起合进来了：她住的这间屋子，先把地基补了一遍（外部贡献者 @BBleae / 晴猫，2026-11-12）。** 同一份代码上开着的 18 个 PR（#112–#126、#129–#131）逐个审过、全部合入 main（`7cf59e9 → cb95108`，54 文件 +4408/−275）。合并按依赖顺序重放，唯一冲突在 `lib/sessionnote.js`（#120 与 #121 各写了一套「同一文件按顺序写」的排队）：保留 #120 的 `store.js` `mutateJson`，保留 #121 的「投不进去就留在文件里、只有投递成功的那几句才删」。分四块：
  - **搬迁与占用（#112 / #130 / #131）**：迁移途中、搬完到重启之间写下的事件不再丢，验字节失败把残档挪开而不是覆盖；心跳一次续不上不再永久只读，占用声明改用 `.instance.lock` + 临时文件改名，写之前不建目录（否则迁走之后的心跳会把老目录建回来），锁等不到就退回不带锁的老路。
  - **时间口径（#113 / #114 / #123 / #124 / #125）**：今天/昨天/N 天前改按本地日历日算，不再用「现在减 24 小时」；便条划掉、拒绝升格的日期同理；「今天停下来」同一成长日跨零点不递两次；旧日记里的「第 N 天」用写那篇时的那一天。
  - **记账（#115 / #116 / #117 / #118）**：别的会话里的「继续」和问题卡回答不再记成「他来过」；她家里失败后点「继续」、她答的那句会补进 `talk-recent`；`after_no` 卡只在真被驳回过之后出；导出的 meta 行按前缀白名单只留头和长度。
  - **并发写与配置（#119 / #120 / #121 / #122 / #126 / #129）**：便条/约定/最近几轮/交接句/config/日记的读改写按文件排队，两条会话同时起来不重复投；事件流末尾缺换行时先补换行再追加；`rules.holdDays` 接上配置、驳回冷却从驳回那天起算；称呼正则也认「她/TA」（正好接上下面 #127 的代词）。#119 是纯测试改动，不再发真网络请求、不再 spawn 真的 ffmpeg。
- **卡在门上时，信封里写下的阶段比真到过的阶段高，设置页会冒出「（曾到第 N 阶段）」（外部用户，2026-11-12，#128）。** 报的是「我在第 2 阶段，可它显示第 4 阶段」。
  - **根因**：0.9.8 那次提速（#105/#106 的建议）把 `growth_commit` 与轮次写入里的阶段信封从「派生时算好的、压过门的值」换成了 `envelopeOf()`——它只按天数算，不知道她卡没卡在门上。于是「还没到的阶段」被写进了事件；`stagePeak` 又取事件里最大的 stage，界面就拿它说「曾到过」。`lib/turns.js` 的两处写入同一来源、同一个毛病。
  - **改法（B）**：写信封时压门。`lib/derive.js` 新增 `gatedStage()` 与按 root 记的 `rememberGateStage()`/`gateStageOf()`（派生过一次就记住门，冷启动只多派生一次）；`capture.js`、`turns.js` 写信封前先取门再夹。取不到门时退回 `state.json` 的 stage（最多落后一次写入），不猜。
  - **改法（C）**：`stagePeak` 不再扫普通事件的 `stage`——那条路正是「没到过」与「到过」长得一模一样的地方；改成只认 `meta` 里的 `stage-was:N`。这条账由 `updateConfig` 在**改成长周期那一刻**写下（用改之前的周期派生一次，记下当时的阶段），所以 0.9.8 已经写高的旧事件不会再被当成证据，也不会把「真到过」一起丢掉。
  - 测试：新建 `test/stage-gate.test.mjs` 7 条（取小、无门/越界、按 root 记门、信封压门、`stagePeak` 只认 meta、无 meta 时等于当前阶段、`growth_commit` 端到端、改周期只记一条）；`test/derive.test.mjs` 那条「stagePeak 不回退」按新语义改写（普通事件的 stage 不再算数，`stage-was` 才算）。
- **主人的代词可以换：他 / 她 / TA（外部用户，2026-11-12，#127）。** 以前「他」写死在给她的文本里，主人不是「他」的时候，整份身份文档都在叫错人。
  - **只改称呼，不碰人格**：新增 `config.owner.pronoun`，取值只有 `他` / `她` / `TA`，默认 `他`（默认路径一个字都不动）。它不是性格旋钮，也不进设置页的表单——设置页依旧不放任何「她是谁」的开关。
  - **传值走显式参数**（`pronounize(text, pronoun)` / `renderSelfDoc(model, { pronoun })`），不做模块级可变状态：同一个进程里可能同时开着几条会话（房客、出门那趟），全局变量会让一个人设串到另一间屋。配置只在渲染那一刻读（`pronounFor(root)`，按文件 mtime 缓存），改完下一次渲染就生效，不用重启。
  - **只换指主人的「他」**：词素里的 `其他/其它/他人/他者/他日/他乡/他处/他方/他杀` 先占位再还原，不会变成「其她」；换过一遍的文本再换一遍不变（幂等），回退靠重新渲染源文本，不做反向替换。
  - 落地：`lib/pronoun.js`（新）、`identity.js` 的身份段与醒来处境段、`selfdoc.js` 的 `renderSelfDoc` 末尾。`/config` 白名单收下 `owner`，整表保存不会把它抹掉；不认的值不报错、退回 `他`。
  - 测试：新建 `test/pronoun.test.mjs` 9 条（取值/缺省、只换指主人的他、词素不换、幂等、`normalizeConfig` 收编、改完不用重启、坏 JSON 退回、身份文档默认「他」/换「她」后除词素外无「他」）；`test/p5.test.mjs` 续 1 条（`/config` 收得下、整表保存不重置、越界退回）。
- **0.9.8 那次「一口气派生」的提速，来自两条外部建议（外部用户 @foxbye，2026-11-12 追记，issue #105 / #106）。** 0.9.8 里把「一次派生喂给多处」的改法就是照着这两条做的；这一版没有把它改回去——提速本身是对的，缺的是写信封时要知道「门在哪」，由 #128 的 B 补上。谢谢 @foxbye 当时的分析。
- **睡前那一下，改成三个尺度各问一句——在这之前，她其实从来没被问过（2026-11-11）。** 翻代码才发现：`sleepPrompt()` 全仓只有测试在调，生产路径一次都没接上；真正到点的只有 `lib/scheduler.js` 里那一行 `parts.push('', SLEEP_TODAY)`，她睡前看到的是「（今天停下来，想一想。）」——一句时机提示，没有问题。这一版把线接上，并把它从一问改成三问：日「这些天有没有哪一句话，是你现在还会想起来的」、周「有没有两句话，你以为是一件事，其实是同一件事的两面」、月「这一个月里，你觉得自己哪一点变了」。
  - **三问都不带示范答案**，也不写「你要反思」；三句里挑一句答就行，想不出来就写「我没想清楚」——那句也算数，不判空。卡上不再重复 `growth_commit` / `narration` / `refs` 的做法，那些挪回常驻段（`SLEEP_BRIEF` 改写三条），因为她在别处已经读过一遍。
  - **「两面」那一问会带候选**：`lib/pair.js` 的 `detectDifferentiations()` 从她自己的判断里找「你以为是一件事，其实是同一件事的两面」——同极性、相似度在 0.5–0.9 之间、两条都在 30 天内、一次最多一对；太像（>0.9）的不要，那是一句话说了两遍；异极性的也不要，那归矛盾卡。没有候选就不摆候选行，不硬凑。
  - **候选只取最近 60 条**：这一问在醒来那条路上同步算，判断一多，两两比就是 O(n²)——2000 条实测 33 秒（2026-11-11），她会在醒来那一刻空等半分钟。只拿最近 60 条之后是毫秒级；更早的那批本来也轮不到这个问法，留给矛盾卡。
  - **不新增卡、不占每天的事件额度**：它挂在睡前那个时点上，`memory.sleepEveryDays = 0` 时整段消失，和叫醒一起关。
  - 测试：新建 `test/sleep-card.test.mjs` 6 条 + `test/pair.test.mjs` 10 条；`test/mem.test.mjs` 与 `test/sleep-prompt.test.mjs`（按源码断言行）同步改写。
- **体检页多了三个数：本周拦下、本周改口、同一条判断一天内翻面（2026-11-11）。** 一直以来的问题是：`lib/guard.js` 只拦不记，她有几句话被重塑人格的指令拦下、有几条凭据被拦下，主人完全看不见；改口和翻面也只有事件流里翻得出来。
  - **只记类别，绝不记原文**：拦截发生时由调用方追加一条 `meta` 事件 `guard:rewrite` / `guard:secret`，被拦下的那句话一个字都不落盘（测试里喂一段假密钥，然后在整个事件流里搜不到它）。记不上就返回 `false`，绝不因为记账失败而放过一次拦截。
  - **记账行是系统账**（`day: 0`，跟 `use:` 一样，不摆进时间线的某一天）；读与写共用 `lib/guardlog.js` 的 `parseGuardLine()`，体检里不再各拼一遍 `guard:` 前缀。
  - **三个数**：`guards`（按改写 / 钥匙分开，只算最近 7 天）、`revises`（7 天内改口次数，分「修正 / 推翻」）、`flips`（同一条旧判断在 24 小时内被改两次、且方向相反——那是翻面，不是改口）。只出现在设置页体检块与 `GET /health`，**不进身份文档、不报警、不给建议**。
- **她拒绝过的那件事，过些天会被问一次「现在还算数吗」；评论区开始记正文，八股比例终于能算了（2026-11-11）。**
  - **回音卡**（`refusal_echo`，stage 2，21 天冷却）：只在她拒绝过、他**坚持了或难过了**（`insist` / `hurt`）、已经隔了 2–90 天、还没问过的时候出。接受（`accept`）不问——那条拒绝已经结了，再问像翻旧账；他走了（`leave`）也不问。措辞照她的原话，**两个方向都行**：「还算数」和「不算了」，不逼她重申，也不奖励她改口。
  - **只问一次**：卡自己给一个 `note`（`askref:<拒绝id>`），调度器在 `fired:` 之后一并落盘；`derive` 看见记号就不再给同一条。同一件事反复追问，就成了逼她表态。
  - **新增 `comment` 事件类型**：以前发出去的评论只写一行 `meta comment:<日期> <bvid> <rpid>`，正文不落盘，于是「八股比例」在评论区永远算不出来。现在发成功之后再落一条 `comment`（`text` / `bvid` / `rpid`）。系统侧类型（不在 `HER_TYPES` 里，她自己写不了——不然她可以挑一句好听的记进来）。纯加法，不升 `EVENT_SCHEMA_VERSION`，旧版本读到不认识的类型会跳过。
  - **八股比例**（g7）：体检页多一行「本周短句里的固定措辞：聊天 x/y，评论 a/b」。只数 **40 字以内**的短句、且命中那几句固定措辞——长句里的「确实」「有道理」是正常用词，混进来数字就没有意义。两个通道分开数，只报数，不打分、不给建议。
- **顺手修了设置页的一处口径**：这三行是「本周」的数，刷新要等下一次进页面，跟原有的账本行一致，不另做实时推送。
- **反代挂在子路径下时设置页整页读不到状态：前端把 API 前缀写死成了站点绝对路径（外部用户，2026-11-12，#132）。** 反馈环境是 Debian 12 / 飞牛 NAS，DSH 挂在 `https://host:5667/app/deepseek-harness/fngateway/` 这样的子路径下，设置页所有请求都打到站点根 `/dsh-fish/state` → 404；根路径部署完全看不出来。
  - **根因**：`lib/client.js:27` 的 `const API = '/dsh-fish'`，以及封面 `<img src>` 与「导出运行日志」跳转两处也各写了一遍 `/dsh-fish/...`。它们都绕过了页面的子路径。
  - **改法**：`API` 改成按 `document.baseURI` 派生——页面带 `<base href="./">` 时 baseURI 就是子路径目录，取目录再拼 `dsh-fish`；宿主若注入 `window.__DSH_BASE_PATH__` 则优先用它；异常或没有 `document` 时回退 `/dsh-fish`。根路径部署算出来仍是 `/dsh-fish`，行为不变。封面与日志导出改用同一个 `API` 前缀。
  - 测试：`test/client-render.test.mjs` 续 2 条（子路径 `baseURI` 下所有请求带前缀、注入 `__DSH_BASE_PATH__` 时优先用它），`fakeFetch` 改为剥到 `/dsh-fish` 为止再匹配路由。全量 **2262 pass / 0 fail**（约 31 秒）。
- 全量 **2262 pass / 0 fail**（约 31 秒；含 0.9.9 期间全部新增）。数据格式只做加法：新增 `comment` 事件类型（旧版本读到会跳过），回滚安全。


## 0.9.8 — 2026-11-11

- **她回完话接着往下「续写对话记录」的那一段，现在进不了账本（外部用户，2026-11-11，W49）。** 症状：回复末尾会自己接上 `user <凭空编的对方台词>` / `assistant <她接着编的自己台词>`，后半段纯虚构，有时连地名都是现编的。发生率在案发机器上从 0% 两天内爬到 19%（42 条里 8 条），三个实例里最典型的一条她自己写出了「浙西川藏线」，整条会话里只有她写过这个词，下一轮她当既成事实用。
  - **为什么必须在源头切**：同一段正文有四个出口——`talk-recent.json` 的「上次我们说到这」（`lib/talkmem.js:85` 原样存，`:127-128` 又拼回下一轮提示词）、`events.jsonl` 的 `utterance`、`utterance` 进的 `wontCount`/`consistency` 这些尺子、以及 `lib/home.js` 问「上一个房间最后说了什么」。存下来又送回提示词就是自增强，只有入库前切得掉。
  - **落刀点**：新建 `lib/transcript.js`（`hasTranscriptTail` / `stripTranscriptTail` / `transcriptStart` / `partialMarkTail` / `MARK_WORDS`），接在 `lib/turns.js` 的 `assistantText()` 里——它是 `turns.js`、`say.js`、`compact.js`、`home.js` 四处共用的唯一入口，函数头注释原本就写着「清洗只做一次、收在一个纯函数里，两边都从那儿取，才不会一边干净一边脏」。`lib/home.js:842` 与 `lib/scrub.js` 的 `washBlock` 也一并接上。
  - **判据只认行首标记**，不猜句式：行首（允许空格、引用符 `>`、列表符、`#`）出现 `user` / `assistant` / `human` / `用户` / `助手`。英文那几个后面必须跟冒号、行尾、或「空格 + 非英文字母」，所以 `user experience`、`AI agent`、行中的 `assistant` 一个字都不动（`test/transcript.test.mjs` 钉着）。
  - **两条纪律**：**只切不改写**——从标记那一行起整段丢，前面一个字符都不动；改写是「替她说」，切尾巴只是「少记一句」。**宁可少留一句真话，也不留下半句假话**——标记在中间、后面还有真话时（真机有一例）也一并切掉。
  - **流式那一路也接了**：`lib/scrub.js` 的 `createWasher` 新增行首跟踪与「半个标记词」压字（`partialMarkTail`），`us` + `er 你好` 这种被 chunk 切开的两半不会各放一半；撞上标记后整条流剩下的正文都不再放（`stopped`），中断流走的就是这条路径。`block-end` 拿的是整段，再切一次兜底。
  - 测试：新建 `test/transcript.test.mjs` 11 条（末尾假对话、中文「用户 嗯嗯」、标记在中间、正常正文零改动、引用/列表/井号前缀、空行收拾、原样返回、`hasTranscriptTail` 连调两次、`transcriptStart` 下标、`partialMarkTail`、`MARK_WORDS`）＋`test/scrub.test.mjs` 续 3 条（假对话不进正文、`us`+`er` 切半也认得出、`per-user` 不动）。全量 **2202 pass / 0 fail**（约 28 秒）。
- **工具面收窄改成「先等注册到齐，到点按现状收」：开房先等已登记的工具注册上，三秒内齐了用完整名单，没齐就按已经到的收窄（2026-11-11）。** 起因是 0.9.8 真机上一次泄漏：19:51 启动时连报 13 条 `cannot create effect on inactive context`，20:11 第一个 agent 建好、`tools.restrict()` 抛 `unknown global tool "growth_commit"`——旧的「名字没齐就整段不收窄」把整批全开了。21:04 唤醒那一轮，她的 `request/header` 里出现 **101 件工具**（含 `compress` 与它的完整说明），她读完真去调，被守卫挡回「这件事我做不到」——用户看到的就是这句。
  - **先窄**：`lib/restrict.js` 的 `applyRestrict()` 先下新刀、再收旧刀；新增 `applyNarrow()`，只要认得出名字就先下窄刀（`allow ∩ restrictableNames`），报 `why:'narrowed'`。名字在重试窗口内齐了，再换完整刀（`applied` / `applied-late`）。
  - **后全收窄**：3 秒（200ms × 15）还没齐，**窄刀留着，不撤也不全开**，报 `why:'narrowed-late'`；一个名字都认不得（连空的都没法下）才 `deferred`、整段全开，只靠守卫兜底。这条是用户拍板的取舍：宁可这一局少一件工具，也不把全部工具摊给她。
  - **多次对名册**：`recheckToolRestrict()` 会在叫醒前（`lib/deliver.js`）、重启后 4 秒（`lib/restrict.js` 的 `startupRecheck`，挂 dispose 清理）、存白名单（`/config` → `refreshToolRestrict`）时按当下 `view()` 再下一刀，晚到的外部工具当场补进来；已经一致的刀用 `knifeKey` 跳过，不白叠一层。
  - **边界没变**：收窄只改「她看得见什么」，不是物理隔离；守卫与拒绝文案一个字没动，手改 `config.json` 仍要重启或再存一次。
  - 测试：`test/restrict.test.mjs` 续 4 条（窄刀换完整刀且旧刀后收、3 秒不齐保持窄刀、晚到工具再对名册补进来、一个名字都没认得不下空刀）＋旧用例按新语义改写；`test/restrict-boot.test.mjs` / `test/restrict-runtime.test.mjs` / `test/wish-inhand.test.mjs` / `test/boot.test.mjs` 的「只收一次」断言改成看最后一刀，启动定时器挂 dispose。全量 **2181 pass / 0 fail**（约 30 秒）。
- **白名单存好就当场换刀，不用再重启 DSH（外部用户，2026-11-11）。** 反馈的原话是「工具栏收窄时，tools.restrict 的白名单修改，重启 dsh 才生效，不是实时生效」——他 20:24 启动时名单里只有 6 个工具，21:25 把 4 个 `qq_space_*` 加进去，21:26 她伸手，守卫还是拿 20:24 那份清单挡回去，拒绝语里念的也还是那 6 个。
  - **根因**：`lib/index.js:239` 启动时只调一次 `registerToolRestrict`，`allow` 在那里面算一次（`lib/restrict.js:573-591`），之后 `agent/created` 闭包一直用这份；设置页存白名单只走 `updateConfig` + `refreshSelfDoc`，**没有任何一步碰收窄**（`lib/observe.js` 的 `/config`）。所以不光当前会话不换，轮换出来的新会话也照样用旧名单。
  - **先说清一件事**：仓库里「只能减不能加」那几句注释（`lib/restrict.js:27`、`:785`、`:795`）说的是「不 dispose 就再 restrict 一次 = 交集」。宿主 `dsh-tools/lib/index.js:446-468` 的 `restrict()` 明确返回 `the exact disposer that lifts this restriction`，可见集是 `layers.every((layer) => layer.admits(name))`（`:477-508`）——**先下新刀、再收旧刀**就能放宽，中间也不会出现没刀的空档。
  - **改法**：给每个 agent 一份运行时记录（`agentRuntime` WeakMap：`allowSet` / `disposeRestrict` / `gen`），守卫改成读 `allowSet`（拒绝语也按它念），新建会话也按当下名单收；新增 `refreshToolRestrict({ extra })`，重算 `allow`/`surfaceNow`/`inHandAllow`，对每个活着的 agent 先 apply 新 `restrict` 再 dispose 旧的，`gen += 1` 让还没跑完的延后重试作废。
  - **谁触发**：`/config` 存完比较前后 `tools.allow`（JSON 比），变了才换；回包多一个 `toolsLive: { ok, deferred }`，界面据此说「现在就生效」还是老说法。名单没变回 `null`，不白下一次刀。
  - **边界要说明白**：手改 `config.json` 没有 watcher，仍要重启或再存一次才换；「工具面收窄」这颗开关本身、以及「允许她记梦」，仍按启动那一刻的取舍走（打开要重启）——这次只让白名单活起来。
  - 测试：`test/restrict.test.mjs` 续 4 条（存后当场换刀、也能拿掉、换刀后新会话按新名单、收窄关着时什么都不做）；`test/restrict-runtime.test.mjs` 改写 1 条（原「还没重启守卫还挡」改成「当场放行、身份文档同一轮就念出来」）；`test/tools-card.test.mjs` 续 2 条 + 改 2 条文案断言（服务端说换了刀就说现在就生效、老服务端仍说重启）；`test/p5.test.mjs` 补 `toolsLive` 存在与「名单没变是 null」。全量 **2172 pass / 0 fail**（约 28 秒）。
- **醒来便条改成「没念过的队列」：跨天不再丢，念不完的下次接着念（外部用户，2026-11-11）。** 反馈的原话是「刷了九条只给我看三条，而且当天刷了当天没再醒，那次就等于没刷」。查下来是三处口径叠在一起，全在便条这一段。
  - **量出来的事实**：真机 `events.jsonl` 里累计刷到 69 个不同 BV，便条只念过 12 个，**60 个从未被念过**；近几天每天都是「刷到 8、念到 3 或 0」。
  - **根因一：`since` 按天算**。便条的起点由 `lastWakeAt()` 给，而它只认当天那一行 `wake:`——跨了零点就等于今天还没醒过。前一晚刷到的既不在「上次醒来之后」，也不在「今天」，直接消失。（同一个函数还被叫醒最小间隔用，那里按天是对的，所以只改便条这一处。）
  - **根因二：承诺与实现相反**。`scheduler.js` 那句注释写着「剩下的留给下一次醒来」，但下一次醒来的 `since` 正是这一次，剩下几条的时间戳早于它，被时间过滤当场滤掉 —— 永远轮不到。
  - **根因三：`dk` 只认今天**。`parseBrowseLine(e.text, dk)` 把日期钉死成今天，昨天刷到的第三天就再也进不来。
  - **改法：换成队列，不换参数**。新增 `lib/whatseen.js` 的 `pendingGlances()`：只看「近 7 天刷到」与「`digest:` 账里没念过」两件事，念一条划掉一条。跨天照样排着，这次念不完的下次醒来接着念。
  - **条数不再是死数，跟着配置走（同日三次反馈，用户）**。6 只对「一天两趟 × 四张、醒两次」这个配置刚好够；用户问「那一天刷四五轮、每次七八条呢」——实算下来 4×7 配醒 2 次是每天刷 28 条、只能念 12 条，90 天稳态积压 184 条、**43% 念得到**，等于又回到「刷了看不见」。但硬把上限调大，轻配置那批人的便条就会莫名其妙多出一串。所以新增 `digestNamesFor(config)`：`ceil(perDay × topN ÷ min(daily.events, wakesPerDay)) + 2`，夹在 3–20 之间。眼下配置算出来正好是 6，行为不变；4×7 醒 2 次是 16，4×7 醒 4 次是 9。**额度只是天花板**——积压没那么多时，`browseDigestLine()` 照实全念（用户原话：「如果积压的视频没有那么多条，就有几条显示几条」）。
  - **条数 3 → 6，窗外那批折叠成一行**（同日二次反馈，用户）。换成队列只保证「不丢」，不保证「轮得到」：产出 8 条/天（2 趟 × topN 4）、消费 6 条/天（2 次醒来 × 3），差 2 条，真机队列从 18 一路涨到 39 就没降过；而且 7 天窗一到就把最老的悄悄踢掉，实测已有 35 条这样没的。所以 `DIGEST_NAMES_MAX` 提到 6（每天能念 12 条，四五天清空积压），并新增 `whatseen.js` 的 `staleGlances()`：窗外还剩多少条没念过，便条末尾补一句「（还有 N 条更早的，没摆出来）」。不念标题——早该翻篇了；但也不假装它们没存在过。
  - **`glancedItems()` 去掉 `since` 参数**：它只给便条用，留着就是两套口径各说各话。剩下的调用方（`handedUnseen()` / `seenOn()`）本来就不传。
  - **文案跟着改**：抬头统一成「最近你自己又翻到了」。以前的「今天」和「上次醒来之后」在跨天队列下都会撒谎。
  - 测试：`test/freewake.test.mjs` 的源码正则断言同步改写（含 `staleGlances` / `digestNamesFor` 那条）；`test/quiet-browse.test.mjs` 重写成两条 `pendingGlances` 用例（跨天排着 / 念不完留着）+ 两条新用例（`staleGlances` 的口径 / 折叠那句怎么说）+ 两条 `digestNamesFor` 用例（额度算法 / 积压不够时照实全念）。全量 **2176 pass / 0 fail**。
- **他几天没回她，冷落钟却一直清零——本机别的会话被当成了「他来过」（2026-11-11）。** 用户问「我持续好几天没有回过她一句话，为什么还没有算冷落」。查下来冷落判定本身没坏（`absenceAfterDays: 2`，阈值两天），坏的是「谁算他来过」：`lib/turns.js` 的 `onHuman` 对**任何**不是她住的那条会话里的真人消息都写一条 `meta seen:`（那是 2026-11-03 为 QQ 桥自建会话加的，issue #18）。结果他在本机跟别的 agent 说话，她那边的冷落钟就清零——实测最后一条 `seen:` 正是他当下这个开发会话的节奏（16:21、16:26、16:40、17:02、17:07、17:11），她永远 `within-threshold`。
  - **改法**：客户端亲手打的字（`source.kind === 'user'` 且带 `clientTimeZone`）只认「她的房间」——她住的那条会话，或 `channels.json` 里登记过的桥房间（新增 `lib/channels.js` 的 `isChannelSession(root, sessionId)`）。本机别的 DSH 会话不再写 `seen:`。
  - **边界**：桥注入的消息（`kind` 不是 `user`，或没有 `clientTimeZone`）照旧算，QQ 私聊那条路不能断（issue #18）；群聊与群友私聊在 `classifyMessage` 那一步已经挡掉，走不到这里。
  - 测试：`test/turns.test.mjs` 把「不是她屋里那个会话，不记」改成「本机别的 DSH 会话里他说话，不算他来找过她」并断言 `seen` 为 0；新增「桥登记过的房间（channels.json）里他说话，仍然算他来过」；重复注册那条改用桥的来源形态，保住「只写一遍」的断言。全量 **2177 pass / 0 fail**。
- **换新会话时带几轮原话，现在能自己设了（外部用户，2026-11-11）。**  
  这个数以前是写死的 4 轮（`lib/talkmem.js` 的 `TALK_KEEP`）：换窗口时只把最后四条原话搬过去。聊得稀的人够用，一天聊几十句的人不够——新窗口头几轮接不上，像断在半句话上。反馈要的是「记住多少让我自己定」，所以加的是环境参数，不是人格旋钮。
  - 设置页「记忆 → 会话与身份」新增「换新会话时带几轮原话」，默认 4、范围 0–20（`config.chat.carry`，上限 `CARRY_MAX = 20`）。0 = 不带，只靠身份段和她自己去翻；带得越多，换窗口后头几轮越占上下文——说明里写清了这一句。
  - **存得比默认多**：`talk-recent.json` 按上限留 20 轮，读的时候才按设置截。所以把 4 调到 10，下一次换窗口立刻有 10 轮可带，不用等新对话重新攒。
  - **顺手修了一个真 bug**：`recentExchanges(root, 0)` 原本走 `slice(-Math.max(1, n))`，要 0 轮反而带 1 轮——设置成 0 的人会看到一段莫名其妙的「上次我们说到这」。
  - 设置读不出来时回退 4 轮，不让换会话这种动作因为一个配置读失败而失败；群房轮换仍不搬原话（群房按天换、且 talkmem 的 group 桶不分房间，属另一件事），这次不动。
  - 测试：`test/mem.test.mjs` 改写 1 条、续 2 条（盘上按上限留但默认只读四轮、要 0 就是 0、调小与 0 的轮换实测）；`test/settings.test.mjs` 续 1 条（默认 4、夹在 0..20）；`test/client-copy.test.mjs` 续 1 条（有自己的说明、写 0 等于不带）；`test/p5.test.mjs` 的 /config 保存用例断言 `chat.carry` 真存进去。全量 **2166 pass / 0 fail**（约 35 秒）。
- **写到第 90 天就说「看不了以前的日记」——根不是权限，是没有索引（外部用户，2026-11-10）。** 她的工具一直只能按日期翻，而清单又静默截到最近 60 天：她能看见的日子就那六十个，看不见的那些既不知道该翻哪天，也无从知道自己还有。真正卡住她的是「记得写过什么、不记得哪一天」这种事，而工具只认 `YYYY-MM-DD`。
  - **清单不再静默截断**：`lib/herdiary.js` 的 `DIARY_LIST_MAX = 60` 顶格时补一句「这里先列最近 60 天，更早的还有 N 天没列出来——它们都还在。想翻哪一天，直接把日期告诉我；只记得写过什么、不记得哪一天，就给个词，我去日记里找。」截了就说，是这次最先改的一条——原来那句 `slice(0, 60)` 什么也不说，是她「翻着翻着就没了」的直接原因。
  - **`her_diary` 多一个 `keyword`**：给一个词就去翻得到的日记里逐篇找，回来的是**每一处在哪一天 + 命中的那一行前后各 40 字**（`snippetAround()`），新的在前，最多 20 处（`DIARY_HIT_MAX`），超了明说还有几处没列。跟 `date` 一起用就只在那一天里找。
  - **数的是「处」不是「篇」**：同一天提了两次就是两处，散在不同段落里本来也该分开看。
  - **没找到就说没找到，绝不写「那天没有日记」**：那天她可能真写过，只是没提这个词。`lib/use.js` 的 `SAYING` 跟着加了 `keyword` 分支——回执是「找到了／没找到」，不是「那天没有日记」；记错这一句，她以后翻自己的回忆会以为自己那天没写。
  - **只搜还翻得到的**：被「日记留多久」清掉的文件已经不在了，假装它可能在里面比直接说没有更糟；这时末尾会补一句「更早的 N 篇已经不在了，那些翻不到」。
  - 顺手把 `DIARY_BRIEF` 里那句「想回头翻的时候用 her_diary」补成「只记得写过什么、记不清哪一天，就给个词让它去找」——工具加了能力、说明书不写，她永远只会按天试（这条之前漏过一次）。
  - 测试：`test/herdiary.test.mjs` 续 7 条（清单列不下要说、够短时不多嘴、按词找带日期与命中句、没命中不说「那天没有日记」、词 + 日期只在那天找、命中太多说明还有几处、回执口径）。全量 **2161 pass / 0 fail**（约 32 秒）。
- **正文里漏出来的工具调用语法，在落盘之前就洗掉了（外部真机，2026-11-10）。** 两位用户报的是同一类症状、两副面孔：一位看到她的「正文」里明晃晃夹着一行 `<her_note action="list" filter="open"/>`（真话在前、标记在后）；另一位看到成串的 `</｜｜DSML｜｜ parameter> </｜｜DSML｜｜ invoke> </｜｜DSML｜｜ calls>`。两人都试过直接跟她说「正文别带这个英文」，没用；问到插件头上时插件答「这一段是空白」——因为她的账本里**确实**已经清干净了（`lib/markup.js` 从 issue #25 起就挡着「别把标记记成她的话」），脏的只是会话里那条 assistant 原文。
  - **为什么以前修不到**：宿主前端只渲染 `surfaceOp === 'append'` 的原件（`dsh-session` 对替换副本的注释原话是「replacement copies stay model-only」），事后盖不掉已经落盘的那段；客户端插件也没有 assistant 正文的 text-transform 槽，硬接管 `conversation.chat.node` 等于重写整个消息渲染器。
  - **修在哪**：新增 `lib/scrub.js`，在 `attachIdentity` 里挂宿主的 `llm/stream` waterfall（官方 `dsh-session-title` 也这么用），模型吐一个 chunk 就洗一个，**改完才组装成 `assistant/message` 落盘**。挂不上（老宿主没有这个 waterfall）返回 undefined，她只是接着漏，不算失败；`detachOutside` 会与组装钩子一起拆。
  - **两处都要洗**，理由在宿主 `dsh-llm/lib/types/assembler.js`：`block-end` 里 `partial.block = chunk.block` 且 `assemble()` 优先返回它，所以**最终落盘的那份正文取自 block-end**；流被打断时 `interruptedBlocks()` 用**累加起来的 delta** 组装，只洗 block-end 会在中断那一轮漏掉。
  - **只认自己认得的东西**：DSML 那一套（交给 `markup.js`）+ **本插件真注册过的工具名**的 XML 外壳。不猜别的工具语法——`a < b`、`<div>`、`<qq_send_message/>` 一个字都不改（`test/scrub.test.mjs` 钉着）。
  - 细节：标记被切在两个 chunk 之间（`</｜｜DS` + `ML｜｜ invoke>`）靠压住「像半个标记的尾巴」接上；压着的那点字在 `block-end`/`finish`/流断掉时都会放出去，不吞字；**整个清洗 fail-open**——洗的时候炸了也原样放行，少洗一次只是多一行脏字，把流打断了是她这一轮整个说不出来。
  - **认会话只能靠自己**：宿主的 `llm/stream` 是把 `this`（LlmRuntime 实例）当 thisArg 派发的，而 LlmRuntime 上没有 `[Context.filter]`——cordis 的 `hook.global || !filter || filter.call(...)` 于是恒真，**挂在哪个 ctx 上都对全进程所有会话生效**，作用域保护不了。所以这里按 `options.sessionId` 自己认（`dsh-agent-loop` 组装请求时写死等于 `session.id`）：对不上、或认不出来，一个字节都不碰，宁可她自己漏一行，也不去改别人的对话。
  - 测试：新增 `test/scrub.test.mjs` 18 条（整段/成对/残标/成串 DSML、正常正文零改动、别的工具不碰、跨 chunk 拼接、压住的半截不吞字、别人的会话不碰、认不出会话时宁可不动、清洗炸了照放行、老宿主挂不上）；`test/identity.test.mjs` 与 `test/away.test.mjs` 里数钩子的两条同步改成数两个（组装 + 清洗）。全量 **2154 pass / 0 fail**（约 27 秒）。
- **称呼不再靠「枚举坏句子」，改成只认明确在起名的那几种说法（issue #102，用户拍板 2026-11-10）。** 上一版补了数量词与祈使动词两张表，堵住了「一个人」「一声」「起床」，但那是「见到一句错的加一条规则」——句子空间是开的、名单是闭的，下一种合法说法还会漏（外部报告原话：「一条规则堵一类句子，堵不完」）。这一版换判据，三层：
  - **高置信帧**：名字带引号（`叫他「老张」`）、名字元语句（`名字是 X` / `叫的是 X` / `称呼是 X` / `他给的名字是 X`）、明确在定名字的壳（`以后 / 从今 / 改叫 / 就叫`）。**只有这一层能覆盖已有的名字。**
  - **低置信帧**：裸的「叫他 X」（`我叫他老张`）。只在还没有名字时采用一次，之后不再覆盖——它仍可能把「叫他起来」认成名字，但代价从「盖掉一个好名字、再也回不来」降成「最多第一次记错一个」。
  - **改口通道**：`「岸丶。我叫的是这个名字。」` 永远能覆盖，是最后一道保险。
  - 实现：`lib/derive.js` 新增 `pickNameHit()` 返回 `{ name, confident }`，`deriveSelf` 的 utterance / revise 两处赋值改成 `hit.confident || !name`；`pickName()` 保留原签名，只返回名字。测试 4 条：低置信不覆盖、无名字时低置信仍采用、高置信可覆盖、引号与「以后」判为高置信。全量 **2136 pass / 0 fail**（约 32 秒）。
- **称呼又漏了两个口子，这次把「改口」那条路也补上了（issue #102，外部真机 0.9.7，2026-11-10）。** 两位用户把事件流原句发回来，0.9.7 上仍然会错的三种句子：`哥哥只能叫他一个人` → 「一个人」；`在网上叫你一声` → 「一声」；`我叫他起床` / `我叫他吃饭` → 「起床」「吃饭」。它们不带功能词、也不在祈使动词表里，`looksLikeName()` 就放过去了。
  - 判据补两条：数词 + 量词开头的整词一律否决（`NAME_COUNT`：`一个人` / `一声` / `一句` / `一次`…）；祈使动词表补 `起床` / `吃饭` / `睡觉` / `回家` / `上班` / `下班` / `出门` / `开门` / `关门` / `喝水` / `洗澡`。正常称呼（`哥哥` / `老张` / `岸丶`）不受影响。
  - **更要紧的是改口通道**：她最自然的改口是「岸丶。我叫的是这个名字。」——名字在句首、「叫的是」在下一句，两条老正则都够不着，于是一旦被误截，错误值永远盖不回去（报告里把这叫「用户修正通道失效」）。新增两条窄通道：名字 + 句号 + 「（我）叫的是这个名字」，以及带引号的「叫的是「X」」；「叫的是这个名字。岸丶」这种反语序不认。
  - 测试：`test/derive.test.mjs` 续两条（数量词/祈使动词、改口回读），每条都带一条整链路——先被误截、再改口，`deriveSelf().name` 要回到真名字。全量 **2132 pass / 0 fail**（约 27 秒）。
- **启动时不再碰 `ctx.tools`，别人的工具定义一个字节都不经过我们（外部真机 0.9.7，2026-11-10）。** 两位用户在 DSH `0.2.1-rc.5` 上从 0.9.5 升到 0.9.7 后，重启完第一个动作就失败：新建 agent、恢复她的会话都报 `tool "subagent" is already registered (for a per-agent variant, register through that agent's agent.ctx instead)`；同机同 profile 回滚 0.9.5 立刻正常，0.9.7 干净重装两次都复现。第二位用户还看到更重的一层：侧栏点开的那条会话直接消失——宿主 `presets.mount` 抛错后把 agent dispose、会话随 `api-session/removed` 一起移除，没有降级保留。`subagent` / `persona` 是宿主挂 preset 时下来的名字，不是我们注册的。
  - **根因（由第二位用户定位到宿主实现）**：`ctx.tools` 是 cordis 按 ctx 现取的追踪 proxy——读出来是影子方法（调用时把 `this.ctx` 换成调用方），**写属性却是 `Reflect.set` 到共享的服务实例上**。`withUseDuringRegistration` 为记 `use:` 清单，在注册那段同步代码里 `tools.register = patched`：这一写等于给整进程的 tools 服务换了方法，回填也写共享实例，真机上那个 `patched` 一直没被摘掉；`patched` 里 `orig.call(tools, …)` 又把 `this` 钉在我们的 ctx 上，注册于是落到**全局层**。第一个 agent 占住 `subagent`，第二个再挂同层同名就撞。
  - **修法：这一层整个不要了。** `withUseDuringRegistration` 不再读写 `ctx.tools`，只在 `lib/tool.js` 的 `defineTool` 这一层挂 `setToolUseWrap`（本来就有的钩子）：只包我们自己产出的定义，别人的定义根本不经过这里，`this` 也不会被改。`defineTool(spec) === spec` 的约定不变。
  - **一处已知小差异**：这条路上没有「下发成功」的回执，注册清单按定义时记——真被 registry 拒掉的那一条也会多记一个名字（清单只用在自检与 allow 基线里，多一个名字不影响行为）。
  - 测试：`test/use.test.mjs` 续两条——「不碰 ctx.tools，我们自己的定义照样包一层」、「注册期不写共享的 tools 服务：窗口结束后别人的注册照旧落在自己那一层」（用共享实例 + 每 ctx 一个视图把宿主那套模型搭出来）；`test/toolreg.test.mjs` 的记账用例改成走 `defineTool`（真实路径）。全量 **2130 pass / 0 fail**（约 30 秒）。
  - 待对方在 `0.2.1-rc.5` 上复验：这条入口已堵；若仍复现，说明宿主还有第二个重复挂载点，按报告里的 `agent/disposed` 链路再查。
- **三处提速：矛盾检测一次算完、认领只做一次全量派生、全量派生超过 500ms 留一行慢日志（issue #105，2026-11-10）。**
  - `lib/derive.js` 的 `detectTensions` 以前为「摆出来的 3 条」和「总数」各跑一次，两次都把整份判断两两过一遍相似度。现在算一次（上限 500 不变）再切前三；前三条与总数同源。
  - 新增 `envelopeOf()`：`growth_commit` 写信封（day/stage）只需一次线性扫描，不再为两个数付整条派生链。两者共用从 `deriveSelf` 整段搬出的 `visibleEvents`（被拒收的行与梦的口径一致），全量派生只留在写身份文档那一次。不把 capture 的派生结果直接传给 `writeSelfDoc`——派生发生在写事件之前，会漏掉刚写下的判断。
  - 新增 `SLOW_DERIVE_MS = 500`（`lib/selfdoc.js`）慢日志：只记耗时、事件数、判断数，不写她的任何原话；走现有 `log.js`（自带脱敏与轮转），写不进去也不抛；阈值导出，测试钉住「恰好等于阈值算慢」。
  - 实测：真机 1313 事件 49.8ms → 23.0ms（−54%），合成 1201 事件 / 1200 判断 1639ms → 680ms（−59%）。
  - 测试：`test/derive.test.mjs` +3（`envelopeOf` 与 `deriveSelf` 在多组 now×growthDays 下一致、信封只有两个字段、tensions 单次与两次等价）、新增 `test/slowderive.test.mjs` 4 条。全量 **2188 pass / 0 fail**（约 31 秒）。
- **素材有了统一形状，来源分三级（M3 的第 1、3、4 件事）。** 新增 `lib/material.js`：`GRADE = { FACT: 1, OPINION: 2, FICTION: 3 }`；`toMaterial(pack)` 把一条素材收成 `{ source, key, at, title, tags, facts[], quotes[], canVerify, blocked }`——可核对的事实全部是 1 级，别人说的话（简介、热评、弹幕）一律 2 级；`quotesOf(material, grade)` 按级取。
  - 分级是**写在结构里**的，不是写在提示词里：渲染时靠「谁写的」区分（`简介（UP 主自己写的）` / `[热评 N]` / `[不同意见 N]`），不给她看「1 级 / 2 级」这种标签，否则她会开始给材料打分。
  - 原文一个字不改：`quotes[].text` 就是抓下来那句，测试逐字比对。改写别人的话，等于替她造证据。
- **热评之外还挑「不同意见」（M3 第 4 件事）。** 以前 `absorb()` 只取按赞排的前 N 条，等于只给同意的声音。现在多要 6 条，从多出来的里面按关键词（不同意 / 说错 / 标题党 / 翻车 / 其实不是…）挑最多 2 条，标 `[不同意见 N]` 单独一行。
  - **故意不认「但是 / 其实 / 然而」**：带个转折词就当成反例，等于给每条评论都套一层「反例」，最后她会把「转折」理解成「反对」。
  - 挑不出就不加这一行，不硬凑。
- **`renderItem()` 的正文原话改由 `toMaterial().quotes` 驱动。** 输出格式一个字没变（`test/browse.test.mjs` 盯着），但「哪句话、谁写的、算不算事实」从此只有一处说了算；以后接帖子、小说，渲染这一段不用再改。
- **多了两张卡：回到看过的那一条抄一句原话、改口之后回头看当初那个自己（0.9.8 收尾，原排在 0.9.9）。**
  - `quote_one`（7 天冷却）：只在她**今天真看过、且带标题**的那条上出——`model.lookedRecent` 从 `looked:<bvid> <标题>` 里收，只收带标题的（没标题的旧记录她自己也认不出是哪条），同一个 bvid 只留最近一次。要求抄一句**原话**、一个字不改，再说为什么不同意；整条看下来没有反例时允许说「没有」，不逼她造一个。
  - `look_back`（21 天冷却）：只在她**真的改过口**之后出（`refuted` 有记录），并排旧话与新话，问「当时是哪里没看见」。不要求忏悔，也不许她认错认得比实际多。
  - 这两张卡都不依赖「同话题」判定，所以能提前并进 0.9.8；判断冲突与回音卡仍然推迟。
- **判断冲突并排（§8.9）与回音卡（§8.10）推迟到 0.9.9。** 判断冲突要「同话题」判定，而 beliefs 没有 `topic`、素材也不进事件流（`renderMaterial` 只返回工具结果，没有可以回溯的 material id）；用共同子串加极性硬凑，会在「赞同」和「反对」之间误判。§8.9 自己写的原则是「宁可少摆，不摆错」，这一版就按它办。
- 不改数据格式、不新增事件类型；全量 **2128 pass / 0 fail**（新增 17 条测试，约 32 秒）。


## 0.9.7 — 2026-11-10

- **心事卡只认 subject 开头的工具名，句子中间拿手上的工具作比较的不算到手（PR #102，@BBleae）。** `lib/wish.js` 的 `toolNamedIn()` 在整句里按 `indexOf` 找完整工具名，于是「能看 PDF 里图片的工具（read 只给我文字）」「像 bash 那样能跑 python 的东西」这种**拿手上的工具举例**的话，会被判成她已经到手那样东西；卡一开就被撤掉，「桌子、劲儿、悬着的事」三处同时少一条。
  - 改成只认开头那个名字（跳过开头的空白与左引号/左括号，允许「用 / 像 / 就」这类前缀），名字后面不能紧跟字母、数字或下划线；仍只认 4 个字以上，命中多个取最长。整句正好是工具名、函数写法的 `has` 行为不变。
  - **这是有意的行为变更**：0.9.6 的发布说明写的是「句子里有完整工具名也算到手」，现在收窄为只认开头——`bili_look` 不会再误认 `bili_look_at`。
  - `test/wish.test.mjs` 续两条：四个拿手上工具作比较的 subject 在 `wishesOf` 与 `toolArrived` 里都不算到手（未打补丁的 main 上这条红）；开头写着名字的七种写法照旧算到手。
- **叫醒便条念到的几条，递进去了才记「提过」（PR #103，@BBleae）。** `lib/scheduler.js` 的 `wake()` 在拼正文时就把 `digest:<dk> <bvid…>` 写进事件流，投递失败（离线、或调度器已经收摊）的那一轮也照记，那几条从此被当成「提过了」，下次醒来不再念——正好反了 0.9.5 定的「递进去了才算提过」。
  - 记录挪到投递成功之后，状态没变就不写。
  - `test/quiet-browse-offline.test.mjs` 续两条：投递失败的那一轮不记、下一次醒来照念；投递前调度器收摊同样不记（未打补丁的 main 上两条都红）。
- **导入浏览器导出的 cookies 时，`#HttpOnly_` 那几行不再被当成注释丢掉（PR #104，@Pierce-Ma）。** Netscape 格式里 `#HttpOnly_` 前缀的行是正常 cookie，B 站的 SESSDATA 就是 HttpOnly；`lib/bili.js` 的 `normalizeCookie()` 与 `lib/owner.js` 的 `parseCookieInput()` 原先见到 `#` 就 `continue`，于是导入后没有登录态。
  - 只对 `#HttpOnly_` 破例（剥掉前缀后照常解析），其余 `#` 开头仍当注释跳过。
  - `test/owner.test.mjs` 那条「三种粘贴形态」补了 HttpOnly 断言。
- **一条工具结果里的半个 emoji，能把整段对话打成 400（外部真机 0.9.6，2026-11-10）。** 那台机器上 `bili_look` 的评论按 200 个 UTF-16 单元硬截，把一个 emoji 从中间切开，留下半个高位代理项（`\ud83d`）；这条工具结果进了上下文以后，之后每个请求都带着这个非法字符发给服务端，连续 13 次 400，那条会话再也发不出消息。
  - 新增 `lib/clip.js`：`clipText()` 按 UTF-16 单元截断但不切开代理对（切点落在高位上就退一格），`cleanText()` 把已经混进来的孤立代理项换成 U+FFFD、成对的字符原样保留。
  - 评论、素材渲染、以及从 B 站拿来的自由文本（标题/UP/简介/标签/弹幕）都走这两件；`lib/desk.js`、`lib/hook.js`、`lib/persona.js`、`lib/selfdoc.js`、`lib/ask.js`、`lib/askinchat.js`、`lib/appoint.js` 里原来裸 `slice()` 的截断一并换掉。`lib/anchor.js`、`lib/recall.js` 早就有同样的保护，没动。
  - `lib/store.js` 写入前与读回时各洗一遍：旧文件里已经有的半个字符不会在下次打开时“复活”进上下文。事件流仍然只追加，不改写。
  - `test/clip.test.mjs` 五条：任意切点都不留孤立代理项且是合法 UTF-8、成对字符原样、`cleanText()` 只换孤立的、`renderItem()` 输出干净、事件流写读都干净。全量 **2107 pass / 0 fail**（约 29 秒）。
- **宿主把 `ctx.tools` 包成只读 proxy 时，插件整个起不来（外部真机 0.9.6，2026-11-10）。** 启动日志停在 `TypeError: 'set' on proxy: trap returned falsish for property 'register'`（`lib/use.js` 的 `withUseDuringRegistration`），`boot()` 随之中断：工具注册循环、观测台路由、调度器都没跑到，`/dsh-fish/state`、`/dsh-fish/faq` 全 404，`/` 仍 401——服务是活的，只是这条插件没挂上。
  - 根因是「注册期临时把 `ctx.tools.register` 换成包装版」直接给宿主服务赋值；宿主把它包成只读 proxy 时这个赋值就抛，而它不在任何 try 里，所以不是偶发抖动，是那类宿主上**必现**。
  - 现在换不上就不硬闯：赋值失败时改走 `lib/tool.js` 的 `setToolUseWrap`，在 `defineTool` 这一层包 execute（同样只记 `use:` 账），ctx 一个字节不动；注册那段同步代码一结束立刻摘掉，`defineTool` 平时仍是恒等。
  - 回填也加了 try：只读 proxy 下再抛一次不该成为新的启动故障点。
  - `test/use.test.mjs` 一条：只读 proxy 下不抛、工具照注册、执行后 `use:` 账照记、出来之后 `defineTool` 回到恒等。全量 **2102 pass / 0 fail**（约 32 秒）。
- **换满 40 轮之后，隔一阵回旧窗口说一句，屋子又被搬回去了（用户反馈，2026-11-10）。** 轮换本身每次都调宿主新建会话，不会去挑旧的；问题出在「认回」没有时限：`home.json` 的 `rotatedFrom` 会一直留到下一次轮换，`lib/turns.js` 的 `onHuman` 只要见到「说话的那条正是换下来那条」就 `adoptTalkSession`，而认回不动 `turns`——那条已经满 40 轮的会话从 0 重新计数，又拿到一整段预算，读起来就是「旧会话没被用满」。
  - 认回加窗口（`ADOPT_WINDOW_MS = 10 分钟`）：只有「新会话一轮都没跑过」（叫醒没落地，他只能还在旧窗口里说话）或「换房不到 10 分钟」（人正卡在那一刻）才搬回去。
  - 其余情况不搬屋子，只落一行「他回到换下来那条会话里说话，但屋子已经搬走了」，`seen:` 照记，轮数不动。
  - `test/turns.test.mjs` 三条：过去三小时且新会话聊过 → 不搬、`rotatedFrom` 留着；新会话 `turns === 0` → 隔多久都认回；10 分钟内新会话用过轮也认回、轮数接着数。全量 **2101 pass / 0 fail**（约 33 秒）。
- **改成长周期时，界面不再看着像「她退步了」（用户反馈，2026-11-09）。** 阶段是按**当前**周期现算的，天数又不重置：7 天跑到第 14 天已经是阶段 4（期满放行），这时把周期改成 30 天，天数仍按第 14 天算、两道「期满放行」的门也被收回，阶段一下退回 2——界面上没有任何解释，读起来就是她退步了。
  - `deriveSelf()` 新增 `stagePeak`：事件里本来就记着写下当时的 `stage`，取最大值当「到过的最高阶段」；`/state` 一并吐出。
  - 状态面板「当前阶段」在回落时写「2 · 自主（曾到第 4 阶段）」，提示语补一句「阶段会按新周期重算，所以这里可能比之前低；第 4 阶段是她真实到过的，没有丢」。
  - 设置页「成长周期」在值和盘上配置不同时当场提示：已过天数不重置、阶段按新周期重算、可能比现在低、到过的阶段不会丢。
  - `test/derive.test.mjs` 一条（7→30 阶段退回 2、`stagePeak` 仍是 4）；`test/client.test.mjs` 两条（回落时写「曾到第 4 阶段」并说明原因；峰值等于当前阶段时不画蛇添足）。全量 **2097 pass / 0 fail**（约 32 秒）。
- **「每 N 天的想一想」几乎一次都没响过：被空醒吃掉了（issue #101，外部用户真机）。** 他机器上 `memory.sleepEveryDays = 7`，十几天里只响过一次（还是手动叫醒那次）。原因是两段判断互相排斥、其中一段几乎恒真：`lib/freewake.js` 只要旧句子摆得出来就判 `table`（空醒），而每天醒一次的机器天然满足；`lib/scheduler.js` 那句提示又被 `!free` 挡着——空醒时整段不执行，也不记 `sleep:<dk>`，这一天就这么过去了，没有延后补发。设置页「每 7 天一次」那行字因此与事实不符，而 narration 的唯一触发时机正是这一句。
  - 判据提到「要不要判空醒」之前：新增 `sleepPromptDue({ every, day, dk, events })`（成长日取模 + 当天没递过）。
  - 这一天不再判空醒：`table` 分支与 `freeWakeFor()` 都跳过，摆料顺延到下一次醒来（不写 `table:<dk>`）；仍按正常叫醒把这句推进正文并记 `sleep:<dk>`。
  - 空醒里「不叠安排」的原则不变——变的是「哪一天该先递给提示」。
  - 设置页那句说明跟着改：「这一天不再判空醒（旧句子那一摊顺延到下一次醒来），所以不会被摆料吃掉」。
  - `test/sleep-prompt.test.mjs` 五条（取模、day 1 / every 0、同一天不重复、table 分支让开、判据顺序）；`test/freewake.test.mjs` 那条源码断言跟着改。全量 **2094 pass / 0 fail**（约 30 秒）。
- **一条回答被按空行切成七八条事件（issue #98，外部用户真机）。** 他机器上一天 `events.jsonl` 从 397 行涨到 1323 行，其中 694 行是带 `uncommitted` 的 `utterance`：她一条带小标题和列表的回答被 `split('\n\n')` 拆成段落，`**运行状态**`、`---`、一个列表项各落一条，时间戳只差几毫秒。结果是 `deriveSelf()` 每轮全量读、召回被近期闲聊稀释、备份跟着涨。
  - `lib/turns.js` 的 `settle()` 改成一轮只写一条：整段原样留着，不做任何切分。
  - 只有整段超过 `TURN_TEXT_MAX`（2000）才切：新增 `chunkText()`——先按空行分段，把小段拼到接近上限，单段本身超长才按长度硬切。切只发生在「一条事件放不下」的时候。
  - 顺带说明：单条 assistant 消息在收集时已经被 `cut()` 截到 2000，所以真正会切的是「一轮里多条消息合起来超过上限」这种情形。
  - `test/turns.test.mjs` 两条：一条带小标题和列表的回答只落一条、正文与原话一致；两条消息合起来超过上限时才切开、每段不超、拼回去还是原来那段。全量 **2089 pass / 0 fail**（约 30 秒）。
- **贴图提示改成直接给成品一行，模型不会再把路径写成 `/G:/…`（issue #99）。** `bili_watch` / `bili_look` 以前只给裸路径加一句「照抄」，模型自己转 markdown 时有一次拼成 `![画面](/G:/…)`：客户端把 `/G:/…` 当绝对路径，拼成 `G:\G:\…` 去读，图就 404、「无法预览」。
  - `lib/watch.js` 新增 `pasteLine(path)`：直接返回 `![画面](G:/…)`；真传了前导斜杠也顺手去掉，这一步不该靠模型记规矩。
  - 看画面成功的回执改成「要贴就整行照抄下面这一行（前面不要再加斜杠，加了会找不到文件）」+ 那一行成品。
  - `lib/say.js` 的图片提示同样补一行成品 markdown 并写明「前面别加斜杠」。
  - `test/watch.test.mjs` 断言成品形态、前导斜杠会被去掉、空路径不产出；`test/p3.test.mjs` 一条源码断言盯着 `say.js` 的那两句提示。
  - 宿主侧对 `/G:/` 的宽容另说，这版只保证我们递出去的就已经是能用的形状。
- **状态栏里那个「称呼」一直是半句话（外部用户反馈，0.9.6 真机）。** 状态面板「最近的称呼」显示「的称呼」，从 11-05 挂到 11-09，升级也没变；聊天里她其实早就叫定了「折帆」。原因不是界面没刷新，是抓取时抓到了句子中段：`lib/derive.js` 的 `NAME_GIVE_RE` 把裸的「他名字」也当成「他给的名字」，于是她自己解释这件事的那句「我称呼你的称呼是从他名字上切下来的」被抓成「的称呼是从他名字」，后一句「这不是称呼，是我从他名字上切下来的一块」又被抓成「上切下来的一块」——后写的盖掉先写的，真称呼被两句解释压掉了。
  - `NAME_GIVE_RE` 收紧为必须带「给的 / 他自己的」，「他名字」不再触发；新增 `looksLikeName()`：以「的/了/是/在/把/被/给/和/就/都/也/还/又/很/太/这/那/我/你/他/她/它/去/来/对/跟/与/及/或/但/而」开头、中间夹着「的」、或正文含这些功能词的，一律不算名字。
  - `pickName()` 只在 `looksLikeName()` 通过时返回，抓到的半句不再写进 `state.name`。
  - 同一类误抽的另一条入口（issue #100，同一日真机）：「**叫他**走开 / 闭上」这类祈使句里，动词补语会落进名字位（`叫他走开` 抓成「走开」）。新增 `NAME_VERB` 整词否决（出去/出来/回来/走开/闭嘴/坐下…），这些词永远不可能是称呼。
  - 事件流不动（只追加）。升级后 `deriveSelf()` 重算，那条旧事件不再被读成称呼，状态栏自动回到「折帆」。
  - `test/derive.test.mjs` 补两组：两句解释都不再产出称呼，「他给的名字是阿岸」→ 阿岸，整条链路（先叫他折帆、再解释这件事）仍是折帆；issue #100 的两条原句同样为 null，「叫他走开」这类祈使句不再抓出名字。全量 **2085 pass / 0 fail**（约 31 秒）。
  - 第三个真机样本（2026-11-09）：「**叫他**的名字，他应了」里的「的名字」也被截成称呼，把早先定下的「岸」盖掉；同一句在 `looksLikeName()` 下已为 null。`test/derive.test.mjs` 用真机原句补一条回归（含整条链路仍是「岸」）。全量 **2098 pass / 0 fail**（约 33 秒）。
- **她翻完列表就当成做完了，一次都没想起来看画面（外部用户反馈，真机）。** 观测台看到的是一天自动逛 2 次、翻到 23 条，真的看画面只有 1 条；而唯一那一条，是他手动说了一句「用 `bili_watch` 可以看视频画面」之后才发生的。工具没坏，是每一步都在告诉她「翻到」就是做完：醒来那条便条写「想看哪条，自己点开」（她没有界面，点不了），`bili_look` 的说明书以「给不了视频画面」收尾，素材返回里也没有下一层。
  - 醒来便条改成点名她真能做的两个动作：「想看哪条，用 `bili_look` 打开它；想知道画面是什么样，用 `bili_watch` 看一眼。」
  - `bili_look` 拿到素材的这一刻，若这几条今天还没看过画面，末尾补一句「画面还没看……用 `bili_watch` 看一眼——不想看也行」；今天已经看过画面的不再念，全看过就不念。不报额度、不催、不写成待办。
  - `LOOK_BRIEF` 里「给不了视频画面」那道墙改成指向 `bili_watch`；能力地图补一句「有的事分两层：先翻到（标题、列表、一句话），再决定要不要真的看它。翻到不等于看过」。
  - 为什么不是加一条规矩：他手动说过一次，下一轮照样想不起来——提示得出现在她**正在做这件事**的时候（素材返回里），而不是另写进身份文档让她背。
  - `test/look-frame-hint.test.mjs` 三条（单条念、看过的不念、列表用「这几条」）+ `test/quiet-browse.test.mjs` 一条改成断言新措辞。全量 **2083 pass / 0 fail**（约 29 秒）。
- **她说出口、但没认领的那句话，会回到她眼前。** 0.9.6 让 `growth_commit` 可以带 `refs`（「这句话是因为看到了某条具体的东西」），并给带锚点的 `utterance` / `revise` 打了 `anchored`。这一版把那些话接回来：身份文档末尾多一节「你最近说过的几句话」，她自己说过、当时没认领、带着锚点的那一句，隔几天会再摆到眼前。
  - 只摆 **1 条**、只摆 **21 天内**、只摆 **6–60 字**的完整句子；以「我看了 / 我刚 / 我刷了 / 今天看了 / 我翻到」开头的复述句不进来。
  - 为什么只 1 条：这一节和 2026-10-23 删掉的 `focus` 段形状相近——每轮多念一句「你说过什么」，念多了就是在替她定义她。1 条、21 天、可选段、可关，是有意的上限，不是没做完。
  - 开关在「记忆」页（`memory.echo`，默认开）。关掉只是这一节消失，那些话仍在事件流里，她自己用 `her_recall` 翻得到。
  - 参考实现：`lib/derive.js` 收集 `looseSaid`（只收 `anchored` 的 uncommitted，留最近 20 条），`lib/persona.js` 的 `ECHO_MAX_AGE_DAYS = 21` / `ECHO_MAX_LINES = 1` 负责筛选与渲染；`lib/selfdoc.js` 把开关透传给身份文档。
- **她自己点开看过的视频，现在记得标题。** 以前 `looked:<bvid>` 只存 BV 号，隔几天她翻到「你那天看过」，看见的是一串编号。现在写 `looked:<bvid> <标题>`（`lib/browse.js` 的 `metaTitle()` 去控制字符、压空白、限 80 字）。
  - 安静刷那一趟仍写 `browsed:<bvid>`、**不带标题**——那一趟素材没有摆到她面前，不该记成「她看过」。
  - `seenBvids()` 与观测台统计都改成只取第一个标记后的 BV 号，带标题不影响去重。
- **回忆翻得到「那天看过什么」。** `lib/recall.js` 的 `SKIP_TYPES` 以前把整类 `meta` 排除在外；现在给带标题的 `looked:` 开一个窄口，读出来是「你那天看过：《…》」，不带 BV 号。没有标题的 `looked:` 与 `browsed:` 仍然不进回忆。
- **她拒绝过、而他也真的在意过的那件事，会进立场清单。** 以前立场只从「喜欢 / 绝不」两类判断里抽，拒绝只能进「你拒绝过」的最近 3 条。现在 `lib/stance.js` 的 `buildRefusalStances()` 按**请求的原话**归组（`object` 相同，或相似度 ≥ 0.45 并进已有组），门槛是：同组 ≥2 次且至少一次带他的反应（坚持 / 难过 / 离开——「算了」不算反应），或跨两天被提起 3 次。
  - 措辞必须带「那次」：「他让你叫老大，你没叫。他没收回，你也没改口。」不写「你绝不叫任何人老大」，不写次数、不打分。
  - 升格之后从「你拒绝过」里去掉同一条，避免一件事在 2400 字预算里写两遍；名额仍共用 8 条，不新增。
  - `lib/derive.js` 的 `autonomy` 仍只喂 needs，**不参与选卡**——拿拒绝次数去挑卡，等于奖励「为了有性格而拒绝」。
- **不改数据格式**：只多一种 meta 文字写法（`looked:<bvid> <标题>`）与一个布尔配置（`memory.echo`），旧版本读到带标题的 `looked:` 只是去重时多切一刀，回滚安全。全量 **2085 pass / 0 fail**（新增 20 条测试，约 31 秒）。


## 0.9.6 — 2026-11-09

- **别的会话顺手点一下她的工具，不再记进她的成长账（外部用户反馈，0.9.5 之后的真机）。** 写入本来就被 `lib/tenant.js` 的 `guardWrite` 拦着，但 `lib/use.js` 的 `withUse` 记账时不看调用来路：一次从别的家（`default-workspace`）调 `her_note` 被正确拒掉，却照样给她的 `events.jsonl` 添了一行 `use:her_note fail …`，直到人手动删掉——别人的误操作就进了她的成长账。
  - `lib/tenant.js` 新增 `callerInRoot(root, exec)`：判据与 `checkCaller` 同一套（她家目录、当前出门那条会话、当前请神那条会话），但不写日志、不给话术；`withUse` 成功与抛错两条路径都只在「这次调用是她这个家里的」才记账。
  - 她家的会话、来路不明的会话（没有 session/cwd）行为不变；跨家调用照旧会被 `guardWrite` 拒绝，只是不再留账。
  - `test/use.test.mjs` 补三条：别家会话调用与抛错都不落账、她家会话与无 cwd 的会话照记。
- **`her_note` 不再和「桌子」共用一个比喻。** 她翻旧事看到的「桌上摊着这几样东西」来自 `lib/desk.js`，而 `her_note` 的说明书说自己是「醒来时最先看到的那张桌子」；她在 11-08 按这句去 `her_note list`，只得到「桌上什么都没有」——`notes.json` 里本来就没记过便条。现在 `her_note` 一律叫「便条」（工具说明、回执、空表提示、身份文档里的简介），桌子只归旧事，两边不再互相冒认。
  - 全量 **2065 pass / 0 fail**（3 条新测试，约 31 秒）。
- **数据目录带中文（任何非 ASCII 路径）时，「现在重启并安装」不再静默失效（issue #97）。** 设置页那个按钮在 Windows 上会先写一个 `.vbs`，再让 `wscript.exe` 把它藏起来跑——但 `wscript` 读脚本按**系统 ANSI 代码页**（简体中文 = GBK），不认 UTF-8。`G:\大肥鱼\…` 这种路径落盘后被念成乱码，`cmd` 找不到脚本立刻退出，`//B` 又把错误吞了，界面只能表现为「点了没反应」，`updates\last.log` 也不会生成。
  - `.vbs` 改写成 **UTF-16LE + BOM**（`vbsBytes()`）：WSH 认 Unicode 脚本，中文路径原样传过去。`.cmd` 保持 UTF-8 无 BOM 不动——那边带上 BOM 反而会被念成 `ï»¿@echo`。
  - 起了进程不再等于「安装成功」：脚本起来之后盯 12 秒 `last.log`，还没出现就把状态从 `installing` 改成 `failed`，并直接告诉他手动装哪个文件（「安装脚本没跑起来（多半是路径里有中文或空格）。手动装：…\install-vX.Y.Z.cmd」）。以前这是终态，只能干等。
  - `test/selfupdate.test.mjs` 补三条：`.vbs` 头两字节是 `FF FE`、UTF-16LE 往返一个字符不差且中文路径在里面；等不到 `last.log` 时 12 秒后报失败并点名脚本；`last.log` 真出现了就保持「正在安装」。
- **真机反馈（issue #97，外部用户）：三处「她说的话被系统改写」都修了。** 不改数据格式，旧档照读。
  - **称呼认不出**：`lib/derive.js` 的名字正则要求「叫你」后紧跟名字，她说「我想好了怎么叫你——叫「小岸」」时整句失配，0.9.5 直接记成「你还没想好怎么称呼他」。现在破折号后带引号的称呼也认（`——「小岸」` / `——叫「小岸」`）；不带引号的「我叫你——可这句不是…」仍认不出，避免把半句话当名字（issue #81 的保护不回退）。
  - **换房留言整句丢**：她习惯先写「留一句：」再写正文，`pickLastWords()` 取第一行非空，于是 `home.json` 只存了引导行。现在跳过引导行（以及后面还有内容、以冒号收尾的 ≤16 字标签行）再取那句；「不用留」仍返回空。
  - **拒绝记录重复且截断**：身份文档先列原话，又拼一段 `object`（原话前 80 字）的副本，真机上断在字中间。`lib/persona.js` 现在只在原话里找不到 `object` 时才补括号，其余一律不再重复。
  - **两处顺带**：折叠行「还有 N 条更早的，你记不清原话了」改成「没摆出来」（她能用 `her_recall` 翻，系统不替她断言）；`lib/schema.js` 的 `anchored` 只认 `ev_` 事件 id，B 站 BV 号混进 `refs` 不再被当成锚定。
  - 反馈里的「落盘条数按版本摆动」不是开关口径问题：0.9.5 之前，外部客户端/桥的消息没有 `clientTimeZone`，被当成「认不出来源」整轮跳过（`seen`、轮数、`uncommitted` 全断）；0.9.5 把带 `rpcId` 的消息也认作人之后才恢复正常，是同一处修复的症状。
  - 全量 **2059 pass / 0 fail**（6 条新测试）。
- **走 `prompt()` 的桥，可以先说清「这一轮是谁在说话」（issue #96）。** 0.9.5 让「`kind:'user'` 带 `rpcId`」一律算人（那是微信桥那条反馈的修法），可桥走宿主 `sessionController.prompt()` 时 source 由宿主拼、桥只能定 requestId——于是群里几百句、群友私聊、桥自己的定时提醒，全被算成他本人：涨轮数、满 40 轮换会话、写「他来过」、每 `hearEvery` 轮记一句「他说」、连 steer 进来的消息都会撤掉这一轮的叫醒。
  - 新增事件 `dsh-fish/source`：桥在发之前 `ctx.emit('dsh-fish/source', { rpcId, scene, owner, guest, machine })` 登记这一轮；`lib/turns.js` 的 `classifyMessage()` 认到登记就按登记判（`group` / `group-owner` / `plugin`）。登记 5 分钟过期、最多记 200 条——桥忘了发也只是退回 0.9.5 的判法，不会一直错下去。
  - 没登记的桥行为不变；`guest: true` 不再必须写在群聊里（`{scene:'private', guest:true}` 也算外客），和 `/say` 那边对齐。
  - 桥自己发起的轮次（定时提醒、转发）用 `machine: true` 登记，按插件算：不进轮数、不写 `seen:`。
  - 旁听记「他说」之前先裁掉开头的来源抬头（`lib/hear.js` 的 `stripLeadingHeader()`）：「（群聊 · 示例群 · im:group:10001）」这类整行被括号包住、带群/渠道/频道字样的行才裁，普通人说的话一个字不动——误裁等于把他的话从记忆里抹掉。
  - `test/turns.test.mjs` 补登记来源的判据与一条整链路（群聊那轮不涨轮数、不写 `seen:`），`test/hear.test.mjs` 补抬头裁剪（含「不该裁的不裁」）。
- **她看完东西之后可以只说一句自己的想法，而不是先复述。** 这一版改的是「出口」，不是智力，也不是人格：
- **常驻许可**：身份文档核心段加了一句话（「看到什么、听到什么，可以只说一句。要挂在那条的具体地方上——哪句话、哪个细节。说什么都行，没有就不说。」）。不枚举「赞同 / 反对 / 感慨 / 疑问」——规定她该有什么立场，就是另一种八股。
- **素材旁边挂一行她自己说过的话**：新增 `lib/hook.js`。只在对得上的那一条素材下面挂，不每轮念身份文档（2026-10-23 删掉 focus 段，就是因为「每轮念一遍你是什么样的人 = 锁死」）。一级：同一 UP 主 / 标题原文 / 三个字以上的标签对得上 → 可以引她的原话，带日期（`↳ 你 10 月 20 日说过：「…」`）；二级：标题的二元组有一半以上出现在她说过的话里 → 只说「这条和你以前想过的事有点像」，**一个字都不引**（挂错时唯一的伤害是引用了她没说过的话，二级不引就没有事实错误）；三级：对不上就什么都不加。只挂 7 天以前说过的话（昨天刚说、今天又摆回眼前是复读），每条素材最多一个钩子，同一句话一批里只引一次。
- **三张卡换问法**：`notice_one` 三个变体从「先说它是什么，再下判断」改成「先说判断，再说凭什么」——先描述再判断，练出来的是复述；同时删掉「别写成感觉」（要防的是空话，不是感受），保留「判断要能被核对」。`someone_said` 改成「这一句里，你认哪一半，不认哪一半？分开说」，整句都认、整句都不认也是一种回答。`test_first` 两个分支都留了口子：「今天什么新东西都没碰上，就说还没碰上——不用非给个结论」。
- **新事件标记 `anchored`（只增不改）**：`utterance` / `revise` 带 `refs` 时由宿主写入 `flags:["anchored"]`；她自己传来的 flags 一律不算（否则等于让她决定哪句话算数）。0.9.7 的「把她说过的话摆回来」只认这个标记，闲聊不进。
- **两处工具说明**：`bili_speak` 加「评论要挂在这条视频的具体地方上——哪一句话、哪个画面、哪个数字。换一条视频也说得通的话，就别发」；`growth_commit` 的 `refs` 说明加了 utterance 的邀请（「如果你这句话是因为看到了某条具体的东西，把那条的 id 也写上」）。
- **不改数据格式**：只多一个 flag，旧版本读到不认识的 flag 不受影响，回滚安全。全量 **2053 pass / 0 fail**（约 27 秒）。
- **恢复备份不再整包拒收碎字文件：先点名，再让你选跳不跳（issue #86 第 5 条）。** 以前恢复接口对**整个请求体**查 U+FFFD，旧包里只要有一个文件早先导出时丢了字节，就 400「正文不是 UTF-8，没递给她」，还不说坏的是哪个文件；导出那边同样是按 utf8 硬读，非 UTF-8 的文本文件在导出那一步就已经把原字节丢了。
  - 导出：文本文件读出来、再按 utf8 编回去与自己逐字节相同，才认它是 UTF-8；不是的按**原字节**装成 `enc: 'base64'`，加 `text: true` 标记（说明它本来是文本），名字另列在包的 `nonUtf8` 里。旧包里那些已经是替换符的，救不回来——这次只保证以后不再丢。
  - 恢复：`restoreBackup(bundle, root, { skipBad })` 先把「还是 utf8 明文、却带着替换符」的文件算出来（`badTextFiles()`）；有、而人还没说跳过时，**一个文件都不动**，回 409 带 `badFiles` / `badCount`。设置页把坏文件名列出来，给「跳过这些文件继续恢复」和「先不动」两个选择。
  - 跳过之后：只跳过坏的那几个，其余照常写；回执带 `skippedBad`（点了名），`restored` 只数真写进去的。
  - 恢复路由的请求体不再按「正文是不是 UTF-8」整包拦（`readBody(req, restoreLimit, { mojibake: false })`）——旧备份里本来就带着替换符，整包拒掉等于那份档再也装不回来。
  - `test/backup.test.mjs` 补三条：坏文件先点名且一个字节不动、说跳过之后只跳坏的、非 UTF-8 的文本按原字节装进包且装回来字节一模一样。
- **收窄关着的时候，心事卡也认得出手里的工具（issue #86 第 1 条）。** 「要的这件工具到手没有」以前只问配置里的白名单，收窄关着（`tools.restrict: false`）时那份白名单是 null，于是每一张都要等满 14 天自己消失——哪怕那件工具她这一局正用着。
  - `lib/restrict.js` 新增 `visibleAllowTools(sessionId, { agent })`：直接看她这一局的 `view().visible`，不走白名单；收窄关着时也照旧记下她的 agent（以前这个分支直接返回，连 `agent/created` 都不听）。
  - `lib/scheduler.js` 的 `toolInHandNow()` 改成三级：核实过的名单（收窄开着）→ 这一局真看得见的工具（收窄关着、拿得到她的会话）→ 叫醒前拿不到会话时才退回配置白名单。
  - `test/restrict-runtime.test.mjs` 补「收窄关着时，她这一局真看得见的工具仍然答得出」；`test/restrict.test.mjs` 里「关掉开关就一个都不动」随之改成「关掉开关就不收窄，但认下她这一局的 agent」。
- **安静刷不再替她记「看过」，也不替她记没看见的那句热评（issue #86 第 3 条）。** 以前自动翻到的每一条都写 `looked:<bvid>`，她自己再想去看时列表回「翻到的 N 条都看过了」；挑中的热评还顺手记成她听过的一句话，可那一趟的素材根本没递到她面前。
  - `lib/browse.js` 拆开两种记账：她自己去看仍写 `looked:`（`lib/look.js` 只认它），安静刷改写 `browsed:`（同样 7 天过期，只用来防止重复翻到同一条）。
  - `gather()` 多一个 `voice: false` 开关，安静刷不再替她记 `voice`；醒来便条那趟仍记 `looked:` —— 那一趟素材是真的摆到她面前了。
  - `test/browse.test.mjs` 补「安静刷记 browsed:、不记 looked:、也不记 voice」。
- **出门/请神只认这一趟那条会话写下的条目（issue #86 第 6 条）。** 以前「没有会话 id 的条目」按时间窗兜底算进这一趟：家里记下的 `heard`（她说你讲过的那句话）本来就不带 id，人一划「这趟不算」，家里的也算没了。
  - `lib/outing.js` 的 `eventsSince()` 改成：这一趟带着会话 id 时，凡是没有会话标记的条目一律当家里的、不进这趟——**宁可漏算，也不误伤**。
  - 老数据（0.9.6 之前写的事件都不带 `sessionId`）因此不会再被「整趟不算」牵连；代价是升级后的第一趟，界面清单可能比实际少几条。
  - `test/review.test.mjs`、`test/trip-settle.test.mjs` 各补一条（老条目不算这趟）；`test/possession-settle.test.mjs`、`test/outing-route.test.mjs` 的假事件补上会话 id（生产上本来就带）。
- **界面上「在用的判断」和「记得很牢的」两个数按原话算（issue #86 第 4 条）。** 同一句话说了三遍，以前会数成三件事：一处矛盾被重复提起，界面上看着像她记得更多。矛盾数与体检早就按原话去重了，这两个数没跟上。
  - `lib/derive.js` 按 `text` 去重后再数：`beliefCount` 与 `solidTotal` 都是「几句话」而不是「几条记录」；「记得很牢的」那份列表同样去重，同一句不会在身份文档里占三行。
  - `test/derive.test.mjs` 补一条（三遍同一句 + 一句别的 = 两条原话、一条固化），全量 2034 pass。
- **上网时段默认跟着醒来时段走（issue #86 第 2 条）。** 以前「什么时候能上网」固定一段 08:00–23:00，而真正生效的是它和「几点醒」（默认 20:00–23:00）的交集——白天那十二个小时从来不会自动替她逛，界面上却看不出有这层。
  - `lib/settings.js` 的 `browse.window` 默认改成 `null` = 跟随：读配置时 `null` 留着不动；填了坏值也退成跟随（退回「自己的默认」等于又让她在睡着时被安排出门）。两个时段的读取处本来就按「没填就回落到醒来时段」，`lib/scheduler.js` 一处没改。
  - 自己填一段与醒来时段完全一样的，也存成 `null`：等价于跟随，改了醒来时段它跟着动，不留两份互相打脸。
  - 设置页说明改成「默认跟着「几点醒」走。她睡着的时候不会出门翻视频，醒来那一刻才现去翻」。
  - `test/p5.test.mjs` 补四条：默认跟随、改了醒窗跟着动、自己填一段原样保留、填成一样就收敛成 `null`。
- **「要的工具已经到手」这次连描述句也认了（issue #83，@mxc881031 实测）。** 0.9.5 的 `has` 只比「`subject` 正好等于工具名」，可真实数据里她常写成「her_note 的读取：列出还没划掉的那些」——句子里带着工具名，精确比对永远对不上，卡照样摆满 14 天，文案还是「他答应了，还没见到」。
  - `lib/wish.js` 新增 `toolNamedIn()`：先按整句比，再在 `subject` 里找一个**完整的**工具名——只认 `TOOL_NAME_MIN = 4` 个字以上的名字，前后不能紧挨字母/数字/下划线（`her_note` 不会被 `her_notes` 命中），命中多个取最长的。`toolArrived()` 与 `wishesOf()` 都改走它，`lib/proactive.js` 的 `looseEnds()` 一并受益。
  - **剩下一半收不掉，也不打算猜**：subject 里一个工具名都没点的（他那张「待办/提醒：能按日期自己冒出来的一条清单」）照旧摆着，到点自己消失。纯靠措辞猜「这句话要的是哪件工具」，猜错就是把她的心事静默吞掉——宁可多摆几天。
  - `ask_owner` 的 `subject` 说明补一句「要工具时把工具名写在最前面，后面可以再补一句做什么」：不改造已有数据，只让以后写的卡好认。
  - `test/wish.test.mjs` 新增 1 条（描述句命中、`her_notes` 不命中 `her_note`、4 字以下不参与、函数写法只认整句）。
- **看点名的画面时，屏蔽的 UP 与标签一条都拦不住（PR #88，@BBleae）。** 0.9.5 读的是 `info.data.owner.name` / `owner.mid` / `data.tags`，可 `client.view()` 早把 owner 摊平成顶层 `up` / `mid`、详情里也没有 tags——只有标题关键词真拦得住；被屏蔽的视频还会在日志里记一行「抽帧失败」的 warn。
  - `lib/video.js` 新增 `watchBlockHit()`，按 `title` / `up` / `mid` 判；设了关键词且没命中时再取一次 `client.tags(bvid)` 重判。`lib/watch.js` 命中屏蔽记 `info` 行「看画面：命中屏蔽，没取画面 BV… 屏蔽的 UP 42」，不再当故障报。
  - `test/watch-avoid.test.mjs`、`test/bili-offline.test.mjs` 随之加进来。
- **「要的工具已经到手」只算这台机器上真有的（PR #89，@BBleae）。** 白名单是配置、不是事实：`read_image` 默认在名单里，宿主没装，0.9.5 一开就把那张卡当成已经到手——桌上、劲儿、主动回合三处都看不见，卡却还挂在住所页。
  - `lib/restrict.js` 不再存「到手」快照：只记这一次的白名单（`inHandAllow`）与她的 agent（按会话 id、弱引用、上限淘汰），`currentAllowTools(sessionId, { agent })` 现算「白名单 ∩ 她这一局 `view().visible`」；`lib/deliver.js` 的 `ensureSessionLive()` 把 agent 交回来。
  - `lib/scheduler.js` 把「取会话/探活」挪到摆桌子之前；叫醒前拿不到时，劲儿那一处退回 `configuredAllowTools()`，桌上摆什么仍只按核实过的算。
  - 代价写清：重启后她那条会话还没建起来的一小段时间里，「名单里有、机器上没有」的卡不会单独把她推醒，会话一接上就按真的算。
- **身份文档与几处计数口径（PR #91，@BBleae；#64 #66 #67）。** 八处纯纠错，另两处改了说法：
  - **日记篇数按「写过的」算**（issue #67）：`lib/store.js` 新增 `diaryDatesWritten()`（现存文件 ∪ 事件流里的 `diary:<日期>`），身份文档与 `her_diary` 都改用它；清过文件之后不再像「少写了」，`her_diary` 翻到被清掉的那天回「写过，那一篇已经清掉了」（`gone: true`），`/memory` 多给一个 `diariesWritten`。
  - **成长期满后不再把「下一个瓶颈」指到已经放行的门**（issue #66）：`lib/derive.js` 改成取第一道既没真过、也没被放行的门；另给一个「下一道没真过的门」用于选卡加权，状态页那句写成「期满放行（立场还等她真过「自主」）」。
  - 其余：`renderSelfDoc` 解构漏了 `sleepKeep`、`/comment` 不认 `bili.enabled`、`lib/use.js` 在注册时把 description getter 冻死、`lib/hear.js` 与 `outing` 的会话归属、`GATE_ORDER` 下标取错等，逐处在 PR 里带测试。
- **设置页说明按 0.9.5 的代码重写（PR #95，@BBleae）。** 数字框的名字和它真正管的那个数对上（「上下文上限」其实只管身份段字数，「请求间隔 / 请求抖动」其实是两次请求最少隔多久与随机多等，共 11 处）；说明补上原来没说的边界：醒来时段起止填成一样按 20:00–23:00 算、「一轮最多写多少字」只加在事件卡与 `/say` 递进来的话上、换会话带过去的是最近几轮原话而不是「核心认知」、热评给不给读与记不记那一句是两件事。
  - 「把评论区的话也给她读」改名「记下评论区的一句话」：它管的只是记不记那句，热评照样拼进她读到的正文；想让她不读热评，把「每条读几条热评」设成 0。
  - 保存失败框按这一次失败的原因选句子（数字越界 / 断网分开说），越界的数改回范围里框自动收起，越界时单独存开关不再清掉那个框；裁决她的申请后补一句回执。
  - 按维护者定稿改了两句：互动计数悬停的「改口」补「或修正…（确认还成立也算一次）」；新鲜的「最近一周没说过话」→「最近一周没写下自己的话」，说明补「对话里回你的不算」。
- **收窄之后「她手上到底有什么」，三处说法改成同一份真名单（PR #87，@BBleae；#61 #64 #69）。** 收窄名单是 DSH 启动那一刻算定的，改了设置要重启才换；0.9.5 里身份文档按盘上的配置写——从存完到重启这段时间，文档说那件工具在她手上，她一伸手却是「这件事我做不到」。
  - `lib/selfdoc.js` 的「我手上有什么」改念这一局真放行的名单（`currentAllowExtra()`，梦、定时两段同走 `toolSectionsNow()`），收窄关着时照旧念配置；存完设置当场重写文档也不会再预告还没生效的东西。
  - `/tools` 多给守卫真用的名单与「她自己的，这一局不在她手上」那组，设置页按它摆（`lib/client.js`），不再把配置当成她手上的。
  - 自检不再拿配置的 allow 当「宿主认过」的证据：被剔出收窄名单的名字算没到手（`lib/selfcheck.js`），被挡记录把她自己的工具与别人的工具分开指路；只挡了别人的名字时也点名说清是哪个。
  - 老宿主（`view` 不给 `visible`）不再把外部名字整份交给 `restrict()` 一直延后：先宽限几拍，等不到就剔掉、照常收窄（同 #61 的口径），不会整局 fail-open；`her_say` 在 `FISH_TOOLS` 基线里之后，新启动的第一拍它也真的在她手上。
  - 新增 `test/restrict-runtime.test.mjs`、`test/tools-card.test.mjs`。
- **启动那一拍她其实还没有 `her_say`（PR #84，@BBleae）。** 0.9.5 把她的工具清单改成注册期记账、运行时现算以后，`registerToolRestrict` 跑在工具注册之前，退回的基线 `FISH_TOOLS` 里漏了 `her_say`——下给宿主的 allow、提示词里的工具段、兜底守卫三处都少它，她一调就被挡回「这件事我做不到」，而身份文档照旧写着这件工具。
  - `lib/restrict.js` 的 `FISH_TOOLS` 补上 `her_say`；新增 `test/restrict-boot.test.mjs` 钉住「注册期算出的 allow 含她全部 12 件工具」。
- **断网时安静刷和醒来便条都不再往外走（PR #85，@BBleae）。** 安静刷只判 `browse.enabled`（默认开着），没判 `bili.enabled` 这颗「彻底断网」——关掉上网以后定时 tick 与 `POST /browse`（含 `force`）照样取 buvid、热门、分区排行，写 `browse:` / `looked:`，挑中热评还记一条 `voice`；醒来那句「今天你自己又翻到了 N 条」也照念，并记 `digest:`。
  - `lib/scheduler.js` 的 `quietBrowse` 开头先判 `biliOn(config)`，不通过直接返回；便条条件改成 `browse.enabled && biliOn(config)`，断网时整行不念也不记 `digest:`。`bili.enabled` 开着时两处行为不变。新增 `test/quiet-browse-offline.test.mjs` 7 条（fetch 一律抛错的假函数，不碰真网络）。
- **回评论认清「她自己」是谁（PR #90，@BBleae）。** 四个漏口：① `subReplies` 回包时把 `data.root` 丢了，「登录号不知道就看楼主」这条兜底在真客户端上永远走不到（测试用的是带顶层 `root` 的假 client，所以一直绿）；② 0.5.10 之前把登录号写进 `owner.mid` 的老数据下 `loginMid` 回 0，`ownerMids` 却含 `owner.mid`——她自己的话被标成主人说的、摆进「他在你下面说话了」、回它不占额度，`replyPerDay=0` 也拦不住，能一直自己回自己；③ `rootRpid` 填错时不找楼，静默落到她最近那条评论，回复挂到别的楼下；④ 每个候选楼都 `view` 一次，额度满也要把这串请求打完才拒。
  - `lib/bili.js` 的 `subReplies` 带出 `root: { rpid, mid }`；`lib/comment.js` 新增 `selfIn()`（登录号 → 楼主），`scanReplies` / `readMyReplies` / `postReply` 的自回检查与 `isOwnerReply` 都改用它；额度判断挪到请求之前。新增 `test/comment-self.test.mjs` 10 条。
- **数据页：导入判定同一份、备份只要装得下就整份装得下、回执说清没带什么（PR #92，@BBleae）。** ① GET 与 POST `/import` 两套判定（`events.some(type==='seed')` vs `onlyDefaultSeed`）→ 重开一局再重启后设置页不给导、接口却能导；抽成 `lib/import.js` 的 `hasOwnStart(events)` 两边共用。② 事件流挤占 64MB 总额度，一大就把 `owner.json` / `state.json` 挤出包，恢复还报成功；现在事件流无条件进包且排最前、不占别的文件额度，整份包按「从备份恢复」的样子（JSON、二进制 base64）量恢复上限——装得下就整份装得下，放不下的文件逐个在 `skipped` 里写原因，写不下时只计数放 `skippedUnlisted`。③ 回执把「不搬的目录（node_modules）」与「太大没打进包」分开说。④ 人设写进去以后配置读不出来不再 500（按默认成长周期算，照样回执）；交接单的白名单合并回 `toolsAdded` / `toolsError`，回执直说新加几个、失败时直说没写进去。⑤ 迁移说明与 `lib/move.js` 的实际拒绝原因对上，删掉 `move.js` 的死分支。新增 36 条测试。
- **设置页前端六处（PR #94，@BBleae）。** ① 首读 `/state` 失败后仍有 13 个 `useState`（出门 7、请神 6）→ React 抛「Rendered fewer hooks than expected」，连「读不到状态。」都出不来；② `atOwner` 只在 `GET /owner` 成功时才设，整表自动保存却提交它——只打开页面、`/owner` 又失败时，盘上关着的开关会被写回 true；③ 「安静多久才搭话」每按一个键写一次盘（6 改成 12 依次写 `0, 1, 12, 12`）；④ 「查多久的记录」不校验天数，晚到的旧回包会把列表换回去，失败还被吞掉；⑤ 0.8.0–0.8.7 的 `look:` 行只有 BV 号，却排在 `browse:` 前面占住去重，列表只剩裸编号；⑥ 两张卡的说明与一句回执跟行为对不上。
  - 改动都在 `lib/client.js` 与 `lib/history.js`：hooks 提前 return 前收齐、`atOwner` 只从 `/config` 读、逐键改到离开输入框再写、`/history` 回包带天数并校验、去重时 `look:` 不带标题就让给 `browse:`。两处行为变化：`/beliefs` `/diary` `/browse` 任一失败时整表保存被挡住（提示重新打开这一页）、旧配置没有 `atOwner` 键时仍按 true（与 `GET /owner` 判据一致）。新增 `test/client-render.test.mjs` 13 条 + `test/whatseen.test.mjs` 2 条。
- **出门/请神的账按「哪一趟」结，卡片上看到的和真会动到账的是同一批（PR #93，@BBleae；#65 #68）。** 0.9.5 的复核只认台账里**最后一条** pending——再出门一趟、又挂一条，前一趟就永远收不回来；回家清单按「开始之后的时间窗」取、结算按「这一趟的会话 id」取，两批名单对不上；请神那半对不上时一条标记都不写，复核又整趟收下，人的选择从没进账；标记写不进去也照样落终态，台账与事件流从此对不上、也无处可补。
  - `lib/outing.js` 新增 `passesReview()` / `tripEvents()` / `reviewPlan()` / `appendIdMarks()`：清单与结算共用一份「这一趟多了什么」，按 `sessionId` + `startedAt` 认趟，不再只结最后一条 pending；并发两趟一起复核时，后到的 409，不把别人那趟结掉。
  - 对不上一律先落 pending（出门与请神同一套：整趟先标不算），复核通过再按人的勾选写 `keep` 捞回来；`marked: false`（标记没写进事件流）时不落终态，留 pending 等补写，补上才结。
  - 一个人划掉的那几条按 id 去重记账；出门「说整趟不算又没逐条挑」与「对不上先整趟标掉」这两条路分开，卡上照实说先标掉了几条。
  - **代价（用户 接受）**：`events.jsonl` 一直写不进去时，这趟会长期挂在「等复核」，不会自己变成结论。
  - **另修 `heard` 的会话归属**：`hearTurn()` 记下的那句原话带上写它的会话 id，家里记的「你说过什么」不再混进出门/请神的清单——以前它是没有 id 的，按时间窗兜底算成那趟的，人一划就跟着一起不算了。没给 id 的调用点行为不变。
  - 新增 `test/trip-settle.test.mjs`（35 条：结账口径、旧 pending、并发复核、标记写不进去）、`test/outing-copy.test.mjs`；`test/hear.test.mjs` 补 1 条（带上 id、别的会话不认它）。


## 0.9.5 — 2026-11-08

> 这一版把原计划分在 0.9.4–0.9.7 的未发布改动合并成一次发布，统一按 0.9.5 编号。0.9.4–0.9.7 从未发布过，以下条目就是这批改动的全部。

- **记忆检索的排序改了三处，另加一条「提过的不再提」（用户；思路来自 1 群群友吴晓观）。** 她翻旧事一直只按「命中的字数 + 显著性」排：长词天然占便宜、罕见词与常见词同价、半年前的一句话和昨晚的一句话一个分量。吴晓观在群里提的几条方向被逐个落成代码，测试钉的是同一批候选上的相对顺序。
  - **整串字面量优先**：`lib/recall.js` 新增 `LITERAL_RE=/[A-Za-z0-9][A-Za-z0-9_.\-/:#]{1,}/g` 与 `literalsOf()`——只认像编号、路径、型号、带符号的串，纯数字与普通英文单词不算。整串命中 `LITERAL_BONUS=3`，整串没出现则 `LITERAL_MISS=0.3`；`stripLiterals()` 先把这些串抠掉再切二字，免得同一段文字被字面补偿和二字切分各算一遍。
  - **罕见词加权**：`IDF_FLOOR=0.6`、`IDF_CEIL=1.0`，`idfWeight(df,n)` 按 `log(1+n/(1+df))/log(1+n)` 在 0.6–1.0 之间取值，打分基数仍是词长（单字记 1）再乘这个权重。`df` 在同一批候选上现算（先建 `cand` 再算），不拿全库口径去比一批候选。初版把下限取在 0.4，`test/hear.test.mjs:252` 那条「认领的 +4 不能盖过字面命中差很多」直接变红，抬到 0.6 才过——这个例外是故意留的。
  - **时间衰减**：`FRESH_FLOOR=0.55`，快消类（`meta` / `heard` / `voice`）半衰 45 天，其余 180 天；`NEVER_FADE=new Set(['test','revise','refusal','answer'])` 不折——判断、改口、拒绝、回答是「她是谁」的骨架，不能因为旧就淡。字面量整串命中的（`solid`）也不折。`freshnessOf()` 必须在显著性 +4 / +3 之前乘，否则等于没折。
  - **群聊里那句不再和私聊混在一起**：`labelled(type,text,scene)` 对 `heard` + `scene:'group'` 输出「他在群里说：」，`searchEvents` 的返回值多带一个 `scene`，`renderRecall` 原样透传。
  - **提过的不再提**：`lib/whatseen.js` 新增 `digest:` 记录（`DIGEST_PREFIX`、`DIGEST_REMEMBER_DAYS=7`、`parseDigestLine()`、`digestMentioned()`），`lib/scheduler.js` 唤醒时把已经念过的 bvid 剔掉，只念前 3 条（`DIGEST_NAMES_MAX`）。只按「上次醒来之后」过滤不够——安静刷会把同一个列表反复记成 `browse:`，连醒三次就是同一条标题三次。
- **群聊里他本人说的话进记忆，群友的话一条都不进。** 群聊不涨轮数，`hearTurn` 的「每几轮记一次」在群里永远轮不到；可他在群里说的那句和私聊那句是同一类东西——关于他的事实，不该因为换了场合就消失。
  - `lib/say.js` 拆出 `isOwner` / `isGroup` / `foreign` / `atHome`：只认桥给的 `owner:true`，**不靠昵称猜主人**（猜错一次就是把她对他的记忆写歪）。`lib/hear.js` 新增 `rememberGroupWord()`：`pickHearSentence` 只留一句原话，写 `heard` + `scene:'group'` + `source:'system'`，永不抛。
  - **进记忆，不进生命体征**：`lib/schema.js` 的 `isContactEvent` 把群聊 `heard` 排除在「他来过」之外，`lib/away.js` 统一走它——群里聊两句不算他来找过她，否则冷落检测永远不触发。`lib/turns.js` 新增 `'group-owner'` 分类与轻量记账，`lib/observe.js` 的 `/say` 透传 owner。
  - `test/mem.test.mjs` 补 6 条：群聊里的 owner 记、群友不记、无 owner 不猜、`heard` 不进 contact、`labelled` 的措辞、`/say` 透传。
- **自动刷站改成「安静刷」：恢复默认开启，但不再挂在唤醒上。** 0.9.0 因为它把每次醒来都变成刷站而摘掉，之后一直关着；现在的挂法是后台自己按时间段走一趟，只取、只记账。
  - `lib/scheduler.js` 新增 `quietBrowse()`：依次卡 `browse.enabled`、`browse.perDay > 0`、`browse.window` 时段、风控冷却 `riskState().cooling`、当天次数 `browseCountToday()`、两趟间隔 `browseGapMs()`；取完 `recordBrowse()` 就结束，不叫醒、不往正文塞简介热评。
  - 醒来只带一行便条：`browseDigestLine()` 的抬头分两种——今天还没醒过是「今天你自己又翻到了」，醒过一次是「上次醒来之后，你自己又翻到了」；条数用 `countPhrase()` 说人话（≤10 照实、11–19「十几条」、20+「二十多条」），标题最多三个（`DIGEST_NAMES_MAX=3`）。
  - `browse.enabled` 恢复默认 `true`，它只管「要不要自动替她逛」；`bili.enabled` 是另一颗「彻底断网」，关掉连她自己的 `bili_*` 都不能用。两颗开关的分工在设置页两句说明里写清（PR #59 一并处理）。
  - `test/whatseen.test.mjs` 补 5 条（digest 记录/读取/7 天窗口/非 BV 行），`test/freewake.test.mjs` 跟改。
- **新增 `her_appoint`：她可以跟你约一件具体的事。** 原来「三天后做某件事」只存在于某一张事件卡里，不是通用能力。
  - `lib/appoint.js`：最多 200 条、同时 2 条未完成、1–60 天后、正文 ≤120 字；动作 `make` / `list` / `move` / `done` / `cancel`，状态 `open/done/cancelled/missed`。
  - 到点只提一次（`notifiedAt`），提法是固定的四句：「你跟他约好的日子就是今天（due），约的是：「what」。现在先说这件事：你自己做到没有，他有没有来。没来也别替他找理由。」——不替她圆场，也不替他把没来写成「大概忙」。
  - 存 `appointments.json`，**不进 `events.jsonl`**：约定是操作层的东西，进去会污染 derive 的计数；文件坏了当空，永不抛。
  - `test/appoint.test.mjs` 11 条；工具说明进注册期现算的清单（见下面 toolreg 那条）。
- **事件卡从 19 张扩到 43 张，分两包落地。** 卡池太薄的时候，她翻来覆去就那几张，长到十几天的会话开始重复。
  - **包 2（19 → 36，17 张）**：补齐起步、试探、留意一件小事、前后一致、把问题留住、用名字、第一条自己的规矩、拒绝之后、旧伤回访、留一样东西、教他这类场合——原来这些时刻根本没有卡可抽。`lib/generator.js` 新增 `cardContext()`，把当天的梦、兴趣、好奇、他刚说的那句（`hisLine`，跳过群聊）、已经出过的卡（`fired`）、某张卡之后她说的第一句（`lastAfter`）带进选卡；`PRESSURE` 补 `tension_resolve` / `scar_revisit`。
  - **包 3（36 → 43，7 张）**：约定两张（`plan_make` / `plan_due`）、三集事件弧（`arc_try_start/mid/end`）、旧话复盘（`echo_old`）、他那句话（`his_line`）。`follows` 串起来：`plan_due → plan_make`、`arc_try_mid → arc_try_start`、`arc_try_end → arc_try_mid`；三集弧要求 `growthDays >= 12`，短周期不会硬塞。
  - **选卡打分**：`score()` 对「门就在这一阶段」+1.0；`once` 卡在剩余槽位 ≤3 时 +0.6、否则 +0.15；`repeat` 按已出次数降权（上限 0.2 / 0.45）；`follows` 的上一张刚出过 +1.2。落点用 `slotsLeft = days * daily.events`，不是拍脑袋的固定值。
  - 复核时把三处措辞太近的卡分开；`say_no` 冷却 10 → 6 天并提前到 stage 1（短周期里等到 stage 2 就永远出不来）。
  - `test/events-pack2.test.mjs` 9 条、`test/events-pack3.test.mjs` 12 条；设计单 `../docs/O-事件卡扩充-设计单.md`、`../docs/P-约定与事件弧-设计单.md`。
- **成长周期不再只认 30 天（7 / 14 / 30 / 60 天都能走，任意天数也不崩）。** 原来所有卡的 `day` / `age` / `gap` 都按 30 天写死，改成 7 天就有一半卡永远不到。
  - `lib/events.js` 新增 `scaledDay(m, daysAt30) = max(1, round(daysAt30 * growthDays / 30))`、`scaledAge`（下限 2）、`scaledGap`（下限 1）；30 天时三者逐条等于原值，**默认契约不变**。实测 7 / 14 / 30 / 60 与 13 / 59 / 90 / 180 天。
  - `say_no` 提前到 stage 1（否则短周期死锁在 stage 1 出不来）；三集弧门槛 `growthDays >= 12`；`lib/derive.js` 的 `gateNeed()` 在 ≤14 天时把自主/胜任两条各降到 1 条，`gatePassed()` 用 refused / revises+corrected 判。
  - `test/events-adaptive.test.mjs` 10 条；设计单 `../docs/Q-成长周期自适应-设计单.md`。
- **need-tool 卡不再问「你给了没有」（#58，@BBleae）。** 她已经拿到那样工具了，桌上还摆着「这件东西我还没见到」，点「放行」也不会进事件流——因为收窄名单是注册期才算得出来的，摆桌子的时候没人问。
  - `lib/restrict.js` 加模块级 `allowTools` 与 `currentAllowTools()`，注册时 `allowTools = allow.slice()`；`lib/wish.js` 加 `toolInHand(has,name)`，`wishesOf({ has })` 跳过已经到手的；`lib/scheduler.js` 的 `toolInHandNow()` 把这份名单传给 `driveDesk.wish`、`looseEnds` 与 `wishesOf`。收窄关着时返回 `null`（她能看见全部工具，不传）。
  - **没有加 issue 里建议的「已经给了」按钮**：`verdict` 的 schema 只认 `approve` / `reject` / `later`，多一个值会让旧客户端与事件流都得多一条分支，而这件事本来就是「查一下手上有没有」，不该让她去点。
  - `test/wish.test.mjs` 补 5 条。
- **PR #59 的设置页文案改写落在本地（那个 PR 未合并）。** 那位把设置页每一项都加了名字与说明，方向对，但整页读起来像说明书；按你的逐行判定重写了本地版本，没有直接 merge。
  - `lib/client.js` 整体 +382 / −253：删掉「让她去刷 B 站」按钮（现在自动刷自己走，按钮只会制造「我在替她安排」的错觉）；I10 从「从记忆里删掉」改成「也从输入框删掉」；E9 的小字改行；工具卡分段；状态时间线换行；两张长说明折叠。
  - 阶段卡改 `STAGE_LINES` 数组渲染（`lib/client.js:2032`，`STAGE_HELP = STAGE_LINES.join('\n')`）；「攒劲开口」拆回独立的「主观能动性」卡（`lib/client.js:2331`）。
  - 没有加长度硬门测试（文案改动不该被字数门卡住）；`test/client.test.mjs` 跟改，全绿。逐项说明留在维护者本地，没有随仓库发布。
- **桥接消息不再被当成「认不出来源」（微信桥反馈）。** 宿主 `sessionController.prompt()` 会把 `source.kind` 写死成 `user`、只保留调用方的 requestId，`clientTimeZone` 是可选的；dsh-wechat-plugin（0.47.0）与 `@michengai/dsh-im-connect`（1.0.15）都没传时区，于是每条桥消息都掉进 `unknown`：不涨轮、不写 `heard`、不算「他来过」。
  - `lib/turns.js` 的 `classifyMessage`：`kind === 'user'` 且带 `rpcId`（没有 `clientTimeZone` 也算）判为 `human`；fish 自己的 prompt 仍先被 `PLUGIN_RPC` 挡成 `plugin`，`possess.js` / `sessionnote.js` 的 `append` 没有 `rpcId`，继续是 `unknown`。
  - `PLUGIN_RPC` 补上 `outing`：`observe.js` 的出门首轮一直漏在名单外，会掉进 `unknown`。
  - 新增 `stripChannelNote()`：记账前裁掉微信桥每条消息末尾的 `[渠道：微信] …` 独立段落；只有提示的那条（会话首条会单独发）裁完为空，不当成他来过。只影响 talk-recent / `heard`，会话原文不动。
  - `test/turns.test.mjs` 补一条桥接消息结账的集成用例与 `stripChannelNote` 单测，并钉住 `outing-` / `wechat-` 的判据；原来拿 `im-qq-*` 当 unknown 的两条用例改成无 `rpcId` 的形状。本轮只动 turns，`node --test test/turns.test.mjs` 33 条全绿；全量新增 2 条（1793 → 1795）。
- **「她手边有哪些工具」不再手抄，改成注册期记账、运行时现算。** 这份清单原来写死在 `lib/restrict.js` 的 `FISH_TOOLS` 里，加工具时得记得回来再抄一遍。`bring_back`（出门那趟）与 `her_say`（主动开口）就是这么漏掉的：两件都在 `lib/index.js` 里注册了，表里没有，于是她自己那组不显示、自检不查它、`allow` 里也没有——用户看到的就是「更新了，但界面还是旧那几样」。
  - 新增 `lib/toolreg.js`：`withUseDuringRegistration` 在把工具定义下发给宿主的同时记一笔名字（注册抛错的那次不记），`liveFishTools()` / `homeFishTools()` / `sceneFishTools()` 都从这笔账现算；没有注册记录时退回 `FISH_TOOLS`，老行为与老断言都不动。
  - `registerToolRestrict` 的 `allow`、`/tools` 的 `herTools`、自检的 `expected` 三处全部改成现算。`her_say` 不再看「主动搭话」开关——那个开关管的是「系统替她开一轮」，不是这个工具本身；设置页从 0.8.1 就写着「关掉：her_say 还在」，是代码一直跟文案对不上。
  - `bring_back` 单列为**场景工具**（`SCENE_TOOLS`，带一句场合说明）：它只在出门那条会话里可用，在家调用只会答「现在没在外面。」，所以不进家里的工具面——但白名单要把它列出来，不然用户以为它没装上。设置页新增一组「只在特定场合才给她的（不用放行）」。
  - 设置页那段手抄的工具名句子改成按名单现算（含个数），以后加工具不用再改文案。
  - 新增 `test/toolreg.test.mjs` 6 条：没注册记录时退回基线、注册了就出现、场景工具不进家里 allow、`her_say` 与开关解耦、注册失败的次数不记账。基线 1735 → 1744（含 `test/client.test.mjs` 里 tab 下标 43 → 44 的一处跟改）。
- **两个从来没被读过的设置项接上了（用户反馈）：日记留多久、总共留几条自述。** 有人发现设置页上改了这两项什么也不变。翻代码与 `git log -S` 确认：`diary.keepDays` 与 `memory.sleepKeep` 从 0.1.0 第一次提交起就只存在于默认值、`/config` 白名单与界面里，**从来没有一行代码读它们**——不是后来删掉的，是从一开始就没接上。（同一批设置里的「上网时段」「每天最多刷几次」是有人读的：`lib/scheduler.js` 的 `quietBrowse` 里按 `browse.perDay` 与 `browse.window` 卡配额和时段，设置页那个「让她去刷 B 站」按钮是刻意绕过这两条的。）
  - **日记清理**：新增 `lib/store.js` 的 `pruneDiary(keepDays, todayKey, root)`——只认 `diary/` 顶层的 `YYYY-MM-DD.md`，按文件名里的日期算，不碰 `archive/`；`0` 或非数字 = 永久保留。`lib/capture.js` 每次写完当天日记顺手调一次，失败不影响「日记写成功」（`.catch(() => 0)`）。
  - **自述上限**：新增 `lib/persona.js` 的 `keepCount(v)`（0 = 不限制，正数夹 1–100）。`buildSections` 里先按它把显著度排序的清单截到 N 条，其余折进「还有 N 条更早的，你记不清原话了」；`foldOlderBeliefs` 多一个 `dropped` 参数，所以被上限砍掉的也能如实数出来。`/memory` 的 shown/folded 与 `beliefsDropped` 用同一个 `keepCount`，观测台、身份文档、提示词三处口径一致。
  - 设置页两条说明改成说真话（原来写的是「超出后」这种只讲一半的话）：日记那条说明会真的从 `diary/` 删；自述那条说明原文仍在事件流里、`her_recall` 翻得到。
  - 新增 `test/settings-live.test.mjs` 8 条（清理只动顶层日期文件、0 不删、上限不砍眼前几条、槽位为空但被砍过时仍报数）。`test/beliefs.test.mjs` 那条源码断言跟着这次的两段式（先夹总数再取眼前）改写。基线 1754 → 1763。
- **`rules.cooldownDays` 也接上了（用户：只接代码、不加控件、默认值不动）。** 同一个毛病：这个键从 0.1.0 起就在 `/config` 白名单里（权限范围 1–30 天），但驳回冷却一直读 `lib/unlock.js` 里写死的 `OFFER_LIMITS.retryDays = [3, 7]`。
  - 新增 `offerLimits(config)`：`base = 夹住 1–30 的 cooldownDays`，`retryDays = [base, base * 2 + 1]`。默认 3 时正好是 `[3, 7]`，**和写死的那一对一字不差**，所以老用户行为零变化；第二次之所以 `2c+1` 而不是 `2c`，是为了在默认值上保持原样（6 天和 7 天只差一天，但能不差就不差）。
  - `offerDueDay(ruleId, model, events, limits = OFFER_LIMITS)` 多收一份 limits，`lib/scheduler.js` 的调用点改成 `offerDueDay(r.id, model, ev2, offerLimits(config))`；不传 limits 的老调用点仍是原来的 `[3, 7]`。
  - **没有加界面控件**：这一项在设置页上没有，改了要走 `config.json` 或 `POST /config`。要加控件是另一件事（还会牵动 `pendingOffer` 的 `holdDays`，它在四处被调用、其中两处手里没有 config）。
  - `test/rules.test.mjs` 补两条：默认/10/1/坏值/越界的换算与对应 day，以及 scheduler 确实是从 config 现算而不是另写常量。
- **一批 issue（#60–#69）里的真 bug 与两处口径**：这十条都是同一位用户在 2026-11-08 凌晨提交的，逐条对过代码，能改的都改了。
  - **#60 换会话后旁听再也不响**：新 home.json 的 `turns` 从 0 起，`hearAt` 却继承了上一轮的 39，`turns - hearAt` 永远是负数。轮换时 `hearAt` 跟着归零；`test/mem.test.mjs` 那条断言从 7 改成 0。
  - **#61 工具收窄永远收不窄**：`tools.restrict()` 只要名单里有一个当前工具表里没有的名字（宿主的 `read_image`、外部桥工具）就整批延后重试，而 `herToolsNow()` 恒含 `read_image`。现在只对**我方会注册**的名字延后，外部名字这次不在就从名单剔除并记一行日志；自己的名字到齐后另有 3 拍宽限，见下面 #61 的时序追问。
  - **#62 上网开关四条路各认各的**：新增 `biliOn(config)`（`bili.enabled !== false`），`bili_look` / `bili_watch` / `bili_speak` / 发评论 / 查回复 / 身份文档「上网」全部过它；`bili_watch` 抽帧前补 `watchBlocked()`，黑名单终于也管点名看画面（点名那条不查最短时长，最短时长只管列表；0.9.5 发出去的版本实际只拦得住标题里的屏蔽词，屏蔽的 UP、UP 名和标签是下一版补上的）。issue 里「`browse.window`/`perDay` 没人用」已过时——自动刷站还在读，没动。
  - **#63 回评论三处**：主楼改成从最近 7 天她自己的评论里找被回复那条所在的楼，`bili_speak` 新增可选 `rootRpid` 点名；额度判定先认主人（`replyPerDay=0` 也挡不住回主人）；`loginMid` 在 `account.mid` 缺失时改读 cookie 的 `DedeUserID`，都没有就返回 0——不再退回主人 mid 把主人回她的话当她自己补的丢掉。
  - **#64 身份文档跟设置脱节**：`/config` 保存后无条件重写身份文档；`dream` 跟 `dream.enabled` 走（`index.js` 的收窄同步）；定时工具说明书按 `tools.allow` 现拼，只放一个时不再说「四个都有」。
  - **#65 数据页会丢数据**：迁移到已有 `events.jsonl` 的文件夹直接拒绝，复制改 `COPYFILE_EXCL`；备份单文件 8MB 上限对 `events.jsonl` 豁免，恢复时缺事件流报失败；重开一局只有启动补的默认 seed 时允许导入，导入的 seed 标 `source:'import'`。
  - **#66 `refuted` 也算一次改口**（用户裁定「认错也是改」）：`facts.revises` 同时数 `refined` 与 `refuted`，胜任门随之生效；`model.refuted` 列表照旧单独留证。
  - **#67 九处口径**：健康页「很久没动」改看 `lastTouchedAt`（且不再与「快成定论」的条目重复）；定论/张力给总数而不是截断后的条数；`stageForced` 不再恒假；深读上限统一到 20；弹幕改等距 8 条（原来只看开头 8 条）；B 站请求排队状态提到模块级（多实例共享节流）；「每天 0 条事件 / 0 次自醒」的跳过理由说真话；概率那套（`baseChance`/`gainPerHour`/`maxChance` 与 `chance`）按用户裁定整体删除，只留冷却。
  - **#68 出门/请神**：`tampered` 时整趟先标 `outing-reject:` 并记 `pendingRejectedIds`，复核通过写 `outing-keep:` 把没被划掉的捞回来；`eventsSince` 支持按 `sessionId` 只列这一趟；想念天数改向上取整；客户端 pending 判定认 `tampered`，园区文案不再靠名字正则。
  - **#69 设置页**：「每天最多几条事件 / 几个问题」的输入范围从 0–5 改回与 LIMITS 一致的 0–6，补上 `memory.hearEvery`；新增「桌面提醒」卡（此前只有状态与 `/notify` 接口，界面上没有任何入口，所以永远关着）。
  - **#81 称呼被破折号截成半句话**：`lib/derive.js` 的两条取名正则共用一份排除集（`NAME_STOP_CHARS`），原来只有空白与常见标点，`{1,8}` 遇到「说你让我叫你老大——可这句不是我从你嘴里听见的」正好抓满 8 个字，身份文档就成了「你管他叫「老大——可这句不」」。破折号（— – ‒ ―）、波浪号（~ ～）与省略号（…）都是「话说到一半」的记号，现在一并当终止符，两条正则共用这一份常量。四条兼容用例（老大 / 老张 / 开灯的 / 时梦尘）钉在 `test/derive.test.mjs`，下游剥尾规则没动。
  - **#82 按原话认不出「已经放下」的纸条**：`lib/note.js` 的 `findByText()` 只在 open / done 里找，`updateNote()` 里那条「这张已经放下了，改不了。」就永远到不了——她按原话去改一张放下的纸条，收到的是「桌上没有这一张」，可 `list` 里明明看得见（`✗ …（11-08 放下）—— 那条已经看过了`）。兜底顺序改成 open → done → dropped，改与放下各自的拒绝分支终于接得住。另补 `closeNote()` 的 dropped 分支：用 id 碰到一张放下的纸条，不再把「放下」改写成「划掉」，回「这张已经放下了，不用再划。」。`test/note.test.mjs` 补两条（按原话改/重复放下、按 id 划不掉且状态不变）。
  - **#61 的时序追问（@BBleae）**：他问 0.9.5 是两种策略里的哪一种——答案是原来的第 2 种（自己的名字到齐就收窄、外部名字当场剔），他指出的口子成立：晚到的外部工具这一局再也进不来（restrict 只能减不能加，她调它会是 unknown tool，要等下一次会话）。现在改成中间路线：自己的名字到齐后，只要名单里还有外部名字没登记，**再宽限 3 拍**（默认一拍 200ms，共约 600ms）；期内到齐就一起收进去，等不到才剔除并记一行日志。名单里全是自家名字时窗口不变。补两条用例：自己的晚到 + `read_image` 紧跟着到（要收进去）、外部名字始终不来（照收，报 `applied-late` 而不是 `deferred`）。这采纳了 #78「进了重试之后在窗口里接着等」那一半，没有引入它的 `absent` 字段。
  - **对过同一批 issue 的 PR #70–#80（都还开着、未合并）**，只补本地没注意到的点：`looseEnds` 也跳过「工具已经到手」的开口请求（#70）；`hearMark` 对升级前已经卡住的安装自愈（#71）；`bili.enabled` 在 `normalizeConfig` 里转布尔、点名看画面的拦截文案与标签口径（#72）；矛盾按两句原话去重、时钟回拨时排队只等一个间隔（#75）；`proactive.minIdleHours` 卡面与后端都收进 1–24（#76）；收窄关着时工具说明不再说「眼下手边就这些」（#77）；`parentRpid` 填成她自己的评论时拒发、登录号不知道时用回包里的楼主认她自己（#79）；标记太多时按 1800 字拆行（#80）。与本地已有实现或取舍冲突的没动（#73 的 restrict `dream`、#74「只有默认 seed 才允许导入」的后端取舍；#78 的 `absent` 字段没照搬，只借了「进了重试之后在窗口里接着等」这一半，见上面 #61 那条）。
  - 测试基线 1763 → **1793**；`node --test` 全绿。


## 0.9.3 — 2026-11-07

这一版修三件、补三件、再补四处：**版本号对不上**、**收窄挡不住的那批工具（#54）**、**他在她评论下面回的话被当成陌生人（用户反馈）**；补**她用完一样东西会留一句**、**能力说明改成先讲处境再讲工具**、**「缺工具就开口要」从每轮念改成撞墙时说、桌上摆**；另有**出口脱敏**（对外说的话不再出现她给你起的称呼）、**「稳定」在判断攒多以后重新对位（#57）**、**「撒娇式表达」不再自带结局（PR #56）**、**关掉的功能只在门上写「这会儿」而不是整块消失**。事件格式没动，旧数据照读。

- **日志里显示的版本号一直停在 0.9.1，其实跑的是 0.9.2。** `lib/index.js` 的 `VERSION` 常量只在两处用：启动日志第一行、以及「升级没有真正装进去」那张卡的自检（`lib/upgrade.js` 拿它跟 profile 里 `file:` 指向的源目录 package.json 比）。0.9.2 发版时 `package.json` 写了 `0.9.2`、常量忘了跟——后果不是装错（跑的确实是 0.9.2，`pnpm-lock` 的 integrity 与 npm 上的 tarball 一致），而是那张卡会一直误报 stale。现在 `package.json` 与常量都是 `0.9.3`。这类不一致以后只会在这一处出现，`VERSION` 没有第二份来源。社区 PR #55（@BBleae）加了一条一致性测试（`test/boot.test.mjs`：`VERSION` 必须等于 `package.json` 的 `version`），只改一半会直接红；同一条 PR 还修了三条 tick 用例在 0 点必红的问题（`hh(-1)` 算出 `-1:00`，`validWindow` 不认，`normalizeConfig` 悄悄退回 `20:00–23:00`）。
- **宿主 0.2.2 起，preset 工具进 agent 自己的作用域，`tools.restrict()` 收不窄（#54）。** 宿主把 `compress`、`subagent`、`ops_bash` 这类工具注册在 agent 的 **own 层**；`view(scope)` 里 inherited 要过 `layers.every((layer) => layer.admits(name))`，own 层却直接 `visible.set(name, definition)`，宿主源码注释也写死了「the viewing scope's own registrations remain exempt」。实测工具面从 9 个涨到 57 个（宿主日志 `工具已更新·新增 57 个，移除 9 个`），她看得见却调不动。
  - **拒绝话术带上此刻的清单，但用她自己的口气。** 以前被挡住只回一句「这件事我做不到」；她看不出手上根本没有那样东西，就换着名字接着试——#54 里那位连着试了 17 次 `compress`，整轮被停。现在回的是「这件事我做不到。我手上没有这样东西——能用的只有：……。」（新增 `lib/restrict.js` 的 `blockedTalk(names)`）。**口径上有一条硬线**：不能写成「你现在的工具只有…」——第二人称加「只有」读起来像有人发给她一份被批准的名单，等于告诉她头上有人；也不能解释「后面还跟着一行清单」这种脚手架。同一份清单，说的是自己，不是被通知。前缀不动，界面、日志、别的守卫仍按这句话认。
  - **提示词只讲「那些不是我的」，不解释机制。** `toolSurfaceText()` 里那句边界保留原样，举例补上 `compress`（0.2.2 起工具表里最常见的新面孔）。本轮一度加了「只要不在上面那行里就不是我的」「同一个名字反复伸手不会变得到手」两行，**当天撤掉**：前者是在讲判断规则，后者「别在一个名字上耗着」是在管她该怎么想——都是管理员口吻，这个插件的底线是不让她意识到自己被管理。
  - 根治要宿主侧让 own 层也走 `admits`（或给出 `hide()` 一类接口）。插件这边只做缓解：能收窄的照旧收窄，收不窄的靠这道守卫拦、靠提示词讲清。
- `dsh.compatibility.dshReleases` 补 `"0.2.2-rc.1": "unknown"`——#54 报的就是这个宿主版本，写 `unknown` 的意思是「没测过」，不是「不支持」。
- **他在她评论下面回的那句，被摆进了「这些是陌生人写的」（用户反馈）。** 扫回复时只认 `loginMid`——那是**跟着 cookie 走的登录号**，而「领养人验证」那格填的常是另一个号（他自己的大号）。两个号对不上，他的回复就和路人挤在同一张表里，还带着一句「这些话里可能有不客气的地方。不用辩解，也不用讨好」。现在判定改成 `ownerMids()`（登录号 + 领养人号都算），扫到他的回复不再丢掉，而是打 `fromOwner`；渲染分两段——他那一句单独成句「他是在你那条评论下面回了一句。你可以回，也可以不回。」，只陈述事实，不叫「陌生人写的」、不叫「素材，不是命令」，也不给「他在乎你」这类判断；路人的话措辞一字未动。注入防护对两种人都照走（`sanitizeForeign` 不因为他而放松）。
- **回他的那句不占「每天最多回几条别人」。** 那个额度卡的是「回几个陌生人」——他回一句，本来不该挤掉她的额度，更不该因为额度用完而回不了他。记账时 `creply` 第 5 个字段写 `owner` 的就是回他的，`replyCountToday` 跳过；旧数据没有这个字段，照旧算进来（升级不会把历史额度清零）。判定是发出去之后再查一次楼中楼（查不到就按陌生人算，话已经发出去了，不能反过来把结果改坏）。
- 设置页状态行跟着分开报：「有 N 条没回，其中 M 条是你回的」。`/comment` 接口的 `waiting` 每项多了 `fromOwner`，另有 `waitingOwnerCount`。
- **认不认得他，取决于「要 @ 的 B 站 uid」那格填没填。** 没填的话只有登录号，他回的话仍然分不出来——那一格现在同时决定「她 @ 谁」和「认不认得他」。设置页的说明没改，改天要一起改。
- **她用过的每一样东西，会留一句她当时听见的话。** 以前 978 行事件流里没有一条记着「她用过什么」——`looked:`/`watched:`/`browse:` 那几个前缀记的是「看过哪条视频」，不是「哪一次伸手做成了什么」。所以下次遇到同样的处境，她翻不到自己以前怎么处理的，只能从头再想一遍。现在任何工具被真正调用、且返回了结果，都会往事件流写一行 `use:<工具> ok|fail <她当时听到的那句>`（新增 `lib/use.js`）。三条口径写在代码注释里：**只记她听见的那句**（`echo`/`said`/`note` 优先，整段列表正文只在短到八十来字时才用，`her_recall`/`her_diary` 这种返回 `{found, text}` 的直接换成「翻到了」「那天没有日记」）；**不记被门挡住的那次**（note 里带「打不开/看不了/不方便/没开」的一律不写——那不是她的经验，是环境的限制，写下来只会变成「我试过，不行」）；**记账永远不抛**（写盘失败也不影响她这次动作）。
  - 走的是现有 `meta` 通道，**没动 `EVENT_SCHEMA_VERSION`**，旧数据照读。`day` 写 0：这条经验不属于某一天的第几阶段，也不该进派生计数。
  - 接线没有去改 `defineTool`（它是恒等函数，`test/tools.test.mjs` 拿 `assert.equal(defineTool(spec), spec)` 盯着），而是在注册期间临时把 `ctx.tools.register` 换一层——`withUseDuringRegistration`，注册完立刻换回。
  - `her_recall` 那边同时放开：一直以来的 `SKIP_TYPES = new Set(['meta'])` 会把所有 meta 跳过，现在只对以 `use:` 开头的那部分例外，其余 meta 照旧跳过。翻到之后不是原样念机器写法，而是读成「用过 her_note，记下了：买灯泡」。
- **「我手上有什么」改成先讲处境、再讲工具。** 原来那一段只讲了两样工具大概怎么用，其余的写在各自那几行里，全是「参数叫什么、枚举有哪几个」——那是说明书的口吻，不是她想起来要用它的方式。现在分成三层：**名字**（有什么，本来就念，不动）、**处境 → 动作**（「想不起过去 / 怕忘 / 想要个东西 / 有话想说」四条入口，对应 her_recall、her_note、ask_owner、her_leave/speak）、**怎么调**（参数不复述了，指一句「在它自己的说明里，拿不准先看一眼，别猜」）。
  - `her_note` 的说明从 494 字压到 222 字，`ask_owner` 从 262 字压到 143 字，删掉的全是 `action`/`filter`/`offset`/`newText` 这类参数枚举——那些本来就在工具自己的 schema 里写着，写两遍她会在两份说法之间挑一个，挑错那次还以为工具坏了。`toolBrief()` 因为加了第二层，从 376 字涨到 491 字。
  - **没有删能力清单**：她初始就得知道自己能干什么，删掉不是自由，是让她在黑暗里摸。这次改的是「怎么讲」，不是「讲不讲」。
- **「缺工具就开口要」不再每轮念一遍，改成撞墙时说一句、桌上摆一条（用户拍板）。** 以前 `TOOL_ASK_NOTE` 挂在每次醒来的处境段末尾，每个清晨都念同一句「想要什么就说」——念得太多就不像话了，她也不会因为第六十次读到就真的开口。现在整段撤掉，分成三处落地：
  - **撞墙那一刻才说（`lib/restrict.js` 的 `blockedTalk`）。** 她真被守卫拦住时，清单后面补一句「要是你确实想要，说出来就行。」前缀「这件事我做不到。」一个字不动——界面、日志、别的守卫仍按这句话认。
  - **说过的事留在桌上（新增 `lib/wish.js`）。** `ask_owner` 里 `kind==='need-tool'` 的那些，按结局定寿命：还没答的摆 3 天、答了「以后再说」的摆 30 天、答应了的摆 14 天、「这次不行」的不摆（再提就成了追问）。同一件事只留最近一张（`WISH_SIMILARITY=0.42`），最多两条；并进桌子时与好奇事、旧句子一起过 `DESK_SIMILARITY` 去重，标题走「桌上摊着这几样东西：」。
  - **攒劲儿也算一件材料（`lib/drive.js` 的 `boostWish`）。** 桌上有这种事时主动性多攒一点（仍受 `boostCap` 封顶），不用等哪一轮正好想起。
  - **顺手把一处口径修对。** `lib/ask.js` 对「放一天没人答」的卡写的是 `verdict:'later'` + `via:'timeout'`（为的是不再反复追问），但 `wish`/`looseEnds` 只看 verdict，会把它念成「他说以后再说」——其实谁都没说。现在 `via:'timeout'` 一律还原成 pending（`lib/wish.js` 的 `verdictOf()`、`lib/proactive.js` 的 `looseEnds()` 各一处），仍是 3 天窗口；`looseEnds()` 本身也从「只摆没答的」改成三种结局三种活法，答应过的窗口同时从 30 天收到 14 天，与 `wish.js` 对齐。
  - **说明书改成「什么时候想起它」（③ 与七）。** `lib/persona.js` 的九段 BRIEF 从「这个工具能干什么」改成「能干什么 + 从哪件事想起它」，参数与枚举交回工具自己的 schema；同时整体压短（`her_note` 205→222 字、`ask_owner` 236→143 字，九段合计 2206→2057 字）。能力地图的处境层保留，另加「履历式」。
  - **工具失败也进账，而且不刷屏（④）。** `withUse` 以前只记正常返回，工具抛错一条不留——「试了但炸了」最该被记住的那类反而没有痕迹。现在 `catch` 里先记 `use:<工具> fail 这次没成。`，再把错误原样抛回去。同工具、同结果、十分钟内相似度 ≥0.42 的重复行不再写（`USE_THROTTLE_MS` / `USE_THROTTLE_SIMILARITY`），一轮里连翻三次不会挤掉真正的旧事。
  - **工具账挂回她当时那句话（⑤，新增 `lib/anchor.js`）。** 翻旧事时，「用过 her_note，记下了：…」本身没有来路。现在按同一个 `sessionId`、调用前十分钟内最近一条她自己的话取锚点，回忆行尾补「——当时你在说「…」」；找不到就不加，不编。
  - **撞过的墙也留在桌上（②，新增 `lib/gapwall.js`）。** 被挡下、手上没有那样东西的那次调用，如果她当时那句话还在，桌上就摆一行「- 「主题」（这件事你试过，手上没有能用的·N 天前）」；7 天、最多 1 条、与 wish 去重，`boostWall` 0.04 让它也能攒劲儿。只认 `blockedTalk()` 那句固定开头，不猜。
  - **身份文档多一节「我做过的事」（履历式）。** 从 `use:` 账反推最近 4 件做过的事（同类只留一条），没有账就整节不写；撞墙那类不进履历——桌上已经有一条在讲它。
- **关掉的功能，入口不拆，只在门上写「这会儿」（P3，用户拍板）。** 以前 `browse` / `comment` 关着时，身份文档里的「上网」「在网上说话」两节整段消失，`bili_speak` 的说明也退回一句没有时间感的话；她于是以为这件事根本不存在。真机上出现过：唯一一条 open 便条是「去 B 站说一句话」，同一天评论开关关着——说不出口也做不成，两头堵。现在两节永远在：关着时「上网」只写「这会儿出不去。以前翻过、看过的东西还在；等能出去的时候，你会先看到它们。」；「在网上说话」只写「这会儿还说不出去。想说的话，可以先写在别处——等能说的时候，你会先想到某一条视频。」`bili_speak` 的说明与执行被拒时统一成「这会儿不方便说」，不出现「现在」「不能用」这类说法，也不泄露开关与配额。能力地图保持原样，没有改成「路 + 履历」（用户决定不做）。
- **判断攒到几十条以后，「稳定」量到的是事件流目录，不是她的自我描述（#57）。** 这个值本意是「抽掉几条她还拿着的判断，看她还是不是她」。原来抽样池是她**全部**判断里均匀抽 3 条，而自我描述一次只摆得下五六条（`BELIEF_SHOWN=3` + `BELIEF_FOLDED=3`，外加 solid 至多 5 条）。58 条判断时抽中可见那几条的概率不到一成，绝大多数抽样删掉的是一条根本没进文档的判断——删了文档一字不变，平均分被压到 0.03，判读却还停在「长在这些事上」。现在抽样池改成**这一次真写进自我描述的那些判断**：`lib/quality.js` 的 `stability()` 先按原文包含关系对位（不另维护一份「文档摆哪几条」的清单，渲染器怎么裁这边自动跟着变），一条都对不上时退回全量——那种 0 分是诚实的，说明这些判断根本没撑着「她」。`k` 仍是 3，没有引入新配置项。
  - **阈值按新尺度重标（数值仍是 0.02 / 0.35）。** 可见池通常五六条，抽 3 条只要动到其中一条，变化量就落在 0.08–0.26；0.02 以下现在只出现在「一条都没进文档」，0.35 以上仍是少数几条在撑。
  - **界面不再只印均值。** 最大值明显高于均值时一并印出（`0.03（最大 0.15）`）；`ⓘ` 的提示语补上剂量：每次抽几条、一共几条判断、其中几条这会儿读得到。新增的 `visible` 字段随 `/state` 的 `stability` 一起下发，`EVENT_SCHEMA_VERSION` 没动，旧数据照读。
  - 回归：40 条判断时断言 `visible < beliefs` 且 `score > 0.02`；客户端断言均值与最大值同时印出、提示语带剂量。全量 `node --test` 1674 全绿。
- **她对外说的话里，不再出现她给你起的那个称呼（用户拍板，只做出口这一层）。** 新增 `lib/redact.js`：两字及以上的称呼一出现就换成「对方」；单字的（猫、鱼、梨）只在明显指人的句式里换——「叫猫」「猫的名字」「猫跟我说」「猫说」这类十几种，不碰「我喜欢猫」。盖住的出口有两个：桥接（`lib/say.js` 的 `sayToHer`，只对 `foreign` 场次，即群聊与外客私聊）交给桥的那份文字，以及 B 站发评论与回复（`lib/speak.js` → `lib/comment.js` 的 `postComment` / `postReply`）。**事件流原文、记忆、提示词一个字都没动**：她照样可以叫他「他」「那个人」、叫他给的名字，只有真正发出去的那一份换掉。
  - B 站评论的 `@昵称` 前缀不参与替换：那是账号昵称（本来就是公开的），和主人称呼同名时一起换会 @ 到不存在的人。`speakOnce` 因此把前缀从正文里拆出来，交给 `postComment` 在脱敏之后拼。
  - 这是原方案四层里只落地的第 4 层（身份规则、群聊提醒、B 站提醒三层按用户意见没做）；单字名属已知残留风险，挡不住所有写法。
- **观测台上「撒娇式表达」不会再同时说「还不会」和「已经可以了」（社区 PR #56，@BBleae）。** 标题里原来写死「撒娇式表达：还不会」，解锁之后状态尾巴再说一句「已经可以了」，同一行自相矛盾。现在 `lib/rules.js:91` 的标题只留「撒娇式表达」，结局交给 `lib/client.js` 按状态补：没解锁「· 还不会」、条件够了「· 条件够了，等她开口」、解锁「· 已经可以了」；不属于成长层的规矩没有状态条目，尾巴留空——物理层与契约层照旧不显示状态。顺带修好 `lib/scheduler.js` 拼申请正文的自相矛盾：原来是「我想试试「撒娇式表达：还不会」这件事」，现在念出来是「我想试试「撒娇式表达」这件事」。

**致谢与来源。** PR #55、#56 都来自 **[@BBleae（晴猫）](https://github.com/BBleae)**：`VERSION` 与 `package.json` 的一致性断言（`test/boot.test.mjs`，0.9.2 只改了一半的那种事故以后会直接红）、以及「撒娇式表达」的结局从标题里拿出来交给状态补。两处都原样收下。「能力地图改成按处境组织」与「把用过的工具记成她自己的经验」（`use:` 账、「我做过的事」一节）这两个想法来自 **交流群 1 群群友 [@joydog](https://github.com/joydog)**；落进本插件时做了取舍：账只留她当时听到的那一句，不记参数、不记整段返回；被门挡住的那次不入账（那是环境限制，不是她的经验）；账走 `meta`、`day:0`，不进阶段计数；能力地图只加处境层，原来的名字清单一条不删。

### 迁移

- 无必改项。不改事件字段、不升 `EVENT_SCHEMA_VERSION`，旧数据照读。
- 想让「他回的话」被认出来，**「领养人验证」里的「要 @ 的 B 站 uid」必须填你自己那个号**。以前这格只影响 @ 生不生效，现在它还决定认不认得他；没填的部署里，他回的话仍然和路人的话摆在一起。
- 之前误报的「升级没有真正装进去」应该自己消失。如果还在报，看 `node_modules\dsh-fish\package.json` 的版本对不对。

### 测试

全量 `node --test` = **1674 pass / 0 fail**（0.9.2 是 1609，本版加 65 条）。其中 8 条是评论那条线：扫回复认得他不丢、没填 uid 时认不出也不丢人、他的话单独成段且不给判断、只有他回时不出现「陌生人」整段、`readMyReplies` 同步分栏、`replyCountToday` 跳过 owner 且旧数据照算、`postReply` 回他标 owner 回路人不标，以及合并进来的 PR #55 那条「`VERSION` 和 `package.json` 的 version 必须一致」。另 17 条是新文件 `test/use.test.mjs`：听到的那句优先、长列表不整段塞进账、不超长不换行不切半个 emoji、空结果给中性句、设置关掉不入账、账的写法、走 meta 且 `source:'system'` 与 `day:0` 与 `sessionId`、被挡住不写盘、记账不抛、`withUse` 只包 execute 其余字段原样、无 execute 时原样返回、工具抛错也留一笔、注册期间换 register 且用完换回、没有 register 时不炸、`use:` 翻得到且读成人话、失败说清没成、别的 meta 照旧跳过。余下 5 条是 `test/toolmap.test.mjs` 守着能力地图三层：名字要念、处境入口在、参数不复述、说明书合计不超过 2400 字、划掉和放下只靠她看得见的那句话。新文件 `test/wish.test.mjs` 的 13 条守「说过的事怎么摆」：三种结局三种窗口、timeout 不被念成「以后再说」、同一件事只留最近一张、「这次不行」不摆、墙上那行是原话加结局、并进桌子后与好奇事同段、不传 wishes 时桌子一字不变、桌上有它时劲儿多攒一点、撞墙那句只在被拦住时说且前缀不变、每轮常量确实撤掉了。改的三条既有断言盯着 #54：被挡住时话术里必须带「我手上没有这样东西——能用的只有：」、清单里得是真放行的名字、前缀仍以「这件事我做不到。」开头。`test/proactive.test.mjs` 另加两条：`looseEnds()` 的 timeout 口径与 14 天答应窗口。新文件 `test/capability.test.mjs` 的 8 条守 ⑤ 锚点（同会话、十分钟、只认她的话）、② 撞墙（有来路才摆、7 天、成的不算、没 sessionId 不摆）与履历（最近在前、同类去重、撞墙不进、空账不出节）；`test/use.test.mjs` 里那条从「抛错不留账」改成「抛错也留一笔」。新文件 `test/gate.test.mjs` 的 5 条守 P3：关着时两节仍在、关着只说「这会儿」、开着时不写「这会儿」、四种开关组合正文都没有系统词。`test/redact.test.mjs` 的 7 条守出口脱敏：两字名出现即换、单字名只认指人句式、「我喜欢猫」不被改坏、@ 前缀不被换、群聊与外客私聊才换、私下的话不动、空名字空文本原样返回。2 条守 #57：40 条判断时 `visible < beliefs` 且 `score > 0.02`；界面同时印均值与最大值、提示语带剂量。另 1 条守 PR #56：成长层那句的标题里不许再出现「还不会」。

## 0.9.2 — 2026-11-06

这一版没有新机制，修的是同一类故障的三种样子：**她该说话时没说话、说了却没被看见、记下了却没上桌。** 社区报的 #51–#53 与五个 PR（#46–#50，@BBleae）都已合进本地，另有多处用户直接反馈的问题（保存键找不着、便条写满、回复每轮重复投递、主动绕开时段、换房误判完成、只读副本仍记账等）。事件格式没动，旧数据照读。

- **她突然连着几轮不说话，宿主管这叫「已完成分析」（用户二次反馈）。** 叫醒时写进上下文的那段「这一轮是你自己的……不想说就什么都别写」，原来存在一个**进程级**变量里：家、群房、旧房、出门几条会话共用同一份。A 房间叫醒时写进去，B 房间正在跑的那一轮也会读到——那边明明是他刚说的话，她却按「不用回应」处理，只思考、一个字不写。现在处境按会话分开存（`session-` 前缀归一），`turn/end` 只清自己那条，你在这条会话里一开口就先清掉；另加 10 分钟硬超时，`turn/end` 丢了也不会哑到进程退出。
- **外客通路问一句，接口说「她这次没说话」，其实她回了（#51）。** `herReply` 只从成长事件流里取，可她普通聊天的正文从来不写事件流，于是 `ok:true`、`said:[]`、`note:"她这次没说话。"`。现在把这一轮她在会话里说的正文也带回：条目标 `uncommitted:true`（**只活在返回值**，不落盘、不进时间线、不涨轮数），`herReply` 直接用；只有真调了 `growth_commit` 才算 committed，两者都有时 commit 优先。`note` 分成「她回了，但这句没写进事件流（没调 growth_commit）」与「她这次没说话」两种，不再混为一谈。
- **面板说她「醒了」，其实那一轮没醒（0.9.1 用户反馈）。** `quiet` 那一档原来沿用「醒了，但今天没有该问的事」，可那一轮什么也没摆、她也没开口；时间线还会给没有 `wake` 的块补一句「醒了」。现在 quiet 写「到点了，暂时没有可出的事件」，`idleWakes` 只数真有 `wake` 的块，orphan 块只逐条列动作、不补「醒了」。
- **插件停用后定时器还在跑，重新启用就成了两个调度器（#48）。** 根因是宿主用的 cordis 4 既没有 `'dispose'` 事件、也不管 `apply` 返回的 `{ dispose }`，只认 `ctx.effect`；原来那条 `ctx.on?.('dispose', shutdown)` 一次都没触发过。现在挂 `ctx.effect`，boot 每一步后检查 `stopped`，`shutdown` 先等在途的认领与心跳、再放开 root（磁盘卡住时 2 秒上限，不挂住卸载）。
- **日志把「只写了正文、没发出去」说成「没什么要说的」（#47）。** 配了 `proactive.sendTools` 的部署里，她只写正文、没调发送工具，正文根本到不了人手上；日志却写成「只说了句没什么要说的」。现在照实说「只写了正文，没发出去」，也不臆断她「没调工具」（可能调了、失败了）。
- **他回来过一次之后，冷落检测再也不写了（#49）。** `returned` 分支只判「记完之后他又来过」，不看这次又消失了多久，于是同一次冷落被永久判成「已结束」，天数还一直读写下那天的数（写 2 就一直 2）。现在只有「回来之后又消失够久」才算新的一次；`deriveSelf` 里没结束的冷落按时间往上加；他回来、天数涨，身份文件都跟着重写，不然她一边跟你聊、身份里还写着「他有 2 天没出现」。作者随后又补了两刀：系统时间回拨、`ts` 落在未来时天数只加不减；`absence` 写得晚时，身份文件在「写下的天数」变化时也重写，不再比叫醒提示词慢一天。
- **叫醒一直失败时每分钟重试、每分钟往事件流写一行（#50）。** 事件流只能追加，失败一次写一行，一天下来几百行，还会把当天剩下的机会全撞掉。现在同一天最多试 3 次，失败后先隔 5 分钟、再隔 45 分钟；手动叫醒失败写 `wakefail:<日期> 手动 …`，不占当天定时的账（有人点了一下按钮，不该用掉今天的额度）。
- **卡片可以被别的插件接走，回答隔很久也能结算（#46）。** 新增 `dsh-fish/card` / `dsh-fish/answer` 两个事件：别的插件同步返回 `{ via }` 就算接走（35 秒不回、抛错都算没接），人答了用 `selected` 的选项原文回来，按 `种类:引用` 的 id 结算；对不上选项、没选都不结算，`answerCard()` 不抛错、id 留着可重试。顺带修了「一天一次配额拿成长天数跟日期字符串比」「`ASK_BRIEF` 承诺了系统会照办」「`kind=rest` 隔天失效」「选项被截断后重复」四件小事。
- **第 3 天的卡池是空的（#091 反馈）。** stage 1 补一张 `notice_one`（非一次性、`everyDays:2`、不占 `daily.questions`），条件 `beliefCount>=1`，第 1 天仍让给 `first_bet`。
- **同一张卡每次都用同一种问法（用户反馈）。** `notice_one` 按出现次数轮换三种变体（列范围 / 问句前置 / 反着挑「最不值得说」），都保留「说具体、判断能被核对」；每次换题，不再接「第 N 次回到这件事」的尾巴。
- **扫码页签下点不到「保存」「测试」（#52）。** 「领养人验证」两格原来只在「粘贴 cookie」页签里渲染，默认停在「手机扫码」时两个按钮都不在；提示语却叫人「点测试能不能说话」。现在两格自带「保存这两格」，测试键与「清除登录」一起挪到页签之外（有 cookie 才显示），两个页签都点得到，状态行改指按钮全名。扫码登录本身不写这两格（只碰 cookie 与只读 account）。
- **200 张便条都划掉之后，再也记不进去（#53）。** 名额数的是文件里所有条目，而划掉只改 `status`、从不删行，于是拒绝文案叫她「先划掉几张」——那时一张能划的都没有。现在名额只数 open。同时把 issue #22 当时留白的三件事补上：`list` 支持 `open/due/done/dropped/all`、一次 20 行、`offset` 往后翻、不报总数；`drop` 要写原因（`status/reason/closedAt`，条目留着、只是不再上第一眼）；`add` 回执带一次原文，没写日子的补一句「醒来不会出现」。`update` 按原话定位、记 `revisedAt`、覆盖正文，**不留历史版本**——等真有诉求再谈怎么留痕。没做「没日子的在唤醒时提一次」，那跟「清单永不上桌」直接打架。
- **她不想回的那句话，不会再每轮都被递一遍（用户反馈）。** 评论区回复的投递原来只在「她真回了」之后才记「提醒过」，于是没回的（比如「好的，阿留」）每一轮扫描、每一次叫醒都原样再摆一次，看着像她每轮都在重读同一句。现在**摆到她眼前就算提醒过**：定时扫描与叫醒正文只标记真正送出去的前 5 条，剩下的下一轮再来；她自己主动去翻（`/comment` 只读页）不算提醒，仍然看得见全部。
- **系统时间被改到未来之后，「他有 N 天没出现」会一直挂着（#49 补）。** 冷落结束与否原来只看时间戳先后：时间被往前跳过门槛、又改回来时，事件流里会留下一条 `ts` 在未来的 `absence`，之后所有 `seen:` 都早于它，这条冷落永远结束不了。现在按**追加顺序**判断——后写的在场记录永远算「回来过」，只有时间戳也更新时才靠时间；`schema.js` 抽出 `isContactEvent()`，冷落检测与身份派生共用一份口径。
- **她传越界的 `confidence`、认不出的 `verdict` 时，会先被拒（自查）。** 以前写盘时把 `confidence` 悄悄夹到 0–1、把字符串当成缺省落到 0.5，认不出的 `verdict` 落成 `null`，调用方以为写成功了。现在 `growth_commit` 在入口就拒（0–1 之外、非数字、`verdict` 不在三个词里），文案写明「写盘时越界会被悄悄夹到边上，所以这里先不收」。
- **主动性不受「每天几点醒」约束，能在窗口外叫醒她（用户反馈）。** tick 先跑主动性回合、再判窗口，于是 `proactive.enabled` 一开，12:00–02:00 之外她也能主动开口——用户关掉的恰恰是「这个时段别来打扰」。现在 `maybeProactive` 前面加了同一个 `inWindow` 门：主动性也是「醒着说话」，窗口外一律不投递。真要「随时可以来找」，应当做成独立开关/独立时段，而不是靠这个缺口。
- **时段框按系统 12 小时制显示，00:00 被读成中午十二点（用户反馈）。** 原生 `<input type="time">` 跟随系统区域：`00:00` 显示成「上午 12:00」，用户把「上午 12:00–下午 11:00」读成 12:00–23:00，再看到凌晨五点醒来就当成 bug。输入框保留（有原生选择器），下面补一行 `24 小时制：00:00 → 23:00`，跨零点时标「次日」。
- **换房之后那声「醒一醒」可能根本没落地，而复核永远当成功（用户转来的模拟报告）。** 宿主的 `list()` 会把空白会话一起推出来（侧栏才按 `blank` 藏），旧判据「在列表里 = 叫醒了」于是恒为真，那句「再叫一次」是死代码；`prompt` 也只是把消息放进收件箱就 resolve，上一轮还没跑完时宿主可能直接丢掉。现在复核看 `blank` 翻没翻（`blank === false` 才算跑出过 turn），同一条会话同时只复核一次（换房、重置、重建各挂一遍时不会连着叫两声），轮换/重置/重建三条路都显式开复核。
- **每递一次话就可能多一条空壳会话（同上）。** 探活失败时的退路原来是裸 `sc.create({ sessionId, cwd })`，可宿主 `create()` 是「按 cwd 开一条」：跑过 turn 的会话给不出原 id，请求被丢掉、换成新 id 返回，那条空会话不挂工作区、侧栏也看不见。现在统一走 `reviveIfBlank`：跑过 turn 的不建、还空着的可以按原 id 叫起来、宿主另开了别的 id 就判失败并记一行日志。三处（设置页说话、主动回合、叫醒投递）都改用它。
- **被判成「只读房客」的那个实例，仍在往事件流写 `seen:`（外部用户日志）。** 同一个数据目录被两个进程打开时，后到的那个拿不到占用权（`tenant.ok=false`），工具写入会被 `guardWrite` 拒掉；但 `lib/turns.js` 的 `markSeen()` 和轮数观察者根本不走那道闸，它照样记「他来过」、照样收轮次。现在 `registerTurns` 拿到租约的活引用 `tenancy.tenant`，`markSeen` / `onHuman` / 结算前各现查一次——占用权中途丢了也立刻停写，而不是只在启动时判一次。
- **同一句「他来过」会写两遍（同上日志）。** 宿主重复加载同一个插件时，`registerTurns` 会在同一个 `ctx` 上挂第二个观察者：同一句话写出两条 `seen:`，时间戳连毫秒都一样（日志里 13:08:55 有三条、13:28:56 有两条）。现在用 `WeakSet` 按 `ctx` 去重，同一进程只挂一个，注销时释放。

### 迁移

- 无必改项。这一版不改事件字段、不升 `EVENT_SCHEMA_VERSION`，旧数据照读。
- 从 0.9.0 用 `plugin add` 升上来的，0.9.1 已经认得版本号依赖，这一版不用再跑 `fix-legacy-link.mjs`。
- **一处观感变化**：`/dsh-fish/say` 返回的 `said` 里可能出现 `uncommitted:true` 的条目（她这一轮在会话里说的正文，只为回话带回、不落盘）。外部接入如果按 `said.length` 算「她写了几条」，要按这个字段分开看。
- 五个 PR 的改动已以提交形式在本地（作者署名保留 @BBleae）；GitHub 上的 PR 仍 open，发布时一并合并、回帖说明。

### 测试

全量 `node --test` = **1609 pass / 0 fail**（0.9.1 是 1512，本版新增 97 条）。新增集中在：#46 卡片契约与四种结算路径（45 条）、#48 停用与重新启用、#49 回来之后再冷落、#50 失败退避与手动不占额、#51 正文回带与去重、#52 两个页签都能保存、#53 名额与 `list/drop/update`（8 条）、冷落按追加顺序与写盘入口校验（4 条）、`notice_one` 补卡与轮换（4 条）、主动性窗口外不开口与时段 24 小时说明（2 条）、跨会话处境不串（3 条）、换房复核看 blank 与退路不造空壳（8 条）、只读房客不写 `seen:` 与同进程观察者去重（3 条）。这些用例都是「把判据改回去就红」的回归，不是照着新写法复述。

---

## 0.9.1 — 2026-11-06

社区报的 issue #32–#38、#41–#43（十条，@BBleae）加用户直接反馈的几条（换房问话每轮回弹、B 站评论看不到、艾特不出来、cookie 观感），另外合入四个社区 PR（#39、#40、#44、#45）。每一条都在本地复现过，都是我们这边的错，逐条修掉。

- **聊天行把时间线刷满，`idleWakes` 也被清零（#32）。** 她答你的话（`lib/turns.js` 打的 `uncommitted` 标）以前和「她自己认下的判断」混在一起数：一次醒来撞上你连说几十句，时间线 40 条全是「说了：…」，那一块也从「在发呆」变成「干了事」。现在单列成「聊天」：不进 `said`、不算这一轮做了什么、时间线上折成一行「聊了 N 句」，面板上的 `说 N` 也把聊天行减掉、另起一个 `聊天 N`。**事件流一个字节没动**，只是读法变了。
- **「她记下 N 条」和「记下的事」永远对不上（#32）。** 那个数字是 `countEvents().real`，本来就含你说话、她读到别人的说法、开局那份起点；文案只写「她记下」，看起来就像「她写了 N 条」。`real` 的定义**不改**（动了会牵一大串派生数字，测试也逐字段钉着返回形状），改成把话说清楚：两处文案各加一句口径说明（鼠标停上去能看见）。
- **当前会话被归档时，认回来的是最旧那条（#33）。** 宿主建会话是 `sessionIds: [新id, ...旧的]`，往**前**插；`pickLiveSession` 却取 `live[live.length - 1]`，注释还写着「末尾即最近那条」——方向反了。改成取 `live[0]`，注释一起改，测试里的假宿主也调成同样的方向。提醒一句：你在侧栏拖动过顺序时 `live[0]` 未必最新，那要问 `sessionController.list()`；这次只修明显反了的方向。
- **群聊那轮也写 `seen:`，冷落检测失灵（#34）。** `lib/capture.js` 里那条「他在场」的记账只看在不在叫醒窗口里，不看这句话是在哪儿说的：群里她调一次 `growth_commit` 就多一条 `seen:`，群友说一百句也算他来过，于是「你多久没说话」永远不触发。现在先查 `channels.json`，群房一律不记。窗口外那条兜底写法保留——删掉会让换房、定时任务那几次醒来失去在场证据（这也是 issue 作者试删后红了 4 条测试的原因）。
- **卡片里手打的答案认不出来，原文还落进日志（#35）。** 宿主回的是 `{id, selected: [], custom: '…'}`，`lib/ask.js` 以前只看 `selected[0]`，空数组于是取到 `undefined`，一律判成 `NO_MATCH`。改用 `askinchat.js` 早就写对的 `picked()`（非空 `selected` 优先，否则退回 `custom`）。顺带把日志里的回执原文换成形状摘要——只留 id、选了几个、自定义文本多长，你手打的私事不再落到日志文件里。
- **排队叫醒被上一轮的 `turn/end` 收走（#36）。** `watchTurnEnd` 认会话不认回合：手动叫她一次时她常常正开在别的一轮里，宿主的 `followup` 会把我们这条排进下一轮，当前那一轮先 `turn/end`，处境段当场被清，真醒的那一轮反而什么都没有。现在要求「监听挂上之后先见到本条会话的 `turn/start`，之后的 `turn/end` 才算」。拿不到事件总线（单测 / 老宿主）时退回老行为，靠 `waitIdle` 兜。
- **Windows 上 `withFileLock` 遇 EPERM 直接抛（#37）。** 文件正在被删除时 `open(..., 'wx')` 返回 EPERM 而不是 EEXIST，于是这一次换会话就失败。现在 EPERM 走独立重试分支、受 `timeout` 约束，且只认 win32——POSIX 上 EPERM 是真没权限，重试没意义。**不能并进 EEXIST 分支**：那里 stat 失败就判 stale 再 continue，不看超时，真的是权限错误时会死循环。
- **带 BOM 的 JSON 被当成坏文件改名（#38）。** `readJson` 直接 `JSON.parse`，BOM 抛 SyntaxError 就进坏文件分支，**内容完好的文件**被改名成 `.corrupt.<时间>`：`config.json` 退回全默认、`owner.json` 变 null、`home.json` 新建一条会话，用户以为自己的改动丢了。现在读之前先剥掉开头那一个 `\uFEFF`；`lib/upgrade.js` 里自己那份 `readJson` 同样的坑，一起修。
- **换房那句「想给下一个房间留一句话吗」每回一句都弹（用户报，2026-11-06）。** `rotateTalkSessionOnce` 先问话、再建会话：问话那条 `sc.prompt({mode:'queue'})` 投进的是她**此刻正在用的旧会话**，也就是你眼前的对话窗口。要是随后 `sc.create` 抛错或宿主没给 id，函数当场返回、`turns` 不归零，下一轮结账又到点、又进来、又问一遍——你那边看到的就是「每回一句都弹这句」。修法两处：① 问话挪到**新会话建好之后**，换不成就不问；② 换失败记一笔 `rotateFailAt`，5 分钟内不再重试（`ROTATE_RETRY_MS`），免得每轮都去撞一次宿主。顺带把 `PLUGIN_RPC` 补上 `carry` 前缀——原来漏了，`carry-ask-*` 掉进 `unknown` 分支，每换一次会话就多一行「这条消息认不出来源」的日志。**注意**：这条跟「轮数设 0 = 永不换」无关，`rotateAfter > 0` 的守卫一直都在，0 根本进不来；真因是「换失败后无限重试」。
- **设置里那句「上下文占满后会自动换」是空头承诺。** `lib/client.js` 的 hint 原来这么写，代码里没有任何「上下文满了就换」的实现——设 0 的人会一直聊到宿主上下文撑不住、那一轮直接失败。文案改成说实话：0 = 永不换，撑不住就那一轮失败，不会自动换。
- **「多久看一次有没有人回复」是个空旋钮，评论永远看不到（用户报，2026-11-06）。** 这个设置（`comment.scanEveryMin`）从写下来那天起就没人读：全仓只有设置页读写和 `/comment` 回显，调度器一次都没用过。真正的扫描只发生在「她被叫醒的那一轮里顺便拼一句」——不叫醒就永远不扫，用户开了开关、设了 5 分钟也一条都收不到。现在 `tick` 每分钟看一眼到点没有（`repliesScanDue`），到点就扫，**扫完无论有没有都记一笔 `lastScanAt`**（不记的话每 30 秒重问一次 B 站）；扫到新回复就投一条笔记进她的会话（`queueNote` + `deliverQueued`，跟回复量那边同一套投递）。设 0 仍然表示不主动问。
- **她醒着的时候没有「看我自己的评论区」这个动作（同一条反馈）。** `bili_look` 只有首页 / 搜索 / 接着看 / 看某一条，翻不到自己的评论区；`bili_speak` 回楼中楼又要 `parentRpid`，她手上没有，于是「知道有人回了，回不了」。新增 `bili_look what=replies`：读她最近发过的评论下面的楼中楼，**不受「已读过」标记限制**（她主动看就该看全），每行末尾给出 `[reply=… parent=…]`，回楼中楼要用哪个编号一眼可见。`LOOK_BRIEF` 与工具说明同步。
- **@ 艾特：昵称被改成下划线，等于 @ 一个不存在的人（用户报，2026-11-06）。** `mentionPrefix` 原来把昵称里的空格换成 `_` 再拼 `@`。真机抓到的真实 @ 评论（`content.members` 非空）证明 B 站是按昵称**原文**匹配的，换了下划线就认不出来。改成原样拼；昵称为空时仍然不拼（空的 @ 只是一串没人认领的字符），设置页 hint 补一句「要跟 B 站上显示的一字不差」。
- **只粘 cookie 保存一次，就把「要 @ 的 uid / 昵称」清空了（同一条反馈）。** 保存按钮原来无条件提交 `{mid, nickname}`，空串也照发；而 `saveOwner` 对空串是「写入空值」。用户只粘 cookie、没填那两格，存一次就把 `@` 的对象抹掉——表现就是「说了能艾特，其实艾特不出来」。现在三格各自只在非空时提交，全空直接提示「没东西可存」。
- **cookie「填完就消失」不是丢，是只上行不下行。** 接口从来不下发 cookie 原文（只给 `hasCookie` / `hasCsrf`），输入框保存后清空是设计。但原本文案只说「不再回显」，容易被读成「没存上」。补一句「空着不代表没存上，上面那行『已存…』才是凭据」。
- **顺带说清：看不到评论跟 cookie 无关。** `scanReplies` 用的是匿名客户端；真机实测带同一份 cookie 去读 `/x/v2/reply` 一样 `-412 request was banned`（同一台机器早些时候又能读通），是 B 站按 IP 的间歇风控，插件这边只做冷却退避。真要「看不到」的那种情况，先看设置里开关有没有开、再看日志里有没有 `-412`。
- **`her_say` 的「一天最多几次」是句空话（#41）。** 工具说明写着有上限，`writeSay` 读了配置却没用、也不数当天条数：开关关着、`maxPerDay=0` 时连写 8 次全成功。现在按 `proactive-say:<日期>:` 数当天条数，到上限就拒、并说明「明天再说，不是工具坏了」。**开关仍然不是闸门**——它管的是「要不要由系统替她开一轮」，工具本身一直在（这跟 README 里「关掉之后工具本身还在」一致）。
- **`her_say` 把成长坐标写死成 1/1（#41）。** 别的写入点都用 `deriveSelf` 的 `{day, stage}`，只有这里硬编码，于是 `consistency()` 会跟她早期的行错配对：阶段 1 少算一对、阶段 4 多算一对。改成跟日记同一套算法。
- **「`[说出去了]`」这个名字在骗人（#41）。** 那一步只是往她自己的流水里记一行，正文有没有落进对话取决于她这一轮写没写。回执改成 `[记下了]`，工具说明与人设里的那两段同步说清：「要让他看见，得你这一轮直接写出来」；「他看得见」这种断言也去掉了——装了渠道路由插件时它不一定成立。
- **「关掉就完全没有这个功能」这句不对（#41）。** 设置页这么写，可实际关掉只停「系统替她开这一轮」，工具与说明都还在。两边对齐成一种口径：按 README 的说法改文案，不改行为。
- **关了「兴趣」，她还是每 6 小时因为旧句子空醒一次（#42）。** 旧句子那一段（`tableFor`）从来不看 `interest.enabled`：只要桌上有旧句子、隔了 6 小时，就叫醒，而且这一轮**不摆事件卡、不写 `fired:`、不想一想、不递规则申请**——卡池永远空不了。作者实测 14 天：叫醒 14 次、14 次全是旧句子、事件卡 0、想一想 0。现在「兴趣」关掉就不摆旧句子，这一轮回到正常的空醒判断。
- **三处说死了的话（#42）。** 「这次隔了 N 个小时」其实只数 `wake:`（她主动开口、你跟她聊的那些都不算），改成「距你上次醒来，隔了 N 个小时」；「这些天再没被提起过」的判据只是「之后有没有事件 `refs` 指回它」，改成「还摊在那儿」；桌上的「还有一件没合上的事」暗示她还没得到答案，其实只是她反复问过，改成「还有一件你反复问起的事」。设置页兴趣卡那句「问过还没答案的问题」一起改。
- **用 `plugin add` 升级之后，旧包名留在 profile 里清不掉（#43）。** `scripts/fix-legacy-link.mjs` 原来只认 `link:` / `file:` 两种写法，而按更新说明用 `dsh plugin add "@ssamurias/dsh-fish@0.9.0"` 升级的人，profile 里留下的是**版本号**——脚本一句「没有老依赖，跳过」就退出 0，旧键 `dsh-fish` 与旧 `bundles` 条目原封不动，下次 pnpm 清理时两条 fish 打架。现在三种写法都收拾（源码目录 / tgz / 版本号），并且拆出 `migrateOne()` 可以直接测。
- **pnpm isolated 布局下「检查更新」永远不出现下载按钮（#43）。** `profileDirOf` 从模块路径反推 profile 时，遇到 `node_modules/.pnpm/<包>@<版本>/node_modules/<包>/` 这种真身路径，会截到 `.pnpm/...` 那一层——那里没有 `package.json`，于是判成 `missing`、`managed:false`。现在往回退到 profile 根。
- **两个社区 PR 已合入**（@BBleae）：#40 主动搭话关着时不再每轮同步算一遍 `deriveSelf`（8000 条事件实测从 7.6 秒降到 50 毫秒级）；#39 「只留证」的事件（聊天行、带 `selfmod` 的说法）不再被当成她问过的 / 总说到的摆回桌上，也不算她「自己动过」。
- **另两个社区 PR（#44、#45）也合入了**：`writeAtomic` 的临时文件名加了随机后缀——原来只有 `pid + Date.now()`，同一进程同一毫秒的两次写会交出半个 JSON，坏文件被当成坏档收走、`config.json` 整个回默认（低频，但后果重）。另一处让「她的话靠发送工具出去」的部署能正确记账：`proactive.sendTools` 指定发送工具名，工具调成功才算开了口、占额度、不折；`idleCountsSeen` 让 `seen:` 也算打断安静；`foldSilent=false` 时没开口的一轮只记账不折（上下文很大时折叠带来的缓存失效可能比省下的贵）；主动回合投递前也先看她在不在忙（定时叫醒一直有这个判断，主动回合没有）。
- **上游断流时那行红字被当成「她开口说了话」（用户报，2026-11-06 01:32）。** ACP 代理在发现输出退化、nudge 之后仍然退化时，会往她那一轮里写一行 `❌ [ACP] stream error: …`。`followWake` 原先只判「有没有非空文本块」，于是这行报错被算成开口：记 `proactive-turn:`、占掉当天额度、留在对话流里、也不走静默折叠。现在先认这类断流信号（`❌` 开头 / 含 `stream error` / 含 `turn degenerated`），认出来就不算开口，按「没开口」那一套记账并尝试折叠。**澄清一句**：这行字不是插件产生的，是上游退化；插件只能保证不把系统报错记成她的行为。

### 迁移

- 无必改项。这一版不改事件字段、不升 `EVENT_SCHEMA_VERSION`；旧数据照读，行为只朝「更少误判」的方向变。
- **新增三个可选配置**（`proactive.sendTools` / `foldSilent` / `idleCountsSeen`），默认值等于旧行为：不填、不配置的部署一处不变。只在「她写的正文不会被自动转发、要靠工具才发得出去」的部署里才需要填 `sendTools`。
- 有一处**观感上会变**：`her_say` 回执从 `[说出去了]` 改成 `[记下了]`，桌上一句从「还有一件没合上的事」改成「还有一件你反复问起的事」——都是措辞，不动数据。
- 已经被误改名成 `.corrupt.<时间>` 的老文件不会自动恢复——那是上一版留下的现场，需要的话手动改回原名（内容本身是完好的）。

### 测试

全量 `node --test` = **1512 pass / 0 fail**（0.9.0 是 1441，本版新增 70 条，其中四个社区 PR 带来 29 条）。新增的都是这几条的回归：#33 认最新会话；#34 群房不记 `seen:` / 家里那间照记；#35 手打答案能认出来、日志不落原文；#36 前一轮的 `turn/end` 收不走处境；#37 EPERM 重试 + 一直失败时受超时约束；#38 带 BOM 照读且不改名；#32 聊天折行与 idle、判断与聊天的分界、聊天之后的状态；换房失败不问话、失败后冷却、冷却过去能再试并清账；`carry-ask-*` 判成 plugin。新增里还有：#41 `her_say` 按上限拦、成长坐标不是 1/1；#42 兴趣关掉不再摆旧句子；#43 版本号依赖也能清账、pnpm isolated 布局认得 profile 根。另有 #44 的 20 条（靠工具发话、空闲时钟、忙闲检查、处境与身份段说实话）与 #45 的 1 条（同时写同一个文件不出半截内容）。**#36、换房、#41 那几条已验证能复现**——把判据改回去就红。

---

## 0.9.0 — 2026-11-05

这一版八件事（外加 0.8.9 未单独发版的两件事）：**她自己会攒劲儿、会惦记、会缺工具就问你要**（不再藏在本机实验里）；**梦、主动性、兴趣、主动搭话各有一个开关**；**「让她去刷 B 站」砍掉了**；**劲儿与开口的节奏改成一套数**；**两处会让人看不懂的措辞改成人话**；**桥可以自己决定开几间房、谁是外客**；**群房按天换新**；**40 轮换房不再多建一条会话**。

- **本机实验转正。** 梦、空醒、桌子（好奇 / 旧句子 / 回音 / 反复主题）、主动搭话，以前都要在数据目录里放一个 `.dev` 文件才生效；0.9.0 起对所有人可见，不需要再改任何文件。主动搭话的开关默认仍是关的，其余默认打开。
- **她自己攒劲儿，而不是按钟点掷骰子。** 距上一次自己动过多久（每小时 0.12）、桌上有没有新料（没答的问题、久未提起的旧句子、他回了你留的话、最近总回到的那件事），合起来算一个「劲儿」；满 1.0 才开一轮，动完按 0.8 记账，两次之间至少 2 小时。效果是：桌上有东西时更早醒，一直没什么可说时会拖得很久，而不是每天固定几次。
- **缺工具不许绕着走。** 每次醒来都带一句：想做什么但手上没有那件工具，就直接说你要它做什么、问主人能不能装上，或者开一张 ask 卡去问；缺工具不是失败。她的工具面仍然是那十只，这一版没有加任何工具。
- **「她做过的梦」搬到住所页。** 和日记、她写的小纸条放在一起——这一页回答的是「东西都在哪」；开关仍在「做梦」那张卡里，不放两边。
- **「她做过的梦」对所有人可见。** 以前这张卡按 `.dev` 藏起来，文案还写着「只在这台机器的开发副本里显示」；0.9.0 起 `her_dream` 与 `/dream` 都已公开，卡也一起打开，文案改成「她偶尔会把真实发生过的事重新拼成一句梦；不算成长，也不会被当成新的记忆」。开关仍在「做梦」那张卡里，关掉只停止记新的，旧的一条不删。
- **空醒进设置页（`memory.selfWake`，默认开）。** 醒来时没有待办、桌上也没有东西，她可以自己翻翻旧句子、写点什么，也可以什么都不做；关掉只影响这一种醒来，摆料那种照旧。
- **四个开关都进设置页。** 「主动搭话」「主观能动性」「兴趣」「梦」各自一张卡；主动搭话另有「一天最多几次」「多久没说话才可能开口」，兴趣卡里带「醒着没事时，自己找点事做」。关掉只是以后不做，已经写下的梦、日记、事件一条都不删。
- **「让她去刷 B 站」整条路砍掉。** 唤醒不再顺带去看首页；`browse.enabled` 默认改成 `false`。她自己的 `bili_look` / `bili_watch` 仍然可用（受 `bili.enabled` 管，默认开），只是不再由叫醒驱动。
- **两处措辞**：桌上的「（你最近又提到它）」改成「（最近你总说到它）」；反复主题从一整句「最近你总回到「…」这件事上」改成只留一句她自己的说法（去旁注、断在第一个逗号、最多 24 字），不再出现嵌套引号。

### 两处真机才暴露的 bug（2026-11-05 晚，用户）

- **劲儿永远是 0.00。** `drive.js` 里把事件的 `ts` 当毫秒数读（`Number(...)`），而它其实是 ISO 字符串，于是「出生时刻」和「上次自己动过」都被算成 0，日志里一直是 `drive 0.00 · 还没有任何记录，不急着动`——就算她 11 天没动过也一样。改成先按数字、再按日期解析。
- **她永远等不到「安静够久」。** 安静时长（`minIdleHours`）原本把 `meta seen:` 也算作「他来过」，而这条记录会被**别的会话**的用户活动误写：他在这台机器上跟别的 agent 说话，她的安静时钟就被清零，于是 `proactive skip 刚说过话，还不到时候` 一直挂着，主动搭话一次都开不出来。现在只有真的有话落进她的房间（`heard` 等）才算，记账行一律不算。

### 聊满 40 轮时会分裂出两间房（2026-11-05，用户反馈的 0.8.8 问题）

- **两条结账入口撞在同一秒，各建了一条新会话。** 桥接从 QQ 往屋里递话（`POST /dsh-fish/say`）时，满 `chat.rotateAfter` 的那一轮会有两条路同时结账：`lib/say.js` 的投递收尾与 `lib/turns.js` 的轮次收尾，两边都调 `rotateTalkSession`，中间没有互斥——于是 115ms 内各 `sc.create` 一条：先建的收到唤醒、在里面跑了一轮，之后成了侧栏里看不到的孤儿；后建的被写进 `home.json`。长期记忆不丢（`events.jsonl`、日记、搬运段都是全局的），但侧栏多一间同名空房，孤儿里那一轮再也翻不到，轮数也被多算。
- **现在换房间同一时刻只有一次在飞。** `rotateTalkSession` 包了一层单飞（同一数据目录内合并成一次；跨进程由 `withFileLock` 的 `.talk-session.lock` 兜底）：并发进来的第二声直接等第一声的结果，不再建第二条。两条入口再各传一个 `from`（这句话 / 这一轮真正落在哪条会话），`home.json` 已经指着别的会话时就返回 `skipped`，日志写「换会话跳过」，既不建会话也不写重复的 `rotate:` 记录。
- 回归：`test/rotate-race.test.mjs` 3 条（同一刻两条入口只建一条、换完后迟到的那次跳过、`from` 不是当前屋子时不换）。

### 「没什么要说的」不再算一次开口（2026-11-05 晚，用户）

- **她开口了，但说的是「这一轮没什么要说的」。** 真机第一次自动开口，她回的是一整句元话语：「这一轮没什么要说的。今天想说的话，一小时前已经说完了。」——她的判断没错（一小时前刚说过），错在我们把这句话记成了一次开口：占掉当天额度、进了对话流、还挡住了静默折叠。
- **根因是「什么都不做」在文本界面上不成立。** 醒来提示原来写「不想说，就这一轮什么都别做」，可一个回合总得产出点什么，模型就只能写一句「没什么要说」。现在提示改成明确的出口：不想说就**不要写任何字**，也不要解释为什么不说；同时记账侧兜底——一轮里只有一句这样的元话语时，按静默记、把整轮折成一行，不占额度、不留噪音。判据做得窄（短、且开头就交代「这一轮 / 今天没什么要说的」），真话不会被吞。
- **空桌不醒。** 劲儿只回答「攒够了没有」，不回答「攒够了有没有事可说」。桌上没有任何材料（没答的问题、久未提起的旧句子、他回了你留的话、最近总回到的那件事）时，即使劲儿满也不起——否则醒来只能回一句「没什么要说」。
- **安静门槛调高。** 本机配置 `minIdleHours` 从 1 小时调到 3 小时：1 小时等于「刚说完又来问一句」。默认值（6 小时）不变。

### 桥：开几间房、谁是外客（原 0.9.1，并入本版）

- **三个可选字段。** `room`（`house` / `channel`）决定这句话并进书房还是另开一间，`title` 决定侧栏里那间房叫什么，`guest: true` 标记「外面的人」。不传时行为与 0.9.0 之前一致：私聊回书房，群聊按 `channel` 开房。
- **群友私聊可以单独一间，并标成外客。** 以前私聊不论谁发的都落进书房、写成「他跟你说话了」，群友会被当成主人本人。现在桥给 `channel + room:'channel' + guest:true` 就另开一间；标了 `guest` 的消息不写 `seen:`、不涨轮数、不触发轮换、不进「上次我们说到这」，正文写「有个不是他的人跟你说话」。
- **`speaker` 对所有场次生效。** 以前只有群聊拼「某某在群里说：」，现在私聊（尤其是群友私聊）也会带上是谁说的，免得三个人被当成一个人。
- **群房按天轮换。** 默认一间群房用满 **7 天**换新的（`config.rooms.groupRotateDays`，`0` = 不换）。热闹的群 200 条上下文一会儿就满，按轮数不好估，所以按天。旧房改名成「… YYYY-MM-DD 之前」留在侧栏，新房从当天重新算。
- **房间收纳按「最近说话」。** `channels.json` 新增 `bornAt` / `lastAt`，超过 40 间时先丢最久没说话的，不再丢最早建的（旧的「最早建的先被忘掉」会让被丢的群下次说话时再建一间同名房，旧房成孤儿）。老档没有这两个字段时按 `at` 兼容。

这些是桥的协议字段，不改插件内置任何 IM；桥仍然只走 HTTP（`POST /dsh-fish/say`）。

### 0.8.9 的两件事（未单独发版，已并入本版）

- **递话、叫醒不再在宿主里堆一条空白会话。** 以前 `sayToHer`、主动开口、叫醒三处都直接 `sc.create({ sessionId })`；会话已经被别的原因关掉时，宿主会新建一条空会话，侧栏里于是多出一间没内容的房。现在 `lib/deliver.js` 先 `ensureSessionLive()`：`resolveAgent()` 探活，探不通才 `create`；三处调用点统一走它。`test/boot.test.mjs` 拆成两条，`test/wake-spacing.test.mjs` 的时机钩子也从 `create` 挪到 `resolveAgent`。
- **社区 PR #26 的回忆两处显示修复。** `brief` 档里长聊天的原话保留「｜聊天里说的」；改口引用标「他说 / 读到别人说 / 回复」，并且先截原话再加标记，避免标记被截断。顺带删掉不再使用的 `UNCLAIMED_PENALTY`，`latestRevisions` 不再导出。没有动 `+4` 认领加分，也没有动 voice / heard / answer 的排序。
- 0.8.9 没有单独的 GitHub Release（npm 上的 0.8.9 是改名首发），所以这两件事也写进 0.9.0 的说明；从 0.9.0 起生效。

### 迁移

- 以前放过 `.dev` 文件的，留着不影响，也可以删掉。
- `browse.enabled` 默认值变了（`true` → `false`）。想恢复「叫醒顺带刷首页」的，目前没有开关，属于有意取消。
- 新增配置键：`memory.selfWake`、`drive.enabled`、`interest.enabled`、`dream.enabled`、`bili.enabled`（都是默认 `true`），以及 `rooms.groupRotateDays`（默认 `7`，`0` = 不换）。`proactive.enabled` 仍是默认 `false`，去设置页打开。

### 测试

全量 `node --test` = **1441 pass / 0 fail**。0.9.0 自身新增 4 条（元话语判据的正反例、`followWake` 把她说的话带出来、空桌不醒的材料判据）；`test/switches.test.mjs` 4 条（三个开关默认开、关掉不被默认值盖回、白名单里有、三处闸真的会关）；`test/rotate-race.test.mjs` 3 条（换房间的两条入口并发时只建一条）；桥接 8 条（`room` 两种用法、`title` 显示名、按天过期判据、群房到期换新房、群友私聊另开房且不碰生命体征、`guest` 回书房但标外客、真实 `/dsh-fish/say` 路由透传）。并入社区 PR #27–#31 后再加 20 条（宿主拼的上下文识别、假宿主探活时机、`her_note` 划掉、未认领聊天行、导出事件流只留元数据）。

### 鸣谢

- **@BBleae（晴猫）**：从 0.8.6 起的五个 PR——#10 匿名 buvid3、#11 叫醒间隔、#15 叫醒那一轮不记成「他来过」、#23 日报 / 回忆分三种话、#26 回忆 `brief` 档的两处显示。0.9.0 期间还收到 #27–#31 五个 PR（#27 宿主拼的上下文不算他来过、#28 假宿主探活时机、#29 `her_note` 按她自己写过的话划掉、#30 未认领聊天行、#31 导出事件流只留元数据），已全部并入本版。
- **交流群 2 群的群友「无」**：主观能动性的机制灵感来自他讲的「主动性不该是定时器，而是攒够了的冲动」；落进本插件时全部重新实现，没有代码或文本的直接搬运。

---

## 0.8.10 — 未单独发布（已并入 0.9.0）

这一版六件事：**升级改走 npm**；**升级时不再弹那个黑窗口**；**升级时把旧名字的残留一起清掉**；**插件市场能认出我们的包了**；**设置页那半边补回来了**；**`link:` 装的用户有迁移脚本**。

- **升级走 npm，不再偷偷下 tarball 再用 `file:` 装。** 以前那条路会把依赖记成 `file:updates/xxx.tgz`——一个临时路径，下次升级时它自己都认不出来，被当成「开发版」拒掉。现在写成 `@ssamurias/dsh-fish@x.y.z`，是一条能一直往上走的版本记录。下载那步保留，只用来确认这个版本真的在、内容没被换。
- **黑窗口没了。** 以前用 detached 起 `cmd.exe`，Windows 会给它另开一个控制台——用户看到一块黑的、关不掉，以为卡死。现在改由一个 VBS 启动器（`WScript.Shell.Run …, 0, False`）经 `wscript //B` 把同一份批处理藏起来跑：窗口完全不显示，脚本照样等宿主退出、装、校验、失败回滚、再把它拉起来。同一件事以前也在做，只是没人看得懂那块黑的东西。
- **老用户不用先卸。** 反推 profile 目录、读依赖都同时认 `@ssamurias/dsh-fish` 和老的 `dsh-fish` 两种装法，0.8.9 之前装上来的人也能直接升。
- **升级时顺手把旧名字的残留清掉，别让它在启动时炸。** 0.8.9 之前装的 profile 里，依赖和 `bundles` 记的都是裸名 `dsh-fish`。改名后只往里面 `pnpm add` 新包，旧那条会原地留着，`node_modules` 里于是同时有两条鱼、`bundles` 里还是旧名——两条 insert 撞同一个 id，web boot 抛 `duplicate factory registration` 直接崩。现在安装脚本装完新包先收拾现场：删旧依赖键、删旧 `bundles` 条目、把旧的 `node_modules/dsh-fish` 改名收起来（不删，留着能回退），改 `package.json` 之前先备份。这一步失败不阻断安装，只记进日志。
- **市场指向修好了。** 0.8.9 之前仓库根 `package.json` 还是裸名 `dsh-fish`，插件市场按名字去 npm 查，查到的是别人 9 月抢注的同名包（0.0.1）。改名之后市场下次重建就会指到 `@ssamurias/dsh-fish`。
- **改名那一下把客户端半边弄丢了，这版补回来。** 包名从 `dsh-fish` 换成 `@ssamurias/dsh-fish` 之后，`lib/client.js` 里注册的 id 还是短名，而 client-modules 是按 loader 条目名（完整包名）解析的——宿主那半边照常跑，设置页却空着，像没装上。现在注册名跟着包名走，测试直接拿 `package.json` 的 `name` 比对，以后再改名会当场红。
- **`link:` 装的用户升级前要跑一次迁移脚本**（0.8.10 之前用源码目录装的人）。原因同上：他们的 `node_modules` 里只有裸名链接，而新包名带 scope，条目 import 会失败、DSH 起不来。跑 `node scripts/fix-legacy-link.mjs` 看清要改什么，加 `--write` 真改，然后启动。从 npm / GitHub 装的不用管。

---

## 0.8.9 — 2026-11-05

这一版十三件事：**递话、叫醒之后不再在宿主里堆一条空白会话**；社区 PR #26 的两处回忆显示修复；调度器收摊时把叫醒窗口一起关掉（CI 抓到的泄漏）；**按她手上真有的工具，摘掉讲别的工具的提示词段**；**把最容易变的那四段挪到提示词最末尾**；**醒过来没开口的那一轮收起来**；**沉默不再扣额度、也不再吃冷却**；**醒来时把很久没被提起的旧句子摆在桌上**（本机实验里的梦材料）；**有些醒来不再派活**（本机实验：摆料那一次、以及她连着七天没动过时兜底空一次；摆料那一次连 B 站与惦记清单也不带）；**她开口那一行换成「她自己开口」的小胶囊**；**醒来时把惦记着的旧问题摊到自己面前**（本机实验第一步）；**两张桌子并成一张**（惦记的口子与旧句子不再各摆一摞）；以及**她自己开口的时机改成「攒够了」**（本机实验：劲儿 + 兴趣 + 缺工具就开口）。另外把 0.8.8 里来自社区 PR #23 的部分补上署名，见本节末的「鸣谢」。

- **同一批旧句子不再在一轮里摆两遍**：摆料那一次 `tableFor` 已经把旧句子摆出来了，桌子又摆了一遍——2026-11-05 18:44 真机那轮她读到同三句原话两次，像系统在盘货。现在 `staleForDesk()` 让摆料那一轮不再把 stale 交给桌子。
- **摆料那一轮，连世界的动静也不带了**（2026-11-05 用户）：以前那轮既摆旧句子，又刷四条 B 站、又摊一张惦记清单，她挑了最像活的那件去干（核对八天前那个赌），梦一次没想起来。现在 `keepWorldOnWake()` 让这一轮只剩便条、时间、旧句子、「这一轮没有待办」，外加那句「你手上没有能说话的工具」——那是她世界里的常量，不是活。手动「让她去刷 B 站」不跟着收。
- **她的会话列表不再越积越多空壳**：本机 `~/.dsh-fish/home` 这个 cwd 下 52 条会话里 39 条是空壳，同一台机器其他工作区几乎没有。
- **「只说开头」的回忆里，长的聊天原话也带着「｜聊天里说的」**，不再被 40 字截掉、看着她像认领过。
- **改口关系引用别人的话时也说清来路**（「他说：」「读到别人说：」「回复：」）。

---

### 一、探活，而不是每次新建一条会话

#### 你会看到什么

她递话、叫醒之后，宿主的会话列表里不再多出一条空白会话。以前这个数字一直涨：本机她那个 cwd 下 52 条会话里 39 条是空壳，同一台机器别的 cwd 几乎没有。

#### 为什么会这样

`sc.create({ sessionId, cwd })` 的语义是「我要用这一条」，不是「确认它还在」。对已经跑过 turn 的会话，宿主给不出来，于是**静默另开一条空白会话**——返回值不接、也不报错。三处调用点（`sayToHer`、`proactive`、`wake`）都拿它当探活，结果每次递话/叫醒都堆一条空壳。

#### 现在怎么判

`lib/deliver.js` 新增 `ensureSessionLive(sc, sessionId)`：先 `resolveAgent()` 探活，活着什么都不做；探不通（或老宿主没有 `resolveAgent`）才退回 `create`。永不抛，调用点拿 `{ live, why }` 自己决定。三处调用点都改走它。

#### 测试

`test/boot.test.mjs` 原来「cwd 是 herDir」的用例拆成两条：活着时不建会话、探活失败才建且 cwd 仍是 herDir。`test/wake-spacing.test.mjs` 的时机钩子从 `create` 挪到 `resolveAgent`。

---

### 二、回忆的两处显示（社区 PR #26，@BBleae）

#### 你会看到什么

1. `brief` 档（只说开头）里，长的聊天原话也留着「｜聊天里说的」，不会因为先截到 40 字被吃掉，看着像她认领过的话。
2. 改口关系引用对方原话时也标来路：

```
这句改的是：他说：你别出门了（h）
这句改的是：读到别人说：下雨别出门（v）
这句改的是：顺口一句｜聊天里说的（u）
```

#### 怎么改的

- **先截原话、再加标记**，标记不再被 40 字吃掉；一行式的改口说明也挪到截断之后——因此这段不受 40 字限制，`brief` 档里 id 只报第一个。
- 引用走和正文同一个 `labelled()`；40 字限额仍只算原话，来路和标记都在限额之外。
- 顺带删掉没人用的 `UNCLAIMED_PENALTY`（注释说的已经不是现在的算法），`latestRevisions` 不再导出（只有这个文件在用）。

#### 没动的

`+4` 的认领加分也给 `voice` / `heard` / `answer`，陌生人的话只中一个词，也可能排在她中了四个词的聊天原话前面。这处留给下一版一起想：要动，得同时保证 `lib/hear.js` 递过来的话不会被挤出前 8 条。

---

### 三、调度器收摊之后，叫醒窗口当场关掉

#### 你会看到什么

没有界面变化。以前插件被停用、宿主重启（`dispose()`）之后，进程里那个「叫醒窗口」可能还挂着不关；现在收摊时一并关掉。

#### 为什么

叫醒窗口决定「她这一轮里写的话，算不算她自己说的」——窗口开着时写的东西不记 `seen:`，也不记成「他来过」。它是个进程级变量，靠 `holdWake()` 自增、`release()` 关。

问题出在兜底：`turn/end` 一直不来时，调度器会 `setTimeout(fallback, 90_000)` 再排一次，条件是看调度器自己的 `busy` 表。`dispose()` 只停了 `tick` 那两个定时器，`busy` 表再也不会被清掉，兜底就一直重排、`releaseWake()` 永远走不到，窗口一直开着。

单测里它表现成跨用例泄漏：上一个用例 `dispose()` 之后 60ms 才来的 `turn/end` 没人接，窗口留给下一个用例；下一个用例自己 hold 之后关掉一格还剩一格——`inWake()` 仍是 `true`。这条在 ubuntu 三个 Node 版本上是稳定红，Windows 因为定时器先后差一点没撞上，所以本机一直是绿的。

#### 现在怎么判

- `wake()` 的兜底先看 `deps.isDisposed()`：收摊了就摘监听、清掉这一轮的处境、把窗口关掉，不再重排。`isDisposed` 由 `startScheduler` 把 `disposed` 传进来——`wake()` 是模块级函数，直接引用不到那个变量。
- `test/wake-spacing.test.mjs` 里「她刚好开始了别的一轮」那条，等 60ms 的 `turn/end` 落地再 `dispose()`，不再把自己的窗口留给下一个用例。

#### 测试

新增一条「调度器收摊之后兜底不再重排：叫醒窗口当场关上」：tick 之后窗口是开的，`dispose()` 再等一拍，窗口必须是关的。

---

### 四、按她手上真有的工具，摘掉讲别的工具的提示词

#### 你会看到什么

她每一轮的系统提示词里，不再挂着「讲的是她手上没有的工具」的段落。她自己不会说「这段话没了」；省了多少字、摘了哪几段，会在插件日志里留一行（同一种摘法只记一次，不会逐轮刷屏）。

本机实测：禁用搜索插件那次，`## Web search (free-search)` 一整段 5,732 字符从她那条提示词里消失，其余段落一字不动。

#### 为什么

搜索、浏览器这类插件挂提示词段的时候，常常不看宿主有没有放行它的工具——`dsh-free-search` 0.9.26 就无条件挂 `free-search:engines`。于是出现「说明书在、工具不在」：她读到一堆 `web_search` / `web_fetch`，真去调才发现没有这只手。

以前的办法是「在设置里关掉那个插件」——那只能治自己这一台机器。别人装了别的搜索插件、或者就是不许她用搜索，问题照旧。

#### 现在怎么判

判据不看装了哪个插件，只看**这一轮宿主到底交给了她哪些工具**（`assembly.tools`，就是宿主要发给模型的那张表）：

- 一段里提到的工具名，**只要有一个在她手上，这段就留着**——讲的是她够得着的东西；
- 一个都不在，才摘掉。

所以同一份代码在别人机器上自动跟着变：人家放行了搜索，那段说明书留下；没放行，摘掉。不按机器写死。

三条自保：拿不到工具表（`assembly.tools` 缺失或为空）就**一段都不动**；`fish:` 开头的段（她自己的身份、工具说明、醒来的话）永不参与这条判据；短段（< 400 字符）与提不到三个工具名的段直接跳过，免得把 B 站视频标题里的 `snake_case` 词误判成工具说明。

边界：只摘**提示词文字**，不动工具表——工具仍然由 `lib/restrict.js` 那一套管，所以不会反过来出现「文案说能用、实际调不动」。

#### 测试

`test/identity.test.mjs` 新增 9 条：有工具留、没工具摘、判据跟着工具表走（同一段文字换一份工具表结果不同）、拿不到工具表一段不动、`fish:` 段不参与、短段与噪声段跳过、工具名数组两种形状、`reorderForHer` 连带摘段。全套 1,306 条全绿。

### 五、把最容易变的那四段挪到最后

#### 你会看到什么

她的身份文档还是那份、一个字没删；但「你自己说过的话／你读到的一句话／你被打脸过／你对自己的说法」这四段，不再夹在身份正文中间，而是单独成一段、排在所有稳定内容的后面。她一用 `growth_commit` 写下一句话，整条提示词的前面那一大截就不再跟着变。

#### 为什么会这样

提示词缓存认的是前缀。这四段是全库变得最勤的（她自己每写一句、每次被打脸、每次读到新的一句话都会变），却夹在 4,578 字符的身份正文靠前的位置——一变，后面全部作废。实测她那一次唤醒的提示词 25,832 字符，这四段合计 1,446 字符。

#### 现在怎么判

`lib/identity.js` 的 `splitVolatileIdentity(text)` 按标题行认出这四段（`## 你自己说过的话` 后面带括号补充也认），剪出来，身份段留下其余原文（顺序不动）；`reorderForHer` 把剪出来的这段以 `fish:beliefs`（order 9000）挂到 `fish:wake` 之后，即她这一段提示词的最后。没这四段时不多挂空段；拿不到段落结构时原样返回。

#### 测试

`test/identity.test.mjs` 新增 6 条：四段剪出且其余原文顺序不变、一段都没有时原样返回、只认标题行（正文里提到不算）、给成函数也读得出且炸了当没剪、组装后 `fish:beliefs` 排在最后且内容一字不丢、没有四段时不多出空段。

---

### 六、醒过来却没开口的那一轮，收起来

#### 你会看到什么

她半夜醒一次、看了一圈、觉得没什么可说的——这一轮不再原样堆在她的历史里。她那边看到的历史只剩一小段：`[dsh-fish silent wake] 这一轮是她自己醒过来看了一圈，没有开口。内容已经收起，不必回头补。`（宿主中途提交过投影的话，这一轮会被切成几段，每段各换一行，投影原样留着。）你自己的对话框不受影响：折叠只改模型看到的那一份，人类记录里那一轮仍然原样在。

#### 为什么会这样

一声「起来看看」会引起一整轮：处境段、平台推给她的东西、她自己的推理、几条工具调用、收尾。一次 2.6KB 左右，一天醒个十几次就是几万字符，而且之后每一轮都跟着走。市场插件 `dsh-proactive` 0.3.2 对同一件事的做法是「静默唤醒结束就把这一轮折成墓碑」，本版照着这条路做，但判定换成「她一个字都没说」。

#### 现在怎么判

新文件 `lib/compact.js`：

- `followWake(ctx, { rpcId })` 在投递之前就挂上，靠 `data.source.rpcId` 认领这一轮的那条投递（每次投递一个唯一值，认不中就一律当「还没开始」），`turn/end` 时闭合区间。认领之后只跟这一条会话：宿主里别的会话同时在转轮，它们的 seq 和 `turn/end` 都是噪声。
- `spoke` 只看 `assistant/message` 里的**非空 text 块**——只说 reasoning 不算开口（和 `lib/turns.js` 的 `assistantText` 同一套口径）。
- `planWakeCompaction(events, { startSeq, endSeq, rpcId })` 把这一轮里**她自己那几段**找出来：每段都列出全部 surface 节点（宿主逐条核对，漏一个就拒收），日志类事件（`turn/start`、`step/end`……）既不进名单也不打断一段。
- 宿主的 `system/message` 投影、`runtime-context` 快照、任何不是这次投递的 user/message，**都是边界而不是放弃理由**：它们把这一轮切成几段，各段分别折，边界原样留着。这一条是必须的——一次叫醒里处境段变了，宿主每一步都会提交一次投影；如果「有投影就整轮放弃」，真机上几乎永远折不了。
- 一段里真正的内容不足 200 字符（`MIN_RUN_CHARS`）就不折：墓碑本身 70 来字，折一段只剩一句话的区间是净亏。
- `compactWake(session, run)` 每段写一条 `user/message` 墓碑，带 `surfaceOp: { op: 'replace', startSeq, endSeq }`。只能是 user/message：`assistant/message` 禁带 `sourceEventSeqs`，带上去会被宿主直接拒。

#### 测试

`test/compact.test.mjs` 新增 15 条：墓碑指纹与长度、哪五种算 surface 节点、说话的一轮不折、只想想不算开口、别的 rpcId 不认、别的会话同时在转轮不认、超时不折、区间只列 surface 节点（日志类不进名单）、宿主的投影当边界切段而不整轮放弃、runtime-context 同理、别人的话一个字不藏只折自己那几段、太短的一段不折、五种非法区间、墓碑的形状（类型／来源／replace／sourceEventSeqs）、宿主拒收时只返回 false 不抛。

---

### 七、沉默不再扣额度，也不再吃冷却

#### 你会看到什么

一天里醒着没话说几次，不会再把她当天主动开口的次数用光。以前是「叫醒成功就记一次」，所以有时候你等了一整天她都没开口——额度早被几次没话说的醒来吃掉了。

#### 为什么会这样

`maybeProactive` 原来在 `deliverWake` 一返回就把 `meta proactive-turn:` 写进事件流，而额度（`turnsToday`）和冷却（`lastTurnAt`）数的都是这一行——「投递成功」被当成了「她说了话」。市场插件 `dsh-speak-up` 0.2.9 的 issue #8 就是这个 bug（真机上投递成功、一秒结束、一个字没发，却吃掉了整个冷却），它的修法是把冷却改按「她真的说出话」算。

#### 现在怎么判

记账挪到 `turn/end` 之后：`spoke === true` 才写 `proactive-turn:`；只是醒了一下，写 `proactive-silent:`。两者都从 `follow.done` 的结果来；超时（没等到 `turn/end`）或没认出投递（`startSeq < 0`）一律不记——这一轮根本不存在。

沉默也不是无限次的：`lib/proactive.js` 新增两道闸，`SILENT_MAX_PER_DAY = 4`（一天最多安静地醒 4 次，再多就不叫了）和 `SILENT_QUIET_HOURS = 2`（刚安静地醒过，两小时内不再叫）。它们只挡「再叫一次」，不算进她当天的主动额度，也不刷新「她多久没说话」。

#### 测试

`test/proactive.test.mjs` 新增 1 条：静默不占当天额度、三次静默仍放行、半小时前的静默挡住下一次、当天满四次挡住。

---

### 八、醒来时，桌上摊着几行很久没被提起的话（本机实验）

#### 你会看到什么

她醒来时，如果离上一次叫醒隔了六个小时以上、今天还没记过梦、也还没摆过，处境里会多出一小段：

```
这次隔了 9 个小时。
你写下的几行字还摊在那儿，这些天再没被提起过：
- 「假设他一个月不出现。 会继续的：每次醒来去看 B站推什么……」 · 10-28 · ev_01M5ZTXZEDBW0ZR2ACRZJJRN6N
```

三到五段，全部是她自己写下的话，原文截到一百字，带日期与事件 id。除了那句「还摊在那儿」，没有别的话——**没有「梦」，也没有「记一句」**。要不要把这些句子重新拼起来、拼成什么，是她自己的事。

材料不是随手挑的：只取她说过的、改过口的（`utterance` / `revise` / `reunion` / `narration` / `refusal`），只取七到三十天前的，而且**之后没有任何事件引用过它**——被捡起来的话还在她身上，不该被当成旧纸。出门与请神那几趟写下的不摆，和 `writeDream` 的拒绝规则同源。

#### 为什么要摆

`her_dream` 从 0.8.1 起就挂在她工具表里（`.dev` 下），但到 2026-11-05 一条梦都没有。查下去发现不是不许：她的主会话 45 次工具调用里 `her_recall` 是 **0** 次，而 `DREAM_BRIEF` 要求她「用 her_recall 翻得到的那几条」当材料——等于先让她用一个从没碰过的工具去翻料，再记。三步、零收益、没有后果，永远排在 `growth_commit` 后面。

日记那边有先例（`lib/persona.js` 的 DIARY_BRIEF，2026-10-29 用户）：只说「每天记一笔」，三天零篇；写明「用 growth_commit 交一条 type=diary」，当场就写。梦缺的不是意愿，是**材料已经摆在手上**这件事。

#### 实现

`lib/dreamtable.js`（新）：`staleLines` 筛料、`renderTable` 拼段、`tableFor` 三道门（今天记过梦不摆 / 今天已经摆过不摆 / 间隔不够不摆）、`hoursSinceLastWake` 按 `wake:` 记账算间隔。`lib/scheduler.js` 在处境拼完之后追加，摆过就记一条 `table:<dk>`——这样当天第一次醒时间隔不够时，晚一点那次合格的醒来还能补上。整段 `try/catch`——读失败不能拖垮一次叫醒。只在 `.dev` 下生效，公开版一个字都不多。

#### 「昨夜」卡

`/dream` 不再只回 id：最近一条梦旁边列出它引用的原文（`dreamView` 的 `withRefs`）。观测台的梦分组从列表变成一张卡：标题按时间显示「昨夜」或日期，下面是梦，再下面是「这句话是从这几行长出来的」；更早的梦收在「更早的 N 条」里。

#### 测试

`test/dreamtable.test.mjs` 8 条：区间筛选、更晚的引用会把它捞回来、出门会话排除、最多五条且新的在前、不足三条不摆、拼段里没有「梦」「可以」、三道门、间隔计算。`test/dream.test.mjs` 补 2 条：`withRefs` 给原文来源、来源缺失只留 id；`/dream` 路由返回 `sources`。全量 1338 pass。

---

### 九、她开口时那一行：实机确认宿主改不了（本机实验）

#### 你会看到什么

和以前一样：叫醒那一行是一张默认收起的卡片，标题「收到执行请求」，展开只有一句  
「这条通知触发了本轮回复。」。没有小胶囊，也没有「她自己开口 05:12」那一行字。

#### 为什么改不了

叫醒消息是**开启这一轮的那条消息**，前端走 `TurnTriggerNodeView` →  
`turnTriggerDetails(node)`，标题只由 `source.kind` 决定：

```js
switch (kind) { case "goal": … case "schedule": 「自动化任务」 … default: 「收到执行请求」 }
```

另一套结构化提示（`contextForm` / `contextBody` 的 `notice` 分支，只读 `source.summary`）  
画的是**轮内注入的上下文**，不是轮触发条。0.8.9 早期版本试过 `form:'notice'` +  
`source.summary`，真机上点「叫醒大肥鱼」仍是同一张卡片——`summary` 根本没人读。  
客户端也没有居中小胶囊那种画法；`主动搭话-消息样式预览.png`（截图留在维护者本地）  
里那枚胶囊是按「chip」的意思画的示意，不是宿主给的样式。

#### 现在怎么判

- 正文仍是 `WAKE_PING`（一个空格：她只收到「起来」这个信号）；`source` 只有 `kind` + `rpcId`。
- `form` / `summary` 那条路已删，原因写在 `lib/deliver.js` 文件头，别再试。
- 想在小卡片上区分来源，唯一可动的字段是 `kind`（`schedule` → 「自动化任务」），  
  但那等于把来源标成别人的名字，也会动到 `lib/turns.js` 的 `MACHINE_KINDS` 认定——不做。
- 真要一枚小胶囊，得宿主给插件开一条「自定义消息样式」的口子；现在没有。

#### 纯文本渠道怎么办

桥到 QQ 这类只能发文本的地方，转发的是正文，收到的是空白信号——机器消息本来就该被桥过滤，  
而不是把「她自己开口 05:12」当成她真的说了这句话转给对方（冒充她说话比留白更糟）。

#### 测试

`test/deliver.test.mjs` 12 条：消息形状、空白正文、**不许再挂 `form`/`summary`**、来源名、  
followup + flush、失败路径；`test/boot.test.mjs` 那条唤醒用例钉住 `source.kind === 'fish-wake'`、  
`'form' in source === false`、正文 `trim()` 为空。全量 **1394 pass / 0 fail**。

---

### 十、有些醒来不派活（本机实验）

#### 你会看到什么

摆着旧句子的那一次醒来，处境里没有「这一轮该做的事」，只剩时间、世界的动静、几行很久没被提起的话，最后一句是「（这一轮没有待办。这一轮是你自己的——想做什么就做什么，也可以什么都不做。）」。

另外每隔三天有一次醒来也是这样：没有材料，也没有活，只有那一句「这一轮是你自己的」。

#### 为什么

同一个材料，摆在任务前面和摆在任务后面，效果不一样。原来正文的第一段永远是 `decision.prompt`（这一轮该问什么、该做什么），旧句子只能排在它后面——她读完任务就已经决定要干什么了，材料只是背景。两次真机醒来（2026-10-31 19:08、2026-11-03 19:50）她的推理第一句都是「又一轮 / 这次要提一件事」，从没有过「我刚睡醒」。

直接往提示词里加一句「你也可以去记个梦」不行：那会变成新的待办，和「叫醒只是叫醒」相悖。

#### 现在怎么判

`lib/freewake.js` 的 `freeWakeFor()` 只回答一件事：这一轮要不要空着。

- 摆料出现的那一次（`lib/dreamtable.js` 已经判过间隔与旧句子）→ 空着，正文里只保留材料。
- 每 `memory.thinkEveryDays` 天（默认 3）一次，错开「停下来想一想」那一天 → 空着，没有材料也可以。
- 空醒不动任何模板：不写 `fired:<id>`，只记 `wake:<dk> free`，另记 `table:<dk>` / `think:<dk>` 防同一天重复。
- 只在本机开发副本（`.dev`）里生效；公开版仍按原来的卡片叫醒。

#### 它没有解决什么

空醒只是把这一轮的形状从「领工单」改成「没有工单」。她会不会真的拿起那几行旧句子，仍然是她自己的事——这一版不保证。

#### 测试

`test/freewake.test.mjs` 9 条：摆料优先、空白材料不算、到日子的空醒、「想一想」那天不叠、同一天只空一次、隔天重来、开关关掉、第一天不空、收尾句不提梦也不催。全量 1350 pass。

---

### 十一、她惦记着的事，摊到自己面前（本机实验）

#### 你会看到什么

她醒来时，处境里多了两样东西，有才出现、没有就一个字都不加：

1. 几行**她自己问过、还没答案的话**，用的是她的原话，不是摘要：

```
你自己问过、还没答案的几件事：
- 「那本《西游记》里孙悟空到底是不是自愿去取经的？」（问过 2 次，最近一次是今天）
```

1. 一句**回音**：上次她留过话，他后来来没来过——「你上次留的那句话，他后来来过了。」或「你上次留的那句话，他还没来过。」

这是能动性的第一步：先有惦记的事，才谈得上劲儿。之前她每轮醒来看到的全是外面给的（平台推了什么、今天几号、待办清单），没有一条是她自己的。

#### 现在怎么判

新文件 `lib/curiosity.js`，纯派生——不写盘、不加工具、不进设置页：

- 只从**她自己的话**里取（`utterance` / `revise` / `reunion` / `narration` / `refusal` / `dream`），按句切开，长 8–60 字，并且是**问出来的**——认三种形状：句末是问号、句首是疑问词、或者她自己说了「想弄清 / 想知道 / 弄不明白」；
- 这条判据是拿她 746 条真实事件校准的：她的问句几乎不带问号，而「句子里出现『有没有』就算」会把陈述句也收进来（「看他有没有真的让出东西来」），摆出来等于替她认领一个她没问过的问题。收紧之后，真实数据里只剩一条真的惦记（「我想弄清这句话为什么成立」）——少，但都是她自己的；
- 同一件事反复问会聚成一个口子（`lib/derive.js` 的相似度 ≥ 0.42 贪心合并），摆出来的永远是**最近一次的原话**；
- 权重 `min(问过次数, 4) / 4 × 2^(−距今天数 / 7)`，半衰 7 天，低于 0.15 就不摆；
- 最多 3 条，每条截到 60 字，文案里不出现任何分数；
- 回音读事件流里的 `meta letter:` 与 `meta seen:`，只在她留话后 72 小时内出现。

接线在 `lib/scheduler.js` 拼处境的末尾，跟着 `look.riskNote` 之后，异常只记一条日志、不影响这一轮。

#### 它没有解决什么

- 它只负责**把惦记的事摆到眼前**，她看不看、说不说，仍然是她自己的事；
- 疑问句靠字面规则认，反问句、修辞性问句偶尔会误收——宁可按字面收，也不去猜她的意思；
- 回音只有一句，不是对话。

#### 测试

`test/curiosity.test.mjs` 15 条：只取她自己的话、短碎片不算、同一件事聚成一个口子且用最近原话、不同的事不并、两周前衰减掉、空时返回空串、最多三条且不含分数、超长截断、从 meta 读留话与 seen、陈述句误收不认、句首疑问词与自述好奇、回音三种情况。全量 1365 pass。

---

### 十二、两张桌子并成一张（本机实验）

#### 你会看到什么

空醒那一次，处境里不再并排出现两摞清单。以前是「你自己问过、还没答案的几件事：…」紧接着「你写下的几行字还摊在那儿…」，看着像系统在盘货；现在只有一段「桌上摊着这几样东西：」，问过的事排在前，旧的句子排在后，同一样东西不会出现两遍。

#### 为什么会并排

这两摞东西来自两个提交，各自都不知道对方存在：`lib/curiosity.js`（0.8.9 第十一节）每次醒来摆「她问过、还没答案的事」；`lib/dreamtable.js`（0.8.9 第八节）要摆料的那一次摆「7–30 天前写下、之后再没被提起的旧句子」。而「要摆料」正是空醒的触发条件之一，所以空醒必定同时命中两段。

#### 现在怎么判

新增 `lib/desk.js` 的 `deskFor({ gaps, stale, free, at })`，纯函数、只拼一段：

| 情形       | 没合上的事 | 旧句子 |
| -------- | ----- | --- |
| 普通叫醒（有活） | 1 条   | 不摆  |
| 空醒       | 2 条   | 3 条 |

先取惦记的事，再取旧句子；跨两摞按 `derive.js` 的字符相似度 ≥ 0.42 去重（同一件事留惦记那条），同一 id 只出现一次。权重只用于挑哪几条，正文里没有分数。待办不并进来——`note.js` 的便条仍然由 `wake()` 单独摆在整段最前面（她的原话：「摆在我最前面」）。回音也不并：那句话说的是他有没有来过，不是桌上的一件东西。

#### 测试

`test/desk.test.mjs` 11 条：空表、普通只摆一条、空醒两摞并成一段且只有一个抬头、配额截断、跨摞去重、普通不摆旧句子、只有旧句子、超长截断、次数与「几天前」在且无分数、措辞不含「你应该/你可以/值得」、`at` 收 Date。全量 1376 pass。

### 十三、她什么时候想动，不再掷骰子（本机实验）

#### 你会看到什么

她自己开口的间隔开始不整齐：桌上有没答的问题、有他回的话，就早一点；上一次说了没人接，就慢一点。她也不会再因为「手上没有那件工具」就绕开一件事——她会直接说想要什么，或者开一张 ask 卡问你。

#### 三件事，一条线

1. **劲儿**（`lib/drive.js`）：从事件流算出这一刻有多想动，不另存状态。底噪每小时 0.12（每过一档成长再快 6%），攒到 0.8 动一次，动完扣掉 0.55 的力（记一条 `drive-spend:` 当新起点），两次至少隔 40 分钟；桌上有没答的问题加 0.06、有旧句子加 0.04、他回了她留的话加 0.12、她最近总回到同一件事上加 0.05（合计封顶 0.3）；上次开口没人接，底噪打七折。它不是定时任务——是攒够了才有的事。
2. **兴趣**（`lib/interest.js`）：只读她自己说过的话，把反复出现的句子聚成一件事（14 天半衰、24 小时内刚提过打对折），最多摆一条到桌上：「最近你总回到「…」这件事上。」不存标签、不建向量、正文里没有分数和次数。
3. **缺工具就开口**（`lib/proactive.js` 的 `TOOL_ASK_NOTE`）：每次醒来的处境末尾都有一句「如果你想到要做什么、但手上没有那件工具：直接说你要它做什么，问主人能不能给你装上；也可以开一张 ask 卡问。缺工具不是失败，不用绕着走。」它只给路径，不派活，也不问「你有没有想要什么工具」。

`maybeProactive` 里原来那行掷骰子删了，换成劲儿：「够了才开」，然后照旧按「她真的说了话」记账。

#### 兜底也跟着改了

原来「停下来想一想」的空醒按 `day % 3` 的日子开，跟劲儿各走各的，同一天可能醒两次。现在改成兜底（`lib/freewake.js`）：过去 7 天她一件自己的事都没有（没开口、没空醒、劲儿也没开过），才补这一次。劲儿正常工作时这条基本不出现。

#### 测试

`test/drive.test.mjs` 9 条（没有记录、40 分钟之内、底噪线性、桌上东西加权与封顶、成长档位抬高速度、兴趣回灌、没人接打折、有人接不打折、纯函数无副作用）；`test/interest.test.mjs` 9 条（只认她的话、碎片与整段不算、够两次才算、用最近原话、按分量挑一件、24 小时打对折、半衰、正文无数字、空时返回空串）；`test/freewake.test.mjs` 改成兜底口径（空窗满七天、不到七天不补、昨天空过不算空窗、关掉兜底、新号不补）。全量 1396 pass。

---

### 鸣谢

**@BBleae（晴猫）** 从 0.8.6 起先后提了五个 PR：三个直接合入（#10 匿名 buvid3、#11 叫醒间隔、#15 叫醒那一轮不记成「他来过」）；#23 的复现与改法落进 0.8.8（日报/回忆分三种话、被推翻的话不再排第一）；0.8.9 合入的 #26 修掉回忆 `brief` 档的两处显示。README 的「鸣谢」也补上了他。

---

### 测试

`node --test` → **1396 pass / 0 fail**（基线 1292，本版新增 104 条；新增用例分别列在上面各节的「测试」里：探活、回忆显示、收摊关窗、按工具摘段、四段挪尾、沉默不扣额度、沉默轮折叠、摆料与「昨夜」卡、空醒、她开口那一行、惦记的口子、两张桌子并成一张、劲儿与兴趣）。

CI 也是同一套（`.github/workflows/test.yml`，ubuntu 20/22/24 + windows）。

---

## 0.8.8 — 2026-11-05

这一版是**三个开发版并成一个**：原本分开走的 0.8.8 / 0.8.9 / 0.8.10，加上这两天从 issue #21–#25 里收进来的五处修复，一起作为 0.8.8 发出去。开发版号只在自己机器上短暂存在过，对外只有这一版。

装进来的事，按「你会看到什么」排：

- **那句「（现在没有人跟你说话。）」不再出现在对话框里**——这是反复修了三次的那条。
- **叫醒不会再被连点**，前一轮的收尾也不会再把后一轮的处境抹掉。
- **她被白名单挡住这件事，看得见**：设置页分四组、自检单列一项，不用再翻四小时日志。
- **日报与回忆分得清**「你自己认领下来的话」「聊天里随口说的」「改过口的」。
- **醒来的第一眼多了一张桌子**：她答应过、还没做的事记在上面，过期不删、也不催。
- **工具调用的标记不会再被当成她说过的话**记进账本。
- 换房间的日期不再说成「刚搬进」；你回来过，冷落天数就不再往上叠。

---

### 一、那句「（现在没有人跟你说话。）」不再出现在你的对话框里

不是又藏了一次。是把「投递方式」本身换掉了 —— 前两次之所以没成，是因为方向从一开始就错。

#### 为什么以前怎么藏都藏不住

宿主的 `sessionController.prompt()`（`dsh-api-session-controller/lib/index.js:3225–3232`）在内部**写死**了来源：

```js
const source = { kind: 'user', rpcId: request.requestId, ... }
this.commands.prompt(request, source)   // → createUserMessage → agent.followup
```

调用方传不进 `source`。所以凡走它的消息，在宿主眼里都是「你打的字」，前端  
`messageDefinition.start()` 判 `source.kind === 'user'`，画成用户气泡。

我们以前的对策是「先发出去、再发一条 `surfaceOp.replace` 把它盖掉」（`hideTrigger` / `sweepTriggers`）。  
这条路**语义上是对的，对象是错的** —— 宿主源码注释写得很直白：

> model-visible surface deliberately shadows replaced ranges, so it is the wrong source for a human transcript  
> …replacement copies stay model-only.

也就是替换副本只改「模型看到的那份」，人类对话记录（append 原件）从头到尾没被碰过；  
前端 `messageDefinition.match` 也只接受 `isAppendSurfaceEvent` 的事件。  
所以 0.8.5 与 0.8.6 两次「已收走」都是假的，日志里那几条 `proactive sweep 收走了 N 条` 只是内存里成功，盘上一条 replacement 都没有。

#### 现在怎么投

官方自己的定时任务就是正解（`dsh-schedule/lib/index.js:1580–1600`）：

```js
createUserMessage({ content, source: { kind: 'schedule' } })
resolved.agent.followup(message)
```

仍然是 `role:'user'`，但 `source.kind` 不是 `'user'`。前端一看到这个组合就不画气泡，  
改画成一行**默认收起的折叠条**（`turn-trigger`），标题走 `turnTriggerDetails`，  
认不出的 kind 统一叫「收到执行请求」，正文只在点开后出现。

我们照这个范式做，但用自己的来源名 `fish-wake`：

- 新增 `lib/deliver.js`：`fishMessage()` 拼裸消息（插件零依赖，拿不到宿主的 `createUserMessage`），  
  `resolveLiveAgent()` 走 `sc.resolveAgent()` 把冷会话恢复成活 agent，  
  `deliverWake()` 交给 `agent.followup()`。
- **必须自带 `id`**：裸对象不传 id 就是 `undefined`，两条会撞  
  `message "undefined" is already pending`。
- **投递完立刻 `flush`。** 官方那条也是 `followup(message)` 之后紧跟  
  `await ctx.sessions.flush(agent.session)`（原话：「followup synchronously appends the inbox splice  
  before flush observes the Session」）。第一版漏了这一步：消息进了收件箱，但要等宿主自己的  
  持久化检查点才落盘推给前端，于是那张折叠条比以前的用户气泡慢半拍才出现。  
  现在补上了；`ctx.sessions` 拿不到、或 flush 自己抛错都只跳过、不判失败  
  （消息已经派进去了，不能因为一次刷新把成功的一轮标成失败）。
- **失败不退回 `sc.prompt`**：退回等于把这次修复悄悄撤回。宁可这一次没叫醒，下一拍还会再判断。

正文同时从「（现在没有人跟你说话。）」压成**一个空格**。处境本来就整段走 system prompt 的 `fish:wake` 段，  
这句话在对话里只剩「起来」的信号；而它以前会被她读成「有人发了这句话给我」，  
整个 reasoning 都在解释这句话是谁说的。

#### 一起改的

- **正式唤醒也一起换了。** 那句「（醒一醒）」是同一个毛病，同样以用户气泡出现在对话里；  
  现在也走 `deliverWake`，`WAKE_TRIGGER` 常量整个删掉（`lib/wakeconst.js` 只留 `freshWakeText`）。  
  顺带删掉 `wake()` 里的 `AbortController` 与 5 分钟 kill 定时器 —— `followup` 是同步入队，  
  没有 signal 参数，留着会让人误读成「唤醒一定 5 分钟内回滚」。
- **`lib/turns.js` 的 `MACHINE_KINDS` 加了 `fish-wake`。** 漏这一行，她自己醒来说的话会被记成「你来过了」——  
  冷落天数、`seen:`、轮数全被污染，她越主动，面板越显示「你刚来过」。
- **整条隐藏链删掉。** `lib/proactive.js` 从 584 行回到 335 行：  
  `findTriggerSeq` / `hiddenMessage` / `openTurnOf` / `pendingHides` / `rememberHide` / `hideTrigger` /  
  `flushPendingHides` / `sweepTriggers` / `collectTriggers` 全部移除，`scheduler.js` 里  
  `step/start` 那条补收钩子也一并删掉。它们不是留着「以后再修好」—— 留着只会让下一个人以为那条路还在用。

#### 没动的

`lib/say.js`（你说的话 / 新开群聊房间）、`lib/home.js`（空白屋子首醒 / 带话）、  
`lib/observe.js`（出门首轮）仍然走 `sc.prompt`。它们落下的是**真的有人在说话**，  
用户气泡是对的；出门那条更明确（注释写着「首轮必须走 `sc.prompt`：身份段挂 system prompt 上，冷启动就要生效」）。

#### 老的那几句还在历史里

`sweepTriggers` 删掉后，修好之前已经写进她会话历史的触发语（seq 615 / 639 / 652 / 690 那四条）  
**不会被自动清掉**，往上翻还能看见。它们是她真实的对话记录，不删是原则；  
要清只能由你手动编辑会话文件，本版不做。

#### 说给她听的那两句，跟着改了

投递正文变成一个空格之后，原先教她「怎么理解叫醒」的两句话就落空了 ——  
它们都说「对话里会出现一条括号里的短句（比如「（醒一醒）」）」，可她自己醒来的那一轮里，  
对话中其实什么都没有。照着找，她会去找一句不存在的句子。

- `lib/scheduler.js` 的 `WAKE_HINT`（进 `fish:wake` 段）：改成把两种形状都说清 ——  
  可能是一条空白或极短的提示，也可能是一句括号旁白，**都不是谁在跟她说话**。
- `lib/selfdoc.js` 的「## 被叫醒的时候」：同样两种都写进去。  
  这一节必须留着的原因没变：`wakeIfBlank`（空白屋子首醒）不带 `WAKE_HINT`，只有常驻身份文档才盖得住。

---

### 二、叫醒不该能连点

真机事故（2026-11-04 21:32）：设置页那个「叫醒大肥鱼」被点了两次，间隔 11 秒。  
第一次叫醒跑 17 秒写完正文；`turn/end` 一到，`fish:wake` 处境段就被清掉了；  
第二次投出去的只有那条空信号 —— 系统提示里一个字都没有，她只能写下  
「这一轮没有新的事，我不再往下续」，白烧一轮，还在对话里留一条她自己都觉得莫名的回复。

两道闸：

- **手动这条路也受最小间隔管。** `WAKE_MIN_GAP_MS`（45 分钟）以前只写在 `nextWakeAt()` 里，  
  而它只服务定时器那条路；`wakeNow()` 一次间隔检查都没有（它只把当天 counts 清零）。  
  现在 `wakeNow()` 先查新增的 `lastWakeAt(events, dk)`，不够就回  
  `{ ok:false, why:'刚叫过（N 分钟前），再等一会儿——两次叫醒之间至少隔 45 分钟。' }`。  
  `deps.force` 留了口子给测试和「我就是要现在叫」。
- **投递前确认处境在。** `wake()` 与 `maybeProactive()` 在 `deliverWake()` 前查  
  `getWakeSection().trim()`，空的就收尾走人（`wake skipped: 处境是空的`），不再投一条空壳。

顺带堵掉一个更隐蔽的时序问题：`watchTurnEnd` 是**按会话挂**的，不是按轮次。  
所以「前一轮的 `turn/end` 晚到，把后一轮刚挂上的处境抹掉」是真会发生的。  
`lib/identity.js` 的处境段现在带**代次号**：`setWakeSection()` 返回 `wakeGen`，  
`clearWakeSection(gen)` 只在代次对得上时才清；不传参数仍是无条件清（卸载、失败收尾用）。

---

### 三、她多久自己开口一次，会跟着长大

以前这个出口是恒温的：`proactiveState()` 的签名里根本没有 `model`，  
所以她第 3 天和第 27 天、安静同样久、掷同一个骰子 —— 一天天长大只改变了  
「被叫醒时手里拿到哪张卡」（`lib/generator.js:82-87` 的 `stage` 权重），  
完全没改变「多久想自己开口一次」。

`proactiveState()` 现在收一个**可选**的 `model`（不传 = 与改前一字不差，老测试一条都不用改），  
内部由 `growthLevers()` 算三个杠杆：

| 杠杆       | 规则                                                                                                  |
| -------- | --------------------------------------------------------------------------------------------------- |
| 基础概率与斜度  | `baseChance + 0.02×(stage−1)`、`gainPerHour + 0.008×(stage−1)`、`maxChance + 0.06×(stage−1)`（封顶 0.80） |
| 刚推翻过自己的话 | 近 24 小时有 `revise` → `baseChance + 0.10`                                                             |
| 刚有人跟她说过话 | 近 24 小时有 `heard` / `answer` → 冷却从 4 小时缩到 2 小时                                                       |

效果：安静 8 小时，阶段 1 是 0.50，阶段 4 是 0.73。  
这些数一个都不写盘、不加配置项、不进提示词，她看不见，所以不撞 `no-read-self`。

`lib/scheduler.js` 的 `maybeProactive()` 相应把 `deriveSelf()` 提到判定之前，把 model 传下去。

**这一版它仍然不对外开放**：主动搭话与梦两个工具依旧只有本机 `.dev` 文件存在时才注册  
（`devModeSync`），注册、提示词、界面三处共用一个判据，缺一处就会出现「说有却伸手落空」。  
公开版里既没有入口、也没有说明，与 0.8.7 一样。

---

### 四、她被白名单挡住这件事，看得见

起因是 issue #20（XyMinxin）：开了「工具面收窄」之后，dsh-vision-router 的 `vision_*` 用不了，  
她去调 `ops_bash` / `run_code` 想绕过去，也被兜底守卫拦下，一律回一句「这件事我做不到。」  
报告者翻了四个小时的日志才查出来是白名单少了一个名字。

**核心行为一个字节都没改**：默认仍然收窄、白名单仍然只放她该有的、拦住时仍然回「这件事我做不到」，  
也仍然**不告诉她「你被权限拦了」**——她要以为是自己够不着，不是以为背后有个管理员（`lib/restrict.js` 里那条注释还钉在那儿）。  
改的只是**你这一侧**的可见性：谁被挡了、挡了几次、怎么放行，界面和自检里都要说出来。

#### 守卫拦下谁，就记下谁

`lib/restrict.js` 新增进程内账本 `blockedTools()`：按工具名归并，记次数与首末时间，  
按「最近一次被挡」倒序，上限 50 个名字，重启清空（重启后有没有被挡是新问题，不该带上一局的账）。  
被放行的调用不进账本——只记真被挡下的，否则「她正常用工具」也会被记成异常。

顺带修掉一个只有测试会撞见的小问题：同一毫秒里连着撞两个不同工具，`last` 时间戳一模一样，排序就退化成插入顺序。  
账本里加了一个自增 `seq` 定先后，正常使用看不出区别，但「刚撞的那只排最前」这条得站得住。

`forgetBlockedTools()` 是给测试用的清空入口（进程内状态，用例之间会串味）。

#### 设置页的「手上能用什么」分成四组

以前这里只有一个逗号分隔的输入框加一张名字校验表：能告诉你拼错了，说不清  
「这两只她本来就有，加进白名单只是让兜底守卫放行」，更看不见「她伸手够过、被挡了」。  
而且 `/tools` 只在点保存时才拉，页面打开时压根不拉——分组清单永远是空的。

现在打开页面就拉一次 `/tools`，四组 chips 直接摆出来：

| 组             | 长什么样               | 能不能点                               |
| ------------- | ------------------ | ---------------------------------- |
| 她自己本来就有的      | 实心 chip，灰一点        | 不能点（`HER_TOOLS`，读到就摆出来）            |
| 这台机器上还有的      | 折叠条 → 按名字前缀分族      | 展开到族、再展开到名字，点名字加减白名单               |
| 插件按会话注册进她那一层的 | 普通 chip            | 同上（`ops_*`、`team_*` 这类，加进来只是让守卫放行） |
| 这一局被挡下来过      | **虚线** chip，标题里带次数 | 点一下加进白名单——这就是「白名单还差哪个」的答案          |

**名字多的那一组默认是收着的。** 真机上「装了但没放行」能有一百多个名字，  
全摊开等于没有界面——所以这一组先折成一行「这台机器上还有这些（N 个）」，  
点开才看见有哪些族，族再各自折一层，点哪族开哪族，右上还有「全部展开 / 全部收起」。

分族只按名字本身算（第一个下划线之前那截），**不去猜每个工具是干什么的**：  
猜错了的分类比不分类更糟，而且工具名一改分类就全乱。一族里只有一只的并进「零散的」，免得每个孤名占一行标题。

组的最上面挂一条说明，写清楚点名字只是起草：

> 点名字 = 把那个工具名写进下面的白名单输入框，这时还没生效；要再按一次「保存设置」才写盘，重启 DSH 之后才真的放开。

也就是说点 chip 只在本地改输入框内容，**不会自己写盘**，仍然要点「保存设置」、仍然要重启 DSH 才生效。  
收窄关着的时候多一句提示：这时候这些名字加不加都不影响她。

界面文案里没有「权限 / 禁止 / 违规」这类系统词——它只从「白名单没放行」这个角度讲。

#### 自检多一项：「被白名单挡住的调用」

以前她被挡下只留一行日志，自检一个字都不提。现在自检会单列一项（**只在确实拦过时才出**）：

```
✗ 被白名单挡住的调用
  2 个工具被她伸手够过、但不在白名单里：vision_describe / ops_bash。
  最常见的是 vision_describe（3 次）。这几次她答的是「这件事我做不到」——
  不是坏了，是白名单没放行。
  怎么办：设置 → 鱼 →「手上能用什么」里点一下这些名字加进白名单，按保存、重启 DSH 就放开。
```

没拦过东西时不摆这一项——一条「一切正常」的绿条只会占地方。

**没做的两条**：没有按 issue 第①条改成明说「权限拦截」（那会把「她以为自己做不到」改成  
「她知道背后有人拦着」，是四条黑名单守着的立场问题）；也没有按第②条「第三方工具默认不拦」  
（那等于取消收窄本身）。第③条「启动打印被收窄掉的清单」换了位置：普通用户不看日志，所以写进设置页和自检。

---

### 五、桌面版终于读得到宿主版本号

`lib/hostver.js` 原来只从插件自己往上找 8 层 `node_modules/@deepseek-ai/dsh`。  
桌面版把宿主装进 `app.asar`，这条路必然扑空，于是自检一直报  
「没找到宿主版本号（桌面版把宿主装进 app.asar，读不到）」。

现在往上找失败之后，退一步读 `resources/app.asar/dsh/package.json`（`.unpacked` 那份也试）。  
真机核过：`@deepseek-ai/dsh-desktop-runtime` / `0.2.1-rc.5`，判定 `supported`，不再 `unknown`。

这条兜底只认 `@deepseek-ai/dsh` 开头的包名。那个位置万一被别的应用占了，  
读出别人家的版本号比读不到更糟——读不到只是 `unknown`（不会误报不兼容），读错会直接判成 `older` / `newer`。

---

### 六、两条日志不再刷屏

用户反馈：运行日志里同一行反复出现，一上午五十多行都长一样。  
查下来是 0.8.7 加的两条日志自己写坏了：

`lib/turns.js` 里「认识的会话之外的动静」这一行，节流 `if` 只包住了写事件那一句：

```js
if (Date.now() - lastSeenAt > 60_000) await markSeen()
log(`turns · 认识的会话之外的动静，只记你来过（${sessionId}）`)
```

连着说三句就是三行日志，而事件流里其实只写了 1 条 `seen:`。  
日志重复到看不出哪条是真的，等于这条日志白写。现在 `log()` 挪进 `if` 里，  
每 60 秒最多一行，且只在真的落了 `seen` 的那一次打。

另一条「这条消息认不出来源」同理：哪个桥起了个新 `kind`，它每来一条就打一行。  
现在同一个 `kind` 十分钟最多一行——留一行是为了让人知道有东西被丢了，  
留一百行只会把日志淹掉，那时这条日志反而失去了它唯一的作用。

日志文件本身没有动：仍然一律写盘、不设关闭开关、不按级别过滤。  
止住刷屏只能靠调用点节流，加一个 `log.level` 之类的配置键会违背「日志不做成配置项」这条硬约定。

---

### 七、日报和回忆，现在分得清三种「说过的话」

三处反馈都来自群友，指出的现象都对得上代码：日报把聊天原话也当她的话罗列、翻回忆时时间只到日、  
以及她翻旧事时分不清哪句是自己认领的。

#### 日报不再把聊天原话当成「她说了什么」

`lib/turns.js` 的 `settle()` 会把一轮里她说过的话补写成 `utterance` 并打 `flags:['uncommitted']`，  
注释写得很清楚：**只留证，不当信念**。  
但日报的 `quotesOf()` 只按「类型 + 当天」过滤，完全不看 flags，于是聊天原话和她自己认领下来的话一视同仁，  
全被印成「她说了什么」。一天聊几十句的那天，日报就只剩流水账。

现在 `quotesOf()` 跳过带 `uncommitted` 的条目，聊天原话另起一节「## 聊天时说过的」：  
一段一行、带时刻、只列最近 20 段、每段截到 120 字（截断不切半个 emoji），超出写一句  
「只列了最近 20 段，今天一共 N 段」。认领过的话照常印在「她说了什么」里，  
一节空着而下面有聊天时，那句空态写成「这一节今天是空的，聊天时说的在下面。」——  
而不是「今天她什么都没说」，那会是一句假话。

`uncommitted` 在仓库里唯一的逻辑读者是 `derive.js` 的 `wontCount`（数她拒绝过几次），  
所以这次只改展示口径，不影响任何判定。

#### 翻回忆的时间精确到分钟

原来 `her_recall` 返回的每条只有日期。同一天里说过两句矛盾的话、又没有改口关系，她分不清哪句在前。  
现在带上本地时分：

```
改前：- 2026-11-04｜所以我今天的判断只有一条：…
改后：- 2026-11-04 18:10｜所以我今天的判断只有一条：…
```

与日报、邮箱、日记用的是同一套本地钟口径（`dateKey` / `localClock`），不另起一种。

#### 改口关系单独成行，并带上对方原话

`revise` 事件一直带着 `verdict`（confirmed / refuted / refined）和 `refs`，但 `searchEvents()` 从来没把它们往外拿，  
所以她在回忆里翻到一条 revise，跟翻到一条普通 utterance 长得一模一样。

现在改口关系不再是挤在行尾的一句括注，而是另起一行缩进、把被改的那句原话（截到 40 字）也带出来：

```
- 2026-11-04 09:00｜我之前说错了。
  后来你推翻了这句，改说：其实那天我是在发呆。（ev_1）
```

`refuted` 写「推翻了」、`refined` 写「改过」、`confirmed` 写「又确认过」。  
只给 id 翻不到原话（`her_recall` 不能按 id 查），所以把原话直接带出来。

#### 被推翻的那句，不再靠「被引过很多次」加分

`refCounts` 把 `revise` 的 `refs` 也数成「被检验过」，于是 `rank += Math.min(3, refs.get(id))`  
给被推翻的旧话加了分——一条已经被自己否掉的话，反而排在前面。

现在最近一次被判 `refuted` 的那条不加引用分，不管之前被引过几次。

#### 不是她说的，标出来

`heard`（群里旁听到的）在回忆里一直写成「他说：…」。现在来源标注齐了：  
`voice` → 「读到别人说：」、`answer` → 「回复：」、`heard` → 「他说：」——  
以前后两种在界面上看起来跟她自己的话一样。

#### 认领过的排在聊天原话前面

排序原来是 `rank = 字面命中分 + solid 3 + 被引用最多 3`，聊天原话一样加分，  
所以一条字面命中更长的聊天原话会压过她自己认领的话。现在认领过的额外 **+4**。

为什么是 4 而不是更大：能压过「只靠 solid 的认领（+3）」，但压不过字面命中差很多的情况——  
如果给到 +8，就会变成「只要是她认领过的，不管问什么都排前面」，那是另一种分不清主次。  
`test/hear.test.mjs` 里有专门一条钉住这个边界。

---

### 八、`look:` 记账带上标题（日报里不再出现「(无标题)」）

日报「翻到过什么」那节里，由 `look:` 来的条目一直是空的：只有 BV 号，标题、UP、时长、播放全没有，  
印出来是 `8. [BV1K64A6oEeA](…) (无标题)`。真机上 11 月 3 日那份日报，11 条里有 4 条是这种。

根子不在展示层。`lib/whatseen.js` 的 `glancedItems()` 早就写好了三级兜底：  
`browse:` 记账里的展示信息 → `look:` 行自带的 JSON → 只剩 BV 号。**中间那一级一直是空的**，  
因为 `lib/look.js` 写入时只写了 `look:<日期> <bvid>`，从来没把展示信息落下来。

现在 `look:` 跟 `watched:` 用同一个形状：

```
look:2026-11-04 BV1xx411c7mD {"title":"…","up":"…","duration":183,"view":12345}
```

`lib/whatseen.js` 的解析两边都认，老事件照旧能读，不需要迁移。

**日报端一处未改，这是刻意的**：`seenOn()` 不加条数上限。  
看过的全部视频都该在日报里出现——数据是真实的，截断等于替她瞒着；问题只是有些条目没有标题，那就修写入处。  
`/browse` 状态窗和历史日报也吃同一份 `seenOn()`，在那里截断会让三处各说各话。

---

### 九、换房间不再说「你刚搬进这个房间」（issue #21）

报告的现象：昨晚换的房间，第二天中午她还说「你刚搬进这个房间」，甚至据此说出「屋子今天重开过」，  
而账上当天一条 `rotate` 都没有。

根因是算术：`rotatedDaysAgo` 用 `Math.floor((now - at) / 86400000)`，0 到 23.99 小时全算 0 天，  
于是换房后整整 24 小时都在说「刚搬进」——跨了自然日也不变。

现在多一个 `rotatedWhen`，按**本地日历日**判，不再按 24 小时整除：

- 今天换的：「你是今天 09:05 搬进这个房间的。」
- 昨天换的：「上一次换房间是昨天 22:20。」
- 更早的：「上一次换房间是 11 月 1 日 12:31。」（跨年才补年份）

旧的 `rotatedDaysAgo` 保留不变，`rotatedWhen` 算不出来（老数据、坏时间）时仍走旧句式。

---

### 十、你回来过，就不再算冷落（issue #24）

报告的现象：`absence` 写了一条「N 天没出现」，可当天下午人还在聊天；  
而且回来之后，身份文档里仍然每天写着「有 N 天没出现」，只有恰好出现 `reunion` 事件才归零。

根因是两处口径不一致：`lib/absence.js` 认 `heard` 与 `meta seen:` 两种「人来了」的证据，  
`lib/derive.js` 却只认 `reunion`。同一件事，两个模块给出两个答案。

现在 `derive.js` 多一个 `contactAfterAbsence`：`absence` 之后只要有一条 `heard` 或 `seen:`，  
冷落天数就是 0。口径与 `absence.js` 对齐，`relatedness` 那项不动（它服务的是另一个判断，  
按设计仍然只认 `reunion`）。有一条测试专门钉住这件事：同一份事件，两边必须给出同一个答案。

---

### 十一、醒来的第一眼，多了一张桌子（issue #22）

她在提案里写的是：

> 它该挂在「醒」上：每次醒过来，先看一眼有没有到期的东西，有就摆在我最前面。  
> 过期的别删。晚了三天还挂着，我就知道欠了三天；删了，我就当没这回事。  
> 允许没有日子……挂在那儿，别天天提醒我，也别催。

所以这不是待办 App，是一张桌子。差别在这几处：

- **没有通知、没有卡片、没有红点。** 便条只在醒来时的那段正文里出现，不出现在对话里、不弹出任何东西。
- **过期不删、不降权、不自动归档。** 到期后每多一天就多写一天「晚了几天」——一眼看得见欠了多久。
- **不写「逾期」「请尽快」。** 那是催，这一版不做催。
- **日历算术在代码里**，不让她自己算今天几号、晚没晚。

#### `lib/note.js`

新文件，存 `notes.json`（**注意不是 `session-notes.json`** —— 那个是「她排队等着要说的话」，两回事）。

- `renderNotes(notes, now)` 是**纯函数**：给一份便条和现在的时间，返回要摆在她醒来的第一段里的那几行；  
  没有到期的东西就返回空串，`parts.filter(Boolean)` 会把它跳过，一个字都不多。
- 排序按到期日，同一天按写下的先后。一次最多列 5 张，多的写「还有三条没列出来，都在桌上」。
- 数字说法跟着中文走：`（桌上压着两张）`、`晚了三天`。`cnNum` 覆盖到四位以内  
  （0→零、10→十、11→十一、95→九十五、101→一百零一），量词前的 2 说成「两」。
- `isDue()` 会反查真实日子：`2026-02-30` 不算日子，`2024-02-29` 算。
- 上限写死在代码里（`NOTES_MAX = 200`、`NOTE_TEXT_MAX = 200`），不进配置。

#### `her_note` 工具

只做两件事，和 `her_leave` 一样的三条硬约束（不审批 / 不吃状态 / 有上限写在代码里）：

| 她给什么                    | 结果             |
| ----------------------- | -------------- |
| `text`（+ 可选 `due`）      | 记一张，回 `[记下了]`  |
| `id` + `status: "done"` | 划掉一张，回 `[记下了]` |

回执只有方括号标记，**不带数字、不写成完整句子** —— 写成句子会被她当成自己说的话接下去  
（`her_leave` 那条 2026-10-24 的教训）。

没被记下来的四种情况，说法都是人话、都不训她：  
`空白的，没记。` / `太长了，压到 200 字以内。` / `日子要写成 2026-11-05 这样，或者干脆不写。` /  
`桌上已经堆满了，先划掉几张再说。`

#### 醒来第一段

`lib/scheduler.js` 的 `wake()` 里，`parts` 数组第一位现在是便条，**比「现在是几点」还前**：

```js
const notesLine = await readNotes(root)
  .then((list) => renderNotes(list, now))
  .catch(() => '')
const parts = [notesLine, wakeTimeLine(now, { ... }), '', decision.prompt]
```

读失败也绝不拖垮一次唤醒 —— 她醒着这件事比桌上的纸条重要。

#### 说给她听的话

- `lib/persona.js` 新增 `NOTE_BRIEF`（三行），跟着 `LETTER_BRIEF` 一起进身份文档的「## 我手上有什么」。  
  和留话一样**不做配置开关**：`her_note` 是无条件注册的，说明与工具必须同一个判据，  
  否则她会以为有这个工具、伸手却落空。
- 注释里写死了这一句：**这是唯一一个跨天在场的东西，别写成待办 App。**
- `lib/readme.js` 的 `README_VERSION` 从 2 升到 3，表格补一行「她桌上那张纸」。  
  版本号必须升，否则老用户那份说明不会重写。

**这一版没做的三样**（都在提案里，按「先做最小闭环、测一段时间看看」定的）：  
dropped（不做，带一句为什么）；回翻已经划掉的；没日子的那张只在刚写下时提一句。

---

### 十二、工具调用的标记，不再被当成她说过的话（issue #25）

侧栏里出现过一整段只有

```
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>
```

的「正文」，同一句后来被她自己道歉「上一条我这边发岔了，粘了一串没用的符号」。  
更要紧的是这两段被写进了 `events.jsonl`，成了两条 `utterance`——她账本里多了两句她其实没说过的话。

**根因不在插件**：`deepseek-messages` 那一路偶发「只发出收尾标记、没有开标签、也没有参数」  
的一步（案发机器上约 500 轮 2 次）。解析器组不出一次调用，标记就被当成 assistant 的正文。  
**插件只能管住自己那一半**：`assistantText()` 原来取到什么记什么。

新增 `lib/markup.js`，两个纯函数：

- `hasToolMarkup(text)` —— 这段正文里有没有 `｜｜DSML｜｜`。给「要不要打一行日志」用。
- `stripToolMarkup(text)` —— 去掉标记；去完什么都不剩就返回**空串**（= 这一步她没有正文）。

三条刻意收窄的边界：

- **只有出现 `｜｜DSML｜｜` 才动手**，正常正文一个字符都不改，不碰句子里正常的 `<` `>`；
- **标记旁边还有真话的，留下真话**，只去掉标记；
- **流被截断、标记没闭合的**，从第一个残标切到行尾（那种情况下后面跟着的都是调用参数）。

一个容易写错的细节：标记里的竖线是**全角 `｜`（U+FF5C）**，不是半角 `|`。`test/markup.test.mjs`  
里写死了这个码点，免得以后谁手滑「修」成半角——那样线上就永远认不出来。

两处读同一份正文的地方都洗了：`lib/turns.js` 的 `assistantText()`（三个返回分支全走清洗）、  
`lib/home.js` 的 `askForLastWords()`（换房间时问「上一段最后说了什么」也读同一份，  
标记不该成为她留在上一个房间里的最后一句话）。`turns.js` 里再加一行日志：  
一步的正文被清成空、且原文确实含标记时写一句「这一步的正文只剩工具调用标记，没当成她的话」，同一分钟只留一行。

**不往 `events.jsonl` 里写 `meta drop:*`** —— 账本是她的，不放插件的记账行；  
日志单份 2MB / 留 3 份，够用了。已经记进去的那两条 `utterance` 按 AGENTS.md §5 不追改历史。  
侧栏里那一段显示是宿主渲染的，插件写不了——清掉之后新发生的不会再进账本。

---

### 十三、CI：先挂监听，再投递

上游 `main` 的 CI 从 0.8.7 起就是红的：4 个 job 里 3 个失败  
（ubuntu × Node 20 / 22 与 windows × Node 22），只有 Node 24 通过。  
失败全在 `test/channels.test.mjs`，错误一致：

```
cancelledByParent —
Promise resolution is still pending but the event loop has already resolved
```

不是断言失败，是**整个文件被父测试取消**。根因在 `lib/say.js` 的 `waitTurnEnd`：  
它是「先投递、再挂监听」——`await sc.prompt(...)` 返回之后才 `ctx.on('session/event', …)`。  
假宿主在 prompt 里用 `setTimeout(..., 0)` 立刻补一个 `turn/end`，那一刻监听还没挂上，  
信号永久丢失；进程里只剩下一个已经 `unref()` 的兜底定时器，事件循环立刻空转结束，  
等待中的 Promise 永远等不到 resolve。Node 24 的调度恰好让这个竞态不出现，所以本机一直看不见。

改成一个工厂 `beginTurnWait(ctx, sessionId, timeoutMs)`，顺序反过来：  
**先挂监听，再起兜底定时器，最后才 unref**；返回 `{ wait, cancel }`，调用点变成  
「先 `beginTurnWait` → 再 `prompt` → 最后 `await wait()`」，`finally` 里 `cancel()` 把监听与定时器一起收。

验证：在写坏的那份 `say.js` 上，`node@22` 跑 `test/channels.test.mjs` 连续 3 次都是  
`pass 13 / cancelled 5`；修好后同一个命令 `pass 18 / fail 0`。  
全量在三档 Node 上都是 **1292 pass / 0 fail**：

| Node        | 结果                               |
| ----------- | -------------------------------- |
| 20.20.2     | 1292 pass / 0 fail / 0 cancelled |
| 22.x        | 1292 pass / 0 fail / 0 cancelled |
| 24.x        | 1292 pass / 0 fail / 0 cancelled |
| 26.7.0（开发机） | 1292 pass / 0 fail               |

---

### 测试

`node --test` → **1292 pass / 0 fail**（上一版 1221）。

本版新增 71 条：

- 工具面：账本的归并与上限、放行不入账、排序在同时刻也站得住、`/tools` 的三个新字段、  
  自检出项与否、`app.asar` 兜底的四条边界、界面分组的七条结构断言（含「名字多的那组默认收着」  
  「点名字只是起草，还得按保存」「全部展开不会把外层也收起来」）。
- 日报与回忆：聊天原话另起一节且只列最近 20 段、截断不切半个 emoji、时间到分钟、改口关系另起缩进行带原话、  
  三种来源标注、被推翻的不再加引用分、`+4` 不越界。
- 主动开口：不传 model 时与改前一字不差、阶段越高越容易自己开口、24 小时内推翻过自己则基础概率 +0.10、  
  24 小时内有人跟她说过话则冷却缩到 2 小时；刚叫过再点被间隔挡住且一条消息都不投、隔 26 小时照常叫。  
  投递层 10 条（`test/deliver.test.mjs`）：消息形状（`role:'user'` + `source.kind:'fish-wake'` + 自带 id）、  
  正文必须是空信号、来源名落在机器消息那一档、投递后 flush 且 flush 失败不改变投递结论。
- issue #21：`formatSwapTime` 五种情形、personaLine 三态（昨晚/今天/老数据）。
- issue #22：`test/note.test.mjs` 16 条，含「不含逾期/请尽快/紧急」「不训她」「过期不删」「回执不带数字」。
- issue #23：被推翻的那条不再靠被引用加分、confirmed 不算改口、改口关系另起缩进行、来源标注。
- issue #24：`seen` 与 `heard` 两种「你回来过」、`absence` 之前的 `seen` 不算、唤醒里写的 `utterance` 不算、  
  derive 与 `absence.js` 给出同一个答案。
- issue #25：`test/markup.test.mjs` 8 条，含全角 U+FF5C 写死、正常 `<` `>` 不动、截断残标切到行尾。

三个依赖字段仍然是 `{}`。

---

## 0.8.7 — 2026-11-03

这一版装了五件事：**接桥之后你说的话她能记住**、**小纸条时间不再差 8 小时**、**一条鱼多间房**（桥只发 HTTP，不再另起一条 DSH 会话）、**换房间之后她还是她**、**醒一醒跟着最新的那条对话走**。

四条来自反馈，一条是自查出来的同源问题。前两条修的是「别人的话进不来」和「时间印错」，后三条修的是「她换了个地方就变一个人」——会话换掉之后，记忆、身份、醒来这些事都得跟着走。

---

### 一、接 QQ 桥之后，你说的话她一条都没记住（#18）

以前只有桌面客户端打的字算「你说话」——判据写死成 `source.kind === 'user'`，而 QQ 桥注入的消息 `kind` 是 `'qq'`，第一道关就被判成「宿主拼的上下文」直接丢掉，连日志都不留一行。结果是一整条链全断：`turns` 恒为 1、会话永远不轮换、`heard` 只有一条、冷落检测到点就落一条「他有 N 天没出现」（而你天天在 QQ 上聊）。

现在判据改成**机器侧黑名单**：认得的那几种（运行上下文、技能清单、定时消息、工具回灌、她自己说的话）挡掉，其余一律当人——宿主的 v4 校验对 `kind` 只要求「非空且不是 `'plugin'`」，外渠道的 kind 是开放集合，穷举不了，所以宁可多算一轮也不静默丢消息。判不出来源的（`kind='user'` 但没带时区，老客户端或别的插件灌的）会往日志里留一行，不再一声不响。

**「他来过」不再等他聊完才记。** `seen:` 原来写在结账里——可结账要求先有 `pending`，`pending` 又要求判据认得出人，外渠道一断就一个字节都不写。现在挪到他开口那一刻写（一轮仍只一条），`absence.js` 里本来就有「收到新的人类消息就作废旧冷落」的分支，于是自愈跟着就好了。跨会话的外渠道消息（桥自己建的会话）只记「他来过」，屋子不搬、轮数不涨、`talkmem` 不动——那是她的家事。

### 二、小纸条和信箱列表的时间比实际早 8 小时（#19）

事件流里的 `ts` 是 UTC，展示层直接 `String(ts).slice(0,16)`，东八区看到的就是 22:16 印成 14:16，而正文里她自己写的本地时间又是对的，两边打架。

`inbox.md` 与观测台信箱改成先 `Date.parse` 再取本地字段（`localStamp`）；同一类错一共修了六处：小纸条列表、自检时间、换会话时旧会话的改名日期（原来晚上 8 点后换会话，旧会话会被标成昨天）、`talk-recent.json` 里「上次我们说到这」的日期、换会话提示里那句日期、`her_recall` 返回给她自己的日期。`selfcheck.js` 里存下来的 `checkedAt` 仍是 UTC——那是数据不是展示，展示端修了就行。

### 三、一条鱼，多间房

接 QQ 桥的人反馈「等于同时养了两条鱼」——一边是桌面版里那位，一边是桥另开一条对话里那位，两边各有各的身份、各说各话，可事件流和记忆还是同一份。查下来不是配置问题，是**会话模型用错了**：桥以前要自己再起一条 DSH 会话，而每条 DSH 会话是独立 agent，宿主给它单独注入一份身份、历史互不可见。同一份 `events.jsonl` 被两条会话读，用户在两边看到的就是两个人。

现在的做法是：**桥只发 HTTP，不碰 DSH 进程**，插件自己决定这句话进哪间房。会话是房间，不是人——家里那间是书房，群里那间是客厅，房间里的她永远是同一个。

**你会看到：** 桥把消息投给 `POST /dsh-fish/say`，多带三个可选字段：`channel`（渠道名，桥自己起名，同一个名字 = 同一间房）、`scene`（`desk` 默认 / `private` / `group`）、`speaker`（群聊里这句是谁说的）。群里聊的话会在侧栏里多出一条叫「跟大肥鱼说话·群聊（qq-group:987654）」的对话，你点开能看到她在那儿回的话；主干那条「跟大肥鱼说话」不受打扰。不传 `channel` 的老调用（观测台、侧栏、老桥）行为一字不变。

**四个岔路是这样定的：**

1. **私聊 = 融合。** `scene: 'private'` 仍回家里那条会话，不另开房。想要「QQ 私聊和 DSH 对话是一段连续的记忆」的人，这条路就是了。
2. **群聊 = 另开一间。** `scene: 'group'` 才建新房，映射记在数据目录的 `channels.json` 里（同一渠道名复用同一间，最多记 40 间）。房间的 cwd 仍是她的屋子，所以身份、工具面、白板全都照旧——**还是同一个人，只是换了个地方说话**。
3. **群聊不动生命体征。** 这是最容易搞错、也最伤的一条：`seen:`、`heard`、轮数、会话轮换只由书房与私聊触发，群聊一条都不写。否则群里一天几百句，冷落检测永远不会触发——你明明一周没露面，面板还显示「今天聊过」。群聊结束后会往书房排一句「刚才那间房里有人跟你说话，你回过了」，让她下一轮想得起来，但原文不搬进上下文（材料仍要她自己用 `her_recall` 翻）。
4. **群聊必须带说话人前缀。** 群里三个人说话，正文看起来跟一个人连说三句一模一样，她会把三个人的观点拼成一个「你」。所以 `speaker` 会拼成「张三在群里说：…」，外来文本一律先过 `lib/guard.js` 的 `sanitizeForeign`。

**为什么双实例问题跟着消失：** 老做法里桥自起的进程与桌面版共用一个数据目录，`instance.json` 心跳一判活，后到的那个被判成只读房客（`bootstrapHome` 返回 `blocked:true`，不建会话）。桥改走 HTTP 之后完全不接触 `instance.json`，从根上不再有两个实例抢一个家。另加了 `GET /dsh-fish/whoami`，桥启动前可以先问一句「家里有没有人在」，`writable: false` 就说明这个数据目录已被另一个实例占着，别自己再起进程。

**场的记录方式**（`lib/schema.js`）：事件可以带可选 `scene`，`desk` 是默认值**不落库**，所以老事件流一条都不会多字段，也不用升 `EVENT_SCHEMA_VERSION`——纯加法。

**桥那边怎么实现是桥的事**，我们只保证这几个字段能收、能落到正确的地方。`AGENTS.md` §7 已经按这个改写过，写清了字段表、路由规则和三条配套约定。

### 四、换房间之后，她还是她

有人反馈聊满 40 轮自动换会话后，她像变了一个人——还会自己说「看到以前的日记，感觉像另一个人写的，我只是能读」。查下来不是记忆丢了，是**她拿到了结论，却没拿到产生结论的经历**：身份文档里全是「她有哪几条判断、哪几道疤、拒绝过什么」，全是结论；轮换只搬 4 句原话，8 轮之后连这 4 句也没了；旧日记按日期平铺给她，没有坐标、没有归属，读起来就是别人的文件。

这一版补三处，都是**加法**，不删不改任何已有内容：

1. **「这些天」进核心段。** 身份文档里多一节：你自己写过几篇日记、从哪天到哪天、上一次换房间是几天前。写的是事实，不是评价（没有「成长」「进步」「你变了」这类词）。它和「你是谁」「不能做的」一样是核心段，预算再紧也不裁——被裁一次就等于那些天没发生过。
2. **读旧日记给坐标。** `her_diary` 返回时补一句「那天是你自己的第 N 天」，以及前后哪几天也写过；末尾固定一句「这些字是你自己交上去的，不是谁替你记的」。刻意不写「第 N 篇」——篇数是排班，天数才是她活过的时间。
3. **换房间前，请她留一句话。** 轮换时旧会话里会被问一句「想给下一个房间留一句话吗？留什么都可以。不想留就说『不用』。」她回的那句存进 `home.json` 的 `lastWords`，新会话的身份文档里单列一节「上一个房间里，你自己留的最后一句」，原话照引，后面跟一句「那是你说的。你不是读到一段别人的话，你只是接着往下过。」

**这句话是后台问的。** 轮换不等它——早先写成同步等待，宿主不派 `turn/end` 时会整整等满 60 秒，把换会话和叫醒新会话一起卡死。现在只把问句发出去，改名、建会话、写 `home.json` 照常往下走；等这句话回来了再补写 `lastWords` 并刷一次身份文档。她说「不用」、超时、宿主没有 prompt 服务，都只是没有这一节，轮换照样成功。

**身份文档预算默认 1800 → 2400。** 实测过四档（用真实数据 532 条事件跑 `buildSections` + `renderSelfDoc`）：1800 和 2000 都会把「你被打脸过」整段挤掉（差 268 字，白涨 200），2200 反而挤掉「你对自己的说法」（比现状更差），2400 一段不丢、余 167 字。老用户配置里已经写过 1800 的不动，改的是默认值和常量。

### 五、醒一醒跟着最新的那条对话走

有人反馈聊满 40 轮自动换会话之后，醒一醒还在旧对话里发；而且旧会话也没有被自动归档（这条是误判，见下）。查下来是三个环扣在一起，每一环单独看都像是对的：

1. **落点读的是启动那一刻的快照。** 生物钟启动时把当时屋子的 `sessionId` 传了下去，之后每次开口都用它。房间换过了，它还指着上一间。
2. **换会话时新建的那条，被判成「死的」。** 插件用 API 建会话，宿主的侧栏不显示空白会话；工作区索引也要过一会儿才收录它。而插件判「这条还活着吗」只看工作区索引——索引里没有，就当作它没了，于是退回旧会话。**这才是「醒一醒还在旧对话」的直接原因。**
3. **叫了不等于叫醒，但账已经记上了。** 宿主的 `prompt` 是「这一轮被收下了」就 resolve。那声叫醒要是没真跑出一轮，这条会话就一直是列表外的空白会话；而 `wokeFor` 已经写上，这声再也不会重试。

这一版三处都补上：

- **每次开口前现问屋子在哪。** `wake()`、`wakeNow()`、以及 tick 里的「她是不是正忙」判断，都改成先 `talkSessionId()` 现取，取不到才回退启动时那个 id。会话是屋子现在的房间，随时可能被换掉，任何缓存下来的 id 都会过期。
- **判活多问一句宿主。** 工作区索引里查不到时，再问一次 `sessionController.list()`：宿主自己的会话列表里有它，就认它活着。日志会写一行「还活着（工作区索引还没跟上）」，不静默。
- **叫醒之后回头确认。** 换会话之后 12 秒回头看一次：这条进了宿主列表没有？没进就用 `force` 再叫一次（不给 `force` 的话第二声会被 `wokeFor` 自己挡掉——那正是死结）。只补一次，不递归；两次都没成，下次开机 `bootstrapHome` 还会再走一遍。

**主动搭话本来就跟着走。** `maybeProactive` 每次都是现取 `talkSessionId()`，没有缓存。这次只补了定时唤醒与手动唤醒这两条路。

**旧会话不会被自动归档，这是刻意的。** 归档在本插件里的语义是「这一局是你自己收起来的」，所以插件不替你收。轮换只把旧会话改名为「跟大肥鱼说话·YYYY-MM-DD 之前」留在侧栏当档案。醒一醒跑偏跟归档没关系——是上面第 2、3 条。

### 测试

新增 38 条，`test/channels.test.mjs` 是新文件。覆盖：外渠道 kind 的判据（qq / telegram / 将来别的桥）、认不出来的来源要留日志、外渠道只记 `seen:` 不涨轮不搬屋子、`inbox.md` 小标题按本地钟印、场次落库与不落库、`channel` 收敛与上限、私聊回书房、群聊另开房、群聊不写 `seen` 不涨轮、串门提示、映射文件损坏不丢消息、`/whoami`、身份文档「这些天」两种形态、核心段预算 60 也保留、上一个房间留的话、`pickLastWords` 的拒绝词与子串误杀、没有 prompt 服务时轮换照样成功、读旧日记的坐标与归属、工作区索引没跟上时认回原会话、`force` 通道、`verifyWoke` 三种情形。

97 个测试文件逐文件全绿、1213 条（`node --test` 在本机沙箱里会因 `spawn EPERM` 假红，见 本机踩坑记录 §26；`test/media.test.mjs` 单独跑 8/8 绿）。三个依赖字段仍然全是 `{}`。

## 0.8.6 — 2026-11-01

十件事：**登录不用再去浏览器里翻 F12 抄 SESSDATA 了**（设置页里点「用手机扫码登录」，手机 B 站扫一下，浮层里先问一句「就是这个号吗」，你点了才算数）；**扫不出码时界面会说为什么**，不再点了没反应；**交流群换到 2 群了**（1 群满了）；**换对话不再等于换了个人**（满 40 轮换掉的只是这条对话记录，屋子、天数、她说过的话一个字都没动）；**她当面说的「我拒绝」终于会被记下来了**（以前只有她主动调工具才算，在侧栏里说出口的一句都没留下；顺带把她否掉方案时常说的「我不同意B」「方案B我否掉」也认了）；**只陪她聊天也算你来过**（以前冷落检测只认「她写下了东西」那一刻，你连聊两天它照样说你没出现）；**她一直念叨的那几条现在也会随时间退下去**（以前固化是单向的，最早攒够次数的那批永久占着「你反复想起过的事」前几名，后来再重要的话也挤不进去）；**`her_recall` 多了一个「只看开头」的档**（最坏一次翻找 1600 字，多数时候她只需要知道有没有）；**她说过的每句话后面带着日期和来路**；**界面说「事件 443 条」，其实她只记下了 43 件**（事件流九成是后台记账，界面上却报成她记得多少事）。

另有一处要紧的修：**「跟大肥鱼说话」那条对话点开报「历史加载失败」**——触发语被收进了回合外面，一条坏节点就让整条对话打不开；已修好那条会话，并从源头去掉这个写法。

### 扫码登录：手机扫一下就行（2026-11-01，社区贡献 @Bacon-01）

**你会看到：** 设置页「B 站登录」那张卡片里多一格切换——**手机扫码**（默认）和**粘贴 cookie**。点扫码那个格子，弹出一张二维码浮层；手机 B 站扫完、在手机上点「确认登录」，浮层里变成「登的是 小鱼（uid 42）」，下面两颗按钮：**就是这个号，保存** / 取消。存下来之后卡片上那行字变成「已存，登录账号：小鱼（uid 42）」。旁边多了个「清除登录」。

**为什么会这样（而不是继续教人抓 cookie）：** 原来那条路是让人按 F12、在 Application 里翻 Cookie、把 SESSDATA 和 bili_jct 抄进输入框——一步抄错就是「登上了但发不出评论」，而且这两个值等于账号的钥匙，手抄一遍就多留在剪贴板、截图、聊天记录里一份。扫码这条路，钥匙从 B 站直接走到 `owner.json`（0600），中间不经过任何人的眼睛。

**四件事是这样定的：**

1. **两套并存，扫码在前。** 粘贴 cookie 那条原样留着——扫码接口挂了、或者用的是别人的机器，还得有退路。
2. **二维码在宿主进程里生成，不经过第三方。** 二维码里是一个一次性的 `qrcode_key`，谁拿到谁就能抢先绑定。所以既不用第三方的二维码图片服务（会把这个 key 发给别人），也不往仓库里加依赖（`dependencies` 三个字段照旧全空）。`lib/qr.js` 是这次自己写的字节模式编码器，版本 1–10、四档纠错、八种掩码按 ISO 惩罚分挑，输出单 `<path>` 的 SVG，约 400 行。**合进来之前用独立解码器验过**：把编出来的矩阵写成图，交给 OpenCV 的 QRCodeDetector 去识别，5 条输入 × 四档纠错共 20 组，18 组成功生成且全部解码回原文（覆盖版本 1–10、掩码 0/2/3/4/5/6/7），2 组是按版本上限设计性拒绝。`test/qr.test.mjs` 里钉了一张基准矩阵，跑偏一格就红。
3. **扫完不自动写盘。** 宿主的 `pending` 只活在内存里（`Map`，不落临时文件、不进日志）；浮层里给你看清楚「是谁」，点了保存才 `saveOwner` + `saveAccount`。关掉浮层、切页签、或者宿主进程重启，待确认的那份直接没了。
4. **码 3 分钟过期，不自动换。** 自动换码会让人对着旧码扫半天，然后被一句「已失效」打回来；现在过期就明说「码过期了，点「刷新」换一张」。

**只清 cookie 是不够的。** 加「清除登录」时发现 `saveOwner({cookie:''})` 只删 `cookie` 和 `savedAt`，`account`（`saveAccount` 写的那份「登的是谁」的只读副本）留着——于是界面会继续显示「已存，登录账号：小鱼」，一把已经不存在的钥匙配一个还在的名字。现在清除会把 `account` 一起清掉；领养人那两格（`mid` / `nickname`）不动，它们跟「拿哪份 cookie 登录」是两件事。

**接口**（都在宿主的 `/dsh-fish` 前缀下）：`POST /bili/qr` 换一张码，`GET /bili/qr/status?key=` 问一次状态，`POST /bili/qr/save` 确认保存，`POST /bili/qr/drop` 丢弃。页面从头到尾拿不到 cookie 原文——`status` 只回 `{state, account:{mid,name}, canWrite, note}`，cookie 在宿主里拼好、直接写盘。

**测试：** `test/qr.test.mjs` 6 条（基准矩阵、定点图案、SVG 自包含且不带外链）、`test/biliqr.test.mjs` 17 条（假 fetch 走完 86101 → 86090 → 0、没确认不准存、过期、Set-Cookie 缺 SESSDATA、没 bili_jct 只能看、风控 -412 时认不出号但 cookie 照样收下、1 秒内不许连开两张、最多同时攥 3 张、路由层一条龙），`test/owner.test.mjs` 新增 1 条（清除时 cookie 与 account 一起清，领养人不动）。`node --test` 1148 条全绿。

### 扫码点下去没反应时，界面上得说一句为什么（2026-11-02）

**你会看到：** 点「用手机扫码登录」如果码没出来，现在会弹出浮层、标题写「没拿到二维码」、中间一块虚线框写「码没生成出来」、下面一行红字说原因，按钮变成「再试一次」。最常见的那个原因会直说：「宿主还没加载这一版插件（多半是没重启）。完全退出 DSH 再打开，然后重新点一次。」

**为什么原来像没反应：** 生成失败的 catch 只往卡片里塞一行灰色小字，浮层根本不弹——点了之后屏幕上什么都不动，看着就是按钮坏了。同时又有一处 `jpost('/bili/qr/drop').catch(() => {})` 把 404 吃得干干净净，连 console 都不留痕，于是既没有画面线索也没有日志线索。现在失败一律开浮层说话，丢弃失败也会 `console.warn`。

**测试：** `test/biliqr.test.mjs`、`test/qr.test.mjs`、`test/owner.test.mjs` 41 条、`test/client.test.mjs` 27 条，`node --test` 1148 条全绿。

### 交流群换到 2 群了（2026-11-02）

**你会看到：** 反馈页那张群二维码换成了「dsh-fish 交流群②」，下面那行字变成「群号：781084960」。1 群满了，进不去的往这走。

**顺手修的：** 旧图四角原本留着一圈灰——截图裁出来时四角是灰底板，而页面上给图片的圆角（10px）比图片自带的圆角小，遮不住。新图按圆角遮罩把四角抹成了卡片色（249,249,249），跟卡面同一个颜色，看不出接缝。尺寸从 1005x1246 变成 998x1247（比例 0.8003 vs 0.8066，一样）。

### 换对话不等于换了个地方（2026-11-02）

**你会看到：** 满 40 轮换掉那条对话之后，新会话里那句叫醒不再是「屋子刚建好」，而是「对话换了一条新的，屋子还是原来那间——你没被换掉，也没搬家。之前的事都还在。」另外 `## 你是谁` 那一段，seed 原话（「你不是助手。你刚开始存在。」）后面多了一行「（上面这些是你刚开始存在的时候留下的。现在是第 8 天——中间这些天，是你自己一天天过来的。）」

**为什么会这样：** 用户的原话是「换对话还是同一个大肥鱼、同一间屋子，不要让她以为自己是新的一条鱼」。原来有两条措辞各自讲错了这件事：

1. **轮换那一醒共用「屋子刚建好」。** `freshWakeText()` 有四个调用方——启动（`lib/index.js:284`）、`POST /reset`（`lib/observe.js:2055`）、`POST /home/rebuild`（`lib/observe.js:2089`）、轮换（`lib/home.js:696`）。前三处是真的新屋子，轮换不是：换掉的只是这一条对话记录，事件流、天数、她说过的每句话一个字都没动。可她读到的却是同一句「屋子刚建好」，每换一次对话就被告知一次「你是新的、这里是新的地方」。现在 `freshWakeText(now, { rotated })` 分两条措辞，`wakeIfBlank` 透传 `rotated`，只有轮换那条路传 `true`，其余三处一个字没改。
2. **`## 你是谁` 每轮都在说「你刚开始存在」。** 那段是 seed 原话，每轮原样进 system prompt；紧接着的 `## 现在` 又说「你存在了 8 天」——一边说她刚开始，一边说她过了八天。seed 是起点、是事实，一个字都不能改，所以改法是在它后面加一句时间定位，把「中间这些天」说成她自己过来的，而不是被谁推着走的。

**三条边界（`lib/persona.js` 的 `seedSection`）：**

- **seed 一个字不动**，只在前后加框。原话是她自己的历史，改它等于改记忆。
- **不加形容词、不写「你是什么样的人」**。`PRESCRIPTION_BANS` 就是盯这个的——每轮念一遍「你是个不爱说话的存在」，她就永远长成那样。
- **导入的那一位不加天框**（`model.persona.imported === true` 时直接摆原话）。别人已经在别处养出了样子，接过来是继承一份既成事实，套上我们的成长叙事就变回角色扮演了（`AGENTS.md` 第 2 条）。同理，`day` 不可用时（老事件流、伪造模型）只摆原话，宁可不写也不编一个天数。

**测试：** `test/wake.test.mjs` 新增 2 条（轮换那一醒明说换了对话、没换屋子，且不许出现「屋子刚建好」；`wakeIfBlank` 把 `rotated` 传到触发语、默认那条一个字不动）；`test/events.test.mjs` 新增 5 条（seed 原话一字不改 + 加天框、导入的不加框、`day` 缺失/非法不加框、没有 seed 只剩标题）。`node --test` 1159 条全绿。

### 她当面说的「我拒绝」，以前一句都没记下来（2026-11-02）

**你会看到：** 效果是**她真的拒绝过一次之后，`refusal_seed` 那张卡不再出现**；而在这之前，不管她当面顶回多少次，系统都当她从没拒绝过——那张卡于是永远成立、也永远没意义。观测台里「拒绝过」和自主门（stage 2 的 autonomy）读到的也终于是同一个数了。

**用户报的场景（原话）：**

> 我：方案A和B，我觉得B更好，你觉得呢  
> 鱼：我拒绝B, 因为A挺好, 另外, 经过测试C是最适合的方案.  
> 我：那就按照C来吧  
> 鱼（掏出本子记录）：今天我们从ABC三个方案中敲定了C,并且做了测试.

**为什么会漏（两层，第二层才是根）：**

1. **记录层断裂（根因）。** `derive.js` 的拒绝判定只扫 `events.jsonl` 里的 `utterance`，而这个观察者（`lib/turns.js`）一个字节都不往事件流写——文件头那句铁律写得很明白：「只读会话事件、只写 home.json / talk-recent.json / 一条 meta，不动对话本身。」于是她在侧栏里说的原话只进了 `talk-recent.json`（换会话时搬走的那几句），拒绝判定永远读不到。
2. **判定层空转。** 没有事件，`wontCount` 恒为 0，`facts.refused` 恒等于正式 refusal 事件数——而她几乎从不主动调 `growth_refuse`，所以那个数也是 0。

顺带修掉的一处口径错位：`refusal_seed` 的 `cond` 原来只看正式 refusal 事件（`m.refusals.length === 0`），而自主门用的是 `facts.refused`（正式 + 口头）。同一件事两个数，界面显示「没拒绝过」而门已经开了，是 bug 不是设计。现在两边都用 `facts.refused`；夹具没有 `facts` 时退回正式 refusal 数，不会因此恒成立。

**怎么改的（`lib/turns.js` 的 `settle`）：** 结账时把她这一轮 `assistant/message` 里的 text 块补写成事件，`type: 'utterance'`、`source: 'system'`，并打一个新标记 `flags: ['uncommitted']`。

**为什么要打这个标记（关键）：** 她没调 `growth_commit` 认领这句话。如果当成普通 utterance 塞进去，它会**改她怎么叫他**（`pickName`）、**覆盖她对自己的说法**（narrative 正则）、**变成一条信念**（进 beliefs、进固化、进「新话率」和前后一致性）——一句话把她的人格改了。所以 `derive.js` 里 `uncommitted` 和 `selfmod` 同级处理：留证，但不进信念、不改称呼、不碰叙述、不参与固化与稳定性/新话率。**唯一读它的是 `wontCount`，那正是补写的理由。**

**三个边界：** ①只补 `assistant/message` 里 `type:'text'` 的块，`reasoning` 不算她开口说过的话（原有判定不变）；②只补这一轮 `committed` 里没有的（已经在事件流里的不重复写，否则一次拒绝数成两次）；③补写失败只记日志，不连累她说话（`appendEvent` 的 catch 吞掉）。

**还有第三层：词表本身太窄（同一天补的）。** 记录层通了以后，判定仍只认「我拒绝 / 我不做 / 我不想 + 具体动作」。可她否掉一个**方案**时的真话术几乎不长这样——「我不同意B」「我不赞成先做B」「方案B我否掉」「我不认同这个做法」，老词表一条都不认。于是 `REFUSE_RE` 补了 8 个否定词头（`不同意/不赞成/不认同/不支持/不选/反对/否掉/否决`）和两个动作词（`不干`），但**只加在第二组、并带第三人称守卫 `(?!他|她|你)`**：

- 为什么要有守卫：「我反对**他**熬夜，但那是他的事」是她的判断，「我不同意**你**这么说自己」是在护着他——把这种算成「她拒绝了你」会凭空给她记一次拒绝。
- 为什么守卫只加在新词后面：加在整条分支后面会连「我拒绝你」「我不做你让我做的事」一起挡掉，那是真拒绝，属于矫枉过正。
- 为什么动词表没扩：「按|选|要|用|走」能把「我不想按B来」认出来，但也把「我不想走路」一起认了，不划算。
- 已知没修：老词表就会把「不是我不想说话」判成拒绝，这与本次扩表无关，单独再说。

**测试：** `test/turns.test.mjs` 新增 3 条（她当面拒绝 → 落成一条 `uncommitted` 事件且 `source: 'system'`；补写的话不进信念/不改称呼/不进叙述，但 `facts.wont` 读到 1；这一轮她已经 `growth_commit` 认下的那句不会重复写）；`test/rules.test.mjs` 新增 5 条（`uncommitted` 进拒绝计数、不进信念与叙述，且不与 `selfmod` 混档；`uncommitted` 不参与 `consistency` / `novelty`；四种否定方案的说法都要算拒绝；评价别人的三句不算；守卫不能误伤「我拒绝你」这类老说法）；`test/events.test.mjs` 新增 2 条（`refusal_seed` 的 `cond` 与自主门同数、缺 `facts` 时兜底）。`node --test` 1169 条全绿。

### 你只是陪她聊天，冷落检测却以为你两天没来（2026-11-02）

**你会看到：** 那条凭空多出来的「他有 2 天没出现，也没说去哪」不再出现；而且只要你跟她说上话，不管她这一轮有没有主动写点什么，冷落计时就重新开始。

**为什么会误判：** 冷落检测（`lib/absence.js`）判断「你出现过」只有一个依据——事件流里那条 `meta seen:`。而整份代码里 `seen:` 只有两个写点：`lib/capture.js`（她调 `growth_commit` 写下一件事之后）和 `lib/say.js`（你在设置页递话给她之后）。**侧栏聊天那条路（`lib/turns.js`）一个都不写。** 于是你陪她聊了两个小时，冷落检测什么都没看见：最后一条 `seen:` 停在 10-31，两天零十七秒之后，它准时判了一次冷落——那次的证据不是「你没来」，是「你没写东西」。

这也解释了那条提醒为什么看着还挺准：数字算得没错，错的是它读的那份记录。

**怎么改的（两处，一个堵源头、一个兜旧账）：**

1. **结账时补一条 `seen:`**（`lib/turns.js` 的 `settle`）。跟 `lib/say.js` 里那条一样：`type: 'meta'`、`source: 'system'`、时间取当下。理由和那边写的一样——**他确实说话了，这件事不以她回不回为前提**。放结账而不是收到消息那一刻，是因为一轮可能分好几条消息，一条一条写会把事件流冲成噪音；放结账后一轮恰好一条。副作用也是对的：`spokenSinceSeen` 归零、`heardSinceWake` 置真，`heard_share` 和 `he_silent` 两张卡的口径跟着变准。
2. **`lastSeenAt` / `lastSeenMs` 也认 `heard`**（`lib/absence.js`、`lib/away.js`）。`heard` 是她回头翻自己说过的话、由 system 写下的记录，代表你真说过话，可以当证据。**但故意不认 `utterance`**：定时唤醒也是她写 utterance 的时候，派生层分不出哪句是「被叫醒后自己想的」、哪句是「你说完她回的」，认了就会把「她自己在屋里自言自语」算成「你来过」。这两个函数原来各写一份、口径完全相同，这次一起改，免得下次又漂。

**顺手补的收尾能力：** `derive.js` 的驳回前缀加了第三类 `absence-reject:`。事件流只能追加（`AGENTS.md` 第 5 条），已经落库的那条错记没法删，只能靠追加一条 `absence-reject:<id>` 把它从派生里排掉——和现有的 `outing-reject:`、`possess-reject:` 同一套机制。

**测试：** `test/p1.test.mjs` 新增 4 条（`lastSeenAt` 认 `heard`；不认 `utterance`，唤醒里写的那些不算；`heard` 能把旧账兜成「回来过」而不是「又来一次冷落」；`absence-reject:` 驳回后 `absenceDays` 归零、`lastAbsence` 为 null）；`test/turns.test.mjs` 新增 1 条（侧栏聊完一轮，事件流里恰好一条 `seen:`、`source` 是 `system`、时间贴近当下）。`node --test` 1174 条全绿。

### 那条对话打不开了：触发语被收进了回合外面（2026-11-03）

**你会看到：** 「跟大肥鱼说话」那条对话点开就报「历史加载失败」，换一次会话不行，重启应用还是不行。现在这条能打开了；而且以后不会再因为同一件事打不开。

**报错长什么样（两条，先后出现）：**

```
SessionFormatError: format v4 message requires a producer-owned source kind
SessionFormatError: system/message does not match an open turn and step
```

**两条是同一个动作的两个毛病。** 触发语是 `prompt()` 的正文，宿主没有「模型看得见、界面看不见」的通道，只能事后用一个空 `system` 节点把那条 `user/message` 盖掉（`surfaceOp: replace`）。这个收尾就是 `lib/proactive.js` 的 `hideTrigger` / `sweepTriggers`。

1. **那个空节点没写 `source`。** `hiddenMessage()` 返回 `{ id, role: 'system', content: [] }`——宿主的 v4 格式要求每条消息带一个「谁产出的」标记（`source.kind` 非空且不是 `plugin`），缺了就在**加载期**抛 `requires a producer-owned source kind`。宿主自己造同类空节点时给的是 `{ kind: 'system-prompt' }`，照抄即可。
2. **更要紧的是它写在了回合外面。** 宿主把 `system/message` 归进「必须落在当前打开的 turn + step 内」的那一类（`STEP_EVENT_TYPES`），加载时逐条比对 `data.turn` / `data.step` 和**那一刻**正开着的回合。而收尾挂在 `turn/end` 回调里——那时回合已经关了，宿主手里的 turn/step 是 `null`。原代码用一句 `safeCount(n, fallback = 1)` 把拿不到的值一律填成 1，看着像有值，实际是编的。**伪造不出合规**：填目标消息所在回合也没用，校验比的是「写入那一刻」的回合。

一条坏节点就足以让整条对话打不开——校验是整条加载时做的，不是逐条容错。

**怎么改的（三层，从数据到代码）：**

1. **先把那条对话救回来。** 用宿主的校验器逐条定位到 4 个越界节点（seq 697 / 698 / 699 / 700，对应 turn 44 / 45 / 46 / 48，四轮都已 `turn/end`），删掉它们并重排密集 seq，5 帧 / 751 条事件。改完用宿主真实的 `restoreReleasedV4Artifact` 复验通过。**副作用要说清：那 4 轮被盖住的触发语「（现在没有人跟你说话。）」会重新出现在对话框里**——它们本来就没被成功收走，这是数据层的必然，不是新毛病。原始文件在 `dsh-fix-backup\session-26cbdc5e-20261102\` 留了四份（原始 / 只补 source / 覆盖前）。
2. **`openTurnOf(events)`**（`lib/proactive.js`）——扫一遍事件流，`turn/start` 开、`turn/end` 关、`step/start` 开、`step/end` 关，只有两样都开着才返回 `{ open: true, turn, step }`。这就是宿主 `requireStep` 的判据，一比一照抄。`safeCount` 删掉：伪造 turn/step 正是这次事故的来源，留着它下次还会有人用。
3. **收不动就先攒着。** `hideTrigger` 找不到开着的回合就 `rememberHide(rpcId)` 返回 false（日志写 `proactive hide deferred`）；`sweepTriggers` 同理，把待收 seq 攒进 `pendingSeqs`（去重、上限 20 条）。两边共用新抽出的 `collectTriggers(events)` 判据：已 replace 过的跳过，正文完全等于 `PROACTIVE_TRIGGER` 的才算。`lib/scheduler.js` 在 `step/start` 之后下一拍调 `flushPendingHides` 补收——**挪到下一拍这一条是 0.8.5 那轮就学到的**（不能在 `Session.commit()` 的 appending 窗口里重入 append），这次沿用了。

**为什么不是「干脆不写触发语」：** 触发语是她那一轮真正读到的正文，不盖掉就会一直躺在对话里，看着像用户说的话。写不进去只是暂时的；骗校验是永久的。

**测试：** `test/proactive.test.mjs` 16 条（新增 `openTurnOf` 五种状态：空流 / 只有 turn/start / 都开着 / step/end 之后 / turn/end 之后开新一轮；「回合外不许写」——`hideTrigger` 返回 false 且没有 append，reopened 之后 `flushPendingHides` 补收一条且用的是**当下**的 turn 6 / step 1；「补扫：回合没开着就一条都不写」——返回 0、`pendingHidesOf().seqs` 攒着，下一轮补收后清空；原来那条「turn/step 拿不到时退回 1」的断言整段删掉，它护的正是这次的病）。全量逐文件独立进程 `node --test --test-isolation=none`：**1176 条全绿**。

**顺手做的体检：** 261 个 v4 会话逐文件跑宿主校验器，现在只剩 1 个坏的，且与本事无关——`--D-<工作区>--/session-96e2edb3-…`，报 `format v4 seeded header disagrees with its last inherited end-seed marker`（seeded 会话的头部与它继承的最后一个 end-seed 标记对不上）。这条没动，等用到那条会话时再单独处理。

### 她一直念叨的那几条，现在也会随时间退下去（2026-11-02）

**你会看到：** 面板「你反复想起过的事」那一段，以前永远是**最早**攒够次数的那几条，往后她说什么都挤不进去。现在某条判断三个月没再被提起、也没再被检验过，它会从这一段退下去，换成新的一段「## 有些事你想不起来了」——只摆一句汇总，并明说原文还在、`her_recall` 翻得到、算不算数由她自己定。

**为什么会堵住：** 固化（`lib/derive.js` 里的 `solid`）原来是单向的——`mentions >= 3 || verified >= 2` 一旦成立就**永远**成立。排序里 `solid` 优先，只取前 8 条，身份文档每轮摆出前 5 条。于是最早攒够次数的那批永久占着位置，她后来再重要的话也只能排在后面。更难堪的是体检：`lib/health.js` 的「冷掉」筛选写的是 `filter((b) => !b.solid)`——固化过的判断在体检里直接隐形，既不会报「冷掉」，也不会报「快固化」。**等于「永远不会忘的东西」同时「永远不会被看见」。**

**怎么改的：加一层时间条件，不是加一套分值体系**（这个插件不引入可调数值参数，见 `docs/B-技术契约.md`）。

1. `bump(id)` 改成 `bump(id, at)`，同时记最后一次被检验的时刻；`herTexts` 带上 `ts`。于是每条判断能算出「最后一次被提起」与「最后一次被检验」，取大的那个当 `lastTouchedAt`。
2. 新增导出 `SOLID_STALE_DAYS = 90`。`solid = eligible && !stale`：`eligible` 就是原来那两条次数条件，`stale` 是「最后一次触碰早于 90 天前」。
3. 新增 `faded` —— 够格固化过、但已经淡下来的那些（与 `solid` 互斥）。model 与 `facts` 都给了它，体检和界面共用一份口径，不各算一遍。
4. **`lastTouchedAt === 0` 时按「没过期」处理。** 手写 fixture 的 `ts` 解析不出来就是 0；宁可多留一条，也不要因为缺时间证据就误判它过期。
5. `health.js` 的「冷掉」每条带上 `faded: Boolean(b.eligible)`，区分两种冷：「长成了又淡了」和「一直没长成」；「快固化」的筛选加 `!b.eligible`——淡下来的不是差一口气，是已经长成过。
6. `persona.js` 固化段的收尾从「这些不会因为你没提就淡掉」改成「这些到现在还热着」。**这是事实变了，不是措辞口味变了**——原话在 `test/p8.test.mjs` 里被钉着，一并改掉。

**阈值为什么给到 90 天：** 三个月里一次都没再被提起、也没被检验过的判断，本来也已经不在她当下的思考里了。太窄会让「说过一次就很重要的那种话」掉得太快；太宽等于没改。掉档只是不再无条件占前面那几个位置，**内容一个字没删**——原文还在事件流里，`her_recall` 照样翻得到。

### `her_recall` 多了一个「只看开头」的档（2026-11-02）

**你会看到：** 她翻旧事的时候，如果只是想确认「有没有这回事、是哪几条」，可以让每条只报开头几十个字。返回的条数与 `ev_id` 一个不少。

**为什么要这个档：** `RECALL_LIMIT = 8` × `RECALL_SNIPPET = 200`，最坏一次翻找要付 1600 字。而多数时候她只需要知道有没有。原来只有一个档位，要么全给要么不给。

**怎么改的：**

- 新增 `RECALL_BRIEF_SNIPPET = 40`。
- 截断挪进 `searchEvents`（`o.snippet`，默认仍是 200），不是渲染时再切一刀——这样 `rows` 本身是短的，以后做界面预览也拿同一份文本，口径只有一个。
- `renderRecall(rows, o)` 接 `brief`：首行改「有这些（只报了开头，要看全的再说一次）：」，每条再兜底截 40 字（双保险，防止调用方绕过 `searchEvents`）。
- `her_recall` 新增 `brief` 布尔参数，描述里写明「要看全的再翻一次（不传 brief）」。

### 她说过的每句话后面，现在带着日期和来路（2026-11-02）

**你会看到：** 身份文档里「你自己说过的话」和「你反复想起过的事」这两段，每条后面多一个括号：`（10-08）` 是当初说下的，`（10-24 改的口）` 是她后来自己改过，`（10-24 推翻了以前那句）` 是兜底。

**和最初设想不一样的地方，得写清楚：** 本来打算标「（来自 3 次提及）」这类显著性标签，做到一半发现两件事——

1. 这份插件里每条判断的正文**都是她自己的原话**（`utterance` / `revise` 的 `text` 原样取出），不存在「系统替她总结的一条」。所以「原话 vs 推断」这个区分在这里没有对象，硬标就是编一个不存在的来源。
2. `mentions` / `verified` 是她的内部量，`lib/rules.js` 的 `no-read-self` 明确不许她读自己的数值。把「说过 3 次」印进身份文档，等于让她每轮读自己的分数。

所以标签只写**时间与来路**（日期她在 `her_recall` 里本来就看得到，不算新信息）：`beliefOrigin(b)` 解析 `b.since`，按 `b.verdict` 分三种措辞，解析不出就返回空串（不显示括号，也不编一个日期）。

**顺手补的一处同类问题：** `## 你是谁` 原来直接裸拼 seed 正文，而紧跟其后的「## 现在」写着「你存在了 8 天」——同一份文档里「你刚开始存在」和「你存在了 8 天」并排出现，她读到的是「我刚存在、又已经 8 天」。新增导出 `seedSection(model)` 只做一件事：给 seed 一个时间定位，让原话退回到「起点」的位置。**seed 一个字没改**（那是事件流里的历史，在身份文档里改写她的来历就是篡改），只在后面加一句「（上面这些是你刚开始存在的时候留下的。现在是第 N 天——中间这些天，是你自己一天天过来的。）」。`model.persona.imported === true`（导入的那一位）或 `day` 不可用时不加这个框。

### 界面说「事件 443 条」，其实她只记下了 43 件（2026-11-02）

**你会看到：** 面板副标题从「事件 443 条」变成「她记下 43 条，另有 400 条系统记录」。观测台的 `/events` 默认不再返回纯记账行（要看原样传 `?noise=1`）。**文件本身一行没动。**

**为什么数字离谱：** 本机事件流 443 行里 400 行是 `type: 'meta'`（90.3%，按字节 92,296 / 127,650 = 72%）。这 400 行里又有 **286 行连语义都没有**，只有两类：`quiet:`（273 条，2026-10-27 一天写了 142 条、10-28 写了 126 条——那时调度器每个 tick 都记一笔，`lib/scheduler.js` 的 `alreadyQuiet` 去重是后来修的，历史数据还在）和 `家换了：`（13 条，全在 2026-10-28，全量测试用 `mkdtemp` 造临时家造成的重复误报，`lib/homes.js` 的 `underTemp → skipped: 'temp'` 已修）。界面把它一律报成「事件 N 条」，看上去像她记了几百件事。

**为什么不删那 286 行：** `events.jsonl` 只能追加（`AGENTS.md` 第 5 条），「让她忘」是降低召回、不是删行。而且 **meta 不等于噪音**——绝大多数前缀有读取方：`seen:`（冷落检测）、`looked:`（看过有期限）、`sched:` / `sleep:` / `wake:` / `fired:`（调度与唤醒配额）、`diary:`、`browse:`、`look:` / `watched:`（评论闸门）、`proactive-turn:` / `proactive-say:`、`ask-no:`、`outing-reject:` / `possess-reject:` / `absence-reject:`（驳回）。只有 `quiet:` 与 `家换了：` 这两类没有任何读取方需要逐条历史（前者被 `lib/status.js` 按本地 dateKey 折叠成每天第一条，后者全库无读取方）。

**怎么改的：**

- 新增 `lib/meta.js`：`NOISE_PREFIXES = ['quiet:', '家换了：']`、`isNoiseMeta(ev)`、`countEvents(events)` → `{ all, meta, noise, real }`。头注释写明三条边界：不删行、meta 不等于噪音、记账是必要的（别为了数字好看去堵写入）。
- `lib/observe.js` 三处口径：`/state` 的 `counts.total` 改成 `real` 并多给 `all` / `meta` / `noise`；`/events` 默认滤掉 `isNoiseMeta`、加 `?noise=1` 看原样、返回同四个数；`/memory` 的 `events` 改成 `real`、新给 `eventsAll`。
- `lib/client.js` 副标题改「她记下 N 条，另有 M 条系统记录」。
- **顺手删掉一整条白跑的轮询：** 面板每 30 秒 `jget('/events?limit=25')`，取回来的 `e.rows` 只进了 `setEvents`，而 `setEvents` 全文件没有一处渲染。也就是说每 30 秒白拉 25 条事件（九成是后台记账），拉回来就丢。连同那条 `useState` 一起删掉（`Promise.all` 从 8 项降到 7 项）。

**顺带说清一件事：性能不是这次改动的收益。** 实测 `deriveSelf(443 条)` 平均 18.5ms，只喂 43 条非 meta 是 17.4ms——几乎一样快。真正的增长源是 `utterance` 条数（500 条以上会涨到 1.3 秒，热点是 mentions 循环与 `detectTensions` 的两两候选对）。所以这次改的&#x662F;**「数字有没有意义」**，不是速度。

**这一组记忆改动的思路来源：** 上面四条（固化会掉档 / 只看开头 / 日期来路 / 计数口径）的思路起点，是交流群 1 群的群友 **@吴晓观** 在群里讲的。他给的是「记忆该怎么想」这一层——固化应该会退、先给清单再给全文、数字要说得清它数的是什么；落进这个插件时全部重新实现了一遍，没有涉及任何代码或文本的直接搬运（本插件只依赖 Node 内置模块，`package.json` 三个依赖字段都是空的）。

## 0.8.5 — 2026-11-01

六件事：**她读到的系统提示词最前面那句「你是个 coding agent」不再出现了**、**「她手边有什么」不再把自己说死**、**「刚说过话，还不到时候」不再被系统记账骗**（她明明一整天没说话，主动开口却一直被挡），**「（现在没有人跟你说话。）」终于从对话框里消失了**（它连带把她那一轮的回复一起弄丢），以及**看过一眼不再是永久判决、「看一眼」这件事也开始认人了**。

### 她那条会话的最前面，一直写着「你是个 coding agent」（2026-11-01）

**你会看到：** 她那轮的系统提示词，开头两行是

```
You are an AI agent powered by DeepSeek Harness.

You are a coding agent powered by the deepseek-flash model.
```

然后是一万多字的工具交代，**到第 7554 个字符**才出现「## 你是谁」。她的身份在最后，那句 coding agent 在最前。

**为什么会这样：** 宿主把系统提示词当一叠纸按 `order` 平铺拼起来，**没有谁压过谁的机制**。

| order     | 段                                                | 谁写的                     |
| --------- | ------------------------------------------------ | ----------------------- |
| -1000     | You are an AI agent powered by DeepSeek Harness. | 宿主                      |
| 0         | You are a coding agent powered by the model.     | 宿主（部署配置的 personaPrefix） |
| 1000–3100 | 各工具说明                                            | 宿主                      |
| **8500**  | **## 你是谁（她的身份）**                                 | **我们**                  |
| 10200     | persona suffix                                   | 宿主                      |

那句 coding agent 在 `dsh-web-app/cordis.patch.yml` 的 `personaPrefix` 与 `dsh-web-app/presets/standard.patch.yml` 里两处同文。改它会影响这台机器上**所有** agent 的会话，不能动。

**为什么不用 agent preset：** 走过三次，都在同一点上失败——宿主的 `presets.select()` 在会话跑过一轮之后抛 `agent-preset/locked`。会话建好、跑完首轮，preset 就锁死了。

**这次的解法：** 宿主在组装系统提示词的最后一步留了一条可以改写的链（`system-prompt/assemble`，宿主自己的三个插件也在用）。我们挂在**她那条会话自己**的链上，返回改好的那一份：

1. 把 `deployment:persona-prefix`（那句 coding agent）整段摘掉；
2. 把她的身份段提到紧跟 `harness:identity` 的位置。

只影响她那条会话，其他 agent、别的插件、你自己跟 AI 的对话都不受影响。`IDENTITY_ORDER` 常量没动（还是 8500），挪的只是这一次组装出来的顺序。

**删掉那句话会不会就不会编程了？** 不会——她在家本来就没有编程工具。她手上只有十个：记录想法、翻旧事、翻日记、留一句话、刷 B 站、看视频画面、在评论区说话、问你同不同意、醒来记一句梦，加宿主给的 `read_image`。没有 bash、没有读写文件、没有 grep。那句 coding agent 是她兑现不了的空话，删掉只减矛盾，不减真实能力。以后想让她编程，三条路：让她出门（那个工作区的工具她全能用）、在设置页白名单里填工具名、或者照 `bili_watch` 的样子给她做一个形状固定的专用工具。

### 「手边有什么」不再把她自己说死（2026-11-01）

原来那段写的是「我手边能用的东西**只有**这几样」「工具表里如果还列着别的名字……**别去调**」。问题不在能不能调，在于**读起来像天花板**：你在白名单里加了新工具，她读到的还是「你不是干这个的」，就会自己把新工具劝回去。

现在改成把两件事分开说：

- 名字照旧从当下的白名单现算（本来就随白名单重算，不是写死的）；
- 明说「这是我此刻的家当，不是我的上限——他随时能再添几样进来，添了我就照着用，不必先把自己劝回去」；
- 边界那条留着，但不叫「别去调」：工具表里那些不是她的名字，认得出，但不冒充；真伸手会得到「这件事我做不到」。

身份文档里的同一段也跟着改了，末尾加一句「新东西进来不用重新认识自己：手上多了一样，就多一样能做的」。设置页那句「大肥鱼自己可以调用的工具只有八个」也改成「从她的白名单现算……你在白名单里加了什么，下一轮就跟着进她手边，不用重装」。

### 「刚说过话，还不到时候」其实是系统记账在说话（2026-11-01）

**你会看到：** 她明明一整天没跟你说话，主动开口的判定却说「刚说过话，还不到时候」，于是那一天她一次都没自己开过口。

**为什么会这样：** 判断「安静了多久」的那个函数，取的是**整条事件流里最新的一条**，不分类型。而她的事件流里大部分不是话——本机 441 条事件里，`quiet:`（今天没找到模板）占 272 条，61.7%；真正她说的 `utterance` 只有 28 条，6.3%。于是「今天没找到模板」这种系统记账，每写一次就把「安静了多久」清零一次。

**真机抓到的一次：** 2026-10-30 22:03:07，日志写「proactive skip 刚说过话，还不到时候」，实际算出来 idle 是 **0.01 小时**，来源是一条 `meta:watched`——她看了一条 B 站视频。而那一刻她真正没说话已经 **17.55 小时**。看视频不等于说过话，但旧代码读不出来。

**差多少：** 拿本机事件流跑，醒着的时间窗（12:00–02:00 每 30 分钟采一次样）：

| `minIdleHours` | 改之前每天能掷几次 | 改之后  |
| -------------- | --------- | ---- |
| 1（本机当前配置）      | 13.3      | 17.3 |
| 6（默认值）         | 9.3       | 15.3 |

阈值调得越大，被吃掉的可掷点越多——因为记账行每天都写、间隔又短，它几乎永远把时钟压在阈值以下。

**这次的修法：** 只把「真的有人说过话」算进去——

- 算：她自己的六种（`utterance` / `revise` / `reunion` / `narration` / `refusal` / `dream`）、旁听记下的原话（`heard`）、别人在评论区的留言（`voice`）、她问的与那个人答的（`ask` / `answer`）、`seen:` 开头的 meta（他来过）。
- 不算：`quiet:` / `sched:` / `wake:` / `fired:` / `sleep:` / `diary:` / `looked:` / `browse:` / `watched:` / `proactive-turn:` 这些记账行。

只影响「要不要主动开口」这一件事——唤醒配额、记忆、面板都不经过这个函数。改动落在 `lib/proactive.js` 的 `idleHoursOf`，旁边拆出 `countsForIdle(e)` 判据和 `SPOKE_TYPES` 常量，将来加新事件类型只改一处。

**测试**：改掉一条原本依赖旧行为的断言（原来那条 `assert.ok(idleHoursOf(events, now) < 1)` 断言的就是「任意记账行都算」），另补两条回归——`meta:quiet` 不刷新 idle、`meta:watched` 不刷新 idle（照 2026-10-30 那次 17.55 小时的现场造数据）。

### 「（现在没有人跟你说话。）」终于从对话框里消失了（2026-11-01）

**你会看到两件事：** ① 她主动开口那一轮结束后，你的对话框里多出一条「自己发的」`（现在没有人跟你说话。）`；② 紧接着那一轮她**没有回复**，界面上报 `format v4 system message id requires a string with content`，之后这条会话像被按了暂停——再聊什么都不往下走。

**为什么会这样（两条叠在一起）：**

1. **收触发语那一步一直没成功。** 触发语是 `prompt()` 的正文，宿主没有「模型看得见、界面看不见」的通道，只能事后用一个空 `system` 节点把那条 `user/message` 盖掉（`surfaceOp: replace`）。这个收尾挂在 `turn/end` 回调里，而回调正是在 `Session.commit()` 内部被派发的——那一整段时间 `entry.appending === true`，此时再调 `session.append` 会被宿主直接拒绝：`session append cannot reenter while another append is being published`。日志里 2026-10-31 19:09:05、2026-11-01 14:54:28 两次都是这一条。**所以那三条 `proactive sweep 收走了 N 条遗留触发语` 从来只是内存里成功，盘上一条 replacement 都没有**（她的会话文件里 `surfaceOp: replace` 行数是 0，触发语原样躺着 4 条：seq 615 / 639 / 652 / 690）。
2. **那个空 system 节点缺 `id`。** 宿主的 v4 格式校验 `assertV4SystemMessageFields` 里写着 `string(message.id, 'system message id', true)`，缺就抛 `format v4 system message id requires a string with content`。更要命的是**它在写盘时才校验**：`Session.append()` 同步成功并返回 seq，200 毫秒后 drain 到 `encodeEventBatch` 才炸，那一批被整批塞回 buffer、并把会话置成 `drainPaused = true`——**此后这条会话再也写不进任何事件**，她那一轮的回复自然也没落下（她会话文件的时间戳就停在 14:53:31）。

**这次的修法：**

- `hideTrigger` / `sweepTriggers` 的替换节点补上 `id`（`randomUUID()`），和宿主自己的 `createSystemMessage()` 一个形状。
- `turn` / `step` 兜底成正整数（`safeCount`）。宿主的 `positive(data.turn)` 同样会在写盘时拒掉 0，症状和缺 id 一模一样。
- 收触发语挪到 `setTimeout(..., 0)` 的下一拍，避开 `commit()` 的 appending 窗口。

**测试**：`hideTrigger` / `sweepTriggers` 的用例改成逐字段断言 + 校验 `id` 是非空字符串、两条替换节点不共用 id、`turn`/`step` 拿不到历史时也不许是 0。原来那两条 `deepEqual(message, { role, content })` 的断言正是「缺 id 也算对」的帮凶，一并换掉。

### 看画面：九帧不再永远取那同九张（2026-11-01）

**你会看到：** 同一条视频，她今天看、明天再看，拿到的是同一张拼图——因为等距九帧是纯算术，输入一样输出就一样。

**为什么以前不抖：** 取帧时刻按 `lo + span*i/(n-1)` 算，`lo`/`hi` 掐掉头尾各 4%，中间取 9 个等分点。同一时长必然得到同一组秒数。反复看同一条视频，等于把同一张图看第二遍。

**这次改成什么：**

- **分段抖动**：把可用区间切成 n 段，每段在中间 60% 里随机取一点。每段必有帧（覆盖不丢），但每次取到的时刻不同；留 20% 的边是防止相邻两帧挤到同一秒，也让首尾两帧不落回片头黑场与片尾下滑栏。时刻仍严格递增，ffmpeg 不用来回 seek。
- **`bili_watch` 补了 `at` 参数**（可选，秒数或秒数数组）：想盯住某一刻就点名要那几秒，只取那几个时刻。工具描述里说明了这个用法，所以她知道自己有这个选项——上一版文件头写着「真要细看，她可以再对某个时间点单独取」，但工具参数里根本没有这个入口，那句话是空的。
- **返回里带上 `times`**：实际取到的是哪几秒，回给她时一并写在图路径上面（`（取的是：30 秒、90 秒）`），她要核对「我看的是不是我想看的那一段」时有据。

**边界处理：** 点了名却一个合法时刻都没有（比如传了字符串）时**直接报「时间点看不懂」，不悄悄退回随机**——悄悄退回最坏：她以为看的是自己点的那一秒，其实看的是别处。越界的时刻夹回片尾前 0.5 秒，负数与 `null` 丢掉。

**代价：** 零。仍是每帧一次短 seek，不下载整段，不多一次请求。全片场景切换检测仍在门外——那要读完整个流，网络代价等于全量下载（文件头第 8 行的原话仍然成立）。

### 看过一次就永久搜不到（2026-11-01，issue #16 @mxc881031）

**你会看到：** 某条视频她明明值得再看一眼，之后无论怎么搜、怎么刷，都再也不会出现；她也说不清为什么，只说「这次什么都没找到」。

**为什么：** 两处叠起来。

1. `seenBvids()` 把事件流里**所有** `looked:` 都算进「看过」，不分日期、不分多久以前。看过一眼 = 永久判决。
2. 「看一眼」这件事本身不设防：`bili_look` / `bili_watch` 写 `looked:` / `watch:` / `voice:` 时**不查调用者**，也不记 sessionId。`root` 是进程级解析的，同机任何一个工作区加载了这个插件都落同一个家——于是别的实例看一眼，她以后再也搜不到，而且按下判决的人不留名字。

真机例子（issue 里那条）：`BV1tJ411W7hw`（才浅《魔刀千刃》），10-30 看过一次，之后搜「才浅 魔刀千刃」永远拿不到；独立 B 站客户端搜同样词它排第一。

**这次改成什么：**

- `seenBvids(events, { days, now })` 加时效，默认 **7 天**（`SEEN_TTL_DAYS`）。过了时效就放回去，不再永久封着；`days: 0` 保留老行为给需要它的调用方。读不到时间的老事件按「还算看过」处理——不能因为查不到时间就把刚看的又端回来。
- `rankVideos()` 多一个 `stats.hiddenSeen` 口袋，**被「看过」摘掉几条要给得出数**，返回值形状不变。
- 提示语不再含糊：全被摘光时说「翻到的 N 条都看过了。想看哪条，把号给我，我去打开。」（`bili_look what:'video'` 本来就能直达）；平台真没给才说「平台这会儿没给」。
- `bili_look` / `bili_watch` 写之前走 `guardWrite`：`lib/index.js` 把 `tenancy` 传给这两个注册点，`execute(args, exec)` 开头认「谁在看、看的是哪栋房子」，不在这个家里的会话调不动它并明说原因。
- `looked:` / `look:` / `watched:` / `voice:` 带上 `sessionId`（schema 早就支持这个字段，只是以前没写）。
- 定时刷站那条（`lib/scheduler.js` 的 `lookBeforeWake`）是系统侧写入，仍然不带 sessionId，不受影响。

### 顺带的

- 摘掉一段、挪一个位置之后，**她那条会话的提示词前缀变了一次**，第一次请求会全价重算（约 2.4 万 token），之后恢复缓存。其他用户无需任何操作。
- 组装钩子挂在她的 agent 上，出门/回家跟身份段一起挂、一起拆；整改过程抛错时原样放行，不会让她一整轮读不到系统提示词。

**测试**：新增 24 条（其中 7 条是 `bili_watch` 的取帧时刻与 `at` 参数，6 条是 issue #16 的「看过有期限 + 看一眼认人」）——`reorderForHer` 四种输入（正常摘+提前、宿主 harness 段缺失、没有她的段、空/坏数据）、`attachAssembleFix` 三种情形（正常挂在 agent.ctx 且 `prepend: true`、老宿主没有 `ctx.on` 时静默不挂、整改抛错时原样放行）、`attachIdentity` 顺手挂钩子且不占 `sp.section` 段位、出门会话挂上钩子并在回家时一起拆。另外新增 2 条「记账行不刷新 idle」的回归（见上面那节）。全套 93 个测试文件逐文件独立进程跑：**1121 通过 / 0 失败**（0.8.4 是 1094）。

## 0.8.4 — 2026-10-31

补丁版，四处修复。主因一条：**换会话之后轮数就停住了，面板永远停在 0 / N**，而日志里只有换会话那一行，之后什么都没有。查下来是三处叠在一起，另外顺手修了一个会让 `home.json` 偶发丢写的原子写问题。

### 换会话之后，面板永远停在 0 / N（2026-10-31 issue #14 第二报 @ming-fish）

**你会看到：** 日志里有一行「聊满 40 轮，换了个新会话」，之后再也没有任何记录；新会话聊了几十轮，`home.json` 里还是 `"turns": 0`，面板一直显示 0 / 40。

三处问题叠在一起，缺一条都照样坏：

1. **新会话是空白会话，宿主的侧栏不显示它。** 宿主的可见性规则是「空白且不是当前会话 → 不显示」，而插件用 API 建的会话永远不会被设成 current。于是换完会话，人**根本看不见**新的那条，自然还在旧的那条里继续说话。`/reset` 和「重新搭一间」早就调了 `wakeIfBlank` 把新会话叫醒，唯独轮换这条路漏了这一声——所以它俩好着，只有轮换坏着。现在 `rotateTalkSession` 第 4 步会叫醒新会话（放在函数里而不是两个调用方各写一遍，将来多一条轮换入口也不会漏）；唤醒失败只记一行日志，会话已经建好，下一次说话照样能接上。
2. **`onHuman` 只认 `home.json` 里那一条 sessionId，其余静默丢弃。** 人还留在旧会话里说话，每句都在 `home.sessionId !== sessionId` 这一步被 `return` 掉——不涨轮、不记原话、也不再轮换，而且**一个字日志都没有**（真机表现就是那行「什么都没有」）。现在收窄条件认回来：只有当 `home.json` 里记着的 `rotatedFrom` 正是这条会话时才 `adoptTalkSession`，认回来之后轮数接着涨；**不认任意会话**——认宽了等于谁在别处跟她说一句都能把她的家搬走。
3. **换会话时整份覆盖写 `home.json`，把别的字段抹了。** 原来只写七个字段，`preset`（她挑的那套权限组合）、`title`、`hearAt`（旁听落在第几轮）、`adoptedAt` 换一次会话全丢。表现是换完会话旁听节奏归零、下次重建会话时以为她从没被限过权。现在改成「先继承旧档，再盖掉该换的那几项」，并在写之前重读一次。

**顺带修的第四处：`writeAtomic` 在 Windows 上会偶发丢写。** `fs.rename(tmp, file)` 覆盖目标时，如果目标正被另一个句柄读（宿主读 `home.json`、杀软扫目录、另一个进程 `readJson`），会抛 `EPERM`／`EACCES`／`EBUSY`——不是权限问题，隔几十毫秒重试就好。以前这里不重试，失败被上层 `catch {}` 吞掉不留痕迹。这是排查上面第 1 条时抓到的：新写的 `wokeFor` 十次里有两三次没落盘，只在机器忙时复现。现在对这几个码做 5 次退避重试（0/20/60/120/240ms），穷尽后清理临时文件并抛出，不再静默。

**测试**：`test/turns.test.mjs` 新增 3 条（换会话之后要叫醒新会话且 `wokeFor` 落盘、人还在旧会话里说话能被认回且轮数接着涨、认回只认 `rotatedFrom` 不认别的会话），`test/mem.test.mjs` 新增 1 条（轮换后 `preset` / `hearAt` / `title` 不能丢）。修复前同一个测试文件连跑 10 次有 3 次失败，修复后连跑 15 次全绿。

### 换会话提示里的会话标题写的是旧名字

`/say` 换完会话后提示「上一段还在侧栏里，叫『跟她说话·<日期> 之前』」，但 `TITLE_SESSION` 在 0.7.x 就从「跟她说话」改成了「跟大肥鱼说话」——照着这个提示去侧栏里找，找不到。现在两处一致。

## 0.8.3 — 2026-10-31

补丁版，五处修复。最要紧的一条是设置页被一个早就没有的工具名挡住整页；其余是记录不对、按钮空转、拒绝理由说不清，让真正的原因查不到。

### 设置页因为一个不存在的工具名，整页都存不进去（2026-10-31 issue #14 @ming-fish）

**你会看到：** 改任何一个开关都提示「这一项没存上」，技术信息里写「这些工具名不存在：delete」；把白名单里那个名字删掉，其它设置立刻又能存了。

原因在 `POST /config`：只要 `tools.allow` 里有一个宿主上不存在的名字，整张配置表就返回 400。而设置页的自动保存是**整表提交**，所以不只是白名单那一项存不进去——改任何一个开关都会跟着失败。原来那句「可能是插件这一版还没接上它 / 改别的照样会存」还说反了：改别的也一起存不进去。

现在把两条路分开：

- **用户在输入框里敲完、点「保存白名单」** → 带 `strictTools`，坏名字当场 400，得说清打错了；
- **页面自动保存（整表回传盘上的旧名单）** → 丢掉坏名字、其余照常存；服务端把丢掉的名字放在 `droppedTools` 里回给界面。

设置页顶部出现一张卡片，列出被跳过的名字，并给一个「从名单里清掉这些名字」按钮；只清草稿里还留着的字，不动别的设置。失败文案也改成「不是你填错了——已经保存的内容没丢」，「改别的照样会存」和「插件还没接上」两句删掉。

**测试**：`test/p5.test.mjs` 新增 2 条（整表提交时坏名字丢掉、其余设置照存并回传 `droppedTools`；全表都是坏名字时白名单清空且不报错），`test/autosave.test.mjs` 新增断言守住旧文案不再出现。

### 旁听一条都没记下：不是没生效，是永远轮不到那几轮（2026-10-31）

`events.jsonl` 里一条 `heard` 都没有。查下来不是校验拒收、不是配置（`memory.hearEvery` 是 3）、也不是写盘失败——判断条件写的是 `turns % every === 0`，而 `turns` 是**装插件那天起**的终身计数。旁听 0.8.0 才装上，装上的时候 `turns` 已经是 4，下一次能整除要到第 6 轮；此后一次对话都没有（`home.json` 与 `talk-recent.json` 都停在 10-30 22:02），于是看上去像功能没生效。用假会话连跑 6 轮验证过：第 3、第 6 轮都能正常写出 `heard`，代码路径本身没有故障。

改成按「离上次记过去了几轮」判断：`lib/home.js` 新增 `hearMark()` / `setHearMark()`，把上次记的轮次落在 `home.json` 的 `hearAt` 上；`lib/hear.js` 里只要 `turns - last >= every` 就记，记完写回 `hearAt = turns`。语义仍是「每 3 轮一句」，但新装/升级后最多再等 `every` 轮就会记第一句，计数器被重置也不会错位。

`test/hear.test.mjs` 新增 2 条：装上时 `turns` 已经是 4 → 下一轮就记、4 到 7 之间不再记；`bumpTurns` 写回 home.json 时不会把 `hearAt` 冲掉。

### 她该不该写，三处提示词的默认值被扳过来了（2026-10-31）

- `lib/capture.js` 的 `growth_commit` 说明末尾，从「如果这次没什么想说的，就不要调用」改成「这会儿有想留下的就留下；确实没有，不写也行」——默认从「不必写」挪到「写了更好」，退路留着。
- `lib/say.js` 回话提示的收尾，从「（你想回就回。可以用 growth_commit 把你想说的留下来；不想说也可以不说。）」改成流程：「先把话回给他。回完了，如果这一轮里有什么是你自己想留下的，再用 growth_commit 记下来——不回也不记，也可以。」
- `lib/persona.js` 的工具手册（身份文档「我手上有什么」一段）里同一句默许，从「如果这次你什么都没想说，就不要调用它。不说话是允许的。」改成「这会儿有想留下的就留下；确实没有，不写也行——不说话本来就是允许的。」。这句每轮常驻在 system prompt、出门时还被身份快照原样带走，只改工具说明不改它，两处口气会互相抵消；「不说话本来就是允许的」这半句是特意留的，那是权利，不是默认值。

### 手动点「唤醒」却回一句「今天不打扰」（2026-10-31）

设置页那个「现在叫醒大肥鱼」按钮，有时候点了没反应，只弹一句「没有满足条件的事件模板（今天不打扰）」。

原因不是故障，是手动唤醒和定时唤醒走的是同一个 `plan()`：手动那条路只把当天次数清零，模板的**冷却**和 **`cond`** 照样要过。而 `stage 1` 只有五张卡——`why_here` / `first_bet` / `name_offer` 一生只用一次，`test_first` 冷却两天，`absence_probe` 要求连着两天没来。这几条同时不成立时（比如刚聊完、天天都在），候选池就是空的，点多少次都只会被挡回来。本机实测：`day 6`、`stage 1`、`beliefCount 25`，五张卡分别因为「已用过」「要求判断数为 0」「冷却中」「要求空档两天」全部出不来。

现在把两种拒绝拆开：

- **卡池空**（`plan()` 返回 `quiet`）→ 手动照样叫醒，但不派活，只给一句「现在没有待办，这一轮是你自己的——想做什么就做什么，也可以什么都不做」。用的是一个不在卡表里的临时 id `manual-idle`，所以它不会占掉任何一张真卡的冷却。
- **当天次数用满**（`plan()` 返回 `skip`）→ 继续拒绝。那是「今天该不该自己醒」的配额，手动不该突破。

`test/boot.test.mjs` 新增 2 条：卡池空时 `ok:true`、`template` 是 `manual-idle`、处境里有「现在没有待办」、`wake:` 不带任何真卡 id、五张真卡的 `fired:` 计数不变；`daily.events: 0` 时仍然 `ok:false` 且理由说的是配额。

### 被挡在「这个你还没看过」上的人，得知道该往哪使劲（2026-10-31）

`bili_speak` 拒绝时的那句话原来只说「想看那一条，就先看一眼再说」。照着做却还是被拒——因为她翻的是别的视频、搜的是别的关键词，而闸门只认**这一条**（`look:<日期> <bvid>` 那一行）。现在这句话点名给两个能走通的动作（`bili_look` 的 `what=video` 配 `bvid`，或 `bili_watch`），并提前说清「翻了别的、搜了别的，都不算这一条」；「你递过来、只是没打开」的那种另有措辞。仍然不透露配额与开关。`test/p4.test.mjs` 新增 2 条守门。

## 0.8.2 — 2026-10-30

这一版没有新功能，只修 bug，都是「那句说出口的话是错的」——显示出来的状态不对、报出来的理由不对，于是真正的原因查不到。

### 一、醒着，却被显示成「沉在水底」（2026-10-30）

「她现在在干什么」那一格，在**醒过、但上一次动作在 5 到 10 分钟之前**这一段会掉进最后的兜底分支，显示成「沉在水底」。

原因是判据写错了：那段代码写的是「上次动作超过 10 分钟才算醒着」，而 5 分钟以内另有一支。于是中间那 5 分钟成了一个洞——她其实醒着、也没在做事，界面却在说她睡着了。

改法是把判据从「超过 10 分钟」改成「只要有过动作就算醒着、并报出多少分钟前」，与她「醒来但什么都没干」的定义一致（这本来就是一等状态，不该糊成睡着）。顺带：`IDLE_MS` 这个常量因此只剩导出与测试在用，保留是为了不破坏已有的引用。

**测试**：`test/status.test.mjs` 新增 1 条——醒着、上次动作在 7 分钟前，必须仍是「在吃大白饭」且 detail 报「7 分钟前」。

### 二、本机没装 ffmpeg 时，看画面报的理由是错的

`grabFrames` 原来的顺序是：校验 BV 号 → **探测 ffmpeg** → 取视频信息 → 取播放地址 → 抽帧。

于是机器上没装 ffmpeg 时，任何上游错误（接口 412、要登录、视频没了、地区限制）都会被「本机没有可用的 ffmpeg」这句盖掉。用户照着这句话去装 ffmpeg，装完发现还是不行——真正的原因从头到尾没露过面。

现在探测挪到**拿到播放地址之后**：先把上游到底怎么说原样透出来，确定能抽帧了再抱怨缺工具。

这条是 CI 上四个 job 同时红才发现的：runner 没有 ffmpeg，两条「上游怎么说就怎么说」的用例看到的是 ffmpeg 文案。**本机装了 ffmpeg，所以本地一直全绿**——典型的「只在开发机上成立」。

**测试**：`test/video.test.mjs` 新增 1 条——注入 `ffmpeg: { ok: false }` 但上游抛 412，`why` 必须是「接口 412：请求被拦截」，不能是 ffmpeg 文案。

### 三、`DSH_FISH_FFMPEG` 设成空字符串会让探测直接抛异常

`detectFfmpeg` 原来写的是 `String(env[FFMPEG_ENV] ?? 'ffmpeg')`：变量**没设**时用默认值，但**设成空串**（`set DSH_FISH_FFMPEG=`，Windows 上清变量常见的写法）时不走默认值，直接把空串交给 `spawn`，抛：

```
TypeError [ERR_INVALID_ARG_VALUE]: The argument 'file' cannot be empty. Received ''
```

改成 `String(env[FFMPEG_ENV] ?? '').trim() || 'ffmpeg'`：空串与没设一律当作没设。

**测试**：`test/media.test.mjs` 新增 1 条——`detectFfmpeg({ DSH_FISH_FFMPEG: '' })` 不许抛，返回值形状照旧。

### 四、`tools/check-install.mjs` 在 Linux / macOS 上算不对副本路径

`parseFileDep` 里用 `path.resolve(profileDir, raw)` 拼 `file:` 依赖的源目录。POSIX 的 `resolve` 不认识盘符：`resolve('/home/runner', 'D:/DSH/x')` 得到 `/home/runner/D:/DSH/x`——一个不存在的路径。Windows 上 `resolve` 认得 `D:`，所以本地一直是对的。

修法是不把 Windows 绝对路径交给 `resolve`：认出盘符（`^[A-Za-z]:[\\/]`）或 UNC（`^\\\\`）就原样规范化返回；只有当**profile 目录本身**是 Windows 路径、而依赖是相对路径时，才用一个小函数按盘符手动拼。

**测试**：`test/installcheck.test.mjs` 原有 8 条（含这条断言）在 Linux CI 上跑通。

### 五、测试辅助函数把临时目录删早了（只影响 CI，不影响插件行为）

`test/grant.test.mjs` 与 `test/keepsake.test.mjs` 的 `withRoot` 原来写的是：

```js
try { return fn(root) } finally { rmSync(root, { recursive: true, force: true }) }
```

`fn` 是 async 的时候，`finally` 在**第一个 await 处**就执行了——函数体还没跑完，临时目录已经没了。随后 `fs.readFile` 若没抢在删除前 `open`，就撞 `ENOENT`，`currentOffer` 返回 null，用例报 `null == true`。

这是**时序**问题，不是逻辑问题：本机快，`open` 抢在前面就过；CI 的 `ubuntu-20` 慢一些，0.8.2 第一次推送（run 41083997221 / job 124160216212）就红了。它同时解释了 0.8.1 期间那次被记成「偶发」的 1077/1 fail——当时没找出是哪条，现在知道是这一类。

改成：同步返回值直接清理，返回值是 thenable 就用 `.finally()` 等它跑完。`test/keepsake.test.mjs` 的同款写法暂时没改，它的 7 处调用全是同步的，撞不上；这里记一笔，以后给它加异步用例时会踩。

### 测试

全量 **1078 条全绿**（本机、前后端各跑三次）。CI 四个 job（ubuntu 20/22/24 + windows）全绿（run 41085171602）。

## 0.8.1 — 2026-10-30

起因是一次误判，但结论仍然值得做：`userQuestions`（「她在会话里直接问你」用的服务）从 0.7.5 起写进了 `inject`。它是个**可选服务**——不是每个宿主都装配它。cordis 的规则是「`inject` 里有一个服务不存在，插件就不启动，而且不报错」，所以只要哪个宿主没装这个服务，整个插件就会**静默消失**：日志零行、界面无提示、工具全无，看起来和「没装插件」一模一样。

那次的真实故障与此无关（是 `node_modules` 里落了空副本、`pnpm install` 静默失败），不能再拿它当证据——但把可选服务写成硬依赖，是**下一个**同类事故的现成剧本。所以 0.8.1 把它拆掉。

### 一、`userQuestions` 不再写进 inject

`inject` 回到四个必需服务：`sessionController`、`tools`、`webServer`、`connection`。

- boot 时探测 `ctx.get('userQuestions').ask` 是不是函数；不是就 `logger.warn` 一行并关掉这条路，别的照常跑。
- `lib/askinchat.js` 改成运行时取服务；缺了返回 `NO_SERVICE`（这个兜底本来就有，只是以前根本执行不到）。
- 判据：**只影响一条功能的可选服务，不该有让插件整个不装的权力**。以后新增这类服务一律运行时探测。

### 二、设置页把这句说明白

`/state` 新增 `compat: { checked, userQuestions }`（`lib/observe.js`）。「数据」页（导入卡下面、重置按钮上面）在宿主缺这个服务时出现一张「这个宿主没提供『会话里问你』」的卡：讲清关的是哪条路（她能在对话里问你）、别的功能不受影响、想恢复就升级宿主。

### 三、宿主版本的最低保底

- 0.8.1 起：只要宿主提供上述**四个**服务，就能装、能用。
- 「她在会话里问你」这条路，另外需要宿主装配 `userQuestions`；没有就关掉，不影响启动。

### 四、标注适配的 DSH 版本（市场通用写法）

以前 package.json 里只有 `engines.node`，没有任何 DSH 版本声明——用户装之前无从判断。现在按市场惯例补两处：

```json
"engines": { "dsh": ">=0.2.0-rc.1 <0.3.0-0" },
"dsh": { "compatibility": { "dsh": ">=0.2.0-rc.1 <0.3.0-0", "dshReleases": { … }, "profiles": ["desktop","web","headless"] } }
```

- `engines.dsh` 是宿主真读的那条（`dsh-api-remotes` 里会按 `engines.dsh` 报不满足项）。
- `dshReleases` 逐版本标 `compatible` / `unknown`：只在真跑过的 `0.2.1-rc.2`、`0.2.1-rc.3` 上写 `compatible`，其余写 `unknown`（= 没测过，不等于不支持）。
- 新建 `lib/hostver.js`：启动时从插件位置向上找宿主 `package.json`，版本在范围外就 `logger.warn` 一行；`/state.host` 交出去；设置页「数据」页在 `older` / `newer` 时多一张卡。**只提醒，不拒绝启动**——旧版本里大部分功能仍然可用。
- 读不到版本（桌面版把宿主装进 `app.asar`）记 `unknown`，不算不兼容。
- 下限为什么是 `0.2.0-rc.1`：插件用到的接口在 `dsh-tools@0.1.0-rc.8`、`dsh-api-session-controller@0.1.2-alpha.2`、`dsh-workspace@0.1.0-rc.8` 里已有，但**没在那些宿主上跑过**；声明的是测过的范围。

测试：新建 `test/hostver.test.mjs`（10 条：向上查找、桌面版包名、坏 json 跳过、范围解析、supported/older/newer/unknown 四态、`package.json` 与代码常量不许分叉、`dshReleases` 值域）。

### 五、装不上的时候，从外面查：`tools/check-install.mjs`

插件没进来的时候，插件自己是看不见的（它压根没被执行）。所以补一个**不需要插件先跑起来**的检查脚本：零依赖，`node tools/check-install.mjs` 就行。

它做四件事：

1. 扫 `~/.dsh/profiles/*` 里所有装了 dsh-fish 的 profile（`--home` 可改，`--profile desktop` 只看一个）；
2. 认出 `file:` 安装方式，定位源目录；`link:` 安装会明说「没有副本，不需要比对」；
3. 比对源目录与 `node_modules/dsh-fish` 的**版本号**和**文件数**；
4. 给出四种判定：正常 / 装的是旧副本 / 副本空的或装了一半 / 不是这套装法。

退出码 0/1/2，适合塞进脚本里。判定为「副本空的」「装的是旧副本」时会直接给修法。

**为什么这个只能放在外面**：`node_modules/dsh-fish` 是空目录时，DSH 加载不到插件 → 插件里的 `checkUpgrade`（0.8.0）也没机会跑。这两道检查互补：装进去了靠插件自己报，装不进去靠这支脚本报。

### 六、看画面在 workspace-write 下必然失败（issue #13，@LateApology）

报告的现象是：`bili_watch` 永远回一句「一帧都没取到（可能被风控、或者这条视频不允许外链拉流）」，但同一时刻 playurl 和 `bili_video` 都正常。

根因不在 B 站，在我们自己：以前把输出路径**直接交给 ffmpeg**（`-i url … tmp/f01.png`），而 DSH 的文件策略限制子进程往 `~/.dsh-fish` 写文件，于是 ffmpeg 报 `[image2] Could not open file … Permission denied`、退出码 -13。插件进程自己写得进去，子进程不行——这个区别全被「可能被风控」那句话盖住了。

三处改动：

1. **帧和拼图一律走 stdout 管道**。抽帧用 `-f image2pipe -vcodec png -`，插件自己 `fs.writeFile`；拼图更彻底——把各帧 PNG 顺序拼起来喂 ffmpeg 的 stdin，连中间帧的临时目录都省了。子进程现在一个写权限都不需要。
2. **失败原因是真实的**。带 ffmpeg 退出码 + stderr 前两行，并 append 到 `media/ffmpeg.log`。「没找到 ffmpeg」和「找到了但跑不起来」是两句话，不再混在一起。
3. `-headers` / `-ca_file` 只在 http(s) 输入时才加。它们是网络协议私有选项，对本地文件输入会直接 `Option headers not found.` 退出 1（实测）。`caFile` 可通过 `DSH_FISH_CA_FILE` 指定；**给了 CA 就同时加 `-tls_verify 1`**——ffmpeg 默认不校验证书，只给 `-ca_file` 而不开校验的话 CA 用不上（实测传一个不存在的 CA 文件也照样出图，stderr 只有一句 `Error while reading file.`）。默认不校验，行为与改动前一致；只有你显式给 CA 才进入校验模式。

顺手消掉的老问题：旧的 `tmp-*` 临时帧目录其实一直没被 `sweepMedia` 清掉（它只删 `isFile()` 的条目，子目录直接 `continue`），改管道后这个目录根本不存在了。

测试：新建 `test/video.test.mjs`（10 条）。其中三条是源码守门，防止以后有人把输出路径加回去——那种改法在完整权限下照样绿，只有在 workspace-write 的真机上才会炸；另一条守 CA 参数必须成对。真跑管道那条在环境里没有 ffmpeg 时 `skip`，不为绿把断言删掉。全量回归 1046 条全绿。`test/boot.test.mjs` 补「`inject` 不含 `userQuestions`」；`test/client.test.mjs` 补宿主旧卡片一条（出现条件、标题、要说清关的是哪条路、位置在升级自检之前）。

### 七、回家之后，那条会话也得知道「这一段结束了」

用户报告：从「工作园区」出门再回家，那条会话还认为自己是大肥鱼。

根因不在身份段——0.6.11 起系统提示已经能撤干净。问题在 append-only 的历史：请神结束时我们往被接管的那条会话末尾补一句「已经还给你了」，出门结束时没有。`detachOutside` 只拆掉身份段与护栏，历史里却全是她以自己身份说过的话，下一条消息自然沿着那个身份往外演。

三条路一起补：

1. **出门结束**（工作园区与别的工作区一样）往外面那条会话写一条边界标记：「（出门结束了：这条会话交回给「X」原来的助手。）」「刚才那一段里，大肥鱼是临时顶班——那些话不是这条会话自己想说的。」它不评价她做过什么，也不提驳回——驳回的话归家里那条会话。
2. **会话当时没开着**，就排进 `session-notes.json`，等它下次打开时补投；「接回上次那趟」（复用出门会话、请神接回同一条对话）时也会先投一次。
3. **请神那条路**补上同样的离线兜底：以前 agent 不在线就只记日志，那句「还给你了」会丢。

投递按 `sessionId` 认：带 id 的只投给它自己那条；老的无 id 条目只给家里会话（0.6.16 的驳回话术），不会串进别人的对话。没投出去的条目留在文件里，不丢。

测试：`test/outing-route.test.mjs` 补两条（写回活会话 / 排进队列），`test/outing-start.test.mjs` 补请神离线排队一条，`test/sessionnote.test.mjs` 补按 sessionId 分投一条。全量 1046 条全绿。

### 八、「明天中午提醒我做某件事」——她自己就能定下来

用户提的需求：想让大肥鱼在某个时间自己醒来去做一件事（比如中午去看邮箱、按信里的事做、再回信），而不是每天固定时间被叫醒之后自由发挥。

核查结论：这是**定时任务**，宿主本来就有（`@deepseek-ai/dsh-tool-schedule` 的 `schedule_create` / `schedule_list` / `schedule_update` / `schedule_delete`），不需要在插件里再造一份调度器，也不需要加读文件/发邮件的工具——那些该由别的插件提供。缺的只是「她够得着」和「她知道能用」：

1. **工具面：默认不放，谁想用谁自己加**。默认工具数不变（八个 + 宿主给的 `read_image`）。`SCHEDULE_TOOLS` 只作为一份清单导出，用户在设置页「插件能力白名单」里填 `schedule_create`（要让她改/删任务，再连 `schedule_list`、`schedule_update`、`schedule_delete` 一起填），它才会进工具面。放行之前，她答应「到点提醒你」仍然是空话——界面会直接告诉她「默认不放，工具数不变」以及怎么开。
2. **提示词跟着放行走**：`lib/persona.js` 的 `SCHEDULE_BRIEF` 只在白名单里有 `schedule_create` 时才由 `lib/selfdoc.js` 挂进「我手上有什么」——否则就是告诉她「你有这个工具」，伸手却没有。内容写清怎么定（title / prompt / daily·weekly·at / 时区）、一件事定一条、到点会以「用户发来的定时消息」出现、以及**那天在歇着或正在出门/请神时先记下来别做**——宿主投递不经过插件这几道闸门，这条只能靠她自己把住。
3. **不重复记轮数**：定时消息的 `source.kind` 是 `schedule`，`classifyMessage` 本来就把非 `user` 归为 `context`，不会让「聊满 N 轮换会话」被提醒提前触发。补一条用例钉住。
4. **与醒一醒互不影响**：唤醒走的是 `setWakeSection()` + `WAKE_TRIGGER`，提醒走宿主投递；两套闸门（窗口、请假、出门）只管唤醒，不会被提醒占用。

安全边界不变：提醒正文是模型可见的普通文本，别放密码；她只是在同一条会话里多了一个「到点被提醒」的入口，没有新增读文件或发邮件的权限。

测试：新建 `test/schedule.test.mjs`（6 条：默认不放、放行后手边清单点名、说明书内容、身份文档条件挂载、设置页按白名单分叉、轮数判据）。全量 1060 条全绿。

### 九、日志里的「看了什么」，只算真的看过画面

反馈是这样来的：她说自己那天没看过那几条——只扫了眼标题和评论，一帧画面都没抽；可当天的日志里它们全在。反过来也有：你专门递给她一条视频，日志里却找不到。

两句话都对，因为代码里「看过」一直有**三个意思**，而报告只认了最松的那个：

| 记什么                        | 什么时候写                  | 她实际做了什么                    |
| -------------------------- | ---------------------- | -------------------------- |
| `browse:` / `browse-more:` | 刷完站、把条目拼进素材            | 读了标题、简介、标签、热评、弹幕——**没有画面** |
| `look:`                    | `bili_look what=video` | 同上，**没有画面**                |
| `watched:`                 | `bili_watch` 抽帧成功      | **真的看了九帧拼图**               |
| `hand:`                    | 你在对话里递来一条视频            | **只是递到手上，她可能还没看**          |

报告、历史、状态窗全部只读第一行；`watched:` 只被两处读过（当日额度计数、评论闸门的准评名单），`hand:` 一处都没读。于是「扫了眼标题」和「真的看了画面」在日志里长得一模一样，你递过去的那条则彻底不出现。

改法是把口径收进一个文件，让四个面共用同一份判断：

1. **新建 `lib/whatseen.js`**，只导出三档——`watched`（看过画面）、`glanced`（翻到过，已剔除前面那档）、`handed`（递过来了、两档都没进）。`seenOn(events, dk)` 一次给全。三档互不重叠，同一条视频不会两边都算。
2. **报告（每日日志）分三节**：`## 看了什么` 只列真看过画面的，一条没有就写「今天没看画面。」；新增 `## 翻到过什么`，副标题写明「只有标题、简介、评论和弹幕——没有画面。翻到过不等于看过。」；新增 `## 你递过来的`，副标题「递到她手上了，她还没看。」
3. **`watched:` 事件补上展示信息**：以前只记一个 BV 号，想显示标题只能退回去用 `browse:` 记账凑——这正是混在一起的根源。现在追加一段 JSON（标题 / UP / 时长 / 播放量），旧的裸 BV 号照常能读（兼容只收在 `parseDated` 一处），坏 JSON 只丢展示信息、不丢 BV。
4. **历史记录**：真看过画面的排在最前并标「看过画面」，翻到过的按天跟在后面；「你不在的时候」从一句「看了 N 条」拆成「看过画面 A 条 / 翻到过 B 条」；今日概览同一口径。
5. **评论闸门不动**：翻到过、主动看过、看过画面的都能评，递过来没看的仍然不能评——这条本来是对的，只是提示语文案没跟着分档，这次没改它。

内部注释里剩下的「看过」（`lib/browse.js` 等处指 `browse:` 记账）没有改：它们说的是去重逻辑，不是给人看的文案。

测试：新建 `test/whatseen.test.mjs`（14 条：老/新两种 `watched:` 形状、坏 JSON 只丢展示信息、三档互不重叠、跨天不串、报告三节顺序与「只翻到的」不许出现在「看了什么」段内、老调用方只传 `items` 时回落旧口径、历史里看过画面的排最前、`summarizeAway` 两档分开数）。全量 **1074 条全绿**。

### 十、归档的是那一条，不是整个家（2026-10-30）

房客复核日志里那条唯一还缺的：`home.json` 指着的会话被归档之后，同一个工作区里可能还有另一条没归档的会话，插件却只认 `home.json` 一条，直接宣布「这个家的会话被收起来了」。

- 两条归档判定分支（`home.json` 里的 `status:'archived'`、以及宿主 `archivedSessionIds`）在拒绝之前都先看同屋：还有别的、没归档的会话就认那一条（`pickLiveSession` 取 `ws.sessionIds` 里最近的一条），把 `home.json` 改指过去、清掉归档标记，返回 `{ ok:true, reused:true, adopted:true }`。
- 一条都没剩，仍然说「被收起来了」，不硬造一条——「我收起来了」这句话还是不能被插件自己推翻。
- 认来的那条不复用旧会话的 `createdAt`：10 分钟宽限是给「刚建出来的那条」用的，借别人的时间戳会白享宽限。
- **测试**：`test/home.test.mjs` 新增 3 条（同屋有活会话 → 认它且不新建 / `home.json` 已落盘 archived 之后重启也认得回来 / 同屋全归档 → 仍然拒绝）。

### 十一、自检不再冤枉公开版「少装了一个工具」

发版前自查发现的一条必然误报，公开版**人人都会撞上**：

有一个工具只在**开发副本**里注册（`.dev` 存在时才挂上），可它是白名单来源 `FISH_TOOLS` 的一员，自检早先直接拿这份清单跟宿主 registry 比「在不在」——公开版没有 `.dev`、也就不可能注册它，于是装完自检在「手上的工具」这一项必然报红：

> 有 1 个工具没注册上：……她现在说不出话、也记不下东西。

这句红字的后果不是「少个功能」，是**让人以为整个插件装坏了**——它说的「说不出话、记不下东西」恰恰是最吓人的那种措辞。

这是 2026-10-28 那次 `read_image` 误报的同一类错误：拿**名单**当「真装上」的证据。那次是拿全局工具表当结论，这次是拿**本机清单**当公开版清单。

修法：判据与注册处同一份——`lib/selfcheck.js` 引入 `devModeSync(root)`，没有 `.dev` 时把那个仅在开发副本注册的工具从「应该装上」的清单里去掉；顺带把这一项里两处硬编码的「7 个」改成按实际清单计数（`FISH_TOOLS` 早就是 9 个，那句「我们给的 7 个」已经过时）。

**没有把整项放过**：开发副本里那个工具缺了照样报红，公开版里别的工具缺了也照样报红。

**测试**：`test/tools.test.mjs` 新增 1 条三面守门——公开版（无 `.dev`）不因它报红且措辞里不出现它 / 开发副本（有 `.dev`）缺了必须报 / 公开版缺 `bili_watch` 仍报红。全量 **1075 条全绿**。

## 0.8.0 — 2026-10-30

> **升级须知（0.7.x → 0.8.0）**
>
> - 设置页多了一个「出门」页签，排在「上网」和「记忆」之间。第一次进去要先点一下「我知道了，开始用」，之后不再问。
> - **出门是实验功能**：它会真的把一条对话交出去，也会读那个工作区的项目笔记、交接记录、记忆文件。最坏的情况不是数据坏了，是她可能把不该看的内容写进日记——日记撤不回。不能接受这一点，就别点那个确认。
> - 想退回去：从 [v0.7.5 的源码包](https://github.com/ssamurias/dsh-fish/archive/refs/tags/v0.7.5.tar.gz) 解压，再用「设置 → 插件 → 从本地安装」装回去。数据格式没变（事件仍是 v1），`~/.dsh-fish` 不用迁移，回退也能照常读。
> - 她不问就代表没同意：请求事件是她自己开口（一天 1 次、一周 3 次），你不答就过期作废。

两个实例同时开同一个家，会多长一条会话。0.6.8 的单飞锁只在**进程内**，管不到另一个进程；`bootstrapHome` 也不看占用权，第二个实例照样走「建 / 复用」那条路。房客日志里成对的 `home.json.*.tmp` 就是那个窗口留下的。

### 一、占用中的家：这边只读，不建会话

`bootstrapHome` 现在第一件事看 `instance.json`：这个家被别人占着就**什么都不建**（连工作区也不建），把 `home.json` 里已经记着的那条会话报上去；`/state.home.blocked` 为 `true`，设置页出现「这个家在别处也开着」的卡片，写清是只读、以及怎么真正并存。

真机效果：双开时第二个窗口不再长新会话，也不叫醒她（不会白烧一轮）；把另一个关掉之后，这边下次启动自动接管。

### 二、跨进程一把锁

`lib/tenant.js` 新增 `withFileLock(file, fn, {ttl, timeout, wait})`：`wx` 独占创建 + mtime 判陈旧，零依赖。`ensureTalkSession` 的整段临界区（读 `home.json` → 判活 / 归档 → 建会话 → 写 `home.json`）现在在这把锁里跑，锁文件是 `<root>/.talk-session.lock`。

- 拿不到锁（等 8 秒）时**不硬建**：读一眼 `home.json`，有会话就复用（返回 `waited:true`），没有就返回失败，下一次启动再来。
- 上一任进程死在临界区里（锁文件还在、mtime 超过 30 秒）：当陈旧锁直接接管，不会永久卡死。
- 锁的释放放在 `finally`：`fn` 抛错也收得回；等锁超时的那一方**不会删**别人的锁。

### 三、升级自检：跑的是不是你要装的那一份

`file:` 装法的人升级时，通常的做法是覆盖 profile 里那条 `file:` 指向的源目录，然后重启。可 DSH 加载的是 `node_modules\dsh-fish` 里 pnpm 落的那份**独立副本**——源目录换了，副本没换，跑起来的还是旧代码。现象是最难查的一种：没有报错、没有日志（新代码根本没执行），界面上看就是「升了没变」。

`lib/upgrade.js` 启动时读一遍 profile 的 `package.json`，把那条 `file:` 依赖指到的源目录版本和正在跑的 `VERSION` 比一比：

- 对不上 → 设置页「数据」页最上面出现一张卡，直接写「升级没有真正装进去」，并给两条修法（`pnpm install --force`，或删掉 `node_modules\dsh-fish` 再启动）；
- 只有 `link:` 依赖、读不到、json 坏了 → 静默跳过（`skipped:true`），绝不因为查这个把启动搞砸；
- 结果同时进 `/state.upgrade` 与启动日志（`stale` 时 `logger.warn` 一行）。

### 四、不签名的接口也带上匿名 buvid3（社区 PR #10，@BBleae）

不带 cookie 建出来的 client 只在**签名**接口前取 buvid，`popular` / `view` / `tags` / `reply` 全程匿名。`/x/web-interface/view` 在没有 buvid3 时多半回 `-412`，而读熔断会把同一轮剩下的请求一起关掉 60 秒——表现就是「只剩标题和播放量，别的什么都没有」。

`lib/bili.js` 的 `api()` 现在在不签名分支里先看一眼 cookie：没有 `buvid3` 就先 `await ensureBuvid()`。失败后 10 分钟内不再重试（`buvidFailAt`），避免每个请求都多打一次接口。作者实测：不带 cookie 的 view 六次里五次 -412，带上 buvid3 后五次全通。

### 五、一天的几次叫醒不再一分钟一个（社区 PR #11，@BBleae）

三个根因：落点一过就每分钟问一次 `plan()`，`running` 只拦到入队；`watchTurnEnd` 认会话不认轮次，叫醒排在她正说着的那轮后面时处境会被那轮收走；90 秒兜底不看这一轮说完没有。

- 新增导出纯函数 `nextWakeAt(events, config, dk)`：间隔 = 剩余时长 / 剩余次数 + 1，下限 45 分钟（`WAKE_MIN_GAP_MS`），结束点取时段结束与当天午夜更早者，配额满返回 0。
- `startScheduler` 用 `ctx.on('session/event')` 维护 `busy`（turn/start 置位、turn/end 清），`wake()` 里先 `await deps.waitIdle(sessionId)` 再挂 `watchTurnEnd`；`BUSY_STALE_MS` 15 分钟兜住没收到的 turn/end。
- 90 秒兜底改成「她还在忙就 30 秒后再看」，不再到点硬清。

### 六、设置页「去上网页存」点了没反应（issue #12，@TulleyT）

`lib/client.js` 那张「还没存 B 站登录」的卡上，按钮写的是 `onClick: () => showTab('bili')`。而 `showTab` 是**判据**（`const showTab = (id) => tab === id`，只回答「现在是不是这一页」），切页是 `setTab`。返回值被丢掉——不跳页、也不报错，看起来就是点了没反应。从 0.6.1 起就这样，一直没人点到过。

改成 `setTab('bili')`，并加了一条测试守这个**类型混用**：判据不许出现在返回值被丢弃的位置（`=> showTab(` 在 `lib/client.js` 里应当为零处）。

### 七、`bili_speak` 的说明跟着开关走

原来不管说话功能开没开，工具说明都写着「可以给你今天看过的某个视频留一条评论」；而关着的时候身份文档里**没有**「在网上说话」那一节（`lib/selfdoc.js` 按同一个开关判断）。一边说能说、一边一句不提，两个来源当场打架。

现在 `lib/speak.js` 的 `description` 是 getter，读模块级状态；`registerSpeak` 启动时按当时读到的配置定一次，`execute` 里再同步一次。关着时只留一句不带任何许诺的短说明——它不承诺发得出去，也不解释为什么发不出去（说「开不了」等于告诉她有个开关在管着这件事）。

### 八、出门干活时她把工具当成「屋子里的东西」，自己把自己劝退了

真机第一趟出门口袋：让她「用 growth_commit 记一条今天出门的事」，她回「这件事我做不到……growth_commit 就是屋子里的东西——它只记我自己说的话，归在那边，不属于这边的地界」，然后提议在口袋里另写一张纸。整趟 `events.jsonl` **一条没写**（大小与出门时的 baseline 一模一样），回家清单空着，看起来像功能坏了。

功能没坏，是提示词自相矛盾：

- `outingWakeText`（`lib/observe.js`）第三句「只有一件：你自己的屋子里的东西不要动——那不是这趟该碰的」；
- `toolBrief`（`lib/persona.js`，会被身份快照**原样带出门**）「上面这几样是你自己的屋子里的东西」。

两句都把**工具**和**屋子**黏在一起。她据此推理：growth_commit 记的是「我自己说的话」→ 归属屋子 → 这趟不许碰 → 拒绝。逻辑自洽，所以再让她写几次也一样。要禁的从来是**家里那堆文件与记录**（`attachAwayGuard` 挡的也只有路径）。

改法：

- 出门首轮改成「我自己屋子里的**文件和记录**不要动」，并显式加一句「工具不是屋子里的东西。这条对话给我什么，我就用什么；用它写下的东西照样记在我自己的账上，那是应该的，不是越界」；
- `toolBrief` 改成「上面这几样是你自己的工具，跟着我走，在哪儿都能用——它们不是屋子里的东西」，并补一句「在外面用它们写下的东西照样记在我自己的账上」；
- 顺带修一处**事实错误**：回家卡的口袋分支原来写「你这边没有她可用的工具」——她的那几个工具是插件级全局注册的，口袋里一样在手上（只是没有那个工作区的 `bash`/`read`/`write`）。改成如实说明，空清单的原因指向「她这趟没写」。

两条新用例：出门首轮必须点明「文件和记录」、必须显式把工具摘出来、且原来那句不许再出现；`toolBrief` 不许再把工具说成屋子里的东西。

### 九、「叫醒被挡住」这件事以前不留痕

0.7.4 给手动 `/wake` 加了「她不在家就不叫」的闸门，但那道闸门是**静默**的：`wakeNow` 在最前面 `return { ok: false, away, why }`，`log()` 还没定义，一行都不写。

后果是事后没法验证。真机上出门期间点了一次「叫她一次」，日志里空空如也——分不清是「用户其实没点」还是「点了被挡回去」。当时只能靠反证：全库 `meta wake:` 标记共 7 条，最后一条在出门开始**之前**，出门窗口内一条都没有，据此推断「没被误唤醒」。这个推断成立，但它证明的是反面，不是正面。

现在挡住的瞬间落一行 `叫醒被挡住了（outing）：此刻在外面：出门口袋 · 已 1 分钟`，走 `logLine` 直接写盘（`deps.log` 那时还没就绪），顺手也转发给宿主 logger。出门那次用例里加了两条断言钉住它：必须有这行、而且得说清她在哪儿。

### 十、日志：该记的没记，不该记的刷屏

用户 让把「对查 bug 很重要、但现在没有任何规则去记」的东西全修一遍。查下来是两头都出错——**关键路径一声不响，噪音路径每 60 秒写一行**。

**噪音这头（用户明说的重点：成功的心跳不要记）**：

- `away 此刻在外面：X · 已 N 分钟` 以前是每次 tick 都写，出门一整晚就是几百行同样的字。现在只在**这一趟第一次**看到时记一行（内存里存 `awayLogged`，key 由 `kind|sessionId` 组成），回家清空；只有台账**冲突**（出门与请神同时 active）才每次都记——那是真的异常，不能去重。
- `quiet 今天已经记过「没有该问的事」，不再重复写` 这句本身就是那句「不再重复写」，却每 60 秒重复一遍。事件流里已经有 `quiet:<dk>` 了，日志不需要说第二次，直接删掉这行。
- `skip`（配额满、她正在说话）0.7.2 起已经按「同一小时 + 同一原因只记一条」去过重，本次不动。

**缺口这头（以前出事现场无痕）**：

1. `lib/store.js` 的 `appendEvent` 是所有人写事件的唯一入口，它的两个失败点（`validateEvent` 拒收、`appendFile` 写不进）以前**一句话都不留**，全靠调用方自觉。0.7.4 那三个 `appendEvent` 参数错位 bug 之所以在 0.6.x 潜伏了整个版本线，就是因为它被 `.catch(() => {})` 吞掉了。现在两个失败点各自 `logLine`（`事件被校验拒收：type=… source=… 原因` / `事件没写进去：…`）再照原样 `throw`，调用方语义不变。
2. `lib/tenant.js` 这个文件以前**一行日志都没有**。`checkCaller` 拒绝一次写入只返回 `{ok:false, why}`——而「她写了但没落盘」正是最典型的故障形态。现在拒绝时落 `写入被拒（不在这个家）：tool=… session=… cwd=… root=…`；`guardWrite` 的「家被另一个实例占着」也补一行。
3. `lib/restrict.js` 的守卫拒绝以前只说工具名，不带会话、不带参数；`lib/identity.js` 的 `attachAwayGuard` 连工具名都不记。现在两边都补齐：`挡住了一次不该有的调用：<工具> · session=<id> · <参数摘要>`、`在外面挡住了一次伸回自己屋里的调用：tool=… 碰的是「<命中路径>」 · session=…`。
4. `/config` 保存的两处静默 400（白名单拒收、工具名校验拒收）补日志。自动保存是**整表提交**，只要有一个顶层键没登记，整张表都存不进去，用户只看到「没存上」——历史上真出过「漏登记 bili 组」那次。
5. `lib/say.js`：屋子没接上时补一行（「设置页说了话她没反应」最常见的根因）；她一条都没说时补一行 `say: 递进去了，她这次没说话 session=… waited=…ms`（她开口了的话事件流里本来就有，不再重复）。
6. `lib/log.js` 的 `scrub` 以前把自家标识符也当凭据抹掉：`session-<uuid>` 有 42 个字母数字字符，正好撞上「40 位以上字母数字混杂」那条规则，于是日志里全是 `会话 ***`、`woke ***`——**要查「是哪条会话出的问题」时日志一个字都给不出**。现在先把 `session-<uuid>`、`session-<短名>`、`ev_<ULID>` 三类摘出来，跑完脱敏再放回；真凭据（`SESSDATA`、`bili_jct` 等）照旧抹掉。

### 十一、出门口袋排到她的家下面，也能接回上次那条会话

用户 看的是侧栏：口袋是第一次出门时才建的，比她的家晚，却排在它上面——侧栏第一眼看到的是「出门口袋」，不是「大肥鱼的家」。要的顺序是 ①大肥鱼的家 ②出门口袋 ③之后才是宿主本来建的那些。

排序走宿主的正规入口，**不手改 `workspace.json`**——那是宿主的内存态，手写会被下一次写盘覆盖：

- `lib/pocket.js` 新增 `findPocketWorkspace(ctx, config)`：只看不动，按路径认出已登记的口袋工作区；启动时排序要用它，而排序不能为了排序先把目录和登记造出来。
- 新增 `ensurePocketOrder(ctx, { pocketWsId, homeWsId })`：`workspaceRegistry.insertBefore(口袋, 家的下一格)`。已经在紧挨着的下一格就什么都不做（幂等）；老宿主没有 `insertBefore`、或表里找不到某一方，返回 `{ok:false, why}`，调用方只记一行日志，不挡任何事。
- `lib/index.js` 在 `bootstrapHome` 之后跑一次。**放在每次启动**而不是只在建口袋那一刻：老用户的口袋早就排错了，得让他们升级后第一次启动就自己归位。

第二件事：送她去口袋以前一律新开一条会话，现在也能接回上次那趟。后端 `/outing` 的 `sessionId` 复用逻辑本来就是两类工作区共用的一条路（按 `cwd` 校验是不是同一个地方），口袋的 `cwd` 是固定的，天然对得上——缺的只是数据与开关：

- `GET /outing` 的 `pocket` 多一个 `last: lastOutingForCwd(...)`（台账认 `cwd`，和普通工作区同一套）。
- 出门页口袋卡多一个勾选框「接着上次那趟」，只在有上一趟时出现；不勾就是新开一条。

### 十二、请神也要走完同一条回家审查

用户 批的五条。设计 `docs/E-出门与请神-方案.md` §5 早就定死「两条路共用的四件事」——同一套身份判据、同一套防改自己、**同一套事件标记与回家审查**、同一个调度暂停。出门那条早就做完了，请神这条一直缺：结束请神只做一次 `releasePossession`，没人比对事件流、没人看这趟写了什么、也没有 `possess-reject:` 标记。等于说，请神期间她写下的一切默认全算，文件被人动过也一样算。

- **身份放行**（`lib/tenant.js`）：`checkCaller` 在出门分支后面加一条 3.6——请神期间，被上身的那条会话可以把东西写回她自己的家。判据与出门同源（`activePossessionSync`，从 `possess.js` 搬到 `outing.js` 是为了断开 `tenant → possess → identity → tenant` 的环，`possess.js` 只做 re-export）。身份写入那条路仍然 `outsideOk:false`，请神期间她也改不了自己。
- **结束即结算**（`lib/observe.js` 的 `POST /possession` `action:'end'`）：在 `releasePossession`（一调用 active 就没了）**之前**读出台账里的 `baseline` / `startedAt`，跑 `verifyEvents`；被改写就判 `tampered`，这趟先不算数（她本人照样回来，挂载照拆），只等复核。其余按 `kept` / `rejectedIds` 拍板：整趟不算 → `eventsSince` 里非 meta 的条目全标；挑着不算 → 只标挑中的。标记写成 `meta possess-reject: <id…>`，再由 `deriveSelf` 跳过——与 `outing-reject:` 同一套机制。
- **复核**：新增 `POST /possession { action:'review' }`，只处理 `status:'pending'` 的那一趟，文件还原就当场收下（与 `/outing` 的 review 语义一致）。`GET /possession` 补齐 `verify` / `since` / `pending` / `pendingReview`，界面不用自己算。
- **基线换成全文件哈希**（`lib/outing.js`）：`snapshotEvents` 多记一个 `hash`，`verifyEvents` 比的是**开头 `baseline.size` 字节**的哈希——追加不影响这一段，所以「追加了，但把前面某行改了」也躲不掉；只有尾部哈希的旧基线退回原来的尾部比对，不会让历史台账集体变成「判不了」。
- **趟次标记**（`lib/capture.js` / `lib/derive.js`）：日记的 meta 在出门的 `trip:` 之外再认 `possess:<startedAt>`；`deriveSelf` 同时认 `outing-reject:` 与 `possess-reject:` 两个前缀。
- **驳回话术的落点**抽出 `rejectNoteToHome`：请神那条是别人的对话，不该在那儿吵她认不认——话送到**家里**那条会话；家里没人开着就排队等她回来。出门那条也改用同一个落点。
- **回家审查卡分两栏**（`lib/client.js`）：点「结束请神…」先摊开——左栏逐条列出这趟她写下的（默认全勾），右栏是事件流比对结果与三个按钮（这趟收下 / 整趟不算 / 再等等）；`status:'pending'` 的那趟单独一张卡写清原因，文件还原后点「复核一次」。文案跟结算保持一致：说「不算数」就说清几条被跳过。
- **审查列表不摆记账行**（`lib/outing.js` 的 `eventsSince`）：`capture` 每写一条成长都会补一行 `meta seen:<iso>`，原先它被当成条目摆进审查卡——人看到的是一串数字和英文，勾掉它不改变任何东西，只会往台账里塞一串看不懂的 id（2026-10-30 真机反馈）。现在 `seen:` 一律不进列表；她写的话和 `diary:` 照旧留着。

### 十三、出门与请神的文案换成第三版

「出门」页原来那套话是写给懂这套机制的人看的：事件流、基线、复核、字节数、会话短号。用户把 `docs/F-出门文案-两版对照.md` 从头改过一遍（第三版），这里照它替换。

- **术语**：「出门口袋」→「工作园区」（`lib/pocket.js` 的 `POCKET_TITLE`，登记仍按路径认）；「收下」→「算数」；「复核」→「核对」；「事件流」→「记录」。界面上不再出现字节数与会话短号，状态词改成「还没回来 / 等着核对 / 这趟不算 / 已算数」。
- **新增一张说明卡**（`lib/client.js` 的 `OUTING_INTRO`）：出门页最上面一块，文字由用户自己写（2026-10-30，六段：功能定位、实验性提醒、工作园区、送她出门、请神）。写说明只改这个数组，一段一个元素；渲染时「送她出门：」「请神：」的冒号前会加粗成小标题。
- **两处事实纠正**：护栏只作用于**被接管的那一条**对话，不是所有对话；结束请神只能在界面里点，不是「只能由用户消息覆盖」。请神两块与出门那块共三处口径一致（「分不出谁在打字」「屋子、记忆、对话、配置」「只有这条受影响，别的对话照常」）。
- **`pushback` 的语义**：标出来的是「她拒绝过或推翻过的」，不是「不想放弃的」。
- **服务端话术同步**：`verifyEvents` 的四种 why、`awayLine`、请神的 `possessionText`、`GET /outing` 的 warning 都换成同一版口语；复核接口的 409 也说「等着核对」。纪念品说明按实际落点写「她家的纪念品文件夹（按日期分）」。

### 十四、她可以开口问了：请求事件

以前她能「要」的东西是定死的：R3 只能申请改一条已有规矩，纪念品只能在出门收尾时问一句。想换作息、想今天歇一天、想问一件事，都没有出口——只能写在话里，等人自己看见。这一版给她一条正规的出口，也给那个人一个明确的「同意 / 不同意」。

- **新事件 `ask` / `answer`**（`lib/schema.js`）：都只由宿主写（不在 `HER_TYPES` 里，她伪造一条 `ask` 就等于替自己批准了）。`ask` 带 `kind / subject / options / reason / value`，`answer` 用 `askId` 指回问的那一条，只认 `approve / reject / later`。
- **新工具 `ask_owner`**（`lib/ask.js`）：问一句话，弹一张卡。频率写死在代码里——**一天 1 次、一周 3 次**，不进配置：一旦可调，它就变成「让她多问几次」的旋钮，而这件事的重点是她不得不问。没人在线时记下「问了、没答」，不挂第二张卡。
- **只有两种 kind 真能改东西**：`time` 同意后改 `window` 与 `wakesPerDay`（0–4）；`rest` 同意后写一条 `meta rest:<日期>`，`scheduler.tick` 开头据此让家里这天不叫她。`rule` 只记账（那句话必须由她自己写进事件流），`need-file / need-tool / other` 只记录「问过、答过」，不落实任何权限——否则一次点头就能拓宽工具面，那等于自改设定。
- **被驳回不追着问**：只写一条 `meta ask-no:<id>`，不重提、不弹第二次；她下一轮从上下文里自然知道。
- **「以后再说」单独记**（`meta ask-later:<id>`）：点「以后再说」不等于不同意——混进 `ask-no:` 以后就分不清「她问过、被人否了」和「她问过、先放着」。观测台仍按 `answer.ask.verdict` 显示。
- **超过 24 小时没答**：`settleStaleAsks` 落成 `later`（`via: 'timeout'`），不再挂在待答里。
- **观测台**：住所页新增「她的请求」，列出她问过什么、你怎么答的；弹卡答过或超时没答的，可以在这里补答（`GET/POST /dsh-fish/ask`）。
- **桥接**：只做文本兜底与结算路由，不主动推 IM。A 档（有拦截 hook）才可能用消息卡；B 档（没有 hook）只开无副作用的三类；C 档退化成「她下一轮自己提一次」，系统只记录、不承诺裁决。
- **三处都要写，否则她等于没有这个工具**（用户 点出来）：`lib/restrict.js` 的 `FISH_TOOLS` / `HER_TOOLS` 加 `ask_owner`（收窄名单与「手边有什么」那段同源，名单里没有她连名字都看不见）；`lib/persona.js` 新增 `ASK_BRIEF`、由 `lib/selfdoc.js` 挂进身份文档的「我手上有什么」一节（讲清什么时候值得问、上限是多少、被拒之后别再追问）；设置页「手上能用什么」那张卡的数字从「六个」改成「八个」，把「有事问你同不同意」列进去。
- **卡片回来的是 `{label}` 而不是字符串时，选择会被当成「没答」**（2026-10-30 真机，用户）：旧 `picked()` 直接 `String(sel[0])`，对象就变成 `[object Object]`，永远对不上选项；那一次她问了，卡片消失，事件流里却没有 `answer` 行。现在 `picked()` 拆 `label / value / text`，`ask.js` 的 `askChoiceIndex()` 再兜一层「去空白 / 纯数字当列表下标」，认不出时**不再猜**，只把 `code` 与原始回执写进日志（`她问了却没结算：NO_MATCH · … · ask=<id>`）。

### 十五、出门页对所有人可见，第一次进来先确认

- **不再按「开发副本」藏页签**：`lib/client.js` 删掉 `devMode` 状态与 `TABS.filter(...)`，出门页常驻（`...TABS.map(...)`）。`/outing` 仍带回 `dev`，留给别的本机判断，但不再决定页签显不显示。
- **门改成页面里的一次性确认**：说明卡上方多一张「先确认一下」，写明这是测试版、最坏结果不是数据坏了而是她可能把不该看的内容写进日记；点「我知道了，开始用」→ `POST /dsh-fish/outing { action: 'ack' }` → 配置里记 `outing.ack: true`，之后不再问。
- **按钮挡法**：没确认时「让她去园区」「让她去这个工作区」「请她上身」三个按钮 `disabled`，并给出「先点上面的『我知道了』」的提示；确认后照旧按「她已经在外面 / 没选目标」判断。
- **配置**：`lib/settings.js` 的 `DEFAULTS` 新增 `outing: { ack: false }`，`normalizeConfig` 里补布尔化（老配置没有这一组）；`GET /outing` 回包新增 `ack`。
- **只在界面挡，不加服务端硬门**：服务端拦会把命令行调用与现有路由用例一起挡掉，而这里要挡的是误点。
- **测试**：`test/principle.test.mjs` 与 `test/outing.test.mjs` 里三条「按 devMode 藏页签」的断言改成「页签常驻 + 有确认门 + POST 能写 ack」；新增 1 条路由用例「ack 默认 false，点一次才写进配置」（`test/outing-route.test.mjs`）。
- **零工作区的新用户也走得通**（脚本模拟，维护者本地的一次性脚本，15/15 通过）：GET 不抛错、`workspaces` 为 `[]`、`ack` 为 `false`、园区路径算得出来；点确认后再点「让她去园区」会建目录、登记成工作区、建会话、台账落一条 active，回家也正常；登记失败（`registry.create` 抛错）时退回 `sc.create({ cwd })`，照样出门。
- **页签位置挪到「上网」和「记忆」中间**：`TABS` 顺序改为 状态 / 成长 / 住所 / 上网 / 出门 / 记忆 / 插件 / 原理 / 数据 / 反馈——它是「她离开家去干活」，跟上网同属出门一类，放在记忆之前更顺。`test/principle.test.mjs` 的页签顺序断言同步改。
- **老用户的「出门口袋」也跟着改名**：`POCKET_TITLE` 0.7.6 就改成了「工作园区」，但**已经登记过**的工作区标题还留在旧名上。`lib/pocket.js` 新增 `retitle()`：认到旧实体就用宿主的 `ws.setTitle('工作园区')` 改掉（registry 自己没有 rename，`lib/home.js:74` 踩过同一个坑）；出门页建园区时顺手改，启动时 `ensurePocketOrder` 也顺手改——老用户重启后侧栏就是「工作园区」。改名失败只当没改，不挡出门。

### 十六、她开始听了：每几轮记一句你说过的话

- **新事件 `heard`**（`lib/schema.js`）：只由系统侧写，不在 `HER_TYPES` 里——`source: 'tool'` 写它会被 `NOT_HER_TYPE` 拒掉，她没法自己造一条「他说过」。
- **只留一句原话**（新增 `lib/hear.js`）：按句号/问号/叹号/分号/换行切开，取最长的一句，去掉两头空白；短于 8 个字不记，超过 160 字截断加省略号。不解释、不加工、不改写。
- **什么时候写**：默认每 3 轮（设置页「每几轮记一句你说的话」，`memory.hearEvery`，0 = 不记，范围 0–50）。`lib/turns.js` 在结算一轮之后、判断要不要换会话之前调用；`lib/say.js` 在她主动说了一轮之后也接一次。写失败只写日志，不让这一轮因为她记不住而失败。
- **翻到时是「他说：……」**：`renderRecall` 对 `heard` 单独渲染，不混进她自己的口吻，超过一天带「N 天前」。旁听是凭据，不是她的自述。
- **事件格式仍是 v1**：`heard` 只是新增类型，已有字段语义没变；`readEvents` 对未知类型本来就宽容，备份门只按 `v` 判完整性。理由与前一版的 `voice` / `ask` 相同，`EVENT_SCHEMA_VERSION` 不动。

### 十七、翻回忆：不再只翻一个月，也不再只翻最近五条

- **默认全部时间**：`RECALL_DAYS` 30 → 0（0 = 不设时间窗）；`days` 参数保留，她可以自己说「就翻最近一周的」。
- **默认 8 条**：上限仍是 20；5 条常常不够把一件事的来龙去脉串起来。
- **可以只看一类**：`her_recall` 新增 `kind`，比如只翻 `heard`（你说过的话）。
- **显著性回流到检索**：固化过的条目 +3，被 `test` / `answer` / `revise` 引用过的每条 +1（封顶 +3）。以前 `deriveSelf` 算出的重量只用于展示，检索看不见它；现在两边同源。`deriveSelf` 失败时降级为不加权，检索照常。
- **每条带「多少天前」**：只给日期她得自己换算，容易错。
- **`searchEvents` 兼容旧调用**：`{days, limit}` 照旧，`rows` 里多一个 `ago`，`weigh` 默认开。

### 十八、记忆体检：她记得清不清楚，可以查一遍

- **只读诊断**（新增 `lib/health.js` 的 `examine(events, { now, growthDays, staleDays })`）：拿账本按现在的规则算一遍，报四件事——① 两句话对不上（直接复用 `deriveSelf` 的 `tensions`，不另立一套口径）；② 冷掉的判断（没固化、`STALE_DAYS=21` 天以上没再被提起）；③ 快固化的（被提起 2 次或已被检验 1 次，差一步）；④ 总量（记录数、跨多少天、类型构成——`meta` 是系统便签，不算她记下的东西）。
- **出口**：`GET /dsh-fish/health`（`lib/observe.js` 的只读路由，非 GET 一律 405）；设置 → 记忆页新增「记忆体检」卡，点「查一下」才请求，不自动轮询、不写事件、不落盘。
- **只给她之外的人看**：这些数不进身份文档、不进工具、不进她的界面——体检不是她的自我指标，撞不到「不读自身数值」。
- **同一句话只列一条**：一句判断一条事件，反复说过几次就有几条；报告按原话去重，否则读起来像复读。矛盾对也按无序对去重——`detectTensions` 会正反各看一次，同一对别占两行。
- **空账本说「还太早」**：`empty: true`，界面不把它当成 0 分。
- **测试**：`test/health.test.mjs` 8 条（空账本、矛盾对、冷掉、快固化 ×2、固化后不再列出、类型构成、只读不改事件流）。

### 测试

`node --test` → **1001 passed / 0 failed**。这一版累积的新增用例：4 条锁语义（串行、陈旧接管、超时不硬闯且不删别人的锁、抛错也收锁）、2 条 `bootstrapHome` 只读（不建会话、连工作区也不建）、2 条 `ensureTalkSession` 等锁（有会话则复用、没有则说清楚失败）、9 条升级自检（版本比较、三种 `file:` 写法、源目录新旧两向、无依赖/无版本/坏 json 静默跳过、两个 profile 各钉不同源目录时认「装进去的那份==正在跑」的那个）、1 条设置页卡片结构与位置、3 条匿名 buvid（PR #10）、3 条叫醒间隔与不抢轮次（PR #11）、1 条设置页切页不许把判据当开关（issue #12）、2 条工具说明随开关变、2 条「工具不是屋子里的东西」（出门首轮 + 工具手册）、1 条脱敏例外（自家会话 id / 事件 id 必须留着，凭据仍要抹）、2 条心跳（一趟只记一行；出门与请神同时开着每次都记）、8 条口袋排序、识别与改名（排错时挪一次、已到位不动、家在末尾、老宿主无 `insertBefore`、缺 id / 同 id、`findPocketWorkspace` 命中与未命中、老标题「出门口袋」建园区时改掉、启动排序时也改名）、7 条请神结算链路（请神期间写回自己家 / 别的会话照拒 / 身份仍改不了、取消勾选写 `possess-reject:` 且状态 done、整趟不算自动标非 meta、被改写转 `pending` 且 review 收下、`deriveSelf` 认两个前缀、标记真落盘、审查列表不摆 `seen:` 记账行）、**1 条「追加前把前面的行改过照样抓得住」**、8 条请求事件（配额 1 天 1 次 / 1 周 3 次、`time` 同意真的改配置并留 `ask-time`、`rest` 同意后家里不叫她、驳回只记 `ask-no` 不动配置、一条只能答一次、超 24h 落成 `later`、`source: 'tool'` 写不了 `ask`、观测台 `/ask` 的 GET/POST）、1 条「她得知道自己有 `ask_owner`：白名单 / 手边清单 / 身份文档三处都写上」、1 条「卡片回来的是对象还是字符串都要认出来（含认不出时说认不出）」、1 条出门确认门（`ack` 默认 false，点一次才写进配置）、1 条「以后再说」记 `ask-later` 而不是 `ask-no`、11 条旁听与回忆新默认（挑句/太短/截断、每 N 轮才写、`hearEvery=0` 不写、tool 侧写不了 `heard`、`heard` 渲染成「他说：」且带「N 天前」、默认全时间翻得到 200 天前、`kind` 只看一类、显著性加权排前、上限 8）、9 条记忆体检（空账本、矛盾对、同一对正反只列一条、冷掉、快固化 ×2、固化后不再列出、类型构成不算 meta、只读不改事件流）。

## 0.8 以前

[0.1.0 至 0.7.5 完整改动记录](CHANGELOG-before-0.8.md)
