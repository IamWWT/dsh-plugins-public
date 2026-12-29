import type { WindowGeometry } from './contracts.ts'

export const H264_PROTOCOL_VERSION = 1

export const H264_FRAME_MAGIC = 0x44

export const H264_FRAME_HEADER_BYTES = 11

export const H264_FRAME_FLAG_KEY = 0x01

export const H264_MAX_DECODE_QUEUE = 8

export const H264_MIN_FPS = 15

export const H264_MAX_FPS = 60

export const H264_PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster'] as const

export const H264_HEARTBEAT_MS = 25_000

export const H264_HEARTBEAT_TIMEOUT_MS = 120_000

export type H264Preset = (typeof H264_PRESETS)[number]

export function isHeartbeatExpired(
  lastSeenAtMs: number,
  nowMs: number,
  timeoutMs: number = H264_HEARTBEAT_TIMEOUT_MS,
): boolean {
  if (!Number.isFinite(lastSeenAtMs) || !Number.isFinite(nowMs)) return false
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return false
  return nowMs - lastSeenAtMs > timeoutMs
}

export function shouldSendHeartbeat(
  lastBeatAtMs: number,
  nowMs: number,
  intervalMs: number = H264_HEARTBEAT_MS,
): boolean {
  if (!Number.isFinite(nowMs)) return false
  if (!Number.isFinite(lastBeatAtMs)) return true
  return nowMs - lastBeatAtMs >= intervalMs
}

export const STREAM_CHANNELS = ['vnc', 'h264'] as const

export type StreamChannel = (typeof STREAM_CHANNELS)[number]

export interface H264Settings {

  enabled: boolean

  frameRate: number

  preset: H264Preset
}

export const H264_DEFAULTS: Readonly<H264Settings> = {
  enabled: false,
  frameRate: 60,
  preset: 'veryfast',
}

export const H264_MAX_FRAME_BYTES = 16 * 1024 * 1024

export const NAL_TYPE = {
  slice: 1,
  slicePartitionA: 2,
  sliceIdr: 5,
  sei: 6,
  sps: 7,
  pps: 8,
  aud: 9,
} as const

export function nalUnitType(nal: Uint8Array): number {
  return (nal[0] ?? 0) & 0x1f
}

export function isVclNal(type: number): boolean {
  return type >= 1 && type <= 5
}

export function firstMbInSlice(nal: Uint8Array): number | undefined {
  if (nal.byteLength < 2) return undefined

  let bit = 8
  const total = nal.byteLength * 8
  const readBit = (): number | undefined => {
    if (bit >= total) return undefined
    const byte = nal[bit >> 3] as number
    const value = (byte >> (7 - (bit & 7))) & 1
    bit += 1
    return value
  }
  let leadingZeros = 0
  for (;;) {
    const value = readBit()
    if (value === undefined) return undefined
    if (value === 1) break
    leadingZeros += 1

    if (leadingZeros > 31) return undefined
  }
  let result = 0
  for (let index = 0; index < leadingZeros; index += 1) {
    const value = readBit()
    if (value === undefined) return undefined
    result = result * 2 + value
  }
  return (2 ** leadingZeros - 1) + result
}

export function findStartCode(buffer: Uint8Array, from = 0): { index: number; length: 3 | 4 } | undefined {
  for (let index = Math.max(0, from); index + 2 < buffer.byteLength; index += 1) {
    if (buffer[index] !== 0 || buffer[index + 1] !== 0) continue
    if (buffer[index + 2] === 1) return { index, length: 3 }
    if (buffer[index + 2] === 0 && buffer[index + 3] === 1) return { index, length: 4 }
  }
  return undefined
}

export interface H264AccessUnit {

  data: Uint8Array

  keyframe: boolean

  nalTypes: number[]
}

export interface H264ParameterSets {
  sps?: Uint8Array
  pps?: Uint8Array
}

const START_CODE = Uint8Array.from([0, 0, 0, 1])

