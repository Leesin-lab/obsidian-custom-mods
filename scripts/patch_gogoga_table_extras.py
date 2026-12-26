#!/usr/bin/env python3
"""
Idempotent patch for gogoga-table main.js:
  Feature 3: Single-cell split into 2 columns / 2 rows (splitCellCols / splitCellRows),
             right-click cell menu items, and Obsidian commands (split-cell-cols / split-cell-rows).
  Feature 4: Edit-mode contextmenu guard — only show editMenu() when text is selected;
             otherwise commit() and fall through to the full cell context menu.
  Feature 5: Sync FORMAT_TEXT_COLORS preset swatches with Nord day/night-safe font palette.
  Feature 6: Allow fit:1 (撑满页面宽度) tables to shrink columns down to 40px without bouncing back
             (lower MIN_FIT_COL 56 -> 40, and prefer saved widthOf(tb, i) over max-content DOM width in fitCols).

Usage:
  python3 patch_gogoga_table_extras.py --dry-run
  python3 patch_gogoga_table_extras.py --apply
"""
import argparse
import sys
from pathlib import Path

import os
TARGET = Path(os.environ.get("OBSIDIAN_VAULT", "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本")) / ".obsidian" / "plugins" / "gogoga-table" / "main.js"
MARKER = "/* GGT_CUSTOM_EXTRAS_PATCH_V1 */"

