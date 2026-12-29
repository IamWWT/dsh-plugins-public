#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url).pathname
const fixture = mkdtempSync(join(tmpdir(), 'dsh-kb-test-'))

function w(rel, text) {
  const abs = join(fixture, rel)
  mkdirSync(join(abs, '..'), { recursive: true })
  writeFileSync(abs, text, 'utf8')
}

mkdirSync(join(fixture, '.obsidian'), { recursive: true })
w('00-索引/Home.md', '---\ntitle: 首页\ntype: kb-index\n---\n\n# 首页\n\n- [[02-项目/a]]\n')
w('02-项目/a.md', '---\ntitle: 项目A\ntype: project\nstatus: active\nreviewed: 2020-01-01\n---\n\n# 项目A\n\n引用 [[06-沉淀/note]] 与 [[不存在的笔记]]\n')
w('06-沉淀/note.md', '---\ntitle: 一条坑点\ntype: pitfall\ntags: [git, 编码]\n---\n\n# 坑点\n\nglibc 兼容问题。\n')
w('07-领域/孤儿.md', '# 孤儿\n\n没人引用我。\n')
w('04-周期/2026-01-01.md', '# 日记\n\n[[早已删除的旧笔记]]\n')
w('00-索引/README.md', '# 索引\n')
w('06-沉淀/README.md', '# 沉淀\n\n只放可复用结论。\n')

const { buildIndex, searchVault, lintVault, linksOf } = await import(join(root, 'lib/core.js'))

const index = buildIndex(fixture)
assert.equal(index.docs.length, 7, '应索引 7 篇')
assert.equal(index.counts.md, 7)

const hits = searchVault(index, { query: 'glibc' })
assert.equal(hits.length, 1, 'glibc 应命中 1 篇')
assert.equal(hits[0].id, '06-沉淀/note')

const tagHits = searchVault(index, { query: '', tag: 'git' })
assert.equal(tagHits.length, 1, 'tag 过滤应命中 1 篇')

const report = lintVault(index, { staleDays: 90 })
assert.equal(report.summary.brokenLink, 1, '真断链 1 条（02-项目/a 的 [[不存在的笔记]]）')
assert.equal(report.summary.brokenLinkExempt, 1, '04-周期 断链应进豁免桶')
assert.equal(report.summary.orphan, 0, '真孤儿 0 篇（唯一无入链的是 07-领域，进 info 桶）')
assert.equal(report.summary.orphanInfo, 1, '07-领域 孤儿进 info 桶')
assert.equal(report.summary.stale, 1, '02-项目/a 过期 1 篇')

const view = linksOf(index, '02-项目/a')
assert.equal(view.inbound.length, 1, 'a 有 1 条入链')
assert.equal(view.broken.length, 1, 'a 有 1 条断链')

const cli = join(root, 'lib/cli.js')
const run = (args, allowFail = false, env = {}) => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) }
  } catch (e) {
    if (!allowFail) throw e
    return { code: e.status, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }
  }
}

const help = run(['--help']).out
for (const cmd of ['init', 'load', 'list', 'search', 'get', 'links', 'lint', 'write-check', 'root', 'status', 'forget', 'restore', 'drop']) {
  assert.ok(help.includes(cmd), `help 应含 ${cmd}`)
}
assert.ok(run(['help', 'get']).out.includes('kb get'), 'kb help get 应输出 get 帮助')
assert.ok(run(['help', 'forget']).out.includes('--reason'), 'kb help forget 应说明 --reason')

const list = run(['list', '--root', fixture, '--flat']).out
assert.ok(list.includes('02-项目/a'), 'list --flat 应含 02-项目/a')

const found = run(['search', 'glibc', '--root', fixture]).out
assert.ok(found.includes('06-沉淀/note'), 'search 应命中 note')
assert.ok(found.includes('命中 1 篇'), '人读输出保持命中列表')
assert.ok(found.includes('mcp__engivault__evault_search'), '人读输出末尾要有检索委托提示')

const searchJson = JSON.parse(run(['search', 'glibc', '--root', fixture, '--json']).out)
assert.ok(Array.isArray(searchJson), '--json 是命中数组')
assert.equal(searchJson[0].id, '06-沉淀/note')
assert.ok(searchJson[0].path.endsWith('.md'), '命中要带原始路径')
assert.ok(!('hits' in searchJson) && !('degraded' in searchJson), 'JSON 里不掺召回信封')

