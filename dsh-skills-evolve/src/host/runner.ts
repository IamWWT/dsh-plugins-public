import { ensureState, makeRunId, renderSummaryMarkdown, writeRun } from './ledger.js'
import { scanRepo, type ScanReport } from './scan.js'
import type { ResolvedConfig } from './config.js'

export interface RunResult {
  runId: string
  reports: ScanReport[]
  markdown: string
  deliveryText: string
}

export async function runOnce(cfg: ResolvedConfig): Promise<RunResult> {
  if (cfg.repos.length === 0) throw new Error('未配置扫描目标：请在插件配置的 repos 里给出至少一个仓路径')
  await ensureState(cfg.stateDir)
  const runId = makeRunId()
  const startedAt = new Date().toISOString()
  const reports: ScanReport[] = []
  const errors: string[] = []
  for (const repo of cfg.repos) {
    try {
      reports.push(await scanRepo(repo, cfg.repos))
    } catch (e) {
      errors.push(`${repo}: ${(e as Error).message}`)
    }
  }
  if (reports.length === 0) throw new Error(`全部仓扫描失败：\n${errors.join('\n')}`)
  const markdown = renderSummaryMarkdown(runId, reports)
  await writeRun(cfg.stateDir, runId, { startedAt, config: cfg, errors }, reports, markdown)
  const failed = reports.reduce((n, r) => n + r.totals.failed, 0)
  const deliveryText = [
    `skills 扫描完成（${runId}）`,
    failed === 0 ? '全部确定性检查通过，本次无需提案。' : `${failed} 项检查未通过，请查看台账。`,
    `台账：${cfg.stateDir}/runs/${runId}/summary.md`,
  ].join('\n')
  return { runId, reports, markdown, deliveryText }
}
