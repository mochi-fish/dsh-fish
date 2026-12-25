# 更新通道

默认 `release`，以 npm 官方 registry 为准：官方源能连上就用它，连不上才让 npmmirror 镜像和 GitHub `/releases/latest` 兜底，取兜底里最大的稳定版。镜像可能滞后，也可能报出比 GitHub 正式版更高的假版本，所以官方可达时不采信镜像；官方不可达时，镜像也不能超过 GitHub 正式版。GitHub 这一路再排除草稿、预发布及非正式版本号。镜像与官方源同步有几十秒到几分钟的滞后，所以只取最大、不取先回来的。任一源不可达不影响其余源给结论——api.github.com 在国内时通时不通，未登录还有每小时 60 次的限额。不读 `main` 分支快照，也不认任意 tag：那些可能代表还没正式发布的代码。npm 元数据中的 `dist.integrity` / `dist.shasum` 会随检查结果保存，并在下载镜像包时核对；下载使用正式版本对应的 npm 包并核验包名、版本和入口；若正式 Release 尚未发布到 npm，下载明确失败并保留当前安装。

`beta` 只跟 main 上一次 CI 成功的提交（`test.yml` 的 `workflow_runs[0].head_sha`），再读取该 SHA 的 `package.json`；红着的提交不进 beta，代价只是晚一个提交。同一包版本的不同 commit 仍算更新。下载与安装都锁定完整 SHA，拒绝分支名或短 SHA 替代。安装脚本沿用退出宿主、备份、校验、失败回滚和重启步骤，成功后记录安装通道与 commit；beta 的备份目录带 commit 前缀，换提交不会叠在旧备份上。

安装脚本对已下载归档执行内容核对：`pnpm add github:…#<sha>` 会重新拉一份 beta 归档，release 也可能因缓存或同版本锁定而保留旧目录，包名、版本和顶层目录名都不足以证明装上的就是下载时验过的那份字节。安装脚本会把 `node_modules/@ssamurias/dsh-fish` 里每个文件按 SHA-256 与本地验过的归档逐一对上；`package.json` 解析后仅忽略包管理器补入的 `gitHead`，忽略对象键顺序和排版差异，再核对全部字段，入口、模块类型、依赖和脚本均不能变化。归档里没有的、内容不同的、缺入口文件的，一律回滚到升级前的备份。仓库归档里还带着测试和 CI 文件，它们本来就不进 `node_modules`，所以只要求「装进去的每一份都能在归档里找到同一份」，不要求两边文件数相同。切回 release 前会先清掉旧 beta 的包解析，避免同版本号被 pnpm 判成 `Already up to date`。

