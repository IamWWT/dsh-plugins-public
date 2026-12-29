#!/usr/bin/env node
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const sibling = resolve(root, "..", "workbench-dsh-report", "node_modules");

const bases = [root, root + "/node_modules"];
if (process.env.DSH_PLUGIN_TOOLS_DIR) {
  bases.push(process.env.DSH_PLUGIN_TOOLS_DIR, process.env.DSH_PLUGIN_TOOLS_DIR + "/node_modules");
}
bases.push(sibling);

let tscJs = null;
for (const base of bases) {
  try {
    const req = createRequire(base + "/x.js");
    const tsPath = req.resolve("typescript");
    if (existsSync(tsPath)) {
      tscJs = createRequire(base + "/x.js").resolve("typescript/lib/tsc.js");
      break;
    }
  } catch {}
  const pnpm = base + "/.pnpm";
  if (tscJs !== null || !existsSync(pnpm)) continue;
  for (const e of readdirSync(pnpm).filter((x) => x.startsWith("typescript@")).sort().reverse()) {
    const cand = `${pnpm}/${e}/node_modules/typescript/lib/tsc.js`;
    if (existsSync(cand)) { tscJs = cand; break; }
  }
  if (tscJs !== null) break;
}
if (!tscJs) {
  console.error("找不到 typescript：先 npm install，或设 DSH_PLUGIN_TOOLS_DIR 指向含 typescript 的目录");
  process.exit(1);
}

let failed = false;
const typeRootsArgs = [];
if (!existsSync(root + "/node_modules/@types")) {
  for (const base of bases) {
    if (existsSync(base + "/@types")) { typeRootsArgs.push("--typeRoots", base + "/@types"); break; }
  }
}
function declaredTypes(cfgPath) {
  try {
    const raw = readFileSync(cfgPath, "utf8")
      .replace(/^\s*\/\/.*$/gm, "")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/,(\s*[}\]])/g, "$1");
    const types = JSON.parse(raw)?.compilerOptions?.types;
    return Array.isArray(types) ? types : [];
  } catch {
    return [];
  }
}
for (const cfg of ["tsconfig.json", "tsconfig.client.json"]) {
  console.log(`[typecheck] ${cfg}`);
  const needsTypes = declaredTypes(root + "/" + cfg).length > 0;
  const args = needsTypes ? typeRootsArgs : [];
  const r = spawnSync(process.execPath, [tscJs, "-p", root + "/" + cfg, "--noEmit", ...args], { stdio: "inherit" });
  if (r.status !== 0) {
    console.error(`[typecheck] 失败：${cfg}`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
