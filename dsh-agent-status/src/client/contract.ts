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
  openResource?(address: string, options?: Record<string, unknown>): void
  focus?(tabId: string): void
}

export interface SidebarRightTabsLike {
  register?(definition: Record<string, unknown>): Disposer
  get?(kind: string): unknown
}

export interface SlotsLike {
  inject(name: string, register: () => Disposer): Disposer
  register(spec: Record<string, unknown>, component: unknown): Disposer
}

export interface ObservableLike<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

export interface SessionSummaryLike {
  readonly running: boolean
  readonly origin?: string
  readonly parentId?: string
}

export interface SessionListStateLike {
  readonly byId: Readonly<Record<string, SessionSummaryLike | undefined>>
}

export interface SessionStatusLike {
  readonly running: boolean | undefined
  readonly pendingInteraction?: unknown
}

export interface ActivityItemLike {
  readonly id: string
  readonly status: 'running' | 'attention' | 'waiting' | 'done' | 'failed' | 'canceled' | 'inactive'
  readonly text: string
  readonly time?: number | undefined
  readonly action?: { readonly kind: 'goto'; readonly onClick: () => void } | undefined
  readonly details?: { readonly title?: string | null | undefined; readonly description?: readonly string[] | undefined } | undefined
}

export interface SessionPanelActivityLike {
  readonly id: string
  readonly title: () => string
  readonly order?: number | undefined
  readonly observe: (sessionId: string) => ObservableLike<readonly ActivityItemLike[]>
}

export interface SessionPanelActivitiesLike {
  register(activity: SessionPanelActivityLike): Disposer
}

export interface ClientContextLike {
  slots?: SlotsLike

  sessions?: { readonly list?: ObservableLike<SessionListStateLike> }

  uiSession?: { readonly sessionStatus?: ObservableLike<ReadonlyMap<string, SessionStatusLike>> }
  effect?(setup: () => void | Disposer, label?: string): unknown
  get?(name: string): unknown

  inject?<T>(names: readonly string[], setup: (scope: ClientContextLike & {
    readonly sessionPanelActivities: SessionPanelActivitiesLike
  }) => T): unknown
}
