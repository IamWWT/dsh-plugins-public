#!/usr/bin/env node
import { test } from 'node:test'
import assert from 'node:assert/strict'

const mod = await import('../lib/index.js')
const { classify, classifyControlError, failureSignature, dedupeKeyOf, normalizeFailureText, CONCURRENCY_PATTERNS } = mod

function expectClass(input, expected, label) {
  const result = classify(input)
  assert.equal(result.failure, true, `${label}：应判为失败`)
  assert.equal(result.class, expected.class, `${label}：class`)
  assert.equal(result.reasonCode, expected.reasonCode, `${label}：reasonCode`)
  assert.equal(result.action, expected.action, `${label}：action`)
  assert.ok(typeof result.why === 'string' && result.why.length > 0, `${label}：why 必须非空`)
}

test('A01 #1 RATE_LIMIT（HTTP 429）→ transient-rate / 续跑', () => {
  expectClass({ stopReason: 'error', errorCode: 'RATE_LIMIT', errorStatus: 429 }, {
    class: 'transient-rate', reasonCode: 'TRANSIENT_RATE', action: 'continue',
  }, '#1')
})

test('A02 #2 PI_AI_ERROR + 并发文本（E11 真实样本）→ transient-concurrency / 续跑', () => {
  expectClass({
    stopReason: 'error',
    errorCode: 'PI_AI_ERROR',
    errorMessage: 'Concurrency limit exceeded for user, please retry later',
  }, { class: 'transient-concurrency', reasonCode: 'TRANSIENT_CONCURRENCY', action: 'continue' }, '#2')
})

test('A03 #3 SERVER / HTTP_5xx → transient-server / 续跑', () => {
  expectClass({ stopReason: 'error', errorCode: 'SERVER', errorStatus: 503 }, {
    class: 'transient-server', reasonCode: 'TRANSIENT_SERVER', action: 'continue',
  }, '#3 SERVER')
  expectClass({ stopReason: 'error', errorCode: 'HTTP_502' }, {
    class: 'transient-server', reasonCode: 'TRANSIENT_SERVER', action: 'continue',
  }, '#3 HTTP_502')
})

test('A04 #4 TIMEOUT / TRANSPORT / STREAM_CLOSED / EMPTY_RESPONSE → transient-transport / 续跑', () => {
  for (const code of ['TIMEOUT', 'TRANSPORT', 'STREAM_CLOSED', 'EMPTY_RESPONSE', 'INVALID_TOOL_ARGUMENTS']) {
    expectClass({ stopReason: 'error', errorCode: code }, {
      class: 'transient-transport', reasonCode: 'TRANSIENT_TRANSPORT', action: 'continue',
    }, `#4 ${code}`)
  }
})

test('A05 #5 MODEL_UNSUPPORTED / UNKNOWN_MODEL / NO_ADAPTER / INVALID_MODEL_* → route-unavailable / 换模型', () => {
  for (const code of ['MODEL_UNSUPPORTED', 'UNKNOWN_MODEL', 'NO_ADAPTER', 'INVALID_MODEL_CONTEXT', 'INVALID_MODEL_REASONING']) {
    expectClass({ stopReason: 'error', errorCode: code }, {
      class: 'route-unavailable', reasonCode: 'ROUTE_UNAVAILABLE', action: 'switch-model',
    }, `#5 ${code}`)
  }
})

test('A06 #6 QUOTA / ACCOUNT_QUOTA → terminal-quota / 升级人工（P5：与并发分开判）', () => {
  for (const code of ['QUOTA', 'ACCOUNT_QUOTA']) {
    expectClass({ stopReason: 'error', errorCode: code }, {
      class: 'terminal-quota', reasonCode: 'TERMINAL_QUOTA', action: 'escalate',
    }, `#6 ${code}`)
  }
})

test('A07 #7 AUTH 系 → terminal-auth / 升级人工', () => {
  for (const code of ['AUTH', 'MISSING_CREDENTIAL', 'INVALID_CREDENTIAL', 'ACCOUNT_TOKEN_INVALID']) {
    expectClass({ stopReason: 'error', errorCode: code }, {
      class: 'terminal-auth', reasonCode: 'TERMINAL_AUTH', action: 'escalate',
    }, `#7 ${code}`)
  }
})

