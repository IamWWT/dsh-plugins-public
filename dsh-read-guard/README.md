# dsh-read-guard

工具层凭据守卫。用宿主原生的 `ctx.tools.guard`（`ToolGuard`：同步、只有 deny 没有 allow）拦下
**读取本机凭据**的工具调用。不新增工具、不碰 UI、不改上游。

## 为什么要有它

`chief` 保留 `read` 是为了读图与读材料（见 `docs/DECISIONS.md` in `dsh-agent-presets`）。一旦
`read` 在，`~/.ssh/id_rsa`、`~/.aws/credentials`、`~/.dsh/agentgateway.env` 就都在可达范围内 ——
这不是「模型会不会乱读」的猜测问题，而是**提示词拦不住**的结构问题：persona 写「不要读凭据」
既占预算又不可验证，模型换个措辞就绕过了。

所以规则落到工具层：入口只有一个，守住入口才是可验证的。写进 persona 的那句话随之删掉。

## 拦什么

| 类别 | 判据 | 例 |
|---|---|---|
| 敏感目录 | 路径任一级目录名命中 | `.ssh` `.gnupg` `.aws` `.kube` `.azure` `.password-store` `.docker` |
| 敏感文件名 | 基名命中，**相对路径也拦** | `id_rsa` `id_dsa` `id_ecdsa` `id_ed25519` `.netrc` `.git-credentials` `.pgpass` `.htpasswd` |
| 密钥后缀 | 读模式，任意位置（**测试夹具目录除外**） | `*.pem` `*.key` `*.p12` `*.pfx` `*.keystore` `*.jks` `*.ppk` |
| 家目录根 | 只在读模式，且父目录恰为 `$HOME` | `~/.env` `~/.npmrc` |
| `~/.dsh` | 目录**整体豁免**（不再视为敏感路径）；仅目录下文件名像口令/凭据的仍拦，**配置文件放行** | 拦：`agentgateway.env` `tokens.json` `secrets.yml` `credentials.yaml` ✔ 放行：`~/.dsh/xxx` `~/.dsh/logs/*` `cordis.yml` |
| 系统 | 固定路径 | `/etc/shadow` `/etc/sudoers` `/etc/sudoers.d/*` |
| shell 命令 | 命令里有内容动词（`cat`/`grep`/`cp`/`>`…）**且**某个 token 命中上面的路径 | `cat ~/.ssh/id_rsa`、`cp ~/.aws/credentials /tmp` |

覆盖的工具：`read` `read_image`（读模式）、`write` `edit` `apply_patch`（写模式）、`bash` `pwsh`（命令行扫描）。

### 读写为什么不对称

- **读**：连 `*.key`/`*.pem` 都拦，`.env` 与家目录根规则生效 —— 威胁是**外泄**。
- **写**：不拦后缀、不拦 `.env` —— 「给项目生成本地自签证书」「写项目的 `.env`」是正常工作；
  往 `~/.ssh/authorized_keys` 写仍被**目录规则**拦住，这才是要防的污染。

例外：`test`/`tests`/`fixtures`/`examples`/`spec`/`testdata` 目录里的 `.pem`/`.key` 放行 ——
那里的证书是造出来的，拦了只会挡住 TLS 调试；`.env.example`/`.sample`/`.template`/`.dist`/`.schema`
同样放行（模板本来就该被读）。

## 边界：这是政策守卫，不是沙箱

写在前面，免得被当成安全边界：

- **绕得过去**：`cat ~/.ss?/id_rsa`、`F=~/.ssh/id_rsa; cat $F`、`python -c "open(...)"`、
  以及任何自带文件读能力的第三方工具/脚本，都不经过这里的判定。
- **不 stat、不 realpath**：判定只看路径字符串（guard 在每次调用前同步跑，IO 会让一次读变两次；
  且软链解析后仍要再判一遍）。代价是软链穿过也会漏。
- 它真正挡的是**无意识越界**：模型顺手 `cat ~/.ssh/id_rsa` 看看、`cat ~/.dsh/agentgateway.env`、
  把 `~/.aws/credentials` 拷去分析。这类占实际事故的绝大多数，且都是可以挡住的那一类。
  （0.2.0 起 `~/.dsh` 目录本身豁免，`grep -r` 扫 `~/.dsh` 不再被拒。）

需要硬隔离时用沙箱后端（`ctx.fs.sandboxMode`），不是这里。

## 为什么不做成可配置

规则写死在 `src/rules.ts`，由 `test/rules.test.mjs` 固定（62 条断言，每条配反例）。理由是这套
判据的价值来自「**跨 preset 一致**」：一旦可配，某份 preset 少配一项就会静默失效，而失效表现为
「一切正常」——最难发现的那种。要改规则就改代码 + 测试，让 diff 说话。

## 用法

无旋钮，装上即生效（`cordis.patch.yml` 只声明 `id`/`name`/`inject`）：

```bash
export PATH="$HOME/.local/share/pnpm:$HOME/.nvm/versions/node/v26.13.1/bin:$PATH"
cd ~/.dsh/profiles/web && pnpm add 'file:<本目录>/dsh-read-guard-0.2.0.tgz'
systemctl --user restart dsh-web
```

