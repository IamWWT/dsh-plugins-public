# tasks — dsh-rich-content-render v0.3.0

- 状态：**阶段 5-6 完成**（打包、隔离安装、生产安装、浏览器验证、旧包清理、证据落盘）。
- 更新：2026-11-18。

## 阶段 2 改名与契约

- [x] `git mv` 目录 → `dsh-rich-content-render`（26 跟踪文件含中文文档；未跟踪 node_modules/dist/test-home 一并迁移）
- [x] package.json：name/version 0.3.0/description/keywords
- [x] `src/shared/constants.ts`：PACKAGE_NAME / ENTRY_ID / CHUNK_FILE / VERSION 单一事实源
- [x] `cordis.patch.yml`：id=rich-content-render, name=dsh-rich-content-render
- [x] `build.mjs`：chunk 入口 `src/chunk/rich-content.ts` → `client.rich-content.js`；门禁随包名
- [x] `src/shared/rich-content.ts`（原 shared/mermaid.ts）：RichContentChunkApi { renderMermaid, sanitizeSvg }
- [x] `src/chunk/rich-content.ts`（原 chunk/mermaid.ts）：+ sanitizeSvg（DOMPurify svg profile）

## 阶段 3 实现

- [x] `detect.ts`：classify()（lang 白名单 → 内容强信号）；langOf()；looksLikeSvg/Html；sourceOf()
- [x] `src/client/html.ts`：createHtmlPreview — iframe sandbox=""|"allow-scripts" + srcDoc，复用 DSH 语义
- [x] `entry.ts`：三类型分发；kinds 计数；html 不走 chunk；类型变化重建；清理回收 iframe
- [x] `styles.ts`：dmr→drc；新增 `.drc-frame-zone`；模板字符串三反引号转义
- [x] `lightbox.ts` / `theme.ts`：类名与 import 路径同步
- [x] `strings.ts`：svgFailed / htmlPreviewTitle / htmlScriptNote（zh/en）

## 阶段 4 测试与文档

- [x] `test/smoke-test.mjs`：svg/html 判型正反例；产物门禁（client.rich-content.js、注册 id、离线）
- [x] `test/verify-doc.mjs`：A 组命名全量替换；B 组 B1-B6（svg 出图 / 静态 html sandbox="" /
      含脚本 allow-scripts+隔离 / 恶意 html 顶层导航被拦 / js 不误判 / 清理无残留）
- [x] 构建门禁：`node build.mjs` 全绿（index 191b、client 21KB、chunk 3.31MB/gzip 0.92MB）
- [x] typecheck：`tsc -p tsconfig.json --noEmit` 0 错误
- [x] smoke：ALL PASS（mermaid/svg/html 判型 + 产物 15 断言）
- [x] docs：spec.md / plan.md / README.md / CHANGELOG.md / 本仓 readme.md / progress.md

## 阶段 5-6 安装与验证

- [x] npm pack → `dsh-rich-content-render-0.3.0.tgz`（1.03 MB，29 文件）
- [x] 隔离实例 test-home：profile 依赖替换 + lockfile 更新 + node_modules 实体 0.3.0 就绪
      （3084 按用户要求不挂 systemctl；隔离验证以生产侧真浏览器为主）
- [x] 生产 3082：profile 依赖替换 `dsh-mermaid-render` → `dsh-rich-content-render 0.3.0`；
      pnpm install、重启 dsh-web（MainPID 更新、3082 监听、启动日志无 skip/无错误）
- [x] 旧 mermaid 清理：`node_modules/dsh-mermaid-render` 顶层链接已删、
      `.pnpm/` 残留虚拟包已删、lockfile 0 残留、dump-config mermaid 0 命中
- [x] 真页面复核：裸 CDP 探针（1600×1000）登录 3082 —— 页面 title「DSH 本地构建」、
      插件聚合 bundle HTTP 200 且含 `dsh-rich-content-render/client.js`、
      `window.__dshRichContentRender` 自检对象存在（chunk=idle 惰性符合无内容预期）、
      consoleErrors=0 / exceptions=0 / failedRequests=0；截图 + JSON 落盘
      `ops/local/upgrade-2026-11-18/rich-3082.png` / `rich-probe.json` / `fetch-check.json`
- [x] 备份：生产 profile package.json / pnpm-lock.yaml 备份至
      `ops/backup/rich-content-rename-20261118/`（test-home 同）
