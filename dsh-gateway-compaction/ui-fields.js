import { DEFAULTS } from './native-compaction.js';

const key = (path, text) => `${text} 键：${path}`;
const AUTO = Object.freeze({ thresholdRatio: 0.9, headroomTokens: 32768, maxTokens: 65536, maxOverflowRetries: 1, summarizationProvider: '', summarizationModel: '' });

export const GROUPS = [
  {
    id: 'basics',
    title: '压缩行为',
    tier: '常用',
    summary: '决定哪些会话会被压缩、摘要调用用多少思考、摘要能写多长。',
    fields: [
      {
        path: 'enabled', label: '启用压缩优化', kind: 'boolean',
        help: key('enabled', '只影响摘要压缩调用；普通对话与会话标题沿用宿主配置。默认开启。'),
        default: DEFAULTS.enabled,
      },
      {
        path: 'matchAll', label: '适用于所有模型', kind: 'boolean',
        help: key('matchAll', '关闭后只处理下方列出的模型。默认开启。'),
        default: DEFAULTS.matchAll,
      },
      {
        path: 'models', label: '指定模型', kind: 'list',
        help: key('models', '逗号分隔的模型 ID，例如 qwen3.8-max-0902；仅在关闭「适用于所有模型」时生效。'),
        default: DEFAULTS.models,
        placeholder: 'model-a, model-b',
      },
      {
        path: 'maxTokensFloor', label: '摘要输出预算', kind: 'number',
        help: key('maxTokensFloor', '一次摘要最多写多少 token；同时受模型输出上限与可用窗口约束。默认 8192。'),
        default: DEFAULTS.maxTokensFloor, min: 0, max: 262144, unit: 'tokens',
      },
      {
        path: 'effort', label: '摘要推理强度', kind: 'text',
        help: key('effort', '默认 off。仅在模型声明支持时使用，否则逐级退到 none / minimal / low。'),
        default: DEFAULTS.effort, options: ['off', 'none', 'minimal', 'low', 'medium', 'high'],
      },
      {
        path: 'compactionEffort', label: '强制推理强度', kind: 'text',
        help: key('compactionEffort', '留空按模型声明选择；填写后每次摘要都原样发送（如 none），用于默认会思考却不声明强度的模型。'),
        default: DEFAULTS.compactionEffort, options: ['', 'none', 'minimal', 'low', 'medium', 'high'],
        placeholder: '留空 = 按模型声明',
      },
    ],
  },
  {
    id: 'routing',
    title: '摘要模型路由',
    tier: '高级',
    summary: '把摘要调用交给另一个模型，或单独调整它的采样参数；通常无需改动。',
    fields: [
      {
        path: 'summaryRoute.provider', label: '独立摘要 provider', kind: 'text',
        help: key('summaryRoute.provider', '与下方 model 成对填写；都留空时沿用本次压缩调用的模型。'),
        default: DEFAULTS.summaryRoute.provider,
      },
      {
        path: 'summaryRoute.model', label: '独立摘要 model', kind: 'text',
        help: key('summaryRoute.model', '可选更长上下文或更擅长摘要的模型，必须已在宿主中配置。'),
        default: DEFAULTS.summaryRoute.model,
      },
      {
        path: 'sampling.temperature', label: '摘要采样温度', kind: 'optionalNumber',
        help: key('sampling.temperature', '留空沿用提供者默认；推理模型建议留空。'),
        default: DEFAULTS.sampling.temperature, min: 0, max: 2, step: 'any',
      },
    ],
  },
  {
    id: 'chunking',
    title: '超长会话分片',
    tier: '常用',
    summary: '会话比模型一次能装下的更大时，切片提取再合并，避免「压缩不了」。',
    fields: [
      {
        path: 'chunking.enabled', label: '启用分片救援', kind: 'boolean',
        help: key('chunking.enabled', '输入超过单次预算时自动切片再分层合并；超大单条消息也会完整切分。默认开启。'),
        default: DEFAULTS.chunking.enabled,
      },
      {
        path: 'chunking.chunkMaxTokens', label: '每片输出上限', kind: 'number',
        help: key('chunking.chunkMaxTokens', '偏小有利于合并收敛；偏大会挤占输入预算。默认 4096。'),
        default: DEFAULTS.chunking.chunkMaxTokens, min: 128, max: 262144, unit: 'tokens',
      },
      {
        path: 'chunking.mergeMaxTokens', label: '合并输出上限', kind: 'number',
        help: key('chunking.mergeMaxTokens', '最终合并最多写多少 token，应足以覆盖当前工作状态。默认 8192。'),
        default: DEFAULTS.chunking.mergeMaxTokens, min: 128, max: 262144, unit: 'tokens',
      },
      {
        path: 'chunking.maxChunks', label: '最大片数', kind: 'number',
        help: key('chunking.maxChunks', '超过即明确失败，原始会话保持不变。默认 128。'),
        default: DEFAULTS.chunking.maxChunks, min: 1, max: 4096, unit: '片',
      },
      {
        path: 'chunking.keepRecentMessages', label: '保留最近消息', kind: 'number',
        help: key('chunking.keepRecentMessages', '0 = 关闭。最近 N 条原文直接进入最终合并。默认 10。'),
        default: DEFAULTS.chunking.keepRecentMessages, min: 0, max: 1000, unit: '条',
      },
      {
        path: 'chunking.keepRecentTokens', label: '保留最近原文上限', kind: 'number',
        help: key('chunking.keepRecentTokens', '同时受最终输入预算的 1/4 限制；超限消息照常分片，不丢弃。默认 4096。'),
        default: DEFAULTS.chunking.keepRecentTokens, min: 0, max: 1000000, unit: 'tokens',
      },
      {
        path: 'chunking.maxMergeRounds', label: '最大合并轮数', kind: 'number',
        help: key('chunking.maxMergeRounds', '每轮必须更短；不收敛就用已有分片摘要收尾。默认 8。'),
        default: DEFAULTS.chunking.maxMergeRounds, min: 1, max: 32, unit: '轮',
      },
    ],
  },
  {
    id: 'gateway',
    title: '网关限流适配',
    tier: '常用',
    summary: '应对「网关对大请求或连续请求直接断开」——压缩失败最常见的环境原因。',
    fields: [
      {
        path: 'chunking.maxStreamInputTokens', label: '流式单次输入上限', kind: 'number',
        help: key('chunking.maxStreamInputTokens', '0 = 不限制。仅在网关会重置较大流式请求时才需要设置；超限分片会自动对半重试。默认 0。'),
        default: DEFAULTS.chunking.maxStreamInputTokens, min: 0, max: 10000000, unit: 'tokens',
      },
      {
        path: 'chunking.betweenCallsMs', label: '调用间隔', kind: 'number',
        help: key('chunking.betweenCallsMs', '连续密集请求容易被网关限流；拉开间隔可显著降低失败率。默认 1500。'),
        default: DEFAULTS.chunking.betweenCallsMs, min: 0, max: 60000, unit: 'ms',
      },
      {
        path: 'chunking.retries', label: '每阶段重试', kind: 'number',
        help: key('chunking.retries', '只重试可恢复错误：网络中断、空摘要、输出截断、超窗。默认 2。'),
        default: DEFAULTS.chunking.retries, min: 0, max: 8, unit: '次',
      },
      {
        path: 'chunking.retryDelayMs', label: '重试退避基数', kind: 'number',
        help: key('chunking.retryDelayMs', '指数退避的起点。默认 1000。'),
        default: DEFAULTS.chunking.retryDelayMs, min: 0, max: 60000, unit: 'ms',
      },
      {
        path: 'chunking.timeoutMs', label: '单次调用超时', kind: 'number',
        help: key('chunking.timeoutMs', '超时后停止等待并传递取消信号。默认 120000。'),
        default: DEFAULTS.chunking.timeoutMs, min: 100, max: 3600000, unit: 'ms',
      },
      {
        path: 'chunking.totalTimeoutMs', label: '整次压缩超时', kind: 'number',
        help: key('chunking.totalTimeoutMs', '含分片、重试与合并的总时长。默认 5400000（90 分钟）。'),
        default: DEFAULTS.chunking.totalTimeoutMs, min: 100, max: 14400000, unit: 'ms',
      },
      {
        path: 'chunking.maxCalls', label: '最大调用次数', kind: 'number',
        help: key('chunking.maxCalls', '所有重试、分片、合并共享；超过即失败，属于防失控安全阀。默认 256。'),
        default: DEFAULTS.chunking.maxCalls, min: 1, max: 8192, unit: '次',
      },
    ],
  },
  {
    id: 'budget',
    title: '预算与窗口',
    tier: '高级',
    summary: '手工指定模型窗口与各项安全余量；通常无需改动。',
    fields: [
      {
        path: 'chunking.contextWindows', label: '模型窗口覆盖', kind: 'jsonObject',
        help: key('chunking.contextWindows', '总窗口（输入 + 输出），JSON 对象；provider/model 优先于 model，留空使用宿主声明。'),
        default: DEFAULTS.chunking.contextWindows, rows: 4,
        placeholder: '{"provider/model": 131072}',
      },
      {
        path: 'chunking.fallbackWindow', label: '未知模型窗口', kind: 'number',
        help: key('chunking.fallbackWindow', '宿主未声明且无覆盖时使用，并写入诊断日志。默认 32768。'),
        default: DEFAULTS.chunking.fallbackWindow, min: 1024, max: 10000000, unit: 'tokens',
      },
      {
        path: 'chunking.chunkRatio', label: '输入预算比例', kind: 'number',
        help: key('chunking.chunkRatio', '输入预算占窗口的比例；实际预算还会扣除输出与安全余量并取较小值。默认 0.65。'),
        default: DEFAULTS.chunking.chunkRatio, min: 0.1, max: 0.95, step: 'any',
      },
      {
        path: 'chunking.headroomTokens', label: '固定安全余量', kind: 'number',
        help: key('chunking.headroomTokens', '与比例余量取较大值。默认 2048。'),
        default: DEFAULTS.chunking.headroomTokens, min: 0, max: 1000000, unit: 'tokens',
      },
      {
        path: 'chunking.safetyRatio', label: '比例安全余量', kind: 'number',
        help: key('chunking.safetyRatio', '窗口的百分比，默认 0.1（即 10%）。'),
        default: DEFAULTS.chunking.safetyRatio, min: 0, max: 0.5, step: 'any',
      },
      {
        path: 'chunking.tokenSafetyFactor', label: 'token 估算系数', kind: 'number',
        help: key('chunking.tokenSafetyFactor', '中英文分别估算后乘此系数；频繁遇到真实超窗可提高。默认 1.2。'),
        default: DEFAULTS.chunking.tokenSafetyFactor, min: 1, max: 4, step: 'any',
      },
      {
        path: 'chunking.maxOutputTokens', label: '模型输出硬上限', kind: 'number',
        help: key('chunking.maxOutputTokens', '按实际模型配置填写，不是提供者的默认预留。默认 16384。'),
        default: DEFAULTS.chunking.maxOutputTokens, min: 128, max: 262144, unit: 'tokens',
      },
    ],
  },
  {
    id: 'slimming',
    title: '摘要输入瘦身',
    tier: '高级',
    summary: '压缩前清理临时摘要输入，减少片数与耗时；原始会话日志不受影响。',
    fields: [
      {
        path: 'slimOversized', label: '启用输入预处理', kind: 'boolean',
        help: key('slimOversized', '只处理临时摘要输入，磁盘事件与会话日志不变。默认开启。'),
        default: DEFAULTS.slimOversized,
      },
      {
        path: 'preprocessing.dropReasoning', label: '省略历史思考', kind: 'boolean',
        help: key('preprocessing.dropReasoning', '保留对话、工具操作与结果；旧推理轨迹通常无需再总结。默认开启。'),
        default: DEFAULTS.preprocessing.dropReasoning,
      },
      {
        path: 'preprocessing.maxToolArgumentChars', label: '工具参数保留', kind: 'number',
        help: key('preprocessing.maxToolArgumentChars', '0 = 不截断。首尾摘取并标记原文仍在会话日志。默认 2000。'),
        default: DEFAULTS.preprocessing.maxToolArgumentChars, min: 0, max: 1000000, unit: '字符',
      },
      {
        path: 'preprocessing.maxToolResultChars', label: '工具结果保留', kind: 'number',
        help: key('preprocessing.maxToolResultChars', '0 = 不截断。长篇重要输出可调大。默认 12000。'),
        default: DEFAULTS.preprocessing.maxToolResultChars, min: 0, max: 1000000, unit: '字符',
      },
      {
        path: 'supplementOn', label: '追加补充要求', kind: 'boolean',
        help: key('supplementOn', '在宿主主压缩指令后追加下面的要求。默认开启。'),
        default: DEFAULTS.supplementOn,
      },
      {
        path: 'supplement', label: '补充要求', kind: 'multiline',
        help: key('supplement', '可指定语言、保留重点与输出风格。'),
        default: DEFAULTS.supplement, rows: 5,
      },
    ],
  },
  {
    id: 'commands',
    title: '命令与自动兜底',
    tier: '常用',
    summary: '手动压缩命令，以及宿主没有内置压缩引擎时的自动兜底。',
    fields: [
      {
        path: 'command.enabled', label: '启用 /gateway-compact', kind: 'boolean',
        help: key('command.enabled', '手动摘要压缩，走宿主压缩事务；原始事件仍可回查。默认开启。'),
        default: true,
      },
      {
        path: 'command.newContext.enabled', label: '启用 /clear-context', kind: 'boolean', danger: true,
        help: key('command.newContext.enabled', '硬重置：直接清除模型可见历史且不生成摘要。默认关闭。'),
        default: false,
      },
      {
        path: 'autoCompaction.enabled', label: '无内置引擎时兜底', kind: 'boolean',
        help: key('autoCompaction.enabled', '已有内置压缩引擎的 preset 仍由该引擎触发，本插件只优化其摘要调用。默认开启。'),
        default: true,
      },
      {
        path: 'autoCompaction.thresholdRatio', label: '自动触发比例', kind: 'number',
        help: key('autoCompaction.thresholdRatio', '仅用于无内置引擎的兜底；有内置引擎时请在引擎里配置阈值。默认 0.9。'),
        default: AUTO.thresholdRatio, min: 0.1, max: 0.95, step: 'any',
      },
      {
        path: 'autoCompaction.retainTokens', label: '压缩后保留原文', kind: 'optionalNumber',
        help: key('autoCompaction.retainTokens', '留空则用下面的比例。宿主事务保留的尾部预算，与分片合并的临时尾部不同。'),
        default: null, min: 0, max: 1000000, unit: 'tokens',
      },
      {
        path: 'autoCompaction.retainRatio', label: '保留原文比例', kind: 'optionalNumber',
        help: key('autoCompaction.retainRatio', '仅在未填 tokens 时生效；留空使用宿主默认。'),
        default: null, min: 0, max: 0.8, step: 'any',
      },
      {
        path: 'autoCompaction.headroomTokens', label: '自动触发安全余量', kind: 'number',
        help: key('autoCompaction.headroomTokens', '宿主压力预算额外保留的空间。默认 32768。'),
        default: AUTO.headroomTokens, min: 0, max: 1000000, unit: 'tokens',
      },
      {
        path: 'autoCompaction.maxTokens', label: '事务摘要预算', kind: 'number',
        help: key('autoCompaction.maxTokens', '传给官方事务的输出预算。默认 65536。'),
        default: AUTO.maxTokens, min: 128, max: 262144, unit: 'tokens',
      },
      {
        path: 'autoCompaction.maxOverflowRetries', label: '溢出恢复重试', kind: 'number',
        help: key('autoCompaction.maxOverflowRetries', '仅在压缩确实改变会话表面后重试原请求。默认 1。'),
        default: AUTO.maxOverflowRetries, min: 0, max: 8, unit: '次',
      },
      {
        path: 'autoCompaction.summarizationProvider', label: '兜底摘要 provider', kind: 'text',
        help: key('autoCompaction.summarizationProvider', '与下方 model 成对填写；统一摘要路由优先。'),
        default: AUTO.summarizationProvider,
      },
      {
        path: 'autoCompaction.summarizationModel', label: '兜底摘要 model', kind: 'text',
        help: key('autoCompaction.summarizationModel', '留空继承会话模型；统一摘要路由优先。'),
        default: AUTO.summarizationModel,
      },
    ],
  },
  {
    id: 'overrides',
    title: '按模型精确覆盖',
    tier: '高级',
    summary: '只覆盖填写的字段，其余继承全局值；适用于个别模型的特殊窗口或推理设置。',
    fields: [
      {
        path: 'modelPolicies', label: '模型覆盖规则', kind: 'jsonObject', rows: 10,
        help: key('modelPolicies', 'JSON 数组，每条至少包含 provider 与 model；可覆盖 effort、maxTokensFloor、sampling、chunking、preprocessing、slimOversized、supplementOn、supplement。'),
        default: DEFAULTS.modelPolicies, jsonArray: true,
      },
    ],
  },
];
