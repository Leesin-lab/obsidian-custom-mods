#!/usr/bin/env python3
"""
Idempotent patch for notebook-navigator:
Enable true step-by-step subfolder/grandchild-folder drilldown inside the List Pane.

Behavior:
  1. When viewing a folder in List Pane (single-pane or dual-pane), any direct child
     subfolders (respecting hiddenFolders, dotfiles, folderSortOrder, folderColors,
     and active search filter) are rendered as native-style clickable folder rows at
     the top of `.nn-list-pane-content`.
  2. When a folder contains subfolders and 0 direct notes (e.g. `口腔正畸学`, `assets`),
     the empty "无笔记 / No notes" placeholder is suppressed so only the clean subfolder
     list is shown.
  3. Clicking a subfolder card pushes the current folder path onto the drilldown stack
     and navigates straight into that subfolder (supporting unlimited nesting: child ->
     grandchild -> ...).
  4. Clicking the top-left `<` back button steps up one folder level at a time along the
     drilldown stack; once back at the entry folder, clicking `<` returns to the
     navigation folder tree as usual. In dual-pane mode, `<` also appears while drilled
     down so you can step back up effortlessly.

Usage:
  python3 "scripts/patch_notebook_navigator_subfolder_drilldown.py" --check
  python3 "scripts/patch_notebook_navigator_subfolder_drilldown.py" --apply
  python3 "scripts/patch_notebook_navigator_subfolder_drilldown.py" --restore
"""

import argparse
import os
import shutil
import subprocess
import sys

DEFAULT_VAULT = "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本"
VAULT_DIR = os.environ.get("OBSIDIAN_VAULT", DEFAULT_VAULT)
PLUGIN_DIR = os.path.join(VAULT_DIR, ".obsidian", "plugins", "notebook-navigator")
MAIN_JS = os.path.join(PLUGIN_DIR, "main.js")
STYLES_CSS = os.path.join(PLUGIN_DIR, "styles.css")

BACKUP_ROOT = "/Users/mac/Desktop/口腔笔记 ob/backups/obsidian_plugins/notebook-navigator"
if os.path.exists("/Users/mac/Desktop/口腔笔记 ob/backups"):
    BACKUP_JS = os.path.join(BACKUP_ROOT, "main.js.orig")
    BACKUP_CSS = os.path.join(BACKUP_ROOT, "styles.css.orig")
else:
    BACKUP_JS = os.path.join(PLUGIN_DIR, "main.js.bak.nn_drilldown")
    BACKUP_CSS = os.path.join(PLUGIN_DIR, "styles.css.bak.nn_drilldown")

JS_MARKER_START = "/* NN_SUBFOLDER_DRILLDOWN_START */"
JS_MARKER_END = "/* NN_SUBFOLDER_DRILLDOWN_END */"

CSS_MARKER_START = "/* NN_SUBFOLDER_DRILLDOWN_CSS_START */"
CSS_MARKER_END = "/* NN_SUBFOLDER_DRILLDOWN_CSS_END */"

