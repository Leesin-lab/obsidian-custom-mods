import os
#!/usr/bin/env python3
"""
Idempotent patch for Obsidian Vertical Tabs (vertical-tabs v0.19.1+):
Adds a toggle ribbon icon ("vertical-tabs") to the left Ribbon bar so users can
hide the top-left horizontal tab icon while still opening/toggling Vertical Tabs
with a single click from the left Ribbon.

Behavior when clicking the Ribbon icon:
  - If left sidebar is collapsed -> expand & reveal Vertical Tabs.
  - If left sidebar is open on another panel -> switch to Vertical Tabs.
  - If left sidebar is already open on Vertical Tabs -> collapse left sidebar.

Usage:
    python3 "scripts/patch_vertical_tabs_ribbon.py" --check
    python3 "scripts/patch_vertical_tabs_ribbon.py" --apply
"""

import argparse
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

MAIN_JS = Path(
    os.path.join(os.environ.get("OBSIDIAN_VAULT", "."), ".obsidian/plugins/vertical-tabs/main.js")
)
BACKUP_ROOT = Path("/Users/mac/Desktop/口腔笔记 ob/backups/obsidian")
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"

OLD_FN = 'function DE(e){return[e.addCommand({id:"open",name:"打开垂直标签栏",callback:()=>{x.getState().toggleBackgroundMode(e.app,!1),e.openVerticalTabs()}})]}'
NEW_FN = (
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


def check_syntax(path: Path) -> bool:
    if not Path(JSC).exists():
        print("WARN: jsc not found, skipping syntax check")
        return True
    cmd = [JSC, "-e", f'checkSyntax({str(path)!r}); print("SYNTAX_OK");']
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0 or "SYNTAX_OK" not in res.stdout:
        print("SYNTAX CHECK FAILED:")
        print(res.stdout)
        print(res.stderr)
        return False
    print("JS syntax check: OK")
    return True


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
        print("[APPLIED] Vertical Tabs left Ribbon toggle icon")
        sys.exit(0 if (args.check or check_syntax(MAIN_JS)) else 3)
    if OLD_FN not in text:
        print("CONFLICT: anchor DE(e) not found in vertical-tabs/main.js")
        sys.exit(2)

    if args.check:
        print("[PENDING] Vertical Tabs left Ribbon toggle icon")
        sys.exit(1)

    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    bak = BACKUP_ROOT / ts / "vertical-tabs/main.js"
    bak.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(MAIN_JS, bak)
    print(f"Backup saved: {bak}")

    updated = text.replace(OLD_FN, NEW_FN, 1)
    MAIN_JS.write_text(updated, encoding="utf-8")
    print(f"Patched: {MAIN_JS}")
    if not check_syntax(MAIN_JS):
        shutil.copy2(bak, MAIN_JS)
        print("Restored backup due to syntax error!")
        sys.exit(3)


if __name__ == "__main__":
    main()
