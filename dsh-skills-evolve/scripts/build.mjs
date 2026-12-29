#!/usr/bin/env node
import { createRequire } from 'node:module'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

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

const { build } = loadTool('esbuild')
const out = resolve(root, 'lib', 'index.js')

await build({
  entryPoints: [resolve(root, 'src/index.ts')],
  outfile: out,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['@deepseek-ai/*'],
  logLevel: 'warning',
})

if (!existsSync(out)) throw new Error('构建未产出 lib/index.js')
const mod = await import(pathToFileURL(out).href + `?t=${Date.now()}`)
for (const key of ['name', 'inject', 'apply']) {
  if (!(key in mod)) throw new Error(`lib/index.js 缺少导出：${key}`)
}
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
if (mod.name !== pkg.name) throw new Error(`导出 name(${mod.name}) 与包名(${pkg.name}) 不一致`)
if (readFileSync(out, 'utf8').includes('__ModuleLoader__')) throw new Error('产物含 client 痕迹：本插件只有 Host 面')
console.log(`built ${out}`)
