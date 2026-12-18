# archive-eval-v2

合成语料派生自 `mochi-fish/trillion-context` 的 `tests/fixtures/history-corpus-v2`：

- 仓库：https://github.com/mochi-fish/trillion-context
- 提交：`38cbbcae963994af5442333ef08abb3163c82f7a`
- 原始目录：`tests/fixtures/history-corpus-v2/`
- 上游来源：https://gist.github.com/ssamurias/7976c41417a809cd9720af4971e4c3ef（作者 ssamurias）
- 许可：MIT，见仓库 `LICENSE`（https://github.com/mochi-fish/trillion-context/blob/main/LICENSE）
- 对话、人物、地点、日期全虚构。

## 原始文件的 sha256

上游 gist 原文（`cat` 未替换前）：

- `sessions-v2.jsonl`：`e90bd7ca76ea9fba7a9867b94056b6ccba59e4fd173e0fad745e12f6ac32933a`
- `questions-v2.jsonl`：`08c47b3132f3bdc43a3ea95fe1e433033bd361c9e79c2ce2e5a8f7d152c60441`

本目录使用 trillion 仓库里的转换版：其中「猫」全部换成「狗」，字节数不变。

## 本目录的转换与 sha256

转换只做字段映射：一条消息 = 一帧，`mid` 变 `tr_<mid>`，`ts` 转毫秒，
`role` 原样放进 `identity`，说话人原样放进 `speaker`，`turns` 为空。

- `frames.jsonl`：`A8EEE77C5E25F8CDFE97C2C980898284910DC5084ECAFDE11F873622456F181B`
- `queries.json`：`D5B334CB8FB8046CC7CE173DEE6162E4C74A6FF61C797787E92F427EE94DE724`

## 考题取舍

考题只保留正题（direct / paraphrase / time / attribution / cross / join /
quote / ordinal / group_attribution / mixed_language / long_query）。

trillion 的 `negative` / `absence` 是前提为假，在档案检索里应该返回事实帧，
不能当负题，所以没有搬过来。真负题、噪声与过滤题另写。
