#!/usr/bin/env python3
"""
Idempotent Simplified Chinese localization patch for Vertical Tabs (v0.19.1+).
Usage:
  python3 patch_vertical_tabs_zh.py --apply
  python3 patch_vertical_tabs_zh.py --reapply
  python3 patch_vertical_tabs_zh.py --restore
"""
import argparse
import os
import shutil
import sys

PLUGIN_DIR = os.path.join(os.environ.get("OBSIDIAN_VAULT", "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本"), ".obsidian", "plugins", "vertical-tabs")
MAIN_JS = os.path.join(PLUGIN_DIR, "main.js")
BACKUP_JS = "/Users/mac/Desktop/口腔笔记 ob/backups/obsidian-plugins/vertical-tabs/main.js.bak.20261224"

REPLACEMENTS = [
    # Pane title
    ('getDisplayText(){return"Vertical tabs"}', 'getDisplayText(){return"垂直标签栏"}'),
    # Dropdown maps: tab closing behavior
    (
        'Np={"active-left":"The tab on the left","active-right":"The tab on the right","active-recent":"The most recently active tab"}',
        'Np={"active-left":"切换到左侧标签页","active-right":"切换到右侧标签页","active-recent":"切换到最近浏览的标签页"}',
    ),
    # Dropdown maps: new tab button placement
    (
        'Op={none:"Disable","group-toolbar":"Group toolbar (default)","tab-slot":"At the bottom of each group",both:"Both places"}',
        'Op={none:"不显示","group-toolbar":"分组工具栏（默认）","tab-slot":"每个分组底部",both:"两处均显示"}',
    ),
    # Dropdown maps: sort strategies
    (
        'nn={none:"Disable",titleAToZ:"Title (A to Z)",titleZToA:"Title (Z to A)",pinnedAtTop:"Tab status (pinned first)",pinnedAtBottom:"Tab status (pinned last)",recentOnTop:"Tab status (recently opened first)",recentOnBottom:"Tab status (recently opened last)",oldestOnTop:"File created time (old to new)",oldestOnBottom:"File created time (new to old)"}',
        'nn={none:"不排序",titleAToZ:"按标题（A 到 Z）",titleZToA:"按标题（Z 到 A）",pinnedAtTop:"按状态（固定标签置顶）",pinnedAtBottom:"按状态（固定标签置底）",recentOnTop:"按状态（最近打开置顶）",recentOnBottom:"按状态（最近打开置底）",oldestOnTop:"按创建时间（从旧到新）",oldestOnBottom:"按创建时间（从新到旧）"}',
    ),
    # Reset modal
    ('n.setText("Reset Vertical Tabs")', 'n.setText("重置 Vertical Tabs")'),
    ('.setName("Reset scope")', '.setName("重置范围")'),
    (
        '.setDesc("Choose what to reset. Vertical Tabs will reload automatically afterward.")',
        '.setDesc("选择需要重置的内容，完成后 Vertical Tabs 将自动重新加载。")',
    ),
    ('label:"Reset plugin settings"', 'label:"仅重置插件设置"'),
    ('label:"Reset customization"', 'label:"仅重置自定义外观"'),
    ('label:"Reset everything"', 'label:"重置全部数据"'),
    ('setButtonText("Cancel")', 'setButtonText("取消")'),
    ('setButtonText("Reset")', 'setButtonText("重置")'),
    # Tooltips & placeholders
    ('setTooltip("Reset to default")', 'setTooltip("恢复默认")'),
    ('setPlaceholder("Search icons...")', 'setPlaceholder("搜索图标...")'),
    # Section headings
    ('heading:"Horizontal tab control"', 'heading:"横向标签栏控制"'),
    ('heading:"Tab navigation"', 'heading:"标签页导航策略"'),
    ('heading:"Linked folder"', 'heading:"关联文件夹"'),
    ('heading:"Group view"', 'heading:"分组视图"'),
    ('heading:"Miscellaneous"', 'heading:"其他设置"'),
    # Settings name + description pairs
    ('name:"Hide sidebar tabs"', 'name:"隐藏侧边栏标签页"'),
    ('desc:"Don\'t show sidebar tabs in Vertical Tabs."', 'desc:"不在垂直标签栏中显示左右侧边栏的标签页。"'),
    ('name:"Trim tab names"', 'name:"单行省略过长标题"'),
    ('desc:"Use ellipsis to fit tab names on a single line."', 'desc:"过长的标签页名称以省略号截断并保持单行显示。"'),
    ('name:"Auto uncollapse active group"', 'name:"自动展开当前激活分组"'),
    ('desc:"Automatically uncollapse the active groups when switching tabs."', 'desc:"切换标签页时自动展开其所属的折叠分组。"'),
    ('name:"Tab closing behavior"', 'name:"关闭标签页后的焦点行为"'),
    ('desc:"Choose which tab becomes active after closing the current tab."', 'desc:"选择关闭当前标签页后自动激活哪一个标签页。"'),
    ('name:"New tab button placement"', 'name:"新建标签页按钮位置"'),
    ('desc:"Choose where to show the new tab button."', 'desc:"选择在垂直标签栏的何处显示新建标签页按钮。"'),
    ('name:"Show more actions"', 'name:"显示更多工具栏按钮"'),
    ('desc:"Show more control buttons in the toolbar."', 'desc:"在垂直标签栏顶部工具栏中显示更多快捷操作按钮。"'),
    ('name:"Enable tab zoom"', 'name:"启用单标签独立缩放"'),
    ('desc:"Enable per tab zooming."', 'desc:"允许为每个标签页单独调整缩放比例。"'),
    ('name:"Show active and pinned tabs only"', 'name:"仅显示当前与固定标签页"'),
    ('desc:"Hide inactive horizontal tabs to make workspace cleaner."', 'desc:"在顶部横向标签栏隐藏未激活的普通标签页，使界面更简洁。"'),
    ('name:"Auto hide horizontal tabs"', 'name:"自动隐藏顶部横向标签栏"'),
    ('desc:"Automatically hide horizontal tabs when the vertical tabs pane is visible and active in the sidebar."', 'desc:"当垂直标签栏在侧边栏可见且处于激活状态时，自动隐藏顶部横向标签栏。"'),
    ('desc:"Automatically hide horizontal tabs when the vertical tabs pane is visible and active in the sidebar"', 'desc:"当垂直标签栏在侧边栏可见且处于激活状态时，自动隐藏顶部横向标签栏。"'),
    ('name:"Hide inactive tabs in Zen Mode"', 'name:"专注模式下隐藏非活动标签页"'),
    ('desc:"Hide inactive horizontal tabs when Zen Mode is enabled."', 'desc:"开启专注模式时自动隐藏未激活的横向标签页。"'),
    ('name:"Enhanced keyboard tab switching"', 'name:"增强键盘标签切换"'),
    ('desc:"Use Ctrl/Cmd + 1-9 to switch between tabs."', 'desc:"使用 Ctrl/Cmd + 1-9 在垂直标签页间快速切换。"'),
    ('name:"Tab sorting"', 'name:"标签页排序方式"'),
    ('desc:"Sort tabs within each group using the selected strategy."', 'desc:"按所选规则对每个分组内的标签页自动排序。"'),
    ('name:"Scrollable tabs"', 'name:"横向标签栏支持滚动"'),
    ('desc:"Enable horizontal scrolling for tab headers when they exceed available width."', 'desc:"顶部标签页数量超过可用宽度时允许横向滚动，避免标题被过度挤压。"'),
    ('name:"Auto-center active tab"', 'name:"自动居中当前标签页"'),
    ('desc:"Scroll the active tab to the center when it is not fully visible."', 'desc:"当当前标签页未完全显示时，自动将其滚动至标签栏中央。"'),
    ('name:"Tab minimum width"', 'name:"标签页最小宽度"'),
    ('desc:"Minimum width of each tab header in pixels."', 'desc:"顶部横向标签页标题的最小宽度（像素）。"'),
    ('name:"Navigation strategy"', 'name:"导航策略"'),
    ('desc:"Controls the navigation behavior when new notes are opened."', 'desc:"控制打开新笔记时的标签页行为（建议保持 Obsidian 默认以兼容 Open Tab Settings）。"'),
    ('name:"Smart navigation"', 'name:"智能导航"'),
    ('desc:"Ensures consistent and intuitive behavior when working with multiple tab groups."', 'desc:"在多标签分组间保持一致的跳转行为（与 Open Tab Settings 共存时建议关闭）。"'),
    ('name:"Enable ephemeral tabs"', 'name:"启用临时预览标签页"'),
    ('desc:"Bring VSCode-like ephemeral tabs to Obsidian."', 'desc:"提供类似 VS Code 的斜体临时预览标签页机制。"'),
    ('name:"Auto close ephemeral tabs"', 'name:"自动关闭临时标签页"'),
    ('desc:"Close inactive ephemeral tabs automatically and merge their history."', 'desc:"自动关闭非活动的临时标签页并合并浏览历史。"'),
    ('name:"Deduplicate tabs"', 'name:"标签页去重"'),
    ('desc:"Prevent opening the same note in multiple tabs."', 'desc:"防止同一篇笔记在多个标签页中重复打开（本库已由 Open Tab Settings 负责）。"'),
    ('name:"Deduplicate only same-group tabs"', 'name:"仅在同分组内去重"'),
    ('desc:"Perform deduplication only within the same tab group."', 'desc:"仅对当前分屏/分组内的重复标签页执行去重。"'),
    ('name:"Deduplicate sidebar tabs"', 'name:"侧边栏标签页去重"'),
    ('desc:"Prevent duplicated tabs in the sidebars."', 'desc:"避免在左右侧边栏中重复打开相同视图。"'),
    ('name:"Deduplicate popup tabs"', 'name:"独立窗口标签页去重"'),
    ('desc:"Prevent duplicated tabs in popup windows."', 'desc:"避免在弹出独立窗口中重复打开相同笔记。"'),
    ('name:"Load order"', 'name:"加载顺序"'),
    ('desc:"Determines the order in which files are loaded, such as by name or date."', 'desc:"决定以分组形式打开文件夹时笔记的加载顺序（如按名称或日期）。"'),
    ('name:"Files per load"', 'name:"每次加载文件数"'),
    ('desc:"Files loaded per click when opening a folder as a group."', 'desc:"以分组打开文件夹时，每次点击加载的笔记数量上限。"'),
    ('name:"Column view tab width"', 'name:"分栏视图标签宽度"'),
    ('desc:"Minimum width of each tab in the column view in pixels."', 'desc:"分栏视图（滑动堆叠）中每个标签页的最小宽度（像素）。"'),
    ('name:"Show mission control toggle button"', 'name:"显示全景总览切换按钮"'),
    ('desc:"Show a button in the tab bar to activate the mission control view."', 'desc:"在标签栏显示一键进入 Mission Control 全景缩略图视图的按钮。"'),
    ('name:"Zoom factor in mission control view"', 'name:"全景视图缩放比例"'),
    ('desc:"Adjust the page size in mission control view."', 'desc:"调节 Mission Control 全景缩略图视图中的页面缩放倍数。"'),
    ('name:"Disable pointer in mission control view"', 'name:"全景视图下禁用正文交互"'),
    ('desc:"Prevents interaction with tab content when in mission control view, allowing easier navigation between tabs."', 'desc:"在全景视图中屏蔽页面内部点击，避免误触正文，方便直接点选切换标签页。"'),
    ('name:"Disable on this device"', 'name:"仅在本设备禁用"'),
    ('desc:"Disable Vertical Tabs on this device only. The plugin will remain enabled on other devices. This setting is stored locally and will not sync across devices."', 'desc:"仅在当前设备停用 Vertical Tabs（其他同步设备不受影响，该项不会跨设备同步）。"'),
    ('name:"Background mode"', 'name:"后台静默模式"'),
    ('desc:"Enable to keep features like tab navigation without showing vertical tabs. This will disable Zen Mode and reset your workspace to the default layout."', 'desc:"隐藏垂直标签栏面板，仅保留后台导航等功能（开启后将关闭专注模式并恢复默认布局）。"'),
    ('name:"Check for updates"', 'name:"自动检查更新"'),
    ('desc:"Automatically check for plugin updates when opening settings."', 'desc:"打开插件设置页时自动检查新版本。"'),
    ('desc:"Automatically check for updates when opening the settings tab."', 'desc:"打开插件设置页时自动检查新版本。"'),
    ('.setName("Updates")', '.setName("版本更新")'),
    # Context menu items (setTitle)
    ('setTitle("Back")', 'setTitle("后退")'),
    ('setTitle("Forward")', 'setTitle("前进")'),
    ('setTitle("Bookmark")', 'setTitle("加入书签")'),
    ('setTitle("Bookmark all")', 'setTitle("全部加入书签")'),
    ('setTitle("Bookmark and close")', 'setTitle("加入书签并关闭")'),
    ('setTitle("Bookmark and close all")', 'setTitle("全部加入书签并关闭")'),
    ('setTitle("Bookmark history")', 'setTitle("将浏览历史加入书签")'),
    ('setTitle("Browse history")', 'setTitle("浏览历史")'),
    ('setTitle("Load history")', 'setTitle("载入历史")'),
    ('setTitle("Clear history")', 'setTitle("清空历史")'),
    ('setTitle("Open history in new group")', 'setTitle("在新分组中打开历史")'),
    ('setTitle("Change color")', 'setTitle("更改颜色")'),
    ('setTitle("Change icon")', 'setTitle("更改图标")'),
    ('setTitle("Select an icon")', 'setTitle("选择图标")'),
    ('setTitle("Close")', 'setTitle("关闭")'),
    ('setTitle("Close others")', 'setTitle("关闭其他标签页")'),
    ('setTitle("Close all")', 'setTitle("关闭全部标签页")'),
    ('setTitle("Close tabs to the top")', 'setTitle("关闭上方所有标签页")'),
    ('setTitle("Close tabs to the bottom")', 'setTitle("关闭下方所有标签页")'),
    ('setTitle("Default view")', 'setTitle("默认视图")'),
    ('setTitle("Continuous view")', 'setTitle("连续滚动视图")'),
    ('setTitle("Column view")', 'setTitle("分栏堆叠视图")'),
    ('setTitle("Mission control view")', 'setTitle("全景缩略图视图")'),
    ('setTitle("Default")', 'setTitle("默认")'),
    ('setTitle("Copy as internal link")', 'setTitle("复制为双链")'),
    ('setTitle("Copy as internal links")', 'setTitle("批量复制为双链")'),
    ('setTitle("Copy as embed")', 'setTitle("复制为嵌入链接")'),
    ('setTitle("Copy as embeds")', 'setTitle("批量复制为嵌入链接")'),
    ('setTitle("Copy as list")', 'setTitle("复制为列表")'),
    ('setTitle("Insert as internal link")', 'setTitle("插入为双链")'),
    ('setTitle("Insert as internal links")', 'setTitle("批量插入为双链")'),
    ('setTitle("Insert as embed")', 'setTitle("插入为嵌入链接")'),
    ('setTitle("Insert as embeds")', 'setTitle("批量插入为嵌入链接")'),
    ('setTitle("Insert as list")', 'setTitle("插入为列表")'),
    ('setTitle("Edit tabs")', 'setTitle("编辑标签页")'),
    ('setTitle("Hide sidebars")', 'setTitle("隐藏侧边栏标签页")'),
    ('setTitle("More options")', 'setTitle("更多选项")'),
    ('setTitle("Move this tab to...")', 'setTitle("将此标签页移动到...")'),
    ('setTitle("Move to new window")', 'setTitle("移动到新窗口")'),
    ('setTitle("Open in new window")', 'setTitle("在新窗口打开")'),
    ('setTitle("New group")', 'setTitle("新建分组")'),
    ('setTitle("New group with name...")', 'setTitle("新建命名分组...")'),
    ('setTitle("Open file in tab group...")', 'setTitle("在标签分组中打开文件...")'),
    ('setTitle("Open folder in new group")', 'setTitle("在新分组中打开文件夹")'),
    ('setTitle("Open folder recursively in new group")', 'setTitle("在新分组中递归打开文件夹")'),
    ('setTitle("Rename")', 'setTitle("重命名")'),
    ('setTitle("Reveal active tab")', 'setTitle("定位当前活动标签页")'),
    ('setTitle("Save to vault")', 'setTitle("保存到仓库")'),
    ('setTitle("Show active and pinned tabs only")', 'setTitle("仅显示当前与固定标签页")'),
    ('setTitle("Sort tabs")', 'setTitle("排序标签页")'),
    ('setTitle("Split right")', 'setTitle("向右分屏")'),
    ('setTitle("Split down")', 'setTitle("向下分屏")'),
    ('setTitle("Toggle reader mode")', 'setTitle("切换阅读/编辑视图")'),
    ('setTitle("Zen mode")', 'setTitle("专注模式")'),
    ('setTitle("Zoom")', 'setTitle("缩放")'),
    ('setTitle("Zoom in")', 'setTitle("放大")'),
    ('setTitle("Zoom out")', 'setTitle("缩小")'),
    ('setTitle("Reset zoom")', 'setTitle("重置缩放")'),
    ('setTitle("(Inactive)")', 'setTitle("（未激活）")'),
    # Commands (preserve exact command IDs!)
    ('id:"open",name:"Open"', 'id:"open",name:"打开垂直标签栏"'),
    ('id:"toggle-zen-mode",name:"Toggle zen mode"', 'id:"toggle-zen-mode",name:"切换专注模式"'),
    ('id:"zoom-in-current-tab",name:"Zoom in current tab"', 'id:"zoom-in-current-tab",name:"放大当前标签页"'),
    ('id:"zoom-out-current-tab",name:"Zoom out current tab"', 'id:"zoom-out-current-tab",name:"缩小当前标签页"'),
    ('id:"zoom-reset-current-tab",name:"Reset zoom in current tab"', 'id:"zoom-reset-current-tab",name:"重置当前标签页缩放"'),
    ('id:"set-current-group-default-view",name:"Set current group as default view"', 'id:"set-current-group-default-view",name:"将当前分组设为默认视图"'),
    ('id:"set-current-group-continuous-view",name:"Set current group as continuous view"', 'id:"set-current-group-continuous-view",name:"将当前分组设为连续滚动视图"'),
    ('id:"set-current-group-column-view",name:"Set current group as column view"', 'id:"set-current-group-column-view",name:"将当前分组设为分栏堆叠视图"'),
    ('id:"set-current-group-mission-control-view",name:"Set current group as mission control view"', 'id:"set-current-group-mission-control-view",name:"将当前分组设为全景缩略图视图"'),
    ('id:"bookmark-current-group",name:"Bookmark current group"', 'id:"bookmark-current-group",name:"将当前分组加入书签"'),
    ('id:"bookmark-and-close-current-group",name:"Bookmark and close current group"', 'id:"bookmark-and-close-current-group",name:"将当前分组加入书签并关闭"'),
    ('id:"set-all-tabs-nonephemeral",name:"Set all tabs non-ephemeral"', 'id:"set-all-tabs-nonephemeral",name:"将所有临时标签页转为常驻"'),
    ('id:"deduplicate-existing-tabs",name:"Deduplicate all existing tabs"', 'id:"deduplicate-existing-tabs",name:"一键去重所有已开标签页"'),
    ('id:"disable-tab-sorting",name:"Disable tab sorting"', 'id:"disable-tab-sorting",name:"关闭标签页排序"'),
    ('name:`Sort tabs: ${nn.', 'name:`标签页排序：${nn.'),
]


def check_patch():
    with open(MAIN_JS, "r", encoding="utf-8") as f:
        src = f.read()
    pending = sum(1 for old, _ in REPLACEMENTS if old in src)
    already = sum(1 for old, new in REPLACEMENTS if old not in src and new in src)
    print(f"[vertical-tabs-zh] applied={already}, pending={pending} / total={len(REPLACEMENTS)}")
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

    print(f"[vertical-tabs-zh] applied={applied}, already={already}, missed={len(missed)} / total={len(REPLACEMENTS)}")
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
