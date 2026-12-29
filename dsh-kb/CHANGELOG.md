# CHANGELOG

## 0.5.4 — 2026-12-29 重新构建 DSH 0.4.0-rc.1 兼容改动

- 纳入 DSH 0.4.0-rc.1 兼容修复并重新打包；无新增用户可见功能。

## 0.5.3 — 2026-12-25

### 注释清零，设计理由归档

按 S1-10 R-16 清除源码、脚本、配置内的全部注释与文档字符串（门禁 `no_comments.py` 由 285 处归 0），无行为变更。
原注释承载的口径与取舍记于此；回滚：退回 0.5.2 tgz 重装。

**形态与入口**

- 单包多出口：`src/index.ts` 是 DSH 原生入口（注册单一 `kb` 工具 + 可选 systemPrompt 引导），`src/cli.ts` 是 `kb` 子命令。
- `defineTool` 从宿主 `@deepseek-ai/dsh-tools`（peer）动态引入并做结构兜底；宿主缺该模块时退化为恒等函数，工具描述本身已含使用引导，`systemPrompt` 服务缺失时同样优雅降级。
- 插件 id = profile 条目 id = settings 命名空间；`VERSION` 跟随 `package.json`，构建门禁校验该行。
- 索引缓存：同一根 3 秒内复用，避免同一会话多次工具调用各扫一遍库。
- `src/core/exports.ts` 是 core 公共出口，供 Pi 扩展 / MCP 薄壳 / 脚本复用，不含宿主依赖。

**路径与库根**

- 库根优先级：显式入参 → `DSH_KB_ROOT` → `DASH_KB_HOME` → `~/.dsh-kb/data` → 按候选顺序取第一个像 vault 的目录；与 memory-on-demand 技能同一套口径，避免两处漂移。
- 设了环境变量就认它，即使不可用也由 `assertVault` 报错，不静默换库。像 vault = 有 `.obsidian/` 或 `00-索引/`。
- 审计根：显式入参 → `DSH_KB_AUDIT_ROOT` → KB 根被改写时取同级 `audit` → `~/.dsh-kb/audit`。测试 / 隔离改 KB 根时审计跟着走，不污染真实库。
- recovery 根：显式入参 → `DSH_KB_RECOVERY_ROOT` → `~/.dsh-kb/audit/recovery`。

**文档生命周期（`forget` / `restore` / `status`）**

- `forget` 不删除：先把原文（含 frontmatter 与 sha256）写进 recovery 记录，再移除库内文件；任一步失败都不丢正文，记录本身是审计凭证。
- 记录与恢复都用「同目录临时文件 + fsync + rename」，避免半截文件被当成有效记录 / 文档。记录格式带 `RECOVERY_VERSION`，不兼容变更时升它，`restore` 拒绝未知版本。
- 目标与记录路径都必须在各自根内（相对路径不得以 `..` 开头），并核对软链真实路径，防「库内软链指向库外」。
- `restore` 遇到目标已存在直接拒绝，绝不覆盖人工重新写过的内容；记录状态 `restored` 后拒绝二次恢复。记录含原文，仅内部 / 审计用，不进 `status` 输出。
- 恢复时写回原权限位与 mtime。

**读闸门（`kb load`）**

- 只读：不改库、不写审计。默认预算 2000 字符、最多 4 张卡、单卡摘要 600 字符、低于 80 字符的截断就不装。
- 候选按固定顺序排队：无条件优先的偏好卡 → topic 项目卡 → 最近沉淀；审计型记录（推送日志一类流水）不进读闸门。
- 预算给了就必须是正整数；0 或负数会无声不装卡，故直接报错而不是悄悄回默认。预算满后逐一列出装不下的原因，比静默截断更可核对。
- 长度按码点计（中文 / emoji 记 1）。

**写前校验（`kb write-check`）**

- 只读，只回答结构问题（目录、README、frontmatter），不判断内容价值。可写顶层目录为 `00-索引` / `01-偏好` / `02-项目` / `06-沉淀` / `07-领域`。
- `type` 必须是 init 模板生成或现行库在用的值，新增类型先登记到目标目录 README 再进白名单；格式为小写连字符 slug。
- 写到哪一层就要求哪一层有 README（写 README 本身跳过自己那层）；同名 / 去扩展名后同名（md 与 html 同 id）都算撞车；正文 wikilink 必须都能解析。
- 流水账目录允许文件名带日期；其余禁日期、版本号、final / new / copy 一类批次标记。

**索引、体检与检索**

