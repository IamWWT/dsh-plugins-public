import { QUALITY_PRESETS, adaptRungs } from '../shared/presets.ts'
import type { StreamScale } from '../shared/contracts.ts'

export interface AdaptTuning {

  sampleMs: number

  windowMs: number

  cooldownMs: number

  lockMs: number

  downWindows: number

  upWindows: number

  rttWeakMs: number

  rttSurplusMs: number

  frameWeakMs: number

  frameSurplusMs: number

  bandwidthSurplusKBps: number
}

export const DEFAULT_ADAPT_TUNING: Readonly<AdaptTuning> = {
  sampleMs: 1000,
  windowMs: 6000,
  cooldownMs: 15000,
  lockMs: 60000,
  downWindows: 2,
  upWindows: 3,
  rttWeakMs: 220,
  rttSurplusMs: 100,
  frameWeakMs: 400,
  frameSurplusMs: 120,
  bandwidthSurplusKBps: 600,
}

export interface AdaptConfig {

  sampleMs: number

  windowSeconds: number

  cooldownSeconds: number

  lockSeconds: number
  rttWeakMs: number
  rttSurplusMs: number
  frameWeakMs: number
  frameSurplusMs: number
  bandwidthSurplusKBps: number

  inject: boolean
}

export const ADAPT_CONFIG_DEFAULTS: Readonly<AdaptConfig> = {
  sampleMs: DEFAULT_ADAPT_TUNING.sampleMs,
  windowSeconds: DEFAULT_ADAPT_TUNING.windowMs / 1000,
  cooldownSeconds: DEFAULT_ADAPT_TUNING.cooldownMs / 1000,
  lockSeconds: DEFAULT_ADAPT_TUNING.lockMs / 1000,
  rttWeakMs: DEFAULT_ADAPT_TUNING.rttWeakMs,
  rttSurplusMs: DEFAULT_ADAPT_TUNING.rttSurplusMs,
  frameWeakMs: DEFAULT_ADAPT_TUNING.frameWeakMs,
  frameSurplusMs: DEFAULT_ADAPT_TUNING.frameSurplusMs,
  bandwidthSurplusKBps: DEFAULT_ADAPT_TUNING.bandwidthSurplusKBps,
  inject: false,
}

