#!/usr/bin/env python3
import argparse
import os
import shutil
import sys

MODEL_ID = "gomodels/sherpa"
REVISION = "master"

def default_models_root() -> str:
    env = os.environ.get("TTS_MODELS_DIR") or ""
    if env:
        return env
    base = os.environ.get("DSH_MODELS_DIR") or ""
    if base:
        return os.path.join(base, "tts")
    here = os.path.dirname(os.path.abspath(__file__))
    cur = here
    for _ in range(6):
        parent = os.path.dirname(cur)
        if os.path.basename(cur) == "dsh-plugins":
            return os.path.join(parent, "models", "tts")
        if parent == cur:
            break
        cur = parent
    return os.path.join(os.path.expanduser("~"), "models", "tts")

def default_venv_python() -> str:
    here = os.path.dirname(os.path.abspath(__file__))
    root = os.path.dirname(here)
    for rel in (os.path.join(".venv", "Scripts", "python.exe"), os.path.join(".venv", "bin", "python")):
        cand = os.path.join(root, rel)
        if os.path.exists(cand):
            return cand
    return sys.executable

PROFILES = {
    "kokoro": {
        "src": "kokoro-int8-multi-lang-v1_1",
        "dst": os.path.join("kokoro", "int8-multi-lang-v1_1"),
        "verify": ["model.int8.onnx", "voices.bin", "tokens.txt"],
        "dirs": ["espeak-ng-data"],
    },
    "matcha": {
        "src": "matcha_tts_zh_en_20251010",
        "dst": os.path.join("matcha", "zh_en_20251010"),
        "verify": ["model-steps-6.onnx", "vocos-16khz-univ.onnx", "lexicon.txt", "tokens.txt"],
        "dirs": [],
    },
}

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--profile", default="all", choices=["kokoro", "matcha", "all"])
    p.add_argument("--root", default=default_models_root())
    p.add_argument("--model-id", default=MODEL_ID)
    p.add_argument("--revision", default=REVISION)
    p.add_argument("--venv-python", default=default_venv_python(), help="插件 venv 的 python（自动探测 Scripts/python.exe 或 bin/python）")
    a = p.parse_args()

    try:
        from modelscope.hub.snapshot_download import snapshot_download
    except ImportError as e:
        print(f"❌ 缺 modelscope SDK：请先在插件 venv 安装（pip install modelscope）—— {e}", file=sys.stderr)
        sys.exit(1)

    root = os.path.abspath(a.root)
    os.makedirs(root, exist_ok=True)
    if not os.access(root, os.W_OK):
        print(f"❌ 目标根目录不可写: {root}\n   提示：容器内 ~/repo 可能处于 ro，请在宿主机执行\n   sudo mount -o remount,rw /\n   或用 --root / TTS_MODELS_DIR 指定可写目录。", file=sys.stderr)
        sys.exit(1)

    profiles = ["kokoro", "matcha"] if a.profile == "all" else [a.profile]
    for name in profiles:
        meta = PROFILES[name]
        staging = os.path.join(root, ".download-staging")
        os.makedirs(staging, exist_ok=True)
        print(f"🚀 下载 [{name}] {a.model_id} 的 {meta['src']}/  →  {root}")
        try:
            snap = snapshot_download(
                a.model_id,
                revision=a.revision,
                cache_dir=staging,
                allow_file_pattern=[f"{meta['src']}/*"],
            )
        except Exception as e:
            print(f"❌ [{name}] 下载失败: {e}", file=sys.stderr)
            sys.exit(1)

        src = find_dir(snap, meta["src"])
        if not src:
            print(f"❌ [{name}] 未在下载结果中找到 {meta['src']}（snap={snap}）", file=sys.stderr)
            sys.exit(1)

        dst = os.path.join(root, meta["dst"])
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if os.path.isdir(dst) and os.listdir(dst):
            print(f"ℹ️ [{name}] 目标已存在且非空，跳过移动（如需覆盖请手动删除 {dst}）")
            final = dst
        else:
            tmp = dst + ".tmp"
            if os.path.isdir(tmp):
                shutil.rmtree(tmp, ignore_errors=True)
            shutil.move(src, tmp)
            os.rename(tmp, dst)
            final = dst

        missing = [f for f in meta["verify"] if not any(os.path.exists(os.path.join(final, x)) for x in walk_names(final, f))]
        for d in meta["dirs"]:
            if not os.path.isdir(os.path.join(final, d)):
                missing.append(d + "/")
        if missing:
            print(f"❌ [{name}] 校验缺文件: {missing}", file=sys.stderr)
            sys.exit(1)
        print(f"✅ [{name}] 就绪 → {final}")

def find_dir(snap, name):
    cands = [snap]
    if os.path.isdir(snap):
        parent = os.path.dirname(snap)
        if parent and os.path.isdir(parent):
            cands.append(parent)
    for c in cands:
        d = os.path.join(c, name)
        if os.path.isdir(d):
            return d
    for c in cands:
        if not os.path.isdir(c):
            continue
        for ent in os.listdir(c):
            full = os.path.join(c, ent)
            if os.path.isdir(full) and ent == name:
                return full
    return None

def walk_names(root, target):
    out = []
    for dirpath, _dirs, files in os.walk(root):
        for f in files:
            if target in f or f == target:
                out.append(os.path.join(dirpath, f))
        if len(out) >= 20:
            break
    return out

if __name__ == "__main__":
    main()
