import type { AgentStatusRow, AgentStatusSnapshot } from '../shared/contracts.ts'
import { STATE_TTL_MS, VERSION } from '../shared/constants.ts'

interface AgentLike {
  readonly id?: string
  readonly status?: string
  readonly session?: {
    readonly id?: string
    readonly header?: { readonly parentSession?: string; readonly origin?: string }
  }
}

interface AgentsLike {
  list?(): readonly AgentLike[]
  turnBoundaryOf?(session: unknown): {
    readonly lastTurn?: number
    readonly lastStepBoundary?: { readonly kind?: string } | null
  } | undefined
}

interface SubagentsLike {
  rootOf?(agent: AgentLike): AgentLike
  namesOf?(agent: unknown): { readonly self?: string; readonly parent?: string } | undefined
}

interface ObservationLike {
  readonly projections?: { readonly values?: Record<string, unknown> }
  dispose?(): void
  readonly [Symbol.dispose]?: () => void
}

interface SessionQueryLike {
  observeSession?(id: string, options?: { readonly signal?: AbortSignal }): Promise<ObservationLike>
}

export interface StateContextLike {
  get?(name: string): unknown
}

interface TokenUsageLike {
  readonly uncachedInputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
}

interface TimingLike {
  readonly settledMs: number
  readonly active?: { readonly since: number; readonly through: number }
  readonly lastTurnCompleted?: boolean
}

interface InboxLike {
  readonly 'next-step': readonly unknown[]
}

function release(observation: ObservationLike): void {
  try {
    const disposable = observation[Symbol.dispose]
    if (typeof disposable === 'function') disposable.call(observation)
    else observation.dispose?.()
  } catch {
  }
}

function rootOf(subagents: SubagentsLike | undefined, agent: AgentLike): string | undefined {
  try {
    const root = subagents?.rootOf?.(agent)
    return root?.session?.id ?? root?.id
  } catch {

    return undefined
  }
}

function nameOf(subagents: SubagentsLike | undefined, agent: AgentLike, sessionId: string): string {
  try {
    const names = subagents?.namesOf?.(agent)
    if (typeof names?.self === 'string' && names.self !== '') return names.self
  } catch {
  }
  return agent.session?.header?.origin === 'subagent' ? sessionId.slice(0, 8) : 'root'
}

async function readActivity(
  query: SessionQueryLike | undefined,
  agents: AgentsLike | undefined,
  agent: AgentLike,
  running: boolean,
  now: number,
  signal?: AbortSignal,
): Promise<Partial<AgentStatusRow>> {
  const activity: {
    elapsedMs?: number
    turn?: number
    stepOpen?: boolean
    tokens?: number
    pending?: number
    completed?: boolean
  } = {}
  try {
    const boundary = agents?.turnBoundaryOf?.(agent.session)
    const turn = boundary?.lastTurn
    if (typeof turn === 'number' && turn > 0) {
      activity.turn = turn
      activity.stepOpen = boundary?.lastStepBoundary?.kind === 'start'
    }
  } catch {
  }
  if (query?.observeSession === undefined) return activity
  let observation: ObservationLike | undefined
  try {
    observation = await query.observeSession(agent.session?.id ?? agent.id ?? '', {
      ...signal === undefined ? {} : { signal },
    })
    const values = observation.projections?.values
    const timing = values?.['subagentTiming'] as TimingLike | undefined
    const usage = values?.['tokenUsage'] as TokenUsageLike | undefined
    const inbox = values?.['inbox'] as InboxLike | undefined
    if (timing !== undefined) {
      const active = timing.active
      const end = running ? now : active?.through ?? now
      const elapsed = timing.settledMs + (active === undefined ? 0 : Math.max(0, end - active.since))
      if (elapsed > 0) activity.elapsedMs = elapsed
      if (timing.lastTurnCompleted !== undefined) activity.completed = timing.lastTurnCompleted
    }
    if (usage !== undefined) {
      const tokens = usage.uncachedInputTokens + usage.outputTokens
        + usage.cacheReadTokens + usage.cacheWriteTokens
      if (tokens > 0) activity.tokens = tokens
    }
    const pending = inbox?.['next-step']?.length
    if (typeof pending === 'number' && pending > 0) activity.pending = pending
    return activity
  } catch (error) {

    if (signal?.aborted === true) throw error
    return activity
  } finally {
    if (observation !== undefined) release(observation)
  }
}

export async function collectSnapshot(
  ctx: StateContextLike,
  openRequestedAt: number,
  now = Date.now(),
  signal?: AbortSignal,
): Promise<AgentStatusSnapshot> {
  const agents = ctx.get?.('agents') as AgentsLike | undefined
  if (agents?.list === undefined) {
    throw new Error('宿主未提供 agents 服务：无法列举存活 agent（agent-status 看板需要 agent 注册表）')
  }
  const subagents = ctx.get?.('subagents') as SubagentsLike | undefined
  const query = ctx.get?.('sessionQuery') as SessionQueryLike | undefined
  const rows = await Promise.all(agents.list().map(async (agent) => {
    const sessionId = agent.session?.id ?? agent.id ?? ''
    const running = agent.status === 'running'
    const rootSessionId = rootOf(subagents, agent)
    const header = agent.session?.header
    const parentSessionId = header?.origin === 'subagent' ? header.parentSession : undefined
    const activity = await readActivity(query, agents, agent, running, now, signal)
    return {
      sessionId,
      ...rootSessionId === undefined ? {} : { rootSessionId },
      ...parentSessionId === undefined ? {} : { parentSessionId },
      name: nameOf(subagents, agent, sessionId),
      status: running ? 'running' as const : 'idle' as const,
      ...activity,
    }
  }))

  rows.sort((left, right) => {
    if (left.status !== right.status) return left.status === 'running' ? -1 : 1
    return left.name.localeCompare(right.name)
  })
  return { ok: true, version: VERSION, at: now, openRequestedAt, agents: rows }
}

export interface StatusCollector {

  snapshot(signal?: AbortSignal): Promise<AgentStatusSnapshot>

  requestOpen(): number

  openRequestedAt(): number
}

export function createCollector(ctx: StateContextLike, ttlMs = STATE_TTL_MS): StatusCollector {
  let cache: { at: number; value: AgentStatusSnapshot } | undefined
  let requestedAt = 0
  return {
    async snapshot(signal) {
      const now = Date.now()
      if (cache !== undefined && now - cache.at < ttlMs) {

        return cache.value.openRequestedAt === requestedAt
          ? cache.value
          : { ...cache.value, openRequestedAt: requestedAt }
      }
      const value = await collectSnapshot(ctx, requestedAt, now, signal)
      cache = { at: now, value }
      return value
    },
    requestOpen() {
      requestedAt = Date.now()
      return requestedAt
    },
    openRequestedAt() {
      return requestedAt
    },
  }
}
