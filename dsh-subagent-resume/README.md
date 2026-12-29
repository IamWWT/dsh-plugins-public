# dsh-subagent-resume

**子代理瞬态失败后，在原 `childSessionId` 上续跑，必要时按能力排序换模型。**

版本 **0.2.2**（host-only 业务 + 一张配置卡；0.2.0 起并入原 `dsh-subagent-preset-guard` 的委派闸门，0.2.1 起自克隆拒绝可单独关）。规格真源：
[`docs/分析/DAS-子代理失败续跑-20261206.md`](../docs/分析/DAS-子代理失败续跑-20261206.md)。

---

## 1. 它解决什么

现在子代理失败后，父 agent 的默认动作是「再起一个新子代理」，原因是**它根本不知道子代理为什么失败**：

| 父能看到的 | 父看不到的 |
|---|---|
| `stopReason` 五档枚举 + `senderSessionId` | `turn/end.reason.error.code`（真正的错误码只在子会话日志里） |

而且**父离线时上游连 settlement notice 都不落盘**（只留一行 `logger.warn`）——「重启后接着干」在机制上就没有记忆。

本插件把这两件事补上：

1. **读码**：订阅 `session/event`，只处理 `header.origin === 'subagent'` 的 `turn/end`，把错误码翻成
   `class` + 原因码 + 建议动作；
2. **落地**：进程内台账（去重/计数/抑制）+ **启动时从会话日志重建**（台账本身不落盘，重启后能力不丢）；
3. **动手**（可关）：瞬态类在原会话续跑；路由不可用时按能力排序换模型再续；
4. **说话**：往**父会话**注入一行带原因码的提示，格式固定、可 `grep`。

价值判断（要不要继续、换哪个模型、要不要新开）仍在人/父 agent 手里 —— 插件只做可机判的机械部分。

---

## 2. 三条护栏 + 一个总闸

| 护栏 | 落地 | 配置键 |
|---|---|---|
| 退避 | 指数退避（确定性、无抖动，便于断言） | `backoffBaseMs` / `backoffMaxMs` |
| 连续失败上限 | 同一子代理同一失败原因连续 N 次 → 允许新开并带原因码 | `sameFailureLimit`（默认 5） |
| 每树并发上限 | 同一棵 subagent 树同时进行中的续跑投递数 | `perTreeConcurrency` |
| 总闸 | 关 = 不订阅、不写台账、不注册工具 | `enabled` |

另有两条辅助上限：`maxResumeAttempts`（单条记录总尝试数）、`holdTtlMs`（同一失败点「先放着」多久不打扰）。

---

## 3. 配置（设置页可见可改，全部 `.volatile()`）

命名空间 = profile 条目 id `subagent-resume`；配置卡挂在 `plugins.bundle.config`（key = 包名 `dsh-subagent-resume`）。
默认值只在 `src/host/config.ts` 的 `DEFAULTS` 出现一次，`scripts/build.mjs` 与单测都会核它。

| 键 | 默认 | 语义 |
|---|---|---|
| `enabled` | `true` | 总闸 |
| `autoResume` | `true` | 瞬态类自动续跑（P1；关 = 只提示） |
| `autoSwitchModel` | `true` | 允许自动换模型（P2） |
| `sameFailureLimit` | `5` | P3：连续失败 5 次后才允许新开 |
| `maxResumeAttempts` | `5` | 单条记录总尝试上限 |
| `backoffBaseMs` / `backoffMaxMs` | `30000` / `600000` | 退避曲线 |
| `perTreeConcurrency` | `2` | 每树并发上限 |
| `holdTtlMs` | `21600000` | 抑制时长（6 小时，沿用 sweep 口径） |
| `sweepOnStartup` | `true` | 启动时重建待续清单（P6） |
| `rebuildWindowDays` | `7` | 重建窗口（P6） |
| `rebuildStartupDelayMs` | `8000` | 重建延迟 |
| `rebuildMaxSessions` | `200` | 单轮最多扫多少会话 |
| `probeTtlMs` | `300000` | 健康探测 TTL（P2 = 5 分钟） |
| `probeTimeoutMs` | `2000` | 单次探测超时 |
| `settleWaitMs` | `1500` | 投递前等子会话回合收敛的上限（`0` = 不等；见 §4.1） |
| `candidateLimit` | `8` | 单次最多考察多少候选 |
| `rankWeights` | `context=0.4,tools=0.25,reasoning=0.2,cost=0.15` | 排序权重 |
| `costTiers` | `''` | 成本档位 `provider/model=1,...`（1 = 最便宜） |
| `modelToolSupport` | `''` | 工具能力声明 `provider/model=tools,...` |
| `modelAllowlist` | `''` | 候选白名单（有序）；空 = 宿主目录全集 |
| `resumePrompt` | 见代码 | 续跑指令 |
| `notifyChannel` | `''` | 保留键（本期不消费） |

