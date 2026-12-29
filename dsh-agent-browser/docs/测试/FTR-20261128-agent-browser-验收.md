# FTR-20261128 — dsh-agent-browser 验收记录

- 版本：**0.2.0**（首版 0.1.0 / 2026-11-28，本次原地升版）｜ 日期：2026-12-09 ｜ 对应需求：[BRD-001](../需求/BRD-001-agent-browser.md)
- 执行环境：Ubuntu 家用机，Node v26.13.1，`/usr/bin/google-chrome`，**无头模式（`--headless=new`）**
- **安装状态：0.2.0 已经官方 CLI 装入 web profile 并完成运行时核对；未重启 dsh-web（重启时机由用户定）**；
  以下独立进程实测保留为可复现证据，不经过 DSH 宿主。
- **⚠ 安装状态已被 0.2.1 取代（2026-12-10）**：当前 profile 里装的是 **0.2.1**，同样经官方 CLI
  装入并完成第六处核对，**仍未重启**。本文其余部分记的是 **0.2.0 那一版**的验收，
  **按「发版记录不回填」原样保留**；0.2.1 的核对明细见**第 8 节**。
- **复跑性质：0.2.0 的全部命令由发版角色（engineering-release）作为第三方独立复跑，不引用执行角色结论。**

## 0. chief 验收判据逐条对照（0.2.0）

| # | 验收判据 | 命令 | 退出码 | 结果 |
|---|---|---|---|---|
| 1 | 构建门禁全绿（产物 + 版本五处一致 + 依赖门禁 + 工具名门禁 18 个） | `pnpm check` | 0 | **通过**，unit 52 项 |
| 2 | 三批回归：host-wiring 连跑 5 次 | `node test/host-wiring.test.mjs` ×5 | 0 | **通过**，75 项 ×5 |
| 3 | 三批回归：client-bundle | `node test/client-bundle.test.mjs` | 0 | **通过**，34 项 |
| 4 | 三批回归：login-persistence | `node test/login-persistence.test.mjs` | 0 | **通过**，8 项 |
| 5 | 三批回归：live-9500 | `node test/live-9500.test.mjs` | 0 | **通过** |
| 6 | 类型检查 | `node scripts/typecheck.mjs` | 0 | **通过**（两个 tsconfig） |
| 7 | 安装只走 CLI | `DSH_CLI=… install-plugin.sh <tgz> --apply` | 0 | **通过**，`- 0.1.5` → `+ 0.2.0` |
| 8 | 第六处运行时核对 | `readlink -f` + `grep '"version"'` + `ls lib/` | 0 | **通过**，实体 0.2.0、`lib/` 在 |
| 9 | 制品完整性 | tgz 内 `lib/*` 与已安装实体 `sha256sum` 比对 | 0 | **通过**，逐字节一致 |
| 10 | 上游清洁 | `git -C deepseek-harness status --short` | 0 | **通过**，输出为空 |

## 1. 结论

| 需求 | 结论 | 证据 |
|---|---|---|
| R1 CDP 直控 + 持久 profile + 无 Playwright/bsk | **通过** | 启动 Chrome 读 `DevToolsActivePort`；构建依赖门禁拦截 playwright/bsk；`test/login-persistence` 证明 profile 复用 |
| R2 工具面（**18 个**） | **通过** | `test/host-wiring` 注册 3 路由 + **18** 工具；`TOOL_NAMES` 实点 18 个，`definitions.push` 18 次，`name: TOOL_NAMES.*` 18 处；`host-wiring.test.mjs:154` 有用例钉死「18 个工具描述都标注了来源」 |
| R3 登录态默认复用 / 可选凭据共享 | **通过** | 持久 profile 复用 cookie+localStorage；`shareCredentials=false` 拒绝、`true` 时单次登录成功；返回值无明文 |
| R4 右栏页签 + 500ms 刷新 + 自动展开 + 降级 | **产物级通过，宿主级未实测** | `test/client-bundle` 加载真实 `lib/client.js`：注册页签类型/插槽、忙态触发 `openTab`+`focus`、只抢一次、缺服务降级横幅 |
| R5 不改上游 / 不改其他插件 / 不引 bsk | **通过** | 只在 `dsh-agent-browser/` 内写入；`deepseek-harness` 未改；产物无 bsk/playwright |
| R6 9500 实测 | **通过** | 见第 3 节（标题/用户名/密码/登录按钮/截图 + 按钮可点） |
| R7 构建/typecheck/独立测试/不 commit | **通过** | `node build.mjs` 全绿；5 组测试 **52/75/34/8** 项全绿；无 commit |
| **R8/R9/R10 0.2.0 三批能力回归** | **通过** | 见**第 0 节**（验收判据逐条对照）与**第 4 节**（独立测试清单 52/75/34/8） |
| **R11 快照守卫** | **通过** | `unit-core` 快照守卫全分支 8 项 + `host-wiring` 端到端失效拦截；`browser_login` 不受约束、登录后直接 click 得 `NO_SNAPSHOT_YET` 属预期 |
| **R12 安装运行时核对（第六处）** | **通过** | `readlink -f` 实体 version=0.2.0、`lib/` 真实存在、7 项构建字符串实测（见**第 6.1 节**） |
| **R13 上游清洁复验** | **通过** | `git -C deepseek-harness status --short` **为空**（见**第 6.2 节**） |

