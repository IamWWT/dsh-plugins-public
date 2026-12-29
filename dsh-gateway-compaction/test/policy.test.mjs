import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Context } from '@deepseek-ai/cordis';
import LlmRuntime, { LlmAdapter } from '@deepseek-ai/dsh-llm';
import * as plugin from '../index.js';
import { compactedInTurn, engineConfigFor, forceByTurn, withEngine } from '../transactions.js';

const hostRequire = createRequire(fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-compaction-basic')));
const peer = name => import(pathToFileURL(hostRequire.resolve(name)).href);

const WINDOW = 8192;
const FIXTURE = ['fixture'];

class FixtureAdapter extends LlmAdapter {
  requests = [];
  async resolveModel(provider, model) {
    return { provider, id: model, name: model, context: { contextWindow: WINDOW }, defaultMaxTokens: 2048,
      reasoning: { efforts: [{ id: 'off', name: 'Off' }] } };
  }
  async *stream(options) {
    this.requests.push(options);
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text: 'CHECKPOINT' };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'CHECKPOINT' } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

test('every generated engine config is accepted by the host engine of this install', async () => {
  const { BasicCompactionEngine } = await import('@deepseek-ai/dsh-compaction-basic');
  const hostKeys = Object.keys(BasicCompactionEngine.Config.dict);
  const generated = [
    ['auto', plugin.autoCompactionEngineConfig({ enabled: true, retainTokens: 4096 }).engineConfig],
    ['round gate', { ...plugin.autoCompactionEngineConfig(plugin.resolveAutoPolicy({ enabled: true }, 'chief')).engineConfig,
      thresholdRatio: 0.5, retainRatio: undefined, retainTokens: 1000 }],
  ];
  for (const [label, config] of generated) {
    const stripped = engineConfigFor(BasicCompactionEngine, config);
    for (const key of Object.keys(stripped)) {
      assert.ok(hostKeys.includes(key), `${label}: ${key} is not a host BasicCompactionConfig key`);
    }
  }
  const requested = plugin.autoCompactionEngineConfig({ enabled: true }).engineConfig;
  assert.equal(requested.retainTail, true, 'the plugin always requests a verbatim tail');
  assert.equal('retainTail' in engineConfigFor(BasicCompactionEngine, requested), hostKeys.includes('retainTail'),
    'retainTail reaches the engine exactly when the host knows it');
});

test('resolveAutoPolicy: a preset policy overrides the global section, everything else inherits', () => {
  const raw = { enabled: true, thresholdRatio: 0.75, maxTokens: 4096,
    policies: { chief: { thresholdRatio: 0.5, maxRounds: 10, supplement: 'CHIEF-ADDENDUM' } } };
  const chief = plugin.resolveAutoPolicy(raw, 'chief');
  assert.equal(chief.thresholdRatio, 0.5, 'explicit policy thresholdRatio wins');
  assert.equal(chief.maxRounds, 10, 'explicit policy maxRounds wins');
  assert.equal(chief.maxTokens, 4096, 'unset policy fields inherit the global section');
  assert.equal(plugin.autoCompactionEngineConfig(chief).engineConfig.thresholdRatio, 0.5,
    'the engine is constructed with the resolved policy threshold');
  assert.equal(plugin.autoCompactionEngineConfig(chief).engineConfig.auto, false);

  const engineering = plugin.resolveAutoPolicy(raw, 'engineering');
  assert.equal(engineering.thresholdRatio, 0.75, 'an unconfigured preset keeps the global threshold');
  assert.equal(engineering.maxRounds, 0, 'an unconfigured preset gets no round trigger (backward compatible)');
  assert.equal(engineering.supplement, raw.supplement ?? engineering.supplement);
});

test('resolveAutoPolicy: chief works out of the box (baseline gate + addendum), other presets do not', () => {
  const chief = plugin.resolveAutoPolicy({ enabled: true }, 'chief');
  assert.equal(chief.maxRounds, 10, 'chief baseline: one checkpoint every 10 turns');
  assert.match(chief.supplement, /Coordinator addendum/, 'chief baseline carries the checkpoint addendum');
  assert.equal(plugin.resolveAutoPolicy({ enabled: true }, 'chief').thresholdRatio, 0.9,
    'plugin keeps the engine default water line; the preset configures 0.5 for the host engine');
  assert.equal(plugin.resolveAutoPolicy({ enabled: true }, 'engineering').maxRounds, 0);
  assert.equal(plugin.resolveAutoPolicy({ enabled: true }, undefined).maxRounds, 0);
});

test('turnTriggerDue: maxRounds 10 fires on turn 11 (and 21), never twice, never when disabled', () => {
  const policy = { maxRounds: 10 };
  assert.equal(plugin.turnTriggerDue(policy, 10, undefined), false, 'turn 10 is not due');
  assert.equal(plugin.turnTriggerDue(policy, 11, undefined), true, 'turn 11 is the first checkpoint');
  assert.equal(plugin.turnTriggerDue(policy, 12, undefined), false, 'turn 12 is not due');
  assert.equal(plugin.turnTriggerDue(policy, 21, undefined), true, 'turn 21 is the next checkpoint');
  assert.equal(plugin.turnTriggerDue(policy, 11, 11), false, 'the same turn never fires twice');
  assert.equal(plugin.turnTriggerDue({ maxRounds: 0 }, 11, undefined), false, 'maxRounds 0 disables the gate');
  assert.equal(plugin.turnTriggerDue({}, 11, undefined), false, 'a missing maxRounds disables the gate');
});

const drain = async iterable => { for await (const _ of iterable) { } };

async function captureSummaryRequests(overrides, request) {
  const ctx = new Context();
  new LlmRuntime(ctx);
  const adapter = new FixtureAdapter();
  ctx.llm.registerAdapter(FIXTURE, adapter);
  const fiber = ctx.plugin(plugin, {
    command: { enabled: false, newContext: { enabled: false } },
    autoCompaction: { enabled: false },
    maxTokensFloor: 512,
    chunking: { chunkMaxTokens: 256, mergeMaxTokens: 512, keepRecentMessages: 0 },
    ...overrides,
  });
  await fiber;
  try {
    await drain(ctx.llm.stream(request));
    return adapter.requests;
  } finally {
    await fiber.dispose();
    await ctx.fiber.dispose();
  }
}

const messagesText = messages => messages.map(message => typeof message.content === 'string'
  ? message.content
  : (message.content ?? []).map(block => block.type === 'text' ? block.text : '').join('\n')).join('\n');

test('summary requests never carry the system prompt (default), the switch restores the [system] prefix', async () => {
  const request = { provider: 'fixture', model: 'small', purpose: 'compaction', system: 'SYSTEM-PROMPT-SENTINEL',
    messages: [
      { role: 'system', content: [{ type: 'text', text: 'SENTINEL-2 system head' }] },
      { role: 'user', content: [{ type: 'text', text: 'history fact '.repeat(20) }] },
      { role: 'user', content: [{ type: 'text', text: 'Produce a checkpoint.' }] },
    ] };

  const off = (await captureSummaryRequests({}, request)).flatMap(call => call.messages);
  assert.ok(off.length > 0, 'the summarizer was called');
  assert.equal(off.filter(message => message.role === 'system').length, 0, 'no system-role message reaches the summarizer');
  const offText = messagesText(off);
  assert.ok(!offText.includes('SYSTEM-PROMPT-SENTINEL'), 'options.system does not enter the summary input');
  assert.ok(!offText.includes('SENTINEL-2'), 'the surface system head does not enter the summary input');
  assert.ok(!offText.includes('[system]'), 'no [system] marker is synthesized');

  const on = (await captureSummaryRequests({ includeSystemInSummary: true }, request)).flatMap(call => call.messages);
  assert.ok(messagesText(on).includes('[system]\nSYSTEM-PROMPT-SENTINEL'),
    'includeSystemInSummary:true restores the explicit opt-in');
});

async function hostStack() {
  const { SessionStore } = await peer('@deepseek-ai/dsh-session');
  const { TokenMeter } = await peer('@deepseek-ai/dsh-token-meter');
  const { SessionProjectionRegistry } = await peer('@deepseek-ai/dsh-session-projection');
  const { BasicCompactionEngine } = await import('@deepseek-ai/dsh-compaction-basic');
  const ctx = new Context();
  new LlmRuntime(ctx);
  new SessionStore(ctx);
  new SessionProjectionRegistry(ctx);
  new TokenMeter(ctx);
  ctx.llm.registerAdapter(FIXTURE, new FixtureAdapter());
  return { ctx, BasicCompactionEngine };
}

function buildSession(ctx, { turn = 11, messages = 6 } = {}) {
  const session = ctx.sessions.create();
  session.append('request/header', { header: { config: { provider: 'fixture', model: 'small' } }, reason: 'initial' });
  session.append('system/message', { turn, step: 1,
    message: { role: 'system', content: [{ type: 'text', text: 'SYSTEM PROMPT' }], source: { kind: 'agent' } } },
  { surfaceOp: 'append' });
  session.append('turn/start', { turn });
  for (let i = 0; i < messages; i += 1)
    session.append('user/message', {
      content: [{ type: 'text', text: `fact ${i}: ` + 'detail '.repeat(100) }], source: { kind: 'user' },
    }, { surfaceOp: 'append' });
  return session;
}

const startsIn = (session, turn) => session.snapshotEvents()
  .filter(event => event.type === 'compaction/start' && event.data.turn === turn).length;

function gateEnv(ctx, { policies, engine = withEngine } = {}) {
  const logs = { info: [], warn: [] };
  const cfg = { enabled: true, autoCompaction: { enabled: true, thresholdRatio: 0.75, headroomTokens: 2048, maxTokens: 8192, policies } };
  const env = {
    read: () => cfg,
    sctx: ctx,
    resolvePolicy: plugin.resolveAutoPolicy,
    turnTriggerDue: plugin.turnTriggerDue,
    presetOf: () => 'chief',
    withEngine: engine,
    engineConfig: plugin.autoCompactionEngineConfig,
    logger: { info: message => logs.info.push(message), warn: message => logs.warn.push(message) },
    inFlight: new WeakSet(),
    lastForcedTurn: new WeakMap(),
    warnedWindow: new WeakSet(),
  };
  return { env, logs };
}

test('compactedInTurn scans back to the current turn/start on a real surface', async () => {
  const { ctx } = await hostStack();
  try {
    const hostFirst = buildSession(ctx, { turn: 11 });
    hostFirst.append('compaction/start', { compactionId: 'host-1', turn: 11 });
    assert.equal(compactedInTurn(hostFirst, 11), true, 'compaction/start(turn 11) after turn/start(11) is found');

    const otherTurn = buildSession(ctx, { turn: 11 });
    otherTurn.append('compaction/start', { compactionId: 'host-2', turn: 10 });
    assert.equal(compactedInTurn(otherTurn, 11), false, 'a compaction for another turn does not count');

    const laterTurn = buildSession(ctx, { turn: 11 });
    laterTurn.append('compaction/start', { compactionId: 'host-3', turn: 11 });
    laterTurn.append('compaction/end', { compactionId: 'host-3', turn: 11, summarySeq: 2, shadowedRange: { start: 2, end: 2 }, shadowedTokenCount: 1, shadowedSeqs: [2], provider: 'fixture', model: 'small' });
    laterTurn.append('turn/end', { turn: 11, reason: { kind: 'stop' } });
    laterTurn.append('turn/start', { turn: 12 });
    assert.equal(compactedInTurn(laterTurn, 12), false, 'the scan stops at the current turn/start');
  } finally { await ctx.fiber.dispose(); }
});

test('host compacted first: the round gate skips, no engine call, still one compaction/start', async () => {
  const { ctx } = await hostStack();
  try {
    const session = buildSession(ctx, { turn: 11 });
    session.append('compaction/start', { compactionId: 'host-1', turn: 11 });
    const agent = { session, options: { provider: 'fixture', model: 'small' } };
    const calls = [];
    const { env, logs } = gateEnv(ctx, { policies: { chief: { maxRounds: 10 } },
      engine: async (...args) => { calls.push(args); return undefined; } });
    const outcome = await forceByTurn(env, agent, 11, new AbortController().signal);
    assert.equal(outcome, 'skipped', 'the gate reports a skip');
    assert.equal(calls.length, 0, 'the engine is never constructed for this turn');
    assert.equal(startsIn(session, 11), 1, 'the turn still holds exactly one compaction/start');
    assert.deepEqual(logs.warn, [], 'a skip is not a failure');
  } finally { await ctx.fiber.dispose(); }
});

test('plugin compacted first: turn 11 adds one compaction/start, the host 0.5 pass then returns null', async () => {
  const { ctx, BasicCompactionEngine } = await hostStack();
  try {
    const session = buildSession(ctx, { turn: 11 });
    const agent = { session, options: { provider: 'fixture', model: 'small' } };
    const signal = new AbortController().signal;
    const before = ctx.tokenMeter.measure(session).totalTokens;
    assert.ok(before / WINDOW < 0.5, `the water line starts below 50% (${before}/${WINDOW})`);
    assert.equal(startsIn(session, 11), 0);

    const { env, logs } = gateEnv(ctx, { policies: { chief: { maxRounds: 10 } } });
    assert.equal(await forceByTurn(env, agent, 11, signal), 'forced');
    assert.equal(startsIn(session, 11), 1, 'the forced compaction logged exactly one compaction/start');
    assert.ok(logs.info.some(line => /turn trigger fired turn=11 maxRounds=10 .*shadowed=\d+/.test(line)),
      `the success log carries the acceptance anchor (${logs.info.join(' | ')})`);
    assert.ok(ctx.tokenMeter.measure(session).totalTokens < before, 'the checkpoint is smaller than the history it replaced');

    const host = ctx.plugin(BasicCompactionEngine, { auto: false, thresholdRatio: 0.5, maxTokens: 512, headroomTokens: 2048 });
    await host;
    try {
      assert.equal(await ctx.compaction.compactIfNeeded(agent, 'pressure', signal), null,
        'compactPressure returns null: the measurement is below 0.5 × window');
    } finally { await host.dispose(); }
    assert.equal(startsIn(session, 11), 1, 'the turn still holds exactly one compaction/start');

    assert.equal(await forceByTurn(env, agent, 11, signal), 'skipped');
    assert.equal(startsIn(session, 11), 1);
  } finally { await ctx.fiber.dispose(); }
});

test('nothing to compact: the round gate logs a distinguishable no-range line', async () => {
  const { ctx } = await hostStack();
  try {
    const session = buildSession(ctx, { turn: 11, messages: 1 });
    const agent = { session, options: { provider: 'fixture', model: 'small' } };
    const { env, logs } = gateEnv(ctx, { policies: { chief: { maxRounds: 10 } } });
    assert.equal(await forceByTurn(env, agent, 11, new AbortController().signal), 'no-range');
    assert.equal(startsIn(session, 11), 0);
    assert.ok(logs.info.some(line => /turn trigger fired but no compactible range turn=11/.test(line)),
      `no-range has its own log line (${logs.info.join(' | ')})`);
    assert.deepEqual(logs.warn, []);
  } finally { await ctx.fiber.dispose(); }
});