- 建索引一次遍历产出文档表与链接图，其余能力都基于它。围栏代码块先剥离，避免把示例里的 `[[...]]` 当链接；表格里转义的 `\|` 仍视为别名分隔符。
- 目标解析顺序：全路径 → 小写全路径 → 唯一 basename；歧义（多篇同名）不猜，返回 null 由调用方报错或记断链。
- 体检规则集中在一处，CLI 与 DSH 工具共用。历史日记按「旧路径原文保留」，模板占位链接不算断链；索引 / 日记 / 模板 / 收集箱天然可无入链；学习 / 研究材料天然少入链只做提示。过期判定只在指定目录生效，已结束 / 已停用文档不判过期。
- 检索为纯本地加权，全路径优先，天然规避 basename 重名歧义；空查询 = 按 mtime 排序。语义与跨库召回不在此配置，由模型直接调 `mcp__engivault__evault_search`；委托提示只追加在人读输出末尾，`--json` 仍是命中数组，不掺提示、不加信封。

**初始化与脚本**

- `kb init` 只写目录契约与最小 README / 模板，不写业务内容；已存在文件不覆盖，非空目录需 `--force`。目录 README 必须带 `directory`（相对库根），否则目录契约审计判失败。
- 随包模板覆盖同名程序化内容：Markdown 才是格式真源，改模板不用改代码；缺任何基础模板都拒绝生成残缺 vault。
- `scripts/install.sh`：构建 + 类型检查、打 tgz 装进 profile、再校验 profile 里真有 dsh-kb（防 pnpm 半途失败的悬空链接）；默认只演练打印命令，`--apply` 才真装。先补齐 pnpm / node 的 PATH（profile 既有约束），两个目录存在才前置，不覆盖用户已有顺序。

## 0.5.2 — 2026-12-02

### kb init 生成的目录契约对齐 audit-kb-layout

- 现象：`kb init` 新建的 vault 跑 `ops/shared/audit-kb-layout.mjs` 报 18 项失败——12 个目录 README 缺 `directory` 属性、根 README 缺五个必填小节、`90-模板/目标模板` README 缺「子目录边界」。
- 修复：`init.ts` 增加 `dirFm()`，目录 README 一律写 `directory: "<相对路径>"`（根为 `.`）；根 README 补齐「本目录职责 / 应该放什么 / 不应该放什么 / 新建与命名规则 / 子目录边界」，并保留原「目录 / 开始使用 / 记忆准入」；`目标模板/README` 补「子目录边界」。
- 验收：`kb init --root <空目录>` 后 `audit-kb-layout` 0 失败、`kb lint` 无硬问题；现役 vault 不受影响（README 已存在，init 不覆盖）。

## 0.5.1 — 2026-12-02

### 删除已停用的记忆卡/经验卡模板

- 用户定规：停用模板不留在目录里。删除 `templates/vault/90-模板/记忆卡模板.md` 与 `经验卡模板.md`（0.5.0 曾是 deprecated 短桩），并从 `kb init` 的必需模板清单、冒烟测试清单、`90-模板/README.md` 的「已停用」条目里同步移除。
- 兼容性：已存在的 vault 里这两份短桩文件不会被 `kb init` 删除，需人工删除一次；删除后指向它们的 wikilink 会断链，应改为指向 `沉淀卡模板`。
- 沉淀卡模板与项目卡 v5 模板不变。

## 0.5.0 — 2026-12-02

### 卡片模板语义重构：沉淀卡合并、项目卡 v5

模板语义的破坏性调整，走 minor。旧卡不做批量迁移，新旧结构短期共存。

