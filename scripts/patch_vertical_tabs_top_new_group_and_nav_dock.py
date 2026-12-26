#!/usr/bin/env python3
"""
Idempotent patch for vertical-tabs:
1. Move the "+ 新建分组" (slot-new / KT) button from the bottom of the group list
   to the very top (right below the toolbar), while preserving drag-to-split behavior.
2. Automatically dock Notebook Navigator into an independently rendered & scrolled
   bottom pane directly below Vertical Tabs inside the left sidebar (`leftSplit`),
   so drilling into subfolders/grandchild folders in Navigator never disturbs the
   scroll position of tab groups above, with a native draggable height divider.
3. Register a command ("垂直标签栏：切换底部停靠 Notebook Navigator") to toggle docking.

Usage:
  python3 "scripts/patch_vertical_tabs_top_new_group_and_nav_dock.py" --check
  python3 "scripts/patch_vertical_tabs_top_new_group_and_nav_dock.py" --apply
  python3 "scripts/patch_vertical_tabs_top_new_group_and_nav_dock.py" --restore
"""

import argparse
import os
import shutil
import subprocess
import sys

DEFAULT_VAULT = "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本"
VAULT_DIR = os.environ.get("OBSIDIAN_VAULT", DEFAULT_VAULT)
PLUGIN_DIR = os.path.join(VAULT_DIR, ".obsidian", "plugins", "vertical-tabs")
MAIN_JS = os.path.join(PLUGIN_DIR, "main.js")

BACKUP_ROOT = "/Users/mac/Desktop/口腔笔记 ob/backups/obsidian_plugins/vertical-tabs"
if os.path.exists("/Users/mac/Desktop/口腔笔记 ob/backups"):
    BACKUP_JS = os.path.join(BACKUP_ROOT, "main.js.before_nav_dock")
else:
    BACKUP_JS = os.path.join(PLUGIN_DIR, "main.js.bak.nav_dock")

MARKER_START = "/* VT_TOP_NEW_GROUP_AND_NAV_DOCK_START */"
MARKER_END = "/* VT_TOP_NEW_GROUP_AND_NAV_DOCK_END */"

DOCK_HELPER_JS = (
    MARKER_START
    + "async function _vtEnsureNavigatorBottomDock(app,forceCreate=!1){"
    + "try{"
    + "const ws=app&&app.workspace;if(!ws||!ws.leftSplit)return!1;"
    + "if(globalThis.localStorage&&globalThis.localStorage.getItem('vt_nav_dock_disabled')==='1'&&!forceCreate)return!1;"
    + "const enabled=app.plugins&&app.plugins.enabledPlugins;"
    + "if(enabled&&!enabled.has('notebook-navigator'))return!1;"
    + "const left=ws.leftSplit;"
    + "const vtLeaves=ws.getLeavesOfType('vertical-tabs')||[];"
    + "const vtLeaf=vtLeaves.find(l=>l&&l.getRoot&&l.getRoot()===left);"
    + "if(!vtLeaf||!vtLeaf.parent)return!1;"
    + "const nnLeaves=ws.getLeavesOfType('notebook-navigator')||[];"
    + "const alreadyDocked=nnLeaves.find(l=>l&&l.getRoot&&l.getRoot()===left&&l.parent&&l.parent!==vtLeaf.parent);"
    + "if(alreadyDocked)return!0;"
    + "const sameGroupNn=nnLeaves.filter(l=>l&&l.parent===vtLeaf.parent);"
    + "if(!sameGroupNn.length&&!forceCreate&&nnLeaves.length>0)return!1;"
    + "const prevActive=ws.activeLeaf;"
    + "for(const l of sameGroupNn){try{l.detach()}catch(_e){}}"
    + "const bottomLeaf=ws.getLeftLeaf(!0);"
    + "if(!bottomLeaf)return!1;"
    + "await bottomLeaf.setViewState({type:'notebook-navigator',active:!1});"
    + "try{if(vtLeaf.parent&&typeof vtLeaf.parent.selectTab==='function')vtLeaf.parent.selectTab(vtLeaf)}catch(_e){}"
    + "try{"
    + "if(vtLeaf.parent&&bottomLeaf.parent&&vtLeaf.parent!==bottomLeaf.parent){"
    + "if(typeof vtLeaf.parent.setDimension==='function')vtLeaf.parent.setDimension(48);"
    + "if(typeof bottomLeaf.parent.setDimension==='function')bottomLeaf.parent.setDimension(52);"
    + "if(typeof left.onResize==='function')left.onResize()"
    + "}"
    + "}catch(_e){}"
    + "try{if(prevActive&&prevActive.getRoot&&prevActive.getRoot()===ws.rootSplit)ws.setActiveLeaf(prevActive,{focus:!1})}catch(_e){}"
    + "return!0"
    + "}catch(err){console.warn('[vt-nav-dock] dock failed:',err);return!1}"
    + "}"
    + "async function _vtToggleNavigatorBottomDock(app){"
    + "const ws=app&&app.workspace;if(!ws||!ws.leftSplit)return;"
    + "const left=ws.leftSplit;"
    + "const vtLeaf=(ws.getLeavesOfType('vertical-tabs')||[]).find(l=>l&&l.getRoot&&l.getRoot()===left);"
    + "const nnLeaves=ws.getLeavesOfType('notebook-navigator')||[];"
    + "const docked=nnLeaves.find(l=>l&&l.getRoot&&l.getRoot()===left&&vtLeaf&&l.parent!==vtLeaf.parent);"
    + "if(docked){"
    + "try{globalThis.localStorage&&globalThis.localStorage.setItem('vt_nav_dock_disabled','1')}catch(_e){}"
    + "try{docked.detach()}catch(_e){}"
    + "const tabLeaf=ws.getLeftLeaf(!1);"
    + "if(tabLeaf)await tabLeaf.setViewState({type:'notebook-navigator',active:!1});"
    + "if(vtLeaf&&vtLeaf.parent&&typeof vtLeaf.parent.selectTab==='function')vtLeaf.parent.selectTab(vtLeaf);"
    + "return"
    + "}"
    + "try{globalThis.localStorage&&globalThis.localStorage.removeItem('vt_nav_dock_disabled')}catch(_e){}"
    + "await _vtEnsureNavigatorBottomDock(app,!0)"
    + "}"
    + MARKER_END
)

