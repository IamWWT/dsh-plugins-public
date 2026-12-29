import { createHash } from 'node:crypto'

export const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

export const OPCODE = { continuation: 0x0, text: 0x1, binary: 0x2, close: 0x8, ping: 0x9, pong: 0xa } as const

export const MAX_FRAME_BYTES = 4 * 1024 * 1024

export function acceptKey(key: string): string {
  return createHash('sha1').update(`${key}${WS_GUID}`).digest('base64')
}

export interface HandshakeRequestLike {
  method?: string | undefined
  headers: Record<string, string | string[] | undefined>
}

export type HandshakeResult =
  | { ok: true; response: string }
  | { ok: false; status: 400 | 426; reason: string }

function header(headers: HandshakeRequestLike['headers'], name: string): string | undefined {
  const value = headers[name]
  if (value === undefined) return undefined
  return Array.isArray(value) ? value[0] : value
}

export function negotiateHandshake(req: HandshakeRequestLike, extraHeaders: readonly string[] = []): HandshakeResult {
  if (req.method !== undefined && req.method !== 'GET') {
    return { ok: false, status: 400, reason: 'method must be GET' }
  }
  const upgrade = header(req.headers, 'upgrade')
  if (upgrade === undefined || upgrade.toLowerCase() !== 'websocket') {
    return { ok: false, status: 426, reason: 'Upgrade: websocket required' }
  }
  if (header(req.headers, 'sec-websocket-version') !== '13') {
    return { ok: false, status: 426, reason: 'Sec-WebSocket-Version: 13 required' }
  }
  const key = header(req.headers, 'sec-websocket-key')
  if (key === undefined || key.trim() === '') {
    return { ok: false, status: 400, reason: 'Sec-WebSocket-Key required' }
  }
  const decoded = Buffer.from(key.trim(), 'base64')
  if (decoded.byteLength !== 16) {
    return { ok: false, status: 400, reason: 'Sec-WebSocket-Key must decode to 16 bytes' }
  }
  const lines = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${acceptKey(key.trim())}`,
  ]

  const protocols = header(req.headers, 'sec-websocket-protocol')
  if (protocols !== undefined) {
    const first = protocols.split(',').map((item) => item.trim()).filter((item) => item !== '')[0]
    if (first !== undefined) lines.push(`Sec-WebSocket-Protocol: ${first}`)
  }
  lines.push(...extraHeaders)
  return { ok: true, response: `${lines.join('\r\n')}\r\n\r\n` }
}

export interface WsFrame {
  opcode: number
  payload: Buffer
  fin: boolean
}

export function encodeFrame(opcode: number, payload: Uint8Array): Buffer {
  const length = payload.byteLength
  let head: Buffer
  if (length < 126) {
    head = Buffer.from([0x80 | opcode, length])
  } else if (length < 65536) {
    head = Buffer.alloc(4)
    head[0] = 0x80 | opcode
    head[1] = 126
    head.writeUInt16BE(length, 2)
  } else {
    head = Buffer.alloc(10)
    head[0] = 0x80 | opcode
    head[1] = 127
    head.writeBigUInt64BE(BigInt(length), 2)
  }
  return Buffer.concat([head, payload])
}

export function encodeBinary(payload: Uint8Array): Buffer {
  return encodeFrame(OPCODE.binary, payload)
}

export function encodeClose(code = 1000, reason = ''): Buffer {
  const text = Buffer.from(reason, 'utf8').subarray(0, 123)
  const payload = Buffer.alloc(2 + text.byteLength)
  payload.writeUInt16BE(code, 0)
  text.copy(payload, 2)
  return encodeFrame(OPCODE.close, payload)
}

export class WsProtocolError extends Error {
  constructor(readonly code: number, message: string) {
    super(message)
    this.name = 'WsProtocolError'
  }
}

export class FrameReader {
  private buffer: Buffer = Buffer.alloc(0)
  private fragments: Buffer[] = []

  private fragmentBytes = 0

  private inFragment = false

  private readonly maxBytes: number

  emitted = 0

  constructor(maxBytes: number = MAX_FRAME_BYTES) {
    this.maxBytes = maxBytes
  }

  push(chunk: Buffer): WsFrame[] {
    this.buffer = this.buffer.byteLength === 0 ? chunk : Buffer.concat([this.buffer, chunk])
    const out: WsFrame[] = []
    for (;;) {
      const frame = this.take()
      if (frame === undefined) break
      out.push(...frame)
    }
    return out
  }

  private take(): WsFrame[] | undefined {
    if (this.buffer.byteLength < 2) return undefined
    const first = this.buffer[0] as number
    const second = this.buffer[1] as number
    const fin = (first & 0x80) !== 0
    const opcode = first & 0x0f
    const masked = (second & 0x80) !== 0
    let length = second & 0x7f
    let offset = 2
    if (length === 126) {
      if (this.buffer.byteLength < 4) return undefined
      length = this.buffer.readUInt16BE(2)
      offset = 4
    } else if (length === 127) {
      if (this.buffer.byteLength < 10) return undefined
      const big = this.buffer.readBigUInt64BE(2)
      if (big > BigInt(this.maxBytes)) throw new WsProtocolError(1009, 'frame too large')
      length = Number(big)
      offset = 10
    }
    if (length > this.maxBytes) throw new WsProtocolError(1009, 'frame too large')
    if (!masked) throw new WsProtocolError(1002, 'client frames must be masked')
    if (this.buffer.byteLength < offset + 4 + length) return undefined
    const mask = this.buffer.subarray(offset, offset + 4)
    const payload = Buffer.allocUnsafe(length)
    const source = this.buffer.subarray(offset + 4, offset + 4 + length)
    for (let i = 0; i < length; i += 1) {
      payload[i] = (source[i] as number) ^ (mask[i % 4] as number)
    }
    this.buffer = this.buffer.subarray(offset + 4 + length)

    const isControl = (opcode & 0x8) !== 0
    if (isControl) {
      if (!fin) throw new WsProtocolError(1002, 'control frames must not fragment')
      this.emitted += 1
      return [{ opcode, payload, fin: true }]
    }
    if (opcode === OPCODE.continuation) {
      if (!this.inFragment) throw new WsProtocolError(1002, 'unexpected continuation frame')
    } else if (this.inFragment) {
      throw new WsProtocolError(1002, 'expected continuation frame')
    }
    if (opcode !== OPCODE.continuation) this.inFragment = true
    this.fragments.push(payload)
    this.fragmentBytes += payload.byteLength
    if (this.fragmentBytes > this.maxBytes) throw new WsProtocolError(1009, 'message too large')
    if (!fin) return undefined
    const merged = Buffer.concat(this.fragments)
    const messageOpcode = opcode === OPCODE.continuation ? OPCODE.binary : opcode
    this.fragments = []
    this.fragmentBytes = 0
    this.inFragment = false
    this.emitted += 1
    return [{ opcode: messageOpcode, payload: merged, fin: true }]
  }
}

export function rejectionResponse(status: number, reason: string): string {
  const body = `${status} ${reason}\n`
  return `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\ncache-control: no-store\r\n\r\n${body}`
}