HELPER_JS = (
    JS_MARKER_START
    + "function _nnGetDrillStack(){"
    + "if(!Array.isArray(globalThis.__nnDrilldownStack))globalThis.__nnDrilldownStack=[];"
    + "return globalThis.__nnDrilldownStack"
    + "}"
    + "function _nnResetDrillStack(){globalThis.__nnDrilldownStack=[]}"
    + "function _nnCountFolderStats(folder,Rl){"
    + "let subFolders=0,directFiles=0,totalFiles=0;"
    + "const walk=(f,isRoot)=>{"
    + "if(!f||!Array.isArray(f.children))return;"
    + "for(const ch of f.children){"
    + "if(ch instanceof Rl.TFolder){"
    + "if(ch.name&&ch.name.startsWith('.'))continue;"
    + "if(isRoot)subFolders++;"
    + "walk(ch,!1)"
    + "}else if(ch instanceof Rl.TFile){"
    + "if(isRoot)directFiles++;"
    + "totalFiles++"
    + "}"
    + "}"
    + "};"
    + "walk(folder,!0);"
    + "return{subFolders,directFiles,totalFiles}"
    + "}"
    + "function _nnIsHiddenFolder(sf,settings){"
    + "if(!sf||!sf.name||sf.name.startsWith('.'))return!0;"
    + "try{"
    + "const profiles=Array.isArray(settings?.vaultProfiles)?settings.vaultProfiles:[];"
    + "const active=profiles.find(p=>p&&p.id===settings?.vaultProfile)||profiles[0];"
    + "const hidden=Array.isArray(active?.hiddenFolders)?active.hiddenFolders:[];"
    + "for(const rule of hidden){"
    + "if(typeof rule!=='string'||!rule.trim())continue;"
    + "const r=rule.trim().replace(/^\\/+|\\/+$/g,'');"
    + "if(!r)continue;"
    + "if(sf.path===r||sf.name===r||sf.path.startsWith(r+'/'))return!0"
    + "}"
    + "}catch(_e){}"
    + "return!1"
    + "}"
    + "function _nnRenderDrilldownFolders({rr,Rl,app,selectionType,selectedFolderPath,settings,selectionDispatch,searchHighlightTerms}){"
    + "if(selectionType!=='folder'||typeof selectedFolderPath!=='string'||!app?.vault)return null;"
    + "const cur=selectedFolderPath==='/'||selectedFolderPath===''?app.vault.getRoot():app.vault.getFolderByPath(selectedFolderPath);"
    + "if(!(cur instanceof Rl.TFolder)||!Array.isArray(cur.children))return null;"
    + "let subs=cur.children.filter(c=>c instanceof Rl.TFolder&&!_nnIsHiddenFolder(c,settings));"
    + "if(!subs.length)return null;"
    + "const terms=Array.isArray(searchHighlightTerms)?searchHighlightTerms.map(x=>String(x||'').trim().toLowerCase()).filter(Boolean):[];"
    + "if(terms.length>0){"
    + "subs=subs.filter(sf=>{const nm=(sf.name||'').toLowerCase();return terms.every(tm=>nm.includes(tm))});"
    + "if(!subs.length)return null"
    + "}"
    + "const sortOrd=settings?.folderSortOrder||'alpha-asc';"
    + "subs.sort((x,y)=>{"
    + "const cmp=(x.name||'').localeCompare(y.name||'',void 0,{numeric:!0,sensitivity:'base'});"
    + "return sortOrd==='alpha-desc'?-cmp:cmp"
    + "});"
    + "const colors=settings?.folderColors||{};"
    + "const showCount=settings?.showNoteCount!==!1;"
    + "const folderSvg=(0,rr.jsx)('svg',{viewBox:'0 0 24 24',width:'15',height:'15',fill:'none',stroke:'currentColor',strokeWidth:'1.8',strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':'true',children:(0,rr.jsx)('path',{d:'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'})});"
    + "const chevSvg=(0,rr.jsx)('svg',{viewBox:'0 0 24 24',width:'13',height:'13',fill:'none',stroke:'currentColor',strokeWidth:'2',strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':'true',children:(0,rr.jsx)('path',{d:'m9 18 6-6-6-6'})});"
    + "return(0,rr.jsx)('div',{className:'nn-drilldown-folders',role:'group','aria-label':'子文件夹',children:subs.map(sf=>{"
    + "const st=_nnCountFolderStats(sf,Rl);"
    + "const col=colors[sf.path]||void 0;"
    + "const badge=showCount?(st.subFolders>0&&st.directFiles===0?`${st.subFolders} 夹`:(st.totalFiles>0?String(st.totalFiles):'')):'';"
    + "const tip=st.subFolders>0?`${sf.name}（${st.subFolders} 个子文件夹，${st.totalFiles} 个文件）`:`${sf.name}（${st.totalFiles} 个文件）`;"
    + "return(0,rr.jsxs)('div',{className:'nn-drilldown-folder-row',role:'button',tabIndex:0,title:tip,'data-folder-path':sf.path,"
    + "onClick:ev=>{"
    + "ev.preventDefault();ev.stopPropagation();"
    + "const stk=_nnGetDrillStack();"
    + "const curPath=cur.path||'/';"
    + "if(stk[stk.length-1]!==curPath)stk.push(curPath);"
    + "try{ev.currentTarget?.closest?.('.nn-list-pane-scroller')?.scrollTo?.({top:0})}catch(_e){}"
    + "selectionDispatch({type:'SET_SELECTED_FOLDER',folder:sf})"
    + "},"
    + "onKeyDown:ev=>{"
    + "if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();ev.currentTarget.click()}"
    + "},"
    + "children:["
    + "(0,rr.jsx)('span',{className:'nn-drilldown-folder-icon',style:col?{color:col}:void 0,children:folderSvg}),"
    + "(0,rr.jsx)('span',{className:'nn-drilldown-folder-name',style:col?{color:col}:void 0,children:sf.name}),"
    + "badge?(0,rr.jsx)('span',{className:'nn-drilldown-folder-count',children:badge}):null,"
    + "(0,rr.jsx)('span',{className:'nn-drilldown-folder-chev',children:chevSvg})"
    + "]},sf.path)"
    + "})})"
    + "}"
    + "function _nnHandleDrilldownBack({app,selectedFolder,selectionDispatch,uiDispatch}){"
    + "const stk=_nnGetDrillStack();"
    + "while(stk.length>0){"
    + "const prevPath=stk.pop();"
    + "const target=prevPath==='/'||prevPath===''?app?.vault?.getRoot?.():app?.vault?.getFolderByPath?.(prevPath);"
    + "if(target&&target.path!==selectedFolder?.path){"
    + "selectionDispatch({type:'SET_SELECTED_FOLDER',folder:target});"
    + "return!0"
    + "}"
    + "}"
    + "uiDispatch({type:'ACTIVATE_PANE',target:'navigation'});"
    + "return!1"
    + "}"
    + JS_MARKER_END
)

