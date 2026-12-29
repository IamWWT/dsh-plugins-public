# 四个内置 preset 的适用性（代码级验证 + 1.3.x 终态）

## 当前状态

| 项 | 值 |
|---|---|
| 文档性质 | **规格/适用性结论**（代码级验证记录，随版本更新） |
| 对应版本 | **1.3.1**（验证矩阵定稿于 1.3.0，1.3.1 无功能变化） |
| 状态 | 结论有效；所有测试 2026-09-26 记录为绿（本次文档改动未重跑） |
| 维护者 | 本插件开发者 |

> **注（2026-10-13）：本文是 1.3.x 的终态记录，当前实现已变更为 2.0.1（provider-neutral），
> 见 [README.md](../../README.md)。** 与本文直接冲突的点：
> ① 请求改写不再走进程级 `globalThis.fetch` 包装（`installSamplingFetch`），改为 `ctx.on('llm/stream')`
> 中间件、只处理 `purpose === 'compaction'` 的调用，且不再改写会话标题；
> ② `ninModels` / `wireReasoning` / `enableThinkingOff` / `chat_template_kwargs` 已随 2.0 退役，
> `models` 白名单仅在 `matchAll: false`（默认 `true`）时生效；
> ③ 自动兜底阈值默认 `autoCompaction.thresholdRatio = 0.75`（非 0.8）；窗口链为
> `chunking.contextWindows` > `ctx.llm.resolveModelInfo()` 的声明 > `chunking.fallbackWindow`（默认 32768），
> 无 `/v1/models` 活查；
> ④ `test/smoke.mjs`、`test/preset-applicability.mjs`、`test/integration-fetch.mjs`、`test/window-resolution.mjs`、
> `test/client-smoke.mjs`、`test/prompt-sync.mjs` 已随 2.0 重构删除，现行入口是 `npm test`
> （`test/native.test.mjs` / `test/host.test.mjs` / `test/native-compaction.mjs` / `test/auto-rescue.mjs`）；
> ⑤ 日志字样已变：现行前缀为 `gateway-compaction:`（如 `gateway-compaction: automatic pressure failed: …`、
> 分片 `chunk i/n`），原文的 `pressure compaction (rescue)` / `overflow recovery (rescue)` 等 1.3.x
> 字样不再存在；溢出重试计数在会话 `idle` 时重置（原文写「新 assistant 消息后重置」）。
> 下文保留原文，作为 1.3.x 的历史证据。

> 结论一句话：**插件全部能力（请求改写 + 分片救援 + 手动命令 + 自动压缩救援）对四个
> 内置 preset 全部适用。**「自动压缩」本身按归属分工：`standard`/`ptc`/`cordis` 由
> preset 自带的官方 `compaction-basic` 引擎负责，插件**绝不干预**；`minimal` 等未挂
> 内置引擎的 preset 由插件的自动压缩救援引擎接管（压力预警 + 400 溢出恢复，功能 6）。

原始验证：2026-09-09，对应 1.0.3，方式 = 代码路径核对 + `test/preset-applicability.mjs`
（10 断言）；2026-09-19 按 1.3.0 复核并补 `test/auto-rescue.mjs`（36 断言）。沿革见文末。

## 1. 内置 preset 一览

来源：`packages/preset/agent-presets/presets/`

| preset | 中文名 | 是否组装 `compaction-basic`(自动压缩引擎) | 依据 |
|---|---|---|---|
| `standard` | 标准模式 | ✅ | `standard/agent.cordis.yml` 的 compaction 段(`compaction-basic` + `compaction-tool-result-pruner`) |
| `ptc` | PTC 模式 | ✅ | `ptc/agent.cordis.yml` 同款 compaction 段 |
| `cordis` | 创造模式 | ✅ | `cordis/agent.cordis.yml` 同款 compaction 段 |
| `minimal` | 极简模式 | ❌ | `minimal/agent.cordis.yml` 顶部注释：*"Context compaction is absent."* |

另一个关键事实：四个 preset 的 `agent.cordis.yml` 里**都没有** `dsh-llm-pi-ai` /
`dsh-commands` / `dsh-token-meter` 行——模型路由、命令、token 计量都是 **host(profile)
层服务**。所以插件作为 profile 级 bundle，其钩子与所有 preset 无关。

## 2. 适用性矩阵（1.3.x 终态）

> 注（2026-10-13）：下表「实现层」列的进程级 fetch 包装与 `ninModels` 引擎分流是 1.3.x 形态；
> 2.0 已改为 `llm/stream` 中间件（`purpose === 'compaction'` 才接管），白名单只有 `models` +
> `matchAll`，见 [README.md](../../README.md)。

