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
  }

  onunload() {}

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
