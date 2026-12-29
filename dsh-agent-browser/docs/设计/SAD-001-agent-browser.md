# SAD-001 — dsh-agent-browser 设计

- 版本：0.1.0 ｜ 日期：2026-11-28 ｜ 对应需求：[BRD-001](../需求/BRD-001-agent-browser.md)
- 勘误索引：**[K-1]**（2026-12-09）0.2.1 entry 未激活失败的**初版因果判断撤回**——`defineTool` 恒等兜底与本次失败无因果关系；**[K-2]**（2026-12-09，chief 裁定）真因定案 = `src/host/tools.ts` **16 处 `...TAB_PARAM` 展开语法错误**，定性为 **0.2.x 回归**（非宿主变严）；兜底等价性结论已收紧为**未核实**（兜底路径生产从未运行）→ 见 §K。

## 1. 结构

```
Host（Node，lib/index.js，ESM）
  src/index.ts          apply：归一配置 → BrowserSession → 注册路由 + 工具 → 卸载时关浏览器
  src/host/config.ts    配置归一（不用 schemastery：profile 透传 raw，自己校验+给默认）
  src/host/chrome.ts    定位 Chrome + 启动 + 读 DevToolsActivePort + 兜底停进程
  src/host/cdp.ts       CDP 传输：WebSocket、命令超时、事件分发、关闭即在途全 reject
  src/host/page.ts      一个 page target 的门面：navigate/snapshot/click/fill/press/screenshot/hitTest
  src/host/page-scripts.ts  注入页内的辅助脚本（选择器生成、可见性、快照、滚动定位、命中测试）
  src/host/session.ts   浏览器会话单例：状态（busy/activeAt/rev）、动作、登录、关闭顺序
  src/host/routes.ts    3 条 exact Fetch 路由（state/screenshot/health）
  src/host/tools.ts     8 个 defineTool 定义 + 注册

Client（浏览器，lib/client.js，classic script + __ModuleLoader__）
  src/client/entry.ts   注册页签类型与 body 插槽；忙态上升沿自动展开；降级提示
  src/client/panel.tsx  面板：URL/标题/状态/最近动作/错误/截图（按 rev 换图）
  src/client/poll.ts    共享轮询器（引用计数、500ms、失败指数退避到 5s、后台页不轮询）
  src/client/styles.ts  样式（只用 --dsw-alias-* token）
  src/client/contract.ts 上游客户端服务的结构类型（不 import 上游类型包，避免版本漂移）
```

Host 与 Client 之间只有两条契约：**HTTP 路由**（状态/截图，`state` 带 `sessionId`）与**固定的 kind/id**（`agent-browser`）。

## 2. 关键决策

| 决策 | 选择 | 理由 / 被否方案 |
|---|---|---|
| 控制通道 | CDP over 全局 `WebSocket` | 需求禁用 Playwright/bsk；Node 26 原生 WebSocket 够用 |
| 端口发现 | `--remote-debugging-port=0` + 读 `DevToolsActivePort` | 不写死端口、不撞端口；比 `/json/version` HTTP 探测少一跳 |
| 会话模型 | 一个 browser ws + `Target.attachToTarget(flatten)` | 一个连接管所有命令，不用为每个 target 建 ws |
| 路由 | 3 条 `connection.fetch` **exact** 路由（`/api/agent-browser.*`） | 走宿主 `/api` admission（Host/Origin + 浏览器凭据）；**否**：`webServer` 前缀路由会绕过 admission，等于把本机浏览器画面匿名挂公网 |
| 客户端服务获取 | 只 `inject: ['slots']`，`sidebarRight`/`sidebarRightTabs` 用 `ctx.get()` 防御式取；**两者都没到**与「只有注册表没到」同样按一个退避预算等（20 次，`min(400+n*100,2000)`，合计 ≈28s），耗尽才降级 | 若写进 inject，宿主缺服务时整个插件不加载，「降级提示」就无处显示；上游 `ui-sidebar-right` 的 `index.ts:185-186` 是在**同一次 apply** 里 provide 两个服务，本插件常比它先 apply，当场放弃会误报「宿主不支持右栏」 |
| 自动展开触发 | 客户端轮询 `busy>0 || now-activeAt<8s` 的**上升沿** | 公开服务里没有「Agent 开始操作」的事件；轮询是唯一不改宿主的路子。忙期只抢一次焦点，失败 10s 冷却 |
| 画面 | `Page.captureScreenshot` 视口 PNG，按 `rev` 换 URL | 实现简单、和右栏视觉一致；**否**：`Page.startScreencast` 视频流（依赖持续推流、开销大） |
| 关闭顺序 | 先 `Browser.close`，等退出，再 SIGTERM/SIGKILL | 实测：直接 kill 会丢 cookie（localStorage 在、cookie 没了），登录态复用失效 |
| 点击/填写 | `Input.dispatchMouseEvent` / `Input.insertText`（先聚焦全选） | 真实输入事件；**否**：`element.click()`（不触发完整事件序列，框架常收不到） |
| 密码处理 | 快照 value 恒 `***`；fill 只回报长度；login 只回报「填过了」 | 需求 R3「不写日志、不回显」 |
| 弹窗会话归属 | Host 在 `execute(args, exec)` 记 `exec.agent.session.id`，随 `state.sessionId` 下发；Client 只在「停靠会话 == 操作会话」时自动展开 | 宿主右栏按会话隔离，否则 A 会话操作会弹进 B 会话右栏（**否**：只靠全局 busy 自动弹，会串会话）。取不到会话 id 时退回不绑会话，保可用 |

## 3. 时序

**Agent 操作 → 右栏自动展开**

```
Agent 调 browser_open
  → tools.ts: session.begin('打开 …')  → busy=1, activeAt=now
  → session.open → page.navigate → 自动截图 (rev+1)
  → 工具返回 → end() → busy=0, activeAt=now
Client 轮询 /api/agent-browser.state（500ms）
  → 读到 busy>0 或 now-activeAt<8s
  → capability() 判定 → sidebarRight.openTab('agent-browser')
  → 按 kind 找 tabId → focus(tabId)
  → 面板挂载，每 500ms 读同一路由；rev 变化才重新请求 /screenshot
```

**登录（可选，默认关闭）**

```
browser_login
  → shareCredentials? 否 → 直接报错并说明开关
  → 读 usernameEnv / passwordEnv（空则点名缺哪个）
  → 定位密码框（input[type=password]）→ 用户名框（语义/密码框前一个文本框）
  → 填 + 填 + 点提交（或回车）**一次**
  → 轮询页面直到 URL 变化或密码框消失（最多 navigationTimeoutMs）
  → 返回 {submitted, passwordFieldPresent, urlAfter, titleAfter}（无凭据内容）
```

## 4. 故障与降级

| 故障 | 表现 |
|---|---|
| 找不到 Chrome | 报错列出尝试过的路径 + 提示设 `DSH_BROWSER_CHROME`/`chromePath` |
| Chrome 启动即退 | 报错带退出码与 stderr 摘要（末 6 行） |
| CDP 连接断 | 在途命令立刻 reject（不永久挂起）；下次工具调用自动重连/重启 |
| 宿主无 `connection`/`tools` | `apply` 抛错并说明 inject 未生效（配置/版本问题） |
| 宿主无 `sidebarRight` / `sidebarRightTabs` | 先按单预算退避重试（20 次 ≈28s）；期间服务到位即补注册并清降级。预算耗尽才 console.warn + 右下角一次性横幅 + 自检面降级原因（文案区分缺 `sidebarRight` 与缺注册表）；工具与截图路由始终照常 |
| 自动展开时会话面板还没挂载 | 上游 `openTab()` → `require()` 抛 `no session surface is mounted`（`service.ts:886`）。按「未就绪」交给同一预算补做，不弹横幅；只有真异常才降级 |
| 截图路由无图 | 404 + 人话文案（提示先 `browser_open`） |
| 页面里找不到选择器 | 明确报「页面可能已变化，请重新 browser_snapshot」 |

## 5. 安全边界

- 只允许 `http/https/file/about/data/chrome` 协议；`javascript:` 一律拒绝。
- 路由经宿主 admission；面板轮询失败时给出状态码语义（401/403/404 分别不同文案）。
- 凭据只在内存中从环境变量读到 `Input.insertText`，不进日志/状态/返回值/截图外传。
- 不修改上游、不 patch 宿主函数、不写 `window` 以外的全局（自检面两个键，卸载时删除）。

---

# SAD-001 增量 — v0.2.0 设计口径（三批改造：15 项能力 + 4 项收尾）

- 增量版本：0.2.0 设计稿 ｜ 日期：2026-12-09 ｜ 角色：engineering-design
- 状态：**待 engineering-review 放行**（本文不自批放行）。上游输入：eng-coordinator 委派单（2026-12-09，18 项清单 + 10 个开放问题）。
- 与基线关系：本文件第 1–5 章是 v0.1.0 基线口径；本增量**只追加不删改**基线，冲突处逐条列在 §A.4，实现时以本增量为准。

## A. 现状复核（代码级事实，设计前逐条实测）

### A.1 与委派单一致的复核结果

| 事实 | 复核证据（文件:行） |
|---|---|
| `cdp.ts` 已有事件通道 `on(method, listener)`：按 method 分发、带 sessionId、监听者异常隔离；**全仓 0 处调用** | `src/host/cdp.ts:140-145`（on）、`154-191`（onMessage 分发）；`grep -rn "\.on(" src/` 仅命中 `chrome.ts:115,120`（子进程 stderr/exit），无 `connection.on` 调用 |
| `page.enable()` 在 attach 时打开 `Page.enable` + `Runtime.enable`，并注入 `PAGE_HELPERS`（新文档经 `Page.addScriptToEvaluateOnNewDocument` 自动注入） | `src/host/page.ts:113-125` |
| `PageTarget.evaluate()` 已是一等公民：`returnByValue/awaitPromise/userGesture`，异常抛人话错误 | `src/host/page.ts:155-171` |
| `Target.getTargets/createTarget/attachToTarget/detachFromTarget` 全在；`PageTarget` 已是「一个 target 一个对象」 | `session.ts:156-159`（getTargets/createTarget）、`page.ts:103`（attach）、`page.ts:138`（detach） |
| `navigate()` 轮询 `readyState==='complete'`（120ms/轮）+ 180ms 首帧宽限，超时不硬失败，返回 `{url,title,settled,elapsedMs}` | `page.ts:178-212` |
| `hitTest(selector)` 已存在 | `page.ts:266-268` |
| `screenshot()` 写死 `format:'png'`、`captureBeyondViewport:false`；`browser_screenshot` 工具零参数 | `page.ts:308-313`；`tools.ts:295-317`（`parameters: {}`） |
| 全仓**没有** `Page.javascriptDialogOpening` / `handleJavaScriptDialog` | `grep -rn "javascriptDialog\|handleJavaScriptDialog" src/` 为空 |
| 全仓没有 `Network.` / `DOM.` / `Page.reload` / `Page.getNavigationHistory` / `DOM.setFileInputFiles`；`Input.dispatchMouseEvent` 三连已在 | grep 仅命中 `page.ts:229-237`（点击三连） |
| 现有 8 个工具，常量在 `TOOL_NAMES` | `src/shared/constants.ts:41-50`；`tools.ts` 8 个 defineTool |
| `check` = `node build.mjs && node test/unit-core.test.mjs`；`test:live` = `node test/live-9500.test.mjs` | `package.json` scripts |
| 测试自带临时 profile（mkdtemp），不碰 `~/.dsh/agent-browser-profile` | `README.md`「开发与测试」末段；FTR §7 |

