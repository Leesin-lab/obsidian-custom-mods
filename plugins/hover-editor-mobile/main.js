"use strict";

const { Plugin, PluginSettingTab, Setting, Platform, Notice, MarkdownView } = require("obsidian");

const DEFAULT_SETTINGS = {
  tapToHover: true,
  longPressMs: 380,
  popupMode: "preview",
  tapOutsideToClose: true,
  navigateInsidePopover: true,
  mobileOnly: true,
};

const CHROME_IGNORE_SELECTOR = [
  ".popover-titlebar",
  ".menu",
  ".modal-container",
  ".suggestion-container",
  ".mobile-toolbar",
  ".view-header",
  ".workspace-ribbon",
  ".status-bar",
].join(", ");

class HoverEditorMobilePlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.touchState = null;
    this.suppressNextClickUntil = 0;

    this.addCommand({
      id: "toggle-tap-to-hover",
      name: "切换：轻点链接直接弹 Hover Editor 悬浮窗",
      callback: async () => {
        this.settings.tapToHover = !this.settings.tapToHover;
        await this.saveData(this.settings);
        new Notice(
          this.settings.tapToHover
            ? "Hover Editor：已开启「轻点弹悬浮窗 / 长按跳转」"
            : "Hover Editor：已切换「轻点正常跳转 / 长按弹悬浮窗」",
          2500
        );
      },
    });

    this.addCommand({
      id: "open-link-under-cursor-hover",
      name: "用 Hover Editor 打开当前链接",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view || !view.file) return false;
        const token = view.editor.getClickableTokenAt(view.editor.getCursor());
        if (!token || token.type !== "internal-link") return false;
        if (!checking) {
          this.openInHoverEditor(
            { linktext: token.text, sourcePath: view.file.path, el: view.contentEl },
            window.innerWidth / 2,
            window.innerHeight / 3
          );
        }
        return true;
      },
    });

    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor, info) => {
        const file = info?.file || this.app.workspace.getActiveFile();
        if (!file) return;
        const token = editor.getClickableTokenAt(editor.getCursor());
        if (!token || token.type !== "internal-link") return;
        menu.addItem((item) => {
          item
            .setTitle("在 Hover Editor 悬浮窗打开")
            .setIcon("popup-open")
            .onClick(() => {
              this.openInHoverEditor(
                { linktext: token.text, sourcePath: file.path, el: info?.contentEl || document.body },
                window.innerWidth / 2,
                window.innerHeight / 3
              );
            });
        });
      })
    );

    this.addSettingTab(new HoverEditorMobileSettingTab(this.app, this));

    this._docListenerCleanups = [];
    this.syncDeviceListeners();
  }

  onunload() {
    this.detachDeviceListeners();
    this.clearTouchState();
  }

  detachDeviceListeners() {
    if (!Array.isArray(this._docListenerCleanups)) return;
    while (this._docListenerCleanups.length > 0) {
      const fn = this._docListenerCleanups.pop();
      try { fn(); } catch (_) {}
    }
  }

  syncDeviceListeners() {
    this.detachDeviceListeners();
    if (!this.isActiveOnThisDevice()) return;
    const bind = (type, handler, opts) => {
      document.addEventListener(type, handler, opts);
      this._docListenerCleanups.push(() => document.removeEventListener(type, handler, opts));
    };
    bind("touchstart", (e) => this.onTouchStart(e), { passive: true, capture: true });
    bind("touchmove", (e) => this.onTouchMove(e), { passive: true, capture: true });
    bind("touchend", (e) => this.onTouchEnd(e), { passive: false, capture: true });
    bind("touchcancel", () => this.clearTouchState(), { passive: true, capture: true });
    bind("click", (e) => this.onClickCapture(e), { passive: false, capture: true });
  }

  isActiveOnThisDevice() {
    return !this.settings.mobileOnly || Platform.isMobile;
  }

  getHoverEditorPlugin() {
    return this.app.plugins?.getPlugin?.("obsidian-hover-editor") || this.app.plugins?.plugins?.["obsidian-hover-editor"] || null;
  }

  clearTouchState() {
    if (this.touchState?.timer) {
      window.clearTimeout(this.touchState.timer);
    }
    this.touchState = null;
  }

  getSourcePathForElement(el) {
    const view = this.findMarkdownViewForElement(el);
    if (view?.file?.path) return view.file.path;
    return this.app.workspace.getActiveFile()?.path || "";
  }

  findMarkdownViewForElement(el) {
    let found = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (found) return;
      const view = leaf.view;
      if (view instanceof MarkdownView && view.contentEl && view.contentEl.contains(el)) {
        found = view;
      }
    });
    if (found) return found;
    return this.app.workspace.getActiveViewOfType(MarkdownView);
  }

  extractLinkFromPoint(target, clientX, clientY) {
    if (!(target instanceof Element)) return null;
    if (target.closest(CHROME_IGNORE_SELECTOR)) return null;

    // 1. Reading View & fakelink virtual links
    const anchor = target.closest("a.internal-link, a.virtual-link-a, a.virtual-link");
    if (anchor && !anchor.classList.contains("external-link")) {
      const raw =
        anchor.getAttribute("data-href") ||
        anchor.getAttribute("href") ||
        anchor.textContent ||
        "";
      const linktext = raw.trim();
      if (linktext && !/^[a-z][a-z0-9+.-]*:/i.test(linktext)) {
        {
          return {
            el: anchor,
            linktext,
            sourcePath: this.getSourcePathForElement(anchor),
            inPopover: Boolean(anchor.closest(".popover.hover-editor")),
          };
        }
      }
    }

    // 2. Live Preview / Source Mode (CodeMirror 6)
    const cmEl = target.closest(".markdown-source-view.mod-cm6");
    if (cmEl) {
      const linkSpan = target.closest(".cm-hmd-internal-link, .cm-link");
      if (linkSpan) {
        const view = this.findMarkdownViewForElement(cmEl);
        if (view && view.editor && view.editor.cm && typeof view.editor.cm.posAtCoords === "function") {
          const offset = view.editor.cm.posAtCoords({ x: clientX, y: clientY });
          if (typeof offset === "number") {
            for (const delta of [0, -1, 1, -2, 2]) {
              const candidate = offset + delta;
              if (candidate < 0) continue;
              try {
                const pos = view.editor.offsetToPos(candidate);
                const token = view.editor.getClickableTokenAt(pos);
                if (token && token.type === "internal-link" && token.text) {
                  return {
                    el: linkSpan,
                    linktext: token.text,
                    sourcePath: view.file?.path || "",
                    inPopover: Boolean(linkSpan.closest(".popover.hover-editor")),
                  };
                }
                if (token && token.type && token.type !== "internal-link") {
                  return null;
                }
              } catch (_) {}
            }
          }
        }
        // Fallback if token lookup failed on an explicit internal-link span
        if (linkSpan.classList.contains("cm-hmd-internal-link")) {
          const text = (linkSpan.textContent || "").replace(/^\[\[|\]\]$/g, "").split("|")[0].trim();
          if (text) {
            return {
              el: linkSpan,
              linktext: text,
              sourcePath: view?.file?.path || this.getSourcePathForElement(linkSpan),
              inPopover: Boolean(linkSpan.closest(".popover.hover-editor")),
            };
          }
        }
      }
    }

    return null;
  }

  onTouchStart(e) {
    if (!this.isActiveOnThisDevice()) return;
    if (e.touches.length !== 1) {
      this.clearTouchState();
      return;
    }

    const touch = e.touches[0];
    const target = e.target;

    // Close unpinned popovers when tapping outside of any popover
    if (
      this.settings.tapOutsideToClose &&
      target instanceof Element &&
      !target.closest(".popover.hover-editor, .menu, .modal-container, .suggestion-container")
    ) {
      this.closeUnpinnedPopovers();
    }

    const linkInfo = this.extractLinkFromPoint(target, touch.clientX, touch.clientY);
    if (!linkInfo) return;

    this.clearTouchState();
    const state = {
      startX: touch.clientX,
      startY: touch.clientY,
      moved: false,
      longPressed: false,
      linkInfo,
      timer: null,
    };

    const delay = Math.max(220, Number(this.settings.longPressMs) || 380);
    state.timer = window.setTimeout(() => {
      if (!this.touchState || this.touchState !== state || state.moved) return;
      state.longPressed = true;
      this.suppressNextClickUntil = Date.now() + 900;

      if (this.settings.tapToHover) {
        // In tap-to-hover mode, long-press navigates directly
        void this.app.workspace.openLinkText(linkInfo.linktext, linkInfo.sourcePath, false);
      } else {
        // In normal mode, long-press opens Hover Editor
        this.openLinkAction(linkInfo, state.startX, state.startY);
      }
    }, delay);

    this.touchState = state;
  }

  onTouchMove(e) {
    if (!this.touchState || e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (Math.hypot(touch.clientX - this.touchState.startX, touch.clientY - this.touchState.startY) > 10) {
      this.touchState.moved = true;
      this.clearTouchState();
    }
  }

  onTouchEnd(e) {
    const state = this.touchState;
    if (!state) return;
    if (state.timer) window.clearTimeout(state.timer);
    this.touchState = null;

    if (state.moved) return;

    if (state.longPressed) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    if (this.settings.tapToHover) {
      e.preventDefault();
      e.stopPropagation();
      this.suppressNextClickUntil = Date.now() + 800;
      this.openLinkAction(state.linkInfo, state.startX, state.startY);
    }
  }

  onClickCapture(e) {
    if (!this.isActiveOnThisDevice()) return;

    if (Date.now() < this.suppressNextClickUntil) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      return;
    }

    if (!this.settings.tapToHover) return;

    // Fallback for pointer/trackpad click or synthetic click on mobile
    if (
      this.settings.tapOutsideToClose &&
      e.target instanceof Element &&
      !e.target.closest(".popover.hover-editor, .menu, .modal-container, .suggestion-container")
    ) {
      this.closeUnpinnedPopovers();
    }

    const linkInfo = this.extractLinkFromPoint(e.target, e.clientX, e.clientY);
    if (!linkInfo) return;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    this.openLinkAction(linkInfo, e.clientX, e.clientY);
  }

  openLinkAction(linkInfo, clientX, clientY) {
    if (linkInfo.inPopover && this.settings.navigateInsidePopover) {
      const popoverEl = linkInfo.el.closest(".popover.hover-editor");
      const leaf = this.findLeafInsideElement(popoverEl);
      if (leaf && typeof leaf.openLinkText === "function") {
        const openState = this.settings.popupMode === "preview" ? { state: { mode: "preview" } } : undefined;
        void leaf.openLinkText(linkInfo.linktext, linkInfo.sourcePath, openState);
        return;
      }
    }
    this.openInHoverEditor(linkInfo, clientX, clientY);
  }

  findLeafInsideElement(containerEl) {
    if (!containerEl) return null;
    let matched = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (!matched && leaf.containerEl && containerEl.contains(leaf.containerEl)) {
        matched = leaf;
      }
    });
    return matched;
  }

  closeUnpinnedPopovers() {
    const he = this.getHoverEditorPlugin();
    const active = he?.activePopovers;
    if (!Array.isArray(active)) return;
    for (const pop of [...active]) {
      if (pop?.hoverEl && pop.hoverEl.dataset.hemUserPinned !== "1") {
        try {
          pop.hide();
        } catch (_) {}
      }
    }
  }

  openInHoverEditor(linkInfo, clientX, clientY) {
    const he = this.getHoverEditorPlugin();
    if (!he || typeof he.spawnPopover !== "function") {
      new Notice("请先启用 Hover Editor 插件", 2500);
      void this.app.workspace.openLinkText(linkInfo.linktext, linkInfo.sourcePath, false);
      return;
    }

    if (this.settings.tapOutsideToClose && !linkInfo.inPopover) {
      this.closeUnpinnedPopovers();
    }

    let leaf = null;
    try {
      leaf = he.spawnPopover(linkInfo.el, () => {
        this.positionPopoverForMobile(leaf, clientX, clientY, linkInfo.el);
        if (this.settings.popupMode !== "preview" && he.settings?.autoFocus) {
          try {
            this.app.workspace.setActiveLeaf(leaf, { focus: true });
          } catch (_) {}
        }
      });

      const openState = this.settings.popupMode === "preview" ? { state: { mode: "preview" } } : undefined;
      void leaf.openLinkText(linkInfo.linktext, linkInfo.sourcePath, openState);

      // Position early once attached and again on next frame in case show() already ran
      window.setTimeout(() => this.positionPopoverForMobile(leaf, clientX, clientY, linkInfo.el), 340);
    } catch (err) {
      console.error("[Hover Editor Mobile] Failed to spawn popover:", err);
      void this.app.workspace.openLinkText(linkInfo.linktext, linkInfo.sourcePath, false);
    }
  }

  positionPopoverForMobile(leaf, clientX, clientY, anchorEl) {
    const hoverEl = leaf?.containerEl?.closest?.(".popover.hover-editor");
    if (!hoverEl || hoverEl.hasClass?.("snap-to-viewport")) return;

    if (!hoverEl.dataset.hemBound) {
      hoverEl.dataset.hemBound = "1";
      hoverEl.addEventListener("pointerdown", (ev) => {
        if (ev.target instanceof Element && ev.target.closest(".popover-titlebar, .resize-handle") && !ev.target.closest(".mod-close")) {
          hoverEl.dataset.hemUserPinned = "1";
        }
      }, { passive: true });
    }

    if (hoverEl.dataset.hemPositioned === "1") return;
    hoverEl.dataset.hemPositioned = "1";

    const vw = window.innerWidth || 390;
    const vh = window.innerHeight || 844;
    const isPhone = vw <= 600;
    const margin = isPhone ? 10 : 16;
    const topSafe = isPhone ? 58 : 48;
    const bottomSafe = isPhone ? 24 : 18;

    const width = isPhone
      ? Math.max(260, vw - margin * 2)
      : Math.min(440, vw - margin * 2);
    const height = isPhone
      ? Math.min(Math.max(260, Math.round(vh * 0.56)), vh - topSafe - bottomSafe)
      : Math.min(380, Math.round(vh * 0.6));

    let anchorRect = null;
    if (anchorEl && anchorEl.isConnected) {
      anchorRect = anchorEl.getBoundingClientRect();
    }

    const refX = Number.isFinite(clientX) && clientX > 0 ? clientX : (anchorRect ? anchorRect.left + anchorRect.width / 2 : vw / 2);
    const refBottom = anchorRect ? anchorRect.bottom : (Number.isFinite(clientY) && clientY > 0 ? clientY : vh / 3);
    const refTop = anchorRect ? anchorRect.top : refBottom;

    let left = isPhone ? margin : Math.round(refX - width / 2);
    left = Math.max(margin, Math.min(left, vw - width - margin));

    let top = refBottom + 12;
    if (top + height > vh - bottomSafe) {
      const above = refTop - height - 12;
      if (above >= topSafe) {
        top = above;
      } else {
        top = Math.max(topSafe, vh - height - bottomSafe);
      }
    }
    top = Math.max(topSafe, Math.min(top, vh - height - bottomSafe));

    hoverEl.style.width = `${width}px`;
    hoverEl.style.height = `${height}px`;
    hoverEl.style.left = `${left}px`;
    hoverEl.style.top = `${top}px`;
    hoverEl.setAttribute("data-x", String(left));
    hoverEl.setAttribute("data-y", String(top));
  }
}

class HoverEditorMobileSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Hover Editor Mobile" });

    new Setting(containerEl)
      .setName("轻点链接直接弹悬浮窗")
      .setDesc("开启后：轻点链接弹出 Hover Editor 小窗，长按直接跳转。关闭后：轻点正常跳转，长按弹悬浮窗。（也可在移动端工具栏添加命令一键切换）")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.tapToHover).onChange(async (v) => {
          this.plugin.settings.tapToHover = v;
          await this.plugin.saveData(this.plugin.settings);
        })
      );

    new Setting(containerEl)
      .setName("弹窗默认视图模式")
      .setDesc("推荐保持「阅读视图」，避免在编辑模式下点开小窗时弹出手机键盘挡住屏幕")
      .addDropdown((d) =>
        d
          .addOption("preview", "阅读视图（不弹键盘，推荐）")
          .addOption("match", "跟随 Hover Editor 默认设置")
          .setValue(this.plugin.settings.popupMode)
          .onChange(async (v) => {
            this.plugin.settings.popupMode = v;
            await this.plugin.saveData(this.plugin.settings);
          })
      );

    new Setting(containerEl)
      .setName("点击小窗外部自动关闭")
      .setDesc("点击正文空白处自动关闭悬浮窗；拖动标题栏后该小窗会保持常驻")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.tapOutsideToClose).onChange(async (v) => {
          this.plugin.settings.tapOutsideToClose = v;
          await this.plugin.saveData(this.plugin.settings);
        })
      );

    new Setting(containerEl)
      .setName("小窗内点链接直接在本小窗跳转")
      .setDesc("避免小屏幕叠出过多悬浮窗；关闭则会再开一个新悬浮窗")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.navigateInsidePopover).onChange(async (v) => {
          this.plugin.settings.navigateInsidePopover = v;
          await this.plugin.saveData(this.plugin.settings);
        })
      );

    new Setting(containerEl)
      .setName("长按判定时间（毫秒）")
      .setDesc("默认 380ms")
      .addText((text) =>
        text.setValue(String(this.plugin.settings.longPressMs)).onChange(async (v) => {
          const n = parseInt(v, 10);
          if (!Number.isNaN(n) && n >= 200 && n <= 1200) {
            this.plugin.settings.longPressMs = n;
            await this.plugin.saveData(this.plugin.settings);
          }
        })
      );

    new Setting(containerEl)
      .setName("仅在移动端（iPad / iPhone）生效")
      .setDesc("保持 Mac 桌面端原生鼠标悬停行为不变")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.mobileOnly).onChange(async (v) => {
          this.plugin.settings.mobileOnly = v;
          await this.plugin.saveData(this.plugin.settings);
          this.plugin.syncDeviceListeners();
        })
      );
  }
}

module.exports = HoverEditorMobilePlugin;
