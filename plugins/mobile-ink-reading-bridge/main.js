'use strict';

const obsidian = require('obsidian');

function parseFontStyleAttr(attrText) {
  const parts = [];
  const raw = String(attrText || '');
  const colorMatch = raw.match(/\bcolor\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>"']+))/i);
  const colorVal = colorMatch ? (colorMatch[1] || colorMatch[2] || colorMatch[3] || '').trim() : '';
  if (colorVal && /^[#a-zA-Z0-9(),.%\s-]+$/.test(colorVal)) {
    parts.push('color: ' + colorVal);
  }
  const styleMatch = raw.match(/\bstyle\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
  const styleVal = styleMatch ? (styleMatch[1] || styleMatch[2] || '').trim() : '';
  if (styleVal) {
    parts.push(styleVal.replace(/;+\s*$/, ''));
  }
  return parts.join('; ');
}

function parseLineInlineTagPairs(lineText, lineFrom = 0) {
  const pairs = [];
  const stack = [];
  const orphanCloses = [];
  if (!lineText || lineText.indexOf('<') === -1 || !/<\/?(?:font|u)\b/i.test(lineText)) {
    return { pairs, unclosedOpens: stack, orphanCloses };
  }
  const tagRe = /(`+)|<font\b([^>\n]*)>|<\/font>|<u(?:\s[^>\n]*)?>|<\/u>/gi;
  let inCodeTicks = '';
  let m;
  while ((m = tagRe.exec(lineText)) !== null) {
    const full = m[0];
    if (m[1]) {
      if (!inCodeTicks) inCodeTicks = m[1];
      else if (m[1] === inCodeTicks) inCodeTicks = '';
      continue;
    }
    if (inCodeTicks) continue;
    const absFrom = lineFrom + m.index;
    const absTo = absFrom + full.length;
    const lower = full.toLowerCase();
    if (lower.startsWith('<font')) {
      stack.push({ type: 'font', openTag: full, closeTag: '</font>', from: absFrom, to: absTo, style: parseFontStyleAttr(m[2]) });
    } else if (lower === '</font>') {
      let matched = false;
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].type === 'font') {
          const open = stack.splice(k, 1)[0];
          pairs.push({
            type: 'font',
            openTag: open.openTag,
            closeTag: '</font>',
            openFrom: open.from,
            openTo: open.to,
            closeFrom: absFrom,
            closeTo: absTo,
            style: open.style,
          });
          matched = true;
          break;
        }
      }
      if (!matched) orphanCloses.push({ type: 'font', closeTag: full, from: absFrom, to: absTo });
    } else if (lower.startsWith('<u')) {
      stack.push({ type: 'u', openTag: full, closeTag: '</u>', from: absFrom, to: absTo, style: '' });
    } else if (lower === '</u>') {
      let matched = false;
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].type === 'u') {
          const open = stack.splice(k, 1)[0];
          pairs.push({
            type: 'u',
            openTag: open.openTag,
            closeTag: '</u>',
            openFrom: open.from,
            openTo: open.to,
            closeFrom: absFrom,
            closeTo: absTo,
            style: '',
          });
          matched = true;
          break;
        }
      }
      if (!matched) orphanCloses.push({ type: 'u', closeTag: full, from: absFrom, to: absTo });
    }
  }
  pairs.sort((a, b) => a.openFrom - b.openFrom);
  return {
    pairs,
    unclosedOpens: stack.map((x) => ({ type: x.type, openTag: x.openTag, closeTag: x.closeTag, from: x.from, to: x.to })),
    orphanCloses,
  };
}

function prevCharStart(text, idx) {
  if (idx <= 0) return 0;
  let i = idx - 1;
  if (i > 0) {
    const lo = text.charCodeAt(i);
    const hi = text.charCodeAt(i - 1);
    if (lo >= 0xDC00 && lo <= 0xDFFF && hi >= 0xD800 && hi <= 0xDBFF) {
      i -= 1;
    }
  }
  return i;
}

function nextCharEnd(text, idx) {
  if (idx >= text.length) return text.length;
  let i = idx + 1;
  if (i < text.length) {
    const hi = text.charCodeAt(idx);
    const lo = text.charCodeAt(i);
    if (hi >= 0xD800 && hi <= 0xDBFF && lo >= 0xDC00 && lo <= 0xDFFF) {
      i += 1;
    }
  }
  return i;
}

function stripEmptyInlineTagsInLine(text) {
  if (!text || text.indexOf('<') === -1 || !/<\/?(?:font|u)\b/i.test(text)) return text;
  let cur = text;
  for (let pass = 0; pass < 8; pass++) {
    const parsed = parseLineInlineTagPairs(cur, 0);
    const emptyPairs = parsed.pairs.filter((p) => p.openTo === p.closeFrom);
    if (!emptyPairs.length) break;
    // Remove innermost empty pairs first
    const ranges = emptyPairs
      .map((p) => ({ from: p.openFrom, to: p.closeTo }))
      .sort((a, b) => b.from - a.from);
    let next = cur;
    let lastFrom = Infinity;
    for (const r of ranges) {
      if (r.to > lastFrom) continue;
      next = next.slice(0, r.from) + next.slice(r.to);
      lastFrom = r.from;
    }
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

function healLineInlineTagBalance(text) {
  if (!text || text.indexOf('<') === -1 || !/<\/?(?:font|u)\b/i.test(text)) return text;
  let cur = stripEmptyInlineTagsInLine(text);
  const parsed = parseLineInlineTagPairs(cur, 0);
  if (!parsed.orphanCloses.length && !parsed.unclosedOpens.length) return cur;

  const removals = [];
  for (const oc of parsed.orphanCloses) {
    removals.push({ from: oc.from, to: oc.to });
  }
  const closersToAppend = [];
  const opensAsc = [...parsed.unclosedOpens].sort((a, b) => a.from - b.from);
  for (let i = 0; i < opensAsc.length; i++) {
    const op = opensAsc[i];
    const after = cur.slice(op.to);
    if (!after.trim()) {
      removals.push({ from: op.from, to: op.to });
    } else {
      closersToAppend.push(op.closeTag);
    }
  }
  removals.sort((a, b) => b.from - a.from);
  let lastFrom = Infinity;
  for (const r of removals) {
    if (r.to > lastFrom) continue;
    cur = cur.slice(0, r.from) + cur.slice(r.to);
    lastFrom = r.from;
  }
  if (closersToAppend.length) {
    cur += closersToAppend.reverse().join('');
  }
  return stripEmptyInlineTagsInLine(cur);
}

function computeInlineTagGuardSpec({
  startDoc,
  newDoc,
  hunks,
  isUndoRedo,
  isLivePreviewMode,
  isLineInFence,
  isDeleteBackward,
  isDeleteForward,
}) {
  if (!isLivePreviewMode || isUndoRedo) return null;
  if (!Array.isArray(hunks) || hunks.length === 0 || hunks.length > 4) return null;
  let totalSpan = 0;
  for (const h of hunks) {
    totalSpan += Math.abs(h.toA - h.fromA) + (h.ins ? h.ins.length : 0);
    if (totalSpan > 4000) return null;
  }

  // Rule A: Single-hunk Enter / line split touching a line with balanced inline tags
  if (hunks.length === 1 && hunks[0].ins && hunks[0].ins.includes('\n')) {
    const h = hunks[0];
    const lineA = startDoc.lineAt(h.fromA);
    const endLineA = startDoc.lineAt(Math.min(h.toA, startDoc.length));
    if (lineA.number === endLineA.number && !isLineInFence(lineA.number)) {
      const parsed = parseLineInlineTagPairs(lineA.text, lineA.from);
      if (parsed.pairs.length > 0) {
        const enclosing = parsed.pairs.filter((p) => p.openTo <= h.fromA && h.fromA <= p.closeFrom);
        if (enclosing.length > 0) {
          // Subcase A1: pure caret Enter immediately before closing tag(s)
          if (h.fromA === h.toA && h.ins.startsWith('\n')) {
            let shifted = h.fromA;
            const remaining = [...enclosing];
            while (remaining.length > 0) {
              const inner = remaining[remaining.length - 1];
              if (inner.closeFrom === shifted) {
                shifted = inner.closeTo;
                remaining.pop();
              } else {
                break;
              }
            }
            if (shifted !== h.fromA && remaining.length === 0) {
              return {
                kind: 'shift-after-close',
                changes: [{ from: shifted, to: shifted, insert: h.ins }],
                selection: { anchor: shifted + h.ins.length, head: shifted + h.ins.length },
              };
            }
            if (shifted !== h.fromA && remaining.length > 0) {
              // Fall through to Subcase A2 starting from shifted position with only outer tags
              const nlIdx = h.ins.indexOf('\n');
              const beforeNl = h.ins.slice(0, nlIdx);
              const afterNl = h.ins.slice(nlIdx + 1);
              const pMatch = afterNl.match(/^([ \t]*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)|[ \t]*(?:>\s*)+|[ \t]*)/);
              const blockPrefix = pMatch ? pMatch[1] : '';
              const afterPrefix = afterNl.slice(blockPrefix.length);
              const closeSeq = remaining.slice().reverse().map((p) => p.closeTag).join('');
              const openSeq = remaining.map((p) => p.openTag).join('');
              const replacement = beforeNl + closeSeq + '\n' + blockPrefix + openSeq + afterPrefix;
              const caret = shifted + beforeNl.length + closeSeq.length + 1 + blockPrefix.length + openSeq.length + afterPrefix.length;
              return {
                kind: 'split-outer-tags',
                changes: [{ from: shifted, to: shifted, insert: replacement }],
                selection: { anchor: caret, head: caret },
              };
            }
          }

          // Subcase A2: Enter / split strictly inside active inline tag(s)
          const inner = enclosing[enclosing.length - 1];
          const nlIdx = h.ins.indexOf('\n');
          const beforeNl = h.ins.slice(0, nlIdx);
          const afterNl = h.ins.slice(nlIdx + 1);
          const pMatch = afterNl.match(/^([ \t]*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)|[ \t]*(?:>\s*)+|[ \t]*)/);
          const blockPrefix = pMatch ? pMatch[1] : '';
          const afterPrefix = afterNl.slice(blockPrefix.length);

          // If caret is at the very start of the innermost tag with empty beforeNl, shift BEFORE opening tag
          if (h.fromA === h.toA && beforeNl === '' && h.fromA === inner.openTo) {
            let shiftStart = inner.openFrom;
            for (let k = enclosing.length - 2; k >= 0; k--) {
              if (enclosing[k].openTo === shiftStart) {
                shiftStart = enclosing[k].openFrom;
              } else {
                break;
              }
            }
            const insertion = h.ins;
            return {
              kind: 'shift-before-open',
              changes: [{ from: shiftStart, to: shiftStart, insert: insertion }],
              selection: { anchor: shiftStart + insertion.length, head: shiftStart + insertion.length },
            };
          }

          // Only split tags whose closeFrom is >= h.toA
          const activeTags = enclosing.filter((p) => p.closeFrom >= h.toA);
          if (activeTags.length > 0) {
            const innerActive = activeTags[activeTags.length - 1];
            const rightInside = startDoc.sliceString(h.toA, innerActive.closeFrom);
            const hasRightText = (rightInside + afterPrefix).trim().length > 0;
            const closeSeq = activeTags.slice().reverse().map((p) => p.closeTag).join('');
            const openSeq = activeTags.map((p) => p.openTag).join('');

            if (hasRightText) {
              const replacement = beforeNl + closeSeq + '\n' + blockPrefix + openSeq + afterPrefix;
              const caret = h.fromA + beforeNl.length + closeSeq.length + 1 + blockPrefix.length + openSeq.length + afterPrefix.length;
              return {
                kind: 'split-inline-tags',
                changes: [{ from: h.fromA, to: h.toA, insert: replacement }],
                selection: { anchor: caret, head: caret },
              };
            } else {
              // Nothing non-whitespace remains before close tag(s): place newline after close tags
              const outerCloseEnd = activeTags[0].closeTo;
              const replacement = beforeNl + closeSeq + '\n' + blockPrefix + afterPrefix;
              const caret = h.fromA + replacement.length;
              return {
                kind: 'close-and-newline',
                changes: [{ from: h.fromA, to: outerCloseEnd, insert: replacement }],
                selection: { anchor: caret, head: caret },
              };
            }
          }
        }
      }
    }
  }

  // Rule B: Single-hunk atomic tag edge deletion (Backspace / Delete hitting hidden tag boundary)
  if (hunks.length === 1 && !hunks[0].ins && hunks[0].fromA < hunks[0].toA) {
    const h = hunks[0];
    const lineA = startDoc.lineAt(h.fromA);
    const endLineA = startDoc.lineAt(Math.min(h.toA, startDoc.length));
    if (lineA.number === endLineA.number && !isLineInFence(lineA.number)) {
      const parsed = parseLineInlineTagPairs(lineA.text, lineA.from);
      for (const p of parsed.pairs) {
        if (h.fromA === p.closeFrom && h.toA === p.closeTo) {
          if (isDeleteForward) {
            if (p.closeTo < lineA.to) {
              const nextEnd = lineA.from + nextCharEnd(lineA.text, p.closeTo - lineA.from);
              return {
                kind: 'forward-delete-after-close',
                changes: [{ from: p.closeTo, to: nextEnd, insert: '' }],
                selection: { anchor: p.closeFrom, head: p.closeFrom },
              };
            } else if (p.closeTo < startDoc.length) {
              return {
                kind: 'forward-delete-newline-after-close',
                changes: [{ from: p.closeTo, to: p.closeTo + 1, insert: '' }],
                selection: { anchor: p.closeFrom, head: p.closeFrom },
              };
            }
            return { kind: 'noop-at-eof', changes: [], selection: { anchor: p.closeFrom, head: p.closeFrom } };
          }
          // Default / Backspace hitting closing tag: delete last char INSIDE the tag
          if (p.openTo < p.closeFrom) {
            const chStart = lineA.from + prevCharStart(lineA.text, p.closeFrom - lineA.from);
            if (chStart === p.openTo) {
              return {
                kind: 'delete-last-char-remove-tag',
                changes: [{ from: p.openFrom, to: p.closeTo, insert: '' }],
                selection: { anchor: p.openFrom, head: p.openFrom },
              };
            }
            return {
              kind: 'backspace-inside-before-close',
              changes: [{ from: chStart, to: p.closeFrom, insert: '' }],
              selection: { anchor: chStart, head: chStart },
            };
          }
          return {
            kind: 'delete-empty-tag',
            changes: [{ from: p.openFrom, to: p.closeTo, insert: '' }],
            selection: { anchor: p.openFrom, head: p.openFrom },
          };
        }

        if (h.fromA === p.openFrom && h.toA === p.openTo) {
          if (isDeleteBackward) {
            if (p.openFrom > lineA.from) {
              const prevStart = lineA.from + prevCharStart(lineA.text, p.openFrom - lineA.from);
              const newCaret = prevStart + (p.openTo - p.openFrom);
              return {
                kind: 'backspace-before-open',
                changes: [{ from: prevStart, to: p.openFrom, insert: '' }],
                selection: { anchor: newCaret, head: newCaret },
              };
            } else if (p.openFrom > 0) {
              const newCaret = p.openFrom - 1 + (p.openTo - p.openFrom);
              return {
                kind: 'backspace-newline-before-open',
                changes: [{ from: p.openFrom - 1, to: p.openFrom, insert: '' }],
                selection: { anchor: newCaret, head: newCaret },
              };
            }
            return { kind: 'noop-at-bof', changes: [], selection: { anchor: p.openTo, head: p.openTo } };
          }
          // Default / Forward Delete hitting opening tag: delete first char INSIDE the tag
          if (p.openTo < p.closeFrom) {
            const chEnd = lineA.from + nextCharEnd(lineA.text, p.openTo - lineA.from);
            if (chEnd === p.closeFrom) {
              return {
                kind: 'forward-delete-last-char-remove-tag',
                changes: [{ from: p.openFrom, to: p.closeTo, insert: '' }],
                selection: { anchor: p.openFrom, head: p.openFrom },
              };
            }
            return {
              kind: 'forward-delete-inside-after-open',
              changes: [{ from: p.openTo, to: chEnd, insert: '' }],
              selection: { anchor: p.openTo, head: p.openTo },
            };
          }
          return {
            kind: 'delete-empty-tag',
            changes: [{ from: p.openFrom, to: p.closeTo, insert: '' }],
            selection: { anchor: p.openFrom, head: p.openFrom },
          };
        }
      }
    }
  }

  // Rule C: Universal post-edit line-level balance self-heal on touched lines
  const touchedLines = new Set();
  for (const h of hunks) {
    const ln1 = newDoc.lineAt(Math.min(h.fromB, newDoc.length)).number;
    const ln2 = newDoc.lineAt(Math.min(h.toB, newDoc.length)).number;
    for (let ln = ln1; ln <= ln2; ln++) {
      touchedLines.add(ln);
      if (touchedLines.size > 20) return null;
    }
  }
  const repairChanges = [];
  for (const ln of Array.from(touchedLines).sort((a, b) => a - b)) {
    if (ln < 1 || ln > newDoc.lines) continue;
    if (isLineInFence(ln)) continue;
    const line = newDoc.line(ln);
    if (line.text.indexOf('<') === -1 || !/<\/?(?:font|u)\b/i.test(line.text)) continue;
    const healed = healLineInlineTagBalance(line.text);
    if (healed !== line.text) {
      repairChanges.push({ from: line.from, to: line.to, insert: healed });
    }
  }
  if (repairChanges.length > 0) {
    return {
      kind: 'self-heal-lines',
      repairChanges,
    };
  }
  return null;
}

function buildLivePreviewHideStyleTagsExtension() {
  let cmView;
  try {
    cmView = require('@codemirror/view');
  } catch (_e) {
    return null;
  }
  const { ViewPlugin, Decoration, EditorView } = cmView || {};
  if (!ViewPlugin || !Decoration || !EditorView) return null;
  let StateField = null;
  let EditorState = null;
  let Annotation = null;
  try {
    const cmState = require('@codemirror/state');
    StateField = cmState?.StateField || null;
    EditorState = cmState?.EditorState || null;
    Annotation = cmState?.Annotation || null;
  } catch (_e) {}
  const INLINE_TAG_GUARD_ANNOTATION = Annotation ? Annotation.define() : null;

  const updateFenceState = (lineText, state) => {
    const trimmed = lineText.trimStart();
    if (!trimmed) return false;
    const ch = trimmed[0];
    if (ch !== '`' && ch !== '~') return false;
    const m = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
    if (!m) return false;
    const ticks = m[1];
    const rest = m[2];
    if (!state.char) {
      if (ch === '`' && rest.indexOf('`') !== -1) return false;
      state.char = ch;
      state.len = ticks.length;
      return true;
    }
    if (ch === state.char && ticks.length >= state.len && /^\s*$/.test(rest)) {
      state.char = '';
      state.len = 0;
      return true;
    }
    return false;
  };

  const computeFenceLines = (doc) => {
    const fenceLines = [];
    const st = { char: '', len: 0 };
    for (let ln = 1; ln <= doc.lines; ln++) {
      if (updateFenceState(doc.line(ln).text, st)) {
        fenceLines.push(ln);
      }
    }
    return fenceLines;
  };

  const fenceField = StateField
    ? StateField.define({
        create(state) {
          return computeFenceLines(state.doc);
        },
        update(val, tr) {
          if (!tr.docChanged) return val;
          let dirty = false;
          tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
            if (dirty) return;
            const s = inserted.toString();
            if (s.includes('```') || s.includes('~~~') || s.includes('\n')) {
              dirty = true;
              return;
            }
            const lnA = tr.startState.doc.lineAt(fromA).number;
            const lnB = tr.startState.doc.lineAt(Math.min(toA, tr.startState.doc.length)).number;
            for (let i = 0; i < val.length; i++) {
              if (val[i] >= lnA && val[i] <= lnB) {
                dirty = true;
                return;
              }
            }
          });
          return dirty ? computeFenceLines(tr.state.doc) : val;
        },
      })
    : null;

  const isLivePreview = (state) => {
    try {
      if (obsidian.editorLivePreviewField) {
        return !!state.field(obsidian.editorLivePreviewField, false);
      }
    } catch (_e) {}
    return false;
  };

  const buildDecorations = (view) => {
    if (!isLivePreview(view.state)) {
      return { decorations: Decoration.none, atomic: Decoration.none };
    }
    const doc = view.state.doc;
    const decos = [];
    const atomics = [];
    const visitedLines = new Set();
    const tagRe = /(`+)|<font\b([^>\n]*)>|<\/font>|<u(?:\s[^>\n]*)?>|<\/u>/gi;

    const updateFenceState = (lineText, state) => {
      const trimmed = lineText.trimStart();
      if (!trimmed) return false;
      const ch = trimmed[0];
      if (ch !== '`' && ch !== '~') return false;
      const m = trimmed.match(/^(`{3,}|~{3,})(.*)$/);
      if (!m) return false;
      const ticks = m[1];
      const rest = m[2];
      if (!state.char) {
        if (ch === '`' && rest.indexOf('`') !== -1) return false;
        state.char = ch;
        state.len = ticks.length;
        return true;
      }
      if (ch === state.char && ticks.length >= state.len && /^\s*$/.test(rest)) {
        state.char = '';
        state.len = 0;
        return true;
      }
      return false;
    };

    const fenceLines = fenceField ? view.state.field(fenceField, false) || [] : null;
    for (const { from, to } of view.visibleRanges) {
      const startLine = doc.lineAt(from).number;
      const endLine = doc.lineAt(to).number;
      let inFence = false;
      let fencePtr = 0;
      if (fenceLines) {
        while (fencePtr < fenceLines.length && fenceLines[fencePtr] < startLine) {
          inFence = !inFence;
          fencePtr++;
        }
      }
      for (let ln = startLine; ln <= endLine; ln++) {
        if (visitedLines.has(ln)) continue;
        visitedLines.add(ln);
        const line = doc.line(ln);
        const text = line.text;
        if (fenceLines) {
          if (fencePtr < fenceLines.length && fenceLines[fencePtr] === ln) {
            inFence = !inFence;
            fencePtr++;
            continue;
          }
          if (inFence) continue;
        }
        if (text.indexOf('<') === -1) continue;
        if (!/<\/?(?:font|u)\b/i.test(text)) continue;

        const stack = [];
        let inCodeTicks = '';
        tagRe.lastIndex = 0;
        let m;
        while ((m = tagRe.exec(text)) !== null) {
          const full = m[0];
          if (m[1]) {
            if (!inCodeTicks) inCodeTicks = m[1];
            else if (m[1] === inCodeTicks) inCodeTicks = '';
            continue;
          }
          if (inCodeTicks) continue;

          const absFrom = line.from + m.index;
          const absTo = absFrom + full.length;
          const lower = full.toLowerCase();

          if (lower.startsWith('<font')) {
            stack.push({ type: 'font', from: absFrom, to: absTo, style: parseFontStyleAttr(m[2]) });
          } else if (lower === '</font>') {
            for (let k = stack.length - 1; k >= 0; k--) {
              if (stack[k].type === 'font') {
                const open = stack.splice(k, 1)[0];
                const repOpen = Decoration.replace({}).range(open.from, open.to);
                const repClose = Decoration.replace({}).range(absFrom, absTo);
                decos.push(repOpen, repClose);
                atomics.push(repOpen, repClose);
                if (open.to < absFrom && open.style) {
                  decos.push(Decoration.mark({ attributes: { style: open.style } }).range(open.to, absFrom));
                }
                break;
              }
            }
          } else if (lower.startsWith('<u')) {
            stack.push({ type: 'u', from: absFrom, to: absTo });
          } else if (lower === '</u>') {
            for (let k = stack.length - 1; k >= 0; k--) {
              if (stack[k].type === 'u') {
                const open = stack.splice(k, 1)[0];
                const repOpen = Decoration.replace({}).range(open.from, open.to);
                const repClose = Decoration.replace({}).range(absFrom, absTo);
                decos.push(repOpen, repClose);
                atomics.push(repOpen, repClose);
                if (open.to < absFrom) {
                  decos.push(Decoration.mark({ attributes: { style: 'text-decoration: underline;' } }).range(open.to, absFrom));
                }
                break;
              }
            }
          }
        }
      }
    }

    return {
      decorations: decos.length ? Decoration.set(decos, true) : Decoration.none,
      atomic: atomics.length ? Decoration.set(atomics, true) : Decoration.none
    };
  };

  const plugin = ViewPlugin.fromClass(
    class {
      constructor(view) {
        const built = buildDecorations(view);
        this.decorations = built.decorations;
        this.atomic = built.atomic;
      }
      update(update) {
        const modeChanged = isLivePreview(update.startState) !== isLivePreview(update.state);
        if (update.docChanged || update.viewportChanged || modeChanged) {
          const built = buildDecorations(update.view);
          this.decorations = built.decorations;
          this.atomic = built.atomic;
        }
      }
    },
    {
      decorations: (v) => v.decorations
    }
  );

  const isLineInFenceFromState = (state, lineNo) => {
    if (!fenceField) return false;
    const fenceLines = state.field(fenceField, false) || [];
    let inside = false;
    for (let i = 0; i < fenceLines.length; i++) {
      if (fenceLines[i] === lineNo) return true;
      if (fenceLines[i] > lineNo) break;
      inside = !inside;
    }
    return inside;
  };

  const ext = [
    plugin,
    EditorView.atomicRanges.of((view) => {
      const inst = view.plugin(plugin);
      return inst ? inst.atomic : Decoration.none;
    })
  ];
  if (EditorState && EditorState.transactionFilter) {
    ext.push(
      EditorState.transactionFilter.of((tr) => {
        if (!tr.docChanged) return tr;
        if (INLINE_TAG_GUARD_ANNOTATION && tr.annotation(INLINE_TAG_GUARD_ANNOTATION)) return tr;
        if (!isLivePreview(tr.startState)) return tr;
        const isUndoRedo = Boolean(tr.isUserEvent?.('undo') || tr.isUserEvent?.('redo'));
        if (isUndoRedo) return tr;

        const hunks = [];
        tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
          hunks.push({ fromA, toA, fromB, toB, ins: inserted.toString() });
        });
        if (!hunks.length || hunks.length > 4) return tr;

        const isDeleteBackward = Boolean(tr.isUserEvent?.('delete.backward'));
        const isDeleteForward = Boolean(tr.isUserEvent?.('delete.forward'));
        const spec = computeInlineTagGuardSpec({
          startDoc: tr.startState.doc,
          newDoc: tr.newDoc,
          hunks,
          isUndoRedo,
          isLivePreviewMode: true,
          isLineInFence: (ln) => isLineInFenceFromState(tr.startState, ln),
          isDeleteBackward,
          isDeleteForward,
        });
        if (!spec) return tr;

        if (spec.kind === 'self-heal-lines' && spec.repairChanges?.length) {
          const repairSet = tr.state.changes(spec.repairChanges);
          const composed = tr.changes.compose(repairSet);
          const nextAnchor = repairSet.mapPos(tr.newSelection.main.anchor, 1);
          const nextHead = repairSet.mapPos(tr.newSelection.main.head, 1);
          return {
            changes: composed,
            selection: { anchor: nextAnchor, head: nextHead },
            scrollIntoView: tr.scrollIntoView,
            annotations: INLINE_TAG_GUARD_ANNOTATION ? [INLINE_TAG_GUARD_ANNOTATION.of(true)] : [],
          };
        }

        if (Array.isArray(spec.changes)) {
          return {
            changes: spec.changes,
            selection: spec.selection,
            scrollIntoView: tr.scrollIntoView,
            annotations: INLINE_TAG_GUARD_ANNOTATION ? [INLINE_TAG_GUARD_ANNOTATION.of(true)] : [],
          };
        }
        return tr;
      })
    );
  }
  if (fenceField) ext.unshift(fenceField);
  return ext;
}

const MOBILE_INK_PLUGIN_ID = 'mobile-ink-annotation-pro';
const EDITING_TOOLBAR_PLUGIN_ID = 'editing-toolbar';
const ASK_GEMINI_PLUGIN_ID = 'ask-gemini';
const FALLBACK_FONT_COLORS = ['#C2185B', '#7C3AED', '#1D63DC', '#0E7490', '#0F766E', '#F472B6', '#C084FC', '#60A5FA', '#34D399'];
const PRESET_COLORS = ['#8b5cf6', '#f472b6', '#60a5fa', '#34d399', '#facc15'];
const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/;
const WS_RE = /[\s\u00A0]/;
const INLINE_HTML_TAG_RE = /^<\/?(?:span|mark|b|u|i|em|strong|sup|sub|font|small|del|ins|s|kbd|code|a)(?:\s+[^>]*)?>/i;
const BR_TAG_RE = /^<br\s*\/?>/i;

function computeLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      starts.push(i + 1);
    }
  }
  return starts;
}

function offsetToLineChar(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const line = Math.max(0, hi);
  return { line, ch: Math.max(0, offset - lineStarts[line]) };
}

function lineCharToOffset(lineStarts, textLen, line, ch) {
  if (line <= 0) return Math.min(textLen, Math.max(0, ch));
  if (line >= lineStarts.length) return textLen;
  return Math.min(textLen, Math.max(0, lineStarts[line] + ch));
}

function normalizeText(str) {
  let out = '';
  let inWs = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ZERO_WIDTH_RE.test(ch)) continue;
    if (WS_RE.test(ch)) {
      if (out.length > 0 && !inWs) {
        out += ' ';
        inWs = true;
      }
      continue;
    }
    inWs = false;
    out += ch;
  }
  if (out.endsWith(' ')) out = out.slice(0, -1);
  return out;
}

function isEscapedAt(str, idx) {
  let backslashes = 0;
  for (let i = idx - 1; i >= 0 && str[i] === '\\'; i--) {
    backslashes++;
  }
  return (backslashes % 2) === 1;
}

function parseMarkdownTableRow(line) {
  const leadMatch = line.match(/^(\s*(?:>\s*)*)/);
  const prefixLen = leadMatch ? leadMatch[1].length : 0;
  const pipes = [];
  for (let i = prefixLen; i < line.length; i++) {
    if (line[i] === '|' && !isEscapedAt(line, i)) {
      pipes.push(i);
    }
  }
  if (pipes.length === 0) return [];

  const restTrimStart = line.slice(prefixLen).trimStart();
  const hasLeadingPipe = restTrimStart.startsWith('|');
  const trimmedEnd = line.trimEnd();
  const hasTrailingPipe = trimmedEnd.endsWith('|') && pipes.includes(trimmedEnd.length - 1);

  const bounds = [];
  let segStart = hasLeadingPipe ? pipes[0] + 1 : prefixLen;
  const startPipeIdx = hasLeadingPipe ? 1 : 0;

  for (let p = startPipeIdx; p < pipes.length; p++) {
    bounds.push([segStart, pipes[p]]);
    segStart = pipes[p] + 1;
  }
  if (!hasTrailingPipe) {
    bounds.push([segStart, line.length]);
  }

  return bounds.map(([s, e]) => {
    const raw = line.slice(s, e);
    const trimmed = raw.trim();
    if (!trimmed) {
      return { raw, trimmed: '', contentStart: s, contentEnd: e };
    }
    const leadWs = raw.length - raw.trimStart().length;
    const trailWs = raw.length - raw.trimEnd().length;
    return {
      raw,
      trimmed,
      contentStart: s + leadWs,
      contentEnd: e - trailWs,
    };
  });
}

function isMarkdownTableDelimiter(line) {
  const stripped = line.replace(/^\s*(?:>\s*)*/, '').trim();
  if (!stripped.includes('|')) return false;
  const cells = parseMarkdownTableRow(line);
  if (cells.length === 0) return false;
  return cells.every((c) => /^:?-{3,}:?$/.test(c.trimmed));
}

function getTableQuotePrefix(line) {
  const m = line.match(/^\s*((?:>\s*)*)/);
  if (!m) return '';
  return m[1].replace(/\s+/g, '');
}

function parseMarkdownTableBlocks(fileText) {
  const lines = fileText.split(/\r?\n/);
  const lineStarts = computeLineStarts(fileText);
  const blocks = [];
  let i = 0;

  while (i < lines.length - 1) {
    const qPrefix = getTableQuotePrefix(lines[i]);
    if (
      lines[i].includes('|') &&
      getTableQuotePrefix(lines[i + 1]) === qPrefix &&
      isMarkdownTableDelimiter(lines[i + 1])
    ) {
      const startLine = i;
      const rows = [
        {
          r: 0,
          lineNum: i,
          lineStartOffset: lineStarts[i],
          cells: parseMarkdownTableRow(lines[i]),
        },
      ];
      let j = i + 2;
      let rIdx = 1;
      while (j < lines.length) {
        const ln = lines[j];
        if (getTableQuotePrefix(ln) !== qPrefix) break;
        const stripped = ln.replace(/^\s*(?:>\s*)*/, '').trim();
        if (!stripped || !stripped.includes('|')) break;
        if (/^<!--\s*gogoga-table:/i.test(stripped)) break;
        rows.push({
          r: rIdx++,
          lineNum: j,
          lineStartOffset: lineStarts[j],
          cells: parseMarkdownTableRow(ln),
        });
        j++;
      }
      blocks.push({
        startLine,
        endLine: j - 1,
        rows,
      });
      i = j;
      continue;
    }
    i++;
  }
  return { lines, lineStarts, blocks };
}

function isWordChar(ch) {
  return !!ch && /[A-Za-z0-9\u4e00-\u9fff]/.test(ch);
}

/**
 * Build a visible-character projection of raw Markdown along with exact raw [start, end)
 * offsets for every visible and normalized character.
 */
function buildVisibleMap(raw) {
  const visChars = [];
  const visRawStart = [];
  const visRawEnd = [];

  const pushChar = (ch, rs, re) => {
    visChars.push(ch);
    visRawStart.push(rs);
    visRawEnd.push(re);
  };

  let i = 0;
  while (i < raw.length) {
    // Line-start nested block markers (> blockquotes, > [!callout], # headings, bullet/ordered lists)
    if (i === 0 || raw[i - 1] === '\n') {
      let advanced = false;
      let sawBlockquote = false;
      while (i < raw.length) {
        const rest = raw.slice(i);
        const m = rest.match(/^(?:[ \t]*(?:>[ \t]*)+|#{1,6}[ \t]+|[-*+][ \t]+(?:\[[ xX]\][ \t]+)?|\d+[.)][ \t]+|[ \t]+)/);
        if (m) {
          if (/^[ \t]+$/.test(m[0])) {
            const afterWs = raw.slice(i + m[0].length);
            if (!/^(?:>|#{1,6}[ \t]|[-*+][ \t]|\d+[.)][ \t])/.test(afterWs)) {
              break;
            }
          }
          if (m[0].includes('>')) sawBlockquote = true;
          i += m[0].length;
          advanced = true;
          continue;
        }
        if (sawBlockquote) {
          const calloutMatch = rest.match(/^\[![^\]]+\][+-]?[ \t]*/);
          if (calloutMatch) {
            i += calloutMatch[0].length;
            advanced = true;
            continue;
          }
        }
        break;
      }
      if (advanced) continue;
    }

    const ch = raw[i];

    // Newline becomes space separator in normalized text
    if (ch === '\r') {
      i++;
      continue;
    }
    if (ch === '\n') {
      pushChar(' ', i, i + 1);
      i++;
      continue;
    }

    // Backslash escape
    if (ch === '\\' && i + 1 < raw.length && /[\\`*_{}\[\]()#+\-.!|>~]/.test(raw[i + 1])) {
      pushChar(raw[i + 1], i + 1, i + 2);
      i += 2;
      continue;
    }

    // Embedded image wikilink ![[...]]
    if (ch === '!' && raw[i + 1] === '[' && raw[i + 2] === '[') {
      const close = raw.indexOf(']]', i + 3);
      const nl = raw.indexOf('\n', i + 3);
      if (close !== -1 && (nl === -1 || close < nl)) {
        i = close + 2;
        continue;
      }
    }

    // Standard markdown image ![alt](url)
    if (ch === '!' && raw[i + 1] === '[') {
      const mid = raw.indexOf('](', i + 2);
      const nl = raw.indexOf('\n', i + 2);
      if (mid !== -1 && (nl === -1 || mid < nl)) {
        const close = raw.indexOf(')', mid + 2);
        if (close !== -1 && (nl === -1 || close < nl)) {
          i = close + 1;
          continue;
        }
      }
    }

    // Wikilink [[target|alias]] or [[target]]
    if (ch === '[' && raw[i + 1] === '[') {
      const close = raw.indexOf(']]', i + 2);
      const nl = raw.indexOf('\n', i + 2);
      if (close !== -1 && (nl === -1 || close < nl)) {
        const inner = raw.slice(i + 2, close);
        const pipe = inner.indexOf('|');
        const startOff = pipe !== -1 ? i + 2 + pipe + 1 : i + 2;
        for (let k = startOff; k < close; k++) {
          pushChar(raw[k], k, k + 1);
        }
        i = close + 2;
        continue;
      }
    }

    // Markdown link [label](url)
    if (ch === '[') {
      const closeBracket = raw.indexOf(']', i + 1);
      const nl = raw.indexOf('\n', i + 1);
      if (closeBracket !== -1 && (nl === -1 || closeBracket < nl) && raw[closeBracket + 1] === '(') {
        const noNestedBracket = raw.indexOf('[', i + 1);
        if (noNestedBracket === -1 || noNestedBracket > closeBracket) {
          const closeParen = raw.indexOf(')', closeBracket + 2);
          if (closeParen !== -1 && (nl === -1 || closeParen < nl)) {
            for (let k = i + 1; k < closeBracket; k++) {
              pushChar(raw[k], k, k + 1);
            }
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // HTML <br> and inline HTML tags
    if (ch === '<') {
      const rest = raw.slice(i);
      const brMatch = rest.match(BR_TAG_RE);
      if (brMatch) {
        pushChar(' ', i, i + brMatch[0].length);
        i += brMatch[0].length;
        continue;
      }
      const tagMatch = rest.match(INLINE_HTML_TAG_RE);
      if (tagMatch) {
        i += tagMatch[0].length;
        continue;
      }
    }

    // Multi-char formatting markers: ***, **, ~~, ==, __
    const two = raw.slice(i, i + 2);
    const three = raw.slice(i, i + 3);
    if (three === '***' || three === '___') {
      i += 3;
      continue;
    }
    if (two === '**' || two === '~~' || two === '==' || two === '__') {
      i += 2;
      continue;
    }

    // Inline code backticks
    if (ch === '`') {
      i++;
      continue;
    }

    // Single * emphasis (keep literal ' * ' surrounded by spaces)
    if (ch === '*') {
      const prevWs = i === 0 || WS_RE.test(raw[i - 1]);
      const nextWs = i + 1 >= raw.length || WS_RE.test(raw[i + 1]);
      if (!(prevWs && nextWs)) {
        i++;
        continue;
      }
    }

    // Single _ emphasis (only strip if not inside alphanumeric word)
    if (ch === '_') {
      const prevWord = i > 0 && isWordChar(raw[i - 1]);
      const nextWord = i + 1 < raw.length && isWordChar(raw[i + 1]);
      if (!(prevWord && nextWord)) {
        i++;
        continue;
      }
    }

    pushChar(ch, i, i + 1);
    i++;
  }

  // Collapse whitespace and strip zero-width characters
  let normVis = '';
  const normRawStart = [];
  const normRawEnd = [];
  let inWs = false;

  for (let k = 0; k < visChars.length; k++) {
    const ch = visChars[k];
    if (ZERO_WIDTH_RE.test(ch)) continue;
    if (WS_RE.test(ch)) {
      if (normVis.length === 0) continue;
      if (!inWs) {
        normVis += ' ';
        normRawStart.push(visRawStart[k]);
        normRawEnd.push(visRawEnd[k]);
        inWs = true;
      } else {
        normRawEnd[normRawEnd.length - 1] = visRawEnd[k];
      }
      continue;
    }
    inWs = false;
    normVis += ch;
    normRawStart.push(visRawStart[k]);
    normRawEnd.push(visRawEnd[k]);
  }

  if (normVis.endsWith(' ')) {
    normVis = normVis.slice(0, -1);
    normRawStart.pop();
    normRawEnd.pop();
  }

  return {
    vis: visChars.join(''),
    normVis,
    normRawStart,
    normRawEnd,
  };
}

function findAllOccurrences(haystack, needle) {
  const hits = [];
  if (!needle) return hits;
  let pos = 0;
  while (pos <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    hits.push(idx);
    pos = idx + 1;
  }
  return hits;
}

function scoreContextMatch(haystack, idx, needleLen, beforeCtx, afterCtx, hintRatio) {
  let score = 0;
  if (beforeCtx) {
    const maxB = Math.min(40, beforeCtx.length, idx);
    for (let k = 1; k <= maxB; k++) {
      if (haystack[idx - k] === beforeCtx[beforeCtx.length - k]) {
        score += 2;
      } else {
        break;
      }
    }
  }
  if (afterCtx) {
    const afterStart = idx + needleLen;
    const maxA = Math.min(40, afterCtx.length, haystack.length - afterStart);
    for (let k = 0; k < maxA; k++) {
      if (haystack[afterStart + k] === afterCtx[k]) {
        score += 2;
      } else {
        break;
      }
    }
  }
  if (typeof hintRatio === 'number' && Number.isFinite(hintRatio)) {
    const actualRatio = idx / Math.max(1, haystack.length);
    score += 2 * (1 - Math.min(1, Math.abs(actualRatio - hintRatio)));
  }
  return score;
}

function findBestMatchInNormalized(haystack, needle, beforeCtx, afterCtx, hintRatio = null, occupiedRanges = null) {
  const normNeedle = normalizeText(needle || '');
  if (!normNeedle) return null;
  const normBefore = normalizeText(beforeCtx || '');
  const normAfter = normalizeText(afterCtx || '');

  let hits = findAllOccurrences(haystack, normNeedle);
  if (hits.length === 0 && normNeedle.length >= 4) {
    hits = findAllOccurrences(haystack.toLowerCase(), normNeedle.toLowerCase());
  }
  if (hits.length === 0) return null;

  if (occupiedRanges && occupiedRanges.length > 0) {
    const free = hits.filter((idx) => {
      const end = idx + normNeedle.length;
      return !occupiedRanges.some((r) => idx < r.end && end > r.start);
    });
    if (free.length > 0) hits = free;
  }

  if (hits.length === 1) {
    return { start: hits[0], end: hits[0] + normNeedle.length, score: scoreContextMatch(haystack, hits[0], normNeedle.length, normBefore, normAfter, hintRatio) };
  }

  let bestIdx = hits[0];
  let bestScore = -Infinity;
  for (const idx of hits) {
    const sc = scoreContextMatch(haystack, idx, normNeedle.length, normBefore, normAfter, hintRatio);
    if (sc > bestScore) {
      bestScore = sc;
      bestIdx = idx;
    }
  }
  return { start: bestIdx, end: bestIdx + normNeedle.length, score: bestScore };
}

function mapRenderedSelectionToRaw(rawSlice, sliceStartOffset, fullText, lineStarts, selectedText, beforeCtx, afterCtx, hintRatio = null) {
  const visMap = buildVisibleMap(rawSlice);
  const match = findBestMatchInNormalized(visMap.normVis, selectedText, beforeCtx, afterCtx, hintRatio);
  if (!match) return null;
  if (match.start < 0 || match.end - 1 >= visMap.normRawEnd.length) return null;

  const localRawStart = visMap.normRawStart[match.start];
  const localRawEnd = visMap.normRawEnd[match.end - 1];
  const globalStart = sliceStartOffset + localRawStart;
  const globalEnd = sliceStartOffset + localRawEnd;
  if (globalEnd <= globalStart) return null;

  const startPos = offsetToLineChar(lineStarts, globalStart);
  const endPos = offsetToLineChar(lineStarts, globalEnd);
  return {
    startLine: startPos.line,
    startChar: startPos.ch,
    endLine: endPos.line,
    endChar: endPos.ch,
    selectedText: fullText.slice(globalStart, globalEnd),
    contextBefore: fullText.slice(Math.max(0, globalStart - 140), globalStart),
    contextAfter: fullText.slice(globalEnd, Math.min(fullText.length, globalEnd + 140)),
  };
}

function extractGogogaTableDomSignature(tableEl) {
  const rows = [];
  const trs = Array.from(tableEl.querySelectorAll('tr'));
  for (const tr of trs) {
    const cells = Array.from(tr.querySelectorAll('.ggt-cell'));
    if (cells.length === 0) continue;
    const rAttr = cells[0].dataset.r;
    const r = rAttr !== undefined ? Number(rAttr) : rows.length;
    const cellTexts = cells.map((cell) => {
      const content = cell.querySelector('.ggt-content') || cell;
      return normalizeText(content.textContent || '');
    });
    rows.push({ r, cellTexts });
  }
  return rows;
}

function matchGogogaTableToBlock(tableEl, blocks, viewContainerEl) {
  if (!blocks || blocks.length === 0) return null;
  const domRows = extractGogogaTableDomSignature(tableEl);
  const domHeader = domRows.find((row) => row.r === 0) || domRows[0];
  const domRow1 = domRows.find((row) => row.r === 1) || domRows[1];

  const sectionEl = tableEl.closest('[data-mirb-line-start]');
  let candidates = blocks;
  if (sectionEl) {
    const ls = Number(sectionEl.dataset.mirbLineStart);
    const le = Number(sectionEl.dataset.mirbLineEnd);
    if (Number.isFinite(ls) && Number.isFinite(le)) {
      const inRange = blocks.filter((b) => b.startLine >= ls - 2 && b.startLine <= le + 2);
      if (inRange.length > 0) candidates = inRange;
    }
  }

  let domOrdinal = -1;
  if (viewContainerEl) {
    const allTables = Array.from(viewContainerEl.querySelectorAll('.ggt-table'));
    domOrdinal = allTables.indexOf(tableEl);
  }

  let bestBlock = candidates[0];
  let bestScore = -Infinity;

  for (let idx = 0; idx < candidates.length; idx++) {
    const block = candidates[idx];
    let score = 0;
    const blockHeader = block.rows[0];
    if (domHeader && blockHeader) {
      const cols = Math.min(domHeader.cellTexts.length, blockHeader.cells.length);
      for (let c = 0; c < cols; c++) {
        const bv = buildVisibleMap(blockHeader.cells[c].trimmed).normVis;
        if (bv && bv === domHeader.cellTexts[c]) score += 4;
        else if (bv && domHeader.cellTexts[c] && (bv.includes(domHeader.cellTexts[c]) || domHeader.cellTexts[c].includes(bv))) score += 1;
      }
    }
    const blockRow1 = block.rows[1];
    if (domRow1 && blockRow1) {
      const cols = Math.min(domRow1.cellTexts.length, blockRow1.cells.length);
      for (let c = 0; c < cols; c++) {
        const bv = buildVisibleMap(blockRow1.cells[c].trimmed).normVis;
        if (bv && bv === domRow1.cellTexts[c]) score += 3;
      }
    }
    if (domRows.length > 0 && Math.abs(block.rows.length - domRows.length) <= 1) {
      score += 2;
    }
    const globalIdx = blocks.indexOf(block);
    if (domOrdinal >= 0 && globalIdx === domOrdinal) {
      score += 1.5;
    }
    if (score > bestScore) {
      bestScore = score;
      bestBlock = block;
    }
  }
  return bestBlock;
}

function trimCellContext(ctx, side) {
  if (!ctx) return '';
  let str = String(ctx);
  if (side === 'before') {
    const nl = str.lastIndexOf('\n');
    if (nl !== -1) str = str.slice(nl + 1);
    for (let i = str.length - 1; i >= 0; i--) {
      if (str[i] === '|' && !isEscapedAt(str, i)) {
        str = str.slice(i + 1);
        break;
      }
    }
    return str;
  }
  if (side === 'after') {
    const nl = str.indexOf('\n');
    if (nl !== -1) str = str.slice(0, nl);
    for (let i = 0; i < str.length; i++) {
      if (str[i] === '|' && !isEscapedAt(str, i)) {
        str = str.slice(0, i);
        break;
      }
    }
    return str;
  }
  return str;
}

function assignTableBlockAnnotationsToCells(block, blockAnns, domCells, editingKeys = null) {
  const cellAssignments = new Map();
  if (!block || !blockAnns || blockAnns.length === 0 || !domCells || domCells.length === 0) {
    return cellAssignments;
  }

  const pushAssign = (r, c, item) => {
    const key = `${r}:${c}`;
    let list = cellAssignments.get(key);
    if (!list) {
      list = [];
      cellAssignments.set(key, list);
    }
    list.push(item);
  };

  const domByKey = new Map();
  for (const dc of domCells) {
    domByKey.set(`${dc.r}:${dc.c}`, dc);
  }

  const claimed = new Set();

  // Pass 1: Strict coordinate match to exact row & column
  for (const ann of blockAnns) {
    const rowObj = block.rows.find((row) => row.lineNum === ann.startLine);
    if (!rowObj) continue;

    let matchedCol = -1;
    let matchedCellInfo = null;
    for (let c = 0; c < rowObj.cells.length; c++) {
      const cellInfo = rowObj.cells[c];
      if (ann.endChar > cellInfo.contentStart && ann.startChar < cellInfo.contentEnd) {
        matchedCol = c;
        matchedCellInfo = cellInfo;
        break;
      }
    }
    if (matchedCol === -1 || !matchedCellInfo) continue;

    const key = `${rowObj.r}:${matchedCol}`;
    if (editingKeys && editingKeys.has(key)) {
      // Cell is currently being edited: claim it so Pass 2 never steals it into another cell
      claimed.add(ann);
      continue;
    }

    const needleVis = buildVisibleMap(ann.selectedText || '').normVis;
    if (!needleVis) continue;

    const dc = domByKey.get(key);
    if (!dc || !dc.cellNormText) {
      const cellRawVis = buildVisibleMap(matchedCellInfo.trimmed || '').normVis;
      if (cellRawVis && (findBestMatchInNormalized(cellRawVis, needleVis, '', '') || (/^[.\s)\]]+/.test(needleVis) && findBestMatchInNormalized(cellRawVis, needleVis.replace(/^[.\s)\]]+/, ''), '', '')))) {
        claimed.add(ann);
      }
      continue;
    }

    let hasDomMatch = !!findBestMatchInNormalized(dc.cellNormText, needleVis, '', '');
    if (!hasDomMatch && /^[.\s)\]]+/.test(needleVis)) {
      const stripped = needleVis.replace(/^[.\s)\]]+/, '');
      if (stripped.length >= 2) {
        hasDomMatch = !!findBestMatchInNormalized(dc.cellNormText, stripped, '', '');
      }
    }
    if (!hasDomMatch) continue;

    const spanLen = Math.max(1, matchedCellInfo.contentEnd - matchedCellInfo.contentStart);
    const hintRatio = Math.max(0, Math.min(1, (ann.startChar - matchedCellInfo.contentStart) / spanLen));
    pushAssign(rowObj.r, matchedCol, { ann, hintRatio });
    claimed.add(ann);
  }

  // Pass 2: Unclaimed fallback only (e.g. sorted/filtered table), verified by cell-local context
  for (const ann of blockAnns) {
    if (claimed.has(ann)) continue;
    const needleVis = buildVisibleMap(ann.selectedText || '').normVis;
    if (!needleVis) continue;

    const beforeVis = buildVisibleMap(trimCellContext(ann.contextBefore || '', 'before')).normVis.slice(-30);
    const afterVis = buildVisibleMap(trimCellContext(ann.contextAfter || '', 'after')).normVis.slice(0, 30);

    const matchingCells = [];
    for (const dc of domCells) {
      if (!dc.cellNormText) continue;
      const m = findBestMatchInNormalized(dc.cellNormText, needleVis, beforeVis, afterVis);
      if (m) {
        matchingCells.push({ dc, score: m.score });
      }
    }
    if (matchingCells.length === 0) continue;
    matchingCells.sort((a, b) => b.score - a.score);
    const best = matchingCells[0];
    if (beforeVis || afterVis) {
      if (best.score >= 2) {
        pushAssign(best.dc.r, best.dc.c, { ann, hintRatio: null });
      }
    } else if (matchingCells.length === 1 && best.dc.cellNormText === needleVis) {
      pushAssign(best.dc.r, best.dc.c, { ann, hintRatio: null });
    }
  }

  return cellAssignments;
}

