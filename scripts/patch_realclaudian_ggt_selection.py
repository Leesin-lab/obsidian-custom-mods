import os
#!/usr/bin/env python3
"""
Idempotent patch for realclaudian (Claudian) to recognize gogoga-table selections:
  1. Text selected inside gogoga-table editing inputs (<textarea class="ggt-input"> / <input>)
  2. Text selected inside gogoga-table CM6 editor (.ggt-input-cm) or rendered cell (.ggt-content)
  3. Single or multi-cell selections (.ggt-cell.is-selected / .ggt-cell.is-in-range) in both
     Live Preview and Reading View.

Usage:
  python3 patch_realclaudian_ggt_selection.py --check
  python3 patch_realclaudian_ggt_selection.py --apply
"""

import argparse
import datetime
import pathlib
import shutil
import subprocess
import sys

PLUGIN_DIR = pathlib.Path(
    os.path.join(os.environ.get("OBSIDIAN_VAULT", "."), ".obsidian/plugins/realclaudian")
)
MAIN_JS = PLUGIN_DIR / "main.js"
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"

MARKER = "/*GGT_SELECTION_PATCH_V1*/"

OLD_POLL_HEAD = (
    'if(o?.kind==="editor"&&o.editorView===i&&o.notePath===r'
    '&&o.source.doc===s.doc&&o.source.selection===s.selection)'
    '{o.handoffUntil=null;return}'
)

NEW_POLL_HEAD = (
    f'{MARKER}'
    'let _ggtAe=e.containerEl?.ownerDocument?.activeElement;'
    'if(_ggtAe&&e.containerEl.contains(_ggtAe)&&_ggtAe.closest?.(".ggt")){'
    'let _g=this._readGgtSelection(e);if(_g){this._applyGgtSelection(e,_g);return}}'
    + OLD_POLL_HEAD
)

OLD_POLL_ELSE = (
    'this.updateIndicator(),this.onUserSelectionChanged?.())}else this.#f()}'
    '#e(e){let t=e.containerEl;if(!t){this.#f();return}'
)

NEW_POLL_ELSE = (
    'this.updateIndicator(),this.onUserSelectionChanged?.())}'
    'else{let _g=this._readGgtSelection(e);if(_g){this._applyGgtSelection(e,_g);return}this.#f()}}'
    '_readGgtSelection(e){'
    'let c=e?.containerEl;if(!c)return null;'
    'let d=c.ownerDocument,ae=d?.activeElement;'
    'if(ae&&c.contains(ae)&&(ae.tagName==="TEXTAREA"||ae.tagName==="INPUT")){'
    'let s=ae.selectionStart,en=ae.selectionEnd;'
    'if(typeof s==="number"&&typeof en==="number"&&s!==en){'
    'let tx=ae.value.slice(s,en).trim();if(tx)return{text:tx,domRanges:[]}}}'
    'let sel=this.#a(d),st=sel?.toString()??"";'
    'if(st.trim()){'
    'let an=sel?.anchorNode,fn=sel?.focusNode;'
    'let inGgt=n=>n&&c.contains(n)&&Boolean((n.nodeType===1?n:n.parentElement)?.closest?.(".ggt"));'
    'if(inGgt(an)||inGgt(fn))return{text:st,domRanges:this.#o(sel)}}'
    'let ggt=ae&&c.contains(ae)?ae.closest?.(".ggt"):null;'
    'if(!ggt||!ggt.querySelector(".ggt-cell.is-selected, .ggt-cell.is-in-range")){'
    'let all=Array.from(c.querySelectorAll(".ggt")).filter(x=>x.querySelector(".ggt-cell.is-selected, .ggt-cell.is-in-range"));'
    'ggt=all.find(x=>x.classList.contains("is-focus")||x.classList.contains("has-range"))||all[0]||null}'
    'if(!ggt)return null;'
    'let cells=Array.from(ggt.querySelectorAll(".ggt-cell.is-in-range, .ggt-cell.is-selected"));'
    'if(!cells.length)return null;'
    'let rows=new Map();'
    'for(let el of cells){'
    'let rv=Number(el.dataset.r??0),cv=Number(el.dataset.c??0);'
    'if(!rows.has(rv))rows.set(rv,[]);rows.get(rv).push([cv,el])}'
    'let lines=[];'
    'for(let rv of Array.from(rows.keys()).sort((x,y)=>x-y)){'
    'let cols=rows.get(rv).sort((x,y)=>x[0]-y[0]).map(([,el])=>((el.querySelector(".ggt-content")?.innerText??el.innerText??"").replace(/\\r\\n/g,"\\n").trim())).filter(Boolean);'
    'if(cols.length)lines.push(cols.join(" | "))}'
    'let out=lines.join("\\n").trim();'
    'return out?{text:out,domRanges:[]}:null}'
    '_applyGgtSelection(e,g){'
    'let a=e.file?.path||"unknown",r=g.text,l=r.split(/\\r?\\n/).length,d=g.domRanges||[],c=this.storedSelection;'
    'if(c?.kind==="preview"&&c.notePath===a&&c.selectedText===r&&c.lineCount===l&&(d.length?this.#r(c.domRanges,d):c.domRanges.length===0))c.handoffUntil=null;'
    'else{this.#m();this.storedSelection={kind:"preview",handoffUntil:null,highlightGate:null,notePath:a,selectedText:r,lineCount:l,domRanges:d};'
    'this.updateIndicator(),this.onUserSelectionChanged?.()}}'
    '#e(e){let t=e.containerEl;if(!t){this.#f();return}'
)

