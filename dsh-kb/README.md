# dsh-kb

`~/.dsh-kb` 记忆库的**记忆核心**：结构 / 校验 / 本地检索 / 生命周期 / 读闸门 / 写边界。
DSH 侧只注册一个只读 `kb` 工具，CLI 同名 `kb <command>`；两者共用同一 core。

不改动库的现有组织（Obsidian 编号目录、wikilink、README 层级契约），不引入 OKF 强 frontmatter。

**语义与跨库召回不在本插件里**：模型直接调 `mcp__engivault__*`（`evault_search` / `get_note` /
`related` / `similar` / `status` / `get_block`，支持 `vault` 参数选库）。dsh-kb 不建索引、
不注册定时任务、不调 `evault` CLI、不托管任何运行时资产。

## 边界（一句话版）

| 归属 | 内容 |
|---|---|
| **dsh-kb（本插件）** | 库结构契约、lint 校验、本地精确检索、`load` 读闸门、`write-check` 写前校验、`forget/restore` 生命周期、`drop` 丢弃审计 |
| **EngiVault（`mcp__engivault__*`）** | 通用检索层：索引构建、BM25 + 向量 + 结构三路融合、跨库召回、索引 manifest |
| 不归本插件 | 判断"该不该记"（准入在 `memory-on-demand`）、判断语义归属与事实真假（目录 README 是格式真源）、每轮自动注入 |

需要换措辞命中、语义相似或跨库召回时，用 `mcp__engivault__evault_search`；不要指望
`kb search` 兜住模糊查询。

## 记忆核心能力

### `kb load` — 读闸门（只读）

```bash
kb load [--topic <关键词>] [--budget <n>] [--json]
```

进入会话时按固定顺序装入"必须先知道"的少量卡，用硬预算压住上下文体积：

| 顺序 | 来源 |
|---|---|
| 1 | `01-偏好/工作方式` |
| 2 | `01-偏好/决策习惯` |
| 3 | 与 `topic` 匹配的 `02-项目/*.md` 卡（按 mtime 倒序） |
| 4 | 最近 2 篇 `06-沉淀/*.md` |

**硬约束**：最多 4 篇；单篇正文截断 ≤ 600 字；总字符 ≤ `budget`（默认 2000）。
超出上限或预算的卡进 `skipped[]` 并带原因 —— 不静默丢卡、不悄悄超预算、不做部分截断。

`--json`：

```json
{ "topic": "dsh-kb", "budget": 2000, "used": 638,
  "cards": [ { "id": "01-偏好/决策习惯", "title": "决策习惯", "type": "note",
               "path": "01-偏好/决策习惯.md", "excerpt": "…", "chars": 14 } ],
  "skipped": [ { "id": "06-沉淀/次新", "reason": "超出预算（已用 1988 / 2000 字，本篇需 600 字）" } ] }
```

人读输出逐卡给标题 + 摘要，末行给预算用量（`预算 2000 字 · 已用 638 字（剩 1362）· 装入 3 篇`）。
`topic` 为空时不装项目卡（偏好卡与最近沉淀照装）。

### `kb write-check` — 写前校验（只读）

```bash
kb write-check <目标路径|id> [--body-file <文件>] [--json]
```

写完之前先问一句"这篇该不该写"。**只判结构，不判内容真假与语义归属**。

| violations（`ok=false`，就不该写） | warnings（提醒，不阻塞） |
|---|---|
| 目录缺 README（父目录链上缺哪层报哪层） | 正文 wikilink 指向不存在的文档 |
| 目录不在允许写清单（`00-索引` / `01-偏好` / `02-项目` / `06-沉淀` / `07-领域`） | `title` 超过 40 字 |
| `frontmatter` 缺 `title` / 缺 `type` / 未闭合 | 未提供正文（跳过了 frontmatter 等校验） |
| `type` 非法（需小写连字符 slug，且在允许清单内） | |
| 文件名带日期 / 版本号 / `final`·`new`·`copy` 类批次标记 | |
| 与现有文档同名，或去扩展名后 id 相同（md 与 html 同 id 也算撞车） | |

返回 `{ ok, path, violations[], warnings[] }`；`path` 归一化成库相对、带扩展名的路径。
CLI 退出码：`0` 可以写、`1` 不该写（可直接当门禁）、`2` 用法错误。

`type` 允许清单在 `src/core/write-check.ts` 的 `ALLOWED_TYPES`（init 模板生成的类型 + 现行库在用值）。
新增类型先登记到目标目录 README，再加进清单 —— 不在代码里藏隐含词表。

正文来源：`--body-file` 优先；没给就读目标现有文件；两者都没有则只校验目录与命名，并给 warning。
工具侧 `command=write-check` 用 `path` + `body` 两个参数（同一条规则集）。