function getTextContextAroundRange(rootEl, range, radius = 50) {
  try {
    const beforeRange = document.createRange();
    beforeRange.selectNodeContents(rootEl);
    beforeRange.setEnd(range.startContainer, range.startOffset);
    const beforeStr = beforeRange.toString();

    const afterRange = document.createRange();
    afterRange.selectNodeContents(rootEl);
    afterRange.setStart(range.endContainer, range.endOffset);
    const afterStr = afterRange.toString();

    return {
      beforeCtx: beforeStr.slice(Math.max(0, beforeStr.length - radius)),
      afterCtx: afterStr.slice(0, radius),
    };
  } catch {
    return { beforeCtx: '', afterCtx: '' };
  }
}

class MirbNoteModal extends obsidian.Modal {
  constructor(app, options) {
    super(app);
    this.options = options;
    this.selectedColor = options.color || PRESET_COLORS[0];
  }

  onOpen() {
    const { contentEl, modalEl } = this;
    modalEl.addClass('mobile-ink-md-source-modal-frame', 'mirb-note-modal-frame');
    contentEl.empty();
    contentEl.addClass('mobile-ink-md-source-modal');

    const header = contentEl.createDiv({ cls: 'mobile-ink-md-source-modal-header' });
    const titleWrap = header.createDiv({ cls: 'mobile-ink-md-source-title-wrap' });
    titleWrap.createDiv({ cls: 'mobile-ink-md-source-modal-title', text: '添加原文批注' });
    titleWrap.createDiv({ cls: 'mobile-ink-md-source-modal-subtitle', text: '选区将写入 Mobile Ink 原文批注' });

    const selectedEl = contentEl.createDiv({ cls: 'mobile-ink-md-source-selected mirb-note-selected' });
    selectedEl.setText(normalizeText(this.options.selectedText || ''));

    const textarea = contentEl.createEl('textarea', {
      cls: 'mobile-ink-md-source-note-input mirb-note-textarea',
      attr: { placeholder: '输入批注内容（支持 Markdown）...' },
    });

    const colorRow = contentEl.createDiv({ cls: 'mobile-ink-md-source-color-row mirb-note-color-row' });
    const swatchBtns = [];

    const syncSwatches = () => {
      const lower = (this.selectedColor || '').toLowerCase();
      for (const { btn, color } of swatchBtns) {
        btn.toggleClass('is-active', !!color && color.toLowerCase() === lower);
      }
      paletteBtn.toggleClass('is-active', !PRESET_COLORS.some((c) => c.toLowerCase() === lower));
    };

    for (const color of PRESET_COLORS) {
      const btn = colorRow.createEl('button', {
        cls: 'mobile-ink-md-source-color mirb-note-color-swatch',
        attr: { type: 'button', 'aria-label': color, title: color },
      });
      btn.style.setProperty('--mobile-ink-md-source-color', color);
      btn.style.background = color;
      btn.addEventListener('click', () => {
        this.selectedColor = color;
        syncSwatches();
      });
      swatchBtns.push({ btn, color });
    }

    const paletteBtn = colorRow.createEl('button', {
      cls: 'mobile-ink-md-source-color mobile-ink-md-source-color-palette mirb-note-color-swatch mirb-note-color-palette',
      attr: { type: 'button', 'aria-label': '自定义颜色', title: '自定义颜色' },
    });
    const colorInput = paletteBtn.createEl('input', {
      cls: 'mirb-selection-color-input',
      attr: { type: 'color', 'aria-label': '自定义颜色' },
    });
    colorInput.value = /^#[0-9a-f]{6}$/i.test(this.selectedColor) ? this.selectedColor : PRESET_COLORS[0];
    colorInput.addEventListener('input', () => {
      this.selectedColor = colorInput.value;
      syncSwatches();
    });
    syncSwatches();

    const actions = contentEl.createDiv({ cls: 'mirb-note-actions' });
    const cancelBtn = actions.createEl('button', { text: '取消', attr: { type: 'button' } });
    cancelBtn.addEventListener('click', () => this.close());

    const saveBtn = actions.createEl('button', {
      cls: 'mod-cta mobile-ink-md-source-save',
      text: '保存',
      attr: { type: 'button' },
    });
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      try {
        await this.options.onSave({
          note: textarea.value.trim(),
          color: this.selectedColor,
        });
        this.close();
      } finally {
        saveBtn.disabled = false;
      }
    });

    window.setTimeout(() => textarea.focus(), 30);
  }

  onClose() {
    this.contentEl.empty();
  }
}

class MobileInkReadingBridgePlugin extends obsidian.Plugin {
  constructor(app, manifest) {
    super(app, manifest);
    this.isMutatingDom = false;
    this.activeColor = PRESET_COLORS[0];
    this.pendingSelection = null;
    this.toolbarEl = null;
    this.colorButtons = [];
    this.paletteBtn = null;
    this.colorInput = null;
    this.refreshTimer = null;
    this.tableRefreshTimer = null;
    this.selectionTimer = null;
    this.workspaceObserver = null;
    this.workspaceObservers = new Map();
    this.globalListenerCleanups = new Map();
    this.multiDocWindowEventsBound = false;
    this.wrappedRefreshRef = null;
    this.origRefreshFn = null;
    this.hoveredAnnotationId = null;
    this.liveToolbarObserver = null;
    this.observedLiveToolbar = null;
    this.fusedPopoverEl = null;
    this.fusedPopoverAnchor = null;
    this.fusedHideTimer = null;
    this.fusedGemPopoverEl = null;
    this.fusedGemPopoverAnchor = null;
    this.fusedGemHideTimer = null;
    this.mirbScrollOrigins = null;
    this.liveScrollOrigins = null;
    this.liveToolbarWasVisible = false;
    this.liveToolbarDismissed = false;
    this.liveToolbarGuardForced = false;
    this.isRestoringLiveToolbar = false;
    this.lastLiveToolbarDisplay = 'flex';
    this.hoverEditorPopoverGuardCleanup = null;
    /* PERF_PATCH: mobile-ink-systemui-singleton-observer */
    this.patchedInkProto = null;
    this.origInkProtoMethods = null;
    this.inkPluginInstances = new Set();
    this.sharedSystemUiObserver = null;
    this.overlayAttrObserver = null;
    this.observedOverlays = new WeakSet();
    this.getInkSystemUiSelector = null;
    /* PDF Reading Position + OCR Selection Repair + Region Ask Gemini */
    this.settings = { pdfPositions: {} };
    this.saveDataTimer = null;
    this.pdfRootStates = new WeakMap();
    this.activePdfRoots = new Set();
    this.pdfSyncTimer = null;
    this.activePdfAsk = null;
    this.nativeSelPillEl = null;
    this.nativeSelHideTimer = null;
    this.nativeSelContext = null;
    this.beforeUnloadHandler = null;
  }

  installHoverEditorPopoverGuard() {
    // Removed global Document/Element.prototype.querySelector* hijacking to keep Blink native C++ fast paths.
    // Hover Editor exclusion is now handled strictly inside patchedInkProto.getBlockingSystemUiSelector & isSystemUiOverlayElement.
    this.removeHoverEditorPopoverGuard();
  }

  removeHoverEditorPopoverGuard() {
    if (typeof this.hoverEditorPopoverGuardCleanup === 'function') {
      try {
        this.hoverEditorPopoverGuardCleanup();
      } catch (_e) {}
      this.hoverEditorPopoverGuardCleanup = null;
    }
  }

  collectLiveMobileInkCmPlugins() {
    const out = [];
    const workspace = this.app?.workspace;
    if (!workspace || typeof workspace.iterateAllLeaves !== 'function') return out;
    workspace.iterateAllLeaves((leaf) => {
      const plugins = leaf?.view?.editor?.cm?.plugins;
      if (!Array.isArray(plugins)) return;
      for (const pl of plugins) {
        const val = pl?.value;
        if (
          val &&
          typeof val.installSystemUiObserver === 'function' &&
          typeof val.hasSystemUiMutation === 'function' &&
          typeof val.isSystemUiNode === 'function'
        ) {
          out.push(val);
        }
      }
    });
    return out;
  }

  isStructuralWorkspaceContainer(el) {
    if (!el || !el.classList) return false;
    const cl = el.classList;
    return (
      cl.contains('workspace') ||
      cl.contains('app-container') ||
      cl.contains('workspace-split') ||
      cl.contains('workspace-tabs') ||
      cl.contains('workspace-leaf') ||
      cl.contains('view-content') ||
      cl.contains('cm-editor') ||
      cl.contains('cm-scroller') ||
      cl.contains('cm-content') ||
      cl.contains('markdown-reading-view') ||
      cl.contains('markdown-source-view')
    );
  }

  isSystemUiOverlayElement(el, sel) {
    if (!(el instanceof Element)) return false;
    if (
      el.classList.contains('hover-editor') ||
      el.classList.contains('mobile-ink-md-source-selection-toolbar') ||
      el.classList.contains('mirb-selection-toolbar') ||
      el.closest?.('.popover.hover-editor')
    ) {
      return false;
    }
    try {
      if (el.matches(sel)) return true;
      if (el.parentElement === document.body && !this.isStructuralWorkspaceContainer(el)) {
        return !!el.querySelector(sel);
      }
    } catch (_e) {}
    return false;
  }

  notifyActiveInkInstances() {
    for (const inst of Array.from(this.inkPluginInstances)) {
      if (!inst?.view?.dom?.isConnected) {
        this.inkPluginInstances.delete(inst);
        continue;
      }
      if (!inst.toolbar && inst.view?.state?.selection?.main?.empty !== false) {
        continue;
      }
      try {
        if (typeof inst.hasBlockingSystemUi === 'function' && inst.hasBlockingSystemUi()) {
          inst.hideToolbar?.();
        } else {
          inst.queueSelectionCheck?.(40);
        }
      } catch (_e) {}
    }
  }

  ensureSharedSystemUiObservers() {
    if (typeof MutationObserver === 'undefined' || !document.body) return;
    const self = this;
    const fallbackSel = '.modal-container,.modal-bg,.modal,.prompt,.suggestion-container,.menu,.popover,.hover-popover';
    const observeOverlayIfNeeded = (node, sel) => {
      if (!(node instanceof Element)) return false;
      if (!self.isSystemUiOverlayElement(node, sel)) return false;
      if (!self.observedOverlays.has(node) && self.overlayAttrObserver) {
        self.observedOverlays.add(node);
        try {
          self.overlayAttrObserver.observe(node, {
            attributes: true,
            attributeFilter: ['class', 'style', 'aria-hidden'],
            subtree: false,
          });
        } catch (_e) {}
      }
      return true;
    };
    if (!this.overlayAttrObserver) {
      this.overlayAttrObserver = new MutationObserver(() => {
        self.notifyActiveInkInstances();
      });
    }
    if (!this.sharedSystemUiObserver) {
      this.sharedSystemUiObserver = new MutationObserver((mutations) => {
        let sel = fallbackSel;
        try {
          sel = self.getInkSystemUiSelector?.() || fallbackSel;
        } catch (_e) {}
        let relevant = false;
        for (const m of mutations) {
          for (const node of m.addedNodes) {
            if (observeOverlayIfNeeded(node, sel)) relevant = true;
          }
          for (const node of m.removedNodes) {
            if (self.isSystemUiOverlayElement(node, sel)) relevant = true;
          }
        }
        if (relevant) {
          self.notifyActiveInkInstances();
        }
      });
      this.sharedSystemUiObserver.observe(document.body, { childList: true, subtree: false });
      let sel = fallbackSel;
      try {
        sel = this.getInkSystemUiSelector?.() || fallbackSel;
      } catch (_e) {}
      for (const child of Array.from(document.body.children)) {
        observeOverlayIfNeeded(child, sel);
      }
    }
  }

