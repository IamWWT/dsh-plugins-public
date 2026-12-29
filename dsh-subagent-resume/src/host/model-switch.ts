import type { CandidateCapability, ModelSelection, ProbeResult, RankedCandidate } from '../shared/contracts.ts'

export interface ProbeDeps {
  readonly resolve: (selection: ModelSelection, signal: AbortSignal) => Promise<{
    readonly contextWindow?: number
    readonly supportsReasoning?: boolean
  }>
  readonly now: () => number
  readonly ttlMs: number
  readonly timeoutMs: number
}

export interface HealthProbe {
  probe(selection: ModelSelection, signal: AbortSignal): Promise<ProbeResult & { readonly cached: boolean }>
  cacheSize(): number
  clear(): void
}

export function routeKeyOf(selection: ModelSelection): string {
  return `${selection.provider}/${selection.model}`
}

export function errorCodeOf(error: unknown): string {
  if (error !== null && typeof error === 'object') {
    const code = (error as { code?: unknown }).code
    if (typeof code === 'string' && code.trim() !== '') return code.trim()
    const name = (error as { name?: unknown }).name
    if (typeof name === 'string' && name !== 'Error') return name
  }
  return 'UNAVAILABLE'
}

export function createHealthProbe(deps: ProbeDeps): HealthProbe {
  const cache = new Map<string, ProbeResult>()

  return {
    async probe(selection, signal) {
      const key = routeKeyOf(selection)
      const now = deps.now()
      const cached = cache.get(key)
      if (cached !== undefined && now - cached.at < deps.ttlMs) {
        return { ...cached, cached: true }
      }
      const timeout = AbortSignal.timeout(deps.timeoutMs)
      const combined = AbortSignal.any([signal, timeout])
      try {
        const info = await deps.resolve(selection, combined)
        const capability: CandidateCapability = {
          ...(info.contextWindow === undefined ? {} : { contextWindow: info.contextWindow }),
          ...(info.supportsReasoning === undefined ? {} : { supportsReasoning: info.supportsReasoning }),
        }
        const result: ProbeResult = { alive: true, at: deps.now(), capability }
        cache.set(key, result)
        return { ...result, cached: false }
      } catch (error) {
        const result: ProbeResult = { alive: false, at: deps.now(), code: errorCodeOf(error) }
        cache.set(key, result)
        return { ...result, cached: false }
      }
    },
    cacheSize() {
      return cache.size
    },
    clear() {
      cache.clear()
    },
  }
}

export interface RankWeights {
  readonly context: number
  readonly tools: number
  readonly reasoning: number
  readonly cost: number
}

export const DEFAULT_RANK_WEIGHTS: RankWeights = { context: 0.4, tools: 0.25, reasoning: 0.2, cost: 0.15 }

export function parseRankWeights(text: string): RankWeights {
  const out = { ...DEFAULT_RANK_WEIGHTS } as { -readonly [K in keyof RankWeights]: number }
  for (const part of text.split(',')) {
    const [rawKey, rawValue] = part.split('=')
    const key = (rawKey ?? '').trim().toLowerCase()
    const value = Number((rawValue ?? '').trim())
    if (!Number.isFinite(value) || value < 0) continue
    if (key === 'context') out.context = value
    else if (key === 'tools') out.tools = value
    else if (key === 'reasoning') out.reasoning = value
    else if (key === 'cost') out.cost = value
  }
  return out
}

export function parseRouteMap(text: string): ReadonlyMap<string, string> {
  const out = new Map<string, string>()
  for (const part of text.split(',')) {
    const idx = part.lastIndexOf('=')
    if (idx <= 0) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (key === '' || value === '') continue
    out.set(key, value)
  }
  return out
}

export function parseModelAllowlist(text: string): readonly ModelSelection[] {
  const out: ModelSelection[] = []
  for (const part of text.split(',')) {
    const item = part.trim()
    if (item === '') continue
    const slash = item.indexOf('/')
    if (slash <= 0 || slash === item.length - 1) continue
    out.push({ provider: item.slice(0, slash).trim(), model: item.slice(slash + 1).trim() })
  }
  return out
}

export function costScore(tier: number | undefined): number {
  if (tier === undefined || !Number.isFinite(tier)) return 0.5
  if (tier <= 1) return 1
  if (tier === 2) return 0.7
  if (tier === 3) return 0.4
  return 0.1
}

export function toolScore(support: CandidateCapability['supportsTools']): number {
  if (support === 'declared') return 1
  if (support === 'unsupported') return 0
  return 0.5
}

