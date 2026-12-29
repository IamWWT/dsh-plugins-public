import type { Context } from '@deepseek-ai/cordis'
import { createCollector } from './host/state.ts'
import { registerRoutes } from './host/routes.ts'
import { registerTools } from './host/tools.ts'
import { PLUGIN_ID, ROUTES } from './shared/constants.ts'

export const name = PLUGIN_ID

export const VERSION = '0.1.6'

export const inject = ['tools', 'connection']

export async function apply(ctx: Context): Promise<void> {
  const collector = createCollector(ctx as unknown as Parameters<typeof createCollector>[0])
  const routeCount = registerRoutes(
    ctx as unknown as Parameters<typeof registerRoutes>[0],
    collector,
  )
  const toolCount = await registerTools(
    ctx as unknown as Parameters<typeof registerTools>[0],
    collector,
  )
  console.log(
    `[${PLUGIN_ID}] host ready v${VERSION}：${toolCount} 个工具、${routeCount} 条路由（${ROUTES.state}）`,
  )
}
