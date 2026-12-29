#!/usr/bin/env node
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { registerSubagentResume, resolveSettings, DEFAULTS, assertNoticeFormat, NOTICE_PREFIX } = await import('../lib/index.js')

function assertBound(name, self, owner) {
  if (self !== owner) {
    throw new TypeError(`this.requireManager is not a function（${name} 被解构成裸函数调用）`)
  }
}

function makeHarness({ settings = {}, modelInfo = {}, sendFails = undefined, selectFails = undefined, liveChild = undefined } = {}) {
  const calls = { prompt: [], sendMessage: [], selectModel: [], listModels: [], listProviders: 0, observe: [], listSessions: 0, order: [] }
  const raw = Object.fromEntries(Object.entries({ ...DEFAULTS, ...settings }).map(([k, v]) => [k, { get: () => v }]))
  const readSettings = () => resolveSettings(raw)

  const subagents = {
    async sendMessage(sender, targetId, content, options) {
      assertBound('sendMessage', this, subagents)
      calls.order.push('sendMessage')
      calls.sendMessage.push({ sender, targetId, text: content[0].text, signal: Boolean(options?.signal) })
      if (sendFails !== undefined) throw Object.assign(new Error(sendFails.message), { code: sendFails.code })
      return 'msg-1'
    },
    async selectModel(childId, selection, authority, signal) {
      assertBound('selectModel', this, subagents)
      calls.selectModel.push({ childId, selection, authority, signal: Boolean(signal) })
      if (selectFails !== undefined) throw Object.assign(new Error(selectFails.message), { code: selectFails.code })
      return selection
    },
    async listDescendants() { return [] },
    rootOf(caller) { return { id: 'root-agent' } },
  }

  const agents = {
    get(sessionId) {
      assertBound('agents.get', this, agents)
      if (sessionId === 'parent-1') return { id: sessionId, session: { id: sessionId } }
      if (liveChild !== undefined && sessionId === liveChild.id) return liveChild
      return undefined
    },
  }

  const services = {
    subagents,
    agents,
    sessionController: {
      async prompt(request, signal) {
        calls.prompt.push({ request, signal: Boolean(signal) })
        return { ok: true }
      },
      async list() { return { items: [] } },
    },
    sessionQuery: {
      async listSessions() { calls.listSessions += 1; return [] },
      async observeSession(id) { calls.observe.push(id); return { events: [] } },
    },
    llm: {
      listProviders() { calls.listProviders += 1; return [{ id: 'prov' }] },
      async listModels(provider) {
        calls.listModels.push(provider)
        return [{ provider, id: 'model-a' }, { provider, id: 'model-b' }]
      },
      async resolveModelInfo(provider, model) {
        const hit = modelInfo[`${provider}/${model}`]
        if (hit === undefined) throw Object.assign(new Error('不认这条路由'), { code: 'NO_ADAPTER' })
        return hit
      },
    },
  }

  const listeners = []
  const registered = []
  const ctx = {
    on(name, fn) { listeners.push({ name, fn }); return () => {} },
    inject(_deps, cb) { cb(services) },
    effect(fn) { fn(); return () => {} },
    get() { return undefined },
    tools: { register(tool) { registered.push(tool); return () => {} } },
  }
  const result = registerSubagentResume(ctx, readSettings, '0.1.0-test')
  return { ctx, result, calls, listeners, registered, readSettings }
}

const childSession = (id = 'child-1', parent = 'parent-1') => ({
  id,
  header: { id, origin: 'subagent', parentSession: parent },
})

const turnEnd = (reason, seq = 9) => ({ type: 'turn/end', seq, data: { turn: 1, reason } })
const transientEvent = () => turnEnd({ kind: 'error', error: { message: 'Concurrency limit exceeded for user, please retry later', code: 'PI_AI_ERROR' } })