test('A08 #8 CONTEXT_WINDOW_EXCEEDED → context-unrecoverable / 允许新开', () => {
  expectClass({ stopReason: 'error', errorCode: 'CONTEXT_WINDOW_EXCEEDED' }, {
    class: 'context-unrecoverable', reasonCode: 'CONTEXT_UNRECOVERABLE', action: 'new-allowed',
  }, '#8')
})

test('A09 #9 INVALID_REQUEST / CONTENT_REFUSED / 不支持图片 → terminal-request / 升级人工', () => {
  for (const code of ['INVALID_REQUEST', 'CONTENT_REFUSED', 'MODEL_DOES_NOT_SUPPORT_IMAGES']) {
    expectClass({ stopReason: 'error', errorCode: code }, {
      class: 'terminal-request', reasonCode: 'TERMINAL_REQUEST', action: 'escalate',
    }, `#9 ${code}`)
  }
})

test('A10 #10 未知包装码且无文本证据 → unclassified / 保守不续', () => {
  expectClass({ stopReason: 'error', errorCode: 'UNKNOWN' }, {
    class: 'unclassified', reasonCode: 'UNCLASSIFIED', action: 'escalate',
  }, '#10 UNKNOWN')
  expectClass({ stopReason: 'error', errorCode: 'SOMETHING_NEW', errorMessage: 'totally unexpected' }, {
    class: 'unclassified', reasonCode: 'UNCLASSIFIED', action: 'escalate',
  }, '#10 未登记码')
})

test('A11 #11 max-tokens（无码，E16 实测）→ transient-max-tokens / 续跑', () => {
  expectClass({ stopReason: 'max-tokens' }, {
    class: 'transient-max-tokens', reasonCode: 'TRANSIENT_MAX_TOKENS', action: 'continue',
  }, '#11')
})

test('A12 #12 aborted（user/parent/hook/disposed）→ stopped-by-human / 不自动续', () => {
  for (const cause of ['user', 'parent', 'hook', 'disposed', 'legacy']) {
    expectClass({ stopReason: 'aborted', cancelCauseKind: cause }, {
      class: 'stopped-by-human', reasonCode: 'STOPPED_BY_HUMAN', action: 'hold',
    }, `#12 ${cause}`)
  }
})

test('A13 #13 interrupted（重启后宿主补的收尾）→ transient-interrupted / 续跑', () => {
  expectClass({ stopReason: 'interrupted' }, {
    class: 'transient-interrupted', reasonCode: 'TRANSIENT_INTERRUPTED', action: 'continue',
  }, '#13')
})

test('A14 #14 refusal → terminal-refusal / 升级人工', () => {
  expectClass({ stopReason: 'refusal' }, {
    class: 'terminal-refusal', reasonCode: 'TERMINAL_REFUSAL', action: 'escalate',
  }, '#14')
})

test('A15 #15 completed / forked 不是失败 → 不进台账', () => {
  for (const kind of ['completed', 'forked']) {
    const result = classify({ stopReason: kind })
    assert.equal(result.failure, false, `${kind} 不该判为失败`)
    assert.equal(result.class, undefined, `${kind} 不该有 class`)
  }
})

test('A16 #16 描述符 one-shot → NOT_RESUMABLE / 允许新开（须带原因码）', () => {
  expectClass({ stopReason: 'error', errorCode: 'RATE_LIMIT', descriptorMode: 'one-shot' }, {
    class: 'not-resumable', reasonCode: 'NOT_RESUMABLE', action: 'new-allowed',
  }, '#16 描述符优先于错误码')
})

test('B01 结构码优先于文本：RATE_LIMIT 即便文本说配额，也判瞬态限流', () => {
  expectClass({
    stopReason: 'error',
    errorCode: 'RATE_LIMIT',
    errorMessage: 'you exceeded your current quota',
  }, { class: 'transient-rate', reasonCode: 'TRANSIENT_RATE', action: 'continue' }, 'B01')
})

