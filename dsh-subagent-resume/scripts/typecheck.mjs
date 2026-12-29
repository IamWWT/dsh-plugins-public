#!/usr/bin/env node
import { createRequire } from 'node:module'
import { existsSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

export const PROJECTS = ['tsconfig.json', 'tsconfig.client.json']

function tscJs(extra) {
  const anchors = [join(here, 'x.js'), join(root, 'x.js')]
  if (extra) anchors.push(join(extra, 'x.js'), join(extra, 'node_modules', 'x.js'))
  for (const anchor of anchors) {
    try {
      return createRequire(anchor).resolve('typescript/lib/tsc.js')
    } catch {}
  }
  if (extra) {
    for (const base of [extra, join(extra, 'node_modules')]) {
      const pnpm = join(base, '.pnpm')
      if (!existsSync(pnpm)) continue
      for (const entry of readdirSync(pnpm).filter(c => c.startsWith('typescript@')).sort().reverse()) {
        try {
          return createRequire(join(pnpm, entry, 'node_modules', 'x.js')).resolve('typescript/lib/tsc.js')
        } catch {}
      }
    }
  }
  throw new Error(
    '找不到 typescript：请在本目录 `npm i -D typescript`，或设 DSH_PLUGIN_TOOLS_DIR 指向含该依赖的 node_modules',
  )
}

export function runTypecheck(options = {}) {
  const cwd = options.cwd ?? root
  const projects = options.projects ?? PROJECTS
  const tsc = tscJs(process.env.DSH_PLUGIN_TOOLS_DIR)
  for (const project of projects) {
    const run = spawnSync(process.execPath, [tsc, '--noEmit', '-p', join(cwd, project)], { stdio: 'inherit', cwd })
    if (run.status !== 0) {
      if (typeof options.onFail === 'function') options.onFail(project)
      return false
    }
  }
  return true
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const quiet = process.argv.includes('--quiet')
  let ok = false
  try {
    ok = runTypecheck()
  } catch (error) {
    console.error(`[typecheck] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
  if (!ok) process.exit(1)
  if (!quiet) console.log(`[typecheck] 通过：${PROJECTS.join(' + ')}（tsc --noEmit）`)
}
