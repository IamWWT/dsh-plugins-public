import { readdir, readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveConfig, type PluginConfig } from './host/config.js'
import { listRuns, readLatest, readRun } from './host/ledger.js'
import { runOnce } from './host/runner.js'

async function loadDefineTool(): Promise<(o: Record<string, unknown>) => unknown> {
  try {
    const spec = ['@deepseek-ai', 'dsh-tools'].join('/')
    const mod = (await import(spec)) as unknown as { defineTool?: (o: Record<string, unknown>) => unknown }
    if (typeof mod.defineTool === 'function') return mod.defineTool
  } catch {}
  return (o) => o
}
const defineTool = await loadDefineTool()

async function publishSkills(ctx: unknown, skillsDir: string, warn: (m: string) => void): Promise<void> {
  const skills = (ctx as { skills?: { registerProvider?: (f: unknown) => () => void } }).skills
  if (typeof skills?.registerProvider !== 'function') {
    warn('[skills-evolve] 技能发布跳过：ctx.skills.registerProvider 不可用')
    return
  }
  const root = skillsDir
  const readEntry = async (dir: string) => {
    const md = join(dir, 'SKILL.md')
    const text = await readFile(md, 'utf8')
    const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
    const head = fm?.[1] ?? ''
    const body = (fm?.[2] ?? text).trim()
    const name = /^name:\s*(\S+)/m.exec(head)?.[1] ?? basename(dir)
    const description = /^description:\s*(.+)$/m.exec(head)?.[1]?.trim() ?? ''
    return { name, description, body, path: md }
  }
  skills.registerProvider((control: { signal: AbortSignal }) => ({
    name: 'skills-evolve',
    async list() {
      if (control.signal.aborted) return []
      let names: string[] = []
      try { names = await readdir(root) } catch { return [] }
      const out = []
      for (const n of names) {
        try {
          const e = await readEntry(join(root, n))
          out.push({
            name: e.name, description: e.description, path: e.path,
            rank: 100, locator: e.path, source: 'bundled', provider: 'skills-evolve',
            invocation: { modelInvocable: true, userInvocable: true },
          })
        } catch {}
      }
      return out
    },
    async get(candidate: { locator: unknown }) {
      const dir = dirname(String(candidate.locator))
      const e = await readEntry(dir)
      return {
        name: e.name, description: e.description, path: e.path, content: e.body,
        source: 'bundled', provider: 'skills-evolve',
        invocation: { modelInvocable: true, userInvocable: true },
      }
    },
  }))
  warn(`[skills-evolve] 已注册技能 provider（${root}）`)
}

export const name = 'dsh-skills-evolve'
export const inject = ['schedule', 'sessions', 'tools', 'skills']

const TASK_TITLE = 'skills 每日扫描'

const TASK_PROMPT = [
  '执行 skills 每日扫描。加载 `skills-evolve-scan` 技能并按它执行：',
  '1. 调用工具 skills_evolve_run（无参数）完成确定性检查，它会返回 runId 与台账路径；',
  '2. 读台账 runs/<runId>/summary.md 与 scan.json，逐条看未通过项；',
  '3. 按 `skills-evolve-scan` 的检查项解读表，判断每项属于「配置问题 / 内容过期 / 需要改技能」；',
  '4. 按它的输出格式给出结论表：检查 | 仓 | 现象 | 建议动作 | 需要谁（人 / 下次提案 / 忽略）；',
  '5. 结论不超过 200 字，回传本会话。',
  '',
  '硬约束：不得修改任何技能文件、不提交、不合并；第三方来源技能只报告；没有证据的结论不要写。',
  '不要自动加载 `skills-evolve-propose`——提案必须由人明确要求。',
].join('\n')

async function ensureTask(ctx: any, cfg: ReturnType<typeof resolveConfig>): Promise<string | null> {
  const existing = (await ctx.schedule.catalog()).find((e: any) => e.title === TASK_TITLE)
  if (existing) {
    const current = existing.prompt ?? existing.record?.prompt ?? ''
    ctx.logger?.info?.(`[skills-evolve] 已有任务 ${existing.id}，prompt 需同步=${current !== TASK_PROMPT}`)
    if (current !== TASK_PROMPT) {
      await ctx.schedule.edit({ id: existing.id, action: 'update', patch: { prompt: TASK_PROMPT } })
    }
    if (cfg.enabled && existing.status !== 'active') {
      await ctx.schedule.edit({ id: existing.id, action: 'update', patch: { active: true } })
    }
    if (!cfg.enabled && existing.status === 'active') {
      await ctx.schedule.edit({ id: existing.id, action: 'update', patch: { active: false } })
    }
    return existing.id
  }
  if (!cfg.enabled) return null
  const created = await ctx.schedule.create({
    title: TASK_TITLE,
    prompt: TASK_PROMPT,
    timing: { kind: 'daily', daily: { time: cfg.time, time_zone: cfg.timeZone } },
    target: { kind: 'new', create: {} },
  })
  return created.id
}

export function apply(ctx: any, raw: Partial<PluginConfig> = {}): void {
  let cfg
  try {
    cfg = resolveConfig(raw)
  } catch (e) {
    ctx.logger?.warn?.(`[skills-evolve] 配置无效，插件不启用：${(e as Error).message}`)
    return
  }

  ctx.provide('skillsEvolve', {
    runNow: () => runOnce(cfg),
    latest: () => readLatest(cfg.stateDir),
    listRuns: (limit = 30) => listRuns(cfg.stateDir, limit),
    readRun: (runId: string) => readRun(cfg.stateDir, runId),
    config: () => cfg,
  })

  const warn = (m: string) => {
    const lg = (ctx as { logger?: { warn?: (x: string) => void } }).logger
    if (typeof lg?.warn === 'function') lg.warn(m)
    else console.warn(m)
  }
  const skillsDir = fileURLToPath(new URL('../skills/', import.meta.url))
  ctx.effect(() => { void publishSkills(ctx, skillsDir, warn) })

  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'skills_evolve_run',
    description: '立即跑一次 skills 确定性扫描并写台账。返回 runId、各仓检查结果与台账路径。只读，不修改任何技能文件。',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value) }],
    },
    async execute() {
      const r = await runOnce(cfg)
      const lines = [`runId: ${r.runId}`, `台账: ${cfg.stateDir}/runs/${r.runId}/`]
      for (const rep of r.reports) {
        lines.push(`${rep.repo}: ${rep.checks.map((c) => `${c.id}=${c.ok ? 'ok' : 'FAIL'}`).join(' ')}`)
      }
      lines.push(r.reports.reduce((n, x) => n + x.totals.failed, 0) === 0 ? '结论: 全部通过' : '结论: 有未通过项，按 skills-evolve-scan 解读')
      return lines.join('\n')
    },
  }), 'skills-evolve/run'))

  ctx.effect(() => {
    let disposed = false
    void (async () => {
      try {
        const id = await ensureTask(ctx, cfg)
        if (id && !disposed) ctx.logger?.info?.(`[skills-evolve] 定时任务就绪：${id}（每天 ${cfg.time} ${cfg.timeZone}）`)
      } catch (e) {
        ctx.logger?.warn?.(`[skills-evolve] 注册定时任务失败：${(e as Error).message}`)
      }
    })()
    return () => { disposed = true }
  })
}
