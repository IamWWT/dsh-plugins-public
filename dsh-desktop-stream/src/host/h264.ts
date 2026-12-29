import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import type { Duplex } from 'node:stream'
import { resolveExecutable, execRunner, type Runner } from './bin.ts'
import type { ResolvedConfig } from './config.ts'
import type { WindowProbe } from './windows.ts'
import type { Auditor } from './audit.ts'
import {
  AnnexBSplitter, H264_DEFAULTS, H264_HEARTBEAT_MS, H264_HEARTBEAT_TIMEOUT_MS, H264_MAX_FPS, H264_MIN_FPS,
  H264_PRESETS, H264_PROTOCOL_VERSION, isHeartbeatExpired,
  bytesToBase64, codecStringFromSps, decodeClientMessage, encodeControlMessage, encodeFrameMessage,
  grabInput, normalizeGrabRegion, type H264Preset, type H264Settings, type H264Status,
} from '../shared/h264.ts'
import type { StreamTarget, WindowGeometry } from '../shared/contracts.ts'

export { H264_MIN_FPS, H264_MAX_FPS, H264_HEARTBEAT_MS, H264_HEARTBEAT_TIMEOUT_MS } from '../shared/h264.ts'
import {
  encodeBinary, encodeClose, encodeFrame, negotiateHandshake, OPCODE, rejectionResponse, FrameReader,
} from './ws.ts'

const PROBE_TTL_MS = 30_000

const MAX_PTS_MICROS = 1e15

const TERM_GRACE_MS = 1500

const STDERR_KEEP = 4000

export const H264_WINDOW_WATCH_MS = 1000

const STATS_INTERVAL_MS = 1000

const CLIENT_HIGH_WATER = 512 * 1024

const DEFAULT_MAX_RESTARTS = 5

const MAX_CLIENT_MESSAGE = 4096

export interface FfmpegCapabilities {
  available: boolean
  path?: string

  libx264?: boolean

  x11grab?: boolean
  reason?: string
  hint?: string
}

export function parseFfmpegCapabilities(encoders: string, devices: string): { libx264: boolean; x11grab: boolean } {
  return {

    libx264: /(^|\s)libx264(\s|$)/m.test(encoders),
    x11grab: /(^|\s)x11grab(\s|$)/m.test(devices),
  }
}

export async function probeFfmpeg(options: {
  binary?: string
  env?: NodeJS.ProcessEnv
  run?: Runner
} = {}): Promise<FfmpegCapabilities> {
  const env = options.env ?? process.env
  const run = options.run ?? execRunner
  const binary = resolveExecutable(options.binary ?? 'ffmpeg', env)
  if (binary === undefined) {
    return {
      available: false,
      reason: '找不到 ffmpeg 可执行文件，H.264（流畅）通道不可用',
      hint: 'Ubuntu: `sudo apt install ffmpeg`；装好后刷新面板即可（无需重启 DSH）。VNC（兼容）通道不受影响',
    }
  }
  const [encoders, devices] = await Promise.all([
    run(binary, ['-hide_banner', '-encoders'], { env, timeoutMs: 8000 }),
    run(binary, ['-hide_banner', '-devices'], { env, timeoutMs: 8000 }),
  ])
  if (!encoders.ok && encoders.stdout.trim() === '') {
    return {
      available: false,
      path: binary,
      reason: `ffmpeg 无法执行（退出码 ${String(encoders.code)}）`,
      hint: `手动跑一次排查：${binary} -hide_banner -encoders`,
    }
  }
  const capabilities = parseFfmpegCapabilities(encoders.stdout, devices.stdout)
  if (!capabilities.libx264) {
    return {
      available: false,
      path: binary,
      ...capabilities,
      reason: '这个 ffmpeg 没有 libx264 编码器（软编 H.264 需要它）',
      hint: `Ubuntu: 换用发行版自带的 ffmpeg（带 libx264）；自查：${binary} -hide_banner -encoders | grep libx264`,
    }
  }
  if (!capabilities.x11grab) {
    return {
      available: false,
      path: binary,
      ...capabilities,
      reason: '这个 ffmpeg 没有 x11grab 输入设备（无法抓 X11 屏幕）',
      hint: `自查：${binary} -hide_banner -devices | grep x11grab；Wayland 会话下只有 XWayland 窗口能抓`,
    }
  }
  return { available: true, path: binary, ...capabilities }
}