- **记忆卡 + 经验卡合并为沉淀卡**：新增 `90-模板/沉淀卡模板.md`，`type: evergreen-note`，用 `category` 的 `pitfall`（踩坑避险）/ `rule`（标准做法）/ `insight`（认知规律）区分，消除两套字段（`kb-note`/`review_after` vs `insight`/`maintained`）造成的重复建卡与填串字段。
- **沉淀卡正文四节**：核心结论（一句话）→ 适用边界（成立条件 + 反例/失效条件）→ 标准做法/避坑指南（insight 可省略，严禁贴大段日志）→ 证据与溯源（来源日记/周报 + 关联项目卡，严禁「见历史记录」）。每节用 `<!-- 【AI 严格执行规范】… -->` 写死填充口径与就地覆盖规则。
- **项目卡升到 project-card/v5**：删除 `关键证据` 的 commit/文件/命令崇拜、`完成判据` 的可复跑命令与 `进展判断` 废话字段；改为五节：本质目标（AI 保护区）/ 当前状态（AI 就地覆盖区）/ 关键里程碑（只记业务结果，倒序 3-5 条）/ 下一步与验收标准（与 `next` 一致，业务视角）/ 关联指针（≤3）。
- **frontmatter 去掉失效语法**：删除 `review_at: "{{ISO 时间}}"`、`review_after: "{{今天+30天}}"` 等 Obsidian 模板引擎不支持或易错的动态字段，统一用 `updated: "{{date:YYYY-MM-DD}}"`。
- **旧模板改为短桩**：`记忆卡模板.md`、`经验卡模板.md` 保留文件但标 `status: deprecated`，说明已合并到沉淀卡，并给旧→新字段映射表，避免既有 wikilink 断链。
- **双轨备选（未采用）**：另一种方案是记忆卡只留命令/配置/步骤、经验卡只留结论/误区对比/边界/溯源；本次不执行，仅记录以备后续评估。
- **同步**：`kb init` 必需模板清单、`02-项目`/`06-沉淀` 目录说明与 `00-索引` 记忆架构口径同步到新结构；`write-check` 的 `ALLOWED_TYPES` 增加 `evergreen-note`（旧 `kb-note`/`kb-experience` 为兼容存量卡保留）。

## 0.4.5 — 2026-12-02

### 周期模板划清 AI 汇总与人类记录的边界

- 每日模板改为固定六小节：今日目标 → 推进 → 决策 → 阻塞 → 身体与健康 → 随手记；删除「明日第一件事」「当日总结」，整篇日记终结于「随手记」。
- 「今日目标」加入溯源指令：AI 生成 / 初始化当天日记前，先读前一日「阻塞」与未闭环项，提炼为今天最优先的 1-3 条目标。
- 「随手记」明确为人类专属保留区：AI 严禁写入、追加、覆盖或移动；周复盘必须从本周日记的「随手记」与「阻塞」提炼经验。
- 四份周期模板统一写保护口径：更新每日笔记时只操作 `## 今日目标` 至 `## 身体与健康`，`## 随手记` 及其下方内容原封不动保留。
- 周复盘、月报、年度总结按新结构对齐；`04-周期/README` 的「应该放什么」同步新六小节口径。
- 周复盘新增「身体与健康追踪」，月报新增「健康与精力规律」，年度新增「身体与长期底线」「未完成与主动放弃」。
- AI 执行规范改为 HTML 注释写入模板：Obsidian 预览不显示，agent 仍可读取。

## 0.4.4 — 2026-12-02

### init 生成的目录规范补表格转义规则

- `00-索引/目录规范.md` 的「文档与链接」补一条：表格里的双链别名必须写成 `[[目标\|别名]]`，行内代码里的 `|` 同样写成 `\|`。原因是 `|` 与表格列分隔符同形，不转义会把一格切成两列、后面的列再被表头数量截掉。
- 新库不再从模板继承这个坑；配合 0.4.3 的「表格内双链未转义」体检项形成闭环。

## 0.4.3 — 2026-12-02

### 表格内双链的列分隔符

- 新增体检项「表格内双链未转义」：表格行里 `[[目标|别名]]` 的 `|` 会被当成列分隔符，双链被拆成两列、多出的列还会被表头数量截掉。现在逐篇逐行报出（含正文行号），并给出应改成的 `[[目标\|别名]]`。
- `normalizeTarget` 显式把 `\|` 归一成别名分隔符：此前靠"反斜杠→斜杠→去尾斜杠"的副作用才勉强解析正确，换成别的路径写法就会留下尾部反斜杠。
- 随包 `templates/vault` 与现有库的表格双链统一补上 `\|`（模板 2 个文件、库 15 个文件）。

## 0.4.2 — 2026-12-01

### `kb init` 完整模板集与项目卡每日快照

- `templates/vault/` 现作为 init 的模板真源，包含 17 个模板文件：`90-模板` 全量基础模板（项目卡、记忆卡、每日/周复盘/月报/年度、经验卡、目标模板 README + 8 类目标模板）以及 `09-目标/目标总览.md`。
- init 启动时校验随包模板必需清单；模板缺失直接失败，不生成残缺 vault。
- 项目卡增加 `synced_at`、`git_branch`、`git_head`、`git_dirty`、`git_dirty_files`、`stale_after_days: 1`；明确项目仓才是实时真源，多 Agent 先落仓内证据，由每日负责 Agent 统一同步。
- `--force` 只补缺失文件；用户已有内容、规则、模板与 `.obsidian/app.json` 不覆盖。

