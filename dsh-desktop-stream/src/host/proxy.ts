import { connect, type Socket } from 'node:net'
import type { Duplex } from 'node:stream'
import { randomBytes } from 'node:crypto'
import {
  encodeBinary, encodeClose, encodeFrame, FrameReader, negotiateHandshake, OPCODE, rejectionResponse, WsProtocolError,
  type HandshakeRequestLike,
} from './ws.ts'
import type { ClientSummary } from '../shared/contracts.ts'

interface ClientRecord {
  id: string
  ip?: string
  ua?: string
  connectedAt: string
  connectedAtMs: number
  viewOnly: boolean
  bytesToServer: number
  bytesToClient: number
  inputs: number
  lastInputAtMs: number
  socket: Duplex
  upstream?: Socket

  maxStallMs: number

  rttMs?: number

  lastSeenAtMs: number
}

export interface NetworkSnapshot {

  bytesToClient: number

  rttMs: number | null

  stallMs: number

  clients: number
}

interface PendingPing {
  atMs: number
}

export interface ProxyEvents {

  onOpen?(summary: ClientSummary): void

  onClose?(summary: ClientSummary, durationMs: number): void

  onIdle?(): void
  onWarn?(message: string): void
}

export interface AttachOptions {
  req: HandshakeRequestLike
  socket: Duplex
  head: Buffer

  port: number

  viewOnly: boolean

  peerId?: string
}

export function sourceIp(headers: HandshakeRequestLike['headers']): string | undefined {
  const pick = (name: string): string | undefined => {
    const value = headers[name]
    return Array.isArray(value) ? value[0] : value
  }
  return pick('cf-connecting-ip') ?? pick('cf-connecting-ipv6') ?? pick('x-forwarded-for')?.split(',')[0]?.trim()
}

export class StreamProxy {
  private readonly clients = new Map<string, ClientRecord>()

  private readonly readers = new Map<string, FrameReader>()

  private readonly pings = new Map<string, PendingPing>()

  private pingSeq = 0

  constructor(private readonly events: ProxyEvents = {}) {}

  list(): ClientSummary[] {
    return [...this.clients.values()].map((record) => ({
      id: record.id,
      ...(record.ip === undefined ? {} : { ip: record.ip }),
      connectedAt: record.connectedAt,
      viewOnly: record.viewOnly,
      bytesToServer: record.bytesToServer,
      bytesToClient: record.bytesToClient,
      inputs: record.inputs,
    }))
  }

  get size(): number {
    return this.clients.size
  }

  networkStats(): NetworkSnapshot {
    let bytesToClient = 0
    let rttMs: number | null = null
    let stallMs = 0
    for (const record of this.clients.values()) {
      bytesToClient += record.bytesToClient
      if (record.rttMs !== undefined) rttMs = rttMs === null ? record.rttMs : Math.max(rttMs, record.rttMs)
      if (record.maxStallMs > stallMs) stallMs = record.maxStallMs
      record.maxStallMs = 0
    }

    const now = Date.now()
    for (const [token, ping] of this.pings) {
      if (now - ping.atMs > 10_000) this.pings.delete(token)
    }
    return { bytesToClient, rttMs, stallMs, clients: this.clients.size }
  }

  pingClients(): void {
    if (this.clients.size === 0) return
    const token = String(this.pingSeq += 1)
    this.pings.set(token, { atMs: Date.now() })
    const frame = encodeFrame(OPCODE.ping, Buffer.from(token, 'utf8'))
    for (const record of this.clients.values()) {
      try {
        if (record.socket.writable) record.socket.write(frame)
      } catch {

      }
    }
  }

  pruneDeadClients(timeoutMs: number): string[] {
    const now = Date.now()
    const dropped: string[] = []
    for (const record of [...this.clients.values()]) {
      if (now - record.lastSeenAtMs <= timeoutMs) continue
      dropped.push(record.id)
      try {
        this.sendClose(record.socket, 1001, 'heartbeat timeout')
      } catch {

      }
      this.drop(record.id)
    }
    return dropped
  }

  lastInputAt(): number | undefined {
    let latest: number | undefined
    for (const record of this.clients.values()) {
      if (record.inputs === 0) continue
      if (latest === undefined || record.lastInputAtMs > latest) latest = record.lastInputAtMs
    }
    return latest
  }

  inputBytes(): number {
    let total = 0
    for (const record of this.clients.values()) total += record.bytesToServer
    return total
  }

