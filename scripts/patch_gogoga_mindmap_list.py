#!/usr/bin/env python3
"""
Standalone, idempotent patch script for Obsidian plugin: gogoga Mind Map (tested on v1.55.0).

Features added inside Mind Map node editing (CodeMirror InlineEditor):
1. Desktop Enter = newline inside node (Shift + Enter / Cmd + Enter / Esc commits):
   - Enables `enterNewline` on desktop as well as mobile (respecting `mobileEnter !== "commit"`).
   - Plain Enter inserts a newline; Shift + Enter confirms editing (matching gogoga-table).
   - Preserves `[[` link suggestion Enter confirmation and Tab child-node creation.
2. Auto-continuing lists on Enter inside a node:
   - Continues bullets (`• `, `· `, `- `, `* `) and numbered lists (`1. `, `2. `, `1、`, `2、`).
   - Auto-renumbers subsequent contiguous numbered items when inserting in the middle.
   - Pressing Enter on an empty list marker clears the marker to exit the list.
   - Preserves CodeMirror inline formatting breaks (`formatBreak`).
3. OneNote-style list shortcuts inside node editing (macOS/Win, incl. Chinese IME):
   - Cmd + . / Cmd + 。 (Ctrl + . on Win/Linux): toggle unordered bullet list (`• `).
   - Cmd + 1 (Ctrl + 1 on Win/Linux): toggle ordered numbered list (`1. 2. 3.`).
   - Works on current line or all selected lines; preserves undo history (`Cmd + Z`).

Usage:
  python3 scripts/patch_gogoga_mindmap_list.py --check
  python3 scripts/patch_gogoga_mindmap_list.py --apply
  python3 scripts/patch_gogoga_mindmap_list.py --dry-run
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

PATCH_VERSION = "1.0.0"

M1_START = "/* GGM_LIST_PATCH_1_START */"
M1_END = "/* GGM_LIST_PATCH_1_END */"
M2_START = "/* GGM_LIST_PATCH_2_START */"
M2_END = "/* GGM_LIST_PATCH_2_END */"
M3_START = "/* GGM_LIST_PATCH_3_START */"
M3_END = "/* GGM_LIST_PATCH_3_END */"
M4_START = "/* GGM_LIST_PATCH_4_START */"
M4_END = "/* GGM_LIST_PATCH_4_END */"
M5_START = "/* GGM_LIST_PATCH_5_START */"
M5_END = "/* GGM_LIST_PATCH_5_END */"

ANCHOR_1_ORIG = """function insertFormatBreak(view) {
  const { from, to } = view.state.selection.main;
  const text = view.state.doc.toString();
  const b = formatBreak(text.slice(0, from) + text.slice(to), from);
  const changes = from === to ? [{ from: b.pos, insert: b.insert }] : [{ from, to }, { from: b.pos <= from ? b.pos : b.pos + (to - from), insert: b.insert }];
  view.dispatch({ changes, selection: { anchor: b.pos + b.insert.length }, userEvent: "input" });
  return true;
}"""

ANCHOR_1_PATCHED = f"""{M1_START}
// gogoga-mindmap node Enter newline + list auto-continue & Cmd+. / Cmd+1 patch (v{PATCH_VERSION})
var __GGM_BULLET_RE = /^([ \\t]*)(?:([\u2022\u00B7])([ \\t]*)|([-*])([ \\t]+))/;
var __GGM_BULLET_EMPTY_RE = /^([ \\t]*)([\u2022\u00B7\\-*])[ \\t]*$/;
var __GGM_NUM_RE = /^([ \\t]*)(\\d+)(?:(\\.)([ \\t]+)|(\u3001)([ \\t]*))/;
var __GGM_NUM_EMPTY_RE = /^([ \\t]*)(\\d+)([.\u3001])[ \\t]*$/;
var __GGM_ANY_PREFIX_RE = /^([ \\t]*)(?:[\u2022\u00B7][ \\t]*|[-*][ \\t]+|\\d+(?:\\.[ \\t]+|\u3001[ \\t]*|\\.$|\u3001$))/;

