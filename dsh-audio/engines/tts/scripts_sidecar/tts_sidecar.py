#!/usr/bin/env python3
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import time

try:
    import numpy as np
except Exception:
    np = None

def require_numpy():
    if np is None:
        raise RuntimeError("缺 numpy：请运行 pip install numpy（setup-tts-env.sh 会自动安装）")

def has_cjk(s):
    return bool(re.search(r"[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]", s or ""))

def run_ffmpeg(args):
    subprocess.run(["ffmpeg", "-y", "-nostdin", *args],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

def probe_duration(path):
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "csv=p=0", path],
            capture_output=True, text=True, timeout=20)
        v = float(out.stdout.strip())
        return round(v, 2) if v > 0 else 0.0
    except Exception:
        return 0.0

class BaseEngine:
    engine = ""

    def __init__(self, args):
        self.args = args
        self.sample_rate = 0

    def synth_text(self, text, voice):
        raise NotImplementedError

class MatchaEngine(BaseEngine):
    engine = "matcha"

    def __init__(self, args):
        super().__init__(args)
        import sherpa_onnx
        d = args.model_dir
        acoustic = _pick(d, r"model-steps.*\.onnx")
        vocoder = _pick(d, r"vocos.*\.onnx")
        if not acoustic or not vocoder:
            raise RuntimeError("Matcha 模型目录缺少 model-steps*.onnx / vocos*.onnx：" + d)
        lexicon = os.path.join(d, "lexicon.txt") if os.path.isfile(os.path.join(d, "lexicon.txt")) else ""
        tokens = os.path.join(d, "tokens.txt") if os.path.isfile(os.path.join(d, "tokens.txt")) else ""
        data_dir = os.path.join(d, "espeak-ng-data") if os.path.isdir(os.path.join(d, "espeak-ng-data")) else ""
        cfg = sherpa_onnx.OfflineTtsConfig(
            model=sherpa_onnx.OfflineTtsModelConfig(
                matcha=sherpa_onnx.OfflineTtsMatchaModelConfig(
                    acoustic_model=acoustic, vocoder=vocoder,
                    lexicon=lexicon, tokens=tokens, data_dir=data_dir,
                    noise_scale=0.667, length_scale=1.0),
                num_threads=max(1, args.threads),
            ),
            max_num_sentences=1,
        )
        self.tts = sherpa_onnx.OfflineTts(cfg)
        self.sample_rate = self.tts.sample_rate

    def synth_text(self, text, voice):
        require_numpy()
        sid = int(voice) if str(voice).isdigit() else 0
        audio = self.tts.generate(text, sid=sid, speed=self.args.speed)
        return np.asarray(audio.samples, dtype=np.float32)

class KokoroEngine(BaseEngine):
    engine = "kokoro"

    def __init__(self, args):
        super().__init__(args)
        import sherpa_onnx
        d = args.model_dir
        model = os.path.join(d, "model.int8.onnx")
        voices = os.path.join(d, "voices.bin")
        tokens = os.path.join(d, "tokens.txt")
        data_dir = os.path.join(d, "espeak-ng-data")
        for f, why in ((model, "model.int8.onnx"), (voices, "voices.bin"),
                       (tokens, "tokens.txt"), (data_dir, "espeak-ng-data/")):
            if not os.path.exists(f):
                raise RuntimeError(f"Kokoro 模型目录缺少 {why}：" + d)
        lexicons = []
        for cand in ("lexicon-zh.txt", "lexicon-us-en.txt", "lexicon-gb-en.txt"):
            c = os.path.join(d, cand)
            if os.path.isfile(c):
                lexicons.append(c)
        lexicon = ",".join(lexicons)
        dict_dir = os.path.join(d, "dict") if os.path.isdir(os.path.join(d, "dict")) else ""
        cfg = sherpa_onnx.OfflineTtsConfig(
            model=sherpa_onnx.OfflineTtsModelConfig(
                kokoro=sherpa_onnx.OfflineTtsKokoroModelConfig(
                    model=model, voices=voices, tokens=tokens,
                    lexicon=lexicon, data_dir=data_dir, dict_dir=dict_dir,
                    length_scale=1.0, lang=""),
                num_threads=max(1, args.threads),
            ),
            rule_fsts=_fsts(d),
            max_num_sentences=1,
        )
        self.tts = sherpa_onnx.OfflineTts(cfg)
        self.sample_rate = self.tts.sample_rate

    def synth_text(self, text, voice):
        require_numpy()
        sid = int(voice) if str(voice).isdigit() else 0
        n = getattr(self.tts, "num_speakers", 0)
        sid = min(sid, n - 1) if n > 0 else 0
        audio = self.tts.generate(text, sid=sid, speed=self.args.speed)
        return np.asarray(audio.samples, dtype=np.float32)

