# AGENTS.md — dsh-plugins-public

`dsh-plugins-public/` 是 DSH 公开自研插件 monorepo；内部/私有插件在相邻的 `../dsh-plugins-private/`，不要把私有内容放进本仓。

## 跨项目事实

1. 本目录是独立 Git 仓；对每个插件目录操作前，先读该插件根目录的 `AGENTS.md`/`README.md` 与该插件 `package.json`。
2. `../deepseek-harness/` 是上游源码，只读：禁止修改其源码、配置、锁文件；只通过公开扩展点开发。
3. 每个插件目录一个 npm 包：源码在 `src/`，构建产物 `lib/`/`dist/` 不入库（除非该插件有明确约定），测试在 `test/`，随包文档在 `docs/`。
4. 禁止插件间相互依赖；`@deepseek-ai/*`、React 类型由宿主 profile 提供。
5. 不写兼容垫片、不 monkey patch、不读私有路径；不自行调用 LLM API，唯一通道是宿主 `sessionController`。
6. Client 产物必须是非 ESM 自包含脚本，遵守各插件 `build` 门禁（`__ModuleLoader__`、无顶层 import/export）。
7. Host 侧 `ctx.*` 取用服务必须 `export const inject`；路由注册使用宿主公开 `webServer` 契约，读 body 必须传 `req`。
8. CSS 只用主题 token（`--dsw-alias-*`），不写死色值；禁用 `disabled` 静默屏蔽前置条件。
9. 不提交 secrets/凭据/私钥/本机密码；不把 `/home/...` 等本机路径写进新文档。
10. 版本同步：`package.json.version`、源码 `VERSION`（如有）、tgz 文件名、README/CHANGELOG 提及保持一致；重打包必升版本号。
11. 开发完成：`cd <插件目录> && pnpm check` 全绿 → `npm pack` → 安装验证（安装/重启需用户同意）。
12. 常见本机命令参考各插件自身文档；不要修改另一插件目录中的无关文件。