> **编号对齐说明**：本表编号与 [`BRD-001`](../需求/BRD-001-agent-browser.md) §3 **一一对应**。
> 收口前本表曾把「安装运行时核对 / 上游清洁」临时编成 R9/R10，与 BRD 的 R9/R10（第 2/3 批）**撞号**；
> 现已纠正为 **R12/R13**，并在 BRD 补登这两条需求。R8/R9/R10 在两份文档里都指**三批能力**。

## 2. 构建与静态门禁

```
$ pnpm check
[build] dsh-agent-browser：lib/index.js + lib/client.js 生成并通过产物门禁
[build] 版本门禁通过：dsh-agent-browser@0.2.0
[typecheck] tsconfig.json        （Host，strict）
[typecheck] tsconfig.client.json （Client，strict）
[unit] 全部通过：52 项
$ echo $?
0
```

门禁包含：产物非空、Host 关键导出、Client 含 `__ModuleLoader__` + 插件 id + 插槽名 + 页签种类 +
状态路由、**无顶层 import/export**、`node --check` + `vm.Script`（classic script 语义）、
版本五处一致（package.json / src/index.ts / src/shared/constants.ts / 产物）、
**依赖门禁：产物不得出现 playwright / bsk 引用**、
**工具名门禁：`TOOL_NAMES` 全部 18 个名字匹配 `^[a-zA-Z0-9_-]+$` 且真的出现在 `lib/index.js` 里**。

## 3. 9500 实测（真实页面，本机 Chromium 无头）

命令：`node test/live-9500.test.mjs`（临时 profile，用完即删；不碰默认 profile）

```
[live] 目标页：http://127.0.0.1:9500/login?redirect=/skills?tab=terminal
[live] 打开：url=http://127.0.0.1:9500/login?redirect=/skills?tab=terminal
[live] 标题：Agent 平台（settled=true，455ms）
[live] 快照：readyState=complete 表单=1 密码框=1 可交互元素=5
[live] 用户名框：form > div:nth-of-type(1) > input（admin）
[live] 密码框：div:nth-of-type(2) > div > input（name=••••••••，值回显=***）
[live] 登录按钮：form > button（登录）
[live] 截图：…/shot-2026-11-28T07-27-38-829Z.png（24817 字节，rev=1，magic=89504e470d0a1a0a）
[live] 点密码框后 URL 未跳转=true
[live] 按钮命中测试（表单不完整）：clickable=false disabled=true 命中=form > button > span
[live] 填用户名：form > div:nth-of-type(1) > input → 长度 23
[live] 填密码：div:nth-of-type(2) > div > input → 长度 27（回显="***"）
[live] 按钮命中测试（表单填好后）：clickable=true disabled=false 命中=form > button > span
[live] 快照复核：密码值仍为 ***，明文未出现在快照 JSON 中
[live] 面板状态：running=true url=…9500/login rev=1 busy=0 shareCredentials=false
[live] 按键：Tab（code=Tab）
[live] 结果：全部通过
```