class Qwen3TTSOffEngine(BaseEngine):
    engine = "qwen3tts"

    def __init__(self, args):
        super().__init__(args)
        import torch
        from qwen_tts import Qwen3TTSModel
        self.sample_rate = 24000
        self.model = Qwen3TTSModel.from_pretrained(
            args.model_dir, device_map="cpu", dtype=torch.float32)
        try:
            self.speakers = self.model.get_supported_speakers()
        except Exception:
            self.speakers = []
        self._first = True

    def synth_text(self, text, voice):
        require_numpy()
        spk = self.speakers or ["Vivian"]
        speaker = voice if (voice and voice in spk) else spk[0]
        wavs, sr = self.model.generate_custom_voice(
            text=text, language="Auto", speaker=speaker)
        samples = wavs[0] if isinstance(wavs, (list, tuple)) else wavs
        if self._first:
            self.sample_rate = int(sr)
            self._first = False
        return np.asarray(samples, dtype=np.float32)

class Qwen3TTSCppEngine(BaseEngine):
    engine = "qwen3tts_cpp"

    def __init__(self, args):
        super().__init__(args)
        d = args.model_dir
        mmproj = _pick(d, r"mmproj[-_a-zA-Z0-9.]*\.gguf")
        talker = ""
        for f in (os.listdir(d) if d and os.path.isdir(d) else []):
            if f.endswith(".gguf") and not f.lower().startswith("mmproj"):
                talker = os.path.join(d, f)
                break
        if not talker or not mmproj:
            raise RuntimeError(
                f"Qwen3-TTS(llama.cpp) 模型目录需要 talker gguf + mmproj gguf：" + d)
        self.talker, self.mmproj = talker, mmproj
        import shutil
        self.bin = args.llama_bin or shutil.which("llama-tts") or ""
        if not self.bin:
            raise RuntimeError("未找到 llama-tts：请设置 llamaBin（frameworks/llama.cpp/build/bin/llama-tts）")
        if not os.path.isfile(self.bin):
            raise RuntimeError(f"llama-tts 不存在: {self.bin}")
        self.sample_rate = 24000

    def synth_text(self, text, voice):
        lang = "zh" if has_cjk(text) else "en"
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as f:
            tmp = f.name
        try:
            cmd = [self.bin, "-m", self.talker, "-mm", self.mmproj,
                   "-p", text, "--tts-lang", lang, "-o", tmp]
            if voice:
                vp = os.path.expanduser(voice)
                if os.path.isfile(vp):
                    cmd += ["--tts-speaker-file", vp]
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
            if r.returncode != 0 or not os.path.isfile(tmp):
                tail = (r.stderr or "").strip().splitlines()
                raise RuntimeError(
                    "llama-tts 失败: " + (tail[-1] if tail else f"exit={r.returncode}"))
            import soundfile as sf
            data, sr = sf.read(tmp, dtype="float32")
            if data.ndim > 1:
                data = data.mean(axis=1)
            return np.asarray(data, dtype=np.float32)
        finally:
            try:
                os.unlink(tmp)
            except OSError:
                pass

