
export interface SnapshotElement {
  selector: string
  tag: string
  role: string
  type?: string
  name: string
  text?: string
  placeholder?: string
  disabled?: boolean
  required?: boolean
  checked?: boolean
  value?: string
  inViewport?: boolean
}

export interface SnapshotResult {
  url: string
  title: string
  text: string
  textTruncated: boolean
  elements: SnapshotElement[]
  elementsTruncated: boolean
  elementCount: number
  viewport: { width: number; height: number }
  readyState: string
  forms: number
  passwordFields: number
}

export interface SnapshotIdentity {
  tabKey: string
  docEpoch: number
  snapshotId: string
}

export type SnapshotOutcome = SnapshotResult & SnapshotIdentity

export interface ConsoleEntry {
  seq: number
  at: number
  tabKey: string
  kind: 'console' | 'exception' | 'dialog'
  level: string
  text: string
  url?: string
  line?: number
  column?: number
}

export interface DialogState {
  pending: boolean
  type: string
  message: string
  defaultPromptText?: string
  openedAt: number
  autoDismissCount: number
}

export interface PageResult<T> {
  total: number
  pageIdx: number
  pageSize: number
  hasMore: boolean
  items: T[]
}

export interface ScreenshotOptions {
  fullPage?: boolean
  selector?: string
  format?: 'png' | 'jpeg' | 'webp'
  quality?: number
}

export interface NetworkEntry {
  seq: number
  at: number
  tabKey: string
  requestId: string
  method: string
  url: string
  resourceType: string
  status?: number
  mimeType?: string
  state: 'pending' | 'done' | 'failed'
  errorText?: string
}

export interface TabSummary {
  tabKey: string
  targetId: string
  url: string
  title: string
  active: boolean
  owned: boolean
  rev: number
  shotAt: number
}

export interface PanelState {
  ok: true
  version: string
  running: boolean
  url: string
  title: string
  activeAt: number
  busy: number
  sessionId: string
  rev: number
  shotAt: number
  lastAction: string
  lastError: string
  profileDir: string
  shareCredentials: boolean
}

export interface PanelStateV2 extends PanelState {
  activeTab: string
  tabs: TabSummary[]
}

export interface PanelFailure {
  ok: false
  error: string
}
