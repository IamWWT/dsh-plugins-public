#!/usr/bin/env python3
import argparse
import os
import shutil
import sys

MODEL_ID_ZIPVOICE = "gomodels/sherpa"
ZIPVOICE_SRC = "sherpa-onnx-zipvoice-distill-zh-en-emilia"
ZIPVOICE_DST = os.path.join("zipvoice", "distill-zh-en-emilia")
ZIPVOICE_VERIFY = [
    "text_encoder_int8.onnx", "fm_decoder_int8.onnx",
    "vocos_24khz.onnx", "tokens.txt", "pinyin.raw",
]
ZIPVOICE_DIRS = ["espeak-ng-data"]

MODEL_ID_MELO = "AdamLee/vits-melo-tts-zh_en_copy"
MELO_DST = os.path.join("melo", "zh_en")
MELO_VERIFY = ["model.int8.onnx", "lexicon.txt", "tokens.txt", "dict"]

def download(model_id, local_dir, patterns):
    from modelscope.hub.snapshot_download import snapshot_download
    return snapshot_download(
        model_id,
        revision="master",
        cache_dir=local_dir,
        allow_file_pattern=patterns,
    )

def find_src(staging, sub):
    if sub:
        cand = os.path.join(staging, sub)
        if os.path.isdir(cand):
            return cand
        for root, dirs, _files in os.walk(staging):
            if sub in dirs:
                return os.path.join(root, sub)
            if os.path.basename(root) == sub:
                return root
        raise RuntimeError(f"未找到下载目录: {sub}（staging={staging}）")
    return staging

def relayout(staging, sub, dst_root, verify, dirs):
    src = find_src(staging, sub)
    if not os.path.isdir(src):
        raise RuntimeError(f"未找到下载目录: {src}")
    os.makedirs(os.path.dirname(dst_root), exist_ok=True)

    existing = [os.path.join(dst_root, x) for x in os.listdir(src)
                if not x.startswith(".")]
    if os.path.isdir(dst_root) and existing:
        print(f"ℹ️ 目标已存在且非空，跳过移动: {dst_root}")
        final = dst_root
    else:
        os.makedirs(dst_root, exist_ok=True)
        for item in os.listdir(src):
            if item.startswith("."):
                continue
            shutil.move(os.path.join(src, item), os.path.join(dst_root, item))
        final = dst_root

    missing = [v for v in verify
               if not os.path.exists(os.path.join(final, v))]
    for d in dirs:
        if not os.path.isdir(os.path.join(final, d)):
            missing.append(d + "/")
    if missing:
        raise RuntimeError(f"校验缺文件: {missing}")
    print(f"✅ 就绪 → {final}")
    return final

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--root",
                   default=os.environ.get("TTS_MODELS_DIR",
                                          os.path.expanduser("~/repo/aigc/models/tts")))
    p.add_argument("--only", choices=["zipvoice", "melo", "all"], default="all")
    args = p.parse_args()

    root = os.path.abspath(args.root)
    os.makedirs(root, exist_ok=True)
    if not os.access(root, os.W_OK):
        print(f"❌ 目标根目录不可写: {root}\n"
              "   提示：若该目录处于只读挂载（常见于容器内的家目录绑定挂载），\n"
              "   请在宿主机重新挂载为可写，或用 --root / TTS_MODELS_DIR 指定可写目录。",
              file=sys.stderr)
        sys.exit(1)

    try:
        if args.only in ("zipvoice", "all"):
            st = os.path.join(root, ".staging-zipvoice")
            os.makedirs(st, exist_ok=True)
            print(f"🚀 下载 ZipVoice（零样本克隆，中英）→ {root}")
            download(MODEL_ID_ZIPVOICE, st, [f"{ZIPVOICE_SRC}/*"])
            relayout(st, ZIPVOICE_SRC, os.path.join(root, ZIPVOICE_DST),
                     ZIPVOICE_VERIFY, ZIPVOICE_DIRS)

        if args.only in ("melo", "all"):
            st = os.path.join(root, ".staging-melo")
            os.makedirs(st, exist_ok=True)
            print(f"🚀 下载 vits-melo-tts-zh_en（MeloTTS 中英）→ {root}")
            download(MODEL_ID_MELO, st, ["*"])
            relayout(st, "", os.path.join(root, MELO_DST),
                     MELO_VERIFY, [])
        print("\n完成。页面设置 modelDir 后自动扫描到新增引擎：")
        print("  zipvoice（克隆：voice 传参考音频，需配参考文本）")
        print("  melo（中英 1 说话人）")
    except Exception as e:
        print(f"❌ 下载失败: {type(e).__name__}: {e}", file=sys.stderr)
        sys.exit(1)

if __name__ == "__main__":
    main()
