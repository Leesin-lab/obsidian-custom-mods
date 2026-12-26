"use strict";

const { Plugin, PluginSettingTab, Modal, Notice, FuzzySuggestModal, setIcon } = require("obsidian");

const STYLE_ID = "bm-dynamic-rules";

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

const DEFAULT_SETTINGS = {
  barVisibility: {
    hideRibbon: false,
    hideLeftTabs: false,
    hideRightTabs: false,
    hideVtToolbar: false,
    hideViewActions: false,
    hideStatusBar: false,
    hideEditingToolbar: false,
  },
  hidden: {},   // { [barId]: string[] }
  orders: {},   // { [barId]: string[] }
  aliases: {},  // { [fullId]: string }
  customItems: {
    ribbon: [],
    "vt-toolbar": [],
    "view-actions": [],
    "status-bar": [],
  },
};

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

class BarManagerModal extends Modal {
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen() {
    this.modalEl.addClass("bm-modal");
    this.titleEl.setText("Bar 总管 · 所有工具栏可视化管理");
    this.plugin.renderManagerInto(this.contentEl);
  }

  onClose() {
    this.contentEl.empty();
  }
}

class BarManagerSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    this.containerEl.empty();
    this.containerEl.addClass("bm-settings-tab");
    const h = this.containerEl.createEl("h2", { text: "Bar Manager（所有工具栏总管）" });
    h.style.marginTop = "0";
    this.plugin.renderManagerInto(this.containerEl);
  }
}

class BarManagerPlugin extends Plugin {
  async onload() {
    await this.loadSettings();
    this.customRibbonEls = new Map();
    this.customStatusEls = new Map();
    this.syncTimer = 0;
    this.saveTimer = 0;
    this.activeBarId = "ribbon";
    this.activeModal = null;

    this.addSettingTab(new BarManagerSettingTab(this.app, this));

    this.addCommand({
      id: "open-bar-manager",
      name: "打开 Bar 总管（可视化管理所有工具栏）",
      callback: () => this.openManagerModal(),
    });

    this.addRibbonIcon("layout-dashboard", "Bar 总管（管理所有工具栏）", () => {
      this.openManagerModal();
    });

    this.registerEvent(
      this.app.workspace.on("layout-change", () => this.scheduleSync(180))
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => this.scheduleSync(120))
    );

