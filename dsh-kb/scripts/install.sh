#!/usr/bin/env bash
set -euo pipefail

APPLY=0
RESTART=0
LINK_CLI=0
for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=1 ;;
    --restart) RESTART=1 ;;
    --link-cli) LINK_CLI=1 ;;
    -h|--help) awk 'NR>1 && /^#/ {sub(/^# ?/,""); print; next} NR>1 {exit}' "$0"; exit 0 ;;
    *) echo "未知参数：$arg（-h 看用法）" >&2; exit 2 ;;
  esac
done

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PKG_DIR="$(cd "$HERE/.." && pwd)"
DEEPSEEK_ROOT="${DEEPSEEK_ROOT:-$(cd "$PKG_DIR/../.." && pwd)}"
DSH_HOME="${DSH_HOME:-$HOME/.dsh}"
DSH_PROFILE="${DSH_PROFILE:-web}"
SHARED_INSTALL="$DEEPSEEK_ROOT/ops/linux/install-plugin.sh"
HARNESS_CLI="$DEEPSEEK_ROOT/deepseek-harness/apps/desktop/cli/dsh"

say() { printf '\n\033[1m== %s ==\033[0m\n' "$*"; }

for d in "$HOME/.local/share/pnpm" "$HOME/.nvm/versions/node/v26.13.1/bin"; do
  [[ -e "$d" ]] && PATH="$d:$PATH"
done
export PATH

say "1/4 构建 + 类型检查"
cd "$PKG_DIR"
node scripts/build.mjs --typecheck

say "2/4 打包"
TGZ="$(npm pack --silent | tail -1)"
TGZ="$PKG_DIR/$TGZ"
[[ -f "$TGZ" ]] || { echo "打包失败：找不到 $TGZ" >&2; exit 1; }
ls -lh "$TGZ"

say "3/4 解析 dsh CLI"
CLI="${DSH_CLI:-}"
if [[ -z "$CLI" ]]; then
  if command -v dsh >/dev/null 2>&1; then CLI="$(command -v dsh)"
  elif [[ -x "$HARNESS_CLI" ]]; then CLI="$HARNESS_CLI"
  fi
fi
[[ -n "$CLI" && -x "$CLI" ]] || {
  echo "找不到 dsh CLI。设置 DSH_CLI=<绝对路径> 后重试。" >&2
  echo "  已知位置：$HARNESS_CLI" >&2
  exit 1
}
echo "DSH_CLI=$CLI"
echo "DSH_HOME=$DSH_HOME  profile=$DSH_PROFILE"

say "4/4 安装"
if [[ -x "$SHARED_INSTALL" ]]; then
  echo "使用管理根脚本：$SHARED_INSTALL"
  if (( APPLY )); then
    DSH_CLI="$CLI" DSH_HOME="$DSH_HOME" DSH_PROFILE="$DSH_PROFILE" \
      "$SHARED_INSTALL" "$TGZ" --apply
  else
    DSH_CLI="$CLI" DSH_HOME="$DSH_HOME" DSH_PROFILE="$DSH_PROFILE" \
      "$SHARED_INSTALL" "$TGZ"
  fi
else
  echo "未找到管理根脚本，直接调用 dsh CLI："
  echo "  $CLI plugin --profile $DSH_PROFILE add file:$TGZ"
  if (( APPLY )); then
    "$CLI" plugin --profile "$DSH_PROFILE" add "file:$TGZ"
  fi
fi

if (( APPLY )); then
  PROFILE_PKG="$DSH_HOME/profiles/$DSH_PROFILE/package.json"
  if grep -q '"dsh-kb"' "$PROFILE_PKG" 2>/dev/null; then
    echo "校验通过：$PROFILE_PKG 已含 dsh-kb"
  else
    echo "校验失败：$PROFILE_PKG 里没有 dsh-kb" >&2
    exit 1
  fi
  LINK="$DSH_HOME/profiles/$DSH_PROFILE/node_modules/dsh-kb"
  if [[ -L "$LINK" && ! -e "$LINK" ]]; then
    echo "检测到悬空链接（pnpm 半途中断）：$LINK -> $(readlink "$LINK")" >&2
    exit 1
  fi
  echo "提示：插件在 DSH 启动时装载，需重启才生效：systemctl --user restart dsh-web"
else
  echo "演练结束。加 --apply 才会真装。"
fi

if (( LINK_CLI )); then
  say "附加：kb 软链"
  mkdir -p "$HOME/.local/bin"
  ln -sfn "$PKG_DIR/lib/cli.js" "$HOME/.local/bin/kb"
  echo "$HOME/.local/bin/kb -> $PKG_DIR/lib/cli.js"
  grep -q 'DSH_KB_ROOT' "$HOME/.bashrc" 2>/dev/null \
    && echo "~/.bashrc 已设置 DSH_KB_ROOT" \
    || echo "提醒：~/.bashrc 未设置 DSH_KB_ROOT（默认库 ~/.dsh-kb/data）"
fi

if (( RESTART )); then
  say "重启 dsh-web"
  systemctl --user restart dsh-web
  sleep 2
  systemctl --user is-active dsh-web
fi
