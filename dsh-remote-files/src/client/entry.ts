import { FileDialog, FileMenuItem } from './file-panel.tsx'

export const name = 'dsh-remote-files'

export const inject = ['slots']

interface ClientCtxLike {
  effect?: (setup: () => void | (() => void), label?: string) => unknown
  slots?: {
    inject(name: string, register: () => () => void): () => void
    register(spec: Record<string, unknown>, component: unknown): () => void
  }
}

export function apply(ctx: ClientCtxLike): void {
  const slots = ctx.slots
  if (slots === undefined) {
    console.warn('[dsh-remote-files] slots 服务不可用——文件面板入口未注册')
    return
  }
  ctx.effect?.(() => slots.inject('sidebar.panellist.actions', () => slots.register(
    { name: 'sidebar.panellist.actions', id: 'remote-files' },
    FileMenuItem,
  )), 'dsh-remote-files: sidebar action')
  ctx.effect?.(() => slots.inject('shell.overlay', () => slots.register(
    { name: 'shell.overlay', id: 'remote-files-dialog' },
    FileDialog,
  )), 'dsh-remote-files: file dialog')
  console.log('[dsh-remote-files] client apply（文件面板入口已接线）')
}
