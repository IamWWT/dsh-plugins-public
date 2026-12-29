# CHANGELOG — dsh-agent-browser

## 0.2.4 — 2026-12-10 修复：空闲轮询被 500ms 基线钉住

0.2.3 把「自动展开」观察者改成 `IDLE_POLL_MS = 3000` 订阅，但 `effectiveInterval()`
仍以 `PANEL_POLL_MS`（500）为初值再取 min，所以只有观察者一个订阅者时算出的节奏
还是 500ms。DevTools 实测：刷新一个未打开任何面板的页面，12 秒内
`/api/agent-browser.state` 打了 **24 次（502ms 间隔）**——降频实际上没生效。

修复：初值改 `Number.POSITIVE_INFINITY`，无订阅者时显式回落到 `IDLE_POLL_MS`；
面板订阅者（500ms）加入后仍按最小值取到 500ms，退订后回到 3s。
补了三条假时钟回归断言（单空闲 9s=3 次、面板加入 2s=4 次、面板退订 3s=1 次），
`client-poll.test.mjs` 9/9 通过。

## 0.2.3 — 2026-12-10 性能：空闲轮询降频 + 面板按状态指纹去重

> 起因：用户报「3082 白屏、F12 一直刷 `/api/agent-browser.state`」。**白屏本身与插件无关**
> （真因是 systemd-oomd 在 13:55–14:03 因整机内存压力连环杀进程，dsh-web 被 SIGKILL 后重启；
> 证据见 `.workbuddy/memory/2026-12-10.md`）。但这次排查暴露了本插件两个真实的**常驻开销**，
> 本节只改这两处，不改任何工具行为、不动宿主契约。

### 1. 空闲时不再 500ms 打宿主

`entry` 的「自动展开」观察者在 `apply` 时订阅共享轮询器，而轮询器只有一档节奏
（`PANEL_POLL_MS=500`）——**结果是与面板在不在屏幕上无关，每个打开的 DSH 标签页常驻 2 次/秒**
打 `/api/agent-browser.state`。浏览器从没启动过也照打，机器吃紧时这类噪音还会盖住真正的故障信号。

| # | 改动 | 位置 |
|---|---|---|
| 1 | 订阅者各自带 `interval`，共享轮询器取**最小值**；订阅/退订时立刻重排定时器 | `src/client/poll.ts` |
| 2 | 新增 `IDLE_POLL_MS = 3000`；观察者用它订阅，面板仍用 `PANEL_POLL_MS` | `src/shared/constants.ts`、`src/client/entry.ts` |
| 3 | 间隔下限 `MIN_INTERVAL_MS = 100`（0/负数/NaN 一律退回面板节奏，不做忙等） | `src/client/poll.ts` |

为什么 3s 不影响功能：自动展开的判据是 `busy>0 || activeAt` 在 `ACTIVITY_GRACE_MS`（8s）内，
3s 的发现延迟仍在宽限期内；而**面板一旦挂上屏幕，它的 500ms 会把共享节奏压回 500ms**，
关掉面板自动回落 3s——不需要任何额外的「谁在看」判断。

### 2. 面板只在画面真的变了才重渲染

原来每收到一次快照就 `setState`，面板开着就 500ms 重绘一次（React 重渲染 + 布局），
浏览器放着不动时是纯白烧的 CPU。新增 `stateKey()` 指纹（运行态/URL/标题/截图代数/最近动作/
最近错误/活动页/页签清单），相同就跳过 `setState`（React 对同引用直接 bail out）。
`轮询 N` 读数改用 ref：它只在有实际渲染时更新，`window.__dshAgentBrowserPanel.polls` 仍逐次自增，
自检面口径不变。

### 3. 门禁

- 新增 `test/client-poll.test.mjs`（6 项，假时钟）：最小间隔生效、快订阅者退订后回落、
  全部退订即停且无残留定时器、非法间隔退回 500ms、缺省等于面板节奏。
- `test/client-bundle.test.mjs` 两处按新节奏校准：退避断言把 3000 一并剔除；「等待期轮询没停」
  由「1.6s/≥2 次」改为「4s/≥1 次」（口径仍是「没停」，不是「变慢」）。
- 全量：unit-core 53 项 + client-poll 6 项 + client-bundle 34 项，`build.mjs` 版本/schema/工具名门禁通过。

### 4. 未做（有意）

- 没有给空闲 Chrome 加自动关闭：那是行为变更（会丢页面状态），需要单独裁量，不在本节。
- 没有改宿主 `/api/agent-browser.state` 的响应结构，旧面板与新面板互操作不变。

## 0.2.2 — 2026-12-10 故障修复：0.2.0 起的 `...TAB_PARAM` 展开错误导致插件不激活

