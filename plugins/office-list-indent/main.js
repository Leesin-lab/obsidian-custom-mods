const { Plugin, MarkdownView } = require('obsidian');
const { Annotation, Prec, StateField } = require('@codemirror/state');
const { EditorView, keymap } = require('@codemirror/view');

const OFFICE_LIST_SYNC = Annotation.define();
const LIST_LINE_RE = /^(\t*)([-*+]|(\d+)\.)(\s+)(.*)$/;
const TASK_BODY_RE = /^\[[ xX]\](?:\s|$)/;
const EMPTY_LIST_LINE_RE = /^(\t+)([-*+]|\d+\.)\s+$/;
const FENCE_RE = /^(\s*)(`{3,}|~{3,})/;

function parseListLine(text) {
  const m = LIST_LINE_RE.exec(text);
  if (!m) return null;
  const tabs = m[1];
  const markerStr = m[2];
  const numStr = m[3];
  const space = m[4];
  const body = m[5];
  if (TASK_BODY_RE.test(body)) return null;
  return {
    indent: tabs.length,
    indentStr: tabs,
    kind: numStr ? 'ol' : 'ul',
    num: numStr ? parseInt(numStr, 10) : null,
    marker: markerStr,
    markerStart: tabs.length,
    markerEnd: tabs.length + markerStr.length,
    spaceLen: space.length,
    body,
  };
}

function parseAnyListLine(text) {
  const m = LIST_LINE_RE.exec(text);
  if (!m) return null;
  const tabs = m[1];
  const markerStr = m[2];
  const numStr = m[3];
  const body = m[5];
  const isTask = TASK_BODY_RE.test(body);
  return {
    indent: tabs.length,
    kind: isTask ? 'task' : (numStr ? 'ol' : 'ul'),
    isTask,
    parsed: isTask ? null : {
      indent: tabs.length,
      indentStr: tabs,
      kind: numStr ? 'ol' : 'ul',
      num: numStr ? parseInt(numStr, 10) : null,
      marker: markerStr,
      markerStart: tabs.length,
      markerEnd: tabs.length + markerStr.length,
      spaceLen: m[4].length,
      body,
    },
  };
}

function isModalOrSuggestOpen() {
  return !!document.querySelector('.suggestion-container, .prompt, .modal-container');
}

function buildNonListIndex(doc) {
  let fmEnd = 0;
  if (doc.lines > 0 && doc.line(1).text.trim() === '---') {
    fmEnd = -1;
    const maxScan = Math.min(doc.lines, 200);
    for (let i = 2; i <= maxScan; i++) {
      const t = doc.line(i).text.trim();
      if (t === '---' || t === '...') {
        fmEnd = i;
        break;
      }
    }
  }
  const fenceLines = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  for (let i = 1; i <= doc.lines; i++) {
    const m = FENCE_RE.exec(doc.line(i).text);
    if (!m) continue;
    const marker = m[2];
    if (!inFence) {
      inFence = true;
      fenceChar = marker[0];
      fenceLen = marker.length;
      fenceLines.push(i);
    } else if (marker[0] === fenceChar && marker.length >= fenceLen) {
      inFence = false;
      fenceChar = '';
      fenceLen = 0;
      fenceLines.push(i);
    }
  }
  return { fmEnd, fenceLines };
}

const nonListIndexField = StateField.define({
  create(state) {
    return buildNonListIndex(state.doc);
  },
  update(val, tr) {
    if (!tr.docChanged) return val;
    let mustRebuild = false;
    tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
      if (mustRebuild) return;
      const startLineA = tr.startState.doc.lineAt(fromA).number;
      if (startLineA <= Math.max(1, val.fmEnd) || val.fmEnd === -1) {
        mustRebuild = true;
        return;
      }
      const insText = inserted.toString();
      if (insText.includes('```') || insText.includes('~~~') || insText.includes('\n')) {
        mustRebuild = true;
        return;
      }
      const endLineA = tr.startState.doc.lineAt(Math.min(toA, tr.startState.doc.length)).number;
      for (const fl of val.fenceLines) {
        if (fl >= startLineA && fl <= endLineA) {
          mustRebuild = true;
          return;
        }
      }
    });
    return mustRebuild ? buildNonListIndex(tr.state.doc) : val;
  },
});