export interface H264ArgsOptions {

  display: string

  region: WindowGeometry

  frameRate: number

  preset: H264Preset | string
}

export function buildH264Args(options: H264ArgsOptions): string[] {
  const fps = Math.min(H264_MAX_FPS, Math.max(H264_MIN_FPS, Math.round(options.frameRate)))
  const preset = (H264_PRESETS as readonly string[]).includes(options.preset) ? options.preset : H264_DEFAULTS.preset
  return [
    '-hide_banner',
    '-loglevel', 'error',

    '-nostdin',
    '-f', 'x11grab',
    '-framerate', String(fps),
    '-video_size', `${options.region.width}x${options.region.height}`,
    '-i', grabInput(options.display, options.region),
    '-an',
    '-c:v', 'libx264',
    '-preset', preset,
    '-tune', 'zerolatency',
    '-g', String(fps),
    '-bf', '0',
    '-x264-params', `keyint=${fps}:min-keyint=${fps}:scenecut=0:rc-lookahead=0:sync-lookahead=0`,
    '-pix_fmt', 'yuv420p',
    '-f', 'h264',
    '-',
  ]
}

export function h264StreamKey(input: { region: WindowGeometry; frameRate: number; preset: string; target: string }): string {
  return `${input.target}|${input.region.x},${input.region.y},${input.region.width}x${input.region.height}`
    + `|fps=${input.frameRate}|preset=${input.preset}`
}

export interface DisplayProbe {

  geometry(): Promise<{ width: number; height: number } | undefined>

  region(): Promise<WindowGeometry | undefined>
}

export function createDisplayProbe(options: { display: string; run?: Runner; tooling?: { xdotool?: string } }): DisplayProbe {
  const run = options.run ?? execRunner
  const env: NodeJS.ProcessEnv = { ...process.env, DISPLAY: options.display }
  const geometry = async (): Promise<{ width: number; height: number } | undefined> => {
    const xdotool = options.tooling?.xdotool ?? resolveExecutable('xdotool', env)
    if (xdotool === undefined) return undefined
    const result = await run(xdotool, ['getdisplaygeometry'], { env, timeoutMs: 4000 })
    if (!result.ok) return undefined
    const match = /^\s*(\d{2,5})\s+(\d{2,5})\s*$/m.exec(result.stdout)
    if (match === null) return undefined
    const width = Number(match[1])
    const height = Number(match[2])
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined
    return { width, height }
  }
  return {
    geometry,
    region: async () => {
      const size = await geometry()
      return size === undefined ? undefined : { x: 0, y: 0, width: size.width, height: size.height }
    },
  }
}

interface H264Client {
  id: string
  socket: Duplex

  blocked: boolean

  needsKey: boolean
  bytes: number
  frames: number
  connectedAt: number

  lastSeenAtMs: number
}

export interface H264ChannelOptions {
  cfg: ResolvedConfig
  readSettings(): { h264: H264Settings }
  windows: WindowProbe
  auditor: Auditor
  warn?(message: string): void

  ffmpeg?: {
    path?: string
    argvPrefix?: string[]
    skipProbe?: boolean
    binary?: string
  }

  display?: DisplayProbe

  maxRestarts?: number

  windowWatchMs?: number

  run?: Runner

  onStopped?(reason: string): void
}

export class H264Channel {
  private child: ChildProcess | undefined
  private splitter = new AnnexBSplitter()
  private clients = new Map<string, H264Client>()
  private geometry: WindowGeometry | undefined
  private streamKey: string | undefined
  private target: StreamTarget = { kind: 'screen' }
  private settings: H264Settings = { ...H264_DEFAULTS }
  private capabilities: FfmpegCapabilities | undefined
  private probedAt = 0
  private stderrTail = ''
  private stopping = false
  private startedAtMs = 0
  private frames = 0
  private bytes = 0
  private restarts = 0
  private consecutiveFailures = 0
  private lastError: string | undefined
  private fpsWindow = { frames: 0, bytes: 0, at: 0 }
  private measuredFps = 0
  private measuredKbps = 0
  private statsTimer: NodeJS.Timeout | undefined
  private watcher: NodeJS.Timeout | undefined
  private restartTimer: NodeJS.Timeout | undefined

