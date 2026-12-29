import { createReadStream } from "node:fs";
import { promises as fsp } from "node:fs";
import * as T from "../tts.mjs";
import { registerTools } from "./tools.mjs";

export const name = "audio-tts";

const BASE = {
  engine: "matcha", cpuThreads: 8, speed: 1, volume: 1, format: "wav",
  maxCharsPerChunk: 300, maxChars: 8000, edgeEnabled: true,
  timeoutMs: 3600000, historyLimit: 50,
};

function sendJson(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}
function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > limit) reject(new Error("请求体过大")); });
    req.on("error", reject);
    req.on("end", () => resolve(body));
  });
}

export function apply(ctx, config = {}) {
  const cfg = { ...BASE, ...(config || {}) };
  const tts = T.createTts(cfg);
  const ws = ctx.webServer;
  const disposers = [];
  const reg = (kind, path, handler) => disposers.push(ws.register({ kind, path, handler }));
  const ok = (res, data) => sendJson(res, 200, { ok: true, ...data });
  const fail = (res, e, code = 400) => sendJson(res, code, { ok: false, error: String(e?.message || e), busy: e?.code === "BUSY" });

  reg("exact", "/api/audio-tts/health", (_req, res) => sendJson(res, 200, { ok: true, name }));
  reg("exact", "/api/audio-tts/status", (_req, res) => tts.check().then((s) => sendJson(res, 200, s)).catch((e) => fail(res, e, 500)));
  reg("exact", "/api/audio-tts/settings", async (req, res) => {
    try {
      if (req.method === "GET") return sendJson(res, 200, await tts.getSettings());
      if (req.method !== "PUT" && req.method !== "POST") return fail(res, new Error("GET/PUT only"), 405);
      return ok(res, { settings: await tts.updateSettings(JSON.parse(await readBody(req) || "{}")) });
    } catch (e) { return fail(res, e); }
  });
  reg("exact", "/api/audio-tts/scan", async (req, res) => {
    try {
      const u = new URL(req.url || "/", "http://127.0.0.1");
      return ok(res, { models: await tts.scan(u.searchParams.get("dir") || "") });
    } catch (e) { return fail(res, e); }
  });
  reg("exact", "/api/audio-tts/voices", async (req, res) => {
    try {
      const u = new URL(req.url || "/", "http://127.0.0.1");
      return ok(res, { voices: await tts.listVoices(u.searchParams.get("engine") || "", u.searchParams.get("dir") || "") });
    } catch (e) { return fail(res, e); }
  });
  reg("exact", "/api/audio-tts/synthesize", async (req, res) => {
    if (req.method !== "POST") return fail(res, new Error("POST only"), 405);
    try { return ok(res, { jobId: tts.synthesize(JSON.parse(await readBody(req) || "{}"), "api") }); }
    catch (e) { return fail(res, e, e.code === "BUSY" ? 409 : 400); }
  });
  reg("exact", "/api/audio-tts/preview", async (req, res) => {
    if (req.method !== "POST") return fail(res, new Error("POST only"), 405);
    try { return ok(res, await tts.preview(JSON.parse(await readBody(req) || "{}"))); }
    catch (e) { return fail(res, e, e.code === "BUSY" ? 409 : 400); }
  });
  reg("prefix", "/api/audio-tts/jobs", async (req, res) => {
    const p = new URL(req.url || "/", "http://127.0.0.1").pathname;
    const tail = p.slice("/api/audio-tts/jobs".length).replace(/^\//, "");
    try {
      if (tail.endsWith("/cancel")) {
        if (req.method !== "POST") return fail(res, new Error("POST only"), 405);
        return ok(res, await tts.cancelJob(tail.slice(0, -7)));
      }
      const j = await tts.getJob(decodeURIComponent(tail));
      return j ? sendJson(res, 200, j) : fail(res, new Error("任务不存在"), 404);
    } catch (e) { return fail(res, e); }
  });
  reg("exact", "/api/audio-tts/history", async (_req, res) => sendJson(res, 200, { jobs: await tts.listJobs(50) }));
  reg("prefix", "/api/audio-tts/audio", async (req, res) => {
    try {
      const p = new URL(req.url || "/", "http://127.0.0.1").pathname;
      const id = decodeURIComponent(p.slice("/api/audio-tts/audio".length).replace(/^\//, ""));
      const f = tts.audioFileOf(id);
      if (!f) return fail(res, new Error("音频不存在或已清理"), 404);
      const stat = await fsp.stat(f.path);
      const type = f.format === "mp3" ? "audio/mpeg" : "audio/wav";
      res.writeHead(200, { "Content-Type": type, "Content-Length": stat.size, "Cache-Control": "no-store", "Content-Disposition": new URL(req.url || "/", "http://127.0.0.1").searchParams.has("download") ? `attachment; filename="${id}.${f.format}"` : "inline" });
      createReadStream(f.path).pipe(res);
    } catch (e) { if (!res.headersSent) fail(res, e, 404); else res.end(); }
  });

  ctx.inject?.(["tools"], (raw) => {
    if (!raw?.tools) return;
    const install = () => registerTools(raw, tts);
    if (typeof raw.effect === "function") raw.effect(() => { const d = install(); return () => d.forEach((x) => x()); });
    else install();
  });
  ctx.effect?.(() => () => disposers.forEach((d) => d()));
}
