#!/usr/bin/env node
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { apply } from '../lib/index.js'

function fakeCtx() {
  const calls = { create: [], edit: [] }
  const entries = []
  const disposers = []
  return {
    calls,
    entries,
    disposers,
    provided: {},
    logger: { info() {}, warn() {} },
    provide(name, value) { this.provided[name] = value; return () => { delete this.provided[name] } },
    effect(fn) { disposers.push(fn()) },
    schedule: {
      async catalog() { return entries },
      async create(req) { calls.create.push(req); const e = { id: `s${entries.length + 1}`, ...req, status: 'active' }; entries.push(e); return e },
      async edit(req) { calls.edit.push(req); return {} },
    },
    sessions: {},
    skills: {
      registerProvider(f) { this.providers.push(f({ signal: new AbortController().signal })); return () => {} },
      providers: [],
    },
    tools: {
      register(def, opts) { this.registered.push({ def, opts }); return () => {} },
      registered: [],
    },
  }
}

function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

async function makeRepo(kind, dirty = false) {
  const root = await mkdtemp(join(tmpdir(), `evolve-${kind}-`))
  if (kind === 'good') {
    await mkdir(join(root, 'skills', 'demo'), { recursive: true })
    await writeFile(join(root, 'skills', 'demo', 'SKILL.md'), '---\nname: demo\ndescription: x\n---\n')
    await writeFile(join(root, 'skills', 'demo', 'skill.json'), JSON.stringify({ skillNameEn: 'demo', provenance: { type: 'original' } }))
    await mkdir(join(root, 'evals', 'demo'), { recursive: true })
    await writeFile(join(root, 'evals', 'demo', 'cases.json'), '[]')
    await writeFile(join(root, 'AGENTS.md'), '# demo\n\n## 目录边界\n\n- 只写 skills/\n')
  } else if (kind === 'noeval') {
    await mkdir(join(root, 'skills', 'demo'), { recursive: true })
    await writeFile(join(root, 'skills', 'demo', 'SKILL.md'), '---\nname: demo\ndescription: x\n---\n')
    await writeFile(join(root, 'skills', 'demo', 'skill.json'), JSON.stringify({ skillNameEn: 'demo', provenance: { type: 'original' } }))
  } else {
    await mkdir(join(root, 'skills', 'broken'), { recursive: true })
    await writeFile(join(root, 'skills', 'broken', 'SKILL.md'), 'no frontmatter')
  }
  git(root, 'init', '-q')
  git(root, 'config', 'user.email', 'test@example.invalid')
  git(root, 'config', 'user.name', 'test')
  git(root, 'add', '-A')
  git(root, 'commit', '-qm', 'init')
  if (dirty) await writeFile(join(root, 'README.md'), 'dirty\n')
  return root
}

const ctx = fakeCtx()
const stateDir = await mkdtemp(join(tmpdir(), 'evolve-state-'))
apply(ctx, { stateDir, repos: [await makeRepo('good')], time: '23:30', timeZone: 'Asia/Shanghai' })
await new Promise((r) => setTimeout(r, 50))
assert.equal(ctx.calls.create.length, 1, '应创建一次定时任务')
assert.equal(ctx.calls.create[0].timing.kind, 'daily')
assert.equal(ctx.calls.create[0].timing.daily.time, '23:30:00', 'HH:mm 应补成 HH:mm:ss')

const ctx2 = fakeCtx()
ctx2.entries.push(...ctx.entries)
apply(ctx2, { stateDir, repos: [await makeRepo('good')] })
await new Promise((r) => setTimeout(r, 50))
assert.equal(ctx2.calls.create.length, 0, '已存在同标题任务时不得重复创建')

const evalRepo = await makeRepo('noeval')
const ctxE = fakeCtx()
apply(ctxE, { stateDir, repos: [evalRepo] })
const rE = await ctxE.provided.skillsEvolve.runNow()
const evalCheck = rE.reports[0].checks.find((c) => c.id === 'eval')
assert.ok(evalCheck, '应有 eval 检查项')
assert.equal(evalCheck.ok, false, '覆盖率低于阈值必须判红（否则这条检查等于没检查）')
assert.match(evalCheck.detail, /demo/, 'detail 应点名缺用例的技能')
assert.match(evalCheck.detail, /阈值/, 'detail 应写出阈值')

