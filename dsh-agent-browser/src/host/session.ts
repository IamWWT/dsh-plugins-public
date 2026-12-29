import type { ChildProcess } from 'node:child_process'
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { ResolvedConfig } from './config.ts'
import { launchChrome, locateChrome, stopChrome, type ChromeProcess } from './chrome.ts'
import { CdpConnection } from './cdp.ts'
import {
  PageTarget,
  type HitTestResult,
  type PageConsoleRecord,
  type PageDialogRecord,
  type PageEventSink,
  type PageNetworkFailureRecord,
  type PageNetworkRequestRecord,
  type PageNetworkResponseRecord,
  type ScreenshotOutcome,
} from './page.ts'
import { RingBuffer } from './buffer.ts'
import type {
  ConsoleEntry,
  DialogState,
  NetworkEntry,
  PageResult,
  PanelStateV2,
  SnapshotElement,
  SnapshotOutcome,
  SnapshotResult,
  TabSummary,
} from '../shared/contracts.ts'
import {
  CONSOLE_BUFFER_LIMIT,
  EVALUATE_VALUE_LIMIT,
  NETWORK_BUFFER_LIMIT,
  PAGE_SIZE_DEFAULT,
  SHOT_DIR_MAX_AGE_MS,
  UPLOAD_MAX_BYTES,
  VERSION,
  WAIT_TEXT_DEFAULT_TIMEOUT_MS,
} from '../shared/constants.ts'

export interface LoginInput {
  url?: string
  usernameSelector?: string
  passwordSelector?: string
  submitSelector?: string
}

export interface LoginResult {
  submitted: boolean
  passwordFieldPresent: boolean
  urlAfter: string
  titleAfter: string
  usernameFilled: boolean
  passwordFilled: boolean
  note: string
}

const MAX_SHOT_FILES = 10

const SHOT_EXT: Readonly<Record<'png' | 'jpeg' | 'webp', string>> = { png: '.png', jpeg: '.jpg', webp: '.webp' }

const SHOT_DIR = 'shots'

export interface SnapshotGuardState {
  docEpoch: number
  lastSnapshot?: { snapshotId: string; docEpoch: number; seq: number }
}

export type SnapshotGuardVerdict =
  | { ok: true }
  | { ok: false; code: 'SNAPSHOT_STALE' | 'NO_SNAPSHOT_YET'; reason: string }

export function buildSnapshotId(tabKey: string, docEpoch: number, seq: number): string {
  return `${tabKey}.${docEpoch}.${seq}`
}

export function parseSnapshotId(snapshotId: string): { tabKey: string; docEpoch: number; seq: number } | undefined {
  const parts = snapshotId.split('.')
  if (parts.length !== 3) return undefined
  const [tabKey, epochText, seqText] = parts
  const docEpoch = Number(epochText)
  const seq = Number(seqText)
  if (!Number.isInteger(docEpoch) || !Number.isInteger(seq)) return undefined
  return { tabKey: tabKey ?? '', docEpoch, seq }
}

export function validateSnapshotState(state: SnapshotGuardState, snapshotId: string | undefined): SnapshotGuardVerdict {
  if (snapshotId !== undefined) {
    const last = state.lastSnapshot
    if (last === undefined || last.snapshotId !== snapshotId) {
      return { ok: false, code: 'SNAPSHOT_STALE', reason: `传入的 snapshotId（${snapshotId}）不是该页面最近一次快照` }
    }
    const parsed = parseSnapshotId(snapshotId)
    if (parsed === undefined || parsed.docEpoch !== state.docEpoch) {
      return { ok: false, code: 'SNAPSHOT_STALE', reason: `快照所在的文档（docEpoch=${parsed?.docEpoch ?? '未知'}）已经不是当前文档（docEpoch=${state.docEpoch}），页面已导航` }
    }
    return { ok: true }
  }
  const last = state.lastSnapshot
  if (last === undefined) return { ok: false, code: 'NO_SNAPSHOT_YET', reason: '该页面还没有快照' }
  if (last.docEpoch !== state.docEpoch) {
    return { ok: false, code: 'SNAPSHOT_STALE', reason: `上次快照之后页面已导航（快照 docEpoch=${last.docEpoch}，当前 docEpoch=${state.docEpoch}）` }
  }
  return { ok: true }
}

export function shouldAutoDismissDialog(pending: boolean, configuredMs: number, elapsedMs: number): boolean {
  if (!pending) return false
  if (!Number.isFinite(configuredMs) || configuredMs <= 0) return false
  return Number.isFinite(elapsedMs) && elapsedMs >= configuredMs
}

export interface TabActivity {
  tabKey: string
  lastActiveAt: number
}

export function pickActiveFallback(records: Iterable<TabActivity>, closedTabKey: string): string {
  let best: TabActivity | undefined
  for (const record of records) {
    if (record.tabKey === closedTabKey) continue
    if (best === undefined || record.lastActiveAt > best.lastActiveAt) best = record
  }
  return best?.tabKey ?? ''
}

export function pickAutoCloseCandidate(records: Iterable<TabActivity & { owned: boolean }>, activeTabKey: string): string | undefined {
  let best: (TabActivity & { owned: boolean }) | undefined
  for (const record of records) {
    if (!record.owned) continue
    if (record.tabKey === activeTabKey) continue
    if (best === undefined || record.lastActiveAt < best.lastActiveAt) best = record
  }
  return best?.tabKey
}

export interface ActionOutcome<T> {
  value: T
  url: string
  title: string
}

export interface TabRecord {
  tabKey: string
  targetId: string
  page: PageTarget
  owned: boolean
  lastActiveAt: number
  snapshotSeq: number
  docEpoch: number
  lastSnapshot?: { snapshotId: string; docEpoch: number; seq: number }
  rev: number
  shot?: { buffer: Buffer; at: number; rev: number; path: string; format: 'png' | 'jpeg' | 'webp' }
  readonly consoleBuf: RingBuffer<ConsoleEntry>
  consoleSeq: number
  readonly networkBuf: RingBuffer<NetworkEntry>
  networkSeq: number
  readonly netPending: Map<string, NetworkEntry>
  dialogTimer?: NodeJS.Timeout
}

export class BrowserSession {
  private readonly cfg: ResolvedConfig
  private proc: ChromeProcess | undefined
  private connection: CdpConnection | undefined
  private starting: Promise<void> | undefined
  private readonly pages = new Map<string, TabRecord>()
  private activeTabKey = ''
  private tabCounter = 0
  private readonly attaching = new Set<string>()
  private readonly browserUnsubscriptions: Array<() => void> = []
  private activeAt = 0
  private busy = 0
  private lastAction = ''
  private lastError = ''
  private lastSessionId = ''
  private refreshTimer: NodeJS.Timeout | undefined

