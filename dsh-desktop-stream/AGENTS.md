# AGENTS.md — dsh-desktop-stream

本文件只记本插件特有约束；仓库级规范见 `../AGENTS.md` 与 `../docs/管理/CMP-插件开发规范.md`。

## 红线（改动前必读）

1. **安全不变量不得放宽**（改了就要同步改测试与 README §6）：
   - x11vnc 只绑回环：`-localhost -noipv6`；
   - 必须密码：`-rfbauth` + 0600 临时文件 + 退出即删；口令不进 URL/argv/日志/审计；
   - 默认只读；控制需二次确认；空闲自动退回只读；断开即停流；
   - **每个** HTTP 入口与 WS 升级都要 `ctx.connection.requestRejection(req)` —— 因为路由挂在
     `webServer` 的 `/api/desktop-stream` 前缀上，会绕过宿主 `/api` 的 admission。
2. **不新增运行时依赖**：WebSocket 服务端是自研的（`src/host/ws.ts`）。要引 `ws` 之类，先证明 profile 里已有且能稳定解析。
3. **client 产物必须非 ESM**：构建门禁断言无顶层 `import/export` + `vm.Script` classic script 校验 + 插槽名 + noVNC 内联标记。
4. **noVNC 是 vendored 上游代码**：改 `src/vendor/novnc/**` 必须在 `src/vendor/novnc/MODIFICATIONS.md` 记录（MPL-2.0 §3.1），
   并同步 `THIRD-PARTY-NOTICES.md`。
5. **版本五处同步**，重打包必升版本号（见 `docs/管理/PP-项目计划.md`）。

## 结构速查

- `src/index.ts` 接线（`inject = ['webServer','connection']`），`ctx.effect` 托管路由与进程生命周期；
- `src/host/{config,x11vnc,ws,proxy,service,routes,audit,bin,windows}.ts` — Host 实现，**纯逻辑**（ws 编解码、
  参数映射、回环判定、窗口枚举解析、argv 组装）从 `src/index.ts` 具名再导出，供 `test/*.mjs` 直接单测；
  - `bin.ts`：可执行文件解析 + 可注入的 `Runner`（单测/冒烟不依赖真 X11）；
  - `windows.ts`：`xdotool`/`xprop`/`xwininfo` 窗口枚举、`likelySelf` 判定、`windowId` 校验（**会进 argv**）；
- `src/shared/target.ts` — 目标判定共享纯函数（`computeSameDisplaySelf` / `isLoopbackHost` / `targetLabel`），
  Host 与 Client 必须共用同一份（局域网闸门与镜像检测口径不能漂移）；
- `src/shared/presets.ts` — **画质档位**（四档预设 = 缩放+帧率+画质）+ 按几何换算的分辨率文案 +
  自动档位空间（`adaptRungs`）。Host 与 Client 共用同一份（档位文案与自动上限不能各算一套）；
- `src/host/adapt.ts` — **运行期网络自适应**的采样聚合与滞回决策（纯函数，时间由 `nowMs` 入参给）；
- `src/shared/h264.ts` — **H.264 通道的共享纯逻辑**（Annex B 切分、帧/控制消息编解码、背压、
  坐标映射、抓取区域归一、`checkWebCodecs` 能力判定、`buildH264Args` argv）。Host 与 Client 共用同一份，
  协议版本 `H264_PROTOCOL_VERSION` 变化必须同步两侧；
- `src/host/h264.ts` — **H.264 通道的宿主侧**：`ffmpeg` 能力探测、argv 组装、子进程托管（崩溃自愈/窗口几何轮询）；
- `src/client/{entry,panel,settings-card,control-banner,api,session,perf}.ts(x)` — 浏览器侧
  （`perf.ts` 是解码耗时/带宽测量，只挂计数器不改 noVNC 行为）；
- `src/client/h264-pane.tsx` — **H.264 画布**（WebCodecs 解码 → canvas，只读，含降级回调）；
- `test/fixtures/fake-ffmpeg.mjs` — ffmpeg 替身（按真实 x264 字节形态吐 Annex B），H.264 冒烟靠它；
- `test/fixtures/fake-x11vnc.mjs` — 测试替身（`-storepasswd` + 回环回显），**不要把测试写成依赖真实 X11**。

