import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type JSX } from 'react'
import RFB from '../vendor/novnc/core/rfb.js'
import {
  ApiError, fetchAudit, fetchStatus, fetchWindows, h264WsUrl, postSession, reportInput, startStream, stopStream,
  streamWsUrl,
} from './api.ts'
import { EMPTY_STATS, H264Pane, channelLabel, type H264ClientStats } from './h264-pane.tsx'
import { bandwidthKBps, createDecodeMeter, type DecodeMeter, type DecodeStats } from './perf.ts'
import { getControlSnapshot, setControl, subscribeControl, useControl } from './session.ts'
import { isLoopbackHost, targetLabel } from '../shared/target.ts'
import type {
  AdaptReport, AuditEntry, DesktopStreamSettings, PresetId, StatusResult, WindowInfo, WindowsResult,
} from '../shared/contracts.ts'
import { SETTINGS_DEFAULTS } from '../shared/contracts.ts'
import { QUALITY_PRESETS, presetLabelText } from '../shared/presets.ts'
import { checkWebCodecs, type StreamChannel, type WebCodecsScope } from '../shared/h264.ts'
import { nextPollDelay } from '../shared/net.ts'

type Phase = 'idle' | 'starting' | 'connecting' | 'connected'

const INPUT_PING_MS = 2000

const POLL_MS = 3000

const buttonStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  height: '30px',
  padding: '0 12px',
  borderRadius: '6px',
  border: '1px solid var(--dsw-alias-border-l2)',
  background: 'var(--dsw-alias-bg-layer-1)',
  color: 'var(--dsw-alias-label-primary)',
  font: 'inherit',
  fontSize: '13px',
  cursor: 'pointer',
}

const smallButtonStyle: CSSProperties = { ...buttonStyle, height: 26, padding: '0 8px', fontSize: 12 }

const primaryStyle: CSSProperties = {
  ...buttonStyle,
  border: '1px solid transparent',
  background: 'var(--dsw-alias-button-primary-fill)',
  color: 'var(--dsw-alias-label-primary-foreground)',
}

const dangerStyle: CSSProperties = {
  ...buttonStyle,
  border: '1px solid var(--dsw-alias-state-error-primary)',
  color: 'var(--dsw-alias-state-error-primary)',
  background: 'transparent',
}

const activeToggleStyle: CSSProperties = {
  ...smallButtonStyle,
  border: '1px solid var(--dsw-alias-button-primary-fill)',
  color: 'var(--dsw-alias-label-primary)',
}

const disabledStyle: CSSProperties = { ...buttonStyle, opacity: 0.5, cursor: 'not-allowed' }

const selectStyle: CSSProperties = {
  height: 30,
  maxWidth: 360,
  minWidth: 200,
  padding: '0 8px',
  borderRadius: 6,
  border: '1px solid var(--dsw-alias-border-l2)',
  background: 'var(--dsw-alias-bg-layer-1)',
  color: 'var(--dsw-alias-label-primary)',
  font: 'inherit',
  fontSize: 13,
}

const compactSelectStyle: CSSProperties = {
  height: 26,
  padding: '0 6px',
  borderRadius: 6,
  border: '1px solid var(--dsw-alias-border-l2)',
  background: 'var(--dsw-alias-bg-layer-1)',
  color: 'var(--dsw-alias-label-primary)',
  font: 'inherit',
  fontSize: 12,
  minWidth: 0,
  maxWidth: 'min(230px, 62vw)',
  flex: '0 1 auto',
}

function Dot({ tone }: { tone: 'idle' | 'ok' | 'warn' | 'error' }): JSX.Element {
  const color = tone === 'ok'
    ? 'var(--dsw-alias-state-success-primary)'
    : tone === 'warn'
      ? 'var(--dsw-alias-state-warn-primary)'
      : tone === 'error'
        ? 'var(--dsw-alias-state-error-primary)'
        : 'var(--dsw-alias-state-idle-primary)'
  return <span style={{ width: 8, height: 8, borderRadius: 4, background: color, display: 'inline-block' }} />
}

function Diag({ label, value, title }: { label: string; value: string; title?: string }): JSX.Element {
  return (
    <span
      data-desktop-stream-diag={label}
      {...(title === undefined ? {} : { title })}
      style={{ display: 'inline-flex', alignItems: 'baseline', gap: 4, whiteSpace: 'nowrap' }}
    >
      <span style={{ color: 'var(--dsw-alias-label-tertiary)' }}>{label}</span>
      <span style={{ color: 'var(--dsw-alias-label-secondary)' }}>{value}</span>
    </span>
  )
}

function Notice({ tone, title, body, hint, children }: {
  tone: 'error' | 'warn' | 'info'
  title: string
  body?: string
  hint?: string
  children?: JSX.Element | null
}): JSX.Element {
  const border = tone === 'error'
    ? 'var(--dsw-alias-state-error-primary)'
    : tone === 'warn'
      ? 'var(--dsw-alias-state-warn-primary)'
      : 'var(--dsw-alias-border-l2)'
  return (
    <div style={{
      border: `1px solid ${border}`,
      borderRadius: 8,
      padding: '10px 12px',
      background: 'var(--dsw-alias-bg-layer-1)',
      display: 'grid',
      gap: 4,
      fontSize: 13,
    }}
    >
      <strong style={{ color: 'var(--dsw-alias-label-primary)', fontWeight: 600 }}>{title}</strong>
      {body === undefined ? null : <span style={{ color: 'var(--dsw-alias-label-secondary)' }}>{body}</span>}
      {hint === undefined ? null : <code style={{ color: 'var(--dsw-alias-label-tertiary)', fontSize: 12 }}>{hint}</code>}
      {children ?? null}
    </div>
  )
}

