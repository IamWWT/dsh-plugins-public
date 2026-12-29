# Native Compaction & Context Budget for DSH (dsh-gateway-compaction)

`dsh-gateway-compaction` is a [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH)
plugin for **native context compaction and budget management**. Since 2.0 it is provider-neutral: it
installs a middleware (`native-compaction.js`) on the public `ctx.llm` waterfall that only handles calls
with `purpose === 'compaction'`. It does **not** wrap `globalThis.fetch`, does not rewrite session-title
calls, and never writes provider-private wire fields. Chunked map-reduce, iterative merging, recent-tail
retention (`keepRecentMessages` / `keepRecentTokens`) and provider/model routing (`modelPolicies` /
`summaryRoute`) are all configurable from the plugin settings page.

The Chinese [`README.md`](./README.md) is the default on GitHub. This file is `README.en.md`.
The 1.x fetch-rewriting narrative that used to live here is archived in
[docs/history/归档-20261013.md](docs/history/归档-20261013.md) (historical evidence, not a manual).

## Current capabilities (2.1.1)

| Capability | Behaviour | Code |
|---|---|---|
| Compaction-only middleware | Installed on the `llm/stream` waterfall; only `purpose === 'compaction'` calls are handled. With `enabled: false`, or (when `matchAll: false`) a model outside `models`, the call passes through untouched | `index.js`, `native-compaction.js` |
| Summary reasoning effort | `effort` (default `off`; picked only among the levels the model declares, falling back to `none`/`minimal`/`low`); a non-empty `compactionEffort` is sent verbatim on every summary call (for models that think by default but advertise no levels) | `native-compaction.js` |
| Summary output budget | Final merge cap = `max(maxTokensFloor, chunking.mergeMaxTokens)` (default 8192), bounded by `min(chunking.maxOutputTokens, (window − headroom)/3)` | `native-compaction.js` |
| Bounded chunking + iterative merge | Over-budget input is split losslessly by token (including a single oversized message) → per-chunk extraction (`EXTRACT_PROMPT`) → iterative merge (`MERGE_PROMPT`, `maxMergeRounds` default 8) | `native-compaction.js` |
| Recent-tail retention | `chunking.keepRecentMessages` (default 10 messages) + `chunking.keepRecentTokens` (default 4096 tokens) are fed raw into the final merge call, bypassing extraction | `native-compaction.js` |
| Preprocessing | `slimOversized` + `preprocessing.*`: reasoning dropped and tool arguments/results clipped **in the temporary summary input only**; durable events and session logs are untouched | `native-compaction.js` |
| Gateway throttling tolerance | `betweenCallsMs` (default 1500 ms) spaces calls; `retries` (default 2) with `retryDelayMs` (default 1000 ms) exponential backoff; connection-layer failures (bare `TypeError` / `ECONNRESET` / socket hang up, traced through `cause`) are retryable; overflow, output saturation and connection resets trigger a halve-and-retry of that slice without dropping source text; `maxStreamInputTokens` (default 0 = unlimited) is for constrained gateways | `native-compaction.js` |
| Degrade, don't fail | A slice that still fails after retries becomes a placeholder marker and the run continues; a failed or non-converging merge falls back to the partial summaries; `maxChunks` / `maxCalls` (default 128 / 256) stay fatal safety valves | `native-compaction.js` |
| `/gateway-compact` | Manual summary compaction through the host's official durable transaction (lossy; raw events stay queryable); `command.enabled` defaults to on | `transactions.js` |
| `/clear-context` | Zero-LLM hard reset (a fixed-template summarizer replaces the model-visible history); `command.newContext.enabled` defaults to **off** | `transactions.js` |
| Automatic fallback without a built-in engine | `autoCompaction.*`: for presets that do **not** mount `@deepseek-ai/dsh-compaction-basic`, `agent/pre-step` compacts proactively at `thresholdRatio × window` (default 0.9), and the terminal-request waterfall compacts and lets the agent loop retry on `CONTEXT_WINDOW_EXCEEDED` (`maxOverflowRetries` default 1, counter reset when the session goes idle). That waterfall is `agent/request-finish` (failure under `reason.failure`) in DSH 0.4.0 and `agent/request-error` (failure under `failure`) in 0.3.x; both are listened to. Presets with a built-in engine are never touched; `decideBuiltInCompaction` treats an undecidable case as "has engine" | `transactions.js`, `index.js` |
| Settings page | "Plugins → dsh-gateway-compaction → Config": 8 functional groups (4 "common" open by default, 4 "advanced" collapsed) plus per-provider/model overrides (JSON); host tokens and primitives only, with a header summarising summary model/budget/gateway interval and visible draft/save state | `src/client.js`, `ui-fields.js` |

