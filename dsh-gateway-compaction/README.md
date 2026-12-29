# 上下文压缩与预算管理插件（dsh-gateway-compaction）

**一句话定位**：DSH **原生上下文压缩与预算管理**插件。2.0 起 provider-neutral——走公开 `ctx.llm`
waterfall 的 `native-compaction.js` 中间件（只接管 `purpose === 'compaction'` 的调用），不再劫持
`globalThis.fetch`、不改写会话标题、不给任何网关写私有 wire 字段；分片 map-reduce + 迭代收缩 +
保尾（`keepRecentMessages` / `keepRecentTokens`）+ 按 provider/model 路由（`modelPolicies` /
`summaryRoute`），配置全部在插件设置页可调。

英文文档见 [`README.en.md`](./README.en.md)。1.x 的 fetch 改写时代叙述已归档到
[docs/history/归档-20261013.md](docs/history/归档-20261013.md)（非现行操作手册）。

## 当前能力（2.3.0）

| 能力 | 作用 | 代码依据 |
|---|---|---|
| 压缩调用专用中间件 | 挂在 `llm/stream` waterfall，仅处理 `purpose === 'compaction'` 的调用；`enabled: false` 或（`matchAll: false` 时）未命中 `models` 的调用原样放行 | `index.js`、`native-compaction.js` |
| 摘要调用推理强度 | `effort`（默认 `off`，只在模型声明的强度里选，逐级退到 `none`/`minimal`/`low`）；`compactionEffort` 非空则每次摘要调用原样发送该强度（用于「默认会思考但未声明强度」的模型） | `native-compaction.js` |
| 摘要输出预算 | 最终合并输出上限 = `max(maxTokensFloor, chunking.mergeMaxTokens)`（默认 8192），且不超过 `min(chunking.maxOutputTokens, (window − headroom)/3)` | `native-compaction.js` |
| 有界分片 + 迭代合并 | 输入超预算时按 token 无损切片（超大单条消息同样切分）→ 每片轻量提取（`EXTRACT_PROMPT`）→ 迭代合并收缩（`MERGE_PROMPT`，`maxMergeRounds` 默认 8） | `native-compaction.js` |
| 保尾双保险 | `chunking.keepRecentMessages`（默认 10 条）+ `chunking.keepRecentTokens`（默认 4096 tokens）原文直接进入最终合并调用，不经摘要提取 | `native-compaction.js` |
| 摘要输入瘦身 | `slimOversized` + `preprocessing.*`：只在临时摘要输入里丢思考块、截断工具参数/结果（磁盘事件与会话日志不变） | `native-compaction.js` |
| 网关卡顿/限流适配 | `betweenCallsMs`（默认 1500ms）拉开调用间隔；`retries`（默认 2）+ `retryDelayMs`（默认 1000ms）指数退避；连接层失败（`TypeError`/`ECONNRESET`/socket hang up，回溯 `cause` 链）可重试；超窗/输出饱和/连接重置触发该段对半缩片重试，不丢源文本；`maxStreamInputTokens`（默认 0 = 不限制）仅供受限网关 | `native-compaction.js` |
| 降级不炸链 | 单段重试后仍失败写占位标记继续；合并失败或不收敛改用已有分片摘要收尾；`maxChunks`/`maxCalls` 仍是致命安全阀（默认 128 / 256） | `native-compaction.js` |
| `/gateway-compact` | 手动摘要压缩，走宿主官方压缩事务（有损，原始事件仍可回查）；`command.enabled` 默认开启 | `transactions.js` |
| `/clear-context` | 零 LLM 调用的硬重置（固定模板摘要器替换模型可见历史）；`command.newContext.enabled` **默认关闭** | `transactions.js` |
| 无内置引擎时的自动兜底 | `autoCompaction.*`：未挂 `@deepseek-ai/dsh-compaction-basic` 的 preset，在 `agent/pre-step` 达 `thresholdRatio × 窗口`（默认 0.9）时提前压缩；请求终态瀑布收到 `CONTEXT_WINDOW_EXCEEDED` 时压缩并让 agent loop 重试（`maxOverflowRetries` 默认 1，会话空闲后重置计数）。DSH 0.4.0 起该瀑布叫 `agent/request-finish`（失败在 `reason.failure`），0.3.x 叫 `agent/request-error`（失败在 `failure`），两个监听都注册，未声明的那一个永不被调用。已挂引擎的 preset 一律不干预；归属判定 `decideBuiltInCompaction` 不确定时按「有引擎」处理 | `transactions.js`、`index.js` |
| 设置页 | 左上角「插件 → dsh-gateway-compaction → 配置」：8 组功能域（4 组「常用」默认展开、4 组「高级」默认收起）+ 按 provider/model 精确覆盖（JSON）；仅使用宿主 token 与 primitives，页头汇总摘要模型/预算/网关间隔，草稿与保存状态可见 | `src/client.js`、`ui-fields.js` |

