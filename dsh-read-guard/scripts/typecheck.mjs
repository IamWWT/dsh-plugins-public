#!/usr/bin/env node
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

const bases = [root, root + '/node_modules']
if (process.env.DSH_PLUGIN_TOOLS_DIR) {
  bases.push(process.env.DSH_PLUGIN_TOOLS_DIR, process.env.DSH_PLUGIN_TOOLS_DIR + '/node_modules')
}
bases.push(resolve(root, '..', 'dsh-remote-files', 'node_modules'))

let tscJs = null
for (const base of bases) {
  try {
    tscJs = createRequire(base + '/x.js').resolve('typescript/lib/tsc.js')
    if (existsSync(tscJs)) break
    tscJs = null
  } catch {
    tscJs = null
  }
}
if (tscJs === null) {
  console.error('找不到 typescript：先在本目录 npm install，或设 DSH_PLUGIN_TOOLS_DIR 指向含 typescript 的 node_modules')
  process.exit(1)
}

let failed = false
for (const cfg of ['tsconfig.json', 'tsconfig.client.json']) {
  if (!existsSync(resolve(root, cfg))) continue
  console.log(`[typecheck] ${cfg}`)
  const result = spawnSync(process.execPath, [tscJs, '-p', resolve(root, cfg), '--noEmit'], { stdio: 'inherit' })
  if (result.status !== 0) {
    console.error(`[typecheck] 失败：${cfg}`)
    failed = true
  }
}
process.exit(failed ? 1 : 0)
