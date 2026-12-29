import { PLUGIN_ID, VERSION } from '../shared/constants.ts'

export { VERSION }

export const name = PLUGIN_ID

export function apply(): void {
  console.log(`[${PLUGIN_ID}] host apply v${VERSION}（本插件无 Host 侧逻辑）`)
}
