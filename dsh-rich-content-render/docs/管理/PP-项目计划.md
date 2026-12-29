# PP · dsh-rich-content-render 项目计划（进度真源）

- 版本：0.6.2（**修「代码视图吞源码」+ 代码模式改用宿主高亮源码 + 终端按钮靠右**；真 Chrome 显示契约 10/10）
- 更新：2026-11-27
- 现行规格：`docs/specs/20261118-rich-content-render/{spec,plan,tasks}.md`

## 一句话

把 DSH web 里 ` ```mermaid ` / ` ```svg ` / ` ```html ` 围栏就地渲染：mermaid/svg 出图、
html 进 **iframe 沙箱预览**（复用 DSH 文档预览的 sandbox 语义）；纯客户端插件，宿主只读，
mermaid/svg 重库走宿主包内惰性 chunk，**离线可用**。mermaid/svg 出图后可经右上角「放大」
或点图进入预览浮层自由缩放查看细节；mermaid 配色随应用背景明暗自动派生反差。

## 现状（0.6.2）

| 项 | 状态 | 证据 |
|---|---|---|
| 改名：包/条目/chunk/DOM 属性/类名/自检 | ✅ | `dsh-rich-content-render` / `rich-content-render` / `client.rich-content.js` / `data-dsh-rich-content` / `drc-*` / `window.__dshRichContentRender` |
| 判型：lang 白名单 + 内容强信号兜底 | ✅ | `src/client/detect.ts` classify(); smoke 正反例 ALL PASS |
| mermaid 渲染（0.2.x 行为保留） | ✅ | `chunk.renderMermaid`；A 组回归脚本已同步命名 |
| svg 渲染（DOMPurify svg profile 消毒） | ✅ | `chunk.sanitizeSvg`；smoke svg 判型 PASS |
| html iframe 沙箱（静态 sandbox="" / 含脚本 allow-scripts） | ✅ | `src/client/html.ts`；B 组验收脚本已就位 |
| **放大按钮 / 浮层 24× / 明暗反差（0.4.x）** | ✅ | `entry.ts` zoom 按钮 + `lightbox.ts` MAX_SCALE 24 + `theme.ts` 全量反差派生；隔离实例 3084 验收 **10/10** `ops/local/rich040-probe/verify-040.mjs` |
| 产物门禁（非 ESM、vm.Script、版本一致、chunk 引用、离线断言） | ✅ | `node build.mjs` 全绿；chunk 3.31MB / gzip 0.92MB |
| typecheck / smoke / render-modes | ✅ | `tsc --noEmit` 0 错误；smoke ALL PASS；真 Chrome 显示契约 10/10 |
| 打包 | ✅ | `dsh-rich-content-render-0.6.2.tgz` |
| 生产 3082 安装 / 重启 / 真页面复核 | ✅ 0.6.1 已上线 | 11-26 装 0.6.1 → 重启 → 真页面 11/11（中文按钮全中文） |
| 旧 mermaid 清理（顶层链接 / .pnpm 虚拟包 / lockfile / bundle） | ✅ | `node_modules` 无 `dsh-mermaid-render`；`.pnpm` 0 残留；lockfile 0 命中；dump-config mermaid 0 |
| 隔离实例 3084 | ✅ 0.6.1 已装 | test-home profile 依赖 0.6.1（store `.pnpm-store-061`），按需启动做验收 |

## 2026-11-26 0.6.x 记录（工具栏 + 下载 + 表格）

- 用户需求：mermaid 卡片要 WorkBuddy 同款形态（代码/图表切换、下载 SVG/PNG）；表格也要灵活模式（横向滚动、
  表头底色）。
- 实现：顶部工具栏（.drc-header：左 tab / 右放大·终端·下载）；下载下拉（SVG 直接导出、PNG 经
  SVG→Image→canvas 2×）；表格增强只加 CSS——选择器 `[class*="_tableScroll" i]`（宿主 CSS Modules local 名）。
- 0.6.0 → 0.6.1：页面 lang 晚于插件 apply 就绪导致中文界面按钮英文；改为可刷新引用 + lang 变化时刷新按钮。
- 验收：隔离 3084 与生产 3082 各 **11/11 PASS**（`ops/local/rich060-probe/verify-060.mjs`）：双 tab、
  下载 SVG/PNG 真实下载、终端、表格表头底色 + 滚动条常显、中文按钮；截图 `060-01/02/03/06/07`。

## 2026-11-24 0.5.x 记录（一键终端）

- 用户需求：任何代码块（不止 java/python/shell）都能加一个按钮，打开右侧展开栏的终端，方便顺手做 cmd 验证。
- 调查：宿主公开服务 `ctx.sidebarRight`（`commandTarget`/`openTabFromTarget`，与 Ctrl+` 同路径）；
  `ui-sidebar-terminal` 注册 kind=`terminal`；未注册 kind 会抛错，需先探测。
