import { CdpConnection, CdpError } from './cdp.ts'
import { PAGE_HELPERS } from './page-scripts.ts'
import { redactUrl } from './redact.ts'
import type { DialogState, ScreenshotOptions, SnapshotElement, SnapshotResult } from '../shared/contracts.ts'
import { CONSOLE_TEXT_LIMIT, WAIT_TEXT_MAX_CHARS, WAIT_TEXT_POLL_MS, WAIT_TEXT_SAMPLE_CHARS } from '../shared/constants.ts'

export interface PageLimits {
  navigationTimeoutMs: number
  actionTimeoutMs: number
  maxVisibleTextChars: number
  maxElements: number
}

export interface NavigateResult {
  url: string
  title: string
  settled: boolean
  elapsedMs: number
}

interface EvaluateResult {
  result?: { value?: unknown; description?: string; subtype?: string }
  exceptionDetails?: { text?: string; exception?: { description?: string; value?: unknown } }
}

export interface ScreenshotOutcome {
  buffer: Buffer
  format: 'png' | 'jpeg' | 'webp'
  elementRect?: { x: number; y: number; width: number; height: number }
  clipped?: boolean
}

export interface PageConsoleRecord {
  kind: 'console' | 'exception' | 'dialog'
  level: string
  text: string
  url?: string
  line?: number
  column?: number
}

export interface PageDialogRecord {
  type: string
  message: string
  defaultPromptText: string
}

export interface PageNetworkRequestRecord {
  requestId: string
  method: string
  url: string
  resourceType: string
}

export interface PageNetworkResponseRecord {
  requestId: string
  status: number
  mimeType: string
}

export interface PageNetworkFailureRecord {
  requestId: string
  errorText: string
}

export interface PageEventSink {
  readonly tabKey: string
  onMainFrameNavigation(): void
  onConsoleRecord(record: PageConsoleRecord): void
  onDialogOpening(record: PageDialogRecord): void
  onNetworkRequest(record: PageNetworkRequestRecord): void
  onNetworkResponse(record: PageNetworkResponseRecord): void
  onNetworkFailure(record: PageNetworkFailureRecord): void
}

export interface HitTestResult {
  selector: string
  x: number
  y: number
  inViewport: boolean
  disabled: boolean
  hitTag: string | null
  hitSelector: string | null
  clickable: boolean
}

interface PageHelpers {
  snapshot(maxText: number, maxElements: number): SnapshotResult
  centerOf(selector: string): { x: number; y: number; info: SnapshotElement }
  prepareFill(selector: string): SnapshotElement
  valueOf(selector: string): { value: string; length: number }
  hitTest(selector: string): HitTestResult
  describe(selector: string): SnapshotElement
}