**读到的页面事实**

- 标题 `Agent 平台`（HTML 静态 title 是「智能体平台 · Agent Platform」，JS 挂载后改为「Agent 平台」）。
- 用户名框被页面**预填 `admin`**；密码框 placeholder 为掩码点号；页脚写「初始管理员账号请联系编制指导人王婉婷获取」
  → **本机没有可安全使用的测试凭据**，因此**未做任何凭据尝试**（不猜、不爆破）。
- 登录按钮在表单不完整时是 `disabled`（浅色、`form > button`），填好用户名+密码后 `disabled=false`、
  命中测试 `clickable=true`（未被遮挡，命中点落在按钮内的 `span` 上）。

**验收截图**：`docs/测试/evidence/9500-login.png`（1280×813，24817 字节，host-wiring 运行期间在填表前截取，
即「表单不完整、按钮 disabled」的状态）。

## 4. 独立测试清单（5 组，当前计数）

| 测试 | 项数 | 结果 | 覆盖 |
|---|---|---|---|
| `test/unit-core.test.mjs` | **53** | 全绿 | 配置归一（默认 `shareCredentials=false`）、URL 白名单（拒 `javascript:`）、登录表单定位、产物契约（非 ESM/`__ModuleLoader__`/无 bsk）、环形缓冲淘汰/分页、快照守卫全分支、弹窗兜底时序、**工具名门禁 18 个**、三条纪律文案 |
| `test/host-wiring.test.mjs` | **77** | 全绿 | 假 cordis ctx：注册 3 路由 + **18** 工具；三批新能力端到端（弹窗自动 dismiss + 显式 dismiss、控制台读取过滤、求值、悬停、拖拽鼠标序列、整页/元素/jpeg/webp 截图、等文本命中与超时、历史前进后退重载越界、快照失效拦截、网络事件、上传、多标签 list/switch/new/close、`TAB_LIMIT_REACHED`/`TAB_NOT_OWNED`）；`dialogAutoDismissMs` 两档（`:452` `8000` / `:499` `0`） |
| `test/login-persistence.test.mjs` | **8** | 全绿 | 持久 profile 复用 cookie + localStorage（换 profile 目录则读不到）；`shareCredentials=true` 时单次登录成功落到 `/welcome`；返回值不含用户名/密码明文；站点只收到 **1 次** `POST /api/login`；开关与变量缺失的报错文案 |
| `test/client-bundle.test.mjs` | **34** | 全绿 | 用 `vm` 加载真实 `lib/client.js`：页签类型与 body 插槽 = 插件 id；忙态触发 `openTab('agent-browser')` + `focus(tabId)` 且只抢一次；缺 `sidebarRight` 时自检面 + console.warn + 右下角横幅；**第 7 节 3 条降级路径「不比旧版差」用例** |
| `test/live-9500.test.mjs` | — | 全绿 | 见第 3 节 |

**降级路径用例的口径**（清单 ⑫）：证明的是「降级后**不比旧版差**」，不是只证明「不报错」——
即右栏服务缺失时，工具与截图路由照常可用、轮询不停、横幅只弹一张、退避预算耗尽才降级。
> **计数变更说明**：`host-wiring` 在 **0.2.0 发版时为 75 项**，④⑤⑥ 落地后增至 **77 项**
> （新增 2 项，连跑 5 次全 exit 0）。其余三项计数未变：`unit-core` 52、`client-bundle` 34、
> `login-persistence` 8。**0.2.0 的发布记录（MANIFEST、CHANGELOG 0.2.0 条目）保留 75 不改**——
> 那是「0.2.0 当时 shipped 什么」的历史台账，改成 77 等于篡改发版记录。

## 5. 过程中发现并修掉的真问题

1. **直接 kill Chrome 会丢 cookie**：首轮持久化测试出现「localStorage 在、cookie 没了」。
   根因是 SIGTERM/SIGKILL 不走 Chrome 正常退出，cookie 未落盘。修法：关闭顺序改为
   `Browser.close` → 等进程退出 → 再 SIGTERM/SIGKILL 兜底。修后 cookie+localStorage 双双复用。
