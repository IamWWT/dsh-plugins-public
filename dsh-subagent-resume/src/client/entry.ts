import { ConfigCard } from './config-card.tsx'

export interface ClientCtxLike {
  readonly slots?: {
    inject(name: string, register: () => unknown): () => void
    register(options: Record<string, unknown>, component: unknown): unknown
  }
  readonly configForms?: {
    get(namespace: string): unknown
    whileServed(namespaces: readonly string[], register: () => unknown): () => void
  }
  effect?(runner: () => unknown, label?: string): void
}

export const inject = ['slots', 'configForms']

const NAMESPACE = 'subagent-resume'

export function apply(ctx: ClientCtxLike): void {
  const slots = ctx.slots
  const configForms = ctx.configForms
  if (slots === undefined || configForms === undefined) {
    console.warn('[dsh-subagent-resume] slots/configForms 不可用 —— 配置卡未注册（Host 侧功能不受影响）')
    return
  }
  const form = configForms.get(NAMESPACE)
  ctx.effect?.(() => configForms.whileServed(
    [NAMESPACE],
    () => slots.inject('plugins.bundle.config', () => slots.register(
      {
        name: 'plugins.bundle.config',
        key: 'dsh-subagent-resume',
        inject: () => ({ form }),
      },
      ConfigCard,
    )),
  ), 'dsh-subagent-resume: config card')
}