  private heartbeatTimer: NodeJS.Timeout | undefined

  private viewOnly = true
  private readonly warn: (message: string) => void
  private readonly maxRestarts: number
  private readonly windowWatchMs: number
  private readonly displayProbe: DisplayProbe

  private lastKeyframe: Uint8Array | undefined

  constructor(private readonly options: H264ChannelOptions) {
    this.warn = options.warn ?? ((message: string) => { console.warn('[dsh-desktop-stream]', message) })
    this.maxRestarts = Math.max(0, options.maxRestarts ?? DEFAULT_MAX_RESTARTS)
    this.windowWatchMs = Math.max(100, options.windowWatchMs ?? H264_WINDOW_WATCH_MS)
    this.displayProbe = options.display ?? createDisplayProbe({
      display: options.cfg.display,
      ...(options.run === undefined ? {} : { run: options.run }),
    })
  }

  async probe(): Promise<FfmpegCapabilities> {
    const now = Date.now()
    if (this.capabilities !== undefined && now - this.probedAt < PROBE_TTL_MS) return this.capabilities
    if (this.options.ffmpeg?.skipProbe === true) {
      this.capabilities = { available: true, path: this.options.ffmpeg.path ?? 'ffmpeg', libx264: true, x11grab: true }
      this.probedAt = now
      return this.capabilities
    }
    this.capabilities = await probeFfmpeg({
      ...(this.options.ffmpeg?.binary === undefined ? {} : { binary: this.options.ffmpeg.binary }),
      ...(this.options.run === undefined ? {} : { run: this.options.run }),
    })
    this.probedAt = now
    return this.capabilities
  }

  status(): H264Status {
    const capabilities = this.capabilities
    return {
      available: capabilities?.available === true,
      running: this.child !== undefined,
      clients: this.clients.size,
      viewOnly: this.viewOnly,
      fps: this.measuredFps,
      kbps: this.measuredKbps,
      frames: this.frames,
      bytes: this.bytes,
      restarts: this.restarts,
      ...(this.currentPid() === undefined ? {} : { pid: this.currentPid() as number }),
      ...(this.geometry === undefined ? {} : { geometry: { ...this.geometry } }),
      frameRate: this.settings.frameRate,
      preset: this.settings.preset,
      ...(this.codec() === undefined ? {} : { codec: this.codec() as string }),
      ...(this.lastError === undefined ? {} : { lastError: this.lastError }),
      ...(capabilities?.available === false && capabilities.reason !== undefined ? { reason: capabilities.reason } : {}),
      ...(capabilities?.available === false && capabilities.hint !== undefined ? { hint: capabilities.hint } : {}),
    }
  }

  setViewOnly(viewOnly: boolean, reason?: string): void {
    if (this.viewOnly === viewOnly) return
    this.viewOnly = viewOnly
    for (const client of this.clients.values()) this.sendControlState(client.socket, reason)
  }

  private sendControlState(socket: Duplex, reason?: string): void {
    this.sendText(socket, encodeControlMessage({
      v: H264_PROTOCOL_VERSION,
      type: 'control',
      viewOnly: this.viewOnly,
      ...(reason === undefined ? {} : { reason }),
    }))
  }

  private currentPid(): number | undefined {
    return this.child?.pid
  }

  private codec(): string | undefined {
    const { sps } = this.splitter.parameterSets()
    return sps === undefined ? undefined : codecStringFromSps(sps)
  }

