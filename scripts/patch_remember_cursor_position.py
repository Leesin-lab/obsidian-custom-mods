#!/usr/bin/env python3
"""
Idempotent patch (V4) for remember-cursor-position (v1.0.18) main.js:
  1. Atomic synchronous disk writes (write .tmp + renameSync + .bak backup) on desktop
     so Cmd+R / beforeunload / pagehide / onunload can NEVER truncate cursor-positions.json to 0 bytes;
     readDb() auto-recovers from .bak if primary file is empty/corrupt.
  2. Unload-safe flushing: beforeunload / pagehide / onunload / quit flush the already-tracked
     in-memory `this.db` atomically without re-reading a tearing-down DOM (which often reports scroll=0).
     Normal scroll/cursor edits also debounce-flush to disk within 800 ms.
  3. Anti-zero-overwrite guard: refuses to overwrite a saved non-zero position with (scroll=0, line=0)
     unless the user genuinely interacted (wheel/pointerdown/keydown) within the last 1.5 s.
  4. Reload/startup race fix: skip rememberShownFiles() during startupPending and stop pre-marking
     other reloaded tabs as alreadyShown; run scheduleStateCheck() after restoreEphemeralState().
  5. Hover Editor protection (no delete this.db[fileName]), active-view scoped .is-flashing check,
     and robust scroll-first restoration (findTargetMarkdownView + applyScroll + CM6 scrollIntoView
     fallback + 180/420/800/1400 ms settle passes canceled immediately on user input).

Usage:
  python3 patch_remember_cursor_position.py --dry-run
  python3 patch_remember_cursor_position.py --apply
  python3 patch_remember_cursor_position.py --reapply   # restore from .bak.20261220 then apply
"""
import argparse
import shutil
import sys
from pathlib import Path

import os
TARGET = Path(os.environ.get("OBSIDIAN_VAULT", "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本")) / ".obsidian" / "plugins" / "remember-cursor-position" / "main.js"
BACKUP = Path("/Users/mac/Desktop/口腔笔记 ob/backups/obsidian-plugins/remember-cursor-position/main.js.bak.20261220")
MARKER = "/* RCP_CUSTOM_FIX_PATCH_V4 */"

