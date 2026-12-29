import type { AgentStatusResponse, AgentStatusSnapshot } from '../shared/contracts.ts'
import { IDLE_POLL_MS, PANEL_POLL_MS, ROUTES } from '../shared/constants.ts'

export interface PollSnapshot {
  readonly state?: AgentStatusSnapshot

  readonly error?: string

  readonly at: number
}

type Listener = (snapshot: PollSnapshot) => void

const REQUEST_TIMEOUT_MS = 1_500

const intervals = new Map<Listener, number>()
let timer: ReturnType<typeof setTimeout> | undefined
let last: PollSnapshot | undefined
let inFlight = false

function currentInterval(): number {
  let value = Number.POSITIVE_INFINITY
  for (const interval of intervals.values()) value = Math.min(value, interval)
  return Number.isFinite(value) ? value : IDLE_POLL_MS
}

function schedule(): void {
  if (intervals.size === 0) return
  if (timer !== undefined) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = undefined
    void tick()
  }, currentInterval())
}

function publish(snapshot: PollSnapshot): void {
  last = snapshot
  for (const listener of intervals.keys()) {
    try {
      listener(snapshot)
    } catch {
    }
  }
}

async function fetchState(): Promise<PollSnapshot> {
  const controller = new AbortController()
  const timeout = setTimeout(() => { controller.abort() }, REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(ROUTES.state, {
      method: 'GET',
      headers: { accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    })
    const body = await response.json() as AgentStatusResponse
    if (body.ok === true) return { state: body, at: Date.now() }
    return { error: body.error, at: Date.now() }
  } catch (error) {
    const message = controller.signal.aborted
      ? `请求超时（${REQUEST_TIMEOUT_MS}ms）：宿主可能正忙`
      : error instanceof Error ? error.message : String(error)
    return { error: message, at: Date.now() }
  } finally {
    clearTimeout(timeout)
  }
}

async function tick(): Promise<void> {
  if (inFlight) {
    schedule()
    return
  }
  inFlight = true
  try {
    publish(await fetchState())
  } finally {
    inFlight = false
    schedule()
  }
}

export function subscribe(listener: Listener, options: { interval?: number } = {}): () => void {
  intervals.set(listener, options.interval ?? PANEL_POLL_MS)
  if (last !== undefined) {
    try {
      listener(last)
    } catch {
    }
  }

  void tick()
  return () => {
    intervals.delete(listener)
    if (intervals.size === 0 && timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }
}

export function lastSnapshot(): PollSnapshot | undefined {
  return last
}

export function refreshNow(): void {
  void tick()
}