test('I5 / 判据 F：autoResume=false 时零动作（不 selectModel、不 sendMessage，只注入提示）', async () => {
  const h = makeHarness({ settings: { autoResume: false } })
  await h.result.handleEvent(childSession(), transientEvent())
  assert.equal(h.calls.selectModel.length, 0, 'autoResume=false 绝不能换模型')
  assert.equal(h.calls.sendMessage.length, 0, 'autoResume=false 绝不能投递续跑')
  assert.equal(h.calls.prompt.length, 1, '必须有一条注入父会话的提示（不能静默）')
  const text = h.calls.prompt[0].request.content[0].text
  const check = assertNoticeFormat(text)
  assert.equal(check.ok, true, check.problems.join('；'))
  assert.equal(check.code, 'TRANSIENT_CONCURRENCY')
  assert.equal(h.calls.prompt[0].request.mode, 'queue', '只投顶层的 queue 通道')
  assert.equal(h.calls.prompt[0].request.sessionId, 'parent-1')
})

test('P1：瞬态失败 + autoResume=true → 恰好投递一次，台账 state=resumed，子会话 id 不变（I1）', async () => {
  const h = makeHarness()
  await h.result.handleEvent(childSession(), transientEvent())
  assert.equal(h.calls.sendMessage.length, 1)
  assert.equal(h.calls.sendMessage[0].targetId, 'child-1', 'I1：续跑投给**同一个** child session')
  assert.equal(h.calls.selectModel.length, 0, '瞬态类不该换路由')
  const records = h.result.ledger.list()
  assert.equal(records.length, 1)
  assert.equal(records[0].state, 'resumed')
  assert.equal(records[0].attempts, 1)
})

test('P1 边界：非瞬态类（配额）不自动续，只提示', async () => {
  const h = makeHarness()
  await h.result.handleEvent(childSession(), turnEnd({ kind: 'error', error: { code: 'QUOTA', message: 'no credits' } }))
  assert.equal(h.calls.sendMessage.length, 0)
  assert.equal(h.calls.prompt.length, 1)
  assert.match(h.calls.prompt[0].request.content[0].text, / code=TERMINAL_QUOTA /)
})

test('P1 边界：aborted（人主动停）不自动续', async () => {
  const h = makeHarness()
  await h.result.handleEvent(childSession(), turnEnd({ kind: 'aborted', reason: { kind: 'user' } }))
  assert.equal(h.calls.sendMessage.length, 0)
  assert.match(h.calls.prompt[0].request.content[0].text, / code=STOPPED_BY_HUMAN /)
})

test('I3：同一失败点重复事件只处理一次（第二次是 dedupe-skip）', async () => {
  const h = makeHarness({ settings: { autoResume: false } })
  await h.result.handleEvent(childSession(), transientEvent())
  await h.result.handleEvent(childSession(), transientEvent())
  assert.equal(h.calls.prompt.length, 1, '同一 dedupeKey 只注入一次')
  assert.equal(h.result.ledger.size(), 1)
})

test('§8.1-1：顶层会话（origin 不是 subagent）完全不管', async () => {
  const h = makeHarness()
  await h.result.handleEvent({ id: 'top', header: { id: 'top' } }, transientEvent())
  assert.equal(h.calls.prompt.length, 0)
  assert.equal(h.calls.sendMessage.length, 0)
  assert.equal(h.result.ledger.size(), 0)
})

test('正常收尾清零连续失败计数（有进展就该重新允许续跑）', async () => {
  const h = makeHarness({ settings: { autoResume: false } })
  h.result.ledger.noteFailure('child-1', 'sig')
  h.result.ledger.noteFailure('child-1', 'sig')
  assert.equal(h.result.ledger.streakOf('child-1'), 2)
  await h.result.handleEvent(childSession(), turnEnd({ kind: 'completed' }))
  assert.equal(h.result.ledger.streakOf('child-1'), 0)
})

test('父离线 → 只记台账、不投递、不崩（P6 的重建就是为了这种场景）', async () => {
  const h = makeHarness()
  await h.result.handleEvent(childSession('child-1', 'parent-gone'), transientEvent())
  assert.equal(h.calls.sendMessage.length, 0)
  assert.equal(h.calls.prompt.length, 0)
  assert.equal(h.result.ledger.list()[0].state, 'pending')
})

