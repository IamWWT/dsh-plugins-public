#!/usr/bin/env node
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { createLedger, dedupeKeyOf } = await import('../lib/index.js')

const rec = (over = {}) => ({
  version: 1,
  dedupeKey: dedupeKeyOf('child-1', 'sig-1', 7),
  childSessionId: 'child-1',
  parentSessionId: 'parent-1',
  at: 1_000,
  stopReason: 'error',
  failureSig: 'sig-1',
  class: 'transient-rate',
  reasonCode: 'TRANSIENT_RATE',
  suggestedAction: 'continue',
  notified: 0,
  attempts: 0,
  state: 'pending',
  ...over,
})

function ledgerAt(clockRef, extra = {}) {
  return createLedger({ now: () => clockRef.value, holdTtlMs: 21_600_000, ...extra })
}

test('L01 upsert 幂等：同一 dedupeKey 第二次不新建、不覆盖（I3）', () => {
  const clock = { value: 1_000 }
  const ledger = ledgerAt(clock)
  const first = ledger.upsert(rec())
  assert.equal(first.created, true)
  const second = ledger.upsert(rec({ state: 'settled', notified: 9 }))
  assert.equal(second.created, false)
  assert.equal(second.record.state, 'pending', '已存在时不得被后来的写入覆盖')
  assert.equal(ledger.size(), 1)
})

test('L02 不同 seq / 不同签名 → 不同记录（同一子会话可有多条失败）', () => {
  const clock = { value: 1_000 }
  const ledger = ledgerAt(clock)
  ledger.upsert(rec())
  ledger.upsert(rec({ dedupeKey: dedupeKeyOf('child-1', 'sig-1', 9) }))
  ledger.upsert(rec({ dedupeKey: dedupeKeyOf('child-1', 'sig-2', 7), failureSig: 'sig-2' }))
  assert.equal(ledger.size(), 3)
})

test('L03 noteAttempt 在投递前 +1（R2）', () => {
  const clock = { value: 1_000 }
  const ledger = ledgerAt(clock)
  const { record } = ledger.upsert(rec())
  assert.equal(ledger.noteAttempt(record.dedupeKey).attempts, 1)
  assert.equal(ledger.noteAttempt(record.dedupeKey).attempts, 2)
})

test('L04 noteNotified 与 setState 独立推进', () => {
  const clock = { value: 1_000 }
  const ledger = ledgerAt(clock)
  const { record } = ledger.upsert(rec())
  ledger.noteNotified(record.dedupeKey)
  const after = ledger.setState(record.dedupeKey, 'notified')
  assert.equal(after.notified, 1)
  assert.equal(after.state, 'notified')
})

test('L05 hold 抑制窗口：窗口内 isHeld=true，过期后 false（TTL 来自配置）', () => {
  const clock = { value: 1_000 }
  const ledger = createLedger({ now: () => clock.value, holdTtlMs: () => 60_000 })
  const { record } = ledger.upsert(rec())
  ledger.hold(record.dedupeKey)
  assert.equal(ledger.isHeld(record.dedupeKey), true)
  clock.value += 59_999
  assert.equal(ledger.isHeld(record.dedupeKey), true)
  clock.value += 2
  assert.equal(ledger.isHeld(record.dedupeKey), false, '过期后必须能再投')
})

test('L06 hold 时长实时读配置：新 hold 用新 TTL，已存在的 holdUntil 不回溯改写', () => {
  const clock = { value: 1_000 }
  let ttl = 60_000
  const ledger = createLedger({ now: () => clock.value, holdTtlMs: () => ttl })
  const a = ledger.upsert(rec({ dedupeKey: 'a' })).record
  ledger.hold(a.dedupeKey)
  assert.equal(ledger.get('a').holdUntil, 61_000)
  ttl = 1_000
  clock.value += 2_000
  assert.equal(ledger.isHeld(a.dedupeKey), true, '旧 hold 保持原到期点')
  const b = ledger.upsert(rec({ dedupeKey: 'b' })).record
  ledger.hold(b.dedupeKey)
  assert.equal(ledger.get('b').holdUntil, clock.value + 1_000, '新 hold 读的是改后的配置')
})

test('L07 连续失败计数：同签名累加，换签名重计，reset 清零', () => {
  const clock = { value: 1_000 }
  const ledger = ledgerAt(clock)
  assert.equal(ledger.noteFailure('child-1', 'sig-1'), 1)
  assert.equal(ledger.noteFailure('child-1', 'sig-1'), 2)
  assert.equal(ledger.noteFailure('child-1', 'sig-1'), 3)
  assert.equal(ledger.streakOf('child-1'), 3)
  assert.equal(ledger.noteFailure('child-1', 'sig-2'), 1, '换原因 = 换一类问题，重新计数')
  ledger.resetStreak('child-1')
  assert.equal(ledger.streakOf('child-1'), 0)
})

