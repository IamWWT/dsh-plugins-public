#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV="${TTS_QWEN3TTS_VENV:-$SCRIPT_DIR/.venv-qwen3tts}"
MODELS_ROOT="${TTS_MODELS_DIR:-$HOME/repo/aigc/models/tts}"
PIP_IDX="${PIP_INDEX_URL:-https://pypi.tuna.tsinghua.edu.cn/simple/}"
TORCH_IDX="https://download.pytorch.org/whl/cpu"

echo ">>> venv: $VENV"
echo ">>> 模型根目录: $MODELS_ROOT（可用 TTS_MODELS_DIR 覆盖）"
echo ">>> torch CPU 源: $TORCH_IDX"

echo "==> [1/3] python venv (torch CPU + qwen-tts)"
if [ ! -x "$VENV/bin/python" ]; then
  python3 -m venv "$VENV"
fi
export PIP_INDEX_URL="$PIP_IDX"
export PIP_EXTRA_INDEX_URL=""
export PIP_CACHE_DIR="$VENV/.pip-cache"
"$VENV/bin/pip" install --upgrade pip >/dev/null
echo "    -- torch / torchaudio（CPU-only wheel）"
"$VENV/bin/pip" install torch torchaudio --index-url "$TORCH_IDX"
echo "    -- qwen-tts（官方包，含 transformers/onnxruntime 等依赖）"
"$VENV/bin/pip" install "qwen-tts>=0.1"
"$VENV/bin/python" - <<'PY'
import torch, qwen_tts
print("torch", torch.__version__, "| cuda-build:", torch.version.cuda, "| qwen-tts", getattr(qwen_tts, "__version__", "?"))
if torch.version.cuda:
    print("警告：当前 torch 是 CUDA 构建（非 CPU-only）；纯 CPU 环境可重跑本脚本覆盖")
PY

echo "==> [2/3] ffmpeg 检查"
if ! command -v ffmpeg >/dev/null; then
  echo "缺 ffmpeg：sudo apt install ffmpeg（或 brew install ffmpeg）" >&2
  exit 1
fi
ffmpeg -version | head -1

echo "==> [3/3] 模型（ModelScope，官方 Qwen3-TTS-12Hz-0.6B-CustomVoice）"
"$VENV/bin/python" - <<PY || true
import os, sys
root = os.path.expanduser("$MODELS_ROOT")
if not os.path.isdir(root) or not os.access(root, os.W_OK):
    print("提示：模型根目录 %s 不存在或不可写。" % root)
    print("  1) 宿主机执行: sudo mount -o remount,rw /  （本容器根文件系统可能处于 ro）")
    print("  2) mkdir -p %s && 重跑。" % root)
    sys.exit(0)
PY
echo "模型下载（到 $MODELS_ROOT/qwen3tts/0.6b-customvoice）："
echo "  bash scripts/download-qwen3tts-models.sh"
echo
echo "完成。qwen3tts 引擎还可用 llama.cpp 路线（qwen3tts_cpp），见 scripts/download-qwen3tts-models.sh 说明。"
