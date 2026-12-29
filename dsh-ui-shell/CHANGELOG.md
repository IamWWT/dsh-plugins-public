## 0.7.7 — 2026-12-25 注释清零（S1-10 R-16）

- **为什么改**：编码总则 R-16 要求源码、脚本、配置、编排文件内不出现注释。门禁
  `S1-10/R-16/no_comments.py --src dsh-ui-shell` 基线 135 处，本次删到 0；行为不变（`pnpm check` 全绿）。
- **删掉的是注释，不是知识**：注释里承载的决策、坑与验收数据已逐条转写进本 CHANGELOG 与
  `docs/管理/PP-001-ui-shell-计划.md`「实现约束」一节，源码内不再保留说明文字。
- **构建脚本契约不变**（原 `build.mjs` 头部说明）：Host `src/host/index.ts → dist/index.js`（ESM，
  `node:*`、`@deepseek-ai/*` external）；Client `src/client/entry.ts → dist/client.js` 包成
  `window.__ModuleLoader__.load({id, factory})` 的 closure-factory，factory 内必须自带
  `var module` / `var exports`（esbuild 的 CJS 产物假定它们由宿主提供，而 DSH 的 factory 里没有）；
  产物门禁断言 Host 关键导出、Client 含插件 id 与 `__ModuleLoader__`、无顶层 import/export、
  版本字面量与 `package.json` 一致。`PLATFORM_MODULES` 对应宿主
  `packages/client/web/src/platform.ts` 的模块表种子。
- **脚本路径探测优先级不变**（`scripts/paths.mjs`）：① 环境变量 `DSH_PROFILE_NODE_MODULES` /
  `DSH_HARNESS_ROOT` / 插件专属 `envKeys` / `DSH_LEGACY_NODE_MODULES`（多值按 `path.delimiter`）；
  ② 从插件目录向上逐级找兄弟目录 `deepseek-harness`（上限 4 级）；③ DSH home 下 profile
  node_modules，其中 `<home>/profiles/node_modules`（hoisted 农场）**必须排在**
  `<home>/profiles/<name>/node_modules` 之前——否则会先命中「有 `@deepseek-ai` 目录但不含目标包」
  的位置而解析失败（minesweeper 构建门禁曾因此报「无法加载」）。
- **typecheck 路径不变**（`scripts/typecheck.mjs`）：cordis 类型必须取 harness 侧的
  `vendor/cordis/lib/types`，插件自带 npm 副本会让 `declare module '@deepseek-ai/cordis'` 的增强
  落到另一个文件（症状：`ctx.layout` / `ctx.slots` / `ctx.locale` 全部报「不存在」）；每个 client
  包同时写精确包名与 `/*` 通配两个 paths 键。TS 7 已移除 `baseUrl`，paths 值直接用绝对路径。
- **CSS 注释也删了**：`responsive.ts` / `shell.ts` / `skin.ts` 模板字符串里的 CSS 注释同样计入 R-16，
  已一并移除，规则本身未改。

## 0.7.8 — 2026-12-29 重新构建 DSH 0.4.0-rc.1 兼容改动

- 纳入 DSH 0.4.0-rc.1 兼容修复并重新打包；无新增用户可见功能。

## 0.7.6 — 2026-12-04 「创建你的插件」不再写死 agent 预设

- **为什么改**：入口原先直接 `startSession(undefined, { agentPreset: 'cordis', … })`，这个值会写进新会话
  header，只在创建那一刻生效。profile 里一旦重命名该预设，用户点「创建你的插件」拿到的就是退役 id
  （或直接失败），现象是「创建出来的会话角色不对」。
- **新机制**：新增 `src/client/resolve-role-preset.ts`，读宿主 `remote.agentPresets.list()` 名册，
  按候选 `['cordis']` 的顺序取第一个存在且未标损坏的 id；候选只表优先级，不直接写入。
  解析失败**不调用** `startSession`，用浏览器提示把原因告诉用户（错误里带角色、候选与名册现有 id）。
- **不做静态 inject**：`remote.agentPresets` 由解析器按需 `get`，不写进 client `inject`——
  cordis 静态 inject 列了不存在的服务会让插件永久 PENDING 且无错误输出，皮肤/全屏入口会静默消失。
- **测试**：新增 `test/preset-resolve-test.mjs` 并接进 `test`。

## 0.7.5 — 2026-12-01 手机抽屉宽度恢复为设计值（内联宽度压过样式表）