function __ggmParseListLine(line) {{
  let m = __GGM_NUM_RE.exec(line);
  if (m) {{
    const delim = m[3] || m[5];
    const sep = m[3] ? m[4] : m[6];
    return {{ kind: "num", indent: m[1], num: parseInt(m[2], 10), delim, sep, prefixLen: m[0].length }};
  }}
  m = __GGM_NUM_EMPTY_RE.exec(line);
  if (m) {{
    return {{ kind: "num", indent: m[1], num: parseInt(m[2], 10), delim: m[3], sep: m[3] === "." ? " " : "", prefixLen: m[0].length, empty: true }};
  }}
  m = __GGM_BULLET_RE.exec(line);
  if (m) {{
    const marker = m[2] || m[4];
    const sep = m[2] ? m[3] : m[5];
    return {{ kind: "bullet", indent: m[1], marker, sep, prefixLen: m[0].length }};
  }}
  m = __GGM_BULLET_EMPTY_RE.exec(line);
  if (m) {{
    return {{ kind: "bullet", indent: m[1], marker: m[2], sep: " ", prefixLen: m[0].length, empty: true }};
  }}
  return null;
}}

function __ggmComputeListBreak(text, from, to, nlInsert) {{
  const lineStart = text.lastIndexOf("\\n", from - 1) + 1;
  const nextNl = text.indexOf("\\n", to);
  const lineEnd = nextNl === -1 ? text.length : nextNl;
  const lineFull = text.slice(lineStart, lineEnd);
  const info = __ggmParseListLine(lineFull);
  if (!info) return null;

  const isEmptyItem = info.empty || lineFull.slice(info.prefixLen).trim() === "";
  if (isEmptyItem && from === to && from >= lineStart + info.prefixLen) {{
    return {{ type: "exit", from: lineStart, to: lineEnd, insert: "", caret: lineStart }};
  }}
  if (from < lineStart + info.prefixLen) return null;

  const nextPrefix = info.kind === "bullet"
    ? info.indent + info.marker + info.sep
    : info.indent + (info.num + 1) + info.delim + info.sep;

  const insertBase = nlInsert ?? "\\n";
  const nlIdx = insertBase.indexOf("\\n");
  const insertText = nlIdx === -1
    ? insertBase + nextPrefix
    : insertBase.slice(0, nlIdx + 1) + nextPrefix + insertBase.slice(nlIdx + 1);

  const renumbers = [];
  if (info.kind === "num" && nextNl !== -1) {{
    let pos = nextNl + 1;
    let expected = info.num + 1;
    while (pos <= text.length) {{
      const end = text.indexOf("\\n", pos);
      const curEnd = end === -1 ? text.length : end;
      const curLine = text.slice(pos, curEnd);
      const curInfo = __ggmParseListLine(curLine);
      if (!curInfo || curInfo.kind !== "num" || curInfo.indent !== info.indent || curInfo.delim !== info.delim || curInfo.num !== expected) {{
        break;
      }}
      const numStart = pos + curInfo.indent.length;
      const numEnd = numStart + String(curInfo.num).length;
      renumbers.push({{ from: numStart, to: numEnd, insert: String(expected + 1) }});
      expected += 1;
      if (end === -1) break;
      pos = end + 1;
    }}
  }}
  return {{ type: "continue", insert: insertText, renumbers }};
}}