  constructor(cfg: ResolvedConfig) {
    this.cfg = cfg
  }

  get config(): ResolvedConfig {
    return this.cfg
  }

  get activeSessionId(): string {
    return this.lastSessionId
  }

  state(): PanelStateV2 {
    const active = this.activeRecord()
    const running = this.connection?.alive === true && active !== undefined
    return {
      ok: true,
      version: VERSION,
      running,
      url: active?.page.lastKnownUrl ?? '',
      title: active?.page.lastKnownTitle ?? '',
      activeAt: this.activeAt,
      busy: this.busy,
      sessionId: this.lastSessionId,
      rev: active?.rev ?? 0,
      shotAt: active?.shot?.at ?? 0,
      lastAction: this.lastAction,
      lastError: this.lastError,
      profileDir: this.cfg.profileDir,
      shareCredentials: this.cfg.shareCredentials,
      activeTab: this.activeTabKey,
      tabs: this.tabList(),
    }
  }

  latestScreenshot(tab?: string): { buffer: Buffer; at: number; rev: number; format: 'png' | 'jpeg' | 'webp' } | undefined {
    const shot = this.screenshotRecord(tab)?.shot
    if (shot === undefined) return undefined
    return { buffer: shot.buffer, at: shot.at, rev: shot.rev, format: shot.format }
  }

  get latestScreenshotFormat(): 'png' | 'jpeg' | 'webp' {
    return this.activeRecord()?.shot?.format ?? 'png'
  }

  dialogObservation(tab?: string): DialogState | undefined {
    const page = this.pickRecord(tab)?.page
    if (page === undefined) return undefined
    return { ...page.dialogState }
  }

  snapshotGuardState(tab?: string): SnapshotGuardState {
    const record = this.pickRecord(tab)
    if (record === undefined) return { docEpoch: 0, lastSnapshot: undefined }
    return { docEpoch: record.docEpoch, lastSnapshot: record.lastSnapshot === undefined ? undefined : { ...record.lastSnapshot } }
  }

  private activeRecord(): TabRecord | undefined {
    if (this.activeTabKey === '') return undefined
    return this.pages.get(this.activeTabKey)
  }

  private pickRecord(tab?: string): TabRecord | undefined {
    if (tab === undefined) return this.activeRecord()
    return this.pages.get(tab)
  }

  private validateSnapshot(record: TabRecord, snapshotId: string | undefined): void {
    const verdict = validateSnapshotState({ docEpoch: record.docEpoch, lastSnapshot: record.lastSnapshot }, snapshotId)
    if (verdict.ok) return
    if (verdict.code === 'NO_SNAPSHOT_YET') {
      throw new Error(`页面 ${record.tabKey} 还没有快照：请先 browser_snapshot 拿到选择器再操作。(code=NO_SNAPSHOT_YET)`)
    }
    throw new Error(
      `快照已失效：${verdict.reason}。请重新 browser_snapshot 获取新选择器。此错误不可重试，禁止用原参数重试。(code=SNAPSHOT_STALE)`,
    )
  }

  async ensureStarted(): Promise<void> {
    if (this.connection?.alive === true && this.pages.size > 0) return
    if (this.starting !== undefined) return this.starting
    this.starting = this.start().finally(() => { this.starting = undefined })
    return this.starting
  }

  private async start(): Promise<void> {
    await this.teardown()
    const executable = locateChrome(this.cfg.chromePath)
    this.proc = await launchChrome({
      executable,
      profileDir: this.cfg.profileDir,
      headless: this.cfg.headless,
      windowWidth: this.cfg.windowWidth,
      windowHeight: this.cfg.windowHeight,
      timeoutMs: this.cfg.launchTimeoutMs,
      extraArgs: this.cfg.extraChromeArgs,
    })
    this.connection = await CdpConnection.connect(this.proc.browserWs, this.cfg.launchTimeoutMs)
    await this.adoptTargets()
    this.lastAction = `已启动 Chrome（${this.cfg.headless ? 'headless' : 'headed'}，profile 复用）`
    this.lastError = ''
    void this.cleanStaleShotDirs()
  }

  private async adoptTargets(): Promise<void> {
    const connection = this.connection
    if (connection === undefined) throw new Error('CDP 连接未建立')
    const targets = await connection.send<{ targetInfos?: Array<{ targetId: string; type: string }> }>('Target.getTargets')
    const initial = (targets.targetInfos ?? []).filter(item => item.type === 'page')
    for (const item of initial) {
      await this.attachTab(item.targetId, true).catch(() => undefined)
    }
    if (this.activeTabKey === '' && this.pages.size > 0) {
      this.activeTabKey = [...this.pages.keys()][0] ?? ''
    }
    if (this.pages.size === 0) {
      await this.createOwnedTab()
    }
    try {
      await connection.send('Target.setDiscoverTargets', { discover: true })
      this.subscribeBrowserEvents()
    } catch {
      this.lastError = 'Target.setDiscoverTargets 未生效：页面行为打开的新窗口不会出现在 tabs[] 里'
    }
  }

  private subscribeBrowserEvents(): void {
    const connection = this.connection
    if (connection === undefined) return
    this.browserUnsubscriptions.push(connection.on('Target.targetCreated', params => {
      const info = params.targetInfo as { targetId?: unknown; type?: unknown } | undefined
      if (info?.type !== 'page' || typeof info.targetId !== 'string') return
      const targetId = info.targetId
      if (this.attaching.has(targetId)) return
      for (const existing of this.pages.values()) {
        if (existing.targetId === targetId) return
      }
      void this.attachTab(targetId, false).catch(() => undefined)
    }))
    this.browserUnsubscriptions.push(connection.on('Target.targetClosed', params => {
      const targetId = params.targetId
      if (typeof targetId !== 'string') return
      const record = [...this.pages.values()].find(item => item.targetId === targetId)
      if (record === undefined) return
      void this.removeTab(record).catch(() => undefined)
    }))
  }

