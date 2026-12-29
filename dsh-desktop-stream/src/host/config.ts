import * as os from 'node:os'
import * as path from 'node:path'
import z from '@deepseek-ai/schemastery'
import {
  H264_DEFAULTS, H264_MAX_FPS, H264_MIN_FPS, H264_PRESETS, type H264Preset, type H264Settings,
} from '../shared/h264.ts'
import {
  QUALITY_LEVELS,
  SESSION_DEFAULTS,
  SETTINGS_DEFAULTS,
  STREAM_SCALES,
  TARGET_MODES,
  type DesktopStreamSettings,
  type EffectiveStreamSettings,
  type QualityLevel,
  type SessionControls,
  type StreamScale,
  type TargetMode,
} from '../shared/contracts.ts'
import { ADAPT_CONFIG_DEFAULTS, resolveAdaptTuning, type AdaptConfig, type AdaptTuning } from './adapt.ts'
import { presetById, presetOfParams } from '../shared/presets.ts'

export interface StaticConfig {

  vncBinary: string

  display: string

  stateDir: string

  emptyStopMinutes: number

  reconnectGraceSeconds: number

  adapt: AdaptConfig

  settings: Partial<DesktopStreamSettings>
}

export const SettingsSchema = z.object({
  frameRate: z.number().min(1).max(30)
    .description('目标帧率（fps）：映射到 x11vnc 的 `-wait`/`-defer` 轮询间隔。越高越流畅、CPU 与带宽越高')
    .default(SETTINGS_DEFAULTS.frameRate),
  quality: z.union([...QUALITY_LEVELS] as const)
    .description('画质档位：映射到 x11vnc `-speeds`（low=优先省带宽 / balanced / high=优先画质）')
    .default(SETTINGS_DEFAULTS.quality),
  allowControl: z.boolean()
    .description('是否允许「接管控制」。关闭后只读，控制按钮禁用并说明原因（默认开启，但控制永远需要二次确认）')
    .default(SETTINGS_DEFAULTS.allowControl),
  allowLan: z.boolean()
    .description('是否允许非回环来源访问（默认否：只允许 127.0.0.1/::1 访问；开启后局域网与 Cloudflare 隧道域名可用）')
    .default(SETTINGS_DEFAULTS.allowLan),
  idleTimeoutMinutes: z.number().min(1).max(120)
    .description('控制模式空闲超时（分钟）：无鼠标/键盘输入到点由宿主自动退回只读')
    .default(SETTINGS_DEFAULTS.idleTimeoutMinutes),
  auditRetain: z.number().min(20).max(10000)
    .description('审计保留条数（超出按最旧裁剪；文件在 stateDir/audit.log）')
    .default(SETTINGS_DEFAULTS.auditRetain),
  defaultTarget: z.union([...TARGET_MODES] as const)
    .description('默认串流目标：window=只串流一个窗口（默认，同机看不会镜像套娃）；screen=整屏（同机访问会套娃）。整屏模式作为能力保留，缺 xdotool / 没有可用窗口时自动回落')
    .default(SETTINGS_DEFAULTS.defaultTarget),
  streamScale: z.number().min(0.5).max(1)
    .description('整屏模式的缩放档位（0.5/0.75/1，x11vnc `-scale`）：0.5 = 1920×1080 缩到 960×540，像素量/带宽/CPU 编解码约降到 1/4。窗口模式用 windowScale')
    .default(SETTINGS_DEFAULTS.streamScale),
  windowScale: z.number().min(0.5).max(1)
    .description('窗口模式的缩放档位（0.5/0.75/1）：窗口本身就不大，默认 1（不缩放）')
    .default(SETTINGS_DEFAULTS.windowScale),
  autoDowngrade: z.boolean()
    .description('非回环来源（局域网/Cloudflare 隧道/手机）自动降档一次：帧率 12→8、画质降一档、缩放 ×0.75；面板会显示「已按远程访问自动降档」，可手动覆盖')
    .default(SETTINGS_DEFAULTS.autoDowngrade),
  autoAdapt: z.boolean()
    .description('运行期网络自适应：按带宽/通道 RTT/帧延迟的滑动窗口自动降或升一个画质档位（上限 = 设置默认档，永不自动到「清晰」；冷却 15s；手动选档后锁定 60s）。关闭 = 完全不调')
    .default(SETTINGS_DEFAULTS.autoAdapt),

  h264: z.object({
    enabled: z.boolean()
      .description('默认使用「流畅（H.264 60fps）」通道（软编 libx264 + 浏览器 WebCodecs）。默认关闭 = 仍走 VNC；浏览器不支持 WebCodecs 时面板会自动降级回 VNC 并说明')
      .default(H264_DEFAULTS.enabled),
    frameRate: z.number().min(H264_MIN_FPS).max(H264_MAX_FPS)
      .description('H.264 通道帧率（15–60，默认 60）：60fps = 画面顺滑；带宽不够时降到 30 可省约一半流量')
      .default(H264_DEFAULTS.frameRate),
    preset: z.union([...H264_PRESETS] as const)
      .description('libx264 软编预设（默认 veryfast：1080p60 实测约 290KB/s、1.5 核；ultrafast 更快但码率更高）')
      .default(H264_DEFAULTS.preset),
  }).default({ ...H264_DEFAULTS }),
})

