#!/usr/bin/env node

import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, readdirSync, readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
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
      .replace(/[/][*][\s\S]*?[*][/]/g, "")
      .replace(/,(\s*[}\]])/g, "$1");
    const types = JSON.parse(raw)?.compilerOptions?.types;
    return Array.isArray(types) ? types : [];
  } catch {
    return [];
  }
}

const CLIENT_PKGS = [
  ['ui-primitives', '@deepseek-ai/dsh-client-ui-primitives'],
];

function findHarnessRoot() {
  const candidates = [];
  if (process.env.DSH_HARNESS_ROOT) candidates.push(process.env.DSH_HARNESS_ROOT);
  let dir = root;
  for (let i = 0; i < 5; i += 1) {
    candidates.push(join(dir, 'deepseek-harness'));
    const up = resolve(dir, '..');
    if (up === dir) break;
    dir = up;
  }
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'packages', 'client', 'ui-primitives', 'package.json'))) return candidate;
  }
  return undefined;
}

const harness = findHarnessRoot();
let tmpDir;

function withClientPaths(baseCfg) {
  if (!harness) return baseCfg;
  const paths = {};

  const localReact = join(root, 'node_modules', '@types', 'react', 'index.d.ts');
  if (existsSync(localReact)) paths['react'] = [localReact];
  for (const [dirName, pkgName] of CLIENT_PKGS) {
    const pkgDir = join(harness, 'packages', 'client', dirName);
    const typesEntry = join(pkgDir, 'lib', 'types', 'index.d.ts');
    if (existsSync(typesEntry)) {

      paths[pkgName] = [typesEntry];
      paths[`${pkgName}/*`] = [join(pkgDir, 'lib', 'types', '*')];
    }
  }
  if (Object.keys(paths).length === 0) return baseCfg;

  tmpDir = mkdtempSync(join(tmpdir(), 'dss-tsconfig-'));
  const out = join(tmpDir, 'tsconfig.typecheck.json');
  writeFileSync(out, JSON.stringify({
    extends: baseCfg,
    compilerOptions: { paths, typeRoots: [join(root, 'node_modules', '@types')] },
  }, null, 2));
  return out;
}

for (const cfg of ["tsconfig.json", "tsconfig.client.json"]) {
  console.log(`[typecheck] ${cfg}`);
  const needsTypes = declaredTypes(root + "/" + cfg).length > 0;
  const args = needsTypes ? typeRootsArgs : [];
  const baseCfg = resolve(root, cfg);
  const effectiveCfg = cfg === "tsconfig.client.json" ? withClientPaths(baseCfg) : baseCfg;
  const r = spawnSync(process.execPath, [tscJs, "-p", effectiveCfg, "--noEmit", ...args], { stdio: "inherit" });
  if (r.status !== 0) {
    console.error(`[typecheck] 失败：${cfg}`);
    failed = true;
  }
}
if (!harness) {
  console.warn("[typecheck] 警告：未定位到 harness，@deepseek-ai/dsh-client-ui-primitives 类型无法解析");
}
if (tmpDir) { try { rmSync(tmpDir, { recursive: true, force: true }); } catch {} }
process.exit(failed ? 1 : 0);
