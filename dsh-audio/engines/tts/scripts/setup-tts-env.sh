#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV="${TTS_VENV:-$SCRIPT_DIR/.venv}"
MODELS_ROOT="${TTS_MODELS_DIR:-$HOME/repo/aigc/models/tts}"
PIP_IDX="${PIP_INDEX_URL:-https://pypi.tuna.tsinghua.edu.cn/simple/}"

echo ">>> venv: $VENV"
echo ">>> 模型根目录: $MODELS_ROOT（可用 TTS_MODELS_DIR 覆盖）"
echo ">>> pip 源: $PIP_IDX"

echo "==> [1/3] python venv (sherpa-onnx + edge-tts)"
if [ ! -x "$VENV/bin/python" ]; then
  python3 -m venv "$VENV"
fi
export PIP_INDEX_URL="$PIP_IDX"
export PIP_EXTRA_INDEX_URL=""
export PIP_CACHE_DIR="$VENV/.pip-cache"
"$VENV/bin/pip" install --upgrade pip >/dev/null
"$VENV/bin/pip" install "sherpa-onnx>=1.12,<1.14"
"$VENV/bin/pip" install "numpy>=1.24"
"$VENV/bin/pip" install "soundfile>=0.12"
"$VENV/bin/pip" install "edge-tts>=7.0"
"$VENV/bin/pip" install "modelscope>=1.9"
"$VENV/bin/python" - <<'PY'
import sherpa_onnx, edge_tts
print("sherpa-onnx", sherpa_onnx.__version__, "| edge-tts", edge_tts.__version__)
PY

echo "==> [2/3] ffmpeg 检查"
if ! command -v ffmpeg >/dev/null; then
  echo "缺 ffmpeg：sudo apt install ffmpeg（或 brew install ffmpeg）" >&2
  exit 1
fi
ffmpeg -version | head -1

echo "==> [3/3] 模型（ModelScope）"
if [ ! -d "$MODELS_ROOT" ] || [ ! -w "$MODELS_ROOT" ]; then
  echo "提示：模型根目录 $MODELS_ROOT 不存在或不可写。"
  echo "  1) 宿主机执行: sudo mount -o remount,rw /  （本容器根文件系统可能处于 ro）"
  echo "  2) mkdir -p $MODELS_ROOT && 重跑本脚本；"
  echo "  或用 TTS_MODELS_DIR 指定其它可写目录。"
  exit 0
fi
echo "模型根目录已就绪。下载方式（二选一）："
echo "  A) 执行: bash scripts/download-kokoro-model.sh && bash scripts/download-matcha-model.sh"
echo "  B) 或按既有习惯，编辑 ~/repo/aigc/models/download_model2.py 的 TARGET_MODEL_ID 后运行"
echo
echo "完成。接下来运行 scripts/install-to-dsh.sh 安装插件（或先下载模型再装）。"