装好后宿主日志会有一行：

```
[dsh-read-guard] ready：read/read_image/write/edit/apply_patch 路径 + bash/pwsh 命令行
```

被拦时同样落一行 `[dsh-read-guard] denied <tool> → …`，可直接用来审计「谁在碰凭据」。

## 开发

```bash
node test/rules.test.mjs   # 62 条判定断言（纯函数，不启宿主）
node build.mjs            # 构建 + 门禁 + typecheck
npm pack                  # 出 tgz
```

门禁在 `build.mjs`：产物非空、五个关键导出真实存在、不许出现 `__ModuleLoader__`（本插件无 UI）、
包名与 `files` 一致。**没有另设 VERSION 常量** —— 版本单一事实源就是 `package.json`。

## 部署状态与离线包建议（2026-12-21 核实）

| 环境 | 状态 | 证据 |
|---|---|---|
| 3082 `web` profile | **当前装 0.1.0；0.2.0 已打包未安装**（`.dsh` 豁免，等统一安装 + 重启） | `~/.dsh/profiles/web/package.json`：依赖 `"dsh-read-guard": "file:…/dsh-read-guard-0.1.0.tgz"` 与 bundles 末项 `dsh-read-guard`；实体 `node_modules/.pnpm/dsh-read-guard@file+…/package.json` = `0.1.0`；3082 日志 `~/.dsh/logs/dsh-web.out.log` 有 `[dsh-read-guard] ready：read/read_image/write/edit/apply_patch 路径 + bash/pwsh 命令行` 与 `[dsh-read-guard] denied …`（含 `dsh-read-guard` 的行 127 处） |
| 1219 离线直跑包（13 插件） | **未装** | `dsh-deploy/offline/native/plugins.list`、`bundles.list` 均无 `dsh-read-guard`；1219 pkg 的 `dsh-home/profiles/web/package.json` 里 `grep -c dsh-read-guard` = 0 |

**建议**：下次重打离线直跑包时把它加进去（`dsh-deploy/offline/native/plugins.list` + `bundles.list` 各一行；tgz 7.7 KB，**无新增运行时依赖**：只用宿主 `ctx.tools.guard`、`inject: ['tools']`，无 client 模块/无 UI），代价≈0；**本轮未擅自改包**，也不建议在 1219 补丁里硬塞手工拷贝（离线机无 pnpm store，手工改 profile 依赖行 + node_modules 属受控例外的额外风险）。

**如要加，行为影响与代价**：

- Agent 侧行为改变：`read`/`read_image` 读、`write`/`edit`/`apply_patch` 写、`bash`/`pwsh` 命令行里碰到敏感路径会被**硬拒绝**（敏感目录/敏感文件名/非夹具目录的 `*.pem`、`*.key`、`*.p12` 等/家目录根的 `.env`、`.npmrc`/`~/.dsh` 里像凭据名的文件/`/etc/shadow` 等，完整清单见上文「拦什么」）。`~/.dsh` 目录本身已豁免。
- 0.2.0 起 `~/.dsh` 目录整体豁免：`ls ~/.dsh`、`grep -r token ~/.dsh` 这类命令**不再**被拒（0.1.0 会拒），`~/.dsh` 下文件名像凭据的文件（如 `cat ~/.dsh/agentgateway.env`）仍被拒。
- **政策守卫不是沙箱**：变量拼接、通配符混淆、带 IO 的第三方工具/脚本可绕；不 stat/realpath（软链可能漏）。硬隔离用沙箱（`ctx.fs.sandboxMode`），不是这里。
- 无旋钮：规则写死在 `src/rules.ts`、62 条单测固定（`test/rules.test.mjs`）——要改规则得改代码 + 测试。
- 对其它插件/离线包无依赖：不改上游、不新增工具、不改 UI。

## 配置（`cordis.patch.yml` 的 `config`）

三条都可缺省，**缺省即 0.2.0 行为**（内置规则不变）：

```yaml
- id: dsh-read-guard
  name: dsh-read-guard
  config:
    allowPaths:               # 追加放行（绝对路径或 ~ 开头）
      - ~/.dsh/work
      - ~/proj/certs
    denyPaths:                # 追加拦截，优先级最高
      - ~/proj/certs/private
    extraSensitiveDirs:       # 追加视为敏感的目录名
      - .vault
```

**优先级**：`denyPaths` > `allowPaths` > 内置规则 > 放行。

**安全约束**（违反时启动即报错，不静默忽略）：

- `allowPaths` 只能是绝对路径或 `~` 开头，相对路径直接拒绝。
- `allowPaths` **不能放行敏感目录根**（`~/.ssh`、`~/.gnupg`、`~/.aws`、`~/.kube`、
  `~/.docker`、`~/.dsh` 等），只能放行其下具体子路径——否则一条配置就能把全部凭据放开。
- `denyPaths` 命中时一律拦截，不受 `allowPaths` 影响。

改动 `config` 后需重启 `dsh-web` 才生效。