**与 DAS §7.4 的差异（拍板覆盖，不是笔误）**：`autoResume`/`autoSwitchModel` 默认 `true`（P1/P2 拍板）；
`fallbackModels` 的「空 = 不换」改为「空 = 宿主目录全集」（P2 定义的候选集），收窄用 `modelAllowlist`。

---

## 4. 工具 `subagent_resume`

| 参数 | 必填 | 说明 |
|---|---|---|
| `childSessionId` | 是 | 要续跑的子会话 durable id（不是父会话） |
| `provider` + `model` | 否 | 同时给才换模型（走 `{kind:'ancestor'}`，只改这个子会话） |
| `reasoningEffort` | 否 | 换模型时的 effort；不支持会返回 `UNSUPPORTED_REASONING_EFFORT` |
| `message` | 否 | 续跑指令，省略用 `resumePrompt` |
| `newReason` | 否 | 只用于「确认要新开」：`NOT_RESUMABLE` / `CONTEXT_UNRECOVERABLE` / `TURN_BUDGET_EXCEEDED`；缺码/错码**直接拒绝** |

**成功 = 同一 child session**（回执 `sameSessionId: true`，`childSessionId` 原样回显）；
**失败 = 返回原因码**（`TRANSIENT_*` / `ROUTE_UNAVAILABLE` / `ROUTE_ALL_DEAD` / `CAPACITY_WAIT` /
`NOT_RESUMABLE` / `TERMINAL_*` / `CONTEXT_UNRECOVERABLE` / `STOPPED_BY_HUMAN` / `UNCLASSIFIED`）。
工具名匹配 `^[a-zA-Z0-9_-]+$`（构建门禁 + 单测双断言）。

> 为什么不用 `subagents.prompt`：它把 source 写死 `kind:'user'`，日志会谎称「用户说的」。
> `sendMessage` 诚实记为 `agent-message/relay`（来自父）。

### 4.1 投递前必须先「等回合收敛」（2026-12-06 实测，`settleWaitMs`）

`sendMessage` 内部写死 `delivery:'steer'`（`packages/subagent/subagent/src/manager.ts:642`）。
**steer 只在「driver 已 idle」时才开新回合**：插件是在 `turn/end` 事件里投递的，那一刻
`agent.status` 仍报 `running`（`agent-loop/src/agent.ts` 的 `kick()` finally 才置 idle），于是

1. `steer()` → `send('next-step', wakeup=true)` → `wakeDriver()` 判「活 driver 自己会取」→ **丢弃唤醒**；
2. 消息停在 `next-step` 无人取；
3. 结算侧 `manager.settlementState()` 在 `failureAt !== undefined` 时**不把待取消息当作还要干活**
   （`manager.ts:1358`）→ 关掉 Activation → 未取消息被取消；
   另一处 `continuation.spec.ts` 的 `never runs input that reaches a maintenance restoration directly`
   给的是同款结论（Agent 释放会取消未取输入）。

表现极具误导性：**投递返回了 `messageId`（看着成功），但子会话 `turn/start` 不增、模型请求不增**。
所以投递前统一 `await settleQuiescent()`：读 `agent.whenIdle()`（有上限 `settleWaitMs`），
等 driver 真正 idle 再投；子会话已释放（`cold`）时不等，直接走上游冷恢复路径。
实测：修前 `turn/start` 1→1 / 请求 1→1；修后 1→2 / 1→2，`childSessionId` 不变、父会话子会话数不增。

> 备选路径 `subagents.prompt({delivery:'queue'})` 能起新回合（上游 `deliverPrompt` → `followup`），
> 但它把 source 写成 `kind:'user'`，与上面的诚实记账决定冲突 —— 未采用，留待设计复核。

---

## 5. 失败分类口径

分类顺序（DAS §3.3，命中即停）：

1. `completed` / `forked` → 不是失败，不进台账；
2. 描述符 `mode !== 'continuable'` → `NOT_RESUMABLE`（允许新开，须带原因码）；
3. **结构码优先**：`RATE_LIMIT` → 限流；`SERVER`/`HTTP_5xx` → 服务端；`TIMEOUT`/`TRANSPORT`/
   `STREAM_CLOSED`/`EMPTY_RESPONSE`/`INVALID_TOOL_ARGUMENTS`/`MALFORMED_RESPONSE` → 传输；
   `QUOTA`/`ACCOUNT_QUOTA` → 终局配额；`AUTH` 系 → 终局鉴权；`CONTEXT_WINDOW_EXCEEDED` → 上下文不可恢复；
   `INVALID_REQUEST`/`CONTENT_REFUSED`/… → 终局请求；`MODEL_UNSUPPORTED`/`UNKNOWN_MODEL`/`NO_ADAPTER`/
   `INVALID_MODEL_*` → 路由不可用（换模型）；