class ZipVoiceEngine(BaseEngine):
    engine = "zipvoice"

    def __init__(self, args):
        super().__init__(args)
        import sherpa_onnx
        self._sherpa = sherpa_onnx
        d = args.model_dir
        encoder = _pick(d, r"text_encoder.*\.onnx")
        decoder = _pick(d, r"fm_decoder.*\.onnx")
        vocoder = _pick(d, r"vocos.*\.onnx") or _pick(d, r"vocoder.*\.onnx")
        lexicon = os.path.join(d, "lexicon.txt") if os.path.isfile(os.path.join(d, "lexicon.txt")) else ""
        if not encoder or not decoder or not vocoder:
            raise RuntimeError(
                f"ZipVoice 模型目录缺少 text_encoder*.onnx / fm_decoder*.onnx / vocos*.onnx：" + d)
        if not lexicon:
            raise RuntimeError(
                f"ZipVoice 模型目录缺少 lexicon.txt：" + d +
                "\n提示：从 sherpa-onnx 官方 tts-models release 下载 lexicon.txt 放入模型目录")
        cfg = sherpa_onnx.OfflineTtsConfig(
            model=sherpa_onnx.OfflineTtsModelConfig(
                zipvoice=sherpa_onnx.OfflineTtsZipvoiceModelConfig(
                    tokens=os.path.join(d, "tokens.txt"),
                    encoder=encoder, decoder=decoder,
                    data_dir=os.path.join(d, "espeak-ng-data"),
                    lexicon=lexicon, vocoder=vocoder,
                ),
                num_threads=max(1, args.threads),
            ),
        )
        if not cfg.validate():
            raise RuntimeError("ZipVoice 配置校验失败（请检查模型目录文件）")
        self.tts = sherpa_onnx.OfflineTts(cfg)
        self.sample_rate = self.tts.sample_rate

    def synth_text(self, text, voice):
        require_numpy()
        import soundfile as sf
        sherpa_onnx = self._sherpa
        ref_audio = os.path.expanduser(voice or "")
        if not ref_audio or not os.path.isfile(ref_audio):
            raise RuntimeError(
                f"ZipVoice 需要参考音频路径（voice 参数）：{ref_audio or '(空)'}")
        ref_audio_data, sr = sf.read(ref_audio, dtype="float32")
        if ref_audio_data.ndim > 1:
            ref_audio_data = ref_audio_data[:, 0]
        gen = sherpa_onnx.GenerationConfig()
        gen.reference_audio = ref_audio_data
        gen.reference_sample_rate = sr
        gen.reference_text = self.args.ref_text or ""
        if not gen.reference_text.strip():
            raise RuntimeError("ZipVoice 需要参考文本 refText（与参考音频内容一致，越准越好）")
        gen.num_steps = 4
        gen.extra["min_char_in_sentence"] = "30"
        out = self.tts.generate(text, gen)
        if len(out.samples) == 0:
            raise RuntimeError("ZipVoice 合成无输出（请检查参考文本与音频是否匹配）")
        return np.asarray(out.samples, dtype=np.float32)

class VitsEngine(BaseEngine):
    engine = "melo"

    def __init__(self, args):
        super().__init__(args)
        import sherpa_onnx
        d = args.model_dir
        model = (os.path.join(d, "model.int8.onnx")
                 if os.path.isfile(os.path.join(d, "model.int8.onnx"))
                 else os.path.join(d, "model.onnx"))
        lexicon = os.path.join(d, "lexicon.txt") if os.path.isfile(os.path.join(d, "lexicon.txt")) else ""
        tokens = os.path.join(d, "tokens.txt") if os.path.isfile(os.path.join(d, "tokens.txt")) else ""
        data_dir = os.path.join(d, "espeak-ng-data") if os.path.isdir(os.path.join(d, "espeak-ng-data")) else ""
        dict_dir = os.path.join(d, "dict") if os.path.isdir(os.path.join(d, "dict")) else ""
        for f, why in ((model, "model(.int8).onnx"), (lexicon, "lexicon.txt"), (tokens, "tokens.txt")):
            if not os.path.exists(f):
                raise RuntimeError(f"VITS 模型目录缺少 {why}：" + d)
        cfg = sherpa_onnx.OfflineTtsConfig(
            model=sherpa_onnx.OfflineTtsModelConfig(
                vits=sherpa_onnx.OfflineTtsVitsModelConfig(
                    model=model, lexicon=lexicon, tokens=tokens,
                    data_dir=data_dir, dict_dir=dict_dir,
                    noise_scale=0.667, noise_scale_w=0.8, length_scale=1.0),
                num_threads=max(1, args.threads),
            ),
            max_num_sentences=1,
        )
        self.tts = sherpa_onnx.OfflineTts(cfg)
        self.sample_rate = self.tts.sample_rate
        self.num_speakers = getattr(self.tts, "num_speakers", 1) or 1

    def synth_text(self, text, voice):
        require_numpy()
        sid = int(voice) if str(voice).isdigit() else 0
        sid = min(sid, self.num_speakers - 1) if self.num_speakers > 0 else 0
        audio = self.tts.generate(text, sid=sid, speed=self.args.speed)
        return np.asarray(audio.samples, dtype=np.float32)