function ControlConfirm({ timeoutMinutes, onCancel, onConfirm }: {
  timeoutMinutes: number
  onCancel: () => void
  onConfirm: () => void
}): JSX.Element {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="确认接管控制"
      style={{
        position: 'absolute',
        inset: 0,
        background: 'var(--dsw-alias-bg-mask-1)',
        display: 'grid',
        placeItems: 'center',
        zIndex: 10,
      }}
    >
      <div style={{
        width: 'min(460px, 92%)',
        background: 'var(--dsw-alias-bg-overlay)',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: 12,
        padding: 18,
        display: 'grid',
        gap: 12,
        boxShadow: 'var(--dsw-elevation-overlay)',
      }}
      >
        <strong style={{ fontSize: 15, color: 'var(--dsw-alias-label-primary)' }}>确认接管本机桌面？</strong>
        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6, color: 'var(--dsw-alias-label-secondary)' }}>
          你现在可以操作本机桌面（鼠标、键盘、剪贴板以外的一切输入都会真的落到这台机器上）。
          {timeoutMinutes} 分钟无输入会自动退回只读；点「断开」立即停流。
        </p>
        <p style={{ margin: 0, fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' }}>
          页面顶部会常驻红色提示条，随时可一键断开。
        </p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" style={buttonStyle} onClick={onCancel}>取消</button>
          <button type="button" style={primaryStyle} onClick={onConfirm}>我确认，接管控制</button>
        </div>
      </div>
    </div>
  )
}

function pageIsLoopback(): boolean {
  if (typeof location === 'undefined') return false
  return isLoopbackHost(location.host)
}

function windowLabel(item: WindowInfo): string {
  const size = item.geometry === undefined ? '' : ` · ${item.geometry.width}×${item.geometry.height}`
  return `${item.title}${size}${item.likelySelf ? '（可能是你自己）' : ''}`
}

