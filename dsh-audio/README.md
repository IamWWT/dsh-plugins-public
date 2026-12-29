# dsh-audio · 本地文字转语音 + 语音转文字

DSH 插件：一个包同时提供**本地 CPU 文字转语音（TTS）**与**语音转文字（ASR）**，纯 CPU 推理、不占显卡。
右侧栏单一「语音互转」面板（内含「文字转语音」「语音转文字」两个标签页）、Agent 原生工具、HTTP API 三类通道共用同一份服务。

合并自原 `dsh-audio-tts` 与 `dsh-audio-transcriber` 两个包，合并后 id 仍为 `audio`（profile 条目 id），
包名 `dsh-audio`。两个引擎各自独立：TTS 在 `engines/tts`、ASR 在 `engines/asr`，各自 `.venv` 与 sidecar
都按引擎根推导（`pythonBin` 缺省 = `<引擎根>/.venv/bin/python`）。

## 当前能力

### 文字转语音（TTS，`engines/tts`）

| 引擎 id | 说明 | 需要的模型 |
|---|---|---|
| `matcha`（默认） | Matcha-zh_en，sherpa-onnx，中英混排，CPU 极速 | 有 |
| `kokoro` | Kokoro 多语言 int8，sherpa-onnx，多音色 | 有 |
| `qwen3tts` | Qwen3-TTS 官方包（torch CPU 独立 venv） | 有 |
| `qwen3tts_cpp` | Qwen3-TTS via llama.cpp（无 torch），可声音克隆 | 有 |
| `zipvoice` | ZipVoice 中英零样本声音克隆 | 有 |
| `melo` | MeloTTS 中英轻量 | 有 |
| `edge` | edge-tts 在线引擎，无需模型，需联网 | 无 |

- 右侧栏「语音互转」面板 · 文字转语音标签页：环境检测 / 模型目录设置与扫描 / 音色试听 / 语速·音量·格式 /
  长文本分段进度与取消 / 结果播放·下载·复制 / 历史记录。
- 插件详情页原生配置区（`plugins.bundle.config`，key = `dsh-audio`）。
- Agent 工具：`atts_status`、`atts_voices`、`atts_synthesize`。
- HTTP：`/api/audio-tts/{health,status,settings,scan,voices,synthesize,preview,jobs,audio,history}`。

### 语音转文字（ASR，`engines/asr`）

- faster-whisper large-v3 int8 + Silero VAD，纯 CPU；中文优先，`language=zh` 或自动检测。
- 长音频直喂：3 小时级一次传入，内部 VAD 分段 + 流式输出。
- 时间戳（可选）：`timestamps=true` 返回 `timedText`（`[mm:ss] 文本`）与 `segments`；给 `srtPath` / `segmentsPath` 可另存 SRT 与分段 JSONL。
- 右侧栏「语音互转」面板 · 语音转文字标签页：选择文件（自动上传到服务端暂存目录）或填服务端绝对路径后转写。
- Agent 工具：`atc_status`、`atc_transcribe`。
- HTTP：`/api/audio-transcriber/{health,status,upload,transcribe}`。

## 配置

`cordis.patch.yml` 下发单条目 `id: audio`，配置分 `tts` / `asr` 两段，互不串键：

```yaml
- insert:
  - id: audio
    name: dsh-audio
    inject: [webServer]
    config:
      tts: { engine: matcha, cpuThreads: 8, speed: 1.0, volume: 1.0, format: wav, edgeEnabled: true, ... }
      asr: { modelKind: large-v3, cpuThreads: 16, computeType: int8, language: auto, ... }
```

`modelDir` 属机器配置，无默认，由 profile 层按 id 覆盖（`tts.modelDir` / `asr.modelDir`）。

## 环境支持矩阵

| 环境 | TTS | ASR |
|---|---|---|
| Ubuntu 源码版（主力） | 全引擎（sherpa-onnx / llama.cpp / edge） | 可跑（需 large-v3 模型） |
| Windows 桌面版（轻本） | 部分（matcha/kokoro/edge） | 受限（large-v3 需 GPU 或足够 CPU） |

python/venv/ffmpeg/模型均为**可选依赖**：缺失时面板与 `status` 如实报告缺项并给可复跑补齐命令，不静默禁用。

## 安装（tgz，只走 CLI）

```bash
cd dsh-plugins-public/dsh-audio && npm run check && npm pack
cd ../deepseek-harness && DSH_HOME=~/.dsh pnpm dsh plugin --profile web add <abs>/dsh-audio-<版本>.tgz
# 装完重启本体：systemctl --user restart dsh-web
```

引擎环境（venv/模型）由各引擎 `engines/<引擎>/scripts/setup-*-env.*` 准备，模型目录在配置区或 profile 指定。
