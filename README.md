# dsh-plugins-public

DSH（DeepSeek Harness）公开自研插件 monorepo（`IamWWT/dsh-plugins-public`）。私有/内部插件在相邻的 `../dsh-plugins-private/` 管理；本仓插件独立提交、独立版本。

## 插件清单

| 插件 | 版本 | 说明 |
|---|---|---|
| `dsh-agent-browser` | 0.2.4 | Agent 可操作的本机浏览器（Qoder 式右侧栏）：宿主用系统 Chromium/Chrome 经 CDP 直控，持久化 profile 复用登录态；右侧栏 agent-browser 页签每 500ms 显示当前 URL/标题与最新截图，Agent 开始操作时自动展开并切到该页签。不使用 Playwright / bsk。 |
| `dsh-agent-status` | 0.1.6 | Agent 运行动态看板（右侧栏页签）：宿主直接读 ctx.agents 与各会话投影，列出每个存活子 agent 的状态、耗时、轮次/步骤、token 与排队消息；Agent 调 show_agent_status 即把面板掀到用户眼前，点行可打开该子会话。只读、不唤醒冷会话。 |
| `dsh-audio` | 1.0.3 | DSH 本地音频套件：文字转语音（sherpa-onnx Matcha/Kokoro、Qwen3-TTS、llama.cpp 声音克隆、edge-tts 在线可选，纯 CPU）+ 语音转文字（faster-whisper large-v3 int8 + Silero VAD，纯 CPU）。一个包同时提供 TTS 与 ASR：右侧栏「文字转语音」「语音转文字」两个面板、Agent 工具 atts_status/atts_voices/atts_synthesize 与 atc_status/atc_transcribe、HTTP /api/audio-tts/* 与 /api/audio-transcriber/*。 |
| `dsh-desktop-stream` | 0.4.6 | DSH 桌面串流插件：通过 DSH web 页面远程观看并（显式确认后）控制本机 X11 桌面。两条通道：**兼容（VNC）**= Host 侧托管 x11vnc 子进程（仅绑回环、随机密码、退出即删）+ vendored noVNC，默认只串流一个窗口（`-id`，避免同屏镜像套娃）；**流畅（H.264 60fps）**= 本机 ffmpeg libx264 **软编**（zerolatency、1 秒 GOP）+ 自研 Annex B→access unit 切分 + WebSocket 推帧 + 浏览器 WebCodecs 解码到 canvas，绕开「Cloudflare 隧道只转 HTTP/WS、不转 UDP 所以上不了标准 WebRTC」的限制。两条通道都默认只读、控制需二次确认、5 分钟无输入自动退回只读、断开即停流。 |
| `dsh-gateway-compaction` | 2.3.1 | Provider-neutral DSH compaction: bounded chunked summaries, per-model budgets, native settings and safe durable transactions. |
| `dsh-kb` | 0.5.4 | DSH / agent 侧的 dsh-kb 记忆核心：`~/.dsh-kb` 记忆库的结构 / 校验 / 本地检索 / 生命周期 / 读闸门 / 写边界。 提供 `kb` 子命令 CLI 与 DSH 原生工具注册；检索只做本地加权 —— 语义 / 跨库召回由模型直接调 `mcp__engivault__*`。 |
| `dsh-read-guard` | 0.3.0 | 工具层凭据守卫：用宿主原生 ctx.tools.guard 拒绝 read/read_image/write/edit/apply_patch 访问本机凭据路径（~/.ssh、~/.gnupg、~/.aws、~/.kube、私钥与家目录根下的 .env、~/.dsh 下的凭据类文件；~/.dsh 目录本身已豁免），并扫描 bash/pwsh 命令行里对这些路径的读取动作。政策层守卫，不是沙箱。 |
| `dsh-remote-files` | 0.1.1 | DSH 远端文件传输插件：在已配对（harness 浏览器 cookie 鉴权）的远端浏览器里浏览、下载、上传本机家目录文件。Host 侧全部走 ctx.connection 的 exact Fetch 路由（自动过宿主 Host/Origin + 凭据校验），按配置的根目录与拒绝名单做 realpath 围栏；Client 侧在左栏「更多」提供入口与移动优先的全屏文件面板。 |
| `dsh-rich-content-render` | 0.6.7 | 把 DSH web 里的富内容围栏就地渲染：```mermaid 出图、```svg 出图、```html 在 iframe 沙箱里预览（对话 / 文档预览 / 报告预览通用）。纯客户端插件：只在官方代码块旁追加自管节点，不修改宿主渲染；mermaid 与 DOMPurify 打包成宿主原生惰性 chunk，HTML 预览复用 DSH 的 iframe sandbox 语义（静态 sandbox=""、含脚本时 allow-scripts，绝不直接注入主页面），运行期零外网请求。 |
| `dsh-scheduled-send` | 0.10.27 | DSH 定时任务：复用官方 Schedule 服务，提供 WorkBuddy 式提示词定时表单、任务会话、截止时间与执行状态；通知联动 dsh-notify-alert。 |
| `dsh-skills-evolve` | 0.2.10 | Skills 自我进化：复用宿主 ctx.schedule 每天定时扫描 skills 仓库（确定性检查 + 可选消融），把结果写成提案台账并投递摘要；只读执行、不自动改仓、不自行调用 LLM。 |
| `dsh-subagent-resume` | 0.2.2 | host-only 插件：子代理瞬态失败后按失败原因在原 childSessionId 上续跑，并按能力排序自动换模型。只做可机判的机械部分（分类/台账/去重/原因码/换模型/投递），价值判断仍归人/父 agent。 |
| `dsh-ui-shell` | 0.7.8 | DSH 壳层 UI 集中管理插件：接管「改官方 UI」的那部分——隐藏侧栏品牌区、把官方「收起侧栏」按钮落到「新会话」行右端、折叠轨道保留展开标识。不注册任何业务内容，避免插件间依赖。 |

## 开发约定

- 每个插件目录独立维护 `package.json`、`README.md`、`CHANGELOG.md`、`cordis.patch.yml`。
- 修改插件后进入插件目录运行该目录的 `pnpm check`（或 `npm run check`），通过后再 `npm pack`。
- 工作区根 `../deepseek-harness/` 是上游源码，只读，不修改上游代码、配置或锁文件。
- 不提交凭据、私钥、本机路径和运行数据。
