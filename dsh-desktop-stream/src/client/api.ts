import {
  ROUTES, WS_H264_PATH, WS_PATH,
  type AuditResult, type InputReport, type PresetId, type QualityLevel, type StartResult, type StatusResult,
  type StopResult, type StreamScale, type WindowsResult,
} from '../shared/contracts.ts'
import { requestJson, type RawResponse } from '../shared/net.ts'
import type { InputEvent } from '../shared/input.ts'

const TIMEOUT_MS = 8000

export class ApiError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
    readonly status?: number,

    readonly contentType?: string,

    readonly retryable?: boolean,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

interface CallOptions {
  method?: 'GET' | 'POST'
  body?: string

  retry?: boolean
}

async function send(path: string, options: CallOptions): Promise<RawResponse> {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, TIMEOUT_MS)
  try {
    const response = await fetch(path, {
      method: options.method ?? 'GET',
      ...(options.body === undefined ? {} : { body: options.body }),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'content-type': 'application/json' },
    })
    const text = await response.text()
    const contentType = response.headers.get('content-type') ?? undefined
    return {
      kind: 'response',
      status: response.status,
      ok: response.ok,
      text,
      ...(contentType === undefined ? {} : { contentType }),
    }
  } catch (error) {
    const aborted = error instanceof DOMException && error.name === 'AbortError'
    return {
      kind: 'network',
      message: aborted ? `请求超时（${TIMEOUT_MS / 1000}s）：${path}` : `请求失败：${path}`,
      hint: aborted
        ? '确认 DSH 本体仍在运行；串流依赖宿主进程托管 x11vnc'
        : '检查网络/本机 DSH 是否重启中，几秒后重试',
    }
  } finally {
    clearTimeout(timer)
  }
}

async function call<T>(path: string, options: CallOptions = {}): Promise<T> {
  const outcome = await requestJson<T>({
    send: () => send(path, options),
    retry: options.retry === true,
  })
  if (outcome.ok) return outcome.value
  const failure = outcome.failure
  throw new ApiError(
    failure.message,
    failure.hint,
    failure.status,
    failure.contentType,
    failure.retryable,
  )
}

export async function fetchStatus(): Promise<StatusResult> {
  return call<StatusResult>(ROUTES.status, { method: 'GET', retry: true })
}

export async function startStream(viewOnly: boolean, windowId?: string): Promise<StartResult> {
  const body = windowId === undefined ? { viewOnly } : { viewOnly, windowId }

  return call<StartResult>(ROUTES.start, { method: 'POST', body: JSON.stringify(body) })
}

export async function fetchWindows(): Promise<WindowsResult> {
  return call<WindowsResult>(ROUTES.windows, { method: 'GET' })
}

export async function stopStream(): Promise<StopResult> {
  return call<StopResult>(ROUTES.stop, { method: 'POST', body: '{}' })
}

export async function reportInput(): Promise<void> {
  await call<{ ok: true }>(ROUTES.input, { method: 'POST', body: '{}' })
}

export async function postInputEvents(events: InputEvent[]): Promise<InputReport> {
  return call<InputReport>(ROUTES.inputEvent, { method: 'POST', body: JSON.stringify({ events }) })
}

export interface SessionPatch {
  manual?: boolean
  frameRate?: number
  quality?: QualityLevel
  scale?: StreamScale
  preset?: PresetId | null
  unlock?: boolean
}

export async function postSession(patch: SessionPatch): Promise<StatusResult> {
  return call<StatusResult>(ROUTES.session, { method: 'POST', body: JSON.stringify(patch) })
}

export async function fetchAudit(limit = 30): Promise<AuditResult> {
  return call<AuditResult>(`${ROUTES.audit}?limit=${String(limit)}`, { method: 'GET', retry: true })
}

export function h264WsUrl(windowId?: string | null, control = false): string {
  const url = new URL(streamWsUrl())
  url.pathname = WS_H264_PATH
  if (windowId === undefined || windowId === null || windowId === '') url.searchParams.set('screen', '1')
  else url.searchParams.set('windowId', windowId)
  if (control) url.searchParams.set('control', '1')
  return url.toString()
}

export function streamWsUrl(): string {
  if (typeof location !== 'undefined' && (location.protocol === 'http:' || location.protocol === 'https:')) {
    const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${scheme}//${location.host}${WS_PATH}`
  }
  throw new ApiError(
    '当前页面不是 http(s) 载体，无法建立桌面串流 WebSocket',
    '本插件针对 DSH web（浏览器/隧道）设计；桌面版请用浏览器打开 DSH web 地址',
  )
}
