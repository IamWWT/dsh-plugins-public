#!/usr/bin/env node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

let pass = 0, fail = 0;
const ok = (m) => { console.log("  ok   " + m); pass++; };
const bad = (m) => { console.log("  FAIL " + m); fail++; };
const assert = (c, m) => (c ? ok(m) : bad(m));

const root = fileURLToPath(new URL("..", import.meta.url));
const mod = await import(pathToFileURL(join(root, "index.js")).href);

console.log("\n[1] 合并入口导出");
assert(mod.name === "audio", `name = audio（实际 ${mod.name}）`);
assert(Array.isArray(mod.inject) && mod.inject.includes("webServer"), "inject 含 webServer");
assert(typeof mod.apply === "function", "apply 是函数");
assert(mod.default?.apply === mod.apply, "default 导出与具名一致");

console.log("\n[2] 两个引擎的路由与工具同时注册（stub ctx）");
const routes = [];
const tools = {};
const ctx = {
  webServer: { register: (r) => { routes.push({ kind: r.kind, path: r.path }); return () => {}; } },
  inject: (deps, cb) => { if (deps[0] === "tools") cb({ tools: { register: (d) => { tools[d.name] = d; return () => {}; } } }); },
  effect: (fn) => { const d = fn(); if (typeof d === "function") d(); },
};
mod.apply(ctx, { tts: {}, asr: {} });
const paths = routes.map((r) => r.path);
for (const need of [
  "/api/audio-tts/health", "/api/audio-tts/status", "/api/audio-tts/settings", "/api/audio-tts/synthesize",
  "/api/audio-transcriber/health", "/api/audio-transcriber/status", "/api/audio-transcriber/transcribe",
]) assert(paths.includes(need), `路由 ${need}`);
for (const t of ["atts_status", "atts_voices", "atts_synthesize", "atc_status", "atc_transcribe"])
  assert(Boolean(tools[t]), `工具 ${t}`);

console.log("\n[3] TTS 纯函数（分段 + 设置持久化）");
{
  const { splitText, createTts } = await import(pathToFileURL(join(root, "engines/tts/src/tts.mjs")).href);
  assert(splitText("你好。这是一段测试。", 10).length === 1, "短文本不切");
  const long = "第一句话测试。第二句话也测试一下。第三句话。第四句话内容稍微长一些。第五句话又来了。第六句话继续追加内容确保整体一定超过限制再补一段让总长突破限制。";
  const s = splitText(long, 64);
  assert(s.length > 1 && s.every((x) => [...x].length <= 64), `按标点分段 ${s.length} 段且 ≤64`);
  assert(splitText("  \n  ", 100).length === 0, "纯空白 → 0 段");

  const dataDir = mkdtempSync(join(tmpdir(), "dsh-audio-tts-"));
  try {
    const tts = createTts({ pluginRoot: join(root, "engines/tts"), dataDir });
    await tts.updateSettings({ speed: 1.2, format: "mp3", engine: "kokoro" });
    const eff = (await tts.getSettings()).effective;
    assert(eff.speed === 1.2 && eff.format === "mp3" && eff.engine === "kokoro", "runtime 覆盖生效");
    let threw = false;
    try { await tts.updateSettings({ engine: "nope" }); } catch { threw = true; }
    assert(threw, "非法 engine 被拒绝");
  } finally { rmSync(dataDir, { recursive: true, force: true }); }
}

console.log("\n[4] ASR 时间戳契约（纯函数，不需要模型）");
{
  const T = await import(pathToFileURL(join(root, "engines/asr/src/transcriber.mjs")).href);
  const segs = [
    { start: 3.2, end: 7.9, text: "第一段" },
    { start: 61.5, end: 66.0, text: "第二段" },
    { start: 3725.25, end: 3730.0, text: "跨小时后的一段" },
  ];
  assert(T.stamp(3.2) === "00:03", "stamp 不足一小时不带小时位");
  assert(T.stamp(3725) === "1:02:05", "stamp 跨小时带小时位");
  assert(T.formatTimedText(segs).startsWith("[00:03] 第一段"), "formatTimedText 行首是 [mm:ss]");
  assert(T.segmentsToSrt(segs).includes("1\n00:00:03,200 --> 00:00:07,900\n第一段"), "SRT 序号与时间轴正确");
  assert(T.segmentsToSrt([]) === "" && T.formatTimedText(undefined) === "", "空分段返回空串不抛错");
  const props = tools.atc_transcribe.parameters.properties;
  assert(props.timestamps && props.srtPath && props.segmentsPath, "atc_transcribe 声明 timestamps/srtPath/segmentsPath");
  assert(tools.atc_transcribe.parameters.additionalProperties === false, "atc_transcribe 禁止未知参数");
}

console.log(`\n结果: ok ${pass}   FAIL ${fail}`);
process.exit(fail ? 1 : 0);
