import { flattenBody } from './search.ts'
import { topDir } from './path.ts'
import type { Doc, LoadCard, LoadResult, LoadSkip, VaultIndex } from './types.ts'

export const DEFAULT_LOAD_BUDGET = 2000
export const LOAD_MAX_CARDS = 4
export const LOAD_CARD_CHARS = 600
export const LOAD_MIN_CARD_CHARS = 80

const LOAD_EXCLUDE = [/-git-push记录$/]

const PREFERENCE_IDS = ['01-偏好/工作方式', '01-偏好/决策习惯']

function resolveBudget(value: number | undefined): number {
  if (value === undefined) return DEFAULT_LOAD_BUDGET
  if (!Number.isFinite(value) || value <= 0) throw new Error(`budget 必须是正整数，收到：${String(value)}`)
  return Math.floor(value)
}

const size = (text: string): number => Array.from(text).length

function clip(text: string, n: number): string {
  const chars = Array.from(text)
  return chars.length <= n ? text : `${chars.slice(0, n - 1).join('')}…`
}

function isCard(doc: Doc, dir: string): boolean {
  if (doc.ext !== 'md' || topDir(doc.id) !== dir) return false
  if (doc.id.slice(dir.length + 1).indexOf('/') >= 0) return false
  if (/(^|\/)README$/.test(doc.id)) return false
  return !LOAD_EXCLUDE.some((re) => re.test(doc.id))
}

function matchesTopic(doc: Doc, tokens: string[]): boolean {
  if (!tokens.length) return false
  const hay = `${doc.title}\n${doc.id}\n${doc.body}`.toLowerCase()
  return tokens.every((t) => hay.includes(t))
}

export function loadCards(index: VaultIndex, opts: { topic?: string; budget?: number } = {}): LoadResult {
  const budget = resolveBudget(opts.budget)
  const topic = (opts.topic ?? '').trim()
  const tokens = topic.toLowerCase().split(/\s+/).filter(Boolean)

  const candidates: Doc[] = []
  for (const id of PREFERENCE_IDS) {
    const doc = index.byId.get(id)
    if (doc) candidates.push(doc)
  }
  candidates.push(
    ...index.docs
      .filter((d) => isCard(d, '02-项目') && matchesTopic(d, tokens))
      .sort((a, b) => b.mtimeMs - a.mtimeMs),
  )
  candidates.push(
    ...index.docs
      .filter((d) => isCard(d, '06-沉淀'))
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, 2),
  )

  const cards: LoadCard[] = []
  const skipped: LoadSkip[] = []
  let used = 0

  for (const doc of candidates) {
    if (cards.length >= LOAD_MAX_CARDS) {
      skipped.push({ id: doc.id, reason: `超出上限（最多 ${LOAD_MAX_CARDS} 篇，先取偏好卡与项目卡）` })
      continue
    }
    const full = clip(flattenBody(doc.body), LOAD_CARD_CHARS)
    const fullChars = size(full)
    if (fullChars === 0) {
      skipped.push({ id: doc.id, reason: '正文为空，没有可装入的摘要' })
      continue
    }
    const room = budget - used
    if (room < Math.min(fullChars, LOAD_MIN_CARD_CHARS)) {
      skipped.push({ id: doc.id, reason: `超出预算（已用 ${used} / ${budget} 字，本篇需 ${fullChars} 字，剩余 ${room} 字）` })
      continue
    }
    const chars = Math.min(fullChars, room)
    const excerpt = chars === fullChars ? full : clip(full, chars)
    cards.push({ id: doc.id, title: doc.title, type: doc.meta.type ?? '', path: doc.rel, excerpt, chars })
    used += chars
  }

  return { topic, budget, used, cards, skipped }
}