## 0.2.0 追加红线

- **`windowId` 进 argv**：只允许 `validateWindowId` 归一后的十进制/`0x` 值；路由层非法一律 400，
  目标窗口不存在 409（**不许**静默回落整屏）。`buildVncArgs()` 是唯一参数组装点，安全不变量在它里面。
- **删除破坏性验收动作**：验收脚本要关窗口时只能用 `xdotool windowkill` 关**自己创建的**窗口
  （标题必须命中验收标记），2026-10-30 曾因按"当前目标 id"关窗误毁了用户一个真实 App 窗口。
- **`xdotool` 是可选二进制**：缺失时窗口模式禁用 + 可操作文案，整屏模式必须照常可用（不许整体不可用）。

## 调试技巧

- 起不来先看 `GET /api/desktop-stream/status` 的 `environment` 与 `notices`（缺 x11vnc / 缺 X socket 都会说清）；
- 沙箱（bwrap `--unshare-pid`）里 `pgrep x11vnc` 看不到实例子进程，用 `ss -ltn | grep <port>` 判断进程是否还在；
- `/tmp/.X11-unix/X0` 在容器里可能不可见，插件已支持**抽象套接字**探测（`canConnectAbstractX`）；
- 窗口模式排障：手动跑 `DISPLAY=:0 xdotool search --onlyvisible --name ''`（列 id）、
  `xdotool getwindowgeometry --shell <id>`、`xprop -id <id> WM_CLASS`，再对照 `GET /api/desktop-stream/windows`
  的 `available/reason/hint/tool`；`/status.target` 显示宿主当前真实目标（窗口 id / 整屏）。

## 0.3.0 追加红线

- **`-encodings` / `-quality` / `-compress` 必须探测后再下发**：Ubuntu 22.04 的 `x11vnc 0.9.16-8` 只认 `-speeds`，
  传了那三个 flag 会 `*** unrecognized option(s) ***` **直接退出**（2026-10-30 实测），整条串流就废了。
  探测点是 `x11vnc -opts`（`VncHost.encoderSupport`，按二进制路径缓存）；不支持时编码细化走
  noVNC 的 `qualityLevel`/`compressionLevel` 伪编码（LibVNCServer 认这两个）。**不要**为了"参数更好看"去掉这层判断。
- **缩放只允许 `STREAM_SCALES`（0.4/0.5/0.75/1）**：`snapScale()` 是唯一入口；自动降档 = ×0.75 再吸附。
  任何"算出 0.375 就塞进 argv"的写法都不接受（那是没人验证过的参数）。
- **生效参数指纹**：`VncHost.start` 用 `streamKeyOf()` 判幂等 —— 帧率/画质/缩放/编码 flag 变了才重启进程，
  其余重复 `start` 不许白重启（否则每次轮询都闪断）。
- **验收脚本禁止动用户的桌面**：不许 `xdotool mousemove`（会挪用户指针）、不许 `windowkill` 非自建窗口、
  不许 kill 非自己起的进程。测带宽/帧延迟只能操作**脚本自己创建的**窗口（标题必须命中验收标记，
  操作前用 `xdotool getwindowname` 复核）。见 `ops/validation/desktop-stream-20261030/validate-0.3.0-20261030.mjs`。
- **工具栏诊断条是排障主入口**：`目标/分辨率/缩放/fps/编码/带宽/通道 RTT/解码`。改面板布局时这八项
  `data-desktop-stream-diag` 属性必须保留（自动化与用户排障都靠它）。
- **解码耗时的口径**：一次 framebuffer update 起点 → canvas 真正画上去（含异步 JPEG 解码）；
  静止桌面只有空更新，数值接近 0 是正常的，别把它当"没测到"。

## 0.3.1 追加红线

- **画质档位是唯一暴露给用户的参数入口**：`QUALITY_PRESETS`（省流/流畅/均衡/清晰）绑死三个旋钮。
  不要再把 `scale`/`quality` 裸下拉加回工具条（0.3.0 就是那样被手机用户"看不见"的）；
  选择器必须在**第一行**且满足 `minWidth:0 + maxWidth:min(230px,62vw)`，390 宽要能用 boundingBox +
  `elementFromPoint` 证明可见可点（FTR-20261030b A1–A4）。