export function DesktopStreamPanel(): JSX.Element {
  const [status, setStatus] = useState<StatusResult | null>(null)
  const [phase, setPhase] = useState<Phase>('idle')
  const [mode, setMode] = useState<'readonly' | 'control'>('readonly')

  const [error, setError] = useState<{ message: string; hint?: string; retry?: () => void } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [latencyMs, setLatencyMs] = useState<number | null>(null)
  const [resolution, setResolution] = useState<string | null>(null)
  const [audit, setAudit] = useState<AuditEntry[] | null>(null)
  const [auditPath, setAuditPath] = useState<string | null>(null)
  const [showAudit, setShowAudit] = useState(false)

  const [windows, setWindows] = useState<WindowsResult | null>(null)

  const [pickedId, setPickedId] = useState<string | null>(null)

  const [showSelfTabs, setShowSelfTabs] = useState(false)

  const [fit, setFit] = useState(true)

  const [windowsBusy, setWindowsBusy] = useState(false)

  const [bwKBps, setBwKBps] = useState<number | null>(null)

  const [channelRttMs, setChannelRttMs] = useState<number | null>(null)

  const [decode, setDecode] = useState<DecodeStats>({ samples: 0, medianMs: null, lastMs: null, frames: 0 })

  const [sessionBusy, setSessionBusy] = useState(false)

  const [adaptMask, setAdaptMask] = useState<string | null>(null)

  const [channel, setChannel] = useState<StreamChannel>('vnc')

  const [h264, setH264] = useState<H264ClientStats>({ ...EMPTY_STATS })

  const [h264Url, setH264Url] = useState<string | null>(null)

  const [h264MountKey, setH264MountKey] = useState(0)

  const [channelNotice, setChannelNotice] = useState<{ message: string; hint?: string } | null>(null)

  const hostRef = useRef<HTMLDivElement | null>(null)
  const rfbRef = useRef<RFB | null>(null)
  const socketRef = useRef<WebSocket | null>(null)
  const modeRef = useRef<'readonly' | 'control'>('readonly')
  const lastInputRef = useRef<number>(0)
  const lastPingRef = useRef<number>(0)
  const mountedRef = useRef<boolean>(true)

  const handledRef = useRef<number>(0)

  const pickedRef = useRef<string | null>(null)

  const touchedRef = useRef<boolean>(false)
  const fitRef = useRef<boolean>(true)

  const settingsRef = useRef<DesktopStreamSettings | null>(null)

  const channelRef = useRef<StreamChannel>('vnc')

  const channelTouchedRef = useRef<boolean>(false)

  const wantStreamRef = useRef<boolean>(false)

  const connectRef = useRef<((target: 'readonly' | 'control') => Promise<void>) | null>(null)

  const meterRef = useRef<DecodeMeter | null>(null)

  const bytesRef = useRef<{ bytes: number; at: number } | null>(null)

  const seenAdaptRef = useRef<string | null>(null)

  const reconnectRef = useRef<{ at: number; count: number }>({ at: 0, count: 0 })

  const autoReconnectRef = useRef<((reason: string) => void) | null>(null)

  const pollFailuresRef = useRef<number>(0)

  const phaseRef = useRef<Phase>('idle')
  const hostRunningRef = useRef<boolean>(false)
  const controlState = useControl()

  const settings: DesktopStreamSettings | null = status?.settings ?? null
  const idleMinutes = settings?.idleTimeoutMinutes ?? 5
  const windowsReady = windows?.available === true

  const reportError = useCallback((caught: unknown, retry?: () => void): void => {
    const retryable = caught instanceof ApiError && caught.retryable === true
    if (caught instanceof ApiError) {
      setError({
        message: caught.message,
        ...(caught.hint === undefined ? {} : { hint: caught.hint }),
        ...(retryable && retry !== undefined ? { retry } : {}),
      })
      return
    }
    setError({
      message: caught instanceof Error ? caught.message : String(caught),
      ...(retry === undefined ? {} : { retry }),
    })
  }, [])

  const refresh = useCallback(async (): Promise<boolean> => {
    try {
      const startedAt = performance.now()
      const next = await fetchStatus()
      const elapsed = performance.now() - startedAt

      if (!mountedRef.current) return true
      setChannelRttMs(Math.round(elapsed))
      settingsRef.current = next.settings
      setStatus(next)
      const bytes = next.clients.reduce((sum, client) => sum + client.bytesToClient, 0)
      const previous = bytesRef.current
      const now = Date.now()
      bytesRef.current = { bytes, at: now }
      if (previous !== null && next.clients.length > 0) {
        setBwKBps(bandwidthKBps(bytes - previous.bytes, now - previous.at))
      } else if (next.clients.length === 0) {
        setBwKBps(null)
      }
      hostRunningRef.current = next.running

      const adaptChangeAt = next.adapt?.lastChangeAt ?? null
      if (adaptChangeAt !== null && adaptChangeAt !== seenAdaptRef.current) {
        const first = seenAdaptRef.current === null
        seenAdaptRef.current = adaptChangeAt
        if (!first && autoReconnectRef.current !== null) {
          autoReconnectRef.current(next.adapt?.reason ?? '网络自适应已调整画质档位')
        }
      }

      if (modeRef.current === 'control' && next.channel !== undefined && next.viewOnly) {
        modeRef.current = 'readonly'
        setMode('readonly')
        setControl(false)
        setToast(next.autoRevoke?.reason === 'idle'
          ? `已 ${idleMinutes} 分钟无输入，宿主自动退回只读`
          : '宿主已把会话切回只读')
      }
      return true
    } catch (caught) {
      reportError(caught, () => { void refresh() })
      return false
    }
  }, [idleMinutes, reportError])

  const loadWindows = useCallback(async (autoPick: boolean): Promise<void> => {
    setWindowsBusy(true)
    try {
      const report = await fetchWindows()
      if (!mountedRef.current) return
      setWindows(report)
      if (!autoPick || touchedRef.current) return
      const defaultTarget = settingsRef.current?.defaultTarget ?? SETTINGS_DEFAULTS.defaultTarget
      if (defaultTarget !== 'window') return
      const candidates = report.windows.filter((item) => !item.likelySelf)
      const active = report.activeWindowId === undefined
        ? undefined
        : candidates.find((item) => item.id === report.activeWindowId)
      const preferred = active ?? candidates[0]
      if (preferred === undefined) return
      pickedRef.current = preferred.id
      setPickedId(preferred.id)
    } catch (caught) {
      reportError(caught)
    } finally {
      if (mountedRef.current) setWindowsBusy(false)
    }
  }, [reportError])

  const teardown = useCallback((): void => {

    meterRef.current?.dispose()
    meterRef.current = null
    setDecode({ samples: 0, medianMs: null, lastMs: null, frames: 0 })
    bytesRef.current = null
    setBwKBps(null)
    const rfb = rfbRef.current
    rfbRef.current = null
    if (rfb !== null) {
      try {
        rfb.disconnect()
      } catch {

      }
    }
    const socket = socketRef.current
    socketRef.current = null
    if (socket !== null) {
      try {
        socket.close()
      } catch {

      }
    }

    setH264Url(null)
    setH264({ ...EMPTY_STATS })
    setResolution(null)
    setControl(false)
  }, [])

  const disconnect = useCallback(async (explicit: boolean): Promise<void> => {
    wantStreamRef.current = false
    teardown()
    setPhase('idle')
    try {
      const result = await stopStream()
      if (mountedRef.current) {
        setStatus(result.status)

        setToast(explicit ? '已断开，宿主已停流（x11vnc 已退出）' : null)
      }
    } catch (caught) {
      reportError(caught)
    }
  }, [reportError, teardown])

  const connectH264 = useCallback((pickedWindowId: string | null, target: 'readonly' | 'control'): void => {
    const support = checkWebCodecs(globalThis as unknown as WebCodecsScope)
    if (!support.supported) {

      setChannelNotice({ message: support.reason ?? 'WebCodecs 不可用', ...(support.hint === undefined ? {} : { hint: support.hint }) })
      setChannel('vnc')
      channelRef.current = 'vnc'
      setToast('已自动切回兼容（VNC）通道：这个浏览器不支持 WebCodecs')
      return
    }
    modeRef.current = target
    wantStreamRef.current = true
    setMode(target)
    setControl(target === 'control')
    setPhase('connecting')
    setH264({ ...EMPTY_STATS })
    setH264MountKey((value) => value + 1)

    setH264Url(h264WsUrl(pickedWindowId, target === 'control'))

    void stopStream().catch(() => undefined)
  }, [])

  const connect = useCallback(async (target: 'readonly' | 'control'): Promise<void> => {
    setError(null)
    setToast(null)
    wantStreamRef.current = true

    const pickedWindow = windowsReady ? (pickedRef.current ?? null) : null
    if (channelRef.current === 'h264') {
      connectH264(pickedWindow, target)
      return
    }
    setPhase('starting')
    modeRef.current = target
    setMode(target)
    setControl(target === 'control')

    const windowId = windowsReady ? (pickedRef.current ?? undefined) : undefined
    try {
      const started = await startStream(target === 'readonly', windowId)
      if (!mountedRef.current) return
      setStatus(started)
      if (started.target.kind === 'window') {
        pickedRef.current = started.target.windowId
        setPickedId(started.target.windowId)
      } else {
        pickedRef.current = null
        setPickedId(null)
      }
      if (!started.running || started.password === undefined) {
        throw new ApiError('宿主没有返回运行中的 RFB 会话', '稍后重试；若持续失败看「审计」里的 start 记录')
      }
      const host = hostRef.current
      if (host === null) throw new ApiError('画布容器尚未挂载')
      setPhase('connecting')
      const socket = new WebSocket(streamWsUrl())
      socket.binaryType = 'arraybuffer'
      socketRef.current = socket
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { reject(new ApiError('WebSocket 连接超时（8s）', '检查宿主日志；隧道下确认 allowLan 已开启')) }, 8000)
        socket.addEventListener('open', () => { clearTimeout(timer); resolve() }, { once: true })
        socket.addEventListener('error', () => {
          clearTimeout(timer)
          reject(new ApiError('WebSocket 被拒绝', '未登录（401）/ 来源不被信任（403）/ 未开启 allowLan；见「审计」'))
        }, { once: true })
        socket.addEventListener('close', (event) => {
          clearTimeout(timer)
          if (event.code !== 1000) reject(new ApiError(`WebSocket 关闭（code=${event.code}）`, '宿主可能已停流或重启了 x11vnc'))
        }, { once: true })
      })
      const rfb = new RFB(host, socket, {
        credentials: { password: started.password },
        shared: true,
        viewOnly: target === 'readonly',
      })

      rfb.qualityLevel = started.effective.jpegQuality
      rfb.compressionLevel = started.effective.compress

      rfb.scaleViewport = fitRef.current
      rfb.clipViewport = !fitRef.current
      rfb.focusOnClick = true
      rfb.background = 'transparent'
      rfbRef.current = rfb

      meterRef.current?.dispose()
      meterRef.current = createDecodeMeter(rfb)

      const isCurrent = (): boolean => mountedRef.current && rfbRef.current === rfb
      rfb.addEventListener('connect', () => {
        if (!isCurrent()) return
        setPhase('connected')
        const width = rfb._fbWidth ?? 0
        const height = rfb._fbHeight ?? 0
        setResolution(width > 0 && height > 0 ? `${width}×${height}` : '已连接')
        lastInputRef.current = Date.now()
        void refresh()
      })
      rfb.addEventListener('disconnect', () => {
        if (!isCurrent()) return
        setPhase('idle')
        setResolution(null)
        setControl(false)

        if (hostRunningRef.current) autoReconnectRef.current?.('画布连接被打断，正在重连')
      })
    } catch (caught) {

      reportError(caught, () => { void connect(modeRef.current) })
      setPhase('idle')
      teardown()

      try {
        await stopStream()
      } catch {

      }
    }
  }, [connectH264, refresh, reportError, teardown, windowsReady])

  useEffect(() => {
    connectRef.current = connect
  }, [connect])

  const switchMode = useCallback(async (target: 'readonly' | 'control'): Promise<void> => {
    teardown()
    setPhase('idle')
    await connect(target)
  }, [connect, teardown])

  const autoReconnect = useCallback(async (reason: string): Promise<void> => {
    const now = Date.now()
    if (now - reconnectRef.current.at > 30_000) reconnectRef.current = { at: now, count: 0 }
    if (reconnectRef.current.count >= 3) {
      setAdaptMask(null)
      setToast(`${reason}；自动重连次数过多，请手动点「连接」`)
      return
    }
    reconnectRef.current = { at: now, count: reconnectRef.current.count + 1 }
    setAdaptMask(reason)

    await new Promise<void>((resolve) => { setTimeout(resolve, 700) })
    if (!mountedRef.current) return
    teardown()
    setPhase('idle')
    const reconnect = connectRef.current
    if (reconnect === null) {
      setAdaptMask(null)
      return
    }
    await reconnect(modeRef.current)
    if (!mountedRef.current) return
    setAdaptMask(null)
    setToast(`${reason}（已重连）`)
  }, [teardown])

  useEffect(() => { connectRef.current = connect }, [connect])
  useEffect(() => { autoReconnectRef.current = (reason: string) => { void autoReconnect(reason) } }, [autoReconnect])
  useEffect(() => { phaseRef.current = phase }, [phase])

  const switchChannel = useCallback(async (next: StreamChannel): Promise<void> => {
    if (next === channelRef.current) return
    channelTouchedRef.current = true
    const wasActive = phase === 'connected' || phase === 'starting' || phase === 'connecting'
    teardown()
    setPhase('idle')
    setChannel(next)
    channelRef.current = next
    setChannelNotice(null)

    setToast(next === 'h264'
      ? (modeRef.current === 'control'
        ? '已切到流畅（H.264 60fps）通道：控制模式保留（点击/拖动/按键照常发到桌面）'
        : '已切到流畅（H.264 60fps）通道：只读；要操作桌面点「接管控制」并确认')
      : `已切到兼容（VNC）通道${modeRef.current === 'control' ? '（控制模式保留）' : ''}`)
    try {

      await stopStream()
    } catch {

    }
    if (wasActive) await connect(modeRef.current)
  }, [connect, phase, teardown])

  const handleH264Stats = useCallback((next: H264ClientStats): void => { setH264(next) }, [])

  const handleH264Live = useCallback((info: { resolution: string; codec: string }): void => {
    setPhase('connected')
    setResolution(info.resolution)
    const controlling = modeRef.current === 'control'
    setControl(controlling)
    setToast(`流畅通道已连接：${info.resolution} · ${info.codec}（${controlling ? '控制中' : '只读'}）`)
    void refresh()
  }, [refresh])

  const handleH264ControlRevoked = useCallback((reason: string): void => {
    modeRef.current = 'readonly'
    setMode('readonly')
    setControl(false)
    lastInputRef.current = Date.now()
    setToast(`${reason}（已退回只读；要操作桌面就再点「接管控制」）`)
  }, [])

  const handleH264Closed = useCallback((): void => {
    setPhase('idle')
  }, [])

  const handleH264Fallback = useCallback((reason: string, hint?: string): void => {
    setChannelNotice({ message: reason, ...(hint === undefined ? {} : { hint }) })
    setChannel('vnc')
    channelRef.current = 'vnc'
    setH264Url(null)
    setH264({ ...EMPTY_STATS })
    setPhase('idle')
    setToast(`H.264 通道不可用，已自动切回兼容（VNC）：${reason}`)

    if (wantStreamRef.current) void connectRef.current?.('readonly')
  }, [])

  const handleH264Warn = useCallback((message: string, hint?: string): void => {
    setToast(hint === undefined ? message : `${message}——${hint}`)
  }, [])

  const changeTarget = useCallback((next: string | null): void => {
    touchedRef.current = true
    pickedRef.current = next
    setPickedId(next)
    const label = next === null
      ? '整屏（同机访问会出现镜像套娃）'
      : `窗口「${windows?.windows.find((item) => item.id === next)?.title ?? `#${next}`}」`

    const active = phase === 'connected' || phase === 'starting' || phase === 'connecting'
    if (active || status?.running === true) {
      setToast(`目标已切换为${label}，正在重启串流…`)
      void switchMode(modeRef.current)
      return
    }
    setToast(`目标已切换为${label}；点「连接（只读）」开始`)
  }, [phase, status?.running, switchMode, windows])

  const switchToWindowMode = useCallback((): void => {
    const candidates = windows?.windows.filter((item) => !item.likelySelf) ?? []
    const preferred = candidates.find((item) => item.id === windows?.activeWindowId) ?? candidates[0]
    if (preferred === undefined) {
      void loadWindows(false)
      setToast('没找到可用的非浏览器窗口：先打开一个终端/App，再点「刷新窗口」重试')
      return
    }
    changeTarget(preferred.id)
  }, [changeTarget, loadWindows, windows])

  const applySession = useCallback(async (patch: Parameters<typeof postSession>[0], label: string): Promise<void> => {
    setSessionBusy(true)
    setError(null)
    const before = status?.effective ?? null
    try {
      const next = await postSession(patch)
      if (!mountedRef.current) return
      setStatus(next)
      setToast(label)
      const after = next.effective
      const changed = before === null
        || before.scale !== after.scale
        || before.frameRate !== after.frameRate
        || before.quality !== after.quality
      const active = phase === 'connected' || phase === 'starting' || phase === 'connecting'
      if (active && changed) await switchMode(modeRef.current)
    } catch (caught) {
      reportError(caught)
    } finally {
      if (mountedRef.current) setSessionBusy(false)
    }
  }, [phase, reportError, status?.effective, switchMode])

  const noteInput = useCallback((): void => {
    lastInputRef.current = Date.now()
    if (modeRef.current !== 'control') return
    if (channelRef.current === 'h264') return
    const now = Date.now()
    if (now - lastPingRef.current < INPUT_PING_MS) return
    lastPingRef.current = now
    const started = performance.now()
    void reportInput()
      .then(() => {
        if (!mountedRef.current) return
        setLatencyMs(Math.round(performance.now() - started))
      })
      .catch(() => {

      })
  }, [])

  useEffect(() => {
    mountedRef.current = true
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const loop = async (): Promise<void> => {
      const ok = await refresh()
      if (cancelled || !mountedRef.current) return
      pollFailuresRef.current = ok ? 0 : pollFailuresRef.current + 1
      timer = setTimeout(() => { void loop() }, nextPollDelay(pollFailuresRef.current, POLL_MS))
    }
    void loadWindows(true)
    void loop()
    const sampler = setInterval(() => {
      const meter = meterRef.current
      if (meter === null) return
      setDecode(meter.stats())
    }, 300)
    return () => {
      cancelled = true
      mountedRef.current = false
      if (timer !== null) clearTimeout(timer)
      clearInterval(sampler)
    }
  }, [loadWindows, refresh])

  useEffect(() => {
    fitRef.current = fit
    const rfb = rfbRef.current
    if (rfb === null) return
    rfb.scaleViewport = fit
    rfb.clipViewport = !fit
  }, [fit, phase])

  useEffect(() => {
    channelRef.current = channel
  }, [channel])

  useEffect(() => {
    if (status === null || channelTouchedRef.current) return
    const want: StreamChannel = status.settings.h264.enabled ? 'h264' : 'vnc'
    if (want === 'h264') {
      const support = checkWebCodecs(globalThis as unknown as WebCodecsScope)
      if (!support.supported) {

        setChannelNotice((current) => current ?? {
          message: support.reason ?? 'WebCodecs 不可用',
          ...(support.hint === undefined ? {} : { hint: support.hint }),
        })
        return
      }
    }
    if (want !== channel) {
      setChannel(want)
      channelRef.current = want
    }
  }, [channel, status])

  useEffect(() => {
    const timer = setInterval(() => {
      if (modeRef.current !== 'control' || phase !== 'connected') return
      const limit = idleMinutes * 60_000
      if (Date.now() - lastInputRef.current < limit) return
      setToast(`已 ${idleMinutes} 分钟无输入，自动退回只读`)
      void switchMode('readonly')
    }, 5000)
    return () => { clearInterval(timer) }
  }, [idleMinutes, phase, switchMode])

  useEffect(() => subscribeControl(() => {
    const snapshot = getControlSnapshot()
    if (snapshot.disconnectRequests <= handledRef.current) return
    handledRef.current = snapshot.disconnectRequests
    void disconnect(true)
  }), [disconnect])

  useEffect(() => () => {
    teardown()
    void stopStream().catch(() => undefined)
  }, [teardown])

  const connected = phase === 'connected'
  const busy = phase === 'starting' || phase === 'connecting'
  const envReady = status?.environment.ready ?? false
  const allowControl = settings?.allowControl ?? true

  const h264Active = channel === 'h264'
  const canControl = connected && allowControl && envReady
  const channelText = channelLabel(channel)
  const selfMirror = status?.sameDisplaySelf === true
  const pageLoopback = pageIsLoopback()

  const preMirror = !selfMirror && pickedId === null && pageLoopback && busy
  const hiddenSelfCount = windows?.windows.filter((item) => item.likelySelf).length ?? 0
  const visibleWindows = (windows?.windows ?? []).filter((item) => showSelfTabs || !item.likelySelf)
  const currentTargetText = status?.target === undefined
    ? (pickedId === null ? '整屏' : `窗口 #${pickedId}`)
    : targetLabel(status.target)

  const effective = status?.effective ?? null

  const geometry = status?.targetGeometry

  const adapt: AdaptReport | null = status?.adapt ?? null

  const presetValue: PresetId | '' = effective?.preset ?? ''

  const followText = effective === null
    ? '设置值'
    : `${String(effective.scale)}×·${String(effective.frameRate)}fps·${effective.quality}`

  const adaptReason = adapt?.reason ?? null

  const encodingText = effective === null
    ? '—'
    : `tight · jpeg ${effective.jpegQuality} · comp ${effective.compress}${effective.encoderFlags ? '' : '（经伪编码）'}`
  const scaleText = effective === null
    ? '—'
    : (effective.scale === 1 ? '1×（不缩放）' : `${effective.scale}×`)

  const diagResolution = h264Active ? (h264.resolution ?? '—') : (resolution ?? '—')
  const diagScale = h264Active ? '原生（不缩放）' : scaleText
  const diagFps = h264Active
    ? (h264.fps > 0 ? String(h264.fps) : '—')
    : (effective === null ? '—' : String(effective.frameRate))
  const diagEncoding = h264Active
    ? `H.264 · x264 ${status?.h264.preset ?? 'veryfast'}${h264.codec === undefined ? '' : ` · ${h264.codec}`}`
    : encodingText
  const diagBandwidth = h264Active
    ? (h264.kbps > 0 ? `${h264.kbps} KB/s` : '—')
    : (bwKBps === null ? '—' : `${bwKBps} KB/s`)
  const diagDecode = h264Active ? h264.decodeMs : decode.medianMs

  const openAudit = useCallback(async (): Promise<void> => {
    setShowAudit(true)
    try {
      const result = await fetchAudit(40)
      setAudit(result.entries)
      setAuditPath(result.logPath)
    } catch (caught) {
      reportError(caught)
    }
  }, [reportError])

  const phaseText = useMemo(() => {
    if (phase === 'starting') return '宿主启动中…'
    if (phase === 'connecting') return h264Active ? '连接流畅通道…' : '连接画布…'
    if (connected) {
      if (h264Active) return mode === 'control' ? '已连接 · 可控制（H.264）' : '已连接 · 只读（H.264）'
      return mode === 'control' ? '已连接 · 可控制' : '已连接 · 只读'
    }
    return status?.running === true ? '宿主在跑，画布未连' : '未连接'
  }, [connected, h264Active, mode, phase, status?.running])

  const refreshWindows = useCallback((): void => {
    touchedRef.current = false
    void loadWindows(false)
  }, [loadWindows])

  return (
    <div

      data-desktop-stream-phase={phase}
      data-desktop-stream-mode={mode}
      data-desktop-stream-target={pickedId === null ? 'screen' : 'window'}
      data-desktop-stream-fit={fit ? 'fit' : 'actual'}
      data-desktop-stream-self-mirror={selfMirror ? 'on' : 'off'}
      data-desktop-stream-channel={channel}
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
        position: 'relative',
      }}
    >
      <div style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        flexWrap: 'wrap',
        padding: '8px 12px',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-2)',
      }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <Dot tone={connected ? (mode === 'control' ? 'warn' : 'ok') : status?.running === true ? 'warn' : 'idle'} />
          {phaseText}
        </span>
        {}
        <label
          data-desktop-stream-preset="1"
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0, flex: '0 1 auto' }}
        >
          <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary)', whiteSpace: 'nowrap' }}>画质</span>
          <select
            aria-label="画质档位"
            data-desktop-stream-preset-select="1"
            style={compactSelectStyle}
            value={presetValue}
            disabled={sessionBusy}
            onChange={(event) => {
              const raw = event.target.value
              if (raw === '') {
                void applySession({ preset: null }, '画质档位已回到设置值')
                return
              }
              const preset = QUALITY_PRESETS.find((item) => item.id === raw)
              void applySession(
                { preset: raw as PresetId },
                preset === undefined
                  ? '画质档位已切换'
                  : `画质档位：${presetLabelText(preset, geometry)}（本会话生效，60 秒内不自动调整）`,
              )
            }}
            title="画质档位：每档同时改缩放/帧率/画质（一次重启生效）。手动选档后 60 秒内不会被自动调整覆盖"
          >
            <option value="">跟随设置（{followText}）</option>
            {QUALITY_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>{presetLabelText(preset, geometry)}</option>
            ))}
          </select>
        </label>
        {adaptReason === null ? null : (
          <span
            data-desktop-stream-adapt={adapt === null ? 'off' : adapt.locked ? 'locked' : adapt.level === null ? 'idle' : 'on'}
            style={{ fontSize: 12, color: 'var(--dsw-alias-state-warn-label)', minWidth: 0 }}
          >
            {adaptReason}
          </span>
        )}
        {adapt?.locked === true ? (
          <button
            type="button"
            data-desktop-stream-unlock="1"
            style={{ ...compactSelectStyle, height: 22, padding: '0 8px', cursor: 'pointer' }}
            disabled={sessionBusy}
            onClick={() => { void applySession({ unlock: true }, '已恢复自适应（网络变化时会再次自动调档）') }}
            title="立即解除锁定，让自适应重新生效"
          >
            恢复自适应
          </button>
        ) : null}
        {status?.running === true ? (
          <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
            目标：{currentTargetText}
          </span>
        ) : null}
        {status?.port === undefined ? null : (
          <code style={{ fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' }}>127.0.0.1:{status.port}</code>
        )}
        <span style={{ flex: 1 }} />
        {connected ? null : (
          <button
            type="button"
            style={busy || !envReady ? disabledStyle : primaryStyle}
            disabled={busy || !envReady}
            onClick={() => { void connect('readonly') }}
            title={!envReady ? (status?.notices[0] ?? '前置未就绪') : '以只读方式观看本机桌面（按上方选中的目标）'}
          >
            {busy ? '连接中…' : '连接（只读）'}
          </button>
        )}
        {connected && mode === 'readonly' ? (
          <button
            type="button"
            style={canControl ? buttonStyle : disabledStyle}
            disabled={!canControl}
            onClick={() => { setConfirmOpen(true) }}
            title={canControl
              ? (h264Active
                ? '接管鼠标键盘（需二次确认）；H.264 通道的输入由宿主用 xdotool 注入到串流目标'
                : '接管鼠标键盘（需二次确认）')
              : (!allowControl ? '设置里已关闭「允许控制」' : '环境未就绪')}
          >
            接管控制
          </button>
        ) : null}
        {connected && mode === 'control' ? (
          <button type="button" style={buttonStyle} onClick={() => { void switchMode('readonly') }}>退回只读</button>
        ) : null}
        {connected ? (
          <button type="button" style={buttonStyle} onClick={() => { void hostRef.current?.requestFullscreen?.() }}>全屏</button>
        ) : null}
        {connected || status?.running === true ? (
          <button type="button" style={dangerStyle} onClick={() => { void disconnect(true) }}>断开</button>
        ) : null}
        <button type="button" style={buttonStyle} onClick={() => { void openAudit() }}>审计</button>
        {}
        <button
          type="button"
          data-desktop-stream-channel-switch="1"
          data-desktop-stream-channel-current={channel}
          style={h264Active ? activeToggleStyle : smallButtonStyle}
          disabled={busy}
          onClick={() => { void switchChannel(h264Active ? 'vnc' : 'h264') }}
          title={channelText.title}
        >
          通道：{channelText.current} ⇄ 切到{channelText.other}
        </button>
        <span style={{ fontSize: 12, color: 'var(--dsw-alias-label-tertiary)', display: 'inline-flex', gap: 10 }}>
          {status === null ? null : <span>{status.clients.length} 个连接</span>}
          {latencyMs === null ? null : <span>输入上报 {latencyMs}ms</span>}
        </span>
      </div>

      {}
      <div
        data-desktop-stream-diagnostics="1"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          flexWrap: 'wrap',
          padding: '4px 12px 6px',
          borderBottom: '1px solid var(--dsw-alias-border-l1)',
          background: 'var(--dsw-alias-bg-layer-2)',
          fontSize: 11,
          color: 'var(--dsw-alias-label-tertiary)',
        }}
      >
        <Diag label="目标" value={currentTargetText} />
        <Diag label="通道" value={h264Active ? 'H.264 60fps（软编）' : 'VNC'} />
        <Diag label="分辨率" value={diagResolution} />
        <Diag label="缩放" value={diagScale} />
        <Diag label="fps" value={diagFps} />
        <Diag label="编码" value={diagEncoding} />
        <Diag label="带宽" value={diagBandwidth} />
        <Diag label="通道 RTT" value={channelRttMs === null ? '—' : `${channelRttMs} ms`} />
        <Diag
          label="解码"
          value={diagDecode === null ? '—' : `${diagDecode} ms`}
          title={h264Active
            ? `WebCodecs 解码一帧并画到 canvas 的中位耗时（累计解出 ${h264.frames} 帧，因背压丢弃 ${h264.dropped} 帧，队列 ${h264.queue}）`
            : `浏览器把一帧解出来并画到 canvas 的中位耗时（最近 ${decode.samples} 帧样本 / 累计 ${decode.frames} 帧）。静止桌面只有空更新，数值接近 0 是正常的`}
        />
        {effective?.note === undefined ? null : (
          <span
            data-desktop-stream-downgraded={effective.autoDowngraded ? 'auto' : 'manual'}
            style={{ color: 'var(--dsw-alias-state-warn-label)' }}
          >
            {effective.note}
          </span>
        )}
      </div>

      {}
      <div
        data-desktop-stream-target-bar="1"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
          padding: '6px 12px',
          borderBottom: '1px solid var(--dsw-alias-border-l1)',
          background: 'var(--dsw-alias-bg-layer-1)',
          fontSize: 12,
        }}
      >
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ color: 'var(--dsw-alias-label-secondary)' }}>串流目标</span>
          <select
            aria-label="串流目标"
            data-desktop-stream-target-select="1"
            style={selectStyle}
            value={pickedId ?? ''}
            onChange={(event) => { changeTarget(event.target.value === '' ? null : event.target.value) }}
          >
            <option value="">整屏（整个屏幕 · 同机看会镜像套娃）</option>
            {visibleWindows.map((item) => (
              <option key={item.id} value={item.id}>{windowLabel(item)}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          style={windowsBusy ? { ...smallButtonStyle, opacity: 0.5 } : smallButtonStyle}
          disabled={windowsBusy}
          onClick={refreshWindows}
          title="重新枚举可见窗口（xdotool search --onlyvisible）"
        >
          {windowsBusy ? '刷新中…' : '刷新窗口'}
        </button>
        {hiddenSelfCount > 0 ? (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--dsw-alias-label-tertiary)' }}>
            <input
              type="checkbox"
              data-desktop-stream-show-self="1"
              checked={showSelfTabs}
              onChange={(event) => { setShowSelfTabs(event.target.checked) }}
            />
            显示疑似浏览器的窗口（{hiddenSelfCount}）
          </label>
        ) : null}
        <span style={{ flex: 1 }} />
        <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
          <span style={{ color: 'var(--dsw-alias-label-tertiary)' }}>画布</span>
          <button
            type="button"
            style={fit ? activeToggleStyle : smallButtonStyle}
            onClick={() => { setFit(true) }}
            aria-pressed={fit}
          >
            适应窗口
          </button>
          <button
            type="button"
            style={fit ? smallButtonStyle : activeToggleStyle}
            onClick={() => { setFit(false) }}
            aria-pressed={!fit}
          >
            原始尺寸
          </button>
        </span>
      </div>

      {selfMirror ? (
        <div data-desktop-stream-self-mirror-banner="1" style={{ padding: '10px 12px 0' }}>
          <Notice
            tone="error"
            title="你正在同一块屏幕上查看自己：画面里会出现「桌面 → 浏览器 → 桌面」的无限镜像"
            body="因为整屏串流把正在显示这个页面的浏览器窗口也一起拍进去了。改成只串流一个 App 窗口即可，或者从手机/其他电脑访问。"
          >
            <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
              <button type="button" data-desktop-stream-switch-window="1" style={primaryStyle} onClick={switchToWindowMode}>切到窗口模式</button>
              <button type="button" style={smallButtonStyle} onClick={refreshWindows}>刷新窗口列表</button>
            </div>
          </Notice>
        </div>
      ) : null}
      {preMirror ? (
        <div style={{ padding: '10px 12px 0' }}>
          <Notice
            tone="warn"
            title="整屏模式 + 本机浏览器 = 会看到镜像套娃"
            body="正在用整屏模式连接：画面里会出现这个浏览器自己。建议在上方「串流目标」里选一个具体窗口（终端/编辑器等）。"
          >
            <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
              <button type="button" style={smallButtonStyle} onClick={switchToWindowMode}>切到窗口模式</button>
            </div>
          </Notice>
        </div>
      ) : null}
      {windows?.available === false ? (
        <div style={{ padding: '10px 12px 0' }}>
          <Notice
            tone="warn"
            title={windows.reason ?? '窗口模式不可用'}
            body="窗口模式依赖本机的 xdotool（可选二进制）：装好后点「刷新窗口」即可，整屏模式不受影响。"
            hint={windows.hint ?? ''}
          />
        </div>
      ) : null}
      {status?.windowGone === undefined ? null : (
        <div data-desktop-stream-window-gone="1" style={{ padding: '10px 12px 0' }}>
          <Notice
            tone="warn"
            title="目标窗口已关闭，串流已自动停止"
            body={status.windowGone.message}
          >
            <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
              <button type="button" style={smallButtonStyle} onClick={refreshWindows}>刷新窗口并重选</button>
            </div>
          </Notice>
        </div>
      )}
      {channelNotice === null ? null : (
        <div data-desktop-stream-channel-notice="1" style={{ padding: '10px 12px 0' }}>
          <Notice
            tone="warn"
            title={`H.264（流畅）通道不可用：${channelNotice.message}`}
            body="已自动使用「兼容（VNC）」通道，画面与操作不受影响；帧率较低（x11vnc 无帧间压缩，随屏幕变化量走）。"
            hint={channelNotice.hint ?? ''}
          >
            <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
              <button
                type="button"
                style={smallButtonStyle}
                onClick={() => { setChannelNotice(null); void switchChannel('h264') }}
              >
                再试一次流畅通道
              </button>
            </div>
          </Notice>
        </div>
      )}
      {!envReady && status !== null ? (
        <div style={{ padding: 12 }}>
          <Notice
            tone="warn"
            title="本机前置缺失，串流暂不可用"
            body={status.notices[0] ?? '缺少 x11vnc 或 X11 display'}
            hint={status.environment.x11vnc.hint ?? status.environment.x.hint ?? ''}
          />
        </div>
      ) : null}
      {error === null ? null : (
        <div data-desktop-stream-error="1" style={{ padding: 12 }}>
          <Notice tone="error" title={error.message} hint={error.hint}>
            {error.retry === undefined ? null : (
              <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                <button
                  type="button"
                  data-desktop-stream-retry="1"
                  style={primaryStyle}
                  onClick={() => { const retry = error.retry; setError(null); retry?.() }}
                >
                  重试
                </button>
                <button type="button" style={smallButtonStyle} onClick={() => { setError(null) }}>知道了</button>
              </div>
            )}
          </Notice>
        </div>
      )}
      {toast === null ? null : (
        <div style={{ padding: '8px 12px', fontSize: 12, color: 'var(--dsw-alias-state-warn-label)' }}>
          {toast}
          <button type="button" style={{ ...buttonStyle, height: 22, marginLeft: 8 }} onClick={() => { setToast(null) }}>知道了</button>
        </div>
      )}

      <div
        ref={hostRef}
        data-desktop-stream-canvas={connected ? 'live' : (h264Active && h264Url !== null ? 'connecting' : 'idle')}
        onPointerDown={noteInput}
        onPointerMove={noteInput}
        onKeyDown={noteInput}
        onWheel={noteInput}
        onFocus={noteInput}
        tabIndex={connected && mode === 'control' && !h264Active ? 0 : -1}
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 240,
          margin: 12,
          borderRadius: 8,
          border: '1px solid var(--dsw-alias-border-l2)',
          background: 'var(--dsw-alias-bg-layer-1)',
          overflow: 'hidden',

          outline: mode === 'control' && !h264Active ? '1px solid var(--dsw-alias-state-warn-primary)' : 'none',
        }}
      >
        {}
        {adaptMask === null ? null : (
          <div
            data-desktop-stream-adapt-mask="1"
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 5,
              display: 'grid',
              placeItems: 'center',
              gap: 6,
              padding: 16,
              textAlign: 'center',
              background: 'var(--dsw-alias-bg-mask-1)',
              color: 'var(--dsw-alias-label-primary)',
              fontSize: 13,
            }}
          >
            <div>
              <p style={{ margin: '0 0 6px' }}>{adaptMask}</p>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--dsw-alias-label-secondary)' }}>
                正在按新档位重连（目标窗口不变，审计保留）…
              </p>
            </div>
          </div>
        )}
        {}
        {h264Active && h264Url !== null ? (
          <H264Pane
            key={h264MountKey}
            socketUrl={h264Url}
            fit={fit}
            control={mode === 'control'}
            onControlRevoked={handleH264ControlRevoked}
            onStats={handleH264Stats}
            onFallback={handleH264Fallback}
            onWarn={handleH264Warn}
            onLive={handleH264Live}
            onClosed={handleH264Closed}
          />
        ) : null}
        {connected || (h264Active && h264Url !== null) ? null : (
          <div style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            gap: 8,
            color: 'var(--dsw-alias-label-tertiary)',
            fontSize: 13,
            textAlign: 'center',
            padding: 16,
          }}
          >
            <div>
              <p style={{ margin: '0 0 8px' }}>尚未连接。点「连接（只读）」只串流上方选中的目标（默认单个窗口）。</p>
              <p style={{ margin: 0, fontSize: 12 }}>
                画面只经 127.0.0.1 与你的 DSH 登录会话传输；控制需二次确认，{idleMinutes} 分钟无输入自动退回只读。
                同一块屏幕上看整屏会出现镜像套娃，选一个窗口即可避免。
                {channel === 'h264' ? ' 当前通道：流畅（H.264 60fps）；点「接管控制」并确认后，鼠标键盘会经宿主注入到目标。' : ''}
              </p>
            </div>
          </div>
        )}
      </div>

      {showAudit ? (
        <div style={{
          borderTop: '1px solid var(--dsw-alias-border-l1)',
          maxHeight: 220,
          overflow: 'auto',
          padding: '8px 12px',
          background: 'var(--dsw-alias-bg-layer-1)',
          fontSize: 12,
        }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <strong>最近审计</strong>
            {auditPath === null ? null : <code style={{ color: 'var(--dsw-alias-label-tertiary)' }}>{auditPath}</code>}
            <span style={{ flex: 1 }} />
            <button type="button" style={{ ...buttonStyle, height: 24 }} onClick={() => { void openAudit() }}>刷新</button>
            <button type="button" style={{ ...buttonStyle, height: 24 }} onClick={() => { setShowAudit(false) }}>收起</button>
          </div>
          {audit === null ? <span style={{ color: 'var(--dsw-alias-label-tertiary)' }}>读取中…</span> : null}
          {audit !== null && audit.length === 0 ? <span style={{ color: 'var(--dsw-alias-label-tertiary)' }}>暂无记录</span> : null}
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <tbody>
              {(audit ?? []).slice().reverse().map((entry, index) => (
                <tr key={`${entry.ts}-${String(index)}`}>
                  <td style={{ whiteSpace: 'nowrap', color: 'var(--dsw-alias-label-tertiary)', paddingRight: 8 }}>{entry.ts.slice(11, 19)}</td>
                  <td style={{ whiteSpace: 'nowrap', paddingRight: 8 }}>{entry.action}</td>
                  <td style={{ color: 'var(--dsw-alias-label-secondary)' }}>
                    {entry.viewOnly === undefined ? '' : entry.viewOnly ? '只读 ' : '控制 '}
                    {entry.detail ?? ''}
                    {entry.durationMs === undefined ? '' : ` ${Math.round(entry.durationMs / 1000)}s`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {connected && controlState.control ? (
        <span
          data-desktop-stream-control="active"
          style={{
            position: 'absolute',
            top: 46,
            left: 20,
            fontSize: 11,
            padding: '2px 8px',
            borderRadius: 999,
            background: 'var(--dsw-alias-state-error-primary)',
            color: 'var(--dsw-alias-label-primary-foreground)',
          }}
        >
          控制中
        </span>
      ) : null}
      {confirmOpen ? (
        <ControlConfirm
          timeoutMinutes={idleMinutes}
          onCancel={() => { setConfirmOpen(false) }}
          onConfirm={() => {
            setConfirmOpen(false)
            void switchMode('control')
          }}
        />
      ) : null}
    </div>
  )
}
