# dsh-rich-content-render

把 DSH web 里的**富内容围栏就地渲染**——对话、右侧文档预览、报告预览通用：

| 围栏 | 渲染结果 |
|---|---|
| ` ```mermaid ` | 就地出图（SVG），右上角「放大」或点图进预览浮层，可自由缩放查看细节 |
| ` ```svg ` | 就地出图（SVG 源码经 DOMPurify 消毒后渲染） |
| ` ```html ` | **iframe 沙箱预览**（复用 DSH 文档预览的 sandbox 语义，绝不注入主页面 DOM） |

纯客户端插件：只在官方代码块内**追加**一个自管容器，不修改宿主渲染；mermaid 与 DOMPurify
在构建期打进本包的**惰性 chunk**，运行期**零外网请求**（离线可用）。

> 由 `dsh-mermaid-render`（0.2.0）演进而来：0.3.0 整体改名并扩展 SVG/HTML 渲染；
> 0.4.x 增加右上角放大按钮、放大上限 24×、明暗背景反差补全。
> 现行规格见 `docs/specs/20261118-rich-content-render/`（0.1.x–0.2.x 的 mermaid 专项历史规格已按用户要求清理，旧版本看 git 历史）。

## 为什么需要它

DSH 的 Markdown 渲染器只对 ` ```math ` 特例（KaTeX），其余围栏一律交给代码块：`mermaid` 图、
SVG 图、HTML 文档在对话/文档预览里**一直**显示为代码块文本。本插件补齐这三条就地渲染路径，
且 HTML 预览与 DSH 文档预览采用**同一套 iframe sandbox 隔离模型**（浏览器原生能力）。

## 当前能力（0.6.7）

| 能力 | 说明 |
|---|---|
| mermaid 出图 | 判型：宿主 lang（`mermaid`/`mmd`）优先，读不到时按内容首行图类型关键字兜底（`graph`/`flowchart`/`sequenceDiagram`/…，见 `detect.ts` 白名单） |
| svg 出图 | 判型：lang=`svg` 或内容以 `<svg` 根开头且 `</svg>` 收尾；渲染前经 chunk 的 DOMPurify **svg profile** 消毒（剥 script/事件属性/危险 URL），消毒后确认仍有 `<svg` 根才注入 |
| html 沙箱预览 | 判型：lang=`html`/`htm` 或内容以 `<!doctype html`/`<html` 根开头；渲染为 `<iframe sandbox srcDoc>`——**静态 HTML 用 `sandbox=""`（零权限），含脚本/事件属性/`javascript:` 用 `sandbox="allow-scripts"`**；两级都不含 `allow-same-origin`/`allow-top-navigation`，脚本在 opaque origin 里隔离执行，读不到父页面、不能顶层导航；源码不做内容改写，隔离靠 iframe 属性 |
| 源码在哪看 | **代码模式显示宿主自己的代码区**（带宿主语法高亮 + 复制/换行控件），不再自绘无高亮的 `pre`；图表模式只显示渲染结果。未出图/降级/普通代码块时宿主代码区一律可见——**永不吞源码**（0.6.2 修） |
| 代码/图表切换 | 卡片顶部工具栏：左「图表 / 代码」双 tab（图表＝渲染结果、代码＝宿主高亮源码），右「放大 / 终端 / 下载」；mermaid/svg 出图后可「下载 SVG / 下载 PNG」（PNG 2× 清晰度） |
| 表格灵活模式 | 宿主 markdown 表格增强（只加样式、不改 DOM）：宽表横向滚动条常显、表头浅色底加粗、行悬停高亮——宽表不再被挤压换行 |
| 一键终端 | 任何代码块（含普通 java/python/shell/树形文本等围栏）底部右侧都有「**终端**」按钮：点击打开右侧边栏终端（与 Ctrl+` 同一路径），方便顺手跑命令验证。宿主没有终端面板时给一行可见提示，不静默。插件只为普通代码块挂一个纯按钮容器，不渲染内容、不动宿主源码 |
| 放大查看 | mermaid/svg 出图后卡片右上角有「**放大**」按钮，点击进入预览浮层；浮层内滚轮以光标为锚缩放（0.2×–**24×**，**矢量重绘不模糊**）、按住拖动平移、双击复位、`+ - 0` 与方向键可用；点图本身同样进浮层；浮层里只有右上角一个 `×`，`Esc` 也能关。html 不进浮层（iframe 本身可交互滚动） |
| 主题跟随与反差 | mermaid 取运行时 `--dsw-alias-*` token 解析出的颜色；**从背景 token 亮度推断明暗并显式传给 mermaid**，覆盖 note/sequence/class/gantt/pie/state/error 全部默认浅色变量，深色背景下文字/边框/高亮/色板都有反差；明暗主题与 `dsh-ui-shell` 皮肤切换后自动重渲染。svg / html 保持作者写的颜色，不强改 |
| 流式安全 | 扫描防抖 120ms、渲染防抖 150ms；渲染失败且源码仍在变化时**静默重试**；渲染串行排队（并发 1） |
| 降级 | 语法错误 / svg 消毒后非法 / 源码超 64 KB → 保留原代码块 + 一行说明（中英随页面语言）；**chunk 拉取失败按 1.5s/5s/15s 退避自动重试**；html 不依赖 chunk，无此路径 |
| 按需预取 | 首屏不加载重库；**扫到 mermaid/svg 围栏那一刻**就预取 chunk（3.31 MB，gzip 0.92 MB，宿主 immutable 缓存），与源码流式增长并行 |
| 自检 | `window.__dshRichContentRender` = `{ version, chunk, chunkError, mermaid, hook, blocks, candidates, kinds:{mermaid:{hit,done,failed},svg:{…},html:{…}}, rendered, failed, lastError, lastLatencyMs, chunkPrefetched, lightbox, lightboxScale, htmlPreview }`；`<html data-dsh-rich-content-hook="ok|missing">` |

## 公开契约（只读宿主，不加 host 路由）

- 识别钩子：宿主 `CodeBlock` 输出 `div.md-code-block` 与 `[data-code-block-content]`（上游源码注释标注为 owner 与 DOM 测试用的稳定语义钩子）；语言名读 banner infostring `[data-text-interaction-exclude]`。
- **不改写宿主节点任何属性**、不替换宿主组件、不 patch 宿主函数；容器作为自管子节点追加；宿主代码区只由插件 CSS 隐藏，且必须同时满足三个限定（`:has()` 读插件容器状态：**非 plain**、`data-view="chart"`、`data-state="done"`）——普通代码块、代码视图、降级态都不隐藏，源码永远看得到。
- 惰性 chunk 走宿主自带的包内 chunk 通道：`require.async('./client.rich-content.js')` → `/plugins/dsh-rich-content-render/client.rich-content.js?rev=<内容版本>`。
- HTML 沙箱复用 DSH 文档预览的 iframe sandbox 语义（`HtmlBody.tsx` 的 `sandbox=""` / `sandbox="allow-scripts"`），不复制上游私有组件、不引入额外净化依赖。
- 找不到钩子（上游改结构）时插件什么都不做，页面回到「代码块」现状，`hook: missing` 可自检。
- 无 Host 逻辑：不注册路由、不读写 settings、不注册工具、不落盘任何数据。

## 安装

```bash
cd dsh-plugins-public/dsh-rich-content-render
pnpm install --store-dir <工作区内的 pnpm store>
pnpm check              # 构建 + 双端门禁 + 冒烟 + typecheck
npm pack                # → dsh-rich-content-render-0.6.7.tgz
# Ubuntu（源码版，需用户同意后重启）
cd ../deepseek-harness && DSH_HOME=~/.dsh pnpm dsh plugin --profile web add <abs>/dsh-rich-content-render-0.6.7.tgz
systemctl --user restart dsh-web
# Windows（桌面版）：dsh.cmd plugin --profile desktop add <abs tgz>，然后托盘退出重开应用
```

从 0.2.x 升级：profile 依赖里把 `dsh-mermaid-render` 替换成 `dsh-rich-content-render`（新包名安装），
重启后旧包条目若不自动清理由 `dsh plugin --profile web rm dsh-mermaid-render` 移除。

## 验收（隔离实例 3084，真实浏览器）

`test/verify-doc.mjs` 用 Playwright 在**真实宿主页面**上跑断言，覆盖：

- **A 组（mermaid 全量回归 29 项）**：出图、非 mermaid 不误判、坏语法降级保留源码、图上码下与收起、
  单处控件、预览浮层（进入/滚轮缩放/拖动/Esc/×/重开复位）、主题切换重渲染、文件变化后新增围栏出图
  （不依赖滚进视口）、全程拦截外网仍出图、流式 DOM 形态自动出图与增长重渲染、宿主节点移除无残留、
  chunk 一次失败自动退避自愈、及时性（空闲不拉包/扫到即预取/吐完到出图 ≤2.5s）。
- **B 组（0.3.0 SVG/HTML 沙箱）**：```svg 围栏渲染出图且宿主代码区隐藏；静态 HTML `sandbox=""`+srcDoc；
  含脚本 HTML `sandbox="allow-scripts"` 且脚本在 iframe 内执行、父页面无泄漏、`parent` 访问被拒；
  恶意 HTML 脚本执行但顶层导航被拦、父页面 URL 未变；普通代码围栏（js）不误判；清理注入节点无残留。

