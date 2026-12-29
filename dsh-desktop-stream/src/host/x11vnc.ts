import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import * as fsp from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import net from 'node:net'
import { resolveExecutable } from './bin.ts'
import { frameArgs, qualityArgs, type ResolvedConfig } from './config.ts'
import { createWindowProbe, probeWindowTools, type WindowProbe } from './windows.ts'
import type {
  DesktopStreamSettings, EffectiveStreamSettings, EnvironmentReport, WindowGoneInfo,
} from '../shared/contracts.ts'

const READY_TIMEOUT_MS = 12_000

const READY_POLL_MS = 120

const TERM_GRACE_MS = 4000

const STDERR_KEEP = 4000

const PASSWORD_LENGTH = 8

export const WINDOW_WATCH_MS = 1500

export interface StartOptions {

  viewOnly: boolean

  settings: EffectiveStreamSettings

  windowId?: string

  windowTitle?: string
}

export interface VncArgsOptions {
  display: string
  port: number

  passFile: string
  viewOnly: boolean

  settings: Pick<EffectiveStreamSettings, 'frameRate' | 'quality' | 'scale'>

  windowId?: string

  encoderFlags?: boolean
}

export function buildVncArgs(options: VncArgsOptions): string[] {
  const { wait, defer } = frameArgs(options.settings.frameRate)
  const encoding = qualityArgs(options.settings.quality)
  const args = [
    '-display', options.display,
    '-rfbport', String(options.port),
    '-localhost',
    '-noipv6',
    '-forever',
    '-shared',
    '-noxdamage',
    '-rfbauth', options.passFile,
    '-wait', String(wait),
    '-defer', String(defer),
    '-speeds', encoding.speeds,

    '-scale', String(options.settings.scale),
  ]
  if (options.encoderFlags === true) {

    args.push(
      '-encodings', encoding.encodings,
      '-quality', String(encoding.jpegQuality),
      '-compress', String(encoding.compress),
    )
  }
  args.push('-quiet')
  if (options.windowId !== undefined && options.windowId !== '') {

    args.push('-id', options.windowId)
  }
  if (options.viewOnly) args.push('-viewonly')
  return args
}

export interface VncState {
  running: boolean
  port?: number
  viewOnly: boolean
  since?: string
  pid?: number

  password?: string

  windowId?: string

  windowTitle?: string

  windowGone?: WindowGoneInfo

  settings?: EffectiveStreamSettings

  streamKey?: string
}

export function streamKeyOf(settings: Pick<EffectiveStreamSettings, 'frameRate' | 'quality' | 'scale' | 'encoderFlags'>): string {
  return `fps=${settings.frameRate}|q=${settings.quality}|scale=${settings.scale}|enc=${settings.encoderFlags ? 'tight' : 'auto'}`
}

export interface VncEvents {
  onExit?(info: { code: number | null; signal: string | null; unexpected: boolean; detail: string }): void
  onWarn?(message: string): void

  onWindowGone?(info: WindowGoneInfo): void
}

export interface VncHostOptions {
  events?: VncEvents

  windowProbe?: WindowProbe

  windowWatchMs?: number
}

export function canConnectAbstractX(number: string): Promise<boolean> {
  return new Promise((resolve) => {
    let socket: import('node:net').Socket
    try {
      socket = net.connect({ path: `\0/tmp/.X11-unix/X${number}` })
    } catch {
      resolve(false)
      return
    }
    let settled = false
    const done = (ok: boolean): void => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(ok)
    }
    socket.once('connect', () => { done(true) })
    socket.once('error', () => { done(false) })
    socket.setTimeout(400, () => { done(false) })
  })
}

export async function probeX11(display: string): Promise<EnvironmentReport['x']> {
  const value = display.trim()
  if (value === '') {
    return { available: false, reason: '未设置 DISPLAY', hint: '在图形会话里启动 DSH，或把 profile 条目的 display 配成 :0' }
  }
  const match = /^:(\d+)(\.\d+)?$/.exec(value)
  if (match === null) {

    return { available: true, display: value }
  }
  const number = match[1] ?? '0'
  const socketPath = `/tmp/.X11-unix/X${number}`
  try {
    await fsp.access(socketPath)
    return { available: true, display: value }
  } catch {

    if (await canConnectAbstractX(number)) {
      return { available: true, display: value, reason: `经抽象套接字 @${socketPath} 可达（文件不存在）` }
    }
    return {
      available: false,
      display: value,
      reason: `X11 socket ${socketPath} 不可用（文件与抽象套接字都连不上）`,
      hint: '确认当前登录的是图形会话（XDG_SESSION_TYPE=x11），或改用配置键 display 指向正确 display',
    }
  }
}

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      server.close(() => { resolve(port) })
    })
  })
}

