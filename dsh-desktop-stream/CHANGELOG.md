# CHANGELOG — dsh-desktop-stream

遵循“每次重打包必升版本号”（同版本号 tgz 覆盖不会重解压，见 CMP-插件开发规范 §2.4）。

## 0.4.6 — 2026-12-29 重新构建 DSH 0.4.0-rc.1 兼容改动

- 纳入 DSH 0.4.0-rc.1 兼容修复并重新打包；无新增用户可见功能。

## 0.4.5 — 2026-12-25 代码注释清零（S1-10 R-16），理由与踩坑迁入文档

- **为什么改**：S1-10 R-16 要求源码、脚本、配置与编排文件内不得出现供人阅读的文字（行注释、块注释、JSDoc、注释掉的代码、`TODO`/`FIXME`），只放行首行解释器指令、编码声明、工具指令与文件头许可证头。原代码注释承载的决策、理由与踩坑按 R-17 迁出，不丢信息。
- **删除范围**：手写 `src/`（不含 `src/vendor/`）、`test/`、`scripts/` 共 34 个文件 1412 处门禁命中；`cordis.patch.yml` 全部注释（配置值一字未改）；`docs/manual.html` 的生成器说明行。vendored noVNC/pako 另计 3491 处，同样只删注释、可执行语句与字符串未动。
- **保留**：四类放行形态——`#!/usr/bin/env node`、`/* @__PURE__ */` 与 `eslint-disable` 工具指令（指令条数与改动前一致，且不带说明文字）、vendored 文件的 MPL-2.0 / BSD 许可证头。`src/vendor/novnc/core/base64.js` 的 MPL 头只调整换行使 "Mozilla Public License" 落在同一行（字句未变），并删掉同处非许可证文本的来源引用行；改动已登记 `src/vendor/novnc/MODIFICATIONS.md` 第 3 条（MPL-2.0 §3.1）。
- **迁出去向**：手写代码里的「为什么这么写 / 实测踩到的坑 / 安全不变量 / 回归史 / 测试替身的模拟理由」整理成 [`docs/设计/SAS-20261225-实现约束与踩坑.md`](docs/设计/SAS-20261225-实现约束与踩坑.md)；`cordis.patch.yml` 的逐键语义补进 README §5 配置表（部署字段与 `settings` 组的分层约定、每个键的默认值与约束）。
- **构建变化**：`scripts/build.mjs` 在产物门禁之前对 `lib/index.js` 与 `lib/client.js` 做一次词法感知的去注释（跳过字符串与正则字面量），使 `lib/` 产物本身也不再携带 esbuild 的 `// src/...` 路径标注与 `/* @__PURE__ */`，门禁对整个插件目录可复现为 0。
- **一处非纯删除的代码改动**：`scripts/typecheck.mjs` 里匹配块注释的正则原先写作 `/*[\s\S]*?*/`，S1-10 门禁的朴素扫描会把它当成未闭合注释；改成等价字符类写法 `/[/][*][\s\S]*?[*][/]/g`，语义不变。
- **验证**：`node scripts/build.mjs` 通过（产物门禁 + 版本门禁 + 双 tsconfig 类型检查 0 错误）；`node test/unit.test.mjs` 109/109、`node test/smoke-test.mjs` 26/26 全过；`no_comments.py --src dsh-desktop-stream` 检查 95 个文件命中 0、判不出 0；vendored 目录 `node --check` 54 个 `.js` 全通过，去注释前后 `esbuild --minify-whitespace` 产物逐字节相同。未在真实浏览器 / 真实 X11 上复测，测试沿用替身。
- **回滚**：`git revert <本版提交>` 后重新 `node scripts/build.mjs && npm pack`，profile 依赖行改回 0.4.4。

## 0.4.4 — 2026-11-26

### 修正

- **「更多」里点「远程桌面」没反应**（用户 2026-11-26 反馈）：0.4.2 把客户端 `inject` 收窄为
  `['slots','configForms']` 时误删了 `layout`，而菜单行的打开动作走 `ctx.layout.selectPanel` ——
  Cordis 对未声明服务的取用会抛错，表现就是点击后面板不出现。现恢复
  `inject = ['slots','layout','configForms']`，并在 `layout.selectPanel` 缺失时输出
  `console.warn` 诊断（不再静默无反应）；构建门禁新增断言：客户端 inject 必须含 `layout`。