## 0.4.1 — 2026-11-30

### `kb init` 全量基础模板与项目卡快照基线

- `templates/vault/90-模板/` 补齐现有库全部 17 个模板文件：每日/周复盘/月报/年度总结/经验卡、项目卡/记忆卡、目标模板 README 与 8 类目标模板；增加 `09-目标/目标总览.md`。
- 将模板 Markdown 作为随包真源，`init` 递归装载；若 npm 包缺少 `templates/vault/` 则显式失败，避免静默生成不完整 vault。
- 项目卡模板改为快照：记录 `synced_at`、git 分支/HEAD/dirty 状态及 dirty 文件路径；每日同步，时间戳跨日即过期；项目仓才是实时真源，多 Agent 先写仓内证据，由每日负责 Agent 统一同步，`status/next` 需人确认。
- `--force` 只补缺失文件；已有用户 README、目录规则、项目卡、笔记与 `.obsidian/app.json` 必须逐字保留。

## 0.4.0 — 2026-11-30

**定位收窄：dsh-kb = `~/.dsh-kb` 记忆库的记忆核心（结构 / 校验 / 本地检索 / 生命周期 / 读闸门 / 写边界）。**
EngiVault 的索引构建、刷新、systemd 托管与 CLI 桥整体移出本插件；语义 / 跨库召回由模型直接调
`mcp__engivault__*`（`evault_search` / `get_note` / `related` / `similar` / `status` / `get_block`，支持 `vault` 参数）。

### 删除（越界部分）

- **源码**：`src/core/managed.ts`（运行时资产物化 + systemd 单元 + timer 探测）、`src/core/evault.ts`
  （子进程 `evault search` 桥 + 刷新策略配置）、`src/core/recall.ts`（keyword/semantic/auto 路由与降级合并）。
- **随包资产**：整个 `runtime/`（`config.template.json` / `refresh.py` / `systemd/` / `managed.json`），
  并从 `package.json` 的 `files` 移除。
- **CLI 子命令**：`engivault-install`、`engivault-refresh`、`evault-config`（含帮助文本、`HELP_BY_CMD` 条目、
  core 导出、`--shell` / `--seed` / `--dry-run` / `--pre-push` 选项）。
- **Host `apply`**：不再物化运行时资产、不再写 `engivault-refresh.env`（`syncRefreshPolicy` 与全部
  `materializeRuntime` 调用删除）；`cordis.patch.yml` 删除 `engivault` 配置段。
- **检索模式**：`--mode`（CLI）与工具 `mode` 参数整体移除；`--json` 恢复**命中数组**，不再返回召回信封
  （`mode/backend/degraded/notes/hits` 一并消失）。
- **测试**：`test/engivault-runtime-test.mjs`、`test/recall-test.mjs`、`test/evault-live-test.mjs` 删除；
  `npm run test:evault` 脚本删除。

### 新增（记忆核心）

- **`kb init` 补齐可迁移规范**：初始化除原有根 README、记忆架构、项目卡/记忆卡模板外，
  现在还生成 `00-索引/目录规范.md`（12 个目录职责、命名、README 层级、wikilink、写前检查）
  与 `00-索引/Agent工作入口.md`（vault 根解析、读取/写入边界；**不写死**机器路径、服务地址或个人偏好）。
  根 README 与 `00-索引/README.md` 改为链接这两份规范，新迁移 vault 不再需要手工补导航。
  `--force` 补齐时跳过已有人工文件，不覆盖用户自己的规则。

- **`kb load`（读闸门，只读）**：`kb load [--topic K] [--budget N] [--json]`。固定顺序：
  `01-偏好/工作方式` → `01-偏好/决策习惯` → 与 topic 匹配的 `02-项目/*.md` → 最近 2 篇 `06-沉淀/*.md`。
  硬约束：最多 4 篇、单篇正文截断 ≤ 600 字、总字符 ≤ budget（默认 2000）；超出上限或预算的进 `skipped[]`
  并带原因，不做部分截断。`--json` 返回 `{ topic, budget, used, cards[{id,title,type,path,excerpt,chars}], skipped[{id,reason}] }`；
  人读输出逐卡标题 + 摘要，末行给预算用量。