test('每树并发上限：投递中占位，超限直接 hold（不排队占位）', async () => {
  const h = makeHarness({ settings: { perTreeConcurrency: 1 } })
  h.result.ledger.enterTree('root-agent', 1)
  await h.result.handleEvent(childSession(), transientEvent())
  assert.equal(h.calls.sendMessage.length, 0, '名额满时不该投递')
  const record = h.result.ledger.list()[0]
  assert.ok(record.holdUntil !== undefined, '应被 hold 住等名额')
})

test('P2：路由不可用 → 先 selectModel（ancestor 授权）再投递', async () => {
  const h = makeHarness({
    modelInfo: { 'prov/model-a': { context: { contextWindow: 128_000 }, reasoning: {} }, 'prov/model-b': { context: { contextWindow: 8_000 } } },
  })
  await h.result.handleEvent(
    childSession(),
    turnEnd({ kind: 'error', error: { code: 'MODEL_UNSUPPORTED', message: 'route gone' } }),
  )
  assert.equal(h.calls.selectModel.length, 1, '路由不可用必须先换模型')
  assert.equal(h.calls.selectModel[0].authority.kind, 'ancestor', '必须用 ancestor 授权，不冒充 user')
  assert.equal(h.calls.selectModel[0].childId, 'child-1', '只改这个子会话')
  assert.equal(h.calls.selectModel[0].selection.model, 'model-a', '按能力排序应选上下文窗口更大的')
  assert.equal(h.calls.sendMessage.length, 1, '换完模型再投递')
})

test('P2：候选全探不通 → ROUTE_ALL_DEAD，升级人工且不投递', async () => {
  const h = makeHarness({ modelInfo: {} })
  await h.result.handleEvent(
    childSession(),
    turnEnd({ kind: 'error', error: { code: 'UNKNOWN_MODEL', message: 'gone' } }),
  )
  assert.equal(h.calls.sendMessage.length, 0)
  assert.equal(h.calls.selectModel.length, 0)
  assert.equal(h.calls.prompt.length, 1)
  assert.match(h.calls.prompt[0].request.content[0].text, / action=escalate /)
})

test('P2：autoSwitchModel=false 时路由不可用只提示（不换不投）', async () => {
  const h = makeHarness({ settings: { autoSwitchModel: false } })
  await h.result.handleEvent(
    childSession(),
    turnEnd({ kind: 'error', error: { code: 'MODEL_UNSUPPORTED' } }),
  )
  assert.equal(h.calls.selectModel.length, 0)
  assert.equal(h.calls.sendMessage.length, 0)
  assert.match(h.calls.prompt[0].request.content[0].text, / action=switch-model /)
})

test('P3：连续失败到上限 → 允许新开，注入文本带 new-reason（P4）', async () => {
  const h = makeHarness({ settings: { autoResume: false, sameFailureLimit: 5 } })
  for (let i = 0; i < 5; i += 1) h.result.ledger.noteFailure('child-1', 'PI_AI_ERROR|error|concurrency limit exceeded for user, please retry later')
  await h.result.handleEvent(childSession(), transientEvent())
  const text = h.calls.prompt[0].request.content[0].text
  assert.match(text.split('\n')[0], / action=new-allowed /)
  assert.match(text.split('\n')[0], / new-reason=TURN_BUDGET_EXCEEDED( |$)/)
  assert.equal(assertNoticeFormat(text).ok, true)
  assert.equal(h.calls.sendMessage.length, 0, '到上限后不该再续')
})

test('修 1：投递前必须先等子会话回合收敛（还在场的 idle 子 Agent → 等 whenIdle 再投）', async () => {
  const order = []
  const liveChild = {
    id: 'child-1',
    async whenIdle() {
      order.push('whenIdle')
      await new Promise(resolve => setTimeout(resolve, 10))
      order.push('idle')
    },
  }
  const h = makeHarness({ liveChild })
  await h.result.handleEvent(childSession(), transientEvent())
  assert.deepEqual(order, ['whenIdle', 'idle'])
  assert.equal(h.calls.sendMessage.length, 1)
  assert.equal(h.calls.order[0], 'sendMessage')
})

