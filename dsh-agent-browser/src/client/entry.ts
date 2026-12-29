import type { ClientContextLike, Disposer, PanelCapability, SidebarRightLike, SidebarRightTabsLike } from './contract.ts'
import { AgentBrowserPanel, type PanelHealth } from './panel.tsx'
import { subscribeState } from './poll.ts'
import { installStyles } from './styles.ts'
import { ACTIVITY_GRACE_MS, IDLE_POLL_MS, PLUGIN_ID, TAB_ID, TAB_KIND, TAB_TITLE, VERSION } from '../shared/constants.ts'

export const name = PLUGIN_ID

export const inject = ['slots']

export interface TabHealth {
  version: string
  capability: PanelCapability
  registered: boolean
  lastAutoOpenAt: number
  lastError: string
  degraded: string
  tabsUnsupported: boolean
  open(): boolean
}

declare global {
  interface Window {
    __dshAgentBrowserTab?: TabHealth
    __dshAgentBrowserPanel?: PanelHealth
  }
}

let bannerShownFor = ''

export function apply(ctx: ClientContextLike): void {
  const removeStyles = installStyles()

  const service = (): SidebarRightLike | undefined => {
    const raw = typeof ctx.get === 'function' ? ctx.get('sidebarRight') : undefined
    return raw === undefined || raw === null ? undefined : raw as SidebarRightLike
  }
  const registry = (): SidebarRightTabsLike | undefined => {
    const raw = typeof ctx.get === 'function' ? ctx.get('sidebarRightTabs') : undefined
    return raw === undefined || raw === null ? undefined : raw as SidebarRightTabsLike
  }

  const capability = (): PanelCapability => {
    const right = service()
    if (right === undefined) return { canOpen: false, reason: '宿主未提供 sidebarRight 服务' }
    if (typeof right.openTab !== 'function') return { canOpen: false, reason: 'sidebarRight 上没有 openTab 方法' }
    const tabs = registry()
    if (tabs === undefined) return { canOpen: false, reason: '宿主未提供 sidebarRightTabs 服务' }
    if (typeof tabs.register !== 'function') return { canOpen: false, reason: 'sidebarRightTabs 上没有 register 方法' }
    return { canOpen: true, reason: '' }
  }

  const rightSessionId = (): string | undefined => {
    const id = service()?.mounted?.getSnapshot?.()
    return typeof id === 'string' ? id : undefined
  }

  const health: TabHealth = {
    version: VERSION,
    capability: capability(),
    registered: false,
    lastAutoOpenAt: 0,
    lastError: '',
    degraded: '',
    tabsUnsupported: false,
    open: () => openPanel('manual'),
  }
  window.__dshAgentBrowserTab = health

  const showBanner = (reason: string): void => {
    if (typeof document === 'undefined') return
    if (bannerShownFor === reason) return
    bannerShownFor = reason
    const banner = document.createElement('div')
    banner.setAttribute('data-dsh-agent-browser', 'banner')
    banner.className = 'ab-banner'
    const head = document.createElement('div')
    head.className = 'ab-banner-head'
    head.textContent = 'Agent 浏览器侧栏不可用'
    const body = document.createElement('div')
    body.textContent = `${reason}。降级：浏览器与 browser_* 工具照常可用，画面仍可从 /api/agent-browser.screenshot 取；`
      + '需要侧栏请升级宿主或确认 sidebarRight 服务已注册。'
    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'ab-banner-close'
    close.textContent = '知道了'
    close.addEventListener('click', () => banner.remove())
    banner.append(head, body, close)
    document.body.appendChild(banner)
    window.setTimeout(() => banner.remove(), 12_000)
  }

  const degrade = (reason: string): void => {
    health.degraded = reason
    health.lastError = reason
    console.warn(`[${PLUGIN_ID}] 右侧栏不可用：${reason}（已降级，不静默）`)
    showBanner(reason)
  }

  const clearDegraded = (): void => {
    if (health.degraded === '') return
    health.degraded = ''
    health.lastError = ''
  }

  const openPanelTry = (trigger: 'auto' | 'manual'): 'ok' | 'not-ready' | 'failed' => {
    const cap = capability()
    health.capability = cap
    if (!cap.canOpen) {
      if (service() === undefined || registry() === undefined) return 'not-ready'
      degrade(cap.reason)
      return 'failed'
    }
    const right = service()
    if (right === undefined) return 'not-ready'
    const mounted = right.mounted?.getSnapshot?.()
    const findTab = (): string | undefined => {
      const open = right.openTabs?.getSnapshot?.() ?? []
      const match = open.find(item => item.kind === TAB_KIND && (mounted === undefined || item.sessionId === mounted))
      return match?.tabId
    }
    try {
      const existing = findTab()
      if (existing !== undefined) {
        right.focus?.(existing)
        if (trigger === 'auto') health.lastAutoOpenAt = Date.now()
        health.lastError = ''
        clearDegraded()
        return 'ok'
      }
      if (typeof mounted !== 'string' || mounted === '') return 'not-ready'
      right.openTab?.(TAB_KIND)
      const opened = findTab()
      if (opened !== undefined) right.focus?.(opened)
      else window.setTimeout(() => {
        const late = findTab()
        if (late !== undefined) {
          try { right.focus?.(late) } catch (error) { health.lastError = `聚焦页签失败：${messageOf(error)}` }
        }
      }, 0)
      if (trigger === 'auto') health.lastAutoOpenAt = Date.now()
      health.lastError = ''
      clearDegraded()
      return 'ok'
    } catch (error) {
      const message = messageOf(error)
      if (message.includes('no session surface is mounted')) return 'not-ready'
      const reason = `打开页签失败：${message}`
      health.lastError = reason
      degrade(reason)
      return 'failed'
    }
  }

  const TAB_RETRY_MAX = 20
  const RETRY_EXHAUSTED = '退避重试预算已耗尽'
  let retryTimer: number | undefined
  let retryAttempt = 0
  let retryGaveUp = false
  let pendingOpen = false
  let pendingTrigger: 'auto' | 'manual' = 'auto'
  let autoCooldownUntil = 0

  const clearRetry = (): void => {
    if (retryTimer !== undefined) {
      window.clearTimeout(retryTimer)
      retryTimer = undefined
    }
  }

  const registerTabType = (): boolean => {
    if (health.registered) return true
    const tabs = registry()
    if (tabs === undefined || typeof tabs.register !== 'function') return false
    tabs.register({
      id: TAB_ID,
      kind: TAB_KIND,
      priority: 'extension',
      title: () => TAB_TITLE,
      guide: [{
        id: TAB_KIND,
        order: 1,
        title: () => TAB_TITLE,
        description: () => 'Agent 正在操作的本机浏览器画面（CDP 直控，持久 profile 复用登录态）',
      }],
    })
    health.registered = true
    clearDegraded()
    return true
  }

  const missingReason = (): string => {
    if (service() === undefined) return '宿主未提供 sidebarRight 服务，无法注册 agent-browser 页签'
    if (registry() === undefined) return '宿主未提供 sidebarRightTabs 服务，无法注册 agent-browser 页签'
    return '宿主的 sidebarRightTabs 上没有 register 方法，无法注册 agent-browser 页签'
  }

  const retryExhausted = (): void => {
    retryGaveUp = true
    pendingOpen = false
    clearRetry()
    const reason = health.registered
      ? '宿主 sidebarRight 始终没有挂载当前会话的面板，无法打开 agent-browser 页签'
      : missingReason()
    degrade(`${reason}（${RETRY_EXHAUSTED}：${TAB_RETRY_MAX} 次退避仍不可用）`)
  }

  const scheduleRetry = (): void => {
    if (retryGaveUp || retryTimer !== undefined) return
    if (retryAttempt >= TAB_RETRY_MAX) {
      retryExhausted()
      return
    }
    retryAttempt += 1
    retryTimer = window.setTimeout(() => {
      retryTimer = undefined
      settle()
    }, Math.min(400 + retryAttempt * 100, 2000))
  }

  const settle = (): boolean => {
    const registered = registerTabType()
    let opened = true
    if (registered && pendingOpen) {
      const result = openPanelTry(pendingTrigger)
      if (result === 'ok') {
        pendingOpen = false
      } else if (result === 'not-ready') {
        opened = false
      } else {
        pendingOpen = false
        opened = false
        if (pendingTrigger === 'auto') autoCooldownUntil = Date.now() + 10_000
      }
    }
    const ready = registered && !pendingOpen
    if (ready) {
      retryGaveUp = false
      retryAttempt = 0
      clearRetry()
    } else {
      scheduleRetry()
    }
    return ready && opened
  }

  const openPanel = (trigger: 'auto' | 'manual'): boolean => {
    pendingOpen = true
    pendingTrigger = trigger
    return settle()
  }

  if (ctx.effect !== undefined) {
    ctx.effect(() => {
      settle()
      return () => { clearRetry(); pendingOpen = false; health.registered = false }
    }, `${PLUGIN_ID}: tab type`)
  } else {
    settle()
  }

  const slots = ctx.slots
  if (slots === undefined) {
    degrade('宿主未提供 slots 服务，无法挂载面板 body')
  } else {
    const registerBody = (): Disposer => slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID }, AgentBrowserPanel)
    if (ctx.effect !== undefined) ctx.effect(() => slots.inject('sidebar.right.pane.tab', registerBody), `${PLUGIN_ID}: panel body`)
    else slots.inject('sidebar.right.pane.tab', registerBody)
  }

  let operating = false
  let autoTried = false
  const unsubscribe = subscribeState(snapshot => {
    const state = snapshot.state
    health.capability = capability()
    health.tabsUnsupported = !Array.isArray((state as { tabs?: unknown } | undefined)?.tabs)
    if (state === undefined) return
    const age = Date.now() - state.activeAt
    const active = state.running && (state.busy > 0 || (state.activeAt > 0 && age < ACTIVITY_GRACE_MS))
    if (!active) {
      if (!operating) return
      operating = false
      autoTried = false
      return
    }
    const mounted = rightSessionId()
    const owner = state.sessionId
    if (mounted !== undefined && mounted !== '' && owner !== '' && mounted !== owner) {
      if (!operating) operating = true
      autoTried = true
      return
    }
    if (!operating) {
      operating = true
      autoTried = false
    }
    if (autoTried) return
    if (Date.now() < autoCooldownUntil) return
    autoTried = true
    openPanel('auto')
  }, { interval: IDLE_POLL_MS })

  const dispose = (): void => {
    unsubscribe()
    removeStyles()
    for (const node of Array.from(document.querySelectorAll('[data-dsh-agent-browser="banner"]'))) node.remove()
    if (window.__dshAgentBrowserTab === health) delete window.__dshAgentBrowserTab
  }
  if (typeof ctx.effect === 'function') ctx.effect(() => dispose)
}

function messageOf(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.split('\n').slice(0, 3).join(' ').trim()
}
