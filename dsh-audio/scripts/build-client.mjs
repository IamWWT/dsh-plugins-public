#!/usr/bin/env node
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { Script } from "node:vm";
import { buildFallbackDirs } from "../engines/tts/scripts/paths.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const PLUGIN_ID = "dsh-audio";

const FALLBACK_DIRS = buildFallbackDirs({
  importMetaUrl: import.meta.url,
  envKeys: ["AUDIO_TOOLS_DIR", "ATT_TOOLS_DIR", "ATC_TOOLS_DIR"],
});

function loadTool(name) {
  const anchors = [
    here + "/x.js",
    root + "/x.js",
    ...FALLBACK_DIRS.map((d) => (d.endsWith("node_modules") ? d + "/x.js" : d + "/node_modules/x.js")),
  ];
  for (const a of anchors) {
    try { return createRequire(a)(name); } catch {}
  }
  if (name === "esbuild") {
    for (const d of FALLBACK_DIRS) {
      const pnpm = d.replace(/node_modules\/?$/, "") + "node_modules/.pnpm";
      if (!existsSync(pnpm)) continue;
      for (const dir of readdirSync(pnpm).filter((x) => x.startsWith("esbuild@")).sort().reverse()) {
        const p = `${pnpm}/${dir}/node_modules/esbuild`;
        try { return createRequire(p + "/x.js")(p); } catch {}
      }
    }
  }
  throw new Error(`找不到 ${name}（可设 AUDIO_TOOLS_DIR 指向含 esbuild 的 node_modules）`);
}

const fail = (msg) => { console.error(`[gate] ✗ ${msg}`); process.exit(1); };

const esbuild = loadTool("esbuild");
await esbuild.build({
  entryPoints: [root + "/src/client/index.mjs"],
  outfile: root + "/dist/client.js",
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2022",
  charset: "utf8",
  logLevel: "warning",
});
console.log("[build] dist/client.js 已生成");

const out = root + "/dist/client.js";
if (!existsSync(out) || statSync(out).size === 0) fail("dist/client.js 不存在或为空");
const src = readFileSync(out, "utf8");

if (!src.includes("__ModuleLoader__")) fail("产物未含 __ModuleLoader__ 注册");
if (!src.includes(PLUGIN_ID)) fail(`产物未含插件 id ${PLUGIN_ID}`);
if (/^\s*(import|export)\s*[{*'"]/m.test(src)) fail("产物含顶层 import/export（会炸整批 combo）");

try {
  new Script(src, { filename: "dist/client.js" });
} catch (e) {
  fail(`产物不是合法 classic script：${e.message}`);
}

const pkg = JSON.parse(readFileSync(root + "/package.json", "utf8"));
const clientExport = pkg.exports?.["./client"];
if (clientExport !== "./dist/client.js") {
  fail(`package.json exports["./client"] 应指向 ./dist/client.js，实际 ${clientExport}`);
}

const bundleConfigRe = new RegExp(
  `name:\\s*["']plugins\\.bundle\\.config["']\\s*,\\s*key:\\s*["']${pkg.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`,
);
if (!bundleConfigRe.test(src)) {
  fail(`产物未注册 plugins.bundle.config（key 必须 = 包名 ${pkg.name}）`);
}
if (!/\.view\s*===\s*["']page["']/.test(src)) {
  fail("产物缺少 view === 'page' 判定（详情页配置区只在 page 视图渲染）");
}

console.log(
  "[gate] 产物门禁 ✔（__ModuleLoader__ + 插件 id + 无顶层 import/export + vm.Script 语法校验 + exports 指向产物"
  + ` + plugins.bundle.config key=${pkg.name} + view=page 判定）`,
);
