#!/usr/bin/env node
import { test } from 'node:test'
import assert from 'node:assert/strict'

const mod = await import('../lib/index.js')
const {
  createHealthProbe, planModelSwitch, rankCandidates, parseRankWeights, parseRouteMap,
  parseModelAllowlist, capabilityOf, costScore, toolScore, reasoningScore, routeKeyOf,
} = mod

function probeWith(table, { ttlMs = 300_000, timeoutMs = 2_000 } = {}) {
  let clock = 1_000_000
  const calls = []
  const probe = createHealthProbe({
    now: () => clock,
    ttlMs,
    timeoutMs,
    async resolve(selection) {
      calls.push(routeKeyOf(selection))
      const hit = table[routeKeyOf(selection)]
      if (hit === undefined) throw Object.assign(new Error('not registered'), { code: 'NO_ADAPTER' })
      return hit
    },
  })
  return { probe, calls, advance: (ms) => { clock += ms }, clock: () => clock }
}

const baseDeps = (probe, extra = {}) => ({
  probe,
  weights: parseRankWeights('context=0.4,tools=0.25,reasoning=0.2,cost=0.15'),
  candidateLimit: 8,
  costTiers: new Map(),
  toolSupport: new Map(),
  ...extra,
})

test('M01 探通 → alive + 带上下文窗与 reasoning 能力', async () => {
  const { probe } = probeWith({ 'p/m1': { contextWindow: 128_000, supportsReasoning: true } })
  const result = await probe.probe({ provider: 'p', model: 'm1' }, new AbortController().signal)
  assert.equal(result.alive, true)
  assert.equal(result.capability.contextWindow, 128_000)
  assert.equal(result.capability.supportsReasoning, true)
  assert.equal(result.cached, false)
})

test('M02 探不通 → alive=false 且带错误码（不抛）', async () => {
  const { probe } = probeWith({})
  const result = await probe.probe({ provider: 'p', model: 'gone' }, new AbortController().signal)
  assert.equal(result.alive, false)
  assert.equal(result.code, 'NO_ADAPTER')
})

test('M03 TTL 缓存：TTL 内不重复探测，过期后重探（P2 = 5 分钟）', async () => {
  const { probe, calls, advance } = probeWith({ 'p/m1': { contextWindow: 1000 } })
  const sel = { provider: 'p', model: 'm1' }
  const signal = new AbortController().signal
  await probe.probe(sel, signal)
  await probe.probe(sel, signal)
  assert.equal(calls.length, 1, 'TTL 内第二次必须命中缓存')
  advance(299_000)
  await probe.probe(sel, signal)
  assert.equal(calls.length, 1, '4分59秒仍在 TTL 内')
  advance(2_000)
  const third = await probe.probe(sel, signal)
  assert.equal(calls.length, 2, '过了 5 分钟必须重探')
  assert.equal(third.cached, false)
})

test('M04 只探候选：planModelSwitch 不会去探候选集之外的路由', async () => {
  const { probe, calls } = probeWith({
    'p/good': { contextWindow: 64_000 },
    'p/other': { contextWindow: 999_999 },
  })
  const plan = await planModelSwitch(
    { candidates: [{ provider: 'p', model: 'good' }], signal: new AbortController().signal },
    baseDeps(probe),
  )
  assert.equal(plan.kind, 'switch')
  assert.deepEqual(calls, ['p/good'], '只应探候选，不得遍历目录')
})

test('M05 探不通的永不选：坏候选被跳过，选到活的那个', async () => {
  const { probe } = probeWith({ 'p/dead': undefined, 'p/alive': { contextWindow: 32_000 } })
  const plan = await planModelSwitch(
    {
      candidates: [{ provider: 'p', model: 'dead' }, { provider: 'p', model: 'alive' }],
      signal: new AbortController().signal,
    },
    baseDeps(probe),
  )
  assert.equal(plan.kind, 'switch')
  assert.equal(plan.target.model, 'alive')
  assert.ok(plan.ranked.every(entry => entry.selection.model !== 'dead'), '死候选不得进排名')
})

test('M06 ROUTE_ALL_DEAD 条件一：候选集为空', async () => {
  const { probe } = probeWith({})
  const plan = await planModelSwitch({ candidates: [], signal: new AbortController().signal }, baseDeps(probe))
  assert.equal(plan.kind, 'dead')
  assert.match(plan.why, /候选集为空/)
})

test('M07 ROUTE_ALL_DEAD 条件二：候选全探不通（附每条探测结论）', async () => {
  const { probe } = probeWith({})
  const plan = await planModelSwitch(
    {
      candidates: [{ provider: 'p', model: 'a' }, { provider: 'p', model: 'b' }],
      signal: new AbortController().signal,
    },
    baseDeps(probe),
  )
  assert.equal(plan.kind, 'dead')
  assert.equal(plan.probed.length, 2)
  assert.ok(plan.probed.every(line => line.includes('dead:NO_ADAPTER')), JSON.stringify(plan.probed))
})

