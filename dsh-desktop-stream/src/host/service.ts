import { VncHost } from './x11vnc.ts'
import { H264Channel } from './h264.ts'
import { StreamProxy } from './proxy.ts'
import { createInputInjector, type InputInjector } from './input.ts'
import { createAuditor, type Auditor } from './audit.ts'
import { createWindowProbe, type WindowProbe } from './windows.ts'
import { resolveEffectiveSettings, snapScale, type ResolvedConfig } from './config.ts'
import {
  DEFAULT_ADAPT_TUNING, clearLock, createAdaptState, decideAdaptation, summarizeSamples, withLock,
  type AdaptState, type AdaptStats, type AdaptTuning, type NetSample,
} from './adapt.ts'
import { parseInputBatch } from '../shared/input.ts'
import { QUALITY_PRESETS, adaptRungs, presetById } from '../shared/presets.ts'
import { computeSameDisplaySelf } from '../shared/target.ts'
import {
  SESSION_DEFAULTS,
  type AdaptReport, type AdaptWindowReport, type AuditResult, type AutoRevokeInfo, type ClientSummary,
  type DesktopStreamSettings, type EffectiveStreamSettings, type InputReport, type PresetId, type SessionControls,
  type StartResult, type StatusResult, type StopResult, type StreamChannel, type StreamTarget, type TargetGeometry,
  type WindowGoneInfo, type WindowsReport,
} from '../shared/contracts.ts'

export class StreamError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly hint?: string,
  ) {
    super(message)
    this.name = 'StreamError'
  }
}

export interface ServiceOptions {
  cfg: ResolvedConfig
  readSettings(): DesktopStreamSettings
  version: string

  warn?(message: unknown): void

  windows?: WindowProbe

  windowWatchMs?: number

  adaptTuning?: Partial<AdaptTuning>

  ffmpeg?: { path?: string; argvPrefix?: string[]; skipProbe?: boolean; binary?: string }

  display?: import('./h264.ts').DisplayProbe

  run?: import('./bin.ts').Runner

  h264WatchMs?: number

  inputTooling?: { xdotool?: string }

  inputExec?: (file: string, argv: string[]) => void
}

const SWEEP_INTERVAL_MS = 5_000

const WS_KEEPALIVE_MS = 25_000

const WS_HEARTBEAT_TIMEOUT_MS = 120_000

export class DesktopStreamService {
  readonly vnc: VncHost

  readonly h264: H264Channel
  readonly proxy: StreamProxy
  readonly auditor: Auditor

  readonly injector: InputInjector
  private autoRevoke: AutoRevokeInfo | undefined

  private lastInputAtMs = 0

  private controlIntent = false

  private inputAuditSinceMs: number | undefined

  private emptySinceMs: number | undefined
  private sweeper: NodeJS.Timeout | undefined

  private keepaliveTimer: NodeJS.Timeout | undefined
  private disposed = false
  private readonly warn: (message: unknown) => void

  readonly windows: WindowProbe

  private target: StreamTarget = { kind: 'screen' }

  private session: SessionControls = { ...SESSION_DEFAULTS }

  private loopback = false

  private adapt: AdaptState = createAdaptState()

  private netSamples: NetSample[] = []

  private bandwidthMark: { bytes: number; atMs: number } | null = null

  private lastAdaptWindow: AdaptStats | null = null

  private windowStartedMs = 0
  private adaptTimer: NodeJS.Timeout | undefined

  private injected: NetSample | null = null

  private readonly tuning: AdaptTuning

  private adaptBusy = false

  private geometryCache: { key: string; atMs: number; value: TargetGeometry | undefined } | null = null

  private adaptEpoch = 0

