import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

export const SKIP_DIRS = new Set(['.obsidian', '.git', '.trash', 'node_modules', '.stfolder', '.svn'])

export const CONTRACT_DIRS = new Set([
  '00-索引',
  '01-偏好',
  '02-项目',
  '03-收集箱',
  '04-周期',
  '05-总结',
  '06-沉淀',
  '07-领域',
  '08-报告',
  '09-目标',
  '90-模板',
  'attachments',
])

export const DOC_EXT = /\.(md|html)$/i

export function resolveRoot(explicit?: string): string {
  if (explicit?.trim()) return path.resolve(explicit.trim())

  const envs = [process.env.DSH_KB_ROOT, process.env.DASH_KB_HOME]
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v))
  if (envs.length) return path.resolve(envs[0])

  const candidates = [path.join(homedir(), '.dsh-kb', 'data')]
  const root = process.env.DEEPSEEK_ROOT?.trim()
  if (root) candidates.push(path.join(root, 'data', 'dsh-kb'))
  candidates.push(path.join(homedir(), 'dsh-kb'))
  const abs = candidates.map((c) => path.resolve(c))
  return abs.find((p) => looksLikeVault(p)) ?? abs[0]
}

export function looksLikeVault(root: string): boolean {
  try {
    if (!statSync(root).isDirectory()) return false
  } catch {
    return false
  }
  return existsSync(path.join(root, '.obsidian')) || existsSync(path.join(root, '00-索引'))
}

export function assertVault(root: string): void {
  if (!existsSync(root)) {
    throw new Error(
      `知识库不存在：${root}\n请设置 DSH_KB_ROOT，或初始化一个含 00-索引/ 与 .obsidian/ 的 Obsidian vault。`,
    )
  }
  if (!looksLikeVault(root)) {
    throw new Error(
      `目录不像 dsh-kb vault：${root}\n判据：存在 .obsidian/ 或 00-索引/。若这是旧库或迁移中，请显式 --root 指到正确位置。`,
    )
  }
}

export function walkFiles(root: string, out: string[] = []): string[] {
  for (const ent of readdirSync(root, { withFileTypes: true })) {
    const abs = path.join(root, ent.name)
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue
      walkFiles(abs, out)
    } else if (ent.isFile()) {
      out.push(abs)
    }
  }
  return out
}

export function toRel(root: string, abs: string): string {
  return path.relative(root, abs).split(path.sep).join('/')
}

export function toId(rel: string): string {
  return rel.replace(DOC_EXT, '')
}

export function topDir(id: string): string {
  const i = id.indexOf('/')
  return i < 0 ? '' : id.slice(0, i)
}

export function dirOf(id: string): string {
  const i = id.lastIndexOf('/')
  return i < 0 ? '' : id.slice(0, i)
}
