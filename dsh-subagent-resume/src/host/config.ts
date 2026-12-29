import Schema from '@deepseek-ai/schemastery'
import type { Volatile } from '@deepseek-ai/cordis'

export interface ResumeSettings {
  readonly enabled: boolean
  readonly autoResume: boolean
  readonly autoSwitchModel: boolean
  readonly sameFailureLimit: number
  readonly maxResumeAttempts: number
  readonly backoffBaseMs: number
  readonly backoffMaxMs: number
  readonly perTreeConcurrency: number
  readonly holdTtlMs: number
  readonly sweepOnStartup: boolean
  readonly rebuildWindowDays: number
  readonly rebuildStartupDelayMs: number
  readonly rebuildMaxSessions: number
  readonly probeTtlMs: number
  readonly probeTimeoutMs: number
  readonly settleWaitMs: number
  readonly candidateLimit: number
  readonly rankWeights: string
  readonly costTiers: string
  readonly modelToolSupport: string
  readonly modelAllowlist: string
  readonly resumePrompt: string
  readonly notifyChannel: string
  readonly presetGuardEnabled: boolean
  readonly presetGuardToolName: string
  readonly rejectSelfClone: boolean
}

export const DEFAULTS: ResumeSettings = {
  enabled: true,
  autoResume: true,
  autoSwitchModel: true,
  sameFailureLimit: 5,
  maxResumeAttempts: 5,
  backoffBaseMs: 30_000,
  backoffMaxMs: 600_000,
  perTreeConcurrency: 2,
  holdTtlMs: 21_600_000,
  sweepOnStartup: true,
  rebuildWindowDays: 7,
  rebuildStartupDelayMs: 8_000,
  rebuildMaxSessions: 200,
  probeTtlMs: 300_000,
  probeTimeoutMs: 2_000,
  settleWaitMs: 1_500,
  candidateLimit: 8,
  rankWeights: 'context=0.4,tools=0.25,reasoning=0.2,cost=0.15',
  costTiers: '',
  modelToolSupport: '',
  modelAllowlist: '',
  resumePrompt: '继续上次未完成的工作：接着断点往下做，不要重述已完成的部分。',
  notifyChannel: '',
  presetGuardEnabled: true,
  presetGuardToolName: 'subagent',
  rejectSelfClone: true,
}

