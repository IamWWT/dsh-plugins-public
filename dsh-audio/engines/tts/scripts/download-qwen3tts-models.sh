#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VENV_Q3="${TTS_QWEN3TTS_VENV:-$SCRIPT_DIR/.venv-qwen3tts}"
MODELS_ROOT="${TTS_MODELS_DIR:-$HOME/repo/aigc/models/tts}"
CACHE="${TTS_Q3_CACHE:-$SCRIPT_DIR/.mscache-qwen3tts}"

echo ">>> 模型根: $MODELS_ROOT"

if [ ! -w "$MODELS_ROOT" ]; then
  echo "错误：$MODELS_ROOT 不可写。宿主机执行 sudo mount -o remount,rw / 后重跑，或用 TTS_MODELS_DIR 指到可写目录。" >&2
  exit 1
fi

echo "==> [1/2] qwen3tts（官方包）：Qwen3-TTS-12Hz-0.6B-CustomVoice（ModelScope）"
TARGET="$MODELS_ROOT/qwen3tts/0.6b-customvoice"
if [ -f "$TARGET/model.safetensors" ]; then
  echo "已存在，跳过: $TARGET"
else
  mkdir -p "$TARGET"
  export MODELSCOPE_CACHE="$CACHE"
  "$VENV_Q3/bin/python" - "$TARGET" <<'PY'
import sys
from modelscope import snapshot_download
target = sys.argv[1]
snapshot_download('Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice', local_dir=target)
print("OK ->", target)
PY
fi

echo "==> [2/2] qwen3tts_cpp（llama.cpp）：ggml-org 1.7B-Base GGUF（hf-mirror）"
TARGET2="$MODELS_ROOT/qwen3tts_cpp/1.7b-base"
mkdir -p "$TARGET2"
BASE="https://hf-mirror.com/ggml-org/Qwen3-TTS-12Hz-1.7B-Base-GGUF/resolve/main"
for f in Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf mmproj-Qwen3-TTS-12Hz-1.7B-Base-Q8_0.gguf; do
  if [ -f "$TARGET2/$f" ]; then
    echo "已存在，跳过: $f"
  else
    echo "下载 $f ..."
    curl -L --retry 3 --connect-timeout 20 -o "$TARGET2/$f" "$BASE/$f"
  fi
done
ls -la "$TARGET2"

echo
echo "完成。qwen3tts_cpp 还需 llama-tts：bash scripts/build-llama-tts.sh"
echo "（页面/Agent 引擎名：qwen3tts=官方包；qwen3tts_cpp=llama.cpp）"
