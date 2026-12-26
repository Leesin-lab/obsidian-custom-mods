"use strict";

const { Plugin, Notice, Platform } = require("obsidian");

const LAZY_TARGETS = [
  "gogoga-mindmap",
  "doc-works",
  "pdf-plus",
  "realclaudian",
];

class LazyPluginLoader extends Plugin {
  async onload() {
    this._loading = new Map();
    this._loaded = new Set();

    // 1. Mindmap codeblock trigger: wake gogoga-mindmap only when a note contains ```mindmap
    this.registerMarkdownCodeBlockProcessor("mindmap", async (source, el, ctx) => {
      if (this.isPluginLoaded("gogoga-mindmap")) return;
      el.createDiv({ text: "正在按需加载思维导图引擎…" });
      await this.ensureLoaded("gogoga-mindmap");
      // Re-render current markdown preview / leaf so gogoga-mindmap takes over cleanly
      const view = this.app.workspace.getActiveViewOfType?.(require("obsidian").MarkdownView);
      if (view && view.file?.path === ctx.sourcePath && view.previewMode?.rerender) {
        view.previewMode.rerender(true);
      }
    });

    // 2. Command proxies for instant transparent wakeup
    this.addCommand({
      id: "wake-doc-works",
      name: "按需唤醒：Doc Works（文档导出/导入）",
      callback: async () => {
        const ok = await this.ensureLoaded("doc-works");
        if (ok) new Notice("Doc Works 已就绪");
      },
    });
    this.addCommand({
      id: "wake-realclaudian",
      name: "按需唤醒：Claudian（AI 侧栏）",
      callback: async () => {
        const ok = await this.ensureLoaded("realclaudian");
        if (ok) {
          this.app.commands?.executeCommandById?.("realclaudian:open-view");
        }
      },
    });
    this.addCommand({
      id: "wake-pdf-plus",
      name: "按需唤醒：PDF++",
      callback: async () => {
        const ok = await this.ensureLoaded("pdf-plus");
        if (ok) new Notice("PDF++ 已就绪");
      },
    });
    this.addCommand({
      id: "wake-gogoga-mindmap",
      name: "按需唤醒：Gogoga MindMap",
      callback: async () => {
        const ok = await this.ensureLoaded("gogoga-mindmap");
        if (ok) new Notice("Gogoga MindMap 已就绪");
      },
    });

    // 3. Lightweight ribbon entries for lazy-loaded plugins before wakeup
    this._proxyRibbonEls = [];
    const docWorksRibbon = this.addRibbonIcon("file-text", "按需打开 Doc Works", async () => {
      await this.ensureLoaded("doc-works");
      const cmds = this.app.commands?.commands || {};
      const openCmd = Object.keys(cmds).find((k) => k.startsWith("doc-works:") && /open|show|toggle/i.test(k));
      if (openCmd) this.app.commands.executeCommandById(openCmd);
    });
    if (docWorksRibbon) this._proxyRibbonEls.push(docWorksRibbon);

    const realclaudianEnabled = Boolean(
      this.isPluginLoaded("realclaudian") || this.app.plugins?.enabledPlugins?.has?.("realclaudian")
    );
    if (!realclaudianEnabled) {
      const claudianRibbon = this.addRibbonIcon("bot", "Claudian（点击按需唤醒）", async () => {
        const ok = await this.ensureLoaded("realclaudian");
        if (ok) {
          try { claudianRibbon?.remove?.(); } catch (_) {}
          this.app.commands?.executeCommandById?.("realclaudian:open-view");
        } else {
          new Notice("Claudian 加载失败，请在设置 → 第三方插件中检查。");
        }
      });
      if (claudianRibbon) {
        claudianRibbon.setAttribute("data-lpl-proxy", "realclaudian");
        this._proxyRibbonEls.push(claudianRibbon);
      }
    }

    // 4. Contextual leaf triggers
    const checkActiveAndVisibleLeaves = () => {
      this.app.workspace.iterateAllLeaves((leaf) => {
        if (leaf.isDeferred) return;
        const vt = leaf.view?.getViewType?.() || leaf.getViewState?.()?.type || "";
        if (vt === "pdf") {
          void this.ensureLoaded("pdf-plus");
        } else if (vt === "claudian-view") {
          const rs = leaf.getRoot?.() === this.app.workspace.rightSplit;
          if (!rs || !this.app.workspace.rightSplit?.collapsed) {
            void this.ensureLoaded("realclaudian");
          }
        }
      });
    };

    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        if (file && file.extension === "pdf") {
          void this.ensureLoaded("pdf-plus");
        }
      })
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        const vt = leaf?.view?.getViewType?.() || leaf?.getViewState?.()?.type || "";
        if (vt === "pdf") void this.ensureLoaded("pdf-plus");
        else if (vt === "claudian-view") void this.ensureLoaded("realclaudian");
        else if (vt.includes("mindmap")) void this.ensureLoaded("gogoga-mindmap");
        else if (vt.includes("doc-works")) void this.ensureLoaded("doc-works");
      })
    );

    this.app.workspace.onLayoutReady(() => {
      checkActiveAndVisibleLeaves();
    });

    if (!Platform.isMobile) {
      this.installRightSidebarAutoHideController();
    }
  }

  onunload() {
    this._cleanupRightAutoHide?.();
  }

  installRightSidebarAutoHideController() {
    let isOpen = false;
    let openTimer = 0;
    let closeTimer = 0;
    let cachedVw = window.innerWidth || 1200;
    let cachedDrawerW = 380;

    const getRightSplitEl = () =>
      document.querySelector(".workspace-split.mod-right-split, .workspace-split.mod-secondary-split");

    const isAutoHideActive = () =>
      !Platform.isMobile && !document.body.classList.contains("disable-autohide-right-sidebar");

    const syncGeometry = () => {
      cachedVw = window.innerWidth || cachedVw;
      const rs = getRightSplitEl();
      if (rs) {
        const w = rs.offsetWidth;
        if (w > 120) cachedDrawerW = w;
      }
    };

    const hasNativeInputOrMenu = (rs) => {
      if (!rs) return false;
      if (rs.querySelector(".has-active-menu")) return true;
      const ae = document.activeElement;
      if (ae && rs.contains(ae)) {
        const tag = ae.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || ae.getAttribute?.("contenteditable") === "true") {
          return true;
        }
      }
      return false;
    };

    const cancelOpen = () => {
      if (openTimer) {
        window.clearTimeout(openTimer);
        openTimer = 0;
      }
    };
    const cancelClose = () => {
      if (closeTimer) {
        window.clearTimeout(closeTimer);
        closeTimer = 0;
      }
    };

    const openDrawer = () => {
      cancelOpen();
      cancelClose();
      if (!isAutoHideActive()) return;
      const rsObj = this.app.workspace.rightSplit;
      if (rsObj && rsObj.collapsed) {
        try { rsObj.expand(); } catch (_) {}
      }
      const rs = getRightSplitEl();
      if (!rs) return;
      syncGeometry();
      if (!rs.classList.contains("is-autohide-open")) {
        rs.classList.add("is-autohide-open");
      }
      isOpen = true;
    };

    const closeDrawer = () => {
      cancelClose();
      const rs = getRightSplitEl();
      if (hasNativeInputOrMenu(rs)) return;
      if (rs) {
        rs.classList.remove("is-autohide-open");
        const ae = document.activeElement;
        if (ae && ae.tagName === "WEBVIEW" && rs.contains(ae)) {
          try { ae.blur(); } catch (_) {}
        }
      }
      isOpen = false;
    };

    const scheduleOpen = () => {
      if (isOpen || openTimer) return;
      openTimer = window.setTimeout(openDrawer, 45);
    };

    const scheduleClose = (delay = 220) => {
      if (!isOpen || closeTimer) return;
      closeTimer = window.setTimeout(closeDrawer, delay);
    };

    const onPointerMove = (ev) => {
      if (!isAutoHideActive()) {
        if (isOpen) closeDrawer();
        return;
      }
      const x = ev.clientX;
      if (isOpen) {
        const threshold = cachedVw - cachedDrawerW - 14;
        if (x < threshold) {
          scheduleClose(220);
        } else {
          cancelClose();
        }
      } else {
        if (x >= cachedVw - 12) {
          scheduleOpen();
        } else {
          cancelOpen();
        }
      }
    };

    const onDocLeave = () => {
      cancelOpen();
      if (isOpen) scheduleClose(200);
    };

    const onWinBlur = () => {
      cancelOpen();
      // Do not close when focus moves into an embedded <webview> inside the right sidebar
      const rs = getRightSplitEl();
      const ae = document.activeElement;
      if (rs && ae && ae.tagName === "WEBVIEW" && rs.contains(ae)) return;
      if (isOpen) scheduleClose(180);
    };

    const onResize = () => syncGeometry();

    syncGeometry();
    document.addEventListener("pointermove", onPointerMove, { passive: true, capture: true });
    document.documentElement.addEventListener("mouseleave", onDocLeave, { passive: true });
    window.addEventListener("blur", onWinBlur, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    this.registerEvent(this.app.workspace.on("layout-change", onResize));

    this._cleanupRightAutoHide = () => {
      cancelOpen();
      cancelClose();
      document.removeEventListener("pointermove", onPointerMove, { capture: true });
      document.documentElement.removeEventListener("mouseleave", onDocLeave);
      window.removeEventListener("blur", onWinBlur);
      window.removeEventListener("resize", onResize);
      const rs = getRightSplitEl();
      if (rs) rs.classList.remove("is-autohide-open");
    };
  }

  isPluginLoaded(id) {
    return Boolean(this.app.plugins?.plugins?.[id]);
  }

  async ensureLoaded(id) {
    if (!LAZY_TARGETS.includes(id)) return false;
    if (this.isPluginLoaded(id)) {
      this._loaded.add(id);
      return true;
    }
    if (this._loading.has(id)) {
      return this._loading.get(id);
    }
    const p = (async () => {
      try {
        if (!this.app.plugins?.manifests?.[id]) return false;
        await this.app.plugins.loadPlugin(id);
        this._loaded.add(id);
        if (id === "realclaudian") {
          document.querySelectorAll('.clickable-icon[data-lpl-proxy="realclaudian"]').forEach((el) => el.remove());
        }
        return this.isPluginLoaded(id);
      } catch (err) {
        console.error(`[lazy-plugin-loader] Failed to load ${id}:`, err);
        return false;
      } finally {
        this._loading.delete(id);
      }
    })();
    this._loading.set(id, p);
    return p;
  }
}

module.exports = LazyPluginLoader;
