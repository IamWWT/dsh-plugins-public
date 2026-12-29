#!/usr/bin/env node
import { createRequire } from 'node:module'
import { chmodSync, existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const typecheck = process.argv.includes('--typecheck')

function loadTool(name) {
  const anchors = [join(root, 'x.js'), join(root, '../dsh-notify-alert/x.js'), join(root, '../dsh-decision-engine/x.js')]
  const extra = process.env.DSH_PLUGIN_TOOLS_DIR
  if (extra) anchors.push(join(extra, 'x.js'), join(extra, 'node_modules/x.js'))
  for (const a of anchors) {
    try {
      return createRequire(a)(name)
    } catch {
    }
  }
  throw new Error(`找不到构建工具 ${name}：请在本目录 npm i -D ${name}，或设置 DSH_PLUGIN_TOOLS_DIR`)
}

function toolBin(name) {
  const extra = process.env.DSH_PLUGIN_TOOLS_DIR
  const cands = [
    join(root, 'node_modules', '.bin', name),
    join(root, '../dsh-notify-alert/node_modules', '.bin', name),
  ]
  if (extra) cands.push(join(extra, 'node_modules', '.bin', name), join(extra, '.bin', name))
  const hit = cands.find((p) => existsSync(p))
  if (!hit) throw new Error(`找不到 ${name} 可执行文件`)
  return hit
}

const esbuild = loadTool('esbuild')

const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  charset: 'utf8',
  sourcemap: false,
  logLevel: 'warning',
  external: ['node:*', '@deepseek-ai/*'],
}

await esbuild.build({
  ...common,
  entryPoints: [join(root, 'src/index.ts')],
  outfile: join(root, 'lib/index.js'),
})

await esbuild.build({
  ...common,
  entryPoints: [join(root, 'src/cli.ts')],
  outfile: join(root, 'lib/cli.js'),
  banner: { js: '#!/usr/bin/env node' },
})

await esbuild.build({
  ...common,
  entryPoints: [join(root, 'src/core/exports.ts')],
  outfile: join(root, 'lib/core.js'),
})

chmodSync(join(root, 'lib/cli.js'), 0o755)

const fail = (msg) => {
  console.error(`构建门禁失败：${msg}`)
  process.exit(1)
}
for (const f of ['index.js', 'cli.js', 'core.js']) {
  const p = join(root, 'lib', f)
  if (!existsSync(p)) fail(`缺产物 lib/${f}`)
  if (statSync(p).size < 200) fail(`产物过小 lib/${f}`)
}

const indexJs = readFileSync(join(root, 'lib/index.js'), 'utf8')
for (const sig of ['name', 'inject', 'apply', 'VERSION']) {
  if (!new RegExp(`export\\s*{[^}]*\\b${sig}\\b`, 's').test(indexJs) && !indexJs.includes(`${sig} =`)) {
    fail(`lib/index.js 缺导出 ${sig}`)
  }
}
if (!indexJs.includes(`"${pkg.version}"`) && !indexJs.includes(`'${pkg.version}'`)) {
  fail(`VERSION 与 package.json 不一致（期望 ${pkg.version}）`)
}

const cliJs = readFileSync(join(root, 'lib/cli.js'), 'utf8')
if (!cliJs.startsWith('#!/usr/bin/env node')) fail('lib/cli.js 首行不是 shebang')
for (const cmd of ['init', 'load', 'list', 'search', 'get', 'links', 'lint', 'write-check', 'root', 'status', 'forget', 'restore', 'drop']) {
  if (!cliJs.includes(`'${cmd}'`) && !cliJs.includes(`"${cmd}"`)) fail(`lib/cli.js 缺子命令 ${cmd}`)
}

const coreJs = readFileSync(join(root, 'lib/core.js'), 'utf8')
for (const fn of [
  'buildIndex',
  'searchVault',
  'loadCards',
  'writeCheck',
  'recordDrop',
  'dropStats',
  'lintVault',
  'linksOf',
  'initVault',
  'forgetDoc',
  'restoreDoc',
  'buildStatus',
]) {
  if (!coreJs.includes(fn)) fail(`lib/core.js 缺导出 ${fn}`)
}

for (const f of ['index.js', 'cli.js', 'core.js']) {
  const text = readFileSync(join(root, 'lib', f), 'utf8')
  for (const banned of ['engivault-install', 'engivault-refresh', 'evault-config', 'systemctl', 'systemd', 'DSH_KB_EVAULT_']) {
    if (text.includes(banned)) fail(`lib/${f} 仍含越界标记 ${banned}（EngiVault 运维应已移出本插件）`)
  }
}
if ((pkg.files ?? []).includes('runtime/')) fail('package.json files 仍包含 runtime/（已删，不应随包分发）')

if (typecheck) {
  const tsc = toolBin('tsc')
  const run = spawnSync(tsc, ['--noEmit', '-p', join(root, 'tsconfig.json')], { stdio: 'inherit', cwd: root })
  if (run.status !== 0) fail('tsc 类型检查未通过')
}

console.log(`dsh-kb ${pkg.version} 构建完成：lib/index.js · lib/cli.js · lib/core.js`)
