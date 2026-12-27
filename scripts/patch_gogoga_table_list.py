#!/usr/bin/env python3
"""
Standalone, reversible patch script for Obsidian plugin: gogoga Table (tested on v0.50.0).

Features added inside table cell editing (both CodeMirror rich-edit & Textarea modes):
1. Shift + Enter auto-continuation:
   - Continues bullets (• , · , - , * ) and numbered lists (1. , 2. , 1、, 2、).
   - Auto-renumbers subsequent contiguous numbered items when inserting in the middle.
   - Pressing Shift + Enter on an empty list marker clears the marker to exit the list.
   - Preserves CodeMirror inline formatting breaks (places list prefix outside tags).
2. OneNote-style shortcuts inside table cell editing (macOS, incl. Chinese IME):
   - Cmd + . / Cmd + 。 (Ctrl + . on Win/Linux): toggle unordered bullet list (• ).
   - Cmd + 1 (Ctrl + 1 on Win/Linux): toggle ordered numbered list (1. 2. 3.).
   - Works on the current line or all selected lines inside a cell.
   - Keeps multi-line selection active so repeated toggling works smoothly.
   - Preserves undo history (Cmd + Z).

Usage:
  python3 patch_gogoga_table_list.py --dry-run   # Preview checks without modifying files
  python3 patch_gogoga_table_list.py --apply     # Backup main.js -> main.js.bak and apply patch
  python3 patch_gogoga_table_list.py --restore   # Restore original main.js from main.js.bak
  python3 patch_gogoga_table_list.py --status    # Check whether main.js is currently patched
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import sys
from pathlib import Path

_VAULT = Path(
    os.environ.get(
        "OBSIDIAN_VAULT",
        "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本",
    )
)
DEFAULT_TARGET = _VAULT / ".obsidian/plugins/gogoga-table/main.js"

PATCH_VERSION = "1.1.0"

# Markers for idempotency & clean removal/re-application
M1_START = "/* GGT_LIST_PATCH_1_START */"
M1_END = "/* GGT_LIST_PATCH_1_END */"
M2_START = "/* GGT_LIST_PATCH_2_START */"
M2_END = "/* GGT_LIST_PATCH_2_END */"
M3_START = "/* GGT_LIST_PATCH_3_START */"
M3_END = "/* GGT_LIST_PATCH_3_END */"

# Exact original anchors from gogoga-table v0.50.0 main.js
ANCHOR_1_ORIG = """function insertFormatBreak(view) {
  const { from, to } = view.state.selection.main;
  const text = view.state.doc.toString();
  const b = formatBreak(text.slice(0, from) + text.slice(to), from);
  const changes = from === to ? [{ from: b.pos, insert: b.insert }] : [{ from, to }, { from: b.pos <= from ? b.pos : b.pos + (to - from), insert: b.insert }];
  view.dispatch({ changes, selection: { anchor: b.pos + b.insert.length }, userEvent: "input" });
  return true;
}"""

ANCHOR_1_PATCHED = f"""{M1_START}
// gogoga-table list autocomplete & Cmd+. cycle toggle patch (v{PATCH_VERSION})
var __GGT_BULLET_RE = /^([ \\t]*)(?:([\u2022\u00B7])([ \\t]*)|([-*])([ \\t]+))/;
var __GGT_BULLET_EMPTY_RE = /^([ \\t]*)([\u2022\u00B7\\-*])[ \\t]*$/;
var __GGT_NUM_RE = /^([ \\t]*)(\\d+)(?:(\\.)([ \\t]+)|(\u3001)([ \\t]*))/;
var __GGT_NUM_EMPTY_RE = /^([ \\t]*)(\\d+)([.\u3001])[ \\t]*$/;
var __GGT_ANY_PREFIX_RE = /^([ \\t]*)(?:[\u2022\u00B7][ \\t]*|[-*][ \\t]+|\\d+(?:\\.[ \\t]+|\u3001[ \\t]*|\\.$|\u3001$))/;

function __ggtParseListLine(line) {{
  let m = __GGT_NUM_RE.exec(line);
  if (m) {{
    const delim = m[3] || m[5];
    const sep = m[3] ? m[4] : m[6];
    return {{ kind: "num", indent: m[1], num: parseInt(m[2], 10), delim, sep, prefixLen: m[0].length }};
  }}
  m = __GGT_NUM_EMPTY_RE.exec(line);
  if (m) {{
    return {{ kind: "num", indent: m[1], num: parseInt(m[2], 10), delim: m[3], sep: m[3] === "." ? " " : "", prefixLen: m[0].length, empty: true }};
  }}
  m = __GGT_BULLET_RE.exec(line);
  if (m) {{
    const marker = m[2] || m[4];
    const sep = m[2] ? m[3] : m[5];
    return {{ kind: "bullet", indent: m[1], marker, sep, prefixLen: m[0].length }};
  }}
  m = __GGT_BULLET_EMPTY_RE.exec(line);
  if (m) {{
    return {{ kind: "bullet", indent: m[1], marker: m[2], sep: " ", prefixLen: m[0].length, empty: true }};
  }}
  return null;
}}