const KEYS: Readonly<Record<string, { key: string; code: string; vk: number; text?: string }>> = {
  Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', vk: 9 },
  Escape: { key: 'Escape', code: 'Escape', vk: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  Delete: { key: 'Delete', code: 'Delete', vk: 46 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  Home: { key: 'Home', code: 'Home', vk: 36 },
  End: { key: 'End', code: 'End', vk: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', vk: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', vk: 34 },
  Space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
}

export class PageTarget {
  private readonly connection: CdpConnection
  readonly targetId: string
  readonly sessionId: string
  private readonly limits: PageLimits
  private readonly sink: PageEventSink | undefined
  private scriptIdentifier: string | undefined
  private readonly unsubscriptions: Array<() => void> = []
  lastKnownUrl = ''
  lastKnownTitle = ''
  readonly dialogState: DialogState = { pending: false, type: '', message: '', openedAt: 0, autoDismissCount: 0 }
  networkEnabled = false
  domEnabled = false
  networkError = ''

  private constructor(connection: CdpConnection, targetId: string, sessionId: string, limits: PageLimits, sink: PageEventSink | undefined) {
    this.connection = connection
    this.targetId = targetId
    this.sessionId = sessionId
    this.limits = limits
    this.sink = sink
  }

  static async attach(connection: CdpConnection, targetId: string, limits: PageLimits, sink?: PageEventSink): Promise<PageTarget> {
    const attached = await connection.send<{ sessionId?: string }>('Target.attachToTarget', { targetId, flatten: true })
    const sessionId = attached.sessionId
    if (typeof sessionId !== 'string' || sessionId === '') {
      throw new CdpError('Target.attachToTarget', `未返回 sessionId（target=${targetId}）`)
    }
    const page = new PageTarget(connection, targetId, sessionId, limits, sink)
    await page.enable()
    return page
  }

  private async enable(): Promise<void> {
    await this.send('Page.enable')
    await this.send('Runtime.enable')
    try {
      await this.send('Network.enable')
      this.networkEnabled = true
    } catch (error) {
      this.networkError = error instanceof Error ? error.message : String(error)
    }
    try {
      await this.send('DOM.enable')
      this.domEnabled = true
    } catch {
      this.domEnabled = false
    }
    this.subscribeEvents()
    const added = await this.send<{ identifier?: string }>('Page.addScriptToEvaluateOnNewDocument', { source: PAGE_HELPERS })
    this.scriptIdentifier = typeof added.identifier === 'string' ? added.identifier : undefined
    await this.injectHelpers()
  }

  private subscribeEvents(): void {
    const mine = (sessionId: string | undefined): boolean => sessionId === this.sessionId
    this.unsubscriptions.push(this.connection.on('Page.javascriptDialogOpening', (params, sessionId) => {
      if (!mine(sessionId)) return
      this.dialogState.pending = true
      this.dialogState.type = typeof params.type === 'string' ? params.type : 'unknown'
      this.dialogState.message = typeof params.message === 'string' ? params.message : ''
      this.dialogState.defaultPromptText = typeof params.defaultPrompt === 'string' ? params.defaultPrompt : undefined
      this.dialogState.openedAt = Date.now()
      this.sink?.onDialogOpening({
        type: this.dialogState.type,
        message: this.dialogState.message,
        defaultPromptText: this.dialogState.defaultPromptText ?? '',
      })
    }))
    this.unsubscriptions.push(this.connection.on('Page.javascriptDialogClosed', (params, sessionId) => {
      if (!mine(sessionId)) return
      this.clearDialog()
      void params
    }))
    this.unsubscriptions.push(this.connection.on('Runtime.consoleAPICalled', (params, sessionId) => {
      if (!mine(sessionId)) return
      this.sink?.onConsoleRecord({
        kind: 'console',
        level: typeof params.type === 'string' ? params.type : 'log',
        text: truncate(stringifyRemoteArgs(params.args), CONSOLE_TEXT_LIMIT),
      })
    }))
    this.unsubscriptions.push(this.connection.on('Runtime.exceptionThrown', (params, sessionId) => {
      if (!mine(sessionId)) return
      const details = params.exceptionDetails as
        | { text?: string; url?: string; lineNumber?: number; columnNumber?: number; exception?: { description?: string } }
        | undefined
      const text = details?.exception?.description ?? details?.text ?? '未捕获异常'
      this.sink?.onConsoleRecord({
        kind: 'exception',
        level: 'exception',
        text: truncate(text, CONSOLE_TEXT_LIMIT),
        url: typeof details?.url === 'string' ? details.url : undefined,
        line: typeof details?.lineNumber === 'number' ? details.lineNumber : undefined,
        column: typeof details?.columnNumber === 'number' ? details.columnNumber : undefined,
      })
    }))
    this.unsubscriptions.push(this.connection.on('Page.frameNavigated', (params, sessionId) => {
      if (!mine(sessionId)) return
      const frame = params.frame as { parentId?: unknown } | undefined
      if (frame !== undefined && frame.parentId !== undefined) return
      this.sink?.onMainFrameNavigation()
    }))
    this.subscribeNetworkEvents(mine)
  }

  private subscribeNetworkEvents(mine: (sessionId: string | undefined) => boolean): void {
    this.unsubscriptions.push(this.connection.on('Network.requestWillBeSent', (params, sessionId) => {
      if (!mine(sessionId)) return
      const requestId = params.requestId
      const request = params.request as { method?: unknown; url?: unknown } | undefined
      if (typeof requestId !== 'string' || request === undefined) return
      const url = typeof request.url === 'string' ? request.url : ''
      this.sink?.onNetworkRequest({
        requestId,
        method: typeof request.method === 'string' ? request.method : 'GET',
        url: redactUrl(url),
        resourceType: typeof params.type === 'string' ? params.type : 'Other',
      })
    }))
    this.unsubscriptions.push(this.connection.on('Network.responseReceived', (params, sessionId) => {
      if (!mine(sessionId)) return
      const requestId = params.requestId
      const response = params.response as { status?: unknown; mimeType?: unknown } | undefined
      if (typeof requestId !== 'string' || response === undefined) return
      this.sink?.onNetworkResponse({
        requestId,
        status: typeof response.status === 'number' ? response.status : 0,
        mimeType: typeof response.mimeType === 'string' ? response.mimeType : '',
      })
    }))
    this.unsubscriptions.push(this.connection.on('Network.loadingFailed', (params, sessionId) => {
      if (!mine(sessionId)) return
      const requestId = params.requestId
      if (typeof requestId !== 'string') return
      this.sink?.onNetworkFailure({
        requestId,
        errorText: typeof params.errorText === 'string' ? params.errorText : '加载失败',
      })
    }))
  }

  private async injectHelpers(): Promise<void> {
    await this.evaluate(`${PAGE_HELPERS}\nvoid 0`, { timeoutMs: this.limits.actionTimeoutMs })
  }

  async dispose(): Promise<void> {
    for (const unsubscribe of this.unsubscriptions.splice(0)) {
      try { unsubscribe() } catch {  }
    }
    if (this.scriptIdentifier !== undefined) {
      try {
        await this.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.scriptIdentifier })
      } catch {
      }
      this.scriptIdentifier = undefined
    }
    try {
      await this.send('Target.detachFromTarget')
    } catch {
    }
  }

  async send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    return this.connection.send<T>(method, params, this.sessionId, this.limits.actionTimeoutMs)
  }

  async evaluate<T>(expression: string, options?: { timeoutMs?: number }): Promise<T> {
    const timeoutMs = options?.timeoutMs ?? this.limits.actionTimeoutMs
    const raw = await this.connection.send<EvaluateResult>('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    }, this.sessionId, timeoutMs)
    if (raw.exceptionDetails !== undefined) {
      const detail = raw.exceptionDetails.exception?.description
        ?? raw.exceptionDetails.exception?.value
        ?? raw.exceptionDetails.text
        ?? '页面脚本异常'
      throw new Error(`页面脚本异常：${String(detail).split('\n').slice(0, 3).join(' ')}`)
    }
    return raw.result?.value as T
  }

  async navigate(url: string): Promise<NavigateResult> {
    const started = Date.now()
    const timeoutMs = this.limits.navigationTimeoutMs
    const response = await this.connection.send<{ errorText?: string }>(
      'Page.navigate',
      { url },
      this.sessionId,
      timeoutMs,
    )
    if (typeof response.errorText === 'string' && response.errorText !== '') {
      throw new Error(`导航失败（${url}）：${response.errorText}`)
    }
    const wait = await this.waitForSettled(timeoutMs)
    const info = await this.evaluate<{ url: string; title: string }>('({ url: location.href, title: document.title })')
      .catch(() => ({ url, title: '' }))
    return { url: info.url, title: info.title, settled: wait.settled, elapsedMs: Date.now() - started }
  }

  async waitForSettled(timeoutMs?: number): Promise<{ settled: boolean; elapsedMs: number }> {
    const started = Date.now()
    const budget = timeoutMs ?? this.limits.navigationTimeoutMs
    const deadline = started + budget
    let settled = false
    while (Date.now() < deadline) {
      try {
        const state = await this.evaluate<{ readyState: string; url: string }>(
          '({ readyState: document.readyState, url: location.href })',
          { timeoutMs: Math.min(5_000, budget) },
        )
        if (state.readyState === 'complete' && state.url !== 'about:blank') {
          settled = true
          break
        }
      } catch {
      }
      await sleep(120)
    }
    await sleep(180)
    return { settled, elapsedMs: Date.now() - started }
  }

  async snapshot(): Promise<SnapshotResult> {
    const call = `window.__dshAgentBrowser.snapshot(${this.limits.maxVisibleTextChars}, ${this.limits.maxElements})`
    return this.evaluate<SnapshotResult>(call, { timeoutMs: this.limits.actionTimeoutMs })
  }

  async click(selector: string): Promise<SnapshotElement> {
    const target = await this.centerOf(selector)
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: target.x, y: target.y, button: 'none', buttons: 0,
    })
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x: target.x, y: target.y, button: 'left', buttons: 1, clickCount: 1,
    })
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: target.x, y: target.y, button: 'left', buttons: 0, clickCount: 1,
    })
    return target.info
  }

  async hover(selector: string): Promise<SnapshotElement> {
    const target = await this.centerOf(selector)
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: target.x, y: target.y, button: 'none', buttons: 0,
    })
    return target.info
  }

  async drag(fromSelector: string, toSelector: string): Promise<{ from: SnapshotElement; to: SnapshotElement }> {
    const from = await this.centerOf(fromSelector)
    const to = await this.centerOf(toSelector)
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: from.x, y: from.y, button: 'none', buttons: 0,
    })
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1,
    })
    for (const ratio of [1 / 3, 2 / 3, 1]) {
      await this.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: from.x + (to.x - from.x) * ratio,
        y: from.y + (to.y - from.y) * ratio,
        button: 'left',
        buttons: 1,
      })
      await sleep(25)
    }
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0, clickCount: 1,
    })
    return { from: from.info, to: to.info }
  }

  private async centerOf(selector: string): Promise<{ x: number; y: number; info: SnapshotElement }> {
    return this.evaluate<{ x: number; y: number; info: SnapshotElement }>(
      `window.__dshAgentBrowser.centerOf(${JSON.stringify(selector)})`,
    )
  }

  async fill(selector: string, text: string): Promise<{ info: SnapshotElement; length: number }> {
    const info = await this.evaluate<SnapshotElement>(`window.__dshAgentBrowser.prepareFill(${JSON.stringify(selector)})`)
    if (text === '') {
      await this.press('Backspace')
    } else {
      await this.send('Input.insertText', { text })
    }
    const read = await this.evaluate<{ value: string; length: number }>(
      `window.__dshAgentBrowser.valueOf(${JSON.stringify(selector)})`,
    )
    return { info, length: read.length }
  }

  async hitTest(selector: string): Promise<HitTestResult> {
    return this.evaluate<HitTestResult>(`window.__dshAgentBrowser.hitTest(${JSON.stringify(selector)})`)
  }

  async press(key: string): Promise<{ key: string; code: string }> {
    const named = KEYS[key]
    if (named !== undefined) {
      const base = { key: named.key, code: named.code, windowsVirtualKeyCode: named.vk, nativeVirtualKeyCode: named.vk }
      await this.send('Input.dispatchKeyEvent', {
        type: named.text === undefined ? 'rawKeyDown' : 'keyDown',
        ...base,
        ...(named.text === undefined ? {} : { text: named.text, unmodifiedText: named.text }),
      })
      await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
      return { key: named.key, code: named.code }
    }
    if (key.length === 1) {
      const upper = key.toUpperCase()
      const vk = upper.charCodeAt(0)
      await this.send('Input.dispatchKeyEvent', {
        type: 'keyDown', key, text: key, unmodifiedText: key,
        code: /[a-zA-Z]/.test(key) ? `Key${upper}` : (key === ' ' ? 'Space' : ''),
        windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
      })
      await this.send('Input.dispatchKeyEvent', {
        type: 'keyUp', key,
        code: /[a-zA-Z]/.test(key) ? `Key${upper}` : (key === ' ' ? 'Space' : ''),
        windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
      })
      return { key, code: `Key${upper}` }
    }
    throw new Error(`不支持的按键：${key}。可用：${Object.keys(KEYS).join(', ')}，或单个字符。`)
  }

  async waitForText(texts: string[], timeoutMs: number): Promise<{ found: boolean; matchedText: string; waitedMs: number; textSample: string }> {
    const wanted = texts.filter(text => text !== '')
    if (wanted.length === 0) return { found: false, matchedText: '', waitedMs: 0, textSample: '' }
    const started = Date.now()
    const deadline = started + timeoutMs
    let lastText = ''
    for (;;) {
      try {
        const text = await this.evaluate<string>(
          `(document.body?.innerText ?? '').slice(0, ${WAIT_TEXT_MAX_CHARS})`,
          { timeoutMs: Math.min(3_000, timeoutMs) },
        )
        if (typeof text === 'string') {
          lastText = text
          const hit = wanted.find(item => text.includes(item))
          if (hit !== undefined) {
            return { found: true, matchedText: hit, waitedMs: Date.now() - started, textSample: '' }
          }
        }
      } catch {
      }
      if (Date.now() >= deadline) break
      await sleep(WAIT_TEXT_POLL_MS)
    }
    return { found: false, matchedText: '', waitedMs: Date.now() - started, textSample: lastText.slice(-WAIT_TEXT_SAMPLE_CHARS) }
  }

  async navigationHistory(): Promise<{ currentIndex: number; entries: Array<{ id: number; url: string; title?: string }> }> {
    const raw = await this.send<{ currentIndex?: number; entries?: Array<Record<string, unknown>> }>('Page.getNavigationHistory')
    const entries = Array.isArray(raw.entries) ? raw.entries.flatMap(entry => {
      const id = entry.id
      if (typeof id !== 'number') return []
      return [{
        id,
        url: typeof entry.url === 'string' ? entry.url : '',
        title: typeof entry.title === 'string' ? entry.title : undefined,
      }]
    }) : []
    return { currentIndex: typeof raw.currentIndex === 'number' ? raw.currentIndex : -1, entries }
  }

  async uploadFile(selector: string, filePath: string): Promise<void> {
    if (!this.domEnabled) throw new Error(`本页没有打开 DOM 域，无法上传文件。(code=UPLOAD_REJECTED)`)
    const doc = await this.send<{ root?: { nodeId?: number } }>('DOM.getDocument', { depth: 0, pierce: true })
    const rootId = doc.root?.nodeId
    if (typeof rootId !== 'number') throw new CdpError('DOM.getDocument', '未返回根节点')
    const found = await this.send<{ nodeId?: number }>('DOM.querySelector', { nodeId: rootId, selector })
    const nodeId = found.nodeId
    if (typeof nodeId !== 'number' || nodeId === 0) {
      throw new Error(`找不到要上传的元素：${selector}。页面可能已变化，请重新 browser_snapshot。(code=UPLOAD_REJECTED)`)
    }
    await this.send('DOM.setFileInputFiles', { files: [filePath], nodeId })
  }

  async navigateToHistoryEntry(entryId: number): Promise<{ settled: boolean; elapsedMs: number }> {
    await this.send('Page.navigateToHistoryEntry', { entryId })
    return this.waitForSettled()
  }

  async reload(ignoreCache = false): Promise<{ settled: boolean; elapsedMs: number }> {
    await this.send('Page.reload', { ignoreCache })
    return this.waitForSettled()
  }

  async screenshot(options?: ScreenshotOptions): Promise<ScreenshotOutcome> {
    const format = options?.format ?? 'png'
    const params: Record<string, unknown> = { format, fromSurface: true, captureBeyondViewport: false }
    if (typeof options?.quality === 'number') params.quality = options.quality
    let elementRect: { x: number; y: number; width: number; height: number } | undefined
    let clipped = false
    if (options?.selector !== undefined) {
      const rect = await this.elementRectInViewport(options.selector)
      params.captureBeyondViewport = false
      params.clip = { x: rect.element.x, y: rect.element.y, width: rect.element.width, height: rect.element.height, scale: 1 }
      elementRect = rect.element
      clipped = rect.clipped
    } else if (options?.fullPage === true) {
      params.captureBeyondViewport = true
    }
    const shot = await this.send<{ data?: string }>('Page.captureScreenshot', params)
    const data = shot.data
    if (typeof data !== 'string' || data === '') throw new CdpError('Page.captureScreenshot', '返回空图像')
    return { buffer: Buffer.from(data, 'base64'), format, elementRect, clipped }
  }

  private async elementRectInViewport(selector: string): Promise<{ element: { x: number; y: number; width: number; height: number }; clipped: boolean }> {
    const rect = await this.evaluate<{ found: boolean; x: number; y: number; width: number; height: number; viewWidth: number; viewHeight: number }>(
      `(() => {
         const el = document.querySelector(${JSON.stringify(selector)})
         if (el === null) return { found: false, x: 0, y: 0, width: 0, height: 0, viewWidth: 0, viewHeight: 0 }
         el.scrollIntoView({ block: 'center', inline: 'center' })
         const r = el.getBoundingClientRect()
         return { found: true, x: r.x, y: r.y, width: r.width, height: r.height,
                 viewWidth: window.innerWidth, viewHeight: window.innerHeight }
       })()`,
    )
    if (!rect.found) {
      throw new Error(`找不到要截图的元素：${selector}。页面可能已变化，请重新 browser_snapshot。(code=SHOT_ELEMENT_OFFSCREEN)`)
    }
    const left = Math.max(0, rect.x)
    const top = Math.max(0, rect.y)
    const right = Math.min(rect.viewWidth, rect.x + rect.width)
    const bottom = Math.min(rect.viewHeight, rect.y + rect.height)
    const width = right - left
    const height = bottom - top
    if (width <= 0 || height <= 0) {
      throw new Error(
        `元素不在视口内，滚动到中间后仍然拍不到：${selector}（矩形 x=${Math.round(rect.x)} y=${Math.round(rect.y)} `
        + `w=${Math.round(rect.width)} h=${Math.round(rect.height)}，视口 ${rect.viewWidth}×${rect.viewHeight}）。`
        + `请先滚动页面或改用 fullPage 截图。(code=SHOT_ELEMENT_OFFSCREEN)`,
      )
    }
    const clipped = width < rect.width || height < rect.height
    return { element: { x: left, y: top, width, height }, clipped }
  }

  async location(): Promise<{ url: string; title: string; readyState: string }> {
    try {
      return await this.evaluate<{ url: string; title: string; readyState: string }>(
        '({ url: location.href, title: document.title, readyState: document.readyState })',
        { timeoutMs: 3_000 },
      )
    } catch {
      return { url: '', title: '', readyState: 'unknown' }
    }
  }

  async handleDialog(accept: boolean, promptText?: string): Promise<void> {
    const params: Record<string, unknown> = { accept }
    if (accept && promptText !== undefined) params.promptText = promptText
    await this.send('Page.handleJavaScriptDialog', params)
    this.clearDialog()
  }

  async autoDismissDialog(configuredMs: number): Promise<void> {
    if (!this.dialogState.pending) return
    const type = this.dialogState.type
    try {
      await this.send('Page.handleJavaScriptDialog', { accept: false })
    } catch {
    }
    this.dialogState.autoDismissCount += 1
    this.clearDialog()
    this.sink?.onConsoleRecord({
      kind: 'dialog',
      level: 'dialog',
      text: `弹窗兜底：${type} 在 ${configuredMs}ms 内无人处理，已自动 dismiss（本插件永不自动 accept、永不自动为 prompt 填文本）。`
        + '要保留交互请显式调用 browser_dialog accept/dismiss，或把 dialogAutoDismissMs 调大/设为 0 关闭兜底。',
    })
  }

  private clearDialog(): void {
    this.dialogState.pending = false
    this.dialogState.type = ''
    this.dialogState.message = ''
    this.dialogState.defaultPromptText = undefined
    this.dialogState.openedAt = 0
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, ms) })
}

function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text
  return `${text.slice(0, limit)}…`
}

function stringifyRemoteArgs(args: unknown): string {
  if (!Array.isArray(args)) return ''
  const parts: string[] = []
  for (const raw of args) {
    if (raw === null || typeof raw !== 'object') {
      parts.push(String(raw))
      continue
    }
    const item = raw as { value?: unknown; description?: string; subtype?: string; type?: string }
    if (item.value !== undefined) parts.push(formatRemoteValue(item.value))
    else if (typeof item.description === 'string') parts.push(item.description)
    else parts.push(`<${item.subtype ?? item.type ?? 'unknown'}>`)
  }
  return parts.join(' ')
}

function formatRemoteValue(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    const json = JSON.stringify(value)
    return json === undefined ? String(value) : json
  } catch {
    return String(value)
  }
}
