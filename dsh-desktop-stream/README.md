# dsh-desktop-stream

> DSH 插件：在 DSH web 页面（本机 `127.0.0.1:3082` 或既有 Cloudflare 隧道域名）里**看到并控制本机 X11 桌面**。
>**两条通道**：**兼容（VNC，默认）**= Host 托管 `x11vnc`（只绑回环、随机密码、退出即删）+ vendored noVNC，
> 可只读可控制；**流畅（H.264 60fps）**= 本机 `ffmpeg libx264` **软编** + WebSocket 推帧 + 浏览器 **WebCodecs** 解码，
> 顺滑但**只读**（0.4.0 起，见 §1.3）。
> 两条通道都**默认只串流一个窗口**（整屏串流会让你在同一块屏幕上看到"自己"的镜像套娃），
> 默认只读，接管控制需二次确认，5 分钟无输入自动退回只读，断开即停流。

版本：`0.4.6`（源码 `VERSION`、tgz 文件名、profile 依赖行三处同步，见 §7）

## 1. 它解决什么

Ubuntu 主力机是 X11 图形会话（`XDG_SESSION_TYPE=x11`，`DISPLAY=:0`）。当人不在机器前，想在手机/笔记本上
看一眼桌面、点两下鼠标（比如关掉一个弹窗、点「允许」），过去只能靠 VNC 客户端 + 额外开端口 + 另外一套密码。
本插件把这条链路收进 DSH 自己的登录会话里：**只有能打开你 DSH 页面的人能用，并且默认只能看。**

### 1.1 为什么默认是「窗口模式」而不是整屏（0.2.0）

0.1.0 只串整屏：如果你**就用这台机器的浏览器**看 DSH，画面里必然包含这个浏览器窗口本身 →
出现「桌面 → 浏览器 → 桌面 → 浏览器…」的无限镜像（Droste 套娃），实测「根本没法用」。
这不是渲染 bug（页面里没有 iframe 套嵌，画布只有一个），是"拿摄像头拍自己"的物理问题。

0.2.0 的解法：

1. **默认只串一个窗口**（`x11vnc -id <windowId>`）：画面里只有你选的那个 App（终端/编辑器/浏览器以外的窗口）；
2. **同屏镜像检测**：请求来自回环且目标是整屏时，`/status.sameDisplaySelf=true`，面板顶部给醒目提示条 +
   一键「切到窗口模式」；
3. 整屏模式**保留**（同时看多个 App 时仍有价值），但在选择器里明确标「同机看会镜像套娃」。

### 1.2 为什么手机上看会卡，以及 0.3.0 怎么治（原理与资源占用）

> 用户原话：「远程控制明显卡顿」。实测现场：整屏 1920×1080、12fps、`quality=balanced`，
> 带宽 **440–462 KB/s**、本地帧延迟中位 **209ms**；手机还要经 Cloudflare 隧道，RTT 与丢包再叠一层。

**整条链路（每一段都在花 CPU，没有一段在用 GPU）**：

```
X11 帧缓冲（显存里的画面，CPU 可读）
  │  ① x11vnc 轮询脏区（-wait/-defer 决定帧率），CPU 编码成 Tight/JPEG/ZRLE
  ▼
x11vnc 单进程（单线程编码器）
  │  ② 只绑 127.0.0.1，字节经本插件的 WS⇄TCP 代理（纯字节搬运，几乎不耗 CPU）
  ▼
浏览器里的 noVNC（vendored，JS 实现）
  │  ③ 把 Tight/ZRLE/JPEG 解回像素：**JS 在 CPU 上解码**，再 drawImage 到 canvas 2D
  ▼
手机屏幕（④ 只有这一步的"合成"由 GPU 参与）
```

**结论（可以直接对外说）**：

1. **几乎不用 GPU**。GPU 只在浏览器最后一步"把 canvas 图层合成到屏幕"时参与；
   x11vnc 的编码、noVNC 的解码与绘制全在 **CPU** 上完成。所以看 GPU 占用会误判成"没在干活"。
2. **x11vnc 是单线程编码器**，主要成本 = **分辨率 × 帧率 × 质量**（像素越多、帧越多、JPEG 质量越高，
   编码与带宽越高；缩放 `-scale` 在服务端把像素量直接砍掉，是性价比最高的一档）。
3. 手机端最贵的是**解码 + 绘制**：像素量直接决定 JS 解码耗时。缩放 0.5 让像素量降到 1/4，
   带宽、x11vnc CPU、手机解码耗时**同时**降到大约 1/4。
4. 隧道（Cloudflare）只增加 **RTT 与丢包**，不省带宽；`allowLan` 打开后手机走公网时，
   RTT 从"局域网 5–20ms"变成"公网 60–200ms"，交互延迟的主因常常是它，而不是编码。
5. 0.3.0 的处理顺序：**先降档（scale 0.5 默认 + 远程自动降档）→ 再降编码质量/压缩 → 需要更省时由用户手动选「流畅」档**
   （0.4.2 起「流畅」就是最低档；更低的省流档已整体删除）。
6. 0.3.1 补上两件 0.3.0 没做完的事：**画质档位选择器挪到第一行且按手机宽度做约束**（原来第二行最右侧的
   两个裸下拉在 390 宽视口里被挤出屏幕，用户看不到），**运行期网络自适应**（原来只在连接时降一次，
   链路中途变差/变好画面都不动）。档位与自适应参数见 §4 与 §5.2。