export function trimTrailingZeros(nal: Uint8Array): Uint8Array {
  let end = nal.byteLength
  while (end > 0 && nal[end - 1] === 0) end -= 1
  return nal.subarray(0, end)
}

export class AnnexBSplitter {

  private buffer: Uint8Array = new Uint8Array(0)

  private nalStart = 0

  private synced = false

  private parts: Uint8Array[] = []

  private types: number[] = []

  private hasVcl = false

  private hasIdr = false
  private sps: Uint8Array | undefined
  private pps: Uint8Array | undefined

  emitted = 0

  skipped = 0

  push(chunk: Uint8Array): H264AccessUnit[] {
    if (chunk.byteLength > 0) {
      this.buffer = this.buffer.byteLength === 0
        ? chunk.slice()
        : concatBytes([this.buffer, chunk])
    }
    const out: H264AccessUnit[] = []
    if (!this.synced) {
      const first = findStartCode(this.buffer, 0)
      if (first === undefined) {

        if (this.buffer.byteLength > 3) {
          this.skipped += this.buffer.byteLength - 3
          this.buffer = this.buffer.subarray(this.buffer.byteLength - 3)
        }
        return out
      }
      if (first.index > 0) this.skipped += first.index
      this.nalStart = first.index + first.length
      this.synced = true
    }
    for (;;) {
      const next = findStartCode(this.buffer, this.nalStart)
      if (next === undefined) break
      this.consumeNal(this.buffer.subarray(this.nalStart, next.index), out)
      this.nalStart = next.index + next.length
    }

    if (this.nalStart > 0) {
      this.buffer = this.buffer.subarray(this.nalStart)
      this.nalStart = 0
    }
    return out
  }

  flush(): H264AccessUnit[] {
    const out: H264AccessUnit[] = []

    if (this.synced && this.buffer.byteLength > 0) {
      this.consumeNal(this.buffer, out)
      this.buffer = new Uint8Array(0)
      this.nalStart = 0
    }
    this.emit(out)
    this.synced = false
    return out
  }

  parameterSets(): H264ParameterSets {
    return {
      ...(this.sps === undefined ? {} : { sps: this.sps }),
      ...(this.pps === undefined ? {} : { pps: this.pps }),
    }
  }

  reset(): void {
    this.buffer = new Uint8Array(0)
    this.nalStart = 0
    this.synced = false
    this.parts = []
    this.types = []
    this.hasVcl = false
    this.hasIdr = false
    this.sps = undefined
    this.pps = undefined
  }

  private consumeNal(raw: Uint8Array, out: H264AccessUnit[]): void {
    const nal = trimTrailingZeros(raw)
    if (nal.byteLength === 0) return
    const type = nalUnitType(nal)
    if (type === NAL_TYPE.sps) this.sps = nal.slice()
    else if (type === NAL_TYPE.pps) this.pps = nal.slice()

    if (type === NAL_TYPE.aud) {

      if (this.hasVcl) this.emit(out)
      this.append(type, nal)
      return
    }
    if (isVclNal(type)) {
      const first = firstMbInSlice(nal)

      if (this.hasVcl && (first === undefined || first === 0)) this.emit(out)
      this.hasVcl = true
      if (type === NAL_TYPE.sliceIdr) this.hasIdr = true
      this.append(type, nal)
      return
    }

    if (this.hasVcl) this.emit(out)
    this.append(type, nal)
  }

  private append(type: number, nal: Uint8Array): void {
    this.types.push(type)
    this.parts.push(START_CODE, nal)
  }

  private emit(out: H264AccessUnit[]): void {
    if (this.parts.length === 0) {
      this.hasVcl = false
      this.hasIdr = false
      return
    }
    out.push({
      data: concatBytes(this.parts),
      keyframe: this.hasIdr,
      nalTypes: [...this.types],
    })
    this.emitted += 1
    this.parts = []
    this.types = []
    this.hasVcl = false
    this.hasIdr = false
  }
}

