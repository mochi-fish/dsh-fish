# 文档入口

- **安装与使用**：[README](../README.md)
- **近期变更摘要**：[CHANGELOG](../CHANGELOG.md)
- **发布记录索引**：[docs/releases/README](releases/README.md)
- **完整历史变更**：[docs/releases/CHANGELOG](releases/CHANGELOG.md)
- **检索考卷（诊断工具，不是 CI 门槛）**：[tools/README](../tools/README.md)

## 给第三方插件作者

先看 [第三方适配指南](第三方适配指南.md)（适配与替换的分界、稳定 / 实验 / 内部三层接口、能力登记口、验收与拒绝项），再按要接的东西挑：

- 写独立插件、加工具：[插件约定](插件约定.md)、[插件扩展与接入](插件扩展与接入.md)
- 送素材：[素材契约](素材契约.md)
- 接聊天软件：[桥接契约](桥接契约.md)、[认人判据](认人判据.md)
- 换记忆后端：[记忆后端协议](记忆后端协议.md)
- 改界面 / 另做一套：指南第 10 节「UI 改动的三条路」；现有观测台说明见 [webui](webui.md)
- 兼容与排障：[宿主适配与接线](宿主适配与接线.md)、[troubleshooting](troubleshooting.md)

提交前读 [CONTRIBUTING](https://github.com/mochi-fish/dsh-fish/blob/main/CONTRIBUTING.md) 与 [AGENTS](../AGENTS.md)。

下面这些是设计与契约说明，改代码前按主题查阅：

- [认人判据](认人判据.md)：哪条会话算她、桥来信怎么认。
- [素材契约](素材契约.md)：第三方工具返回的内容怎么进她的记忆。
- [troubleshooting](troubleshooting.md)：常见故障排查。
- [插件扩展与接入](插件扩展与接入.md)：第三方插件的接入方式、授权与边界（概览）。
- [外接扩展插件适配规则](外接扩展插件适配规则.md)：按扩展类型逐条的适配细则与验收清单。
- [第三方适配指南](第三方适配指南.md)：适配与替换的分界、稳定/实验/内部三层接口、申请与验收流程。
- [插件约定](插件约定.md)：独立兼容插件的包声明、安装期与数据边界。
- [投影标注设计](投影标注设计.md)：身份文档里的判断、规矩、历史怎么带时间/来源/状态，以及字数退让顺序。
- [记忆后端协议](记忆后端协议.md)：可选记忆后端的契约、申请—确认与迁移事务。
- [宿主适配与接线](宿主适配与接线.md)：DSH 升级、登录失效、会话恢复、生命周期和源码烟测。
- [档案层字段契约](档案层字段契约.md)：原文档案的字段、来源与脱敏口径。
- [webui](webui.md)：观测台（本地 beta，默认关）的访问、数据边界与接口。
- 压力面板设计与回测：`session-pressure-design-v1.1.md`、`session-pressure-ui-v0.3.md`、`composite-pressure-v0.1.md`、`composite-pressure-v0.2.md`、`pressure-backtest-v0.1.md`、`session-capacity-advice-v0.1.md`、`tool-retention-diagnostics-v2.md`。

链接规则：仓库门面的 `README.md` 与 `CHANGELOG.md` 里指到 `docs/` 的链接写 GitHub 绝对地址（npm 页面上相对链接打不开）；`docs/` 内部互链、以及这里指向随包发布的根文件（README / AGENTS / CHANGELOG 等）的链接写相对地址（仓库里和 npm 包里都能点开）。不随包发布的根文件（如 `CONTRIBUTING.md`、`SECURITY.md`）写 GitHub 绝对地址，免得 npm 包里出现死链。
