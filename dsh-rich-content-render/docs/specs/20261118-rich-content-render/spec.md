# spec — dsh-rich-content-render v0.6.2

- 状态：0.6.2（2026-11-27 用户反馈后修复：**代码视图不再吞源码——宿主代码区只在「富内容 + 图表视图 + 渲染成功」
  三者同时成立时隐藏**，代码模式直接显示宿主带高亮的源码，普通代码块源码永远可见；0.6.1：卡片顶部「代码/图表」
  双 tab + 下载 SVG/PNG + 表格灵活模式 + 语言跟随；此前 0.4.x 放大/24×/明暗反差/清晰度、0.5.x 任何代码块一键终端）；0.3.0 为 2026-11-18 用户确认（插件改名 + 支持 SVG/HTML 渲染；HTML 沙箱**优先复用 DSH 自身能力**）。
- 上一代：`dsh-mermaid-render` 0.2.0（2026-10-28 立项，11-03 0.2.0 上线）。本规格在 0.2.0 能力之上扩展
  mermaid 判型来源、新增 svg/html 渲染、0.4.x 交互与反差，其余行为（宿主只读、离线 chunk、图上码下、
  预览浮层、降级、流式）保持。
- 包重命名映射：npm 包 `dsh-mermaid-render` → `dsh-rich-content-render`；cordis 条目 `mermaid-render` →
  `rich-content-render`；chunk `client.mermaid.js` → `client.rich-content.js`；DOM 属性 `data-dsh-mermaid` →
  `data-dsh-rich-content`；类名 `dmr-*` → `drc-*`；自检 `window.__dshMermaidRender` → `window.__dshRichContentRender`。

## 1. 上游事实（deepseek-harness，0.2.2-rc.4，只读）

| 事实 | 证据 |
|---|---|
| Markdown 原始 HTML 一律按**字面文本**渲染，不进入 HTML 解析器（`case 'html': return node.value`） | `packages/client/ui-primitives/src/markdown/render.tsx:376-378` |
| 图片 URL 白名单：绝对 `http:`/`https:`；本地经 `pathImages.resolve()` 进 `/api/file`；`data:`/`blob:`/`javascript:`/`vbscript:` 被 `sanitizeUrl` 拒绝 | `render.tsx:55-119` |
| 代码块稳定语义钩子不变：`div.md-code-block`、`[data-code-block-content]` | `CodeBlock.tsx:244,265` |
| **`CodeBlock` 的 banner 会显示围栏语言名**（infostring `data-text-interaction-exclude`；或 `CodeToolbar` 徽标）——0.2.x 判型只靠内容，0.3 起 lang 白名单成为**最可靠判型来源** | `CodeBlock.tsx:256-258` |
| DSH 自带 HTML 文档预览：静态 HTML 用 `<iframe sandbox="" srcDoc=…>`，交互 HTML 用 `<iframe sandbox="allow-scripts" src=blobURL>`；**两者都是 opaquely 隔离的 iframe**，脚本无法触达父页面 | `packages/client/ui-sidebar-documentpreview/src/client/html/HtmlBody.tsx:68,102` |
| 惰性 chunk 通道不变：`require.async('./client.<name>.js')` → `/plugins/<包名>/client.<name>.js?rev=…`，immutable 缓存、单飞 | `packages/client/modules/src/index.ts:199` |
| 无公开 fence 渲染扩展点可被 classic-script 插件注册（`MarkdownDelegate.renderCode` 是 React Context 消费者内部面，插件无法注入） | `MarkdownDelegate.tsx:63,79-94` |

**结论**：HTML 不注入主页面；插件用与 DSH 文档预览**相同的 iframe sandbox 语义**（静态 `sandbox=""`、
含脚本 `sandbox="allow-scripts"`）承载 ```html 围栏。这是复用 DSH 自己的隔离模型（浏览器原生能力），
不复制上游私有组件、不引入额外消毒依赖。SVG 走已有 DOMPurify svg profile（chunk 内）。

## 2. 判型（src/client/detect.ts）

优先级：**宿主 lang 白名单 → 内容强信号兜底**。

1. `langOf(block)`：读 `[data-text-interaction-exclude]` 文本（banner infostring）小写；读不到返回
   undefined（流式 / showHeader=false 的调用方）。
2. lang 命中 `mermaid|mmd` → mermaid；`svg` → svg；`html|htm` → html。
   lang 明确且**不在**白名单（js/ts/py…）→ 立即否决，不做内容兜底（避免把写代码的 ```js 里一段
   `<svg>` 字符串误判成图）。
