#!/usr/bin/env node
import assert from 'node:assert/strict'
import { activeAgentsInTree, activityItemsOf, observeRunningAgents, registerRunningAgents } from '../src/client/activity.ts'

const at = 1_700_000_000_000

const row = (sessionId, extra = {}) => ({ sessionId, name: sessionId, status: 'running', ...extra })

const resident = [
  row('s-root'),
  row('s-child', { parentSessionId: 's-root', rootSessionId: 's-root' }),
  row('s-grand', { parentSessionId: 's-child', rootSessionId: 's-root', status: 'idle' }),
  row('s-other'),
  row('s-side', { status: 'idle' }),
]

const active = activeAgentsInTree(resident, 's-root', undefined, undefined)
assert.deepEqual(active.map(({ row: r, status }) => [r.sessionId, status]), [['s-root', 'running'], ['s-child', 'running']])

assert.deepEqual(activeAgentsInTree(resident, 's-child', undefined, undefined).map(({ row: r }) => r.sessionId), ['s-root', 's-child'])

assert.deepEqual(activeAgentsInTree(resident, 's-other', undefined, undefined).map(({ row: r }) => r.sessionId), ['s-other'])

const statuses = new Map([
  ['s-root', { running: false }],
  ['s-child', { running: false, pendingInteraction: { key: 'k', kind: 'approval', sessionId: 's-child' } }],
])
const paused = activeAgentsInTree(resident, 's-root', undefined, statuses)
assert.deepEqual(paused.map(({ row: r, status }) => [r.sessionId, status]), [['s-child', 'attention']])
const items = activityItemsOf(paused, at)
assert.equal(items.length, 1)
assert.equal(items[0].status, 'attention', '有等答复的行时整条记 attention')
assert.equal(items[0].text, '1 个 Agent 运行中')
assert.equal(items[0].time, at)

assert.deepEqual(activityItemsOf([], at), [])

const live = { agents: resident, at }
const list = { byId: {} }
const sources = {
  live: { getSnapshot: () => live, subscribe: () => () => undefined },
  sessions: { getSnapshot: () => list, subscribe: () => () => undefined },
  statuses: undefined,
}
const observed = observeRunningAgents(sources, 's-root')
const first = observed.getSnapshot()
assert.equal(first.length, 1)
assert.equal(first[0].text, '2 个 Agent 运行中')
assert.equal(observed.getSnapshot(), first, '来源未变必须返回同一数组')
const empty = observeRunningAgents({ ...sources, live: { getSnapshot: () => undefined, subscribe: () => () => undefined } }, 's-root')
assert.deepEqual(empty.getSnapshot(), [], '宿主还没给快照时活动为空，不画计数')

const registered = []
const effects = []
const injected = []
const ctx = {
  inject(names, setup) {
    injected.push(names)
    setup({
      sessionPanelActivities: { register: (activity) => { registered.push(activity); return () => undefined } },
      effect: (setupFn) => { effects.push(setupFn) },
    })
  },
}
assert.equal(registerRunningAgents(ctx, sources), true)
assert.deepEqual(injected, [['sessionPanelActivities']])
assert.equal(effects.length, 1, '注册必须挂在 effect 上，插件卸载时才能摘掉')
assert.equal(registered.length, 0, 'effect 建立前不注册')
effects[0]()
assert.equal(registered.length, 1)
assert.equal(registered[0].id, 'agent-overview.running')
assert.equal(registered[0].order, 50)
assert.equal(registered[0].title(), 'Agent 运行中')
assert.equal(registered[0].observe('s-root').getSnapshot()[0].text, '2 个 Agent 运行中')
assert.equal(registerRunningAgents({ inject: undefined }, sources), false, '宿主不支持 ctx.inject 时返回 false，不抛')

console.log('[test] activity：主树筛选、空活动、快照身份与注册接线全部通过')
