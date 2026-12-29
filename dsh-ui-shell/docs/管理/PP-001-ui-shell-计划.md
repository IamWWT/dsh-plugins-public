# PP-001 · dsh-ui-shell 计划

## 当前状态（2026-10-27）

- 当前版本 **0.6.4**（`package.json.version` = 0.6.4）。
- **已装 `~/.dsh/profiles/web` 并在运行**：`dsh-web` 2026-10-27 17:22:50 重启，
  本体只绑 `127.0.0.1:3082`（公网经 Cloudflare Tunnel https://remote.example.com）；源码干净。
- 0.6.4 已通过生产验收（2026-10-27 14:06）：**全屏按钮移到左栏「新会话」右侧**，桌面 34px / 手机 44px
  触控目标，收起侧栏时隐藏；0.6.3 仅在隔离环境验证。
- 未验证：Windows desktop、真实手机 WebView。

| 项 | 内容 |
|---|---|
| 目标 | 官方壳层 UI 集中到一个插件，业务 UI 留在各自插件（BRD-001 决策 A） |
| 首发版本 | 0.1.0（2026-10-26） |
| 来源代码 | `dsh-scheduled-send` 0.10.1 的 `ui.BrandHidden` / `ui.BrandShift` 与 `.dss-logo-shift` 样式 |
| 契约 | 公开 theme/layout 服务与品牌/更多/设置/overlay 槽；无 Host 业务逻辑，详见 README |
| 门禁 | `pnpm check` = 构建 + typecheck(0 错误) + `node --check` + 客户端接线冒烟 |
| 装机 | `dsh plugin --profile web add <tgz>`；重启后肉眼核验品牌区/收起按钮/折叠轨道 |
| 回滚 | 通过官方 CLI 重装安装前备份 tgz 后重启；不回退数据库 |


前轮版本 0.5.2：Ubuntu/Node 24 完整 check、隔离和生产真实浏览器验收通过（历史记录）。生产部署结果以 [跨插件接续任务](../../../docs/管理/PP-任务-20261026-插件优化接续.md) 为准。Windows 未实测。

## 0.6.2 设计与验收

新增fullscreen.ts共享原生全屏动作/状态，注册会话utilities公开列表槽；nature-scenes.ts自持蓝海/森林绘图，无图片外发。森林不启动帧循环，海洋保留减少动态和隐藏暂停。完整check已通过；隔离与生产的桌面/手机截图、全屏与降级结果归跨插件任务清单。

鸢尾晨雾背景已内嵌为 WebP，资源与完整生成提示词见 [BRD-002](../需求/BRD-002-鸢尾背景资源.md)。最终完整 check、隔离加载和生产验收均通过；375/390/430px 与桌面截图已人工查看。生产对话头部原生全屏、外部退出同步、不支持提示及关闭按钮均可操作；失败提示使用原生 dialog 顶层，避免正文拖拽条拦截。五款皮肤的正文、链接、左右栏和输入框同步调色。最终部署时间为 2026-10-27 13:21:13 CST，Windows 与实际手机 WebView 未实测。

## 0.6.4 左栏入口验收

全屏位于新会话与收起按钮之间。组件生命周期由公开 shell.overlay 管理，通过宿主 react-dom.createPortal 将自有按钮放到 body，仅读取原生行几何信息；不改写新会话动作、原生控件或宿主状态。避免移动端抽屉的堆叠上下文拦截点击，桌面34px控件、手机44px触控目标。resize/变更观察器卸载时清理，收起侧栏时隐藏。0.6.3仅在隔离环境验证，发现手机层级问题后升为0.6.4。最终结果见跨插件清单。

## 实现约束与坑（0.7.7 注释清零转写）

R-16 清零后，原先写在源码/脚本/配置注释里的决策与坑记录在这里：

### 插件边界

- 归属边界（用户 2026-10-26 决策 A）：本插件只管**官方壳层**——侧栏品牌区、官方「收起侧栏」按钮落位、全局皮肤与手机布局；各插件自己的面板/任务页/设置卡仍留在各自插件，本插件不渲染业务内容、不提供跨插件注册表、不依赖其他插件。历史：品牌区两处最早长在 `dsh-scheduled-send` 0.9.2–0.10.1，集中到本插件后由 ui-shell 单独持有。
- `src/host/index.ts` 保留空入口：DSH bundle patch 按包名 insert 一个 cordis 插件，必须导出 `name` / `apply`；`VERSION` 供版本五处同步与产物门禁核对。无 Host 逻辑：不注册路由、不读写 settings、不调模型。
- `src/shared/constants.ts` 是版本与身份单一事实源，被 Host 与 Client 入口共用、构建期 esbuild 内联。
- `cordis.patch.yml` 只有一条 `insert`：`id` = profile 条目 id = cordis entry 名 = 源码 `name` = 客户端 `name`；不声明 inject 与 config。

