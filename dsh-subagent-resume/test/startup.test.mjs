#!/usr/bin/env node
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { rebuildLedger, createLedger, lastTurnEndIn, dedupeKeyOf } = await import('../lib/index.js')

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 6, 12, 0, 0)

const turnEnd = (reason, seq) => ({ type: 'turn/end', seq, data: { turn: 1, reason } })
const turnStart = (seq) => ({ type: 'turn/start', seq, data: { turn: 1 } })

function deps({ summaries = [], records = [], events = {} } = {}) {
  const observed = []
  const ledger = createLedger({ now: () => NOW, holdTtlMs: 60_000 })
  return {
    ledger,
    observed,
    deps: {
      ledger,
      now: () => NOW,
      async listSummaries() { return summaries },
      async listRecords() { return records },
      async observe(id) {
        observed.push(id)
        return { events: events[id] ?? [] }
      },
    },
  }
}

const signal = () => new AbortController().signal

test('S01 窗口内 + origin=subagent + 末轮 error → 重建一条，带原始错误码', async () => {
  const { ledger, deps: d } = deps({
    summaries: [{ id: 'child-1', updatedAt: NOW - DAY, origin: 'subagent' }],
    events: {
      'child-1': [
        turnStart(1),
        turnEnd({ kind: 'error', error: { message: 'Concurrency limit exceeded for user, please retry later', code: 'PI_AI_ERROR' } }, 9),
      ],
    },
  })
  const report = await rebuildLedger(d, { windowDays: 7, maxSessions: 200, signal: signal() })
  assert.equal(report.restored, 1)
  assert.equal(report.byReason.TRANSIENT_CONCURRENCY, 1)
  const record = ledger.list()[0]
  assert.equal(record.childSessionId, 'child-1')
  assert.equal(record.errorCode, 'PI_AI_ERROR')
  assert.equal(record.lastTurnEndSeq, 9)
  assert.equal(record.source, 'rebuild')
  assert.equal(record.state, 'pending')
  assert.equal(record.dedupeKey, dedupeKeyOf('child-1', record.failureSig, 9))
})

test('S02 7 天窗口边界：6 天前重建，8 天前不重建', async () => {
  const { ledger, deps: d } = deps({
    summaries: [
      { id: 'recent', updatedAt: NOW - 6 * DAY, origin: 'subagent' },
      { id: 'older', updatedAt: NOW - 8 * DAY, origin: 'subagent' },
    ],
    events: {
      recent: [turnEnd({ kind: 'error', error: { message: 'x', code: 'RATE_LIMIT' } }, 3)],
      older: [turnEnd({ kind: 'error', error: { message: 'x', code: 'RATE_LIMIT' } }, 3)],
    },
  })
  const report = await rebuildLedger(d, { windowDays: 7, maxSessions: 200, signal: signal() })
  assert.equal(report.candidates, 1, '只应把窗口内的算候选')
  assert.deepEqual(ledger.list().map(r => r.childSessionId), ['recent'])
  assert.equal(report.cutoff, NOW - 7 * DAY)
})

test('S03 origin 不对（缺失 / side / 普通会话）→ 一个都不重建', async () => {
  const { ledger, deps: d } = deps({
    summaries: [
      { id: 'no-origin', updatedAt: NOW - DAY },
      { id: 'side', updatedAt: NOW - DAY, origin: 'side' },
    ],
    events: {
      'no-origin': [turnEnd({ kind: 'error', error: { code: 'RATE_LIMIT' } }, 1)],
      side: [turnEnd({ kind: 'error', error: { code: 'RATE_LIMIT' } }, 1)],
    },
  })
  const report = await rebuildLedger(d, { windowDays: 7, maxSessions: 200, signal: signal() })
  assert.equal(report.candidates, 0)
  assert.equal(report.restored, 0)
  assert.equal(ledger.size(), 0)
  assert.equal(report.observed, 0, '非候选不该被观察（省 IO）')
})