**成本对照（本机 `ubuntu-4090`，`DISPLAY=:0`，隧道场景；数值来自 0.3.0 隔离实例实测，见 FTR-20261030）**：

| 档位 | 帧缓冲（像素量） | 帧率 | 画质 | 实测带宽 | 帧延迟中位 | 浏览器解码 |
|---|---|---|---|---|---|---|
| 整屏 `scale 1`（0.2.0 的整屏行为） | 1920×1080（2.07 MP，×1） | 12fps | balanced | **566 KB/s**（忙碌桌面 1）／用户手机实测 440–462 KB/s | **78 ms** | 0.3 ms |
| 整屏 `scale 0.5`（**0.3.0 默认**） | 960×540（0.52 MP，×0.25） | 12fps | balanced | **220 KB/s**（-61%） | 99 ms | 0.4 ms |
| 窗口模式（默认目标，700×460 窗口） | 700×460（0.32 MP） | 12fps | balanced | 比整屏低一个数量级（只有那个窗口的脏区） | — | — |

> 1) 带宽与"屏幕上有多忙"强相关：**静止桌面只有几 KB/s**，持续有画面变化时才到几百 KB/s。
>    上表是"同一份负载"（验收脚本持续移动自己那个 700×460 窗口）下的对照，所以各档位可比。
> 2) 0.4.2 起「流畅」（0.5×/8fps/low）是**最低标准**：更低的分辨率/帧率档位与「省流模式」已删除。
> 3) 解码耗时只有 0.3–0.4ms：浏览器侧**不是**瓶颈，卡顿的时间花在「x11vnc 捕获+编码」与「隧道传输」上。
>    这也解释了为什么降分辨率/降帧率比调 JPEG 质量更立竿见影。

**给手机用户的推荐配置（0.3.0 默认已经是前两项）**：

| 设置项 | 推荐值 | 为什么 |
|---|---|---|
| 串流目标 | **窗口模式** | 只有那个窗口的脏区在传，比整屏省一个数量级 |
| 帧率 `frameRate` | **8**（弱网就用「流畅」档） | 手机上 8fps 的"能看清"和 12fps 差别不大，带宽与解码线性下降 |
| 缩放 | **`scale 0.5`**（整屏档位默认值） | 像素量 1/4 = 带宽/CPU/解码一起砍 3/4 |
| 画质 `quality` | **low**（「流畅」档即 low） | JPEG 质量 4 + 压缩级别 6，Weak 网络下观感损失小于卡顿收益 |

> 只想「能点两下」时，面板画质下拉直接选 **「流畅」**：`scale 0.5 + 8fps + quality low`（0.4.2 起的最低档）。

### 1.3 第二条通道：H.264 软编 60fps（0.4.0 起，仍默认 VNC）

VNC 通道**没有帧间压缩**：画面一动就一大片重传，帧率被 x11vnc 的轮询（`-wait`/`-defer`）卡在 6–12fps，
延迟靠"等下一次轮询"。所以 0.4.0 加了一条独立通道：**ffmpeg libx264 软编 → Annex B 切分 → WebSocket → WebCodecs**。

**为什么不用标准 WebRTC**：公网入口是 Cloudflare 隧道，**只转 HTTP/WS，不转 UDP**。
标准 WebRTC 要 ICE/STUN（UDP 打洞）或 TURN over UDP，在这条链路上必死。所以自己搬 H.264 裸流：

```
ffmpeg -f x11grab -framerate 60 -i :0.0[+X,Y] -video_size WxH
  -c:v libx264 -preset veryfast -tune zerolatency -g 60 -bf 0
  -x264-params keyint=60:min-keyint=60:scenecut=0:rc-lookahead=0:sync-lookahead=0
  -pix_fmt yuv420p -f h264 -
→ Host 切 Annex B 成 access unit（跨 chunk 的 start code；AUD/slice 分组；取 SPS/PPS）
→ WebSocket：二进制 = 一帧（前缀 版本+flags+pts），文本 = JSON（ready/stats/error/restart）
→ 浏览器 WebCodecs VideoDecoder → VideoFrame → canvas
```

为什么选 `veryfast`（本机 1080p60 实测，`ops/validation/h264-60fps-20261030/bench-h264.sh` 可复跑）：

| 预设 | 带宽 | CPU（单核 %） |
|---|---|---|
| `ultrafast` | 435 KB/s | ~100% |
| **`veryfast`（默认）** | **290 KB/s** | **~150%** |
| `faster` | 更低 | 更高 |

**两条通道实测对照**（隔离实例、真 Chromium、整屏 1920×1080、同一段"窗口在动"的内容；
0.4.0 隔离验收 3099 与本次合并验收 3100 两次实测同量级，完整数据见
[`docs/测试/FTR-20261030c-H264通道集成验收.md`](docs/测试/FTR-20261030c-H264通道集成验收.md)）：

| 通道 | 带宽 | 帧率 | 帧延迟（中位，移动自己的窗口 → 画布像素变化） | ffmpeg/x11vnc CPU |
|---|---|---|---|---|
| **流畅（H.264 60fps）** | **285 KB/s** | **60 fps** | **27 ms** | ffmpeg ≈ 111%（单核 %） |
| 兼容（VNC，默认档） | 85 KB/s（随内容变化） | 12 fps | 86 ms | x11vnc（未单独计量） |