class EdgeEngine(BaseEngine):
    engine = "edge"

    def __init__(self, args):
        super().__init__(args)
        self.sample_rate = 24000

    def synth_text(self, text, voice):
        import asyncio
        import edge_tts
        voice = voice or "zh-CN-XiaoxiaoNeural"
        rate = f"{int(round((self.args.speed - 1.0) * 100)):+d}%"
        vol = self.args.volume
        volume = f"{int(round((vol - 1.0) * 100)):+d}%" if abs(vol - 1.0) > 0.01 else "+0%"
        communicate = edge_tts.Communicate(text, voice=voice, rate=rate, volume=volume)

        async def _run():
            chunks = []
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    chunks.append(chunk["data"])
            return b"".join(chunks)

        data = asyncio.run(_run())
        if not data:
            raise RuntimeError(f"edge-tts 未返回音频（voice={voice}），可能网络不可用")
        return data

def _pick(d, pattern):
    try:
        for f in os.listdir(d):
            if re.match(pattern, f):
                return os.path.join(d, f)
    except OSError:
        pass
    return ""

def _fsts(d):
    parts = []
    for name in ("date-zh.fst", "number-zh.fst", "phone-zh.fst"):
        p = os.path.join(d, name)
        if os.path.isfile(p):
            parts.append(p)
    return ",".join(parts)

def make_engine(args):
    if args.engine == "matcha":
        return MatchaEngine(args)
    if args.engine == "kokoro":
        return KokoroEngine(args)
    if args.engine == "qwen3tts":
        return Qwen3TTSOffEngine(args)
    if args.engine == "qwen3tts_cpp":
        return Qwen3TTSCppEngine(args)
    if args.engine == "zipvoice":
        return ZipVoiceEngine(args)
    if args.engine == "melo":
        return VitsEngine(args)
    if args.engine == "edge":
        return EdgeEngine(args)
    raise RuntimeError(f"未知引擎: {args.engine}")

def _emit(obj):
    print(json.dumps(obj, ensure_ascii=False), flush=True)

def _final_base(a):
    if a.out_path:
        return a.out_path
    if a.out_dir and a.out_name:
        return os.path.join(a.out_dir, a.out_name)
    return os.path.join(tempfile.gettempdir(), f"atts-{a.out_name or 'out'}")

def _tmp_dir(a):
    return a.out_dir or tempfile.gettempdir()

