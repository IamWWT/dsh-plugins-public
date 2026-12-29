import { build } from 'esbuild'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '.')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const pluginId = pkg.name

await mkdir(resolve(root, 'dist'), { recursive: true })

await build({
  bundle: true,
  sourcemap: false,
  target: 'es2022',
  logLevel: 'info',
  entryPoints: [resolve(root, 'src/host/index.ts')],
  format: 'esm',
  platform: 'node',
  external: ['node:*', '@deepseek-ai/*'],
  outfile: resolve(root, 'dist/index.js'),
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

const client = await build({
  bundle: true,
  sourcemap: false,
  target: 'es2022',
  logLevel: 'info',
  entryPoints: [resolve(root, 'src/client/entry.ts')],
  format: 'cjs',
  platform: 'browser',
  jsx: 'automatic',
  loader: { '.webp': 'dataurl' },
  external: [...PLATFORM_MODULES, '@deepseek-ai/*'],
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
await writeFile(resolve(root, 'dist/client.js'), wrapped)

const hostSrc = await readFile(resolve(root, 'dist/index.js'), 'utf8')
for (const key of ['VERSION', 'name', 'apply']) {
  if (!new RegExp(`\\b${key}\\b`).test(hostSrc)) {
    throw new Error(`产物门禁失败：dist/index.js 未见关键导出 ${key}`)
  }
}
const clientSrc = await readFile(resolve(root, 'dist/client.js'), 'utf8')
if (!clientSrc.includes(pluginId)) throw new Error(`产物门禁失败：dist/client.js 未包含插件 id "${pluginId}"`)
if (!clientSrc.includes('__ModuleLoader__')) throw new Error('产物门禁失败：dist/client.js 未包含 __ModuleLoader__ 注册约定')
if (/^\s*(import|export)\s/m.test(code)) {
  throw new Error('产物门禁失败：dist/client.js 含顶层 import/export（DSH 以 classic <script> 拼接，必须自包含）')
}
if (!clientSrc.includes(`"${pkg.version}"`)) {
  throw new Error(`产物门禁失败：dist/client.js 未包含 package.json 版本 "${pkg.version}"（版本五处同步之一）`)
}

console.log(`build done → dist/index.js + dist/client.js（${pluginId}@${pkg.version}）`)
