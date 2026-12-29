import type { Strings } from './strings.ts'

const MIN_SCALE = 0.2
const MAX_SCALE = 24
const WHEEL_ZOOM_STEP = 0.0016

export interface Lightbox {
  open(markup: string): void
  setSource(markup: string): void
  close(): void
  readonly opened: boolean
  readonly scale: number
  dispose(): void
}

export function createLightbox(strings: Strings, report: (opened: boolean, scale: number) => void): Lightbox {
  const root = document.createElement('div')
  root.className = 'drc-lb'
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-label', strings.lbTitle)
  root.hidden = true

  const close = document.createElement('button')
  close.type = 'button'
  close.className = 'drc-lb-close'
  close.dataset.lbAction = 'close'
  close.setAttribute('aria-label', strings.close)
  close.textContent = '×'

  const stage = document.createElement('div')
  stage.className = 'drc-lb-stage'
  const canvas = document.createElement('div')
  canvas.className = 'drc-lb-canvas'
  stage.append(canvas)

  const hint = document.createElement('div')
  hint.className = 'drc-lb-hint'
  hint.textContent = strings.lbHint

  root.append(stage, close, hint)
  document.body.appendChild(root)

  let scale = 1
  let x = 0
  let y = 0
  let dragging: { id: number; lastX: number; lastY: number; moved: boolean } | undefined
  let restoreFocus: Element | undefined

  const applyTransform = (): void => {
    canvas.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) scale(${scale.toFixed(3)})`
    report(!root.hidden, scale)
  }

  const clampTranslate = (): void => {
    const rect = stage.getBoundingClientRect()
    const box = canvas.getBoundingClientRect()
    const limitX = Math.max(rect.width, box.width) / 2
    const limitY = Math.max(rect.height, box.height) / 2
    x = Math.min(limitX, Math.max(-limitX, x))
    y = Math.min(limitY, Math.max(-limitY, y))
  }

  const reset = (): void => {
    scale = 1
    x = 0
    y = 0
    canvas.style.willChange = ''
    applyTransform()
  }

  const zoomAt = (cursorX: number, cursorY: number, factor: number): void => {
    const rect = stage.getBoundingClientRect()
    const centerX = rect.left + rect.width / 2
    const centerY = rect.top + rect.height / 2
    const px = cursorX - centerX
    const py = cursorY - centerY
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor))
    if (next === scale) return
    const localX = (px - x) / scale
    const localY = (py - y) / scale
    scale = next
    x = px - localX * scale
    y = py - localY * scale
    clampTranslate()
    applyTransform()
  }

  const onWheel = (event: WheelEvent): void => {
    event.preventDefault()
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1
    zoomAt(event.clientX, event.clientY, Math.exp(-event.deltaY * unit * WHEEL_ZOOM_STEP))
  }

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return
    dragging = { id: event.pointerId, lastX: event.clientX, lastY: event.clientY, moved: false }
    canvas.style.willChange = 'transform'
    stage.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: PointerEvent): void => {
    if (dragging === undefined || dragging.id !== event.pointerId) return
    const dx = event.clientX - dragging.lastX
    const dy = event.clientY - dragging.lastY
    if (Math.abs(dx) + Math.abs(dy) > 2) dragging.moved = true
    dragging.lastX = event.clientX
    dragging.lastY = event.clientY
    x += dx
    y += dy
    clampTranslate()
    applyTransform()
  }

  const onPointerUp = (event: PointerEvent): void => {
    if (dragging === undefined || dragging.id !== event.pointerId) return
    dragging = undefined
    canvas.style.willChange = ''
    if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId)
  }

  const onDblClick = (): void => {
    reset()
  }

  const onCloseClick = (event: MouseEvent): void => {
    if ((event.target as Element | null)?.closest('[data-lb-action="close"]') === null) return
    doClose()
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (root.hidden) return
    if (event.key === 'Escape') {
      event.preventDefault()
      doClose()
      return
    }
    if (event.key === '+' || event.key === '=') zoomAt(0, 0, 1.25)
    else if (event.key === '-' || event.key === '_') zoomAt(0, 0, 0.8)
    else if (event.key === '0') reset()
    else if (event.key.startsWith('Arrow')) {
      const step = 40
      if (event.key === 'ArrowLeft') x += step
      if (event.key === 'ArrowRight') x -= step
      if (event.key === 'ArrowUp') y += step
      if (event.key === 'ArrowDown') y -= step
      clampTranslate()
      applyTransform()
    } else {
      return
    }
    event.preventDefault()
  }

  window.addEventListener('keydown', onKeyDown)
  stage.addEventListener('wheel', onWheel, { passive: false })
  stage.addEventListener('pointerdown', onPointerDown)
  stage.addEventListener('pointermove', onPointerMove)
  stage.addEventListener('pointerup', onPointerUp)
  stage.addEventListener('pointercancel', onPointerUp)
  stage.addEventListener('dblclick', onDblClick)
  root.addEventListener('click', onCloseClick)

  const doOpen = (markup: string): void => {
    restoreFocus = document.activeElement ?? undefined
    canvas.innerHTML = markup
    root.hidden = false
    reset()
    close.focus()
  }

  const doClose = (): void => {
    if (root.hidden) return
    root.hidden = true
    dragging = undefined
    canvas.innerHTML = ''
    reset()
    if (restoreFocus instanceof HTMLElement && restoreFocus.isConnected) restoreFocus.focus()
    restoreFocus = undefined
  }

  return {
    open: doOpen,
    setSource: (markup: string) => {
      if (root.hidden) return
      canvas.innerHTML = markup
    },
    close: doClose,
    get opened(): boolean {
      return !root.hidden
    },
    get scale(): number {
      return scale
    },
    dispose(): void {
      window.removeEventListener('keydown', onKeyDown)
      stage.removeEventListener('wheel', onWheel)
      stage.removeEventListener('pointerdown', onPointerDown)
      stage.removeEventListener('pointermove', onPointerMove)
      stage.removeEventListener('pointerup', onPointerUp)
      stage.removeEventListener('pointercancel', onPointerUp)
      stage.removeEventListener('dblclick', onDblClick)
      root.removeEventListener('click', onCloseClick)
      root.remove()
    },
  }
}