  private async attachTab(targetId: string, owned: boolean, tabKey?: string): Promise<TabRecord> {
    const connection = this.connection
    if (connection === undefined) throw new Error('CDP 连接未建立')
    for (const existing of this.pages.values()) {
      if (existing.targetId !== targetId) continue
      if (owned && !existing.owned) {
        existing.owned = true
        this.activeTabKey = existing.tabKey
      }
      return existing
    }
    if (this.attaching.has(targetId)) {
      const deadline = Date.now() + 5_000
      while (Date.now() < deadline) {
        await sleep(50)
        const settled = [...this.pages.values()].find(item => item.targetId === targetId)
        if (settled !== undefined) {
          if (owned && !settled.owned) {
            settled.owned = true
            this.activeTabKey = settled.tabKey
          }
          return settled
        }
      }
      throw new Error(`等待 target ${targetId} 附加超时（5s）。`)
    }
    this.attaching.add(targetId)
    try {
      const key = tabKey ?? this.nextTabKey()
      const record = this.makeRecord(key, targetId, owned)
      const page = await PageTarget.attach(connection, targetId, {
        navigationTimeoutMs: this.cfg.navigationTimeoutMs,
        actionTimeoutMs: this.cfg.actionTimeoutMs,
        maxVisibleTextChars: this.cfg.maxVisibleTextChars,
        maxElements: this.cfg.maxElements,
      }, this.createSink(record))
      record.page = page
      record.lastActiveAt = Date.now()
      this.pages.set(key, record)
      if (owned) this.activeTabKey = key
      return record
    } finally {
      this.attaching.delete(targetId)
    }
  }

  private makeRecord(tabKey: string, targetId: string, owned: boolean): TabRecord & { page: PageTarget | undefined } {
    return {
      tabKey,
      targetId,
      page: undefined as unknown as PageTarget,
      owned,
      lastActiveAt: 0,
      snapshotSeq: 0,
      docEpoch: 0,
      lastSnapshot: undefined,
      rev: 0,
      shot: undefined,
      consoleBuf: new RingBuffer<ConsoleEntry>(CONSOLE_BUFFER_LIMIT),
      consoleSeq: 0,
      networkBuf: new RingBuffer<NetworkEntry>(NETWORK_BUFFER_LIMIT),
      networkSeq: 0,
      netPending: new Map<string, NetworkEntry>(),
    }
  }

  private nextTabKey(): string {
    this.tabCounter += 1
    return `t${String(this.tabCounter)}`
  }

  private createSink(record: TabRecord): PageEventSink {
    return {
      tabKey: record.tabKey,
      onMainFrameNavigation: () => { record.docEpoch += 1 },
      onConsoleRecord: (entry: PageConsoleRecord) => this.pushConsoleRecord(record, entry),
      onDialogOpening: (entry: PageDialogRecord) => this.onDialogOpening(record, entry),
      onNetworkRequest: (entry: PageNetworkRequestRecord) => this.onNetworkRequest(record, entry),
      onNetworkResponse: (entry: PageNetworkResponseRecord) => this.onNetworkResponse(record, entry),
      onNetworkFailure: (entry: PageNetworkFailureRecord) => this.onNetworkFailure(record, entry),
    }
  }

  private pushConsoleRecord(record: TabRecord, entry: PageConsoleRecord): void {
    record.consoleSeq += 1
    record.consoleBuf.push({
      seq: record.consoleSeq,
      at: Date.now(),
      tabKey: record.tabKey,
      kind: entry.kind,
      level: entry.level,
      text: entry.text,
      ...(entry.url === undefined ? {} : { url: entry.url }),
      ...(entry.line === undefined ? {} : { line: entry.line }),
      ...(entry.column === undefined ? {} : { column: entry.column }),
    })
  }

  private onDialogOpening(record: TabRecord, entry: PageDialogRecord): void {
    const suffix = entry.defaultPromptText === '' ? '' : `（默认输入：${entry.defaultPromptText}）`
    this.pushConsoleRecord(record, {
      kind: 'dialog',
      level: 'dialog',
      text: `弹窗到达：${entry.type}「${entry.message}」${suffix}。`,
    })
    this.armDialogAutoDismiss(record)
  }

  private onNetworkRequest(record: TabRecord, entry: PageNetworkRequestRecord): void {
    const item: NetworkEntry = {
      seq: 0,
      at: Date.now(),
      tabKey: record.tabKey,
      requestId: entry.requestId,
      method: entry.method,
      url: entry.url,
      resourceType: entry.resourceType,
      state: 'pending',
    }
    record.networkSeq += 1
    item.seq = record.networkSeq
    record.networkBuf.push(item)
    record.netPending.set(entry.requestId, item)
  }

  private onNetworkResponse(record: TabRecord, entry: PageNetworkResponseRecord): void {
    const item = record.netPending.get(entry.requestId)
    if (item === undefined) return
    item.status = entry.status
    item.mimeType = entry.mimeType
    item.state = 'done'
    record.netPending.delete(entry.requestId)
  }

  private onNetworkFailure(record: TabRecord, entry: PageNetworkFailureRecord): void {
    const item = record.netPending.get(entry.requestId)
    if (item === undefined) return
    item.state = 'failed'
    item.errorText = entry.errorText
    record.netPending.delete(entry.requestId)
  }

  private clearDialogTimer(record: TabRecord): void {
    if (record.dialogTimer !== undefined) {
      clearTimeout(record.dialogTimer)
      record.dialogTimer = undefined
    }
  }

  private armDialogAutoDismiss(record: TabRecord): void {
    this.clearDialogTimer(record)
    const configuredMs = this.cfg.dialogAutoDismissMs
    if (configuredMs <= 0) return
    record.dialogTimer = setTimeout(() => {
      record.dialogTimer = undefined
      const page = this.pages.get(record.tabKey)?.page
      if (page === undefined) return
      const elapsedMs = Date.now() - page.dialogState.openedAt
      if (!shouldAutoDismissDialog(page.dialogState.pending, configuredMs, elapsedMs)) return
      void page.autoDismissDialog(configuredMs).catch(() => undefined)
    }, configuredMs)
    record.dialogTimer.unref?.()
  }

  begin(label: string, sessionId = ''): () => void {
    this.busy += 1
    this.activeAt = Date.now()
    this.lastAction = label
    if (sessionId !== '') this.lastSessionId = sessionId
    let done = false
    return () => {
      if (done) return
      done = true
      this.busy = Math.max(0, this.busy - 1)
      this.activeAt = Date.now()
    }
  }

  fail(error: unknown): void {
    this.lastError = error instanceof Error ? error.message : String(error)
  }

