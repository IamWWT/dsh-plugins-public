#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
echo ">>> venv 位置: $SCRIPT_DIR/.venv（可用 ASR_VENV 覆盖）"
echo ">>> 模型位置: ${ASR_MODEL_DIR:-$HOME/repo/aigc/models/whisper-large-v3}（可用 ASR_MODEL_DIR 覆盖）"

VENV="${ASR_VENV:-$SCRIPT_DIR/.venv}"
MODEL_DIR="${ASR_MODEL_DIR:-$HOME/repo/aigc/models/whisper-large-v3}"
HF_MIRROR="${HF_MIRROR:-hf-mirror.com}"

echo "==> [1/3] python venv (faster-whisper)"
if [ ! -x "$VENV/bin/python" ]; then
  python3 -m venv "$VENV"
  "$VENV/bin/pip" install --upgrade pip >/dev/null
  "$VENV/bin/pip" install faster-whisper
fi
"$VENV/bin/python" -c "import faster_whisper;print('faster-whisper',faster_whisper.__version__)"

echo "==> [2/3] ffmpeg 检查"
command -v ffmpeg >/dev/null || { echo "缺 ffmpeg：sudo apt install ffmpeg（或 brew install ffmpeg）"; exit 1; }
ffmpeg -version | head -1

echo "==> [3/3] 模型文件 ($MODEL_DIR)"
mkdir -p "$MODEL_DIR"
need=0
[ -f "$MODEL_DIR/model.bin" ] || need=1
[ -f "$MODEL_DIR/tokenizer.json" ] || need=1
[ -f "$MODEL_DIR/preprocessor_config.json" ] || need=1
if [ "$need" = 1 ]; then
  curl -fSL --retry 3 "https://$HF_MIRROR/SYSTRAN/faster-whisper-large-v3/resolve/main/model.bin" -o "$MODEL_DIR/model.bin"
fi
for f in tokenizer.json preprocessor_config.json config.json vocabulary.json; do
  [ -f "$MODEL_DIR/$f" ] || curl -fSL "https://$HF_MIRROR/SYSTRAN/faster-whisper-large-v3/resolve/main/$f" -o "$MODEL_DIR/$f"
done
ls -la "$MODEL_DIR"

echo
echo "完成。配置（install-to-dsh.sh 会自动写入 profile 层 cordis.patch.yml）："
echo "  pythonBin: $VENV/bin/python"
echo "  modelDir:  $MODEL_DIR"