- 方案：插件不写 inject（宿主缺服务时渲染不受影响），`ctx.get` 动态取；普通代码块挂
  `[data-kind="plain"]` 纯按钮容器，mermaid/svg/html 卡片按钮区「查看代码/终端/放大」。
- 0.5.0 → 0.5.1：初版在 apply 时快照探测，隔离实例实测 `terminal:false`（服务/类型注册晚于插件 apply）；
  改为点击/扫描时动态探测 + 1.2 s 延迟补扫。
- 隔离 3084 验收 **9/9 PASS**（`ops/local/rich050-probe/verify-050.mjs`）：2 个普通代码块挂按钮、
  mermaid 三按钮、点按钮右侧打开终端且 xterm 挂载（tab=bash）、`terminal:true`/`plainTerminal:2`、无异常。
- 顺手修 test-home 旧数据：会话 workspace 指向已不存在的 `dsh-mermaid-render/test-home/workspace`，
  修正为 `dsh-rich-content-render/test-home/workspace`（3084 终端由此可正常启动）。

## 2026-11-24 0.4.2 记录（放大清晰度）

- 用户反馈：放大后图片模糊。
- 根因（24× 实测复现）：浮层画布常驻 `will-change: transform` → 浏览器预栅格化成位图 → 位图放大发虚；
  对照实验去掉 will-change 后同位置锐利（`ops/local/rich040-probe/blur-01-transform.png` / `blur-02-no-willchange.png`）。
- 修复：`styles.ts` 去掉常驻 will-change；`lightbox.ts` 仅拖动平移期间临时开合成层
  （pointerdown 开、pointerup/复位/关闭清），缩放保持矢量重绘。
- 隔离 3084（0.4.2）验收：24× 截图文字/线条锐利（`blur-042-24x.png`），拖动期 will-change=transform、
  松手恢复 auto；`pnpm check` 全绿。

## 2026-11-24 0.4.1 记录（放大 + 反差）

- 用户反馈（2026-11-23）：电脑端刚查看发现——需要右上角**放大按钮**，放大后能自由缩放查看图的细节；
  应用背景不同时 mermaid 颜色渲染反差不足。
- 改动：① `entry.ts` 卡片右上角新增「放大」按钮（`data-action="zoom"`，mermaid/svg 出图后显示，
  与「查看代码」并排、放大贴角；点按进浮层）；② `lightbox.ts` 缩放上限 8×→24×；③ `theme.ts`
  从背景亮度推断 `darkMode` 显式传给 mermaid + 覆盖 base 主题全部浅色默认变量（note/sequence/class/gantt/
  pie/state/error），12 色板按品牌色相绕环并随明暗整定。
- 关键排障：验证脚本初始发现"切 class 不改 token"——宿主把 `--dsw-alias-*` 定义在 **body** 上
  （深色=`body[data-ds-dark-theme]`），CSS 变量取最近祖先定义，html 层覆盖无效；验收改为覆盖 body 级 token。
- 隔离实例 3084 验收 **10/10 PASS**：B1 接管渲染 / B2 放大按钮可见有字 / B3 点按进浮层 /
  B4 滚轮放大达 24×（旧上限 8）/ B5 放大后拖动平移 / C1 深色 token 配色翻转（文字深→浅，反差派生生效）/
  C2 同 token 渲染一致 / C3 深色下保留浅色可读元素 / 无页面异常 / 自检 0.4.1。
- 版本 0.4.0→0.4.1：0.4.0 打包后发现放大按钮缺 `textContent`（B2 失败），修复后按 AGENTS「重打包必升版本」
  升 0.4.1 重新构建/打包/装隔离/验收。
- **0.4.1 生产安装（11-24）**：CLI 装 tgz → 重启 dsh-web（MainPID 更新）→ 软链实体核对 0.4.1 +
  独有构建串（zoom/放大/darkMode）→ 生产 3082 真页面复核 **10/10 PASS** → 删 0.3.0 旧 tgz →
  `.pnpm` 无残留实体 → `dump-config` 注册 `rich-content-render` 正常。
  生产 token 从 `~/.dsh/logs/dsh-web.out.log`（drop-in 20-stdout-file.conf 落盘）取最新一条。