### 客户端接线（entry.ts）

- `remote:agentPresets` **不放进静态 inject**：cordis 静态 inject 列了不存在的服务会让插件永久 PENDING 且无任何错误输出，宿主没有该 remote 命名空间时皮肤/全屏入口静默消失；解析器改为按需 `ctx.get('remote:agentPresets')`，服务缺失时抛错给用户。
- 「创建你的插件」的角色预设：候选 `['cordis']` 只表示**优先级**，不是写进会话的值；最终 `agentPreset` 必须来自宿主名册且未标损坏，一个都没有时**抛错**（带角色、候选与名册现有 id，用户可自助定位），不静默换预设、不调用 `startSession`；错误用浏览器 `alert` 可见（入口是点击触发，不做静默失败）。
- 宿主 react 由 entry 注入（插件内不 `import react`，避免第二份实例）。
- 「更多」菜单：接管官方 `entry-customization` 行（`priority:-10` 遮蔽原行），用公共动作 `pluginNavigation.openList` / `uiWorkspace.startSession` 重绘「浏览更多插件 / 创建你的插件」，`order` 100/101 固定排最底；顶栏「插件」位由 `sidebar.panellist` 占位 + 隐藏 span，入口统一收进「更多」；0.7.0 起「代码评审」「免费搜索」一级入口同样遮蔽，并在「更多」里重建，打开走 `ctx.layout.selectPanel`（两者都注册了 main panel，与点一级入口同一路径）。菜单图标统一 16px、`currentColor` 描边。
- 全屏与让位：`keepNewSessionClear()` 按实测几何兜底——`shell.ts` 的静态 CSS 按结构命中（`+ button` / `+ div:has(> [data-slot=…])`），内核改包装层级就会静默失配、两个按钮压住「新会话」（2026-11-18 升 0.2.2-rc.4 实测回归）。兜底只在行内按钮右边界越过全屏按钮座位时补 inline `margin-right`（需 `!important` 压过样式表），偏差归零即移除，幂等且不触发 ResizeObserver 回环；只处理含 `[data-slot="sidebar.session.action"]` 的「新会话」行。
- 全屏后隐藏侧栏全屏入口：`update()` 开头判断 `document.fullscreenElement` 则 `display:none`（用户 2026-12-01 反馈放大后标识仍留左上角）；退出走 ESC / 系统手势 / 设置页「全屏浏览」开关。`MutationObserver` 只观察 body，全屏切换不产生 DOM/class 变化，故必须显式监听 `fullscreenchange` 触发复算。
- 手机抽屉关闭：`MobileNavigation` 点击目标 `[data-row-key^="session:"]:not([aria-description])`（非 button）后关闭——原生会话行自己处理选中，仅在其 click 之后再收起；Esc 与面板切换同样收起。

### 壳层 CSS（shell.ts / responsive.ts）

- 品牌区移除后用「打标记类 + 纯 CSS」而非移动 DOM：宿主折叠动画会重渲染吞掉 DOM 移动。定位锚点：品牌 span 所在的 `div[data-window-drag]`，行内最后一个不含 `data-dsh-ui-shell` 标记的按钮即官方收起按钮；macOS 顶栏布局下它不在本行 → 找不到时只隐藏品牌不移位；不支持 `:has` 的浏览器同样只隐藏品牌。
- 让位覆盖两种形态：`+ button`（0.2.1 及以前，兄弟就是新会话按钮）与 `+ div:has(> [data-slot="sidebar.session.action"])`（0.2.2-rc.4 起外包 `.newSessionRow`，真实层级是 `.newSessionRow > [slot] > button`，`:has(> button)` 也失配——0.6.8 首版踩过，改用宿主公开契约插槽属性定位）。收起按钮绝对定位 `top:calc(100% + 9px)`（top 100% + 行距 4 + (38-28)/2 = 9）与按钮垂直居中，右端 82px（手机 92px）让位。
- `[data-dsh-ui-shell="mark"]` 插槽双用途：展开态品牌区隐藏，折叠轨道 `railMark` 内显示为「展开侧栏」标识（默认 `display:none`，仅 `railMark` 内显示）。
- 手机抽屉宽度必须带 `!important`：宿主给 `sidebarCol` 写了内联 `style="width:280px"`，内联优先于样式表，0.5.0 起手机全宽抽屉一直静默失效（抽屉停在 280px）；2026-12-01 实测加 `!important` 后 computed 回到 `min(84vw,300px)`，仅作用 ≤767px。排查提示：规则命中却不生效先查内联样式。
- 「更多」菜单统一形态：行高 40px、内边距 8/10px、字号 13px、图标列 18px + 10px 间距，覆盖其他插件行的内联 44px/16px；无图标行用伪元素（中性小圆点）占同一图标列；下拉背景改不透明主题底色 + 细边框 + 阴影（原 translucent 在皮肤上透出背景、对比不稳）；带本插件彩色图标行时 `min-width:520px` 改 2 列网格，窄屏单列。
- 顶栏「代码评审」「免费搜索」由宿主固定机制渲染（不走 panellist 组件），按行按钮 `aria-label` 隐藏；`data-dsh-hidden-plugin-entry` / `data-dsh-hidden-panel-entry` 占位隐藏。
- 手机端右栏保留内容与关闭控件，但不再预留窄网格轨道；抽屉遮罩 `dsu-drawer-scrim` 与 `dsu-mobile-menu` 只在侧栏展开时显示。