  tabList(): TabSummary[] {
    const items = [...this.pages.values()].map(record => ({
      tabKey: record.tabKey,
      targetId: record.targetId,
      url: record.page.lastKnownUrl ?? '',
      title: record.page.lastKnownTitle ?? '',
      active: record.tabKey === this.activeTabKey,
      owned: record.owned,
      rev: record.rev,
      shotAt: record.shot?.at ?? 0,
    }))
    items.sort((a, b) => (a.active === b.active ? a.tabKey.localeCompare(b.tabKey) : a.active ? -1 : 1))
    return items
  }

  private async resolveTab(tab?: string): Promise<TabRecord> {
    await this.ensureStarted()
    if (tab !== undefined) {
      const record = this.pages.get(tab)
      if (record === undefined) {
        const available = [...this.pages.keys()].join('、')
        throw new Error(
          `找不到页面 ${tab}：当前可用 tab = ${available === '' ? '（无）' : available}。`
          + '不传 tab 参数则作用于活动页；要看清单用 browser_tabs action=list。(code=TAB_NOT_FOUND)',
        )
      }
      record.lastActiveAt = Date.now()
      return record
    }
    const active = this.activeRecord()
    if (active !== undefined) {
      active.lastActiveAt = Date.now()
      return active
    }
    return this.createOwnedTab()
  }

  private async createOwnedTab(url?: string): Promise<TabRecord> {
    await this.ensureTabBudget()
    const connection = this.connection
    if (connection === undefined) throw new Error('CDP 连接未建立')
    const created = await connection.send<{ targetId?: string }>('Target.createTarget', { url: url ?? 'about:blank' })
    const targetId = created.targetId
    if (typeof targetId !== 'string' || targetId === '') throw new Error('无法创建页面 target')
    return this.attachTab(targetId, true)
  }

  private async ensureTabBudget(): Promise<void> {
    if (this.pages.size < this.cfg.maxTabs) return
    const candidate = pickAutoCloseCandidate(this.pages.values(), this.activeTabKey)
    if (candidate !== undefined) {
      const record = this.pages.get(candidate)
      if (record !== undefined) {
        this.lastAction = `页面数达上限 ${String(this.cfg.maxTabs)}，自动关闭最旧的非活动页 ${candidate}`
        await this.removeTab(record)
        return
      }
    }
    const listing = this.tabList()
      .map(item => `${item.tabKey}${item.owned ? '' : '（页面行为打开）'}${item.active ? '〔活动〕' : ''}`)
      .join('、')
    const foreign = [...this.pages.values()].filter(item => !item.owned).length
    throw new Error(
      `页面数已达上限 ${String(this.cfg.maxTabs)}，且没有可自动关闭的页（活动页与用户/页面行为打开的页都不会被代关）：`
      + `当前 ${String(this.pages.size)} 个页面 = ${listing === '' ? '（无）' : listing}。`
      + `${foreign > 0 ? `其中 ${String(foreign)} 个由页面行为打开，不会自动关闭。` : ''}`
      + '请先用 browser_tabs action=close 关掉一个，或 browser_close 关掉整台浏览器。(code=TAB_LIMIT_REACHED)',
    )
  }

  async tabListResult(): Promise<{ activeTab: string; tabs: TabSummary[] }> {
    await this.ensureStarted()
    await this.reconcileTargets()
    return { activeTab: this.activeTabKey, tabs: this.tabList() }
  }

  async reconcileTargets(): Promise<string[]> {
    const connection = this.connection
    if (connection === undefined || connection.alive !== true) return []
    let targetInfos: Array<Record<string, unknown>>
    try {
      const result = await connection.send<{ targetInfos?: Array<Record<string, unknown>> }>('Target.getTargets')
      targetInfos = result.targetInfos ?? []
    } catch {
      return []
    }
    const live = new Map<string, Record<string, unknown>>()
    for (const info of targetInfos) {
      if (info['type'] !== 'page') continue
      const targetId = info['targetId']
      if (typeof targetId !== 'string' || targetId === '') continue
      live.set(targetId, info)
    }
    const removed: string[] = []
    for (const record of [...this.pages.values()]) {
      const info = live.get(record.targetId)
      if (info === undefined) {
        removed.push(record.tabKey)
        await this.removeTab(record).catch(() => undefined)
        continue
      }
      if (record.page.lastKnownUrl === '' && typeof info['url'] === 'string') {
        record.page.lastKnownUrl = info['url']
        if (typeof info['title'] === 'string') record.page.lastKnownTitle = info['title']
      }
    }
    if (this.activeTabKey !== '' && !this.pages.has(this.activeTabKey)) {
      this.activeTabKey = pickActiveFallback(this.pages.values(), this.activeTabKey)
    }
    return removed
  }

  async tabNew(url?: string): Promise<{ activeTab: string; tab: TabSummary }> {
    const record = await this.createOwnedTab(url)
    if (url !== undefined && url !== '') {
      record.docEpoch += 1
      const result = await record.page.navigate(url)
      await this.updateLocation(record)
      void result
    }
    return { activeTab: this.activeTabKey, tab: this.summaryOf(record) }
  }

  async tabSwitch(tabKey: string): Promise<{ activeTab: string; tab: TabSummary }> {
    await this.ensureStarted()
    const record = this.pages.get(tabKey)
    if (record === undefined) {
      const available = [...this.pages.keys()].join('、')
      throw new Error(`找不到页面 ${tabKey}：当前可用 tab = ${available === '' ? '（无）' : available}。(code=TAB_NOT_FOUND)`)
    }
    record.lastActiveAt = Date.now()
    this.activeTabKey = tabKey
    await this.activateInChrome(record)
    return { activeTab: this.activeTabKey, tab: this.summaryOf(record) }
  }

  private async activateInChrome(record: TabRecord): Promise<void> {
    const connection = this.connection
    if (connection === undefined || connection.alive !== true) return
    try {
      await connection.send('Target.activateTarget', { targetId: record.targetId })
    } catch (error) {
      const name = error instanceof Error ? error.name : typeof error
      console.warn(
        `[dsh-agent-browser] Target.activateTarget 失败（tab=${record.tabKey}，${name}）：`
        + '已忽略、不单独判失败；若紧接着的截图超时，根因大概率就是这一步没抢到前台。',
      )
    }
  }

