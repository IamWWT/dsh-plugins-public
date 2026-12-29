import type { Context } from '@deepseek-ai/cordis'
import type { ClassifyResult, ModelSelection, ReasonCode, ResumeRecord, SuggestedAction } from '../shared/contracts.ts'
import { AUTO_RESUME_CLASSES, NEW_REASON_CODES } from '../shared/contracts.ts'
import { backoffMsOf, type ResumeSettings } from './config.ts'
import { classify, dedupeKeyOf, failureSignature } from './classify.ts'
import { createLedger, type Ledger } from './ledger.ts'
import {
  createHealthProbe,
  parseModelAllowlist,
  parseRankWeights,
  parseRouteMap,
  planModelSwitch,
  routeKeyOf,
  type HealthProbe,
} from './model-switch.ts'
import { decideNewChild, newChildDirective } from './new-child-gate.ts'
import { assertNoticeFormat, formatNotice } from './notify.ts'
import { isAbnormalEnd, isSubagentSession, readTurnEnd, sessionIdOf, type SessionLike } from './observe.ts'
import { applyModelSwitch, deliverResume, settleQuiescent } from './resume.ts'
import { rebuildLedger, type RebuildRow } from './startup.ts'

const LOG_PREFIX = '[dsh-subagent-resume]'

const NOTIFY_ATTEMPT_LIMIT = 3

interface HostServices {
  readonly subagents: {
    readonly sendMessage: (
      sender: unknown,
      targetId: string,
      content: readonly { readonly type: 'text'; readonly text: string }[],
      options: { readonly signal: AbortSignal },
    ) => Promise<unknown>
    readonly selectModel: (
      childId: string,
      selection: { readonly provider: string; readonly model: string; readonly reasoningEffort?: string },
      authority: { readonly kind: 'ancestor'; readonly agent: unknown },
      signal: AbortSignal,
    ) => Promise<unknown>
    readonly listDescendants: (rootSessionId: string, signal?: AbortSignal) => Promise<readonly unknown[]>
    readonly rootOf: (caller: unknown) => unknown
  }
  readonly agents: { readonly get: (sessionId: string) => unknown }
  readonly sessionController: {
    readonly prompt: (request: unknown, signal: AbortSignal) => Promise<unknown>
    readonly list: (request: Record<string, never>, signal: AbortSignal) => Promise<{ readonly items?: readonly unknown[] }>
  }
  readonly sessionQuery: {
    readonly listSessions: (signal?: AbortSignal) => Promise<readonly unknown[]>
    readonly observeSession: (id: string, options: { projectionMode?: 'all' | 'none'; signal?: AbortSignal }) => Promise<unknown>
  }
  readonly llm: {
    readonly listProviders: () => readonly { readonly id?: string }[]
    readonly listModels: (provider: string) => Promise<readonly { readonly provider: string; readonly id: string }[]>
    readonly resolveModelInfo: (
      provider: string,
      model: string,
      signal?: AbortSignal,
    ) => Promise<{ readonly context?: { readonly contextWindow?: number }; readonly reasoning?: unknown }>
  }
}

function obj(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined
}

function idOf(value: unknown): string | undefined {
  const id = obj(value)?.id
  return typeof id === 'string' && id !== '' ? id : undefined
}

function log(line: string): void {
  console.log(`${LOG_PREFIX} ${line}`)
}

function selectModelChannel(host: HostServices): (typeof host.subagents)['selectModel'] {
  return (childId, selection, authority, signal) =>
    host.subagents.selectModel(childId, selection, authority, signal)
}

export interface ResumeToolArgs {
  readonly childSessionId?: string
  readonly provider?: string
  readonly model?: string
  readonly reasoningEffort?: string
  readonly message?: string
  readonly newReason?: string
}

export interface RegisterResult {
  readonly ledger: Ledger
  readonly probe: HealthProbe
  readonly wired: boolean
  readonly rebuild: (signal?: AbortSignal) => Promise<unknown>
  readonly handleEvent: (session: SessionLike, event: unknown) => Promise<void>
  readonly runTool: (args: ResumeToolArgs, exec: { agent?: unknown; signal?: AbortSignal }) => Promise<Record<string, unknown>>
  readonly dispose: () => void
}

