import { useEffect, useState, type JSX } from 'react'
import type { AgentStatusRow, AgentStatusSnapshot } from '../shared/contracts.ts'
import { PANEL_POLL_MS, VERSION } from '../shared/constants.ts'
import { openTarget } from './actions.ts'
import { refreshNow, subscribe, type PollSnapshot } from './poll.ts'

export interface AgentStatusPanelProps {
  sessionId?: string
}

export interface PanelHealth {
  version: string
  readonly state?: AgentStatusSnapshot
  readonly error: string
  polls: number
}

declare global {
  interface Window {
    __dshAgentStatusPanel?: PanelHealth
  }
}

export function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1_000)
  const minutes = Math.floor(totalSeconds / 60)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  if (days > 0) return `${days}d${String(hours % 24).padStart(2, '0')}h`
  if (hours > 0) return `${hours}h${String(minutes % 60).padStart(2, '0')}m`
  if (minutes > 0) return `${minutes}m${String(totalSeconds % 60).padStart(2, '0')}s`
  return `${totalSeconds}s`
}

export function formatTokens(value: number): string {
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return `${Math.round(value / 100) / 10}k`
  return `${Math.round(value / 100_000) / 10}M`
}

export function detailOf(row: AgentStatusRow): string {
  const parts: string[] = []
  if (row.status === 'running') {
    parts.push(row.turn === undefined
      ? '启动中'
      : `第 ${row.turn} 轮 · ${row.stepOpen === true ? '执行中' : '步骤间'}`)
  } else if (row.turn !== undefined) {
    parts.push(`第 ${row.turn} 轮${row.completed === false ? ' · 失败' : row.completed === true ? ' · 完成' : ''}`)
  }
  if (row.tokens !== undefined) parts.push(`${formatTokens(row.tokens)} tokens`)
  if (row.pending !== undefined) parts.push(`${row.pending} 条排队`)
  return parts.join(' · ')
}

export function AgentStatusPanel(_props: AgentStatusPanelProps): JSX.Element {
  const [snapshot, setSnapshot] = useState<PollSnapshot | undefined>(undefined)
  const [now, setNow] = useState(() => Date.now())
  const state = snapshot?.state
  const agents = state?.agents ?? []
  const running = agents.filter(row => row.status === 'running').length

  useEffect(() => {
    const unsubscribe = subscribe((next) => { setSnapshot(next) }, { interval: PANEL_POLL_MS })
    return unsubscribe
  }, [])

  useEffect(() => {
    if (running === 0) return undefined
    const timer = setInterval(() => { setNow(Date.now()) }, 1_000)
    return () => { clearInterval(timer) }
  }, [running])

  useEffect(() => {
    const health: PanelHealth = {
      version: VERSION,
      ...state === undefined ? {} : { state },
      error: snapshot?.error ?? '',
      polls: (window.__dshAgentStatusPanel?.polls ?? 0) + 1,
    }
    window.__dshAgentStatusPanel = health
  }, [snapshot, state])

  const elapsedOf = (row: AgentStatusRow): number | undefined => {
    if (row.elapsedMs === undefined) return undefined
    if (row.status !== 'running' || state === undefined) return row.elapsedMs
    return row.elapsedMs + Math.max(0, now - state.at)
  }

  return (
    <div className="as-root" data-dsh-agent-status="">
      <div className="as-head">
        <span className="as-dot" data-tone={running > 0 ? 'live' : 'idle'} />
        <span className="as-title">Agent 动态</span>
        <span className="as-badge" data-tone={running > 0 ? 'live' : 'idle'}>{running}/{agents.length}</span>
        <button type="button" className="as-btn" onClick={refreshNow}>刷新</button>
      </div>
      {snapshot?.error === undefined || snapshot.error === ''
        ? null
        : <div className="as-error">读不到宿主状态：{snapshot.error}</div>}
      <div className="as-list">
        {agents.map((row) => {
          const elapsed = elapsedOf(row)
          return (
            <button
              key={row.sessionId}
              type="button"
              className="as-row"
              data-status={row.status}
              title={row.sessionId}
              onClick={() => { openTarget({ sessionId: row.sessionId, ...row.parentSessionId === undefined ? {} : { parentSessionId: row.parentSessionId } }) }}
            >
              <span className="as-row-dot" />
              <span className="as-row-main">
                <span className="as-row-name">{row.name}</span>
                <span className="as-row-sub">{detailOf(row)}</span>
              </span>
              {elapsed === undefined ? null : <span className="as-row-time">{formatElapsed(elapsed)}</span>}
            </button>
          )
        })}
        {agents.length === 0
          ? <div className="as-empty">{snapshot === undefined ? '正在读宿主状态…' : '当前没有存活的 agent。'}</div>
          : null}
      </div>
      <div className="as-foot">
        {state === undefined ? '' : `采集于 ${new Date(state.at).toLocaleTimeString()} · 只显示本进程已驻留的 agent`}
      </div>
    </div>
  )
}
