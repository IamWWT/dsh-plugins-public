import type { LinkView, DirNode } from './list.ts'
import type { DropResult, LintItem, LintReport, LoadResult, SearchHit, StatusReport, WriteCheckResult } from './types.ts'

const useColor = process.stdout.isTTY && !process.env.NO_COLOR
const paint = (code: number, s: string): string => (useColor ? `\u001b[${code}m${s}\u001b[0m` : s)

export const dim = (s: string): string => paint(90, s)
export const bold = (s: string): string => paint(1, s)
export const red = (s: string): string => paint(31, s)
export const green = (s: string): string => paint(32, s)
export const yellow = (s: string): string => paint(33, s)

export function renderTree(node: DirNode, depthLeft = 99, indent = ''): string[] {
  const lines: string[] = []
  for (const doc of node.docs) {
    lines.push(`${indent}${doc.title}  ${dim(doc.id)}`)
  }
  if (depthLeft <= 0) return lines
  for (const child of node.children) {
    const label = child.dir.slice(child.dir.lastIndexOf('/') + 1)
    lines.push(`${indent}${bold(label + '/')}  ${dim(`${child.total} 篇`)}`)
    lines.push(...renderTree(child, depthLeft - 1, `${indent}  `))
  }
  return lines
}

export function renderHits(hits: SearchHit[]): string[] {
  return hits.map((h, i) => {
    const head = `${String(i + 1).padStart(2, ' ')}. ${bold(h.title)}${h.type ? dim(`  [${h.type}]`) : ''}${dim(`  ${h.score}`)}`
    return `${head}\n    ${dim(h.id)}\n    ${h.snippet}`
  })
}

export function renderDoc(doc: { title: string; rel: string; meta: Record<string, string>; body: string }, links: LinkView, full = false): string[] {
  const lines: string[] = []
  lines.push(bold(doc.title))
  lines.push(dim(doc.rel))
  const metaKeys = Object.keys(doc.meta)
  if (metaKeys.length) {
    lines.push('')
    for (const k of metaKeys) lines.push(`  ${dim(`${k}:`)} ${doc.meta[k]}`)
  }
  lines.push('')
  const body = full ? doc.body : doc.body.split(/\r?\n/).slice(0, 40).join('\n')
  lines.push(body.trimEnd())
  if (!full && doc.body.split(/\r?\n/).length > 40) lines.push(dim('\n…（已截断，--full 看全文）'))

  lines.push('')
  lines.push(dim(`入链 ${links.inbound.length} · 出链 ${links.outbound.length} · 断链 ${links.broken.length}`))
  if (links.inbound.length) {
    lines.push(bold('被引用：'))
    for (const r of links.inbound.slice(0, 20)) lines.push(`  ← ${r.from}`)
    if (links.inbound.length > 20) lines.push(dim(`  …其余 ${links.inbound.length - 20} 条`))
  }
  if (links.outbound.length) {
    lines.push(bold('引用：'))
    for (const r of links.outbound.slice(0, 20)) {
      lines.push(r.to ? `  → ${r.to}` : `  ${red('✗')} ${r.raw}`)
    }
    if (links.outbound.length > 20) lines.push(dim(`  …其余 ${links.outbound.length - 20} 条`))
  }
  return lines
}

export function renderLint(report: LintReport, quiet = false): string[] {
  const s = report.summary
  const lines: string[] = []
  lines.push('')
  lines.push(`${bold('kb lint')}  ${dim(report.root)}`)
  lines.push(dim(`文档 ${s.docs} 篇 · 链接 ${s.links} 条 · 重名 ${s.dupBase} 组`))
  lines.push('')

  const group = (label: string, items: LintItem[], fmt: (x: LintItem) => string, mark: string) => {
    if (!items.length) return
    lines.push(`${mark} ${label} (${items.length})`)
    if (quiet) return
    for (const x of items.slice(0, 12)) lines.push(`    ${fmt(x)}`)
    if (items.length > 12) lines.push(dim(`    ... 其余 ${items.length - 12} 项（--json 看全部）`))
  }

  group('断链（wikilink 指向不存在的笔记）', report.issues.brokenLink, (x) => `${x.file}  ->  [[${x.target}]]`, red('✗'))
  group('断链（相对 markdown 链接）', report.issues.brokenMdLink, (x) => `${x.file}  ->  ${x.target}`, red('✗'))
  group('frontmatter 未闭合', report.issues.fmMalformed, (x) => `${x.file}: ${x.msg}`, red('✗'))
  group('孤儿（无任何入链，应补进索引或项目卡）', report.issues.orphan, (x) => x.file, yellow('!'))
  group('断链·已豁免（历史日记/模板）', report.issues.brokenLinkExempt, (x) => `${x.file}  ->  [[${x.target}]]`, dim('·'))
  group('孤儿·参考（07-领域学习材料）', report.issues.orphanInfo, (x) => x.file, dim('·'))
  group('过期（reviewed/updated 超阈值）', report.issues.stale, (x) => `${x.file}  ${x.date} (${x.days}d)`, yellow('!'))
  group('缺 README（仅前三级要求）', report.issues.missingReadme, (x) => x.file, yellow('!'))
  group('顶层目录越界', report.issues.dirContract, (x) => `${x.file}  ${x.msg}`, yellow('!'))
  group('重名歧义（basename 重复会让 wikilink 指错）', report.issues.dupBase, (x) => `"${x.file}" -> ${(x.list ?? []).join(' | ')}`, yellow('!'))
  group('表格内双链未转义（`|` 会被当列分隔符）', report.issues.tableWikiPipe, (x) => `${x.file}  ${x.msg}  [[${x.target}]]`, yellow('!'))

  const hard = s.brokenLink + s.brokenMdLink + s.fmMalformed
  lines.push('')
  lines.push(hard ? red(`硬问题 ${hard} 个`) : green('无硬问题'))
  return lines
}

