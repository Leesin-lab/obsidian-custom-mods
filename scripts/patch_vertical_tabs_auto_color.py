#!/usr/bin/env python3
"""
Idempotent default tab color + dynamic folder-color resolver hook + color-grouped numeric sort
patch for Obsidian Vertical Tabs (vertical-tabs v0.19.1+):
  1. Adds vtAutoTabColor(app, leaf) with hook `globalThis.__vtTabColorResolver(app, leaf)`:
       - Returns color string (#hex or var(--color-*)) -> use that color
       - Returns null -> explicitly no color (suppress legacy rules)
       - Returns undefined (or hook absent) -> fall back to legacy PDF/北医/人卫 rules
     Manual per-tab colors via "更改颜色" always take precedence; choosing "默认"
     restores the automatic color.
  2. Adds "按颜色分类 + 序号排序" (colorAndTitle) sort strategy:
       - Uses `globalThis.__vtTabColorRank(color)` if installed so #hex and semantic
         colors group by hue bucket (Red -> Orange -> Yellow -> Green -> Cyan -> Blue
         -> Purple -> Pink -> Custom -> Default)
       - Within each color bucket/color, sorts by chapter/sequence number ascending,
         then zh-CN natural title order.
       - Automatically re-sorts when tab color/title metadata changes or finishes loading.
  3. Exposes `globalThis.__vtForceColorRefresh(forceColorSort?)` so the companion
     `vt-folder-colors` plugin can instantly refresh colors and sort order without
     writing to IndexedDB.

Supports idempotent migration from BOTH clean original vertical-tabs and v1 patched main.js.

Usage:
    python3 "scripts/patch_vertical_tabs_auto_color.py" --check
    python3 "scripts/patch_vertical_tabs_auto_color.py" --apply
"""

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime
from pathlib import Path

VAULT_DIR = Path(
    os.environ.get(
        "OBSIDIAN_VAULT",
        "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本",
    )
)
MAIN_JS = VAULT_DIR / ".obsidian/plugins/vertical-tabs/main.js"
BACKUP_ROOT = Path("/Users/mac/Desktop/口腔笔记 ob/backups/obsidian-plugins")
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"

# V1 anchors (for clean upgrade from previously patched main.js)
V1_AUTO_COLOR_FN = (
    '/* AUTO_COLOR_PATCH: vertical-tabs-default-tab-color */'
    'vtAutoTabColor=(e,t)=>{try{'
    'let n=t&&t.getViewState?t.getViewState():null,'
    'r=n&&n.type,'
    'o=wt(e,t),'
    'i=(o&&o.path)||(n&&n.state&&n.state.file)||"";'
    'if(r==="pdf"||(o&&o.extension==="pdf")||/\\.pdf$/i.test(i))return"var(--color-red)";'
    'let s=i.includes("\\u5317\\u533b"),a=i.includes("\\u4eba\\u536b");'
    'if(s&&!a)return"var(--color-green)";'
    'if(a&&!s)return"var(--color-blue)";'
    'if(s&&a){'
    'if(/\\/\\u5317\\u533b[^\\/]*\\//.test(i))return"var(--color-green)";'
    'if(/\\/\\u4eba\\u536b[^\\/]*\\//.test(i))return"var(--color-blue)";'
    '}'
    '}catch(n){}return void 0},'
)