function __ggmToggleListLines(text, selStart, selEnd, mode = "cycle") {{
  const blockStart = text.lastIndexOf("\\n", selStart - 1) + 1;
  const effectiveEnd = selEnd > selStart && text[selEnd - 1] === "\\n" ? selEnd - 1 : selEnd;
  const nextNl = text.indexOf("\\n", effectiveEnd);
  const blockEnd = nextNl === -1 ? text.length : nextNl;
  const lines = text.slice(blockStart, blockEnd).split("\\n");

  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  const sampleLines = nonEmpty.length ? nonEmpty : lines;
  const infos = sampleLines.map((l) => __ggmParseListLine(l));
  let target;
  if (mode === "bullet") {{
    target = infos.every((i) => i && i.kind === "bullet") ? "none" : "bullet";
  }} else if (mode === "num") {{
    target = infos.every((i) => i && i.kind === "num") ? "none" : "num";
  }} else {{
    const sampleInfo = infos[0];
    target = !sampleInfo ? "bullet" : sampleInfo.kind === "bullet" ? "num" : "none";
  }}

  let numCounter = 1;
  const outLines = lines.map((line) => {{
    if (lines.length > 1 && line.trim() === "") return line;
    const m = __GGM_ANY_PREFIX_RE.exec(line);
    const indent = m ? m[1] : (/^([ \\t]*)/.exec(line)?.[1] ?? "");
    const body = m ? line.slice(m[0].length) : line.slice(indent.length);
    if (target === "bullet") return indent + "\u2022 " + body;
    if (target === "num") return indent + (numCounter++) + ". " + body;
    return indent + body;
  }});

  const newBlock = outLines.join("\\n");
  let newStart, newEnd;
  if (selStart === selEnd) {{
    const delta = outLines[0].length - lines[0].length;
    const caret = Math.max(blockStart, Math.min(blockStart + newBlock.length, selStart + delta));
    newStart = caret;
    newEnd = caret;
  }} else {{
    newStart = blockStart;
    newEnd = blockStart + newBlock.length;
  }}
  return {{ blockStart, blockEnd, newBlock, newStart, newEnd }};
}}

