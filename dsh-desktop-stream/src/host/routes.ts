import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { API_PREFIX, PRESET_IDS, ROUTES, WS_H264_PATH, WS_PATH, type ErrorResult, type PresetId, type StreamTarget } from '../shared/contracts.ts'
import { isLoopbackHost } from '../shared/target.ts'
import { snapScale } from './config.ts'
import { StreamError, type DesktopStreamService } from './service.ts'
import { validateWindowId } from './windows.ts'
import { rejectionResponse } from './ws.ts'

const MAX_BODY_BYTES = 16 * 1024

interface WebServerLike {
  register(route: {
    kind: 'prefix' | 'exact'
    path: string
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>

    auth?: 'anonymous' | 'required' | 'deny'
  }): () => unknown
  registerUpgrade(route: {
    path: string
    handler: (req: IncomingMessage, socket: Duplex, head: Buffer) => void | Promise<void>

    auth?: 'anonymous' | 'required' | 'deny'
  }): () => unknown
}

export interface HostCtxLike {
  webServer: WebServerLike
  effect?: (setup: () => () => void, label?: string) => unknown
}

export interface RouteDeps {
  service: DesktopStreamService

  readSettings(): { allowLan: boolean; allowControl: boolean }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  })
  res.end(text)
}

function fail(res: ServerResponse, status: number, error: string, hint?: string): void {
  const body: ErrorResult = hint === undefined ? { ok: false, error } : { ok: false, error, hint }
  json(res, status, body)
}

export function isLoopbackAuthority(host: string | undefined): boolean {
  return isLoopbackHost(host)
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.byteLength
      if (size > MAX_BODY_BYTES) {
        reject(new StreamError(413, `请求体超过 ${MAX_BODY_BYTES} 字节上限`))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text === '') {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(text))
      } catch {
        reject(new StreamError(400, '请求体不是合法 JSON'))
      }
    })
    req.on('error', (error: Error) => { reject(error) })
  })
}

async function authorize(
  deps: RouteDeps,
  req: IncomingMessage,
  res: ServerResponse,
  route: string,
): Promise<boolean> {
  const settings = deps.readSettings()
  if (!settings.allowLan && !isLoopbackAuthority(req.headers.host)) {
    await deps.service.auditor.write({
      action: 'lan-reject',
      detail: `${route} host=${String(req.headers.host)} allowLan=false`,
      ...(req.headers['cf-connecting-ip'] === undefined ? {} : { ip: String(req.headers['cf-connecting-ip']) }),
    })
    fail(res, 403, '「允许局域网访问」已关闭（默认）', '到 设置 → 插件 → dsh-desktop-stream 打开 allowLan 后重试；本机 127.0.0.1 不受影响')
    return false
  }
  return true
}

function requireMethod(res: ServerResponse, req: IncomingMessage, ...methods: string[]): boolean {
  const method = req.method ?? 'GET'
  if (methods.includes(method)) return true
  res.writeHead(405, { allow: methods.join(', '), 'cache-control': 'no-store' })
  res.end()
  return false
}

export function parseTarget(value: unknown): StreamTarget {
  if (value === undefined || value === null || value === '') return { kind: 'screen' }
  const windowId = validateWindowId(value)
  if (windowId === undefined) {
    throw new StreamError(400, 'windowId 非法（只接受十进制或 0x 十六进制窗口 id）', '从 GET /api/desktop-stream/windows 的 windows[].id 取一个值再试')
  }
  return { kind: 'window', windowId }
}