  async tabClose(tabKey: string): Promise<{ closedTab: string; activeTab: string; tabs: TabSummary[] }> {
    await this.ensureStarted()
    const record = this.pages.get(tabKey)
    if (record === undefined) {
      const available = [...this.pages.keys()].join('、')
      throw new Error(`找不到页面 ${tabKey}：当前可用 tab = ${available === '' ? '（无）' : available}。(code=TAB_NOT_FOUND)`)
    }
    if (!record.owned) {
      throw new Error(
        `页面 ${tabKey}（${record.page.lastKnownUrl || '未知地址'}）不是本插件创建的（由页面行为打开），不代关：`
        + '替用户关页面是不可逆动作。请让用户自己关掉它，或改用 browser_tabs action=switch 切过去。(code=TAB_NOT_OWNED)',
      )
    }
    await this.removeTab(record)
    return { closedTab: tabKey, activeTab: this.activeTabKey, tabs: this.tabList() }
  }

  private async removeTab(record: TabRecord): Promise<void> {
    this.clearDialogTimer(record)
    for (const entry of record.netPending.values()) {
      if (entry.state === 'pending') {
        entry.state = 'failed'
        entry.errorText = '页面已关闭'
      }
    }
    record.netPending.clear()
    try { await record.page.dispose() } catch {  }
    this.pages.delete(record.tabKey)
    await rmShotDir(this.cfg.dataDir, record.tabKey)
    if (this.activeTabKey === record.tabKey) {
      this.activeTabKey = pickActiveFallback(this.pages.values(), record.tabKey)
    }
  }

  private summaryOf(record: TabRecord): TabSummary {
    return {
      tabKey: record.tabKey,
      targetId: record.targetId,
      url: record.page.lastKnownUrl ?? '',
      title: record.page.lastKnownTitle ?? '',
      active: record.tabKey === this.activeTabKey,
      owned: record.owned,
      rev: record.rev,
      shotAt: record.shot?.at ?? 0,
    }
  }

  knownTab(tabKey: string): boolean {
    return this.pages.has(tabKey)
  }

  private screenshotRecord(tab?: string): TabRecord | undefined {
    if (tab === undefined) return this.activeRecord()
    return this.pages.get(tab)
  }

  async open(url: string, tab?: string): Promise<ActionOutcome<{ settled: boolean; elapsedMs: number }>> {
    const record = await this.resolveTab(tab)
    record.docEpoch += 1
    const result = await record.page.navigate(url)
    await this.updateLocation(record)
    return { value: { settled: result.settled, elapsedMs: result.elapsedMs }, url: result.url, title: result.title }
  }

  async snapshot(tab?: string): Promise<ActionOutcome<SnapshotOutcome>> {
    const record = await this.resolveTab(tab)
    const snapshot = await record.page.snapshot()
    await this.updateLocation(record)
    record.snapshotSeq += 1
    const snapshotId = buildSnapshotId(record.tabKey, record.docEpoch, record.snapshotSeq)
    record.lastSnapshot = { snapshotId, docEpoch: record.docEpoch, seq: record.snapshotSeq }
    return {
      value: { ...snapshot, tabKey: record.tabKey, docEpoch: record.docEpoch, snapshotId },
      url: snapshot.url,
      title: snapshot.title,
    }
  }

  async click(selector: string, snapshotId?: string, tab?: string): Promise<ActionOutcome<{ target: SnapshotElement; url: string; title: string; snapshotVerified: boolean }>> {
    const record = await this.resolveTab(tab)
    this.validateSnapshot(record, snapshotId)
    const info = await record.page.click(selector)
    await sleep(220)
    const location = await this.updateLocation(record)
    return { value: { target: info, url: location.url, title: location.title, snapshotVerified: true }, url: location.url, title: location.title }
  }

  async fill(selector: string, text: string, snapshotId?: string, tab?: string): Promise<ActionOutcome<{ target: SnapshotElement; length: number; snapshotVerified: boolean }>> {
    const record = await this.resolveTab(tab)
    this.validateSnapshot(record, snapshotId)
    const result = await record.page.fill(selector, text)
    const location = await this.updateLocation(record)
    return { value: { target: result.info, length: result.length, snapshotVerified: true }, url: location.url, title: location.title }
  }

  async hover(selector: string, snapshotId?: string, tab?: string): Promise<ActionOutcome<{ target: SnapshotElement; url: string; title: string; snapshotVerified: boolean }>> {
    const record = await this.resolveTab(tab)
    this.validateSnapshot(record, snapshotId)
    const info = await record.page.hover(selector)
    await sleep(120)
    const location = await this.updateLocation(record)
    return { value: { target: info, url: location.url, title: location.title, snapshotVerified: true }, url: location.url, title: location.title }
  }

  async drag(fromSelector: string, toSelector: string, snapshotId?: string, tab?: string): Promise<ActionOutcome<{ from: SnapshotElement; to: SnapshotElement; url: string; title: string; snapshotVerified: boolean }>> {
    const record = await this.resolveTab(tab)
    this.validateSnapshot(record, snapshotId)
    const moved = await record.page.drag(fromSelector, toSelector)
    await sleep(180)
    const location = await this.updateLocation(record)
    return { value: { ...moved, url: location.url, title: location.title, snapshotVerified: true }, url: location.url, title: location.title }
  }

  async evaluate(expression: string, timeoutMs?: number, tab?: string): Promise<ActionOutcome<{ value: unknown; valueType: string }>> {
    const record = await this.resolveTab(tab)
    const budget = timeoutMs === undefined || !Number.isFinite(timeoutMs) || timeoutMs <= 0
      ? this.cfg.navigationTimeoutMs
      : Math.min(Math.round(timeoutMs), this.cfg.navigationTimeoutMs)
    const value = await record.page.evaluate<unknown>(expression, { timeoutMs: budget })
    const location = await this.updateLocation(record)
    return { value: { value, valueType: valueTypeOf(value) }, url: location.url, title: location.title }
  }

  async waitForText(texts: string[], timeoutMs?: number, tab?: string): Promise<ActionOutcome<{ found: boolean; matchedText: string; waitedMs: number; textSample: string }>> {
    const record = await this.resolveTab(tab)
    const budget = timeoutMs === undefined || !Number.isFinite(timeoutMs) || timeoutMs <= 0
      ? WAIT_TEXT_DEFAULT_TIMEOUT_MS
      : Math.min(Math.round(timeoutMs), this.cfg.navigationTimeoutMs)
    const waited = await record.page.waitForText(texts, budget)
    const location = await this.updateLocation(record)
    return { value: waited, url: location.url, title: location.title }
  }