    this.app.workspace.onLayoutReady(() => {
      this.mountCustomItems();
      this.stampAllBars();
      this.applyDynamicCss();
      // Catch plugins that finish registering icons shortly after layout ready
      window.setTimeout(() => {
        this.mountCustomItems();
        this.stampAllBars();
        this.applyDynamicCss();
      }, 900);
    });
  }

  onunload() {
    if (this.syncTimer) window.clearTimeout(this.syncTimer);
    if (this.saveTimer) window.clearTimeout(this.saveTimer);
    if (this.activeModal) {
      try { this.activeModal.close(); } catch (_) {}
      this.activeModal = null;
    }
    const styleEl = document.getElementById(STYLE_ID);
    if (styleEl) styleEl.remove();
    document.querySelectorAll("[data-bm-custom-id]").forEach((el) => el.remove());
    document.querySelectorAll("[data-bm-id]").forEach((el) => el.removeAttribute("data-bm-id"));
    document.querySelectorAll(".bm-flash-highlight").forEach((el) => el.classList.remove("bm-flash-highlight"));
    this.customRibbonEls.clear();
    this.customStatusEls.clear();
  }

  async loadSettings() {
    const raw = (await this.loadData()) || {};
    this.settings = {
      barVisibility: { ...DEFAULT_SETTINGS.barVisibility, ...(raw.barVisibility || {}) },
      hidden: raw.hidden && typeof raw.hidden === "object" ? { ...raw.hidden } : {},
      orders: raw.orders && typeof raw.orders === "object" ? { ...raw.orders } : {},
      aliases: raw.aliases && typeof raw.aliases === "object" ? { ...raw.aliases } : {},
      customItems: {
        ribbon: Array.isArray(raw.customItems?.ribbon) ? [...raw.customItems.ribbon] : [],
        "vt-toolbar": Array.isArray(raw.customItems?.["vt-toolbar"]) ? [...raw.customItems["vt-toolbar"]] : [],
        "view-actions": Array.isArray(raw.customItems?.["view-actions"]) ? [...raw.customItems["view-actions"]] : [],
        "status-bar": Array.isArray(raw.customItems?.["status-bar"]) ? [...raw.customItems["status-bar"]] : [],
      },
    };
  }

  scheduleSave() {
    if (this.saveTimer) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = 0;
      this.saveData(this.settings).catch((err) => console.error("bar-manager save failed", err));
    }, 150);
  }

  scheduleSync(delay = 140) {
    if (this.syncTimer) window.clearTimeout(this.syncTimer);
    this.syncTimer = window.setTimeout(() => {
      this.syncTimer = 0;
      this.mountCustomItems();
      this.stampAllBars();
      this.applyDynamicCss();
    }, delay);
  }

  openManagerModal() {
    if (this.activeModal) {
      try { this.activeModal.close(); } catch (_) {}
    }
    const modal = new BarManagerModal(this.app, this);
    this.activeModal = modal;
    const origClose = modal.onClose.bind(modal);
    modal.onClose = () => {
      origClose();
      if (this.activeModal === modal) this.activeModal = null;
    };
    modal.open();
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
    const cls = Array.from(el.classList || []).filter((c) => !c.startsWith("is-") && !c.startsWith("mod-") && c !== "clickable-icon" && c !== "status-bar-item" && c !== "nav-action-button" && c !== "view-action" && c !== "side-dock-ribbon-action").slice(0, 2).join("-");
    if (cls) return `cls-${safeAttrKey(cls)}`;
    return `idx-${index}`;
  }

  getItemDisplayLabel(barId, el, key) {
    const fullId = `${barId}:${key}`;
    if (this.settings.aliases[fullId]) return this.settings.aliases[fullId];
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
        let baseKey = this.getItemRawKey(bar.id, el, idx);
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

  mountCustomItems() {
    // 1. Ribbon custom items
    const wantedRibbon = new Set();
    for (const item of this.settings.customItems.ribbon || []) {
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
    for (const item of this.settings.customItems["status-bar"] || []) {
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

    // 3. VT toolbar & View actions custom buttons (idempotent per live container)
    for (const barId of ["vt-toolbar", "view-actions"]) {
      const bar = BARS.find((b) => b.id === barId);
      const list = this.settings.customItems[barId] || [];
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

  applyDynamicCss() {
    let styleEl = document.getElementById(STYLE_ID);
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = STYLE_ID;
      document.head.appendChild(styleEl);
    }
    const rules = [];
    const vis = this.settings.barVisibility || {};
    if (vis.hideRibbon) {
      rules.push(".workspace-ribbon.mod-left { display: none !important; }");
    }
    if (vis.hideLeftTabs) {
      rules.push(".workspace-split.mod-left-split .workspace-tab-header-container { display: none !important; }");
    }
    if (vis.hideRightTabs) {
      rules.push(".workspace-split.mod-right-split .workspace-tab-header-container { display: none !important; }");
    }
    if (vis.hideVtToolbar) {
      rules.push('.workspace-leaf-content[data-type="vertical-tabs"] .nav-header { display: none !important; }');
    }
    if (vis.hideViewActions) {
      rules.push(".workspace-split.mod-root .view-header .view-actions { display: none !important; }");
    }
    if (vis.hideStatusBar) {
      rules.push(".status-bar { display: none !important; }");
    }
    if (vis.hideEditingToolbar) {
      rules.push("#editingToolbarModalBar, .editingToolbarDefaultAesthetic, .cMenuToolbar { display: none !important; }");
    }

    for (const bar of BARS) {
      const hiddenList = Array.isArray(this.settings.hidden[bar.id]) ? this.settings.hidden[bar.id] : [];
      for (const key of hiddenList) {
        rules.push(`[data-bm-id="${escapeCssAttr(bar.id + ":" + key)}"] { display: none !important; }`);
      }
      const orderList = Array.isArray(this.settings.orders[bar.id]) ? this.settings.orders[bar.id] : [];
      orderList.forEach((key, idx) => {
        rules.push(`[data-bm-id="${escapeCssAttr(bar.id + ":" + key)}"] { order: ${(idx + 1) * 10} !important; }`);
      });
    }
    styleEl.textContent = rules.join("\n");
  }

  getOrderedItems(barId, scannedItems) {
    const order = Array.isArray(this.settings.orders[barId]) ? this.settings.orders[barId] : [];
    const rank = new Map();
    order.forEach((k, i) => rank.set(k, i));
    return [...scannedItems].sort((a, b) => {
      const ra = rank.has(a.key) ? rank.get(a.key) : 9999;
      const rb = rank.has(b.key) ? rank.get(b.key) : 9999;
      if (ra !== rb) return ra - rb;
      return 0;
    });
  }

  isHidden(barId, key) {
    const list = this.settings.hidden[barId];
    return Array.isArray(list) && list.includes(key);
  }

  toggleHidden(barId, key) {
    const list = new Set(Array.isArray(this.settings.hidden[barId]) ? this.settings.hidden[barId] : []);
    if (list.has(key)) list.delete(key);
    else list.add(key);
    this.settings.hidden[barId] = Array.from(list);
    this.applyDynamicCss();
    this.scheduleSave();
  }

  moveItem(barId, orderedKeys, key, delta) {
    const next = [...orderedKeys];
    const idx = next.indexOf(key);
    const dst = idx + delta;
    if (idx < 0 || dst < 0 || dst >= next.length) return;
    [next[idx], next[dst]] = [next[dst], next[idx]];
    this.settings.orders[barId] = next;
    this.applyDynamicCss();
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

  detectOverlaps(barId) {
    const notes = [];
    const uiTweaker = this.app.plugins?.plugins?.["ui-tweaker"];
    const appCfg = this.app.vault?.config || {};
    const snippets = new Set(this.app.customCss?.enabledSnippets || appCfg.enabledCssSnippets || []);
    if (barId === "ribbon") {
      if (uiTweaker?.settings?.ribbonRevealOnHover) {
        notes.push("ui-tweaker 已开启「悬停展开 Ribbon」");
      }
      if (snippets.has("left-sidebar-autohide-bars")) {
        notes.push("CSS 片段 left-sidebar-autohide-bars 也在控制左侧栏自动隐藏");
      }
    } else if (barId === "left-tabs") {
      if (snippets.has("left-sidebar-tabs-visibility")) {
        notes.push("CSS 片段 left-sidebar-tabs-visibility 可通过 Style Settings 隐藏部分左栏图标（两处规则叠加）");
      }
    } else if (barId === "right-tabs") {
      if (snippets.has("hide-right-sidebar-tabs")) {
        notes.push("CSS 片段 hide-right-sidebar-tabs 已隐藏反链/出链/标签/属性/大纲 6 个默认右栏图标");
      }
    } else if (barId === "status-bar") {
      if (uiTweaker?.settings?.statusBar) {
        notes.push("ui-tweaker 已开启隐藏整条状态栏");
      } else if (Array.isArray(uiTweaker?.settings?.statusBarItems) && uiTweaker.settings.statusBarItems.some((x) => x.hidden)) {
        notes.push("ui-tweaker 中也有隐藏的状态栏项（建议只在一处管理）");
      }
      if (snippets.has("omnichat-autohide-and-clean-ui")) {
        const hasHardcodedHide = Array.from(document.styleSheets || []).some((sheet) => {
          if (sheet.ownerNode?.id === STYLE_ID) return false;
          try {
            return Array.from(sheet.cssRules || []).some((rule) => {
              const sel = rule.selectorText || "";
              const cssText = rule.style?.display === "none";
              return sel === ".status-bar" && cssText && rule.style?.getPropertyPriority?.("display") === "important";
            });
          } catch (_) {
            return false;
          }
        });
        if (hasHardcodedHide) {
          notes.push("CSS 片段 omnichat-autohide-and-clean-ui 仍含硬编码 .status-bar { display: none !important }");
        }
      }
    }
    return notes;
  }

  renderManagerInto(containerEl) {
    containerEl.empty();
    this.mountCustomItems();
    const scanned = this.stampAllBars();
    this.applyDynamicCss();

    const root = containerEl.createDiv({ cls: "bm-root" });

    // Top bar-level global visibility toggles
    const topCard = root.createDiv({ cls: "bm-top-card" });
    const topHeader = topCard.createDiv({ cls: "bm-top-header" });
    topHeader.createDiv({ cls: "bm-section-title", text: "各栏位总开关" });
    const topBtns = topHeader.createDiv({ cls: "bm-top-btns" });
    const rescanBtn = topBtns.createEl("button", { cls: "bm-btn bm-btn-sm", text: "重新扫描实时栏位" });
    rescanBtn.addEventListener("click", () => this.renderManagerInto(containerEl));
    const uiTweakerPlugin = this.app.plugins?.plugins?.["ui-tweaker"];
    if (uiTweakerPlugin) {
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
      cb.checked = Boolean(this.settings.barVisibility[k]);
      wrap.createSpan({ text: label });
      cb.addEventListener("change", () => {
        this.settings.barVisibility[k] = cb.checked;
        this.applyDynamicCss();
        this.scheduleSave();
      });
    }

    // Bar tabs selector
    const tabRow = root.createDiv({ cls: "bm-bar-tabs" });
    for (const bar of BARS) {
      const info = scanned[bar.id];
      const hiddenCount = info.items.filter((x) => this.isHidden(bar.id, x.key)).length;
      const btn = tabRow.createEl("button", {
        type: "button",
        cls: `bm-bar-tab ${this.activeBarId === bar.id ? "is-active" : ""}`,
      });
      btn.createSpan({ text: bar.label.replace("顶部标签栏", "标签").replace("左侧 Ribbon 快捷栏", "Ribbon").replace("Vertical Tabs 工具栏", "VT 工具栏").replace("当前页右上角动作栏", "页头动作") });
      btn.createSpan({ cls: "bm-tab-count", text: hiddenCount > 0 ? `${info.items.length - hiddenCount}/${info.items.length}` : `${info.items.length}` });
      btn.addEventListener("click", () => {
        this.activeBarId = bar.id;
        this.renderManagerInto(containerEl);
      });
    }

    const activeBar = BARS.find((b) => b.id === this.activeBarId) || BARS[0];
    const activeData = scanned[activeBar.id];
    const orderedItems = this.getOrderedItems(activeBar.id, activeData.items);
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
          this.settings.customItems[activeBar.id] = [
            ...(this.settings.customItems[activeBar.id] || []),
            item,
          ];
          this.mountCustomItems();
          this.stampAllBars();
          this.applyDynamicCss();
          this.scheduleSave();
          this.renderManagerInto(containerEl);
        }).open();
      });
    }
    const resetOrderBtn = dActions.createEl("button", { cls: "bm-btn bm-btn-sm", text: "重置本栏顺序与显隐" });
    resetOrderBtn.addEventListener("click", () => {
      delete this.settings.orders[activeBar.id];
      delete this.settings.hidden[activeBar.id];
      this.applyDynamicCss();
      this.scheduleSave();
      this.renderManagerInto(containerEl);
    });

    // Overlap warning banner
    const overlaps = this.detectOverlaps(activeBar.id);
    if (overlaps.length) {
      const warn = detail.createDiv({ cls: "bm-overlap-banner" });
      warn.setText(`重合提示：${overlaps.join("；")}。`);
    }

    // Live visual preview strip mirroring the actual bar
    const previewLabel = detail.createDiv({ cls: "bm-sub-label", text: "实时预览条（灰淡代表已隐藏；点击图标可在真实界面上闪烁定位）" });
    previewLabel.style.marginTop = "4px";
    const strip = detail.createDiv({ cls: "bm-preview-strip" });
    if (!orderedItems.length) {
      strip.createDiv({ cls: "bm-empty", text: "当前未检测到此栏位的按钮（可能所在侧栏未展开，展开后点「重新扫描实时栏位」）。" });
    } else {
      for (const item of orderedItems) {
        const hidden = this.isHidden(activeBar.id, item.key);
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

    // Detailed editable list
    const listEl = detail.createDiv({ cls: "bm-item-list" });
    orderedItems.forEach((item, idx) => {
      const hidden = this.isHidden(activeBar.id, item.key);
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
        this.moveItem(activeBar.id, orderedKeys, item.key, -1);
        this.renderManagerInto(containerEl);
      });

      const downBtn = ctrls.createEl("button", { type: "button", cls: "bm-mini-btn", text: "↓", attr: { title: "后移" } });
      downBtn.disabled = idx === orderedItems.length - 1;
      downBtn.addEventListener("click", () => {
        this.moveItem(activeBar.id, orderedKeys, item.key, 1);
        this.renderManagerInto(containerEl);
      });

      if (item.isCustom) {
        const icBtn = ctrls.createEl("button", { type: "button", cls: "bm-mini-btn", attr: { title: "更换图标" } });
        try { setIcon(icBtn, "smile"); } catch (_) { icBtn.setText("图"); }
        icBtn.addEventListener("click", () => {
          const arr = this.settings.customItems[activeBar.id] || [];
          const found = arr.find((x) => x.id === item.customId);
          if (!found) return;
          new IconPickerModal(this.app, found.icon, (newIcon) => {
            found.icon = newIcon;
            this.mountCustomItems();
            this.scheduleSave();
            this.renderManagerInto(containerEl);
          }).open();
        });

        const delBtn = ctrls.createEl("button", { type: "button", cls: "bm-mini-btn is-danger", text: "删", attr: { title: "删除自定义快捷方式" } });
        delBtn.addEventListener("click", () => {
          this.settings.customItems[activeBar.id] = (this.settings.customItems[activeBar.id] || []).filter((x) => x.id !== item.customId);
          this.mountCustomItems();
          this.applyDynamicCss();
          this.scheduleSave();
          this.renderManagerInto(containerEl);
        });
      }

      const visBtn = ctrls.createEl("button", {
        type: "button",
        cls: `bm-btn bm-btn-sm ${hidden ? "" : "is-primary"}`,
        text: hidden ? "显示" : "隐藏",
      });
      visBtn.addEventListener("click", () => {
        this.toggleHidden(activeBar.id, item.key);
        this.renderManagerInto(containerEl);
      });
    });
  }
}

module.exports = BarManagerPlugin;