export const AdaptSchema = z.object({
  sampleMs: z.number().min(100).max(10000)
    .description('采样周期（毫秒）：每这么久采一次带宽/RTT/帧延迟')
    .default(ADAPT_CONFIG_DEFAULTS.sampleMs),
  windowSeconds: z.number().min(1).max(20)
    .description('滑动窗口长度（秒）：一个窗口聚合完才判一次（推荐 5–8 秒）')
    .default(ADAPT_CONFIG_DEFAULTS.windowSeconds),
  cooldownSeconds: z.number().min(15).max(300)
    .description('两次自动调整之间的冷却（秒，下限 15 硬约束）')
    .default(ADAPT_CONFIG_DEFAULTS.cooldownSeconds),
  lockSeconds: z.number().min(60).max(600)
    .description('用户手动选档后的锁定时长（秒，下限 60 硬约束）')
    .default(ADAPT_CONFIG_DEFAULTS.lockSeconds),
  rttWeakMs: z.number().min(10).max(10000)
    .description('通道 RTT 超过它判弱网（毫秒）')
    .default(ADAPT_CONFIG_DEFAULTS.rttWeakMs),
  rttSurplusMs: z.number().min(1).max(10000)
    .description('通道 RTT 不超过它算延迟良好（毫秒）')
    .default(ADAPT_CONFIG_DEFAULTS.rttSurplusMs),
  frameWeakMs: z.number().min(10).max(60000)
    .description('帧延迟（WS 写阻塞）超过它判弱网（毫秒）')
    .default(ADAPT_CONFIG_DEFAULTS.frameWeakMs),
  frameSurplusMs: z.number().min(1).max(60000)
    .description('帧延迟不超过它算延迟良好（毫秒）')
    .default(ADAPT_CONFIG_DEFAULTS.frameSurplusMs),
  bandwidthSurplusKBps: z.number().min(1).max(100000)
    .description('升档前的余量确认：当前推送带宽超过它就不算「明显富余」（KB/s）')
    .default(ADAPT_CONFIG_DEFAULTS.bandwidthSurplusKBps),
  inject: z.boolean()
    .description('验收/调试：允许 POST /adapt 注入合成网络采样（默认关；打开后停止真实采样）')
    .default(ADAPT_CONFIG_DEFAULTS.inject),
})

export const Config = z.object({
  vncBinary: z.string().default('x11vnc'),
  display: z.string().default(''),
  stateDir: z.string().default(''),
  emptyStopMinutes: z.number().min(0).max(720).default(0),
  reconnectGraceSeconds: z.number().min(0).max(300).default(8),
  adapt: AdaptSchema.default(ADAPT_CONFIG_DEFAULTS),
  settings: SettingsSchema.default(SETTINGS_DEFAULTS).volatile(),
})

export interface ResolvedConfig {
  vncBinary: string
  display: string
  stateDir: string
  auditLog: string
  emptyStopMs: number
  reconnectGraceMs: number

  adapt: AdaptTuning

  adaptInject: boolean
}

