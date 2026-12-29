import type { AgentStatusRow } from '../shared/contracts.ts'
import type { StatusCollector } from './state.ts'
import { TOOL_NAMES } from '../shared/constants.ts'

type DefineTool = (options: Record<string, unknown>) => unknown

export interface ToolsContextLike {
  tools?: { register(definition: unknown, options?: unknown): () => unknown }
  effect?: (setup: () => unknown, label?: string) => unknown
}

async function loadDefineTool(): Promise<DefineTool> {
  try {
    const mod = (await import('@deepseek-ai/dsh-tools')) as unknown as { defineTool?: DefineTool }
    if (typeof mod.defineTool === 'function') return mod.defineTool
  } catch {
  }
  return ((options: Record<string, unknown>) => options) as DefineTool
}

interface ToolExecLike {
  readonly signal?: AbortSignal
}

function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1_000)
  const minutes = Math.floor(totalSeconds / 60)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  if (days > 0) return `${days}d${String(hours % 24).padStart(2, '0')}h`
  if (hours > 0) return `${hours}h${String(minutes % 60).padStart(2, '0')}m`
  if (minutes > 0) return `${minutes}m${String(totalSeconds % 60).padStart(2, '0')}s`
  return `${totalSeconds}s`
}

function formatTokens(value: number): string {
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return `${Math.round(value / 100) / 10}k`
  return `${Math.round(value / 100_000) / 10}M`
}

export function formatRow(row: AgentStatusRow): string {
  const parts: string[] = []
  if (row.elapsedMs !== undefined && row.elapsedMs >= 1_000) parts.push(formatElapsed(row.elapsedMs))
  if (row.status === 'running') {
    parts.push(row.turn === undefined
      ? 'starting'
      : `turn ${row.turn} (${row.stepOpen === true ? 'step running' : 'between steps'})`)
  } else if (row.turn !== undefined) {
    parts.push(`turn ${row.turn}${row.completed === false ? ' failed' : row.completed === true ? ' done' : ''}`)
  }
  if (row.tokens !== undefined) parts.push(`${formatTokens(row.tokens)} tok`)
  if (row.pending !== undefined) parts.push(`${row.pending} queued`)
  return `${row.name} [${row.status}]${parts.length === 0 ? '' : ` ${parts.join(' · ')}`}`
    + `${row.description === undefined ? '' : ` — ${row.description}`}`
}

export async function registerTools(ctx: ToolsContextLike, collector: StatusCollector): Promise<number> {
  const tools = ctx.tools
  if (tools === undefined) {
    throw new Error('宿主未提供 tools 服务：无法注册 show_agent_status')
  }
  const defineTool = await loadDefineTool()
  const definition = defineTool({
    name: TOOL_NAMES.show,
    description:
      'Show the live agent status board in the user\'s right sidebar and return the same snapshot. '
      + 'It lists every agent alive in this process — the root and its descendants — with status, elapsed turn time, '
      + 'turn number, whether a step is still running, tokens spent, and queued messages. '
      + 'Use it when the user asks what is running, when you want to show progress instead of describing it, or when you '
      + 'need to decide whether a child is stuck. Read-only: it starts, wakes, and interrupts nothing. Agents no longer '
      + 'loaded in this process do not appear, so an empty board means nothing is running, not that work was lost.',
    parameters: {},
    isConcurrencySafe: () => true,
    output: {
      schema: { type: 'string' as const },
      render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: String(value) }],
    },
    async execute(_args: unknown, exec: unknown) {
      const signal = (exec as ToolExecLike | undefined)?.signal
      const snapshot = await collector.snapshot(signal)
      collector.requestOpen()
      const running = snapshot.agents.filter(row => row.status === 'running').length
      return [
        `已打开右侧栏「Agent 动态」面板：${running} 个在跑，共 ${snapshot.agents.length} 个存活 agent。`,
        ...snapshot.agents.map(formatRow),
      ].join('\n')
    },
  })
  tools.register(definition)
  return 1
}