> VNC 的带宽**取决于屏幕变化面积**（静止时几乎为 0，整屏滚动时会飙到数百 KB/s），所以上表只代表
> "一个小窗口在动"的场景；H.264 是恒定码率型（画面越复杂略升），60fps 下稳定在 280–290 KB/s。

**与 VNC 通道的区别（一句话版）**：

| 维度 | 兼容（VNC） | 流畅（H.264 60fps） |
|---|---|---|
| 编码 | x11vnc + tight/JPEG（**无帧间压缩**） | ffmpeg libx264（**帧间压缩**，1 秒 GOP） |
| 帧率 | 6–12fps（受 `-wait`/`-defer` 轮询限制） | 15–60fps（默认 60） |
| 延迟 | 86ms（等下一次轮询） | 27ms（zerolatency） |
| 通道 | VNC 协议经 WS⇄TCP 双向代理 | 自研 WS 推帧（Annex B → access unit） |
| 输入 | **可控制**（二次确认后接管鼠标键盘） | **只读**（0.4.0 无输入通路） |
| 画质档位 | 受 `scale/frameRate/quality` 与自适应影响 | 不受影响（独立 `h264` 组：帧率/预设） |
| CPU | 低（编码在 x11vnc 里，未单独计量） | 高（1080p60 `veryfast` 约 1.1–1.5 核） |
| 浏览器要求 | 任意支持 WebSocket 的浏览器 | 需 **WebCodecs**（Chrome/Edge 94+、Safari 16.4+；Firefox 不支持） |

**什么时候用哪个**：

- **要用鼠标键盘操作桌面**（点掉一个弹窗、按「允许」、改配置文件）→ **兼容（VNC）**。H.264 通道只读。
- **只想"看着顺"**（盯构建日志滚动、看动画/演示、确认某个界面状态）→ **流畅（H.264 60fps）**。
- **手机 4G/弱网、或隧道很慢** → 先试 H.264（恒定 ~285KB/s、帧间压缩，比 VNC 满屏重传省）；
  仍然不够就回 VNC + 「流畅」档（0.5× / 8fps，最低档）。
- **机器 CPU 已经在忙**（跑编译/模型）→ 用 VNC：H.264 是软编，会和你的任务抢 1 核多。
- **Firefox / 老浏览器 / 不支持 WebCodecs** → 面板会自动降级回 VNC 并说明原因，不用管。

**这条通道的取舍（写清楚，避免误用）**：

- **只读**：0.4.0 的 H.264 通道没有输入通路（不发指针/键盘事件）。要操作桌面请切回「兼容（VNC）」通道；
  画布右下角常显「只读：不发送输入」，鼠标位置只用来显示"你指的位置是桌面上的哪一点"（坐标换算见 `mapCanvasPointToStream`）。
- **需要浏览器支持 WebCodecs**（Chrome/Edge 94+、Safari 16.4+）：不支持时面板**明确降级回 VNC** 并给原因，
  不会留一块黑画布（Firefox 目前就是这条路径）。
- **软编 = 吃 CPU**：1080p60 `veryfast` 约 1.1–1.5 核。机器忙的时候它会和你的任务抢 CPU；
  这时可以在设置里把 `h264.frameRate` 降到 30（带宽与 CPU 大约减半）。
- **窗口模式会跟随窗口移动**：1 秒轮询窗口几何，窗口被拖动/缩放后自动重建抓取（`restart` 消息 +
  新 `ready`，页面不刷新）。整屏模式不轮询（屏幕尺寸变化需要重新连接）。
- **切通道会停旧进程**：vnc ⇄ h264 切换时宿主先停掉另一条的进程（两条同时抓同一块屏 = 双倍 CPU），
  目标窗口保留，审计记一条 `channel-switch`。

## 2. 环境支持矩阵

| 环境 | 支持度 | 说明 |
|---|---|---|
| `ubuntu-4090`（本机主力，X11 + systemd，本体 127.0.0.1:3082） | **全量** | 依赖 `x11vnc`（`sudo apt install x11vnc`）；**窗口模式另需 `xdotool`**（`sudo apt install xdotool`，可选：缺了窗口模式禁用并给文案，整屏模式仍可用）。X11 会话 + 有 X 访问权的用户即可；Wayland 下 x11vnc 只能抓 XWayland 窗口，**未适配** |
| `windows-lite`（官方桌面版，`~/.dsh`/profile `desktop`） | **不支持（可安装、加载不崩、明确提示）** | 无 X11、无 x11vnc；`/status` 返回 `environment.ready=false` 并给原因。平台差异只用配置键表达（`vncBinary`/`display`），代码里没有 OS 探测分支 |
| 隔离实例（测试用独立 `DSH_HOME` + 独立端口） | 全量 | 见 `docs/部署/TTM-隔离验证与回滚.md` |

窗口列表工具（全部**可选**，只在窗口模式下用到，不新增任何运行时 npm 依赖）：

| 工具 | 必需性 | 用途 | 缺失时 |
|---|---|---|---|
| `xdotool` | **窗口模式必需** | `search --onlyvisible` 枚举窗口、`getwindowgeometry` 读几何、`getwindowname` 读标题、`-id` 窗口存活探测 | 窗口模式禁用；`/status.environment.windows` 与面板给 `sudo apt install xdotool` 文案；整屏模式不受影响 |
| `xprop` | 可选 | 读 `WM_CLASS`（提高 `likelySelf` 判定与显示精度） | 只用标题判定，不静默失败（`/windows.tool.xprop=false`） |
| `xwininfo` | 可选 | 识别 root 窗口（避免把整屏当成一个可选窗口） | 退化为按几何+标题过滤 |
| `wmctrl` | 可选 | 交叉校验（有则用） | 完全不依赖 |