### A.2 与委派单不符 / 需修正的事实（3 条 + 2 条补充）

1. **「截图落盘违反仓规」前提不成立**：`dataDir` 默认 `<profileDir>/../agent-browser` 即 `~/.dsh/agent-browser`，**在仓库外**（README 配置节；`session.ts:263-287` 写 `cfg.dataDir`，只留最近 10 张）。截图当前不进仓库、不违反仓规；本次真正的缺口是「不分 tab、清理只按平铺总数」。设计结论（ADR-107：目录留在 dataDir、加 per-tab 子目录）**不变**，但**不得**把截图迁进仓库（含管理根 `ops/`）。
2. **「client 产物门禁在 test/client-bundle.test.mjs」不准确**：产物门禁（非 ESM 断言、`vm.Script`、`__ModuleLoader__`、依赖红线、版本门禁）全在 `build.mjs`（头注释 + 98-150 行）；`client-bundle.test.mjs` 是加载真实产物的**行为**测试。第 13 项的发版门禁以 `build.mjs` 为准。
3. **上游 `deepseek-harness` 工作树在任务开始前已非干净**：存在 1 个未跟踪 0 字节文件 `_tmp_3_b847ae07bc648dd7d5fc464764d04349`（mtime 2026-12-09 15:11，`git status --short` 可见）。**非本设计任务产生**（本任务对上游只读）；是否删除、何时删除交 eng-coordinator/用户定夺，本设计不删。
4. 补充：**`build.mjs` 目前没有工具名正则探针**。CMP §2.9 要求「探针断言所有注册工具名匹配 `^[a-zA-Z0-9_-]+$`」；本次工具数 8→18，该门禁列入开发清单（§J）。
5. 补充：**全仓工具参数没有 `type:'array'` 先例**（现有工具全部 string/number；宿主 `defineTool` 本地只有结构声明，required/array 是否被强校验未核实）。→ `browser_wait_for_text` 的文本入参用换行分隔字符串承载「数组」语义（§D.6、E.7）。

### A.3 Qoder 参考物确认（只借鉴手法，不复制代码）

两个路径均存在（2026-12-09 实测 `ls` 通过）：`/opt/Qoder-CN/resources/in-app-browser/skills/SKILL.md`、`/opt/Qoder-CN/resources/node-repl/node_modules/@qoder-space/in-app-browser/index.js`。借鉴的设计手法：

- `automation.snapshot()` 返回 `{snapshotId, text, partial, nodeCount}`，并规定「不得发明索引、不得复用其它 tab 或更早观察的引用」——**新鲜度判据用代码强制而非文档叮嘱** → 本增量 snapshotId 门禁（§D.8/ADR-101）同一手法。
- `tab.screenshot({format, quality, fullPage, uid})`：format ∈ png/jpeg/webp、quality 0–100、uid=元素级 → §D.5 参数口径。
- `waitFor(textArray, timeout?)` 默认 5000ms → §D.6 默认值。
- 「用页面求值做任务相关检查，**不做凭据提取或权限绕过**」「只上传用户任务授权的文件，用观测到的上传元素 + 显式本地路径」→ §D.3/D.11 安全边界的原文级依据。
- 「动作结果里检查返回的 dialog 并在继续前处理」→ §D.1。

### A.4 与基线口径的冲突处理

- 基线「会话模型：一个 browser ws + 一个 page target」由本增量**扩展**为多页 Map（§D.12）；browser 级连接与 `flatten` attach 模型不变。
- BRD-001 非目标「不做多标签/多窗口管理」由本增量**显式放弃**（委派单即需求来源）；
  BRD 侧**改为原地升版 BRD-001**（新增 R8–R13，并把「多标签」从非目标移出），
  **不新建 BRD-002**——裁定与理由见 §D.17.1。
- README「能力边界：不做多标签管理」随发版改写（§D.17 清单）。

## B. 总体架构决策（ADR 增量，每条 ≥2 候选）

### ADR-101 快照新鲜度门禁（snapshotId）

- **决策**：`browser_snapshot` 返回 `snapshotId`（`<tabKey>.<docEpoch>.<seq>`）与 `docEpoch`；`click/fill/hover/drag/upload` 带**可选** `snapshotId`：传了严格校验（必须是该 tab 最近一次快照且文档代未变），不传则执行「导航守卫」（该 tab 从未快照、或最近快照之后发生过导航 → 拒绝）。检测层在 `session.ts`。
- **候选与被否**：
  - A. `snapshotId` 必填：否——宿主对 `required` 的强校验未核实（本地只有 defineTool 结构声明，无先例），模型漏参会进入报错循环；且与「open→snapshot→click」既有提示词虽兼容，但所有无快照调用全灭，收益不抵风险。
  - B. 维持纯文档叮嘱（现状）：否——这正是本次要修的缺陷（陈旧选择器静默点错别的元素）。
  - C. 点击时比对 `location.href === snapshot.url`：否——SPA pushState/hash 变化造成误杀，且 URL 相同不代表 DOM 未变，判据更差。
- **影响面**：`tools.ts`（click/fill 加参）、`session.ts`（validateSnapshot + TabRecord 记账）、page-scripts 不改。**行为收紧**：「open 后不快照直接 click」「导航后不重新快照就 click」从放行变为拒绝——属有意收紧，写入 CHANGELOG 与 README 能力边界。

### ADR-102 多标签会话模型

- **决策**：`session.ts` 从单 `page` 改为 `pages: Map<tabKey, TabRecord>` + `activeTabKey`；`tabKey` 是 host 分配的短 id（`t1/t2/…`），内部映射 CDP `targetId`。全部工具加**可选** `tab` 参数，缺省 = active；不传 tab 的调用与 0.1.5 行为等价（向后兼容）。
- **候选与被否**：
  - A. 直接用 CDP `targetId` 当 tab 参数：否——长十六进制串对模型易错、不可读、错误信息难看。
  - B. 一个 tab 一个 BrowserSession 实例：否——Chrome 进程与 browser 级 ws 是共享的，拆实例会重复管进程/连接，改动面大且状态（缓冲、截图）归属更乱。

### ADR-103 `browser_tabs` 单工具 + action 枚举

- **决策**：一个 `browser_tabs` 工具，`action ∈ list|new|close|switch`；各 action 的专属参数（tab/url）可选，组合非法时抛人话错误。
- **候选与被否**：拆成 `browser_tab_list/new/close/switch` 四个工具：否——总工具数会变 21（18−1+4），prompt 开销与模型误选面都增大；单工具与 `browser_navigate_history` 的 action 风格一致，发现入口唯一。

### ADR-104 `/api/agent-browser.state` 形状：加法扩展

- **决策**：保留 v0.1 全部字段（语义 = **active tab 的镜像**），新增 `activeTab: string` 与 `tabs: TabSummary[]`。不设过渡期、不做版本协商。
- **候选与被否**：
  - A. 破坏性换形状 + client/host 版本协商：否——制造同版本升级耦合，升级窗口内旧面板直接坏，违背「注册即 effect + 防御式读取」的既有降级策略。
  - B. 新开 `/api/agent-browser.tabs` 路由：否——面板轮询翻倍（500ms 两条请求），且旧字段语义本来就能承载 active 信息。
- **兼容结论**：旧 client + 新 host = 照常工作（忽略新字段）；新 client + 旧 host = `Array.isArray(state.tabs)` 特征检测，缺失即退回单页签模式（自检面记 `tabsUnsupported`，不弹错）。

### ADR-105 环形缓冲：每 tab 独立、容量代码常量

- **决策**：console 缓冲 200 条/tab、network 缓冲 300 条/tab；FIFO 淘汰；分页**最新在前**；分页参数统一 `pageIdx`（0 基）/`pageSize`（默认 50，上限 100）；容量是代码常量，**不进配置**。
- **候选与被否**：
  - A. 全局共享单缓冲：否——跨 tab 混杂，与 tab 模型矛盾；跨 tab 聚合在工具层合并各 tab 缓冲即可，不需要共享存储。
  - B. 容量进配置：否——增加配置面而实际无调参需求（「配置只声明代码实际消费的键」虽满足，但多一个旋钮多一处文档）。

### ADR-106 弹窗 2s 自动 dismiss 兜底

- **决策**：`Page.javascriptDialogOpening` 到达即记录 + 写 console 缓冲（留痕）；`dialogAutoDismissMs`（默认 2000，0=关）内无人处理 → 自动 `Page.handleJavaScriptDialog({accept:false})` 并计数。**永不自动 accept、永不自动填 prompt 文本**。
- **协议纠偏（2026-12-09 回写）**：本稿初版此处误写为 `{action:'dismiss'}`——CDP `Page.handleJavaScriptDialog` 的协议参数是 **`accept: boolean`（必填）+ `promptText?: string`**，没有 `action` 枚举；写错参数名 CDP 直接报 `Invalid parameters`。依据开发角色的两条实测反证：confirm 走 `accept:true`（页面记到 `confirm=true`）、prompt 走 dismiss（返回 `null`、未代填文本），均按 `accept` 布尔生效。详见 §D.1 同名校注。
- **候选与被否**：
  - A. 无兜底纯手动：否——卡死缺陷保留：任何漏处理的 dialog 会让该页所有 CDP 命令阻塞到超时。
  - B. 自动 accept：否——等于 agent 替用户对 confirm 类操作签字（删除/提交语义），违背「变更类动作不确定时不重放、不代签」纪律。
- **代价（明示）**：agent 想 accept 但 2s 内没来得及 → dialog 被 dismiss、页面继续；事后能在 console 缓冲看到 dialog 记录，可重新触发动作。2s 窗口是「卡死风险」与「吞交互风险」的折中，可用配置调大或关闭。

### ADR-107 截图落盘目录