Windows 安装脚本先关桌面主进程，再关 host（[#279](https://github.com/mochi-fish/dsh-fish/issues/279)）。host 是主进程的子进程，主进程没要求它停时，它只要退出就会被报成崩溃，与退出码无关。主进程号取自 host 的 `process.ppid`，关之前核对镜像名与当前 exe 一致，对不上就只关 host；全程按进程号，不按镜像名，也不用 `taskkill /T`（脚本自己就在这棵进程树里）。主进程 10 秒内没退出时记进 `last.log` 并继续。重开应用前清掉从 host 继承的 `ELECTRON_RUN_AS_NODE`，否则 Electron 会以普通 Node 启动、没有窗口。脚本开头把 System32 放到 `PATH` 最前：Git for Windows 的 GNU `find` / `timeout` 若排在前面，等待会被跳过，进程检查也会失效。

`test/selfupdate-win32-run.test.mjs` 在 Windows CI 上真的执行这份脚本（走 `armInstall`、wscript 和 `.vbs`），核对主进程先没、host 后没，两者都没了以后仍能装完并重开，重开时环境里没有 `ELECTRON_RUN_AS_NODE`，同名的无关进程还活着，以及父进程不是同名应用时只关 host。测试里的主进程和 host 都是改名的 `node.exe`，pnpm 是假的。**没有测到的是 Electron 本体**：真实的 DSH Desktop 是否不再弹窗、窗口是否重新出现、安装体里 host 的父进程是否就是主进程，仍需真机确认。

检查过的目标会落盘（`updates/verified-target.json`），下载只接受 24 小时内检查过的那一个目标；服务重启、换个页面点下载都仍按它校验，不会退回「只要版本号形状对就下」。这个文件只是防误操作的界面闸门，**不是安全边界**：能写数据目录的同进程插件或本机程序仍可改它。仅 npm 官方源提供的 `dist.integrity` / `dist.shasum` 会保存为下载校验依据；镜像或 GitHub 返回同版本时不会采信镜像自报摘要。设置页选择通道会作废此前准备的下载与检查目标，并把界面提示从「有新版」改成「切回正式版」。下载/安装进行中不能切换；切回 release 时即使正式包版本号相同或较低，也可以用正式包替换 beta。开发用 `link:` / `file:` 安装仍禁止自动覆盖。检查、下载、重启安装继续分别由用户触发；不会自动跟随提交部署。

release 安装前先检查档案 `package.json` 是否声明 `@ssamurias/dsh-fish`，存在时才移除以清掉 beta 解析；只有旧裸包 `dsh-fish` 的档案跳过这一步，继续添加正式包，再由整理脚本停用旧裸包。每次安装的备份目录追加独立事务 ID，重试相同版本或相同 beta 提交也不会混入上次备份的文件。备份失败时终止安装，整理旧依赖失败时回滚；PATH 上的 `pnpm.cmd` 通过 `call` 调用，执行后继续校验。回滚在 `pnpm install` 完成后重新恢复备份里的 `.dsh-update.json`，确保安装通道与恢复后的代码一致。

每次启动 Windows 安装事务时，`updates/` 会准备独立 `recover-update.mjs` 和带有 profile、备份目录、应用自带 Node/pnpm 路径的候选 `recover-last.cmd`。只有安装脚本确认备份中的插件包完整后，才将候选文件移为稳定入口；守卫、脚本准备或进程启动失败不会覆盖上一份可用入口。当插件目录损坏到无法加载时，可先运行 `<数据目录>/updates/recover-update.mjs --profile <目录> --data-dir <目录> --dry-run` 核对，再去掉 `--dry-run` 从最近或指定的 `backup-v*` 离线恢复。恢复先暂存现有 profile manifest、lockfile、插件目录与 pnpm `.ignored` 对应项，再还原备份 manifest、lockfile 与 `pkg/`，之后执行 `pnpm install --offline --ignore-scripts`；安装及包目录扫描通过后才写回 `.dsh-update.json`。校验会拒绝链接和嵌套 `node_modules`，普通回退会逐文件比对 pnpm 安装结果与备份包；离线安装或校验失败会回滚 profile 现场并如实报告结果。`--to-release` 仅支持当前 scoped 包及对应 profile 依赖，会将鱼包依赖改为备份包版本、删除鱼包对应的 codeload lock/snapshot 项，并以 pnpm 离线缓存解析出的正式包为准写 release 标记，因此正式版与 beta 备份内容不同不妨碍切回；它不访问网络，若离线缓存缺少该 release 包则停止，不会伪造 release 标记。

安装诊断并入现有 `tools/check-install.mjs`：`--updates --data-dir <目录>` 只输出 `last.log` 尾部、`verified-target.json` 的有限字段和 `backup-v*` 清单，不混入常规自检结果。输出会移除常见凭据、URL 用户信息、已知数据/profile 根路径、系统用户名、Windows / Unix 用户名与常见绝对路径；提交日志前仍应人工检查第三方工具自行写入的内容。

切通道、下载与安装的写请求都要求宿主核实的 `principal.kind === 'owner'`，并校验 JSON、自定义请求头与同源条件；旧宿主未提供主人身份证明时拒绝写操作。仅有浏览器请求头不构成主人身份。

自动测试使用模拟 GitHub、临时 profile 和安装脚本。另在 Windows 本机以 pnpm 10.20.0、本地临时 registry 和独立档案执行生成的安装事务，验证旧裸包升级、同版本 beta 归档切回 release，以及安装后故意改动入口触发校验失败并恢复 beta 字节与通道标记。那次验证跳过真实宿主的终止和重启（终止与重开的顺序现由上面的 Windows CI 用例覆盖，仍不含 Electron），不操作实际用户档案；日志先脱敏再用于评审。