- 生产 3082 尚未安装（待用户同意重启 `dsh-web`）。

## 2026-11-18 生产安装与验证记录（0.3.0 落地）

- 用户确认：mermaid 插件改名，支持 svg/html 渲染；HTML 沙箱**优先复用 DSH 自身能力**。
- 已确认上游事实：`CodeBlock` banner 显示围栏语言名（`data-text-interaction-exclude`）→ lang 白名单成为最可靠判型源；
  DSH 文档预览 HTML 用 `<iframe sandbox="" srcDoc>` / `<iframe sandbox="allow-scripts">` 隔离 → 插件沿用同语义，
  不复制上游私有组件，不进主页面 DOM。
- 目录级 `git mv`：`dsh-mermaid-render/` → `dsh-rich-content-render/`（26 个跟踪文件含中文文档一并迁移；
  未跟踪的 node_modules/dist/test-home 同步搬移，无数据丢失）。
- 构建链：`build.mjs` 输出 `dist/{index,client,client.rich-content}.js`，chunk 注册 id
  `"dsh-rich-content-render/client.rich-content.js"`；旧 `client.mermaid.js` 已从 dist 清理。
- smoke：mermaid/svg/html 判型正反例 + 产物 15 断言全 PASS。
- 回滚（回到 mermaid-only）：重装 `dsh-mermaid-render-0.2.0.tgz`（历史产物仍在归档）并移除新包依赖。

## 2026-11-18 生产安装与验证记录（0.3.0 落地）

- 打包：`npm pack` → `dsh-rich-content-render-0.3.0.tgz`（1.03 MB、29 文件）。
- 隔离实例 test-home：profile 依赖替换为 `dsh-rich-content-render file:...0.3.0.tgz`，lockfile 更新，
  node_modules 实体 0.3.0 就绪（pnpm 11.24.0，store `.pnpm-store-mermaid/v11`）。**3084 实例按用户要求不挂 systemctl**，
  隔离验证改为生产侧真浏览器探针为主。
- 生产 3082：profile `package.json` 依赖行 + bundles 替换为 `dsh-rich-content-render`（lockfile 同步更新）；
  `pnpm install` 完成；`.pnpm/` 残留旧 `dsh-mermaid-render@file+...` 虚拟包已删。
- 重启：`systemctl --user restart dsh-web` → MainPID 1744367→1768213，`ActiveState=active`，
  3082 监听正常；启动日志**无 skip / 无 rich-content / 无 mermaid 错误**；`dsh --profile web --dump-config`
  确认 `# == dsh-rich-content-render` → `id: rich-content-render` 注册且 **mermaid 0 残留**。
- 真页面复核（裸 CDP，1600×1000，`ops/local/upgrade-2026-11-18/`）：
  - 登录成功：`?token=` 换取 30 天 HttpOnly cookie（`dsh-auth-*`），页面 title「DSH 本地构建」，body 正常。
  - 插件 bundle 真实加载 **HTTP 200**：perf entries 聚合 URL 含 `dsh-rich-content-render/client.js`，
    `Network.responseReceived` 三组 `/plugins/??` 全部 200（rev 精确匹配才可服务；裸 fetch/curl 404 是
    DSH 资产服务的「组合 URL + 精确 rev + 鉴权」约束，非插件缺失——浏览器真实路径 200）。
  - `window.__dshRichContentRender` 自检对象存在：`chunk:"idle"`（惰性，页面无 rich 块时正常）、
    `hook:"missing"`、`htmlPreview:0`。
  - `consoleErrors=0 / exceptions=0 / failedRequests=0`；截图 `rich-3082.png`、报告 `rich-probe.json`、
    `fetch-check.json`。
- 备份：生产 + test-home 的 `package.json` / `pnpm-lock.yaml` → `ops/backup/rich-content-rename-20261118/`。
- 残余说明：顶层 `node_modules/mermaid@11.17.2` / `@mermaid-js` 保留（新包 devDependencies 声明，
  pnpm 正常 hoist，非孤儿；chunk 已内联 mermaid 11.17.2，运行时自包含）。

---

## 历史记录（0.1.0–0.2.0，dsh-mermaid-render 时期）