PATCHES = [
    # 1. zh i18n keys
    (
        'zh i18n keys',
        '  cmd_unmerge_cells: "\\u53D6\\u6D88\\u5408\\u5E76",',
        '  cmd_unmerge_cells: "\\u53D6\\u6D88\\u5408\\u5E76",\n'
        '  splitCellCols: "\\u62C6\\u5206\\u4E3A\\u4E24\\u5217",\n'
        '  splitCellRows: "\\u62C6\\u5206\\u4E3A\\u4E24\\u884C",\n'
        '  cmd_split_cell_cols: "\\u62C6\\u5206\\u5355\\u5143\\u683C\\u4E3A\\u4E24\\u5217",\n'
        '  cmd_split_cell_rows: "\\u62C6\\u5206\\u5355\\u5143\\u683C\\u4E3A\\u4E24\\u884C",',
    ),
    # 2. en i18n keys
    (
        'en i18n keys',
        '  cmd_unmerge_cells: "Unmerge cells",',
        '  cmd_unmerge_cells: "Unmerge cells",\n'
        '  splitCellCols: "Split into 2 columns",\n'
        '  splitCellRows: "Split into 2 rows",\n'
        '  cmd_split_cell_cols: "Split cell into 2 columns",\n'
        '  cmd_split_cell_rows: "Split cell into 2 rows",',
    ),
    # 3. splitCellCols & splitCellRows core functions right after unmergeAt
    (
        'splitCellCols / splitCellRows functions',
        '''function unmergeAt(t2, r, c) {
  const m = mergeAt(t2, r, c);
  if (!m) return t2;
  const n = cloneTable(t2);
  n.meta.merge = merges(t2).filter((x) => x !== m && rangeRef(x) !== rangeRef(m)).map(rangeRef);
  return n;
}''',
        '''function unmergeAt(t2, r, c) {
  const m = mergeAt(t2, r, c);
  if (!m) return t2;
  const n = cloneTable(t2);
  n.meta.merge = merges(t2).filter((x) => x !== m && rangeRef(x) !== rangeRef(m)).map(rangeRef);
  return n;
}
''' + MARKER + '''
function splitCellCols(t2, r, c) {
  const m = mergeAt(t2, r, c);
  const rect = m ? { ...m } : { r1: r, c1: c, r2: r, c2: c };
  const spanC = rect.c2 - rect.c1 + 1;
  if (spanC > 1) {
    const leftEnd = rect.c1 + Math.floor(spanC / 2) - 1;
    let n = unmergeAt(t2, rect.r1, rect.c1);
    if (rect.r2 > rect.r1 || leftEnd > rect.c1) {
      n = mergeCells(n, { r1: rect.r1, c1: rect.c1, r2: rect.r2, c2: leftEnd });
    }
    if (rect.r2 > rect.r1 || rect.c2 > leftEnd + 1) {
      n = mergeCells(n, { r1: rect.r1, c1: leftEnd + 1, r2: rect.r2, c2: rect.c2 });
    }
    return n;
  }
  let n = insertCol(t2, rect.c1 + 1);
  const rows = rowCount(n);
  for (let rr = 0; rr < rows; rr++) {
    if (rr >= rect.r1 && rr <= rect.r2) continue;
    const em = mergeAt(n, rr, rect.c1);
    if (em && em.c2 >= rect.c1 + 1) continue;
    if (em && em.r1 !== rr) continue;
    n = mergeCells(n, {
      r1: em ? em.r1 : rr,
      c1: em ? em.c1 : rect.c1,
      r2: em ? em.r2 : rr,
      c2: rect.c1 + 1
    });
  }
  if (rect.r2 > rect.r1) {
    n = mergeCells(n, { r1: rect.r1, c1: rect.c1 + 1, r2: rect.r2, c2: rect.c1 + 1 });
  }
  return n;
}
function splitCellRows(t2, r, c) {
  const m = mergeAt(t2, r, c);
  const rect = m ? { ...m } : { r1: r, c1: c, r2: r, c2: c };
  if (hasTotal(t2) && rect.r2 === rowCount(t2) - 1) return t2;
  const spanR = rect.r2 - rect.r1 + 1;
  if (spanR > 1) {
    const topEnd = rect.r1 + Math.floor(spanR / 2) - 1;
    let n = unmergeAt(t2, rect.r1, rect.c1);
    if (topEnd > rect.r1 || rect.c2 > rect.c1) {
      n = mergeCells(n, { r1: rect.r1, c1: rect.c1, r2: topEnd, c2: rect.c2 });
    }
    if (rect.r2 > topEnd + 1 || rect.c2 > rect.c1) {
      n = mergeCells(n, { r1: topEnd + 1, c1: rect.c1, r2: rect.r2, c2: rect.c2 });
    }
    return n;
  }
  let n;
  const at = rect.r1 + 1;
  const h = headRows(t2);
  if (rect.r1 < h) {
    n = cloneTable(t2);
    n.cells.splice(at, 0, Array.from({ length: colCount(t2) }, () => ""));
    remapCells(n.meta, (rr, cc) => [rr >= at ? rr + 1 : rr, cc]);
    remapRows(n.meta, (rr) => rr >= at ? rr + 1 : rr);
    remapMerges(n.meta, (rr) => rr >= at ? rr + 1 : rr, (cc) => cc, true);
    withHead(n, h + 1);
  } else {
    n = insertRow(t2, at);
  }
  const cols = colCount(n);
  for (let cc = 0; cc < cols; cc++) {
    if (cc >= rect.c1 && cc <= rect.c2) continue;
    const em = mergeAt(n, rect.r1, cc);
    if (em && em.r2 >= at) continue;
    if (em && em.c1 !== cc) continue;
    n = mergeCells(n, {
      r1: em ? em.r1 : rect.r1,
      c1: em ? em.c1 : cc,
      r2: at,
      c2: em ? em.c2 : cc
    });
  }
  if (rect.c2 > rect.c1) {
    n = mergeCells(n, { r1: at, c1: rect.c1, r2: at, c2: rect.c2 });
  }
  return n;
}''',
    ),
    # 4. TABLE_COMMANDS entries
    (
        'TABLE_COMMANDS entries',
        '''  "merge-cells",
  "unmerge-cells",''',
        '''  "merge-cells",
  "unmerge-cells",
  "split-cell-cols",
  "split-cell-rows",''',
    ),
    # 5. runAction cases
    (
        'runAction split-cell-cols / split-cell-rows',
        '''      case "unmerge-cells":
        if (!mergeAt(tb, p.r, p.c)) return false;
        this.apply(unmergeAt(tb, p.r, p.c), p);
        return true;''',
        '''      case "unmerge-cells":
        if (!mergeAt(tb, p.r, p.c)) return false;
        this.apply(unmergeAt(tb, p.r, p.c), p);
        return true;
      case "split-cell-cols": {
        if (this.isMulti()) return false;
        const sm = mergeAt(tb, p.r, p.c);
        this.apply(splitCellCols(tb, p.r, p.c), { r: sm ? sm.r1 : p.r, c: sm ? sm.c1 : p.c });
        return true;
      }
      case "split-cell-rows": {
        if (this.isMulti()) return false;
        const sm = mergeAt(tb, p.r, p.c);
        if (hasTotal(tb) && (sm ? sm.r2 : p.r) === rowCount(tb) - 1) return false;
        this.apply(splitCellRows(tb, p.r, p.c), { r: sm ? sm.r1 : p.r, c: sm ? sm.c1 : p.c });
        return true;
      }''',
    ),
    # 6. cellMenu right-click items
    (
        'cellMenu split items',
        '''    if (merged) mergeItems.push({ title: t("unmergeCells"), icon: "split", run: () => this.apply(unmergeAt(tb, p.r, p.c), { r: merged.r1, c: merged.c1 }) });''',
        '''    if (merged) mergeItems.push({ title: t("unmergeCells"), icon: "split", run: () => this.apply(unmergeAt(tb, p.r, p.c), { r: merged.r1, c: merged.c1 }) });
    if (!multi && !this.host.readonly) {
      const anchorPos = { r: merged ? merged.r1 : p.r, c: merged ? merged.c1 : p.c };
      mergeItems.push({ title: t("splitCellCols"), icon: "columns-2", run: () => this.apply(splitCellCols(tb, p.r, p.c), anchorPos) });
      mergeItems.push({ title: t("splitCellRows"), icon: "rows-2", disabled: hasTotal(tb) && (merged ? merged.r2 : p.r) === rowCount(tb) - 1, run: () => this.apply(splitCellRows(tb, p.r, p.c), anchorPos) });
    }''',
    ),
    # 7. Feature 4: edit-mode right-click commit fallthrough when no text selected
    (
        'edit-mode contextmenu guard',
        '''    this.on(this.tableEl, "contextmenu", (ev) => {
      if (this.editing && this.input.contains(ev.target)) {
        if (this.host.readonly || ev.pointerType === "touch" || this.touched) return;
        ev.preventDefault();
        ev.stopPropagation();
        this.openMenu(this.editMenu(), ev.clientX, ev.clientY);
        this.popover?.addEventListener("mousedown", (e) => e.preventDefault());
        return;
      }
      const cell = ev.target.closest(".ggt-cell");''',
        '''    this.on(this.tableEl, "contextmenu", (ev) => {
      let editingCell = null;
      if (this.editing && this.input.contains(ev.target)) {
        if (this.host.readonly || ev.pointerType === "touch" || this.touched) return;
        if (this.input.selectionStart !== this.input.selectionEnd) {
          ev.preventDefault();
          ev.stopPropagation();
          this.openMenu(this.editMenu(), ev.clientX, ev.clientY);
          this.popover?.addEventListener("mousedown", (e) => e.preventDefault());
          return;
        }
        editingCell = ev.target.closest(".ggt-cell") || (this.sel ? this.cellEl(this.sel) : null);
        this.commit();
      }
      const cell = editingCell || ev.target.closest(".ggt-cell");''',
    ),
]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if not (args.check or args.dry_run or args.apply):
        parser.error("Specify --check, --dry-run, or --apply")

    text = TARGET.read_text(encoding="utf-8")
    new_text = text
    changed = False

    if MARKER in new_text:
        print("[SKIP] Already patched with GGT_CUSTOM_EXTRAS_PATCH_V1.")
    else:
        for name, old, new in PATCHES:
            cnt = new_text.count(old)
            if cnt != 1:
                print(f"[ERROR] Anchor '{name}' matched {cnt} times (expected 1).", file=sys.stderr)
                return 1
            new_text = new_text.replace(old, new, 1)
        changed = True

    color_old = 'var FORMAT_TEXT_COLORS = ["#e03e3e", "#2f80ed", "#27ae60"];'
    color_new = 'var FORMAT_TEXT_COLORS = ["#C2185B", "#7C3AED", "#1D63DC", "#0E7490", "#0F766E"];'
    if color_new in new_text:
        print("[SKIP] FORMAT_TEXT_COLORS already synced to Nord palette.")
    elif new_text.count(color_old) == 1:
        new_text = new_text.replace(color_old, color_new, 1)
        changed = True
    else:
        print("[ERROR] FORMAT_TEXT_COLORS anchor not found uniquely.", file=sys.stderr)
        return 1

    # Feature 6: fit:1 mode 40px min column width & respect saved widthOf(tb, i) in fitCols()
    min_fit_old = "var MIN_FIT_COL = 56;"
    min_fit_new = "var MIN_FIT_COL = 40; /* GGT_FIT_MIN_40_PATCH */"
    if min_fit_new in new_text:
        print("[SKIP] MIN_FIT_COL already patched to 40.")
    elif new_text.count(min_fit_old) == 1:
        new_text = new_text.replace(min_fit_old, min_fit_new, 1)
        changed = True
    else:
        print("[ERROR] MIN_FIT_COL anchor not found uniquely.", file=sys.stderr)
        return 1

    fit_ws_old = "    const ws = cols.map((_c, i) => (all[i]?.width ?? 0) / k);"
    fit_ws_new = "    const ws = cols.map((_c, i) => { if (hid.has(i)) return 0; const mw = widthOf(tb, i); return mw ? mw : (all[i]?.width ?? 0) / k; });"
    if fit_ws_new in new_text:
        print("[SKIP] fitCols() saved-width priority already patched.")
    elif new_text.count(fit_ws_old) == 1:
        new_text = new_text.replace(fit_ws_old, fit_ws_new, 1)
        changed = True
    else:
        print("[ERROR] fitCols() ws anchor not found uniquely.", file=sys.stderr)
        return 1

    if not changed:
        return 0

    if args.check:
        print("[PENDING] gogoga-table-extras has unapplied hunks.")
        return 1

    if args.dry_run:
        print(f"[DRY-RUN OK] Ready to patch. Size: {len(text):,} -> {len(new_text):,} chars ({len(new_text)-len(text):+,})")
        return 0

    TARGET.write_text(new_text, encoding="utf-8")
    print(f"[APPLIED] Patched {TARGET.name}. Size: {len(text):,} -> {len(new_text):,} chars ({len(new_text)-len(text):+,})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
