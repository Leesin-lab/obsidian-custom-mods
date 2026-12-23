import os
#!/usr/bin/env python3
"""
Idempotent patch for Obsidian XU Quiet Outline (xu-quiet-outline v2.2.4+):
1. Keeps the outline search box text and active filter when switching between notes
   (controlled by `keep_search_input`, default True) so users can compare headings
   across documents without retyping the query.
2. Exposes the existing localized toggle "保留搜索输入 / Keep Search Input" in
   General Settings.
3. Manual Reset button (↺) and clearing the search input continue to clear normally.

Usage:
    python3 "scripts/patch_quiet_outline_keep_search.py" --check
    python3 "scripts/patch_quiet_outline_keep_search.py" --apply
"""

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

MAIN_JS = Path(
    os.path.join(os.environ.get("OBSIDIAN_VAULT", "."), ".obsidian/plugins/xu-quiet-outline/main.js")
)
BACKUP_JS = MAIN_JS.with_name("main.js.bak.20261223")
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"

REPLACEMENTS = [
    (
        "DEFAULT_SETTINGS add keep_search_input: true",
        '  auto_scroll_into_view: true,\n  // Style settings',
        '  auto_scroll_into_view: true,\n  keep_search_input: true,\n  // Style settings',
    ),
    (
        "onLeafChange() preserve search input & filterText when keep_search_input is enabled",
        '    this.renderer.filterText = "";\n    this.searchEl.value = "";',
        '    if (this.plugin.settings.keep_search_input !== false) {\n      this.renderer.filterText = this.searchEl.value;\n    } else {\n      this.renderer.filterText = "";\n      this.searchEl.value = "";\n    }',
    ),
    (
        "SettingTab add Keep Search Input toggle in General Settings",
        '''          {
            name: t("Auto scroll into view"),
            desc: t("Highlighting headings auto scroll into view"),
            control: { type: "toggle", key: "auto_scroll_into_view" }
          }
        ]''',
        '''          {
            name: t("Auto scroll into view"),
            desc: t("Highlighting headings auto scroll into view"),
            control: { type: "toggle", key: "auto_scroll_into_view" }
          },
          {
            name: t("Keep Search Input"),
            desc: t("Keep search input when switching between notes"),
            control: { type: "toggle", key: "keep_search_input" }
          }
        ]''',
    ),
]


def verify_syntax(path: Path) -> None:
    if not Path(JSC).exists():
        return
    res = subprocess.run(
        [JSC, "-e", f'new Function(read({str(path)!r})); print("SYNTAX_OK");'],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0 or "SYNTAX_OK" not in res.stdout:
        raise RuntimeError(f"JS syntax check failed:\n{res.stdout}\n{res.stderr}")
    print("JS syntax check: SYNTAX_OK")


def main() -> int:
    parser = argparse.ArgumentParser(description="Patch XU Quiet Outline to preserve search input across note switches.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true")
    group.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    if not MAIN_JS.exists():
        print(f"ERROR: Not found: {MAIN_JS}", file=sys.stderr)
        return 1

    text = MAIN_JS.read_text(encoding="utf-8")
    pending = []
    missing = []

    for label, old, new in REPLACEMENTS:
        if new in text:
            continue
        cnt = text.count(old)
        if cnt == 1:
            pending.append((label, old, new))
        else:
            missing.append(f"{label} (count={cnt})")

    if missing:
        print("ANCHOR_MISMATCH:", "; ".join(missing), file=sys.stderr)
        return 2

    if not pending:
        print("ALREADY_PATCHED: All keep-search-input patches are active.")
        if args.apply:
            verify_syntax(MAIN_JS)
        return 0

    if args.check:
        print(f"CHECK_OK: {len(pending)} patch hunk(s) ready to apply:")
        for lbl, _, _ in pending:
            print("  -", lbl)
        return 0

    if not BACKUP_JS.exists():
        shutil.copy2(MAIN_JS, BACKUP_JS)
        print(f"Backup created: {BACKUP_JS}")

    patched = text
    for lbl, old, new in pending:
        patched = patched.replace(old, new, 1)
        print(f"  [OK] {lbl}")

    MAIN_JS.write_text(patched, encoding="utf-8")
    try:
        verify_syntax(MAIN_JS)
    except Exception as exc:
        print(f"ERROR: {exc} — restoring backup!", file=sys.stderr)
        shutil.copy2(BACKUP_JS, MAIN_JS)
        return 3

    print(f"PATCH_APPLIED: Applied {len(pending)} hunk(s) cleanly.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