- **移动端点击后收起抽屉侧栏**：`max-width:767px` 下选中即 `layout.toggleSidebar()`，避免侧栏盖住刚打开的面板。

### 变更

- **菜单位置提前**：`sidebar.panellist.actions` 的 `order` 从 30 改为 **-50**，紧跟在
  「远程」（`ds-harness-remote`，order -100）之后，与它一起成为「更多」的前两行
  （用户 2026-11-26 要求「远程和远程桌面放到更多的前两个」）。

## 0.4.2 — 2026-11-26

### 变更

- **「远程桌面」入口收进左侧栏顶部「更多」菜单**（用户 2026-11-26 要求）：不再注册
  `sidebar.panellist` 一级入口（不再占顶部列表一行），改为注册 `sidebar.panellist.actions`
  （id `desktop-stream-more`，order 30），用与上游 ui-shell「皮肤/代码评审/免费搜索」同一套
  `MenuItemButton` 渲染一行「远程桌面」；打开方式走宿主 `layout.selectPanel('desktop-stream')`。
- **删除「流畅」以下的全部档位**（用户原话「最低标准要求流畅，流畅以下的全部删除掉」）：
  画质档位从 4 档减为 3 档（流畅 0.5×/8fps/low · 均衡 0.75×/12fps/balanced · 清晰 1×/12fps/balanced），
  `0.4` 缩放档与 6fps 档不再存在；「省流模式」这个会话级覆盖整体移除（`saverMode` 字段、路由白名单、
  审计 `saver` 段、面板按钮全部删除）。自动降档/网络自适应最低只能到「流畅」（下标 0），不会再算出
  0.4 或 6fps。

## 0.4.1 — 2026-11-26

### 新增

- **H.264 控制面输入注入**（工作树中已有未发布代码，本次随版本一并发布）：`POST /api/desktop-stream/input-event`
  把指针/键盘事件注入到 H.264 通道，带坐标白名单、按键白名单、批量上限、移动合并与每秒事件限流；
  控制态由宿主独立复核（不信任客户端自称）。共享纯逻辑见 `src/shared/input.ts`、宿主侧见 `src/host/input.ts`。

### 修复

- **适配 deepseek-harness 0.2.3-alpha.2**：上游已移除 `connection.requestRejection()`，页面顶部红条
  因此报 `connection.requestRejection is not a function`。改为在 HTTP prefix 与两个 WS upgrade（`/ws`、`/h264`）
  上显式声明 `auth: 'required'`，由 webServer 的 `webserver/authorize` 监听者（Host/Origin 围栏 + `dsh-auth` cookie）
  统一裁决；`inject` 从 `['webServer','connection']` 收窄为 `['webServer']`。
  - **可观测性降级说明**：旧实现会在 handler 内为未登录请求写 `auth-reject` 审计；改造后这类请求在进入 handler 前
    就被 webserver 拒掉，插件无法再记录 `auth-reject`。这是可观测性降级，**不是安全降级**（鉴权仍是同一份实现）。
    插件继续记录 `lan-reject` 及其余业务审计。

### 变更

- **入口迁移**：左侧栏底部 `sidebar.footer.action` 的「桌面远程」入口移到左侧**顶部面板列表**
  `sidebar.panellist`，与「插件 / 定时任务 / Review」等面板完全同一套行 UI（16px 显示器线框图标 + 标题行，
  可 pin/unpin；unpin 后收进「更多」菜单）。旧页脚挂载点已删除。

## 0.4.0 — 2026-10-30（合并 H.264 60fps 通道 + 保留 0.3.1 画质档位/网络自适应）

**这是一次合并发布，不是重设计**：0.4.0 = 0.3.0 上加 H.264 通道的那条线（隔离验收 28/28）
**并入** 我方的 0.3.1（画质档位 + 运行期网络自适应）之后的结果。三条硬要求：两侧功能一个都不丢、
冲突逐块保留双方、行为用真浏览器在隔离实例上重验。

### 新增（来自 H.264 那条线）

