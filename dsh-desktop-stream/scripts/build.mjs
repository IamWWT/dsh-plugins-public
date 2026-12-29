#!/usr/bin/env node

import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { readFileSync, existsSync, statSync, writeFileSync, mkdirSync } from 'node:fs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const noTypecheck = process.argv.includes('--no-typecheck')
const pkg = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'))
const pluginId = pkg.name
const pkgVersion = pkg.version

function loadTool(name) {
  const anchors = [`${here}/x.js`, `${root}/x.js`]
  const extra = process.env.DSH_PLUGIN_TOOLS_DIR
  if (extra) anchors.push(`${extra}/x.js`, `${extra}/node_modules/x.js`)
  for (const anchor of anchors) {
    try {
      return createRequire(anchor)(name)
    } catch {

    }
  }
  throw new Error(`找不到 ${name}：先 pnpm install，或设 DSH_PLUGIN_TOOLS_DIR 指向含该依赖的 node_modules`)
}

async function main() {
  const esbuild = loadTool('esbuild')
  mkdirSync(`${root}/lib`, { recursive: true })

  await esbuild.build({
    entryPoints: [`${root}/src/index.ts`],
    outfile: `${root}/lib/index.js`,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    charset: 'utf8',
    external: ['node:*', '@deepseek-ai/*'],
    logLevel: 'warning',
  })

  const PLATFORM_MODULES = [
    'react',
    'react/jsx-runtime',
    'react-dom',
    'react-dom/client',
    '@deepseek-ai/cordis',
    '@deepseek-ai/dsh-client-store',
    '@deepseek-ai/dsh-client-ui-slots',
    '@deepseek-ai/dsh-client-ui-primitives',
    '@deepseek-ai/dsh-client-ui-dockkit',
  ]
  const client = await esbuild.build({
    entryPoints: [`${root}/src/client/entry.ts`],
    bundle: true,
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    charset: 'utf8',
    jsx: 'automatic',
    external: [...PLATFORM_MODULES, '@deepseek-ai/*'],
    write: false,
    logLevel: 'warning',
  })
  const code = client.outputFiles[0].text
  const wrapped = `window.__ModuleLoader__.load({\n`
    + `  id: ${JSON.stringify(pluginId)},\n`
    + `  factory: function (require) {\n`
    + `    var module = { exports: {} };\n`
    + `    var exports = module.exports;\n`
    + `${code}\n`
    + `    return module.exports;\n`
    + `  },\n`
    + `});\n`
  writeFileSync(`${root}/lib/client.js`, wrapped)

  const stripFile = (file) => {
    const result = esbuild.transformSync(readFileSync(file, 'utf8'), {
      minifyWhitespace: true,
      legalComments: 'none',
      format: 'esm',
      target: 'es2022',
      loader: 'js',
    })
    writeFileSync(file, result.code)
  }

  for (const file of [`${root}/lib/index.js`, `${root}/lib/client.js`]) {
    if (!existsSync(file) || statSync(file).size === 0) throw new Error(`产物门禁失败：${file} 缺失或为空`)
  }
  for (const file of [`${root}/lib/index.js`, `${root}/lib/client.js`]) stripFile(file)
  const hostSrc = readFileSync(`${root}/lib/index.js`, 'utf8')
  for (const key of ['VERSION', 'name', 'inject', 'apply', 'Config']) {
    if (!new RegExp(`\\b${key}\\b`).test(hostSrc)) throw new Error(`产物门禁失败：lib/index.js 未见关键导出 ${key}`)
  }

  if (!hostSrc.includes('"webServer"')) throw new Error('产物门禁失败：lib/index.js 的 inject 未包含 webServer')
  if (hostSrc.includes('"connection"')) throw new Error('产物门禁失败：lib/index.js 的 inject 不应再包含 connection（鉴权已改为 webServer auth）')
  const clientBody = readFileSync(`${root}/lib/client.js`, 'utf8')
  if (!clientBody.includes(pluginId)) throw new Error(`产物门禁失败：lib/client.js 未包含插件 id "${pluginId}"`)
  if (!clientBody.includes('__ModuleLoader__')) throw new Error('产物门禁失败：lib/client.js 未包含 __ModuleLoader__ 注册约定')
  for (const slot of ['main', 'sidebar.panellist.actions', 'shell.overlay', 'plugins.bundle.config']) {
    if (!clientBody.includes(slot)) throw new Error(`产物门禁失败：lib/client.js 未包含插槽 "${slot}"（入口未接线）`)
  }

  if (clientBody.includes("'sidebar.panellist'") || clientBody.includes('"sidebar.panellist"')) {
    throw new Error('产物门禁失败：lib/client.js 仍注册 sidebar.panellist（一级入口应已收进「更多」菜单）')
  }
  if (clientBody.includes('sidebar.footer.action')) {
    throw new Error('产物门禁失败：lib/client.js 仍注册 sidebar.footer.action（入口应已迁到「更多」菜单）')
  }
  if (!clientBody.includes('dsh-client-ui-primitives')) {
    throw new Error('产物门禁失败：lib/client.js 未见 @deepseek-ai/dsh-client-ui-primitives 的 require（MenuItemButton 未接线）')
  }

  if (!/inject\s*=\s*\[[^\]]*"layout"/.test(clientBody)) {
    throw new Error('产物门禁失败：lib/client.js 的 inject 未声明 layout（「更多」里点开远程桌面依赖它）')
  }

  for (const marker of ['noVNC requires a secure context', 'noVNC_mouse_capture_elem']) {
    if (!clientBody.includes(marker)) throw new Error(`产物门禁失败：lib/client.js 未见 noVNC 标记 "${marker}"（vendor 未内联）`)
  }
  if (/^\s*(import|export)\s/m.test(code)) {
    throw new Error('产物门禁失败：client bundle 含顶层 import/export（DSH 以 classic <script> 拼接，必须自包含）')
  }
  const vm = await import('node:vm')
  for (const file of [`${root}/lib/index.js`, `${root}/lib/client.js`]) {
    const result = spawnSync(process.execPath, ['--check', file], { stdio: 'ignore' })
    if (result.status !== 0) throw new Error(`产物门禁失败：node --check 未通过 ${file}`)
  }
  try {

    new vm.Script(readFileSync(`${root}/lib/client.js`, 'utf8'), { filename: 'lib/client.js' })
  } catch (error) {
    throw new Error(`产物门禁失败：lib/client.js 无法按 classic script 解析（${error instanceof Error ? error.message : String(error)}）`)
  }

  const clientExport = pkg.exports?.['./client']
  if (typeof clientExport !== 'string' || clientExport.endsWith('.mjs') || !existsSync(resolve(root, clientExport))) {
    throw new Error(`产物门禁失败：exports["./client"] 必须指向存在的构建产物（当前 ${String(clientExport)}）`)
  }
  console.log(`[build] ${pluginId}：lib/index.js(${statSync(`${root}/lib/index.js`).size}B) + lib/client.js(${statSync(`${root}/lib/client.js`).size}B) 通过产物门禁`)

  const indexSrc = readFileSync(`${root}/src/index.ts`, 'utf8')
  const escaped = pkgVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (!new RegExp(`export const VERSION\\s*=\\s*["']${escaped}["']`).test(indexSrc)) {
    throw new Error(`版本门禁失败：src/index.ts 未声明 VERSION = "${pkgVersion}"（package.json = ${pkgVersion}）`)
  }
  if (!hostSrc.includes(pkgVersion)) throw new Error(`版本门禁失败：lib/index.js 未包含版本 ${pkgVersion}（改了源码没重新 bundle？）`)
  console.log(`[build] 版本门禁通过：${pluginId}@${pkgVersion}`)

  if (!noTypecheck) {
    const result = spawnSync(process.execPath, [`${root}/scripts/typecheck.mjs`], { stdio: 'inherit' })
    if (result.status !== 0) throw new Error('typecheck 未通过')
  }
}

main().catch((error) => {
  console.error('[build] 失败：', error.message || error)
  process.exit(1)
})
