import { H264_DEFAULTS, type H264Settings, type H264Status, type StreamChannel } from './h264.ts'

export type { StreamChannel }

export const PLUGIN_ID = 'dsh-desktop-stream'

export const ENTRY_ID = 'desktop-stream'

export const API_PREFIX = '/api/desktop-stream'

export const WS_PATH = `${API_PREFIX}/ws`

export const WS_H264_PATH = `${API_PREFIX}/h264`

export const ROUTES = {
  status: `${API_PREFIX}/status`,
  start: `${API_PREFIX}/start`,
  stop: `${API_PREFIX}/stop`,
  audit: `${API_PREFIX}/audit`,
  input: `${API_PREFIX}/input`,

  inputEvent: `${API_PREFIX}/input-event`,
  windows: `${API_PREFIX}/windows`,
  session: `${API_PREFIX}/session`,
  adapt: `${API_PREFIX}/adapt`,
} as const

export const QUALITY_LEVELS = ['low', 'balanced', 'high'] as const

export type QualityLevel = (typeof QUALITY_LEVELS)[number]

export const STREAM_SCALES = [0.5, 0.75, 1] as const

export type StreamScale = (typeof STREAM_SCALES)[number]

export const PRESET_IDS = ['smooth', 'balanced', 'clear'] as const

export type PresetId = (typeof PRESET_IDS)[number]

export const TARGET_MODES = ['window', 'screen'] as const

export type TargetMode = (typeof TARGET_MODES)[number]

export type StreamTarget =
  | { kind: 'screen' }
  | { kind: 'window'; windowId: string; title?: string }

export interface DesktopStreamSettings {

  frameRate: number

  quality: QualityLevel

  allowControl: boolean

  allowLan: boolean

  idleTimeoutMinutes: number

  auditRetain: number

  defaultTarget: TargetMode

  streamScale: StreamScale

  windowScale: StreamScale

  autoDowngrade: boolean

  autoAdapt: boolean

  h264: H264Settings
}

export const SETTINGS_DEFAULTS: Readonly<DesktopStreamSettings> = {
  frameRate: 12,
  quality: 'balanced',
  allowControl: true,
  allowLan: false,
  idleTimeoutMinutes: 5,
  auditRetain: 500,
  defaultTarget: 'window',
  streamScale: 0.5,
  windowScale: 1,
  autoDowngrade: true,
  autoAdapt: true,
  h264: H264_DEFAULTS,
}

export interface SessionControls {

  manual: boolean
  frameRate?: number
  quality?: QualityLevel
  scale?: StreamScale

  adaptPreset?: PresetId
}

export const SESSION_DEFAULTS: Readonly<SessionControls> = {
  manual: false,
}

export interface EffectiveStreamSettings {
  frameRate: number
  quality: QualityLevel

  scale: StreamScale

  jpegQuality: number

  compress: number

  speeds: string

  encodings: string

  encoderFlags: boolean

  autoDowngraded: boolean

  preset?: PresetId

  source: 'loopback' | 'remote'

  note?: string
}

export interface AdaptWindowReport {

  samples: number

  bandwidthKBps: number | null

  rttMs: number | null

  frameLatencyMs: number | null

  verdict: 'weak' | 'surplus' | 'neutral'
}

export interface AdaptReport {

  enabled: boolean

  level: number | null

  preset?: PresetId

  ceiling: PresetId

  reason?: string

  lockedUntil?: string

  locked: boolean

  remainingLockMs: number

  lastChangeAt?: string
  lastAction?: 'down' | 'up'

  window?: AdaptWindowReport

  streaks: { weak: number; surplus: number }
}

export interface TargetGeometry {
  width: number
  height: number

  source: 'screen' | 'window' | 'unknown'
}

export interface EnvironmentReport {

  x11vnc: {
    available: boolean
    path?: string
    reason?: string
    hint?: string

    encoder?: { encodings: boolean; quality: boolean; compress: boolean }
  }

  x: { available: boolean; display?: string; reason?: string; hint?: string }

  windows: {
    available: boolean

    tools?: { xdotool?: string; xprop?: string; xwininfo?: string; wmctrl?: string }
    reason?: string
    hint?: string
  }

  ready: boolean
}

export interface WindowInfo {

  id: string

  title: string

  class?: string
  geometry?: WindowGeometry

  likelySelf: boolean
}

export interface WindowGeometry {
  x: number
  y: number
  width: number
  height: number
}

export interface WindowsReport {

  available: boolean
  reason?: string
  hint?: string
  windows: WindowInfo[]

  activeWindowId?: string

  likelySelfCount: number

  tool: { xdotool: boolean; xprop: boolean }
}

export interface WindowsResult extends WindowsReport {
  ok: true
}

export interface WindowGoneInfo {
  windowId: string
  title?: string
  at: string
  message: string
}

export interface ClientSummary {
  id: string

  ip?: string
  connectedAt: string

  viewOnly: boolean

  bytesToServer: number

  bytesToClient: number

  inputs: number
}

export interface AutoRevokeInfo {
  at: string

  reason: 'idle' | 'manual'
}

export interface InputCounters {

  moves: number

  clicks: number

  keys: number

  dropped: number

  coalesced: number

  rejected: number
}

export interface InputStatus {
  available: boolean

  tool?: string

  active: boolean

  geometry?: WindowGeometry
  counters: InputCounters
}

export interface InputReport {
  ok: true

  accepted: number
  counters: InputCounters

  lastInputAt: string

  expiresAt: string
}

export interface StatusResult {
  ok: true
  version: string
  running: boolean

  port?: number

  viewOnly: boolean

  controllable: boolean

  channel?: StreamChannel

  since?: string

  pid?: number

  password?: string

  settings: DesktopStreamSettings

  effective: EffectiveStreamSettings

  session: SessionControls
  environment: EnvironmentReport
  clients: ClientSummary[]

  idle: { timeoutMs: number; lastInputAt?: string; remainingMs?: number }

  autoRevoke?: AutoRevokeInfo

  notices: string[]

  target: StreamTarget

  sameDisplaySelf: boolean

  windowGone?: WindowGoneInfo

  targetGeometry?: TargetGeometry

  adapt: AdaptReport

  h264: H264Status

  input: InputStatus
}

export interface StartResult extends StatusResult {

  started: boolean

  restarted: boolean
}

export interface StopResult {
  ok: true

  stopped: boolean
  status: StatusResult
}

export type AuditAction =
  | 'start'
  | 'stop'
  | 'restart'
  | 'connect'
  | 'disconnect'
  | 'input'
  | 'auto-revoke'
  | 'auth-reject'
  | 'lan-reject'
  | 'crash'
  | 'settings'
  | 'window-gone'
  | 'adapt'

  | 'channel-switch'

  | 'input-control'

export interface AuditEntry {
  ts: string
  action: AuditAction

  actor?: string
  ip?: string

  viewOnly?: boolean

  durationMs?: number

  detail?: string
}

export interface AuditResult {
  ok: true
  entries: AuditEntry[]

  logPath: string
}

export interface ErrorResult {
  ok: false
  error: string

  hint?: string
}