- **第二条通道「流畅（H.264 60fps）」**（VNC 仍是默认）：`ffmpeg` 的 `x11grab` 抓屏 + **libx264 软编**
  （`veryfast`/`zerolatency`/`-g 60`/`-bf 0`/`yuv420p`）→ Host 侧 **Annex B 切分**成 access unit（跨 chunk 的
  start code、AUD/slice 分组、提取 SPS/PPS）→ WebSocket 推帧（二进制=一帧，前缀版本+flags+pts；文本=JSON
  `ready/stats/error/restart`）→ 浏览器 **WebCodecs `VideoDecoder`** 解码画到 canvas。
  绕开「Cloudflare 隧道只转 HTTP/WS、不转 UDP，标准 WebRTC 必死」的限制。
- **`WS /api/desktop-stream/h264`**（`WS_H264_PATH`）：与 `/ws` 同一套鉴权/回环闸门/审计；目标用 query 表达
  （`?windowId=<id>` / `?screen=1`），宿主重新校验 `windowId`（只放行十进制/0x）。
- **窗口跟随**：1 秒轮询目标窗口几何，窗口被拖动/缩放后自动重建抓取（`restart`+新 `ready`，页面不刷新）。
- **能力探测与降级**：`ffmpeg -encoders/-devices` 里找不到 `libx264`/`x11grab` → 升级时 503 + 可操作文案，
  **VNC 通道不受影响**；浏览器不支持 WebCodecs（如 Firefox）→ 面板自动降级回 VNC 并给原因。
- **面板「通道」切换按钮**（vnc ⇄ h264）：切之前**先停旧进程**（两条通道抓同一块屏 = 双倍 CPU）、
  **保留目标窗口**、写 `channel-switch` 审计；H.264 通道**只读**（不发指针/键盘事件）。
- **设置项 `h264` 组**：`enabled`（只决定**默认**通道，默认 false）/ `frameRate`（15–60，默认 60）/
  `preset`（`ultrafast|veryfast|faster`，默认 `veryfast`）。面板切换不写回设置。
- **`GET /status` 增 `h264`**（`available/running/clients/fps/kbps/frames/bytes/restarts/pid/geometry/preset/codec`），
  诊断条的「通道 / 编码 / 带宽 / 解码」在 H.264 下改由客户端统计驱动。

### 保留（0.3.1 的那条线，一行功能都没减）

- **画质档位选择器**（第一行、手机优先）与 `src/shared/presets.ts`：四档 = 缩放+帧率+画质，按目标几何
  换算文案。H.264 通道不经过 x11vnc，所以 `scale/quality` 只影响 VNC（README §5.1 说清口径）。
- **运行期网络自适应**（`autoAdapt` 默认开）+ `src/host/adapt.ts`：滑动窗口采样、滞回升降档、
  冷却 15s、手动选档锁 60s、`POST /adapt` 验收注入口、部署 `adapt` 组。
- **`targetGeometry` / `adapt` 状态字段、`POST /session` 的 `preset`/`unlock`**、面板自适应遮罩与自动重连。

### 变更 / 修正（合并时两侧都动过同一处，逐个说明为什么这么合）

- **`src/host/windows.ts`**：两侧都加了 `geometry()` 实现。取 **0.3.1 版**（走 `callGeometry`，几何探测
  1.5 秒超时封顶）—— `/status` 每 3 秒轮询一次，X display 连不上时不能让面板跟着卡；它同时被 H.264
  的抓取矩形使用，语义一致。H.264 那条线附加的 `screen()` 一并保留。
- **`src/client/panel.tsx`**：两侧各自声明了 `connectRef`（我方给自动重连、他们给切通道/降级回连），
  合并成**一份**并写清两处用途；H.264 的 state 块、切通道/降级回调、画布 JSX 与自适应遮罩**都在**。
- **`src/host/config.ts`**：`autoAdapt` 归入设置 schema 的标量段，H.264 作为**独立 `h264` 组**（不复用
  VNC 的 `frameRate/quality`，避免让人以为"改 VNC 画质能影响 H.264"）；`mergeSettings` 两段都会收敛。
- **测试**：`test/unit.test.mjs` 88 项（我方 62 + H.264 26）、`test/smoke-test.mjs` 22 项
  （我方 16 + H.264 6）；`startHost` 改成按 path 派发多条 upgrade 路由（`/ws` 与 `/h264`），
  并在关服务器时销毁已升级的 socket（否则关了也占端口）。

### 验收