| 插件能力 | 实现层 | standard / ptc / cordis | minimal（及任何未挂内置引擎的 preset） |
|---|---|---|---|
| 压缩请求体改写（关思考 + 采样 + `max_tokens` 下限） | 进程级 `globalThis.fetch` 包装 | ✅ | ✅（标题/其他命中调用同样生效） |
| 引擎分流（`ninModels` 跳过 `chat_template_kwargs`） | 同上 | ✅ | ✅ |
| 超大对话分片 map-reduce 救援 | 同上 | ✅ | ✅（手动 `/gateway-compact` 路径同样可用） |
| 瀑布层 `reasoningEffort: off` 打标 | `ctx.on("llm/stream")` | ✅（有 compaction 调用可打标） | ✅（救援/手动压缩调用同样走该瀑布） |
| 手动命令 `/gateway-compact`、`/clear-context` | `ctx.inject(["commands","tokenMeter","sessions"])` | ✅ | ✅（插件自带引擎，不依赖 preset） |
| 自动压缩：压力预警（`thresholdRatio × 窗口`，默认 0.8） | `agent/pre-step` 监听（`registerAutoRescue`） | 不触发（preset 自带引擎，归属判定 → 跳过） | ✅ 接管（`builtInVerdict === "absent"` 才动作） |
| 自动压缩：400 溢出恢复（压缩 → 重试，每会话默认 1 次） | `agent/request-error` 监听（同上） | 不触发（同上） | ✅ 接管 |
| 自动压缩引擎本身 | preset 组装 / 插件救援引擎 | ✅ preset 自带官方引擎（插件绝不双压） | ✅ 插件的隔离救援引擎（`auto:false` 的 `BasicCompactionEngine`） |

归属判定（`decideBuiltInCompaction`）：app 级 `compaction` 服务启用 → 有引擎；否则扫
preset `compositionInventory()` 是否含 `@deepseek-ai/dsh-compaction-basic`（30s TTL 缓存）；
**不确定时按「有引擎」处理**——宁可漏救，绝不双压。

模型白名单是横切收口：只有 `models` 里的精确 id（默认 `Qwen3.8-27B-GGUF` /
settings.yaml 覆盖后的 `qwen3.8-27b` 等）才会被改写，其他模型逐字节透传。

> 注（2026-10-13）：2.0 起白名单默认不生效（`matchAll: true`，对所有模型处理）；
> 只有显式关闭 `matchAll` 时才回落到 `models` 精确匹配。`ninModels` 已不存在，见
> [README.md](../../README.md)。

## 3. 代码级证据

### 3.1 插件是 host 级，与 preset 无关

> 注（2026-10-13）：本节的 `installSamplingFetch` 进程级 fetch 包装与 `registerAutoRescue`
> 均为 1.3.x 形态；2.0.1 的注册面是 `ctx.on('llm/stream', …)`（`index.js:130`）+
> `registerTransactions`（`index.js:131`），自动兜底监听在 `transactions.js` 内注册。

- 插件 host half 由 profile 的 `dsh.profile.bundles` 加载（profile 级，每个 dsh 实例一次）。
- 注册的东西（见 `index.js`）：
  - 进程级 fetch 包装：`installSamplingFetch` 包裹 `globalThis.fetch`；
  - 瀑布监听：`ctx.on("llm/stream", …)`（`reasoningEffort` 打标 + wire 层兜底）；
  - 手动命令：`ctx.inject(["commands","tokenMeter","sessions"], …)` 注册
    `/gateway-compact` 与 `/clear-context`；
  - 自动压缩救援：`registerAutoRescue` 注册 `agent/pre-step`（压力预警）与
    `agent/request-error`（400 溢出恢复）两个监听，入口经 `decideBuiltInCompaction`
    归属判定，仅在「无内置引擎」时动作。
- **插件从不注册 `compaction` 服务**：救援引擎是 detached 上下文中 `auto:false` 的
  官方引擎实例，不进入 preset 组装，所以对任何 preset 都不会"装上"一个第二压缩引擎。
- 护栏：`ctx.get` 不可用的旧 harness 上，自动救援整段自禁用（仅告警一次），手动命令
  与 wire 层不受影响。

### 3.2 fetch 包装为什么覆盖所有 preset / 所有会话

> 注（2026-10-13）：本节描述的 fetch 包装链路已随 2.0 退役——当前实现在 `native-compaction.js`，
> 走公开 `ctx.llm` waterfall，进程内不再改写 `globalThis.fetch`（`test/native-compaction.mjs` 断言
> `globalThis.fetch === originalFetch`）。本节保留为 1.3.x 的历史证据。

请求链：

1. `@earendil-works/pi-ai/dist/api/openai-completions.js:202` —— **每次 stream 都新建 client**，
   并透传 `options?.fetch`（未指定时为空）；