- **Window resolution**: `chunking.contextWindows["provider/model"]` > `chunking.contextWindows[model]` >
  `ctx.llm.resolveModelInfo()`'s `context.contextWindow` > `chunking.fallbackWindow` (default 32768, plus
  one warning line). An unknown window no longer aborts compaction — the configured fallback is used.
- **Configuration plumbing**: host `configForms` (namespace `gateway-compaction`) + `slots`
  (`plugins.bundle.config`). Every field of the plugin's `Config` is `.volatile()`, so a saved value is
  used by the next compaction task without restarting the host.
- **Main summary instruction** still comes from the host's `@deepseek-ai/dsh-compaction-basic` (this
  plugin only appends `supplement`); `EXTRACT_PROMPT` / `MERGE_PROMPT` are this plugin's own chunk and
  merge prompts (constants at the top of `native-compaction.js`).

## Configuration

Current hosts (0.2.1-rc.3; unchanged since alpha.2) no longer load `$DSH_HOME/settings.yaml` (on this machine that file no
longer exists; its values are archived as `settings.yaml.imported` and were migrated into profile
entries). Machine-level configuration lives in the profile's `cordis.patch.yml` entries. This plugin's
own `cordis.patch.yml` only registers the plugin (`config: {}`); all defaults are declared by the
`Config` schema in `config.js` and are editable on the settings page.

| Group | Keys (defaults) |
|---|---|
| top level | `enabled`(true), `matchAll`(true), `models`([]), `effort`(off), `compactionEffort`(empty), `maxTokensFloor`(8192), `slimOversized`(true), `supplementOn`(true), `supplement`, `sampling.temperature`(null), `summaryRoute.{provider,model}`, `modelPolicies`([]) |
| `chunking.*` | `enabled`(true), `contextWindows`({}), `fallbackWindow`(32768), `chunkRatio`(0.65), `chunkMaxTokens`(4096), `mergeMaxTokens`(8192), `maxChunks`(128), `keepRecentMessages`(10), `keepRecentTokens`(4096), `headroomTokens`(2048), `safetyRatio`(0.1), `tokenSafetyFactor`(1.2), `maxOutputTokens`(16384), `maxStreamInputTokens`(0), `betweenCallsMs`(1500), `maxMergeRounds`(8), `maxCalls`(256), `retries`(2), `retryDelayMs`(1000), `timeoutMs`(120000), `totalTimeoutMs`(5400000) |
| `preprocessing.*` | `dropReasoning`(true), `maxToolArgumentChars`(2000), `maxToolResultChars`(12000) |
| `command` | `enabled`(true), `newContext.enabled`(false) |
| `autoCompaction.*` | `enabled`(true), `thresholdRatio`(0.9), `retainRatio`/`retainTokens`, `summarizationProvider`/`summarizationModel`, `maxTokens`(65536), `headroomTokens`(32768), `maxOverflowRetries`(1) |

`config.js`'s `validateRelations` enforces: the `summaryRoute` and `autoCompaction.summarization*`
provider/model pairs must be set together or left empty together; every `modelPolicies` entry needs both
provider and model and must be unique.

> Naming history: the plugin was formerly `dsh-qwen38-gateway-compaction` and was renamed to
> `dsh-gateway-compaction` on 2026-09-19. Version history is in [CHANGELOG.md](./CHANGELOG.md); the 1.x
> "rename the `settings.yaml` section" upgrade step is obsolete (host settings moved to profile entries).

## Install and upgrade (Ubuntu, profile `web`)

```bash
cd ${DEEPSEEK_ROOT}/dsh-plugins-public/dsh-gateway-compaction
npm run build                 # generates client.js from src/client.js + ui-fields.js (with product gates)
npm test                      # see "Build and tests" below
npm pack                      # produces dsh-gateway-compaction-<version>.tgz
```

- **Bump the version on every repack**: with an unchanged version pnpm considers the lockfile
  `integrity` still current and does not re-extract, leaving a stale layout behind.
- **Upgrade order**: update the profile's tgz reference first, install inside the profile second, delete
  the old tgz third — all three in one step, otherwise any `pnpm install` fails on the dangling reference.
- **Taking effect**: host-side changes require `systemctl --user restart dsh-web` (with the user's
  consent); `client.js` changes only need a page reload.