> **这是一次恢复，不是迭代**：0.2.0/0.2.1 装入后 dsh-web 重启，`dsh-agent-browser` 的
> entry **没有激活**，会话里 `browser_*` 工具数从 8（0.1.5）**掉到 0**——比重启前更差。
> 本节只修这一件事，不做其它改动。

### 1. 现象与根因

`~/.dsh/logs/dsh-web.out.log`：

```
dsh: warning: 1 entry did not activate
dsh-agent-browser (dsh-agent-browser): JsonSchemaError: unsupported JSON schema:
           parameters.type must be a value schema object
    at defineTool (@deepseek-ai/dsh-tools/lib/index.js:848)
    at registerTools (dsh-agent-browser/lib/index.js:3075)
```

`src/host/tools.ts` 里共用的 `tab` 参数值 schema 常量 `TAB_PARAM` 本身是**单个参数的定义**
（`{ type: 'string', description: … }`），但 16 处工具定义写成了 `...TAB_PARAM`——
把它**摊开**进了 `parameters`。于是每个工具的参数表变成：

```js
{ url: { type: 'string', required: true, … }, type: 'string', description: '可选：目标页面短 id…' }
```

宿主 `defineTool → parameterSchemaSpecToJsonSchema → compilePropertyMap` 把 `parameters`
当「参数名 → 值 schema」的 map 逐条校验，撞上 `type`（值是字符串、不是 record）即抛错，
**整个 entry 激活失败**。两个并发症状：顶层冒出 `type`/`description` 两个野键，
**同时真正的 `tab` 参数根本不存在**（文档却承诺「除 browser_close 外每个工具都带可选 tab」）。

`16 = 18 − browser_close − browser_tabs`（这两个本来就没有共用 `tab` 参数）。

### 2. 修法

| # | 改动 | 位置 |
|---|---|---|
| 1 | `...TAB_PARAM` → `tab: TAB_PARAM`，16 处 | `src/host/tools.ts` |
| 2 | `TAB_PARAM` 文档注释写明「必须嵌套、绝不能摊开」并记下这次事故 | 同上 |
| 3 | 新增 schema 门禁：本地照抄宿主校验规则，逐条验 18 个工具的参数表 | `test/host-wiring.test.mjs` |
| 4 | 新增回归钉子：`tab` 必须是嵌套定义；参数表任何值都必须是对象 | 同上 |

**没有引入任何转换层**：宿主要要的**就是**「参数名 → 值 schema」的 map，我们的写法本来是对的，
错的是展开语法。另写一个 `toJsonSchema` 只会把正确的 map 弄坏（真 JSON Schema 传进
`compilePropertyMap` 会得到**一模一样**的报错），也违反仓规「不写兼容垫片」。

### 3. 为什么 77 项全绿却没测出来

`test/host-wiring.test.mjs` 的桩 ctx 拿到的是**恒等** `defineTool`（宿主包在测试环境里
解析不到，`loadDefineTool()` 走 catch 兜底），因此**从不校验 schema**。
新加的两条断言自己承担校验职责，不依赖桩的宽容：

- 照抄宿主 `compileValueSchema`/`compilePropertyMap` 的规则（允许的 type、每类 type 允许的键、
  `required` 出现时必须为 `true`、`object` 必须显式 `additionalProperties`），递归验 18 个工具；
- 断言 16 个业务工具的 `tab` 是合法嵌套参数，且参数表里没有任何「值不是对象」的键。

**红绿反证**：把 16 处临时改回 `...TAB_PARAM` → 两条同时变红（`host-wiring` 退出码 1，
报 `browser_open.parameters.type must be a value schema object（实际是 string）`等 32 条）；
改回 `tab: TAB_PARAM` → 79 项全绿。

### 4. 计数变化

| 套件 | 0.2.1 | 0.2.2 | 说明 |
|---|---|---|---|
| `pnpm check`（unit） | 53 | **53** | 无变化 |
| 工具名门禁 | 18 | **18** | 无变化 |
| `host-wiring` | 77 | **79** | +2 条 schema 门禁 |
| `client-bundle` | 34 | **34** | 无变化 |
| `login-persistence` | 8 | **8** | 无变化 |
| `live-9500` | 通过 | **通过** | 无变化 |

### 5. 未核实

- **激活已在运行实例上验证（2026-12-10 08:57:20 重启；本条在条目撰写时记「未验」，
  发布收尾时更正）**：journal 无 `did not activate` / `resume failed` / `JsonSchemaError`，
  启动日志有 `[dsh-agent-browser] host ready v0.2.2：18 个工具、3 条路由`，
  会话里 `browser_*` 工具数 **18**，12 项运行时验收全过
  （详见 `release/dsh-agent-browser/0.2.2/MANIFEST.txt`）。