3. lang 读不到 → 内容强信号：
   - mermaid：首个有效行命中图类型关键字白名单（0.2.x 的 `KEYWORD_LINE`，不变）。
   - svg：trim 后以 `<svg` 开头（后随空白或 `>`）且含 `</svg>` 收尾。
   - html：trim 后以 `<!doctype html` 或 `<html` 根开头（完整文档强信号；**不接受** `<div>`/`<span>` 片段）。
4. 不变式：宁可漏判，不误判（误判让用户看不到自己的代码）。

## 3. 渲染

| 类型 | 路径 | 产物容器 |
|---|---|---|
| mermaid | `chunk.renderMermaid(source, themeVariables)` → DOMPurify svg profile → 注入 | `div.drc-body`（可点图进浮层） |
| svg | `chunk.sanitizeSvg(source)`（DOMPurify svg profile）→ 校验仍有 `<svg` 根 → 注入 | `div.drc-body`（可点图进浮层） |
| html | 客户端直接建 `<iframe sandbox=""|"allow-scripts" srcDoc=source>`（**不走 chunk、不进主页面 DOM**） | `div.drc-frame-zone`（固定视口内滚动） |

- sandbox 分级（`src/client/html.ts`）：源码含 `<script`、事件属性 `on*=…`、`javascript:` URL 任一 →
  `allow-scripts`；否则 `sandbox=""`。**两级都不含** `allow-same-origin` / `allow-top-navigation`：
  脚本只在自己 opaque origin 里跑，读不到父页面 DOM/cookie/storage，也不能把父页面导航走。
- HTML 源码**不做内容改写**（隔离靠 iframe 属性而非净化工）；`srcDoc` 确保独立解析。
- 源码>64 KB：html/mermaid/svg 都按 tooLarge 处理，保留宿主代码块 + 提示。

## 4. 状态机与交互（保持 0.2.x）

- 容器 `[data-dsh-rich-content]`（`data-kind="mermaid|svg|html"`、`data-state`、`data-code`、`data-show`），
  追加进官方 `div.md-code-block`，不改宿主节点任何属性。
- 出图后（done）隐藏宿主代码区；未出图（pending/rendering/error）宿主照旧可见；降级永不吞源码。
- 控件是容器右上角一组（0.4.x 起两个）：「查看代码 / 收起代码」在图/预览**下方**展开插件自管纯文本
  `pre.drc-source`；「放大」在右贴角，mermaid/svg 出图后可见，点击进浮层。
- mermaid/svg 点图**或点「放大」按钮**进自管浮层 `.drc-lb`（滚轮以光标为锚缩放 0.2×–24×、拖动平移、
  双击复位、`+ - 0` 与方向键、右上角 ×、`Esc`）；html 不进浮层（iframe 本身可交互滚动）。
- **卡片顶部工具栏（0.6.x，WorkBuddy 同款）**：左「图表 / 代码」双 tab 切换（图表只看渲染结果、代码只看源码），
  右「放大 / 终端 / 下载」；下载下拉为「下载 SVG / 下载 PNG」（PNG 经 canvas 2× 导出）；html 无下载（非图形）。
- **表格灵活模式（0.6.x）**：宿主 markdown 表格只加样式不改 DOM——宽表横向滚动条常显、表头浅色底加粗、
  行悬停高亮；选择器用 CSS Modules 稳定 local 名子串 `[class*=\"_tableScroll\" i]`。