V1_COLOR_SORT_FN = (
    '/* COLOR_SORT_PATCH: vertical-tabs-color-and-title-sort */'
    'var vtColorOrder=["var(--color-red)","var(--color-orange)","var(--color-yellow)",'
    '"var(--color-green)","var(--color-cyan)","var(--color-blue)","var(--color-purple)","var(--color-pink)"];'
    'function vtExtractSeq(e){'
    'if(!e)return Infinity;'
    'let t=e.match(/^\\s*(\\d+)/);if(t)return parseInt(t[1],10);'
    't=e.match(/\\u7b2c\\s*(\\d+)\\s*\\u7ae0/);if(t)return parseInt(t[1],10);'
    't=e.match(/^\\s*C(\\d+)/i);if(t)return parseInt(t[1],10);'
    'return Infinity}'
    'function vtEffectiveColor(e){'
    'try{'
    'let t=H.getState().tabMetadata.get(e.id);'
    'if(t&&t.color)return t.color;'
    'if(typeof vtAutoTabColor==="function")return vtAutoTabColor(e.app||window.app,e)'
    '}catch(t){}return void 0}'
    'function vtEffectiveTitle(e){'
    'try{'
    'let t=H.getState().tabMetadata.get(e.id);'
    'if(t&&t.title)return String(t.title)'
    '}catch(t){}'
    'return e&&typeof e.getDisplayText==="function"?String(e.getDisplayText()||""):""}'
    'function vtColorTitleCompare(e,t){'
    'let n=vtEffectiveColor(e),r=vtEffectiveColor(t),'
    'o=n?vtColorOrder.indexOf(n):99,i=r?vtColorOrder.indexOf(r):99;'
    'o=o===-1?50:o;i=i===-1?50:i;'
    'if(o!==i)return o-i;'
    'let s=vtEffectiveTitle(e),a=vtEffectiveTitle(t),'
    'l=vtExtractSeq(s),c=vtExtractSeq(a);'
    'if(l!==c)return l-c;'
    'return s.localeCompare(a,"zh-CN",{numeric:!0,sensitivity:"base"})}'
)

# V2 payloads (dynamic resolver hook + arbitrary hex hue sort + live refresh bridge)
AUTO_COLOR_FN = (
    '/* AUTO_COLOR_PATCH_V2: vertical-tabs-default-tab-color */'
    'vtAutoTabColor=(e,t)=>{try{'
    'if(typeof globalThis.__vtTabColorResolver==="function"){'
    'let c=globalThis.__vtTabColorResolver(e,t);'
    'if(c===null)return void 0;'
    'if(typeof c==="string"&&c)return c;'
    '}'
    'let n=t&&t.getViewState?t.getViewState():null,'
    'r=n&&n.type,'
    'o=wt(e,t),'
    'i=(o&&o.path)||(n&&n.state&&n.state.file)||"";'
    'if(r==="pdf"||(o&&o.extension==="pdf")||/\\.pdf$/i.test(i))return"var(--color-red)";'
    'let s=i.includes("\\u5317\\u533b"),a=i.includes("\\u4eba\\u536b");'
    'if(s&&!a)return"var(--color-green)";'
    'if(a&&!s)return"var(--color-blue)";'
    'if(s&&a){'
    'if(/\\/\\u5317\\u533b[^\\/]*\\//.test(i))return"var(--color-green)";'
    'if(/\\/\\u4eba\\u536b[^\\/]*\\//.test(i))return"var(--color-blue)";'
    '}'
    '}catch(n){}return void 0},'
)

V1_SNIPPET = (
    'we=H(k=>{var D;return(D=k.tabMetadata.get(i.id))==null?void 0:D.color})||vtAutoTabColor(r,i),'
)
OLD_SNIPPET = (
    'we=H(k=>{var D;return(D=k.tabMetadata.get(i.id))==null?void 0:D.color}),'
)
NEW_SNIPPET = (
    'we=(k=>typeof k==="string"&&k.indexOf("__vt_auto__:")===0?vtAutoTabColor(r,i):k)'
    '(H(k=>{var D;return((D=k.tabMetadata.get(i.id))==null?void 0:D.color)||("__vt_auto__:"+(k.vtColorRev||0))})),'
)

OLD_HELPER_ANCHOR = (
    'Zs=e=>{e&&(delete e.dataset.color,e.style.removeProperty("--vt-custom-color"))},'
)
NEW_HELPER_ANCHOR = OLD_HELPER_ANCHOR + AUTO_COLOR_FN
V1_HELPER_BLOCK = OLD_HELPER_ANCHOR + V1_AUTO_COLOR_FN