  async attach(options: AttachOptions): Promise<void> {
    const handshake = negotiateHandshake(options.req, ['cache-control: no-store'])
    if (!handshake.ok) {
      options.socket.end(rejectionResponse(handshake.status, handshake.status === 426 ? 'Upgrade Required' : 'Bad Request'))
      this.events.onWarn?.(`WS 握手失败：${handshake.reason}`)
      return
    }
    const upstream = connect({ port: options.port, host: '127.0.0.1' })
    const id = randomBytes(6).toString('hex')
    const record: ClientRecord = {
      id,
      ...(sourceIp(options.req.headers) === undefined ? {} : { ip: sourceIp(options.req.headers) as string }),
      ...(typeof options.req.headers['user-agent'] === 'string'
        ? { ua: (options.req.headers['user-agent'] as string).slice(0, 160) }
        : {}),
      connectedAt: new Date().toISOString(),
      connectedAtMs: Date.now(),
      viewOnly: options.viewOnly,
      bytesToServer: 0,
      bytesToClient: 0,
      inputs: 0,
      lastInputAtMs: Date.now(),
      lastSeenAtMs: Date.now(),
      socket: options.socket,
      maxStallMs: 0,
    }
    this.clients.set(id, record)
    this.readers.set(id, new FrameReader())

    await new Promise<void>((resolve) => {
      let settled = false
      const fail = (message: string): void => {
        if (settled) return
        settled = true
        this.events.onWarn?.(message)
        try {
          options.socket.end(rejectionResponse(502, 'Bad Gateway'))
        } catch {

        }
        this.drop(id)
        resolve()
      }
      upstream.once('error', (error: Error) => { fail(`上游 RFB 连接失败：${error.message}`) })
      upstream.once('connect', () => {
        if (settled) return
        settled = true
        record.upstream = upstream
        options.socket.write(handshake.response)
        this.events.onOpen?.(this.list().find((item) => item.id === id) as ClientSummary)

        upstream.on('data', (chunk: Buffer) => {
          record.bytesToClient += chunk.byteLength
          if (!options.socket.writable) return

          const startedAt = Date.now()
          const flushed = options.socket.write(encodeBinary(chunk))
          if (flushed) return
          options.socket.once('drain', () => {
            const waited = Date.now() - startedAt
            if (waited > record.maxStallMs) record.maxStallMs = waited
          })
        })

        options.socket.on('data', (chunk: Buffer) => { this.handleDownstream(id, chunk) })
        if (options.head.byteLength > 0) this.handleDownstream(id, options.head)
        const close = (): void => { this.drop(id) }
        upstream.once('close', () => {
          this.sendClose(options.socket, 1001, 'upstream closed')
          close()
        })
        options.socket.once('close', close)
        options.socket.once('error', close)
        this.events.onIdle?.()
        resolve()
      })
    })
  }

  private handleDownstream(id: string, chunk: Buffer): void {
    const record = this.clients.get(id)
    const reader = this.readers.get(id)
    if (record === undefined || reader === undefined) return
    record.lastSeenAtMs = Date.now()
    let frames
    try {
      frames = reader.push(chunk)
    } catch (error) {
      const code = error instanceof WsProtocolError ? error.code : 1002
      this.events.onWarn?.(`WS 协议错误（${id}）：${error instanceof Error ? error.message : String(error)}`)
      this.sendClose(record.socket, code, 'protocol error')
      this.drop(id)
      return
    }
    for (const frame of frames) {
      if (frame.opcode === OPCODE.close) {
        this.sendClose(record.socket, 1000, '')
        this.drop(id)
        return
      }
      if (frame.opcode === OPCODE.ping) {

        try {
          if (record.socket.writable) record.socket.write(encodeFrame(OPCODE.pong, frame.payload))
        } catch {

        }
        continue
      }
      if (frame.opcode === OPCODE.pong) {

        const token = frame.payload.toString('utf8')
        const ping = this.pings.get(token)
        if (ping !== undefined) {
          this.pings.delete(token)
          record.rttMs = Math.max(0, Date.now() - ping.atMs)
        }
        continue
      }
      if (frame.opcode !== OPCODE.binary && frame.opcode !== OPCODE.text) continue
      record.bytesToServer += frame.payload.byteLength
      record.inputs += 1
      record.lastInputAtMs = Date.now()
      record.upstream?.write(frame.payload)
    }
  }

  private sendClose(socket: Duplex, code: number, reason: string): void {
    try {
      if (socket.writable) socket.write(encodeClose(code, reason))
    } catch {

    }
  }

  private drop(id: string): void {
    const record = this.clients.get(id)
    if (record === undefined) return
    this.clients.delete(id)
    this.readers.delete(id)
    record.upstream?.destroy()
    try {
      record.socket.destroy()
    } catch {

    }
    const summary: ClientSummary = {
      id: record.id,
      ...(record.ip === undefined ? {} : { ip: record.ip }),
      connectedAt: record.connectedAt,
      viewOnly: record.viewOnly,
      bytesToServer: record.bytesToServer,
      bytesToClient: record.bytesToClient,
      inputs: record.inputs,
    }
    this.events.onClose?.(summary, Date.now() - record.connectedAtMs)
    if (this.clients.size === 0) this.events.onIdle?.()
  }

  closeAll(reason: string): void {
    for (const id of [...this.clients.keys()]) {
      const record = this.clients.get(id)
      if (record !== undefined) this.sendClose(record.socket, 1000, reason)
      this.drop(id)
    }
  }
}
