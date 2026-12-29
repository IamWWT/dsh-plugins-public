# PP 项目计划 / 进度真源 — dsh-desktop-stream

> 本文件是该插件的**进度唯一真源**（根仓 `progress.md` 只做索引）。每轮开发后更新。

## 当前状态（2026-10-30 第四轮 · 0.4.0 合并）

- 版本：`0.4.0`（**H.264 60fps 通道（合并进来的）+ 0.3.1 的画质档位与运行期网络自适应**，两侧功能全保留）
- `pnpm check` 全绿：**88 项单测 + 22 项冒烟**（= 我方 62/16 + H.264 那条线 26/6 的**联集**；
  数字掉下去就是有功能被合丢了，见 AGENTS.md「合并/升级时两条线都要在」）
- 隔离实例真浏览器验收见
  [`docs/测试/FTR-20261030c-H264通道集成验收.md`](../测试/FTR-20261030c-H264通道集成验收.md)；
  原始记录（复跑步骤 + 结果摘要）在 `ops/validation/desktop-stream-merge-20261030/README.md`
- 合并输入：`ops/validation/desktop-stream-h264-20261030/build/dsh-desktop-stream/`（= 0.3.0 + H.264，
  其自身隔离验收 28/28，报告 `validate-0.4.0-report.json`）
- tgz：`dsh-desktop-stream-0.4.0.tgz`（**0.3.1 旧包已直接删除、不归档**，回滚靠 git 重建同版本 tgz）
- 隔离验证：`ops/validation/desktop-stream-merge-20261030/`（独立 `DSH_HOME` + 端口 **3100**，
  `adapt.inject=true` + 短窗口只为验收加速，生产保持默认）
- **未上生产**：按用户要求不装 `~/.dsh`、不重启 `dsh-web`（3082）、不做 git commit
- 生产现状不变：`~/.dsh/profiles/web` 仍装 0.2.0，3082 跑的是更早的模块图。上生产时**同一步**把依赖行
  改到 `dsh-desktop-stream-0.4.0.tgz`（`cd ../deepseek-harness && DSH_HOME=~/.dsh pnpm dsh plugin --profile web add <abs>/<tgz>`，见 TTM §2），
  且旧版本 tgz 均已删 → 单独 `pnpm install` 会 ENOENT

## 上一轮状态（2026-10-30 第三轮 · 0.3.1，历史）

- 版本：`0.3.1`（**画质档位选择器（手机可见）+ 运行期网络自适应**）
- `pnpm check` 全绿：**62 项单测 + 16 项冒烟**；隔离实例真浏览器验收 **28/28** 见
  [`docs/测试/FTR-20261030b-分辨率档位与网络自适应验收.md`](../测试/FTR-20261030b-分辨率档位与网络自适应验收.md)
- tgz：`dsh-desktop-stream-0.3.1.tgz`（**0.3.0 旧包已直接删除、不归档**，回滚靠 git 重建同版本 tgz）
- 隔离验证：`ops/validation/desktop-stream-20261030b/`（独立 `DSH_HOME` + 端口 **3098**，已装 0.3.1；
  `adapt.inject=true` + `windowSeconds=1` 只为验收加速，生产保持默认）
- **未上生产**：按用户要求不装 `~/.dsh`、不重启 `dsh-web`（3082）、不做 git commit；
  改动已 `git add` 进索引（工作树里的 0.3.0 → 0.3.1 全量改动，未提交）
- 生产现状：`~/.dsh/profiles/web` 仍装 **0.2.0 已装未重启**（3082 跑的是更早的模块图）。
  上生产时**必须同一步**把依赖行改到 `dsh-desktop-stream-0.3.1.tgz`（`cd ../deepseek-harness && DSH_HOME=~/.dsh pnpm dsh plugin --profile web add <abs>/<tgz>` 会一并改写，见 TTM §2），
  且 0.2.0/0.3.0 的 tgz 都已删 → 单独跑 `pnpm install` 会 ENOENT。