  async navigateHistory(action: 'back' | 'forward' | 'reload', ignoreCache = false, tab?: string): Promise<ActionOutcome<{
    action: string
    historyLength: number
    currentIndex: number
    settled: boolean
    elapsedMs: number
  }>> {
    const record = await this.resolveTab(tab)
    const page = record.page
    const started = Date.now()
    if (action === 'reload') {
      record.docEpoch += 1
      const wait = await page.reload(ignoreCache)
      const location = await this.updateLocation(record)
      const history = await page.navigationHistory().catch(() => undefined)
      return {
        value: { action, historyLength: history?.entries.length ?? 0, currentIndex: history?.currentIndex ?? -1, settled: wait.settled, elapsedMs: Date.now() - started },
        url: location.url,
        title: location.title,
      }
    }
    const history = await page.navigationHistory()
    const step = action === 'back' ? -1 : 1
    const target = history.currentIndex + step
    if (target < 0 || target >= history.entries.length) {
      const edge = action === 'back' ? '最早' : '最新'
      throw new Error(`已经在历史${edge}一页：无法再${action === 'back' ? '后退' : '前进'}（当前第 ${history.currentIndex + 1}/${history.entries.length} 条）。需要去别的页面请用 browser_open。(code=HISTORY_EDGE)`)
    }
    const entry = history.entries[target]
    if (entry === undefined) throw new Error(`历史条目缺失（索引 ${target}）。(code=HISTORY_EDGE)`)
    record.docEpoch += 1
    const wait = await page.navigateToHistoryEntry(entry.id)
    await sleep(180)
    const location = await this.updateLocation(record)
    return {
      value: { action, historyLength: history.entries.length, currentIndex: target, settled: wait.settled, elapsedMs: Date.now() - started },
      url: location.url,
      title: location.title,
    }
  }

  consolePage(kind: 'all' | 'console' | 'exception', level: string | undefined, pageIdx: number, pageSize: number, tab?: string): PageResult<ConsoleEntry> {
    const record = this.resolveBufferTab(tab)
    if (record === undefined) return emptyPage(pageIdx, pageSize)
    const all = record.consoleBuf.page(0, CONSOLE_BUFFER_LIMIT)
    let items = all.items
    if (kind === 'console') items = items.filter(item => item.kind === 'console')
    else if (kind === 'exception') items = items.filter(item => item.kind === 'exception')
    if (level !== undefined && level !== '') {
      const wanted = level.toLowerCase()
      items = items.filter(item => item.level.toLowerCase() === wanted)
    }
    const start = pageIdx * pageSize
    const slice = items.slice(start, start + pageSize)
    return { total: items.length, pageIdx, pageSize, hasMore: start + pageSize < items.length, items: slice }
  }

  networkPage(resourceType: string | undefined, state: string | undefined, pageIdx: number, pageSize: number, tab?: string): PageResult<NetworkEntry> {
    const record = this.resolveBufferTab(tab)
    if (record === undefined) return emptyPage(pageIdx, pageSize)
    if (!record.page.networkEnabled) {
      throw new Error(
        `页面 ${record.tabKey} 没有成功打开 Network 域，读不到网络请求：${record.page.networkError || '未知原因'}。`
        + '这不是「该页没有发请求」——请重新 browser_open 打开该页；仍失败请检查 Chrome 是否被策略禁用了网络域。',
      )
    }
    let items = record.networkBuf.page(0, NETWORK_BUFFER_LIMIT).items
    if (resourceType !== undefined && resourceType !== '') {
      const wanted = resourceType.toLowerCase()
      items = items.filter(item => item.resourceType.toLowerCase() === wanted)
    }
    if (state !== undefined && state !== '') {
      const wanted = state.toLowerCase()
      items = items.filter(item => item.state === wanted)
    }
    const start = pageIdx * pageSize
    const slice = items.slice(start, start + pageSize)
    return { total: items.length, pageIdx, pageSize, hasMore: start + pageSize < items.length, items: slice }
  }

  private resolveBufferTab(tab: string | undefined): TabRecord | undefined {
    if (tab !== undefined) {
      const record = this.pages.get(tab)
      if (record === undefined) {
        const available = [...this.pages.keys()].join('、')
        throw new Error(`找不到页面 ${tab}：当前可用 tab = ${available === '' ? '（无）' : available}。(code=TAB_NOT_FOUND)`)
      }
      return record
    }
    return this.activeRecord()
  }

  async upload(selector: string, filePath: string, snapshotId?: string, tab?: string): Promise<ActionOutcome<{ fileName: string; bytes: number }>> {
    const record = await this.resolveTab(tab)
    this.validateSnapshot(record, snapshotId)
    const shape = await record.page.evaluate<{ found: boolean; tag: string; type: string }>(
      `(() => {
         const el = document.querySelector(${JSON.stringify(selector)})
         if (el === null) return { found: false, tag: '', type: '' }
         return { found: true, tag: el.tagName.toLowerCase(), type: (el.getAttribute('type') || '').toLowerCase() }
       })()`,
    )
    if (!shape.found) {
      throw new Error(`找不到要上传的元素：${selector}。页面可能已变化，请重新 browser_snapshot。(code=UPLOAD_REJECTED)`)
    }
    if (shape.tag !== 'input' || shape.type !== 'file') {
      throw new Error(
        `该元素不是文件输入框（此刻是 <${shape.tag}${shape.type === '' ? '' : ` type="${shape.type}"`}>）：`
        + `browser_upload 只支持 <input type="file">。请重新 browser_snapshot 确认选择器。(code=UPLOAD_REJECTED)`,
      )
    }
    if (!isAbsolute(filePath)) {
      throw new Error(`filePath 必须是绝对路径：收到 ${filePath}。(code=UPLOAD_REJECTED)`)
    }
    const info = await stat(filePath).catch(() => undefined)
    if (info === undefined) {
      throw new Error(`文件不存在：${filePath}。请确认路径（绝对路径）后再试。(code=UPLOAD_REJECTED)`)
    }
    if (!info.isFile()) {
      throw new Error(`不是一个常规文件：${filePath}。(code=UPLOAD_REJECTED)`)
    }
    if (info.size > UPLOAD_MAX_BYTES) {
      throw new Error(
        `文件超过上限 ${String(Math.round(UPLOAD_MAX_BYTES / (1024 * 1024)))}MB：${filePath}（${String(info.size)} 字节）。`
        + '本次只支持单文件上传，上限是代码常量不可配。(code=UPLOAD_REJECTED)',
      )
    }
    await record.page.uploadFile(selector, filePath)
    const location = await this.updateLocation(record)
    const fileName = filePath.slice(filePath.lastIndexOf('/') + 1)
    return { value: { fileName, bytes: info.size }, url: location.url, title: location.title }
  }

