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
      this.installSidebarsAutoHideController();
    }
  }

  onunload() {
    this._cleanupSidebarsAutoHide?.();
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
      !Platform.isMobile && !document.body.classList.contains("disable-autohide-left-sidebar");
    const isRightAutoHideActive = () =>
      !Platform.isMobile && !document.body.classList.contains("disable-autohide-right-sidebar");
    const isRibbonAutoHidden = () =>
      document.body.classList.contains("autohide-left-ribbon");

    const isElVisible = (el) => {
      if (!el || !el.isConnected) return false;
      const cs = window.getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };

    const hasGlobalOverlay = () => {
      const menus = document.querySelectorAll("body > .menu, .menu");
      for (const m of menus) {
        if (isElVisible(m)) return true;
      }
      const modals = document.querySelectorAll(".modal-container");
      for (const m of modals) {
        if (isElVisible(m)) return true;
      }
      const suggests = document.querySelectorAll(".suggestion-container:not(.srs-hidden-suggest)");
      for (const s of suggests) {
        if (isElVisible(s)) return true;
      }
      return false;
    };

    const hasBlockingModalForOpen = () => {
      const blockers = document.querySelectorAll(".modal-container, .float-search-modal");
      for (const b of blockers) {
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
      cachedDrawerW: side === "left" ? 300 : 380,
    });

    const leftState = createSideState("left");
    const rightState = createSideState("right");

    const getSideEl = (side) => (side === "left" ? getLeftSplitEl() : getRightSplitEl());
    const isSideAutoHideActive = (side) => (side === "left" ? isLeftAutoHideActive() : isRightAutoHideActive());

    const syncGeometry = () => {
      cachedVw = window.innerWidth || cachedVw;
      const rib = getLeftRibbonEl();
      if (rib && rib.offsetWidth > 0) {
        cachedRibbonW = rib.offsetWidth;
      } else {
        cachedRibbonW = 44;
      }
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

    const openDrawer = (st) => {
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
      // 打开一侧时若另一侧未锁定则收起，避免窄屏左右叠加
      const other = st.side === "left" ? rightState : leftState;
      if (other.isOpen && !isSideLocked(other)) {
        closeDrawer(other, true);
      }
      setSideDomOpen(st.side, true);
      st.isOpen = true;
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

    const scheduleOpen = (st, delay = 140) => {
      if (st.isOpen || st.openTimer) return;
      st.openTimer = window.setTimeout(() => openDrawer(st), delay);
    };

    const scheduleClose = (st, delay = 380) => {
      if (!st.isOpen || st.closeTimer) return;
      if (isSideLocked(st)) return;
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
        const inside = st.side === "left"
          ? lastPointerX <= cachedRibbonW + st.cachedDrawerW + 20
          : lastPointerX >= cachedVw - st.cachedDrawerW - 20;
        if (!inside) scheduleClose(st, 380);
      }
    };

    const onPointerMove = (ev) => {
      const x = ev.clientX;
      lastPointerX = x;
      const buttonsPressed = (ev.buttons || 0) !== 0;

      // Left sidebar
      if (!isLeftAutoHideActive()) {
        if (leftState.isOpen) closeDrawer(leftState, true);
      } else if (leftState.isOpen) {
        const threshold = cachedRibbonW + leftState.cachedDrawerW + 20;
        if (x > threshold && !isSideLocked(leftState)) {
          scheduleClose(leftState, 380);
        } else {
          cancelClose(leftState);
        }
      } else {
        const openEdge = isRibbonAutoHidden() ? 10 : cachedRibbonW + 6;
        if (x <= openEdge && (!buttonsPressed || isDragging) && !hasBlockingModalForOpen()) {
          scheduleOpen(leftState, 140);
        } else {
          cancelOpen(leftState);
        }
      }

      // Right sidebar
      if (!isRightAutoHideActive()) {
        if (rightState.isOpen) closeDrawer(rightState, true);
      } else if (rightState.isOpen) {
        const threshold = cachedVw - rightState.cachedDrawerW - 20;
        if (x < threshold && !isSideLocked(rightState)) {
          scheduleClose(rightState, 380);
        } else {
          cancelClose(rightState);
        }
      } else {
        if (x >= cachedVw - 10 && (!buttonsPressed || isDragging) && !hasBlockingModalForOpen()) {
          scheduleOpen(rightState, 140);
        } else {
          cancelOpen(rightState);
        }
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
      if (leftState.isOpen && !isSideLocked(leftState)) scheduleClose(leftState, 380);
      if (rightState.isOpen && !isSideLocked(rightState)) scheduleClose(rightState, 380);
    };

    const onWinBlur = () => {
      cancelOpen(leftState);
      cancelOpen(rightState);
      // Do not close right drawer when focus enters an embedded <webview> inside OmniChat
      const rs = getRightSplitEl();
      const ae = document.activeElement;
      const inRightWebview = Boolean(rs && ae && ae.tagName === "WEBVIEW" && rs.contains(ae));
      if (leftState.isOpen && !isSideLocked(leftState)) scheduleClose(leftState, 300);
      if (rightState.isOpen && !inRightWebview && !isSideLocked(rightState)) scheduleClose(rightState, 300);
    };

    const onResize = () => syncGeometry();

    // 监听 body 直系子节点增删（右键菜单 .menu / 弹窗 .modal-container 开关）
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
    document.addEventListener("contextmenu", onContextMenu, { passive: true, capture: true });
    document.addEventListener("dragstart", onDragStart, { passive: true, capture: true });
    document.addEventListener("dragend", onDragEnd, { passive: true, capture: true });
    document.addEventListener("drop", onDragEnd, { passive: true, capture: true });
    document.documentElement.addEventListener("mouseleave", onDocLeave, { passive: true });
    window.addEventListener("blur", onWinBlur, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    this.registerEvent(this.app.workspace.on("layout-change", onResize));

    this._cleanupSidebarsAutoHide = () => {
      overlayObserver.disconnect();
      cancelOpen(leftState);
      cancelClose(leftState);
      cancelOpen(rightState);
      cancelClose(rightState);
      document.removeEventListener("pointermove", onPointerMove, { capture: true });
      document.removeEventListener("contextmenu", onContextMenu, { capture: true });
      document.removeEventListener("dragstart", onDragStart, { capture: true });
      document.removeEventListener("dragend", onDragEnd, { capture: true });
      document.removeEventListener("drop", onDragEnd, { capture: true });
      document.documentElement.removeEventListener("mouseleave", onDocLeave);
      window.removeEventListener("blur", onWinBlur);
      window.removeEventListener("resize", onResize);
      setSideDomOpen("left", false);
      setSideDomOpen("right", false);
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