- **`kb write-check <路径|id> [--body-file] [--json]`（写前校验，只读）**：violations = 目录缺 README、
  目录不在允许写清单（`00-索引`/`01-偏好`/`02-项目`/`06-沉淀`/`07-领域`）、frontmatter 缺 title/type/未闭合、
  type 非法（需小写 slug 且在 `ALLOWED_TYPES` 内）、文件名带日期/版本号/final·new·copy、与现有文档同名
  （含 md/html 同 id）；warnings = 正文 wikilink 断链、title 超 40 字、未提供正文。返回
  `{ ok, path, violations[], warnings[] }`，`ok=false` 表示不该写（CLI 退出 1）。
- **`kb drop --id <id> --reason <文本>`（丢弃审计）**：追加 `~/.dsh-kb/audit/context-drop/YYYY-MM-DD.jsonl`
  `{id, reason, at}`；同 id 同日只记一条（幂等）；不删任何 KB 内容、不碰 recovery；缺 `--reason` 退出 2。
  `DSH_KB_AUDIT_ROOT` 可覆盖审计根。
- **`kb status` 增加 `load` 段**：`{ droppedToday, lastDropAt }`（今日按 id 去重、最近一次丢弃时间）；
  同时移除 `evault`（索引/manifest/策略/handoffEnv）与 `runtime`（托管版本/timer）两段。
- **`kb` 工具新增只读命令**：`command=load`（参数 `topic`/`budget`）、`command=write-check`（参数 `path`/`body`）；
  工具 description 与 systemPrompt 引导同步改写（语义召回指向 `mcp__engivault__evault_search`）。
- **构建门禁**：`lib/` 出现 `engivault-install` / `engivault-refresh` / `evault-config` / `systemctl` /
  `systemd` / `DSH_KB_EVAULT_` 即失败；`package.json files` 含 `runtime/` 即失败；CLI 子命令与 core 导出
  改为校验新的记忆核心命令（`load` / `write-check` / `drop` / `loadCards` / `writeCheck` / `recordDrop` / `dropStats`）。

### 变更

- 人读 `kb search` 末尾固定追加一行委托提示：`需要语义/跨库召回时改用 mcp__engivault__evault_search（vault 参数可选库）`；
  `--json` 仍是命中数组，不加信封、不掺提示。
- `kb status` 人读输出新增「读闸门（load / drop 审计）」段，并提示语义召回改走 MCP。
- `package.json` 描述改为"记忆核心"，版本 `0.3.3 → 0.4.0`；`src/index.ts` 的 `VERSION` 同步。

### 测试

- 新增 `test/memory-core-test.mjs`（并入 `npm test`）：临时 vault + 临时审计根，覆盖 `load` 的默认顺序
  / 单篇 600 字截断 / topic 匹配项目卡 / 4 篇上限 / 预算不足进 skipped、`write-check` 的每条 violation
  （目录白名单、目录缺 README、缺 title/type、type 大写与不在清单、日期/版本号/final、同名与 md-html 同 id、
  frontmatter 未闭合）与每条 warning（wikilink 断链、title 超长、未提供正文）、`drop` 的审计落盘/去重/
  不删内容/不碰 recovery、`status` 的 `load` 段，以及 CLI 的 `--json` 契约与退出码（0/1/2）。
- `test/smoke-test.mjs` 与 `test/recovery-test.mjs` 同步：删除 semantic/auto/evault-config/托管运行时断言，
  新增 `--mode` 已移除（退出 2）、`status` 无 `evault`/`runtime` 段、`load` 与 `write-check` 工具调用、
  `drop` 去重与"不删内容"断言。

## 0.3.3 — 2026-11-28

### 新增

- **运行时资产随包分发（`runtime/engivault/`）**：`config.template.json`（两组键，见下）、托管 `refresh.py`、
  `systemd/engivault-index.{service,timer}`、`managed.json`（版本标记）。以前这些是手工放在
  `~/.dsh-kb/toolsets/engivault/` 的外置文件，升级插件或换终端不会带走。
- **配置分成两组键**：EngiVault 自己的 `vault/command/index/model/refreshEveryHours/refreshAfterChanges/
  checkIntervalMinutes/ageMinChanges`（由 refresh.py 与 evault 消费）；**dsh-kb 自己的运行时策略** `dshKb.{enabled,prePush,prePushMode}`
  （默认 `true/true/"rebuild"`）。策略不塞回 EngiVault、不改其代码；老配置缺 `dshKb` 块时只补缺键，
  已有键（含用户手改的策略）一律不覆盖；早期顶层的扁平 `enabled/prePush/prePushMode` 归并进 `dshKb` 并从顶层移除。
- **写盘语义**：资产（refresh.py/systemd/managed.json）只在版本落后或缺失时写，版本一致 = 零写入；
  `config.json` 只在「不存在→按模板创建」或「缺 `dshKb` 策略键→补键（仅一次）」时写，EngiVault 的键永不改。