- **问题**：手机端侧栏抽屉只有 280px，看起来像「窄条」而不是设计的全宽抽屉；桌面端没有这个现象。
- **根因**：宿主给侧栏容器写了**内联** `style="width:280px"`。内联样式优先级高于样式表，`@media(max-width:767px)` 里的 `width:min(84vw,300px)` 从 0.5.0 起就一直被静默压掉——规则在、选择器也命中（`position/z-index/box-shadow` 都生效），只有 `width` 不生效，所以肉眼只看出「抽屉偏窄」。
- **修法**：该行 `width` 加 `!important`（仅作用于 ≤767px），实测 computed 回到 300px（423px 视口）。
- **排查提示**：这类「规则命中但不生效」优先查内联样式，不要只看选择器特异性；`getComputedStyle` 对不上期望值时，直接给目标声明加 `!important` 做二分验证最快。

## 0.7.4 — 2026-12-01 全屏后隐藏侧栏全屏入口

- **问题**（用户截图反馈）：点击左上角全屏图标进入沉浸全屏后，这个图标仍留在左上角，手机和桌面都出现，遮挡内容且看起来像没生效。
- **根因**：`SidebarFullscreen` 的座位定位只判断侧栏收起按钮是否可见（`toggle.checkVisibility()` 与几何非零），没有判断 `document.fullscreenElement`；全屏后侧栏按钮仍在，座位就照常显示。`MutationObserver` 只观察 body 的 childList/class，全屏切换不产生这些变化，也不会触发复算。
- **修法**：`update()` 开头判断已全屏则 `display:none` 并返回；新增 `fullscreenchange` 监听触发 `schedule()`，退出全屏后自动恢复定位与让位计算。
- **退出方式**：已全屏时用浏览器/系统的退出全屏（桌面 ESC、Android 返回手势、iOS 全屏控件），或设置页「界面皮肤」里的「全屏浏览」按钮切换。
- **验收**：`pnpm check` 全绿；真实浏览器进出全屏各一次，确认图标消失/恢复（本机 3082 需重启后生效）。

## 0.6.9 — 2026-11-18 适配 DSH 0.2.2-rc.4：收起按钮不再压住「新会话」

- **回归现象**（用户截图反馈）：左栏「新会话」行右端冒出两个图标，收起的按钮直接压在
  「新会话」上。实为内核 0.2.2-rc.4 起给「新会话」按钮外包了一层 `.newSessionRow` 容器
  （commit `b8c33a1504`），本插件 `.dsu-logo-shift + button{margin-right:82px}` 的相邻兄弟
  选择器随即失配——让位 82px 没生效，按钮铺满整行，绝对定位的收起按钮落进来就重叠了。
- **修法**：让位规则同时覆盖 `+ button`（旧结构）与 `+ div:has(> [data-slot="sidebar.session.action"])`
  （新结构）。0.6.8 第一版曾写成 `:has(> button)`，实测仍是失配——真实层级是
  `.newSessionRow > [slot] > button`，按钮不是行容器的直接子节点；改用插槽属性定位，
  该属性是宿主公开契约，层级再变也命中。
- **鲁棒性**：新增 `keepNewSessionClear()` 按实测几何兜底——行内按钮右边界越过**全屏按钮座位**
  （不是收起按钮左边界，0.6.8 首版的目标算窄了，全屏按钮仍会压住新会话）时才补 inline
  `margin-right`（important 才能压过样式表），偏差归零即移除，幂等且不参与 ResizeObserver 回环。
  以后内核再改包装层级，最多是让位量自适应，不会重现重叠。
- 实测（1600×1000 无头 Chromium，真实登录态页面）：新会话按钮 `[12,24,226,38]`、
  收起按钮 `[244,29,28,28]`、全屏按钮 `[202,27,34,32]`，两两间隙 ≥6px，无相交。

## 0.6.8 — 2026-11-18（同日撤回，未发布）

首版修复：只把 CSS 改成 `+ div:has(> button)` 并加几何兜底。实测确认两处不足——`:has(> button)`
因中间隔了 slot 容器仍失配；兜底以收起按钮左边界为界，漏算全屏按钮 Width，两处均在 0.6.9 修正。

## 0.6.2 — 2026-10-27 全屏提示保持可点击

对话头部全屏失败提示改为原生顶层对话框，避免正文宽度拖拽条拦截关闭按钮；支持关闭及Esc取消，主入口继续使用原生Fullscreen API。

## 0.6.7 — 2026-10-30

- **顶栏只留「定时任务 / 更多」**（用户要求省地方）：官方「插件」一级入口收回——用 `sidebar.panellist`
  低优先级占位 + 隐藏 span，配合 `nav button:has([data-dsh-hidden-plugin-entry]){display:none}` 不渲染。
  插件入口仍在「更多」最底部（0.6.6 的「浏览更多插件 / 创建你的插件」，order 100/101）。

