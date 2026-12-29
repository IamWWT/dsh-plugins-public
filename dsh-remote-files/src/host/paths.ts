import * as fs from 'node:fs/promises'
import * as path from 'node:path'

export type Guarded = { ok: true; real: string } | { ok: false; status: 400 | 403 | 404 | 409; reason: string }

const fold = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p)

export async function resolveRoots(specs: string[]): Promise<{ roots: string[]; warnings: string[] }> {
  const roots: string[] = []
  const warnings: string[] = []
  for (const spec of specs) {
    try {
      const real = await fs.realpath(spec)
      const stat = await fs.stat(real)
      if (!stat.isDirectory()) {
        warnings.push(`根目录不是目录，已忽略：${spec}`)
        continue
      }
      if (!roots.some((r) => fold(r) === fold(real))) roots.push(real)
    } catch {
      warnings.push(`根目录不存在或不可读，已忽略：${spec}`)
    }
  }
  return { roots, warnings }
}

export function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target)
  if (rel === '') return true
  if (path.isAbsolute(rel)) return false
  return rel !== '..' && !rel.startsWith('..' + path.sep)
}

export function denyHit(deny: readonly string[], home: string, abs: string): string | undefined {
  const absSegs = fold(abs).split(/[\\/]+/).filter((s) => s !== '')
  const relSegs = fold(path.relative(home, abs)).split(/[\\/]+/).filter((s) => s !== '' && s !== '.')
  for (const rule of deny) {
    const folded = fold(rule.trim())
    if (folded === '') continue
    const ruleSegs = folded.split(/[\\/]+/).filter((s) => s !== '')
    if (ruleSegs.length === 0) continue
    if (ruleSegs.length === 1) {
      if (absSegs.includes(ruleSegs[0]!)) return rule
      continue
    }
    if (relSegs.length >= ruleSegs.length && ruleSegs.every((seg, i) => relSegs[i] === seg)) return rule
  }
  return undefined
}

export async function guardExisting(
  roots: readonly string[],
  deny: readonly string[],
  home: string,
  target: string,
): Promise<Guarded> {
  if (target === '' || !path.isAbsolute(target)) return { ok: false, status: 400, reason: 'path 必须是绝对路径' }
  let real: string
  try {
    real = await fs.realpath(target)
  } catch {
    return { ok: false, status: 404, reason: `路径不存在：${target}` }
  }
  const root = roots.find((r) => isInside(r, real))
  if (root === undefined) return { ok: false, status: 403, reason: '路径不在允许访问的根目录内' }
  const hit = denyHit(deny, home, real)
  if (hit !== undefined) return { ok: false, status: 403, reason: `路径命中拒绝名单：${hit}` }
  return { ok: true, real }
}

export function guardNewChild(
  roots: readonly string[],
  deny: readonly string[],
  home: string,
  parentReal: string,
  name: string,
): Guarded {
  if (name === '' || name === '.' || name === '..') return { ok: false, status: 400, reason: '名称非法' }
  if (name.includes('/') || name.includes('\\') || name.includes('\0')) {
    return { ok: false, status: 400, reason: '名称不能包含路径分隔符' }
  }
  if (Buffer.byteLength(name, 'utf8') > 255) return { ok: false, status: 400, reason: '名称过长（≤255 字节）' }
  const root = roots.find((r) => isInside(r, parentReal))
  if (root === undefined) return { ok: false, status: 403, reason: '父目录不在允许访问的根目录内' }
  const target = path.join(parentReal, name)
  if (!isInside(root, target)) return { ok: false, status: 403, reason: '目标路径越界' }
  const hit = denyHit(deny, home, target)
  if (hit !== undefined) return { ok: false, status: 403, reason: `路径命中拒绝名单：${hit}` }
  return { ok: true, real: target }
}

export function parentWithin(roots: readonly string[], current: string): string | null {
  const root = roots.find((r) => isInside(r, current))
  if (root === undefined) return null
  if (fold(root) === fold(current)) return null
  const parent = path.dirname(current)
  return isInside(root, parent) ? parent : null
}
