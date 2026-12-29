# CHANGELOG

## 0.1.6 — 2026-12-25

**注释清零，设计理由归档。**

按 S1-10 R-16 清除源码、脚本、配置内的全部注释与文档字符串（门禁 `no_comments.py` 由 238 处归 0），无行为变更。
原注释承载的口径与踩坑记于此；回滚：退回 0.1.5 tgz 重装。

### Host 采集与路由

- 只读：一条 exact Fetch 路由 `GET /api/agent-status.state`，走 `ctx.connection.fetch`（宿主完成鉴权），响应一律 `no-store`（面板在轮询）。
- 数据源两类：`ctx.agents` / `ctx.subagents` / `ctx.sessionQuery` 的公开面，投影成看板行。宿主类型的字段一律在本插件内声明最小面，不 import 上游类型，避免版本漂移。
- **采集失败必须如实上报**：空名录会被读成「没有 agent 在跑」，那是错的结论。轮次位置读不到也不补默认值，缺失即「未知」；取消是调用方的意图，不能被当成「读不到」吞掉。
- 读投影前先取运行树，避免采集过程中 agent 离场。普通 fork、侧聊与回退各自独立；已失去运行时所有者的行，客户端只沿能确认的子智能体父边查找。树内名字优先 subagent 名，其次父边判定，最后退化到会话 id 前缀。

### Client 接线

- 两个会话插槽（小节、小节 actions）各自 inject：内核按各自声明时机放开它们，挂在一处会因声明顺序漏注册。小节顺序取 50（环境 0、变更请求 100、子智能体 200），紧跟环境、在所有内置小节之上。
- 页签类型不认领资源地址，只由 `openTab(kind)` 打开。右栏服务与会话面常晚于本插件就绪：先直接试一次，没就绪就用有限退避重试，预算用尽只记人读原因，不静默缺席。
- **插件不替内核开面板**：`show_agent_status` 只把「Agent 动态」页签掀到前台；会话面板开合由内核偏好决定。早先「没展开就替你展开」「右栏空就替你开一页」会跟读者手动收起打架（点掉了又回来），也违背「不默认展开右栏」。
- 共享轮询器：一个页面只开一条定时器，节奏取所有订阅者的最小值；同一飞行中的请求不叠加，单个订阅者出错不影响他人；首个订阅者到达时立即推进一轮；请求带超时（宁可显示「慢」也不挂一个永不结算的 fetch）。
- 开关上的运行中计数走活动源（0.2.3-alpha.3 起 `conversation.session.panel.indicator` 已删），数据源与小节同一个轮询器；宿主不支持该服务时计数缺席，其余照常加载。
- 会话插槽身份按主树筛选：运行树优先，未驻留的当前会话只沿 subagent 父边查找，防止侧聊、回退与普通分叉串树；缺少面板身份或遇到环时不展示进程总表。

### 构建与校验

- `build.mjs` 双端构建 + 产物门禁：Host 关键导出（VERSION / name / inject / apply）真实存在；Client 含插件 id、`__ModuleLoader__`、实际注册的插槽名与页签种类；版本单一事实源 = `package.json`（同步 `src/index.ts` 与 `src/shared/constants.ts`）。
- `node --check` 对 ESM 是假阴性（CMP 规范 §2.3），必须再用 `vm.Script` 以 classic script 语义校验；Client 的 React 由 DSH web 外壳提供，不内联进产物。
- 构建期拦工具名：违规名（点号 / 空格 / 中文）会让 DeepSeek API 整单 400、会话每轮报 `Invalid 'tools[N].name'` 卡死，判据源 = `constants.ts` 的 `TOOL_NAMES`。不引 Playwright / bsk（需求硬约束，用字符串门禁兜住）。
- `cordis.patch.yml` 只声明 id / name，不写 config：两个旋钮（轮询节奏、TTL）都有代码默认值，少一个键就少一处文档漂移。

## 0.1.5 — 2026-12-24

**面板开关上的状态点迁到活动源（适配宿主 0.4.0-alpha.1）。**

- **删**注册到 `conversation.session.panel.indicator` 的 `AgentOverviewIndicator`（该插槽宿主 0.2.3-alpha.3 已删，注册了也永不渲染），连同它的 6×6 圆点样式。
- **加** `sessionPanelActivities` 活动 `agent-overview.running`（「Agent 运行中」，`order: 50`）：`observe(sessionId)` 从 `/api/agent-status.state` 的共享轮询快照（存活行）与会话列表、界面状态里取本主树在跑的 agent（在跑记 `running`，等用户答复记 `attention`），压成一条「N 个 Agent 运行中」；本主树没有在跑的 agent 时活动为空，开关上不画计数。宿主把 `running` / `attention` 的项数画在开关图标上，能力与原来的状态点一致。
- `inject` 补 `sessionPanelActivities`、`sessions`、`uiSession`、`uiSession:sessionStatus`；小节与标题计数两处注册不变。
- 新增 `test/activity.test.mjs`：主树筛选、空活动、快照身份、`ctx.inject` + effect 注册。


## 0.1.4 — 2026-12-14