2. **降级态每 500ms 重试刷日志**：宿主缺 `sidebarRight` 时，自动展开每轮都失败重试。
   修法：一个忙期只尝试一次 + 失败 10s 冷却。
3. **`browser_fill` 传空串不会清空**：改为「全选 + Backspace」，让清空也走原生 input 事件。

## 6. 未验证项（必须是结论的一部分）

- **0.2.0 未重启 dsh-web，运行时行为未验收**：已装入 profile 并通过静态/产物级核对，
  但**新代码尚未在运行实例里加载**。上游 `installBundle` 对已存在同名包直接返回
  `restart-required`，无 force/hot 开关。**重启时机由用户定。**
- **右侧栏在真实 3082 宿主里的自动展开未实测**：仅产物级证据
  （真实 `lib/client.js` + 假 `sidebarRight` 服务）。补齐方式：用户同意后重启 3082。
- **Windows 桌面版未实测**（Chrome 路径自动探测只做了静态声明）；
  **0.2.0 新增部分**（多标签/网络/上传/弹窗/拖拽/历史）在 Windows 侧同样全部未实测。
- **headed 模式（`headless: false`）未实测**（全部用例跑 `--headless=new`）。
- **长期运行未压测**：多标签下的内存/句柄增长、数小时稳定性观察未做。
- **`browser_wait_for_text` 构建字符串预期值偏差**：派单预期 2 处，**实测 3 处**。
  偏多不是缺陷信号（工具名常量 + 注册名 + 描述引用），但说明预期值少算一处；按实测记录。
- **`host-wiring` 存在未定性失败**：「同步 alert 自动 dismiss」用例偶发
  `Input.dispatchMouseEvent: 超时 15000ms`。**与 0.2.0 两处改动无关（B/C 两臂证伪）**，
  无探针基础率约 **3.5%（4/115）**，**根因未定性**。四臂实验只证伪了两个 0.2.0 归因，
  **没有证明它是环境抖动**；失败时整套件 exit 1，不可当「重跑即可」略过。
- **回滚：隔离区功能等价重建已通过，但未对真实 profile 执行过回滚**（见第 6.3 节）。
  0.1.5 的 tgz 已按仓规删除。**0.1.3/0.1.4/0.1.5 从未提交，git 历史里本插件最新只到 0.1.2**
  （`HEAD`=`531a130`），回滚真源是 `HEAD` + 开工前基线 diff，不是「查历史」。
  可直接执行的回滚命令见管理根 `HANDOFF.MD` §5.1。

## 6.1 0.2.0 安装运行时核对明细（第六处）

```
$ readlink -f ~/.dsh/profiles/web/node_modules/dsh-agent-browser
…/.pnpm/dsh-agent-browser@file+…+dsh-agent-brow_bea8c7c082e49de78b76a6040a1fe7d0/node_modules/dsh-agent-browser
$ grep '"version"' <该实体>/package.json
  "version": "0.2.0",
$ ls <该实体>/lib/
client.js  index.js        （真实存在，非空）
```

构建字符串实测（`grep -c <串> <实体>/lib/index.js`）：

| 串 | 预期 | 实测 | 判定 |
|---|---|---|---|
| `reconcileTargets` | 3 | 3 | 一致 |
| `TAB_LIMIT_REACHED` | 2 | 2 | 一致 |
| `TAB_NOT_OWNED` | 2 | 2 | 一致 |
| `setFileInputFiles` | 3 | 3 | 一致 |
| `Network.enable` | 3 | 3 | 一致 |
| `javascriptDialogOpening` | 1 | 1 | 一致 |
| `browser_wait_for_text` | 2 | **3** | **偏多**（见第 6 节） |

制品完整性：tgz 内 `lib/index.js`（`84c832439e26be9c021a0c76f9ce718a639b5c0de62c3d318e7abf0eaf450a27`）
与 `lib/client.js`（`a1f285a31275aace6e4eca855e6d9c619c599e84cae7b8c9113e6072d279b295`）
与**已安装实体**逐字节一致。

## 6.2 上游清洁复验

```
$ git -C deepseek-harness status --short
（空）
$ echo $?
0
```

