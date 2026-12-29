import { createWriteStream } from "node:fs";
import { promises as fsp } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { randomUUID } from "node:crypto";
import * as T from "../transcriber.mjs";
import { registerTools } from "./tools.mjs";

export const name = "audio-transcriber";

const BASE = {
  modelKind: "large-v3",
  cpuThreads: 16,
  computeType: "int8",
  language: "auto",
  vadMinSilenceMs: 400,
  maxOutputChars: 200000,
};

function sendJson(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}

export function apply(ctx, config = {}) {
  const cfg = { ...BASE, ...(config || {}) };
  const asr = T.createTranscriber(cfg);

  const disposers = [];
  const ws = ctx.webServer;
  const reg = (kind, path, handler) => {
    disposers.push(ws.register({ kind, path, handler }));
  };

  reg("exact", "/api/audio-transcriber/health", (_req, res) => sendJson(res, 200, { ok: true, name: "audio-transcriber" }));
  reg("exact", "/api/audio-transcriber/status", (_req, res) => {
    asr.check().then((s) => sendJson(res, 200, { ...s, modelDir: asr.modelDir, pythonBin: asr.pythonBin }))
      .catch((e) => sendJson(res, 500, { ok: false, error: String(e) }));
  });
  reg("exact", "/api/audio-transcriber/upload", (req, res) => {
    if (req.method !== "POST") { sendJson(res, 405, { ok: false, error: "POST only" }); return; }
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const name = String(url.searchParams.get("name") || "audio.bin");
    const safe = basename(name).replace(/[^\w.\-]+/g, "_").slice(0, 120) || "audio.bin";
    const dir = join(tmpdir(), "dsh-audio-transcriber");
    const MAX = 8 * 1024 * 1024 * 1024;
    fsp.mkdir(dir, { recursive: true }).then(() => {
      const target = join(dir, `${Date.now()}-${randomUUID().slice(0, 6)}-${safe}`);
      const ws = createWriteStream(target);
      let size = 0;
      let done = false;
      const fail = (msg) => {
        if (done) return;
        done = true;
        ws.destroy();
        fsp.rm(target, { force: true }).catch(() => {});
        sendJson(res, 500, { ok: false, error: msg });
      };
      req.on("data", (c) => {
        size += c.length;
        if (size > MAX) { req.destroy(); fail("文件超过 8GiB 上限"); }
      });
      req.on("error", (e) => fail(String(e)));
      ws.on("error", (e) => fail(String(e)));
      ws.on("finish", () => {
        if (done) return;
        done = true;
        sendJson(res, 200, { ok: true, path: target, name: safe, size });
      });
      req.pipe(ws);
    }).catch((e) => sendJson(res, 500, { ok: false, error: String(e) }));
  });

  reg("prefix", "/api/audio-transcriber/transcribe", (req, res) => {
    if (req.method !== "POST") { sendJson(res, 405, { ok: false, error: "POST only" }); return; }
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 65536) req.destroy(); });
    req.on("end", () => {
      try {
        const b = JSON.parse(body || "{}");
        asr.transcribe(String(b.audioPath || ""), {
          language: b.language, beamSize: b.beamSize,
          timestamps: b.timestamps === true, srtPath: b.srtPath, segmentsPath: b.segmentsPath,
        })
          .then((r) => sendJson(res, r.ok ? 200 : 500, r))
          .catch((e) => sendJson(res, 500, { ok: false, error: String(e) }));
      } catch (e) { sendJson(res, 500, { ok: false, error: String(e) }); }
    });
  });

  ctx.inject?.(["tools"], (raw) => {
    if (!raw?.tools) return;
    if (typeof raw.effect === "function") {
      raw.effect(() => {
        const d = registerTools(raw, cfg);
        return () => d.forEach((f) => f());
      });
    } else {
      registerTools(raw, cfg);
    }
  });

  ctx.effect?.(() => () => disposers.forEach((d) => d()));
}
