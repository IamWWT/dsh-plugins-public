import { dirOf } from './path.ts'
import type { Doc, LinkRef, VaultIndex } from './types.ts'

export interface DirNode {
  dir: string
  docs: Doc[]
  children: DirNode[]
  total: number
}

interface RawNode {
  direct: Doc[]
  kids: Map<string, RawNode>
}

function emptyNode(): RawNode {
  return { direct: [], kids: new Map() }
}

export function listTree(index: VaultIndex, opts: { dir?: string; depth?: number } = {}): DirNode {
  const base = (opts.dir ?? '').replace(/^\/+|\/+$/g, '')
  const depth = Math.max(0, opts.depth ?? 1)
  const root = emptyNode()

  for (const doc of index.docs) {
    if (base && doc.id !== base && !doc.id.startsWith(`${base}/`)) continue
    const relId = base ? doc.id.slice(base.length + 1) : doc.id
    if (!relId) continue
    const segs = relId.split('/')
    segs.pop()
    let node = root
    let trail = base
    for (const seg of segs) {
      trail = trail ? `${trail}/${seg}` : seg
      let kid = node.kids.get(seg)
      if (!kid) {
        kid = emptyNode()
        node.kids.set(seg, kid)
      }
      node = kid
    }
    node.direct.push(doc)
  }

  const count = (n: RawNode): number =>
    n.direct.length + [...n.kids.values()].reduce((sum, k) => sum + count(k), 0)

  const toNode = (n: RawNode, dir: string, left: number): DirNode => ({
    dir,
    docs: n.direct.slice().sort((a, b) => a.id.localeCompare(b.id)),
    children:
      left > 0
        ? [...n.kids.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([name, kid]) => toNode(kid, dir ? `${dir}/${name}` : name, left - 1))
        : [],
    total: count(n),
  })

  return toNode(root, base, depth)
}

export function flatList(
  index: VaultIndex,
  opts: { dir?: string; limit?: number } = {},
): Doc[] {
  const base = (opts.dir ?? '').replace(/^\/+|\/+$/g, '')
  const out = index.docs
    .filter((d) => !base || d.id === base || d.id.startsWith(`${base}/`))
    .sort((a, b) => a.id.localeCompare(b.id))
  return opts.limit ? out.slice(0, opts.limit) : out
}

export interface LinkView {
  id: string
  inbound: LinkRef[]
  outbound: LinkRef[]
  broken: LinkRef[]
}

export function linksOf(index: VaultIndex, id: string): LinkView {
  const outbound = index.outbound.get(id) ?? []
  return {
    id,
    inbound: index.inbound.get(id) ?? [],
    outbound,
    broken: outbound.filter((r) => !r.to),
  }
}

export function brokenLinks(index: VaultIndex, dir?: string): LinkRef[] {
  const base = (dir ?? '').replace(/^\/+|\/+$/g, '')
  return index.unresolved.filter((r) => !base || r.from === base || r.from.startsWith(`${base}/`))
}

export function parentOf(id: string): string {
  return dirOf(id)
}
