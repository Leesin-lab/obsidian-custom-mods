#!/usr/bin/env python3
"""
Idempotent patch for open-tab-settings:
Prevent new files / tabs / splits from ever opening inside an obsidian-hover-editor
floating popover (e.g. OmniChat or pinned note popovers).

Root cause:
  obsidian-hover-editor overrides `popover.rootSplit.getRoot()` to return
  `workspace.rootSplit` and overrides `Workspace.prototype.iterateLeaves()` so
  iterating `rootSplit` also traverses popover leaves. Consequently:
  1. `H(leaf)` in open-tab-settings treats Hover Editor leaves as main tabs.
  2. `createNewLeaf()` calls `getMostRecentLeaf()`, gets the Hover Editor leaf,
     and calls `popover.rootSplit.insertChild(...)`, splitting the Hover Editor
     popover side-by-side with the newly opened file.
  3. `getUnpinnedLeaf()` can return or navigate inside a Hover Editor leaf.
  4. `getAllTabGroups()` can include `popover.rootSplit`.
  5. `getLeaf("split")` can split the Hover Editor popover when it is active.

Usage:
  python3 "scripts/patch_open_tab_settings_exclude_hover.py" --check
  python3 "scripts/patch_open_tab_settings_exclude_hover.py" --apply
  python3 "scripts/patch_open_tab_settings_exclude_hover.py" --restore
"""

import argparse
import os
import shutil
import subprocess
import sys

DEFAULT_VAULT = "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本"
VAULT_DIR = os.environ.get("OBSIDIAN_VAULT", DEFAULT_VAULT)
PLUGIN_DIR = os.path.join(VAULT_DIR, ".obsidian", "plugins", "open-tab-settings")
MAIN_JS = os.path.join(PLUGIN_DIR, "main.js")
BACKUP_JS = os.path.join(
    "/Users/mac/Desktop/口腔笔记 ob/backups/obsidian_plugins/open-tab-settings/main.js.orig"
    if os.path.exists("/Users/mac/Desktop/口腔笔记 ob/backups")
    else PLUGIN_DIR,
    "" if os.path.exists("/Users/mac/Desktop/口腔笔记 ob/backups") else "main.js.bak.ots_hover",
)

MARKER_START = "/* OTS_EXCLUDE_HOVER_START */"
MARKER_END = "/* OTS_EXCLUDE_HOVER_END */"

HELPER_JS_OLD = (
    MARKER_START
    + "function _otsIsHoverLeaf(o){"
    + "if(!o)return!1;"
    + "try{"
    + 'if(o.containerEl&&o.containerEl.closest&&o.containerEl.closest(".hover-popover"))return!0;'
    + 'if(o.view&&o.view.containerEl&&o.view.containerEl.closest&&o.view.containerEl.closest(".hover-popover"))return!0;'
    + "let p=o.parent;"
    + "for(let i=0;i<6&&p;i++,p=p.parent){"
    + 'if(p.containerEl&&p.containerEl.closest&&p.containerEl.closest(".hover-popover"))return!0'
    + "}"
    + 'let he=o.app&&o.app.plugins&&o.app.plugins.plugins&&o.app.plugins.plugins["obsidian-hover-editor"];'
    + "if(he&&Array.isArray(he.activePopovers)){"
    + "for(let pop of he.activePopovers){"
    + "if(!pop||!pop.rootSplit)continue;"
    + "let q=o.parent;"
    + "for(let i=0;i<6&&q;i++,q=q.parent){if(q===pop.rootSplit)return!0}"
    + "}"
    + "}"
    + "}catch(_e){}"
    + "return!1"
    + "}"
    + "function _otsFindMainLeaf(ws){"
    + "let best=null,bestVis=null;"
    + "let scan=root=>{"
    + "if(!root)return;"
    + "ws.iterateLeaves(lf=>{"
    + "if(!lf||_otsIsHoverLeaf(lf)||!(lf.parent instanceof y.WorkspaceTabs))return;"
    + "let p=lf.parent,vis=p.children[p.currentTab]===lf||p.isStacked;"
    + "if(vis&&(!bestVis||(lf.activeTime||0)>(bestVis.activeTime||0)))bestVis=lf;"
    + "if(!best||(lf.activeTime||0)>(best.activeTime||0))best=lf"
    + "},root)"
    + "};"
    + "scan(ws.rootSplit);"
    + "if(!bestVis&&!best&&ws.floatingSplit)scan(ws.floatingSplit);"
    + "return bestVis||best||null"
    + "}"
    + "function H(o){if(_otsIsHoverLeaf(o))return!1;let e=o.getRoot();return(e instanceof y.WorkspaceRoot||e instanceof y.WorkspaceFloating)&&o.parent}"
    + MARKER_END
)