- 0.2.0/0.2.1 的这处展开错误在**其它形态**下是否也会炸（例如宿主换成不校验 schema 的版本）未测。

## 0.2.1 — 2026-12-10 发版前纠偏（脱敏词表漏项 + 注释与代码相反 + 纪律覆盖不全 + 文档自相矛盾）
## 0.2.1 — 2026-12-10 发版前纠偏（脱敏词表漏项 + 注释与代码相反 + 纪律覆盖不全 + 文档自相矛盾）

> **为什么是 0.2.1，而不是把 0.2.0 重打一次包**：0.2.0 的 tgz 已经交给用户，里面带着
> **与代码相反的注释**和**四处自相矛盾的文档**——包里带错话，等于把错话发出去。
> 仓规「重打包必升版本号」+「发版记录不回填」⇒ 原地升 **0.2.1**；
> **0.2.0 条目连同它的计数（52 / 75）原样保留**，本节只记 0.2.1 实际改了什么。
>
> **本版无新增工具、无行为收紧**，工具数仍 **18**；唯一对外可见的行为变化是
> **URL 脱敏命中面变宽**（§1），以及两个工具的描述文案变准（§3、§4）。

### 1. URL 脱敏词表补齐（`src/host/redact.ts`，安全相关）

0.2.0 的 `SENSITIVE_KEY` 只有「键名自身以凭据词收尾」一支，两类**真实存在的凭据键漏网**：

| 漏网形态 | 例子 | 0.2.1 怎么处理 |
|---|---|---|
| 凭据类词 + `id` 收尾 | `sessionId` / `session_id` / `sessionid` / `accessId` | 新增**乙支** `(session\|auth\|access\|refresh\|api\|ticket\|nonce)[_-]?id` |
| 甲支词表里没有的凭据词 | `ticket` / `nonce` / `verifier`（PKCE 的 `code_verifier`）/ `assertion` / `jwt` | 甲支词表补这五个 |

**刻意不打码的两项（写进注释与 README，不当缺陷修回去）**：

- **不加裸 `id$`**：`uuid`、`oid` 都以 `id` 收尾，加了会把语义无关的键一并打码 ⇒
  乙支因此限定**前缀必须是凭据类词**，而不是「任何词 + id」。
- **`client_id` / `clientId` 不打码**：OAuth 规范里它是**公开标识**不是凭据
  （配套的 `client_secret` 已被甲支 `secret` 覆盖）。打码会让排障时看不出是哪个应用在调，
  是净损失 ⇒ 乙支的凭据词表里**没有** `client`。

**残余风险（如实说，且正反两向都有断言）**：复数形态 `tokens` / `secrets` / `credentials` /
`sessions` / `keys` 以 `s` 收尾、过不了 `$` 锚，**现状不脱敏**（要覆盖只需把 `$` 改成 `s?$`，
一字符改动，代价是匹配面变宽，故未做）；词表外键名（`state` / `redirect_uri` / `scope` /
`expires_in` …）原样通过，其中 `state` 是防 CSRF 的随机串、**刻意保留**。
**为什么反例和正例一样重要**：只加正例的改动看不出「过宽」，是不可回退的。

### 2. `redact.ts` 文件头注释与正则相反（安全相关，评审必修项）

旧注释写「键名用『以敏感词结尾』匹配（`accessToken` 命中、**`authToken` 不命中**）」——
**与代码相反**：`authToken` 以 `token` 收尾，`/i` 忽略大小写下**一直命中**。
留着这句的危害不是「注释不好看」：读它的人会以为 `authToken` 是已知漏网点，
从而**不会去查真正漏网的那两类**（§1）。现在按**甲乙两支**分别说明匹配规则，
并把 §1 的四条残余风险逐条写实；每条都是拿真正则跑出来的，不是推测。

### 3. `browser_network` 工具描述与脱敏实现对齐（`src/host/tools.ts`）

描述里的词表停在**旧十词**，比 `SENSITIVE_KEY` 窄：漏了 §1 新增的五个词与「凭据词 + id」那一支。
工具描述会进 `lib` 产物、**直接进模型上下文**，过时一句就是本插件第三次出现「文档与代码不齐」。
现在两处同向，并如实写出边界（复数与词表外键名不脱敏、`client_id` 刻意不打码）。
**改词表时两处必须一起改**——这句话已钉在代码注释里。

### 4. 纪律摘要覆盖 4/6 → **6/6**（SAD-001 §D.9）