- Remove: `dsh plugin --profile web rm dsh-gateway-compaction` (on this machine `dsh` is not on
  `PATH`; point `DSH_CLI` at the CLI explicitly, as described in the workspace's `docs/linux.md` §1.3).
- This machine's installed version: the `web` profile dependency points at
  `dsh-gateway-compaction-2.1.1.tgz`; on 2026-11-12 it was installed and `dsh-web` was restarted,
  and the 3082 page shows v2.1.1 with 8 settings groups.

## Build and tests

- **Build**: `npm run build` → `scripts/build-client.mjs` (reads `src/client.js` + `ui-fields.js`, writes
  the root `client.js`, and asserts group/field structure, `__ModuleLoader__`, the plugin id, no top-level
  `import/export`, and `node --check`). Run on 2026-11-12 it printed
  `client.js written (39706 bytes, 8 groups, 49 fields) and gates passed`.
- **Tests**: `npm test` = `node --test test/*.test.mjs` + `node test/native-compaction.mjs` +
  `node test/auto-rescue.mjs` + `node test/ui-render.mjs`. Run on 2026-11-12 on this machine it passed
  end to end (exit 0): `node --test` 14 passing (`host.test.mjs` — real Cordis + `LlmRuntime`
  load/hot-read; `native.test.mjs` — 13), `native-compaction.mjs` PASS, `auto-rescue.mjs` 36 passed,
  `ui-render.mjs` 30 checks passed.
- **Caveat**: the `check` script declared in `package.json` points at `scripts/check.mjs`, which does not
  exist (`npm run check` fails with `MODULE_NOT_FOUND`). The current gates are `npm run build` +
  `npm test`.

## Environment support matrix

| Environment | Shape | Support | Notes |
|---|---|---|---|
| This Ubuntu machine (profile `web`, DSH source build 0.2.1-rc.3) | user systemd `dsh-web` (127.0.0.1:3082) + system unit `cloudflared` (Cloudflare Tunnel); relay/3083 removed 2026-10-26 | **2.1.1 verified** | The 2.1.1 tgz is in the profile dependency line and the service was restarted; the 3082 page shows v2.1.1, 8 settings groups, and no console errors; isolated profile `gcui` (3182) passed render/save acceptance; `npm run build` / `npm test` are green locally |
| Windows desktop (`~/.dsh`, profile `desktop`) | official desktop app (managed by Electron) | **Not tested on Windows** | Cannot be verified from this Ubuntu machine, so no Windows capability claim is made here; differences are expressed through config keys only |

The plugin contains no OS / hostname / path detection branches; environment differences are expressed
through config keys only. The shared convention lives in the parent repo's
`docs/管理/CMP-环境兼容规范.md`.

## Documentation index

| File | Content |
|---|---|
| [docs/README.md](docs/README.md) | Documentation overview and reading paths |
| [docs/FILE_INDEX.md](docs/FILE_INDEX.md) | Full documentation navigation entry |
| [docs/glossary.md](docs/glossary.md) | Plugin-specific glossary |
| [docs/需求/BRD-002-native-compaction.md](docs/需求/BRD-002-native-compaction.md) | Requirements and acceptance for the 2.0 native rewrite |
| [docs/设计/ODD-001-设置页重设计.md](docs/设计/ODD-001-设置页重设计.md) | 2.1.1 settings-page information architecture, interaction, visual rules and evidence |
| [docs/管理/PP-项目计划.md](docs/管理/PP-项目计划.md) | Progress record (incl. 1.x→2.0 history and incident root causes) |
| [docs/管理/PP-002-native-compaction-计划.md](docs/管理/PP-002-native-compaction-计划.md) | 2.0 implementation plan |
| [docs/分析/DAS-预设适用性.md](docs/分析/DAS-预设适用性.md) | Built-in preset applicability (1.3.x findings + current-state note) |
| [docs/分析/DAS-最小上下文预算.md](docs/分析/DAS-最小上下文预算.md) | Context budget derivation and automatic fallback semantics |
| [docs/分析/DAS-token预算硬切换.md](docs/分析/DAS-token预算硬切换.md) | Codex token-budget research and takeaways |
| [docs/history/归档-20261013.md](docs/history/归档-20261013.md) | Verbatim archive of the retired 1.x narrative (not a manual) |

## License

MIT, see [`LICENSE`](./LICENSE).

## Repository

This plugin lives in the public monorepo **[`IamWWT/dsh-plugins-public`](https://github.com/IamWWT/dsh-plugins-public)** under `dsh-gateway-compaction/`.

Directories follow the workspace root [AGENTS.md](../../AGENTS.md) ownership convention; the management root is written `<DEEPSEEK_ROOT>` (`.../deepseek/`). Historical deployment notes are not current machine state, and Bash/systemd commands apply to their own environment only.
