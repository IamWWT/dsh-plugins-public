export interface AgentStatusRow {

  readonly sessionId: string

  readonly rootSessionId?: string

  readonly parentSessionId?: string

  readonly name: string

  readonly description?: string

  readonly status: 'running' | 'idle'

  readonly elapsedMs?: number

  readonly turn?: number

  readonly stepOpen?: boolean

  readonly tokens?: number

  readonly pending?: number

  readonly completed?: boolean
}

export interface AgentStatusSnapshot {
  readonly ok: true
  readonly version: string

  readonly at: number

  readonly openRequestedAt: number

  readonly agents: readonly AgentStatusRow[]
}

export interface AgentStatusFailure {
  readonly ok: false
  readonly version: string
  readonly at: number
  readonly error: string
}

export type AgentStatusResponse = AgentStatusSnapshot | AgentStatusFailure
