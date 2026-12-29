import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ScanReport } from './scan.js'

export interface RunSummary {
  runId: string
  startedAt: string
  finishedAt: string
  repos: string[]
  totals: { ok: number; failed: number }
  failedChecks: { repo: string; id: string; detail: string }[]
}

export function makeRunId(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`
}

export async function ensureState(stateDir: string): Promise<void> {
  await mkdir(join(stateDir, 'runs'), { recursive: true })
}

export async function writeRun(
  stateDir: string,
  runId: string,
  input: Record<string, unknown>,
  reports: ScanReport[],
  summaryMd: string,
): Promise<RunSummary> {
  const dir = join(stateDir, 'runs', runId)
  await mkdir(dir, { recursive: true })
  const finishedAt = new Date().toISOString()
  const failedChecks = reports.flatMap((r) =>
    r.checks.filter((c) => !c.ok).map((c) => ({ repo: r.repo, id: c.id, detail: c.detail })),
  )
  const summary: RunSummary = {
    runId,
    startedAt: String(input.startedAt ?? finishedAt),
    finishedAt,
    repos: reports.map((r) => r.repo),
    totals: {
      ok: reports.reduce((n, r) => n + r.totals.ok, 0),
      failed: reports.reduce((n, r) => n + r.totals.failed, 0),
    },
    failedChecks,
  }
  await writeFile(join(dir, 'input.json'), JSON.stringify(input, null, 2) + '\n')
  await writeFile(join(dir, 'scan.json'), JSON.stringify(reports, null, 2) + '\n')
  await writeFile(join(dir, 'summary.md'), summaryMd)
  await writeFile(join(dir, 'decision.json'), JSON.stringify({ verdict: summary.totals.failed === 0 ? 'clean' : 'needs-attention', reason: 'deterministic-only' }, null, 2) + '\n')
  await writeFile(join(stateDir, 'latest.json'), JSON.stringify(summary, null, 2) + '\n')
  await writeFile(join(stateDir, 'index.jsonl'), JSON.stringify(summary) + '\n', { flag: 'a' })
  return summary
}

export async function listRuns(stateDir: string, limit = 30): Promise<RunSummary[]> {
  try {
    const raw = await readFile(join(stateDir, 'index.jsonl'), 'utf8')
    return raw.trim().split('\n').filter(Boolean).slice(-limit).reverse().map((l) => JSON.parse(l) as RunSummary)
  } catch { return [] }
}

export async function readLatest(stateDir: string): Promise<RunSummary | null> {
  try { return JSON.parse(await readFile(join(stateDir, 'latest.json'), 'utf8')) as RunSummary } catch { return null }
}

export async function readRun(stateDir: string, runId: string): Promise<Record<string, unknown> | null> {
  if (!/^[0-9]{8}-[0-9]{6}$/.test(runId)) return null
  try {
    const dir = join(stateDir, 'runs', runId)
    const files = await readdir(dir)
    const out: Record<string, unknown> = {}
    for (const f of files) {
      const text = await readFile(join(dir, f), 'utf8')
      out[f] = f.endsWith('.json') ? JSON.parse(text) : text
    }
    return out
  } catch { return null }
}

export function renderSummaryMarkdown(runId: string, reports: ScanReport[]): string {
  const lines: string[] = [`# skills 扫描 ${runId}`, '']
  for (const r of reports) {
    lines.push(`## ${r.repo}`, '', `HEAD \`${r.head ?? 'n/a'}\` · ${r.scannedAt}`, '')
    lines.push('| 检查 | 结果 | 计数 | 详情 |', '|---|---|---|---|')
    for (const c of r.checks) {
      const detail = c.detail.replace(/\|/g, '\\|').slice(0, 200)
      lines.push(`| ${c.label} | ${c.ok ? '✅' : '❌'} | ${c.count ?? '-'} | ${detail || '-'} |`)
    }
    lines.push('')
  }
  const failed = reports.reduce((n, r) => n + r.totals.failed, 0)
  lines.push(failed === 0 ? '**结论**：全部检查通过，无需提案。' : `**结论**：${failed} 项未通过，需要人工或提案处理。`)
  lines.push('', '> 只做确定性检查；需要模型判断的改进以提示词投递到会话，由人工决定是否采纳。')
  return lines.join('\n') + '\n'
}