COLOR_SORT_FN = (
    '/* COLOR_SORT_PATCH_V2: vertical-tabs-color-and-title-sort */'
    'var vtColorOrder=["var(--color-red)","var(--color-orange)","var(--color-yellow)",'
    '"var(--color-green)","var(--color-cyan)","var(--color-blue)","var(--color-purple)","var(--color-pink)"];'
    'function vtExtractSeq(e){'
    'if(!e)return Infinity;'
    'let t=e.match(/^\\s*(\\d+)/);if(t)return parseInt(t[1],10);'
    't=e.match(/\\u7b2c\\s*(\\d+)\\s*\\u7ae0/);if(t)return parseInt(t[1],10);'
    't=e.match(/^\\s*C(\\d+)/i);if(t)return parseInt(t[1],10);'
    'return Infinity}'
    'function vtEffectiveColor(e){'
    'try{'
    'let t=H.getState().tabMetadata.get(e.id);'
    'if(t&&t.color)return t.color;'
    'if(typeof vtAutoTabColor==="function")return vtAutoTabColor(e.app||window.app,e)'
    '}catch(t){}return void 0}'
    'function vtEffectiveTitle(e){'
    'try{'
    'let t=H.getState().tabMetadata.get(e.id);'
    'if(t&&t.title)return String(t.title)'
    '}catch(t){}'
    'return e&&typeof e.getDisplayText==="function"?String(e.getDisplayText()||""):""}'
    'function vtColorRank(e){'
    'if(!e)return 99;'
    'try{if(typeof globalThis.__vtTabColorRank==="function"){'
    'let r=globalThis.__vtTabColorRank(e);if(typeof r==="number"&&isFinite(r))return r}}catch(t){}'
    'let n=vtColorOrder.indexOf(e);return n===-1?50:n}'
    'function vtColorTitleCompare(e,t){'
    'let n=vtEffectiveColor(e),r=vtEffectiveColor(t),'
    'o=vtColorRank(n),i=vtColorRank(r);'
    'if(o!==i)return o-i;'
    'if(n&&r&&n!==r)return String(n).localeCompare(String(r));'
    'let s=vtEffectiveTitle(e),a=vtEffectiveTitle(t),'
    'l=vtExtractSeq(s),c=vtExtractSeq(a);'
    'if(l!==c)return l-c;'
    'return s.localeCompare(a,"zh-CN",{numeric:!0,sensitivity:"base"})}'
)