## 3. 安装（tgz，唯一方式）

```bash
cd dsh-plugins-public/dsh-desktop-stream
pnpm check          # 构建 + 双 tsconfig 类型 + 单测 + 冒烟（全绿才继续）
npm pack            # 生成 dsh-desktop-stream-0.4.6.tgz
```

Ubuntu（源码版；CLI 不在 PATH）：

```bash
cd ../deepseek-harness && DSH_HOME=~/.dsh pnpm dsh plugin --profile web add /abs/path/dsh-desktop-stream-0.4.6.tgz
# 装完需重启本体（需要用户同意）：systemctl --user restart dsh-web
```

Windows（桌面版，本插件能力不支持、仅保证可装可加载）：
`dsh.cmd plugin --profile desktop add <abs>.tgz`，之后**托盘退出后重开**应用。

## 4. 怎么用

1. 打开 DSH web → 左侧栏顶部 **「更多」** 菜单 → 点 **「远程桌面」**
   （不再占一级列表一行；与「皮肤/代码评审/免费搜索」同一套菜单行 UI）。
2. 第二行工具栏 **「串流目标」**：默认已经选中一个窗口（优先"你此刻在用的那个 App"），
   下拉里可换成别的窗口或 **整屏（整个屏幕 · 同机看会镜像套娃）**；点 **「刷新窗口」** 重新枚举。
   - 列表默认**隐藏**疑似浏览器窗口（勾「显示疑似浏览器的窗口（N）」可展开），避免又选回自己造成套娃；
   - 缺 `xdotool` 时这里会显示可操作提示，此时只能整屏。
3. 点 **「连接（只读）」** → 主区出现该窗口的画布；`画布` 右侧可切 **「适应窗口」（等比缩放居中）/「原始尺寸」（1:1，超出滚动）**，
   点「全屏」满屏观看。工具栏会常显 **目标：窗口「标题」** 或 **目标：整屏**。
4. 若当前是整屏且从本机浏览器访问，顶部会出现红框提示 **「你正在同一块屏幕上查看自己」** + 一键 **「切到窗口模式」**。
5. 需要操作时点 **「接管控制」** → 二次确认（弹窗写明"你现在可以操作本机桌面；5 分钟无输入自动退回只读"）
   → 宿主把 x11vnc 从 `-viewonly` 重启为可控制，画布重连。此时**页面顶部常驻红条**「正在远程控制本机桌面 · 一键断开」。
6. **「退回只读」/「断开」**：退回只读仍保持观看（**目标不变**）；断开立即让宿主杀掉 x11vnc（审计里能看到）。
7. 目标窗口被你关掉（关终端/关 App）：宿主**自动停流**，面板显示「目标窗口已关闭，串流已自动停止」+ 重选入口，
   不会留一块冻住的画布反复重连。
8. 想在外面（公网/局域网）用：设置 → 插件 → `dsh-desktop-stream` → 打开 **「允许局域网/公网访问」**（见 §6）。
9. **卡的时候先看诊断条**（工具栏第二行，0.3.0 起常显）：`目标 / 分辨率 / 缩放 / fps / 编码 / 带宽 / 通道 RTT / 解码`。
   - 「带宽」高（>200 KB/s）→ 降缩放或选「流畅」档；
   - 「通道 RTT」高（>200ms）→ 隧道/网络问题，降档只能缓解不能治；
   - 「解码」高（>30ms）→ 手机 CPU 跟不上，降缩放最有效。
10. **档位下限（0.4.2）**：最低标准是 **「流畅」（0.5× / 8fps / low）**；「省流模式」与更低档位已整体删除。
11. **画质档位**（工具栏**第一行**「画质」下拉，0.3.1 起；手机优先）：
    | 档位 | 缩放 | 帧率 | 画质 | 1920×1080 屏幕上的实际分辨率 |
    |---|---|---|---|---|
    | 流畅 | 0.5× | 8fps | low | 960×540 |
    | 均衡 | 0.75× | 12fps | balanced | 1440×810 |
    | 清晰 | 1× | 12fps | balanced | 1920×1080 |

    选项文案里的分辨率是**按当前目标几何换算**出来的（整屏 = 屏幕分辨率，窗口 = 那个窗口的尺寸）；
    拿不到几何时只写 fps，不会编一个数字。选「跟随设置」= 回到设置页的帧率/画质/缩放。
    手动选档后**锁定自适应 60 秒**（面板显示「已锁定，60 秒后恢复自适应」+ 一键「恢复自适应」立即解锁）。
12. **网络自适应（0.3.1，设置项 `autoAdapt` 默认开）**：链路中途变差/变好会自己调档，规则见 §5.2。
    面板会说明原因：「网络偏弱，已自动降为 流畅」/「网络恢复，已回到设置默认档」/「已锁定，N 秒后恢复自适应」。
    调档期间画布盖一层遮罩并**自动重连**（目标窗口不变、审计不清），不需要用户点任何东西。
