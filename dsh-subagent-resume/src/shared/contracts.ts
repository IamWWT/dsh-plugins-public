export type FailureClass =
  | 'transient-rate'
  | 'transient-concurrency'
  | 'transient-server'
  | 'transient-transport'
  | 'transient-max-tokens'
  | 'transient-interrupted'
  | 'route-unavailable'
  | 'route-not-in-catalog'
  | 'capacity-wait'
  | 'continuation-blocked'
  | 'terminal-quota'
  | 'terminal-auth'
  | 'terminal-request'
  | 'terminal-refusal'
  | 'stopped-by-human'
  | 'context-unrecoverable'
  | 'not-resumable'
  | 'persistence-missing'
  | 'tree-unavailable'
  | 'create-bound'
  | 'duplicate-child'
  | 'preset-issue'
  | 'unclassified'

export type ReasonCode =
  | 'TRANSIENT_RATE'
  | 'TRANSIENT_CONCURRENCY'
  | 'TRANSIENT_SERVER'
  | 'TRANSIENT_TRANSPORT'
  | 'TRANSIENT_MAX_TOKENS'
  | 'TRANSIENT_INTERRUPTED'
  | 'ROUTE_UNAVAILABLE'
  | 'ROUTE_NOT_IN_CATALOG'
  | 'ROUTE_ALL_DEAD'
  | 'CAPACITY_WAIT'
  | 'TERMINAL_QUOTA'
  | 'TERMINAL_AUTH'
  | 'TERMINAL_REQUEST'
  | 'TERMINAL_REFUSAL'
  | 'STOPPED_BY_HUMAN'
  | 'CONTEXT_UNRECOVERABLE'
  | 'NOT_RESUMABLE'
  | 'CONTINUATION_BLOCKED'
  | 'PERSISTENCE_MISSING'
  | 'TREE_UNAVAILABLE'
  | 'CREATE_BOUND'
  | 'DUPLICATE_CHILD'
  | 'PRESET_ISSUE'
  | 'TURN_BUDGET_EXCEEDED'
  | 'UNCLASSIFIED'

export type SuggestedAction = 'continue' | 'switch-model' | 'new-allowed' | 'escalate' | 'hold'

export type LedgerState = 'pending' | 'notified' | 'resumed' | 'new-allowed' | 'settled' | 'suppressed'

export interface ResumeRecord {
  readonly version: 1
  readonly dedupeKey: string
  readonly childSessionId: string
  readonly parentSessionId: string
  readonly at: number
  readonly stopReason: string
  readonly errorCode?: string
  readonly errorStatus?: number
  readonly failureSig: string
  readonly class: FailureClass
  readonly reasonCode: ReasonCode
  readonly suggestedAction: SuggestedAction
  readonly notified: number
  readonly attempts: number
  readonly state: LedgerState
  readonly agentName?: string
  readonly lastTurnEndSeq?: number
  readonly newReason?: ReasonCode
  readonly holdUntil?: number
  readonly source?: 'event' | 'rebuild' | 'tool'
}

export interface ClassifyInput {
  readonly stopReason?: string
  readonly errorCode?: string
  readonly errorStatus?: number
  readonly errorMessage?: string
  readonly cancelCauseKind?: string
  readonly descriptorMode?: string
}

export interface ClassifyResult {
  readonly failure: boolean
  readonly class?: FailureClass
  readonly reasonCode?: ReasonCode
  readonly action?: SuggestedAction
  readonly why: string
}

export interface ControlVerdict {
  readonly class: FailureClass
  readonly reasonCode: ReasonCode
  readonly action: SuggestedAction
  readonly retryable: boolean
  readonly why: string
}

export interface ModelSelection {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

export interface CandidateCapability {
  readonly contextWindow?: number
  readonly supportsReasoning?: boolean
  readonly supportsTools?: 'declared' | 'unsupported' | 'unknown'
  readonly costTier?: number
}

export interface ProbeResult {
  readonly alive: boolean
  readonly at: number
  readonly code?: string
  readonly capability?: CandidateCapability
}

export interface RankedCandidate {
  readonly selection: ModelSelection
  readonly capability: CandidateCapability
  readonly order: number
  readonly score: number
}

export interface NoticeFields {
  readonly child: string
  readonly name: string
  readonly class: FailureClass
  readonly code: ReasonCode
  readonly action: SuggestedAction
  readonly err: string
  readonly at: string
  readonly newReason?: ReasonCode
}

export const NOTICE_PREFIX = '【子代理续跑】'

export const NOTICE_LINE_PATTERN =
  /^【子代理续跑】 child=\S+ name=\S* class=\S+ code=\S+ action=(continue|switch-model|new-allowed|escalate) err=\S+ at=\S+/

export const NEW_REASON_CODES: readonly ReasonCode[] = ['NOT_RESUMABLE', 'CONTEXT_UNRECOVERABLE', 'TURN_BUDGET_EXCEEDED']

export const AUTO_RESUME_CLASSES: readonly FailureClass[] = [
  'transient-rate',
  'transient-concurrency',
  'transient-server',
  'transient-transport',
  'transient-max-tokens',
  'transient-interrupted',
]

export interface LedgerFilter {
  readonly parentSessionId?: string
  readonly childSessionId?: string
  readonly state?: LedgerState
}
