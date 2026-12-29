# dsh-agent-browser

Agent 可操作的本机浏览器 + Qoder 式右侧栏。**不使用 Playwright / bsk**：宿主用系统
Chromium/Chrome 的 **CDP**（DevTools Protocol）直控，持久 profile 复用登录态，
右侧栏 `agent-browser` 页签刷新当前 URL / 标题 / 最新截图（**面板在屏幕上时 500ms；
面板没打开时只有 3s 的空闲探测**，只为发现「Agent 开始操作」），
**Agent 一开始操作就自动展开右栏并切到该页签**。

> 当前状态：**0.2.4**（2026-12-10 **性能**：面板没挂载时空闲轮询 500ms → 3s；面板按状态
> 指纹去重，画面没变就不重渲染。0.2.2 是当天的故障修复：`...TAB_PARAM` 摊进 `parameters`
> 顶层导致 entry 不激活，已改回 `tab: TAB_PARAM` 并补 schema 门禁。）
> **无新增工具、无行为变更，工具数仍 18；0.2.3 尚未装入运行实例，装完需重启 dsh-web 才生效**。
> 0.2.1（2026-12-10）为发版前纠偏：URL 脱敏词表补齐、`redact.ts` 注释与正则相反修正、
> `browser_network` 描述与实现对齐、纪律摘要覆盖 4/6 → 6/6、`tabKey` 不回收补断言、
> 包内文档四处自相矛盾修正。
> 0.2.0（2026-12-09）为三批能力合并发版，工具 8 → 18。
> 0.1.5 已装入 3082（2026-12-05），随 12-07 的 dsh-web 重启加载；
> 0.1.1 曾完成 9500 真实登录、关闭重开与持久 profile 复用验证。
> **0.2.0 / 0.2.1 / 0.2.2 均已装入 web profile；dsh-web 已于 2026-12-10 08:57:20 重启，
> 0.2.2 已激活并通过 12 项运行时验收**。其中 **0.2.1 从未激活过**（entry 因 16 处
> `...TAB_PARAM` 展开错误抛 `JsonSchemaError` 而未激活），已被 0.2.2 取代；
> 验收见 FTR 与 `release/dsh-agent-browser/0.2.2/MANIFEST.txt`。
> 改动逐条见 [`CHANGELOG.md`](CHANGELOG.md)。
> 验收证据见 [`docs/测试/FTR-20261128-agent-browser-验收.md`](docs/测试/FTR-20261128-agent-browser-验收.md)。

## 它做什么（能力面）

| 面 | 内容 |
|---|---|
| Host 工具（**18 个**） | 基线 8 个：`browser_open` / `browser_snapshot` / `browser_click` / `browser_fill` / `browser_press` / `browser_screenshot` / `browser_login` / `browser_close`<br>**0.2.0 第 1 批新增 7 个**：`browser_dialog`（弹窗）/ `browser_console`（控制台与异常）/ `browser_evaluate`（页面求值）/ `browser_hover`（悬停）/ `browser_drag`（拖拽）/ `browser_wait_for_text`（等文本）/ `browser_navigate_history`（前进/后退/重载）<br>**0.2.0 第 2 批新增 2 个**：`browser_network`（网络事件环形缓冲）/ `browser_upload`（文件输入）<br>**0.2.0 第 3 批新增 1 个**：`browser_tabs`（多标签 list/switch/new/close） |
| 扩参 | `browser_screenshot` 加 `fullPage` / `selector` / `format` / `quality`；`browser_click`/`browser_fill` 加 `snapshotId`；**全部 18 个工具都接受可选 `tab`**（不传 = 作用于活动页，与 0.1.5 单页行为等价） |
| Host 路由 | `GET /api/agent-browser.state`（面板轮询；**0.2.0 起响应含 `activeTab` 与 `tabs[]`**，加法扩展，旧面板照常工作）、`GET /api/agent-browser.screenshot`（最新 PNG；**支持 `?tab=<tabKey>` 取指定页**）、`GET /api/agent-browser.health` |
| 右栏页签 | 类型 `agent-browser`（kind `agent-browser`，priority `extension`）+ body 插槽 `sidebar.right.pane.tab` |
| 自动展开 | 客户端轮询到 `busy>0` 或 `activeAt` 新鲜（8s 宽限）时，用公开 `ctx.sidebarRight.openTab(kind)` + `focus(tabId)` 展开并切页签；一个忙期只抢一次焦点。**轮询节奏按订阅者取最快**：观察者 `IDLE_POLL_MS`=3s，面板挂载后 500ms（`src/client/poll.ts`） |
| 登录态 | 默认复用持久 profile（`~/.dsh/agent-browser-profile`）；可选 `shareCredentials`（默认 **false**）+ `usernameEnv`/`passwordEnv` 才允许 `browser_login` 从环境变量读密码 |
| 自检面 | `window.__dshAgentBrowserTab`（能力判定/自动展开时间/降级原因/`open()`）、`window.__dshAgentBrowserPanel`（轮询状态） |

