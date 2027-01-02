const { Plugin, PluginSettingTab, Setting, Notice, MarkdownView, WorkspaceLeaf, setIcon, Menu, requestUrl } = require("obsidian");
const { execFile } = require("child_process");
const http = require("http");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
const os = require("os");

const GEMINI_HOST = "gemini." + "google." + "com";
const GEMINI_APP_URL = "https://" + GEMINI_HOST + "/app";
const CHATGPT_APP_URL = "https://chatgpt.com/";

const DEFAULT_SETTINGS = {
  targetKeyword: "",
  includeContext: true,
  autoSubmit: false,
  defaultSuffix: "",
  savedChats: [],
  omniAutoSaveEnabled: true,
  omniAutoSaveEndpoint: "http://127.0.0.1:18765/save",
  omniVolumeSplitEnabled: true,
  omniVolumeMaxChars: 30000,
  omniVolumeMaxRounds: 25,
  aiTitleEnabled: true,
  aiTitleProvider: "opencode",
  aiTitleOpencodeModel: "opencode/deepseek-v4.1-flash-free",
  aiTitleOpencodePath: "",
  aiTitleApiKey: "",
  aiTitleModel: "gemini-3.5-flash-lite",
  aiTitleBaseUrl: "https://generativelanguage.googleapis.com",
  aiNotesGroupEnabled: true,
  aiNotesGroupFolder: "AI Notes",
  aiNotesGroupName: "AI Notes",
  aiNotesGroupId: "",
  aiNotesStatusEnabled: true,
  aiNotesUnreadPaths: {}
};

const OPENCODE_FREE_TITLE_MODELS = [
  "opencode/deepseek-v4.1-flash-free",
  "opencode/muse-ember-1.1-free",
  "opencode/flint-v1.1-free",
  "opencode/hy4-flash-free",
  "opencode/mimo-v2.6-flash-free",
  "opencode/iceman-free",
  "opencode/nemotron-3.5-lightning-free",
  "opencode/nemotron-3.5-super-vl-free",
  "opencode/subq-savant-1.4-free"
];

function toBase64Utf8(str) {
  return Buffer.from(String(str || ""), "utf8").toString("base64");
}

async function writeSystemClipboard(text) {
  try {
    const electron = require("electron");
    if (electron && electron.clipboard && typeof electron.clipboard.writeText === "function") {
      electron.clipboard.writeText(String(text || ""));
      return true;
    }
  } catch (e) {}
  try {
    if (navigator && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(String(text || ""));
      return true;
    }
  } catch (e) {}
  return false;
}

function writeSystemImageClipboard(pngDataUrl) {
  try {
    const electron = require("electron");
    if (
      electron &&
      electron.clipboard &&
      electron.nativeImage &&
      typeof electron.nativeImage.createFromDataURL === "function" &&
      typeof electron.clipboard.writeImage === "function"
    ) {
      const img = electron.nativeImage.createFromDataURL(String(pngDataUrl || ""));
      if (img && typeof img.isEmpty === "function" && !img.isEmpty()) {
        electron.clipboard.writeImage(img);
        return true;
      }
    }
  } catch (e) {
    console.error("[ask-gemini] writeSystemImageClipboard error:", e);
  }
  return false;
}

class AskGeminiPlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    this.omniSuggestCards = new Map();
    this.omniTabControllers = new Map();
    this.lastOmniSelection = null;
    this.dismissedOmniKey = "";
    this.lastActiveMdFile = null;
    this.rememberActiveMarkdownFile(this.app.workspace.getActiveFile());
    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        this.rememberActiveMarkdownFile(file);
      })
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        this.rememberActiveMarkdownFile(leaf);
      })
    );
    this.omniSuggestTimer = null;
    this.omniPollInterval = null;
    this.omniAutoSaveInterval = null;
    this.omniSyncDebounceTimer = null;
    this.omniBoundWebviews = new WeakSet();
    this.externalSaverDownUntil = 0;
    this.omniAutoSaving = false;
    this.omniSavedFingerprints = new Map();
    this.aiTitleQueue = [];
    this.aiTitleRunning = false;
    this.aiTitleDoneKeys = new Set();
    this.aiTitleBatchRunning = false;
    this.aiNotesWvIds = new WeakMap();
    this.aiNotesWvSeq = 1;
    this.aiNotesStreamingByWv = new Map();
    this.aiNotesActiveTitleCounts = new Map();
    this.aiNotesErrorMap = new Map();
    this.aiNotesStateCache = new Map();
    this.aiNotesUnreadSaveTimer = null;
    this.aiNotesVtRefreshRaf = null;
    this.aiNotesVtObserver = null;
    this.aiNotesVtObservedEl = null;
    this.aiNotesStatusGraceUntil = Date.now() + 5000;
    this.aiNotesStatusWatcherRegistered = false;
    this.aiNotesWindowFocusHandler = null;
    this.aiNotesWindowFocusTimer = null;

    // 渲染 ChatGPT/OmniChat 同步保存的结构化视觉卡片（网格卡 / 步骤流）
    this.registerMarkdownCodeBlockProcessor("oc-card", (source, el) => {
      this.renderOcCardBlock(source, el);
    });

    this.addCommand({
      id: "send-selection",
      name: "问 OmniChat：带上下文填入当前对话",
      callback: () => {
        void this.sendToOmniChat({ autoSubmit: this.settings.autoSubmit, suffix: this.settings.defaultSuffix });
      }
    });

    this.addCommand({
      id: "send-selection-new",
      name: "问 OmniChat：新建 Gemini 标签页并填入",
      callback: () => {
        void this.sendToOmniChat({ openNewService: "gemini", autoSubmit: this.settings.autoSubmit, suffix: this.settings.defaultSuffix });
      }
    });

    this.addCommand({
      id: "send-to-omnichat",
      name: "问 Gemini：填入侧栏 OmniChat 输入框",
      callback: () => {
        void this.sendToOmniChat({ autoSubmit: false, suffix: this.settings.defaultSuffix });
      }
    });

    this.addCommand({
      id: "send-full-note-to-omnichat",
      name: "问 Gemini：将整篇当前笔记加入 OmniChat 上下文",
      callback: () => {
        void this.sendFullNoteToOmniChat({ stripFrontmatter: true, cleanStyleHtml: true, attachAsFile: false });
      }
    });

    this.addCommand({
      id: "attach-full-note-to-omnichat",
      name: "问 Gemini：将整篇当前笔记作为 .md 附件添加到 OmniChat",
      callback: () => {
        void this.sendFullNoteToOmniChat({ stripFrontmatter: true, cleanStyleHtml: true, attachAsFile: true });
      }
    });

    this.addCommand({
      id: "sync-omnichat-history",
      name: "问 Gemini：立即保存当前 OmniChat 对话到记录文档",
      callback: () => {
        void this.syncOmniChatHistory({ manual: true });
      }
    });

    this.addCommand({
      id: "backfill-omnichat-history",
      name: "问 Gemini：自动滚到顶全量补齐当前 OmniChat 历史",
      callback: () => {
        void this.backfillOmniChatHistory();
      }
    });

    this.addCommand({
      id: "exclude-current-omnichat",
      name: "问 Gemini：将当前 OmniChat 对话加入同步排除名单",
      callback: () => {
        void this.excludeCurrentOmniChat();
      }
    });

    this.addCommand({
      id: "omnichat-new-tab",
      name: "问 Gemini：OmniChat 新建标签页",
      callback: () => {
        this.openNewOmniTab();
      }
    });

    this.addCommand({
      id: "omnichat-close-tab",
      name: "问 Gemini：OmniChat 关闭当前标签页",
      callback: () => {
        this.closeActiveOmniTab();
      }
    });

    this.addCommand({
      id: "send-explain",
      name: "问 OmniChat：讲底层机制",
      callback: () => {
        void this.sendToOmniChat({
          autoSubmit: true,
          suffix: "请从底层机制讲清楚这段，不用复述教材原文。"
        });
      }
    });

    this.addCommand({
      id: "send-compare",
      name: "问 OmniChat：和易混概念对比",
      callback: () => {
        void this.sendToOmniChat({
          autoSubmit: true,
          suffix: "把这段和最容易混淆的概念做个对比，指出核心鉴别点。"
        });
      }
    });

    this.addCommand({
      id: "regenerate-ai-titles-current",
      name: "问 Gemini：用 AI 重生成当前聊天记录的大纲标题",
      callback: () => {
        void this.regenerateAiTitlesForActiveFile();
      }
    });

    this.addCommand({
      id: "regenerate-ai-titles-all",
      name: "问 Gemini：用 AI 批量重生成全部历史聊天记录标题",
      callback: () => {
        void this.regenerateAllAiTitles();
      }
    });

    this.addCommand({
      id: "sync-ai-notes-group",
      name: "问 Gemini：同步所有 AI Notes 到专属分组",
      callback: () => {
        void this.syncAllAiNotesToGroup({ manual: true, focusGroup: false });
      }
    });

    this.addCommand({
      id: "focus-ai-notes-group",
      name: "问 Gemini：切换到 AI Notes 专属分组",
      callback: () => {
        void this.focusAiNotesGroup();
      }
    });

    this.addCommand({
      id: "clear-ai-notes-unread",
      name: "问 Gemini：将所有 AI Notes 标为已查看",
      callback: () => {
        this.clearAllAiNotesUnread({ showNotice: true });
      }
    });

    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor) => {
        const sel = editor && editor.getSelection ? this.stripInlineStyleHtml(editor.getSelection()) : "";
        if (!sel) return;
        const fromCursor = editor.getCursor ? editor.getCursor("from") : null;
        const toCursor = editor.getCursor ? editor.getCursor("to") : null;
        const captured = {
          text: sel,
          line: fromCursor ? fromCursor.line : null,
          endLine: toCursor ? toCursor.line : (fromCursor ? fromCursor.line : null),
          source: "editor"
        };
        const topSection = "__ask_gemini_top__";
        let askItem = null;
        menu.addItem((item) => {
          askItem = item;
          item
            .setSection(topSection)
            .setTitle("问 OmniChat")
            .setIcon("lucide-sparkles");
          if (typeof item.setSubmenu === "function") {
            const sub = item.setSubmenu();
            this.populateMenuWithTargets(sub, captured);
          } else {
            item.onClick(() => {
              void this.sendToOmniChat({ autoSubmit: false, suffix: this.settings.defaultSuffix, captured });
            });
          }
        });
        // Guarantee Ask item sits at the very top of editor right-click menu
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
        if (typeof menu.sort === "function" && !menu.__askTopPatched) {
          menu.__askTopPatched = true;
          const origSort = menu.sort.bind(menu);
          menu.sort = function () {
            const res = origSort();
            reorder(this);
            return res;
          };
        }
        if (menu.dom && askItem && askItem.dom && menu.dom.firstChild !== askItem.dom) {
          menu.dom.prepend(askItem.dom);
        }
      })
    );

    this.addSettingTab(new AskGeminiSettingTab(this.app, this));
    const syncBridge = () => {
      try {
        const bridge = this.app?.plugins?.plugins?.["mobile-ink-reading-bridge"];
        if (bridge && typeof bridge.syncAllLiveAnnotationToolbars === "function") {
          bridge.syncAllLiveAnnotationToolbars();
        }
      } catch (e) {}
    };
    syncBridge();
    this.geminiScrollGuardUntil = new Map();
    this.geminiViewScrollCache = new WeakMap();
    this.setupGeminiScrollGuard();
    this.setupOmniChatSuggestDock();
    this.aiNotesStartupTimer = null;
    this.aiNotesDebounceTimer = null;
    this.aiNotesPendingFiles = new Map();
    this.aiNotesSyncing = false;
    this.aiNotesWatcherRegistered = false;
    this.setupOmniChatAutoSave();
    this.app.workspace.onLayoutReady(() => {
      syncBridge();
      window.setTimeout(syncBridge, 400);
      this.syncOmniSuggestDocks();
      this.setupAiNotesGroupWatcher();
      this.setupAiNotesStatusWatcher();
      window.setTimeout(() => {
        void this.cleanupArchivedAndGhostAiNotesTabs();
      }, 600);
    });
  }

  onunload() {
    if (this.omniSuggestTimer !== null) {
      window.clearTimeout(this.omniSuggestTimer);
      this.omniSuggestTimer = null;
    }
    if (this.omniPollInterval !== null) {
      window.clearInterval(this.omniPollInterval);
      this.omniPollInterval = null;
    }
    if (this.omniAutoSaveInterval !== null) {
      window.clearInterval(this.omniAutoSaveInterval);
      this.omniAutoSaveInterval = null;
    }
    if (this.omniSyncDebounceTimer !== null) {
      window.clearTimeout(this.omniSyncDebounceTimer);
      this.omniSyncDebounceTimer = null;
    }
    if (this.aiNotesStartupTimer !== null) {
      window.clearTimeout(this.aiNotesStartupTimer);
      this.aiNotesStartupTimer = null;
    }
    if (this.aiNotesDebounceTimer !== null) {
      window.clearTimeout(this.aiNotesDebounceTimer);
      this.aiNotesDebounceTimer = null;
    }
    if (this.aiNotesPendingFiles) {
      this.aiNotesPendingFiles.clear();
    }
    this.teardownAiNotesStatusWatcher();
    if (this.omniTabControllers) {
      for (const ctrl of this.omniTabControllers.values()) {
        this.destroyOmniTabController(ctrl);
      }
      this.omniTabControllers.clear();
    }
    if (this.omniSuggestCards) {
      for (const entry of this.omniSuggestCards.values()) {
        if (entry.resizeObserver) entry.resizeObserver.disconnect();
        entry.card.remove();
        if (entry.headerToggle) entry.headerToggle.remove();
      }
      this.omniSuggestCards.clear();
    }
    if (this.omniSuggestDocCleanups) {
      for (const fn of this.omniSuggestDocCleanups.values()) {
        try { fn(); } catch (_) {}
      }
      this.omniSuggestDocCleanups.clear();
    }
    for (const d of this.getAllOpenDocs()) {
      try {
        d.querySelectorAll(".ag-omni-suggest-card, .ag-oc-header-toggle, .ag-oc-tabbar").forEach((el) => el.remove());
        d.querySelectorAll(".ai-chat-view .vc-header.is-oc-open").forEach((el) => el.classList.remove("is-oc-open"));
      } catch (_) {}
    }
  }

  populateMenuWithTargets(sub, captured = null) {
    sub.addItem((it) => {
      it.setTitle("填入当前 OmniChat 对话")
        .setIcon("lucide-send")
        .onClick(() => {
          void this.sendToOmniChat({ autoSubmit: false, suffix: this.settings.defaultSuffix, captured });
        });
    });
    sub.addItem((it) => {
      it.setTitle("直接发送到当前对话")
        .setIcon("lucide-corner-down-left")
        .onClick(() => {
          void this.sendToOmniChat({ autoSubmit: true, suffix: this.settings.defaultSuffix, captured });
        });
    });
    sub.addItem((it) => {
      it.setTitle("讲底层机制（直发）")
        .setIcon("lucide-lightbulb")
        .onClick(() => {
          void this.sendToOmniChat({
            autoSubmit: true,
            suffix: "请从底层机制讲清楚这段，不用复述教材原文。",
            captured
          });
        });
    });
    sub.addItem((it) => {
      it.setTitle("和易混概念对比（直发）")
        .setIcon("lucide-git-compare")
        .onClick(() => {
          void this.sendToOmniChat({
            autoSubmit: true,
            suffix: "把这段和最容易混淆的概念做个对比，指出核心鉴别点。",
            captured
          });
        });
    });

    sub.addSeparator();
    sub.addItem((it) => {
      it.setTitle("新建 Gemini 标签页并填入")
        .setIcon("lucide-sparkles")
        .onClick(() => {
          void this.sendToOmniChat({ openNewService: "gemini", autoSubmit: false, suffix: this.settings.defaultSuffix, captured });
        });
    });
    sub.addItem((it) => {
      it.setTitle("新建 ChatGPT 标签页并填入")
        .setIcon("lucide-message-square")
        .onClick(() => {
          void this.sendToOmniChat({ openNewService: "chatgpt", autoSubmit: false, suffix: this.settings.defaultSuffix, captured });
        });
    });

    const omniTabs = this.getOmniChatTabsList();
    if (omniTabs.length > 0) {
      sub.addSeparator();
      for (const tab of omniTabs.slice(0, 8)) {
        sub.addItem((it) => {
          const label = tab.title.length > 26 ? tab.title.slice(0, 26) + "…" : tab.title;
          const prefix = tab.streaming ? "🟠 生成中 · " : (tab.active ? "🟢 当前 · " : "");
          it.setTitle(`${prefix}${label}`)
            .setIcon(tab.service === "chatgpt" ? "lucide-message-square" : "lucide-sparkles")
            .onClick(() => {
              void this.sendToOmniChat({
                leaf: tab.leaf,
                tabId: tab.id,
                autoSubmit: false,
                suffix: this.settings.defaultSuffix,
                captured
              });
            });
        });
      }
    }
  }
  async loadSettings() {
    const raw = await this.loadData();
    this.settings = Object.assign({}, DEFAULT_SETTINGS, raw || {});
    if (!Array.isArray(this.settings.savedChats)) {
      this.settings.savedChats = [];
    }
    if (this.settings.aiTitleModel === "gemini-2.5-flash-lite" || this.settings.aiTitleModel === "gemini-2.0-flash") {
      this.settings.aiTitleModel = "gemini-3.5-flash-lite";
      void this.saveSettings();
    }
    if (!this.settings.aiNotesUnreadPaths || typeof this.settings.aiNotesUnreadPaths !== "object" || Array.isArray(this.settings.aiNotesUnreadPaths)) {
      this.settings.aiNotesUnreadPaths = {};
    }
    if (typeof this.settings.aiNotesStatusEnabled !== "boolean") {
      this.settings.aiNotesStatusEnabled = true;
    }
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  getSavedChats() {
    return (this.settings.savedChats || []).filter(
      (c) => c && typeof c.name === "string" && c.name.trim() && typeof c.url === "string" && c.url.trim()
    );
  }

  cleanCellText(el) {
    if (!el) return "";
    const content = el.querySelector ? (el.querySelector(".ggt-content") || el) : el;
    return String(content.innerText || content.textContent || "")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\r\n?/g, "\n")
      .trim();
  }

  trimHeaderLabel(str, maxLen = 32) {
    const s = String(str || "").replace(/\s+/g, " ").trim();
    if (!s) return "";
    return s.length > maxLen ? s.slice(0, maxLen) + "…" : s;
  }

  extractDomHeadingBreadcrumb(view, el) {
    try {
      if (!view || !el) return "";
      const container = view.containerEl?.querySelector?.(".markdown-preview-view") || view.containerEl;
      if (!container) return "";
      const headings = Array.from(container.querySelectorAll("h1, h2, h3, h4, h5, h6"));
      const stack = [];
      for (const h of headings) {
        if (h === el || h.contains(el)) break;
        const pos = h.compareDocumentPosition(el);
        if ((pos & Node.DOCUMENT_POSITION_FOLLOWING) === 0) break;
        const level = parseInt(h.tagName.charAt(1), 10);
        if (!Number.isFinite(level)) continue;
        const txt = String(h.innerText || h.textContent || "").replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").trim();
        if (!txt) continue;
        while (stack.length > 0 && stack[stack.length - 1].level >= level) {
          stack.pop();
        }
        stack.push({ level, heading: txt });
      }
      return stack.slice(-3).map((item) => item.heading).join(" > ");
    } catch (e) {
      return "";
    }
  }

  adjustTableStartLine(linesArray, startLine) {
    if (!Array.isArray(linesArray) || !Number.isFinite(startLine)) return startLine;
    for (let offset = 0; offset <= 3; offset++) {
      const idx = startLine + offset;
      if (idx < 0 || idx >= linesArray.length) break;
      if (/^\s*\|/.test(String(linesArray[idx] || ""))) {
        return idx;
      }
    }
    return startLine;
  }

  resolveSourceLineFromDom(view, node, ggtRowRange = null) {
    const empty = { line: null, endLine: null, domBreadcrumb: "" };
    if (!view || !node) return empty;
    const el = node.nodeType === 3 ? node.parentElement : (node instanceof Element ? node : null);
    if (!el) return empty;

    const mapGgtRows = (tableStartLine, maxLine) => {
      if (!ggtRowRange || !Number.isFinite(ggtRowRange.minR)) {
        return { line: tableStartLine, endLine: tableStartLine };
      }
      const rStart = ggtRowRange.minR;
      const rEnd = Number.isFinite(ggtRowRange.maxR) ? Math.max(rStart, ggtRowRange.maxR) : rStart;
      const toMdLine = (r) => (r <= 0 ? tableStartLine : tableStartLine + 1 + r);
      const l1 = Math.min(maxLine, toMdLine(rStart));
      const l2 = Math.min(maxLine, toMdLine(rEnd));
      return { line: l1, endLine: Math.max(l1, l2) };
    };

    // A. Live Preview / Source Mode via CodeMirror 6 posAtDOM
    if (view.getMode && view.getMode() === "source") {
      const cm = view.editor?.cm;
      if (cm && typeof cm.posAtDOM === "function" && cm.state?.doc) {
        const candidates = [
          el.closest?.(".ggt"),
          el.closest?.(".cm-callout"),
          el.closest?.(".cm-embed-block, .cm-table-widget"),
          el,
          el.closest?.(".cm-line")
        ].filter(Boolean);
        const doc = cm.state.doc;
        const maxLine = Math.max(0, doc.lines - 1);
        for (const cand of candidates) {
          try {
            const pos = cm.posAtDOM(cand);
            if (typeof pos === "number" && pos >= 0) {
              const baseLine = doc.lineAt(Math.min(pos, doc.length)).number - 1;
              if (ggtRowRange) {
                let tableStart = baseLine;
                for (let off = 0; off <= 3; off++) {
                  const ln = baseLine + off + 1;
                  if (ln > doc.lines) break;
                  if (/^\s*\|/.test(doc.line(ln).text || "")) {
                    tableStart = ln - 1;
                    break;
                  }
                }
                const mapped = mapGgtRows(tableStart, maxLine);
                return { line: mapped.line, endLine: mapped.endLine, domBreadcrumb: "" };
              }
              return { line: baseLine, endLine: baseLine, domBreadcrumb: "" };
            }
          } catch (e) {}
        }
      }
    }

    // B. Reading View: check [data-line] or previewMode.renderer.sections
    const dataLineEl = el.closest?.("[data-line]");
    if (dataLineEl) {
      const parsed = parseInt(dataLineEl.getAttribute("data-line") || "", 10);
      if (Number.isFinite(parsed)) {
        const rawLines = typeof view.data === "string" ? view.data.split(/\r?\n/) : null;
        const maxLine = rawLines ? Math.max(0, rawLines.length - 1) : parsed + 200;
        if (ggtRowRange) {
          const tableStart = rawLines ? this.adjustTableStartLine(rawLines, parsed) : parsed;
          const mapped = mapGgtRows(tableStart, maxLine);
          return { line: mapped.line, endLine: mapped.endLine, domBreadcrumb: "" };
        }
        return { line: parsed, endLine: parsed, domBreadcrumb: "" };
      }
    }

    const sections = view.previewMode?.renderer?.sections;
    if (Array.isArray(sections) && sections.length > 0) {
      for (const sec of sections) {
        if (sec && sec.el && (sec.el === el || sec.el.contains(el))) {
          if (typeof sec.lineStart === "number") {
            const rawLines = typeof view.data === "string" ? view.data.split(/\r?\n/) : null;
            const maxLine = typeof sec.lineEnd === "number" ? sec.lineEnd : (rawLines ? Math.max(0, rawLines.length - 1) : sec.lineStart + 200);
            if (ggtRowRange) {
              const tableStart = rawLines ? this.adjustTableStartLine(rawLines, sec.lineStart) : sec.lineStart;
              const mapped = mapGgtRows(tableStart, maxLine);
              return { line: mapped.line, endLine: mapped.endLine, domBreadcrumb: "" };
            }
            return { line: sec.lineStart, endLine: sec.lineStart, domBreadcrumb: "" };
          }
        }
      }
    }

    // C. Fallback: walk DOM headings in Reading View
    return { line: null, endLine: null, domBreadcrumb: this.extractDomHeadingBreadcrumb(view, el) };
  }

  extractGgtTableContext(tableEl, selectedCells) {
    if (!tableEl || !Array.isArray(selectedCells) || selectedCells.length === 0) {
      return { rawText: "", formattedText: "", minR: 0, maxR: 0 };
    }
    const tableRoot = tableEl.closest?.(".ggt-table") || tableEl.querySelector?.(".ggt-table") || tableEl;
    const allCells = Array.from(tableRoot.querySelectorAll(".ggt-cell"));

    const colHeaders = new Map();
    const rowHeaders = new Map();
    for (const cell of allCells) {
      const r = Number(cell.dataset?.r);
      const c = Number(cell.dataset?.c);
      if (!Number.isFinite(r) || !Number.isFinite(c)) continue;
      const txt = this.trimHeaderLabel(this.cleanCellText(cell), 32);
      if (!txt) continue;
      if (r === 0) {
        const span = Math.max(1, Number(cell.colSpan) || 1);
        for (let k = 0; k < span; k++) {
          if (!colHeaders.has(c + k)) colHeaders.set(c + k, txt);
        }
      }
      if (c === 0) {
        const span = Math.max(1, Number(cell.rowSpan) || 1);
        for (let k = 0; k < span; k++) {
          if (!rowHeaders.has(r + k)) rowHeaders.set(r + k, txt);
        }
      }
    }

    const rowMap = new Map();
    let minR = Infinity;
    let maxR = -Infinity;
    let hasCol0 = false;
    let hasRow0 = false;
    for (const item of selectedCells) {
      const r = Number(item.r);
      const c = Number(item.c);
      const txt = String(item.txt || "").trim();
      if (!Number.isFinite(r) || !Number.isFinite(c) || !txt) continue;
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      if (c === 0) hasCol0 = true;
      if (r === 0) hasRow0 = true;
      if (!rowMap.has(r)) rowMap.set(r, []);
      rowMap.get(r).push({ c, txt });
    }

    const sortedRows = Array.from(rowMap.entries()).sort((a, b) => a[0] - b[0]);
    const rawLines = [];
    const formattedLines = [];

    for (const [r, cols] of sortedRows) {
      cols.sort((a, b) => a.c - b.c);
      rawLines.push(cols.map((x) => x.txt).join(" | "));
      if (r === 0) {
        formattedLines.push(cols.map((x) => x.txt).join("｜"));
        continue;
      }
      const rowLabel = !hasCol0 ? (rowHeaders.get(r) || "") : "";
      const cellParts = cols.map((x) => {
        const colLabel = !hasRow0 ? (colHeaders.get(x.c) || "") : "";
        if (x.c === 0 && hasCol0 && cols.length > 1) {
          return x.txt;
        }
        if (colLabel && !x.txt.startsWith(colLabel + "：") && !x.txt.startsWith(colLabel + ":")) {
          return `${colLabel}：${x.txt}`;
        }
        return x.txt;
      });
      const joined = cellParts.join("｜");
      if (rowLabel && rowLabel !== cols[0].txt) {
        formattedLines.push(`${rowLabel}｜${joined}`);
      } else {
        formattedLines.push(joined);
      }
    }

    return {
      rawText: rawLines.join("\n"),
      formattedText: formattedLines.join("\n"),
      minR: Number.isFinite(minR) ? minR : 0,
      maxR: Number.isFinite(maxR) ? maxR : 0
    };
  }

  stripInlineStyleHtml(text) {
    return String(text || "")
      .replace(/<!--\s*gogoga-table:[\s\S]*?-->/gi, "")
      .replace(/<\/?(?:font|u|mark|span)(?:\s+[^>\n]*)?>/gi, "")
      .trim();
  }

  getSelectedTextAndCursorLine() {
    const curDoc = (typeof activeDocument !== "undefined" && activeDocument) ? activeDocument : document;
    const curWin = (curDoc && curDoc.defaultView) || (typeof activeWindow !== "undefined" && activeWindow) || window;
    let view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (view && view.containerEl?.ownerDocument && view.containerEl.ownerDocument !== curDoc) {
      const match = this.app.workspace.getLeavesOfType("markdown").find((l) => l.view?.containerEl?.ownerDocument === curDoc && l.view.containerEl.offsetParent !== null);
      if (match?.view) view = match.view;
    }

    // 1. Active <textarea> / text <input> (covers gogoga-table .ggt-input editing cells)
    const activeEl = curDoc.activeElement;
    if (activeEl && (activeEl.tagName === "TEXTAREA" || (activeEl.tagName === "INPUT" && /^(text|search|url|email)$/i.test(activeEl.type || "text")))) {
      const start = activeEl.selectionStart;
      const end = activeEl.selectionEnd;
      if (typeof start === "number" && typeof end === "number" && end > start) {
        const valSel = this.stripInlineStyleHtml(String(activeEl.value || "").slice(start, end));
        if (valSel) {
          const ggtCell = activeEl.closest?.(".ggt-cell");
          if (ggtCell) {
            const r = Number(ggtCell.dataset?.r ?? 0);
            const c = Number(ggtCell.dataset?.c ?? 0);
            const tableCtx = this.extractGgtTableContext(ggtCell, [{ r, c, txt: valSel }]);
            const loc = this.resolveSourceLineFromDom(view, ggtCell, { minR: r, maxR: r });
            return {
              text: valSel,
              formattedText: tableCtx.formattedText || valSel,
              line: loc.line,
              endLine: loc.endLine,
              domBreadcrumb: loc.domBreadcrumb,
              isTable: true,
              source: "textarea"
            };
          }
          const loc = this.resolveSourceLineFromDom(view, activeEl);
          return { text: valSel, line: loc.line, endLine: loc.endLine, domBreadcrumb: loc.domBreadcrumb, source: "textarea" };
        }
      }
    }

    // 2. Non-empty CodeMirror editor selection
    if (view && view.getMode() === "source" && view.editor) {
      const editorSel = this.stripInlineStyleHtml(view.editor.getSelection());
      if (editorSel) {
        const from = view.editor.getCursor("from");
        const to = view.editor.getCursor("to");
        return {
          text: editorSel,
          line: from ? from.line : null,
          endLine: to ? to.line : (from ? from.line : null),
          source: "editor"
        };
      }
    }

    // 3. Browser DOM selection (Reading View, gogoga-table rendered .ggt-content / .ggt-input-cm, etc.)
    const sel = curWin.getSelection ? curWin.getSelection() : null;
    const domSel = sel ? sel.toString() : "";
    if (domSel && domSel.trim()) {
      const trimmed = domSel.trim();
      const anchorNode = sel?.anchorNode || null;
      const anchorEl = anchorNode ? (anchorNode.nodeType === 3 ? anchorNode.parentElement : anchorNode) : null;
      const ggtCell = anchorEl && anchorEl.nodeType === 1 ? anchorEl.closest(".ggt-cell") : null;
      if (ggtCell) {
        const r = Number(ggtCell.dataset?.r ?? 0);
        const c = Number(ggtCell.dataset?.c ?? 0);
        const tableCtx = this.extractGgtTableContext(ggtCell, [{ r, c, txt: trimmed }]);
        const loc = this.resolveSourceLineFromDom(view, ggtCell, { minR: r, maxR: r });
        return {
          text: trimmed,
          formattedText: tableCtx.formattedText || trimmed,
          line: loc.line,
          endLine: loc.endLine,
          domBreadcrumb: loc.domBreadcrumb,
          isTable: true,
          source: "dom-ggt"
        };
      }
      const loc = this.resolveSourceLineFromDom(view, anchorNode);
      return {
        text: trimmed,
        line: loc.line,
        endLine: loc.endLine,
        domBreadcrumb: loc.domBreadcrumb,
        source: "dom"
      };
    }

    // 4. Fallback: gogoga-table selected cell(s) (.ggt-cell.is-selected / .is-in-range) inside active view
    const root = view?.containerEl || curDoc;
    const selCells = Array.from(root.querySelectorAll(".ggt-cell.is-selected, .ggt-cell.is-in-range"));
    if (selCells.length > 0) {
      const cellItems = [];
      for (const cell of selCells) {
        const r = Number(cell.dataset?.r ?? 0);
        const c = Number(cell.dataset?.c ?? 0);
        const txt = this.cleanCellText(cell);
        if (!txt) continue;
        cellItems.push({ r, c, txt });
      }
      if (cellItems.length > 0) {
        const firstCell = selCells[0];
        const tableCtx = this.extractGgtTableContext(firstCell, cellItems);
        const loc = this.resolveSourceLineFromDom(view, firstCell, { minR: tableCtx.minR, maxR: tableCtx.maxR });
        return {
          text: tableCtx.rawText,
          formattedText: tableCtx.formattedText || tableCtx.rawText,
          line: loc.line,
          endLine: loc.endLine,
          domBreadcrumb: loc.domBreadcrumb,
          isTable: true,
          source: "ggt-cell"
        };
      }
    }

    return { text: "", line: null, endLine: null, source: "none" };
  }

  getHeadingBreadcrumb(file, line) {
    if (!file || line === null || line === undefined) return "";
    const cache = this.app.metadataCache.getFileCache(file);
    if (!cache || !Array.isArray(cache.headings) || cache.headings.length === 0) {
      return "";
    }
    const stack = [];
    for (const h of cache.headings) {
      if (!h.position || !h.position.start) continue;
      if (h.position.start.line > line) break;
      while (stack.length > 0 && stack[stack.length - 1].level >= h.level) {
        stack.pop();
      }
      stack.push({ level: h.level, heading: h.heading.trim() });
    }
    return stack
      .slice(-3)
      .map((item) => item.heading)
      .join(" > ");
  }

  formatLineRangeTag(line, endLine, isTable = false) {
    let lineStr = "";
    if (typeof line === "number" && Number.isFinite(line) && line >= 0) {
      const l1 = line + 1;
      const l2 = (typeof endLine === "number" && Number.isFinite(endLine) && endLine >= line) ? (endLine + 1) : l1;
      lineStr = l2 > l1 ? `L${l1}–L${l2}` : `L${l1}`;
    }
    if (isTable && lineStr) return `表格，${lineStr}`;
    if (isTable) return "表格";
    return lineStr;
  }

  buildPayload(selectionText, line, suffix, meta = null) {
    const file = this.app.workspace.getActiveFile();
    const parts = [];
    const bodyText = (meta && meta.formattedText) ? String(meta.formattedText) : String(selectionText || "");
    if (this.settings.includeContext && file) {
      const breadcrumb = this.getHeadingBreadcrumb(file, line) || (meta && meta.domBreadcrumb) || "";
      const locTag = this.formatLineRangeTag(line, meta ? meta.endLine : null, !!(meta && meta.isTable));
      let header = breadcrumb
        ? `来自《${file.basename}》> ${breadcrumb}`
        : `来自《${file.basename}》`;
      if (locTag) {
        header += `（${locTag}）`;
      }
      parts.push(header);
    }
    parts.push(`「${bodyText}」`);
    const cleanSuffix = (suffix || "").trim();
    if (cleanSuffix) {
      parts.push(cleanSuffix);
    }
    return parts.join("\n");
  }

  buildChromeInjectJS(payloadB64, autoSubmit, requireHydrated = false) {
    const submitFlag = autoSubmit ? "true" : "false";
    const hydrateFlag = requireHydrated ? "true" : "false";
    return `(function(){
      try {
        if (${hydrateFlag}) {
          if (document.readyState !== "complete") return "NOT_READY";
          var isExistingChat = /\\/(?:app|c)\\/[a-zA-Z0-9_-]{6,}/.test(location.pathname || "");
          if (isExistingChat) {
            var hasHistory = !!document.querySelector('message-content, user-query, model-response, .conversation-container, infinite-scroller, [data-message-author-role]');
            if (!hasHistory) return "NOT_READY";
          }
        }
        var bin = atob("${payloadB64}");
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        var text = new TextDecoder("utf-8").decode(bytes);
        var SEL = 'rich-textarea div.ql-editor[contenteditable="true"], rich-textarea [contenteditable="true"], div.ql-editor[contenteditable="true"], #prompt-textarea[contenteditable="true"], #prompt-textarea, [role="textbox"][contenteditable="true"], textarea';
        function findEl() { return document.querySelector(SEL); }
        function insertInto(el) {
          if (!el) return false;
          el.click();
          el.focus();
          var beforeLen = (el.tagName === "TEXTAREA" ? (el.value || "") : (el.innerText || "")).trim().length;
          if (el.tagName === "TEXTAREA") {
            el.value = (el.value ? el.value + "\\n" : "") + text;
            el.dispatchEvent(new Event("input", { bubbles: true }));
            return true;
          }
          try {
            var range = document.createRange();
            range.selectNodeContents(el);
            range.collapse(false);
            var sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            if (beforeLen > 0) document.execCommand("insertText", false, "\\n");
            document.execCommand("insertText", false, text);
          } catch (e) {}
          if ((el.innerText || "").trim().length > beforeLen) return true;
          try {
            var dt = new DataTransfer();
            dt.setData("text/plain", (beforeLen > 0 ? "\\n" : "") + text);
            var pasteEv = new ClipboardEvent("paste", {
              clipboardData: dt,
              bubbles: true,
              cancelable: true
            });
            el.dispatchEvent(pasteEv);
          } catch (e) {}
          if ((el.innerText || "").trim().length > beforeLen) return true;
          var lines = text.split("\\n");
          if (beforeLen === 0) el.innerHTML = "";
          for (var j = 0; j < lines.length; j++) {
            var p = document.createElement("p");
            p.textContent = lines[j] || "";
            el.appendChild(p);
          }
          el.classList.remove("ql-blank");
          el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
          return (el.innerText || "").trim().length > beforeLen;
        }
        var el = findEl();
        if (!el) return "NO_INPUT";
        if (!insertInto(el)) return "NO_INSERT";
        if (${hydrateFlag} && !${submitFlag}) {
          var checks = 0;
          var reinserted = 0;
          var guard = setInterval(function(){
            checks++;
            if (checks > 12 || reinserted >= 2) { clearInterval(guard); return; }
            var cur = findEl();
            if (!cur) return;
            var curTxt = (cur.tagName === "TEXTAREA" ? (cur.value || "") : (cur.innerText || "")).trim();
            if (curTxt.length === 0) {
              if (insertInto(cur)) reinserted++;
            }
          }, 400);
        }
        if (${submitFlag}) {
          setTimeout(function(){
            var cur = findEl() || el;
            var btn = document.querySelector('button.send-button:not([disabled]), button[data-testid="send-button"]:not([disabled]), button[aria-label*="发送"]:not([disabled]), button[aria-label*="Send"]:not([disabled]), button[data-mat-icon-name="send"]');
            if (btn) {
              btn.click();
            } else if (cur) {
              cur.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true }));
            }
          }, ${hydrateFlag} ? 600 : 180);
        }
        return "JS_OK";
      } catch (err) {
        return "JS_ERR:" + String(err);
      }
    })();`;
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
    return (typeof activeDocument !== "undefined" && activeDocument) ? activeDocument : document;
  }

  getOmniChatLeaves() {
    const primary = this.app.workspace.getLeavesOfType("aibrowser-chat-view") || [];
    const split = this.app.workspace.getLeavesOfType("aibrowser-chat-split-view") || [];
    const out = [...primary, ...split];
    const seen = new Set(out);
    try {
      const wc = this.app?.plugins?.plugins?.["workspace-chrome"];
      if (wc && typeof wc.getAllPopoutSidebarLeaves === "function") {
        for (const t of ["aibrowser-chat-view", "aibrowser-chat-split-view"]) {
          for (const lf of wc.getAllPopoutSidebarLeaves(t)) {
            if (lf && !seen.has(lf)) {
              seen.add(lf);
              out.push(lf);
            }
          }
        }
      }
    } catch (_) {}
    return out;
  }

  setupOmniChatSuggestDock() {
    if (!this.omniSuggestDocCleanups) this.omniSuggestDocCleanups = new Map();
    const schedule = (delay = 140) => {
      if (this.omniSuggestTimer !== null) window.clearTimeout(this.omniSuggestTimer);
      this.omniSuggestTimer = window.setTimeout(() => {
        this.omniSuggestTimer = null;
        this.refreshOmniSuggest();
      }, delay);
    };

    const bindDoc = (doc) => {
      if (!doc || this.omniSuggestDocCleanups.has(doc)) return;
      const onSel = () => schedule(140);
      const onMouseUp = () => schedule(80);
      const onKeyUp = (ev) => {
        if (ev.key === "Escape") {
          if (this.lastOmniSelection) this.dismissedOmniKey = this.lastOmniSelection.key;
          this.hideAllOmniSuggestCards();
          return;
        }
        schedule(120);
      };
      doc.addEventListener("selectionchange", onSel);
      doc.addEventListener("mouseup", onMouseUp, true);
      doc.addEventListener("keyup", onKeyUp, true);
      this.omniSuggestDocCleanups.set(doc, () => {
        try { doc.removeEventListener("selectionchange", onSel); } catch (_) {}
        try { doc.removeEventListener("mouseup", onMouseUp, true); } catch (_) {}
        try { doc.removeEventListener("keyup", onKeyUp, true); } catch (_) {}
      });
    };

    for (const d of this.getAllOpenDocs()) bindDoc(d);
    this.registerEvent(this.app.workspace.on("window-open", (_win, domWin) => {
      if (domWin?.document) bindDoc(domWin.document);
    }));
    this.registerEvent(this.app.workspace.on("window-close", (_win, domWin) => {
      const doc = domWin?.document;
      const clean = doc && this.omniSuggestDocCleanups?.get(doc);
      if (clean) {
        try { clean(); } catch (_) {}
        this.omniSuggestDocCleanups.delete(doc);
      }
      this.syncOmniSuggestDocks();
    }));

    this.registerEvent(this.app.workspace.on("layout-change", () => {
      this.syncOmniSuggestDocks();
      schedule(160);
    }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => {
      this.syncOmniSuggestDocks();
      schedule(160);
    }));
    // Pure event-driven dock: removed 450ms omniPollInterval polling.
    this.omniPollInterval = null;
  }

  syncOmniSuggestDocks() {
    const leaves = this.getOmniChatLeaves();
    const activeHosts = new Set();

    for (const leaf of leaves) {
      const host = leaf?.view?.containerEl?.querySelector?.(".ai-chat-app") || leaf?.view?.contentEl;
      if (!host || host.nodeType !== 1 || !host.isConnected) continue;
      const ownerDoc = host.ownerDocument || document;
      const ownerWin = ownerDoc.defaultView || window;
      activeHosts.add(host);
      this.ensureOmniTabBar(leaf, host);
      if (this.omniSuggestCards.has(host)) continue;

      const card = ownerDoc.createElement("div");
      card.className = "ag-omni-suggest-card";
      const stopSteal = (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
      };
      card.addEventListener("pointerdown", stopSteal);
      card.addEventListener("mousedown", stopSteal);

      const header = ownerDoc.createElement("div");
      header.className = "ag-omni-suggest-header";
      const iconWrap = ownerDoc.createElement("span");
      iconWrap.className = "ag-omni-suggest-icon";
      setIcon(iconWrap, "sparkles");
      const metaEl = ownerDoc.createElement("span");
      metaEl.className = "ag-omni-suggest-meta";
      const closeBtn = ownerDoc.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "ag-omni-suggest-close";
      closeBtn.setAttribute("aria-label", "关闭建议");
      closeBtn.title = "关闭当前选区建议";
      closeBtn.textContent = "×";
      closeBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (this.lastOmniSelection) this.dismissedOmniKey = this.lastOmniSelection.key;
        this.hideAllOmniSuggestCards();
      });
      header.appendChild(iconWrap);
      header.appendChild(metaEl);
      header.appendChild(closeBtn);

      const previewEl = ownerDoc.createElement("div");
      previewEl.className = "ag-omni-suggest-preview";
      previewEl.title = "点击直接填入 Gemini 输入框";
      previewEl.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        void this.triggerOmniAction(leaf, false, this.settings.defaultSuffix);
      });

      const actions = ownerDoc.createElement("div");
      actions.className = "ag-omni-suggest-actions";
      const addBtn = (label, isPrimary, autoSubmit, suffix) => {
        const btn = ownerDoc.createElement("button");
        btn.type = "button";
        btn.className = isPrimary ? "ag-omni-suggest-btn is-primary" : "ag-omni-suggest-btn";
        btn.textContent = label;
        btn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          void this.triggerOmniAction(leaf, autoSubmit, suffix);
        });
        actions.appendChild(btn);
      };

      addBtn("填入提问", true, false, this.settings.defaultSuffix);
      addBtn("直发", false, true, this.settings.defaultSuffix);
      addBtn("讲机制", false, true, "请从底层机制讲清楚这段，不用复述教材原文。");
      addBtn("易混对比", false, true, "把这段和最容易混淆的概念做个对比，指出核心鉴别点。");

      card.appendChild(header);
      card.appendChild(previewEl);
      card.appendChild(actions);
      host.appendChild(card);

      let headerToggle = host.querySelector(".ag-oc-header-toggle");
      if (!headerToggle) {
        headerToggle = ownerDoc.createElement("button");
        headerToggle.type = "button";
        headerToggle.className = "ag-oc-header-toggle";
        headerToggle.setAttribute("aria-label", "展开或收起 OmniChat 工具栏");
        headerToggle.title = "点击展开 / 收起 OmniChat 工具栏";
        headerToggle.textContent = "▾";
        headerToggle.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const vcHeader = host.querySelector(".vc-header");
          if (!vcHeader) return;
          const willOpen = !vcHeader.classList.contains("is-oc-open");
          vcHeader.classList.toggle("is-oc-open", willOpen);
          headerToggle.classList.toggle("is-open", willOpen);
          headerToggle.textContent = willOpen ? "▴" : "▾";
          headerToggle.style.top = willOpen ? `${Math.round(vcHeader.offsetHeight || 74)}px` : "0px";
        });
        host.appendChild(headerToggle);
      }

      let resizeObserver = null;
      const RO = ownerWin.ResizeObserver || (typeof ResizeObserver === "function" ? ResizeObserver : null);
      if (RO) {
        resizeObserver = new RO(() => {
          void this.updateOmniSuggestPositions();
        });
        resizeObserver.observe(host);
      }

      this.omniSuggestCards.set(host, { card, metaEl, previewEl, leaf, headerToggle, resizeObserver });
    }

    for (const [host, entry] of this.omniSuggestCards.entries()) {
      if (!activeHosts.has(host) || !host.isConnected) {
        if (entry.resizeObserver) entry.resizeObserver.disconnect();
        entry.card.remove();
        if (entry.headerToggle) entry.headerToggle.remove();
        this.omniSuggestCards.delete(host);
      }
    }

    if (this.omniTabControllers) {
      for (const [host, ctrl] of this.omniTabControllers.entries()) {
        if (!activeHosts.has(host) || !host.isConnected) {
          this.destroyOmniTabController(ctrl);
          this.omniTabControllers.delete(host);
        }
      }
    }
  }

  getOmniTabStorageKey() {
    return "oc_gemini_tabs_v1";
  }

  loadSavedOmniTabs() {
    try {
      const raw = window.localStorage.getItem(this.getOmniTabStorageKey());
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.tabs)) return null;
      const tabs = parsed.tabs
        .filter((t) => t && typeof t.id === "string" && t.id.trim())
        .slice(0, 8)
        .map((t) => ({
          id: String(t.id),
          url: typeof t.url === "string" && /^https?:\/\//i.test(t.url) ? t.url : GEMINI_APP_URL,
          title: typeof t.title === "string" && t.title.trim() ? t.title.trim() : "新对话"
        }));
      if (!tabs.length) return null;
      return {
        activeId: typeof parsed.activeId === "string" ? parsed.activeId : tabs[0].id,
        tabs
      };
    } catch (e) {
      return null;
    }
  }

  saveOmniTabsState(ctrl) {
    if (!ctrl || !Array.isArray(ctrl.tabs) || !ctrl.tabs.length) return;
    try {
      const data = {
        activeId: ctrl.activeId || ctrl.tabs[0].id,
        tabs: ctrl.tabs.slice(0, 8).map((t) => ({
          id: t.id,
          url: t.url || GEMINI_APP_URL,
          title: t.title || "新对话"
        }))
      };
      window.localStorage.setItem(this.getOmniTabStorageKey(), JSON.stringify(data));
    } catch (e) {}
  }

  cleanOmniTabTitle(rawTitle, url, fallback = "新对话") {
    const urlStr = String(url || "");
    const isGPT = /(?:^|\.|\/\/)(?:chatgpt\.com|chat\.openai\.com)/i.test(urlStr);
    let t = String(rawTitle || "").trim();
    t = t.replace(/\s*[-–—|]\s*(?:Google\s+Gemini|ChatGPT)\s*$/i, "").trim();
    t = t.replace(/^(?:Google\s+Gemini|ChatGPT)\s*[-–—|]?\s*/i, "").trim();
    const genericRe = /^(Gemini|Google Gemini|ChatGPT|New chat|新对话)$/i;
    const chatIdRe = /\/(?:app|gem\/[^/]+|g\/[^/]+\/c|c)\/([a-zA-Z0-9_-]+)/;
    const isTempId = (id) => /^(?:local|temp|draft|new)(?:[-_]|$)/i.test(String(id || ""));
    if (!t || genericRe.test(t)) {
      if (fallback && !genericRe.test(fallback)) {
        const m = urlStr.match(chatIdRe);
        if (m && !isTempId(m[1])) return fallback;
      }
      const m = urlStr.match(chatIdRe);
      if (m && !isTempId(m[1])) return `${isGPT ? "GPT" : "对话"} ${m[1].slice(0, 6)}`;
      return isGPT ? "ChatGPT" : "新对话";
    }
    return t;
  }

  getAllOmniViewWebviews(view) {
    const out = [];
    const seen = new Set();
    if (view && view.webview) {
      out.push(view.webview);
      seen.add(view.webview);
    }
    if (view && Array.isArray(view._ocTabs)) {
      for (const tab of view._ocTabs) {
        if (tab && tab.webview && !seen.has(tab.webview)) {
          out.push(tab.webview);
          seen.add(tab.webview);
        }
      }
    }
    return out;
  }

  destroyOmniTabController(ctrl) {
    if (!ctrl) return;
    try {
      const keepWv = ctrl.view?.webview;
      if (Array.isArray(ctrl.tabs)) {
        for (const tab of ctrl.tabs) {
          if (tab.webview) {
            tab.webview.classList.remove("is-oc-tab-hidden");
            if (keepWv && tab.webview !== keepWv) {
              try { tab.webview.remove(); } catch (e) {}
            }
          }
        }
      }
      if (ctrl.view) ctrl.view._ocTabs = null;
      if (ctrl.barEl) ctrl.barEl.remove();
    } catch (e) {}
  }

  ensureOmniTabBar(leaf, host) {
    const view = leaf?.view;
    if (!view || !host || !host.isConnected) return null;
    const hostEl = view.hostEl || host.querySelector(".ai-chat-browser-host");
    const initWv = view.webview;
    if (!hostEl || !initWv) return null;

    const existing = this.omniTabControllers.get(host);
    if (existing) {
      if (existing.barEl && existing.barEl.isConnected && existing.hostEl === hostEl && Array.isArray(view._ocTabs)) {
        return existing;
      }
      this.destroyOmniTabController(existing);
      this.omniTabControllers.delete(host);
    }

    const ownerDoc = host.ownerDocument || document;
    const barEl = ownerDoc.createElement("div");
    barEl.className = "ag-oc-tabbar";

    const tabsScroll = ownerDoc.createElement("div");
    tabsScroll.className = "ag-oc-tabs-scroll";
    tabsScroll.addEventListener("wheel", (ev) => {
      if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
        tabsScroll.scrollLeft += ev.deltaY;
        ev.preventDefault();
      }
    }, { passive: false });

    const addBtn = ownerDoc.createElement("button");
    addBtn.type = "button";
    addBtn.className = "ag-oc-tab-add";
    addBtn.title = "新建 Gemini 对话标签页";
    addBtn.setAttribute("aria-label", "新建标签页");
    addBtn.textContent = "+";

    const actionsEl = ownerDoc.createElement("div");
    actionsEl.className = "ag-oc-tabbar-actions";

    const ctxBtn = ownerDoc.createElement("button");
    ctxBtn.type = "button";
    ctxBtn.className = "ag-oc-tab-action-btn ag-oc-fullmd-btn";
    ctxBtn.textContent = "+MD";
    ctxBtn.setAttribute("aria-label", "将整篇当前笔记加入上下文");
    ctxBtn.title = "点击将整篇当前笔记加入输入框（右键更多选项：保留 YAML / .md 附件 / 新建 ChatGPT）";
    ctxBtn.addEventListener("mouseenter", () => {
      const f = this.getCurrentMarkdownFile(ownerDoc);
      ctxBtn.title = f
        ? `点击将整篇《${f.basename}》加入输入框（右键更多选项：保留 YAML / .md 附件 / 新建 ChatGPT）`
        : "未检测到当前打开的 Markdown 笔记（请先点开一篇笔记）";
    });
    ctxBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      void this.sendFullNoteToOmniChat({
        leaf,
        stripFrontmatter: true,
        cleanStyleHtml: true,
        attachAsFile: false
      });
    });
    ctxBtn.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const menu = new Menu();
      menu.addItem((item) => {
        item
          .setTitle("填入整篇正文（去 YAML 与样式标签）")
          .setIcon("file-text")
          .onClick(() => {
            void this.sendFullNoteToOmniChat({
              leaf,
              stripFrontmatter: true,
              cleanStyleHtml: true,
              attachAsFile: false
            });
          });
      });
      menu.addItem((item) => {
        item
          .setTitle("填入原始 Markdown（保留 YAML 属性）")
          .setIcon("file-code")
          .onClick(() => {
            void this.sendFullNoteToOmniChat({
              leaf,
              stripFrontmatter: false,
              cleanStyleHtml: false,
              attachAsFile: false
            });
          });
      });
      menu.addItem((item) => {
        item
          .setTitle("作为 .md 附件添加（适合超长笔记）")
          .setIcon("paperclip")
          .onClick(() => {
            void this.sendFullNoteToOmniChat({
              leaf,
              stripFrontmatter: true,
              cleanStyleHtml: true,
              attachAsFile: true
            });
          });
      });
      menu.addSeparator();
      menu.addItem((item) => {
        item
          .setTitle("新建 ChatGPT 标签页并填入整篇")
          .setIcon("message-square")
          .onClick(() => {
            void this.sendFullNoteToOmniChat({
              leaf,
              stripFrontmatter: true,
              cleanStyleHtml: true,
              attachAsFile: false,
              openNewChatGPT: true
            });
          });
      });
      menu.showAtMouseEvent(ev);
    });

    const typoBtn = ownerDoc.createElement("button");
    typoBtn.type = "button";
    typoBtn.className = "ag-oc-tab-action-btn";
    typoBtn.title = "字体与显示调节";
    typoBtn.setAttribute("aria-label", "字体与显示调节");
    typoBtn.textContent = "Aa";
    typoBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof view._ocToggleTypoPanel === "function") {
        view._ocToggleTypoPanel();
      }
      const panel = host.querySelector(".oc-typo-panel");
      typoBtn.classList.toggle("is-active", !!(panel && panel.style.display !== "none"));
    });

    const headerBtn = ownerDoc.createElement("button");
    headerBtn.type = "button";
    headerBtn.className = "ag-oc-tab-action-btn";
    headerBtn.title = "展开 / 收起 AI 切换与服务栏";
    headerBtn.setAttribute("aria-label", "展开或收起 AI 切换与服务栏");
    headerBtn.textContent = "▾";
    headerBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const vcHeader = host.querySelector(".vc-header");
      if (!vcHeader) return;
      const willOpen = !vcHeader.classList.contains("is-oc-open");
      vcHeader.classList.toggle("is-oc-open", willOpen);
      headerBtn.classList.toggle("is-active", willOpen);
      headerBtn.textContent = willOpen ? "▴" : "▾";
    });

    actionsEl.appendChild(ctxBtn);
    actionsEl.appendChild(typoBtn);
    actionsEl.appendChild(headerBtn);
    tabsScroll.appendChild(addBtn);
    barEl.appendChild(tabsScroll);
    barEl.appendChild(actionsEl);
    host.insertBefore(barEl, host.firstChild);

    const ctrl = {
      leaf,
      view,
      host,
      hostEl,
      barEl,
      tabsScroll,
      addBtn,
      typoBtn,
      headerBtn,
      tabs: [],
      activeId: "",
      userAgent: initWv.getAttribute("useragent") || view?.plugin?.settings?.customUserAgent || ""
    };
    view._ocTabs = ctrl.tabs;
    this.omniTabControllers.set(host, ctrl);

    addBtn.title = "新建 Gemini 标签页（右键可新建 ChatGPT）";
    addBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.createOmniTab(ctrl, GEMINI_APP_URL, { activate: true, title: "新对话" });
    });
    addBtn.addEventListener("contextmenu", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const menu = new Menu();
      menu.addItem((item) => {
        item.setTitle("新建 Gemini 标签页").setIcon("sparkles").onClick(() => {
          this.createOmniTab(ctrl, GEMINI_APP_URL, { activate: true, title: "新对话" });
        });
      });
      menu.addItem((item) => {
        item.setTitle("新建 ChatGPT 标签页").setIcon("message-square").onClick(() => {
          this.createOmniTab(ctrl, CHATGPT_APP_URL, { activate: true, title: "ChatGPT" });
        });
      });
      menu.showAtMouseEvent(ev);
    });
    tabsScroll.addEventListener("dblclick", (ev) => {
      if (ev.target === tabsScroll) {
        this.createOmniTab(ctrl, GEMINI_APP_URL, { activate: true, title: "新对话" });
      }
    });

    let initUrl = GEMINI_APP_URL;
    try {
      initUrl = (typeof initWv.getURL === "function" ? initWv.getURL() : "") || initWv.getAttribute("src") || view.activeUrl || GEMINI_APP_URL;
    } catch (e) {
      initUrl = initWv.getAttribute("src") || view.activeUrl || GEMINI_APP_URL;
    }
    initWv._ocReady = !!view.webviewReady;

    const saved = this.loadSavedOmniTabs();
    if (saved && saved.tabs.length > 0) {
      const firstSaved = saved.tabs[0];
      const initHasChat = /\/(?:app|gem\/[^/]+|g\/[^/]+\/c|c)\/[a-zA-Z0-9_-]+/.test(initUrl);
      const savedHasChat = /\/(?:app|gem\/[^/]+|g\/[^/]+\/c|c)\/[a-zA-Z0-9_-]+/.test(firstSaved.url || "");
      const tab1Url = (!initHasChat && savedHasChat) ? firstSaved.url : initUrl;
      if (!initHasChat && savedHasChat && initWv.getAttribute("src") !== firstSaved.url) {
        try { initWv.src = firstSaved.url; } catch (e) {}
      }
      const tab1 = {
        id: firstSaved.id,
        url: tab1Url,
        title: firstSaved.title || this.cleanOmniTabTitle("", tab1Url),
        webview: initWv,
        streaming: false,
        el: null,
        titleEl: null
      };
      ctrl.tabs.push(tab1);
      this.bindOmniTabWebview(ctrl, tab1, initWv);

      for (const st of saved.tabs.slice(1)) {
        ctrl.tabs.push({
          id: st.id,
          url: st.url || GEMINI_APP_URL,
          title: st.title || "新对话",
          webview: null,
          streaming: false,
          el: null,
          titleEl: null
        });
      }
      const targetActive = ctrl.tabs.some((t) => t.id === saved.activeId) ? saved.activeId : tab1.id;
      this.renderOmniTabBar(ctrl);
      this.activateOmniTab(ctrl, targetActive, { skipFocus: true });
    } else {
      const tab1 = {
        id: "tab_" + Date.now().toString(36),
        url: initUrl,
        title: this.cleanOmniTabTitle("", initUrl),
        webview: initWv,
        streaming: false,
        el: null,
        titleEl: null
      };
      ctrl.tabs.push(tab1);
      this.bindOmniTabWebview(ctrl, tab1, initWv);
      this.renderOmniTabBar(ctrl);
      this.activateOmniTab(ctrl, tab1.id, { skipFocus: true });
    }
    return ctrl;
  }

  createOmniTabWebview(ctrl, tab) {
    const ownerDoc = (ctrl && ctrl.hostEl && ctrl.hostEl.ownerDocument) || document;
    const wv = ownerDoc.createElement("webview");
    wv.className = "ai-chat-browser-webview";
    wv.setAttribute("partition", "persist:aibrowser-chat");
    wv.setAttribute("allowpopups", "");
    wv.setAttribute("webpreferences", "contextIsolation=yes");
    if (ctrl.userAgent) {
      wv.setAttribute("useragent", ctrl.userAgent);
    }
    wv._ocReady = false;
    if (typeof ctrl.view._ocSetupExtraWebview === "function") {
      ctrl.view._ocSetupExtraWebview(wv);
    }
    wv.setAttribute("src", tab.url || GEMINI_APP_URL);
    ctrl.hostEl.appendChild(wv);
    this.bindOmniTabWebview(ctrl, tab, wv);
    return wv;
  }

  bindOmniTabWebview(ctrl, tab, wv) {
    if (!wv || wv._ocTabBound) return;
    wv._ocTabBound = true;

    const updateFromWebview = (rawTitle = "", rawUrl = "") => {
      let url = rawUrl || tab.url || GEMINI_APP_URL;
      if (!rawUrl) {
        try {
          const liveUrl = typeof wv.getURL === "function" ? wv.getURL() : "";
          if (liveUrl && /^https?:\/\//i.test(liveUrl)) url = liveUrl;
        } catch (e) {}
      }
      tab.url = url;
      if (ctrl.activeId === tab.id) {
        ctrl.view.activeUrl = url;
      }
      let pageTitle = rawTitle;
      if (!pageTitle && typeof wv.getTitle === "function") {
        try { pageTitle = wv.getTitle() || ""; } catch (e) {}
      }
      const nextTitle = this.cleanOmniTabTitle(pageTitle, url, tab.title);
      if (nextTitle && nextTitle !== tab.title) {
        tab.title = nextTitle;
        if (tab.titleEl) tab.titleEl.textContent = nextTitle;
        if (tab.el) tab.el.title = nextTitle;
      }
      this.saveOmniTabsState(ctrl);
    };

    wv.addEventListener("dom-ready", () => {
      wv._ocReady = true;
      if (ctrl.activeId === tab.id) {
        ctrl.view.webviewReady = true;
        if (typeof ctrl.view.updateNavButtons === "function") ctrl.view.updateNavButtons();
      }
      updateFromWebview();
      this.scheduleOmniSync(600);
    });
    wv.addEventListener("did-navigate", (ev) => {
      updateFromWebview("", ev?.url || "");
      this.scheduleOmniSync(600);
    });
    wv.addEventListener("did-navigate-in-page", (ev) => {
      updateFromWebview("", ev?.url || "");
      this.scheduleOmniSync(600);
    });
    wv.addEventListener("page-title-updated", (ev) => {
      updateFromWebview(ev?.title || "", "");
    });
    this.bindOmniWebviewSyncEvents();
  }

  createOmniTab(ctrl, url = GEMINI_APP_URL, { activate = true, title = "新对话", lazy = false } = {}) {
    if (!ctrl) return null;
    if (ctrl.tabs.length >= 8) {
      new Notice("最多同时打开 8 个对话标签页");
      return null;
    }
    const tab = {
      id: "tab_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
      url: url || GEMINI_APP_URL,
      title: title || "新对话",
      webview: null,
      streaming: false,
      el: null,
      titleEl: null
    };
    ctrl.tabs.push(tab);
    if (!lazy) {
      tab.webview = this.createOmniTabWebview(ctrl, tab);
      if (!activate) tab.webview.classList.add("is-oc-tab-hidden");
    }
    this.renderOmniTabBar(ctrl);
    this.saveOmniTabsState(ctrl);
    if (activate) {
      this.activateOmniTab(ctrl, tab.id);
    }
    return tab;
  }

  activateOmniTab(ctrl, tabId, { skipFocus = false } = {}) {
    if (!ctrl || !ctrl.tabs.length) return;
    const tab = ctrl.tabs.find((t) => t.id === tabId) || ctrl.tabs[0];
    if (!tab) return;
    if (!tab.webview) {
      tab.webview = this.createOmniTabWebview(ctrl, tab);
    }
    ctrl.activeId = tab.id;
    for (const t of ctrl.tabs) {
      if (t.webview) {
        t.webview.classList.toggle("is-oc-tab-hidden", t.id !== tab.id);
      }
      if (t.el) {
        t.el.classList.toggle("is-active", t.id === tab.id);
      }
    }
    ctrl.view.webview = tab.webview;
    ctrl.view.webviewReady = !!tab.webview._ocReady;
    ctrl.view.activeUrl = tab.url || GEMINI_APP_URL;
    if (typeof ctrl.view.updateNavButtons === "function") {
      try { ctrl.view.updateNavButtons(); } catch (e) {}
    }
    if (typeof ctrl.view._ocApplyZoom === "function") {
      try { ctrl.view._ocApplyZoom(); } catch (e) {}
    }
    if (typeof ctrl.view.applyWebviewTheme === "function") {
      try { ctrl.view.applyWebviewTheme(tab.webview); } catch (e) {}
    }
    if (typeof ctrl.view._ocApplyTypography === "function") {
      try { ctrl.view._ocApplyTypography(tab.webview); } catch (e) {}
    }
    if (!skipFocus && typeof tab.webview.focus === "function") {
      try { tab.webview.focus(); } catch (e) {}
    }
    if (tab.el && typeof tab.el.scrollIntoView === "function") {
      tab.el.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    this.saveOmniTabsState(ctrl);
    void this.updateOmniSuggestPositions();
    this.scheduleOmniSync(600);
  }

  closeOmniTab(ctrl, tabId) {
    if (!ctrl || !ctrl.tabs.length) return;
    const idx = ctrl.tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const tab = ctrl.tabs[idx];
    if (ctrl.tabs.length <= 1) {
      if (tab.webview) this.clearAiNoteStreamingForWebview(tab.webview);
      tab.url = GEMINI_APP_URL;
      tab.title = "新对话";
      tab.streaming = false;
      if (tab.webview) {
        try { tab.webview.src = GEMINI_APP_URL; } catch (e) {}
      }
      if (tab.titleEl) tab.titleEl.textContent = "新对话";
      if (tab.el) {
        tab.el.title = "新对话";
        tab.el.classList.remove("is-streaming");
      }
      this.saveOmniTabsState(ctrl);
      return;
    }
    if (tab.webview) {
      this.clearAiNoteStreamingForWebview(tab.webview);
      try { tab.webview.remove(); } catch (e) {}
      tab.webview = null;
    }
    ctrl.tabs.splice(idx, 1);
    const wasActive = ctrl.activeId === tabId;
    this.renderOmniTabBar(ctrl);
    if (wasActive) {
      const nextTab = ctrl.tabs[Math.min(idx, ctrl.tabs.length - 1)] || ctrl.tabs[0];
      if (nextTab) this.activateOmniTab(ctrl, nextTab.id);
    } else {
      this.saveOmniTabsState(ctrl);
    }
  }

  openOmniTabContextMenu(ctrl, tab, ev) {
    const menu = new Menu();
    menu.addItem((item) => {
      item.setTitle("新建 Gemini 标签页").setIcon("plus").onClick(() => {
        this.createOmniTab(ctrl, GEMINI_APP_URL, { activate: true, title: "新对话" });
      });
    });
    menu.addItem((item) => {
      item.setTitle("新建 ChatGPT 标签页").setIcon("message-square").onClick(() => {
        this.createOmniTab(ctrl, CHATGPT_APP_URL, { activate: true, title: "ChatGPT" });
      });
    });
    menu.addItem((item) => {
      item.setTitle("复制当前标签页").setIcon("copy").onClick(() => {
        this.createOmniTab(ctrl, tab.url || GEMINI_APP_URL, { activate: true, title: tab.title || "新对话" });
      });
    });
    menu.addItem((item) => {
      item.setTitle("重新加载").setIcon("refresh-cw").onClick(() => {
        if (!tab.webview) {
          this.activateOmniTab(ctrl, tab.id);
          return;
        }
        try {
          if (typeof tab.webview.reload === "function") tab.webview.reload();
          else tab.webview.src = tab.url || GEMINI_APP_URL;
        } catch (e) {}
      });
    });
    menu.addItem((item) => {
      item.setTitle("复制对话链接").setIcon("link").onClick(async () => {
        await writeSystemClipboard(tab.url || GEMINI_APP_URL);
        new Notice("已复制对话链接");
      });
    });
    menu.addSeparator();
    menu.addItem((item) => {
      item.setTitle("关闭标签页").setIcon("x").onClick(() => {
        this.closeOmniTab(ctrl, tab.id);
      });
    });
    if (ctrl.tabs.length > 1) {
      menu.addItem((item) => {
        item.setTitle("关闭其他标签页").setIcon("x-circle").onClick(() => {
          const others = ctrl.tabs.filter((t) => t.id !== tab.id);
          for (const ot of others) {
            if (ot.webview) {
              try { ot.webview.remove(); } catch (e) {}
              ot.webview = null;
            }
          }
          ctrl.tabs.splice(0, ctrl.tabs.length, tab);
          this.renderOmniTabBar(ctrl);
          this.activateOmniTab(ctrl, tab.id);
        });
      });
    }
    menu.showAtMouseEvent(ev);
  }

  renderOmniTabBar(ctrl) {
    if (!ctrl || !ctrl.tabsScroll) return;
    const ownerDoc = ctrl.tabsScroll.ownerDocument || document;
    ctrl.tabsScroll.querySelectorAll(".ag-oc-tab").forEach((el) => el.remove());
    for (const tab of ctrl.tabs) {
      const tabEl = ownerDoc.createElement("div");
      tabEl.className = "ag-oc-tab";
      if (tab.id === ctrl.activeId) tabEl.classList.add("is-active");
      if (tab.streaming) tabEl.classList.add("is-streaming");
      tabEl.title = tab.title || "新对话";

      const dotEl = ownerDoc.createElement("span");
      dotEl.className = "ag-oc-tab-dot";

      const titleEl = ownerDoc.createElement("span");
      titleEl.className = "ag-oc-tab-title";
      titleEl.textContent = tab.title || "新对话";

      const closeBtn = ownerDoc.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "ag-oc-tab-close";
      closeBtn.setAttribute("aria-label", "关闭标签页");
      closeBtn.title = "关闭标签页";
      closeBtn.textContent = "×";
      closeBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.closeOmniTab(ctrl, tab.id);
      });

      tabEl.addEventListener("click", (ev) => {
        if (ev.target === closeBtn) return;
        this.activateOmniTab(ctrl, tab.id);
      });
      tabEl.addEventListener("auxclick", (ev) => {
        if (ev.button === 1) {
          ev.preventDefault();
          ev.stopPropagation();
          this.closeOmniTab(ctrl, tab.id);
        }
      });
      tabEl.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.openOmniTabContextMenu(ctrl, tab, ev);
      });

      tabEl.appendChild(dotEl);
      tabEl.appendChild(titleEl);
      tabEl.appendChild(closeBtn);
      tab.el = tabEl;
      tab.titleEl = titleEl;
      ctrl.tabsScroll.insertBefore(tabEl, ctrl.addBtn);
    }
  }

  setOmniTabStreaming(view, wv, isStreaming) {
    if (!view || !Array.isArray(view._ocTabs) || !wv) return;
    const tab = view._ocTabs.find((t) => t.webview === wv);
    if (!tab) return;
    const next = !!isStreaming;
    if (tab.streaming === next) return;
    tab.streaming = next;
    if (tab.el) tab.el.classList.toggle("is-streaming", next);
    this.syncOmniGlobalStreamingIndicators();
  }

  syncOmniGlobalStreamingIndicators() {
    try {
      const leaves = this.getOmniChatLeaves();
      let anyStreaming = this.aiNotesStreamingByWv.size > 0;
      for (const leaf of leaves) {
        const view = leaf?.view;
        const leafStreaming = Boolean(
          Array.isArray(view?._ocTabs) && view._ocTabs.some((t) => t && t.streaming)
        );
        if (leafStreaming) anyStreaming = true;
        const popEl = (view?.containerEl || leaf?.containerEl)?.closest?.(".hover-popover.hover-editor");
        if (popEl) {
          if (leafStreaming) popEl.setAttribute("data-ag-oc-streaming", "1");
          else popEl.removeAttribute("data-ag-oc-streaming");
        }
      }
      document
        .querySelectorAll('.oc-right-sidebar-shortcut, .workspace-tab-header[data-type="aibrowser-chat-view"], .oc-header-toggle-btn')
        .forEach((el) => {
          if (anyStreaming) el.setAttribute("data-ag-oc-streaming", "1");
          else el.removeAttribute("data-ag-oc-streaming");
        });
    } catch (_e) {}
  }

  updateOmniTabTitleFromSync(view, wv, title, url) {
    if (!view || !Array.isArray(view._ocTabs) || !wv) return;
    const tab = view._ocTabs.find((t) => t.webview === wv);
    if (!tab) return;
    const clean = this.cleanOmniTabTitle(title, url || tab.url, tab.title);
    if (clean && clean !== tab.title && !/^对话\s+[a-zA-Z0-9_-]{6}$/.test(clean)) {
      tab.title = clean;
      if (tab.titleEl) tab.titleEl.textContent = clean;
      if (tab.el) tab.el.title = clean;
      for (const ctrl of this.omniTabControllers.values()) {
        if (ctrl.view === view) {
          this.saveOmniTabsState(ctrl);
          break;
        }
      }
    }
  }

  getPrimaryOmniTabController(preferredDoc = null) {
    const targetDoc = preferredDoc || this.getActiveDoc();
    const leaves = this.getOmniChatLeaves();
    if (targetDoc && targetDoc !== document) {
      for (const leaf of leaves) {
        const host = leaf?.view?.containerEl?.querySelector?.(".ai-chat-app") || leaf?.view?.contentEl;
        if (host && host.ownerDocument === targetDoc && this.omniTabControllers.has(host)) {
          return this.omniTabControllers.get(host);
        }
      }
    }
    for (const leaf of leaves) {
      const host = leaf?.view?.containerEl?.querySelector?.(".ai-chat-app") || leaf?.view?.contentEl;
      if (host && this.omniTabControllers.has(host)) {
        return this.omniTabControllers.get(host);
      }
    }
    return null;
  }

  openNewOmniTab(url = GEMINI_APP_URL) {
    const ctrl = this.getPrimaryOmniTabController();
    if (!ctrl) {
      new Notice("请先打开右侧 OmniChat 面板");
      return;
    }
    this.createOmniTab(ctrl, url, { activate: true, title: "新对话" });
  }

  closeActiveOmniTab() {
    const ctrl = this.getPrimaryOmniTabController();
    if (!ctrl || !ctrl.activeId) return;
    this.closeOmniTab(ctrl, ctrl.activeId);
  }

  hideAllOmniSuggestCards() {
    for (const entry of this.omniSuggestCards.values()) {
      entry.card.classList.remove("is-visible");
    }
  }

  makeOmniSelectionKey(fileName, selObj) {
    if (!selObj) return "";
    const text = String(selObj.text || "").trim();
    const displayText = String(selObj.formattedText || text).trim();
    return `${fileName || ""}::${selObj.line ?? "x"}::${selObj.endLine ?? "x"}::${displayText.slice(0, 80)}::${displayText.length}`;
  }

  dismissCurrentOmniSelection(selObj = null) {
    const file = this.app.workspace.getActiveFile();
    const fileName = (selObj && selObj.fileName) || (file ? file.basename : "当前笔记");
    const keys = new Set();
    if (selObj) {
      if (selObj.key) keys.add(selObj.key);
      const k1 = this.makeOmniSelectionKey(fileName, selObj);
      if (k1) keys.add(k1);
    }
    if (this.lastOmniSelection && this.lastOmniSelection.key) {
      keys.add(this.lastOmniSelection.key);
    }
    const liveSel = this.getSelectedTextAndCursorLine();
    if (liveSel && liveSel.text) {
      const kLive = this.makeOmniSelectionKey(fileName, liveSel);
      if (kLive) keys.add(kLive);
    }
    this.dismissedOmniKeys = keys;
    if (selObj && selObj.key) this.dismissedOmniKey = selObj.key;
    else if (keys.size > 0) this.dismissedOmniKey = Array.from(keys)[0];
    this.hideAllOmniSuggestCards();
  }

  async updateOmniSuggestPositions() {
    if (this._updatingOmniPos || !this.omniSuggestCards || this.omniSuggestCards.size === 0) return;
    const visibleEntries = Array.from(this.omniSuggestCards.entries()).filter(([host, entry]) => host.isConnected && entry.card.classList.contains("is-visible"));
    if (visibleEntries.length === 0) return;

    this._updatingOmniPos = true;
    const measureJS = "(function(){try{var s=['input-area-v2','fieldset.input-area','.input-area-container','rich-textarea','form[data-type=\"unified-composer\"]','#thread-bottom-container form','#prompt-textarea'];var bt=null;for(var i=0;i<s.length;i++){var e=document.querySelector(s[i]);if(!e)continue;var r=e.getBoundingClientRect();if(r.width>40&&r.height>20&&r.bottom>0){bt=(bt===null)?r.top:Math.min(bt,r.top);}}if(bt===null)return null;return {gap:Math.max(0,window.innerHeight-bt),vh:window.innerHeight||0};}catch(e){return null;}})()";
    try {
      for (const [host, entry] of visibleEntries) {
        const hostRect = host.getBoundingClientRect();
        if (!hostRect || hostRect.height <= 0) continue;
        const cardHeight = entry.card.offsetHeight || 110;
        const maxBottom = Math.max(12, Math.round(hostRect.height - cardHeight - 44));
        let desiredBottom = 108;
        const wv = entry.leaf?.view?.webview;
        if (wv && typeof wv.executeJavaScript === "function") {
          try {
            const res = await wv.executeJavaScript(measureJS);
            if (res && typeof res.gap === "number") {
              const wvRect = wv.getBoundingClientRect();
              const scale = (res.vh > 0 && wvRect && wvRect.height > 0) ? (wvRect.height / res.vh) : 1;
              const wvBottomOffset = (wvRect && wvRect.height > 0) ? Math.max(0, hostRect.bottom - wvRect.bottom) : 0;
              desiredBottom = Math.round(wvBottomOffset + res.gap * scale + 10);
            }
          } catch (_e) {}
        }
        const clamped = Math.max(12, Math.min(maxBottom, desiredBottom));
        entry.card.style.setProperty("--ag-omni-bottom", `${clamped}px`);
      }
    } finally {
      this._updatingOmniPos = false;
    }
  }

  isAnyOmniHostVisible() {
    if (!this.omniSuggestCards || this.omniSuggestCards.size === 0) return false;
    for (const [host] of this.omniSuggestCards.entries()) {
      if (!host || !host.isConnected) continue;
      if (host.closest(".popover.hover-editor")) {
        const pop = host.closest(".popover.hover-editor");
        if (pop && pop.style.display !== "none" && !pop.classList.contains("is-minimized")) return true;
        continue;
      }
      const popSb = host.closest(".wc-popout-sidebar");
      if (popSb) {
        if (!popSb.classList.contains("is-open")) continue;
        const pane = host.closest(".wc-popout-sb-pane");
        if (pane && !pane.classList.contains("is-active")) continue;
        const rect = host.getBoundingClientRect();
        if (rect.width > 10 && rect.height > 10) return true;
        continue;
      }
      const rightSplit = host.closest(".workspace-split.mod-right-split, .workspace-split.mod-secondary-split");
      if (rightSplit) {
        if (rightSplit.classList.contains("is-sidedock-collapsed")) continue;
        const ownerDoc = host.ownerDocument || document;
        const autoHidden = !ownerDoc.body.classList.contains("is-mobile") && !ownerDoc.body.classList.contains("disable-autohide-right-sidebar");
        if (autoHidden && !rightSplit.classList.contains("is-autohide-open") && !rightSplit.matches(":hover") && !rightSplit.matches(":focus-within")) continue;
      }
      const rect = host.getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) return true;
    }
    return false;
  }

  refreshOmniSuggest() {
    const curDoc = this.getActiveDoc();
    const activeEl = curDoc.activeElement;
    const isInsideOmni = !!(activeEl && activeEl.nodeType === 1 && activeEl.closest(".ai-chat-view, .ag-omni-suggest-card"));
    const isHoveringCard = this.omniSuggestCards
      ? Array.from(this.omniSuggestCards.values()).some((e) => e.card.matches(":hover"))
      : false;

    const selObj = this.getSelectedTextAndCursorLine();
    const text = (selObj && selObj.text ? String(selObj.text) : "").trim();
    const displayText = (selObj && selObj.formattedText ? String(selObj.formattedText) : text).trim();

    if (text.length >= 2) {
      const file = this.getCurrentMarkdownFile(curDoc) || this.app.workspace.getActiveFile();
      const fileName = file ? file.basename : "当前笔记";
      const breadcrumb = (file ? this.getHeadingBreadcrumb(file, selObj.line) : "") || selObj.domBreadcrumb || "";
      const locTag = this.formatLineRangeTag(selObj.line, selObj.endLine, !!selObj.isTable);
      const key = this.makeOmniSelectionKey(fileName, selObj);
      this.lastOmniSelection = {
        text,
        formattedText: selObj.formattedText || text,
        line: selObj.line,
        endLine: selObj.endLine,
        domBreadcrumb: selObj.domBreadcrumb || "",
        isTable: !!selObj.isTable,
        source: selObj.source || "",
        fileName,
        breadcrumb,
        key
      };

      if (!this.omniSuggestCards || this.omniSuggestCards.size === 0 || !this.isAnyOmniHostVisible()) {
        this.hideAllOmniSuggestCards();
        return;
      }

      if (key === this.dismissedOmniKey || (this.dismissedOmniKeys && this.dismissedOmniKeys.has(key))) {
        this.hideAllOmniSuggestCards();
        return;
      }

      const compactPreview = displayText.replace(/\s+/g, " ").trim();
      const charCount = text.replace(/\s+/g, " ").trim().length;
      const shortTitle = fileName.length > 14 ? fileName.slice(0, 14) + "…" : fileName;
      const metaText = locTag
        ? `已选中 · 《${shortTitle}》· ${locTag} · ${charCount} 字`
        : `已选中 · 《${shortTitle}》· ${charCount} 字`;
      const fullTitle = (breadcrumb ? `${fileName} > ${breadcrumb}` : fileName) + (locTag ? `（${locTag}）` : "");

      for (const entry of this.omniSuggestCards.values()) {
        const entryDoc = entry.card?.ownerDocument;
        if (entryDoc && curDoc && entryDoc !== curDoc) {
          entry.card.classList.remove("is-visible");
          continue;
        }
        entry.metaEl.textContent = metaText;
        entry.metaEl.title = fullTitle;
        entry.previewEl.textContent = `「${compactPreview}」`;
        entry.card.classList.add("is-visible");
      }
      void this.updateOmniSuggestPositions();
      return;
    }

    if (isHoveringCard || isInsideOmni) return;
    if (!(activeEl && activeEl.nodeType === 1 && activeEl.closest(".mirb-gem-popover, .mirb-fused-gem-wrap, .mobile-ink-md-source-selection-toolbar, .mirb-selection-toolbar, .menu"))) {
      this.lastOmniSelection = null;
    }
    this.hideAllOmniSuggestCards();
  }

  async triggerOmniAction(leaf, autoSubmit, suffix) {
    const liveSel = this.getSelectedTextAndCursorLine();
    const captured = (liveSel && liveSel.text) ? liveSel : this.lastOmniSelection;
    if (!captured || !captured.text) {
      new Notice("请先在笔记里选中一段文字");
      return;
    }
    this.dismissCurrentOmniSelection(captured);
    await this.sendToOmniChat({ leaf, autoSubmit, suffix, captured });
  }

  getOmniChatTabsList() {
    const ctrl = this.getPrimaryOmniTabController();
    if (!ctrl || !Array.isArray(ctrl.tabs)) return [];
    return ctrl.tabs.map((tab) => {
      const url = String(tab.url || "");
      const service = /(?:^|\.|\/\/)(?:chatgpt\.com|chat\.openai\.com)/i.test(url) ? "chatgpt" : "gemini";
      return {
        id: tab.id,
        title: tab.title || (service === "chatgpt" ? "ChatGPT" : "新对话"),
        url,
        service,
        active: tab.id === ctrl.activeId,
        streaming: !!tab.streaming,
        loaded: !!tab.webview,
        leaf: ctrl.leaf
      };
    });
  }

  async ensureOmniChatOpen(preferredLeaf = null) {
    const omniPlugin = this.app?.plugins?.plugins?.["aibrowser-chat"];
    const hoverPlugin = this.app?.plugins?.plugins?.["obsidian-hover-editor"];
    const rightSplit = this.app.workspace.rightSplit;

    const getHoverEl = (leaf) => {
      const container = leaf?.view?.containerEl || leaf?.containerEl;
      return container?.closest?.(".hover-popover.hover-editor") || container?.closest?.(".hover-editor") || null;
    };

    const isHoverVisible = (leaf) => {
      const popEl = getHoverEl(leaf);
      return Boolean(popEl && popEl.style.display !== "none" && !popEl.classList.contains("is-minimized"));
    };

    const isSidebarLeaf = (leaf) => {
      if (!leaf || getHoverEl(leaf)) return false;
      return typeof leaf.getRoot === "function" && leaf.getRoot() === rightSplit;
    };

    const activateHoverPopover = (leaf) => {
      const popEl = getHoverEl(leaf);
      if (!popEl) return false;
      const popObj = Array.isArray(hoverPlugin?.activePopovers)
        ? hoverPlugin.activePopovers.find((p) => p && p.hoverEl === popEl)
        : null;
      if (popEl.style.display === "none") {
        popEl.style.display = "";
      }
      if (popEl.classList.contains("is-minimized")) {
        if (popObj && typeof popObj.toggleMinimized === "function") {
          try { popObj.toggleMinimized(); } catch (_) {}
        } else {
          popEl.classList.remove("is-minimized");
        }
      }
      if (popObj && typeof popObj.activate === "function") {
        try { popObj.activate(); } catch (_) {}
      }
      try { this.app.workspace.setActiveLeaf(leaf, { focus: true }); } catch (_) {}
      try { omniPlugin?._ocSyncHeaderButtons?.(); } catch (_) {}
      return true;
    };

    const isPopoutSidebarLeaf = (leaf) => {
      if (!leaf || getHoverEl(leaf)) return false;
      const el = leaf?.view?.containerEl || leaf?.containerEl;
      return Boolean(el && el.closest?.(".wc-popout-sidebar"));
    };

    const revealSidebarLeaf = (leaf) => {
      if (!leaf) return;
      if (isPopoutSidebarLeaf(leaf)) {
        const el = leaf?.view?.containerEl || leaf?.containerEl;
        const popWin = el?.ownerDocument?.defaultView || null;
        const wcPlugin = this.app?.plugins?.plugins?.["workspace-chrome"];
        if (popWin && wcPlugin && typeof wcPlugin.openRightSidebarForWindow === "function") {
          try { wcPlugin.openRightSidebarForWindow(popWin, "aibrowser-chat-view"); } catch (_) {}
        }
        try { omniPlugin?._ocSyncHeaderButtons?.(); } catch (_) {}
        return;
      }
      if (rightSplit?.collapsed && isSidebarLeaf(leaf)) {
        try { rightSplit.expand(); } catch (_) {}
      }
      try { this.app.workspace.revealLeaf(leaf); } catch (_) {}
      if (isSidebarLeaf(leaf)) {
        const wcPlugin = this.app?.plugins?.plugins?.["workspace-chrome"];
        if (wcPlugin && typeof wcPlugin.openRightSidebar === "function") {
          try { wcPlugin.openRightSidebar({ lockMs: 1800 }); } catch (_) {}
        }
      }
      try { this.app.workspace.setActiveLeaf(leaf, { focus: true }); } catch (_) {}
      try { omniPlugin?._ocSyncHeaderButtons?.(); } catch (_) {}
    };

    const getActiveWebviewForLeaf = (leaf) => {
      const view = leaf?.view;
      if (!view) return null;
      const host = view.containerEl?.querySelector?.(".ai-chat-app") || view.contentEl;
      const ctrl = (host && this.omniTabControllers.get(host)) || null;
      const activeTab = ctrl?.tabs?.find((t) => t.id === ctrl.activeId);
      return activeTab?.webview || view.webview || null;
    };

    // P0: Explicit preferred leaf (e.g. chosen from dropdown)
    if (preferredLeaf) {
      if (getHoverEl(preferredLeaf)) {
        activateHoverPopover(preferredLeaf);
      } else {
        revealSidebarLeaf(preferredLeaf);
      }
      this.syncOmniSuggestDocks();
      return preferredLeaf;
    }

    const leaves = this.getOmniChatLeaves();

    // P0.5: If currently inside a Popout Window with workspace-chrome sidebars, route to that window's OmniChat
    const curDoc = this.getActiveDoc();
    if (curDoc && curDoc !== document) {
      const popWin = curDoc.defaultView || null;
      const wcPlugin = this.app?.plugins?.plugins?.["workspace-chrome"];
      if (popWin && wcPlugin && typeof wcPlugin.openRightSidebarForWindow === "function") {
        let popLeaf = leaves.find((l) => isPopoutSidebarLeaf(l) && (l?.view?.containerEl || l?.containerEl)?.ownerDocument === curDoc) || null;
        if (!popLeaf) {
          popLeaf = wcPlugin.openRightSidebarForWindow(popWin, "aibrowser-chat-view");
          const deadline = Date.now() + 3000;
          while (Date.now() < deadline && (!popLeaf || !getActiveWebviewForLeaf(popLeaf))) {
            await new Promise((r) => setTimeout(r, 120));
            popLeaf = this.getOmniChatLeaves().find((l) => isPopoutSidebarLeaf(l) && (l?.view?.containerEl || l?.containerEl)?.ownerDocument === curDoc) || popLeaf;
          }
        } else {
          revealSidebarLeaf(popLeaf);
        }
        if (popLeaf) {
          this.syncOmniSuggestDocks();
          const wv = getActiveWebviewForLeaf(popLeaf);
          if (wv) await this.waitForWebviewInputReady(wv, 10000);
          return popLeaf;
        }
      }
    }

    // P1: If user manually opened a Hover Editor OmniChat and it is visibly open, use it
    const visibleHoverLeaf = leaves.find((l) => isHoverVisible(l)) || null;
    if (visibleHoverLeaf) {
      activateHoverPopover(visibleHoverLeaf);
      this.syncOmniSuggestDocks();
      return visibleHoverLeaf;
    }

    // P2: If a Sidebar OmniChat leaf already exists in rightSplit, reveal & use it (never auto-pop Hover)
    const sidebarLeaf = leaves.find((l) => isSidebarLeaf(l)) || null;
    if (sidebarLeaf) {
      revealSidebarLeaf(sidebarLeaf);
      this.syncOmniSuggestDocks();
      return sidebarLeaf;
    }

    // P3: Nothing visibly open (0 leaves, or only hidden/minimized Hover) -> default to Sidebar OmniChat
    let targetLeaf = null;
    if (omniPlugin) {
      try {
        if (leaves.length > 0 && typeof omniPlugin.toggleView === "function") {
          await omniPlugin.toggleView();
        } else if (typeof omniPlugin.activateView === "function") {
          await omniPlugin.activateView();
        }
      } catch (e) {
        console.error("[ask-gemini] open sidebar OmniChat error:", e);
      }
      const deadline = Date.now() + 3500;
      while (Date.now() < deadline) {
        const curLeaves = this.getOmniChatLeaves();
        targetLeaf = curLeaves.find((l) => isSidebarLeaf(l)) || curLeaves[0] || null;
        if (targetLeaf && getActiveWebviewForLeaf(targetLeaf)) break;
        await new Promise((r) => setTimeout(r, 150));
      }
      if (targetLeaf) {
        revealSidebarLeaf(targetLeaf);
        const wv = getActiveWebviewForLeaf(targetLeaf);
        if (wv) {
          await this.waitForWebviewInputReady(wv, 12000);
        }
        revealSidebarLeaf(targetLeaf);
      }
      this.syncOmniSuggestDocks();
    }
    return targetLeaf;
  }

  async sendToOmniChat({ leaf = null, tabId = null, openNewService = null, autoSubmit = false, suffix = "", captured = null } = {}) {
    const liveSel = this.getSelectedTextAndCursorLine();
    const selObj = (captured && captured.text)
      ? captured
      : ((liveSel && liveSel.text) ? liveSel : this.lastOmniSelection);
    const text = (selObj && selObj.text ? String(selObj.text) : "").trim();
    const line = selObj ? selObj.line : null;
    if (!text) {
      new Notice("请先在笔记里选中一段文字");
      return;
    }

    const targetLeaf = await this.ensureOmniChatOpen(leaf);
    const view = targetLeaf?.view;
    if (!view) {
      new Notice("请先打开 OmniChat 面板");
      return;
    }

    this.dismissCurrentOmniSelection(selObj);
    const payload = this.buildPayload(text, line, suffix, selObj);

    const host = view.containerEl?.querySelector?.(".ai-chat-app") || view.contentEl;
    const ctrl = (host && this.omniTabControllers.get(host)) || this.getPrimaryOmniTabController();
    const activeTabObj = ctrl?.tabs?.find((t) => t.id === ctrl.activeId);
    let targetWv = activeTabObj?.webview || view.webview;
    let needWaitReady = false;

    if (openNewService && ctrl && typeof this.createOmniTab === "function") {
      const isGpt = openNewService === "chatgpt";
      const created = this.createOmniTab(ctrl, isGpt ? CHATGPT_APP_URL : GEMINI_APP_URL, {
        activate: true,
        title: isGpt ? "ChatGPT" : "新对话"
      });
      targetWv = created?.webview || view.webview;
      needWaitReady = true;
    } else if (tabId && ctrl && typeof this.activateOmniTab === "function") {
      const tabObj = ctrl.tabs?.find((t) => t.id === tabId);
      const wasLazy = !!(tabObj && !tabObj.webview);
      this.activateOmniTab(ctrl, tabId);
      targetWv = tabObj?.webview || view.webview;
      needWaitReady = wasLazy;
    }

    if (needWaitReady && targetWv) {
      await this.waitForWebviewInputReady(targetWv, 12000);
    }

    if (view.currentMode === "agent" && view.agentChat && typeof view.agentChat.injectContext === "function") {
      view.agentChat.injectContext(payload);
      return;
    }

    if (targetWv && typeof targetWv.executeJavaScript === "function") {
      try {
        if (typeof targetWv.focus === "function") {
          try { targetWv.focus(); } catch (_) {}
        }
        const js = this.buildChromeInjectJS(toBase64Utf8(payload), autoSubmit, false);
        const res = await targetWv.executeJavaScript(js);
        if (res === "JS_OK") {
          if (typeof targetWv.focus === "function") targetWv.focus();
          return;
        }
      } catch (e) {
        console.error("[ask-gemini] OmniChat webview inject error:", e);
      }
    }

    if (typeof view.injectText === "function") {
      view.injectText(payload);
    } else {
      await writeSystemClipboard(payload);
      new Notice("已复制到剪贴板，请按 Cmd+V 粘贴到 OmniChat");
    }
  }

  writeImageToClipboard(pngDataUrl) {
    return writeSystemImageClipboard(pngDataUrl);
  }

  buildWebviewAttachImageJS(pngDataUrl, filename = "pdf-crop.png", promptB64 = "", autoSubmit = false) {
    const safeUrl = JSON.stringify(String(pngDataUrl || ""));
    const safeName = JSON.stringify(String(filename || "pdf-crop.png"));
    const safePromptB64 = JSON.stringify(String(promptB64 || ""));
    const submitFlag = autoSubmit ? "true" : "false";
    return `(async () => {
      try {
        const dataUrl = ${safeUrl};
        const comma = dataUrl.indexOf(",");
        if (comma === -1) return "BAD_DATA_URL";
        const b64Img = dataUrl.slice(comma + 1);
        const binImg = atob(b64Img);
        const bytesImg = new Uint8Array(binImg.length);
        for (let i = 0; i < binImg.length; i++) bytesImg[i] = binImg.charCodeAt(i);
        const file = new File([bytesImg], ${safeName}, { type: "image/png" });
        const dt = new DataTransfer();
        dt.items.add(file);

        const INPUT_SEL = 'rich-textarea div.ql-editor[contenteditable="true"], rich-textarea [contenteditable="true"], div.ql-editor[contenteditable="true"], #prompt-textarea[contenteditable="true"], #prompt-textarea, [role="textbox"][contenteditable="true"], textarea';
        const findEl = () => document.querySelector(INPUT_SEL);
        const el = findEl();
        if (el) {
          try { el.click(); el.focus(); } catch (_e) {}
        }

        const countImgPreviews = () => {
          return document.querySelectorAll(
            'img[src^="blob:"], img[src^="data:image"], .file-preview, [data-testid*="attachment"], [data-test-id*="image-preview"], .uploader-file-preview, mat-chip, .image-preview'
          ).length;
        };
        const beforeCount = countImgPreviews();
        let method = "";

        if (el) {
          try {
            const ev = new ClipboardEvent("paste", {
              clipboardData: dt,
              bubbles: true,
              cancelable: true
            });
            el.dispatchEvent(ev);
            await new Promise((r) => setTimeout(r, 180));
            if (ev.defaultPrevented || countImgPreviews() > beforeCount) {
              method = "paste";
            }
          } catch (_e) {}
        }

        if (!method) {
          const inputs = Array.from(document.querySelectorAll('input[type="file"]'));
          const scoreInput = (inp) => {
            const acc = (inp.getAttribute("accept") || "").toLowerCase();
            if (acc.includes("image") || acc.includes("png")) return 4;
            if (!acc || acc.includes("*")) return 3;
            return 0;
          };
          inputs.sort((a, b) => scoreInput(b) - scoreInput(a));
          const targetInput = inputs.find((inp) => scoreInput(inp) > 0);
          if (targetInput) {
            try {
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "files")?.set;
              if (setter) setter.call(targetInput, dt.files);
              else targetInput.files = dt.files;
              targetInput.dispatchEvent(new Event("input", { bubbles: true }));
              targetInput.dispatchEvent(new Event("change", { bubbles: true }));
              await new Promise((r) => setTimeout(r, 200));
              method = "file";
            } catch (_e) {}
          }
        }

        if (!method && el) {
          try {
            const dropTarget = el.closest('form, .input-area, .text-input-field, rich-textarea') || el;
            for (const type of ["dragenter", "dragover", "drop"]) {
              dropTarget.dispatchEvent(new DragEvent(type, {
                bubbles: true,
                cancelable: true,
                dataTransfer: dt
              }));
            }
            await new Promise((r) => setTimeout(r, 220));
            if (countImgPreviews() > beforeCount) {
              method = "drop";
            }
          } catch (_e) {}
        }

        if (!method) return "NO_ATTACH";

        const pB64 = ${safePromptB64};
        if (pB64) {
          const bin = atob(pB64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const prompt = new TextDecoder("utf-8").decode(bytes);
          if (prompt && prompt.trim()) {
            const target = findEl() || el;
            if (target) {
              target.focus();
              if (target.tagName === "TEXTAREA") {
                target.value = (target.value ? target.value + "\\n" : "") + prompt;
                target.dispatchEvent(new Event("input", { bubbles: true }));
              } else {
                const beforeLen = (target.innerText || "").trim().length;
                try {
                  const range = document.createRange();
                  range.selectNodeContents(target);
                  range.collapse(false);
                  const sel = window.getSelection();
                  sel.removeAllRanges();
                  sel.addRange(range);
                  if (beforeLen > 0) document.execCommand("insertText", false, "\\n");
                  document.execCommand("insertText", false, prompt);
                } catch (_e) {}
                if ((target.innerText || "").trim().length <= beforeLen) {
                  const p = document.createElement("p");
                  p.textContent = prompt;
                  target.appendChild(p);
                  target.classList.remove("ql-blank");
                  target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: prompt }));
                }
              }
            }
          }
        }

        if (${submitFlag}) {
          let tries = 0;
          const timer = setInterval(() => {
            tries++;
            const btn = document.querySelector('button.send-button:not([disabled]), button[data-testid="send-button"]:not([disabled]), button[aria-label*="发送"]:not([disabled]), button[aria-label*="Send"]:not([disabled]), button[data-mat-icon-name="send"]');
            if (btn && !btn.disabled && btn.getAttribute("aria-disabled") !== "true") {
              clearInterval(timer);
              btn.click();
            } else if (tries >= 12) {
              clearInterval(timer);
            }
          }, 350);
        }

        return "IMG_OK:" + method;
      } catch (err) {
        return "IMG_ERR:" + (err && err.message ? err.message : String(err));
      }
    })()`;
  }

  async sendImageToOmniChat({
    pngDataUrl,
    filename = "pdf-crop.png",
    prompt = "",
    leaf = null,
    tabId = null,
    openNewService = null,
    autoSubmit = false
  } = {}) {
    if (!pngDataUrl || !String(pngDataUrl).startsWith("data:image/")) {
      new Notice("截图数据为空");
      return false;
    }

    const targetLeaf = await this.ensureOmniChatOpen(leaf);
    const view = targetLeaf?.view;
    if (!view) {
      writeSystemImageClipboard(pngDataUrl);
      new Notice("未找到 OmniChat 面板，已复制截图到剪贴板");
      return false;
    }

    const host = view.containerEl?.querySelector?.(".ai-chat-app") || view.contentEl;
    const ctrl = (host && this.omniTabControllers.get(host)) || this.getPrimaryOmniTabController();
    const activeTabObj = ctrl?.tabs?.find((t) => t.id === ctrl.activeId);
    let targetWv = activeTabObj?.webview || view.webview;
    let needWaitReady = false;

    if (openNewService && ctrl && typeof this.createOmniTab === "function") {
      const isGpt = openNewService === "chatgpt";
      const created = this.createOmniTab(ctrl, isGpt ? CHATGPT_APP_URL : GEMINI_APP_URL, {
        activate: true,
        title: isGpt ? "ChatGPT" : "新对话"
      });
      targetWv = created?.webview || view.webview;
      needWaitReady = true;
    } else if (tabId && ctrl && typeof this.activateOmniTab === "function") {
      const tabObj = ctrl.tabs?.find((t) => t.id === tabId);
      const wasLazy = !!(tabObj && !tabObj.webview);
      this.activateOmniTab(ctrl, tabId);
      targetWv = tabObj?.webview || view.webview;
      needWaitReady = wasLazy;
    }

    if (needWaitReady && targetWv) {
      await this.waitForWebviewInputReady(targetWv, 12000);
    }

    if (view.currentMode === "agent" && view.agentChat && typeof view.agentChat.injectContext === "function") {
      writeSystemImageClipboard(pngDataUrl);
      if (prompt) view.agentChat.injectContext(prompt);
      new Notice("Agent 模式暂不支持直传图片，已复制截图到剪贴板（可 Cmd+V 粘贴）");
      return false;
    }

    if (targetWv && typeof targetWv.executeJavaScript === "function") {
      try {
        const promptB64 = prompt ? toBase64Utf8(prompt) : "";
        const js = this.buildWebviewAttachImageJS(pngDataUrl, filename, promptB64, autoSubmit);
        const res = await targetWv.executeJavaScript(js);
        if (typeof res === "string" && res.startsWith("IMG_OK:")) {
          if (typeof targetWv.focus === "function") targetWv.focus();
          new Notice(prompt ? "已将截图与说明填入 OmniChat" : "已将截图填入 OmniChat");
          return true;
        }
        console.warn("[ask-gemini] OmniChat attach image returned:", res);
      } catch (e) {
        console.error("[ask-gemini] OmniChat attach image error:", e);
      }
    }

    writeSystemImageClipboard(pngDataUrl);
    if (prompt && targetWv && typeof targetWv.executeJavaScript === "function") {
      try {
        await targetWv.executeJavaScript(this.buildChromeInjectJS(toBase64Utf8(prompt), false, false));
      } catch (_e) {}
    }
    new Notice("当前页面未接受自动插图，已复制截图到剪贴板，请在输入框按 Cmd+V 粘贴", 5000);
    return false;
  }

  rememberActiveMarkdownFile(fileOrLeaf = null) {
    let file = null;
    if (fileOrLeaf && typeof fileOrLeaf.extension === "string") {
      file = fileOrLeaf;
    } else if (fileOrLeaf && fileOrLeaf.view && fileOrLeaf.view.file && typeof fileOrLeaf.view.file.extension === "string") {
      file = fileOrLeaf.view.file;
    }
    if (file && file.extension === "md") {
      this.lastActiveMdFile = file;
    }
  }

  getCurrentMarkdownFile(preferredDoc = null) {
    if (preferredDoc && preferredDoc !== document) {
      const popMdLeaves = this.app.workspace.getLeavesOfType("markdown") || [];
      for (const lf of popMdLeaves) {
        const v = lf?.view;
        if (v?.file && v.file.extension === "md" && v.containerEl?.ownerDocument === preferredDoc && v.containerEl.offsetParent !== null) {
          return v.file;
        }
      }
      for (const lf of popMdLeaves) {
        const v = lf?.view;
        if (v?.file && v.file.extension === "md" && v.containerEl?.ownerDocument === preferredDoc) {
          return v.file;
        }
      }
    }
    const active = this.app.workspace.getActiveFile();
    if (active && active.extension === "md") {
      this.lastActiveMdFile = active;
      return active;
    }
    if (this.lastActiveMdFile && this.lastActiveMdFile.path) {
      const existing = this.app.vault.getAbstractFileByPath(this.lastActiveMdFile.path);
      if (existing && existing.extension === "md") {
        return existing;
      }
    }
    const mdLeaves = this.app.workspace.getLeavesOfType("markdown") || [];
    for (const lf of mdLeaves) {
      const f = lf?.view?.file;
      if (f && f.extension === "md") {
        this.lastActiveMdFile = f;
        return f;
      }
    }
    return null;
  }

  stripYamlFrontmatter(md) {
    return String(md || "").replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
  }

  buildFullMarkdownContext(file, rawText, { stripFrontmatter = true, cleanStyleHtml = true } = {}) {
    let body = String(rawText || "");
    if (stripFrontmatter) {
      body = this.stripYamlFrontmatter(body);
    }
    if (cleanStyleHtml && typeof this.stripInlineStyleHtml === "function") {
      body = this.stripInlineStyleHtml(body);
    }
    body = body.trim();
    const title = file?.basename || "当前笔记";
    const payload = `以下是笔记《${title}》的完整 Markdown 内容：\n\n${body}\n\n---\n`;
    return { body, payload, charCount: body.length };
  }

  buildWebviewAttachFileJS(filename, contentB64) {
    const safeName = JSON.stringify(String(filename || "note.md"));
    const safeB64 = JSON.stringify(String(contentB64 || ""));
    return `(() => {
      try {
        const b64 = ${safeB64};
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const file = new File([bytes], ${safeName}, { type: "text/markdown;charset=utf-8" });
        const dt = new DataTransfer();
        dt.items.add(file);

        const inputs = Array.from(document.querySelectorAll('input[type="file"]'));
        const scoreInput = (inp) => {
          const acc = (inp.getAttribute("accept") || "").toLowerCase();
          if (!acc || acc.includes("*") || acc.includes(".md") || acc.includes("text")) return 3;
          if (acc.includes("image") && !acc.includes("pdf") && !acc.includes("text")) return 0;
          return 1;
        };
        inputs.sort((a, b) => scoreInput(b) - scoreInput(a));
        const targetInput = inputs.find((inp) => scoreInput(inp) > 0);
        if (targetInput) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "files")?.set;
          if (setter) setter.call(targetInput, dt.files);
          else targetInput.files = dt.files;
          targetInput.dispatchEvent(new Event("input", { bubbles: true }));
          targetInput.dispatchEvent(new Event("change", { bubbles: true }));
          return "ATTACH_OK";
        }
        return "NO_FILE_INPUT";
      } catch (e) {
        return "ATTACH_ERR:" + (e && e.message ? e.message : String(e));
      }
    })()`;
  }

  async waitForWebviewInputReady(wv, timeoutMs = 12000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (wv && typeof wv.executeJavaScript === "function") {
        try {
          const ready = await wv.executeJavaScript(
            `Boolean(document.readyState !== "loading" && document.querySelector('#prompt-textarea, rich-textarea [contenteditable="true"], [role="textbox"][contenteditable="true"], textarea'))`
          );
          if (ready) return true;
        } catch (_) {}
      }
      await new Promise((r) => setTimeout(r, 350));
    }
    return false;
  }

  async sendFullNoteToOmniChat({
    leaf = null,
    stripFrontmatter = true,
    cleanStyleHtml = true,
    attachAsFile = false,
    openNewChatGPT = false,
    autoSubmit = false
  } = {}) {
    const targetLeaf = leaf || this.getOmniChatLeaves()[0];
    const targetDoc = targetLeaf?.view?.containerEl?.ownerDocument || this.getActiveDoc();
    const file = this.getCurrentMarkdownFile(targetDoc);
    if (!file) {
      new Notice("未找到当前打开的 Markdown 笔记");
      return;
    }

    const view = targetLeaf?.view;
    if (!view) {
      new Notice("请先打开 OmniChat 面板");
      return;
    }

    let rawText = "";
    try {
      rawText = await this.app.vault.read(file);
    } catch (e) {
      console.error("[ask-gemini] read full note error:", e);
      new Notice("读取当前笔记失败");
      return;
    }

    const { body, payload, charCount } = this.buildFullMarkdownContext(file, rawText, {
      stripFrontmatter,
      cleanStyleHtml
    });
    if (!body) {
      new Notice(`《${file.basename}》正文为空`);
      return;
    }

    const hostForWv = view.containerEl?.querySelector?.(".ai-chat-app") || view.contentEl;
    const ctrlForWv = (hostForWv && this.omniTabControllers.get(hostForWv)) || this.getPrimaryOmniTabController();
    const activeTabObj = ctrlForWv?.tabs?.find((t) => t.id === ctrlForWv.activeId);
    let targetWv = activeTabObj?.webview || view.webview;
    if (openNewChatGPT) {
      const ctrl = ctrlForWv;
      if (ctrl && typeof this.createOmniTab === "function") {
        this.createOmniTab(ctrl, CHATGPT_APP_URL, { activate: true, title: "ChatGPT" });
        const activeTab = ctrl.tabs?.find((t) => t.id === ctrl.activeId);
        targetWv = activeTab?.webview || view.webview;
        new Notice(`正在新建 ChatGPT 标签页并填入《${file.basename}》…`);
        await this.waitForWebviewInputReady(targetWv, 12000);
      }
    }

    if (view.currentMode === "agent" && view.agentChat && typeof view.agentChat.injectContext === "function") {
      view.agentChat.injectContext(payload);
      new Notice(`已将整篇《${file.basename}》加入上下文（${charCount} 字）`);
      return;
    }

    let attachFallbackNote = "";
    if (attachAsFile && targetWv && typeof targetWv.executeJavaScript === "function") {
      try {
        const attachRes = await targetWv.executeJavaScript(
          this.buildWebviewAttachFileJS(file.name, toBase64Utf8(body))
        );
        if (attachRes === "ATTACH_OK") {
          if (typeof targetWv.focus === "function") targetWv.focus();
          new Notice(`已作为 .md 附件添加《${file.name}》（${charCount} 字）`);
          return;
        }
        attachFallbackNote = "（当前页面未找到附件控件，已改为填入输入框）";
      } catch (e) {
        console.error("[ask-gemini] OmniChat attach file error:", e);
        attachFallbackNote = "（附件添加失败，已改为填入输入框）";
      }
    }

    if (targetWv && typeof targetWv.executeJavaScript === "function") {
      try {
        const js = this.buildChromeInjectJS(toBase64Utf8(payload), autoSubmit, false);
        const res = await targetWv.executeJavaScript(js);
        if (res === "JS_OK") {
          if (typeof targetWv.focus === "function") targetWv.focus();
          new Notice(`已将整篇《${file.basename}》加入输入框（${charCount} 字）${attachFallbackNote}`);
          return;
        }
      } catch (e) {
        console.error("[ask-gemini] OmniChat full-note inject error:", e);
      }
    }

    if (typeof view.injectText === "function") {
      view.injectText(payload);
      new Notice(`已将整篇《${file.basename}》加入输入框（${charCount} 字）${attachFallbackNote}`);
    } else {
      await writeSystemClipboard(payload);
      new Notice(`已复制整篇《${file.basename}》（${charCount} 字）到剪贴板，请按 Cmd+V 粘贴`);
    }
  }

  scheduleOmniSync(delayMs = 550) {
    if (!this.settings.omniAutoSaveEnabled) return;
    if (this.omniSyncDebounceTimer !== null) {
      window.clearTimeout(this.omniSyncDebounceTimer);
    }
    this.omniSyncDebounceTimer = window.setTimeout(() => {
      this.omniSyncDebounceTimer = null;
      void this.syncOmniChatHistory({ manual: false });
    }, delayMs);
  }

  buildOmniWebviewWatcherJS() {
    return `(function(){
      if (window.__agOcWatcherVer === 2) return "already";
      window.__agOcWatcherVer = 2;
      window.__agOcWatcherInstalled = true;
      if (window.__agOcWatcherObs && typeof window.__agOcWatcherObs.disconnect === "function") {
        try { window.__agOcWatcherObs.disconnect(); } catch (_e) {}
        window.__agOcWatcherObs = null;
      }
      function isStreamingNow() {
        var host = String(location.hostname || "").toLowerCase();
        if (/chatgpt\\.com|chat\\.openai\\.com/.test(host)) {
          var stopNodes = document.querySelectorAll('button[data-testid="stop-button"], [data-testid="stop-button"], .result-streaming');
          for (var i = 0; i < stopNodes.length; i++) {
            var r = stopNodes[i].getBoundingClientRect();
            if (r.width > 2 && r.height > 2) return true;
          }
          return false;
        }
        var gemStops = document.querySelectorAll('.stop-icon, button.stop, mat-icon[fonticon="stop"], .blue-circle.stop-icon, response-container[aria-busy="true"], model-response[aria-busy="true"]');
        for (var gs = 0; gs < gemStops.length; gs++) {
          var gr = gemStops[gs].getBoundingClientRect();
          if (gr.width > 2 && gr.height > 2) return true;
        }
        var btns = document.querySelectorAll('button[aria-label]');
        for (var j = 0; j < btns.length; j++) {
          var aria = String(btns[j].getAttribute('aria-label') || '');
          if (/(^|[^a-z])stop([^a-z]|$)/i.test(aria) || aria.indexOf('停止') !== -1 || aria.indexOf('中止') !== -1) {
            var br = btns[j].getBoundingClientRect();
            if (br.width > 2 && br.height > 2) return true;
          }
        }
        return false;
      }
      var lastStreaming = false;
      var dirtySeq = 0;
      var checkTimer = 0;
      var dirtyTimer = 0;
      function emit(msg) { try { console.debug("__AG_OC_EVT__:" + msg); } catch(_e) {} }
      function check() {
        checkTimer = 0;
        var st = isStreamingNow();
        if (st !== lastStreaming) {
          lastStreaming = st;
          emit("streaming:" + (st ? "1" : "0"));
          if (!st) {
            if (dirtyTimer) clearTimeout(dirtyTimer);
            dirtyTimer = setTimeout(function(){ dirtyTimer = 0; emit("dirty:" + (++dirtySeq)); }, 800);
          }
          return;
        }
        if (!st) {
          if (dirtyTimer) clearTimeout(dirtyTimer);
          dirtyTimer = setTimeout(function(){ dirtyTimer = 0; emit("dirty:" + (++dirtySeq)); }, 1500);
        }
      }
      var target = document.body || document.documentElement;
      if (target && typeof MutationObserver !== "undefined") {
        var obs = new MutationObserver(function() {
          if (checkTimer) return;
          checkTimer = setTimeout(check, 350);
        });
        obs.observe(target, { childList: true, subtree: true, characterData: true });
        window.__agOcWatcherObs = obs;
      }
      return "installed";
    })()`;
  }

  injectOmniWatcherIntoWebview(wv) {
    if (!wv || typeof wv.executeJavaScript !== "function") return;
    try {
      const js = this.buildOmniWebviewWatcherJS();
      void Promise.resolve(wv.executeJavaScript(js)).catch(() => {});
    } catch (_e) {}
  }

  bindOmniWebviewSyncEvents() {
    const leaves = this.getOmniChatLeaves();
    for (const leaf of leaves) {
      const view = leaf?.view;
      const webviews = this.getAllOmniViewWebviews(view);
      for (const wv of webviews) {
        if (!wv || typeof wv.addEventListener !== "function") continue;
        if (!this.omniBoundWebviews.has(wv)) {
          this.omniBoundWebviews.add(wv);
          const trigger = () => {
            this.injectOmniWatcherIntoWebview(wv);
            this.scheduleOmniSync(600);
          };
          wv.addEventListener("did-navigate-in-page", trigger);
          wv.addEventListener("did-navigate", trigger);
          wv.addEventListener("dom-ready", trigger);
          wv.addEventListener("console-message", (ev) => {
            const msg = typeof ev?.message === "string" ? ev.message : "";
            if (!msg.startsWith("__AG_OC_EVT__:")) return;
            const payload = msg.slice("__AG_OC_EVT__:".length);
            if (payload === "streaming:1") {
              this.setOmniTabStreaming(view, wv, true);
              this.setAiNoteStreamingForWebview(wv, { service: /chatgpt/i.test(wv.src || "") ? "chatgpt" : "gemini" });
            } else if (payload === "streaming:0") {
              this.setOmniTabStreaming(view, wv, false);
              this.clearAiNoteStreamingForWebview(wv);
              this.scheduleOmniSync(600);
            } else if (payload.startsWith("dirty:")) {
              if (this.settings.omniAutoSaveEnabled) this.scheduleOmniSync(800);
            }
          });
        }
        if (wv._ocReady || view?.webviewReady) {
          this.injectOmniWatcherIntoWebview(wv);
        }
      }
    }
  }

  setupOmniChatAutoSave() {
    if (this.omniAutoSaveInterval !== null) {
      window.clearInterval(this.omniAutoSaveInterval);
      this.omniAutoSaveInterval = null;
    }
    this._autoSaveIpcCount = this._autoSaveIpcCount || 0;
    this.bindOmniWebviewSyncEvents();
    this.registerEvent(this.app.workspace.on("layout-change", () => this.bindOmniWebviewSyncEvents()));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => {
      this.bindOmniWebviewSyncEvents();
      this.scheduleOmniSync(500);
    }));
    // Pure event-driven auto-save via webview MutationObserver console-message push (0 idle IPC).
    this.omniAutoSaveInterval = null;
  }

  renderOcCardBlock(source, el) {
    let data = null;
    try {
      data = JSON.parse(String(source || "").trim());
    } catch (_e) {
      const pre = el.createEl("pre", { cls: "ag-oc-card-fallback" });
      pre.setText(String(source || "").trim());
      return;
    }
    const blocks = data && Array.isArray(data.blocks) ? data.blocks : [];
    if (!blocks.length) {
      const pre = el.createEl("pre", { cls: "ag-oc-card-fallback" });
      pre.setText(String(source || "").trim());
      return;
    }

    const card = el.createDiv({ cls: "ag-oc-card" });
    if (data.title) {
      card.createDiv({ cls: "ag-oc-card-heading", text: String(data.title) });
    }
    for (const blk of blocks) {
      if (!blk || typeof blk !== "object") continue;
      if (blk.type === "heading" && blk.text) {
        card.createDiv({ cls: "ag-oc-card-heading", text: String(blk.text) });
      } else if (blk.type === "note" && blk.text) {
        card.createDiv({ cls: "ag-oc-card-note", text: String(blk.text) });
      } else if (blk.type === "text" && blk.text) {
        card.createDiv({ cls: "ag-oc-card-text", text: String(blk.text) });
      } else if (blk.type === "grid" && Array.isArray(blk.items) && blk.items.length) {
        const cols = Math.max(2, Math.min(6, Number(blk.cols) || blk.items.length));
        const grid = card.createDiv({ cls: "ag-oc-card-grid" });
        grid.style.setProperty("--ag-oc-cols", String(cols));
        for (const it of blk.items) {
          if (!it || typeof it !== "object") continue;
          const tile = grid.createDiv({ cls: "ag-oc-card-tile" });
          if (it.title !== undefined && String(it.title).trim()) {
            tile.createDiv({ cls: "ag-oc-card-tile-title", text: String(it.title).trim() });
          }
          if (it.sub !== undefined && String(it.sub).trim()) {
            tile.createDiv({ cls: "ag-oc-card-tile-sub", text: String(it.sub).trim() });
          }
        }
      } else if (blk.type === "steps" && Array.isArray(blk.items) && blk.items.length) {
        const list = card.createDiv({ cls: "ag-oc-card-steps" });
        blk.items.forEach((it, idx) => {
          if (!it || typeof it !== "object") return;
          const row = list.createDiv({ cls: "ag-oc-card-step" });
          row.createDiv({ cls: "ag-oc-card-step-num", text: String(it.num !== undefined ? it.num : idx + 1) });
          const content = row.createDiv({ cls: "ag-oc-card-step-content" });
          if (it.title) content.createDiv({ cls: "ag-oc-card-step-title", text: String(it.title) });
          if (it.body) content.createDiv({ cls: "ag-oc-card-step-body", text: String(it.body) });
        });
      } else if (blk.type === "bullets" && Array.isArray(blk.items) && blk.items.length) {
        const ul = card.createEl("ul", { cls: "ag-oc-card-bullets" });
        for (const it of blk.items) {
          if (it !== undefined && String(it).trim()) ul.createEl("li", { text: String(it).trim() });
        }
      }
    }
  }

  buildOmniExtractConversationJS(forceFull = false) {
    function omniExtractConversationInPage(FORCE_FULL) {
      try {
        const host = String(location.hostname || "").toLowerCase();
        const isGemini = /gemini\.google\.com$/i.test(host);
        const isChatGPT = /(^|\.)(chatgpt\.com|chat\.openai\.com)$/i.test(host);
        if (!isGemini && !isChatGPT) {
          return { ok: false, skip: "not_supported" };
        }
        const service = isChatGPT ? "chatgpt" : "gemini";
        function isRealChatId(id, rawUrl) {
          if (!id || !/^[A-Za-z0-9_-]{4,128}$/.test(id)) return false;
          // 拦截 ChatGPT 刚发送前 ~1s 的本地占位 URL（如 /c/local-chatgpt%3A<uuid>）
          if (/^(?:local|temp|draft|new)(?:[-_]|$)/i.test(id)) return false;
          if (rawUrl && /\/c\/(?:local|temp|draft|new)[-_:%]/i.test(rawUrl)) return false;
          return true;
        }
        function getChatId() {
          const p = location.pathname || "";
          if (isChatGPT) {
            const m = p.match(/\/c\/([A-Za-z0-9_-]+)(?=$|\/|\?|#)/) || p.match(/\/(?:chat|share|s)\/([A-Za-z0-9_-]+)(?=$|\/|\?|#)/);
            if (m && isRealChatId(m[1], p)) return m[1];
            try {
              const sp = new URLSearchParams(location.search || "");
              const qid = sp.get("conversationId") || sp.get("chatId") || sp.get("c");
              if (qid && isRealChatId(qid, "")) return qid;
            } catch (_e) {}
            const canon = document.querySelector('link[rel="canonical"]');
            const chref = canon ? String(canon.getAttribute("href") || "") : "";
            const cm = chref.match(/\/c\/([A-Za-z0-9_-]+)(?=$|\/|\?|#)/);
            if (cm && isRealChatId(cm[1], chref)) return cm[1];
            const navCur = document.querySelector('nav a[aria-current="page"][href*="/c/"], aside a[aria-current="page"][href*="/c/"]');
            const nhref = navCur ? String(navCur.getAttribute("href") || "") : "";
            const nm = nhref.match(/\/c\/([A-Za-z0-9_-]+)(?=$|\/|\?|#)/);
            if (nm && isRealChatId(nm[1], nhref)) return nm[1];
            return "";
          }
          const m = p.match(/\/(?:app|gem\/[^/]+)\/([A-Za-z0-9_-]+)/);
          return (m && isRealChatId(m[1], p)) ? m[1] : "";
        }
        const chatId = getChatId();

        const viewportCollapsed =
          (window.innerWidth || 0) < 10 ||
          (window.innerHeight || 0) < 10 ||
          document.visibilityState === 'hidden';

        function isVisibleEl(el) {
          if (!el || !el.isConnected) return false;
          try {
            let cur = el;
            for (let depth = 0; cur && depth < 6; depth++, cur = cur.parentElement) {
              if (cur.hidden || cur.getAttribute?.('aria-hidden') === 'true') return false;
              const cs = getComputedStyle(cur);
              if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
            }
            if (viewportCollapsed) return true;
            const r = el.getBoundingClientRect();
            return r.width > 2 && r.height > 2;
          } catch (_e) {
            return false;
          }
        }

        function isStreaming() {
          if (isChatGPT) {
            const stopNodes = document.querySelectorAll('button[data-testid="stop-button"], [data-testid="stop-button"], .result-streaming');
            for (let i = 0; i < stopNodes.length; i++) {
              if (isVisibleEl(stopNodes[i])) return true;
            }
            const composerBtns = document.querySelectorAll('form button, #thread-bottom-container button');
            for (let i = 0; i < composerBtns.length; i++) {
              const b = composerBtns[i];
              if (!isVisibleEl(b)) continue;
              const aria = String(b.getAttribute('aria-label') || '').trim();
              if (!aria) continue;
              if (/stop\s*(streaming|generating|response)|停止生成|停止响应|停止回答|中止/i.test(aria)) {
                return true;
              }
            }
            return false;
          }
          const gemStop = document.querySelector('.stop-icon, button.stop, mat-icon[fonticon="stop"], .blue-circle.stop-icon, response-container[aria-busy="true"], model-response[aria-busy="true"]');
          if (gemStop && isVisibleEl(gemStop)) return true;
          const buttons = document.querySelectorAll('button');
          for (let i = 0; i < buttons.length; i++) {
            const b = buttons[i];
            const aria = String(b.getAttribute('aria-label') || '');
            if (!aria || !isVisibleEl(b)) continue;
            if (/(^|[^a-z])stop([^a-z]|$)/i.test(aria) || aria.indexOf('停止') !== -1 || aria.indexOf('中止') !== -1) {
              return true;
            }
          }
          return false;
        }
        if (isStreaming()) {
          return {
            ok: false,
            skip: "streaming",
            service: service,
            chatId: chatId || "",
            url: location.href,
            title: document.title || ""
          };
        }
        if (!chatId) return { ok: false, skip: "no_chat_id", debug: { service: service, href: location.href, pathname: location.pathname, title: document.title || "" } };

        function getTex(el) {
          if (!el || !el.querySelector) return '';
          const a = el.querySelector('annotation[encoding="application/x-tex"]');
          if (a && a.textContent) return a.textContent.trim();
          const m = el.getAttribute && (el.getAttribute('data-math') || el.getAttribute('data-tex'));
          return m ? String(m).trim() : '';
        }

        function skipEl(el) {
          if (!el || el.nodeType !== 1) return false;
          const tag = el.tagName;
          if (tag === 'BUTTON') {
            if (el.querySelector && el.querySelector('img[src^="http"], img[src^="blob:"], img[src^="data:image/"]')) return false;
            return true;
          }
          if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'MAT-ICON' || tag === 'SVG' || tag === 'SOURCE-FOOTNOTE' || tag === 'SOURCES-CAROUSEL' || tag === 'RESPONSE-FOOTER' || tag === 'MESSAGE-ACTIONS' || tag === 'CODE-BLOCK-DECORATION' || tag === 'TOOL-DRAWER' || tag === 'THINKING-ICON' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
          const cls = typeof el.className === 'string' ? el.className : '';
          if (/\b(copy-button|response-footer|sources-carousel|source-footnote|message-actions|code-block-decoration|mat-icon|avatar|tooltip|feedback|disclaimer|factuality|thinking|model-thoughts|thoughts|shimmer|loading-indicator|sr-only)\b/i.test(cls)) return true;
          const tid = el.getAttribute ? String(el.getAttribute('data-testid') || '') : '';
          if (tid && /(copy-turn|good-response|bad-response|voice-play|turn-action)/i.test(tid)) return true;
          if (el.getAttribute && el.getAttribute('aria-hidden') === 'true') return true;
          return false;
        }

        function stripAsterisksInLine(line) {
          if (line.indexOf('*') === -1) return line;
          let src = line.replace(/^(\s*)\*(\s+)/, '$1-$2');
          if (src.indexOf('*') === -1) return src;
          const parts = src.split(/(`+[^`]*?`+|\$\$[^$]*?\$\$|\$(?:\\.|[^$\n])+?\$)/g);
          for (let p = 0; p < parts.length; p += 2) {
            let seg = parts[p];
            if (!seg || seg.indexOf('*') === -1) continue;
            seg = seg.replace(/\*{2,}/g, '');
            let prev;
            do {
              prev = seg;
              seg = seg.replace(/\*([^\s*](?:[^*\n]*?[^\s*])?)\*/g, '$1');
            } while (seg !== prev);
            parts[p] = seg;
          }
          return parts.join('');
        }

        function cleanMd(md) {
          const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
          const out = [];
          let inFence = false;
          let inMath = false;
          let blank = 0;
          for (let i = 0; i < lines.length; i++) {
            let line = lines[i];
            if (/^\s*(?:```|~~~)/.test(line)) {
              inFence = !inFence;
              blank = 0;
              out.push(line);
              continue;
            }
            if (inFence) {
              out.push(line);
              continue;
            }
            if (/^\s*\$\$\s*$/.test(line)) {
              inMath = !inMath;
              blank = 0;
              out.push(line);
              continue;
            }
            if (inMath) {
              out.push(line);
              continue;
            }
            line = stripAsterisksInLine(line).replace(/[ \t]+$/, '');
            if (line === '') {
              blank++;
              if (blank <= 1) out.push('');
            } else {
              blank = 0;
              out.push(line);
            }
          }
          while (out.length && out[0] === '') out.shift();
          while (out.length && out[out.length - 1] === '') out.pop();
          return out.join('\n');
        }

        function convertList(list, depth) {
          const ordered = list.tagName === 'OL';
          let idx = parseInt(list.getAttribute('start') || '1', 10) || 1;
          const lines = [];
          const lis = [];
          for (let i = 0; i < list.childNodes.length; i++) {
            const ch = list.childNodes[i];
            if (ch.nodeType === 1 && ch.tagName === 'LI') lis.push(ch);
          }
          for (let j = 0; j < lis.length; j++) {
            const li = lis[j];
            let inline = '';
            const nested = [];
            for (let k = 0; k < li.childNodes.length; k++) {
              const c = li.childNodes[k];
              if (c.nodeType === 1 && (c.tagName === 'UL' || c.tagName === 'OL')) nested.push(c);
              else inline += convert(c);
            }
            const text = inline.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();
            const prefix = ordered ? (idx++) + '. ' : '- ';
            const pad = '  '.repeat(depth);
            lines.push(pad + prefix + text);
            for (let n = 0; n < nested.length; n++) {
              const sub = convertList(nested[n], depth + 1);
              if (sub) lines.push(sub);
            }
          }
          return lines.join('\n');
        }

        function children(node) {
          let s = '';
          for (let i = 0; i < node.childNodes.length; i++) s += convert(node.childNodes[i]);
          return s;
        }

        function parseAlphaFromColor(c) {
          const s = String(c || "").trim().toLowerCase();
          if (!s || s === "transparent") return 0;
          const m = s.match(/rgba?\(([^)]+)\)/);
          if (!m) return 1;
          const parts = m[1].split(/[,/]/).map(function (x) { return parseFloat(x.trim()); });
          if (parts.length >= 4 && !isNaN(parts[3])) return parts[3];
          return 1;
        }

        function hasVisibleBoxBorder(el) {
          try {
            const cs = getComputedStyle(el);
            const bt = parseFloat(cs.borderTopWidth) || 0;
            const bb = parseFloat(cs.borderBottomWidth) || 0;
            const bl = parseFloat(cs.borderLeftWidth) || 0;
            const br = parseFloat(cs.borderRightWidth) || 0;
            if (bt < 0.5 || bb < 0.5 || bl < 0.5 || br < 0.5) return false;
            return parseAlphaFromColor(cs.borderTopColor) > 0.04;
          } catch (_e) {
            return false;
          }
        }

        function isHorizontalCardRow(el) {
          if (!el || el.nodeType !== 1) return false;
          const kids = Array.from(el.children || []).filter(function (c) {
            return c.nodeType === 1 && !skipEl(c) && (c.innerText || c.textContent || "").trim().length > 0;
          });
          if (kids.length < 2 || kids.length > 6) return false;
          try {
            const cs = getComputedStyle(el);
            const disp = cs.display || "";
            if (disp.indexOf("grid") !== -1) {
              const cols = String(cs.gridTemplateColumns || "").trim().split(/\s+/).filter(Boolean);
              if (cols.length >= 2) {
                const r0 = kids[0].getBoundingClientRect();
                const r1 = kids[1].getBoundingClientRect();
                if (r0.width > 16 && r1.width > 16 && Math.abs(r0.top - r1.top) <= 18 && r1.left >= r0.right - 8) {
                  return true;
                }
              }
            }
            if (disp.indexOf("flex") !== -1 && String(cs.flexDirection || "row").indexOf("row") !== -1) {
              let aligned = true;
              const top0 = kids[0].getBoundingClientRect().top;
              for (let i = 1; i < kids.length; i++) {
                const prevR = kids[i - 1].getBoundingClientRect();
                const curR = kids[i].getBoundingClientRect();
                if (curR.width < 20 || Math.abs(curR.top - top0) > 18 || curR.left < prevR.right - 8) {
                  aligned = false;
                  break;
                }
              }
              if (aligned) {
                const boxed = kids.filter(function (k) {
                  if (hasVisibleBoxBorder(k)) return true;
                  try { return parseAlphaFromColor(getComputedStyle(k).backgroundColor) > 0.04; } catch (_e) { return false; }
                }).length;
                if (boxed >= 2) return true;
              }
            }
          } catch (_e) {}
          return false;
        }

        function getCleanLines(el) {
          const raw = String(el.innerText || el.textContent || "");
          return raw.split(/\r?\n/).map(function (s) { return s.replace(/\s+/g, " ").trim(); }).filter(Boolean);
        }

        function extractOcCardData(shell) {
          if (!shell || !isChatGPT || shell.nodeType !== 1) return null;
          if (shell.querySelector("form, textarea, input, pre, table, code-block")) return null;
          const totalText = String(shell.innerText || shell.textContent || "").trim();
          if (!totalText || totalText.length > 1800) return null;

          const blocks = [];
          let hasRichLayout = false;

          function pushHeadingOrText(node) {
            const text = String(node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
            if (!text) return;
            try {
              const cs = getComputedStyle(node);
              const fw = parseInt(cs.fontWeight, 10) || 400;
              const fs = parseFloat(cs.fontSize) || 14;
              const op = parseFloat(cs.opacity);
              if (/^H[1-6]$/.test(node.tagName) || (fw >= 600 && text.length <= 36 && text.indexOf("。") === -1)) {
                blocks.push({ type: "heading", text: text });
                return;
              }
              if (text.length <= 90 && (fs <= 12.6 || (!isNaN(op) && op < 0.85))) {
                blocks.push({ type: "note", text: text });
                return;
              }
            } catch (_e) {}
            blocks.push({ type: "text", text: text });
          }

          function walk(container) {
            const kids = Array.from(container.children || []).filter(function (c) {
              return c.nodeType === 1 && !skipEl(c);
            });
            if (!kids.length) {
              pushHeadingOrText(container);
              return;
            }
            for (let i = 0; i < kids.length; i++) {
              const ch = kids[i];
              const txt = String(ch.innerText || ch.textContent || "").trim();
              if (!txt) continue;

              if (isHorizontalCardRow(ch)) {
                const tileEls = Array.from(ch.children || []).filter(function (c) {
                  return c.nodeType === 1 && !skipEl(c) && String(c.innerText || c.textContent || "").trim().length > 0;
                });
                const items = tileEls.map(function (te) {
                  const lines = getCleanLines(te);
                  return {
                    title: lines[0] || "",
                    sub: lines.slice(1).join(" · "),
                  };
                });
                if (items.length >= 2) {
                  hasRichLayout = true;
                  blocks.push({ type: "grid", cols: Math.min(items.length, 6), items: items });
                  continue;
                }
              }

              if (ch.tagName === "OL") {
                const lis = Array.from(ch.children || []).filter(function (c) { return c.tagName === "LI"; });
                if (lis.length >= 2) {
                  const items = lis.map(function (li, idx) {
                    const lines = getCleanLines(li);
                    let num = String(idx + 1);
                    let title = lines[0] || "";
                    let body = lines.slice(1).join(" ");
                    if (/^\d{1,2}$/.test(title) && lines.length >= 2) {
                      num = title;
                      title = lines[1];
                      body = lines.slice(2).join(" ");
                    }
                    return { num: num, title: title, body: body };
                  });
                  hasRichLayout = true;
                  blocks.push({ type: "steps", items: items });
                  continue;
                }
              }

              if (ch.tagName === "UL") {
                const lis = Array.from(ch.children || []).filter(function (c) { return c.tagName === "LI"; });
                const bullets = lis.map(function (li) { return String(li.innerText || li.textContent || "").replace(/\s+/g, " ").trim(); }).filter(Boolean);
                if (bullets.length) {
                  blocks.push({ type: "bullets", items: bullets });
                  continue;
                }
              }

              // 检测由 div 组成的编号步骤列表（如左侧圆形数字 1/2/3 + 右侧标题与描述）
              const subKids = Array.from(ch.children || []).filter(function (c) {
                return c.nodeType === 1 && !skipEl(c) && String(c.innerText || c.textContent || "").trim().length > 0;
              });
              if (subKids.length >= 2) {
                const stepItems = [];
                let allSteps = true;
                for (let s = 0; s < subKids.length; s++) {
                  const sk = subKids[s];
                  const skLines = getCleanLines(sk);
                  if (skLines.length >= 2 && /^\d{1,2}$/.test(skLines[0])) {
                    stepItems.push({ num: skLines[0], title: skLines[1], body: skLines.slice(2).join(" ") });
                  } else {
                    allSteps = false;
                    break;
                  }
                }
                if (allSteps && stepItems.length >= 2) {
                  hasRichLayout = true;
                  blocks.push({ type: "steps", items: stepItems });
                  continue;
                }
              }

              if (subKids.length > 0 && (ch.tagName === "DIV" || ch.tagName === "SECTION" || ch.tagName === "ARTICLE")) {
                walk(ch);
              } else {
                pushHeadingOrText(ch);
              }
            }
          }

          walk(shell);
          if (!hasRichLayout || !blocks.length) return null;
          return { blocks: blocks };
        }

        function maybeConvertChatGPTCard(node) {
          if (!isChatGPT || !node || node.nodeType !== 1) return "";
          if (node.tagName !== "DIV" && node.tagName !== "SECTION") return "";
          const cls = typeof node.className === "string" ? node.className : "";
          if (/\b(markdown|prose|katex|katex-display)\b/.test(cls)) return "";
          if (node.closest && node.closest("pre, code-block, table")) return "";
          let radius = 0;
          try { radius = parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0; } catch (_e) {}
          const isBorderedCard = hasVisibleBoxBorder(node) && radius >= 6;
          const isBareGrid = isHorizontalCardRow(node);
          if (!isBorderedCard && !isBareGrid) return "";
          const cardData = extractOcCardData(node);
          if (!cardData) return "";
          return "\n\n```oc-card\n" + JSON.stringify(cardData, null, 2) + "\n```\n\n";
        }

        if (!window.__ocImgTokenBySrc) window.__ocImgTokenBySrc = Object.create(null);
        if (!window.__ocImgMetaByToken) window.__ocImgMetaByToken = Object.create(null);

        function hashShort(str) {
          let h1 = 0x811c9dc5;
          for (let i = 0; i < str.length; i++) {
            h1 ^= str.charCodeAt(i);
            h1 = Math.imul(h1, 0x01000193);
          }
          return (h1 >>> 0).toString(16).padStart(8, '0');
        }

        function emitOmniImg(imgEl) {
          if (!imgEl || imgEl.nodeType !== 1) return '';
          const src = String(imgEl.getAttribute('src') || imgEl.currentSrc || '').trim();
          const alt = String(imgEl.getAttribute('alt') || '').replace(/^\s*,\s*/, '').trim();
          if (!src) return alt;
          if (/^https?:/i.test(src)) return '\n\n![' + alt + '](' + src + ')\n\n';
          if (/^(?:blob:|data:image\/)/i.test(src)) {
            let rectW = 0, rectH = 0;
            try {
              const r = imgEl.getBoundingClientRect();
              rectW = r ? r.width : 0;
              rectH = r ? r.height : 0;
            } catch (_e) {}
            const natW = imgEl.naturalWidth || 0;
            const natH = imgEl.naturalHeight || 0;
            const isLarge = natW >= 120 || rectW >= 120 || natH >= 80 || rectH >= 80;
            if (!isLarge) return '';
            let token = window.__ocImgTokenBySrc[src];
            if (!token) {
              token = 'img_' + hashShort(src + '|' + src.length);
              window.__ocImgTokenBySrc[src] = token;
            }
            window.__ocImgMetaByToken[token] = { token: token, src: src, alt: alt || 'AI 生成图片' };
            return '\n\n![' + (alt || 'AI 生成图片') + '](oc-img://' + token + ')\n\n';
          }
          return alt;
        }

        function convert(node) {
          if (!node) return '';
          if (node.nodeType === 3) {
            return String(node.nodeValue || '').replace(/\u00a0/g, ' ').replace(/[ \t\r\n]+/g, ' ');
          }
          if (node.nodeType !== 1) return '';
          const tag = node.tagName;
          const cls = typeof node.className === 'string' ? node.className : '';
          if (tag === 'SPAN' || tag === 'DIV' || tag === 'MATH') {
            if (/\bkatex-display\b|\bmath-block\b/.test(cls)) {
              const texB = getTex(node);
              if (texB) return '\n\n$$\n' + texB + '\n$$\n\n';
            }
            if (/\bkatex\b|\bmath-inline\b/.test(cls)) {
              const texI = getTex(node);
              if (texI) return '$' + texI + '$';
            }
            if (tag === 'MATH') {
              const texM = getTex(node);
              if (texM) return '$' + texM + '$';
            }
          }
          if (tag === 'CODE-BLOCK') {
            const scope = node.shadowRoot || node;
            const pre = scope.querySelector ? scope.querySelector('pre') : null;
            const codeEl = pre ? (pre.querySelector('code') || pre) : (scope.querySelector ? scope.querySelector('code') : null);
            const code = codeEl ? (codeEl.innerText || codeEl.textContent || '') : (node.innerText || node.textContent || '');
            const langEl = scope.querySelector ? scope.querySelector('.code-block-decoration span') : null;
            let lang = langEl ? String(langEl.textContent || '').trim() : '';
            if (!/^[A-Za-z0-9_+#.-]{1,20}$/.test(lang)) lang = '';
            if (!lang && codeEl) {
              const cm = String(codeEl.className || '').match(/language-([A-Za-z0-9_+#.-]+)/);
              if (cm) lang = cm[1];
            }
            return '\n\n```' + lang + '\n' + code.replace(/\n+$/, '') + '\n```\n\n';
          }
          if (skipEl(node)) return '';
          if (tag === 'BUTTON') {
            const imgs = node.querySelectorAll('img');
            let outImg = '';
            for (let im = 0; im < imgs.length; im++) {
              outImg += emitOmniImg(imgs[im]);
            }
            return outImg;
          }
          if (tag === 'BR') return '\n';
          if (tag === 'HR') return '\n\n---\n\n';
          if (tag === 'PRE') {
            const pCodeEl = node.querySelector('code') || node;
            const pCode = pCodeEl.innerText || pCodeEl.textContent || '';
            let pLang = '';
            const pm = String(pCodeEl.className || '').match(/language-([A-Za-z0-9_+#.-]+)/);
            if (pm) pLang = pm[1];
            return '\n\n```' + pLang + '\n' + pCode.replace(/\n+$/, '') + '\n```\n\n';
          }
          if (tag === 'H1' || tag === 'H2' || tag === 'H3' || tag === 'H4' || tag === 'H5' || tag === 'H6') {
            const lvl = parseInt(tag.charAt(1), 10);
            const htext = children(node).replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();
            if (!htext) return '';
            return '\n\n' + '#'.repeat(lvl) + ' ' + htext + '\n\n';
          }
          if (tag === 'P') {
            const innerP = children(node).trim();
            return innerP ? '\n\n' + innerP + '\n\n' : '';
          }
          if (tag === 'UL' || tag === 'OL') return '\n' + convertList(node, 0) + '\n';
          if (tag === 'BLOCKQUOTE') {
            const innerQ = children(node).trim();
            if (!innerQ) return '';
            return '\n\n' + innerQ.split('\n').map(function (l) { return '> ' + l; }).join('\n') + '\n\n';
          }
          if (tag === 'TABLE') {
            const trs = node.querySelectorAll('tr');
            const rows = [];
            for (let r = 0; r < trs.length; r++) {
              const tr = trs[r];
              const cells = [];
              for (let ci = 0; ci < tr.children.length; ci++) {
                const cell = tr.children[ci];
                if (cell.tagName !== 'TH' && cell.tagName !== 'TD') continue;
                const ctext = children(cell).replace(/\n+/g, ' ').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
                cells.push(ctext);
              }
              if (!cells.length) continue;
              rows.push('| ' + cells.join(' | ') + ' |');
              if (rows.length === 1) rows.push('| ' + cells.map(function () { return '---'; }).join(' | ') + ' |');
            }
            return rows.length ? '\n\n' + rows.join('\n') + '\n\n' : '';
          }
          if (tag === 'A') {
            const href = node.getAttribute('href') || '';
            const atext = children(node).trim();
            if (!href || href.indexOf('javascript:') === 0) return atext;
            if (!atext || atext === href) return href;
            return '[' + atext + '](' + href + ')';
          }
          if (tag === 'IMG') {
            return emitOmniImg(node);
          }
          if (tag === 'STRONG' || tag === 'B') {
            return children(node);
          }
          if (tag === 'EM' || tag === 'I') {
            return children(node);
          }
          if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') {
            const dtext = children(node).trim();
            return dtext ? '~~' + dtext + '~~' : '';
          }
          if (tag === 'CODE') {
            const t = node.textContent || '';
            if (!t) return '';
            let ticks = '`';
            while (t.indexOf(ticks) !== -1) ticks += '`';
            return ticks + t.replace(/\n/g, ' ') + ticks;
          }
          if (tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE' || tag === 'MESSAGE-CONTENT' || tag === 'QUERY-TEXT-LINE') {
            const cardMd = maybeConvertChatGPTCard(node);
            if (cardMd) return cardMd;
            const divInner = children(node);
            if (!divInner) return '';
            return '\n' + divInner + '\n';
          }
          return children(node);
        }

        if (!window.__ocNodeMdCache) window.__ocNodeMdCache = new WeakMap();
        if (!window.__ocChatTapes) window.__ocChatTapes = Object.create(null);
        if (!window.__ocLastExtractedSig) window.__ocLastExtractedSig = Object.create(null);

        function quickNodeSig(n) {
          const t = n ? (n.textContent || '') : '';
          let imgSig = '';
          if (n && n.querySelectorAll) {
            const imgs = n.querySelectorAll('img[src]');
            if (imgs.length) {
              const f = String(imgs[0].getAttribute('src') || '');
              const l = String(imgs[imgs.length - 1].getAttribute('src') || '');
              imgSig = '|img:' + imgs.length + ':' + f.slice(-16) + ':' + l.slice(-16);
            }
          }
          return t.length + ':' + t.slice(0, 32) + ':' + t.slice(-32) + imgSig;
        }

        function isChatGPTChromeNode(el) {
          if (!el || el.nodeType !== 1) return true;
          if (el.closest && el.closest('form, #thread-bottom-container, header, nav, aside, [data-testid="composer"]')) return true;
          return false;
        }

        function queryMessageNodes() {
          if (isChatGPT) {
            const primary = document.querySelectorAll('[data-message-author-role="user"], [data-message-author-role="assistant"]');
            if (primary && primary.length) return primary;
            const byTurn = document.querySelectorAll('[data-turn="user"], [data-turn="assistant"]');
            if (byTurn && byTurn.length) return byTurn;
            const byTestId = document.querySelectorAll('[data-testid^="conversation-turn"]');
            if (byTestId && byTestId.length) return byTestId;
            const byMsgId = document.querySelectorAll('[data-message-id]');
            if (byMsgId && byMsgId.length) return byMsgId;
            const mainEl = document.querySelector('main, [role="main"]') || document.body;
            if (mainEl) {
              const articles = Array.from(mainEl.querySelectorAll('article')).filter(function (el) { return !isChatGPTChromeNode(el); });
              if (articles.length) return articles;
              const turnDivs = Array.from(mainEl.querySelectorAll('[data-testid*="turn"], [data-testid*="message"]')).filter(function (el) {
                if (isChatGPTChromeNode(el)) return false;
                const tid = String(el.getAttribute('data-testid') || '');
                if (/copy|good|bad|voice|action|send|stop|composer|input/i.test(tid)) return false;
                return (el.innerText || el.textContent || '').trim().length > 0;
              });
              if (turnDivs.length) return turnDivs;
              const rawHeads = Array.from(mainEl.querySelectorAll('h1, h2, h3, h4, h5, h6, [class*="sr-only"]')).filter(function (el) {
                if (isChatGPTChromeNode(el)) return false;
                const t = String(el.textContent || '').replace(/\s+/g, ' ').trim();
                return /^(you said|chatgpt said|你说|你說|chatgpt\s*说|chatgpt\s*說)[:：]?$/i.test(t);
              });
              const speakerHeads = rawHeads.filter(function (el) {
                return !rawHeads.some(function (other) { return other !== el && other.contains(el); });
              });
              if (speakerHeads.length) {
                const seenTurns = [];
                for (let i = 0; i < speakerHeads.length; i++) {
                  const head = speakerHeads[i];
                  let cur = head.parentElement;
                  while (cur && cur.parentElement && cur.parentElement !== mainEl && cur.parentElement !== document.body) {
                    const parent = cur.parentElement;
                    if (isChatGPTChromeNode(parent)) break;
                    if (parent.querySelector('form, #thread-bottom-container, header, nav')) break;
                    let headCount = 0;
                    for (let h = 0; h < speakerHeads.length; h++) {
                      if (parent.contains(speakerHeads[h])) {
                        headCount++;
                        if (headCount > 1) break;
                      }
                    }
                    if (headCount > 1) break;
                    cur = parent;
                  }
                  if (cur && !isChatGPTChromeNode(cur) && seenTurns.indexOf(cur) === -1) seenTurns.push(cur);
                }
                if (seenTurns.length) return seenTurns;
              }
              const mdFallback = Array.from(mainEl.querySelectorAll('.markdown, .prose')).filter(function (el) { return !isChatGPTChromeNode(el); });
              if (mdFallback.length) return mdFallback;
            }
            return [];
          }
          return document.querySelectorAll('user-query, model-response');
        }

        function probeMainDom() {
          const mainEl = document.querySelector('main, [role="main"]');
          if (!mainEl) return { hasMain: false };
          const testIds = [];
          const seenTid = Object.create(null);
          const tidEls = mainEl.querySelectorAll('[data-testid]');
          for (let i = 0; i < tidEls.length && testIds.length < 20; i++) {
            const v = String(tidEls[i].getAttribute('data-testid') || '');
            if (v && !seenTid[v]) { seenTid[v] = true; testIds.push(v); }
          }
          const dataAttrs = [];
          const seenAttr = Object.create(null);
          const allEls = mainEl.querySelectorAll('*');
          for (let i = 0; i < allEls.length && i < 400 && dataAttrs.length < 25; i++) {
            const attrs = allEls[i].attributes;
            if (!attrs) continue;
            for (let a = 0; a < attrs.length; a++) {
              const name = attrs[a].name;
              if (name && name.indexOf('data-') === 0 && !seenAttr[name]) {
                seenAttr[name] = true;
                dataAttrs.push(name);
              }
            }
          }
          function summarize(el, depth) {
            if (!el || el.nodeType !== 1) return null;
            const cls = typeof el.className === 'string' ? el.className.slice(0, 60) : '';
            const obj = {
              tag: el.tagName,
              id: el.id || '',
              cls: cls,
              tid: el.getAttribute ? (el.getAttribute('data-testid') || '') : '',
              textLen: (el.innerText || el.textContent || '').trim().length,
              childCount: el.children ? el.children.length : 0
            };
            if (depth > 0 && el.children && el.children.length) {
              obj.children = [];
              for (let c = 0; c < el.children.length && c < 6; c++) {
                obj.children.push(summarize(el.children[c], depth - 1));
              }
            }
            return obj;
          }
          return {
            hasMain: true,
            articles: mainEl.querySelectorAll('article').length,
            sections: mainEl.querySelectorAll('section').length,
            iframes: document.querySelectorAll('iframe').length,
            testIds: testIds,
            dataAttrs: dataAttrs,
            tree: summarize(mainEl, 3)
          };
        }

        function isInsideSkipped(el, stopAt) {
          let cur = el;
          while (cur && cur !== stopAt && cur.nodeType === 1) {
            if (skipEl(cur)) return true;
            cur = cur.parentElement;
          }
          return false;
        }

        function computeQuickPageSig(cid, titleStr) {
          const nodes = queryMessageNodes();
          const len = nodes.length;
          const tapeLen = (window.__ocChatTapes[cid] || []).length;
          if (len === 0) return 'v2|' + cid + '|' + titleStr + '|0|' + tapeLen;
          const picks = [0];
          if (len > 1) picks.push(len - 1);
          if (len > 2) picks.push(len - 2);
          const parts = ['v2', cid, titleStr, String(len), String(tapeLen)];
          for (let i = 0; i < picks.length; i++) parts.push(quickNodeSig(nodes[picks[i]]));
          return parts.join('|');
        }

        function detectChatGPTIsUser(n) {
          const roleAttr = n.getAttribute('data-message-author-role') || n.getAttribute('data-turn') || (n.querySelector('[data-message-author-role]') ? n.querySelector('[data-message-author-role]').getAttribute('data-message-author-role') : '');
          if (roleAttr === 'user') return true;
          if (roleAttr === 'assistant') return false;
          const srEls = n.querySelectorAll('h1, h2, h3, h4, h5, h6, [class*="sr-only"]');
          for (let s = 0; s < srEls.length; s++) {
            const st = String(srEls[s].textContent || '').replace(/\s+/g, ' ').trim();
            if (/^(you said|你说|你說)[:：]?$/i.test(st)) return true;
            if (/^(chatgpt said|chatgpt\s*说|chatgpt\s*說)[:：]?$/i.test(st)) return false;
          }
          if (n.querySelector('button[data-testid*="good-response"], button[data-testid*="bad-response"], button[aria-label*="Good response"], button[aria-label*="Read aloud"], button[aria-label*="朗读"], button[aria-label*="赞"], button[aria-label*="踩"]')) {
            return false;
          }
          if (n.querySelector('.markdown, .prose')) return false;
          if (n.querySelector('.whitespace-pre-wrap, [class*="user-message"]')) return true;
          const cls = typeof n.className === 'string' ? n.className : '';
          if (/\b(justify-end|items-end)\b/.test(cls)) return true;
          return false;
        }

        function extractDomMessages() {
          const nodes = queryMessageNodes();
          const msgs = [];
          const cache = window.__ocNodeMdCache;
          for (let i = 0; i < nodes.length; i++) {
            const n = nodes[i];
            const isUser = isChatGPT ? detectChatGPTIsUser(n) : (n.tagName === 'USER-QUERY');
            let root = n;
            let extraRoots = null;
            if (isChatGPT) {
              if (isUser) {
                root = n.querySelector('.whitespace-pre-wrap') || n;
              } else if (n.matches && n.matches('.markdown, .prose')) {
                root = n;
              } else {
                const mdBlocks = Array.from(n.querySelectorAll('.markdown, .prose')).filter(function (el) {
                  if (isInsideSkipped(el, n)) return false;
                  let p = el.parentElement;
                  while (p && p !== n) {
                    if (p.matches && p.matches('.markdown, .prose')) return false;
                    p = p.parentElement;
                  }
                  return true;
                });
                if (mdBlocks.length === 1) {
                  root = mdBlocks[0];
                } else if (mdBlocks.length > 1) {
                  root = n;
                  extraRoots = mdBlocks;
                } else {
                  root = n;
                }
              }
            } else if (isUser) {
              root = n.querySelector('.query-text') || n;
            } else {
              root = n.querySelector('message-content .markdown') || n.querySelector('.model-response-text .markdown') || n.querySelector('.markdown') || n.querySelector('message-content') || n;
            }
            const sig = quickNodeSig(root);
            const cached = cache.get(root);
            let md;
            if (cached && cached.sig === sig) {
              md = cached.md;
            } else {
              if (extraRoots && extraRoots.length) {
                md = cleanMd(extraRoots.map(function (el) { return convert(el); }).filter(Boolean).join('\n\n'));
              } else {
                md = cleanMd(convert(root));
              }
              if (!md && isChatGPT) {
                const rawFallback = String(root.innerText || root.textContent || '').trim();
                if (rawFallback) md = cleanMd(rawFallback);
              }
              if (md) {
                if (isUser) {
                  const uLines = md.split('\n');
                  const uMatch = uLines[0].match(/^(?:#{1,6}\s+)?(?:You said|你说|你說)[:：]?\s*(.*)$/i);
                  if (uMatch) {
                    const head = String(uMatch[1] || '').trim();
                    const rest = uLines.slice(1).join('\n').trim();
                    if (!rest) {
                      md = head;
                    } else if (!head || /^(?:You|你)$/i.test(head)) {
                      md = rest;
                    } else {
                      const normH = head.replace(/(?:…|\.\.\.)$/, '').replace(/[\s「」"'`#>*_~]/g, '');
                      const normR = rest.replace(/[\s「」"'`#>*_~]/g, '');
                      const probe = normH.slice(0, Math.min(normH.length, 14));
                      md = (probe && normR.indexOf(probe) === 0) ? rest : (head + '\n\n' + rest);
                    }
                  }
                  md = md.replace(/^(?:你|You)\s*\n+/i, '').trim();
                } else {
                  md = md.replace(/^(?:#{1,6}\s+)?(?:ChatGPT said|Gemini said|ChatGPT\s*说|ChatGPT\s*說|Gemini\s*说|Gemini\s*說)[:：]?(?:\s*(?:ChatGPT|Gemini))?(?:\s*\n+|$)/i, '').trim();
                  md = md.replace(/^(?:ChatGPT|Gemini)\s*\n+/i, '').trim();
                }
              }
              cache.set(root, { sig: sig, md: md });
            }
            if (md) msgs.push({ role: isUser ? 'user' : 'assistant', markdown: md, k: (isUser ? 'u:' : 'a:') + md });
          }
          return msgs;
        }

        function stitchTape(tape, cur) {
          if (!cur.length) return tape;
          if (!tape.length) return cur.slice();
          if (cur.length <= tape.length) {
            for (let s = 0; s <= tape.length - cur.length; s++) {
              let ok = true;
              for (let j = 0; j < cur.length; j++) { if (tape[s + j].k !== cur[j].k) { ok = false; break; } }
              if (ok) return tape;
            }
          }
          if (tape.length <= cur.length) {
            for (let s = 0; s <= cur.length - tape.length; s++) {
              let ok = true;
              for (let j = 0; j < tape.length; j++) { if (cur[s + j].k !== tape[j].k) { ok = false; break; } }
              if (ok) return cur.slice();
            }
          }
          /* cur extends tape at the front (user scrolled up) */
          for (let ov = Math.min(tape.length, cur.length); ov >= 1; ov--) {
            let ok = true;
            for (let j = 0; j < ov; j++) { if (cur[cur.length - ov + j].k !== tape[j].k) { ok = false; break; } }
            if (ok && (ov >= 2 || tape.length === 1 || cur[cur.length - ov].markdown.length >= 12)) {
              return cur.slice(0, cur.length - ov).concat(tape);
            }
          }
          /* cur extends tape at the back (new replies or scrolled down) */
          for (let ov = Math.min(tape.length, cur.length); ov >= 1; ov--) {
            let ok = true;
            for (let j = 0; j < ov; j++) { if (tape[tape.length - ov + j].k !== cur[j].k) { ok = false; break; } }
            if (ok && (ov >= 2 || tape.length === 1 || cur[0].markdown.length >= 12)) {
              return tape.concat(cur.slice(ov));
            }
          }
          /* common prefix with regenerated tail */
          let p = 0;
          while (p < tape.length && p < cur.length && tape[p].k === cur[p].k) p++;
          if (p > 0) return tape.slice(0, p).concat(cur.slice(p));
          /* anchored interior alignment (handles truncated tail + virtualized DOM window) */
          const tapeIndex = Object.create(null);
          for (let ti = 0; ti < tape.length; ti++) {
            const key = tape[ti].k;
            if (!tapeIndex[key]) tapeIndex[key] = [ti];
            else tapeIndex[key].push(ti);
          }
          const offsetStats = Object.create(null);
          let best = null;
          for (let ci = 0; ci < cur.length; ci++) {
            const key = cur[ci].k;
            const idxs = tapeIndex[key];
            if (!idxs) continue;
            const isUniqueStrong = idxs.length === 1 && cur[ci].markdown.length >= 12;
            for (let m = 0; m < idxs.length; m++) {
              const ti = idxs[m];
              const off = ti - ci;
              let st = offsetStats[off];
              if (!st) {
                st = { off: off, count: 0, firstT: ti, firstC: ci, lastT: ti, lastC: ci, hasStrongSingle: false };
                offsetStats[off] = st;
              }
              st.count++;
              if (ti < st.firstT) st.firstT = ti;
              if (ci < st.firstC) st.firstC = ci;
              if (ti > st.lastT) st.lastT = ti;
              if (ci > st.lastC) st.lastC = ci;
              if (isUniqueStrong) st.hasStrongSingle = true;
            }
          }
          for (const offKey in offsetStats) {
            const st = offsetStats[offKey];
            if (st.count < 2 && !st.hasStrongSingle) continue;
            if (!best || st.count > best.count || (st.count === best.count && st.lastT > best.lastT)) {
              best = st;
            }
          }
          if (best) {
            const prefix = (best.firstT === 0 && best.firstC > 0)
              ? cur.slice(0, best.firstC).concat(tape.slice(0, best.lastT + 1))
              : tape.slice(0, best.lastT + 1);
            if (best.lastC === cur.length - 1) {
              return prefix.concat(tape.slice(best.lastT + 1));
            }
            if (best.lastC < cur.length - 1 && (tape.length - 1 - best.lastT) <= 6) {
              return prefix.concat(cur.slice(best.lastC + 1));
            }
          }
          return cur.length >= tape.length ? cur.slice() : tape;
        }

        function captureNow() {
          const cid = getChatId();
          if (!cid || isStreaming()) return null;
          const domMsgs = extractDomMessages();
          if (!domMsgs.length) return window.__ocChatTapes[cid] || [];
          const prev = window.__ocChatTapes[cid] || [];
          const merged = stitchTape(prev, domMsgs);
          window.__ocChatTapes[cid] = merged;
          return merged;
        }
        window.__ocCaptureTapeNow = captureNow;
        if (!window.__ocScrollTapeInstalled) {
          window.__ocScrollTapeInstalled = true;
          let scTimer = null;
          window.addEventListener('scroll', function () {
            if (scTimer) clearTimeout(scTimer);
            scTimer = setTimeout(function () {
              scTimer = null;
              try { if (window.__ocCaptureTapeNow) window.__ocCaptureTapeNow(); } catch (_e) {}
            }, 180);
          }, { capture: true, passive: true });
        }

        let title = String(document.title || '').replace(/\s*[-–—|]\s*(?:Google Gemini|ChatGPT).*$/i, '').replace(/^(?:Google Gemini|ChatGPT)\s*[-–—|]?\s*/i, '').trim();
        if (isChatGPT && (!title || /^chatgpt$/i.test(title))) {
          const navCur = document.querySelector('nav a[aria-current="page"], aside a[aria-current="page"]');
          const hdrBtn = document.querySelector('#page-header button[aria-haspopup], header h1');
          const cand = ((navCur && navCur.textContent) || (hdrBtn && hdrBtn.textContent) || '').replace(/\s+/g, ' ').trim();
          if (cand && cand.length <= 80 && !/^chatgpt$/i.test(cand)) title = cand;
        }
        const quickSig = computeQuickPageSig(chatId, title);
        if (!FORCE_FULL && window.__ocLastExtractedSig[chatId] === quickSig) {
          return { ok: false, skip: "unchanged" };
        }

        const stitched = captureNow() || [];
        const messages = stitched.map(function (m) { return { role: m.role, markdown: m.markdown }; });
        if (!messages.length) {
          const rawNodes = queryMessageNodes();
          return {
            ok: false,
            skip: "no_messages",
            debug: {
              service: service,
              href: location.href,
              chatId: chatId,
              title: title,
              nodeCount: rawNodes ? rawNodes.length : 0,
              mainTextLen: (document.querySelector('main') ? String(document.querySelector('main').innerText || '').trim().length : -1),
              domProbe: isChatGPT ? probeMainDom() : null
            }
          };
        }
        const imgRefs = [];
        const seenTokens = Object.create(null);
        const tokenRe = /oc-img:\/\/([A-Za-z0-9_-]+)/g;
        for (let mi = 0; mi < messages.length; mi++) {
          const txt = messages[mi].markdown || '';
          let tm;
          while ((tm = tokenRe.exec(txt)) !== null) {
            const tk = tm[1];
            if (!seenTokens[tk] && window.__ocImgMetaByToken && window.__ocImgMetaByToken[tk]) {
              seenTokens[tk] = true;
              imgRefs.push(window.__ocImgMetaByToken[tk]);
            }
          }
        }
        window.__ocLastExtractedSig[chatId] = computeQuickPageSig(chatId, title);
        const retData = {
          service: service,
          chatId: chatId,
          title: title,
          url: location.href,
          messages: messages
        };
        if (imgRefs.length) retData.imgRefs = imgRefs;
        return {
          ok: true,
          data: retData
        };
      } catch (err) {
        return { ok: false, skip: "error", error: String(err), debug: { href: location.href } };
      }
    }
    return `(${omniExtractConversationInPage.toString()})(${forceFull ? "true" : "false"});`;
  }

  async resolveOmniDataImages(wv, data, service) {
    const imgRefs = Array.isArray(data?.imgRefs) ? data.imgRefs : [];
    if (!imgRefs.length) return { allResolved: true, savedCount: 0 };
    if (!this._omniSavedBlobSrcMap) this._omniSavedBlobSrcMap = new Map();
    if (!this._omniBlobFailCounts) this._omniBlobFailCounts = new Map();

    const vaultBase = this.app?.vault?.adapter?.basePath;
    if (!vaultBase) {
      delete data.imgRefs;
      return { allResolved: false, savedCount: 0 };
    }
    const svcFolder = service === "chatgpt" ? "AI Notes/ChatGPT" : "AI Notes/Gemini";
    const assetsRelDir = `${svcFolder}/assets`;
    const assetsAbsDir = path.join(vaultBase, assetsRelDir);

    const tokenToRel = new Map();
    const toFetch = [];
    for (const ref of imgRefs) {
      if (!ref || !ref.token || !ref.src) continue;
      const cachedRel = this._omniSavedBlobSrcMap.get(ref.src);
      if (cachedRel && fs.existsSync(path.join(vaultBase, cachedRel))) {
        tokenToRel.set(ref.token, cachedRel);
      } else {
        toFetch.push(ref);
      }
    }

    const mimeToExt = (mime) => {
      const m = String(mime || "").toLowerCase();
      if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
      if (m.includes("webp")) return "webp";
      if (m.includes("gif")) return "gif";
      return "png";
    };

    const ensureVaultFolder = async (folderRel) => {
      const parts = String(folderRel || "").split("/").filter(Boolean);
      let cur = "";
      for (const part of parts) {
        cur = cur ? `${cur}/${part}` : part;
        if (!this.app.vault.getAbstractFileByPath(cur)) {
          try {
            await this.app.vault.createFolder(cur);
          } catch (_) {}
        }
      }
    };

    const writeDataUrl = async (dataUrl) => {
      const m = String(dataUrl || "").match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
      if (!m) return null;
      const ext = mimeToExt(m[1]);
      const buf = Buffer.from(m[2], "base64");
      if (!buf.length) return null;
      const hash16 = crypto.createHash("sha256").update(buf).digest("hex").slice(0, 16);
      const fname = `ai-${hash16}.${ext}`;
      const absPath = path.join(assetsAbsDir, fname);
      const relPath = `${assetsRelDir}/${fname}`;
      await ensureVaultFolder(assetsRelDir);
      const existing = this.app.vault.getAbstractFileByPath(relPath);
      if (!existing && !fs.existsSync(absPath)) {
        const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
        if (typeof this.app.vault.createBinary === "function") {
          await this.app.vault.createBinary(relPath, ab);
        } else {
          fs.mkdirSync(assetsAbsDir, { recursive: true });
          fs.writeFileSync(absPath, buf);
        }
      } else if (!existing && this.app.vault.adapter && typeof this.app.vault.adapter.exists === "function") {
        // File exists on disk but not indexed yet; force adapter write so Vault registers it.
        const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
        try {
          if (typeof this.app.vault.createBinary === "function") {
            await this.app.vault.createBinary(relPath, ab);
          }
        } catch (_) {}
      }
      return relPath;
    };

    const blobSrcs = [];
    for (const ref of toFetch) {
      if (/^data:image\//i.test(ref.src)) {
        try {
          const relPath = await writeDataUrl(ref.src);
          if (relPath) {
            this._omniSavedBlobSrcMap.set(ref.src, relPath);
            tokenToRel.set(ref.token, relPath);
          }
        } catch (err) {
          console.warn("[ask-gemini] save data:image failed:", err);
        }
      } else if (/^blob:/i.test(ref.src)) {
        if ((this._omniBlobFailCounts.get(ref.src) || 0) < 2) {
          blobSrcs.push(ref);
        }
      }
    }

    if (blobSrcs.length && wv && typeof wv.executeJavaScript === "function") {
      const srcsJson = JSON.stringify(blobSrcs.map((r) => r.src));
      const fetchJS = `(async function(){
        const srcs = ${srcsJson};
        const out = {};
        const blobToDataUrl = (blob) => new Promise((res, rej) => {
          const fr = new FileReader();
          fr.onload = () => res(String(fr.result || ''));
          fr.onerror = () => rej(fr.error || new Error('FileReader error'));
          fr.readAsDataURL(blob);
        });
        for (const src of srcs) {
          try {
            const resp = await fetch(src);
            if (resp.ok) {
              const blob = await resp.blob();
              if (blob && blob.size > 0) {
                out[src] = await blobToDataUrl(blob);
                continue;
              }
            }
          } catch (_e) {}
          try {
            const img = Array.from(document.querySelectorAll('img')).find((el) => (el.getAttribute('src') || el.currentSrc) === src);
            if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
              const c = document.createElement('canvas');
              c.width = img.naturalWidth;
              c.height = img.naturalHeight;
              const ctx = c.getContext('2d');
              ctx.drawImage(img, 0, 0);
              out[src] = c.toDataURL('image/png');
            }
          } catch (_e2) {}
        }
        return out;
      })()`;
      let fetched = {};
      try {
        fetched = (await wv.executeJavaScript(fetchJS)) || {};
      } catch (err) {
        console.warn("[ask-gemini] fetch blob images failed:", err);
      }
      for (const ref of blobSrcs) {
        const durl = fetched[ref.src];
        if (durl) {
          try {
            const relPath = await writeDataUrl(durl);
            if (relPath) {
              this._omniSavedBlobSrcMap.set(ref.src, relPath);
              this._omniBlobFailCounts.delete(ref.src);
              tokenToRel.set(ref.token, relPath);
              continue;
            }
          } catch (err) {
            console.warn("[ask-gemini] write fetched blob image failed:", err);
          }
        }
        this._omniBlobFailCounts.set(ref.src, (this._omniBlobFailCounts.get(ref.src) || 0) + 1);
      }
    }

    let allResolved = true;
    const savedCount = tokenToRel.size;
    for (const ref of imgRefs) {
      if (!tokenToRel.has(ref.token)) {
        const fails = this._omniBlobFailCounts.get(ref.src) || 0;
        if (fails < 2) allResolved = false;
      }
    }

    if (Array.isArray(data.messages)) {
      for (const m of data.messages) {
        if (!m || typeof m.markdown !== "string" || !m.markdown.includes("oc-img://")) continue;
        m.markdown = m.markdown.replace(/!\[([^\]]*)\]\(oc-img:\/\/([A-Za-z0-9_-]+)\)/g, (_, alt, tk) => {
          const rel = tokenToRel.get(tk);
          return rel ? `![[${rel}]]` : (alt ? alt : "");
        }).replace(/\n{3,}/g, "\n\n");
      }
    }
    delete data.imgRefs;
    return { allResolved, savedCount };
  }

  postToGeminiMdSaver(endpointUrl, payload) {
    return new Promise((resolve, reject) => {
      try {
        const u = new URL(endpointUrl || "http://127.0.0.1:18765/save");
        const body = Buffer.from(JSON.stringify(payload), "utf8");
        const req = http.request(
          {
            hostname: u.hostname,
            port: u.port || 80,
            path: u.pathname + (u.search || ""),
            method: "POST",
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Content-Length": body.length
            },
            timeout: 600
          },
          (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => {
              try {
                const raw = Buffer.concat(chunks).toString("utf8");
                const parsed = JSON.parse(raw || "{}");
                if (res.statusCode >= 200 && res.statusCode < 300 && parsed.ok) {
                  resolve(parsed);
                } else {
                  reject(new Error(parsed.error || ("HTTP " + res.statusCode)));
                }
              } catch (e) {
                reject(new Error("响应解析失败"));
              }
            });
          }
        );
        req.on("timeout", () => {
          req.destroy(new Error("请求超时"));
        });
        req.on("error", (err) => reject(err));
        req.write(body);
        req.end();
      } catch (e) {
        reject(e);
      }
    });
  }

  getLocalSaveDir(service = "gemini") {
    const base = this.app?.vault?.adapter?.basePath;
    if (!base) return "";
    const sub = String(service || "").toLowerCase() === "chatgpt" ? "ChatGPT" : "Gemini";
    return path.join(base, "AI Notes", sub);
  }

  getLocalGeminiSaveDir() {
    return this.getLocalSaveDir("gemini");
  }

  getExcludeConfigPath() {
    const folder = this.getLocalGeminiSaveDir();
    return folder ? path.join(folder, ".gemini-md-saver-exclude.json") : "";
  }

  loadExcludeConfig() {
    const p = this.getExcludeConfigPath();
    if (!p) return { chat_ids: [], title_keywords: [] };
    try {
      const obj = JSON.parse(fs.readFileSync(p, "utf8"));
      if (obj && typeof obj === "object") {
        const ids = Array.isArray(obj.chat_ids) ? obj.chat_ids.map((x) => String(x || "").trim()).filter(Boolean) : [];
        const kws = Array.isArray(obj.title_keywords) ? obj.title_keywords.map((x) => String(x || "").trim()).filter(Boolean) : [];
        return { chat_ids: ids, title_keywords: kws };
      }
    } catch (e) {}
    return { chat_ids: [], title_keywords: [] };
  }

  saveExcludeConfig(cfg) {
    const p = this.getExcludeConfigPath();
    if (!p) return;
    const clean = {
      chat_ids: Array.from(new Set((cfg.chat_ids || []).map((x) => String(x || "").trim()).filter(Boolean))),
      title_keywords: Array.from(new Set((cfg.title_keywords || []).map((x) => String(x || "").trim()).filter(Boolean)))
    };
    this.localWriteAtomic(p, JSON.stringify(clean, null, 2) + "\n");
  }

  isChatExcluded(chatId, title) {
    const cfg = this.loadExcludeConfig();
    const cid = String(chatId || "").trim().toLowerCase();
    if (cid) {
      for (const item of cfg.chat_ids) {
        const m = String(item).match(/\/(?:app|gem\/[^/]+|g\/[^/]+\/c|c)\/([A-Za-z0-9_-]+)/);
        const norm = (m ? m[1] : String(item)).trim().toLowerCase();
        if (norm && cid === norm) return true;
      }
    }
    const t = String(title || "").trim().toLowerCase();
    if (t) {
      for (const kw of cfg.title_keywords) {
        if (kw && t.includes(kw.toLowerCase())) return true;
      }
    }
    return false;
  }

  async excludeCurrentOmniChat() {
    const leaves = this.getOmniChatLeaves();
    const targetLeaf = leaves.find((l) => l?.view?.webview && l.view.currentMode !== "agent");
    const view = targetLeaf?.view;
    if (!view || !view.webview) {
      new Notice("未找到已打开的 OmniChat Gemini 对话");
      return;
    }
    let curUrl = "";
    try {
      curUrl = (typeof view.webview.getURL === "function" ? view.webview.getURL() : "") || view.webview.src || "";
    } catch (e) {}
    const m = String(curUrl).match(/\/(?:app|gem\/[^/]+|g\/[^/]+\/c|c)\/([A-Za-z0-9_-]+)/);
    if (!m) {
      new Notice("当前 OmniChat 页面没有可识别的对话 ID");
      return;
    }
    const chatId = m[1];
    const cfg = this.loadExcludeConfig();
    if (!cfg.chat_ids.includes(chatId)) {
      cfg.chat_ids.push(chatId);
      this.saveExcludeConfig(cfg);
      new Notice(`已将对话 ${chatId.slice(0, 8)} 加入同步排除名单`, 3200);
    } else {
      new Notice(`对话 ${chatId.slice(0, 8)} 已在同步排除名单中`, 2500);
    }
  }

  localHashMsg(role, markdown) {
    return crypto.createHash("sha256").update(role + "\n" + markdown, "utf8").digest("hex").slice(0, 16);
  }

  localIsoNow() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const tzMin = -d.getTimezoneOffset();
    const sign = tzMin >= 0 ? "+" : "-";
    const abs = Math.abs(tzMin);
    const tz = sign + pad(Math.floor(abs / 60)) + ":" + pad(abs % 60);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${tz}`;
  }

  localDateStr() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  localSanitizeTitle(rawTitle, messages, service = "gemini") {
    let t = String(rawTitle || "").replace(/\s+/g, " ").trim();
    if (!t || /^(Google Gemini|Gemini|ChatGPT|New chat|新对话)$/i.test(t)) {
      for (const m of messages) {
        if (m.role === "user") {
          let s = String(m.markdown || "")
            .replace(/```[\s\S]*?```/g, " ")
            .replace(/[#>*_`~\-\[\]()!|]/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 28)
            .trim();
          if (s) {
            t = s;
            break;
          }
        }
      }
    }
    return t || (String(service || "").toLowerCase() === "chatgpt" ? "ChatGPT Chat" : "Gemini Chat");
  }

  localSanitizeFilenamePart(s, maxLen = 40) {
    let t = String(s || "")
      .replace(/[\\/:*?"<>|#^\[\]\r\n\t]/g, " ")
      .replace(/\s+/g, " ")
      .replace(/^[ ._]+|[ ._]+$/g, "");
    if (maxLen && t.length > maxLen) t = t.slice(0, maxLen).trim();
    return t;
  }

  localBuildFrontmatter(title, href, chatId, iso, service = "gemini") {
    const svc = String(service || "").toLowerCase() === "chatgpt" ? "ChatGPT" : "Gemini";
    return [
      "---",
      "title: " + JSON.stringify(title),
      "source: " + JSON.stringify(href),
      "service: " + svc,
      "chat_id: " + JSON.stringify(chatId),
      "created: " + JSON.stringify(iso),
      "updated: " + JSON.stringify(iso),
      "tags:",
      "  - AI聊天",
      "  - " + svc,
      "---",
      ""
    ].join("\n");
  }

  localSetFrontmatterField(md, key, value) {
    const m = md.match(/^---\n([\s\S]*?)\n---\n/);
    if (!m) return md;
    let block = m[1];
    const line = key + ": " + JSON.stringify(value);
    const re = new RegExp("^" + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ":.*$", "m");
    if (re.test(block)) {
      block = block.replace(re, () => line);
    } else {
      block = block + "\n" + line;
    }
    return "---\n" + block + "\n---\n" + md.slice(m[0].length);
  }

  localSetH1Title(md, title) {
    const safeTitle = String(title || "").replace(/\r?\n/g, " ").trim();
    if (!safeTitle) return md;
    const fm = md.match(/^---\n[\s\S]*?\n---\n/);
    const prefix = fm ? fm[0] : "";
    const body = fm ? md.slice(prefix.length) : md;
    if (/^(\s*)# [^\n]*/.test(body)) {
      return prefix + body.replace(/^(\s*)# [^\n]*/, (_, ws) => ws + "# " + safeTitle);
    }
    return md;
  }

  localBuildVolumeFilename(baseTitle, volNum, service = "gemini") {
    const fallback = String(service || "").toLowerCase() === "chatgpt" ? "ChatGPT Chat" : "Gemini Chat";
    const stem = this.localSanitizeFilenamePart(baseTitle, 34) || fallback;
    return `${stem}（第${volNum}卷）.md`;
  }

  localGetVolumeArchiveRelDir(baseTitle, service = "gemini") {
    const fallback = String(service || "").toLowerCase() === "chatgpt" ? "ChatGPT Chat" : "Gemini Chat";
    const stem = this.localSanitizeFilenamePart(baseTitle, 34) || fallback;
    return path.posix.join("历史卷", stem);
  }

  localBuildVolumeArchiveRelPath(baseTitle, filename, service = "gemini") {
    return path.posix.join(this.localGetVolumeArchiveRelDir(baseTitle, service), path.basename(filename));
  }

  localBuildVolumeIndexFilename(baseTitle, service = "gemini") {
    const fallback = String(service || "").toLowerCase() === "chatgpt" ? "ChatGPT Chat" : "Gemini Chat";
    const stem = this.localSanitizeFilenamePart(baseTitle, 34) || fallback;
    return this.localBuildVolumeArchiveRelPath(baseTitle, `${stem}（总索引）.md`, service);
  }

  isVolumeArchiveOrIndexPath(relOrName) {
    const p = String(relOrName || "").replace(/\\/g, "/");
    return p.includes("/历史卷/") || p.startsWith("历史卷/") || /（总索引）\.md$/.test(p);
  }

  volumeLinkStem(relOrName) {
    return path.basename(String(relOrName || "").replace(/\\/g, "/")).replace(/\.md$/i, "");
  }

  stripVolumeFooter(text) {
    return String(text || "").replace(/\n*<!-- oc-vol-footer -->[\s\S]*$/, "");
  }

  stripVolumeNav(header) {
    return String(header || "").replace(/\n*<!-- oc-vol-nav -->[\s\S]*?<!-- \/oc-vol-nav -->\n*/g, "\n");
  }

  extractRoundTitlesFromMarkdown(md) {
    const body = this.stripVolumeFooter(md);
    const titles = [];
    const re = /<!-- oc-msg:user:[0-9a-f]{16} -->\n\n---\n\n## ([^\n]+)/g;
    let m;
    while ((m = re.exec(body)) !== null) {
      titles.push(m[1].trim());
    }
    return titles;
  }

  buildVolumeFrontmatter(baseTitle, href, chatId, iso, service, { volNum, totalVols, indexFile, prevFile, nextFile }) {
    const svc = String(service || "").toLowerCase() === "chatgpt" ? "ChatGPT" : "Gemini";
    const volTitle = `${baseTitle}（第${volNum}卷）`;
    const lines = [
      "---",
      "title: " + JSON.stringify(volTitle),
      "base_title: " + JSON.stringify(baseTitle),
      "source: " + JSON.stringify(href),
      "service: " + svc,
      "chat_id: " + JSON.stringify(chatId),
      "volume: " + Number(volNum),
      "volume_count: " + Number(totalVols),
      "volume_role: \"volume\"",
      "index: " + JSON.stringify(`[[${this.volumeLinkStem(indexFile)}]]`),
    ];
    if (prevFile) lines.push("prev: " + JSON.stringify(`[[${this.volumeLinkStem(prevFile)}]]`));
    if (nextFile) lines.push("next: " + JSON.stringify(`[[${this.volumeLinkStem(nextFile)}]]`));
    lines.push(
      "created: " + JSON.stringify(iso),
      "updated: " + JSON.stringify(iso),
      "tags:",
      "  - AI聊天",
      "  - " + svc,
      "---",
      ""
    );
    return lines.join("\n");
  }

  buildVolumeNavBlock(indexFile, prevFile, nextFile, prevLastTitle = "") {
    const linkOf = (f, label) => `[[${this.volumeLinkStem(f)}|${label}]]`;
    const parts = [linkOf(indexFile, "总索引")];
    if (prevFile) parts.push(linkOf(prevFile, "← 上一卷"));
    if (nextFile) parts.push(linkOf(nextFile, "下一卷 →"));
    const lines = ["", "<!-- oc-vol-nav -->", parts.join(" · ")];
    if (prevFile && prevLastTitle) {
      const safeT = String(prevLastTitle).replace(/[\[\]|#\r\n]/g, " ").trim();
      if (safeT) {
        lines.push(`> 接上卷：[[${this.volumeLinkStem(prevFile)}#${prevLastTitle}|${safeT}]]`);
      }
    }
    lines.push("<!-- /oc-vol-nav -->", "");
    return lines.join("\n");
  }

  buildVolumeFooterBlock(nextFile, nextFirstTitle = "") {
    if (!nextFile) return "";
    const stem = this.volumeLinkStem(nextFile);
    const safeT = String(nextFirstTitle || "本卷首轮").replace(/[\[\]|#\r\n]/g, " ").trim();
    const link = nextFirstTitle ? `[[${stem}#${nextFirstTitle}|${safeT}]]` : `[[${stem}|下一卷]]`;
    return `\n\n<!-- oc-vol-footer -->\n\n---\n\n> 续见下卷：${link}\n`;
  }

  buildVolumeHeader(baseTitle, href, chatId, iso, service, meta, prevLastTitle = "") {
    const fm = this.buildVolumeFrontmatter(baseTitle, href, chatId, iso, service, meta);
    const h1 = `# ${baseTitle.replace(/\n/g, " ")}（第${meta.volNum}卷）\n`;
    const nav = this.buildVolumeNavBlock(meta.indexFile, meta.prevFile, meta.nextFile, prevLastTitle);
    return fm + "\n" + h1 + nav;
  }

  groupBlocksIntoTurns(blocks) {
    // 原子回合打包：每个 user 消息与其后紧跟的所有连续 assistant 消息同组，绝不跨卷拆开
    const groups = [];
    for (const b of blocks) {
      const isUser = b.role === "user";
      if (!groups.length || isUser) {
        groups.push({ items: [b], rounds: isUser ? 1 : 0, chars: b.raw.length });
      } else {
        const g = groups[groups.length - 1];
        g.items.push(b);
        g.chars += b.raw.length;
      }
    }
    return groups;
  }

  packTurnGroupsIntoVolumes(groups, maxChars, maxRounds) {
    const limitChars = Math.max(5000, Number(maxChars) || 30000);
    const limitRounds = Math.max(3, Number(maxRounds) || 25);
    const vols = [];
    let cur = { items: [], rounds: 0, chars: 0 };
    for (const g of groups) {
      const wouldExceed =
        cur.items.length > 0 &&
        ((cur.chars + g.chars > limitChars) || (g.rounds > 0 && cur.rounds + g.rounds > limitRounds));
      if (wouldExceed) {
        vols.push(cur);
        cur = { items: [], rounds: 0, chars: 0 };
      }
      cur.items.push(...g.items);
      cur.rounds += g.rounds;
      cur.chars += g.chars;
    }
    if (cur.items.length) vols.push(cur);
    return vols;
  }

  computeSeenOffsetsForVolumes(stored, volumeItemLists) {
    // 将实际块序列按子序列对齐到全局 stored 哈希（容忍历史遗留幽灵哈希，绝不偏移尾卷下标）
    const totalStored = stored.length;
    const flatHashes = [];
    const volStartInFlat = [];
    for (const items of volumeItemLists) {
      volStartInFlat.push(flatHashes.length);
      for (const it of items) flatHashes.push(it.hash);
    }
    const flatToStored = new Array(flatHashes.length).fill(-1);
    let si = 0;
    for (let fi = 0; fi < flatHashes.length; fi++) {
      const h = flatHashes[fi];
      let found = -1;
      for (let k = si; k < totalStored; k++) {
        if (stored[k] === h) {
          found = k;
          break;
        }
      }
      if (found !== -1) {
        flatToStored[fi] = found;
        si = found + 1;
      }
    }
    return volumeItemLists.map((items, vIdx) => {
      const startFlat = volStartInFlat[vIdx];
      let seenStart = 0;
      if (vIdx > 0) {
        let idx = flatToStored[startFlat];
        if (idx === -1) {
          for (let f = startFlat - 1; f >= 0; f--) {
            if (flatToStored[f] !== -1) { idx = flatToStored[f] + 1; break; }
          }
          if (idx === -1) idx = 0;
        }
        seenStart = idx;
      }
      const nextStartFlat = vIdx + 1 < volumeItemLists.length ? volStartInFlat[vIdx + 1] : flatHashes.length;
      let seenEnd = totalStored;
      if (vIdx + 1 < volumeItemLists.length) {
        let nIdx = flatToStored[nextStartFlat];
        if (nIdx === -1) {
          for (let f = nextStartFlat - 1; f >= startFlat; f--) {
            if (flatToStored[f] !== -1) { nIdx = flatToStored[f] + 1; break; }
          }
          if (nIdx === -1) nIdx = seenStart;
        }
        seenEnd = nIdx;
      }
      return { seenStart, seenEnd };
    });
  }

  localArchiveFrozenVolumes(folder, chat, service = "gemini") {
    if (!chat || !Array.isArray(chat.volumes) || !chat.volumes.length) return false;
    const baseTitle = String(chat.title || "AI对话").trim();
    const desiredIndexRel = this.localBuildVolumeIndexFilename(baseTitle, service);
    let movedAny = false;

    // 1) 总索引统一归档到 历史卷/<对话名>/，避免外层目录杂乱
    if (chat.indexPath && chat.indexPath !== desiredIndexRel) {
      const oldIdxAbs = path.join(folder, chat.indexPath);
      const newIdxAbs = path.join(folder, desiredIndexRel);
      if (fs.existsSync(oldIdxAbs)) {
        fs.mkdirSync(path.dirname(newIdxAbs), { recursive: true });
        if (fs.existsSync(newIdxAbs)) fs.unlinkSync(oldIdxAbs);
        else fs.renameSync(oldIdxAbs, newIdxAbs);
        movedAny = true;
      }
      chat.indexPath = desiredIndexRel;
    } else if (!chat.indexPath) {
      chat.indexPath = desiredIndexRel;
    }

    // 2) 非尾卷（历史冻结卷）自动移入 历史卷/<对话名>/；活跃尾卷始终留在外层目录
    const lastIdx = chat.volumes.length - 1;
    for (let i = 0; i < chat.volumes.length; i++) {
      const v = chat.volumes[i];
      if (!v || !v.path) continue;
      const baseName = path.basename(v.path);
      const desiredRel = i < lastIdx
        ? this.localBuildVolumeArchiveRelPath(baseTitle, baseName, service)
        : baseName;
      if (v.path === desiredRel) continue;
      const oldAbs = path.join(folder, v.path);
      const newAbs = path.join(folder, desiredRel);
      if (fs.existsSync(oldAbs)) {
        fs.mkdirSync(path.dirname(newAbs), { recursive: true });
        if (!fs.existsSync(newAbs)) {
          fs.renameSync(oldAbs, newAbs);
          movedAny = true;
        } else {
          // 目标已存在时不覆盖，仅校验大小一致后清理旧副本
          try {
            if (fs.statSync(oldAbs).size === fs.statSync(newAbs).size) {
              fs.unlinkSync(oldAbs);
              movedAny = true;
            }
          } catch (_e) {}
        }
      }
      v.path = desiredRel;
    }
    chat.path = chat.volumes[lastIdx].path;
    if (movedAny && typeof this.cleanupArchivedAndGhostAiNotesTabs === "function") {
      try {
        window.setTimeout(() => {
          void this.cleanupArchivedAndGhostAiNotesTabs();
        }, 300);
      } catch (_e) {}
    }
    return movedAny;
  }

  localRebuildVolumeIndex(folder, chatId, chat, { href = "", service = "gemini", iso = "" } = {}) {
    if (!chat || !Array.isArray(chat.volumes) || !chat.volumes.length) return "";
    const svc = String(service || "").toLowerCase() === "chatgpt" ? "ChatGPT" : "Gemini";
    const baseTitle = String(chat.title || "AI对话").trim();
    const indexFilename = chat.indexPath || this.localBuildVolumeIndexFilename(baseTitle, service);
    const indexPath = path.join(folder, indexFilename);
    fs.mkdirSync(path.dirname(indexPath), { recursive: true });
    const defaultHref = svc === "ChatGPT" ? `https://chatgpt.com/c/${chatId}` : `https://gemini.google.com/app/${chatId}`;
    const srcHref = href || defaultHref;
    const nowIso = iso || this.localIsoNow();
    const createdIso = chat.created || nowIso;

    const enriched = [];
    for (const v of chat.volumes) {
      const vp = path.join(folder, v.path);
      let titles = [];
      let chars = Number(v.chars) || 0;
      if (fs.existsSync(vp)) {
        const txt = fs.readFileSync(vp, "utf8");
        titles = this.extractRoundTitlesFromMarkdown(txt);
        chars = this.stripVolumeFooter(txt).length;
      }
      const rounds = titles.length || Number(v.rounds) || 0;
      v.rounds = rounds;
      v.chars = chars;
      enriched.push({ num: v.num, path: v.path, rounds, chars, titles });
    }

    // 同步邻卷导航与尾注里的「接上卷 / 续见下卷」首末轮标题链接
    const totalVols = enriched.length;
    for (let i = 0; i < totalVols; i++) {
      const cur = enriched[i];
      const vp = path.join(folder, cur.path);
      if (!fs.existsSync(vp)) continue;
      const rawTxt = fs.readFileSync(vp, "utf8");
      const noFooter = this.stripVolumeFooter(rawTxt);
      const { header, blocks } = this.localSplitFileBlocks(noFooter);
      if (!blocks.length) continue;
      const prev = i > 0 ? enriched[i - 1] : null;
      const next = i + 1 < totalVols ? enriched[i + 1] : null;
      const prevLastTitle = prev && prev.titles.length ? prev.titles[prev.titles.length - 1] : "";
      const nextFirstTitle = next && next.titles.length ? next.titles[0] : "";
      const newHeader = this.buildVolumeHeader(
        baseTitle,
        srcHref,
        chatId,
        createdIso,
        service,
        {
          volNum: cur.num,
          totalVols,
          indexFile: indexFilename,
          prevFile: prev ? prev.path : "",
          nextFile: next ? next.path : "",
        },
        prevLastTitle
      );
      const headerWithUpdated = this.localSetFrontmatterField(newHeader, "updated", i === totalVols - 1 ? nowIso : (chat.volumes[i].updated || nowIso));
      const newFooter = this.buildVolumeFooterBlock(next ? next.path : "", nextFirstTitle);
      const bodyStr = blocks.join("").replace(/\s+$/, "");
      const rebuilt = headerWithUpdated + bodyStr + (newFooter ? newFooter : "\n");
      if (rebuilt !== rawTxt) {
        this.localWriteAtomic(vp, rebuilt);
      }
    }

    const totalRounds = enriched.reduce((s, x) => s + x.rounds, 0);
    const totalChars = enriched.reduce((s, x) => s + x.chars, 0);
    const lines = [
      "---",
      "title: " + JSON.stringify(`${baseTitle}（总索引）`),
      "base_title: " + JSON.stringify(baseTitle),
      "source: " + JSON.stringify(srcHref),
      "service: " + svc,
      "chat_id: " + JSON.stringify(chatId),
      "volume_role: \"index\"",
      "volume_count: " + totalVols,
      "total_rounds: " + totalRounds,
      "created: " + JSON.stringify(createdIso),
      "updated: " + JSON.stringify(nowIso),
      "tags:",
      "  - AI聊天",
      "  - " + svc,
      "  - AI对话索引",
      "---",
      "",
      `# ${baseTitle.replace(/\n/g, " ")}（总索引）`,
      "",
      `> 共 **${totalVols}** 卷 · **${totalRounds}** 轮对话 · 约 **${Math.round(totalChars / 1000 * 10) / 10}k** 字（按完整回合切分，每卷首尾可跳转上下卷）。`,
      "",
      "| 卷次 | 轮数 | 字数 | 主题范围 |",
      "| :--- | :---: | :---: | :--- |",
    ];
    for (const v of enriched) {
      const stem = this.volumeLinkStem(v.path);
      const firstT = v.titles[0] ? v.titles[0].replace(/\|/g, "\\|") : "—";
      const lastT = v.titles.length > 1 ? v.titles[v.titles.length - 1].replace(/\|/g, "\\|") : "";
      const range = lastT && lastT !== firstT ? `${firstT} … ${lastT}` : firstT;
      lines.push(`| [[${stem}\\|第${v.num}卷]] | ${v.rounds} | ${Math.round(v.chars / 1000 * 10) / 10}k | ${range} |`);
    }
    for (const v of enriched) {
      const stem = this.volumeLinkStem(v.path);
      lines.push("", `## [[${stem}|第${v.num}卷]]（${v.rounds} 轮 · ${Math.round(v.chars / 1000 * 10) / 10}k 字）`, "");
      if (!v.titles.length) {
        lines.push("- （暂无轮次标题）");
      } else {
        v.titles.forEach((t, idx) => {
          const safeDisplay = t.replace(/[\[\]|]/g, " ").trim();
          lines.push(`- ${idx + 1}. [[${stem}#${t}|${safeDisplay}]]`);
        });
      }
    }
    lines.push("");
    this.localWriteAtomic(indexPath, lines.join("\n"));
    chat.indexPath = indexFilename;
    return indexPath;
  }

  localPromoteBlocksToVolumes(folder, oldFilePath, chatId, title, href, iso, service, stored, allBlockItems, { maxChars, maxRounds, createdIso } = {}) {
    const groups = this.groupBlocksIntoTurns(allBlockItems);
    const packed = this.packTurnGroupsIntoVolumes(groups, maxChars, maxRounds);
    if (packed.length < 2) return null;
    const offsets = this.computeSeenOffsetsForVolumes(stored, packed.map((p) => p.items));
    const indexFile = this.localBuildVolumeIndexFilename(title, service);
    const created = createdIso || iso;
    const volumes = [];
    for (let i = 0; i < packed.length; i++) {
      const volNum = i + 1;
      const isTail = i === packed.length - 1;
      const baseFname = this.localBuildVolumeFilename(title, volNum, service);
      const relPath = isTail ? baseFname : this.localBuildVolumeArchiveRelPath(title, baseFname, service);
      const vp = path.join(folder, relPath);
      const prevBase = i > 0 ? this.localBuildVolumeFilename(title, volNum - 1, service) : "";
      const nextBase = !isTail ? this.localBuildVolumeFilename(title, volNum + 1, service) : "";
      const prevFile = prevBase ? (i - 1 < packed.length - 1 ? this.localBuildVolumeArchiveRelPath(title, prevBase, service) : prevBase) : "";
      const nextFile = nextBase ? (i + 1 < packed.length - 1 ? this.localBuildVolumeArchiveRelPath(title, nextBase, service) : nextBase) : "";
      const hdr = this.buildVolumeHeader(title, href, chatId, created, service, {
        volNum,
        totalVols: packed.length,
        indexFile,
        prevFile,
        nextFile,
      });
      const bodyStr = packed[i].items.map((it) => it.raw).join("").replace(/\s+$/, "");
      const ftr = this.buildVolumeFooterBlock(nextFile, "");
      this.localWriteAtomic(vp, hdr + bodyStr + (ftr || "\n"));
      volumes.push({
        num: volNum,
        path: relPath,
        rounds: packed[i].rounds,
        chars: bodyStr.length,
        seenStart: offsets[i].seenStart,
        seenEnd: offsets[i].seenEnd,
        updated: iso,
      });
    }
    const tailVol = volumes[volumes.length - 1];
    const chatObj = {
      path: tailVol.path,
      title,
      seen: stored,
      updated: iso,
      created,
      indexPath: indexFile,
      volumes,
    };
    this.localRebuildVolumeIndex(folder, chatId, chatObj, { href, service, iso });
    // 删除旧单篇前校验所有块哈希已完整写入各卷
    const writtenCount = packed.reduce((s, p) => s + p.items.length, 0);
    if (writtenCount === allBlockItems.length && oldFilePath && fs.existsSync(oldFilePath) && !volumes.some((v) => path.join(folder, v.path) === oldFilePath)) {
      fs.unlinkSync(oldFilePath);
    }
    return chatObj;
  }

  localFindVolumeMetaByFile(filePath) {
    if (!filePath || !fs.existsSync(filePath)) return null;
    try {
      const fname = path.basename(filePath);
      let curDir = path.dirname(filePath);
      let folder = "";
      let statePath = "";
      let service = "gemini";
      for (let depth = 0; depth < 4; depth++) {
        const isGpt = /chatgpt/i.test(path.basename(curDir));
        const candG = path.join(curDir, ".gemini-md-saver-state.json");
        const candC = path.join(curDir, ".chatgpt-md-saver-state.json");
        if (fs.existsSync(candG) && !isGpt) { folder = curDir; statePath = candG; service = "gemini"; break; }
        if (fs.existsSync(candC)) { folder = curDir; statePath = candC; service = "chatgpt"; break; }
        if (fs.existsSync(candG)) { folder = curDir; statePath = candG; service = "gemini"; break; }
        const parent = path.dirname(curDir);
        if (!parent || parent === curDir) break;
        curDir = parent;
      }
      if (!statePath) return null;
      const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (!state || !state.chats) return null;
      const rel = path.relative(folder, filePath).split(path.sep).join("/");
      for (const [cid, chat] of Object.entries(state.chats)) {
        if (chat && Array.isArray(chat.volumes) && chat.volumes.some((v) => v && (v.path === rel || path.basename(v.path) === fname))) {
          return { folder, statePath, state, chatId: cid, chat, service };
        }
      }
    } catch (_e) {}
    return null;
  }

  refreshVolumeIndexForFile(filePath) {
    const meta = this.localFindVolumeMetaByFile(filePath);
    if (!meta) return;
    const { folder, chatId, chat, service } = meta;
    this.localRebuildVolumeIndex(folder, chatId, chat, { service, iso: chat.updated || this.localIsoNow() });
  }

  localBuildDesiredFilename(currentFilename, createdIso, title, chatId, service = "gemini") {
    const fallback = String(service || "").toLowerCase() === "chatgpt" ? "ChatGPT Chat" : "Gemini Chat";
    const titlePart = this.localSanitizeFilenamePart(title, 40) || fallback;
    return `${titlePart}.md`;
  }

  localIsMatchingFilename(folder, curName, desiredFilename) {
    if (!curName || !desiredFilename) return false;
    if (curName === desiredFilename) return true;
    const stem = desiredFilename.toLowerCase().endsWith(".md") ? desiredFilename.slice(0, -3) : desiredFilename;
    const esc = stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`^${esc} \\(\\d+\\)\\.md$`, "i");
    return re.test(curName) && fs.existsSync(path.join(folder, desiredFilename));
  }

  async localRenameIfNeeded(folder, filePath, desiredFilename) {
    if (!filePath || !desiredFilename) return { filePath, renamed: false };
    const curName = path.basename(filePath);
    if (this.localIsMatchingFilename(folder, curName, desiredFilename)) return { filePath, renamed: false };
    const directTarget = path.join(folder, desiredFilename);
    const target = fs.existsSync(directTarget) ? this.localUniquePath(folder, desiredFilename) : directTarget;
    const relOld = this.toVaultRelPath(filePath);
    const relNew = this.toVaultRelPath(target);
    const tfile = relOld ? this.app.vault.getAbstractFileByPath(relOld) : null;
    if (tfile && relNew && this.app.fileManager && typeof this.app.fileManager.renameFile === "function") {
      const snaps = this.captureOpenViewScrolls(relOld);
      this.geminiScrollGuardUntil.set(relOld, Date.now() + 2000);
      this.geminiScrollGuardUntil.set(relNew, Date.now() + 2000);
      await this.app.fileManager.renameFile(tfile, relNew);
      if (snaps.length) this.restoreOpenViewScrolls(snaps);
      return { filePath: target, renamed: true };
    }
    fs.renameSync(filePath, target);
    return { filePath: target, renamed: true };
  }

  async reconcileLocalTitleAndFilename(chatId, rawTitle, currentPath) {
    try {
      const folder = this.getLocalGeminiSaveDir();
      if (!folder || !chatId) return { path: currentPath, renamed: false };
      const cleanTitle = String(rawTitle || "").replace(/\s+/g, " ").trim();
      if (!cleanTitle || /^(Google Gemini|Gemini|New chat|新对话)$/i.test(cleanTitle)) {
        return { path: currentPath, renamed: false };
      }
      const statePath = path.join(folder, ".gemini-md-saver-state.json");
      let state = { version: 1, chats: {} };
      try {
        const obj = JSON.parse(fs.readFileSync(statePath, "utf8"));
        if (obj && typeof obj === "object" && obj.chats && typeof obj.chats === "object") state = obj;
      } catch (e) {}
      const chat = state.chats[chatId] && typeof state.chats[chatId] === "object" ? state.chats[chatId] : null;
      if (chat && Array.isArray(chat.volumes) && chat.volumes.length > 0) {
        if (chat.title !== cleanTitle) {
          chat.title = cleanTitle;
          state.chats[chatId] = chat;
          this.localWriteAtomic(statePath, JSON.stringify(state, null, 2));
          this.localRebuildVolumeIndex(folder, chatId, chat, { service: "gemini", iso: this.localIsoNow() });
        }
        return { path: path.join(folder, chat.path), renamed: false };
      }
      let filePath = currentPath && fs.existsSync(currentPath) ? currentPath : null;
      if (!filePath && chat && chat.path) {
        const cand = path.join(folder, chat.path);
        if (fs.existsSync(cand)) filePath = cand;
      }
      if (!filePath) filePath = this.localFindFileByChatId(folder, chatId);
      if (!filePath || !fs.existsSync(filePath)) return { path: currentPath, renamed: false };

      const desiredFilename = this.localBuildDesiredFilename(path.basename(filePath), (chat && chat.created) || "", cleanTitle, chatId);
      const oldText = fs.readFileSync(filePath, "utf8");
      let nextText = this.localSetFrontmatterField(oldText, "title", cleanTitle);
      nextText = this.localSetH1Title(nextText, cleanTitle);
      if (nextText !== oldText) {
        await this.writeVaultMarkdownPreservingScroll(filePath, nextText);
      }
      const res = await this.localRenameIfNeeded(folder, filePath, desiredFilename);
      filePath = res.filePath;
      if (chat && (chat.path !== path.basename(filePath) || chat.title !== cleanTitle)) {
        chat.path = path.basename(filePath);
        chat.title = cleanTitle;
        state.chats[chatId] = chat;
        this.localWriteAtomic(statePath, JSON.stringify(state, null, 2));
      }
      return { path: filePath, renamed: res.renamed };
    } catch (e) {
      console.error("[ask-gemini] reconcileLocalTitleAndFilename error:", e);
      return { path: currentPath, renamed: false };
    }
  }

  cleanSpeakerPrefix(role, md) {
    let s = String(md || "").replace(/\r\n?/g, "\n").trim();
    if (!s) return "";
    if (role === "user") {
      const lines = s.split("\n");
      const m = lines[0].match(/^(?:#{1,6}\s+)?(?:You said|你说|你說)[:：]?\s*(.*)$/i);
      if (m) {
        const head = String(m[1] || "").trim();
        const rest = lines.slice(1).join("\n").trim();
        if (!rest) {
          s = head;
        } else if (!head || /^(?:You|你)$/i.test(head)) {
          s = rest;
        } else {
          const normH = head.replace(/(?:…|\.\.\.)$/, "").replace(/[\s「」"'`#>*_~]/g, "");
          const normR = rest.replace(/[\s「」"'`#>*_~]/g, "");
          const probe = normH.slice(0, Math.min(normH.length, 14));
          s = (probe && normR.startsWith(probe)) ? rest : (head + "\n\n" + rest);
        }
      }
      s = s.replace(/^(?:You|你)\s*\n+/i, "").trim();
    } else {
      s = s.replace(/^(?:#{1,6}\s+)?(?:ChatGPT said|Gemini said|ChatGPT\s*说|ChatGPT\s*說|Gemini\s*说|Gemini\s*說)[:：]?(?:\s*(?:ChatGPT|Gemini))?(?:\s*\n+|$)/i, "").trim();
      s = s.replace(/^(?:ChatGPT|Gemini)\s*\n+/i, "").trim();
    }
    return s;
  }

  cleanMessageMarkdown(role, md) {
    return this.cleanSpeakerPrefix(role, this.stripMarkdownAsterisks(md || ""));
  }

  cleanHeadingCandidate(raw, maxLen = 24) {
    let s = String(raw || "")
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/[#>*_`~|\r\n]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    s = s.replace(/^[：:，,。.？?！!、\-—「」"'（）()【】\[\]\s]+/, "");
    s = s.replace(/[：:，,。.？?！!、\-—「」"'\s]+$/, "");
    if (!s) return "";
    if (s.length > maxLen) {
      s = s.slice(0, maxLen).replace(/[，,、：:；;\-—\s]+$/, "") + "…";
    }
    return s;
  }

  extractAssistantTitleTag(md) {
    const raw = String(md || "").replace(/\r\n?/g, "\n").trim();
    if (!raw) return { title: "", body: "" };
    const lines = raw.split("\n");
    const lineTagRe = /^(?:#{1,6}\s+)?[【\[]\s*(?:标题|主题|主題|大纲标题|Title)\s*[:：]\s*([^】\]\n]{2,48}?)\s*[】\]]\s*$/i;
    const inlineTagRe = /^[【\[]\s*(?:标题|主题|主題|大纲标题|Title)\s*[:：]\s*([^】\]\n]{2,48}?)\s*[】\]]\s*/i;
    const nonEmpty = [];
    let inFence = false;
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*(?:```|~~~)/.test(lines[i])) {
        inFence = !inFence;
        continue;
      }
      if (!inFence && lines[i].trim()) nonEmpty.push(i);
    }
    const checkIdx = Array.from(new Set([...nonEmpty.slice(0, 3), ...nonEmpty.slice(-2)]));
    for (const idx of checkIdx) {
      const m = lines[idx].trim().match(lineTagRe);
      if (m) {
        const title = this.cleanHeadingCandidate(m[1], 28);
        const nextLines = lines.slice(0, idx).concat(lines.slice(idx + 1));
        const body = nextLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
        if (title) return { title, body };
      }
    }
    if (nonEmpty.length > 0) {
      const firstIdx = nonEmpty[0];
      const m2 = lines[firstIdx].match(inlineTagRe);
      if (m2) {
        const title = this.cleanHeadingCandidate(m2[1], 28);
        lines[firstIdx] = lines[firstIdx].slice(m2[0].length).trim();
        const body = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
        if (title) return { title, body };
      }
    }
    return { title: "", body: raw };
  }

  demoteHeadingsToH3(md) {
    const lines = String(md || "").replace(/\r\n?/g, "\n").split("\n");
    let inFence = false;
    let minLvl = null;
    for (const line of lines) {
      if (/^\s*(?:```|~~~)/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const m = line.match(/^(#{1,6})\s+\S/);
      if (m) {
        const lvl = m[1].length;
        if (minLvl === null || lvl < minLvl) minLvl = lvl;
      }
    }
    if (minLvl === null || minLvl >= 3) return lines.join("\n");
    const shift = 3 - minLvl;
    inFence = false;
    return lines.map((line) => {
      if (/^\s*(?:```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      return line.replace(/^(#{1,6})(\s+\S)/, (_, hashes, rest) => "#".repeat(Math.min(6, hashes.length + shift)) + rest);
    }).join("\n");
  }

  extractTitleFromAssistantBody(assistantMd) {
    const raw = String(assistantMd || "").replace(/\r\n?/g, "\n").trim();
    if (!raw) return "";
    const lines = raw.split("\n");
    let inFence = false;
    for (const line of lines) {
      if (/^\s*(?:```|~~~)/.test(line)) { inFence = !inFence; continue; }
      if (inFence) continue;
      const hm = line.match(/^#{1,6}\s+(.+)$/);
      if (hm) {
        const stripped = hm[1].replace(/^(?:[一二三四五六七八九十]+、|\d+[.、)）]\s*)/, "").trim();
        const cand = this.cleanHeadingCandidate(stripped, 24);
        if (cand.length >= 3) return cand;
      }
    }
    inFence = false;
    for (const line of lines) {
      if (/^\s*(?:```|~~~)/.test(line)) { inFence = !inFence; continue; }
      if (inFence) continue;
      const t = line.trim();
      if (!t || t === "---" || t.startsWith("|") || t.startsWith("![") || t.startsWith("$$")) continue;
      let s = t.replace(/^[-*+]\s+/, "").replace(/^\d+[.、]\s+/, "");
      s = s.replace(/^(?:好的|没问题|当然|可以|明白|是的|对的|下面|这里|我们|我已|已将|已把|已经)[，,：:\s]*/i, "");
      const firstClause = s.split(/[。！？!?\n]/)[0] || s;
      const cand = this.cleanHeadingCandidate(firstClause, 24);
      if (cand.length >= 3) return cand;
    }
    return "";
  }

  deriveSmartRoundTitle(userMd, assistantMd = "") {
    const tagRes = this.extractAssistantTitleTag(assistantMd);
    if (tagRes.title) return tagRes.title;
    const u = String(userMd || "").replace(/\r\n?/g, "\n").trim();
    if (!u) return this.extractTitleFromAssistantBody(tagRes.body) || "对话记录";

    // Context-injected question: 来自《...》...
    if (/^来自《[^》]+》/.test(u)) {
      const lines = u.split("\n");
      const headerLine = lines[0] || "";
      const restAll = lines.slice(1).join("\n").trim();
      let quoted = "";
      let afterQuote = "";
      const qStart = restAll.indexOf("「");
      if (qStart !== -1) {
        const qEnd = restAll.lastIndexOf("」");
        if (qEnd > qStart) {
          quoted = restAll.slice(qStart + 1, qEnd).trim();
          afterQuote = restAll.slice(qEnd + 1).trim();
        }
      }
      let quotedTerm = "";
      if (quoted) {
        const qFirst = quoted.split(/\n/)[0].trim();
        const qSeg = qFirst.split(/[。！？!?]/)[0].trim();
        const qHead = qSeg.length > 14 ? qSeg.split(/[：:，,（(]/)[0].trim() : qSeg;
        quotedTerm = this.cleanHeadingCandidate(qHead, 14);
      }
      if (!quotedTerm) {
        const bcParts = headerLine.replace(/（[^）]*）\s*$/, "").split(">").map((x) => x.trim()).filter(Boolean);
        const lastBc = bcParts.length > 1 ? bcParts[bcParts.length - 1] : headerLine.replace(/^来自《|》.*$/g, "");
        quotedTerm = this.cleanHeadingCandidate(lastBc.replace(/^(?:[一二三四五六七八九十]+、|\d+[.、]\s*)/, ""), 14);
      }
      if (afterQuote) {
        let aq = afterQuote.split(/\n/)[0].trim();
        aq = aq.replace(/^(?:请问|请帮我|帮我|请你|请|麻烦|我想问一下|问一下|能不能)[，,\s]*/i, "");
        const refersDeictic = /这段|这个|这句|这些|上面|此处|它|这里/.test(aq) || aq.length <= 8;
        if (!refersDeictic && aq.length >= 6) {
          const direct = this.cleanHeadingCandidate(aq.split(/[。！？!?]/)[0], 24);
          if (direct) return direct;
        }
        let action = "";
        if (/底层机制|机制/.test(aq)) action = "底层机制";
        else if (/对比|区别|鉴别/.test(aq)) action = "易混对比";
        else if (/什么意思|含义|解释|理解/.test(aq)) action = "含义解析";
        else if (/为什么|原因|为啥/.test(aq)) action = "原因解析";
        else if (/怎么记|记忆|口诀/.test(aq)) action = "记忆梳理";
        else action = this.cleanHeadingCandidate(aq.replace(/这段|这个|这句/g, "").split(/[。！？!?，,]/)[0], 10);
        if (quotedTerm && action) return this.cleanHeadingCandidate(`${quotedTerm}：${action}`, 26);
        if (quotedTerm) return quotedTerm;
        if (action) return action;
      }
      if (quotedTerm) return quotedTerm;
    }

    const firstLine = u.split(/\n/).map((l) => l.trim()).find(Boolean) || u;
    const shortFollowUpRe = /^(?:1|继续|好的|好|行|可以|需要|不需要|为什么|为啥|怎么|展开|详细|举例|扫一遍|再说|然后呢|还有吗|明白|懂了|收到|是的|对|嗯|ok|yes|continue|more|why)$/i;
    const cleanFirst = this.cleanHeadingCandidate(firstLine, 26);
    if ((cleanFirst.length <= 6 || shortFollowUpRe.test(cleanFirst)) && tagRes.body) {
      const fromAi = this.extractTitleFromAssistantBody(tagRes.body);
      if (fromAi) return fromAi;
    }
    let q = firstLine.replace(/^(?:请问|请帮我|帮我|请你|请|麻烦|我想问一下|问一下|给我|能不能)[，,\s]*/i, "");
    const qClause = q.split(/[。！？!?\n]/)[0] || q;
    q = qClause.replace(/[吗呢啊呀吧嘛]+$/, "").trim();
    const finalTitle = this.cleanHeadingCandidate(q || cleanFirst, 24);
    return finalTitle || this.extractTitleFromAssistantBody(tagRes.body) || "对话记录";
  }

  formatUserQuoteBlock(userMd) {
    const lines = String(userMd || "").replace(/\r\n?/g, "\n").trim().split("\n");
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const safeLine = lines[i].replace(/^#{1,6}\s+/, "");
      if (i === 0) out.push("> 问：" + safeLine);
      else if (safeLine.trim() === "") out.push(">");
      else out.push("> " + safeLine);
    }
    return out.join("\n");
  }

  localFormatMessageBlock(m, service = "gemini", pairedAssistant = null) {
    const h = this.localHashMsg(m.role, m.markdown);
    if (m.role === "user") {
      const roundTitle = this.deriveSmartRoundTitle(m.markdown, pairedAssistant ? pairedAssistant.markdown : "");
      const quoted = this.formatUserQuoteBlock(m.markdown);
      return `\n\n<!-- oc-msg:user:${h} -->\n\n---\n\n## ${roundTitle}\n\n${quoted}\n`;
    }
    const { body } = this.extractAssistantTitleTag(m.markdown);
    const demoted = this.demoteHeadingsToH3(body).trim();
    return `\n\n<!-- oc-msg:assistant:${h} -->\n\n${demoted}\n`;
  }

  localFormatMessageSequence(allMessages, indices, service = "gemini") {
    let out = "";
    for (const idx of indices) {
      const m = allMessages[idx];
      if (!m) continue;
      const pairedAssistant = (m.role === "user" && idx + 1 < allMessages.length && allMessages[idx + 1].role === "assistant")
        ? allMessages[idx + 1]
        : null;
      out += this.localFormatMessageBlock(m, service, pairedAssistant);
    }
    return out;
  }

  localParseSeenFromFile(text) {
    const raw = String(text || "");
    if (raw.includes("<!-- oc-msg:")) {
      const out = [];
      const re = /<!-- oc-msg:(?:user|assistant):([0-9a-f]{16}) -->/g;
      let m;
      while ((m = re.exec(raw)) !== null) out.push(m[1]);
      return out;
    }
    let body = raw.replace(/^---\n[\s\S]*?\n---\n/, "");
    body = body.replace(/^\s*# [^\n]*\n/, "");
    const parts = body.split(/\n\n---\n\n(?=## (?:You|Gemini|ChatGPT)\n\n)/);
    const out = [];
    for (const part of parts) {
      const p = part.replace(/^\n+|\n+$/g, "");
      const m = p.match(/^## (You|Gemini|ChatGPT)\n\n([\s\S]*)$/);
      if (!m) continue;
      const role = m[1] === "You" ? "user" : "assistant";
      const md = this.cleanMessageMarkdown(role, m[2]);
      if (md) out.push(this.localHashMsg(role, md));
    }
    return out;
  }

  localSplitFileBlocks(text) {
    const raw = this.stripVolumeFooter(String(text || ""));
    if (raw.includes("<!-- oc-msg:")) {
      const parts = raw.split(/(?=\n\n<!-- oc-msg:(?:user|assistant):[0-9a-f]{16} -->\n\n)/);
      const header = parts[0] || "";
      const blocks = parts.slice(1);
      const msgs = [];
      for (const block of blocks) {
        const m = block.match(/^\n\n<!-- oc-msg:(user|assistant):([0-9a-f]{16}) -->\n\n([\s\S]*)$/);
        if (!m) return { header, blocks, msgs: null };
        msgs.push({ role: m[1], hash: m[2], markdown: m[3].trim() });
      }
      return { header, blocks, msgs };
    }
    const parts = raw.split(/(?=\n\n---\n\n## (?:You|Gemini|ChatGPT)\n\n)/);
    const header = parts[0] || "";
    const blocks = parts.slice(1);
    const msgs = [];
    for (const block of blocks) {
      const m = block.match(/^\n\n---\n\n## (You|Gemini|ChatGPT)\n\n([\s\S]*)$/);
      if (!m) return { header, blocks, msgs: null };
      const role = m[1] === "You" ? "user" : "assistant";
      const md = this.cleanMessageMarkdown(role, m[2]);
      if (!md) return { header, blocks, msgs: null };
      msgs.push({ role, hash: this.localHashMsg(role, md), markdown: md });
    }
    return { header, blocks, msgs };
  }

  localAnalyzeNewMessages(stored, current, currentLengths = null) {
    const empty = { prependIndices: [], appendIndices: [], replaceFrom: 0, replaceCurrentStart: 0 };
    if (!current.length) return empty;
    if (!stored.length) return { ...empty, appendIndices: current.map((_, i) => i) };
    if (stored.length === current.length && stored.every((v, i) => v === current[i])) return empty;

    // 1. Check if current is already a contiguous subwindow of stored (partial render after refresh)
    if (current.length <= stored.length) {
      for (let s = 0; s <= stored.length - current.length; s++) {
        let ok = true;
        for (let k = 0; k < current.length; k++) {
          if (stored[s + k] !== current[k]) { ok = false; break; }
        }
        if (ok) return empty;
      }
    }

    // 2. Common prefix match (most common case: normal conversation growth or regenerated last answer)
    let p = 0;
    while (p < stored.length && p < current.length && stored[p] === current[p]) p++;
    if (p === stored.length) {
      const appendIndices = [];
      for (let j = p; j < current.length; j++) appendIndices.push(j);
      return { ...empty, appendIndices };
    }
    if (p > 0) {
      return { prependIndices: [], appendIndices: [], replaceFrom: p, replaceCurrentStart: p };
    }

    // 3. Suffix of stored matches prefix of current (virtualized/windowed DOM + new tail messages)
    for (let overlap = Math.min(stored.length, current.length); overlap >= 1; overlap--) {
      let ok = true;
      for (let k = 0; k < overlap; k++) {
        if (stored[stored.length - overlap + k] !== current[k]) { ok = false; break; }
      }
      if (ok) {
        const appendIndices = [];
        for (let j = overlap; j < current.length; j++) appendIndices.push(j);
        return { ...empty, appendIndices };
      }
    }

    // 4. Stored prefix appears later in current (user scrolled up & loaded older history)
    for (let offset = 1; offset < current.length; offset++) {
      if (current[offset] !== stored[0]) continue;
      let m = 0;
      while (m < stored.length && offset + m < current.length && stored[m] === current[offset + m]) m++;
      const strongSingle = m === 1 && (stored.length === 1 || (currentLengths && currentLengths[offset] >= 12));
      if (m === stored.length || (offset + m === current.length && (m >= 2 || strongSingle))) {
        const prependIndices = [];
        for (let j = 0; j < offset; j++) prependIndices.push(j);
        const appendIndices = [];
        for (let j = offset + m; j < current.length; j++) appendIndices.push(j);
        return { prependIndices, appendIndices, replaceFrom: 0, replaceCurrentStart: 0 };
      }
    }

    // 5. Fallback: find last anchor from stored in current
    for (let i = stored.length - 1; i >= 0; i--) {
      const idx = current.lastIndexOf(stored[i]);
      if (idx !== -1) {
        if (idx === current.length - 1) return empty;
        if (i < stored.length - 1 && (stored.length - 1 - i) <= 4 && idx < current.length - 1) {
          return { prependIndices: [], appendIndices: [], replaceFrom: i + 1, replaceCurrentStart: idx + 1 };
        }
        const appendIndices = [];
        for (let j = idx + 1; j < current.length; j++) appendIndices.push(j);
        return { ...empty, appendIndices };
      }
    }

    return { ...empty, appendIndices: current.map((_, i) => i) };
  }

  localFindFileByChatId(folder, chatId) {
    if (!fs.existsSync(folder)) return null;
    const needles = [`chat_id: "${chatId}"`, `chat_id: ${chatId}`];
    const candidates = [];
    const walk = (dir, depth) => {
      if (depth > 2 || !fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === "历史卷" || depth === 1) walk(full, depth + 1);
        } else if (entry.isFile() && entry.name.endsWith(".md")) {
          candidates.push(full);
        }
      }
    };
    walk(folder, 0);
    candidates.sort();
    let bestVolFile = null;
    let bestVolNum = -1;
    let fallbackFile = null;
    for (const full of candidates) {
      const f = path.basename(full);
      try {
        const head = fs.readFileSync(full, "utf8").slice(0, 3000);
        if (!needles.some((n) => head.includes(n))) continue;
        if (/^volume_role:\s*["']?index["']?\s*$/m.test(head) || /（总索引）\.md$/.test(f)) continue;
        const vm = head.match(/^volume:\s*(\d+)\s*$/m);
        if (vm) {
          const vn = Number(vm[1]);
          if (vn > bestVolNum) {
            bestVolNum = vn;
            bestVolFile = full;
          }
        } else if (!fallbackFile) {
          fallbackFile = full;
        }
      } catch (e) {}
    }
    return bestVolFile || fallbackFile;
  }

  localUniquePath(folder, filename) {
    let clean = String(filename || "").replace(/[\\/:*?"<>|#^\[\]\r\n]/g, " ").replace(/\s+/g, " ").trim() || "Gemini Chat.md";
    if (!clean.toLowerCase().endsWith(".md")) clean += ".md";
    let target = path.join(folder, clean);
    const stem = clean.slice(0, -3);
    let i = 2;
    while (fs.existsSync(target)) {
      target = path.join(folder, `${stem} (${i}).md`);
      i++;
    }
    return target;
  }

  localWriteAtomic(filePath, text) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = filePath + ".tmp";
    fs.writeFileSync(tmp, text, "utf8");
    fs.renameSync(tmp, filePath);
  }

  toVaultRelPath(absPath) {
    const base = this.app?.vault?.adapter?.basePath;
    if (!base || !absPath) return "";
    const rel = path.relative(base, absPath);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return "";
    return rel.split(path.sep).join("/");
  }

  snapshotSingleMarkdownView(view) {
    if (!view || !(view instanceof MarkdownView)) return null;
    const mode = view.getMode ? view.getMode() : "source";
    const previewScroller = view.containerEl?.querySelector?.(".markdown-preview-view") || null;
    const cmScroller = view.editor?.cm?.scrollDOM || null;
    const previewTop = previewScroller ? previewScroller.scrollTop : null;
    const cmTop = cmScroller ? cmScroller.scrollTop : null;
    let editorScroll = null;
    let cursor = null;
    let viewScroll = null;
    try {
      if (view.editor && typeof view.editor.getScrollInfo === "function") editorScroll = view.editor.getScrollInfo();
      if (view.editor && typeof view.editor.getCursor === "function") cursor = view.editor.getCursor();
      if (view.currentMode && typeof view.currentMode.getScroll === "function") viewScroll = view.currentMode.getScroll();
    } catch (_) {}
    return { view, mode, previewTop, cmTop, editorScroll, cursor, viewScroll, ts: Date.now() };
  }

  captureOpenViewScrolls(vaultRelPath) {
    if (!vaultRelPath) return [];
    const snaps = [];
    const leaves = this.app.workspace.getLeavesOfType("markdown") || [];
    for (const leaf of leaves) {
      const view = leaf?.view;
      if (!view || !view.file || view.file.path !== vaultRelPath) continue;
      const snap = this.snapshotSingleMarkdownView(view);
      if (snap) snaps.push(snap);
    }
    return snaps;
  }

  restoreOpenViewScrolls(snapshots, { onlyIfJumpedToTop = false } = {}) {
    if (!Array.isArray(snapshots) || !snapshots.length) return;
    const timers = [];
    let cancelled = false;
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      for (const id of timers) window.clearTimeout(id);
      window.removeEventListener("wheel", cancel, true);
      window.removeEventListener("touchstart", cancel, true);
      window.removeEventListener("pointerdown", cancel, true);
      window.removeEventListener("keydown", cancel, true);
    };
    window.addEventListener("wheel", cancel, { capture: true, passive: true });
    window.addEventListener("touchstart", cancel, { capture: true, passive: true });
    window.addEventListener("pointerdown", cancel, { capture: true, passive: true });
    window.addEventListener("keydown", cancel, { capture: true, passive: true });

    const applyOnce = () => {
      if (cancelled) return;
      for (const snap of snapshots) {
        const view = snap.view;
        if (!view || !view.containerEl || !view.containerEl.isConnected) continue;
        const mode = view.getMode ? view.getMode() : snap.mode;
        if (mode === "preview") {
          const scroller = view.containerEl.querySelector(".markdown-preview-view");
          if (scroller && typeof snap.previewTop === "number" && snap.previewTop > 20) {
            if (!onlyIfJumpedToTop || scroller.scrollTop < 24 || Math.abs(scroller.scrollTop - snap.previewTop) > 120) {
              scroller.scrollTop = snap.previewTop;
            }
          } else if (typeof snap.viewScroll === "number" && snap.viewScroll > 1 && view.currentMode && typeof view.currentMode.applyScroll === "function") {
            const curScroll = typeof view.currentMode.getScroll === "function" ? view.currentMode.getScroll() : 0;
            if (!onlyIfJumpedToTop || curScroll < 1) {
              try { view.currentMode.applyScroll(snap.viewScroll); } catch (_) {}
            }
          }
        } else {
          const cmScroller = view.editor?.cm?.scrollDOM;
          if (cmScroller && typeof snap.cmTop === "number" && snap.cmTop > 20) {
            if (!onlyIfJumpedToTop || cmScroller.scrollTop < 24 || Math.abs(cmScroller.scrollTop - snap.cmTop) > 120) {
              cmScroller.scrollTop = snap.cmTop;
            }
          } else if (snap.editorScroll && snap.editorScroll.top > 20 && view.editor && typeof view.editor.scrollTo === "function") {
            try { view.editor.scrollTo(snap.editorScroll.left || 0, snap.editorScroll.top); } catch (_) {}
          }
          if (snap.cursor && (snap.cursor.line > 0 || snap.cursor.ch > 0) && view.editor && typeof view.editor.getCursor === "function" && typeof view.editor.setCursor === "function") {
            try {
              const cur = view.editor.getCursor();
              if (cur && cur.line === 0 && cur.ch === 0) {
                const lineCount = typeof view.editor.lineCount === "function" ? view.editor.lineCount() : snap.cursor.line + 1;
                view.editor.setCursor({ line: Math.min(snap.cursor.line, Math.max(0, lineCount - 1)), ch: snap.cursor.ch });
              }
            } catch (_) {}
          }
        }
      }
    };

    for (const delay of [0, 35, 110, 240, 440]) {
      timers.push(window.setTimeout(applyOnce, delay));
    }
    timers.push(window.setTimeout(cancel, 650));
  }

  setupGeminiScrollGuard() {
    const recordView = (view) => {
      if (!view || !(view instanceof MarkdownView) || !view.file) return;
      if (!view.file.path.startsWith("AI Notes/Gemini/") && !view.file.path.startsWith("AI Notes/ChatGPT/")) return;
      const snap = this.snapshotSingleMarkdownView(view);
      if (!snap) return;
      const curTop = snap.mode === "preview" ? (snap.previewTop || 0) : (snap.cmTop || (snap.editorScroll && snap.editorScroll.top) || 0);
      const prev = this.geminiViewScrollCache.get(view);
      // Don't overwrite a valid scrolled-down position with a sudden jump-to-0 right after a disk modify
      if (curTop < 16 && prev && Date.now() - prev.ts < 800) {
        const prevTop = prev.mode === "preview" ? (prev.previewTop || 0) : (prev.cmTop || (prev.editorScroll && prev.editorScroll.top) || 0);
        if (prevTop > 80) return;
      }
      this.geminiViewScrollCache.set(view, snap);
    };

    this.registerDomEvent(document, "scroll", (ev) => {
      const t = ev.target;
      if (!(t instanceof Element)) return;
      if (!t.classList.contains("markdown-preview-view") && !t.classList.contains("cm-scroller")) return;
      const leaves = this.app.workspace.getLeavesOfType("markdown") || [];
      for (const leaf of leaves) {
        const v = leaf?.view;
        if (v && v.containerEl && v.containerEl.contains(t)) {
          recordView(v);
          break;
        }
      }
    }, { capture: true, passive: true });

    this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => {
      if (leaf?.view) recordView(leaf.view);
    }));

    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (!file || !file.path || (!file.path.startsWith("AI Notes/Gemini/") && !file.path.startsWith("AI Notes/ChatGPT/")) || !file.path.endsWith(".md")) return;
      if (Date.now() < (this.geminiScrollGuardUntil.get(file.path) || 0)) return;
      const leaves = this.app.workspace.getLeavesOfType("markdown") || [];
      const snaps = [];
      for (const leaf of leaves) {
        const view = leaf?.view;
        if (!view || !view.file || view.file.path !== file.path) continue;
        const cached = this.geminiViewScrollCache.get(view) || this.snapshotSingleMarkdownView(view);
        if (!cached) continue;
        const savedTop = cached.mode === "preview" ? (cached.previewTop || 0) : (cached.cmTop || (cached.editorScroll && cached.editorScroll.top) || 0);
        if (savedTop > 40 || (cached.viewScroll && cached.viewScroll > 2)) {
          snaps.push(cached);
        }
      }
      if (snaps.length) {
        this.restoreOpenViewScrolls(snaps, { onlyIfJumpedToTop: true });
      }
    }));
  }

  async writeVaultMarkdownPreservingScroll(filePath, text) {
    const relPath = this.toVaultRelPath(filePath);
    const snapshots = relPath ? this.captureOpenViewScrolls(relPath) : [];
    if (relPath) {
      this.geminiScrollGuardUntil.set(relPath, Date.now() + 2000);
    }
    const tfile = relPath ? this.app.vault.getAbstractFileByPath(relPath) : null;
    if (tfile && typeof this.app.vault.modify === "function") {
      await this.app.vault.modify(tfile, text);
    } else {
      this.localWriteAtomic(filePath, text);
    }
    if (snapshots.length) {
      this.restoreOpenViewScrolls(snapshots);
    }
  }

  stripMarkdownAsterisks(md) {
    const lines = String(md || "").replace(/\r\n?/g, "\n").split("\n");
    let inFence = false;
    let inMath = false;
    const out = lines.map((line) => {
      if (/^\s*(?:```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      if (/^\s*\$\$\s*$/.test(line)) {
        inMath = !inMath;
        return line;
      }
      if (inMath) return line;
      if (line.indexOf("*") === -1) return line;
      const src = line.replace(/^(\s*)\*(\s+)/, "$1-$2");
      if (src.indexOf("*") === -1) return src;
      const parts = src.split(/(`+[^`]*?`+|\$\$[^$]*?\$\$|\$(?:\\.|[^$\n])+?\$)/g);
      for (let p = 0; p < parts.length; p += 2) {
        let seg = parts[p];
        if (!seg || seg.indexOf("*") === -1) continue;
        seg = seg.replace(/\*{2,}/g, "");
        let prev;
        do {
          prev = seg;
          seg = seg.replace(/\*([^\s*](?:[^*\n]*?[^\s*])?)\*/g, "$1");
        } while (seg !== prev);
        parts[p] = seg;
      }
      return parts.join("");
    });
    return out.join("\n").trim();
  }

  isAiTitleConfigured() {
    if (this.settings.aiTitleEnabled === false) return false;
    if (this.getAiTitleProvider() === "opencode") return true;
    return String(this.settings.aiTitleApiKey || "").trim().length > 0;
  }

  getAiTitleProvider() {
    return this.settings.aiTitleProvider === "google" ? "google" : "opencode";
  }

  resolveOpencodeBinary() {
    const expand = (p) => {
      const s = String(p || "").trim();
      if (!s) return "";
      if (s === "~") return os.homedir();
      if (s.startsWith("~/")) return path.join(os.homedir(), s.slice(2));
      return s;
    };
    const explicit = expand(this.settings.aiTitleOpencodePath);
    const candidates = [];
    if (explicit) candidates.push(explicit);
    candidates.push(
      path.join(os.homedir(), ".local/bin/opencode"),
      "/opt/homebrew/bin/opencode",
      "/usr/local/bin/opencode",
      "/Users/mac/.local/bin/opencode"
    );
    try {
      const nvmDir = path.join(os.homedir(), ".nvm/versions/node");
      if (fs.existsSync(nvmDir)) {
        for (const name of fs.readdirSync(nvmDir).sort().reverse()) {
          candidates.push(path.join(nvmDir, name, "bin/opencode"));
        }
      }
    } catch (e) {}
    for (const c of candidates) {
      try {
        if (c && fs.existsSync(c)) return c;
      } catch (e) {}
    }
    return "opencode";
  }

  buildAiTitlePrompt(userMd, assistantMd) {
    const u = String(userMd || "").replace(/\r\n?/g, "\n").trim().slice(0, 500);
    const a = String(assistantMd || "").replace(/\r\n?/g, "\n").trim().slice(0, 700);
    return [
      "请为下面这轮问答提炼一个极简中文大纲跳转标签（供窄侧边栏一眼扫读定位）。",
      "严格要求：",
      "1. 长度必须控制在 4 到 10 个字（绝不超过 12 字），越短越准越好，像书签标签而不是句子。",
      "2. 只保留 1 个核心术语 + 关键焦点，如「Y轴角命名」「NP-FH面角P点」「基托伸展范围」「分段测量法」「II类2分类内倾机制」。",
      "3. 彻底删掉冗余学科前缀（如「正畸头影测量中」）和虚词尾巴（如「的分析」「解析」「辨析」「原因」「探讨」「机制分析」「关于」「请问」）。",
      "4. 只输出标题纯文本，不加引号、书名号、序号、标点或解释。",
      "",
      "【用户提问】",
      u || "（空）",
      "",
      "【AI 回答摘要】",
      a || "（暂无）"
    ].join("\n");
  }

  runOpencodeTitleOnce(binary, model, prompt, timeoutMs = 45000) {
    return new Promise((resolve, reject) => {
      const args = [
        "run",
        "--model", model,
        "--format", "json",
        "--archived",
        "--title", "AI标题生成",
        prompt
      ];
      const env = { ...process.env };
      const binDir = binary && binary.includes(path.sep) ? path.dirname(binary) : "";
      if (binDir) {
        const parts = String(env.PATH || "").split(path.delimiter).filter(Boolean);
        if (!parts.includes(binDir)) env.PATH = `${binDir}${path.delimiter}${env.PATH || ""}`;
      }
      try {
        execFile(
          binary,
          args,
          { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, cwd: os.tmpdir(), env, encoding: "utf8" },
          (err, stdout, stderr) => {
            const extractEventError = () => {
              let msg = "";
              for (const line of String(stdout || "").split(/\r?\n/)) {
                const s = line.trim();
                if (!s) continue;
                try {
                  const obj = JSON.parse(s);
                  if (obj && obj.type === "error") {
                    const m = obj.error && (obj.error.message || obj.error.type);
                    if (m) msg = String(m);
                  }
                } catch (_) {}
              }
              return msg;
            };
            if (err) {
              const evMsg = extractEventError();
              const extra = evMsg || String(stderr || "").trim().split(/\r?\n/).slice(-2).join(" ").trim();
              if (err.killed || err.signal === "SIGTERM") {
                return reject(new Error("本地 opencode 标题生成超时"));
              }
              return reject(new Error(`${extra || err.message || "opencode 调用失败"}`.slice(0, 240)));
            }
            const textParts = [];
            let jsonLines = 0;
            for (const line of String(stdout || "").split(/\r?\n/)) {
              const s = line.trim();
              if (!s) continue;
              try {
                const obj = JSON.parse(s);
                jsonLines++;
                if (obj && obj.type === "text" && obj.part && typeof obj.part.text === "string") {
                  textParts.push(obj.part.text);
                }
              } catch (_) {}
            }
            let raw = textParts.join("\n").trim();
            if (!raw && jsonLines === 0) raw = String(stdout || "").trim();
            if (!raw) {
              const extra = extractEventError() || String(stderr || "").trim().slice(0, 200);
              return reject(new Error(`opencode 未返回标题${extra ? `：${extra}` : ""}`));
            }
            resolve(raw);
          }
        );
      } catch (err) {
        reject(err);
      }
    });
  }

  async requestAiTitleFromOpencode(prompt) {
    const binary = this.resolveOpencodeBinary();
    const primary = String(this.settings.aiTitleOpencodeModel || "").trim() || OPENCODE_FREE_TITLE_MODELS[0];
    const models = [primary];
    for (const m of OPENCODE_FREE_TITLE_MODELS) {
      if (models.length >= 3) break;
      if (!models.includes(m)) models.push(m);
    }
    const errors = [];
    for (const model of models) {
      try {
        const raw = await this.runOpencodeTitleOnce(binary, model, prompt);
        const firstLine = raw.split(/\r?\n/).map((s) => s.trim()).find(Boolean) || "";
        const cleaned = this.cleanHeadingCandidate(firstLine.replace(/^(?:标题|主题)[:：]\s*/i, ""), 14);
        if (cleaned) return cleaned;
        errors.push(`${model}: 未返回有效标题文本`);
      } catch (err) {
        const msg = String((err && err.message) || err).slice(0, 180);
        errors.push(`${model}: ${msg}`);
        console.warn(`[ask-gemini] opencode title failed (${model}):`, msg);
      }
    }
    throw new Error(errors.join("；"));
  }

  async requestAiTitleFromGoogle(userMd, assistantMd, prompt) {
    const apiKey = String(this.settings.aiTitleApiKey || "").trim();
    if (!apiKey) throw new Error("未填写 Google AI Studio API Key");
    let model = String(this.settings.aiTitleModel || "gemini-3.5-flash-lite").trim() || "gemini-3.5-flash-lite";
    const baseUrl = (String(this.settings.aiTitleBaseUrl || "https://generativelanguage.googleapis.com").trim() || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");

    const sendReq = async (targetModel, minimal = false) => {
      const url = `${baseUrl}/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const bodyObj = minimal
        ? { contents: [{ parts: [{ text: prompt }] }] }
        : {
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 256 }
          };
      return await requestUrl({
        url,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyObj),
        throw: false
      });
    };

    let resp = await sendReq(model, false);
    if (resp && resp.status === 404) {
      const recMatch = String(resp.text || "").match(/use\s+models\/([a-zA-Z0-9._-]+)/i);
      if (recMatch && recMatch[1] && recMatch[1] !== model) {
        model = recMatch[1];
        this.settings.aiTitleModel = model;
        void this.saveSettings();
        resp = await sendReq(model, false);
      }
    }
    if (resp && resp.status === 400) {
      resp = await sendReq(model, true);
    }
    for (const waitMs of [2500, 5000]) {
      if (!resp || resp.status === 429 || (resp.status >= 500 && resp.status < 600)) {
        await new Promise((r) => window.setTimeout(r, waitMs));
        resp = await sendReq(model, false);
      } else {
        break;
      }
    }
    if (!resp || resp.status < 200 || resp.status >= 300) {
      let errMsg = `HTTP ${resp ? resp.status : "unknown"}`;
      try {
        const j = resp && resp.json ? resp.json : JSON.parse((resp && resp.text) || "{}");
        if (j && j.error && j.error.message) errMsg = `${errMsg}: ${j.error.message}`;
      } catch (_) {}
      throw new Error(errMsg);
    }
    const data = resp.json || JSON.parse(resp.text || "{}");
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const rawText = parts
      .filter((p) => p && !p.thought && typeof p.text === "string")
      .map((p) => p.text)
      .join(" ")
      .trim();
    const firstLine = rawText.split(/\r?\n/).map((s) => s.trim()).find(Boolean) || "";
    const cleaned = this.cleanHeadingCandidate(firstLine.replace(/^(?:标题|主题)[:：]\s*/i, ""), 14);
    if (!cleaned) throw new Error("模型未返回有效标题文本");
    return cleaned;
  }

  async requestAiRoundTitle(userMd, assistantMd = "", { throwOnError = false } = {}) {
    const prompt = this.buildAiTitlePrompt(userMd, assistantMd);
    const provider = this.getAiTitleProvider();
    const hasGoogleKey = String(this.settings.aiTitleApiKey || "").trim().length > 0;
    const backends = provider === "google"
      ? [hasGoogleKey ? "google" : null, "opencode"]
      : ["opencode", hasGoogleKey ? "google" : null];
    const errors = [];
    for (const backend of backends) {
      if (!backend) continue;
      try {
        const title = backend === "google"
          ? await this.requestAiTitleFromGoogle(userMd, assistantMd, prompt)
          : await this.requestAiTitleFromOpencode(prompt);
        if (title) return title;
        errors.push(`${backend}: 未返回有效标题文本`);
      } catch (err) {
        const msg = String((err && err.message) || err);
        errors.push(`${backend}: ${msg}`);
        console.warn(`[ask-gemini] AI title backend ${backend} failed:`, msg);
      }
    }
    const combined = errors.join("；") || "未配置可用的标题生成后端";
    if (throwOnError) throw new Error(combined);
    console.warn("[ask-gemini] requestAiRoundTitle error:", combined);
    return "";
  }

  async patchRoundTitleInFile(filePath, userHash, newTitle, occurrenceIndex = 0) {
    if (!filePath || !userHash || !newTitle || !fs.existsSync(filePath)) return false;
    const safeTitle = String(newTitle).replace(/[\r\n]+/g, " ").trim();
    if (!safeTitle) return false;
    const relPath = this.toVaultRelPath(filePath);
    const tfile = relPath ? this.app.vault.getAbstractFileByPath(relPath) : null;
    let curText = "";
    if (tfile && typeof this.app.vault.read === "function") {
      curText = await this.app.vault.read(tfile);
    } else {
      curText = fs.readFileSync(filePath, "utf8");
    }
    const escHash = String(userHash).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(<!-- oc-msg:user:${escHash} -->\\n\\n---\\n\\n## )([^\\n]+)`, "g");
    const targetOcc = Math.max(0, Number(occurrenceIndex) || 0);
    let seenOcc = 0;
    let changed = false;
    const updated = curText.replace(re, (full, prefix, oldTitle) => {
      const curOcc = seenOcc++;
      if (curOcc !== targetOcc) return full;
      if (oldTitle.trim() === safeTitle) return full;
      changed = true;
      return prefix + safeTitle;
    });
    if (!changed || updated === curText) return false;
    await this.writeVaultMarkdownPreservingScroll(filePath, updated);
    this.refreshVolumeIndexForFile(filePath);
    return true;
  }

  extractRoundPairsFromMessages(messages, targetIndices = null) {
    if (!Array.isArray(messages) || !messages.length) return [];
    const occByUserIdx = new Map();
    const hashCounts = new Map();
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (!m || m.role !== "user" || !m.markdown) continue;
      const h = this.localHashMsg("user", m.markdown);
      const occ = hashCounts.get(h) || 0;
      hashCounts.set(h, occ + 1);
      occByUserIdx.set(i, occ);
    }
    const targetSet = Array.isArray(targetIndices) && targetIndices.length ? new Set(targetIndices) : null;
    const pickedUserIdx = new Set();
    if (targetSet) {
      for (const idx of targetSet) {
        const m = messages[idx];
        if (!m) continue;
        if (m.role === "user") {
          pickedUserIdx.add(idx);
        } else if (idx > 0 && messages[idx - 1] && messages[idx - 1].role === "user") {
          pickedUserIdx.add(idx - 1);
        }
      }
    } else {
      for (let i = 0; i < messages.length; i++) {
        if (messages[i] && messages[i].role === "user") pickedUserIdx.add(i);
      }
    }
    const pairs = [];
    const sortedIdx = Array.from(pickedUserIdx).sort((a, b) => a - b);
    for (const uIdx of sortedIdx) {
      const u = messages[uIdx];
      if (!u || !u.markdown) continue;
      const a = (uIdx + 1 < messages.length && messages[uIdx + 1] && messages[uIdx + 1].role === "assistant") ? messages[uIdx + 1] : null;
      pairs.push({
        userHash: this.localHashMsg("user", u.markdown),
        occurrenceIndex: occByUserIdx.get(uIdx) || 0,
        assistantHash: a ? this.localHashMsg("assistant", a.markdown) : "",
        userMd: u.markdown,
        assistantMd: a ? a.markdown : ""
      });
    }
    return pairs;
  }

  parseRoundPairsFromMarkdown(fileText) {
    const { msgs } = this.localSplitFileBlocks(fileText);
    if (!Array.isArray(msgs) || !msgs.length) return [];
    const pairs = [];
    const hashCounts = new Map();
    for (let i = 0; i < msgs.length; i++) {
      const cur = msgs[i];
      if (!cur || cur.role !== "user") continue;
      const occ = hashCounts.get(cur.hash) || 0;
      hashCounts.set(cur.hash, occ + 1);
      let uBody = String(cur.markdown || "");
      uBody = uBody.replace(/^---\s*\n+## [^\n]+\s*\n+/, "").trim();
      uBody = uBody
        .split("\n")
        .map((line, idx) => {
          let l = line.replace(/^>\s?/, "");
          if (idx === 0) l = l.replace(/^问[:：]\s*/, "");
          return l;
        })
        .join("\n")
        .trim();
      const next = (i + 1 < msgs.length && msgs[i + 1] && msgs[i + 1].role === "assistant") ? msgs[i + 1] : null;
      pairs.push({
        userHash: cur.hash,
        occurrenceIndex: occ,
        assistantHash: next ? next.hash : "",
        userMd: uBody,
        assistantMd: next ? String(next.markdown || "").trim() : ""
      });
    }
    return pairs;
  }

  enqueueAiTitlePairs(filePath, pairs, { force = false, delayMs = 250 } = {}) {
    if (!this.isAiTitleConfigured() || !filePath || !Array.isArray(pairs) || !pairs.length) return;
    for (const pair of pairs) {
      if (!pair || !pair.userHash || !pair.userMd) continue;
      if (!force && pair.assistantMd && this.extractAssistantTitleTag(pair.assistantMd).title) continue;
      const occ = pair.occurrenceIndex || 0;
      const key = `${filePath}::${pair.userHash}#${occ}::${pair.assistantHash || ""}`;
      if (!force && this.aiTitleDoneKeys.has(key)) continue;
      const existIdx = this.aiTitleQueue.findIndex((q) => q.filePath === filePath && q.userHash === pair.userHash && (q.occurrenceIndex || 0) === occ);
      const item = {
        filePath,
        userHash: pair.userHash,
        occurrenceIndex: occ,
        assistantHash: pair.assistantHash || "",
        userMd: pair.userMd,
        assistantMd: pair.assistantMd || "",
        key,
        delayMs
      };
      if (existIdx !== -1) this.aiTitleQueue[existIdx] = item;
      else this.aiTitleQueue.push(item);
    }
    this.scheduleAiNotesStatusRender();
    void this.processAiTitleQueue();
  }

  async processAiTitleQueue() {
    if (this.aiTitleRunning) return;
    this.aiTitleRunning = true;
    try {
      while (this.aiTitleQueue.length > 0) {
        const item = this.aiTitleQueue.shift();
        if (!item || !this.isAiTitleConfigured()) break;
        const relPath = this.beginAiNoteTitling(item.filePath);
        try {
          const title = await this.requestAiRoundTitle(item.userMd, item.assistantMd);
          if (title) {
            await this.patchRoundTitleInFile(item.filePath, item.userHash, title, item.occurrenceIndex || 0);
            this.aiTitleDoneKeys.add(item.key);
          }
        } finally {
          this.endAiNoteTitling(relPath);
        }
        if (this.aiTitleQueue.length > 0 && item.delayMs > 0) {
          await new Promise((r) => window.setTimeout(r, item.delayMs));
        }
      }
    } finally {
      this.aiTitleRunning = false;
      this.scheduleAiNotesStatusRender();
    }
  }

  async regenerateAiTitlesForFile(filePath, { showNotice = true, delayMs = 1200 } = {}) {
    if (!this.isAiTitleConfigured()) {
      if (showNotice) new Notice("请先在「Ask Gemini」设置中开启功能，并选择本地 opencode 免费模型（或填入 Google AI Studio API Key）", 4000);
      return { total: 0, updated: 0, failed: 0, failedRounds: [] };
    }
    if (!filePath || !fs.existsSync(filePath)) return { total: 0, updated: 0, failed: 0, failedRounds: [] };
    const relPath = this.toVaultRelPath(filePath);
    const tfile = relPath ? this.app.vault.getAbstractFileByPath(relPath) : null;
    const text = (tfile && typeof this.app.vault.read === "function")
      ? await this.app.vault.read(tfile)
      : fs.readFileSync(filePath, "utf8");
    const pairs = this.parseRoundPairsFromMarkdown(text);
    let updated = 0;
    let failed = 0;
    const failedRounds = [];
    const titlingRelPath = this.beginAiNoteTitling(filePath);
    try {
      for (let i = 0; i < pairs.length; i++) {
        const pair = pairs[i];
        const title = await this.requestAiRoundTitle(pair.userMd, pair.assistantMd);
        if (title) {
          const changed = await this.patchRoundTitleInFile(filePath, pair.userHash, title, pair.occurrenceIndex || 0);
          if (changed) updated++;
          this.aiTitleDoneKeys.add(`${filePath}::${pair.userHash}#${pair.occurrenceIndex || 0}::${pair.assistantHash || ""}`);
        } else {
          failed++;
          failedRounds.push(i + 1);
        }
        if (i + 1 < pairs.length && delayMs > 0) {
          await new Promise((r) => window.setTimeout(r, delayMs));
        }
      }
    } finally {
      this.endAiNoteTitling(titlingRelPath);
    }
    if (showNotice) {
      const failText = failed ? `（失败 ${failed}：第 ${failedRounds.join("、")} 轮）` : "";
      new Notice(`已完成《${path.basename(filePath, ".md")}》大纲标题重生成：更新 ${updated}/${pairs.length} 轮${failText}`, 4500);
    }
    return { total: pairs.length, updated, failed, failedRounds };
  }

  async regenerateAiTitlesForActiveFile() {
    const file = this.app.workspace.getActiveFile();
    if (!file || (!file.path.startsWith("AI Notes/Gemini/") && !file.path.startsWith("AI Notes/ChatGPT/"))) {
      new Notice("请先打开一篇 AI Notes/Gemini 或 AI Notes/ChatGPT 下的聊天记录文档", 3500);
      return;
    }
    const base = this.app?.vault?.adapter?.basePath;
    if (!base) return;
    const absPath = path.join(base, file.path);
    new Notice(`正在用 AI 重生成《${file.basename}》的大纲标题…`, 2500);
    await this.regenerateAiTitlesForFile(absPath, { showNotice: true, delayMs: 1200 });
  }

  async regenerateAllAiTitles() {
    if (this.aiTitleBatchRunning) {
      new Notice("已有历史标题重生成任务在后台运行，请稍候…", 2500);
      return;
    }
    if (!this.isAiTitleConfigured()) {
      new Notice("请先在「Ask Gemini」设置中开启功能，并选择本地 opencode 免费模型（或填入 Google AI Studio API Key）", 4000);
      return;
    }
    const folders = [this.getLocalSaveDir("gemini"), this.getLocalSaveDir("chatgpt")].filter((d) => d && fs.existsSync(d));
    const files = [];
    for (const dir of folders) {
      for (const name of fs.readdirSync(dir).sort()) {
        if (name.endsWith(".md") && !name.startsWith(".")) files.push(path.join(dir, name));
      }
    }
    if (!files.length) {
      new Notice("未找到本地 AI 聊天记录文档", 2800);
      return;
    }
    this.aiTitleBatchRunning = true;
    new Notice(`开始后台批量重生成 ${files.length} 篇历史聊天记录的大纲标题…`, 3200);
    let totalRounds = 0;
    let totalUpdated = 0;
    let totalFailed = 0;
    try {
      for (let idx = 0; idx < files.length; idx++) {
        const fp = files[idx];
        const res = await this.regenerateAiTitlesForFile(fp, { showNotice: false, delayMs: 1500 });
        totalRounds += res.total;
        totalUpdated += res.updated;
        totalFailed += res.failed;
        new Notice(`大纲标题进度 (${idx + 1}/${files.length})：《${path.basename(fp, ".md")}》更新 ${res.updated}/${res.total} 轮${res.failed ? `（失败 ${res.failed}）` : ""}`, 3200);
      }
      new Notice(`历史标题批量重生成完成：共处理 ${files.length} 篇、更新 ${totalUpdated}/${totalRounds} 轮${totalFailed ? `（失败 ${totalFailed}）` : ""}`, 5000);
    } finally {
      this.aiTitleBatchRunning = false;
    }
  }

  async saveChatLocally(payload) {
    const rawUrl = String(payload.url || payload.href || "");
    const service = (String(payload.service || "").toLowerCase() === "chatgpt" || /chatgpt\.com|chat\.openai\.com/i.test(rawUrl))
      ? "chatgpt"
      : "gemini";
    const folder = this.getLocalSaveDir(service);
    if (!folder) return { ok: false, error: "vault path unavailable" };
    fs.mkdirSync(folder, { recursive: true });

    const chatId = String(payload.chat_id || payload.chatId || "").trim();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(chatId)) return { ok: false, error: "invalid chat_id" };
    if (/^(?:local|temp|draft|new)(?:[-_]|$)/i.test(chatId) || /\/c\/(?:local|temp|draft|new)[-_:%]/i.test(rawUrl)) {
      return { ok: true, created: false, appended: 0, skipped: true, reason: "temp_chat_id", path: null, title: "" };
    }
    const rawMessages = Array.isArray(payload.messages) ? payload.messages : [];
    const messages = [];
    for (const m of rawMessages) {
      if (!m || typeof m !== "object") continue;
      const role = m.role === "user" ? "user" : "assistant";
      const md = this.cleanMessageMarkdown(role, m.markdown || "");
      if (md) messages.push({ role, markdown: md });
    }
    if (!messages.length) return { ok: false, error: "no non-empty messages" };

    const title = this.localSanitizeTitle(payload.title || "", messages, service);
    if (this.isChatExcluded(chatId, title)) {
      return { ok: true, created: false, appended: 0, skipped: true, reason: "excluded", path: null, title };
    }
    const defaultHref = service === "chatgpt" ? ("https://chatgpt.com/c/" + chatId) : ("https://gemini.google.com/app/" + chatId);
    const href = String(payload.url || payload.href || defaultHref);

    const statePath = path.join(folder, service === "chatgpt" ? ".chatgpt-md-saver-state.json" : ".gemini-md-saver-state.json");
    let state = { version: 1, chats: {} };
    try {
      const obj = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (obj && typeof obj === "object" && obj.chats && typeof obj.chats === "object") state = obj;
    } catch (e) {}

    let chat = state.chats[chatId] && typeof state.chats[chatId] === "object" ? state.chats[chatId] : null;
    let filePath = null;
    if (chat && chat.path) {
      const cand = path.join(folder, chat.path);
      if (fs.existsSync(cand)) filePath = cand;
    }
    if (!filePath) {
      const found = this.localFindFileByChatId(folder, chatId);
      if (found) {
        filePath = found;
        const fname = path.basename(found);
        if (!chat) chat = { path: fname, title, seen: [], updated: "", created: "" };
        else chat.path = fname;
      }
    }

    let stored = [];
    if (filePath) {
      if (chat && Array.isArray(chat.seen) && chat.seen.length > 0) {
        stored = chat.seen.map(String);
      } else {
        try {
          stored = this.localParseSeenFromFile(fs.readFileSync(filePath, "utf8"));
        } catch (e) {
          stored = [];
        }
      }
    } else {
      chat = null;
    }

    const current = messages.map((m) => this.localHashMsg(m.role, m.markdown));
    const currentLengths = messages.map((m) => String(m.markdown || "").length);
    const plan = this.localAnalyzeNewMessages(stored, current, currentLengths);
    const iso = this.localIsoNow();

    if (!filePath) {
      const newIndices = plan.appendIndices;
      if (!newIndices.length) return { ok: true, created: false, appended: 0, path: null, title };
      const titlePart = this.localSanitizeFilenamePart(title, 40) || (service === "chatgpt" ? "ChatGPT Chat" : "Gemini Chat");
      const filename = `${titlePart}.md`;
      filePath = this.localUniquePath(folder, filename);
      const newMsgs = newIndices.map((i) => messages[i]);
      const content =
        this.localBuildFrontmatter(title, href, chatId, iso, service) +
        "\n# " + title.replace(/\n/g, " ") + "\n" +
        this.localFormatMessageSequence(messages, newIndices, service) + "\n";
      this.localWriteAtomic(filePath, content);
      state.chats[chatId] = {
        path: path.basename(filePath),
        title,
        seen: stored.concat(newIndices.map((i) => current[i])),
        updated: iso,
        created: iso
      };
      this.localWriteAtomic(statePath, JSON.stringify(state, null, 2));
      this.enqueueAiTitlePairs(filePath, this.extractRoundPairsFromMessages(messages, newIndices), { delayMs: 250 });
      return { ok: true, created: true, appended: newMsgs.length, path: filePath, title };
    }

    const oldText = fs.readFileSync(filePath, "utf8");
    const isMultiVol = Boolean(chat && Array.isArray(chat.volumes) && chat.volumes.length > 0);
    const splitEnabled = this.settings.omniVolumeSplitEnabled !== false;
    const maxChars = Math.max(5000, Number(this.settings.omniVolumeMaxChars) || 30000);
    const maxRounds = Math.max(3, Number(this.settings.omniVolumeMaxRounds) || 25);
    const desiredFilename = isMultiVol
      ? path.basename(filePath)
      : this.localBuildDesiredFilename(path.basename(filePath), (chat && chat.created) || "", title, chatId, service);
    const filenameMismatch = !isMultiVol && !this.localIsMatchingFilename(folder, path.basename(filePath), desiredFilename);
    const titleChanged = (chat ? chat.title : "") !== title;
    const needsTitleSync = titleChanged || filenameMismatch;
    let newMsgs = [];
    let touchedIndices = [];
    const { prependIndices, appendIndices, replaceFrom, replaceCurrentStart } = plan;

    if (isMultiVol) {
      const volumes = chat.volumes;
      const tailVol = volumes[volumes.length - 1];
      const tailStartIdx = Number.isFinite(tailVol.seenStart) ? tailVol.seenStart : 0;
      const tailCleanText = this.stripVolumeFooter(oldText);
      const tailSplit = this.localSplitFileBlocks(tailCleanText);

      // 1) 前置补齐旧消息 -> 写入第 1 卷，绝不影响尾卷
      if (prependIndices.length > 0) {
        const v1 = volumes[0];
        const v1Path = path.join(folder, v1.path);
        if (fs.existsSync(v1Path)) {
          const v1Raw = fs.readFileSync(v1Path, "utf8");
          const v1Split = this.localSplitFileBlocks(v1Raw);
          if (v1Split.msgs && v1Split.blocks.length) {
            const v1Add = this.localFormatMessageSequence(messages, prependIndices, service);
            const v1Out = v1Split.header + v1Add + v1Split.blocks.join("").replace(/\s+$/, "") + "\n";
            this.localWriteAtomic(v1Path, v1Out);
            v1.seenEnd = (Number(v1.seenEnd) || 0) + prependIndices.length;
            for (let vi = 1; vi < volumes.length; vi++) {
              volumes[vi].seenStart = (Number(volumes[vi].seenStart) || 0) + prependIndices.length;
              volumes[vi].seenEnd = (Number(volumes[vi].seenEnd) || 0) + prependIndices.length;
            }
            stored = prependIndices.map((i) => current[i]).concat(stored);
            touchedIndices = touchedIndices.concat(prependIndices);
            newMsgs = newMsgs.concat(prependIndices.map((i) => messages[i]));
          }
        }
      }

      const adjTailStart = Number.isFinite(tailVol.seenStart) ? tailVol.seenStart : 0;
      const adjReplaceFrom = replaceFrom > 0 ? replaceFrom + prependIndices.length : 0;

      // 2) 尾卷内局部重生成 / 替换
      if (adjReplaceFrom > 0 && adjReplaceFrom >= adjTailStart) {
        const localReplaceFrom = adjReplaceFrom - adjTailStart;
        const tailIndices = [];
        for (let ti = replaceCurrentStart; ti < messages.length; ti++) tailIndices.push(ti);
        touchedIndices = touchedIndices.concat(tailIndices);
        newMsgs = newMsgs.concat(tailIndices.map((i) => messages[i]));
        const parsedHashes = tailSplit.msgs ? tailSplit.msgs.map((m) => m.hash || this.localHashMsg(m.role, m.markdown)) : null;
        const tailStoredLen = stored.length - adjTailStart;
        const canRewrite =
          parsedHashes &&
          parsedHashes.length === tailStoredLen &&
          localReplaceFrom <= tailSplit.blocks.length;
        let baseBlocks = canRewrite ? tailSplit.blocks.slice(0, localReplaceFrom) : tailSplit.blocks.slice();
        const addSeq = this.localFormatMessageSequence(messages, tailIndices, service);
        let h = this.localSetFrontmatterField(tailSplit.header, "updated", iso);
        const out = h + baseBlocks.join("").replace(/\s+$/, "") + addSeq + "\n";
        await this.writeVaultMarkdownPreservingScroll(filePath, out);
        if (canRewrite) {
          stored = stored.slice(0, adjReplaceFrom).concat(current.slice(replaceCurrentStart));
        } else {
          stored = stored.concat(current.slice(replaceCurrentStart));
        }
        tailVol.seenEnd = stored.length;
        tailVol.chars = out.length;
        tailVol.rounds = this.extractRoundTitlesFromMarkdown(out).length;
        tailVol.updated = iso;
      } else if (appendIndices.length > 0) {
        // 3) 追加新消息：先贴合尾卷末尾未闭合的 assistant 续答，再按原子回合判断是否开新卷
        touchedIndices = touchedIndices.concat(appendIndices);
        newMsgs = newMsgs.concat(appendIndices.map((i) => messages[i]));
        const formattedNew = appendIndices.map((idx) => ({
          idx,
          role: messages[idx].role,
          hash: current[idx],
          raw: this.localFormatMessageBlock(
            messages[idx],
            service,
            (messages[idx].role === "user" && idx + 1 < messages.length && messages[idx + 1].role === "assistant")
              ? messages[idx + 1]
              : null
          ),
        }));
        const leadingAssistants = [];
        let splitAt = 0;
        while (splitAt < formattedNew.length && formattedNew[splitAt].role !== "user") {
          leadingAssistants.push(formattedNew[splitAt]);
          splitAt++;
        }
        const remainingGroups = this.groupBlocksIntoTurns(formattedNew.slice(splitAt));
        let curRounds = this.extractRoundTitlesFromMarkdown(tailCleanText).length;
        let curChars = tailCleanText.length;
        const stayItems = leadingAssistants.slice();
        let nextRollIdx = 0;
        while (nextRollIdx < remainingGroups.length) {
          const g = remainingGroups[nextRollIdx];
          const curHasTurn = curRounds > 0 || tailSplit.blocks.length > 0 || stayItems.length > 0;
          const wouldExceed =
            splitEnabled &&
            curHasTurn &&
            ((curChars + g.chars > maxChars) || (g.rounds > 0 && curRounds + g.rounds > maxRounds));
          if (wouldExceed) break;
          stayItems.push(...g.items);
          curChars += g.chars;
          curRounds += g.rounds;
          nextRollIdx++;
        }
        if (stayItems.length > 0) {
          let h = this.localSetFrontmatterField(tailSplit.header, "updated", iso);
          const out = h + tailSplit.blocks.join("").replace(/\s+$/, "") + stayItems.map((x) => x.raw).join("") + "\n";
          await this.writeVaultMarkdownPreservingScroll(filePath, out);
          stored = stored.concat(stayItems.map((x) => x.hash));
          tailVol.seenEnd = stored.length;
          tailVol.chars = out.length;
          tailVol.rounds = curRounds;
          tailVol.updated = iso;
        }
        const overflowGroups = remainingGroups.slice(nextRollIdx);
        if (overflowGroups.length > 0) {
          const newVolPacks = this.packTurnGroupsIntoVolumes(overflowGroups, maxChars, maxRounds);
          const indexFile = chat.indexPath || this.localBuildVolumeIndexFilename(title, service);
          for (const pack of newVolPacks) {
            const newVolNum = volumes.length + 1;
            const newFname = this.localBuildVolumeFilename(title, newVolNum, service);
            const newPath = path.join(folder, newFname);
            const prevFile = volumes[volumes.length - 1].path;
            const hdr = this.buildVolumeHeader(title, href, chatId, chat.created || iso, service, {
              volNum: newVolNum,
              totalVols: newVolNum,
              indexFile,
              prevFile,
              nextFile: "",
            });
            const bodyStr = pack.items.map((x) => x.raw).join("").replace(/\s+$/, "");
            this.localWriteAtomic(newPath, hdr + bodyStr + "\n");
            const seenStart = stored.length;
            stored = stored.concat(pack.items.map((x) => x.hash));
            volumes.push({
              num: newVolNum,
              path: newFname,
              rounds: pack.rounds,
              chars: bodyStr.length,
              seenStart,
              seenEnd: stored.length,
              updated: iso,
            });
            filePath = newPath;
          }
        }
      }

      chat.title = title;
      chat.path = volumes[volumes.length - 1].path;
      chat.seen = stored;
      chat.updated = iso;
      if (!chat.created) chat.created = iso;
      this.localArchiveFrozenVolumes(folder, chat, service);
      state.chats[chatId] = chat;
      if (touchedIndices.length > 0 || titleChanged || replaceFrom > 0) {
        this.localRebuildVolumeIndex(folder, chatId, chat, { href, service, iso });
      }
      this.localWriteAtomic(statePath, JSON.stringify(state, null, 2));
      if (touchedIndices.length > 0 && filePath) {
        this.enqueueAiTitlePairs(filePath, this.extractRoundPairsFromMessages(messages, touchedIndices), { delayMs: 250 });
      }
      return { ok: true, created: false, appended: newMsgs.length, renamed: false, path: path.join(folder, chat.path), title };
    }

    if (replaceFrom > 0) {
      const prependMsgs = prependIndices.map((i) => messages[i]);
      const tailIndices = [];
      for (let ti = replaceCurrentStart; ti < messages.length; ti++) tailIndices.push(ti);
      touchedIndices = prependIndices.concat(tailIndices);
      const tailMsgs = tailIndices.map((i) => messages[i]);
      const { header, blocks, msgs: parsedMsgs } = this.localSplitFileBlocks(oldText);
      const parsedHashes = parsedMsgs ? parsedMsgs.map((m) => m.hash || this.localHashMsg(m.role, m.markdown)) : null;
      const canRewrite =
        parsedHashes &&
        parsedHashes.length === stored.length &&
        parsedHashes.every((v, i) => v === stored[i]) &&
        replaceFrom <= blocks.length;
      if (canRewrite) {
        let h = this.localSetFrontmatterField(header, "title", title);
        h = this.localSetFrontmatterField(h, "updated", iso);
        h = this.localSetH1Title(h, title);
        const out =
          h +
          this.localFormatMessageSequence(messages, prependIndices, service) +
          blocks.slice(0, replaceFrom).join("") +
          this.localFormatMessageSequence(messages, tailIndices, service) + "\n";
        await this.writeVaultMarkdownPreservingScroll(filePath, out);
        stored = prependIndices.map((i) => current[i]).concat(stored.slice(0, replaceFrom), current.slice(replaceCurrentStart));
        newMsgs = prependMsgs.concat(tailMsgs);
      } else {
        newMsgs = tailMsgs;
        const addition = this.localFormatMessageSequence(messages, tailIndices, service);
        let out = this.localSetFrontmatterField(oldText, "title", title);
        out = this.localSetFrontmatterField(out, "updated", iso);
        out = this.localSetH1Title(out, title);
        out = out.replace(/\s+$/, "") + addition + "\n";
        await this.writeVaultMarkdownPreservingScroll(filePath, out);
        stored = stored.concat(current.slice(replaceCurrentStart));
      }
    } else if (prependIndices.length || appendIndices.length) {
      const prependMsgs = prependIndices.map((i) => messages[i]);
      const appendMsgs = appendIndices.map((i) => messages[i]);
      touchedIndices = prependIndices.concat(appendIndices);
      let didNew = false;
      if (prependMsgs.length) {
        const { header, blocks, msgs: parsedMsgs } = this.localSplitFileBlocks(oldText);
        if (parsedMsgs && blocks.length) {
          let h = this.localSetFrontmatterField(header, "title", title);
          h = this.localSetFrontmatterField(h, "updated", iso);
          h = this.localSetH1Title(h, title);
          let out = h + this.localFormatMessageSequence(messages, prependIndices, service) + blocks.join("");
          if (appendMsgs.length) {
            out = out.replace(/\s+$/, "") + this.localFormatMessageSequence(messages, appendIndices, service) + "\n";
          }
          await this.writeVaultMarkdownPreservingScroll(filePath, out);
          stored = prependIndices.map((i) => current[i]).concat(stored, appendIndices.map((i) => current[i]));
          newMsgs = prependMsgs.concat(appendMsgs);
          didNew = true;
        }
      }
      if (appendMsgs.length && !didNew) {
        const addition = this.localFormatMessageSequence(messages, appendIndices, service);
        let out = this.localSetFrontmatterField(oldText, "title", title);
        out = this.localSetFrontmatterField(out, "updated", iso);
        out = this.localSetH1Title(out, title);
        out = out.replace(/\s+$/, "") + addition + "\n";
        await this.writeVaultMarkdownPreservingScroll(filePath, out);
        stored = stored.concat(appendIndices.map((i) => current[i]));
        newMsgs = appendMsgs;
        didNew = true;
      }
      if (!didNew && needsTitleSync) {
        let out = this.localSetFrontmatterField(oldText, "title", title);
        out = this.localSetFrontmatterField(out, "updated", iso);
        out = this.localSetH1Title(out, title);
        await this.writeVaultMarkdownPreservingScroll(filePath, out);
      }
    } else if (needsTitleSync) {
      let out = this.localSetFrontmatterField(oldText, "title", title);
      out = this.localSetFrontmatterField(out, "updated", iso);
      out = this.localSetH1Title(out, title);
      await this.writeVaultMarkdownPreservingScroll(filePath, out);
    }

    let renamed = false;
    if (filenameMismatch) {
      const renameRes = await this.localRenameIfNeeded(folder, filePath, desiredFilename);
      filePath = renameRes.filePath;
      renamed = renameRes.renamed;
    }

    if (!chat) chat = { path: path.basename(filePath), title, seen: stored, updated: iso, created: iso };
    chat.path = path.basename(filePath);
    chat.title = title;
    chat.seen = stored;
    chat.updated = iso;
    if (!chat.created) chat.created = iso;

    // 单篇文档超过分卷阈值时，按完整回合原子晋升为多卷 + 总索引页
    if (splitEnabled && fs.existsSync(filePath)) {
      const curFullText = fs.readFileSync(filePath, "utf8");
      const curRoundCount = this.extractRoundTitlesFromMarkdown(curFullText).length;
      if (curFullText.length > maxChars || curRoundCount > maxRounds) {
        const sp = this.localSplitFileBlocks(curFullText);
        if (sp.msgs && sp.blocks.length >= 2) {
          const items = sp.msgs.map((m, idx) => ({
            role: m.role,
            hash: m.hash || this.localHashMsg(m.role, m.markdown),
            raw: sp.blocks[idx],
          }));
          const promoted = this.localPromoteBlocksToVolumes(
            folder,
            filePath,
            chatId,
            title,
            href,
            iso,
            service,
            stored,
            items,
            { maxChars, maxRounds, createdIso: chat.created }
          );
          if (promoted) {
            chat = promoted;
            filePath = path.join(folder, chat.path);
          }
        }
      }
    }

    state.chats[chatId] = chat;
    this.localWriteAtomic(statePath, JSON.stringify(state, null, 2));
    if (touchedIndices.length > 0 && filePath) {
      this.enqueueAiTitlePairs(filePath, this.extractRoundPairsFromMessages(messages, touchedIndices), { delayMs: 250 });
    }
    return { ok: true, created: false, appended: newMsgs.length, renamed, path: filePath, title };
  }

  writeChatGPTDebugTrace(info, force = false) {
    try {
      const entry = Object.assign({ ts: this.localIsoNow() }, info || {});
      if (!Array.isArray(this._gptDebugTrace)) this._gptDebugTrace = [];
      this._gptDebugTrace.push(entry);
      if (this._gptDebugTrace.length > 20) this._gptDebugTrace.shift();
      if (!force) return;
      const p = path.join(os.tmpdir(), "ask-gemini-chatgpt-sync-debug.json");
      fs.writeFileSync(p, JSON.stringify(entry, null, 2), "utf8");
    } catch (_e) {}
  }

  async syncOmniChatHistory({ manual = false } = {}) {
    if (this.omniAutoSaving) return;
    const leaves = this.getOmniChatLeaves();
    if (!leaves.length) {
      if (manual) new Notice("未找到已打开的 OmniChat 侧栏");
      return;
    }

    this.omniAutoSaving = true;
    let handledAny = false;
    let sawStreaming = false;
    let lastSkipDiag = "";
    const seenWvKeys = new Set();
    try {
      const extractJS = this.buildOmniExtractConversationJS(manual);
      for (const leaf of leaves) {
        const view = leaf?.view;
        if (!view || view.currentMode === "agent") {
          continue;
        }
        const webviews = manual
          ? (view.webview ? [view.webview] : [])
          : this.getAllOmniViewWebviews(view);
        for (const wv of webviews) {
          if (!wv || typeof wv.executeJavaScript !== "function") continue;
          seenWvKeys.add(this.getAiNotesWvKey(wv));
          let curUrl = "";
          try {
            curUrl = (typeof wv.getURL === "function" ? wv.getURL() : "") || wv.src || "";
          } catch (e) {}
          const isGptUrl = /chatgpt\.com|chat\.openai\.com/i.test(curUrl);
          if (curUrl && !/gemini\.google\.com|chatgpt\.com|chat\.openai\.com/i.test(curUrl)) {
            this.setOmniTabStreaming(view, wv, false);
            this.clearAiNoteStreamingForWebview(wv);
            continue;
          }

          let res;
          try {
            this._autoSaveIpcCount = (this._autoSaveIpcCount || 0) + 1;
            res = await wv.executeJavaScript(extractJS);
          } catch (e) {
            this.clearAiNoteStreamingForWebview(wv);
            const errMsg = String(e && e.message || e);
            if (isGptUrl || manual) {
              console.warn("[ask-gemini] executeJavaScript error:", curUrl, errMsg);
              lastSkipDiag = `脚本执行失败 (${errMsg.slice(0, 60)})`;
              if (isGptUrl) this.writeChatGPTDebugTrace({ stage: "executeJavaScript", url: curUrl, error: errMsg }, manual);
            }
            continue;
          }
          if (!res || !res.ok || !res.data) {
            if (res && res.skip === "streaming") {
              this.setOmniTabStreaming(view, wv, true);
              this.setAiNoteStreamingForWebview(wv, {
                service: res.service || (isGptUrl ? "chatgpt" : "gemini"),
                chatId: res.chatId || "",
                url: res.url || curUrl,
                title: res.title || ""
              });
              sawStreaming = true;
              if (manual) {
                new Notice("AI 正在生成回复，完成后将立即自动保存");
                handledAny = true;
              }
            } else {
              this.setOmniTabStreaming(view, wv, false);
              this.clearAiNoteStreamingForWebview(wv);
              const skipReason = res ? (res.skip || "unknown") : "empty_result";
              if (skipReason !== "unchanged" && (isGptUrl || manual)) {
                lastSkipDiag = `${skipReason}${res && res.error ? ": " + String(res.error).slice(0, 60) : ""}`;
                if (isGptUrl) {
                  console.warn("[ask-gemini] ChatGPT sync skipped:", skipReason, res && res.debug, res && res.error);
                  this.writeChatGPTDebugTrace({ stage: "extract", url: curUrl, skip: skipReason, error: res && res.error || "", debug: res && res.debug || null }, manual);
                }
              }
            }
            continue;
          }
          this.setOmniTabStreaming(view, wv, false);

          const data = res.data;
          if (data.title) {
            this.updateOmniTabTitleFromSync(view, wv, data.title, data.url);
          }
          if (this.isChatExcluded(data.chatId, data.title)) {
            this.clearAiNoteStreamingForWebview(wv);
            if (manual) {
              new Notice("当前对话已在同步排除名单中，已跳过", 2800);
              handledAny = true;
            }
            continue;
          }
          const svc = data.service === "chatgpt" ? "chatgpt" : "gemini";
          const svcLabel = svc === "chatgpt" ? "ChatGPT" : "Gemini";
          const fpKey = `${svc}:${data.chatId}`;
          const fp = crypto.createHash("sha256").update(JSON.stringify(data)).digest("hex").slice(0, 16);
          if (!manual && this.omniSavedFingerprints.get(fpKey) === fp) {
            this.clearAiNoteStreamingForWebview(wv);
            continue;
          }

          let imgResolveRes = { allResolved: true, savedCount: 0 };
          if (Array.isArray(data.imgRefs) && data.imgRefs.length > 0) {
            imgResolveRes = await this.resolveOmniDataImages(wv, data, svc);
          }

          handledAny = true;
          let out = null;
          let usedExternal = false;
          const tryExternal = svc === "gemini" && (manual || Date.now() >= (this.externalSaverDownUntil || 0));
          if (tryExternal) {
            try {
              out = await this.postToGeminiMdSaver(this.settings.omniAutoSaveEndpoint, data);
              usedExternal = true;
              this.externalSaverDownUntil = 0;
            } catch (err) {
              this.externalSaverDownUntil = Date.now() + 60000;
            }
          }
          if (!out) {
            // Write directly from Obsidian in 0ms (always used for ChatGPT -> AI Notes/ChatGPT/)
            try {
              out = await this.saveChatLocally(data);
            } catch (localErr) {
              this.clearAiNoteStreamingForWebview(wv);
              const errPath = this.resolveAiNotePathByChatId(svc, data.chatId);
              if (errPath) this.setAiNoteError(errPath, String(localErr && localErr.message || localErr));
              console.error("[ask-gemini] saveChatLocally error:", localErr);
              if (svc === "chatgpt") this.writeChatGPTDebugTrace({ stage: "saveChatLocally_throw", url: data.url, chatId: data.chatId, error: String(localErr && localErr.message || localErr) }, true);
              if (manual) new Notice("本地保存失败：" + String(localErr && localErr.message || localErr), 4500);
              continue;
            }
          }
          if (out && out.ok) {
            if (usedExternal) {
              const rec = await this.reconcileLocalTitleAndFilename(data.chatId, data.title, out.path);
              if (rec.path) out.path = rec.path;
              if (rec.renamed) out.renamed = true;
              if ((out.created || (out.appended || 0) > 0) && out.path && Array.isArray(data.messages)) {
                const cleanMsgs = data.messages
                  .filter((m) => m && typeof m === "object")
                  .map((m) => ({ role: m.role === "user" ? "user" : "assistant", markdown: this.cleanMessageMarkdown(m.role === "user" ? "user" : "assistant", m.markdown || "") }))
                  .filter((m) => m.markdown);
                const startIdx = out.created ? 0 : Math.max(0, cleanMsgs.length - Math.max(2, (out.appended || 0) + 1));
                const extIndices = [];
                for (let ei = startIdx; ei < cleanMsgs.length; ei++) extIndices.push(ei);
                this.enqueueAiTitlePairs(out.path, this.extractRoundPairsFromMessages(cleanMsgs, extIndices), { delayMs: 250 });
              }
            }
            const savedRelPath = this.toVaultRelPath(out.path) || this.resolveAiNotePathByChatId(svc, data.chatId);
            if (savedRelPath) {
              this.clearAiNoteError(savedRelPath);
              if ((out.created || (out.appended || 0) > 0) && !this.isFileCurrentlyViewedInRoot(savedRelPath)) {
                this.markAiNoteUnread(savedRelPath, {
                  service: svc,
                  reason: out.created ? "created" : "appended"
                });
              }
            }
            this.clearAiNoteStreamingForWebview(wv);
            if (!imgResolveRes || imgResolveRes.allResolved) {
              this.omniSavedFingerprints.set(fpKey, fp);
            } else if (wv && typeof wv.executeJavaScript === "function") {
              try {
                await wv.executeJavaScript(`if (window.__ocLastExtractedSig) delete window.__ocLastExtractedSig[${JSON.stringify(data.chatId)}];`);
              } catch (_) {}
            }
            if (out.created || (out.appended || 0) > 0 || out.renamed) {
              const fname = out.path ? path.basename(out.path) : data.title;
              const action = out.created
                ? "已创建记录"
                : ((out.appended || 0) > 0
                  ? (out.renamed ? `已追加 +${out.appended} 条并同步改名` : `已追加 +${out.appended} 条`)
                  : "已同步改名");
              new Notice(`${svcLabel} ${action} → ${fname}`, 3200);
            } else if (manual) {
              new Notice(`当前 ${svcLabel} 对话已是最新，无需追加`, 2500);
            }
          } else if (out && !out.ok) {
            this.clearAiNoteStreamingForWebview(wv);
            const errPath = this.toVaultRelPath(out.path) || this.resolveAiNotePathByChatId(svc, data.chatId);
            if (errPath) this.setAiNoteError(errPath, out.error || "保存未成功");
            console.warn("[ask-gemini] saveChatLocally returned not ok:", out);
            if (svc === "chatgpt") this.writeChatGPTDebugTrace({ stage: "saveChatLocally_fail", url: data.url, chatId: data.chatId, error: out.error || "unknown" }, true);
            if (manual) new Notice(`${svcLabel} 保存未成功：${out.error || "未知原因"}`, 4000);
          }
        }
      }
      if (!manual) {
        this.sweepStaleAiNoteStreaming(seenWvKeys);
      }
      if (manual && !handledAny) {
        new Notice(lastSkipDiag ? `当前对话未保存（${lastSkipDiag}）` : "当前 OmniChat 未打开可保存的 Gemini 或 ChatGPT 对话页", 4000);
      }
    } finally {
      this.omniAutoSaving = false;
      if (sawStreaming && this.settings.omniAutoSaveEnabled) {
        this.scheduleOmniSync(650);
      }
    }
  }

  async backfillOmniChatHistory() {
    const leaves = this.getOmniChatLeaves();
    const targetLeaf = leaves.find((l) => l?.view?.webview && l.view.currentMode !== "agent");
    const view = targetLeaf?.view;
    if (!view || !view.webview || typeof view.webview.executeJavaScript !== "function") {
      new Notice("未找到已打开的 OmniChat Gemini 对话");
      return;
    }
    new Notice("正在加速滚到顶并逐屏拼接历史记录，请稍候…", 3000);
    await this.syncOmniChatHistory({ manual: false });
    const scrollScript = `(function(){
      return new Promise(async function(resolve){
        try{
          const sleep = ms => new Promise(r => setTimeout(r, ms));
          const findScroller = () => {
            const cands = [document.querySelector('infinite-scroller'), document.querySelector('chat-window-content'), document.querySelector('main'), document.scrollingElement];
            for (const el of cands) { if (el && el.scrollHeight > el.clientHeight + 20) return el; }
            let best = null, bestDiff = 0;
            document.querySelectorAll('div, section, main').forEach(el => {
              const diff = el.scrollHeight - el.clientHeight;
              if (diff > bestDiff && getComputedStyle(el).overflowY !== 'hidden') { best = el; bestDiff = diff; }
            });
            return best || document.scrollingElement;
          };
          const sc = findScroller();
          if (!sc) { resolve({ ok: false, reason: 'no_scroller' }); return; }
          let stagnant = 0;
          let lastCount = (window.__ocCaptureTapeNow ? (window.__ocCaptureTapeNow() || []).length : 0);
          for (let step = 0; step < 70; step++) {
            const prevTop = sc.scrollTop;
            const prevH = sc.scrollHeight;
            const jump = Math.max(400, Math.round((sc.clientHeight || 600) * 0.80));
            sc.scrollTop = Math.max(0, prevTop - jump);
            await sleep(160);
            let nowCount = (window.__ocCaptureTapeNow ? (window.__ocCaptureTapeNow() || []).length : 0);
            for (let wait = 0; wait < 3 && nowCount === lastCount && sc.scrollHeight === prevH; wait++) {
              await sleep(90);
              nowCount = (window.__ocCaptureTapeNow ? (window.__ocCaptureTapeNow() || []).length : 0);
            }
            if (sc.scrollTop <= 2 && nowCount === lastCount) {
              stagnant++;
              if (stagnant >= 2) break;
              await sleep(260);
            } else {
              stagnant = 0;
              lastCount = nowCount;
            }
          }
          if (window.__ocCaptureTapeNow) window.__ocCaptureTapeNow();
          sc.scrollTop = sc.scrollHeight;
          resolve({ ok: true, count: lastCount });
        } catch(e) {
          resolve({ ok: false, error: String(e) });
        }
      });
    })();`;
    try {
      await view.webview.executeJavaScript(scrollScript);
      await this.syncOmniChatHistory({ manual: true });
    } catch (e) {
      console.error("[ask-gemini] backfillOmniChatHistory error:", e);
      new Notice("自动滚顶补齐失败：" + String(e && e.message || e), 4000);
    }
  }

  getNormalizedAiNotesFolder() {
    const raw = String(this.settings?.aiNotesGroupFolder || "AI Notes").trim();
    return raw.replace(/^\/+|\/+$/g, "") || "AI Notes";
  }

  getAiNotesGroupName() {
    return String(this.settings?.aiNotesGroupName || "AI Notes").trim() || "AI Notes";
  }

  isAiNotesMarkdownFile(file) {
    if (!file || typeof file.path !== "string") return false;
    const ext = typeof file.extension === "string" ? file.extension.toLowerCase() : "";
    if (ext !== "md") return false;
    const folder = this.getNormalizedAiNotesFolder();
    const prefix = folder + "/";
    if (!file.path.startsWith(prefix)) return false;
    const segments = file.path.split("/");
    if (segments.some((seg) => seg.startsWith("."))) return false;
    return true;
  }

  getRootTabGroups() {
    const groups = [];
    const root = this.app?.workspace?.rootSplit;
    const walk = (node) => {
      if (!node) return;
      if (node.type === "tabs" && typeof node.id === "string") {
        groups.push(node);
        return;
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children) walk(child);
      }
    };
    walk(root);
    return groups;
  }

  openVerticalTabsMetadataDb() {
    return new Promise((resolve, reject) => {
      try {
        const appId = this.app?.appId;
        if (!appId || typeof indexedDB === "undefined") {
          resolve(null);
          return;
        }
        const dbName = `VerticalTabsMetadata-${appId}`;
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("tabMetadata")) {
            db.createObjectStore("tabMetadata", { keyPath: "id" });
          }
          if (!db.objectStoreNames.contains("groupMetadata")) {
            db.createObjectStore("groupMetadata", { keyPath: "id" });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
      } catch (e) {
        reject(e);
      }
    });
  }

  async readVerticalTabsGroupTitles() {
    const map = new Map();
    let db = null;
    try {
      db = await this.openVerticalTabsMetadataDb();
      if (!db || !db.objectStoreNames.contains("groupMetadata")) return map;
      await new Promise((resolve) => {
        try {
          const tx = db.transaction("groupMetadata", "readonly");
          const store = tx.objectStore("groupMetadata");
          const req = store.getAll();
          req.onsuccess = () => {
            const rows = Array.isArray(req.result) ? req.result : [];
            for (const row of rows) {
              if (row && typeof row.id === "string" && typeof row.title === "string") {
                map.set(row.id, row.title);
              }
            }
            resolve();
          };
          req.onerror = () => resolve();
        } catch (e) {
          resolve();
        }
      });
    } catch (e) {
      console.warn("[ask-gemini] readVerticalTabsGroupTitles error:", e);
    } finally {
      if (db) {
        try { db.close(); } catch (e) {}
      }
    }
    return map;
  }

  async writeVerticalTabsGroupTitle(groupId, title) {
    if (!groupId || !title) return false;
    let db = null;
    try {
      db = await this.openVerticalTabsMetadataDb();
      if (!db || !db.objectStoreNames.contains("groupMetadata")) return false;
      const ok = await new Promise((resolve) => {
        try {
          const tx = db.transaction("groupMetadata", "readwrite");
          const store = tx.objectStore("groupMetadata");
          const getReq = store.get(groupId);
          getReq.onsuccess = () => {
            const existing = getReq.result && typeof getReq.result === "object" ? getReq.result : {};
            const next = Object.assign({}, existing, { id: groupId, title });
            const putReq = store.put(next);
            putReq.onsuccess = () => resolve(true);
            putReq.onerror = () => resolve(false);
          };
          getReq.onerror = () => {
            const putReq = store.put({ id: groupId, title });
            putReq.onsuccess = () => resolve(true);
            putReq.onerror = () => resolve(false);
          };
        } catch (e) {
          resolve(false);
        }
      });
      if (ok) {
        try { this.app.workspace.trigger("layout-change"); } catch (e) {}
      }
      return ok;
    } catch (e) {
      console.warn("[ask-gemini] writeVerticalTabsGroupTitle error:", e);
      return false;
    } finally {
      if (db) {
        try { db.close(); } catch (e) {}
      }
    }
  }

  getLeafFilePath(leaf) {
    if (!leaf) return "";
    const viewFile = leaf.view && leaf.view.file;
    if (viewFile && typeof viewFile.path === "string") return viewFile.path;
    try {
      const state = typeof leaf.getViewState === "function" ? leaf.getViewState() : null;
      if (state && state.state && typeof state.state.file === "string") return state.state.file;
    } catch (e) {}
    return "";
  }

  isEmptyLeaf(leaf) {
    if (!leaf) return false;
    try {
      const state = typeof leaf.getViewState === "function" ? leaf.getViewState() : null;
      return !!(state && state.type === "empty");
    } catch (e) {
      return false;
    }
  }

  async findOrCreateAiNotesGroup({ allowCreate = true } = {}) {
    const groups = this.getRootTabGroups();
    const groupName = this.getAiNotesGroupName();
    const savedId = String(this.settings?.aiNotesGroupId || "").trim();

    if (savedId) {
      const matched = groups.find((g) => g.id === savedId);
      if (matched) {
        const titles = await this.readVerticalTabsGroupTitles();
        if (titles.get(matched.id) !== groupName) {
          await this.writeVerticalTabsGroupTitle(matched.id, groupName);
        }
        return { group: matched, created: false, initialEmptyLeaf: null };
      }
    }

    const titles = await this.readVerticalTabsGroupTitles();
    for (const g of groups) {
      if (titles.get(g.id) === groupName) {
        this.settings.aiNotesGroupId = g.id;
        await this.saveSettings();
        return { group: g, created: false, initialEmptyLeaf: null };
      }
    }

    const folderPrefix = this.getNormalizedAiNotesFolder() + "/";
    for (const g of groups) {
      const children = Array.isArray(g.children) ? g.children : [];
      const filePaths = children.map((l) => this.getLeafFilePath(l)).filter(Boolean);
      if (filePaths.length >= 2 && filePaths.every((fp) => fp.startsWith(folderPrefix))) {
        this.settings.aiNotesGroupId = g.id;
        await this.saveSettings();
        await this.writeVerticalTabsGroupTitle(g.id, groupName);
        return { group: g, created: false, initialEmptyLeaf: null };
      }
    }

    if (!allowCreate) return null;

    const prevActiveLeaf = this.app.workspace.activeLeaf || null;
    const prevActiveRootLeaf = this.app.workspace.getMostRecentLeaf?.(this.app.workspace.rootSplit) || null;
    const prevActiveEl = typeof document !== "undefined" ? document.activeElement : null;
    let anchorLeaf = null;
    if (prevActiveLeaf && prevActiveLeaf.getRoot && prevActiveLeaf.getRoot() === this.app.workspace.rootSplit) {
      anchorLeaf = prevActiveLeaf;
    } else if (groups.length > 0 && Array.isArray(groups[0].children) && groups[0].children.length > 0) {
      anchorLeaf = groups[0].children[0];
    } else {
      anchorLeaf = this.app.workspace.getLeaf(false);
    }
    if (!anchorLeaf) return null;

    let direction = "vertical";
    try {
      const el = anchorLeaf.containerEl;
      if (el && el.clientHeight > el.clientWidth) direction = "horizontal";
    } catch (e) {}

    const prevSuppress = Boolean(this.aiNotesSuppressReadClear);
    this.aiNotesSuppressReadClear = true;
    let newLeaf = null;
    try {
      newLeaf = this.app.workspace.createLeafBySplit(anchorLeaf, direction);
    } finally {
      if (prevActiveRootLeaf && prevActiveRootLeaf !== newLeaf && prevActiveRootLeaf.parent) {
        try {
          this.app.workspace.setActiveLeaf(prevActiveRootLeaf, { focus: false });
        } catch (e) {}
      }
      if (prevActiveLeaf && prevActiveLeaf !== newLeaf && prevActiveLeaf !== prevActiveRootLeaf && prevActiveLeaf.parent) {
        try {
          this.app.workspace.setActiveLeaf(prevActiveLeaf, { focus: false });
        } catch (e) {}
      }
      if (prevActiveEl && prevActiveEl.isConnected && document.activeElement !== prevActiveEl && typeof prevActiveEl.focus === "function") {
        try { prevActiveEl.focus({ preventScroll: true }); } catch (e) {}
      }
      this.aiNotesSuppressReadClear = prevSuppress;
    }
    const group = newLeaf && newLeaf.parent;
    if (!group || group.type !== "tabs" || typeof group.id !== "string") {
      return null;
    }

    this.settings.aiNotesGroupId = group.id;
    await this.saveSettings();
    await this.writeVerticalTabsGroupTitle(group.id, groupName);

    return { group, created: true, initialEmptyLeaf: newLeaf };
  }

  restoreGroupSelectedLeaf(group, leaf) {
    if (!group || !leaf || leaf.parent !== group) return;
    const children = Array.isArray(group.children) ? group.children : [];
    const idx = children.indexOf(leaf);
    if (idx < 0) return;
    try {
      if (typeof group.selectTab === "function") {
        group.selectTab(leaf);
      } else if (typeof group.selectTabIndex === "function") {
        group.selectTabIndex(idx);
      }
    } catch (_e) {}
  }

  createSilentLeafInParent(group, insertIndex) {
    if (!group) return null;
    if (typeof WorkspaceLeaf === "function" && typeof group.insertChild === "function") {
      try {
        const prevTab = (
          typeof group.currentTab === "number" &&
          group.currentTab >= 0 &&
          Array.isArray(group.children) &&
          group.currentTab < group.children.length
        ) ? group.children[group.currentTab] : null;
        const leaf = new WorkspaceLeaf(this.app);
        if (Array.isArray(group.children) && group.children.length > 0 && typeof leaf.setDimension === "function") {
          leaf.setDimension(100 / group.children.length);
        }
        group.insertChild(insertIndex, leaf);
        if (prevTab && prevTab.parent === group) {
          this.restoreGroupSelectedLeaf(group, prevTab);
        }
        return leaf;
      } catch (_e) {}
    }
    return this.app.workspace.createLeafInParent(group, insertIndex);
  }

  async openFilesIntoAiNotesGroup(files, { insertAtTop = false, focusGroup = false } = {}) {
    const validFiles = (Array.isArray(files) ? files : []).filter((f) => this.isAiNotesMarkdownFile(f));
    if (!validFiles.length) return { opened: 0, total: 0, group: null };

    const prevActiveLeaf = this.app.workspace.activeLeaf || null;
    const prevActiveRootLeaf = this.app.workspace.getMostRecentLeaf?.(this.app.workspace.rootSplit) || null;
    const prevActiveEl = typeof document !== "undefined" ? document.activeElement : null;
    const found = await this.findOrCreateAiNotesGroup({ allowCreate: true });
    if (!found || !found.group) return { opened: 0, total: 0, group: null };

    const { group, created } = found;
    const initialChildren = Array.isArray(group.children) ? group.children : [];
    let prevGroupActiveLeaf = null;
    if (!created && initialChildren.length > 0) {
      if (typeof group.currentTab === "number" && group.currentTab >= 0 && group.currentTab < initialChildren.length) {
        prevGroupActiveLeaf = initialChildren[group.currentTab] || null;
      } else if (prevActiveLeaf && prevActiveLeaf.parent === group) {
        prevGroupActiveLeaf = prevActiveLeaf;
      } else {
        prevGroupActiveLeaf = initialChildren.reduce(
          (best, l) => (((l && l.activeTime) || 0) > ((best && best.activeTime) || -1) ? l : best),
          null
        );
      }
    }

    let reusableEmptyLeaf = found.initialEmptyLeaf;
    if (
      !reusableEmptyLeaf &&
      initialChildren.length === 1 &&
      this.isEmptyLeaf(initialChildren[0]) &&
      (created || initialChildren[0] !== prevActiveLeaf)
    ) {
      reusableEmptyLeaf = initialChildren[0];
    }

    const existingPaths = new Set();
    for (const leaf of initialChildren) {
      const fp = this.getLeafFilePath(leaf);
      if (fp) existingPaths.add(fp);
    }

    const toOpen = [];
    const seenBatch = new Set();
    for (const file of validFiles) {
      if (existingPaths.has(file.path) || seenBatch.has(file.path)) continue;
      seenBatch.add(file.path);
      toOpen.push(file);
    }

    const ordered = insertAtTop ? toOpen.slice().reverse() : toOpen;
    let opened = 0;
    let firstOpenedLeaf = null;
    const prevSuppress = Boolean(this.aiNotesSuppressReadClear);
    if (!focusGroup) this.aiNotesSuppressReadClear = true;

    try {
      for (const file of ordered) {
        try {
          let leaf = null;
          if (reusableEmptyLeaf && reusableEmptyLeaf.parent === group) {
            leaf = reusableEmptyLeaf;
            reusableEmptyLeaf = null;
          } else {
            const insertIndex = insertAtTop ? 0 : (Array.isArray(group.children) ? group.children.length : 0);
            leaf = focusGroup
              ? this.app.workspace.createLeafInParent(group, insertIndex)
              : this.createSilentLeafInParent(group, insertIndex);
          }
          if (!leaf) continue;
          if (!focusGroup && prevGroupActiveLeaf && prevGroupActiveLeaf !== leaf) {
            this.restoreGroupSelectedLeaf(group, prevGroupActiveLeaf);
          }
          try {
            // 使用 setViewState({ active: false }) 静默挂入后台标签，避开 open-tab-settings 对新建空页的自动激活
            await leaf.setViewState({ type: "markdown", state: { file: file.path }, active: false });
          } catch (_vsErr) {
            await leaf.openFile(file, { active: false });
          }
          if (!focusGroup && prevGroupActiveLeaf && prevGroupActiveLeaf !== leaf) {
            this.restoreGroupSelectedLeaf(group, prevGroupActiveLeaf);
          }
          existingPaths.add(file.path);
          opened++;
          if (!firstOpenedLeaf) firstOpenedLeaf = leaf;
        } catch (e) {
          console.warn("[ask-gemini] openFilesIntoAiNotesGroup failed for", file.path, e);
        }
      }

      if (created) {
        await this.writeVerticalTabsGroupTitle(group.id, this.getAiNotesGroupName());
      }

      if (focusGroup) {
        const targetLeaf = firstOpenedLeaf || (Array.isArray(group.children) && group.children[0]) || null;
        if (targetLeaf) {
          try {
            this.app.workspace.setActiveLeaf(targetLeaf, { focus: true });
          } catch (e) {}
        }
      } else {
        // 无论当前焦点在主文档还是右侧 OmniChat 边栏，都同时恢复 AI Notes 分组原标签、主编辑区原文档与原活动焦点，绝不自动跳转
        if (prevGroupActiveLeaf) {
          this.restoreGroupSelectedLeaf(group, prevGroupActiveLeaf);
        }
        const curRootLeaf = this.app.workspace.getMostRecentLeaf?.(this.app.workspace.rootSplit) || null;
        if (prevActiveRootLeaf && prevActiveRootLeaf.parent && curRootLeaf !== prevActiveRootLeaf) {
          try {
            this.app.workspace.setActiveLeaf(prevActiveRootLeaf, { focus: false });
          } catch (e) {}
        }
        const restoreLeaf = (prevActiveLeaf && prevActiveLeaf.parent)
          ? prevActiveLeaf
          : (prevActiveRootLeaf && prevActiveRootLeaf.parent ? prevActiveRootLeaf : null);
        if (restoreLeaf && this.app.workspace.activeLeaf !== restoreLeaf) {
          try {
            this.app.workspace.setActiveLeaf(restoreLeaf, { focus: false });
          } catch (e) {}
        }
        if (prevActiveEl && prevActiveEl.isConnected && document.activeElement !== prevActiveEl && typeof prevActiveEl.focus === "function") {
          try { prevActiveEl.focus({ preventScroll: true }); } catch (e) {}
        }
      }
    } finally {
      this.aiNotesSuppressReadClear = prevSuppress;
    }

    return { opened, total: existingPaths.size, group };
  }

  async cleanupArchivedAndGhostAiNotesTabs() {
    try {
      const savedId = String(this.settings?.aiNotesGroupId || "").trim();
      const groups = typeof this.getRootTabGroups === "function" ? this.getRootTabGroups() : [];
      const group = savedId ? groups.find((g) => g && g.id === savedId) : null;
      if (!group || !Array.isArray(group.children)) return 0;
      const aiPrefix = this.getNormalizedAiNotesFolder() + "/";
      const toDetach = [];
      for (const leaf of group.children) {
        if (!leaf || typeof leaf.detach !== "function") continue;
        const st = leaf.view && typeof leaf.view.getState === "function"
          ? leaf.view.getState()
          : (typeof leaf.getViewState === "function" ? (leaf.getViewState()?.state || {}) : {});
        const fp = String((st && st.file) || (leaf.view && leaf.view.file && leaf.view.file.path) || "").trim();
        if (!fp || !fp.startsWith(aiPrefix)) continue;
        const exists = Boolean(this.app?.vault?.getAbstractFileByPath?.(fp));
        if (!exists || this.isVolumeArchiveOrIndexPath(fp)) {
          toDetach.push(leaf);
        }
      }
      if (!toDetach.length) return 0;
      const prevSuppress = this.aiNotesSuppressReadClear;
      this.aiNotesSuppressReadClear = true;
      try {
        for (const leaf of toDetach) {
          try { leaf.detach(); } catch (_e) {}
        }
      } finally {
        this.aiNotesSuppressReadClear = prevSuppress;
      }
      this.scheduleAiNotesStatusRender();
      return toDetach.length;
    } catch (_e) {
      return 0;
    }
  }

  async syncAllAiNotesToGroup({ manual = false, focusGroup = false } = {}) {
    if (this.aiNotesSyncing) {
      if (manual) new Notice("AI Notes 分组正在同步中，请稍候…", 2200);
      return;
    }
    this.aiNotesSyncing = true;
    try {
      await this.cleanupArchivedAndGhostAiNotesTabs();
      const allMd = this.app.vault.getMarkdownFiles();
      const targetFiles = allMd
        .filter((f) => this.isAiNotesMarkdownFile(f) && !this.isVolumeArchiveOrIndexPath(f.path))
        .sort((a, b) => ((b.stat && b.stat.mtime) || 0) - ((a.stat && a.stat.mtime) || 0));

      if (!targetFiles.length) {
        if (manual) {
          new Notice(`未在「${this.getNormalizedAiNotesFolder()}」下找到 Markdown 文档`, 3000);
        }
        return;
      }

      const res = await this.openFilesIntoAiNotesGroup(targetFiles, {
        insertAtTop: false,
        focusGroup
      });

      if (manual && res && res.group) {
        const msg = res.opened > 0
          ? `AI Notes 分组已同步：新增打开 ${res.opened} 篇，分组内共 ${res.total} 篇`
          : `AI Notes 分组已是最新（共 ${res.total} 篇）`;
        new Notice(msg, 3200);
      }
    } catch (e) {
      console.error("[ask-gemini] syncAllAiNotesToGroup error:", e);
      if (manual) new Notice("同步 AI Notes 分组失败：" + String(e && e.message || e), 4000);
    } finally {
      this.aiNotesSyncing = false;
    }
  }

  async focusAiNotesGroup() {
    const found = await this.findOrCreateAiNotesGroup({ allowCreate: false });
    if (!found || !found.group || !Array.isArray(found.group.children) || !found.group.children.length) {
      await this.syncAllAiNotesToGroup({ manual: true, focusGroup: true });
      return;
    }
    const group = found.group;
    const currentIdx = typeof group.currentTab === "number" ? group.currentTab : 0;
    const leaf = group.children[currentIdx] || group.children[0];
    if (leaf) {
      this.app.workspace.setActiveLeaf(leaf, { focus: true });
    }
  }

  enqueueAiNotesFileForGroup(file) {
    if (!this.settings?.aiNotesGroupEnabled) return;
    if (!this.isAiNotesMarkdownFile(file)) return;
    if (this.isVolumeArchiveOrIndexPath(file.path)) return;
    this.aiNotesPendingFiles.set(file.path, file);
    if (this.aiNotesDebounceTimer !== null) {
      window.clearTimeout(this.aiNotesDebounceTimer);
    }
    this.aiNotesDebounceTimer = window.setTimeout(async () => {
      this.aiNotesDebounceTimer = null;
      if (this.aiNotesSyncing) {
        this.aiNotesDebounceTimer = window.setTimeout(() => {
          const first = this.aiNotesPendingFiles.values().next().value;
          if (first) this.enqueueAiNotesFileForGroup(first);
        }, 600);
        return;
      }
      const batch = Array.from(this.aiNotesPendingFiles.values());
      this.aiNotesPendingFiles.clear();
      if (!batch.length) return;
      this.aiNotesSyncing = true;
      try {
        batch.sort((a, b) => ((b.stat && b.stat.mtime) || 0) - ((a.stat && a.stat.mtime) || 0));
        await this.openFilesIntoAiNotesGroup(batch, {
          insertAtTop: true,
          focusGroup: false
        });
      } catch (e) {
        console.warn("[ask-gemini] enqueue flush error:", e);
      } finally {
        this.aiNotesSyncing = false;
      }
    }, 500);
  }

  setupAiNotesGroupWatcher() {
    if (!this.aiNotesWatcherRegistered) {
      this.aiNotesWatcherRegistered = true;
      this.registerEvent(
        this.app.vault.on("create", (file) => {
          this.enqueueAiNotesFileForGroup(file);
        })
      );
      this.registerEvent(
        this.app.vault.on("rename", (file) => {
          this.enqueueAiNotesFileForGroup(file);
        })
      );
    }
    if (this.aiNotesStartupTimer !== null) {
      window.clearTimeout(this.aiNotesStartupTimer);
    }
    this.aiNotesStartupTimer = window.setTimeout(() => {
      this.aiNotesStartupTimer = null;
      if (this.settings?.aiNotesGroupEnabled) {
        void this.syncAllAiNotesToGroup({ manual: false, focusGroup: false });
      }
    }, 1500);
  }

  // ===== Vertical Tabs AI Notes Status Indicators (generating / titling / unread / error) =====

  getAiNotesWvKey(wv) {
    if (!wv || (typeof wv !== "object" && typeof wv !== "function")) return 0;
    if (!this.aiNotesWvIds) this.aiNotesWvIds = new WeakMap();
    let id = this.aiNotesWvIds.get(wv);
    if (!id) {
      id = (this.aiNotesWvSeq = (this.aiNotesWvSeq || 0) + 1);
      this.aiNotesWvIds.set(wv, id);
    }
    return id;
  }

  normalizeAiNoteService(raw) {
    const s = String(raw || "").trim().toLowerCase();
    if (s === "chatgpt" || s === "openai") return "chatgpt";
    if (s === "gemini" || s === "google") return "gemini";
    return "";
  }

  getAiNoteServiceForFile(file) {
    if (!file || typeof file.path !== "string") return "";
    const folder = this.getNormalizedAiNotesFolder();
    const lower = file.path.toLowerCase();
    const base = folder.toLowerCase();
    if (lower.startsWith(base + "/gemini/")) return "gemini";
    if (lower.startsWith(base + "/chatgpt/")) return "chatgpt";
    try {
      const fm = this.app?.metadataCache?.getFileCache?.(file)?.frontmatter;
      if (fm && typeof fm.service === "string") {
        const svc = this.normalizeAiNoteService(fm.service);
        if (svc) return svc;
      }
    } catch (_e) {}
    return "";
  }

  readSaverStateChatMap(service) {
    const svc = this.normalizeAiNoteService(service);
    if (!svc) return new Map();
    const dir = this.getLocalSaveDir(svc);
    if (!dir) return new Map();
    const statePath = path.join(dir, svc === "chatgpt" ? ".chatgpt-md-saver-state.json" : ".gemini-md-saver-state.json");
    try {
      if (!fs.existsSync(statePath)) return new Map();
      const stat = fs.statSync(statePath);
      const cached = this.aiNotesStateCache.get(svc);
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.statePath === statePath) {
        return cached.chatToFile;
      }
      const raw = JSON.parse(fs.readFileSync(statePath, "utf8"));
      const map = new Map();
      const chats = raw && typeof raw.chats === "object" ? raw.chats : {};
      for (const [cid, entry] of Object.entries(chats)) {
        if (!entry || typeof entry.path !== "string" || !entry.path.trim()) continue;
        const abs = path.join(dir, entry.path);
        const rel = this.toVaultRelPath(abs);
        if (rel) map.set(String(cid), rel);
      }
      this.aiNotesStateCache.set(svc, { mtimeMs: stat.mtimeMs, statePath, chatToFile: map });
      return map;
    } catch (_e) {
      return new Map();
    }
  }

  resolveAiNotePathByChatId(service, chatId) {
    const cid = String(chatId || "").trim();
    if (!cid) return "";
    const svc = this.normalizeAiNoteService(service);
    const services = svc ? [svc] : ["gemini", "chatgpt"];
    for (const s of services) {
      const map = this.readSaverStateChatMap(s);
      const cand = map.get(cid);
      if (cand && this.app?.vault?.getAbstractFileByPath?.(cand)) return cand;
    }
    try {
      const mdFiles = this.app?.vault?.getMarkdownFiles?.() || [];
      let bestVolPath = "";
      let bestVolNum = -1;
      let fallbackPath = "";
      for (const f of mdFiles) {
        if (!this.isAiNotesMarkdownFile(f)) continue;
        const fm = this.app?.metadataCache?.getFileCache?.(f)?.frontmatter;
        if (!fm || fm.chat_id === undefined || String(fm.chat_id).trim() !== cid) continue;
        if (fm.volume_role === "index" || /（总索引）\.md$/.test(f.name || f.path)) continue;
        const vn = Number(fm.volume);
        if (Number.isFinite(vn) && vn > 0) {
          if (vn > bestVolNum) {
            bestVolNum = vn;
            bestVolPath = f.path;
          }
        } else if (!fallbackPath) {
          fallbackPath = f.path;
        }
      }
      if (bestVolPath || fallbackPath) return bestVolPath || fallbackPath;
    } catch (_e) {}
    return "";
  }

  setAiNoteStreamingForWebview(wv, { service = "", chatId = "", url = "", title = "" } = {}) {
    const wvKey = this.getAiNotesWvKey(wv);
    if (!wvKey) return;
    const svc = this.normalizeAiNoteService(service) || (/chatgpt\.com|chat\.openai\.com/i.test(url) ? "chatgpt" : "gemini");
    const filePath = chatId ? this.resolveAiNotePathByChatId(svc, chatId) : "";
    const prev = this.aiNotesStreamingByWv.get(wvKey);
    const changed = !prev || prev.service !== svc || prev.chatId !== String(chatId || "") || prev.filePath !== filePath;
    if (filePath && this.aiNotesErrorMap.has(filePath)) {
      this.aiNotesErrorMap.delete(filePath);
    }
    this.aiNotesStreamingByWv.set(wvKey, {
      wv,
      service: svc,
      chatId: String(chatId || ""),
      filePath,
      title: String(title || ""),
      url: String(url || ""),
      startedAt: prev ? prev.startedAt : Date.now()
    });
    if (changed) {
      this.scheduleAiNotesStatusRender();
      this.syncOmniGlobalStreamingIndicators();
    }
  }

  clearAiNoteStreamingForWebview(wv) {
    const wvKey = this.getAiNotesWvKey(wv);
    if (!wvKey || !this.aiNotesStreamingByWv.has(wvKey)) return;
    this.aiNotesStreamingByWv.delete(wvKey);
    this.scheduleAiNotesStatusRender();
    this.syncOmniGlobalStreamingIndicators();
  }

  sweepStaleAiNoteStreaming(seenWvKeys) {
    let changed = false;
    for (const [key, entry] of this.aiNotesStreamingByWv.entries()) {
      const disconnected = !entry || !entry.wv || entry.wv.isConnected === false;
      if (disconnected || (seenWvKeys && !seenWvKeys.has(key))) {
        this.aiNotesStreamingByWv.delete(key);
        changed = true;
      }
    }
    if (changed) this.scheduleAiNotesStatusRender();
  }

  normalizeAiNoteRelPath(filePath) {
    const raw = String(filePath || "").trim();
    if (!raw) return "";
    const fromAbs = this.toVaultRelPath(raw);
    if (fromAbs) return fromAbs;
    if (!path.isAbsolute(raw)) {
      const rel = raw.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
      if (rel && !rel.startsWith("../") && rel !== "..") return rel;
    }
    return "";
  }

  beginAiNoteTitling(filePath) {
    const rel = this.normalizeAiNoteRelPath(filePath);
    if (!rel) return "";
    const next = (this.aiNotesActiveTitleCounts.get(rel) || 0) + 1;
    this.aiNotesActiveTitleCounts.set(rel, next);
    this.scheduleAiNotesStatusRender();
    return rel;
  }

  endAiNoteTitling(relPath) {
    if (!relPath) return;
    const prev = this.aiNotesActiveTitleCounts.get(relPath) || 0;
    if (prev <= 1) this.aiNotesActiveTitleCounts.delete(relPath);
    else this.aiNotesActiveTitleCounts.set(relPath, prev - 1);
    this.scheduleAiNotesStatusRender();
  }

  isAiNoteTitling(relPath) {
    if (!relPath) return false;
    if ((this.aiNotesActiveTitleCounts.get(relPath) || 0) > 0) return true;
    if (Array.isArray(this.aiTitleQueue) && this.aiTitleQueue.length > 0) {
      for (const item of this.aiTitleQueue) {
        if (item && this.normalizeAiNoteRelPath(item.filePath) === relPath) return true;
      }
    }
    return false;
  }

  setAiNoteError(relPath, message) {
    if (!relPath) return;
    this.aiNotesErrorMap.set(relPath, { message: String(message || "保存失败"), ts: Date.now() });
    this.scheduleAiNotesStatusRender();
  }

  clearAiNoteError(relPath) {
    if (!relPath || !this.aiNotesErrorMap.has(relPath)) return;
    this.aiNotesErrorMap.delete(relPath);
    this.scheduleAiNotesStatusRender();
  }

  getAiNotesUnreadMap() {
    if (!this.settings.aiNotesUnreadPaths || typeof this.settings.aiNotesUnreadPaths !== "object" || Array.isArray(this.settings.aiNotesUnreadPaths)) {
      this.settings.aiNotesUnreadPaths = {};
    }
    return this.settings.aiNotesUnreadPaths;
  }

  scheduleSaveAiNotesUnread() {
    if (this.aiNotesUnreadSaveTimer !== null) {
      window.clearTimeout(this.aiNotesUnreadSaveTimer);
    }
    this.aiNotesUnreadSaveTimer = window.setTimeout(() => {
      this.aiNotesUnreadSaveTimer = null;
      void this.saveSettings();
    }, 400);
  }

  isFileCurrentlyViewedInRoot(relPath) {
    if (!relPath) return false;
    try {
      const rootSplit = this.app?.workspace?.rootSplit;
      const activeRootLeaf = this.app?.workspace?.getMostRecentLeaf?.(rootSplit);
      if (!activeRootLeaf) return false;
      if (this.getLeafFilePath(activeRootLeaf) !== relPath) return false;
      if (typeof document !== "undefined") {
        if (document.visibilityState === "hidden") return false;
        if (typeof document.hasFocus === "function" && !document.hasFocus()) return false;
      }
      return true;
    } catch (_e) {
      return false;
    }
  }

  markAiNoteUnread(relPath, { service = "", reason = "updated" } = {}) {
    if (!relPath) return;
    const f = this.app?.vault?.getAbstractFileByPath?.(relPath);
    if (f && !this.isAiNotesMarkdownFile(f)) return;
    const map = this.getAiNotesUnreadMap();
    const svc = this.normalizeAiNoteService(service) || (f ? this.getAiNoteServiceForFile(f) : "");
    map[relPath] = {
      ts: Date.now(),
      service: svc,
      reason: String(reason || "updated")
    };
    this.scheduleSaveAiNotesUnread();
    this.scheduleAiNotesStatusRender();
  }

  markAiNoteRead(relPath) {
    if (!relPath) return;
    let changed = false;
    const map = this.getAiNotesUnreadMap();
    if (Object.prototype.hasOwnProperty.call(map, relPath)) {
      delete map[relPath];
      this.scheduleSaveAiNotesUnread();
      changed = true;
    }
    if (this.aiNotesErrorMap.has(relPath)) {
      this.aiNotesErrorMap.delete(relPath);
      changed = true;
    }
    if (changed) this.scheduleAiNotesStatusRender();
  }

  clearAllAiNotesUnread({ showNotice = false } = {}) {
    const map = this.getAiNotesUnreadMap();
    const count = Object.keys(map).length;
    const errCount = this.aiNotesErrorMap.size;
    if (count > 0) {
      this.settings.aiNotesUnreadPaths = {};
      this.scheduleSaveAiNotesUnread();
    }
    if (errCount > 0) {
      this.aiNotesErrorMap.clear();
    }
    this.scheduleAiNotesStatusRender();
    if (showNotice) {
      new Notice(count > 0 ? `已将 ${count} 篇 AI Notes 标为已查看` : "当前没有待查看的 AI Notes", 2400);
    }
  }

  pruneAiNotesUnreadPaths() {
    const map = this.getAiNotesUnreadMap();
    let changed = false;
    for (const relPath of Object.keys(map)) {
      const f = this.app?.vault?.getAbstractFileByPath?.(relPath);
      if (!f || !this.isAiNotesMarkdownFile(f) || this.isVolumeArchiveOrIndexPath(relPath)) {
        delete map[relPath];
        changed = true;
      }
    }
    if (changed) {
      this.scheduleSaveAiNotesUnread();
      this.scheduleAiNotesStatusRender();
    }
  }

  migrateAiNoteStatusPath(oldPath, newPath) {
    if (!oldPath || !newPath || oldPath === newPath) return;
    let changed = false;
    const map = this.getAiNotesUnreadMap();
    if (Object.prototype.hasOwnProperty.call(map, oldPath)) {
      map[newPath] = map[oldPath];
      delete map[oldPath];
      this.scheduleSaveAiNotesUnread();
      changed = true;
    }
    if (this.aiNotesErrorMap.has(oldPath)) {
      this.aiNotesErrorMap.set(newPath, this.aiNotesErrorMap.get(oldPath));
      this.aiNotesErrorMap.delete(oldPath);
      changed = true;
    }
    if (this.aiNotesActiveTitleCounts.has(oldPath)) {
      this.aiNotesActiveTitleCounts.set(
        newPath,
        (this.aiNotesActiveTitleCounts.get(newPath) || 0) + this.aiNotesActiveTitleCounts.get(oldPath)
      );
      this.aiNotesActiveTitleCounts.delete(oldPath);
      changed = true;
    }
    for (const entry of this.aiNotesStreamingByWv.values()) {
      if (entry && entry.filePath === oldPath) {
        entry.filePath = newPath;
        changed = true;
      }
    }
    if (changed) this.scheduleAiNotesStatusRender();
  }

  removeAiNoteStatusPath(filePath) {
    if (!filePath) return;
    let changed = false;
    const map = this.getAiNotesUnreadMap();
    if (Object.prototype.hasOwnProperty.call(map, filePath)) {
      delete map[filePath];
      this.scheduleSaveAiNotesUnread();
      changed = true;
    }
    if (this.aiNotesErrorMap.delete(filePath)) changed = true;
    if (this.aiNotesActiveTitleCounts.delete(filePath)) changed = true;
    for (const entry of this.aiNotesStreamingByWv.values()) {
      if (entry && entry.filePath === filePath) {
        entry.filePath = "";
        changed = true;
      }
    }
    if (changed) this.scheduleAiNotesStatusRender();
  }

  getAiNoteStreamingEntry(relPath) {
    if (!relPath) return null;
    for (const entry of this.aiNotesStreamingByWv.values()) {
      if (entry && entry.filePath === relPath) return entry;
    }
    return null;
  }

  getAiNoteEffectiveStatus(relPath) {
    if (!relPath) return null;
    const unreadMap = this.getAiNotesUnreadMap();
    const unreadEntry = unreadMap[relPath] || null;
    const streamEntry = this.getAiNoteStreamingEntry(relPath);
    if (streamEntry) {
      const svcLabel = streamEntry.service === "chatgpt" ? "ChatGPT" : "Gemini";
      return {
        status: "generating",
        label: "生成中",
        service: streamEntry.service,
        tooltip: `${svcLabel} · 正在生成回复…`
      };
    }
    if (this.isAiNoteTitling(relPath)) {
      return {
        status: "titling",
        label: unreadEntry ? "标题中" : "起标题",
        service: unreadEntry ? unreadEntry.service : "",
        tooltip: unreadEntry ? "回复已保存，正在后台生成大纲标题…" : "正在后台生成大纲标题…"
      };
    }
    if (unreadEntry) {
      const svcLabel = unreadEntry.service === "chatgpt"
        ? "ChatGPT"
        : (unreadEntry.service === "gemini" ? "Gemini" : "AI Notes");
      const reasonText = unreadEntry.reason === "created" ? "新对话已生成" : "新回复已生成";
      return {
        status: "unread",
        label: "待查看",
        service: unreadEntry.service || "",
        tooltip: `${svcLabel} · ${reasonText}，点击查看`
      };
    }
    const errEntry = this.aiNotesErrorMap.get(relPath);
    if (errEntry) {
      return {
        status: "error",
        label: "失败",
        service: "",
        tooltip: `保存失败：${errEntry.message}`
      };
    }
    return null;
  }

  setAttrIfChanged(el, name, val) {
    if (!el) return;
    if (val === null || val === undefined || val === "") {
      if (el.hasAttribute(name)) el.removeAttribute(name);
    } else {
      const next = String(val);
      if (el.getAttribute(name) !== next) el.setAttribute(name, next);
    }
  }

  clearAiNotesVerticalTabDomAttrs() {
    document.querySelectorAll(".obsidian-vertical-tabs-container [data-ag-ai-status], .obsidian-vertical-tabs-container [data-ag-ai-service], .obsidian-vertical-tabs-container [data-ag-ai-label], .obsidian-vertical-tabs-container [data-ag-ai-group-status], .obsidian-vertical-tabs-container [data-ag-ai-group-badge]").forEach((el) => {
      el.removeAttribute("data-ag-ai-status");
      el.removeAttribute("data-ag-ai-service");
      el.removeAttribute("data-ag-ai-label");
      el.removeAttribute("data-ag-ai-group-status");
      el.removeAttribute("data-ag-ai-group-badge");
    });
    document.querySelectorAll(".obsidian-vertical-tabs-container [data-ag-ai-has-title]").forEach((el) => {
      el.removeAttribute("title");
      el.removeAttribute("data-ag-ai-has-title");
    });
  }

  findAiNotesVtGroupEl(container, leafIdToPath) {
    if (!container) return null;
    const savedId = String(this.settings?.aiNotesGroupId || "").trim();
    if (savedId) {
      const groups = this.getRootTabGroups();
      const targetGroup = groups.find((g) => g.id === savedId);
      if (targetGroup && Array.isArray(targetGroup.children)) {
        for (const leaf of targetGroup.children) {
          if (!leaf || !leaf.id) continue;
          const tabEl = container.querySelector(`.tree-item.is-tab[data-id="${CSS.escape ? CSS.escape(leaf.id) : leaf.id}"]`);
          const groupEl = tabEl && tabEl.closest(".tree-item.is-group");
          if (groupEl) return groupEl;
        }
      }
    }
    const groupName = this.getAiNotesGroupName();
    const allGroups = container.querySelectorAll(".tree-item.is-group");
    for (const g of allGroups) {
      const textEl = g.querySelector(":scope > .tree-item-self .tree-item-inner-text");
      if (textEl && String(textEl.textContent || "").trim() === groupName) {
        return g;
      }
    }
    for (const g of allGroups) {
      const tabs = g.querySelectorAll(".tree-item.is-tab[data-id]");
      let aiCount = 0;
      let fileCount = 0;
      for (const tab of tabs) {
        const fp = leafIdToPath.get(tab.getAttribute("data-id") || "");
        if (!fp) continue;
        fileCount++;
        if (fp.startsWith(this.getNormalizedAiNotesFolder() + "/")) aiCount++;
      }
      if (fileCount >= 2 && aiCount === fileCount) return g;
    }
    return null;
  }

  applyAiNotesVerticalTabStatuses() {
    if (this.settings?.aiNotesStatusEnabled === false) {
      this.clearAiNotesVerticalTabDomAttrs();
      return;
    }
    const containers = document.querySelectorAll(".obsidian-vertical-tabs-container");
    if (!containers.length) return;

    const rootSplit = this.app?.workspace?.rootSplit;
    const leafIdToFile = new Map();
    const leafIdToPath = new Map();
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (!leaf || !leaf.id) return;
      if (rootSplit && typeof leaf.getRoot === "function" && leaf.getRoot() !== rootSplit) return;
      const fp = this.getLeafFilePath(leaf);
      if (!fp) return;
      leafIdToPath.set(leaf.id, fp);
      const vf = leaf.view && leaf.view.file;
      if (vf) leafIdToFile.set(leaf.id, vf);
    });

    const activeGeneratingPaths = new Set();
    let unboundStreamingCount = 0;
    for (const entry of this.aiNotesStreamingByWv.values()) {
      if (!entry) continue;
      if (entry.filePath) activeGeneratingPaths.add(entry.filePath);
      else unboundStreamingCount++;
    }
    for (const [relPath, cnt] of this.aiNotesActiveTitleCounts.entries()) {
      if (cnt > 0) activeGeneratingPaths.add(relPath);
    }
    if (Array.isArray(this.aiTitleQueue)) {
      for (const item of this.aiTitleQueue) {
        const rel = item && this.normalizeAiNoteRelPath(item.filePath);
        if (rel) activeGeneratingPaths.add(rel);
      }
    }

    const unreadMap = this.getAiNotesUnreadMap();
    const totalUnreadCount = Object.keys(unreadMap).length;
    const generatingTotal = activeGeneratingPaths.size + unboundStreamingCount;

    let groupStatus = "";
    let groupBadge = "";
    let groupTooltip = "";
    if (generatingTotal > 0 && totalUnreadCount > 0) {
      groupStatus = "generating";
      groupBadge = `${generatingTotal}+${totalUnreadCount}`;
      groupTooltip = `AI Notes：${generatingTotal} 个正在生成，${totalUnreadCount} 篇待查看`;
    } else if (generatingTotal > 0) {
      groupStatus = "generating";
      groupBadge = generatingTotal > 1 ? `生成 ${generatingTotal}` : "生成中";
      groupTooltip = `AI Notes：${generatingTotal} 个对话正在生成`;
    } else if (totalUnreadCount > 0) {
      groupStatus = "unread";
      groupBadge = String(totalUnreadCount);
      groupTooltip = `AI Notes：${totalUnreadCount} 篇生成完毕待查看`;
    }

    for (const container of containers) {
      const tabEls = container.querySelectorAll(".tree-item.is-tab[data-id]");
      for (const tabEl of tabEls) {
        const selfEl = tabEl.querySelector(":scope > .tree-item-self");
        const innerEl = selfEl && selfEl.querySelector(":scope > .tree-item-inner");
        if (tabEl.getAttribute("data-type") !== "markdown") {
          this.setAttrIfChanged(tabEl, "data-ag-ai-status", null);
          this.setAttrIfChanged(tabEl, "data-ag-ai-service", null);
          this.setAttrIfChanged(innerEl, "data-ag-ai-label", null);
          if (selfEl && selfEl.hasAttribute("data-ag-ai-has-title")) {
            selfEl.removeAttribute("title");
            selfEl.removeAttribute("data-ag-ai-has-title");
          }
          continue;
        }
        const leafId = tabEl.getAttribute("data-id") || "";
        const fp = leafIdToPath.get(leafId) || "";
        const fileObj = leafIdToFile.get(leafId) || (fp ? this.app?.vault?.getAbstractFileByPath?.(fp) : null);
        const isAiNote = fileObj ? this.isAiNotesMarkdownFile(fileObj) : fp.startsWith(this.getNormalizedAiNotesFolder() + "/");
        if (!isAiNote || !fp) {
          this.setAttrIfChanged(tabEl, "data-ag-ai-status", null);
          this.setAttrIfChanged(tabEl, "data-ag-ai-service", null);
          this.setAttrIfChanged(innerEl, "data-ag-ai-label", null);
          if (selfEl && selfEl.hasAttribute("data-ag-ai-has-title")) {
            selfEl.removeAttribute("title");
            selfEl.removeAttribute("data-ag-ai-has-title");
          }
          continue;
        }
        const svc = fileObj ? this.getAiNoteServiceForFile(fileObj) : "";
        const st = this.getAiNoteEffectiveStatus(fp);
        this.setAttrIfChanged(tabEl, "data-ag-ai-service", svc || (st && st.service) || null);
        this.setAttrIfChanged(tabEl, "data-ag-ai-status", st ? st.status : null);
        this.setAttrIfChanged(innerEl, "data-ag-ai-label", st ? st.label : null);
        if (selfEl) {
          if (st && st.tooltip) {
            this.setAttrIfChanged(selfEl, "title", st.tooltip);
            this.setAttrIfChanged(selfEl, "data-ag-ai-has-title", "1");
          } else if (selfEl.hasAttribute("data-ag-ai-has-title")) {
            selfEl.removeAttribute("title");
            selfEl.removeAttribute("data-ag-ai-has-title");
          }
        }
      }

      const targetGroupEl = this.findAiNotesVtGroupEl(container, leafIdToPath);
      const allGroupEls = container.querySelectorAll(".tree-item.is-group");
      for (const gEl of allGroupEls) {
        const gSelf = gEl.querySelector(":scope > .tree-item-self");
        const gInner = gSelf && gSelf.querySelector(":scope > .tree-item-inner");
        if (gEl === targetGroupEl && groupStatus) {
          this.setAttrIfChanged(gEl, "data-ag-ai-group-status", groupStatus);
          this.setAttrIfChanged(gInner, "data-ag-ai-group-badge", groupBadge);
          if (gSelf) {
            this.setAttrIfChanged(gSelf, "title", groupTooltip);
            this.setAttrIfChanged(gSelf, "data-ag-ai-has-title", "1");
          }
        } else {
          this.setAttrIfChanged(gEl, "data-ag-ai-group-status", null);
          this.setAttrIfChanged(gInner, "data-ag-ai-group-badge", null);
          if (gSelf && gSelf.hasAttribute("data-ag-ai-has-title")) {
            gSelf.removeAttribute("title");
            gSelf.removeAttribute("data-ag-ai-has-title");
          }
        }
      }
    }
  }

  scheduleAiNotesStatusRender() {
    if (this.aiNotesVtRefreshRaf !== null) return;
    this.aiNotesVtRefreshRaf = window.requestAnimationFrame(() => {
      this.aiNotesVtRefreshRaf = null;
      this.applyAiNotesVerticalTabStatuses();
    });
  }

  ensureAiNotesVtObserver() {
    const el = document.querySelector(".obsidian-vertical-tabs-container");
    if (el === this.aiNotesVtObservedEl) return;
    if (this.aiNotesVtObserver) {
      try { this.aiNotesVtObserver.disconnect(); } catch (_e) {}
      this.aiNotesVtObserver = null;
    }
    this.aiNotesVtObservedEl = el || null;
    if (!el || typeof MutationObserver === "undefined") return;
    this.aiNotesVtObserver = new MutationObserver(() => {
      this.scheduleAiNotesStatusRender();
    });
    this.aiNotesVtObserver.observe(el, { childList: true, subtree: true });
  }

  setupAiNotesStatusWatcher() {
    this.aiNotesStatusGraceUntil = Date.now() + 4000;
    this.pruneAiNotesUnreadPaths();
    if (!this.aiNotesStatusWatcherRegistered) {
      this.aiNotesStatusWatcherRegistered = true;
      this.registerEvent(
        this.app.vault.on("create", (file) => {
          if (Date.now() < this.aiNotesStatusGraceUntil) return;
          if (!this.isAiNotesMarkdownFile(file)) return;
          if (this.isVolumeArchiveOrIndexPath(file.path)) return;
          if (file.name && (file.name.startsWith("_") || file.name.startsWith("."))) return;
          if (!this.isFileCurrentlyViewedInRoot(file.path)) {
            this.markAiNoteUnread(file.path, {
              service: this.getAiNoteServiceForFile(file),
              reason: "created"
            });
          }
        })
      );
      this.registerEvent(
        this.app.vault.on("rename", (file, oldPath) => {
          if (file && typeof file.path === "string" && oldPath) {
            this.migrateAiNoteStatusPath(oldPath, file.path);
          }
        })
      );
      this.registerEvent(
        this.app.vault.on("delete", (file) => {
          if (file && typeof file.path === "string") {
            this.removeAiNoteStatusPath(file.path);
          }
        })
      );
      this.registerEvent(
        this.app.workspace.on("file-open", (file) => {
          if (!this.aiNotesSuppressReadClear && file && this.isAiNotesMarkdownFile(file) && this.isFileCurrentlyViewedInRoot(file.path)) {
            this.markAiNoteRead(file.path);
          }
          this.scheduleAiNotesStatusRender();
        })
      );
      this.registerEvent(
        this.app.workspace.on("active-leaf-change", (leaf) => {
          const fp = this.getLeafFilePath(leaf);
          if (!this.aiNotesSuppressReadClear && fp && this.isFileCurrentlyViewedInRoot(fp)) {
            this.markAiNoteRead(fp);
          }
          this.scheduleAiNotesStatusRender();
        })
      );
      this.registerEvent(
        this.app.workspace.on("layout-change", () => {
          this.ensureAiNotesVtObserver();
          this.scheduleAiNotesStatusRender();
        })
      );
      this.registerEvent(
        this.app.metadataCache.on("changed", (file) => {
          if (file && this.isAiNotesMarkdownFile(file)) {
            this.scheduleAiNotesStatusRender();
          }
        })
      );
      this.aiNotesWindowFocusHandler = () => {
        if (this.aiNotesWindowFocusTimer !== null) {
          window.clearTimeout(this.aiNotesWindowFocusTimer);
        }
        this.aiNotesWindowFocusTimer = window.setTimeout(() => {
          this.aiNotesWindowFocusTimer = null;
          const activeRootLeaf = this.app?.workspace?.getMostRecentLeaf?.(this.app?.workspace?.rootSplit);
          const fp = this.getLeafFilePath(activeRootLeaf);
          if (fp && this.isFileCurrentlyViewedInRoot(fp)) {
            this.markAiNoteRead(fp);
          }
        }, 700);
      };
      window.addEventListener("focus", this.aiNotesWindowFocusHandler);
    }
    this.ensureAiNotesVtObserver();
    this.scheduleAiNotesStatusRender();
  }

  teardownAiNotesStatusWatcher() {
    if (this.aiNotesUnreadSaveTimer !== null) {
      window.clearTimeout(this.aiNotesUnreadSaveTimer);
      this.aiNotesUnreadSaveTimer = null;
      void this.saveSettings();
    }
    if (this.aiNotesVtRefreshRaf !== null) {
      window.cancelAnimationFrame(this.aiNotesVtRefreshRaf);
      this.aiNotesVtRefreshRaf = null;
    }
    if (this.aiNotesWindowFocusTimer !== null) {
      window.clearTimeout(this.aiNotesWindowFocusTimer);
      this.aiNotesWindowFocusTimer = null;
    }
    if (this.aiNotesWindowFocusHandler) {
      window.removeEventListener("focus", this.aiNotesWindowFocusHandler);
      this.aiNotesWindowFocusHandler = null;
    }
    if (this.aiNotesVtObserver) {
      try { this.aiNotesVtObserver.disconnect(); } catch (_e) {}
      this.aiNotesVtObserver = null;
      this.aiNotesVtObservedEl = null;
    }
    if (this.aiNotesStreamingByWv) this.aiNotesStreamingByWv.clear();
    if (this.aiNotesActiveTitleCounts) this.aiNotesActiveTitleCounts.clear();
    if (this.aiNotesErrorMap) this.aiNotesErrorMap.clear();
    this.clearAiNotesVerticalTabDomAttrs();
  }
}

class AskGeminiSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Ask Gemini / OmniChat 设置" });

    new Setting(containerEl)
      .setName("默认锁定到指定对话（可选）")
      .setDesc("直接点击 ✨ 时优先切回的对话链接或 ID；留空则自动发往当前激活的 Gemini 标签页。")
      .addText((text) =>
        text
          .setPlaceholder("留空自动匹配，或粘贴对话 ID / 链接")
          .setValue(this.plugin.settings.targetKeyword)
          .onChange(async (value) => {
            this.plugin.settings.targetKeyword = value.trim();
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("自动附带笔记名与章节标题")
      .setDesc("发送选中内容时自动在开头加上《笔记名》> 当前标题路径。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.includeContext)
          .onChange(async (value) => {
            this.plugin.settings.includeContext = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("粘贴后自动回车发送")
      .setDesc("开启后自动填入并发送；关闭时仅填入输入框方便你补一句追问。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoSubmit)
          .onChange(async (value) => {
            this.plugin.settings.autoSubmit = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("默认提问后缀（可选）")
      .setDesc("使用默认「问 Gemini」命令时自动附在选中文字下方的话，留空则只贴原文与上下文。")
      .addText((text) =>
        text
          .setPlaceholder("例如：请用底层机制帮我讲明白这段")
          .setValue(this.plugin.settings.defaultSuffix)
          .onChange(async (value) => {
            this.plugin.settings.defaultSuffix = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("自动监听 OmniChat 对话并追加保存")
      .setDesc("每 5 秒检测右侧 OmniChat 的 Gemini 对话（等待回复完成后），直接按 chat_id 增量追加到库内 AI Notes/Gemini/，无需 Chrome 或额外后台脚本。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.omniAutoSaveEnabled !== false)
          .onChange(async (value) => {
            this.plugin.settings.omniAutoSaveEnabled = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("长对话自动分卷（防止单篇过长、不断头）")
      .setDesc("同一对话超过字数或轮数上限时，仅在下一轮提问开头切出新卷并自动生成总索引与上下卷跳转链接，绝不把一问一答劈开。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.omniVolumeSplitEnabled !== false)
          .onChange(async (value) => {
            this.plugin.settings.omniVolumeSplitEnabled = value;
            await this.plugin.saveSettings();
          })
      )
      .addText((text) => {
        text
          .setPlaceholder("字数上限（如 30000）")
          .setValue(String(this.plugin.settings.omniVolumeMaxChars || 30000))
          .onChange(async (value) => {
            const n = Math.max(5000, Math.round(Number(value) || 30000));
            this.plugin.settings.omniVolumeMaxChars = n;
            await this.plugin.saveSettings();
          });
        text.inputEl.style.width = "88px";
      })
      .addText((text) => {
        text
          .setPlaceholder("轮数上限（如 25）")
          .setValue(String(this.plugin.settings.omniVolumeMaxRounds || 25))
          .onChange(async (value) => {
            const n = Math.max(3, Math.round(Number(value) || 25));
            this.plugin.settings.omniVolumeMaxRounds = n;
            await this.plugin.saveSettings();
          });
        text.inputEl.style.width = "64px";
      });

    const excludeCfg = this.plugin.loadExcludeConfig();
    const excludeLines = [...excludeCfg.chat_ids, ...excludeCfg.title_keywords].join("\n");
    new Setting(containerEl)
      .setName("排除同步的对话（与本地接收端共享）")
      .setDesc("每行填一个 chat_id、Gemini 链接或标题关键词（如 插件调试），写入 AI Notes/Gemini/.gemini-md-saver-exclude.json，OmniChat 与 Chrome 油猴脚本同时生效。")
      .addTextArea((ta) => {
        ta.setPlaceholder("chat_id_example\n测试对话")
          .setValue(excludeLines)
          .onChange((val) => {
            const lines = String(val || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
            const chat_ids = [];
            const title_keywords = [];
            for (const line of lines) {
              const m = line.match(/\/(?:app|gem\/[^/]+)\/([A-Za-z0-9_-]+)/);
              if (m) {
                chat_ids.push(m[1]);
              } else if (/^[a-f0-9]{12,32}$/i.test(line)) {
                chat_ids.push(line);
              } else {
                title_keywords.push(line);
              }
            }
            this.plugin.saveExcludeConfig({ chat_ids, title_keywords });
          });
        ta.inputEl.rows = 4;
        ta.inputEl.style.width = "240px";
      });

    containerEl.createEl("h3", { text: "AI 后台自动生成大纲标题（本地 opencode 免费模型 / Google AI Studio）" });

    new Setting(containerEl)
      .setName("启用后台 AI 自动起标题")
      .setDesc("每轮问答同步落盘后，在后台静默生成 4–10 字大纲标题并就地更新 ## 标题，完全不往聊天窗口插入提示词（0 污染）。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.aiTitleEnabled !== false)
          .onChange(async (value) => {
            this.plugin.settings.aiTitleEnabled = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("起标题后端（优先免费）")
      .setDesc("推荐「本地 opencode 免费模型」：直接调用本机 opencode CLI 的免费模型，不消耗 Google 配额；免费池偶发 429 限流时会自动切换备用免费模型，若仍失败且已填 Google Key 则回退 Google。反之后端选 Google 时若失败也会回退 opencode。")
      .addDropdown((dd) =>
        dd
          .addOption("opencode", "本地 opencode 免费模型（推荐，无需 API Key）")
          .addOption("google", "Google AI Studio（Gemini API）")
          .setValue(this.plugin.getAiTitleProvider())
          .onChange(async (value) => {
            this.plugin.settings.aiTitleProvider = value === "google" ? "google" : "opencode";
            await this.plugin.saveSettings();
            this.display();
          })
      );

    new Setting(containerEl)
      .setName("opencode 免费模型")
      .setDesc("默认 DeepSeek V4.1 Flash Free（实测标题生成约 3–4 秒、cost=0）；失败时自动依次尝试其他免费模型。")
      .addDropdown((dd) => {
        const curModel = this.plugin.settings.aiTitleOpencodeModel || OPENCODE_FREE_TITLE_MODELS[0];
        const labels = {
          "opencode/deepseek-v4.1-flash-free": "DeepSeek V4.1 Flash Free（推荐）",
          "opencode/muse-ember-1.1-free": "Muse Ember 1.1 Free",
          "opencode/flint-v1.1-free": "Flint 1.1 Free",
          "opencode/hy4-flash-free": "Hy4 Flash Free",
          "opencode/mimo-v2.6-flash-free": "MiMo V2.6 Flash Free",
          "opencode/iceman-free": "Iceman Free",
          "opencode/nemotron-3.5-lightning-free": "Nemotron 3.5 Lightning Free",
          "opencode/nemotron-3.5-super-vl-free": "Nemotron 3.5 Super VL Free",
          "opencode/subq-savant-1.4-free": "SubQ Savant 1.4 Free"
        };
        const models = [...OPENCODE_FREE_TITLE_MODELS];
        if (curModel && !models.includes(curModel)) models.push(curModel);
        for (const id of models) dd.addOption(id, labels[id] || id);
        dd.setValue(curModel).onChange(async (value) => {
          this.plugin.settings.aiTitleOpencodeModel = value;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("opencode 可执行文件（可选）")
      .setDesc("留空自动探测 ~/.local/bin/opencode、Homebrew、nvm 等位置；如你的 opencode 装在别处可填绝对路径。")
      .addText((text) => {
        text.inputEl.style.width = "300px";
        text
          .setPlaceholder("留空自动探测")
          .setValue(this.plugin.settings.aiTitleOpencodePath || "")
          .onChange(async (value) => {
            this.plugin.settings.aiTitleOpencodePath = value.trim();
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Google AI Studio API Key（回退用，可选）")
      .setDesc("在 aistudio.google.com/apikey 申请并粘贴到此处，仅保存在本机插件配置中，不会上传到任何第三方。")
      .addText((text) => {
        text.inputEl.type = "password";
        text.inputEl.style.width = "260px";
        text
          .setPlaceholder("AIzaSy...")
          .setValue(this.plugin.settings.aiTitleApiKey || "")
          .onChange(async (value) => {
            this.plugin.settings.aiTitleApiKey = value.trim();
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("Google 起标题模型")
      .setDesc("默认使用 Gemini 3.5 Flash-Lite（若模型退役导致 404，将自动切换至官方提示的最新替代模型）。")
      .addDropdown((dd) => {
        const curModel = this.plugin.settings.aiTitleModel || "gemini-3.5-flash-lite";
        const presets = [
          ["gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite（推荐，最快）"],
          ["gemini-3.5-flash", "Gemini 3.5 Flash（均衡）"],
          ["gemini-2.5-flash", "Gemini 2.5 Flash（旧版兼容）"]
        ];
        for (const [id, label] of presets) dd.addOption(id, label);
        if (!presets.some(([id]) => id === curModel)) dd.addOption(curModel, curModel);
        dd.setValue(curModel).onChange(async (value) => {
          this.plugin.settings.aiTitleModel = value;
          await this.plugin.saveSettings();
        });
      });

    new Setting(containerEl)
      .setName("Google API 地址（可选）")
      .setDesc("默认直连 Google 官方接口（自动走系统代理）；如使用自建反代可填自定义 Base URL。")
      .addText((text) => {
        text.inputEl.style.width = "260px";
        text
          .setPlaceholder("https://generativelanguage.googleapis.com")
          .setValue(this.plugin.settings.aiTitleBaseUrl || "https://generativelanguage.googleapis.com")
          .onChange(async (value) => {
            this.plugin.settings.aiTitleBaseUrl = value.trim() || "https://generativelanguage.googleapis.com";
            await this.plugin.saveSettings();
          });
      });

    new Setting(containerEl)
      .setName("连接测试与历史标题升级")
      .setDesc("可先点测试确认当前起标题后端连通（会实际生成一条示例标题），再一键为 AI Notes/Gemini 与 ChatGPT 中的全部历史记录重生成大纲标题。")
      .addButton((btn) =>
        btn
          .setButtonText("测试标题生成连接")
          .onClick(async () => {
            btn.setDisabled(true);
            try {
              const sample = await this.plugin.requestAiRoundTitle(
                "安氏II类2分类的典型临床特征与形成机制是什么？",
                "安氏II类2分类表现为磨牙远中关系，上颌中切牙舌倾、侧切牙唇倾，常伴深覆𬌗与下颌闭口路径受限。",
                { throwOnError: true }
              );
              new Notice(`标题生成连接成功！示例标题：${sample}`, 4500);
            } catch (err) {
              new Notice(`标题生成连接失败：${String(err && err.message || err)}`, 5500);
            } finally {
              btn.setDisabled(false);
            }
          })
      )
      .addButton((btn) =>
        btn
          .setButtonText("一键重生成全部历史标题")
          .setCta()
          .onClick(() => {
            void this.plugin.regenerateAllAiTitles();
          })
      );

    containerEl.createEl("h3", { text: "AI Notes 自动标签页分组（Vertical Tabs）" });

    new Setting(containerEl)
      .setName("自动将 AI Notes 纳入专属标签页分组")
      .setDesc("启动 Obsidian 时自动把目标目录下的全部 Markdown 文档打开到专属 Vertical Tabs 分组，并持续监听新拉取或新保存的对话文档自动加入该分组顶部（后台静默打开，不打断当前阅读）。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.aiNotesGroupEnabled !== false)
          .onChange(async (value) => {
            this.plugin.settings.aiNotesGroupEnabled = value;
            await this.plugin.saveSettings();
            if (value) {
              void this.plugin.syncAllAiNotesToGroup({ manual: true, focusGroup: false });
            }
          })
      );

    new Setting(containerEl)
      .setName("监听目录路径")
      .setDesc("递归监听此目录及其子文件夹下的所有 .md 文档（默认 AI Notes）。")
      .addText((text) =>
        text
          .setPlaceholder("AI Notes")
          .setValue(this.plugin.settings.aiNotesGroupFolder || "AI Notes")
          .onChange(async (value) => {
            this.plugin.settings.aiNotesGroupFolder = value.trim() || "AI Notes";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Vertical Tabs 分组名称")
      .setDesc("自动创建并同步到左侧垂直标签栏的分组标题（默认 AI Notes）。")
      .addText((text) =>
        text
          .setPlaceholder("AI Notes")
          .setValue(this.plugin.settings.aiNotesGroupName || "AI Notes")
          .onChange(async (value) => {
            const nextName = value.trim() || "AI Notes";
            this.plugin.settings.aiNotesGroupName = nextName;
            await this.plugin.saveSettings();
            if (this.plugin.settings.aiNotesGroupId) {
              void this.plugin.writeVerticalTabsGroupTitle(this.plugin.settings.aiNotesGroupId, nextName);
            }
          })
      );

    new Setting(containerEl)
      .setName("手动同步与切换")
      .setDesc("可立即扫描并补齐尚未打开的 AI Notes 文档，或直接切到 AI Notes 专属分组。")
      .addButton((btn) =>
        btn
          .setButtonText("立即同步到分组")
          .setCta()
          .onClick(() => {
            void this.plugin.syncAllAiNotesToGroup({ manual: true, focusGroup: false });
          })
      )
      .addButton((btn) =>
        btn
          .setButtonText("切换到 AI Notes 分组")
          .onClick(() => {
            void this.plugin.focusAiNotesGroup();
          })
      );

    new Setting(containerEl)
      .setName("显示生成中 / 待查看状态标记")
      .setDesc("在左侧 Vertical Tabs 的 AI Notes 标签页及分组标题上实时显示：生成中（旋转环）、起标题（琥珀环）、待查看（绿色脉冲点与徽标），打开对应笔记后自动清除。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.aiNotesStatusEnabled !== false)
          .onChange(async (value) => {
            this.plugin.settings.aiNotesStatusEnabled = value;
            await this.plugin.saveSettings();
            this.plugin.scheduleAiNotesStatusRender();
          })
      )
      .addButton((btn) =>
        btn
          .setButtonText("全部标为已查看")
          .onClick(() => {
            this.plugin.clearAllAiNotesUnread({ showNotice: true });
          })
      );

    containerEl.createEl("h3", { text: "常用收藏对话（显示在 ✨ 二级菜单中）" });

    new Setting(containerEl)
      .setName("管理收藏对话")
      .setDesc("收藏长期复习对话的链接（当前仅保留手动列表，不再从 Chrome 自动导入）。")
      .addButton((btn) =>
        btn
          .setButtonText("+ 手动添加")
          .setCta()
          .onClick(async () => {
            this.plugin.settings.savedChats.push({ name: "", url: "" });
            await this.plugin.saveSettings();
            this.display();
          })
      );

    (this.plugin.settings.savedChats || []).forEach((chat, idx) => {
      const row = new Setting(containerEl)
        .addText((text) =>
          text
            .setPlaceholder("名称（如：口腔颌面外科）")
            .setValue(chat.name || "")
            .onChange(async (val) => {
              this.plugin.settings.savedChats[idx].name = val.trim();
              await this.plugin.saveSettings();
            })
        )
        .addText((text) =>
          text
            .setPlaceholder("粘贴 Gemini 对话链接")
            .setValue(chat.url || "")
            .onChange(async (val) => {
              this.plugin.settings.savedChats[idx].url = val.trim();
              await this.plugin.saveSettings();
            })
        )
        .addExtraButton((btn) =>
          btn
            .setIcon("trash")
            .setTooltip("删除")
            .onClick(async () => {
              this.plugin.settings.savedChats.splice(idx, 1);
              await this.plugin.saveSettings();
              this.display();
            })
        );
      row.infoEl.remove();
    });
  }
}

module.exports = AskGeminiPlugin;
