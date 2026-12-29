import type { StatusCollector } from './state.ts'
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

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

export function registerRoutes(ctx: RouteContextLike, collector: StatusCollector): number {
  const connection = ctx.connection
  if (connection === undefined) {
    throw new Error('宿主未提供 connection 服务：无法注册 /api/agent-status.state（inject 声明未生效？）')
  }
  connection.fetch.register({
    path: ROUTES.state,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async (request: Request): Promise<Response> => {
      try {
        const snapshot = await collector.snapshot(request.signal)
        return json(200, snapshot)
      } catch (error) {

        return json(503, {
          ok: false,
          version: VERSION,
          at: Date.now(),
          error: error instanceof Error ? error.message : String(error),
        })
      }
    },
  })
  return 1
}
