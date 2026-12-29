import { homedir } from 'node:os'
import { join } from 'node:path'

export interface PluginConfig {
  stateDir?: string
  repos?: string[]
  time?: string
  timeZone?: string
  enabled?: boolean
}

export interface ResolvedConfig {
  stateDir: string
  repos: string[]
  time: string
  timeZone: string
  enabled: boolean
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/

export function expandEnv(value: string, env: NodeJS.ProcessEnv = process.env): string {
  return value
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (m, k) => env[k] ?? m)
    .replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, k) => env[k] ?? m)
}

export function resolveConfig(raw: PluginConfig | undefined, home = process.env.DSH_HOME || join(homedir(), '.dsh')): ResolvedConfig {
  const stateDir = raw?.stateDir && raw.stateDir.trim() !== ''
    ? expandEnv(raw.stateDir.trim())
    : join(home, 'skills-evolve')
  const repos = (raw?.repos ?? [])
    .map((r) => expandEnv(String(r).trim()))
    .filter((r) => r !== '')
  const time = (raw?.time ?? '23:30:00').trim()
  if (!TIME_RE.test(time)) throw new Error(`time 格式应为 HH:mm 或 HH:mm:ss，收到：${time}`)
  return {
    stateDir,
    repos,
    time: time.length === 5 ? `${time}:00` : time,
    timeZone: (raw?.timeZone ?? 'Asia/Shanghai').trim() || 'Asia/Shanghai',
    enabled: raw?.enabled !== false,
  }
}
