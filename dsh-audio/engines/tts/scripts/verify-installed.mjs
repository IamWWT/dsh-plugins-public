#!/usr/bin/env node
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let fail = 0;
const ok = (m) => console.log("  ✅ " + m);
const bad = (m) => { console.log("  ❌ " + m); fail++; };

console.log("校验 dsh-audio-tts 安装布局：" + root);

const main = path.join(root, "index.js");
if (!existsSync(main)) bad(`缺 main: ${main}`);
else {
  try {
    const mod = await import(main);
    for (const k of ["name", "inject", "apply"]) {
      if (typeof mod[k] === "undefined") bad(`导出缺失: ${k}`);
      else ok(`导出 ${k} = ${typeof mod[k] === "function" ? "[function]" : JSON.stringify(mod[k])}`);
    }
  } catch (e) { bad("main 加载失败: " + e.message); }
}

const client = path.join(root, "src", "client", "index.mjs");
if (!existsSync(client)) bad(`缺 client 入口: ${client}`);
else {
  const code = read(client);
  if (code.includes("__ModuleLoader__") && code.includes("dsh-audio-tts")) ok("client 含 __ModuleLoader__ 注册与插件 id");
  else bad("client 缺 __ModuleLoader__ 注册或插件 id");
}

const sc = path.join(root, "scripts_sidecar", "tts_sidecar.py");
if (!existsSync(sc)) bad(`缺 sidecar: ${sc}`);
else ok("sidecar 存在");

const venvPy = path.join(root, ".venv", "bin", "python");
if (existsSync(venvPy)) {
  try {
    const { spawnSync } = await import("node:child_process");
    const r = spawnSync(venvPy, ["-c", "import sherpa_onnx;print('sherpa',sherpa_onnx.__version__)"], { encoding: "utf8", timeout: 15000 });
    if (r.stdout.trim()) ok("venv sherpa-onnx: " + r.stdout.trim());
    else bad("venv import sherpa-onnx 失败: " + r.stderr.slice(-200));
  } catch {}
} else {
  console.log("  ℹ️ 未安装 venv（可运行 scripts/setup-tts-env.sh 后重试本校验）");
}

const patch = path.join(root, "cordis.patch.yml");
if (!existsSync(patch) || !statSync(patch).size) bad("cordis.patch.yml 缺失或为空");
else ok("cordis.patch.yml 存在");

console.log(fail ? "\n✗ 校验未全部通过" : "\n✅ 安装校验全部通过");
process.exit(fail ? 1 : 0);

function read(f) {
  try { return readFileSync(f, "utf8"); } catch { return ""; }
}
