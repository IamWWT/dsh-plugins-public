## 0.6.7 — 2026-12-25

### 维护

- 按 S1-10 R-16 清零源码注释：删除全部行注释、块注释、JSDoc 与注释掉的代码（`cordis.patch.yml` 8、`build.mjs` 12、`scripts/` 1、`src/` 11 个文件 199、`test/` 3 个文件 49）。门禁 `no_comments.py --src dsh-rich-content-render` 由 279 处降到 0，产物与行为不变。

### 记录（原注释中的决策与约束，迁至此）

- **mermaid 安全配置**（`src/chunk/rich-content.ts`）：`securityLevel: 'strict'`（标签内容转义）、`htmlLabels: false`（标签走纯 SVG 文本，不引入 foreignObject）、`suppressErrorRendering: true`（mermaid 11 默认会往 body 里 dump 一个错误 SVG，破坏宿主页面结构）；渲染结果再经 DOMPurify svg profile 消毒。规模上限 `maxTextSize: 100_000`、`maxEdges: 1_000` 与宿主验证脚本同级，超限直接报错，避免把页面拖死。
- **nodePalette 只在客户端后处理**：mermaid `themeVariables` 只能给所有节点同一底色，因此按节点顺序套 12 色板；`nodePalette` 不直接传给 mermaid。
- **每次渲染用唯一 id**：避免 mermaid 内部按 id 复用上次的临时节点。
- **浮层清晰度（0.4.2）**：画布不常驻 `will-change: transform`（常驻会让浏览器预栅格化成位图，放大后发虚）；只在拖动平移期间临时开合成层，缩放路径保持矢量重绘。拖动可把图拖出视野，但不许拖到完全看不见（至少留一屏宽的锚点）。
- **拖拽与单击区分**：`pointerdown→pointerup` 期间 `moved` 标记，用来区分「按下后拖过」与「单击进浮层」。
- **渲染串行**：mermaid 配置是进程级单例，多图并发会互相覆盖，所有渲染排队执行。
- **HTML 判型正则只用于决策 sandbox 级别**：不做 HTML 解析、不改源码（源码原样进 srcDoc，隔离靠 iframe 属性）。
- **内容判型纪律**：lang 明确且不在白名单（js/ts/py 等）直接否决内容兜底，避免把 ```js 里一段 `<svg>` 字符串误判成图；读不到 lang（流式 / showHeader=false）才用内容强信号。宁可漏判，不可误判。
- **chunk 退避**：页面在服务重启 / HMR 装载瞬间会拿到一次 404（revision 竞态），可在不刷新页面的情况下自愈，所以按 1.5s/5s/15s 退避重试（最多 4 次），耗尽才判永久失败；成功一次即清空失败原因。
- **语言可刷新**：页面 `lang` 可能晚于插件 apply 才就绪，留可刷新引用，lang 变化时重算并刷新已创建按钮。
- **终端服务动态探测**：宿主 `sidebarRight` 可能在插件 apply 之后才注册，不能在 apply 时快照；不写进 `inject`，宿主缺服务时插件仍要能渲染。
- **普通代码块占位**：`BlockState` 需要 `zoom` 字段，plain 容器不把放大按钮放进 DOM。
- **右侧终端入口**：`sidebarRight.commandTarget` 定位会话，`openTabFromTarget('terminal', target)` 打开右栏终端 tab，与 Ctrl+` 同一路径。
- **测试要点**：`render-modes.mjs` 用真 Chrome 计算样式守住「0.6.0/0.6.1 纯 CSS 规则吞掉普通代码块源码」的回归；`verify-doc.mjs` 中 iframe 内部状态必须走 Playwright frame（sandbox opaque origin 下 `contentWindow` 跨源不可读）；`smoke-test.mjs` 直接 import TypeScript 源码（Node 原生类型剥离），保证测的是真源码。

### 测试

- build / typecheck 通过，真 Chrome 11/11，smoke 全过。

## 0.6.6 — 2026-11-28

### 修复

- **真正修复真实宿主代码模式工具栏位置**：删除 flex `order` 方案——宿主 `[data-code-block-content]` 是 `display: contents`，其子项参与 flex 后不受 `order` 控制，导致工具栏仍落底。
- 现在只依赖“容器插到源码之前”的 DOM 顺序，块恢复普通 block 布局；工具栏在源码上方。
- 测试夹具改为与真实插件一致（富内容容器在源码前），代码模式工具栏顶部断言保留。

### 测试

- build/typecheck，真 Chrome 11/11，smoke 通过。

## 0.6.5 — 2026-11-28

### 修复