PATCHES = [
    (
        "track lastUserInteractionAt & diskFlushTimer in constructor",
        """        this.excludedPatterns = [];
        this.excludedPatternsCache = '';
    }""",
        """        this.excludedPatterns = [];
        this.excludedPatternsCache = '';
        this.lastUserInteractionAt = 0;
        this.diskFlushTimer = 0;
    }""",
    ),
    (
        "unload-safe listeners, user interaction tracker, and clean onLayoutReady",
        """            this.registerEvent(this.app.workspace.on('quit', () => this.flushState()));
            this.registerEvent(this.app.vault.on('rename', (file, oldPath) => this.renameFile(file, oldPath)));
            this.registerEvent(this.app.vault.on('delete', (file) => this.deleteFile(file)));
            // Track the position on scroll and selection events instead of polling.
            // `scroll` does not bubble, so it is caught in the capture phase. Windows
            // opened later (popouts) get the same listeners.
            const scheduleStateCheck = () => this.scheduleStateCheck();
            const trackWindow = (doc) => {
                this.registerDomEvent(doc, 'scroll', scheduleStateCheck, { capture: true, passive: true });
                this.registerDomEvent(doc, 'selectionchange', scheduleStateCheck);
            };
            trackWindow(document);
            this.registerEvent(this.app.workspace.on('window-open', (win) => trackWindow(win.doc)));
            // Mobile may suspend the app without firing `quit`.
            this.registerDomEvent(document, 'visibilitychange', () => {
                if (document.visibilityState === 'hidden')
                    this.flushState();
            });
            this.registerDomEvent(window, 'pagehide', () => this.flushState());
            this.saveTimerIntervalId = this.registerInterval(window.setInterval(() => this.writeDb(this.db), this.settings.saveTimer));
            this.app.workspace.onLayoutReady(() => {
                this.layoutReadyTimer = window.setTimeout(() => __awaiter(this, void 0, void 0, function* () {
                    var _a, _b, _c;
                    // Defer pruning until the vault/workspace is ready, so entries are
                    // not dropped because files have not been loaded yet.
                    this.pruneDb();
                    this.lastSavedDb = yield this.readDb();
                    const activeFile = this.app.workspace.getActiveFile();
                    const leaf = this.app.workspace.getMostRecentLeaf();
                    //@ts-ignore no-official-API
                    const leafId = leaf ? leaf.id : '';
                    //@ts-ignore no-official-API
                    const leafFile = leaf ? (_a = leaf.getViewState().state) === null || _a === void 0 ? void 0 : _a.file : '';
                    const guardKey = leafId + ':' + leafFile;
                    // Panes visible at startup count as already shown, except the
                    // active one, so the forced restore below still runs for it.
                    this.rememberShownFiles((_c = (_b = this.app.workspace.getActiveViewOfType(obsidian.MarkdownView)) === null || _b === void 0 ? void 0 : _b.leaf) !== null && _c !== void 0 ? _c : null);
                    // Startup is no longer pending: allow restoration and tracking.
                    this.startupPending = false;
                    this.scheduleStateCheck();
                    if (activeFile && this.lastRestoredLeafFile !== guardKey) {
                        yield this.restoreEphemeralState();
                    }
                }), LAYOUT_READY_RESTORE_DELAY);
            });""",
        """            """ + MARKER + """
            this.registerEvent(this.app.workspace.on('quit', () => this.flushStateForUnload()));
            this.registerEvent(this.app.vault.on('rename', (file, oldPath) => this.renameFile(file, oldPath)));
            this.registerEvent(this.app.vault.on('delete', (file) => this.deleteFile(file)));
            const scheduleStateCheck = () => this.scheduleStateCheck();
            const markUserInteract = () => { this.lastUserInteractionAt = Date.now(); };
            const trackWindow = (doc) => {
                this.registerDomEvent(doc, 'scroll', scheduleStateCheck, { capture: true, passive: true });
                this.registerDomEvent(doc, 'selectionchange', scheduleStateCheck);
                this.registerDomEvent(doc, 'wheel', markUserInteract, { capture: true, passive: true });
                this.registerDomEvent(doc, 'pointerdown', markUserInteract, { capture: true, passive: true });
                this.registerDomEvent(doc, 'keydown', markUserInteract, { capture: true, passive: true });
            };
            trackWindow(document);
            this.registerEvent(this.app.workspace.on('window-open', (win) => trackWindow(win.doc)));
            this.registerDomEvent(document, 'visibilitychange', () => {
                if (document.visibilityState === 'hidden')
                    this.flushStateForUnload();
            });
            this.registerDomEvent(window, 'pagehide', () => this.flushStateForUnload());
            this.registerDomEvent(window, 'beforeunload', () => this.flushStateForUnload());
            this.saveTimerIntervalId = this.registerInterval(window.setInterval(() => this.writeDb(this.db), this.settings.saveTimer));
            this.app.workspace.onLayoutReady(() => {
                this.layoutReadyTimer = window.setTimeout(() => __awaiter(this, void 0, void 0, function* () {
                    var _a;
                    this.pruneDb();
                    this.lastSavedDb = yield this.readDb();
                    const activeFile = this.app.workspace.getActiveFile();
                    const leaf = this.app.workspace.getMostRecentLeaf();
                    //@ts-ignore no-official-API
                    const leafId = leaf ? leaf.id : '';
                    //@ts-ignore no-official-API
                    const leafFile = leaf ? (_a = leaf.getViewState().state) === null || _a === void 0 ? void 0 : _a.file : '';
                    const guardKey = leafId + ':' + leafFile;
                    // Do not pre-mark other reloaded tabs as alreadyShown so they restore on first focus.
                    this.startupPending = false;
                    if (activeFile && this.lastRestoredLeafFile !== guardKey) {
                        yield this.restoreEphemeralState();
                    }
                    this.scheduleStateCheck();
                }), LAYOUT_READY_RESTORE_DELAY);
            });""",
    ),
    (
        "atomic flush in onunload without re-reading DOM",
        """    onunload() {
        this.unloaded = true;
        window.clearTimeout(this.layoutChangeTimer);
        window.clearTimeout(this.layoutReadyTimer);
        window.clearTimeout(this.stateCheckTimer);
    }""",
        """    onunload() {
        window.clearTimeout(this.diskFlushTimer);
        this.diskFlushTimer = 0;
        this.flushStateForUnload();
        this.unloaded = true;
        window.clearTimeout(this.layoutChangeTimer);
        window.clearTimeout(this.layoutReadyTimer);
        window.clearTimeout(this.stateCheckTimer);
    }""",
    ),
    (
        "add flushStateForUnload & scheduleDiskFlush",
        """    flushState() {
        this.flushStateCheck();
        this.writeDb(this.db);
    }""",
        """    flushState() {
        this.flushStateCheck();
        this.writeDb(this.db);
    }
    flushStateForUnload() {
        try {
            if (this.db && typeof this.db === 'object' && Object.keys(this.db).length > 0) {
                this.writeDbSync(this.db);
            }
        }
        catch (_e) { }
    }
    scheduleDiskFlush() {
        if (this.unloaded || this.diskFlushTimer)
            return;
        this.diskFlushTimer = window.setTimeout(() => {
            this.diskFlushTimer = 0;
            if (!this.unloaded) {
                this.writeDb(this.db);
            }
        }, 800);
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
        "anti-zero-overwrite guard and debounced disk flush in saveEphemeralState",
        """                this.db[fileName] = Object.assign(Object.assign({}, st), { lastModified: Date.now() });
            }
        });
    }""",
        """                const prev = this.db[fileName];
                const hadDeepPrev = prev && ((typeof prev.scroll === 'number' && prev.scroll > 5) || (prev.cursor && prev.cursor.from && prev.cursor.from.line > 5));
                const isZeroNow = (st.scroll === 0 || st.scroll === undefined) && (!st.cursor || (st.cursor.from.line === 0 && st.cursor.from.ch === 0));
                const recentUserInput = this.lastUserInteractionAt && (Date.now() - this.lastUserInteractionAt < 1500);
                if (hadDeepPrev && isZeroNow && !recentUserInput) {
                    return;
                }
                this.db[fileName] = Object.assign(Object.assign({}, st), { lastModified: Date.now() });
                this.scheduleDiskFlush();
            }
        });
    }""",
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
        "suppress auto-save during restore delay and scope .is-flashing check (saved state branch)",
        """                    if (st) {
                        //waiting for load note
                        yield this.delay(this.settings.delayAfterFileOpening);
                        // Don't scroll when a link scrolls and highlights text
                        // i.e. if file is open by links like [link](note.md#header) and wikilinks
                        // See #10, #32, #46, #51
                        let containsFlashingSpan = this.app.workspace.containerEl.querySelector('.is-flashing');
                        if (!containsFlashingSpan && !openedFromSearch) {
                            yield this.delay(10);
                            // The delay can outlive the note:""",
        """                    if (st) {
                        this.suppressSaveUntil = Date.now() + this.settings.delayAfterFileOpening + 1600;
                        //waiting for load note
                        yield this.delay(this.settings.delayAfterFileOpening);
                        let containsFlashingSpan = (activeView === null || activeView === void 0 ? void 0 : activeView.containerEl.querySelector('.is-flashing')) || null;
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
        "atomic readDb with .bak fallback & atomic writeDb/writeDbSync",
        """    readDb() {
        return __awaiter(this, void 0, void 0, function* () {
            let db = {};
            if (yield this.app.vault.adapter.exists(this.settings.dbFileName)) {
                let data = yield this.app.vault.adapter.read(this.settings.dbFileName);
                db = JSON.parse(data);
                const now = Date.now();
                for (const key of Object.keys(db)) {
                    if (db[key].lastModified === undefined) {
                        db[key].lastModified = now;
                    }
                }
            }
            return db;
        });
    }
    writeDb(db) {
        return __awaiter(this, void 0, void 0, function* () {
            //create folder for db file if not exist
            let newParentFolder = this.settings.dbFileName.substring(0, this.settings.dbFileName.lastIndexOf("/"));
            if (!(yield this.app.vault.adapter.exists(newParentFolder)))
                this.app.vault.adapter.mkdir(newParentFolder);
            if (JSON.stringify(this.db) !== JSON.stringify(this.lastSavedDb)) {
                this.app.vault.adapter.write(this.settings.dbFileName, JSON.stringify(db));
                this.lastSavedDb = JSON.parse(JSON.stringify(db));
            }
        });
    }""",
        """    resolveDiskDbPath(relPath) {
        try {
            const adapter = this.app.vault.adapter;
            if (adapter && typeof adapter.getBasePath === 'function') {
                const pathMod = require('path');
                return pathMod.join(adapter.getBasePath(), relPath);
            }
        }
        catch (_e) { }
        return null;
    }
    readDb() {
        return __awaiter(this, void 0, void 0, function* () {
            let db = {};
            const candidates = [this.settings.dbFileName, this.settings.dbFileName + '.bak'];
            for (const candidate of candidates) {
                try {
                    if (yield this.app.vault.adapter.exists(candidate)) {
                        let data = yield this.app.vault.adapter.read(candidate);
                        if (data && data.trim()) {
                            const parsed = JSON.parse(data);
                            if (parsed && typeof parsed === 'object') {
                                db = parsed;
                                break;
                            }
                        }
                    }
                }
                catch (_e) { }
            }
            const now = Date.now();
            for (const key of Object.keys(db)) {
                if (db[key] && db[key].lastModified === undefined) {
                    db[key].lastModified = now;
                }
            }
            return db;
        });
    }
    writeDbSync(db) {
        const serialized = JSON.stringify(db);
        if (serialized === JSON.stringify(this.lastSavedDb)) {
            return true;
        }
        const fullPath = this.resolveDiskDbPath(this.settings.dbFileName);
        if (!fullPath) {
            return false;
        }
        try {
            const fs = require('fs');
            const pathMod = require('path');
            const dir = pathMod.dirname(fullPath);
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
            }
            const tmpPath = fullPath + '.tmp.' + process.pid;
            fs.writeFileSync(tmpPath, serialized, 'utf8');
            fs.renameSync(tmpPath, fullPath);
            if (db && Object.keys(db).length > 0) {
                const bakTmp = fullPath + '.bak.tmp.' + process.pid;
                fs.writeFileSync(bakTmp, serialized, 'utf8');
                fs.renameSync(bakTmp, fullPath + '.bak');
            }
            this.lastSavedDb = JSON.parse(serialized);
            return true;
        }
        catch (_e) {
            return false;
        }
    }
    writeDb(db) {
        return __awaiter(this, void 0, void 0, function* () {
            if (this.writeDbSync(db)) {
                return;
            }
            let newParentFolder = this.settings.dbFileName.substring(0, this.settings.dbFileName.lastIndexOf("/"));
            if (!(yield this.app.vault.adapter.exists(newParentFolder)))
                yield this.app.vault.adapter.mkdir(newParentFolder);
            const serialized = JSON.stringify(db);
            if (serialized !== JSON.stringify(this.lastSavedDb)) {
                yield this.app.vault.adapter.write(this.settings.dbFileName, serialized);
                this.lastSavedDb = JSON.parse(serialized);
            }
        });
    }""",
    ),
    (
        "robust scroll-first setEphemeralState with CM6 fallback & settle passes",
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
        """    findTargetMarkdownView(fileName) {
        const active = this.app.workspace.getActiveViewOfType(obsidian.MarkdownView);
        if (active && (!fileName || (active.file && active.file.path === fileName))) {
            return active;
        }
        if (fileName) {
            const leaves = this.app.workspace.getLeavesOfType('markdown');
            for (const leaf of leaves) {
                const v = leaf.view;
                if (v instanceof obsidian.MarkdownView && v.file && v.file.path === fileName) {
                    return v;
                }
            }
        }
        return active || null;
    }
    setEphemeralState(state) {
        const activeFile = this.app.workspace.getActiveFile();
        const targetFile = activeFile ? activeFile.path : '';
        const view = this.findTargetMarkdownView(targetFile);
        const applyScrollRobust = () => {
            const v = this.findTargetMarkdownView(targetFile);
            if (!v || (targetFile && (!v.file || v.file.path !== targetFile)))
                return;
            if (state.scroll === undefined || isNaN(state.scroll))
                return;
            const desired = Number(state.scroll);
            const mode = v.getMode ? v.getMode() : 'unknown';
            try {
                if (v.currentMode && typeof v.currentMode.applyScroll === 'function') {
                    v.currentMode.applyScroll(desired);
                }
                else {
                    v.setEphemeralState({ scroll: desired });
                }
            }
            catch (_e) {
                try { v.setEphemeralState({ scroll: desired }); } catch (_e2) { }
            }
            let afterScroll = null;
            try {
                if (v.currentMode && typeof v.currentMode.getScroll === 'function') {
                    afterScroll = Number(v.currentMode.getScroll());
                }
            }
            catch (_e) { }
            if (mode !== 'preview' && v.editor && desired > 5 && (afterScroll === null || isNaN(afterScroll) || Math.abs(afterScroll - desired) > 10)) {
                try {
                    const maxLine = Math.max(0, v.editor.lineCount() - 1);
                    const targetLine = Math.min(Math.max(0, Math.floor(desired)), maxLine);
                    const pos = { line: targetLine, ch: 0 };
                    v.editor.scrollIntoView({ from: pos, to: pos }, true);
                    if (v.currentMode && typeof v.currentMode.applyScroll === 'function') {
                        v.currentMode.applyScroll(desired);
                    }
                }
                catch (_e) { }
            }
        };
        if (state.cursor) {
            const editor = view && view.editor ? view.editor : this.getEditor();
            if (editor) {
                const maxLine = Math.max(0, editor.lineCount() - 1);
                const clamp = (pos) => ({
                    line: Math.min(Math.max(0, pos.line), maxLine),
                    ch: Math.max(0, pos.ch)
                });
                try {
                    editor.setSelection(clamp(state.cursor.from), clamp(state.cursor.to));
                }
                catch (_e) { }
            }
        }
        const hasScroll = state.scroll !== undefined && !isNaN(state.scroll);
        if (view && hasScroll) {
            applyScrollRobust();
            let userInteracted = false;
            this.suppressSaveUntil = Date.now() + 1600;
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
            for (const ms of [180, 420, 800, 1400]) {
                window.setTimeout(() => {
                    if (!this.unloaded && !userInteracted && this.isStillActive(targetFile)) {
                        applyScrollRobust();
                    }
                }, ms);
            }
            if (state.cursor && Math.abs(state.cursor.from.line - state.scroll) <= 15 && view.editor) {
                try {
                    const maxLine = Math.max(0, view.editor.lineCount() - 1);
                    const fromLine = Math.min(Math.max(0, state.cursor.from.line), maxLine);
                    const toLine = Math.min(Math.max(0, state.cursor.to.line), maxLine);
                    view.editor.scrollIntoView({
                        from: { line: fromLine, ch: Math.max(0, state.cursor.from.ch) },
                        to: { line: toLine, ch: Math.max(0, state.cursor.to.ch) }
                    }, true);
                }
                catch (_e) { }
            }
        }
        else if (state.cursor) {
            const editor = view && view.editor ? view.editor : this.getEditor();
            if (editor) {
                editor.scrollIntoView({ from: state.cursor.from, to: state.cursor.to }, true);
            }
        }
    }""",
    ),
]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--reapply", action="store_true")
    args = parser.parse_args()
    if not (args.check or args.dry_run or args.apply or args.reapply):
        parser.error("Specify --check, --dry-run, --apply, or --reapply")

    if args.reapply:
        if not BACKUP.exists():
            print(f"[ERROR] Backup {BACKUP} not found.", file=sys.stderr)
            return 1
        shutil.copy2(BACKUP, TARGET)
        print(f"[RESTORED] Restored {TARGET.name} from {BACKUP.name}")

    text = TARGET.read_text(encoding="utf-8")
    if MARKER in text:
        print("[SKIP] Already patched with RCP_CUSTOM_FIX_PATCH_V4.")
        return 0

    new_text = text
    for name, old, new in PATCHES:
        cnt = new_text.count(old)
        if cnt != 1:
            print(f"[ERROR] Anchor '{name}' matched {cnt} times (expected 1).", file=sys.stderr)
            return 1
        new_text = new_text.replace(old, new, 1)

    if args.check:
        print("[PENDING] RCP_CUSTOM_FIX_PATCH_V4 not yet applied.")
        return 1

    if args.dry_run:
        print(f"[DRY-RUN OK] All {len(PATCHES)} anchors matched cleanly. Size: {len(text):,} -> {len(new_text):,} chars ({len(new_text)-len(text):+,})")
        return 0

    if not BACKUP.exists():
        BACKUP.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(TARGET, BACKUP)
        print(f"[BACKUP] Saved {BACKUP}")

    TARGET.write_text(new_text, encoding="utf-8")
    print(f"[APPLIED] Patched {TARGET.name}. Size: {len(text):,} -> {len(new_text):,} chars ({len(new_text)-len(text):+,})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
