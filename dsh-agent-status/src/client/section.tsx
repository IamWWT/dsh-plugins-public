import { useEffect, useMemo, useState, type JSX } from 'react'
import type { AgentStatusRow } from '../shared/contracts.ts'
import { PANEL_POLL_MS } from '../shared/constants.ts'
import { detailOf, formatElapsed } from './panel.tsx'
import { openTarget } from './actions.ts'
import { subscribe, type PollSnapshot } from './poll.ts'
import { agentsInTree, sessionRoot, type SessionScope } from './session-tree.ts'

export interface AgentOverviewSectionProps extends SessionScope {

  readonly presentation?: 'docked' | 'overlay'

  readonly dismissOverlay?: () => void
}

export interface OverviewTally {
  readonly running: number
  readonly idle: number
  readonly total: number
}

export function tallyOf(agents: readonly AgentStatusRow[]): OverviewTally {
  const running = agents.filter(row => row.status === 'running').length
  return { running, idle: agents.length - running, total: agents.length }
}

export function treeRows(agents: readonly AgentStatusRow[]): readonly { row: AgentStatusRow; depth: number }[] {
  const ids = new Set(agents.map(row => row.sessionId))
  const children = new Map<string, AgentStatusRow[]>()
  const roots: AgentStatusRow[] = []
  for (const row of agents) {
    const parent = row.parentSessionId && !ids.has(row.parentSessionId) ? row.rootSessionId : row.parentSessionId
    if (parent === undefined || parent === row.sessionId || !ids.has(parent)) {
      roots.push(row)
      continue
    }
    const bucket = children.get(parent)
    if (bucket === undefined) children.set(parent, [row])
    else bucket.push(row)
  }
  const byName = (a: AgentStatusRow, b: AgentStatusRow): number => a.name.localeCompare(b.name)
  const out: { row: AgentStatusRow; depth: number }[] = []
  const walk = (row: AgentStatusRow, depth: number): void => {
    out.push({ row, depth })
    for (const child of (children.get(row.sessionId) ?? []).sort(byName)) walk(child, depth + 1)
  }
  for (const root of roots.sort(byName)) walk(root, 0)
  return out
}

function useOverview({ sessionId, useSessions }: SessionScope) {
  const [snapshot, setSnapshot] = useState<PollSnapshot | undefined>(undefined)
  useEffect(() => subscribe((next) => { setSnapshot(next) }, { interval: PANEL_POLL_MS }), [])
  const rows = snapshot?.state?.agents
  const live = useMemo(() => new Map(rows?.map(row => [row.sessionId, row])), [rows])
  const root = useSessions(state => sessionRoot(sessionId, live, state.byId))
  const agents = useMemo(() => agentsInTree(live, root), [live, root])
  return { snapshot, agents }
}

function useLiveClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return undefined
    const timer = setInterval(() => { setNow(Date.now()) }, 1_000)
    return () => { clearInterval(timer) }
  }, [active])
  return now
}

function OverviewRow({ row, depth, at, now }: {
  readonly row: AgentStatusRow
  readonly depth: number
  readonly at: number | undefined
  readonly now: number
}): JSX.Element {
  const running = row.status === 'running'
  const elapsed = row.elapsedMs === undefined
    ? undefined
    : running && at !== undefined ? row.elapsedMs + Math.max(0, now - at) : row.elapsedMs
  return (
    <button
      type="button"
      className="ao-row"
      data-status={row.status}
      data-depth={depth}
      title={`${row.sessionId}${row.description === undefined ? '' : `\n${row.description}`}`}
      style={{ paddingLeft: `${8 + depth * 14}px` }}
      onClick={() => { openTarget({ sessionId: row.sessionId, ...row.parentSessionId === undefined ? {} : { parentSessionId: row.parentSessionId } }) }}
    >
      <span className="ao-dot" aria-hidden="true" />
      <span className="ao-main">
        <span className="ao-line">
          <span className="ao-name">{row.name}</span>
          {running ? <span className="ao-tag">在跑</span> : null}
        </span>
        <span className="ao-sub">{detailOf(row)}</span>
      </span>
      {elapsed === undefined ? null : <span className="ao-time">{formatElapsed(elapsed)}</span>}
    </button>
  )
}

export function AgentOverviewSection(props: AgentOverviewSectionProps): JSX.Element {
  const { snapshot, agents } = useOverview(props)
  const tally = tallyOf(agents)
  const now = useLiveClock(tally.running > 0)
  const rows = treeRows(agents)
  const onOpen = (): void => { if (props.presentation === 'overlay') props.dismissOverlay?.() }

  return (
    <div
      className="ao-root"
      data-agent-overview=""
      data-agent-scope="session-tree"
      data-density={props.presentation === 'overlay' ? 'overlay' : 'docked'}
      onClickCapture={onOpen}
    >
      <div className="ao-summary" data-tone={tally.running > 0 ? 'live' : 'idle'}>
        <span className="ao-summary-live">{tally.running}</span>
        <span className="ao-summary-word">个在干活</span>
        <span className="ao-sep">·</span>
        <span>{tally.idle} 个空闲</span>
        <span className="ao-sep">·</span>
        <span>共 {tally.total} 个</span>
      </div>
      {snapshot?.error === undefined || snapshot.error === ''
        ? null
        : <div className="ao-error">读不到宿主状态：{snapshot.error}</div>}
      <div className="ao-list">
        {rows.map(({ row, depth }) => (
          <OverviewRow key={row.sessionId} row={row} depth={depth} at={snapshot?.state?.at} now={now} />
        ))}
        {rows.length === 0
          ? <div className="ao-empty">{snapshot === undefined ? '正在读宿主状态…' : '本会话树暂无驻留 agent。'}</div>
          : null}
      </div>
    </div>
  )
}

export function AgentOverviewActions(props: SessionScope): JSX.Element | null {
  const { snapshot, agents } = useOverview(props)
  if (snapshot === undefined || agents.length === 0) return null
  const { running } = tallyOf(agents)
  return (
    <span className="ao-actions" data-tone={running > 0 ? 'live' : 'idle'}>
      {running > 0 ? `${running} 在跑` : '全部空闲'}
    </span>
  )
}
