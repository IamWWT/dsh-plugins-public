import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { AuditAction, AuditEntry } from '../shared/contracts.ts'

export interface Auditor {

  write(entry: Omit<AuditEntry, 'ts'> & { ts?: string }): Promise<void>

  tail(limit: number): Promise<AuditEntry[]>

  readonly logPath: string
}

const TRIM_SLACK = 1.5

export function createAuditor(logPath: string, retain: () => number): Auditor {
  let serial: Promise<void> = Promise.resolve()
  let lines: string[] = []
  let loaded = false

  const load = async (): Promise<void> => {
    if (loaded) return
    loaded = true
    try {
      const text = await fs.readFile(logPath, 'utf8')
      lines = text.split('\n').filter((line) => line.trim() !== '')
    } catch {
      lines = []
    }
  }

  const trim = async (): Promise<void> => {
    const keep = Math.max(20, Math.round(retain()))
    if (lines.length <= keep * TRIM_SLACK) return
    lines = lines.slice(-keep)
    await fs.mkdir(path.dirname(logPath), { recursive: true })
    await fs.writeFile(logPath, lines.length > 0 ? `${lines.join('\n')}\n` : '', { encoding: 'utf8', mode: 0o600 })
  }

  return {
    logPath,
    async write(entry) {
      const record: AuditEntry = { ts: entry.ts ?? new Date().toISOString(), ...entry }
      let line: string
      try {
        line = JSON.stringify(record)
      } catch {
        return
      }
      serial = serial.then(async () => {
        await load()
        await fs.mkdir(path.dirname(logPath), { recursive: true })
        await fs.appendFile(logPath, `${line}\n`, { encoding: 'utf8', mode: 0o600 })
        lines.push(line)
        await trim()
      }).catch((error: unknown) => {
        console.warn('[dsh-desktop-stream] 审计写入失败（不影响请求）', error)
      })
      await serial
    },
    async tail(limit) {
      await load()
      const n = Math.max(0, Math.min(1000, Math.round(limit)))
      const slice = n === 0 ? [] : lines.slice(-n)
      const out: AuditEntry[] = []
      for (const line of slice) {
        try {
          out.push(JSON.parse(line) as AuditEntry)
        } catch {

        }
      }
      return out
    },
  }
}

export const AUDIT_ACTIONS: readonly AuditAction[] = [
  'start', 'stop', 'restart', 'connect', 'disconnect', 'input',
  'auto-revoke', 'auth-reject', 'lan-reject', 'crash', 'settings',
]
