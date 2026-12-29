# CHANGELOG — dsh-subagent-resume

## 0.2.2（2026-12-25 · 代码去注释）

按编码总则 R-16 移除 `src/`、`test/`、`scripts/`、`cordis.patch.yml` 内的全部注释；代码逻辑逐 token 与移除前一致（esbuild 压缩产物对比 0 差异）。

- 原先注释里的决策与坑收拢到本文件「设计要点与坑（去注释登记）」一节：分工线、分类器口径（并发≠配额）、启动重建、台账护栏、投递时序（`whenIdle`）、换模型授权、注入文本契约。
- 无新增配置键、无行为变更。回滚：退回 0.2.1 tgz 重装。

## 0.2.1（2026-12-21）

自克隆拒绝可单独配置：新增外部参数 `rejectSelfClone`（默认 true）。
关掉后仍要求 `agent_preset` 必填，但允许子代理取与父代理相同的 preset。

### 变更

- 新增配置键 `rejectSelfClone`（默认 true），与总闸 `presetGuardEnabled`、必填逻辑相互独立：
  - `presetGuardEnabled=false`：闸门整体不挂钩子（agent_preset 不必填、不自克隆校验）。
  - `presetGuardEnabled=true` + `rejectSelfClone=false`：仍要求 agent_preset 必填，但放行自克隆。
  - `rejectSelfClone=true`（默认）：必填 + 拒绝自克隆。

### 回滚

- 单开关回滚：`rejectSelfClone=false`（秒级，保留必填闸门）。
- 整体回滚：退回 0.2.0 或 0.1.1 tgz 重装。

## 0.2.0（2026-12-21）

并入原独立插件 `dsh-subagent-preset-guard`：子代理委派时让 `agent_preset` 必填并拒绝自克隆。
两者同属「子代理治理」域，合并后由同一包、同一配置卡管理，减少一次安装与一次重启。

### 变更

- **委派闸门内联**：原 `dsh-subagent-preset-guard` 的 501 行 host 逻辑原样迁入
  `src/host/preset-guard.ts`，`apply` 改名 `applyPresetGuard`，由本包 `apply` 调用；
  行为逐字一致（`tools/pre-execute` 先判后放行 + `agent/created` 改写 schema）。
- **独立开关**：新增配置键 `presetGuardEnabled`（默认 true）与 `presetGuardToolName`（默认 `subagent`）。
  闸门独立于「失败续跑」总开关 `enabled`：关续跑不影响闸门，反之亦然。
- **id 不变**：profile 条目 id 仍是 `subagent-resume`；`dsh-subagent-preset-guard` 从依赖与 bundles 移除。

### 回滚

- 闸门单独回滚：`presetGuardEnabled=false`（秒级，保留依赖）。
- 整体回滚：退回 0.1.1 tgz 并重装，`dsh-subagent-preset-guard` 重新加入依赖。

## 0.1.1（2026-12-06）

四条运行实例缺陷 + 一条安装器缺陷，全部有「修前失败 → 修后通过」实测证据
（上游真实 manager 探针 + 插件逻辑探针；命令与摘录见交付报告）。

### 修复

- **修 1（阻断）续跑不起回合**：投递前先等子会话回合收敛（`settleQuiescent()`，
  读 `agent.whenIdle()`，上限 = 新配置键 `settleWaitMs`，默认 1500ms）。
  根因：插件在 `turn/end` 事件里立刻投递，那一刻子会话 driver 仍在 running 相位，
  上游 `steer()` 的唤醒被判为「活 driver 自己会取」而丢弃，消息停在 `next-step`；
  结算侧在 `failureAt !== undefined` 时不把待取消息当作还要干活
  （`subagent/src/manager.ts:1358`），关掉 Activation 并取消该消息
  （`continuation.spec.ts:1262` 有同款实证）。表现就是「投递返回 messageId，但一个回合都不起」。
  实测：修前 `turn/start` 1→1、子桩请求 1→1；修后 1→2、1→2，`childSessionId` 不变、父会话子会话数不增。
