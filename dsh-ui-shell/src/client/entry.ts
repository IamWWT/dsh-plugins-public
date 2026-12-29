import * as React from 'react'
import { createPortal } from 'react-dom'
import { MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives'
import { makeShell } from './shell.ts'
import { makeSkinSettings } from './skin-settings.ts'
import { createSkinController, readSkin, type ThemeFace } from './skin.ts'
import { mountResponsive } from './responsive.ts'
import { makeFullscreenControl } from './fullscreen.ts'
import { PLUGIN_ID, VERSION } from '../shared/constants.ts'
import { resolveRolePreset } from './resolve-role-preset.ts'
interface SlotsLike {
  inject(name: string, register: () => unknown): unknown
  register(def: { name: string; id?: string; key?: string; order?: number; priority?: number; label?: () => string }, component: (props?: any) => any): unknown
}
interface ClientContextLike {
  slots: SlotsLike
  get?(name: string): unknown
  on(name: 'theme/change', listener: () => void): () => void
  theme: ThemeFace
  layout: {
    toggleSidebar(): void
    selectPanel?(id: string | null): void
    panelInfo: { getSnapshot():{activePanelId:string|null}; subscribe(listener:()=>void):()=>void }
  }
  effect(fn: () => (() => void) | void): unknown
}
export const name = PLUGIN_ID
export const inject = ['slots', 'theme', 'layout']
export { VERSION }

const CREATE_PLUGIN_ROLE = '创建插件会话'
const CREATE_PLUGIN_PRESETS = ['cordis'] as const

function showError(message: string): void {
  if (typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(message)
  else console.error(message)
}
function menuIcon(kind: 'skin' | 'tts' | 'stt' | 'review' | 'search' | 'browse' | 'create', color?: string): any {
  const paths: Record<string, string> = {
    skin: 'M12 3a7 7 0 0 0 0 14h2a2 2 0 0 0 0-4h-1a2 2 0 0 1 0-4h2a3 3 0 0 0 3-3 5 5 0 0 0-6-3z',
    tts: 'M4 10v4h3l4 3V7l-4 3H4z M15 9a4 4 0 0 1 0 6 M17.5 6.5a8 8 0 0 1 0 11',
    stt: 'M12 4a2.5 2.5 0 0 1 2.5 2.5v5a2.5 2.5 0 0 1-5 0v-5A2.5 2.5 0 0 1 12 4z M6.5 11.5a5.5 5.5 0 0 0 11 0 M12 17v3',
    review: 'M7 5h10a2 2 0 0 1 2 2v12l-7-4-7 4V7a2 2 0 0 1 2-2z',
    search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-4-4',
    browse: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
    create: 'M12 5v14 M5 12h14',
  }
  return React.createElement('svg', {
    width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
    style: color === undefined ? undefined : { color },
  }, React.createElement('path', { d: paths[kind] ?? '' }))
}

export function apply(ctx: ClientContextLike): void {
  const R = { createElement: React.createElement as never, useRef: React.useRef as never, useState: React.useState as never, useEffect: React.useEffect as never }
  const shell = makeShell(R)
  for (const [slot, component] of [['sidebar.brand.name', shell.ShellBrandShift], ['sidebar.brand.mark', shell.ShellBrandMark]] as const) {
    ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, priority: -10 }, component))
  }
  const controller = createSkinController(ctx.theme, document, listener => ctx.on('theme/change', listener))
  controller.select(readSkin())
  ctx.effect(() => controller.destroy)
  ctx.effect(() => mountResponsive(document))
  const listeners = new Set<() => void>()
  let dialogOpen = false
  const show = (open: boolean): void => { dialogOpen = open; for (const f of listeners) f() }
  const closeMobileSidebar=():void=>{
    const frame=document.querySelector('[class*="_frame"]:has(>[data-shell-overlay])')
    if(window.matchMedia('(max-width:767px)').matches && frame && !frame.hasAttribute('data-sidebar-collapsed'))ctx.layout.toggleSidebar()
  }
  const SkinSettings = makeSkinSettings(R, controller)
  const register = (slot: string, def: object, component: (props?: any) => any): void => {
    ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, ...def }, component))
  }
  function keepNewSessionClear(
    toggle: HTMLButtonElement | null | undefined, next: Element | null | undefined,
    rect: DOMRect | undefined, seatSize: number,
  ): void {
    if (toggle === null || toggle === undefined || rect === undefined || rect.width === 0 || !(next instanceof HTMLElement)) return
    const ownsSlot = next.matches('[data-slot="sidebar.session.action"]')
      || next.querySelector('[data-slot="sidebar.session.action"]') !== null
    if (!ownsSlot) return
    const inner = (next.matches('button') ? next : next.querySelector('button')) as HTMLElement | null
    if (inner === null) return
    const limit = rect.left - seatSize - 8
    const overflow = Math.round(inner.getBoundingClientRect().right + 6 - limit)
    if (overflow <= 0) {
      if (next.style.getPropertyValue('margin-right') !== '') next.style.removeProperty('margin-right')
      return
    }
    const base = Number.parseFloat(getComputedStyle(next).marginRight) || 0
    const target = `${Math.round(base + overflow)}px`
    if (next.style.getPropertyValue('margin-right') !== target) next.style.setProperty('margin-right', target, 'important')
  }
  const FullscreenControl = makeFullscreenControl(R)
  function SidebarFullscreen(): React.ReactPortal {
    const ref = React.useRef<HTMLDivElement>(null)
    React.useEffect(() => {
      let frame = 0
      let observed: Element | null = null
      const resize = new ResizeObserver(() => schedule())
      const update = (): void => {
        frame = 0
        const seat = ref.current
        if (!seat) return
        if (document.fullscreenElement) {
          seat.style.display = 'none'
          return
        }
        const row = document.querySelector('.dsu-logo-shift')
        const toggle = row?.querySelector<HTMLButtonElement>(':scope > button:last-of-type:not(:has([data-dsh-ui-shell]))')
        const next = row?.nextElementSibling
        if (row !== observed) { resize.disconnect(); if (row) resize.observe(row); observed = row }
        const rect = toggle?.getBoundingClientRect()
        const newRect = next?.getBoundingClientRect()
        const size = window.matchMedia('(max-width:767px)').matches ? 44 : 34
        keepNewSessionClear(toggle, next, rect, size)
        if (!rect || !newRect || rect.width === 0 || !toggle?.checkVisibility() || newRect.width === 0) {
          seat.style.display = 'none'
          return
        }
        const height = size === 44 ? 44 : 32
        seat.style.left = `${rect.left - size - 8}px`
        seat.style.top = `${newRect.top + (newRect.height - height) / 2}px`
        seat.style.display = 'block'
      }
      const schedule = (): void => { if (!frame) frame = requestAnimationFrame(update) }
      const observer = new MutationObserver(schedule)
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-sidebar-collapsed'] })
      document.addEventListener('fullscreenchange', schedule)
      window.addEventListener('resize', schedule)
      window.addEventListener('scroll', schedule, true)
      update()
      return () => { cancelAnimationFrame(frame); observer.disconnect(); resize.disconnect(); document.removeEventListener('fullscreenchange', schedule); window.removeEventListener('resize', schedule); window.removeEventListener('scroll', schedule, true) }
    }, [])
    return createPortal(React.createElement('div', { ref, className: 'dsu-sidebar-fullscreen', style: { display: 'none' } },
      React.createElement(FullscreenControl as React.FunctionComponent<{compact?:boolean}>, { compact: true })), document.body)
  }
  register('shell.overlay', { id: 'ui-immersive-fullscreen' }, SidebarFullscreen)
  register('sidebar.panellist.actions', { id: 'entry-customization', priority: -10 }, () => null)
  const optional = (name: string): Record<string, any> | undefined => {
    const raw = (ctx as unknown as { get?: (n: string) => unknown }).get?.(name)
    return raw && typeof raw === 'object' ? (raw as Record<string, any>) : undefined
  }
  register('sidebar.panellist', { id: 'plugins', priority: -10, label: () => '插件' }, () => React.createElement('span', { 'data-dsh-hidden-plugin-entry': '' }))
  const moreRow = (child: React.ReactNode): React.ReactElement => React.createElement('span', { 'data-dsh-more-row': '' }, child)
  register('sidebar.panellist.actions', { id: 'ui-browse-plugins', order: 100 }, () => {
    const nav = optional('pluginNavigation')
    if (typeof nav?.openList !== 'function') return null
    return moreRow(React.createElement(MenuItemButton, { icon: menuIcon('browse', '#f472b6'), onSelect: () => { nav.openList?.() }, children: '浏览更多插件' }, '浏览更多插件'))
  })
  register('sidebar.panellist.actions', { id: 'ui-create-plugin', order: 101 }, () => moreRow(React.createElement(MenuItemButton, {
    icon: menuIcon('create', '#2dd4bf'),
    onSelect: () => {
      const workspace = optional('uiWorkspace')
      void (async () => {
        try {
          const agentPreset = await resolveRolePreset(ctx, CREATE_PLUGIN_ROLE, CREATE_PLUGIN_PRESETS)
          workspace?.startSession?.(undefined, { agentPreset, prompt: '创建一个带左侧栏入口的 DSH 插件。', whenDraftExists: 'append' })
        } catch (error) {
          showError(`创建插件会话失败：${error instanceof Error ? error.message : String(error)}`)
        }
      })()
    },
    children: '创建你的插件',
  }, '创建你的插件')))
  register('sidebar.panellist.actions', { id: 'ui-skins', order: 10 }, (p) => moreRow(React.createElement(MenuItemButton, {
    icon: menuIcon('skin', '#a78bfa'),
    onSelect: () => { p.onDismiss();closeMobileSidebar(); show(true) }, children: '皮肤',
  }, '皮肤')))
  register('sidebar.panellist', { id: 'forge-review', priority: -10, label: () => '代码评审' }, () => React.createElement('span', { 'data-dsh-hidden-panel-entry': '' }))
  register('sidebar.panellist', { id: 'dsh-free-search', priority: -10, label: () => '免费搜索' }, () => React.createElement('span', { 'data-dsh-hidden-panel-entry': '' }))
  register('sidebar.panellist.actions', { id: 'ui-forge-review', order: 20 }, (p) => moreRow(React.createElement(MenuItemButton, {
    icon: menuIcon('review', '#fb923c'),
    onSelect: () => { p.onDismiss(); openMainPanel('forge-review') }, children: '代码评审',
  }, '代码评审')))
  register('sidebar.panellist.actions', { id: 'ui-free-search', order: 21 }, (p) => moreRow(React.createElement(MenuItemButton, {
    icon: menuIcon('search', '#34d399'),
    onSelect: () => { p.onDismiss(); openMainPanel('dsh-free-search') }, children: '免费搜索',
  }, '免费搜索')))
  function openMainPanel(id: string): void {
    ctx.layout.selectPanel?.(id)
  }
  register('settings.section', { id: 'ui-shell', order: 20, label: () => '界面皮肤' }, SkinSettings)
  function MobileNavigation(): React.ReactElement {
    const menu = React.useRef<HTMLButtonElement>(null)
    const close = (): void => {
      const frame = document.querySelector('[class*="_frame"]:has(>[data-shell-overlay])')
      if (window.matchMedia('(max-width:767px)').matches && frame && !frame.hasAttribute('data-sidebar-collapsed')) {
        ctx.layout.toggleSidebar()
        menu.current?.focus()
      }
    }
    React.useEffect(() => {
      const click = (event: MouseEvent): void => {
        const target = event.target as Element | null
        if (target?.closest('[data-row-key^="session:"]:not([aria-description])') && !target.closest('button')) close()
      }
      const escape = (event: KeyboardEvent): void => {
        if (event.key === 'Escape' && !document.querySelector('[role="dialog"],[role="menu"]')) close()
      }
      document.addEventListener('click', click)
      document.addEventListener('keydown', escape)
      let panel=ctx.layout.panelInfo.getSnapshot().activePanelId
      const unsubscribe=ctx.layout.panelInfo.subscribe(()=>{
        const next=ctx.layout.panelInfo.getSnapshot().activePanelId
        if(next!==panel){panel=next;close()}
      })
      return () => { unsubscribe();document.removeEventListener('click', click); document.removeEventListener('keydown', escape) }
    }, [])
    return React.createElement(React.Fragment, null,
      React.createElement('button', { className: 'dsu-drawer-scrim', type: 'button', 'aria-label': '关闭导航菜单', onClick: close, tabIndex: -1 }),
      React.createElement('button', { ref: menu, className: 'dsu-mobile-menu', type: 'button', 'aria-label': '打开导航菜单', onClick: () => ctx.layout.toggleSidebar() },
        React.createElement('svg', { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, 'aria-hidden': true },
          React.createElement('path', { d: 'M4 6h16M4 12h16M4 18h16', strokeLinecap: 'round' }))))
  }
  register('shell.overlay', { id: 'ui-mobile-navigation' }, MobileNavigation)
  function SkinDialog(): React.ReactElement | null {
    const [open, setOpen] = React.useState(dialogOpen)
    const ref = React.useRef<HTMLDivElement>(null)
    React.useEffect(() => { const update=():void=>setOpen(dialogOpen);listeners.add(update);return()=>{listeners.delete(update)} }, [])
    React.useEffect(() => {
      if (!open) return
      const previous = document.activeElement as HTMLElement | null
      ref.current?.querySelector<HTMLButtonElement>('button')?.focus()
      return () => previous?.focus()
    }, [open])
    if (!open) return null
    return React.createElement('div', { className: 'dsu-skin-mask', onClick: (e: React.MouseEvent) => { if(e.target===e.currentTarget)show(false) } },
      React.createElement('div', { ref, role: 'dialog', 'aria-modal': true, 'aria-label': '选择皮肤', className: 'dsu-skin-dialog', onKeyDown: (e: React.KeyboardEvent) => {
        if(e.key==='Escape')show(false)
        if(e.key==='Tab') { const els=Array.from(ref.current!.querySelectorAll<HTMLElement>('button,input'));const first=els[0],last=els[els.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus()} }
      } }, React.createElement('div', { className: 'dsu-dialog-heading' }, React.createElement('h2', null, '选择皮肤'), React.createElement('button', { type: 'button', onClick: ()=>show(false), 'aria-label': '关闭皮肤选择' }, '关闭')), React.createElement(SkinSettings as React.FunctionComponent)))
  }
  register('shell.overlay', { id: 'ui-skins-dialog' }, SkinDialog)
}
