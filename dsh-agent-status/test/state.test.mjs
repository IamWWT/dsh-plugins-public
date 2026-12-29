#!/usr/bin/env node
import assert from 'node:assert/strict'
import { collectSnapshot, createCollector } from '../src/host/state.ts'
import { agentsInTree, sessionRoot } from '../src/client/session-tree.ts'

const now = 1_700_000_000_000

function fakeContext() {
  const agents = [
    { id: 's-root', status: 'running', session: { id: 's-root', header: {} } },
    { id: 's-child', status: 'idle', session: { id: 's-child', header: { origin: 'subagent', parentSession: 's-root' } } },
  ]
  const observed = []
  return {
    observed,
    ctx: {
      get(name) {
        if (name === 'agents') {
          return {
            list: () => agents,
            turnBoundaryOf: (session) => (session?.id === 's-root'
              ? { lastTurn: 2, lastStepBoundary: { kind: 'start' } }
              : undefined),
          }
        }
        if (name === 'subagents') {
          return {
            rootOf: () => agents[0],
            namesOf: (agent) => (agent.id === 's-root' ? { self: 'root' } : { self: 'dev', parent: 'root' }),
          }
        }
        if (name === 'sessionQuery') {
          return {
            observeSession: async (id) => {
              observed.push(id)
              return {
                projections: {
                  values: {
                    subagentTiming: { settledMs: 5_000, active: { since: now - 1_000, through: now }, lastTurnCompleted: true },
                    tokenUsage: { uncachedInputTokens: 10, outputTokens: 20, cacheReadTokens: 3, cacheWriteTokens: 4 },
                    inbox: { 'next-step': [{}, {}] },
                  },
                },
                dispose: () => { observed.push(`dispose:${id}`) },
              }
            },
          }
        }
        return undefined
      },
    },
  }
}

const { ctx, observed } = fakeContext()
const snapshot = await collectSnapshot(ctx, 0, now)

assert.equal(snapshot.ok, true)
assert.equal(snapshot.agents.length, 2, '两个存活 agent 都要出现')

const root = snapshot.agents.find(row => row.name === 'root')
assert.ok(root, '根 agent 必须出现')
assert.equal(root.sessionId, 's-root')
assert.equal(root.status, 'running')
assert.equal(root.turn, 2, '轮次来自 turnBoundaryOf')
assert.equal(root.stepOpen, true, 'step 仍在进行')
assert.equal(root.elapsedMs, 6_000, '已结算 5s + open 轮次 1s')
assert.equal(root.tokens, 37, '四个不重叠桶相加')
assert.equal(root.pending, 2)

const child = snapshot.agents.find(row => row.name === 'dev')
assert.ok(child, '子 agent 必须出现')
assert.equal(child.parentSessionId, 's-root', '父子关系来自会话头')
assert.equal(child.rootSessionId, 's-root')
assert.equal(child.status, 'idle')
assert.equal(child.turn, undefined, '没有轮次时不能补 0')
assert.equal(child.completed, true)

assert.deepEqual(observed.filter(item => String(item).startsWith('dispose:')).length, 2, '两个观测都要释放')
assert.equal(snapshot.agents[0].status, 'running', '运行中的排前面')

const collector = createCollector(ctx, 500)
const first = await collector.snapshot()
assert.equal(first.openRequestedAt, 0)
const cached = await collector.snapshot()
assert.equal(cached.at, first.at, 'TTL 内应复用同一份采集')
const requested = collector.requestOpen()
const afterRequest = await collector.snapshot()
assert.equal(afterRequest.at, first.at, '哨兵不触发重新采集')
assert.equal(afterRequest.openRequestedAt, requested, '哨兵必须实时反映，否则面板要等下一轮才掀开')

await assert.rejects(
  () => collectSnapshot({ get: () => undefined }, 0, now),
  /agents 服务/,
  '缺 agents 服务要显式失败',
)

console.log('[test] state：采集字段、缺失语义、TTL 与哨兵全部通过')

const resident = [
  ...ctx.get('agents').list(),
  { session: { id: 'grand', header: { origin:'subagent', parentSession:'s-child' } } },
  { session: { id: 's-other', header: {} }, status: 'running' },
  { session: { id: 'side', header: { origin:'side', parentSession:'s-root' } } },
  { session: { id: 'rewind', header: { origin:'rewind', parentSession:'s-root' } } },
  { session: { id: 'orphan', header: { origin:'subagent', parentSession:'cold-parent' } } },
]
const multi = await collectSnapshot({ get(key) {
  if (key === 'agents') return {list: () => resident}
  if (key === 'subagents') return {
    rootOf(agent) { return agent.session.header.origin === 'subagent' ? resident[0] : agent },
    namesOf() { return { self: 'lead' } },
  }
} }, 0)
const live = new Map(multi.agents.map(row => [row.sessionId, row]))
const inPanel = (id, summaries = {}) =>
  agentsInTree(live, sessionRoot(id, live, summaries)).map(row => row.sessionId).sort()
assert.equal(multi.agents.length, 7, '全局快照没有被当前面板过滤')
const family = ['grand', 'orphan', 's-child', 's-root']
for (const id of family) assert.deepEqual(inPanel(id), family)
for (const id of ['s-other', 'side', 'rewind']) {
  assert.equal(live.get(id).parentSessionId, undefined)
  assert.deepEqual(inPanel(id), [id])
}
assert.deepEqual(inPanel('cold', {
  cold: {origin:'subagent', parentId:'cold-parent'},
  'cold-parent': {origin:'subagent', parentId:'s-root'},
}), family)
assert.deepEqual(inPanel('unknown'), [])
assert.deepEqual(inPanel(''), [])
assert.deepEqual(inPanel('x', {x:{origin:'subagent',parentId:'y'},y:{origin:'subagent',parentId:'x'}}), [])
assert.deepEqual(inPanel('fork', {fork:{origin:'side',parentId:'s-root'}}), [])
console.log('[test] scope：同树主子孙、跨树隔离、冷会话、侧聊、回退与循环全部通过')