function clamp(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

export function resolveAdaptTuning(raw: Partial<AdaptConfig> | undefined): AdaptTuning {
  const source = { ...ADAPT_CONFIG_DEFAULTS, ...(raw ?? {}) }
  const windowSeconds = typeof source.windowSeconds === 'number' && Number.isFinite(source.windowSeconds)
    ? Math.min(20, Math.max(1, source.windowSeconds))
    : ADAPT_CONFIG_DEFAULTS.windowSeconds
  const cooldownSeconds = typeof source.cooldownSeconds === 'number' && Number.isFinite(source.cooldownSeconds)
    ? Math.max(15, Math.min(300, source.cooldownSeconds))
    : ADAPT_CONFIG_DEFAULTS.cooldownSeconds
  const lockSeconds = typeof source.lockSeconds === 'number' && Number.isFinite(source.lockSeconds)
    ? Math.max(60, Math.min(600, source.lockSeconds))
    : ADAPT_CONFIG_DEFAULTS.lockSeconds
  return {
    sampleMs: clamp(source.sampleMs, DEFAULT_ADAPT_TUNING.sampleMs, 100, 10000),
    windowMs: Math.round(windowSeconds * 1000),
    cooldownMs: Math.round(cooldownSeconds * 1000),
    lockMs: Math.round(lockSeconds * 1000),
    downWindows: DEFAULT_ADAPT_TUNING.downWindows,
    upWindows: DEFAULT_ADAPT_TUNING.upWindows,
    rttWeakMs: clamp(source.rttWeakMs, DEFAULT_ADAPT_TUNING.rttWeakMs, 10, 10000),
    rttSurplusMs: clamp(source.rttSurplusMs, DEFAULT_ADAPT_TUNING.rttSurplusMs, 1, 10000),
    frameWeakMs: clamp(source.frameWeakMs, DEFAULT_ADAPT_TUNING.frameWeakMs, 10, 60000),
    frameSurplusMs: clamp(source.frameSurplusMs, DEFAULT_ADAPT_TUNING.frameSurplusMs, 1, 60000),
    bandwidthSurplusKBps: clamp(source.bandwidthSurplusKBps, DEFAULT_ADAPT_TUNING.bandwidthSurplusKBps, 1, 100000),
  }
}

export interface NetSample {
  atMs: number

  bandwidthKBps: number | null

  rttMs: number | null

  frameLatencyMs: number | null
}

export interface AdaptStats {
  samples: number
  bandwidthKBps: number | null
  rttMs: number | null
  frameLatencyMs: number | null
}

export type AdaptVerdict = 'weak' | 'surplus' | 'neutral'

export function medianOrNull(values: readonly (number | null)[]): number | null {
  const numbers = values.filter((value): value is number => value !== null && Number.isFinite(value))
  if (numbers.length === 0) return null
  const sorted = [...numbers].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  const value = sorted.length % 2 === 1
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2
  return Math.round(value * 10) / 10
}

export function summarizeSamples(samples: readonly NetSample[]): AdaptStats | null {
  if (samples.length === 0) return null
  return {
    samples: samples.length,
    bandwidthKBps: medianOrNull(samples.map((sample) => sample.bandwidthKBps)),
    rttMs: medianOrNull(samples.map((sample) => sample.rttMs)),
    frameLatencyMs: medianOrNull(samples.map((sample) => sample.frameLatencyMs)),
  }
}

export function classifyStats(stats: AdaptStats, tuning: AdaptTuning): AdaptVerdict {
  const { rttMs, frameLatencyMs, bandwidthKBps } = stats
  if (rttMs === null && frameLatencyMs === null) return 'neutral'
  if ((rttMs !== null && rttMs > tuning.rttWeakMs) || (frameLatencyMs !== null && frameLatencyMs > tuning.frameWeakMs)) {
    return 'weak'
  }
  const rttGood = rttMs === null ? true : rttMs <= tuning.rttSurplusMs
  const frameGood = frameLatencyMs === null ? true : frameLatencyMs <= tuning.frameSurplusMs

  const headroom = bandwidthKBps !== null && bandwidthKBps <= tuning.bandwidthSurplusKBps
  return rttGood && frameGood && headroom ? 'surplus' : 'neutral'
}

export interface AdaptState {

  level: number | null

  weakWindows: number

  surplusWindows: number

  lastChangeMs: number | null

  lockUntilMs: number | null

  reason: string | null

  lastAction: 'down' | 'up' | null

  lastVerdict: AdaptVerdict
}

export function createAdaptState(): AdaptState {
  return {
    level: null,
    weakWindows: 0,
    surplusWindows: 0,
    lastChangeMs: null,
    lockUntilMs: null,
    reason: null,
    lastAction: null,
    lastVerdict: 'neutral',
  }
}

function labelOf(level: number | null): string {
  if (level === null) return '设置默认档'
  return QUALITY_PRESETS[level]?.label ?? '设置默认档'
}

export interface AdaptInput {
  state: AdaptState

  stats: AdaptStats | null

  ceilingIndex: number
  nowMs: number
  tuning: AdaptTuning

  enabled: boolean
}

export interface AdaptOutcome {
  state: AdaptState

  changed: boolean
  direction: 'down' | 'up' | null
  verdict: AdaptVerdict
}

export function decideAdaptation(input: AdaptInput): AdaptOutcome {
  const state: AdaptState = { ...input.state }
  if (!input.enabled || input.ceilingIndex < 0 || input.stats === null) {

    return { state: { ...state, weakWindows: 0, surplusWindows: 0 }, changed: false, direction: null, verdict: state.lastVerdict }
  }
  const verdict = classifyStats(input.stats, input.tuning)
  state.lastVerdict = verdict
  if (verdict === 'weak') {
    state.weakWindows += 1
    state.surplusWindows = 0
  } else if (verdict === 'surplus') {
    state.surplusWindows += 1
    state.weakWindows = 0
  } else {
    state.weakWindows = 0
    state.surplusWindows = 0
  }

  const locked = state.lockUntilMs !== null && input.nowMs < state.lockUntilMs
  const cooling = state.lastChangeMs !== null && input.nowMs - state.lastChangeMs < input.tuning.cooldownMs
  if (locked) {
    state.weakWindows = 0
    state.surplusWindows = 0
    return { state, changed: false, direction: null, verdict }
  }
  if (cooling) return { state, changed: false, direction: null, verdict }

  if (state.weakWindows >= input.tuning.downWindows) {
    const next = state.level === null ? input.ceilingIndex : state.level - 1
    if (next < 0 || next === state.level) {

      state.weakWindows = 0
      return { state, changed: false, direction: null, verdict }
    }
    const previous = state.level
    state.level = next
    state.weakWindows = 0
    state.surplusWindows = 0
    state.lastChangeMs = input.nowMs
    state.lastAction = 'down'
    state.reason = previous === null
      ? `网络偏弱，已自动降为 ${labelOf(next)}`
      : `网络仍然偏弱，已再降为 ${labelOf(next)}`
    return { state, changed: true, direction: 'down', verdict }
  }

  if (state.surplusWindows >= input.tuning.upWindows) {
    if (state.level === null) {

      state.surplusWindows = 0
      return { state, changed: false, direction: null, verdict }
    }
    const next = state.level >= input.ceilingIndex ? null : state.level + 1
    state.level = next
    state.weakWindows = 0
    state.surplusWindows = 0
    state.lastChangeMs = input.nowMs
    state.lastAction = 'up'
    state.reason = next === null
      ? '网络恢复，已回到设置默认档（不会自动升到「清晰」）'
      : `网络恢复，已升为 ${labelOf(next)}`
    return { state, changed: true, direction: 'up', verdict }
  }

  return { state, changed: false, direction: null, verdict }
}

export function withLock(state: AdaptState, nowMs: number, lockMs: number): AdaptState {
  return {
    ...state,
    lockUntilMs: nowMs + lockMs,
    weakWindows: 0,
    surplusWindows: 0,
    reason: null,
  }
}

export function clearLock(state: AdaptState): AdaptState {
  return { ...state, lockUntilMs: null, weakWindows: 0, surplusWindows: 0 }
}

export function ceilingIndexForScale(baseScale: StreamScale): number {
  return adaptRungs(baseScale).ceilingIndex
}
