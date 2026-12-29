import type {
  ClientContextLike, Disposer, SidebarRightLike, SidebarRightTabsLike, SlotsLike,
} from './contract.ts'
import type { AgentStatusSnapshot } from '../shared/contracts.ts'
import { AgentStatusPanel } from './panel.tsx'
import { AgentOverviewActions, AgentOverviewSection } from './section.tsx'
import { registerRunningAgents } from './activity.ts'
import { installStyles } from './styles.ts'
import { setNavigate } from './actions.ts'
import { lastSnapshot, subscribe } from './poll.ts'
import {
  IDLE_POLL_MS, OVERVIEW_SECTION_ID, OVERVIEW_SECTION_ORDER, PLUGIN_ID, SUBAGENT_CHAT_ADDRESS,
  TAB_ID, TAB_KIND, TAB_TITLE, VERSION,
} from '../shared/constants.ts'

export const name = PLUGIN_ID

export const inject = ['slots', 'sessionPanelActivities', 'sessions', 'uiSession', 'uiSession:sessionStatus']

export interface TabHealth {
  version: string
  registered: boolean

  lastOpenedAt: number

  lastError: string

  open(): boolean
}

declare global {
  interface Window {
    __dshAgentStatusTab?: TabHealth
  }
}

const OPEN_RETRY_MAX = 6

const OPEN_RETRY_MS = 500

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

  const health: TabHealth = {
    version: VERSION,
    registered: false,
    lastOpenedAt: 0,
    lastError: '',
    open: () => openPanel(),
  }
  window.__dshAgentStatusTab = health

  let retryBudget = OPEN_RETRY_MAX
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let wantOpen = false

  const findTab = (right: SidebarRightLike): string | undefined => {
    const mounted = right.mounted?.getSnapshot?.()
    const tabs = right.openTabs?.getSnapshot?.() ?? []
    return tabs.find(item => item.kind === TAB_KIND
      && (mounted === undefined || item.sessionId === mounted))?.tabId
  }

  const attemptOpen = (): void => {
    const right = service()
    if (right?.openTab === undefined || right.focus === undefined) {
      health.lastError = '宿主未提供 sidebarRight.openTab（右栏服务还没就绪）'
      scheduleRetry()
      return
    }
    try {
      const existing = findTab(right)
      if (existing !== undefined) {
        right.focus(existing)
      } else {
        const mounted = right.mounted?.getSnapshot?.()

        if (typeof mounted !== 'string' || mounted === '') {
          scheduleRetry()
          return
        }
        right.openTab(TAB_KIND)
      }
      wantOpen = false
      retryBudget = OPEN_RETRY_MAX
      health.lastOpenedAt = Date.now()
      health.lastError = ''
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('no session surface is mounted')) {
        scheduleRetry()
        return
      }
      health.lastError = message
      wantOpen = false
    }
  }

  function scheduleRetry(): void {
    if (!wantOpen || retryBudget <= 0 || retryTimer !== undefined) {
      if (retryBudget <= 0) {
        health.lastError = health.lastError === ''
          ? '右栏始终没有挂载会话面，无法打开 Agent 动态页签'
          : health.lastError
        wantOpen = false
      }
      return
    }
    retryBudget -= 1
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      if (wantOpen) attemptOpen()
    }, OPEN_RETRY_MS)
  }

  function openPanel(): boolean {
    wantOpen = true
    attemptOpen()
    if (wantOpen) scheduleRetry()
    return health.lastOpenedAt > 0 && health.lastError === ''
  }

  const registerTabType = (): boolean => {
    if (health.registered) return true
    const tabs = registry()
    if (tabs?.register === undefined) return false
    tabs.register({
      id: TAB_ID,
      kind: TAB_KIND,

      priority: 'extension',
      title: () => TAB_TITLE,
      guide: [{
        id: TAB_KIND,
        order: 1,
        title: () => TAB_TITLE,
        description: () => '本进程存活的 agent：状态、耗时、轮次/步骤、token 与排队消息；点行打开子会话',
      }],
    })
    health.registered = true
    return true
  }

  let setupBudget = 10
  let setupTimer: ReturnType<typeof setTimeout> | undefined
  const settle = (): void => {
    const ready = registerTabType()
    if (ready || setupBudget <= 0) {
      if (!ready) {
        console.warn(`[${PLUGIN_ID}] 宿主未提供 sidebarRightTabs：Agent 动态页签未注册（其余功能不受影响）`)
      }
      return
    }
    setupBudget -= 1
    if (setupTimer === undefined) {
      setupTimer = setTimeout(() => {
        setupTimer = undefined
        settle()
      }, 400)
    }
  }
  settle()

  const slots = ctx.slots as SlotsLike | undefined
  if (slots === undefined) {
    console.warn(`[${PLUGIN_ID}] 宿主未提供 slots：Agent 动态面板 body 未挂载`)
  } else {
    const registerBody = (): Disposer => slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID }, AgentStatusPanel)
    if (typeof ctx.effect === 'function') ctx.effect(() => slots.inject('sidebar.right.pane.tab', registerBody), `${PLUGIN_ID}: panel body`)
    else slots.inject('sidebar.right.pane.tab', registerBody)
  }

  if (slots !== undefined) {
    const each = (name: string, register: () => Disposer): void => {
      if (typeof ctx.effect === 'function') ctx.effect(() => slots.inject(name, register), `${PLUGIN_ID}: ${name}`)
      else slots.inject(name, register)
    }
    each('conversation.session.panel.section', () => slots.register({
      name: 'conversation.session.panel.section',
      id: OVERVIEW_SECTION_ID,
      order: OVERVIEW_SECTION_ORDER,
      label: () => 'Agent 总览',
    }, AgentOverviewSection))
    each('conversation.session.panel.section.actions', () => slots.register({
      name: 'conversation.session.panel.section.actions',
      key: OVERVIEW_SECTION_ID,
    }, AgentOverviewActions))
  }

  registerRunningAgents(ctx, {
    live: {
      getSnapshot: () => lastSnapshot()?.state,
      subscribe: listener => subscribe(listener, { interval: IDLE_POLL_MS }),
    },
    sessions: ctx.sessions?.list,
    statuses: ctx.uiSession?.sessionStatus,
  })

  const removeNavigate = setNavigate(({ sessionId, parentSessionId }) => {
    const right = service()
    if (right?.openResource === undefined) {
      health.lastError = '宿主未提供 sidebarRight.openResource：无法打开子会话'
      return
    }
    let address = `${SUBAGENT_CHAT_ADDRESS}${encodeURIComponent(sessionId)}`
    if (parentSessionId !== undefined && parentSessionId !== '') {
      address += `?parent=${encodeURIComponent(parentSessionId)}&mode=continuable`
    }
    right.openResource(address)
  })

  let seenRequest = 0
  const unsubscribe = subscribe((snapshot) => {
    const state: AgentStatusSnapshot | undefined = snapshot.state
    if (state === undefined) return

    if (state.openRequestedAt > seenRequest && state.openRequestedAt > 0) {
      seenRequest = state.openRequestedAt
      openPanel()
    }
  }, { interval: IDLE_POLL_MS })

  const dispose = (): void => {
    unsubscribe()
    removeNavigate()
    removeStyles()
    if (retryTimer !== undefined) clearTimeout(retryTimer)
    if (setupTimer !== undefined) clearTimeout(setupTimer)
    if (window.__dshAgentStatusTab === health) delete window.__dshAgentStatusTab
  }
  if (typeof ctx.effect === 'function') ctx.effect(() => dispose)
}