function probePort(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' })
    const done = (ok: boolean): void => { socket.destroy(); resolve(ok) }
    socket.once('connect', () => { done(true) })
    socket.once('error', () => { done(false) })
    socket.setTimeout(500, () => { done(false) })
  })
}

export function randomPassword(): string {
  const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = randomBytes(PASSWORD_LENGTH * 2)
  let out = ''
  for (const byte of bytes) {
    if (out.length >= PASSWORD_LENGTH) break
    const candidate = alphabet[byte % alphabet.length]
    if (candidate !== undefined) out += candidate
  }
  return out
}

export class VncHost {
  private child: ChildProcess | undefined
  private state: VncState = { running: false, viewOnly: true }
  private passFile: string | undefined
  private stderrTail = ''
  private stopping = false

  private queue: Promise<unknown> = Promise.resolve()

  private watcher: NodeJS.Timeout | undefined
  private readonly events: VncEvents
  private readonly windowProbe: WindowProbe
  private readonly windowWatchMs: number

  constructor(
    private readonly cfg: ResolvedConfig,
    options: VncHostOptions = {},
  ) {
    this.events = options.events ?? {}
    this.windowProbe = options.windowProbe ?? createWindowProbe({ display: cfg.display })
    this.windowWatchMs = Math.max(200, options.windowWatchMs ?? WINDOW_WATCH_MS)
  }

  setIntent(viewOnly: boolean): void {
    this.state = { ...this.state, viewOnly }
  }

  snapshot(): VncState {
    return { ...this.state }
  }

  async probe(): Promise<EnvironmentReport> {
    const binary = resolveExecutable(this.cfg.vncBinary)
    const x = await probeX11(this.cfg.display)
    const tools = probeWindowTools()
    const missing = this.windowProbe.unavailable()
    const encoder = binary === undefined ? undefined : await this.encoderSupport(binary)
    const x11vnc = binary === undefined
      ? {
        available: false,
        reason: `找不到 x11vnc 可执行文件（配置键 vncBinary = ${this.cfg.vncBinary}）`,
        hint: 'Ubuntu: `sudo apt install x11vnc`；装好后刷新即可，无需重启 DSH',
      }
      : { available: true, path: binary, ...(encoder === undefined ? {} : { encoder }) }
    const windows: EnvironmentReport['windows'] = missing === undefined
      ? { available: true, tools }
      : { available: false, tools, reason: missing.reason, hint: missing.hint }
    return { x11vnc, x, windows, ready: x11vnc.available && x.available }
  }

  private encoderSupport(binary: string): Promise<{ encodings: boolean; quality: boolean; compress: boolean }> {
    const cached = this.encoderCache.get(binary)
    if (cached !== undefined) return cached
    const pending = new Promise<{ encodings: boolean; quality: boolean; compress: boolean }>((resolve) => {
      execFile(binary, ['-opts'], { timeout: 10_000, maxBuffer: 1 << 20 }, (error, stdout) => {
        const text = `${stdout ?? ''}`

        if (error !== null && text.trim() === '') {
          resolve({ encodings: false, quality: false, compress: false })
          return
        }
        resolve({
          encodings: /(^|\s)-encodings(\s|$)/.test(text),
          quality: /(^|\s)-quality(\s|$)/.test(text),
          compress: /(^|\s)-compress(\s|$)/.test(text),
        })
      })
    })
    this.encoderCache.set(binary, pending)
    return pending
  }

  private readonly encoderCache = new Map<string, Promise<{ encodings: boolean; quality: boolean; compress: boolean }>>()

  start(options: StartOptions): Promise<{ state: VncState; started: boolean; restarted: boolean }> {
    const run = async (): Promise<{ state: VncState; started: boolean; restarted: boolean }> => {
      const sameTarget = (this.state.windowId ?? '') === (options.windowId ?? '')
      const sameStream = this.state.streamKey === streamKeyOf(options.settings)
      if (this.state.running && this.state.viewOnly === options.viewOnly && sameTarget && sameStream) {
        return { state: this.snapshot(), started: false, restarted: false }
      }
      const restarted = this.state.running

      if (restarted) await this.stopInternal('mode-switch')
      await this.spawn(options)
      return { state: this.snapshot(), started: true, restarted }
    }
    return this.enqueue(run)
  }

