const { Plugin } = require("obsidian");

module.exports = class TableEnterNewlinePlugin extends Plugin {
  onload() {
    this._synthetic = false;
    this._attach(document);
    this.registerEvent(
      this.app.workspace.on("window-open", (_win, domWin) => {
        if (domWin?.document) this._attach(domWin.document);
      })
    );
  }

  _attach(doc) {
    this.registerDomEvent(
      doc,
      "keydown",
      (ev) => {
        if (this._synthetic) return;
        if (ev.key !== "Enter") return;
        if (ev.isComposing || ev.keyCode === 229) return;
        if (ev.altKey || ev.metaKey || ev.ctrlKey) return;

        const target = ev.target;
        if (!target || typeof target.closest !== "function") return;

        const input = target.closest(".ggt-input");
        if (!input) return;

        // Keep Enter confirming [[ link / # tag autocomplete when open
        if (target.ownerDocument.querySelector(".ggt-suggest")) return;

        ev.preventDefault();
        ev.stopImmediatePropagation();

        const view = target.ownerDocument.defaultView || window;

        // Plain textarea mode fallback (when richEdit is disabled)
        if (input.tagName === "TEXTAREA" && !ev.shiftKey) {
          const s = input.selectionStart ?? input.value.length;
          const e = input.selectionEnd ?? input.value.length;
          input.setRangeText("\n", s, e, "end");
          input.dispatchEvent(new view.Event("input", { bubbles: true }));
          return;
        }

        // Swap Enter <-> Shift+Enter via synthetic keydown so gogoga-table runs its native insertFormatBreak / commit
        const swapped = new view.KeyboardEvent("keydown", {
          key: "Enter",
          code: ev.code || "Enter",
          keyCode: 13,
          which: 13,
          shiftKey: !ev.shiftKey,
          bubbles: true,
          cancelable: true,
          composed: true
        });

        this._synthetic = true;
        try {
          target.dispatchEvent(swapped);
        } finally {
          this._synthetic = false;
        }
      },
      { capture: true }
    );
  }
};
