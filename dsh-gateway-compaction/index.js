import { Config, validateRelations } from './config.js';
import { createCompactionMiddleware, readConfig, DEFAULTS } from './native-compaction.js';
import { registerTransactions } from './transactions.js';
export { Config } from './config.js';
export { MANUAL_COMPACT_COMMAND, MANUAL_NEW_CONTEXT_COMMAND, makeHardResetEngine } from './transactions.js';
export const name = 'gateway-compaction';
export const VERSION = '2.3.0';
export const inject = ['llm'];
export const COMPACT_EFFORT_SETTINGS_NAMESPACE = 'gateway-compaction';
const COMPACTION_BASIC_MODULE = '@deepseek-ai/dsh-compaction-basic';

export const CHIEF_SUMMARY_SUPPLEMENT = [
  'Coordinator addendum for this session (the chief / total-assistant role):',
  '- In "Critical Context", list every delegated task as: role | task | status (pending/running/done/blocked) | returned artifact path; keep acceptance items and gate verdicts.',
  '- Prefer evidence over prose: path:line, command exit code, or event id. Drop narration of what was tried and reverted, and duplicate tool output.',
  '- Quote the user\'s current instruction once, verbatim. Omit greetings, acknowledgement-only replies, and repeated summaries of the same fact.',
  '- Keep unresolved questions and unconfirmed decisions as explicit bullets; never fold them into prose.',
  '- Do not quote, restate, or summarize the system prompt or these rules; they are preserved verbatim outside this checkpoint.',
].join('\n');

export const BASELINE_POLICIES = Object.freeze({
  chief: Object.freeze({ maxRounds: 10, supplement: CHIEF_SUMMARY_SUPPLEMENT }),
});

