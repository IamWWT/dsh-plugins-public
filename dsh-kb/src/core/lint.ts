import { readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { CONTRACT_DIRS, SKIP_DIRS, toRel } from './path.ts'
import type { Doc, LintItem, LintReport, VaultIndex } from './types.ts'

const LINK_EXEMPT = [/^04-周期\//, /^90-模板\//]
const ORPHAN_EXEMPT = [/^00-索引\//, /^04-周期\//, /^90-模板\//, /^03-收集箱\//, /(^|\/)README(\.md)?$/]
const ORPHAN_INFO = [/^07-领域\//]
const STALE_SCOPED = [/^01-偏好\//, /^02-项目\//, /^06-沉淀\//, /^07-领域\//, /^09-目标\//]
const STALE_SKIP_STATUS = new Set(['done', 'deprecated', 'archived'])

function checkReadme(root: string, dir: string, depth: number, out: LintItem[]): void {
  if (depth > 3) return
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (!ent.isDirectory() || SKIP_DIRS.has(ent.name)) continue
    const sub = path.join(dir, ent.name)
    const has = readdirSync(sub).some((n) => n.toLowerCase() === 'readme.md')
    if (!has) out.push({ file: toRel(root, sub) })
    checkReadme(root, sub, depth + 1, out)
  }
}

export function lintVault(index: VaultIndex, opts: { staleDays?: number } = {}): LintReport {
  const root = index.root
  const staleDays = opts.staleDays ?? 90
  const now = Date.now()

  const brokenLink: LintItem[] = []
  const brokenLinkExempt: LintItem[] = []
  const brokenMdLink: LintItem[] = []

  for (const ref of index.unresolved) {
    const item: LintItem = { file: ref.from, target: ref.raw }
    if (ref.kind === 'md') {
      if (LINK_EXEMPT.some((re) => re.test(ref.from))) brokenLinkExempt.push(item)
      else brokenMdLink.push(item)
      continue
    }
    if (LINK_EXEMPT.some((re) => re.test(ref.from))) brokenLinkExempt.push(item)
    else brokenLink.push(item)
  }

  const orphan: LintItem[] = []
  const orphanInfo: LintItem[] = []
  const stale: LintItem[] = []
  const fmMalformed: LintItem[] = []

  for (const doc of index.docs) {
    if (doc.ext !== 'md') continue

    const exempt = ORPHAN_EXEMPT.some((re) => re.test(doc.id))
    if (!exempt && !index.inbound.has(doc.id)) {
      if (ORPHAN_INFO.some((re) => re.test(doc.id))) orphanInfo.push({ file: doc.id })
      else orphan.push({ file: doc.id })
    }

    if (STALE_SCOPED.some((re) => re.test(doc.id))) {
      const status = (doc.meta.status ?? '').toLowerCase()
      const date = doc.meta.reviewed || doc.meta.updated || doc.meta.date
      if (date && !STALE_SKIP_STATUS.has(status)) {
        const t = Date.parse(date)
        if (!Number.isNaN(t)) {
          const days = Math.floor((now - t) / 86400000)
          if (days > staleDays) stale.push({ file: doc.id, date, days })
        }
      }
    }
  }

  const missingReadme: LintItem[] = []
  checkReadme(root, root, 1, missingReadme)

  const dirContract: LintItem[] = []
  for (const ent of readdirSync(root, { withFileTypes: true })) {
    if (!ent.isDirectory() || SKIP_DIRS.has(ent.name)) continue
    if (!CONTRACT_DIRS.has(ent.name)) dirContract.push({ file: ent.name, msg: '顶层目录不在编号契约内' })
  }

  const dupBase: LintItem[] = []
  for (const [base, list] of index.byBase) {
    if (base !== base.toLowerCase()) continue
    if (list.length < 2) continue
    if (['readme', 'index', 'home'].includes(base.toLowerCase())) continue
    dupBase.push({ file: base, list: list.map((d) => d.id) })
  }

  for (const doc of index.docs) {
    if (doc.fmMalformed) fmMalformed.push({ file: doc.id, msg: 'frontmatter 未闭合' })
  }

  const tableWikiPipe: LintItem[] = []
  for (const doc of index.docs) {
    if (doc.ext !== 'md') continue
    tableWikiPipe.push(...checkTableWikiPipe(doc))
  }

  return {
    root,
    summary: {
      docs: index.docs.length,
      links: [...index.outbound.values()].reduce((n, l) => n + l.length, 0),
      brokenLink: brokenLink.length,
      brokenLinkExempt: brokenLinkExempt.length,
      brokenMdLink: brokenMdLink.length,
      orphan: orphan.length,
      orphanInfo: orphanInfo.length,
      stale: stale.length,
      missingReadme: missingReadme.length,
      dirContract: dirContract.length,
      dupBase: dupBase.length,
      fmMalformed: fmMalformed.length,
      tableWikiPipe: tableWikiPipe.length,
    },
    issues: {
      brokenLink,
      brokenLinkExempt,
      brokenMdLink,
      orphan,
      orphanInfo,
      stale,
      missingReadme,
      dirContract,
      dupBase,
      fmMalformed,
      tableWikiPipe,
    },
  }
}

function checkTableWikiPipe(doc: Doc): LintItem[] {
  const out: LintItem[] = []
  const lines = doc.body.split(/\r?\n/)
  let fenced = false
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue }
    if (fenced || !/^\s*\|/.test(line)) continue
    for (const m of line.matchAll(/\[\[([^\]\n]*)\]\]/g)) {
      if (/(^|[^\\])\|/.test(m[1])) out.push({ file: doc.id, target: m[1].trim(), msg: `正文第 ${i + 1} 行` })
    }
  }
  return out
}

export function hardCount(report: LintReport): number {
  return report.summary.brokenLink + report.summary.brokenMdLink + report.summary.fmMalformed
}

export function safeDir(root: string, dir: string): string {
  const abs = path.resolve(root, dir)
  const rel = toRel(root, abs)
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error(`目录越界：${dir}`)
  try {
    if (!statSync(abs).isDirectory()) throw new Error(`不是目录：${dir}`)
  } catch {
    throw new Error(`目录不存在：${dir}`)
  }
  return rel.split(path.sep).join('/')
}
