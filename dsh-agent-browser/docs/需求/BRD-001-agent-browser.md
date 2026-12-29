# BRD-001 — dsh-agent-browser 需求

- 版本：**0.2.0**（首版 0.1.1 / 2026-11-28，本次原地升版）｜ 日期：2026-12-09 ｜ 状态：**已装入 web profile，未重启**
- 上游输入：Agent lead 的 2026-11-28 任务书（7 条硬需求）；2026-12-09 三批改造合并为 0.2.0
- 后续发版：**0.2.1**（2026-12-10）是**发版前纠偏**，不新增需求 —— R1–R13 一字未动，
  修的是 0.2.0 包内「注释与代码相反 / 词表漏项 / 文档自相矛盾」。**当前安装版本 = 0.2.1**。

## 1. 问题

DSH 里 Agent 想操作网页时，要么让用户自己开浏览器（人机不同步），要么依赖第三方浏览器技能包
（引入 bsk / Playwright 依赖与外部接管路径）。缺一个「**Agent 能操作、用户能看见、登录态可复用**」
的本机浏览器，并且要像 Qoder 那样在右侧栏常驻画面。

## 2. 目标状态

- 用户在右侧栏随时看到 Agent 正在看的页面（URL/标题/截图）。
- Agent 用一组 `browser_*` 工具完成打开、读页、点击、填写、按键、截图。
- Agent 一开始操作，右栏自动展开并切到该页签，不需要用户手动找。
- 登录态默认复用持久 profile；需要「用环境变量里的凭据自动登录」时由配置显式开启。

## 3. 需求（验收口径）

| 编号 | 需求 | 验收口径 |
|---|---|---|
| R1 | 用系统 Chromium/Chrome 经 CDP 控制；持久 profile；**不依赖 Playwright/bsk**；Node 全局 WebSocket 可用 | 产物里无 playwright/bsk 依赖（构建门禁）；实测能启动 `/usr/bin/google-chrome` 并连上 CDP |
| R2 | 工具面至少 7 个：`browser_open`、`browser_snapshot`、`browser_click`、`browser_fill`、`browser_press`、`browser_screenshot`、`browser_close` | 8 个工具全部注册（另含 `browser_login`）；工具名匹配 `^[a-zA-Z0-9_-]+$`。**0.2.0 已扩到 18 个**（见 R8–R10） |
| R3 | 登录态：默认复用持久 profile；`shareCredentials` 默认 false + `usernameEnv`/`passwordEnv`（默认 `DSH_BROWSER_USERNAME`/`DSH_BROWSER_PASSWORD`）与 `browser_login`；只有显式开启才读密码，不写日志、不回显 | 默认 false 时 `browser_login` 明确拒绝；开启但变量缺失时点名缺哪个；登录返回值与快照都不含明文密码 |
| R4 | 右侧栏注册 `agent-browser` tab，显示 URL/标题 + 最新截图（host route，约 500ms 刷新）；Agent 开始操作时自动展开并切到该 tab（用公开 sidebarRight 服务；拿不到就降级提示，不静默） | 客户端产物注册页签类型与 body 插槽；忙态上升沿触发 `openTab`+`focus` 且只抢一次；缺服务时自检面 + 横幅 + console.warn |
| R5 | 不修改上游 harness；不改其他插件；不引入 bsk | 只在新建目录 `dsh-agent-browser/` 内写入；`deepseek-harness` 保持干净 |
| R6 | 实际测试 9500：打开 `http://127.0.0.1:9500/login?redirect=/skills?tab=terminal`，读标题/用户名/密码/登录按钮并截图；不爆破 | 实测证据见 FTR；只做一次点击且不提交真实凭据 |
| R7 | 构建/typecheck/独立测试通过；报告文件、证据、能力边界、未安装原因；不 commit | `node build.mjs` 全绿；4 组测试全绿；不产生 git commit |
| **R8** | **0.2.0 第 1 批**：弹窗/控制台/求值/悬停/拖拽/等文本/历史，共 7 个新工具；`browser_screenshot` 扩参 | `host-wiring` 端到端断言逐个覆盖；`dialogAutoDismissMs` 两档单测（`8000` / `0`）；工具名门禁 18 个 |
| **R9** | **0.2.0 第 2 批**：网络事件环形缓冲 + 文件上传，共 2 个新工具 | `Network.enable`/`responseReceived`/`loadingFailed` 接入；`DOM.setFileInputFiles` 落地产物；工具描述如实写明「不返回响应体」「宿主无法验证授权」 |
| **R10** | **0.2.0 第 3 批**：多标签 `browser_tabs`（list/switch/new/close）+ `maxTabs` 上限 + `tab` 参数全工具可选 | `TAB_LIMIT_REACHED`/`TAB_NOT_OWNED` 用例；foreign 页永不自动关；`tabKey` 单调增不回收 |
| **R11** | **快照守卫**：click/fill/hover/drag/upload 要求「该页快照过」；`browser_login` 不受约束 | 不传 `snapshotId`：从未快照 → `NO_SNAPSHOT_YET`，导航过/过期 → `SNAPSHOT_STALE`；传对 id → `snapshotVerified: true`。**登录后直接 click 得 `NO_SNAPSHOT_YET` 是预期行为** |
| **R12** | **安装运行时核对（第六处）**：装完必须解析软链到**实体**核对，只看 profile `package.json` 或 tgz 文件名不算核对 | `readlink -f ~/.dsh/profiles/web/node_modules/dsh-agent-browser` → 该实体 `grep '"version"'` 匹配发版版本，且 `lib/` 真实存在；再核本次独有的构建字符串命中数 |
| **R13** | **上游清洁复验**：发版结束时上游 `deepseek-harness` 工作树必须干净 | `git -C deepseek-harness status --short` 输出**为空**；若有未跟踪残留，先留档（**0 字节未跟踪文件 `git diff` 抓不到，须显式抄录元数据**）再清理 |

