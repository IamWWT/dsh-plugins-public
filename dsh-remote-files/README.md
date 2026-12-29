# dsh-remote-files

## 一句话定位

**在远端浏览器（手机 / 另一台电脑）里通过 DSH 界面浏览、下载、上传本机文件。**
入口：左栏「更多 → 文件传输」；鉴权沿用宿主 harness 浏览器 cookie（`dsh-auth-<authority>`），
所以手机用「更多 → 手机配对」扫码一次后，公网域名 `https://remote.example.com` 上直接可用。

## 能力

| 动作 | 路由（exact Fetch，宿主 `connection` 鉴权） | 说明 |
|---|---|---|
| 列目录 | `GET /api/remote-files.list?path=` | 目录在前、名称升序；条目上限 `maxListEntries` |
| 下载 | `GET|HEAD /api/remote-files.download?path=` | 流式 + `Range`/`206`；`Content-Disposition` 中文安全 |
| 上传 | `PUT /api/remote-files.upload?dir=&name=&overwrite=1` | **流式**写入（背压、无聚合上限），超 `maxUploadBytes` 即中止并清理临时文件 |
| 新建目录 | `POST /api/remote-files.mkdir` | body `{"dir":"…","name":"…"}`，非递归 |
| 健康检查 | `GET /api/remote-files.health` | 版本 / 家目录 / 根 / 上限 / 审计路径 |

**v1 不做**：删除、重命名、改权限、目录打包下载、断点续传。破坏性操作留到 v2，先把暴露面收窄。

## 安全边界（两条，缺一即失败）

1. **鉴权 = 宿主鉴权**。所有路由都通过 `ctx.connection.fetch.register(...)` 注册为 exact Fetch 路由，
   由宿主 `connection.admit(req)` 做 Host/Origin 与浏览器凭据校验，非 owner principal 一律 403。
   **禁止**改成 `ctx.webServer.register({ kind: 'prefix', path: '/api/remote-files' })`：
   webserver 是「exact 优先、其次最长前缀」匹配，插件注册更长的 `/api/<name>` 前缀会**绕过** admission，
   等于把家目录匿名挂在公网域名上（2026-10-28 实测：现有部分插件路由在公网**匿名 200**）。
2. **路径围栏**（`src/host/paths.ts`）。目标必须落在配置的某个 `roots` 内；判断前一律 `realpath`
   （拦符号链接逃逸与 `..` 组合）；命中 `deny` 名单（DSH 自身数据、`.ssh`、`.gnupg` 等）一律 403；
   列表里仍会显示这些条目但标 `blocked` 并给出原因，不静默隐藏。

审计：每次下载/上传/新建目录追加一行 JSON 到 `<dataDir>/audit.log`（时间、动作、路径、字节、来源 IP 与 UA 片段），
**不记录文件内容**，权限 `0600`。

## 配置（`cordis.patch.yml` 默认层，可在 `$DSH_HOME/settings.yaml` 覆盖）

| 键 | 默认 | 说明 |
|---|---|---|
| `roots` | `['~']` | 允许访问的根（支持 `~`）；启动时 `realpath` 归一 |
| `deny` | 见 patch 文件 | 单段名（任一段命中即拒）或相对家目录的路径前缀 |
| `maxUploadBytes` | `83886080`（80 MiB） | Cloudflare 免费版请求体上限 100 MB，留余量 |
| `maxListEntries` | `2000` | 超出截断并在响应标 `truncated` |
| `dataDir` | `''` → `$DSH_HOME/remote-files` | 审计日志目录 |
| `audit` | `true` | 是否写审计日志 |

## 安装（tgz，唯一方式）

```bash
cd dsh-plugins-public/dsh-remote-files && npm run check && npm pack    # 门禁 + 打包（改版本必升版本号）
cd ../deepseek-harness && DSH_HOME=~/.dsh pnpm dsh plugin --profile web add <abs>/dsh-remote-files-0.1.1.tgz
# 重启本体需用户同意：systemctl --user restart dsh-web
```

Windows 桌面版：`dsh.cmd plugin --profile desktop add <tgz>`，然后**托盘退出后重开**应用。

## 环境支持矩阵

| 环境 | 状态 | 说明 |
|---|---|---|
| Ubuntu 源码版（`~/.dsh` / profile `web`，本体 `127.0.0.1:3082` + Cloudflare Tunnel） | ✅ 目标平台 | 隔离实例与生产加载均按本文档验收流程执行 |
| Windows 官方桌面版（`~/.dsh` / profile `desktop`） | ⚠️ 静态门禁通过，**未实测** | 依赖宿主 `connection.fetch`（base bundle 提供）与 `sidebar.panellist.actions` / `shell.overlay` 插槽；桌面版无公网域名，手机访问场景不适用 |
| 手机浏览器 / 企微内置 WebView | ⚠️ 需真机验收 | `<a download>` 在 WebView 可能被拦截 → 面板提供「复制链接」到系统浏览器 |

## 已知限制

- **上传 80 MiB**（Cloudflare 免费版入站 body 上限 100 MB）。要更大需升级 CF 计划并同步调 `maxUploadBytes`。
- 单文件请求；不支持目录打包下载、断点续传、多选批量删除。
- 每次目录列举会逐条 `stat`（上限 2000 条），超大目录会截断。
- 只做文件传输，不提供「让 agent 读取上传文件」的自动提示；上传到会话工作区内即可被 agent 直接读到。

## 目录结构

```
dsh-remote-files/
├── src/index.ts          Host 入口（name/inject/apply/Config/VERSION）
├── src/host/             config / paths（围栏）/ routes（5 条 exact 路由）/ audit
├── src/client/           entry（插槽接线）+ file-panel（菜单项与全屏面板）
├── src/shared/           路由常量与响应类型（Host/Client 共用，纯类型）
├── scripts/              build.mjs（双端打包 + 产物门禁）/ typecheck.mjs
├── test/                 path-guard.test.mjs（围栏单测）/ smoke-test.mjs（端到端）
├── cordis.patch.yml      profile 默认配置层
└── docs/                 需求 / 设计 / 管理 / 测试
```