  constructor(private readonly options: ServiceOptions) {
    this.warn = options.warn ?? ((message: unknown) => { console.warn('[dsh-desktop-stream]', message) })
    this.auditor = createAuditor(options.cfg.auditLog, () => options.readSettings().auditRetain)
    this.windows = options.windows ?? createWindowProbe({ display: options.cfg.display })
    this.vnc = new VncHost(options.cfg, {
      events: {
        onExit: (info) => {
          if (info.unexpected) {
            void this.auditor.write({ action: 'crash', detail: `x11vnc 退出 code=${String(info.code)} sig=${String(info.signal)} ${info.detail}`.trim() })
          }
        },
        onWarn: (message) => { this.warn(message) },
        onWindowGone: (info) => { void this.handleWindowGone(info) },
      },
      windowProbe: this.windows,
      ...(options.windowWatchMs === undefined ? {} : { windowWatchMs: options.windowWatchMs }),
    })
    this.h264 = new H264Channel({
      cfg: options.cfg,
      readSettings: () => ({ h264: options.readSettings().h264 }),
      windows: this.windows,
      auditor: this.auditor,
      warn: (message) => { this.warn(message) },
      ...(options.ffmpeg === undefined ? {} : { ffmpeg: options.ffmpeg }),
      ...(options.display === undefined ? {} : { display: options.display }),
      ...(options.run === undefined ? {} : { run: options.run }),
      ...(options.h264WatchMs === undefined ? {} : { windowWatchMs: options.h264WatchMs }),

      onStopped: (reason) => { void this.closeInputControlAudit(reason) },
    })
    this.proxy = new StreamProxy({
      onOpen: (summary) => {
        this.emptySinceMs = undefined
        void this.auditor.write({ action: 'connect', ...(summary.ip === undefined ? {} : { ip: summary.ip }), viewOnly: summary.viewOnly, detail: `client=${summary.id}` })
      },
      onClose: (summary, durationMs) => {
        void this.auditor.write({
          action: 'disconnect',
          ...(summary.ip === undefined ? {} : { ip: summary.ip }),
          viewOnly: summary.viewOnly,
          durationMs,
          detail: `client=${summary.id} in=${summary.bytesToServer}B out=${summary.bytesToClient}B frames=${summary.inputs}`,
        })
      },
      onIdle: () => {
        if (this.proxy.size === 0 && this.emptySinceMs === undefined) this.emptySinceMs = Date.now()
      },
      onWarn: (message) => { this.warn(message) },
    })
    this.injector = createInputInjector({
      display: options.cfg.display,
      ...(options.inputTooling === undefined ? {} : { tooling: options.inputTooling }),
      ...(options.inputExec === undefined ? {} : { exec: options.inputExec }),
      warn: (message) => { this.warn(message) },
    })
    this.sweeper = setInterval(() => { void this.sweep() }, SWEEP_INTERVAL_MS)
    this.sweeper.unref?.()
    this.keepaliveTimer = setInterval(() => { this.keepalive() }, WS_KEEPALIVE_MS)
    this.keepaliveTimer.unref?.()
    this.tuning = { ...DEFAULT_ADAPT_TUNING, ...options.cfg.adapt, ...(options.adaptTuning ?? {}) }
    this.windowStartedMs = Date.now()

    this.adaptTimer = setInterval(() => { void this.sampleNetwork() }, this.tuning.sampleMs)
    this.adaptTimer.unref?.()
  }

  private settings(): DesktopStreamSettings {
    return this.options.readSettings()
  }

  async status(context: { loopback?: boolean } = {}): Promise<StatusResult> {
    const environment = await this.vnc.probe()

    await this.h264.probe().catch(() => undefined)
    const settings = this.settings()
    const state = this.vnc.snapshot()
    const clients = this.proxy.list()
    const idleTimeoutMs = settings.idleTimeoutMinutes * 60_000

    const control = this.controlState()
    const lastInput = control.channel !== null && !control.viewOnly ? this.lastInputAtMs : 0
    const target = this.effectiveTarget(state)
    const notices: string[] = []
    if (!environment.x11vnc.available) notices.push(`${environment.x11vnc.reason ?? 'x11vnc 不可用'}——${environment.x11vnc.hint ?? ''}`.trim())
    if (!environment.x.available) notices.push(`${environment.x.reason ?? 'X11 不可用'}——${environment.x.hint ?? ''}`.trim())
    if (!environment.windows.available) notices.push(`${environment.windows.reason ?? '窗口模式不可用'}——${environment.windows.hint ?? ''}`.trim())
    if (!settings.allowControl) notices.push('「允许控制」已关闭（设置页可开）：当前只能只读观看。')
    if (!settings.allowLan) notices.push('「允许局域网访问」已关闭（默认）：仅 127.0.0.1/::1 可用；公网/局域网访问会被拒绝并记审计。')
    if (control.channel !== null && control.viewOnly) notices.push('当前为只读模式：需要操作桌面时点「接管控制」并确认。')
    if (control.channel === 'h264' && !control.viewOnly && !this.injector.available()) {
      notices.push('本机缺 xdotool：H.264 通道可以看但不能注入输入（装好后无需重启，刷新面板即可）。')
    }
    if (computeSameDisplaySelf({ loopback: context.loopback === true, running: state.running, target })) {
      notices.push('你正在同一块屏幕上查看自己（整屏串流会出现镜像套娃）：改用「窗口模式」选一个 App，或从手机/其他电脑访问。')
    }

    const effective = state.running && state.settings !== undefined
      ? state.settings
      : this.effectiveSettings(target.kind, context.loopback === true, environment)
    if (effective.note !== undefined) notices.push(effective.note)
    if (!effective.encoderFlags && environment.x11vnc.available) {
      notices.push('本机 x11vnc 不支持 `-encodings/-quality/-compress`（只认 `-speeds`）：编码细化改由浏览器侧的 qualityLevel/压缩级别伪编码生效，效果等价；不要为此升级 x11vnc。')
    }
    const geometry = await this.targetGeometry(target)
    this.injector.setActive(control.channel === 'h264' && !control.viewOnly)
    this.injector.setGeometry(this.h264.status().geometry)
    const base: StatusResult = {
      ok: true,
      version: this.options.version,
      running: state.running,
      viewOnly: control.viewOnly,
      controllable: control.channel !== null && !control.viewOnly,
      settings,
      effective,
      session: { ...this.session },
      environment,
      clients,
      h264: this.h264.status(),
      input: this.injector.status(),
      ...(control.channel === null ? {} : { channel: control.channel }),
      target,
      sameDisplaySelf: computeSameDisplaySelf({ loopback: context.loopback === true, running: state.running, target }),
      adapt: this.adaptReport(target.kind, settings),
      idle: {
        timeoutMs: idleTimeoutMs,
        ...(lastInput > 0 ? { lastInputAt: new Date(lastInput).toISOString() } : {}),
        ...(lastInput > 0 ? { remainingMs: Math.max(0, idleTimeoutMs - (Date.now() - lastInput)) } : {}),
      },
      notices,
    }
    if (state.port !== undefined) base.port = state.port
    if (state.since !== undefined) base.since = state.since
    if (state.pid !== undefined) base.pid = state.pid

    if (state.password !== undefined && state.running) base.password = state.password
    if (this.autoRevoke !== undefined) base.autoRevoke = this.autoRevoke
    if (state.windowGone !== undefined && !state.running) base.windowGone = state.windowGone
    if (geometry !== undefined) base.targetGeometry = geometry
    return base
  }