  async dialog(action: 'status' | 'accept' | 'dismiss', promptText?: string, tab?: string): Promise<ActionOutcome<DialogState & { handled: boolean }>> {
    const immediate = this.pickRecord(tab)
    if (immediate !== undefined && immediate.page.dialogState.pending) {
      return this.resolveDialog(action, promptText, immediate)
    }
    await this.ensureStarted()
    const record = await this.resolveTab(tab)
    if (!record.page.dialogState.pending) {
      const others = [...this.pages.values()].filter(item => item.page.dialogState.pending)
      if (others.length > 0) {
        const summary = others.map(item => `${item.tabKey}=${item.page.dialogState.type}「${item.page.dialogState.message}」`).join('；')
        throw new Error(`有多个页面同时挂着弹窗，无法判断要处理哪个：${summary}。请带 tab 参数重试。(code=DIALOG_AMBIGUOUS)`)
      }
      throw new Error('当前没有待处理弹窗（alert/confirm/prompt 都已关闭）。先用 action=status 看状态，或让页面重新弹窗。(code=DIALOG_NONE)')
    }
    return this.resolveDialog(action, promptText, record)
  }

  private async resolveDialog(action: 'status' | 'accept' | 'dismiss', promptText: string | undefined, record: TabRecord): Promise<ActionOutcome<DialogState & { handled: boolean }>> {
    const page = record.page
    if (action === 'status') {
      return {
        value: { ...page.dialogState, handled: false },
        url: page.lastKnownUrl,
        title: page.lastKnownTitle,
      }
    }
    const before = { ...page.dialogState }
    const accept = action === 'accept'
    await page.handleDialog(accept, accept ? promptText : undefined)
    this.clearDialogTimer(record)
    await sleep(120)
    const location = await this.updateLocation(record)
    return {
      value: {
        pending: false,
        type: before.type,
        message: before.message,
        defaultPromptText: before.defaultPromptText,
        openedAt: before.openedAt,
        autoDismissCount: page.dialogState.autoDismissCount,
        handled: true,
      },
      url: location.url,
      title: location.title,
    }
  }

  async hitTest(selector: string, tab?: string): Promise<ActionOutcome<HitTestResult>> {
    const record = await this.resolveTab(tab)
    const result = await record.page.hitTest(selector)
    const location = await this.updateLocation(record)
    return { value: result, url: location.url, title: location.title }
  }

  async press(key: string, tab?: string): Promise<ActionOutcome<{ key: string; code: string; url: string; title: string }>> {
    const record = await this.resolveTab(tab)
    const pressed = await record.page.press(key)
    await sleep(180)
    const location = await this.updateLocation(record)
    return { value: { ...pressed, url: location.url, title: location.title }, url: location.url, title: location.title }
  }

  async screenshot(options?: { fullPage?: boolean; selector?: string; format?: 'png' | 'jpeg' | 'webp'; quality?: number }, tab?: string): Promise<{ path: string; bytes: number; rev: number; at: number; url: string; title: string; format: string; elementRect?: { x: number; y: number; width: number; height: number }; clipped?: boolean }> {
    const record = await this.resolveTab(tab)
    const page = record.page
    if (options?.selector !== undefined && options?.fullPage === true) {
      throw new Error('selector 与 fullPage 不能同时传：一个是元素级裁剪、一个是整页，语义冲突。(code=SHOT_PARAM_CONFLICT)')
    }
    const format = options?.format ?? 'png'
    await this.activateInChrome(record)
    const outcome: ScreenshotOutcome = await page.screenshot({ ...options, format })
    const buffer = outcome.buffer
    const dir = join(this.cfg.dataDir, SHOT_DIR, record.tabKey)
    await mkdir(dir, { recursive: true })
    const at = Date.now()
    record.rev += 1
    const rev = record.rev
    const path = join(dir, `shot-${new Date(at).toISOString().replace(/[:.]/g, '-')}${SHOT_EXT[format]}`)
    await writeFile(path, buffer)
    record.shot = { buffer, at, rev, path, format }
    void this.pruneTabShots(record.tabKey)
    void this.pruneLegacyShots()
    const location = await this.updateLocation(record)
    return {
      path,
      bytes: buffer.byteLength,
      rev,
      at,
      url: location.url,
      title: location.title,
      format,
      ...(outcome.elementRect === undefined ? {} : { elementRect: outcome.elementRect }),
      ...(outcome.clipped === undefined ? {} : { clipped: outcome.clipped }),
    }
  }

  private async pruneTabShots(tabKey: string): Promise<void> {
    await pruneDirectory(join(this.cfg.dataDir, SHOT_DIR, tabKey), MAX_SHOT_FILES)
  }

  private async pruneLegacyShots(): Promise<void> {
    await pruneDirectory(this.cfg.dataDir, MAX_SHOT_FILES)
  }

  private async cleanStaleShotDirs(): Promise<void> {
    const root = join(this.cfg.dataDir, SHOT_DIR)
    let entries: string[]
    try {
      entries = await readdir(root)
    } catch {
      return
    }
    const deadline = Date.now() - SHOT_DIR_MAX_AGE_MS
    for (const name of entries) {
      const path = join(root, name)
      try {
        const info = await stat(path)
        if (!info.isDirectory()) continue
        if (info.mtimeMs <= deadline) await rm(path, { recursive: true, force: true })
      } catch {
      }
    }
  }

  startPassiveRefresh(): void {
    if (this.refreshTimer !== undefined) return
    this.refreshTimer = setInterval(() => {
      if (this.connection?.alive !== true) return
      void (async () => {
        await this.reconcileTargets().catch(() => undefined)
        for (const record of [...this.pages.values()]) {
          await this.updateLocation(record).catch(() => undefined)
        }
      })()
    }, 1_500)
    this.refreshTimer.unref?.()
  }

  private async updateLocation(record: TabRecord): Promise<{ url: string; title: string }> {
    const page = record.page
    const info = await page.location()
    if (info.url !== '') {
      page.lastKnownUrl = info.url
      page.lastKnownTitle = info.title
    }
    return { url: page.lastKnownUrl ?? '', title: page.lastKnownTitle ?? '' }
  }