## 能力边界（先说不能做什么）

- **不是 iframe/webview 内嵌浏览器**：画面是**截图**（PNG，视口大小），不是实时视频流；交互编辑请让 Agent 用工具做。
- **无凭据猜测**：`browser_login` 只提交**一次**，失败即停（不重试、不遍历密码）；默认不读任何环境变量。
- **不做指纹/反检测伪装**：不改 UA、不注入 stealth 脚本（本仓纪律：插件侧不做身份遮蔽）。
- **不接管用户已开着的日常浏览器**：只启动自己 profile 目录下的 Chrome 实例；同一 profile 目录被别的 Chrome 占用时会启动失败并明确报错。
- **HTML5 原生拖拽不支持**：`browser_drag` 发的是**合成鼠标事件序列**（`mousedown`→`mousemove`→`mouseup`），
  只支持监听这三类事件的实现；`draggable` + `dragstart`/`dragover`/`drop`（走 DataTransfer）的页面**拖不动**。
  这是能力限制，不是「完整支持拖拽」。
- **tab 关闭是轮询对账、不是事件**：这台 Chrome **根本不发** `Target.targetClosed`——`Target.closeTarget`
  关页、页面自己 `window.close()`，两种都不发。所以 `tabs[]` 的消失靠**被动刷新对账**，
  最长有 **~1.5s 延迟**，且依赖刷新真的发生。**这是平台事实，不是实现偷懒。**
- **headed 模式未测**：全部用例跑 `--headless=new`，`headless: false` 的分支**未核实**。
- **Windows 未测**：候选 Chrome 路径、`--no-sandbox` 分支、桌面版加载**全部未核实**（见下方环境支持矩阵）。
- **URL 脱敏是「按词表结尾匹配」，不是全量保证**——覆盖边界必须知道，否则会把没打码的值当安全值：

  **词表（两支）**：
  - 基础支：`token` / `secret` / `pass(word|wd)?` / `key` / `sig(nature)?` / `auth` /
    `credential` / `session` / `sid` / `otp` / `code` / `ticket` / `nonce` / `verifier` /
    `assertion` / `jwt`
  - **「凭据类词 + id」支**：`session` / `auth` / `access` / `refresh` / `api` / `ticket` / `nonce`
    后接 `[_-]?id`，覆盖 `sessionId`、`session_id`、`accessId` 这类**驼峰与下划线两种写法**。

  四条边界，**每条都会漏**：

  1. **匹配是结尾锚定的**：敏感词后面**还有字符就不命中**。
     例：`token=abc` 会打码，但 **`tokenabc=abc` 不会**（`token` 不在结尾）。
  2. **复数形态不脱敏**：`tokens` / `secrets` / `credentials` 以 `s` 收尾，
     **过不了 `$` 锚**，原样通过。单数才命中。
  3. **`client_id` 刻意不打码**：OAuth 规范里 `client_id` 是**公开标识**不是凭据
     （真正的秘密 `client_secret` 已被 `secret$` 覆盖）；把它打码会让排障时
     **看不出是哪个应用**，是净损失。同理**裸 `id` 形态**（`uuid`、`oid`）也不打码。
  4. **词表外的键名原样通过**：没列进来的键**一律不脱敏**。
     **别把脱敏当全量保证**——它降的是「常见凭据键名进模型上下文」的概率，不是机密性边界。

  > 快照里的 `type=password` 输入框值恒为 `***` 是**另一套机制**（表单级强制），
  > 与这里的 URL 键名词表无关，**不受上述四条边界影响**。