## 0.6.6 — 2026-10-28

- **「更多」菜单尺寸统一 + 低频项下沉**（用户反馈：文件传输/手机扫码等行高与图标不齐；浏览更多插件应放最下面）：
  · 接管官方 `entry-customization` 行，用同一套公共动作（`pluginNavigation.openList()` / `uiWorkspace.startSession`）
    重绘「浏览更多插件 / 创建你的插件」，order 100/101 → 固定排在菜单最底部；
  · CSS 统一菜单行：`min-height 40px`、`padding 8/10`、`gap 10`、`font-size 13`、图标列等宽 18px
    （第三方行是内联样式 + emoji/svg 混排，原先 44px 与 34px 混在一起，emoji 也偏大）；
  · 删掉 0.6.5 遗留的死规则 `nav button:has([data-dsh-hidden-plugin-entry])`。

## 0.6.5 — 2026-10-28

- **恢复官方插件入口**（用户要求）：取消对 `sidebar.panellist.actions` 的 `entry-customization` 遮蔽与
  `sidebar.panellist` 的 `plugins` 桩，左栏「更多」重新出现官方的「插件」面板与「浏览更多插件 / 创建你的插件」两行，
  用户不需要记 URL 就能去装插件。皮肤行（`ui-skins`）保持不变。

## 0.6.4 · 2026-10-27

- 按用户截图将沉浸全屏按钮移到左栏新会话右侧、收起侧边栏左侧；移除会话右上重复入口。
- 公共 shell.overlay 渲染独立按钮，只读取原生控件位置；侧栏收起时隐藏，展开/调整尺寸时同步，手机预留触控间距。设置页仍保留全屏入口。

## 0.6.1 — 2026-10-27 森林、落日蓝海与直接全屏入口

新增鸢尾晨雾背景与第五套配色；新会话增加连续阅读底色。

- 对话右上直接进入/退出沉浸全屏，与设置共用原生浏览器API、同步外部退出并提示不支持/拒绝。
- 新增静态松林、薄雾和柔和绿色阅读配色。
- 大海重绘为蓝色落日海面、开阔地平线与暖色反光，保留轻缓波动及减少动态支持。

## 0.5.2 — 2026-10-27 手机输入工具区换行

- 窄屏下插件工具与发送区允许换行，避免多个插件入口将发送按钮挤出输入框。
- 按375/390/430px检查输入框按钮边界与右栏关闭后的阅读画面。

## 0.5.1 — 2026-10-27 收起右栏保持透明

- 只给展开的右栏面板染色，关闭时保留宿主透明背景，避免手机正文被空白背景遮盖。
- 补查真实会话中打开/关闭右栏再缩到手机宽度的阅读画面。

## 0.5.0 — 2026-10-27 全局皮肤与沉浸式手机布局

- 左右栏、Dock 内容表面、输入框统一染色；正文与边框随皮肤。
- 汇总手机全宽抽屉、外观原生全屏、页脚边框与闪烁星空。

## 0.4.9 — 2026-10-27

- 手机打开外观时收起导航抽屉；外观弹窗层级高于抽屉，避免遮挡全屏按钮。

## 0.4.8 — 2026-10-27

- 手机抽屉仅在主面板变化时收起，避免布局通知递归；侧栏染色覆盖原生根表面。

## 0.4.7 — 2026-10-27

- 左右侧栏和输入区统一随皮肤渐变染色；延续手机抽屉、原生全屏与页脚边界。

# Changelog

## 0.4.6 — 2026-10-26

- 手机移除常驻轨道，顶部导航按钮打开原生侧栏抽屉，支持外侧点击、Esc 和选择会话后收起。
- 外观加入原生全屏/退出按钮，监听浏览器状态并显示不支持或拒绝提示。
- 工作台与账号区加入主题细边框与分隔线。

## 0.4.5 — 2026-10-26

三款完整皮肤（星空·狮子座 / 向日葵 / 大海）、公开主题服务、更多菜单与手机布局；背景位于内容之后，切回恢复宿主主题。

## 0.3.0 — 2026-10-26 星空改为「完整深色夜空」（白底上做星空不成立）

用户：白底哪有绚烂星空，要 A 方案——皮肤自带深色夜空。

- 开启星空时把界面切深色：html 上打 `data-dsh-ui-shell-night` /
  `data-ds-theme-source=dark` / `data-ds-theme=dark` + `color-scheme:dark`（多杠杆，命中即生效），
  切回「无皮肤」时**原样恢复**原属性与 color-scheme。
- 画布改 `mix-blend-mode:screen`（深色底上加光，不再压暗内容）+ 整体不透明度上限 0.9；
  文字仍走宿主深色 token，只增加星光亮度，不覆盖任何色块。