- **决策**：留在 `dataDir`（默认 `~/.dsh/agent-browser`，仓库外）；新增 per-tab 子目录 `shots/<tabKey>/`；每目录保留 ≤10 张；owned tab 关闭即删其目录；会话启动清扫 mtime >7 天的 shot 目录。
- **候选与被否**：
  - A. 迁到管理根 `ops/`：否——`ops/` 是仓库管理的调试资产目录，运行时截图会持续弄脏 `git status`，违反「仓库只留最新可用资产」与目录纪律。
  - B. 维持单目录平铺：否——多 tab 下互相混杂，无法按 tab 清理，旧图堆积。

### ADR-108 安全边界三分法（evaluate / network / upload）

- **决策**：
  - `browser_evaluate`：描述明写「只用于任务相关页面检查；不得用于提取凭据、cookie、storage、token」。宿主**不做语义强制**（无法判断表达式意图）——这是纪律边界不是技术边界，文档如实写。
  - `browser_network`：只回摘要字段（method/url/resourceType/status/mimeType/state）；**不返回响应体与响应 header**（不调 `Network.getResponseBody`/`takeResponseBodyAsStream`，事件里的 headers 直接丢弃）；URL 脱敏见 §D.10。
  - `browser_upload`：宿主做**机械检查**（元素必须是该 tab 最近快照观测到的 `input[type=file]`、绝对路径、存在、常规文件、≤50MB）；「与用户任务授权绑定」是**纪律级约束**写进描述——宿主无法验证用户是否授权过，不假装能。
- **候选与被否**：
  - A. 上传路径白名单配置（`uploadRoots`）：否——默认空 = 不限制，等于没做，还多一个配置面；机械检查 + 纪律描述已覆盖主要风险。
  - B. evaluate 加表达式黑名单（禁 `document.cookie` 等字面量）：否——字符串变形即可绕过，给假安全感；纪律写清楚比假强制诚实。

## C. 完整工具清单（v0.2.0 共 18 个）

### C.1 工具表（★ = 本次新增参数/工具）

| # | 工具名 | 参数（★=新增） | 返回（关键字段） | 主要错误语义 | 批次 |
|---|---|---|---|---|---|
| 1 | `browser_open` | url；★tab | url/title/settled/elapsedMs/screenshot | 协议拒绝（既有） | 基线 |
| 2 | `browser_snapshot` | limit；★tab | 既有字段 + ★snapshotId/docEpoch/tabKey | — | 基线 |
| 3 | `browser_click` | selector；★snapshotId ★tab | clicked/url/title/★snapshotVerified | SNAPSHOT_STALE / NO_SNAPSHOT_YET / TAB_NOT_FOUND | 基线 |
| 4 | `browser_fill` | selector, text；★snapshotId ★tab | target/filledLength/url/title | 同上 | 基线 |
| 5 | `browser_press` | key；★tab | key/code/url/title | 不支持按键（既有） | 基线 |
| 6 | `browser_screenshot` | ★fullPage ★selector ★format ★quality ★tab | path/bytes/rev/at/url/title/★format | SHOT_ELEMENT_OFFSCREEN / 参数非法 | 基线+扩展 |
| 7 | `browser_login` | url/各 selector；★tab | submitted/passwordFieldPresent/urlAfter… | 既有（shareCredentials 拒绝等） | 基线 |
| 8 | `browser_close` | （无） | running=false/profileDir | — | 基线（语义不变：关整台 Chrome） |
| 9 | ★`browser_tabs` | action(list/new/close/switch)；tab；url | activeTab/tabs[] 或单个 TabSummary | TAB_NOT_FOUND / TAB_NOT_OWNED / TAB_LIMIT_REACHED | 第 3 批 |
| 10 | ★`browser_dialog` | action(status/accept/dismiss，默认 status)；promptText；tab | pending/type/message/… 或 handled | DIALOG_NONE / DIALOG_AMBIGUOUS | 第 1 批 |
| 11 | ★`browser_console` | kind(console/exception/all)；level；pageIdx；pageSize | PageResult&lt;ConsoleEntry&gt; | 分页参数非法 | 第 1 批 |
| 12 | ★`browser_evaluate` | expression；timeoutMs | value(按值序列化)/valueType | 页面脚本异常（既有 evaluate 人话错误） | 第 1 批 |
| 13 | ★`browser_hover` | selector；★snapshotId；tab | target/url/title | 同 click | 第 1 批 |
| 14 | ★`browser_drag` | fromSelector, toSelector；★snapshotId；tab | from/to/url/title | 同 click | 第 1 批 |
| 15 | ★`browser_wait_for_text` | texts（换行分隔）；timeoutMs；tab | found/matchedText/waitedMs/url/title/textSample | 超时**不抛错**（found=false） | 第 1 批 |
| 16 | ★`browser_navigate_history` | action(back/forward/reload)；ignoreCache；tab | action/url/title/historyLength/currentIndex/settled | HISTORY_EDGE / CDP 错误透传 | 第 1 批 |
| 17 | ★`browser_network` | resourceType；state；pageIdx；pageSize | PageResult&lt;NetworkEntry&gt; | 分页参数非法 | 第 2 批 |
| 18 | ★`browser_upload` | selector, filePath；★snapshotId；tab | fileName/bytes/url/title | UPLOAD_REJECTED（细分原因） | 第 2 批 |

命名空间说明：全部 `browser_` 前缀 + 下划线，与事故 0003（点号命名）教训一致；展示名写在 description，不进 name。

### C.2 工具名正则校验（实测命令与输出见交付回传）

校验命令（对 18 个名字逐一过 `^[a-zA-Z0-9_-]+$`）：

```bash
for n in browser_open browser_snapshot browser_click browser_fill browser_press \
         browser_screenshot browser_login browser_close browser_tabs browser_dialog \
         browser_console browser_evaluate browser_hover browser_drag browser_wait_for_text \
         browser_navigate_history browser_network browser_upload; do
  node -e "const ok=/^[a-zA-Z0-9_-]+$/.test(process.argv[1]); console.log(process.argv[1], ok); if(!ok) process.exit(1)" "$n" || exit 1
done
```

### C.3 与 `mcp__playwright__*` 的关系（误选治理）

- 语义重叠面：click/fill/press/screenshot/navigate/evaluate/wait 等与 playwright MCP 工具几乎一一对应；本会话两类工具同时挂载时模型可能误选/混用。
- 治理手段（技术无法消除重叠，只能纪律约束）：
  1. 本插件 18 个工具的 description 首句统一标注「agent-browser 插件（CDP 直控，持久 profile）」，与 playwright 工具区分来源；
  2. 三条纪律第 1 条（§D.9）写入 README 与工具描述：browser_* 失败**不得**换 playwright 工具重试同一动作；
  3. 误选残余风险如实列入 §I（风险不隐藏）。

## D. 逐项设计（15 项能力 + 4 项收尾）

### D.0 需求映射表

| 委派单项# | 内容 | 本章落点 | 主要构件 |
|---|---|---|---|
| 1 | 弹窗处理 | D.1 / ADR-106 | page.ts、session.ts、tools.ts(`browser_dialog`) |
| 2 | 控制台报错读取 | D.2 / ADR-105 | buffer.ts、page.ts、tools.ts(`browser_console`) |
| 3 | 执行页面 JS | D.3 / ADR-108 | tools.ts(`browser_evaluate`) 包 page.evaluate |
| 4 | 悬停与拖拽 | D.4 | page.ts(hover/drag)、tools.ts |
| 5 | 全页/元素截图与 jpeg | D.5 | page.ts(screenshot opts)、tools.ts |
| 6 | 等文本出现 | D.6 | page.ts(waitForText)、tools.ts |
| 7 | 前进/后退/重载 | D.7 | page.ts(history)、tools.ts |
| 8 | 快照失效拦截 | D.8 / ADR-101 | session.ts(validateSnapshot)、contracts.ts |
| 9 | 三条明文纪律 | D.9 | README + 工具 description（非代码） |
| 10 | 网络请求列表 | D.10 / ADR-105/108 | page.ts(Network 域)、redact.ts、buffer.ts |
| 11 | 文件上传 | D.11 / ADR-108 | page.ts(DOM 域)、tools.ts |
| 12 | host 会话层多标签 | D.12 / ADR-102 | session.ts 重构 |
| 13 | 右栏路由与面板 | D.13 / ADR-104 | routes.ts、contracts.ts、client/panel.tsx |
| 14 | 截图分目录与清理 | D.14 / ADR-107 | session.ts |
| 15 | tab 生命周期 | D.15 | session.ts、config.ts(maxTabs) |
| 16 | 发版指纹建议 | D.16 | lib 产物的构建字符串 |
| 17 | 文档同步清单 | D.17 | （只列清单） |
| 18 | 旧判据纠偏清单 | D.18 | （只列清单） |

### D.1 弹窗处理（项 1，最高优先，修卡死缺陷）

- **构件**：`page.ts`（订阅 + 处理）、`session.ts`（跨 tab 汇总 + 自动 dismiss 定时）、`tools.ts`（`browser_dialog`）。
- **接口**：

```ts
// PageTarget 新增
interface DialogState {
  pending: boolean
  type: string            // 'alert' | 'confirm' | 'prompt' | 'beforeunload'
  message: string
  defaultPromptText?: string
  openedAt: number
  autoDismissCount: number  // 本 tab 被自动 dismiss 的次数
}
dialogState: DialogState
async handleDialog(action: 'accept' | 'dismiss', promptText?: string): Promise<void>
// ↑ 本插件内部 API 用 action 枚举；落到 CDP 时映射为
//   Page.handleJavaScriptDialog { accept: action === 'accept', promptText?: promptText }
```

- **流程**：`enable()` 里 `connection.on('Page.javascriptDialogOpening', …)`（按 sessionId 过滤；返回的退订函数存起来，`dispose()` 时退订）。事件到达 → 置 `dialogState.pending` → 写一条 console 缓冲（level=`dialog`）→ 起 `dialogAutoDismissMs` 定时（默认 2000ms，配置 0=关）。超时未处理 → `Page.handleJavaScriptDialog {accept:false}` → `autoDismissCount+1`、再写缓冲「已自动 dismiss」。显式 `browser_dialog accept/dismiss` → 同一 CDP 方法 `{accept:true, promptText?}`（仅 prompt 且 accept 才带 `promptText`；dismiss 即 `{accept:false}`）→ 清 pending、清定时。
- **协议纠偏（2026-12-09 回写）**：本稿初版此处误写为 `{action:'dismiss'}`。事实性纠正：CDP `Page.handleJavaScriptDialog` 的协议参数是 **`accept: boolean`（必填）+ `promptText?: string`**，不存在 `action` 枚举，写错参数名 CDP 报 `Invalid parameters`。依据开发角色实现后的两条实测反证：① confirm 场景走 `accept:true`，页面记到 `confirm=true`；② prompt 场景走 dismiss，返回 `null`、未代填文本——两条都只在 `accept` 布尔语义下成立。内部 `handleDialog(action)` 枚举只是工具层 API，与 CDP 线格式分离（见上方接口块映射注释）。
- **失败路径**：无 pending dialog → 抛 `(code=DIALOG_NONE)`；处理时 dialog 已消失（页面自行处理/导航）→ CDP 错误透传 + 清状态；多 tab 同时 pending 且未传 tab → `(code=DIALOG_AMBIGUOUS)` + 列出各 tab 的 dialog 摘要。
- **边界**：`beforeunload` 类与浏览器原生 UI（打印、下载确认）不在 CDP 处理范围，不支持；dialog pending 期间该页渲染线程阻塞是浏览器行为，自动 dismiss 兜底只负责**缩小**阻塞窗口；accept 带 promptText 永不自动执行。