4. **包装码 + 文本**：并发/限流文本 → 瞬态；配额文本 → 终局；
5. **`stopReason` 兜底**：`max-tokens` / `interrupted` → 瞬态；`aborted` → 停止（不续）；`refusal` → 终局；
6. 其余 → `UNCLASSIFIED`（保守：不自动续，交人工）。

### 与 `dsh-decision-engine` 的口径差异（**刻意不同，别当成谁写错了**）

`dsh-decision-engine/src/host/recovery.ts` 的 `BILLING_AUTH_PATTERNS` 把 `/concurrency limit/i`、
`/rate limit/i`、`/\b429\b/` 一起归进「计费/鉴权硬停」。那是**顶层会话**的保守策略（避免重试洪流）。
子代理续跑恰恰相反：并发限流是「等一会儿就能成」的典型，判成终局会直接否掉用户的核心诉求。
所以本插件把**并发从计费/鉴权里拆出来**（P5 拍板），两条链路各服务各的场景、互不接管
（顶层会话归 decision-engine，子会话归本插件）。

---

## 6. 换模型：候选 / 探测 / 排序（P2）

- **候选集** = 宿主 `llm` 目录 ∩ 已注册 provider。`llm.listProviders()` 只列出**已注册适配器**，
  而适配器只在 profile 配了对应 llm 插件（含凭据）时才注册 —— 这就是「profile 已配置 provider」的宿主事实。
  **不硬编码任何模型清单，不自造 provider**。
- **健康探测**：`llm.resolveModelInfo(provider, model)` —— 走 `registration(provider)`（未注册 provider 直接抛
  `NO_ADAPTER`）并让适配器解析该模型，同时取回上下文窗口与 reasoning 能力（排序要用）。
  **不发起推理请求、不花钱**；带 `AbortSignal.timeout(probeTimeoutMs)`。
  结果按路由键缓存 `probeTtlMs`（默认 5 分钟），**只探候选**，**探不通的永不选**。
  （`reasoningEffort` 是否被支持不在这里探 —— 由随后的 `selectModel` 校验，不支持会返回
  `UNSUPPORTED_REASONING_EFFORT` 并归入 `TERMINAL_REQUEST`。）
- **能力排序**（加权求和，权重来自 `rankWeights`）：
  - 上下文窗口：`candidate / max(候选)`；
  - 工具能力：`declared` = 1 / `unknown` = 0.5 / `unsupported` = 0；
  - reasoning：支持 = 1 / 未知 = 0.5 / 明确不支持 = 0；
  - 成本档位：1→1 / 2→0.7 / 3→0.4 / 未声明→0.5；
  - 同分 → 上下文窗口大者先 → 原始顺序（稳定）。
- **`ROUTE_ALL_DEAD` 的两个产出条件**：① 候选集为空（宿主目录给不出任何可换路由）；
  ② 候选全部探不通。两者都升级人工、**不投递**、不换任何路由。

> **工具能力这一维的诚实说明**：宿主**没有**「该模型是否支持工具调用」的元数据。
> `LlmResolvedModelInfo.toolUpdate` 描述的是「会话中途改工具声明」的形态，缺省表示每次请求都发全量工具表，
> **不代表不支持工具**。因此这一维只认用户在 `modelToolSupport` 里的显式声明；未声明按 `unknown`（0.5），
> 不当作不支持 —— 宁可给中间分，也不要凭空判死一条候选。

---

## 7. 启动重建（P6，台账只留内存但能力不丢）

查询条件：

1. **主路径** `sessionController.list({}, signal)` → 每行 `{sessionId, updatedAt, origin}`；
2. **回退路径** `sessionQuery.listSessions(signal)` → `{header:{id, createdAt, origin}}`
   （`SessionHeader` 没有 `updatedAt` 字段 —— 宿主事实如此，不做假）；
3. **两路取并集**（不是二选一）：`sessionController.list` 可能被 remoteAccess 过滤（DAS U1 未实测），
   二选一会让被过滤的那部分会话**静默丢失**，而 P6 的硬要求正是「不许丢掉重启后继续的能力」。
   同一 id 合并成一行，`updatedAt` 取主路径、`createdAt` 取回退路径；