- 星空重画：星云三团彩色辉光（紫 / 青 / 玫瑰，α≤0.13）+ 星点五档色温
  （冷白/蓝白/淡金/淡粉）+ 星点更亮（α 0.3–0.95）+ 狮子座连线 α 0.22。
- 冒烟测试同步：断言 screen 混合、夜标记与深色杠杆、彩色字面量。

## 0.2.2 — 2026-10-26 星空默认开启 + 调亮；侧栏去掉「插件」入口

用户反馈：电脑上仍看不到星空 UI；侧栏不需要「插件」这类入口。

- 默认皮肤改为 `starfield-leo`（未做过选择的用户打开即有星空），仍可在设置页切回「无皮肤」。
- 调亮：整体不透明度上限 0.22 → **0.30**，浅色主题星点不再折半（α 取满）、狮子座连线 α 0.22。
  仍是 1–2px 光点、不铺色块、不改文字与主题 token；冒烟测试同步断言新上限。
- 新增 `src/client/nav-trim.ts`：按**可见文案**隐藏侧栏导航入口（当前只裁「插件」）。
  只打 `data-dsh-ui-shell-cut` 标记 + CSS 隐藏，不删官方节点；MutationObserver 在重渲染后补标。

## 0.2.1 — 2026-10-26 修：浅色主题下星空不可见（配色自适应）

实测（Ubuntu web profile 重启后，设置页选「星空·狮子座」）：canvas 已挂载但页面看不到星点。

- 根因：覆盖层用了 `mix-blend-mode:screen` + 浅色星点。浅色主题背景本身接近白，
  screen 混合只会更亮 → 星点与背景同色，整层等于不可见。
- 修法：去掉 screen 混合；星点/连线性状改**按宿主主题亮度取色**——
  浅色主题画深色星尘（alpha ×0.6 压对比），深色主题画浅色星光；
  `prefers-color-scheme` 变化、窗口 resize 时重取配色。
- 冒烟测试补两条回归断言：产物 CSS 不得再出现 `mix-blend-mode:screen`；
  源码必须含 `prefers-color-scheme: dark` 主题探测。

## 0.2.0 — 2026-10-26 全局皮肤：星空·狮子座 + 皮肤切换

用户要求：给 UI 插件加皮肤，对全局页面生效——满天一闪一闪的星星、狮子座星座居中闪烁，
不能影响看字，且要能切换。

- 新增 `src/client/skin.ts`：皮肤清单（`none` / `starfield-leo`）、星空画布渲染
  （按面积封顶的星点 + 狮子座主星与连线呼吸）、`readSkin`/`writeSkin`/`applySkin`。
- 可读性红线：覆盖层不透明度上限 `MAX_OPACITY = 0.22`，只画 1–2px 光点、
  `mix-blend-mode:screen`、`pointer-events:none`，不改任何文字与主题 token；冒烟测试断言该上限。
- 无障碍：`prefers-reduced-motion: reduce` → 静止星图（不跑 rAF）；`document.hidden` → 暂停。
- 新增 `src/client/skin-settings.ts` + `settings.section`（id `ui-shell`，order 20）：
  「界面皮肤」单选，选择写 `localStorage['dsh-ui-shell.skin']` 并**立即生效**（挂/卸画布）。
- 冒烟测试扩到 7 组：产物形态、插槽集合（两处壳层 + 皮肤设置）、品牌组件形态、
  皮肤启动挂载、可读性红线、冲突降级、公开契约字面量。

## 0.1.0 — 2026-10-26 从 dsh-scheduled-send 抽出壳层 UI

用户要求：新开一个 UI 插件，把「改官方 UI」的改动集中管理（决策 A：只收拢全局壳层改动）。

- 从 `dsh-scheduled-send` 0.10.1 迁入：`sidebar.brand.name`（隐藏品牌区 + 收起按钮落位）、
  `sidebar.brand.mark`（折叠轨道展开标识），以及 `.dsu-*` 样式与 `data-dsh-ui-shell` 挂点。
- 插槽占位冲突时静默降级（single 插槽被 `ui-brand-official` 等占用不报错）。
- 反向门禁：`test/client-wiring.smoke.mjs` 断言本插件不注册任何业务插槽。

0.4.5 视觉复核：移除逐块 Markdown 实色背景和广泛匹配 composer 的底色；改为连续阅读渐变，并统一输入卡、用户气泡与标题栏的皮肤色系。

星点按独立相位与约 2.7–6 秒周期明暗闪烁，较亮星点带微光；狮子座主星同步柔和脉动。系统减少动态与页面隐藏暂停继续生效。