- **修 2 `selectModel` 丢 `this`**：`src/host/index.ts` 两处 `{ selectModel: host.subagents.selectModel as never }`
  解构了类方法，实测 `TypeError: this.requireManager is not a function`
  （上游 `subagent/src/index.ts:450-457` 的方法体就是 `this.requireManager()`）。
  改为 `selectModelChannel(host)` 统一以方法调用形态转接；同文件其它服务调用逐个自查（`agents.get` 同样改成箭头转接）。
- **修 3 streak 永不涨**：`ledger.noteFailure()` 从 `if (delivered.ok)` 之后挪到**投递之前**
  （与 `dsh-decision-engine/src/host/seams.ts:485-487`「计数先于注入」同口径），
  并保证**一次失败事件只记一次**（投递失败分支只读 `streakNow`，不再重复计数）。
  实测：修前连续 6 次失败后 `streak` 仍是 0、永不新开；修后 1→5，第 6 次 `action=new-allowed` +
  `new-reason=TURN_BUDGET_EXCEEDED`，且不再投递。
- **修 4 `pnpm typecheck` 缺入口**：新增 `scripts/typecheck.mjs`（双 tsconfig `tsc --noEmit`），
  并让 `scripts/build.mjs` **import 同一实现**，两边口径不再可能分叉。修前 `rc=1`（MODULE_NOT_FOUND），修后 `rc=0`。

### 新增

- 配置键 `settleWaitMs`（默认 1500；`0` = 不等，回滚通道）。
- 控制面错误码映射补齐实测码：`UNSUPPORTED_REASONING_EFFORT`（→ `ROUTE_UNAVAILABLE`，
  会换下一个候选）、`LLM_PROVIDER_NOT_FOUND`（→ `ROUTE_NOT_IN_CATALOG`）、
  `INPUT_CLOSED`（→ `NOT_RESUMABLE`）、`CANCELLED` / `ACTIVATION_TEARDOWN_FAILED`（→ `CONTINUATION_BLOCKED`）。
- 回归测试：桩改成**像上游一样依赖 `this`**（`assertBound`），同类绑定 bug 以后必红；
  新增「投递前必须等收敛」「不预置计数也到得了第 6 次新开」「投递失败不重复计数」三组用例。

### 打包与装机（本版由 release 执行）

- 已重打包 `dsh-subagent-resume-0.1.1.tgz`，经 `ops/linux/install-plugin.sh --apply` 装入
  profile `web`；**运行实例未重启**，3082 进程内仍是 0.1.0 的已加载代码，
  新版需重启后才生效（重启前的 profile 依赖与磁盘实体已是 0.1.1）。
- 装机期间止血配置（profile `cordis.patch.yml` 内 `autoResume=false` / `autoSwitchModel=false`）保持不变。
- 安装器 `~/.local/bin/dsh` 的 `DSH_HOME` 尊重外部环境变量，属 `ops/linux` 侧修复，不在本包内。
- `subagents.prompt(delivery:'queue')` 这条备选路径**未采用**（它会把消息记成 `source.kind='user'`，
  与 DAS §2.2 的诚实记账决定冲突），留待设计复核。

## 0.1.0（2026-12-06）

首版。按 `dsh-plugins-public/docs/分析/DAS-子代理失败续跑-20261206.md` §7 契约实现，
用户拍板 P1–P6 + T10 全部落地。

### 新增

- **失败分类器**（`src/host/classify.ts`）：DAS §3.2 的 25 行分类表 + §3.3 的两段式识别
  （结构码优先 → 包装码 + 文本兜底 → `stopReason` 兜底）。复用上游 `CONTINUABLE_FAILURES` 基线，
  不自己发明码表。**并发与配额分开判**（P5）：`/concurrency limit/i`、`/too many concurrent/i`、
  `/rate.?limit/i`、`/\b429\b/` 判瞬态可续；`/quota/i` 等判终局升级人工。
- **内存台账**（`src/host/ledger.ts`，P6 只留内存）：去重键 `childId|failureSig|lastTurnEndSeq`、
  进程内单飞、hold 抑制、连续失败计数、每树并发计数。