### D.2 控制台报错读取（项 2）

- **构件**：新 `src/host/buffer.ts`（`RingBuffer<T>` 纯模块，可被 unit-core 直接 import）、`page.ts`（订阅）、`tools.ts`（`browser_console`）。
- **接口**：

```ts
// buffer.ts（纯模块）
export class RingBuffer<T> {
  constructor(limit: number)
  get length(): number
  push(item: T): void                    // 满则淘汰最旧
  page(pageIdx: number, pageSize: number): { total: number; pageIdx: number; pageSize: number; hasMore: boolean; items: T[] }
  clear(): void
}
// 分页语义：pageIdx=0 是**最新**一条，倒序返回；pageIdx 越界 → 空 items + hasMore=false（不抛错）
```

```ts
// contracts.ts 新增
interface ConsoleEntry {
  seq: number; at: number; tabKey: string
  kind: 'console' | 'exception'
  level: string        // log/warn/error/info/debug/trace；exception 固定 'exception'
  text: string         // 参数序列化拼接，截断 500 字符
  url?: string; line?: number; column?: number
}
```

- **采集**：`Runtime.enable` 已存在（事件本来就在流），只需订阅 `Runtime.consoleAPICalled` 与 `Runtime.exceptionThrown`（带 sessionId 过滤）。参数序列化：`args[].value ?? args[].description ?? '<'+subtype+'>'` 拼接；异常取 `exceptionDetails.exception.description ?? text` + url/line/column。
- **缓冲接线**（与 §D.12 的归属对齐）：缓冲实例归 `TabRecord`（session 创建并持有）；`PageTarget.attach` 增加可选的事件接收参数（consoleBuf/networkBuf/netPending），订阅到事件后**直接写入**对应缓冲——page.ts 不反向依赖 session，避免环引用。
- **失败路径**：无事件 → `total=0` 空列表（不是错误）。
- **边界**：跨域 iframe 的 console 输出可能只有 description；缓冲仅内存，DSH 重启即丢；容量 200/tab（ADR-105）。

### D.3 执行页面 JS（项 3）

- `browser_evaluate(expression, timeoutMs?)` 包现有 `PageTarget.evaluate`（returnByValue/awaitPromise/userGesture 已齐）。
- **安全边界（description 必写原文）**：「只用于任务相关的页面检查（读 DOM 状态、调用页面内函数）；**不得用于提取凭据、cookie、localStorage/sessionStorage、token**。宿主不做语义拦截，此约束是纪律。」
- **失败路径**：页面脚本异常 → 既有 evaluate 人话错误；返回值含循环引用等不可序列化 → Runtime 错误透传 + hint。
- **边界**：expression 在页面主世界执行，拥有页面全部权限；`timeoutMs` 上限钳到 `navigationTimeoutMs`。

### D.4 悬停与拖拽（项 4）

- `hover(selector)`：`centerOf` → 单发 `Input.dispatchMouseEvent {type:'mouseMoved', button:'none', buttons:0}`。返回元素描述 + url/title。
- `drag(fromSelector, toSelector)`：`centerOf(from)` → mouseMoved → mousePressed → **3 个中间 mouseMoved**（路径 1/3、2/3、终点，各带小 sleep ≥20ms 让 JS 收到移动序列）→ mouseReleased。
- **失败路径**：选择器找不到 → 既有「页面可能已变化，请重新 browser_snapshot」错误；两者都过 validateSnapshot（§D.8）。
- **边界（如实写进能力边界）**：合成鼠标事件**不保证**触发原生 HTML5 拖放（`draggable` + dragstart/drop 走 DataTransfer，不是鼠标事件序列）；只支持监听 mousedown/mousemove/mouseup 的实现（jQuery UI sortable 等）。原生 DnD 需 `Input.dispatchDragEvent`，列后续批次候选（未核实其在本 Chrome 版本的行为，本次不做）。

### D.5 全页/元素截图与 jpeg（项 5）

- `browser_screenshot` 参数扩展：`fullPage?: boolean`、`selector?: string`、`format?: 'png'|'jpeg'|'webp'`（默认 png）、`quality?: number`（0–100，仅 jpeg/webp 生效）、`tab?`。
- `PageTarget.screenshot(opts?)` 接口：

```ts
interface ScreenshotOptions {
  fullPage?: boolean
  selector?: string
  format?: 'png' | 'jpeg' | 'webp'
  quality?: number
}
async screenshot(opts?: ScreenshotOptions): Promise<Buffer>
```

  - 无参调用 = 视口 png（与 0.1.5 完全一致，向后兼容）。
  - `fullPage` → `captureBeyondViewport: true`。
  - `selector` → 先 `scrollIntoView({block:'center'})`（evaluate），再取 `getBoundingClientRect()` → `clip {x, y, width, height, scale: 1}`；滚动后元素仍不在视口 → `(code=SHOT_ELEMENT_OFFSCREEN)`。selector 与 fullPage 同传 → 报错（语义冲突）。
- **失败路径**：CDP 返回空图像 → 既有 CdpError；format 非法 → 参数错误（枚举校验）。
- **面板兼容**：动作后的自动截图**恒为视口 png**（右栏视觉与 0.1.5 一致）；format 扩展只对显式工具调用生效，screenshot 路由按落盘格式回 content-type（`<img>` 对三种格式都渲染）。

### D.6 等文本出现（项 6）

- `browser_wait_for_text(texts, timeoutMs?, tab?)`。
- `texts`：**字符串，多个文本用 `\n` 分隔，等任意一个出现**（单文本就是单行；不用数组——全仓工具 schema 无 array 先例，见 A.2.5）。
- **算法**（复用 navigate() 轮询范式）：每 150ms evaluate `document.body?.innerText`（读取截断到 20000 字符防大页卡顿）做 `includes` 匹配；`timeoutMs` 默认 5000、上限 `navigationTimeoutMs`。
- **超时不硬失败**：返回 `{ok:true, found:false, waitedMs, url, title, textSample}`（textSample = 当前文本末 500 字符）+ hint「用 browser_snapshot / browser_screenshot 观察现状」；成功返回 `{ok:true, found:true, matchedText, waitedMs, url, title}`。
- **失败路径**：轮询中执行上下文销毁（导航中）→ 吞错继续轮（与 navigate 同款 catch）。
- **边界**：只查 `body.innerText`——canvas 内文字、iframe 内文字、`display:none` 元素文本都查不到（写入能力边界）。

### D.7 前进/后退/重载（项 7）

- `browser_navigate_history(action, ignoreCache?, tab?)`，action ∈ `back|forward|reload`。
- back/forward：`Page.getNavigationHistory` → `{entries, currentIndex}`；越界 → `(code=HISTORY_EDGE)`（「已是最早/最新一页」）；否则 `Page.navigateToHistoryEntry {entryId}` 后复用 settle 轮询（把 navigate() 的轮询段抽成 `PageTarget.waitForSettled(timeoutMs)`，navigate 与新方法共用）。
- reload：`Page.reload {ignoreCache?: boolean}` + `waitForSettled()`。
- 返回 `{ok, action, url, title, historyLength, currentIndex, settled, elapsedMs}`。
- **失败路径**：跨源导航后历史条目可能不可用 → CDP 错误透传；**不在本地缓存历史**（bfcache 恢复会让本地计数漂移，一律以 CDP 返回为准）。

### D.8 快照失效拦截（项 8，本次最值钱）

- **数据**：
  - `SnapshotResult` 新增 `tabKey: string`、`docEpoch: number`、`snapshotId: string`（格式 `<tabKey>.<docEpoch>.<seq>`，seq = 该 tab 快照序号，单调增）。
  - `TabRecord` 新增 `snapshotSeq: number`、`docEpoch: number`、`lastSnapshot?: { snapshotId, docEpoch, seq }`（§D.12）。
  - `docEpoch` 递增时机：① 显式 `navigate`/`reload`/`navigateToHistoryEntry` 发令时；② `Page.frameNavigated` 事件且为主帧（`frame.parentId === undefined`）。两处都加会双跳——无害，判据是**相等比较**不是计数。
- **校验算法**（`session.validateSnapshot(tab, snapshotId?)`，在 click/fill/hover/drag/upload 的 execute 入口调用）：

```
若 snapshotId !== undefined：
  snapshotId !== tab.lastSnapshot?.snapshotId  → 拒绝 SNAPSHOT_STALE（不是最近一次快照）
  snapshotId 解析出的 docEpoch !== tab.docEpoch → 拒绝 SNAPSHOT_STALE（页面已导航）
否则（不传）：
  tab.lastSnapshot === undefined               → 拒绝 NO_SNAPSHOT_YET（请先 browser_snapshot）
  tab.lastSnapshot.docEpoch !== tab.docEpoch   → 拒绝 SNAPSHOT_STALE（上次快照后页面已导航）
通过 → 正常执行，工具返回带 snapshotVerified: true
```

- **拒绝时不执行点击**；错误文案固定：「快照已失效：<原因>。请重新 browser_snapshot 获取新选择器。此错误不可重试，禁止用原参数重试。」（`code=SNAPSHOT_STALE` / `NO_SNAPSHOT_YET`）。
- **检测层：session.ts**。tools.ts 只透传参数；page.ts 对快照记账无状态（保持「一个 target 一个对象、只管协议」的既有分层）。
- **与 Qoder AX.refs 的对照**：同一「代码强制新鲜度」手法；差异是本插件用 CSS 选择器（page-scripts 已生成唯一选择器）而非 AX 数字索引。
- **失败路径**：snapshotId 格式解析失败 → 按 SNAPSHOT_STALE 处理（不单独区分格式错，少一个错误码）。
- **边界（如实写）**：同文档 SPA 变更（pushState/replaceState）不增 docEpoch，旧选择器可能仍陈旧——低代价不可判，列入能力边界；`browser_login` 内部流程不走工具层校验，不受影响。

### D.9 三条明文纪律（项 9，非代码项）

写入位置：① README「能力边界」新增「三条纪律」小节；② 每个变更类工具（click/fill/press/upload/evaluate/network）description 带一句纪律摘要；③ CHANGELOG 0.2.0。

