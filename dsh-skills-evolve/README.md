# dsh-skills-evolve

Skills 自我进化：**每天定时扫描 skills 仓库，把确定性检查结果写成可审计台账，并投递摘要到会话**。

## 定位（先说清楚不做什么）

| 做 | 不做 |
|---|---|
| 复用宿主 `ctx.schedule` 注册每日任务（持久化、重启恢复、错过补投） | 不自己实现定时器 |
| 跑确定性检查：目录形状、Git 状态、双仓漂移、第三方计数 | **不自行调用 LLM**（铁律：唯一通道是会话投递） |
| 把每次运行写成台账（`$DSH_HOME/skills-evolve/runs/<runId>/`） | **不自动修改任何技能文件** |
| 定时投递提示词进会话，由 agent 判断并给人建议 | 不自动合并、不自动提交 |

## 台账（可审计）

```
$DSH_HOME/skills-evolve/
├── latest.json                 最近一次运行摘要
├── index.jsonl                 每次运行一行，只追加（统计/审计用）
└── runs/<runId>/
    ├── input.json              输入快照：仓路径、配置、HEAD
    ├── scan.json               每项检查的结果与计数
    ├── summary.md              人读摘要（投递正文也用它）
    └── decision.json           verdict：clean / needs-attention
```

`runId` 格式 `YYYYMMDD-HHMMSS`。**只追加不覆盖**，同一 runId 不会被重写。

## 与 dsh-scheduled-send 的关系

任务由本插件通过 `ctx.schedule.create` 注册，因此会**出现在 scheduled-send 的「定时任务」页**，
可直接看到状态、立即执行、打开会话、执行历史。本插件不重复实现 UI。

## 配置

```yaml
- id: dsh-skills-evolve
  name: dsh-skills-evolve
  config:
    stateDir: ""                    # 留空 = $DSH_HOME/skills-evolve
    repos:                          # 扫描目标（绝对路径，支持 ${VAR}）
      - "${SKILLS_CENTER}"
      - "${DSH_PRESETS}"
    time: "23:30:00"
    timeZone: "Asia/Shanghai"
    enabled: true
```

## 调用

```ts
await ctx.skillsEvolve.runNow()        // 立即跑一次，返回 { runId, reports, markdown }
await ctx.skillsEvolve.latest()        // 最近一次摘要
await ctx.skillsEvolve.listRuns(30)    // 最近 30 次
await ctx.skillsEvolve.readRun(runId)  // 单次台账全量
```

## 检查项

| id | 内容 | 判据 | 判红 |
|---|---|---|---|
| `shape` | 技能目录形状 | `SKILL.md` frontmatter 有 `name` 且等于目录名；仓里过半技能带 `skill.json` 时才要求它 | 是 |
| `git` | 工作区干净 | `git status --short` 为空 | 是 |
| `drift` | 双仓漂移 | 同名技能的 `SKILL.md` 内容一致（配置两个仓时才判） | 是 |
| `third` | 第三方计数 | `provenance.type ≠ original` 的数量（只读，不改） | 否（只报告） |
| `eval` | 消融用例覆盖 | 自研技能是否有 `evals/<name>/cases.json` | 否（只报告，缺用例点名） |

`eval` 只统计覆盖、不跑消融：跑消融要调 LLM，本插件不自行调用（dsh-plugins 铁律 3），
实际评测由投递到会话的提示词驱动，用 `skills-center/scripts/ablation.mjs` 执行。

## 附带技能

| 技能 | 用途 | 何时加载 |
|---|---|---|
| `skills/skills-evolve-scan/SKILL.md` | 解读台账：逐条判断「配置问题 / 内容过期 / 需要改技能」，给可核对建议 | 定时会话收到扫描结果后 |
| `skills/skills-evolve-propose/SKILL.md` | 把结论转成 patch 提案（UPDATE/ADD/MERGE/DELETE），五项必填 | **仅人明确要求出提案时**，定时会话不自动加载 |

提案硬约束：第三方技能一律不改；不整篇重写；删除必须有使用数据；只写分支或 `proposals/<日期>/`，不合 main。

## 验证

```bash
node scripts/build.mjs && node test/smoke-test.mjs
node scripts/typecheck.mjs
```