test('B02 文本兜底是**必要**的：同一个 PI_AI_ERROR，换掉文本就掉到 unclassified（反证）', () => {
  const withText = classify({
    stopReason: 'error', errorCode: 'PI_AI_ERROR',
    errorMessage: 'Concurrency limit exceeded for user, please retry later',
  })
  const withoutText = classify({ stopReason: 'error', errorCode: 'PI_AI_ERROR', errorMessage: 'socket hang up oddly' })
  assert.equal(withText.class, 'transient-concurrency')
  assert.equal(withoutText.class, 'unclassified')
  assert.notEqual(withText.class, withoutText.class)
})

test('B03 并发文本覆盖四条真实措辞 + 429', () => {
  const samples = [
    'Concurrency limit exceeded for user, please retry later',
    'Too many concurrent requests',
    'concurrent request limit reached',
    'Rate limit reached, retry after 30s',
    'HTTP 429 Too Many Requests',
  ]
  for (const message of samples) {
    const result = classify({ stopReason: 'error', errorCode: 'PI_AI_ERROR', errorMessage: message })
    assert.equal(result.class, 'transient-concurrency', `文本应命中并发：${message}`)
  }
})

test('B04 并发优先于配额（同一文本两者都命中时，选「等一下就好」）', () => {
  const result = classify({
    stopReason: 'error', errorCode: 'PI_AI_ERROR',
    errorMessage: 'Concurrency limit exceeded; check your quota and balance',
  })
  assert.equal(result.class, 'transient-concurrency')
})

test('B05 纯配额文本（无码）→ terminal-quota', () => {
  const result = classify({ stopReason: 'error', errorCode: 'PI_AI_ERROR', errorMessage: 'Insufficient balance' })
  assert.equal(result.class, 'terminal-quota')
  assert.equal(result.reasonCode, 'TERMINAL_QUOTA')
})

test('B06 文本归一化：数字折叠、空白折叠、小写、截断 240', () => {
  assert.equal(normalizeFailureText('  Retry   after 30s '), 'retry after #s')
  assert.equal(normalizeFailureText(undefined), '')
  assert.equal(normalizeFailureText('x'.repeat(500)).length, 240)
})

test('B07 失败签名带错误码：同文本不同码算不同失败', () => {
  const a = failureSignature({ stopReason: 'error', errorCode: 'RATE_LIMIT', errorMessage: 'too many' })
  const b = failureSignature({ stopReason: 'error', errorCode: 'QUOTA', errorMessage: 'too many' })
  assert.notEqual(a, b)
  assert.equal(a, 'RATE_LIMIT|error|too many')
})

test('B08 去重键 = childId|sig|seq（seq 缺失写 -）', () => {
  assert.equal(dedupeKeyOf('child-1', 'sig', 42), 'child-1|sig|42')
  assert.equal(dedupeKeyOf('child-1', 'sig', undefined), 'child-1|sig|-')
})

test('C01 NOT_RESUMABLE / NOT_CONTINUABLE / UNSUPPORTED_CAPABILITY → 允许新开', () => {
  for (const code of ['NOT_RESUMABLE', 'NOT_CONTINUABLE', 'UNSUPPORTED_CAPABILITY']) {
    const verdict = classifyControlError(code)
    assert.equal(verdict.reasonCode, 'NOT_RESUMABLE', code)
    assert.equal(verdict.action, 'new-allowed', code)
    assert.equal(verdict.retryable, false, code)
  }
})

test('C02 CONTINUATION_UNAVAILABLE → 退避（可重试）', () => {
  const verdict = classifyControlError('CONTINUATION_UNAVAILABLE')
  assert.equal(verdict.reasonCode, 'CONTINUATION_BLOCKED')
  assert.equal(verdict.retryable, true)
})

test('C03 ACTIVATION_LIMIT_REACHED → CAPACITY_WAIT（可重试）', () => {
  const verdict = classifyControlError('ACTIVATION_LIMIT_REACHED')
  assert.equal(verdict.reasonCode, 'CAPACITY_WAIT')
  assert.equal(verdict.retryable, true)
  assert.equal(verdict.action, 'hold')
})

test('C04 PERSISTENCE_UNAVAILABLE / PERSISTENCE_UNCONFIRMED → 升级人工', () => {
  for (const code of ['PERSISTENCE_UNAVAILABLE', 'PERSISTENCE_UNCONFIRMED']) {
    const verdict = classifyControlError(code)
    assert.equal(verdict.reasonCode, 'PERSISTENCE_MISSING', code)
    assert.equal(verdict.retryable, false, code)
  }
})