const droppedMode = run(['search', 'glibc', '--root', fixture, '--mode', 'auto'], true)
assert.equal(droppedMode.code, 2, '--mode 已移除，应作为未知选项退出 2')
assert.ok(droppedMode.out.includes('未知选项'), '要明确说 --mode 不认识')

const loadJson = JSON.parse(run(['load', '--root', fixture, '--json']).out)
assert.equal(loadJson.budget, 2000, 'load 默认预算 2000')
assert.ok(Array.isArray(loadJson.cards) && Array.isArray(loadJson.skipped))
assert.ok(loadJson.cards.some((c) => c.id === '06-沉淀/note'), '最近沉淀应被装入')
const loadText = run(['load', '--root', fixture]).out
assert.ok(loadText.includes('已用'), '人读输出末尾要给预算用量')

const wcBody = '---\ntitle: 新卡\ntype: pitfall\n---\n\n引用 [[06-沉淀/note]]。\n'
const wcFile = join(fixture, 'draft.md')
writeFileSync(wcFile, wcBody, 'utf8')
const wc = JSON.parse(run(['write-check', '06-沉淀/新卡', '--body-file', wcFile, '--root', fixture, '--json']).out)
assert.equal(wc.ok, true, '合规草稿应 ok=true')
assert.deepEqual(wc.violations, [])
const wcDated = run(['write-check', '06-沉淀/2026-11-30-旧卡', '--root', fixture, '--json'], true)
assert.equal(wcDated.code, 0, '06-沉淀 允许日期文件名，不阻断')
const wcBadName = run(['write-check', '02-项目/2026-11-30-旧卡', '--root', fixture, '--json'], true)
assert.equal(wcBadName.code, 1, 'ok=false 时 write-check 退出 1（脚本可当门禁）')
assert.ok(JSON.stringify(JSON.parse(wcBadName.out).violations).includes('日期'), '非流水账目录要指出文件名带日期')
const wcNoBody = JSON.parse(run(['write-check', '06-沉淀/另一张卡', '--root', fixture, '--json']).out)
assert.ok(wcNoBody.warnings.some((w) => w.includes('未提供正文')), '没给正文要说明跳过了哪些校验')

const auditRoot = mkdtempSync(join(tmpdir(), 'dsh-kb-audit-'))
const dropJson = JSON.parse(run(['drop', '--id', '06-沉淀/note', '--reason', '冒烟测试丢弃', '--json'], false, { DSH_KB_AUDIT_ROOT: auditRoot }).out)
assert.equal(dropJson.duplicate, false)
assert.ok(existsSync(dropJson.path), '丢弃记录应落盘')
assert.equal(readFileSync(join(fixture, '06-沉淀/note.md'), 'utf8').includes('glibc'), true, 'drop 不删库内容')
const dropAgain = JSON.parse(run(['drop', '--id', '06-沉淀/note', '--reason', '冒烟测试丢弃', '--json'], false, { DSH_KB_AUDIT_ROOT: auditRoot }).out)
assert.equal(dropAgain.duplicate, true, '同 id 同日只记一次')
const dropNoReason = run(['drop', '--id', 'x', '--json'], true, { DSH_KB_AUDIT_ROOT: auditRoot })
assert.equal(dropNoReason.code, 2, '缺 --reason 退出 2')
rmSync(auditRoot, { recursive: true, force: true })

const recRoot = mkdtempSync(join(tmpdir(), 'dsh-kb-rec-'))
w('03-收集箱/待遗忘.md', '---\ntitle: 待遗忘\n---\n\n唯一标记-SMOKE-9d2f\n')
const forgotten = JSON.parse(run(['forget', '03-收集箱/待遗忘', '--reason', '冒烟测试', '--root', fixture, '--recovery-root', recRoot, '--json']).out)
assert.ok(forgotten.recoveryId.startsWith('20'), 'recovery id 以时间戳开头')
assert.equal(existsSync(join(fixture, '03-收集箱/待遗忘.md')), false, 'forget 后原文件不在了')
assert.ok(existsSync(forgotten.recordPath), 'recovery 记录已落盘')
assert.ok(run(['forget', '03-收集箱/待遗忘', '--root', fixture, '--recovery-root', recRoot], true).code === 2, '缺 --reason 应退出 2')

const restored = JSON.parse(run(['restore', forgotten.recoveryId, '--root', fixture, '--recovery-root', recRoot, '--json']).out)
assert.equal(restored.id, '03-收集箱/待遗忘')
assert.ok(readFileSync(join(fixture, '03-收集箱/待遗忘.md'), 'utf8').includes('SMOKE-9d2f'), '恢复内容一致')
const clash = run(['restore', forgotten.recoveryId, '--root', fixture, '--recovery-root', recRoot], true)
assert.equal(clash.code, 2, '重复 restore 应退出 2')