export function reasoningScore(supports: boolean | undefined): number {
  if (supports === true) return 1
  if (supports === false) return 0
  return 0.5
}

export function rankCandidates(
  entries: readonly { readonly selection: ModelSelection; readonly capability: CandidateCapability }[],
  weights: RankWeights,
): readonly RankedCandidate[] {
  if (entries.length === 0) return []
  const maxContext = entries.reduce((max, entry) => {
    const value = entry.capability.contextWindow
    return typeof value === 'number' && Number.isFinite(value) && value > max ? value : max
  }, 0)
  const total = weights.context + weights.tools + weights.reasoning + weights.cost
  const divisor = total > 0 ? total : 1
  const scored = entries.map((entry, order) => {
    const cw = entry.capability.contextWindow
    const contextPart = maxContext > 0 && typeof cw === 'number' && Number.isFinite(cw) ? cw / maxContext : 0.5
    const score = (
      weights.context * contextPart
      + weights.tools * toolScore(entry.capability.supportsTools)
      + weights.reasoning * reasoningScore(entry.capability.supportsReasoning)
      + weights.cost * costScore(entry.capability.costTier)
    ) / divisor
    return { selection: entry.selection, capability: entry.capability, order, score }
  })
  return scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    const cwA = a.capability.contextWindow ?? 0
    const cwB = b.capability.contextWindow ?? 0
    if (cwB !== cwA) return cwB - cwA
    return a.order - b.order
  })
}

export type SwitchPlan =
  | { readonly kind: 'switch'; readonly target: ModelSelection; readonly capability: CandidateCapability; readonly ranked: readonly RankedCandidate[] }
  | { readonly kind: 'keep'; readonly why: string }
  | { readonly kind: 'dead'; readonly why: string; readonly probed: readonly string[] }

export interface PlanSwitchDeps {
  readonly probe: HealthProbe
  readonly weights: RankWeights
  readonly candidateLimit: number
  readonly costTiers: ReadonlyMap<string, string>
  readonly toolSupport: ReadonlyMap<string, string>
}

export function capabilityOf(
  selection: ModelSelection,
  resolved: CandidateCapability | undefined,
  deps: Pick<PlanSwitchDeps, 'costTiers' | 'toolSupport'>,
): CandidateCapability {
  const key = routeKeyOf(selection)
  const tierRaw = deps.costTiers.get(key)
  const tier = tierRaw === undefined ? undefined : Number(tierRaw)
  const toolRaw = deps.toolSupport.get(key)
  const supportsTools: CandidateCapability['supportsTools'] = toolRaw === 'tools'
    ? 'declared'
    : toolRaw === 'no-tools'
      ? 'unsupported'
      : 'unknown'
  return {
    ...(resolved?.contextWindow === undefined ? {} : { contextWindow: resolved.contextWindow }),
    ...(resolved?.supportsReasoning === undefined ? {} : { supportsReasoning: resolved.supportsReasoning }),
    supportsTools,
    ...(tier === undefined || !Number.isFinite(tier) ? {} : { costTier: tier }),
  }
}

export async function planModelSwitch(
  input: {
    readonly candidates: readonly ModelSelection[]
    readonly current?: ModelSelection
    readonly signal: AbortSignal
  },
  deps: PlanSwitchDeps,
): Promise<SwitchPlan> {
  const currentKey = input.current === undefined ? undefined : routeKeyOf(input.current)
  const pool = input.candidates
    .filter(candidate => routeKeyOf(candidate) !== currentKey)
    .slice(0, Math.max(1, deps.candidateLimit))
  if (pool.length === 0) {
    return { kind: 'dead', why: '候选集为空：宿主 llm 目录里没有可换的路由（探不通的永不选）', probed: [] }
  }
  const alive: { selection: ModelSelection; capability: CandidateCapability }[] = []
  const probed: string[] = []
  for (const candidate of pool) {
    if (input.signal.aborted) return { kind: 'keep', why: '探测被取消（调用方 abort）' }
    const result = await deps.probe.probe(candidate, input.signal)
    probed.push(`${routeKeyOf(candidate)}=${result.alive ? 'alive' : `dead:${result.code ?? '?'}`}`)
    if (!result.alive) continue
    alive.push({ selection: candidate, capability: capabilityOf(candidate, result.capability, deps) })
  }
  if (alive.length === 0) {
    return {
      kind: 'dead',
      why: `候选全部探不通（${probed.join(', ')}）：探不通的永不选`,
      probed,
    }
  }
  const ranked = rankCandidates(alive, deps.weights)
  const top = ranked[0]
  return { kind: 'switch', target: top.selection, capability: top.capability, ranked }
}