- **后台页截图会把它带到 Chrome 前台**（0.2.0 新引入的副作用）：原因是 `--headless=new` 下
  **非前台标签页不产生表面**，`fromSurface: true` 的截图会**卡满 15s 超时**。
  我们已经选择了「截图必须成功」，代价是**前台可能被切换**——headed 模式下 Agent 操作后台页
  会把用户视野拽过去；`activeTabKey` 不受影响（有用例钉死），但 **Chrome 前台会变**。
  这是**有意识的取舍，不是 bug**：不这么做就是随机 15s 截图超时。
- **同文档 SPA 变更可能让选择器陈旧**：`pushState/replaceState` 不增 `docEpoch`，快照守卫拦不住这类变化。
- **`browser_wait_for_text` 只查 `document.body` 的可见文本**：canvas 内文字、iframe 内文字、`display:none` 元素文本都查不到。
- **控制台/网络缓冲是内存环形队列**（console 200 条/tab、network 300 条/tab，FIFO，容量为代码常量不可配）：
  DSH 重启即丢，满了会淘汰最旧条目。
- **`browser_evaluate` 的边界是纪律不是技术**：宿主无法判断表达式意图，不做语义拦截。
- **右侧栏只有在宿主提供 `sidebarRight` / `sidebarRightTabs` 服务时可用**；两个服务由上游
  `ui-sidebar-right` 同一次 apply provide，常比本插件晚到，所以先按**一个**退避预算等
  （20 次，约 28s），预算耗尽才降级为「console.warn + 页面右下角一次性横幅 + 工具与截图路由照常可用」，
  不会静默；自动展开时若当前会话的面板还没挂上（上游 `openTab()` 的 `require()` 前置条件），
  同一预算内补做，不当故障提示。
- **截图按 tab 分目录，且有保留上限与清扫**（0.2.0 起，ADR-107）：落盘位置是
  **`<dataDir>/shots/<tabKey>/`**（不再是 0.1.5 的平铺 `shot-*.png`）。
  每个 tab 目录**只保留最近 10 张**（`MAX_SHOT_FILES = 10`，png/jpeg/webp **三种格式一起算**），
  超出淘汰最旧；**关闭该 tab 时整个目录随页删除**（`rmShotDir`）；
  **启动时清扫** `shots/` 下 mtime 超过 **7 天**的 tab 子目录（`SHOT_DIR_MAX_AGE_MS`），
  并顺带清扫顶层 0.1.5 遗留的平铺旧文件。**所以截图不是永久归档**——要留证据请自行复制出去
  （`DSH_AB_EVIDENCE_DIR=<dir>` 可让 `host-wiring` 把验收截图复制出来）。

## 环境支持矩阵

| 项 | Ubuntu（主力，已实测） | Windows 桌面版 |
|---|---|---|
| Chrome/Chromium | `/usr/bin/google-chrome`（实测）或 `chromium-browser` | 自动探测 `Program Files\Google\Chrome\Application\chrome.exe`（**未实测**） |
| Node | v26.13.1（全局 `WebSocket` 原生可用，实测） | 需 Node ≥ 22（全局 WebSocket）；**未实测** |
| 无头模式 | 默认 `headless: true`（实测通过） | 默认同上；Electron 内嵌宿主下同样走外部 Chrome 进程（**未实测**） |
| 右侧栏 | `sidebarRight` 公开服务（**已在 3082 加载**；自动展开由 client bundle 测试覆盖） | 未实测 |
| **0.2.0 新增部分**（多标签 / 网络 / 上传 / 弹窗 / 拖拽 / 历史） | **已实测**（`host-wiring` 自建站点 + `--headless=new`） | **全部未实测**：候选 Chrome 路径、`--no-sandbox` 分支、桌面版加载均未核实 |
| **headed 模式**（`headless: false`） | **未实测**（全部用例跑 `--headless=new`） | 未实测 |