  stop(reason = 'stop'): Promise<{ stopped: boolean }> {
    return this.enqueue(() => this.stopInternal(reason))
  }

  private async stopInternal(reason: string): Promise<{ stopped: boolean }> {
    {
      this.clearWatcher()
      const child = this.child
      if (child === undefined) {
        await this.cleanupPassFile()
        this.markStopped()
        return { stopped: false }
      }
      this.stopping = true
      this.child = undefined
      const exited = new Promise<void>((resolve) => {
        child.once('exit', () => { resolve() })
      })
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
      const port = this.state.port
      this.markStopped()
      await this.cleanupPassFile()
      if (this.stderrTail.trim() !== '' && timedOut) {
        this.events.onWarn?.(`x11vnc 强制结束后仍有 stderr：${this.stderrTail.trim().slice(-400)}`)
      }
      void port
      void reason
      return { stopped: true }
    }
  }

  private markStopped(): void {
    const gone = this.state.windowGone
    const settings = this.state.settings
    this.state = {
      running: false,
      viewOnly: this.state.viewOnly,
      ...(gone === undefined ? {} : { windowGone: gone }),
      ...(settings === undefined ? {} : { settings }),
    }
  }

  private clearWatcher(): void {
    if (this.watcher !== undefined) clearInterval(this.watcher)
    this.watcher = undefined
  }

  private startWatcher(windowId: string, title?: string): void {
    this.clearWatcher()
    this.watcher = setInterval(() => {
      void this.checkWindow(windowId, title)
    }, this.windowWatchMs)
    this.watcher.unref?.()
  }

  private async checkWindow(windowId: string, title?: string): Promise<void> {
    if (!this.state.running || this.state.windowId !== windowId) {
      this.clearWatcher()
      return
    }
    let alive = false
    try {
      alive = await this.windowProbe.exists(windowId)
    } catch (error) {
      this.events.onWarn?.(`窗口存活探测失败：${error instanceof Error ? error.message : String(error)}`)
      return
    }
    if (alive) return
    if (!this.state.running || this.state.windowId !== windowId) return
    this.clearWatcher()
    await this.reportWindowGone(windowId, title)
  }

  private async reportWindowGone(windowId: string, title?: string): Promise<void> {
    if (this.state.windowGone !== undefined && this.state.windowGone.windowId === windowId) return
    const info: WindowGoneInfo = {
      windowId,
      ...(title === undefined || title === '' ? {} : { title }),
      at: new Date().toISOString(),
      message: `目标窗口${title === undefined || title === '' ? ` #${windowId}` : `「${title}」`}已关闭，串流已自动停止；再选一个窗口即可继续`,
    }
    this.state = { ...this.state, windowGone: info }
    this.events.onWindowGone?.(info)
    await this.enqueue(() => this.stopInternal('window-gone'))
  }

