import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import type { PanelState, PanelStateV2, TabSummary } from '../shared/contracts.ts'
import { PANEL_POLL_MS, VERSION } from '../shared/constants.ts'
import { refreshNow, screenshotUrl, screenshotUrlForTab, subscribeState, supportsTabs } from './poll.ts'

export interface AgentBrowserPanelProps {
  sessionId?: string
}

export interface PanelHealth {
  version: string
  state?: PanelState
  error: string
  polls: number
  tabsSupported: boolean
}

declare global {
  interface Window {
    __dshAgentBrowserPanel?: PanelHealth
  }
}

function decodeForDisplay(value: string): string {
  if (!value.includes('%')) return value
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function activeTabOf(state: PanelState | undefined): string {
  const raw = (state as PanelStateV2 | undefined)?.activeTab
  return typeof raw === 'string' ? raw : ''
}

function stateKey(state: PanelState | undefined): string {
  if (state === undefined) return ''
  const raw = (state as { tabs?: unknown }).tabs
  const tabs = Array.isArray(raw) ? raw as TabSummary[] : []
  const tabPart = tabs.map(tab => `${tab.tabKey}:${tab.rev}:${tab.active ? 1 : 0}:${tab.url}|${tab.title}`).join(';')
  return [
    state.running ? 1 : 0,
    state.busy,
    state.rev,
    state.url,
    state.title,
    state.lastAction,
    state.lastError,
    (state as PanelStateV2).activeTab ?? '',
    tabPart,
  ].join('|')
}

export function AgentBrowserPanel(_props: AgentBrowserPanelProps): JSX.Element {
  const [state, setState] = useState<PanelState | undefined>(undefined)
  const [error, setError] = useState('')
  const [imageFailed, setImageFailed] = useState(false)
  const [previewTab, setPreviewTab] = useState('')
  const lastRev = useRef(0)
  const pollsRef = useRef(0)
  const lastKey = useRef('')

  useEffect(() => {
    const unsubscribe = subscribeState(snapshot => {
      pollsRef.current += 1
      const key = stateKey(snapshot.state)
      if (key !== lastKey.current) {
        lastKey.current = key
        setState(snapshot.state)
      }
      setError(prev => (prev === snapshot.error ? prev : snapshot.error))
      window.__dshAgentBrowserPanel = {
        version: VERSION,
        state: snapshot.state,
        error: snapshot.error,
        polls: pollsRef.current,
        tabsSupported: supportsTabs(snapshot.state),
      } satisfies PanelHealth
    }, { interval: PANEL_POLL_MS })
    return unsubscribe
  }, [])

  const tabs: TabSummary[] = useMemo(() => {
    const raw = (state as { tabs?: unknown } | undefined)?.tabs
    return Array.isArray(raw) ? raw as TabSummary[] : []
  }, [state])
  const preview: TabSummary | undefined = useMemo(() => {
    if (previewTab === '') return tabs.find(item => item.active) ?? tabs[0]
    return tabs.find(item => item.tabKey === previewTab) ?? tabs.find(item => item.active) ?? tabs[0]
  }, [tabs, previewTab])
  useEffect(() => {
    if (previewTab !== '' && !tabs.some(item => item.tabKey === previewTab)) setPreviewTab('')
  }, [tabs, previewTab])

  const shotRev = preview?.rev ?? state?.rev ?? 0

  useEffect(() => {
    const rev = shotRev
    if (rev !== lastRev.current) {
      lastRev.current = rev
      setImageFailed(false)
    }
  }, [shotRev])

  const onRefresh = useCallback(() => {
    setImageFailed(false)
    refreshNow()
  }, [])

  const shotSource = useMemo(() => {
    const rev = shotRev
    const followActive = preview === undefined || preview.tabKey === activeTabOf(state)
    if (rev <= 0) return ''
    return followActive ? screenshotUrl(rev) : screenshotUrlForTab(rev, preview?.tabKey ?? '')
  }, [preview, state, shotRev])

  const running = state?.running === true
  const url = preview !== undefined && tabs.length > 1 ? preview.url : (state?.url ?? '')
  const displayUrl = decodeForDisplay(url)
  const title = preview !== undefined && tabs.length > 1 ? preview.title : (state?.title ?? '')
  const rawLastAction = state?.lastAction ?? ''
  const lastAction = rawLastAction === '' ? '' : decodeForDisplay(rawLastAction)
  const statusLabel = running ? '运行中' : '未启动'
  const statusTone = running ? 'live' : 'idle'
  const showTabs = tabs.length > 1

  return (
    <div className="ab-root" data-dsh-agent-browser="panel">
      {showTabs ? (
        <div className="ab-tabs" role="tablist" aria-label="浏览器标签页">
          {tabs.map(tab => (
            <button
              key={tab.tabKey}
              type="button"
              role="tab"
              className="ab-tab"
              data-selected={String((preview?.tabKey ?? '') === tab.tabKey)}
              aria-selected={(preview?.tabKey ?? '') === tab.tabKey}
              title={`${tab.tabKey}｜${tab.title || tab.url}${tab.owned ? '' : '（页面行为打开）'}`}
              onClick={() => setPreviewTab(tab.tabKey)}
            >
              {tab.tabKey}·{tab.title === '' ? (tab.url === '' ? '新页' : tab.url) : tab.title}
            </button>
          ))}
        </div>
      ) : null}
      <div className="ab-head">
        <span className="ab-dot" data-tone={statusTone} aria-hidden="true" />
        <span className="ab-title" title={title}>{title === '' ? '（无标题）' : title}</span>
        <span className="ab-badge" data-tone={statusTone}>{statusLabel}</span>
      </div>
      <div className="ab-url" title={url}>{displayUrl === '' ? '（尚未打开页面）' : displayUrl}</div>
      <div className="ab-meta">
        <span className="ab-action">最近动作：{lastAction === '' ? '—' : lastAction}</span>
        <span>截图 #{state?.rev ?? 0}</span>
      </div>
      {error !== '' ? (
        <div className="ab-error" role="status">
          <strong>状态读取失败：</strong>{error}
          <button type="button" className="ab-btn" onClick={onRefresh}>重试</button>
        </div>
      ) : null}
      {state?.lastError !== undefined && state.lastError !== '' ? (
        <div className="ab-warn" role="status">最近一次工具错误：{state.lastError}</div>
      ) : null}
      <div className="ab-shot">
        {shotSource !== '' && !imageFailed ? (
          <img
            className="ab-img"
            src={shotSource}
            alt={`页面截图 #${state?.rev ?? 0}`}
            onError={() => setImageFailed(true)}
          />
        ) : (
          <div className="ab-empty">
            {shotSource === '' ? (
              <>
                <div>还没有截图。</div>
                <div>让 Agent 打开一个页面（`browser_open`）或截图（`browser_screenshot`），这里会显示最新画面。</div>
              </>
            ) : (
              <>
                <div>截图加载失败（宿主返回错误或已被清理）。</div>
                <button type="button" className="ab-btn" onClick={onRefresh}>重试</button>
              </>
            )}
          </div>
        )}
      </div>
      <div className="ab-foot">
        <span title={state?.profileDir ?? ''}>
          登录态：复用持久 profile{state?.profileDir !== undefined && state.profileDir !== '' ? `（${state.profileDir}）` : ''}
        </span>
        <span>凭据共享：{state?.shareCredentials === true ? '已开启（仅环境变量）' : '关闭'}</span>
        <span className="ab-polls">轮询 {pollsRef.current}</span>
      </div>
    </div>
  )
}