function concatBytes(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0
  for (const chunk of chunks) total += chunk.byteLength
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

export function codecStringFromSps(sps: Uint8Array | undefined): string {
  if (sps === undefined || sps.byteLength < 4) return 'avc1.42E01E'
  const hex = (value: number): string => value.toString(16).padStart(2, '0').toUpperCase()

  return `avc1.${hex(sps[1] as number)}${hex(sps[2] as number)}${hex(sps[3] as number)}`
}

export interface H264FrameMessage {
  keyframe: boolean

  ptsMicros: number

  data: Uint8Array
}

export function encodeFrameMessage(frame: H264FrameMessage): Uint8Array {
  const out = new Uint8Array(H264_FRAME_HEADER_BYTES + frame.data.byteLength)
  out[0] = H264_FRAME_MAGIC
  out[1] = H264_PROTOCOL_VERSION
  out[2] = frame.keyframe ? H264_FRAME_FLAG_KEY : 0
  const view = new DataView(out.buffer, out.byteOffset, H264_FRAME_HEADER_BYTES)
  view.setBigUint64(3, BigInt(Math.max(0, Math.round(frame.ptsMicros))))
  out.set(frame.data, H264_FRAME_HEADER_BYTES)
  return out
}

export function decodeFrameMessage(buffer: Uint8Array): H264FrameMessage | undefined {
  if (buffer.byteLength <= H264_FRAME_HEADER_BYTES) return undefined
  if (buffer[0] !== H264_FRAME_MAGIC) return undefined
  if (buffer[1] !== H264_PROTOCOL_VERSION) return undefined
  const flags = buffer[2] as number
  const view = new DataView(buffer.buffer, buffer.byteOffset, H264_FRAME_HEADER_BYTES)
  const pts = view.getBigUint64(3)
  if (pts > BigInt(Number.MAX_SAFE_INTEGER)) return undefined
  return {
    keyframe: (flags & H264_FRAME_FLAG_KEY) !== 0,
    ptsMicros: Number(pts),
    data: buffer.subarray(H264_FRAME_HEADER_BYTES),
  }
}

export interface GrabRegion extends WindowGeometry {}

export interface H264ReadyMessage {
  v: number
  type: 'ready'

  codec: string
  width: number
  height: number
  fps: number
  preset: string

  sps: string
  pps: string

  geometry: GrabRegion

  target: 'screen' | 'window'
}

export interface H264StatsMessage {
  v: number
  type: 'stats'

  fps: number

  kbps: number

  frames: number
  bytes: number

  restarts: number

  clients: number

  pid?: number
}

export interface H264ErrorMessage {
  v: number
  type: 'error'
  message: string
  hint?: string

  fatal?: boolean
}

export interface H264RestartMessage {
  v: number
  type: 'restart'
  reason: string
}

export interface H264ControlMessage {
  v: number
  type: 'control'

  viewOnly: boolean

  reason?: string
}

export interface H264RequestMessage {
  v: number
  type: 'request-keyframe'
}

export interface H264PingMessage {
  v: number
  type: 'ping'
}

export interface H264PongMessage {
  v: number
  type: 'pong'
}

export type H264HostMessage =
  | H264ReadyMessage
  | H264StatsMessage
  | H264ErrorMessage
  | H264RestartMessage
  | H264ControlMessage
  | H264PongMessage

export type H264ClientMessage = H264RequestMessage | H264PingMessage

export function encodeControlMessage(message: H264HostMessage): string {
  return JSON.stringify({ ...message, v: H264_PROTOCOL_VERSION })
}

export function decodeControlMessage(text: string): H264HostMessage | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (parsed === null || typeof parsed !== 'object') return undefined
  const raw = parsed as Record<string, unknown>
  if (raw.v !== H264_PROTOCOL_VERSION) return undefined
  if (raw.type === 'ready') {
    if (typeof raw.codec !== 'string' || typeof raw.width !== 'number' || typeof raw.height !== 'number') return undefined
    if (typeof raw.sps !== 'string' || typeof raw.pps !== 'string') return undefined
    if (raw.geometry === null || typeof raw.geometry !== 'object') return undefined
    const geometry = raw.geometry as Record<string, unknown>
    if (
      typeof geometry.x !== 'number' || typeof geometry.y !== 'number'
      || typeof geometry.width !== 'number' || typeof geometry.height !== 'number'
    ) return undefined
    return {
      v: H264_PROTOCOL_VERSION,
      type: 'ready',
      codec: raw.codec,
      width: raw.width,
      height: raw.height,
      fps: typeof raw.fps === 'number' ? raw.fps : 0,
      preset: typeof raw.preset === 'string' ? raw.preset : '',
      sps: raw.sps,
      pps: raw.pps,
      geometry: { x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height },
      target: raw.target === 'window' ? 'window' : 'screen',
    }
  }
  if (raw.type === 'stats') {
    const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
    return {
      v: H264_PROTOCOL_VERSION,
      type: 'stats',
      fps: num(raw.fps),
      kbps: num(raw.kbps),
      frames: num(raw.frames),
      bytes: num(raw.bytes),
      restarts: num(raw.restarts),
      clients: num(raw.clients),
      ...(typeof raw.pid === 'number' ? { pid: raw.pid } : {}),
    }
  }
  if (raw.type === 'error') {
    if (typeof raw.message !== 'string') return undefined
    return {
      v: H264_PROTOCOL_VERSION,
      type: 'error',
      message: raw.message,
      ...(typeof raw.hint === 'string' ? { hint: raw.hint } : {}),
      ...(raw.fatal === true ? { fatal: true } : {}),
    }
  }
  if (raw.type === 'restart') {
    return { v: H264_PROTOCOL_VERSION, type: 'restart', reason: typeof raw.reason === 'string' ? raw.reason : 'restart' }
  }
  if (raw.type === 'control') {
    if (typeof raw.viewOnly !== 'boolean') return undefined
    return {
      v: H264_PROTOCOL_VERSION,
      type: 'control',
      viewOnly: raw.viewOnly,
      ...(typeof raw.reason === 'string' ? { reason: raw.reason } : {}),
    }
  }
  if (raw.type === 'pong') return { v: H264_PROTOCOL_VERSION, type: 'pong' }
  return undefined
}