## 上一轮状态（2026-10-30 第二轮 · 0.3.0，历史）

- 版本：`0.3.0`（整屏降档 + 编码细化 + 远程自动降档 + 诊断条 + 省流模式 + 折叠态入口）
- 验收见 [`docs/测试/FTR-20261030-卡顿与折叠态验收.md`](../测试/FTR-20261030-卡顿与折叠态验收.md)（45 单测 + 15 冒烟 + 21 项真浏览器）
- 隔离验证：`ops/validation/desktop-stream-20261030/`（端口 3097）
- 该批 tgz 已删；结论保留在 FTR-20261030

## 上一轮状态（2026-10-30 · 0.2.0，历史）

- 版本：`0.2.0`（窗口模式 + 同屏镜像检测；`pnpm check` 全绿；隔离实例真浏览器 23/23 通过）
- 隔离验证：`ops/validation/desktop-stream-20261028/`（独立 `DSH_HOME` + 端口 3093，已装 0.2.0）
- 该批 tgz 已删；相关结论保留在 FTR-20261030-窗口模式验收.md

## 任务与状态

| # | 任务 | 状态 | 验证 |
|---|---|---|---|
| T1 | Host：x11vnc 子进程托管（只绑回环、随机端口、随机口令 0600、幂等启停、崩溃自愈、退出即删） | ✅ 完成 | 冒烟 2/3、隔离实例 |
| T2 | Host：`/api/desktop-stream{,/status,/start,/stop,/input,/audit,/windows}` + WS 升级，每个入口复核 DSH 会话 | ✅ 完成 | 冒烟 4/8、隔离实例 |
| T3 | Host：WS⇄TCP 代理（自研最小 RFC 6455，零新增运行时依赖） | ✅ 完成 | 单测 9 项 + 冒烟 5 |
| T4 | Host：状态机 + 空闲守卫 + 无客户端停流 + 审计 JSONL（0600、按条数裁剪） | ✅ 完成 | 冒烟 2/5/6 |
| T5 | Client：主区面板（vendor noVNC）+ 页脚入口 + 控制红条 + 设置卡 | ✅ 完成 | 隔离实例截图 |
| T6 | Client：默认只读、二次确认、5 分钟空闲退回只读（双保险）、断开即停流 | ✅ 完成 | FTR-20261029 A4/A5 |
| T7 | 配置：部署字段 + volatile 设置组（`settings.*`），设置页可写即时生效 | ✅ 完成 | 冒烟 7 + 设置卡（GUI 写回仍未实测，见 W2） |
| T8 | 文档：README/CHANGELOG/BRD/SAD/FTR/TTM/PP + 第三方声明 | ✅ 完成 | 本目录 |
| T9 | 打包：`npm pack` → tgz（`files` 白名单，敏感项扫描为空） | ✅ 完成 | `tar tzf` 检查 |
| **T10** | **Host：窗口模式（`-id`）+ `GET /windows` 窗口枚举 + `likelySelf` 标注 + `windowId` argv 强校验** | ✅ 完成 | 单测 10 项（解析/降级/注入）+ 冒烟 8 + FTR-20261030 A |
| **T11** | **Host：`-id` 目标窗口消失自动停流（1.5s 轮询）+ `/status.windowGone` 文案 + `window-gone` 审计** | ✅ 完成 | 冒烟 8（替身翻转）+ FTR-20261030 D（真实关窗） |
| **T12** | **Host/Client：`sameDisplaySelf` 判定（回环 + 整屏）+ 面板醒目提示条 + 一键切窗口模式** | ✅ 完成 | 单测（两侧）+ 冒烟 9 + FTR-20261030 B |
| **T13** | **Client：目标选择器（整屏/窗口 + 刷新 + 隐藏浏览器窗口）、适应窗口/原始尺寸、目标常显** | ✅ 完成 | FTR-20261030 A/C |
| **T14** | **默认目标改窗口模式（`settings.defaultTarget=window`）；整屏保留为能力** | ✅ 完成 | 单测默认值 + FTR-20261030 A4 |
| **T15** | **Host：缩放档位 `streamScale`（整屏默认 0.5）/ `windowScale`（窗口默认 1）→ `-scale`；`STREAM_SCALES` + `snapScale` 单一入口** | ✅ 完成 | 单测（吸附/argv）+ 冒烟 + FTR-20261030 §2.3（566→220 KB/s） |
| **T16** | **Host/Client：编码细化（`-speeds` + JPEG 质量 + 压缩级别 + tight）；`x11vnc -opts` 探测后才下发，不支持时走 noVNC 伪编码** | ✅ 完成 | 单测（门控两态）+ 冒烟 11 + README §5.1 |
| **T17** | **Host：非回环来源自动降档（12→8、画质降一档、缩放 ×0.75）+ `autoDowngrade` 开关 + 面板文案** | ✅ 完成 | 单测矩阵 + 冒烟 12（真实 Host 头） |
| **T18** | **Client：诊断条 8 项（含实测带宽/通道 RTT/解码耗时）+ 省流模式一键 + 手动档位覆盖；`POST /session`** | ✅ 完成 | 单测 + 冒烟 12 + FTR-20261030 §2.2/§2.3 |
| **T19** | **Client：折叠态页脚入口只剩 44×44 图标（`wide` owner prop 驱动）** | ✅ 完成 | 渲染级单测 + FTR-20261030 A1–A8（1440/390 截图） |
| **T20** | **Client：画质档位选择器（四档预设 = 缩放+帧率+画质；按当前目标几何换算分辨率文案；放在第一行且 390 宽可见可点）** | ✅ 完成 | 单测（映射/文案/未知几何）+ FTR-20261030b A1–A5（boundingBox `{157,8,216,26}` / hit=select） |
| **T21** | **Host：运行期网络自适应（滑动窗口 6s + 滞回：2 弱窗降档 / 3 富余窗升档 / 冷却 15s / 锁定 60s / 上限=设置默认档且不到「清晰」）** | ✅ 完成 | 单测 10 项（滞回/冷却/锁定/上限/`autoAdapt=false`）+ 冒烟 1 项（注入弱网→降档只重启一次）+ FTR-20261030b B/C |
| **T22** | **Host：采样三件套（`bytesToClient` 差分带宽 / WS ping-pong RTT / WS 写阻塞帧延迟）+ `POST /adapt` 注入桩（默认关）+ `adapt` 部署调参组** | ✅ 完成 | 单测（调参夹紧/body 校验）+ FTR-20261030b B1 |
| **T23** | **Host/Client：调档遮罩 + 自动重连（目标不变、审计不清）+ 面板原因文案/锁定倒计时/一键解锁** | ✅ 完成 | FTR-20261030b B3/B7/D1–D7 |
| **T24** | **Host：H.264 通道（`ffmpeg` x11grab + libx264 软编 → Annex B 切分 → WS 推帧；能力探测/崩溃自愈/窗口几何 1s 轮询重建抓取）** | ✅ 完成 | 单测 26 项（切分/协议/背压/坐标/argv）+ 冒烟 14 段 6 项 + FTR-20261030c §2 |
| **T25** | **Client：H.264 画布（WebCodecs `VideoDecoder` → canvas，只读）+ 通道切换按钮 + 不支持 WebCodecs 时降级回 VNC 并给原因** | ✅ 完成 | FTR-20261030c §2.2/§2.3（切通道两次） |
| **T26** | **合并实现：19 个冲突块逐块保留双侧（api/panel/settings-card/config/routes/service/windows/index/contracts）+ 两处实质冲突定夺（`windows.ts` 取 0.3.1 的 `callGeometry`、`panel.tsx` 合并重复 `connectRef`）** | ✅ 完成 | `pnpm check` 88/22 全绿 |
| **T27** | **测试合并：`unit.test.mjs` 88 项、`smoke-test.mjs` 22 项、`startHost` 多 upgrade 路由派发、`fake-ffmpeg.mjs` 夹具** | ✅ 完成 | `pnpm check` |
| **T28** | **0.4.0 集成验收：隔离实例 3100 两条通道 + 切通道两次 + 自适应降/升档 + 降档后重连 + 断开清理** | ✅ 完成 | FTR-20261030c + `ops/validation/desktop-stream-merge-20261030/README.md` |

