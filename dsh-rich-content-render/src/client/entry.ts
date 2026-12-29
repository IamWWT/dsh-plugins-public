import { PACKAGE_NAME, VERSION } from '../shared/constants.ts'
import type { MermaidThemeVariables, RichContentChunkApi } from '../shared/rich-content.ts'
import { classify, sourceHash, type ContentKind } from './detect.ts'
import { createHtmlPreview, type HtmlPreview } from './html.ts'
import { createLightbox, type Lightbox } from './lightbox.ts'
import { stringsFor, type Strings } from './strings.ts'
import { installStyles } from './styles.ts'
import { createColorProbe, themeVariablesFor, type ColorProbe } from './theme.ts'

declare const __dshRequireAsync: (specifier: string) => Promise<Record<string, unknown>>
declare const __CHUNK_SPECIFIER__: string

export interface ClientContextLike {
  on?(event: 'theme/change', listener: () => void): (() => void) | void
  effect?(callback: () => (() => void) | void): unknown
  get?(name: string): unknown
}

const BLOCK_SELECTOR = '.md-code-block'
const OWN_ATTR = 'data-dsh-rich-content'

const SCAN_DEBOUNCE_MS = 120
const RENDER_DEBOUNCE_MS = 150
const SETTLE_MS = 1_500
const CHUNK_TIMEOUT_MS = 15_000
const CHUNK_RETRY_DELAYS_MS = [1_500, 5_000, 15_000]
const MAX_SOURCE_BYTES = 64 * 1024

export interface Health {
  version: string
  chunk: 'idle' | 'loading' | 'ready' | 'failed'
  chunkError: string | undefined
  mermaid: string | undefined
  hook: 'ok' | 'missing'
  blocks: number
  candidates: number
  kinds: Record<ContentKind, { hit: number; done: number; failed: number }>
  rendered: number
  failed: number
  lastError: string | undefined
  lastLatencyMs: number | undefined
  chunkPrefetched: boolean
  lightbox: boolean
  lightboxScale: number
  htmlPreview: number
  terminal: boolean
  plainTerminal: number
}

declare global {
  interface Window {
    __dshRichContentRender?: Health
  }
}

type StateKind = ContentKind | 'plain'

interface BlockState {
  host: HTMLElement
  container: HTMLElement
  body: HTMLElement
  note: HTMLElement
  tabs: { chart: HTMLButtonElement; code: HTMLButtonElement } | undefined
  download: HTMLButtonElement | undefined
  downloadMenu: HTMLElement | undefined
  view: 'chart' | 'code'
  terminal: HTMLButtonElement
  zoom: HTMLButtonElement
  source: string
  hash: string
  kind: StateKind
  state: 'pending' | 'rendering' | 'done' | 'error'
  changedAt: number
  timer: number | undefined
  html: HtmlPreview | undefined
}

export const name = PACKAGE_NAME
export const inject: string[] = []