- **节点底色降饱和**：从 12 色板与背景混合（浅色 76% / 深色 52%），不再用高饱和亮色。
- **标签对比色固定**：节点内 `text/tspan` 按明暗主题写深/浅色，避免彩色底上看不清字。
- 保留 0.6.4 的源码前插与多色节点逻辑。

### 测试

- build/typecheck，真 Chrome 11/11，smoke 通过。

## 0.6.4 — 2026-11-28

### 修复

- **真实宿主 DOM 顺序**：富内容容器改为插到 `[data-code-block-content]` 之前，不再只依赖 `:has()` + flex `order`；代码模式下工具栏稳定在源码上方。
- 保留 0.6.3 的多色节点与 CSS 兜底。

### 测试

- build/typecheck，真 Chrome 11/11，smoke 通过。

## 0.6.3 — 2026-11-28

### 修复

- **代码模式工具栏回到顶部**：富内容代码块改为纵向 flex，插件容器排在宿主源码之前；代码模式不再把「图表 / 代码 / 放大 / 终端 / 下载」挤到源码下方。
- **Mermaid 节点多色区分**：渲染后用主题生成的 12 色板给 `g.node` / `g.actor` 形状上色，避免多节点图一片同色；仍走 DOMPurify 消毒后的 SVG，不放松安全边界。

### 测试

- `test/render-modes.mjs` 增加「代码模式工具栏在源码上方」断言，真 Chrome 11/11 通过。
- `build` + `typecheck` 通过。

## 0.6.2 — 2026-11-27

修一个「吞源码」的显示回归（用户反馈：bash 代码块只剩「bash」标签和「终端」按钮，原始命令看不到）。

- **根因**：0.6.0 为「同一份源码不在页面出现两遍」加的规则
  `.md-code-block:has(> [data-dsh-rich-content][data-state="done"]) > [data-code-block-content] { display: none }`
  少了两个限定。普通代码块（bash/shell 等）挂的按钮容器是**纯按钮**容器，天生 `data-state="done"`，
  于是每条普通围栏的宿主代码区都被这条 CSS 藏掉——页面只剩标签和按钮。真 Chrome 计算样式复现：
  `plain · 宿主源码可见 → 实际 display=none`。
- **改法（两个限定都补上）**：`:not([data-kind="plain"])` 限定只有富内容卡片能接管显示；
  `[data-view="chart"]` 限定只有图表视图才让位。普通代码块源码**始终**由宿主显示，插件只多一个「终端」按钮。
- **代码模式显示什么**：交回宿主自己的代码区（带宿主语法高亮 + 复制/换行控件），
  不再自绘一份无高亮的 `<pre>`（`.drc-source` 已移除）。即「代码模式＝宿主的源码视图，图表模式＝渲染结果」。
- **按钮行靠右**：`.drc-bar` 之前只写 `justify-content: flex-end` 而没有 `display: flex`，
  在块级 div 上无效，普通代码块的「终端」按钮掉在左边；补上 `display: flex`（真 Chrome 计算样式断言）。
- 新增回归测试 `test/render-modes.mjs`：**真 Chrome 计算样式**跑 10 条显示契约（plain 源码可见 / 按钮行靠右 /
  mermaid 与 html 的图表视图藏源码出图、代码视图显源码藏图）。红→绿全过程：修复前 4/10 失败（正是线上症状），
  修复后 10/10 PASS。已接入 `pnpm test` 与 `pnpm check`。

## 0.6.1 — 2026-11-26

WorkBuddy 同款富内容形态 + 表格灵活模式（用户 2026-11-26 要求：mermaid 卡片要「代码/图表」切换、下载 SVG/PNG；
表格要能横向滚动、表头有底色）。

- **卡片顶部工具栏**（替代原右上角零散按钮）：左「图表 / 代码」双 tab 切换（图表只看渲染结果、代码只看源码，
  不再用「查看代码」展开式）；右「放大 / 终端 / 下载」。
- **下载**（mermaid/svg 出图后可用）：下拉两项「下载 SVG / 下载 PNG」——SVG 直接导出已消毒的 SVG 标记；
  PNG 经 SVG→Image→canvas（2× 尺寸）导出，真实浏览器下载事件验证通过。html 不提供下载（非图形）。
- **表格灵活模式**（作用于宿主 markdown 表格，不改宿主 DOM）：宽表横向滚动条常显（宿主原设计 hover 才出现）、
  表头浅色底 + 加粗、行悬停高亮；选择器用 CSS Modules 的稳定 local 名子串
  `[class*="_tableScroll" i]`（hash 随构建变化、local 名稳定），只加样式不改结构。
