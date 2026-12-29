#!/usr/bin/env node
import { createRequire } from 'node:module'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import vm from 'node:vm'
import { runTypecheck } from './typecheck.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const typecheck = !process.argv.includes('--no-typecheck')

function loadTool(name) {
  const anchors = [join(here, 'x.js'), join(root, 'x.js')]
  const extra = process.env.DSH_PLUGIN_TOOLS_DIR
  if (extra) anchors.push(join(extra, 'x.js'), join(extra, 'node_modules', 'x.js'))
  for (const anchor of anchors) {
    try {
      return createRequire(anchor)(name)
    } catch {}
  }
  if (extra) {
    for (const base of [extra, join(extra, 'node_modules')]) {
      const pnpm = join(base, '.pnpm')
      if (!existsSync(pnpm)) continue
      for (const entry of readdirSync(pnpm).filter(c => c.startsWith(`${name}@`)).sort().reverse()) {
        try {
          return createRequire(join(pnpm, entry, 'node_modules', 'x.js'))(name)
        } catch {}
      }
    }
  }
  throw new Error(`找不到构建工具 ${name}：请在本目录 npm i -D ${name}，或设置 DSH_PLUGIN_TOOLS_DIR 指向含该依赖的 node_modules`)
}

const fail = (message) => {
  console.error(`构建门禁失败：${message}`)
  process.exit(1)
}

const esbuild = loadTool('esbuild')

await esbuild.build({
  entryPoints: [join(root, 'src/index.ts')],
  outfile: join(root, 'lib/index.js'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  charset: 'utf8',
  sourcemap: false,
  logLevel: 'warning',
  external: ['node:*', '@deepseek-ai/*'],
})

const client = await esbuild.build({
  entryPoints: [join(root, 'src/client/entry.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  charset: 'utf8',
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives'],
  write: false,
  logLevel: 'warning',
})
const clientCode = client.outputFiles[0].text
const wrapped = 'window.__ModuleLoader__.load({\n'
  + `  id: ${JSON.stringify(pkg.name)},\n`
  + '  factory: function (require) {\n'
  + '    var module = { exports: {} };\n'
  + '    var exports = module.exports;\n'
  + `${clientCode}\n`
  + '    return module.exports;\n'
  + '  },\n'
  + '});\n'
writeFileSync(join(root, 'lib/client.js'), wrapped)

const hostOut = join(root, 'lib/index.js')
const clientOut = join(root, 'lib/client.js')
for (const file of [hostOut, clientOut]) {
  if (!existsSync(file)) fail(`缺产物 ${file}`)
  if (statSync(file).size === 0) fail(`产物为空 ${file}`)
}

const hostCode = readFileSync(hostOut, 'utf8')
for (const signature of ['name', 'inject', 'apply', 'VERSION']) {
  if (!new RegExp(`export\\s*\\{[^}]*\\b${signature}\\b`, 's').test(hostCode) && !hostCode.includes(`${signature} =`)) {
    fail(`lib/index.js 缺导出 ${signature}`)
  }
}
if (!hostCode.includes(`"${pkg.version}"`) && !hostCode.includes(`'${pkg.version}'`)) {
  fail(`VERSION 与 package.json 不一致（期望 ${pkg.version}）`)
}
if (!/"inject"\s*:\s*\[[^\]]*"tools"/.test(hostCode) && !/inject\s*=\s*\[[^\]]*"tools"/.test(hostCode)) {
  fail('lib/index.js 的 inject 未包含 "tools"（工具注册面必须声明）')
}
const hostCheck = spawnSync(process.execPath, ['--check', hostOut], { stdio: 'ignore' })
if (hostCheck.status !== 0) fail('node --check 未通过 lib/index.js')

const clientCodeOut = readFileSync(clientOut, 'utf8')
if (!clientCodeOut.includes(pkg.name)) fail(`lib/client.js 未包含插件 id "${pkg.name}"`)
if (!clientCodeOut.includes('__ModuleLoader__')) fail('lib/client.js 未包含 __ModuleLoader__ 注册约定')
if (/^\s*(import|export)\s+[{*'"]/m.test(clientCodeOut)) {
  fail('lib/client.js 含顶层 import/export（DSH 以 classic <script> 拼接，必须自包含）')
}
try {
  new vm.Script(clientCodeOut, { filename: 'lib/client.js' })
} catch (error) {
  fail(`lib/client.js 不是合法的 classic script：${error instanceof Error ? error.message : String(error)}`)
}

const clientExport = pkg.exports?.['./client']
if (typeof clientExport !== 'string' || clientExport.endsWith('.mjs')) {
  fail(`exports["./client"] 必须是构建产物路径（当前 ${String(clientExport)}）`)
}
if (!existsSync(join(root, clientExport))) fail(`exports["./client"] 指向的文件不存在：${clientExport}`)

const indexSrc = readFileSync(join(root, 'src/index.ts'), 'utf8')
const escaped = pkg.version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
if (!new RegExp(`export const VERSION\\s*=\\s*['"]${escaped}['"]`).test(indexSrc)) {
  fail(`src/index.ts 未声明 VERSION = "${pkg.version}"（package.json = ${pkg.version}）`)
}

const TOOL_NAME = /^[a-zA-Z0-9_-]+$/
const toolNames = [...hostCode.matchAll(/name:\s*["']([a-z0-9_]+)["']/g)].map(m => m[1])
const expectedTool = 'subagent_resume'
if (!toolNames.includes(expectedTool)) fail(`产物里找不到工具名 ${expectedTool}（工具未接线？）`)
for (const toolName of new Set(toolNames.filter(n => n.includes('_') || n === expectedTool))) {
  if (!TOOL_NAME.test(toolName)) fail(`工具名 "${toolName}" 不匹配 ${TOOL_NAME}（DeepSeek API 会整单 400）`)
}

if (typecheck) {
  const ok = runTypecheck({ cwd: root, onFail: project => fail(`${project} 类型检查未通过`) })
  if (!ok) process.exit(1)
}

console.log(`[build] ${pkg.name}@${pkg.version}：lib/index.js + lib/client.js 生成并通过产物门禁（含工具名 ${expectedTool}）`)
