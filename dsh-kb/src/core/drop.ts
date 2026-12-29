import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { DropRecord, DropResult, DropStats } from './types.ts'

export const DROP_DIR = 'context-drop'
export const DROP_FILE = (day: string): string => `${day}.jsonl`

export function resolveAuditRoot(explicit?: string): string {
  const clean = explicit?.trim()
  if (clean) return path.resolve(clean)
  const env = process.env.DSH_KB_AUDIT_ROOT?.trim()
  if (env) return path.resolve(env)
  const root = process.env.DSH_KB_ROOT?.trim()
  if (root) return path.join(path.dirname(path.resolve(root)), 'audit')
  return path.join(homedir(), '.dsh-kb', 'audit')
}

export function dayStamp(at: Date): string {
  const y = at.getFullYear()
  const m = `${at.getMonth() + 1}`.padStart(2, '0')
  const d = `${at.getDate()}`.padStart(2, '0')
  return `${y}-${m}-${d}`
}

function readDrops(file: string): DropRecord[] {
  if (!existsSync(file)) return []
  const out: DropRecord[] = []
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const text = line.trim()
    if (!text) continue
    try {
      const parsed = JSON.parse(text) as Partial<DropRecord>
      if (typeof parsed.id === 'string' && parsed.id && typeof parsed.at === 'string' && parsed.at) {
        out.push({ id: parsed.id, reason: typeof parsed.reason === 'string' ? parsed.reason : '', at: parsed.at })
      }
    } catch {
    }
  }
  return out
}

export function recordDrop(opts: { id: string; reason: string; at?: Date; auditRoot?: string }): DropResult {
  const id = (opts.id ?? '').trim()
  if (!id) throw new Error('drop 需要 --id（要丢弃的上下文或文档 id）')
  const reason = (opts.reason ?? '').trim()
  if (!reason) throw new Error('drop 需要 --reason（写清为什么丢弃，进审计记录）')

  const at = opts.at ?? new Date()
  const day = dayStamp(at)
  const dir = path.join(resolveAuditRoot(opts.auditRoot), DROP_DIR)
  const file = path.join(dir, DROP_FILE(day))
  const existing = readDrops(file).find((r) => r.id === id)
  if (existing) return { duplicate: true, path: file, record: existing }

  const record: DropRecord = { id, reason, at: at.toISOString() }
  mkdirSync(dir, { recursive: true })
  appendFileSync(file, `${JSON.stringify(record)}\n`, { encoding: 'utf8', mode: 0o600 })
  return { duplicate: false, path: file, record }
}

export function dropStats(opts: { auditRoot?: string; at?: Date } = {}): DropStats {
  const dir = path.join(resolveAuditRoot(opts.auditRoot), DROP_DIR)
  const today = dayStamp(opts.at ?? new Date())
  const droppedToday = new Set(readDrops(path.join(dir, DROP_FILE(today))).map((r) => r.id)).size

  let lastDropAt: string | null = null
  if (existsSync(dir)) {
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.jsonl')).sort().reverse()) {
      const records = readDrops(path.join(dir, name))
      const last = records[records.length - 1]
      if (last) {
        lastDropAt = last.at
        break
      }
    }
  }
  return { droppedToday, lastDropAt }
}