- 版本快照：0.2.0（**生产 3082 已生效**：15:56:10 重启；真实页面复核 10/10 PASS）
- 更新：2026-11-03
| 生产 3082 安装 | ✅ 2026-10-28 04:20 | `install-plugin.sh --apply`；profile 依赖行 + bundles（30 项）+ `node_modules/…/dist` 三处核对；`dump-config` exit 0、0 告警、组合树含 `id: mermaid-render` |
| 生产 3082 重启 + 生效（0.1.0） | ✅ 2026-10-28 04:27（用户重启） | 新页面 `window.__dshMermaidRender` = `{version:"0.1.0", chunk:"ready", hook:"ok"}`，聊天 3/3 出图 |
| 0.1.1（chunk 重试修复）装入生产 | ✅ 2026-10-28 04:55 | profile 依赖行指向 0.1.1，`dump-config` exit 0 |
| 生产 3082 重启 + 0.1.1 生效 | ✅ 2026-10-28 17:27（用户重启） | 页面 `version:"0.1.1"`；真实会话里聊天围栏 `state=done`、1 个 SVG / 8 个节点、`chunk:"ready"`、chunk 请求 200 |
| 0.1.2 在生产生效 | ✅ 2026-11-01 02:52 那次启动 | 本次启动的插件 combo 里含 `dsh-mermaid-render/client.js`，combo 内容 grep 到 `0.1.2` |
| 0.2.0 实现（及时性 + 图上码下 + 单处控件 + 预览浮层） | ✅ | `src/client/{entry,styles,strings,lightbox}.ts`，`node build.mjs` + typecheck + smoke 全绿 |
| 0.2.0 隔离实例 3084 真浏览器验收 | ✅ 29/29 | `test/verify-doc.mjs`（新增 A12 及时性 / A13 图上码下 / A14 单处控件 / A15 预览浮层）；截图 `test-home/shots/doc-02-source.png`、`doc-03-lightbox.png` |
| 0.2.0 装入生产 profile `web` | ✅ 2026-11-03 15:09 | `install-plugin.sh --apply` → `- 0.1.2 / + 0.2.0`；profile 依赖行指向 0.2.0 tgz；旧 0.1.2 tgz 同一步删除 |
| 0.2.0 生产生效（重启） | ✅ 2026-11-03 15:56:10 | 用户授权后 `systemctl --user restart dsh-web`；`active`、鉴权后 `/` = 200、`NRestarts=0` |
| 生产真实页面复核（新交互） | ✅ 10/10 | `ops/validation/mermaid-020-20261103/live-probe.mjs`：`version:"0.2.0"`、注入即预取（`chunk` idle→ready）、吐完到出图 **403 ms**（`lastLatencyMs` 267）、单处控件、图上码下、预览浮层（scale 1→2.61、translate(130px,70px)、× 关闭）、无页面异常 |
| inspector 实验组关闭生效 | ✅ 2026-11-03 15:56 | 重启后 `127.0.0.1:9230` 不再监听；index 插件清单里 `experimental-inspector`/`session-inspector`/`client-ui-stats` **0 引用**；崩溃计数 0 |
| 真实聊天里的 assistant 消息（含模型回复） | ✅ 2026-10-28 生产 3082 | 真实会话「dsh插件优化」：4 个代码块 / 3 个 mermaid 围栏 → **3/3 出图（SVG）、0 失败**，无页面异常；另文档预览面 `dsh-plugins-public/readme.md` 同样出图 |
| Windows 桌面版 | ⚠️ 未实测 | 纯客户端无 OS 分支；须在 Windows 侧复核 |

## 关键事实（免得后人重查）

