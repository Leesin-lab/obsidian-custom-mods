const { Plugin, Notice } = require("obsidian");

const HEADING_RE = /^(#{1,6})[ \t]+(.*)$/;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;

function getFrontmatterEnd(lines) {
  if (!lines.length || lines[0].trim() !== "---") return -1;
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === "---" || trimmed === "...") return i;
  }
  return -1;
}

function parseHeadings(text) {
  const lines = text.split("\n");
  const fmEnd = getFrontmatterEnd(lines);
  const headings = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (let i = fmEnd + 1; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(FENCE_RE);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    if (inFence) continue;

    const match = line.match(HEADING_RE);
    if (match) {
      headings.push({
        line: i,
        level: match[1].length,
        text: match[2].replace(/\s+#+\s*$/, "").trim()
      });
    }
  }

  for (let idx = 0; idx < headings.length; idx++) {
    const cur = headings[idx];
    let nextBoundary = lines.length;
    for (let j = idx + 1; j < headings.length; j++) {
      if (headings[j].level <= cur.level) {
        nextBoundary = headings[j].line;
        break;
      }
    }
    let end = nextBoundary - 1;
    while (end > cur.line && lines[end].trim() === "") {
      end--;
    }
    cur.sectionEnd = nextBoundary - 1;
    cur.end = end;
  }

  return { headings, lineCount: lines.length };
}

function findHeadingAtOrBefore(headings, cursorLine) {
  let result = null;
  for (const h of headings) {
    if (h.line <= cursorLine) {
      result = h;
    } else {
      break;
    }
  }
  return result;
}

function getSubheadings(headings, parent) {
  return headings.filter((h) => h.line > parent.line && h.line <= parent.sectionEnd && h.level > parent.level);
}

function mergeFolds(currentFolds, removeFromSet, addFolds) {
  const byFrom = new Map();
  for (const f of currentFolds || []) {
    if (removeFromSet.has(f.from)) continue;
    byFrom.set(f.from, { from: f.from, to: f.to });
  }
  for (const f of addFolds || []) {
    if (f.to > f.from) {
      byFrom.set(f.from, { from: f.from, to: f.to });
    }
  }
  return Array.from(byFrom.values()).sort((a, b) => a.from - b.from || a.to - b.to);
}

function computeFoldPlan(text, cursorLine, currentFolds, action) {
  const { headings, lineCount } = parseHeadings(text);
  const parent = findHeadingAtOrBefore(headings, cursorLine);
  if (!parent) {
    return { error: "当前光标上方没有找到 Markdown 标题。" };
  }
  const subs = getSubheadings(headings, parent);
  if (!subs.length) {
    return { error: `「${parent.text}」下没有子标题。` };
  }

  const directLevel = Math.min(...subs.map((h) => h.level));
  const directSubs = subs.filter((h) => h.level === directLevel);
  const deeperSubs = subs.filter((h) => h.level > directLevel);
  const foldableDirect = directSubs.filter((h) => h.end > h.line);
  const curFromSet = new Set((currentFolds || []).map((f) => f.from));

  const removeFrom = new Set([parent.line]);
  const addFolds = [];
  let message = "";

  if (action === "fold-direct") {
    if (!foldableDirect.length) {
      return { error: `「${parent.text}」下的直接子标题没有可折叠内容。` };
    }
    for (const h of foldableDirect) {
      removeFrom.add(h.line);
      addFolds.push({ from: h.line, to: h.end });
    }
    message = `已折叠「${parent.text}」下 ${foldableDirect.length} 个直接子标题`;
  } else if (action === "toggle-direct") {
    if (!foldableDirect.length) {
      return { error: `「${parent.text}」下的直接子标题没有可折叠内容。` };
    }
    const allFolded = foldableDirect.every((h) => curFromSet.has(h.line));
    if (allFolded) {
      for (const h of foldableDirect) removeFrom.add(h.line);
      message = `已展开「${parent.text}」下 ${foldableDirect.length} 个直接子标题`;
    } else {
      for (const h of foldableDirect) {
        removeFrom.add(h.line);
        addFolds.push({ from: h.line, to: h.end });
      }
      message = `已折叠「${parent.text}」下 ${foldableDirect.length} 个直接子标题`;
    }
  } else if (action === "fold-deeper") {
    const foldableDeeper = deeperSubs.filter((h) => h.end > h.line);
    if (!foldableDeeper.length) {
      return { error: `「${parent.text}」下没有可折叠的更深一级子标题。` };
    }
    for (const h of directSubs) removeFrom.add(h.line);
    for (const h of foldableDeeper) {
      removeFrom.add(h.line);
      addFolds.push({ from: h.line, to: h.end });
    }
    message = `已保留「${parent.text}」直接子标题，折叠 ${foldableDeeper.length} 个更深子标题`;
  } else if (action === "fold-all") {
    const foldableAll = subs.filter((h) => h.end > h.line);
    if (!foldableAll.length) {
      return { error: `「${parent.text}」下的子标题没有可折叠内容。` };
    }
    for (const h of foldableAll) {
      removeFrom.add(h.line);
      addFolds.push({ from: h.line, to: h.end });
    }
    message = `已逐层折叠「${parent.text}」下全部 ${foldableAll.length} 个子标题`;
  } else if (action === "unfold-all") {
    for (const h of subs) removeFrom.add(h.line);
    message = `已展开「${parent.text}」下全部 ${subs.length} 个子标题`;
  } else {
    return { error: `未知操作：${action}` };
  }

  return {
    folds: mergeFolds(currentFolds, removeFrom, addFolds),
    lineCount,
    message,
    parent
  };
}

class SectionSubheadingFoldPlugin extends Plugin {
  onload() {
    const commands = [
      { id: "toggle-direct-subheadings", name: "局部折叠：切换当前标题下直接子标题（折叠/展开）", action: "toggle-direct" },
      { id: "fold-direct-subheadings", name: "局部折叠：折叠当前标题下的直接子标题", action: "fold-direct" },
      { id: "fold-deeper-subheadings", name: "局部折叠：折叠当前标题下的更深子标题（保留直接子标题）", action: "fold-deeper" },
      { id: "fold-all-subheadings", name: "局部折叠：逐层折叠当前标题下的全部子标题", action: "fold-all" },
      { id: "unfold-subheadings", name: "局部折叠：展开当前标题下的全部子标题", action: "unfold-all" }
    ];

    for (const cmd of commands) {
      this.addCommand({
        id: cmd.id,
        name: cmd.name,
        editorCallback: (editor, view) => {
          this.runFoldAction(editor, view, cmd.action);
        }
      });
    }

    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor, view) => {
        if (!editor || !view || !view.currentMode) return;
        const cursorLine = editor.getCursor().line;
        const { headings } = parseHeadings(editor.getValue());
        const exactHeading = headings.find((h) => h.line === cursorLine);
        if (!exactHeading) return;
        const subs = getSubheadings(headings, exactHeading);
        if (!subs.length) return;

        menu.addSeparator();
        menu.addItem((item) =>
          item
            .setTitle("局部折叠：折叠直接子标题")
            .setIcon("fold-vertical")
            .onClick(() => this.runFoldAction(editor, view, "fold-direct"))
        );
        const directLevel = Math.min(...subs.map((h) => h.level));
        if (subs.some((h) => h.level > directLevel)) {
          menu.addItem((item) =>
            item
              .setTitle("局部折叠：折叠更深子标题")
              .setIcon("chevrons-down-up")
              .onClick(() => this.runFoldAction(editor, view, "fold-deeper"))
          );
          menu.addItem((item) =>
            item
              .setTitle("局部折叠：逐层折叠全部子标题")
              .setIcon("list-collapse")
              .onClick(() => this.runFoldAction(editor, view, "fold-all"))
          );
        }
        menu.addItem((item) =>
          item
            .setTitle("局部折叠：展开全部子标题")
            .setIcon("unfold-vertical")
            .onClick(() => this.runFoldAction(editor, view, "unfold-all"))
        );
      })
    );
  }

  keepScroll(view) {
    const cm = view && view.editor && view.editor.cm;
    if (!cm || !cm.scrollDOM || typeof cm.lineBlockAtHeight !== "function") {
      return () => {};
    }
    const top = cm.scrollDOM.scrollTop;
    const block = cm.lineBlockAtHeight(top);
    const offset = top - block.top;
    return () => {
      if (block.from > cm.state.doc.length) return;
      cm.scrollDOM.scrollTop = cm.lineBlockAt(block.from).top + offset;
    };
  }

  runFoldAction(editor, view, action) {
    const mode = view && view.currentMode;
    if (!mode || typeof mode.getFoldInfo !== "function" || typeof mode.applyFoldInfo !== "function") {
      new Notice("当前视图不支持折叠操作（请切换到编辑/实时预览模式）。");
      return;
    }

    const text = editor.getValue();
    const cursorLine = editor.getCursor().line;
    const currentFolds = (mode.getFoldInfo() && mode.getFoldInfo().folds) || [];
    const plan = computeFoldPlan(text, cursorLine, currentFolds, action);

    if (plan.error) {
      new Notice(plan.error);
      return;
    }

    const restoreScroll = this.keepScroll(view);
    mode.applyFoldInfo({ folds: plan.folds, lines: plan.lineCount });
    restoreScroll();
    new Notice(plan.message);
  }
}

module.exports = SectionSubheadingFoldPlugin;
module.exports._test = { parseHeadings, computeFoldPlan };