## 待办 / 未验证端（按优先级）

| # | 待办 | 说明 |
|---|---|---|
| W1 | **上生产前必须由用户放行**：装 0.3.0 tgz + 重启 `dsh-web` | **同一批**必须改写 profile 依赖行（0.2.0 的 tgz 已删，留着会 ENOENT）。脚本只做构建/冒烟/安装，不自动重启 |
| W2 | 设置页"写回"端到端未实测 | 冒烟只验证了 `Config` volatile 契约与默认值同源；真实 GUI 改设置 → `settings.yaml` 落盘 → `/status` 生效未跑（`defaultTarget` 同在该组） |
| W3 | x11vnc **单进程** CPU 未实测 | 需非沙箱环境 `pidstat`；0.3.0 只证明带宽显著下降，CPU 未直接测（见 W13） |
| W4 | 公网隧道（`allowLan=true`）端到端未实测 | 需要在真实域名下串一次；`sameDisplaySelf` 在非回环来源下恒为 false（已单测） |
| W5 | Wayland 适配 | 当前仅 X11；Wayland 下 x11vnc 只能抓 XWayland 窗口 |
| W6 | 多客户端并发策略 | 现状：共享同一模式与同一目标 |
| W7 | `dsh-workbench-dock` 工作台坞白名单 | 左栏「工作台」菜单按硬编码白名单枚举 `main` 键；本插件自带页脚入口，不改别的插件 |
| W8 | `-id` 模式下目标窗口被最小化 | 实测未覆盖：画布变黑但窗口仍存在，**不会**触发自动停流（设计如此，见 README §8） |
| W9 | Windows 桌面版：窗口模式 | 无 X11/xdotool → 窗口模式禁用并给文案（静态结论）；未在 Windows 实机跑 |
| **W10** | **真实手机 + Cloudflare 隧道复核 0.3.0** | 本轮只在本机回环 + Chromium 模拟视口实测；手机上真实解码能力/触控/丢包未复核。自动降档逻辑已用真实 Host 头在冒烟里覆盖，面板「已按远程访问自动降档」的渲染未截图 |
| **W11** | **设置页新字段 GUI 写回** | `streamScale`/`windowScale`/`autoDowngrade` 三个新字段的设置卡已写（含下拉/勾选），但真实 GUI 写入 → `settings.yaml` → `/status` 端到端未跑（同 W2） |
| **W12** | **x11vnc 支持 `-encodings/-quality/-compress` 的真机分支** | 本机 0.9.16-8 不支持，只在测试替身上验证过门控；真机支持时的实际画质/带宽未实测 |
| **W13** | **x11vnc 单进程 CPU 占用** | 同 W3：仍需非沙箱 `pidstat`；0.3.0 只证明带宽显著下降，CPU 未直接测 |
| **W14** | **自适应阈值未用真实手机/隧道数据校准** | 0.3.1 的阈值（RTT 220/100ms、帧延迟 400/120ms、带宽余量 600 KB/s）是工程默认值；隔离实例用**注入采样**验证决策链路，真实隧道下的分布未采集。按现场调 `adapt` 组即可（部署字段） |
| **W15** | **`POST /adapt` 注入口必须在生产保持关闭** | 默认 `inject=false`（关时 403 + 文案）；打开只影响画质档位，但生产不应开启。上生产前核对 profile 未覆盖该键 |
| **W16** | **调档是"闪一下"不是无感** | x11vnc 没有运行期改 `-scale` 的接口 → 只能重启进程。面板用遮罩 + 自动重连把它处理成短暂黑屏 + 原因文案；真正无感要等上游支持运行期改参数 |
| **W17** | **窗口模式的画质档位文案依赖 `xdotool getwindowgeometry`** | 拿不到几何时文案退化成只写 fps（不编数字）；窗口被最大化/拖动后最长 3 秒内更新（几何缓存 3s） |
| **W18** | **H.264 通道是软编，CPU 与任务抢核未在繁忙机器上量过** | 1080p60 `veryfast` 实测 ffmpeg ≈111%（单核 %）。跑编译/模型时降 `h264.frameRate=30`；本机无可用 NVENC，硬编未验证 |
| **W19** | **H.264 在真实手机 + Cloudflare 隧道下的帧率/带宽未复核** | 0.4.0 合并验收只在本机回环 + 桌面 Chromium（客户端 60.2fps / 285KB/s）。手机解码能力、隧道丢包、Safari 16.4 的 WebCodecs 行为未实测 |
| **W20** | **H.264 整屏模式不跟随屏幕尺寸变化** | 只有窗口模式 1 秒轮询几何；换分辨率/插拔显示器要重连（设计如此，README §8 已写） |