test('L08 singleFlight：同 key 并发共用一个 Promise（封住并发双击）', async () => {
  const clock = { value: 1_000 }
  const ledger = ledgerAt(clock)
  let runs = 0
  const work = async () => {
    runs += 1
    await new Promise(resolve => setTimeout(resolve, 5))
    return 'done'
  }
  const [a, b, c] = await Promise.all([
    ledger.singleFlight('k', work),
    ledger.singleFlight('k', work),
    ledger.singleFlight('k', work),
  ])
  assert.equal(runs, 1, '工作体只能跑一次')
  assert.deepEqual([a, b, c], ['done', 'done', 'done'])
  assert.equal(ledger.inFlight('k'), false, '结束后必须出表')
})

test('L09 singleFlight 失败后也要出表（否则这个失败点永远投不出去）', async () => {
  const clock = { value: 1_000 }
  const ledger = ledgerAt(clock)
  await assert.rejects(ledger.singleFlight('k', async () => { throw new Error('boom') }))
  assert.equal(ledger.inFlight('k'), false)
})

test('L10 每树并发上限：enterTree 到上限后拒绝，leaveTree 归还', () => {
  const clock = { value: 1_000 }
  const ledger = ledgerAt(clock)
  assert.equal(ledger.enterTree('root', 2), true)
  assert.equal(ledger.enterTree('root', 2), true)
  assert.equal(ledger.enterTree('root', 2), false, '第三枚必须被拒（护栏三）')
  assert.equal(ledger.treeCount('root'), 2)
  ledger.leaveTree('root')
  assert.equal(ledger.enterTree('root', 2), true)
  ledger.leaveTree('root')
  ledger.leaveTree('root')
  ledger.leaveTree('root')
  assert.equal(ledger.treeCount('root'), 0, '多还不会变负')
})

test('L11 list 过滤：按父/子/状态；结果按时间升序', () => {
  const clock = { value: 1_000 }
  const ledger = ledgerAt(clock)
  ledger.upsert(rec({ dedupeKey: 'a', at: 2_000, parentSessionId: 'p1' }))
  ledger.upsert(rec({ dedupeKey: 'b', at: 1_000, parentSessionId: 'p2' }))
  ledger.upsert(rec({ dedupeKey: 'c', at: 3_000, parentSessionId: 'p1', childSessionId: 'child-9' }))
  assert.deepEqual(ledger.list({ parentSessionId: 'p1' }).map(r => r.dedupeKey), ['a', 'c'])
  assert.deepEqual(ledger.list({ childSessionId: 'child-9' }).map(r => r.dedupeKey), ['c'])
  assert.deepEqual(ledger.list().map(r => r.dedupeKey), ['b', 'a', 'c'])
})

test('L12 allowNew 写原因码（P4 的台账侧）', () => {
  const clock = { value: 1_000 }
  const ledger = ledgerAt(clock)
  const { record } = ledger.upsert(rec())
  const next = ledger.allowNew(record.dedupeKey, 'TURN_BUDGET_EXCEEDED')
  assert.equal(next.state, 'new-allowed')
  assert.equal(next.newReason, 'TURN_BUDGET_EXCEEDED')
})

test('L13 记录上限淘汰：先淘汰非 pending，pending 最后才丢', () => {
  const clock = { value: 1_000 }
  const ledger = createLedger({ now: () => clock.value, holdTtlMs: 1_000, maxRecords: 2 })
  ledger.upsert(rec({ dedupeKey: 'old-pending', at: 1 }))
  ledger.upsert(rec({ dedupeKey: 'old-settled', at: 2, state: 'settled' }))
  ledger.upsert(rec({ dedupeKey: 'new', at: 3 }))
  const keys = ledger.list().map(r => r.dedupeKey)
  assert.ok(keys.includes('old-pending'), 'pending 不能被优先淘汰')
  assert.ok(keys.includes('new'))
  assert.equal(ledger.size(), 2)
})

test('L14 纯内存：台账不写盘（导出面无 fs 依赖、无落盘 API）', () => {
  const clock = { value: 1_000 }
  const ledger = ledgerAt(clock)
  for (const key of ['save', 'load', 'persist', 'flush', 'write']) {
    assert.equal(typeof ledger[key], 'undefined', `台账不该有 ${key}()（P6：只留内存）`)
  }
  assert.deepEqual(Object.keys(ledger).sort(), [
    'allowNew', 'clear', 'enterTree', 'get', 'hold', 'inFlight', 'isHeld', 'leaveTree',
    'list', 'noteAttempt', 'noteFailure', 'noteNotified', 'resetStreak', 'setState',
    'singleFlight', 'size', 'streakOf', 'treeCount', 'upsert',
  ])
})