const statusJson = JSON.parse(run(['status', '--root', fixture, '--recovery-root', recRoot, '--json']).out)
assert.equal(statusJson.root, fixture)
assert.equal(typeof statusJson.docs.total, 'number')
assert.equal(typeof statusJson.lint.hard, 'number')
assert.equal(statusJson.recovery.total, 1)
assert.ok(!JSON.stringify(statusJson).includes('SMOKE-9d2f'), 'status 不能带正文')
assert.ok(!JSON.stringify(statusJson).includes('冒烟测试'), 'status 不带遗忘原因')
assert.ok(!('evault' in statusJson), 'status 不再输出 EngiVault 段')
assert.ok(!('runtime' in statusJson), 'status 不再输出运行时托管段')
assert.deepEqual(Object.keys(statusJson.load).sort(), ['droppedToday', 'lastDropAt'], 'status 带 load 审计段')
rmSync(recRoot, { recursive: true, force: true })

const lint = run(['lint', '--root', fixture, '--quiet'], true)
assert.equal(lint.code, 1, 'lint 有硬问题应退出 1')

const bad = run(['search', '--root', fixture], true)
assert.equal(bad.code, 2, '缺参数应退出 2')

const initFixture = mkdtempSync(join(tmpdir(), 'dsh-kb-init-'))
const init = run(['init', '--root', initFixture, '--json'])
const initData = JSON.parse(init.out)
assert.equal(initData.root, initFixture)
assert.ok(initData.created.includes('00-索引/记忆架构.md'))
assert.ok(existsSync(join(initFixture, '02-项目/README.md')))
const requiredInitTemplates = [
  '00-索引/目录规范.md',
  '00-索引/记忆架构.md',
  '00-索引/Agent工作入口.md',
  '09-目标/目标总览.md',
  '90-模板/README.md',
  '90-模板/项目卡模板.md',
  '90-模板/沉淀卡模板.md',
  '90-模板/每日模板.md',
  '90-模板/周复盘模板.md',
  '90-模板/月报模板.md',
  '90-模板/年度总结模板.md',
  '90-模板/目标模板/README.md',
  '90-模板/目标模板/阶段目标.md',
  '90-模板/目标模板/技能目标.md',
  '90-模板/目标模板/考试目标.md',
  '90-模板/目标模板/项目目标.md',
  '90-模板/目标模板/财务目标.md',
  '90-模板/目标模板/投资目标.md',
  '90-模板/目标模板/健康目标.md',
  '90-模板/目标模板/体验目标.md',
]
for (const rel of requiredInitTemplates) {
  assert.ok(existsSync(join(initFixture, rel)), `init 必须生成模板 ${rel}`)
}
assert.equal(initData.created.filter((rel) => rel.startsWith('90-模板/') || rel === '09-目标/目标总览.md').length, 17, '全量目标/模板文件必须完整生成')
const projectCardTemplate = readFileSync(join(initFixture, '90-模板/项目卡模板.md'), 'utf8')
for (const marker of ['schema: project-card/v5', 'type: project', 'tier:', 'stage:', 'next:', 'path:', 'parent:', '## 本质目标', '## 当前状态', '## 关键里程碑（业务结果）', '## 下一步与验收标准', '## 关联指针']) {
  assert.ok(projectCardTemplate.includes(marker), `项目卡模板缺少 v5 标记 ${marker}`)
}
const sedimentTemplate = readFileSync(join(initFixture, '90-模板/沉淀卡模板.md'), 'utf8')
for (const marker of ['type: evergreen-note', 'category:', 'pitfall|rule|insight', '## 适用边界', '## 标准做法 / 避坑指南', '## 证据与溯源']) {
  assert.ok(sedimentTemplate.includes(marker), `沉淀卡模板缺少标记 ${marker}`)
}
const generatedRoot = readFileSync(join(initFixture, 'README.md'), 'utf8')
assert.ok(generatedRoot.includes('[[00-索引/目录规范]]'), '根 README 应链接目录规范')
assert.ok(generatedRoot.includes('[[00-索引/Agent工作入口]]'), '根 README 应链接 Agent 入口')
const generatedEntry = readFileSync(join(initFixture, '00-索引/Agent工作入口.md'), 'utf8')
assert.ok(generatedEntry.includes('具体项目、机器路径、服务地址'), '通用入口不得写死机器环境')
assert.ok(!generatedEntry.includes('~/'), '通用入口不得包含维护者绝对路径')
const preserved = '# 用户自有目录规范\n\n勿覆盖。\n'
writeFileSync(join(initFixture, '00-索引/目录规范.md'), preserved, 'utf8')
const forceInit = JSON.parse(run(['init', '--root', initFixture, '--force', '--json']).out)
assert.equal(readFileSync(join(initFixture, '00-索引/目录规范.md'), 'utf8'), preserved, '--force 不能覆盖用户已存在的规则文件')
assert.ok(forceInit.skipped.includes('00-索引/目录规范.md'), 'force 补齐时应报告跳过的人工文件')
assert.ok(forceInit.skipped.includes('90-模板/项目卡模板.md'), 'force 补齐时应跳过已存在的项目卡模板')
assert.equal(readFileSync(join(initFixture, '90-模板/项目卡模板.md'), 'utf8'), projectCardTemplate, 'force 不得覆盖用户修改过的项目卡模板')
const idempotentInit = JSON.parse(run(['init', '--root', initFixture, '--force', '--json']).out)
assert.equal(idempotentInit.created.length, 0, '完整 vault 再次 force init 应零写入')
const { buildIndex: buildInitIndex, lintVault: lintInitVault } = await import(join(root, 'lib/core.js'))
assert.equal(lintInitVault(buildInitIndex(initFixture)).summary.brokenLink, 0, '完整 init vault 不应有断链')
const homeFixture = mkdtempSync(join(tmpdir(), 'dsh-kb-home-'))
const defaultInit = run(['init', '--json'], false, { HOME: homeFixture })
const defaultData = JSON.parse(defaultInit.out)
assert.equal(defaultData.root, join(homeFixture, '.dsh-kb', 'data'), '无 --root 应固定 ~/.dsh-kb/data')
rmSync(homeFixture, { recursive: true, force: true })

