## 这个 PR 做了什么

<!-- 一句话说清改了什么、为什么要改。有 issue 就写上编号。 -->

## 自检（逐条打勾，全绿才提交）

- [ ] `node --test` 全绿（当前基线 4413 条）
- [ ] 三个依赖字段还是 `{}`
- [ ] 没有新增人格设置入口
- [ ] 新输入口都过了 `lib/guard.js`
- [ ] 加 / 改名 / 删了工具的话，`test/toolmap.test.mjs` 的 `MAP`（或 `lib/toolreg.js` 的 `SCENE_TOOLS`）跟着改了
- [ ] 改了 `lib/client/*.js` 或 `lib/session-pressure-formulas.js` 的话，跑过 `node scripts/build-client.mjs` 重产 `lib/client.js`（CI 另有 `--check` 逐字节比对）
- [ ] 界面文案（`lib/client.js`）没有男字旁的「他」、「四道门」、「三道门」
- [ ] 给她看的文本里指主人的那个字写的是 `{T}`，没有写死「他」（见 `AGENTS.md` 第 4 条）
- [ ] 改了 `EVENT_SCHEMA_VERSION` 的话，`CHANGELOG.md` 里写了迁移说明
- [ ] 没动包名（`test/client.test.mjs`、`test/agents-rules.test.mjs`、`test/selfupdate.test.mjs`、`test/fix-legacy-link.test.mjs` 守着装法；真要动先开 issue）
- [ ] 没有往仓库里加 `plugin/` 这类私人插件目录
- [ ] 动了升级 / 迁移脚本的话，README 的升级表与 `docs/releases/` 下的逐版说明同步改了

## 影响面

<!-- 有没有动 events.jsonl 的写法、身份文档的段落预算、工具面（restrict.js）、设置页？ 动了的话说明回滚是否安全。 -->

## 是不是从别处移植的

<!-- 是的话写明来源与授权；不是就删掉这一节。 -->






