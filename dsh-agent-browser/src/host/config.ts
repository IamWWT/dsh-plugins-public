import { homedir } from 'node:os'
import { join } from 'node:path'
import { MAX_TABS_DEFAULT, MAX_TABS_MAX, MAX_TABS_MIN } from '../shared/constants.ts'

export interface ResolvedConfig {
  chromePath: string
  profileDir: string
  dataDir: string
  headless: boolean
  windowWidth: number
  windowHeight: number
  navigationTimeoutMs: number
  actionTimeoutMs: number
  launchTimeoutMs: number
  maxVisibleTextChars: number
  maxElements: number
  dialogAutoDismissMs: number
  maxTabs: number
  shareCredentials: boolean
  usernameEnv: string
  passwordEnv: string
  extraChromeArgs: string[]
}

function pickString(raw: Record<string, unknown>, key: string): string | undefined {
  const value = raw[key]
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

function pickPositive(raw: Record<string, unknown>, key: string, fallback: number): number {
  const value = raw[key]
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback
  return Math.round(value)
}

function pickBoolean(raw: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = raw[key]
  return typeof value === 'boolean' ? value : fallback
}

function pickNonNegative(raw: Record<string, unknown>, key: string, fallback: number, max: number): number {
  const value = raw[key]
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return fallback
  return Math.min(Math.round(value), max)
}

function pickTabLimit(raw: Record<string, unknown>, key: string): number {
  const value = raw[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) return MAX_TABS_DEFAULT
  return Math.min(Math.max(Math.round(value), MAX_TABS_MIN), MAX_TABS_MAX)
}

export function expandHome(input: string): string {
  if (input === '~') return homedir()
  if (input.startsWith('~/')) return join(homedir(), input.slice(2))
  return input
}

export function resolveConfig(raw: unknown): ResolvedConfig {
  const source = (raw ?? {}) as Record<string, unknown>
  const profileDir = expandHome(pickString(source, 'profileDir') ?? '~/.dsh/agent-browser-profile')
  const dataDir = expandHome(pickString(source, 'dataDir') ?? join(profileDir, '..', 'agent-browser'))
  const extra = source.extraChromeArgs
  const extraChromeArgs = Array.isArray(extra) ? extra.filter((item): item is string => typeof item === 'string' && item.trim() !== '') : []
  return {
    chromePath: pickString(source, 'chromePath') ?? '',
    profileDir,
    dataDir,
    headless: pickBoolean(source, 'headless', true),
    windowWidth: pickPositive(source, 'windowWidth', 1280),
    windowHeight: pickPositive(source, 'windowHeight', 900),
    navigationTimeoutMs: pickPositive(source, 'navigationTimeoutMs', 20_000),
    actionTimeoutMs: pickPositive(source, 'actionTimeoutMs', 15_000),
    launchTimeoutMs: pickPositive(source, 'launchTimeoutMs', 20_000),
    maxVisibleTextChars: pickPositive(source, 'maxVisibleTextChars', 4_000),
    maxElements: pickPositive(source, 'maxElements', 150),
    dialogAutoDismissMs: pickNonNegative(source, 'dialogAutoDismissMs', 2_000, 60_000),
    maxTabs: pickTabLimit(source, 'maxTabs'),
    shareCredentials: pickBoolean(source, 'shareCredentials', false),
    usernameEnv: pickString(source, 'usernameEnv') ?? 'DSH_BROWSER_USERNAME',
    passwordEnv: pickString(source, 'passwordEnv') ?? 'DSH_BROWSER_PASSWORD',
    extraChromeArgs,
  }
}