设计 spec 点名 **6** 个位置要带「纪律①失败不得偷换工具」摘要，0.2.0 实际只有 **4** 个：
**`browser_press` 与 `browser_network` 漏了**。两者都补上同一份 `DISCIPLINE_SUMMARY`。
`host-wiring` 新增用例**钉死这 6 个工具名**，下次再漏当场红，而不是等评审逐字读 spec 才发现。

### 5. `tabKey` 不回收补断言（对外承诺此前没有用例）

0.2.0 把「`tabKey` 单调增、不回收」写成**行为变更**对外声明，但当时只有
「关不存在的 key 报 `TAB_NOT_FOUND`」——那条测的是**参数校验**，不是**不回收**。
现补一条：关掉一个 key 之后连续新建两页，断言三者互不相同、数值单调递增、
旧 key 再关仍报 `TAB_NOT_FOUND`，且用例结束回到开跑前的页面集合。
实测序列（`host-wiring` 日志原样）：`既有=["t1"] 关掉=t4 之后新建=t5/t6`。

### 6. 0.2.0 包内文档自相矛盾四处（不改代码，改的是发出去的话）

| # | 矛盾 | 0.2.1 处理 |
|---|---|---|
| 1 | `CHANGELOG.md` 的 `# CHANGELOG` 标题卡在文件**中部**（0.1.1 与 0.1.2 之间） | 提到第 1 行，标题补插件名 |
| 2 | 版本顺序混乱：0.1.5 → 0.1.3 → 0.1.4 → 0.1.2 → …，0.2.0 反而在最后 | 改为**倒序**：0.2.0 → 0.1.5 → … → 0.1.0 |
| 3 | 0.1.1 条目里有一条孤立残片 ` — dsh-agent-browser`（标题被截断的残留） | 删除 |
| 4 | 把未定性失败写成「属环境抖动非逻辑回归，**重跑即可**」 | 降级为「与 0.2.0 两处改动无关（B/C 两臂证伪）、无探针基础率约 3.5%（4/115）、**根因未定性**」，并写明**失败时整套件 exit 1，不可当重跑略过**；README 同步改 |

### 7. README 补齐边界与实时计数

- 新增「URL 脱敏边界」小节：甲乙两支规则 + 上面四条残余风险，与 `redact.ts` 注释同源。
- 新增「截图按 tab 分目录」说明：`<dataDir>/shots/<tabKey>/`、每页留最近 `10` 张、
  关页删目录、7 天清扫。
- 路由表补 `activeTab` / `tabs[]` 与 `screenshot?tab=<tabKey>`；测试计数改为**实测值**并附变更说明。

### 验证（本机实测；退出码、产物字节数与 sha256 登记在**仓库侧**的
`dsh-plugins-public/release/dsh-agent-browser/0.2.1/`，**不随本包发布**，故本文不写死这些数字）

`pnpm check` **exit 0**（unit **53**）· `host-wiring` **0**（**77**）· `client-bundle` **0**（**34**）·
`login-persistence` **0**（**8**）· `live-9500` **0** · `typecheck` **0**。
两道依赖门禁**未放宽**：产物 `lib/index.js` 里 `mcp__playwright__` 命中 **0**；
`build.mjs` 禁词表 `playwright` / `browser-use-skill` / `bsk` 三项一个没删。

**未验证（单独标出，不含在上面的绿里）**：

- **Windows 桌面版全程未实测**（沿用既有边界）。
- **重启后的运行时生效未验收**：本版只装进 web profile 并通过第六处静态/产物核对，
  **dsh-web 未重启**，运行实例仍是旧模块图。「装上了」不等于「生效了」。
- §1 的脱敏 widening 只在**单测与产物字符串**层面验证，**没有**在真实登录流程里抓包复验。

## 0.2.0 — 2026-12-09 三批能力合并发版（暴露面补齐 + 网络/上传 + 多标签）

> 本次把已完成的**三批**改造合并为一次发版，避免三次重启。工具数 **8 → 18**，
> 全部 18 个工具都接受可选 `tab`（不传 = 活动页，与 0.1.5 单页行为等价）。
> 本节原为「未发布 — 0.2.0 第 1 批」，发版时原地升为正式条目。

设计依据：[`docs/设计/SAD-001-agent-browser.md`](docs/设计/SAD-001-agent-browser.md) v0.2.0 增量章节 §D.1–D.9。

### 第 2 批：网络与上传（8 → 17）

| 工具 | 作用 | 关键边界 |
|---|---|---|
| `browser_network` | 网络事件环形缓冲（300 条/tab），接 `Network.enable` / `responseReceived` / `loadingFailed` | **不返回响应体与 response header**（工具描述如实写明） |
| `browser_upload` | 文件输入赋值，走 `DOM.setFileInputFiles` | **宿主无法验证授权**，工具描述如实写明，不假装能验证 |

