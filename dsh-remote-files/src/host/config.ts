import * as os from 'node:os'
import * as path from 'node:path'
import z from '@deepseek-ai/schemastery'

export const DEFAULT_DENY: readonly string[] = [
  '.ssh',
  '.gnupg',
  '.aws',
  '.kube',
  '.docker',
  '.password-store',
  '.local/share/keyrings',
  '.config/dsh',
  '.dsh',
  '.dsh',
  '.dsh-sync',
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
]

export interface Config {
  roots: string[]
  deny: string[]
  maxUploadBytes: number
  maxListEntries: number
  dataDir: string
  audit: boolean
}

export const Config = z.object({
  roots: z.array(String).default(['~']),
  deny: z.array(String).default([...DEFAULT_DENY]),
  maxUploadBytes: z.number().min(1).max(1024 * 1024 * 1024).default(80 * 1024 * 1024),
  maxListEntries: z.number().min(1).max(20000).default(2000),
  dataDir: z.string().default(''),
  audit: z.boolean().default(true),
})

export interface ResolvedConfig {
  home: string
  roots: string[]
  deny: string[]
  maxUploadBytes: number
  maxListEntries: number
  auditLog: string
  audit: boolean
}

export function expandHome(input: string, home: string): string {
  const trimmed = input.trim()
  if (trimmed === '' || trimmed === '~') return home
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(home, trimmed.slice(2))
  }
  return path.isAbsolute(trimmed) ? trimmed : path.join(home, trimmed)
}

export function resolveConfig(config: Partial<Config> = {}): Omit<ResolvedConfig, 'roots'> & { rootSpecs: string[] } {
  const home = os.homedir()
  const dataDir = config.dataDir && config.dataDir.trim() !== ''
    ? expandHome(config.dataDir, home)
    : path.join(process.env.DSH_HOME || home, 'remote-files')
  const roots = Array.isArray(config.roots) && config.roots.length > 0 ? config.roots : ['~']
  return {
    home,
    rootSpecs: roots.map((r) => expandHome(r, home)),
    deny: Array.isArray(config.deny) ? config.deny.filter((d) => d.trim() !== '') : [...DEFAULT_DENY],
    maxUploadBytes: config.maxUploadBytes ?? 80 * 1024 * 1024,
    maxListEntries: config.maxListEntries ?? 2000,
    auditLog: path.join(dataDir, 'audit.log'),
    audit: config.audit ?? true,
  }
}
