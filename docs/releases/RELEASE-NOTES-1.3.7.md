# dsh-fish 1.3.7 更新说明

2026-12-15

## 换房后能查到刚才那间书房

有人刚换完房，问起上一段对话，搜索却跳过了上一间。原来，旧房间没有本地索引、或者最近用过的房间太多，就可能漏掉它。

启用 `her_archive` 并选用 `archive.provider = "trillion"` 后，在私人书房主动跨房搜索或统计，插件会优先查当前书房和由它直接换下来的上一间。其余按最近活动补足，一次最多查 8 间。指定房间仍只查指定的一间。

插件使用换房时记下的关系。手动新开会话、没有这条关系时，不会按时间猜上一间。已知群房的不同编号写法统一排除，原有受众检查继续生效。旧对话不会自动塞进新对话。[跟进 trillion-context #2](https://github.com/mochi-fish/trillion-context/issues/2)

## 分清看过和做过

看过一段制作教程，工具可能同时留下观看记录和调用回执。以前后一笔会被算作动手的证据。这次修正了两种记录的分类，制作失败、查自己的记录也不能当作完成作品的依据。

给人看的 `tools/claim-report.mjs` 按本地日期筛选，复核时只用当时已写入的事件和仍能核对的作品。旧作品改过、删过，分数可能无法完全复原。报表读到损坏的作品表也会保留原文件。她主动翻查“说查过了”时，成长天数会带上单位。

这项观察仍有范围限制。只通过外部工具发出、没有进入助手正文的句子，可能没有记录。旧账不会重判，观察结果也不会自动改写她的回答。[跟进 #190](https://github.com/mochi-fish/dsh-fish/issues/190)

## 排查与升级

[排查手册](https://github.com/mochi-fish/dsh-fish/blob/v1.3.7/docs/troubleshooting.md) 补充了提示缓存骤降、上下文超限和命令方括号报错的检查步骤。缓存对照测的是本地请求结构，实际费用要看所用服务的账单。

退出应用后，桌面版可运行以下命令。网页版把 `desktop` 换成 `web`。

```bash
dsh plugin --profile desktop add "@ssamurias/dsh-fish@1.3.7"
```

本版沿用已有配置和事件格式。未启用原文档案的用户不需要额外安装插件。

[全部版本](https://github.com/mochi-fish/dsh-fish/blob/main/docs/releases/README.md)
