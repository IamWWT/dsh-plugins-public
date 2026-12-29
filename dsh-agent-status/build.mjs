#!/usr/bin/env node
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'

const here = dirname(fileURLToPath(import.meta.url))
const root = here
const noTypecheck = process.argv.includes('--no-typecheck')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const pluginId = pkg.name
const pkgVersion = pkg.version

function loadTool(name) {
  const anchors = [root + '/x.js', root + '/node_modules/x.js']
  const extra = process.env.DSH_PLUGIN_TOOLS_DIR
  if (extra) anchors.push(extra + '/x.js', extra + '/node_modules/x.js')
  anchors.push(resolve(root, '..', 'dsh-remote-files', 'node_modules', 'x.js'))
  for (const anchor of anchors) {
    try {
      return createRequire(anchor)(name)
    } catch {
    }
  }
  throw new Error(`找不到 ${name}：先在本目录 npm install，或设 DSH_PLUGIN_TOOLS_DIR 指向含该依赖的 node_modules`)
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

  const client = await esbuild.build({
    entryPoints: [resolve(root, 'src/client/entry.ts')],
    bundle: true,
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    charset: 'utf8',
    jsx: 'automatic',
    external: ['react', 'react/jsx-runtime'],
    write: false,
  })
  const code = client.outputFiles[0].text
  const wrapped =
    `window.__ModuleLoader__.load({\n`
    + `  id: ${JSON.stringify(pluginId)},\n`
    + `  factory: function (require) {\n`
    + `    var module = { exports: {} };\n`
    + `    var exports = module.exports;\n`
    + `${code}\n`
    + `    return module.exports;\n`
    + `  },\n`
    + `});\n`
  writeFileSync(resolve(root, 'lib/client.js'), wrapped)

  const hostPath = resolve(root, 'lib/index.js')
  const clientPath = resolve(root, 'lib/client.js')
  for (const file of [hostPath, clientPath]) {
    if (!existsSync(file) || statSync(file).size === 0) {
      throw new Error(`产物门禁失败：${file} 缺失或为空`)
    }
  }
  const hostSrc = readFileSync(hostPath, 'utf8')
  for (const key of ['VERSION', 'name', 'inject', 'apply']) {
    if (!new RegExp(`\\b${key}\\b`).test(hostSrc)) {
      throw new Error(`产物门禁失败：lib/index.js 未见关键导出 ${key}`)
    }
  }
  const clientBody = readFileSync(clientPath, 'utf8')
  if (!clientBody.includes(pluginId)) {
    throw new Error(`产物门禁失败：lib/client.js 未包含插件 id "${pluginId}"`)
  }
  if (!clientBody.includes('__ModuleLoader__')) {
    throw new Error('产物门禁失败：lib/client.js 未包含 __ModuleLoader__ 注册约定')
  }
  for (const marker of [
    'sidebar.right.pane.tab', 'sidebarRight', 'agent-status', '/api/agent-status.state',

    'conversation.session.panel.section', 'conversation.session.panel.section.actions',
    'sessionPanelActivities', 'agent-overview',
  ]) {
    if (!clientBody.includes(marker)) {
      throw new Error(`产物门禁失败：lib/client.js 未包含「${marker}」（页签/轮询未接线）`)
    }
  }
  if (/^\s*(import|export)\s/m.test(code)) {
    throw new Error('产物门禁失败：lib/client.js 含顶层 import/export（DSH 以 classic <script> 拼接，必须自包含 IIFE）')
  }

  for (const banned of ['playwright', 'browser-use-skill', 'bsk']) {
    for (const [label, body] of [['lib/index.js', hostSrc], ['lib/client.js', clientBody]]) {
      if (new RegExp(`(require\\(|from |import\\()?["'][^"']*${banned}[^"']*["']`).test(body)) {
        throw new Error(`依赖门禁失败：${label} 引用了被禁依赖（${banned}）`)
      }
    }
  }

  const vm = await import('node:vm')
  for (const file of [hostPath, clientPath]) {
    const check = spawnSync(process.execPath, ['--check', file], { stdio: 'ignore' })
    if (check.status !== 0) throw new Error(`产物门禁失败：node --check 未通过 ${file}`)
  }
  try {
    new vm.Script(readFileSync(clientPath, 'utf8'), { filename: 'lib/client.js' })
  } catch (error) {
    throw new Error(`产物门禁失败：lib/client.js 无法按 classic script 解析（${error instanceof Error ? error.message : String(error)}）`)
  }
  console.log(`[build] ${pluginId}：lib/index.js + lib/client.js 生成并通过产物门禁`)

  const indexSrc = readFileSync(resolve(root, 'src/index.ts'), 'utf8')
  const escaped = pkgVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (!new RegExp(`export const VERSION\\s*=\\s*["']${escaped}["']`).test(indexSrc)) {
    throw new Error(
      `版本门禁失败：src/index.ts 未声明 VERSION = "${pkgVersion}"（package.json = ${pkgVersion}）。`
      + '版本以 package.json 为单一事实源，改版本必须同步 src/index.ts 与 src/shared/constants.ts 的 VERSION。',
    )
  }
  const constantsSrc = readFileSync(resolve(root, 'src/shared/constants.ts'), 'utf8')
  if (!new RegExp(`VERSION\\s*=\\s*['"]${escaped}['"]`).test(constantsSrc)) {
    throw new Error(`版本门禁失败：src/shared/constants.ts 的 VERSION 与 package.json（${pkgVersion}）不一致`)
  }
  if (!hostSrc.includes(pkgVersion)) {
    throw new Error(`版本门禁失败：lib/index.js 未包含版本 ${pkgVersion}（改了源码没重新 bundle？）`)
  }
  console.log(`[build] 版本门禁通过：${pluginId}@${pkgVersion}`)

  const TOOL_NAME_PATTERN = /^[a-zA-Z0-9_-]+$/
  const toolNamesBlock = constantsSrc.match(/export const TOOL_NAMES\s*=\s*\{([\s\S]*?)\n\}/)
  if (toolNamesBlock === null) {
    throw new Error('工具名门禁失败：src/shared/constants.ts 里找不到 export const TOOL_NAMES = {…} 块')
  }
  const toolNames = [...toolNamesBlock[1].matchAll(/(['"])([^'"]+)\1/g)].map(match => match[2])
  if (toolNames.length === 0) {
    throw new Error('工具名门禁失败：TOOL_NAMES 里一个工具名都没解析出来')
  }
  for (const name of toolNames) {
    if (!TOOL_NAME_PATTERN.test(name)) {
      throw new Error(
        `工具名门禁失败：工具名 "${name}" 不匹配 ^[a-zA-Z0-9_-]+$（禁用点号/空格/中文）。`
        + '违规会导致宿主每轮工具清单被 DeepSeek API 判 400，会话直接卡死（CMP-插件开发规范 §2.9 事故 0003）。',
      )
    }
    if (!hostSrc.includes(name)) {
      throw new Error(`工具名门禁失败：TOOL_NAMES 里的 "${name}" 没有出现在 lib/index.js（改了源码没重新 bundle？）`)
    }
  }
  console.log(`[build] 工具名门禁通过：${toolNames.length} 个工具名全部匹配 ^[a-zA-Z0-9_-]+$`)

  if (!noTypecheck) {
    const result = spawnSync(process.execPath, [resolve(root, 'scripts/typecheck.mjs')], { stdio: 'inherit' })
    if (result.status !== 0) throw new Error('typecheck 未通过')
  }
}

main().catch((error) => {
  console.error('[build] 失败：', error instanceof Error ? error.message : error)
  process.exit(1)
})