CSS_BLOCK = (
    "\n"
    + CSS_MARKER_START
    + """
/* Subfolder drilldown cards inside Notebook Navigator List Pane */
.nn-drilldown-folders {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 4px 8px 4px;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--background-modifier-border);
}

.nn-list-pane-content > .nn-drilldown-folders:last-child {
  border-bottom: none;
  margin-bottom: 0;
}

.nn-drilldown-folder-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  padding: 4px 8px;
  border-radius: 6px;
  color: var(--text-normal);
  font-size: var(--font-ui-small, 13px);
  line-height: 1.35;
  cursor: pointer;
  user-select: none;
  transition: background-color 100ms ease, color 100ms ease;
}

.nn-drilldown-folder-row:hover,
.nn-drilldown-folder-row:focus-visible {
  background-color: var(--background-modifier-hover);
  outline: none;
}

.nn-drilldown-folder-icon {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
}

.nn-drilldown-folder-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nn-drilldown-folder-count {
  flex: 0 0 auto;
  font-size: 11.5px;
  color: var(--text-faint);
  font-variant-numeric: tabular-nums;
}

.nn-drilldown-folder-chev {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-faint);
  opacity: 0.72;
  transition: transform 100ms ease, opacity 100ms ease;
}

.nn-drilldown-folder-row:hover .nn-drilldown-folder-chev {
  opacity: 1;
  transform: translateX(1px);
}
"""
    + CSS_MARKER_END
    + "\n"
)

