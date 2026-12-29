# CHANGELOG

## 1.0.3（2026-12-25 · 注释清零，设计理由归档）

按 S1-10 R-16 清除源码、脚本、配置内的全部注释与文档字符串（门禁 `no_comments.py` 由 368 处归 0），无行为变更。
原注释承载的决策与踩坑一并记入本条目；回滚：退回 1.0.2 tgz 重装。

### 路径解析（`engines/{tts,asr}/scripts/paths.mjs`、`paths.sh`）

- 脚本要找到 esbuild / typescript / `@deepseek-ai/*`，但插件仓库不放 `node_modules`，早期把作者本机绝对路径
  写死，换机器必然失败。现按固定优先级探测、不含任何机器专属路径：环境变量显式覆盖
  （`DSH_PROFILE_NODE_MODULES` / `DSH_HARNESS_ROOT` / `DSH_LEGACY_NODE_MODULES` / 插件专属 `envKeys`）→
  从插件目录向上逐级查找同级 `deepseek-harness` → DSH home 下的 profile `node_modules`。
- home 目录名唯一定义在 `DSH_HOME_DIRS`，现行只有 `.dsh`，个别机器用 `DSH_HOME_DIRS` 覆盖。
- **profile 层 hoisted 农场 `<home>/profiles/node_modules` 必须排在 `<profile>/node_modules` 之前**：
  否则会先命中「有 `@deepseek-ai` 目录但不含目标包」的位置而解析失败（实测：minesweeper 构建门禁因
  `@deepseek-ai/schemastery` 解析不到报「无法加载」）。
- `@types` 收集时按已有来源去重，同一 `@types` 包加载两份会报 Duplicate identifier。
- `paths.sh` 用 `vendor/schemastery` 是否存在判定 harness 检出；`paths.mjs` 对 esbuild 额外下探 harness 的
  pnpm store 逐版本尝试。

### Host 与 sidecar

- `pythonBin` 缺省 = `<引擎根>/.venv/bin/python`（setup 脚本建在插件目录）；`modelDir` 属机器配置无默认，
  由 profile 层 `cordis.patch.yml` 提供，页面运行时设置优先级最高。
- qwen3tts（官方包）用独立 venv `.venv-qwen3tts`（torch CPU），与 sherpa-onnx venv 隔离；其状态探测导入慢，
  结果缓存 60s。
- llama-tts 候选顺序：`DSH_TTS_LLAMA_BIN` 环境变量 → 通用安装位置 → PATH（交给 sidecar `shutil.which`），
  不写死机器专属目录。
- **工具结果必须过 lossless JSON 校验**：值为 `undefined` 的键会让该工具 100% 失效
  （`returned invalid output: value is not lossless JSON`），故未就绪时不产出 `tips` 键，而不是 `tips: undefined`。
- 环境探测一律用 Node 原生判断，不经 `sh`：Windows 无 `sh`，`sh -c test -f` / `command -v` 会恒假，
  装了 ffmpeg 也报未就绪。
- ASR 上传体积 8 GiB 硬上限（3h 无损 wav 约 1–2 GB）；sidecar stderr 只回传尾部最近 8 KB 便于定位。
- 时间戳按需产出：默认不带，避免老调用方结果体膨胀；`timestamps` 为真时同时给可读稿与分段。落盘
  （`srtPath` / `segmentsPath`）是可选的副作用，路径由调用方显式给出，不默认写任何目录。
  faster-whisper 不接受 `"auto"`，`None` 表示自动检测。
- 任务取消时保留 `canceled` 状态，不被进程退出回调覆盖；取消立刻让出并发位，旧 sidecar 由 `runJob` 的
  `finally` 兜底清理。

### Client

- 面板由 `index.mjs` 统一注册（单入口 + 标签页），`tts-ui` / `asr-ui` 只暴露内容；详情页配置区 key = 包名
  `dsh-audio`，复用 TTS 侧，ASR 无可运行时改写的键。
- 一次性挂载 tabbed DOM 面板，切换标签不重建，保留各自运行态；每次挂载都重建面板，卸载 / StrictMode 重入
  由 `dispose` 清空，不留全局监听。无 React 时静默降级。
- 配置卡只列 Host 实际消费且运行时可写的键：运行时可写白名单是 `SET_KEY_TYPES`（`updateSettings` 丢弃
  白名单外的键）；`voice` / `outputDir` 在白名单里会被持久化但代码无读取点（纸面键），故不暴露。
  只提交改动字段，避免制造多余的 runtime 覆盖；数字键必须发数字（Host 对 int 键做 `Number.isInteger`
  校验）。PUT 只回 `effective`（不含 `runtime`），本地补齐后重绘，使「已覆盖 profile 配置」徽标立刻正确。
  模块导入期无副作用，以便 Node 侧冒烟测试校验字段表。
- 样式只用 DSH 主题 token，不写死色值。

### 其他

- 环境准备脚本幂等，可重复执行；`/tmp` 类路径重启即清，venv 与模型勿放 `/tmp`。

## 1.0.2（2026-12-22 · 菜单名体现功能）

- 侧栏「更多」与面板标题由「语音」改为「语音互转」，体现 TTS/ASR 双向能力。
- 无 Host/API/工具变更。回滚：退回 1.0.1 tgz 重装。

## 1.0.1（2026-12-21 · UI 合并为单入口）

- 侧栏「更多」不再出现「文字转语音」「语音转文字」两个入口：`index.mjs` 统一注册**一个**面板
  （key/id = `dsh-audio`，菜单名「语音」），面板内用标签页切换 TTS / ASR，切换不重建各自运行态。
- `tts-ui` / `asr-ui` 不再各自注册 `main` 与 `sidebar.panellist.actions` 槽位，改为向 `index.mjs`
  暴露 `buildPanel`；详情页配置区仍由 tts 侧单次注册（key = `dsh-audio`）。
- 无 Host/API/工具变更。回滚：退回 1.0.0 tgz 重装。

## 1.0.0

- 合并原 `dsh-audio-tts` 与 `dsh-audio-transcriber` 为单一包 `dsh-audio`（profile 条目 id 仍为 `audio`）。
- 一个包同时提供 TTS（`engines/tts`）与 ASR（`engines/asr`），两个引擎各自独立根：`.venv`、sidecar、setup 脚本按引擎根推导。
- Host 入口 `index.js` 分别调用两引擎的 `apply`，配置分 `tts` / `asr` 两段下发，互不串键。
- 客户端产物 `dist/client.js` 单次 `__ModuleLoader__.load({ id: "dsh-audio" })`，同时注册两个面板与一个详情页配置区（`plugins.bundle.config`，key = `dsh-audio`）。
- 工具：`atts_status` / `atts_voices` / `atts_synthesize` 与 `atc_status` / `atc_transcribe`。
- 移除各引擎内冗余的 client 目录与 per-engine 构建/安装脚本，构建与安装统一到包级 `scripts/`。
