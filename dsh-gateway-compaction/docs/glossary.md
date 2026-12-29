---
title: dsh-gateway-compaction — 术语表
type: reference
tags: [glossary]
status: active
version: 1.1.0
date: 2026-11-12
---

# dsh-gateway-compaction — 术语表

> 本插件定位：DSH **原生上下文压缩与预算管理**插件。2.0 起 provider-neutral——走公开 `ctx.llm`
> waterfall 的 `native-compaction.js` 中间件，只处理 `purpose === 'compaction'` 的调用；不劫持
> `globalThis.fetch`、不改写会话标题、不写任何网关私有 wire 字段。现行能力与配置键见
> [README.md](../README.md)。

## 本插件专有术语

| 术语 | 全称 / 英文 | 定义 |
|---|---|---|
| 压缩调用 | compaction call | 带 `purpose: 'compaction'` 的 LLM 调用（宿主压缩引擎发起）。中间件只处理这类调用，普通对话与标题调用原样放行（`native-compaction.js`） |
| 分片救援 | chunking / chunked rescue | 输入超出单次预算时，历史按 token 无损切片 → 每片轻量提取 → 迭代合并；超大单条消息也会被完整切分（`splitText` / `packTexts`） |
| 保尾 | recent-tail retention | `chunking.keepRecentMessages`（消息条数）+ `chunking.keepRecentTokens`（token 上限）把最近的历史原文直接并入最终合并调用，不经摘要提取 |
| 提取 / 合并提示词 | `EXTRACT_PROMPT` / `MERGE_PROMPT` | 本插件自己的分片提取提示词与分片摘要合并提示词（`native-compaction.js` 顶部常量）；最终 checkpoint 仍用宿主主指令 + `supplement` |
| 摘要输入瘦身 | slim / preprocessing | `slimOversized` + `preprocessing.*`：只在临时摘要输入里丢思考块、截断工具参数与结果；磁盘事件不变 |
| 归属判定 | `decideBuiltInCompaction` | 判断该会话的 preset 是否已有内置压缩引擎（先看 app 级 `compaction` 服务，再扫 preset `compositionInventory()`）；结果不确定时按「有引擎」处理，宁可漏救、绝不双压 |
| 自动兜底 | automatic rescue / `autoCompaction.*` | 未挂 `dsh-compaction-basic` 的 preset 才生效：`agent/pre-step` 达 `thresholdRatio × 窗口`（默认 0.75）提前压缩；请求终态瀑布收到 `CONTEXT_WINDOW_EXCEEDED` 后压缩并重试（`maxOverflowRetries` 默认 1）。该瀑布在 DSH 0.4.0 叫 `agent/request-finish`，0.3.x 叫 `agent/request-error`，插件两个都监听 |
| 模型策略 | `modelPolicies` / `summaryRoute` | `modelPolicies` 按精确 provider+model 覆盖 effort/预算/chunking/preprocessing；`summaryRoute` 指定独立的摘要 provider/model |
| 窗口解析链 | window resolution | `chunking.contextWindows["provider/model"]` > `chunking.contextWindows[model]` > `ctx.llm.resolveModelInfo()` 声明 > `chunking.fallbackWindow`（默认 32768，并打一行 warn） |
| 配置面 | `configForms` / `slots` | 宿主服务：客户端经 `configForms.get('gateway-compaction')` 读写配置、经 `slots.inject('plugins.bundle.config', …)` 挂设置页卡片（`src/client.js`） |
| 草稿 / dirty | draft / dirty | 设置页编辑先进入本地草稿，不立即写宿主；`dirty` 表示当前文本与已保存值不同。只有点「保存配置」才调用 `scope.mutate(ops, revision)` |
| 保存栏 | save bar | 设置页底部 sticky 状态条；只在有草稿、校验失败、保存中或有消息时出现，展示状态文案与「放弃更改 / 保存配置」 |

## 通用工艺术语

工程活动工艺全流程的通用术语（BRD / SAD / FTR / CTR 等交付物缩写、七阶段定义）
以标准真源为唯一权威，本文不复制：

`dsh-agent-presets/app/modes/engineering/standards/documentation.md`（§3 交付物前缀表）

## 相关

- [[README|docs 总览]] ｜ [[FILE_INDEX|文件索引]]