- [x] 交付报告：见会话交付说明；audit-workspace 复核遗留
      `02-项目/dsh-workspace.md` 缺失（存量，与本次无关）
---

## 0.4.1 迭代（2026-11-24：放大按钮 + 24× 缩放 + 明暗反差）

### 阶段 1-2 需求与设计（用户反馈）

- [x] 用户要求（对话确认）：电脑端要**右上角放大按钮**，放大后能自由缩放查看图细节；
      应用背景不同时 mermaid 颜色反差不足
- [x] 反差根因：mermaid base 主题大量变量按浅色背景设计（noteBkg #fff5ad、altSection white、
      gridColor lightgrey、vertLineColor navy、cScale 淡色板），且未传 darkMode → 派生分支
      （mkBorder/rowOdd/edgeLabelBackground）永远走浅色方向
- [x] 设计：① entry 增 zoom 按钮（done 且非 html 显示）；② lightbox MAX_SCALE 8→24；
      ③ theme.ts 从背景亮度推断 darkMode 显式传 mermaid + 覆盖全部浅色默认变量 + 12 色板 HSL 生成

### 阶段 3-4 实现与门禁

- [x] `src/client/entry.ts`：BlockState 增 zoom；attach 建 zoom 按钮（textContent=strings.zoom，
      data-action=zoom，与 toggle 并排、zoom 贴角）；setCodeOpen 控制显隐
      （done 且 kind!=='html'）；onClick zoom 分支进浮层
- [x] `src/client/lightbox.ts`：MAX_SCALE 24，轮/键盘/拖动逻辑不变
- [x] `src/client/theme.ts`：darkMode 推断（背景亮度 < 文字亮度）；surface/surfaceDeep/line/highlight/
      taskFill/doneFill 派生；note/sequence/class/gantt/pie/state/error 全变量覆盖；
      makePalette 按品牌色相 HSL 绕环 12 档（深色亮彩/浅色深彩）
- [x] `src/shared/rich-content.ts`：MermaidThemeVariables 全量扩展（60+ 键）
- [x] `src/client/strings.ts`：zoom 文案 zh/en
- [x] `test/verify-doc.mjs`：A8/A12d 控件数 1→2；新增 A16（放大按钮进浮层）
- [x] pnpm check 全绿（build 三产物 + typecheck 0 错误 + smoke ALL PASS）
- [x] 版本五处：0.4.1（package.json / constants.ts / tgz / README/CHANGELOG / profile 依赖行）

### 阶段 5-6 安装与验证

- [x] npm pack → `dsh-rich-content-render-0.4.1.tgz`（1.03 MB，29 文件）
- [x] 隔离实例 test-home：依赖 0.4.0→0.4.1（store `.pnpm-store-040` 工作区内绕开 EROFS），
      实体版本与独有构建串（zoom/放大）核对一致
- [x] 隔离实例 3084（手动 node bin.ts + DSH_HOME=test-home 启动）真浏览器验收
      `ops/local/rich040-probe/verify-040.mjs` **10/10 PASS**：
      B1 接管渲染 / B2 放大按钮可见有字 / B3 点按进浮层 / B4 滚轮达 24×（>8 旧上限）/
      B5 放大后拖动平移 / C1 深色 token 配色翻转（文字深→浅，反差派生生效）/
      C2 同 token 渲染一致 / C3 深色下保留浅色可读元素 / 无页面异常 / 自检 0.4.1
- [x] 0.4.0 教训：打包后发现 zoom 按钮漏 textContent（B2 红）→ 修复后**升版本 0.4.1**
      重新构建/打包/装隔离/验收（AGENTS：重打包必升版本，pnpm 按 integrity 判定）
- [ ] 生产 3082 安装（待用户同意重启 `dsh-web`）：
      `cd ../deepseek-harness && DSH_HOME=~/.dsh pnpm dsh plugin --profile web add <abs>/dsh-rich-content-render-0.4.1.tgz`
      → 重启 → 真页面复核（放大按钮 / 24× / 明暗反差）→ 同步删除 0.3.0 旧 tgz
      → 更新生产 profile 依赖行

## 0.4.2 迭代（2026-11-24：放大清晰度）

- [x] 用户反馈：放大后图片模糊
- [x] 根因复现：浮层画布常驻 `will-change: transform` → 预栅格化成位图 → 24× 位图放大发虚；
      对照实验（去掉 will-change 后同位置锐利）截图对比
- [x] 修复：styles 去掉常驻 will-change；lightbox 拖动期临时开合成层（pointerdown/up/reset 清），
      缩放保持矢量重绘