HUNKS = [
    (
        "localize + New group button title to 新建分组",
        'KT=()=>{let e=Wr(),t=e.workspace,{lockFocusOnLeaf:n}=R();return(0,ZT.jsx)(Un,{title:"New group",icon:"plus",id:"slot-new",isTab:!1,isGroupSlot:!0,',
        'KT=()=>{let e=Wr(),t=e.workspace,{lockFocusOnLeaf:n}=R();return(0,ZT.jsx)(Un,{title:"新建分组",icon:"plus",id:"slot-new",isTab:!1,isGroupSlot:!0,',
    ),
    (
        "move + 新建分组 (KT / slot-new) to very top of vertical-tabs group list",
        '(0,ln.jsxs)(gf,{items:[...e,"slot-new"],children:[e.map(m=>{let g=t.get(m);if(!g)return null;let{group:w,groupType:T,leafIDs:E}=g;return(0,ln.jsx)(qT,{type:T,group:w,children:(C,I)=>(0,ln.jsxs)(gf,{items:[...E,`slot-${m}`],children:[E.map((W,P,N)=>{var te;let q=P===N.length-1,J=(te=n.get(W))==null?void 0:te.leaf;return J?(0,ln.jsx)($T,{leaf:J,index:P+1,isLast:q,isSingleGroup:C,viewType:I},W):null}),(0,ln.jsx)(XT,{group:g.group,groupID:m})]})},m)}),(0,ln.jsx)(KT,{})]})',
        '(0,ln.jsxs)(gf,{items:["slot-new",...e],children:[(0,ln.jsx)(KT,{}),e.map(m=>{let g=t.get(m);if(!g)return null;let{group:w,groupType:T,leafIDs:E}=g;return(0,ln.jsx)(qT,{type:T,group:w,children:(C,I)=>(0,ln.jsxs)(gf,{items:[...E,`slot-${m}`],children:[E.map((W,P,N)=>{var te;let q=P===N.length-1,J=(te=n.get(W))==null?void 0:te.leaf;return J?(0,ln.jsx)($T,{leaf:J,index:P+1,isLast:q,isSingleGroup:C,viewType:I},W):null}),(0,ln.jsx)(XT,{group:g.group,groupID:m})]})},m)})]})',
    ),
    (
        "inject auto-dock helpers and register command in vertical-tabs onload",
        "this.app.workspace.onLayoutReady(()=>{Pp(),this.openVerticalTabs(),window.setTimeout(()=>{R.getState().refreshToggleButtons(this.app)},100)})",
        'this.addCommand({id:"vt-toggle-navigator-bottom-dock",name:"垂直标签栏：切换底部停靠 Notebook Navigator",callback:()=>{void _vtToggleNavigatorBottomDock(this.app)}}),this.app.workspace.onLayoutReady(()=>{Pp(),this.openVerticalTabs(),window.setTimeout(()=>{R.getState().refreshToggleButtons(this.app)},100),window.setTimeout(()=>{void _vtEnsureNavigatorBottomDock(this.app,!1)},450)})',
    ),
]