**文案口径（文档直接采用）**：

1. **失败不得偷换工具或表面绕过**：本会话同时挂载 `browser_*` 与 `mcp__playwright__*` 时，`browser_*` 失败后**不得**改用 playwright 工具重试同一动作（等同换汤不换药）；必须报告失败原因并等指示。标记不可重试的错误（SNAPSHOT_STALE / NO_SNAPSHOT_YET / HISTORY_EDGE / DIALOG_NONE / UPLOAD_REJECTED / TAB_NOT_OWNED）不得以任何方式绕过。
2. **验证码、登录、密钥交还给人**：遇验证码/扫码/密钥/密码页，交还用户人工完成；不得在对话里索要凭据、不得经变量/工具参数/环境变量传递凭据、不得截图回传凭据内容。`browser_login` 是唯一凭据通道且默认关闭（shareCredentials=false）。
3. **不确定先观察，不重放变更**：结果不确定时先 `browser_snapshot`/`browser_screenshot`/`browser_console` 观察再决定；**不重放变更类动作**（click/fill/press/upload 超时或不确定时不得盲目重试）；不确定点击是否生效时先读页面状态。

### D.10 网络请求列表（项 10）

- **构件**：`page.ts`（`Network.enable` + 订阅三事件 + requestId 关联表）、`buffer.ts`、`redact.ts`（纯函数）、`tools.ts`（`browser_network`）。
- **采集**：`enable()` 里新增 `Network.enable`（每 tab session 级）+ 订阅 `Network.requestWillBeSent` / `responseReceived` / `loadingFailed`（sessionId 过滤，dispose 退订）。requestWillBeSent 建 pending 条目；responseReceived 回填 status/mimeType → done；loadingFailed → failed + errorText；导航后未决条目保持 pending 直到被淘汰（不伪造 failed）。
- **数据结构**：

```ts
interface NetworkEntry {
  seq: number; at: number; tabKey: string; requestId: string
  method: string          // GET/POST/…
  url: string             // 已脱敏（见下）
  resourceType: string    // Document/Script/XHR/Fetch/Image/…
  status?: number
  mimeType?: string
  state: 'pending' | 'done' | 'failed'
  errorText?: string
}
```

- **不返回 body 与 header**：不调 `Network.getResponseBody` / `Network.takeResponseBodyAsStream`；事件中的 headers 字段直接丢弃（代码注释写明原因）。
- **URL 脱敏**（`redact.ts` 纯函数 `redactUrl(raw): string`）：① userinfo（`user:***@host` → `***@host`）；② query 键名匹配 `/(token|secret|pass(word|wd)?|key|sig(nature)?|auth|credential|session|sid|otp|code)$/i` 的值替换为 `***`；③ fragment 中含 `=` 的段按 query 同规则处理。
- **工具**：`browser_network(resourceType?, state?, pageIdx?, pageSize?)`——先过滤后分页，返回 PageResult。
- **失败路径**：无请求 → total=0 空列表；Network 域 enable 失败（极端）→ 工具报错并在面板 lastError 留痕。
- **边界**：WebSocket 帧、SSE 流内容不可见；Service Worker 发起的请求可能关联不全；**脱敏键表覆盖有限，表外新键名原样通过**（残余风险，§I）。

### D.11 文件上传（项 11）

- `browser_upload(selector, filePath, snapshotId?, tab?)`。
- **宿主机械检查**（任一不过 → `(code=UPLOAD_REJECTED)` + 具体原因）：
  1. validateSnapshot 通过（§D.8）；
  2. evaluate 复查该选择器此刻是 `input[type=file]`（不信快照旧记录）；
  3. `filePath` 为绝对路径、存在、是常规文件（`stat`）；
  4. 大小 ≤ 50MB（常量 `UPLOAD_MAX_BYTES`，不进配置）。
- **执行**：`page.enable()` 新增 `DOM.enable`；`DOM.getDocument {depth:0, pierce:true}` → `DOM.querySelector {nodeId, selector}` 取 nodeId → `DOM.setFileInputFiles {files:[filePath], nodeId}`。
- **失败路径**：元素非 file input → UPLOAD_REJECTED（「该元素不是文件输入框」）；路径不存在/非常规文件 → UPLOAD_REJECTED（点名路径）；Chrome 读文件失败（权限）→ CDP 错误透传。
- **安全边界**：「与用户任务授权绑定」是纪律级约束，宿主无法验证授权本身；description 原文：「只上传用户在任务中明确指定的文件；不得上传用户未提及的文件，不得枚举或试探目录内容。」
- **边界**：本次只支持单文件；多文件（`files` 数组）与 `accept` 属性过滤不做。

### D.12 host 会话层多标签（项 12）

- **session.ts 重构后的核心结构**：

```ts
interface TabRecord {
  tabKey: string            // t1/t2/… 按创建顺序分配，关闭后号码可回收复用
  targetId: string
  page: PageTarget
  owned: boolean            // 本插件创建（只有 owned 可被 browser_tabs close 关）
  lastActiveAt: number
  snapshotSeq: number
  docEpoch: number
  lastSnapshot?: { snapshotId: string; docEpoch: number; seq: number }
  rev: number
  shot?: { buffer: Buffer; at: number; rev: number }
  consoleBuf: RingBuffer<ConsoleEntry>   // 容量 200
  networkBuf: RingBuffer<NetworkEntry>   // 容量 300
  netPending: Map<string, NetworkEntry>  // requestId → 未决条目
}
// BrowserSession 字段变化：
//   删：page?: PageTarget、shot?、rev（迁到 TabRecord）
//   增：pages: Map<string, TabRecord>、activeTabKey: string（''=无）
```

- **方法签名**：

```ts
async resolveTab(tab?: string): Promise<TabRecord>   // 缺省=active；不存在→TAB_NOT_FOUND（列出可用 tabKey）
async tabList(): Promise<TabSummary[]>
async tabNew(url?: string): Promise<TabSummary>      // createTarget→attach→owned=true→激活；超限处置见 D.15
async tabSwitch(tabKey: string): Promise<TabSummary>
async tabClose(tabKey: string): Promise<void>        // owned=false→TAB_NOT_OWNED
// 既有业务方法（open/snapshot/click/fill/press/screenshot/login/waitForText/…）一律加可选 tab 参数
```

- **owned 判定**：Chrome 启动后 `Target.getTargets` 找到的初始 page target 标 **owned=true**（插件自己拉起的进程，此刻不存在用户页面）；此后 `Target.targetCreated` 事件里非本插件 `createTarget` 发起的（`window.open`/`target=_blank`）→ owned=false。
- **activeTabKey 变更时机**（回答开放问题 2）：`tabSwitch` 成功、`tabNew` 成功（新页即 active）、`browser_open` 无 tab 且当前无 active（自动建页并激活）；**不变**于：带 tab 参数的业务调用（只操作，不切 active——避免读操作抢焦点）。
- **close 当前页后 active 落点**：activeTabKey 落到剩余 tab 中 `lastActiveAt` 最大者；无剩余 → `''`（下次 open 无 tab 时新建）。
- **向后兼容**：8 个既有工具参数只增不改；不传 tab 的调用 = 0.1.5 行为（active tab）。`browser_close` 语义不变（关整台 Chrome，全部 tab 一起走）。
- **资源预算**：每 tab 缓冲上限 ≈ 200×0.6KB + 300×0.5KB ≈ 270KB，8 tab ≈ 2.2MB；每 tab 只保留最近 1 张截图内存副本（≤~2MB）；总增量 < 20MB，可接受。

### D.13 右栏路由与面板（项 13）

- **state 路由（加法，ADR-104）**：

```ts
// contracts.ts
interface TabSummary {
  tabKey: string; targetId: string
  url: string; title: string
  active: boolean; owned: boolean
  rev: number; shotAt: number
}
// PanelStateV2 = 0.1 全部字段（语义=active tab 镜像）+：
interface PanelStateV2 extends PanelState {
  activeTab: string
  tabs: TabSummary[]
}
```

- **screenshot 路由**：`GET /api/agent-browser.screenshot?tab=<tabKey>` 可选；无 tab = active tab 最近截图；tab 未知 → 404 JSON 人话；content-type 按落盘格式（png/jpeg/webp）；`x-agent-browser-rev` 保留。
- **面板（client/panel.tsx）**：顶部加横向页签条（数据源 `state.tabs`）；点击页签只切**本地预览**（改拉 `screenshot?tab=` 与该 tab 的 url/title），**不改 host 的 activeTab**——切 agent 活动页是 `browser_tabs switch` 的职责；路由保持只读，不新增写面。`tabs.length ≤ 1` 或 `state.tabs` 缺失 → 页签条隐藏（单页签视觉与 0.1.5 完全一致）。
- **版本兼容**：旧 client + 新 host 照常（读旧字段）；新 client + 旧 host 特征检测降级单页签（自检面 `window.__dshAgentBrowserTab.tabsUnsupported = true`，不弹横幅）。
- **client 产物铁律（发版门禁，不是建议）**：client 任何改动必须过 `build.mjs` 门禁（非 ESM、`vm.Script`、`__ModuleLoader__` + 插件 id + 插槽名断言、`charset:'utf8'`）+ `pnpm check` 全绿才可打包；主站侧按 CMP §2.6 用 combo 批次法复验。

### D.14 截图分目录与清理（项 14）

