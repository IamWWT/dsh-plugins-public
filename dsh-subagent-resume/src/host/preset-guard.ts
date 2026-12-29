import type { Context } from '@deepseek-ai/cordis'
import type { PreToolDecision, ToolDefinition, ToolExecution } from '@deepseek-ai/dsh-tools'

export interface Config {
  readonly toolName?: string
  readonly enabled?: boolean
  readonly rejectSelfClone?: boolean
}

const PRESET_KEY = 'agent_preset'
const DEFAULT_TOOL = 'subagent'
const LOG_PREFIX = 'dsh-subagent-preset-guard'
export const APPLIED_MARKER = 'Required: choose one of '
export const NO_DEFAULT_HINT = 'Omit to inherit'
const DEFAULT_HINT = /Omit to use [^.]*\./

const MAX_LOG_LINES = 3
const ACTIVE_SLOTS = 1
const PROBE_SLOTS = 1
const NOT_EFFECTIVE_SLOTS = MAX_LOG_LINES - ACTIVE_SLOTS - PROBE_SLOTS

type Slot = 'active' | 'probe' | 'not-effective'

const SLOT_LIMITS: Record<Slot, number> = {
  'active': ACTIVE_SLOTS,
  'probe': PROBE_SLOTS,
  'not-effective': NOT_EFFECTIVE_SLOTS,
}

type ScopeKeyArg = NonNullable<Parameters<Context['tools']['get']>[1]>

type JsonRecord = Record<string, unknown>

const asRecord = (value: unknown): JsonRecord | undefined =>
  value !== null && typeof value === 'object' ? value as JsonRecord : undefined

function presetSchema(definition: ToolDefinition | undefined): JsonRecord | undefined {
  const properties = definition === undefined ? undefined : asRecord(asRecord(definition.parameters)?.['properties'])
  if (properties === undefined || !Object.hasOwn(properties, PRESET_KEY)) return undefined
  return asRecord(properties[PRESET_KEY])
}

export function presetChoices(definition: ToolDefinition | undefined): string[] | undefined {
  const preset = presetSchema(definition)
  if (preset === undefined) return undefined
  const declared = preset['enum']
  return Array.isArray(declared) ? declared.filter((id): id is string => typeof id === 'string') : []
}

export type PresetGateVerdict =
  | { readonly kind: 'act' }
  | { readonly kind: 'applied' }
  | { readonly kind: 'skip'; readonly reason: 'no-parameter' | 'default-configured' }
  | { readonly kind: 'unknown'; readonly description: string }

export function classifyGate(definition: ToolDefinition | undefined): PresetGateVerdict {
  const preset = presetSchema(definition)
  if (preset === undefined) return { kind: 'skip', reason: 'no-parameter' }
  const description = typeof preset['description'] === 'string' ? preset['description'] : ''
  if (description.includes(APPLIED_MARKER)) return { kind: 'applied' }
  if (description.includes(NO_DEFAULT_HINT)) return { kind: 'act' }
  if (DEFAULT_HINT.test(description)) return { kind: 'skip', reason: 'default-configured' }
  return { kind: 'unknown', description }
}

export function rewriteDefinition(definition: ToolDefinition): string[] | undefined {
  const choices = presetChoices(definition)
  if (choices === undefined) return undefined
  const params = definition.parameters as JsonRecord
  const properties = { ...(asRecord(params['properties']) ?? {}) }
  const preset = { ...(asRecord(properties[PRESET_KEY]) ?? {}) }
  preset['description'] = `Agent preset for this child. ${APPLIED_MARKER}${choices.join(', ')}.`
  properties[PRESET_KEY] = preset
  const declared = params['required']
  const required = Array.isArray(declared) ? declared.filter((key): key is string => typeof key === 'string') : []
  const nextRequired = required.includes(PRESET_KEY) ? required : [...required, PRESET_KEY]
  definition.parameters = { ...params, properties, required: nextRequired }
  return choices
}

type ToolProbe =
  | { readonly kind: 'ready'; readonly definition: ToolDefinition }
  | { readonly kind: 'pending'; readonly reason: 'registry-unavailable' | 'tool-not-in-scope' }
  | { readonly kind: 'unsupported'; readonly error: unknown }

const errorText = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error)

function probeTool(ctx: Context, name: string, scope: ScopeKeyArg | undefined): ToolProbe {
  try {
    const definition = ctx.tools.get(name, scope)
    return definition === undefined
      ? { kind: 'pending', reason: 'tool-not-in-scope' }
      : { kind: 'ready', definition }
  } catch (error) {
    if (error instanceof Error && error.name === 'ToolRegistryUnavailableError') {
      return { kind: 'pending', reason: 'registry-unavailable' }
    }
    return { kind: 'unsupported', error }
  }
}

export const requiredMessage = (choices: readonly string[]): string =>
  `agent_preset is required for this tool: choose one of ${choices.join(', ')}`

export const selfCloneMessage = (id: string, choices: readonly string[]): string =>
  `agent_preset must differ from the parent agent's preset "${id}": a subagent cannot take the parent's role; choose one of ${choices.join(', ')}`

interface AgentCreatedPayload { readonly agent: object }

function onAgentCreated(ctx: Context, listener: (payload: AgentCreatedPayload) => void): () => void {
  const target = ctx as unknown as {
    on(name: string, handler: (payload: AgentCreatedPayload) => void): () => void
  }
  return target.on('agent/created', listener)
}