export function decodeClientMessage(text: string): H264ClientMessage | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (parsed === null || typeof parsed !== 'object') return undefined
  const raw = parsed as Record<string, unknown>
  if (raw.type === 'request-keyframe') return { v: H264_PROTOCOL_VERSION, type: 'request-keyframe' }

  if (raw.type === 'ping') return { v: H264_PROTOCOL_VERSION, type: 'ping' }
  return undefined
}

export type FrameDelivery =
  | { action: 'decode' }
  | { action: 'drop'; reason: 'backpressure' }

export function planFrameDelivery(
  decodeQueueSize: number,
  keyframe: boolean,
  maxQueue: number = H264_MAX_DECODE_QUEUE,
): FrameDelivery {
  const queue = Number.isFinite(decodeQueueSize) ? Math.max(0, decodeQueueSize) : 0
  if (queue > maxQueue && !keyframe) return { action: 'drop', reason: 'backpressure' }
  return { action: 'decode' }
}

export interface CanvasSize {
  width: number
  height: number
}

export interface CanvasPoint {
  x: number
  y: number
}

export interface MappedPoint {
  x: number
  y: number
  inside: boolean
}

export function mapCanvasPointToStream(
  point: CanvasPoint,
  canvas: CanvasSize,
  geometry: GrabRegion,
  fit: 'contain' | 'fill' = 'contain',
): MappedPoint {
  if (canvas.width <= 0 || canvas.height <= 0 || geometry.width <= 0 || geometry.height <= 0) {
    return { x: geometry.x, y: geometry.y, inside: false }
  }
  let scaleX: number
  let scaleY: number
  let offsetX = 0
  let offsetY = 0
  if (fit === 'fill') {
    scaleX = canvas.width / geometry.width
    scaleY = canvas.height / geometry.height
  } else {
    const scale = Math.min(canvas.width / geometry.width, canvas.height / geometry.height)
    scaleX = scale
    scaleY = scale
    offsetX = (canvas.width - geometry.width * scale) / 2
    offsetY = (canvas.height - geometry.height * scale) / 2
  }
  const localX = (point.x - offsetX) / scaleX
  const localY = (point.y - offsetY) / scaleY
  const inside = localX >= 0 && localY >= 0 && localX <= geometry.width && localY <= geometry.height
  const clamp = (value: number, max: number): number => Math.min(max, Math.max(0, Math.round(value)))
  return {
    x: geometry.x + clamp(localX, geometry.width),
    y: geometry.y + clamp(localY, geometry.height),
    inside,
  }
}

