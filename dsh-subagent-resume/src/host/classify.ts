import type { ClassifyInput, ClassifyResult, ControlVerdict, FailureClass, ReasonCode, SuggestedAction } from '../shared/contracts.ts'

export const CONTINUABLE_FAILURES: ReadonlySet<string> = new Set([
  'RATE_LIMIT',
  'SERVER',
  'TIMEOUT',
  'TRANSPORT',
  'EMPTY_RESPONSE',
  'STREAM_CLOSED',
  'INVALID_TOOL_ARGUMENTS',
])

const RATE_CODES: ReadonlySet<string> = new Set(['RATE_LIMIT'])
const SERVER_CODES: ReadonlySet<string> = new Set(['SERVER'])
const SERVER_CODE_PATTERN = /^HTTP_5\d\d$/
const TRANSPORT_CODES: ReadonlySet<string> = new Set([
  'TIMEOUT',
  'TRANSPORT',
  'STREAM_CLOSED',
  'EMPTY_RESPONSE',
  'INVALID_TOOL_ARGUMENTS',
  'MALFORMED_RESPONSE',
])
const QUOTA_CODES: ReadonlySet<string> = new Set(['QUOTA', 'ACCOUNT_QUOTA'])
const AUTH_CODES: ReadonlySet<string> = new Set([
  'AUTH',
  'MISSING_CREDENTIAL',
  'INVALID_CREDENTIAL',
  'ACCOUNT_SIGN_IN_REQUIRED',
  'ACCOUNT_TOKEN_INVALID',
  'NO_CREDENTIAL_STORE',
])
const CONTEXT_CODES: ReadonlySet<string> = new Set(['CONTEXT_WINDOW_EXCEEDED'])
const REQUEST_CODES: ReadonlySet<string> = new Set([
  'INVALID_REQUEST',
  'CONTENT_REFUSED',
  'MODEL_DOES_NOT_SUPPORT_IMAGES',
  'UNSUPPORTED_REASONING_EFFORT',
  'UNSUPPORTED_CONTENT',
])
const ROUTE_CODES: ReadonlySet<string> = new Set(['MODEL_UNSUPPORTED', 'UNKNOWN_MODEL', 'NO_ADAPTER'])
const ROUTE_CODE_PATTERNS: readonly RegExp[] = [/^INVALID_MODEL_/]

export const CONCURRENCY_PATTERNS: readonly RegExp[] = [
  /concurrency limit/i,
  /too many concurrent/i,
  /concurrent requests? limit/i,
  /rate.?limit/i,
  /\b429\b/,
]

export const QUOTA_PATTERNS: readonly RegExp[] = [
  /quota/i,
  /credit/i,
  /balance/i,
  /billing/i,
  /you exceeded your current quota/i,
  /no credits/i,
  /insufficient/i,
]

const MAX_SIGNATURE_TEXT = 240

export function normalizeFailureText(text?: string): string {
  if (text === undefined) return ''
  return text
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/[0-9]+/g, '#')
    .slice(0, MAX_SIGNATURE_TEXT)
}

export function failureSignature(input: { stopReason?: string; errorCode?: string; errorMessage?: string }): string {
  const code = (input.errorCode ?? '').trim()
  const kind = (input.stopReason ?? '').trim() || 'unknown'
  const text = normalizeFailureText(input.errorMessage)
  const head = code === '' ? kind : `${code}|${kind}`
  return text === '' ? head : `${head}|${text}`
}

export function dedupeKeyOf(childSessionId: string, failureSig: string, lastTurnEndSeq?: number): string {
  return `${childSessionId}|${failureSig}|${lastTurnEndSeq === undefined ? '-' : String(lastTurnEndSeq)}`
}

function matches(patterns: readonly RegExp[], text: string): boolean {
  return text !== '' && patterns.some(re => re.test(text))
}

function fail(
  cls: FailureClass,
  reasonCode: ReasonCode,
  action: SuggestedAction,
  why: string,
): ClassifyResult {
  return { failure: true, class: cls, reasonCode, action, why }
}