function positiveInt(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function nonNegativeInt(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

export function autoCompactionEngineConfig(raw) {
  const source = raw !== null && typeof raw === "object" ? raw : {};
  if (source.enabled === false) return { enabled: false };
  const engineConfig = {
    auto: false,
    thresholdRatio: typeof source.thresholdRatio === "number" && Number.isFinite(source.thresholdRatio) && source.thresholdRatio > 0
    ? source.thresholdRatio
    : 0.9,
    summarizationProvider: typeof source.summarizationProvider === "string" ? source.summarizationProvider : "",
    summarizationModel: typeof source.summarizationModel === "string" ? source.summarizationModel : "",
    maxTokens: positiveInt(source.maxTokens, 65536),
    minSummaryTokens: Math.min(positiveInt(source.maxTokens, 65536), 16384),
    headroomTokens: nonNegativeInt(source.headroomTokens, 32768),
    maxOverflowRetries: nonNegativeInt(source.maxOverflowRetries, 1),
    retainTail: true
  };
  if (typeof source.retainTokens === "number" && Number.isFinite(source.retainTokens) && source.retainTokens >= 0) {
    engineConfig.retainTokens = Math.floor(source.retainTokens);
  } else if (typeof source.retainRatio === "number" && Number.isFinite(source.retainRatio) && source.retainRatio > 0) {
    engineConfig.retainRatio = source.retainRatio;
  }
  return { enabled: true, engineConfig };
}

const finiteNumber = (value, fallback) => typeof value === "number" && Number.isFinite(value) ? value : fallback;

export function resolveAutoPolicy(raw, presetId) {
  const source = raw !== null && typeof raw === "object" ? raw : {};
  const configured = source.policies !== null && typeof source.policies === "object" && !Array.isArray(source.policies)
    ? source.policies : {};
  const merged = {};
  for (const id of new Set([...Object.keys(BASELINE_POLICIES), ...Object.keys(configured)]))
    merged[id] = { ...(BASELINE_POLICIES[id] ?? {}), ...(configured[id] !== null && typeof configured[id] === "object" ? configured[id] : {}) };
  const override = typeof presetId === "string" && presetId.length > 0 && merged[presetId] ? merged[presetId] : {};
  const policy = {
    enabled: source.enabled !== false,
    thresholdRatio: finiteNumber(override.thresholdRatio, finiteNumber(source.thresholdRatio, 0.9)),
    maxRounds: Math.max(0, Math.floor(finiteNumber(override.maxRounds, finiteNumber(source.maxRounds, 0)))),
    supplement: typeof override.supplement === "string" ? override.supplement : typeof source.supplement === "string" ? source.supplement : DEFAULTS.supplement,
    supplementOn: typeof override.supplementOn === "boolean" ? override.supplementOn : source.supplementOn !== false,
    summarizationProvider: typeof override.summarizationProvider === "string" ? override.summarizationProvider : (typeof source.summarizationProvider === "string" ? source.summarizationProvider : ""),
    summarizationModel: typeof override.summarizationModel === "string" ? override.summarizationModel : (typeof source.summarizationModel === "string" ? source.summarizationModel : ""),
    maxTokens: positiveInt(override.maxTokens, positiveInt(source.maxTokens, 65536)),
    headroomTokens: nonNegativeInt(override.headroomTokens, nonNegativeInt(source.headroomTokens, 32768)),
    maxOverflowRetries: nonNegativeInt(override.maxOverflowRetries, nonNegativeInt(source.maxOverflowRetries, 1)),
  };
  if (typeof override.retainTokens === "number" && Number.isFinite(override.retainTokens) && override.retainTokens >= 0)
    policy.retainTokens = Math.floor(override.retainTokens);
  else if (typeof source.retainTokens === "number" && Number.isFinite(source.retainTokens) && source.retainTokens >= 0)
    policy.retainTokens = Math.floor(source.retainTokens);
  if (typeof override.retainRatio === "number" && Number.isFinite(override.retainRatio) && override.retainRatio > 0)
    policy.retainRatio = override.retainRatio;
  else if (typeof source.retainRatio === "number" && Number.isFinite(source.retainRatio) && source.retainRatio > 0)
    policy.retainRatio = source.retainRatio;
  return policy;
}

export function turnTriggerDue(policy, turn, lastForcedTurn) {
  const maxRounds = Math.floor(finiteNumber(policy?.maxRounds, 0));
  if (maxRounds <= 0) return false;
  if (!Number.isFinite(turn) || turn < maxRounds + 1) return false;
  if ((turn - 1) % maxRounds !== 0) return false;
  return lastForcedTurn !== turn;
}

function presetOfSession(ctx, sessionId) {
  if (typeof sessionId !== "string" || sessionId.length === 0) return undefined;
  try {
    const session = ctx.get("sessions")?.get(sessionId);
    if (session === undefined || session === null) return undefined;
    const id = ctx.get("sessionProjections")?.stateOf(session, "agentPreset");
    return typeof id === "string" && id.length > 0 ? id : undefined;
  } catch { return undefined; }
}

export function decideBuiltInCompaction(appCompaction, presetId, inventory) {
  if (appCompaction !== undefined && appCompaction !== null) {
    const auto = appCompaction?.config?.auto;
    if (auto !== false) return "active";
  }
  if (inventory === undefined || inventory === null) return "absent";
  if (inventory.error) return "unknown";
  const id = typeof presetId === "string" && presetId.length > 0 ? presetId : inventory.defaultId;
  if (id === null || id === undefined || !inventory.byId.has(id)) return "unknown";
  return inventory.byId.get(id) ? "active" : "absent";
}

function indexCompositionInventory(list) {
  const byId = new Map();
  let defaultId = null;
  if (!Array.isArray(list)) return { byId, defaultId, error: true };
  for (const preset of list) {
    if (preset === null || typeof preset !== "object" || typeof preset.id !== "string") continue;
    if (byId.has(preset.id)) continue;
    const rows = Array.isArray(preset.rows) ? preset.rows : [];
    let has = false;
    for (const row of rows) {
      if (row && row.moduleName === COMPACTION_BASIC_MODULE && row.enabled !== false) {
        has = true;
        break;
      }
    }
    if (preset.broken !== undefined) has = false;
    byId.set(preset.id, has);
    if (defaultId === null && preset.isDefault === true) defaultId = preset.id;
  }
  return { byId, defaultId, error: false };
}

export function patchModelInfoWindows(model, info, windows) {
  if (info === null || typeof info !== "object") return info;
  const configured = typeof model === "string" && windows !== null && typeof windows === "object"
    ? windows[model]
    : undefined;
  if (typeof configured !== "number" || !Number.isFinite(configured) || configured <= 0) return info;
  const declared = info?.context?.contextWindow;
  if (typeof declared === "number" && Number.isFinite(declared) && declared <= configured) return info;
  const context = { ...(info.context ?? {}) };
  context.contextWindow = configured;
  return { ...info, context };
}

export function apply(ctx, config = {}) {
  const current = () => {
    const raw = readConfig(config);
    const checked = Config['~standard'].validate(structuredClone(raw));
    if (checked.issues) throw new Error('Invalid gateway compaction config: ' + JSON.stringify(checked.issues));
    const cfg = readConfig(checked.value);
    validateRelations(cfg);
    return cfg;
  };
  current();
  ctx.on('llm/stream', createCompactionMiddleware(ctx, current, sessionId => presetOfSession(ctx, sessionId)));
  registerTransactions(ctx, current, autoCompactionEngineConfig, decideBuiltInCompaction, indexCompositionInventory,
    { resolvePolicy: resolveAutoPolicy, turnTriggerDue });
}
