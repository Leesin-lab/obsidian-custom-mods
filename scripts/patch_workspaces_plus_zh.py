#!/usr/bin/env python3
"""
Idempotent Simplified Chinese localization patch for Workspaces Plus (v0.13.1+).
Usage:
  python3 patch_workspaces_plus_zh.py --apply
  python3 patch_workspaces_plus_zh.py --reapply
  python3 patch_workspaces_plus_zh.py --restore
"""
import argparse
import os
import shutil
import sys

PLUGIN_DIR = os.path.join(os.environ.get("OBSIDIAN_VAULT", "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本"), ".obsidian", "plugins", "workspaces-plus")
MAIN_JS = os.path.join(PLUGIN_DIR, "main.js")
BACKUP_JS = "/Users/mac/Desktop/口腔笔记 ob/backups/obsidian-plugins/workspaces-plus/main.js.bak.20261224"

REPLACEMENTS = [
    # Core plugin disabled prompt
    (
        'name: "Open core plugins settings",',
        'name: "打开核心插件设置",',
    ),
    (
        'desc: "This plugin builds on Obsidian\'s built-in workspaces core plugin.",',
        'desc: "本插件基于 Obsidian 内置的「工作区」核心插件运行。",',
    ),
    (
        '.setName("Please enable the workspaces plugin under core plugins before using this plugin")',
        '.setName("请先在「核心插件」中启用「工作区」插件")',
    ),
    # Section headings
    (
        '.setName("Quick switcher").setHeading()',
        '.setName("快速切换器").setHeading()',
    ),
    (
        '.setName("Workspace enhancements").setHeading()',
        '.setName("工作区增强").setHeading()',
    ),
    (
        '.setName("Workspaces")',
        '.setName("各工作区独立设置")',
    ),
    (
        '.setName("Modes").setHeading()',
        '.setName("模式列表").setHeading()',
    ),
    # TOGGLE_TEXT
    (
        'name: "Show instructions",',
        'name: "显示快捷键提示",',
    ),
    (
        'desc: "Show available keyboard shortcuts at the bottom of the workspace quick switcher",',
        'desc: "在工作区快速切换面板底部显示可用快捷键说明。",',
    ),
    (
        'name: "Show workspace descriptions in switcher",',
        'name: "在切换器中显示工作区描述",',
    ),
    (
        'desc: "Show each workspace\'s description (set under Per workspace below) beneath its name in the quick switcher.",',
        'desc: "在快速切换面板的工作区名称下方显示备注描述（在下方「各工作区独立设置」中配置）。",',
    ),
    (
        'name: "Show workspace icon in quick switcher",',
        'name: "在切换器中显示工作区图标",',
    ),
    (
        'desc: "Show each workspace\'s icon (set under Per workspace below) next to its name in the quick switcher.",',
        'desc: "在快速切换面板的工作区名称旁显示对应图标（在下方「各工作区独立设置」中配置）。",',
    ),
    (
        'name: "Show workspace icon in status bar",',
        'name: "在状态栏显示工作区图标",',
    ),
    (
        'desc: "Show the active workspace\'s icon (set under Per workspace below) in place of the default icon in the status bar.",',
        'desc: "在底部状态栏使用当前工作区的自定义图标替代默认图标。",',
    ),
    (
        'name: "Show workspace icon next to vault switcher",',
        'name: "在仓库切换器旁显示工作区图标",',
    ),
    (
        'desc: "Show the active workspace\'s icon (set under Per workspace below, or the default icon if unset) next to the vault " +\n'
        '            "switcher at the bottom of the sidebar, styled like the help and settings buttons beside it. Click it to open the " +\n'
        '            "workspace switcher.",',
        'desc: "在左侧栏底部的仓库切换器旁显示当前工作区图标（点击即可打开工作区切换器）。",',
    ),
    (
        'name: "Show workspace switcher in status bar",',
        'name: "在状态栏显示工作区切换入口",',
    ),
    (
        'desc: "Show the active workspace\'s name in the status bar, with a click to open the workspace switcher. On desktop, " +\n'
        '            "you can turn this off if you\'re using the vault switcher icon setting instead.",',
        'desc: "在底部状态栏显示当前工作区名称，点击即可切换工作区。",',
    ),
    (
        '{ name: "Show workspace sidebar ribbon icon" }',
        '{ name: "在左侧功能栏显示工作区图标" }',
    ),
    (
        '{ name: "Hide the native workspace sidebar ribbon icon" }',
        '{ name: "隐藏原生工作区左侧功能栏图标" }',
    ),
    (
        '{ name: "Show workspace mode sidebar ribbon icon" }',
        '{ name: "在左侧功能栏显示模式切换图标" }',
    ),
    (
        'e.appendText("Workspace Modes");',
        'e.appendText("工作区模式");',
    ),
    (
        'text: "beta",',
        'text: "测试版",',
    ),
    (
        'desc: "Modes are a new type of workspace that store all of the native Obsidian editor, files & links, " +\n'
        '            "and appearance settings. Enabling this will add a new mode switcher to the status bar that will allow you " +\n'
        '            "to save, apply, rename, and switch between modes.",',
        'desc: "「模式」是一种扩展工作区，可保存并切换 Obsidian 的编辑器、文件与链接及外观配置。",',
    ),
    (
        'name: "Auto save the current workspace on layout change",',
        'name: "布局变化时自动保存当前工作区",',
    ),
    (
        'desc: "This option will auto save your current workspace on any layout change. " +\n'
        '            "Leave this disabled if you want full control over when your workspace is saved.",',
        'desc: "开启后，每次调整标签页或分屏布局都会自动覆盖保存当前工作区；如需手动控制请关闭。",',
    ),
    (
        'name: "Preserve ribbon icons across workspaces",',
        'name: "切换工作区时保留左侧功能栏图标",',
    ),
    (
        'desc: "Keep the current left ribbon icons and their order when switching workspaces instead of loading each workspace\'s saved ribbon state.",',
        'desc: "切换工作区时保持当前左侧功能栏图标和顺序不变，不随工作区快照覆盖。",',
    ),
    (
        'name: "Preserve sidebar layout across workspaces",',
        'name: "切换工作区时保留左右侧边栏布局",',
    ),
    (
        'desc: "Keep the current left and right sidebar panes, their arrangement, and view state when switching workspaces instead of loading each workspace\'s saved sidebar layout.",',
        'desc: "切换工作区时保持左右侧边栏面板（如 OmniChat、大纲、垂直标签栏）的排布与展开状态不变。",',
    ),
    (
        'name: "Automatically track and restore open files",',
        'name: "自动跟踪并恢复已打开的笔记",',
    ),
    (
        'desc: "When enabled, workspaces will remember which files were open and restore them when you switch back. " +\n'
        '            "This preserves your exact layout and open notes across workspace switches.",',
        'desc: "开启后，切回工作区时自动还原当时打开的所有笔记标签与分屏位置。",',
    ),
    (
        'name: "Respect system dark mode setting",',
        'name: "跟随系统深浅色模式",',
    ),
    (
        'desc: "Let the os determine the light/dark mode setting when switching modes. This setting can only be used if workspace modes is enabled.",',
        'desc: "切换模式时由操作系统决定深浅色外观（仅在启用「工作区模式」后可用）。",',
    ),
    (
        'name: "Automatically reload Obsidian on live preview setting change",',
        'name: "实时预览设置变化时自动重载 Obsidian",',
    ),
    (
        'desc: "When switching between modes with different experimental live preview settings, reload Obsidian in order for the setting " +\n'
        '            "change to take effect. ⚠️note: Obsidian will reload automatically after changing workspaces, if needed, without any prompts.",',
        'desc: "在实时预览设置不同的模式间切换时自动重载 Obsidian 以立即生效（不会弹出确认提示）。",',
    ),
    (
        'name: "Reload workspace layout on startup",',
        'name: "启动时重新载入上次工作区布局",',
    ),
    (
        'desc: "Reapply the last-used workspace\'s saved layout on every Obsidian launch, and when this plugin is toggled off and on " +\n'
        '            "again in Community Plugins, so the workspace switcher always agrees with what\'s on screen. ⚠️note: this discards any " +\n'
        '            "unsaved changes to the current layout in favor of that workspace\'s last-saved copy. Leave this disabled to let " +\n'
        '            "Obsidian\'s own session restore reopen whatever was on screen, unsaved changes included.",',
        'desc: "每次启动 Obsidian 时强制恢复上次使用工作区的已保存快照（会丢弃未保存的临时布局改动；关闭则按 Obsidian 原生会话恢复）。",',
    ),
    # Badges & ribbon location dropdowns
    (
        'hotkey: "Custom hotkeys",',
        'hotkey: "显示自定义快捷键",',
    ),
    (
        'number: "Number keys (1-9)",',
        'number: "显示数字序号（1-9 快速切换）",',
    ),
    (
        'name: "Workspace switcher badges",',
        'name: "切换器右侧角标样式",',
    ),
    (
        'desc: "Show each workspace\'s assigned hotkey, or a number (1-9) you can press to jump straight to it.",',
        'desc: "在快速切换面板右侧显示每个工作区的自定义快捷键，或显示 1-9 数字键用于一键跳转。",',
    ),
    (
        'main: "With other ribbon icons",',
        'main: "与其他功能栏图标并列",',
    ),
    (
        'bottom: "Pinned to the bottom, on its own",',
        'bottom: "固定在左侧功能栏最底部",',
    ),
    (
        'name: "Ribbon button location",',
        'name: "左侧功能栏图标位置",',
    ),
    (
        'desc: "Where to place the workspace switcher ribbon button (enabled above).",',
        'desc: "设置左侧功能栏工作区切换按钮的摆放位置（需先开启上方图标开关）。",',
    ),
    # Per-workspace settings
    (
        '.setName("Workspace name")',
        '.setName("工作区名称")',
    ),
    (
        '.setDesc("Renaming here also reassigns any hotkey already set for this workspace.")',
        '.setDesc("在此重命名会自动同步更新该工作区已绑定的快捷键。")',
    ),
    (
        '.setName("Workspace description")',
        '.setName("工作区描述")',
    ),
    (
        '.setName("Workspace icon")',
        '.setName("工作区图标")',
    ),
    (
        '.setDesc("Shown next to the workspace name in the quick switcher. Leave blank to use the default icon.")',
        '.setDesc("显示在快速切换面板的工作区名称旁，留空则使用默认图标。")',
    ),
    (
        '.setName("Workspace icon color")',
        '.setName("工作区图标颜色")',
    ),
    (
        '.setName(`Auto save workspace on changes (not yet implemented)`)',
        '.setName(`变更时自动保存该工作区（暂未实现）`)',
    ),
    (
        '.setName("File overrides")',
        '.setName("文件覆盖规则")',
    ),
    (
        '.setDesc("Enter a file path or template, e.g. Journal/{{date:YYYY-MM-DD}}.md. Leave blank to use the saved file.")',
        '.setDesc("输入固定文件路径或日期模板（如 Journal/{{date:YYYY-MM-DD}}.md），留空则打开保存时的笔记。")',
    ),
    (
        '.setName("Delete this workspace")',
        '.setName("删除此工作区")',
    ),
    (
        '.setName(`Save and load left/right sidebar state`)',
        '.setName(`保存并加载左右侧边栏状态`)',
    ),
    # Modals & buttons & placeholders
    (
        'setPlaceholder("Type workspace name...")',
        'setPlaceholder("输入或搜索工作区名称...")',
    ),
    (
        'setPlaceholder("Type mode name...")',
        'setPlaceholder("输入或搜索模式名称...")',
    ),
    (
        'setPlaceholder("New workspace")',
        'setPlaceholder("新工作区名称")',
    ),
    (
        'setTitle("New workspace")',
        'setTitle("新建工作区")',
    ),
    (
        'setTitle("Manage workspaces...")',
        'setTitle("管理工作区...")',
    ),
    (
        '.setName("Name").addText(',
        '.setName("名称").addText(',
    ),
    (
        '.setName("Icon")\n            .setDesc("Leave blank to use the default icon.")',
        '.setName("图标")\n            .setDesc("留空则使用默认图标。")',
    ),
    (
        '.setButtonText("Delete")',
        '.setButtonText("删除")',
    ),
    (
        '.setButtonText("Cancel")',
        '.setButtonText("取消")',
    ),
    (
        '.setButtonText("Create")',
        '.setButtonText("创建")',
    ),
    (
        '? "This cannot be undone. This is your current workspace, so deleting it will switch you to a different one."\n        : "This cannot be undone."',
        '? "此操作不可撤销。这是当前正在使用的工作区，删除后将自动切换到其他工作区。"\n        : "此操作不可撤销。"',
    ),
    # Modal instructions
    (
        'purpose: "save",',
        'purpose: "保存",',
    ),
    (
        'purpose: "save and switch",',
        'purpose: "保存并切换",',
    ),
    (
        'purpose: "switch",',
        'purpose: "切换",',
    ),
    (
        'purpose: "quick switch",',
        'purpose: "快速切换",',
    ),
    (
        'purpose: "load",',
        'purpose: "加载",',
    ),
    (
        'purpose: "rename",',
        'purpose: "重命名",',
    ),
    (
        'purpose: "delete",',
        'purpose: "删除",',
    ),
    (
        'purpose: "settings",',
        'purpose: "设置",',
    ),
    (
        'purpose: "cancel",',
        'purpose: "取消",',
    ),
    # Ribbon tooltips
    (
        'addRibbonIcon("pane-layout", "Manage workspaces",',
        'addRibbonIcon("pane-layout", "管理工作区",',
    ),
    (
        'addRibbonIcon("gear", "Manage modes",',
        'addRibbonIcon("gear", "管理模式",',
    ),
    # Commands (preserve exact id!)
    (
        'name: "Open workspace switcher",',
        'name: "打开工作区切换器",',
    ),
    (
        'name: `Save current workspace`,',
        'name: `保存当前工作区`,',
    ),
    (
        'name: "Cycle to next workspace",',
        'name: "切换到下一个工作区",',
    ),
    (
        'name: "Save current workspace and cycle to next",',
        'name: "保存当前工作区并切换到下一个",',
    ),
    (
        'name: "Sync current ribbon layout to all workspaces",',
        'name: "将当前左侧功能栏布局同步到所有工作区",',
    ),
    (
        'name: "Sync current sidebar layout to all workspaces",',
        'name: "将当前侧边栏布局同步到所有工作区",',
    ),
    (
        'name: "New empty workspace",',
        'name: "新建空白工作区",',
    ),
    (
        'name: "Open mode switcher",',
        'name: "打开模式切换器",',
    ),
    (
        'name: `Load: ${workspaceName}`,',
        'name: `加载工作区：${workspaceName}`,',
    ),
    # Notices
    (
        'Notice(`Created workspace "${result.name}" -- click it below to rename or configure it.`)',
        'Notice(`已创建工作区「${result.name}」，点击下方条目即可重命名或配置。`)',
    ),
    (
        'Notice(`Renamed workspace to "${newName.trim()}"`)',
        'Notice(`已将工作区重命名为「${newName.trim()}」`)',
    ),
    (
        'Notice("Successfully saved workspace: " + workspaceName)',
        'Notice("已保存工作区：" + workspaceName)',
    ),
    (
        'Notice("Successfully saved workspace: " + this.activeWorkspace)',
        'Notice("已保存工作区：" + this.activeWorkspace)',
    ),
    (
        'Notice("Successfully saved workspace: " + this.workspacePlugin.activeWorkspace)',
        'Notice("已保存工作区：" + this.workspacePlugin.activeWorkspace)',
    ),
    (
        'Notice("Successfully saved mode: " + workspaceName)',
        'Notice("已保存模式：" + workspaceName)',
    ),
    (
        'Notice(`Created and switched to workspace "${result.name}"`)',
        'Notice(`已创建并切换到工作区「${result.name}」`)',
    ),
    (
        'Notice("No ribbon layout detected to sync.")',
        'Notice("未检测到可同步的左侧功能栏布局。")',
    ),
    (
        'Notice(`Synced ribbon layout to ${count} workspaces.`)',
        'Notice(`已将左侧功能栏布局同步到 ${count} 个工作区。`)',
    ),
    (
        'Notice("No other workspaces to sync the ribbon layout to.")',
        'Notice("没有其他工作区可同步左侧功能栏布局。")',
    ),
    (
        'Notice("No sidebar layout detected to sync.")',
        'Notice("未检测到可同步的侧边栏布局。")',
    ),
    (
        'Notice(`Synced sidebar layout to ${count} workspaces.`)',
        'Notice(`已将侧边栏布局同步到 ${count} 个工作区。`)',
    ),
    (
        'Notice("No other workspaces to sync the sidebar layout to.")',
        'Notice("没有其他工作区可同步侧边栏布局。")',
    ),
    (
        'Notice("Successfully saved " + (modalType == "mode" ? "mode" : "workspace"))',
        'Notice("已成功保存" + (modalType == "mode" ? "模式" : "工作区"))',
    ),
]


