import { spawn, spawnSync } from "node:child_process";
import { promises as fsp, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULTS = {
  modelKind: "large-v3",
  cpuThreads: 16,
  computeType: "int8",
  language: "auto",
  beamSize: 1,
  vadMinSilenceMs: 400,
  vadOn: true,
  timeoutMs: 6 * 3600 * 1000,
  maxOutputChars: 200000,
};

function pluginRootOf(cfg) {
  if (cfg && cfg.pluginRoot) return cfg.pluginRoot.replace(/\/$/, "");
  return fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
}

function firstExisting(candidates) {
  for (const cand of candidates) {
    if (cand && existsSync(cand)) return cand;
  }
  return "";
}

function whichOk(name) {
  const pathEnv = process.env.PATH || "";
  const dirs = pathEnv.split(process.platform === "win32" ? ";" : ":").filter(Boolean);
  const exts = process.platform === "win32"
    ? (process.env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean)
    : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      if (existsSync(join(dir, name + ext))) return true;
    }
  }
  return false;
}

export function stamp(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(ss)}` : `${pad(m)}:${pad(ss)}`;
}

export function formatTimedText(segments) {
  if (!Array.isArray(segments) || !segments.length) return "";
  return segments.map((s) => `[${stamp(s.start)}] ${String(s.text || "").trim()}`).join("\n");
}

export function segmentsToSrt(segments) {
  if (!Array.isArray(segments) || !segments.length) return "";
  const ts = (x) => {
    const v = Math.max(0, Number(x) || 0);
    const h = Math.floor(v / 3600);
    const m = Math.floor((v % 3600) / 60);
    const s = Math.floor(v % 60);
    const ms = Math.round((v - Math.floor(v)) * 1000);
    const pad = (n, w = 2) => String(n).padStart(w, "0");
    return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
  };
  return segments
    .map((s, i) => `${i + 1}\n${ts(s.start)} --> ${ts(s.end)}\n${String(s.text || "").trim()}\n`)
    .join("\n");
}

export function createTranscriber(cfg) {
  const c = { ...DEFAULTS, ...(cfg || {}) };
  let busy = false;
  const pluginRoot = pluginRootOf(cfg);
  const pythonBin = c.pythonBin || firstExisting([
    join(pluginRoot, ".venv", "Scripts", "python.exe"),
    join(pluginRoot, ".venv", "bin", "python"),
  ]) || join(pluginRoot, ".venv", "bin", "python");
  const sidecar = join(pluginRoot, "scripts_sidecar", "asr_sidecar.py");

  async function check() {
    const out = { pythonOk: false, modelOk: false, ffmpegOk: false, ready: false };
    try {
      const r1 = spawnSync(pythonBin, ["-c", "import faster_whisper,sys;print('fw',faster_whisper.__version__)"], { encoding: "utf8" });
      out.pythonOk = (r1.stdout || "").includes("fw");
    } catch { out.pythonOk = false; }
    if (c.modelDir) {
      out.modelOk = existsSync(join(c.modelDir, "model.bin")) && existsSync(join(c.modelDir, "tokenizer.json"));
    }
    try {
      out.ffmpegOk = whichOk("ffmpeg");
    } catch { out.ffmpegOk = false; }
    out.ready = out.pythonOk && out.modelOk && out.ffmpegOk;
    return out;
  }

  async function transcribe(audioPath, opts = {}) {
    if (busy) throw new Error("ASR 正在处理上一个任务（同时只跑一个），请稍候重试");
    if (!c.modelDir) {
      throw new Error("未配置模型目录 modelDir：运行 scripts/setup-asr-env.sh 准备模型后，由 install-to-dsh.sh 写入 profile 层 cordis.patch.yml（或手动配置）");
    }
    await fsp.access(audioPath).catch(() => { throw new Error(`音频文件不存在: ${audioPath}`); });

    const requestedLanguage = opts.language ?? c.language;
    const language = requestedLanguage && requestedLanguage !== "auto" ? requestedLanguage : null;
    const job = {
      id: randomUUID().slice(0, 8),
      audio: audioPath,
      language,
      beamSize: opts.beamSize ?? c.beamSize,
      timeoutMs: opts.timeoutMs ?? c.timeoutMs,
    };

    busy = true;
    const t0 = Date.now();
    let proc;
    const chunks = [];
    const errChunks = [];
    try {
      proc = spawn(pythonBin, [
        sidecar,
        "--model-dir", c.modelDir,
        "--compute", c.computeType,
        "--threads", String(c.cpuThreads),
        "--vad", c.vadOn ? "1" : "0",
        "--vad-min-silence-ms", String(c.vadMinSilenceMs),
      ], { stdio: ["pipe", "pipe", "pipe"] });

      proc.stderr.on("data", (d) => {
        errChunks.push(d.toString("utf8"));
        let total = errChunks.join("").length;
        while (errChunks.length > 1 && total > 8192) {
          total -= errChunks.shift().length;
        }
      });

      let killed = false;
      const killTimer = setTimeout(() => { killed = true; try { proc.kill("SIGKILL"); } catch {} }, job.timeoutMs);

      const exitCode = await new Promise((resolve) => {
        let buf = "";
        proc.stdout.on("data", (d) => {
          buf += d.toString("utf8");
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            if (!line.trim()) continue;
            try { chunks.push(JSON.parse(line)); } catch {}
          }
        });
        proc.on("error", (e) => { chunks.push({ t: "result", ok: false, error: String(e) }); });
        proc.on("close", (code) => { clearTimeout(killTimer); resolve(code); });
        proc.stdin.on("error", () => {});
        proc.stdin.write(JSON.stringify(job) + "\n");
        proc.stdin.end();
      });

      if (killed) return { ok: false, error: `转写超时（>${job.timeoutMs / 3600000}h），已强杀` };

      const results = chunks.filter((x) => x && x.t === "result");
      if (!results.length) {
        const stderrTail = errChunks.join("").slice(-3000).trim();
        return { ok: false, error: `sidecar 无结果（exit=${exitCode}）${stderrTail ? "：" + stderrTail : "（无 stderr 输出）"}` };
      }
      const r = results[0];
      if (!r.ok) return { ok: false, error: r.error || "转写失败" };

      let text = String(r.text || "");
      let truncated = false;
      if (text.length > c.maxOutputChars) { text = text.slice(0, c.maxOutputChars); truncated = true; }

      const wantTs = opts.timestamps === true;
      const segs = Array.isArray(r.segments) ? r.segments : [];
      const out = {
        ok: true, text, truncated,
        durationSec: r.durationSec, rtf: r.rtf, language: r.language,
        wallSec: +((Date.now() - t0) / 1000).toFixed(1),
        segmentCount: segs.length,
      };
      if (wantTs) {
        out.segments = segs;
        out.timedText = formatTimedText(segs);
      }
      if (opts.srtPath && segs.length) {
        await fsp.writeFile(opts.srtPath, segmentsToSrt(segs), "utf8");
        out.srtPath = opts.srtPath;
      }
      if (opts.segmentsPath && segs.length) {
        await fsp.writeFile(opts.segmentsPath, segs.map((s) => JSON.stringify(s)).join("\n") + "\n", "utf8");
        out.segmentsPath = opts.segmentsPath;
      }
      return out;
    } finally {
      busy = false;
    }
  }

  return { check, transcribe, pythonBin, modelDir: c.modelDir };
}