## 配置（profile `cordis.patch.yml` / `$DSH_HOME/settings.yaml`）

```yaml
dsh-agent-browser:
  chromePath: ''                       # 空 = 自动探测（$DSH_BROWSER_CHROME → google-chrome → chromium-browser → …）
  profileDir: '~/.dsh/agent-browser-profile'
  dataDir: ''                          # 空 = <profileDir>/../agent-browser（截图落这里）
  headless: true
  windowWidth: 1280
  windowHeight: 900
  navigationTimeoutMs: 20000
  actionTimeoutMs: 15000
  launchTimeoutMs: 20000
  maxVisibleTextChars: 4000            # 快照可见文本上限
  maxElements: 150                     # 快照可交互元素上限
  dialogAutoDismissMs: 2000            # 弹窗兜底：多少毫秒无人处理就自动 dismiss；0 = 关闭兜底
  maxTabs: 8                           # 页面上限，缺省 8，越界钳到 [1, 16]
  shareCredentials: false              # 只有显式 true，browser_login 才读环境变量里的密码
  usernameEnv: 'DSH_BROWSER_USERNAME'
  passwordEnv: 'DSH_BROWSER_PASSWORD'
  extraChromeArgs: []
```

### `dialogAutoDismissMs` 各档行为与代价

| 档位 | 行为 | 代价 |
|---|---|---|
| **缺省 `2000`** | 弹窗到达后 2s 无人处理 → 自动 **dismiss** 并留痕、计数 | 2s 内页面被阻塞（同步弹窗会卡渲染）；用户来不及手动处理就被 dismiss |
| **`0`** | **关闭兜底**：永不自动 dismiss | 弹窗会一直挂着**阻塞该页渲染**，直到 Agent 显式 `browser_dialog` 处理；**0 不会回落到默认 2000** |
| **`1..60000`** | 按设定毫秒数兜底 | 调大 = 给用户/Agent 更多手动处理时间，但阻塞更久；调小 = 更快放行，但可能抢在人工处理前 |
| **越界值** | 负数/非数字 → 回落缺省 `2000`；`>60000` → 钳到 `60000` | — |

**永不自动 accept、永不自动为 prompt 填文本**（只 dismiss）。浏览器原生 UI（打印、下载确认）
与 `beforeunload` 不在 CDP 处理范围。两个单测钉住 `8000` 与 `0` 两档
（`test/host-wiring.test.mjs:452` / `:499`）。

### 其它配置项

- **`maxTabs`**：缺省 `8`，钳到 `[1, 16]`。超限先自动关「最旧的非 active owned 页」；
  **foreign 页（页面行为打开的）永不进自动回收候选**，关不动就报 `TAB_LIMIT_REACHED` 并列出清单。
- **`shareCredentials`**：默认 `false`。**只有显式 `true`**，`browser_login` 才从环境变量读密码；
  关闭时拒绝并指向该开关。读到的值只进 `Input.insertText`，**不进日志、不进返回值、不进状态**。
- **`usernameEnv` / `passwordEnv`**：缺省 `DSH_BROWSER_USERNAME` / `DSH_BROWSER_PASSWORD`。
  变量缺失时**点名缺哪个**，且**不回显值**。
- **`dataDir`**：缺省 `<profileDir>/../agent-browser`，截图落这里。

开凭据共享时的启动方式（值不落盘、不入库）：

```bash
DSH_BROWSER_USERNAME='…' DSH_BROWSER_PASSWORD='…' systemctl --user restart dsh-web   # 需用户同意
```

## 三条纪律（Agent 用本插件时必须遵守）

这三条不是建议，是行为约束。**工具描述里各带一句摘要，这里是全文。**

