#!/usr/bin/env node
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyPresetGuard, selfCloneMessage } from '../lib/index.js'

const SELF = 'chief'

function harness(rejectSelfClone) {
  const handlers = {}
  let pre
  const toolDef = {
    parameters: {
      type: 'object',
      properties: {
        agent_preset: {
          type: 'string',
          enum: ['chief', 'eng-coordinator', 'eng-requirements'],
          description: 'Agent preset for this child. Required: choose one of chief, eng-coordinator, eng-requirements.',
        },
      },
    },
  }
  const ctx = {
    tools: { get: (name) => (name === 'subagent' ? toolDef : undefined) },
    get: (svc) => (svc === 'agentPresets' ? { composedPreset: () => SELF } : undefined),
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    on: (ev, h) => { handlers[ev] = h; return () => {} },
    effect: (fn) => { const d = fn(); if (typeof d === 'function') d() },
  }
  applyPresetGuard(ctx, { toolName: 'subagent', rejectSelfClone })
  pre = handlers['tools/pre-execute']
  const exec = (preset) => ({ name: 'subagent', agent: { ctx: {} }, arguments: preset === undefined ? {} : { agent_preset: preset } })
  return (preset) => pre(exec(preset), () => Promise.resolve(undefined))
}

test('rejectSelfClone=true：自克隆被拒（PRESET_SELF_CLONE）', async () => {
  const run = harness(true)
  const decision = await run(SELF)
  assert.equal(decision.kind, 'deny')
  assert.equal(decision.info.code, 'PRESET_SELF_CLONE')
  assert.equal(decision.reason, selfCloneMessage(SELF, ['chief', 'eng-coordinator', 'eng-requirements']))
})

test('rejectSelfClone=false：自克隆放行，但别的 preset 也放行', async () => {
  const run = harness(false)
  assert.equal(await run(SELF), undefined)
  assert.equal(await run('eng-coordinator'), undefined)
})

test('无论 rejectSelfClone 取值，缺 agent_preset 都拒绝（必填仍生效）', async () => {
  for (const flag of [true, false]) {
    const run = harness(flag)
    const decision = await run(undefined)
    assert.equal(decision.kind, 'deny', `rejectSelfClone=${flag} 缺参应拒`)
    assert.equal(decision.info.code, 'PRESET_REQUIRED')
  }
})