  installMobileInkSystemUiOptimizer() {
    const liveInstances = this.collectLiveMobileInkCmPlugins();
    if (!liveInstances.length) return false;
    const proto = Object.getPrototypeOf(liveInstances[0]);
    if (this.patchedInkProto && this.patchedInkProto !== proto) {
      this.removeMobileInkSystemUiOptimizer();
    }
    const self = this;
    if (!this.patchedInkProto) {
      const origInstall = proto.installSystemUiObserver;
      const origHasMutation = proto.hasSystemUiMutation;
      const origIsNode = proto.isSystemUiNode;
      const origDestroy = proto.destroy;
      const origGetSel = proto.getBlockingSystemUiSelector;
      this.origInkProtoMethods = {
        installSystemUiObserver: origInstall,
        hasSystemUiMutation: origHasMutation,
        isSystemUiNode: origIsNode,
        destroy: origDestroy,
        getBlockingSystemUiSelector: origGetSel,
      };
      if (typeof origGetSel === 'function') {
        const selRewriteCache = new Map();
        proto.getBlockingSystemUiSelector = function (...args) {
          const raw = origGetSel.apply(this, args);
          if (typeof raw !== 'string' || raw.indexOf('.popover') === -1) return raw;
          const cached = selRewriteCache.get(raw);
          if (cached !== undefined) return cached;
          const rewritten = raw
            .split(',')
            .map((part) => {
              const trimmed = part.trim();
              if (trimmed === '.popover' || trimmed === '.hover-popover') {
                return `${trimmed}:not(.hover-editor)`;
              }
              return part;
            })
            .join(',');
          selRewriteCache.set(raw, rewritten);
          return rewritten;
        };
      }
      proto.installSystemUiObserver = function () {
        if (this.systemUiObserver) {
          try {
            this.systemUiObserver.disconnect();
          } catch (_e) {}
          this.systemUiObserver = null;
        }
        self.inkPluginInstances.add(this);
        if (typeof this.getBlockingSystemUiSelector === 'function') {
          self.getInkSystemUiSelector = () => this.getBlockingSystemUiSelector();
        }
        self.ensureSharedSystemUiObservers();
      };
      proto.destroy = function (...args) {
        self.inkPluginInstances.delete(this);
        return origDestroy?.apply(this, args);
      };
      proto.isSystemUiNode = function (node) {
        if (!(node instanceof Element)) return false;
        if (this.toolbar && this.toolbar.contains(node)) return false;
        const sel = typeof this.getBlockingSystemUiSelector === 'function'
          ? this.getBlockingSystemUiSelector()
          : '.modal-container,.modal-bg,.modal,.prompt,.suggestion-container,.menu,.popover,.hover-popover';
        return self.isSystemUiOverlayElement(node, sel);
      };
      proto.hasSystemUiMutation = function (mutation) {
        if (!this.toolbar && this.view?.state?.selection?.main?.empty !== false) {
          return false;
        }
        const sel = typeof this.getBlockingSystemUiSelector === 'function'
          ? this.getBlockingSystemUiSelector()
          : '.modal-container,.modal-bg,.modal,.prompt,.suggestion-container,.menu,.popover,.hover-popover';
        if (mutation?.type === 'attributes') {
          try {
            return mutation.target instanceof Element && mutation.target.matches(sel);
          } catch (_e) {
            return false;
          }
        }
        if (mutation?.type === 'childList') {
          for (const n of mutation.addedNodes || []) {
            if (this.isSystemUiNode(n)) return true;
          }
          for (const n of mutation.removedNodes || []) {
            if (this.isSystemUiNode(n)) return true;
          }
        }
        return false;
      };
      this.patchedInkProto = proto;
    }
    for (const inst of liveInstances) {
      if (inst.systemUiObserver) {
        try {
          inst.systemUiObserver.disconnect();
        } catch (_e) {}
        inst.systemUiObserver = null;
      }
      this.inkPluginInstances.add(inst);
      if (typeof inst.getBlockingSystemUiSelector === 'function') {
        this.getInkSystemUiSelector = () => inst.getBlockingSystemUiSelector();
      }
    }
    this.ensureSharedSystemUiObservers();
    return true;
  }

  removeMobileInkSystemUiOptimizer() {
    if (this.sharedSystemUiObserver) {
      try {
        this.sharedSystemUiObserver.disconnect();
      } catch (_e) {}
      this.sharedSystemUiObserver = null;
    }
    if (this.overlayAttrObserver) {
      try {
        this.overlayAttrObserver.disconnect();
      } catch (_e) {}
      this.overlayAttrObserver = null;
    }
    this.observedOverlays = new WeakSet();
    if (this.patchedInkProto && this.origInkProtoMethods) {
      this.patchedInkProto.installSystemUiObserver = this.origInkProtoMethods.installSystemUiObserver;
      this.patchedInkProto.hasSystemUiMutation = this.origInkProtoMethods.hasSystemUiMutation;
      this.patchedInkProto.isSystemUiNode = this.origInkProtoMethods.isSystemUiNode;
      this.patchedInkProto.destroy = this.origInkProtoMethods.destroy;
      if (this.origInkProtoMethods.getBlockingSystemUiSelector) {
        this.patchedInkProto.getBlockingSystemUiSelector = this.origInkProtoMethods.getBlockingSystemUiSelector;
      }
      for (const inst of Array.from(this.inkPluginInstances)) {
        if (inst?.view?.dom?.isConnected) {
          try {
            inst.installSystemUiObserver?.();
          } catch (_e) {}
        }
      }
    }
    this.inkPluginInstances.clear();
    this.patchedInkProto = null;
    this.origInkProtoMethods = null;
    this.getInkSystemUiSelector = null;
  }

  async onload() {
    try {
      const loaded = await this.loadData();
      this.settings = Object.assign({ pdfPositions: {} }, loaded && typeof loaded === 'object' ? loaded : {});
      if (!this.settings.pdfPositions || typeof this.settings.pdfPositions !== 'object') {
        this.settings.pdfPositions = {};
      }
    } catch (_e) {
      this.settings = { pdfPositions: {} };
    }
    this.installHoverEditorPopoverGuard();
    this.installMobileInkSystemUiOptimizer();
    this.installAnnotationModalEnhancer();
    const hideStyleTagsExt = buildLivePreviewHideStyleTagsExtension();
    if (hideStyleTagsExt) {
      this.registerEditorExtension(hideStyleTagsExt);
    }
    this.createToolbar();
    this.installGlobalListeners();
    this.installWorkspaceObserver();

    this.beforeUnloadHandler = () => {
      try {
        this.flushAllPdfPositions(true);
      } catch (_e) {}
    };
    window.addEventListener('beforeunload', this.beforeUnloadHandler);

    // Run after gogoga-table readingProcessor (default sortOrder 0)
    this.registerMarkdownPostProcessor((el, ctx) => {
      const info = ctx.getSectionInfo(el);
      if (info) {
        el.dataset.mirbLineStart = String(info.lineStart);
        el.dataset.mirbLineEnd = String(info.lineEnd);
      }
      if (ctx.sourcePath) {
        el.dataset.mirbSourcePath = ctx.sourcePath;
      }

      const run = () => this.refreshReadingSection(el, ctx.sourcePath, info);
      window.setTimeout(run, 0);
      if (el.querySelector('table, .ggt-reading') || (info && info.text && info.text.includes('|'))) {
        window.setTimeout(run, 120);
      }
    }, 100);

    this.registerEvent(
      this.app.workspace.on('active-leaf-change', () => {
        this.handlePdfActiveLeafChange();
        this.installMobileInkSystemUiOptimizer();
        this.hideToolbar();
        this.dismissLiveToolbar(true);
        this.scheduleRefreshAllViews(40);
        this.scheduleSyncPdfViews(25);
        window.setTimeout(() => this.scheduleSyncPdfViews(20), 180);
      })
    );
    this.registerEvent(
      this.app.workspace.on('layout-change', () => {
        this.hideToolbar();
        this.dismissLiveToolbar(true);
        this.scheduleRefreshAllViews(60);
        this.scheduleSyncPdfViews(120);
        window.setTimeout(() => this.scheduleRefreshAllViews(40), 240);
      })
    );
    this.registerEvent(
      this.app.workspace.on('file-open', () => {
        this.flushAllPdfPositions(false);
        this.installMobileInkSystemUiOptimizer();
        this.hideToolbar();
        this.dismissLiveToolbar(true);
        this.scheduleRefreshAllViews(80);
        this.scheduleSyncPdfViews(150);
      })
    );
    this.registerEvent(
      this.app.vault.on('modify', (file) => {
        if (!(file instanceof obsidian.TFile) || file.extension !== 'md') return;
        const active = this.app.workspace.getActiveFile();
        if (active && active.path === file.path) {
          this.scheduleRefreshAllViews(200, file.path);
        }
      })
    );
    this.registerEvent(
      this.app.workspace.on('pdf-menu', (menu, ctx) => {
        if (!menu || typeof menu.addItem !== 'function') return;
        const askPlugin = this.app?.plugins?.plugins?.[ASK_GEMINI_PLUGIN_ID];
        if (!askPlugin) return;
        const rootEl = this.getActivePdfInkRoot();
        if (!rootEl) return;
        const topSection = '__ask_gemini_top__';
        const topItems = [];
        const selText = typeof ctx?.selection === 'string' ? ctx.selection.trim() : '';
        if (selText && typeof askPlugin.sendToOmniChat === 'function') {
          const { basename } = this.getPdfInfoForRoot(rootEl);
          const pageNum = ctx?.pageNumber || null;
          const wrapped = `来自《${basename}》${pageNum ? ' 第 ' + pageNum + ' 页' : ''}：\n${selText}`;
          menu.addItem((item) => {
            item
              .setSection(topSection)
              .setTitle('问 Gemini（选中文字）')
              .setIcon('sparkles')
              .onClick(() => {
                void askPlugin.sendToOmniChat({
                  autoSubmit: false,
                  suffix: askPlugin.settings?.defaultSuffix || '',
                  captured: { text: wrapped, line: null },
                });
              });
            topItems.push(item);
          });
        }
        const active = Boolean(this.activePdfAsk && this.activePdfAsk.rootEl === rootEl);
        menu.addItem((item) => {
          item
            .setSection(topSection)
            .setTitle(active ? '退出框选问 Gemini' : '框选问 Gemini')
            .setIcon(active ? 'x' : 'sparkles')
            .onClick(() => {
              this.togglePdfRegionAskMode(rootEl);
            });
          topItems.push(item);
        });
        // Guarantee Ask items sit at the very top of menu.sections / menu.items / menu.dom
        if (Array.isArray(menu.sections)) {
          menu.sections = [topSection, ...menu.sections.filter((s) => s !== topSection)];
        } else {
          menu.sections = [topSection];
        }
        const reorder = (m) => {
          if (!m || !Array.isArray(m.items) || m.items.length < 2) return;
          const head = [];
          const tail = [];
          for (const it of m.items) {
            if (it && it.section === topSection) head.push(it);
            else tail.push(it);
          }
          if (head.length > 0 && tail.length > 0) m.items = [...head, ...tail];
        };
        reorder(menu);
        if (typeof menu.sort === 'function' && !menu.__askTopPatched) {
          menu.__askTopPatched = true;
          const origSort = menu.sort.bind(menu);
          menu.sort = function () {
            const res = origSort();
            reorder(this);
            return res;
          };
        }
        if (menu.dom && topItems.length > 0) {
          const frag = document.createDocumentFragment();
          for (const it of topItems) {
            if (it && it.dom) frag.appendChild(it.dom);
          }
          if (frag.childNodes.length > 0 && menu.dom.firstChild !== topItems[0]?.dom) {
            menu.dom.prepend(frag);
          }
        }
      })
    );

    this.addCommand({
      id: 'add-mobile-ink-reading-source-annotation',
      name: 'Add markdown source annotation (Reading View / gogoga-table)',
      checkCallback: (checking) => {
        const mi = this.getReadyMobileInk();
        if (!mi) return false;
        const sel = this.captureCurrentSelection(null);
        if (!sel) return false;
        if (!checking) {
          this.pendingSelection = sel;
          this.openNoteModalForPending();
        }
        return true;
      },
    });

    this.addCommand({
      id: 'pdf-region-ask-gemini',
      name: '框选 PDF 区域发给 Ask Gemini / OmniChat',
      checkCallback: (checking) => {
        const rootEl = this.getActivePdfInkRoot();
        if (!rootEl) return false;
        if (!checking) {
          this.togglePdfRegionAskMode(rootEl);
        }
        return true;
      },
    });

    this.app.workspace.onLayoutReady(() => {
      this.installMobileInkSystemUiOptimizer();
      this.ensureMobileInkHook();
      this.syncAllLiveAnnotationToolbars();
      this.scheduleRefreshAllViews(120);
      this.scheduleSyncPdfViews(150);
      window.setTimeout(() => {
        this.scheduleRefreshAllViews(60);
        this.scheduleSyncPdfViews(100);
      }, 650);
      window.setTimeout(() => this.scheduleSyncPdfViews(100), 1500);
    });
  }

  onunload() {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    if (this.tableRefreshTimer !== null) window.clearTimeout(this.tableRefreshTimer);
    if (this.selectionTimer !== null) window.clearTimeout(this.selectionTimer);
    if (this.pdfSyncTimer !== null) window.clearTimeout(this.pdfSyncTimer);
    if (this.saveDataTimer !== null) {
      window.clearTimeout(this.saveDataTimer);
      this.saveDataTimer = null;
    }
    if (this.beforeUnloadHandler) {
      window.removeEventListener('beforeunload', this.beforeUnloadHandler);
      this.beforeUnloadHandler = null;
    }
    this.flushAllPdfPositions(true);
    this.cleanupAllPdfInkEnhancements();
    if (this.workspaceObserver) {
      this.workspaceObserver.disconnect();
      this.workspaceObserver = null;
    }
    this.cleanupAllWorkspaceObservers();
    this.cleanupAllGlobalListeners();
    this.removeMobileInkSystemUiOptimizer();
    this.cleanupAnnotationModalEnhancer();
    this.removeHoverEditorPopoverGuard();
    this.restoreMobileInkHook();
    for (const d of this.getAllOpenDocs()) {
      this.unwrapAllHighlights(d);
      try {
        d.querySelectorAll('.mirb-ggt-sep, .mirb-ggt-btn').forEach((el) => el.remove());
        d.querySelectorAll('.ggt-format-bar[data-mirb-enhanced]').forEach((bar) => {
          delete bar.dataset.mirbEnhanced;
        });
      } catch (_) {}
    }
    this.cleanupLiveAnnotationFusion();
    if (this.toolbarEl) {
      this.toolbarEl.remove();
      this.toolbarEl = null;
    }
    if (this.nativeSelPillEl) {
      this.nativeSelPillEl.remove();
      this.nativeSelPillEl = null;
    }
  }

  getAnnotationModalFontSize() {
    const raw = Number(this.settings?.annotationModalFontSize);
    if (!Number.isFinite(raw)) return 14;
    return Math.max(11, Math.min(24, Math.round(raw)));
  }

  applyAnnotationModalFontSize(size, docList = null) {
    const clamped = Math.max(11, Math.min(24, Math.round(Number(size) || 14)));
    this.settings.annotationModalFontSize = clamped;
    const docs = docList || (this.annotationModalObservers ? Array.from(this.annotationModalObservers.keys()) : [document]);
    for (const doc of docs) {
      if (!doc || !doc.documentElement) continue;
      doc.documentElement.style.setProperty('--mirb-annot-font-size', `${clamped}px`);
      doc.querySelectorAll('.mobile-ink-md-source-modal-frame').forEach((frame) => {
        frame.style.setProperty('--mirb-annot-font-size', `${clamped}px`);
        const valEl = frame.querySelector('.mirb-annot-font-val');
        if (valEl) valEl.textContent = `${clamped}px`;
        if (frame.dataset.mirbUserResized !== '1') {
          this.autoFitAnnotationModal(frame);
        }
      });
    }
    void this.saveData(this.settings).catch(() => {});
  }

  autoFitAnnotationModal(frame) {
    if (!frame || !frame.isConnected || frame.dataset.mirbUserResized === '1') return;
    const doc = frame.ownerDocument || document;
    const win = doc.defaultView || window;
    const vw = win.innerWidth || 1200;
    const vh = win.innerHeight || 800;

    const modalEl = frame.querySelector('.mobile-ink-md-source-modal') || frame;
    const headerEl = frame.querySelector('.mobile-ink-md-source-modal-header');
    const selectedEl = frame.querySelector('.mobile-ink-md-source-selected');
    const textarea = frame.querySelector('.mobile-ink-md-source-note-input');
    const footerEl = frame.querySelector('.mobile-ink-md-source-footer, .mirb-note-actions');
    if (!textarea) return;

    const noteLen = String(textarea.value || '').length;
    const quoteLen = String(selectedEl?.textContent || '').length;
    const totalLen = noteLen + Math.round(quoteLen * 0.5);
    const desiredW = totalLen > 520 ? 760 : totalLen > 200 ? 660 : 540;
    const targetW = Math.max(360, Math.min(desiredW, vw - 36));

    frame.style.width = `${targetW}px`;
    frame.style.height = 'auto';
    frame.style.maxHeight = `${Math.max(280, vh - 36)}px`;

    // Measure quote box naturally (capped at 26% of viewport)
    if (selectedEl) {
      const maxQuoteH = Math.max(76, Math.min(220, Math.floor(vh * 0.26)));
      selectedEl.style.maxHeight = `${maxQuoteH}px`;
    }

    // Compute remaining vertical budget for the textarea
    const modalCs = win.getComputedStyle(modalEl);
    const padY = (parseFloat(modalCs.paddingTop) || 16) + (parseFloat(modalCs.paddingBottom) || 16);
    const headerH = headerEl ? headerEl.getBoundingClientRect().height + 10 : 48;
    const selectedH = selectedEl ? selectedEl.getBoundingClientRect().height + 10 : 0;
    const footerH = footerEl ? footerEl.getBoundingClientRect().height + 14 : 52;
    const chromeH = padY + headerH + selectedH + footerH + 14;
    const maxTextareaH = Math.max(120, Math.floor(vh - 44 - chromeH));

    // Collapse textarea momentarily to get exact unwrapped scrollHeight at targetW
    const prevScrollTop = textarea.scrollTop;
    textarea.style.height = '0px';
    const contentH = Math.ceil(textarea.scrollHeight) + 6;
    const finalH = Math.max(110, Math.min(contentH, maxTextareaH));
    textarea.style.height = `${finalH}px`;
    textarea.style.overflowY = contentH > maxTextareaH ? 'auto' : 'hidden';
    textarea.scrollTop = prevScrollTop;

    // Keep explicitly positioned modal inside viewport bounds
    const rect = frame.getBoundingClientRect();
    if (frame.style.top && rect.bottom > vh - 16) {
      const curTop = parseFloat(frame.style.top);
      if (Number.isFinite(curTop)) {
        const nextTop = Math.max(16, curTop - (rect.bottom - (vh - 16)));
        frame.style.top = `${Math.round(nextTop)}px`;
      }
    }
    if (frame.style.left && rect.right > vw - 16) {
      const curLeft = parseFloat(frame.style.left);
      if (Number.isFinite(curLeft)) {
        const nextLeft = Math.max(16, curLeft - (rect.right - (vw - 16)));
        frame.style.left = `${Math.round(nextLeft)}px`;
      }
    }
  }

  enhanceAnnotationModalFrame(frame) {
    if (!frame || frame.dataset.mirbAnnotEnhanced === '1') return;
    frame.dataset.mirbAnnotEnhanced = '1';
    const doc = frame.ownerDocument || document;
    const win = doc.defaultView || window;
    const curSize = this.getAnnotationModalFontSize();
    frame.style.setProperty('--mirb-annot-font-size', `${curSize}px`);

    const header = frame.querySelector('.mobile-ink-md-source-modal-header');
    if (header && !header.querySelector('.mirb-annot-font-ctrl')) {
      const ctrl = doc.createElement('div');
      ctrl.className = 'mirb-annot-font-ctrl';
      const stopDrag = (ev) => {
        ev.stopPropagation();
      };
      ctrl.addEventListener('pointerdown', stopDrag);
      ctrl.addEventListener('mousedown', stopDrag);

      const decBtn = doc.createElement('button');
      decBtn.type = 'button';
      decBtn.className = 'mirb-annot-font-btn';
      decBtn.textContent = 'A−';
      decBtn.title = '缩小批注字体 (Cmd+-)';
      decBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.applyAnnotationModalFontSize(this.getAnnotationModalFontSize() - 1);
      });