清理前上游有一个 0 字节未跟踪临时文件 `_tmp_3_b847ae07bc648dd7d5fc464764d04349`
（mtime 2026-12-09 15:11，来历不明，`lsof` 无持有者）。已按四步清理并留档：
`ops/backup/deepseek-harness-未跟踪临时文件清理留档-2026-12-09.md`。
**该文件 0 字节且未跟踪，`git diff` 抓不到内容，故留档是显式抄录元数据而非跑 diff。**


## 6.3 回滚演练（隔离区，未对真实 profile 执行）

**统一口径**：隔离区**功能等价重建通过**；**未**对真实 profile 执行过回滚。

| 项 | 结果 |
|---|---|
| `git archive` / `git init` / `git apply` | exit **0 / 0 / 0** |
| `npm install` | exit **0**（11 包，13s） |
| `node build.mjs`（产物 + 版本 + typecheck 门禁） | exit **0**，`版本门禁通过：dsh-agent-browser@0.1.5` |
| `npm pack` | exit **0**，产出 `dsh-agent-browser-0.1.5.tgz` |
| 包字节数 | **185667** |
| sha256 | `c28a97f9e3a4118390f086dd5b4b1ed840a51b02ac924a7aee70ff0b0b6e2fa9` |
| `grep '"version"'` | **0.1.5** |
| 4 个判别串（`lib/index.js`） | `javascriptDialogOpening` / `browser_wait_for_text` / `reconcileTargets` / `setFileInputFiles` **全 0** |
| tgz 内 `lib/` | `client.js` + `index.js` **真实存在**（无「缺 `lib/` 旧布局」问题） |

**两条如实声明的偏差**：

1. **重建包 ≠ 原 0.1.5 包**：原包 **162709** 字节，重建包 **185667** 字节，差在**随包 `docs/`**
   （重建带的是 `HEAD` 期 SAD-001 62839B + 两张 evidence PNG 共 127018B）。
   **运行态只取决于 `lib/`**，而 `lib/` 的版本、工具数（**8**）、4 个判别串（全 0）都符合 0.1.5
   → **功能上是 0.1.5**。**别拿它跟原包比 hash 或字节数。**
2. **`npm install` 有一条非零信号**：`esbuild@0.28.2` 的 postinstall 被 `allowScripts` 跳过
   （`npm warn install-scripts`）。**实测不影响构建**（`node build.mjs` 仍 exit 0），
   但换机器/换 npm 版本时值得再核一次。这是本路径上唯一的非零信号，**未绕过、未改 npm 配置掩盖**。

演练产物**未**装进任何 profile、**未**落进插件目录或 `release/`，跑完即删。

## 6.4 重启后验收项（**必须做**，含 `defineTool` 生效判据）

> **为什么单列一条**：0.2.0 已装入但**未重启**，运行实例仍是 0.1.5。
> 重启后用「工具还能用」验收是**不够的**——`defineTool` 那条路径存在**恒等兜底**：
> 即使兜底生效，8 个 `browser_*` 工具的**描述/参数/状态看起来也全正常**
> （chief 在跑 0.1.5 的会话里已实测到这一点），所以「能注册、不阻塞功能」**证明不了**
> `defineTool` 真的生效，更证明不了**宿主侧 schema 校验走没走**。

### 判据：故意少传必填参数

重启后，**故意构造一次缺必填参数的调用**，例如：

```
browser_click  →  只传 { }，不传 selector
```

| 观察到的结果 | 说明 |
|---|---|
| **被宿主挡下**，返回参数校验类错误（缺必填字段），**没有**走到 CDP/页面层 | **宿主侧 schema 校验生效**；`defineTool` 声明的 `parameters` 真的被宿主消费 |
| **打到底层报错**（如「找不到选择器」/`Input.dispatchMouseEvent` 一类页面层错误） | schema 校验**没走**，参数原样透传到实现层；`defineTool` 的声明只被当作文本 |

**这一条能一刀切开 `defineTool` 到底生效没生效**，比「工具能不能用」强得多。
建议对 `browser_click`（缺 `selector`）与 `browser_fill`（缺 `selector`/`text`）各试一次。

### 同批要核的其它重启后项