function isInNonListContext(doc, lineNo, state = null) {
  if (lineNo < 1 || lineNo > doc.lines) return true;
  if (state) {
    const idx = state.field(nonListIndexField, false);
    if (idx) {
      if (idx.fmEnd === -1 || (idx.fmEnd > 0 && lineNo <= idx.fmEnd)) return true;
      let inside = false;
      const arr = idx.fenceLines;
      for (let i = 0; i < arr.length; i++) {
        if (arr[i] > lineNo) break;
        inside = !inside;
      }
      return inside;
    }
  }
  // Fallback when called outside CM6 state
  const idx = buildNonListIndex(doc);
  if (idx.fmEnd === -1 || (idx.fmEnd > 0 && lineNo <= idx.fmEnd)) return true;
  let inside = false;
  for (let i = 0; i < idx.fenceLines.length; i++) {
    if (idx.fenceLines[i] > lineNo) break;
    inside = !inside;
  }
  return inside;
}

function getListBlockRange(doc, startLineNo, endLineNo) {
  let first = startLineNo;
  let last = endLineNo;
  while (first > 1) {
    const text = doc.line(first - 1).text;
    if (!parseAnyListLine(text)) break;
    first--;
  }
  while (last < doc.lines) {
    const text = doc.line(last + 1).text;
    if (!parseAnyListLine(text)) break;
    last++;
  }
  return { first, last };
}

function findTargetLevelKind(lines, idx, targetIndent) {
  // Scan upward within the same parent scope
  for (let i = idx - 1; i >= 0; i--) {
    const item = lines[i];
    if (item.indent < targetIndent) break;
    if (item.indent === targetIndent && item.parsed) {
      return item.parsed.kind;
    }
  }
  // If no preceding sibling, scan downward within the same parent scope
  for (let i = idx + 1; i < lines.length; i++) {
    const item = lines[i];
    if (item.indent < targetIndent) break;
    if (item.indent === targetIndent && item.parsed) {
      return item.parsed.kind;
    }
  }
  return null;
}

function buildBlockLines(doc, first, last) {
  const out = [];
  for (let lineNo = first; lineNo <= last; lineNo++) {
    const line = doc.line(lineNo);
    const info = parseAnyListLine(line.text);
    if (!info) continue;
    out.push({
      lineNo,
      from: line.from,
      to: line.to,
      origText: line.text,
      indent: info.indent,
      kind: info.kind,
      isTask: info.isTask,
      parsed: info.parsed,
      text: line.text,
    });
  }
  return out;
}

function computeRenumberAndDiff(blockLines) {
  const olCounters = new Map();
  const changes = [];
  for (const item of blockLines) {
    for (const depth of Array.from(olCounters.keys())) {
      if (depth > item.indent) olCounters.delete(depth);
    }
    if (item.isTask || !item.parsed) {
      olCounters.delete(item.indent);
      continue;
    }
    let marker = '-';
    if (item.parsed.kind === 'ul') {
      olCounters.delete(item.indent);
      // Preserve user's original bullet char if not switched
      marker = item.parsed.marker === '*' || item.parsed.marker === '+' || item.parsed.marker === '-'
        ? item.parsed.marker
        : '-';
    } else {
      const next = (olCounters.get(item.indent) || 0) + 1;
      olCounters.set(item.indent, next);
      marker = `${next}.`;
    }
    const desiredText = `${'\t'.repeat(item.indent)}${marker} ${item.parsed.body}`;
    item.text = desiredText;
    if (desiredText !== item.origText) {
      changes.push({
        from: item.from,
        to: item.to,
        insert: desiredText,
        lineNo: item.lineNo,
        origText: item.origText,
        newText: desiredText,
        origPrefixLen: item.origText.length - parseListLine(item.origText).body.length,
        newPrefixLen: desiredText.length - item.parsed.body.length,
      });
    }
  }
  return changes;
}

function mapOffsetForLineChange(pos, lineFrom, origPrefixLen, newPrefixLen, newTextLen) {
  const rel = pos - lineFrom;
  if (rel >= origPrefixLen) {
    return lineFrom + newPrefixLen + (rel - origPrefixLen);
  }
  return lineFrom + Math.min(newPrefixLen, newTextLen);
}

function mapSelectionAcrossChanges(selection, changes) {
  if (!changes.length) return selection;
  const byLine = new Map();
  for (const c of changes) byLine.set(c.lineNo, c);

  const mapPos = (pos, lineFromMap) => {
    let delta = 0;
    for (const c of changes) {
      if (pos >= c.from && pos <= c.to) {
        const mapped = mapOffsetForLineChange(
          pos,
          c.from,
          c.origPrefixLen,
          c.newPrefixLen,
          c.newText.length
        );
        return mapped + delta;
      }
      if (c.to < pos) {
        delta += c.insert.length - (c.to - c.from);
      }
    }
    return pos + delta;
  };

  return {
    anchor: mapPos(selection.main.anchor),
    head: mapPos(selection.main.head),
  };
}

