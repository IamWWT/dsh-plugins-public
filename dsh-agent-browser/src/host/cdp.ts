
export class CdpError extends Error {
  readonly code: number
  readonly method: string
  constructor(method: string, message: string, code = 0) {
    super(`${method}: ${message}`)
    this.name = 'CdpError'
    this.method = method
    this.code = code
  }
}

interface Pending {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

export type CdpListener = (params: Record<string, unknown>, sessionId: string | undefined) => void

export class CdpConnection {
  private readonly socket: WebSocket
  private readonly timeoutMs: number
  private readonly pending = new Map<number, Pending>()
  private readonly listeners = new Map<string, Set<CdpListener>>()
  private nextId = 1
  private closed = false
  private closeReason = ''

  private constructor(socket: WebSocket, timeoutMs: number) {
    this.socket = socket
    this.timeoutMs = timeoutMs
    socket.addEventListener('message', (event: MessageEvent) => this.onMessage(event))
    socket.addEventListener('close', () => this.onClose('websocket closed'))
    socket.addEventListener('error', () => this.onClose('websocket error'))
  }

  static async connect(url: string, timeoutMs = 15_000): Promise<CdpConnection> {
    const socket = new WebSocket(url)
    const connection = new CdpConnection(socket, timeoutMs)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        try { socket.close() } catch {  }
        reject(new CdpError('connect', `建连超时 ${timeoutMs}ms（${url}）`))
      }, timeoutMs)
      const settle = (ok: boolean, reason?: string): void => {
        clearTimeout(timer)
        socket.removeEventListener('open', onOpen)
        socket.removeEventListener('error', onError)
        socket.removeEventListener('close', onCloseEarly)
        if (ok) resolve()
        else reject(new CdpError('connect', `建连失败：${reason ?? 'unknown'}（${url}）`))
      }
      const onOpen = (): void => settle(true)
      const onError = (): void => settle(false, 'websocket error')
      const onCloseEarly = (): void => settle(false, 'websocket closed before open')
      if (socket.readyState === WebSocket.OPEN) { settle(true); return }
      socket.addEventListener('open', onOpen)
      socket.addEventListener('error', onError)
      socket.addEventListener('close', onCloseEarly)
    })
    return connection
  }

  get alive(): boolean {
    return !this.closed && this.socket.readyState === WebSocket.OPEN
  }

  get reason(): string {
    return this.closeReason
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs?: number): Promise<T> {
    if (this.closed || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new CdpError(method, `连接已关闭（${this.closeReason || 'unknown'}）`))
    }
    const id = this.nextId++
    const message: Record<string, unknown> = { id, method, params }
    if (sessionId !== undefined) message.sessionId = sessionId
    const budget = timeoutMs ?? this.timeoutMs
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new CdpError(method, `超时 ${budget}ms`))
      }, budget)
      this.pending.set(id, {
        method,
        resolve: value => resolve(value as T),
        reject,
        timer,
      })
      try {
        this.socket.send(JSON.stringify(message))
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(new CdpError(method, error instanceof Error ? error.message : String(error)))
      }
    })
  }

  on(method: string, listener: CdpListener): () => void {
    const set = this.listeners.get(method) ?? new Set<CdpListener>()
    set.add(listener)
    this.listeners.set(method, set)
    return () => { set.delete(listener) }
  }

  close(): void {
    if (this.closed) return
    this.onClose('closed by plugin')
    try { this.socket.close() } catch {  }
  }

  private onMessage(event: MessageEvent): void {
    if (typeof event.data !== 'string') return
    let payload: Record<string, unknown>
    try {
      payload = JSON.parse(event.data) as Record<string, unknown>
    } catch {
      return
    }
    const id = payload.id
    if (typeof id === 'number') {
      const pending = this.pending.get(id)
      if (pending === undefined) return
      this.pending.delete(id)
      clearTimeout(pending.timer)
      const error = payload.error as { message?: unknown; code?: unknown } | undefined
      if (error !== undefined) {
        const text = typeof error.message === 'string' ? error.message : 'protocol error'
        const code = typeof error.code === 'number' ? error.code : 0
        pending.reject(new CdpError(pending.method, text, code))
        return
      }
      pending.resolve(payload.result ?? {})
      return
    }
    const method = payload.method
    if (typeof method !== 'string') return
    const set = this.listeners.get(method)
    if (set === undefined || set.size === 0) return
    const params = (payload.params ?? {}) as Record<string, unknown>
    const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : undefined
    for (const listener of [...set]) {
      try {
        listener(params, sessionId)
      } catch {
      }
    }
  }

  private onClose(reason: string): void {
    if (this.closed) return
    this.closed = true
    this.closeReason = reason
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.reject(new CdpError(pending.method, `连接已关闭（${reason}）`))
      this.pending.delete(id)
    }
  }
}