  async login(input: LoginInput, tab?: string): Promise<ActionOutcome<LoginResult>> {
    if (!this.cfg.shareCredentials) {
      throw new Error(
        '未开启凭据共享：shareCredentials 默认 false，因此 browser_login 不会读取环境变量里的密码。'
        + '需要时在 profile 配置里把 shareCredentials 设为 true（或在右侧栏面板里手动填写表单）。',
      )
    }
    const username = process.env[this.cfg.usernameEnv] ?? ''
    const password = process.env[this.cfg.passwordEnv] ?? ''
    const missing: string[] = []
    if (username === '') missing.push(this.cfg.usernameEnv)
    if (password === '') missing.push(this.cfg.passwordEnv)
    if (missing.length > 0) {
      throw new Error(
        `shareCredentials 已开启，但环境变量为空：${missing.join(', ')}。`
        + '请在启动 DSH 的进程环境里提供这些变量（值不会被记录或回显）。',
      )
    }
    let record = await this.resolveTab(tab)
    let page = record.page
    if (input.url !== undefined && input.url.trim() !== '') {
      record.docEpoch += 1
      await page.navigate(input.url.trim())
      record = await this.resolveTab(tab)
      page = record.page
    }
    const before = await page.snapshot()
    if (before.passwordFields === 0 && input.passwordSelector === undefined) {
      throw new Error(`当前页面没有密码框（url=${before.url}）。请先用 browser_open 打开登录页，或传 url 参数。`)
    }
    const passwordSelector = input.passwordSelector ?? pickPasswordField(before)
    const usernameSelector = input.usernameSelector ?? pickUsernameField(before, passwordSelector)
    if (passwordSelector === undefined) throw new Error('找不到密码输入框：请传 passwordSelector（先用 browser_snapshot 看选择器）。')
    if (usernameSelector === undefined) throw new Error('找不到用户名输入框：请传 usernameSelector。')

    await page.fill(usernameSelector, username)
    await page.fill(passwordSelector, password)
    const submitSelector = input.submitSelector ?? pickSubmit(before)
    let submitted = false
    if (submitSelector !== undefined) {
      await page.click(submitSelector)
      submitted = true
    } else {
      await page.press('Enter')
      submitted = true
    }
    const deadline = Date.now() + this.cfg.navigationTimeoutMs
    let after: SnapshotResult = before
    while (Date.now() < deadline) {
      await sleep(300)
      after = await page.snapshot()
      if (after.url !== before.url || after.passwordFields === 0) break
    }
    await this.updateLocation(record)
    const passwordFieldPresent = after.passwordFields > 0
    return {
      value: {
        submitted,
        passwordFieldPresent,
        urlAfter: after.url,
        titleAfter: after.title,
        usernameFilled: true,
        passwordFilled: true,
        note: passwordFieldPresent
          ? '已提交一次；页面仍停留在含密码框的表单上，可能凭据不对或需要验证码。不会自动重试（避免爆破）。'
          : '已提交一次；密码框已消失，通常表示已离开登录页（是否登录成功请看页面内容）。',
      },
      url: after.url,
      title: after.title,
    }
  }

  async close(): Promise<void> {
    await this.teardown()
    this.lastAction = '已关闭浏览器（下次 browser_open 会重新启动）'
  }

  private async teardown(): Promise<void> {
    for (const unsubscribe of this.browserUnsubscriptions.splice(0)) {
      try { unsubscribe() } catch {  }
    }
    const records = [...this.pages.values()]
    this.pages.clear()
    this.activeTabKey = ''
    this.tabCounter = 0
    for (const record of records) this.clearDialogTimer(record)
    for (const record of records) {
      try { await record.page.dispose() } catch {  }
    }
    const connection = this.connection
    const proc = this.proc
    this.proc = undefined
    if (connection?.alive === true) {
      try { await connection.send('Browser.close', {}, undefined, 5_000) } catch {  }
    }
    if (proc !== undefined) {
      await waitForExit(proc.child, 5_000)
      await stopChrome(proc.child)
    }
    this.connection = undefined
    if (connection !== undefined) {
      try { connection.close() } catch {  }
    }
  }

  stop(): void {
    if (this.refreshTimer !== undefined) {
      clearInterval(this.refreshTimer)
      this.refreshTimer = undefined
    }
    for (const record of this.pages.values()) this.clearDialogTimer(record)
  }
}

function emptyPage<T>(pageIdx: number, pageSize: number): PageResult<T> {
  return { total: 0, pageIdx, pageSize, hasMore: false, items: [] }
}

async function pruneDirectory(dir: string, keep: number): Promise<void> {
  try {
    const entries = (await readdir(dir))
      .filter(name => name.startsWith('shot-') && (name.endsWith('.png') || name.endsWith('.jpg') || name.endsWith('.webp')))
      .sort()
    const stale = entries.slice(0, Math.max(0, entries.length - keep))
    await Promise.all(stale.map(name => rm(join(dir, name), { force: true })))
  } catch {
  }
}

async function rmShotDir(dataDir: string, tabKey: string): Promise<void> {
  try {
    await rm(join(dataDir, SHOT_DIR, tabKey), { recursive: true, force: true })
  } catch {
  }
}

export function valueTypeOf(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

export function pickPasswordField(snapshot: SnapshotResult): string | undefined {
  const field = snapshot.elements.find(item => item.tag === 'input' && item.type === 'password')
  return field?.selector
}

export function pickUsernameField(snapshot: SnapshotResult, passwordSelector: string | undefined): string | undefined {
  const semantic = /user|account|email|login|uid|账号|帐号|邮箱|用户|手机/i
  const candidates = snapshot.elements.filter(item =>
    item.tag === 'input'
    && (item.type === undefined || item.type === 'text' || item.type === 'email' || item.type === 'tel' || item.type === 'search' || item.type === 'number'))
  const named = candidates.find(item => semantic.test(`${item.name} ${item.placeholder ?? ''} ${item.selector}`))
  if (named !== undefined) return named.selector
  if (passwordSelector !== undefined) {
    const passwordIndex = snapshot.elements.findIndex(item => item.selector === passwordSelector)
    if (passwordIndex > 0) {
      for (let index = passwordIndex - 1; index >= 0; index -= 1) {
        const item = snapshot.elements[index]
        if (item !== undefined && item.tag === 'input' && candidates.includes(item)) return item.selector
      }
    }
  }
  return candidates[0]?.selector
}

export function pickSubmit(snapshot: SnapshotResult): string | undefined {
  const submit = snapshot.elements.find(item => item.tag === 'input' && item.type === 'submit')
  if (submit !== undefined) return submit.selector
  const word = /登录|登入|登陆|sign in|log in|login|submit|确定|继续/i
  const button = snapshot.elements.find(item =>
    (item.tag === 'button' || item.role === 'button' || item.type === 'submit')
    && word.test(`${item.name} ${item.text ?? ''}`))
  return button?.selector
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, ms) })
}

async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) return
    await sleep(100)
  }
}