## 本轮事故记录（2026-10-30，写下来避免复犯）

- **验收脚本误关用户一个真实窗口**：第一版 `validate-window-20261030.mjs` 的"窗口消失"用例直接
  `xdotool windowkill <当前目标 id>`，而"一键切到窗口模式"按设计挑的是**当前活动窗口** ——
  那次挑中的是用户自己的一个 App 窗口（标题 `dist-arm`），窗口被销毁、进程随之退出（无法恢复）。
  已修：脚本加**安全闸门**（只允许关闭标题含 `DSH-WINDOW-ACCEPT` 的验收自建窗口，否则直接报错退出），
  且证据截图前会把目标指回验收窗口。教训：**验收脚本对真实桌面的破坏性操作必须限定在自己创建的对象上**。

## 本轮教训（2026-10-30 第二轮，0.3.0）

1. **别假定 x11vnc 有某个 flag**：Ubuntu 22.04 的 `x11vnc 0.9.16-8` 只有 `-speeds`/`-scale`，
   **没有** `-encodings/-quality/-compress`（`x11vnc -opts` 里查不到）。第一版实现按需求无条件下发，
   实测直接 `*** unrecognized option(s) ***` 退出 —— 整条串流起不来。改成 `x11vnc -opts` 探测后下发，
   并用 noVNC 的 QualityLevel/CompressLevel 伪编码兜住"编码细化"的实际效果。