function applyIndentDelta(view, delta) {
  if (isModalOrSuggestOpen()) return false;
  const state = view.state;
  const doc = state.doc;
  const range = state.selection.main;
  const startLineNo = doc.lineAt(range.from).number;
  const endLineNo = doc.lineAt(range.to > range.from ? range.to - 1 : range.to).number;

  if (isInNonListContext(doc, startLineNo, state)) return false;

  // Require at least one valid non-task list line in selection
  let hasTarget = false;
  const targetLineNos = new Set();
  for (let ln = startLineNo; ln <= endLineNo; ln++) {
    const p = parseListLine(doc.line(ln).text);
    if (!p) continue;
    if (delta < 0 && p.indent < 1) continue;
    hasTarget = true;
    targetLineNos.add(ln);
  }
  if (!hasTarget) return false;

  const { first, last } = getListBlockRange(doc, startLineNo, endLineNo);
  const blockLines = buildBlockLines(doc, first, last);

  // First apply indent delta to all targeted lines in virtual array
  for (const item of blockLines) {
    if (!targetLineNos.has(item.lineNo) || !item.parsed) continue;
    item.indent = Math.max(0, item.indent + delta);
    item.parsed.indent = item.indent;
  }

  // Then match each moved line's kind against siblings at its new indent level
  for (let idx = 0; idx < blockLines.length; idx++) {
    const item = blockLines[idx];
    if (!targetLineNos.has(item.lineNo) || !item.parsed) continue;
    const matched = findTargetLevelKind(blockLines, idx, item.indent);
    if (matched) {
      item.kind = matched;
      item.parsed.kind = matched;
      if (matched === 'ul' && item.parsed.marker !== '*' && item.parsed.marker !== '+') {
        item.parsed.marker = '-';
      }
    }
  }

  const changes = computeRenumberAndDiff(blockLines);
  if (!changes.length) return true;

  const nextSel = mapSelectionAcrossChanges(state.selection, changes);
  view.dispatch({
    changes: changes.map((c) => ({ from: c.from, to: c.to, insert: c.insert })),
    selection: nextSel,
    annotations: OFFICE_LIST_SYNC.of(true),
  });
  return true;
}

function handleBackspaceOutdent(view) {
  if (isModalOrSuggestOpen()) return false;
  const state = view.state;
  const range = state.selection.main;
  if (!range.empty) return false;
  const line = state.doc.lineAt(range.from);
  if (range.from !== line.to) return false;
  if (!EMPTY_LIST_LINE_RE.test(line.text)) return false;
  return applyIndentDelta(view, -1);
}

function buildUpdateListener() {
  return EditorView.updateListener.of((update) => {
    if (!update.docChanged) return;
    for (const tr of update.transactions) {
      if (tr.annotation(OFFICE_LIST_SYNC)) return;
      if (tr.isUserEvent('undo') || tr.isUserEvent('redo')) return;
    }

    const touchedLineNos = new Set();
    const indentChangedLines = new Set();
    const oldDoc = update.startState.doc;
    const newDoc = update.state.doc;

    let tooMany = false;
    update.changes.iterChanges((fromA, toA, fromB, toB) => {
      if (tooMany) return;
      const startB = newDoc.lineAt(fromB).number;
      const endB = newDoc.lineAt(Math.min(toB, newDoc.length)).number;
      for (let ln = startB; ln <= endB; ln++) {
        touchedLineNos.add(ln);
        if (touchedLineNos.size > 50) {
          tooMany = true;
          return;
        }
      }
      // Detect toolbar / command indent-outdent on a single line (body unchanged, tabs changed)
      if (startB === endB && fromA <= oldDoc.length) {
        const startA = oldDoc.lineAt(fromA).number;
        const endA = oldDoc.lineAt(Math.min(toA, oldDoc.length)).number;
        if (startA === endA) {
          const oldP = parseListLine(oldDoc.line(startA).text);
          const newP = parseListLine(newDoc.line(startB).text);
          if (oldP && newP && oldP.body === newP.body && oldP.indent !== newP.indent) {
            indentChangedLines.add(startB);
          }
        }
      }
    });
    if (tooMany || !touchedLineNos.size) return;

    // Collect only valid non-task list lines outside code/YAML
    const validTouched = [];
    for (const ln of touchedLineNos) {
      if (ln < 1 || ln > newDoc.lines) continue;
      if (isInNonListContext(newDoc, ln, update.state)) continue;
      if (parseListLine(newDoc.line(ln).text)) validTouched.push(ln);
    }
    if (!validTouched.length) return;

    // Group touched lines into contiguous list blocks
    const minLn = Math.min(...validTouched);
    const maxLn = Math.max(...validTouched);
    const { first, last } = getListBlockRange(newDoc, minLn, maxLn);
    const blockLines = buildBlockLines(newDoc, first, last);

    // If indent/outdent happened via toolbar button or core command, match sibling list type
    for (let idx = 0; idx < blockLines.length; idx++) {
      const item = blockLines[idx];
      if (!indentChangedLines.has(item.lineNo) || !item.parsed) continue;
      const matched = findTargetLevelKind(blockLines, idx, item.indent);
      if (matched) {
        item.kind = matched;
        item.parsed.kind = matched;
        if (matched === 'ul' && item.parsed.marker !== '*' && item.parsed.marker !== '+') {
          item.parsed.marker = '-';
        }
      }
    }

    const changes = computeRenumberAndDiff(blockLines);
    if (!changes.length) return;

    const view = update.view;
    queueMicrotask(() => {
      if (!view.dom.isConnected) return;
      // Re-verify document hasn't diverged before dispatching
      if (view.state.doc !== newDoc) return;
      const nextSel = mapSelectionAcrossChanges(view.state.selection, changes);
      view.dispatch({
        changes: changes.map((c) => ({ from: c.from, to: c.to, insert: c.insert })),
        selection: nextSel,
        annotations: OFFICE_LIST_SYNC.of(true),
      });
    });
  });
}