  async dispose(): Promise<void> {
    try {
      await this.stop('dispose')
    } catch {

    }
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task)
    this.queue = next.catch(() => undefined)
    return next
  }

  private async spawn(options: StartOptions): Promise<void> {
    const probe = await this.probe()
    if (!probe.ready) {
      throw new Error(probe.x11vnc.available ? (probe.x.reason ?? 'X11 不可用') : (probe.x11vnc.reason ?? 'x11vnc 不可用'))
    }
    const binary = probe.x11vnc.path ?? this.cfg.vncBinary
    const port = await findFreePort()
    const password = randomPassword()
    const passFile = await this.writePassFile(binary, password)

    const encoderFlags = probe.x11vnc.encoder !== undefined
      && probe.x11vnc.encoder.encodings
      && probe.x11vnc.encoder.quality
      && probe.x11vnc.encoder.compress
    const settings: EffectiveStreamSettings = { ...options.settings, encoderFlags }

    const args = buildVncArgs({
      display: this.cfg.display,
      port,
      passFile,
      viewOnly: options.viewOnly,
      settings,
      encoderFlags,
      ...(options.windowId === undefined || options.windowId === '' ? {} : { windowId: options.windowId }),
    })

    let child: ChildProcess
    try {
      child = spawn(binary, args, {
        stdio: ['ignore', 'ignore', 'pipe'],
        detached: false,
        env: { ...process.env, DISPLAY: this.cfg.display },
      })
    } catch (error) {
      await this.cleanupPassFile()
      throw new Error(`启动 x11vnc 失败：${error instanceof Error ? error.message : String(error)}`)
    }
    this.stderrTail = ''
    this.child = child
    this.passFile = passFile
    child.stderr?.on('data', (chunk: Buffer) => {
      this.stderrTail = `${this.stderrTail}${chunk.toString('utf8')}`.slice(-STDERR_KEEP)
    })
    child.once('exit', (code, signal) => {
      const wasCurrent = this.child === child
      const windowId = this.state.windowId
      const windowTitle = this.state.windowTitle
      if (wasCurrent) {
        this.child = undefined
        this.clearWatcher()
        this.markStopped()
        void this.cleanupPassFile()
      }

      const windowClosed = !this.stopping && windowId !== undefined && wasCurrent
      if (windowClosed) void this.reportWindowGone(windowId, windowTitle)
      const unexpected = !this.stopping && !windowClosed
      this.events.onExit?.({
        code,
        signal,
        unexpected,
        detail: `${this.stderrTail.trim().slice(-500)}`,
      })
    })

    const ready = await this.waitReady(child, port)
    if (!ready.ok) {
      try {
        child.kill('SIGKILL')
      } catch {

      }
      await this.cleanupPassFile()
      this.child = undefined
      this.clearWatcher()
      this.markStopped()
      throw new Error(ready.reason)
    }
    this.state = {
      running: true,
      port,
      viewOnly: options.viewOnly,
      since: new Date().toISOString(),
      pid: child.pid,
      password,
      settings,
      streamKey: streamKeyOf(settings),
      ...(options.windowId === undefined || options.windowId === '' ? {} : { windowId: options.windowId }),
      ...(options.windowTitle === undefined || options.windowTitle === '' ? {} : { windowTitle: options.windowTitle }),
    }

    if (options.windowId !== undefined && options.windowId !== '') {
      this.startWatcher(options.windowId, options.windowTitle)
    }
  }

  private async waitReady(child: ChildProcess, port: number): Promise<{ ok: true } | { ok: false; reason: string }> {
    const deadline = Date.now() + READY_TIMEOUT_MS
    for (;;) {
      if (child.exitCode !== null || child.signalCode !== null) {
        const tail = this.stderrTail.trim().split('\n').slice(-3).join(' / ')
        return { ok: false, reason: `x11vnc 启动即退出（code=${String(child.exitCode)}）${tail === '' ? '' : `：${tail}`}` }
      }
      if (await probePort(port)) return { ok: true }
      if (Date.now() > deadline) {
        const tail = this.stderrTail.trim().split('\n').slice(-3).join(' / ')
        return { ok: false, reason: `x11vnc 在 ${READY_TIMEOUT_MS}ms 内未监听 127.0.0.1:${port}${tail === '' ? '' : `：${tail}`}` }
      }
      await new Promise<void>((resolve) => { setTimeout(resolve, READY_POLL_MS) })
    }
  }

  private async writePassFile(binary: string, password: string): Promise<string> {
    await fsp.mkdir(this.cfg.stateDir, { recursive: true, mode: 0o700 })
    const file = path.join(this.cfg.stateDir, `rfbauth-${randomBytes(6).toString('hex')}.tmp`)
    await new Promise<void>((resolve, reject) => {
      execFile(binary, ['-storepasswd', password, file], { timeout: 10_000 }, (error, _stdout, stderr) => {
        if (error) reject(new Error(`x11vnc -storepasswd 失败：${stderr.trim() || error.message}`))
        else resolve()
      })
    })
    await fsp.chmod(file, 0o600)
    return file
  }

  private async cleanupPassFile(): Promise<void> {
    const file = this.passFile
    this.passFile = undefined
    if (file === undefined) return
    try {
      await fsp.rm(file, { force: true })
    } catch (error) {
      this.events.onWarn?.(`删除临时密码文件失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

export function defaultStateDir(home: string = os.homedir()): string {
  const dshHome = process.env.DSH_HOME && process.env.DSH_HOME.trim() !== '' ? process.env.DSH_HOME : home
  return path.join(dshHome, 'desktop-stream')
}