  async attach(options: {
    req: { method?: string; headers: Record<string, string | string[] | undefined> }
    socket: Duplex
    head: Buffer
    target: StreamTarget

    viewOnly?: boolean

    controlNotice?: string
  }): Promise<void> {
    const handshake = negotiateHandshake(options.req, ['cache-control: no-store'])
    if (!handshake.ok) {
      options.socket.end(rejectionResponse(handshake.status, handshake.status === 426 ? 'Upgrade Required' : 'Bad Request'))
      return
    }
    const capabilities = await this.probe()
    if (!capabilities.available) {
      options.socket.end(rejectionResponse(503, 'Service Unavailable'))
      this.warn(`H.264 通道不可用：${capabilities.reason ?? '未知原因'}`)
      return
    }
    this.settings = this.readH264Settings()
    this.target = options.target

    this.viewOnly = options.viewOnly !== false
    let region: WindowGeometry | undefined
    try {
      region = await this.resolveRegion(options.target)
    } catch (error) {
      await this.options.auditor.write({
        action: 'start',
        detail: `channel=h264 目标不可用：${error instanceof Error ? error.message : String(error)}`,
      })
      options.socket.end(rejectionResponse(409, 'Conflict'))
      return
    }
    if (region === undefined) {
      options.socket.end(rejectionResponse(409, 'Conflict'))
      return
    }
    const key = h264StreamKey({
      region,
      frameRate: this.settings.frameRate,
      preset: this.settings.preset,
      target: options.target.kind,
    })

    if (this.child !== undefined && this.streamKey !== key) {
      await this.restart('params-changed')
    }
    this.geometry = region
    if (this.child === undefined) {
      const started = await this.spawn(region)
      if (!started) {
        options.socket.end(rejectionResponse(503, 'Service Unavailable'))
        return
      }
      await this.options.auditor.write({
        action: 'start',
        detail: `channel=h264 target=${options.target.kind === 'window' ? `window=${options.target.windowId}` : 'screen'}`
          + ` region=${region.x},${region.y},${region.width}x${region.height}`
          + ` fps=${this.settings.frameRate} preset=${this.settings.preset} pid=${String(this.currentPid() ?? '')}`,
      })
    }
    const id = randomBytes(6).toString('hex')
    const client: H264Client = {
      id,
      socket: options.socket,
      blocked: false,
      needsKey: true,
      bytes: 0,
      frames: 0,
      connectedAt: Date.now(),
      lastSeenAtMs: Date.now(),
    }
    this.clients.set(id, client)
    options.socket.write(handshake.response)
    this.sendReady(client.socket)
    this.sendControlState(client.socket, options.controlNotice)
    const reader = new FrameReader(MAX_CLIENT_MESSAGE)
    options.socket.on('data', (chunk: Buffer) => {

      client.lastSeenAtMs = Date.now()
      let frames
      try {
        frames = reader.push(chunk)
      } catch {
        this.dropClient(id, 'protocol-error')
        return
      }
      for (const frame of frames) {
        if (frame.opcode === OPCODE.close) {
          this.dropClient(id, 'client-close')
          return
        }
        if (frame.opcode === OPCODE.ping) {
          try {
            client.socket.write(encodeFrame(OPCODE.pong, frame.payload))
          } catch {
            this.dropClient(id, 'write-error')
          }
          continue
        }

        if (frame.opcode === OPCODE.pong) continue
        if (frame.opcode !== OPCODE.text) continue
        const text = frame.payload.toString('utf8')
        const message = decodeClientMessage(text)
        if (message === undefined) continue
        if (message.type === 'ping') {

          this.sendText(client.socket, encodeControlMessage({ v: H264_PROTOCOL_VERSION, type: 'pong' }))
          continue
        }

        this.warn(`H.264 客户端请求关键帧（${id}）：等下一个 GOP（≤1s）`)
      }
    })
    options.socket.once('close', () => { this.dropClient(id, 'closed') })
    options.socket.once('error', (error: Error) => {
      this.warn(`H.264 客户端 socket 错误（${id}）：${error.message}`)
      this.dropClient(id, 'socket-error')
    })
    this.ensureTimers()
  }

