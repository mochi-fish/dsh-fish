# 改这个仓库之前

给要动这份代码的人（或 AI）。机器查得了的规矩都在测试和 CI 里：`node --test`（CI 在 Node 20 / 22 / 24 和 Windows 上跑，另有零依赖、`npm pack` 白名单、文档基线数字、`scripts/build-client.mjs --check`、`scripts/build-map-html.mjs --check`、`tsc --noEmit`）。红了照失败信息改；**不许为了变绿删断言、改快照断言**。

下面只留测试查不出来的判断。违背任何一条，测试全绿也算改坏了。

1. **人格只能从事件长出来。** 不加任何让用户直接指定「她是什么样的人」的入口：性格、好感度、亲密度、人设、情绪，界面上和配置里都不行。称呼类配置（`owner.pronoun`、`self.pronoun` 这类）只换一个字，不算。导入别人养过的那一位：只写 `seed`、只在还没有 `seed` 的一局生效、不带成长结果。
2. **`events.jsonl` 只追加。** 不删、不改、不重排；「让她忘」是降低召回，不是删行。只加新事件类型不用升 `EVENT_SCHEMA_VERSION`；改字段语义、可选变必填、删字段要升版本、写迁移，并在 `CHANGELOG.md` 写明。
3. **禁止项靠代码，不靠提示词。** 不给路径、不给工具来挡；不要在提示词里写「你不可以读设定」（那是诱因）。任何新的输入口（新工具、新接口、新的外部文本源）都过 `lib/guard.js`。
4. **她读到的文本里指主人写 `{T}`**（`lib/pronoun.js`，出口过 `fillOwner`）；界面文案只写「你」。测试只扫界面那一侧。
5. **桥和私人工具都留在仓库外。** 不把 IM 协议、登录、收发塞进插件；桥只走 HTTP 投递和工具白名单（契约在 `docs/桥接契约.md`，认人在 `docs/认人判据.md`，素材在 `docs/素材契约.md`）。白名单只做加法。
6. **认会话 id，不认工作目录。** 不要放宽 `lib/claim.js` 里 `isBridgeMessage()` 的 `kind` 判据。
7. **工具写进她的身份文档，先写处境（什么时候想起它），再写动作**；参数、枚举、默认值只留在工具自己的 `description`。
8. 动了升级 / 迁移脚本（`scripts/fix-legacy-link.mjs`、`lib/selfupdate.js`），同步改 `README.md` 的升级表和 `docs/releases/` 的逐版说明。