function __ggtComputeListBreak(text, from, to, nlInsert) {{
  const lineStart = text.lastIndexOf("\\n", from - 1) + 1;
  const nextNl = text.indexOf("\\n", to);
  const lineEnd = nextNl === -1 ? text.length : nextNl;
  const lineFull = text.slice(lineStart, lineEnd);
  const info = __ggtParseListLine(lineFull);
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
      const curInfo = __ggtParseListLine(curLine);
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

function __ggtToggleListLines(text, selStart, selEnd, mode = "cycle") {{
  const blockStart = text.lastIndexOf("\\n", selStart - 1) + 1;
  const effectiveEnd = selEnd > selStart && text[selEnd - 1] === "\\n" ? selEnd - 1 : selEnd;
  const nextNl = text.indexOf("\\n", effectiveEnd);
  const blockEnd = nextNl === -1 ? text.length : nextNl;
  const lines = text.slice(blockStart, blockEnd).split("\\n");

  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  const sampleLines = nonEmpty.length ? nonEmpty : lines;
  const infos = sampleLines.map((l) => __ggtParseListLine(l));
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
    const m = __GGT_ANY_PREFIX_RE.exec(line);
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
  const listRes = __ggtComputeListBreak(text, from, to, b.insert);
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

ANCHOR_2_ORIG = """      } else if (ev.key === "Enter" && !ev.shiftKey && !ev.altKey && !mod) {
        ev.preventDefault();
        this.commit();
        this.move(1, 0);"""

ANCHOR_2_PATCHED = f"""{M2_START}
      }} else if (ev.key === "Enter" && !ev.shiftKey && !ev.altKey && !mod) {{
        ev.preventDefault();
        this.commit();
        this.move(1, 0);
      }} else if (ev.key === "Enter" && ev.shiftKey && !ev.altKey && !mod && !(this.input instanceof CodeMirrorInput)) {{
        if (this.handleTextareaListEnter()) {{
          ev.preventDefault();
          ev.stopPropagation();
          return;
        }}
{M2_END}"""

ANCHOR_3_ORIG = """    if (!ev.shiftKey && k === "u" && this.editing) {
      this.applyFormat({ kind: "underline" });
      return true;
    }
    if (!mark && !link) return false;
    return this.formatMark(mark);
  }"""

ANCHOR_3_PATCHED = f"""{M3_START}
    if (!ev.shiftKey && k === "u" && this.editing) {{
      this.applyFormat({{ kind: "underline" }});
      return true;
    }}
    if (!ev.shiftKey && this.editing && (ev.code === "Period" || ev.key === "." || ev.key === "\u3002")) {{
      return this.toggleListPrefix("bullet");
    }}
    if (!ev.shiftKey && this.editing && (ev.code === "Digit1" || ev.key === "1")) {{
      return this.toggleListPrefix("num");
    }}
    if (!mark && !link) return false;
    return this.formatMark(mark);
  }}
  /** OneNote 风格：Cmd+. / Cmd+。 切换无序列表 (• )，Cmd+1 切换有序列表 (1. 2. 3.) */
  toggleListPrefix(mode = "cycle") {{
    const el = this.input;
    const text = el.value;
    const r = __ggtToggleListLines(text, el.selectionStart, el.selectionEnd, mode);
    if (el instanceof CodeMirrorInput) {{
      el.view.dispatch({{
        changes: {{ from: r.blockStart, to: r.blockEnd, insert: r.newBlock }},
        selection: {{ anchor: r.newStart, head: r.newEnd }},
        userEvent: "input.format"
      }});
    }} else {{
      el.el.setRangeText(r.newBlock, r.blockStart, r.blockEnd, "select");
      el.setSelectionRange(r.newStart, r.newEnd);
      this.typed = true;
      this.autosize();
    }}
    return true;
  }}
  /** 纯文本 Textarea 模式下 Shift + Enter 自动延续列表符号 / 空项退出 */
  handleTextareaListEnter() {{
    const el = this.input;
    const text = el.value;
    const from = el.selectionStart;
    const to = el.selectionEnd;
    const res = __ggtComputeListBreak(text, from, to, "\\n");
    if (!res) return false;
    if (res.type === "exit") {{
      el.el.setRangeText("", res.from, res.to, "end");
      el.setSelectionRange(res.caret, res.caret);
      this.typed = true;
      this.autosize();
      return true;
    }}
    let nextText = text;
    if (res.renumbers.length) {{
      for (let i = res.renumbers.length - 1; i >= 0; i--) {{
        const rn = res.renumbers[i];
        nextText = nextText.slice(0, rn.from) + rn.insert + nextText.slice(rn.to);
      }}
    }}
    nextText = nextText.slice(0, from) + res.insert + nextText.slice(to);
    const caret = from + res.insert.length;
    el.value = nextText;
    el.setSelectionRange(caret, caret);
    this.typed = true;
    this.autosize();
    return true;
  }}
{M3_END}"""


PATCH_SPECS = [
    ("Anchor 1 (insertFormatBreak + list helpers)", M1_START, M1_END, ANCHOR_1_ORIG, ANCHOR_1_PATCHED),
    ("Anchor 2 (Textarea Shift+Enter handler)", M2_START, M2_END, ANCHOR_2_ORIG, ANCHOR_2_PATCHED),
    ("Anchor 3 (Cmd+. / Cmd+。 cycle toggle)", M3_START, M3_END, ANCHOR_3_ORIG, ANCHOR_3_PATCHED),
]


def is_patched(content: str) -> bool:
    return all(start in content and end in content for _, start, end, _, _ in PATCH_SPECS)


def strip_existing_patch(content: str) -> str:
    """Revert an already-patched content back to original anchors (for idempotent re-apply)."""
    result = content
    for _, start, end, orig, _ in PATCH_SPECS:
        pattern = re.compile(re.escape(start) + r".*?" + re.escape(end), re.DOTALL)
        result, count = pattern.subn(lambda _m: orig, result)
        if count != 1:
            raise RuntimeError(f"Expected 1 existing patch block for {start}, found {count}.")
    return result


def apply_patch_to_text(content: str) -> tuple[str, bool]:
    """Return (patched_content, was_already_patched)."""
    already = is_patched(content)
    base = strip_existing_patch(content) if already else content

    updated = base
    for label, _, _, orig, patched in PATCH_SPECS:
        occurrences = updated.count(orig)
        if occurrences != 1:
            raise RuntimeError(
                f"Anchor mismatch for {label}: expected 1 occurrence, found {occurrences}. "
                "gogoga-table may have updated its main.js structure."
            )
        updated = updated.replace(orig, patched, 1)
    return updated, already


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Reversible patch for gogoga Table: Shift+Enter list continuation & Cmd+. cycle toggle."
    )
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--apply", action="store_true", help="Backup main.js and apply the patch")
    mode.add_argument("--check", action="store_true", help="Check if patch is already applied (exit 0 if applied, 1 if pending)")
    mode.add_argument("--dry-run", action="store_true", help="Verify anchors without modifying main.js")
    mode.add_argument("--restore", action="store_true", help="Restore main.js from backup")
    mode.add_argument("--status", action="store_true", help="Check current patch status")
    parser.add_argument(
        "--target",
        type=Path,
        default=DEFAULT_TARGET,
        help=f"Path to gogoga-table main.js (default: {DEFAULT_TARGET})",
    )
    args = parser.parse_args()

    target: Path = args.target.expanduser()
    backup_dir = Path("/Users/mac/Desktop/口腔笔记 ob/backups/obsidian-plugins/gogoga-table")
    backup: Path = backup_dir / "main.js.bak" if backup_dir.parent.exists() else target.with_suffix(target.suffix + ".bak")

    if not target.exists():
        print(f"[ERROR] Target file not found: {target}", file=sys.stderr)
        return 1

    if args.check:
        content = target.read_text(encoding="utf-8")
        applied = is_patched(content) and f"(v{PATCH_VERSION})" in content
        print(f"[{'APPLIED' if applied else 'PENDING'}] gogoga-table-list patch (v{PATCH_VERSION})")
        return 0 if applied else 1

    if args.status:
        content = target.read_text(encoding="utf-8")
        print(f"Target : {target}")
        print(f"Patched: {'YES' if is_patched(content) else 'NO'}")
        print(f"Backup : {'EXISTS (' + str(backup) + ')' if backup.exists() else 'NONE'}")
        return 0

    if args.restore:
        if not backup.exists():
            print(f"[ERROR] Backup file not found: {backup}", file=sys.stderr)
            return 1
        shutil.copy2(backup, target)
        print(f"[OK] Restored {target} from {backup}")
        return 0

    content = target.read_text(encoding="utf-8")
    try:
        patched, already = apply_patch_to_text(content)
    except RuntimeError as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1

    if args.dry_run:
        state = "already patched (re-apply verified)" if already else "clean original (ready to patch)"
        print(f"[DRY-RUN OK] All 3 anchors matched cleanly. Current state: {state}.")
        print(f"Target: {target}")
        print(f"Size  : {len(content):,} -> {len(patched):,} chars (+{len(patched) - len(content):,})")
        return 0

    if not backup.exists():
        backup.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(target, backup)
        print(f"[BACKUP] Saved clean original to {backup}")
    else:
        print(f"[BACKUP] Kept existing backup at {backup}")

    target.write_text(patched, encoding="utf-8")
    action = "Re-applied" if already else "Applied"
    print(f"[OK] {action} gogoga-table list patch (v{PATCH_VERSION}) to {target}")
    print("Next step: reload Obsidian (Cmd + R) or toggle gogoga Table off & on in Settings -> Community Plugins.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
