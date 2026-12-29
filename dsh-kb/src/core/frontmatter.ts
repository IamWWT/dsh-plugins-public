export interface FrontmatterResult {
  meta: Record<string, string> | null
  body: string
  malformed: boolean
}

export function parseFrontmatter(text: string): FrontmatterResult {
  if (!text.startsWith('---')) return { meta: null, body: text, malformed: false }
  const close = /^---[ \t]*$/m
  const head = text.slice(3)
  const m = close.exec(head)
  if (!m) return { meta: null, body: text, malformed: true }
  const block = head.slice(0, m.index)
  const body = head.slice(m.index + m[0].length).replace(/^\r?\n/, '')
  const meta: Record<string, string> = {}
  for (const line of block.split(/\r?\n/)) {
    if (!line || /^\s/.test(line) || line.trimStart().startsWith('#')) continue
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)
    if (!kv) continue
    let value = kv[2].trim()
    value = value.replace(/^["']|["']$/g, '')
    if (value.startsWith('[') && value.endsWith(']')) {
      value = value.slice(1, -1).split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean).join(',')
    }
    if (value === '' || value === '~' || value === 'null') continue
    meta[kv[1]] = value
  }
  return { meta, body, malformed: false }
}

export function pickTitle(meta: Record<string, string> | null, body: string, fallback: string): string {
  const t = meta?.title?.trim()
  if (t) return t
  const h = /^#[ \t]+(.+)$/m.exec(body)
  if (h) return h[1].trim()
  return fallback
}

export function frontmatterBlock(text: string): string {
  if (!text.startsWith('---')) return ''
  const head = text.slice(3)
  const m = /^---[ \t]*$/m.exec(head)
  if (!m) return ''
  return `---${head.slice(0, m.index + m[0].length)}`
}

export function pickTags(meta: Record<string, string> | null): string[] {
  const raw = meta?.tags || meta?.tag || ''
  return raw.split(',').map((s) => s.trim().replace(/^#/, '')).filter(Boolean)
}
