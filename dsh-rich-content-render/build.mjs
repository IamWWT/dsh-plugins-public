import { build } from 'esbuild'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import zlib from 'node:zlib'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '.')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const pluginId = pkg.name
const chunkFileName = 'client.rich-content.js'
const chunkId = `${pluginId}/${chunkFileName}`

await mkdir(resolve(root, 'dist'), { recursive: true })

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

function wrapFactory(id, code) {
  return `window.__ModuleLoader__.load({\n`
    + `  id: ${JSON.stringify(id)},\n`
    + `  factory: function (require) {\n`
    + `    var module = { exports: {} };\n`
    + `    var exports = module.exports;\n`
    + `    var __dshRequireAsync = function (specifier) { return require.async(specifier); };\n`
    + `${code}\n`
    + `    return module.exports;\n`
    + `  },\n`
    + `});\n`
}

function assertClassicScript(label, source) {
  if (/^\s*(import|export)\s/m.test(source)) {
    throw new Error(`产物门禁失败：${label} 含顶层 import/export（DSH 以 classic <script> 拼接，必须自包含）`)
  }
  try {
    new vm.Script(source, { filename: label })
  } catch (error) {
    throw new Error(`产物门禁失败：${label} 语法不合法（${String(error)}）`)
  }
}

const constants = await readFile(resolve(root, 'src/shared/constants.ts'), 'utf8')
const versionMatch = /export const VERSION = '([^']+)'/.exec(constants)
if (versionMatch === null) throw new Error('产物门禁失败：src/shared/constants.ts 找不到 VERSION 常量')
if (versionMatch[1] !== pkg.version) {
  throw new Error(`产物门禁失败：源码 VERSION ${versionMatch[1]} ≠ package.json ${pkg.version}（版本单一事实源）`)
}

await build({
  bundle: true,
  sourcemap: false,
  target: 'es2022',
  logLevel: 'info',
  charset: 'utf8',
  entryPoints: [resolve(root, 'src/host/index.ts')],
  format: 'esm',
  platform: 'node',
  external: ['node:*', '@deepseek-ai/*'],
  outfile: resolve(root, 'dist/index.js'),
})

const client = await build({
  bundle: true,
  sourcemap: false,
  target: 'es2022',
  logLevel: 'info',
  charset: 'utf8',
  minify: true,
  entryPoints: [resolve(root, 'src/client/entry.ts')],
  format: 'cjs',
  platform: 'browser',
  external: [...PLATFORM_MODULES, '@deepseek-ai/*'],
  write: false,
  define: { 'process.env.NODE_ENV': '"production"', __CHUNK_SPECIFIER__: JSON.stringify(`./${chunkFileName}`) },
})
const clientCode = client.outputFiles[0].text
await writeFile(resolve(root, 'dist/client.js'), wrapFactory(pluginId, clientCode))

const mermaidPkg = JSON.parse(readFileSync(resolve(root, 'node_modules/mermaid/package.json'), 'utf8'))
const chunk = await build({
  bundle: true,
  sourcemap: false,
  target: 'es2022',
  logLevel: 'warning',
  charset: 'utf8',
  minify: true,
  entryPoints: [resolve(root, 'src/chunk/rich-content.ts')],
  format: 'cjs',
  platform: 'browser',
  external: [...PLATFORM_MODULES, '@deepseek-ai/*'],
  write: false,
  define: {
    'process.env.NODE_ENV': '"production"',
    __MERMAID_VERSION__: JSON.stringify(mermaidPkg.version),
  },
})
const chunkCode = chunk.outputFiles[0].text
const chunkSource = wrapFactory(chunkId, chunkCode)
await writeFile(resolve(root, 'dist/' + chunkFileName), chunkSource)

const hostSource = await readFile(resolve(root, 'dist/index.js'), 'utf8')
for (const key of ['VERSION', 'name', 'apply']) {
  if (!new RegExp(`\\b${key}\\b`).test(hostSource)) {
    throw new Error(`产物门禁失败：dist/index.js 未见关键导出 ${key}`)
  }
}

const clientSource = await readFile(resolve(root, 'dist/client.js'), 'utf8')
if (!clientSource.includes('__ModuleLoader__')) throw new Error('产物门禁失败：dist/client.js 未包含 __ModuleLoader__ 注册约定')
if (!clientSource.includes(JSON.stringify(pluginId))) throw new Error(`产物门禁失败：dist/client.js 未包含插件 id "${pluginId}"`)
if (!clientSource.includes('require.async')) throw new Error('产物门禁失败：dist/client.js 未包含 require.async 转接（chunk 无法惰性加载）')
if (!clientSource.includes(`./${chunkFileName}`)) throw new Error(`产物门禁失败：dist/client.js 未引用 ./${chunkFileName}`)
if (!clientSource.includes(pkg.version)) throw new Error(`产物门禁失败：dist/client.js 未包含版本 "${pkg.version}"`)
if (!clientSource.includes('md-code-block')) throw new Error('产物门禁失败：dist/client.js 未包含宿主代码块钩子选择器')
assertClassicScript('dist/client.js', clientSource)

if (!chunkSource.includes(JSON.stringify(chunkId))) throw new Error(`产物门禁失败：chunk 未以 "${chunkId}" 注册`)
if (!chunkSource.includes(mermaidPkg.version)) throw new Error(`产物门禁失败：chunk 未包含 mermaid 版本 "${mermaidPkg.version}"`)
assertClassicScript(`dist/${chunkFileName}`, chunkSource)

const chunkBytes = Buffer.byteLength(chunkSource)
if (chunkBytes > 40 * 1024 * 1024) throw new Error(`产物门禁失败：chunk 超过 40MB（${chunkBytes}）`)
const external = /https?:\/\/[a-z0-9.-]+/gi
const offenders = new Set()
for (const source of [clientSource, chunkSource]) {
  for (const match of source.matchAll(external)) {
    const host = new URL(match[0]).host
    if (host === 'www.w3.org' || host === 'dsh.invalid' || host === 'localhost' || host === '127.0.0.1') continue
    offenders.add(host)
  }
}
const networkCall = /(?:fetch|importScripts|XMLHttpRequest)\(\s*['"`]https?:\/\//i
if (networkCall.test(clientSource) || networkCall.test(chunkSource)) {
  throw new Error('产物门禁失败：产物中存在运行时外网请求（离线约束）')
}
const gzipBytes = zlib.gzipSync(chunkSource).length
console.log(`build done → dist/index.js + dist/client.js + dist/${chunkFileName}`)
console.log(`  mermaid ${mermaidPkg.version}`)
console.log(`  ${pluginId}@${pkg.version}｜chunk ${(chunkBytes / 1024 / 1024).toFixed(2)}MB（gzip ${(gzipBytes / 1024 / 1024).toFixed(2)}MB）`)
if (offenders.size > 0) console.log(`  note：产出的第三方字符串里出现主机名 ${[...offenders].slice(0, 5).join(', ')}（静态字符串不构成请求）`)
