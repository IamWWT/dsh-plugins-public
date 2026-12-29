# dsh-skills-evolve 工作契约

- 只读扫描 + 写自己的台账；**不得修改任何技能文件**，不得自动提交/合并。
- 不自行调用 LLM（dsh-plugins 铁律 3）；需要模型判断的部分以提示词投递到会话。
- 调度只走宿主 `ctx.schedule`；不要另建定时器。
- 台账只追加不覆盖；`stateDir` 默认 `$DSH_HOME/skills-evolve`，不写仓内。
- 改完必跑：`node scripts/build.mjs && node test/smoke-test.mjs && node scripts/typecheck.mjs`。
