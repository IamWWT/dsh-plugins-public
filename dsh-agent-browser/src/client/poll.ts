import type { PanelState } from '../shared/contracts.ts'
import { IDLE_POLL_MS, PANEL_POLL_MS, ROUTES } from '../shared/constants.ts'

export function supportsTabs(state: PanelState | undefined): boolean {
  return Array.isArray((state as { tabs?: unknown } | undefined)?.tabs)
}

export interface PollSnapshot {
  state?: PanelState
  error: string
  failures: number
  at: number
}

export type PollListener = (snapshot: PollSnapshot) => void

export interface PollOptions {
  interval?: number
}

const REQUEST_TIMEOUT_MS = 1_500
const MAX_BACKOFF_MS = 5_000
const MIN_INTERVAL_MS = 100

const listeners = new Map<PollListener, number>()
let timer: ReturnType<typeof setTimeout> | undefined
let inFlight = false
let stopped = true
let snapshot: PollSnapshot = { error: '', failures: 0, at: 0 }

function normalizeInterval(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < MIN_INTERVAL_MS) return PANEL_POLL_MS
  return Math.round(value)
}

function effectiveInterval(): number {
  let interval = Number.POSITIVE_INFINITY
  for (const value of listeners.values()) {
    if (value < interval) interval = value
  }
  return Number.isFinite(interval) ? interval : IDLE_POLL_MS
}

function publish(next: PollSnapshot): void {
  snapshot = next
  for (const listener of [...listeners.keys()]) {
    try {
      listener(snapshot)
    } catch {
    }
  }
}

async function fetchState(): Promise<PanelState> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(ROUTES.state, {
      signal: controller.signal,
      cache: 'no-store',
      headers: { accept: 'application/json' },
    })
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null
    if (response.status === 401 || response.status === 403) {
      throw new Error(`宿主拒绝访问（HTTP ${response.status}）：请先在本页完成登录/配对`)
    }
    if (response.status === 404) {
      throw new Error('宿主没有 /api/agent-browser.state 路由：dsh-agent-browser 的主机插件未加载或未生效（需重启本体）')
    }
    if (!response.ok || body === null || body.ok !== true) {
      const detail = body !== null && typeof body.error === 'string' ? body.error : `HTTP ${response.status}`
      throw new Error(detail)
    }
    return body as unknown as PanelState
  } finally {
    clearTimeout(timeout)
  }
}

async function tick(): Promise<void> {
  if (stopped || inFlight) return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => { void tick() }, effectiveInterval())
    return
  }
  inFlight = true
  try {
    const state = await fetchState()
    publish({ state, error: '', failures: 0, at: Date.now() })
  } catch (error) {
    const message = error instanceof DOMException && error.name === 'AbortError'
      ? `请求超时（${REQUEST_TIMEOUT_MS}ms）`
      : (error instanceof Error ? error.message : String(error))
    const failures = snapshot.failures + 1
    publish({ state: snapshot.state, error: message, failures, at: Date.now() })
  } finally {
    inFlight = false
    if (!stopped) schedule()
  }
}

function schedule(): void {
  if (stopped) return
  const base = effectiveInterval()
  const backoff = snapshot.failures > 0
    ? Math.min(MAX_BACKOFF_MS, base * 2 ** Math.min(snapshot.failures, 4))
    : base
  if (timer !== undefined) clearTimeout(timer)
  timer = setTimeout(() => { void tick() }, backoff)
}

function reschedule(): void {
  if (stopped || inFlight) return
  schedule()
}

export function subscribeState(listener: PollListener, options?: PollOptions): () => void {
  listeners.set(listener, normalizeInterval(options?.interval))
  listener(snapshot)
  if (stopped) {
    stopped = false
    schedule()
  } else {
    reschedule()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      stopped = true
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      snapshot = { state: snapshot.state, error: '', failures: 0, at: snapshot.at }
    } else {
      reschedule()
    }
  }
}

export function refreshNow(): void {
  if (stopped) return
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
  void tick()
}

export function screenshotUrl(rev: number): string {
  return `${ROUTES.screenshot}?rev=${rev}`
}

export function screenshotUrlForTab(rev: number, tab: string): string {
  const base = `${ROUTES.screenshot}?rev=${rev}`
  return tab === '' ? base : `${base}&tab=${encodeURIComponent(tab)}`
}
