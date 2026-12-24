import os
#!/usr/bin/env python3
"""
Idempotent patch for remember-cursor-position (v1.0.18) main.js:
  1. Stop Hover Editor / Page Preview popovers from deleting saved positions (delete this.db[fileName]).
  2. Scroll-first restoration: stop editor.scrollIntoView(cursor) from yanking the viewport back
     to a stale cursor line when the user scrolled without clicking.
  3. Secondary settle passes (+180 ms, +420 ms) with brief auto-save suppression (500 ms,
     immediately canceled on any user wheel/pointer/key input) so async gogoga-table / image
     layout expansion does not drift or overwrite the saved scroll position.
  4. Scope .is-flashing check to the active view instead of the whole workspace.

Usage:
  python3 patch_remember_cursor_position.py --dry-run
  python3 patch_remember_cursor_position.py --apply
"""
import argparse
import shutil
import sys
from pathlib import Path

TARGET = Path(os.path.join(os.environ.get("OBSIDIAN_VAULT", "."), ".obsidian/plugins/remember-cursor-position/main.js"))
BACKUP = TARGET.with_name("main.js.bak.20261220")
MARKER = "/* RCP_CUSTOM_FIX_PATCH_V1 */"

PATCHES = [
    (
        "suppressSaveUntil guard in checkEphemeralStateChanged",
        """        // Never track positions while a hover preview window is focused.
        if (this.isHoverPopoverActive())
            return;""",
        """        // Never track positions while a hover preview window is focused.
        if (this.isHoverPopoverActive())
            return;
        if (this.suppressSaveUntil && Date.now() < this.suppressSaveUntil)
            return;""",
    ),
    (
        "prevent Hover Editor / Page Preview from deleting saved db entry",
        """            if (this.isHoverPopoverActive()) {
                if (fileName)
                    delete this.db[fileName];
                return;
            }""",
        """            if (this.isHoverPopoverActive()) {
                return;
            }""",
    ),
    (
        "scope .is-flashing check to active view (saved state branch)",
        """                        let containsFlashingSpan = this.app.workspace.containerEl.querySelector('.is-flashing');
                        if (!containsFlashingSpan && !openedFromSearch) {
                            yield this.delay(10);
                            // The delay can outlive the note:""",
        """                        let containsFlashingSpan = (activeView === null || activeView === void 0 ? void 0 : activeView.containerEl.querySelector('.is-flashing')) || null;
                        if (!containsFlashingSpan && !openedFromSearch) {
                            yield this.delay(10);
                            // The delay can outlive the note:""",
    ),
    (
        "scope .is-flashing check to active view (default position branch)",
        """                        let containsFlashingSpan = this.app.workspace.containerEl.querySelector('.is-flashing');
                        if (!containsFlashingSpan && !openedFromSearch) {
                            yield this.delay(10);
                            if (!this.isStillActive(fileName)) {
                                this.loadingFile = false;
                                return;
                            }
                            if (this.settings.defaultPosition === 'beginning') {""",
        """                        let containsFlashingSpan = (activeView === null || activeView === void 0 ? void 0 : activeView.containerEl.querySelector('.is-flashing')) || null;
                        if (!containsFlashingSpan && !openedFromSearch) {
                            yield this.delay(10);
                            if (!this.isStillActive(fileName)) {
                                this.loadingFile = false;
                                return;
                            }
                            if (this.settings.defaultPosition === 'beginning') {""",
    ),
    (
        "scroll-first setEphemeralState with async settle passes",
        """    setEphemeralState(state) {
        const view = this.app.workspace.getActiveViewOfType(obsidian.MarkdownView);
        if (state.cursor) {
            let editor = this.getEditor();
            if (editor) {
                editor.setSelection(state.cursor.from, state.cursor.to);
            }
        }
        if (view && state.scroll) {
            view.setEphemeralState(state);
            // view.previewMode.applyScroll(state.scroll);
            // view.sourceMode.applyScroll(state.scroll);
        }
        // Anchor the cursor line into view after the scroll is applied. This guards
        // against drift when dynamic content (e.g. Dataview tables) renders after the
        // restore and changes the document height.
        if (state.cursor) {
            let editor = this.getEditor();
            if (editor) {
                editor.scrollIntoView({ from: state.cursor.from, to: state.cursor.to }, true);
            }
        }
    }""",
        MARKER + """
    setEphemeralState(state) {
        const view = this.app.workspace.getActiveViewOfType(obsidian.MarkdownView);
        const targetFile = view && view.file ? view.file.path : '';
        const applyScrollOnly = () => {
            const v = this.app.workspace.getActiveViewOfType(obsidian.MarkdownView);
            if (!v || (targetFile && (!v.file || v.file.path !== targetFile)))
                return;
            if (state.scroll !== undefined && !isNaN(state.scroll)) {
                v.setEphemeralState({ scroll: state.scroll });
            }
        };
        if (state.cursor) {
            let editor = this.getEditor();
            if (editor) {
                const maxLine = Math.max(0, editor.lineCount() - 1);
                const clamp = (pos) => ({
                    line: Math.min(Math.max(0, pos.line), maxLine),
                    ch: Math.max(0, pos.ch)
                });
                editor.setSelection(clamp(state.cursor.from), clamp(state.cursor.to));
            }
        }
        const hasScroll = state.scroll !== undefined && !isNaN(state.scroll);
        if (view && hasScroll) {
            applyScrollOnly();
            let userInteracted = false;
            this.suppressSaveUntil = Date.now() + 500;
            const markUser = () => {
                userInteracted = true;
                this.suppressSaveUntil = 0;
            };
            const container = view.containerEl;
            if (container) {
                container.addEventListener('wheel', markUser, { passive: true, once: true });
                container.addEventListener('pointerdown', markUser, { passive: true, once: true });
                container.addEventListener('keydown', markUser, { passive: true, once: true });
            }
            for (const ms of [180, 420]) {
                window.setTimeout(() => {
                    if (!this.unloaded && !userInteracted && this.isStillActive(targetFile)) {
                        applyScrollOnly();
                    }
                }, ms);
            }
            if (state.cursor && Math.abs(state.cursor.from.line - state.scroll) <= 15) {
                let editor = this.getEditor();
                if (editor) {
                    const maxLine = Math.max(0, editor.lineCount() - 1);
                    const fromLine = Math.min(Math.max(0, state.cursor.from.line), maxLine);
                    const toLine = Math.min(Math.max(0, state.cursor.to.line), maxLine);
                    editor.scrollIntoView({
                        from: { line: fromLine, ch: Math.max(0, state.cursor.from.ch) },
                        to: { line: toLine, ch: Math.max(0, state.cursor.to.ch) }
                    }, true);
                }
            }
        }
        else if (state.cursor) {
            let editor = this.getEditor();
            if (editor) {
                editor.scrollIntoView({ from: state.cursor.from, to: state.cursor.to }, true);
            }
        }
    }""",
    ),
    (
        "add beforeunload flush and mark V2",
        "            this.registerDomEvent(window, 'pagehide', () => this.flushState());",
        """            /* RCP_CUSTOM_FIX_PATCH_V2 */
            this.registerDomEvent(window, 'pagehide', () => this.flushState());
            this.registerDomEvent(window, 'beforeunload', () => this.flushState());""",
    ),
    (
        "avoid poisoning shownFiles on reload and run scheduleStateCheck after restore",
        """                    // Panes visible at startup count as already shown, except the
                    // active one, so the forced restore below still runs for it.
                    this.rememberShownFiles((_c = (_b = this.app.workspace.getActiveViewOfType(obsidian.MarkdownView)) === null || _b === void 0 ? void 0 : _b.leaf) !== null && _c !== void 0 ? _c : null);
                    // Startup is no longer pending: allow restoration and tracking.
                    this.startupPending = false;
                    this.scheduleStateCheck();
                    if (activeFile && this.lastRestoredLeafFile !== guardKey) {
                        yield this.restoreEphemeralState();
                    }""",
        """                    // Startup is no longer pending: allow restoration and tracking.
                    // Do not pre-mark other reloaded tabs as alreadyShown so they restore on first focus.
                    this.startupPending = false;
                    if (activeFile && this.lastRestoredLeafFile !== guardKey) {
                        yield this.restoreEphemeralState();
                    }
                    this.scheduleStateCheck();""",
    ),
    (
        "flush state in onunload",
        """    onunload() {
        this.unloaded = true;
        window.clearTimeout(this.layoutChangeTimer);
        window.clearTimeout(this.layoutReadyTimer);
        window.clearTimeout(this.stateCheckTimer);
    }""",
        """    onunload() {
        try {
            if (!this.startupPending && !this.loadingFile) {
                this.flushState();
            }
        }
        catch (_e) { }
        this.unloaded = true;
        window.clearTimeout(this.layoutChangeTimer);
        window.clearTimeout(this.layoutReadyTimer);
        window.clearTimeout(this.stateCheckTimer);
    }""",
    ),
    (
        "skip rememberShownFiles while startupPending",
        """    rememberShownFiles(except) {
        this.app.workspace.iterateAllLeaves((leaf) => {""",
        """    rememberShownFiles(except) {
        if (this.startupPending)
            return;
        this.app.workspace.iterateAllLeaves((leaf) => {""",
    ),
    (
        "suppress auto-save during restore delay to prevent scroll:0 overwrite",
        """                    if (st) {
                        //waiting for load note
                        yield this.delay(this.settings.delayAfterFileOpening);""",
        """                    if (st) {
                        this.suppressSaveUntil = Date.now() + this.settings.delayAfterFileOpening + 600;
                        //waiting for load note
                        yield this.delay(this.settings.delayAfterFileOpening);""",
    ),
]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if not (args.dry_run or args.apply):
        parser.error("Specify --dry-run or --apply")

    text = TARGET.read_text(encoding="utf-8")
    if MARKER in text:
        print("[SKIP] Already patched with RCP_CUSTOM_FIX_PATCH_V1.")
        return 0

    new_text = text
    for name, old, new in PATCHES:
        cnt = new_text.count(old)
        if cnt != 1:
            print(f"[ERROR] Anchor '{name}' matched {cnt} times (expected 1).", file=sys.stderr)
            return 1
        new_text = new_text.replace(old, new, 1)

    if args.dry_run:
        print(f"[DRY-RUN OK] All {len(PATCHES)} anchors matched cleanly. Size: {len(text):,} -> {len(new_text):,} chars ({len(new_text)-len(text):+,})")
        return 0

    if not BACKUP.exists():
        shutil.copy2(TARGET, BACKUP)
        print(f"[BACKUP] Saved {BACKUP.name}")

    TARGET.write_text(new_text, encoding="utf-8")
    print(f"[APPLIED] Patched {TARGET.name}. Size: {len(text):,} -> {len(new_text):,} chars ({len(new_text)-len(text):+,})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