function buildExtension() {
  return [
    nonListIndexField,
    Prec.high(
      keymap.of([
        { key: 'Tab', run: (view) => applyIndentDelta(view, 1) },
        { key: 'Shift-Tab', run: (view) => applyIndentDelta(view, -1) },
        { key: 'Backspace', run: (view) => handleBackspaceOutdent(view) },
      ])
    ),
    buildUpdateListener(),
  ];
}

function applyListKindToggle(view, targetKind) {
  if (isModalOrSuggestOpen()) return false;
  const state = view.state;
  const doc = state.doc;
  const range = state.selection.main;
  const startLineNo = doc.lineAt(range.from).number;
  const endLineNo = doc.lineAt(range.to > range.from ? range.to - 1 : range.to).number;

  if (isInNonListContext(doc, startLineNo, state)) return false;

  const isMulti = endLineNo > startLineNo;
  const toggleLineRe = /^(\t*)((?:>\s*)*)(?:([-*+]|(\d+)\.)(\s+))?(.*)$/;
  const parsedTargets = [];
  for (let ln = startLineNo; ln <= endLineNo; ln++) {
    const line = doc.line(ln);
    const m = toggleLineRe.exec(line.text);
    const tabs = m ? m[1] : '';
    const bq = m ? m[2] : '';
    const marker = m ? (m[3] || '') : '';
    const numStr = m ? (m[4] || '') : '';
    const body = m ? m[6] : line.text;
    const isTask = TASK_BODY_RE.test(body);
    if (isTask) continue;
    const curKind = !marker ? 'none' : (numStr ? 'ol' : 'ul');
    parsedTargets.push({
      lineNo: ln,
      from: line.from,
      to: line.to,
      origText: line.text,
      tabs,
      bq,
      curKind,
      body,
      blank: line.text.trim().length === 0,
    });
  }
  if (!parsedTargets.length) return false;

  const sampleItems = isMulti ? parsedTargets.filter((x) => !x.blank) : parsedTargets;
  if (!sampleItems.length) return false;
  const allAlreadyTarget = sampleItems.every((x) => x.curKind === targetKind);
  const nextKind = allAlreadyTarget ? 'none' : targetKind;

  // Build updated lines map
  const lineOverrides = new Map();
  let olCounter = 1;
  for (const item of parsedTargets) {
    if (isMulti && item.blank) continue;
    let newText;
    if (nextKind === 'none') {
      newText = `${item.tabs}${item.bq}${item.body}`;
      olCounter = 1;
    } else if (nextKind === 'ul') {
      newText = `${item.tabs}${item.bq}- ${item.body}`;
      olCounter = 1;
    } else {
      newText = `${item.tabs}${item.bq}${olCounter++}. ${item.body}`;
    }
    lineOverrides.set(item.lineNo, { item, newText });
  }

  // If pure plain lines (no blockquotes) are toggled to 'ol', also renumber surrounding contiguous ordered list block
  const hasBlockquote = parsedTargets.some((x) => x.bq.length > 0);
  const rawChanges = [];
  if (!hasBlockquote) {
    const { first, last } = getListBlockRange(
      {
        lines: doc.lines,
        line: (n) => {
          const ov = lineOverrides.get(n);
          return ov ? { text: ov.newText } : doc.line(n);
        },
      },
      startLineNo,
      endLineNo
    );
    const olCounters = new Map();
    for (let ln = first; ln <= last; ln++) {
      const origLine = doc.line(ln);
      const ov = lineOverrides.get(ln);
      const baseText = ov ? ov.newText : origLine.text;
      const info = parseAnyListLine(baseText);
      let finalText = baseText;
      if (info && !info.isTask && info.parsed) {
        for (const d of Array.from(olCounters.keys())) {
          if (d > info.indent) olCounters.delete(d);
        }
        if (info.parsed.kind === 'ol') {
          const nextNum = (olCounters.get(info.indent) || 0) + 1;
          olCounters.set(info.indent, nextNum);
          finalText = `${'\t'.repeat(info.indent)}${nextNum}. ${info.parsed.body}`;
        } else {
          olCounters.delete(info.indent);
        }
      } else if (!info) {
        olCounters.clear();
      }
      if (finalText !== origLine.text) {
        rawChanges.push({ from: origLine.from, to: origLine.to, insert: finalText });
      }
    }
  } else {
    for (const { item, newText } of lineOverrides.values()) {
      if (newText !== item.origText) {
        rawChanges.push({ from: item.from, to: item.to, insert: newText });
      }
    }
  }

  if (!rawChanges.length) return true;

  // Compute selection carefully: keep caret on same body text for single line, keep block selected for multi-line
  let nextSel;
  if (!isMulti) {
    const only = rawChanges.find((c) => c.from === doc.line(startLineNo).from);
    if (only) {
      const oldLine = doc.line(startLineNo);
      const delta = only.insert.length - oldLine.text.length;
      const caret = Math.max(oldLine.from, Math.min(oldLine.from + only.insert.length, range.from + delta));
      nextSel = { anchor: caret, head: caret };
    } else {
      nextSel = { anchor: range.from, head: range.to };
    }
  } else {
    let shiftStart = 0;
    let totalShift = 0;
    const firstFrom = doc.line(startLineNo).from;
    const lastTo = doc.line(endLineNo).to;
    for (const c of rawChanges) {
      const diff = c.insert.length - (c.to - c.from);
      if (c.to < firstFrom) shiftStart += diff;
      if (c.from <= lastTo) totalShift += diff;
    }
    nextSel = {
      anchor: firstFrom + shiftStart,
      head: lastTo + totalShift,
    };
  }

  view.dispatch({
    changes: rawChanges,
    selection: nextSel,
    annotations: OFFICE_LIST_SYNC.of(true),
  });
  return true;
}

