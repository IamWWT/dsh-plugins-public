export const GATEWAY_STATUS = [502, 503, 504] as const

export function gatewayMessage(status: number): string {
  return `网关错误 ${status}`
}

export function gatewayHint(status: number, contentType?: string): string {
  const type = contentType === undefined || contentType === '' ? '未知' : contentType.split(';')[0]?.trim() ?? contentType
  return `服务可能正在重启或网关超时（HTTP ${status}，content-type ${type}）：几秒后重试即可；`
    + '持续出现就看 DSH 本体是否在重启（`systemctl --user status dsh-web`）或隧道是否在换节点'
}

export type ResponseClass =

  | { kind: 'json' }

  | { kind: 'empty' }

  | { kind: 'gateway'; status: number; message: string; hint: string; contentType?: string }

  | { kind: 'non-json'; status: number; message: string; hint: string; contentType?: string }

export function classifyResponse(status: number, contentType: string | undefined, text: string): ResponseClass {
  const trimmed = text.trim()
  if (trimmed !== '') {
    try {
      JSON.parse(trimmed)
      return { kind: 'json' }
    } catch {

    }
  } else {
    return { kind: 'empty' }
  }
  const type = contentType === undefined || contentType === '' ? undefined : contentType
  const isGateway = (GATEWAY_STATUS as readonly number[]).includes(status)
  if (isGateway) {
    return {
      kind: 'gateway',
      status,
      message: gatewayMessage(status),
      hint: gatewayHint(status, type),
      ...(type === undefined ? {} : { contentType: type }),
    }
  }
  return {
    kind: 'non-json',
    status,
    message: `响应不是 JSON（HTTP ${status}）`,
    hint: `content-type ${type ?? '未知'}：多半是反向代理/网关的提示页，不是本插件的响应；几秒后重试，`
      + '持续失败就看 DSH 本体日志与隧道状态',
    ...(type === undefined ? {} : { contentType: type }),
  }
}

export interface RetryPlan {

  retries: number

  delays: readonly number[]
}

export const READ_RETRY_PLAN: RetryPlan = { retries: 2, delays: [300, 800] }

export function retryDelay(plan: RetryPlan, attempt: number): number {
  if (plan.delays.length === 0) return 0
  const index = Math.min(Math.max(0, attempt - 1), plan.delays.length - 1)
  return plan.delays[index] as number
}

export type RawResponse =
  | { kind: 'response'; status: number; ok: boolean; text: string; contentType?: string }

  | { kind: 'network'; message: string; hint?: string }

export interface HttpFailure {
  message: string
  hint?: string
  status?: number
  contentType?: string
  retryable: boolean
}

export type RequestOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; failure: HttpFailure }

export async function requestJson<T>(options: {
  send(): Promise<RawResponse>
  retry?: boolean
  sleep?(ms: number): Promise<void>
}): Promise<RequestOutcome<T>> {
  const plan = options.retry === true ? READ_RETRY_PLAN : { retries: 0, delays: [] as number[] }
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  let attempt = 0
  for (;;) {
    const raw = await options.send()
    let failure: HttpFailure
    if (raw.kind === 'network') {
      failure = { message: raw.message, retryable: true, ...(raw.hint === undefined ? {} : { hint: raw.hint }) }
    } else {
      const classified = classifyResponse(raw.status, raw.contentType, raw.text)
      if (classified.kind === 'gateway' || classified.kind === 'non-json') {
        failure = {
          message: classified.message,
          hint: classified.hint,
          status: classified.status,
          ...(classified.contentType === undefined ? {} : { contentType: classified.contentType }),
          retryable: classified.kind === 'gateway',
        }
      } else {

        const body = classified.kind === 'empty' ? {} : (JSON.parse(raw.text) as unknown)
        const payload = body as { ok?: boolean; error?: string; hint?: string }
        if (!raw.ok || payload.ok === false) {
          failure = {
            message: payload.error ?? `HTTP ${raw.status}`,
            status: raw.status,
            retryable: false,
            ...(payload.hint === undefined ? {} : { hint: payload.hint }),
          }
        } else {
          return { ok: true, value: body as T }
        }
      }
    }
    if (!failure.retryable || attempt >= plan.retries) return { ok: false, failure }
    attempt += 1
    await sleep(retryDelay(plan, attempt))
  }
}

export function nextPollDelay(failures: number, baseMs: number, maxMs = 5000): number {
  if (failures <= 0) return baseMs

  return Math.max(baseMs, Math.min(maxMs, baseMs * 2 ** Math.min(failures, 4)))
}