test('M08 当前路由被排除（不选自己）', async () => {
  const { probe } = probeWith({ 'p/cur': { contextWindow: 10 }, 'p/next': { contextWindow: 10 } })
  const plan = await planModelSwitch(
    {
      candidates: [{ provider: 'p', model: 'cur' }, { provider: 'p', model: 'next' }],
      current: { provider: 'p', model: 'cur' },
      signal: new AbortController().signal,
    },
    baseDeps(probe),
  )
  assert.equal(plan.kind, 'switch')
  assert.equal(plan.target.model, 'next')
})

test('M09 排序按上下文窗口优先（权重最高项生效）', () => {
  const ranked = rankCandidates([
    { selection: { provider: 'p', model: 'small' }, capability: { contextWindow: 8_000, supportsTools: 'unknown' } },
    { selection: { provider: 'p', model: 'big' }, capability: { contextWindow: 200_000, supportsTools: 'unknown' } },
  ], parseRankWeights('context=0.4,tools=0.25,reasoning=0.2,cost=0.15'))
  assert.equal(ranked[0].selection.model, 'big')
  assert.ok(ranked[0].score > ranked[1].score)
})

test('M10 成本档位（越小越便宜越高分）能翻盘上下文劣势', () => {
  const deps = {
    costTiers: parseRouteMap('p/cheap=1,p/pricey=3'),
    toolSupport: new Map(),
  }
  const ranked = rankCandidates([
    {
      selection: { provider: 'p', model: 'cheap' },
      capability: capabilityOf({ provider: 'p', model: 'cheap' }, { contextWindow: 20_000 }, deps),
    },
    {
      selection: { provider: 'p', model: 'pricey' },
      capability: capabilityOf({ provider: 'p', model: 'pricey' }, { contextWindow: 24_000 }, deps),
    },
  ], parseRankWeights('context=0.1,tools=0.1,reasoning=0.1,cost=0.7'))
  assert.equal(ranked[0].selection.model, 'cheap', '成本权重压过上下文时，便宜者优先')
})

test('M11 工具能力：未声明 = unknown（0.5 分），不当作不支持（宿主无该元数据）', () => {
  assert.equal(toolScore('declared'), 1)
  assert.equal(toolScore('unknown'), 0.5)
  assert.equal(toolScore('unsupported'), 0)
  assert.equal(toolScore(undefined), 0.5)
})

test('M12 reasoning：明确不支持 = 0 分，未知 = 0.5 分', () => {
  assert.equal(reasoningScore(true), 1)
  assert.equal(reasoningScore(false), 0)
  assert.equal(reasoningScore(undefined), 0.5)
})

test('M13 成本档位映射：1→1 / 2→0.7 / 3→0.4 / 未声明→0.5', () => {
  assert.equal(costScore(1), 1)
  assert.equal(costScore(2), 0.7)
  assert.equal(costScore(3), 0.4)
  assert.equal(costScore(undefined), 0.5)
})

test('M14 配置声明的工具能力覆盖宿主未知值', () => {
  const cap = capabilityOf({ provider: 'p', model: 'm' }, {}, {
    costTiers: new Map(),
    toolSupport: parseRouteMap('p/m=tools'),
  })
  assert.equal(cap.supportsTools, 'declared')
})

test('M15 解析：权重/档位/白名单三个解析器都不抛，脏输入安全忽略', () => {
  assert.deepEqual(parseRankWeights(''), { context: 0.4, tools: 0.25, reasoning: 0.2, cost: 0.15 })
  assert.equal(parseRankWeights('context=abc').context, 0.4, '非法值回落默认')
  assert.equal(parseRankWeights('context=1').context, 1)
  assert.equal(parseRankWeights('bogus=1').context, 0.4)

  const tiers = parseRouteMap('p/m=1, bad, x/y/z=2')
  assert.equal(tiers.get('p/m'), '1')
  assert.equal(tiers.get('x/y/z'), '2', 'lastIndexOf 切分：模型名带斜杠也解析得对')
  assert.equal(tiers.get('bad'), undefined)

  const allow = parseModelAllowlist('p/a, q/b ,oops,')
  assert.deepEqual(allow, [{ provider: 'p', model: 'a' }, { provider: 'q', model: 'b' }])
})

test('M16 candidateLimit 生效（护栏：不把目录全探一遍）', async () => {
  const { probe, calls } = probeWith({ 'p/a': {}, 'p/b': {}, 'p/c': {} })
  await planModelSwitch(
    {
      candidates: [
        { provider: 'p', model: 'a' }, { provider: 'p', model: 'b' }, { provider: 'p', model: 'c' },
      ],
      signal: new AbortController().signal,
    },
    baseDeps(probe, { candidateLimit: 2 }),
  )
  assert.equal(calls.length, 2)
})
