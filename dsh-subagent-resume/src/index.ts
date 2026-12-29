import type { Context } from '@deepseek-ai/cordis'
import { resolveSettings, type RawConfig, type ResumeSettings } from './host/config.ts'
import { registerSubagentResume, type RegisterResult } from './host/index.ts'
import { applyPresetGuard } from './host/preset-guard.ts'

export const name = 'subagent-resume'

export const inject = ['tools']

export const VERSION = '0.2.2'

export { Config, DEFAULTS, resolveSettings, backoffMsOf } from './host/config.ts'
export type { ResumeSettings } from './host/config.ts'

type DefineTool = (options: Record<string, unknown>) => unknown
async function loadDefineTool(): Promise<DefineTool | undefined> {
  try {
    const mod = (await import('@deepseek-ai/dsh-tools')) as unknown as { defineTool?: DefineTool }
    return typeof mod.defineTool === 'function' ? mod.defineTool : undefined
  } catch {
    return undefined
  }
}

export function apply(ctx: Context, rawConfig: unknown = {}): void {
  const readSettings = (): ResumeSettings => resolveSettings(rawConfig as RawConfig)
  const guard = readSettings()
  applyPresetGuard(ctx, { enabled: guard.presetGuardEnabled, toolName: guard.presetGuardToolName, rejectSelfClone: guard.rejectSelfClone })
  const settings = readSettings()
  if (!settings.enabled) {
    console.log(`[dsh-subagent-resume] resume DISABLED by config（v${VERSION}；enabled=false；委派闸门仍由 presetGuardEnabled 独立控制）`)
    return
  }
  console.log(`[dsh-subagent-resume] host apply v${VERSION}（autoResume=${settings.autoResume} autoSwitchModel=${settings.autoSwitchModel} presetGuard=${settings.presetGuardEnabled}）`)
  ctx.effect(() => {
    let result: RegisterResult | undefined
    let disposed = false
    void loadDefineTool().then((defineTool) => {
      if (disposed) return
      result = registerSubagentResume(ctx, readSettings, VERSION, defineTool)
    }).catch(error => {
      console.warn(`[dsh-subagent-resume] 初始化失败：${(error as Error).message}`)
    })
    return () => {
      disposed = true
      result?.dispose()
    }
  }, 'dsh-subagent-resume: host runtime')
}

export { classify, classifyControlError, failureSignature, dedupeKeyOf, normalizeFailureText, CONTINUABLE_FAILURES, CONCURRENCY_PATTERNS, QUOTA_PATTERNS } from './host/classify.ts'
export { createLedger } from './host/ledger.ts'
export type { Ledger, UpsertResult } from './host/ledger.ts'
export { readTurnEnd, isSubagentSession, isAbnormalEnd, sessionIdOf, parentSessionOf } from './host/observe.ts'
export type { TurnEndFacts, SessionLike } from './host/observe.ts'
export { formatNotice, formatNoticeLine, noticeFieldsOf, assertNoticeFormat } from './host/notify.ts'
export type { NoticeCheck } from './host/notify.ts'
export { assertNewChildReason, decideNewChild, newChildDirective } from './host/new-child-gate.ts'
export { createHealthProbe, planModelSwitch, rankCandidates, parseRankWeights, parseRouteMap, parseModelAllowlist, capabilityOf, costScore, toolScore, reasoningScore, routeKeyOf, errorCodeOf, DEFAULT_RANK_WEIGHTS } from './host/model-switch.ts'
export type { HealthProbe, SwitchPlan, RankWeights, ProbeDeps } from './host/model-switch.ts'
export { deliverResume, applyModelSwitch } from './host/resume.ts'
export type { ResumeOutcome, ResumeDeps } from './host/resume.ts'
export { rebuildLedger, lastTurnEndIn } from './host/startup.ts'
export type { RebuildReport, RebuildDeps, RebuildRow } from './host/startup.ts'
export { registerSubagentResume } from './host/index.ts'
export type { RegisterResult } from './host/index.ts'
export { applyPresetGuard, classifyGate, presetChoices, rewriteDefinition, selfCloneMessage, requiredMessage } from './host/preset-guard.ts'
export { AUTO_RESUME_CLASSES, NEW_REASON_CODES, NOTICE_PREFIX, NOTICE_LINE_PATTERN } from './shared/contracts.ts'
export type { FailureClass, ReasonCode, ResumeRecord, SuggestedAction, LedgerState, ModelSelection, CandidateCapability, ProbeResult, RankedCandidate } from './shared/contracts.ts'