test('S04 末轮 completed → 不算待续；但倒数第二条失败也不算（只看最后一条 turn/end）', async () => {
  const { ledger, deps: d } = deps({
    summaries: [{ id: 'child-2', updatedAt: NOW - DAY, origin: 'subagent' }],
    events: {
      'child-2': [
        turnEnd({ kind: 'error', error: { code: 'RATE_LIMIT' } }, 5),
        turnStart(6),
        turnEnd({ kind: 'completed' }, 7),
      ],
    },
  })
  const report = await rebuildLedger(d, { windowDays: 7, maxSessions: 200, signal: signal() })
  assert.equal(report.restored, 0)
  assert.equal(ledger.size(), 0)
  assert.equal(report.observed, 1)
})

test('S05 max-tokens / interrupted / aborted 都重建，且分类正确', async () => {
  const { ledger, deps: d } = deps({
    summaries: [
      { id: 'mt', updatedAt: NOW - DAY, origin: 'subagent' },
      { id: 'it', updatedAt: NOW - DAY, origin: 'subagent' },
      { id: 'ab', updatedAt: NOW - DAY, origin: 'subagent' },
    ],
    events: {
      mt: [turnEnd({ kind: 'max-tokens' }, 4)],
      it: [turnEnd({ kind: 'interrupted' }, 4)],
      ab: [turnEnd({ kind: 'aborted', reason: { kind: 'user' } }, 4)],
    },
  })
  const report = await rebuildLedger(d, { windowDays: 7, maxSessions: 200, signal: signal() })
  assert.equal(report.restored, 3)
  const byChild = Object.fromEntries(ledger.list().map(r => [r.childSessionId, r]))
  assert.equal(byChild.mt.reasonCode, 'TRANSIENT_MAX_TOKENS')
  assert.equal(byChild.it.reasonCode, 'TRANSIENT_INTERRUPTED')
  assert.equal(byChild.ab.reasonCode, 'STOPPED_BY_HUMAN')
  assert.equal(byChild.ab.suggestedAction, 'hold')
})

test('S06 幂等：同一失败点重建两次只留一条（I3）', async () => {
  const { ledger, deps: d } = deps({
    summaries: [{ id: 'child-3', updatedAt: NOW - DAY, origin: 'subagent' }],
    events: { 'child-3': [turnEnd({ kind: 'error', error: { code: 'RATE_LIMIT' } }, 8)] },
  })
  const first = await rebuildLedger(d, { windowDays: 7, maxSessions: 200, signal: signal() })
  const second = await rebuildLedger(d, { windowDays: 7, maxSessions: 200, signal: signal() })
  assert.equal(first.restored, 1)
  assert.equal(second.restored, 0)
  assert.equal(second.duplicates, 1)
  assert.equal(ledger.size(), 1)
})

test('S07 主路径为空 → 回退到 sessionQuery.listSessions（按 createdAt 过滤）', async () => {
  const { ledger, deps: d } = deps({
    summaries: [],
    records: [
      { id: 'child-4', createdAt: NOW - 2 * DAY, origin: 'subagent' },
      { id: 'child-old', createdAt: NOW - 30 * DAY, origin: 'subagent' },
    ],
    events: { 'child-4': [turnEnd({ kind: 'error', error: { code: 'SERVER' } }, 2)] },
  })
  const report = await rebuildLedger(d, { windowDays: 7, maxSessions: 200, signal: signal() })
  assert.equal(report.enumeratedBy, 'records')
  assert.equal(report.candidates, 1)
  assert.equal(ledger.list()[0].childSessionId, 'child-4')
})

test('S08 两路都有内容 → 取**并集**（不是二选一，避免被过滤的会话静默丢失）', async () => {
  const { ledger, deps: d } = deps({
    summaries: [{ id: 'a', updatedAt: NOW - DAY, origin: 'subagent' }],
    records: [{ id: 'b', createdAt: NOW - DAY, origin: 'subagent' }],
    events: {
      a: [turnEnd({ kind: 'error', error: { code: 'RATE_LIMIT' } }, 1)],
      b: [turnEnd({ kind: 'error', error: { code: 'SERVER' } }, 1)],
    },
  })
  const report = await rebuildLedger(d, { windowDays: 7, maxSessions: 200, signal: signal() })
  assert.equal(report.enumeratedBy, 'merged')
  assert.equal(report.counts.summaries, 1)
  assert.equal(report.counts.records, 1)
  assert.equal(report.candidates, 2, '两路各自的会话都必须进候选')
  assert.deepEqual(ledger.list().map(r => r.childSessionId).sort(), ['a', 'b'])
})