export function registerSubagentResume(
  ctx: Context,
  readSettings: () => ResumeSettings,
  version: string,
  defineTool?: (options: Record<string, unknown>) => unknown,
): RegisterResult {
  const ledger = createLedger({
    now: () => Date.now(),
    holdTtlMs: () => readSettings().holdTtlMs,
  })
  let services: HostServices | undefined
  let probe: HealthProbe | undefined
  let armed = true
  let startupTimer: ReturnType<typeof setTimeout> | undefined

  const svc = (): HostServices | undefined => services

  const probeOf = (host: HostServices): HealthProbe => {
    if (probe === undefined) {
      probe = createHealthProbe({
        now: () => Date.now(),
        ttlMs: readSettings().probeTtlMs,
        timeoutMs: readSettings().probeTimeoutMs,
        async resolve(selection, signal) {
          const info = await host.llm.resolveModelInfo(selection.provider, selection.model, signal)
          const window = info.context?.contextWindow
          return {
            ...(typeof window === 'number' && Number.isFinite(window) ? { contextWindow: window } : {}),
            supportsReasoning: info.reasoning !== undefined,
          }
        },
      })
    }
    return probe
  }

  const toolsRegistry = (ctx as unknown as {
    tools?: { register?: (tool: unknown) => () => void }
  }).tools
  const registeredTools: (() => void)[] = []

  const runResumeTool = async (args: ResumeToolArgs, exec: { agent?: unknown; signal?: AbortSignal }): Promise<Record<string, unknown>> => {
    const settings = readSettings()
    const childId = (args.childSessionId ?? '').trim()
    if (childId === '') {
      return { ok: false, reasonCode: 'UNCLASSIFIED', message: 'childSessionId 必填（要续跑的子会话 durable session id）' }
    }
    if (args.newReason !== undefined) {
      const code = args.newReason.trim() as ReasonCode
      if (!NEW_REASON_CODES.includes(code)) {
        return {
          ok: false,
          reasonCode: 'UNCLASSIFIED',
          message: `newReason=${args.newReason} 不在允许集合 ${NEW_REASON_CODES.join('/')}（P4：缺码/错码视为违规）`,
        }
      }
      const directive = newChildDirective(childId, code)
      log(`tool child=${childId} action=new-allowed new-reason=${code}`)
      return { ok: true, sameSessionId: false, newReason: code, directive, message: directive }
    }
    const host = svc()
    if (host === undefined) {
      return { ok: false, reasonCode: 'CONTINUATION_BLOCKED', message: '宿主服务未就绪（subagents/sessionController 缺失），无法续跑' }
    }
    if (exec.agent === undefined || exec.agent === null) {
      return { ok: false, reasonCode: 'TREE_UNAVAILABLE', message: '本工具必须由父 agent 调用（拿不到调用者 Agent，无法用 ancestor 授权）' }
    }
    const signal = exec.signal ?? new AbortController().signal
    const text = (args.message ?? settings.resumePrompt).trim()

    const quiesce = await settleQuiescent({ getAgent: id => host.agents.get(id) }, {
      childSessionId: childId,
      timeoutMs: settings.settleWaitMs,
      signal,
    })

    let switched: ModelSelection | undefined
    const wantSwitch = (args.provider ?? '').trim() !== '' && (args.model ?? '').trim() !== ''
    if (wantSwitch) {
      const target = {
        provider: (args.provider ?? '').trim(),
        model: (args.model ?? '').trim(),
        ...(args.reasoningEffort === undefined || args.reasoningEffort.trim() === ''
          ? {}
          : { reasoningEffort: args.reasoningEffort.trim() }),
      }
      const switchedResult = await applyModelSwitch(
        { selectModel: selectModelChannel(host) },
        { parentAgent: exec.agent, childSessionId: childId, target, signal },
      )
      if (!switchedResult.ok) {
        log(`tool child=${childId} action=switch-model code=${switchedResult.code} reason=${switchedResult.reasonCode}`)
        return {
          ok: false,
          reasonCode: switchedResult.reasonCode,
          errorCode: switchedResult.code,
          message: switchedResult.message,
        }
      }
      switched = target
    }

    const delivered = await deliverResume(
      { sendMessage: (sender, target, body, sig) => host.subagents.sendMessage(sender, target, [{ type: 'text', text: body }], { signal: sig }) },
      { parentAgent: exec.agent, childSessionId: childId, text, signal },
    )
    if (!delivered.ok) {
      log(`tool child=${childId} action=resume code=${delivered.code} reason=${delivered.reasonCode}`)
      return { ok: false, reasonCode: delivered.reasonCode, errorCode: delivered.code, message: delivered.message }
    }
    log(
      `tool child=${childId} action=resume ok=true quiesce=${quiesce}`
      + `${switched === undefined ? '' : ` route=${routeKeyOf(switched)}`}`,
    )
    return {
      ok: true,
      sameSessionId: true,
      childSessionId: childId,
      ...(switched === undefined ? {} : { modelSelection: switched }),
      ...(delivered.messageId === undefined ? {} : { messageId: delivered.messageId }),
    }
  }

  const registerTool = (): void => {
    if (toolsRegistry?.register === undefined) {
      log(`INACTIVE：ctx.tools 不可用，subagent_resume 未注册`)
      return
    }
    const tool = {
      name: 'subagent_resume',
      description:
        '按失败原因在原 childSessionId 上续跑子代理：成功 = 同一个 child session（不新开，父会话子会话 id 集合不变）；失败返回原因码（TRANSIENT_RATE/CONCURRENCY/SERVER/TRANSPORT/MAX_TOKENS/INTERRUPTED、ROUTE_UNAVAILABLE、ROUTE_ALL_DEAD、CAPACITY_WAIT、NOT_RESUMABLE、TERMINAL_QUOTA/AUTH/REQUEST/REFUSAL、CONTEXT_UNRECOVERABLE、STOPPED_BY_HUMAN、UNCLASSIFIED）。可选 provider/model/reasoningEffort 先换模型再投递（用 ancestor 授权，只改这个子会话，父会话路由不变）；省略则沿用原路由。newReason 只用于「已确认不可续、要新开」的场景，且必须在 NOT_RESUMABLE/CONTEXT_UNRECOVERABLE/TURN_BUDGET_EXCEEDED 之内，缺码视为违规。',
      parameters: {
        childSessionId: {
          type: 'string',
          required: true,
          description: '要续跑的子会话 durable session id（失败那条子会话的 id，不是父会话）',
        },
        provider: { type: 'string', description: '可选：换到这个 provider（与 model 同时给才换）' },
        model: { type: 'string', description: '可选：换到这个 model（与 provider 同时给才换）' },
        reasoningEffort: { type: 'string', description: '可选：换模型时的 reasoning effort（该模型不支持则报 UNSUPPORTED_REASONING_EFFORT）' },
        message: { type: 'string', description: '可选：投给子会话的续跑指令；省略用插件设置里的 resumePrompt' },
        newReason: {
          type: 'string',
          description: '可选（只用于确认要新开）：NOT_RESUMABLE | CONTEXT_UNRECOVERABLE | TURN_BUDGET_EXCEEDED；缺码/错码本工具直接拒绝',
        },
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }],
      },
      async execute(raw: unknown, exec: unknown): Promise<unknown> {
        const args = (obj(raw) ?? {}) as ResumeToolArgs
        const run = (obj(exec) ?? {}) as { agent?: unknown; signal?: AbortSignal }
        return runResumeTool(args, run)
      },
    }
    try {
      const finalTool = defineTool === undefined ? tool : defineTool(tool)
      const dispose = toolsRegistry.register(finalTool)
      registeredTools.push(dispose)
      log(`ACTIVE：subagent_resume 已注册（v${version}）`)
    } catch (error) {
      log(`INACTIVE：subagent_resume 注册失败：${(error as Error).message}`)
    }
  }

  const notifyParent = async (record: ResumeRecord, action: SuggestedAction, newReason?: ReasonCode): Promise<boolean> => {
    const host = svc()
    if (host === undefined) return false
    const parentSessionId = record.parentSessionId
    if (parentSessionId === '') {
      log(`child=${record.childSessionId} action=notify-skip reason=no-parent`)
      return false
    }
    const parentAgent = host.agents.get(parentSessionId)
    if (parentAgent === undefined || parentAgent === null) {
      log(`child=${record.childSessionId} action=notify-skip reason=parent-offline parent=${parentSessionId}`)
      return false
    }
    const text = formatNotice({ ...record, suggestedAction: action }, {
      ...(record.agentName === undefined ? {} : { agentName: record.agentName }),
      ...(newReason === undefined ? {} : { newReason }),
      at: new Date().toISOString(),
      resumePrompt: readSettings().resumePrompt,
    })
    const check = assertNoticeFormat(text)
    if (!check.ok) {
      console.warn(`${LOG_PREFIX} 注入文本不合 §7.3 契约：${check.problems.join('；')}`)
    }
    const requestId = `subagent-resume-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    try {
      await host.sessionController.prompt(
        { requestId, sessionId: parentSessionId, mode: 'queue', content: [{ type: 'text', text }] },
        new AbortController().signal,
      )
      ledger.noteNotified(record.dedupeKey)
      ledger.setState(record.dedupeKey, 'notified')
      log(`child=${record.childSessionId} parent=${parentSessionId} action=notify code=${record.reasonCode}`)
      return true
    } catch (error) {
      log(`child=${record.childSessionId} action=notify-failed reason=${(error as Error).message.slice(0, 160)}`)
      return false
    }
  }

  const buildCandidates = async (host: HostServices, settings: ResumeSettings, signal: AbortSignal): Promise<ModelSelection[]> => {
    const allow = parseModelAllowlist(settings.modelAllowlist)
    if (allow.length > 0) return [...allow]
    const out: ModelSelection[] = []
    const seen = new Set<string>()
    let providers: readonly { readonly id?: string }[] = []
    try {
      providers = host.llm.listProviders()
    } catch (error) {
      console.warn(`${LOG_PREFIX} 读 llm.listProviders 失败：${(error as Error).message}`)
      return []
    }
    for (const provider of providers) {
      const providerId = typeof provider.id === 'string' ? provider.id : ''
      if (providerId === '') continue
      if (signal.aborted) break
      try {
        const models = await host.llm.listModels(providerId)
        for (const model of models) {
          const key = `${model.provider}/${model.id}`
          if (seen.has(key)) continue
          seen.add(key)
          out.push({ provider: model.provider, model: model.id })
        }
      } catch (error) {
        log(`action=catalog-skip provider=${providerId} reason=${(error as Error).message.slice(0, 120)}`)
      }
    }
    return out
  }

  const switchModelFor = async (
    host: HostServices,
    record: ResumeRecord,
    parentAgent: unknown,
    signal: AbortSignal,
  ): Promise<{ ok: true; target: ModelSelection } | { ok: false; reasonCode: ReasonCode; message: string }> => {
    const settings = readSettings()
    const candidates = await buildCandidates(host, settings, signal)
    const plan = await planModelSwitch(
      { candidates, signal },
      {
        probe: probeOf(host),
        weights: parseRankWeights(settings.rankWeights),
        candidateLimit: settings.candidateLimit,
        costTiers: parseRouteMap(settings.costTiers),
        toolSupport: parseRouteMap(settings.modelToolSupport),
      },
    )
    if (plan.kind === 'keep') return { ok: false, reasonCode: 'CONTINUATION_BLOCKED', message: plan.why }
    if (plan.kind === 'dead') {
      log(`child=${record.childSessionId} action=switch-model reason=ROUTE_ALL_DEAD why=${plan.why.slice(0, 200)}`)
      return { ok: false, reasonCode: 'ROUTE_ALL_DEAD', message: plan.why }
    }
    const switched = await applyModelSwitch(
      { selectModel: selectModelChannel(host) },
      { parentAgent, childSessionId: record.childSessionId, target: plan.target, signal },
    )
    if (!switched.ok) {
      log(`child=${record.childSessionId} action=switch-model code=${switched.code} reason=${switched.reasonCode}`)
      return { ok: false, reasonCode: switched.reasonCode, message: switched.message }
    }
    log(`child=${record.childSessionId} action=switch-model ok route=${routeKeyOf(plan.target)} score=${plan.ranked[0]?.score.toFixed(3) ?? '?'}`)
    return { ok: true, target: plan.target }
  }

  const advance = async (record: ResumeRecord): Promise<void> => {
    const settings = readSettings()
    if (!settings.enabled) return
    const host = svc()
    const isTransient = AUTO_RESUME_CLASSES.includes(record.class)
    const isRoute = record.class === 'route-unavailable'
    const canAuto = settings.autoResume && (isTransient || (isRoute && settings.autoSwitchModel))

    const fresh = ledger.get(record.dedupeKey) ?? record
    if (fresh.state !== 'new-allowed') {
      const streak = ledger.streakOf(fresh.childSessionId)
      const gate = decideNewChild({ record: fresh, streak, sameFailureLimit: settings.sameFailureLimit })
      const attemptsExhausted = fresh.attempts >= settings.maxResumeAttempts
      const reason: ReasonCode | undefined = attemptsExhausted && !gate.allowed
        ? 'TURN_BUDGET_EXCEEDED'
        : gate.allowed ? gate.reasonCode : undefined
      if (reason !== undefined) {
        ledger.allowNew(fresh.dedupeKey, reason)
        await notifyParent(fresh, 'new-allowed', reason)
        log(
          `child=${fresh.childSessionId} action=new-allowed new-reason=${reason} `
          + `why=${attemptsExhausted && !gate.allowed ? `attempts=${fresh.attempts}/${settings.maxResumeAttempts}` : gate.why}`,
        )
        return
      }
    }

    if (!canAuto) {
      const ok = await notifyParent(fresh, fresh.suggestedAction)
      log(
        `child=${fresh.childSessionId} class=${fresh.class} code=${fresh.reasonCode} `
        + `action=${ok ? 'notify-only' : 'notify-only-deferred'} reason=${settings.autoResume ? 'class-not-auto' : 'autoResume=false'}`,
      )
      return
    }

    if (ledger.isHeld(fresh.dedupeKey)) {
      log(`child=${fresh.childSessionId} action=hold code=${fresh.reasonCode} reason=hold-ttl`)
      return
    }

    const parentSessionId = fresh.parentSessionId
    const parentAgent = parentSessionId === '' || host === undefined ? undefined : host.agents.get(parentSessionId)
    if (host === undefined || parentAgent === undefined || parentAgent === null) {
      log(`child=${fresh.childSessionId} action=hold code=${fresh.reasonCode} reason=parent-offline`)
      return
    }

    const rootId = idOf(host.subagents.rootOf(parentAgent)) ?? parentSessionId
    if (!ledger.enterTree(rootId, settings.perTreeConcurrency)) {
      const wait = backoffMsOf(fresh.attempts + 1, settings.backoffBaseMs, settings.backoffMaxMs)
      ledger.hold(fresh.dedupeKey)
      log(`child=${fresh.childSessionId} action=hold reason=tree-capacity root=${rootId} wait=${wait}ms`)
      return
    }

    try {
      if (isRoute) {
        if (!settings.autoSwitchModel) {
          await notifyParent(fresh, 'switch-model')
          log(`child=${fresh.childSessionId} action=notify-only reason=autoSwitchModel=false code=${fresh.reasonCode}`)
          return
        }
        const switched = await switchModelFor(host, fresh, parentAgent, new AbortController().signal)
        if (!switched.ok) {
          if (switched.reasonCode === 'ROUTE_ALL_DEAD') {
            await notifyParent(fresh, 'escalate')
            log(`child=${fresh.childSessionId} action=escalate code=ROUTE_ALL_DEAD`)
            return
          }
          await notifyParent(fresh, 'switch-model')
          return
        }
      }

      ledger.noteAttempt(fresh.dedupeKey)
      const streakNow = ledger.noteFailure(fresh.childSessionId, fresh.failureSig)
      const quiesce = await settleQuiescent(
        { getAgent: id => host.agents.get(id) },
        { childSessionId: fresh.childSessionId, timeoutMs: settings.settleWaitMs },
      )
      const delivered = await deliverResume(
        { sendMessage: (sender, target, body, sig) => host.subagents.sendMessage(sender, target, [{ type: 'text', text: body }], { signal: sig }) },
        {
          parentAgent,
          childSessionId: fresh.childSessionId,
          text: readSettings().resumePrompt,
          signal: new AbortController().signal,
        },
      )
      if (delivered.ok) {
        ledger.setState(fresh.dedupeKey, 'resumed')
        log(
          `child=${fresh.childSessionId} action=resume code=${fresh.reasonCode} attempt=${fresh.attempts + 1} `
          + `quiesce=${quiesce} streak=${streakNow}/${settings.sameFailureLimit}`,
        )
        return
      }
      if (delivered.retryable) {
        ledger.hold(fresh.dedupeKey)
        log(
          `child=${fresh.childSessionId} action=hold code=${delivered.reasonCode} err=${delivered.code} `
          + `streak=${streakNow}/${settings.sameFailureLimit} wait=${backoffMsOf(streakNow, settings.backoffBaseMs, settings.backoffMaxMs)}ms`,
        )
        return
      }
      const code: ReasonCode = delivered.reasonCode === 'NOT_RESUMABLE' ? 'NOT_RESUMABLE' : delivered.reasonCode
      if (NEW_REASON_CODES.includes(code)) {
        ledger.allowNew(fresh.dedupeKey, code)
        await notifyParent(fresh, 'new-allowed', code)
        log(`child=${fresh.childSessionId} action=new-allowed new-reason=${code} err=${delivered.code}`)
      } else {
        await notifyParent(fresh, 'escalate')
        log(`child=${fresh.childSessionId} action=escalate code=${delivered.reasonCode} err=${delivered.code}`)
      }
    } finally {
      ledger.leaveTree(rootId)
    }
  }

  const onTurnEnd = async (session: SessionLike, event: unknown): Promise<void> => {
    const settings = readSettings()
    if (!settings.enabled) return
    if (!isSubagentSession(session)) return
    const facts = readTurnEnd(session, event)
    if (facts === undefined) return
    if (!isAbnormalEnd(facts)) {
      ledger.resetStreak(facts.sessionId)
      return
    }
    const verdict: ClassifyResult = classify({
      ...(facts.stopReason === undefined ? {} : { stopReason: facts.stopReason }),
      ...(facts.errorCode === undefined ? {} : { errorCode: facts.errorCode }),
      ...(facts.errorStatus === undefined ? {} : { errorStatus: facts.errorStatus }),
      ...(facts.errorMessage === undefined ? {} : { errorMessage: facts.errorMessage }),
      ...(facts.cancelCauseKind === undefined ? {} : { cancelCauseKind: facts.cancelCauseKind }),
    })
    if (!verdict.failure) return
    const sig = failureSignature({
      ...(facts.stopReason === undefined ? {} : { stopReason: facts.stopReason }),
      ...(facts.errorCode === undefined ? {} : { errorCode: facts.errorCode }),
      ...(facts.errorMessage === undefined ? {} : { errorMessage: facts.errorMessage }),
    })
    const dedupeKey = dedupeKeyOf(facts.sessionId, sig, facts.seq)
    const record: ResumeRecord = {
      version: 1,
      dedupeKey,
      childSessionId: facts.sessionId,
      parentSessionId: facts.parentSessionId ?? '',
      at: Date.now(),
      stopReason: facts.stopReason ?? 'unknown',
      ...(facts.errorCode === undefined ? {} : { errorCode: facts.errorCode }),
      ...(facts.errorStatus === undefined ? {} : { errorStatus: facts.errorStatus }),
      failureSig: sig,
      class: verdict.class as ResumeRecord['class'],
      reasonCode: verdict.reasonCode as ReasonCode,
      suggestedAction: verdict.action as ResumeRecord['suggestedAction'],
      notified: 0,
      attempts: 0,
      state: 'pending',
      ...(facts.seq === undefined ? {} : { lastTurnEndSeq: facts.seq }),
      source: 'event',
    }
    const { created } = ledger.upsert(record)
    if (!created) {
      log(`child=${facts.sessionId} action=dedupe-skip key=${dedupeKey}`)
      return
    }
    log(`child=${facts.sessionId} class=${record.class} code=${record.reasonCode} stop=${record.stopReason} err=${record.errorCode ?? 'none'} why=${verdict.why.slice(0, 120)}`)
    await ledger.singleFlight(dedupeKey, () => advance(record))
  }

  ctx.inject(['subagents', 'agents', 'sessionController', 'sessionQuery', 'llm'], (scoped) => {
    services = scoped as unknown as HostServices
    registerTool()
    log(`ACTIVE：宿主服务已就绪，开始观察子会话 turn/end（v${version}）`)

    const settings = readSettings()
    if (settings.sweepOnStartup) {
      const arm = (): void => {
        if (!armed) return
        if (startupTimer !== undefined) clearTimeout(startupTimer)
        startupTimer = setTimeout(() => {
          startupTimer = undefined
          if (!armed) return
          void runRebuild().catch(error => console.warn(`${LOG_PREFIX} 启动重建失败：${(error as Error).message}`))
        }, readSettings().rebuildStartupDelayMs)
        startupTimer.unref?.()
      }
      arm()
    }
  })

  const runRebuild = async (signal?: AbortSignal): Promise<unknown> => {
    const host = svc()
    if (host === undefined) return { ok: false, skipped: 'services-not-ready' }
    const settings = readSettings()
    if (!settings.enabled) return { ok: false, skipped: 'plugin-disabled' }
    if (!settings.sweepOnStartup) return { ok: false, skipped: 'sweepOnStartup=false' }
    const controller = new AbortController()
    const merged = signal === undefined ? controller.signal : AbortSignal.any([signal, controller.signal])
    const report = await rebuildLedger(
      {
        ledger,
        now: () => Date.now(),
        async listSummaries(sig) {
          const listed = await host.sessionController.list({}, sig)
          const items = Array.isArray(listed?.items) ? listed.items : []
          const out: RebuildRow[] = []
          for (const item of items) {
            const row = obj(item)
            const id = typeof row?.sessionId === 'string' ? row.sessionId : ''
            if (id === '') continue
            out.push({
              id,
              ...(typeof row?.updatedAt === 'number' ? { updatedAt: row.updatedAt } : {}),
              ...(typeof row?.origin === 'string' ? { origin: row.origin } : {}),
            })
          }
          return out
        },
        async listRecords(sig) {
          const listed = await host.sessionQuery.listSessions(sig)
          const out: RebuildRow[] = []
          for (const item of Array.isArray(listed) ? listed : []) {
            const header = obj(obj(item)?.header)
            const id = typeof header?.id === 'string' ? header.id : ''
            if (id === '') continue
            out.push({
              id,
              ...(typeof header?.createdAt === 'number' ? { createdAt: header.createdAt } : {}),
              ...(typeof header?.origin === 'string' ? { origin: header.origin } : {}),
            })
          }
          return out
        },
        async observe(sessionId, sig) {
          const raw = await host.sessionQuery.observeSession(sessionId, { projectionMode: 'all', signal: sig })
          const row = obj(raw)
          const events = Array.isArray(row?.events) ? row.events as readonly unknown[] : []
          return { events }
        },
      },
      {
        windowDays: settings.rebuildWindowDays,
        maxSessions: settings.rebuildMaxSessions,
        signal: merged,
      },
    )
    log(
      `rebuild window=${report.windowDays}d by=${report.enumeratedBy} `
      + `summaries=${report.counts.summaries} records=${report.counts.records} `
      + `candidates=${report.candidates} observed=${report.observed} `
      + `restored=${report.restored} duplicates=${report.duplicates} failed=${report.failed} truncated=${report.truncated} `
      + `byReason=${JSON.stringify(report.byReason)}`,
    )
    for (const record of ledger.list({ state: 'pending' })) {
      if (merged.aborted) break
      const isTransient = AUTO_RESUME_CLASSES.includes(record.class)
      const canAuto = readSettings().autoResume && isTransient
      await notifyParent(record, canAuto ? record.suggestedAction : record.suggestedAction)
      if (canAuto) await ledger.singleFlight(record.dedupeKey, () => advance(record))
    }
    return report
  }

  const offEvent = ctx.on('session/event', (session: unknown, event: unknown) => {
    void onTurnEnd(session as SessionLike, event).catch(error => {
      console.warn(`${LOG_PREFIX} 处理 turn/end 失败：${(error as Error).message}`)
    })
  })

  return {
    ledger,
    probe: probe ?? createHealthProbe({
      now: () => Date.now(),
      ttlMs: readSettings().probeTtlMs,
      timeoutMs: readSettings().probeTimeoutMs,
      resolve: async () => ({}),
    }),
    get wired() {
      return services !== undefined
    },
    rebuild: runRebuild,
    handleEvent: onTurnEnd,
    runTool: runResumeTool,
    dispose: () => {
      armed = false
      if (startupTimer !== undefined) clearTimeout(startupTimer)
      startupTimer = undefined
      offEvent()
      for (const dispose of registeredTools) dispose()
      registeredTools.length = 0
    },
  }
}