```
A 组 29/29 PASS + B 组全 PASS（以隔离实例实测输出为准）
```

`test/render-modes.mjs` 是**不依赖登录态**的显示契约回归：用真 Chrome 计算样式跑 10 条断言——
普通代码块源码可见 + 按钮行靠右；mermaid / html 在图表视图藏宿主源码、出图/出沙箱，在代码视图显宿主源码、藏渲染结果。
0.6.2 的修复就是先让它红（4/10 失败，症状与线上一致）再让它绿；0.6.3 追加代码模式工具栏顶部与 Mermaid 节点多色，已接入 `pnpm test` / `pnpm check`。

## 环境支持矩阵

| 环境 | 状态 | 说明 |
|---|---|---|
| `ubuntu-4090`（源码版 web / Node 26） | ✅ 构建/typecheck/smoke + render-modes 全绿 | 0.6.4：真 Chrome 显示契约 11/11（含工具栏在源码上方）（本机 `test/render-modes.mjs`）；0.6.1：隔离 3084 与生产 3082 实测 11/11（代码/图表切换 + 下载 SVG/PNG + 表格增强 + 终端）；0.4.2：10/10（放大/24×/反差）——见 `docs/管理/PP-项目计划.md` |
| `windows-lite`（官方桌面版） | ⚠️ 未实测 | 纯客户端、无 OS 分支、无外部二进制依赖；需在 Windows 侧复核 svg/html 渲染与沙箱隔离（不宣称已通过） |

## 回滚

`dsh plugin --profile web rm dsh-rich-content-render` + 重启即可完全恢复；无数据、无迁移。
如需退回 mermaid-only：重装 `dsh-mermaid-render-0.2.0.tgz`（历史产物仍在本仓 dsh/mermaid 目录归档）。

## 文档

- 现行规格 / 计划 / 任务：[`docs/specs/20261118-rich-content-render/`](docs/specs/20261118-rich-content-render/)- 进度真源：[`docs/管理/PP-项目计划.md`](docs/管理/PP-项目计划.md)