function insertFormatBreak(view) {{
  const {{ from, to }} = view.state.selection.main;
  const text = view.state.doc.toString();
  const b = formatBreak(text.slice(0, from) + text.slice(to), from);
  const listRes = __ggmComputeListBreak(text, from, to, b.insert);
  if (listRes && listRes.type === "exit") {{
    view.dispatch({{
      changes: {{ from: listRes.from, to: listRes.to, insert: "" }},
      selection: {{ anchor: listRes.caret }},
      userEvent: "input"
    }});
    return true;
  }}
  const ins = listRes ? listRes.insert : b.insert;
  const changes = from === to
    ? [{{ from: b.pos, insert: ins }}]
    : [{{ from, to }}, {{ from: b.pos <= from ? b.pos : b.pos + (to - from), insert: ins }}];
  if (listRes && listRes.renumbers.length) {{
    for (const r of listRes.renumbers) changes.push(r);
  }}
  view.dispatch({{ changes, selection: {{ anchor: b.pos + ins.length }}, userEvent: "input" }});
  return true;
}}
{M1_END}"""

ANCHOR_2_ORIG = """    if (this.editing) {
      if (ev.key === "Enter" && !ev.shiftKey && !mod && this.opts.enterNewline?.()) {
      } else if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        if (mod && !ev.altKey && this.splitEditAtCaret(true)) return;
        this.commitEdit();
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        this.commitEdit();
      } else if ((ev.key === "ArrowUp" || ev.key === "ArrowDown") && !mod && !ev.shiftKey && !ev.altKey && this.nodeEditor?.view.dom.contains(ev.target) && this.nodeEditor.atEdge(ev.key === "ArrowUp" ? "up" : "down")) {
        ev.preventDefault();
        const from = this.editing;
        this.commitEdit();
        this.navigate(from, ev.key);
        const next = this.primary ?? from;
        this.startEdit(next, false, next !== from ? "end" : ev.key === "ArrowUp" ? "start" : "end");
      } else if (ev.key === "Tab") {
        ev.preventDefault();
        if (!ev.shiftKey && !mod && !ev.altKey && this.splitEditAtCaret(false)) return;
        this.commitEdit();
        this.addChildToSelected();
      } else if (mod && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === "k" && this.opts.host?.pickNote) {
        ev.preventDefault();
        void this.linkEditSelection();
      } else if (mod && !ev.shiftKey && !ev.altKey && ["b", "i", "u"].includes(ev.key.toLowerCase())) {
        ev.preventDefault();
        const k = ev.key.toLowerCase();
        this.formatText({ kind: k === "b" ? "bold" : k === "i" ? "italic" : "underline" });
      }
      return;
    }"""

ANCHOR_2_PATCHED = f"""{M2_START}
    if (this.editing) {{
      if (ev.key === "Enter" && !ev.shiftKey && !mod && this.opts.enterNewline?.()) {{
      }} else if (ev.key === "Enter" && ev.shiftKey && !mod && !ev.altKey && this.opts.enterNewline?.()) {{
        ev.preventDefault();
        this.commitEdit();
      }} else if (ev.key === "Enter" && !ev.shiftKey) {{
        ev.preventDefault();
        if (mod && !ev.altKey && this.splitEditAtCaret(true)) return;
        this.commitEdit();
      }} else if (ev.key === "Escape") {{
        ev.preventDefault();
        this.commitEdit();
      }} else if ((ev.key === "ArrowUp" || ev.key === "ArrowDown") && !mod && !ev.shiftKey && !ev.altKey && this.nodeEditor?.view.dom.contains(ev.target) && this.nodeEditor.atEdge(ev.key === "ArrowUp" ? "up" : "down")) {{
        ev.preventDefault();
        const from = this.editing;
        this.commitEdit();
        this.navigate(from, ev.key);
        const next = this.primary ?? from;
        this.startEdit(next, false, next !== from ? "end" : ev.key === "ArrowUp" ? "start" : "end");
      }} else if (ev.key === "Tab") {{
        ev.preventDefault();
        if (!ev.shiftKey && !mod && !ev.altKey && this.splitEditAtCaret(false)) return;
        this.commitEdit();
        this.addChildToSelected();
      }} else if (mod && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === "k" && this.opts.host?.pickNote) {{
        ev.preventDefault();
        void this.linkEditSelection();
      }} else if (mod && !ev.shiftKey && !ev.altKey && ["b", "i", "u"].includes(ev.key.toLowerCase())) {{
        ev.preventDefault();
        const k = ev.key.toLowerCase();
        this.formatText({{ kind: k === "b" ? "bold" : k === "i" ? "italic" : "underline" }});
      }} else if (mod && !ev.shiftKey && !ev.altKey && (ev.code === "Period" || ev.key === "." || ev.key === "\u3002")) {{
        ev.preventDefault();
        const ed = this.nodeEditor ?? this.calloutEditor ?? this.summaryEditing?.ed;
        if (ed && ed.view) {{
          const sel = ed.view.state.selection.main;
          const r = __ggmToggleListLines(ed.view.state.doc.toString(), sel.from, sel.to, "bullet");
          ed.view.dispatch({{ changes: {{ from: r.blockStart, to: r.blockEnd, insert: r.newBlock }}, selection: {{ anchor: r.newStart, head: r.newEnd }}, userEvent: "input.format" }});
        }}
      }} else if (mod && !ev.shiftKey && !ev.altKey && (ev.code === "Digit1" || ev.key === "1")) {{
        ev.preventDefault();
        const ed = this.nodeEditor ?? this.calloutEditor ?? this.summaryEditing?.ed;
        if (ed && ed.view) {{
          const sel = ed.view.state.selection.main;
          const r = __ggmToggleListLines(ed.view.state.doc.toString(), sel.from, sel.to, "num");
          ed.view.dispatch({{ changes: {{ from: r.blockStart, to: r.blockEnd, insert: r.newBlock }}, selection: {{ anchor: r.newStart, head: r.newEnd }}, userEvent: "input.format" }});
        }}
      }}
      return;
    }}
{M2_END}"""

ANCHOR_3_ORIG = '      enterNewline: () => import_obsidian18.Platform.isMobile && this.plugin.settings.mobileEnter !== "commit",'
ANCHOR_3_PATCHED = f"""{M3_START}
      enterNewline: () => this.plugin.settings.mobileEnter !== "commit",
{M3_END}"""

ANCHOR_4_ORIG = '        enterNewline: () => import_obsidian24.Platform.isMobile && settings.mobileEnter !== "commit",'
ANCHOR_4_PATCHED = f"""{M4_START}
        enterNewline: () => settings.mobileEnter !== "commit",
{M4_END}"""

ANCHOR_5_ORIG = '      enterNewline: () => import_obsidian25.Platform.isMobile && this.settings.mobileEnter !== "commit",'
ANCHOR_5_PATCHED = f"""{M5_START}
      enterNewline: () => this.settings.mobileEnter !== "commit",
{M5_END}"""

HUNKS = [
    ("Hunk 1 (insertFormatBreak + list helpers)", M1_START, M1_END, ANCHOR_1_ORIG, ANCHOR_1_PATCHED),
    ("Hunk 2 (onKeyDown Shift+Enter commit + Cmd+. / Cmd+1)", M2_START, M2_END, ANCHOR_2_ORIG, ANCHOR_2_PATCHED),
    ("Hunk 3 (MindMapView desktop enterNewline)", M3_START, M3_END, ANCHOR_3_ORIG, ANCHOR_3_PATCHED),
    ("Hunk 4 (Embedded MindMap desktop enterNewline)", M4_START, M4_END, ANCHOR_4_ORIG, ANCHOR_4_PATCHED),
    ("Hunk 5 (BlockEditor desktop enterNewline)", M5_START, M5_END, ANCHOR_5_ORIG, ANCHOR_5_PATCHED),
]


def strip_existing_markers(src: str) -> str:
    out = src
    for _name, ms, me, orig, _patched in HUNKS:
        pattern = re.compile(re.escape(ms) + r"[\s\S]*?" + re.escape(me))
        out = pattern.sub(lambda _m: orig, out)
    return out


def is_patched(src: str) -> bool:
    return all(ms in src and me in src for _n, ms, me, _o, _p in HUNKS)


def has_current_version(src: str) -> bool:
    return is_patched(src) and f"(v{PATCH_VERSION})" in src


def make_backup(target: Path) -> Path:
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    dst = BACKUP_ROOT / f"{ts}_patch_gogoga_mindmap_list" / "main.js"
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(target, dst)
    return dst


def main() -> int:
    parser = argparse.ArgumentParser(description="Patch gogoga-mindmap with Enter newline & list support")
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
        missing = [name for name, _ms, _me, orig, _p in HUNKS if base.count(orig) != 1]
        if missing:
            print(f"ANCHOR_MISMATCH: {', '.join(missing)}", file=sys.stderr)
            return 2
        print(f"PENDING (v{PATCH_VERSION}): {target}")
        return 0

    base = strip_existing_markers(src)
    for name, _ms, _me, orig, _p in HUNKS:
        cnt = base.count(orig)
        if cnt != 1:
            print(f"ANCHOR_MISMATCH in {name}: count={cnt}", file=sys.stderr)
            return 2

    out = base
    for _name, _ms, _me, orig, patched in HUNKS:
        out = out.replace(orig, patched, 1)

    if args.dry_run:
        print(f"DRY_RUN_OK (v{PATCH_VERSION}): {len(HUNKS)}/{len(HUNKS)} hunks matched cleanly")
        return 0

    if has_current_version(src):
        print(f"ALREADY_PATCHED (v{PATCH_VERSION}): {target}")
        return 0

    bak = make_backup(target)
    target.write_text(out, encoding="utf-8")
    print(f"PATCH_APPLIED_OK (v{PATCH_VERSION}, {len(HUNKS)}/{len(HUNKS)} hunks; backup={bak})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