2. `openai/client.js:160` —— `this.fetch = options.fetch ?? Shims.getDefaultFetch()`；
3. `openai/internal/shims.js:9–14` —— `getDefaultFetch()` 返回**当时的全局 `fetch`**。

插件在启动早期就把 `globalThis.fetch` 换成包装器，因此此后构造的每个 OpenAI 兼容客户端
都拿的是包装器 → 与 preset、会话、子代理无关。**运行时实证**：aiops 会话切到 NInfer 后，
56 次压缩调用全部被写入了 `chat_template_kwargs.enable_thinking`（NInfer 400
`chat_template_option_not_supported`）——这正是 fetch 层在真实链路里生效的证据
（该 preset 未声明 `ninModels`，即修复前的误配场景）。

### 3.3 为什么 minimal 里也能手动/自动压缩

`ctx.inject(["commands","tokenMeter","sessions"], cb)` 依赖的是 host 服务，四个 preset
都不组装它们（所以一定来自 host）。回调里注册的是两个**全局命令**；`/gateway-compact`
的处理链路由插件自行构造引擎（`dsh-compaction-basic` 的事务实现）并对 min/max 会话都可
使用，`/clear-context` 完全不做 LLM 调用。代码注释也明确了这一意图
（"makes the commands visible to every session — including minimal-preset …"）。
自动压缩救援同理：引擎实例由插件自己构建并托管在隔离上下文，preset 不需要声明任何
compaction 能力。

## 4. 自动化验证

> 注（2026-10-13）：本节的文件清单与「无 `scripts`」结论已被 2.0 取代——`package.json` 现有
> `build` / `test` / `check` 三个脚本（`check` 指向缺失的 `scripts/check.mjs`），现行验证入口是
> `npm test`（2026-10-13 本机实跑全绿），见 [README.md](../../README.md)「构建与测试」。

验证入口：`node test/*.mjs`（**该插件 `package.json` 无 `scripts`，不存在 `pnpm check`**；
`index.js` / `client.js` 即产物，无构建步骤）。

- `test/preset-applicability.mjs`（10 断言）覆盖矩阵成立性：minimal 形状（无 `compaction`
  服务、无 `ctx.get`）下只注册 `llm/stream` 瀑布、不注入压缩引擎，且手动命令仍注册
  （证明命令依赖 host 服务注入而非 preset 组装）；`globalThis.fetch` 被进程级替换；
  NInfer 允许模型被改写（有 `reasoning_effort: none`、无 `chat_template_kwargs`、
  `max_tokens` 抬到下限）而 llama.cpp 模型保留自身字段；白名单外模型与
  compaction-purpose 之外的调用逐字节透传。
- `test/auto-rescue.mjs`（36 断言）：`decideBuiltInCompaction` 全部分支（app 级引擎 /
  preset 引擎 / 无引擎 / 检测不确定 / `ctx.get` 缺失）、`patchModelInfoWindows` 语义
  （declared < 配置值时保留 declared，防硬件超窗）、`autoCompactionEngineConfig` 映射与回退。
- 其余：`smoke.mjs`（58 断言，门控/切片/命令注册）、`integration-fetch.mjs`（端到端 fetch
  改写）、`rescue-e2e.mjs`（分片救援）、`window-resolution.mjs`（窗口解析优先级）、
  `client-smoke.mjs`（设置卡片）、`prompt-sync.mjs`（提示词展示同步）。

> 2026-09-26 记录为全绿；**本次文档改动未重跑**，属未复验的历史记录。

## 5. minimal 自动上下文管理（已实现 = 功能 6「自动压缩救援」）

原设计（见 [DAS-最小上下文预算.md](./DAS-最小上下文预算.md)：仅 minimal、80% 预警 + 98% 独立触发、
`minimalContext:` 配置块）的**落地形态**：

- 监听 `agent/pre-step`：输入达到 `thresholdRatio(0.8) × 实际窗口` 且该 preset 无内置
  引擎时，在下一请求发出前压缩（日志 `pressure compaction (rescue)`）；
- 监听 `agent/request-error`：网关 400 `context_length_exceeded` → 压缩 → 重发
  （每会话预算 `maxOverflowRetries`，默认 1，新 assistant 消息后重置；日志
  `overflow recovery (rescue)`）——原设计「98% 触发器」由该路径覆盖；
- 窗口解析：设置页/`chunking.contextWindows` > 网关 `/v1/models` 活查（5min TTL）>
  DSH 声明；全无则 fail-open + 一次性 warn；
- 归属判定 `decideBuiltInCompaction`：app 级 `compaction` 服务 → 有引擎；否则 preset
  `compositionInventory()` 扫描（30s TTL）；不确定按「有引擎」；