  private controlState(): { channel: StreamChannel | null; viewOnly: boolean } {
    const allowControl = this.settings().allowControl
    if (this.h264.status().running) {
      return { channel: 'h264', viewOnly: !allowControl || !this.controlIntent }
    }
    const vnc = this.vnc.snapshot()
    if (vnc.running) return { channel: 'vnc', viewOnly: !allowControl || vnc.viewOnly }
    return { channel: null, viewOnly: true }
  }

  private markInput(): void {
    this.lastInputAtMs = Date.now()
  }

  private async openInputControlAudit(channel: StreamChannel): Promise<void> {
    if (this.inputAuditSinceMs !== undefined) return
    this.inputAuditSinceMs = Date.now()
    this.injector.reset()
    await this.auditor.write({ action: 'input-control', viewOnly: false, detail: `start channel=${channel}` })
  }

  private async closeInputControlAudit(reason: string): Promise<void> {
    if (this.inputAuditSinceMs === undefined) return
    const since = this.inputAuditSinceMs
    this.inputAuditSinceMs = undefined
    const counters = this.injector.countersSnapshot()
    this.injector.reset()
    await this.auditor.write({
      action: 'input-control',
      viewOnly: true,
      detail: `stop channel=h264 reason=${reason} duration=${Math.round((Date.now() - since) / 1000)}s`
        + ` moves=${counters.moves} clicks=${counters.clicks} keys=${counters.keys}`
        + ` dropped=${counters.dropped} coalesced=${counters.coalesced} rejected=${counters.rejected}`,
    })
  }

  async injectInput(body: unknown): Promise<InputReport> {
    if (this.disposed) throw new StreamError(503, '插件正在卸载，串流不可用')
    const control = this.controlState()
    if (control.channel === null) {
      throw new StreamError(409, '串流未运行，输入不生效', '先点「连接」把画面拉起来，再「接管控制」')
    }
    if (control.viewOnly) {
      throw new StreamError(409, '当前不是控制模式，输入不生效', '先点「接管控制」并确认（宿主不接受未经确认的输入）')
    }
    if (control.channel !== 'h264') {
      throw new StreamError(
        409,
        '兼容（VNC）通道的输入不走这里',
        'noVNC 已经把指针/键盘事件直接发给 x11vnc；这条入口只服务 H.264 通道（两条一起注入会点两下）',
      )
    }
    if (!this.injector.available()) {
      throw new StreamError(
        503,
        '本机缺 xdotool，无法注入输入',
        'Ubuntu: `sudo apt install xdotool`；装好后刷新面板即可（不用重启 DSH）。VNC 通道的控制不受影响',
      )
    }
    const parsed = parseInputBatch(body)
    if (!parsed.ok) throw new StreamError(400, parsed.error, '面板会自动分批发送；手工调用请按 README「H.264 通道控制」的事件格式')

    this.injector.setGeometry(this.h264.status().geometry)
    const accepted = this.injector.push(parsed.events)
    this.markInput()
    const timeoutMs = this.settings().idleTimeoutMinutes * 60_000
    return {
      ok: true,
      accepted,
      counters: this.injector.countersSnapshot(),
      lastInputAt: new Date(this.lastInputAtMs).toISOString(),
      expiresAt: new Date(this.lastInputAtMs + timeoutMs).toISOString(),
    }
  }