export function expandHome(input: string, home: string = os.homedir()): string {
  const trimmed = input.trim()
  if (trimmed === '' || trimmed === '~') return home
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) return path.join(home, trimmed.slice(2))
  return path.isAbsolute(trimmed) ? trimmed : path.join(home, trimmed)
}

export function resolveConfig(raw: Partial<StaticConfig> | undefined): ResolvedConfig {
  const home = os.homedir()
  const dshHome = process.env.DSH_HOME && process.env.DSH_HOME.trim() !== '' ? process.env.DSH_HOME : home
  const dataDir = raw?.stateDir && raw.stateDir.trim() !== ''
    ? expandHome(raw.stateDir, home)
    : path.join(dshHome, 'desktop-stream')
  const binary = (raw?.vncBinary ?? 'x11vnc').trim() || 'x11vnc'
  const rawAdapt = (raw as { adapt?: Partial<AdaptConfig> } | undefined)?.adapt
  return {
    vncBinary: binary,
    display: (raw?.display ?? '').trim() || (process.env.DISPLAY ?? ':0'),
    stateDir: dataDir,
    auditLog: path.join(dataDir, 'audit.log'),
    emptyStopMs: Math.round((raw?.emptyStopMinutes ?? 0) * 60_000),
    reconnectGraceMs: Math.round((raw?.reconnectGraceSeconds ?? 8) * 1000),
    adapt: resolveAdaptTuning(rawAdapt),
    adaptInject: rawAdapt?.inject === true,
  }
}

export function mergeSettings(live: Partial<DesktopStreamSettings> | undefined): DesktopStreamSettings {
  const out: DesktopStreamSettings = { ...SETTINGS_DEFAULTS }
  if (live === undefined) return out
  if (typeof live.frameRate === 'number' && Number.isFinite(live.frameRate)) {
    out.frameRate = Math.min(30, Math.max(1, Math.round(live.frameRate)))
  }
  if (typeof live.quality === 'string' && (QUALITY_LEVELS as readonly string[]).includes(live.quality)) {
    out.quality = live.quality as QualityLevel
  }
  if (typeof live.allowControl === 'boolean') out.allowControl = live.allowControl
  if (typeof live.allowLan === 'boolean') out.allowLan = live.allowLan
  if (typeof live.idleTimeoutMinutes === 'number' && Number.isFinite(live.idleTimeoutMinutes)) {
    out.idleTimeoutMinutes = Math.min(120, Math.max(1, Math.round(live.idleTimeoutMinutes)))
  }
  if (typeof live.auditRetain === 'number' && Number.isFinite(live.auditRetain)) {
    out.auditRetain = Math.min(10000, Math.max(20, Math.round(live.auditRetain)))
  }
  if (typeof live.defaultTarget === 'string' && (TARGET_MODES as readonly string[]).includes(live.defaultTarget)) {
    out.defaultTarget = live.defaultTarget as TargetMode
  }
  if (typeof live.streamScale === 'number' && Number.isFinite(live.streamScale)) {
    out.streamScale = snapScale(live.streamScale)
  }
  if (typeof live.windowScale === 'number' && Number.isFinite(live.windowScale)) {
    out.windowScale = snapScale(live.windowScale)
  }
  if (typeof live.autoDowngrade === 'boolean') out.autoDowngrade = live.autoDowngrade
  if (typeof live.autoAdapt === 'boolean') out.autoAdapt = live.autoAdapt

  const live264 = live.h264 as Partial<H264Settings> | undefined
  if (live264 !== undefined && live264 !== null && typeof live264 === 'object') {
    const merged: H264Settings = { ...H264_DEFAULTS }
    if (typeof live264.enabled === 'boolean') merged.enabled = live264.enabled
    if (typeof live264.frameRate === 'number' && Number.isFinite(live264.frameRate)) {
      merged.frameRate = Math.min(H264_MAX_FPS, Math.max(H264_MIN_FPS, Math.round(live264.frameRate)))
    }
    if (typeof live264.preset === 'string' && (H264_PRESETS as readonly string[]).includes(live264.preset)) {
      merged.preset = live264.preset as H264Preset
    }
    out.h264 = merged
  }
  return out
}

