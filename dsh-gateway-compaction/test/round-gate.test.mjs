import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Context } from '@deepseek-ai/cordis';
import LlmRuntime, { LlmAdapter } from '@deepseek-ai/dsh-llm';
import * as plugin from '../index.js';

const hostRequire = createRequire(fileURLToPath(import.meta.resolve('@deepseek-ai/dsh-compaction-basic')));
const peer = name => import(pathToFileURL(hostRequire.resolve(name)).href);
const { z } = await peer('zod');

const WINDOW = 8192;
const FIXTURE = ['fixture'];

const PROFILE_CONFIG = {
  maxTokensFloor: 3000,
  command: { newContext: { enabled: true } },
  autoCompaction: { thresholdRatio: 0.75, headroomTokens: 2048, maxTokens: 8192, policies: { chief: { maxRounds: 10 } } },
};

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

const agentPresetSchema = z.union([z.string(), z.null()]);

async function assembly(config = PROFILE_CONFIG) {
  const { SessionStore } = await peer('@deepseek-ai/dsh-session');
  const { SessionProjectionRegistry } = await peer('@deepseek-ai/dsh-session-projection');
  const { TokenMeter } = await peer('@deepseek-ai/dsh-token-meter');
  const ctx = new Context();
  new LlmRuntime(ctx);
  new SessionStore(ctx);
  new SessionProjectionRegistry(ctx);
  new TokenMeter(ctx);
  const adapter = new FixtureAdapter();
  ctx.llm.registerAdapter(FIXTURE, adapter);
  await ctx.sessionProjections.register({
    key: 'agentPreset',
    stateSchema: agentPresetSchema,
    init: header => header.agentPreset ?? null,
    apply: (state, event) => event.type === 'agent-preset/selected' ? event.data.agentPreset : state,
    wire: { viewSchema: agentPresetSchema, view: state => state },
    stateVersion: 1,
  });
  const logs = [];
  const fiber = ctx.plugin(plugin, config);
  await fiber;
  const dispose = async () => {
    await fiber.dispose();
    await ctx.fiber.dispose();
  };
  return { ctx, adapter, logs, dispose };
}

