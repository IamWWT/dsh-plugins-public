#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { buildFallbackDirs, findTsc, findTypeRoots } from './paths.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

const CLIENT_PKGS = [
  ['ui-renderer', '@deepseek-ai/dsh-client-ui-renderer'],
  ['ui-primitives', '@deepseek-ai/dsh-client-ui-primitives'],
  ['ui-slots', '@deepseek-ai/dsh-client-ui-slots'],
  ['ui-layout', '@deepseek-ai/dsh-client-ui-layout'],
  ['ui-sidebar', '@deepseek-ai/dsh-client-ui-sidebar'],
  ['ui-sidebar-right', '@deepseek-ai/dsh-client-ui-sidebar-right'],
  ['ui-workspace', '@deepseek-ai/dsh-client-ui-workspace'],
  ['locale', '@deepseek-ai/dsh-client-locale'],
]

function findHarnessRoot() {
  const dirs = buildFallbackDirs({ importMetaUrl: import.meta.url })
  for (const d of dirs) {
    const guess = d.replace(/[\\/]node_modules[\\/]?$/, '')
    if (existsSync(join(guess, 'packages', 'client', 'ui-primitives', 'package.json'))) return guess
  }
  let dir = root
  for (let i = 0; i < 5; i += 1) {
    const cand = join(dir, 'deepseek-harness')
    if (existsSync(join(cand, 'packages', 'client', 'ui-primitives', 'package.json'))) return cand
    const up = resolve(dir, '..')
    if (up === dir) break
    dir = up
  }
  return undefined
}

const harness = findHarnessRoot()
const tsPath = findTsc(root, buildFallbackDirs({ importMetaUrl: import.meta.url }))
if (!tsPath) {
  console.error('[typecheck] 找不到 tsc（可设 DSH_HARNESS_ROOT，或把 deepseek-harness 放在同级目录）')
  process.exit(1)
}

let failed = false
let tmpDir

function withClientPaths(baseCfg) {
  if (!harness) return baseCfg
  const paths = {}
  const cordisTypes = join(harness, 'vendor', 'cordis', 'lib', 'types')
  if (existsSync(join(cordisTypes, 'index.d.ts'))) {
    paths['@deepseek-ai/cordis'] = [join(cordisTypes, 'index.d.ts')]
    paths['@deepseek-ai/cordis/*'] = [join(cordisTypes, '*')]
  }
  for (const [dirName, pkgName] of CLIENT_PKGS) {
    const pkgDir = join(harness, 'packages', 'client', dirName)
    const typesEntry = join(pkgDir, 'lib', 'types', 'index.d.ts')
    if (existsSync(typesEntry)) {
      paths[pkgName] = [typesEntry]
      paths[`${pkgName}/*`] = [join(pkgDir, 'lib', 'types', '*')]
    }
  }
  if (Object.keys(paths).length === 0) return baseCfg
  tmpDir = mkdtempSync(join(tmpdir(), 'wdock-tsconfig-'))
  const out = join(tmpDir, 'tsconfig.typecheck.json')
  writeFileSync(out, JSON.stringify({ extends: baseCfg, compilerOptions: { paths } }, null, 2))
  return out
}

const cfgPath = withClientPaths(join(root, 'tsconfig.json'))
const typeRoots = findTypeRoots(root, buildFallbackDirs({ importMetaUrl: import.meta.url }))
const args = ['-p', cfgPath, '--noEmit']
if (typeRoots.length > 0) args.push('--typeRoots', typeRoots.join(','))

const r = spawnSync(process.execPath, [tsPath, ...args], { encoding: 'utf-8', cwd: root })
if (r.status !== 0) {
  console.error(`[typecheck] 失败（exit ${r.status}）`)
  if (r.stdout) console.error(r.stdout)
  if (r.stderr) console.error(r.stderr)
  failed = true
} else {
  console.log(`[typecheck] 通过（0 错误）${harness ? `｜类型来自 harness: ${harness}` : '｜未定位 harness，使用本地 node_modules'}`)
}
if (!harness) {
  console.warn('[typecheck] 警告：未定位到 harness，@deepseek-ai/dsh-client-ui-* 类型可能来自 npm（可能陈旧）')
}

if (tmpDir) { try { rmSync(tmpDir, { recursive: true, force: true }) } catch { } }
process.exit(failed ? 1 : 0)