export function parseSessionPatch(body: unknown): {
  manual?: boolean
  frameRate?: number
  quality?: 'low' | 'balanced' | 'high'
  scale?: 0.5 | 0.75 | 1
  preset?: PresetId | null
  unlock?: boolean
} {
  if (body === null || typeof body !== 'object') {
    throw new StreamError(400, '请求体必须是 JSON 对象', '例如 {"preset":"smooth"}')
  }
  const fields = body as Record<string, unknown>
  const patch: {
    manual?: boolean
    frameRate?: number
    quality?: 'low' | 'balanced' | 'high'
    scale?: 0.5 | 0.75 | 1
    preset?: PresetId | null
    unlock?: boolean
  } = {}
  if (typeof fields.manual === 'boolean') patch.manual = fields.manual
  if (typeof fields.unlock === 'boolean') patch.unlock = fields.unlock
  if (fields.preset !== undefined) {
    if (fields.preset === null || fields.preset === '') patch.preset = null
    else if (typeof fields.preset === 'string' && (PRESET_IDS as readonly string[]).includes(fields.preset)) {
      patch.preset = fields.preset as PresetId
    } else {
      throw new StreamError(400, 'preset 只接受 smooth/balanced/clear（或 null = 跟随设置）', '面板「画质档位」的取值即在此列')
    }
  }
  if (fields.frameRate !== undefined) {
    if (typeof fields.frameRate !== 'number' || !Number.isFinite(fields.frameRate)) {
      throw new StreamError(400, 'frameRate 必须是数字（1–30）', '从面板档位选择里取一个值')
    }
    patch.frameRate = Math.min(30, Math.max(1, Math.round(fields.frameRate)))
  }
  if (fields.quality !== undefined) {
    if (fields.quality !== 'low' && fields.quality !== 'balanced' && fields.quality !== 'high') {
      throw new StreamError(400, 'quality 只接受 low/balanced/high', '从面板档位选择里选一个')
    }
    patch.quality = fields.quality
  }
  if (fields.scale !== undefined) {
    if (typeof fields.scale !== 'number' || !Number.isFinite(fields.scale)) {
      throw new StreamError(400, 'scale 必须是数字（0.5/0.75/1）', '从面板缩放选择里选一个')
    }
    patch.scale = snapScale(fields.scale)
  }
  return patch
}

export function parseAdaptPatch(body: unknown): {
  inject: { bandwidthKBps?: number | null; rttMs?: number | null; frameLatencyMs?: number | null } | null
} {
  if (body === null || typeof body !== 'object') {
    throw new StreamError(400, '请求体必须是 JSON 对象', '例如 {"inject":{"rttMs":600,"bandwidthKBps":30}}')
  }
  const fields = body as Record<string, unknown>
  if (!('inject' in fields)) {
    throw new StreamError(400, '缺少 inject 字段', '{"inject":null} = 停止注入恢复真实采样')
  }
  if (fields.inject === null) return { inject: null }
  if (typeof fields.inject !== 'object' || Array.isArray(fields.inject)) {
    throw new StreamError(400, 'inject 必须是对象或 null', '例如 {"rttMs":600,"bandwidthKBps":30}')
  }
  const raw = fields.inject as Record<string, unknown>
  const pick = (name: 'bandwidthKBps' | 'rttMs' | 'frameLatencyMs'): number | null | undefined => {
    const value = raw[name]
    if (value === undefined) return undefined
    if (value === null) return null
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new StreamError(400, `${name} 必须是数字或 null`, '例如 {"rttMs":600}')
    }
    return value
  }
  const inject: { bandwidthKBps?: number | null; rttMs?: number | null; frameLatencyMs?: number | null } = {}
  for (const name of ['bandwidthKBps', 'rttMs', 'frameLatencyMs'] as const) {
    const value = pick(name)
    if (value !== undefined) inject[name] = value
  }
  if (Object.keys(inject).length === 0) {
    throw new StreamError(400, 'inject 里没有任何有效字段', '至少给 rttMs / bandwidthKBps / frameLatencyMs 之一')
  }
  return { inject }
}

