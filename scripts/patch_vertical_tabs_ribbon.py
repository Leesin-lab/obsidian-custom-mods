import os
#!/usr/bin/env python3
"""
Idempotent patch for Obsidian Vertical Tabs (vertical-tabs v0.19.1+):
Adds a toggle ribbon icon ("vertical-tabs") to the left Ribbon bar so users can
hide the top-left horizontal tab icon while still opening/toggling Vertical Tabs
with a single click from the left Ribbon.

Behavior when clicking the Ribbon icon (v2):
  - Always reveals and selects the Vertical Tabs leaf (even if another left-sidebar
    tab like Notebook Navigator or File Explorer is active, and even when auto-hide
    drawer mode is enabled).
  - If auto-hide left sidebar is OFF and Vertical Tabs is already active & visible,
    collapses the left sidebar.

Usage:
    python3 "scripts/patch_vertical_tabs_ribbon.py" --check
    python3 "scripts/patch_vertical_tabs_ribbon.py" --apply
"""

import argparse
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime
from pathlib import Path

MAIN_JS = Path(
    os.path.join(os.environ.get("OBSIDIAN_VAULT", "."), ".obsidian/plugins/vertical-tabs/main.js")
)
BACKUP_ROOT = Path("/Users/mac/Desktop/口腔笔记 ob/backups/obsidian")
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"

OLD_FN = 'function DE(e){return[e.addCommand({id:"open",name:"打开垂直标签栏",callback:()=>{x.getState().toggleBackgroundMode(e.app,!1),e.openVerticalTabs()}})]}'
PREV_FN = (
    'function DE(e){'
    'const openVt=()=>{x.getState().toggleBackgroundMode(e.app,!1),e.openVerticalTabs()};'
    'e.addRibbonIcon("vertical-tabs","打开/切换垂直标签栏",()=>{'
    'const ls=e.app.workspace.leftSplit,'
    'leaf=e.app.workspace.getLeavesOfType("vertical-tabs")[0],'
    'vis=!!(ls&&!ls.collapsed&&leaf?.view?.containerEl?.offsetParent);'
    'if(vis){ls.collapse()}else{ls?.expand?.(),openVt()}'
    '});'
    'return[e.addCommand({id:"open",name:"打开垂直标签栏",callback:openVt})]'
    '}'
)
NEW_FN = (
    'function DE(e){'
    'const openVt=async()=>{'
    'x.getState().toggleBackgroundMode(e.app,!1);'
    'await e.openVerticalTabs();'
    'const lf=e.app.workspace.getLeavesOfType("vertical-tabs")[0];'
    'if(lf){e.app.workspace.revealLeaf(lf);lf.parent?.selectTab?.(lf)}'
    '};'
    'e.addRibbonIcon("vertical-tabs","打开/切换垂直标签栏",()=>{'
    'const ls=e.app.workspace.leftSplit,'
    'leaf=e.app.workspace.getLeavesOfType("vertical-tabs")[0],'
    'isActive=!!(leaf&&leaf.parent&&leaf.parent.children?.[leaf.parent.currentTab]===leaf),'
    'isAutoHide=!document.body.classList.contains("is-mobile")&&!document.body.classList.contains("disable-autohide-left-sidebar");'
    'if(ls&&!ls.collapsed&&isActive&&!isAutoHide){ls.collapse()}'
    'else{ls?.expand?.();void openVt()}'
    '});'
    'return[e.addCommand({id:"open",name:"打开垂直标签栏",callback:()=>{void openVt()}})]'
    '}'
)


def check_syntax(path: Path) -> bool:
    node = shutil.which("node")
    if node:
        res = subprocess.run([node, "--check", str(path)], capture_output=True, text=True)
        if res.returncode != 0:
            print("SYNTAX CHECK FAILED (node):")
            print(res.stdout, res.stderr)
            return False
        print("JS syntax check: OK (node)")
        return True
    if Path(JSC).exists():
        cmd = [JSC, "-e", f'checkSyntax({str(path)!r}); print("SYNTAX_OK");']
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode != 0 or "SYNTAX_OK" not in res.stdout:
            print("SYNTAX CHECK FAILED (jsc):")
            print(res.stdout, res.stderr)
            return False
        print("JS syntax check: OK (jsc)")
        return True
    print("WARN: neither node nor jsc found, skipping syntax check")
    return True


def make_backup(src: Path) -> Path:
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    if BACKUP_ROOT.parent.exists():
        bak = BACKUP_ROOT / ts / "vertical-tabs" / "main.js"
    else:
        bak = Path(tempfile.gettempdir()) / f"vertical-tabs-ribbon-{ts}.js.bak"
    bak.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, bak)
    return bak


def main():
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--check", action="store_true")
    g.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    if not MAIN_JS.exists():
        print(f"ERROR: not found: {MAIN_JS}")
        sys.exit(1)

    text = MAIN_JS.read_text(encoding="utf-8")
    if NEW_FN in text:
        print("[APPLIED] Vertical Tabs left Ribbon toggle icon (v2)")
        sys.exit(0 if (args.check or check_syntax(MAIN_JS)) else 3)

    source_anchor = None
    if PREV_FN in text:
        source_anchor = PREV_FN
        label = "v1 -> v2"
    elif OLD_FN in text:
        source_anchor = OLD_FN
        label = "stock -> v2"
    else:
        print("CONFLICT: anchor DE(e) not found in vertical-tabs/main.js")
        sys.exit(2)

    if args.check:
        print(f"[PENDING] Vertical Tabs left Ribbon toggle icon ({label})")
        sys.exit(1)

    bak = make_backup(MAIN_JS)
    print(f"Backup saved: {bak}")

    updated = text.replace(source_anchor, NEW_FN, 1)
    MAIN_JS.write_text(updated, encoding="utf-8")
    print(f"Patched ({label}): {MAIN_JS}")
    if not check_syntax(MAIN_JS):
        shutil.copy2(bak, MAIN_JS)
        print("Restored backup due to syntax error!")
        sys.exit(3)


if __name__ == "__main__":
    main()