13. **切通道**（工具栏「通道」按钮，0.4.0 起）：在 **兼容（VNC）** 与 **流畅（H.264 60fps）** 之间来回切。
    - 切之前宿主会**先停掉另一条通道的进程**（两条同时抓同一块屏 = 双倍 CPU），**目标窗口保留**；
    - 当前在看画面时切换会**自动重连**（闪一下，不是断线），审计里能看到 `channel-switch`；
    - H.264 通道**只读**：画布右下角常显「只读：不发送输入」，要操作请切回兼容通道；
    - 不支持 WebCodecs 的浏览器会被自动切回 VNC 并说明原因；
    - 设置页的「默认使用流畅通道」只决定**连接时先走哪条**，按钮切换**不写回**设置。
14. 入口在 **「更多」菜单**（不占一级列表）：菜单行图标 16px，随主题色。

## 5. 能力与接口

路由全部挂在 `ctx.webServer` 的 `/api/desktop-stream` 前缀（**每个入口都复核 DSH 登录会话**）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/desktop-stream/status` | 运行态/端口/只读/**目标**/**`sameDisplaySelf`**/**`effective`（生效的缩放/帧率/画质/JPEG 质量/压缩级别/**命中的画质档位**）**/**`session`（手动/自动档位）**/**`adapt`（自适应档位/上限/原因/锁定/最近一窗采样）**/**`targetGeometry`（分辨率文案数据源）**/**`h264`（H.264 通道运行态：available/running/clients/fps/kbps/frames/bytes/restarts/pid/geometry/preset/codec）**/环境探测/在册连接/空闲倒计时/提示/`windowGone` |
| GET | `/api/desktop-stream/windows` | 可选窗口列表（`id/title/class/geometry/likelySelf` + `activeWindowId` + `tool` 探测）；缺 xdotool 时 `available:false` + 文案 |
| POST | `/api/desktop-stream/start` | body `{ viewOnly?: boolean, windowId?: string }`。`windowId` 缺省 = 整屏；**只接受十进制/`0x` 十六进制**（会进 argv）。幂等；模式/目标/**生效参数**变化则重启 x11vnc |
| POST | `/api/desktop-stream/session` | body `{ manual?, frameRate?, quality?, scale?, preset?, unlock? }`。会话级覆盖，**不改设置值**；`preset` = 一档三参数一起写（0.3.1，只接受 `smooth/balanced/clear`）、`null` = 跟随设置；`unlock:true` = 立即解锁自适应；非法档位 400 |
| POST | `/api/desktop-stream/adapt` | body `{ inject: { bandwidthKBps?, rttMs?, frameLatencyMs? } \| null }`（0.3.1）。**验收/调试专用**，需部署键 `adapt.inject=true`（默认关，关闭时 403 + 文案）；注入后宿主停止真实采样，决策路径与生产同一条 |
| POST | `/api/desktop-stream/stop` | 立即杀 x11vnc + 断连 + 删密码文件（幂等） |
| POST | `/api/desktop-stream/input` | 客户端上报"真实用户输入"（宿主据此做空闲退回只读；非控制模式 409） |
| GET | `/api/desktop-stream/audit?limit=N` | 最近 N 条审计（JSONL 落在 `$DSH_HOME/desktop-stream/audit.log`） |
| WS | `/api/desktop-stream/ws` | 升级前校验会话；通过后与 `127.0.0.1:<rfbport>` 双向转码（**兼容/VNC 通道**） |
| WS | `/api/desktop-stream/h264` | 升级前校验会话 + 回环闸门 + `windowId` 校验（非法 400）；通过后推 H.264 access unit（**流畅通道**，只读）。目标用 query：`?windowId=<id>` / `?screen=1`（缺省沿用当前目标） |

设置页字段（`settings` 组，volatile，改完即时生效）：帧率(1–30)、画质(low/balanced/high)、
**整屏缩放档位（`streamScale`，默认 0.5）**、**窗口缩放档位（`windowScale`，默认 1）**、
**远程访问自动降档（`autoDowngrade`，默认开）**、**运行期网络自适应（`autoAdapt`，默认开）**、
**H.264 通道组（`h264`：`enabled` 默认关 = 仍走 VNC、`frameRate` 15–60 默认 60、`preset` ultrafast/veryfast/faster 默认 veryfast）**、
允许控制、允许局域网/公网、空闲超时(1–120 分钟)、审计保留条数(20–10000)、
**默认串流目标（`window` 默认 / `screen`）**。
部署字段（改后重载插件）：`vncBinary`、`display`、`stateDir`、`emptyStopMinutes`、`reconnectGraceSeconds`、
**`adapt` 组**（`sampleMs / windowSeconds / cooldownSeconds / lockSeconds / rttWeakMs / rttSurplusMs /
frameWeakMs / frameSurplusMs / bandwidthSurplusKBps / inject`；冷却下限 15s、锁定下限 60s 是硬约束）。

`cordis.patch.yml` 的分层约定：条目 `id` = profile 条目 id = 设置命名空间（`configForms.get('desktop-stream')`
与 `SettingsForms.describe()` 都按它寻址，写错会抛 `No configurable plugin entry`）；`name` = 包名
（= `plugins.bundle.config` 槽的 key）。部署字段写在条目 `config` 下，用户设置在 `settings` 组并标 volatile
（设置页与面板改完即时生效，落 profile 用户层，无需重启）。只声明代码实际消费的键：每个键都在
`src/host/config.ts` 的 Config schema 里且有读取处。

逐键语义：

| 键 | 默认 | 语义与约束 |
|---|---|---|
| `vncBinary` | `x11vnc` | PATH 中的名字或绝对路径。缺失时面板/状态给可操作提示，不静默禁用 |
| `display` | `''` | X11 display；空串 = 取 `$DISPLAY`（Ubuntu 图形会话通常是 `:0`） |
| `stateDir` | `''` | 审计日志 + 0600 临时 rfbauth 文件；空串 = `$DSH_HOME/desktop-stream` |
| `emptyStopMinutes` | `0` | 无客户端时额外保持时长的下限（分钟）；0 = 只用 `reconnectGraceSeconds` |
| `reconnectGraceSeconds` | `8` | 最后一个客户端断开后的重连宽限（秒）：模式切换会重启 x11vnc，客户端需要这段时间重连 |
| `adapt.sampleMs` | `1000` | 采样周期（毫秒） |
| `adapt.windowSeconds` | `6` | 滑动窗口长度（秒）：一窗聚合完才判一次（推荐 5–8 秒） |
| `adapt.cooldownSeconds` | `15` | 两次自动调整之间的冷却（秒，下限 15，低于会被夹紧） |
| `adapt.lockSeconds` | `60` | 用户手动选档后的锁定时长（秒，下限 60，低于会被夹紧） |
| `adapt.rttWeakMs` / `rttSurplusMs` | `220` / `100` | 通道 RTT 阈值（毫秒）：> `rttWeakMs` 判弱网；≤ `rttSurplusMs` 算延迟良好 |
| `adapt.frameWeakMs` / `frameSurplusMs` | `400` / `120` | 帧延迟（WS 写阻塞）阈值（毫秒） |
| `adapt.bandwidthSurplusKBps` | `600` | 升档前的余量确认：当前推送带宽超过它就不算「明显富余」（KB/s） |
| `adapt.inject` | `false` | 验收/调试：允许 `POST /adapt` 注入合成采样（打开后停止真实采样） |
| `frameRate` | `12` | 目标帧率（fps）→ x11vnc `-wait`/`-defer` |
| `quality` | `balanced` | 画质档位 → `-speeds` + JPEG 质量/压缩级别伪编码（low=0.4/4/6 · balanced=0.7/6/3 · high=1.0/8/1） |
| `streamScale` | `0.5` | 整屏缩放档位（x11vnc `-scale`，0.4/0.5/0.75/1）：0.5 = 1920×1080 → 960×540，带宽与编解码约 1/4 |
| `windowScale` | `1` | 窗口缩放档位：窗口本身不大，默认不缩放 |
| `autoDowngrade` | `true` | 非回环来源（隧道/局域网/手机）自动降档一次；关掉即完全按设置值跑 |
| `autoAdapt` | `true` | 运行期网络自适应：按带宽/RTT/帧延迟自动降或升一档（上限 = 设置默认档，不到「清晰」） |
| `allowControl` | `true` | 关闭 = 永远只读；开启后仍需每次二次确认 |
| `allowLan` | `false` | 默认仅 127.0.0.1/::1；公网/局域网需显式开启 |
| `idleTimeoutMinutes` | `5` | 控制模式空闲超时（分钟）：无输入到点由宿主自动退回只读 |
| `auditRetain` | `500` | 审计保留条数（超出按最旧裁剪） |
| `defaultTarget` | `window` | 默认串流目标（0.2.0 起）：`window` = 只串一个窗口（避开同屏镜像套娃） |

**调参注意**：`adapt` 组是部署字段，改了要重载插件。`cooldownSeconds` 与 `lockSeconds` 低于 15s / 60s
会被夹紧到下限；验收想跑快只能缩短 `windowSeconds`（例如调到 1），或打开 `inject` 用合成采样
快速跑完降档/升档全流程。

### 5.1 编码细化在哪一层生效（重要，别被 `-quality` 误导）

| 旋钮 | Host（x11vnc argv） | Client（noVNC 伪编码） | 本机实际生效的是 |
|---|---|---|---|
| 帧率 | `-wait`/`-defer` | — | Host |
| 缩放 | `-scale <0.5/0.75/1>` | — | Host |
| 提速倾向 | `-speeds <0.4/0.7/1.0>` | — | Host |
| JPEG 质量 | `-quality <4/6/8>`（**仅当 x11vnc 认这个 flag**） | `qualityLevel`（SetEncodings 的 QualityLevel 伪编码） | Client（伪编码） |
| 压缩级别 | `-compress <6/3/1>`（同上） | `compressionLevel`（CompressLevel 伪编码） | Client（伪编码） |
| 只用 tight | `-encodings tight`（同上） | noVNC 的编码优先级里 tight 已在 ZRLE 之前 | Client + Host |

**为什么加这层说明**：Ubuntu 22.04 的 `x11vnc 0.9.16-8` 只认 `-speeds`，**不认** `-encodings/-quality/-compress`
（`x11vnc -opts` 里没有，传了会 `*** unrecognized option(s) ***` 直接退出，实测）。
所以插件**先探测**（`x11vnc -opts`）再决定 argv：不支持就一个都不下发，编码细化改由浏览器的
QualityLevel/CompressLevel 伪编码完成 —— LibVNCServer 认这两个伪编码，效果等价。
诊断条的「编码」栏会显示 `（经伪编码）` 以示区分；`/status.environment.x11vnc.encoder` 给出探测结果。


### 5.2 运行期网络自适应（0.3.1）的口径

| 项 | 值 | 说明 |
|---|---|---|
| 采样 | 每 1s | 宿主向浏览器发 WS ping（浏览器协议栈自动回 pong）→ 通道 RTT；统计 `bytesToClient` 差分 → 带宽；统计每帧写 WS 的**写阻塞**时长 → 帧延迟 |
| 窗口 | 6s（5–8s） | 一窗内三个指标各取**中位数**（抗单次抖动），一窗结束判一次 |
| 弱网判定 | RTT > 220ms **或** 帧延迟 > 400ms | 任一超标即弱 |
| 富余判定 | RTT ≤ 100ms **且** 帧延迟 ≤ 120ms **且** 当前推送带宽 ≤ 600 KB/s | 带宽在这里只用来确认"还有余量"，**不用它判弱网**（见下） |
| 滞回 | 连续 **2** 个弱窗 → 降一档；连续 **3** 个富余窗 → 升一档 | 单窗抖动不动作 |
| 冷却 | 两次调整之间 ≥ **15s** | 到点后如果仍然弱会继续降 |
| 锁定 | 手动选档后 **60s** 不自动改 | 面板给倒计时文案 + 「恢复自适应」立即解锁 |
| 上限 | 设置默认档，且**封顶到「均衡」** | `adaptRungs(设置缩放)` 决定可用档位；**永不把「清晰」当目标**；设置本身就是最低档（流畅）时没有可降空间 |
| 一次调整 | scale + fps + quality **一起下发，只重启一次** x11vnc | 审计里一次 `restart` + 一条 `adapt`（含原因与采样数字） |

**为什么不用带宽判弱网**：带宽是"我们正在推多少"，不是"链路有多宽"。静止桌面只有几 KB/s，
用它判弱会得出"网络很差"的荒谬结论；画面一忙就到 500 KB/s，也不代表链路没问题。
所以判定靠**延迟证据**（通道 RTT + 写阻塞），带宽只用于展示与升档前的余量确认。

**客户端配合**：`/status.adapt.lastChangeAt` 变化时面板给画布盖遮罩并**自动重连**（宿主重启了 x11vnc，
端口变了）；目标窗口沿用、审计不清、不调 `/stop`。自适应与用户手动意图冲突时后者优先
（宿主用 `adaptEpoch` 让在途决策作废）。

### 5.3 H.264 通道的线协议（自研，版本 `H264_PROTOCOL_VERSION = 1`）

| 方向 | 形态 | 内容 |
|---|---|---|
| Host → Client | 二进制 | 一帧 = `magic(4) + 版本(1) + flags(1) + ptsUs(8)` 头 + Annex B 负载（关键帧带 SPS/PPS） |
| Host → Client | 文本 JSON | `ready`（分辨率/codec/fps/几何）、`stats`、`error`、`restart` |
| Client → Host | 文本 JSON | `request-keyframe`（丢帧/解码失败后主动要一个 IDR）；其它一律忽略 |

**背压**：解码队列超过 `H264_MAX_DECODE_QUEUE`（8）时**丢非关键帧**、**关键帧永远不丢**（否则画布再也回不来）。
**丢帧可见**：客户端统计（`frames/fps/bytes/decodeMs`）直接进诊断条，不猜。

## 6. 安全默认值（重要）

| 项 | 默认 | 说明 |
|---|---|---|
| `allowLan` | **否** | 只接受回环来源（`127.0.0.1`/`::1`）。经 Cloudflare 隧道域名或局域网 IP 访问会被 **403** 并记 `lan-reject` 审计。要远程用必须显式打开 |
| 控制 | **默认只读** | `start` 缺省 `viewOnly=true`；接管控制需二次确认弹窗 |
| 通道 | **H.264 通道只读** | 「流畅」通道 0.4.0 **没有输入通路**（WS 只接受 `request-keyframe`）；要操作必须显式切回 VNC 并二次确认 |
| 空闲 | **5 分钟退回只读** | 客户端上报真实输入；宿主侧守卫独立判定（客户端崩了也会退） |
| 断开 | **即停流** | 断开/卸载/红条一键断开 → `POST /stop` → x11vnc 立刻被杀；另有"无客户端超宽限"兜底 |
| 目标 | **默认窗口模式** | 只串一个窗口（`-id`），避免同屏镜像套娃；整屏保留但显式标注会套娃；`windowId` 强校验（只放行十进制/`0x`，不进任意 argv） |
| 监听 | **只回环** | x11vnc 固定 `-localhost -noipv6`，端口随机；不额外开公网端口，对外只经 3082/既有隧道 |
| 认证 | **必须密码** | 每次启动随机 8 位口令 → `x11vnc -storepasswd` 写进 `stateDir` 的 0600 临时文件（`-rfbauth`），进程退出/停止即删；口令**不出现在 URL、argv、审计、日志**里 |
| 鉴权 | **复用 DSH 会话** | 路由通过宿主 `webServer` 的 `auth: 'required'` 统一复核 Host/Origin 与 `dsh-auth-<authority>` cookie（0.4.0 已移除 `connection.requestRejection`），未登录 401、来源不可信 403，均写审计 |
| 审计 | **落盘可见** | `start/stop/restart/connect/disconnect/input/auth-reject/lan-reject/auto-revoke/crash`；面板「审计」按钮可见 |

## 7. 版本五处同步

`package.json.version` = `src/index.ts` 的 `VERSION` = tgz 文件名 = README/CHANGELOG 提及 = profile 依赖行。
重打包**必须升版本号**（同版本号 pnpm 按 integrity 判定"已最新"，不重新解压 → 残留旧布局）。

```bash
grep -rn "0.4.6" README.md CHANGELOG.md docs package.json src/index.ts
grep -n "dsh-desktop-stream" ~/.dsh/profiles/web/package.json
```

## 8. 已知边界

- **只验证了 Ubuntu X11**；Wayland 会退化成"只看到 XWayland 窗口"，未做适配也未验证。
- **窗口模式只列 X11 顶层可见窗口**；无标题且无 `WM_CLASS` 的窗口会被剔除（用户无法辨认）；
  最小化的窗口不在列表里（先恢复再点「刷新窗口」）。
- **一键「切到窗口模式」挑的是"当前活动窗口"**（可能不是你期望的那个 App）：它等价于"你此刻在用的那个"；
  不对就下拉换一个。
- `-id` 模式下目标窗口被最小化时，x11vnc 画布是黑的但窗口仍存在 → 不会自动停流（按 Alt-Tab 恢复即可）。
- 窗口列表拉取失败（`/windows` 不可用）时点「连接」会**退回整屏**：此时镜像提示条会立刻出现（不是静默套娃）；
  修好 `xdotool` 后点「刷新窗口」再选一个窗口即可。
- **不支持多用户并发控制**：多个连接共享同一模式（都只读或都可控制）；x11vnc 以 `-shared` 启动。
- 模式切换 = **重启 x11vnc**（上游没有运行期切换 `-viewonly` 的公开接口），客户端会闪断重连约 1 秒。
- 剪贴板文本同步依赖 noVNC 默认行为，未做额外验证。
- 音频/多屏/高 DPI 未适配。
- **`-scale` 会同时缩小光标与文字**（x11vnc 的 `-scale_cursor` 默认跟随缩放）：`0.5` 档下小字号会发虚，
  需要读小字时把缩放调到 `0.75`/`1`（面板「手动档位」可即时切）。
- **「解码耗时」只覆盖浏览器这一侧**（一次 framebuffer update 的处理 + 画到 canvas）；
  x11vnc 的编码耗时与隧道耗时用「通道 RTT」和端到端帧延迟间接体现，插件没有权限读取本机任意进程的 CPU。
- 0.3.0 只在**本机 Ubuntu X11 + 隔离实例**上实测；真实手机浏览器与 Cloudflare 隧道下的观感未复核。
- **0.3.1 的自适应阈值是"工程默认值"**（RTT 220/100ms、帧延迟 400/120ms、带宽余量 600 KB/s + 冷却 15s/锁定 60s），
  在隔离实例上用**注入合成采样**验证了决策链路；真实手机 + Cloudflare 隧道下的实际分布未采集，
  可能需要按现场调 `adapt` 组的阈值（那是部署字段，改后重载插件）。
- **`POST /adapt` 是验收/调试口**（`adapt.inject=true` 才开）：它只影响画质档位，但生产上应保持关闭。
- **H.264 通道只读**（0.4.0）：没有输入通路，坐标换算只用于"显示你指的是桌面哪一点"。远程操作请用 VNC 通道。
- **H.264 需要 WebCodecs**：Firefox 目前不支持 → 自动降级回 VNC（有文案）；Safari 16.4 以下同样。
- **H.264 是软编**（libx264，不用 NVENC）：1080p60 `veryfast` 约 1.1–1.5 核；CPU 紧张时降到 30fps。
  本机没有可用的 NVENC 验证路径，硬编未做。
- **H.264 的 60fps 是"编码侧"**：浏览器解码 + 画布的实际上限还受手机/客户端性能限制；
  实测 60.2fps 是桌面 Chromium 的结果，真手机未测。
- **H.264 整屏模式不跟随屏幕尺寸变化**（只有窗口模式 1 秒轮询几何）；换分辨率要重连。
- **两条通道不能同时看**：切通道会停掉另一条的进程（省 CPU），所以不能在两个标签页里各看一条。
- **0.4.0 的合并验收只在隔离实例 3100 做过一次**（真 Chromium、整屏 + 窗口各一段）；
  真实手机 + Cloudflare 隧道下的 H.264 帧率/带宽未复核。
- 调档期间画面会**闪一下**（x11vnc 没有运行期改 `-scale` 的接口，只能重启）：面板用遮罩 + 自动重连把它
  处理成"短暂黑屏 + 一句原因"，不是无感切换。

## 9. 文档

- 需求：`docs/需求/BRD-20261029-桌面串流.md`
- 设计：`docs/设计/SAD-20261029-桌面串流.md`
- 计划/进度：`docs/管理/PP-项目计划.md`
- 验收实测：`docs/测试/FTR-20261029-首版验收.md`（0.1.0 首版）、`docs/测试/FTR-20261030-窗口模式验收.md`（0.2.0 窗口模式）、
  `docs/测试/FTR-20261030-卡顿与折叠态验收.md`（0.3.0 缩放/降档/诊断条/折叠态）、
  `docs/测试/FTR-20261030b-分辨率档位与网络自适应验收.md`（0.3.1 画质档位/运行期自适应）、
  `docs/测试/FTR-20261030c-H264通道集成验收.md`（0.4.0 H.264 通道集成：两条通道 + 切通道 + 自适应共存）
- 部署/回滚/隔离验证：`docs/部署/TTM-隔离验证与回滚.md`
- 第三方组件（noVNC MPL-2.0）：`THIRD-PARTY-NOTICES.md`、`src/vendor/novnc/MODIFICATIONS.md`

## 10. 许可证

MIT（本插件代码）。内置 noVNC 为 MPL-2.0、pako 为 MIT，见 `THIRD-PARTY-NOTICES.md`。