- **事件观察**（`src/host/observe.ts`）：只处理 `header.origin === 'subagent'` 的 `turn/end`。
- **注入文本**（`src/host/notify.ts`）：§7.3 格式 `【子代理续跑】 child=… action=… err=… at=…`，
  `action=new-allowed` 必带 `new-reason=`（P4），并导出与判据 D 等价的 `assertNoticeFormat()`。
- **换模型**（`src/host/model-switch.ts`）：候选 = 宿主 `llm` 目录 ∩ 已注册 provider（P2，不硬编码清单）；
  轻量健康探测（`resolveCallConfig`，TTL 5 分钟，只探候选，探不通的永不选）；
  按能力加权排序（上下文窗口 / 工具能力 / reasoning / 成本档位）；`ROUTE_ALL_DEAD` 两种产出条件。
- **续跑投递**（`src/host/resume.ts`）：`subagents.sendMessage`（同一 child session），
  换模型用 `{kind:'ancestor'}` 授权，不冒充 user。
- **新开闸门**（`src/host/new-child-gate.ts`）：P3 连续 5 次才允许新开；P4 缺原因码即可机检的违规。
- **启动重建**（`src/host/startup.ts`，P6）：扫最近 7 天、`origin=subagent`、末轮异常结束的子会话，
  重建等价内存台账；`sessionController.list`（updatedAt 口径）+ `sessionQuery.listSessions`（createdAt 口径）
  **取并集**（避免被 remoteAccess 过滤的会话静默丢失）。
- **工具 `subagent_resume`**：参数 `childSessionId` + 可选 `provider`/`model`/`reasoningEffort`/
  `message`/`newReason`；成功 = 同一 child session，失败返回原因码。工具名匹配 `^[a-zA-Z0-9_-]+$`。
- **配置卡**（`src/client/`）：`plugins.bundle.config`（key = 包名），全部配置键可见可改、可恢复默认。

### 设计增量（相对 DAS §7.2/§7.4，均为显式登记）

- `FailureClass` 补齐 25 行一一对应所需的桶（`create-bound` / `preset-issue` / `duplicate-child` /
  `route-not-in-catalog` / `persistence-missing` / `tree-unavailable` / `continuation-blocked`）。
- `ReasonCode` 增 `TURN_BUDGET_EXCEEDED`（§7.3 用它当合法 `new-reason=`，§7.2 漏列）与
  `ROUTE_ALL_DEAD`（P2 候选全探不通）。
- 默认值按**用户拍板**覆盖 §7.4 的保守默认：`autoResume` 由 `false` 改 `true`（P1）、
  `autoSwitchModel` 由 `false` 改 `true`（P2）、`fallbackModels` 语义由「空 = 不换」改为
  「空 = 宿主目录全集」（P2 的候选集定义，用 `modelAllowlist` 做可选收窄）。
- 「允许新开」的判定放在「是否自动执行」之前：P3/P4 的结论对父 agent 有用，与插件是否动手无关。

## 设计要点与坑（去注释登记）

2026-12-25 按 R-16 移除代码注释后，原先承载于注释的决策与坑收拢到此处（完整判据见 `dsh-plugins-public/docs/分析/DAS-子代理失败续跑-20261206.md`）。

### 分工线与链路边界

- 插件只做**可机判的机械部分**（DAS §4.3 方案 c）：分类、台账、去重、写原因码、换模型候选排序、投递；「是否继续 / 换到哪个模型 / 要不要新开」的价值判断仍归人/父 agent（`autoResume` / `autoSwitchModel` 可关）。
- 只处理 `header.origin === 'subagent'`（§8.1-1）：顶层会话仍归 `dsh-decision-engine` 的 recovery 链路，两条链路互不接管，避免双注入。
- 只处理 `turn/end`，别的类型不扫描、不缓存。
- 字段缺失即 undefined，绝不猜：旧日志没有 `code` 就是没有（→ `unclassified`），不拿 `message` 反推一个码冒充事实。

### 分类器（`host/classify.ts`）

