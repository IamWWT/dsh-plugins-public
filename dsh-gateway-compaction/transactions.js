export const MANUAL_COMPACT_COMMAND = 'gateway-compact';
export const MANUAL_NEW_CONTEXT_COMMAND = 'clear-context';

const FORCE_MARGIN = 0.98;

export function makeHardResetEngine(Engine) {
  return class HardResetEngine extends Engine {
    async summarize() {
      return { summary: [{ type: 'text', text: 'A new context window was explicitly requested. Earlier conversation is available in the original session log. Inspect current files and task state before continuing.' }], provider: 'template', model: 'hard-reset' };
    }
  };
}

export function engineConfigFor(Engine, config) {
  const keys = Engine?.Config?.dict;
  if (keys === null || typeof keys !== 'object') {
    const { retainTail, minSummaryTokens, ...rest } = config;
    return rest;
  }
  return Object.fromEntries(Object.entries(config).filter(([key]) => Object.hasOwn(keys, key)));
}

export async function withEngine(ctx, config, hardReset, work) {
  const { BasicCompactionEngine } = await import('@deepseek-ai/dsh-compaction-basic');
  const Engine = hardReset ? makeHardResetEngine(BasicCompactionEngine) : BasicCompactionEngine;
  const realm = ctx.isolate('compaction');
  const fiber = realm.plugin(Engine, { ...engineConfigFor(Engine, config), auto: false });
  try {
    await fiber;
    const engine = realm.get('compaction');
    if (!engine) throw new Error('官方压缩引擎未能加载；请检查宿主服务依赖。');
    return await work(engine);
  } finally { await fiber.dispose(); }
}

export function compactedInTurn(session, turn) {
  const end = typeof session?.seq === 'number' ? session.seq : 0;
  for (let seq = end - 1; seq >= 0; seq -= 1) {
    const event = session.eventAt?.(seq);
    if (event === undefined || event === null) continue;
    if (event.type === 'turn/start') return false;
    if (event.type === 'compaction/start' && event.data?.turn === turn) return true;
  }
  return false;
}

export async function forceByTurn(env, agent, turn, signal) {
  const { read, sctx, resolvePolicy, presetOf, withEngine: runEngine, logger, inFlight, lastForcedTurn, turnTriggerDue } = env;
  if (agent?.session === undefined || agent?.session === null) return 'no-header';
  if (signal?.aborted) return 'not-due';
  let cfg;
  try { cfg = read(); } catch (error) {
    logger.warn(`gateway-compaction: turn trigger skipped: ${error.message}`);
    return 'failed';
  }
  if (!cfg.enabled) return 'disabled';
  const policy = resolvePolicy(cfg.autoCompaction, presetOf(agent));
  if (!(policy.maxRounds > 0) || policy.enabled === false) return 'not-due';
  if (compactedInTurn(agent.session, turn)) return 'skipped';
  if (!turnTriggerDue(policy, turn, lastForcedTurn.get(agent))) return 'not-due';
  if (inFlight.has(agent)) return 'busy';
  const header = agent.session.requestHeader?.();
  const provider = header?.config?.provider, model = header?.config?.model;
  if (typeof provider !== 'string' || provider.length === 0 || typeof model !== 'string' || model.length === 0) return 'no-header';
  let info;
  try { info = await sctx.llm.resolveModelInfo(provider, model, signal); } catch (error) {
    logger.warn(`gateway-compaction: turn trigger skipped turn=${turn}: cannot resolve ${provider}/${model}: ${error.message}`);
    return 'no-window';
  }
  const window = info?.context?.contextWindow;
  if (typeof window !== 'number' || !Number.isFinite(window) || window <= 0) {
    if (!env.warnedWindow.has(agent)) {
      env.warnedWindow.add(agent);
      logger.warn(`gateway-compaction: turn trigger skipped turn=${turn}: ${provider}/${model} declares no context window`);
    }
    return 'no-window';
  }
  const measured = sctx.tokenMeter.measure(agent.session, header).totalTokens;
  const ratio = Math.min(0.95, Math.max(0.05, (measured * FORCE_MARGIN) / window));
  const thresholdTokens = Math.floor(Math.min(window * ratio, window - policy.headroomTokens));
  if (!(thresholdTokens > 1)) {
    logger.warn(`gateway-compaction: turn trigger skipped turn=${turn}: window=${window} leaves no pressure budget (headroom=${policy.headroomTokens})`);
    return 'failed';
  }
  const desiredRetain = typeof policy.retainTokens === 'number'
    ? policy.retainTokens
    : Math.floor(measured * (typeof policy.retainRatio === 'number' ? policy.retainRatio : 0.16));
  const retainTokens = Math.max(0, Math.min(desiredRetain, thresholdTokens - 1));
  const engineCfg = env.engineConfig({
    ...policy, thresholdRatio: ratio, retainRatio: undefined, retainTokens,
  }).engineConfig;
  const before = agent.session.surface?.replaceGeneration;
  inFlight.add(agent);
  let result = null, failure;
  try { result = await runEngine(sctx, engineCfg, false, engine => engine.compactIfNeeded(agent, 'pressure', signal)); }
  catch (error) { failure = error; }
  finally { inFlight.delete(agent); }
  lastForcedTurn.set(agent, turn);
  const grew = typeof before === 'number' && agent.session.surface?.replaceGeneration > before;
  if (!grew) {
    if (failure !== undefined) {
      logger.warn(`gateway-compaction: turn trigger failed turn=${turn} measured=${measured} window=${window}: ${failure.message}`);
      return 'failed';
    }
    if (!signal?.aborted)
      logger.info(`gateway-compaction: turn trigger fired but no compactible range turn=${turn} measured=${measured} window=${window}`);
    return 'no-range';
  }
  logger.info(`gateway-compaction: turn trigger fired turn=${turn} maxRounds=${policy.maxRounds} measured=${measured} window=${window} thresholdRatio=${ratio} shadowed=${result?.shadowedSeqs?.length ?? 0}`);
  return 'forced';
}