export function registerRoutes(ctx: HostCtxLike, deps: RouteDeps): Array<() => unknown> {
  const disposers: Array<() => unknown> = []
  const { service } = deps

  disposers.push(ctx.webServer.register({
    kind: 'prefix',
    path: API_PREFIX,

    auth: 'required',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://desktop-stream.invalid')
      const path = url.pathname
      try {
        if (path === ROUTES.status) {
          if (!requireMethod(res, req, 'GET')) return
          if (!await authorize(deps, req, res, 'status')) return
          json(res, 200, await service.status({ loopback: isLoopbackAuthority(req.headers.host) }))
          return
        }
        if (path === ROUTES.start) {
          if (!requireMethod(res, req, 'POST')) return
          if (!await authorize(deps, req, res, 'start')) return
          const body = await readBody(req)
          const fields = body as { viewOnly?: unknown; windowId?: unknown }
          const viewOnly = typeof fields.viewOnly === 'boolean' ? fields.viewOnly : true
          const target = parseTarget(fields.windowId)
          json(res, 200, await service.start(viewOnly, target, { loopback: isLoopbackAuthority(req.headers.host) }))
          return
        }
        if (path === ROUTES.windows) {
          if (!requireMethod(res, req, 'GET')) return
          if (!await authorize(deps, req, res, 'windows')) return
          json(res, 200, { ok: true, ...await service.listWindows() })
          return
        }
        if (path === ROUTES.session) {
          if (!requireMethod(res, req, 'POST')) return
          if (!await authorize(deps, req, res, 'session')) return
          const body = await readBody(req)
          json(res, 200, await service.setSession(
            parseSessionPatch(body),
            { loopback: isLoopbackAuthority(req.headers.host) },
          ))
          return
        }
        if (path === ROUTES.adapt) {
          if (!requireMethod(res, req, 'POST')) return
          if (!await authorize(deps, req, res, 'adapt')) return
          const body = await readBody(req)
          const parsed = parseAdaptPatch(body)
          json(res, 200, await service.injectAdaptSample(parsed.inject, { loopback: isLoopbackAuthority(req.headers.host) }))
          return
        }
        if (path === ROUTES.stop) {
          if (!requireMethod(res, req, 'POST')) return
          if (!await authorize(deps, req, res, 'stop')) return
          json(res, 200, await service.stop('api'))
          return
        }
        if (path === ROUTES.input) {
          if (!requireMethod(res, req, 'POST')) return
          if (!await authorize(deps, req, res, 'input')) return
          json(res, 200, await service.recordInput())
          return
        }

        if (path === ROUTES.inputEvent) {
          if (!requireMethod(res, req, 'POST')) return
          if (!await authorize(deps, req, res, 'input-event')) return
          const body = await readBody(req)
          json(res, 200, await service.injectInput(body))
          return
        }
        if (path === ROUTES.audit) {
          if (!requireMethod(res, req, 'GET')) return
          if (!await authorize(deps, req, res, 'audit')) return
          const limit = Number(url.searchParams.get('limit') ?? '50')
          json(res, 200, await service.audit(Number.isFinite(limit) ? limit : 50))
          return
        }
        fail(res, 404, `未知路由 ${path}`, `可用：${Object.values(ROUTES).join(' , ')}`)
      } catch (error) {
        if (error instanceof StreamError) {
          fail(res, error.status, error.message, error.hint)
          return
        }
        fail(res, 500, error instanceof Error ? error.message : String(error))
      }
    },
  }))

  disposers.push(ctx.webServer.registerUpgrade({
    path: WS_PATH,

    auth: 'required',
    handler: async (req, socket, head) => {

      const settings = deps.readSettings()
      if (!settings.allowLan && !isLoopbackAuthority(req.headers.host)) {
        await service.auditor.write({
          action: 'lan-reject',
          detail: `ws host=${String(req.headers.host)} allowLan=false`,
          ...(req.headers['cf-connecting-ip'] === undefined ? {} : { ip: String(req.headers['cf-connecting-ip']) }),
        })
        socket.end(rejectionResponse(403, 'Forbidden'))
        return
      }

      const state = service.vnc.snapshot()
      if (!state.running || state.port === undefined) {
        socket.end(rejectionResponse(409, 'Conflict'))
        return
      }

      await service.proxy.attach({
        req,
        socket,
        head,
        port: state.port,
        viewOnly: state.viewOnly,
      })
    },
  }))

  disposers.push(ctx.webServer.registerUpgrade({
    path: WS_H264_PATH,

    auth: 'required',
    handler: async (req, socket, head) => {
      const settings = deps.readSettings()
      if (!settings.allowLan && !isLoopbackAuthority(req.headers.host)) {
        await service.auditor.write({
          action: 'lan-reject',
          detail: `ws-h264 host=${String(req.headers.host)} allowLan=false`,
          ...(req.headers['cf-connecting-ip'] === undefined ? {} : { ip: String(req.headers['cf-connecting-ip']) }),
        })
        socket.end(rejectionResponse(403, 'Forbidden'))
        return
      }
      let target: StreamTarget
      let control: boolean
      try {
        target = parseH264Target(req.url, service.defaultTarget())
        control = parseH264Control(req.url)
      } catch (error) {
        await service.auditor.write({
          action: 'auth-reject',
          detail: `ws-h264 目标非法：${error instanceof Error ? error.message : String(error)}`,
        })
        socket.end(rejectionResponse(400, 'Bad Request'))
        return
      }
      await service.attachH264({ req, socket, head, target, control })
    },
  }))

  return disposers
}

export function parseH264Target(url: string | undefined, fallback: StreamTarget = { kind: 'screen' }): StreamTarget {
  const search = new URL(url ?? '/', 'http://desktop-stream.invalid').searchParams
  if (search.has('screen')) return { kind: 'screen' }
  if (!search.has('windowId')) return fallback
  return parseTarget(search.get('windowId'))
}

export function parseH264Control(url: string | undefined): boolean {
  const value = new URL(url ?? '/', 'http://desktop-stream.invalid').searchParams.get('control')
  return value === '1' || value === 'true'
}
