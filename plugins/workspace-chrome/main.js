"use strict";

const {
  Plugin,
  PluginSettingTab,
  Modal,
  Menu,
  ItemView,
  WorkspaceLeaf,
  Notice,
  FuzzySuggestModal,
  TFolder,
  Platform,
  setIcon,
} = require("obsidian");

const BAR_STYLE_ID = "wc-bar-dynamic-rules";

const COMMON_ICONS = [
  "star", "zap", "bot", "palette", "search", "folder", "file-text", "book-open",
  "bookmark", "pin", "sparkles", "layout-dashboard", "sliders", "wrench", "terminal",
  "eye", "eye-off", "refresh-cw", "plus", "check", "layers", "list", "grid", "compass",
  "clock", "calendar", "tag", "hash", "link", "paperclip", "download", "upload", "share",
  "printer", "scissors", "copy", "command", "keyboard", "moon", "sun", "globe", "help-circle",
];

const BARS = [
  {
    id: "ribbon",
    label: "左侧 Ribbon 快捷栏",
    desc: "最左侧竖向图标栏（各插件与核心命令入口）",
    selector: ".workspace-ribbon.mod-left .side-dock-actions",
    itemSelector: ":scope > .clickable-icon",
    supportsCustom: true,
    hideToggleKey: "hideRibbon",
    hideToggleLabel: "隐藏整条 Ribbon 栏",
  },
  {
    id: "left-tabs",
    label: "左侧边栏顶部标签栏",
    desc: "文件列表 / 书签 / 搜索 / 垂直标签栏 / Notebook Navigator 等图标",
    selector: ".workspace-split.mod-left-split .workspace-tab-header-container-inner",
    itemSelector: ":scope > .workspace-tab-header",
    supportsCustom: false,
    hideToggleKey: "hideLeftTabs",
    hideToggleLabel: "隐藏左侧边栏顶部标签栏",
  },
  {
    id: "right-tabs",
    label: "右侧边栏顶部标签栏",
    desc: "反链 / 出链 / 标签 / 属性 / 大纲 / 伴读图板 / OmniChat / Claudian 等",
    selector: ".workspace-split.mod-right-split .workspace-tab-header-container-inner",
    itemSelector: ":scope > .workspace-tab-header",
    supportsCustom: false,
    hideToggleKey: "hideRightTabs",
    hideToggleLabel: "隐藏右侧边栏顶部标签栏",
  },
  {
    id: "vt-toolbar",
    label: "Vertical Tabs 工具栏",
    desc: "垂直标签栏顶部的排序、调色板、专注模式、定位等动作按钮",
    selector: '.workspace-leaf-content[data-type="vertical-tabs"] .nav-buttons-container',
    itemSelector: ":scope > .clickable-icon",
    supportsCustom: true,
    hideToggleKey: "hideVtToolbar",
    hideToggleLabel: "隐藏 Vertical Tabs 顶部工具栏",
  },
  {
    id: "view-actions",
    label: "当前页右上角动作栏",
    desc: "主编辑区活动标签页右上角的阅读/编辑切换、更多及插件按钮",
    selector: ".workspace-split.mod-root .workspace-leaf.mod-active .view-header .view-actions",
    itemSelector: ":scope > .clickable-icon",
    supportsCustom: true,
    hideToggleKey: "hideViewActions",
    hideToggleLabel: "隐藏页面右上角动作栏",
  },
  {
    id: "status-bar",
    label: "底部状态栏",
    desc: "窗口右下角字数、反向链接、同步状态、工作区切换等状态项",
    selector: ".status-bar",
    itemSelector: ":scope > .status-bar-item",
    supportsCustom: true,
    hideToggleKey: "hideStatusBar",
    hideToggleLabel: "隐藏底部状态栏",
  },
];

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

const KNOWN_KEY_PREFIX_RE = /^(?:type|custom|lbl|act|plug|txt|cls|idx)-/;

const DEFAULT_SETTINGS = {
  schemaVersion: 1,
  modules: {
    barManager: true,
    sidebarAutohide: true,
    vtFolderColors: true,
    crossTabHistory: true,
  },
  bars: {
    barVisibility: {
      hideRibbon: false,
      hideLeftTabs: false,
      hideRightTabs: false,
      hideVtToolbar: false,
      hideViewActions: false,
      hideStatusBar: true,
      hideEditingToolbar: false,
    },
    hidden: {
      "left-tabs": ["type-bookmarks", "type-search"],
      "right-tabs": [
        "type-backlink",
        "type-outgoing-link",
        "type-tag",
        "type-all-properties",
        "type-file-properties",
        "type-outline",
      ],
      ribbon: [],
      "status-bar": [],
    },
    orders: {},
    aliases: {},
    customItems: {
      ribbon: [],
      "vt-toolbar": [],
      "view-actions": [],
      "status-bar": [],
    },
  },
  autohide: {
    leftSidebar: true,
    rightSidebar: true,
    leftTopBar: true,
    leftBottomBar: true,
    leftRibbon: true,
    openDelayMs: 140,
    closeDelayMs: 380,
    showDurationMs: 200,
    hideDurationMs: 200,
    blurCloseDelayMs: 300,
  },
  popoutSidebars: {
    enabled: true,
    leftWidth: 300,
    rightWidth: 380,
    leftPinned: false,
    rightPinned: false,
    leftActiveType: "",
    rightActiveType: "",
  },
  vtColors: {
    enabled: true,
    inheritFromNN: true,
    priorityMode: "panel-rules-nn",
    displayStyle: "border",
    tintStrength: 100,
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
      "必背数据速查表": "var(--color-cyan)",
      "浓缩重编题库_PDF": "var(--color-pink)",
    },
    colorOrder: [...DEFAULT_COLOR_ORDER],
  },
};