- 规格真源 = DAS §3.2 的 25 行分类表 + §3.3 两段式识别规则；上游「可继续」清单必须复用基线、不自己发明码表。
- **并发 ≠ 配额（P5 拍板，DAS §3.3）**：`dsh-decision-engine/src/host/recovery.ts` 把 `/concurrency limit/i` 与 `/rate limit/i` 一起归进「计费/鉴权硬停」，那是为顶层会话服务的保守策略；子代理续跑恰恰相反——并发限流是「等一会儿就能成」的典型，判成终局会直接否掉用户核心诉求。本文件把并发拆出来，口径差异见 README「与 decision-engine 的口径差异」。
- 限流样本（本机实测 E11）：`{"message":"Concurrency limit exceeded for user, please retry later","code":"PI_AI_ERROR"}`。`MALFORMED_RESPONSE` 上游与 TIMEOUT 同标 `retryChoice: true`，归进传输桶而非 `unclassified`。
- 错误文本归一化（照 `loop-guard.ts` 语义）：去首尾空白 → 折叠空白 → 小写 → 数字串折成 `#` → 截断；`retry after 30s` 与 `retry after 60s` 是同一类失败。
- 失败签名 `code|stopReason|归一化文本`：比 loop-guard 的 `kind|text` 多带错误码（`PI_AI_ERROR` 与 `RATE_LIMIT` 是两种失败，即使文案相同也不该共用连续失败计数）。

### 台账与启动重建（`host/ledger.ts`、`host/startup.ts`）

- 台账**纯内存**（P6 拍板），零 IO；会话日志是唯一持久真源，启动时从日志重建等价内存态，保住「重启后继续」。
- 为什么重建就够（DAS §2.3 结论 3）：父离线时上游连 settlement notice 都不落盘，「父记不住」是机制性的；但子会话自己的日志持久，失败的 `turn/end.reason.error.code` 写在那里。
- 重建扫描口径：最近 7 天（`updatedAt ≥ now−7d`，= 最近有动静；回退路径 `sessionQuery.listSessions` 只有 `createdAt`，就按它，不造假）、`origin=subagent`、末轮异常结束；再对每个候选 `observeSession(id,{projectionMode:'all'})` 取最后一条 `turn/end` 交分类器。幂等：同 `(childId, failureSig, lastTurnEndSeq)` 已存在不重复写（I3）。
- 护栏收敛（DAS §8.3 R1/R2/R5）：去重键 `childId|failureSig|lastTurnEndSeq`（同一失败点只出一条）；`singleFlight` 进程内 in-flight 表（封并发双击）；`hold` + TTL（用户「先放着」后一段时间不打扰）；`streakOf`（同一失败原因连续 N 次就停手，P3 的 5 次）。续跑尝试计数放在**投递前**（R2：注入后才计数会漏掉最快的那一次）。淘汰最旧记录时优先淘汰**非 pending** 的（pending 是「还没交代清楚」的事实）。

### 投递时序（`host/resume.ts`）——最关键的坑

- 子会话投递只能走 `ctx.subagents.sendMessage(sender, childId, content, {signal})`：`sessionController` 对 `origin === 'subagent'` 一律拒绝（`api/session-controller/src/agent.ts:99-101,307-309`）；`sendMessage` 的冷恢复入口 `deliverToMember` 会 `restoreTarget` 后用**同一个 childSessionId** 复用 Session 日志，这是「原会话框继续」的物理基础（§2.2）。
- 不用 `subagents.prompt`：它 source 写死 `kind:'user'`（`index.ts:527-533`），日志会谎称「用户说的」；`sendMessage` 诚实记为 `agent-message/relay`。
- **投递前必须先 `await settleQuiescent()`**（修 1 的核心；实测 2026-12-06，上游真实 manager + 真实 AgentLoop）：插件在 `turn/end` 事件里同步投递，此刻 `agent.status` 仍报 `running`（`agent-loop/src/agent.ts` 的 `kick()` finally 才置 idle），于是 ① `steer()` 的唤醒被当「活 driver 自己会取」丢弃；② 消息停在 next-step 没人取；③ 结算侧 `manager.settlementState()` 在 `failureAt !== undefined` 时不把待取消息当作还要干活（`manager.ts:1358`），关掉 Activation，未取消息被取消（`continuation.spec.ts:1262` 实证）。结果：`sendMessage` 返回 messageId（投递「成功」）但子会话 `turn/start` 不增。先等 driver 真正 idle（`whenIdle()`，有上限）再投，`wakeDriver()` 会直接开新回合；子会话已释放（`cold`）则走冷恢复，同样起新回合。`settleWaitMs=0` = 回滚通道不等；调用方信号可能长命，跑完必须摘监听防泄漏。
- 换模型授权用 `{kind:'ancestor', agent: parent}`：父 agent 天然有资格给自己的子会话换模型（`authorizeSelection` 对 ancestor 查族谱，`manager.ts:769-779`），不需要冒充 `{kind:'user'}` 越权（DAS §2.1）。

