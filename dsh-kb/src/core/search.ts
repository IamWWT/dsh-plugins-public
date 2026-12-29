import { pickTags } from './frontmatter.ts'
import { dirOf, topDir } from './path.ts'
import type { ScoreBreakdown, SearchHit, SearchOptions, VaultIndex } from './types.ts'

export const LOCAL_WEIGHTS = { title: 12, path: 6, tag: 5, type: 4, body: 1, exact: 20 } as const

export function flattenBody(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_`>|-]{2,}/g, ' ')
    .replace(/\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function snippet(body: string, tokens: string[]): string {
  const flat = flattenBody(body)
  const lower = flat.toLowerCase()
  let at = -1
  for (const t of tokens) {
    at = lower.indexOf(t)
    if (at >= 0) break
  }
  if (at < 0) return flat.slice(0, 120)
  const start = Math.max(0, at - 50)
  const end = Math.min(flat.length, at + 90)
  return `${start > 0 ? '…' : ''}${flat.slice(start, end)}${end < flat.length ? '…' : ''}`
}

export function searchVault(index: VaultIndex, opts: SearchOptions): SearchHit[] {
  const limit = Math.max(1, opts.limit ?? 20)
  const raw = opts.query.trim()
  const tokens = raw
    ? [...new Set([raw.toLowerCase(), ...raw.toLowerCase().split(/\s+/).filter(Boolean)])]
    : []
  const dirPrefix = opts.dir ? opts.dir.replace(/\/+$/, '') : ''
  const hits: Array<SearchHit & { mtime: number }> = []

  for (const doc of index.docs) {
    if (dirPrefix && doc.id !== dirPrefix && !doc.id.startsWith(`${dirPrefix}/`)) continue
    if (opts.type && (doc.meta.type ?? '').toLowerCase() !== opts.type.toLowerCase()) continue
    if (opts.status && (doc.meta.status ?? '').toLowerCase() !== opts.status.toLowerCase()) continue
    if (opts.tag) {
      const tags = pickTags(doc.meta).map((t) => t.toLowerCase())
      if (!tags.includes(opts.tag.replace(/^#/, '').toLowerCase())) continue
    }

    const title = doc.title.toLowerCase()
    const id = doc.id.toLowerCase()
    const body = doc.body.toLowerCase()
    const tags = pickTags(doc.meta).join(' ').toLowerCase()
    const kind = (doc.meta.type ?? '').toLowerCase()
    const parts: ScoreBreakdown = { title: 0, path: 0, tag: 0, type: 0, body: 0, exact: 0 }

    if (tokens.length === 0) {
      parts.exact = 1
    } else {
      let matchedAll = true
      for (const t of tokens) {
        const inTitle = title.includes(t)
        const inPath = id.includes(t)
        const inTags = tags.includes(t)
        const inType = kind.includes(t)
        const inBody = body.includes(t)
        if (!(inTitle || inPath || inTags || inType || inBody)) matchedAll = false
        if (inTitle) parts.title! += LOCAL_WEIGHTS.title
        if (inPath) parts.path! += LOCAL_WEIGHTS.path
        if (inTags) parts.tag! += LOCAL_WEIGHTS.tag
        if (inType) parts.type! += LOCAL_WEIGHTS.type
        if (inBody) parts.body! += LOCAL_WEIGHTS.body
      }
      if (!matchedAll) continue
      if (title === raw.toLowerCase()) parts.exact = LOCAL_WEIGHTS.exact
    }

    const score = Object.values(parts).reduce((n, v) => n + v, 0)
    hits.push({
      id: doc.id,
      title: doc.title,
      type: doc.meta.type ?? '',
      dir: topDir(doc.id) || dirOf(doc.id),
      score,
      snippet: tokens.length ? snippet(doc.body, tokens) : flattenBody(doc.body).slice(0, 100),
      path: doc.rel,
      breakdown: parts,
      mtime: doc.mtimeMs,
    })
  }

  hits.sort((a, b) => (b.score === a.score ? b.mtime - a.mtime : b.score - a.score))
  return hits.slice(0, limit).map(({ mtime: _m, ...h }) => h)
}
