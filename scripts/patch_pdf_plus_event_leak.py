#!/usr/bin/env python3
"""
Idempotent memory-leak patch for PDF++ (pdf-plus v0.40.31+):
  1. Bind outline/thumbnail/annotation DOM listeners in class Tu to `this.child`
     (the short-lived PDF child Component) instead of root `this.plugin`,
     preventing thousands of detached DOM closures from piling up in `plugin._events`.
  2. Replace nested `this.component.registerDomEvent(c, "pointerup", y)` inside
     `pointerdown` handler with `{ once: true }` native listener so repeated clicks
     never accumulate permanent `pointerup` closures.

Usage:
    python3 "scripts/patch_pdf_plus_event_leak.py" --check
    python3 "scripts/patch_pdf_plus_event_leak.py" --apply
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
    os.environ.get("OBSIDIAN_VAULT", "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本")
)
MAIN_JS = VAULT_DIR / ".obsidian" / "plugins" / "pdf-plus" / "main.js"
BACKUP_ROOT = Path("/Users/mac/Desktop/口腔笔记 ob/backups/obsidian-plugins")
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"

PATCHES = [
    (
        "pdf-plus-tu-click-new-leaf-child-scope",
        'registerClickToOpenInNewLeaf(){let{app:e,plugin:t,targetEl:i}=this;t.registerDomEvent(i,"click",',
        'registerClickToOpenInNewLeaf(){let{app:e,plugin:t,targetEl:i}=this;(this.child&&typeof this.child.registerDomEvent=="function"?this.child:t).registerDomEvent(i,"click",',
    ),
    (
        "pdf-plus-tu-hover-child-scope",
        'registerHover(){let{app:e,plugin:t,targetEl:i}=this;t.registerDomEvent(i,"mouseover",',
        'registerHover(){let{app:e,plugin:t,targetEl:i}=this;(this.child&&typeof this.child.registerDomEvent=="function"?this.child:t).registerDomEvent(i,"mouseover",',
    ),
    (
        "pdf-plus-tu-history-child-scope",
        'registerClickToRecordHistory(){let{plugin:e,targetEl:t}=this;e.registerDomEvent(t,"click",',
        'registerClickToRecordHistory(){let{plugin:e,targetEl:t}=this;(this.child&&typeof this.child.registerDomEvent=="function"?this.child:e).registerDomEvent(t,"click",',
    ),
    (
        "pdf-plus-pointerup-once-guard",
        'g(F),(D=this.component)==null||D.registerDomEvent(c,"pointerup",y)});',
        'g(F),c.addEventListener("pointerup",y,{once:!0})});',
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
    return True


def make_backup(src: Path) -> Path:
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    if BACKUP_ROOT.parent.exists():
        bak = BACKUP_ROOT / ts / "pdf-plus" / "main.js"
    else:
        bak = Path(tempfile.gettempdir()) / f"pdf-plus-main-{ts}.js.bak"
    bak.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, bak)
    return bak


def main() -> int:
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--check", action="store_true")
    g.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    if not MAIN_JS.exists():
        print(f"ERROR: not found: {MAIN_JS}")
        return 1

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
        return 2
    if not pending:
        return 0 if (args.check or check_syntax(MAIN_JS)) else 3
    if args.check:
        return 1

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
        return 3
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