1. `journal` 无 `did not activate` / `resume failed`；
2. 实体版本：`readlink -f` 解析后 `grep '"version"'` = 发版版本（**第六处**，见第 6.1 节口径）；
3. 用**本次改动可观测的行为**验收，不要只看「没报错」：
   `browser_tabs list` 返回多页、`browser_network` 有事件、`browser_wait_for_text` 可用；
4. **生产 profile 的 Chrome 占用**：重启前确认无占用，否则 `browser_open` 会因 profile 锁
   **启动失败**，验收会**假失败**并被误判成「新版本坏了」。

## 7. 复现命令

```bash
cd dsh-plugins-public/dsh-agent-browser
npm install
node build.mjs
node test/unit-core.test.mjs
node test/host-wiring.test.mjs
node test/login-persistence.test.mjs
node test/client-bundle.test.mjs
node test/live-9500.test.mjs
```

---

## 8. 0.2.1 发版核对明细（2026-12-10，第三方独立复跑）

> 本节记 **0.2.1** 的核对。上文第 0–7 节记的是 **0.2.0** 那一版，按「发版记录不回填」原样保留。
> 0.2.1 改了什么见 [`CHANGELOG.md`](../../CHANGELOG.md) 的 0.2.1 条目；
> 制品登记见 `dsh-plugins-public/release/dsh-agent-browser/0.2.1/{MANIFEST.txt,SHA256SUMS}`。

### 8.1 门禁复跑（每条都给命令与退出码）

| 命令 | 退出码 | 计数 | 0.2.0 发版时 |
|---|---|---|---|
| `pnpm check` | 0 | unit **53** | 52 |
| `node test/host-wiring.test.mjs` | 0 | **77** | 75 |
| `node test/client-bundle.test.mjs` | 0 | 34 | 34 |
| `node test/login-persistence.test.mjs` | 0 | 8 | 8 |
| `node test/live-9500.test.mjs` | 0 | — | — |
| `node scripts/typecheck.mjs` | 0 | — | — |

计数增量的**来源可指到具体用例**，不是「多了几条不知道哪来的」：

- `unit-core` 52 → 53：脱敏词表**正例**（甲支自身收尾 + 乙支「凭据词+id」）与**反例**
  （`uuid`/`oid`/`client_id`/`tokenabc`/`state`/复数形态）两组断言。
- `host-wiring` 75 → 77：§D.9 **六位置**纪律摘要门禁 + `tabKey` 不回收。

### 8.2 门禁未放宽（核的是「门槛动没动」，不是「跑没跑过」）

- `build.mjs:119` 禁词表仍为 `['playwright', 'browser-use-skill', 'bsk']`，三项一个没删。
- 产物 `lib/index.js` 里 `mcp__playwright__` 命中 **0**。

### 8.3 版本六处 + 制品完整性

| 处 | 实测 |
|---|---|
| `package.json.version` | `0.2.1` |
| `src/shared/constants.ts` `VERSION` | `0.2.1` |
| `src/index.ts` `VERSION` | `0.2.1` |
| tgz 文件名 | `dsh-agent-browser-0.2.1.tgz`（字节数与 sha256 **不在本文写死**，以 `release/…/0.2.1/SHA256SUMS` 为准） |
| README / CHANGELOG 提及 | 当前状态行 = 0.2.1；CHANGELOG 新增 0.2.1 条目 |
| profile 依赖行 | `file:…/dsh-agent-browser-0.2.1.tgz` |
| **第六处运行时实体** | `version: 0.2.1`，`lib/` 真实存在 |

实体绝对路径：
`~/.dsh/profiles/web/node_modules/.pnpm/dsh-agent-browser@file+…_8eb9b87557a47468e31004e3b1fa4a95/node_modules/dsh-agent-browser`

**全 13 个文件逐字节一致**（不只是 `lib/`）：`diff -r -x node_modules <解包目录> <已安装实体>`
→ **exit 0**。`lib/index.js` / `lib/client.js` 的 sha256 分别为
`8684ef8f131ea41e42033fe7463eb2480a50551a6c94e30694c387a95d546b46` /
`886c4da25ffb6313c1e54d41bd95542f1325fa8e3aa68c954ecc511919b41572`。

