# 检索考卷（C1）

只读的检索回归工具。不改 `events.jsonl`，不调用模型；用来验收时间意图与后续排序改动。

## 跑法

```bash
# 冻结夹具：题目、事件、时间都在 JSON 里，结果可复现
node tools/recall-bench.mjs

# 对当前 ~/.dsh-fish 的真实事件跑（观察漂移，不当 CI 门槛）
node tools/recall-bench.mjs --live

# 机器可读
node tools/recall-bench.mjs --json

# 逐题打印前 5 条
node tools/recall-bench.mjs --verbose
```

换一个数据目录：

```bash
node tools/recall-bench.mjs --live --root "C:\Users\你\.dsh-fish"
```

想一次看全（检索对不对、每轮多等多久、启动、面板、备份），跑 `npm run bench`；它会用到这里的考卷。说明在 [跑分说明](https://github.com/mochi-fish/dsh-fish/blob/main/tools/bench/README.md)，只在仓库里有，不随 npm 包发布。

## 题库

| 文件 | 用途 | 会随她生长变化吗 |
| --- | --- | --- |
| `recall-cases.json` | 冻结夹具，19 条事件、32 道题 | 不会 |
| `recall-cases-100.json` | 诊断卷：引用原卷 32 题 + 111 条新事件 68 题，共 100 题 | 不会 |
| `recall-cases-100.freeze.json` | 100 题的字节指纹（防题目被悄悄改） | 不会 |
| `recall-live-cases.json` | 当前真实事件里挑的 13 道题 | 会 |
| `recall-cases-user.json` | 我们自己的卷子：16 条事件、21 道题，按本机真实账本的形态造（长文小节、只剩时间串的行、同名不同人、判断与原话分开、改口、创作名、标识符） | 不会 |

`recall-cases-100.json` 通过 `extends` 引用原卷，原卷题目、事件、判据一个字都没动；新增 68 题按场景簇切成开发集 38 题 / 保留集 30 题，原卷 32 题沿用开发集，合计开发集 70 题 / 保留集 30 题，同一场景簇不跨集合。题由作者自己写，**不是第三方盲测**。

**这四套的分数 CI 都不看。** 跑分的冒烟测试（`test/bench.test.mjs`）会把冻结的三套各跑一遍，只看跑不跑得起来。要看分数就手动执行：`node tools/recall-bench.mjs` 跑默认的 32 题，`--cases tools/recall-cases-100.json` 跑诊断卷，`--cases tools/recall-cases-user.json` 跑我们自己的卷子，`--live` 对当前真实账本跑 13 题。唯一被测试盯住的是 100 题卷的**题数**（`test/recall-evidence.test.mjs`：100 题 / 开发 70 / 保留 30 / 原卷 32，场景簇不跨 split），不跑检索、不看分数。

冻结夹具里五类：

- **正题**：有这句话，应该翻得到。
- **负题**：没这件事，应该一条都不返回。
- **时间**：带「最近 / 上次 / 最早 / 几天前」的时间意图，期望近期或那段时间的条目在前。
- **归属**：同一句话是谁说的；群友的话不能压过她自己的话。
- **改口**：旧说法被 `revise` 改过之后，不能只翻到旧的那条。
- **噪声**：时区注入这类系统文本，不该被当成她记得的事。

## 指标

- **R@5**：期望条目出现在前 5 条的比例。
- **MRR@5**：第一条命中的排名倒数。
- **首条命中**：明确要求「第一条就是它」的题，实际第一条对不对。
- **假命中**：负题或噪声题返回了任何不该返回的条目。

## 2026-12-01 基线

冻结夹具：

- 32 题；R@5 100%（23/23），MRR@5 0.97
- 首条命中 11/12
- 负题/噪声 9/9 干净
- 失败 1 题：群友的话被最近的闲话压过（A01，归属权重未做）

真实事件（1747 条）：

- 13 题；10 道正题全部在前 5，MRR@5 0.83
- 负题 2/2 干净；噪声 1/1 干净

## 100 题成对对照（改检索前后手动跑）

`recall-eval.mjs` 只算分、`recall-compare.mjs` 把同一份考卷同时喂给「官方检出」和「当前检出」，只比排名：

```bash
# 建一个官方基线检出（只用一次）
git worktree add --detach ../fish-official-9fcee9a 9fcee9a0793b97c8aa2a5f997af8bf3d5211a91a

# 跑对照：--baseline 指官方检出，候选默认就是本仓库
node tools/recall-compare.mjs --baseline ../fish-official-9fcee9a

# 只看开发集 / 只看原卷 32 题 / 加耗时对照 / 机器可读
node tools/recall-compare.mjs --baseline ../fish-official-9fcee9a --split development
node tools/recall-compare.mjs --baseline ../fish-official-9fcee9a --split original
node tools/recall-compare.mjs --baseline ../fish-official-9fcee9a --perf
node tools/recall-compare.mjs --baseline ../fish-official-9fcee9a --json
```

`--baseline` 必须逐字节等于 `recall-cases-100.freeze.json` 里钉死的官方 `lib/recall.js`，防止拿改过的自己当基线。候选侧没有 `lib/recall-query.js` 也能跑（缺失按「无」处理，方便跑老版本检出）。`--seal` 是可选的「我先承诺不改候选」动作，没封存也照跑，输出里会说明。

指标：

- **Hit@5**：期望条目是否进前 5。
- **MRR@5**：第一条相关证据的名次倒数；整体通过数一样时，这个值可能不同，两个都要看。
- **严格通过**：正题要「全中 + 首条对 + 没假命中」；负题只要「一条都不返回」。

## 口径

- **这是诊断卷，不是阈值**：100 题工具默认退出码 0，失败题是给人看的证据，**不接 CI 必过门**。要看的是每次跑出来的数字和失败题，不是拿它卡提交。
- **1.1.7 只落地最小时间意图**：时间词先解析成窗口/方向，再从查询词里摘掉；A1 同义表、A2 trigram、A3 topic 权重、A4 绝对门槛、B1 复现回声都仍未做。
- **时间顺序优先**：没有关键词时走时间线，不打分；带关键词时按相关度，同分才看新旧。不要把「最近」做成 topic 权重。
- **不写侧账**：工具只读；「被翻到几次」不记账，避免把检索变成复习。
- **失败是数据，不是红灯**：32 题的 `recall-bench.mjs` 同样默认退出码 0，不当 CI 门槛。

## 我们自己的卷子（`recall-cases-user.json`）

上面那三套是上游 PR #195 带来的题目，题材统一是手工艺（马赛克、日晷、特雷门琴这类），造出来是为了对照排序公式，不是照着这个插件的真实账本长的。这一套反过来：事件按本机 `~/.dsh-fish/events.jsonl` 里真实出现过的形态造，只写我们自己的场景。

```bash
node tools/recall-bench.mjs --cases tools/recall-cases-user.json --verbose
```

21 道题分七族：正题 9、归属 4、改口 1、标识符 2、时间 1、负题 2、噪声 2。它**独立成文件**，不 `extends` 也不并进 `recall-cases-100.json`——那个文件的题数是写死的（100 题、原卷 32 题），往里塞会让对照跑不起来。

当前结果：R@5 17/17，MRR@5 0.94，首条命中 2/2，负题与噪声题一条都没返回。

这套卷子有三道题是专门盯着 1.1.8 的改动写的，改排序时**先跑它们**：

- `U05`「小周说过熬夜」：原话要排在她自己那条判断前面，但两条都得留着。
- `U21` 用 `qq:5011` 点名：同名另一个人（`qq:5077`）的原话不能压过本人。
- `U16`「Browser time zone」：时区注入的系统文本一条都不该返回。

## 没接的：BM25 重排与压缩索引

PR #195 的第二刀（BM25 打分 + MMR 去重 + gzip 统计头）评估过，没有并进来，两个文件也没有放进仓库——它们是开发材料，不该跟着 npm 包发到用户机器上。留着的位置在仓库外。

不接的理由：作者那 200 题上，规则版已经是 88%，加 BM25 只多 1 题，再加 MMR 多 5 题，一共 3 个百分点，落在 ±6.9 个点的采样误差里；而话题查询的中位数从 27.6ms 涨到 59.3ms，「显式说话人 + 话题」从 6.5ms 退回 38.5ms。测得出来的代价，测不出来的收益。真需要时再回 PR #195 的第二刀取。

## 「我做过 X」的观察账（issue #190）

只读报表，给维护者和部署的人看：按日期列出 `events.jsonl` 里的 `claim:` 行，每条带原话（`refs` 指回去的那一句）和当时账上核到了什么（动过手 / 看过各命中几个字），末尾算四个数。

```bash
node tools/claim-report.mjs
node tools/claim-report.mjs --root "C:\Users\你\.dsh-fish" --since 2026-12-02
```

**这条账默认不进她的检索，要她明确「查查我说过什么」才翻得到。** `claim:` 是 `meta` 行，`lib/recall.js` 的 `SKIP_TYPES` 只对 `use:` / `seen:` / `mat:` / `did:` 四类开口；`claim:` 另开了一条**显式**入口——她传 `kind: "claim"` 时只放行还没核实过（`unchecked`）的那几句（2026-12-05，阿留 m01089）。默认翻旧事不会摆出来，免得她随时能打开一份「你哪句话没做到」的清单、把自己变成被审的人。