test('修 1：子会话已不在场（cold）→ 不等，直接投（冷恢复会起新回合）', async () => {
  const h = makeHarness()
  await h.result.handleEvent(childSession(), transientEvent())
  assert.equal(h.calls.sendMessage.length, 1, '没有活子 Agent 时不该等也不该卡住')
})

test('修 1：whenIdle 抛错/拒绝不当成失败（照投，由上游在下一步边界消费）', async () => {
  const liveChild = { id: 'child-1', async whenIdle() { throw new Error('driver gone') } }
  const h = makeHarness({ liveChild })
  await h.result.handleEvent(childSession(), transientEvent())
  assert.equal(h.calls.sendMessage.length, 1)
  assert.equal(h.result.ledger.list()[0].state, 'resumed')
})

test('修 1：settleWaitMs=0（回滚通道）不等长回合，照投', async () => {
  const liveChild = { id: 'child-1', whenIdle: () => new Promise(() => undefined) }
  const h = makeHarness({ liveChild, settings: { settleWaitMs: 0 } })
  await h.result.handleEvent(childSession(), transientEvent())
  assert.equal(h.calls.sendMessage.length, 1, 'settleWaitMs=0 时不该被 whenIdle 拖住')
})

test('修 1：Agent 面没有 whenIdle（宿主形态变了）→ 不等，照投', async () => {
  const h = makeHarness({ liveChild: { id: 'child-1' } })
  await h.result.handleEvent(childSession(), transientEvent())
  assert.equal(h.calls.sendMessage.length, 1)
  assert.equal(h.result.ledger.list()[0].state, 'resumed')
})

test('修 3：不预置计数，连续 6 次失败也会在第 6 次允许新开（streak 先于投递计数）', async () => {
  const h = makeHarness({ settings: { sameFailureLimit: 5 } })
  const seen = []
  for (let seq = 10; seq < 16; seq += 1) {
    await h.result.handleEvent(childSession(), turnEnd(
      { kind: 'error', error: { message: 'Concurrency limit exceeded for user, please retry later', code: 'PI_AI_ERROR' } },
      seq,
    ))
    seen.push({ seq, streak: h.result.ledger.streakOf('child-1'), deliveries: h.calls.sendMessage.length })
  }
  assert.deepEqual(seen.slice(0, 5).map(row => row.streak), [1, 2, 3, 4, 5])
  assert.deepEqual(seen.slice(0, 5).map(row => row.deliveries), [1, 2, 3, 4, 5])
  assert.equal(seen[5].streak, 5, '允许新开那一次不该再把计数刷成 6')
  assert.equal(seen[5].deliveries, 5, '到上限后不该再投递')
  const text = h.calls.prompt.at(-1).request.content[0].text
  assert.match(text, /action=new-allowed/)
  assert.match(text, /new-reason=TURN_BUDGET_EXCEEDED/)
  assert.equal(assertNoticeFormat(text).ok, true)
})

test('修 3：投递失败也不重复计数（一次失败事件只记一次）', async () => {
  const h = makeHarness({ sendFails: { code: 'CONTINUATION_UNAVAILABLE', message: 'tree root not live' } })
  await h.result.handleEvent(childSession(), transientEvent())
  assert.equal(h.result.ledger.streakOf('child-1'), 1, '投递失败不该在计数之外再记一次')
})

test('工具 P4：白名单外的 newReason → 直接拒绝（缺码/错码视为违规）', async () => {
  const h = makeHarness()
  const bad = await h.result.runTool({ childSessionId: 'child-1', newReason: 'TRANSIENT_RATE' }, { agent: { id: 'parent-1' } })
  assert.equal(bad.ok, false)
  assert.match(String(bad.message), /不在允许集合/)
  const good = await h.result.runTool({ childSessionId: 'child-1', newReason: 'NOT_RESUMABLE' }, { agent: { id: 'parent-1' } })
  assert.equal(good.ok, true)
  assert.equal(good.newReason, 'NOT_RESUMABLE')
  assert.match(String(good.directive), /new-reason=NOT_RESUMABLE/)
})

