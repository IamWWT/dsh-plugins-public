#!/usr/bin/env node
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { assertNewChildReason, decideNewChild, newChildDirective, NEW_REASON_CODES } = await import('../lib/index.js')

const rec = (over = {}) => ({
  version: 1,
  dedupeKey: 'child-1|sig|9',
  childSessionId: 'child-1',
  parentSessionId: 'parent-1',
  at: 1,
  stopReason: 'error',
  failureSig: 'sig',
  class: 'transient-rate',
  reasonCode: 'TRANSIENT_RATE',
  suggestedAction: 'continue',
  notified: 0,
  attempts: 0,
  state: 'pending',
  ...over,
})

test('G01 P4：没有 new-reason 的说明 → 违规（ok=false）', () => {
  for (const text of [undefined, '', '    ', '我要新开一个子代理继续做']) {
    const check = assertNewChildReason(text)
    assert.equal(check.ok, false, `应判违规：${String(text)}`)
    assert.ok(check.problems.some(p => p.includes('new-reason')))
  }
})

test('G02 P4：三个合法原因码都通过', () => {
  for (const code of NEW_REASON_CODES) {
    const check = assertNewChildReason(`接不下去了，new-reason=${code}`)
    assert.equal(check.ok, true, `${code} 应通过：${check.problems.join('；')}`)
    assert.equal(check.code, code)
  }
  assert.deepEqual([...NEW_REASON_CODES], ['NOT_RESUMABLE', 'CONTEXT_UNRECOVERABLE', 'TURN_BUDGET_EXCEEDED'])
})

test('G03 P4：白名单之外的码 → 违规（不许自造原因码）', () => {
  for (const code of ['TRANSIENT_RATE', 'BECAUSE_I_WANT', 'TERMINAL_QUOTA']) {
    const check = assertNewChildReason(`new-reason=${code}`)
    assert.equal(check.ok, false, `${code} 不该通过`)
    assert.equal(check.code, code)
    assert.ok(check.problems.some(p => p.includes('不在允许集合')))
  }
})

test('G04 P3：不可续 / 上下文不可恢复 → 立刻允许新开（带原始原因码）', () => {
  const cases = [
    ['NOT_RESUMABLE', 'NOT_RESUMABLE'],
    ['CONTEXT_UNRECOVERABLE', 'CONTEXT_UNRECOVERABLE'],
  ]
  for (const [reasonCode, expected] of cases) {
    const decision = decideNewChild({ record: rec({ reasonCode }), streak: 0, sameFailureLimit: 5 })
    assert.equal(decision.allowed, true, reasonCode)
    assert.equal(decision.reasonCode, expected)
  }
})

test('G05 P3：连续失败 < 5 → 不允许新开（先续跑）', () => {
  for (const streak of [0, 1, 4]) {
    const decision = decideNewChild({ record: rec(), streak, sameFailureLimit: 5 })
    assert.equal(decision.allowed, false, `streak=${streak}`)
    assert.equal(decision.reasonCode, undefined)
  }
})

test('G06 P3：连续失败 ≥ 5 → 允许新开，原因码 TURN_BUDGET_EXCEEDED', () => {
  for (const streak of [5, 6, 99]) {
    const decision = decideNewChild({ record: rec(), streak, sameFailureLimit: 5 })
    assert.equal(decision.allowed, true, `streak=${streak}`)
    assert.equal(decision.reasonCode, 'TURN_BUDGET_EXCEEDED')
  }
})

test('G07 阈值来自配置：上限改成 3 时 streak=3 就允许', () => {
  assert.equal(decideNewChild({ record: rec(), streak: 2, sameFailureLimit: 3 }).allowed, false)
  assert.equal(decideNewChild({ record: rec(), streak: 3, sameFailureLimit: 3 }).allowed, true)
})

test('G08 台账已记 TURN_BUDGET_EXCEEDED → 直接允许（重启重建后仍有效）', () => {
  const decision = decideNewChild({ record: rec({ reasonCode: 'TURN_BUDGET_EXCEEDED' }), streak: 0, sameFailureLimit: 5 })
  assert.equal(decision.allowed, true)
  assert.equal(decision.reasonCode, 'TURN_BUDGET_EXCEEDED')
})

test('G09 指令文本自带原因码，且能被自己的断言校验（闭环）', () => {
  for (const code of NEW_REASON_CODES) {
    const directive = newChildDirective('child-7', code)
    assert.match(directive, new RegExp(`new-reason=${code}`))
    assert.equal(assertNewChildReason(directive).ok, true)
  }
})

test('G10 every-decision 都有人话 why（日志可读，不是裸码）', () => {
  const cases = [
    decideNewChild({ record: rec({ reasonCode: 'NOT_RESUMABLE' }), streak: 0, sameFailureLimit: 5 }),
    decideNewChild({ record: rec(), streak: 1, sameFailureLimit: 5 }),
    decideNewChild({ record: rec(), streak: 5, sameFailureLimit: 5 }),
  ]
  for (const decision of cases) assert.ok(decision.why.length > 4, decision.why)
})