export function renderLoad(result: LoadResult): string[] {
  const lines: string[] = []
  const topic = result.topic ? `  ${dim(`topic=${result.topic}`)}` : ''
  lines.push(`${bold('kb load')}  ${dim(`预算 ${result.budget} 字 · 最多 4 篇`)}${topic}`)
  lines.push('')
  if (!result.cards.length) {
    lines.push(dim('没有可装入的卡（缺偏好卡/项目卡/沉淀，或预算为 0）'))
  }
  for (const card of result.cards) {
    lines.push(`${bold(card.title)}${card.type ? dim(`  [${card.type}]`) : ''}${dim(`  ${card.chars} 字`)}`)
    lines.push(`  ${dim(card.id)}`)
    lines.push(`  ${card.excerpt}`)
    lines.push('')
  }
  if (result.skipped.length) {
    lines.push(yellow(`跳过 ${result.skipped.length} 篇（未装入，不静默截断）：`))
    for (const skip of result.skipped) lines.push(`  · ${skip.id} — ${skip.reason}`)
    lines.push('')
  }
  lines.push(dim(`预算 ${result.budget} 字 · 已用 ${result.used} 字（剩 ${result.budget - result.used}）· 装入 ${result.cards.length} 篇`))
  return lines
}

export function renderWriteCheck(result: WriteCheckResult): string[] {
  const lines: string[] = []
  lines.push(`${bold('kb write-check')}  ${dim(result.path)}`)
  lines.push('')
  lines.push(result.ok ? green('ok=true：结构与命名都对得上，可以写') : red('ok=false：不该写，先按下面整改'))
  for (const v of result.violations) lines.push(`  ${red('✗')} ${v}`)
  for (const w of result.warnings) lines.push(`  ${yellow('!')} ${w}`)
  if (!result.violations.length && !result.warnings.length) lines.push(dim('  没有违规项，也没有提示项'))
  return lines
}

export function renderDrop(result: DropResult): string[] {
  const lines: string[] = []
  lines.push(`${bold('kb drop')}  ${dim(result.record.id)}`)
  lines.push(dim(result.duplicate ? '同日已记过（幂等，不重复追加）' : '已追加一条丢弃记录'))
  lines.push(`  ${dim('原因:')} ${result.record.reason}`)
  lines.push(`  ${dim('时间:')} ${result.record.at}`)
  lines.push(`  ${dim('审计:')} ${result.path}`)
  lines.push(dim('未删除任何知识库内容，也未触碰 recovery。'))
  return lines
}

export function renderStatus(status: StatusReport): string[] {
  const s = status.lint.summary
  const lines: string[] = []
  const kv = (k: string, v: string) => lines.push(`  ${dim(`${k}:`)} ${v}`)

  lines.push(`${bold('kb status')}  ${dim(status.root)}`)
  lines.push('')
  kv('文档', `${status.docs.total} 篇（md ${status.docs.md} · html ${status.docs.html}）`)
  kv(
    'lint 硬问题',
    status.lint.hard ? red(`${status.lint.hard} 个（断链 ${s.brokenLink + s.brokenMdLink} · frontmatter 未闭合 ${s.fmMalformed}）`) : green('0'),
  )
  kv('提示项', `孤儿 ${s.orphan} · 过期 ${s.stale} · 缺 README ${s.missingReadme} · 重名 ${s.dupBase} · 表格双链未转义 ${s.tableWikiPipe}`)

  lines.push('')
  lines.push(bold('recovery'))
  kv('根', status.recovery.root)
  kv('记录', `${status.recovery.total} 条（待恢复 ${status.recovery.forgotten} · 已恢复 ${status.recovery.restored}）`)
  for (const r of status.recovery.recent) {
    lines.push(`  ${dim('·')} ${r.recoveryId}  ${r.state === 'restored' ? dim('已恢复') : yellow('待恢复')}  ${r.id}`)
  }

  lines.push('')
  lines.push(bold('读闸门（load / drop 审计）'))
  kv('今日丢弃', `${status.load.droppedToday} 条`)
  kv('最近丢弃', status.load.lastDropAt ?? dim('还没有记录'))
  lines.push(dim('  语义 / 跨库召回改用 mcp__engivault__evault_search（vault 参数可选库）'))
  return lines
}
