export type DocExt = 'md' | 'html'

export interface Doc {
  id: string
  path: string
  rel: string
  ext: DocExt
  title: string
  meta: Record<string, string>
  body: string
  mtimeMs: number
  size: number
  fmMalformed?: boolean
}

export interface LinkRef {
  from: string
  raw: string
  kind: 'wiki' | 'md'
  to: string | null
}

export interface VaultIndex {
  root: string
  docs: Doc[]
  byId: Map<string, Doc>
  byBase: Map<string, Doc[]>
  inbound: Map<string, LinkRef[]>
  outbound: Map<string, LinkRef[]>
  unresolved: LinkRef[]
  counts: { md: number; html: number }
  builtAt: number
}

export type Severity = 'error' | 'warn' | 'info'

export interface LintItem {
  file: string
  target?: string
  date?: string
  days?: number
  msg?: string
  list?: string[]
}

export interface LintReport {
  root: string
  summary: {
    docs: number
    links: number
    brokenLink: number
    brokenLinkExempt: number
    brokenMdLink: number
    orphan: number
    orphanInfo: number
    stale: number
    missingReadme: number
    dirContract: number
    dupBase: number
    fmMalformed: number
    tableWikiPipe: number
  }
  issues: {
    brokenLink: LintItem[]
    brokenLinkExempt: LintItem[]
    brokenMdLink: LintItem[]
    orphan: LintItem[]
    orphanInfo: LintItem[]
    stale: LintItem[]
    missingReadme: LintItem[]
    dirContract: LintItem[]
    dupBase: LintItem[]
    fmMalformed: LintItem[]
    tableWikiPipe: LintItem[]
  }
}

export interface ScoreBreakdown {
  title?: number
  path?: number
  tag?: number
  type?: number
  body?: number
  exact?: number
}

export interface SearchHit {
  id: string
  title: string
  type: string
  dir: string
  score: number
  snippet: string
  path: string
  breakdown?: ScoreBreakdown
}

export interface SearchOptions {
  query: string
  dir?: string
  type?: string
  tag?: string
  status?: string
  limit?: number
}

export interface LoadCard {
  id: string
  title: string
  type: string
  path: string
  excerpt: string
  chars: number
}

export interface LoadSkip {
  id: string
  reason: string
}

export interface LoadResult {
  topic: string
  budget: number
  used: number
  cards: LoadCard[]
  skipped: LoadSkip[]
}

export interface WriteCheckResult {
  ok: boolean
  path: string
  violations: string[]
  warnings: string[]
}

export interface DropRecord {
  id: string
  reason: string
  at: string
}

export interface DropResult {
  duplicate: boolean
  path: string
  record: DropRecord
}

export interface DropStats {
  droppedToday: number
  lastDropAt: string | null
}

export interface RecoverySummary {
  recoveryId: string
  id: string
  at: string
  bytes: number
  state: 'forgotten' | 'restored'
}

export interface StatusReport {
  root: string
  docs: { total: number; md: number; html: number }
  lint: { hard: number; summary: LintReport['summary'] }
  recovery: {
    root: string
    forgotten: number
    restored: number
    total: number
    recent: RecoverySummary[]
  }
  load: DropStats
}

export interface KbConfig {
  kbRoot?: string
  staleDays?: number
  maxResults?: number
  writeEnabled?: boolean
}
