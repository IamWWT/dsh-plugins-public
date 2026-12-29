import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { parseFrontmatter, pickTitle } from './frontmatter.ts'
import { normalizeTarget, resolveTarget, stripFences } from './index-build.ts'
import { DOC_EXT, toRel } from './path.ts'
import type { VaultIndex, WriteCheckResult } from './types.ts'

export const WRITABLE_DIRS = new Set(['00-索引', '01-偏好', '02-项目', '06-沉淀', '07-领域'])

export const ALLOWED_TYPES = new Set([
  'agent-context',
  'article',
  'code',
  'concept',
  'daily',
  'daily-note',
  'decision',
  'directory-contract',
  'evergreen-note',
  'goal',
  'guide',
  'index',
  'insight',
  'kb-experience',
  'kb-index',
  'kb-note',
  'learning-log',
  'learning-note',
  'learning-progress',
  'lesson',
  'month-review',
  'note',
  'pitfall',
  'preference',
  'project',
  'reference',
  'report',
  'research-note',
  'spec',
  'video',
  'week-review',
  'year-review',
])

export const TITLE_MAX_CHARS = 40

export const DATED_OK_DIRS = ['06-沉淀'] as const

const BAD_NAME: Array<{ re: RegExp; msg: string; datedOk?: boolean }> = [
  { re: /(?:19|20)\d{2}[-_]?\d{2}[-_]?\d{2}/, msg: '文件名带日期（用稳定主题名，日期放 frontmatter）', datedOk: true },
  { re: /(^|[-_. ])v\d+(?:\.\d+)*($|[-_. ])/i, msg: '文件名带版本号（如 v2）' },
  { re: /(^|[-_. ])\d+\.\d+(?:\.\d+)*($|[-_. ])/, msg: '文件名带版本号（如 1.2）' },
  { re: /(^|[-_. ])(final|new|copy|old|bak|tmp|副本|终版|新版|旧版)($|[-_. ])/i, msg: '文件名带 final/new/copy 类批次标记' },
]

const TYPE_SLUG = /^[a-z][a-z0-9-]*$/

function normalizePath(root: string, input: string): { rel: string; abs: string; id: string } | null {
  const raw = input.trim().replace(/\\/g, '/')
  if (!raw) return null
  const absIn = path.isAbsolute(raw) || /^[A-Za-z]:/.test(raw) ? path.resolve(raw) : path.resolve(root, raw)
  const rel = toRel(root, absIn)
  if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) return null
  const relWithExt = DOC_EXT.test(rel) ? rel : `${rel}.md`
  const abs = path.resolve(root, relWithExt)
  return { rel: relWithExt, abs, id: relWithExt.replace(DOC_EXT, '') }
}

function nameViolations(id: string): string[] {
  const base = id.slice(id.lastIndexOf('/') + 1)
  const datedOk = DATED_OK_DIRS.some((dir) => id === dir || id.startsWith(`${dir}/`))
  return BAD_NAME.filter(({ re, datedOk: allowsDate }) => re.test(base) && !(datedOk && allowsDate)).map(
    ({ msg }) => `${msg}：${base}`,
  )
}

function linkWarnings(index: VaultIndex, body: string): string[] {
  const warnings: string[] = []
  const seen = new Set<string>()
  const re = /!?\[\[([^\]\n]+?)\]\]/g
  for (const match of stripFences(body).matchAll(re)) {
    const raw = match[1].trim()
    const target = normalizeTarget(raw)
    if (!target || seen.has(target)) continue
    seen.add(target)
    if (!resolveTarget(target, index.byId, index.byBase)) warnings.push(`wikilink 指向不存在的文档：[[${raw}]]`)
  }
  return warnings
}

export function writeCheck(index: VaultIndex, opts: { target: string; body?: string }): WriteCheckResult {
  const target = (opts.target ?? '').trim()
  if (!target) throw new Error('write-check 需要一个目标路径或 id')
  const resolved = normalizePath(index.root, target)
  if (!resolved) {
    return { ok: false, path: target, violations: [`目标路径不在知识库根内：${target}`], warnings: [] }
  }
  const { rel, abs, id } = resolved
  const violations: string[] = []
  const warnings: string[] = []

  const top = rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : ''
  if (!top) violations.push(`目标不在允许写清单（根目录不允许新建文档，请落到 ${[...WRITABLE_DIRS].join(' / ')}）`)
  else if (!WRITABLE_DIRS.has(top)) violations.push(`目录不在允许写清单：${top}（允许 ${[...WRITABLE_DIRS].join(' / ')}）`)

  const segs = rel.split('/')
  const dirSegs = segs.slice(0, -1)
  const isReadme = /^README\.md$/i.test(segs[segs.length - 1])
  const upto = isReadme ? dirSegs.length - 1 : dirSegs.length
  for (let i = 1; i <= upto; i++) {
    const dirRel = dirSegs.slice(0, i).join('/')
    if (!existsSync(path.join(index.root, dirRel, 'README.md'))) violations.push(`目录缺 README：${dirRel}`)
  }

  const existing = index.byId.get(id) ?? index.byId.get(id.toLowerCase())
  if (existing) violations.push(`与现有文档同名（去扩展名后 id 相同）：${existing.rel}`)
  else if (existsSync(abs)) violations.push(`磁盘上已存在同名文件：${rel}`)

  violations.push(...nameViolations(id))

  const body = opts.body ?? (existsSync(abs) ? readFileSync(abs, 'utf8') : undefined)
  if (body === undefined) {
    warnings.push('未提供正文（--body-file 或已有文件）：跳过 frontmatter / type / title / wikilink 校验')
  } else if (!/\.md$/i.test(rel)) {
    warnings.push('目标不是 .md：跳过 frontmatter / title / wikilink 校验')
  } else {
    const fm = parseFrontmatter(body)
    if (fm.malformed) violations.push('frontmatter 未闭合（有开头 --- 没有结束 ---）')
    else {
      if (!fm.meta || !(fm.meta.title ?? '').trim()) violations.push('frontmatter 缺 title')
      const type = (fm.meta?.type ?? '').trim()
      if (!type) violations.push('frontmatter 缺 type')
      else if (!TYPE_SLUG.test(type)) violations.push(`type 非法：${type}（需小写连字符 slug，如 project / evergreen-note）`)
      else if (!ALLOWED_TYPES.has(type)) {
        warnings.push(`type 未登记：${type}（不在允许清单；旧文档不拦，新写请先登记到目标目录 README，现允许 ${[...ALLOWED_TYPES].join(' / ')}）`)
      }
    }
    warnings.push(...linkWarnings(index, fm.body))
    const title = pickTitle(fm.meta, fm.body, segs[segs.length - 1].replace(DOC_EXT, ''))
    const titleChars = Array.from(title).length
    if (titleChars > TITLE_MAX_CHARS) warnings.push(`title 超过 ${TITLE_MAX_CHARS} 字（${titleChars} 字）：${title}`)
  }

  return { ok: violations.length === 0, path: rel, violations, warnings }
}
