import DOMPurify from 'dompurify'
import mermaid from 'mermaid'
import type { MermaidThemeVariables, RichContentChunkApi } from '../shared/rich-content.ts'

let sequence = 0

declare const __MERMAID_VERSION__: string

export const mermaidVersion: string = __MERMAID_VERSION__

function configure(variables: MermaidThemeVariables): void {
  const { nodePalette: _nodePalette, ...themeVariables } = variables
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    htmlLabels: false,
    suppressErrorRendering: true,
    theme: 'base',
    themeVariables,
    fontFamily: variables.fontFamily,
    maxTextSize: 100_000,
    maxEdges: 1_000,
  })
}

function colorNodes(svg: string, variables: MermaidThemeVariables): string {
  const palette = variables.nodePalette ?? []
  if (palette.length === 0 || typeof DOMParser === 'undefined' || typeof XMLSerializer === 'undefined') return svg
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  if (doc.querySelector('parsererror') !== null) return svg
  const nodes = doc.querySelectorAll('g.node, g.actor')
  if (nodes.length === 0) return svg
  nodes.forEach((node, index) => {
    const fill = palette[index % palette.length] as string
    node.querySelectorAll('rect, polygon, circle, ellipse').forEach((shape) => {
      const styled = shape as SVGElement & { style?: CSSStyleDeclaration }
      if (styled.style !== undefined) {
        styled.style.fill = fill
        styled.style.stroke = variables.nodeBorder
      }
    })
    node.querySelectorAll('text, tspan').forEach((label) => {
      const styled = label as SVGElement & { style?: CSSStyleDeclaration }
      if (styled.style !== undefined) styled.style.fill = variables.nodeTextColor
    })
  })
  return new XMLSerializer().serializeToString(doc.documentElement)
}

export async function renderMermaid(source: string, variables: MermaidThemeVariables): Promise<string> {
  configure(variables)
  sequence += 1
  const { svg } = await mermaid.render(`dsh-rich-content-${sequence}`, source)
  const clean = sanitizeSvg(svg)
  if (clean === '') throw new Error('sanitized svg is empty')
  return colorNodes(clean, variables)
}

export function sanitizeSvg(source: string): string {
  return DOMPurify.sanitize(source, { USE_PROFILES: { svg: true, svgFilters: true } })
}

export const version = mermaidVersion

export const api: RichContentChunkApi = { renderMermaid, sanitizeSvg, mermaidVersion }