- **分辨率文案只能按当前目标几何换算**（`/status.targetGeometry`：整屏=屏幕、窗口=那个窗口）。
  拿不到几何就只写 fps，**严禁写死 1920×1080**（别人的屏幕不是这块）。
- **自适应三条硬约束**：① 一次调整 = `scale/fps/quality` 一起下发、**只重启一次** x11vnc；
  ② 上限 = 设置默认档且**永不把「清晰」当目标**（`adaptRungs()`，`ceilingIndex ≤ CLEAR_INDEX-1`）；
  ③ 冷却 ≥15s、手动选档后锁定 60s —— `resolveAdaptTuning` 的夹紧是硬下限，不许为了测试改小
  （验收想跑快只能缩短 `windowSeconds`/`sampleMs`）。
- **用户手动意图优先**：`adaptEpoch` 是"在途决策作废"的唯一机制。任何新的用户动作（选档/省流/解锁/注入）
  都要 `+1`，否则会出现"刚锁定就被一次在途决策覆盖"（实测踩过）。
- **档位状态要在重启完成后才发布**：`this.adapt` 只在 `start()` 之后写回，保证 `/status.adapt.level` 与
  `/status.effective` 永远一致 —— 否则客户端会按新档位去连一个即将关闭的旧端口。
- **`POST /adapt` 是验收口**（部署键 `adapt.inject`，默认关）。它只能影响画质档位，生产必须保持关闭。
- **`fake-x11vnc` 收到 SIGTERM 要立即退出**（真 x11vnc 就是这样）：否则有客户端连着时
  `server.close()` 永不完成 → 每次重启白等 4 秒 SIGKILL 宽限，测试和"停流很快"的性质一起坏掉。

## 0.4.0 追加红线

- **`ffmpeg` 只做只读抓屏**：`x11grab` 读屏 + `libx264` 编码到 stdout，**不给它任何输入/注入类参数**
  （不做 `-f x11grab` 之外的采集、不读用户文件、不写文件）。抓取区域来自 `normalizeGrabRegion()` 的
  几何计算，**坐标与尺寸不许拼进 shell**：`buildH264Args()` 是唯一 argv 组装点，`spawn` 用数组传参。
- **不新增运行时依赖**：H.264 通道的切分/编解码/背压/坐标/协议全是自研纯 TS（`src/shared/h264.ts`），
  WS 服务端仍是自研 `ws.ts`；浏览器侧只用平台自带的 WebCodecs。**不许为了省事引 `ws`/`ffmpeg-static`/`fluent-ffmpeg`**。
- **H.264 通道必须保持只读**：0.4.0 没有输入通路，`/h264` 的 WS 只接受 `request-keyframe`，其它消息一律忽略。
  任何"让它也能操作"的改动等于新开一条控制面 —— 必须重新走二次确认/空闲退回/审计/README §6 全套，
  不许顺手加。
- **通道切换的三条**：① 切之前**先停另一条通道的进程**（两条同时抓同一块屏 = 双倍 CPU）；
  ② **目标窗口要保留**（`pickedRef`/`modeRef` 不动，重连时照旧带上）；③ 写 `channel-switch` 审计。
- **WebCodecs 不支持时必须明说**：降级回 VNC 要给原因与下一步（`channelNotice`），**不许留黑画布**、
  不许静默换通道（用户会以为插件抽风）。
- **`h264` 设置组与 VNC 的 `frameRate/quality/scale` 是两套旋钮**：前者只对 H.264 生效，后者只对 x11vnc 生效。
  面板文案不许暗示"改 VNC 画质能影响 H.264"；`h264.enabled` 只决定**默认通道**，按钮切换不写回设置。
- **合并/升级时两条线都要在**：0.4.0 是 0.3.1（档位 + 自适应）与 H.264 通道的合并版。
  冲突处**不许留一侧**——`test/unit.test.mjs` 88 项、`test/smoke-test.mjs` 22 项是两条线的联集，
  数字掉下去说明有功能被合丢了。