function buildSession(ctx, { turn, preset = 'chief', messages = 6 }) {
  const session = ctx.sessions.create(undefined, { meta: { agentPreset: preset } });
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

const allEvents = (session, type) => session.snapshotEvents().filter(event => event.type === type);

function firePreStep(ctx, session, turn) {
  const agent = { session, options: { provider: 'fixture', model: 'small' } };
  return ctx.waterfall('agent/pre-step', {
    agent, messages: [], turn, step: 1, signal: new AbortController().signal,
    modelSelection: { provider: 'fixture', model: 'small' },
  }, () => Promise.resolve({ kind: 'enter', messages: [] }));
}

test('the profile config loads: a non-empty autoCompaction.policies table reaches apply', async () => {
  const stack = await assembly();
  try {
    assert.ok(stack.ctx.get('tokenMeter'), 'the injected services are live');
    const checked = plugin.Config['~standard'].validate(structuredClone(
      { autoCompaction: { policies: { chief: { maxRounds: 10 } } } }));
    assert.equal(checked.issues, undefined, 'a non-empty policies table validates');
    assert.equal(checked.value.autoCompaction.get().policies.chief.maxRounds, 10,
      'chief.maxRounds survives validation');
    assert.equal(plugin.resolveAutoPolicy({ policies: { chief: { maxRounds: 10 } } }, 'chief').maxRounds, 10);
  } finally { await stack.dispose(); }
});

test('turn 11 on a chief session fires exactly one compaction/start{turn:11} through the real waterfall', async () => {
  const stack = await assembly();
  try {
    const session = buildSession(stack.ctx, { turn: 11 });
    assert.equal(stack.ctx.sessionProjections.stateOf(session, 'agentPreset'), 'chief',
      'the preset projection reads the header meta');
    assert.equal(startsIn(session, 11), 0, 'nothing compacted before the step');

    const generationBefore = session.surface.replaceGeneration;
    const decision = await firePreStep(stack.ctx, session, 11);
    assert.deepEqual(decision, { kind: 'enter', messages: [] }, 'the gate never vetoes or rewrites the step');

    assert.equal(startsIn(session, 11), 1, 'exactly one compaction/start carries turn 11');
    assert.equal(allEvents(session, 'compaction/end').length, 1, 'the host engine committed the transaction');
    assert.equal(session.surface.replaceGeneration, generationBefore + 1, 'the surface was really rewritten');
    assert.ok(stack.adapter.requests.some(request => request.purpose === 'compaction'),
      'the summary went through the host summarizer');

    const systemSeq = session.snapshotEvents().find(event => event.type === 'system/message').seq;
    assert.equal(session.surface.nodes[0], systemSeq, 'the system head still occupies surface node 0');
    const summaries = allEvents(session, 'compaction/summary');
    assert.equal(summaries.length, 1, 'the host wrote one compaction/summary');
    assert.ok(summaries[0].data.shadowedRange.start > systemSeq,
      `the replaced span starts after the system head (${summaries[0].data.shadowedRange.start} > ${systemSeq})`);
    assert.ok(!summaries[0].data.shadowedSeqs.includes(systemSeq), 'the system head is not among the shadowed seqs');
  } finally { await stack.dispose(); }
});

test('the same turn does not compact twice: a second pre-step adds no compaction/start', async () => {
  const stack = await assembly();
  try {
    const session = buildSession(stack.ctx, { turn: 11 });
    await firePreStep(stack.ctx, session, 11);
    assert.equal(startsIn(session, 11), 1);

    await firePreStep(stack.ctx, session, 11);
    assert.equal(startsIn(session, 11), 1, 'the same turn still holds exactly one compaction/start');
    assert.equal(allEvents(session, 'compaction/end').length, 1);
  } finally { await stack.dispose(); }
});

test('turn 10 is not due: the same session shape at turn 10 compacts zero times', async () => {
  const stack = await assembly();
  try {
    const session = buildSession(stack.ctx, { turn: 10 });
    await firePreStep(stack.ctx, session, 10);
    assert.equal(startsIn(session, 10), 0, 'maxRounds 10 fires on turn 11, never on turn 10');
    assert.equal(allEvents(session, 'compaction/start').length, 0);
  } finally { await stack.dispose(); }
});

test('a host compaction earlier in the same turn wins: the gate yields, still one compaction/start', async () => {
  const stack = await assembly();
  try {
    const session = buildSession(stack.ctx, { turn: 11 });
    session.append('compaction/start', { compactionId: 'host-1', turn: 11 });
    const generationBefore = session.surface.replaceGeneration;

    await firePreStep(stack.ctx, session, 11);
    assert.equal(startsIn(session, 11), 1, 'the host marker is the only compaction/start for turn 11');
    assert.equal(session.surface.replaceGeneration, generationBefore,
      'the round gate never rewrote a surface another trigger already compacted');
  } finally { await stack.dispose(); }
});

test('the configured maxRounds wins over the code baseline: 3 fires on turn 4 and not on turn 11', async () => {
  const stack = await assembly({ autoCompaction: { thresholdRatio: 0.75, headroomTokens: 2048, maxTokens: 8192, policies: { chief: { maxRounds: 3 } } } });
  try {
    const turn4 = buildSession(stack.ctx, { turn: 4 });
    await firePreStep(stack.ctx, turn4, 4);
    assert.equal(startsIn(turn4, 4), 1, 'maxRounds 3 puts the first checkpoint on turn 4');

    const turn11 = buildSession(stack.ctx, { turn: 11 });
    await firePreStep(stack.ctx, turn11, 11);
    assert.equal(startsIn(turn11, 11), 0, 'turn 11 is not a multiple boundary for maxRounds 3');
  } finally { await stack.dispose(); }
});

test('a non-chief preset is untouched: the same turn 11 never compacts', async () => {
  const stack = await assembly();
  try {
    const session = buildSession(stack.ctx, { turn: 11, preset: 'engineering' });
    assert.equal(stack.ctx.sessionProjections.stateOf(session, 'agentPreset'), 'engineering');
    await firePreStep(stack.ctx, session, 11);
    assert.equal(startsIn(session, 11), 0, 'maxRounds is a chief policy, not a global one');
  } finally { await stack.dispose(); }
});