- **窗口解析**：`chunking.contextWindows["provider/model"]` > `chunking.contextWindows[model]` >
  `ctx.llm.resolveModelInfo()` 的 `context.contextWindow` > `chunking.fallbackWindow`（默认 32768，
  同时打一行 warn）。窗口未知不再拒绝压缩，而是按保守窗口分片。
- **配置读写**：宿主 `configForms`（命名空间 `gateway-compaction`）+ `slots`（`plugins.bundle.config`）；
  插件行 `Config` 字段全部 `.volatile()`，设置页保存后新的压缩任务立即使用新配置，无需重启宿主。
  本机 profile 的 `cordis.patch.yml` 可见对应条目：`- id: gateway-compaction`。
- **摘要主指令**来自宿主 `@deepseek-ai/dsh-compaction-basic`（本插件只在其后追加 `supplement`）；
  `EXTRACT_PROMPT` / `MERGE_PROMPT` 是本插件自己的分片提取与合并提示词（`native-compaction.js` 顶部常量）。

## 配置

现行宿主（0.2.2-rc.4；alpha.2 起即如此）不再加载 `$DSH_HOME/settings.yaml`（本机该文件已不存在，旧值存档为
`settings.yaml.imported`，机器级值已随宿主设置面迁移写入 profile 条目），配置在 profile
的 `cordis.patch.yml` 条目内。本插件的 `cordis.patch.yml` 只做注册（`config: {}`），全部默认值由
`config.js` 的 `Config` schema 声明，设置页可改。

| 组 | 键（默认值） |
|---|---|
| 顶层 | `enabled`(true)、`matchAll`(true)、`models`([])、`effort`(off)、`compactionEffort`(空)、`maxTokensFloor`(8192)、`slimOversized`(true)、`supplementOn`(true)、`supplement`、`sampling.temperature`(null)、`summaryRoute.{provider,model}`、`modelPolicies`([]) |
| `chunking.*` | `enabled`(true)、`contextWindows`({})、`fallbackWindow`(32768)、`chunkRatio`(0.65)、`chunkMaxTokens`(4096)、`mergeMaxTokens`(8192)、`maxChunks`(128)、`keepRecentMessages`(10)、`keepRecentTokens`(4096)、`headroomTokens`(2048)、`safetyRatio`(0.1)、`tokenSafetyFactor`(1.2)、`maxOutputTokens`(16384)、`maxStreamInputTokens`(0)、`betweenCallsMs`(1500)、`maxMergeRounds`(8)、`maxCalls`(256)、`retries`(2)、`retryDelayMs`(1000)、`timeoutMs`(120000)、`totalTimeoutMs`(5400000) |
| `preprocessing.*` | `dropReasoning`(true)、`maxToolArgumentChars`(2000)、`maxToolResultChars`(12000) |
| `command` | `enabled`(true)、`newContext.enabled`(false) |
| `autoCompaction.*` | `enabled`(true)、`thresholdRatio`(0.9)、`retainRatio`/`retainTokens`、`summarizationProvider`/`summarizationModel`、`maxTokens`(65536)、`headroomTokens`(32768)、`maxOverflowRetries`(1) |

关系约束由 `config.js` 的 `validateRelations` 强制：`summaryRoute` 与 `autoCompaction.summarization*`
的 provider/model 必须同时填写或同时留空；`modelPolicies` 每条必须填 provider + model 且不可重复。