HELPER_JS = (
    MARKER_START
    + "function _otsIsHoverLeaf(o){"
    + "if(!o)return!1;"
    + 'const _sel=".hover-popover,.fs-leaf-view,.float-search-modal";'
    + "try{"
    + "if(o.containerEl&&o.containerEl.closest&&o.containerEl.closest(_sel))return!0;"
    + "if(o.view&&o.view.containerEl&&o.view.containerEl.closest&&o.view.containerEl.closest(_sel))return!0;"
    + "let p=o.parent;"
    + "for(let i=0;i<6&&p;i++,p=p.parent){"
    + "if(p.containerEl&&p.containerEl.closest&&p.containerEl.closest(_sel))return!0"
    + "}"
    + 'let he=o.app&&o.app.plugins&&o.app.plugins.plugins&&o.app.plugins.plugins["obsidian-hover-editor"];'
    + "if(he&&Array.isArray(he.activePopovers)){"
    + "for(let pop of he.activePopovers){"
    + "if(!pop||!pop.rootSplit)continue;"
    + "let q=o.parent;"
    + "for(let i=0;i<6&&q;i++,q=q.parent){if(q===pop.rootSplit)return!0}"
    + "}"
    + "}"
    + "}catch(_e){}"
    + "return!1"
    + "}"
    + "function _otsFindMainLeaf(ws){"
    + "let best=null,bestVis=null;"
    + "let scan=root=>{"
    + "if(!root)return;"
    + "ws.iterateLeaves(lf=>{"
    + "if(!lf||_otsIsHoverLeaf(lf)||!(lf.parent instanceof y.WorkspaceTabs))return;"
    + "let p=lf.parent,vis=p.children[p.currentTab]===lf||p.isStacked;"
    + "if(vis&&(!bestVis||(lf.activeTime||0)>(bestVis.activeTime||0)))bestVis=lf;"
    + "if(!best||(lf.activeTime||0)>(best.activeTime||0))best=lf"
    + "},root)"
    + "};"
    + "scan(ws.rootSplit);"
    + "if(!bestVis&&!best&&ws.floatingSplit)scan(ws.floatingSplit);"
    + "return bestVis||best||null"
    + "}"
    + "function H(o){if(_otsIsHoverLeaf(o))return!1;let e=o.getRoot();return(e instanceof y.WorkspaceRoot||e instanceof y.WorkspaceFloating)&&o.parent}"
    + MARKER_END
)

HUNKS = [
    (
        "exclude hover & float-search preview leaves in H() + add helpers",
        "function H(o){let e=o.getRoot();return(e instanceof y.WorkspaceRoot||e instanceof y.WorkspaceFloating)&&o.parent}",
        HELPER_JS,
    ),
    (
        "upgrade previous hover-only helper to also exclude float-search preview",
        HELPER_JS_OLD,
        HELPER_JS,
    ),
    (
        "guard getLeaf(split) and openedFrom against hover leaves",
        'return a=="tab"||!a&&l.openInNewTab?u=t.createNewLeaf(a?void 0:!0,l):a?u=i.call(this,a,...n):u=t.getUnpinnedLeaf(!0,l),u.openTabSettings={...u.openTabSettings,openInfo:{openMode:a,override:r,openedFrom:c==null?void 0:c.id}},u',
        'if(a=="tab"||!a&&l.openInNewTab){u=t.createNewLeaf(a?void 0:!0,l)}else if(a){if(a=="split"&&c&&_otsIsHoverLeaf(c)){let _ml=_otsFindMainLeaf(this);u=_ml?this.createLeafBySplit(_ml,...n):i.call(this,a,...n)}else{u=i.call(this,a,...n)}}else{u=t.getUnpinnedLeaf(!0,l)}return u.openTabSettings={...u.openTabSettings,openInfo:{openMode:a,override:r,openedFrom:c&&!_otsIsHoverLeaf(c)?c.id:void 0}},u',
    ),
    (
        "exclude hover splits in getAllTabGroups()",
        "getAllTabGroups(t){let i=new Set;return this.app.workspace.iterateAllLeaves(s=>{s.getRoot()==t&&i.add(s.parent)}),[...i]}",
        "getAllTabGroups(t){let i=new Set;return this.app.workspace.iterateAllLeaves(s=>{!_otsIsHoverLeaf(s)&&s.parent instanceof y.WorkspaceTabs&&s.getRoot()==t&&i.add(s.parent)}),[...i]}",
    ),
    (
        "ensure createNewLeaf() never picks a hover popover split",
        ',a=s.getMostRecentLeaf();if(!a)throw new Error("No tab group found.");let r=a.getRoot(),l=a.parent,c;',
        ',a=s.getMostRecentLeaf();if(!a||_otsIsHoverLeaf(a)||!(a.parent instanceof y.WorkspaceTabs))a=_otsFindMainLeaf(s);if(!a)throw new Error("No tab group found.");let r=a.getRoot(),l=a.parent,c;',
    ),
    (
        "ensure getUnpinnedLeaf() never returns or navigates a hover leaf",
        "getUnpinnedLeaf(t=!0,i={}){var c,u;let s=this.app.workspace,n={...this.settings,...i},a=(c=s.getActiveViewOfType(y.View))==null?void 0:c.leaf;if(a!=null&&a.canNavigate())return a;let r=(u=a==null?void 0:a.getContainer())!=null?u:s.rootSplit,l=null;return s.iterateLeaves(r,p=>{if(p.canNavigate()){let f=p.parent;f&&(f.children[f.currentTab]===p||f instanceof y.WorkspaceTabs&&f.isStacked)&&(!l||l.activeTime<p.activeTime)&&(l=p)}}),l?t&&s.setActiveLeaf(l):l=this.createNewLeaf(t,n),l}",
        "getUnpinnedLeaf(t=!0,i={}){var c,u;let s=this.app.workspace,n={...this.settings,...i},a=(c=s.getActiveViewOfType(y.View))==null?void 0:c.leaf;if(a&&_otsIsHoverLeaf(a))a=null;if(a!=null&&a.canNavigate())return a;let r=(u=a==null?void 0:a.getContainer())!=null?u:s.rootSplit,l=null;return s.iterateLeaves(r,p=>{if(_otsIsHoverLeaf(p))return;if(p.canNavigate()){let f=p.parent;f instanceof y.WorkspaceTabs&&(f.children[f.currentTab]===p||f.isStacked)&&(!l||l.activeTime<p.activeTime)&&(l=p)}}),l?t&&s.setActiveLeaf(l):l=this.createNewLeaf(t,n),l}",
    ),
]


