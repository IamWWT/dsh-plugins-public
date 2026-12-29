import type { ReasonCode } from '../shared/contracts.ts'
import { classifyControlError } from './classify.ts'
import { errorCodeOf } from './model-switch.ts'

export interface ResumeDeps {
  readonly sendMessage: (
    sender: unknown,
    childSessionId: string,
    text: string,
    signal: AbortSignal,
  ) => Promise<unknown>
}

export type QuiesceOutcome = 'cold' | 'idle' | 'timeout' | 'skipped' | 'no-hook'

export interface QuiesceDeps {
  readonly getAgent: (sessionId: string) => unknown
}

export async function settleQuiescent(
  deps: QuiesceDeps,
  input: { readonly childSessionId: string; readonly timeoutMs: number; readonly signal?: AbortSignal },
): Promise<QuiesceOutcome> {
  let agent: unknown
  try {
    agent = deps.getAgent(input.childSessionId)
  } catch {
    return 'cold'
  }
  if (agent === null || typeof agent !== 'object') return 'cold'
  const whenIdle = (agent as { whenIdle?: unknown }).whenIdle
  if (typeof whenIdle !== 'function') return 'no-hook'
  const idle = (whenIdle as () => Promise<void>).call(agent)
  const limit = Number.isFinite(input.timeoutMs) && input.timeoutMs > 0 ? input.timeoutMs : 0
  if (limit === 0) {
    void Promise.resolve(idle).catch(() => undefined)
    return 'skipped'
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), limit)
    timer.unref?.()
  })
  const signal = input.signal
  let release: (() => void) | undefined
  const aborted = signal === undefined
    ? undefined
    : new Promise<'timeout'>((resolve) => {
      if (signal.aborted) { resolve('timeout'); return }
      const handler = (): void => resolve('timeout')
      signal.addEventListener('abort', handler, { once: true })
      release = () => signal.removeEventListener('abort', handler)
    })
  try {
    const racers: Promise<'idle' | 'timeout'>[] = [
      Promise.resolve(idle).then(() => 'idle' as const, () => 'idle' as const),
      timeout,
    ]
    if (aborted !== undefined) racers.push(aborted)
    const raced = await Promise.race(racers)
    return raced === 'idle' ? 'idle' : 'timeout'
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    release?.()
  }
}

export type ResumeOutcome =
  | { readonly ok: true; readonly messageId?: string }
  | {
    readonly ok: false
    readonly code: string
    readonly reasonCode: ReasonCode
    readonly retryable: boolean
    readonly message: string
  }

export async function deliverResume(
  deps: ResumeDeps,
  input: {
    readonly parentAgent: unknown
    readonly childSessionId: string
    readonly text: string
    readonly signal: AbortSignal
  },
): Promise<ResumeOutcome> {
  if (input.parentAgent === undefined || input.parentAgent === null) {
    return {
      ok: false,
      code: 'PARENT_OFFLINE',
      reasonCode: 'CONTINUATION_BLOCKED',
      retryable: true,
      message: '父 Agent 不在线：先把这条失败留在台账，等父上线/重启重建后再投（P6 的用途）',
    }
  }
  if (input.text.trim() === '') {
    return { ok: false, code: 'EMPTY_MESSAGE', reasonCode: 'CONTINUATION_BLOCKED', retryable: false, message: '续跑正文为空，拒绝投递' }
  }
  try {
    const receipt = await deps.sendMessage(input.parentAgent, input.childSessionId, input.text, input.signal)
    const messageId = typeof receipt === 'string' && receipt !== '' ? receipt : undefined
    return { ok: true, ...(messageId === undefined ? {} : { messageId }) }
  } catch (error) {
    const code = errorCodeOf(error)
    const verdict = classifyControlError(code, error instanceof Error ? error.message : undefined)
    return {
      ok: false,
      code,
      reasonCode: verdict.reasonCode,
      retryable: verdict.retryable,
      message: error instanceof Error ? error.message : String(error),
    }
  }
}

export async function applyModelSwitch(
  deps: {
    readonly selectModel: (
      childSessionId: string,
      selection: { provider: string; model: string; reasoningEffort?: string },
      authority: { kind: 'ancestor'; agent: unknown },
      signal: AbortSignal,
    ) => Promise<unknown>
  },
  input: {
    readonly parentAgent: unknown
    readonly childSessionId: string
    readonly target: { provider: string; model: string; reasoningEffort?: string }
    readonly signal: AbortSignal
  },
): Promise<ResumeOutcome> {
  try {
    await deps.selectModel(
      input.childSessionId,
      input.target,
      { kind: 'ancestor', agent: input.parentAgent },
      input.signal,
    )
    return { ok: true }
  } catch (error) {
    const code = errorCodeOf(error)
    const verdict = classifyControlError(code, error instanceof Error ? error.message : undefined)
    return {
      ok: false,
      code,
      reasonCode: verdict.reasonCode,
      retryable: verdict.retryable,
      message: error instanceof Error ? error.message : String(error),
    }
  }
}
