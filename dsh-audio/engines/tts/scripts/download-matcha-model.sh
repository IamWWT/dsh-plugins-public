#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV="${TTS_VENV:-$SCRIPT_DIR/../.venv}"
PY="${TTS_VENV_PY:-$VENV/bin/python}"
if [ ! -x "$PY" ]; then echo "❌ 缺插件 venv：先运行 scripts/setup-tts-env.sh" >&2; exit 1; fi
exec "$PY" "$SCRIPT_DIR/download-modelscope-model.py" --profile matcha "$@"