- `pnpm check` 全绿：构建 + 产物门禁 + `tsc` + **88** 单测 + **22** 冒烟。
- 隔离实例（端口 **3100**，独立 `DSH_HOME`）真浏览器两条通道都验：VNC 出画面；H.264 1080p60 实测
  帧率 ≥50fps、带宽 <400KB/s、帧延迟低于 VNC；切通道来回两次都连回来、目标窗口不丢；
  0.3.1 自适应注入弱网降档 → 面板文案 → 恢复升档 → 降档后客户端重连成功；断开后 `ffmpeg`/`x11vnc` 无残留。
  记录见 `ops/validation/desktop-stream-merge-20261030/README.md`、
  `docs/测试/FTR-20261030c-H264通道集成验收.md`。

## 0.3.1 — 2026-10-30（画质档位选择器 + 运行期网络自适应）

用户原话诉求：**「插件页面可以切换分辨率，网络不同质量时可以切换」**。前一版（0.3.0）只有
「连接时按回环/非回环降档一次」，运行期链路变差/变好画面都不动；而且**手动档位下拉在第二行工具条最右侧，
390 宽手机视口里被挤出屏幕，用户根本看不到**（手机截图确认）。

### 新增

- **画质档位选择器（面板第一行，紧凑、手机优先）**：四档预设绑三个旋钮（缩放 + 帧率 + 画质），
  每档按**当前目标几何**换算并写明实际分辨率与 fps：
  `省流 0.4×（768×432·6fps）` / `流畅 0.5×（960×540·8fps）` / `均衡 0.75×（1440×810·12fps）` /
  `清晰 1×（1920×1080·12fps）`（1920×1080 是示例；整屏按屏幕分辨率、窗口按那个窗口的尺寸换算，
  拿不到几何时只写 fps，绝不写死一个错的分辨率）。控件 `minWidth:0 + maxWidth:min(230px,62vw)`，
  390 宽实测 box `{x:157,y:8,w:216,h:26}` 完整在视口内且命中测试返回自己（可点）。
- **运行期网络自适应（`autoAdapt`，设置项默认开）**：
  - 采集：宿主 `bytesToClient` 差分算带宽、**WS ping-pong 测通道 RTT**、**WS 写阻塞时长作帧延迟**；
  - 算法：滑动窗口 6s（各指标取中位数）+ 滞回 —— 连续 **2** 个弱窗口 → 降一档；连续 **3** 个明显富余
    窗口 → 升一档；两次调整间冷却 **≥15s**；用户手动选档后锁定 **60s**（面板给「已锁定，60 秒后恢复自适应」
    + 一键「恢复自适应」立即解锁）；上限 = 设置默认档且**永不把「清晰」当目标**（`adaptRungs()`），
    到最低档（省流）不再降；
  - 切换成本：`-scale/-wait/-speeds` 只能重启 x11vnc —— 一次调整里 scale/fps/quality **一起下发，只重启一次**；
    客户端在调档期间给画布**遮罩 + 自动重连**（目标窗口不变、审计不清）；
  - 面板显示原因：「网络偏弱，已自动降为 流畅」/「网络恢复，已升为 均衡」/「已锁定，60 秒后恢复自适应」。
- **`GET /status` 增 `adapt`（档位/上限/原因/锁定/最近一窗采样/连续计数）与 `targetGeometry`（分辨率文案数据源）**。
- **`POST /session` 增 `preset`（一档三参数一起写）与 `unlock`（立即解锁自适应）**。
- **`POST /adapt`（部署键 `adapt.inject` 默认关，验收/调试专用）**：注入合成网络采样，
  让"弱网→降档 / 恢复→升档"可以在真浏览器里稳定复现（真手机弱网没法稳定制造）。
- **部署配置 `adapt` 组**：`sampleMs / windowSeconds / cooldownSeconds / lockSeconds / rttWeakMs /
  rttSurplusMs / frameWeakMs / frameSurplusMs / bandwidthSurplusKBps / inject`。
  `cooldownSeconds` 下限 15、`lockSeconds` 下限 60（**硬约束**，低于下限会被夹紧）。

### 变更 / 修正

- **第二行工具条的「手动档位」两个裸下拉移除**：被第一行的画质档位选择器取代（一档 = 三参数，
  不再让人对着 0.4/0.5/0.75/1 × low/balanced/high 做二维选择，也解决"最右侧被挤出视口"）。
  `POST /session` 仍接受 `frameRate/quality/scale`（兼容既有调用方）。