> 命名沿革：原 `dsh-qwen38-gateway-compaction`，2026-09-19 起改名 `dsh-gateway-compaction`
> （版本沿革见 [CHANGELOG.md](./CHANGELOG.md)；1.x 的 `settings.yaml` 段名迁移步骤已随宿主设置面
> 迁移失效，原文见 [docs/history/归档-20261013.md](docs/history/归档-20261013.md)）。

## 安装与升级（Ubuntu，profile `web`）

```bash
cd ${DEEPSEEK_ROOT}/dsh-plugins-public/dsh-gateway-compaction
npm run build                 # 由 src/client.js + ui-fields.js 生成 client.js（带产物门禁）
npm test                      # 见下节「构建与测试」
npm pack                      # 产出 dsh-gateway-compaction-<version>.tgz
```

- **重打包必须升版本号**：同版本重打包时 pnpm 按 lockfile `integrity` 判「已最新」不重解压，会残留旧布局。
- **升级顺序**：先改 profile 的 tgz 引用，再在 profile 内安装，最后删旧 tgz（三步须同步完成，否则任何
  `pnpm install` 会因悬空引用整单失败）。
- **生效方式**：host 代码改动必须 **`systemctl --user restart dsh-web`**（需用户同意）才生效；
  `client.js` 改动刷新页面即可。
- 卸载：`dsh plugin --profile web rm dsh-gateway-compaction`（本机 `dsh` 不在 PATH，需按工作区
  `docs/linux.md` §1.3 用 `DSH_CLI` 显式指定 CLI 路径）。
- **2.3.0（DSH 0.4.0 兼容版，2026-12-24）**：适配上游 0.4.0-alpha.1 的破坏性改动——见 `CHANGELOG.md`。peer 上限放开到 `<0.5.0-0`；未装入任何 profile，待安装验收。
- **2.2.2（DSH 0.3.0 兼容版，2026-12-12）**：仅扩大 peer 范围放行 0.3.x,源码逻辑未变。已 CLI 装入生产 `~/.dsh/profiles/web`（2026-12-12 重启生效），`readlink -f` 实体 2.2.2、装配图确认 gateway-compaction 加载、启动无 incompatible 警告。
- 2.2.1 实装记录：profile `web` 依赖行指向 `dsh-gateway-compaction-2.2.1.tgz`；安装实体 2.2.1（2026-12-08 复核），dsh-web 2026-12-07 21:33 重启后加载。
- 本目录曾同时留存 2.1.2 / 2.2.0 旧 tgz，已按「只留当前引用版」纪律删除；2.1.1/2.1.2 的安装与页面记录保留在下方环境矩阵与 git 历史中。

## 构建与测试

- **构建**：`npm run build` → `scripts/build-client.mjs`（读 `src/client.js` + `ui-fields.js`，写根
  `client.js`，并断言组/字段结构、`__ModuleLoader__`、插件 id、无顶层 `import/export`、`node --check`）。
  2026-11-12 实跑输出 `client.js written (39706 bytes, 8 groups, 49 fields) and gates passed`。
- **测试**：`npm test` = `node --test test/*.test.mjs` + `node test/native-compaction.mjs` +
  `node test/auto-rescue.mjs` + `node test/ui-render.mjs`。2026-11-12 本机实跑全绿（EXIT 0）：
  `node --test` 14 项通过（`host.test.mjs` 真 Cordis + `LlmRuntime` 加载与热读、`native.test.mjs` 13 项）/
  `native-compaction.mjs` PASS / `auto-rescue.mjs` 36 passed / `ui-render.mjs` 30 项检查通过。
- **注意**：`package.json` 声明的 `check` 脚本指向 `scripts/check.mjs`，该文件当前**不存在**
  （`npm run check` 报 `MODULE_NOT_FOUND`）；现行门禁是 `npm run build` + `npm test`。

## 环境支持矩阵