1. 上游对话 Markdown 渲染器**没有** mermaid 分支：`packages/client/ui-primitives/src/markdown/render.tsx:409-441` 只特例 ` ```math `。
2. `mermaid` 不在 shiki 语法表（`highlight.ts:86-`），所以围栏**没有语言属性**，只能按内容首行判型。
3. 宿主没有 fence 渲染扩展点；`conversation.chat.node` 是节点级 keyed slot，遮蔽它等于重写整条 assistant 渲染。
4. 代码块的稳定钩子：`div.md-code-block` + `[data-code-block-content]`（`CodeBlock.tsx:188-209`）。
5. 插件自带惰性 chunk 的正规通道：`require.async('./client.<name>.js')` → `/plugins/<包名>/client.<name>.js?rev=…`（`packages/client/modules/src/client/system.ts:341-380`）。

## 下一步

1. Windows 桌面版复核（安装 + 渲染 + 离线）。
2. 真实**模型回复**里的流式出图尚未跑（要消耗一次会话调用）；当前证据是宿主同形状 DOM 的注入用例
   （隔离实例 A10 + 生产 live-probe P2/P3）。需要跑一次真会话再复核的话，说一声。
3. ~~纳入 git 跟踪~~ 已完成：`3450cf5`（26 个插件文件 + 根 progress 索引行）。

## 回滚

`dsh plugin --profile web rm dsh-mermaid-render` + 重启；插件不写数据，卸载即恢复原状（`[data-dsh-mermaid]` 与注入样式随插件卸载移除）。


## 已知体验点

- ~~懒渲染（滚进视口才出图）~~ 0.2.0 已移除该门控，改为**渲染串行排队**（并发 1）压 CPU 峰值。
- 首图仍要等 chunk 到位（3.31 MB / gzip 0.92 MB，本机实测 386 ms 含拉包）；跨公网隧道首次进入会更慢，
  之后走宿主 immutable 缓存。要再快只能预打包（把 chunk 提前 prefetch 到页面空闲期），当前未做。
- 预览浮层不响应「点遮罩关闭」（只 `×` / `Esc`），避免拖动结束时误关。

## 2026-10-28 04:40 生产事故：一次 chunk 404 导致永久失败（0.1.1 修复）

**现象**：用户重启 3082 后，页面里的 mermaid 围栏显示代码块 + 「图形渲染模块加载失败（离线包缺失或宿主版本变化）」，
但**新开页面**（我这边 Playwright）chunk 200、图正常出。

**定位**：用户页面在重启前就开着，插件是随后经 HMR 装载进这个页面的；那条 chunk 请求撞上 revision 竞态拿到一次 404，
而 0.1.0 的 `chunkGaveUp` 是**一次性永久放弃**，于是该页面此后所有 mermaid 都显示失败文案，直到刷新。

**修复（0.1.1）**：失败不永久放弃，按 1.5s/5s/15s 退避重试（最多 4 次），重试期间提示「正在重试加载」；
`health.chunkError` 留痕。旧页面的即时解法仍是刷新一次。

## 2026-10-28 04:55 安装事故：旧 tgz 删早导致 profile 悬空引用

打包 0.1.1 前删掉了 `dsh-mermaid-render-0.1.0.tgz`，而生产 profile 的 lockfile 仍引用它 →
`install-plugin.sh --apply` 失败（harness 吞掉真实报错，直跑 pnpm 才看到 `[ENOENT] … 0.1.0.tgz`）。
修复：把 profile `package.json` 依赖行改指 `0.1.1.tgz`（备份 `package.json.bak-mermaid-20261028`）→ `pnpm install` 成功。
**教训**（与 CMP-插件开发规范 §2.4 同源）：删旧 tgz 必须与改 profile 引用同一步完成。

## 2026-10-28 17:30 0.1.1 生产复核结论

- `window.__dshMermaidRender` = `{ version: "0.1.1", chunk: "ready", mermaid: "11.17.2", hook: "ok", rendered: 1, failed: 0 }`。
- 真实会话（`[e2e probe] scheduled-send`）里我自己那条 ```mermaid 围栏：`data-state=done`、`svg` 1 个、节点 8 个，页面无异常。
- chunk 请求：`200 /plugins/dsh-mermaid-render/client.mermaid.js?rev=44c827dd8d59`（单次命中，未触发重试路径）。
- 截图：`test-home/shots/prod-10-final.png`。

**体验待调（非缺陷）**：宽图在窄容器里整体缩小，节点文字偏小。可选改法：`themeVariables.fontSize` 13px→15px，
或 `.dmr-body > svg { width: 100% }`（会放大小图，也可能让超宽图更挤）。改动需再打一版（0.1.2）并重启。

## 2026-10-28 17:5x 0.1.2：切换控件挪到代码块右上角（用户提议）

**需求**：代码块右上角直接有「渲染 / 查看源码」切换，默认看渲染结果。

**实现**：
- 去掉原来的整条「mermaid / 源码 / 放大」横条与徽标，控件改为 `position: absolute` 落在
  `.md-code-block` 的顶栏（宿主该元素自带 `position: relative`，不需改宿主样式）；
