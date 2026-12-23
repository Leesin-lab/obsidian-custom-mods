# Obsidian Custom Mods

个人整理的 Obsidian 自制配套插件、社区插件改良补丁与 CSS 样式集合，支持一键安装到任意 Obsidian 笔记库并随时拉取更新。

## 包含内容

- `plugins/`：7 个独立本地插件（无需改原版插件，免疫升级）
  - `ask-gemini`：划词带章节与行号发送至 Chrome / OmniChat Gemini、侧栏多标签页（最多 8 个独立对话）、纯本地增量保存聊天记录
  - `search-render-and-scope`：悬浮搜索禁用默认自动弹窗、胶囊切换「仅本文档 / 按文件夹（左右双栏：最近文件夹 + 搜索历史 + 原生目录树）/ 当场渲染」、跳转精度校准
  - `mobile-ink-reading-bridge`：阅读视图与 `gogoga-table` 批注桥接、划词浮条融合字体色板与 `ask-gemini`、实时预览隐藏 `<font>`/`<u>` 源码标签
  - `fakelink-once-toggle`：侧栏一键切换 FakeLink「仅链接一次」
  - `ggt-enter-newline`：`gogoga-table` 单元格直接按 Enter 换行
  - `hover-editor-mobile`：移动端点击/长按链接悬浮窗打开
  - `vault-font-loader`：加载库内 `Fonts/` 目录字体
- `scripts/`：社区插件幂等补丁脚本（仅在你的库里装了对应插件时自动生效）
  - `gogoga-table`：列表自动延续、`Cmd + .` 符号循环、单格拆两列/两行、无红无橙 5 色板、40 px 窄列防回弹
  - `aibrowser-chat`（OmniChat）：侧栏窄屏紧凑排版、`Aa` 字体与缩放面板、多标签联动、自动切 Neon Medium
  - `remember-cursor-position`：滚动位置优先恢复与表格高度漂移校准
  - `realclaudian`：识别 `gogoga-table` 单格/多格与编辑态选区
  - `xu-quiet-outline`：切换文档保留搜索框输入
- `snippets/`：配套 CSS 样式片段
- `config/hotkeys.json`：参考快捷键配置（未自动覆盖，可按需查阅）

## 朋友一键安装与更新（macOS / Linux）

1. 克隆仓库并运行安装脚本（把路径换成你自己的 Obsidian 笔记库根目录）：

```bash
git clone https://github.com/<作者用户名>/obsidian-custom-mods.git
cd obsidian-custom-mods
chmod +x install.sh
./install.sh "/你的/Obsidian/笔记库路径"
```

2. 回到 Obsidian 按 `Cmd + Shift + R`（Windows 为 `Ctrl + Shift + R`）重载即可生效。
3. 在「设置 → 外观 → CSS 代码片段」中按需开启所需样式。
4. 以后拉取最新版本并更新：

```bash
cd obsidian-custom-mods
git pull
./install.sh "/你的/Obsidian/笔记库路径"
```

说明：安装脚本不会覆盖你原有的插件 `data.json` 设置，也不会修改你的任何笔记文件。
