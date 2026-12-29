# CHANGELOG — dsh-read-guard

## 0.3.0 — 2026-12-24 规则可配置

用户要求「这种规则应该可以方便用户自由配置」。

- 新增 `config.allowPaths` / `denyPaths` / `extraSensitiveDirs` 三个配置项，缺省即 0.2.0 行为。
- 优先级 `deny > allow > 内置规则 > 放行`；`allowPaths` 命中后短路后续内置规则。
- 安全约束：`allowPaths` 拒绝相对路径、拒绝放行敏感目录根（`~/.ssh`、`~/.dsh` 等），
  违反时**启动即抛错**，不静默忽略。
- 测试 62 → 76 条，新增 14 条策略断言（含三条拒绝根、相对路径拒绝、命令行同样受控）。
- 配置入口是 profile 的 `cordis.patch.yml`（DSH 标准设置面），不需要额外的 UI 插件。

## 0.2.0 — 2026-12-24 `~/.dsh` 目录豁免

用户要求：`.dsh` 目录不再被当作敏感路径拦截（宿 0.3.0-rc.4 → 0.4.0-alpha.1 升级后，
agent 需正常读写 DSH home 下的 profile/会话/日志）。

- **豁免**：`judgePath` 不再对 `~/.dsh` 整体判命中；`judgeCommand` 去掉「token 等于 `~/.dsh`
  目录即命中」的特例。`read ~/.dsh/xxx`、`ls ~/.dsh`、`grep -r token ~/.dsh` 均放行。
- **不放松**：`~/.dsh` 下文件名像凭据的仍拦（`secrets*`/`tokens*`/`credentials*`/`auth*`/含
  token/secret/credential/password 的名字/`*.env`），类别由 `dsh` 改为 `cred`；`~/.dsh` 下的
  密钥后缀（`*.key`/`*.pem`…）由原有密钥规则继续拦。`.ssh`/`.aws`/`.gnupg`/`.kube`/`.docker`/
  `.netrc`/`.git-credentials`/`id_*`/家目录根 `.env`/`.npmrc`/`/etc/shadow` 等**全部不变**。
- 新增敏感文件名 `.credentials.yaml`（原先只靠 `.dsh` 规则或后缀碰巧拦，现明确列入）。
- 测试：62 条断言（原 47 条）。新增：`~/.dsh/xxx` 放行、`~/.ssh/id_rsa` 仍拦、`~/.aws/credentials`、
  `~/.gnupg/...`、`~/.netrc`、`.credentials.yaml` 仍拦、`cat ~/.dsh/agentgateway.env` 仍拦、
  `ls ~/.dsh` / `grep -r token ~/.dsh` 放行。

## 0.1.0 — 2026-12-11 首版

起因：`chief` 按裁定保留 `read`（读图/读材料），`read: true` 随之把整机任意路径纳入可达范围；
persona 里写「不要读凭据」既拦不住也占预算。按项目口径**规则落入工具层**，本插件用宿主原生
`ctx.tools.guard` 守住入口。

- 覆盖面：`read`/`read_image`（读模式）、`write`/`edit`/`apply_patch`（写模式）、`bash`/`pwsh`（命令行扫描）。
- 判据：敏感目录（`.ssh`/`.gnupg`/`.aws`/`.kube`/`.azure`/`.password-store`/`.docker`）、
  敏感文件名（`id_*`/`.netrc`/`.git-credentials`/`.pgpass`/`.htpasswd`）、密钥后缀（读模式）、
  家目录根的 `.env`/`.npmrc`、`~/.dsh` 凭据、`/etc/shadow` 等、`gh/hosts.yml`。
- **读写不对称**：写不拦密钥后缀与项目 `.env`（生成证书、写项目配置是正常工作），
  往 `~/.ssh` 写仍由目录规则拦住。
- 反误伤：测试夹具目录（`test`/`tests`/`fixtures`/…）里的 `.pem`/`.key` 与 `.env.example` 系列放行。
- 缺 `ctx.tools.guard` 时**抛错而非静默降级** —— 守卫不生效却照跑，等于让人以为拦住了。
- 测试：`test/rules.test.mjs` 47 条断言（每条判据配反例 + 假宿主验证守卫真的挂上）。
- 构建门禁：产物非空 / 五个导出存在 / 无 `__ModuleLoader__` / 包名与 `files` 一致。

已知边界（README「边界」节）：政策守卫不是沙箱；变量拼接、通配符混淆、第三方自带 IO 均可绕过。