- **自适应档位只降不升地叠加**：`adaptPreset` 在 `resolveEffectiveSettings` 里用 min 语义叠在
  「设置值 / 远程自动降档」之上、被「手动覆盖 / 省流模式」压过 —— 不会把远程降档的结果又改回去。
- **自适应与用户手动意图的竞态**：用户动作会让在途决策**作废**（`adaptEpoch`），避免"刚选了省流、
  60 秒锁定还没生效就被一次在途决策覆盖"（冒烟实测踩到）。调档只在**重启完成后**才对外发布新档位，
  保证 `/status.adapt.level` 与 `/status.effective` 永远一致、客户端不会连到即将关闭的旧端口。
- `windows.ts` 增 `geometry(windowId)` / `screen()`（xdotool `getdisplaygeometry` → `xdpyinfo` 兜底），
  探测超时 1.5s + 3s 缓存（`/status` 每 3 秒轮询，不能每次 fork 两次 xdotool）。
- WS 代理：收到客户端 ping 时按 RFC 6455 §5.5.3 回 **pong**（原实现回了个空 binary 帧，属畸形）；
  pong 回包用于算通道 RTT。
- 单测替身 `fake-x11vnc` 收到 SIGTERM **立即退出**（真 x11vnc 就是这样；原来要等 `server.close()`，
  有客户端连着时永不完成 → 每次重启白等 4s 的 SIGKILL 宽限，把测试与"停流很快"的性质都拖坏了）。

### 验收

- `pnpm check` 全绿：**62 项单测**（新增 17 项：档位映射/几何文案/自动档位空间/滞回/冷却/锁定/上限/
  `autoAdapt=false`/只降不升/注入与档位解析/几何解析）+ **16 项冒烟**（新增 1 项：注入弱网→降一档只重启一次
  →恢复→升回设置默认档→手动选档 60s 锁定内零额外重启→立即解锁）。
- 隔离实例真浏览器（`DSH_HOME=ops/validation/desktop-stream-20261030b/home`，端口 **3098**）**28/28** 通过：
  390 宽选择器可见可点（boundingBox `{x:157,y:8,w:216,h:26}` / hit=select）、弱网自动降档 + 面板原因 +
  审计 restart 恰好 +1、恢复升回设置默认档、手动选档锁定 60s 内零重启、解锁、断开后 `pgrep x11vnc` 为空 +
  RFB 端口关闭。详见 `docs/测试/FTR-20261030b-分辨率档位与网络自适应验收.md`。
- **未上生产**：按用户要求不装 `~/.dsh`、不重启 `dsh-web`、不 git commit。


## 0.3.0 — 2026-10-30（整屏降档 + 编码细化 + 诊断条 + 折叠态入口）

修用户两个实测问题（手机浏览器经 Cloudflare 隧道访问、截图为证）：
① 左栏折叠后「🖥 桌面远程」入口仍横向排开图标+文字，把 56px 导轨撑开；
② 整屏 1920×1080 / 12fps / balanced 下远程控制明显卡顿（实测 440–462 KB/s、本地帧延迟中位 209ms）。

### 新增

- **缩放档位 `streamScale`（整屏，默认 `0.5`）/ `windowScale`（窗口，默认 `1`）**：映射 x11vnc `-scale`
  （只允许 `0.4/0.5/0.75/1` 四档）。整屏 1920×1080 → 960×540，像素量、带宽、x11vnc CPU 与浏览器解码
  大约一起降到 1/4；窗口模式默认不缩放（窗口本身小，再缩看不清字）。
- **编码档位细化**：`quality` 现在同时驱动 `-speeds`、JPEG 质量（low=4 / balanced=6 / high=8）、
  压缩级别（low=6 / balanced=3 / high=1）、期望编码 `tight`。Host 侧经 `x11vnc -opts` **探测**是否支持
  `-encodings/-quality/-compress` 后才下发；不支持（本机 0.9.16-8 即如此）时改由 noVNC 的
  QualityLevel/CompressLevel 伪编码生效，效果等价且不会让进程因 `unrecognized option(s)` 起不来。