- 失败语义：任何救援失败都放行（fail-open），绝不触发硬重置（那是手动命令
  `/clear-context` 的职责）。

与设计原文的差异（实现者注）：适用面从「仅 minimal」扩到「所有无内置引擎 preset」；
98% 独立触发器未实现（由 400 恢复覆盖）；`minimalContext:` 配置块保持设计占位，
实际键为 `autoCompaction.*`。

> 注（2026-10-13）：2.0.1 的对应实现与本节差异：阈值默认 `0.75`（`autoCompaction.thresholdRatio`）；
> 窗口链无 `/v1/models` 活查，改为 `chunking.contextWindows` > `ctx.llm.resolveModelInfo()` 声明 >
> `chunking.fallbackWindow`（32768）；触发来自 `transactions.js` 的 `agent/pre-step` /
> `agent/request-error` 监听。见 [README.md](../../README.md)。

## 6. 边界与注意

- **自动压缩的归属**：standard / ptc / cordis 由 preset 自带官方引擎负责（插件零干预，
  验收标准即「standard 会话行为零变化」）；minimal 等无引擎 preset 由插件救援引擎接管。
  用户手动兜底永远是 `/gateway-compact`（有损保信息）或 `/clear-context`（秒级硬重置）。
- **模型白名单**：新增 NInfer 模型 id 时要同时进 `models` 和 `ninModels`，否则要么不生效、
  要么会对 NInfer 误发 `chat_template_kwargs`（400）。
  > 注（2026-10-13）：该注意事项仅适用于 1.5.x；2.0 只有 `models` + `matchAll`，不再有
  > `ninModels` 与 wire 字段注入。
- **子代理**：子代理调用走同一进程/同一 fetch，因此同样被覆盖（前提是模型 id 命中白名单）。
  > 注（2026-10-13）：子代理调用同样命中 `llm/stream` 中间件，但仅当 `purpose === 'compaction'`
  > 且（`matchAll: true` 或命中 `models`）时被接管。
- **其他模型/其他 provider**：逐字节透传，不会因本插件改变任何请求。
  > 注（2026-10-13）：`matchAll: true`（默认）下所有模型的**压缩调用**都会被接管；
  > 普通对话与其他 purpose 的调用仍逐字节透传。
- **分片救援**需要 `chunking.contextWindows[model]` 填对网关实际窗口；未填的模型 fail-open
  （退回单次调用，不救援也不破坏）。
  > 注（2026-10-13）：2.0 起未填窗口时先取宿主 `resolveModelInfo()` 的声明，再回落
  > `chunking.fallbackWindow`（默认 32768）**并分片**，不再退回单次调用。
- **自动救援是新增监听，不与官方 compaction 冲突**：对已挂引擎的 preset 无触发、无日志、
  无额外压缩（归属判定先行）。
- **服务端硬限制**：NInfer 超过 `167236` 输入 token 直接 `context_length_exceeded`，
  插件预算计算必须与服务端一致（见 [DAS-最小上下文预算.md](./DAS-最小上下文预算.md)）。
  > 注（2026-10-13）：2.0 插件内不含任何网关常量；该数值来自宿主模型条目的窗口/输出声明，
  > 需在 `chunking.contextWindows` 或宿主配置中体现。

## 7. 历史沿革

- **2026-09-09（1.0.3）**：首次代码级核对四个内置 preset 的组装差异，结论 = 插件能力与
  preset 无关（host/profile 级），`minimal` 因不挂 `compaction-basic` 成为唯一缺口。
- **1.1.x**：手动命令补齐 `/clear-context`（零 LLM 调用硬重置）；双 slot 注册；窗口自动解析。
- **1.2.0**：自动压缩救援（功能 6）实现，缺口（minimal 无引擎）被插件救援引擎接管；
  同时确立「归属判定优先、绝不双压」的硬约束。
- **1.3.0**：适用面由「仅 minimal」泛化到「所有未挂内置引擎的 preset」；改名
  `/gateway-compact`。矩阵与证据按该终态定稿。
- **1.3.1**：仅文档对齐（含本文件），功能性结论无变化。
- **未复验项**：运行期行为（standard 零变化、minimal 溢出恢复日志）待用户重启 3082 后验收；
  测试结论来自 2026-09-26 记录，本次文档改动未重跑。
- **注（2026-10-13）**：此后已发布 2.0.0（原生重构）与 2.0.1（网关流式大输入修复），本机
  profile `web` 已安装 2.0.1；上列「未复验项」属 1.3.x 记录，现行验证结果见
  [README.md](../../README.md)「构建与测试」，沿革见
  [PP-项目计划.md](../管理/PP-项目计划.md)。