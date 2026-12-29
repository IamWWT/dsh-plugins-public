import type { AgentStatusRow } from '../shared/contracts.ts'
import { openTarget } from './actions.ts'
import { sessionRoot } from './session-tree.ts'
import type {
  ActivityItemLike, ClientContextLike, Disposer, ObservableLike, SessionListStateLike, SessionPanelActivityLike,
  SessionPanelActivitiesLike, SessionStatusLike,
} from './contract.ts'

export interface LiveAgentsLike {
  readonly agents: readonly AgentStatusRow[]
  readonly at: number
}

export const ACTIVITY_ID = 'agent-overview.running'

export const ACTIVITY_ORDER = 50

export const ACTIVITY_TITLE = 'Agent 运行中'

export interface ActiveAgentRow {
  readonly row: AgentStatusRow
  readonly status: 'running' | 'attention'
}

function isRunningRow(
  row: AgentStatusRow,
  list: SessionListStateLike | undefined,
  status: ReadonlyMap<string, SessionStatusLike> | undefined,
): boolean {
  return (status?.get(row.sessionId)?.running ?? list?.byId[row.sessionId]?.running ?? row.status === 'running') === true
}

export function activeAgentsInTree(
  live: readonly AgentStatusRow[],
  sessionId: string,
  list: SessionListStateLike | undefined,
  status: ReadonlyMap<string, SessionStatusLike> | undefined,
): ActiveAgentRow[] {
  const summaries = list?.byId ?? {}
  const byId = new Map(live.map(row => [row.sessionId, row]))
  const root = sessionRoot(sessionId, byId, summaries)
  if (root === undefined) return []
  const out: ActiveAgentRow[] = []
  for (const row of live) {
    if (sessionRoot(row.sessionId, byId, {}) !== root) continue
    if (isRunningRow(row, list, status)) out.push({ row, status: 'running' })
    else if (status?.get(row.sessionId)?.pendingInteraction !== undefined) out.push({ row, status: 'attention' })
  }
  return out
}

export function activityItemsOf(active: readonly ActiveAgentRow[], at: number): ActivityItemLike[] {
  if (active.length === 0) return []
  const names = active.map(({ row }) => row.name).join('、')
  return [{
    id: 'running',
    status: active.some(({ status }) => status === 'attention') ? 'attention' : 'running',
    text: `${active.length} 个 Agent 运行中`,
    time: at,
    action: { kind: 'goto', onClick: () => { openTarget({ sessionId: active[0].row.sessionId }) } },
    details: { title: `${active.length} 个 Agent 运行中`, description: [names] },
  }]
}

export interface ActivitySources {

  readonly live: ObservableLike<LiveAgentsLike | undefined>
  readonly sessions: ObservableLike<SessionListStateLike> | undefined
  readonly statuses: ObservableLike<ReadonlyMap<string, SessionStatusLike>> | undefined
}

const NO_ITEMS: readonly ActivityItemLike[] = []

export function observeRunningAgents(
  sources: ActivitySources,
  sessionId: string,
): ObservableLike<readonly ActivityItemLike[]> {
  let cachedLive: LiveAgentsLike | undefined
  let cachedList: SessionListStateLike | undefined
  let cachedStatus: ReadonlyMap<string, SessionStatusLike> | undefined
  let cached: readonly ActivityItemLike[] = NO_ITEMS
  return {
    getSnapshot: () => {
      const live = sources.live.getSnapshot()
      const list = sources.sessions?.getSnapshot()
      const status = sources.statuses?.getSnapshot()
      if (live === cachedLive && list === cachedList && status === cachedStatus) return cached
      cachedLive = live
      cachedList = list
      cachedStatus = status
      cached = live === undefined ? NO_ITEMS : activityItemsOf(activeAgentsInTree(live.agents, sessionId, list, status), live.at)
      return cached
    },
    subscribe: (listener) => {
      const offs = [
        sources.live.subscribe(listener),
        sources.sessions?.subscribe(listener),
        sources.statuses?.subscribe(listener),
      ].filter((off): off is () => void => off !== undefined)
      return () => { for (const off of offs) off() }
    },
  }
}

export function runningAgentsActivity(sources: ActivitySources): SessionPanelActivityLike {
  return {
    id: ACTIVITY_ID,
    order: ACTIVITY_ORDER,
    title: () => ACTIVITY_TITLE,
    observe: (sessionId) => observeRunningAgents(sources, sessionId),
  }
}

export function registerRunningAgents(ctx: ClientContextLike, sources: ActivitySources): boolean {
  if (typeof ctx.inject !== 'function') {
    console.warn('[dsh-agent-status] 宿主不支持 ctx.inject：开关上的运行中计数未注册')
    return false
  }
  const activity = runningAgentsActivity(sources)

  ctx.inject(['sessionPanelActivities'], (scope) => {
    const register = (): Disposer => scope.sessionPanelActivities.register(activity)
    if (typeof scope.effect === 'function') return scope.effect(register, 'dsh-agent-status: running activity')
    return register()
  })
  return true
}