test('C05 UNAUTHORIZED / DRAINING / ACTIVATION_CLOSING → TREE_UNAVAILABLE（不跨树修复）', () => {
  for (const code of ['UNAUTHORIZED', 'DRAINING', 'ACTIVATION_CLOSING']) {
    const verdict = classifyControlError(code)
    assert.equal(verdict.reasonCode, 'TREE_UNAVAILABLE', code)
    assert.equal(verdict.retryable, false, code)
  }
})

test('C06 FANOUT_LIMIT / DEPTH_EXCEEDED → CREATE_BOUND（只作用于创建）', () => {
  for (const code of ['FANOUT_LIMIT', 'DEPTH_EXCEEDED']) {
    const verdict = classifyControlError(code)
    assert.equal(verdict.reasonCode, 'CREATE_BOUND', code)
  }
})

test('C07 DUPLICATE_CHILD → 视为 bug 信号', () => {
  assert.equal(classifyControlError('DUPLICATE_CHILD').reasonCode, 'DUPLICATE_CHILD')
})

test('C08 PRESET_* → PRESET_ISSUE（与续跑无关的创建期语义）', () => {
  for (const code of ['PRESET_UNAVAILABLE', 'PRESET_SELECTION_DISABLED', 'PRESET_NOT_ALLOWED']) {
    assert.equal(classifyControlError(code).reasonCode, 'PRESET_ISSUE', code)
  }
})

test('C09 MODEL_UNAVAILABLE → ROUTE_NOT_IN_CATALOG / 换下一个候选', () => {
  const verdict = classifyControlError('MODEL_UNAVAILABLE')
  assert.equal(verdict.reasonCode, 'ROUTE_NOT_IN_CATALOG')
  assert.equal(verdict.action, 'switch-model')
  assert.equal(verdict.retryable, true)
})

test('C10 MODEL_ROUTE_NOT_ALLOWED / MODEL_SELECTION_DISABLED → 创建期语义', () => {
  for (const code of ['MODEL_ROUTE_NOT_ALLOWED', 'MODEL_SELECTION_DISABLED']) {
    assert.equal(classifyControlError(code).reasonCode, 'PRESET_ISSUE', code)
  }
})

test('C11 未识别的控制面码 → UNCLASSIFIED 且不重试', () => {
  const verdict = classifyControlError('WHO_KNOWS', 'boom')
  assert.equal(verdict.reasonCode, 'UNCLASSIFIED')
  assert.equal(verdict.retryable, false)
})

test('C12 CONCURRENCY_PATTERNS 是导出的契约常量（可被验收脚本对照）', () => {
  assert.ok(Array.isArray(CONCURRENCY_PATTERNS))
  assert.ok(CONCURRENCY_PATTERNS.some(re => re.test('Concurrency limit exceeded for user, please retry later')))
})

test('C13 实测到的上游控制面新码有明确出口（不许落进 UNCLASSIFIED）', () => {
  const routeEffort = classifyControlError('UNSUPPORTED_REASONING_EFFORT', 'does not support reasoning effort "high"')
  assert.equal(routeEffort.reasonCode, 'ROUTE_UNAVAILABLE')
  assert.equal(routeEffort.retryable, true, '换一个候选还有机会')

  const providerGone = classifyControlError('LLM_PROVIDER_NOT_FOUND', 'provider not registered')
  assert.equal(providerGone.reasonCode, 'ROUTE_NOT_IN_CATALOG')
  assert.equal(providerGone.retryable, true)

  const inputClosed = classifyControlError('INPUT_CLOSED', 'submitted its structured result')
  assert.equal(inputClosed.reasonCode, 'NOT_RESUMABLE')
  assert.equal(inputClosed.retryable, false, '交了结构化结果就接不下去，只能新开')

  assert.equal(classifyControlError('CANCELLED').reasonCode, 'CONTINUATION_BLOCKED')
  assert.equal(classifyControlError('ACTIVATION_TEARDOWN_FAILED').reasonCode, 'CONTINUATION_BLOCKED')
})