- **语言跟随修复**（0.6.0 → 0.6.1）：页面 `lang` 可能晚于插件 apply 才就绪，原先一次性取语言导致中文界面显示
  英文按钮（图表/代码/放大/终端/下载）；改为可刷新引用，`lang` 变化时刷新已创建按钮并重渲染。
- 验收：隔离 3084 与生产 3082 真浏览器各 **11/11 PASS**（`ops/local/rich060-probe/verify-060.mjs`）：
  双 tab 切换、下载 SVG/PNG 真实触发、终端仍可用、表格表头底色 + 横向滚动条常显、无页面异常；
  中文界面按钮为「图表/代码/放大/终端/下载/下载 SVG/下载 PNG」。

## 0.5.1 — 2026-11-24

一键打开右侧终端（用户 2026-11-24 要求：任何代码块都能顺手开终端做 cmd 验证）。

- **「终端」按钮**：宿主公开服务 `ctx.sidebarRight`（`commandTarget` + `openTabFromTarget('terminal', …)`，
  与 Ctrl+` 新终端同一路径）——**不写进 inject**，用 `ctx.get` 动态取；终端类型未注册/服务缺失时给一行
  可见提示，不静默。
- **任何代码块都有入口**：普通代码块（java/python/shell/树形文本/json… 全部非 mermaid/svg/html 的围栏）
  也挂一个**纯按钮容器** `[data-kind="plain"]`（只多一个「终端」按钮，不渲染内容、不画边框、不遮宿主
  右上角控件，按钮行落在代码区下方右侧）；mermaid/svg/html 卡片的按钮区为「查看代码 / 终端 / 放大」。
- **动态探测**（0.5.0 → 0.5.1 修复）：可用性不能在 apply 时快照——终端服务/类型可能在插件 apply 之后
  注册，快照会让按钮永远不可用（隔离实例实测复现）；改为点击/扫描时动态探测，并补一次 1.2 s 延迟扫描
  把普通代码块的按钮挂到位。
- 验收：隔离实例 3084 真浏览器 **9/9 PASS**（`ops/local/rich050-probe/verify-050.mjs`）：
  两个普通代码块均挂按钮、mermaid 卡片三按钮并排、点按钮后右侧打开终端且 xterm 真实挂载（tab=bash）、
  自检 `terminal:true` / `plainTerminal:2`、无页面异常。
- 顺手修正 test-home 历史数据：会话工作目录仍指向改名前的 `dsh-mermaid-render/test-home/workspace`
  （目录已不存在，导致 3084 终端启动报 working-directory 错误），改为 `dsh-rich-content-render/…`。

## 0.4.2 — 2026-11-24

放大清晰度修复（用户 2026-11-23 反馈：放大后图片模糊）。

- **根因**：预览浮层画布常驻 `will-change: transform`，浏览器把画布预栅格化成位图，
  `scale()` 放大后是位图放大 → 文字/线条发虚（24× 实测复现，见 `ops/local/rich040-probe/blur-01-transform.png`
  与去掉 will-change 的对照 `blur-02-no-willchange.png`）。
- **修复**（`src/client/styles.ts` + `src/client/lightbox.ts`）：
  · 画布不再常驻 `will-change`，缩放时由浏览器按**矢量重新栅格化**，24× 依然锐利；
  · **只在拖动平移期间临时开启合成层**（`pointerdown` 开、`pointerup`/复位/重开时清）——
    平移是位图位移不模糊，拖动大图也不掉帧；缩放路径始终矢量重绘。
- 验收：隔离实例 3084（0.4.2）24× 截图文字/线条锐利（`blur-042-24x.png`），与 0.4.1 同位置
  `blur-01-transform.png` 的模糊对照；拖动期 `will-changed=transform`、松手恢复 `auto` 行为核对通过。

## 0.4.1 — 2026-11-24

放大查看与明暗背景反差修复（用户 2026-11-23 反馈：右上角要有一个放大按钮，放大后能自由缩放查看图的细节；
应用背景不同时 mermaid 颜色渲染反差不足）。

- **卡片右上角新增「放大」按钮**（`data-action="zoom"`，mermaid/svg 出图后可见；与「查看代码」并排在右上角，
  放大在右贴角）：点击直接进入预览浮层，不依赖"点图"这个隐含手势。html 不进浮层，无放大按钮。
- **浮层缩放上限 8× → 24×**：滚轮以光标为锚缩放、按住拖动平移、双击复位、`+ - 0` 与方向键保持；
  细节图能看得更清楚。键盘/滚轮/按钮同一套缩放逻辑。
- **mermaid 明暗背景反差补全**（`src/client/theme.ts`）：
  · 从背景 token 亮度推断 `darkMode` 并显式传入 mermaid——以前 mermaid base 主题的派生分支
    （mkBorder / rowOdd-rowEven / edgeLabelBackground / 行底色）永远按浅色方向走；
  · 覆盖 base 主题里全部按浅色背景设计默认值的变量（note/sequence/class/gantt/pie/state/error），
    全部从背景/文字/边框/品牌四色 token 派生，不残留浅色默认值（如 `noteBkg #fff5ad`、`altSection "white"`、
    `taskTextClickable #003163`、`cScale` 淡彩色板等）——深色背景下文字/边框/高亮不再刺眼或看不清；
  · 12 色色板（pie/quadrant/cscale）按品牌色相绕环取色、按明暗背景整定饱和度亮度，保证与背景可分。
