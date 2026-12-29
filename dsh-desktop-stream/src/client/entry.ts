import type { Context as ClientContext } from '@deepseek-ai/cordis'
import * as React from 'react'
import { MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import { ControlBanner } from './control-banner.tsx'
import { panelMenuIcon } from './panel-icon.tsx'
import { DesktopStreamPanel } from './panel.tsx'
import { SettingsCard, type FormLike } from './settings-card.tsx'
import { ENTRY_ID, PLUGIN_ID } from '../shared/contracts.ts'

export { PLUGIN_ID as name }
export { panelMenuIcon }

export const inject = ['slots', 'layout', 'configForms']

interface ClientCtxLike {
  effect?: (setup: () => void | (() => void), label?: string) => unknown
  slots: {
    inject(name: string, register: () => () => void): () => void
    register(spec: Record<string, unknown>, component: unknown): () => void
  }
  configForms?: {
    get(entryId: string): FormLike
    whileServed(namespaces: string[], register: (served: ReadonlySet<string>) => () => void): () => void
  }

  layout?: {
    selectPanel?(id: string | null): void
    toggleSidebar?(): void
  }
}

export function apply(ctx: ClientContext): void {
  const client = ctx as unknown as ClientCtxLike
  const slots = client.slots

  client.effect?.(() => slots.inject('main', () => slots.register(
    { name: 'main', key: ENTRY_ID, label: () => '桌面远程' },
    DesktopStreamPanel,
  )), 'dsh-desktop-stream: main panel')

  client.effect?.(() => slots.inject('sidebar.panellist.actions', () => slots.register(
    { name: 'sidebar.panellist.actions', id: 'desktop-stream-more', order: -50 },
    (p: { onDismiss: () => void }): React.ReactElement => React.createElement(MenuItemButton, {
      icon: panelMenuIcon(),
      onSelect: () => {
        p.onDismiss()

        if (window.matchMedia('(max-width:767px)').matches) {
          const frame = document.querySelector('[class*="_frame"]:has(>[data-shell-overlay])')
          if (frame !== null && !frame.hasAttribute('data-sidebar-collapsed')) client.layout?.toggleSidebar?.()
        }
        const layout = client.layout
        if (typeof layout?.selectPanel !== 'function') {

          console.warn('[dsh-desktop-stream] layout.selectPanel 不可用——无法打开主区面板（layout 服务未就绪？）')
          return
        }
        layout.selectPanel(ENTRY_ID)
      },
      children: '远程桌面',
    }, '远程桌面'),
  )), 'dsh-desktop-stream: sidebar more-menu entry')

  client.effect?.(() => slots.inject('shell.overlay', () => slots.register(
    { name: 'shell.overlay', id: 'desktop-stream-control-bar', order: 5 },
    ControlBanner,
  )), 'dsh-desktop-stream: control banner')

  const configForms = client.configForms
  if (configForms === undefined) {
    console.warn('[dsh-desktop-stream] configForms 不可用——设置卡未注册（不影响串流主路径）')
  } else {
    const form = configForms.get(ENTRY_ID)
    client.effect?.(() => configForms.whileServed([ENTRY_ID], () => slots.inject('plugins.bundle.config', () => slots.register(
      { name: 'plugins.bundle.config', key: PLUGIN_ID, inject: () => ({ form }) },
      SettingsCard,
    ))), 'dsh-desktop-stream: settings card')
  }

  console.log(`[${PLUGIN_ID}] client apply（主区面板 + 「更多」菜单入口 + 控制红条 + 设置卡已接线）`)
}