4. 窗口：`(updatedAt ?? createdAt) >= now − rebuildWindowDays`（「最近 7 天」= 最近有动静）；
5. 两路都要求 `origin === 'subagent'`；`origin` 缺失**不当作子会话**（宁可漏一条，也不要把顶层会话拉进续跑队列）；
6. 每个候选 `sessionQuery.observeSession(id, {projectionMode:'all'})` 取事件，找**最后一条** `turn/end` 交给分类器；
7. 重建记录标 `source: 'rebuild'`，去重键与 live 事件一致 → 不会重复入账（I3）。

重建规模受 `rebuildMaxSessions` 限制；扫描结果按原因码分项写进一行日志：

```
[dsh-subagent-resume] rebuild window=7d by=summaries summaries=… records=… candidates=… observed=… restored=… duplicates=… failed=… truncated=… byReason={"TRANSIENT_CONCURRENCY":1}
```

---

## 8. 注入文本契约（判据 D）

```
【子代理续跑】 child=<id> name=<name|-> class=<FailureClass> code=<ReasonCode> action=<continue|switch-model|new-allowed|escalate> err=<errorCode|none> at=<ISO8601>
续跑：send_message({agent:"<name>", message:"<续跑指令>"})
换模型：先 selectModel 再 send_message；候选见配置
允许新开的前提：<仅 action=new-allowed 时出现原因码>
```

- 首行字段顺序固定、`key=value`、可 `grep -o`；`action=new-allowed` **必带** `new-reason=<ReasonCode>`
  且码必须 ∈ `{NOT_RESUMABLE, CONTEXT_UNRECOVERABLE, TURN_BUDGET_EXCEEDED}`（P4）。
- 代码里导出的 `assertNoticeFormat()` 与判据 D 的 grep 等价，单测直接复用（防止两边各写一套）。
- 注入只走 `sessionController.prompt(…, mode:'queue')`，**只投父（顶层）会话**：宿主对
  `origin === 'subagent'` 的会话一律拒绝（`api/session-controller/src/agent.ts:99-101,307-309`）。

---

## 9. 边界（明确不做）

1. 只处理 `origin === 'subagent'`；顶层会话仍归 `dsh-decision-engine`，两条链路互不接管。
2. 不接管 `aborted`（尊重人的停止动作）：只记台账 + 提示，不自动续。
3. 不跨树：`UNAUTHORIZED` 不做自动修复尝试（不做越权拼凑）。
4. 不同时改父与子的模型：只改子（`selectModel(childId)`），父的路由由用户/UI 决定。
5. 不持久化会话正文：台账只存 id/码/签名，且**只留内存**（P6）。
6. **不拦截宿主自己的 `subagent` 工具调用**：P4 的强制面落在「闸门判定 + 注入文本必带原因码 +
   `assertNewChildReason()` 可机检断言 + `subagent_resume` 拒绝错码」四处。要在 `subagent` 工具层硬拦，
   需要挂 `tools/pre-execute` 钩子 —— 超出 DAS §7 的契约面，留给 review 出结论后再加。

---

## 10. 回滚

| 层级 | 动作 | 生效 |
|---|---|---|
| 秒级 | 设置页把 `enabled` 关掉（volatile 热更） | 停止订阅/注入/工具注册 |
| 分钟级 | 从 profile 卸载并按常规重启本体 | 插件代码不再加载 |
| 数据 | 无需清数据 | 台账只在内存，进程退出即消失；会话日志一字未写 |

**回滚不留残**：不写 `$DSH_HOME` 下任何新目录、不写会话日志、不改上游。

---

## 11. 环境支持矩阵

| 项 | ubuntu-4090（源码版，主力） | windows-lite（桌面版） |
|---|---|---|
| 加载 | ✅ 适配（profile `web`，条目 id `subagent-resume`） | ⚠️ 未实测（需在 Windows 侧装后复核） |
| 自动续跑 | ✅ 依赖 `subagents.sendMessage` 公开面 | ⚠️ 同上 |
| 启动重建 | ✅ 依赖 `sessionQuery` / `sessionController.list` | ⚠️ 同上 |
| 配置卡 | ✅ `plugins.bundle.config` | ⚠️ 同上 |
| 可选依赖 | 无（全部宿主既有服务；缺服务只丢本插件能力，不连坐） | 无 |

**未在 Windows 实测**：本包只在 Ubuntu 源码版完成离线单测与产物门禁，**没有任何真实实例上的效果验收**
（本次任务明确不装机、不重启）。

---

## 12. 开发与验收

```bash
pnpm check     # 构建 + 产物门禁 + 双 tsconfig typecheck + 全部单测
pnpm test      # 只跑单测（node --test test/）
pnpm build     # 只构建 + 门禁
```

隔离实例验收脚本：`test/integration-isolated.mjs`（**不在 `pnpm check` 里跑**，需要真实实例，详见脚本头部说明）。
它只使用 `/tmp` 下的临时 home 与端口 3085/3086，且只终止自己启动的进程。