| 环境 | 形态 | 支持度 | 说明 |
|---|---|---|---|
| 本机 Ubuntu（profile `web`，DSH 源码版 0.2.2-rc.4） | user systemd `dsh-web`（本体 `127.0.0.1:3082`，公网经 Cloudflare Tunnel；relay/3083 已于 2026-10-26 删除） | **2.2.1 已装** | profile 依赖行指向 2.2.1 tgz（2026-12-04 装入，12-07 21:33 重启后加载；修复非空 dict 配置导致插件加载失败）；2.1.2 曾于 2026-11-18 装入；2.1.1 曾在 3082 实测通过（页面显示 v2.1.1、8 个设置组、无 console 错误）；隔离 profile `gcui`（3182）已完成渲染与保存验收；`npm run build` / `npm test` 本机全绿 |
| Windows 桌面版（`~/.dsh`，profile `desktop`） | 官方桌面应用（Electron 管理） | **未在 Windows 实测** | 本机（Ubuntu）无法验证，故本文件不写 Windows 侧的能力断言；差异一律走配置键 |

插件源码不做 OS/主机名/路径探测，环境差异只用配置键表达。环境兼容约定见父仓
`docs/管理/CMP-环境兼容规范.md`。

## 文档索引

| 文件 | 内容 |
|---|---|
| [docs/README.md](docs/README.md) | 文档体系总览与阅读路径 |
| [docs/FILE_INDEX.md](docs/FILE_INDEX.md) | 全插件文档导航入口 |
| [docs/glossary.md](docs/glossary.md) | 本插件专有术语 |
| [docs/需求/BRD-002-native-compaction.md](docs/需求/BRD-002-native-compaction.md) | 2.0 原生压缩与配置页的需求与验收 |
| [docs/设计/ODD-001-设置页重设计.md](docs/设计/ODD-001-设置页重设计.md) | 2.1.1 设置页的信息架构、交互、视觉与验证依据 |
| [docs/管理/PP-项目计划.md](docs/管理/PP-项目计划.md) | 进度档案（含 1.x→2.0 沿革与事故根因） |
| [docs/管理/PP-002-native-compaction-计划.md](docs/管理/PP-002-native-compaction-计划.md)、[任务.md](docs/管理/PP-002-native-compaction-任务.md) | 2.0 实施计划与任务清单 |
| [docs/分析/DAS-预设适用性.md](docs/分析/DAS-预设适用性.md) | 内置 preset 适用性（1.3.x 结论 + 现状注） |
| [docs/分析/DAS-最小上下文预算.md](docs/分析/DAS-最小上下文预算.md) | 上下文预算推导与自动兜底语义 |
| [docs/分析/DAS-token预算硬切换.md](docs/分析/DAS-token预算硬切换.md) | Codex token budget 调研与取舍 |
| [docs/分析/DAS-迁移-llamacpp-to-gateway-20260909.md](docs/分析/DAS-迁移-llamacpp-to-gateway-20260909.md) | 迁移史（历史记录） |
| [docs/history/归档-20261013.md](docs/history/归档-20261013.md) | 本次删除的 1.x 叙述原文（非操作手册） |
| `docs/需求/BRD-002-native-compaction.md` | 现行规格（原 `docs/specs/001-windows-compat/` 规格未落地，已在文档重组中撤下） |

License：MIT，见 [`LICENSE`](./LICENSE)。

## 版本号

**2.3.0**（`package.json` / `index.js` 的 `VERSION` / 本文件 / `CHANGELOG.md` / tgz 文件名 /
profile 依赖行五处一致）。

- 2.1.2（2026-11-13）：只修 `check` 脚本（原 `node scripts/check.mjs` 指向不存在的文件，导致整个仓的
  打包门禁永远失败），改为 `pnpm build && pnpm test`。**未安装到任何 profile**，运行时行为与 2.1.1 相同。
- 2.1.1（2026-11-12）：文档同步版，已安装到 profile `web` 并重启，3082 页面显示 v2.1.1。

<!-- deepseek-shared-layout -->

本项目遵循工作区根 [AGENTS.md](../../AGENTS.md) 的目录与所有权约定。管理根统一写作 `<DEEPSEEK_ROOT>`（`.../deepseek/`），历史部署记录不能视为当前机器状态；Bash/systemd 命令只适用于对应环境，配置文件中的路径须在本机解析。
