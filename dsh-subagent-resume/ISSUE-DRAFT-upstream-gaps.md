# DRAFT（未提交）— 子代理失败语义的三个上游缺口

> **状态：草案，不提交、不提 PR、不开 issue。** 交给 review 定夺后再由人执行。
> 证据基线：上游 checkout `<workspace>/deepseek-harness`，
> 分支 `local/downstream-2026-12-on-841f76d`，HEAD `38569f10be58`，版本 `0.2.3-alpha.3`，
> `git status --short` 为空。行号只对该版本成立；判据以它指向的代码内容为准。
> 来源分析：`dsh-plugins-public/docs/分析/DAS-子代理失败续跑-20261206.md` §2.3 / §2.4 / §10。

---

## 缺口 1：完成通知里没有错误码，父 agent 拿不到子代理失败原因

**现象。** 子代理以 `error` 收尾时，父会话收到的 settlement notice 只有 5 档 `stopReason` 枚举
（`completed` / `aborted` / `max-tokens` / `refusal` / `error`）与 `senderSessionId`，
**没有任何错误码**。父看到的一行永远是 `… failed before it finished.`，
无法区分「限流（等一下就好）」「配额耗尽（别重试）」「路由不可用（换模型）」。

**证据。**
- `packages/subagent/subagent/src/continuation-messages.ts:29-39` —
  `SubagentSettledMessageSource` 只有 `summary` / `stopReason?` / `senderSessionId`，无 `code`。
- `packages/subagent/subagent/lib/types/types.d.ts:296-335` — `SubagentResult` 有
  `output` / `structured?` / `diagnostic?` / `stopReason` / `provisional?`，**无 `code`、无 `status`**。
- `packages/subagent/subagent/src/continuation-messages.ts:106-129` — summary 文案只有 5 档，均不含码。
- 真正的码只存在于**子会话日志**：`turn/end.reason.error.code`
  （`packages/core/session/lib/types/types.d.ts:195-204`，`LlmFailure = {message, code, status?, …}`）。
- 本地子代理的 `diagnostic` 通常为空（`diagnostic` 主要出现在 out-of-process provider，
  `subagent/src/out-of-process.ts:19-33`），所以父**连错误文本都看不到**。

**影响。** 父 agent 无法按原因分流：把「配额耗尽」当「网络抖动」重试会烧配额，
把「限流」当终局会直接放弃本可完成的委派。下游只能用插件去读子会话日志再自己转述
（本仓 `dsh-subagent-resume` 就是这么补的），但这要求下游理解上游事件格式，属于重复劳动。

**建议（最小增量，不改语义）。**
1. `SubagentResult` 加可选 `failureCode?: string`（1 行类型）。
2. `finishDisposal` / `captureLocalResult` 从子日志末条 `turn/end` 取 `reason.error.code` 填进去（约 3–5 行）。
3. `settlementSummary` / `createSettlementMessage` 追加一段 `failure code: X`（约 5 行）。
预估 3 文件 / 10–15 行，纯增量，对现有读者向后兼容（新字段可选）。

---

## 缺口 2：父离线时完成通知不落盘，重启后「子代理为什么失败」彻底丢失

**现象。** 子代理结束时如果找不到**活着的**祖先，上游只写一行 `logger.warn` 并发一个生命周期事件，
**不往任何会话日志写东西**。于是进程重启、父会话已关、父在另一窗口未 attach 这几种情况下，
「刚才哪个子代理失败了、为什么失败」在父的视野里**不存在**。

**证据。**
- `packages/subagent/subagent/src/manager.ts:1456-1513` — `notifySettlement`：
  `recipient === undefined` 时只 `this.ctx.logger.warn('subagent late settlement orphaned: …')`
  + `host.emitLifecycle('subagent/late-settlement-orphaned', …)` 后 `return`。
- `packages/subagent/subagent/src/manager.ts:1523-1537` — `settlementRecipient` 只遍历
  `this.ctx.agents.get(sessionId)` 且要求 `fiber.state === ACTIVE`。
- 现场旁证：本机父会话 `session-922475a9-…` 有 18 个子会话，父日志里**没有任何一条**子代理失败的可读原因。

**影响。** 「重启任务后让子代理接着干」在机制上无基础：重启后的父会话是空白的，
任何提示词层面的规则（persona / skill）都无从判断该续哪一个、该不该换模型。
下游只能自己维护跨进程记忆（本仓插件用内存台账 + 启动时扫会话日志重建），
但那是**绕过**上游语义缺口的外部补偿，且天然弱于上游原生落盘（下游要自己解析事件、自己判可续性）。

**建议（二选一，按代价排序）。**
- **推荐：不做源码补丁。** 让下游用「会话日志 + 启动重建」补偿即可（事实都在子会话日志里，
  需要的是聚合而不是新事实）。本仓 `dsh-subagent-resume` 的 `startup.ts` 已按此实现。
- **若要根治**：在 `notifySettlement` 的 orphaned 分支增加「写入父会话日志的离线队列」
  （父会话下次被打开时补投）。改动约 1 文件 / 40–60 行，**触及投递语义**（何时算已投递、重复投递如何幂等），
  风险明显高于缺口 1，**不建议**在没有明确产品需求时做。

---

## 缺口 3：没有轮次 / 步数上限，「轮次太多了」无判据可依

**现象。** 用户在需求里给出的「允许新开」条件之一是「除非确实轮次太多了」，
但上游**没有**任何轮次 / 步数上限：既没有可配置的 `maxTurns` / `maxSteps`，
也没有「本会话已跑 N 轮」的可读判据。下游要判「轮次太多」只能自己数 `turn/end` 事件。