- 目录：`<dataDir>/shots/<tabKey>/`，文件名 `shot-<ISO8601>.<ext>`（ext 随 format：png/jpg/webp）。
- 每 tab 目录保留 ≤10 张（沿用 `MAX_SHOT_FILES` 语义），每次写入后 prune 本目录。
- **清理时机**：① 每次写入 prune；② owned tab 关闭（`browser_tabs close` / target 消失）→ 删整个 `shots/<tabKey>/`；③ 会话启动时清扫 `shots/*` 中 mtime >7 天的子目录（兜 foreign tab 与异常退出残留）；④ `browser_close` 不删截图目录（保留给下次 open，启动清扫兜底）。
- **位置纪律**：dataDir 保持仓库外（默认 `~/.dsh/agent-browser`）；**不进仓库、不进 ops/**（ADR-107）。0.1.5 的平铺 `shot-*.png` 兼容：prune 逻辑同时扫顶层旧文件（一个版本周期后可删兼容代码，写入 CHANGELOG 备注）。

### D.15 tab 生命周期（项 15）

- **上限**：配置新增 `maxTabs`，默认 **8**（归一时钳制 1–16，超界取边界值并在 health/日志提示）。
- **超限处置**：`tabNew` / 新建页语义的调用超限时 → 先自动关闭 `lastActiveAt` 最旧且**非 active** 的 owned tab；无可关对象（全是 active 或全是 foreign）→ 拒绝 `(code=TAB_LIMIT_REACHED)`，错误里列出全部 tab 与归属，提示先 `browser_tabs close` 或 `browser_close`。
- **绝不自动关 foreign tab**（用户/window.open 页面）：foreign 数量多时 new 同样报 TAB_LIMIT_REACHED，文案说明「N 个页面由页面行为打开，不会自动关闭」。
- **泄漏兜底**：订阅 `Target.targetClosed` → 从 pages 移除 + 删其截图目录 + 若是 active 按 D.12 回落；被动刷新定时器（`startPassiveRefresh`，1.5s）从「只刷 active 页」扩为「刷全部已挂载 tab 的 location」（每 tab 一次轻量 evaluate）。
- **tabKey 回收**：close 后号码进空闲队列优先复用（保持 id 短）；复用时新建 TabRecord 全新对象，无残留缓冲/目录问题。

### D.16 发版与构建字符串指纹（项 16，本设计只给建议）

- **主指纹**：`javascriptDialogOpening` —— 0.2.0 的 lib/index.js 必然 ≥1 处（事件订阅代码）；**已实测 0.1.5 现行 lib 为 0 处**（`grep -c` 验证，见交付回传）。
  核对命令：`grep -c 'javascriptDialogOpening' <profile>/node_modules/dsh-agent-browser/lib/index.js`（0.2.0 应 ≥1，0.1.5 应 =0）。
- **副指纹**：`browser_wait_for_text` —— 新工具名，0.1.5 lib 实测 0 处；`grep -c 'browser_wait_for_text' lib/index.js` 0.2.0 应 ≥1。
- 版本五处同步 + 第六处运行时核对按 CMP §2.4 / AGENTS.md 执行（package.json / src VERSION / tgz 名 / README+CHANGELOG / profile 依赖行 + readlink 实体）；tgz 只留 1 份、删旧与改 profile 引用同一步。**发版/安装/重启由后续角色执行，不在本设计权限内。**

### D.17 文档同步清单（项 17，只列条目，实际改写由后续角色做）

- **README.md**：
  - 「它做什么」表：工具面 8 → 18（按三批分组列出）；路由行补 `state.tabs[]` 与 `screenshot?tab=`；右栏行补页签条。
  - 「能力边界」：删「不做多标签管理」；新增边界——无网络响应体/header、弹窗只自动 dismiss 不自动 accept、HTML5 原生拖放不保证、同文档 SPA 变更可能令选择器陈旧、上传仅单文件、URL 脱敏键表覆盖有限、wait_for_text 只查 body 可见文本。
  - 新增「三条纪律」小节（D.9 原文）。
  - 「配置」：新增 `maxTabs`（默认 8）、`dialogAutoDismissMs`（默认 2000，0=关）；注明 console/network 缓冲容量为代码常量不可配。
  - 「开发与测试」：补新测试命令与 §H 落点表引用。
  - 「3082 安装与验证」：核对指纹换成 D.16 的两个字符串。
- **CHANGELOG.md**：0.2.0 条目——新增 10 工具；**行为收紧声明**（无快照/导航后未重快照的 click/fill 从放行变拒绝）；多标签与 state 加法扩展；截图分目录；指纹说明。
- **docs/需求/**：~~新增 `BRD-002-agent-browser-0.2.0.md`~~ → **改为原地升版 `BRD-001`**（见下方 D.17.1 裁定）。
- **docs/测试/**：~~新增 FTR-0.2.0 验收记录~~ → **改为原地升版 `FTR-20261128`**（同下）。

### D.17.1 裁定：不新建 BRD-002 / FTR-0.2.0，改为原地升版

**原计划**：新建 `BRD-002-agent-browser-0.2.0.md` 与 `FTR-0.2.0` 两份文档。
**实际执行**：**没有新建**，改为把 `BRD-001` 与 `FTR-20261128` **原地升版**到 0.2.0。

**理由（两条，都可核）**：

1. **仓规本身要求原地覆盖更新**：管理根 `AGENTS.md` 写着
   「docs 文档在每次 push 后都对相应内容做**原地覆盖更新**，再次强调是覆盖更新」。
   新建 `BRD-002` 等于让 `BRD-001` 与 `BRD-002` **同时存在两份需求台账 = 双权威真源**，
   与仓规直接冲突。
2. **必然分叉**：`BRD-001` / `FTR-20261128` **已原地升版且内容完整**
   （BRD-001 已含 R8–R11 与「多标签从非目标移出」；FTR 已含 0.2.0 验收判据逐条对照）。
   此刻再新建，会立刻产生**两处描述同一需求**的文档，将来谁改哪份说不清。

**落地情况**：`BRD-001` 顶部版本行已升为 **0.2.0**，并新增 R8/R9/R10/R11 四条需求、
把「多标签管理」从「非目标」**移出**到已交付；`FTR-20261128` 已升为 **0.2.0**
并新增「第 0 节 chief 验收判据逐条对照」「6.1 安装运行时核对」「6.2 上游清洁复验」「6.3 回滚演练」。
**本插件不存在 `BRD-002`，也不存在 `FTR-0.2.0`；任何文档指向它们都是断链。**

### D.18 旧判据纠偏清单（项 18，只列条目）

写进 README「开发与测试」附注 + FTR-0.2.0 的判据说明节：

- **旧判据问题**：仅凭源码 `grep` 判断「某能力是否被消费/有人用」——**grep 不到 ≠ 没人用**：消费者可能在宿主/UI overlay、运行时注入路径、或别的仓的插槽注册里，字符串不存在于本仓源码不等于能力未被消费。
- **新判据（两条，判「是否被使用」时必须同时用）**：
  1. 查宿主/UI 代码里该能力是否真的被消费（overlay/插槽注册/实际调用点，不是字符串存在性）；
  2. **实测会话工具清单**：用自检面 `window.__dshAgentBrowserTab` + 宿主当次会话的工具注册面，列出实际可用工具，与声明能力面对账。
- 本插件后续所有「这功能有没有人用」类判断都按新判据写进 FTR，并注明用了哪条。

## E. 开放问题定案（10 条，结论先行）

| # | 问题 | 结论 | 备选与代价 |
|---|---|---|---|
| 1 | snapshotId 兼容口径 | **可选**。传了严格校验（必须=该 tab 最近快照且 docEpoch 未变）；不传走导航守卫（从未快照/最近快照后已导航 → 拒绝）。失效判据 = **docEpoch + 最近快照序号**（不用 URL）。检测层 = **session.ts** | 必填：宿主 required 强校验未核实 + 模型漏参报错循环；纯叮嘱：缺陷保留；URL 比对：SPA 误杀 |
| 2 | tab 缺省语义 | `activeTabKey` 在 switch 成功 / new 成功 / 无 active 时 open 自动建页 时变更；业务调用带 tab **不**切 active。`browser_tabs` = **单工具 + action 枚举**（list/new/close/switch）。close 当前页 → active 落剩余 MRU，无剩余置 `''` | 4 个独立 tab 工具：+3 工具、误选面增大；open 带 tab 即切 active：读操作抢焦点 |
| 3 | state 形状 | **加法扩展**：旧字段全保留（=active 镜像）+ 新增 `activeTab`/`tabs[]`。无过渡期。旧 client+新 host 照常；新 client+旧 host 特征检测降级单页签 | 破坏性换形状：同版本耦合、升级窗口坏面板；新开 /tabs 路由：轮询翻倍 |
| 4 | 环形缓冲 | console **200**/tab、network **300**/tab；**每 tab 一份**（不共享）；FIFO 淘汰；分页**最新在前**；参数统一 `pageIdx`(0 基)/`pageSize`(默认 50 上限 100)；容量为代码常量不进配置 | 全局共享：跨 tab 混杂；容量可配：无调参需求、多配置面 |
| 5 | 截图目录与清理 | 留 `dataDir`（仓库外，**不进 ops/**）；`shots/<tabKey>/` 子目录；每目录 ≤10 张；owned tab 关→删目录；启动清扫 mtime>7 天目录 | 迁 ops/：弄脏 git status 违反仓规；平铺：无法按 tab 清理 |
| 6 | 页面上限 | `maxTabs` 默认 **8**（钳 1–16）；超限先自动关**最旧非 active 的 owned** tab；无可关 → 拒绝并列清单；**foreign tab 永不自动关** | 硬拒绝：阻塞任务；关 foreign：误关用户页面 |
| 7 | 新工具清单与命名 | 共 **18** 个（新增 10：tabs/dialog/console/evaluate/hover/drag/wait_for_text/navigate_history/network/upload），全部过 `^[a-zA-Z0-9_-]+$`（实测见 C.2）；与 playwright 重叠靠纪律条款 1 治理 | texts 用数组：全仓 schema 无 array 先例、宿主支持未核实 → 换行分隔字符串 |
| 8 | 弹窗默认策略 | **有兜底**：到达即留痕（console 缓冲），`dialogAutoDismissMs`（默认 2000，0=关）内无人处理 → 自动 **dismiss**；**永不自动 accept / 永不自动发 prompt 文本** | 无兜底：卡死缺陷保留；自动 accept：替用户签字变更类操作 |
| 9 | 网络与上传安全边界 | 网络：只回摘要字段、不取 body/header；URL 脱敏（敏感 query 键 + userinfo + fragment 敏感段）。上传：机械检查（本页最近快照观测到的 file input + 绝对路径 + 存在 + ≤50MB），「任务授权绑定」为纪律级描述约束 | 不脱敏：token 泄漏面；路径白名单配置：默认空=没做、多配置面 |
| 10 | 回归测试落点 | 见 §H 表（每条验收 → 测试文件 → 断言 → 所需 fixture）；全部测试自带 mkdtemp 临时 profile，**不碰** `~/.dsh/agent-browser-profile` | — |

## F. 错误语义表（code → 含义 → 可重试性）

约定：抛出的 Error message = 中文人话句 + `(code=XXX)` 后缀；不可重试 code 在文案里明写「禁止用原参数重试」。

| code | 含义 | 可重试？ | 人话要点 |
|---|---|---|---|
| `SNAPSHOT_STALE` | 快照过期（非最近 / 已导航） | **否** | 重新 browser_snapshot |
| `NO_SNAPSHOT_YET` | 该 tab 还没快照过 | 先快照再试 | 请先 browser_snapshot |
| `TAB_NOT_FOUND` | tabKey 不存在 | 否（换 key） | 列出可用 tabKey |
| `TAB_NOT_OWNED` | 关非本插件创建的页 | **否** | 该页由页面行为打开，不代关 |
| `TAB_LIMIT_REACHED` | 页面数达上限且无可关 owned | 否（先清理） | 列出全部 tab |
| `DIALOG_NONE` | 无待处理弹窗 | 否 | 先 browser_dialog status 看 |
| `DIALOG_AMBIGUOUS` | 多 tab 同时有弹窗未指定 tab | 否（补参数） | 列出各 tab 弹窗摘要 |
| `UPLOAD_REJECTED` | 上传机械检查不过 | 否（改参数） | 点名具体原因（非 file input/路径/大小） |
| `HISTORY_EDGE` | 已是最早/最新历史页 | 否 | 用 browser_open 直接去 |
| `SHOT_ELEMENT_OFFSCREEN` | 元素截图滚动后仍不在视口 | 否 | 先滚动/换视口截图 |
| （既有）协议拒绝 / 不支持按键 / 导航失败 / CDP 超时 | 0.1.5 既有语义 | — | 不变 |

## G. 迁移与兼容（up / down）

**up（0.1.5 → 0.2.0）**：

1. 开发完成：`pnpm check` 全绿（含 build.mjs 新增工具名探针）+ 5 组测试全绿 → `npm pack` 得 `dsh-agent-browser-0.2.0.tgz`。
2. CLI 安装（`cd ../deepseek-harness && DSH_HOME=~/.dsh pnpm dsh plugin --profile web add <abs>/<tgz>`）；删旧 0.1.5 tgz 与改 profile 依赖行**同一步**。
3. `readlink -f` 解析实体 + 主指纹 `grep -c 'javascriptDialogOpening' lib/index.js` ≥1。
4. 用户同意后重启 `dsh-web` → 验收：工具清单 18 个、`/api/agent-browser.health`、`state.tabs[]` 存在、弹窗页不再卡死（实测一次 alert）。

**down（0.2.0 → 0.1.5）**：

1. profile 依赖行回指 0.1.5 tgz；若 tgz 不在，从 git 历史重建——**注意**：0.1.5 源码当前处于工作树未提交状态（`git status` 已 dirty），回滚可行性依赖该状态可恢复，回滚前必须先确认（列入 §I 风险）。
2. CLI 安装 + 重启（同 up 2–3 步，指纹换成 0.1.5 特征）。
3. **数据兼容**：无持久 schema（缓冲在内存）；0.2.0 新增的 `shots/<tabKey>/` 子目录 0.1.5 不认识也不会误删（其 prune 只扫顶层 `shot-*.png`）；down 后新目录留存无害，可手动清 `~/.dsh/agent-browser/shots`。
4. **配置兼容**：新键 `maxTabs`/`dialogAutoDismissMs` 均可选，缺失 = 默认值；0.2.0 读 0.1.5 配置不报错。

## H. 回归测试落点表

前置（所有测试）：自带 mkdtemp 临时 profile（既有约定），**不碰** `~/.dsh/agent-browser-profile`；`test/helpers/test-site.mjs` 需按下表「所需 fixture」扩页（由开发角色实现，本节只定落点与断言）。

| 验收项 | 测试文件 | 断言 | 所需 test-site fixture |
|---|---|---|---|
| 1 弹窗 | unit-core（自动 dismiss 时序纯逻辑）+ host-wiring（真 alert） | 弹 alert 的页面操作不再干等到超时；`browser_dialog` status/accept/dismiss 三态；自动 dismiss 计数 +1 且留痕 | `/dialog`：按钮触发 alert/confirm/prompt 各一 |
| 2 控制台 | unit-core（RingBuffer 淘汰/分页/最新在前）+ host-wiring | 页面 `console.error` 与 `throw` 后可读到对应条目；kind/level 过滤；total 与实际一致；超 200 条淘汰最旧 | `/console`：console.error + 运行时 throw |
| 3 evaluate | host-wiring | 正常表达式返回值；异常抛人话错误；description 含「不得提取凭据」字样 | — |
| 4 hover/drag | host-wiring + live | hover 返回元素描述；drag 后列表顺序/值变化（鼠标事件被页面记录） | `/drag`：两个可拖列表项，页面记录 mouse 事件序列 |
| 5 截图扩展 | host-wiring | fullPage 像素高 > 视口高；selector clip 截图；jpeg magic=FFD8、webp=RIFF；quality 透传；selector+fullPage 同传报错 | `/tall`：高度 >2× 视口的页面 |
| 6 wait_for_text | host-wiring | 延迟文本出现 → found=true 且 waitedMs>0；超时 → found=false **不抛错** + textSample 非空 | `/delay`：1s 后插入目标文本 |
| 7 history | host-wiring | 打开两页后 back/forward URL 正确；越界 HISTORY_EDGE；reload 返回 settled；ignoreCache 参数透传 | 复用现有 `/` 与 `/probe` 两页 |
| 8 snapshotId | unit-core（validateSnapshot 纯函数全分支）+ host-wiring | 陈旧 id 拒绝；无快照拒绝；导航后拒绝；正确 id 放行且 snapshotVerified=true；错误文案含「不可重试」 | — |
| 9 纪律 | unit-core（产物/README 文本断言） | 产物含三纪律关键词（偷换工具/验证码/不重放） | — |
| 10 网络 | unit-core（redactUrl 纯函数 + RingBuffer）+ host-wiring | 条目含 method/url/resourceType；响应后 state=done + status；`?token=` 值被 `***`；返回体**不含** body/headers 字段 | `/net`：fetch 两个同源资源，其一 URL 带 `?token=secret123` |
| 11 上传 | host-wiring | file input 上传成功（服务端回显文件名）；非 file input 拒绝；路径不存在拒绝；>50MB 拒绝 | `/upload`：input[type=file] + 服务端回显文件名 |
| 12 tabs | host-wiring | new/list/switch/close 全链路；tab 参数路由到正确页；close foreign 拒绝；close active 后 active 落 MRU；超限先关最旧非 active owned | — |
| 13 state/面板 | host-wiring（响应含 tabs[] 且旧字段=active 镜像；screenshot?tab= 生效）+ client-bundle（页签条渲染；`state.tabs` 缺失降级单页签不弹错） | 新旧形状双断言 | — |
| 14 截图目录 | host-wiring | 落 `shots/<tabKey>/`；每目录 ≤10；owned close 删目录；启动清扫旧目录 | — |
| 15 生命周期 | host-wiring | `window.open` 产生的 target → owned=false 且 close 拒绝；`Target.targetClosed` → 移出 pages 且 active 回落 | `/popup`：按钮 window.open 新页 |
| 16 工具名门禁 | build.mjs 新增探针 + unit-core | 全部 18 个注册名匹配 `^[a-zA-Z0-9_-]+$`，违规 exit 1 | — |

## I. 风险与未核实项（显式列出，不埋）

| # | 项 | 性质 | 处置 |
|---|---|---|---|
| 1 | 宿主 `defineTool` 对 `required`/array 参数是否强校验 | **未核实** | 设计已规避（snapshotId 可选、texts 换行分隔）；开发实现时若实测支持 array 可再议，但不阻塞 |
| 2 | `Input.dispatchDragEvent` 在本机 Chrome 版本的行为 | 未核实 | 本次不做原生 HTML5 DnD；能力边界如实声明 |
| 3 | URL 脱敏键表覆盖有限，表外键名原样通过 | 已知残余风险 | 键表进代码注释可扩；README 边界声明 |
| 4 | 同文档 SPA 变更（pushState）不增 docEpoch，选择器可能陈旧 | 已知边界 | 能力边界声明；快照工具返回 text 可辅助模型自查 |
| 5 | headed 模式下 foreign tab 判定（用户真在窗口里点页面） | 未实测（本机无头） | owned 判定逻辑不变；Windows/headed 实测列 FTR-0.2.0 未验证项 |
| 6 | 上游 `deepseek-harness` 有任务前已存在的 0 字节 `_tmp_` 残留 → `git status` 非空 | 环境事实 | 非本任务产生；删除决策交 coordinator（见 §A.2.3） |
| 7 | `dsh-plugins` 工作树在任务开始前已有 262 条未提交变更（含本插件多文件） | 环境事实 | 本次只追加改本文档一个文件；不提交、不清理他人改动 |
| 8 | 0.1.5 源码处于未提交状态 → down 回滚依赖工作树可恢复 | 风险 | 回滚 SOP 第 1 步先确认；建议发版前由协调者安排提交基线（非本设计权限） |
| 9 | Windows 桌面版全程未实测 | 沿用既有边界 | README 环境矩阵不变；FTR-0.2.0 列未验证项 |

## J. 给开发角色的清单增量（设计结论之外的门禁提醒）

- `build.mjs` 新增**工具名正则探针**（CMP §2.9 要求，当前缺失）：断言全部注册工具名匹配 `^[a-zA-Z0-9_-]+$`。
- 新文件（纯模块，供 unit-core 直接 import）：`src/host/buffer.ts`（RingBuffer）、`src/host/redact.ts`（redactUrl）。
- `test/helpers/test-site.mjs` 按 §H「所需 fixture」列扩页。
- `page.ts` 的所有事件订阅（dialog/console/network/targetClosed）必须保存 `connection.on` 返回的退订函数，`dispose()` 逐一退订——多 tab 下不退订会监听者泄漏 + 跨 tab 串事件。
- esbuild 只打包被 import 的模块：新模块必须在 `session.ts`/`tools.ts` 实际接线，接入后 grep 产物验证（CMP §2.3 构建纪律）。

## K. 勘误与更正记录（追加式，不改写原叙述时序）

### K-1 0.2.1 entry 未激活失败的因果勘误：初版判断撤回（发现时间 2026-12-09；更正依据 chief 2026-12-09 裁定）

**撤回声明**：本条目初版把 0.2.1 重启后 entry 未激活的因果链记为「插件实体无 `@deepseek-ai/*` → `import('@deepseek-ai/dsh-tools')` 必然失败 → 恒等兜底生效 → 普通 map `parameters` 被宿主拒收」（执行角色提供、照抄于下）。经日志堆栈复核与 chief 裁定定案：**注册机制没有变**（基线 diff 里 `loadDefineTool` 是未改动的上下文行），**`defineTool` 恒等兜底与本次失败无因果关系**；初版因果判断撤回。真因是插件侧 `...TAB_PARAM` 展开语法错误，**定案见 K-2**。不再把矛头指向 `loadDefineTool` 或 `@deepseek-ai/dsh-tools` 缺失。

**证据出处**：`~/.dsh/logs/dsh-web.out.log`（行号照抄，未改写）：

```
line 7893（0.1.5 最后一次健康启动）:
[dsh-agent-browser] host ready v0.1.5：8 个工具、3 条路由

line 8161-8169（重启后 0.2.1）:
dsh: warning: 1 entry did not activate
dsh-agent-browser (dsh-agent-browser): JsonSchemaError: unsupported JSON schema:
           parameters.type must be a value schema object
   at registerTools (…/lib/index.js:3075:17)
   at async Object.apply (…/lib/index.js:3785:21)
```

**完整堆栈原文（`~/.dsh/logs/dsh-web.out.log:8162-8169`，帧名 + 行号照抄；2026-12-09 按 chief 裁定补录——chief 读到完整堆栈后，「运行期真 `defineTool` 被解析到并执行」这一复核有了堆栈原文佐证）**：

```
8162: dsh-agent-browser (dsh-agent-browser): JsonSchemaError: unsupported JSON schema: parameters.type must be a value schema object
8163:     at authorError (…/.pnpm/@deepseek-ai+dsh-tools@0.2.0-rc.2_56d9b8ba…/lib/index.js:545:8)
8164:     at runSchemaCompiler (…/lib/index.js:602:44)
8165:     at compilePropertyMap (…/lib/index.js:758:2)
8166:     at parameterSchemaSpecToJsonSchema (…/lib/index.js:803:19)
8167:     at defineTool (…/lib/index.js:848:21)
8168:     at registerTools (…/dsh-agent-browser/lib/index.js:3075:17)
8169:     at async Object.apply (…/lib/index.js:3785:21)
```

**初版机制链（执行角色提供、照抄存档；【已撤回】——因果部分不成立，真因见 K-2，保留仅为审计留痕）**：已安装实体里没有任何 `@deepseek-ai/*` 包（`.pnpm/dsh-agent-browser@…_8eb9b875…/node_modules/@deepseek-ai/*` 零命中；源码树也只有 `@deepseek-ai/cordis` 与 `cosmokit`，没有 `dsh-tools`）→ `import('@deepseek-ai/dsh-tools')` 必然失败 → 恒等兜底 `(options) => options` 生效 → 工具定义里的 `parameters` 是「参数名 → `{type, required, description}`」普通 map，不是宿主认的 JSON Schema → 宿主校验抛 `JsonSchemaError` → 整条 entry 不激活 → 会话里 `browser_*` 工具数为 **0**。

**核验补充（设计角色 2026-12-09 对同一段日志的只读复核）**：日志堆栈的完整帧显示，异常由**真实的** `@deepseek-ai/dsh-tools@0.2.0-rc.2` 的 `defineTool`（`parameterSchemaSpecToJsonSchema → compilePropertyMap → JsonSchemaError`）抛出，调用点即 `registerTools`——即运行期 `import('@deepseek-ai/dsh-tools')` 经 profile 级 node_modules 解析**成功**拿到了真 defineTool，「必然失败 → 恒等兜底生效」这一子环节与堆栈不一致；该复核与 chief 定案（真因为插件侧展开语法错误，见 K-2）一致，并已有上文完整堆栈原文佐证。**结论收紧一格（chief 2026-12-09 撤回「恒等兜底是等价实现、设计如此」的说法后裁定）**：schema 编译是 `defineTool` 干的、不是宿主；**兜底路径在生产里从未运行过，等价性未核实**——不得因「真 defineTool 跑了」反推「兜底也等价」。另更正初版的一处推断：宿主期望的 `parameters` 恰是「参数名 → 参数 schema」的普通 map（0.1.5 的 8 工具即此形状注册成功），**被拒收的不是 map 形状本身，而是 16 处 `...TAB_PARAM` 展开混进 `parameters` 顶层的野键 `type`/`description`**（K-2）。

**三句结论（第 1 句已按 chief 2026-12-09 裁定就地更正；第 2、3 句仍有效）**：

1. **`defineTool` 恒等兜底与本次失败无因果关系**：注册机制没变（基线 diff 里 `loadDefineTool` 是未改动的上下文行），真正的原因是插件侧一处展开语法错误（16 处 `...TAB_PARAM`，定案见 K-2）。初版「恒等兜底不是等价实现、原口径『与 dsh-kb 同一策略』作废」仅作为文档措辞勘误保留：`src/host/tools.ts:19` 注释「与 dsh-kb 同一策略」仍是误导性说法（dsh-kb 那条路径没有经过这个校验面，不能类推），但与本次失败无因果。该注释的处理按 chief 裁定执行，见下方「`tools.ts:19` 注释裁定」。
2. **桩 ctx 不校验 schema，这是真宿主与测试的关键差异。** `test/host-wiring.test.mjs` 全程用桩 ctx，所以 77 项全绿也测不出这条失败；「测试全绿」在工具注册这件事上**不构成运行时证据**。
3. **0.1.5 的 8 个工具是真注册过的**（`line 7893` 有 `host ready`），不是「从未激活」。此前若有任何「这个插件的工具可能从来没进过会话」的表述，按这条更正。

**与本文既有表述的关系**：§A.2.5、ADR-101 候选 A、§I 风险表第 1 行写的「宿主 defineTool 对 required/array 是否强校验未核实」——本次证据确认**宿主在注册时对 `parameters` 做 JSON Schema 校验并会抛 `JsonSchemaError` 拒收**。后续进展（2026-12-09，0.2.2 执行者记录于 `src/host/tools.ts` TAB_PARAM 注释块）：`required` 的强校验**已核实**——字段上出现 `required` 时其值必须为 `true`，写 `false` 直接报 `parameters.<键>.required must be true when present`，可选参数 = 不写 `required`；array 类型是否被强校验仍未直接验证。原文保留不改（历史结论），以本条为最新口径。

**载体说明**：本次失败的代码载体是 `src/host/tools.ts` 的 **16 处 `...TAB_PARAM` 展开**（定案见 K-2）；`tools.ts:19` 的「与 dsh-kb 同一策略」注释属文档措辞问题、与失败无因果。按本次任务约束**未改 src/**，代码修复由开发执行者落地；注释的处理见下方 chief 裁定（本轮不改）。

**`tools.ts:19` 注释裁定（chief，2026-12-09）**：
- **本轮不改该注释**。理由：纯注释改动会触发重建 → 升版本 → 重装 → 再重启一次，换来零运行时收益；实例刚稳定，不做这种 churn。**留待下次因实质改动触碰 `src/` 时顺手改，不单独为此发版。**
- 「与 dsh-kb 同一策略」是误导性说法（dsh-kb 那条路径没有经过这个校验面，不能类推）——此判断**保留**。
- **措辞收紧（否则将来有人真信了它去删 `defineTool`）**：注释原文的信念是「宿主未提供时退化为恒等构造（`ToolDefinition` 本来就是结构对象）」——**这个信念本身是错的**：恒等构造 `(options) => options` 不会生成编译后的 schema，而真 `defineTool` 在定义期就急切编译并校验参数表（机制事实见 K-2）；工具定义若走恒等兜底交上去，会直接被宿主拒收。该兜底只是在生产里**没有机会生效**（运行期 `@deepseek-ai/dsh-tools` 被解析到、真 `defineTool` 跑了），**不是**「等价实现」——等价性未核实。

**修复不在本记录内定案**：修复由开发执行者在 0.2.2 落地；本记录只记勘误与证据，不构成设计决定。

**建议（标注为建议，非已生效决定）**：设计层面补一条约束——**任何宿主消费的结构（工具 parameters、路由响应形状、配置键）都必须有「校验型测试」**：至少一条用例按真宿主的校验面（或等价 JSON Schema 断言）验证结构合法；桩 ctx 环境下「全绿」不得作为工具注册/路由可用性的运行时证据，运行时结论必须以 `host ready` 日志或活实例探针为准。

### K-2 真因定案：16 处 `...TAB_PARAM` 展开语法错误，0.2.x 回归（2026-12-09，chief 裁定）

**定案真因（不是「schema 形状不对」）**：`src/host/tools.ts:153` 的注释原文早就写对了——

> **用法是 `tab: TAB_PARAM`，绝不能 `...TAB_PARAM`**：这是本对象、不是参数表。

但代码里 **16 处全写成了 `...TAB_PARAM`**（执行角色 grep 命中行号 241/284/317/358/399/435/481/555/600/647/691/732/774/816/874/928，对应 0.2.1 发布时文件版本；设计角色在 HEAD `bd5e803` 同文件复核到**同样 16 处**，行号 231/274/307/348/389/425/471/545/590/637/681/722/764/806/864/918，整体偏移 10 行，属文件版本差异、数量一致；`TAB_PARAM` 定义在 `:166`，是**单个参数的 schema 对象**）。展开后往 `parameters` 里灌进两个野键 `type: 'string'` 与 `description: '…'`；宿主用 `compilePropertyMap(spec,'parameters')` 把它当「参数名 → schema」map 编译，`parameters.type` 是字符串不是 record → 报 `parameters.type must be a value schema object` → 整条 entry 不激活 → 会话里 `browser_*` 工具数为 0。

**数量自洽核对**：16 = 18 − `browser_close` − `browser_tabs`（这两个工具没有 `tab` 参数，不参与展开）。

**定性：0.2.x 回归，不是宿主变严**。0.1.5 的 8 个工具**全都没有 `tab` 参数** → 没有这次展开 → 编译通过、打出 `host ready v0.1.5：8 个工具`（K-1 日志 line 7893）。0.2.x 把 `tab` 加进 16 个工具时用错了展开语法。

**机制事实（堆栈原文佐证：log 8162-8169，帧名 + 行号照抄见 K-1）**：`defineTool` 在**定义期就急切编译参数表并校验**——`defineTool` → `parameterSchemaSpecToJsonSchema(options.parameters)` → `compilePropertyMap(spec,'parameters')` → 抛 `JsonSchemaError` → 穿出 `registerTools` → `apply` 失败 → entry 不激活 → 会话里 0 个 `browser_*` 工具。编译动作由 `defineTool` 完成、**不是宿主**；恒等兜底路径在生产里从未运行过，**等价性未核实**（chief 已撤回「兜底是等价实现、设计如此」的说法，K-1 核验补充）。

**验收第 11 项的解释（少传必填参数被宿主挡下）**：其机制是 `defineTool` **编译出正确的 schema 交给宿主**、宿主据此校验调用参数——**与「恒等兜底等价」是两码事**，别混写：前者证明真 `defineTool` 的编译-校验链路在工作，后者涉及从未运行过的兜底路径（等价性未核实）。

**必须记的两句（chief 批准）**：

1. **「注释是对的，代码违背了它」**：`tools.ts:153` 明确写了不能展开，16 处代码全展开错了。**不是缺知识，是缺一条会红的测试。**
2. **规范建议（chief 批准立为建议，标注为建议而非已生效决定，是否升级成仓规由用户定）**：
   > 「桩 ctx 全盘接受任何 schema」是这次能一路绿到发版的根因；**凡宿主会消费的结构，测试必须自带校验，不能依赖桩的宽容。**
   （与 K-1 末条建议同一方向，两条均处「建议」状态。）

**与 K-1 的关系**：本条是 0.2.1 失败因果归因的定案版本；K-1 初版的「恒等兜底/dsh-tools 缺失」因果判断已撤回，两条合并阅读时以本条为准。