function clampMs(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function safeAttrKey(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function escapeCssAttr(val) {
  return String(val || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function normalizeBarKey(barId, key) {
  const s = String(key || "").trim();
  if (!s) return "";
  if ((barId === "left-tabs" || barId === "right-tabs") && !KNOWN_KEY_PREFIX_RE.test(s)) {
    return `type-${safeAttrKey(s)}`;
  }
  return s;
}

function normalizeBarKeyMap(rawMap, fallbackMap = {}) {
  const src = rawMap && typeof rawMap === "object" ? rawMap : fallbackMap;
  const out = {};
  for (const [barId, arr] of Object.entries(src || {})) {
    if (!Array.isArray(arr)) continue;
    const seen = new Set();
    const list = [];
    for (const item of arr) {
      const k = normalizeBarKey(barId, item);
      if (k && !seen.has(k)) {
        seen.add(k);
        list.push(k);
      }
    }
    out[barId] = list;
  }
  return out;
}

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
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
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

class CommandPickerModal extends FuzzySuggestModal {
  constructor(app, onPick) {
    super(app);
    this.onPick = onPick;
    this.setPlaceholder("搜索要添加到栏位的 Obsidian 命令…");
  }

  getItems() {
    const cmds = this.app.commands?.commands || {};
    return Object.values(cmds)
      .filter((c) => c && c.id && c.name)
      .sort((a, b) => String(a.name).localeCompare(String(b.name), "zh-CN"));
  }

  getItemText(item) {
    return `${item.name} ${item.id}`;
  }

  onChooseItem(item) {
    if (typeof this.onPick === "function") this.onPick(item);
  }
}

class IconPickerModal extends Modal {
  constructor(app, currentIcon, onPick) {
    super(app);
    this.currentIcon = currentIcon || "star";
    this.onPick = onPick;
  }

  onOpen() {
    this.modalEl.addClass("bm-icon-modal");
    this.titleEl.setText("选择按钮图标（Lucide 图标名）");
    const body = this.contentEl;
    const input = body.createEl("input", {
      type: "text",
      cls: "bm-input",
      attr: { placeholder: "也可直接输入任意 Lucide 图标名，如 bot / palette / zap" },
    });
    input.value = this.currentIcon;

    const applyRow = body.createDiv({ cls: "bm-icon-apply-row" });
    const preview = applyRow.createSpan({ cls: "bm-icon-preview" });
    try { setIcon(preview, this.currentIcon); } catch (_) {}
    input.addEventListener("input", () => {
      preview.empty();
      try { setIcon(preview, input.value.trim() || "star"); } catch (_) {}
    });
    const okBtn = applyRow.createEl("button", { cls: "bm-btn is-primary", text: "使用此图标" });
    okBtn.addEventListener("click", () => {
      this.onPick(input.value.trim() || "star");
      this.close();
    });

    const grid = body.createDiv({ cls: "bm-icon-grid" });
    for (const ic of COMMON_ICONS) {
      const cell = grid.createEl("button", {
        type: "button",
        cls: `bm-icon-cell ${ic === this.currentIcon ? "is-active" : ""}`,
        attr: { title: ic },
      });
      try { setIcon(cell, ic); } catch (_) {}
      cell.addEventListener("click", () => {
        this.onPick(ic);
        this.close();
      });
    }
  }
}

class WorkspaceChromeModal extends Modal {
  constructor(app, plugin, initialTab = "bars") {
    super(app);
    this.plugin = plugin;
    this.initialTab = initialTab;
  }

  onOpen() {
    this.modalEl.addClass("wc-modal");
    this.titleEl.setText("Workspace Chrome · 工作区界面总管");
    this.plugin.activeTopTab = this.initialTab || this.plugin.activeTopTab || "bars";
    this.plugin.renderUnifiedUI(this.contentEl, () => this.close());
  }

  onClose() {
    this.contentEl.empty();
  }
}

class WorkspaceChromeSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    this.containerEl.empty();
    this.containerEl.addClass("wc-settings-tab");
    const h = this.containerEl.createEl("h2", { text: "Workspace Chrome（工作区界面总管）" });
    h.style.marginTop = "0";
    this.plugin.renderUnifiedUI(this.containerEl, null);
  }
}

class WorkspaceChromePlugin extends Plugin {
  async onload() {
    await this.loadSettings();

    // Shared UI state
    this.activeTopTab = "bars";
    this.activeBarId = "ribbon";
    this.activeModal = null;
    this.saveTimer = 0;

    // Bar Manager state
    this.customRibbonEls = new Map();
    this.customStatusEls = new Map();
    this.barSyncTimer = 0;

    // Auto-Hide state
    this._cleanupSidebarsAutoHide = null;
    this._autohideCtrl = null;
    this._popoutSidebarMap = new Map();
    this._popoutSidebarInstalled = false;

    // Cross-Tab History state
    this._navBackStack = [];
    this._navForwardStack = [];
    this._navCurrent = null;
    this._navNativeBaselines = new Map();
    this._navJumping = false;
    this._navJumpToken = 0;
    this._navPendingTimer = 0;
    this._cleanupCrossTabHistory = null;

    // VT Folder Colors state
    this.nnFolderColors = {};
    this.badgeSyncTimer = 0;
    this.toolbarObs = null;
    this.refreshTimers = [];

    // 1. Apply startup CSS & body classes immediately (zero first-frame flash)
    this.applyDynamicBarCss();
    this.syncAutohideBodyClasses();

    // 2. Settings tab, ribbon icon & commands
    this.addSettingTab(new WorkspaceChromeSettingTab(this.app, this));

    this.addRibbonIcon("layout-dashboard", "工作区界面总管（工具栏 / 自动收起 / 标签配色）", () => {
      this.openManagerModal("bars");
    });

    this.addCommand({
      id: "open-workspace-chrome",
      name: "打开工作区界面总管（工具栏 / 自动收起 / 标签配色）",
      callback: () => this.openManagerModal("bars"),
    });
    this.addCommand({
      id: "open-bar-manager",
      name: "打开 Bar 总管（可视化管理所有工具栏）",
      callback: () => this.openManagerModal("bars"),
    });
    this.addCommand({
      id: "open-sidebar-autohide",
      name: "打开侧边栏自动收起设置",
      callback: () => this.openManagerModal("autohide"),
    });
    this.addCommand({
      id: "open-vt-folder-color-panel",
      name: "打开标签页文件夹颜色调整面板",
      callback: () => this.openManagerModal("vt-colors"),
    });
    this.addCommand({
      id: "refresh-and-sort-vt-folder-colors",
      name: "立即刷新并按颜色排序全部标签页分组",
      callback: () => this.forceRefreshVtColors(true, true),
    });
    this.addCommand({
      id: "cross-tab-go-back",
      name: "跨标签返回上一处（兼容 Vertical Tabs 跨分组）",
      callback: () => this.navGo("back"),
    });
    this.addCommand({
      id: "cross-tab-go-forward",
      name: "跨标签前进到下一处（兼容 Vertical Tabs 跨分组）",
      callback: () => this.navGo("forward"),
    });
    this.addCommand({
      id: "toggle-popout-left-sidebar",
      name: "切换当前新窗口左侧边栏",
      callback: () => this.toggleActivePopoutSidebar("left"),
    });
    this.addCommand({
      id: "toggle-popout-right-sidebar",
      name: "切换当前新窗口右侧边栏",
      callback: () => this.toggleActivePopoutSidebar("right"),
    });

    // 3. Init VT Folder Colors hooks & events
    await this.reloadNNFolderColors();
    this.applyVtModuleState();

    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        if (this.settings.modules.barManager) this.scheduleBarSync(180);
        if (this.settings.modules.vtFolderColors) {
          this.mountVtToolbarButtons();
          this.scheduleSyncTabTypeBadges(40);
        }
      })
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        if (this.settings.modules.barManager) this.scheduleBarSync(120);
        if (this.settings.modules.vtFolderColors) this.scheduleSyncTabTypeBadges(40);
      })
    );
    this.registerEvent(
      this.app.workspace.on("file-open", () => {
        if (this.settings.modules.vtFolderColors) this.scheduleSyncTabTypeBadges(60);
      })
    );
    if (this.app.metadataCache && typeof this.app.metadataCache.on === "function") {
      this.registerEvent(
        this.app.metadataCache.on("changed", () => {
          if (this.settings.modules.vtFolderColors) this.scheduleSyncTabTypeBadges(80);
        })
      );
    }
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!this.settings.modules.vtFolderColors) return;
        if (!(file instanceof TFolder) || !file.path || file.path === "/") return;
        this.addFolderColorMenuItems(menu, file.path);
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (!(file instanceof TFolder)) return;
        const fc = this.settings.vtColors.folderColors;
        if (fc[oldPath]) {
          const next = { ...fc };
          next[file.path] = next[oldPath];
          delete next[oldPath];
          this.settings.vtColors.folderColors = next;
          this.scheduleSaveAndRefreshVt(false);
        } else {
          const prefix = oldPath + "/";
          let changed = false;
          const next = { ...fc };
          for (const k of Object.keys(next)) {
            if (k.startsWith(prefix)) {
              next[file.path + "/" + k.slice(prefix.length)] = next[k];
              delete next[k];
              changed = true;
            }
          }
          if (changed) {
            this.settings.vtColors.folderColors = next;
            this.scheduleSaveAndRefreshVt(false);
          }
        }
      })
    );

    // 4. Mount VT toolbar observer
    this.toolbarObs = new MutationObserver(() => {
      if (!this.settings.modules.vtFolderColors) return;
      this.mountVtToolbarButtons();
      this.scheduleSyncTabTypeBadges(60);
    });
    const workspaceEl = document.querySelector(".workspace");
    if (workspaceEl) {
      this.toolbarObs.observe(workspaceEl, { childList: true, subtree: true });
    }

    // 5. Install desktop sidebar auto-hide controller
    if (!Platform.isMobile) {
      this.installSidebarsAutoHideController();
      this.installPopoutSidebars();
    }

    // 5B. Install cross-tab & cross-group navigation history (fixes Vertical Tabs + open-tab-settings jump back)
    this.installCrossTabHistory();

    // 6. Post-layout initialization
    this.app.workspace.onLayoutReady(() => {
      this.recordActiveRootLeaf();
      this.syncAllRootNavButtons();
      if (!Platform.isMobile && this.settings.popoutSidebars?.enabled) {
        this.syncAllPopoutSidebars();
      }
      if (this.settings.modules.barManager) {
        this.mountCustomBarItems();
        this.stampAllBars();
        this.applyDynamicBarCss();
        window.setTimeout(() => {
          if (!this.settings.modules.barManager) return;
          this.mountCustomBarItems();
          this.stampAllBars();
          this.applyDynamicBarCss();
        }, 900);
      }
      if (this.settings.modules.vtFolderColors) {
        for (const delay of [80, 450, 1400]) {
          const id = window.setTimeout(async () => {
            if (!this.settings.modules.vtFolderColors) return;
            await this.reloadNNFolderColors();
            this.mountVtToolbarButtons();
            this.syncTabTypeBadges();
            this.forceRefreshVtColors(false, false);
          }, delay);
          this.refreshTimers.push(id);
        }
      }
    });
  }

  onunload() {
    if (this.saveTimer) window.clearTimeout(this.saveTimer);
    if (this.barSyncTimer) window.clearTimeout(this.barSyncTimer);
    if (this.badgeSyncTimer) window.clearTimeout(this.badgeSyncTimer);
    for (const id of this.refreshTimers) window.clearTimeout(id);
    this.refreshTimers = [];

    if (this.toolbarObs) {
      this.toolbarObs.disconnect();
      this.toolbarObs = null;
    }
    if (this.activeModal) {
      try { this.activeModal.close(); } catch (_) {}
      this.activeModal = null;
    }

    // Teardown Bar Manager DOM
    this.teardownBarManagerDom();

    // Teardown Auto-Hide controller & body classes
    if (this._cleanupSidebarsAutoHide) {
      this._cleanupSidebarsAutoHide();
      this._cleanupSidebarsAutoHide = null;
    }
    this.teardownAllPopoutSidebars();

    // Teardown Cross-Tab History hooks & listeners
    if (this._cleanupCrossTabHistory) {
      this._cleanupCrossTabHistory();
      this._cleanupCrossTabHistory = null;
    }
    document.body.classList.remove(
      "wc-autohide-managed",
      "disable-autohide-left-sidebar",
      "disable-autohide-right-sidebar",
      "disable-autohide-left-top-bar",
      "disable-autohide-left-bottom-bar",
      "autohide-left-ribbon"
    );
    document.documentElement.style.removeProperty("--wc-ah-show-ms");
    document.documentElement.style.removeProperty("--wc-ah-hide-ms");

    // Teardown VT Folder Colors DOM & hooks
    this.teardownVtFolderColors(true);
  }

  async loadSettings() {
    const raw = (await this.loadData()) || {};
    const rawBars = raw.bars && typeof raw.bars === "object" ? raw.bars : {};
    const rawAuto = raw.autohide && typeof raw.autohide === "object" ? raw.autohide : {};
    const rawPop = raw.popoutSidebars && typeof raw.popoutSidebars === "object" ? raw.popoutSidebars : {};
    const rawVt = raw.vtColors && typeof raw.vtColors === "object" ? raw.vtColors : {};
    const rawMod = raw.modules && typeof raw.modules === "object" ? raw.modules : {};

    this.settings = {
      schemaVersion: 1,
      modules: {
        barManager: rawMod.barManager !== false,
        sidebarAutohide: rawMod.sidebarAutohide !== false,
        vtFolderColors: rawMod.vtFolderColors !== false,
        crossTabHistory: rawMod.crossTabHistory !== false,
      },
      bars: {
        barVisibility: {
          ...DEFAULT_SETTINGS.bars.barVisibility,
          ...(rawBars.barVisibility || {}),
        },
        hidden: normalizeBarKeyMap(rawBars.hidden, DEFAULT_SETTINGS.bars.hidden),
        orders: normalizeBarKeyMap(rawBars.orders, DEFAULT_SETTINGS.bars.orders),
        aliases: rawBars.aliases && typeof rawBars.aliases === "object" ? { ...rawBars.aliases } : {},
        customItems: {
          ribbon: Array.isArray(rawBars.customItems?.ribbon) ? [...rawBars.customItems.ribbon] : [],
          "vt-toolbar": Array.isArray(rawBars.customItems?.["vt-toolbar"]) ? [...rawBars.customItems["vt-toolbar"]] : [],
          "view-actions": Array.isArray(rawBars.customItems?.["view-actions"]) ? [...rawBars.customItems["view-actions"]] : [],
          "status-bar": Array.isArray(rawBars.customItems?.["status-bar"]) ? [...rawBars.customItems["status-bar"]] : [],
        },
      },
      autohide: {
        leftSidebar: rawAuto.leftSidebar !== false,
        rightSidebar: rawAuto.rightSidebar !== false,
        leftTopBar: rawAuto.leftTopBar !== false,
        leftBottomBar: rawAuto.leftBottomBar !== false,
        leftRibbon: rawAuto.leftRibbon !== false,
        openDelayMs: clampMs(rawAuto.openDelayMs, 140, 0, 1000),
        closeDelayMs: clampMs(rawAuto.closeDelayMs, 380, 0, 2000),
        showDurationMs: clampMs(rawAuto.showDurationMs, 200, 0, 800),
        hideDurationMs: clampMs(rawAuto.hideDurationMs, 200, 0, 800),
        blurCloseDelayMs: clampMs(rawAuto.blurCloseDelayMs, 300, 0, 1500),
      },
      popoutSidebars: {
        enabled: rawPop.enabled !== false,
        leftWidth: clampMs(rawPop.leftWidth, 300, 220, 700),
        rightWidth: clampMs(rawPop.rightWidth, 380, 240, 760),
        leftPinned: Boolean(rawPop.leftPinned),
        rightPinned: Boolean(rawPop.rightPinned),
        leftActiveType: String(rawPop.leftActiveType || "").trim(),
        rightActiveType: String(rawPop.rightActiveType || "").trim(),
      },
      vtColors: {
        ...DEFAULT_SETTINGS.vtColors,
        ...rawVt,
        folderColors:
          rawVt.folderColors && typeof rawVt.folderColors === "object"
            ? { ...rawVt.folderColors }
            : { ...DEFAULT_SETTINGS.vtColors.folderColors },
        keywordRules: Array.isArray(rawVt.keywordRules)
          ? rawVt.keywordRules.map((r, i) => ({
              id: r?.id || `kw-${Date.now()}-${i}`,
              enabled: r?.enabled !== false,
              keyword: String(r?.keyword || "").trim(),
              color: String(r?.color || "var(--color-blue)"),
            }))
          : DEFAULT_SETTINGS.vtColors.keywordRules.map((r) => ({ ...r })),
        colorOrder: ensureValidColorOrder(rawVt.colorOrder),
        tintStrength: Math.max(20, Math.min(150, Number(rawVt.tintStrength) || 100)),
      },
    };
  }

  async saveSettingsNow() {
    await this.saveData(this.settings);
  }

  scheduleSave() {
    if (this.saveTimer) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = 0;
      this.saveSettingsNow().catch((err) => console.error("[workspace-chrome] save failed:", err));
    }, 150);
  }

  openManagerModal(tab = "bars") {
    if (this.activeModal) {
      try { this.activeModal.close(); } catch (_) {}
    }
    const modal = new WorkspaceChromeModal(this.app, this, tab);
    this.activeModal = modal;
    const origClose = modal.onClose.bind(modal);
    modal.onClose = () => {
      origClose();
      if (this.activeModal === modal) this.activeModal = null;
    };
    modal.open();
  }

  /* ========================================================================
   * ENGINE 1: BAR MANAGER
   * ======================================================================== */

  teardownBarManagerDom() {
    const styleEl = document.getElementById(BAR_STYLE_ID);
    if (styleEl) styleEl.remove();
    document.querySelectorAll("[data-bm-custom-id]").forEach((el) => el.remove());
    document.querySelectorAll("[data-bm-id]").forEach((el) => el.removeAttribute("data-bm-id"));
    document.querySelectorAll(".bm-flash-highlight").forEach((el) => el.classList.remove("bm-flash-highlight"));
    this.customRibbonEls.clear();
    this.customStatusEls.clear();
  }

  scheduleBarSync(delay = 140) {
    if (this.barSyncTimer) window.clearTimeout(this.barSyncTimer);
    this.barSyncTimer = window.setTimeout(() => {
      this.barSyncTimer = 0;
      if (!this.settings.modules.barManager) return;
      this.mountCustomBarItems();
      this.stampAllBars();
      this.applyDynamicBarCss();
    }, delay);
  }

  getItemRawKey(barId, el, index) {
    const customId = el.getAttribute("data-bm-custom-id");
    if (customId) return `custom-${customId}`;
    if (barId === "left-tabs" || barId === "right-tabs") {
      const dt = el.getAttribute("data-type");
      if (dt) return `type-${safeAttrKey(dt)}`;
    }
    if (barId === "vt-toolbar") {
      const act = el.getAttribute("data-action");
      if (act) return `act-${safeAttrKey(act)}`;
    }
    const aria = el.getAttribute("aria-label") || el.getAttribute("title") || "";
    if (aria) return `lbl-${safeAttrKey(aria)}`;
    const dataPlugin = el.getAttribute("data-plugin") || el.getAttribute("data-action") || "";
    if (dataPlugin) return `plug-${safeAttrKey(dataPlugin)}`;
    const txt = (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 32);
    if (txt && barId === "status-bar") return `txt-${safeAttrKey(txt)}`;
    const cls = Array.from(el.classList || [])
      .filter(
        (c) =>
          !c.startsWith("is-") &&
          !c.startsWith("mod-") &&
          c !== "clickable-icon" &&
          c !== "status-bar-item" &&
          c !== "nav-action-button" &&
          c !== "view-action" &&
          c !== "side-dock-ribbon-action"
      )
      .slice(0, 2)
      .join("-");
    if (cls) return `cls-${safeAttrKey(cls)}`;
    return `idx-${index}`;
  }

  getItemDisplayLabel(barId, el, key) {
    const fullId = `${barId}:${key}`;
    if (this.settings.bars.aliases[fullId]) return this.settings.bars.aliases[fullId];
    const aria = (el.getAttribute("aria-label") || el.getAttribute("title") || "").trim();
    if (aria) return aria;
    const innerText = (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 42);
    if (innerText) return innerText;
    const dt = el.getAttribute("data-type") || el.getAttribute("data-action") || "";
    if (dt) return dt;
    return key;
  }

  stampBar(bar) {
    const containers = document.querySelectorAll(bar.selector);
    const items = [];
    const seenKeys = new Map();
    const firstContainer = containers[0] || null;
    containers.forEach((ctn, cIdx) => {
      const els = ctn.querySelectorAll(bar.itemSelector);
      const localSeen = new Map();
      els.forEach((el, idx) => {
        if (!(el instanceof HTMLElement)) return;
        const baseKey = this.getItemRawKey(bar.id, el, idx);
        const dup = localSeen.get(baseKey) || 0;
        localSeen.set(baseKey, dup + 1);
        const key = dup > 0 ? `${baseKey}-${dup + 1}` : baseKey;
        const fullId = `${bar.id}:${key}`;
        if (el.getAttribute("data-bm-id") !== fullId) {
          el.setAttribute("data-bm-id", fullId);
        }
        if (cIdx === 0 && !seenKeys.has(key)) {
          seenKeys.set(key, true);
          const customId = el.getAttribute("data-bm-custom-id") || "";
          const svg = el.querySelector("svg");
          items.push({
            barId: bar.id,
            key,
            fullId,
            label: this.getItemDisplayLabel(bar.id, el, key),
            rawLabel: (el.getAttribute("aria-label") || el.getAttribute("title") || el.textContent || "").trim().slice(0, 60),
            svgHtml: svg ? svg.outerHTML : "",
            el,
            isCustom: Boolean(customId),
            customId,
            sourceHint: el.getAttribute("data-lpl-proxy")
              ? "lazy-plugin-loader"
              : customId
                ? "自定义快捷方式"
                : el.getAttribute("data-type")
                  ? `type: ${el.getAttribute("data-type")}`
                  : el.getAttribute("data-action")
                    ? `action: ${el.getAttribute("data-action")}`
                    : bar.id,
          });
        }
      });
    });
    return { bar, container: firstContainer, items };
  }

  stampAllBars() {
    const result = {};
    for (const bar of BARS) {
      result[bar.id] = this.stampBar(bar);
    }
    return result;
  }

  mountCustomBarItems() {
    const ci = this.settings.bars.customItems;

    // 1. Ribbon custom items
    const wantedRibbon = new Set();
    for (const item of ci.ribbon || []) {
      wantedRibbon.add(item.id);
      if (!this.customRibbonEls.has(item.id)) {
        const el = this.addRibbonIcon(item.icon || "star", item.label || item.commandName || item.commandId, () => {
          this.app.commands?.executeCommandById?.(item.commandId);
        });
        if (el) {
          el.setAttribute("data-bm-custom-id", item.id);
          this.customRibbonEls.set(item.id, el);
        }
      } else {
        const el = this.customRibbonEls.get(item.id);
        if (el) {
          el.setAttribute("aria-label", item.label || item.commandName || item.commandId);
          el.empty();
          try { setIcon(el, item.icon || "star"); } catch (_) {}
        }
      }
    }
    for (const [id, el] of this.customRibbonEls.entries()) {
      if (!wantedRibbon.has(id)) {
        try { el.remove(); } catch (_) {}
        this.customRibbonEls.delete(id);
      }
    }

    // 2. Status bar custom items
    const wantedStatus = new Set();
    for (const item of ci["status-bar"] || []) {
      wantedStatus.add(item.id);
      let el = this.customStatusEls.get(item.id);
      if (!el) {
        el = this.addStatusBarItem();
        el.addClass("mod-clickable", "bm-custom-status");
        el.setAttribute("data-bm-custom-id", item.id);
        el.addEventListener("click", () => {
          this.app.commands?.executeCommandById?.(item.commandId);
        });
        this.customStatusEls.set(item.id, el);
      }
      el.empty();
      el.setAttribute("aria-label", item.label || item.commandName || item.commandId);
      const icSpan = el.createSpan({ cls: "bm-status-icon" });
      try { setIcon(icSpan, item.icon || "star"); } catch (_) {}
      if (item.label) el.createSpan({ text: ` ${item.label}` });
    }
    for (const [id, el] of this.customStatusEls.entries()) {
      if (!wantedStatus.has(id)) {
        try { el.remove(); } catch (_) {}
        this.customStatusEls.delete(id);
      }
    }

    // 3. VT toolbar & View actions custom buttons
    for (const barId of ["vt-toolbar", "view-actions"]) {
      const bar = BARS.find((b) => b.id === barId);
      const list = ci[barId] || [];
      const wanted = new Set(list.map((x) => x.id));
      document.querySelectorAll(`${bar.selector} > [data-bm-custom-id]`).forEach((node) => {
        if (!wanted.has(node.getAttribute("data-bm-custom-id"))) node.remove();
      });
      document.querySelectorAll(bar.selector).forEach((ctn) => {
        for (const item of list) {
          let btn = ctn.querySelector(`:scope > [data-bm-custom-id="${escapeCssAttr(item.id)}"]`);
          if (!btn) {
            btn = document.createElement("button");
            btn.type = "button";
            btn.className = "clickable-icon nav-action-button view-action bm-custom-btn";
            btn.setAttribute("data-bm-custom-id", item.id);
            btn.addEventListener("click", (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              this.app.commands?.executeCommandById?.(item.commandId);
            });
            ctn.appendChild(btn);
          }
          btn.setAttribute("aria-label", item.label || item.commandName || item.commandId);
          btn.title = item.label || item.commandName || item.commandId;
          btn.empty();
          try { setIcon(btn, item.icon || "star"); } catch (_) {}
        }
      });
    }
  }

  applyDynamicBarCss() {
    let styleEl = document.getElementById(BAR_STYLE_ID);
    if (!this.settings.modules.barManager) {
      if (styleEl) styleEl.remove();
      return;
    }
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = BAR_STYLE_ID;
      document.head.appendChild(styleEl);
    }
    const rules = [];
    const vis = this.settings.bars.barVisibility || {};
    if (vis.hideRibbon) rules.push(".workspace-ribbon.mod-left { display: none !important; }");
    if (vis.hideLeftTabs) rules.push(".workspace-split.mod-left-split .workspace-tab-header-container { display: none !important; }");
    if (vis.hideRightTabs) rules.push(".workspace-split.mod-right-split .workspace-tab-header-container { display: none !important; }");
    if (vis.hideVtToolbar) rules.push('.workspace-leaf-content[data-type="vertical-tabs"] .nav-header { display: none !important; }');
    if (vis.hideViewActions) rules.push(".workspace-split.mod-root .view-header .view-actions { display: none !important; }");
    if (vis.hideStatusBar) rules.push(".status-bar { display: none !important; }");
    if (vis.hideEditingToolbar) rules.push("#editingToolbarModalBar, .editingToolbarDefaultAesthetic, .cMenuToolbar { display: none !important; }");

    for (const bar of BARS) {
      const hiddenList = Array.isArray(this.settings.bars.hidden[bar.id]) ? this.settings.bars.hidden[bar.id] : [];
      for (const rawKey of hiddenList) {
        const key = normalizeBarKey(bar.id, rawKey);
        if (!key) continue;
        rules.push(`[data-bm-id="${escapeCssAttr(bar.id + ":" + key)}"] { display: none !important; }`);
        // Zero-flash startup hide by native data-type before onLayoutReady stamping
        if ((bar.id === "left-tabs" || bar.id === "right-tabs") && key.startsWith("type-")) {
          const dt = key.slice(5);
          const splitCls = bar.id === "left-tabs" ? ".mod-left-split" : ".mod-right-split";
          rules.push(`.workspace-split${splitCls} .workspace-tab-header[data-type="${escapeCssAttr(dt)}"] { display: none !important; }`);
        }
      }
      const orderList = Array.isArray(this.settings.bars.orders[bar.id]) ? this.settings.bars.orders[bar.id] : [];
      orderList.forEach((rawKey, idx) => {
        const key = normalizeBarKey(bar.id, rawKey);
        if (!key) return;
        rules.push(`[data-bm-id="${escapeCssAttr(bar.id + ":" + key)}"] { order: ${(idx + 1) * 10} !important; }`);
      });
    }
    styleEl.textContent = rules.join("\n");
  }

  getOrderedBarItems(barId, scannedItems) {
    const order = Array.isArray(this.settings.bars.orders[barId]) ? this.settings.bars.orders[barId] : [];
    const rank = new Map();
    order.forEach((k, i) => rank.set(normalizeBarKey(barId, k), i));
    return [...scannedItems].sort((a, b) => {
      const ra = rank.has(a.key) ? rank.get(a.key) : 9999;
      const rb = rank.has(b.key) ? rank.get(b.key) : 9999;
      return ra - rb;
    });
  }

  isBarItemHidden(barId, key) {
    const list = this.settings.bars.hidden[barId];
    return Array.isArray(list) && list.includes(key);
  }

  toggleBarItemHidden(barId, key) {
    const list = new Set(Array.isArray(this.settings.bars.hidden[barId]) ? this.settings.bars.hidden[barId] : []);
    if (list.has(key)) list.delete(key);
    else list.add(key);
    this.settings.bars.hidden[barId] = Array.from(list);
    this.applyDynamicBarCss();
    this.scheduleSave();
  }

  moveBarItem(barId, orderedKeys, key, delta) {
    const next = [...orderedKeys];
    const idx = next.indexOf(key);
    const dst = idx + delta;
    if (idx < 0 || dst < 0 || dst >= next.length) return;
    [next[idx], next[dst]] = [next[dst], next[idx]];
    this.settings.bars.orders[barId] = next;
    this.applyDynamicBarCss();
    this.scheduleSave();
  }

  flashElement(el) {
    if (!el || !el.isConnected) {
      new Notice("该按钮当前不在可见界面中（可能所属侧栏已收起）");
      return;
    }
    el.classList.remove("bm-flash-highlight");
    void el.offsetWidth;
    el.classList.add("bm-flash-highlight");
    window.setTimeout(() => el.classList.remove("bm-flash-highlight"), 1400);
  }

  detectBarOverlaps(barId) {
    const notes = [];
    const uiTweaker = this.app.plugins?.plugins?.["ui-tweaker"];
    const appCfg = this.app.vault?.config || {};
    const snippets = new Set(this.app.customCss?.enabledSnippets || appCfg.enabledCssSnippets || []);
    if (barId === "ribbon") {
      if (uiTweaker?.settings?.ribbonRevealOnHover) notes.push("ui-tweaker 已开启「悬停展开 Ribbon」");
      if (snippets.has("left-sidebar-autohide-bars")) notes.push("旧 CSS 片段 left-sidebar-autohide-bars 仍处于启用状态（建议关闭以免重复）");
    } else if (barId === "left-tabs") {
      if (snippets.has("left-sidebar-tabs-visibility")) notes.push("旧 CSS 片段 left-sidebar-tabs-visibility 仍处于启用状态（已由本插件接管，建议关闭）");
    } else if (barId === "right-tabs") {
      if (snippets.has("hide-right-sidebar-tabs")) notes.push("旧 CSS 片段 hide-right-sidebar-tabs 仍处于启用状态（已由本插件接管，建议关闭）");
    } else if (barId === "status-bar") {
      if (uiTweaker?.settings?.statusBar) notes.push("ui-tweaker 已开启隐藏整条状态栏");
      else if (Array.isArray(uiTweaker?.settings?.statusBarItems) && uiTweaker.settings.statusBarItems.some((x) => x.hidden)) {
        notes.push("ui-tweaker 中也有隐藏的状态栏项（建议只在一处管理）");
      }
    }
    return notes;
  }

  /* ========================================================================
   * ENGINE 2: SIDEBAR & RIBBON AUTO-HIDE CONTROLLER
   * ======================================================================== */

  syncAutohideBodyClasses() {
    const modOn = Boolean(this.settings.modules.sidebarAutohide);
    const ah = this.settings.autohide;
    const leftOn = modOn && Boolean(ah.leftSidebar);
    const rightOn = modOn && Boolean(ah.rightSidebar);
    const leftTopOn = modOn && Boolean(ah.leftTopBar);
    const leftBottomOn = modOn && Boolean(ah.leftBottomBar);
    const ribbonOn = modOn && Boolean(ah.leftRibbon);

    document.body.classList.toggle("wc-autohide-managed", modOn);
    // Preserve exact body class contract expected by patch_vertical_tabs_ribbon.py
    document.body.classList.toggle("disable-autohide-left-sidebar", !leftOn);
    document.body.classList.toggle("disable-autohide-right-sidebar", !rightOn);
    document.body.classList.toggle("disable-autohide-left-top-bar", !leftTopOn);
    document.body.classList.toggle("disable-autohide-left-bottom-bar", !leftBottomOn);
    document.body.classList.toggle("autohide-left-ribbon", ribbonOn);

    // Push live CSS animation duration variables for independent show/hide speeds
    const showMs = clampMs(ah.showDurationMs, 200, 0, 800);
    const hideMs = clampMs(ah.hideDurationMs, 200, 0, 800);
    document.documentElement.style.setProperty("--wc-ah-show-ms", `${showMs}ms`);
    document.documentElement.style.setProperty("--wc-ah-hide-ms", `${hideMs}ms`);
    if (this._popoutSidebarMap && this._popoutSidebarMap.size > 0) {
      for (const ctrl of this._popoutSidebarMap.values()) {
        try { ctrl.syncTimingVars(); } catch (_) {}
      }
    }

    if (this._autohideCtrl) {
      if (!leftOn) this._autohideCtrl.closeLeft();
      if (!rightOn) this._autohideCtrl.closeRight();
    }
  }

  openRightSidebar(opts = { lockMs: 1600 }) {
    if (this._autohideCtrl && typeof this._autohideCtrl.openRight === "function") {
      this._autohideCtrl.openRight(opts);
    }
  }

  closeRightSidebar() {
    if (this._autohideCtrl && typeof this._autohideCtrl.closeRight === "function") {
      this._autohideCtrl.closeRight();
    }
  }

  isRightSidebarDrawerOpen() {
    return Boolean(this._autohideCtrl && typeof this._autohideCtrl.isRightOpen === "function" && this._autohideCtrl.isRightOpen());
  }

  openLeftSidebar(opts = { lockMs: 1600 }) {
    if (this._autohideCtrl && typeof this._autohideCtrl.openLeft === "function") {
      this._autohideCtrl.openLeft(opts);
    }
  }

  closeLeftSidebar() {
    if (this._autohideCtrl && typeof this._autohideCtrl.closeLeft === "function") {
      this._autohideCtrl.closeLeft();
    }
  }

  isLeftSidebarDrawerOpen() {
    return Boolean(this._autohideCtrl && typeof this._autohideCtrl.isLeftOpen === "function" && this._autohideCtrl.isLeftOpen());
  }

  installSidebarsAutoHideController() {
    let cachedVw = window.innerWidth || 1200;
    let cachedRibbonW = 44;
    let isDragging = false;
    let menuJustClosedUntil = 0;
    let lastMenuVisible = false;
    let lastPointerX = cachedVw / 2;

    const getLeftRibbonEl = () =>
      document.querySelector(".workspace-ribbon.mod-left, .workspace-ribbon.mod-primary");
    const getLeftSplitEl = () =>
      document.querySelector(".workspace-split.mod-left-split, .workspace-split.mod-primary-split");
    const getRightSplitEl = () =>
      document.querySelector(".workspace-split.mod-right-split, .workspace-split.mod-secondary-split");

    const isLeftAutoHideActive = () =>
      !Platform.isMobile &&
      Boolean(this.settings.modules.sidebarAutohide) &&
      Boolean(this.settings.autohide.leftSidebar);
    const isRightAutoHideActive = () =>
      !Platform.isMobile &&
      Boolean(this.settings.modules.sidebarAutohide) &&
      Boolean(this.settings.autohide.rightSidebar);
    const isRibbonAutoHidden = () =>
      Boolean(this.settings.modules.sidebarAutohide) &&
      Boolean(this.settings.autohide.leftRibbon);

    const isElVisible = (el) => {
      if (!el || !el.isConnected) return false;
      const cs = window.getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };

    const hasGlobalOverlay = () => {
      for (const m of document.querySelectorAll("body > .menu, .menu")) {
        if (isElVisible(m)) return true;
      }
      for (const m of document.querySelectorAll(".modal-container")) {
        if (isElVisible(m)) return true;
      }
      for (const s of document.querySelectorAll(".suggestion-container:not(.srs-hidden-suggest)")) {
        if (isElVisible(s)) return true;
      }
      return false;
    };

    const hasBlockingModalForOpen = () => {
      for (const b of document.querySelectorAll(".modal-container, .float-search-modal")) {
        if (isElVisible(b)) return true;
      }
      return false;
    };

    const isInputFocusedInside = (el) => {
      if (!el) return false;
      const ae = document.activeElement;
      if (!ae || !el.contains(ae)) return false;
      const tag = ae.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || ae.getAttribute?.("contenteditable") === "true";
    };

    const createSideState = (side) => ({
      side,
      isOpen: false,
      openTimer: 0,
      closeTimer: 0,
      contextLockUntil: 0,
      programmaticLockUntil: 0,
      cachedDrawerW: side === "left" ? 300 : 380,
    });

    const leftState = createSideState("left");
    const rightState = createSideState("right");

    const getSideEl = (side) => (side === "left" ? getLeftSplitEl() : getRightSplitEl());
    const isSideAutoHideActive = (side) => (side === "left" ? isLeftAutoHideActive() : isRightAutoHideActive());

    const syncGeometry = () => {
      cachedVw = window.innerWidth || cachedVw;
      const rib = getLeftRibbonEl();
      cachedRibbonW = rib && rib.offsetWidth > 0 ? rib.offsetWidth : 44;
      document.documentElement.style.setProperty("--autohide-ribbon-w", `${cachedRibbonW}px`);
      const ls = getLeftSplitEl();
      if (ls && ls.offsetWidth > 120) leftState.cachedDrawerW = ls.offsetWidth;
      const rs = getRightSplitEl();
      if (rs && rs.offsetWidth > 120) rightState.cachedDrawerW = rs.offsetWidth;
    };

    const isSideLocked = (st) => {
      const el = getSideEl(st.side);
      if (!el) return false;
      if (Date.now() < st.contextLockUntil) return true;
      if (Date.now() < st.programmaticLockUntil) return true;
      if (Date.now() < menuJustClosedUntil) return true;
      if (isDragging) return true;
      if (hasGlobalOverlay()) return true;
      if (el.querySelector(".has-active-menu")) return true;
      if (st.side === "left") {
        const rib = getLeftRibbonEl();
        if (rib && rib.querySelector(".has-active-menu")) return true;
      }
      if (isInputFocusedInside(el)) return true;
      return false;
    };

    const cancelOpen = (st) => {
      if (st.openTimer) {
        window.clearTimeout(st.openTimer);
        st.openTimer = 0;
      }
    };
    const cancelClose = (st) => {
      if (st.closeTimer) {
        window.clearTimeout(st.closeTimer);
        st.closeTimer = 0;
      }
    };

    const setSideDomOpen = (side, open) => {
      const el = getSideEl(side);
      if (el) el.classList.toggle("is-autohide-open", open);
      if (side === "left") {
        const rib = getLeftRibbonEl();
        if (rib) rib.classList.toggle("is-autohide-open", open);
        const ws = document.querySelector(".workspace");
        if (ws) ws.classList.toggle("is-left-autohide-open", open);
      }
    };

    const openDrawer = (st, opts = {}) => {
      cancelOpen(st);
      cancelClose(st);
      if (!isSideAutoHideActive(st.side)) return;
      const splitObj = st.side === "left" ? this.app.workspace.leftSplit : this.app.workspace.rightSplit;
      if (splitObj && splitObj.collapsed) {
        try { splitObj.expand(); } catch (_) {}
      }
      const el = getSideEl(st.side);
      if (!el) return;
      syncGeometry();
      const other = st.side === "left" ? rightState : leftState;
      if (other.isOpen && !isSideLocked(other)) {
        closeDrawer(other, true);
      }
      setSideDomOpen(st.side, true);
      st.isOpen = true;
      if (opts && Number(opts.lockMs) > 0) {
        st.programmaticLockUntil = Math.max(st.programmaticLockUntil, Date.now() + Number(opts.lockMs));
      }
    };

    const closeDrawer = (st, force = false) => {
      cancelClose(st);
      if (!force && isSideLocked(st)) return;
      const el = getSideEl(st.side);
      if (el && st.side === "right") {
        const ae = document.activeElement;
        if (ae && ae.tagName === "WEBVIEW" && el.contains(ae)) {
          try { ae.blur(); } catch (_) {}
        }
      }
      setSideDomOpen(st.side, false);
      st.isOpen = false;
    };

    const getOpenDelayMs = () => clampMs(this.settings.autohide.openDelayMs, 140, 0, 1000);
    const getCloseDelayMs = () => clampMs(this.settings.autohide.closeDelayMs, 380, 0, 2000);
    const getBlurCloseDelayMs = () => clampMs(this.settings.autohide.blurCloseDelayMs, 300, 0, 1500);

    const scheduleOpen = (st, delay = getOpenDelayMs()) => {
      if (st.isOpen || st.openTimer) return;
      if (delay <= 0) {
        openDrawer(st);
        return;
      }
      st.openTimer = window.setTimeout(() => openDrawer(st), delay);
    };

    const scheduleClose = (st, delay = getCloseDelayMs()) => {
      if (!st.isOpen || st.closeTimer) return;
      if (isSideLocked(st)) return;
      if (delay <= 0) {
        const insideLeft = lastPointerX <= cachedRibbonW + leftState.cachedDrawerW + 20;
        const insideRight = lastPointerX >= cachedVw - rightState.cachedDrawerW - 20;
        if ((st.side === "left" && insideLeft) || (st.side === "right" && insideRight)) return;
        closeDrawer(st);
        return;
      }
      st.closeTimer = window.setTimeout(() => {
        st.closeTimer = 0;
        if (isSideLocked(st)) return;
        const insideLeft = lastPointerX <= cachedRibbonW + leftState.cachedDrawerW + 20;
        const insideRight = lastPointerX >= cachedVw - rightState.cachedDrawerW - 20;
        if ((st.side === "left" && insideLeft) || (st.side === "right" && insideRight)) return;
        closeDrawer(st);
      }, delay);
    };

    const reevaluateAfterOverlay = () => {
      for (const st of [leftState, rightState]) {
        if (!st.isOpen) continue;
        if (isSideLocked(st)) {
          cancelClose(st);
          continue;
        }
        const inside =
          st.side === "left"
            ? lastPointerX <= cachedRibbonW + st.cachedDrawerW + 20
            : lastPointerX >= cachedVw - st.cachedDrawerW - 20;
        if (!inside) scheduleClose(st, getCloseDelayMs());
      }
    };

    const onPointerMove = (ev) => {
      const x = ev.clientX;
      lastPointerX = x;
      const buttonsPressed = (ev.buttons || 0) !== 0;

      if (!isLeftAutoHideActive()) {
        if (leftState.isOpen) closeDrawer(leftState, true);
      } else if (leftState.isOpen) {
        if (x <= cachedRibbonW + leftState.cachedDrawerW) {
          leftState.programmaticLockUntil = 0;
        }
        const threshold = cachedRibbonW + leftState.cachedDrawerW + 20;
        if (x > threshold && !isSideLocked(leftState)) scheduleClose(leftState, getCloseDelayMs());
        else cancelClose(leftState);
      } else {
        const openEdge = isRibbonAutoHidden() ? 10 : cachedRibbonW + 6;
        if (x <= openEdge && (!buttonsPressed || isDragging) && !hasBlockingModalForOpen()) {
          scheduleOpen(leftState, getOpenDelayMs());
        } else {
          cancelOpen(leftState);
        }
      }

      if (!isRightAutoHideActive()) {
        if (rightState.isOpen) closeDrawer(rightState, true);
      } else if (rightState.isOpen) {
        if (x >= cachedVw - rightState.cachedDrawerW) {
          rightState.programmaticLockUntil = 0;
        }
        const threshold = cachedVw - rightState.cachedDrawerW - 20;
        if (x < threshold && !isSideLocked(rightState)) scheduleClose(rightState, getCloseDelayMs());
        else cancelClose(rightState);
      } else {
        if (x >= cachedVw - 10 && (!buttonsPressed || isDragging) && !hasBlockingModalForOpen()) {
          scheduleOpen(rightState, getOpenDelayMs());
        } else {
          cancelOpen(rightState);
        }
      }
    };

    const onPointerDown = (ev) => {
      const target = ev.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".mirb-gem-popover, .mirb-fused-gem-wrap, .mirb-fc-popover, .mobile-ink-md-source-selection-toolbar, .menu, .modal-container")) {
        return;
      }
      for (const st of [leftState, rightState]) {
        if (!st.isOpen || st.programmaticLockUntil <= 0) continue;
        const sideEl = getSideEl(st.side);
        if (sideEl && sideEl.contains(target)) continue;
        if (st.side === "left") {
          const rib = getLeftRibbonEl();
          if (rib && rib.contains(target)) continue;
        }
        st.programmaticLockUntil = 0;
        scheduleClose(st, getCloseDelayMs());
      }
    };

    const onContextMenu = (ev) => {
      const target = ev.target;
      if (!(target instanceof Element)) return;
      const ls = getLeftSplitEl();
      const rib = getLeftRibbonEl();
      const rs = getRightSplitEl();
      if ((ls && ls.contains(target)) || (rib && rib.contains(target))) {
        leftState.contextLockUntil = Date.now() + 300;
        cancelClose(leftState);
      }
      if (rs && rs.contains(target)) {
        rightState.contextLockUntil = Date.now() + 300;
        cancelClose(rightState);
      }
    };

    const onDragStart = () => {
      isDragging = true;
      cancelClose(leftState);
      cancelClose(rightState);
    };
    const onDragEnd = () => {
      isDragging = false;
      window.setTimeout(reevaluateAfterOverlay, 120);
    };
    const onDocLeave = () => {
      cancelOpen(leftState);
      cancelOpen(rightState);
      if (leftState.isOpen && !isSideLocked(leftState)) scheduleClose(leftState, getCloseDelayMs());
      if (rightState.isOpen && !isSideLocked(rightState)) scheduleClose(rightState, getCloseDelayMs());
    };
    const onWinBlur = () => {
      cancelOpen(leftState);
      cancelOpen(rightState);
      const rs = getRightSplitEl();
      const ae = document.activeElement;
      const inRightWebview = Boolean(rs && ae && ae.tagName === "WEBVIEW" && rs.contains(ae));
      if (leftState.isOpen && !isSideLocked(leftState)) scheduleClose(leftState, getBlurCloseDelayMs());
      if (rightState.isOpen && !inRightWebview && !isSideLocked(rightState)) scheduleClose(rightState, getBlurCloseDelayMs());
    };
    const onResize = () => syncGeometry();

    const overlayObserver = new MutationObserver(() => {
      const nowVisible = hasGlobalOverlay();
      if (nowVisible) {
        lastMenuVisible = true;
        if (leftState.isOpen) cancelClose(leftState);
        if (rightState.isOpen) cancelClose(rightState);
      } else if (lastMenuVisible) {
        lastMenuVisible = false;
        menuJustClosedUntil = Date.now() + 420;
        window.setTimeout(reevaluateAfterOverlay, 450);
      }
    });
    overlayObserver.observe(document.body, { childList: true });

    syncGeometry();
    document.addEventListener("pointermove", onPointerMove, { passive: true, capture: true });
    document.addEventListener("pointerdown", onPointerDown, { passive: true, capture: true });
    document.addEventListener("contextmenu", onContextMenu, { passive: true, capture: true });
    document.addEventListener("dragstart", onDragStart, { passive: true, capture: true });
    document.addEventListener("dragend", onDragEnd, { passive: true, capture: true });
    document.addEventListener("drop", onDragEnd, { passive: true, capture: true });
    document.documentElement.addEventListener("mouseleave", onDocLeave, { passive: true });
    window.addEventListener("blur", onWinBlur, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    this.registerEvent(this.app.workspace.on("layout-change", onResize));

    this._autohideCtrl = {
      openLeft: (opts) => openDrawer(leftState, opts),
      openRight: (opts) => openDrawer(rightState, opts),
      closeLeft: () => closeDrawer(leftState, true),
      closeRight: () => closeDrawer(rightState, true),
      isLeftOpen: () => Boolean(leftState.isOpen),
      isRightOpen: () => Boolean(rightState.isOpen),
    };

    this._cleanupSidebarsAutoHide = () => {
      overlayObserver.disconnect();
      cancelOpen(leftState);
      cancelClose(leftState);
      cancelOpen(rightState);
      cancelClose(rightState);
      document.removeEventListener("pointermove", onPointerMove, { capture: true });
      document.removeEventListener("pointerdown", onPointerDown, { capture: true });
      document.removeEventListener("contextmenu", onContextMenu, { capture: true });
      document.removeEventListener("dragstart", onDragStart, { capture: true });
      document.removeEventListener("dragend", onDragEnd, { capture: true });
      document.removeEventListener("drop", onDragEnd, { capture: true });
      document.documentElement.removeEventListener("mouseleave", onDocLeave);
      window.removeEventListener("blur", onWinBlur);
      window.removeEventListener("resize", onResize);
      setSideDomOpen("left", false);
      setSideDomOpen("right", false);
      this._autohideCtrl = null;
    };
  }

  /* ========================================================================
   * ENGINE 4: CROSS-TAB & CROSS-GROUP NAVIGATION HISTORY
   * ======================================================================== */

  isValidRootLeaf(leaf) {
    if (!leaf) return false;
    if (typeof leaf.getRoot === "function" && leaf.getRoot() !== this.app.workspace.rootSplit) return false;
    if (leaf.containerEl?.closest?.(".hover-editor")) return false;
    if (leaf.view?.containerEl?.closest?.(".hover-editor")) return false;
    const vt = typeof leaf.view?.getViewType === "function" ? leaf.view.getViewType() : "";
    if (!vt || vt === "empty") return false;
    return true;
  }

  getActiveRootLeaf() {
    const active = this.app.workspace.activeLeaf;
    if (this.isValidRootLeaf(active)) return active;
    const recent = this.app.workspace.getMostRecentLeaf(this.app.workspace.rootSplit);
    return this.isValidRootLeaf(recent) ? recent : null;
  }

  getLeafFilePath(leaf) {
    if (!leaf) return null;
    if (leaf.view?.file?.path) return leaf.view.file.path;
    try {
      const st = typeof leaf.getViewState === "function" ? leaf.getViewState() : null;
      if (st && st.state && typeof st.state.file === "string" && st.state.file) {
        return st.state.file;
      }
    } catch (_) {}
    return null;
  }

  snapshotRootLeaf(leaf) {
    const viewType = typeof leaf.view?.getViewType === "function" ? leaf.view.getViewType() : "";
    const filePath = this.getLeafFilePath(leaf);
    let title = "";
    try {
      if (typeof leaf.getDisplayText === "function") title = leaf.getDisplayText() || "";
    } catch (_) {}
    if (!title && filePath) {
      title = filePath.split("/").pop().replace(/\.md$/i, "");
    }
    if (!title) title = viewType || "未命名";
    return {
      leafId: leaf.id,
      filePath,
      viewType,
      title: String(title).trim(),
    };
  }

  findRootLeafById(leafId) {
    if (!leafId) return null;
    let found = null;
    this.app.workspace.iterateRootLeaves((leaf) => {
      if (found) return;
      if (leaf.id === leafId && this.isValidRootLeaf(leaf)) found = leaf;
    });
    return found;
  }

  findRootLeafByFilePath(filePath) {
    if (!filePath) return null;
    let found = null;
    this.app.workspace.iterateRootLeaves((leaf) => {
      if (found) return;
      if (this.isValidRootLeaf(leaf) && this.getLeafFilePath(leaf) === filePath) found = leaf;
    });
    return found;
  }

  resolveLiveEntry(entry) {
    if (!entry) return null;
    const byId = this.findRootLeafById(entry.leafId);
    if (byId) {
      const livePath = this.getLeafFilePath(byId);
      if (!entry.filePath || !livePath || livePath === entry.filePath) {
        return byId;
      }
    }
    if (entry.filePath) {
      return this.findRootLeafByFilePath(entry.filePath);
    }
    return byId;
  }

  isSameLeafLocation(leaf, entry) {
    if (!leaf || !entry) return false;
    const curPath = this.getLeafFilePath(leaf);
    return leaf.id === entry.leafId && (curPath || null) === (entry.filePath || null);
  }

  getNativeBaseline(leaf) {
    const saved = this._navNativeBaselines.get(leaf.id);
    if (saved) return saved;
    return {
      back: leaf.history?.backHistory?.length || 0,
      fwd: leaf.history?.forwardHistory?.length || 0,
    };
  }

  canNativeBack(leaf) {
    const len = leaf?.history?.backHistory?.length || 0;
    return len > 0 && len > this.getNativeBaseline(leaf).back;
  }

  canNativeForward(leaf) {
    const len = leaf?.history?.forwardHistory?.length || 0;
    return len > 0 && len > this.getNativeBaseline(leaf).fwd;
  }

  getTopLiveStackEntry(dir, curLeaf) {
    const stack = dir === "back" ? this._navBackStack : this._navForwardStack;
    for (let i = stack.length - 1; i >= 0; i--) {
      const entry = stack[i];
      const live = this.resolveLiveEntry(entry);
      if (live && !this.isSameLeafLocation(curLeaf, entry)) {
        return { index: i, entry, leaf: live };
      }
    }
    return null;
  }

  canCrossTabGoBack(leaf) {
    if (!this.settings.modules.crossTabHistory) return false;
    const curLeaf = leaf && this.isValidRootLeaf(leaf) ? leaf : this.getActiveRootLeaf();
    if (!curLeaf) return false;
    if (this.canNativeBack(curLeaf)) return false;
    return Boolean(this.getTopLiveStackEntry("back", curLeaf));
  }

  canCrossTabGoForward(leaf) {
    if (!this.settings.modules.crossTabHistory) return false;
    const curLeaf = leaf && this.isValidRootLeaf(leaf) ? leaf : this.getActiveRootLeaf();
    if (!curLeaf) return false;
    if (this.canNativeForward(curLeaf)) return false;
    return Boolean(this.getTopLiveStackEntry("forward", curLeaf));
  }

  pushNavEntry(stack, entry) {
    if (!entry) return;
    const last = stack[stack.length - 1];
    if (last && last.leafId === entry.leafId && (last.filePath || null) === (entry.filePath || null)) {
      last.title = entry.title;
      return;
    }
    stack.push(entry);
    if (stack.length > 80) stack.splice(0, stack.length - 80);
  }

  recordActiveRootLeaf() {
    if (!this.settings.modules.crossTabHistory || this._navJumping) return;
    const leaf = this.getActiveRootLeaf();
    if (!this.isValidRootLeaf(leaf)) return;
    const next = this.snapshotRootLeaf(leaf);

    if (!this._navCurrent) {
      this._navCurrent = next;
      this._navNativeBaselines.set(leaf.id, {
        back: leaf.history?.backHistory?.length || 0,
        fwd: leaf.history?.forwardHistory?.length || 0,
      });
      this.syncAllRootNavButtons();
      return;
    }

    if (next.leafId === this._navCurrent.leafId && (next.filePath || null) === (this._navCurrent.filePath || null)) {
      this._navCurrent.title = next.title;
      this.syncAllRootNavButtons();
      return;
    }

    if (this.resolveLiveEntry(this._navCurrent)) {
      this.pushNavEntry(this._navBackStack, this._navCurrent);
    }
    this._navForwardStack = [];
    this._navNativeBaselines.set(leaf.id, {
      back: leaf.history?.backHistory?.length || 0,
      fwd: leaf.history?.forwardHistory?.length || 0,
    });
    this._navCurrent = next;
    this.syncAllRootNavButtons();
  }

  syncLeafNavButtons(leaf) {
    if (!leaf || !this.isValidRootLeaf(leaf)) return;
    const view = leaf.view;
    if (!view) return;
    const backBtn = view.backButtonEl;
    const fwdBtn = view.forwardButtonEl;
    if (!backBtn && !fwdBtn) return;

    if (!this.settings.modules.crossTabHistory) {
      const nativeBack = (leaf.history?.backHistory?.length || 0) > 0;
      const nativeFwd = (leaf.history?.forwardHistory?.length || 0) > 0;
      if (backBtn) {
        backBtn.ariaDisabled = String(!nativeBack);
        backBtn.setAttribute("aria-label", "返回");
      }
      if (fwdBtn) {
        fwdBtn.ariaDisabled = String(!nativeFwd);
        fwdBtn.setAttribute("aria-label", "前进");
      }
      return;
    }

    const hasNativeBack = (leaf.history?.backHistory?.length || 0) > 0;
    const topBack = this.canNativeBack(leaf) ? null : this.getTopLiveStackEntry("back", leaf);
    const canBack = hasNativeBack || Boolean(topBack);
    if (backBtn) {
      backBtn.ariaDisabled = String(!canBack);
      const label = topBack ? `返回：${topBack.entry.title}` : "返回";
      if (backBtn.getAttribute("aria-label") !== label) backBtn.setAttribute("aria-label", label);
    }

    const hasNativeFwd = (leaf.history?.forwardHistory?.length || 0) > 0;
    const topFwd = this.canNativeForward(leaf) ? null : this.getTopLiveStackEntry("forward", leaf);
    const canFwd = hasNativeFwd || Boolean(topFwd);
    if (fwdBtn) {
      fwdBtn.ariaDisabled = String(!canFwd);
      const label = topFwd ? `前进：${topFwd.entry.title}` : "前进";
      if (fwdBtn.getAttribute("aria-label") !== label) fwdBtn.setAttribute("aria-label", label);
    }
  }

  syncAllRootNavButtons() {
    this.app.workspace.iterateRootLeaves((leaf) => {
      if (this.isValidRootLeaf(leaf)) this.syncLeafNavButtons(leaf);
    });
  }

  activateLeafFromHistory(targetLeaf) {
    if (!targetLeaf) return;
    const tok = ++this._navJumpToken;
    this._navJumping = true;
    this._navCurrent = this.snapshotRootLeaf(targetLeaf);
    try {
      this.app.workspace.revealLeaf(targetLeaf);
      this.app.workspace.setActiveLeaf(targetLeaf, { focus: true });
    } catch (_) {}
    this.syncAllRootNavButtons();
    window.requestAnimationFrame(() => this.syncAllRootNavButtons());
    window.setTimeout(() => {
      if (this._navJumpToken === tok) this._navJumping = false;
      this.syncAllRootNavButtons();
    }, 120);
  }

  navGo(dir, sourceLeaf = null) {
    const curLeaf = sourceLeaf && this.isValidRootLeaf(sourceLeaf) ? sourceLeaf : this.getActiveRootLeaf();
    if (!curLeaf) return false;

    if (this.settings.modules.crossTabHistory) {
      if (dir === "back" && this.canNativeBack(curLeaf)) {
        curLeaf.history.back();
        window.requestAnimationFrame(() => this.syncLeafNavButtons(curLeaf));
        window.setTimeout(() => this.syncLeafNavButtons(curLeaf), 60);
        return true;
      }
      if (dir === "forward" && this.canNativeForward(curLeaf)) {
        curLeaf.history.forward();
        window.requestAnimationFrame(() => this.syncLeafNavButtons(curLeaf));
        window.setTimeout(() => this.syncLeafNavButtons(curLeaf), 60);
        return true;
      }

      const srcStack = dir === "back" ? this._navBackStack : this._navForwardStack;
      const dstStack = dir === "back" ? this._navForwardStack : this._navBackStack;
      while (srcStack.length > 0) {
        const entry = srcStack.pop();
        const live = this.resolveLiveEntry(entry);
        if (!live || this.isSameLeafLocation(curLeaf, entry)) continue;
        this.pushNavEntry(dstStack, this.snapshotRootLeaf(curLeaf));
        this.activateLeafFromHistory(live);
        return true;
      }
    }

    if (dir === "back" && (curLeaf.history?.backHistory?.length || 0) > 0) {
      curLeaf.history.back();
      window.setTimeout(() => this.syncLeafNavButtons(curLeaf), 60);
      return true;
    }
    if (dir === "forward" && (curLeaf.history?.forwardHistory?.length || 0) > 0) {
      curLeaf.history.forward();
      window.setTimeout(() => this.syncLeafNavButtons(curLeaf), 60);
      return true;
    }
    return false;
  }

  navJumpToStackIndex(dir, targetIndex, curLeaf) {
    const srcStack = dir === "back" ? this._navBackStack : this._navForwardStack;
    const dstStack = dir === "back" ? this._navForwardStack : this._navBackStack;
    if (targetIndex < 0 || targetIndex >= srcStack.length) return;
    const targetEntry = srcStack[targetIndex];
    const targetLeaf = this.resolveLiveEntry(targetEntry);
    if (!targetLeaf) return;

    this.pushNavEntry(dstStack, this.snapshotRootLeaf(curLeaf));
    for (let i = srcStack.length - 1; i > targetIndex; i--) {
      const skipped = srcStack[i];
      if (this.resolveLiveEntry(skipped)) this.pushNavEntry(dstStack, skipped);
    }
    srcStack.splice(targetIndex);
    this.activateLeafFromHistory(targetLeaf);
  }

  showNavHistoryMenu(dir, anchorEl, curLeaf) {
    const srcStack = dir === "back" ? this._navBackStack : this._navForwardStack;
    const items = [];
    for (let i = srcStack.length - 1; i >= 0 && items.length < 15; i--) {
      const entry = srcStack[i];
      if (!this.resolveLiveEntry(entry) || this.isSameLeafLocation(curLeaf, entry)) continue;
      items.push({ index: i, entry });
    }
    if (!items.length) return false;

    const menu = new Menu();
    for (const it of items) {
      menu.addItem((mi) => {
        mi.setTitle(it.entry.title)
          .setIcon(dir === "back" ? "corner-up-left" : "corner-up-right")
          .onClick(() => this.navJumpToStackIndex(dir, it.index, curLeaf));
      });
    }
    const r = anchorEl.getBoundingClientRect();
    menu.showAtPosition({ x: r.left, y: r.bottom, width: r.width, overlap: true });
    return true;
  }

  getLeafForHeaderEl(el) {
    const leafEl = el?.closest?.(".workspace-leaf");
    if (!leafEl) return this.getActiveRootLeaf();
    let matched = null;
    this.app.workspace.iterateRootLeaves((leaf) => {
      if (matched) return;
      if (leaf.containerEl === leafEl && this.isValidRootLeaf(leaf)) matched = leaf;
    });
    return matched || this.getActiveRootLeaf();
  }

  clearCrossTabHistory() {
    this._navBackStack = [];
    this._navForwardStack = [];
    const cur = this.getActiveRootLeaf();
    this._navCurrent = cur ? this.snapshotRootLeaf(cur) : null;
    this._navNativeBaselines.clear();
    if (cur) {
      this._navNativeBaselines.set(cur.id, {
        back: cur.history?.backHistory?.length || 0,
        fwd: cur.history?.forwardHistory?.length || 0,
      });
    }
    this.syncAllRootNavButtons();
  }

  // =========================================================================
  // Module 2B: Popout Window Full-Featured Left & Right Sidebars
  // =========================================================================

  collectMainSidebarSpecs(side) {
    const split = side === "left" ? this.app.workspace.leftSplit : this.app.workspace.rightSplit;
    const barId = side === "left" ? "left-tabs" : "right-tabs";
    const hiddenSet = new Set(
      this.settings.modules.barManager && Array.isArray(this.settings.bars?.hidden?.[barId])
        ? this.settings.bars.hidden[barId]
        : []
    );
    const reg = this.app.viewRegistry?.viewByType || {};
    const specs = [];
    const seen = new Set();

    const walk = (node) => {
      if (!node) return;
      if (node.view && typeof node.view.getViewType === "function") {
        const type = String(node.view.getViewType() || "").trim();
        if (type && !seen.has(type) && typeof reg[type] === "function") {
          const barKey = `type-${safeAttrKey(type)}`;
          if (!hiddenSet.has(barKey) && !hiddenSet.has(type)) {
            seen.add(type);
            const icon = typeof node.view.getIcon === "function" ? String(node.view.getIcon() || "") : "";
            const title = typeof node.getDisplayText === "function"
              ? String(node.getDisplayText() || type)
              : (typeof node.view.getDisplayText === "function" ? String(node.view.getDisplayText() || type) : type);
            const isActive = Boolean(node.parent && node.parent.children && node.parent.children[node.parent.currentTab] === node);
            specs.push({ type, icon: icon || "panel-left", title, isActive });
          }
        }
      }
      if (Array.isArray(node.children)) {
        for (const child of node.children) walk(child);
      }
    };
    walk(split);

    if (!specs.length) {
      const fallbacks = side === "left"
        ? [
            { type: "vertical-tabs", icon: "vertical-tabs", title: "垂直标签栏" },
            { type: "notebook-navigator", icon: "notebook-navigator", title: "Notebook Navigator" },
            { type: "file-explorer", icon: "lucide-folder-closed", title: "文件列表" },
            { type: "bookmarks", icon: "lucide-bookmark", title: "书签" },
            { type: "search", icon: "lucide-search", title: "搜索" },
          ]
        : [
            { type: "xu-quiet-outline", icon: "lines-of-text", title: "Quiet outline" },
            { type: "aibrowser-chat-view", icon: "messages-square", title: "OmniChat" },
            { type: "mobile-ink-md-source-annotations-view", icon: "message-square-text", title: "原文批注" },
            { type: "figure-sidecar-view", icon: "images", title: "伴读图板" },
            { type: "backlink", icon: "links-coming-in", title: "反向链接" },
            { type: "outgoing-link", icon: "links-going-out", title: "出链" },
            { type: "tag", icon: "tags", title: "标签" },
          ];
      for (const fb of fallbacks) {
        if (typeof reg[fb.type] === "function") specs.push({ ...fb, isActive: specs.length === 0 });
      }
    }
    return specs;
  }

  installPopoutSidebars() {
    if (this._popoutSidebarInstalled) return;
    this._popoutSidebarInstalled = true;

    this.registerEvent(
      this.app.workspace.on("window-open", (winObj, win) => {
        if (!this.settings.popoutSidebars?.enabled) return;
        const targetWin = win || winObj?.win;
        if (!targetWin || targetWin === window) return;
        targetWin.setTimeout(() => {
          if (this.settings.popoutSidebars?.enabled) {
            this.mountPopoutSidebarsForWindow(winObj, targetWin);
          }
        }, 120);
      })
    );

    this.registerEvent(
      this.app.workspace.on("window-close", (winObj, win) => {
        const targetWin = win || winObj?.win;
        if (targetWin) this.unmountPopoutSidebarsForWindow(targetWin);
      })
    );
  }

  syncAllPopoutSidebars() {
    if (!this.settings.popoutSidebars?.enabled) {
      this.teardownAllPopoutSidebars();
      return;
    }
    const floating = this.app.workspace.floatingSplit?.children || [];
    const activeWins = new Set();
    for (const winObj of floating) {
      const w = winObj?.win;
      if (!w || w === window || w.closed) continue;
      activeWins.add(w);
      if (!this._popoutSidebarMap.has(w)) {
        this.mountPopoutSidebarsForWindow(winObj, w);
      } else {
        try { this._popoutSidebarMap.get(w).syncTimingVars(); } catch (_) {}
      }
    }
    for (const w of Array.from(this._popoutSidebarMap.keys())) {
      if (!activeWins.has(w) || w.closed) {
        this.unmountPopoutSidebarsForWindow(w);
      }
    }
  }

  teardownAllPopoutSidebars() {
    for (const w of Array.from(this._popoutSidebarMap.keys())) {
      this.unmountPopoutSidebarsForWindow(w);
    }
  }

  unmountPopoutSidebarsForWindow(win) {
    const ctrl = this._popoutSidebarMap.get(win);
    if (!ctrl) return;
    this._popoutSidebarMap.delete(win);
    try { ctrl.destroy(); } catch (_) {}
    try {
      const ag = this.app?.plugins?.plugins?.["ask-gemini"];
      if (ag && typeof ag.syncOmniSuggestDocks === "function") ag.syncOmniSuggestDocks();
    } catch (_) {}
  }

  toggleActivePopoutSidebar(side) {
    const activeWin = typeof activeWindow !== "undefined" ? activeWindow : window;
    const ctrl = this._popoutSidebarMap.get(activeWin);
    if (!ctrl) {
      new Notice("当前窗口不是新窗口（Popout），请在新窗口中使用此命令", 2200);
      return;
    }
    ctrl.toggleSide(side);
  }

  getPopoutSidebarLeaf(win, viewType) {
    const ctrl = this._popoutSidebarMap.get(win);
    if (!ctrl) return null;
    for (const st of [ctrl.left, ctrl.right]) {
      const entry = st.panes.get(viewType);
      if (entry && entry.leaf) return entry.leaf;
    }
    return null;
  }

  getAllPopoutSidebarLeaves(viewType = null) {
    const out = [];
    if (!this._popoutSidebarMap) return out;
    for (const [win, ctrl] of this._popoutSidebarMap.entries()) {
      if (!win || win.closed) continue;
      for (const st of [ctrl.left, ctrl.right]) {
        if (!st || !st.panes) continue;
        if (viewType) {
          const entry = st.panes.get(viewType);
          if (entry && entry.leaf) out.push(entry.leaf);
        } else {
          for (const entry of st.panes.values()) {
            if (entry && entry.leaf) out.push(entry.leaf);
          }
        }
      }
    }
    return out;
  }

  openRightSidebarForWindow(win, viewType = null) {
    const ctrl = this._popoutSidebarMap?.get(win);
    if (!ctrl) return null;
    if (viewType) {
      ctrl.right.activeType = viewType;
    }
    ctrl.openSide(ctrl.right);
    if (viewType) {
      void ctrl.activateTab(ctrl.right, viewType);
    }
    const entry = viewType ? ctrl.right.panes.get(viewType) : null;
    return entry ? entry.leaf : null;
  }

  mountPopoutSidebarsForWindow(winObj, win) {
    if (!win || win === window || win.closed) return;
    if (this._popoutSidebarMap.has(win)) return;
    const doc = win.document;
    if (!doc || !doc.body) return;
    const wsWinEl = doc.body.querySelector(".workspace-window");
    if (!wsWinEl) return;

    const plugin = this;
    const cleanups = [];
    const addListener = (target, type, fn, opts) => {
      if (!target || typeof target.addEventListener !== "function") return;
      target.addEventListener(type, fn, opts);
      cleanups.push(() => {
        try { target.removeEventListener(type, fn, opts); } catch (_) {}
      });
    };

    const getTopOffset = () => {
      const tb = doc.querySelector(".titlebar");
      const h = tb ? Math.round(tb.getBoundingClientRect().height) : 0;
      return h > 16 ? h : 38;
    };

    const syncTimingVars = () => {
      const showMs = clampMs(plugin.settings.autohide.showDurationMs, 200, 0, 800);
      const hideMs = clampMs(plugin.settings.autohide.hideDurationMs, 200, 0, 800);
      doc.documentElement.style.setProperty("--wc-popout-show-ms", `${showMs}ms`);
      doc.documentElement.style.setProperty("--wc-popout-hide-ms", `${hideMs}ms`);
      doc.documentElement.style.setProperty("--wc-popout-top", `${getTopOffset()}px`);
    };
    syncTimingVars();

    const makeSideState = (side) => {
      const widthKey = side === "left" ? "leftWidth" : "rightWidth";
      const pinKey = side === "left" ? "leftPinned" : "rightPinned";
      const activeKey = side === "left" ? "leftActiveType" : "rightActiveType";
      const specs = plugin.collectMainSidebarSpecs(side);
      const savedActive = plugin.settings.popoutSidebars[activeKey];
      const defaultSpec = specs.find((s) => s.type === savedActive) || specs.find((s) => s.isActive) || specs[0] || null;
      return {
        side,
        widthKey,
        pinKey,
        activeKey,
        specs,
        width: clampMs(plugin.settings.popoutSidebars[widthKey], side === "left" ? 300 : 380, 220, 760),
        pinned: Boolean(plugin.settings.popoutSidebars[pinKey]),
        isOpen: Boolean(plugin.settings.popoutSidebars[pinKey]),
        activeType: defaultSpec ? defaultSpec.type : "",
        openTimer: 0,
        closeTimer: 0,
        contextLockUntil: 0,
        panes: new Map(),
        tabBtns: new Map(),
        el: null,
        bodyEl: null,
        pinBtn: null,
        tbBtn: null,
        edgeEl: null,
      };
    };

    const left = makeSideState("left");
    const right = makeSideState("right");
    const CLOSE_BUFFER_PX = 10;
    let isDragging = false;
    let isResizing = false;
    let lastPointerX = (win.innerWidth || 1200) / 2;
    let pointerOutsideWin = false;
    let lastMenuVisible = false;
    let menuJustClosedUntil = 0;

    const applyDockPadding = () => {
      const padL = left.pinned && left.isOpen ? left.width : 0;
      const padR = right.pinned && right.isOpen ? right.width : 0;
      wsWinEl.style.paddingLeft = padL > 0 ? `${padL}px` : "";
      wsWinEl.style.paddingRight = padR > 0 ? `${padR}px` : "";
      wsWinEl.style.boxSizing = "border-box";
      try { plugin.app.workspace.onLayoutChange?.(); } catch (_) {}
    };

    const isElVisible = (el) => {
      if (!el || !el.isConnected) return false;
      const cs = win.getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };

    const hasOverlay = () => {
      for (const sel of ["body > .menu, .menu", ".modal-container", ".suggestion-container:not(.srs-hidden-suggest)"]) {
        for (const el of doc.querySelectorAll(sel)) {
          if (isElVisible(el)) return true;
        }
      }
      return false;
    };

    const isInputFocusedIn = (el) => {
      if (!el) return false;
      const ae = doc.activeElement;
      if (!ae || !el.contains(ae)) return false;
      const tag = ae.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || ae.getAttribute?.("contenteditable") === "true";
    };

    const isSideLocked = (st) => {
      if (st.pinned) return true;
      if (isResizing || isDragging) return true;
      if (Date.now() < st.contextLockUntil) return true;
      if (Date.now() < menuJustClosedUntil) return true;
      if (hasOverlay()) return true;
      if (st.el && (st.el.querySelector(".has-active-menu") || isInputFocusedIn(st.el))) return true;
      return false;
    };

    const cancelOpen = (st) => {
      if (st.openTimer) {
        win.clearTimeout(st.openTimer);
        st.openTimer = 0;
      }
    };
    const cancelClose = (st) => {
      if (st.closeTimer) {
        win.clearTimeout(st.closeTimer);
        st.closeTimer = 0;
      }
    };

    const activateTab = async (st, type) => {
      if (!type || !st.bodyEl) return;
      st.activeType = type;
      plugin.settings.popoutSidebars[st.activeKey] = type;
      plugin.scheduleSave();

      for (const [t, btn] of st.tabBtns.entries()) {
        btn.classList.toggle("is-active", t === type);
      }

      let entry = st.panes.get(type);
      if (!entry) {
        const paneEl = doc.createElement("div");
        paneEl.className = "wc-popout-sb-pane";
        paneEl.dataset.viewType = type;
        st.bodyEl.appendChild(paneEl);
        let leaf = null;
        try {
          leaf = new WorkspaceLeaf(plugin.app);
          paneEl.appendChild(leaf.containerEl);
          await leaf.setViewState({ type, active: false });
        } catch (err) {
          console.warn("[workspace-chrome] popout sidebar mount failed:", type, err);
          paneEl.textContent = `无法加载视图：${type}`;
        }
        entry = { paneEl, leaf };
        st.panes.set(type, entry);
      }

      for (const [t, p] of st.panes.entries()) {
        p.paneEl.classList.toggle("is-active", t === type);
      }
      if (entry.leaf) {
        win.requestAnimationFrame(() => {
          try { entry.leaf.onResize?.(); } catch (_) {}
          try { entry.leaf.view?.onResize?.(); } catch (_) {}
          if (type === "aibrowser-chat-view" || type === "aibrowser-chat-split-view") {
            const syncAg = () => {
              try {
                const ag = plugin.app?.plugins?.plugins?.["ask-gemini"];
                if (ag && typeof ag.syncOmniSuggestDocks === "function") ag.syncOmniSuggestDocks();
              } catch (_) {}
            };
            syncAg();
            win.setTimeout(syncAg, 120);
            win.setTimeout(syncAg, 420);
          }
          try { plugin.app.workspace.trigger("layout-change"); } catch (_) {}
        });
      }
    };

    const openSide = (st) => {
      cancelOpen(st);
      cancelClose(st);
      syncTimingVars();
      const other = st.side === "left" ? right : left;
      if (!st.pinned && other.isOpen && !other.pinned && !isSideLocked(other)) {
        closeSide(other, true);
      }
      st.isOpen = true;
      if (st.el) st.el.classList.add("is-open");
      if (st.tbBtn) st.tbBtn.classList.add("is-active");
      applyDockPadding();
      if (st.activeType) {
        void activateTab(st, st.activeType);
      } else if (st.specs.length > 0) {
        void activateTab(st, st.specs[0].type);
      }
    };

    const closeSide = (st, force = false) => {
      cancelClose(st);
      if (!force && isSideLocked(st)) return;
      if (st.el) {
        const ae = doc.activeElement;
        if (ae && ae.tagName === "WEBVIEW" && st.el.contains(ae)) {
          try { ae.blur(); } catch (_) {}
        }
      }
      st.isOpen = false;
      if (st.el) st.el.classList.remove("is-open");
      if (st.tbBtn) st.tbBtn.classList.remove("is-active");
      applyDockPadding();
    };

    const setPinned = (st, pinned) => {
      st.pinned = Boolean(pinned);
      plugin.settings.popoutSidebars[st.pinKey] = st.pinned;
      plugin.scheduleSave();
      if (st.el) st.el.classList.toggle("is-pinned", st.pinned);
      if (st.pinBtn) {
        st.pinBtn.classList.toggle("is-active", st.pinned);
        st.pinBtn.setAttribute("aria-label", st.pinned ? "取消固定（恢复自动滑出）" : "固定侧边栏（常驻停靠）");
      }
      if (st.pinned && !st.isOpen) {
        openSide(st);
      } else {
        applyDockPadding();
      }
    };

    const toggleSide = (side) => {
      const st = side === "left" ? left : right;
      if (st.isOpen) {
        if (st.pinned) setPinned(st, false);
        closeSide(st, true);
      } else {
        openSide(st);
      }
    };

    const buildSidebarDom = (st) => {
      const panel = doc.createElement("div");
      panel.className = `wc-popout-sidebar mod-${st.side}`;
      panel.style.width = `${st.width}px`;
      if (st.pinned) panel.classList.add("is-pinned");

      const header = doc.createElement("div");
      header.className = "wc-popout-sb-header";

      const tabsWrap = doc.createElement("div");
      tabsWrap.className = "wc-popout-sb-tabs";
      for (const spec of st.specs) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "wc-popout-sb-tab clickable-icon";
        btn.setAttribute("aria-label", spec.title);
        btn.setAttribute("title", spec.title);
        try { setIcon(btn, spec.icon); } catch (_) { btn.textContent = spec.title.slice(0, 2); }
        if (spec.type === st.activeType) btn.classList.add("is-active");
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          void activateTab(st, spec.type);
        });
        st.tabBtns.set(spec.type, btn);
        tabsWrap.appendChild(btn);
      }
      header.appendChild(tabsWrap);

      const actionsWrap = doc.createElement("div");
      actionsWrap.className = "wc-popout-sb-actions";

      const pinBtn = doc.createElement("button");
      pinBtn.type = "button";
      pinBtn.className = "wc-popout-sb-act clickable-icon";
      pinBtn.setAttribute("aria-label", st.pinned ? "取消固定（恢复自动滑出）" : "固定侧边栏（常驻停靠）");
      pinBtn.setAttribute("title", st.pinned ? "取消固定（恢复自动滑出）" : "固定侧边栏（常驻停靠）");
      if (st.pinned) pinBtn.classList.add("is-active");
      try { setIcon(pinBtn, "pin"); } catch (_) { pinBtn.textContent = "📌"; }
      pinBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        setPinned(st, !st.pinned);
      });
      actionsWrap.appendChild(pinBtn);

      const closeBtn = doc.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "wc-popout-sb-act clickable-icon";
      closeBtn.setAttribute("aria-label", "收起侧边栏");
      closeBtn.setAttribute("title", "收起侧边栏");
      try { setIcon(closeBtn, "x"); } catch (_) { closeBtn.textContent = "×"; }
      closeBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (st.pinned) setPinned(st, false);
        closeSide(st, true);
      });
      actionsWrap.appendChild(closeBtn);
      header.appendChild(actionsWrap);

      const body = doc.createElement("div");
      body.className = "wc-popout-sb-body";

      const resizeHandle = doc.createElement("div");
      resizeHandle.className = `wc-popout-sb-resize mod-${st.side}`;
      resizeHandle.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        isResizing = true;
        resizeHandle.classList.add("is-resizing");
        const startX = ev.clientX;
        const startW = st.width;
        const onMove = (mv) => {
          const delta = st.side === "left" ? (mv.clientX - startX) : (startX - mv.clientX);
          const nextW = clampMs(startW + delta, startW, 220, 760);
          st.width = nextW;
          panel.style.width = `${nextW}px`;
          if (st.pinned) applyDockPadding();
        };
        const onUp = () => {
          isResizing = false;
          resizeHandle.classList.remove("is-resizing");
          win.removeEventListener("pointermove", onMove, true);
          win.removeEventListener("pointerup", onUp, true);
          win.removeEventListener("pointercancel", onUp, true);
          plugin.settings.popoutSidebars[st.widthKey] = st.width;
          plugin.scheduleSave();
          for (const p of st.panes.values()) {
            try { p.leaf?.onResize?.(); } catch (_) {}
          }
        };
        win.addEventListener("pointermove", onMove, true);
        win.addEventListener("pointerup", onUp, true);
        win.addEventListener("pointercancel", onUp, true);
      });

      panel.appendChild(header);
      panel.appendChild(body);
      panel.appendChild(resizeHandle);
      doc.body.appendChild(panel);

      // Edge hover strip
      const edge = doc.createElement("div");
      edge.className = `wc-popout-edge mod-${st.side}`;
      doc.body.appendChild(edge);

      // Titlebar toggle button
      const tbContainer = doc.querySelector(
        st.side === "left" ? ".titlebar-button-container.mod-left" : ".titlebar-button-container.mod-right"
      );
      let tbBtn = null;
      if (tbContainer) {
        tbBtn = doc.createElement("div");
        tbBtn.className = `wc-popout-tb-btn clickable-icon mod-${st.side}`;
        tbBtn.setAttribute("aria-label", st.side === "left" ? "切换左侧边栏" : "切换右侧边栏");
        tbBtn.setAttribute("title", st.side === "left" ? "切换左侧边栏" : "切换右侧边栏");
        try { setIcon(tbBtn, st.side === "left" ? "panel-left" : "panel-right"); } catch (_) {}
        tbBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          toggleSide(st.side);
        });
        if (st.side === "left") tbContainer.appendChild(tbBtn);
        else tbContainer.insertBefore(tbBtn, tbContainer.firstChild);
      }

      st.el = panel;
      st.bodyEl = body;
      st.pinBtn = pinBtn;
      st.tbBtn = tbBtn;
      st.edgeEl = edge;
    };

    buildSidebarDom(left);
    buildSidebarDom(right);

    const getOpenDelayMs = () => clampMs(plugin.settings.autohide.openDelayMs, 140, 0, 1000);
    const getCloseDelayMs = () => clampMs(plugin.settings.autohide.closeDelayMs, 380, 0, 2000);
    const getBlurCloseDelayMs = () => clampMs(plugin.settings.autohide.blurCloseDelayMs, 300, 0, 1500);

    const scheduleOpen = (st) => {
      if (st.isOpen || st.openTimer) return;
      const delay = getOpenDelayMs();
      if (delay <= 0) {
        openSide(st);
        return;
      }
      st.openTimer = win.setTimeout(() => {
        st.openTimer = 0;
        openSide(st);
      }, delay);
    };

    const isPointerInsideSide = (st) => {
      const vw = win.innerWidth || 1200;
      return st.side === "left"
        ? lastPointerX <= st.width + CLOSE_BUFFER_PX
        : lastPointerX >= vw - st.width - CLOSE_BUFFER_PX;
    };

    const scheduleClose = (st, delay = getCloseDelayMs(), ignorePointerPos = false) => {
      if (!st.isOpen || isSideLocked(st)) return;
      if (st.closeTimer) {
        if (ignorePointerPos && !st.closeIgnorePointer) {
          cancelClose(st);
        } else {
          return;
        }
      }
      st.closeIgnorePointer = Boolean(ignorePointerPos);
      const checkAndClose = () => {
        const bypassPos = st.closeIgnorePointer;
        st.closeTimer = 0;
        st.closeIgnorePointer = false;
        if (isSideLocked(st)) return;
        if (!bypassPos && !pointerOutsideWin && isPointerInsideSide(st)) return;
        closeSide(st);
      };
      if (delay <= 0) checkAndClose();
      else st.closeTimer = win.setTimeout(checkAndClose, delay);
    };

    const reevaluateSides = () => {
      for (const st of [left, right]) {
        if (!st.isOpen || st.pinned) continue;
        if (isSideLocked(st)) {
          cancelClose(st);
          continue;
        }
        if (pointerOutsideWin || !isPointerInsideSide(st)) {
          scheduleClose(st, getCloseDelayMs(), pointerOutsideWin);
        }
      }
    };

    const onDragEnd = () => {
      isDragging = false;
      win.setTimeout(reevaluateSides, 80);
    };

    const overlayObserver = new win.MutationObserver(() => {
      const nowVisible = hasOverlay();
      if (nowVisible) {
        lastMenuVisible = true;
        if (left.isOpen) cancelClose(left);
        if (right.isOpen) cancelClose(right);
      } else if (lastMenuVisible) {
        lastMenuVisible = false;
        menuJustClosedUntil = Date.now() + 180;
        win.setTimeout(reevaluateSides, 200);
      }
    });
    overlayObserver.observe(doc.body, { childList: true });
    cleanups.push(() => {
      try { overlayObserver.disconnect(); } catch (_) {}
    });

    addListener(doc, "pointermove", (ev) => {
      if (isResizing) return;
      const x = ev.clientX;
      const vw = win.innerWidth || 1200;
      pointerOutsideWin = false;
      lastPointerX = x;
      const buttonsPressed = (ev.buttons || 0) !== 0;
      if (isDragging && !buttonsPressed) isDragging = false;

      // Left drawer hover logic
      if (!left.pinned) {
        if (left.isOpen) {
          if (x > left.width + CLOSE_BUFFER_PX && !isSideLocked(left)) scheduleClose(left);
          else cancelClose(left);
        } else {
          if (x <= 10 && (!buttonsPressed || isDragging)) scheduleOpen(left);
          else cancelOpen(left);
        }
      }

      // Right drawer hover logic
      if (!right.pinned) {
        if (right.isOpen) {
          if (x < vw - right.width - CLOSE_BUFFER_PX && !isSideLocked(right)) scheduleClose(right);
          else cancelClose(right);
        } else {
          if (x >= vw - 10 && (!buttonsPressed || isDragging)) scheduleOpen(right);
          else cancelOpen(right);
        }
      }
    }, { passive: true, capture: true });

    addListener(doc, "pointerdown", (ev) => {
      pointerOutsideWin = false;
      if (typeof ev.clientX === "number") lastPointerX = ev.clientX;
      const t = ev.target;
      if (!t || t.nodeType !== 1) return;
      if (t.closest?.(".wc-popout-tb-btn, .menu, .modal-container, .suggestion-container, .mirb-gem-popover, .mirb-fc-popover, .mobile-ink-md-source-selection-toolbar")) {
        return;
      }
      for (const st of [left, right]) {
        if (!st.isOpen || st.pinned) continue;
        if (st.el && st.el.contains(t)) continue;
        if (isSideLocked(st)) {
          const ae = doc.activeElement;
          if (!ae || !st.el?.contains(ae)) continue;
        }
        win.setTimeout(() => {
          if (st.isOpen && !st.pinned && !isPointerInsideSide(st)) {
            scheduleClose(st, Math.min(getCloseDelayMs(), 60), false);
          }
        }, 0);
      }
    }, { passive: true, capture: true });

    addListener(doc, "focusout", () => {
      win.setTimeout(reevaluateSides, 20);
    }, { passive: true, capture: true });

    addListener(doc, "contextmenu", (ev) => {
      const t = ev.target;
      if (!t || t.nodeType !== 1) return;
      if (left.el && left.el.contains(t)) {
        left.contextLockUntil = Date.now() + 350;
        cancelClose(left);
      }
      if (right.el && right.el.contains(t)) {
        right.contextLockUntil = Date.now() + 350;
        cancelClose(right);
      }
    }, { passive: true, capture: true });

    addListener(doc, "dragstart", () => {
      isDragging = true;
      cancelClose(left);
      cancelClose(right);
    }, { passive: true, capture: true });
    addListener(doc, "dragend", onDragEnd, { passive: true, capture: true });
    addListener(doc, "drop", onDragEnd, { passive: true, capture: true });
    addListener(doc.documentElement, "mouseleave", (ev) => {
      const vw = win.innerWidth || 1200;
      const vh = win.innerHeight || 800;
      const ex = typeof ev.clientX === "number" ? ev.clientX : -1;
      const ey = typeof ev.clientY === "number" ? ev.clientY : -1;
      const nearWindowEdge = ex <= 2 || ex >= vw - 2 || ey <= 2 || ey >= vh - 2;
      const rightRect = right.isOpen && right.el ? right.el.getBoundingClientRect() : null;
      const enteredRightWebview =
        !nearWindowEdge &&
        rightRect &&
        ex >= rightRect.left &&
        ex <= rightRect.right &&
        ey >= rightRect.top &&
        ey <= rightRect.bottom &&
        Boolean(right.el.querySelector("webview"));
      if (enteredRightWebview) return;

      pointerOutsideWin = true;
      cancelOpen(left);
      cancelOpen(right);
      if (left.isOpen && !isSideLocked(left)) scheduleClose(left, getCloseDelayMs(), true);
      if (right.isOpen && !isSideLocked(right)) scheduleClose(right, getCloseDelayMs(), true);
    }, { passive: true });
    addListener(win, "blur", () => {
      isDragging = false;
      cancelOpen(left);
      cancelOpen(right);
      const ae = doc.activeElement;
      const inRightWv = Boolean(
        right.el &&
        ae &&
        ae.tagName === "WEBVIEW" &&
        right.el.contains(ae) &&
        !pointerOutsideWin &&
        isPointerInsideSide(right)
      );
      if (left.isOpen && !isSideLocked(left)) scheduleClose(left, getBlurCloseDelayMs(), true);
      if (right.isOpen && !inRightWv && !isSideLocked(right)) scheduleClose(right, getBlurCloseDelayMs(), true);
    }, { passive: true });
    addListener(win, "resize", () => {
      syncTimingVars();
    });

    if (left.pinned) openSide(left);
    if (right.pinned) openSide(right);

    const destroy = () => {
      cancelOpen(left);
      cancelClose(left);
      cancelOpen(right);
      cancelClose(right);
      for (const fn of cleanups) {
        try { fn(); } catch (_) {}
      }
      for (const st of [left, right]) {
        for (const entry of st.panes.values()) {
          try { entry.leaf?.detach?.(); } catch (_) {}
          try { entry.leaf?.containerEl?.remove?.(); } catch (_) {}
        }
        st.panes.clear();
        try { st.el?.remove?.(); } catch (_) {}
        try { st.edgeEl?.remove?.(); } catch (_) {}
        try { st.tbBtn?.remove?.(); } catch (_) {}
      }
      try {
        wsWinEl.style.paddingLeft = "";
        wsWinEl.style.paddingRight = "";
      } catch (_) {}
    };

    this._popoutSidebarMap.set(win, {
      win,
      doc,
      winObj,
      left,
      right,
      openSide,
      closeSide,
      toggleSide,
      setPinned,
      activateTab,
      syncTimingVars,
      destroy,
    });
  }

  installCrossTabHistory() {
    const scheduleRecord = (delay = 60) => {
      if (this._navPendingTimer) window.clearTimeout(this._navPendingTimer);
      this._navPendingTimer = window.setTimeout(() => {
        this._navPendingTimer = 0;
        this.recordActiveRootLeaf();
      }, delay);
    };

    // 1. Track tab/file transitions
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        this.recordActiveRootLeaf();
        scheduleRecord(60);
      })
    );
    this.registerEvent(
      this.app.workspace.on("file-open", () => {
        this.recordActiveRootLeaf();
        scheduleRecord(60);
      })
    );
    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        scheduleRecord(40);
        window.requestAnimationFrame(() => this.syncAllRootNavButtons());
      })
    );

    // 2. Patch ItemView.prototype.updateNavButtons so ariaDisabled/title stay accurate
    const plugin = this;
    const origUpdateNavButtons = ItemView?.prototype?.updateNavButtons;
    if (typeof origUpdateNavButtons === "function" && !origUpdateNavButtons.__wcNavWrapped) {
      const wrapped = function (...args) {
        const res = origUpdateNavButtons.apply(this, args);
        try {
          if (plugin.settings?.modules?.crossTabHistory && this.leaf && plugin.isValidRootLeaf(this.leaf)) {
            plugin.syncLeafNavButtons(this.leaf);
          }
        } catch (_) {}
        return res;
      };
      wrapped.__wcNavWrapped = true;
      wrapped.__wcOrig = origUpdateNavButtons;
      ItemView.prototype.updateNavButtons = wrapped;
    }

    // 3. Wrap app:go-back & app:go-forward commands (Cmd+Opt+Left/Right & Command Palette)
    const wrappedCmds = [];
    const wrapCmd = (cmdId, dir) => {
      const cmd = this.app.commands?.commands?.[cmdId];
      if (!cmd || typeof cmd.checkCallback !== "function" || cmd.checkCallback.__wcNavWrapped) return;
      const orig = cmd.checkCallback;
      const wrapped = function (checking) {
        try {
          const curLeaf = plugin.app.workspace.activeLeaf;
          if (plugin.settings?.modules?.crossTabHistory && curLeaf && plugin.isValidRootLeaf(curLeaf)) {
            const canCross = dir === "back" ? plugin.canCrossTabGoBack(curLeaf) : plugin.canCrossTabGoForward(curLeaf);
            if (canCross) {
              if (!checking) plugin.navGo(dir, curLeaf);
              return true;
            }
          }
        } catch (_) {}
        return orig.call(this, checking);
      };
      wrapped.__wcNavWrapped = true;
      cmd.checkCallback = wrapped;
      wrappedCmds.push({ cmd, orig, wrapped });
    };
    wrapCmd("app:go-back", "back");
    wrapCmd("app:go-forward", "forward");

    // 4. Capture-phase click handler on header back/forward buttons (.vt-back-button / native)
    const classifyNavBtn = (target) => {
      if (!(target instanceof Element)) return null;
      const btn = target.closest(".view-header-nav-buttons button, .view-header-nav-buttons .clickable-icon");
      if (!btn || !btn.closest(".workspace-split.mod-root")) return null;
      if (btn.closest(".hover-editor")) return null;
      const leaf = this.getLeafForHeaderEl(btn);
      const aria = btn.getAttribute("aria-label") || "";
      const isBack =
        btn.classList.contains("vt-back-button") ||
        (leaf?.view?.backButtonEl && btn === leaf.view.backButtonEl) ||
        /^(?:返回|navigate back|go back)/i.test(aria);
      const isFwd =
        btn.classList.contains("vt-forward-button") ||
        (leaf?.view?.forwardButtonEl && btn === leaf.view.forwardButtonEl) ||
        /^(?:前进|navigate forward|go forward)/i.test(aria);
      if (!isBack && !isFwd) return null;
      return { btn, leaf, dir: isBack ? "back" : "forward" };
    };

    const onClickCapture = (ev) => {
      if (!this.settings.modules.crossTabHistory) return;
      if (ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      const info = classifyNavBtn(ev.target);
      if (!info) return;
      const canCross = info.dir === "back" ? this.canCrossTabGoBack(info.leaf) : this.canCrossTabGoForward(info.leaf);
      if (!canCross) return;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      this.navGo(info.dir, info.leaf);
    };

    const onContextMenuCapture = (ev) => {
      if (!this.settings.modules.crossTabHistory) return;
      const info = classifyNavBtn(ev.target);
      if (!info) return;
      const hasNative =
        info.dir === "back" ? this.canNativeBack(info.leaf) : this.canNativeForward(info.leaf);
      if (hasNative) return;
      const shown = this.showNavHistoryMenu(info.dir, info.btn, info.leaf);
      if (shown) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
      }
    };

    const onMouseUpCapture = (ev) => {
      if (!this.settings.modules.crossTabHistory) return;
      if (ev.button !== 3 && ev.button !== 4) return;
      if (ev.target instanceof Element && ev.target.closest(".workspace-split.mod-right-split, .workspace-split.mod-left-split, .modal-container, .hover-editor")) {
        return;
      }
      const dir = ev.button === 3 ? "back" : "forward";
      const curLeaf = this.getActiveRootLeaf();
      if (!curLeaf) return;
      const canCross = dir === "back" ? this.canCrossTabGoBack(curLeaf) : this.canCrossTabGoForward(curLeaf);
      if (!canCross) return;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      this.navGo(dir, curLeaf);
    };

    document.addEventListener("click", onClickCapture, { capture: true });
    document.addEventListener("contextmenu", onContextMenuCapture, { capture: true });
    document.addEventListener("mouseup", onMouseUpCapture, { capture: true });

    this.recordActiveRootLeaf();
    this.syncAllRootNavButtons();

    this._cleanupCrossTabHistory = () => {
      if (this._navPendingTimer) {
        window.clearTimeout(this._navPendingTimer);
        this._navPendingTimer = 0;
      }
      document.removeEventListener("click", onClickCapture, { capture: true });
      document.removeEventListener("contextmenu", onContextMenuCapture, { capture: true });
      document.removeEventListener("mouseup", onMouseUpCapture, { capture: true });
      if (ItemView?.prototype?.updateNavButtons?.__wcNavWrapped) {
        ItemView.prototype.updateNavButtons = ItemView.prototype.updateNavButtons.__wcOrig;
      }
      for (const item of wrappedCmds) {
        if (item.cmd.checkCallback === item.wrapped) {
          item.cmd.checkCallback = item.orig;
        }
      }
      this.app.workspace.iterateRootLeaves((leaf) => {
        try { leaf.view?.updateNavButtons?.(); } catch (_) {}
      });
    };
  }

  /* ========================================================================
   * ENGINE 3: VERTICAL TABS FOLDER & KEYWORD COLORS
   * ======================================================================== */

  applyVtModuleState() {
    if (this.settings.modules.vtFolderColors) {
      this.applyVtBodyStyleAttrs();
      this.installVtHooks();
      this.mountVtToolbarButtons();
      this.syncTabTypeBadges();
      this.forceRefreshVtColors(false, false);
    } else {
      this.teardownVtFolderColors(true);
    }
  }

  teardownVtFolderColors(triggerRefresh = false) {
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
    if (triggerRefresh && typeof globalThis.__vtForceColorRefresh === "function") {
      try { globalThis.__vtForceColorRefresh(false); } catch (_) {}
    }
  }

  scheduleSaveAndRefreshVt(forceColorSort = false) {
    this.applyVtBodyStyleAttrs();
    this.forceRefreshVtColors(forceColorSort, false);
    this.scheduleSave();
  }

  applyVtBodyStyleAttrs() {
    if (!this.settings.modules.vtFolderColors) return;
    const vt = this.settings.vtColors;
    document.body.setAttribute("data-vtfc-style", vt.displayStyle || "border");
    document.body.setAttribute("data-vtfc-type-badges", vt.showTypeBadges !== false ? "on" : "off");
    const strength = Math.max(0.2, Math.min(1.5, (Number(vt.tintStrength) || 100) / 100));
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

    const fm = this.getFrontmatterForPath(p);
    const fmTags = Array.isArray(fm?.tags)
      ? fm.tags.map((t) => String(t || "").toLowerCase())
      : typeof fm?.tags === "string"
        ? [fm.tags.toLowerCase()]
        : [];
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
      if (!this.settings.modules.vtFolderColors) return;
      this.syncTabTypeBadges();
    }, delay);
  }

  syncTabTypeBadges() {
    if (!this.settings.modules.vtFolderColors) return;
    const enabled = this.settings.vtColors.showTypeBadges !== false;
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
    const vt = this.settings.vtColors;
    const colorsOn = Boolean(this.settings.modules.vtFolderColors && vt.enabled);
    const badgesOn = Boolean(this.settings.modules.vtFolderColors && vt.showTypeBadges !== false);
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
    const next = { ...this.settings.vtColors.folderColors };
    if (!picked) delete next[clean];
    else next[clean] = picked;
    this.settings.vtColors.folderColors = next;
    let clearedTabs = 0;
    if (picked && typeof globalThis.__vtClearManualColorForFolder === "function") {
      try {
        clearedTabs = Number(globalThis.__vtClearManualColorForFolder(this.app, clean)) || 0;
      } catch (_) {}
    }
    this.scheduleSaveAndRefreshVt(false);
    if (clearedTabs > 0) {
      new Notice(`已同步文件夹颜色，并清除 ${clearedTabs} 个标签的旧手动覆盖色`, 2600);
    }
  }

  addFolderColorMenuItems(menu, folderPath) {
    const clean = normalizePath(folderPath);
    if (!clean) return;
    const current = this.settings.vtColors.folderColors[clean] || null;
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
          si.setTitle("打开调色盘（自定义颜色…）").setIcon("sliders-horizontal").onClick(() => this.openManagerModal("vt-colors"))
        );
      } else {
        item.onClick(() => this.openManagerModal("vt-colors"));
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
    const isPdf = viewType === "pdf" || file?.extension?.toLowerCase?.() === "pdf" || /\.pdf$/i.test(path);
    return { path: normalizePath(path), viewType, isPdf };
  }

  matchFolderColor(filePath, includePanel, includeNN) {
    const vt = this.settings.vtColors;
    const ancestors = getParentFolders(filePath);
    for (const dir of ancestors) {
      if (includePanel && vt.folderColors[dir]) {
        return { color: vt.folderColors[dir], source: "panel", folder: dir };
      }
      if (includeNN && vt.inheritFromNN && this.nnFolderColors[dir]) {
        return { color: this.nnFolderColors[dir], source: "nn", folder: dir };
      }
    }
    return null;
  }

  matchKeywordColor(filePath) {
    if (!filePath) return null;
    const rules = Array.isArray(this.settings.vtColors.keywordRules) ? this.settings.vtColors.keywordRules : [];
    const hits = [];
    for (const rule of rules) {
      if (!rule || !rule.enabled || !rule.keyword || !rule.color) continue;
      if (filePath.includes(rule.keyword)) hits.push(rule);
    }
    if (hits.length === 1) return hits[0].color;
    if (hits.length > 1) {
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
    const vt = this.settings.vtColors;
    if (!this.settings.modules.vtFolderColors || !vt.enabled) return null;
    const clean = normalizePath(filePath);
    if (!clean && !isPdf) return null;

    const panelMatch = this.matchFolderColor(clean, true, false);
    const anyFolderMatch = this.matchFolderColor(clean, true, true);
    const pdfMatch = vt.pdfEnabled && isPdf ? vt.pdfColor || "var(--color-red)" : null;
    const kwMatch = this.matchKeywordColor(clean);
    const nnMatch = this.matchFolderColor(clean, false, true);

    const mode = vt.priorityMode || "panel-rules-nn";
    if (mode === "pdf-first") return pdfMatch || panelMatch?.color || kwMatch || nnMatch?.color || null;
    if (mode === "folders-first") return anyFolderMatch?.color || pdfMatch || kwMatch || null;
    return panelMatch?.color || pdfMatch || kwMatch || nnMatch?.color || null;
  }

  resolveLeafColor(leaf) {
    if (!this.settings.modules.vtFolderColors || !this.settings.vtColors.enabled) return null;
    const { path, isPdf } = this.extractLeafInfo(leaf);
    return this.resolvePathColor(path, isPdf);
  }

  getFolderEffectiveInfo(folderPath) {
    const vt = this.settings.vtColors;
    const clean = normalizePath(folderPath);
    if (vt.folderColors[clean]) {
      return { color: vt.folderColors[clean], source: "panel", from: clean };
    }
    const parts = clean.split("/").filter(Boolean);
    for (let i = parts.length - 1; i >= 1; i--) {
      const anc = parts.slice(0, i).join("/");
      if (vt.folderColors[anc]) {
        return { color: vt.folderColors[anc], source: "inherit-panel", from: anc };
      }
    }
    if (vt.inheritFromNN) {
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
    const order = ensureValidColorOrder(this.settings.vtColors.colorOrder);
    const idx = order.indexOf(bucket);
    return idx === -1 ? 500 : idx;
  }

  installVtHooks() {
    this._resolverFn = (_app, leaf) => this.resolveLeafColor(leaf);
    this._rankFn = (color) => this.getColorRank(color);
    globalThis.__vtTabColorResolver = this._resolverFn;
    globalThis.__vtTabColorRank = this._rankFn;
  }

  forceRefreshVtColors(forceColorSort = false, showNotice = false) {
    if (!this.settings.modules.vtFolderColors) return false;
    this.installVtHooks();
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

  mountVtToolbarButtons() {
    if (!this.settings.modules.vtFolderColors) return;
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
        this.openManagerModal("vt-colors");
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

  detectVtIntegrationStatus() {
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
    const next = { ...this.settings.vtColors.folderColors };
    let count = 0;
    for (const k of keys) {
      if (!next[k]) {
        next[k] = this.nnFolderColors[k];
        count++;
      }
    }
    this.settings.vtColors.folderColors = next;
    await this.saveSettingsNow();
    this.forceRefreshVtColors(false, false);
    new Notice(count > 0 ? `已从 Notebook Navigator 导入 ${count} 个文件夹颜色。` : "NN 中已有的文件夹颜色均已在本面板配置。");
    return count;
  }

  /* ========================================================================
   * UNIFIED 3-TAB UI (MODAL & SETTINGS TAB)
   * ======================================================================== */

  renderUnifiedUI(containerEl, onClose) {
    containerEl.empty();
    const shell = containerEl.createDiv({ cls: "wc-shell" });

    const nav = shell.createDiv({ cls: "wc-nav-tabs" });
    const tabs = [
      { id: "bars", label: "栏位总管 (Bar Manager)", icon: "layout-dashboard" },
      { id: "autohide", label: "边栏自动收起 (Auto-Hide)", icon: "panel-left" },
      { id: "vt-colors", label: "标签文件夹配色 (VT Colors)", icon: "palette" },
      { id: "nav-history", label: "跨标签返回 (Back)", icon: "arrow-left" },
    ];
    for (const t of tabs) {
      const btn = nav.createEl("button", {
        type: "button",
        cls: `wc-nav-tab ${this.activeTopTab === t.id ? "is-active" : ""}`,
      });
      const ic = btn.createSpan();
      try { setIcon(ic, t.icon); } catch (_) {}
      btn.createSpan({ text: t.label });
      btn.addEventListener("click", () => {
        this.activeTopTab = t.id;
        this.renderUnifiedUI(containerEl, onClose);
      });
    }

    const body = shell.createDiv();
    const rerenderAll = () => this.renderUnifiedUI(containerEl, onClose);

    if (this.activeTopTab === "bars") {
      this.renderModuleBar(
        body,
        "启用栏位总管模块",
        "统一控制 Ribbon、左右侧栏标签、Vertical Tabs 工具栏、页头动作栏与底部状态栏的显隐与排序",
        this.settings.modules.barManager,
        (val) => {
          this.settings.modules.barManager = val;
          if (val) {
            this.mountCustomBarItems();
            this.stampAllBars();
            this.applyDynamicBarCss();
          } else {
            this.teardownBarManagerDom();
          }
          this.scheduleSave();
          rerenderAll();
        }
      );
      if (this.settings.modules.barManager) {
        this.renderBarManagerSection(body, rerenderAll);
      } else {
        body.createDiv({ cls: "wc-disabled-notice", text: "栏位总管模块已关闭，所有自定义隐藏与排序规则已暂停。" });
      }
    } else if (this.activeTopTab === "autohide") {
      this.renderModuleBar(
        body,
        "启用侧边栏与 Ribbon 自动收起模块",
        "接管原 left-sidebar-autohide-bars.css 与坐标+菜单锁抽屉控制器（兼容 Vertical Tabs 快捷图标与右键菜单）",
        this.settings.modules.sidebarAutohide,
        (val) => {
          this.settings.modules.sidebarAutohide = val;
          this.syncAutohideBodyClasses();
          this.scheduleSave();
          rerenderAll();
        }
      );
      this.renderAutohideSection(body, rerenderAll);
    } else if (this.activeTopTab === "vt-colors") {
      this.renderModuleBar(
        body,
        "启用 Vertical Tabs 文件夹/关键词自动配色模块",
        "联动 Vertical Tabs v2 补丁与内联文件导航分组（_VtNavGroup），支持 4 种样式与类型图标徽标",
        this.settings.modules.vtFolderColors,
        (val) => {
          this.settings.modules.vtFolderColors = val;
          this.applyVtModuleState();
          this.scheduleSave();
          rerenderAll();
        }
      );
      if (this.settings.modules.vtFolderColors) {
        this.renderVtColorsSection(body, rerenderAll);
      } else {
        body.createDiv({ cls: "wc-disabled-notice", text: "标签文件夹配色模块已关闭，Vertical Tabs 已恢复默认样式。" });
      }
    } else {
      this.renderModuleBar(
        body,
        "启用跨标签 / 跨分组返回与前进历史栈",
        "解决 Vertical Tabs 专注模式 + Open Tab Settings（新标签打开/去重跳分组）导致左上角 ← / → 按钮置灰无法跳回的问题",
        this.settings.modules.crossTabHistory,
        (val) => {
          this.settings.modules.crossTabHistory = val;
          if (val) this.recordActiveRootLeaf();
          this.syncAllRootNavButtons();
          this.scheduleSave();
          rerenderAll();
        }
      );
      const card = body.createDiv({ cls: "vtfc-card" });
      card.style.marginTop = "10px";
      card.createDiv({ cls: "vtfc-card-title", text: "当前跨标签历史状态" });
      const info = card.createDiv({ cls: "vtfc-row-desc" });
      info.setText(
        `返回栈：${this._navBackStack.length} 项 · 前进栈：${this._navForwardStack.length} 项。支持左上角 ← / → 按钮（右键可挑历史项）、Cmd+Option+←/→ 及鼠标侧键。`
      );
      const actions = card.createDiv({ cls: "vtfc-status-actions" });
      actions.style.marginTop = "8px";
      const backBtn = actions.createEl("button", { type: "button", cls: "vtfc-btn", text: "立即返回上一处" });
      backBtn.disabled = !this.canCrossTabGoBack();
      backBtn.addEventListener("click", () => {
        this.navGo("back");
        rerenderAll();
      });
      const clrBtn = actions.createEl("button", { type: "button", cls: "vtfc-btn", text: "清空历史栈" });
      clrBtn.addEventListener("click", () => {
        this.clearCrossTabHistory();
        rerenderAll();
      });
    }
  }

  renderModuleBar(parent, title, desc, checked, onChange) {
    const bar = parent.createDiv({ cls: "wc-mod-bar" });
    const info = bar.createDiv({ cls: "wc-mod-bar-info" });
    info.createDiv({ cls: "wc-mod-bar-title", text: title });
    info.createDiv({ cls: "wc-mod-bar-desc", text: desc });
    const sw = bar.createEl("label", { cls: "vtfc-switch" });
    const cb = sw.createEl("input", { type: "checkbox" });
    cb.checked = Boolean(checked);
    sw.createSpan({ cls: "vtfc-switch-slider" });
    cb.addEventListener("change", () => onChange(cb.checked));
  }

  renderAutohideSection(parent, rerender) {
    const card = parent.createDiv({ cls: "vtfc-card" });
    card.style.marginTop = "10px";
    card.createDiv({ cls: "vtfc-card-title", text: "自动收起行为开关（正向控制，无需双重否定）" });

    const makeToggle = (label, desc, key) => {
      const row = card.createDiv({ cls: "vtfc-row" });
      const info = row.createDiv({ cls: "vtfc-row-info" });
      info.createDiv({ cls: "vtfc-row-label", text: label });
      if (desc) info.createDiv({ cls: "vtfc-row-desc", text: desc });
      const ctrl = row.createDiv({ cls: "vtfc-row-ctrl" });
      const wrap = ctrl.createEl("label", { cls: "vtfc-switch" });
      const cb = wrap.createEl("input", { type: "checkbox" });
      cb.checked = Boolean(this.settings.autohide[key]);
      cb.disabled = !this.settings.modules.sidebarAutohide;
      wrap.createSpan({ cls: "vtfc-switch-slider" });
      cb.addEventListener("change", () => {
        this.settings.autohide[key] = cb.checked;
        this.syncAutohideBodyClasses();
        this.scheduleSave();
        rerender();
      });
    };

    makeToggle(
      "左侧边栏整体自动收起（含垂直标签栏与文件导航）",
      "鼠标移至窗口左缘滑出实心抽屉，右键菜单/输入搜索框/拖拽时自动锁定不误收",
      "leftSidebar"
    );
    makeToggle(
      "最左侧 Ribbon 竖排图标栏同步自动隐藏",
      "开启后 Ribbon 与左侧边栏同步无缝滑出，正文区获得最大水平视野",
      "leftRibbon"
    );
    makeToggle(
      "右侧边栏整体自动收起（含大纲 / OmniChat / Claudian / 批注）",
      "鼠标移至窗口右缘滑出；焦点进入 OmniChat <webview> 时保持展开不误收",
      "rightSidebar"
    );
    makeToggle(
      "左上角侧边栏顶栏自动隐藏（仅左侧边栏常驻时生效）",
      "关闭左侧边栏整体自动收起时，顶部标签图标行自动折叠并在悬停时滑出",
      "leftTopBar"
    );
    makeToggle(
      "左下角仓库切换与设置底栏自动隐藏",
      "脱离文档流不占垂直高度，鼠标移至左下角边缘时上滑浮现",
      "leftBottomBar"
    );

    const popRow = card.createDiv({ cls: "vtfc-row" });
    const popInfo = popRow.createDiv({ cls: "vtfc-row-info" });
    popInfo.createDiv({ cls: "vtfc-row-label", text: "新窗口（Popout）启用满血左右侧边栏" });
    popInfo.createDiv({
      cls: "vtfc-row-desc",
      text: "在新窗口中同步镜像主窗口的左右侧边栏全部视图（垂直标签栏 / 文件列表 / 大纲 / OmniChat / 批注 / 伴读图板等），支持边缘悬停自动滑出、顶栏按钮开关、拖拽调宽与固定停靠",
    });
    const popCtrl = popRow.createDiv({ cls: "vtfc-row-ctrl" });
    const popWrap = popCtrl.createEl("label", { cls: "vtfc-switch" });
    const popCb = popWrap.createEl("input", { type: "checkbox" });
    popCb.checked = Boolean(this.settings.popoutSidebars?.enabled);
    popWrap.createSpan({ cls: "vtfc-switch-slider" });
    popCb.addEventListener("change", () => {
      this.settings.popoutSidebars.enabled = popCb.checked;
      this.syncAllPopoutSidebars();
      this.scheduleSave();
      rerender();
    });

    const timingCard = parent.createDiv({ cls: "vtfc-card" });
    timingCard.style.marginTop = "10px";
    const tHdr = timingCard.createDiv({ cls: "vtfc-card-header" });
    tHdr.createDiv({ cls: "vtfc-card-title", text: "显示/收回速率与延迟时间（实时生效，单位 ms）" });

    const presets = [
      { label: "极速跟手", vals: { openDelayMs: 40, closeDelayMs: 180, showDurationMs: 100, hideDurationMs: 100, blurCloseDelayMs: 150 } },
      { label: "瞬间无动画", vals: { openDelayMs: 0, closeDelayMs: 120, showDurationMs: 0, hideDurationMs: 0, blurCloseDelayMs: 100 } },
      { label: "默认均衡", vals: { openDelayMs: 140, closeDelayMs: 380, showDurationMs: 200, hideDurationMs: 200, blurCloseDelayMs: 300 } },
      { label: "柔和防误触", vals: { openDelayMs: 260, closeDelayMs: 650, showDurationMs: 320, hideDurationMs: 280, blurCloseDelayMs: 500 } },
    ];
    const presetRow = tHdr.createDiv({ cls: "wc-preset-row" });
    for (const pr of presets) {
      const btn = presetRow.createEl("button", { type: "button", cls: "vtfc-btn vtfc-btn-sm", text: pr.label });
      btn.disabled = !this.settings.modules.sidebarAutohide;
      btn.addEventListener("click", () => {
        Object.assign(this.settings.autohide, pr.vals);
        this.syncAutohideBodyClasses();
        this.scheduleSave();
        rerender();
      });
    }

    const makeTimingSlider = (label, desc, key, min, max, step, fallback) => {
      const row = timingCard.createDiv({ cls: "vtfc-row" });
      const info = row.createDiv({ cls: "vtfc-row-info" });
      info.createDiv({ cls: "vtfc-row-label", text: label });
      if (desc) info.createDiv({ cls: "vtfc-row-desc", text: desc });
      const ctrl = row.createDiv({ cls: "vtfc-row-ctrl wc-timing-ctrl" });
      const cur = clampMs(this.settings.autohide[key], fallback, min, max);
      const valSpan = ctrl.createSpan({ cls: "vtfc-slider-val wc-ms-val", text: cur === 0 ? "0 ms" : `${cur} ms` });
      const range = ctrl.createEl("input", {
        type: "range",
        cls: "vtfc-range wc-timing-range",
        attr: { min: String(min), max: String(max), step: String(step) },
      });
      range.value = String(cur);
      range.disabled = !this.settings.modules.sidebarAutohide;

      const num = ctrl.createEl("input", {
        type: "number",
        cls: "wc-ms-input",
        attr: { min: String(min), max: String(max), step: String(step) },
      });
      num.value = String(cur);
      num.disabled = !this.settings.modules.sidebarAutohide;

      const commitVal = (raw) => {
        const clamped = clampMs(raw, fallback, min, max);
        this.settings.autohide[key] = clamped;
        range.value = String(clamped);
        num.value = String(clamped);
        valSpan.setText(`${clamped} ms`);
        this.syncAutohideBodyClasses();
        this.scheduleSave();
      };

      range.addEventListener("input", () => {
        const clamped = clampMs(range.value, fallback, min, max);
        this.settings.autohide[key] = clamped;
        num.value = String(clamped);
        valSpan.setText(`${clamped} ms`);
        this.syncAutohideBodyClasses();
        this.scheduleSave();
      });
      num.addEventListener("change", () => commitVal(num.value));
    };

    makeTimingSlider(
      "显示触发延迟",
      "鼠标移到窗口左右边缘后，等待多久才开始滑出侧边栏（0 ms = 触边即开）",
      "openDelayMs",
      0,
      1000,
      10,
      140
    );
    makeTimingSlider(
      "收回触发延迟",
      "鼠标移出侧边栏范围后，等待多久才自动收回（防滑过误收）",
      "closeDelayMs",
      0,
      2000,
      10,
      380
    );
    makeTimingSlider(
      "显示 / 展开动画时长",
      "侧边栏滑出过程的耗时（越小越快，0 ms = 瞬间显示）",
      "showDurationMs",
      0,
      800,
      10,
      200
    );
    makeTimingSlider(
      "收回 / 隐藏动画时长",
      "侧边栏滑回隐藏过程的耗时（越小越快，0 ms = 瞬间收回）",
      "hideDurationMs",
      0,
      800,
      10,
      200
    );
    makeTimingSlider(
      "窗口失焦收回延迟",
      "切换到其他 App 后，等待多久收回侧边栏（焦点在 OmniChat 内不收回）",
      "blurCloseDelayMs",
      0,
      1500,
      10,
      300
    );
  }

  renderBarManagerSection(parent, rerender) {
    this.mountCustomBarItems();
    const scanned = this.stampAllBars();
    this.applyDynamicBarCss();

    const root = parent.createDiv({ cls: "bm-root" });
    root.style.marginTop = "10px";

    const topCard = root.createDiv({ cls: "bm-top-card" });
    const topHeader = topCard.createDiv({ cls: "bm-top-header" });
    topHeader.createDiv({ cls: "bm-section-title", text: "各栏位总开关" });
    const topBtns = topHeader.createDiv({ cls: "bm-top-btns" });
    const rescanBtn = topBtns.createEl("button", { cls: "bm-btn bm-btn-sm", text: "重新扫描实时栏位" });
    rescanBtn.addEventListener("click", () => rerender());
    if (this.app.plugins?.plugins?.["ui-tweaker"]) {
      const openUtBtn = topBtns.createEl("button", { cls: "bm-btn bm-btn-sm", text: "打开 ui-tweaker 设置" });
      openUtBtn.addEventListener("click", () => {
        try {
          this.app.setting?.open?.();
          this.app.setting?.openTabById?.("ui-tweaker");
        } catch (_) {}
      });
    }

    const visGrid = topCard.createDiv({ cls: "bm-vis-grid" });
    const toggleSpecs = [
      ["hideRibbon", "隐藏 Ribbon"],
      ["hideLeftTabs", "隐藏左栏顶"],
      ["hideRightTabs", "隐藏右栏顶"],
      ["hideVtToolbar", "隐藏 VT 工具栏"],
      ["hideViewActions", "隐藏页头动作栏"],
      ["hideStatusBar", "隐藏状态栏"],
      ["hideEditingToolbar", "隐藏编辑工具栏"],
    ];
    for (const [k, label] of toggleSpecs) {
      const wrap = visGrid.createEl("label", { cls: "bm-vis-chip" });
      const cb = wrap.createEl("input", { type: "checkbox" });
      cb.checked = Boolean(this.settings.bars.barVisibility[k]);
      wrap.createSpan({ text: label });
      cb.addEventListener("change", () => {
        this.settings.bars.barVisibility[k] = cb.checked;
        this.applyDynamicBarCss();
        this.scheduleSave();
      });
    }

    const tabRow = root.createDiv({ cls: "bm-bar-tabs" });
    for (const bar of BARS) {
      const info = scanned[bar.id];
      const hiddenCount = info.items.filter((x) => this.isBarItemHidden(bar.id, x.key)).length;
      const btn = tabRow.createEl("button", {
        type: "button",
        cls: `bm-bar-tab ${this.activeBarId === bar.id ? "is-active" : ""}`,
      });
      btn.createSpan({
        text: bar.label
          .replace("顶部标签栏", "标签")
          .replace("左侧 Ribbon 快捷栏", "Ribbon")
          .replace("Vertical Tabs 工具栏", "VT 工具栏")
          .replace("当前页右上角动作栏", "页头动作"),
      });
      btn.createSpan({
        cls: "bm-tab-count",
        text: hiddenCount > 0 ? `${info.items.length - hiddenCount}/${info.items.length}` : `${info.items.length}`,
      });
      btn.addEventListener("click", () => {
        this.activeBarId = bar.id;
        rerender();
      });
    }

    const activeBar = BARS.find((b) => b.id === this.activeBarId) || BARS[0];
    const activeData = scanned[activeBar.id];
    const orderedItems = this.getOrderedBarItems(activeBar.id, activeData.items);
    const orderedKeys = orderedItems.map((x) => x.key);

    const detail = root.createDiv({ cls: "bm-detail-card" });
    const dHeader = detail.createDiv({ cls: "bm-detail-header" });
    const dTitleWrap = dHeader.createDiv();
    dTitleWrap.createDiv({ cls: "bm-section-title", text: activeBar.label });
    dTitleWrap.createDiv({ cls: "bm-section-desc", text: activeBar.desc });

    const dActions = dHeader.createDiv({ cls: "bm-top-btns" });
    if (activeBar.supportsCustom) {
      const addBtn = dActions.createEl("button", { cls: "bm-btn is-primary bm-btn-sm", text: "＋ 添加命令快捷方式" });
      addBtn.addEventListener("click", () => {
        new CommandPickerModal(this.app, (cmd) => {
          const item = {
            id: `c-${Date.now().toString(36)}`,
            commandId: cmd.id,
            commandName: cmd.name,
            label: cmd.name,
            icon: "star",
          };
          this.settings.bars.customItems[activeBar.id] = [
            ...(this.settings.bars.customItems[activeBar.id] || []),
            item,
          ];
          this.mountCustomBarItems();
          this.stampAllBars();
          this.applyDynamicBarCss();
          this.scheduleSave();
          rerender();
        }).open();
      });
    }
    const resetOrderBtn = dActions.createEl("button", { cls: "bm-btn bm-btn-sm", text: "重置本栏顺序与显隐" });
    resetOrderBtn.addEventListener("click", () => {
      delete this.settings.bars.orders[activeBar.id];
      delete this.settings.bars.hidden[activeBar.id];
      this.applyDynamicBarCss();
      this.scheduleSave();
      rerender();
    });

    const overlaps = this.detectBarOverlaps(activeBar.id);
    if (overlaps.length) {
      const warn = detail.createDiv({ cls: "bm-overlap-banner" });
      warn.setText(`重合提示：${overlaps.join("；")}。`);
    }

    const previewLabel = detail.createDiv({
      cls: "bm-sub-label",
      text: "实时预览条（灰淡代表已隐藏；点击图标可在真实界面上闪烁定位）",
    });
    previewLabel.style.marginTop = "4px";
    const strip = detail.createDiv({ cls: "bm-preview-strip" });
    if (!orderedItems.length) {
      strip.createDiv({
        cls: "bm-empty",
        text: "当前未检测到此栏位的按钮（可能所在侧栏未展开，展开后点「重新扫描实时栏位」）。",
      });
    } else {
      for (const item of orderedItems) {
        const hidden = this.isBarItemHidden(activeBar.id, item.key);
        const pill = strip.createEl("button", {
          type: "button",
          cls: `bm-preview-item ${hidden ? "is-hidden" : ""} ${item.isCustom ? "is-custom" : ""}`,
          attr: { title: `${item.label}${hidden ? "（已隐藏）" : ""} — 点击在界面闪烁定位` },
        });
        if (item.svgHtml) {
          const ic = pill.createSpan({ cls: "bm-preview-svg" });
          ic.innerHTML = item.svgHtml;
        }
        if (activeBar.id === "status-bar" || !item.svgHtml) {
          pill.createSpan({ cls: "bm-preview-text", text: item.label.slice(0, 14) });
        }
        pill.addEventListener("click", () => this.flashElement(item.el));
      }
    }

    const listEl = detail.createDiv({ cls: "bm-item-list" });
    orderedItems.forEach((item, idx) => {
      const hidden = this.isBarItemHidden(activeBar.id, item.key);
      const row = listEl.createDiv({ cls: `bm-item-row ${hidden ? "is-hidden" : ""}` });

      const icBox = row.createSpan({ cls: "bm-item-icon" });
      if (item.svgHtml) icBox.innerHTML = item.svgHtml;
      else icBox.setText("•");

      const meta = row.createDiv({ cls: "bm-item-meta" });
      const titleLine = meta.createDiv({ cls: "bm-item-title-line" });
      titleLine.createSpan({ cls: "bm-item-title", text: item.label });
      if (item.isCustom) titleLine.createSpan({ cls: "bm-badge is-custom", text: "自定义" });
      if (hidden) titleLine.createSpan({ cls: "bm-badge is-hidden", text: "已隐藏" });
      meta.createDiv({ cls: "bm-item-sub", text: `${item.sourceHint} · ${item.key}` });

      const ctrls = row.createDiv({ cls: "bm-item-ctrls" });
      const flashBtn = ctrls.createEl("button", { type: "button", cls: "bm-mini-btn", attr: { title: "在界面上闪烁定位" } });
      try { setIcon(flashBtn, "crosshair"); } catch (_) { flashBtn.setText("◎"); }
      flashBtn.addEventListener("click", () => this.flashElement(item.el));

      const upBtn = ctrls.createEl("button", { type: "button", cls: "bm-mini-btn", text: "↑", attr: { title: "前移" } });
      upBtn.disabled = idx === 0;
      upBtn.addEventListener("click", () => {
        this.moveBarItem(activeBar.id, orderedKeys, item.key, -1);
        rerender();
      });

      const downBtn = ctrls.createEl("button", { type: "button", cls: "bm-mini-btn", text: "↓", attr: { title: "后移" } });
      downBtn.disabled = idx === orderedItems.length - 1;
      downBtn.addEventListener("click", () => {
        this.moveBarItem(activeBar.id, orderedKeys, item.key, 1);
        rerender();
      });

      if (item.isCustom) {
        const icBtn = ctrls.createEl("button", { type: "button", cls: "bm-mini-btn", attr: { title: "更换图标" } });
        try { setIcon(icBtn, "smile"); } catch (_) { icBtn.setText("图"); }
        icBtn.addEventListener("click", () => {
          const arr = this.settings.bars.customItems[activeBar.id] || [];
          const found = arr.find((x) => x.id === item.customId);
          if (!found) return;
          new IconPickerModal(this.app, found.icon, (newIcon) => {
            found.icon = newIcon;
            this.mountCustomBarItems();
            this.scheduleSave();
            rerender();
          }).open();
        });

        const delBtn = ctrls.createEl("button", { type: "button", cls: "bm-mini-btn is-danger", text: "删", attr: { title: "删除自定义快捷方式" } });
        delBtn.addEventListener("click", () => {
          this.settings.bars.customItems[activeBar.id] = (this.settings.bars.customItems[activeBar.id] || []).filter(
            (x) => x.id !== item.customId
          );
          this.mountCustomBarItems();
          this.applyDynamicBarCss();
          this.scheduleSave();
          rerender();
        });
      }

      const visBtn = ctrls.createEl("button", {
        type: "button",
        cls: `bm-btn bm-btn-sm ${hidden ? "" : "is-primary"}`,
        text: hidden ? "显示" : "隐藏",
      });
      visBtn.addEventListener("click", () => {
        this.toggleBarItemHidden(activeBar.id, item.key);
        rerender();
      });
    });
  }

  renderVtColorsSection(parent, rerender) {
    const vt = this.settings.vtColors;
    const root = parent.createDiv({ cls: "vtfc-panel" });
    root.style.marginTop = "10px";

    const status = this.detectVtIntegrationStatus();
    const statusBar = root.createDiv({ cls: "vtfc-status-bar" });
    const chips = statusBar.createDiv({ cls: "vtfc-status-chips" });
    const addChip = (text, cls) => chips.createSpan({ cls: `vtfc-chip ${cls}`, text });
    addChip(status.vtPatched ? "VT 补丁已联动" : "VT 补丁未检测到", status.vtPatched ? "is-ok" : "is-warn");
    addChip(status.vtSortActive ? "颜色排序运行中" : "当前非颜色排序", status.vtSortActive ? "is-ok" : "is-muted");
    addChip(status.hasNN ? `NN 颜色 ${status.nnColorCount} 项` : "未检测到 NN", status.hasNN ? "is-info" : "is-muted");
    if (status.hasAskGemini) addChip("已兼容 ask-gemini 状态", "is-info");

    const actions = statusBar.createDiv({ cls: "vtfc-status-actions" });
    const btnRefresh = actions.createEl("button", { cls: "vtfc-btn", text: "刷新颜色" });
    btnRefresh.addEventListener("click", () => this.forceRefreshVtColors(false, true));
    const btnSort = actions.createEl("button", { cls: "vtfc-btn is-primary", text: "全部按颜色排序" });
    btnSort.addEventListener("click", () => {
      this.forceRefreshVtColors(true, true);
      rerender();
    });

    const genCard = root.createDiv({ cls: "vtfc-card" });
    genCard.createDiv({ cls: "vtfc-card-title", text: "基础规则与显示样式" });

    const makeRow = (card, label, desc) => {
      const row = card.createDiv({ cls: "vtfc-row" });
      const info = row.createDiv({ cls: "vtfc-row-info" });
      info.createDiv({ cls: "vtfc-row-label", text: label });
      if (desc) info.createDiv({ cls: "vtfc-row-desc", text: desc });
      return row.createDiv({ cls: "vtfc-row-ctrl" });
    };

    const makeToggle = (card, label, desc, checked, onChange) => {
      const ctrl = makeRow(card, label, desc);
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
      vt.enabled,
      (val) => {
        vt.enabled = val;
        this.scheduleSaveAndRefreshVt(false);
      }
    );

    makeToggle(
      genCard,
      "显示类型标志（教材 / PDF / 速查表 / GPT & Gemini）",
      "wiki/ 显示书本，PDF 显示带框「PDF」，速查表显示表格，ChatGPT/Gemini Chat/Gemini Task 显示对应标志",
      vt.showTypeBadges !== false,
      (val) => {
        vt.showTypeBadges = val;
        this.scheduleSaveAndRefreshVt(false);
      }
    );

    let rerenderFolderTree = () => {};

    makeToggle(
      genCard,
      "只读继承 Notebook Navigator 文件夹颜色",
      "不修改 NN 配置；未在本面板设置的文件夹会自动沿用 NN 的最近祖先颜色",
      vt.inheritFromNN,
      (val) => {
        vt.inheritFromNN = val;
        this.scheduleSaveAndRefreshVt(false);
        rerenderFolderTree();
      }
    );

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
      if (vt.priorityMode === val) opt.selected = true;
    });
    prioSel.addEventListener("change", () => {
      vt.priorityMode = prioSel.value;
      this.scheduleSaveAndRefreshVt(false);
    });

    const styleCtrl = makeRow(genCard, "标签着色样式", "统一控制 Vertical Tabs 中所有自动/手动着色标签页的视觉形态");
    const styleSel = styleCtrl.createEl("select", { cls: "dropdown vtfc-select" });
    [
      ["border", "圆角彩色边框 + 浅底 + 文字（默认）"],
      ["accent-bar", "左侧彩色竖条 + 浅底 + 图标"],
      ["icon-and-text", "无外框，图标 + 标题着色"],
      ["icon-only", "仅左侧文件图标着色（最克制）"],
    ].forEach(([val, text]) => {
      const opt = styleSel.createEl("option", { value: val, text });
      if (vt.displayStyle === val) opt.selected = true;
    });
    styleSel.addEventListener("change", () => {
      vt.displayStyle = styleSel.value;
      this.scheduleSaveAndRefreshVt(false);
    });

    const tintCtrl = makeRow(genCard, "背景/边框显色强度", "数值越低越柔和，100% 为默认效果");
    const tintVal = tintCtrl.createSpan({ cls: "vtfc-slider-val", text: `${vt.tintStrength}%` });
    const tintRange = tintCtrl.createEl("input", {
      type: "range",
      cls: "vtfc-range",
      attr: { min: "20", max: "150", step: "5" },
    });
    tintRange.value = String(vt.tintStrength);
    tintRange.addEventListener("input", () => {
      const v = Number(tintRange.value) || 100;
      vt.tintStrength = v;
      tintVal.setText(`${v}%`);
      this.scheduleSaveAndRefreshVt(false);
    });

    const ruleCard = root.createDiv({ cls: "vtfc-card" });
    const ruleHeader = ruleCard.createDiv({ cls: "vtfc-card-header" });
    ruleHeader.createDiv({ cls: "vtfc-card-title", text: "PDF 与路径关键词规则（可选）" });
    const addRuleBtn = ruleHeader.createEl("button", { cls: "vtfc-btn vtfc-btn-sm", text: "+ 添加关键词" });
    addRuleBtn.addEventListener("click", () => {
      vt.keywordRules.push({
        id: `kw-${Date.now()}`,
        enabled: true,
        keyword: "",
        color: "var(--color-purple)",
      });
      this.scheduleSaveAndRefreshVt(false);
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
        if (currentColor && currentColor.toLowerCase() === sc.css.toLowerCase()) dot.addClass("is-active");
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

    const pdfRow = ruleCard.createDiv({ cls: "vtfc-rule-row" });
    const pdfCb = pdfRow.createEl("input", { type: "checkbox" });
    pdfCb.checked = Boolean(vt.pdfEnabled);
    pdfCb.addEventListener("change", () => {
      vt.pdfEnabled = pdfCb.checked;
      this.scheduleSaveAndRefreshVt(false);
    });
    pdfRow.createSpan({ cls: "vtfc-rule-tag", text: "PDF 文件（.pdf）" });
    pdfRow.appendChild(
      buildColorPicker(
        vt.pdfColor,
        (c) => {
          if (!c) return;
          vt.pdfColor = c;
          this.scheduleSaveAndRefreshVt(false);
          rerender();
        },
        false
      )
    );

    for (let i = 0; i < vt.keywordRules.length; i++) {
      const rule = vt.keywordRules[i];
      const kwRow = ruleCard.createDiv({ cls: "vtfc-rule-row" });
      const cb = kwRow.createEl("input", { type: "checkbox" });
      cb.checked = rule.enabled !== false;
      cb.addEventListener("change", () => {
        rule.enabled = cb.checked;
        this.scheduleSaveAndRefreshVt(false);
      });
      const input = kwRow.createEl("input", {
        type: "text",
        cls: "vtfc-kw-input",
        attr: { placeholder: "路径包含关键词（如 北医）" },
      });
      input.value = rule.keyword || "";
      input.addEventListener("input", () => {
        rule.keyword = input.value.trim();
        this.scheduleSaveAndRefreshVt(false);
      });
      kwRow.appendChild(
        buildColorPicker(
          rule.color,
          (c) => {
            if (!c) return;
            rule.color = c;
            this.scheduleSaveAndRefreshVt(false);
            rerender();
          },
          false
        )
      );
      const del = kwRow.createEl("button", { type: "button", cls: "vtfc-btn-clear", text: "删除" });
      del.addEventListener("click", () => {
        vt.keywordRules.splice(i, 1);
        this.scheduleSaveAndRefreshVt(false);
        rerender();
      });
    }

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
          if (!vt.folderColors[fp] && eff.source !== "nn") return false;
        }
        if (!q && !onlySet) {
          const segs = fp.split("/");
          for (let i = 1; i < segs.length; i++) {
            const parentDir = segs.slice(0, i).join("/");
            if (!expandedSet.has(parentDir)) return false;
          }
        }
        return true;
      });
    };

    const hasChildFolder = (fp) => allFolders.some((other) => other.startsWith(fp + "/"));

    rerenderFolderTree = () => {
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
            vt.folderColors[fp] || null,
            (picked) => {
              this.applyFolderColor(fp, picked);
              rerenderFolderTree();
            },
            Boolean(vt.folderColors[fp])
          )
        );
      }
    };

    filterInput.addEventListener("input", rerenderFolderTree);
    onlyConfiguredCb.addEventListener("change", rerenderFolderTree);
    rerenderFolderTree();

    const orderCard = root.createDiv({ cls: "vtfc-card" });
    orderCard.createDiv({ cls: "vtfc-card-title", text: "「按颜色分类 + 序号排序」色系先后顺序" });
    orderCard.createDiv({
      cls: "vtfc-row-desc",
      text: "任意 #hex 自定义颜色与语义色都会按色相自动归桶，再按下方顺序分组（同色系内按章节序号与标题排序）。",
    });
    const orderList = orderCard.createDiv({ cls: "vtfc-order-list" });
    const order = ensureValidColorOrder(vt.colorOrder);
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
          vt.colorOrder = next;
          this.scheduleSaveAndRefreshVt(false);
          rerender();
        });
      }
      if (idx < order.length - 1) {
        const down = pill.createEl("button", { type: "button", cls: "vtfc-order-btn", text: "→", attr: { title: "后移" } });
        down.addEventListener("click", () => {
          const next = [...order];
          [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
          vt.colorOrder = next;
          this.scheduleSaveAndRefreshVt(false);
          rerender();
        });
      }
    });

    const note = root.createDiv({ cls: "vtfc-conflict-note" });
    note.createEl("div", {
      text: "冲突说明：ask-gemini 对 AI Notes/Gemini 与 AI Notes/ChatGPT 的静态图标着色会由本插件无缝衔接；「生成中 / 起标题 / 待查看 / 失败」动态徽标与动画不受影响。Notebook Navigator 仅只读读取，不会被覆盖。",
    });
  }
}

module.exports = WorkspaceChromePlugin;
