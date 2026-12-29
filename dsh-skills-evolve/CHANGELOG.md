# CHANGELOG — dsh-skills-evolve

## 0.1.0

- 首次实现：复用 `ctx.schedule` 注册每日任务；确定性扫描（形状/ Git / 漂移 / 第三方计数）；
  `$DSH_HOME/skills-evolve/` 台账（latest + index.jsonl + runs/<runId> 四件套）；
  `ctx.skillsEvolve.runNow/latest/listRuns/readRun` 对外方法；smoke-test 6 组断言。

## 0.2.0

- 新增工具 `skills_evolve_run`：agent 可直接调用跑扫描（此前只有 `ctx.provide` 的服务，定时提示词里的「调用 runNow()」对 agent 不可执行）。
- 定时提示词改用工具名；`inject` 增加 `tools`。
- smoke-test 增加工具注册与可执行断言。

## 0.2.1

- 修复：任务已存在时只做幂等跳过，导致升级后仍投递旧提示词；现在 prompt 变化会 `edit` 同步。
- smoke-test 增加「提示词升级同步」断言。

## 0.2.4

- 修复两处宿主契约错误（都会在 apply 阶段抛错、导致整个插件不激活）：
  - 工具缺 `output.render`/`output.schema` → `TypeError: Cannot read properties of undefined (reading 'render')`
  - `parameters` 写成 JSON Schema 的 `{type:'object',...}` → `JsonSchemaError: parameters.type must be a value schema object`
  - 正确写法：`parameters: {}`（扁平参数表）+ `output: {schema, render}`
- smoke-test 增加上述两条契约断言（此前 fake ctx 不校验 schema，所以没抓到）。

## 0.2.5

- 修复：包内 `skills/` 从未被宿主加载（定时提示词要求加载 `skills-evolve-scan` 却加载不到）。
  现在插件自挂一个 `SkillFilesystem` 实例，把包内技能根发布出去（`providerName: skills-evolve`,
  `bundledSkillDir` = 包内 `skills/`）。路径由 `import.meta.url` 相对解析——**换机器、换 DSH_HOME
  都成立**，不依赖本机绝对路径，也不需要用户手工建软链。

## 0.2.6

- 修复 0.2.5 的致命错误：`@deepseek-ai/dsh-skill-filesystem` 是**具名插件导出**（`name`/`inject`/`apply`），
  取 `.default` 得到 undefined → `ctx.plugin` 抛 `invalid plugin`，**整个 DSH 实例启动失败**。
  现在优先取命名空间本身，并校验 `apply` 存在，缺失只跳过发布不中断启动。

## 0.2.8

- 修复技能发布从未生效：`SkillFilesystem.apply` 依赖 `ctx.skills.registerProvider`，
  插件未声明 `skills` 依赖时该服务为 undefined，挂载静默失败。`inject` 补 `skills`。
- 发布成功/跳过都打日志（此前成功时无任何输出，无法判断是否生效）。

## 0.2.9

- 修复技能发布根本原因：宿主包 `@deepseek-ai/dsh-skill-filesystem` **只在 harness 运行时提供**，
  插件的 profile 里解析不到（实测 `ERR_MODULE_NOT_FOUND`），此前 `ctx.plugin(SkillFilesystem)`
  从未成功。改为自包含实现：用宿主公开的 `ctx.skills.registerProvider` 直接注册 provider，
  `list()` 读包内 `skills/` 目录、`get()` 返回正文，不依赖任何宿主包。
- smoke-test 增 provider 断言（列出两个技能 + get 返回正文）。