def verify_syntax(path: str) -> None:
    node = shutil.which("node")
    if not node:
        return
    res = subprocess.run([node, "--check", path], capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"node --check failed:\n{res.stderr}")


def check_status() -> int:
    if not os.path.exists(MAIN_JS):
        print(f"MISSING: {MAIN_JS}")
        return 2
    js = open(MAIN_JS, encoding="utf-8").read()
    all_patched = MARKER_START in js and MARKER_END in js and all(rep in js for _, _, rep in HUNKS)
    if all_patched:
        print("STATUS: ALREADY_PATCHED (helpers + 3/3 hunks present)")
        return 0
    missing = [name for name, tgt, rep in HUNKS if tgt not in js and rep not in js]
    if missing:
        print("STATUS: ANCHOR_MISMATCH:", missing)
        return 1
    print("STATUS: READY_TO_PATCH")
    return 1


def apply_patch() -> int:
    if not os.path.exists(MAIN_JS):
        print(f"ERROR: vertical-tabs not found at {MAIN_JS}", file=sys.stderr)
        return 2
    js = open(MAIN_JS, encoding="utf-8").read()
    if MARKER_START in js and MARKER_END in js and all(rep in js for _, _, rep in HUNKS):
        verify_syntax(MAIN_JS)
        print("ALREADY_PATCHED (idempotent no-op, syntax OK)")
        return 0

    os.makedirs(os.path.dirname(BACKUP_JS), exist_ok=True)
    if not os.path.exists(BACKUP_JS):
        shutil.copy2(MAIN_JS, BACKUP_JS)

    new_js = js
    if MARKER_START not in new_js:
        anchor = "var ou=class extends Ue.Plugin{"
        if new_js.count(anchor) != 1:
            raise RuntimeError(f"Plugin class anchor expected 1 match, found {new_js.count(anchor)}")
        new_js = new_js.replace(anchor, DOCK_HELPER_JS + "\n" + anchor, 1)

    for name, tgt, rep in HUNKS:
        if rep in new_js:
            continue
        cnt = new_js.count(tgt)
        if cnt != 1:
            raise RuntimeError(f"Hunk '{name}' expected 1 match, found {cnt}")
        new_js = new_js.replace(tgt, rep, 1)

    tmp_js = os.path.join(PLUGIN_DIR, ".tmp_vt_nav_dock_main.js")
    with open(tmp_js, "w", encoding="utf-8") as f:
        f.write(new_js)
    try:
        verify_syntax(tmp_js)
        os.replace(tmp_js, MAIN_JS)
    except Exception:
        if os.path.exists(tmp_js):
            os.remove(tmp_js)
        raise

    print(f"PATCH_APPLIED_OK (helpers + 3/3 hunks; backup={BACKUP_JS})")
    return 0


def restore_backup() -> int:
    if not os.path.exists(BACKUP_JS):
        print("ERROR: Backup file not found.", file=sys.stderr)
        return 1
    shutil.copy2(BACKUP_JS, MAIN_JS)
    verify_syntax(MAIN_JS)
    print("RESTORED_FROM_BACKUP_OK")
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="Patch vertical-tabs: top New group + bottom Navigator dock.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true")
    group.add_argument("--apply", action="store_true")
    group.add_argument("--restore", action="store_true")
    args = parser.parse_args()
    if args.check:
        sys.exit(check_status())
    if args.apply:
        sys.exit(apply_patch())
    if args.restore:
        sys.exit(restore_backup())


if __name__ == "__main__":
    main()
