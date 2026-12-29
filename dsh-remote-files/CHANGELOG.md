# CHANGELOG — dsh-remote-files

## 0.1.1 — 2026-12-25

注释清零，设计理由归档。按 S1-10 R-16 清除源码、脚本、配置内的全部注释与文档字符串（门禁 `no_comments.py` 由 140 处归 0），无行为变更。

- 原注释中的实现细节（路径参数不 resolve、待创建目标复检、上传临时文件、根集启动期固定、路由注册即 effect、审计串行追加、面包屑与绝对时刻、blocked 带原因）并入 `docs/设计/SAD-20261028-远端文件传输.md` §3.1。
- 回滚：退回 0.1.0 tgz 重装。

## 0.1.0 — 2026-10-28

首版（v1 只做「列目录 / 下载 / 上传 / 新建目录」，不做删除与重命名）。

- Host：5 条 exact Fetch 路由（`list` / `download` / `upload` / `mkdir` / `health`），全部经
  `ctx.connection.fetch.register` 注册，由宿主 `connection.admit` 做 Host/Origin 与浏览器凭据校验；
  不使用 `webServer` 前缀路由（会绕过 admission，公网匿名可访问）。
- Host：`src/host/paths.ts` 路径围栏——`roots` 白名单 + `realpath`（拦符号链接逃逸与 `..` 组合）+
  `deny` 拒绝名单；上传/新建目录先 `realpath` 父目录再拼单段名。
- Host：上传 `requestBody: 'streaming'`（背压、无聚合上限），超 `maxUploadBytes`（默认 80 MiB）中止并清理
  `.dsh-upload-*` 临时文件；同名默认 409，`overwrite=1` 覆盖。
- Host：下载流式输出，支持 `Range`/`206`/`HEAD`/`416`，`Content-Disposition` 带 RFC 5987 中文名。
- Host：审计日志 `<dataDir>/audit.log`（动作/路径/字节/来源，0600，不含文件内容）。
- Client：左栏「更多 → 文件传输」入口（`sidebar.panellist.actions`）+ 全屏面板（`shell.overlay`）；
  面包屑导航、上级/家目录、上传进度、同名覆盖开关、新建文件夹、复制下载链接（WebView 兜底）。
- 测试：`test/path-guard.test.mjs` 21 项 + `test/smoke-test.mjs` 31 项（端到端，含越界 403、符号链接逃逸、
  413、409、覆盖、中文名、Range、审计日志）。
