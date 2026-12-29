#!/usr/bin/env python3
import argparse, json, os, subprocess, sys, time

def ensure_wav(audio: str) -> str:
    if audio.lower().endswith(".wav"):
        return audio
    out = os.path.splitext(audio)[0] + ".asr16k.wav"
    subprocess.run(
        ["ffmpeg", "-y", "-nostdin", "-i", audio,
         "-ar", "16000", "-ac", "1", "-acodec", "pcm_s16le", out],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return out

def main():
    p = argparse.ArgumentParser()
    p.add_argument("--model-dir", required=True)
    p.add_argument("--compute", default="int8")
    p.add_argument("--threads", type=int, default=16)
    p.add_argument("--vad", default="1")
    p.add_argument("--vad-min-silence-ms", type=int, default=400)
    a = p.parse_args()

    line = sys.stdin.readline()
    if not line.strip():
        print(json.dumps({"t": "result", "ok": False, "error": "empty stdin"}), flush=True)
        return

    task = json.loads(line)
    audio = task["audio"]
    language = task.get("language") or None
    if language == "auto":
        language = None
    beam = int(task.get("beamSize", 1))

    try:
        wav = ensure_wav(audio)
        t0 = time.time()
        from faster_whisper import WhisperModel
        model = WhisperModel(a.model_dir, device="cpu",
                             compute_type=a.compute, cpu_threads=a.threads)
        load_t = time.time() - t0

        vad = a.vad == "1"
        kw = dict(beam_size=beam)
        if language:
            kw["language"] = language
        if vad:
            kw["vad_filter"] = True
            kw["vad_parameters"] = {"min_silence_duration_ms": a.vad_min_silence_ms}

        t1 = time.time()
        segments, info = model.transcribe(wav, **kw)
        parts = []
        segs = []
        for s in segments:
            text = s.text.strip()
            parts.append(text)
            if text:
                segs.append({"start": round(float(s.start), 2),
                             "end": round(float(s.end), 2), "text": text})
        elapsed = time.time() - t1
        dur = info.duration
        result = {
            "t": "result",
            "id": task.get("id"),
            "ok": True,
            "text": "\n".join(parts),
            "segments": segs,
            "durationSec": round(dur, 1),
            "rtf": round(elapsed / dur, 3) if dur > 0 else 0.0,
            "language": info.language,
            "modelLoadSec": round(load_t, 1),
        }
    except Exception as e:
        result = {"t": "result", "id": task.get("id"), "ok": False,
                  "error": f"{type(e).__name__}: {e}"}

    print(json.dumps(result, ensure_ascii=False), flush=True)

if __name__ == "__main__":
    main()