export function apply(ctx: ClientContextLike): void {
  if (typeof document === 'undefined') return

  const resolveStrings = (): Strings => stringsFor(document.documentElement.lang || navigator.language)
  let strings: Strings = resolveStrings()
  const emptyKinds = (): Health['kinds'] => ({
    mermaid: { hit: 0, done: 0, failed: 0 },
    svg: { hit: 0, done: 0, failed: 0 },
    html: { hit: 0, done: 0, failed: 0 },
  })
  const health: Health = {
    version: VERSION,
    chunk: 'idle',
    chunkError: undefined,
    mermaid: undefined,
    hook: 'missing',
    blocks: 0,
    candidates: 0,
    kinds: emptyKinds(),
    rendered: 0,
    failed: 0,
    lastError: undefined,
    lastLatencyMs: undefined,
    chunkPrefetched: false,
    lightbox: false,
    lightboxScale: 1,
    htmlPreview: 0,
    terminal: false,
    plainTerminal: 0,
  }
  window.__dshRichContentRender = health

  const probe: ColorProbe = createColorProbe()
  const removeStyles = installStyles()
  const states = new Map<HTMLElement, BlockState>()
  const lightbox: Lightbox = createLightbox(strings, (opened, scale) => {
    health.lightbox = opened
    health.lightboxScale = scale
  })
  let previewOwner: BlockState | undefined

  interface SidebarRightLike {
    commandTarget?(element?: Element | null): unknown
    openTabFromTarget?(kind: string, target: unknown): void
  }
  interface TabsRegistryLike {
    get?(kind: string): unknown
  }
  const terminalReady = (): boolean => {
    const service = typeof ctx?.get === 'function' ? ctx.get('sidebarRight') as SidebarRightLike | undefined : undefined
    const tabs = typeof ctx?.get === 'function' ? ctx.get('sidebarRightTabs') as TabsRegistryLike | undefined : undefined
    return typeof service?.openTabFromTarget === 'function' && tabs?.get?.('terminal') !== undefined
  }

  let scanTimer: number | undefined
  let themeTimer: number | undefined
  let chunkPromise: Promise<RichContentChunkApi> | undefined
  let chunkFailures = 0
  let renderChain: Promise<unknown> = Promise.resolve()

  const serialize = <T>(task: () => Promise<T>): Promise<T> => {
    const result = renderChain.then(task, task)
    renderChain = result.then(() => undefined, () => undefined)
    return result
  }

  const ensureChunk = (): Promise<RichContentChunkApi> => {
    if (chunkPromise !== undefined) return chunkPromise
    if (chunkFailures > CHUNK_RETRY_DELAYS_MS.length) {
      return Promise.reject(new Error(health.chunkError ?? 'chunk failed'))
    }
    health.chunk = 'loading'
    chunkPromise = new Promise<RichContentChunkApi>((resolve, reject) => {
      const fail = (message: string): void => {
        chunkFailures += 1
        health.chunk = 'failed'
        health.chunkError = message
        health.lastError = message
        chunkPromise = undefined
        reject(new Error(message))
      }
      const timeout = window.setTimeout(() => fail('chunk timeout'), CHUNK_TIMEOUT_MS)
      __dshRequireAsync(__CHUNK_SPECIFIER__).then((module) => {
        window.clearTimeout(timeout)
        const api = module as unknown as Partial<RichContentChunkApi>
        if (typeof api.renderMermaid !== 'function' || typeof api.sanitizeSvg !== 'function') {
          fail('chunk has no renderMermaid()/sanitizeSvg()')
          return
        }
        chunkFailures = 0
        health.chunk = 'ready'
        health.chunkError = undefined
        health.mermaid = api.mermaidVersion
        health.chunkPrefetched = true
        resolve(api as RichContentChunkApi)
      }, (error: unknown) => {
        window.clearTimeout(timeout)
        fail(summarize(error))
      })
    })
    return chunkPromise
  }

  const prefetchChunk = (): void => {
    void ensureChunk().catch(() => undefined)
  }

  const setNote = (state: BlockState, text: string | undefined): void => {
    if (text === undefined) {
      state.note.hidden = true
      state.note.textContent = ''
    } else {
      state.note.hidden = false
      state.note.textContent = text
    }
    syncVisibility(state)
  }

  const syncVisibility = (state: BlockState): void => {
    const hasContent = state.state === 'done' || state.state === 'error'
    state.container.dataset.show = hasContent || !state.note.hidden ? 'content' : 'blank'
  }

  const setView = (state: BlockState, view: 'chart' | 'code'): void => {
    state.view = view
    state.container.dataset.view = view
    const done = state.state === 'done'
    const plain = state.kind === 'plain'
    if (state.tabs !== undefined) {
      state.tabs.chart.hidden = !done || plain
      state.tabs.code.hidden = !done || plain
      state.tabs.chart.textContent = strings.chart
      state.tabs.code.textContent = strings.code
      state.tabs.chart.classList.toggle('is-active', view === 'chart')
      state.tabs.code.classList.toggle('is-active', view === 'code')
    }
    if (state.download !== undefined) {
      state.download.hidden = !done || state.kind === 'html' || plain
      state.download.textContent = strings.download
      const items = state.downloadMenu?.querySelectorAll<HTMLButtonElement>('.drc-menu-item') ?? []
      if (items[0] !== undefined) items[0].textContent = strings.downloadSvg
      if (items[1] !== undefined) items[1].textContent = strings.downloadPng
    }
    state.zoom.hidden = !done || state.kind === 'html' || plain
    state.zoom.textContent = strings.zoom
    state.terminal.hidden = !done
    state.terminal.textContent = strings.terminal
  }

  const scheduleRender = (state: BlockState, delay: number): void => {
    if (state.timer !== undefined) window.clearTimeout(state.timer)
    state.timer = window.setTimeout(() => {
      state.timer = undefined
      void renderBlock(state)
    }, delay)
  }

  const clearRendered = (state: BlockState): void => {
    state.html?.unmount()
    state.html = undefined
    state.body.replaceChildren()
  }

  const renderBlock = async (state: BlockState): Promise<void> => {
    if (!state.container.isConnected) return
    if (state.kind === 'plain') return
    if (state.state === 'rendering') {
      scheduleRender(state, RENDER_DEBOUNCE_MS)
      return
    }
    if (state.source.length > MAX_SOURCE_BYTES) {
      state.state = 'error'
      state.container.dataset.state = 'error'
      setView(state, 'code')
      setNote(state, strings.tooLarge)
      health.kinds[state.kind].failed += 1
      health.failed += 1
      return
    }
    const sourceAtStart = state.source
    state.state = 'rendering'
    state.container.dataset.state = 'rendering'
    if (health.chunk !== 'ready' && state.kind !== 'html') setNote(state, strings.rendering)
    try {
      if (state.kind === 'html') {
        if (state.source !== sourceAtStart) return rescheduleNewer(state, sourceAtStart)
        state.html?.unmount()
        state.html = createHtmlPreview(strings)
        state.html.mount(state.body, sourceAtStart)
        finishState(state, sourceAtStart)
        health.htmlPreview = document.querySelectorAll('[data-dsh-rich-html-frame]').length
        return
      }
      const api = await ensureChunk()
      const done = await serialize(async () => {
        if (state.source !== sourceAtStart) return false
        if (state.kind === 'mermaid') {
          const variables: MermaidThemeVariables = themeVariablesFor(state.host, probe)
          state.body.innerHTML = await api.renderMermaid(sourceAtStart, variables)
        } else {
          const clean = api.sanitizeSvg(sourceAtStart)
          if (clean === '' || !/<svg[\s>]/.test(clean)) throw new Error('svg not valid after sanitize')
          state.body.innerHTML = clean
        }
        return true
      })
      if (!done || state.source !== sourceAtStart) return rescheduleNewer(state, sourceAtStart)
      finishState(state, sourceAtStart)
    } catch (error) {
      const message = summarize(error)
      health.lastError = message
      const stillGrowing = Date.now() - state.changedAt < SETTLE_MS
      if (stillGrowing && health.chunk !== 'failed') {
        state.state = 'pending'
        state.container.dataset.state = 'pending'
        setNote(state, undefined)
        scheduleRender(state, RENDER_DEBOUNCE_MS * 2)
        return
      }
      if (health.chunk === 'failed' && chunkFailures <= CHUNK_RETRY_DELAYS_MS.length) {
        const delay = CHUNK_RETRY_DELAYS_MS[Math.min(chunkFailures - 1, CHUNK_RETRY_DELAYS_MS.length - 1)] ?? 5_000
        state.state = 'pending'
        state.container.dataset.state = 'pending'
        setNote(state, strings.chunkRetrying)
        window.setTimeout(() => {
          if (!state.container.isConnected) return
          setNote(state, undefined)
          scheduleRender(state, 0)
        }, delay)
        return
      }
      state.state = 'error'
      state.container.dataset.state = 'error'
      health.kinds[state.kind].failed += 1
      health.failed += 1
      setView(state, 'code')
      setNote(state, `${state.kind === 'svg' ? strings.svgFailed : strings.renderFailed}\n${message}`)
    }
  }

  const rescheduleNewer = (state: BlockState, sourceAtStart: string): void => {
    void sourceAtStart
    clearRendered(state)
    state.state = 'pending'
    state.container.dataset.state = 'pending'
    scheduleRender(state, RENDER_DEBOUNCE_MS)
  }

  const finishState = (state: BlockState, sourceAtStart: string): void => {
    void sourceAtStart
    state.state = 'done'
    state.container.dataset.state = 'done'
    setNote(state, undefined)
    setView(state, state.view)
    syncVisibility(state)
    health.lastLatencyMs = Math.max(0, Math.round(Date.now() - state.changedAt))
    if (state.kind !== 'plain') health.kinds[state.kind].done += 1
    health.rendered += 1
  }

  const attach = (host: HTMLElement, kind: ContentKind, source: string): void => {
    const container = document.createElement('div')
    container.setAttribute(OWN_ATTR, '')
    container.dataset.kind = kind
    container.dataset.state = 'pending'
    container.dataset.view = 'chart'
    container.dataset.show = 'blank'

    const header = document.createElement('div')
    header.className = 'drc-header'
    const tabs = document.createElement('div')
    tabs.className = 'drc-tabs'
    const tabChart = document.createElement('button')
    tabChart.type = 'button'
    tabChart.className = 'drc-tab is-active'
    tabChart.dataset.action = 'view-chart'
    tabChart.textContent = strings.chart
    const tabCode = document.createElement('button')
    tabCode.type = 'button'
    tabCode.className = 'drc-tab'
    tabCode.dataset.action = 'view-code'
    tabCode.textContent = strings.code
    tabs.append(tabChart, tabCode)

    const actions = document.createElement('div')
    actions.className = 'drc-actions'
    const zoom = document.createElement('button')
    zoom.type = 'button'
    zoom.className = 'drc-btn'
    zoom.dataset.action = 'zoom'
    zoom.textContent = strings.zoom
    zoom.hidden = true
    const terminal = document.createElement('button')
    terminal.type = 'button'
    terminal.className = 'drc-btn'
    terminal.dataset.action = 'terminal'
    terminal.textContent = strings.terminal
    terminal.title = strings.terminalHint
    terminal.hidden = true
    const download = document.createElement('button')
    download.type = 'button'
    download.className = 'drc-btn'
    download.dataset.action = 'download'
    download.textContent = strings.download
    download.hidden = true
    const downloadMenu = document.createElement('div')
    downloadMenu.className = 'drc-download-menu'
    downloadMenu.hidden = true
    const downloadSvgBtn = document.createElement('button')
    downloadSvgBtn.type = 'button'
    downloadSvgBtn.className = 'drc-menu-item'
    downloadSvgBtn.dataset.action = 'download-svg'
    downloadSvgBtn.textContent = strings.downloadSvg
    const downloadPngBtn = document.createElement('button')
    downloadPngBtn.type = 'button'
    downloadPngBtn.className = 'drc-menu-item'
    downloadPngBtn.dataset.action = 'download-png'
    downloadPngBtn.textContent = strings.downloadPng
    downloadMenu.append(downloadSvgBtn, downloadPngBtn)
    const downloadWrap = document.createElement('div')
    downloadWrap.className = 'drc-download-wrap'
    downloadWrap.append(download, downloadMenu)
    actions.append(zoom, terminal, downloadWrap)
    header.append(tabs, actions)

    const body = document.createElement('div')
    body.className = kind === 'html' ? 'drc-frame-zone' : 'drc-body'
    body.title = strings.zoomHint
    const note = document.createElement('div')
    note.className = 'drc-note'
    note.hidden = true
    container.append(header, body, note)
    const content = host.querySelector<HTMLElement>('[data-code-block-content]')
    if (content !== null && content.parentElement !== null) content.parentElement.insertBefore(container, content)
    else host.appendChild(container)

    const state: BlockState = {
      host,
      container,
      body,
      note,
      tabs: { chart: tabChart, code: tabCode },
      download,
      downloadMenu,
      view: 'chart',
      terminal,
      zoom,
      source,
      hash: sourceHash(source),
      kind,
      state: 'pending',
      changedAt: Date.now(),
      timer: undefined,
      html: undefined,
    }
    states.set(container, state)
    health.kinds[kind].hit += 1
    setView(state, 'chart')
    container.addEventListener('click', (event) => onClick(state, event))
    prefetchChunk()
    scheduleRender(state, RENDER_DEBOUNCE_MS)
  }

  const saveBlob = (blob: Blob, filename: string): void => {
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.style.display = 'none'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 2_000)
  }
  const svgMarkupOf = (state: BlockState): string | undefined => {
    const svg = state.body.querySelector('svg')
    if (svg === null) return undefined
    if (!svg.getAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    return svg.outerHTML
  }
  const fileStamp = (): string => new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)

  const downloadSvg = (state: BlockState): void => {
    const markup = svgMarkupOf(state)
    if (markup === undefined) { setNote(state, strings.downloadFailed); return }
    saveBlob(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }), `${state.kind}-${fileStamp()}.svg`)
  }

  const downloadPng = (state: BlockState): void => {
    const markup = svgMarkupOf(state)
    const svgEl = state.body.querySelector('svg') as SVGSVGElement | null
    if (markup === undefined || svgEl === null) { setNote(state, strings.downloadFailed); return }
    const box = svgEl.viewBox.baseVal
    const rect = svgEl.getBoundingClientRect()
    const width = box.width > 0 ? box.width : (rect.width > 0 ? rect.width : 800)
    const height = box.height > 0 ? box.height : (rect.height > 0 ? rect.height : 600)
    const scale = 2
    const img = new Image()
    const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }))
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(width * scale))
        canvas.height = Math.max(1, Math.round(height * scale))
        const context = canvas.getContext('2d')
        if (context === null) throw new Error('canvas unavailable')
        context.scale(scale, scale)
        context.drawImage(img, 0, 0, width, height)
        canvas.toBlob((blob) => {
          if (blob !== null) saveBlob(blob, `${state.kind}-${fileStamp()}.png`)
          else setNote(state, strings.downloadFailed)
        }, 'image/png')
      } catch (error) {
        setNote(state, strings.downloadFailed + summarize(error))
      }
      URL.revokeObjectURL(url)
    }
    img.onerror = () => {
      setNote(state, strings.downloadFailed)
      URL.revokeObjectURL(url)
    }
    img.src = url
  }

  const openTerminal = (state: BlockState): void => {
    if (!terminalReady()) {
      setNote(state, strings.terminalUnavailable)
      return
    }
    const service = (typeof ctx?.get === 'function' ? ctx.get('sidebarRight') : undefined) as SidebarRightLike | undefined
    const target = typeof service?.commandTarget === 'function' ? service.commandTarget(state.container) : undefined
    if (target === undefined) {
      setNote(state, strings.terminalNoSession)
      return
    }
    try {
      service?.openTabFromTarget?.('terminal', target)
    } catch (error) {
      setNote(state, strings.terminalFailed + summarize(error))
    }
  }

  const attachPlain = (host: HTMLElement): void => {
    const container = document.createElement('div')
    container.setAttribute(OWN_ATTR, '')
    container.dataset.kind = 'plain'
    container.dataset.state = 'done'
    container.dataset.view = 'chart'
    container.dataset.show = 'content'

    const bar = document.createElement('div')
    bar.className = 'drc-bar'
    const terminal = document.createElement('button')
    terminal.type = 'button'
    terminal.className = 'drc-btn'
    terminal.dataset.action = 'terminal'
    terminal.textContent = strings.terminal
    terminal.title = strings.terminalHint
    const dummyZoom = document.createElement('button')
    dummyZoom.hidden = true
    bar.append(terminal)

    const body = document.createElement('div')
    body.className = 'drc-body'
    const note = document.createElement('div')
    note.className = 'drc-note'
    note.hidden = true
    container.append(bar, body, note)
    host.appendChild(container)

    const state: BlockState = {
      host,
      container,
      body,
      note,
      tabs: undefined,
      download: undefined,
      downloadMenu: undefined,
      view: 'chart',
      terminal,
      zoom: dummyZoom,
      source: '',
      hash: '',
      kind: 'plain',
      state: 'done',
      changedAt: Date.now(),
      timer: undefined,
      html: undefined,
    }
    states.set(container, state)
    setView(state, 'chart')
    container.addEventListener('click', (event) => onClick(state, event))
  }

  const onClick = (state: BlockState, event: Event): void => {
    const target = event.target as Element | null
    const action = target?.closest<HTMLElement>('[data-action]')?.dataset.action
    if (state.downloadMenu !== undefined) state.downloadMenu.hidden = true
    if (action === 'view-chart') { setView(state, 'chart'); return }
    if (action === 'view-code') { setView(state, 'code'); return }
    if (action === 'download') {
      if (state.downloadMenu !== undefined) state.downloadMenu.hidden = !state.downloadMenu.hidden
      return
    }
    if (action === 'download-svg') { downloadSvg(state); return }
    if (action === 'download-png') { downloadPng(state); return }
    if (action === 'zoom') {
      if (state.state === 'done' && state.kind !== 'html') {
        previewOwner = state
        lightbox.open(state.body.innerHTML)
      }
      return
    }
    if (action === 'terminal') { openTerminal(state); return }
    if (state.kind !== 'html' && state.state === 'done' && target?.closest('svg') !== null) {
      previewOwner = state
      lightbox.open(state.body.innerHTML)
    }
  }

  const detach = (state: BlockState): void => {
    if (state.timer !== undefined) window.clearTimeout(state.timer)
    if (previewOwner === state) {
      previewOwner = undefined
      lightbox.close()
    }
    state.html?.unmount()
    state.html = undefined
    state.container.remove()
    states.delete(state.container)
    health.htmlPreview = document.querySelectorAll('[data-dsh-rich-html-frame]').length
    health.plainTerminal = document.querySelectorAll(`[${OWN_ATTR}][data-kind="plain"]`).length
    health.terminal = terminalReady()
  }

  const scan = (): void => {
    const blocks = Array.from(document.querySelectorAll<HTMLElement>(BLOCK_SELECTOR))
    health.blocks = blocks.length
    health.hook = blocks.length > 0 ? 'ok' : 'missing'
    document.documentElement.dataset.dshRichContentHook = health.hook

    for (const host of blocks) {
      const own = host.querySelector<HTMLElement>(`:scope > [${OWN_ATTR}]`)
      const hit = classify(host)
      if (hit === undefined) {
        if (!terminalReady()) {
          if (own !== null) {
            const stale = states.get(own)
            if (stale !== undefined) detach(stale)
          }
          continue
        }
        if (own === null) {
          attachPlain(host)
          continue
        }
        const plainState = states.get(own)
        if (plainState !== undefined && plainState.kind !== 'plain') detach(plainState)
        continue
      }
      if (own === null) {
        attach(host, hit.kind, hit.source)
        continue
      }
      const state = states.get(own)
      if (state === undefined) continue
      if (state.kind === 'plain') {
        detach(state)
        attach(host, hit.kind, hit.source)
        continue
      }
      const hash = sourceHash(hit.source)
      if (hash === state.hash && state.kind === hit.kind) continue
      if (state.kind !== hit.kind) {
        detach(state)
        attach(host, hit.kind, hit.source)
        continue
      }
      state.source = hit.source
      state.hash = hash
      state.changedAt = Date.now()
      if (state.state !== 'rendering') scheduleRender(state, RENDER_DEBOUNCE_MS)
    }

    for (const state of Array.from(states.values())) {
      if (!state.container.isConnected) detach(state)
    }
    health.candidates = states.size
    health.plainTerminal = document.querySelectorAll(`[${OWN_ATTR}][data-kind="plain"]`).length
    health.terminal = terminalReady()
  }

  const scheduleScan = (): void => {
    if (scanTimer !== undefined) window.clearTimeout(scanTimer)
    scanTimer = window.setTimeout(() => {
      scanTimer = undefined
      scan()
    }, SCAN_DEBOUNCE_MS)
  }

  const rerenderAll = (): void => {
    for (const state of states.values()) {
      if (state.state === 'done' && state.kind !== 'html' && state.kind !== 'plain') scheduleRender(state, 0)
      else if (state.state === 'error' && health.chunk === 'ready' && state.kind !== 'html') {
        state.state = 'pending'
        scheduleRender(state, 0)
      }
    }
  }

  const domObserver = new MutationObserver(() => scheduleScan())
  domObserver.observe(document.body, { childList: true, subtree: true, characterData: true })

  const themeObserver = new MutationObserver(() => {
    if (themeTimer !== undefined) window.clearTimeout(themeTimer)
    themeTimer = window.setTimeout(() => {
      themeTimer = undefined
      rerenderAll()
    }, 350)
  })
  const themeOptions: MutationObserverInit = { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'lang'] }
  themeObserver.observe(document.documentElement, themeOptions)
  if (document.body !== null) themeObserver.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] })

  const themeOff = ctx?.on?.('theme/change', rerenderAll)
  const languageObserver = new MutationObserver(() => {
    strings = resolveStrings()
    for (const state of states.values()) setView(state, state.view)
    rerenderAll()
  })
  languageObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })

  scheduleScan()
  window.setTimeout(scheduleScan, 1_200)

  const dispose = (): void => {
    if (scanTimer !== undefined) window.clearTimeout(scanTimer)
    if (themeTimer !== undefined) window.clearTimeout(themeTimer)
    domObserver.disconnect()
    themeObserver.disconnect()
    languageObserver.disconnect()
    if (typeof themeOff === 'function') themeOff()
    for (const state of Array.from(states.values())) detach(state)
    lightbox.dispose()
    removeStyles()
    probe.dispose()
    if (window.__dshRichContentRender === health) delete window.__dshRichContentRender
    delete document.documentElement.dataset.dshRichContentHook
  }

  if (typeof ctx?.effect === 'function') ctx.effect(() => dispose)
}

function summarize(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.split('\n').slice(0, 4).join(' ').trim()
}