- 会话小节、标题计数与可用的开关状态点按面板所在主树统计。右栏「Agent 动态」和 `show_agent_status` 保持全局视图。
- 用宿主公开的 `rootOf` 补齐直属父级离场后的归属。切换到冷会话时只沿已加载的子智能体摘要查找主树，不唤醒历史会话。
- 补充多主树、侧聊、回退、空身份和循环父链测试。

## 0.1.3 — 2026-12-11

**把「替内核开面板」的两段代码删掉，回到单一职责。**

- **删** `ensurePanelOpen()`：轮询里只要 `visible.pinned === false` 就调一次 `panel.toggle()` 把面板掀开。
  本意是「首次默认展开」，实际后果是**读者手动收起后，下次轮询又给打开**——用户说的「点掉了又回来 / 点不掉」。
- **删** `ensureSessionTab()`（0.1.2 加的）：新会话右栏空就自动开一页「Agent 动态」。这是**默认展开右栏**，
  与「原本没展开的侧边栏不要默认展开」冲突；内核修好后也不再需要它补位。
- 会话面板的默认展开改由内核 `ui-session-panel` 的 `defaultExpanded` 配置决定（默认 `true`），插件只负责往里加
  「Agent 总览」小节，不再碰开合。
- 顺带清掉 `contract.ts` 里已无用的 `SessionPanelLike` / `SessionPanelVisibilityLike`。

## 0.1.2 — 2026-12-11

让「切到哪个会话，右栏都还有一块面板」。

- **根因**：右栏布局是**按会话持久化**的（`dsh.sidebar-right.v1.<sessionId>`），恢复时会关掉所有内容页签、
  根 pane 空了就整体收起（`restoredLayout`）；而内核「会话面板」挂在 Chat View 的侧栏槽上，不会跨会话跟随。
  于是切一次会话，用户以为一直跟着自己的框就不见了。
- **插件侧补救**：订阅已挂载会话身份，**新会话第一次出现且右栏一个页签都没有**时，自动打开「Agent 动态」
  页签——里面是同一份全局统计与全展开的 agent 树。只在会话身份变化时尝试一次，用户关掉后不再强行打开。
- 已知边界：这不等于把内核「会话面板」（环境文件树 + 子智能体 + 后台任务）本身跨会话常驻；
  要那样必须改内核 `restoredLayout` 的「恢复时关闭内容页签」策略，属下游分支改动，未做。

## 0.1.1 — 2026-12-11

把「谁在干活」搬进**会话面板本身**，不再只活在自己的页签里。全部走内核已公开的插槽，未改一行上游源码。

- 新增小节 `agent-overview`（`conversation.session.panel.section`，`order: 50`）：紧跟内置「环境」、
  排在变更请求(100)/子智能体(200)/后台任务(300)之前；内容是**本进程所有存活 agent 的树**
  （含根与孙辈，按父子排序、按深度缩进），**默认全展开**，不受内置列表「超五行折叠」限制。
- 小节顶部一行计数：`N 个在干活 · M 个空闲 · 共 X 个`，有多个主 agent 时另给 `K 个主 agent`。
- 新增小节标题尾部计数（`conversation.session.panel.section.actions`，`key: agent-overview`）：
  显示 `N 在跑` / `全部空闲`。
- 新增面板开关状态点（`conversation.session.panel.indicator`）：面板收起且有 agent 在跑时，
  在开关图标右上角亮一个点，不打开面板也知道还有几个在动。
- 会话面板**默认展开**：巡检时读 `sessionPanel` 的停靠偏好，只在「用户从没开过」时展开一次；
  用户手动关掉（`pinned=false` 已持久化）后不再强行打开。
- 三个插槽各自 `inject`（而非挂在一处）：内核按各自声明时机放开插槽，挂在一处会因顺序漏注册。
- 构建门禁补三项产物标记：`conversation.session.panel.section`、`conversation.session.panel.indicator`、`agent-overview`。

回退：`git revert` 本笔 + 把 profile 依赖改回 0.1.0 的 tgz 并重启（0.1.0 产物已按仓规删除，需从 git 重建）。

## 0.1.0 — 2026-12-10

首个版本：右侧栏「Agent 动态」看板。

- 新增 exact 路由 `GET /api/agent-status.state`：读 `ctx.agents.list()` + 各 agent 自己的会话投影
  （`subagentTiming` / `tokenUsage` / `inbox`）与注册表轮次位置，产出存活 agent 行。
- 新增工具 `show_agent_status`：推进「请打开面板」哨兵，并把同一份快照压成文本回给模型。
- 新增右侧栏页签 `agent-status`：1s 轮询，节点状态 / 耗时（运行中连续计数）/ 轮次与步骤 /
  token / 排队数；点行打开该 agent 的会话（`dsh-resource://subagentchat/session/...`）。
- 只列已驻留 agent；缺失字段不补 0；采集失败返回 503 + 原因，不以空名录冒充「无 agent 在跑」。
- 采集器带 500ms TTL（面板轮询与工具调用共用），哨兵值不进缓存、保持实时。