### 换模型（`host/model-switch.ts`）

- P2 拍板：候选集 = 宿主 `llm` 目录 ∩ profile 已配置 provider（`llm.listProviders()` 列出的已注册适配器即「已配置」，不读 profile 文件、不硬编码模型清单）；失败时对候选做一次轻量健康探测，TTL 5 分钟，只探候选，探不通的永不选；按能力排序（上下文窗口 / 工具 / reasoning effort / 成本档位）。
- 「探活」诚实口径：调 `llm.resolveModelInfo(provider, model)`（走 `registration(provider)`，未注册 provider 抛 `NO_ADAPTER`），**不发起推理、不花钱**，顺带取回上下文窗口与 reasoning 能力供排序；探的是「路由能否解析并派发」，不是「provider 网络此刻通不通」（后者只能靠真实请求，失败再进分类器）。`reasoningEffort` 不支持时 `selectModel` 抛 `UNSUPPORTED_REASONING_EFFORT`，分类为 `terminal-request`。
- 工具能力宿主无此元数据（`LlmResolvedModelInfo.toolUpdate` 描述的是会话中途改工具声明，不代表不支持工具），只认用户在 Config `modelToolSupport` 的显式声明，未声明 = `unknown`（不当作不支持）。

### 新开闸门与注入文本契约（`host/new-child-gate.ts`、`host/notify.ts`）

- P3：同一子代理连续续跑失败 5 次后才允许新开；P4：新开强制写原因码，缺码视为违规，有可机检断言（`assertNewChildReason()` 同时被工具、台账推进、单测、EVIDENCE 脚本复用，保证验收 grep 与运行时判定不是两套规则）。
- 边界：本期不拦截宿主自己的 `subagent` 工具调用（需挂 `tools/pre-execute` 钩子，超出 DAS §7 契约面，且会干扰正常新开）。
- 注入文本是本插件唯一有外部契约的文本（增补 A + 判据 D）：首行严格 `【子代理续跑】 child=… name=… class=… code=… action=… err=… at=…`，字段顺序固定、`key=value`、单行可 `grep -o`；`action=new-allowed` 时必须追加 `new-reason=<ReasonCode>`；后续行是人话指引。投递通道 `sessionController.prompt(…, mode:'queue')` 只投父（顶层）会话，子会话投递走 `subagents.sendMessage`。

### 其他

- 配置：组件里不留可调常量，退避曲线、失败上限、TTL、并发上限、7 天窗口、总开关、候选排序权重、探测超时全部是配置键、全部 volatile、默认值只在 `host/config.ts` 出现一次；每次判定实时解析（设置页改完即生效，不需重启）。
- 不变式（DAS §6）：I1 续跑不新增子会话；I2 每条台账记录恰有一行原因码注入文本；I3 同键只产生一条记录；I4 换模型成功但投递失败时 `model/selection` 已生效且只追加一条；I5 `autoResume=false` 时绝不调 selectModel/sendMessage（只注入提示）。
- `shared/contracts.ts` 与设计 §7.2 的增量（`FailureClass` 补桶、`ReasonCode` 补 `TURN_BUDGET_EXCEEDED`/`ROUTE_ALL_DEAD`）是已登记项，不是笔误。
- 客户端配置卡：`plugins.bundle.config` 的 key = 包名，命名空间 = profile 条目 id（两者不同）；服务缺失要有一条可见诊断但绝不抛（抛会拖垮同批插件的 combo）。