export function applyPresetGuard(ctx: Context, config: Config = {}): void {
  const toolName = config.toolName ?? DEFAULT_TOOL
  const rejectSelfClone = config.rejectSelfClone !== false
  let emitted = 0
  const slots: Record<Slot, number> = { active: 0, probe: 0, 'not-effective': 0 }
  const warned = new Set<string>()
  let closed = false

  const emit = (slot: Slot, level: 'info' | 'warn' | 'error', line: string): void => {
    if (slots[slot] >= SLOT_LIMITS[slot] || emitted >= MAX_LOG_LINES) return
    slots[slot] += 1
    emitted += 1
    ctx.logger[level](line)
    console.log(line)
  }

  const reportOnce = (slot: Slot, key: string, level: 'info' | 'warn' | 'error', line: string): void => {
    if (warned.has(key)) return
    warned.add(key)
    emit(slot, level, line)
  }

  if (config.enabled === false) {
    emit('active', 'info', `${LOG_PREFIX}: DISABLED by config`)
    return
  }

  const warnProbeNotReady = (reason: 'no-scope' | 'tool-not-in-scope' | 'registry-unavailable'): void => {
    const detail = reason === 'no-scope'
      ? '本次调用没有 Agent（standalone），没有作用域就看不到 preset 层的 subagent'
      : reason === 'tool-not-in-scope'
        ? '该 agent 的作用域里没有这个工具（它的 preset 本来就没挂 subagent）'
        : '此刻读不到工具注册表（registry 未选中）'
    reportOnce(
      'probe',
      'probe-not-ready',
      'warn',
      `${LOG_PREFIX}: probe-not-ready reason=${reason} 本次放行但本插件未判定（${detail}；`
      + '宿主自身仍会做白名单校验）',
    )
  }

  const reportInactive = (error: unknown): void => {
    if (closed) return
    closed = true
    reportOnce(
      'not-effective',
      'inactive:unsupported',
      'error',
      `${LOG_PREFIX}: INACTIVE reason=tool-registry-unsupported tool=${toolName}`
      + `（按 scope 取定义时抛出非时序错误：${errorText(error)}）`,
    )
  }

  const observe = (definition: ToolDefinition, via: 'agent/created' | 'tools/pre-execute'): PresetGateVerdict => {
    const verdict = classifyGate(definition)
    if (verdict.kind === 'act') rewriteDefinition(definition)
    if (verdict.kind === 'unknown') {
      const excerpt = verdict.description.length > 120 ? `${verdict.description.slice(0, 120)}…` : verdict.description
      reportOnce(
        'not-effective',
        `unknown:${verdict.description}`,
        'warn',
        `${LOG_PREFIX}: 无法判定该实例是否有默认 preset，本插件已跳过，保持宿主原行为`
        + `（agent_preset.description=${JSON.stringify(excerpt)}）`,
      )
    }
    if (verdict.kind === 'act' || verdict.kind === 'applied') {
      const choices = presetChoices(definition) ?? []
      emit('active', 'info', `${LOG_PREFIX}: ACTIVE tool=${toolName} choices=${choices.length} via=${via}`)
    }
    return verdict
  }

  const decide = (exec: ToolExecution): PreToolDecision | undefined => {
    const scope = exec.agent as ScopeKeyArg | undefined
    if (scope === undefined) {
      warnProbeNotReady('no-scope')
      return undefined
    }
    const probe = probeTool(ctx, toolName, scope)
    if (probe.kind === 'unsupported') {
      reportInactive(probe.error)
      return undefined
    }
    if (probe.kind === 'pending') {
      warnProbeNotReady(probe.reason)
      return undefined
    }
    const definition = probe.definition
    const verdict = observe(definition, 'tools/pre-execute')
    if (verdict.kind !== 'act' && verdict.kind !== 'applied') return undefined
    const choices = presetChoices(definition) ?? []

    const args = asRecord(exec.arguments) ?? {}
    const requested = args[PRESET_KEY]
    if (typeof requested !== 'string') {
      return {
        kind: 'deny',
        reason: requiredMessage(choices),
        info: { name: 'SubagentError', code: 'PRESET_REQUIRED' },
      }
    }
    if (!choices.includes(requested)) return undefined
    if (!rejectSelfClone) return undefined
    let parentPreset: string | undefined
    try {
      parentPreset = ctx.get('agentPresets')?.composedPreset(exec.agent?.ctx as Context)
    } catch (error) {
      reportOnce(
        'not-effective',
        'agent-presets-failed',
        'error',
        `${LOG_PREFIX}: 读 agentPresets 失败，本次放行（${errorText(error)}）`,
      )
      return undefined
    }
    if (parentPreset !== undefined && parentPreset === requested) {
      return {
        kind: 'deny',
        reason: selfCloneMessage(requested, choices),
        info: { name: 'SubagentError', code: 'PRESET_SELF_CLONE' },
      }
    }
    return undefined
  }

  const guardInternal = (body: () => PreToolDecision | undefined): PreToolDecision | undefined => {
    try {
      return body()
    } catch (error) {
      reportOnce(
        'not-effective',
        'internal-error',
        'error',
        `${LOG_PREFIX}: 内部错误，本次不动手（${errorText(error)}）`,
      )
      return undefined
    }
  }

  const handler = async (exec: ToolExecution, next: () => Promise<PreToolDecision>): Promise<PreToolDecision> =>
    exec.name === toolName ? (guardInternal(() => decide(exec)) ?? next()) : next()

  const created = (payload: AgentCreatedPayload): void => {
    if (closed) return
    guardInternal(() => {
      const probe = probeTool(ctx, toolName, payload.agent as ScopeKeyArg)
      if (probe.kind === 'unsupported') {
        reportInactive(probe.error)
        return undefined
      }
      if (probe.kind === 'ready') observe(probe.definition, 'agent/created')
      return undefined
    })
  }

  ctx.effect(() => ctx.on('tools/pre-execute', handler), 'preset-guard pre-execute')
  ctx.effect(() => onAgentCreated(ctx, created), 'preset-guard agent/created')
}