const initLint = run(['lint', '--root', initFixture, '--quiet'], true)
assert.equal(initLint.code, 0, '新 vault 不应有硬问题')
const again = run(['init', '--root', initFixture], true)
assert.equal(again.code, 2, '非空目录无 --force 应退出 2')
rmSync(initFixture, { recursive: true, force: true })

const plugin = await import(join(root, 'lib/index.js'))
assert.equal(plugin.name, 'dsh-kb')
assert.deepEqual(plugin.inject, ['tools', 'systemPrompt'])
assert.equal(typeof plugin.apply, 'function')
assert.match(plugin.VERSION, /^\d+\.\d+\.\d+$/)

const registered = []
let sectioned = 0
const ctx = {
  tools: { register: (t) => { registered.push(t); return () => {} } },
  systemPrompt: { section: () => { sectioned++; return () => {} } },
  effect: (fn) => fn(),
}
plugin.apply(ctx, { kbRoot: fixture, staleDays: 90 })
assert.deepEqual(registered.map((t) => t.name), ['kb'])
assert.equal(sectioned, 1, '应注入一次行为引导 section')

const rootRes = JSON.parse(await registered[0].execute({ command: 'root' }))
assert.equal(rootRes.root, fixture)
const searchRes = JSON.parse(await registered[0].execute({ command: 'search', query: 'glibc' }))
assert.ok(Array.isArray(searchRes), '工具 search 也只返回命中数组')
assert.equal(searchRes[0].id, '06-沉淀/note')
const loadRes = JSON.parse(await registered[0].execute({ command: 'load' }))
assert.equal(loadRes.budget, 2000)
assert.ok(loadRes.cards.some((c) => c.id === '06-沉淀/note'))
const wcRes = JSON.parse(
  await registered[0].execute({
    command: 'write-check',
    path: '06-沉淀/经工具写卡',
    body: '---\ntitle: 经工具写卡\ntype: pitfall\n---\n\n引用 [[06-沉淀/note]]。\n',
  }),
)
assert.equal(wcRes.ok, true, '工具侧 write-check 也要能判定可写')
const statusRes = JSON.parse(await registered[0].execute({ command: 'status' }))
assert.equal(statusRes.root, fixture)
assert.ok(Array.isArray(statusRes.recovery.recent))
assert.deepEqual(Object.keys(statusRes.load).sort(), ['droppedToday', 'lastDropAt'])
const listRes = JSON.parse(await registered[0].execute({ command: 'list', flat: true }))
assert.ok(listRes.some((d) => d.id === '02-项目/a'))

rmSync(fixture, { recursive: true, force: true })
console.log('smoke-test 通过：core + CLI（含 init/load/search/write-check/drop/forget/restore/status）+ 单一 kb 工具 + 插件导出')