1. **失败不得偷换工具或表面绕过。** **本会话可能同时挂着两套浏览器工具**——本插件这一套
   （`browser_*` 系列），和一份外部 MCP 浏览器工具集（`mcp__playwright__*`）。
   本插件失败后**不得**改用另一套重试同一动作 —— 那只是换了个执行器，
   问题原样保留，还会让「到底哪条链路坏了」永远查不清。必须报告失败原因并等指示。
   标记为不可重试的错误（`SNAPSHOT_STALE` / `NO_SNAPSHOT_YET` / `HISTORY_EDGE` / `DIALOG_NONE` /
   `TAB_NOT_OWNED`）**不得以任何方式绕过**。
   > 工具描述侧的措辞已收紧到可自识别「同时挂着两套」；**但完整工具名只写在本 README/CHANGELOG**——
   > `build.mjs` 的依赖门禁禁止 lib 产物里出现被禁依赖名的引号字符串，且**不许改窄门禁**。
2. **验证码、登录、密钥交还给人完成。** 遇到验证码、扫码、密钥、密码页，交还用户人工处理；
   **不得**在对话里索要凭据、**不得**经变量/工具参数/环境变量传递凭据、**不得**把凭据内容截图回传。
   `browser_login` 是唯一凭据通道，且默认关闭（`shareCredentials=false`）。
3. **结果不确定时先观察，不重放变更。** 不确定就先 `browser_snapshot` / `browser_screenshot` /
   `browser_console` 观察再决定；**不重放变更类动作**（`click`/`fill`/`press` 超时或结果不明时不得盲目重试）。
   不确定点击是否生效时，先读页面状态。

## 快照守卫（为什么 click 会突然报「快照已失效」）

`browser_snapshot` 返回 `snapshotId` / `docEpoch` / `tabKey`。这是**有意的行为收紧**：
`browser_click` / `browser_fill` / `browser_hover` / `browser_drag` / `browser_upload`
要求「**该页快照过**」。

| 你怎么调 | 结果 |
|---|---|
| **不传** `snapshotId`，该页**从未快照** | 拒绝 `NO_SNAPSHOT_YET` |
| **不传** `snapshotId`，上次快照后**导航过**或 id 过期 | 拒绝 `SNAPSHOT_STALE` |
| **传对** `snapshotId`（最近一次且文档未变） | 放行，返回带 `snapshotVerified: true` |
| 传过期 / 错页的 `snapshotId` | 拒绝 `SNAPSHOT_STALE`（格式解析失败也归到这一条，不另立错误码） |

失效判据是 `docEpoch` + 最近快照序号，**不是 URL**（SPA 会改 URL 但 DOM 可能没变，URL 相同也不代表 DOM 没变）。
这两个错误码都标了「不可重试」：正确动作是**重新 `browser_snapshot`**，不是拿原参数再试一次。

### `browser_login` 不受这道守卫约束

`browser_login` **没有 `snapshotId` 参数**，所以「不先快照直接登录」是**受支持用法**（实测 `ok=true`）。
但要注意：login 内部的 `page.snapshot()` **不登记**为会话最新快照，所以**登录后直接 `browser_click`
会得 `NO_SNAPSHOT_YET`——这是预期行为，不是缺陷**。防护来自「**模型自己刚看过**」，不是「工具内部刚看过」。

**正确用法：登录后先 `browser_snapshot`，再交互。**

### 为什么不改成「内部自动重快照」

内部重快照**不会让模型手里的旧选择器变新**，它只刷新页面状态；
模型仍可能拿着**指向别的元素**的选择器来点——守卫拦得住「文档变了」，拦不住「模型记错了」。
把守卫挪进工具内部，等于把「模型是否真的看过这一页」这个信号抹掉，
换来的只是一次**看起来更顺、实际更危险**的放行。**防护来自「模型自己刚看过」。**

## 行为收紧声明（0.2.0）

以下调用从 0.1.5 的**放行**变为**拒绝**，属有意收紧：

| 调用 | 0.1.5 | 0.2.0 |
|---|---|---|
| `browser_open` 后不快照直接 `browser_click` / `browser_fill` | 放行 | 拒绝（`NO_SNAPSHOT_YET`） |
| 页面导航后不重新快照就 `browser_click` / `browser_fill` | 放行（常静默点错元素） | 拒绝（`SNAPSHOT_STALE`） |
| 传了过期 `snapshotId` | —（无此参数） | 拒绝（`SNAPSHOT_STALE`） |