  async stop(reason = 'stop'): Promise<{ stopped: boolean }> {
    const wasRunning = this.child !== undefined || this.clients.size > 0
    this.clearTimers()
    for (const id of [...this.clients.keys()]) this.dropClient(id, reason, false)
    const killed = await this.killChild()
    this.geometry = undefined
    this.streamKey = undefined
    this.splitter.reset()
    this.frames = 0
    this.bytes = 0
    this.fpsWindow = { frames: 0, bytes: 0, at: 0 }
    this.measuredFps = 0
    this.measuredKbps = 0

    this.viewOnly = true
    if (killed || wasRunning) {
      await this.options.auditor.write({ action: 'stop', detail: `channel=h264 ${reason}` })

      try {
        this.options.onStopped?.(reason)
      } catch (error) {
        this.warn(`onStopped 回调失败：${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return { stopped: killed || wasRunning }
  }

  async dispose(): Promise<void> {
    try {
      await this.stop('dispose')
    } catch {

    }
  }

  private readH264Settings(): H264Settings {
    const raw = this.options.readSettings().h264
    const frameRate = Math.min(H264_MAX_FPS, Math.max(H264_MIN_FPS, Math.round(raw?.frameRate ?? H264_DEFAULTS.frameRate)))
    const preset = (H264_PRESETS as readonly string[]).includes(raw?.preset as string)
      ? (raw.preset as H264Preset)
      : H264_DEFAULTS.preset
    return { enabled: raw?.enabled === true, frameRate, preset }
  }

  private async resolveRegion(target: StreamTarget): Promise<WindowGeometry | undefined> {
    const screen = await this.displayProbe.geometry()
    if (target.kind === 'window') {
      const windowGeometry = await this.options.windows.geometry?.(target.windowId)
      if (windowGeometry === undefined) {
        throw new Error(`窗口 #${target.windowId} 几何未知（已关闭或 xdotool 不可用）`)
      }
      return normalizeGrabRegion(windowGeometry, screen)
    }
    if (screen === undefined) {
      throw new Error('屏幕尺寸未知（缺 xdotool）：整屏 H.264 需要 `xdotool getdisplaygeometry`')
    }
    return normalizeGrabRegion({ x: 0, y: 0, width: screen.width, height: screen.height }, screen)
  }

  private async spawn(region: WindowGeometry): Promise<boolean> {
    const capabilities = await this.probe()
    if (!capabilities.available || capabilities.path === undefined) {
      this.lastError = capabilities.reason ?? 'ffmpeg 不可用'
      return false
    }
    const binPath = this.options.ffmpeg?.path ?? capabilities.path
    const args = buildH264Args({
      display: this.options.cfg.display,
      region,
      frameRate: this.settings.frameRate,
      preset: this.settings.preset,
    })
    const argv = [...(this.options.ffmpeg?.argvPrefix ?? []), ...args]
    let child: ChildProcess
    try {
      child = spawn(binPath, argv, {
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: false,
        env: { ...process.env, DISPLAY: this.options.cfg.display },
      })
    } catch (error) {
      this.lastError = `启动 ffmpeg 失败：${error instanceof Error ? error.message : String(error)}`
      return false
    }
    this.child = child
    this.stopping = false
    this.stderrTail = ''
    this.splitter.reset()
    this.lastKeyframe = undefined
    this.startedAtMs = Date.now()
    this.streamKey = h264StreamKey({
      region,
      frameRate: this.settings.frameRate,
      preset: this.settings.preset,
      target: this.target.kind,
    })
    this.geometry = region
    child.stderr?.on('data', (chunk: Buffer) => {
      this.stderrTail = `${this.stderrTail}${chunk.toString('utf8')}`.slice(-STDERR_KEEP)
    })
    child.stdout?.on('data', (chunk: Buffer) => { this.handleStdout(chunk) })
    child.once('exit', (code, signal) => { this.handleExit(code, signal) })
    child.once('error', (error: Error) => {
      this.lastError = `ffmpeg 进程错误：${error.message}`
      this.warn(this.lastError)
    })
    this.ensureTimers()

    const deadline = Date.now() + 4000
    while (this.splitter.parameterSets().sps === undefined && this.child === child && Date.now() < deadline) {
      await new Promise<void>((resolve) => { setTimeout(resolve, 50) })
    }
    if (this.child !== child) {

      const tail = this.stderrTail.trim().split('\n').slice(-2).join(' / ')
      this.lastError = `ffmpeg 启动即退出${tail === '' ? '' : `：${tail}`}`
      return false
    }
    return true
  }

  private handleStdout(chunk: Buffer): void {
    let units
    try {
      units = this.splitter.push(chunk)
    } catch (error) {
      this.warn(`Annex B 切分失败：${error instanceof Error ? error.message : String(error)}`)
      return
    }
    for (const unit of units) {
      const pts = (Date.now() - this.startedAtMs) * 1000
      if (pts > MAX_PTS_MICROS) continue
      this.frames += 1
      this.bytes += unit.data.byteLength

      if (unit.keyframe) this.lastKeyframe = unit.data
      this.fpsWindow.frames += 1
      this.fpsWindow.bytes += unit.data.byteLength
      if (this.clients.size === 0) continue
      const message = encodeFrameMessage({ keyframe: unit.keyframe, ptsMicros: pts, data: unit.data })
      for (const client of this.clients.values()) {
        if (client.blocked) {

          continue
        }
        if (client.needsKey && !unit.keyframe) {

          continue
        }
        if (unit.keyframe) client.needsKey = false
        client.frames += 1
        client.bytes += message.byteLength
        let ok = true
        try {

          ok = client.socket.write(encodeBinary(message))
        } catch (error) {
          this.warn(`H.264 写帧失败（${client.id}）：${error instanceof Error ? error.message : String(error)}`)
          this.dropClient(client.id, 'write-error')
          continue
        }
        if (ok === false) client.blocked = true
      }
      if (this.clients.size > 0 && [...this.clients.values()].every((item) => item.blocked)) {

        this.child?.stdout?.pause()
      }
    }
  }

  private handleExit(code: number | null, signal: string | null): void {
    const wasCurrent = this.child !== undefined
    this.child = undefined
    this.clearStats()
    if (!wasCurrent) return
    if (this.stopping) return
    const tail = this.stderrTail.trim().split('\n').slice(-2).join(' / ')
    this.lastError = `ffmpeg 退出 code=${String(code)} sig=${String(signal)}${tail === '' ? '' : `：${tail}`}`
    void this.options.auditor.write({
      action: 'crash',
      detail: `channel=h264 ffmpeg 退出 code=${String(code)} sig=${String(signal)} ${tail}`.trim(),
    })
    if (this.clients.size === 0) {

      this.stop('ffmpeg-exit').catch(() => undefined)
      return
    }
    if (this.consecutiveFailures >= this.maxRestarts) {
      this.broadcast({
        v: H264_PROTOCOL_VERSION,
        type: 'error',
        message: `H.264 编码器连续失败 ${this.consecutiveFailures} 次，已停止自愈`,
        hint: '检查 ffmpeg 能否手动抓屏（`ffmpeg -f x11grab -i :0.0 -t 1 -f null -`），或改用「兼容（VNC）」通道',
        fatal: true,
      })
      void this.options.auditor.write({
        action: 'stop',
        detail: `channel=h264 自愈放弃（连续失败 ${this.consecutiveFailures} 次）`,
      })
      void this.stop('restart-exhausted')
      return
    }
    this.consecutiveFailures += 1
    this.broadcast({
      v: H264_PROTOCOL_VERSION,
      type: 'error',
      message: `H.264 编码器异常退出，正在自动重启（第 ${this.consecutiveFailures} 次）`,
      hint: '画面可能卡住 1 秒；连续失败多次会放弃并提示切回 VNC',
    })
    const delay = 250 * this.consecutiveFailures
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined
      void this.restart('crash')
    }, delay)
    this.restartTimer.unref?.()
  }

  private async restart(reason: string): Promise<void> {
    if (this.clients.size === 0 && reason !== 'crash') {
      await this.stop('no-client')
      return
    }
    const target = this.target
    const region = await this.resolveRegion(target).catch(() => undefined)
    if (region === undefined) {
      this.broadcast({
        v: H264_PROTOCOL_VERSION,
        type: 'error',
        message: '抓取区域已不可用（目标窗口可能已关闭）',
        hint: '回面板重新选一个窗口',
        fatal: true,
      })
      await this.stop('region-gone')
      return
    }
    this.clearWatcher()
    await this.killChild()
    this.splitter.reset()
    this.broadcast({ v: H264_PROTOCOL_VERSION, type: 'restart', reason })
    const started = await this.spawn(region)
    if (!started) return
    this.restarts += 1
    if (reason === 'crash') {
      await this.options.auditor.write({ action: 'restart', detail: `channel=h264 崩溃自愈成功（第 ${this.consecutiveFailures} 次）` })
    } else {
      await this.options.auditor.write({
        action: 'restart',
        detail: `channel=h264 ${reason} region=${region.x},${region.y},${region.width}x${region.height}`,
      })
    }
    for (const client of this.clients.values()) {
      this.sendReady(client.socket)
      client.blocked = false
    }
    this.child?.stdout?.resume()
    this.ensureWatcher()
  }

  private async killChild(): Promise<boolean> {
    const child = this.child
    if (child === undefined) return false
    this.stopping = true
    this.child = undefined
    const exited = new Promise<void>((resolve) => { child.once('exit', () => { resolve() }) })
    try {
      child.kill('SIGTERM')
    } catch {

    }
    const timedOut = await Promise.race([
      exited.then(() => false),
      new Promise<boolean>((resolve) => { setTimeout(() => { resolve(true) }, TERM_GRACE_MS) }),
    ])
    if (timedOut) {
      try {
        child.kill('SIGKILL')
      } catch {

      }
      await exited
    }
    this.stopping = false
    return true
  }

  private ensureTimers(): void {
    if (this.statsTimer === undefined) {
      this.statsTimer = setInterval(() => { this.pushStats() }, STATS_INTERVAL_MS)
      this.statsTimer.unref?.()
    }
    if (this.heartbeatTimer === undefined) {
      this.heartbeatTimer = setInterval(() => { this.heartbeat() }, H264_HEARTBEAT_MS)
      this.heartbeatTimer.unref?.()
    }
    this.ensureWatcher()
  }

  private heartbeat(): void {
    const now = Date.now()
    for (const client of [...this.clients.values()]) {
      const silent = now - client.lastSeenAtMs
      if (isHeartbeatExpired(client.lastSeenAtMs, now, H264_HEARTBEAT_TIMEOUT_MS)) {
        this.warn(`H.264 客户端 ${client.id} 已 ${Math.round(silent / 1000)}s 没有任何回执，判定断开`)
        void this.options.auditor.write({
          action: 'disconnect',
          detail: `channel=h264 client=${client.id} 心跳超时（${Math.round(silent / 1000)}s 无回执）→ 断开`,
        })
        this.dropClient(client.id, 'heartbeat-timeout')
        continue
      }
      try {
        if (client.socket.writable) client.socket.write(encodeFrame(OPCODE.ping, Buffer.from(String(now), 'utf8')))
      } catch {
        this.dropClient(client.id, 'write-error')
      }
    }
  }

  private ensureWatcher(): void {
    this.clearWatcher()
    if (this.target.kind !== 'window') return
    this.watcher = setInterval(() => {
      const target = this.target
      if (target.kind !== 'window' || this.child === undefined) return
      void this.checkWindowGeometry(target.windowId)
    }, this.windowWatchMs)
    this.watcher.unref?.()
  }

  private async checkWindowGeometry(windowId: string): Promise<void> {
    const probe = this.options.windows
    if (typeof probe.geometry !== 'function') return
    const next = await probe.geometry(windowId).catch(() => undefined)
    if (next === undefined) return
    const screen = await this.displayProbe.geometry().catch(() => undefined)
    const normalized = normalizeGrabRegion(next, screen)
    if (normalized === undefined) return
    const current = this.geometry
    if (current === undefined) return
    if (
      current.x === normalized.x && current.y === normalized.y
      && current.width === normalized.width && current.height === normalized.height
    ) return
    this.warn(`窗口几何变化（${current.x},${current.y} ${current.width}x${current.height} → `
      + `${normalized.x},${normalized.y} ${normalized.width}x${normalized.height}），重建抓取`)
    await this.restart('window-moved')
  }

  private pushStats(): void {
    const now = Date.now()
    const elapsed = this.fpsWindow.at === 0 ? STATS_INTERVAL_MS : Math.max(1, now - this.fpsWindow.at)
    this.measuredFps = Math.round((this.fpsWindow.frames * 1000 / elapsed) * 10) / 10
    this.measuredKbps = Math.round(this.fpsWindow.bytes / 1024 * 1000 / elapsed)
    this.fpsWindow = { frames: 0, bytes: 0, at: now }

    if (this.child !== undefined) this.consecutiveFailures = 0
    if (this.clients.size === 0) return
    this.broadcast({
      v: H264_PROTOCOL_VERSION,
      type: 'stats',
      fps: this.measuredFps,
      kbps: this.measuredKbps,
      frames: this.frames,
      bytes: this.bytes,
      restarts: this.restarts,
      clients: this.clients.size,
      ...(this.currentPid() === undefined ? {} : { pid: this.currentPid() as number }),
    })
  }

  private sendReady(socket: Duplex): void {
    const sets = this.splitter.parameterSets()
    const region = this.geometry
    if (sets.sps === undefined || sets.pps === undefined || region === undefined) return
    this.sendText(socket, encodeControlMessage({
      v: H264_PROTOCOL_VERSION,
      type: 'ready',
      codec: codecStringFromSps(sets.sps),
      width: region.width,
      height: region.height,
      fps: this.settings.frameRate,
      preset: this.settings.preset,
      sps: bytesToBase64(sets.sps),
      pps: bytesToBase64(sets.pps),
      geometry: { ...region },
      target: this.target.kind === 'window' ? 'window' : 'screen',
    }))

    if (this.lastKeyframe !== undefined) {
      this.sendBinary(socket, {
        keyframe: true,
        ptsMicros: Math.max(0, (Date.now() - this.startedAtMs) * 1000),
        data: this.lastKeyframe,
      })
    }
  }

  private sendBinary(socket: Duplex, frame: { keyframe: boolean; ptsMicros: number; data: Uint8Array }): void {
    try {
      socket.write(encodeBinary(encodeFrameMessage(frame)))
    } catch {

    }
  }

  private broadcast(message: Parameters<typeof encodeControlMessage>[0]): void {
    const text = encodeControlMessage(message)
    for (const client of this.clients.values()) {
      try {
        client.socket.write(encodeFrame(OPCODE.text, Buffer.from(text, 'utf8')))
      } catch {
        this.dropClient(client.id, 'write-error')
      }
    }
  }

  private sendText(socket: Duplex, text: string): void {
    try {
      socket.write(encodeFrame(OPCODE.text, Buffer.from(text, 'utf8')))
    } catch {

    }
  }

  private dropClient(id: string, reason: string, stopWhenEmpty = true): void {
    const client = this.clients.get(id)
    if (client === undefined) return
    this.clients.delete(id)
    try {
      client.socket.write(encodeClose(1000, reason.slice(0, 60)))
    } catch {

    }
    try {
      client.socket.destroy()
    } catch {

    }
    void this.options.auditor.write({
      action: 'disconnect',
      detail: `channel=h264 client=${id} frames=${client.frames} bytes=${client.bytes}`
        + ` duration=${Math.round((Date.now() - client.connectedAt) / 1000)}s reason=${reason}`,
    })
    if (stopWhenEmpty && this.clients.size === 0) {

      void this.stop('client-gone')
      return
    }
    if (this.clients.size > 0 && [...this.clients.values()].every((item) => !item.blocked)) {
      this.child?.stdout?.resume()
    }
  }

  private clearStats(): void {
    if (this.statsTimer !== undefined) clearInterval(this.statsTimer)
    this.statsTimer = undefined
  }

  private clearWatcher(): void {
    if (this.watcher !== undefined) clearInterval(this.watcher)
    this.watcher = undefined
  }

  private clearTimers(): void {
    this.clearStats()
    this.clearWatcher()
    if (this.heartbeatTimer !== undefined) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = undefined
    if (this.restartTimer !== undefined) clearTimeout(this.restartTimer)
    this.restartTimer = undefined
  }
}
