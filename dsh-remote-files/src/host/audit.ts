import * as fs from 'node:fs/promises'
import * as path from 'node:path'

export interface AuditRecord {
  action: 'download' | 'upload' | 'mkdir'
  path: string
  bytes?: number
  status: number
}

export interface Auditor {
  write(record: AuditRecord, request: Request): Promise<void>
}

function sourceOf(request: Request): { ip: string | undefined; ua: string | undefined } {
  const cf = request.headers.get('cf-connecting-ip') ?? undefined
  const xff = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  const ua = request.headers.get('user-agent')?.slice(0, 160) ?? undefined
  return { ip: cf ?? xff, ua }
}

export function createAuditor(logPath: string, enabled: boolean): Auditor {
  let serial = Promise.resolve()
  return {
    async write(record, request) {
      if (!enabled) return
      const { ip, ua } = sourceOf(request)
      const line = `${JSON.stringify({ ts: new Date().toISOString(), ...record, ip, ua })}\n`
      serial = serial.then(async () => {
        await fs.mkdir(path.dirname(logPath), { recursive: true })
        await fs.appendFile(logPath, line, { encoding: 'utf8', mode: 0o600 })
      }).catch((error: unknown) => {
        console.warn('[dsh-remote-files] 审计日志写入失败（不影响请求）', error)
      })
      await serial
    },
  }
}