**证据。**
- `packages/core/agent-loop` 无 `maxTurns` / `maxSteps`（全仓 grep 无命中）。
- `packages/guard/` 只有 `repeat-tool-reminder` 与 `timeout-policy`，都不是轮次预算。
- 相关但语义不同的边界：树并发名额 `ACTIVATION_LIMIT_REACHED`（`subagent/src/activation.ts:28-38`，
  默认 `maxActiveSubagents = 8`）、单父扇出 `FANOUT_LIMIT`（`subagent/src/child-agent.ts:41-53`）、
  委派深度 `DEPTH_EXCEEDED`（同文件 `:31-35`）——**三者都只在创建期生效**，
  且都是「瞬时/结构性」约束，不能当作「该新开」的理由（续跑本来就不受它们约束）。

**影响。** 「一个子代理已经续了 5 次还在同一个错误上打转」这类场景没有上游信号；
下游必须自己定义阈值（本仓插件用台账里的连续失败计数，默认 5 次，
见 `dsh-subagent-resume/src/host/new-child-gate.ts`）。这带来两个后果：
① 每个下游各定一套口径，行为不可比；② 用户无法在设置面统一调这个预算。

**建议。** 给 agent loop 增加一个可选的轮次/步数预算（`maxTurns?` / `maxSteps?`），
到限时以**明确的 stopReason**（而不是 `error`）收尾，让父与下游都能读到「这是预算耗尽，不是失败」。
若担心语义扩张，最小版本只需：在 `turn/end` 上带 `turn: number`（**已有**）+
一个可选配置上限，超限时 `stopReason: 'budget-exhausted'`。
这样本仓插件可以把 `TURN_BUDGET_EXCEEDED` 从「下游自定阈值」升级成「读上游事实」。

## 缺口 4：对「刚失败、已 idle」的子会话投递消息会被静默吞掉（投递成功但不起回合）

**现象（2026-12-06 实测，真实 manager + 真实 AgentLoop）。** 子会话 `turn/end` 记为 `max-tokens`
（或任何失败）后，父侧立刻用 `ctx.subagents.sendMessage(parent, childId, …)` 续跑：
调用**成功返回 `messageId`**、子会话日志里也确实出现 `agent/inbox/spliced{target:'next-step'}`，
但**永远不会出现新的 `turn/start`**，模型请求数也不增。等 3 秒后子 Agent 仍 `running`/idle 停在那儿，
消息一直没人取。

**根因（三条叠加，都在上游）。**
1. `Subagents.sendMessage` 内部**写死** `delivery:'steer'`（`subagent/src/manager.ts:631-651`，
   `deliverToMember(..., { delivery: 'steer' })` 在 `:642`），调用方无法选择 `queue`；
2. `agent-loop/src/agent.ts:231-249` 的 `wakeDriver()` 在 `phase.kind !== 'idle'` 且不是
   `maintenance`/aborted 时**直接返回、也不记 `wakeRequested`**（注释假设「live driver 会自己来取」）。
   而插件是在 `turn/end` 事件里投递的 —— 那一刻 `kick()` 的 finally 还没把 phase 置 idle，
   于是这次唤醒被丢弃；消息停在 `next-step`；
3. `subagent/src/manager.ts:1358` 的 `settlementState()`：`failureAt !== undefined` 时
   **不把 `next-turn`/`next-step` 里的待取消息当作「还要干活」**，直接判 `ready` 关掉 Activation，
   未取输入随 Agent 释放被取消（`subagent/tests/continuation.spec.ts`
   的 `never runs input that reaches a maintenance restoration directly` 给了同款结论）。

**影响。** 「续跑」这类最自然的用法（失败就投一条继续的消息）**在事件驱动下默认失效**，且失败是静默的
（有 `messageId` 回报）。下游插件的实测对比：不做任何等待时 `turn/start` 1→1、请求 1→1；
先 `await agent.whenIdle()` 再投则 1→2、1→2。

**建议（任一即可）。**
① `Subagents.sendMessage` 暴露 `delivery?: 'queue' | 'steer'`（`queue` 走 `followup`，
   上游自己的 `deliverPrompt` 就是这样，见 `manager.ts:883-885`）；
② `wakeDriver()` 在「非 idle 且不是 maintenance」时也置 `wakeRequested`，
   由 `kick()` 的 finally 统一 replay（现在只有 maintenance/aborted 会 latch）；
③ `settlementState()` 把「有未取输入」的判定与 `failureAt` 解耦：待取输入存在就不算 ready。

本轮下游处置：插件在投递前 `await settleQuiescent()`（读 `agent.whenIdle()`，有上限）
把子会话等到真正 idle 再投，绕过这个窗口；**这属于下游绕路，根因仍在上游。**

---

## 附：四条缺口与下游补偿的对应关系（提交时保留这段，便于维护者判断该不该修）

| 缺口 | 下游当前补偿 | 补偿是否充分 |
|---|---|---|
| 1 无错误码 | 插件读子会话 `turn/end.reason.error.code` 后自己转述给父 | 充分（事实在日志里，只差转述） |
| 2 父离线不落盘 | 插件内存台账 + 启动扫 7 天会话日志重建 | 基本充分（需要下游解析事件格式） |
| 3 无轮次上限 | 插件自定义连续失败阈值（默认 5） | 不充分（口径各自为政、用户不可统一配置） |
| 4 投递被吞（steer 唤醒丢弃 + 结算不认待取输入） | 插件投递前 `await agent.whenIdle()`（`settleWaitMs`）等回合收敛 | 有效但是绕路（多一次等待；根因仍在上游，建议按缺口 4 的建议修） |