### `kb drop` — 丢弃记录（只审计）

```bash
kb drop --id <id> --reason <文本> [--json]
```

把"这轮不要了"记进 `~/.dsh-kb/audit/context-drop/YYYY-MM-DD.jsonl`，每行 `{id, reason, at}`。

- **不删任何 KB 内容、不碰 recovery**：drop 只是审计，遗忘仍走 `kb forget`。
- **同 id 同日只记一条**：重复调用幂等（返回 `duplicate=true`，不再追加行）。
- 缺 `--reason` 直接退出 2（没有原因的丢弃记录没有审计价值）。
- 审计根可用 `DSH_KB_AUDIT_ROOT` 覆盖（默认 `~/.dsh-kb/audit`）。

`kb status` 的 `load` 段回报 `{ droppedToday, lastDropAt }`（今日按 id 去重计数、最近一次丢弃时间）。

### `kb search` — 本地精确检索

```bash
kb search <关键词...> [--dir 前缀] [--type t] [--tag t] [--status s] [--limit n] [--json]
```

标题 12 / 路径 6 / 标签 5 / type 4 / 正文 1 加权子串匹配，多词 AND，标题全等 +20；
空串 = 按最近更新倒序。`--json` 输出**命中数组**（不是信封）：

```json
[ { "id": "06-沉淀/xxx", "title": "…", "type": "evergreen-note", "dir": "06-沉淀",
    "score": 19, "snippet": "…", "path": "06-沉淀/xxx.md",
    "breakdown": { "title": 12, "path": 6, "tag": 0, "type": 0, "body": 1, "exact": 0 } } ]
```

人读输出末尾固定追加一行委托提示（不进 JSON）：

```
需要语义/跨库召回时改用 mcp__engivault__evault_search（vault 参数可选库）
```

## 在四层记忆模型里的位置

现行分层见知识库 `00-索引/记忆架构.md`（时间/使用方式轴 M1–M4；冲突裁决另有 L0–L3 权威轴，本插件不参与裁决）。

| 层 | 载体 | 本插件是否覆盖 |
|---|---|---|
| M1 会话事实 | 各终端原始 session 日志 | **否**；由宿主会话检索工具与 `dsh-memory-gateway` 负责 |
| M2 整理真源 | `~/.dsh-kb/data` 唯一一份 | **是**：只读 `load/list/search/get/links/lint/root/status/write-check`，遗忘/恢复 `forget/restore`（只搬文件，不写正文），丢弃 `drop`（只记审计） |
| M3 项目现场 | 项目目录 `AGENTS.md`/`HANDOFF`/`docs`/git | **否**；库根之外的仓不进本插件索引，读现场用 `read`/`grep`/`git` |
| M4 工作上下文 | 每轮实际装配的 prompt | **间接**：`load` 给一份按预算裁过的卡包，不做自动注入 |

## 形态：一份 core，多出口

```
src/core/**            零宿主依赖：扫描 / frontmatter / 链接图 / 本地检索 / 校验 / 生命周期 / 读闸门 / 写边界
src/core/load.ts       读闸门：固定顺序 + 预算 + 截断 + skipped
src/core/write-check.ts 写前校验：目录白名单 / README / frontmatter / type / 命名 / 同名 / wikilink
src/core/drop.ts       丢弃审计：context-drop/*.jsonl，去重与统计
src/core/search.ts     本地加权检索（含分数分解）
src/core/recovery.ts   forget / restore / status（记录、原子写、越界校验）
src/index.ts           DSH 入口：单一只读 `kb` 工具（command=...）+ systemPrompt 行为引导
src/cli.ts             `kb` 子命令（单一可执行，不铺一堆 bin）
lib/core.js            供 MCP 壳 / 脚本复用（本插件自己的 MCP 壳尚未发布）
```

## 安装

### DSH（Ubuntu 源码构建侧）

项目自带安装脚本，构建 → 打包 → 装入 profile → 校验四步一次完成：

```bash
cd ~/Downloads/aigc/proj/deepseek/dsh-plugins-public/dsh-kb
./scripts/install.sh                 # 演练：只打印将执行的命令
./scripts/install.sh --apply         # 真装
./scripts/install.sh --apply --restart   # 装完重启 dsh-web
./scripts/install.sh --link-cli      # 顺带把 kb 软链到 ~/.local/bin
```

脚本自动：补 `pnpm 11` / `node ≥22` 的 PATH、定位 `dsh` CLI、调用 `pnpm dsh plugin --profile web add`、校验 profile `package.json` 与 node_modules 链接是否悬空。
可覆盖 `DSH_HOME` / `DSH_PROFILE` / `DEEPSEEK_ROOT`。

手工等价命令（脚本只是把它们串起来）：