def check_patch():
    with open(MAIN_JS, "r", encoding="utf-8") as f:
        src = f.read()
    pending = sum(1 for old, _ in REPLACEMENTS if old in src)
    already = sum(1 for old, new in REPLACEMENTS if old not in src and new in src)
    print(f"[workspaces-plus-zh] applied={already}, pending={pending} / total={len(REPLACEMENTS)}")
    return 0 if pending == 0 else 1


def apply_patch(reapply=False):
    if reapply and os.path.exists(BACKUP_JS):
        shutil.copy2(BACKUP_JS, MAIN_JS)
    elif not os.path.exists(BACKUP_JS):
        os.makedirs(os.path.dirname(BACKUP_JS), exist_ok=True)
        shutil.copy2(MAIN_JS, BACKUP_JS)

    with open(MAIN_JS, "r", encoding="utf-8") as f:
        src = f.read()

    applied = 0
    already = 0
    missed = []
    for old, new in REPLACEMENTS:
        if old in src:
            src = src.replace(old, new)
            applied += 1
        elif new in src:
            already += 1
        else:
            missed.append(old[:70])

    with open(MAIN_JS, "w", encoding="utf-8") as f:
        f.write(src)

    print(f"[workspaces-plus-zh] applied={applied}, already={already}, missed={len(missed)} / total={len(REPLACEMENTS)}")
    if missed:
        for m in missed:
            print("  MISSED:", m)


def restore():
    if not os.path.exists(BACKUP_JS):
        print("No backup found:", BACKUP_JS)
        sys.exit(1)
    shutil.copy2(BACKUP_JS, MAIN_JS)
    print("Restored:", MAIN_JS)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--check", action="store_true")
    p.add_argument("--apply", action="store_true")
    p.add_argument("--reapply", action="store_true")
    p.add_argument("--restore", action="store_true")
    args = p.parse_args()
    if args.check:
        sys.exit(check_patch())
    elif args.restore:
        restore()
    elif args.reapply:
        apply_patch(reapply=True)
    else:
        apply_patch(reapply=False)