- **`kb engivault-refresh --pre-push`**：按 `dshKb.prePush` / `prePushMode` 决定刷不刷（`off`/false 跳过）、
  按阈值（`check`）还是忽略阈值立即重建（`rebuild`）。pre-push 钩子改用这个模式，不再写死 `--force`。
- **`kb engivault-install [--dry-run] [--force] [--json]`**：物化资产 + 写 `~/.config/systemd/user` 单元 +
  `daemon-reload` + `enable --now engivault-index.timer`；`dshKb.enabled=false` 时改为 `disable --now`（timer 完全跳过）；
  `--force` 版本相同也重写资产（修被手工改坏的 refresh.py / 单元），仍不动 config。幂等，`--dry-run` 只打印。
  macOS/Windows 只物化并打印 launchd / cron / schtasks 等价做法，不假装能装调度。**不重启 DSH**。
- **`kb engivault-refresh [--force|--seed] [--json]`**：跑托管刷新器（缺文件先物化）。`--force` 忽略阈值与最小间隔（内容哈希无变化仍不重建，与旧脚本同语义），
  供 pre-push 门禁复用，不再依赖 `~/.dsh-kb/toolsets` 里的手工脚本路径。退出码沿用刷新器（0/2/4/5）。
- **`kb status` 新增「EngiVault 运行时（插件托管）」段**：运行时目录、托管版本（与包内是否一致）、
  `config.json` 是否存在、刷新器是否存在、**`dshKb` 运行时策略（enabled·prePush·mode）**、systemd 单元是否写全、
  timer 是否 active；`--json` 落在 `runtime` 字段（含 `policy` / `policySource`）。

### 变更

- **Host `apply` 启动时自动物化** `~/.dsh-kb/toolsets/engivault/`：缺目录就建、缺 `config.json` 才从模板复制、
  资产按 `managed.json` 版本更新，**永不覆盖已有配置**；失败只 `console.warn`，不阻塞 `kb` 读。
- 托管 `refresh.py` 允许 `command` 写裸命令名（走 `PATH` 查找，内部 `shutil.which`）；去掉了读入后从未使用的
  `keepPrevious`。阈值与锁行为不变，重建仍调 `evault index` + `evault verify`。
- `kb engivault-install` 在 `DSH_KB_SYSTEMD_DIR` 被覆盖（测试/暂存目录）时**不调 systemctl**：那些单元 systemd 读不到，
  调 `enable --now` 只会动到真实 timer。
- 构建门禁新增：`runtime/engivault/` 五个资产必须存在且可解析、`managed.json` 必须有 `version`、
  `config.template.json` 必须同时含 EngiVault 八个键与 `dshKb` 三个策略键、`package.json files` 必须包含 `runtime/`、
  CLI 必须含两个新子命令、core 必须导出 `materializeRuntime/installManagedUnits/runtimeStatus/readPolicy`。

### 测试

- 新增 `test/engivault-runtime-test.mjs`（并入 `npm test`）：临时 `DSH_KB_TOOLSETS_DIR` + `DSH_KB_SYSTEMD_DIR`，
  覆盖资产齐备（含 `dshKb` 策略块且不平铺进 EngiVault 键空间）、首次物化、`--dry-run` 不落盘、幂等不重写、
  **已有 config 不被覆盖**、老配置只补策略缺键、用户手改策略不被覆盖、`--force` 修复资产、版本升级只换资产、
  `kb status` 契约（含策略）、`engivault-install` 单元落位与重复安装与 `enabled=false` 跳过 timer、
  `engivault-refresh --force` 真跑（假 evault 记调用）、未到间隔跳过、
  `--pre-push` 的三档（prePush=false / mode=off 跳过；mode=check 按阈值；mode=rebuild 立即重建）、坏配置退出 2。
  全程不写生产库、不调 systemctl。

## 0.3.2 — 2026-11-28
- EngiVault 运行时配置优先从 `~/.dsh-kb/toolsets/engivault/config.json` 读取；profile/env 只做覆盖。


## 0.3.1 — 2026-11-28
- 刷新策略支持从 systemd 环境变量回填；profile 默认 0 不再覆盖外置频率。
- `kb search` 有 EngiVault 时默认 auto；status 展示策略。


## 0.3.0 — 2026-11-28

### 新增