def verify_syntax(path: str) -> None:
    node = shutil.which("node")
    if not node:
        return
    res = subprocess.run([node, "--check", path], capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"node --check failed:\n{res.stderr}")


def cmd_check() -> int:
    if not os.path.exists(MAIN_JS):
        print(f"ERROR: {MAIN_JS} not found", file=sys.stderr)
        return 1
    src = open(MAIN_JS, "r", encoding="utf-8").read()
    if all(new in src for _, _, new in HUNKS):
        print(f"ALREADY_PATCHED: {len(HUNKS)}/{len(HUNKS)} hunks active.")
        return 0
    missing = []
    ready = []
    for name, old, new in HUNKS:
        if new in src:
            continue
        if name.startswith("exclude hover & float-search") and HELPER_JS_OLD in src:
            continue
        if name.startswith("upgrade previous hover-only") and HELPER_JS_OLD not in src:
            continue
        cnt = src.count(old)
        if cnt == 1:
            ready.append(name)
        else:
            missing.append(f"{name} (count={cnt})")
    if missing:
        print("ANCHOR_MISMATCH:", "; ".join(missing), file=sys.stderr)
        return 2
    print(f"CHECK_OK: {len(ready)} hunk(s) ready:")
    for r in ready:
        print("  -", r)
    return 1


def cmd_apply() -> int:
    if not os.path.exists(MAIN_JS):
        print(f"ERROR: {MAIN_JS} not found", file=sys.stderr)
        return 1
    src = open(MAIN_JS, "r", encoding="utf-8").read()
    if all(new in src for _, _, new in HUNKS):
        print(f"ALREADY_PATCHED: {len(HUNKS)}/{len(HUNKS)} hunks active.")
        verify_syntax(MAIN_JS)
        return 0

    pending = []
    missing = []
    for name, old, new in HUNKS:
        if new in src:
            continue
        if name.startswith("exclude hover & float-search") and HELPER_JS_OLD in src:
            continue
        if name.startswith("upgrade previous hover-only") and HELPER_JS_OLD not in src:
            continue
        cnt = src.count(old)
        if cnt == 1:
            pending.append((name, old, new))
        else:
            missing.append(f"{name} (count={cnt})")
    if missing:
        print("ANCHOR_MISMATCH:", "; ".join(missing), file=sys.stderr)
        return 2

    os.makedirs(os.path.dirname(BACKUP_JS), exist_ok=True)
    if not os.path.exists(BACKUP_JS):
        shutil.copy2(MAIN_JS, BACKUP_JS)
        print(f"Backup created: {BACKUP_JS}")

    patched = src
    for name, old, new in pending:
        patched = patched.replace(old, new, 1)
        print(f"  [OK] {name}")

    with open(MAIN_JS, "w", encoding="utf-8") as f:
        f.write(patched)

    try:
        verify_syntax(MAIN_JS)
    except Exception as exc:
        print(f"ERROR: {exc} — restoring backup!", file=sys.stderr)
        shutil.copy2(BACKUP_JS, MAIN_JS)
        return 3

    print(f"PATCH_APPLIED: Applied {len(pending)} hunk(s) cleanly.")
    return 0


def cmd_restore() -> int:
    if not os.path.exists(BACKUP_JS):
        print(f"ERROR: Backup not found: {BACKUP_JS}", file=sys.stderr)
        return 1
    shutil.copy2(BACKUP_JS, MAIN_JS)
    print(f"RESTORED: {MAIN_JS} from {BACKUP_JS}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    g = parser.add_mutually_exclusive_group(required=True)
    g.add_argument("--check", action="store_true")
    g.add_argument("--apply", action="store_true")
    g.add_argument("--restore", action="store_true")
    args = parser.parse_args()
    if args.check:
        return cmd_check()
    if args.apply:
        return cmd_apply()
    return cmd_restore()


if __name__ == "__main__":
    raise SystemExit(main())