test('S08b 同一 id 在两路都出现 → 合并成一行（updatedAt 与 createdAt 各归其源）', async () => {
  const { ledger, deps: d } = deps({
    summaries: [{ id: 'same', updatedAt: NOW - DAY, origin: 'subagent' }],
    records: [{ id: 'same', createdAt: NOW - 3 * DAY, origin: 'subagent' }],
    events: { same: [turnEnd({ kind: 'error', error: { code: 'RATE_LIMIT' } }, 4)] },
  })
  const report = await rebuildLedger(d, { windowDays: 7, maxSessions: 200, signal: signal() })
  assert.equal(report.candidates, 1)
  assert.equal(ledger.size(), 1)
  assert.equal(ledger.list()[0].at, NOW - DAY, 'at 优先取 updatedAt（最近活跃时刻）')
})

test('S09 枚举两路都抛错 → not ok 但不崩（report 里 counts=0）', async () => {
  const ledger = createLedger({ now: () => NOW, holdTtlMs: 1_000 })
  const report = await rebuildLedger({
    ledger,
    now: () => NOW,
    async listSummaries() { throw new Error('sessionController 不可用') },
    async listRecords() { throw new Error('sessionQuery 不可用') },
    async observe() { return { events: [] } },
  }, { windowDays: 7, maxSessions: 200, signal: signal() })
  assert.equal(report.enumeratedBy, 'none')
  assert.equal(report.candidates, 0)
  assert.equal(report.restored, 0)
})

test('S10 单会话观察失败 → failed+1，其余照常重建（不整批失败）', async () => {
  const ledger = createLedger({ now: () => NOW, holdTtlMs: 1_000 })
  const report = await rebuildLedger({
    ledger,
    now: () => NOW,
    async listSummaries() {
      return [
        { id: 'bad', updatedAt: NOW - DAY, origin: 'subagent' },
        { id: 'good', updatedAt: NOW - DAY, origin: 'subagent' },
      ]
    },
    async listRecords() { return [] },
    async observe(id) {
      if (id === 'bad') throw new Error('日志损坏')
      return { events: [turnEnd({ kind: 'error', error: { code: 'RATE_LIMIT' } }, 2)] }
    },
  }, { windowDays: 7, maxSessions: 200, signal: signal() })
  assert.equal(report.failed, 1)
  assert.equal(report.restored, 1)
  assert.equal(ledger.size(), 1)
})

test('S11 rebuildMaxSessions 生效（护栏：启动不被大语料拖住）', async () => {
  const summaries = Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, updatedAt: NOW - DAY, origin: 'subagent' }))
  const events = Object.fromEntries(summaries.map(s => [s.id, [turnEnd({ kind: 'error', error: { code: 'RATE_LIMIT' } }, 1)]]))
  const { observed, deps: d } = deps({ summaries, events })
  const report = await rebuildLedger(d, { windowDays: 7, maxSessions: 3, signal: signal() })
  assert.equal(report.candidates, 5)
  assert.equal(report.observed, 3)
  assert.equal(report.truncated, 2)
  assert.equal(observed.length, 3)
})

test('S12 lastTurnEndIn 取**最后一条** turn/end（不是第一条）', () => {
  const facts = lastTurnEndIn('c1', 'p1', [
    turnEnd({ kind: 'error', error: { code: 'RATE_LIMIT' } }, 11),
    turnStart(12),
    turnEnd({ kind: 'max-tokens' }, 13),
  ])
  assert.equal(facts.stopReason, 'max-tokens')
  assert.equal(facts.seq, 13)
  assert.equal(facts.parentSessionId, 'p1')
  assert.equal(lastTurnEndIn('c1', undefined, [turnStart(1)]), undefined)
})

test('S13 无描述符/无事件的会话不重建（不猜一个原因出来）', async () => {
  const { ledger, deps: d } = deps({ summaries: [{ id: 'empty', updatedAt: NOW - DAY, origin: 'subagent' }] })
  const report = await rebuildLedger(d, { windowDays: 7, maxSessions: 200, signal: signal() })
  assert.equal(report.observed, 1)
  assert.equal(report.restored, 0)
  assert.equal(ledger.size(), 0)
})
