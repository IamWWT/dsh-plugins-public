import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { parseFrontmatter, pickTitle } from './frontmatter.ts'
import { DOC_EXT, toId, toRel, walkFiles } from './path.ts'
import type { Doc, DocExt, LinkRef, VaultIndex } from './types.ts'

const WIKI_LINK = /!?\[\[([^\]\n]+?)\]\]/g
const MD_LINK = /\[[^\]]*\]\(([^)\s]+)\)/g

export function stripFences(text: string): string {
  return text.replace(/```[\s\S]*?```/g, '').replace(/~~~[\s\S]*?~~~/g, '')
}

export function normalizeTarget(raw: string): string {
  return raw
    .replace(/\\\|/g, '|')
    .split('|')[0]
    .split('#')[0]
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(DOC_EXT, '')
}

export function resolveTarget(
  target: string,
  byId: Map<string, Doc>,
  byBase: Map<string, Doc[]>,
): Doc | null {
  const exact = byId.get(target)
  if (exact) return exact
  const lower = byId.get(target.toLowerCase())
  if (lower) return lower
  const base = target.includes('/') ? target.slice(target.lastIndexOf('/') + 1) : target
  const cands = byBase.get(base) ?? byBase.get(base.toLowerCase()) ?? []
  return cands.length === 1 ? cands[0] : null
}

export function buildIndex(root: string): VaultIndex {
  const docs: Doc[] = []
  const byId = new Map<string, Doc>()
  const byBase = new Map<string, Doc[]>()
  let md = 0
  let html = 0

  for (const abs of walkFiles(root)) {
    if (!DOC_EXT.test(abs)) continue
    const rel = toRel(root, abs)
    const id = toId(rel)
    const ext: DocExt = /\.html$/i.test(rel) ? 'html' : 'md'
    const stat = statSync(abs)
    let text = ''
    let meta: Record<string, string> | null = null
    let body = ''
    let fmMalformed = false
    if (ext === 'md') {
      text = readFileSync(abs, 'utf8')
      const fm = parseFrontmatter(text)
      meta = fm.meta
      body = fm.body
      fmMalformed = fm.malformed
    }
    const base = path.basename(id)
    const doc: Doc = {
      id,
      path: abs,
      rel,
      ext,
      title: pickTitle(meta, body, base),
      meta: meta ?? {},
      body,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      fmMalformed,
    }
    docs.push(doc)
    byId.set(id, doc)
    byId.set(id.toLowerCase(), doc)
    const list = byBase.get(base)
    if (list) list.push(doc)
    else byBase.set(base, [doc])
    if (ext === 'md') md++
    else html++
  }
  for (const [base, list] of [...byBase]) {
    const lower = base.toLowerCase()
    if (lower !== base && !byBase.has(lower)) byBase.set(lower, list)
  }

  const inbound = new Map<string, LinkRef[]>()
  const outbound = new Map<string, LinkRef[]>()
  const unresolved: LinkRef[] = []
  let linkCount = 0

  for (const doc of docs) {
    if (doc.ext !== 'md') continue
    const scan = stripFences(doc.body)
    const out: LinkRef[] = []
    const push = (ref: LinkRef) => {
      out.push(ref)
      linkCount++
      if (!ref.to) {
        unresolved.push(ref)
        return
      }
      const bucket = inbound.get(ref.to)
      if (bucket) bucket.push(ref)
      else inbound.set(ref.to, [ref])
    }

    for (const m of scan.matchAll(WIKI_LINK)) {
      const target = normalizeTarget(m[1])
      if (!target || target.includes(':')) continue
      const hit = resolveTarget(target, byId, byBase)
      push({ from: doc.id, raw: m[1].trim(), kind: 'wiki', to: hit?.id ?? null })
    }

    for (const m of scan.matchAll(MD_LINK)) {
      const href = m[1]
      if (/^(https?:|mailto:|tel:|#|data:)/i.test(href)) continue
      const clean = decodeURIComponent(href.split('#')[0].split('?')[0])
      if (!DOC_EXT.test(clean)) continue
      const abs = path.resolve(path.dirname(doc.path), clean)
      const target = toId(toRel(root, abs))
      const hit = byId.get(target) ?? null
      push({ from: doc.id, raw: href, kind: 'md', to: hit?.id ?? null })
    }

    if (out.length) outbound.set(doc.id, out)
  }

  return { root, docs, byId, byBase, inbound, outbound, unresolved, counts: { md, html }, builtAt: Date.now() }
}

export function getDoc(index: VaultIndex, input: string): Doc {
  const target = normalizeTarget(input)
  const doc = index.byId.get(target) ?? index.byId.get(target.toLowerCase())
  if (doc) return doc
  const base = target.includes('/') ? target.slice(target.lastIndexOf('/') + 1) : target
  const cands = index.byBase.get(base) ?? index.byBase.get(base.toLowerCase()) ?? []
  if (cands.length === 1) return cands[0]
  if (cands.length > 1) {
    throw new Error(
      `id 有歧义：${input} 命中 ${cands.length} 篇，请写全路径：\n` +
        cands.map((d) => `  ${d.id}`).join('\n'),
    )
  }
  throw new Error(`找不到：${input}\n先用 kb list 或 kb search 确认 id（id = 相对路径去扩展名）。`)
}
