import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type JSX } from 'react'
import {
  checkWebCodecs, decodeControlMessage, decodeFrameMessage, H264_HEARTBEAT_MS, H264_HEARTBEAT_TIMEOUT_MS,
  H264_MAX_DECODE_QUEUE, H264_PROTOCOL_VERSION, isHeartbeatExpired, mapCanvasPointToStream, planFrameDelivery,
  type H264ReadyMessage, type H264StatsMessage, type StreamChannel,
} from '../shared/h264.ts'
import {
  INPUT_MAX_BATCH, INPUT_MOVE_COALESCE_MS, keysymFromKey, wheelTicksFromDelta, type InputEvent,
} from '../shared/input.ts'
import type { InputReport, WindowGeometry } from '../shared/contracts.ts'
import { ApiError, postInputEvents } from './api.ts'

interface VideoDecoderLike {
  readonly decodeQueueSize: number
  readonly state: 'unconfigured' | 'configured' | 'closed'
  configure(config: Record<string, unknown>): void
  decode(chunk: unknown): void
  flush(): Promise<void>
  close(): void
  addEventListener?(type: string, listener: (event: { message?: string; error?: Error }) => void): void
}

interface VideoDecoderCtor {
  new (init: { output: (frame: unknown) => void; error: (error: { message?: string }) => void }): VideoDecoderLike
  isConfigSupported?: (config: Record<string, unknown>) => Promise<{ supported?: boolean }>
}

interface EncodedVideoChunkCtor {
  new (init: { type: 'key' | 'delta'; timestamp: number; data: Uint8Array }): unknown
}

interface VideoFrameLike {
  displayWidth: number
  displayHeight: number
  close(): void
}

export interface H264ClientStats {

  state: 'idle' | 'connecting' | 'live' | 'error'

  codec?: string

  resolution?: string

  fps: number

  kbps: number

  frames: number
  dropped: number

  decodeMs: number | null

  latencyMs: number | null

  queue: number

  geometry?: WindowGeometry

  error?: string
  hint?: string
}

export interface H264PaneProps {

  socketUrl: string

  fit: boolean

  control: boolean

  onControlRevoked(reason: string): void

  onStats(stats: H264ClientStats): void

  onFallback(reason: string, hint?: string): void

  onWarn(message: string, hint?: string): void

  onLive(info: { resolution: string; codec: string; channel: StreamChannel; viewOnly: boolean }): void

  onClosed(): void
}

const SAMPLE_KEEP = 30

const STATS_PUSH_MS = 500

const INPUT_FLUSH_MS = 16

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  const value = sorted.length % 2 === 1 ? (sorted[middle] as number) : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2
  return Math.round(value * 10) / 10
}

const EMPTY_STATS: H264ClientStats = {
  state: 'idle',
  fps: 0,
  kbps: 0,
  frames: 0,
  dropped: 0,
  decodeMs: null,
  latencyMs: null,
  queue: 0,
}

function mouseButton(button: number): 1 | 2 | 3 | undefined {
  if (button === 0) return 1
  if (button === 1) return 2
  if (button === 2) return 3
  return undefined
}

