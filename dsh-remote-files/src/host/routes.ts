import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import { Readable } from 'node:stream'
import { createAuditor } from './audit.ts'
import {
  guardExisting,
  guardNewChild,
  isInside,
  denyHit,
  parentWithin,
  resolveRoots,
} from './paths.ts'
import type { FileEntry, HealthResult, ListResult } from '../shared/contracts.ts'
import { ROUTES } from '../shared/contracts.ts'
import type { ResolvedConfig } from './config.ts'

const TMP_PREFIX = '.dsh-upload-'

interface ConnectionFetchLike {
  fetch: {
    register(route: {
      path: string
      methods: readonly string[]
      requestBody: 'buffered' | 'streaming'
      fetch: (request: Request) => Promise<Response>
    }): () => unknown
  }
}

interface HostCtxLike {
  connection?: ConnectionFetchLike
  effect?: (setup: () => unknown, label?: string) => unknown
}

interface Runtime {
  cfg: ResolvedConfig
  roots: string[]
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

function fail(status: number, error: string): Response {
  return json(status, { ok: false, error })
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function targetOf(url: URL, key: string, fallback: string): string {
  const raw = url.searchParams.get(key)
  if (raw === null || raw.trim() === '') return fallback
  return raw
}

function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

function parseRange(header: string | null, size: number): { start: number; end: number } | 'invalid' | undefined {
  if (header === null) return undefined
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (match === null) return 'invalid'
  const [, rawStart, rawEnd] = match
  if (rawStart === '' && rawEnd === '') return 'invalid'
  if (rawStart === '') {
    const suffix = Number(rawEnd)
    if (!Number.isFinite(suffix) || suffix <= 0) return 'invalid'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(rawStart)
  const end = rawEnd === '' ? size - 1 : Number(rawEnd)
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return 'invalid'
  return { start, end: Math.min(end, size - 1) }
}

async function handleList(runtime: Runtime, url: URL): Promise<Response> {
  const requested = targetOf(url, 'path', runtime.cfg.home)
  const guarded = await guardExisting(runtime.roots, runtime.cfg.deny, runtime.cfg.home, requested)
  if (!guarded.ok) return fail(guarded.status, guarded.reason)
  const stat = await fsp.stat(guarded.real)
  if (!stat.isDirectory()) return fail(400, 'path 不是目录')

  let dirents: import('node:fs').Dirent[]
  try {
    dirents = await fsp.readdir(guarded.real, { withFileTypes: true })
  } catch (error) {
    return fail(403, `无法读取目录：${messageOf(error)}`)
  }

  const entries: FileEntry[] = []
  let truncated = false
  for (const dirent of dirents) {
    if (dirent.name.startsWith(TMP_PREFIX)) continue
    if (entries.length >= runtime.cfg.maxListEntries) {
      truncated = true
      break
    }
    const full = path.join(guarded.real, dirent.name)
    const entry: FileEntry = { name: dirent.name, path: full, dir: false, size: 0, mtime: 0, link: false, blocked: false }
    if (dirent.isSymbolicLink()) {
      entry.link = true
      try {
        const real = await fsp.realpath(full)
        const within = runtime.roots.some((root) => isInside(root, real))
        const hit = denyHit(runtime.cfg.deny, runtime.cfg.home, real)
        if (!within || hit !== undefined) {
          entry.blocked = true
          entry.blockedReason = within ? `符号链接目标命中拒绝名单：${hit}` : '符号链接指向允许访问的根之外'
          entries.push(entry)
          continue
        }
      } catch {
        entry.blocked = true
        entry.blockedReason = '符号链接目标不存在或不可读'
        entries.push(entry)
        continue
      }
    }
    const hit = denyHit(runtime.cfg.deny, runtime.cfg.home, full)
    if (hit !== undefined) {
      entry.blocked = true
      entry.blockedReason = `命中拒绝名单：${hit}`
      entries.push(entry)
      continue
    }
    try {
      const st = await fsp.stat(full)
      entry.dir = st.isDirectory()
      entry.size = st.isDirectory() ? 0 : st.size
      entry.mtime = Math.round(st.mtimeMs)
    } catch {
      entry.blocked = true
      entry.blockedReason = '无法读取条目属性'
    }
    entries.push(entry)
  }

  entries.sort((a, b) => {
    if (a.dir !== b.dir) return a.dir ? -1 : 1
    return a.name.localeCompare(b.name, 'zh')
  })

  const result: ListResult = {
    ok: true,
    path: guarded.real,
    parent: parentWithin(runtime.roots, guarded.real),
    home: runtime.cfg.home,
    roots: runtime.roots,
    maxUploadBytes: runtime.cfg.maxUploadBytes,
    entries,
    truncated,
  }
  return json(200, result)
}

async function handleDownload(runtime: Runtime, request: Request, url: URL, audit: ReturnType<typeof createAuditor>): Promise<Response> {
  const requested = targetOf(url, 'path', '')
  if (requested === '') return fail(400, '缺少 path 参数')
  const guarded = await guardExisting(runtime.roots, runtime.cfg.deny, runtime.cfg.home, requested)
  if (!guarded.ok) return fail(guarded.status, guarded.reason)
  const stat = await fsp.stat(guarded.real)
  if (stat.isDirectory()) return fail(400, '目录不支持直接下载；请进入目录逐个下载')
  if (!stat.isFile()) return fail(400, '不是常规文件')

  const range = parseRange(request.headers.get('range'), stat.size)
  const headers: Record<string, string> = {
    'content-type': 'application/octet-stream',
    'content-disposition': contentDisposition(path.basename(guarded.real)),
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  }
  if (range === 'invalid') {
    return new Response(null, {
      status: 416,
      headers: { ...headers, 'content-range': `bytes */${stat.size}` },
    })
  }
  const start = range === undefined ? 0 : range.start
  const end = range === undefined ? Math.max(0, stat.size - 1) : range.end
  const bytes = stat.size === 0 ? 0 : end - start + 1
  headers['content-length'] = String(bytes)
  if (range !== undefined) headers['content-range'] = `bytes ${start}-${end}/${stat.size}`

  void audit.write({ action: 'download', path: guarded.real, bytes, status: range === undefined ? 200 : 206 }, request)

  if (request.method === 'HEAD') return new Response(null, { status: range === undefined ? 200 : 206, headers })
  if (stat.size === 0) return new Response(new Uint8Array(0), { status: 200, headers })
  const stream = fs.createReadStream(guarded.real, { start, end })
  return new Response(Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>, {
    status: range === undefined ? 200 : 206,
    headers,
  })
}

async function handleUpload(runtime: Runtime, request: Request, url: URL, audit: ReturnType<typeof createAuditor>): Promise<Response> {
  const dir = targetOf(url, 'dir', runtime.cfg.home)
  const name = url.searchParams.get('name') ?? ''
  const overwrite = url.searchParams.get('overwrite') === '1'

  const guardedDir = await guardExisting(runtime.roots, runtime.cfg.deny, runtime.cfg.home, dir)
  if (!guardedDir.ok) return fail(guardedDir.status, guardedDir.reason)
  const dirStat = await fsp.stat(guardedDir.real)
  if (!dirStat.isDirectory()) return fail(400, 'dir 不是目录')

  const guardedFile = guardNewChild(runtime.roots, runtime.cfg.deny, runtime.cfg.home, guardedDir.real, name)
  if (!guardedFile.ok) return fail(guardedFile.status, guardedFile.reason)
  const target = guardedFile.real

  const declared = Number(request.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > runtime.cfg.maxUploadBytes) {
    return fail(413, `文件超过上限（${runtime.cfg.maxUploadBytes} 字节）`)
  }
  if (request.body === null) return fail(400, '缺少请求体')

  if (!overwrite) {
    try {
      await fsp.stat(target)
      return fail(409, '同名文件已存在；确认覆盖请带 overwrite=1')
    } catch {}
  }

  const tmp = path.join(guardedDir.real, `${TMP_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  const out = fs.createWriteStream(tmp, { mode: 0o600 })
  let bytes = 0
  let tooLarge = false
  try {
    const nodeStream = Readable.fromWeb(request.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>)
    for await (const chunk of nodeStream) {
      const buffer = chunk as Buffer
      bytes += buffer.length
      if (bytes > runtime.cfg.maxUploadBytes) {
        tooLarge = true
        break
      }
      if (!out.write(buffer)) {
        await new Promise<void>((resolve) => { out.once('drain', () => { resolve() }) })
      }
    }
    if (tooLarge) {
      out.destroy()
      await fsp.rm(tmp, { force: true })
      void audit.write({ action: 'upload', path: target, bytes, status: 413 }, request)
      return fail(413, `文件超过上限（${runtime.cfg.maxUploadBytes} 字节）`)
    }
    await new Promise<void>((resolve, reject) => {
      out.end((error?: Error | null) => { if (error) reject(error); else resolve() })
    })
    await fsp.rename(tmp, target)
  } catch (error) {
    out.destroy()
    await fsp.rm(tmp, { force: true }).catch(() => {})
    return fail(500, `写入失败：${messageOf(error)}`)
  }

  void audit.write({ action: 'upload', path: target, bytes, status: 200 }, request)
  return json(200, { ok: true, path: target, bytes })
}

async function handleMkdir(runtime: Runtime, request: Request, audit: ReturnType<typeof createAuditor>): Promise<Response> {
  const text = await request.text()
  if (text.length > 8192) return fail(413, '请求体过大')
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return fail(400, '请求体不是合法 JSON')
  }
  if (typeof body !== 'object' || body === null) return fail(400, '请求体不是对象')
  const { dir, name } = body as { dir?: unknown; name?: unknown }
  if (typeof dir !== 'string' || dir.trim() === '') return fail(400, 'dir 必填')
  if (typeof name !== 'string' || name.trim() === '') return fail(400, 'name 必填')

  const guardedDir = await guardExisting(runtime.roots, runtime.cfg.deny, runtime.cfg.home, dir)
  if (!guardedDir.ok) return fail(guardedDir.status, guardedDir.reason)
  const guardedNew = guardNewChild(runtime.roots, runtime.cfg.deny, runtime.cfg.home, guardedDir.real, name.trim())
  if (!guardedNew.ok) return fail(guardedNew.status, guardedNew.reason)
  try {
    await fsp.mkdir(guardedNew.real)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST') return fail(409, '同名条目已存在')
    return fail(500, `新建目录失败：${messageOf(error)}`)
  }
  void audit.write({ action: 'mkdir', path: guardedNew.real, status: 200 }, request)
  return json(200, { ok: true, path: guardedNew.real })
}

function handleHealth(runtime: Runtime, version: string): Response {
  const result: HealthResult = {
    ok: true,
    version,
    home: runtime.cfg.home,
    roots: runtime.roots,
    deny: runtime.cfg.deny,
    maxUploadBytes: runtime.cfg.maxUploadBytes,
    auditLog: runtime.cfg.auditLog,
  }
  return json(200, result)
}

export async function registerRoutes(
  ctx: HostCtxLike,
  cfg: Omit<ResolvedConfig, 'roots'> & { rootSpecs: string[] },
  version: string,
): Promise<void> {
  const { roots, warnings } = await resolveRoots(cfg.rootSpecs)
  for (const warning of warnings) console.warn(`[dsh-remote-files] ${warning}`)
  if (roots.length === 0) {
    throw new Error('dsh-remote-files: 没有可用的根目录（检查 config.roots）')
  }
  const { rootSpecs: _ignored, ...rest } = cfg
  const runtime: Runtime = { cfg: { ...rest, roots }, roots }
  const audit = createAuditor(cfg.auditLog, cfg.audit)
  const connection = ctx.connection
  if (connection === undefined) {
    throw new Error('dsh-remote-files: connection 服务不可用（宿主未提供 client-connection）')
  }

  const registers: Array<{ path: string; methods: string[]; requestBody: 'buffered' | 'streaming'; fetch: (request: Request) => Promise<Response> }> = [
    { path: ROUTES.health, methods: ['GET'], requestBody: 'buffered', fetch: async () => handleHealth(runtime, version) },
    {
      path: ROUTES.list,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          return await handleList(runtime, new URL(request.url))
        } catch (error) {
          return fail(500, `列目录失败：${messageOf(error)}`)
        }
      },
    },
    {
      path: ROUTES.download,
      methods: ['GET', 'HEAD'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          return await handleDownload(runtime, request, new URL(request.url), audit)
        } catch (error) {
          return fail(500, `下载失败：${messageOf(error)}`)
        }
      },
    },
    {
      path: ROUTES.upload,
      methods: ['PUT'],
      requestBody: 'streaming',
      fetch: async (request) => {
        try {
          return await handleUpload(runtime, request, new URL(request.url), audit)
        } catch (error) {
          return fail(500, `上传失败：${messageOf(error)}`)
        }
      },
    },
    {
      path: ROUTES.mkdir,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          return await handleMkdir(runtime, request, audit)
        } catch (error) {
          return fail(500, `新建目录失败：${messageOf(error)}`)
        }
      },
    },
  ]

  for (const route of registers) {
    const register = (): unknown => connection.fetch.register(route)
    if (typeof ctx.effect === 'function') ctx.effect(register, `dsh-remote-files: ${route.path}`)
    else register()
  }
  console.log(`[dsh-remote-files] 已注册 ${registers.length} 条 exact 路由；roots=${roots.join(', ')}`)
}