def build_js_hunks() -> list[tuple[str, str, str]]:
    return [
        (
            "inject drilldown helpers before Kse()",
            "function Kse({listItems:t,rowVirtualizer:e,scrollContainerRefCallback:n,",
            HELPER_JS + "\nfunction Kse({listItems:t,rowVirtualizer:e,scrollContainerRefCallback:n,",
        ),
        (
            "render subfolder drilldown cards in Kse() and suppress empty state when subfolders exist",
            '(0,rr.jsx)("div",{className:"nn-list-pane-content",children:i?(0,rr.jsx)("div",{className:"nn-empty-state",children:(0,rr.jsx)("div",{className:"nn-empty-message",children:u.listPane.emptyStateNoSelection})}):a?(0,rr.jsx)("div",{className:"nn-empty-state",children:(0,rr.jsx)("div",{className:"nn-empty-message",children:u.listPane.emptyStateNoNotes})}):t.length>0?',
            '(()=>{let _dd=i?null:_nnRenderDrilldownFolders({rr,Rl,app:E,selectionType:g,selectedFolderPath:m,settings:l,selectionDispatch:j,searchHighlightTerms:f});return(0,rr.jsxs)("div",{className:"nn-list-pane-content",children:[_dd,i?(0,rr.jsx)("div",{className:"nn-empty-state",children:(0,rr.jsx)("div",{className:"nn-empty-message",children:u.listPane.emptyStateNoSelection})}):a&&!_dd?(0,rr.jsx)("div",{className:"nn-empty-state",children:(0,rr.jsx)("div",{className:"nn-empty-message",children:u.listPane.emptyStateNoNotes})}):t.length>0?',
        ),
        (
            "close drilldown children array and IIFE in Kse()",
            "onGroupHeaderContextMenu:ee},Ve.key)})}):null})]})}",
            "onGroupHeaderContextMenu:ee},Ve.key)})}):null]})})()]})}",
        ),
        (
            "step-by-step back navigation on mobile header back button",
            'className:"nn-icon-button nn-back-button","aria-label":u.paneHeader.mobileBackToNavigation,"data-pane-toggle":"navigation",onClick:Be=>{Be.stopPropagation(),N({type:"ACTIVATE_PANE",target:"navigation"})}',
            'className:"nn-icon-button nn-back-button","aria-label":_nnGetDrillStack().length>0?"返回上一级文件夹":u.paneHeader.mobileBackToNavigation,"data-pane-toggle":"navigation",onClick:Be=>{Be.stopPropagation(),_nnHandleDrilldownBack({app:v,selectedFolder:Ie,selectionDispatch:P,uiDispatch:N})}',
        ),
        (
            "step-by-step back navigation on desktop single-pane/dual-pane header back button",
            'Q?(0,mr.jsx)("button",{className:"nn-icon-button","data-pane-toggle":"navigation",onClick:()=>{N({type:"ACTIVATE_PANE",target:"navigation"})},"aria-label":u.paneHeader.showFolders,tabIndex:-1,children:(0,mr.jsx)(Qt,{iconId:ge,"aria-hidden":!0})}):null',
            '(Q||Ie&&_nnGetDrillStack().length>0)?(0,mr.jsx)("button",{className:"nn-icon-button","data-pane-toggle":"navigation",onClick:()=>{_nnHandleDrilldownBack({app:v,selectedFolder:Ie,selectionDispatch:P,uiDispatch:N})},"aria-label":_nnGetDrillStack().length>0?"返回上一级文件夹":u.paneHeader.showFolders,tabIndex:-1,children:(0,mr.jsx)(Qt,{iconId:ge,"aria-hidden":!0})}):null',
        ),
        (
            "reset drilldown stack when selecting a fresh folder from navigation tree",
            "let de=i.singlePane&&n.autoExpandNavItems&&U&&!J;n.autoExpandNavItems&&U&&!J&&Z(),L(de)",
            "let de=i.singlePane&&n.autoExpandNavItems&&U&&!J;_nnResetDrillStack(),n.autoExpandNavItems&&U&&!J&&Z(),L(de)",
        ),
    ]


def verify_js_syntax(path: str) -> None:
    node = shutil.which("node")
    if not node:
        return
    res = subprocess.run([node, "--check", path], capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"node --check failed:\n{res.stderr}")


