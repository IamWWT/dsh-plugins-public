import { execFile } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export interface CheckResult {
  id: string
  label: string
  ok: boolean
  detail: string
  count?: number
}

export interface ScanReport {
  repo: string
  scannedAt: string
  head: string | null
  dirty: boolean
  checks: CheckResult[]
  totals: { ok: number; failed: number }
}

const EVAL_COVERAGE_MIN = 0.5

const SKIP_DIRS = new Set(['node_modules', '.git', 'lib', 'dist', '.tmp', 'target'])

async function walk(dir: string, out: string[] = [], depth = 0): Promise<string[]> {
  if (depth > 6) return out
  let ents
  try { ents = await readdir(dir, { withFileTypes: true }) } catch { return out }
  for (const e of ents) {
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue
      await walk(join(dir, e.name), out, depth + 1)
    } else if (e.name === 'SKILL.md') {
      out.push(dir)
    }
  }
  return out
}

async function readMeta(dir: string): Promise<Record<string, unknown> | null> {
  try { return JSON.parse(await readFile(join(dir, 'skill.json'), 'utf8')) } catch { return null }
}

export async function checkSkillShape(repo: string): Promise<CheckResult> {
  const dirs = await walk(repo)
  const metas = await Promise.all(dirs.map(readMeta))
  const expectsMeta = metas.filter(Boolean).length * 2 > dirs.length
  const bad: string[] = []
  for (let i = 0; i < dirs.length; i++) {
    const d = dirs[i]
    const name = d.split('/').pop() ?? ''
    const md = await readFile(join(d, 'SKILL.md'), 'utf8').catch(() => '')
    const fmName = /^---\r?\n[\s\S]*?^name:\s*(\S+)/m.exec(md)?.[1]
    if (!fmName) bad.push(`${name}: SKILL.md frontmatter 缺 name`)
    else if (fmName !== name) bad.push(`${name}: frontmatter name=${fmName}`)
    if (!expectsMeta) continue
    const meta = metas[i]
    if (!meta) bad.push(`${name}: 缺 skill.json`)
    else if (meta.skillNameEn !== name) bad.push(`${name}: skillNameEn=${String(meta.skillNameEn)}`)
  }
  const label = expectsMeta ? '技能目录形状（含 skill.json）' : '技能目录形状（仅 SKILL.md）'
  return { id: 'shape', label, ok: bad.length === 0, count: dirs.length, detail: bad.slice(0, 20).join('; ') }
}

export async function checkDrift(repos: string[]): Promise<CheckResult> {
  if (repos.length < 2) return { id: 'drift', label: '双仓漂移', ok: true, detail: '只配置了一个仓，跳过' }
  const [a, b] = repos
  const da = await walk(a)
  const db = await walk(b)
  const mapA = new Map(da.map((d) => [d.split('/').pop()!, d]))
  const drift: string[] = []
  for (const d of db) {
    const name = d.split('/').pop()!
    const other = mapA.get(name)
    if (!other) continue
    const [sa, sb] = await Promise.all([
      readFile(join(other, 'SKILL.md'), 'utf8').catch(() => ''),
      readFile(join(d, 'SKILL.md'), 'utf8').catch(() => ''),
    ])
    if (sa !== sb) drift.push(name)
  }
  return { id: 'drift', label: '双仓漂移', ok: drift.length === 0, count: drift.length, detail: drift.slice(0, 20).join('; ') }
}

export async function checkGit(repo: string): Promise<CheckResult> {
  try {
    const { stdout: head } = await exec('git', ['-C', repo, 'rev-parse', '--short', 'HEAD'])
    const { stdout: status } = await exec('git', ['-C', repo, 'status', '--short'])
    const dirty = status.trim() !== ''
    return { id: 'git', label: 'Git 工作区', ok: !dirty, detail: dirty ? `HEAD=${head.trim()}，有未提交改动` : `HEAD=${head.trim()}` }
  } catch (e) {
    return { id: 'git', label: 'Git 工作区', ok: false, detail: `不是 git 仓或不可读：${(e as Error).message}` }
  }
}