```bash
node scripts/build.mjs --typecheck && npm pack
cd ../deepseek-harness && DSH_HOME=~/.dsh pnpm dsh plugin --profile web add <abs>/dsh-kb-0.5.4.tgz
systemctl --user restart dsh-web
```

profile config（bundle 的 `config` 段，`cordis.patch.yml` 是默认层）可覆盖：

```yaml
dsh-kb:
  kbRoot: ''        # 留空 = DSH_KB_ROOT → DASH_KB_HOME → ~/.dsh-kb/data（默认）→ $DEEPSEEK_ROOT/data/dsh-kb → ~/dsh-kb
  staleDays: 90
  maxResults: 20
  writeEnabled: false        # 只读实现，恒为 false，仅前向兼容占位
# 没有 engivault 段：语义检索是 mcp__engivault__* 的事，本插件不配、不建、不刷。
```

### CLI

```bash
cd ~/Downloads/aigc/proj/deepseek/dsh-plugins-public/dsh-kb
npm run build
./scripts/install.sh --link-cli     # 软链 kb + 提示 DSH_KB_ROOT
kb --help
```

## CLI

```
读命令（只读）
kb load         [--topic 关键词] [--budget n]
kb list         [--dir 前缀] [--depth n] [--flat] [--limit n]
kb search       <关键词...> [--dir] [--type] [--tag] [--status] [--limit]
kb get          <id> [--full]
kb links        <id> | --broken [--dir]
kb lint         [--stale-days n] [--quiet]
kb write-check  <路径|id> [--body-file 文件]
kb root         [--root dir] [--json]
kb status       [--recovery-root dir] [--stale-days n] [--json]

维护命令（只在 CLI，不是 DSH 工具）
kb init         [--root dir] [--force] [--json]
kb forget       <id> --reason <文本> [--recovery-root dir] [--json]
kb restore      <recovery-id> [--recovery-root dir] [--json]
kb drop         --id <id> --reason <文本> [--json]

kb help         [命令]
```

全局：`--root <dir>`、`--recovery-root <dir>`、`--json`、`-h`。
退出码：`0` 正常 / `1` lint 有硬问题或 `write-check` 判定不该写 / `2` 用法、路径不可用或维护命令被拒绝。

```bash
kb load --topic dsh-kb            # 读闸门：偏好 + 项目卡 + 最近沉淀
kb load --budget 3000             # 放宽预算
kb list --depth 1
kb search glibc --dir 06-沉淀
kb get 02-项目/agent-platform-suite
kb write-check 06-沉淀/新坑点 --body-file /tmp/draft.md
kb drop --id 06-沉淀/过期草稿 --reason "内容已被新方案取代"
kb links --broken
kb lint --json > /tmp/kb.json
kb status                         # 库 / lint / recovery / 读闸门审计
```

`kb init` 创建 `00-索引`…`09-目标`、`90-模板`、`attachments`，以及目录规范、Agent 工作入口、记忆架构、
目标总览和 `90-模板/` 全量基础模板：项目卡（project-card/v5）、沉淀卡（按 `category` 分 pitfall/rule/insight）、
每日/周复盘/月报/年度总结、目标模板（8 类），以及保留为 deprecated 短桩的记忆卡/经验卡（避免既有 wikilink 断链）；
已存在文件不覆盖，非空目录需 `--force`。不带 `--root` 时固定用
`~/.dsh-kb/data`，不受 `DSH_KB_ROOT` 影响；企业新库请显式 `--root`。

## DSH 工具

| 工具 | 用途 |
|---|---|
| `kb` | 统一只读入口，`command` 取 `load/list/search/get/links/lint/status/root/write-check`。与 CLI `kb <command>` 共用同一 core |

- **不新增写工具**：`init` / `forget` / `restore` / `drop` 只在 CLI，模型无法调用；`writeEnabled` 恒为 false。
- `command=load` 参数：`topic`（主题词）、`budget`（默认 2000）；返回与 CLI `--json` 同结构。
- `command=search` 返回命中数组（本地加权），不掺召回信封。
- `command=write-check` 参数：`path`（目标路径或 id）、`body`（待写正文，可省）。
- `command=status` 只返回计数、路径与时间（含 `load.droppedToday` / `load.lastDropAt`），不含任何正文，
  也不含 EngiVault 的索引/策略/运行时段。
- 插件同时注入一条 systemPrompt section（order 420）：先 `load` 读闸门、再 `search/get` 取明细；
  语义召回委托 `mcp__engivault__evault_search`；并声明只读、写前校验与豁免口径。
  宿主无 `systemPrompt` 服务时自动降级，不报错。

## 遗忘与恢复（recovery）

```bash
kb forget 06-沉淀/过期草稿 --reason "内容已被新方案取代"   # 移进 recovery，不删除
kb status                                                  # 看待恢复记录
kb restore 20261128T173015123Z-06-沉淀__过期草稿            # 原子移回
```