def _write_wav(path, parts, sr):
    require_numpy()
    if not parts:
        raise RuntimeError("无音频输出")
    arr = np.concatenate(parts) if len(parts) > 1 else parts[0]
    arr = np.clip(np.asarray(arr, dtype=np.float32), -1.0, 1.0)
    if arr.size == 0:
        raise RuntimeError("无音频输出")
    import soundfile as sf
    sf.write(path, arr, sr, subtype="PCM_16")

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--engine", default="matcha",
                   choices=["matcha", "kokoro", "qwen3tts", "qwen3tts_cpp",
                            "zipvoice", "melo", "edge"])
    p.add_argument("--model-dir", default="")
    p.add_argument("--voice", default="")
    p.add_argument("--ref-text", default="",
                   help="zipvoice：参考音频的准确转写文本（克隆质量依赖它）")
    p.add_argument("--speed", type=float, default=1.0)
    p.add_argument("--volume", type=float, default=1.0)
    p.add_argument("--format", default="wav", choices=["wav", "mp3"])
    p.add_argument("--threads", type=int, default=8)
    p.add_argument("--llama-bin", default="")
    p.add_argument("--out-dir", default="")
    p.add_argument("--out-name", default="")
    p.add_argument("--out-path", default="")
    a = p.parse_args()

    t0 = time.time()
    chunks = []
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            chunks.append(json.loads(line))
        except json.JSONDecodeError:
            pass
    if not chunks:
        _emit({"t": "result", "ok": False, "error": "empty stdin"})
        return

    a.first_text = chunks[0].get("text", "")

    try:
        t_load = time.time()
        engine = make_engine(a)
        load_sec = time.time() - t_load
    except Exception as e:
        _emit({"t": "result", "ok": False,
               "error": f"引擎加载失败（{a.engine}）：{type(e).__name__}: {e}"})
        return

    try:
        final_path = _final_base(a)
        os.makedirs(os.path.dirname(final_path) or ".", exist_ok=True)
        total_chars = 0
        audio_sec = 0.0
        sr_out = engine.sample_rate if a.engine != "edge" else 24000

        if a.engine == "edge":
            temp_parts = []
            for ci, ck in enumerate(chunks):
                text = ck.get("text", "")
                data = engine.synth_text(text, a.voice)
                tmp = os.path.join(_tmp_dir(a), f".{a.out_name or 'e'}.{ci}.mp3")
                with open(tmp, "wb") as f:
                    f.write(data)
                temp_parts.append(tmp)
                total_chars += len(text)
                audio_sec = probe_duration(tmp) or audio_sec
                _emit({"t": "progress", "chunkIndex": ci, "chunkTotal": len(chunks),
                       "chars": total_chars, "audioSec": round(audio_sec, 2)})
            if a.format == "wav":
                base = re.sub(r"\.mp3$", "", final_path, flags=re.I)
                lstfile = base + ".lst"
                with open(lstfile, "w") as f:
                    for tp in temp_parts:
                        f.write(f"file '{os.path.abspath(tp)}'\n")
                run_ffmpeg(["-f", "concat", "-safe", "0", "-i", lstfile,
                            "-acodec", "pcm_s16le", "-y", base + ".wav"])
                os.unlink(lstfile)
                final_path = base + ".wav"
            else:
                base = final_path if re.search(r"\.mp3$", final_path, re.I) else final_path + ".mp3"
                lstfile = base + ".lst"
                with open(lstfile, "w") as f:
                    for tp in temp_parts:
                        f.write(f"file '{os.path.abspath(tp)}'\n")
                run_ffmpeg(["-f", "concat", "-safe", "0", "-i", lstfile,
                            "-c:a", "libmp3lame", "-b:a", "160k", "-y", base])
                os.unlink(lstfile)
                final_path = base
            for tp in temp_parts:
                try:
                    os.unlink(tp)
                except OSError:
                    pass
        else:
            parts = []
            sr = engine.sample_rate
            for ci, ck in enumerate(chunks):
                text = ck.get("text", "")
                samples = engine.synth_text(text, a.voice)
                if a.volume != 1.0:
                    samples = np.clip(samples * a.volume, -1.0, 1.0)
                parts.append(samples)
                total_chars += len(text)
                audio_sec += len(samples) / sr
                _emit({"t": "progress", "chunkIndex": ci, "chunkTotal": len(chunks),
                       "chars": total_chars, "audioSec": round(audio_sec, 2)})
            wav_path = re.sub(r"\.(wav|mp3)$", "", final_path, flags=re.I) + ".wav"
            _write_wav(wav_path, parts, sr)
            if a.format == "mp3":
                mp3 = os.path.splitext(wav_path)[0] + ".mp3"
                args = ["-i", wav_path]
                if a.volume != 1.0:
                    args += ["-af", f"volume={a.volume:.4f}"]
                args += ["-codec:a", "libmp3lame", "-b:a", "160k", "-y", mp3]
                run_ffmpeg(args)
                os.unlink(wav_path)
                final_path = mp3
            else:
                final_path = wav_path

        dur = probe_duration(final_path) or audio_sec
        _emit({"t": "result", "id": chunks[0].get("id"), "ok": True,
               "path": final_path, "format": os.path.splitext(final_path)[1].lstrip("."),
               "sampleRate": sr_out, "durationSec": round(dur, 2),
               "chars": total_chars, "chunks": len(chunks),
               "modelLoadSec": round(load_sec, 2),
               "wallSec": round(time.time() - t0, 2)})
    except Exception as e:
        _emit({"t": "result", "ok": False,
               "error": f"{type(e).__name__}: {e}"})

if __name__ == "__main__":
    main()
