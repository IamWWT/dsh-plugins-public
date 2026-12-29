interface EventLike {
  readonly type?: unknown
  readonly data?: unknown
  readonly seq?: unknown
}

export interface SessionLike {
  readonly id?: unknown
  readonly header?: {
    readonly id?: unknown
    readonly origin?: unknown
    readonly parentSession?: unknown
  }
}

export interface TurnEndFacts {
  readonly sessionId: string
  readonly parentSessionId?: string
  readonly stopReason?: string
  readonly errorCode?: string
  readonly errorStatus?: number
  readonly errorMessage?: string
  readonly cancelCauseKind?: string
  readonly seq?: number
}

export function sessionIdOf(session: SessionLike | undefined): string | undefined {
  const id = session?.id ?? session?.header?.id
  return typeof id === 'string' && id !== '' ? id : undefined
}

export function isSubagentSession(session: SessionLike | undefined): boolean {
  return session?.header?.origin === 'subagent'
}

export function parentSessionOf(session: SessionLike | undefined): string | undefined {
  const parent = session?.header?.parentSession
  return typeof parent === 'string' && parent !== '' ? parent : undefined
}

export function readTurnEnd(session: SessionLike | undefined, event: unknown): TurnEndFacts | undefined {
  const ev = event as EventLike | undefined
  if (typeof ev?.type !== 'string' || ev.type !== 'turn/end') return undefined
  const sessionId = sessionIdOf(session)
  if (sessionId === undefined) return undefined
  const data = (ev.data ?? {}) as Record<string, unknown>
  const rawReason = data.reason
  const reason = rawReason !== null && typeof rawReason === 'object' ? rawReason as Record<string, unknown> : undefined
  const stopReason = typeof reason?.kind === 'string'
    ? reason.kind
    : typeof rawReason === 'string' ? rawReason : undefined
  const error = reason?.error !== null && typeof reason?.error === 'object'
    ? reason.error as Record<string, unknown>
    : undefined
  const cancel = reason?.reason
  const cancelCauseKind = cancel !== null && typeof cancel === 'object'
    ? (typeof (cancel as Record<string, unknown>).kind === 'string' ? (cancel as Record<string, unknown>).kind as string : undefined)
    : undefined
  const code = typeof error?.code === 'string' && error.code.trim() !== '' ? error.code.trim() : undefined
  const status = typeof error?.status === 'number' && Number.isFinite(error.status) ? error.status : undefined
  const message = typeof error?.message === 'string' && error.message.trim() !== '' ? error.message.trim() : undefined
  const seq = typeof ev.seq === 'number' && Number.isFinite(ev.seq) ? ev.seq : undefined
  return {
    sessionId,
    ...(parentSessionOf(session) === undefined ? {} : { parentSessionId: parentSessionOf(session) as string }),
    ...(stopReason === undefined ? {} : { stopReason }),
    ...(code === undefined ? {} : { errorCode: code }),
    ...(status === undefined ? {} : { errorStatus: status }),
    ...(message === undefined ? {} : { errorMessage: message }),
    ...(cancelCauseKind === undefined ? {} : { cancelCauseKind }),
    ...(seq === undefined ? {} : { seq }),
  }
}

export function isAbnormalEnd(facts: TurnEndFacts): boolean {
  return facts.stopReason !== undefined && facts.stopReason !== 'completed' && facts.stopReason !== 'forked'
}
