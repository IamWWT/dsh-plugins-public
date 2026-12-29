import { execFile } from 'node:child_process'
import { accessSync, constants as fsConstants } from 'node:fs'
import * as path from 'node:path'

export interface RunResult {
  ok: boolean
  code: number | null
  stdout: string
  stderr: string
}

export type Runner = (
  file: string,
  args: string[],
  options?: { env?: NodeJS.ProcessEnv; timeoutMs?: number },
) => Promise<RunResult>

export const execRunner: Runner = (file, args, options = {}) => new Promise((resolve) => {
  execFile(
    file,
    args,
    {
      timeout: options.timeoutMs ?? 4000,
      maxBuffer: 1024 * 1024,
      env: options.env ?? process.env,
    },
    (error, stdout, stderr) => {
      if (error === null || error === undefined) {
        resolve({ ok: true, code: 0, stdout: String(stdout), stderr: String(stderr) })
        return
      }
      const code = typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : null
      resolve({ ok: false, code, stdout: String(stdout ?? ''), stderr: String(stderr ?? error.message) })
    },
  )
})

export function resolveExecutable(binary: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const name = binary.trim()
  if (name === '') return undefined
  const candidates: string[] = []
  if (path.isAbsolute(name)) candidates.push(name)
  else {
    for (const dir of (env.PATH ?? '').split(path.delimiter)) {
      if (dir.trim() !== '') candidates.push(path.join(dir, name))
    }
  }
  for (const candidate of candidates) {
    try {
      accessSync(candidate, fsConstants.X_OK)
      return candidate
    } catch {

    }
  }
  return undefined
}