  private keepalive(): void {
    if (this.disposed) return
    if (!this.vnc.snapshot().running) return
    if (this.proxy.size === 0) return
    this.proxy.pingClients()
    const dropped = this.proxy.pruneDeadClients(WS_HEARTBEAT_TIMEOUT_MS)
    if (dropped.length > 0) {
      this.warn(`WS 心跳超时：断开 ${dropped.length} 个无回执连接`)
      void this.auditor.write({ action: 'disconnect', detail: `heartbeat 超时断开 ${dropped.join(',')}` })
    }
  }

  private effectiveSettings(
    targetKind: 'window' | 'screen',
    loopback: boolean,
    environment: { x11vnc: { encoder?: { encodings: boolean; quality: boolean; compress: boolean } } },
  ): EffectiveStreamSettings {
    const encoder = environment.x11vnc.encoder
    return resolveEffectiveSettings({
      settings: this.settings(),
      target: targetKind,
      loopback,
      session: this.session,
      encoderFlags: encoder !== undefined && encoder.encodings && encoder.quality && encoder.compress,
    })
  }

  async setSession(
    patch: Partial<SessionControls> & { preset?: PresetId | null; unlock?: boolean },
    context: { loopback?: boolean } = {},
  ): Promise<StatusResult> {
    if (this.disposed) throw new StreamError(503, '插件正在卸载，串流不可用')
    const next: SessionControls = { ...this.session }
    let manualAction = false
    if (patch.unlock === true) {
      this.adaptEpoch += 1
      this.adapt = clearLock(this.adapt)
    }
    if (patch.preset !== undefined) {
      if (patch.preset === null) {

        next.manual = false
        delete next.scale
        delete next.frameRate
        delete next.quality
        delete next.adaptPreset
        manualAction = true
      } else {
        const preset = presetById(patch.preset)
        if (preset === undefined) throw new StreamError(400, `未知画质档位 ${String(patch.preset)}`, '只接受 smooth/balanced/clear')
        next.manual = true
        next.scale = preset.scale
        next.frameRate = preset.frameRate
        next.quality = preset.quality
        delete next.adaptPreset
        manualAction = true
      }
    }
    if (typeof patch.manual === 'boolean') {
      next.manual = patch.manual
      if (patch.manual) manualAction = true
    }
    if (patch.frameRate !== undefined) {
      if (typeof patch.frameRate !== 'number' || !Number.isFinite(patch.frameRate)) {
        throw new StreamError(400, 'frameRate 必须是数字', '取值范围 1–30')
      }
      next.frameRate = Math.min(30, Math.max(1, Math.round(patch.frameRate)))
      manualAction = true
    }
    if (patch.quality !== undefined) {
      if (patch.quality !== 'low' && patch.quality !== 'balanced' && patch.quality !== 'high') {
        throw new StreamError(400, 'quality 只接受 low/balanced/high', '从面板的档位选择里选一个')
      }
      next.quality = patch.quality
      manualAction = true
    }
    if (patch.scale !== undefined) {

      next.scale = snapScale(patch.scale)
      manualAction = true
    }
    if (manualAction) {

      delete next.adaptPreset
      this.adaptEpoch += 1
      this.adapt = withLock(this.adapt, Date.now(), this.tuning.lockMs)
    }
    this.session = next
    const state = this.vnc.snapshot()

    if (state.running) {
      const target: StreamTarget = state.windowId === undefined
        ? { kind: 'screen' }
        : { kind: 'window', windowId: state.windowId, ...(state.windowTitle === undefined ? {} : { title: state.windowTitle }) }
      await this.start(state.viewOnly, target, context)
      return this.status(context)
    }
    return this.status(context)
  }