export const Config = Schema.object({
  enabled: Schema.boolean().default(DEFAULTS.enabled).volatile()
    .description('总开关：关 = 不订阅事件、不写台账、不注册 subagent_resume 工具'),
  autoResume: Schema.boolean().default(DEFAULTS.autoResume).volatile()
    .description('瞬态类失败（429/并发/传输中断）自动在原会话续跑；关 = 只提示父会话'),
  autoSwitchModel: Schema.boolean().default(DEFAULTS.autoSwitchModel).volatile()
    .description('允许按能力排序自动换模型（候选 = 宿主 llm 目录 ∩ 已注册 provider）'),
  sameFailureLimit: Schema.number().min(1).max(50).step(1).default(DEFAULTS.sameFailureLimit).volatile()
    .description('同一子代理连续续跑失败多少次后才允许新开（默认 5）'),
  maxResumeAttempts: Schema.number().min(1).max(50).step(1).default(DEFAULTS.maxResumeAttempts).volatile()
    .description('单条记录的总续跑尝试上限（默认 5）'),
  backoffBaseMs: Schema.number().min(1000).max(3_600_000).step(1000).default(DEFAULTS.backoffBaseMs).volatile()
    .description('容量/阻塞类退避基数（毫秒）'),
  backoffMaxMs: Schema.number().min(1000).max(86_400_000).step(1000).default(DEFAULTS.backoffMaxMs).volatile()
    .description('退避封顶（毫秒）'),
  perTreeConcurrency: Schema.number().min(1).max(32).step(1).default(DEFAULTS.perTreeConcurrency).volatile()
    .description('每棵 subagent 树同时进行中的续跑投递上限'),
  holdTtlMs: Schema.number().min(60_000).max(604_800_000).step(60_000).default(DEFAULTS.holdTtlMs).volatile()
    .description('同一失败点被 hold 抑制的时长（毫秒，默认 6 小时）'),
  sweepOnStartup: Schema.boolean().default(DEFAULTS.sweepOnStartup).volatile()
    .description('启动时从会话日志重建待续清单（只留内存，重启后仍能继续靠它）'),
  rebuildWindowDays: Schema.number().min(1).max(90).step(1).default(DEFAULTS.rebuildWindowDays).volatile()
    .description('重建扫描窗口（天，默认 7）'),
  rebuildStartupDelayMs: Schema.number().min(0).max(600_000).step(500).default(DEFAULTS.rebuildStartupDelayMs).volatile()
    .description('启动重建的延迟（毫秒）'),
  rebuildMaxSessions: Schema.number().min(1).max(5000).step(1).default(DEFAULTS.rebuildMaxSessions).volatile()
    .description('重建单轮最多扫多少个会话'),
  probeTtlMs: Schema.number().min(1000).max(86_400_000).step(1000).default(DEFAULTS.probeTtlMs).volatile()
    .description('候选健康探测结果的 TTL（毫秒，默认 5 分钟）'),
  probeTimeoutMs: Schema.number().min(200).max(60_000).step(100).default(DEFAULTS.probeTimeoutMs).volatile()
    .description('单次健康探测超时（毫秒）'),
  settleWaitMs: Schema.number().min(0).max(60_000).step(100).default(DEFAULTS.settleWaitMs).volatile()
    .description('投递前等子会话回合收敛的上限（毫秒；0 = 不等，直接投）'),
  candidateLimit: Schema.number().min(1).max(64).step(1).default(DEFAULTS.candidateLimit).volatile()
    .description('单次最多考察多少个候选模型'),
  rankWeights: Schema.string().default(DEFAULTS.rankWeights).volatile()
    .description('候选排序权重：context=0.4,tools=0.25,reasoning=0.2,cost=0.15'),
  costTiers: Schema.string().default(DEFAULTS.costTiers).volatile()
    .description('成本档位声明 provider/model=1,provider/model=2（1 = 最便宜；未声明按中间值）'),
  modelToolSupport: Schema.string().default(DEFAULTS.modelToolSupport).volatile()
    .description('工具能力显式声明 provider/model=tools（宿主无工具能力元数据；未声明按未知，不当作不支持）'),
  modelAllowlist: Schema.string().default(DEFAULTS.modelAllowlist).volatile()
    .description('候选白名单 provider/model,...（有序）；空 = 用宿主目录 ∩ 已注册 provider 全集'),
  resumePrompt: Schema.string().default(DEFAULTS.resumePrompt).volatile()
    .description('续跑时投给子会话的指令前缀'),
  notifyChannel: Schema.string().default(DEFAULTS.notifyChannel).volatile()
    .description('保留键：交给通知插件（本期不消费）'),
  presetGuardEnabled: Schema.boolean().default(DEFAULTS.presetGuardEnabled).volatile()
    .description('委派闸门：让 subagent 的 agent_preset 必填并拒绝自克隆；关 = 不挂钩子'),
  presetGuardToolName: Schema.string().default(DEFAULTS.presetGuardToolName).volatile()
    .description('委派闸门管制的工具名（默认 subagent）'),
  rejectSelfClone: Schema.boolean().default(DEFAULTS.rejectSelfClone).volatile()
    .description('拒绝子代理取父代理同一 preset（自克隆）；关 = 允许自克隆，仍要求 agent_preset 必填'),
})

export type RawConfig = Partial<Record<keyof ResumeSettings, Volatile<unknown>>> & {
  readonly settings?: Partial<ResumeSettings>
}

function readField(raw: RawConfig | undefined, key: keyof ResumeSettings, fallback: unknown): unknown {
  if (raw === undefined || raw === null) return fallback
  const slot = (raw as Record<string, unknown>)[key]
  if (slot !== null && typeof slot === 'object' && typeof (slot as { get?: unknown }).get === 'function') {
    const live = (slot as { get: () => unknown }).get()
    return live === undefined ? fallback : live
  }
  if (slot !== undefined) return slot
  const nested = (raw as { settings?: Record<string, unknown> }).settings?.[key]
  return nested === undefined ? fallback : nested
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value.trim() : fallback
}

function bool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value
  if (value === 'true') return true
  if (value === 'false') return false
  return fallback
}