      const valBtn = doc.createElement('button');
      valBtn.type = 'button';
      valBtn.className = 'mirb-annot-font-val';
      valBtn.textContent = `${curSize}px`;
      valBtn.title = '点击重置默认字号 (14px / Cmd+0)';
      valBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.applyAnnotationModalFontSize(14);
      });

      const incBtn = doc.createElement('button');
      incBtn.type = 'button';
      incBtn.className = 'mirb-annot-font-btn';
      incBtn.textContent = 'A+';
      incBtn.title = '放大批注字体 (Cmd+=)';
      incBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.applyAnnotationModalFontSize(this.getAnnotationModalFontSize() + 1);
      });

      ctrl.appendChild(decBtn);
      ctrl.appendChild(valBtn);
      ctrl.appendChild(incBtn);
      header.appendChild(ctrl);
    }

    const resizeHandle = frame.querySelector('.mobile-ink-md-source-resize-handle');
    if (resizeHandle) {
      resizeHandle.addEventListener('pointerdown', () => {
        frame.dataset.mirbUserResized = '1';
      }, { passive: true });
    }

    const textarea = frame.querySelector('.mobile-ink-md-source-note-input');
    if (textarea) {
      textarea.addEventListener('input', () => {
        if (frame.dataset.mirbUserResized !== '1') {
          this.autoFitAnnotationModal(frame);
        }
      });
    }

    frame.addEventListener('keydown', (ev) => {
      const mod = ev.metaKey || ev.ctrlKey;
      if (!mod || ev.altKey) return;
      if (ev.key === '=' || ev.key === '+' || ev.code === 'Equal' || ev.code === 'NumpadAdd') {
        ev.preventDefault();
        ev.stopPropagation();
        this.applyAnnotationModalFontSize(this.getAnnotationModalFontSize() + 1);
      } else if (ev.key === '-' || ev.code === 'Minus' || ev.code === 'NumpadSubtract') {
        ev.preventDefault();
        ev.stopPropagation();
        this.applyAnnotationModalFontSize(this.getAnnotationModalFontSize() - 1);
      } else if (ev.key === '0' || ev.code === 'Digit0') {
        ev.preventDefault();
        ev.stopPropagation();
        this.applyAnnotationModalFontSize(14);
      }
    });

    const fit = () => this.autoFitAnnotationModal(frame);
    fit();
    win.requestAnimationFrame(fit);
    win.setTimeout(fit, 50);
    win.setTimeout(fit, 150);
  }

  installAnnotationModalEnhancer() {
    if (!this.annotationModalObservers) this.annotationModalObservers = new Map();
    const size = this.getAnnotationModalFontSize();

    const attachDoc = (doc) => {
      if (!doc || !doc.body || this.annotationModalObservers.has(doc)) return;
      doc.documentElement.style.setProperty('--mirb-annot-font-size', `${size}px`);
      doc.querySelectorAll('.mobile-ink-md-source-modal-frame').forEach((f) => this.enhanceAnnotationModalFrame(f));

      const obs = new MutationObserver((mutations) => {
        const frames = new Set();
        for (const m of mutations) {
          if (m.type === 'attributes') {
            if (m.target && m.target.nodeType === 1 && m.target.matches?.('.mobile-ink-md-source-modal-frame')) {
              frames.add(m.target);
            }
            continue;
          }
          if (m.target && m.target.nodeType === 1) {
            const anc = m.target.closest?.('.mobile-ink-md-source-modal-frame');
            if (anc) frames.add(anc);
          }
          for (const node of m.addedNodes) {
            if (!node || node.nodeType !== 1) continue;
            if (node.matches?.('.mobile-ink-md-source-modal-frame')) {
              frames.add(node);
            } else {
              const anc = node.closest?.('.mobile-ink-md-source-modal-frame');
              if (anc) frames.add(anc);
              node.querySelectorAll?.('.mobile-ink-md-source-modal-frame')?.forEach((f) => frames.add(f));
            }
          }
        }
        for (const f of frames) {
          if (f.querySelector('.mobile-ink-md-source-modal-header') && f.querySelector('.mobile-ink-md-source-note-input')) {
            this.enhanceAnnotationModalFrame(f);
          }
        }
      });
      obs.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
      this.annotationModalObservers.set(doc, obs);
    };

    const attachAllOpenDocs = () => {
      attachDoc(document);
      try {
        this.app.workspace.iterateAllLeaves((leaf) => {
          const d = leaf?.containerEl?.ownerDocument;
          if (d) attachDoc(d);
        });
      } catch (_) {}
    };

    attachAllOpenDocs();
    this.app.workspace.onLayoutReady(() => attachAllOpenDocs());
    this.registerEvent(
      this.app.workspace.on('window-open', (_win, domWin) => {
        if (domWin?.document) attachDoc(domWin.document);
      })
    );
    this.registerEvent(
      this.app.workspace.on('window-close', (_win, domWin) => {
        const doc = domWin?.document;
        const obs = doc && this.annotationModalObservers?.get(doc);
        if (obs) {
          obs.disconnect();
          this.annotationModalObservers.delete(doc);
        }
      })
    );
  }

  cleanupAnnotationModalEnhancer() {
    if (this.annotationModalObservers) {
      for (const [doc, obs] of this.annotationModalObservers.entries()) {
        try { obs.disconnect(); } catch (_) {}
        try {
          doc?.documentElement?.style?.removeProperty('--mirb-annot-font-size');
          doc?.querySelectorAll('.mirb-annot-font-ctrl').forEach((el) => el.remove());
          doc?.querySelectorAll('.mobile-ink-md-source-modal-frame[data-mirb-annot-enhanced]').forEach((el) => {
            delete el.dataset.mirbAnnotEnhanced;
            delete el.dataset.mirbUserResized;
          });
        } catch (_) {}
      }
      this.annotationModalObservers.clear();
    }
  }

  getMobileInkPlugin() {
    return this.app?.plugins?.plugins?.[MOBILE_INK_PLUGIN_ID] ?? null;
  }

  getReadyMobileInk() {
    const mi = this.getMobileInkPlugin();
    if (!mi) return null;
    if (typeof mi.getMdSourceAnnotationsForPath !== 'function') return null;
    if (typeof mi.createMdSourceAnnotation !== 'function') return null;
    if (typeof mi.hasFeature === 'function' && !mi.hasFeature('mdSourceAnnotation')) return null;
    this.ensureMobileInkHook(mi);
    return mi;
  }

  ensureMobileInkHook(mi = this.getMobileInkPlugin()) {
    if (!mi || typeof mi.refreshMdSourceAnnotationViews !== 'function') return;
    if (this.wrappedRefreshRef && this.wrappedRefreshRef.target === mi) return;
    this.restoreMobileInkHook();
    const orig = mi.refreshMdSourceAnnotationViews;
    const self = this;
    const wrapped = function (...args) {
      const res = orig.apply(this, args);
      self.scheduleRefreshAllViews(60, typeof args[0] === 'string' ? args[0] : null);
      return res;
    };
    mi.refreshMdSourceAnnotationViews = wrapped;
    this.origRefreshFn = orig;
    this.wrappedRefreshRef = { target: mi, wrapped };
  }

  restoreMobileInkHook() {
    if (this.wrappedRefreshRef && this.origRefreshFn) {
      const { target, wrapped } = this.wrappedRefreshRef;
      if (target && target.refreshMdSourceAnnotationViews === wrapped) {
        target.refreshMdSourceAnnotationViews = this.origRefreshFn;
      }
    }
    this.wrappedRefreshRef = null;
    this.origRefreshFn = null;
  }

  scheduleRefreshAllViews(delay = 80, targetPath = null) {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      void this.refreshAllOpenViews(targetPath);
    }, delay);
  }

  scheduleTableRefresh(delay = 120) {
    if (this.tableRefreshTimer !== null) window.clearTimeout(this.tableRefreshTimer);
    this.tableRefreshTimer = window.setTimeout(() => {
      this.tableRefreshTimer = null;
      void this.refreshAllGogogaTables();
    }, delay);
  }

  getAllOpenDocs() {
    const docs = [document];
    try {
      const floating = this.app?.workspace?.floatingSplit?.children || [];
      for (const fw of floating) {
        const d = fw?.doc || fw?.win?.document;
        if (d && !docs.includes(d)) docs.push(d);
      }
      this.app?.workspace?.iterateAllLeaves?.((leaf) => {
        const d = leaf?.containerEl?.ownerDocument;
        if (d && !docs.includes(d)) docs.push(d);
      });
    } catch (_) {}
    return docs;
  }

  getActiveDoc() {
    return (typeof activeDocument !== 'undefined' && activeDocument) ? activeDocument : document;
  }

  getActiveWin() {
    const d = this.getActiveDoc();
    return (d && d.defaultView) || (typeof activeWindow !== 'undefined' && activeWindow) || window;
  }

  resolveMarkdownViewForDoc(doc) {
    const targetDoc = doc || this.getActiveDoc();
    const active = this.app?.workspace?.getActiveViewOfType?.(obsidian.MarkdownView) || null;
    if (active && (!active.containerEl?.ownerDocument || active.containerEl.ownerDocument === targetDoc)) {
      return active;
    }
    try {
      for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
        const v = leaf?.view;
        if (v instanceof obsidian.MarkdownView && v.containerEl?.ownerDocument === targetDoc) {
          if (v.containerEl.offsetParent !== null) return v;
        }
      }
    } catch (_) {}
    return active;
  }

  installWorkspaceObserver() {
    if (!this.workspaceObservers) this.workspaceObservers = new Map();
    const attach = (doc) => {
      if (!doc || !doc.body || this.workspaceObservers.has(doc)) return;
      const win = doc.defaultView || window;
      const MO = win.MutationObserver || MutationObserver;
      if (!MO) return;
      const obs = new MO((mutations) => {
        if (this.isMutatingDom) return;
        let shouldRefreshTables = false;
        let shouldSyncPdf = false;
        for (const m of mutations) {
          for (const node of m.addedNodes) {
            if (!node || node.nodeType !== 1) continue;
            if (
              node.classList.contains('mobile-ink-root') ||
              node.classList.contains('mobile-ink-pdf-page-background') ||
              node.classList.contains('mobile-ink-toolbar-dock') ||
              node.classList.contains('mobile-ink-capture-menu') ||
              node.classList.contains('mobile-ink-pdf-text-menu') ||
              node.classList.contains('pdf-viewer-container') ||
              node.classList.contains('pdf-toolbar') ||
              node.matches?.('.workspace-leaf-content[data-type="pdf"]') ||
              node.querySelector?.('.mobile-ink-root, .mobile-ink-pdf-page-background, .mobile-ink-toolbar-dock, .mobile-ink-capture-menu, .mobile-ink-pdf-text-menu, .pdf-viewer-container, .pdf-toolbar')
            ) {
              shouldSyncPdf = true;
            }
            if (node.classList.contains('ggt-format-bar')) {
              this.enhanceGogogaFormatBar(node);
              continue;
            }
            const nestedBar = node.querySelector?.('.ggt-format-bar');
            if (nestedBar) {
              this.enhanceGogogaFormatBar(nestedBar);
            }
            if (node.classList.contains('mobile-ink-md-source-selection-toolbar')) {
              this.enhanceLiveAnnotationToolbar(node);
              continue;
            }
            const nestedLiveBar = node.querySelector?.('.mobile-ink-md-source-selection-toolbar');
            if (nestedLiveBar) {
              this.enhanceLiveAnnotationToolbar(nestedLiveBar);
            }
            if (node.closest?.('.mirb-selection-toolbar, .mobile-ink-md-source-selection-toolbar, .mobile-ink-md-source-table-tooltip')) continue;
            if (node.dataset?.mirbHighlight === '1') continue;
            if (
              node.classList.contains('ggt-lp') ||
              node.classList.contains('ggt-reading') ||
              node.classList.contains('ggt-content') ||
              node.classList.contains('markdown-preview-section') ||
              node.querySelector?.('.ggt-lp, .ggt-reading, .ggt-content')
            ) {
              shouldRefreshTables = true;
            }
          }
        }
        if (shouldRefreshTables) {
          this.scheduleTableRefresh(120);
        }
        if (shouldSyncPdf) {
          this.scheduleSyncPdfViews(90);
        }
      });
      obs.observe(doc.body, { childList: true, subtree: true });
      this.workspaceObservers.set(doc, obs);
      if (doc === document) this.workspaceObserver = obs;
    };

    for (const d of this.getAllOpenDocs()) attach(d);
    if (!this.multiDocWindowEventsBound) {
      this.multiDocWindowEventsBound = true;
      this.registerEvent(
        this.app.workspace.on('window-open', (_win, domWin) => {
          const doc = domWin?.document;
          if (!doc) return;
          attach(doc);
          this.attachGlobalListenersForDoc(doc);
        })
      );
      this.registerEvent(
        this.app.workspace.on('window-close', (_win, domWin) => {
          const doc = domWin?.document;
          if (!doc) return;
          const obs = this.workspaceObservers?.get(doc);
          if (obs) {
            try { obs.disconnect(); } catch (_) {}
            this.workspaceObservers.delete(doc);
          }
          const cleanFn = this.globalListenerCleanups?.get(doc);
          if (cleanFn) {
            try { cleanFn(); } catch (_) {}
            this.globalListenerCleanups.delete(doc);
          }
          if (this.toolbarEl && this.toolbarEl.ownerDocument === doc) {
            this.toolbarEl.remove();
            this.toolbarEl = null;
          }
          if (this.fusedPopoverEl && this.fusedPopoverEl.ownerDocument === doc) {
            this.fusedPopoverEl.remove();
            this.fusedPopoverEl = null;
          }
          if (this.fusedGemPopoverEl && this.fusedGemPopoverEl.ownerDocument === doc) {
            this.fusedGemPopoverEl.remove();
            this.fusedGemPopoverEl = null;
          }
          if (this.nativeSelPillEl && this.nativeSelPillEl.ownerDocument === doc) {
            this.nativeSelPillEl.remove();
            this.nativeSelPillEl = null;
          }
        })
      );
    }
  }

  cleanupAllWorkspaceObservers() {
    if (!this.workspaceObservers) return;
    for (const obs of this.workspaceObservers.values()) {
      try { obs.disconnect(); } catch (_) {}
    }
    this.workspaceObservers.clear();
  }

  cleanupAllGlobalListeners() {
    if (!this.globalListenerCleanups) return;
    for (const fn of this.globalListenerCleanups.values()) {
      try { fn(); } catch (_) {}
    }
    this.globalListenerCleanups.clear();
  }

  findMarkdownViewForElement(el) {
    if (el && typeof el.nodeType === 'number') {
      for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
        const view = leaf.view;
        if (view instanceof obsidian.MarkdownView && view.containerEl?.contains(el)) {
          return view;
        }
      }
      const ownerDoc = el.ownerDocument;
      if (ownerDoc) return this.resolveMarkdownViewForDoc(ownerDoc);
    }
    return this.app.workspace.getActiveViewOfType(obsidian.MarkdownView) || null;
  }

  findReadingSectionRange(view, node) {
    if (!(node instanceof Node)) return null;
    const baseEl = node instanceof Element ? node : node.parentElement;
    const stamped = baseEl?.closest?.('[data-mirb-line-start]');
    if (stamped) {
      const ls = Number(stamped.dataset.mirbLineStart);
      const le = Number(stamped.dataset.mirbLineEnd);
      if (Number.isFinite(ls) && Number.isFinite(le)) {
        return { el: stamped, lineStart: ls, lineEnd: le };
      }
    }
    const sections = view?.previewMode?.renderer?.sections;
    if (Array.isArray(sections)) {
      for (const sec of sections) {
        if (sec?.el instanceof HTMLElement && sec.el.contains(node) && Number.isFinite(sec.lineStart) && Number.isFinite(sec.lineEnd)) {
          return { el: sec.el, lineStart: sec.lineStart, lineEnd: sec.lineEnd };
        }
      }
    }
    return null;
  }

  async refreshAllOpenViews(targetPath = null) {
    const mi = this.getReadyMobileInk();
    if (!mi) return;

    const normTarget = targetPath ? obsidian.normalizePath(targetPath) : '';
    const leaves = this.app.workspace.getLeavesOfType('markdown');
    for (const leaf of leaves) {
      if (leaf.isDeferred) continue;
      const view = leaf.view;
      if (!(view instanceof obsidian.MarkdownView)) continue;
      if (view.containerEl && view.containerEl.offsetParent === null) continue;
      const file = view.file;
      if (!file) continue;
      if (normTarget && obsidian.normalizePath(file.path) !== normTarget) continue;

      const mode = typeof view.getMode === 'function' ? view.getMode() : '';
      if (mode === 'preview') {
        await this.refreshReadingViewContainer(view, mi);
      }
      await this.refreshGogogaTablesInView(view, mi);
    }
  }

  async refreshAllGogogaTables() {
    const mi = this.getReadyMobileInk();
    if (!mi) return;
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      if (leaf.isDeferred) continue;
      const view = leaf.view;
      if (!(view instanceof obsidian.MarkdownView) || !view.file) continue;
      if (view.containerEl && view.containerEl.offsetParent === null) continue;
      const mode = typeof view.getMode === 'function' ? view.getMode() : '';
      if (mode === 'preview') {
        await this.refreshReadingViewContainer(view, mi);
      }
      await this.refreshGogogaTablesInView(view, mi);
    }
  }

  async refreshReadingViewContainer(view, mi) {
    const previewEl = view.containerEl.querySelector('.markdown-preview-view, .markdown-reading-view');
    if (!previewEl || !view.file) return;

    const processedEls = new Set();
    const rendererSections = view.previewMode?.renderer?.sections;
    if (Array.isArray(rendererSections)) {
      for (const sec of rendererSections) {
        if (!(sec?.el instanceof HTMLElement) || !sec.el.isConnected) continue;
        if (!Number.isFinite(sec.lineStart) || !Number.isFinite(sec.lineEnd)) continue;
        sec.el.dataset.mirbLineStart = String(sec.lineStart);
        sec.el.dataset.mirbLineEnd = String(sec.lineEnd);
        sec.el.dataset.mirbSourcePath = view.file.path;
        processedEls.add(sec.el);
        await this.refreshReadingSection(sec.el, view.file.path, { lineStart: sec.lineStart, lineEnd: sec.lineEnd }, mi);
      }
    }

    const stampedSections = Array.from(previewEl.querySelectorAll('[data-mirb-line-start]'));
    for (const sec of stampedSections) {
      if (processedEls.has(sec) || !sec.isConnected) continue;
      const ls = Number(sec.dataset.mirbLineStart);
      const le = Number(sec.dataset.mirbLineEnd);
      if (Number.isFinite(ls) && Number.isFinite(le)) {
        processedEls.add(sec);
        await this.refreshReadingSection(sec, view.file.path, { lineStart: ls, lineEnd: le }, mi);
      }
    }

    if (processedEls.size === 0) {
      const targetRoot = previewEl.querySelector('.markdown-preview-sizer') || previewEl;
      await this.refreshReadingSection(targetRoot, view.file.path, null, mi);
    }
  }

  async refreshReadingSection(sectionEl, sourcePath, info, mi = this.getReadyMobileInk()) {
    if (!mi || !sectionEl?.isConnected || !sourcePath) return;
    const allAnns = (mi.getMdSourceAnnotationsForPath(sourcePath) || []).filter((a) => a && a.isOrphaned !== true);

    let candidateAnns = allAnns;
    if (info && Number.isFinite(info.lineStart) && Number.isFinite(info.lineEnd)) {
      candidateAnns = allAnns.filter((ann) => {
        const nearRange = ann.startLine <= info.lineEnd + 2 && ann.endLine >= info.lineStart - 2;
        if (nearRange) return true;
        // Fallback for drifted coordinates before Mobile Ink reanchors
        return Math.abs(ann.startLine - info.lineStart) <= 45;
      });
    }

    this.applyHighlightsToContainer(sectionEl, candidateAnns, mi, {
      skipGogogaTables: true,
      requireStrongContextForFarLine: info ? [info.lineStart, info.lineEnd] : null,
    });
  }

  async getViewMarkdownText(view, file) {
    const mode = typeof view?.getMode === 'function' ? view.getMode() : '';
    if (mode === 'source' && typeof view?.editor?.getValue === 'function') {
      const editorText = view.editor.getValue();
      if (typeof editorText === 'string' && editorText.length > 0) {
        return editorText;
      }
    }
    if (typeof view?.data === 'string' && view.data.length > 0) {
      return view.data;
    }
    if (file) {
      return await this.app.vault.cachedRead(file);
    }
    return '';
  }

  async refreshGogogaTablesInView(view, mi = this.getReadyMobileInk()) {
    if (!mi || !view?.file) return;
    const file = view.file;
    const allAnns = (mi.getMdSourceAnnotationsForPath(file.path) || []).filter((a) => a && a.isOrphaned !== true);
    if (allAnns.length === 0) {
      if (view.containerEl.querySelector('.mirb-highlight')) {
        view.containerEl.querySelectorAll('.ggt-table').forEach((t) => this.unwrapAllHighlights(t));
      }
      return;
    }
    const tableWraps = Array.from(view.containerEl.querySelectorAll('.ggt-lp, .ggt-reading'));
    if (tableWraps.length === 0) return;

    const fileText = await this.getViewMarkdownText(view, file);
    const { blocks } = parseMarkdownTableBlocks(fileText);

    for (const wrap of tableWraps) {
      const tableEl = wrap.querySelector('.ggt-table');
      if (!tableEl) continue;

      if (allAnns.length === 0 || blocks.length === 0) {
        this.unwrapAllHighlights(tableEl);
        continue;
      }

      const block = matchGogogaTableToBlock(tableEl, blocks, view.containerEl);
      if (!block) continue;

      const blockAnns = allAnns.filter((ann) => ann.startLine >= block.startLine - 3 && ann.endLine <= block.endLine + 3);
      const cellEls = Array.from(tableEl.querySelectorAll('.ggt-cell'));

      const domCells = [];
      const cellContentByKey = new Map();
      const editingKeys = new Set();
      for (const cellEl of cellEls) {
        const contentEl = cellEl.querySelector('.ggt-content');
        if (!contentEl) continue;
        const r = Number(cellEl.dataset.r);
        const c = Number(cellEl.dataset.c);
        const key = `${r}:${c}`;
        if (cellEl.classList.contains('is-editing')) {
          editingKeys.add(key);
          this.unwrapAllHighlights(contentEl);
          continue;
        }
        cellContentByKey.set(key, contentEl);
        domCells.push({
          r,
          c,
          cellNormText: normalizeText(contentEl.textContent || ''),
        });
      }

      const assignments = assignTableBlockAnnotationsToCells(block, blockAnns, domCells, editingKeys);
      for (const [key, contentEl] of cellContentByKey.entries()) {
        const assigned = assignments.get(key) || [];
        if (assigned.length === 0) {
          this.unwrapAllHighlights(contentEl);
          continue;
        }
        const cellAnns = assigned.map((item) => item.ann);
        const hintRatioMap = new Map();
        for (const item of assigned) {
          if (typeof item.hintRatio === 'number') {
            hintRatioMap.set(item.ann.id, item.hintRatio);
          }
        }
        this.applyHighlightsToContainer(contentEl, cellAnns, mi, {
          skipGogogaTables: false,
          isTableCell: true,
          hintRatioMap,
        });
      }
    }
  }

  unwrapAllHighlights(rootEl) {
    if (!rootEl) return;
    const prevGuard = this.isMutatingDom;
    this.isMutatingDom = true;
    try {
      const spans = Array.from(rootEl.querySelectorAll('span[data-mirb-highlight="1"]'));
      for (const span of spans) {
        const parent = span.parentNode;
        if (!parent) continue;
        while (span.firstChild) {
          parent.insertBefore(span.firstChild, span);
        }
        parent.removeChild(span);
        parent.normalize();
      }
    } finally {
      this.isMutatingDom = prevGuard;
    }
  }

  applyHighlightsToContainer(containerEl, annotations, mi, options = {}) {
    const prevGuard = this.isMutatingDom;
    this.isMutatingDom = true;
    try {
      this.unwrapAllHighlights(containerEl);
      if (!annotations || annotations.length === 0) return;

      const textNodes = [];
      const ownerDoc = containerEl.ownerDocument || document;
      const walker = ownerDoc.createTreeWalker(containerEl, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          if (parent.closest('svg, style, script, .katex-mathml, .ggt-input, .ggt-format-bar, .table-col-drag-handle, .table-row-drag-handle, .copy-code-button, .mirb-selection-toolbar, .mobile-ink-md-source-selection-toolbar')) {
            return NodeFilter.FILTER_REJECT;
          }
          if (options.skipGogogaTables && parent.closest('.ggt, .ggt-reading, .ggt-lp')) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });

      let cur;
      while ((cur = walker.nextNode())) {
        textNodes.push(cur);
      }
      if (textNodes.length === 0) return;

      let domNormVis = '';
      const charRefs = [];
      let inWs = false;

      for (const node of textNodes) {
        const val = node.nodeValue || '';
        for (let offset = 0; offset < val.length; offset++) {
          const ch = val[offset];
          if (ZERO_WIDTH_RE.test(ch)) continue;
          if (WS_RE.test(ch)) {
            if (domNormVis.length === 0) continue;
            if (!inWs) {
              domNormVis += ' ';
              charRefs.push({ node, start: offset, end: offset + 1 });
              inWs = true;
            } else {
              const last = charRefs[charRefs.length - 1];
              if (last.node === node) last.end = offset + 1;
            }
            continue;
          }
          inWs = false;
          domNormVis += ch;
          charRefs.push({ node, start: offset, end: offset + 1 });
        }
      }
      if (domNormVis.endsWith(' ')) {
        domNormVis = domNormVis.slice(0, -1);
        charRefs.pop();
      }
      if (!domNormVis) return;

      const sorted = [...annotations].sort((a, b) => (a.startLine - b.startLine) || (a.startChar - b.startChar));
      const occupiedRanges = [];
      const toWrap = [];

      for (const ann of sorted) {
        let needleVis = buildVisibleMap(ann.selectedText || '').normVis;
        if (!needleVis) continue;
        const rawBefore = options.isTableCell ? trimCellContext(ann.contextBefore || '', 'before') : (ann.contextBefore || '');
        const rawAfter = options.isTableCell ? trimCellContext(ann.contextAfter || '', 'after') : (ann.contextAfter || '');
        const beforeVis = buildVisibleMap(rawBefore).normVis.slice(-40);
        const afterVis = buildVisibleMap(rawAfter).normVis.slice(0, 40);
        const hintRatio = options.hintRatioMap?.get(ann.id) ?? null;

        let match = findBestMatchInNormalized(domNormVis, needleVis, beforeVis, afterVis, hintRatio, occupiedRanges);
        if (!match && /^[.\s)\]]+/.test(needleVis)) {
          const strippedNeedle = needleVis.replace(/^[.\s)\]]+/, '');
          if (strippedNeedle.length >= 2) {
            match = findBestMatchInNormalized(domNormVis, strippedNeedle, beforeVis, afterVis, hintRatio, occupiedRanges);
          }
        }
        if (!match) continue;

        if (options.requireStrongContextForFarLine) {
          const [ls, le] = options.requireStrongContextForFarLine;
          const inSection = ann.startLine <= le + 2 && ann.endLine >= ls - 2;
          if (!inSection && match.score < 8) continue;
        }

        occupiedRanges.push({ start: match.start, end: match.end });
        toWrap.push({ ann, start: match.start, end: match.end });
      }

      if (toWrap.length === 0) return;

      // Collect per-node slices in reverse document order so node splitting doesn't shift earlier offsets
      const nodeSegments = new Map();
      for (const item of toWrap) {
        for (let k = item.start; k < item.end; k++) {
          const ref = charRefs[k];
          if (!ref) continue;
          let list = nodeSegments.get(ref.node);
          if (!list) {
            list = [];
            nodeSegments.set(ref.node, list);
          }
          const last = list[list.length - 1];
          if (last && last.ann === item.ann && last.end === ref.start) {
            last.end = ref.end;
          } else {
            list.push({ ann: item.ann, start: ref.start, end: ref.end });
          }
        }
      }

      for (const [node, segs] of nodeSegments.entries()) {
        if (!node.isConnected) continue;
        segs.sort((a, b) => b.start - a.start);
        let curNode = node;
        for (const seg of segs) {
          const textLen = curNode.nodeValue.length;
          const s = Math.max(0, Math.min(textLen, seg.start));
          const e = Math.max(s, Math.min(textLen, seg.end));
          if (e <= s) continue;

          if (e < curNode.nodeValue.length) {
            curNode.splitText(e);
          }
          const targetNode = s > 0 ? curNode.splitText(s) : curNode;
          const span = this.createHighlightSpan(seg.ann, mi, ownerDoc);
          targetNode.parentNode.insertBefore(span, targetNode);
          span.appendChild(targetNode);
        }
      }
    } finally {
      this.isMutatingDom = prevGuard;
    }
  }

  createHighlightSpan(ann, mi, targetDoc = document) {
    const ownerDoc = targetDoc || document;
    const span = ownerDoc.createElement('span');
    const cls = typeof mi.getMdSourceAnnotationClassName === 'function'
      ? mi.getMdSourceAnnotationClassName(ann, 'mirb-highlight')
      : [
          'mobile-ink-md-source-annotation',
          `mobile-ink-md-source-annotation-${ann.kind || 'highlight'}`,
          ann.mindMapLinkOnly ? 'is-mindmap-link-only' : '',
          'mirb-highlight',
        ].filter(Boolean).join(' ');
    span.className = cls;
    span.dataset.mirbHighlight = '1';
    span.dataset.mobileInkMdSourceAnnotationId = ann.id;

    const style = typeof mi.getMdSourceAnnotationStyle === 'function'
      ? mi.getMdSourceAnnotationStyle(ann)
      : `--mobile-ink-md-source-color:${ann.color || PRESET_COLORS[0]};`;
    span.setAttribute('style', style);

    const refs = typeof mi.getMindMapSourceReferences === 'function'
      ? mi.getMindMapSourceReferences(ann.id)
      : [];
    if (refs && refs.length > 0) {
      span.dataset.mobileInkMindmapRefCount = String(refs.length);
      span.setAttribute('title', `${refs.length} 个思维导图引用此处`);
    }
    return span;
  }

  createToolbar(targetDoc = document) {
    const ownerDoc = targetDoc || document;
    const bar = ownerDoc.createElement('div');
    bar.className = 'mirb-selection-toolbar';

    const preventSteal = (ev) => {
      ev.stopPropagation();
      if (ev.target && ev.target.tagName === 'INPUT' && ev.target.type === 'color') return;
      ev.preventDefault();
    };
    bar.addEventListener('pointerdown', preventSteal);
    bar.addEventListener('mousedown', preventSteal);

    const addActionBtn = (iconName, label, kind) => {
      const btn = bar.createEl('button', {
        cls: 'mobile-ink-md-source-selection-button',
        attr: { type: 'button', 'aria-label': label, title: label },
      });
      obsidian.setIcon(btn, iconName);
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (kind === 'note') {
          this.openNoteModalForPending();
        } else {
          void this.commitPendingAnnotation(kind, this.activeColor, '');
        }
      });
    };

    addActionBtn('highlighter', '高亮', 'highlight');
    addActionBtn('underline', '下划线', 'underline');
    addActionBtn('message-square-plus', '批注', 'note');

    bar.createDiv({ cls: 'mobile-ink-md-source-selection-divider' });

    const colorsWrap = bar.createDiv({ cls: 'mobile-ink-md-source-selection-colors' });
    this.colorButtons = [];

    for (const color of PRESET_COLORS) {
      const btn = colorsWrap.createEl('button', {
        cls: 'mobile-ink-md-source-selection-color',
        attr: { type: 'button', 'aria-label': color, title: color },
      });
      btn.style.setProperty('--mobile-ink-md-source-color', color);
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.activeColor = color;
        this.syncToolbarColorState();
      });
      this.colorButtons.push({ btn, color });
    }

    const paletteBtn = colorsWrap.createEl('button', {
      cls: 'mobile-ink-md-source-selection-color mobile-ink-md-source-selection-color-palette',
      attr: { type: 'button', 'aria-label': '自定义颜色', title: '自定义颜色' },
    });
    const colorInput = paletteBtn.createEl('input', {
      cls: 'mirb-selection-color-input',
      attr: { type: 'color', 'aria-label': '自定义颜色' },
    });
    colorInput.value = this.activeColor;
    colorInput.addEventListener('input', () => {
      this.activeColor = colorInput.value;
      this.syncToolbarColorState();
    });
    colorInput.addEventListener('change', () => {
      this.activeColor = colorInput.value;
      this.syncToolbarColorState();
    });

    this.paletteBtn = paletteBtn;
    this.colorInput = colorInput;
    this.syncToolbarColorState();

    // Fused font color button (A ▾) so Popout Window toolbars also support inline font coloring
    const fcDiv = bar.createDiv({ cls: 'mobile-ink-md-source-selection-divider mirb-fused-item' });
    fcDiv.dataset.mirbFcDivider = '1';
    const fcWrap = bar.createDiv({ cls: 'mirb-fused-fc-wrap mirb-fused-item' });
    fcWrap.addEventListener('pointerdown', preventSteal);
    fcWrap.addEventListener('mousedown', preventSteal);
    fcWrap.addEventListener('mouseenter', () => {
      if (this.fusedHideTimer !== null) {
        window.clearTimeout(this.fusedHideTimer);
        this.fusedHideTimer = null;
      }
      this.openFusedFontColorPopover(fcWrap);
    });
    fcWrap.addEventListener('mouseleave', () => {
      this.scheduleCloseFusedPopover(180);
    });
    const fcBtn = fcWrap.createEl('button', {
      cls: 'mobile-ink-md-source-selection-button mirb-fused-fc-btn',
      attr: { type: 'button', 'aria-label': '改变字体颜色', title: '改变字体颜色（点击直接应用当前色）' },
    });
    const fcLetter = fcBtn.createSpan({ cls: 'mirb-fc-letter', text: 'A' });
    fcLetter.setAttribute('aria-hidden', 'true');
    const fcBar = fcBtn.createSpan({ cls: 'mirb-fc-bar' });
    fcBar.style.background = this.getEditingToolbarFontColor();
    fcBtn.addEventListener('pointerdown', preventSteal);
    fcBtn.addEventListener('mousedown', preventSteal);
    fcBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.applyEditingToolbarFontColor(this.getEditingToolbarFontColor(), this.pendingSelection?.view || null);
    });
    const fcCaret = fcWrap.createEl('button', {
      cls: 'mirb-fused-fc-caret',
      attr: { type: 'button', 'aria-label': '选择字体颜色', title: '展开字体色板' },
      text: '▾',
    });
    fcCaret.addEventListener('pointerdown', preventSteal);
    fcCaret.addEventListener('mousedown', preventSteal);
    fcCaret.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.toggleFusedFontColorPopover(fcWrap);
    });

    ownerDoc.body.appendChild(bar);
    this.toolbarEl = bar;
  }

  syncToolbarColorState() {
    const lower = (this.activeColor || '').toLowerCase();
    for (const { btn, color } of this.colorButtons) {
      btn.toggleClass('is-active', color.toLowerCase() === lower);
    }
    if (this.paletteBtn) {
      const isPreset = PRESET_COLORS.some((c) => c.toLowerCase() === lower);
      this.paletteBtn.toggleClass('is-active', !isPreset);
      if (!isPreset) {
        this.paletteBtn.style.setProperty('--mobile-ink-md-source-color', this.activeColor);
      }
    }
    if (this.colorInput && /^#[0-9a-f]{6}$/i.test(this.activeColor)) {
      this.colorInput.value = this.activeColor;
    }
    for (const d of this.getAllOpenDocs()) {
      d.querySelectorAll('.ggt-format-bar .mirb-ggt-color-dot').forEach((dot) => {
        dot.style.setProperty('--mirb-accent-color', this.activeColor);
      });
    }
  }

  enhanceGogogaFormatBar(bar) {
    if (!(bar instanceof HTMLElement) || !bar.isConnected) return;
    const mi = this.getReadyMobileInk();
    if (!mi) return;
    if (typeof mi.isMdSourceSelectionToolbarEnabled === 'function' && !mi.isMdSourceSelectionToolbarEnabled()) {
      return;
    }
    if (bar.dataset.mirbEnhanced === '1') {
      bar.querySelectorAll('.mirb-ggt-color-dot').forEach((dot) => {
        dot.style.setProperty('--mirb-accent-color', this.activeColor);
      });
      this.attachFusedGeminiControl(bar, true);
      return;
    }
    bar.dataset.mirbEnhanced = '1';

    const sep = document.createElement('span');
    sep.className = 'ggt-format-sep mirb-ggt-sep';
    bar.appendChild(sep);

    const preventSteal = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    };

    const hlBtn = document.createElement('button');
    hlBtn.type = 'button';
    hlBtn.className = 'ggt-format-btn mirb-ggt-btn is-mirb-highlight';
    hlBtn.setAttribute('aria-label', 'Mobile Ink 原文高亮（不改原文）');
    hlBtn.title = 'Mobile Ink 原文高亮（不改原文）';
    obsidian.setIcon(hlBtn, 'highlighter');
    const dot = document.createElement('span');
    dot.className = 'mirb-ggt-color-dot';
    dot.style.setProperty('--mirb-accent-color', this.activeColor);
    hlBtn.appendChild(dot);
    hlBtn.addEventListener('pointerdown', preventSteal);
    hlBtn.addEventListener('mousedown', preventSteal);
    hlBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const captured = this.captureCurrentSelection(null) || this.pendingSelection;
      if (!captured) return;
      this.pendingSelection = captured;
      void this.commitPendingAnnotation('highlight', this.activeColor, '');
    });
    bar.appendChild(hlBtn);

    const noteBtn = document.createElement('button');
    noteBtn.type = 'button';
    noteBtn.className = 'ggt-format-btn mirb-ggt-btn is-mirb-note';
    noteBtn.setAttribute('aria-label', 'Mobile Ink 原文批注（不改原文）');
    noteBtn.title = 'Mobile Ink 原文批注（不改原文）';
    obsidian.setIcon(noteBtn, 'message-square-plus');
    noteBtn.addEventListener('pointerdown', preventSteal);
    noteBtn.addEventListener('mousedown', preventSteal);
    noteBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const captured = this.captureCurrentSelection(null) || this.pendingSelection;
      if (!captured) return;
      this.pendingSelection = captured;
      this.openNoteModalForPending();
    });
    bar.appendChild(noteBtn);
    this.attachFusedGeminiControl(bar, true);
  }

  getEditingToolbarPlugin() {
    return this.app?.plugins?.plugins?.[EDITING_TOOLBAR_PLUGIN_ID] ?? null;
  }

  getEditingToolbarFontColor() {
    const et = this.getEditingToolbarPlugin();
    const color = et?.settings?.cMenuFontColor;
    return typeof color === 'string' && color.trim() ? color.trim() : '#C95D63';
  }

  getEditingToolbarPalette() {
    const et = this.getEditingToolbarPlugin();
    const s = et?.settings || {};
    const raw = [
      s.custom_fc1,
      s.custom_fc2,
      s.custom_fc3,
      s.custom_fc4,
      s.custom_fc5,
      ...FALLBACK_FONT_COLORS,
    ];
    const seen = new Set();
    const out = [];
    for (const c of raw) {
      if (typeof c !== 'string') continue;
      const trimmed = c.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(trimmed);
      if (out.length >= 9) break;
    }
    return out;
  }

  syncFusedFontColorBars(color = this.getEditingToolbarFontColor()) {
    for (const d of this.getAllOpenDocs()) {
      d.querySelectorAll('.mirb-fc-bar').forEach((el) => {
        el.style.background = color;
      });
      d.querySelectorAll('#change-font-color-icon').forEach((el) => {
        el.setAttribute('fill', color);
        el.style.fill = color;
      });
    }
  }

  applyEditingToolbarFontColor(color, preferredView = null) {
    const targetColor = (typeof color === 'string' && color.trim()) ? color.trim() : this.getEditingToolbarFontColor();
    const et = this.getEditingToolbarPlugin();
    if (et?.settings) {
      et.settings.cMenuFontColor = targetColor;
    }
    this.syncFusedFontColorBars(targetColor);
    this.closeFusedFontColorPopover();

    const view = preferredView || this.pendingSelection?.view || this.resolveMarkdownViewForDoc(this.getActiveDoc());
    const editor = view?.editor;
    if (view && view.containerEl?.ownerDocument && view.containerEl.ownerDocument !== document && editor && editor.getSelection?.()) {
      const sel = editor.getSelection();
      const replaced = sel.split('\n').map((line) => (
        line.trim() ? `<font color="${targetColor}">${line}</font>` : line
      )).join('\n');
      editor.replaceSelection(replaced);
    } else {
      const executed = this.app?.commands?.executeCommandById?.('editing-toolbar:change-font-color');
      if (!executed && editor && editor.getSelection?.()) {
        const sel = editor.getSelection();
        const replaced = sel.split('\n').map((line) => (
          line.trim() ? `<font color="${targetColor}">${line}</font>` : line
        )).join('\n');
        editor.replaceSelection(replaced);
      }
    }
    if (et && typeof et.saveSettings === 'function') {
      Promise.resolve(et.saveSettings()).catch(() => {});
    }
  }

  clearEditingToolbarFontColor(preferredView = null) {
    this.closeFusedFontColorPopover();
    const view = preferredView || this.pendingSelection?.view || this.resolveMarkdownViewForDoc(this.getActiveDoc());
    const editor = view?.editor;
    if (!editor) return;
    const sel = editor.getSelection();
    if (!sel) return;

    const stripFontTags = (text) => {
      let cur = text;
      let prev = null;
      while (cur !== prev) {
        prev = cur;
        cur = cur.replace(/<font\b[^>]*>([\s\S]*?)<\/font>/gi, '$1');
      }
      return cur.replace(/<\/?font\b[^>]*>/gi, '');
    };

    if (/<\/?font\b/i.test(sel)) {
      editor.replaceSelection(stripFontTags(sel));
      return;
    }

    const from = editor.getCursor('from');
    const to = editor.getCursor('to');
    if (from.line === to.line) {
      const lineText = editor.getLine(from.line);
      const before = lineText.slice(0, from.ch);
      const after = lineText.slice(to.ch);
      const openMatch = before.match(/<font\b[^>]*>$/i);
      const closeMatch = after.match(/^<\/font>/i);
      if (openMatch && closeMatch) {
        editor.replaceRange(
          sel,
          { line: from.line, ch: from.ch - openMatch[0].length },
          { line: to.line, ch: to.ch + closeMatch[0].length }
        );
        return;
      }
    }
    new obsidian.Notice('选区中未检测到字体颜色标签');
  }

  hideBoldButtonInLiveToolbar(bar) {
    if (!(bar instanceof HTMLElement)) return;
    const btns = bar.querySelectorAll('button.mobile-ink-md-source-selection-button');
    for (const btn of btns) {
      if (btn.classList.contains('mirb-fused-item') || btn.closest('.mirb-fused-item')) continue;
      const label = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('title') || ''}`;
      const isBold = /加粗|bold/i.test(label) || !!btn.querySelector('svg.lucide-bold');
      if (isBold) {
        btn.classList.add('mirb-hidden-bold-btn');
      }
    }
  }

  clampLiveToolbarToViewport(bar) {
    if (!bar || bar.nodeType !== 1 || !bar.isConnected) return;
    if (bar.style.display === 'none' || bar.offsetParent === null) return;
    const win = bar.ownerDocument?.defaultView || window;
    const rect = bar.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const maxLeft = Math.max(8, win.innerWidth - rect.width - 8);
    if (rect.left > maxLeft) {
      bar.style.left = `${Math.round(maxLeft)}px`;
    } else if (rect.left < 8) {
      bar.style.left = '8px';
    }
  }

  syncAllLiveAnnotationToolbars() {
    for (const d of this.getAllOpenDocs()) {
      d.querySelectorAll('.mobile-ink-md-source-selection-toolbar').forEach((bar) => {
        this.enhanceLiveAnnotationToolbar(bar);
      });
    }
  }

  captureAskGeminiSelection(askPlugin, pendingSel = null) {
    if (pendingSel?.selectedText) {
      return {
        text: pendingSel.selectedText,
        line: pendingSel.lineStart ?? null,
        endLine: pendingSel.lineEnd ?? pendingSel.lineStart ?? null,
        source: pendingSel.mode || 'mirb',
      };
    }
    if (askPlugin && typeof askPlugin.getSelectedTextAndCursorLine === 'function') {
      const live = askPlugin.getSelectedTextAndCursorLine();
      if (live && live.text) return live;
    }
    return null;
  }

  attachFusedGeminiControl(bar, isReadingToolbar = false) {
    if (!(bar instanceof HTMLElement) || !bar.isConnected) return;
    if (!this.app?.plugins?.plugins?.[ASK_GEMINI_PLUGIN_ID]) return;
    if (bar.querySelector('.mirb-fused-gem-wrap')) return;

    const preventSteal = (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
    };

    const isGgtBar = bar.classList.contains('ggt-format-bar');
    const div2 = document.createElement(isGgtBar ? 'span' : 'div');
    div2.className = isGgtBar
      ? 'ggt-format-sep mirb-ggt-sep mirb-fused-item'
      : 'mobile-ink-md-source-selection-divider mirb-fused-item';
    bar.appendChild(div2);

    const gemWrap = document.createElement('div');
    gemWrap.className = 'mirb-fused-gem-wrap mirb-fused-item';
    gemWrap.addEventListener('pointerdown', preventSteal);
    gemWrap.addEventListener('mousedown', preventSteal);
    gemWrap.addEventListener('mouseenter', () => {
      if (this.fusedGemHideTimer !== null) {
        window.clearTimeout(this.fusedGemHideTimer);
        this.fusedGemHideTimer = null;
      }
      void this.openFusedGeminiPopover(gemWrap, isReadingToolbar ? this.pendingSelection : null);
    });
    gemWrap.addEventListener('mouseleave', () => {
      this.scheduleCloseFusedGeminiPopover(320);
    });

    const gemBtn = document.createElement('button');
    gemBtn.type = 'button';
    gemBtn.className = isGgtBar ? 'ggt-format-btn mirb-ggt-btn mirb-fused-gemini-btn' : 'mobile-ink-md-source-selection-button mirb-fused-gemini-btn';
    gemBtn.setAttribute('aria-label', '填入 OmniChat');
    gemBtn.title = '填入 OmniChat 当前对话（悬停或点▾选标签页与快捷提问）';
    obsidian.setIcon(gemBtn, 'sparkles');
    gemBtn.addEventListener('pointerdown', preventSteal);
    gemBtn.addEventListener('mousedown', preventSteal);
    gemBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.closeFusedFontColorPopover();
      this.closeFusedGeminiPopover();
      const askPlugin = this.app?.plugins?.plugins?.[ASK_GEMINI_PLUGIN_ID];
      const captured = this.captureAskGeminiSelection(askPlugin, isReadingToolbar ? this.pendingSelection : null);
      if (askPlugin && typeof askPlugin.sendToOmniChat === 'function') {
        void askPlugin.sendToOmniChat({ autoSubmit: false, suffix: askPlugin.settings?.defaultSuffix || '', captured });
      } else {
        this.app?.commands?.executeCommandById?.('ask-gemini:send-to-omnichat');
      }
    });

    const gemCaret = document.createElement('button');
    gemCaret.type = 'button';
    gemCaret.className = 'mirb-fused-fc-caret mirb-fused-gem-caret';
    gemCaret.setAttribute('aria-label', '选择 OmniChat 对话');
    gemCaret.title = '选择发送到的 OmniChat 标签页或快捷提问';
    gemCaret.textContent = '▾';
    gemCaret.addEventListener('pointerdown', preventSteal);
    gemCaret.addEventListener('mousedown', preventSteal);
    gemCaret.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.toggleFusedGeminiPopover(gemWrap, isReadingToolbar ? this.pendingSelection : null);
    });

    gemWrap.appendChild(gemBtn);
    gemWrap.appendChild(gemCaret);
    bar.appendChild(gemWrap);
  }

  enhanceLiveAnnotationToolbar(bar) {
    if (!(bar instanceof HTMLElement) || !bar.isConnected) return;
    this.hideBoldButtonInLiveToolbar(bar);

    const preventSteal = (ev) => {
      ev.stopPropagation();
      if (ev.target instanceof HTMLInputElement && ev.target.type === 'color') return;
      ev.preventDefault();
    };

    if (!bar.querySelector('.mirb-fused-fc-wrap')) {
      bar.dataset.mirbFused = '1';
      const div1 = document.createElement('div');
      div1.className = 'mobile-ink-md-source-selection-divider mirb-fused-item';
      bar.appendChild(div1);

    const fcWrap = document.createElement('div');
    fcWrap.className = 'mirb-fused-fc-wrap mirb-fused-item';
    fcWrap.addEventListener('pointerdown', preventSteal);
    fcWrap.addEventListener('mousedown', preventSteal);
    fcWrap.addEventListener('mouseenter', () => {
      if (this.fusedHideTimer !== null) {
        window.clearTimeout(this.fusedHideTimer);
        this.fusedHideTimer = null;
      }
      this.openFusedFontColorPopover(fcWrap);
    });
    fcWrap.addEventListener('mouseleave', () => {
      this.scheduleCloseFusedPopover(180);
    });

    const fcBtn = document.createElement('button');
    fcBtn.type = 'button';
    fcBtn.className = 'mobile-ink-md-source-selection-button mirb-fused-fc-btn';
    fcBtn.setAttribute('aria-label', '改变字体颜色');
    fcBtn.title = '改变字体颜色（点击直接应用当前色）';
    const letter = document.createElement('span');
    letter.className = 'mirb-fc-letter';
    letter.textContent = 'A';
    const colorBar = document.createElement('span');
    colorBar.className = 'mirb-fc-bar';
    colorBar.style.background = this.getEditingToolbarFontColor();
    fcBtn.appendChild(letter);
    fcBtn.appendChild(colorBar);
    fcBtn.addEventListener('pointerdown', preventSteal);
    fcBtn.addEventListener('mousedown', preventSteal);
    fcBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.applyEditingToolbarFontColor(this.getEditingToolbarFontColor());
    });

    const caretBtn = document.createElement('button');
    caretBtn.type = 'button';
    caretBtn.className = 'mirb-fused-fc-caret';
    caretBtn.setAttribute('aria-label', '选择字体颜色');
    caretBtn.title = '展开字体色板';
    caretBtn.textContent = '▾';
    caretBtn.addEventListener('pointerdown', preventSteal);
    caretBtn.addEventListener('mousedown', preventSteal);
    caretBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.toggleFusedFontColorPopover(fcWrap);
    });

    fcWrap.appendChild(fcBtn);
    fcWrap.appendChild(caretBtn);
    bar.appendChild(fcWrap);
    }

    this.attachFusedGeminiControl(bar, false);

    if (bar.dataset.mirbClickGuard !== '1') {
      bar.dataset.mirbClickGuard = '1';
      bar.addEventListener('click', (ev) => {
        const target = ev.target instanceof Element ? ev.target : null;
        if (!target) return;
        if (target.closest('.mobile-ink-md-source-selection-color, .mirb-fused-fc-caret, input[type="color"]')) {
          return;
        }
        if (target.closest('button')) {
          this.liveToolbarDismissed = true;
          this.liveToolbarGuardForced = false;
        }
      }, true);
    }

    if (this.observedLiveToolbar !== bar) {
      if (this.liveToolbarObserver) {
        this.liveToolbarObserver.disconnect();
      }
      this.observedLiveToolbar = bar;
      this.liveToolbarObserver = new MutationObserver(() => {
        if (this.isRestoringLiveToolbar) return;
        this.hideBoldButtonInLiveToolbar(bar);
        const isHidden = bar.style.display === 'none' || bar.offsetParent === null;
        if (isHidden) {
          const canRestore = this.liveToolbarWasVisible
            && !this.liveToolbarDismissed
            && !document.querySelector('.modal-container')
            && this.hasActiveLiveEditorSelection();
          if (canRestore) {
            this.isRestoringLiveToolbar = true;
            try {
              bar.style.display = this.lastLiveToolbarDisplay || 'flex';
              if (bar.style.visibility === 'hidden') {
                bar.style.visibility = 'visible';
              }
              this.liveToolbarGuardForced = true;
              this.liveToolbarObserver?.takeRecords();
            } finally {
              this.isRestoringLiveToolbar = false;
            }
            window.requestAnimationFrame(() => this.clampLiveToolbarToViewport(bar));
            return;
          }
          this.liveToolbarWasVisible = false;
          this.liveToolbarGuardForced = false;
          this.closeFusedFontColorPopover();
          this.closeFusedGeminiPopover();
        } else {
          this.liveToolbarWasVisible = true;
          this.liveToolbarDismissed = false;
          this.liveToolbarGuardForced = false;
          if (bar.style.display && bar.style.display !== 'none') {
            this.lastLiveToolbarDisplay = bar.style.display;
          }
          const activeView = this.app.workspace.getActiveViewOfType(obsidian.MarkdownView);
          this.liveScrollOrigins = this.recordScrollOrigin(activeView?.containerEl);
          this.attachFusedGeminiControl(bar, false);
          this.syncFusedFontColorBars();
          window.requestAnimationFrame(() => this.clampLiveToolbarToViewport(bar));
        }
      });
      this.liveToolbarObserver.observe(bar, {
        attributes: true,
        attributeFilter: ['style', 'class'],
        childList: true,
      });
    }

    this.syncFusedFontColorBars();
    window.requestAnimationFrame(() => this.clampLiveToolbarToViewport(bar));
  }

  recordScrollOrigin(viewEl) {
    const origins = new Map();
    origins.set(document, window.scrollY || document.documentElement?.scrollTop || 0);
    if (viewEl instanceof HTMLElement) {
      const scrollers = viewEl.querySelectorAll('.cm-scroller, .markdown-preview-view, .markdown-reading-view');
      for (const sc of scrollers) {
        origins.set(sc, sc.scrollTop);
      }
    }
    return origins;
  }

  hasExceededScrollThreshold(origins, target, threshold = 30) {
    if (!origins) return true;
    const key = (target === document || target === window) ? document : target;
    const curTop = key === document
      ? (window.scrollY || document.documentElement?.scrollTop || 0)
      : (key instanceof HTMLElement ? key.scrollTop : 0);
    if (!origins.has(key)) {
      origins.set(key, curTop);
      return false;
    }
    return Math.abs(curTop - origins.get(key)) >= threshold;
  }

  hasActiveLiveEditorSelection() {
    const view = this.app.workspace.getActiveViewOfType(obsidian.MarkdownView);
    if (!view) return false;
    const mode = typeof view.getMode === 'function' ? view.getMode() : '';
    if (mode !== 'source') return false;
    try {
      const editor = view.editor;
      if (editor && typeof editor.somethingSelected === 'function' && editor.somethingSelected()) {
        const text = typeof editor.getSelection === 'function' ? editor.getSelection() : '';
        if (text && text.trim().length > 0) return true;
      }
    } catch {}
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
      const anchor = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
      if (anchor && view.containerEl?.contains(anchor) && anchor.closest('.cm-content')) {
        return true;
      }
    }
    return false;
  }

  dismissLiveToolbar(forceHide = false) {
    this.liveToolbarDismissed = true;
    this.liveScrollOrigins = null;
    if (forceHide && this.liveToolbarGuardForced && this.observedLiveToolbar?.isConnected) {
      this.isRestoringLiveToolbar = true;
      try {
        this.observedLiveToolbar.style.display = 'none';
        this.liveToolbarObserver?.takeRecords();
      } finally {
        this.isRestoringLiveToolbar = false;
      }
      this.liveToolbarWasVisible = false;
      this.liveToolbarGuardForced = false;
      this.closeFusedFontColorPopover();
      this.closeFusedGeminiPopover();
    }
  }

  ensureFusedPopoverEl(targetDoc = document) {
    const ownerDoc = targetDoc || document;
    if (this.fusedPopoverEl && this.fusedPopoverEl.isConnected && this.fusedPopoverEl.ownerDocument === ownerDoc) {
      return this.fusedPopoverEl;
    }
    if (this.fusedPopoverEl) {
      try { this.fusedPopoverEl.remove(); } catch (_) {}
      this.fusedPopoverEl = null;
    }
    const pop = ownerDoc.createElement('div');
    pop.className = 'mirb-fc-popover';
    const preventSteal = (ev) => {
      ev.stopPropagation();
      if (ev.target && ev.target.tagName === 'INPUT' && ev.target.type === 'color') return;
      ev.preventDefault();
    };
    pop.addEventListener('pointerdown', preventSteal);
    pop.addEventListener('mousedown', preventSteal);
    pop.addEventListener('mouseenter', () => {
      if (this.fusedHideTimer !== null) {
        window.clearTimeout(this.fusedHideTimer);
        this.fusedHideTimer = null;
      }
    });
    pop.addEventListener('mouseleave', () => {
      this.scheduleCloseFusedPopover(180);
    });
    ownerDoc.body.appendChild(pop);
    this.fusedPopoverEl = pop;
    return pop;
  }

  openFusedFontColorPopover(anchorEl) {
    if (!anchorEl || anchorEl.nodeType !== 1 || !anchorEl.isConnected) return;
    const ownerDoc = anchorEl.ownerDocument || document;
    const ownerWin = ownerDoc.defaultView || window;
    this.closeFusedGeminiPopover();
    if (this.fusedHideTimer !== null) {
      window.clearTimeout(this.fusedHideTimer);
      this.fusedHideTimer = null;
    }
    const pop = this.ensureFusedPopoverEl(ownerDoc);
    this.fusedPopoverAnchor = anchorEl;
    pop.empty();

    const activeLower = this.getEditingToolbarFontColor().toLowerCase();
    const palette = this.getEditingToolbarPalette();

    const grid = pop.createDiv({ cls: 'mirb-fc-popover-grid' });
    for (const color of palette) {
      const btn = grid.createEl('button', {
        cls: 'mirb-fc-swatch',
        attr: { type: 'button', 'aria-label': color, title: color },
      });
      btn.style.background = color;
      if (color.toLowerCase() === activeLower) {
        btn.addClass('is-active');
      }
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.applyEditingToolbarFontColor(color, this.pendingSelection?.view || this.resolveMarkdownViewForDoc(ownerDoc));
      });
    }

    const tools = pop.createDiv({ cls: 'mirb-fc-popover-tools' });

    const wheelBtn = tools.createEl('button', {
      cls: 'mirb-fc-swatch mirb-fc-wheel',
      attr: { type: 'button', 'aria-label': '自定义字体颜色', title: '自定义字体颜色' },
    });
    const picker = wheelBtn.createEl('input', {
      cls: 'mirb-selection-color-input',
      attr: { type: 'color', 'aria-label': '自定义字体颜色' },
    });
    picker.value = /^#[0-9a-f]{6}$/i.test(activeLower) ? activeLower : '#c95d63';
    picker.addEventListener('change', () => {
      this.applyEditingToolbarFontColor(picker.value, this.pendingSelection?.view || this.resolveMarkdownViewForDoc(ownerDoc));
    });

    const clearBtn = tools.createEl('button', {
      cls: 'mirb-fc-clear-btn',
      attr: { type: 'button', 'aria-label': '清除字体颜色', title: '清除字体颜色' },
    });
    obsidian.setIcon(clearBtn, 'eraser');
    const clearLabel = clearBtn.createSpan({ text: '清除' });
    clearLabel.className = 'mirb-fc-clear-text';
    clearBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.clearEditingToolbarFontColor(this.pendingSelection?.view || this.resolveMarkdownViewForDoc(ownerDoc));
    });

    pop.addClass('is-visible');
    pop.style.visibility = 'hidden';

    const aRect = anchorEl.getBoundingClientRect();
    const pRect = pop.getBoundingClientRect();
    const pw = pRect.width || 168;
    const ph = pRect.height || 80;

    let left = aRect.left + aRect.width / 2 - pw / 2;
    left = Math.max(8, Math.min(ownerWin.innerWidth - pw - 8, left));

    let top = aRect.bottom + 8;
    if (top + ph > ownerWin.innerHeight - 8) {
      top = Math.max(8, aRect.top - ph - 8);
    }

    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
    pop.style.visibility = 'visible';
  }

  toggleFusedFontColorPopover(anchorEl) {
    if (this.fusedPopoverEl?.classList.contains('is-visible') && this.fusedPopoverAnchor === anchorEl) {
      this.closeFusedFontColorPopover();
    } else {
      this.openFusedFontColorPopover(anchorEl);
    }
  }

  scheduleCloseFusedPopover(delay = 180) {
    if (this.fusedHideTimer !== null) window.clearTimeout(this.fusedHideTimer);
    this.fusedHideTimer = window.setTimeout(() => {
      this.fusedHideTimer = null;
      this.closeFusedFontColorPopover();
    }, delay);
  }

  closeFusedFontColorPopover() {
    if (this.fusedHideTimer !== null) {
      window.clearTimeout(this.fusedHideTimer);
      this.fusedHideTimer = null;
    }
    if (this.fusedPopoverEl) {
      this.fusedPopoverEl.removeClass('is-visible');
    }
    this.fusedPopoverAnchor = null;
  }

  ensureFusedGemPopoverEl(targetDoc = document) {
    const ownerDoc = targetDoc || document;
    if (this.fusedGemPopoverEl && this.fusedGemPopoverEl.isConnected && this.fusedGemPopoverEl.ownerDocument === ownerDoc) {
      return this.fusedGemPopoverEl;
    }
    if (this.fusedGemPopoverEl) {
      try { this.fusedGemPopoverEl.remove(); } catch (_) {}
      this.fusedGemPopoverEl = null;
    }
    const pop = ownerDoc.createElement('div');
    pop.className = 'mirb-gem-popover';
    const preventSteal = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    };
    pop.addEventListener('pointerdown', preventSteal);
    pop.addEventListener('mousedown', preventSteal);
    pop.addEventListener('mouseenter', () => {
      if (this.fusedGemHideTimer !== null) {
        window.clearTimeout(this.fusedGemHideTimer);
        this.fusedGemHideTimer = null;
      }
    });
    pop.addEventListener('mouseleave', () => {
      this.scheduleCloseFusedGeminiPopover(320);
    });
    ownerDoc.body.appendChild(pop);
    this.fusedGemPopoverEl = pop;
    return pop;
  }

  positionFusedPopover(pop, anchorEl, fallbackW = 240, fallbackH = 180) {
    // 测量自然尺寸，避免沿用上次限制高度
    pop.style.maxHeight = '';
    pop.style.overflowY = '';
    const ownerWin = anchorEl?.ownerDocument?.defaultView || window;
    const aRect = anchorEl.getBoundingClientRect();
    const toolbarEl = anchorEl.closest?.('.mobile-ink-md-source-selection-toolbar, .mirb-selection-toolbar, .ggt-format-bar');
    const refRect = toolbarEl ? toolbarEl.getBoundingClientRect() : aRect;
    const pRect = pop.getBoundingClientRect();
    const vw = ownerWin.innerWidth;
    const vh = ownerWin.innerHeight;
    const pw = Math.min(pRect.width || fallbackW, Math.max(180, vw - 24));
    const ph = pRect.height || fallbackH;
    const MARGIN = 12;
    const GAP = 20;

    const spaceBelow = vh - refRect.bottom - GAP - MARGIN;
    const spaceAbove = refRect.top - GAP - MARGIN;
    const spaceRight = vw - refRect.right - GAP - MARGIN;
    const spaceLeft = refRect.left - GAP - MARGIN;
    const centeredLeft = Math.max(MARGIN, Math.min(vw - pw - MARGIN, aRect.left + aRect.width / 2 - pw / 2));

    let left = centeredLeft;
    let top = refRect.bottom + GAP;

    if (ph <= spaceBelow) {
      top = refRect.bottom + GAP;
    } else if (ph <= spaceAbove) {
      top = refRect.top - ph - GAP;
    } else if (spaceRight >= pw) {
      left = refRect.right + GAP;
      const clampedH = Math.min(ph, vh - MARGIN * 2);
      if (ph > clampedH) {
        pop.style.maxHeight = `${Math.floor(clampedH)}px`;
        pop.style.overflowY = 'auto';
      }
      top = Math.max(MARGIN, Math.min(vh - clampedH - MARGIN, refRect.top + refRect.height / 2 - clampedH / 2));
    } else if (spaceLeft >= pw) {
      left = refRect.left - pw - GAP;
      const clampedH = Math.min(ph, vh - MARGIN * 2);
      if (ph > clampedH) {
        pop.style.maxHeight = `${Math.floor(clampedH)}px`;
        pop.style.overflowY = 'auto';
      }
      top = Math.max(MARGIN, Math.min(vh - clampedH - MARGIN, refRect.top + refRect.height / 2 - clampedH / 2));
    } else if (spaceBelow >= spaceAbove) {
      top = refRect.bottom + GAP;
      pop.style.maxHeight = `${Math.max(140, Math.floor(spaceBelow))}px`;
      pop.style.overflowY = 'auto';
    } else {
      const maxH = Math.max(140, Math.floor(spaceAbove));
      pop.style.maxHeight = `${maxH}px`;
      pop.style.overflowY = 'auto';
      top = Math.max(MARGIN, refRect.top - maxH - GAP);
    }

    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  renderFusedGeminiPopoverContent(pop, askPlugin, omniTabs, pendingSel = null) {
    pop.empty();
    const addItem = (iconName, label, subtitle, onClick) => {
      const btn = pop.createEl('button', {
        cls: 'mirb-gem-item',
        attr: { type: 'button', title: subtitle ? `${label} — ${subtitle}` : label },
      });
      const iconWrap = btn.createSpan({ cls: 'mirb-gem-item-icon' });
      obsidian.setIcon(iconWrap, iconName);
      btn.createSpan({ cls: 'mirb-gem-item-label', text: label });
      btn.addEventListener('pointerdown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      btn.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.closeFusedGeminiPopover();
        onClick();
      });
    };

    const defaultSuffix = askPlugin?.settings?.defaultSuffix || '';
    const captured = this.captureAskGeminiSelection(askPlugin, pendingSel);

    addItem('send', '填入当前 OmniChat', '', () => {
      void askPlugin.sendToOmniChat({ autoSubmit: false, suffix: defaultSuffix, captured });
    });
    addItem('corner-down-left', '直发当前 OmniChat', '', () => {
      void askPlugin.sendToOmniChat({ autoSubmit: true, suffix: defaultSuffix, captured });
    });
    addItem('lightbulb', '讲底层机制（直发）', '', () => {
      void askPlugin.sendToOmniChat({
        autoSubmit: true,
        suffix: '请从底层机制讲清楚这段，不用复述教材原文。',
        captured,
      });
    });
    addItem('git-compare', '和易混概念对比（直发）', '', () => {
      void askPlugin.sendToOmniChat({
        autoSubmit: true,
        suffix: '把这段和最容易混淆的概念做个对比，指出核心鉴别点。',
        captured,
      });
    });

    pop.createDiv({ cls: 'mirb-gem-sep' });
    addItem('sparkles', '新建 Gemini 标签页并填入', '', () => {
      void askPlugin.sendToOmniChat({ openNewService: 'gemini', autoSubmit: false, suffix: defaultSuffix, captured });
    });
    addItem('message-square', '新建 ChatGPT 标签页并填入', '', () => {
      void askPlugin.sendToOmniChat({ openNewService: 'chatgpt', autoSubmit: false, suffix: defaultSuffix, captured });
    });

    pop.createDiv({ cls: 'mirb-gem-sep' });
    pop.createDiv({ cls: 'mirb-gem-section-title', text: 'OmniChat 已打开的标签页' });

    if (!omniTabs || omniTabs.length === 0) {
      pop.createDiv({ cls: 'mirb-gem-empty', text: 'OmniChat 尚未打开（点击上方选项将自动唤起）' });
    } else {
      const list = pop.createDiv({ cls: 'mirb-gem-list' });
      for (const tab of omniTabs.slice(0, 8)) {
        const st = tab.streaming ? 'busy' : (tab.active ? 'idle' : (tab.loaded ? 'idle' : 'offline'));
        const stText = tab.streaming ? '生成中' : (tab.active ? '当前' : (tab.loaded ? '空闲' : '待加载'));
        const btn = list.createEl('button', {
          cls: 'mirb-gem-item',
          attr: { type: 'button', title: `${tab.title}（${stText}）` },
        });
        const iconWrap = btn.createSpan({ cls: 'mirb-gem-item-icon' });
        obsidian.setIcon(iconWrap, tab.service === 'chatgpt' ? 'message-square' : 'sparkles');
        btn.createSpan({ cls: 'mirb-gem-item-label', text: tab.title });
        const ind = btn.createSpan({ cls: `mirb-gem-status is-${st}` });
        ind.createSpan({ cls: `mirb-gem-dot is-${st}` });
        ind.createSpan({ cls: 'mirb-gem-status-text', text: stText });
        btn.addEventListener('pointerdown', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        });
        btn.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        });
        btn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          this.closeFusedGeminiPopover();
          void askPlugin.sendToOmniChat({
            leaf: tab.leaf,
            tabId: tab.id,
            autoSubmit: false,
            suffix: defaultSuffix,
            captured,
          });
        });
      }
    }
  }

  async openFusedGeminiPopover(anchorEl, pendingSel = null) {
    if (!anchorEl || anchorEl.nodeType !== 1 || !anchorEl.isConnected) return;
    const askPlugin = this.app?.plugins?.plugins?.[ASK_GEMINI_PLUGIN_ID];
    if (!askPlugin) return;
    this.closeFusedFontColorPopover();
    if (this.fusedGemHideTimer !== null) {
      window.clearTimeout(this.fusedGemHideTimer);
      this.fusedGemHideTimer = null;
    }

    const pop = this.ensureFusedGemPopoverEl(anchorEl.ownerDocument || document);
    this.fusedGemPopoverAnchor = anchorEl;
    const omniTabs = typeof askPlugin.getOmniChatTabsList === 'function' ? askPlugin.getOmniChatTabsList() : [];
    this.renderFusedGeminiPopoverContent(pop, askPlugin, omniTabs, pendingSel);

    pop.addClass('is-visible');
    pop.style.visibility = 'hidden';
    this.positionFusedPopover(pop, anchorEl);
    pop.style.visibility = 'visible';
  }
  toggleFusedGeminiPopover(anchorEl, pendingSel = null) {
    if (this.fusedGemPopoverEl?.classList.contains('is-visible') && this.fusedGemPopoverAnchor === anchorEl) {
      this.closeFusedGeminiPopover();
    } else {
      void this.openFusedGeminiPopover(anchorEl, pendingSel);
    }
  }

  scheduleCloseFusedGeminiPopover(delay = 320) {
    if (this.fusedGemHideTimer !== null) window.clearTimeout(this.fusedGemHideTimer);
    this.fusedGemHideTimer = window.setTimeout(() => {
      this.fusedGemHideTimer = null;
      this.closeFusedGeminiPopover();
    }, delay);
  }

  closeFusedGeminiPopover() {
    if (this.fusedGemHideTimer !== null) {
      window.clearTimeout(this.fusedGemHideTimer);
      this.fusedGemHideTimer = null;
    }
    if (this.fusedGemPopoverEl) {
      this.fusedGemPopoverEl.removeClass('is-visible');
    }
    this.fusedGemPopoverAnchor = null;
  }

  cleanupLiveAnnotationFusion() {
    this.closeFusedFontColorPopover();
    this.closeFusedGeminiPopover();
    if (this.fusedGemPopoverEl) {
      this.fusedGemPopoverEl.remove();
      this.fusedGemPopoverEl = null;
    }
    if (this.fusedPopoverEl) {
      this.fusedPopoverEl.remove();
      this.fusedPopoverEl = null;
    }
    if (this.liveToolbarObserver) {
      this.liveToolbarObserver.disconnect();
      this.liveToolbarObserver = null;
    }
    this.observedLiveToolbar = null;
    this.liveToolbarWasVisible = false;
    this.liveToolbarDismissed = false;
    this.liveToolbarGuardForced = false;
    this.liveScrollOrigins = null;
    document.querySelectorAll('.mobile-ink-md-source-selection-toolbar .mirb-fused-item').forEach((el) => el.remove());
    document.querySelectorAll('.mobile-ink-md-source-selection-toolbar .mirb-hidden-bold-btn').forEach((el) => {
      el.classList.remove('mirb-hidden-bold-btn');
    });
    document.querySelectorAll('.mobile-ink-md-source-selection-toolbar[data-mirb-fused]').forEach((bar) => {
      delete bar.dataset.mirbFused;
    });
  }

  installGlobalListeners() {
    for (const d of this.getAllOpenDocs()) {
      this.attachGlobalListenersForDoc(d);
    }
  }

  attachGlobalListenersForDoc(doc) {
    if (!doc) return;
    if (!this.globalListenerCleanups) this.globalListenerCleanups = new Map();
    if (this.globalListenerCleanups.has(doc)) return;
    const win = doc.defaultView || window;
    const cleanups = [];
    const on = (type, fn, opts) => {
      doc.addEventListener(type, fn, opts);
      cleanups.push(() => {
        try { doc.removeEventListener(type, fn, opts); } catch (_) {}
      });
    };

    const scheduleSelectionEval = (ev) => {
      const t = ev?.target;
      if (t && typeof t.nodeType === 'number' && (this.toolbarEl?.contains(t) || t.closest?.('.ggt-format-bar, .mirb-fc-popover, .mirb-gem-popover'))) return;
      this.scheduleSelectionCheck(t ?? null, 35);
    };

    for (const type of ['mouseup', 'pointerup', 'touchend']) {
      on(type, scheduleSelectionEval, { capture: true });
    }

    on('keyup', (ev) => {
      if (ev.key === 'Escape') {
        this.hideToolbar();
        this.dismissLiveToolbar(true);
        this.closeFusedFontColorPopover();
        this.closeFusedGeminiPopover();
        return;
      }
      if (ev.shiftKey || ev.key.startsWith('Arrow')) {
        scheduleSelectionEval(ev);
      }
      if (this.liveToolbarGuardForced && !this.hasActiveLiveEditorSelection()) {
        this.dismissLiveToolbar(true);
      }
    }, { capture: true });

    on('selectionchange', () => {
      if (this.liveToolbarGuardForced && !this.hasActiveLiveEditorSelection()) {
        this.dismissLiveToolbar(true);
      }
      this.scheduleSelectionCheck(doc.activeElement || doc.body, 140);
    });

    on('pointerdown', (ev) => {
      const t = ev.target && ev.target.nodeType === 1 ? ev.target : null;
      if (t && !t.closest('.mirb-fused-fc-wrap, .mirb-fc-popover')) {
        this.closeFusedFontColorPopover();
      }
      if (t && !t.closest('.mirb-fused-gem-wrap, .mirb-gem-popover')) {
        this.closeFusedGeminiPopover();
      }
      if (t && !t.closest('.mobile-ink-md-source-selection-toolbar, .mirb-fc-popover, .mirb-gem-popover')) {
        this.dismissLiveToolbar(true);
      }
      if (t && (this.toolbarEl?.contains(t) || t.closest('.mirb-ggt-btn, .ggt-format-bar, .mirb-fc-popover, .mirb-gem-popover'))) {
        return;
      }
      this.hideToolbar();
    }, { capture: true });

    on('scroll', (ev) => {
      const t = ev.target;
      if (this.toolbarEl?.classList.contains('is-visible')) {
        const viewEl = this.pendingSelection?.view?.containerEl;
        if (t === doc || (t && typeof t.nodeType === 'number' && viewEl?.contains(t))) {
          if (this.hasExceededScrollThreshold(this.mirbScrollOrigins, t, 30)) {
            this.hideToolbar();
          }
        }
      }
      if (this.observedLiveToolbar && this.observedLiveToolbar.style.display !== 'none') {
        const activeView = this.resolveMarkdownViewForDoc(doc);
        const activeEl = activeView?.containerEl;
        if (t === doc || (t && typeof t.nodeType === 'number' && activeEl?.contains(t))) {
          if (this.hasExceededScrollThreshold(this.liveScrollOrigins, t, 30)) {
            this.dismissLiveToolbar(true);
          }
        }
      }
    }, { capture: true, passive: true });

    // Refresh table highlights right after leaving gogoga-table cell edit mode
    on('focusout', (ev) => {
      const t = ev.target && ev.target.nodeType === 1 ? ev.target : null;
      if (t && t.closest('.ggt-cell, .ggt-lp')) {
        this.scheduleTableRefresh(90);
      }
    }, { capture: true });

    // Capture-phase click on rendered highlights to open Mobile Ink modal (bypasses gogoga-table stopPropagation)
    on('click', (ev) => {
      const t = ev.target && ev.target.nodeType === 1 ? ev.target : null;
      if (!t) return;
      const span = t.closest('.mirb-highlight[data-mobile-ink-md-source-annotation-id]');
      if (!span) return;
      const sel = win.getSelection ? win.getSelection() : doc.getSelection?.();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;

      const annId = span.dataset.mobileInkMdSourceAnnotationId;
      const mi = this.getReadyMobileInk();
      if (!mi || !annId || typeof mi.openMdSourceAnnotationModal !== 'function') return;

      ev.preventDefault();
      ev.stopPropagation();
      this.hoveredAnnotationId = null;
      this.hideToolbar();
      mi.openMdSourceAnnotationModal(annId);
    }, { capture: true });

    // Hover tooltip delegation
    on('pointerover', (ev) => {
      const t = ev.target && ev.target.nodeType === 1 ? ev.target : null;
      if (!t) return;
      const span = t.closest('.mirb-highlight[data-mobile-ink-md-source-annotation-id]');
      if (!span) return;
      const annId = span.dataset.mobileInkMdSourceAnnotationId;
      if (!annId || this.hoveredAnnotationId === annId) return;
      const mi = this.getReadyMobileInk();
      if (!mi || typeof mi.getMdSourceAnnotationById !== 'function' || typeof mi.showMdSourceTableAnnotationTooltip !== 'function') return;
      const ann = mi.getMdSourceAnnotationById(annId);
      if (!ann) return;
      this.hoveredAnnotationId = annId;
      mi.showMdSourceTableAnnotationTooltip(ann, span);
    }, { capture: true });

    on('pointerout', (ev) => {
      const t = ev.target && ev.target.nodeType === 1 ? ev.target : null;
      if (!t) return;
      const span = t.closest('.mirb-highlight[data-mobile-ink-md-source-annotation-id]');
      if (!span) return;
      const related = ev.relatedTarget;
      if (related && related.nodeType === 1 && (span.contains(related) || related.closest('.mobile-ink-md-source-table-tooltip'))) {
        return;
      }
      this.hoveredAnnotationId = null;
      const mi = this.getMobileInkPlugin();
      if (mi && typeof mi.hideMdSourceTableAnnotationTooltip === 'function') {
        mi.hideMdSourceTableAnnotationTooltip();
      }
    }, { capture: true });

    this.globalListenerCleanups.set(doc, () => {
      for (const fn of cleanups) {
        try { fn(); } catch (_) {}
      }
    });
  }

  scheduleSelectionCheck(eventTarget, delay = 40) {
    if (this.selectionTimer !== null) window.clearTimeout(this.selectionTimer);
    this.selectionTimer = window.setTimeout(() => {
      this.selectionTimer = null;
      this.evaluateSelection(eventTarget);
    }, delay);
  }

  evaluateSelection(eventTarget) {
    const mi = this.getReadyMobileInk();
    if (!mi) {
      this.hideToolbar();
      return;
    }
    if (typeof mi.isMdSourceSelectionToolbarEnabled === 'function' && !mi.isMdSourceSelectionToolbarEnabled()) {
      this.hideToolbar();
      return;
    }

    const captured = this.captureCurrentSelection(eventTarget);
    if (!captured) {
      if (
        this.toolbarEl?.classList.contains('is-visible')
        && (this.fusedGemPopoverEl?.classList.contains('is-visible') || this.fusedPopoverEl?.classList.contains('is-visible'))
      ) {
        return;
      }
      this.hideToolbar();
      return;
    }

    this.pendingSelection = captured;

    // Way A: when editing inside gogoga-table and its .ggt-format-bar is visible, embed into it instead of showing a second toolbar
    const targetDoc = captured.ownerDoc || captured.view?.containerEl?.ownerDocument || this.getActiveDoc();
    if (captured.isInsideGogogaLp && (captured.mode === 'ggt-textarea' || captured.mode === 'ggt-cm')) {
      const ggtBar = targetDoc.querySelector('.ggt-format-bar');
      if (ggtBar && ggtBar.offsetParent !== null) {
        this.enhanceGogogaFormatBar(ggtBar);
        if (this.toolbarEl) {
          this.toolbarEl.removeClass('is-visible');
        }
        return;
      }
    }

    this.showToolbarAtRect(captured.rect, !!captured.isInsideGogogaLp, targetDoc);
  }

  captureCurrentSelection(eventTarget) {
    const targetDoc = (eventTarget && eventTarget.ownerDocument) ? eventTarget.ownerDocument : this.getActiveDoc();
    const targetWin = targetDoc.defaultView || window;
    const isPopout = targetDoc !== document;

    // 1. Textarea inside gogoga-table editing cell
    const activeEl = targetDoc.activeElement;
    if (activeEl && activeEl.tagName === 'TEXTAREA' && activeEl.classList.contains('ggt-input')) {
      const taView = this.findMarkdownViewForElement(activeEl);
      if (taView && taView.file) {
        const start = activeEl.selectionStart;
        const end = activeEl.selectionEnd;
        if (typeof start === 'number' && typeof end === 'number' && end > start) {
          const selectedText = activeEl.value.slice(start, end);
          if (selectedText.trim()) {
            const cellEl = activeEl.closest('.ggt-cell');
            const tableEl = activeEl.closest('.ggt-table');
            if (cellEl && tableEl) {
              const rect = this.getTextareaSelectionRect(activeEl, start, end);
              if (rect) {
                return {
                  mode: 'ggt-textarea',
                  ownerDoc: targetDoc,
                  view: taView,
                  file: taView.file,
                  cellEl,
                  tableEl,
                  textarea: activeEl,
                  selectedText,
                  start,
                  end,
                  rawValue: activeEl.value,
                  rect,
                  isInsideGogogaLp: !!tableEl.closest('.ggt-lp'),
                };
              }
            }
          }
        }
      }
    }

    const sel = targetWin.getSelection ? targetWin.getSelection() : targetDoc.getSelection?.();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    const rawSelText = sel.toString();
    if (!rawSelText.trim()) return null;

    const anchorEl = (range.startContainer && range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer?.parentElement)
      || (eventTarget && eventTarget.nodeType === 1 ? eventTarget : null);
    if (!anchorEl) return null;
    if (anchorEl.closest('.mirb-selection-toolbar, .mobile-ink-md-source-selection-toolbar, .ggt-format-bar, .modal-container, .mobile-ink-root')) {
      return null;
    }

    const targetView = this.findMarkdownViewForElement(anchorEl);
    if (!targetView || !targetView.file) return null;

    const rect = this.getRangeBoundingRect(range);
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;

    // 2. Inside gogoga-table cell (CM6 editor or rendered .ggt-content in LP/Reading)
    const cellEl = anchorEl.closest('.ggt-cell');
    const tableEl = anchorEl.closest('.ggt-table');
    if (cellEl && tableEl) {
      const cmEl = anchorEl.closest('.ggt-input-cm');
      if (cmEl && cellEl.contains(cmEl)) {
        const ctx = getTextContextAroundRange(cmEl, range, 50);
        return {
          mode: 'ggt-cm',
          ownerDoc: targetDoc,
          view: targetView,
          file: targetView.file,
          cellEl,
          tableEl,
          selectedText: rawSelText,
          beforeCtx: ctx.beforeCtx,
          afterCtx: ctx.afterCtx,
          rect,
          isInsideGogogaLp: !!tableEl.closest('.ggt-lp'),
        };
      }

      const contentEl = cellEl.querySelector('.ggt-content');
      if (contentEl && (contentEl.contains(range.startContainer) || cellEl.contains(range.startContainer))) {
        let useRange = range;
        let selectedText = rawSelText;
        if (!contentEl.contains(range.endContainer) || !contentEl.contains(range.startContainer)) {
          const clamped = range.cloneRange();
          if (!contentEl.contains(clamped.startContainer)) {
            clamped.setStart(contentEl, 0);
          }
          if (!contentEl.contains(clamped.endContainer)) {
            clamped.setEnd(contentEl, contentEl.childNodes.length);
          }
          selectedText = clamped.toString();
          useRange = clamped;
        }
        if (selectedText.trim()) {
          const ctx = getTextContextAroundRange(contentEl, useRange, 50);
          return {
            mode: 'ggt-cell',
            ownerDoc: targetDoc,
            view: targetView,
            file: targetView.file,
            cellEl,
            tableEl,
            selectedText,
            beforeCtx: ctx.beforeCtx,
            afterCtx: ctx.afterCtx,
            rect,
            isInsideGogogaLp: !!tableEl.closest('.ggt-lp'),
          };
        }
      }
      return null;
    }

    // 2.5 Rendered Callout widget inside Live Preview (.cm-callout), where CM6 editor selection is empty
    const calloutWidget = anchorEl.closest('.cm-callout');
    if (calloutWidget && !anchorEl.closest('.cm-line')) {
      const modeLp = typeof targetView.getMode === 'function' ? targetView.getMode() : '';
      if (modeLp === 'source') {
        const cm = targetView.editor?.cm;
        let lineStart = null;
        let lineEnd = null;
        if (cm && typeof cm.posAtDOM === 'function' && cm.state?.doc) {
          const doc = cm.state.doc;
          try {
            const pos = cm.posAtDOM(calloutWidget);
            if (typeof pos === 'number' && pos >= 0) {
              const startLn = doc.lineAt(Math.min(pos, doc.length)).number - 1;
              lineStart = startLn;
              lineEnd = startLn;
              for (let ln = startLn + 1; ln <= doc.lines; ln++) {
                const txt = doc.line(ln).text || '';
                if (/^\s*>/.test(txt)) {
                  lineEnd = ln - 1;
                } else {
                  break;
                }
              }
            }
          } catch (_e) {}
        }
        const calloutContent = anchorEl.closest('.callout') || calloutWidget;
        const ctx = getTextContextAroundRange(calloutContent, range, 50);
        return {
          mode: 'reading',
          ownerDoc: targetDoc,
          view: targetView,
          file: targetView.file,
          lineStart,
          lineEnd,
          selectedText: rawSelText,
          beforeCtx: ctx.beforeCtx,
          afterCtx: ctx.afterCtx,
          rect,
          isInsideGogogaLp: false,
          isInsideCallout: true,
        };
      }
    }

    // 2.8 Live Preview CodeMirror selection inside Popout Windows (mobile-ink-annotation-pro renders its bar only on main document)
    if (isPopout && anchorEl.closest('.cm-editor')) {
      const modeLp = typeof targetView.getMode === 'function' ? targetView.getMode() : '';
      if (modeLp === 'source' && targetView.editor && typeof targetView.editor.getCursor === 'function') {
        const from = targetView.editor.getCursor('from');
        const to = targetView.editor.getCursor('to');
        const edSel = typeof targetView.editor.getSelection === 'function' ? targetView.editor.getSelection() : rawSelText;
        if (from && to && edSel && edSel.trim() && (from.line !== to.line || from.ch !== to.ch)) {
          return {
            mode: 'lp-editor',
            ownerDoc: targetDoc,
            view: targetView,
            file: targetView.file,
            lineStart: from.line,
            startChar: from.ch,
            lineEnd: to.line,
            endChar: to.ch,
            selectedText: edSel,
            rect,
            isInsideGogogaLp: false,
          };
        }
      }
    }

    // 3. Obsidian Reading View (.markdown-preview-view / .markdown-reading-view), excluding editor .cm-editor
    const mode = typeof targetView.getMode === 'function' ? targetView.getMode() : '';
    const previewEl = anchorEl.closest('.markdown-preview-view, .markdown-reading-view');
    if (!previewEl || anchorEl.closest('.cm-editor')) return null;
    if (mode !== 'preview' && previewEl.offsetParent === null) return null;

    const startSec = this.findReadingSectionRange(targetView, range.startContainer);
    const endSec = this.findReadingSectionRange(targetView, range.endContainer);

    let lineStart = null;
    let lineEnd = null;
    let contextRoot = previewEl;

    if (startSec && endSec) {
      lineStart = Math.min(startSec.lineStart, endSec.lineStart);
      lineEnd = Math.max(startSec.lineEnd, endSec.lineEnd);
      if (startSec.el === endSec.el) contextRoot = startSec.el;
    } else if (startSec) {
      lineStart = startSec.lineStart;
      lineEnd = startSec.lineEnd;
      contextRoot = startSec.el;
    }

    const ctx = getTextContextAroundRange(contextRoot, range, 50);
    return {
      mode: 'reading',
      ownerDoc: targetDoc,
      view: targetView,
      file: targetView.file,
      lineStart,
      lineEnd,
      selectedText: rawSelText,
      beforeCtx: ctx.beforeCtx,
      afterCtx: ctx.afterCtx,
      rect,
      isInsideGogogaLp: false,
    };
  }

  getRangeBoundingRect(range) {
    const rect = range.getBoundingClientRect();
    if (rect && (rect.width > 0 || rect.height > 0)) return rect;
    const rects = range.getClientRects();
    if (rects && rects.length > 0) return rects[0];
    return null;
  }

  getTextareaSelectionRect(ta, start, end) {
    const doc = ta.ownerDocument;
    const win = doc.defaultView || window;
    const cs = win.getComputedStyle(ta);
    const div = doc.createElement('div');
    const copyProps = [
      'boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
      'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
      'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight',
      'textTransform', 'wordBreak', 'whiteSpace', 'overflowWrap',
    ];
    div.style.position = 'fixed';
    div.style.visibility = 'hidden';
    div.style.pointerEvents = 'none';
    div.style.left = '-9999px';
    div.style.top = '0';
    for (const p of copyProps) {
      div.style[p] = cs[p];
    }
    div.style.whiteSpace = 'pre-wrap';
    div.append(ta.value.slice(0, start));
    const s1 = doc.createElement('span');
    s1.textContent = '\u200B';
    div.append(s1);
    div.append(ta.value.slice(start, end));
    const s2 = doc.createElement('span');
    s2.textContent = '\u200B';
    div.append(s2);
    doc.body.appendChild(div);

    const taRect = ta.getBoundingClientRect();
    const scale = ta.offsetWidth ? taRect.width / ta.offsetWidth : 1;
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5 || 20;
    const x0 = taRect.left - ta.scrollLeft * scale;
    const y0 = taRect.top - ta.scrollTop * scale;
    const out = {
      top: y0 + s1.offsetTop * scale,
      bottom: y0 + (s2.offsetTop + lh) * scale,
      left: x0 + Math.min(s1.offsetLeft, s2.offsetLeft) * scale,
      right: x0 + Math.max(s1.offsetLeft, s2.offsetLeft) * scale,
    };
    out.width = Math.max(4, out.right - out.left);
    out.height = Math.max(lh, out.bottom - out.top);
    div.remove();
    return out;
  }

  showToolbarAtRect(rect, isInsideGogogaLp, targetDoc = document) {
    const ownerDoc = targetDoc || document;
    const ownerWin = ownerDoc.defaultView || window;
    if (ownerDoc !== document) {
      // Hide stray main-window Mobile Ink toolbar spawned for a Popout Window selection
      document.querySelectorAll('.mobile-ink-md-source-selection-toolbar').forEach((el) => {
        if (el.style.display !== 'none') el.style.display = 'none';
      });
    }
    if (!this.toolbarEl || this.toolbarEl.ownerDocument !== ownerDoc) {
      if (this.toolbarEl) {
        try { this.toolbarEl.remove(); } catch (_) {}
        this.toolbarEl = null;
      }
      this.createToolbar(ownerDoc);
    }
    if (!this.toolbarEl) return;
    if (!this.toolbarEl.isConnected) {
      ownerDoc.body.appendChild(this.toolbarEl);
    }
    this.attachFusedGeminiControl(this.toolbarEl, true);
    this.syncToolbarColorState();
    this.syncFusedFontColorBars();
    this.toolbarEl.addClass('is-visible');
    this.toolbarEl.style.visibility = 'hidden';

    const barRect = this.toolbarEl.getBoundingClientRect();
    const bw = barRect.width || 320;
    const bh = barRect.height || 44;

    const centerX = (rect.left + rect.right) / 2;
    const left = Math.max(8, Math.min(ownerWin.innerWidth - bw - 8, centerX - bw / 2));

    const minTop = ownerDoc !== document ? 42 : 12;
    let top = rect.top - bh - 10;
    let placeBelow = top < minTop;

    if (!placeBelow && isInsideGogogaLp) {
      const ggtBar = ownerDoc.querySelector('.ggt-format-bar');
      if (ggtBar) {
        const gb = ggtBar.getBoundingClientRect();
        if (gb.width > 0 && gb.height > 0 && top < gb.bottom + 4 && top + bh > gb.top - 4) {
          placeBelow = true;
        }
      }
    }

    if (placeBelow) {
      top = Math.min(ownerWin.innerHeight - bh - 8, rect.bottom + 10);
    }

    this.toolbarEl.style.left = `${Math.round(left)}px`;
    this.toolbarEl.style.top = `${Math.round(top)}px`;
    this.toolbarEl.style.visibility = 'visible';
    this.mirbScrollOrigins = this.recordScrollOrigin(this.pendingSelection?.view?.containerEl);
  }

  hideToolbar() {
    if (this.toolbarEl) {
      this.toolbarEl.removeClass('is-visible');
    }
    this.pendingSelection = null;
    this.mirbScrollOrigins = null;
  }

  openNoteModalForPending() {
    const sel = this.pendingSelection;
    if (!sel) return;
    const captured = { ...sel };
    this.hideToolbar();
    new MirbNoteModal(this.app, {
      selectedText: captured.selectedText,
      color: this.activeColor,
      onSave: async ({ note, color }) => {
        this.activeColor = color;
        await this.commitAnnotationPayload(captured, 'note', color, note);
      },
    }).open();
  }

  async commitPendingAnnotation(kind, color, note) {
    const sel = this.pendingSelection;
    if (!sel) return;
    const captured = { ...sel };
    this.hideToolbar();
    await this.commitAnnotationPayload(captured, kind, color, note);
  }

  async commitAnnotationPayload(captured, kind, color, note) {
    const mi = this.getReadyMobileInk();
    if (!mi) {
      new obsidian.Notice('未检测到启用的 Mobile Ink Annotation Pro 插件');
      return;
    }

    const file = captured.file;
    const fileText = await this.getViewMarkdownText(captured.view, file);

    let mapped = null;
    if (captured.mode === 'lp-editor') {
      const lineStarts = computeLineStarts(fileText);
      const startOff = (lineStarts[captured.lineStart] ?? 0) + (captured.startChar ?? 0);
      const endOff = (lineStarts[captured.lineEnd] ?? 0) + (captured.endChar ?? 0);
      mapped = {
        startLine: captured.lineStart,
        startChar: captured.startChar,
        endLine: captured.lineEnd,
        endChar: captured.endChar,
        selectedText: captured.selectedText,
        contextBefore: fileText.slice(Math.max(0, startOff - 140), startOff),
        contextAfter: fileText.slice(Math.max(0, endOff), Math.min(fileText.length, endOff + 140)),
      };
    } else if (captured.mode === 'ggt-textarea' || captured.mode === 'ggt-cm' || captured.mode === 'ggt-cell') {
      mapped = this.resolveGogogaSelection(captured, fileText);
    } else if (captured.mode === 'reading') {
      mapped = this.resolveReadingSelection(captured, fileText);
    }

    if (!mapped) {
      new obsidian.Notice('未能定位到选区对应的 Markdown 原文位置');
      return;
    }

    await mi.createMdSourceAnnotation({
      filePath: file.path,
      startLine: mapped.startLine,
      startChar: mapped.startChar,
      endLine: mapped.endLine,
      endChar: mapped.endChar,
      selectedText: mapped.selectedText,
      contextBefore: mapped.contextBefore,
      contextAfter: mapped.contextAfter,
      kind,
      color: color || this.activeColor,
      note: note || '',
    });

    const targetWin = (captured.ownerDoc && captured.ownerDoc.defaultView) || window;
    const winSel = targetWin.getSelection ? targetWin.getSelection() : null;
    if (winSel && !winSel.isCollapsed) {
      winSel.removeAllRanges();
    }
    this.scheduleRefreshAllViews(40, file.path);
    if (captured.mode === 'ggt-textarea' || captured.mode === 'ggt-cm' || captured.mode === 'ggt-cell') {
      this.scheduleTableRefresh(120);
    }
  }

  resolveGogogaSelection(captured, fileText) {
    const { lines, lineStarts, blocks } = parseMarkdownTableBlocks(fileText);
    if (blocks.length === 0) return null;
    const block = matchGogogaTableToBlock(captured.tableEl, blocks, captured.view.containerEl);
    if (!block) return null;

    const r = Number(captured.cellEl.dataset.r);
    const c = Number(captured.cellEl.dataset.c);

    const tryRowCell = (rowObj, colIdx) => {
      const cellInfo = rowObj?.cells?.[colIdx];
      if (!rowObj || !cellInfo) return null;

      if (captured.mode === 'ggt-textarea') {
        const rawCell = cellInfo.raw;
        // Direct match on exact raw substring (when textarea value matches cell markdown)
        if (cellInfo.trimmed === captured.rawValue.trim()) {
          const leadDiff = rawCell.length - rawCell.trimStart().length;
          const taTrimLead = captured.rawValue.length - captured.rawValue.trimStart().length;
          const localStart = leadDiff + (captured.start - taTrimLead);
          const localEnd = leadDiff + (captured.end - taTrimLead);
          if (localStart >= 0 && localEnd <= rawCell.length && rawCell.slice(localStart, localEnd) === captured.selectedText) {
            const segOffset = rowObj.lineStartOffset + (cellInfo.contentStart - (rawCell.length - rawCell.trimStart().length));
            const gStart = segOffset + localStart;
            const gEnd = segOffset + localEnd;
            return {
              startLine: rowObj.lineNum,
              startChar: gStart - rowObj.lineStartOffset,
              endLine: rowObj.lineNum,
              endChar: gEnd - rowObj.lineStartOffset,
              selectedText: fileText.slice(gStart, gEnd),
              contextBefore: fileText.slice(Math.max(0, gStart - 140), gStart),
              contextAfter: fileText.slice(gEnd, Math.min(fileText.length, gEnd + 140)),
            };
          }
        }
        // Fallback: gogoga-table converts <br> <-> \n in textarea
        const beforeTa = captured.rawValue.slice(Math.max(0, captured.start - 40), captured.start);
        const afterTa = captured.rawValue.slice(captured.end, Math.min(captured.rawValue.length, captured.end + 40));
        const directRaw = this.matchExactInCellRaw(cellInfo.trimmed, rowObj.lineStartOffset + cellInfo.contentStart, fileText, lineStarts, captured.selectedText, beforeTa, afterTa);
        if (directRaw) return directRaw;
        return mapRenderedSelectionToRaw(
          cellInfo.trimmed,
          rowObj.lineStartOffset + cellInfo.contentStart,
          fileText,
          lineStarts,
          captured.selectedText,
          beforeTa,
          afterTa
        );
      }

      if (captured.mode === 'ggt-cm') {
        const directRaw = this.matchExactInCellRaw(cellInfo.trimmed, rowObj.lineStartOffset + cellInfo.contentStart, fileText, lineStarts, captured.selectedText, captured.beforeCtx, captured.afterCtx);
        if (directRaw) return directRaw;
        return mapRenderedSelectionToRaw(
          cellInfo.trimmed,
          rowObj.lineStartOffset + cellInfo.contentStart,
          fileText,
          lineStarts,
          captured.selectedText,
          captured.beforeCtx,
          captured.afterCtx
        );
      }

      return mapRenderedSelectionToRaw(
        cellInfo.trimmed,
        rowObj.lineStartOffset + cellInfo.contentStart,
        fileText,
        lineStarts,
        captured.selectedText,
        captured.beforeCtx,
        captured.afterCtx
      );
    };

    const directRow = block.rows.find((row) => row.r === r);
    const directRes = tryRowCell(directRow, c);
    if (directRes) return directRes;

    // Fallback: if gogoga-table sorted/filtered rows, search same column then any cell in the block
    for (const rowObj of block.rows) {
      const res = tryRowCell(rowObj, c);
      if (res) return res;
    }
    for (const rowObj of block.rows) {
      for (let col = 0; col < rowObj.cells.length; col++) {
        const res = tryRowCell(rowObj, col);
        if (res) return res;
      }
    }
    return null;
  }

  matchExactInCellRaw(cellTrimmed, cellOffset, fileText, lineStarts, selectedText, beforeCtx, afterCtx) {
    if (!selectedText || !cellTrimmed) return null;
    const hits = findAllOccurrences(cellTrimmed, selectedText);
    if (hits.length === 0) return null;
    let best = hits[0];
    if (hits.length > 1) {
      let bestScore = -Infinity;
      for (const h of hits) {
        const sc = scoreContextMatch(cellTrimmed, h, selectedText.length, beforeCtx || '', afterCtx || '', null);
        if (sc > bestScore) {
          bestScore = sc;
          best = h;
        }
      }
    }
    const gStart = cellOffset + best;
    const gEnd = gStart + selectedText.length;
    const startPos = offsetToLineChar(lineStarts, gStart);
    const endPos = offsetToLineChar(lineStarts, gEnd);
    return {
      startLine: startPos.line,
      startChar: startPos.ch,
      endLine: endPos.line,
      endChar: endPos.ch,
      selectedText: fileText.slice(gStart, gEnd),
      contextBefore: fileText.slice(Math.max(0, gStart - 140), gStart),
      contextAfter: fileText.slice(gEnd, Math.min(fileText.length, gEnd + 140)),
    };
  }

  resolveReadingSelection(captured, fileText) {
    const lines = fileText.split(/\r?\n/);
    const lineStarts = computeLineStarts(fileText);

    const tryWindow = (ls, le) => {
      const safeStart = Math.max(0, ls);
      const safeEnd = Math.min(lines.length - 1, le);
      if (safeEnd < safeStart) return null;
      const startOffset = lineStarts[safeStart];
      const endOffset = safeEnd + 1 < lineStarts.length ? lineStarts[safeEnd + 1] - 1 : fileText.length;
      const slice = fileText.slice(startOffset, endOffset);
      return mapRenderedSelectionToRaw(
        slice,
        startOffset,
        fileText,
        lineStarts,
        captured.selectedText,
        captured.beforeCtx,
        captured.afterCtx
      );
    };

    if (Number.isFinite(captured.lineStart) && Number.isFinite(captured.lineEnd)) {
      const exact = tryWindow(captured.lineStart, captured.lineEnd);
      if (exact) return exact;
      const expanded = tryWindow(captured.lineStart - 6, captured.lineEnd + 6);
      if (expanded) return expanded;
    }

    return mapRenderedSelectionToRaw(
      fileText,
      0,
      fileText,
      lineStarts,
      captured.selectedText,
      captured.beforeCtx,
      captured.afterCtx
    );
  }

  /* =========================================================================
   * PDF Annotation Pro Enhancements:
   *   1. Reliable PDF reading position persistence & restore
   *   2. OCR / text-layer selection repair (browse & select modes)
   *   3. Region marquee capture & direct Ask Gemini (OmniChat)
   * ========================================================================= */

  scheduleSaveSettings(delay = 350) {
    if (this.saveDataTimer !== null) window.clearTimeout(this.saveDataTimer);
    this.saveDataTimer = window.setTimeout(() => {
      this.saveDataTimer = null;
      void this.saveData(this.settings);
    }, delay);
  }

  scheduleSyncPdfViews(delay = 100) {
    if (this.pdfSyncTimer !== null) window.clearTimeout(this.pdfSyncTimer);
    this.pdfSyncTimer = window.setTimeout(() => {
      this.pdfSyncTimer = null;
      this.syncAllPdfInkViews();
    }, delay);
  }

  findInkLeafForRoot(rootEl) {
    if (!(rootEl instanceof HTMLElement)) return null;
    let found = null;
    try {
      this.app.workspace.iterateAllLeaves((leaf) => {
        if (found) return;
        const container = leaf?.view?.containerEl;
        if (container && container.contains(rootEl)) {
          found = leaf;
        }
      });
    } catch (_e) {}
    return found;
  }

  isNativePdfRoot(rootEl) {
    if (!(rootEl instanceof HTMLElement)) return false;
    return Boolean(
      rootEl.matches('.workspace-leaf-content[data-type="pdf"]:not(.pdf-embed)') &&
      !rootEl.closest('.pdf-embed')
    );
  }

  getPdfRootKind(rootEl) {
    if (!(rootEl instanceof HTMLElement)) return null;
    if (this.isNativePdfRoot(rootEl)) return 'native';
    if (rootEl.classList.contains('mobile-ink-root') && this.isPdfInkRoot(rootEl)) return 'ink';
    return null;
  }

  getPdfSelectors(kind) {
    if (kind === 'native') {
      return {
        scroll: '.pdf-viewer-container',
        pageFrame: '.pdf-viewer, .pdfViewer',
        page: '.pdf-viewer .page, .pdfViewer .page, div.page[data-page-number]',
        stage: '.pdf-container',
        toolbar: '.pdf-toolbar:not(.pdf-findbar)',
        textLayer: '.textLayer',
      };
    }
    return {
      scroll: '.mobile-ink-scroll',
      pageFrame: '.mobile-ink-page-frame',
      page: '.mobile-ink-pdf-page-background',
      stage: '.mobile-ink-stage',
      toolbar: '.mobile-ink-toolbar-dock',
      textLayer: '.mobile-ink-pdf-text-layer',
    };
  }

  getPdfPageNumberFromEl(pageEl, fallbackIdx) {
    const attr = pageEl?.getAttribute?.('data-page-number');
    const n = attr ? parseInt(attr, 10) : NaN;
    return Number.isFinite(n) && n > 0 ? n : fallbackIdx + 1;
  }

  isPdfInkRoot(rootEl) {
    if (!(rootEl instanceof HTMLElement)) return false;
    if (this.isNativePdfRoot(rootEl)) return true;
    const leaf = this.findInkLeafForRoot(rootEl);
    const filePath = leaf?.view?.file?.path || leaf?.getViewState?.()?.state?.file || leaf?.view?.annotation?.sourcePath || '';
    if (typeof filePath === 'string' && /\.pdf$/i.test(filePath.trim())) return true;
    return Boolean(
      rootEl.querySelector('.mobile-ink-pdf-page-background, .mobile-ink-pdf-background, .mobile-ink-pdf-page-nav')
    );
  }

  getPdfInfoForRoot(rootEl) {
    const leaf = this.findInkLeafForRoot(rootEl);
    const view = leaf?.view || null;
    const kind = this.isNativePdfRoot(rootEl) ? 'native' : 'ink';
    const sourcePath = String(
      view?.file?.path ||
      leaf?.getViewState?.()?.state?.file ||
      view?.annotation?.sourcePath ||
      ''
    ).trim();
    const basename = sourcePath
      ? sourcePath.split('/').pop().replace(/\.pdf$/i, '')
      : (view?.getDisplayText?.() || 'PDF').replace(/^Ink:\s*/i, '').replace(/\.pdf$/i, '');
    return { leaf, view, kind, sourcePath, basename };
  }

  getActivePdfInkRoot() {
    const activeLeaf = this.app.workspace.activeLeaf || this.app.workspace.getMostRecentLeaf?.();
    const container = activeLeaf?.view?.containerEl;
    if (container) {
      if (this.isNativePdfRoot(container)) return container;
      const inkRoot = container.querySelector?.('.mobile-ink-root');
      if (inkRoot && this.isPdfInkRoot(inkRoot)) return inkRoot;
    }
    for (const r of this.activePdfRoots) {
      if (r && r.isConnected && r.offsetParent !== null && this.getPdfRootKind(r)) return r;
    }
    return null;
  }

  syncAllPdfInkViews() {
    // Clean up detached roots
    for (const rootEl of Array.from(this.activePdfRoots)) {
      if (!rootEl || !rootEl.isConnected) {
        this.detachPdfRoot(rootEl);
      }
    }

    const inkRoots = Array.from(document.querySelectorAll('.mobile-ink-root'));
    const nativeRoots = Array.from(document.querySelectorAll('.workspace-leaf-content[data-type="pdf"]:not(.pdf-embed)'));
    const allRoots = [...nativeRoots, ...inkRoots];

    for (const rootEl of allRoots) {
      if (!(rootEl instanceof HTMLElement)) continue;
      const kind = this.getPdfRootKind(rootEl);
      if (!kind) continue;
      const sel = this.getPdfSelectors(kind);

      if (!this.pdfRootStates.has(rootEl)) {
        this.attachPdfRoot(rootEl, kind);
      } else {
        const st = this.pdfRootStates.get(rootEl);
        st.kind = kind;
        const { sourcePath, leaf } = this.getPdfInfoForRoot(rootEl);
        const isVisible = rootEl.offsetParent !== null;
        if (sourcePath && sourcePath !== st.sourcePath) {
          this.savePdfPositionForState(st, false);
          st.sourcePath = sourcePath;
          st.mountedAt = Date.now();
          st.lastGoodPos = this.getSavedPdfPosition(rootEl, sourcePath) || null;
          st.userInteracted = false;
          st.lastUserInteractAt = 0;
          if (kind !== 'native' || !this.hasExplicitNativePdfTarget(rootEl)) {
            this.beginPdfPositionRestore(st);
          }
        } else if (st.wasHidden && isVisible) {
          // Tab switched back from display:none
          st.wasHidden = false;
          st.isActive = this.app.workspace.activeLeaf === leaf;
          if (kind === 'native') {
            const curScrollEl = st.scrollEl || rootEl.querySelector(sel.scroll);
            const hasSavedOffset = Boolean(
              st.lastGoodPos && (st.lastGoodPos.pageNumber > 1 || (st.lastGoodPos.scrollTop || 0) > 24)
            );
            const resetToTop = !curScrollEl || curScrollEl.scrollTop <= 4;
            if (resetToTop && hasSavedOffset && Date.now() - st.lastUserInteractAt > 2000) {
              st.userInteracted = false;
              st.lastUserInteractAt = 0;
              this.beginPdfPositionRestore(st, st.lastGoodPos);
            }
          } else {
            // Mobile Ink: block zoom/layout 2x*p+0.5 scroll jump on tab restore
            st.userInteracted = false;
            st.lastUserInteractAt = 0;
            this.beginPdfPositionRestore(st, st.lastGoodPos);
          }
        } else if (!isVisible) {
          st.wasHidden = true;
          st.isActive = false;
        }
        const scrollEl = rootEl.querySelector(sel.scroll);
        if (scrollEl && scrollEl !== st.scrollEl) {
          this.bindPdfScrollElement(st, scrollEl);
        }
      }

      if (kind === 'native') {
        this.injectNativePdfAskToolbarButton(rootEl);
      } else {
        this.injectPdfAskToolbarButton(rootEl);
        this.enhanceNativePdfCaptureMenu(rootEl);
        this.enhanceNativePdfTextMenu(rootEl);
      }
    }

    // Also catch menus mounted directly under document.body
    document.querySelectorAll('.mobile-ink-capture-menu').forEach((menu) => this.enhanceCaptureMenuElement(menu));
    document.querySelectorAll('.mobile-ink-pdf-text-menu').forEach((menu) => this.enhanceTextMenuElement(menu));
  }

  handlePdfActiveLeafChange() {
    const activeLeaf = this.app.workspace.activeLeaf;
    for (const rootEl of Array.from(this.activePdfRoots)) {
      if (!rootEl || !rootEl.isConnected) continue;
      const st = this.pdfRootStates.get(rootEl);
      if (!st) continue;
      const { leaf } = this.getPdfInfoForRoot(rootEl);
      const isNowActive = Boolean(leaf && activeLeaf === leaf);
      const isVisible = rootEl.offsetParent !== null;
      if (st.isActive && !isNowActive) {
        // Leaving this PDF tab: flush last valid position (never hidden/jumped DOM)
        if (isVisible && !st.restoring && (st.kind === 'native' || Date.now() - st.lastUserInteractAt < 4000)) {
          this.savePdfPositionForState(st, false);
        }
        st.isActive = false;
        if (!isVisible) st.wasHidden = true;
        this.cancelPdfRestore(st);
      } else if (!st.isActive && isNowActive) {
        const wasHiddenBefore = st.wasHidden;
        st.isActive = true;
        if (isVisible) st.wasHidden = false;
        if (st.kind === 'native') {
          const sel = this.getPdfSelectors('native');
          const scrollEl = st.scrollEl || rootEl.querySelector(sel.scroll);
          const hasSavedOffset = Boolean(
            st.lastGoodPos && (st.lastGoodPos.pageNumber > 1 || (st.lastGoodPos.scrollTop || 0) > 24)
          );
          const resetToTop = !scrollEl || scrollEl.scrollTop <= 4;
          if (wasHiddenBefore && resetToTop && hasSavedOffset && Date.now() - st.lastUserInteractAt > 2000) {
            st.userInteracted = false;
            st.lastUserInteractAt = 0;
            this.beginPdfPositionRestore(st, st.lastGoodPos);
          }
        } else {
          const allowJumpCheck = Date.now() - st.lastUserInteractAt > 3500;
          const shouldRestore = wasHiddenBefore || !isVisible || (allowJumpCheck && this.didPdfScrollJump(st));
          if (shouldRestore) {
            st.userInteracted = false;
            st.lastUserInteractAt = 0;
            this.beginPdfPositionRestore(st, st.lastGoodPos);
          }
        }
      } else if (!isVisible) {
        st.wasHidden = true;
      }
    }
  }

  computeExpectedScrollTop(rootEl, scrollEl, target, kind = null) {
    if (!rootEl || !scrollEl || !target) return null;
    const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
    if (maxScroll < 60) return null;
    const resolvedKind = kind || this.getPdfRootKind(rootEl) || 'ink';
    const sel = this.getPdfSelectors(resolvedKind);

    let targetTop = null;
    const pageEls = Array.from(rootEl.querySelectorAll(sel.page));
    const targetPageNum = Math.max(1, Number(target.pageNumber) || 1);
    let pageEl = null;
    if (resolvedKind === 'native') {
      pageEl = pageEls.find((el) => parseInt(el.getAttribute('data-page-number') || '', 10) === targetPageNum) || null;
    }
    if (!pageEl && pageEls.length >= targetPageNum) {
      pageEl = pageEls[targetPageNum - 1];
    }
    if (pageEl) {
      const pRect = pageEl.getBoundingClientRect();
      const sRect = scrollEl.getBoundingClientRect();
      if (pRect.height > 20) {
        const offsetPx = (Number(target.pageOffsetRatio) || 0) * pRect.height;
        targetTop = (pRect.top - sRect.top) + scrollEl.scrollTop + offsetPx;
      }
    }
    if (targetTop === null && Number(target.scrollRatio) > 0) {
      targetTop = Number(target.scrollRatio) * maxScroll;
    }
    if (targetTop === null && Number(target.scrollTop) > 0 && scrollEl.scrollHeight >= Number(target.scrollTop)) {
      targetTop = Number(target.scrollTop);
    }
    if (targetTop === null) return null;
    return Math.max(0, Math.min(maxScroll, Math.round(targetTop)));
  }

  didPdfScrollJump(state) {
    if (!state || !state.lastGoodPos || !state.rootEl || state.rootEl.offsetParent === null) return false;
    const sel = this.getPdfSelectors(state.kind || 'ink');
    const scrollEl = state.scrollEl || state.rootEl.querySelector(sel.scroll);
    if (!scrollEl) return false;
    const expected = this.computeExpectedScrollTop(state.rootEl, scrollEl, state.lastGoodPos, state.kind);
    if (expected === null) return false;
    return Math.abs(scrollEl.scrollTop - expected) > 80;
  }

  attachPdfRoot(rootEl, kind = 'ink') {
    const { sourcePath, view, leaf } = this.getPdfInfoForRoot(rootEl);
    const sel = this.getPdfSelectors(kind);
    const savedSeed = this.getSavedPdfPosition(rootEl, sourcePath);
    const state = {
      rootEl,
      kind,
      scrollEl: null,
      sourcePath,
      view,
      leaf,
      mountedAt: Date.now(),
      isActive: Boolean(leaf && this.app.workspace.activeLeaf === leaf),
      wasHidden: rootEl.offsetParent === null,
      lastGoodPos: savedSeed || null,
      restoring: false,
      userInteracted: false,
      lastUserInteractAt: 0,
      restoreTimer: null,
      saveTimer: null,
      resizeObs: null,
      lastSavedTop: savedSeed?.scrollTop ?? -1,
      cleanupFns: [],
      scrollCleanupFns: [],
      lastTextSelection: '',
    };

    // OCR / text layer selection repair (for Mobile Ink PDF only; native PDF is already clean)
    const onSelectStart = (ev) => {
      if (state.kind !== 'ink') return;
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target || !target.closest('.mobile-ink-pdf-text-layer')) return;
      if (this.isPdfInkDrawingOrOverlayMode(rootEl)) return;
      ev.stopPropagation();
    };
    const onDragStart = (ev) => {
      if (state.kind !== 'ink') return;
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target || !target.closest('.mobile-ink-pdf-text-layer')) return;
      if (target.closest('.mobile-ink-pdf-link')) return;
      ev.preventDefault();
    };
    const onPointerDown = (ev) => {
      if (state.kind !== 'ink') return;
      if (ev.button !== 0 || ev.pointerType !== 'mouse') return;
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target) return;
      if (!target.closest('.mobile-ink-pdf-text-layer')) return;
      if (target.closest('.mobile-ink-pdf-link, .mobile-ink-pdf-text-selection-handle, .mobile-ink-pdf-text-note-marker, .mobile-ink-toolbar, .mobile-ink-selection-menu')) return;
      if (this.isPdfInkDrawingOrOverlayMode(rootEl)) return;
      if (rootEl.classList.contains('mobile-ink-browse-mode') || rootEl.classList.contains('mobile-ink-select-mode')) {
        ev.stopPropagation();
      }
    };
    const onUserInteract = () => {
      state.userInteracted = true;
      state.lastUserInteractAt = Date.now();
      if (state.restoring) {
        this.cancelPdfRestore(state);
      }
    };
    const onDocNavPointerDown = (ev) => {
      if (rootEl.offsetParent === null) return;
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target) return;
      if (
        target.closest(
          '.mobile-ink-pdf-page-nav, .mobile-ink-pdf-link, .pdf-toolbar, .pdf-findbar, .pdf-outline-view, .pdf-sidebar-container, .linkAnnotation, .workspace-leaf-content[data-type*="outline"], .quiet-outline, .xu-quiet-outline, .n-tree, .n-tree-node, .tree-item-self, .mobile-ink-outline, .internal-link'
        )
      ) {
        state.userInteracted = true;
        state.lastUserInteractAt = Date.now();
        if (state.restoring) {
          this.cancelPdfRestore(state);
        }
      }
    };
    const onMouseUpTrackSel = () => {
      try {
        const selObj = window.getSelection();
        const txt = selObj ? String(selObj.toString() || '').trim() : '';
        if (txt && selObj.anchorNode && rootEl.contains(selObj.anchorNode)) {
          state.lastTextSelection = txt;
          if (state.kind === 'native') {
            window.setTimeout(() => this.showNativePdfSelectionPill(rootEl), 40);
          }
        } else if (state.kind === 'native') {
          this.hideNativePdfSelectionPill();
        }
      } catch (_e) {}
    };

    if (kind === 'ink') {
      rootEl.addEventListener('selectstart', onSelectStart, true);
      rootEl.addEventListener('dragstart', onDragStart, true);
      rootEl.addEventListener('pointerdown', onPointerDown, true);
    }
    rootEl.addEventListener('wheel', onUserInteract, { capture: true, passive: true });
    rootEl.addEventListener('touchstart', onUserInteract, { capture: true, passive: true });
    rootEl.addEventListener('keydown', onUserInteract, { capture: true });
    rootEl.addEventListener('mouseup', onMouseUpTrackSel, { capture: true });
    document.addEventListener('pointerdown', onDocNavPointerDown, true);

    state.cleanupFns.push(() => {
      if (kind === 'ink') {
        rootEl.removeEventListener('selectstart', onSelectStart, true);
        rootEl.removeEventListener('dragstart', onDragStart, true);
        rootEl.removeEventListener('pointerdown', onPointerDown, true);
      }
      rootEl.removeEventListener('wheel', onUserInteract, true);
      rootEl.removeEventListener('touchstart', onUserInteract, true);
      rootEl.removeEventListener('keydown', onUserInteract, true);
      rootEl.removeEventListener('mouseup', onMouseUpTrackSel, true);
      document.removeEventListener('pointerdown', onDocNavPointerDown, true);
    });

    this.pdfRootStates.set(rootEl, state);
    this.activePdfRoots.add(rootEl);

    const scrollEl = rootEl.querySelector(sel.scroll);
    if (scrollEl) {
      this.bindPdfScrollElement(state, scrollEl);
    }

    if (kind !== 'native' || !this.hasExplicitNativePdfTarget(rootEl)) {
      this.beginPdfPositionRestore(state, savedSeed);
    }
  }

  isPdfInkDrawingOrOverlayMode(rootEl) {
    if (!rootEl) return true;
    const cl = rootEl.classList;
    return (
      cl.contains('mobile-ink-pen-mode') ||
      cl.contains('mobile-ink-eraser-mode') ||
      cl.contains('mobile-ink-highlighter-mode') ||
      cl.contains('mobile-ink-capture-mode') ||
      cl.contains('mobile-ink-stroke-select-mode') ||
      cl.contains('mobile-ink-cloze-select-mode') ||
      cl.contains('mirb-pdf-ask-mode')
    );
  }

  bindPdfScrollElement(state, scrollEl) {
    for (const fn of state.scrollCleanupFns) {
      try { fn(); } catch (_e) {}
    }
    state.scrollCleanupFns = [];
    state.scrollEl = scrollEl;

    const onScroll = () => {
      if (state.kind === 'native') {
        this.hideNativePdfSelectionPill();
      }
      if (state.restoring) return;
      if (state.rootEl.offsetParent === null || scrollEl.scrollHeight < 100) {
        state.wasHidden = true;
        return;
      }
      if (state.kind === 'native') {
        const earlyTopZero =
          scrollEl.scrollTop <= 4 &&
          !state.userInteracted &&
          Date.now() - (state.mountedAt || 0) < 1500 &&
          state.lastGoodPos &&
          (state.lastGoodPos.pageNumber > 1 || (state.lastGoodPos.scrollTop || 0) > 24);
        if (earlyTopZero) return;
      } else {
        const recentUser = state.userInteracted && Date.now() - state.lastUserInteractAt < 2500;
        if (!recentUser) {
          // Programmatic scroll jump (e.g. Mobile Ink's 2x*p+0.5 bug on zoom/tab restore): block save & snap back!
          if (state.lastGoodPos && this.didPdfScrollJump(state)) {
            this.beginPdfPositionRestore(state, state.lastGoodPos);
          }
          return;
        }
      }
      if (state.saveTimer !== null) window.clearTimeout(state.saveTimer);
      state.saveTimer = window.setTimeout(() => {
        state.saveTimer = null;
        this.savePdfPositionForState(state, false);
      }, 220);
    };
    const onScrollBarDown = () => {
      state.userInteracted = true;
      state.lastUserInteractAt = Date.now();
      if (state.restoring) this.cancelPdfRestore(state);
    };

    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    scrollEl.addEventListener('pointerdown', onScrollBarDown, { passive: true });
    state.scrollCleanupFns.push(() => {
      scrollEl.removeEventListener('scroll', onScroll);
      scrollEl.removeEventListener('pointerdown', onScrollBarDown);
    });
  }

  cancelPdfRestore(state) {
    if (!state) return;
    state.restoring = false;
    if (state.restoreTimer !== null) {
      window.clearTimeout(state.restoreTimer);
      state.restoreTimer = null;
    }
    if (state.resizeObs) {
      try { state.resizeObs.disconnect(); } catch (_e) {}
      state.resizeObs = null;
    }
  }

  detachPdfRoot(rootEl) {
    const state = this.pdfRootStates.get(rootEl);
    if (state) {
      this.savePdfPositionForState(state, false);
      this.cancelPdfRestore(state);
      if (state.saveTimer !== null) {
        window.clearTimeout(state.saveTimer);
        state.saveTimer = null;
      }
      for (const fn of state.scrollCleanupFns) {
        try { fn(); } catch (_e) {}
      }
      for (const fn of state.cleanupFns) {
        try { fn(); } catch (_e) {}
      }
      this.pdfRootStates.delete(rootEl);
    }
    this.activePdfRoots.delete(rootEl);
    if (this.activePdfAsk && this.activePdfAsk.rootEl === rootEl) {
      this.exitPdfRegionAskMode();
    }
  }

  measurePdfPosition(rootEl, scrollEl, kind = null) {
    if (!rootEl || !scrollEl) return null;
    const resolvedKind = kind || this.getPdfRootKind(rootEl) || 'ink';
    const sel = this.getPdfSelectors(resolvedKind);
    const scrollTop = Number(scrollEl.scrollTop) || 0;
    const scrollLeft = Number(scrollEl.scrollLeft) || 0;
    const scrollHeight = Number(scrollEl.scrollHeight) || 0;
    const clientHeight = Number(scrollEl.clientHeight) || 0;
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    if (maxScroll < 20) return null;

    const scrollRatio = Math.max(0, Math.min(1, scrollTop / maxScroll));
    const pageEls = Array.from(rootEl.querySelectorAll(sel.page));
    const totalPagesFromDom = pageEls.length;
    const scrollRect = scrollEl.getBoundingClientRect();

    let pageNumber = 1;
    let totalPages = totalPagesFromDom || 1;
    let pageOffsetRatio = 0;

    if (pageEls.length > 0) {
      const anchorY = scrollRect.top + Math.min(120, Math.max(24, scrollRect.height * 0.14));
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < pageEls.length; i++) {
        const r = pageEls[i].getBoundingClientRect();
        if (r.height < 4) continue;
        if (r.top <= anchorY && r.bottom >= anchorY) {
          bestIdx = i;
          bestDist = 0;
          pageOffsetRatio = Math.max(0, Math.min(0.999, (anchorY - r.top) / Math.max(1, r.height)));
          break;
        }
        const dist = Math.min(Math.abs(r.top - anchorY), Math.abs(r.bottom - anchorY));
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
          pageOffsetRatio = Math.max(0, Math.min(0.999, (anchorY - r.top) / Math.max(1, r.height)));
        }
      }
      pageNumber = resolvedKind === 'native'
        ? this.getPdfPageNumberFromEl(pageEls[bestIdx], bestIdx)
        : bestIdx + 1;
    }

    const { view } = this.getPdfInfoForRoot(rootEl);
    if (resolvedKind === 'native') {
      const pdfApp = view?.viewer?.child?.pdfViewer;
      const pagesCount = Number(pdfApp?.pagesCount || pdfApp?.pdfDocument?.numPages || 0);
      if (pagesCount > 0) totalPages = Math.max(totalPages, pagesCount);
    } else {
      const navText = rootEl.querySelector('.mobile-ink-pdf-page-nav')?.textContent || '';
      const navMatch = navText.match(/(\d+)\s*\/\s*(\d+)/);
      if (navMatch) {
        totalPages = Math.max(totalPages, parseInt(navMatch[2], 10) || totalPages);
        if (pageEls.length === 0) pageNumber = Math.max(1, parseInt(navMatch[1], 10) || 1);
      }
    }

    const zoom = resolvedKind === 'native'
      ? Number(view?.viewer?.child?.pdfViewer?.pdfViewer?.currentScale || view?.viewer?.child?.pdfViewer?.currentScale || 0)
      : Number(view?.zoom) || 0;

    return {
      scrollTop: Math.round(scrollTop),
      scrollLeft: Math.round(scrollLeft),
      scrollHeight: Math.round(scrollHeight),
      scrollRatio: Number(scrollRatio.toFixed(6)),
      pageNumber,
      totalPages,
      pageOffsetRatio: Number(pageOffsetRatio.toFixed(6)),
      zoom: zoom > 0 ? Number(zoom.toFixed(4)) : null,
      updatedAt: Date.now(),
    };
  }

  savePdfPositionForState(state, immediate = false) {
    if (!state || !state.sourcePath || !state.rootEl || !state.rootEl.isConnected) return;
    if (state.restoring) return;
    if (state.rootEl.offsetParent === null) return;
    if (state.kind !== 'native') {
      if (!state.userInteracted) return;
      if (Date.now() - state.lastUserInteractAt > 4000) return;
    }
    const sel = this.getPdfSelectors(state.kind || 'ink');
    const scrollEl = state.scrollEl || state.rootEl.querySelector(sel.scroll);
    if (!scrollEl || scrollEl.scrollHeight < 100) return;
    if (
      state.kind === 'native' &&
      scrollEl.scrollTop <= 4 &&
      !state.userInteracted &&
      Date.now() - (state.mountedAt || 0) < 1500 &&
      state.lastGoodPos &&
      (state.lastGoodPos.pageNumber > 1 || (state.lastGoodPos.scrollTop || 0) > 24)
    ) {
      return;
    }
    const pos = this.measurePdfPosition(state.rootEl, scrollEl, state.kind);
    if (!pos) return;
    this.settings.pdfPositions[state.sourcePath] = pos;
    state.lastGoodPos = pos;
    state.lastSavedTop = pos.scrollTop;
    if (immediate) {
      if (this.saveDataTimer !== null) {
        window.clearTimeout(this.saveDataTimer);
        this.saveDataTimer = null;
      }
      void this.saveData(this.settings);
    } else {
      this.scheduleSaveSettings(300);
    }
  }

  hasExplicitNativePdfTarget(rootEl) {
    try {
      const { view, leaf } = this.getPdfInfoForRoot(rootEl);
      const vs = leaf?.getViewState?.()?.state || null;
      const es = view?.getEphemeralState?.() || null;
      const candidates = [
        vs?.subpath,
        vs?.eState?.subpath,
        es?.subpath,
        view?.viewer?.child?.subpath,
        view?.viewer?.child?.pdfViewer?.initialBookmark,
      ];
      for (const c of candidates) {
        if (typeof c === 'string' && /#?(page|selection|annotation|nameddest|height|offset)=/i.test(c)) {
          return true;
        }
      }
      if (Number(vs?.page) > 1 || Number(es?.page) > 1) return true;
    } catch (_e) {}
    return false;
  }

  flushAllPdfPositions(immediate = false) {
    for (const rootEl of Array.from(this.activePdfRoots)) {
      const state = this.pdfRootStates.get(rootEl);
      if (state) this.savePdfPositionForState(state, immediate);
    }
  }

  getSavedPdfPosition(rootEl, sourcePath) {
    if (!sourcePath) return null;
    const own = this.settings?.pdfPositions?.[sourcePath];
    if (own && (own.pageNumber > 1 || own.scrollTop > 24 || own.scrollRatio > 0.005)) {
      return own;
    }
    // Seed from Mobile Ink's annotation.lastPosition if bridge has no record yet
    const { view } = this.getPdfInfoForRoot(rootEl);
    const lp = view?.annotation?.lastPosition;
    if (lp && (Number(lp.pageNumber) > 1 || Number(lp.offsetRatio) > 0.01)) {
      return {
        pageNumber: Number(lp.pageNumber) || 1,
        pageOffsetRatio: Number(lp.offsetRatio) || 0,
        scrollRatio: 0,
        scrollTop: 0,
        scrollLeft: 0,
        zoom: Number(lp.zoom) || null,
        updatedAt: Number(lp.updatedAt) || Date.now(),
      };
    }
    return own || null;
  }

  beginPdfPositionRestore(state, explicitTarget = null) {
    if (!state || !state.sourcePath || !state.rootEl) return;
    const target = explicitTarget || state.lastGoodPos || this.getSavedPdfPosition(state.rootEl, state.sourcePath);
    if (!target || (target.pageNumber <= 1 && (target.scrollTop || 0) <= 24 && (target.scrollRatio || 0) <= 0.005)) {
      return;
    }

    this.cancelPdfRestore(state);
    state.restoring = true;
    const startTs = Date.now();
    const deadline = startTs + 6500;
    let settledCount = 0;

    const sel = this.getPdfSelectors(state.kind || 'ink');
    const applyOnce = () => {
      if (!state.restoring || state.userInteracted || !state.rootEl?.isConnected) {
        this.cancelPdfRestore(state);
        return true;
      }
      if (state.rootEl.offsetParent === null) {
        return false;
      }
      const scrollEl = state.scrollEl || state.rootEl.querySelector(sel.scroll);
      if (!scrollEl) return false;
      if (scrollEl !== state.scrollEl) this.bindPdfScrollElement(state, scrollEl);

      const clamped = this.computeExpectedScrollTop(state.rootEl, scrollEl, target, state.kind);
      if (clamped === null) return false;
      if (clamped <= 4 && (target.pageNumber > 1 || (target.scrollTop || 0) > 24)) return false;

      if (Math.abs(scrollEl.scrollTop - clamped) > 4) {
        scrollEl.scrollTop = clamped;
        if (Number(target.scrollLeft) > 0) {
          scrollEl.scrollLeft = Math.max(0, Number(target.scrollLeft));
        }
        try {
          scrollEl.dispatchEvent(new Event('scroll'));
        } catch (_e) {}
        settledCount = 0;
        return false;
      }
      settledCount++;
      return settledCount >= 4 && Date.now() - startTs >= 1200;
    };

    const tick = () => {
      if (!state.restoring || state.userInteracted || !state.rootEl?.isConnected) {
        this.cancelPdfRestore(state);
        return;
      }
      const done = applyOnce();
      if (done || Date.now() >= deadline) {
        this.cancelPdfRestore(state);
        return;
      }
      state.restoreTimer = window.setTimeout(tick, settledCount > 0 ? 280 : 120);
    };

    if (typeof ResizeObserver !== 'undefined') {
      const scrollEl = state.scrollEl || state.rootEl.querySelector(sel.scroll);
      if (scrollEl) {
        try {
          state.resizeObs = new ResizeObserver(() => {
            if (state.restoring && !state.userInteracted) applyOnce();
          });
          state.resizeObs.observe(scrollEl);
          // Observe pageFrame too so zoom height changes re-anchor immediately!
          const pageFrame = state.rootEl.querySelector(sel.pageFrame) || scrollEl.firstElementChild;
          if (pageFrame && pageFrame !== scrollEl) {
            state.resizeObs.observe(pageFrame);
          }
        } catch (_e) {}
      }
    }

    // Also run once synchronously on next frame to minimize any visible jump flash
    window.requestAnimationFrame(() => {
      if (state.restoring && !state.userInteracted) applyOnce();
    });
    state.restoreTimer = window.setTimeout(tick, 100);
  }

  injectNativePdfAskToolbarButton(rootEl) {
    // Strictly target the main PDF toolbar, never .pdf-findbar search bar!
    const toolbar = rootEl.querySelector('.pdf-toolbar:not(.pdf-findbar)');
    if (toolbar && !toolbar.querySelector('.mirb-pdf-ask-toolbar-btn')) {
      const host = toolbar.querySelector('.pdf-toolbar-right') || toolbar;
      const sep = document.createElement('div');
      sep.className = 'pdf-toolbar-divider mirb-pdf-injected';
      host.appendChild(sep);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'clickable-icon mirb-pdf-ask-toolbar-btn mirb-native-pdf-toolbar-btn mirb-pdf-injected';
      btn.setAttribute('aria-label', '框选区域 Ask Gemini');
      btn.setAttribute('title', '框选 PDF 区域发给 Ask Gemini / OmniChat（省去截图拖拽）');
      obsidian.setIcon(btn, 'sparkles');
      btn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
      btn.addEventListener('mousedown', (ev) => ev.stopPropagation());
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.togglePdfRegionAskMode(rootEl);
      });
      host.appendChild(btn);
    }

    // Bottom-right floating pill removed in favor of PDF right-click menu ("框选问 Gemini").
    // Clean up any stale pill left over from an earlier plugin session.
    const stage = rootEl.querySelector('.pdf-container') || rootEl.querySelector('.view-content');
    stage?.querySelectorAll('.mirb-pdf-ask-fab').forEach((el) => el.remove());
  }

  ensureNativePdfSelectionPill(targetDoc = document) {
    const ownerDoc = targetDoc || document;
    if (this.nativeSelPillEl && this.nativeSelPillEl.isConnected && this.nativeSelPillEl.ownerDocument === ownerDoc) return this.nativeSelPillEl;
    if (this.nativeSelPillEl) {
      try { this.nativeSelPillEl.remove(); } catch (_) {}
      this.nativeSelPillEl = null;
    }
    const pill = ownerDoc.createElement('div');
    pill.className = 'mirb-native-sel-ask-pill';
    const prevent = (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
    };
    pill.addEventListener('pointerdown', prevent);
    pill.addEventListener('mousedown', prevent);

    const askBtn = document.createElement('button');
    askBtn.type = 'button';
    askBtn.className = 'mirb-pdf-ask-btn is-primary mirb-native-sel-ask-main';
    const ic = document.createElement('span');
    ic.style.display = 'inline-flex';
    obsidian.setIcon(ic, 'sparkles');
    askBtn.appendChild(ic);
    const lb = document.createElement('span');
    lb.textContent = 'Ask Gemini';
    askBtn.appendChild(lb);
    askBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const ctx = this.nativeSelContext;
      this.hideNativePdfSelectionPill();
      if (!ctx || !ctx.text) return;
      const askPlugin = this.app?.plugins?.plugins?.[ASK_GEMINI_PLUGIN_ID];
      if (askPlugin && typeof askPlugin.sendToOmniChat === 'function') {
        void askPlugin.sendToOmniChat({
          autoSubmit: false,
          suffix: askPlugin.settings?.defaultSuffix || '',
          captured: { text: ctx.wrapped, line: null },
        });
      }
    });

    const caretBtn = document.createElement('button');
    caretBtn.type = 'button';
    caretBtn.className = 'mirb-pdf-ask-btn is-icon mirb-native-sel-ask-caret';
    caretBtn.textContent = '▾';
    caretBtn.title = '选择 OmniChat 目标对话';
    caretBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const ctx = this.nativeSelContext;
      if (!ctx || !ctx.text) return;
      const askPlugin = this.app?.plugins?.plugins?.[ASK_GEMINI_PLUGIN_ID];
      const menu = new obsidian.Menu();
      const sendTo = (opts) => {
        this.hideNativePdfSelectionPill();
        void askPlugin?.sendToOmniChat?.({
          leaf: opts.leaf || null,
          tabId: opts.tabId || null,
          openNewService: opts.openNewService || null,
          autoSubmit: false,
          suffix: askPlugin.settings?.defaultSuffix || '',
          captured: { text: ctx.wrapped, line: null },
        });
      };
      menu.addItem((it) => it.setTitle('发到当前 OmniChat').setIcon('sparkles').onClick(() => sendTo({})));
      const tabs = typeof askPlugin?.getOmniChatTabsList === 'function' ? askPlugin.getOmniChatTabsList() : [];
      if (tabs.length > 0) {
        menu.addSeparator();
        for (const tb of tabs) {
          menu.addItem((it) =>
            it.setTitle(`发到：${tb.title}${tb.active ? '（当前）' : ''}`)
              .setIcon(tb.service === 'chatgpt' ? 'message-square' : 'sparkles')
              .onClick(() => sendTo({ leaf: tb.leaf, tabId: tb.id }))
          );
        }
      }
      menu.addSeparator();
      menu.addItem((it) => it.setTitle('新建 OmniChat Gemini 标签页').setIcon('plus-circle').onClick(() => sendTo({ openNewService: 'gemini' })));
      menu.addItem((it) => it.setTitle('新建 OmniChat ChatGPT 标签页').setIcon('plus-circle').onClick(() => sendTo({ openNewService: 'chatgpt' })));
      menu.showAtMouseEvent(ev);
    });

    pill.appendChild(askBtn);
    pill.appendChild(caretBtn);
    ownerDoc.body.appendChild(pill);
    this.nativeSelPillEl = pill;
    return pill;
  }

  showNativePdfSelectionPill(rootEl) {
    if (!this.app?.plugins?.plugins?.[ASK_GEMINI_PLUGIN_ID]) return;
    if (this.activePdfAsk) return;
    const ownerDoc = rootEl?.ownerDocument || document;
    const ownerWin = ownerDoc.defaultView || window;
    const sel = ownerWin.getSelection ? ownerWin.getSelection() : ownerDoc.getSelection?.();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      this.hideNativePdfSelectionPill();
      return;
    }
    const text = String(sel.toString() || '').trim();
    if (!text) {
      this.hideNativePdfSelectionPill();
      return;
    }
    const anchorEl = sel.anchorNode && sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
    if (!anchorEl || !rootEl.contains(anchorEl) || !anchorEl.closest('.textLayer')) {
      this.hideNativePdfSelectionPill();
      return;
    }
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width < 2 && rect.height < 2)) {
      this.hideNativePdfSelectionPill();
      return;
    }

    const pageEl = anchorEl.closest('.page');
    const pageNum = pageEl ? this.getPdfPageNumberFromEl(pageEl, 0) : null;
    const { basename } = this.getPdfInfoForRoot(rootEl);
    const wrapped = `来自《${basename}》${pageNum ? ' 第 ' + pageNum + ' 页' : ''}：\n${text}`;
    this.nativeSelContext = { text, wrapped, pageNum, basename };

    const pill = this.ensureNativePdfSelectionPill(ownerDoc);
    pill.classList.add('is-visible');
    pill.style.visibility = 'hidden';
    const pw = pill.offsetWidth || 136;
    const ph = pill.offsetHeight || 32;
    let left = Math.min(ownerWin.innerWidth - pw - 10, Math.max(10, rect.right - pw));
    let top = rect.top - ph - 8;
    if (top < 46) top = Math.min(ownerWin.innerHeight - ph - 10, rect.bottom + 8);
    pill.style.left = `${Math.round(left)}px`;
    pill.style.top = `${Math.round(top)}px`;
    pill.style.visibility = 'visible';
  }

  hideNativePdfSelectionPill() {
    if (this.nativeSelPillEl) {
      this.nativeSelPillEl.classList.remove('is-visible');
    }
    this.nativeSelContext = null;
  }

  injectPdfAskToolbarButton(rootEl) {
    const dock = rootEl.querySelector('.mobile-ink-toolbar-dock');
    if (!dock || dock.querySelector('.mirb-pdf-ask-toolbar-btn')) return;

    const sep = document.createElement('div');
    sep.className = 'mirb-pdf-ask-toolbar-sep mirb-pdf-injected';
    dock.appendChild(sep);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mirb-pdf-ask-toolbar-btn mirb-pdf-injected';
    btn.setAttribute('aria-label', '框选区域 Ask Gemini');
    btn.setAttribute('title', '框选 PDF 区域发给 Ask Gemini / OmniChat（省去截图拖拽）');
    obsidian.setIcon(btn, 'sparkles');
    const preventSteal = (ev) => {
      ev.stopPropagation();
    };
    btn.addEventListener('pointerdown', preventSteal);
    btn.addEventListener('mousedown', preventSteal);
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.togglePdfRegionAskMode(rootEl);
    });
    dock.appendChild(btn);
  }

  enhanceNativePdfCaptureMenu(rootEl) {
    rootEl.querySelectorAll('.mobile-ink-capture-menu').forEach((menu) => this.enhanceCaptureMenuElement(menu));
  }

  enhanceCaptureMenuElement(menu) {
    if (!(menu instanceof HTMLElement) || !menu.isConnected) return;
    const actions = menu.querySelector('.mobile-ink-capture-menu-actions') || menu;
    if (actions.querySelector('.mirb-pdf-native-ask-btn')) return;
    if (!this.app?.plugins?.plugins?.[ASK_GEMINI_PLUGIN_ID]) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mobile-ink-selection-menu-button mirb-pdf-native-ask-btn mirb-pdf-injected';
    btn.setAttribute('aria-label', '发到 Ask Gemini / OmniChat');
    btn.setAttribute('title', '将框选截图直接发到 OmniChat Gemini（右键选择目标对话）');
    obsidian.setIcon(btn, 'sparkles');

    const getCaptureContext = () => {
      const rootEl = menu.closest('.mobile-ink-root') || this.getActivePdfInkRoot();
      if (!rootEl) return null;
      const box = rootEl.querySelector('.mobile-ink-capture-box');
      if (!box) return null;
      const rect = box.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8) return null;
      return this.compositePdfRegionToPng(rootEl, rect);
    };

    btn.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
    });
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const data = getCaptureContext();
      if (!data) {
        new obsidian.Notice('未找到当前框选区域');
        return;
      }
      this.sendPdfRegionToTarget(data, { target: 'omnichat', includeText: false });
    });
    btn.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const data = getCaptureContext();
      if (!data) return;
      this.openPdfRegionMenu(ev, data, { includeText: false });
    });

    actions.prepend(btn);
  }

  enhanceNativePdfTextMenu(rootEl) {
    rootEl.querySelectorAll('.mobile-ink-pdf-text-menu').forEach((menu) => this.enhanceTextMenuElement(menu));
  }

  enhanceTextMenuElement(menu) {
    if (!(menu instanceof HTMLElement) || !menu.isConnected) return;
    const actions = menu.querySelector('.mobile-ink-pdf-menu-actions') || menu;
    if (actions.querySelector('.mirb-pdf-native-ask-btn')) return;
    if (!this.app?.plugins?.plugins?.[ASK_GEMINI_PLUGIN_ID]) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mobile-ink-selection-menu-button mirb-pdf-native-ask-btn mirb-pdf-injected';
    btn.setAttribute('aria-label', '发到 Ask Gemini / OmniChat');
    btn.setAttribute('title', '将选中文字发到 OmniChat Gemini');
    obsidian.setIcon(btn, 'sparkles');

    btn.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
    });
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const rootEl = menu.closest('.mobile-ink-root') || this.getActivePdfInkRoot();
      const state = rootEl ? this.pdfRootStates.get(rootEl) : null;
      const liveTxt = String(window.getSelection?.()?.toString() || '').trim();
      const txt = liveTxt || state?.lastTextSelection || '';
      if (!txt) {
        new obsidian.Notice('未检测到选中文字');
        return;
      }
      const info = rootEl ? this.getPdfInfoForRoot(rootEl) : { basename: 'PDF' };
      const scrollEl = rootEl?.querySelector?.('.mobile-ink-scroll');
      const pos = rootEl && scrollEl ? this.measurePdfPosition(rootEl, scrollEl) : null;
      const pageLabel = pos?.pageNumber ? `第 ${pos.pageNumber} 页` : '';
      const askPlugin = this.app?.plugins?.plugins?.[ASK_GEMINI_PLUGIN_ID];
      const wrapped = `来自《${info.basename}》${pageLabel ? ' ' + pageLabel : ''}：\n${txt}`;
      if (askPlugin && typeof askPlugin.sendToOmniChat === 'function') {
        void askPlugin.sendToOmniChat({
          autoSubmit: false,
          suffix: askPlugin.settings?.defaultSuffix || '',
          captured: { text: wrapped, line: null },
        });
      }
    });

    actions.appendChild(btn);
  }

  togglePdfRegionAskMode(rootEl) {
    if (this.activePdfAsk && this.activePdfAsk.rootEl === rootEl) {
      this.exitPdfRegionAskMode();
      return;
    }
    this.exitPdfRegionAskMode();
    this.enterPdfRegionAskMode(rootEl);
  }

  enterPdfRegionAskMode(rootEl) {
    this.hideNativePdfSelectionPill();
    const kind = this.getPdfRootKind(rootEl) || 'ink';
    const sel = this.getPdfSelectors(kind);
    const stageEl = rootEl.querySelector(sel.stage) || rootEl;
    rootEl.classList.add('mirb-pdf-ask-mode');
    rootEl.querySelectorAll('.mirb-pdf-ask-toolbar-btn, .mirb-pdf-ask-fab').forEach((b) => b.classList.add('is-active'));

    const overlayEl = document.createElement('div');
    overlayEl.className = 'mirb-pdf-ask-overlay';

    const hintEl = document.createElement('div');
    hintEl.className = 'mirb-pdf-ask-hint';
    hintEl.textContent = '拖动框选 PDF 题目/图表区域，直接发给 OmniChat';
    overlayEl.appendChild(hintEl);

    const marqueeEl = document.createElement('div');
    marqueeEl.className = 'mirb-pdf-ask-marquee';
    const dimEl = document.createElement('div');
    dimEl.className = 'mirb-pdf-ask-dim';
    marqueeEl.appendChild(dimEl);
    overlayEl.appendChild(marqueeEl);

    const exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'mirb-pdf-ask-exit-btn';
    exitBtn.setAttribute('aria-label', '退出框选模式');
    exitBtn.setAttribute('title', '退出框选模式');
    const exitIcon = document.createElement('span');
    exitIcon.className = 'mirb-pdf-ask-exit-icon';
    obsidian.setIcon(exitIcon, 'x');
    exitBtn.appendChild(exitIcon);
    const exitLabel = document.createElement('span');
    exitLabel.textContent = '退出框选';
    exitBtn.appendChild(exitLabel);
    const stopExitEvt = (ev) => {
      ev.stopPropagation();
    };
    exitBtn.addEventListener('pointerdown', stopExitEvt);
    exitBtn.addEventListener('mousedown', stopExitEvt);
    exitBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.exitPdfRegionAskMode();
    });

    const menuEl = document.createElement('div');
    menuEl.className = 'mirb-pdf-ask-menu';
    document.body.appendChild(menuEl);

    const ctx = {
      rootEl,
      stageEl,
      overlayEl,
      marqueeEl,
      dimEl,
      exitBtn,
      menuEl,
      dragging: false,
      startX: 0,
      startY: 0,
      cropData: null,
      includeText: false,
      cleanup: [],
    };

    const clearSelectionBox = () => {
      marqueeEl.style.display = 'none';
      menuEl.classList.remove('is-visible');
      menuEl.empty();
      ctx.cropData = null;
    };

    const renderMenu = (data, anchorRect) => {
      menuEl.empty();
      ctx.cropData = data;
      const hasText = Boolean(data.extractedText && data.extractedText.trim().length > 0);

      const primaryBtn = document.createElement('button');
      primaryBtn.type = 'button';
      primaryBtn.className = 'mirb-pdf-ask-btn is-primary';
      const iconSpan = document.createElement('span');
      obsidian.setIcon(iconSpan, 'sparkles');
      iconSpan.style.display = 'inline-flex';
      primaryBtn.appendChild(iconSpan);
      const labelSpan = document.createElement('span');
      labelSpan.textContent = '发到 OmniChat';
      primaryBtn.appendChild(labelSpan);
      primaryBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.sendPdfRegionToTarget(data, { target: 'omnichat', includeText: ctx.includeText });
        this.exitPdfRegionAskMode();
      });
      menuEl.appendChild(primaryBtn);

      const caretBtn = document.createElement('button');
      caretBtn.type = 'button';
      caretBtn.className = 'mirb-pdf-ask-btn is-icon';
      caretBtn.title = '选择 OmniChat 发送目标（标签页 / 新对话）';
      caretBtn.textContent = '▾';
      caretBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.openPdfRegionMenu(ev, data, {
          includeText: ctx.includeText,
          onDone: () => this.exitPdfRegionAskMode(),
        });
      });
      menuEl.appendChild(caretBtn);

      const sep1 = document.createElement('div');
      sep1.className = 'mirb-pdf-ask-sep';
      menuEl.appendChild(sep1);

      const imgOnlyBtn = document.createElement('button');
      imgOnlyBtn.type = 'button';
      imgOnlyBtn.className = 'mirb-pdf-ask-btn';
      imgOnlyBtn.title = '仅发送纯净截图，不附加来源文字';
      imgOnlyBtn.textContent = '仅图';
      imgOnlyBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.sendPdfRegionToTarget(data, { target: 'omnichat-image-only', includeText: false });
        this.exitPdfRegionAskMode();
      });
      menuEl.appendChild(imgOnlyBtn);

      if (hasText) {
        const toggleTextBtn = document.createElement('button');
        toggleTextBtn.type = 'button';
        toggleTextBtn.className = 'mirb-pdf-ask-btn is-toggle' + (ctx.includeText ? ' is-on' : '');
        toggleTextBtn.title = `检测到 ${data.extractedText.length} 字，点击切换是否一并附带文字`;
        toggleTextBtn.textContent = `含文字(${data.extractedText.length})`;
        toggleTextBtn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          ctx.includeText = !ctx.includeText;
          toggleTextBtn.classList.toggle('is-on', ctx.includeText);
        });
        menuEl.appendChild(toggleTextBtn);
      }

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'mirb-pdf-ask-btn';
      copyBtn.title = '仅复制截图到剪贴板';
      copyBtn.textContent = '复制';
      copyBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.sendPdfRegionToTarget(data, { target: 'copy-image', includeText: false });
        clearSelectionBox();
      });
      menuEl.appendChild(copyBtn);

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'mirb-pdf-ask-btn is-icon';
      cancelBtn.title = '清除当前选区';
      cancelBtn.textContent = '×';
      cancelBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        clearSelectionBox();
      });
      menuEl.appendChild(cancelBtn);

      menuEl.classList.add('is-visible');
      menuEl.style.visibility = 'hidden';
      const mw = menuEl.offsetWidth || 300;
      const mh = menuEl.offsetHeight || 38;
      let left = anchorRect.left + (anchorRect.width - mw) / 2;
      let top = anchorRect.bottom + 10;
      if (top + mh > window.innerHeight - 12) {
        top = Math.max(12, anchorRect.top - mh - 10);
      }
      left = Math.max(12, Math.min(window.innerWidth - mw - 12, left));
      menuEl.style.left = `${Math.round(left)}px`;
      menuEl.style.top = `${Math.round(top)}px`;
      menuEl.style.visibility = 'visible';
    };

    const onPointerDown = (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      clearSelectionBox();
      const sRect = overlayEl.getBoundingClientRect();
      ctx.dragging = true;
      ctx.startX = ev.clientX - sRect.left;
      ctx.startY = ev.clientY - sRect.top;
      marqueeEl.style.display = 'block';
      marqueeEl.style.left = `${ctx.startX}px`;
      marqueeEl.style.top = `${ctx.startY}px`;
      marqueeEl.style.width = '0px';
      marqueeEl.style.height = '0px';
      dimEl.textContent = '0 × 0';
      try { overlayEl.setPointerCapture(ev.pointerId); } catch (_e) {}
    };

    const onPointerMove = (ev) => {
      if (!ctx.dragging) return;
      ev.preventDefault();
      ev.stopPropagation();
      const sRect = overlayEl.getBoundingClientRect();
      const curX = Math.max(0, Math.min(sRect.width, ev.clientX - sRect.left));
      const curY = Math.max(0, Math.min(sRect.height, ev.clientY - sRect.top));
      const x = Math.min(ctx.startX, curX);
      const y = Math.min(ctx.startY, curY);
      const w = Math.abs(curX - ctx.startX);
      const h = Math.abs(curY - ctx.startY);
      marqueeEl.style.left = `${x}px`;
      marqueeEl.style.top = `${y}px`;
      marqueeEl.style.width = `${w}px`;
      marqueeEl.style.height = `${h}px`;
      dimEl.textContent = `${Math.round(w)} × ${Math.round(h)}`;
    };

    const onPointerUp = async (ev) => {
      if (!ctx.dragging) return;
      ctx.dragging = false;
      ev.preventDefault();
      ev.stopPropagation();
      try { overlayEl.releasePointerCapture(ev.pointerId); } catch (_e) {}
      const rect = marqueeEl.getBoundingClientRect();
      if (rect.width < 16 || rect.height < 16) {
        clearSelectionBox();
        return;
      }
      const snapshotRect = {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
      let data = this.compositePdfRegionToPng(rootEl, snapshotRect);
      if (!data) {
        data = await this.captureRegionFallbackViaElectron(rootEl, snapshotRect, overlayEl);
      }
      if (this.activePdfAsk !== ctx) return;
      if (!data) {
        clearSelectionBox();
        new obsidian.Notice('未能截取该区域图像，请打开开发者工具查看 [mirb] 日志');
        return;
      }
      renderMenu(data, snapshotRect);
    };

    overlayEl.addEventListener('pointerdown', onPointerDown);
    overlayEl.addEventListener('pointermove', onPointerMove);
    overlayEl.addEventListener('pointerup', onPointerUp);

    ctx.cleanup.push(() => {
      overlayEl.removeEventListener('pointerdown', onPointerDown);
      overlayEl.removeEventListener('pointermove', onPointerMove);
      overlayEl.removeEventListener('pointerup', onPointerUp);
    });

    stageEl.appendChild(overlayEl);
    // Mount exit button on body with fixed bottom-center positioning so status bar / split panes never clip it.
    document.body.appendChild(exitBtn);
    this.activePdfAsk = ctx;
  }

  exitPdfRegionAskMode() {
    const ctx = this.activePdfAsk;
    if (!ctx) return;
    this.activePdfAsk = null;
    for (const fn of ctx.cleanup) {
      try { fn(); } catch (_e) {}
    }
    try { ctx.overlayEl.remove(); } catch (_e) {}
    try { ctx.exitBtn?.remove(); } catch (_e) {}
    try { ctx.menuEl.remove(); } catch (_e) {}
    if (ctx.rootEl) {
      ctx.rootEl.classList.remove('mirb-pdf-ask-mode');
      ctx.rootEl.querySelectorAll('.mirb-pdf-ask-toolbar-btn, .mirb-pdf-ask-fab').forEach((b) => b.classList.remove('is-active'));
    }
  }

  collectPdfPageTextInRect(rootEl, viewportRect, kind, sel) {
    const textChunks = [];
    const pageEls = Array.from(rootEl.querySelectorAll(sel.page)).filter(
      (el) => !el.closest('.pdf-thumbnails, .pdf-sidebar-container')
    );
    for (const pEl of pageEls) {
      const r = pEl.getBoundingClientRect();
      const ix = Math.max(viewportRect.left, r.left);
      const iy = Math.max(viewportRect.top, r.top);
      const ir = Math.min(viewportRect.right, r.right);
      const ib = Math.min(viewportRect.bottom, r.bottom);
      if (ir - ix < 2 || ib - iy < 2) continue;

      const spans = pEl.querySelectorAll(`${sel.textLayer} span`);
      const items = [];
      for (const sp of spans) {
        const t = String(sp.textContent || '');
        if (!t.trim()) continue;
        const sr = sp.getBoundingClientRect();
        if (sr.width < 1 || sr.height < 1) continue;
        const cx = sr.left + sr.width / 2;
        const cy = sr.top + sr.height / 2;
        if (cx >= ix && cx <= ir && cy >= iy && cy <= ib) {
          items.push({ text: t, top: sr.top, left: sr.left, h: sr.height });
        }
      }
      if (items.length > 0) {
        items.sort((a, b) => (Math.abs(a.top - b.top) < Math.min(a.h, b.h) * 0.6 ? a.left - b.left : a.top - b.top));
        let pageText = '';
        let prevTop = null;
        for (const it of items) {
          if (prevTop !== null && Math.abs(it.top - prevTop) >= Math.max(6, it.h * 0.65)) {
            pageText += '\n';
          }
          pageText += it.text;
          prevTop = it.top;
        }
        const cleaned = pageText.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
        if (cleaned) textChunks.push(cleaned);
      }
    }
    return textChunks.join('\n').trim();
  }

  async captureRegionFallbackViaElectron(rootEl, viewportRect, overlayEl = null) {
    let wc = null;
    try {
      const electron = require('electron');
      wc = electron?.remote?.getCurrentWebContents?.() || null;
    } catch (_e) {}
    if (!wc) {
      try {
        const remote = require('@electron/remote');
        wc = remote?.getCurrentWebContents?.() || null;
      } catch (_e) {}
    }
    if (!wc || typeof wc.capturePage !== 'function') {
      console.warn('[mirb] capturePage unavailable on this platform');
      return null;
    }

    const prevVis = overlayEl ? overlayEl.style.visibility : '';
    try {
      if (overlayEl) overlayEl.style.visibility = 'hidden';
      await new Promise((r) => window.requestAnimationFrame(() => window.requestAnimationFrame(r)));
      const clip = {
        x: Math.max(0, Math.round(viewportRect.left)),
        y: Math.max(0, Math.round(viewportRect.top)),
        width: Math.max(1, Math.round(viewportRect.width)),
        height: Math.max(1, Math.round(viewportRect.height)),
      };
      const img = await wc.capturePage(clip);
      if (!img || (typeof img.isEmpty === 'function' && img.isEmpty())) {
        console.warn('[mirb] capturePage returned empty image', clip);
        return null;
      }
      const pngDataUrl = img.toDataURL();
      const size = typeof img.getSize === 'function' ? img.getSize() : { width: clip.width, height: clip.height };
      const kind = this.getPdfRootKind(rootEl) || 'native';
      const sel = this.getPdfSelectors(kind);
      const { basename, sourcePath } = this.getPdfInfoForRoot(rootEl);
      const scrollEl = rootEl.querySelector(sel.scroll);
      const pos = scrollEl ? this.measurePdfPosition(rootEl, scrollEl, kind) : null;
      const pageLabel = pos?.pageNumber ? String(pos.pageNumber) : '1';
      const safeFile = `${(basename || 'pdf').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40)}_p${pageLabel}.png`;
      const extractedText = this.collectPdfPageTextInRect(rootEl, viewportRect, kind, sel);

      return {
        pngDataUrl,
        filename: safeFile,
        basename: basename || 'PDF',
        sourcePath,
        pageLabel,
        extractedText,
        width: size.width,
        height: size.height,
        via: 'capturePage',
      };
    } catch (e) {
      console.error('[mirb] captureRegionFallbackViaElectron failed:', e);
      return null;
    } finally {
      if (overlayEl) overlayEl.style.visibility = prevVis;
    }
  }

  compositePdfRegionToPng(rootEl, viewportRect) {
    if (!rootEl || !viewportRect || viewportRect.width < 4 || viewportRect.height < 4) return null;
    const kind = this.getPdfRootKind(rootEl) || 'native';
    const sel = this.getPdfSelectors(kind);

    let pageEls = Array.from(rootEl.querySelectorAll(sel.page)).filter(
      (el) => !el.closest('.pdf-thumbnails, .pdf-sidebar-container')
    );
    if (pageEls.length === 0 && kind === 'native') {
      pageEls = Array.from(rootEl.querySelectorAll('[data-page-number]')).filter(
        (el) => !el.closest('.pdf-thumbnails, .pdf-sidebar-container')
      );
    }

    const hits = [];
    for (let i = 0; i < pageEls.length; i++) {
      const pEl = pageEls[i];
      const r = pEl.getBoundingClientRect();
      const ix = Math.max(viewportRect.left, r.left);
      const iy = Math.max(viewportRect.top, r.top);
      const ir = Math.min(viewportRect.right, r.right);
      const ib = Math.min(viewportRect.bottom, r.bottom);
      if (ir - ix >= 2 && ib - iy >= 2) {
        hits.push({
          pageEl: pEl,
          pageNumber: kind === 'native' ? this.getPdfPageNumberFromEl(pEl, i) : i + 1,
          rect: r,
          ix,
          iy,
          ir,
          ib,
        });
      }
    }

    const rawScale = Math.min(2.5, Math.max(1.5, window.devicePixelRatio || 2));
    const maxSide = 2000;
    const fitScale = Math.min(
      rawScale,
      maxSide / Math.max(1, viewportRect.width),
      maxSide / Math.max(1, viewportRect.height)
    );
    const outW = Math.max(1, Math.round(viewportRect.width * fitScale));
    const outH = Math.max(1, Math.round(viewportRect.height * fitScale));

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const ctx2d = outCanvas.getContext('2d');
    if (!ctx2d) return null;

    ctx2d.fillStyle = '#ffffff';
    ctx2d.fillRect(0, 0, outW, outH);

    let drewAnyCanvas = false;
    const skippedReasons = [];
    const drawnCanvasSet = new Set();
    const drawCanvasLayer = (canvasEl) => {
      if (!canvasEl || canvasEl.tagName !== 'CANVAS' || drawnCanvasSet.has(canvasEl)) return;
      if (!canvasEl.width || !canvasEl.height) {
        skippedReasons.push('zero-bitmap');
        return;
      }
      const st = window.getComputedStyle(canvasEl);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) {
        skippedReasons.push(`hidden:${st.display}/${st.visibility}/${st.opacity}`);
        return;
      }
      const cRect = canvasEl.getBoundingClientRect();
      if (cRect.width < 2 || cRect.height < 2) {
        skippedReasons.push('zero-rect');
        return;
      }
      const ix = Math.max(viewportRect.left, cRect.left);
      const iy = Math.max(viewportRect.top, cRect.top);
      const ir = Math.min(viewportRect.right, cRect.right);
      const ib = Math.min(viewportRect.bottom, cRect.bottom);
      if (ir - ix < 1 || ib - iy < 1) {
        skippedReasons.push('no-overlap');
        return;
      }

      const sx = ((ix - cRect.left) / cRect.width) * canvasEl.width;
      const sy = ((iy - cRect.top) / cRect.height) * canvasEl.height;
      const sw = ((ir - ix) / cRect.width) * canvasEl.width;
      const sh = ((ib - iy) / cRect.height) * canvasEl.height;
      const dx = (ix - viewportRect.left) * fitScale;
      const dy = (iy - viewportRect.top) * fitScale;
      const dw = (ir - ix) * fitScale;
      const dh = (ib - iy) * fitScale;
      try {
        ctx2d.drawImage(canvasEl, sx, sy, sw, sh, dx, dy, dw, dh);
        drawnCanvasSet.add(canvasEl);
        drewAnyCanvas = true;
      } catch (e) {
        skippedReasons.push(`drawErr:${e?.message || e}`);
      }
    };

    const textChunks = [];
    for (const hit of hits) {
      const pEl = hit.pageEl;

      if (kind === 'native') {
        const canvases = pEl.querySelectorAll('.canvasWrapper canvas');
        if (canvases.length > 0) {
          canvases.forEach((c) => drawCanvasLayer(c));
        } else {
          pEl.querySelectorAll('canvas').forEach((c) => drawCanvasLayer(c));
        }
      } else {
        const pageHost = pEl.closest('.mobile-ink-page') || pEl;
        // 1. Base PDF page canvas
        pEl.querySelectorAll('.mobile-ink-pdf-page-canvas').forEach((c) => drawCanvasLayer(c));
        // 2. Detail canvas & ready tiles
        pEl.querySelectorAll('.mobile-ink-pdf-page-detail-canvas, .mobile-ink-pdf-page-detail-tile-ready').forEach((c) => drawCanvasLayer(c));
        // 3. Ink strokes / highlights rendered on canvas
        pageHost.querySelectorAll('.mobile-ink-pdf-ink-canvas, .mobile-ink-committed-canvas').forEach((c) => drawCanvasLayer(c));
      }

      // 4. Collect any OCR / embedded text layer spans intersecting crop rect
      const spans = pEl.querySelectorAll(`${sel.textLayer} span`);
      const items = [];
      for (const sp of spans) {
        const t = String(sp.textContent || '');
        if (!t.trim()) continue;
        const sr = sp.getBoundingClientRect();
        if (sr.width < 1 || sr.height < 1) continue;
        const cx = sr.left + sr.width / 2;
        const cy = sr.top + sr.height / 2;
        if (cx >= hit.ix && cx <= hit.ir && cy >= hit.iy && cy <= hit.ib) {
          items.push({ text: t, top: sr.top, left: sr.left, h: sr.height });
        }
      }
      if (items.length > 0) {
        items.sort((a, b) => (Math.abs(a.top - b.top) < Math.min(a.h, b.h) * 0.6 ? a.left - b.left : a.top - b.top));
        let pageText = '';
        let prevTop = null;
        for (const it of items) {
          if (prevTop !== null && Math.abs(it.top - prevTop) >= Math.max(6, it.h * 0.65)) {
            pageText += '\n';
          }
          pageText += it.text;
          prevTop = it.top;
        }
        const cleaned = pageText.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
        if (cleaned) textChunks.push(cleaned);
      }
    }

    // Last-resort pure-DOM canvas scan for native PDF (handles unexpected wrapper structures)
    const fallbackPageNums = [];
    if (!drewAnyCanvas && kind === 'native') {
      const allCanvases = Array.from(rootEl.querySelectorAll('canvas')).filter(
        (c) => !c.closest('.pdf-thumbnails, .pdf-sidebar-container')
      );
      for (const c of allCanvases) {
        const before = drewAnyCanvas;
        const prevCount = drawnCanvasSet.size;
        drawCanvasLayer(c);
        if (drawnCanvasSet.size > prevCount || (!before && drewAnyCanvas)) {
          const holder = c.closest('[data-page-number]');
          if (holder) {
            const pn = this.getPdfPageNumberFromEl(holder, 0);
            if (!fallbackPageNums.includes(pn)) fallbackPageNums.push(pn);
          }
        }
      }
      if (drewAnyCanvas && textChunks.length === 0) {
        const t = this.collectPdfPageTextInRect(rootEl, viewportRect, kind, sel);
        if (t) textChunks.push(t);
      }
    }

    if (!drewAnyCanvas) {
      console.warn('[mirb] compositePdfRegionToPng: 0 canvas pixels drawn, will fallback to capturePage', {
        kind,
        pageSel: sel.page,
        pageCount: pageEls.length,
        hitCount: hits.length,
        totalRootCanvases: rootEl.querySelectorAll('canvas').length,
        canvasesInHits: hits.map((h) => h.pageEl.querySelectorAll('canvas').length),
        skippedReasons: skippedReasons.slice(0, 12),
        rect: viewportRect,
        rootClass: rootEl.className,
      });
      return null;
    }

    let pngDataUrl = '';
    try {
      pngDataUrl = outCanvas.toDataURL('image/png');
    } catch (e) {
      console.error('[mirb] canvas toDataURL failed:', e);
      return null;
    }

    const { basename, sourcePath } = this.getPdfInfoForRoot(rootEl);
    let pageNums = hits.map((h) => h.pageNumber);
    if (pageNums.length === 0) {
      if (fallbackPageNums.length > 0) {
        pageNums = fallbackPageNums.sort((a, b) => a - b);
      } else {
        const scrollEl = rootEl.querySelector(sel.scroll);
        const pos = scrollEl ? this.measurePdfPosition(rootEl, scrollEl, kind) : null;
        pageNums = [pos?.pageNumber || 1];
      }
    }
    const pageLabel = pageNums.length > 1
      ? `${pageNums[0]}-${pageNums[pageNums.length - 1]}`
      : String(pageNums[0]);
    const safeFile = `${(basename || 'pdf').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40)}_p${pageLabel}.png`;

    return {
      pngDataUrl,
      filename: safeFile,
      basename: basename || 'PDF',
      sourcePath,
      pageLabel,
      extractedText: textChunks.join('\n').trim(),
      width: outW,
      height: outH,
    };
  }

  buildPdfRegionPrompt(data, includeText = false) {
    const header = `请分析以下来自《${data.basename}》第 ${data.pageLabel} 页的截图：`;
    if (includeText && data.extractedText) {
      return `${header}\n\n（提取参考文字，以截图为准）：\n${data.extractedText}`;
    }
    return header;
  }

  sendPdfRegionToTarget(data, { target = 'omnichat', tabId = null, leaf = null, openNewService = null, includeText = false, autoSubmit = false } = {}) {
    const askPlugin = this.app?.plugins?.plugins?.[ASK_GEMINI_PLUGIN_ID];
    if (!askPlugin) {
      new obsidian.Notice('未检测到 ask-gemini 插件');
      return;
    }

    if (target === 'copy-image') {
      const ok = typeof askPlugin.writeImageToClipboard === 'function'
        ? askPlugin.writeImageToClipboard(data.pngDataUrl)
        : false;
      new obsidian.Notice(ok ? '已复制 PDF 区域截图到剪贴板' : '复制截图失败');
      return;
    }

    if (target === 'text-only') {
      if (!data.extractedText) {
        new obsidian.Notice('该区域未提取到文字');
        return;
      }
      const wrapped = `来自《${data.basename}》第 ${data.pageLabel} 页：\n${data.extractedText}`;
      void askPlugin.sendToOmniChat?.({
        leaf,
        tabId,
        openNewService,
        autoSubmit,
        suffix: askPlugin.settings?.defaultSuffix || '',
        captured: { text: wrapped, line: null },
      });
      return;
    }

    const prompt = target === 'omnichat-image-only' ? '' : this.buildPdfRegionPrompt(data, includeText);

    void askPlugin.sendImageToOmniChat?.({
      pngDataUrl: data.pngDataUrl,
      filename: data.filename,
      prompt,
      leaf,
      tabId,
      openNewService,
      autoSubmit,
    });
  }

  openPdfRegionMenu(ev, data, { includeText = false, onDone = null } = {}) {
    const askPlugin = this.app?.plugins?.plugins?.[ASK_GEMINI_PLUGIN_ID];
    const menu = new obsidian.Menu();
    const run = (opts) => {
      this.sendPdfRegionToTarget(data, opts);
      if (typeof onDone === 'function') onDone();
    };

    menu.addItem((item) => {
      item.setTitle('发到当前 OmniChat（图文）').setIcon('sparkles').onClick(() => {
        run({ target: 'omnichat', includeText });
      });
    });
    menu.addItem((item) => {
      item.setTitle('仅发图片到当前 OmniChat').setIcon('image').onClick(() => {
        run({ target: 'omnichat-image-only', includeText: false });
      });
    });

    const omniTabs = typeof askPlugin?.getOmniChatTabsList === 'function' ? askPlugin.getOmniChatTabsList() : [];
    if (omniTabs.length > 0) {
      menu.addSeparator();
      for (const tb of omniTabs) {
        menu.addItem((item) => {
          item
            .setTitle(`发到：${tb.title}${tb.active ? '（当前）' : ''}`)
            .setIcon(tb.service === 'chatgpt' ? 'message-square' : 'sparkles')
            .onClick(() => {
              run({ target: 'omnichat', tabId: tb.id, leaf: tb.leaf, includeText });
            });
        });
      }
    }

    menu.addSeparator();
    menu.addItem((item) => {
      item.setTitle('新建 OmniChat Gemini 标签页发送').setIcon('plus-circle').onClick(() => {
        run({ target: 'omnichat', openNewService: 'gemini', includeText });
      });
    });
    menu.addItem((item) => {
      item.setTitle('新建 OmniChat ChatGPT 标签页发送').setIcon('plus-circle').onClick(() => {
        run({ target: 'omnichat', openNewService: 'chatgpt', includeText });
      });
    });

    if (data.extractedText) {
      menu.addSeparator();
      menu.addItem((item) => {
        item.setTitle(`仅发送提取文字（${data.extractedText.length} 字）`).setIcon('text').onClick(() => {
          run({ target: 'text-only', includeText: true });
        });
      });
    }

    menu.addSeparator();
    menu.addItem((item) => {
      item.setTitle('复制截图到剪贴板').setIcon('copy').onClick(() => {
        run({ target: 'copy-image', includeText: false });
      });
    });

    menu.showAtMouseEvent(ev);
  }

  cleanupAllPdfInkEnhancements() {
    this.exitPdfRegionAskMode();
    if (this.nativeSelPillEl) {
      this.nativeSelPillEl.remove();
      this.nativeSelPillEl = null;
    }
    this.nativeSelContext = null;
    for (const rootEl of Array.from(this.activePdfRoots)) {
      this.detachPdfRoot(rootEl);
    }
    document.querySelectorAll('.mirb-pdf-injected').forEach((el) => el.remove());
  }
}

MobileInkReadingBridgePlugin._helpers = {
  computeLineStarts,
  offsetToLineChar,
  lineCharToOffset,
  normalizeText,
  parseMarkdownTableRow,
  isMarkdownTableDelimiter,
  parseMarkdownTableBlocks,
  buildVisibleMap,
  findBestMatchInNormalized,
  mapRenderedSelectionToRaw,
  matchGogogaTableToBlock,
  trimCellContext,
  assignTableBlockAnnotationsToCells,
};

module.exports = MobileInkReadingBridgePlugin;
