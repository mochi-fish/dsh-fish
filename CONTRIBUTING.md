# 想改这个插件？先读这页

**欢迎功能 PR。** 这个插件现在的样子有一大半是别人提上来的——B 站扫码登录就是外部提交的功能（PR #17），后来那些提速、界面修正、边角修补也大多来自 issue 和 PR。有人愿意为它写东西，是这个项目能长下去的原因。

只是这里的审查会比一般项目严：它管着一个人几十天的事件流，`events.jsonl` 只能追加，删一行就等于改她的记忆。所以功能 PR 会按下面的硬约定逐条看，也会实际跑一遍、想清楚它跟现有机制的相互作用——**评估通过就会合并，慢不等于不收**。提前按下面的约定写，来回的次数会少很多。

**动手之前先读 [`AGENTS.md`](AGENTS.md)。** 那份只写测试查不出来的判断（人格只从事件长出来、`events.jsonl` 只追加、禁止项靠代码、给她看的文本写 `{T}`……），违背其中任何一条，即使测试全绿也算改坏了。桥接契约在 [`docs/桥接契约.md`](docs/桥接契约.md)。

## 环境

不需要装任何东西。Node 20.11 以上（测试用到的 `mock.timers` 从 20.11 起才齐全），零依赖，没有 install 步骤。

```bash
node --test        # 在仓库根目录，约 45 秒，当前基线 4842 条
```

别写成 `node --test "test/*.test.mjs"`（Node 20 不展开 glob），也别写成 `node --test test/`（Node 26 + Windows 下 `MODULE_NOT_FOUND`）。沙箱里用 `node --test --test-isolation=none`，但有两条跨文件假红，逐文件跑才是准的。

Node 20 上 `test/archive-import.test.mjs` 里依赖 zstd 的 22 条用例会按运行时跳过（zstd 要 Node 22.15+）；CI 的 Node 20 任务同样跳过这 22 条，其余用例照常跑。

**任何一条红都不许提交**，包括看起来"不是我弄的"那条。

## 提 PR 之前

照 PR 模板逐条打勾。机器查得了的都在 CI 里，红了照失败信息改：零依赖和只用内置模块（`test/agents-rules.test.mjs`）、界面守门词（`test/p5.test.mjs`、`test/principle-zoom.test.mjs`）、工具登记（`test/toolmap.test.mjs`）、包名和 `cordis.patch.yml`（`test/client.test.mjs`、`test/agents-rules.test.mjs`）、`npm pack` 白名单（`.github/pack-check.mjs`）、文档基线数字（`.github/doc-check.mjs`）、桥接契约的字段表（`test/bridge-contract.test.mjs`）。

查不出来的那几条在 `AGENTS.md`：设置页只放环境参数、不加人格入口；新输入口过 `lib/guard.js`；给她看的文本指主人写 `{T}`（界面文案写「你」，两者不冲突）。

## 自己的工具别写进这个仓库

想给自家那条鱼加一件只属于你的工具（镜子、专属查询、私人接口），不要往这里加 `plugin/`、`user-plugins/`、`extras/` 目录，也不要往 `lib/` 里塞——`lib/` 跟着 npm 包走，升级时整包替换。

正确做法：在仓库外面做一个普通 DSH 插件，用 `dsh plugin --profile <profile> add "link:<那个目录>"` 装上，再把工具名写进 `config.tools.allow`。完整的说明在 README 的「给大肥鱼加工具或写独立兼容插件」一节。

想发 PR 推荐给别人，就改那一段加一条链接，代码留在对方仓库。

## 报 issue

用 [issue 模板](.github/ISSUE_TEMPLATE) 起头。最有用的信息是三样：

- **版本号**（设置 → 大肥鱼 → 插件，或 profile 里 `node_modules/@ssamurias/dsh-fish/package.json` 的 `version`）
- **DSH 版本**（哪个 profile、桌面版还是 via `node`）
- **`node tools/check-install.mjs` 的输出**（零依赖，插件没加载也能跑）

装了却没反应、设置页空着、重启后崩——先跑一次那个脚本，八成的安装问题它能直接说出原因。

## 安全问题别开公开 issue

能让她说出不该说的话、能把数据目录里的东西发出去、能绕过 `lib/guard.js`——这类不要写在 issue 里，走 [SECURITY.md](SECURITY.md) 里的私有渠道，附最小复现步骤和版本信息。

## 许可

提交 PR 即表示同意你的贡献以本仓库的 MIT 许可发布。若是从别处移植的代码或文字，在 PR 描述里写明来源与授权，否则不会合并。