- 自检面不变（`window.__dshRichContentRender` 形状未改）；控件数从 1 变 2，`verify-doc.mjs` 的
  A8 / A12d 断言同步更新，并新增 A16（放大按钮进浮层）。
- 隔离实例 3084 真浏览器验收 **10/10 PASS**（`ops/local/rich040-probe/verify-040.mjs`）：
  两个代码块均接管渲染、放大按钮可见可点、浮层缩放达 24×、放大后拖动平移、深色 token 下
  配色翻转（文字深→浅）、同 token 渲染一致、无页面异常；截图见 `ops/local/rich040-probe/`。

## 0.3.0 — 2026-11-18

改名为 `dsh-rich-content-render` + 新增 SVG / HTML 渲染（用户提出：mermaid 插件改名，支持 svg/html 渲染；
HTML 沙箱**优先复用 DSH 自身能力**，不另造隔离方案）。

- **整体改名**：包名 `dsh-rich-content-render`、cordis 条目 `rich-content-render`、chunk `client.rich-content.js`、
  DOM 属性 `data-dsh-rich-content`、类名 `dmr-*`→`drc-*`、自检 `window.__dshRichContentRender`；
  docs/specs 新增 `20261118-rich-content-render/`（旧 `20261028-mermaid-render/` 专项史料后按用户 2026-11-24 要求清理，旧版本看 git 历史）。
- **判型升级**：先读宿主 CodeBlock banner 的语言名（`data-text-interaction-exclude` infostring），命中
  `mermaid|mmd|svg|html|htm` 白名单直达；读不到 lang（流式/无 header 面）才用内容强信号兜底——
  mermaid 关键字 / `<svg` 根+`</svg>` 收尾 / `<!doctype`|`<html` 根。lang 明确但非白名单（js/ts…）直接否决，
  不把写代码里的一段 `<svg>` 字符串误判成图。
- **```svg 围栏**：源码进 chunk 的 `sanitizeSvg()`（DOMPurify svg profile，剥 script/事件属性/危险 URL），
  校验消毒后仍有 `<svg` 根才注入；走与 mermaid 同一套图容器与预览浮层；失败专属文案降级保留源码。
- **```html 围栏**：**复用 DSH 文档预览的 iframe sandbox 语义**（`HtmlBody.tsx` 同款浏览器原生隔离）——
  无可执行面 → `<iframe sandbox="">`；含 `<script`/事件属性/`javascript:` → `<iframe sandbox="allow-scripts">`；
  两级都不含 allow-same-origin / allow-top-navigation：脚本在自己 opaque origin 里跑，读不到父页面
  DOM/cookie/storage，也不能把父页面导航走。srcDoc 独立解析，**绝不把 HTML 注入主页面 DOM**；
  源码不做内容改写（隔离靠 iframe 属性）。html 不依赖 chunk（浏览器原生能力），超 64KB 拒渲染。
- **自检面**：新增 `kinds:{mermaid,svg,html}:{hit,done,failed}` 分账与 `htmlPreview`（当前挂载的沙箱 iframe 数）。
- 验收脚本 `test/verify-doc.mjs` 新增 B 组（svg 出图 / 静态 html sandbox="" / 含脚本 allow-scripts+父页面无泄漏+
  parent 访问被拒 / 恶意 html 顶层导航被拦 / js 不误判 / 清理无残留），A 组 mermaid 全量回归。
- 构建门禁：smoke 新增 svg/html 判型正反例与产物断言（`client.rich-content.js`、注册 id、无外网请求）。

## 0.2.0 — 2026-11-03

出图更快 + 交互重做（用户提出：渲染有延迟要刷新才出图；切代码不是「图上码下」；控件只留右上角一处；点图要进图片预览模式）。