test('工具：无 provider/model → 只投递（同一 child session）', async () => {
  const h = makeHarness()
  const out = await h.result.runTool({ childSessionId: 'child-9', message: '接着做' }, { agent: { id: 'parent-1' } })
  assert.equal(out.ok, true)
  assert.equal(out.sameSessionId, true)
  assert.equal(out.childSessionId, 'child-9')
  assert.equal(h.calls.sendMessage[0].targetId, 'child-9')
  assert.equal(h.calls.sendMessage[0].text, '接着做')
  assert.equal(h.calls.selectModel.length, 0)
})

test('工具：带 provider/model → 先换模型再投递，回执带 modelSelection', async () => {
  const h = makeHarness()
  const out = await h.result.runTool(
    { childSessionId: 'child-9', provider: 'prov', model: 'model-x', reasoningEffort: 'high' },
    { agent: { id: 'parent-1' } },
  )
  assert.equal(out.ok, true)
  assert.deepEqual(h.calls.selectModel[0].selection, { provider: 'prov', model: 'model-x', reasoningEffort: 'high' })
  assert.deepEqual(out.modelSelection, { provider: 'prov', model: 'model-x', reasoningEffort: 'high' })
})

test('工具：失败返回原因码（NotResumable 走 new-allowed 语义）', async () => {
  const h = makeHarness({ sendFails: { code: 'NOT_RESUMABLE', message: 'has no supported continuation state' } })
  const out = await h.result.runTool({ childSessionId: 'child-9' }, { agent: { id: 'parent-1' } })
  assert.equal(out.ok, false)
  assert.equal(out.reasonCode, 'NOT_RESUMABLE')
  assert.equal(out.errorCode, 'NOT_RESUMABLE')
})

test('工具：容量类失败返回 CAPACITY_WAIT（可重试）', async () => {
  const h = makeHarness({ sendFails: { code: 'ACTIVATION_LIMIT_REACHED', message: 'tree full' } })
  const out = await h.result.runTool({ childSessionId: 'child-9' }, { agent: { id: 'parent-1' } })
  assert.equal(out.ok, false)
  assert.equal(out.reasonCode, 'CAPACITY_WAIT')
})

test('工具：没有调用者 Agent → 明确拒绝（拿不到授权就不动手）', async () => {
  const h = makeHarness()
  const out = await h.result.runTool({ childSessionId: 'child-9' }, {})
  assert.equal(out.ok, false)
  assert.match(String(out.message), /父 agent 调用/)
})

test('工具已注册且名字合规（§2.9）', () => {
  const h = makeHarness()
  const tool = h.registered.find(t => t?.name === 'subagent_resume')
  assert.ok(tool !== undefined, '必须注册 subagent_resume')
  assert.match(tool.name, /^[a-zA-Z0-9_-]+$/)
  assert.ok(tool.description.includes('同一个 child session'), '描述必须写清「成功 = 同一 child session」')
  assert.ok(tool.description.includes('失败返回原因码'), '描述必须写清「失败返回原因码」')
  assert.ok(tool.description.includes('newReason'), '描述必须写清新开场景要带原因码')
  assert.equal(tool.parameters.childSessionId.required, true)
})

test('enabled=false 连事件都不处理（秒级回滚通道）', async () => {
  const h = makeHarness({ settings: { enabled: false } })
  await h.result.handleEvent(childSession(), transientEvent())
  assert.equal(h.calls.prompt.length, 0)
  assert.equal(h.calls.sendMessage.length, 0)
  assert.equal(h.result.ledger.size(), 0)
})

test('host 日志带 action= 前缀（判据 F 的 grep 依赖）', async () => {
  const logs = []
  const original = console.log
  console.log = (line) => { logs.push(String(line)) }
  try {
    const h = makeHarness({ settings: { autoResume: false } })
    await h.result.handleEvent(childSession(), transientEvent())
    assert.ok(logs.some(line => line.startsWith('[dsh-subagent-resume]')), '日志必须带统一前缀')
    assert.ok(logs.some(line => line.includes('action=notify-only')), `必须出现 action=notify-only：\n${logs.join('\n')}`)
  } finally {
    console.log = original
  }
})

test('注入文本前缀是契约常量（判据 D 的锚点）', () => {
  assert.equal(NOTICE_PREFIX, '【子代理续跑】')
})
