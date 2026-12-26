const { Plugin, Notice } = require("obsidian");

class FakeLinkOnceTogglePlugin extends Plugin {
  onload() {
    this.ribbonEl = null;
    this._wrappedTarget = null;
    this._origUpdateSettings = null;

    this.ribbonEl = this.addRibbonIcon("repeat-1", "FakeLink：切换仅链接一次", () => {
      void this.toggleOnlyLinkOnce();
    });

    this.addCommand({
      id: "toggle-only-link-once",
      name: "fakelink：切换仅链接一次",
      callback: () => {
        void this.toggleOnlyLinkOnce();
      }
    });

    this.app.workspace.onLayoutReady(() => {
      this.attachHook();
      this.syncRibbon();
    });

    // Fallback check in case fakelink loads slightly after layout ready (auto-clears once hooked)
    this._hookPollId = window.setInterval(() => {
      const target = this.getFakeLink();
      if (target && target !== this._wrappedTarget) {
        this.attachHook();
        this.syncRibbon();
      }
      if (this._wrappedTarget && this._hookPollId !== null) {
        window.clearInterval(this._hookPollId);
        this._hookPollId = null;
      }
    }, 3000);
    this.registerInterval(this._hookPollId);
  }

  onunload() {
    if (this._hookPollId !== null && this._hookPollId !== undefined) {
      window.clearInterval(this._hookPollId);
      this._hookPollId = null;
    }
    if (this._wrappedTarget && this._origUpdateSettings) {
      this._wrappedTarget.updateSettings = this._origUpdateSettings;
    }
    this._wrappedTarget = null;
    this._origUpdateSettings = null;
  }

  getFakeLink() {
    const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
    return plugins ? plugins["fakelink"] || null : null;
  }

  attachHook() {
    const fl = this.getFakeLink();
    if (!fl || typeof fl.updateSettings !== "function") return;
    if (this._wrappedTarget === fl) return;

    if (this._wrappedTarget && this._origUpdateSettings) {
      this._wrappedTarget.updateSettings = this._origUpdateSettings;
    }

    const orig = fl.updateSettings.bind(fl);
    this._wrappedTarget = fl;
    this._origUpdateSettings = fl.updateSettings;
    fl.updateSettings = async (...args) => {
      const res = await orig(...args);
      this.syncRibbon();
      return res;
    };
    if (this._hookPollId !== null && this._hookPollId !== undefined) {
      window.clearInterval(this._hookPollId);
      this._hookPollId = null;
    }
  }

  syncRibbon() {
    if (!this.ribbonEl) return;
    const fl = this.getFakeLink();
    const active = !!(fl && fl.settings && fl.settings.onlyLinkOnce);
    this.ribbonEl.setAttribute(
      "aria-label",
      fl
        ? active
          ? "FakeLink：仅链接一次（已开启，点击关闭）"
          : "FakeLink：仅链接一次（已关闭，点击开启）"
        : "FakeLink：切换仅链接一次（FakeLink 未启用）"
    );
    this.ribbonEl.classList.toggle("is-active", active);
    this.ribbonEl.style.color = active ? "var(--interactive-accent)" : "";
  }

  async toggleOnlyLinkOnce() {
    const fl = this.getFakeLink();
    if (!fl || !fl.settings || typeof fl.updateSettings !== "function") {
      new Notice("FakeLink 插件未启用，无法切换「仅链接一次」。");
      return;
    }
    this.attachHook();
    const next = !fl.settings.onlyLinkOnce;
    await fl.updateSettings({ onlyLinkOnce: next });
    this.syncRibbon();
    new Notice(next ? "FakeLink：已开启「仅链接一次」" : "FakeLink：已关闭「仅链接一次」");
  }
}

module.exports = FakeLinkOnceTogglePlugin;