- `--dmr-right` 由运行时量宿主工具栏按钮左边缘得出（`measureToolbarOffset`），出图后与窗口 resize 时重算，
  量不出来退回 72px；
- 默认仍是看渲染结果；按钮文案「查看源码」/「看图」+「放大」；放大浮层里控件回到浮层自己的右上角。

**验证**：隔离实例 3084（tgz 0.1.2）`test/verify-doc.mjs` → **16/16 PASS**；
几何实测（1400px 视口）：控件 x≈1206–1312，宿主复制/换行图标 x≈1318–1370，不重叠（截图 `test-home/shots/v012-corner.png`）。

**生产**：0.1.2 已装入 `~/.dsh/profiles/web`（依赖行指向 0.1.2 tgz，`dump-config` exit 0），待重启生效。

## 2026-11-03 生产 3082 崩溃（上游 inspector 帧预算算错）与处置

**现象**：14:17:43 `dsh-web` 以 exit 1 失败，`Restart=no` 所以没自愈；`/` 与公网入口全停。

**根因（上游，非本插件）**：`packages/experimental/inspector` 的 `InspectorSourceBuffer.setState()`
在保留态总字节越过 `maxFrameBytes`（默认 128 KiB，`host/bridge/controller.ts:18`）时**抛错**，
而调用点在 microtask 里（`shared/cordis/observer.ts:28` → `shared/cordis/publisher.ts:23`），无人 catch → 进程退出。
两处口径打架导致余量只剩约 120 字节：cordis tree 的采集上限被写成 `maxSourceFrameBytes − 4096`
（`host/plugin.ts:82`），而 `stateFits()` 又把同一份 4096 加回去（`buffer.ts:157-159`）。
本机 profile 装了 32 个 bundle，tree 逼近采集上限即必抛。

**处置**：14:39:20 重启恢复（`active`，鉴权后 `/` = 200，`NRestarts=0`）；上游源码未改（`git status --short` 干净）。
按用户决定 **B** 关闭该实验组：从 profile `dsh.profile.bundles` 移除
`@deepseek-ai/dsh-experimental-inspector-profile`（32 → 31，备份 `package.json.bak-disable-inspector-20261103_153146`），
连带停用 `experimental-inspector` / `session-inspector` / `client-ui-stats` 三个条目；重启后生效。

## 2026-11-03 15:56 重启生效记录

- 一次重启同时落地两件事：`dsh-mermaid-render` 0.1.2 → 0.2.0；profile bundles 32 → 31（移除 `@deepseek-ai/dsh-experimental-inspector-profile`）。
- 生效证据：`ActiveState=active`、`ExecMainStartTimestamp=15:56:10`、`NRestarts=0`、鉴权 `/` = 200；
  插件清单含 `dsh-mermaid-render/client.js`（combo 内 grep 到 `0.2.0`），inspector 三条目 0 引用，`9230` 端口消失。
- 回滚：`git revert 3450cf5` 或重装 0.1.2 tgz（`git archive` 可从历史重建），bundles 恢复用
  `~/.dsh/profiles/web/package.json.bak-disable-inspector-20261103_153146`；两者都需要再一次重启。

## 2026-11-27 0.6.2 记录（代码视图吞源码修复）

- 用户反馈（附截图）：bash 代码块只剩「bash」标签与「终端」按钮，原始命令看不到；并强调两种模式的区别——
  **代码模式要显示源码，mermaid/html 要显示渲染后的图**。
- 根因：0.6.0 的「同一份源码不出现两遍」规则 `.md-code-block:has(> [data-dsh-rich-content][data-state="done"]) > [data-code-block-content]{display:none}`
  漏了两个限定；普通代码块的纯按钮容器天生 `data-state="done"`，于是普通围栏的宿主代码区被整体藏掉。
- 改法：补 `:not([data-kind="plain"])` 与 `[data-view="chart"]` 两个限定；代码视图交回宿主自己的代码区
  （高亮 + 复制/换行控件），删掉插件自绘的无高亮 `pre`；`.drc-bar` 补 `display:flex` 让「终端」按钮靠右。
- 验证：新增 `test/render-modes.mjs`（真 Chrome 计算样式，10 条显示契约）——修复前 **4/10 失败**（症状与线上一致），
  修复后 **10/10 PASS**；`pnpm check` 全绿；`dist/client.js` 含 `not([data-kind="plain"])` 与版本串 `0.6.2`。