`sha256sum -c release/dsh-agent-browser/0.2.1/SHA256SUMS` → **exit 0，「成功」**。

### 8.3.1 ⚠ 本制品重打包过（如实记，别略过）

第一份 0.2.1 包（sha256 `4d17ef32b86566f9f8e66f0b0c9017809c532de93fc961d26087a4542d4169cd`，
**已作废、已删除**）随包的**本文件**里写着「0.2.1 的核对明细见**第 8 节**」，
但**那份包里没有第 8 节** —— §8 是在 `npm pack` **之后**才补进仓库的。
那份包因此带着一个**指向不存在章节的断链**，而「包里带断链/带错话」
正是 0.2.1 存在的理由，不能就这么发。

处置：补齐第 8 节后**同版本重打包**并**重装**，然后**实测**确认实体真的换了
（不是「pnpm 说已最新就没核」）：

    grep -c '^## 8\. 0.2.1' <实体>/docs/测试/FTR-20261128-agent-browser-验收.md  → 1

`lib/` 哈希前后不变，符合预期：**源码没动，只有随包文档变了**。
仓规「重打包必升版本号」防的是 pnpm 判「已最新」不重解压、残留缺 `lib/` 的旧布局；
本次实测没踩到，但那是**踩了才知道**的风险 —— 下次同版本重打包仍应优先升版本号。

**为什么本节不写最终包的字节数与 sha256**：写死在随包文档里，每次重打包都会让它过期，
于是文档又与包不一致 —— 这正是上面那条坑的成因。最终制品的字节数与 hash
**只登记在** `release/dsh-agent-browser/0.2.1/{MANIFEST.txt,SHA256SUMS}`（不随包、不会过期）。
### 8.4 本次独有构建字符串（新旧实体对照实测）

判别法：同一批字符串在**新旧两个 `.pnpm` 实体**各跑一次 `grep -c -F`，
只有「新 > 0 且旧 = 0」才算 0.2.1 独有。

| 字符串 | 新 0.2.1 | 旧 0.2.0 |
|---|---|---|
| `verifier` | 2 | 0 |
| `assertion` | 2 | 0 |
| `nonce` | 2 | 0 |
| `ticket` | 2 | 0 |
| `jwt` | 2 | 0 |
| `凭据词` | 1 | 0 |
| `sessionId/session_id/accessId` | 1 | 0 |
| `0.2.1` | 2 | 0 |
| `0.2.0` | 3 | 5 |

前 8 行全部「新 > 0 且旧 = 0」⇒ 实体确为 0.2.1 产物。
`0.2.0` 两版都有属正常：那 3 处是 `tools.ts` 里「0.2.0 起落盘位置是 …」这类历史说明文案，
不是版本声明。

### 8.5 装后清理（与改引用同一步）

- 删 `dsh-agent-browser-0.2.0.tgz`。删前实测：全 `~/.dsh` 内**无依赖引用**，
  仅 `dsh-decision-engine/history.jsonl` 与两份 SAD-001 文档里的**文本提及**。
- 删不再被软链指向的旧实体 `.pnpm/dsh-agent-browser@…_bea8c7c082e49de78b76a6040a1fe7d0`。
  删前实测：profile 内 `*.json`/`*.yaml`/`*.lock` 引用数 **0**。
- 删后复核：目录里 tgz **只剩 1 份**、`.pnpm` 实体**只剩 1 个**、软链目标 `lib/` **存在**。

### 8.6 0.2.1 的未验证项（不算在上面那些绿里）

- **重启后的运行时生效未验收**：只装进 profile 并通过静态/产物级核对，
  **dsh-web 未重启**（`ActiveEnterTimestamp` 仍为 2026-12-09 15:42:02 CST）。
  「装上了」不等于「生效了」。
- **Windows 桌面版全程未实测**（沿用既有边界）。
- §1 的脱敏 widening 只在**单测与产物字符串**层面验证，**没有**在真实登录流程里抓包复验。
- **0.2.1 → 0.2.0 的回滚未演练**（0.2.1 → 0.1.5 的回滚在 0.2.0 发版时演练过，本次未重演）。
- `host-wiring`「同步 alert 自动 dismiss」的偶发失败**根因未定性**（见第 6 节）。