> **编号纪律**：R1–R13 **只增不复用**。R8/R9/R10 是 0.2.0 的**三批能力**，
> R12/R13 是发版过程中新增的**交付判据**（原先在 FTR 里被临时编成 R9/R10，与 BRD 撞号，
> 已于 0.2.0 收口时纠正）。**FTR 的结论表按本表编号一一对应。**

## 4. 非目标
- 不做实时视频流（截图即画面）。
- 不做反检测/指纹伪装（本仓纪律禁止插件侧身份遮蔽）。
- 不接管用户日常浏览器（只用插件自己的 profile 目录）。
- 不自动猜测或枚举凭据。
- **不支持 HTML5 原生拖拽**（`browser_drag` 只走合成鼠标事件，`dragstart`/`drop` 类页面拖不动）。
- **不做 tab 关闭的事件通知**：这台 Chrome 不发 `Target.targetClosed`，`tabs[]` 靠轮询对账（~1.5s 延迟）。**平台事实。**

> **从非目标移出（0.2.0 已交付）**：多标签管理。0.1.x 的「一个 page target」约束已被
> `browser_tabs` + `pages: Map<tabKey, TabRecord>` 取代；**不传 `tab` 的调用仍等价于 0.1.5 的活动页行为**（向后兼容）。

## 5. 约束

- **0.2.0 已安装、未重启**：装进 web profile 并通过运行时核对（第六处），
  但**新代码尚未在运行实例里加载**——上游对已存在同名包返回 `restart-required`，无 force/hot 开关。
  **重启时机由用户定。** 右侧栏真实宿主行为仍只有产物级证据。
- 仓库纪律：安装只走 CLI + 升版本；**重打包必升版本号**（同版本 repack 会被 pnpm 判「已最新」不重解压）。
- 上游 `deepseek-harness` 只读，`git status --short` 必须为空（0.2.0 发版时已复验为空）。