export async function checkThirdParty(repo: string): Promise<CheckResult> {
  const dirs = await walk(repo)
  let third = 0
  for (const d of dirs) {
    const meta = await readMeta(d)
    const p = (meta?.provenance ?? {}) as Record<string, unknown>
    if (typeof p.type === 'string' && p.type !== 'original') third++
  }
  return { id: 'third', label: '第三方来源技能', ok: true, count: third, detail: `${third} 个只读` }
}

export async function checkEvalCoverage(repo: string): Promise<CheckResult> {
  const dirs = await walk(repo)
  const missing: string[] = []
  let covered = 0
  for (const d of dirs) {
    const name = d.split('/').pop() ?? ''
    const meta = await readMeta(d)
    const p = (meta?.provenance ?? {}) as Record<string, unknown>
    if (typeof p.type === 'string' && p.type !== 'original') continue
    const cases = join(repo, 'evals', name, 'cases.json')
    try { await stat(cases); covered++ } catch { missing.push(name) }
  }
  const total = covered + missing.length
  const ratio = total === 0 ? 1 : covered / total
  const below = total > 0 && ratio < EVAL_COVERAGE_MIN
  return {
    id: 'eval',
    label: '消融用例覆盖',
    ok: !below,
    count: covered,
    detail: missing.length
      ? `覆盖 ${covered}/${total}（${Math.round(ratio * 100)}%，阈值 ${EVAL_COVERAGE_MIN * 100}%）`
        + (below ? `，未达阈值；缺用例：${missing.slice(0, 15).join(', ')}${missing.length > 15 ? ' …' : ''}` : `；缺用例 ${missing.length} 个`)
      : '全部自研技能有用例',
  }
}

export async function checkBoundary(repo: string): Promise<CheckResult> {
  const agents = join(repo, 'AGENTS.md')
  let text = ''
  try { text = await readFile(agents, 'utf8') } catch {
    return { id: 'boundary', label: '目录边界声明', ok: false, detail: '缺 AGENTS.md' }
  }
  const hasSection = /^#+.*目录边界/m.test(text)
  const forbidden = /(^|\/)(node_modules|__pycache__|\.pytest_cache|\.mypy_cache)\/|\.(log|bak|orig|rej|pyc)$/i
  let tracked: string[] = []
  try {
    const { stdout } = await exec('git', ['-C', repo, 'ls-files'])
    tracked = stdout.split('\n').filter(Boolean)
  } catch {}
  const bad = tracked.filter(f => forbidden.test(f))
  const parts: string[] = []
  if (!hasSection) parts.push('AGENTS.md 缺「目录边界」节')
  if (bad.length) parts.push(`禁止入库产物 ${bad.length} 个：${bad.slice(0, 8).join(', ')}`)
  return {
    id: 'boundary',
    label: '目录边界声明',
    ok: parts.length === 0,
    count: tracked.length,
    detail: parts.length ? parts.join('；') : 'AGENTS.md 含「目录边界」节，无禁止入库产物',
  }
}

export async function scanRepo(repo: string, repos: string[]): Promise<ScanReport> {
  try { await stat(repo) } catch { throw new Error(`仓不存在：${repo}`) }
  const checks = await Promise.all([
    checkSkillShape(repo),
    checkGit(repo),
    checkThirdParty(repo),
    checkDrift(repos),
    checkEvalCoverage(repo),
    checkBoundary(repo),
  ])
  let head: string | null = null
  try { head = (await exec('git', ['-C', repo, 'rev-parse', '--short', 'HEAD'])).stdout.trim() } catch {}
  return {
    repo,
    scannedAt: new Date().toISOString(),
    head,
    dirty: checks.find((c) => c.id === 'git')?.ok === false,
    checks,
    totals: { ok: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length },
  }
}
