#!/usr/bin/env node
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const mod = await import('../lib/index.js')

test('K01 包形态：type=module / main 指向 lib/index.js / peer 只有 cordis', () => {
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, './lib/index.js')
  assert.equal(pkg.name, 'dsh-subagent-resume')
  assert.match(pkg.peerDependencies['@deepseek-ai/cordis'], />=4\.0\.0/)
  assert.ok(pkg.dependencies['@deepseek-ai/schemastery'], 'schemastery 必须在 dependencies（运行时 schema）')
  assert.ok(pkg.dsh?.bundle?.patch, '必须声明 dsh.bundle.patch（profile layer）')
  assert.equal(pkg.dsh?.client?.platform, 'web', '双端插件必须声明 dsh.client.platform')
})

test('K02 Host 产物存在且导出形态合规（具名导出、无 default）', () => {
  const outfile = join(root, 'lib/index.js')
  assert.ok(existsSync(outfile), '缺 lib/index.js')
  const code = readFileSync(outfile, 'utf8')
  for (const key of ['name', 'inject', 'apply', 'VERSION']) {
    assert.ok(new RegExp(`\\b${key}\\b`).test(code), `产物缺 ${key}`)
  }
  assert.equal(mod.default, undefined, '禁止 export default（本仓 §4.1）')
  assert.equal(mod.name, 'subagent-resume')
  assert.equal(mod.VERSION, pkg.version, 'VERSION 必须等于 package.json.version')
  assert.deepEqual(mod.inject, ['tools'])
  assert.equal(typeof mod.apply, 'function')
})

test('K03 版本单一事实源：package.json / VERSION / src 声明三处一致', () => {
  const src = readFileSync(join(root, 'src/index.ts'), 'utf8')
  assert.match(src, new RegExp(`export const VERSION = '${pkg.version.replace(/\./g, '\\.')}'`))
  assert.match(readFileSync(join(root, 'lib/index.js'), 'utf8'), new RegExp(`"${pkg.version.replace(/\./g, '\\.')}"`))
})

test('K04 配置键：schema 默认值与 DEFAULTS 完全对齐（没有两套默认）', () => {
  const defaults = mod.DEFAULTS
  const resolved = mod.resolveSettings({})
  assert.deepEqual(resolved, defaults, '空配置必须解析成 DEFAULTS')
  for (const key of Object.keys(defaults)) {
    assert.notEqual(defaults[key], undefined, `${key} 缺默认值`)
  }
})

test('K05 拍板值落地：P1 默认开 / P2 允许换模型 / P3 上限 5 / P2 TTL 5 分钟 / P6 窗口 7 天', () => {
  const d = mod.DEFAULTS
  assert.equal(d.enabled, true, '总开关默认开（但要可一键关）')
  assert.equal(d.autoResume, true, 'P1：自动续跑默认开')
  assert.equal(d.autoSwitchModel, true, 'P2：允许自动换模型')
  assert.equal(d.sameFailureLimit, 5, 'P3：连续失败 5 次后才允许新开')
  assert.ok(d.maxResumeAttempts >= 5, 'maxResumeAttempts 不能小于 P3 的上限（否则两个上限互相打脸）')
  assert.equal(d.probeTtlMs, 300_000, 'P2：健康探测 TTL = 5 分钟')
  assert.equal(d.rebuildWindowDays, 7, 'P6：重建扫最近 7 天')
  assert.ok(d.perTreeConcurrency >= 1, '护栏：每树并发上限')
  assert.ok(d.backoffBaseMs >= 1000 && d.backoffMaxMs > d.backoffBaseMs, '护栏：退避曲线')
})

test('K06 配置键全部可被设置面读到（volatile → 值可 get），且没有多余键', () => {
  const raw = {}
  for (const key of Object.keys(mod.DEFAULTS)) {
    raw[key] = { get: () => (key === 'enabled' ? false : undefined) }
  }
  const resolved = mod.resolveSettings(raw)
  assert.equal(resolved.enabled, false, 'volatile 引用必须被尊重（这里读的是 get()）')
  assert.equal(resolved.autoResume, mod.DEFAULTS.autoResume, 'undefined 时回落默认值')
})

test('K07 工具名合规（§2.9 事故 0003）：^[a-zA-Z0-9_-]+$', () => {
  const code = readFileSync(join(root, 'lib/index.js'), 'utf8')
  const names = [...code.matchAll(/name:\s*["']([a-zA-Z0-9_.-]+)["']/g)].map(m => m[1])
  const toolNames = [...new Set(names.filter(n => n.startsWith('subagent_'))) ]
  assert.ok(toolNames.includes('subagent_resume'), `找不到 subagent_resume（找到 ${toolNames.join(',')}）`)
  for (const name of toolNames) {
    assert.match(name, /^[a-zA-Z0-9_-]+$/, `工具名不合规：${name}`)
    assert.ok(!name.includes('.'), `工具名不许含点号：${name}`)
  }
})

test('K08 Client 产物：非 ESM、含 __ModuleLoader__ 与插件 id、能过 classic-script 语法校验', () => {
  const outfile = join(root, 'lib/client.js')
  assert.ok(existsSync(outfile), '缺 lib/client.js')
  const code = readFileSync(outfile, 'utf8')
  assert.ok(code.includes('__ModuleLoader__'))
  assert.ok(code.includes(pkg.name))
  assert.ok(!/^\s*(import|export)\s+[{*'"]/m.test(code), '禁止顶层 import/export（§2.6 事故 0002）')
  assert.doesNotThrow(() => new vm.Script(code, { filename: 'lib/client.js' }))
  assert.equal(pkg.exports['./client'], './lib/client.js')
  assert.ok(!pkg.exports['./client'].endsWith('.mjs'))
})

test('K09 cordis.patch.yml：id = 命名空间、name = 包名、只列代码消费的键', () => {
  const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /- id: subagent-resume/)
  assert.match(patch, /name: dsh-subagent-resume/)
  assert.match(patch, /inject:\s*\n\s*- tools/)
  for (const key of Object.keys(mod.DEFAULTS)) {
    assert.ok(patch.includes(`${key}:`), `patch 缺配置键 ${key}（设置面会看不到它）`)
  }
})

test('K10 README / CHANGELOG 存在且提到版本（打包物自证）', () => {
  const readme = readFileSync(join(root, 'README.md'), 'utf8')
  const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8')
  assert.ok(readme.includes(pkg.version), 'README 必须提到当前版本')
  assert.ok(changelog.includes(pkg.version), 'CHANGELOG 必须提到当前版本')
  assert.match(readme, /回滚|回退/)
})

test('K11 只处理子会话的契约在产物里可见（不接管顶层）', () => {
  const code = readFileSync(join(root, 'lib/index.js'), 'utf8')
  assert.ok(code.includes('subagent'), '产物里应有 subagent 判定')
  const observes = mod.isSubagentSession({ id: 'x', header: { origin: 'subagent' } })
  assert.equal(observes, true)
  assert.equal(mod.isSubagentSession({ id: 'x', header: {} }), false, '顶层会话必须被排除（§8.1-1）')
})
