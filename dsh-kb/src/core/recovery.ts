import { createHash } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { dropStats } from './drop.ts'
import { frontmatterBlock } from './frontmatter.ts'
import { hardCount, lintVault } from './lint.ts'
import { toRel } from './path.ts'
import type { Doc, RecoverySummary, StatusReport, VaultIndex } from './types.ts'

export const RECOVERY_VERSION = 1

export type RecoveryState = 'forgotten' | 'restored'

export interface RecoveryRecord {
  version: number
  recoveryId: string
  id: string
  rel: string
  absPath: string
  reason: string
  at: string
  sha256: string
  bytes: number
  mode: number
  mtimeMs: number
  frontmatter: string
  raw: string
  state: RecoveryState
  restoredAt?: string
}

export interface ForgetResult {
  recoveryId: string
  id: string
  path: string
  recordPath: string
  sha256: string
  bytes: number
}

export interface RestoreResult {
  recoveryId: string
  id: string
  path: string
  bytes: number
  overwritten: false
}

export interface RecoveryOptions {
  recoveryRoot: string
}

export function resolveRecoveryRoot(explicit?: string): string {
  const clean = explicit?.trim()
  if (clean) return path.resolve(clean)
  const env = process.env.DSH_KB_RECOVERY_ROOT?.trim()
  if (env) return path.resolve(env)
  const audit = process.env.DSH_KB_AUDIT_ROOT?.trim()
  if (audit) return path.join(path.resolve(audit), 'recovery')
  const root = process.env.DSH_KB_ROOT?.trim()
  if (root) return path.join(path.dirname(path.resolve(root)), 'audit', 'recovery')
  return path.join(homedir(), '.dsh-kb', 'audit', 'recovery')
}

function escaping(rel: string): boolean {
  return rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || path.isAbsolute(rel)
}

function inside(root: string, abs: string): boolean {
  return !escaping(toRel(root, abs))
}

function realOrSelf(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}

function assertInside(root: string, abs: string, label: string): void {
  if (!inside(root, abs)) throw new Error(`${label}越界：${abs} 不在 ${root} 内`)
  const realRoot = realOrSelf(root)
  const realAbs = realOrSelf(abs)
  if (!inside(realRoot, realAbs)) throw new Error(`${label}越界（软链指向根外）：${realAbs}`)
}

export function stampOf(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.(\d{3})Z$/, '$1Z')
}