**`tabKey` 不再回收（行为变更）**：一次浏览器运行内**单调增**。0.1.5 关闭页会回收号码，
导致 Agent 手里捏着的 `tab: 't1'` 在 t1 关掉后**静默指到另一张页**。现在 t1 关掉后新页叫 t2，
过期引用直接报 `TAB_NOT_FOUND` 而不是打错页。整台浏览器关掉重开时计数器归零。

**未收紧的部分（向后兼容）**：零参数的 `browser_screenshot` 行为不变（视口 PNG）；
`browser_click`/`browser_fill` 不传 `snapshotId` 时参数签名不变；既有 8 个工具的参数只增不改；
所有业务方法的 `tab` 都是**最后一个可选参数**，不传 = 作用于活动页。

## 开发与测试

```bash
cd dsh-plugins-public/dsh-agent-browser
npm install          # 只装 devDependencies（esbuild/typescript/@types/react/@deepseek-ai/cordis）
node build.mjs       # Host(ESM) + Client(非 ESM，__ModuleLoader__) + 产物/版本/依赖门禁 + typecheck
node test/unit-core.test.mjs            # 纯逻辑 + 产物契约（不启浏览器）—— 52 项
node test/host-wiring.test.mjs          # 假 cordis ctx：真注册 3 路由 + 18 工具并驱动浏览器 —— 75 项
node test/login-persistence.test.mjs    # 持久 profile 复用登录态 + 环境变量凭据登录 —— 8 项
node test/client-bundle.test.mjs        # 加载真实 lib/client.js：页签注册 + 自动展开 + 降级 —— 34 项
node test/live-9500.test.mjs            # 打 9500 真实登录页（截图/快照/填表/按钮可点）
pnpm check                               # = build.mjs + unit-core
```

当前计数：**unit 53 / wiring 77 / client-bundle 34 / login 8**；`live-9500` 打真实 9500 站点。
（计数变更：`host-wiring` 0.2.0 发版时 **75** → 现 **77**；`unit-core` **52** → 现 **53**，
④⑤⑥ 与 URL 脱敏词表各新增用例。`client-bundle` 34、`login-persistence` 8 未变。）

测试全部**自带临时 profile**（`mkdtemp`，用完即删），**不碰 `~/.dsh/agent-browser-profile`**。
`DSH_AB_EVIDENCE_DIR=<dir>` 可让 `host-wiring` 把验收截图复制出来（本仓证据在 `docs/测试/evidence/`）。

`host-wiring` 除 9500 真实页外，还会拉起 `test/helpers/test-site.mjs` 的自建站点跑三批新能力
（`/dialog` `/console` `/drag` `/tall` `/delay` 等 fixture）；`unit-core` 覆盖环形缓冲、快照守卫、
弹窗兜底时序、工具名门禁（18 个）与三条纪律文案等纯逻辑；`client-bundle` 第 7 节覆盖
**降级路径「不比旧版差」**的 3 条用例（不只是「不报错」）。

> **`host-wiring` 存在未定性失败**：「同步 alert 自动 dismiss」用例偶发
> `Input.dispatchMouseEvent: 超时 15000ms`。**与 0.2.0 两处改动无关（B/C 两臂证伪）**，
> 无探针基础率约 **3.5%（4/115）**，**根因未定性**。
> 四臂实验只证伪了两个 0.2.0 归因，**没有证明它是环境抖动**；
> 失败时整套件 exit 1，**不要当「重跑即可」略过**。
> 若稳定复现，请连同负载快照与复现步骤一起报。

## 3082 安装与验证

- 0.1.1 已通过官方 CLI 安装到 web profile，并重启 `dsh-web` 加载。
- 9500 真实登录：admin 登录成功进入 `/skills?tab=terminal`，截图保存在 `docs/测试/evidence/9500-login-success.png`。
- `browser_close` 后再次 `browser_open` 仍复用登录态；DSH 重启后同样保持。
- 右侧栏 `agent-browser` 自动展开由 client bundle 测试与实际 `browser_*` 调用触发；未在 Windows 桌面实测。
- **安装只走 CLI**：`cd ../deepseek-harness && DSH_HOME=~/.dsh pnpm dsh plugin --profile web add <abs>/<tgz>`。
  装完必须 `readlink -f ~/.dsh/profiles/web/node_modules/dsh-agent-browser` 解析软链、
  对**实体**核版本 + 一个本次独有的构建字符串；**重打包必升版本号**（同版本 repack 会被 pnpm
  判「已最新」不重解压，残留缺 `lib/` 的旧布局 → 启动即 `ERR_MODULE_NOT_FOUND`）。

