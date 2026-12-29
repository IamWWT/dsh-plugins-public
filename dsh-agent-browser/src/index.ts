import type { Context } from '@deepseek-ai/cordis'
import { resolveConfig } from './host/config.ts'
import { registerRoutes } from './host/routes.ts'
import { BrowserSession } from './host/session.ts'
import { registerTools } from './host/tools.ts'

export const name = 'dsh-agent-browser'

export const VERSION = '0.2.4'

export const inject = ['tools', 'connection']

export async function apply(ctx: Context, rawConfig: unknown = {}): Promise<void> {
  const config = resolveConfig(rawConfig)
  const session = new BrowserSession(config)
  session.startPassiveRefresh()

  const routeCount = registerRoutes(ctx as unknown as Parameters<typeof registerRoutes>[0], session)
  const toolCount = await registerTools(ctx as unknown as Parameters<typeof registerTools>[0], session)

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      session.stop()
      void session.close().catch(() => undefined)
    }, 'dsh-agent-browser: shutdown')
  }

  console.log(
    `[dsh-agent-browser] host ready v${VERSION}：${toolCount} 个工具、${routeCount} 条路由；`
    + `profile=${config.profileDir}，headless=${String(config.headless)}，shareCredentials=${String(config.shareCredentials)}`,
  )
}