function safeId(id: string): string {
  const flat = id.replace(/[/\\]/g, '__').replace(/[:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim()
  return (flat || 'doc').slice(0, 120)
}

function atomicWrite(target: string, data: string | Buffer, mode = 0o600): void {
  mkdirSync(path.dirname(target), { recursive: true })
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.tmp-${process.pid}-${Date.now()}`)
  const fd = openSync(tmp, 'w', mode)
  try {
    writeFileSync(fd, data)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  try {
    renameSync(tmp, target)
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
}

function readRecord(recoveryRoot: string, recoveryId: string): { record: RecoveryRecord; file: string } {
  const id = recoveryId.trim().replace(/\.json$/i, '')
  if (!id || escaping(id) || id.includes('/') || id.includes('\\')) {
    throw new Error(`recovery id 非法：${recoveryId}（只接受文件名，不含路径分隔符）`)
  }
  const file = path.join(recoveryRoot, `${id}.json`)
  assertInside(recoveryRoot, file, 'recovery 记录')
  if (!existsSync(file)) throw new Error(`找不到 recovery 记录：${id}\n用 kb status 查看现有记录`)
  let record: RecoveryRecord
  try {
    record = JSON.parse(readFileSync(file, 'utf8')) as RecoveryRecord
  } catch {
    throw new Error(`recovery 记录损坏（不是合法 JSON）：${file}`)
  }
  if (record.version !== RECOVERY_VERSION) {
    throw new Error(`recovery 记录版本不支持：${String(record.version)}（本工具支持 ${RECOVERY_VERSION}）`)
  }
  for (const key of ['id', 'rel', 'absPath', 'raw', 'sha256'] as const) {
    if (typeof record[key] !== 'string' || !record[key]) throw new Error(`recovery 记录缺字段 ${key}：${file}`)
  }
  return { record, file }
}

function writeRecord(recoveryRoot: string, record: RecoveryRecord): string {
  const file = path.join(recoveryRoot, `${record.recoveryId}.json`)
  assertInside(recoveryRoot, file, 'recovery 记录')
  atomicWrite(file, `${JSON.stringify(record, null, 2)}\n`)
  return file
}

export function forgetDoc(
  index: VaultIndex,
  input: string,
  opts: RecoveryOptions & { reason: string },
): ForgetResult {
  const reason = (opts.reason ?? '').trim()
  if (!reason) throw new Error('forget 需要 --reason（写清为什么遗忘，进审计记录）')

  const doc = findDoc(index, input)
  const abs = path.resolve(doc.path)
  assertInside(index.root, abs, '目标路径')
  if (!existsSync(abs)) throw new Error(`目标文件不存在（索引可能过期，先重跑一次）：${abs}`)
  const stat = statSync(abs)
  if (!stat.isFile()) throw new Error(`目标不是普通文件：${abs}`)

  const buf = readFileSync(abs)
  const raw = buf.toString('utf8')
  const sha256 = createHash('sha256').update(buf).digest('hex')
  const now = new Date()
  const stamp = stampOf(now)
  const base = `${stamp}-${safeId(doc.id)}`
  mkdirSync(opts.recoveryRoot, { recursive: true })
  let recoveryId = base
  for (let i = 2; existsSync(path.join(opts.recoveryRoot, `${recoveryId}.json`)); i++) {
    recoveryId = `${base}-${i}`
  }

  const record: RecoveryRecord = {
    version: RECOVERY_VERSION,
    recoveryId,
    id: doc.id,
    rel: doc.rel,
    absPath: abs,
    reason,
    at: now.toISOString(),
    sha256,
    bytes: stat.size,
    mode: stat.mode & 0o777,
    mtimeMs: Math.round(stat.mtimeMs),
    frontmatter: frontmatterBlock(raw),
    raw,
    state: 'forgotten',
  }
  const recordPath = writeRecord(opts.recoveryRoot, record)
  try {
    unlinkSync(abs)
  } catch (e) {
    rmSync(recordPath, { force: true })
    throw new Error(`移除原文件失败，已回滚 recovery 记录：${e instanceof Error ? e.message : String(e)}`)
  }
  return { recoveryId, id: doc.id, path: abs, recordPath, sha256, bytes: stat.size }
}

export function latestRecoveryId(recoveryRoot: string, docId: string): string | null {
  const hit = listRecoveries(recoveryRoot)
    .filter((r) => r.id === docId && r.state === 'forgotten')
    .sort((a, b) => (b.at > a.at ? 1 : b.at < a.at ? -1 : 0))[0]
  return hit ? hit.recoveryId : null
}

export function restoreDoc(vaultRoot: string, recoveryRef: string, opts: RecoveryOptions): RestoreResult {
  const ref = recoveryRef.trim()
  if (escaping(ref)) throw new Error(`recovery id 非法：${ref}（不允许 .. 或绝对路径）`)
  const looksLikeDoc = ref.includes('/') || ref.includes('\\')
  const byDoc = looksLikeDoc ? latestRecoveryId(opts.recoveryRoot, ref) : null
  if (looksLikeDoc && !byDoc) {
    throw new Error(`该文档没有待恢复记录：${ref}（已恢复过的不会重复执行；用 kb status 看待恢复列表）`)
  }
  const recoveryId = byDoc ?? ref
  const { record, file } = readRecord(opts.recoveryRoot, recoveryId)
  if (record.state === 'restored') {
    throw new Error(`该记录已恢复过：${record.recoveryId}（${record.restoredAt ?? '时间未知'}）；不重复执行`)
  }
  const rel = record.rel.replace(/\\/g, '/').replace(/^\/+/, '')
  if (escaping(rel)) throw new Error(`记录里的相对路径越界，拒绝恢复：${record.rel}`)
  const target = path.resolve(vaultRoot, rel)
  assertInside(vaultRoot, target, '恢复目标')
  if (existsSync(target)) {
    throw new Error(`目标已存在，拒绝覆盖：${target}\n先手动核对内容（kb get ${record.id}），再决定删哪一份`)
  }

  const buf = Buffer.from(record.raw, 'utf8')
  const digest = createHash('sha256').update(buf).digest('hex')
  if (digest !== record.sha256) {
    throw new Error(`recovery 记录校验失败（sha256 不匹配），拒绝恢复：${file}`)
  }

  mkdirSync(path.dirname(target), { recursive: true })
  atomicWrite(target, buf, record.mode || 0o644)
  try {
    if (record.mode) chmodSync(target, record.mode)
    utimesSync(target, new Date(), new Date(record.mtimeMs))
  } catch {
  }

  const updated: RecoveryRecord = { ...record, state: 'restored', restoredAt: new Date().toISOString() }
  writeRecord(opts.recoveryRoot, updated)
  return { recoveryId: record.recoveryId, id: record.id, path: target, bytes: buf.byteLength, overwritten: false }
}

export function listRecoveries(recoveryRoot: string): RecoverySummary[] {
  if (!existsSync(recoveryRoot)) return []
  const out: RecoverySummary[] = []
  for (const name of readdirSync(recoveryRoot)) {
    if (!name.endsWith('.json') || name.startsWith('.')) continue
    try {
      const record = JSON.parse(readFileSync(path.join(recoveryRoot, name), 'utf8')) as RecoveryRecord
      if (record.version !== RECOVERY_VERSION) continue
      out.push({
        recoveryId: record.recoveryId || name.replace(/\.json$/, ''),
        id: record.id,
        at: record.at,
        bytes: record.bytes,
        state: record.state === 'restored' ? 'restored' : 'forgotten',
      })
    } catch {
    }
  }
  return out.sort((a, b) => (a.recoveryId < b.recoveryId ? 1 : -1))
}

export function buildStatus(
  index: VaultIndex,
  opts: RecoveryOptions & { staleDays?: number; auditRoot?: string; at?: Date },
): StatusReport {
  const report = lintVault(index, { staleDays: opts.staleDays })
  const all = listRecoveries(opts.recoveryRoot)

  return {
    root: index.root,
    docs: { total: index.docs.length, md: index.counts.md, html: index.counts.html },
    lint: { hard: hardCount(report), summary: report.summary },
    recovery: {
      root: opts.recoveryRoot,
      forgotten: all.filter((r) => r.state === 'forgotten').length,
      restored: all.filter((r) => r.state === 'restored').length,
      total: all.length,
      recent: all.slice(0, 5),
    },
    load: dropStats({ auditRoot: opts.auditRoot, at: opts.at }),
  }
}

function findDoc(index: VaultIndex, input: string): Doc {
  const raw = input.trim().replace(/\\/g, '/').replace(/\.(md|html)$/i, '')
  if (!raw) throw new Error('forget 需要一个 id，如 kb forget 06-沉淀/某条坑点 --reason "..."')
  if (path.isAbsolute(raw) || /^[A-Za-z]:/.test(raw) || raw.split('/').some((seg) => seg === '..')) {
    throw new Error(`id 越界（不允许绝对路径或 ..）：${input}`)
  }
  const doc = index.byId.get(raw) ?? index.byId.get(raw.toLowerCase())
  if (doc) return doc
  const base = raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw
  const cands = index.byBase.get(base) ?? index.byBase.get(base.toLowerCase()) ?? []
  if (cands.length === 1) return cands[0]
  if (cands.length > 1) {
    throw new Error(`id 有歧义：${input} 命中 ${cands.length} 篇，请写全路径：\n${cands.map((d) => `  ${d.id}`).join('\n')}`)
  }
  throw new Error(`找不到：${input}\n先用 kb list / kb search 确认 id；已遗忘的文档看 kb status 的 recovery 列表`)
}
