
export const MERMAID_KEYWORDS = [
  'graph',
  'flowchart',
  'sequenceDiagram',
  'classDiagram',
  'classDiagram-v2',
  'stateDiagram',
  'stateDiagram-v2',
  'erDiagram',
  'journey',
  'gantt',
  'pie',
  'quadrantChart',
  'requirementDiagram',
  'gitGraph',
  'C4Context',
  'C4Container',
  'C4Component',
  'C4Dynamic',
  'C4Deployment',
  'mindmap',
  'timeline',
  'sankey-beta',
  'xychart-beta',
  'block-beta',
  'packet-beta',
  'architecture-beta',
  'kanban',
  'radar-beta',
  'treemap-beta',
] as const

const KEYWORD_LINE = new RegExp(`^(?:${MERMAID_KEYWORDS.map(keyword => keyword.replace(/-/g, '\\-')).join('|')})(?=[\\s;{(]|$)`)

const LOOKAHEAD_LINES = 6

export type ContentKind = 'mermaid' | 'svg' | 'html'

const KIND_BY_LANG: Record<string, ContentKind> = {
  mermaid: 'mermaid',
  mmd: 'mermaid',
  svg: 'svg',
  html: 'html',
  htm: 'html',
}

export function looksLikeMermaid(source: string): boolean {
  const lines = source.split('\n')
  let inspected = 0
  for (const raw of lines) {
    const line = raw.trim()
    if (line === '' || line.startsWith('%%')) continue
    inspected += 1
    if (inspected > LOOKAHEAD_LINES) return false
    return KEYWORD_LINE.test(line)
  }
  return false
}

export function looksLikeSvg(source: string): boolean {
  const trimmed = source.trim()
  if (!/^<svg(?=[\s>])/.test(trimmed)) return false
  return /<\/svg\s*>/.test(trimmed)
}

export function looksLikeHtml(source: string): boolean {
  const trimmed = source.trim()
  return /^<!doctype\s+html(?=[\s>])/i.test(trimmed)
    || /^<html[\s>]/.test(trimmed)
}

export function langOf(block: Element): string | undefined {
  const banner = block.querySelector<HTMLElement>('[data-text-interaction-exclude]')
  const lang = banner?.textContent?.trim()
  return lang === undefined || lang === '' ? undefined : lang.toLowerCase()
}

export function sourceOf(block: Element): string | undefined {
  const content = block.querySelector('[data-code-block-content]')
  const text = content?.textContent ?? ''
  if (text.trim() === '') return undefined
  return text.replace(/\n+$/, '')
}

export function classify(block: Element): { kind: ContentKind; source: string } | undefined {
  const source = sourceOf(block)
  if (source === undefined) return undefined
  const lang = langOf(block)
  if (lang !== undefined) {
    const kind = KIND_BY_LANG[lang]
    if (kind !== undefined) return { kind, source }
    return undefined
  }
  if (looksLikeMermaid(source)) return { kind: 'mermaid', source }
  if (looksLikeSvg(source)) return { kind: 'svg', source }
  if (looksLikeHtml(source)) return { kind: 'html', source }
  return undefined
}

export function sourceHash(source: string): string {
  return `${source.length}:${source.length <= 64 ? source : `${source.slice(0, 32)}|${source.slice(-32)}`}`
}