### 第 3 批：多标签（17 → 18）

| 工具 | 作用 | 关键边界 |
|---|---|---|
| `browser_tabs` | `list` / `switch` / `new` / `close` | `close` **只关 owned 页**；foreign（`window.open` / `target=_blank`）一律拒绝（`TAB_NOT_OWNED`，不可逆误伤） |

- `maxTabs`（缺省 8，钳 `[1,16]`）超限先自动关「最旧的非 active owned 页」；关不动报
  `TAB_LIMIT_REACHED` 并列出清单。**foreign 页永不进自动回收候选。**
- 页面表 `pages: Map<tabKey, TabRecord>` + `activeTabKey`；状态新增 `activeTab` 与 `tabs[]`
  （**加法扩展**，旧面板照常工作）。

### 行为变更（**显眼声明，别当 bug 修回去**）

- **`tabKey` 不再回收**：一次浏览器运行内**单调增**。0.1.5 关闭页会回收号码，
  导致 Agent 手里捏着的 `tab: 't1'` 在 t1 关掉后**静默指到另一张页**；现在 t1 关掉后新页叫 t2，
  过期引用直接报 `TAB_NOT_FOUND` 而不是打错页。整台浏览器关掉重开时计数器归零。
  **以代码为准**（`nextTabKey()` 只增不减）。
- **后台页截图会激活该页到 Chrome 前台**：`--headless=new` 下非前台标签页**不产生表面**，
  `fromSurface:true` 的截图会**卡满 15s 超时**，故 `screenshot()` / `tabSwitch()` 前调
  `Target.activateTarget`。代价：**headed 模式下会抢用户视野**；`activeTabKey` 不变（有用例钉死），
  但 Chrome 前台会变。这是**有意识的取舍，不是 bug**——不这么做就是随机 15s 截图超时。
- **tab 关闭是轮询对账、不是事件**：这台 Chrome **根本不发** `Target.targetClosed`
  （`Target.closeTarget` 与页面 `window.close()` 都不发），所以 `tabs[]` 的消失靠被动刷新对账，
  最长有 **~1.5s 延迟**。**平台事实，不是实现偷懒。**
- **`browser_login` 不受快照守卫约束**：它没有 `snapshotId` 参数，「不先快照直接登录」是
  **受支持用法**（实测 `ok=true`）。但 login 内部的 `page.snapshot()` **不登记**为会话最新快照，
  所以登录后直接 `browser_click` 得 `NO_SNAPSHOT_YET`——**预期行为，不是缺陷**。
  防护来自「**模型自己刚看过**」。**不改成内部自动重快照**：内部重快照不会让模型手里的
  旧选择器变新，它只刷新页面状态；模型仍可能拿着指向别的元素的选择器来点。

### 修掉的缺陷

- **页面弹 `alert/confirm/prompt` 不再整页干等到超时**（本批最高优先）。现状是页面一弹窗，
  该页渲染线程被挂起，之后**所有** CDP 命令都阻塞到超时。现在订阅 `Page.javascriptDialogOpening`
  （本仓第一次使用 `CdpConnection.on()`），弹窗到达即记录并起 `dialogAutoDismissMs`（默认 2000ms，
  **0 = 关闭兜底**）定时；超时无人处理则自动 **dismiss** 并写一条 console 留痕。
  **永不自动 accept、永不自动为 prompt 填文本**——那等于替用户对「删除/提交」类操作签字。
  实测：点同步 `alert` 按钮的 `browser_click` 耗时 2227ms 正常返回（旧行为会一直卡到 `actionTimeoutMs=15000`）。
- **`browser_dialog status` 自身不会卡在弹窗上**：有待处理弹窗时只读本地 `dialogState`，
  不再走 `ensurePage()` 的 `Runtime.evaluate`——「看弹窗状态」恰恰发生在页面被阻塞的那一刻，
  原来那条求值会把状态查询自己也卡死。

### 第 1 批新增 7 个工具（8 → 15）

| 工具 | 作用 | 关键边界 |
|---|---|---|
| `browser_dialog` | 查看/处理 JS 弹窗（status/accept/dismiss） | 原生 UI 与 `beforeunload` 不在 CDP 范围 |
| `browser_console` | 读控制台输出与未捕获异常，含弹窗留痕 | 内存环形缓冲 200 条/页，FIFO，重启即丢 |
| `browser_evaluate` | 页面求值（按值序列化返回） | **纪律级**边界：不得用于提取凭据/cookie/storage/token，宿主不做语义拦截 |
| `browser_hover` | 只发一次 `mouseMoved`，不按下 | 要点击请用 `browser_click` |
| `browser_drag` | moved→pressed→3 次中间 moved→released | **不保证**触发原生 HTML5 拖放；只支持鼠标事件序列的实现 |
| `browser_wait_for_text` | 等可见文本出现，`texts` 用换行分隔多候选 | **超时不抛错**，返回 `found=false` + 文本样本；只查 `body.innerText` |
| `browser_navigate_history` | back/forward/reload（`ignoreCache` 硬刷新） | 越界报 `HISTORY_EDGE`；不在本地缓存历史计数 |