- [x] pnpm check 全绿；版本 0.4.2（package.json / constants / tgz / 文档 / profile 依赖行）
- [x] 隔离 3084（0.4.2）验收：24× 锐利截图、拖动期 will-change=transform 松手恢复 auto
- [ ] 生产 3082 安装 0.4.2（CLI → 重启 → 实体/构建串核对 → 真页面复核 → 删 0.4.1 旧 tgz）

## 0.5.1 迭代（2026-11-24：任何代码块一键终端）

- [x] 调查宿主公开扩展点：ctx.sidebarRight（commandTarget / openTabFromTarget），与 Ctrl+` 同一路径；
      终端类型未注册会抛错 → 需先探测；先例 dsh-superagent-local / dsh-workbench-dock
- [x] entry.ts：drc-bar 增「终端」按钮（查看代码/终端/放大），点击 openTerminal
- [x] entry.ts：普通代码块（classify undefined）挂 [data-kind="plain"] 纯按钮容器，只多一个终端按钮
- [x] 动态探测（0.5.0→0.5.1）：ctx.get 每次取服务 + sidebarRightTabs.get('terminal')；
      延迟 1.2s 补扫；缺失时一行可见提示不静默
- [x] styles：plain 容器不占块级布局、不画边框、按钮行贴代码区下方右侧
- [x] strings：终端/悬停/不可用/无会话/失败 中英文案
- [x] pnpm check 全绿；版本 0.5.1；tpkg 0.5.1（26 文件，旧存档清理后少 3 个）
- [x] 隔离 3084 验收 9/9：2 普通代码块挂按钮、mermaid 三按钮、点按钮开终端 xterm 挂载、terminal:true
- [x] 修正 test-home 旧会话 workspace 路径（dsh-mermaid-render → dsh-rich-content-render）
- [ ] 生产 3082 安装 0.5.1（CLI → 重启 → 实体核对 → 真页面复核 → 删 0.4.2 旧 tgz）

## 0.6.1 迭代（2026-11-26：WorkBuddy 同款工具栏 + 下载 + 表格）

- [x] 调查 WorkBuddy 形态：代码/图表双 tab、下载 SVG/PNG；宿主表格现状（hover 才出滚动条、无表头底色）
- [x] entry.ts：卡片顶部 .drc-header（左 tab 组 / 右放大·终端·下载 + 下拉菜单）
- [x] 视图切换 setView：图表只看渲染结果、代码只看源码；控件显隐随状态
- [x] 下载：SVG（已消毒标记直出）、PNG（SVG→Image→canvas 2×→toBlob）；失败给提示
- [x] styles：工具栏/tab/下拉菜单样式；表格增强（[class*="_tableScroll" i]：滚动条常显、表头底色、行悬停）
- [x] strings：图表/代码/下载/下载 SVG/下载 PNG/下载失败（中英）
- [x] 语言跟随修复（0.6.0→0.6.1）：strings 可刷新 + lang 变化刷新按钮
- [x] pnpm check 全绿；版本 0.6.1；tgz 0.6.1（26 文件）
- [x] 隔离 3084 验收 11/11（双 tab/下载 SVG+PNG/终端/表格/中文按钮）
- [x] 生产 3082 安装 0.6.1 → 重启 → 真页面 11/11（中文按钮全中文）

## 0.6.2 迭代（2026-11-27：代码视图吞源码修复）

- [x] 复现：真 Chrome 计算样式跑显示契约 → `plain · 宿主源码可见` 得 `display=none`，与用户截图一致
- [x] 根因定位：`.md-code-block:has(> [data-dsh-rich-content][data-state="done"]) > [data-code-block-content]`
      缺 `:not([data-kind="plain"])` 与 `[data-view="chart"]`；plain 容器天生 done → 普通围栏源码被藏
- [x] styles：规则补两个限定；`[data-view="code"]` 交回宿主代码区；删 `.drc-source`；`.drc-bar` 补 `display:flex`
- [x] entry.ts：删除自绘 `sourceEl`（不再重复宿主源码，也无无高亮 pre）
- [x] `test/render-modes.mjs`：10 条显示契约（plain/mermaid/html × 图表/代码），真 Chrome；接入 test 与 check
- [x] `pnpm check` 全绿（build + typecheck + smoke + render-modes 10/10）
- [x] 版本 0.6.2（package.json / constants / README / CHANGELOG / PP 计划 / spec）
