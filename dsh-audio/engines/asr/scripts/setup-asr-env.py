#!/usr/bin/env python3
import argparse
import os
import subprocess
import sys

MODELSCOPE_ID = "AI-ModelScope/faster-whisper-large-v3"
REQUIRED_FILES = ["model.bin", "tokenizer.json", "preprocessor_config.json", "config.json", "vocabulary.json"]

def plugin_root() -> str:
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def default_models_root() -> str:
    env = os.environ.get("ASR_MODELS_DIR") or ""
    if env:
        return env
    base = os.environ.get("DSH_MODELS_DIR") or ""
    if base:
        return os.path.join(base, "tts")
    cur = plugin_root()
    for _ in range(6):
        parent = os.path.dirname(cur)
        if os.path.basename(cur) == "dsh-plugins":
            return os.path.join(parent, "models", "tts")
        if parent == cur:
            break
        cur = parent
    return os.path.join(os.path.expanduser("~"), "models", "tts")

def venv_python(venv: str) -> str:
    if os.name == "nt":
        return os.path.join(venv, "Scripts", "python.exe")
    return os.path.join(venv, "bin", "python")

def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--venv", default=os.environ.get("ASR_VENV") or os.path.join(plugin_root(), ".venv"))
    p.add_argument("--model-dir", default=os.path.join(default_models_root(), "whisper-large-v3"))
    p.add_argument("--modelscope-id", default=MODELSCOPE_ID)
    p.add_argument("--skip-venv", action="store_true")
    a = p.parse_args()

    py = venv_python(a.venv)
    print(f">>> venv: {a.venv}")
    print(f">>> python: {py}")
    print(f">>> 模型: {a.model_dir}")

    if not a.skip_venv:
        print("==> [1/3] python venv (faster-whisper)")
        if not os.path.exists(py):
            subprocess.check_call([sys.executable, "-m", "venv", a.venv])
        subprocess.check_call([py, "-m", "pip", "install", "-q", "--upgrade", "pip"])
        subprocess.check_call([py, "-m", "pip", "install", "-q", "faster-whisper", "modelscope"])
        subprocess.check_call([py, "-c", "import faster_whisper;print('faster-whisper',faster_whisper.__version__)"])

    print("==> [2/3] ffmpeg 检查")
    from shutil import which
    if not which("ffmpeg"):
        print("  ! 缺 ffmpeg：Windows 可 winget install Gyan.FFmpeg；Ubuntu 用 sudo apt install ffmpeg", file=sys.stderr)
    else:
        print("  ffmpeg OK")

    print(f"==> [3/3] 模型文件（ModelScope: {a.modelscope_id}）")
    os.makedirs(a.model_dir, exist_ok=True)
    missing = [f for f in REQUIRED_FILES if not os.path.exists(os.path.join(a.model_dir, f))]
    if not missing:
        print("  已齐备，跳过下载")
    else:
        print(f"  缺 {len(missing)} 个文件，开始下载……")
        code = (
            "from modelscope import snapshot_download;"
            f"p=snapshot_download({a.modelscope_id!r}, local_dir={a.model_dir!r});"
            "print('downloaded ->', p)"
        )
        rc = subprocess.call([py, "-c", code])
        if rc != 0:
            print("  ! ModelScope 下载失败。请确认已 unset http_proxy/https_proxy/all_proxy 后重试。", file=sys.stderr)
            return rc

    for f in REQUIRED_FILES:
        path = os.path.join(a.model_dir, f)
        size = os.path.getsize(path) if os.path.exists(path) else -1
        print(f"  {f:<32} {size}")

    print()
    print("完成。写入 profile 层的配置：")
    print(f"  pythonBin: {py}")
    print(f"  modelDir:  {a.model_dir}")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
