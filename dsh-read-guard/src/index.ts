
import type { Context } from '@deepseek-ai/cordis'
import { judgeCommand, judgePath, loadPolicy, reasonFor, DEFAULT_POLICY, type Policy } from './rules.ts'

export { judgeCommand, judgePath, loadPolicy } from './rules.ts'
export type { Policy } from './rules.ts'

export const name = 'dsh-read-guard'

export const inject = ['tools']

const PATH_TOOLS: ReadonlyMap<string, { arg: string; mode: 'read' | 'write' }> = new Map([
  ['read', { arg: 'file_path', mode: 'read' }],
  ['read_image', { arg: 'file_path', mode: 'read' }],
  ['write', { arg: 'file_path', mode: 'write' }],
  ['edit', { arg: 'file_path', mode: 'write' }],
])

const COMMAND_TOOLS: ReadonlySet<string> = new Set(['bash', 'pwsh'])

const PATCH_TOOL = 'apply_patch'
const PATCH_ARG = 'input'
const PATCH_PATH_DIRECTIVE = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm

interface GuardedCall {
  readonly name: string
  readonly arguments: unknown
}

function field(args: unknown, key: string): string | undefined {
  if (typeof args !== 'object' || args === null) return undefined
  const value = (args as Record<string, unknown>)[key]
  return typeof value === 'string' ? value : undefined
}

export function judge(call: GuardedCall, policy: Policy = DEFAULT_POLICY): string | undefined {
  const pathRule = PATH_TOOLS.get(call.name)
  if (pathRule !== undefined) {
    const path = field(call.arguments, pathRule.arg)
    if (path === undefined) return undefined
    const hit = judgePath(path, pathRule.mode, policy)
    return hit === undefined ? undefined : reasonFor(hit, call.name)
  }

  if (COMMAND_TOOLS.has(call.name)) {
    const command = field(call.arguments, 'command')
    if (command === undefined) return undefined
    const hit = judgeCommand(command, policy)
    return hit === undefined ? undefined : reasonFor(hit, call.name)
  }

  if (call.name === PATCH_TOOL) {
    const patch = field(call.arguments, PATCH_ARG)
    if (patch === undefined) return undefined
    for (const match of patch.matchAll(PATCH_PATH_DIRECTIVE)) {
      const hit = judgePath(match[1] ?? '', 'write', policy)
      if (hit !== undefined) return reasonFor(hit, call.name)
    }
    return undefined
  }

  return undefined
}

interface ToolsGuardSurface {
  guard?: (guard: (call: GuardedCall) => string | undefined) => () => void
}

export interface Config {
  allowPaths?: string[]
  denyPaths?: string[]
  extraSensitiveDirs?: string[]
}

export function apply(ctx: Context, config: Config = {}): void {
  const policy = loadPolicy(config)
  const tools = (ctx as unknown as { tools?: ToolsGuardSurface }).tools
  if (typeof tools?.guard !== 'function') {
    throw new Error('dsh-read-guard: ctx.tools.guard is unavailable — the host does not expose the guard extension point')
  }
  tools.guard(call => {
    const reason = judge(call, policy)
    if (reason !== undefined) console.log(`[dsh-read-guard] denied ${call.name} → ${reason.slice(0, 160)}`)
    return reason
  })
  const extra = policy.allowPaths.length + policy.denyPaths.length + policy.extraSensitiveDirs.length
  console.log(`[dsh-read-guard] ready：read/read_image/write/edit/apply_patch 路径 + bash/pwsh 命令行`
    + (extra > 0 ? `（自定义策略 ${extra} 条：放行 ${policy.allowPaths.length} / 拦截 ${policy.denyPaths.length} / 附加敏感目录 ${policy.extraSensitiveDirs.length}）` : ''))
}