OLD_SORT_TABLES = (
    'var Gt={titleAToZ:{compareFn:Qp,reverse:!1},titleZToA:{compareFn:Qp,reverse:!0},'
    'pinnedAtTop:{compareFn:fi,reverse:!1},pinnedAtBottom:{compareFn:fi,reverse:!0},'
    'recentOnTop:{compareFn:Jl,reverse:!1},recentOnBottom:{compareFn:Jl,reverse:!0},'
    'oldestOnTop:{compareFn:tw,reverse:!1},oldestOnBottom:{compareFn:tw,reverse:!0}},'
    'nn={none:"不排序",titleAToZ:"按标题（A 到 Z）",titleZToA:"按标题（Z 到 A）",'
    'pinnedAtTop:"按状态（固定标签置顶）",pinnedAtBottom:"按状态（固定标签置底）",'
    'recentOnTop:"按状态（最近打开置顶）",recentOnBottom:"按状态（最近打开置底）",'
    'oldestOnTop:"按创建时间（从旧到新）",oldestOnBottom:"按创建时间（从新到旧）"},'
    'fx=["titleAToZ","pinnedAtTop","recentOnTop","oldestOnTop"];'
)
SORT_TABLES_BODY = (
    'var Gt={colorAndTitle:{compareFn:vtColorTitleCompare,reverse:!1},'
    'titleAToZ:{compareFn:Qp,reverse:!1},titleZToA:{compareFn:Qp,reverse:!0},'
    'pinnedAtTop:{compareFn:fi,reverse:!1},pinnedAtBottom:{compareFn:fi,reverse:!0},'
    'recentOnTop:{compareFn:Jl,reverse:!1},recentOnBottom:{compareFn:Jl,reverse:!0},'
    'oldestOnTop:{compareFn:tw,reverse:!1},oldestOnBottom:{compareFn:tw,reverse:!0}},'
    'nn={none:"不排序",colorAndTitle:"按颜色分类 + 序号排序",'
    'titleAToZ:"按标题（A 到 Z）",titleZToA:"按标题（Z 到 A）",'
    'pinnedAtTop:"按状态（固定标签置顶）",pinnedAtBottom:"按状态（固定标签置底）",'
    'recentOnTop:"按状态（最近打开置顶）",recentOnBottom:"按状态（最近打开置底）",'
    'oldestOnTop:"按创建时间（从旧到新）",oldestOnBottom:"按创建时间（从新到旧）"},'
    'fx=["colorAndTitle","titleAToZ","pinnedAtTop","recentOnTop","oldestOnTop"];'
)
V1_SORT_TABLES = V1_COLOR_SORT_FN + SORT_TABLES_BODY
NEW_SORT_TABLES = COLOR_SORT_FN + SORT_TABLES_BODY

OLD_SAVE_META = (
    'saveTabMetadata:async(n,r)=>{let o=await yt.setTabMetadata(n,r);'
    'o&&e(i=>({tabMetadata:new Map(i.tabMetadata).set(n,o)}))},'
)
NEW_SAVE_META = (
    'saveTabMetadata:async(n,r)=>{let o=await yt.setTabMetadata(n,r);'
    'o&&(e(i=>({tabMetadata:new Map(i.tabMetadata).set(n,o)})),'
    'r&&("color"in r||"title"in r)&&t().sortStrategy&&t().sortStrategy.compareFn===vtColorTitleCompare&&t().actions.sort())},'
)

OLD_LOAD_META = (
    'loadAllVisibleMetadata:async()=>{let{leafIDs:n,groupIDs:r}=t(),'
    '[o,i]=await Promise.all([yt.batchGetTabMetadata(n),yt.batchGetGroupMetadata(r)]);'
    'e({tabMetadata:new Map(o),groupMetadata:new Map(i)})},'
)
NEW_LOAD_META = (
    'loadAllVisibleMetadata:async()=>{let{leafIDs:n,groupIDs:r}=t(),'
    '[o,i]=await Promise.all([yt.batchGetTabMetadata(n),yt.batchGetGroupMetadata(r)]);'
    'e({tabMetadata:new Map(o),groupMetadata:new Map(i)}),'
    't().sortStrategy&&t().sortStrategy.compareFn===vtColorTitleCompare&&t().actions.sort()},'
)

