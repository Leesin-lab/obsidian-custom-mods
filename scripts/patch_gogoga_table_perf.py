import os
#!/usr/bin/env python3
"""
Idempotent performance patch for Gogoga Table (gogoga-table v0.61.1+):
  1. Skip redundant syncDir() (getComputedStyle().direction) on every update() tick
     after initial layout inside watchScroll().
  2. Ignore collapsed/hidden width (w <= 0) and debounce subsequent fitCols() calls
     with an 80ms trailing timeout during sidebar resize animations.

Usage:
    python3 "scripts/patch_gogoga_table_perf.py" --check
    python3 "scripts/patch_gogoga_table_perf.py" --apply
"""

import argparse
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime
from pathlib import Path

MAIN_JS = Path(
    os.path.join(os.environ.get("OBSIDIAN_VAULT", "."), ".obsidian/plugins/gogoga-table/main.js")
)
BACKUP_ROOT = Path("/Users/mac/Desktop/口腔笔记 ob/backups/obsidian-plugins")
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"

PATCHES = [
    (
        "gogoga-table-syncdir-guard",
        """      const sc = this.scroller;
      this.syncDir();
      const offset = this.leftOffset(sc);""",
        """      const sc = this.scroller;
      /* PERF_PATCH: gogoga-table-resize-debounce */
      if (!this.laidOut) this.syncDir();
      const offset = this.leftOffset(sc);""",
    ),
    (
        "gogoga-table-resize-debounce",
        """    let parentW = -1;
    const onParent = (w) => {
      if (w === parentW) return;
      parentW = w;
      if (!this.resize) this.fitCols();
      onScroll();
    };""",
        """    let parentW = -1;
    let fitTimer = 0;
    this.cleanups.push(() => {
      if (fitTimer) win.clearTimeout(fitTimer);
    });
    const onParent = (w) => {
      if (w <= 0 || w === parentW) return;
      const isInit = parentW === -1;
      parentW = w;
      if (isInit) {
        if (!this.resize) this.fitCols();
        onScroll();
      } else {
        if (fitTimer) win.clearTimeout(fitTimer);
        fitTimer = win.setTimeout(() => {
          fitTimer = 0;
          if (!this.destroyed && !this.resize) {
            this.fitCols();
            onScroll();
          }
        }, 80);
      }
    };""",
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
        bak = BACKUP_ROOT / ts / "gogoga-table" / "main.js"
    else:
        bak = Path(tempfile.gettempdir()) / f"gogoga-table-main-{ts}.js.bak"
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
