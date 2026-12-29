#!/usr/bin/env node
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire as cr } from 'node:module'
const require = cr(import.meta.url)

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
function loadTool(name) {
  const anchors = [resolve(root, 'x.js'), resolve(root, 'node_modules', 'x.js')]
  if (process.env.DSH_PLUGIN_TOOLS_DIR) {
    const d = process.env.DSH_PLUGIN_TOOLS_DIR
    anchors.push(resolve(d, 'x.js'), resolve(d, 'node_modules', 'x.js'))
  }
  anchors.push(resolve(root, '..', 'dsh-read-guard', 'node_modules', 'x.js'))
  for (const a of anchors) {
    try { return createRequire(a)(name) } catch {}
  }
  throw new Error(`找不到 ${name}：先在本目录 npm install，或设 DSH_PLUGIN_TOOLS_DIR`)
}

const ts = loadTool('typescript')
const config = ts.readConfigFile(resolve(root, 'tsconfig.json'), ts.sys.readFile)

function typeRoots() {
  const dirs = [resolve(root, 'node_modules', '@types')]
  if (process.env.DSH_PLUGIN_TOOLS_DIR) dirs.push(resolve(process.env.DSH_PLUGIN_TOOLS_DIR, '@types'), resolve(process.env.DSH_PLUGIN_TOOLS_DIR, 'node_modules', '@types'))
  dirs.push(resolve(root, '..', 'dsh-read-guard', 'node_modules', '@types'))
  return dirs.filter((d) => { try { return require('node:fs').existsSync(d) } catch { return false } })
}

const merged = { ...config.config, compilerOptions: { ...(config.config.compilerOptions ?? {}), typeRoots: typeRoots() } }
const parsed = ts.parseJsonConfigFileContent(merged, ts.sys, root)
const program = ts.createProgram(parsed.fileNames, parsed.options)
const diags = ts.getPreEmitDiagnostics(program)
if (diags.length > 0) {
  const host = {
    getCanonicalFileName: (f) => f,
    getCurrentDirectory: () => root,
    getNewLine: () => '\n',
  }
  console.error(ts.formatDiagnosticsWithColorAndContext(diags, host))
  process.exit(1)
}
console.log(`typecheck: 0 错误（${parsed.fileNames.length} 个文件）`)