- **一键终端（0.5.x）**：任何代码块（含普通围栏）都有「终端」按钮——走宿主公开服务
  `ctx.sidebarRight.commandTarget(el)` + `openTabFromTarget('terminal', target)`（与 Ctrl+` 同路径）。
  普通代码块挂 `[data-kind="plain"]` 纯按钮容器（不渲染内容、不画边框、不遮宿主控件）；
  服务/类型**动态探测**（不在 apply 时快照），缺失时一行可见提示不静默。
- 流式：扫描防抖 120ms、渲染防抖 150ms；渲染串行排队（chunk 进程级单例）；源码变化/类型变化重渲染；
  宿主卸载节点即回收容器与 iframe。
- 主题（0.4.x 反差补全）：mermaid 用 `themeVariablesFor`（CSS token 解析，从背景亮度推断 `darkMode`
  并显式传入，覆盖 base 主题全部浅色默认变量）+ `theme/change` 重渲染；svg 不重新取色（作者已写死颜色）；
  html 保持作者样式（不强制反色）。

## 5. 降级

- mermaid 语法错误 / svg 消毒后无 `svg` 根 / 消毒剥空 → error 态，保留源码 + 一行提示（svg 用专属文案）。
- chunk 拉取失败按 1.5s/5s/15s 退避重试（最多 4 次），重试耗尽才判永久失败（html 不依赖 chunk，无此项）。
- 宿主钩子缺失（`hook: 'missing'`）→ 什么都不做，页面维持现状。

## 6. 自检

`window.__dshRichContentRender` = `{ version, chunk, chunkError, mermaid, hook, blocks, candidates,
kinds: {mermaid:{hit,done,failed}, svg:{…}, html:{…}}, rendered, failed, lastError, lastLatencyMs,
chunkPrefetched, lightbox, lightboxScale, htmlPreview }`；
`documentElement` 上写 `data-dsh-rich-content-hook`（`ok|missing`）。

## 7. 验收（隔离实例 3084，真浏览器）

`test/verify-doc.mjs`：A 组（mermaid 全量回归 29 项）+ B 组（0.3.0 新增）：
- B1 ```svg 围栏渲染出图（kind=svg, done, 1 个 svg 根），宿主代码区隐藏；
- B2 静态 HTML：iframe `sandbox=""` + `srcdoc` 生效；
- B3 含脚本 HTML：`sandbox="allow-scripts"`，脚本**在 iframe 内**执行、父页面无泄漏、`parent` 访问被拒；
- B4 恶意 HTML：脚本执行但顶层导航被拦，父页面 URL 未变；
- B5 普通代码围栏（js）不被误判；
- B6 清理注入节点后无残留。

## 7b. 0.4.x 验收（放大按钮 / 24× / 反差）

`ops/local/rich040-probe/verify-040.mjs`（隔离实例 3084，真浏览器）：
- A16 mermaid/svg 出图后右上角「放大」按钮可见可点，点击进浮层（含 SVG）；
- A17 浮层滚轮连续放大可超 8×（上限 24），放大后仍可拖动平移；
- C1 覆盖 body 级 `--dsw-alias-*` token 模拟深色背景，SVG 重渲染且配色翻转
  （文字/边框/高亮随明暗正确派生，不残留 mermaid 浅色默认值）；
- C2 同 token 两次深色渲染配色一致（确定性）；C3 深色下 SVG 保留浅色可读元素；
- 无页面异常；自检对象 `version=0.4.1`。隔离实例实测 **10/10 PASS**。
- 0.4.2 追加：24× 下文字/线条锐利（去掉常驻 `will-change`，仅拖动期临时合成层；
  对照截图 `ops/local/rich040-probe/blur-042-24x.png` 与 `blur-01-transform.png`）。
- 0.5.x 追加（`ops/local/rich050-probe/verify-050.mjs`，隔离 3084 **9/9 PASS**）：
  普通代码块（2 个）均挂终端按钮、mermaid 卡片三按钮并排、点按钮右侧打开终端且 xterm 真实挂载、
  自检 `terminal:true` / `plainTerminal:2`、无页面异常。
- 0.6.x 追加（`ops/local/rich060-probe/verify-060.mjs`，隔离 3084 与生产 3082 各 **11/11 PASS**）：
  顶部工具栏双 tab、图表/代码视图切换、下载 SVG/PNG 真实浏览器下载事件、终端仍可用、
  表格表头底色 + 横向滚动条常显、中文界面按钮全中文。

## 8. 环境支持矩阵

| 环境 | 状态 |
|---|---|
| ubuntu-4090（源码版 web / Node 26） | 0.6.1 构建+typecheck+smoke 全绿；隔离 3084 与生产 3082 各 11/11（工具栏/下载/表格/终端） |
| windows-lite（官方桌面版） | 未实测（纯客户端；需 Windows 侧复核 svg/html 渲染与沙箱隔离） |