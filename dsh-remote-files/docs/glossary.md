# 术语表 — dsh-remote-files

| 术语 | 含义（本插件语境） |
|---|---|
| **admission** | 宿主 `connection.admit(req)`：对 `/api` 请求做 Host/Origin 围栏 + 浏览器凭据（`dsh-auth-<authority>` cookie）校验，是唯一鉴权入口 |
| **exact Fetch 路由** | `ctx.connection.fetch.register({ path, methods, requestBody, fetch })` 注册的精确路径路由；走 admission，非 owner principal 一律 403 |
| **prefix 路由** | `ctx.webServer.register({ kind: 'prefix' })`；webserver 最长前缀优先，`/api/<name>` 这类前缀会绕过 admission |
| **围栏（guard）** | `src/host/paths.ts`：`roots` 白名单 + `realpath` + `deny` 名单；越界一律 403 |
| **blocked** | 列表中可见但不可进入/不可下载的条目（符号链接逃逸、命中拒绝名单），附 `blockedReason` |
| **streaming 上传** | `requestBody: 'streaming'`：请求体以带背压的流交给 handler，无聚合上限（buffered 有 300 MiB 上限且全量进内存） |
| **配对** | 手机首次访问公网域名时用「更多 → 手机配对」扫码，把 launch token 换成 origin 级 cookie；本插件不重复实现配对 |