- **远程访问自动降档（`autoDowngrade`，默认开）**：来源非回环（隧道/局域网/手机）时降一次
  —— 帧率 12→8、画质降一档、缩放 ×0.75（吸附到验证过的档位）；面板显示「已按远程访问自动降档」，
  可在面板手动覆盖（本会话生效，不改设置值）。
- **工具栏诊断条**：`目标 / 分辨率 / 缩放 / fps / 编码 / 实测带宽(KB/s) / 通道 RTT / 解码耗时(ms)`。
  带宽取宿主 `bytesToClient` 差分（真往 WS 写了多少字节）；解码耗时用 `performance.now()` 包住
  noVNC 的一次 framebuffer update → canvas flip（覆盖异步 JPEG 解码）。
- **省流模式**（面板一键）：`scale 0.4 + 6fps + quality low`，关掉恢复设置值；与手动档位互斥
  （手动一改自动关省流，避免"选了 0.75 却还是 0.4"）。
- **`POST /api/desktop-stream/session`**：会话级覆盖（`saverMode`/`manual`/`frameRate`/`quality`/`scale`），
  白名单字段 + 非法档位 400；运行中改档位会重启 x11vnc（`-scale/-wait/-speeds` 没有运行期接口）。
- **折叠态页脚入口**：`sidebar.footer.action` 的 `wide=false` 时只渲染 44×44 图标（居中、无横向 padding/gap、
  `aria-label` 保留）；展开时恢复图标+文字。靠插槽 owner prop 判定，不猜 DOM。

### 变更

- `VncHost.start` 的幂等判定加入**生效参数指纹**（`streamKeyOf`）：帧率/画质/缩放/编码 flag 变了才重启，
  其它重复 `start` 仍不白重启进程。
- 审计 `start.detail` 增加 `scale/jpeg/compress/source/auto-downgrade/saver` 字段，事后能对上现场。
- 退回只读沿用上次的生效参数（不再顺手把档位/缩放改回默认）。

### 验收

- `pnpm check`：产物门禁 + 双 tsconfig + **45 项单测**（新增缩放/画质/压缩 argv 不变量、远程降档矩阵、
  省流覆盖、会话补丁白名单、折叠态渲染断言）+ **15 项冒烟**（编码 flag 门控、远程降档、省流开关）。
- 隔离实例真浏览器 21 项断言 + 三档实测（scale 1 / 0.5 / 省流），见
  `docs/测试/FTR-20261030-卡顿与折叠态验收.md`。

### 已知边界

- `-scale` 同时缩小光标与文字：`0.5` 档下小字号发虚，需要读小字时切 `0.75`/`1`。
- 解码耗时只覆盖浏览器侧；x11vnc 编码耗时与隧道耗时只能由「通道 RTT」和端到端帧延迟间接体现。
- 真实手机浏览器 + Cloudflare 隧道下的观感未复核（只在隔离实例上用 Chromium 模拟视口实测）。

## 0.2.0 — 2026-10-30（窗口模式 + 同屏镜像检测）

修 0.1.0 的可用性缺陷：整屏串流把「正在显示 DSH 页面的浏览器」也拍进画面，同一块屏幕上看就是
「桌面→浏览器→桌面→浏览器…」的无限镜像套娃，用户实测「根本没法用」。

### 新增

- **窗口模式（默认）**：`POST /start` 新增 `windowId`，宿主给 x11vnc 追加 `-id <windowId>`，只串流一个窗口；
  设置组新增 `defaultTarget`（默认 `window`，可改回 `screen`）；整屏模式作为能力保留。
- **窗口选择器**：`GET /api/desktop-stream/windows` 用 `xdotool search --onlyvisible --name ''`
  （+ 可选 `xprop`/`xwininfo`/`wmctrl`）列出可见窗口的 `id/title/class/geometry`，剔掉 root/哨兵/窗口管理器
  噪声窗口，按标题或 WM_CLASS 命中浏览器特征标 `likelySelf: true`（面板默认隐藏，可展开）；
  另返回 `activeWindowId`（默认选中"你此刻在用的那个 App"）。
- **目标窗口消失自动停流**：宿主每 1.5s 探测 `-id` 窗口是否还在（xdotool），消失即停流、断连、
  写 `window-gone` 审计，并在 `/status.windowGone` 给出文案（面板显示「目标窗口已关闭」提示条 + 重选入口）。
