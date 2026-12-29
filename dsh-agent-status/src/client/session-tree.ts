import type { AgentStatusRow } from '../shared/contracts.ts'

export interface SessionScope {
  readonly sessionId: string
  readonly useSessions: <T>(select: (state: { byId: Summaries }) => T) => T
}

type Summaries = Readonly<Record<string, { readonly parentId?: string; readonly origin?: string } | undefined>>

export function sessionRoot(
  id: string,
  live: ReadonlyMap<string, AgentStatusRow>,
  summaries: Summaries,
): string | undefined {
  const seen = new Set<string>()
  let current = id
  while (current && !seen.has(current)) {
    seen.add(current)
    const row = live.get(current)
    if (row?.rootSessionId) return row.rootSessionId
    const summary = summaries[current]
    const parent = row?.parentSessionId ?? (summary?.origin === 'subagent' ? summary.parentId : undefined)
    if (!parent) return current
    current = parent
  }
  return undefined
}

export function agentsInTree(
  live: ReadonlyMap<string, AgentStatusRow>,
  root: string | undefined,
): AgentStatusRow[] {
  if (!root) return []
  return Array.from(live.values()).filter(row => sessionRoot(row.sessionId, live, {}) === root)
}
