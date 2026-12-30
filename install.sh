#!/bin/bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
VAULT_DIR="${1:-}"

if [[ -z "$VAULT_DIR" ]]; then
  echo "请输入你的 Obsidian 笔记库完整路径（可直接把文件夹拖进终端后回车）："
  read -r VAULT_DIR
fi

# Strip surrounding quotes / trailing spaces from drag-and-drop
VAULT_DIR="${VAULT_DIR%\"}"
VAULT_DIR="${VAULT_DIR#\"}"
VAULT_DIR="${VAULT_DIR%\'}"
VAULT_DIR="${VAULT_DIR#\'}"
VAULT_DIR="$(echo "$VAULT_DIR" | sed 's/[[:space:]]*$//')"
VAULT_DIR="${VAULT_DIR%/}"

if [[ ! -d "$VAULT_DIR/.obsidian" ]]; then
  echo "错误：未在「$VAULT_DIR」找到 .obsidian 目录，请确认路径是 Obsidian 库根目录。"
  exit 1
fi

echo "目标 Obsidian 库：$VAULT_DIR"
echo ""

# 1. Install / update 7 custom local plugins (never overwrite existing data.json)
echo "1/3 安装自定义本地插件..."
PLUGINS_DST="$VAULT_DIR/.obsidian/plugins"
mkdir -p "$PLUGINS_DST"

INSTALLED_PLUGIN_IDS=()
for pdir in "$SCRIPT_DIR"/plugins/*/; do
  [[ -d "$pdir" ]] || continue
  pid="$(basename "$pdir")"
  mkdir -p "$PLUGINS_DST/$pid"
  rsync -a --exclude='data.json' --exclude='.DS_Store' "$pdir" "$PLUGINS_DST/$pid/"
  INSTALLED_PLUGIN_IDS+=("$pid")
  echo "  ✓ $pid"
done

# Auto-register in community-plugins.json without removing friend's existing plugins
COMM_JSON="$VAULT_DIR/.obsidian/community-plugins.json"
python3 - "$COMM_JSON" "${INSTALLED_PLUGIN_IDS[@]}" <<'PY'
import json, pathlib, sys
p = pathlib.Path(sys.argv[1])
ids = sys.argv[2:]
arr = []
if p.exists():
    try:
        arr = json.loads(p.read_text(encoding="utf-8"))
        if not isinstance(arr, list):
            arr = []
    except Exception:
        arr = []
for pid in ids:
    if pid not in arr:
        arr.append(pid)
p.write_text(json.dumps(arr, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
PY

# 2. Install / update CSS snippets
echo ""
echo "2/3 安装自定义 CSS 片段..."
SNIPPETS_DST="$VAULT_DIR/.obsidian/snippets"
mkdir -p "$SNIPPETS_DST"
for css in "$SCRIPT_DIR"/snippets/*.css; do
  [[ -f "$css" ]] || continue
  cp -f "$css" "$SNIPPETS_DST/"
  echo "  ✓ $(basename "$css")"
done

# 3. Auto-apply patches for installed community plugins
echo ""
echo "3/3 检测已安装的社区插件并自动应用改良补丁..."
export OBSIDIAN_VAULT="$VAULT_DIR"

apply_if_installed() {
  local plugin_id="$1"
  local script_name="$2"
  local main_js="$PLUGINS_DST/$plugin_id/main.js"
  local script_path="$SCRIPT_DIR/scripts/$script_name"
  if [[ ! -f "$script_path" ]]; then
    return
  fi
  if [[ -f "$main_js" ]]; then
    echo "  → 修补 $plugin_id ($script_name)..."
    if python3 "$script_path" --apply; then
      echo "    ✓ 完成"
    else
      echo "    ! 跳过（可能是插件版本不同，不影响使用）"
    fi
  else
    echo "  - 未安装 $plugin_id，已跳过 $script_name"
  fi
}

apply_if_installed "gogoga-table" "patch_gogoga_table_list.py"
apply_if_installed "gogoga-table" "patch_gogoga_table_extras.py"
apply_if_installed "gogoga-table" "patch_gogoga_table_perf.py"
apply_if_installed "gogoga-mindmap" "patch_gogoga_mindmap_list.py"
apply_if_installed "gogoga-mindmap" "patch_gogoga_mindmap_popout.py"
apply_if_installed "vertical-tabs" "patch_vertical_tabs_zh.py"
apply_if_installed "vertical-tabs" "patch_vertical_tabs_ribbon.py"
apply_if_installed "vertical-tabs" "patch_vertical_tabs_perf.py"
apply_if_installed "vertical-tabs" "patch_vertical_tabs_auto_color.py"
apply_if_installed "vertical-tabs" "patch_vertical_tabs_top_new_group_and_nav_dock.py"
apply_if_installed "obsidian-hover-editor" "patch_hover_editor_visual_size.py"
apply_if_installed "open-tab-settings" "patch_open_tab_settings_exclude_hover.py"
apply_if_installed "aibrowser-chat" "patch_omnichat_sidebar.py"
apply_if_installed "remember-cursor-position" "patch_remember_cursor_position.py"
apply_if_installed "realclaudian" "patch_realclaudian_ggt_selection.py"
apply_if_installed "xu-quiet-outline" "patch_quiet_outline_keep_search.py"
apply_if_installed "xu-quiet-outline" "patch_quiet_outline_pdf.py"
apply_if_installed "workspaces-plus" "patch_workspaces_plus_zh.py"
apply_if_installed "float-search" "patch_float_search_ignore_and_images.py"
apply_if_installed "notebook-navigator" "patch_notebook_navigator_subfolder_drilldown.py"
apply_if_installed "pdf-plus" "patch_pdf_plus_event_leak.py"
apply_if_installed "cloze" "patch_cloze_unified_toggle.py"
apply_if_installed "fakelink" "patch_fakelink_inline_html.py"

echo ""
echo "全部安装完成！"
echo "下一步："
echo "1. 回到 Obsidian 按 Cmd + Shift + R（Windows 为 Ctrl + Shift + R）重载生效。"
echo "2. 在「设置 → 外观 → CSS 代码片段」中按需开启对应样式（如 omnichat-autohide-and-clean-ui、nord-highlight-fix）。"
echo "3. 以后作者更新后，只需运行：git pull && ./install.sh \"$VAULT_DIR\""