export function resolveSettings(raw?: RawConfig): ResumeSettings {
  return {
    enabled: bool(readField(raw, 'enabled', DEFAULTS.enabled), DEFAULTS.enabled),
    autoResume: bool(readField(raw, 'autoResume', DEFAULTS.autoResume), DEFAULTS.autoResume),
    autoSwitchModel: bool(readField(raw, 'autoSwitchModel', DEFAULTS.autoSwitchModel), DEFAULTS.autoSwitchModel),
    sameFailureLimit: num(readField(raw, 'sameFailureLimit', DEFAULTS.sameFailureLimit), DEFAULTS.sameFailureLimit, 1, 50),
    maxResumeAttempts: num(readField(raw, 'maxResumeAttempts', DEFAULTS.maxResumeAttempts), DEFAULTS.maxResumeAttempts, 1, 50),
    backoffBaseMs: num(readField(raw, 'backoffBaseMs', DEFAULTS.backoffBaseMs), DEFAULTS.backoffBaseMs, 1000, 3_600_000),
    backoffMaxMs: num(readField(raw, 'backoffMaxMs', DEFAULTS.backoffMaxMs), DEFAULTS.backoffMaxMs, 1000, 86_400_000),
    perTreeConcurrency: num(readField(raw, 'perTreeConcurrency', DEFAULTS.perTreeConcurrency), DEFAULTS.perTreeConcurrency, 1, 32),
    holdTtlMs: num(readField(raw, 'holdTtlMs', DEFAULTS.holdTtlMs), DEFAULTS.holdTtlMs, 60_000, 604_800_000),
    sweepOnStartup: bool(readField(raw, 'sweepOnStartup', DEFAULTS.sweepOnStartup), DEFAULTS.sweepOnStartup),
    rebuildWindowDays: num(readField(raw, 'rebuildWindowDays', DEFAULTS.rebuildWindowDays), DEFAULTS.rebuildWindowDays, 1, 90),
    rebuildStartupDelayMs: num(readField(raw, 'rebuildStartupDelayMs', DEFAULTS.rebuildStartupDelayMs), DEFAULTS.rebuildStartupDelayMs, 0, 600_000),
    rebuildMaxSessions: num(readField(raw, 'rebuildMaxSessions', DEFAULTS.rebuildMaxSessions), DEFAULTS.rebuildMaxSessions, 1, 5000),
    probeTtlMs: num(readField(raw, 'probeTtlMs', DEFAULTS.probeTtlMs), DEFAULTS.probeTtlMs, 1000, 86_400_000),
    probeTimeoutMs: num(readField(raw, 'probeTimeoutMs', DEFAULTS.probeTimeoutMs), DEFAULTS.probeTimeoutMs, 200, 60_000),
    settleWaitMs: num(readField(raw, 'settleWaitMs', DEFAULTS.settleWaitMs), DEFAULTS.settleWaitMs, 0, 60_000),
    candidateLimit: num(readField(raw, 'candidateLimit', DEFAULTS.candidateLimit), DEFAULTS.candidateLimit, 1, 64),
    rankWeights: text(readField(raw, 'rankWeights', DEFAULTS.rankWeights), DEFAULTS.rankWeights),
    costTiers: text(readField(raw, 'costTiers', DEFAULTS.costTiers), DEFAULTS.costTiers),
    modelToolSupport: text(readField(raw, 'modelToolSupport', DEFAULTS.modelToolSupport), DEFAULTS.modelToolSupport),
    modelAllowlist: text(readField(raw, 'modelAllowlist', DEFAULTS.modelAllowlist), DEFAULTS.modelAllowlist),
    resumePrompt: text(readField(raw, 'resumePrompt', DEFAULTS.resumePrompt), DEFAULTS.resumePrompt),
    notifyChannel: text(readField(raw, 'notifyChannel', DEFAULTS.notifyChannel), DEFAULTS.notifyChannel),
    presetGuardEnabled: bool(readField(raw, 'presetGuardEnabled', DEFAULTS.presetGuardEnabled), DEFAULTS.presetGuardEnabled),
    presetGuardToolName: text(readField(raw, 'presetGuardToolName', DEFAULTS.presetGuardToolName), DEFAULTS.presetGuardToolName),
    rejectSelfClone: bool(readField(raw, 'rejectSelfClone', DEFAULTS.rejectSelfClone), DEFAULTS.rejectSelfClone),
  }
}

export function backoffMsOf(attempt: number, baseMs: number, maxMs: number): number {
  const n = Number.isFinite(attempt) ? Math.max(1, Math.floor(attempt)) : 1
  const raw = baseMs * 2 ** (n - 1)
  return Math.min(maxMs, Math.max(baseMs, raw))
}