class OfficeListIndentPlugin extends Plugin {
  async onload() {
    this.registerEditorExtension(buildExtension());
    // OneNote-style shortcuts: Cmd + . (incl. Chinese IME Cmd + 。) -> bullet list; Cmd + 1 -> ordered list
    this.registerDomEvent(
      window,
      'keydown',
      (ev) => {
        const mod = ev.metaKey || ev.ctrlKey;
        if (!mod || ev.altKey || ev.shiftKey) return;
        const isBulletKey = ev.code === 'Period' || ev.key === '.' || ev.key === '。';
        const isNumKey = ev.code === 'Digit1' || ev.key === '1';
        if (!isBulletKey && !isNumKey) return;
        if (isModalOrSuggestOpen()) return;
        const target = ev.target;
        // Let gogoga-table and gogoga-mindmap handle their own inline editing shortcuts
        if (target instanceof Element && target.closest('.ggt-cell, .ggt-input, .ggt-input-cm, .gg-mm-root, .mm-has-editor')) return;
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view || view.getMode?.() !== 'source') return;
        const cm = view.editor?.cm;
        if (!cm || !cm.contentDOM) return;
        if (!(target instanceof Node) || !cm.contentDOM.contains(target)) return;
        const handled = applyListKindToggle(cm, isBulletKey ? 'ul' : 'ol');
        if (handled) {
          ev.preventDefault();
          ev.stopPropagation();
        }
      },
      { capture: true }
    );
    // Exposed for automated unit testing without mutating user notes
    this._testAPI = {
      parseListLine,
      findTargetLevelKind,
      buildExtension,
      applyIndentDelta,
      handleBackspaceOutdent,
      applyListKindToggle,
      OFFICE_LIST_SYNC,
    };
  }
}

module.exports = OfficeListIndentPlugin;