- **同屏镜像检测**：`/status` 与 `/start` 返回 `sameDisplaySelf`（请求来自回环 **且** 目标是整屏）；
  为 true 时面板顶部给醒目提示条 + 一键「切到窗口模式」。
- **面板体验**：第二行工具栏显示/切换串流目标（整屏 或 窗口标题），「适应窗口 / 原始尺寸」切换
  （noVNC `scaleViewport`/`clipViewport`），工具栏常显当前目标，断开/切目标时状态与文案清场。

### 变更

- `windowId` 在路由层强校验（只接受十进制或 `0x` 十六进制），**不允许任意字符串进 argv**；
  目标窗口不存在返回 409（不静默回落整屏）。
- `environment.windows` 报告 xdotool/xprop/xwininfo/wmctrl 探测结果；缺 `xdotool` 时窗口模式禁用
  并给 `sudo apt install xdotool` 文案（整屏模式不受影响）。
- 空闲退回只读 / 模式切换**保留当前目标**（0.1.0 的退回只读会把窗口模式悄悄换成整屏）。

### 验收

- `pnpm check`：产物门禁 + 双 tsconfig + 31 项单测 + 11 项冒烟全绿。
- 隔离实例真浏览器 23/23 断言通过（窗口模式画布帧缓冲 = 目标窗口 700×460；整屏对照组 1920×1080；
  镜像提示条；窗口消失自动停流；断开后 `pgrep x11vnc` 为空）。见 `docs/测试/FTR-20261030-窗口模式验收.md`。

### 已知边界

- 窗口模式的候选列表只来自 X11 顶层可见窗口；无标题无 WM_CLASS 的窗口会被剔除（用户无法辨认）。
- 一键「切到窗口模式」默认挑"当前活动窗口"（可能是用户自己的任意 App，而不是浏览器）——
  这是有意的：用户此刻在用的就是它。
- `-id` 模式下若用户把窗口最小化，x11vnc 会黑屏但窗口仍存在（不会自动停流）。

## 0.1.0 — 2026-10-29（首版）

### 新增

- **Host**：托管 `x11vnc` 子进程（`-localhost -noipv6 -forever -shared -noxdamage` + 随机回环端口 +
  `-rfbauth` 0600 临时密码文件）。幂等启停、模式切换重启、崩溃自愈、无客户端超宽限停流、卸载即杀进程。
- **Host 路由**（`/api/desktop-stream`，每个入口都复核 DSH 登录会话与 Host/Origin 围栏）：
  `GET /status`、`POST /start`、`POST /stop`、`POST /input`、`GET /audit`、WS `/ws`。
- **WS ↔ TCP 代理**：自带最小 RFC 6455 服务端实现（`src/host/ws.ts`，含分片/控制帧/掩码校验/长度上限），
  不引入任何新运行时依赖；升级前 401/403 拒绝并写审计。
- **Client**：主区面板（`main` key = `desktop-stream`）+ 左栏页脚入口 + `shell.overlay` 控制红条 +
  `plugins.bundle.config` 设置卡；vendored noVNC 1.7.0 渲染画布，工具栏含连接/断开、只读切换、分辨率、
  通道 RTT、全屏、审计。
- **安全默认值**：默认只读；接管控制二次确认；5 分钟无输入自动退回只读（宿主侧独立守卫 + 客户端双保险）；
  断开即停流；`allowLan` 默认关闭（只有回环来源可用）。
- **审计**：`$DSH_HOME/desktop-stream/audit.log`（JSONL、0600、按 `auditRetain` 裁剪），面板可读。

### 验收

- `pnpm check`：产物门禁 + 双 tsconfig 类型 + 18 项单测 + 8 项冒烟全绿。
- 隔离实例（`ops/validation/desktop-stream-20261028`，独立 `DSH_HOME` + 端口 3093）真浏览器验收：
  画布两帧有差异（在动）、控制模式下点击真的落到宿主桌面、断开后无 x11vnc 残留。见 `docs/测试/FTR-20261029-首版验收.md`。

### 已知边界

- 只在 Ubuntu X11 实测；Wayland / Windows 桌面版不支持（可安装、加载不崩、状态里明确提示原因）。
- 模式切换需重启 x11vnc（上游无运行期切换 `-viewonly` 的公开接口）→ 客户端会闪断重连约 1 秒。