def verify_css_braces(css_text: str) -> None:
    o, c = css_text.count("{"), css_text.count("}")
    if o != c:
        raise RuntimeError(f"CSS brace mismatch: open={o}, close={c}")


def check_status() -> int:
    if not os.path.exists(MAIN_JS) or not os.path.exists(STYLES_CSS):
        print(f"MISSING: {PLUGIN_DIR}")
        return 2
    js = open(MAIN_JS, encoding="utf-8").read()
    css = open(STYLES_CSS, encoding="utf-8").read()
    hunks = build_js_hunks()
    js_patched = all(rep in js for _, _, rep in hunks) and JS_MARKER_START in js
    css_patched = CSS_MARKER_START in css and CSS_MARKER_END in css
    if js_patched and css_patched:
        print("STATUS: ALREADY_PATCHED (all 6 JS hunks + CSS block present)")
        return 0
    missing = [name for name, tgt, rep in hunks if tgt not in js and rep not in js]
    if missing:
        print("STATUS: ANCHOR_MISMATCH:", missing)
        return 1
    print(f"STATUS: READY_TO_PATCH (js_patched={js_patched}, css_patched={css_patched})")
    return 1


def apply_patch() -> int:
    if not os.path.exists(MAIN_JS) or not os.path.exists(STYLES_CSS):
        print(f"ERROR: notebook-navigator not found at {PLUGIN_DIR}", file=sys.stderr)
        return 2

    js = open(MAIN_JS, encoding="utf-8").read()
    css = open(STYLES_CSS, encoding="utf-8").read()
    hunks = build_js_hunks()

    if all(rep in js for _, _, rep in hunks) and JS_MARKER_START in js and CSS_MARKER_START in css:
        verify_js_syntax(MAIN_JS)
        verify_css_braces(css)
        print("ALREADY_PATCHED (idempotent no-op, syntax OK)")
        return 0

    os.makedirs(os.path.dirname(BACKUP_JS), exist_ok=True)
    if not os.path.exists(BACKUP_JS):
        shutil.copy2(MAIN_JS, BACKUP_JS)
    if not os.path.exists(BACKUP_CSS):
        shutil.copy2(STYLES_CSS, BACKUP_CSS)

    new_js = js
    for name, tgt, rep in hunks:
        if rep in new_js:
            continue
        cnt = new_js.count(tgt)
        if cnt != 1:
            raise RuntimeError(f"Hunk '{name}' expected 1 match, found {cnt}")
        new_js = new_js.replace(tgt, rep, 1)

    new_css = css
    if CSS_MARKER_START not in new_css:
        new_css = new_css.rstrip() + "\n" + CSS_BLOCK

    verify_css_braces(new_css)
    tmp_js = os.path.join(PLUGIN_DIR, ".tmp_nn_drill_main.js")
    with open(tmp_js, "w", encoding="utf-8") as f:
        f.write(new_js)
    try:
        verify_js_syntax(tmp_js)
        os.replace(tmp_js, MAIN_JS)
    except Exception:
        if os.path.exists(tmp_js):
            os.remove(tmp_js)
        raise

    with open(STYLES_CSS, "w", encoding="utf-8") as f:
        f.write(new_css)

    print(f"PATCH_APPLIED_OK (6/6 JS hunks + CSS block; backup={os.path.dirname(BACKUP_JS)})")
    return 0


def restore_backup() -> int:
    if not os.path.exists(BACKUP_JS) or not os.path.exists(BACKUP_CSS):
        print("ERROR: Backup files not found.", file=sys.stderr)
        return 1
    shutil.copy2(BACKUP_JS, MAIN_JS)
    shutil.copy2(BACKUP_CSS, STYLES_CSS)
    verify_js_syntax(MAIN_JS)
    print("RESTORED_FROM_BACKUP_OK")
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="Idempotent Notebook Navigator subfolder drilldown patch.")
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
