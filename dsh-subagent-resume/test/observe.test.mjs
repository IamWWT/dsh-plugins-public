#!/usr/bin/env node
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { readTurnEnd, isSubagentSession, isAbnormalEnd, sessionIdOf, parentSessionOf } = await import('../lib/index.js')

const child = (over = {}) => ({
  id: 'child-1',
  header: { id: 'child-1', origin: 'subagent', parentSession: 'parent-1' },
  ...over,
})

const turnEnd = (reason, seq = 42) => ({ type: 'turn/end', seq, data: { turn: 2, reason } })

test('O01 只把 origin=subagent 当子会话（缺 header 一律当否）', () => {
  assert.equal(isSubagentSession(child()), true)
  assert.equal(isSubagentSession({ id: 'top', header: { id: 'top' } }), false)
  assert.equal(isSubagentSession({ id: 'top', header: { origin: 'side' } }), false)
  assert.equal(isSubagentSession(undefined), false)
  assert.equal(isSubagentSession({}), false)
})

test('O02 会话 id / 父会话 id 两种形态都读得到', () => {
  assert.equal(sessionIdOf(child()), 'child-1')
  assert.equal(sessionIdOf({ header: { id: 'only-header' } }), 'only-header')
  assert.equal(sessionIdOf({}), undefined)
  assert.equal(parentSessionOf(child()), 'parent-1')
  assert.equal(parentSessionOf({ header: {} }), undefined)
})

test('O03 读完 turn/end 的结构化错误（code/status/message/seq 全取到）', () => {
  const facts = readTurnEnd(child(), turnEnd({
    kind: 'error',
    error: { message: 'Concurrency limit exceeded for user, please retry later', code: 'PI_AI_ERROR', status: 429 },
  }, 171))
  assert.deepEqual(facts, {
    sessionId: 'child-1',
    parentSessionId: 'parent-1',
    stopReason: 'error',
    errorCode: 'PI_AI_ERROR',
    errorStatus: 429,
    errorMessage: 'Concurrency limit exceeded for user, please retry later',
    seq: 171,
  })
})

test('O04 非 turn/end 一律 undefined（不缓存、不误判）', () => {
  for (const type of ['turn/start', 'step/end', 'user/message', 'model/selection']) {
    assert.equal(readTurnEnd(child(), { type, seq: 1, data: {} }), undefined, type)
  }
  assert.equal(readTurnEnd(child(), undefined), undefined)
})

test('O05 aborted 读取消源（user/parent/hook/...）', () => {
  const facts = readTurnEnd(child(), turnEnd({ kind: 'aborted', reason: { kind: 'user' } }))
  assert.equal(facts.stopReason, 'aborted')
  assert.equal(facts.cancelCauseKind, 'user')
})

test('O06 老格式（reason 是字符串）+ 空错误消息：不猜、不编码', () => {
  const facts = readTurnEnd(child(), { type: 'turn/end', seq: 3, data: { reason: 'max-tokens' } })
  assert.equal(facts.stopReason, 'max-tokens')
  assert.equal(facts.errorCode, undefined)
  const blank = readTurnEnd(child(), turnEnd({ kind: 'error', error: { message: '   ' } }))
  assert.equal(blank.errorMessage, undefined, '全空白消息当作没有')
})

test('O07 异常结束判定：completed / forked 不算，其它都算', () => {
  const abn = (kind) => isAbnormalEnd({ sessionId: 'c', stopReason: kind })
  assert.equal(abn('completed'), false)
  assert.equal(abn('forked'), false)
  for (const kind of ['error', 'aborted', 'max-tokens', 'interrupted', 'refusal', 'blocked']) {
    assert.equal(abn(kind), true, kind)
  }
  assert.equal(isAbnormalEnd({ sessionId: 'c' }), false, '没有 stopReason 不算异常（不猜）')
})

test('O08 缺 session id 时直接放弃（宁可漏，也不写到 unknown 名下）', () => {
  assert.equal(readTurnEnd({}, turnEnd({ kind: 'error' })), undefined)
})
