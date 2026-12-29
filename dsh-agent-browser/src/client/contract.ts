
export type Disposer = () => void

export interface OpenTabLike {
  readonly sessionId: string
  readonly tabId: string
  readonly kind: string
  readonly contentId: string
}

export interface SidebarRightLike {
  readonly mounted?: { getSnapshot(): string | undefined; subscribe(listener: () => void): () => void }
  readonly openTabs?: { getSnapshot(): readonly OpenTabLike[] }
  openTab?(kind: string, options?: Record<string, unknown>): void
  focus?(tabId: string): void
  active?(): { tabId?: string; kind?: string } | undefined
  isExpanded?(): boolean
  toggleExpanded?(): void
}

export interface SidebarRightTabsLike {
  register?(definition: Record<string, unknown>): Disposer
  get?(kind: string): unknown
}

export interface TabInfoLike {
  readonly sidebar?: { readonly expanded?: boolean; readonly fullscreen?: boolean }
  readonly panel?: { readonly id?: string; readonly isFloating?: boolean }
  readonly tab?: {
    readonly tabId?: string
    readonly kind?: string
    readonly visible?: boolean
    readonly actions?: {
      openTab?(kind: string, options?: Record<string, unknown>): void
      close?(): void
    }
  }
}

export interface SlotsLike {
  inject(name: string, register: () => Disposer): Disposer
  register(spec: Record<string, unknown>, component: unknown): Disposer
}

export interface ClientContextLike {
  slots?: SlotsLike
  effect?(setup: () => void | Disposer, label?: string): unknown
  get?(name: string): unknown
  on?(event: string, listener: () => void): Disposer | void
}

export interface PanelCapability {
  readonly canOpen: boolean
  readonly reason: string
}
