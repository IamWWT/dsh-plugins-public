import type { ReasonCode, ResumeRecord } from '../shared/contracts.ts'
import { classify, dedupeKeyOf, failureSignature } from './classify.ts'
import type { Ledger } from './ledger.ts'
import { readTurnEnd } from './observe.ts'

export interface RebuildRow {
  readonly id: string
  readonly updatedAt?: number
  readonly createdAt?: number
  readonly origin?: string
}

export interface RebuildReport {
  readonly ok: boolean
  readonly skipped?: string
  readonly windowDays: number
  readonly windowMs: number
  readonly cutoff: number
  readonly enumeratedBy: 'merged' | 'summaries' | 'records' | 'none'
  readonly counts: { readonly summaries: number; readonly records: number }
  readonly candidates: number
  readonly observed: number
  readonly restored: number
  readonly duplicates: number
  readonly failed: number
  readonly byReason: Readonly<Record<string, number>>
  readonly truncated: number
}

export interface RebuildDeps {
  readonly ledger: Ledger
  readonly now: () => number
  readonly listSummaries: (signal: AbortSignal) => Promise<readonly RebuildRow[]>
  readonly listRecords: (signal: AbortSignal) => Promise<readonly RebuildRow[]>
  readonly observe: (sessionId: string, signal: AbortSignal) => Promise<{ readonly events?: readonly unknown[] }>
  readonly agentNameOf?: (childSessionId: string) => string | undefined
}

export interface RebuildOptions {
  readonly windowDays: number
  readonly maxSessions: number
  readonly signal: AbortSignal
}

export function lastTurnEndIn(
  sessionId: string,
  parentSessionId: string | undefined,
  events: readonly unknown[],
): ReturnType<typeof readTurnEnd> {
  const synthetic = { id: sessionId, header: { origin: 'subagent', ...(parentSessionId === undefined ? {} : { parentSession: parentSessionId }) } }
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const facts = readTurnEnd(synthetic, events[i])
    if (facts !== undefined) return facts
  }
  return undefined
}

export async function rebuildLedger(deps: RebuildDeps, options: RebuildOptions): Promise<RebuildReport> {
  const now = deps.now()
  const windowDays = Number.isFinite(options.windowDays) && options.windowDays > 0 ? options.windowDays : 7
  const windowMs = windowDays * 24 * 60 * 60 * 1000
  const cutoff = now - windowMs
  const maxSessions = Number.isFinite(options.maxSessions) && options.maxSessions > 0 ? options.maxSessions : 200

  const byReason: Record<string, number> = {}
  const report = {
    ok: true,
    windowDays,
    windowMs,
    cutoff,
    enumeratedBy: 'none' as RebuildReport['enumeratedBy'],
    counts: { summaries: 0, records: 0 },
    candidates: 0,
    observed: 0,
    restored: 0,
    duplicates: 0,
    failed: 0,
    byReason,
    truncated: 0,
  }

  let summaries: readonly RebuildRow[] = []
  let records: readonly RebuildRow[] = []
  try {
    summaries = await deps.listSummaries(options.signal)
  } catch (error) {
    console.warn(`[dsh-subagent-resume] 重建枚举 sessionController.list 失败：${(error as Error).message}`)
  }
  try {
    records = await deps.listRecords(options.signal)
  } catch (error) {
    console.warn(`[dsh-subagent-resume] 重建枚举 sessionQuery.listSessions 失败：${(error as Error).message}`)
  }
  const merged = new Map<string, { id: string; updatedAt?: number; createdAt?: number; origin?: string }>()
  for (const row of records) merged.set(row.id, { ...row })
  for (const row of summaries) {
    const prev = merged.get(row.id)
    merged.set(row.id, {
      id: row.id,
      ...(row.updatedAt !== undefined ? { updatedAt: row.updatedAt } : prev?.updatedAt === undefined ? {} : { updatedAt: prev.updatedAt }),
      ...(row.createdAt !== undefined ? { createdAt: row.createdAt } : prev?.createdAt === undefined ? {} : { createdAt: prev.createdAt }),
      ...(row.origin !== undefined ? { origin: row.origin } : prev?.origin === undefined ? {} : { origin: prev.origin }),
    })
  }
  const rows = [...merged.values()]
  report.enumeratedBy = rows.length === 0
    ? 'none'
    : summaries.length === 0 ? 'records' : records.length === 0 ? 'summaries' : 'merged'
  report.counts = { summaries: summaries.length, records: records.length }

  const rowsInWindow = rows.filter((row) => {
    if (row.origin !== 'subagent') return false
    const stamp = row.updatedAt ?? row.createdAt
    if (stamp === undefined || !Number.isFinite(stamp)) return false
    return stamp >= cutoff
  })
  report.candidates = rowsInWindow.length
  const scanned = rowsInWindow.slice(0, maxSessions)
  report.truncated = rowsInWindow.length - scanned.length

  for (const row of scanned) {
    if (options.signal.aborted) break
    let events: readonly unknown[] = []
    try {
      const observation = await deps.observe(row.id, options.signal)
      events = observation.events ?? []
    } catch (error) {
      report.failed += 1
      console.warn(`[dsh-subagent-resume] 重建观察 ${row.id} 失败：${(error as Error).message}`)
      continue
    }
    report.observed += 1
    const facts = lastTurnEndIn(row.id, undefined, events)
    if (facts === undefined) continue
    const verdict = classify({
      ...(facts.stopReason === undefined ? {} : { stopReason: facts.stopReason }),
      ...(facts.errorCode === undefined ? {} : { errorCode: facts.errorCode }),
      ...(facts.errorStatus === undefined ? {} : { errorStatus: facts.errorStatus }),
      ...(facts.errorMessage === undefined ? {} : { errorMessage: facts.errorMessage }),
      ...(facts.cancelCauseKind === undefined ? {} : { cancelCauseKind: facts.cancelCauseKind }),
    })
    if (!verdict.failure) continue
    const sig = failureSignature({
      ...(facts.stopReason === undefined ? {} : { stopReason: facts.stopReason }),
      ...(facts.errorCode === undefined ? {} : { errorCode: facts.errorCode }),
      ...(facts.errorMessage === undefined ? {} : { errorMessage: facts.errorMessage }),
    })
    const dedupeKey = dedupeKeyOf(row.id, sig, facts.seq)
    const name = deps.agentNameOf?.(row.id)
    const record: ResumeRecord = {
      version: 1,
      dedupeKey,
      childSessionId: row.id,
      parentSessionId: facts.parentSessionId ?? '',
      at: row.updatedAt ?? row.createdAt ?? now,
      stopReason: facts.stopReason ?? 'unknown',
      ...(facts.errorCode === undefined ? {} : { errorCode: facts.errorCode }),
      ...(facts.errorStatus === undefined ? {} : { errorStatus: facts.errorStatus }),
      failureSig: sig,
      class: verdict.class as ResumeRecord['class'],
      reasonCode: verdict.reasonCode as ReasonCode,
      suggestedAction: verdict.action as ResumeRecord['suggestedAction'],
      notified: 0,
      attempts: 0,
      state: 'pending',
      ...(name === undefined || name === '' ? {} : { agentName: name }),
      ...(facts.seq === undefined ? {} : { lastTurnEndSeq: facts.seq }),
      source: 'rebuild',
    }
    const { created } = deps.ledger.upsert(record)
    if (created) report.restored += 1
    else report.duplicates += 1
    byReason[record.reasonCode] = (byReason[record.reasonCode] ?? 0) + 1
  }

  return report
}