`browser_screenshot` 扩参：`fullPage`（映射 `captureBeyondViewport`）、`selector`（元素级 clip）、
`format: png|jpeg|webp`、`quality`。**零参数调用行为不变**（视口 PNG）；动作后的自动截图恒为视口 PNG。

### 行为收紧（有意，不是回归）

- **快照新鲜度门禁**（ADR-101）：`browser_snapshot` 现在返回 `snapshotId` / `docEpoch` / `tabKey`。
  `browser_click` / `browser_fill` / `browser_hover` / `browser_drag` 接受**可选** `snapshotId`：
  传了就必须是该页最近一次快照且文档代号未变；不传则走导航守卫。
  以下调用从 0.1.5 的**放行**变为**拒绝**：
  - 该页从未快照就 click/fill → `NO_SNAPSHOT_YET`；
  - 上次快照之后页面导航过就 click/fill → `SNAPSHOT_STALE`（原来会静默点错元素）；
  - 传了过期 `snapshotId` → `SNAPSHOT_STALE`。
  失效判据是 `docEpoch` + 最近快照序号，**不是 URL**（SPA 改 URL 但 DOM 未必变，URL 相同也不代表 DOM 没变）。
  两个错误码都标了「不可重试」：正确动作是重新 `browser_snapshot`。

### 构建门禁新增

- `build.mjs` 增加**工具名正则探针**（CMP-插件开发规范 §2.9 / 事故 0003）：断言 `TOOL_NAMES`
  的每个名字都匹配 `^[a-zA-Z0-9_-]+$`，且真的出现在 `lib/index.js` 里。违规工具名会让宿主
  每轮工具清单被 API 判 400、会话直接卡死，现在**构建期就失败**。

### 三条明文纪律（写进 README「三条纪律」与变更类工具描述）

1. 失败**不得偷换工具**：`browser_*` 失败后不得改用 `mcp__playwright__*` 重试同一动作；
   标记不可重试的错误不得以任何方式绕过。
2. **验证码/登录/密钥交还给人**：不在对话里索要凭据、不经变量/参数传递、不回传凭据内容。
3. **不确定先观察、不重放变更**：先 `browser_snapshot`/`browser_screenshot`/`browser_console`，
   不盲目重试 `click`/`fill`/`press`。

### 第 1 批测试（当时计数，收口计数见文末）

- `test/unit-core.test.mjs` 15 → **38 项**：新增环形缓冲淘汰/分页/最新在前/越界、快照守卫全分支、
  弹窗兜底时序纯判据、工具名门禁、三条纪律文案断言。
- `test/host-wiring.test.mjs` 17 → **44 项**：新增第 1 批 7 个工具的端到端断言
  （弹窗自动 dismiss + 显式 dismiss、控制台读取与过滤、求值、悬停、拖拽鼠标序列、
  整页/元素/jpeg/webp 截图与 content-type、等文本命中与超时、历史前进后退重载与越界、快照失效拦截），
  并新增 `test/helpers/test-site.mjs` 五个 fixture（`/dialog` `/console` `/drag` `/tall` `/delay`），
  既有五条路由逐字未动。
- `client-bundle`（26 项）与 `login-persistence`（8 项）、`live-9500` 全部保持通过。

### 实现口径纠偏（与 SAD 文字不一致处，按真实协议实现）

- **SAD 协议差异纠正**：SAD §D.1/ADR-106 初版把 CDP 方法 `Page.handleJavaScriptDialog`
  误写为 `{action: 'dismiss'}`。**真实协议参数是 `accept: boolean`（必填）+ `promptText?: string`。**
  依两条实测反证纠正：
  1. `confirm` → 发 `accept: true`，页面记到 `confirm=true`（证明是 accept 布尔，不是 action 字符串）；
  2. `prompt` → 走 dismiss 分支时返回 `null`，**未代填文本**（证明没有 `promptText` 自动填充）。

  **记这一条的理由**：否则将来有人翻 SAD 初版，会把它当成权威协议引用再写错一遍。
  已按真实协议实现，语义（dismiss）不变。

### 测试（0.2.0 收口计数）