export function classify(input: ClassifyInput): ClassifyResult {
  const stopReason = input.stopReason?.trim()
  const code = input.errorCode?.trim()
  const message = input.errorMessage ?? ''

  if (stopReason === 'completed') return { failure: false, why: '本轮正常结束（completed），不是失败' }
  if (stopReason === 'forked') return { failure: false, why: 'fork 种子收口（forked），不是失败' }

  if (input.descriptorMode !== undefined && input.descriptorMode !== 'continuable') {
    return fail(
      'not-resumable',
      'NOT_RESUMABLE',
      'new-allowed',
      `子会话描述符 mode=${input.descriptorMode}，接不下去，只能新开（必须带 new-reason）`,
    )
  }

  if (code !== undefined && code !== '') {
    if (RATE_CODES.has(code)) {
      return fail('transient-rate', 'TRANSIENT_RATE', 'continue', `码 ${code}：限流（429/rate_limit_error），退避后可续`)
    }
    if (SERVER_CODES.has(code) || SERVER_CODE_PATTERN.test(code)) {
      return fail('transient-server', 'TRANSIENT_SERVER', 'continue', `码 ${code}：服务端 5xx/overloaded，退避后可续`)
    }
    if (TRANSPORT_CODES.has(code)) {
      return fail('transient-transport', 'TRANSIENT_TRANSPORT', 'continue', `码 ${code}：传输类中断，退避后可续`)
    }
    if (QUOTA_CODES.has(code)) {
      return fail('terminal-quota', 'TERMINAL_QUOTA', 'escalate', `码 ${code}：余额/配额耗尽，重试无意义，升级人工`)
    }
    if (AUTH_CODES.has(code)) {
      return fail('terminal-auth', 'TERMINAL_AUTH', 'escalate', `码 ${code}：凭据缺/坏，升级人工修凭据`)
    }
    if (CONTEXT_CODES.has(code)) {
      return fail(
        'context-unrecoverable',
        'CONTEXT_UNRECOVERABLE',
        'new-allowed',
        `码 ${code}：请求超上下文窗，原样重放必再失败；压缩后续 或 允许新开`,
      )
    }
    if (REQUEST_CODES.has(code)) {
      return fail('terminal-request', 'TERMINAL_REQUEST', 'escalate', `码 ${code}：请求内容本身有问题，原样重放必再失败`)
    }
    if (ROUTE_CODES.has(code) || ROUTE_CODE_PATTERNS.some(re => re.test(code))) {
      return fail('route-unavailable', 'ROUTE_UNAVAILABLE', 'switch-model', `码 ${code}：路由本身不可用，必须换模型再续`)
    }
  }

  if (matches(CONCURRENCY_PATTERNS, message)) {
    return fail(
      'transient-concurrency',
      'TRANSIENT_CONCURRENCY',
      'continue',
      `码 ${code ?? '(缺)'} 是包装码、文本命中并发/限流特征 → 判瞬态（P5：并发≠配额）`,
    )
  }
  if (matches(QUOTA_PATTERNS, message)) {
    return fail('terminal-quota', 'TERMINAL_QUOTA', 'escalate', `码 ${code ?? '(缺)'} 文本命中配额/计费特征 → 终局，升级人工`)
  }

  if (stopReason === 'max-tokens') {
    return fail('transient-max-tokens', 'TRANSIENT_MAX_TOKENS', 'continue', '输出撞上限（max-tokens），原会话接着说即可')
  }
  if (stopReason === 'interrupted') {
    return fail(
      'transient-interrupted',
      'TRANSIENT_INTERRUPTED',
      'continue',
      '宿主补的崩溃收尾（interrupted），这是「重启后续跑」的主场景',
    )
  }
  if (stopReason === 'aborted') {
    const cause = input.cancelCauseKind ?? 'unknown'
    return fail('stopped-by-human', 'STOPPED_BY_HUMAN', 'hold', `主动取消（aborted/${cause}），尊重停止动作，不自动续`)
  }
  if (stopReason === 'refusal') {
    return fail('terminal-refusal', 'TERMINAL_REFUSAL', 'escalate', '子代理拒答（refusal），同一 prompt 再问还是拒，升级人工')
  }

  return fail(
    'unclassified',
    'UNCLASSIFIED',
    'escalate',
    `未分类（stopReason=${stopReason ?? '(缺)'} code=${code ?? '(缺)'}）：保守不自动续，交人工`,
  )
}