- **检索模式 `--mode keyword|semantic|auto`**（CLI 与 `kb` 工具同一套）：默认 `keyword` 保持旧行为（纯本地加权、不调 EngiVault）；
  `semantic` 只走 EngiVault；`auto` 本地偏弱（0 命中或 top score < 8）时才补语义，EngiVault 命中在前、本地未覆盖的补在后。
- **EngiVault 只读桥**（`src/core/evault.ts`）：子进程 `evault search --json`，配置来自 profile config `engivault.*`
  或环境变量 `DSH_KB_EVAULT_BIN/INDEX/MODEL/TIMEOUT_MS`；缺 index/model 跳过且不报死，失败/超时/无命中一律降级本地并在结果里写明原因。
  EngiVault 的 vault 相对路径映射为 dsh-kb doc id，按文档去重后回填本地元数据（回填不到标 `inIndex=false`）。
  **不写回 KB、不复制索引**。
- **命中带来源与分数分解**：每条命中新增 `source`（local/engivault）、`path`（原始路径）、`breakdown`（本地各因子 / EngiVault 的 lexical/semantic/structural/rrf）。
- **`kb forget <id> --reason`**：把文档移进 `~/.dsh-kb/audit/recovery/<时间戳>-<id>.json`（原路径、frontmatter 原文、全文、原因、时间、sha256、权限位、mtime），
  先原子写记录再移除原文件；不删除、可恢复；绝对路径/`..` id/软链出库一律拒绝。
- **`kb restore <recovery-id>`**：校验 sha256 后原子写回原相对路径；目标已存在拒绝覆盖，已恢复记录拒绝二次执行（记录留作审计）。
- **`kb status`**：库根、文档数、lint 硬问题、recovery 计数与最近 5 条（不含正文/原因）、EngiVault 命令/索引/模型、索引 manifest（build_time 与规模）、
  索引根与库根是否一致、刷新策略三元组。
- **EngiVault 刷新策略外置配置**：`engivault.refreshEveryHours` / `refreshAfterChanges` / `checkIntervalMinutes`（等价 `DSH_KB_EVAULT_REFRESH_*`），
  `0` = 该触发关闭。dsh-kb 不常驻、不自行重建，只用 **`kb evault-config [--shell|--json]`** 把
  `EVAULT_BIN/INDEX/MODEL` 与 `EVAULT_REFRESH_*` 交给外置刷新器。
- `kb` 工具新增 `command=status`（只读、不含正文），使会话内也能看到 EngiVault 索引与刷新策略（否则 profile config 里的策略键无人消费）。

### 变更（对调用方有影响）

- **`auto/semantic` 的 `--json` 输出改为信封**：`{ mode, backend, degraded, notes, localHits, evaultHits, hits }`；
  `keyword` 模式的 `--json` 仍是命中数组（兼容）。DSH 工具 `kb command=search` 恒返回信封。
- 本地命中新增 `source/path/inIndex/breakdown` 字段（纯增量，排序与权重不变）。
- `lib/cli.js` / `lib/index.js` / `lib/core.js` 构建改带 `charset: utf8`（规范 §2.3 必须项），产物里中文不再被转义成 `\uXXXX`。
- 构建门禁补新子命令与 core 导出断言（`recallVault` / `forgetDoc` / `restoreDoc` / `buildStatus` / `resolveEvaultConfig` / `toRefreshEnv`）。

### 测试

- `test/smoke-test.mjs`：补 `--mode` 与 `forget/restore/status/evault-config` 的 CLI 覆盖、工具信封与降级断言。
- `test/recall-test.mjs`（新）：keyword 不调桥、auto 强/弱命中、semantic 成功/抛错/无命中/全被过滤、来源与分解、过滤与去重、limit、根不一致提示。
- `test/recovery-test.mjs`（新）：forget 记录字段与去重、restore 字节一致与二次恢复拒绝、冲突不覆盖、越界/伪造/sha 不符拒绝、status 不泄露正文、刷新策略契约与非法值 loud fail。
- `test/evault-live-test.mjs`（新，`npm run test:evault`）：真实 EngiVault 冒烟，未配置自动跳过；只读校验库内 744 个文件 mtime/size 未变。

### 约束

- 仍不写正文；`writeEnabled` 恒为 false；`forget/restore` 只在 CLI，不注册 DSH 写工具。
- 不改 EngiVault 仓、不安装、不重启服务。

## 0.2.0 — 2026-11-28

### 变更（破坏性）

- **DSH 工具面合并为单一 `kb` 工具**：删除 `kb_list` / `kb_search` / `kb_get` / `kb_links` / `kb_lint` 五个独立工具；统一用 `kb` + `command` 参数，与 CLI `kb <command>` 共用同一 core。
- 旧工具名不再注册；依赖旧工具名的提示词/脚本需改为 `kb command=...`。