- `unit-core` **52 项**、`host-wiring` **75 项**、`client-bundle` **34 项**、`login-persistence` **8 项**，
  `live-9500` 通过；`pnpm check` 与 `typecheck` 通过。
- 新增 `dialogAutoDismissMs` 两档单测（`host-wiring.test.mjs:452` `8000` / `:499` `0`）。
- `client-bundle` 第 7 节新增 3 条**降级路径「不比旧版差」**用例（不只证明「不报错」）。
- **`host-wiring` 存在未定性失败**：「同步 alert 自动 dismiss」用例偶发
  `Input.dispatchMouseEvent: 超时 15000ms`。**与 0.2.0 两处改动无关（B/C 两臂证伪）**，
  无探针基础率约 **3.5%（4/115）**，**根因未定性**。
  四臂实验只证伪了两个 0.2.0 归因，**没有证明它是环境抖动**；
  失败时整套件 exit 1，**不可当「重跑即可」略过**。

## 0.1.5 — 2026-12-05 右栏服务晚于本插件 apply 时不再误报（0.1.4 两条 toast 的根因）

- **修「页面每次加载弹两条：`Agent 浏览器侧栏不可用` / `打开页签失败`」**：上游 `ui-sidebar-right`
  的 `sidebarRightTabs` 与 `sidebarRight` 是**同一次 apply** 里 provide 的
  （`deepseek-harness/packages/client/ui-sidebar-right/src/client/index.ts:185-186`），而本插件的
  客户端 bundle 常比它先 apply。0.1.4 只有「`sidebarRight` 在、仅注册表缺」这一支会退避重试，
  「两个服务都还没到」这一支**当场放弃** → 页面刚加载就弹第 1 条。
  现在两支共用**同一个**退避预算（20 次，`min(400+n*100, 2000)`，合计 ≈28s），预算耗尽才降级，
  且文案区分「连 `sidebarRight` 都没有」与「有 `sidebarRight`、注册表没到」。
- **不再把「会话面还没挂上」当故障（第 2 条 toast）**：`openTab()` 走上游 `require()`
  （`service.ts:886`，前置条件=当前会话的面板已挂载）。自动展开时若 `sidebarRight.mounted` 还没有
  会话，或上游抛 `no session surface is mounted`，现在按「未就绪」交给同一预算补做，不再 `degrade`
  弹横幅；只有真正的异常才降级。
- 自动展开的待办与页签注册共用 `retryTimer/retryAttempt/TAB_RETRY_MAX/clearRetry` **单预算**，
  没有新增第二套定时器；期间任一服务到位即补注册并清降级（`health.degraded = ''`）。
- 自检面：`window.__dshAgentBrowserTab.degraded` 为空 = 正常；面板 `version` 改为读 `VERSION` 常量
  （不再硬编码版本号）。
- 测试：`test/client-bundle.test.mjs` 引入虚拟时钟，新增 4 组用例（两服务全缺时走满 20 次预算才降级、
  预算内不降级不弹横幅、重试期间服务到位补注册并清掉退避定时器、仅注册表缺时文案指认注册表），
  全套 26 项通过；`pnpm check`（含 `build.mjs` 产物门禁）与 `pnpm typecheck` 通过。


## 0.1.4 — 2026-12-04 面板样式生效 + 不再串会话弹出

- **修「右侧栏面板排版全乱」（用户截图红框）**：`styles.ts` 全部规则是 `[data-dsh-agent-browser] .ab-*`
  前缀选择器，但 `panel.tsx` 的根 `<div className="ab-root">` **从未设置该属性**，导致一条选择器都不匹配——
  面板退化成无 flex、无单行截断、无换行的裸文本堆叠（URL 铺两行、脚注挤在一起）。
  现在根节点带 `data-dsh-agent-browser="panel"`，flex 布局 / ellipsis 截断 / 间距 / 主题色全部生效。
- **修「URL 显示成一串百分号乱码」**：面板对人读字段做百分号解码（`decodeForDisplay`），
  `file:///…%E9%BA%92%E9%BA%9F%20V10…` 现在显示成 `file:///…麒麟 V10…`；
  解码失败回退原文（不因为美化显示而抛错），`title` 属性保留原始 URL 便于复制。
  「最近动作」同样解码，并加了单行截断。
- **修「别的会话在操作浏览器，页签却弹进当前会话的右栏」（用户第二个问题）**：
  Host 侧 `browser_*` 工具在 `execute(args, exec)` 里记录调用方会话 `exec.agent.session.id`，
  通过 `/api/agent-browser.state` 的 `sessionId` 字段下发给客户端；客户端只在
  「宿主当前停靠的会话 == 浏览器操作所属会话」时才自动展开并抢焦点，否则不弹。
  取不到会话 id（旧宿主/未知）时退回原行为，不牺牲可用性。