const staleCtx = fakeCtx()
staleCtx.entries.push({ id: 'sched-old', title: 'skills 每日扫描', prompt: '旧提示词', status: 'active' })
apply(staleCtx, { stateDir, repos: [await makeRepo('good')] })
await new Promise((r) => setTimeout(r, 50))
assert.equal(staleCtx.calls.create.length, 0, '任务已存在不得重复创建')
const patched = staleCtx.calls.edit.find((e) => e.patch?.prompt)
assert.ok(patched, '旧 prompt 应被同步')
assert.match(patched.patch.prompt, /skills_evolve_run/, '同步后的 prompt 应含工具名')

const skillCtx = fakeCtx()
apply(skillCtx, { stateDir, repos: [await makeRepo('good')] })
await new Promise((r) => setTimeout(r, 150))
const prov = skillCtx.skills.providers.find((p) => p.name === 'skills-evolve')
assert.ok(prov, '应注册 skills-evolve provider')
const listed = await prov.list({})
const names = listed.map((c) => c.name)
assert.ok(names.includes('skills-evolve-scan'), `应列出 skills-evolve-scan，实际 ${names.join(',')}`)
assert.ok(names.includes('skills-evolve-propose'), '应列出 skills-evolve-propose')
const body = await prov.get({ locator: listed.find((c) => c.name === 'skills-evolve-scan').locator })
assert.match(body.content, /台账/, 'get() 应返回正文')

const toolCtx = fakeCtx()
apply(toolCtx, { stateDir, repos: [await makeRepo('good')] })
const tool = toolCtx.tools.registered.find((t) => t.def.name === 'skills_evolve_run')
assert.ok(tool, '应注册 skills_evolve_run 工具')
assert.equal(typeof tool.def.output?.render, 'function', '工具必须带 output.render（缺了 apply 阶段会抛错、整个插件不激活）')
assert.ok(tool.def.output?.schema, '工具必须带 output.schema')
const params = tool.def.parameters
assert.equal(params?.type, undefined, 'parameters 必须是扁平参数表，不能是 JSON Schema 的 {type:"object"} 包装')
const out = await tool.def.execute({})
assert.match(String(out), /runId: /, '工具应返回 runId')
assert.match(String(out), /结论: 全部通过/, '正常仓工具应报全绿')

const good = await makeRepo('good')
const ctx3 = fakeCtx()
apply(ctx3, { stateDir, repos: [good] })
const r1 = await ctx3.provided.skillsEvolve.runNow()
assert.ok(r1.runId, '应返回 runId')
assert.equal(r1.reports[0].totals.failed, 0, `正常仓应全绿，实际：${JSON.stringify(r1.reports[0].checks)}`)
assert.equal(r1.reports[0].dirty, false, '干净仓 dirty 应为 false')

const dirtyRepo = await makeRepo('good', true)
const ctx3b = fakeCtx()
apply(ctx3b, { stateDir, repos: [dirtyRepo] })
const r1b = await ctx3b.provided.skillsEvolve.runNow()
assert.equal(r1b.reports[0].dirty, true, '有未提交改动时应标 dirty')
const latest = await ctx3.provided.skillsEvolve.latest()
assert.equal(latest.runId, r1.runId)
const files = await ctx3.provided.skillsEvolve.readRun(r1.runId)
for (const f of ['input.json', 'scan.json', 'summary.md', 'decision.json']) assert.ok(files[f], `台账应含 ${f}`)

const bad = await makeRepo('bad')
const ctx4 = fakeCtx()
apply(ctx4, { stateDir, repos: [bad] })
const r2 = await ctx4.provided.skillsEvolve.runNow()
assert.ok(r2.reports[0].totals.failed > 0, '缺 skill.json 的仓必须判红')
const runs = await ctx4.provided.skillsEvolve.listRuns(10)
assert.equal(runs[0].runId, r2.runId, 'listRuns 按时间倒序')

const ctx5 = fakeCtx()
apply(ctx5, { stateDir, repos: [] })
await assert.rejects(() => ctx5.provided.skillsEvolve.runNow(), /未配置扫描目标/)

const ctx6 = fakeCtx()
apply(ctx6, { stateDir, repos: [good], time: '25:00' })
await new Promise((r) => setTimeout(r, 50))
assert.equal(ctx6.calls.create.length, 0, '非法 time 不得注册任务')

console.log('smoke-test: 9 组断言全部通过（幂等注册 / 提示词升级 / 工具契约 / 技能 provider / eval 覆盖 / 正常仓 / 脏工作区 / 坏仓 / 空配置 / 非法时间）')