const CONTROL_CODES: ReadonlyMap<string, ControlVerdict> = new Map<string, ControlVerdict>([
  [
    'NOT_RESUMABLE',
    {
      class: 'not-resumable',
      reasonCode: 'NOT_RESUMABLE',
      action: 'new-allowed',
      retryable: false,
      why: '子会话没有可续的状态（one-shot/日志损坏/无 preset 投影），只能新开且必须带 new-reason',
    },
  ],
  [
    'NOT_CONTINUABLE',
    {
      class: 'not-resumable',
      reasonCode: 'NOT_RESUMABLE',
      action: 'new-allowed',
      retryable: false,
      why: 'provider 能力面拒绝继续（与 NOT_RESUMABLE 在续跑路径上等价）',
    },
  ],
  [
    'UNSUPPORTED_CAPABILITY',
    {
      class: 'not-resumable',
      reasonCode: 'NOT_RESUMABLE',
      action: 'new-allowed',
      retryable: false,
      why: 'provider 不支持所需能力，接不下去',
    },
  ],
  [
    'CONTINUATION_UNAVAILABLE',
    {
      class: 'continuation-blocked',
      reasonCode: 'CONTINUATION_BLOCKED',
      action: 'hold',
      retryable: true,
      why: '暂时续不上（树根不活 / 有未消费输入时换模型）：退避重试，持续则升级人工',
    },
  ],
  [
    'PERSISTENCE_UNAVAILABLE',
    {
      class: 'persistence-missing',
      reasonCode: 'PERSISTENCE_MISSING',
      action: 'escalate',
      retryable: false,
      why: '没有持久化，冷恢复无从谈起：升级人工（配置问题）',
    },
  ],
  [
    'PERSISTENCE_UNCONFIRMED',
    {
      class: 'persistence-missing',
      reasonCode: 'PERSISTENCE_MISSING',
      action: 'escalate',
      retryable: false,
      why: '选择可能已变但落盘未确认：不重试（避免二次改路由），升级人工核对',
    },
  ],
  [
    'ACTIVATION_LIMIT_REACHED',
    {
      class: 'capacity-wait',
      reasonCode: 'CAPACITY_WAIT',
      action: 'hold',
      retryable: true,
      why: '树并发名额已满：退避排队（先换模型再排队 —— 换模型不占名额）',
    },
  ],
  [
    'UNAUTHORIZED',
    {
      class: 'tree-unavailable',
      reasonCode: 'TREE_UNAVAILABLE',
      action: 'hold',
      retryable: false,
      why: '跨树/无权限：不跨树修复（§8.1-3），交人工',
    },
  ],
  [
    'DRAINING',
    {
      class: 'tree-unavailable',
      reasonCode: 'TREE_UNAVAILABLE',
      action: 'hold',
      retryable: false,
      why: '树在排水：不重试',
    },
  ],
  [
    'ACTIVATION_CLOSING',
    {
      class: 'tree-unavailable',
      reasonCode: 'TREE_UNAVAILABLE',
      action: 'hold',
      retryable: false,
      why: '目标在关闭：不重试',
    },
  ],
  [
    'FANOUT_LIMIT',
    {
      class: 'create-bound',
      reasonCode: 'CREATE_BOUND',
      action: 'hold',
      retryable: false,
      why: '扇出上限只作用于创建；续跑本不该撞它 —— 撞到说明调用方在建，不是续',
    },
  ],
  [
    'DEPTH_EXCEEDED',
    {
      class: 'create-bound',
      reasonCode: 'CREATE_BOUND',
      action: 'hold',
      retryable: false,
      why: '委派深度只作用于创建；续跑不受此限',
    },
  ],
  [
    'DUPLICATE_CHILD',
    {
      class: 'duplicate-child',
      reasonCode: 'DUPLICATE_CHILD',
      action: 'escalate',
      retryable: false,
      why: '同 Session id 已存在：本来就是该续跑而不是新建，视为 bug 信号',
    },
  ],
  [
    'PRESET_UNAVAILABLE',
    {
      class: 'preset-issue',
      reasonCode: 'PRESET_ISSUE',
      action: 'escalate',
      retryable: false,
      why: 'preset 选择面问题（创建期语义），与续跑无关',
    },
  ],
  [
    'PRESET_SELECTION_DISABLED',
    {
      class: 'preset-issue',
      reasonCode: 'PRESET_ISSUE',
      action: 'escalate',
      retryable: false,
      why: 'preset 选择被关掉（创建期语义），与续跑无关',
    },
  ],
  [
    'PRESET_NOT_ALLOWED',
    {
      class: 'preset-issue',
      reasonCode: 'PRESET_ISSUE',
      action: 'escalate',
      retryable: false,
      why: 'preset 不在白名单（创建期语义），与续跑无关',
    },
  ],
  [
    'MODEL_UNAVAILABLE',
    {
      class: 'route-not-in-catalog',
      reasonCode: 'ROUTE_NOT_IN_CATALOG',
      action: 'switch-model',
      retryable: true,
      why: '目录里没有该模型：换下一个候选（全失败则 ROUTE_ALL_DEAD）',
    },
  ],
  [
    'MODEL_ROUTE_NOT_ALLOWED',
    {
      class: 'preset-issue',
      reasonCode: 'PRESET_ISSUE',
      action: 'escalate',
      retryable: false,
      why: '子代理路由白名单只在创建期校验（§2.1）；续跑遇到它说明部署口径异常',
    },
  ],
  [
    'MODEL_SELECTION_DISABLED',
    {
      class: 'preset-issue',
      reasonCode: 'PRESET_ISSUE',
      action: 'escalate',
      retryable: false,
      why: '该实例没暴露模型选择面（创建期语义）',
    },
  ],
  [
    'UNSUPPORTED_REASONING_EFFORT',
    {
      class: 'route-unavailable',
      reasonCode: 'ROUTE_UNAVAILABLE',
      action: 'switch-model',
      retryable: true,
      why: '目标模型不支持请求的 reasoning effort：这条路由给不了这次请求，换一个候选',
    },
  ],
  [
    'LLM_PROVIDER_NOT_FOUND',
    {
      class: 'route-not-in-catalog',
      reasonCode: 'ROUTE_NOT_IN_CATALOG',
      action: 'switch-model',
      retryable: true,
      why: '请求的 provider 没注册：换下一个候选（全失败则 ROUTE_ALL_DEAD）',
    },
  ],
  [
    'INPUT_CLOSED',
    {
      class: 'not-resumable',
      reasonCode: 'NOT_RESUMABLE',
      action: 'new-allowed',
      retryable: false,
      why: '子会话已交结构化结果、不再收输入：原会话接不下去，只能新开且带 new-reason',
    },
  ],
  [
    'CANCELLED',
    {
      class: 'continuation-blocked',
      reasonCode: 'CONTINUATION_BLOCKED',
      action: 'hold',
      retryable: true,
      why: '本次投递被调用方取消：退避后重投（不是子会话拒绝继续）',
    },
  ],
  [
    'ACTIVATION_TEARDOWN_FAILED',
    {
      class: 'continuation-blocked',
      reasonCode: 'CONTINUATION_BLOCKED',
      action: 'hold',
      retryable: true,
      why: '上一轮 Activation 释放失败：退避重试；持续失败再升级人工',
    },
  ],
])

export function classifyControlError(code?: string, message?: string): ControlVerdict {
  const key = (code ?? '').trim()
  const hit = CONTROL_CODES.get(key)
  if (hit !== undefined) return hit
  return {
    class: 'unclassified',
    reasonCode: 'UNCLASSIFIED',
    action: 'escalate',
    retryable: false,
    why: `未识别的控制面错误码 ${key === '' ? '(缺)' : key}${message === undefined ? '' : `：${message.slice(0, 160)}`}`,
  }
}
