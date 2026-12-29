import type { LedgerFilter, LedgerState, ResumeRecord } from '../shared/contracts.ts'

export interface LedgerOptions {
  readonly now: () => number
  readonly holdTtlMs: number | (() => number)
  readonly maxRecords?: number
}

export interface UpsertResult {
  readonly record: ResumeRecord
  readonly created: boolean
}

interface StreakState {
  readonly signature: string
  count: number
  at: number
}

export interface Ledger {
  upsert(record: ResumeRecord): UpsertResult
  get(dedupeKey: string): ResumeRecord | undefined
  list(filter?: LedgerFilter): readonly ResumeRecord[]
  size(): number
  noteNotified(dedupeKey: string): ResumeRecord | undefined
  noteAttempt(dedupeKey: string): ResumeRecord | undefined
  setState(dedupeKey: string, state: LedgerState): ResumeRecord | undefined
  allowNew(dedupeKey: string, newReason: ResumeRecord['newReason']): ResumeRecord | undefined
  hold(dedupeKey: string): ResumeRecord | undefined
  isHeld(dedupeKey: string): boolean
  noteFailure(childSessionId: string, signature: string): number
  streakOf(childSessionId: string): number
  resetStreak(childSessionId: string): void
  singleFlight<T>(key: string, work: () => Promise<T>): Promise<T>
  inFlight(key: string): boolean
  enterTree(rootSessionId: string, limit: number): boolean
  leaveTree(rootSessionId: string): void
  treeCount(rootSessionId: string): number
  clear(): void
}

function advance(record: ResumeRecord, patch: Partial<ResumeRecord>): ResumeRecord {
  return { ...record, ...patch }
}

export function createLedger(options: LedgerOptions): Ledger {
  const records = new Map<string, ResumeRecord>()
  const streaks = new Map<string, StreakState>()
  const inFlight = new Map<string, Promise<unknown>>()
  const trees = new Map<string, number>()
  const maxRecords = Number.isFinite(options.maxRecords) && (options.maxRecords ?? 0) > 0 ? options.maxRecords as number : 1000
  const holdMs = (): number => {
    const value = typeof options.holdTtlMs === 'function' ? options.holdTtlMs() : options.holdTtlMs
    return Number.isFinite(value) && value > 0 ? value : 0
  }

  const prune = (): void => {
    if (records.size <= maxRecords) return
    const ordered = [...records.values()].sort((a, b) => a.at - b.at)
    for (const rec of ordered) {
      if (records.size <= maxRecords) break
      if (rec.state === 'pending') continue
      records.delete(rec.dedupeKey)
    }
    for (const rec of ordered) {
      if (records.size <= maxRecords) break
      records.delete(rec.dedupeKey)
    }
  }

  return {
    upsert(record) {
      const existing = records.get(record.dedupeKey)
      if (existing !== undefined) return { record: existing, created: false }
      records.set(record.dedupeKey, record)
      prune()
      return { record, created: true }
    },

    get(dedupeKey) {
      return records.get(dedupeKey)
    },

    list(filter) {
      const out = [...records.values()]
        .filter(rec => filter?.parentSessionId === undefined || rec.parentSessionId === filter.parentSessionId)
        .filter(rec => filter?.childSessionId === undefined || rec.childSessionId === filter.childSessionId)
        .filter(rec => filter?.state === undefined || rec.state === filter.state)
        .sort((a, b) => a.at - b.at)
      return out
    },

    size() {
      return records.size
    },

    noteNotified(dedupeKey) {
      const rec = records.get(dedupeKey)
      if (rec === undefined) return undefined
      const next = advance(rec, { notified: rec.notified + 1 })
      records.set(dedupeKey, next)
      return next
    },

    noteAttempt(dedupeKey) {
      const rec = records.get(dedupeKey)
      if (rec === undefined) return undefined
      const next = advance(rec, { attempts: rec.attempts + 1 })
      records.set(dedupeKey, next)
      return next
    },

    setState(dedupeKey, state) {
      const rec = records.get(dedupeKey)
      if (rec === undefined) return undefined
      const next = advance(rec, { state })
      records.set(dedupeKey, next)
      return next
    },

    allowNew(dedupeKey, newReason) {
      const rec = records.get(dedupeKey)
      if (rec === undefined) return undefined
      const next = advance(rec, {
        state: 'new-allowed',
        ...(newReason === undefined ? {} : { newReason }),
      })
      records.set(dedupeKey, next)
      return next
    },

    hold(dedupeKey) {
      const rec = records.get(dedupeKey)
      if (rec === undefined) return undefined
      const next = advance(rec, { holdUntil: options.now() + holdMs() })
      records.set(dedupeKey, next)
      return next
    },

    isHeld(dedupeKey) {
      const rec = records.get(dedupeKey)
      if (rec === undefined || rec.holdUntil === undefined) return false
      return options.now() < rec.holdUntil
    },

    noteFailure(childSessionId, signature) {
      const state = streaks.get(childSessionId)
      if (state === undefined || state.signature !== signature) {
        streaks.set(childSessionId, { signature, count: 1, at: options.now() })
        return 1
      }
      state.count += 1
      state.at = options.now()
      return state.count
    },

    streakOf(childSessionId) {
      return streaks.get(childSessionId)?.count ?? 0
    },

    resetStreak(childSessionId) {
      streaks.delete(childSessionId)
    },

    singleFlight<T>(key: string, work: () => Promise<T>): Promise<T> {
      const running = inFlight.get(key)
      if (running !== undefined) return running as Promise<T>
      const started = work().finally(() => {
        if (inFlight.get(key) === started) inFlight.delete(key)
      })
      inFlight.set(key, started)
      return started
    },

    inFlight(key) {
      return inFlight.has(key)
    },

    enterTree(rootSessionId, limit) {
      const current = trees.get(rootSessionId) ?? 0
      const cap = Number.isFinite(limit) && limit > 0 ? limit : 1
      if (current >= cap) return false
      trees.set(rootSessionId, current + 1)
      return true
    },

    leaveTree(rootSessionId) {
      const current = trees.get(rootSessionId) ?? 0
      if (current <= 1) trees.delete(rootSessionId)
      else trees.set(rootSessionId, current - 1)
    },

    treeCount(rootSessionId) {
      return trees.get(rootSessionId) ?? 0
    },

    clear() {
      records.clear()
      streaks.clear()
      inFlight.clear()
      trees.clear()
    },
  }
}
