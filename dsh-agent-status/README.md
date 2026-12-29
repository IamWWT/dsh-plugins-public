# dsh-agent-status 0.1.6

右侧栏「Agent 动态」页签：把**本进程存活**的 agent 摆成一张实时看板，并让 agent 自己能一键把它掀到用户眼前。

## 这个插件解决什么

dsh 的 agent 动态数据其实齐了：`ctx.agents` 有存活表与状态，会话投影里有耗时、token、排队消息，
`/api/*.state` 也能读。真正缺的是**两个入口**：

1. **模型拿不到**：子 agent 在跑多久、在第几轮、烧了多少 token，模型只能看到 `running/inactive` 两个词。
2. **用户看不到**：数据在接口里，没有一块界面把它铺开。

本插件补的就是这两个入口，读的是同一份采集，不新增第三套口径。

## 装了什么

| 面 | 内容 |
| --- | --- |
| 路由 | `GET /api/agent-status.state`（exact Fetch 路由，走宿主 `/api` admission） |
| 工具 | `show_agent_status`（只读；推进「请打开面板」哨兵，并把快照压成几行回给模型） |
| 页签 | 右侧栏 `agent-status`，标题「Agent 动态」 |
| 小节 | 会话面板 `agent-overview`（「Agent 总览」）紧跟「环境」，仅列当前主树的驻留 agent |
| 开关计数 | `sessionPanelActivities` 活动 `agent-overview.running`（「Agent 运行中」）：本会话主树里有 agent 在跑（或等用户答复）时，会话面板开关图标上显示其数量 |

## 会话面板的统计范围

主会话、子会话和孙辈共用当前主树的统计与完整驻留列表。切换到另一主会话或并排打开侧聊时，各面板按自己的插槽身份分别筛选。右侧栏「Agent 动态」、工具与状态接口仍提供全局视图。

宿主通过 `subagents.rootOf` 确认驻留 agent 的主树。查看未驻留的子会话时只读取 `useSessions` 已有摘要，沿 `origin=subagent` 父链定位。普通分叉、回退和侧聊各自独立。会话面板的显隐由宿主管理。开关上的运行中计数同样只反映当前主树：活动源按 `ctx.sessions.list` 与 `ctx.uiSession.sessionStatus` 判定每行是否在跑，本主树没有在跑的 agent 时活动为空，开关上什么都不画。

0.2.3-alpha.3 起宿主删掉了 `conversation.session.panel.indicator` 插槽，0.1.5 改用 `sessionPanelActivities` 活动源；宿主不支持该服务时计数缺席，插件其余部分照常加载。

## 面板看到什么

每行一个存活 agent：名字（树内路径）、状态点、累计耗时（跑着的会连续计数）、
第几轮 / 是否仍在某个 step 内、累计 token、排队消息条数。点任意一行打开该 agent 的会话。

顶部徽标是 `在跑/存活`；右上「刷新」立即重采一次。

## 边界（都是刻意为之）

- **只列已驻留的 agent**：冷会话不在这里。恢复一份冷日志要读整份并占大量内存，看板不该为
  「没在跑的东西」付这份账。所以看板为空 = 没有 agent 在跑，不是「活丢了」。
- **缺失字段就是缺失**：某个 agent 没有 token 记录就不显示 token，不补 0。补 0 会被读成
  「花了 0 token」，那是撒谎。
- **采集失败如实报错**：路由返回 503 与原因，面板显示一行红字；不返回空名录。
- **读不唤醒**：`observeSession` 只走 live 分支（agent 已驻留），不创建、不恢复、不打断任何会话。

## 安装

```bash
npm run check                 # 构建 + 类型 + 测试
npm pack                      # 产出 dsh-agent-status-0.1.6.tgz
cd ../deepseek-harness && DSH_HOME=~/.dsh pnpm dsh plugin --profile web add "$PWD/dsh-agent-status-0.1.6.tgz"
```

插件自带 `cordis.patch.yml`，安装后由 bundle 层 insert 一行；机器级覆盖写在
`$DSH_HOME/profiles/web/cordis.patch.yml`（按 id `dsh-agent-status` 定位）。

## 配置

无。轮询节奏（面板 1s / 空闲 3s）、采集 TTL（500ms）都是代码常量：
真实调参需求为零时，多一个旋钮就多一处文档漂移（与 agent-browser 同一原则）。

## 自检

- `[data-agent-scope="session-tree"]` 是本版会话小节的标记。开两条独立主会话，切到其中一条的孙辈后，核对小节标题计数与列表都不出现另一主树的成员。回滚时从对应 Git 版本重新生成旧包，由 CLI 切回原版本。
- `window.__dshAgentStatusTab`：页签注册状态、最近一次掀开时刻、最近错误；`.open()` 手动掀开。
- `window.__dshAgentStatusPanel`：最近快照、轮询错误、版本。
- `curl -s http://127.0.0.1:<port>/api/agent-status.state`：直接看采集结果。

## 环境支持

| 环境 | 验证范围 |
| --- | --- |
| Ubuntu 源码 Web | 构建、双端类型检查、主树归属单测 |
| Windows 桌面 | 同一安装包，尚未在桌面版实测 |