- 测试：`client-bundle.test.mjs` 新增 4 项回归（面板根属性、解码进产物、跨会话不弹、本会话照常弹），
  全套 17 项通过；`host-wiring` 的版本断言改为读 `package.json`（不再每次升版就红），并断言未操作时 `sessionId` 为空。


## 0.1.3 — 2026-12-03 页签注册表晚到不再误报

- 修「每次重启偶发弹『Agent 浏览器侧栏不可用：宿主未提供 sidebarRightTabs 服务』」：右栏注册表由上游
  `ui-sidebar-browser` 提供，和本插件都是客户端 bundle，谁先 apply 取决于加载顺序；原来一次探测失败就永久降级。
  现在按 400ms 起、2s 封顶退避重试 20 次（约 20s），注册表出现即补注册并清掉降级状态。
- 只有两种真缺能力才提示：① 连 `sidebarRight` 都没有（宿主根本不支持右栏）；② 注册表 20s 仍未出现。
- 浏览器 `browser_*` 工具与 `/api/agent-browser/screenshot` 不受影响；`window.__dshAgentBrowserTab.registered`
  可用来核对页签是否真的挂上。
- 测试：`test/client-bundle.test.mjs` 新增「注册表晚到 600ms → 补注册且不弹横幅」用例（13 项全过）。


## 0.1.2 — 2026-11-28
- 将 `Agent 浏览器` guide 提前到右栏首位，便于发现；不改变官方 Browser。



## 0.1.1 — 2026-11-28
- 修复 `browser_close` 后无法再次 `browser_open`：关闭后允许同一 DSH 会话重启 Chrome 并复用持久 profile。
- 9500 真实登录验证：admin 登录成功进入 `/skills?tab=terminal`，cookie 持久化。

## 0.1.0（2026-11-28）

首个版本：Agent 可操作的本机浏览器 + Qoder 式右侧栏（**不使用 Playwright / bsk**）。

**新增**

- Host：系统 Chromium/Chrome 经 **CDP** 直控；`--remote-debugging-port=0` + 读
  `<profile>/DevToolsActivePort` 建立 browser 级 ws，`Target.attachToTarget(flatten)` 管页面会话。
- Host：持久 profile（默认 `~/.dsh/agent-browser-profile`），关闭时先 `Browser.close`
  让 Chrome 正常退出以把 cookie/localStorage 落盘（直接 kill 会丢 cookie）。
- Host 工具（8 个）：`browser_open` / `browser_snapshot` / `browser_click` / `browser_fill` /
  `browser_press` / `browser_screenshot` / `browser_login` / `browser_close`。
- Host 路由（3 条 exact Fetch，走宿主 `/api` admission）：`state` / `screenshot` / `health`。
- Host：`browser_login` 默认关闭（`shareCredentials: false`）：只有显式开启才从
  `usernameEnv` / `passwordEnv` 读密码；只提交一次、不重试；值不进日志、不进返回值。
- Client：注册右侧栏页签 `agent-browser`（`sidebarRightTabs` + `sidebar.right.pane.tab` 插槽），
  面板约 500ms 轮询显示 URL / 标题 / 最新截图（按 `rev` 击穿缓存）。
- Client：Agent 开始操作（`busy>0` 或 `activeAt` 新鲜）时自动展开右栏并切到本页签
  （公开 `sidebarRight.openTab` + `focus`），一个忙期只抢一次焦点，失败后 10s 冷却避免刷日志。
- Client：宿主缺 `sidebarRight` / `sidebarRightTabs` 时降级提示（console.warn + 页面右下角
  一次性横幅 + `window.__dshAgentBrowserTab.degraded`），不静默。

**验证**

- `node build.mjs`：Host/Client 产物门禁 + 版本门禁 + **依赖门禁（禁 playwright/bsk）** + 双 tsconfig strict typecheck。
- 4 组独立测试全绿（49 项断言）：单元/产物契约 15、Host 接线 17、登录态与凭据 8、客户端产物 11。
- 9500 真实页：`http://127.0.0.1:9500/login?redirect=/skills?tab=terminal` 标题「Agent 平台」、
  1 表单 1 密码框 5 可交互元素、截图 24817 字节 PNG、真实鼠标点击、填表长度校验、
  登录按钮命中测试（表单完整后 `clickable=true`）。

**未做 / 已知边界**

- 未安装到 3082、未重启本体（任务约束）；右侧栏在真实宿主里的自动展开**无 3082 实测**。
- Windows 桌面版未实测。
- 无多标签管理、无视频流画面、无 stealth 指纹伪装。