OLD_SW_ANCHOR = 'sw=()=>{H.setState({sortStrategy:iw()})};'
V2_SW_ANCHOR = (
    'sw=()=>{H.setState({sortStrategy:iw()})};'
    '/* COLOR_REFRESH_BRIDGE_V2 */'
    'globalThis.__vtForceColorRefresh=(e=!1)=>{try{'
    'H.setState(t=>({tabMetadata:new Map(t.tabMetadata)}));'
    'let t=H.getState();'
    'if(e)t.actions.setSortStrategy(Gt.colorAndTitle);'
    'else if(t.sortStrategy&&t.sortStrategy.compareFn===vtColorTitleCompare)t.actions.sort();'
    '}catch(t){console.error("vtForceColorRefresh",t)}};'
    'globalThis.__vtIsColorSortActive=()=>{try{'
    'let e=H.getState().sortStrategy;return!!(e&&e.compareFn===vtColorTitleCompare)'
    '}catch(e){return!1}};'
)
NEW_SW_ANCHOR = (
    'sw=()=>{H.setState({sortStrategy:iw()})};'
    '/* COLOR_REFRESH_BRIDGE_V3 */'
    'globalThis.__vtForceColorRefresh=(e=!1)=>{try{'
    'H.setState(t=>({tabMetadata:new Map(t.tabMetadata),vtColorRev:(t.vtColorRev||0)+1}));'
    'let t=H.getState();'
    'if(e)t.actions.setSortStrategy(Gt.colorAndTitle);'
    'else if(t.sortStrategy&&t.sortStrategy.compareFn===vtColorTitleCompare)t.actions.sort();'
    '}catch(t){console.error("vtForceColorRefresh",t)}};'
    'globalThis.__vtClearManualColorForFolder=(e,t)=>{try{'
    'let p=String(t||"").replace(/^\\/+|\\/+$/g,"");if(!e||!p)return 0;'
    'let pref=p+"/",n=0,st=H.getState();'
    'e.workspace.iterateAllLeaves(l=>{try{'
    'let o=wt(e,l),vs=l&&l.getViewState?l.getViewState():null;'
    'let fp=String((o&&o.path)||(vs&&vs.state&&vs.state.file)||"").replace(/^\\/+|\\/+$/g,"");'
    'if(!fp.startsWith(pref))return;'
    'let m=st.tabMetadata.get(l.id);'
    'if(m&&m.color){st.actions.saveTabMetadata(l.id,{color:void 0});n++}'
    '}catch(_){}});'
    'return n}catch(_){return 0}};'
    'globalThis.__vtIsColorSortActive=()=>{try{'
    'let e=H.getState().sortStrategy;return!!(e&&e.compareFn===vtColorTitleCompare)'
    '}catch(e){return!1}};'
)

OLD_CMD_ANCHOR = (
    'e.addCommand({id:"sort-tabs-title-a-to-z",name:`标签页排序：${nn.titleAToZ}`,callback:()=>t(Gt.titleAToZ)}),'
)
NEW_CMD_ANCHOR = (
    'e.addCommand({id:"sort-tabs-color-and-title",name:`标签页排序：${nn.colorAndTitle}`,callback:()=>t(Gt.colorAndTitle)}),'
    + OLD_CMD_ANCHOR
)

# Each patch: (name, [old_candidates...], new)
PATCHES = [
    ("vertical-tabs-auto-color-helper-v2", [V1_HELPER_BLOCK, OLD_HELPER_ANCHOR], NEW_HELPER_ANCHOR),
    ("vertical-tabs-auto-color-fallback-v3", [V1_SNIPPET, OLD_SNIPPET], NEW_SNIPPET),
    ("vertical-tabs-color-sort-tables-v2", [V1_SORT_TABLES, OLD_SORT_TABLES], NEW_SORT_TABLES),
    ("vertical-tabs-color-sort-on-save-meta", [OLD_SAVE_META], NEW_SAVE_META),
    ("vertical-tabs-color-sort-on-load-meta", [OLD_LOAD_META], NEW_LOAD_META),
    ("vertical-tabs-color-refresh-bridge-v3", [V2_SW_ANCHOR, OLD_SW_ANCHOR], NEW_SW_ANCHOR),
    ("vertical-tabs-color-sort-command", [OLD_CMD_ANCHOR], NEW_CMD_ANCHOR),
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
    for name, candidates, new in PATCHES:
        if new in text:
            print(f"[APPLIED] {name}")
            continue
        matched = next((old for old in candidates if old in text), None)
        if matched is not None:
            print(f"[PENDING] {name}")
            pending.append((name, matched, new))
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
    if not check_syntax(MAIN_JS):
        shutil.copy2(bak, MAIN_JS)
        print("Rolled back from backup due to syntax error.")
        sys.exit(3)

    print("Successfully applied vertical-tabs default tab color v2 patch.")


if __name__ == "__main__":
    main()
