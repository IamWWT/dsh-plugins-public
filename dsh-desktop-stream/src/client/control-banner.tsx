import type { CSSProperties, JSX } from 'react'
import { requestDisconnect, useControl } from './session.ts'

const barStyle: CSSProperties = {
  position: 'fixed',
  top: 0,
  left: 0,
  right: 0,
  zIndex: 9999,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 12,
  padding: '6px 12px',
  fontSize: 13,
  fontWeight: 600,
  background: 'var(--dsw-alias-state-error-primary)',
  color: 'var(--dsw-alias-label-primary-foreground)',
  pointerEvents: 'auto',
}

const disconnectStyle: CSSProperties = {
  height: 24,
  padding: '0 10px',
  borderRadius: 999,
  border: '1px solid var(--dsw-alias-label-primary-foreground)',
  background: 'transparent',
  color: 'var(--dsw-alias-label-primary-foreground)',
  font: 'inherit',
  fontSize: 12,
  fontWeight: 600,
  cursor: 'pointer',
}

export function ControlBanner(): JSX.Element | null {
  const state = useControl()
  if (!state.control) return null
  return (
    <div role="alert" data-desktop-stream-banner="control" style={barStyle}>
      <span>正在远程控制本机桌面 · {state.label}</span>
      <button type="button" style={disconnectStyle} onClick={() => { requestDisconnect() }}>
        一键断开
      </button>
    </div>
  )
}
