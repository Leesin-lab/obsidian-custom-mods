import os
#!/usr/bin/env python3
"""
Idempotent performance & auto-hide patch for Obsidian Vertical Tabs (vertical-tabs v0.19.1+):
  1. vertical-tabs-batch-layout: Cache getBoundingClientRect() once per .workspace-tabs
     and batch all DOM reads before writes in updatePositionLabels() to eliminate forced
     synchronous layouts during sidebar animations.
  2. vertical-tabs-always-hide-horizontal: Keep .vt-horizontal-tabs-hidden active
     whenever autoHideHorizontalTabs is enabled and Vertical Tabs is mounted in a sidebar,
     even when that sidebar is auto-hidden, collapsed, or switched to another panel.

Usage:
    python3 "scripts/patch_vertical_tabs_perf.py" --check
    python3 "scripts/patch_vertical_tabs_perf.py" --apply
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
BACKUP_ROOT = Path("/Users/mac/Desktop/口腔笔记 ob/backups/obsidian-plugins")
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"

PATCHES = [
    (
        "vertical-tabs-batch-layout (Ub)",
        'Ub=e=>{let t=e.filter(u=>u.clientHeight>0&&u.clientWidth>0),n=t.map(u=>u.getBoundingClientRect().x),r=t.map(u=>u.getBoundingClientRect().y),o=Math.min(...n),i=Math.min(...r),s=Math.max(...n),a=t.find(u=>u.getBoundingClientRect().x===o&&u.getBoundingClientRect().y===i),l=t.find(u=>u.getBoundingClientRect().x===s&&u.getBoundingClientRect().y===i),c=t.filter(u=>u.getBoundingClientRect().y===i);return{topLeftContainer:a,topRightContainer:l,allTopContainers:c}},',
        '/* PERF_PATCH: vertical-tabs-batch-layout */Ub=e=>{let t=[];for(let u of e){let b=u.getBoundingClientRect();b.height>0&&b.width>0&&t.push({el:u,x:b.x,y:b.y})}if(!t.length)return{topLeftContainer:void 0,topRightContainer:void 0,allTopContainers:[]};let o=Infinity,i=Infinity,s=-Infinity;for(let u of t)u.x<o&&(o=u.x),u.y<i&&(i=u.y),u.x>s&&(s=u.x);let a,l,c=[];for(let u of t)u.y===i&&(c.push(u.el),!a&&u.x===o&&(a=u.el),!l&&u.x===s&&(l=u.el));return{topLeftContainer:a,topRightContainer:l,allTopContainers:c}},',
    ),
    (
        "vertical-tabs-batch-layout (updatePositionLabels)",
        'updatePositionLabels:()=>{let n=Array.from(activeDocument.querySelectorAll(".workspace-tabs"));n.forEach(l=>{l.classList.remove("vt-mod-top-left-space","vt-mod-top-right-space","vt-mod-top-right-main")});let{topLeftContainer:r,topRightContainer:o,allTopContainers:i}=Ub(n);r==null||r.classList.add("vt-mod-top-left-space"),o==null||o.classList.add("vt-mod-top-right-space");let s=n.filter(l=>{var c;return!((c=l.parentElement)!=null&&c.hasClass("mod-right-split"))}),a=Ub(s).topRightContainer;a==null||a.classList.add("vt-mod-top-right-main"),i.forEach(l=>{l.classList.add("vt-mod-top-space")}),e({topLeftContainer:r,topRightContainer:o,topRightMainContainer:a,allTopContainers:i})},',
        'updatePositionLabels:()=>{let n=Array.from(activeDocument.querySelectorAll(".workspace-tabs")),{topLeftContainer:r,topRightContainer:o,allTopContainers:i}=Ub(n),s=n.filter(l=>{var c;return!((c=l.parentElement)!=null&&c.hasClass("mod-right-split"))}),a=Ub(s).topRightContainer;n.forEach(l=>{l.classList.toggle("vt-mod-top-left-space",l===r),l.classList.toggle("vt-mod-top-right-space",l===o),l.classList.toggle("vt-mod-top-right-main",l===a)}),i.forEach(l=>{l.classList.contains("vt-mod-top-space")||l.classList.add("vt-mod-top-space")}),e({topLeftContainer:r,topRightContainer:o,topRightMainContainer:a,allTopContainers:i})},',
    ),
    (
        "vertical-tabs-always-hide-horizontal",
        'function tu(e,t){let n=e.workspace,r=t&&_E(e,n.leftSplit),o=t&&_E(e,n.rightSplit);n.containerEl.toggleClass("vt-horizontal-tabs-hidden",r||o),n.containerEl.toggleClass("vt-in-right-sidebar",!fm.Platform.isMobile&&o)}',
        '/* PERF_PATCH: vertical-tabs-always-hide-horizontal */function tu(e,t){let n=e.workspace,r=t&&(_E(e,n.leftSplit)||e.workspace.getLeavesOfType(Ye).some(i=>i.getRoot()===n.leftSplit)),o=t&&(_E(e,n.rightSplit)||e.workspace.getLeavesOfType(Ye).some(i=>i.getRoot()===n.rightSplit));n.containerEl.toggleClass("vt-horizontal-tabs-hidden",r||o),n.containerEl.toggleClass("vt-in-right-sidebar",!fm.Platform.isMobile&&o)}',
    ),
]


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
        bak = Path(tempfile.gettempdir()) / f"vertical-tabs-main-{ts}.js.bak"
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
    pending = []
    conflicts = []
    for name, old, new in PATCHES:
        if new in text:
            print(f"[APPLIED] {name}")
        elif old in text:
            print(f"[PENDING] {name}")
            pending.append((name, old, new))
        else:
            print(f"[CONFLICT] anchor not found for: {name}")
            conflicts.append(name)

    if conflicts:
        sys.exit(2)
    if not pending:
        sys.exit(0 if (args.check or check_syntax(MAIN_JS)) else 3)
    if args.check:
        sys.exit(1)

    bak = make_backup(MAIN_JS)
    print(f"Backup saved: {bak}")

    updated = text
    for _, old, new in pending:
        updated = updated.replace(old, new, 1)

    MAIN_JS.write_text(updated, encoding="utf-8")
    print(f"Patched: {MAIN_JS}")
    if not check_syntax(MAIN_JS):
        shutil.copy2(bak, MAIN_JS)
        print("Restored backup due to syntax error!")
        sys.exit(3)


if __name__ == "__main__":
    main()