- **位置**：`~/.dsh-kb/audit/recovery/<时间戳>-<id>.json`（`DSH_KB_RECOVERY_ROOT` 或 `--recovery-root` 可改）；在库外，所以不会被索引、不参与 lint。
- **记录内容**：原绝对/相对路径、frontmatter 原文、全文、原因、时间、sha256、权限位、mtime。
- **顺序**：先原子写记录（同目录临时文件 + fsync + rename），再移除库内文件；记录写失败则原文件不动，删失败则回滚记录。任一步都不会丢正文。
- **越界拒绝**：只接受库内文档；绝对路径、含 `..` 的 id、软链指向库外的文件一律拒绝。
- **restore**：校验 sha256 → 同目录临时文件 + rename 写回 → 记录标记 `restored`（留作审计，拒绝二次恢复）；**目标已存在直接拒绝，不覆盖**人工重写的内容。
- **drop 与 forget 不同**：drop 只写 `audit/context-drop/*.jsonl` 审计，不搬文件、不删内容、不进 recovery。
- 不提供 `purge`：确认不要了再手工删 `audit/recovery/` 里的记录。

## 体检口径（与历史 kb-lint 对齐并修正）

- **断链豁免**：`04-周期/`（历史日记按规范保留原文）与 `90-模板/` 不算硬问题。
- **孤儿**：`00-索引`/`03-收集箱`/`04-周期`/`90-模板`/README 豁免；`07-领域` 只作提示。
- **过期**：仅 `01/02/06/07/09`；`status: done|deprecated|archived` 跳过。
- **重名**：basename 重复会让 wikilink 静默指错，`kb command=get` 遇到歧义**报错并列候选**，不猜。
- **表格内双链**：表格行里的 `|` 既是列分隔符、又是双链别名分隔符，所以别名必须写成 `[[目标\|别名]]`。未转义会报「表格内双链未转义」（含正文行号）：渲染器会把一格切成两列，多出的列再被表头数量截掉，内容静默消失。
- 修正了参考实现的两个缺陷：① 孤儿判定原先在遍历途中进行，结果依赖文件顺序（漏报）；② basename 兜底原先取第一个匹配，导致断链被误判为已解析。现在都是全量建索引后判定、歧义即报。

## 环境支持矩阵

| 能力 | Linux | macOS | Windows |
|---|---|---|---|
| 检索 / 阅读 / 链接 / 体检 / 状态 | 可用 | 可用 | 可用 |
| `load` 读闸门 / `write-check` 写前校验 | 可用 | 可用 | 可用 |
| `drop` 丢弃审计 | 可用 | 可用 | 可用 |
| forget / restore | 可用 | 可用 | 可用 |
| 语义 / 跨库召回 | 走 `mcp__engivault__*`（独立服务，不在本插件内） | 同左 | 同左 |

本插件不装调度、不建索引，因此没有平台相关的定时任务差异。

## 已知限制

- 不写正文：不提供 create/update/ingest/deprecate；沉淀走 `memory-on-demand` 协议（`dsh-agent-presets/app/skills/memory-on-demand/references/write-protocol.md`）。
  `write-check` 只做写前结构校验，不替你写文件。
- 本地检索只有**全路径/标题/正文加权子串**匹配 + frontmatter 过滤，无 BM25/向量；语义质量归 EngiVault。
- `load` 的 600 字/篇、4 篇上限是**硬约束**：长卡只给摘要，要看全文用 `kb get`。
- 文件名"带日期"按违规处理；`06-沉淀` 里历史遗留的日期前缀文件不会被改，只对**新写**生效。
- `forget/restore/drop` 是 CLI-only；`kb status` 不含正文，也不含遗忘/丢弃原因（原因只在记录文件里）。
- recovery 记录里保存全文副本，属敏感数据：按本机 home 权限管理，不入 git、不外发。
- `kb command=lint` 不检查 HTML 内容（只作为文档计入总数）。
- 本插件自己的 MCP 壳尚未发布，`lib/core.js` 已就绪可复用。

## 开发

```bash
node scripts/build.mjs --typecheck   # esbuild 打包 + tsc 类型检查 + 产物门禁（含边界门禁）
npm test                             # smoke + recovery + memory-core（全部用临时目录，不碰真实库）
npm run check                        # build --typecheck + npm test
```

门禁除了产物形状，还拦住越界：`lib/` 里出现 `engivault-install` / `engivault-refresh` /
`evault-config` / `systemctl` / `systemd` / `DSH_KB_EVAULT_` 一律失败；`package.json files`
包含 `runtime/` 也失败。要加回 EngiVault 运维能力，先改这条门禁并说清归属。
