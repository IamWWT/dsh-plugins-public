#!/usr/bin/env node
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync, statSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const noTypecheck = process.argv.includes("--no-typecheck");
const pkg = JSON.parse(readFileSync(root + "/package.json", "utf8"));
const pluginId = pkg.name;
const pkgVersion = pkg.version;

function loadTool(name) {
  const anchors = [here + "/x.js", root + "/x.js"];
  const extra = process.env.DSH_PLUGIN_TOOLS_DIR;
  if (extra) anchors.push(extra + "/x.js", extra + "/node_modules/x.js");
  anchors.push(resolve(root, "..", "workbench-dsh-report", "node_modules", "x.js"));
  for (const a of anchors) {
    try {
      return createRequire(a)(name);
    } catch {}
  }
  for (const base of [extra, extra ? extra + "/node_modules" : undefined].filter(Boolean)) {
    const pnpm = base + "/.pnpm";
    if (!existsSync(pnpm)) continue;
    for (const e of readdirSync(pnpm).filter((x) => x.startsWith(name + "@")).sort().reverse()) {
      try {
        return createRequire(`${pnpm}/${e}/node_modules/x.js`)(name);
      } catch {}
    }
  }
  throw new Error(`找不到 ${name}：先 npm install，或设 DSH_PLUGIN_TOOLS_DIR 指向含该依赖的 node_modules`);
}

async function main() {
  const esbuild = loadTool("esbuild");
  mkdirSync(root + "/lib", { recursive: true });

  await esbuild.build({
    entryPoints: [root + "/src/index.ts"],
    outfile: root + "/lib/index.js",
    bundle: true,
    format: "esm",
    platform: "node",
    target: "es2022",
    charset: "utf8",
    external: ["node:*", "@deepseek-ai/*"],
  });

  const client = await esbuild.build({
    entryPoints: [root + "/src/client/entry.ts"],
    bundle: true,
    format: "cjs",
    platform: "browser",
    target: "es2022",
    charset: "utf8",
    jsx: "automatic",
    external: ["react", "react/jsx-runtime"],
    write: false,
  });
  const code = client.outputFiles[0].text;
  const wrapped =
    `window.__ModuleLoader__.load({\n`
    + `  id: ${JSON.stringify(pluginId)},\n`
    + `  factory: function (require) {\n`
    + `    var module = { exports: {} };\n`
    + `    var exports = module.exports;\n`
    + `${code}\n`
    + `    return module.exports;\n`
    + `  },\n`
    + `});\n`;
  writeFileSync(root + "/lib/client.js", wrapped);

  for (const f of [root + "/lib/index.js", root + "/lib/client.js"]) {
    if (!existsSync(f) || statSync(f).size === 0) {
      throw new Error(`产物门禁失败：${f} 缺失或为空`);
    }
  }
  const hostSrc = readFileSync(root + "/lib/index.js", "utf8");
  for (const k of ["VERSION", "name", "inject", "apply", "Config"]) {
    if (!hostSrc.includes(`"${k}"`) && !new RegExp(`\\b${k}\\b`).test(hostSrc)) {
      throw new Error(`产物门禁失败：lib/index.js 未见关键导出 ${k}`);
    }
  }
  const clientBody = readFileSync(root + "/lib/client.js", "utf8");
  if (!clientBody.includes(pluginId)) {
    throw new Error(`产物门禁失败：lib/client.js 未包含插件 id "${pluginId}"`);
  }
  if (!clientBody.includes("__ModuleLoader__")) {
    throw new Error("产物门禁失败：lib/client.js 未包含 __ModuleLoader__ 注册约定");
  }
  for (const slot of ["sidebar.panellist.actions", "shell.overlay"]) {
    if (!clientBody.includes(slot)) {
      throw new Error(`产物门禁失败：lib/client.js 未包含插槽 "${slot}"（入口未接线）`);
    }
  }
  if (/^\s*(import|export)\s/m.test(code)) {
    throw new Error("产物门禁失败：lib/client.js 含顶层 import/export（DSH 以 classic <script> 拼接，必须自包含 IIFE）");
  }
  const vm = await import("node:vm");
  for (const f of [root + "/lib/index.js", root + "/lib/client.js"]) {
    const r = spawnSync(process.execPath, ["--check", f], { stdio: "ignore" });
    if (r.status !== 0) throw new Error(`产物门禁失败：node --check 未通过 ${f}`);
  }
  try {
    new vm.Script(readFileSync(root + "/lib/client.js", "utf8"), { filename: "lib/client.js" });
  } catch (e) {
    throw new Error(`产物门禁失败：lib/client.js 无法按 classic script 解析（${e instanceof Error ? e.message : String(e)}）`);
  }
  console.log(`[build] ${pluginId}：lib/index.js + lib/client.js 生成并通过产物门禁`);

  const indexSrc = readFileSync(root + "/src/index.ts", "utf8");
  const escaped = pkgVersion.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const versionRe = new RegExp(`export const VERSION\\s*=\\s*["']${escaped}["']`);
  if (!versionRe.test(indexSrc)) {
    throw new Error(
      `版本门禁失败：src/index.ts 未声明 VERSION = "${pkgVersion}"（package.json = ${pkgVersion}）。`
        + "版本以 package.json 为单一事实源，改版本必须同步 src/index.ts 的 VERSION。"
    );
  }
  if (!hostSrc.includes(pkgVersion)) {
    throw new Error(`版本门禁失败：lib/index.js 未包含版本 ${pkgVersion}（改了源码没重新 bundle？）`);
  }
  console.log(`[build] 版本门禁通过：${pluginId}@${pkgVersion}`);

  if (!noTypecheck) {
    const r = spawnSync(process.execPath, [root + "/scripts/typecheck.mjs"], { stdio: "inherit" });
    if (r.status !== 0) throw new Error("typecheck 未通过");
  }
}

main().catch((e) => {
  console.error("[build] 失败：", e.message || e);
  process.exit(1);
});