### 皮肤（skin.ts / skin-settings.ts / nature-scenes.ts）

- 皮肤选择存 `localStorage['dsh-ui-shell.skin']`，Host 侧无状态；存储不可用时当前选择仍可用（空 catch）。
- 主题只走公开 `theme.register/setTheme`，不直接改宿主主题属性；`createSkinController` 在皮肤互切时保留宿主原偏好（`dsh-ui-shell.previous-theme`）并在退出/卸载时恢复。设置异步落地可能重置临时注册主题，故通过公开 `theme/change` 事件在宿主快照被消费后经 `queueMicrotask` 对账，避免选中皮肤被冲掉。
- CSS 里代码阅读蒙版是连续渐变，正文保持自然流；星空/海/森林由本地 Canvas 或内嵌 WebP 绘制，森林始终静止（不启动帧循环）。`nature-scenes.ts` 本地画面：远处地平线宽而安静、不规则波峰；重叠不规则枝干构成柔和冷杉剪影，无霓虹边缘。
- `fullscreen.ts`：会话工具栏与外观设置共用原生全屏动作，支持外部退出同步与不支持/拒绝提示。

### 脚本（build.mjs / scripts/paths.mjs / scripts/typecheck.mjs）

- `paths.mjs` 探测优先级：① 环境变量 `DSH_PROFILE_NODE_MODULES` / `DSH_HARNESS_ROOT` / 插件专属 `envKeys` / `DSH_LEGACY_NODE_MODULES`；② 从插件目录向上逐级找兄弟 `deepseek-harness`（上限 4 级，`DSH_HARNESS_DIR` 补充）；③ DSH home（`DSH_HOME` 优先，回退 `DSH_HOME_DIRS`，默认 `.dsh`）下 profile node_modules——`<home>/profiles/node_modules`（hoisted 农场）必须排在 `<home>/profiles/<name>/node_modules` 之前，否则先命中「有 `@deepseek-ai` 但不含目标包」的位置而失败（minesweeper 构建门禁曾报「无法加载」）。
- `findTypeRoots` 除 `<dir>/@types` 还补探 pnpm 虚拟 store（`@types+<pkg>@<ver>`），并按包名去重；否则 react/react-dom 类型缺失，客户端 typecheck 报 TS2307 `Cannot find module 'react'`。
- `typecheck.mjs` 把类型指向 harness 源码树（npm 上同名 tarball 的 `lib/types` 落后于源码）；cordis 类型取 harness `vendor/cordis/lib/types`，因为 `declare module '@deepseek-ai/cordis'` 的增强按解析到的文件生效，插件自带副本会让 `ctx.layout` / `ctx.slots` / `ctx.locale` 全部报「不存在」；每个 client 包写精确包名 + `/*` 通配两个 paths 键；TS 7 已移除 `baseUrl`，paths 值用绝对路径。
- 构建契约：Host `dist/index.js`（ESM，`node:*`、`@deepseek-ai/*` external）；Client 包 `window.__ModuleLoader__.load({id, factory})`，factory 内自带 `var module` / `var exports`（esbuild CJS 产物假定宿主提供，而 DSH factory 没有），`PLATFORM_MODULES` 取自宿主 `packages/client/web/src/platform.ts` 模块表种子；产物门禁断言 Host 关键导出、Client 含插件 id 与 `__ModuleLoader__`、无顶层 import/export、版本字面量与 `package.json` 一致。