OLD_PREVIEW_ELSE = (
    'this.updateIndicator(),this.onUserSelectionChanged?.()}}else this.#f()}'
    '#t(e,t){if(!(e instanceof um.TextFileView)'
)

NEW_PREVIEW_ELSE = (
    'this.updateIndicator(),this.onUserSelectionChanged?.()}}'
    'else{let _g=this._readGgtSelection(e);if(_g){this._applyGgtSelection(e,_g);return}this.#f()}}'
    '#t(e,t){if(!(e instanceof um.TextFileView)'
)


def verify_syntax(path: pathlib.Path) -> None:
    if not pathlib.Path(JSC).exists():
        print("WARN: jsc not found, skipping syntax check")
        return
    check_js = (
        f"const fs = null; "
    )
    # Use jsc -e with readFile
    res = subprocess.run(
        [JSC, "-e", f'new Function(read({str(path)!r})); print("SYNTAX_OK");'],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0 or "SYNTAX_OK" not in res.stdout:
        raise RuntimeError(f"JS syntax check failed:\nSTDOUT: {res.stdout}\nSTDERR: {res.stderr}")
    print("JS syntax check: SYNTAX_OK")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    if not MAIN_JS.exists():
        print(f"ERROR: {MAIN_JS} not found", file=sys.stderr)
        return 1

    src = MAIN_JS.read_text(encoding="utf-8")
    if MARKER in src:
        print("ALREADY_PATCHED: realclaudian gogoga-table selection patch is already present.")
        if args.apply:
            verify_syntax(MAIN_JS)
        return 0

    missing = []
    for name, needle in [
        ("OLD_POLL_HEAD", OLD_POLL_HEAD),
        ("OLD_POLL_ELSE", OLD_POLL_ELSE),
        ("OLD_PREVIEW_ELSE", OLD_PREVIEW_ELSE),
    ]:
        cnt = src.count(needle)
        if cnt != 1:
            missing.append(f"{name} (count={cnt})")

    if missing:
        print("ANCHOR_MISMATCH:", ", ".join(missing), file=sys.stderr)
        return 2

    if args.check and not args.apply:
        print("CHECK_OK: All 3 anchors matched uniquely. Ready to apply.")
        return 0

    today = datetime.date.today().strftime("%Y%m%d")
    backup = PLUGIN_DIR / f"main.js.bak.{today}"
    if not backup.exists():
        shutil.copy2(MAIN_JS, backup)
        print(f"Backup created: {backup}")
    else:
        print(f"Backup already exists: {backup}")

    patched = src.replace(OLD_POLL_HEAD, NEW_POLL_HEAD, 1)
    patched = patched.replace(OLD_POLL_ELSE, NEW_POLL_ELSE, 1)
    patched = patched.replace(OLD_PREVIEW_ELSE, NEW_PREVIEW_ELSE, 1)

    MAIN_JS.write_text(patched, encoding="utf-8")
    try:
        verify_syntax(MAIN_JS)
    except Exception as exc:
        print(f"ERROR: {exc} — restoring backup!", file=sys.stderr)
        shutil.copy2(backup, MAIN_JS)
        return 3

    print("PATCH_APPLIED: realclaudian now recognizes gogoga-table text & cell selections.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
