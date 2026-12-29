# AGENTS.md — dsh-remote-files

父级规范：`../AGENTS.md`（monorepo 权威）与 `../docs/管理/CMP-插件开发规范.md`。本文件只记本插件特有约束。

## 硬约束

1. **路由只准走 `ctx.connection.fetch.register`（exact）**。禁止 `ctx.webServer.register({ kind: 'prefix' })`
   注册 `/api/remote-files…` —— webserver 最长前缀优先，会绕过宿主 `/api` 的 admission，
   等于把家目录匿名暴露在公网域名上。`inject` 必须保留 `connection`。
2. **路径围栏不可绕过**：任何新端点都要先 `guardExisting`（已存在）或 `guardExisting` + `guardNewChild`（待创建），
   不允许直接 `fs.*` 拼用户输入。围栏改动必须同步 `test/path-guard.test.mjs` 与 `test/smoke-test.mjs`。
3. **上传必须 streaming**（`requestBody: 'streaming'`），不得改回 buffered（会把整包读进内存，且受 300 MiB 上限）。
4. **v1 不做破坏性操作**：删除/重命名/改权限需先经用户确认并升次版本，附新的越界测试。
5. **版本五处同步**：`package.json.version` = `src/index.ts` 的 `VERSION` = tgz 文件名 = README/CHANGELOG 提及 = profile 依赖行。
   构建脚本带版本门禁，改版本不重新 bundle 会直接失败。
6. **文档只写现状**：改动后同步 README（能力表/限制）、`docs/管理/PP-项目计划.md`、`CHANGELOG.md`。

## 本机构建说明

插件目录的 `node_modules` 是指向同级插件依赖的本机符号链接（不入库）。其它机器需先 `npm install`
或设 `DSH_PLUGIN_TOOLS_DIR` 指向含 esbuild/typescript/@types 的 node_modules。
`node_modules` 已在 monorepo `.gitignore` 中，且不在 tgz 白名单里。