  async injectAdaptSample(
    patch: { bandwidthKBps?: number | null; rttMs?: number | null; frameLatencyMs?: number | null } | null,
    context: { loopback?: boolean } = {},
  ): Promise<StatusResult> {
    if (this.disposed) throw new StreamError(503, '插件正在卸载，串流不可用')
    if (!this.options.cfg.adaptInject) {
      throw new StreamError(
        403,
        '采样注入未开启（默认关闭）',
        '验收实例在 profile 的 cordis.patch.yml 里给 desktop-stream 配 adapt.inject: true 后重载插件',
      )
    }
    if (patch === null) {
      this.injected = null
      this.netSamples = []
      this.bandwidthMark = null
      this.windowStartedMs = Date.now()
      await this.auditor.write({ action: 'adapt', detail: 'inject=off 恢复真实采样' })
      return this.status(context)
    }
    const pick = (value: number | null | undefined): number | null => {
      if (value === undefined || value === null) return null
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new StreamError(400, '注入值必须是数字或 null', '例如 {"rttMs":600,"bandwidthKBps":30}')
      }
      return Math.max(0, Math.round(value * 10) / 10)
    }
    this.injected = {
      atMs: Date.now(),
      bandwidthKBps: pick(patch.bandwidthKBps),
      rttMs: pick(patch.rttMs),
      frameLatencyMs: pick(patch.frameLatencyMs),
    }
    this.netSamples = []
    this.windowStartedMs = Date.now()
    this.adaptEpoch += 1
    await this.auditor.write({
      action: 'adapt',
      detail: `inject=on rtt=${String(patch.rttMs ?? '—')} bw=${String(patch.bandwidthKBps ?? '—')} frame=${String(patch.frameLatencyMs ?? '—')}`,
    })
    return this.status(context)
  }

  private async sampleNetwork(): Promise<void> {
    if (this.disposed) return
    const now = Date.now()
    const settings = this.settings()
    const state = this.vnc.snapshot()
    if (!settings.autoAdapt || !state.running || this.proxy.size === 0) {
      this.netSamples = []
      this.bandwidthMark = null
      this.windowStartedMs = now
      return
    }
    const snapshot = this.proxy.networkStats()

    this.proxy.pingClients()
    let sample: NetSample
    if (this.injected !== null) {
      sample = { ...this.injected, atMs: now }
    } else {
      const previous = this.bandwidthMark
      this.bandwidthMark = { bytes: snapshot.bytesToClient, atMs: now }
      const seconds = previous === null ? 0 : (now - previous.atMs) / 1000
      const bandwidthKBps = previous === null || seconds <= 0
        ? null
        : Math.round(((snapshot.bytesToClient - previous.bytes) / 1024 / seconds) * 10) / 10
      sample = { atMs: now, bandwidthKBps, rttMs: snapshot.rttMs, frameLatencyMs: snapshot.stallMs }
    }
    this.netSamples.push(sample)
    this.netSamples = this.netSamples.filter((item) => item.atMs >= now - this.tuning.windowMs)
    if (now - this.windowStartedMs < this.tuning.windowMs) return
    if (this.adaptBusy) return
    this.windowStartedMs = now
    this.lastAdaptWindow = summarizeSamples(this.netSamples)
    await this.evaluateAdapt(this.lastAdaptWindow)
  }

  private async evaluateAdapt(stats: AdaptStats | null): Promise<void> {
    this.adaptBusy = true
    try {
      await this.evaluateAdaptInner(stats)
    } finally {
      this.adaptBusy = false
    }
  }

  private async evaluateAdaptInner(stats: AdaptStats | null): Promise<void> {
    const epoch = this.adaptEpoch
    const settings = this.settings()
    const state = this.vnc.snapshot()
    const target = this.effectiveTarget(state)
    const baseScale = target.kind === 'window' ? settings.windowScale : settings.streamScale
    const { ceilingIndex } = adaptRungs(baseScale)
    const outcome = decideAdaptation({
      state: this.adapt,
      stats,
      ceilingIndex,
      nowMs: Date.now(),
      tuning: this.tuning,
      enabled: settings.autoAdapt,
    })
    if (!outcome.changed) {
      if (epoch === this.adaptEpoch) this.adapt = outcome.state
      return
    }

    if (epoch !== this.adaptEpoch) return
    const preset = outcome.state.level === null ? undefined : QUALITY_PRESETS[outcome.state.level]
    const nextSession: SessionControls = { ...this.session }
    if (preset === undefined) delete nextSession.adaptPreset
    else nextSession.adaptPreset = preset.id
    this.session = nextSession
    await this.auditor.write({
      action: 'adapt',
      viewOnly: state.viewOnly,
      detail: `${outcome.direction === 'down' ? '降档' : '升档'} level=${String(outcome.state.level)}`
        + ` preset=${preset?.id ?? 'settings'} rtt=${String(stats?.rttMs ?? '—')}ms`
        + ` frame=${String(stats?.frameLatencyMs ?? '—')}ms bw=${String(stats?.bandwidthKBps ?? '—')}KB/s`,
    })
    if (!state.running) {
      if (epoch === this.adaptEpoch) this.adapt = outcome.state
      return
    }

    const current: StreamTarget = state.windowId === undefined
      ? { kind: 'screen' }
      : { kind: 'window', windowId: state.windowId, ...(state.windowTitle === undefined ? {} : { title: state.windowTitle }) }

    if (epoch !== this.adaptEpoch) return
    this.warn(`网络自适应：${outcome.state.reason ?? ''}`)
    try {
      await this.start(state.viewOnly, current, { loopback: this.loopback })
    } catch (error) {
      this.warn(`网络自适应重启失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {

      if (epoch === this.adaptEpoch) this.adapt = outcome.state
    }
  }

  private adaptReport(targetKind: 'window' | 'screen', settings: DesktopStreamSettings): AdaptReport {
    const baseScale = targetKind === 'window' ? settings.windowScale : settings.streamScale
    const { ceilingIndex } = adaptRungs(baseScale)
    const now = Date.now()
    const lockUntil = this.adapt.lockUntilMs
    const locked = lockUntil !== null && now < lockUntil
    const ceilingPreset = QUALITY_PRESETS[Math.min(Math.max(0, ceilingIndex), QUALITY_PRESETS.length - 1)]
    const levelPreset = this.adapt.level === null ? undefined : QUALITY_PRESETS[this.adapt.level]
    const remainingLockMs = locked && lockUntil !== null ? Math.max(0, lockUntil - now) : 0
    const window = this.lastAdaptWindow === null
      ? undefined
      : {
        samples: this.lastAdaptWindow.samples,
        bandwidthKBps: this.lastAdaptWindow.bandwidthKBps,
        rttMs: this.lastAdaptWindow.rttMs,
        frameLatencyMs: this.lastAdaptWindow.frameLatencyMs,
        verdict: this.adapt.lastVerdict,
      } satisfies AdaptWindowReport
    const report: AdaptReport = {
      enabled: settings.autoAdapt && ceilingIndex >= 0,
      level: this.adapt.level,
      ceiling: ceilingPreset.id,
      locked,
      remainingLockMs,
      streaks: { weak: this.adapt.weakWindows, surplus: this.adapt.surplusWindows },
    }
    if (levelPreset !== undefined) report.preset = levelPreset.id
    if (locked) report.reason = `已锁定，${String(Math.ceil(remainingLockMs / 1000))} 秒后恢复自适应`
    else if (this.adapt.reason !== null) report.reason = this.adapt.reason
    else if (!settings.autoAdapt) report.reason = '网络自适应已关闭（设置 autoAdapt）'
    else if (ceilingIndex < 0) report.reason = '已是设置里的最低档（流畅），没有可降空间'
    if (lockUntil !== null && locked) report.lockedUntil = new Date(lockUntil).toISOString()
    if (this.adapt.lastChangeMs !== null) report.lastChangeAt = new Date(this.adapt.lastChangeMs).toISOString()
    if (this.adapt.lastAction !== null) report.lastAction = this.adapt.lastAction
    if (window !== undefined) report.window = window
    return report
  }

  private async targetGeometry(target: StreamTarget): Promise<TargetGeometry | undefined> {
    const key = target.kind === 'window' ? `window:${target.windowId}` : 'screen'
    const now = Date.now()
    const cached = this.geometryCache

    if (cached !== null && cached.key === key && now - cached.atMs < 3000) return cached.value
    let value: TargetGeometry | undefined
    try {
      if (target.kind === 'window') {
        const geometry = await this.windows.geometry(target.windowId)
        value = geometry === undefined
          ? undefined
          : { width: geometry.width, height: geometry.height, source: 'window' }
      } else {
        const screen = await this.windows.screen()
        value = screen === undefined ? undefined : { width: screen.width, height: screen.height, source: 'screen' }
      }
    } catch {
      value = undefined
    }
    this.geometryCache = { key, atMs: now, value }
    return value
  }

  private effectiveTarget(state: { running: boolean; windowId?: string; windowTitle?: string }): StreamTarget {
    if (state.running && state.windowId !== undefined) {
      return { kind: 'window', windowId: state.windowId, ...(state.windowTitle === undefined ? {} : { title: state.windowTitle }) }
    }
    if (!state.running) return this.target
    return { kind: 'screen' }
  }

  async start(
    viewOnly: boolean,
    target: StreamTarget = { kind: 'screen' },
    context: { loopback?: boolean } = {},
  ): Promise<StartResult> {
    if (this.disposed) throw new StreamError(503, '插件正在卸载，串流不可用')
    const settings = this.settings()
    if (!viewOnly && !settings.allowControl) {
      throw new StreamError(403, '「允许控制」已关闭', '到 设置 → 插件 → dsh-desktop-stream 打开 allowControl 后重试')
    }
    const environment = await this.vnc.probe()
    if (!environment.ready) {
      const missing = environment.x11vnc.available ? environment.x : environment.x11vnc
      throw new StreamError(503, missing.reason ?? '前置缺失，无法启动串流', missing.hint)
    }
    let windowId: string | undefined
    let windowTitle: string | undefined
    if (target.kind === 'window') {
      windowId = target.windowId
      if (!environment.windows.available) {
        throw new StreamError(
          503,
          environment.windows.reason ?? '窗口模式不可用',
          environment.windows.hint ?? '改用整屏模式（会出现镜像套娃），或装好 xdotool 后重试',
        )
      }
      if (!await this.windows.exists(windowId)) {
        throw new StreamError(
          409,
          '目标窗口不存在或已关闭',
          '点「刷新窗口」重新选一个（窗口列表来自 xdotool search --onlyvisible）',
        )
      }
      windowTitle = await this.windows.title(windowId)
    }
    const wasRunning = this.vnc.snapshot().running

    if (this.h264.status().running) {
      await this.h264.stop('channel-switch').catch((error: unknown) => { this.warn(`停 H.264 通道失败：${String(error)}`) })

      await this.closeInputControlAudit('channel-switch')
      await this.auditor.write({
        action: 'channel-switch',
        detail: `h264 → vnc target=${target.kind === 'window' ? `window=${target.windowId}` : 'screen'}`,
      })
    }

    this.controlIntent = !viewOnly

    this.loopback = context.loopback === true
    const targetKind = target.kind === 'window' ? 'window' : 'screen'
    const effective = this.effectiveSettings(targetKind, this.loopback, environment)
    const result = await this.vnc.start({
      viewOnly,
      settings: effective,
      ...(windowId === undefined ? {} : { windowId }),
      ...(windowTitle === undefined ? {} : { windowTitle }),
    })
    this.target = result.state.running
      ? (result.state.windowId === undefined
        ? { kind: 'screen' }
        : { kind: 'window', windowId: result.state.windowId, ...(result.state.windowTitle === undefined ? {} : { title: result.state.windowTitle }) })
      : target
    if (!viewOnly) this.lastInputAtMs = Date.now()
    if (result.started) {
      const targetText = this.target.kind === 'screen' ? 'screen' : `window=${this.target.windowId}`
      await this.auditor.write({
        action: result.restarted ? 'restart' : 'start',
        viewOnly,
        ...(result.state.port === undefined ? {} : {
          detail: `port=${result.state.port} target=${targetText} fps=${effective.frameRate} quality=${effective.quality}`
            + ` scale=${effective.scale} jpeg=${effective.jpegQuality} compress=${effective.compress}`
            + ` source=${effective.source}${effective.autoDowngraded ? ' auto-downgrade' : ''}`,
        }),
      })
      if (result.restarted && this.proxy.size > 0) {

        this.proxy.closeAll('mode-switch')
      }
    }
    void wasRunning
    return { ...(await this.status(context)), started: result.started, restarted: result.restarted }
  }

  async stop(reason = 'api'): Promise<StopResult> {

    this.controlIntent = false
    await this.closeInputControlAudit(reason)
    this.proxy.closeAll('stop')

    await this.h264.stop(reason).catch((error: unknown) => { this.warn(`停 H.264 通道失败：${String(error)}`) })
    const { stopped } = await this.vnc.stop(reason)
    this.emptySinceMs = undefined
    this.lastInputAtMs = 0
    this.autoRevoke = undefined
    if (stopped) await this.auditor.write({ action: 'stop', detail: reason })
    return { ok: true, stopped, status: await this.status() }
  }

  async attachH264(options: {
    req: { method?: string; headers: Record<string, string | string[] | undefined> }
    socket: import('node:stream').Duplex
    head: Buffer
    target: StreamTarget

    control?: boolean
  }): Promise<void> {
    if (this.disposed) {
      options.socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n')
      return
    }

    const vncRunning = this.vnc.snapshot().running
    const h264Running = this.h264.status().running
    const from = vncRunning ? 'vnc' : (h264Running ? 'h264(重启)' : 'idle')
    if (vncRunning) {
      this.proxy.closeAll('channel-switch')
      await this.vnc.stop('channel-switch').catch((error: unknown) => { this.warn(`停 x11vnc 失败：${String(error)}`) })
    }

    await this.auditor.write({
      action: 'channel-switch',
      detail: `${from} → h264 target=${options.target.kind === 'window' ? `window=${options.target.windowId}` : 'screen'}`,
    })
    this.target = options.target

    const settings = this.settings()
    const denyReason = settings.allowControl
      ? undefined
      : '「允许控制」已关闭：这条通道只能看（设置 → 插件 → dsh-desktop-stream 打开 allowControl）'
    const wantControl = options.control === true && denyReason === undefined
    this.controlIntent = wantControl
    if (options.control === true && denyReason !== undefined) {
      await this.auditor.write({ action: 'input-control', viewOnly: true, detail: 'deny channel=h264 允许控制已关闭' })
    }
    await this.h264.attach({
      ...options,
      viewOnly: !wantControl,
      ...(denyReason === undefined ? {} : { controlNotice: denyReason }),
    })
    if (wantControl && this.h264.status().running) {
      await this.openInputControlAudit('h264')
    } else {
      await this.closeInputControlAudit('readonly')
    }
  }

  async listWindows(): Promise<WindowsReport> {
    return this.windows.list()
  }

  private async handleWindowGone(info: WindowGoneInfo): Promise<void> {
    this.proxy.closeAll('window-gone')
    this.emptySinceMs = undefined
    this.lastInputAtMs = 0
    this.autoRevoke = undefined
    await this.auditor.write({
      action: 'window-gone',
      detail: `window=${info.windowId}${info.title === undefined ? '' : ` title=${info.title}`} 自动停流`,
    })
  }

  async recordInput(peerId?: string): Promise<{ ok: true; lastInputAt: string; expiresAt: string }> {
    const control = this.controlState()
    if (control.channel === null || control.viewOnly) {
      throw new StreamError(409, '当前不是控制模式，输入不生效', '先点「接管控制」并确认')
    }
    this.markInput()
    const timeoutMs = this.settings().idleTimeoutMinutes * 60_000
    void peerId
    return {
      ok: true,
      lastInputAt: new Date(this.lastInputAtMs).toISOString(),
      expiresAt: new Date(this.lastInputAtMs + timeoutMs).toISOString(),
    }
  }

  async audit(limit: number): Promise<AuditResult> {
    return { ok: true, entries: await this.auditor.tail(limit), logPath: this.auditor.logPath }
  }

  async revokeControl(reason: 'idle' | 'manual'): Promise<void> {

    if (this.h264.status().running) {
      if (!this.controlIntent) return
      this.controlIntent = false
      this.h264.setViewOnly(true, reason === 'idle'
        ? '已较长时间没有输入，自动退回只读（再点「接管控制」即可继续）'
        : '宿主已把会话切回只读')
      this.autoRevoke = { at: new Date().toISOString(), reason }
      await this.closeInputControlAudit(reason)
      await this.auditor.write({ action: 'auto-revoke', viewOnly: true, detail: `${reason}: H.264 控制模式 → 只读` })
      return
    }
    const state = this.vnc.snapshot()
    if (!state.running || state.viewOnly) return

    const hadClients = this.proxy.size > 0
    this.proxy.closeAll('revoke')
    if (!hadClients) {

      this.vnc.setIntent(true)
      await this.vnc.stop('idle')
      this.autoRevoke = { at: new Date().toISOString(), reason }
      await this.auditor.write({ action: 'auto-revoke', viewOnly: true, detail: `${reason}: 无客户端 → 停流（状态标记只读）` })
      return
    }

    const windowId = state.windowId
    const effective = state.settings ?? this.effectiveSettings(
      windowId === undefined ? 'screen' : 'window',
      this.loopback,
      await this.vnc.probe(),
    )
    await this.vnc.start({
      viewOnly: true,
      settings: effective,
      ...(windowId === undefined ? {} : { windowId }),
      ...(state.windowTitle === undefined ? {} : { windowTitle: state.windowTitle }),
    })
    this.autoRevoke = { at: new Date().toISOString(), reason }
    await this.auditor.write({ action: 'auto-revoke', viewOnly: true, detail: `${reason}: 控制模式 → 只读` })
  }

  private async sweep(): Promise<void> {
    if (this.disposed) return
    try {
      const state = this.vnc.snapshot()
      const h264Running = this.h264.status().running
      if (!state.running && !h264Running) {
        this.emptySinceMs = undefined
        return
      }
      const settings = this.settings()

      if (!settings.allowControl && this.controlIntent) {
        await this.revokeControl('manual')
        return
      }

      const control = this.controlState()
      if (control.channel !== null && !control.viewOnly) {
        const idleLimit = settings.idleTimeoutMinutes * 60_000
        if (this.lastInputAtMs > 0 && Date.now() - this.lastInputAtMs > idleLimit) {
          this.warn(`控制模式空闲 ${settings.idleTimeoutMinutes} 分钟，自动退回只读`)
          await this.revokeControl('idle')
          return
        }
      }
      if (!state.running) return
      if (this.proxy.size === 0) {
        if (this.emptySinceMs === undefined) this.emptySinceMs = Date.now()
        const keepMs = Math.max(this.options.cfg.reconnectGraceMs, this.options.cfg.emptyStopMs)
        if (Date.now() - this.emptySinceMs >= keepMs) {
          await this.proxy.closeAll('empty')
          const { stopped } = await this.vnc.stop('no-client')
          if (stopped) await this.auditor.write({ action: 'stop', detail: `no-client: 无客户端超过 ${Math.round(keepMs / 1000)}s` })
          this.emptySinceMs = undefined
        }
      } else {
        this.emptySinceMs = undefined
      }
    } catch (error) {
      this.warn(`守卫轮询失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  async dispose(): Promise<void> {
    this.disposed = true
    if (this.sweeper !== undefined) clearInterval(this.sweeper)
    this.sweeper = undefined
    if (this.keepaliveTimer !== undefined) clearInterval(this.keepaliveTimer)
    this.keepaliveTimer = undefined
    this.controlIntent = false
    await this.closeInputControlAudit('dispose')
    if (this.adaptTimer !== undefined) clearInterval(this.adaptTimer)
    this.adaptTimer = undefined
    this.proxy.closeAll('dispose')
    await this.h264.dispose()
    await this.vnc.dispose()
  }

  defaultTarget(): StreamTarget {
    return this.target
  }

  clients(): ClientSummary[] {
    return this.proxy.list()
  }
}
