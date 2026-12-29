#!/usr/bin/env node
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, statSync } from 'node:fs'

const root = dirname(fileURLToPath(import.meta.url))
const noTypecheck = process.argv.includes('--no-typecheck')

function loadTool(name) {
  const anchors = [root + '/x.js', root + '/node_modules/x.js']
  const extra = process.env.DSH_PLUGIN_TOOLS_DIR
  if (extra) anchors.push(extra + '/x.js', extra + '/node_modules/x.js')
  anchors.push(resolve(root, '..', 'dsh-agent-browser', 'node_modules', 'x.js'))
  for (const anchor of anchors) {
    try {
      return createRequire(anchor)(name)
    } catch {
    }
  }
  throw new Error(`找不到 ${name}：先在本目录 npm install，或设 DSH_PLUGIN_TOOLS_DIR 指向含该依赖的 node_modules`)
}

function mustInclude(code, needle, label) {
  if (!code.includes(needle)) throw new Error(`门禁失败：产物缺少 ${label}（找不到 ${JSON.stringify(needle)}）`)
}

async function main() {
  const esbuild = loadTool('esbuild')
  mkdirSync(resolve(root, 'lib'), { recursive: true })

  await esbuild.build({
    entryPoints: [resolve(root, 'src/index.ts')],
    outfile: resolve(root, 'lib/index.js'),
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    charset: 'utf8',
    external: ['node:*', '@deepseek-ai/*'],
  })

  const outfile = resolve(root, 'lib/index.js')
  if (statSync(outfile).size === 0) throw new Error('门禁失败：lib/index.js 为空')

  const code = readFileSync(outfile, 'utf8')
  for (const [needle, label] of [
    ['name = "dsh-read-guard"', '导出 name'],
    ['inject = ["tools"]', '导出 inject'],
    ['function apply', '导出 apply'],
    ['function judge', '导出 judge'],
    ['function judgePath', '导出 judgePath'],
    ['tools.guard', '守卫注册调用'],
  ]) mustInclude(code, needle, label)

  if (code.includes('__ModuleLoader__')) throw new Error('门禁失败：Host 产物含 client 痕迹（构建串包）')

  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
  if (!code.includes(pkg.name)) throw new Error(`门禁失败：产物未含插件 id ${pkg.name}`)
  if (!Array.isArray(pkg.files) || !pkg.files.includes('lib/')) throw new Error('门禁失败：package.json files 未包含 lib/')

  if (!noTypecheck) {
    const check = spawnSync(process.execPath, [resolve(root, 'scripts/typecheck.mjs')], { stdio: 'inherit' })
    if (check.status !== 0) throw new Error('类型检查未通过')
  }

  console.log(`[build] ${pkg.name}@${pkg.version} → lib/index.js（${statSync(outfile).size} 字节），门禁通过`)
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
