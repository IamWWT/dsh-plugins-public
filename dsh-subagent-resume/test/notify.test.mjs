#!/usr/bin/env node
import { test } from 'node:test'
import assert from 'node:assert/strict'

const mod = await import('../lib/index.js')
const { formatNotice, formatNoticeLine, assertNoticeFormat, NOTICE_PREFIX, NOTICE_LINE_PATTERN, NEW_REASON_CODES } = mod

function record(patch = {}) {
  return {
    version: 1,
    dedupeKey: 'child-1|RATE_LIMIT|error|-|9',
    childSessionId: 'child-1',
    parentSessionId: 'parent-1',
    at: Date.UTC(2026, 11, 6, 4, 0, 0),
    stopReason: 'error',
    errorCode: 'RATE_LIMIT',
    failureSig: 'RATE_LIMIT|error|too many',
    class: 'transient-rate',
    reasonCode: 'TRANSIENT_RATE',
    suggestedAction: 'continue',
    notified: 0,
    attempts: 0,
    state: 'pending',
    agentName: 'worker-a',
    lastTurnEndSeq: 9,
    source: 'event',
    ...patch,
  }
}

test('N01 首行字段顺序固定且可被判据 D 的正则匹配', () => {
  const text = formatNotice(record())
  const first = text.split('\n', 1)[0]
  assert.ok(first.startsWith(NOTICE_PREFIX), '首行必须以前缀开头')
  assert.match(first, NOTICE_LINE_PATTERN)
  assert.equal(
    first,
    '【子代理续跑】 child=child-1 name=worker-a class=transient-rate code=TRANSIENT_RATE action=continue err=RATE_LIMIT at=2026-12-06T04:00:00.000Z',
  )
})

test('N02 err 缺省写 none（不是空串、不是 undefined）', () => {
  const text = formatNotice(record({ errorCode: undefined }))
  assert.match(text, / err=none /)
})

test('N03 名字缺省写 -（注入文本不允许出现 undefined）', () => {
  const text = formatNotice(record({ agentName: undefined }))
  assert.match(text.split('\n')[0], / name=- /)
})

test('N04 action=new-allowed 必须带 new-reason，且在白名单内（P4）', () => {
  const text = formatNotice(record({ suggestedAction: 'new-allowed', reasonCode: 'NOT_RESUMABLE' }), {
    newReason: 'NOT_RESUMABLE',
  })
  const first = text.split('\n')[0]
  assert.match(first, / new-reason=NOT_RESUMABLE$/)
  const check = assertNoticeFormat(text)
  assert.equal(check.ok, true, check.problems.join('；'))
  assert.equal(check.hasNewReason, true)
  assert.equal(check.action, 'new-allowed')
})

test('N05 action=new-allowed 若没给合法 newReason，输出仍必须带白名单内的码（不产出违规文本）', () => {
  for (const given of [undefined, 'TERMINAL_QUOTA']) {
    const text = formatNotice(record({ suggestedAction: 'new-allowed' }), given === undefined ? {} : { newReason: given })
    const check = assertNoticeFormat(text)
    assert.equal(check.ok, true, `given=${String(given)}: ${check.problems.join('；')}`)
    const code = / new-reason=(\S+)/.exec(text.split('\n')[0])?.[1]
    assert.ok(NEW_REASON_CODES.includes(code), `new-reason=${code} 必须落在白名单`)
  }
})

test('N06 反证：删掉 err= 字段后，契约断言必须失败', () => {
  const text = formatNotice(record())
  const broken = text.replace(/ err=RATE_LIMIT/, '')
  const check = assertNoticeFormat(broken)
  assert.equal(check.ok, false, '删字段后不该通过')
  assert.ok(check.problems.length > 0)
})

test('N07 反证：改坏 action 枚举后，契约断言必须失败', () => {
  const text = formatNotice(record())
  const broken = text.replace('action=continue', 'action=whatever')
  assert.equal(assertNoticeFormat(broken).ok, false)
})

test('N08 反证：new-allowed 缺 new-reason 时，契约断言必须失败', () => {
  const line = formatNoticeLine({
    child: 'c1', name: '-', class: 'not-resumable', code: 'NOT_RESUMABLE',
    action: 'new-allowed', err: 'none', at: '2026-12-06T00:00:00.000Z',
  }).replace(' new-reason=NOT_RESUMABLE', '')
  const check = assertNoticeFormat(line)
  assert.equal(check.ok, false)
  assert.ok(check.problems.some(p => p.includes('new-reason')))
})

test('N09 后续行是人话指引（三种 action 各自不同），且不影响首行判据', () => {
  const cont = formatNotice(record(), { resumePrompt: '接着做' })
  const newo = formatNotice(record({ suggestedAction: 'new-allowed' }), { newReason: 'TURN_BUDGET_EXCEEDED' })
  const esc = formatNotice(record({ suggestedAction: 'escalate' }))
  assert.match(cont, /send_message\(\{agent:"worker-a"/)
  assert.match(newo, /允许新开的前提：TURN_BUDGET_EXCEEDED/)
  assert.match(esc, /需要人工/)
  for (const text of [cont, newo, esc]) assert.equal(assertNoticeFormat(text).ok, true)
})

test('N10 hold 不进注入文本（那是「什么都不做」，别拿它污染 action 枚举）', () => {
  const text = formatNotice(record({ suggestedAction: 'hold' }))
  assert.match(text.split('\n')[0], / action=escalate /, 'hold 归一到 escalate（文本里只允许四种动作）')
})
