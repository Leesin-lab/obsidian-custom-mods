"use strict";

const { Plugin, PluginSettingTab, Modal, Notice, TFolder, setIcon } = require("obsidian");

const SEMANTIC_COLORS = [
  { id: "red", label: "红", css: "var(--color-red)", hex: "#ef4444" },
  { id: "orange", label: "橙", css: "var(--color-orange)", hex: "#f97316" },
  { id: "yellow", label: "黄", css: "var(--color-yellow)", hex: "#eab308" },
  { id: "green", label: "绿", css: "var(--color-green)", hex: "#10b981" },
  { id: "cyan", label: "青", css: "var(--color-cyan)", hex: "#06b6d4" },
  { id: "blue", label: "蓝", css: "var(--color-blue)", hex: "#3b82f6" },
  { id: "purple", label: "紫", css: "var(--color-purple)", hex: "#a855f7" },
  { id: "pink", label: "粉", css: "var(--color-pink)", hex: "#ec4899" },
];

const DEFAULT_COLOR_ORDER = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink", "neutral"];

const BUCKET_META = {
  red: { label: "红", sample: "#ef4444" },
  orange: { label: "橙", sample: "#f97316" },
  yellow: { label: "黄", sample: "#eab308" },
  green: { label: "绿", sample: "#10b981" },
  cyan: { label: "青", sample: "#06b6d4" },
  blue: { label: "蓝", sample: "#3b82f6" },
  purple: { label: "紫", sample: "#a855f7" },
  pink: { label: "粉", sample: "#ec4899" },
  neutral: { label: "灰/其他", sample: "#94a3b8" },
};

const DEFAULT_SETTINGS = {
  enabled: true,
  inheritFromNN: true,
  priorityMode: "panel-rules-nn", // "panel-rules-nn" | "folders-first" | "pdf-first"
  displayStyle: "border", // "border" | "accent-bar" | "icon-and-text" | "icon-only"
  tintStrength: 100, // 20..150
  showTypeBadges: true,
  pdfEnabled: true,
  pdfColor: "var(--color-red)",
  keywordRules: [
    { id: "kw-beiyi", enabled: true, keyword: "北医", color: "var(--color-green)" },
    { id: "kw-renwei", enabled: true, keyword: "人卫", color: "var(--color-blue)" },
  ],
  folderColors: {
    "AI Notes/Gemini": "#4285f4",
    "AI Notes/ChatGPT": "#10a37f",
  },
  colorOrder: [...DEFAULT_COLOR_ORDER],
};

function normalizePath(p) {
  return String(p || "").replace(/^\/+|\/+$/g, "");
}

function getParentFolders(filePath) {
  const clean = normalizePath(filePath);
  if (!clean) return [];
  const parts = clean.split("/");
  if (parts.length <= 1) return [];
  parts.pop();
  const res = [];
  for (let i = parts.length; i >= 1; i--) {
    res.push(parts.slice(0, i).join("/"));
  }
  return res;
}

function parseColorToRgb(color) {
  if (!color || typeof color !== "string") return null;
  const s = color.trim().toLowerCase();
  const hexMatch = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hexMatch) {
    let h = hexMatch[1];
    if (h.length === 3) {
      h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    }
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
    };
  }
  const rgbMatch = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgbMatch) {
    return {
      r: Math.min(255, parseInt(rgbMatch[1], 10)),
      g: Math.min(255, parseInt(rgbMatch[2], 10)),
      b: Math.min(255, parseInt(rgbMatch[3], 10)),
    };
  }
  return null;
}

function classifyColorBucket(color) {
  if (!color || typeof color !== "string") return null;
  const trimmed = color.trim().toLowerCase();
  const sem = SEMANTIC_COLORS.find((x) => x.css.toLowerCase() === trimmed);
  if (sem) return sem.id;
  const rgb = parseColorToRgb(trimmed);
  if (!rgb) return "neutral";
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 0.12) return "neutral";
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h < 18 || h >= 342) return "red";
  if (h < 42) return "orange";
  if (h < 72) return "yellow";
  if (h < 168) return "green";
  if (h < 200) return "cyan";
  if (h < 258) return "blue";
  if (h < 300) return "purple";
  return "pink";
}

function resolveDisplayHex(color) {
  if (!color) return "#94a3b8";
  const sem = SEMANTIC_COLORS.find((x) => x.css.toLowerCase() === String(color).trim().toLowerCase());
  if (sem) return sem.hex;
  const rgb = parseColorToRgb(color);
  if (rgb) {
    const h = (n) => n.toString(16).padStart(2, "0");
    return `#${h(rgb.r)}${h(rgb.g)}${h(rgb.b)}`;
  }
  return "#64748b";
}

function ensureValidColorOrder(order) {
  const seen = new Set();
  const out = [];
  if (Array.isArray(order)) {
    for (const k of order) {
      if (BUCKET_META[k] && !seen.has(k)) {
        seen.add(k);
        out.push(k);
      }
    }
  }
  for (const k of DEFAULT_COLOR_ORDER) {
    if (!seen.has(k)) out.push(k);
  }
  return out;
}

class VtFolderColorModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen() {
    this.modalEl.addClass("vtfc-modal");
    this.titleEl.setText("标签页文件夹颜色调整面板");
    this.plugin.renderPanelInto(this.contentEl, () => this.close());
  }

  onClose() {
    this.contentEl.empty();
  }
}

class VtFolderColorSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    this.containerEl.empty();
    this.containerEl.addClass("vtfc-settings-tab");
    const heading = this.containerEl.createEl("h2", { text: "Vertical Tabs 标签页文件夹颜色" });
    heading.style.marginTop = "0";
    this.plugin.renderPanelInto(this.containerEl, null);
  }
}

class VtFolderColorsPlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    this.nnFolderColors = {};
    this.saveTimer = 0;
    this.badgeSyncTimer = 0;
    this.toolbarObs = null;
    this.refreshTimers = [];
    this.activeModal = null;

    await this.reloadNNFolderColors();
    this.applyBodyStyleAttrs();
    this.installHooks();

    this.addSettingTab(new VtFolderColorSettingTab(this.app, this));

    this.addCommand({
      id: "open-vt-folder-color-panel",
      name: "打开标签页文件夹颜色调整面板",
      callback: () => this.openPanelModal(),
    });

    this.addCommand({
      id: "refresh-and-sort-vt-folder-colors",
      name: "立即刷新并按颜色排序全部标签页分组",
      callback: () => this.forceRefresh(true, true),
    });

    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        this.mountToolbarButtons();
        this.scheduleSyncTabTypeBadges(40);
      })
    );

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.scheduleSyncTabTypeBadges(40);
      })
    );

    this.registerEvent(
      this.app.workspace.on("file-open", () => {
        this.scheduleSyncTabTypeBadges(60);
      })
    );

    if (this.app.metadataCache && typeof this.app.metadataCache.on === "function") {
      this.registerEvent(
        this.app.metadataCache.on("changed", () => {
          this.scheduleSyncTabTypeBadges(80);
        })
      );
    }

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFolder) || !file.path || file.path === "/") return;
        this.addFolderColorMenuItems(menu, file.path);
      })
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (file instanceof TFolder && this.settings.folderColors[oldPath]) {
          const next = { ...this.settings.folderColors };
          next[file.path] = next[oldPath];
          delete next[oldPath];
          this.settings.folderColors = next;
          this.scheduleSaveAndRefresh(false);
        } else if (file instanceof TFolder) {
          const prefix = oldPath + "/";
          let changed = false;
          const next = { ...this.settings.folderColors };
          for (const k of Object.keys(next)) {
            if (k.startsWith(prefix)) {
              next[file.path + "/" + k.slice(prefix.length)] = next[k];
              delete next[k];
              changed = true;
            }
          }
          if (changed) {
            this.settings.folderColors = next;
            this.scheduleSaveAndRefresh(false);
          }
        }
      })
    );

    // Mount palette button into Vertical Tabs toolbar whenever VT sidebar appears
    this.toolbarObs = new MutationObserver(() => {
      this.mountToolbarButtons();
      this.scheduleSyncTabTypeBadges(60);
    });
    const workspaceEl = document.querySelector(".workspace");
    if (workspaceEl) {
      this.toolbarObs.observe(workspaceEl, { childList: true, subtree: true });
    }

    // Trigger refresh across async plugin load orders (Vertical Tabs / Notebook Navigator)
    for (const delay of [80, 450, 1400]) {
      const id = window.setTimeout(async () => {
        await this.reloadNNFolderColors();
        this.mountToolbarButtons();
        this.syncTabTypeBadges();
        this.forceRefresh(false, false);
      }, delay);
      this.refreshTimers.push(id);
    }
  }

  onunload() {
    for (const id of this.refreshTimers) window.clearTimeout(id);
    this.refreshTimers = [];
    if (this.saveTimer) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = 0;
    }
    if (this.badgeSyncTimer) {
      window.clearTimeout(this.badgeSyncTimer);
      this.badgeSyncTimer = 0;
    }
    if (this.toolbarObs) {
      this.toolbarObs.disconnect();
      this.toolbarObs = null;
    }
    if (this.activeModal) {
      try { this.activeModal.close(); } catch (_) {}
      this.activeModal = null;
    }
    document.querySelectorAll('.clickable-icon[data-action="vtfc-colors"]').forEach((el) => el.remove());
    document.querySelectorAll(".obsidian-vertical-tabs-container .tree-item.is-tab[data-vtfc-kind]").forEach((el) => el.removeAttribute("data-vtfc-kind"));
    document.querySelectorAll(".obsidian-vertical-tabs-container .vt-nav-item[data-vtfc-nav-color]").forEach((el) => {
      el.removeAttribute("data-vtfc-nav-color");
      el.removeAttribute("data-vtfc-nav-explicit");
      el.style.removeProperty("--vt-custom-color");
    });
    document.body.removeAttribute("data-vtfc-style");
    document.body.removeAttribute("data-vtfc-type-badges");
    document.body.style.removeProperty("--vtfc-tint-strength");
    if (globalThis.__vtTabColorResolver === this._resolverFn) delete globalThis.__vtTabColorResolver;
    if (globalThis.__vtTabColorRank === this._rankFn) delete globalThis.__vtTabColorRank;
    if (typeof globalThis.__vtForceColorRefresh === "function") {
      try { globalThis.__vtForceColorRefresh(false); } catch (_) {}
    }
  }

  async loadSettings() {
    const raw = (await this.loadData()) || {};
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...raw,
      folderColors: raw.folderColors && typeof raw.folderColors === "object"
        ? { ...raw.folderColors }
        : { ...DEFAULT_SETTINGS.folderColors },
      keywordRules: Array.isArray(raw.keywordRules)
        ? raw.keywordRules.map((r, i) => ({
            id: r?.id || `kw-${Date.now()}-${i}`,
            enabled: r?.enabled !== false,
            keyword: String(r?.keyword || "").trim(),
            color: String(r?.color || "var(--color-blue)"),
          }))
        : DEFAULT_SETTINGS.keywordRules.map((r) => ({ ...r })),
      colorOrder: ensureValidColorOrder(raw.colorOrder),
      tintStrength: Math.max(20, Math.min(150, Number(raw.tintStrength) || 100)),
    };
  }

  async saveSettingsNow() {
    await this.saveData(this.settings);
  }

  scheduleSaveAndRefresh(forceColorSort = false) {
    this.applyBodyStyleAttrs();
    this.forceRefresh(forceColorSort, false);
    if (this.saveTimer) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = 0;
      this.saveSettingsNow().catch((err) => console.error("vt-folder-colors save error", err));
    }, 150);
  }

  applyBodyStyleAttrs() {
    document.body.setAttribute("data-vtfc-style", this.settings.displayStyle || "border");
    document.body.setAttribute("data-vtfc-type-badges", this.settings.showTypeBadges !== false ? "on" : "off");
    const strength = Math.max(0.2, Math.min(1.5, (Number(this.settings.tintStrength) || 100) / 100));
    document.body.style.setProperty("--vtfc-tint-strength", String(strength.toFixed(2)));
  }

  getFrontmatterForPath(filePath) {
    try {
      const clean = normalizePath(filePath);
      if (!clean) return null;
      return this.app?.metadataCache?.getCache?.(clean)?.frontmatter || null;
    } catch (_) {
      return null;
    }
  }

  classifyPathKind(filePath, viewType = "", isPdf = false) {
    if (isPdf || viewType === "mobile-ink-annotation-view" || /\.pdf$/i.test(filePath || "")) return "pdf";
    const p = normalizePath(filePath);
    if (!p) return "";
    if (p.startsWith("必背数据速查表/") || /数据速查|速查表/.test(p)) return "sheet";
    if (p.startsWith("wiki/")) return "book";

    // AI 来源图标：ChatGPT / Gemini Chat / Gemini Task（笔记本图标）
    const fm = this.getFrontmatterForPath(p);
    const fmTags = Array.isArray(fm?.tags)
      ? fm.tags.map((t) => String(t || "").toLowerCase())
      : (typeof fm?.tags === "string" ? [fm.tags.toLowerCase()] : []);
    const fmMode = String(fm?.gemini_mode || fm?.source_mode || fm?.mode || fm?.kind || fm?.type || "").trim().toLowerCase();
    const fmService = String(fm?.service || "").trim().toLowerCase();
    const fmSource = String(fm?.source || "").trim().toLowerCase();

    const isGeminiTask =
      /(?:^|\/)(?:gemini[-_ ]?task|任务)(?:\/|$)/i.test(p) ||
      /^(?:task|gemini[-_ ]?task)$/i.test(fmMode) ||
      fmTags.some((t) => /^(?:gemini[-_ ]?task|gemini任务|task)$/.test(t)) ||
      (fmSource.includes("gemini.google.com") && /\/(?:task|tasks|agent|scheduled|actions)(?:\/|\?|$)/i.test(fmSource));
    if (isGeminiTask) return "gemini-task";

    if (p.startsWith("AI Notes/ChatGPT/") || fmService === "chatgpt" || /chatgpt\.com|chat\.openai\.com/.test(fmSource)) {
      return "chatgpt";
    }
    if (p.startsWith("AI Notes/Gemini/") || fmService === "gemini" || fmSource.includes("gemini.google.com")) {
      return "gemini";
    }
    return "";
  }

  classifyTabKind(leaf) {
    if (!leaf) return "";
    const { path, viewType, isPdf } = this.extractLeafInfo(leaf);
    return this.classifyPathKind(path, viewType, isPdf);
  }

  scheduleSyncTabTypeBadges(delay = 50) {
    if (this.badgeSyncTimer) window.clearTimeout(this.badgeSyncTimer);
    this.badgeSyncTimer = window.setTimeout(() => {
      this.badgeSyncTimer = 0;
      this.syncTabTypeBadges();
    }, delay);
  }

  syncTabTypeBadges() {
    const enabled = this.settings.showTypeBadges !== false;
    const tabEls = document.querySelectorAll(".obsidian-vertical-tabs-container .tree-item.is-tab[data-id]:not(.vt-nav-item)");
    if (tabEls.length) {
      if (!enabled) {
        for (const el of tabEls) {
          if (el.hasAttribute("data-vtfc-kind")) el.removeAttribute("data-vtfc-kind");
        }
      } else {
        const leafMap = new Map();
        if (typeof this.app?.workspace?.iterateAllLeaves === "function") {
          this.app.workspace.iterateAllLeaves((leaf) => {
            if (leaf && leaf.id) leafMap.set(String(leaf.id), leaf);
          });
        }
        for (const el of tabEls) {
          const id = el.getAttribute("data-id") || "";
          const leaf = leafMap.get(id) || this.app?.workspace?.getLeafById?.(id) || null;
          const kind = leaf ? this.classifyTabKind(leaf) : "";
          if (kind) {
            if (el.getAttribute("data-vtfc-kind") !== kind) el.setAttribute("data-vtfc-kind", kind);
          } else if (el.hasAttribute("data-vtfc-kind")) {
            el.removeAttribute("data-vtfc-kind");
          }
        }
      }
    }
    this.syncNavItemColors();
  }

  syncNavItemColors() {
    const navItems = document.querySelectorAll(".obsidian-vertical-tabs-container .vt-nav-item");
    if (!navItems.length) return;
    const colorsOn = Boolean(this.settings.enabled);
    const badgesOn = this.settings.showTypeBadges !== false;
    for (const el of navItems) {
      const selfEl = el.querySelector(":scope > .tree-item-self");
      const rawPath = el.getAttribute("data-path") || (selfEl && selfEl.getAttribute("title")) || "";
      const itemPath = normalizePath(rawPath);
      const isFolder = el.classList.contains("vt-nav-folder");
      let color = null;
      let isExplicit = false;
      if (colorsOn && itemPath) {
        if (isFolder) {
          const info = this.getFolderEffectiveInfo(itemPath);
          color = info.color;
          isExplicit = info.source === "panel" || info.source === "nn";
        } else {
          color = this.resolvePathColor(itemPath, /\.pdf$/i.test(itemPath));
        }
      }
      if (color) {
        if (el.getAttribute("data-vtfc-nav-color") !== "1") el.setAttribute("data-vtfc-nav-color", "1");
        if (el.style.getPropertyValue("--vt-custom-color") !== color) el.style.setProperty("--vt-custom-color", color);
        if (isFolder && isExplicit) {
          if (el.getAttribute("data-vtfc-nav-explicit") !== "1") el.setAttribute("data-vtfc-nav-explicit", "1");
        } else if (el.hasAttribute("data-vtfc-nav-explicit")) {
          el.removeAttribute("data-vtfc-nav-explicit");
        }
      } else {
        if (el.hasAttribute("data-vtfc-nav-color")) el.removeAttribute("data-vtfc-nav-color");
        if (el.hasAttribute("data-vtfc-nav-explicit")) el.removeAttribute("data-vtfc-nav-explicit");
        if (el.style.getPropertyValue("--vt-custom-color")) el.style.removeProperty("--vt-custom-color");
      }

      if (!isFolder && badgesOn && itemPath) {
        const kind = this.classifyPathKind(itemPath, "", /\.pdf$/i.test(itemPath));
        if (kind) {
          if (el.getAttribute("data-vtfc-kind") !== kind) el.setAttribute("data-vtfc-kind", kind);
        } else if (el.hasAttribute("data-vtfc-kind")) {
          el.removeAttribute("data-vtfc-kind");
        }
      } else if (el.hasAttribute("data-vtfc-kind")) {
        el.removeAttribute("data-vtfc-kind");
      }
    }
  }

  applyFolderColor(folderPath, picked) {
    const clean = normalizePath(folderPath);
    if (!clean) return;
    const next = { ...this.settings.folderColors };
    if (!picked) delete next[clean];
    else next[clean] = picked;
    this.settings.folderColors = next;
    let clearedTabs = 0;
    if (picked && typeof globalThis.__vtClearManualColorForFolder === "function") {
      try {
        clearedTabs = Number(globalThis.__vtClearManualColorForFolder(this.app, clean)) || 0;
      } catch (_) {}
    }
    this.scheduleSaveAndRefresh(false);
    if (clearedTabs > 0) {
      new Notice(`已同步文件夹颜色，并清除 ${clearedTabs} 个标签的旧手动覆盖色`, 2600);
    }
  }

  addFolderColorMenuItems(menu, folderPath) {
    const clean = normalizePath(folderPath);
    if (!clean) return;
    const current = this.settings.folderColors[clean] || null;
    const applyColor = (picked) => this.applyFolderColor(clean, picked);
    menu.addSeparator();
    menu.addItem((item) => {
      item.setTitle("设置文件夹颜色（同步标签页）").setIcon("palette");
      if (typeof item.setSubmenu === "function") {
        const sub = item.setSubmenu();
        for (const sc of SEMANTIC_COLORS) {
          sub.addItem((si) => {
            si.setTitle(sc.label).setChecked(Boolean(current && current.toLowerCase() === sc.css.toLowerCase()));
            if (typeof si.setIcon === "function") si.setIcon("circle");
            si.onClick(() => applyColor(sc.css));
            try {
              if (si.iconEl) {
                si.iconEl.style.color = sc.hex;
                const svg = si.iconEl.querySelector("svg");
                if (svg) svg.style.fill = sc.hex;
              }
            } catch (_) {}
          });
        }
        sub.addSeparator();
        if (current) {
          sub.addItem((si) =>
            si.setTitle("清除本文件夹颜色（改为继承/默认）").setIcon("rotate-ccw").onClick(() => applyColor(null))
          );
        }
        sub.addItem((si) =>
          si.setTitle("打开调色盘（自定义颜色…）").setIcon("sliders-horizontal").onClick(() => this.openPanelModal())
        );
      } else {
        item.onClick(() => this.openPanelModal());
      }
    });
  }

  async reloadNNFolderColors() {
    const liveNN = this.app.plugins?.plugins?.["notebook-navigator"]?.settings?.folderColors;
    if (liveNN && typeof liveNN === "object") {
      this.nnFolderColors = { ...liveNN };
      return this.nnFolderColors;
    }
    try {
      const cfgDir = this.app.vault?.configDir || ".obsidian";
      const path = `${cfgDir}/plugins/notebook-navigator/data.json`;
      if (await this.app.vault.adapter.exists(path)) {
        const text = await this.app.vault.adapter.read(path);
        const parsed = JSON.parse(text);
        if (parsed?.folderColors && typeof parsed.folderColors === "object") {
          this.nnFolderColors = { ...parsed.folderColors };
          return this.nnFolderColors;
        }
      }
    } catch (_) {}
    this.nnFolderColors = {};
    return this.nnFolderColors;
  }

  extractLeafInfo(leaf) {
    const vs = leaf && typeof leaf.getViewState === "function" ? leaf.getViewState() : null;
    const viewType = vs?.type || "";
    const file = leaf?.view?.file || null;
    const path = file?.path || vs?.state?.file || "";
    const isPdf =
      viewType === "pdf" ||
      file?.extension?.toLowerCase?.() === "pdf" ||
      /\.pdf$/i.test(path);
    return { path: normalizePath(path), viewType, isPdf };
  }

  matchFolderColor(filePath, includePanel, includeNN) {
    const ancestors = getParentFolders(filePath);
    for (const dir of ancestors) {
      if (includePanel && this.settings.folderColors[dir]) {
        return { color: this.settings.folderColors[dir], source: "panel", folder: dir };
      }
      if (includeNN && this.settings.inheritFromNN && this.nnFolderColors[dir]) {
        return { color: this.nnFolderColors[dir], source: "nn", folder: dir };
      }
    }
    return null;
  }

  matchKeywordColor(filePath) {
    if (!filePath) return null;
    const rules = Array.isArray(this.settings.keywordRules) ? this.settings.keywordRules : [];
    const hits = [];
    for (const rule of rules) {
      if (!rule || !rule.enabled || !rule.keyword || !rule.color) continue;
      if (filePath.includes(rule.keyword)) hits.push(rule);
    }
    if (hits.length === 1) return hits[0].color;
    if (hits.length > 1) {
      // Pick the rule matching the deepest (last) path segment
      let best = hits[0];
      let bestIdx = -1;
      for (const h of hits) {
        const idx = filePath.lastIndexOf(h.keyword);
        if (idx > bestIdx) {
          bestIdx = idx;
          best = h;
        }
      }
      return best.color;
    }
    return null;
  }

  resolvePathColor(filePath, isPdf = false) {
    if (!this.settings.enabled) return null;
    const clean = normalizePath(filePath);
    if (!clean && !isPdf) return null;

    const panelMatch = this.matchFolderColor(clean, true, false);
    const anyFolderMatch = this.matchFolderColor(clean, true, true);
    const pdfMatch = this.settings.pdfEnabled && isPdf ? this.settings.pdfColor || "var(--color-red)" : null;
    const kwMatch = this.matchKeywordColor(clean);
    const nnMatch = this.matchFolderColor(clean, false, true);

    const mode = this.settings.priorityMode || "panel-rules-nn";
    if (mode === "pdf-first") {
      return pdfMatch || panelMatch?.color || kwMatch || nnMatch?.color || null;
    }
    if (mode === "folders-first") {
      return anyFolderMatch?.color || pdfMatch || kwMatch || null;
    }
    return panelMatch?.color || pdfMatch || kwMatch || nnMatch?.color || null;
  }

  resolveLeafColor(leaf) {
    if (!this.settings.enabled) return null;
    const { path, isPdf } = this.extractLeafInfo(leaf);
    return this.resolvePathColor(path, isPdf);
  }

  getFolderEffectiveInfo(folderPath) {
    const clean = normalizePath(folderPath);
    if (this.settings.folderColors[clean]) {
      return { color: this.settings.folderColors[clean], source: "panel", from: clean };
    }
    const parts = clean.split("/").filter(Boolean);
    for (let i = parts.length - 1; i >= 1; i--) {
      const anc = parts.slice(0, i).join("/");
      if (this.settings.folderColors[anc]) {
        return { color: this.settings.folderColors[anc], source: "inherit-panel", from: anc };
      }
    }
    if (this.settings.inheritFromNN) {
      if (this.nnFolderColors[clean]) {
        return { color: this.nnFolderColors[clean], source: "nn", from: clean };
      }
      for (let i = parts.length - 1; i >= 1; i--) {
        const anc = parts.slice(0, i).join("/");
        if (this.nnFolderColors[anc]) {
          return { color: this.nnFolderColors[anc], source: "inherit-nn", from: anc };
        }
      }
    }
    return { color: null, source: "none", from: "" };
  }

  getColorRank(color) {
    if (!color) return 999;
    const bucket = classifyColorBucket(color) || "neutral";
    const order = ensureValidColorOrder(this.settings.colorOrder);
    const idx = order.indexOf(bucket);
    return idx === -1 ? 500 : idx;
  }

  installHooks() {
    this._resolverFn = (_app, leaf) => this.resolveLeafColor(leaf);
    this._rankFn = (color) => this.getColorRank(color);
    globalThis.__vtTabColorResolver = this._resolverFn;
    globalThis.__vtTabColorRank = this._rankFn;
  }

  forceRefresh(forceColorSort = false, showNotice = false) {
    this.installHooks();
    this.syncTabTypeBadges();
    if (typeof globalThis.__vtForceColorRefresh === "function") {
      globalThis.__vtForceColorRefresh(Boolean(forceColorSort));
      if (showNotice) {
        new Notice(forceColorSort ? "已刷新标签页颜色，并对全部标签组按颜色排序" : "已刷新标签页颜色");
      }
      return true;
    }
    if (showNotice) {
      new Notice("未检测到 Vertical Tabs v2 颜色补丁，请先运行 patch_vertical_tabs_auto_color.py --apply 并重载 Obsidian。");
    }
    return false;
  }

  openPanelModal() {
    if (this.activeModal) {
      try { this.activeModal.close(); } catch (_) {}
    }
    const modal = new VtFolderColorModal(this.app, this);
    this.activeModal = modal;
    const origOnClose = modal.onClose.bind(modal);
    modal.onClose = () => {
      origOnClose();
      if (this.activeModal === modal) this.activeModal = null;
    };
    modal.open();
  }

  mountToolbarButtons() {
    const containers = document.querySelectorAll(".workspace-leaf-content[data-type='vertical-tabs']");
    for (const c of containers) {
      const sortBtn = c.querySelector('.clickable-icon[data-action="sort-tabs"]');
      if (!sortBtn || !sortBtn.parentElement) continue;
      if (sortBtn.parentElement.querySelector('.clickable-icon[data-action="vtfc-colors"]')) continue;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "clickable-icon nav-action-button vtfc-toolbar-btn";
      btn.setAttribute("data-action", "vtfc-colors");
      btn.setAttribute("aria-label", "标签页文件夹颜色设置");
      btn.title = "标签页文件夹颜色调整面板";
      setIcon(btn, "palette");
      btn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.openPanelModal();
      });
      sortBtn.after(btn);
    }
  }

  getAllFoldersSorted() {
    const all = this.app.vault.getAllLoadedFiles ? this.app.vault.getAllLoadedFiles() : [];
    const folders = all
      .filter((f) => f instanceof TFolder && f.path && f.path !== "/")
      .map((f) => f.path);
    folders.sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true, sensitivity: "base" }));
    return folders;
  }

  detectIntegrationStatus() {
    const vtPatched = typeof globalThis.__vtForceColorRefresh === "function";
    const vtSortActive = typeof globalThis.__vtIsColorSortActive === "function" && globalThis.__vtIsColorSortActive();
    const hasNN = Boolean(this.app.plugins?.plugins?.["notebook-navigator"] || Object.keys(this.nnFolderColors).length > 0);
    const hasAskGemini = Boolean(this.app.plugins?.plugins?.["ask-gemini"]);
    return {
      vtPatched,
      vtSortActive,
      hasNN,
      nnColorCount: Object.keys(this.nnFolderColors).length,
      hasAskGemini,
    };
  }

  async importNNColorsToPanel() {
    await this.reloadNNFolderColors();
    const keys = Object.keys(this.nnFolderColors);
    if (!keys.length) {
      new Notice("Notebook Navigator 当前没有设置任何文件夹颜色。");
      return 0;
    }
    const next = { ...this.settings.folderColors };
    let count = 0;
    for (const k of keys) {
      if (!next[k]) {
        next[k] = this.nnFolderColors[k];
        count++;
      }
    }
    this.settings.folderColors = next;
    await this.saveSettingsNow();
    this.forceRefresh(false, false);
    new Notice(count > 0 ? `已从 Notebook Navigator 导入 ${count} 个文件夹颜色。` : "NN 中已有的文件夹颜色均已在本面板配置。");
    return count;
  }

  renderPanelInto(containerEl, onClose) {
    containerEl.empty();
    const root = containerEl.createDiv({ cls: "vtfc-panel" });

    // 1. Integration & quick action bar
    const status = this.detectIntegrationStatus();
    const statusBar = root.createDiv({ cls: "vtfc-status-bar" });
    const chips = statusBar.createDiv({ cls: "vtfc-status-chips" });
    const addChip = (text, cls) => chips.createSpan({ cls: `vtfc-chip ${cls}`, text });
    addChip(status.vtPatched ? "VT 补丁已联动" : "VT 补丁未检测到", status.vtPatched ? "is-ok" : "is-warn");
    addChip(status.vtSortActive ? "颜色排序运行中" : "当前非颜色排序", status.vtSortActive ? "is-ok" : "is-muted");
    addChip(
      status.hasNN ? `NN 颜色 ${status.nnColorCount} 项` : "未检测到 NN",
      status.hasNN ? "is-info" : "is-muted"
    );
    if (status.hasAskGemini) {
      addChip("已兼容 ask-gemini 状态", "is-info");
    }

    const actions = statusBar.createDiv({ cls: "vtfc-status-actions" });
    const btnRefresh = actions.createEl("button", { cls: "vtfc-btn", text: "刷新颜色" });
    btnRefresh.addEventListener("click", () => this.forceRefresh(false, true));
    const btnSort = actions.createEl("button", { cls: "vtfc-btn is-primary", text: "全部按颜色排序" });
    btnSort.addEventListener("click", () => {
      this.forceRefresh(true, true);
      rerender();
    });

    const rerender = () => {
      this.renderPanelInto(containerEl, onClose);
    };

    // 2. General settings card
    const genCard = root.createDiv({ cls: "vtfc-card" });
    genCard.createDiv({ cls: "vtfc-card-title", text: "基础规则与显示样式" });

    const makeRow = (parent, label, desc) => {
      const row = parent.createDiv({ cls: "vtfc-row" });
      const info = row.createDiv({ cls: "vtfc-row-info" });
      info.createDiv({ cls: "vtfc-row-label", text: label });
      if (desc) info.createDiv({ cls: "vtfc-row-desc", text: desc });
      const ctrl = row.createDiv({ cls: "vtfc-row-ctrl" });
      return ctrl;
    };

    const makeToggle = (parent, label, desc, checked, onChange) => {
      const ctrl = makeRow(parent, label, desc);
      const wrap = ctrl.createEl("label", { cls: "vtfc-switch" });
      const cb = wrap.createEl("input", { type: "checkbox" });
      cb.checked = Boolean(checked);
      wrap.createSpan({ cls: "vtfc-switch-slider" });
      cb.addEventListener("change", () => onChange(cb.checked));
    };

    makeToggle(
      genCard,
      "启用最小文件夹自动着色",
      "关闭后所有自动着色停用（手动右键「更改颜色」仍保留）",
      this.settings.enabled,
      (val) => {
        this.settings.enabled = val;
        this.scheduleSaveAndRefresh(false);
      }
    );

    makeToggle(
      genCard,
      "显示类型标志（教材 / PDF / 速查表 / GPT & Gemini）",
      "wiki/ 显示书本，PDF 显示带框「PDF」，速查表显示表格，ChatGPT/Gemini Chat/Gemini Task 显示对应标志与笔记本图标",
      this.settings.showTypeBadges !== false,
      (val) => {
        this.settings.showTypeBadges = val;
        this.scheduleSaveAndRefresh(false);
      }
    );

    makeToggle(
      genCard,
      "只读继承 Notebook Navigator 文件夹颜色",
      "不修改 NN 配置；未在本面板设置的文件夹会自动沿用 NN 的最近祖先颜色",
      this.settings.inheritFromNN,
      (val) => {
        this.settings.inheritFromNN = val;
        this.scheduleSaveAndRefresh(false);
        rerenderFolderTree();
      }
    );

    // Priority selector
    const prioCtrl = makeRow(
      genCard,
      "规则优先级",
      "默认推荐：既让精确子文件夹颜色生效，又兼容 NN 顶层 wiki 蓝与「北医」绿"
    );
    const prioSel = prioCtrl.createEl("select", { cls: "dropdown vtfc-select" });
    [
      ["panel-rules-nn", "本面板精确文件夹 > 关键词/PDF > NN 继承"],
      ["folders-first", "全部最小文件夹颜色 > 关键词/PDF"],
      ["pdf-first", "PDF 始终最优先 > 本面板 > 关键词 > NN"],
    ].forEach(([val, text]) => {
      const opt = prioSel.createEl("option", { value: val, text });
      if (this.settings.priorityMode === val) opt.selected = true;
    });
    prioSel.addEventListener("change", () => {
      this.settings.priorityMode = prioSel.value;
      this.scheduleSaveAndRefresh(false);
    });

    // Display style selector
    const styleCtrl = makeRow(
      genCard,
      "标签着色样式",
      "统一控制 Vertical Tabs 中所有自动/手动着色标签页的视觉形态"
    );
    const styleSel = styleCtrl.createEl("select", { cls: "dropdown vtfc-select" });
    [
      ["border", "圆角彩色边框 + 浅底 + 文字（默认）"],
      ["accent-bar", "左侧彩色竖条 + 浅底 + 图标"],
      ["icon-and-text", "无外框，图标 + 标题着色"],
      ["icon-only", "仅左侧文件图标着色（最克制）"],
    ].forEach(([val, text]) => {
      const opt = styleSel.createEl("option", { value: val, text });
      if (this.settings.displayStyle === val) opt.selected = true;
    });
    styleSel.addEventListener("change", () => {
      this.settings.displayStyle = styleSel.value;
      this.scheduleSaveAndRefresh(false);
    });

    // Tint strength slider
    const tintCtrl = makeRow(genCard, "背景/边框显色强度", "数值越低越柔和，100% 为默认效果");
    const tintVal = tintCtrl.createSpan({ cls: "vtfc-slider-val", text: `${this.settings.tintStrength}%` });
    const tintRange = tintCtrl.createEl("input", {
      type: "range",
      cls: "vtfc-range",
      attr: { min: "20", max: "150", step: "5" },
    });
    tintRange.value = String(this.settings.tintStrength);
    tintRange.addEventListener("input", () => {
      const v = Number(tintRange.value) || 100;
      this.settings.tintStrength = v;
      tintVal.setText(`${v}%`);
      this.scheduleSaveAndRefresh(false);
    });

    // 3. Special PDF & Keyword rules
    const ruleCard = root.createDiv({ cls: "vtfc-card" });
    const ruleHeader = ruleCard.createDiv({ cls: "vtfc-card-header" });
    ruleHeader.createDiv({ cls: "vtfc-card-title", text: "PDF 与路径关键词规则（可选）" });
    const addRuleBtn = ruleHeader.createEl("button", { cls: "vtfc-btn vtfc-btn-sm", text: "+ 添加关键词" });
    addRuleBtn.addEventListener("click", () => {
      this.settings.keywordRules.push({
        id: `kw-${Date.now()}`,
        enabled: true,
        keyword: "",
        color: "var(--color-purple)",
      });
      this.scheduleSaveAndRefresh(false);
      rerender();
    });

    const buildColorPicker = (currentColor, onPick, allowClear) => {
      const wrap = createDiv({ cls: "vtfc-swatch-bar" });
      for (const sc of SEMANTIC_COLORS) {
        const dot = wrap.createEl("button", {
          type: "button",
          cls: "vtfc-swatch",
          attr: { title: `${sc.label} (${sc.css})` },
        });
        dot.style.backgroundColor = sc.hex;
        if (currentColor && currentColor.toLowerCase() === sc.css.toLowerCase()) {
          dot.addClass("is-active");
        }
        dot.addEventListener("click", () => onPick(sc.css));
      }
      const hexInput = wrap.createEl("input", {
        type: "color",
        cls: "vtfc-color-input",
        attr: { title: "自定义任意颜色" },
      });
      hexInput.value = resolveDisplayHex(currentColor);
      hexInput.addEventListener("input", () => onPick(hexInput.value));
      if (allowClear) {
        const clr = wrap.createEl("button", {
          type: "button",
          cls: "vtfc-btn-clear",
          text: "默认",
          attr: { title: "清除本文件夹颜色（改为向上继承或无色）" },
        });
        clr.addEventListener("click", () => onPick(null));
      }
      return wrap;
    };

    // PDF row
    const pdfRow = ruleCard.createDiv({ cls: "vtfc-rule-row" });
    const pdfCb = pdfRow.createEl("input", { type: "checkbox" });
    pdfCb.checked = Boolean(this.settings.pdfEnabled);
    pdfCb.addEventListener("change", () => {
      this.settings.pdfEnabled = pdfCb.checked;
      this.scheduleSaveAndRefresh(false);
    });
    pdfRow.createSpan({ cls: "vtfc-rule-tag", text: "PDF 文件（.pdf）" });
    pdfRow.appendChild(
      buildColorPicker(
        this.settings.pdfColor,
        (c) => {
          if (!c) return;
          this.settings.pdfColor = c;
          this.scheduleSaveAndRefresh(false);
          rerender();
        },
        false
      )
    );

    // Keyword rows
    for (let i = 0; i < this.settings.keywordRules.length; i++) {
      const rule = this.settings.keywordRules[i];
      const kwRow = ruleCard.createDiv({ cls: "vtfc-rule-row" });
      const cb = kwRow.createEl("input", { type: "checkbox" });
      cb.checked = rule.enabled !== false;
      cb.addEventListener("change", () => {
        rule.enabled = cb.checked;
        this.scheduleSaveAndRefresh(false);
      });
      const input = kwRow.createEl("input", {
        type: "text",
        cls: "vtfc-kw-input",
        attr: { placeholder: "路径包含关键词（如 北医）" },
      });
      input.value = rule.keyword || "";
      input.addEventListener("input", () => {
        rule.keyword = input.value.trim();
        this.scheduleSaveAndRefresh(false);
      });
      kwRow.appendChild(
        buildColorPicker(
          rule.color,
          (c) => {
            if (!c) return;
            rule.color = c;
            this.scheduleSaveAndRefresh(false);
            rerender();
          },
          false
        )
      );
      const del = kwRow.createEl("button", {
        type: "button",
        cls: "vtfc-btn-clear",
        text: "删除",
      });
      del.addEventListener("click", () => {
        this.settings.keywordRules.splice(i, 1);
        this.scheduleSaveAndRefresh(false);
        rerender();
      });
    }

    // 4. Folder color mapping card (core minimal-folder editor)
    const folderCard = root.createDiv({ cls: "vtfc-card" });
    const folderHeader = folderCard.createDiv({ cls: "vtfc-card-header" });
    folderHeader.createDiv({ cls: "vtfc-card-title", text: "最小文件夹颜色表（越深层的子文件夹优先级越高）" });
    const folderBtns = folderHeader.createDiv({ cls: "vtfc-header-btns" });
    const importBtn = folderBtns.createEl("button", {
      cls: "vtfc-btn vtfc-btn-sm",
      text: "从 NN 导入",
      attr: { title: "将 Notebook Navigator 的 folderColors 复制到本面板（不覆盖已有项）" },
    });
    importBtn.addEventListener("click", async () => {
      await this.importNNColorsToPanel();
      rerenderFolderTree();
    });

    const filterRow = folderCard.createDiv({ cls: "vtfc-filter-row" });
    const filterInput = filterRow.createEl("input", {
      type: "search",
      cls: "vtfc-filter-input",
      attr: { placeholder: "筛选文件夹（如 AI Notes、Gemini、正畸、北医）…" },
    });
    const onlyConfiguredWrap = filterRow.createEl("label", { cls: "vtfc-only-configured" });
    const onlyConfiguredCb = onlyConfiguredWrap.createEl("input", { type: "checkbox" });
    onlyConfiguredWrap.createSpan({ text: "仅看已着色" });

    const treeContainer = folderCard.createDiv({ cls: "vtfc-folder-list" });
    const allFolders = this.getAllFoldersSorted();
    const expandedSet = new Set(["AI Notes", "wiki", "必背数据速查表", "浓缩重编题库_PDF"]);

    const getVisibleFolders = () => {
      const q = filterInput.value.trim().toLowerCase();
      const onlySet = onlyConfiguredCb.checked;
      return allFolders.filter((fp) => {
        if (q && !fp.toLowerCase().includes(q)) return false;
        if (onlySet) {
          const eff = this.getFolderEffectiveInfo(fp);
          if (!this.settings.folderColors[fp] && eff.source !== "nn") return false;
        }
        if (!q && !onlySet) {
          const segs = fp.split("/");
          for (let i = 1; i < segs.length; i++) {
            const parent = segs.slice(0, i).join("/");
            if (!expandedSet.has(parent)) return false;
          }
        }
        return true;
      });
    };

    const hasChildFolder = (fp) => allFolders.some((other) => other.startsWith(fp + "/"));

    const rerenderFolderTree = () => {
      treeContainer.empty();
      const q = filterInput.value.trim();
      const list = getVisibleFolders();
      if (!list.length) {
        treeContainer.createDiv({ cls: "vtfc-empty", text: "没有匹配的文件夹" });
        return;
      }
      for (const fp of list) {
        const segs = fp.split("/");
        const depth = Math.max(0, segs.length - 1);
        const eff = this.getFolderEffectiveInfo(fp);
        const row = treeContainer.createDiv({ cls: "vtfc-folder-row" });
        const left = row.createDiv({ cls: "vtfc-folder-left" });
        left.style.paddingLeft = q || onlyConfiguredCb.checked ? "4px" : `${depth * 16 + 4}px`;

        if (!q && !onlyConfiguredCb.checked && hasChildFolder(fp)) {
          const tog = left.createSpan({
            cls: `vtfc-folder-toggle ${expandedSet.has(fp) ? "is-open" : ""}`,
            text: "▸",
          });
          tog.addEventListener("click", () => {
            if (expandedSet.has(fp)) expandedSet.delete(fp);
            else expandedSet.add(fp);
            rerenderFolderTree();
          });
        } else {
          left.createSpan({ cls: "vtfc-folder-toggle is-leaf", text: "" });
        }

        const previewDot = left.createSpan({ cls: "vtfc-folder-dot" });
        if (eff.color) {
          previewDot.style.backgroundColor = eff.color;
          previewDot.addClass("is-colored");
        }

        const nameWrap = left.createDiv({ cls: "vtfc-folder-name-wrap" });
        nameWrap.createDiv({ cls: "vtfc-folder-name", text: q || onlyConfiguredCb.checked ? fp : segs[segs.length - 1] });
        const sourceText =
          eff.source === "panel"
            ? "本面板"
            : eff.source === "nn"
              ? "来自 NN"
              : eff.source === "inherit-panel"
                ? `继承自 ${eff.from}`
                : eff.source === "inherit-nn"
                  ? `继承 NN: ${eff.from}`
                  : "未着色";
        nameWrap.createDiv({ cls: `vtfc-folder-src src-${eff.source}`, text: sourceText });

        const right = row.createDiv({ cls: "vtfc-folder-right" });
        right.appendChild(
          buildColorPicker(
            this.settings.folderColors[fp] || null,
            (picked) => {
              this.applyFolderColor(fp, picked);
              rerenderFolderTree();
            },
            Boolean(this.settings.folderColors[fp])
          )
        );
      }
    };

    filterInput.addEventListener("input", rerenderFolderTree);
    onlyConfiguredCb.addEventListener("change", rerenderFolderTree);
    rerenderFolderTree();

    // 5. Color sort bucket order card
    const orderCard = root.createDiv({ cls: "vtfc-card" });
    orderCard.createDiv({ cls: "vtfc-card-title", text: "「按颜色分类 + 序号排序」色系先后顺序" });
    orderCard.createDiv({
      cls: "vtfc-row-desc",
      text: "任意 #hex 自定义颜色与语义色都会按色相自动归桶，再按下方顺序分组（同色系内按章节序号与标题排序）。",
    });
    const orderList = orderCard.createDiv({ cls: "vtfc-order-list" });
    const order = ensureValidColorOrder(this.settings.colorOrder);
    order.forEach((bucketId, idx) => {
      const meta = BUCKET_META[bucketId];
      const pill = orderList.createDiv({ cls: "vtfc-order-pill" });
      const sw = pill.createSpan({ cls: "vtfc-order-dot" });
      sw.style.backgroundColor = meta.sample;
      pill.createSpan({ text: meta.label });
      if (idx > 0) {
        const up = pill.createEl("button", { type: "button", cls: "vtfc-order-btn", text: "←", attr: { title: "前移" } });
        up.addEventListener("click", () => {
          const next = [...order];
          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
          this.settings.colorOrder = next;
          this.scheduleSaveAndRefresh(false);
          rerender();
        });
      }
      if (idx < order.length - 1) {
        const down = pill.createEl("button", { type: "button", cls: "vtfc-order-btn", text: "→", attr: { title: "后移" } });
        down.addEventListener("click", () => {
          const next = [...order];
          [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
          this.settings.colorOrder = next;
          this.scheduleSaveAndRefresh(false);
          rerender();
        });
      }
    });

    // 6. Conflict note
    const note = root.createDiv({ cls: "vtfc-conflict-note" });
    note.createEl("div", {
      text: "冲突说明：ask-gemini 对 AI Notes/Gemini 与 AI Notes/ChatGPT 的静态图标着色会被本插件的标签颜色接管（已自动预设蓝 #4285f4 / 绿 #10a37f 无缝衔接）；「生成中 / 起标题 / 待查看 / 失败」动态徽标与动画不受影响。Notebook Navigator 仅只读读取，不会被覆盖。",
    });
  }
}

module.exports = VtFolderColorsPlugin;