export function frameArgs(frameRate: number): { wait: number; defer: number } {
  const fps = Math.min(30, Math.max(1, frameRate))
  const wait = Math.min(200, Math.max(20, Math.round(1000 / fps)))
  return { wait, defer: Math.min(30, Math.max(10, Math.round(wait / 2))) }
}

export function qualitySpeeds(quality: QualityLevel): string {
  return quality === 'low' ? '0.4' : quality === 'high' ? '1.0' : '0.7'
}

export function snapScale(value: number): StreamScale {
  const ordered = [...STREAM_SCALES]
  let best: StreamScale = ordered[0] as StreamScale
  let bestDistance = Number.POSITIVE_INFINITY
  for (const candidate of ordered) {
    const distance = Math.abs(candidate - value)
    if (distance < bestDistance - 1e-9) {
      best = candidate
      bestDistance = distance
    }
  }
  return best
}

export function qualityArgs(quality: QualityLevel): { speeds: string; jpegQuality: number; compress: number; encodings: string } {
  const table = quality === 'low'
    ? { jpegQuality: 4, compress: 6 }
    : quality === 'high'
      ? { jpegQuality: 8, compress: 1 }
      : { jpegQuality: 6, compress: 3 }
  return { speeds: qualitySpeeds(quality), encodings: 'tight', ...table }
}

export function downgradeQuality(quality: QualityLevel): QualityLevel {
  return quality === 'high' ? 'balanced' : 'low'
}

export function downgradeScale(scale: StreamScale): StreamScale {
  return snapScale(scale * 0.75)
}

export interface EffectiveInput {

  settings: DesktopStreamSettings

  target: 'window' | 'screen'

  loopback: boolean

  session?: SessionControls

  encoderFlags?: boolean
}

export function resolveEffectiveSettings(input: EffectiveInput): EffectiveStreamSettings {
  const session: SessionControls = { ...SESSION_DEFAULTS, ...(input.session ?? {}) }
  const baseScale = input.target === 'window' ? input.settings.windowScale : input.settings.streamScale
  let frameRate = input.settings.frameRate
  let quality = input.settings.quality
  let scale: StreamScale = baseScale
  const notes: string[] = []
  let autoDowngraded = false

  if (input.settings.autoDowngrade && !input.loopback && !input.session?.manual) {
    frameRate = Math.min(frameRate, 8)
    quality = downgradeQuality(quality)
    scale = downgradeScale(scale)
    autoDowngraded = true
    notes.push('已按远程访问自动降档')
  }

  const adaptPreset = session.adaptPreset === undefined ? undefined : presetById(session.adaptPreset)
  if (adaptPreset !== undefined) {
    const scaleIndex = STREAM_SCALES.indexOf(adaptPreset.scale)
    const currentIndex = STREAM_SCALES.indexOf(scale)
    if (scaleIndex !== -1 && (currentIndex === -1 || scaleIndex < currentIndex)) scale = adaptPreset.scale
    frameRate = Math.min(frameRate, adaptPreset.frameRate)
    if (qualityRank(adaptPreset.quality) < qualityRank(quality)) quality = adaptPreset.quality
    autoDowngraded = false
    notes.push(`已按网络自适应降为「${adaptPreset.label}」`)
  }
  if (session.manual) {
    if (typeof session.frameRate === 'number' && Number.isFinite(session.frameRate)) {
      frameRate = Math.min(30, Math.max(1, Math.round(session.frameRate)))
    }
    if (session.quality !== undefined) quality = session.quality
    if (session.scale !== undefined) scale = session.scale
    notes.push('手动档位生效（本会话，不改默认值）')
  }

  const args = qualityArgs(quality)
  const preset = presetOfParams(scale, frameRate, quality)
  return {
    frameRate,
    quality,
    scale,
    jpegQuality: args.jpegQuality,
    compress: args.compress,
    speeds: args.speeds,
    encodings: args.encodings,
    encoderFlags: input.encoderFlags === true,
    autoDowngraded,
    ...(preset === undefined ? {} : { preset }),
    source: input.loopback ? 'loopback' : 'remote',
    ...(notes.length === 0 ? {} : { note: notes.join('；') }),
  }
}

export function qualityRank(quality: QualityLevel): number {
  return quality === 'low' ? 0 : quality === 'balanced' ? 1 : 2
}
