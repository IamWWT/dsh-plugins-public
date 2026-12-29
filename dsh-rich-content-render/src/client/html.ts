import type { Strings } from './strings.ts'

const SCRIPT_MARK = /<script\b[\s>]/i
const EVENT_ATTR_MARK = /\son[a-z]+\s*=/i
const JS_URL_MARK = /\bjavascript\s*:/i

export interface HtmlPreview {
  mount(host: HTMLElement, source: string): void
  unmount(): void
}

export function sandboxFor(source: string): 'allow-scripts' | '' {
  return SCRIPT_MARK.test(source) || EVENT_ATTR_MARK.test(source) || JS_URL_MARK.test(source) ? 'allow-scripts' : ''
}

let previewSequence = 0

export function createHtmlPreview(strings: Strings): HtmlPreview {
  const name = `dsh-rich-content-html-${++previewSequence}`
  let frame: HTMLIFrameElement | undefined

  return {
    mount(host: HTMLElement, source: string): void {
      if (frame !== undefined && frame.parentElement === host) {
        frame.remove()
      }
      const iframe = document.createElement('iframe')
      iframe.name = name
      iframe.setAttribute('data-dsh-rich-html-frame', '')
      iframe.setAttribute('sandbox', sandboxFor(source))
      iframe.srcdoc = source
      iframe.title = strings.htmlPreviewTitle
      frame = iframe
      host.appendChild(iframe)
    },
    unmount(): void {
      if (frame === undefined) return
      frame.remove()
      frame = undefined
    },
  }
}