export function registerTransactions(ctx, read, enginePolicy, decideBuiltIn, indexInventory, gate = {}) {
  const { resolvePolicy, turnTriggerDue } = gate;
  const presetOf = agent => {
    try { return ctx.get('sessionProjections')?.stateOf(agent.session, 'agentPreset'); } catch { return undefined; }
  };
  ctx.inject(['commands', 'tokenMeter', 'sessions'], sctx => {
    for (const hardReset of [false, true]) {
      sctx.effect(() => sctx.commands.register({
        name: hardReset ? MANUAL_NEW_CONTEXT_COMMAND : MANUAL_COMPACT_COMMAND,
        description: hardReset ? '清除模型可见历史，原始事件仍在磁盘（须在插件配置中启用）' : '将历史压缩为可恢复工作的摘要，超长输入自动分片',
        async handler(invocation) {
          const cfg = read();
          if (!cfg.enabled || (hardReset ? !cfg.command.newContext.enabled : !cfg.command.enabled))
            return { kind: 'error', text: '此命令已关闭；请到左上角「插件 → dsh-gateway-compaction → 配置」启用。' };
          try {
            const engineConfig = enginePolicy({ ...cfg.autoCompaction, enabled: true }).engineConfig;
            const result = await withEngine(sctx, engineConfig, hardReset, engine => engine.compactNow(invocation.agent, invocation.signal, invocation.commandId));
            return result ? { kind: 'success', text: `已${hardReset ? '硬重置' : '压缩'} ${result.shadowedSeqs.length} 条历史；原始会话日志仍保留。`, sourceEventSeq: result.summarySeq }
              : { kind: 'success', text: '当前没有可压缩的历史。' };
          } catch (error) {
            return { kind: 'error', text: `压缩未完成：${error.message}。请查看插件诊断日志；未完成的摘要不会替换历史。` };
          }
        },
      }), `gateway-compaction: ${hardReset ? 'clear-context' : 'gateway-compact'}`);
    }
  });
  ctx.inject(['tokenMeter', 'sessions'], sctx => {
    const attempts = new WeakMap(), inFlight = new WeakSet();
    const lastForcedTurn = new WeakMap(), warnedWindow = new WeakSet();
    async function ownsRecovery(agent) {
      try {
        const presets = ctx.get('agentPresets');
        const inventory = presets ? indexInventory(await presets.compositionInventory()) : null;
        const id = ctx.get('sessionProjections')?.stateOf(agent.session, 'agentPreset');
        return decideBuiltIn(ctx.get('compaction'), id, inventory) === 'absent';
      } catch { return false; }
    }
    async function recover(agent, trigger, signal) {
      const cfg = read();
      if (!cfg.enabled || !cfg.autoCompaction.enabled || signal?.aborted || !agent || inFlight.has(agent) || !await ownsRecovery(agent)) return false;
      const policy = enginePolicy(resolvePolicy(cfg.autoCompaction, presetOf(agent))).engineConfig;
      const count = attempts.get(agent) ?? 0;
      if (trigger === 'context-overflow' && count >= policy.maxOverflowRetries) return false;
      if (trigger === 'context-overflow') attempts.set(agent, count + 1);
      inFlight.add(agent);
      const before = agent.session.surface?.replaceGeneration;
      try {
        await withEngine(sctx, policy, false, engine => engine.compactIfNeeded(agent, trigger, signal));
      } catch (error) {
        sctx.logger.warn(`gateway-compaction: automatic ${trigger} failed: ${error.message}`);
      } finally { inFlight.delete(agent); }
      return !signal?.aborted && typeof before === 'number' && agent.session.surface?.replaceGeneration > before;
    }
    const turnTriggerEnv = {
      read, sctx, resolvePolicy, presetOf, withEngine, logger: sctx.logger, inFlight, lastForcedTurn, warnedWindow, turnTriggerDue,
      engineConfig: enginePolicy,
    };
    sctx.on('agent/pre-step', async ({ agent, signal, turn }, next) => {
      await recover(agent, 'pressure', signal);
      await forceByTurn(turnTriggerEnv, agent, turn, signal);
      return next();
    });
    const onOverflow = ({ agent, failure, reason, signal }, next) => {
      const code = (reason?.failure ?? failure)?.code;
      if (code !== 'CONTEXT_WINDOW_EXCEEDED') return next();
      return recover(agent, 'context-overflow', signal).then(done => done ? { kind: 'retry' } : next());
    };
    sctx.on('agent/request-finish', onOverflow);
    sctx.on('agent/request-error', onOverflow);
    sctx.on('agent/status', ({ agent, status }) => { if (status === 'idle') attempts.delete(agent); });
  });
}
