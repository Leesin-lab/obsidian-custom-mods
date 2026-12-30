#!/usr/bin/env python3
"""
Standalone, idempotent patch script for Obsidian plugin: gogoga Mind Map (v1.55.0+).

Fixes blank mind maps when opening notes in an Obsidian Popout Window:
1. Shadows bare `getComputedStyle(el, pseudo)` inside the plugin module scope so it
   always delegates to `(el?.ownerDocument?.defaultView || globalThis.window).getComputedStyle(...)`.
2. Replaces cross-window-unsafe `instanceof Node` / `instanceof Element` checks in
   the `selectstart` handler with `nodeType` checks.
3. Uses the element's own window `ResizeObserver` (`el.ownerDocument.defaultView.ResizeObserver`)
   in `MindMapCanvas`, embedded `![[mindmap]]`, and ` ```mindmap ` codeblock processors,
   and re-binds `this.ro` on `onWindowMigrated` so popout windows always receive resize notifications.
4. Triggers `scheduleRetry()` in `MindMapCanvas.render()` when an embedded or popout-window
   canvas initially renders while detached (`viewW === 0 && viewH === 0`), preventing permanent
   blank boxes if a cross-window resize event is missed during DOM adoption.

Usage:
  python3 scripts/patch_gogoga_mindmap_popout.py --check
  python3 scripts/patch_gogoga_mindmap_popout.py --dry-run
  python3 scripts/patch_gogoga_mindmap_popout.py --apply
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import sys
from datetime import datetime
from pathlib import Path

_VAULT = Path(
    os.environ.get(
        "OBSIDIAN_VAULT",
        "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本",
    )
)
DEFAULT_TARGET = _VAULT / ".obsidian/plugins/gogoga-mindmap/main.js"
BACKUP_ROOT = Path("/Users/mac/Desktop/口腔笔记 ob/backups/obsidian-plugins")

PATCH_VERSION = "1.1.0"

M1_START = "/* GGM_POPOUT_PATCH_1_START */"
M1_END = "/* GGM_POPOUT_PATCH_1_END */"
M2_START = "/* GGM_POPOUT_PATCH_2_START */"
M2_END = "/* GGM_POPOUT_PATCH_2_END */"
M3_START = "/* GGM_POPOUT_PATCH_3_START */"
M3_END = "/* GGM_POPOUT_PATCH_3_END */"
M4_START = "/* GGM_POPOUT_PATCH_4_START */"
M4_END = "/* GGM_POPOUT_PATCH_4_END */"
M5_START = "/* GGM_POPOUT_PATCH_5_START */"
M5_END = "/* GGM_POPOUT_PATCH_5_END */"
M6_START = "/* GGM_POPOUT_PATCH_6_START */"
M6_END = "/* GGM_POPOUT_PATCH_6_END */"

ANCHOR_1_ORIG = '"use strict";\nvar __defProp = Object.defineProperty;'
ANCHOR_1_PATCHED = f""""use strict";
{M1_START}
// gogoga-mindmap popout-window getComputedStyle + ResizeObserver fix (v{PATCH_VERSION})
var getComputedStyle = function (el, pseudo) {{
  const win = (el && el.ownerDocument && el.ownerDocument.defaultView) || globalThis.window;
  return win.getComputedStyle(el, pseudo);
}};
function __ggmWinRO(el) {{
  return (el && el.ownerDocument && el.ownerDocument.defaultView && el.ownerDocument.defaultView.ResizeObserver) || globalThis.ResizeObserver;
}}
{M1_END}
var __defProp = Object.defineProperty;"""

ANCHOR_2_ORIG = """        if (!(ev.target instanceof Node)) return;
        const at = ev.target instanceof Element ? ev.target : ev.target.parentElement;"""
ANCHOR_2_PATCHED = f"""{M2_START}
        if (!ev.target || typeof ev.target.nodeType !== "number") return;
        const at = ev.target.nodeType === 1 ? ev.target : ev.target.parentElement;
{M2_END}"""

ANCHOR_3_ORIG = """    if (typeof ResizeObserver !== "undefined") {
      this.ro = new ResizeObserver(() => {"""
ANCHOR_3_PATCHED = f"""{M3_START}
    if (typeof ResizeObserver !== "undefined") {{
      const __ggmOnRo = () => {{"""

ANCHOR_3B_ORIG = """      });
      this.ro.observe(this.el);
      this.noteRo = new ResizeObserver((list) => {
        if (list.some((e) => !this.noteFits(e))) this.scheduleReflow();
      });
    }"""
ANCHOR_3B_PATCHED = f"""      }};
      const __ggmBindRo = () => {{
        this.ro?.disconnect();
        const RO = __ggmWinRO(this.el);
        this.ro = new RO(__ggmOnRo);
        this.ro.observe(this.el);
        this.noteRo?.disconnect();
        this.noteRo = new RO((list) => {{
          if (list.some((e) => !this.noteFits(e))) this.scheduleReflow();
        }});
      }};
      __ggmBindRo();
      if (typeof this.el.onWindowMigrated === "function") {{
        const __ggmOffMig = this.el.onWindowMigrated(() => {{
          __ggmBindRo();
          const w = this.el.ownerDocument?.defaultView || globalThis.window;
          w.requestAnimationFrame(() => {{
            if (this.needsRender) this.render();
            else __ggmOnRo();
          }});
        }});
        this.disposers.push(__ggmOffMig);
      }}
    }}
{M3_END}"""

ANCHOR_4_ORIG = """    if (!this.viewW && !this.viewH) {
      this.needsRender = true;
      return;
    }"""
ANCHOR_4_PATCHED = f"""{M4_START}
    if (!this.viewW && !this.viewH) {{
      this.needsRender = true;
      if (this.opts.embedded || this.el.ownerDocument !== globalThis.document) this.scheduleRetry();
      return;
    }}
{M4_END}"""

ANCHOR_5_ORIG = """      const ro = new ResizeObserver(() => {
        const size = this.inCanvas() ? `${wrap2.clientWidth}x${wrap2.clientHeight}` : String(wrap2.clientWidth);"""
ANCHOR_5_PATCHED = f"""{M5_START}
      const RO5 = __ggmWinRO(wrap2);
      const ro = new RO5(() => {{
        const size = this.inCanvas() ? `${{wrap2.clientWidth}}x${{wrap2.clientHeight}}` : String(wrap2.clientWidth);
{M5_END}"""

ANCHOR_6_ORIG = """      const ro = new ResizeObserver(() => {
        if (wrap2.clientWidth === lastWidth) return;"""
ANCHOR_6_PATCHED = f"""{M6_START}
      const RO6 = __ggmWinRO(wrap2);
      const ro = new RO6(() => {{
        if (wrap2.clientWidth === lastWidth) return;
{M6_END}"""


def strip_existing_markers(src: str) -> str:
    out = src
    out = re.sub(
        r'"use strict";\n' + re.escape(M1_START) + r"[\s\S]*?" + re.escape(M1_END) + r"\nvar __defProp = Object\.defineProperty;",
        lambda _m: ANCHOR_1_ORIG,
        out,
    )
    out = re.sub(
        re.escape(M2_START) + r"[\s\S]*?" + re.escape(M2_END),
        lambda _m: ANCHOR_2_ORIG,
        out,
    )
    # Strip M3 block cleanly (restores both head & tail around unchanged body)
    m3_re = re.compile(re.escape(M3_START) + r"\n    if \(typeof ResizeObserver !== \"undefined\"\) \{\n      const __ggmOnRo = \(\) => \{([\s\S]*?)\n      \};\n      const __ggmBindRo[\s\S]*?" + re.escape(M3_END))
    out = m3_re.sub(lambda m: ANCHOR_3_ORIG + m.group(1) + "\n" + ANCHOR_3B_ORIG, out)
    out = re.sub(re.escape(M4_START) + r"[\s\S]*?" + re.escape(M4_END), lambda _m: ANCHOR_4_ORIG, out)
    out = re.sub(re.escape(M5_START) + r"[\s\S]*?" + re.escape(M5_END), lambda _m: ANCHOR_5_ORIG, out)
    out = re.sub(re.escape(M6_START) + r"[\s\S]*?" + re.escape(M6_END), lambda _m: ANCHOR_6_ORIG, out)
    return out


ALL_MARKERS = [
    (M1_START, M1_END),
    (M2_START, M2_END),
    (M3_START, M3_END),
    (M4_START, M4_END),
    (M5_START, M5_END),
    (M6_START, M6_END),
]


def is_patched(src: str) -> bool:
    return all(ms in src and me in src for ms, me in ALL_MARKERS)


def has_current_version(src: str) -> bool:
    return is_patched(src) and f"(v{PATCH_VERSION})" in src


def make_backup(target: Path) -> Path:
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    dst = BACKUP_ROOT / f"{ts}_patch_gogoga_mindmap_popout" / "main.js"
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(target, dst)
    return dst


def main() -> int:
    parser = argparse.ArgumentParser(description="Fix gogoga-mindmap blank rendering in Obsidian popout windows")
    parser.add_argument("--target", type=Path, default=DEFAULT_TARGET)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true", help="Check patch status")
    group.add_argument("--status", action="store_true", help="Alias for --check")
    group.add_argument("--dry-run", action="store_true", help="Validate anchors without writing")
    group.add_argument("--apply", action="store_true", help="Backup and apply patch")
    args = parser.parse_args()

    target: Path = args.target
    if not target.exists():
        print(f"MISSING: {target}", file=sys.stderr)
        return 1

    src = target.read_text(encoding="utf-8")

    if args.check or args.status:
        if has_current_version(src):
            print(f"ALREADY_PATCHED (v{PATCH_VERSION}): {target}")
            return 0
        base = strip_existing_markers(src)
        checks = [
            ("Hunk 1", ANCHOR_1_ORIG),
            ("Hunk 2", ANCHOR_2_ORIG),
            ("Hunk 3a", ANCHOR_3_ORIG),
            ("Hunk 3b", ANCHOR_3B_ORIG),
            ("Hunk 4", ANCHOR_4_ORIG),
            ("Hunk 5", ANCHOR_5_ORIG),
            ("Hunk 6", ANCHOR_6_ORIG),
        ]
        missing = [n for n, a in checks if base.count(a) != 1]
        if missing:
            print(f"ANCHOR_MISMATCH: {', '.join(missing)}", file=sys.stderr)
            return 2
        print(f"PENDING (v{PATCH_VERSION}): {target}")
        return 0

    base = strip_existing_markers(src)
    pairs = [
        ("Hunk 1 (popout-safe getComputedStyle)", ANCHOR_1_ORIG, ANCHOR_1_PATCHED),
        ("Hunk 2 (popout-safe selectstart nodeType)", ANCHOR_2_ORIG, ANCHOR_2_PATCHED),
        ("Hunk 3a (MindMapCanvas RO head)", ANCHOR_3_ORIG, ANCHOR_3_PATCHED),
        ("Hunk 3b (MindMapCanvas RO tail + onWindowMigrated)", ANCHOR_3B_ORIG, ANCHOR_3B_PATCHED),
        ("Hunk 4 (MindMapCanvas render zero-size retry)", ANCHOR_4_ORIG, ANCHOR_4_PATCHED),
        ("Hunk 5 (Embed RO)", ANCHOR_5_ORIG, ANCHOR_5_PATCHED),
        ("Hunk 6 (Codeblock RO)", ANCHOR_6_ORIG, ANCHOR_6_PATCHED),
    ]
    for name, orig, _patched in pairs:
        cnt = base.count(orig)
        if cnt != 1:
            print(f"ANCHOR_MISMATCH in {name}: count={cnt}", file=sys.stderr)
            return 2

    out = base
    for _name, orig, patched in pairs:
        out = out.replace(orig, patched, 1)

    if args.dry_run:
        print(f"DRY_RUN_OK (v{PATCH_VERSION}): {len(pairs)}/{len(pairs)} anchors matched cleanly")
        return 0

    if has_current_version(src):
        print(f"ALREADY_PATCHED (v{PATCH_VERSION}): {target}")
        return 0

    bak = make_backup(target)
    target.write_text(out, encoding="utf-8")
    print(f"PATCH_APPLIED_OK (v{PATCH_VERSION}, {len(pairs)}/{len(pairs)} anchors; backup={bak})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