export function H264Pane(props: H264PaneProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [pointer, setPointer] = useState<{ x: number; y: number; inside: boolean } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [sent, setSent] = useState(0)

  const [hostAllows, setHostAllows] = useState(false)
  const propsRef = useRef(props)
  propsRef.current = props

  const statsRef = useRef<H264ClientStats>({ ...EMPTY_STATS })
  const decoderRef = useRef<VideoDecoderLike | null>(null)
  const geometryRef = useRef<WindowGeometry | undefined>(undefined)

  const queueRef = useRef<InputEvent[]>([])
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingMoveRef = useRef<{ x: number; y: number } | null>(null)
  const moveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const sendingRef = useRef(false)
  const revokedRef = useRef(false)

  const controlActive = props.control && hostAllows && !revokedRef.current

  const pushStats = useCallback((): void => {
    const decoder = decoderRef.current
    if (decoder !== null) statsRef.current = { ...statsRef.current, queue: decoder.decodeQueueSize }
    propsRef.current.onStats({ ...statsRef.current })
  }, [])

  const flushInput = useCallback((): void => {
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current)
      flushTimerRef.current = null
    }
    if (queueRef.current.length === 0) return
    if (revokedRef.current || sendingRef.current) return
    const batch = queueRef.current.splice(0, INPUT_MAX_BATCH)
    sendingRef.current = true
    void postInputEvents(batch)
      .then((report: InputReport) => {
        if (!propsRef.current.control) return
        setSent((current) => current + (report.accepted ?? 0))
        setNotice(null)
      })
      .catch((error: unknown) => {

        if (error instanceof ApiError && (error.status === 409 || error.status === 503)) {
          revokedRef.current = true
          setHostAllows(false)
          queueRef.current = []
          propsRef.current.onControlRevoked(error.message)
          return
        }
        setNotice(`输入发送失败：${error instanceof Error ? error.message : String(error)}`)
      })
      .finally(() => {
        sendingRef.current = false

        if (queueRef.current.length > 0 && !revokedRef.current && flushTimerRef.current === null) {
          flushTimerRef.current = setTimeout(() => { flushInput() }, INPUT_FLUSH_MS)
        }
      })
  }, [])

  const enqueue = useCallback((event: InputEvent, immediate = false): void => {
    if (!propsRef.current.control || revokedRef.current) return
    queueRef.current.push(event)
    if (queueRef.current.length >= INPUT_MAX_BATCH || immediate) {
      flushInput()
      return
    }
    if (flushTimerRef.current === null) {
      flushTimerRef.current = setTimeout(() => { flushInput() }, INPUT_FLUSH_MS)
    }
  }, [flushInput])

  const onPointerMove = useCallback((event: { clientX: number; clientY: number; currentTarget: HTMLCanvasElement }): void => {
    const geometry = geometryRef.current
    if (geometry === undefined) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const mapped = mapCanvasPointToStream(
      { x: event.clientX - rect.left, y: event.clientY - rect.top },
      { width: rect.width, height: rect.height },
      geometry,
      propsRef.current.fit ? 'contain' : 'fill',
    )
    setPointer(mapped)
    if (!propsRef.current.control || revokedRef.current || !mapped.inside) return

    pendingMoveRef.current = { x: mapped.x, y: mapped.y }
    if (moveTimerRef.current === null) {
      moveTimerRef.current = setTimeout(() => {
        moveTimerRef.current = null
        const last = pendingMoveRef.current
        pendingMoveRef.current = null
        if (last !== null) enqueue({ type: 'move', x: last.x, y: last.y })
      }, Math.max(INPUT_MOVE_COALESCE_MS, INPUT_FLUSH_MS))
    }
  }, [enqueue])

  useEffect(() => {
    const scope = globalThis as unknown as {
      VideoDecoder?: VideoDecoderCtor
      EncodedVideoChunk?: EncodedVideoChunkCtor
      isSecureContext?: boolean
    }
    const support = checkWebCodecs(scope)
    if (!support.supported) {

      propsRef.current.onFallback(support.reason ?? 'WebCodecs 不可用', support.hint)
      return undefined
    }
    const DecoderCtor = scope.VideoDecoder as VideoDecoderCtor
    const ChunkCtor = scope.EncodedVideoChunk as EncodedVideoChunkCtor
    if (ChunkCtor === undefined) {
      propsRef.current.onFallback('这个浏览器没有 EncodedVideoChunk（WebCodecs 不完整）', '改用「兼容（VNC）」通道')
      return undefined
    }

    let disposed = false
    let socket: WebSocket | null = null

    const pending: number[] = []
    const decodeSamples: number[] = []
    const latencySamples: number[] = []

    let needKey = true
    let ready: H264ReadyMessage | null = null

    let lastMessageAt = Date.now()

    const sendControl = (message: { v: number; type: string }): void => {
      if (socket === null || socket.readyState !== 1) return
      try {
        socket.send(JSON.stringify(message))
      } catch {

      }
    }

    const closeDecoder = (): void => {
      const decoder = decoderRef.current
      decoderRef.current = null
      if (decoder !== null) {
        try {
          decoder.close()
        } catch {

        }
      }
      pending.length = 0
      needKey = true
    }

    const drawFrame = (frame: VideoFrameLike, receivedAt: number | undefined): void => {
      const canvas = canvasRef.current
      if (canvas !== null) {
        try {
          if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
            canvas.width = frame.displayWidth
            canvas.height = frame.displayHeight
          }
          const context = canvas.getContext('2d')
          context?.drawImage(frame as unknown as CanvasImageSource, 0, 0)
        } catch (error) {
          propsRef.current.onWarn(`H.264 画面绘制失败：${error instanceof Error ? error.message : String(error)}`)
        }
      }
      const painted = performance.now()
      if (receivedAt !== undefined) {
        latencySamples.push(painted - receivedAt)
        if (latencySamples.length > SAMPLE_KEEP) latencySamples.shift()
      }
      statsRef.current = {
        ...statsRef.current,
        state: 'live',
        frames: statsRef.current.frames + 1,
        latencyMs: median(latencySamples),
      }
      frame.close()
    }

    const configureDecoder = async (message: H264ReadyMessage): Promise<void> => {
      closeDecoder()
      ready = message
      const config: Record<string, unknown> = {
        codec: message.codec,
        codedWidth: message.width,
        codedHeight: message.height,

        optimizeForLatency: true,
      }
      if (typeof DecoderCtor.isConfigSupported === 'function') {
        try {
          const answer = await DecoderCtor.isConfigSupported(config)
          if (answer.supported === false) {
            propsRef.current.onFallback(
              `这个浏览器解不了 ${message.codec}（H.264 profile/level 不被支持）`,
              '改用「兼容（VNC）」通道；或把 H.264 预设改成 ultrafast 再试',
            )
            return
          }
        } catch {

        }
      }
      if (disposed) return
      const decoder = new DecoderCtor({
        output: (frame) => {
          const receivedAt = pending.shift()
          drawFrame(frame as VideoFrameLike, receivedAt)
        },
        error: (error) => {

          propsRef.current.onWarn(`H.264 解码错误：${error.message ?? '未知'}`, '正在等下一个关键帧重新对齐')
          statsRef.current = { ...statsRef.current, error: error.message ?? '解码错误' }
          closeDecoder()
          sendControl({ v: H264_PROTOCOL_VERSION, type: 'request-keyframe' })
        },
      })
      try {
        decoder.configure(config)
      } catch (error) {
        propsRef.current.onFallback(
          `解码器配置失败：${error instanceof Error ? error.message : String(error)}`,
          '改用「兼容（VNC）」通道',
        )
        return
      }
      decoderRef.current = decoder
      geometryRef.current = message.geometry
      const resolution = `${message.width}×${message.height}`
      statsRef.current = {
        ...statsRef.current,
        state: 'live',
        codec: message.codec,
        resolution,
        fps: message.fps,
        geometry: message.geometry,
        error: undefined,
        hint: undefined,
      }
      needKey = true
      propsRef.current.onLive({
        resolution,
        codec: message.codec,
        channel: 'h264',
        viewOnly: propsRef.current.control !== true,
      })
    }

    const handleBinary = (buffer: ArrayBuffer): void => {
      const receivedAt = performance.now()
      const frame = decodeFrameMessage(new Uint8Array(buffer))
      if (frame === undefined) return
      const decoder = decoderRef.current
      if (decoder === null) return
      if (needKey && !frame.keyframe) return
      if (frame.keyframe) needKey = false
      const decision = planFrameDelivery(decoder.decodeQueueSize, frame.keyframe)
      if (decision.action === 'drop') {
        statsRef.current = { ...statsRef.current, dropped: statsRef.current.dropped + 1 }
        return
      }
      const startedAt = performance.now()
      try {
        pending.push(receivedAt)
        if (pending.length > H264_MAX_DECODE_QUEUE * 4) pending.shift()
        decoder.decode(new ChunkCtor({
          type: frame.keyframe ? 'key' : 'delta',

          timestamp: frame.ptsMicros,
          data: frame.data,
        }))
      } catch (error) {
        pending.pop()
        propsRef.current.onWarn(`H.264 解码入队失败：${error instanceof Error ? error.message : String(error)}`)
        return
      }
      decodeSamples.push(performance.now() - startedAt)
      if (decodeSamples.length > SAMPLE_KEEP) decodeSamples.shift()
      if (statsRef.current.state !== 'live') statsRef.current = { ...statsRef.current, state: 'live' }
    }

    const handleText = (text: string): void => {
      const message = decodeControlMessage(text)
      if (message === undefined) return
      if (message.type === 'ready') {
        void configureDecoder(message)
        return
      }
      if (message.type === 'stats') {
        const stats: H264StatsMessage = message
        statsRef.current = {
          ...statsRef.current,
          fps: stats.fps,
          kbps: stats.kbps,
          decodeMs: median(decodeSamples),
        }
        return
      }
      if (message.type === 'restart') {
        setNotice(`抓取区域变化（${message.reason}），编码器正在重建…`)
        needKey = true
        return
      }
      if (message.type === 'pong') return
      if (message.type === 'control') {

        if (message.viewOnly) {
          revokedRef.current = true
          setHostAllows(false)
          queueRef.current = []
          propsRef.current.onControlRevoked(message.reason ?? '宿主已把会话切回只读')
          return
        }
        revokedRef.current = false
        setHostAllows(true)
        return
      }

      if (message.fatal === true) {
        propsRef.current.onFallback(message.message, message.hint)
        return
      }
      setNotice(null)
      propsRef.current.onWarn(message.message, message.hint)
    }

    setNotice(null)
    statsRef.current = { ...EMPTY_STATS, state: 'connecting' }
    try {
      socket = new WebSocket(props.socketUrl)
    } catch (error) {
      propsRef.current.onFallback(
        `无法建立 H.264 通道 WebSocket：${error instanceof Error ? error.message : String(error)}`,
        '改用「兼容（VNC）」通道',
      )
      return undefined
    }
    socket.binaryType = 'arraybuffer'
    socket.addEventListener('message', (event: MessageEvent) => {
      if (disposed) return
      lastMessageAt = Date.now()
      const data = event.data as string | ArrayBuffer
      if (typeof data === 'string') handleText(data)
      else handleBinary(data)
    })
    socket.addEventListener('error', () => {
      if (disposed) return
      propsRef.current.onWarn('H.264 通道 WebSocket 出错（宿主可能刚重启了编码器）', '面板会在 /status 显示当前通道状态')
    })
    socket.addEventListener('close', (event: CloseEvent) => {
      if (disposed) return
      closeDecoder()
      statsRef.current = { ...statsRef.current, state: 'idle' }
      if (event.code === 1000) propsRef.current.onClosed()
      else propsRef.current.onWarn(`H.264 通道已关闭（code=${event.code}）`, '点「连接」重试；持续失败看「审计」')
    })

    const timer = setInterval(pushStats, STATS_PUSH_MS)

    const heartbeat = setInterval(() => {
      if (disposed) return
      if (isHeartbeatExpired(lastMessageAt, Date.now(), H264_HEARTBEAT_TIMEOUT_MS)) {
        setNotice('连接已失效（2 分钟没有心跳回执），正在断开以便重连')
        propsRef.current.onWarn('H.264 通道心跳超时（2 分钟无回执）', '点「连接」重连；持续失败看「审计」')
        try {
          socket?.close(4000, 'heartbeat timeout')
        } catch {

        }
        return
      }
      sendControl({ v: H264_PROTOCOL_VERSION, type: 'ping' })
    }, H264_HEARTBEAT_MS)
    return () => {
      disposed = true
      clearInterval(timer)
      clearInterval(heartbeat)
      closeDecoder()
      if (flushTimerRef.current !== null) clearTimeout(flushTimerRef.current)
      flushTimerRef.current = null
      if (moveTimerRef.current !== null) clearTimeout(moveTimerRef.current)
      moveTimerRef.current = null
      queueRef.current = []
      pendingMoveRef.current = null
      try {
        socket?.close()
      } catch {

      }
      socket = null
      propsRef.current.onClosed()
    }

  }, [props.socketUrl, pushStats])

  useEffect(() => {
    if (props.control) {
      revokedRef.current = false
      setHostAllows(true)
      return
    }
    setHostAllows(false)
    queueRef.current = []
    setSent(0)
  }, [props.control])

  const canvasStyle: CSSProperties = useMemo(() => (props.fit
    ? { maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', display: 'block', margin: 'auto' }
    : { display: 'block' }), [props.fit])

  const onPointerDown = useCallback((event: { button: number; clientX: number; clientY: number; currentTarget: HTMLCanvasElement }): void => {
    const canvas = event.currentTarget
    try {
      canvas.focus()
    } catch {

    }
    if (!controlActive) return
    const button = mouseButton(event.button)
    if (button === undefined) return
    onPointerMove(event)
    if (moveTimerRef.current !== null) {
      clearTimeout(moveTimerRef.current)
      moveTimerRef.current = null
    }
    const last = pendingMoveRef.current
    pendingMoveRef.current = null
    if (last !== null) enqueue({ type: 'move', x: last.x, y: last.y }, true)
    enqueue({ type: 'button', action: 'down', button }, true)
  }, [controlActive, enqueue, onPointerMove])

  const onPointerUp = useCallback((event: { button: number }): void => {
    if (!controlActive) return
    const button = mouseButton(event.button)
    if (button === undefined) return
    enqueue({ type: 'button', action: 'up', button }, true)
  }, [controlActive, enqueue])

  const onWheel = useCallback((event: { deltaY: number; deltaMode?: number }): void => {
    if (!controlActive) return

    const mode = event.deltaMode ?? 0
    const pixels = mode === 1 ? event.deltaY * 33 : mode === 2 ? event.deltaY * 800 : event.deltaY
    const ticks = wheelTicksFromDelta(pixels)
    if (ticks === 0) return
    enqueue({ type: 'wheel', ticks })
  }, [controlActive, enqueue])

  const onKey = useCallback((event: { key: string; code?: string; repeat?: boolean }, action: 'down' | 'up'): void => {
    if (!controlActive) return
    const keysym = keysymFromKey({ key: event.key, ...(event.code === undefined ? {} : { code: event.code }) })
    if (keysym === undefined) return

    if (action === 'down' && event.repeat === true) return
    enqueue({ type: 'key', action, keysym }, action === 'up')
  }, [controlActive, enqueue])

  const pointerText = pointer === null ? null : `桌面 (${pointer.x}, ${pointer.y})${pointer.inside ? '' : ' · 画面外'}`

  const statusText = controlActive
    ? `控制中 · 已发送 ${String(sent)} 个事件${pointerText === null ? '' : ` · ${pointerText}`}`
    : `只读：不发送输入${pointerText === null ? '' : ` · ${pointerText}`}`

  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' }}>
      <canvas
        ref={canvasRef}
        data-desktop-stream-h264-canvas="1"

        tabIndex={controlActive ? 0 : -1}
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerLeave={() => { setPointer(null) }}
        onWheel={onWheel}
        onKeyDown={(event) => {

          if (controlActive) event.preventDefault()
          onKey(event, 'down')
        }}
        onKeyUp={(event) => { onKey(event, 'up') }}
        style={{
          ...canvasStyle,

          outline: controlActive ? '2px solid var(--dsw-alias-state-warn-primary)' : 'none',
          outlineOffset: -2,
          cursor: controlActive ? 'crosshair' : 'default',
          touchAction: controlActive ? 'none' : 'auto',
        }}
      />
      <span
        data-desktop-stream-h264-pointer={pointer === null ? '' : `${pointer.x},${pointer.y}`}
        data-desktop-stream-h264-control={controlActive ? 'on' : 'off'}
        data-desktop-stream-h264-sent={String(sent)}
        style={{
          position: 'absolute',
          right: 8,
          bottom: 8,
          padding: '2px 8px',
          borderRadius: 999,
          fontSize: 11,
          background: 'var(--dsw-alias-bg-overlay)',
          color: controlActive ? 'var(--dsw-alias-state-warn-label)' : 'var(--dsw-alias-label-secondary)',
          border: '1px solid var(--dsw-alias-border-l2)',
          pointerEvents: 'none',
        }}
      >
        {statusText}
      </span>
      {notice === null ? null : (
        <span style={{ position: 'absolute', left: 8, top: 8, fontSize: 11, color: 'var(--dsw-alias-state-warn-label)' }}>
          {notice}
        </span>
      )}
    </div>
  )
}

export function channelLabel(channel: StreamChannel): { current: string; other: string; title: string } {
  if (channel === 'h264') {
    return {
      current: '流畅（H.264 60fps）',
      other: '兼容（VNC）',
      title: '当前：流畅通道（libx264 软编 60fps + WebCodecs 解码）。点一下切回兼容通道（VNC）',
    }
  }
  return {
    current: '兼容（VNC）',
    other: '流畅（H.264 60fps）',
    title: '当前：兼容通道（x11vnc + noVNC）。点一下切到流畅通道（H.264 60fps，需要浏览器支持 WebCodecs）',
  }
}

export { EMPTY_STATS }