2. **测"解码耗时"要认准异步**：tight 里的 JPEG 是异步解的，`flip()` 在有待渲染项时**只是入队**。
   第一版直接量 `_framebufferUpdate` 与 `flip` 的调用耗时，得到 0.1ms 的假数字；
   改成"update 起点 → 真正执行绘制的那次 flip"，并在 `_renderQ` 非空时不结算。
3. **静止桌面只有空更新**：解码中位数会被"没有画面变化"的采样冲成 0。
   验收时要在**画面正忙**的那一刻读诊断条（脚本已经把读取点挪到忙采样结束处）。
4. **测带宽要自己造负载**：只移动自己的验收窗口，既真实又不碰用户桌面（不许 `xdotool mousemove`）。

## 变更纪律（本插件）

- 版本五处同步：`package.json.version` = `src/index.ts` `VERSION` = tgz 文件名 = README/CHANGELOG = profile 依赖行；
- 重打包必升版本号（同版本号 pnpm 不重解压）；插件目录只留当前 1 份 tgz，旧包直接删（回滚靠 git 重建）；
- 不修改 `deepseek-harness/`；不 monkey patch；client 产物必须非 ESM（构建门禁强制）；
- 安全不变量（只绑回环 / 必须密码 / 默认只读 / 每入口复核会话 / 断开即停流）改动必须同步测试与 README §6。
