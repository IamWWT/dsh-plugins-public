#!/usr/bin/env bash
set -euo pipefail

FRAMEWORKS_DIR="${LLAMA_CPP_DIR:-$HOME/llama.cpp-build}"
SRC="$FRAMEWORKS_DIR/llama.cpp"
BIN="$SRC/build/bin/llama-tts"

echo ">>> llama.cpp 源码: $SRC"
echo ">>> 目标二进制: $BIN"

if [ -x "$BIN" ]; then
  echo "llama-tts 已存在，跳过构建（如需重建：rm -rf $SRC/build）"
  "$BIN" --help 2>&1 | head -2
  exit 0
fi

if [ ! -d "$SRC" ]; then
  echo "克隆 mainline llama.cpp ..."
  git clone --depth 1 https://github.com/ggml-org/llama.cpp "$SRC"
fi

cd "$SRC"
echo "==> cmake 配置（仅 tools）"
cmake -B build -DCMAKE_BUILD_TYPE=Release \
  -DLLAMA_BUILD_SERVER=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_TESTS=OFF \
  -DLLAMA_BUILD_TOOLS=ON -DGGML_NATIVE=ON -DGGML_CPU_ALL_VARIANTS=OFF
echo "==> 构建 llama-tts"
cmake --build build --target llama-tts -j"$(nproc)"

if [ -x "$BIN" ]; then
  echo "✅ llama-tts 构建成功: $BIN"
else
  echo "❌ 构建失败（见上方日志）" >&2
  exit 1
fi

echo "后续：下载 1.7B GGUF 模型 → bash scripts/download-qwen3tts-models.sh（第 2 步）"
