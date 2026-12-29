# TTM 隔离验证与回滚（dsh-desktop-stream）

## 1 隔离实例（不碰生产）

生产是 `~/.dsh` / profile `web` / `127.0.0.1:3082`（systemd `dsh-web`，公网经 Cloudflare Tunnel）。
验证一律用**独立 home + 独立端口**：

```bash
VAL=/abs/path/ops/validation/desktop-stream-20261028
mkdir -p "$VAL/home" "$VAL/pnpm-home"

# 1) 装 tgz 到隔离 home（沙箱里必须把 pnpm 的 store 指到可写目录）
cd dsh-plugins-public/dsh-desktop-stream && pnpm check && npm pack
cd ../../deepseek-harness
PNPM_HOME="$VAL/pnpm-home" DSH_HOME="$VAL/home" \
XDG_CACHE_HOME="$VAL/xdg-cache" XDG_CONFIG_HOME="$VAL/xdg-config" XDG_DATA_HOME="$VAL/xdg-data" \
node --import tsx/esm apps/cli/src/bin.ts plugin --profile web add <abs>/dsh-desktop-stream-0.4.0.tgz

# 2) 起实例（127.0.0.1:3093；日志里会打印带 token 的登录 URL）
PNPM_HOME="$VAL/pnpm-home" DSH_HOME="$VAL/home" ... \
node --import tsx/esm apps/cli/src/bin.ts web --port 3093 --no-open | tee "$VAL/server.log"
```

> 沙箱坑（实测）：`pnpm` 的 store 默认在 `$PNPM_HOME/store` 与 `~/.local/share/pnpm/store`，
> 只读会被 `EROFS` 挡住 —— 把 `PNPM_HOME` 指到工作区内目录即可（本项目 `.npmrc` 的 `store-dir` 不够，
> pnpm 11 优先用 `PNPM_HOME`）。

验收脚本：

```bash
cd ops/validation/desktop-stream-20261028
node validate.mjs "http://127.0.0.1:3093/?token=<token>"   # 0.1.0 首版：20 条断言
node measure.mjs  "http://127.0.0.1:3093/?token=<token>"   # 延迟/带宽/CPU

# 0.2.0 窗口模式验收（需先开一个验收窗口；脚本只允许关闭标题含 DSH-WINDOW-ACCEPT 的窗口）
DISPLAY=:0 xmessage -title "DSH-WINDOW-ACCEPT" -geometry 700x460+140+140 -fn fixed "DSH window-mode acceptance window" &
node validate-window-20261030.mjs "http://127.0.0.1:3093/?token=<token>"   # 23 条断言
```

**窗口模式前置**：`xdotool`（`sudo apt install xdotool`）。缺它时插件不崩：`/status.environment.windows.available=false`
+ 面板给可操作文案，整屏模式照常可用。`xprop`/`xwininfo`/`wmctrl` 都是可选增强。

## 2 上生产（需用户放行）

```bash
# 1) 构建 + 冒烟 + 打包（版本号必须与上次不同）
cd dsh-plugins-public/dsh-desktop-stream && pnpm check && npm pack

# 2) 安装（Ubuntu 源码版；CLI 不在 PATH）
cd ../..
cd ../deepseek-harness && DSH_HOME=~/.dsh pnpm dsh plugin --profile web add /abs/dsh-desktop-stream-0.4.0.tgz

# 3) 重启本体（**先征得用户同意**）
systemctl --user restart dsh-web

# 4) 验活
curl -s 127.0.0.1:3082/api/desktop-stream/status -b "<管理员 cookie>"   # 期望 ok:true + environment.ready
```

首次使用（用户侧）：

1. 打开 <http://127.0.0.1:3082> → 左栏页脚「🖥 桌面远程」；
2. 第二行「串流目标」默认已选中一个窗口（0.2.0 起默认窗口模式；整屏仍可选，但同机会镜像套娃）；
   它上面的**诊断条**（0.3.0 起）常显 `目标/分辨率/缩放/fps/编码/带宽/通道 RTT/解码`，卡的时候先看它；
3. 点「连接（只读）」→ 只看到那个窗口；「画布」右侧切「适应窗口 / 原始尺寸」；
4. 需要操作时「接管控制」→ 确认弹窗 → 顶部出现红条；
5. 想在**外面**用：设置 → 插件 → dsh-desktop-stream → 打开「允许局域网/公网访问」（默认关）。

> ⚠️ **升级注意（0.4.0）**：插件目录只保留当前 1 份 tgz，旧包（0.1.0 / 0.2.0 / 0.3.0 / 0.3.1）都已删。若 profile 的依赖行仍指向
> 已删的 tgz（例如 `dsh-desktop-stream-0.3.1.tgz`），**任何 `pnpm install` 都会 ENOENT** —— 必须与装 0.4.0 **同一步**改写依赖行
> （`pnpm dsh plugin --profile web add` 会一并改写；不要只删包不换引用）。
>
> 0.4.0 是**合并版**（H.264 通道 + 0.3.1 的画质档位/自适应），隔离验证步骤与端口见
> `ops/validation/desktop-stream-merge-20261030/README.md`（端口 3100，独立 `DSH_HOME`）。

## 3 回滚

```bash
cd ../deepseek-harness && DSH_HOME=~/.dsh pnpm dsh plugin --profile web rm dsh-desktop-stream
systemctl --user restart dsh-web      # 需用户同意
rm -rf ~/.dsh/desktop-stream          # 可选：删审计与状态目录
```

插件卸载会走 `ctx.effect` 撤销 → 停止 x11vnc（不留进程）。若进程异常残留，`pkill -f "x11vnc.*-localhost"` 即可。

## 4 运维注意

- **审计**：`$DSH_HOME/desktop-stream/audit.log`（JSONL、0600、按 `auditRetain` 裁剪）。面板「审计」按钮可读最近 N 条。
- **口令**：每次启动随机 8 位，只存在于 `$DSH_HOME/desktop-stream/rfbauth-*.tmp`（0600，退出即删）与已鉴权的
  `/status` 响应体里；不在 URL、argv、日志、审计中。
- **端口**：x11vnc 每次启动向 OS 要一个空闲回环端口（`ss -ltn` 可见 `127.0.0.1:<port>`，无 `::1`）。
- **多实例**：同一 DSH_HOME 只应有一个本体；两个本体同时启流会各起一个 x11vnc（模式互不影响，但会互相抢桌面输入）。
- **窗口模式**：`-id <windowId>` 只抓一个窗口；目标窗口被关掉 → 宿主 1.5s 内自动停流并写 `window-gone` 审计，
  `/status.windowGone` 给文案。目标窗口**最小化**时画布会变黑但不会停流（窗口仍在，恢复即可）。
- **排障**：窗口列表为空/报缺依赖 → 先手动跑
  `DISPLAY=:0 xdotool search --onlyvisible --name ''` 与 `xprop -id <id> WM_CLASS`，再看
  `GET /api/desktop-stream/windows` 的 `available/reason/hint/tool`。