- **及时性**：扫到 mermaid 围栏就**预取**惰性 chunk（原来只在第一次渲染时才拉 3.31 MB 包，串行等在网络后面）；
  移除「滚进视口才渲染」的 IntersectionObserver 门控；扫描/渲染防抖 250ms+300ms → 120ms+150ms；
  渲染改**串行排队**（mermaid 配置是进程级单例，多图并发互相覆盖，排队同时压住 CPU 峰值）。
  实测（隔离实例 3084）：吐完代码到出图 **386 ms**（首图含拉包）、预取命中后第二张 **324 ms**。
- **图上码下**：出图后图常驻，「查看代码」在**图下方**展开插件自管的纯文本 `pre`（mermaid 不在宿主 shiki 语法表里，
  宿主渲染的也是纯文本，形态等价），再点收起；不再「一切换就没图」。未出图/降级时宿主代码区照旧可见，永不吞源码。
- **控件只有一处**：卡片右上角一个按钮；删掉 `mermaid` 徽标节点与「运行时量宿主复制按钮宽度」的避让逻辑
  （`measureToolbarOffset`/`--dmr-right`/resize 监听），不再与宿主顶栏控件挤成一排。
- **图片预览浮层**（新增 `src/client/lightbox.ts`）：点图进入；滚轮以光标为锚缩放 0.2×–8×、按住拖动平移、
  双击复位 1×、`+ - 0` 与方向键可用；浮层内只有右上角一个 `×`，`Esc` 同样关闭。对话面与文档预览面同一套代码。
- **自检面扩展**：`window.__dshMermaidRender` 新增 `lastLatencyMs`（源码停止变化 → 出图）、`chunkPrefetched`、
  `lightbox`、`lightboxScale`。
- 验收：隔离实例 3084 真浏览器 **29/29 PASS**（新增 A12 及时性、A13 图上码下、A14 单处控件、A15 预览浮层）。
- 生产 3082 已生效（2026-11-03 15:56 重启），真实页面复核 10/10 PASS：吐完代码到出图 **403 ms**。

## 0.1.2 — 2026-10-28

交互改进（用户提议）：把「图/源码」切换从单独一行挪到**代码块右上角**，与宿主自带的复制按钮同一行。

- 控件用 `position: absolute` 落在 `.md-code-block`（宿主自带 `position: relative`）顶栏，`--dmr-right`
  由运行时量宿主工具栏按钮左边缘得出，窗口 resize 与每次出图后重算；
- 去掉整条「mermaid / 源码 / 放大」横条与徽标，改为两个小按钮「查看源码」/「看图」+「放大」；
- 默认仍是**看渲染结果**；放大浮层里控件回到浮层自己的右上角。

## 0.1.1 — 2026-10-28

修复：页面在「服务刚重启 / 插件经 HMR 装载」的瞬间拉 chunk 会拿到一次 404，旧逻辑**一次失败即永久放弃**
（表现为代码块下出现 "图形渲染模块加载失败"，必须刷新页面才恢复；生产 3082 首次重启后复现）。

- chunk 拉取失败改为按 1.5s / 5s / 15s 退避自动重试，重试期间提示「正在重试加载（源码先保留）」；
- `window.__dshMermaidRender.chunkError` 暴露最近一次失败原因，成功后清空；
- 重试耗尽才判定最终失败（此时才给永久失败文案）。

# CHANGELOG

## 0.1.0 — 2026-10-28

首个版本：把 DSH web 的 ` ```mermaid ` 围栏就地渲染成图（对话 / 文档预览 / 报告预览通用）。

- 检出：按代码块首行图类型关键字判型（mermaid 不是 shiki 语法，宿主 DOM 无语言属性）；非 mermaid 围栏不误判。
- 渲染：容器追加在官方代码块内，出图后折叠代码区；块头「源码 / 回到图」切换；点图放大（纯 CSS 浮层，`Esc` 退出）。
- 离线：mermaid 11.17.2 + DOMPurify 在构建期打进惰性 chunk（3.31 MB / gzip 0.92 MB），经宿主包内 chunk 通道按 revision 提供；运行期零外网请求。
- 主题：`theme: 'base'` + 从 `--dsw-alias-*` token 解析的实际颜色，明暗与皮肤切换后自动重渲染。
- 降级：语法错误 / chunk 失败 / 源码 >64 KB → 保留代码块 + 一行提示；流式增长期间的失败静默重试。
- 自检：`window.__dshMermaidRender` 与 `<html data-dsh-mermaid-hook>`。
- 验收：隔离实例 3084 真实浏览器 15/15 PASS（含断网、主题、流式 DOM 形态、节点清理）。