export const MIN_GRAB_SIDE = 16

export function evenDown(value: number): number {
  const rounded = Math.floor(Number.isFinite(value) ? value : 0)
  return rounded - (rounded % 2)
}

export function normalizeGrabRegion(
  input: WindowGeometry,
  screen?: { width: number; height: number },
): WindowGeometry | undefined {
  let x = Math.round(Number.isFinite(input.x) ? input.x : 0)
  let y = Math.round(Number.isFinite(input.y) ? input.y : 0)
  let width = Math.round(Number.isFinite(input.width) ? input.width : 0)
  let height = Math.round(Number.isFinite(input.height) ? input.height : 0)
  if (screen !== undefined) {
    const screenWidth = Math.max(0, Math.round(screen.width))
    const screenHeight = Math.max(0, Math.round(screen.height))
    if (x < 0) {
      width += x
      x = 0
    }
    if (y < 0) {
      height += y
      y = 0
    }
    if (x + width > screenWidth) width = screenWidth - x
    if (y + height > screenHeight) height = screenHeight - y
  }
  width = evenDown(width)
  height = evenDown(height)
  if (width < MIN_GRAB_SIDE || height < MIN_GRAB_SIDE) return undefined
  return { x, y, width, height }
}

export function grabInput(display: string, region: WindowGeometry): string {
  const base = display.trim() === '' ? ':0.0' : (display.includes('.') ? display.trim() : `${display.trim()}.0`)
  return `${base}+${region.x},${region.y}`
}

export interface WebCodecsSupport {
  supported: boolean
  reason?: string
  hint?: string
}

export interface WebCodecsScope {
  VideoDecoder?: unknown
  EncodedVideoChunk?: unknown
  VideoFrame?: unknown
  isSecureContext?: boolean
}

export function checkWebCodecs(scope: WebCodecsScope | undefined): WebCodecsSupport {
  if (scope === undefined) {
    return { supported: false, reason: '当前环境没有 WebCodecs', hint: 'H.264 通道只在浏览器里可用；请用 http(s) 打开 DSH web' }
  }
  if (typeof scope.VideoDecoder !== 'function') {
    return {
      supported: false,
      reason: '这个浏览器没有 WebCodecs VideoDecoder',
      hint: 'Chrome/Edge 94+、Safari 16.4+ 才支持；Firefox 请改用「兼容（VNC）」通道（画面照常，帧率较低）',
    }
  }
  if (scope.isSecureContext === false) {
    return {
      supported: false,
      reason: '当前页面不是安全上下文（HTTPS 或 localhost），WebCodecs 被禁用',
      hint: '用 https 域名（Cloudflare 隧道）或 127.0.0.1 访问 DSH web',
    }
  }
  return { supported: true }
}

export interface H264Status {

  available: boolean

  running: boolean

  clients: number

  viewOnly: boolean

  fps: number

  kbps: number

  frames: number
  bytes: number

  restarts: number

  pid?: number

  geometry?: WindowGeometry

  frameRate?: number

  preset?: string

  codec?: string

  lastError?: string

  reason?: string
  hint?: string
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  if (typeof btoa === 'function') return btoa(binary)
  return ''
}

export function base64ToBytes(text: string): Uint8Array {
  if (typeof atob !== 'function') return new Uint8Array(0)
  try {
    const binary = atob(text)
    const out = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index)
    return out
  } catch {
    return new Uint8Array(0)
  }
}