## 设计要点（为什么这样做）

- **CDP + 持久 profile**：`--remote-debugging-port=0` 让内核挑端口，读 `<profile>/DevToolsActivePort`
  拿真实端口与 browser ws 地址，不写死端口。一个 browser 级 ws + `Target.attachToTarget(flatten)`
  管所有 target，页面命令都带 `sessionId`。
- **关闭顺序有坑**：必须先用 `Browser.close` 让 Chrome 走正常退出（cookie/localStorage 落盘），
  再兜底 SIGTERM/SIGKILL。直接 kill 会丢 cookie —— 实测同一 profile 重启后 localStorage 在、
  cookie 没了，登录态等于白搭（`test/login-persistence.test.mjs` 就是这条的回归测试）。
- **真实输入事件**：点击用 `Input.dispatchMouseEvent`（滚动到中心后按下/抬起），填写用
  `Input.insertText`（先聚焦并全选），按键用 `Input.dispatchKeyEvent`。React/Vue 受控组件都认。
- **快照自带选择器**：注入页内脚本统一生成唯一 CSS 选择器（id → data-testid → name → nth-of-type 路径），
  模型拿到即可直接 `browser_click` / `browser_fill`，不用二次猜。
- **密码永不回显**：快照里 `type=password` 的 value 恒为 `***`；`browser_fill` 只回报长度；
  `browser_login` 只回报「填过了」。
- **不写 `inject` 的客户端服务用 `ctx.get()` 防御式取**：宿主缺 `sidebarRight` 时插件仍要能加载，
  否则「降级提示」本身无处显示。

## 判据纠偏：「grep 不到 ≠ 没人用」

`dsh-agent-presets/CHANGELOG.md`（2026-12-06 条目）记着删除
`skills/agent-conduct/references/browser.md` 时的判据是：

```
grep -rl 'tool-browser\|dsh-agent-browser' presets/*/agent.cordis.yml   # 零命中 → 「全仓无人挂浏览器工具」
```

**这条判据查错了地方，结论不成立。** 本插件实际是经 **overlay**
（`~/.dsh/profiles/web/package.json` 的依赖 + `cordis.patch.yml`）发给**全部 18 个角色**的，
根本不经过 `presets/*/agent.cordis.yml`。同仓
`dsh-agent-presets/docs/工程活动工艺全流程/设计/系统数学模型.md`（约 1265 行）自己就写着
「全部 18 个…第三方 bundle 面板工具约 70+（…browser…）」。

**教训**：判断「某个工具/能力有没有人用」，**不能只对某一类挂载点做 grep**。
正确判据应当是二选一（最好两个都做）：

1. **查 overlay**：`~/.dsh/profiles/<profile>/package.json` 的依赖项 + `cordis.patch.yml`；
2. **实测会话工具清单**：起一个真实会话，把宿主实际下发的 `tools[]` 名字列出来数。

只 grep 单一挂载点得到零命中，**只能证明「那条路径上没挂」，不能证明「没人用」**。
（本条只纠正判据方法；`dsh-agent-presets` 仓的 CHANGELOG 原文是历史台账，**不改**。）

## 文档

- 需求：[`docs/需求/BRD-001-agent-browser.md`](docs/需求/BRD-001-agent-browser.md)
- 设计：[`docs/设计/SAD-001-agent-browser.md`](docs/设计/SAD-001-agent-browser.md)
- 验收：[`docs/测试/FTR-20261128-agent-browser-验收.md`](docs/测试/FTR-20261128-agent-browser-验收.md)
- 变更：[`CHANGELOG.md`](CHANGELOG.md)