### 新增

- `kb init [--root dir] [--force] [--json]`：初始化编号目录契约、根 README、记忆架构、项目卡/记忆卡模板；已有文件不覆盖。
- `kb root` 已有，继续作为路径诊断入口。

### 说明

- 读操作仍只读；写仍走 `kb-memory` 协议。
- `kb init` 只建结构，不写个人内容；企业内网可离线初始化。

## 0.1.2 — 2026-11-28

### 新增

- `kb root [--root dir] [--json]`：只解析并输出当前知识库根（含 `exists` / `looksLikeVault`），用于诊断“为什么读到了旧库”；不要求目录存在。
- `kb --help` 的命令表补 `root`；`kb help root` 可看单项。

### 说明

- CLI 仍只有一个根可执行 `kb`，子命令 `list/search/get/links/lint/root/help`；`kb_*` 是 DSH 工具函数名，不是 CLI 命令。

## 0.1.1 — 2026-11-26

### 新增

- `scripts/install.sh`：项目内一键安装（构建 → 打包 → 装 profile → 校验悬空链接），
  支持 `--apply` / `--restart` / `--link-cli`，自动补齐 pnpm 11 与 node ≥22 的 PATH

### 变更

- **默认库位置改为 `~/.dsh-kb/data`**（原库由 `$DEEPSEEK_ROOT/data/dsh-kb` 迁入）。解析优先级更新为：
  `--root` / 插件 `kbRoot` → `DSH_KB_ROOT` → `DASH_KB_HOME` → `~/.dsh-kb/data` → `$DEEPSEEK_ROOT/data/dsh-kb` → `~/dsh-kb`
- 无环境变量时，按上述候选顺序取**第一个存在的 vault**；都不存在才报错并指向默认路径（避免静默换库）
- README / `kb --help` / `cordis.patch.yml` 注释同步新口径


## 0.1.0 — 2026-11-26

首个可用版本：只读工具层，不动库结构。

### 新增

- `src/core/`：零宿主依赖的索引/链接图/检索/体检实现
  - 路径 id 寻址（`02-项目/xxx`），basename 仅在唯一时兜底，歧义报错并列候选
  - wikilink 与相对 md 链接解析；围栏代码块内示例不计
  - 检索加权：标题 12 / 路径 6 / 标签 5 / type 4 / 正文 1，多词 AND
  - 体检：断链（含豁免）、孤儿、过期、缺 README、顶层目录越界、basename 重名
- `src/index.ts`：DSH 插件入口，注册 `kb_list` / `kb_search` / `kb_get` / `kb_links` / `kb_lint`，并注入 order 420 的行为引导 section
- `src/cli.ts`：`kb` 单一可执行，子命令 `list/search/get/links/lint/help`，每个子命令独立 `-h`，支持 `--json`
- `lib/core.js`：core 公共出口，供 Pi 扩展 / MCP 壳 / 脚本复用
- `scripts/build.mjs`：esbuild 打包 + 产物门禁（导出名、VERSION 一致性、CLI shebang）
- `test/smoke-test.mjs`：临时 fixture 覆盖索引/检索/体检/CLI 退出码/插件注册面

### 修正（相对参考脚本 kb-lint.mjs）

- 孤儿判定改为全量建索引后统一判，消除"结果依赖遍历顺序"的漏报
- basename 兜底不再取第一个匹配，歧义一律报错，避免断链被误判为已解析

### 约束

- 只读；不生成 `index.md` / `log.md`；不要求 OKF `type` 必填

### `kb init` 全量基础模板与项目卡快照基线

- `templates/vault/90-模板/` 补齐现有库全部 17 个模板文件：每日/周复盘/月报/年度总结/经验卡、项目卡/记忆卡、目标模板 README 与 8 类目标模板；增加 `09-目标/目标总览.md`。
- 将模板 Markdown 作为随包真源，`init` 递归装载；若 npm 包缺少 `templates/vault/` 则显式失败，避免静默生成不完整 vault。
- 项目卡模板改为快照：记录 `synced_at`、git 分支/HEAD/dirty 状态及 dirty 文件路径；每日同步，时间戳跨日即过期；项目仓才是实时真源，多 Agent 先写仓内证据，由每日负责 Agent 统一同步，`status/next` 需人确认。
- `--force` 只补缺失文件；已有用户 README、目录规则、项目卡、笔记与 `.obsidian/app.json` 必须逐字保留。
