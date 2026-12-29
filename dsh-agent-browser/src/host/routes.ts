import type { BrowserSession } from './session.ts'
import type { PanelState } from '../shared/contracts.ts'
import { ROUTES, VERSION } from '../shared/constants.ts'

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

export interface RouteContextLike {
  connection?: ConnectionFetchLike
  effect?: (setup: () => unknown, label?: string) => unknown
}

const SCREENSHOT_CONTENT_TYPE: Readonly<Record<'png' | 'jpeg' | 'webp', string>> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

export function registerRoutes(ctx: RouteContextLike, session: BrowserSession): number {
  const connection = ctx.connection
  if (connection === undefined) {
    throw new Error('宿主未提供 connection 服务：无法注册 /api/agent-browser.* 路由（inject 声明未生效？）')
  }

  const routes = [
    {
      path: ROUTES.health,
      methods: ['GET'],
      requestBody: 'buffered' as const,
      fetch: async (): Promise<Response> => json(200, {
        ok: true,
        version: VERSION,
        profileDir: session.config.profileDir,
        dataDir: session.config.dataDir,
        headless: session.config.headless,
        shareCredentials: session.config.shareCredentials,
        running: session.state().running,
      }),
    },
    {
      path: ROUTES.state,
      methods: ['GET'],
      requestBody: 'buffered' as const,
      fetch: async (): Promise<Response> => json(200, session.state() satisfies PanelState),
    },
    {
      path: ROUTES.screenshot,
      methods: ['GET', 'HEAD'],
      requestBody: 'buffered' as const,
      fetch: async (request: Request): Promise<Response> => {
        const requested = new URL(request.url).searchParams.get('tab')?.trim() ?? ''
        if (requested !== '' && !session.knownTab(requested)) {
          return json(404, {
            ok: false,
            error: `找不到页面 ${requested}：可用 tab 见 /api/agent-browser.state 的 tabs[]。`,
          })
        }
        const shot = session.latestScreenshot(requested === '' ? undefined : requested)
        if (shot === undefined) {
          return json(404, {
            ok: false,
            error: requested === ''
              ? '还没有截图：先调用 browser_open（或 browser_screenshot）让 Agent 打开一个页面。'
              : `页面 ${requested} 还没有截图：让它先被 browser_open 或 browser_screenshot 拍一次。`,
          })
        }
        const contentType = SCREENSHOT_CONTENT_TYPE[shot.format]
        if (request.method === 'HEAD') {
          return new Response(null, {
            status: 200,
            headers: {
              'content-type': contentType,
              'cache-control': 'no-store',
              'x-agent-browser-rev': String(shot.rev),
            },
          })
        }
        return new Response(new Uint8Array(shot.buffer), {
          status: 200,
          headers: {
            'content-type': contentType,
            'content-length': String(shot.buffer.byteLength),
            'cache-control': 'no-store',
            'x-agent-browser-rev': String(shot.rev),
          },
        })
      },
    },
  ]

  for (const route of routes) {
    const register = (): unknown => connection.fetch.register(route)
    if (typeof ctx.effect === 'function') ctx.effect(register, `dsh-agent-browser: ${route.path}`)
    else register()
  }
  return routes.length
}
