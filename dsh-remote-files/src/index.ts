import type { Context } from '@deepseek-ai/cordis'
import { resolveConfig, type Config } from './host/config.ts'
import { registerRoutes } from './host/routes.ts'

export const name = 'dsh-remote-files'

export const VERSION = '0.1.1'

export const inject = ['connection']

export { Config } from './host/config.ts'

export async function apply(ctx: Context, config: Config): Promise<void> {
  const resolved = resolveConfig(config ?? {})
  await registerRoutes(ctx as unknown as Parameters<typeof registerRoutes>[0], resolved, VERSION)
  console.log(`[dsh-remote-files] host ready v${VERSION}（roots 已归一，路由由 connection 鉴权）`)
}
