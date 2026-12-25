import os
#!/usr/bin/env python3
"""
Idempotent patch for Obsidian XU Quiet Outline (xu-quiet-outline v2.2.4+):
v3: Fixes outline position jumping / race conditions when switching between
    Markdown notes and PDF tabs, and adds sub-page (`XYZ`) vertical position
    precision for multi-item PDF pages.

Supports BOTH:
  1. `pdf` (Obsidian core PDF view) -> `PdfNav`
  2. `mobile-ink-annotation-view` (`mobile-ink-annotation-pro` PDF view) -> `MobileInkNav`

Usage:
    python3 "scripts/patch_quiet_outline_pdf.py" --check
    python3 "scripts/patch_quiet_outline_pdf.py" --apply
    python3 "scripts/patch_quiet_outline_pdf.py" --reapply
"""

import argparse
import re
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

MAIN_JS = Path(
    os.path.join(os.environ.get("OBSIDIAN_VAULT", "."), ".obsidian/plugins/xu-quiet-outline/main.js")
)
BACKUP_ROOT = Path("/Users/mac/Desktop/口腔笔记 ob/backups/obsidian")
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"

PATCH_START_MARKER = "// src/navigators/pdf.ts (patched by scripts/patch_quiet_outline_pdf.py"
PATCH_END_MARKER = "// END_QOPDF_PATCH"

PDF_NAV_CODE = '''// src/navigators/pdf.ts (patched by scripts/patch_quiet_outline_pdf.py v3)
var _pdfOutlineCache = new WeakMap();
function _clamp01(v) {
  return Math.max(0, Math.min(0.999, v));
}
async function resolvePdfDestPos(pdfDoc, dest, pages) {
  if (!pdfDoc || !dest) return { pageNumber: 0, yRatio: 0, docPos: 0 };
  try {
    let resolved = dest;
    if (typeof dest === "string") {
      resolved = await pdfDoc.getDestination(dest);
    }
    if (Array.isArray(resolved) && resolved.length > 0) {
      const ref = resolved[0];
      let pageNumber = 0;
      if (typeof ref === "number" && Number.isFinite(ref)) {
        pageNumber = Math.max(1, Math.floor(ref) + 1);
      } else if (ref && typeof ref === "object" && typeof pdfDoc.getPageIndex === "function") {
        const idx = await pdfDoc.getPageIndex(ref);
        pageNumber = Number.isFinite(idx) ? idx + 1 : 0;
      }
      if (pageNumber <= 0) return { pageNumber: 0, yRatio: 0, docPos: 0 };
      let yRatio = 0;
      const mode = resolved[1]?.name ?? resolved[1];
      const pdfY = resolved[3];
      if ((mode === "XYZ" || mode === "FitH" || mode === "FitBH") && typeof pdfY === "number" && Number.isFinite(pdfY)) {
        let pageH = 841.89;
        const pInfo = Array.isArray(pages) ? pages[pageNumber - 1] : null;
        if (pInfo?.viewport?.viewBox?.[3]) {
          pageH = pInfo.viewport.viewBox[3];
        } else if (pInfo?.viewport?.height && pInfo?.viewport?.scale) {
          pageH = pInfo.viewport.height / pInfo.viewport.scale;
        }
        if (pageH > 0) {
          yRatio = _clamp01(1 - pdfY / pageH);
        }
      }
      return { pageNumber, yRatio, docPos: pageNumber + yRatio };
    }
  } catch {
  }
  return { pageNumber: 0, yRatio: 0, docPos: 0 };
}
function _extractYRatioFromDest(resolved, pageNumber, pages) {
  if (!Array.isArray(resolved) || resolved.length < 4 || pageNumber <= 0) return 0;
  const mode = resolved[1]?.name ?? resolved[1];
  const pdfY = resolved[3];
  if ((mode !== "XYZ" && mode !== "FitH" && mode !== "FitBH") || typeof pdfY !== "number" || !Number.isFinite(pdfY)) {
    return 0;
  }
  let pageH = 841.89;
  const pInfo = Array.isArray(pages) ? pages[pageNumber - 1] : null;
  if (pInfo?.viewport?.viewBox?.[3]) {
    pageH = pInfo.viewport.viewBox[3];
  } else if (pInfo?.viewport?.height && pInfo?.viewport?.scale) {
    pageH = pInfo.viewport.height / pInfo.viewport.scale;
  }
  return pageH > 0 ? _clamp01(1 - pdfY / pageH) : 0;
}
function flattenPdfOutline(raw) {
  const flat = [];
  const walk = (nodes, level) => {
    for (const node of nodes) {
      if (!node) continue;
      const title = String(node.title ?? "").replace(/[\\s\\r\\n]+/g, " ").trim();
      if (title) {
        flat.push({
          title,
          level: Math.max(1, Math.min(6, level)),
          dest: node.dest ?? null
        });
      }
      if (Array.isArray(node.items) && node.items.length > 0) {
        walk(node.items, level + 1);
      }
    }
  };
  walk(raw, 1);
  return flat;
}
var PdfNav = class extends Nav {
  _disposed = false;
  _readyForSync = false;
  _boundBus = null;
  getId() {
    return "pdf";
  }
  getPath() {
    return this.view?.file?.path ?? "";
  }
  handlesFile(file) {
    return this.view?.file === file;
  }
  getPdfApp() {
    return this.view?.viewer?.child?.pdfViewer ?? null;
  }
  async waitForPdfReady(maxMs = 6e3) {
    const deadline = Date.now() + maxMs;
    while (!this._disposed && Date.now() < deadline) {
      const pdfApp = this.getPdfApp();
      if (pdfApp) {
        if (pdfApp.pdfDocument) return pdfApp;
        if (pdfApp.pdfLoadingTask?.promise) {
          try {
            await pdfApp.pdfLoadingTask.promise;
          } catch {
            return null;
          }
          if (this._disposed) return null;
          if (pdfApp.pdfDocument) return pdfApp;
        }
      }
      await sleep(80);
    }
    return this._disposed ? null : this.getPdfApp();
  }
  bindPdfEvents(pdfApp) {
    const bus = pdfApp?.eventBus;
    if (!bus || this._boundBus === bus) return;
    this._boundBus = bus;
    const onPageChanging = (evt) => {
      if (this._disposed || !this._readyForSync || this.plugin.navigator !== this) return;
      if (!this.plugin.allow_scroll) return;
      if (!this.plugin.jumping) {
        this.plugin.jumping = true;
        return;
      }
      const pageNum = evt?.pageNumber ?? pdfApp?.pdfViewer?.currentPageNumber ?? 0;
      this.syncPage(pageNum);
    };
    const onLoaded = () => {
      if (this._disposed || this.plugin.navigator !== this) return;
      if (store.headers.length === 0) {
        const doc = pdfApp?.pdfDocument;
        if (doc) _pdfOutlineCache.delete(doc);
        void this.plugin.reinitHeaders();
      }
    };
    const onFn = typeof bus.on === "function" ? "on" : typeof bus._on === "function" ? "_on" : null;
    const offFn = typeof bus.off === "function" ? "off" : typeof bus._off === "function" ? "_off" : null;
    if (!onFn) return;
    bus[onFn]("pagechanging", onPageChanging);
    bus[onFn]("pagesloaded", onLoaded);
    bus[onFn]("documentloaded", onLoaded);
    bus[onFn]("outlineloaded", onLoaded);
    this.register(() => {
      if (offFn) {
        bus[offFn]("pagechanging", onPageChanging);
        bus[offFn]("pagesloaded", onLoaded);
        bus[offFn]("documentloaded", onLoaded);
        bus[offFn]("outlineloaded", onLoaded);
      }
      if (this._boundBus === bus) this._boundBus = null;
    });
  }
  syncPage(pageNum) {
    if (this._disposed || !this._readyForSync || this.plugin.navigator !== this) return;
    const headers = store.headers;
    if (!pageNum || !Array.isArray(headers) || headers.length === 0) return;
    let found = -1;
    for (let i = headers.length - 1; i >= 0; i--) {
      const p = headers[i]?.pageNumber || headers[i]?.line || 0;
      if (p > 0 && p <= pageNum) {
        found = i;
        break;
      }
    }
    if (found >= 0) {
      this.plugin.notifyOutlinePosition(found);
    }
  }
  async getHeaders() {
    const pdfApp = await this.waitForPdfReady();
    if (this._disposed || !pdfApp?.pdfDocument) return [];
    const pdfDoc = pdfApp.pdfDocument;
    if (_pdfOutlineCache.has(pdfDoc)) {
      return _pdfOutlineCache.get(pdfDoc);
    }
    let raw = null;
    try {
      raw = pdfApp.pdfOutlineViewer?.outline;
      if (!Array.isArray(raw) && typeof pdfDoc.getOutline === "function") {
        raw = await pdfDoc.getOutline();
      }
    } catch {
      raw = null;
    }
    if (this._disposed) return [];
    if (!Array.isArray(raw) || raw.length === 0) {
      _pdfOutlineCache.set(pdfDoc, []);
      return [];
    }
    const flat = flattenPdfOutline(raw);
    const positions = await Promise.all(
      flat.map((item) => resolvePdfDestPos(pdfDoc, item.dest, null))
    );
    if (this._disposed) return [];
    const headers = flat.map((item, i) => ({
      title: item.title,
      level: item.level,
      line: positions[i].pageNumber || 1,
      pageNumber: positions[i].pageNumber || 0,
      yRatio: positions[i].yRatio || 0,
      docPos: positions[i].docPos || 0,
      dest: item.dest
    }));
    _pdfOutlineCache.set(pdfDoc, headers);
    return headers;
  }
  onAfterLeafChange() {
    if (this._disposed || this.plugin.navigator !== this) return;
    this._readyForSync = true;
    const pdfApp = this.getPdfApp();
    if (!pdfApp) return;
    this.bindPdfEvents(pdfApp);
    window.requestAnimationFrame(() => {
      if (this._disposed || !this._readyForSync || this.plugin.navigator !== this) return;
      const curPage = pdfApp?.pdfViewer?.currentPageNumber ?? 0;
      if (curPage > 0) this.syncPage(curPage);
    });
  }
  async updateHeaders() {
    const headers = await this.getHeaders();
    store.modifyKeys = calcModifies(store.headers, headers);
    store.headers = headers;
  }
  async jump(index) {
    const header = store.headers[index];
    if (!header) return;
    const pdfApp = this.getPdfApp();
    void this.plugin.startJumping();
    this.plugin.notifyOutlinePosition(index);
    this.view.app.workspace.setActiveLeaf(this.view.leaf, { focus: true });
    if (!pdfApp) return;
    try {
      if (header.dest && typeof pdfApp.pdfLinkService?.goToDestination === "function") {
        await pdfApp.pdfLinkService.goToDestination(header.dest);
        return;
      }
    } catch {
    }
    const p = header.pageNumber || header.line || 0;
    if (p > 0) {
      if (typeof pdfApp.pdfLinkService?.goToPage === "function") {
        pdfApp.pdfLinkService.goToPage(p);
      } else if (pdfApp.pdfViewer) {
        pdfApp.pdfViewer.currentPageNumber = p;
      }
    }
  }
  toBottom() {
    const pdfApp = this.getPdfApp();
    const count = pdfApp?.pdfViewer?.pagesCount ?? 0;
    if (count > 0) {
      if (typeof pdfApp.pdfLinkService?.goToPage === "function") {
        pdfApp.pdfLinkService.goToPage(count);
      } else if (pdfApp.pdfViewer) {
        pdfApp.pdfViewer.currentPageNumber = count;
      }
    }
  }
  async onunload() {
    this._disposed = true;
    this._readyForSync = false;
  }
};

var MobileInkNav = class extends Nav {
  _disposed = false;
  _readyForSync = false;
  _scrollBound = false;
  getId() {
    return "mobile-ink-annotation-view";
  }
  getPath() {
    return this.view?.file?.path ?? this.view?.sourcePath ?? "";
  }
  handlesFile(file) {
    return this.view?.file === file;
  }
  isPdfTarget() {
    const ext = String(this.view?.file?.extension ?? "").toLowerCase();
    const src = String(this.view?.sourcePath ?? "").toLowerCase();
    return ext === "pdf" || src.endsWith(".pdf") || Boolean(this.view?.pdfBackgroundDocument);
  }
  async waitForPdfReady(maxMs = 6e3) {
    if (!this.isPdfTarget()) return null;
    const deadline = Date.now() + maxMs;
    while (!this._disposed && Date.now() < deadline) {
      if (this.view?.pdfBackgroundDocument) return this.view.pdfBackgroundDocument;
      await sleep(80);
    }
    return this._disposed ? null : this.view?.pdfBackgroundDocument ?? null;
  }
  getCurrentDocPos() {
    if (!this.view?.containerEl?.offsetParent) return 0;
    if (this.view?.pdfPositionRestorePending) return 0;
    const pages = this.view?.pdfBackgroundPages;
    const scroller = this.view?.scrollEl;
    if (Array.isArray(pages) && scroller) {
      const sRect = scroller.getBoundingClientRect();
      if (sRect.height > 0) {
        const anchorY = sRect.top + Math.min(110, sRect.height * 0.2);
        let lastAbove = 0;
        for (const p of pages) {
          if (!p?.pageEl) continue;
          const r = p.pageEl.getBoundingClientRect();
          if (r.height <= 0) continue;
          const pNum = p.pageNumber || 0;
          if (pNum <= 0) continue;
          if (r.top <= anchorY && r.bottom >= anchorY) {
            return pNum + _clamp01((anchorY - r.top) / r.height);
          }
          if (r.bottom < anchorY) {
            lastAbove = pNum + 0.999;
          } else if (r.top > anchorY) {
            if (lastAbove > 0) return lastAbove;
            return pNum;
          }
        }
        if (lastAbove > 0) return lastAbove;
      }
    }
    const navPage = Number(this.view?.pdfPageNavigator?.currentPageNumber ?? 0);
    return navPage > 0 && Number.isFinite(navPage) ? navPage + 0.01 : 0;
  }
  syncCurrentPos() {
    if (this._disposed || !this._readyForSync || this.plugin.navigator !== this) return;
    if (!this.view?.containerEl?.offsetParent || this.view?.pdfPositionRestorePending) return;
    const headers = store.headers;
    if (!Array.isArray(headers) || headers.length === 0) return;
    const curPos = this.getCurrentDocPos();
    if (curPos <= 0) return;
    let found = -1;
    for (let i = headers.length - 1; i >= 0; i--) {
      const dp = headers[i]?.docPos || headers[i]?.pageNumber || headers[i]?.line || 0;
      if (dp > 0 && dp <= curPos + 0.03) {
        found = i;
        break;
      }
    }
    if (found < 0) found = 0;
    this.plugin.notifyOutlinePosition(found);
  }
  bindScrollSync() {
    if (this._scrollBound) return;
    const scroller = this.view?.scrollEl;
    if (!scroller) return;
    this._scrollBound = true;
    const onScroll = (0, import_obsidian3.debounce)(() => {
      if (this._disposed || !this._readyForSync || this.plugin.navigator !== this) return;
      if (!this.view?.containerEl?.offsetParent || this.view?.pdfPositionRestorePending) return;
      if (!this.plugin.allow_scroll) return;
      if (!this.plugin.jumping) {
        this.plugin.jumping = true;
        return;
      }
      this.syncCurrentPos();
    }, 120, false);
    this.registerDomEvent(scroller, "scroll", onScroll, { passive: true });
  }
  async getHeaders() {
    if (!this.isPdfTarget()) {
      const file = this.view?.file;
      if (!file) return [];
      const cache = this.plugin.app.metadataCache.getFileCache(file);
      const headings = structuredClone(cache?.headings) || [];
      return headings.map((h) => ({
        title: h.heading,
        level: h.level,
        line: h.position.start.line,
        position: h.position
      }));
    }
    const pdfDoc = await this.waitForPdfReady();
    if (this._disposed || !pdfDoc) return [];
    if (_pdfOutlineCache.has(pdfDoc)) {
      return _pdfOutlineCache.get(pdfDoc);
    }
    let raw = null;
    try {
      if (typeof this.view?.getPdfOutline === "function") {
        raw = await this.view.getPdfOutline();
      }
      if (!Array.isArray(raw) && typeof pdfDoc.getOutline === "function") {
        raw = await pdfDoc.getOutline();
      }
    } catch {
      raw = null;
    }
    if (this._disposed) return [];
    if (!Array.isArray(raw) || raw.length === 0) {
      _pdfOutlineCache.set(pdfDoc, []);
      return [];
    }
    const flat = flattenPdfOutline(raw);
    const pages = this.view?.pdfBackgroundPages;
    const positions = await Promise.all(flat.map(async (item) => {
      if (item.dest && typeof this.view?.resolvePdfOutlinePage === "function") {
        try {
          const p = await this.view.resolvePdfOutlinePage(item.dest);
          if (typeof p === "number" && p > 0) {
            const yr = _extractYRatioFromDest(item.dest, p, pages);
            return { pageNumber: p, yRatio: yr, docPos: p + yr };
          }
        } catch {
        }
      }
      return resolvePdfDestPos(pdfDoc, item.dest, pages);
    }));
    if (this._disposed) return [];
    const headers = flat.map((item, i) => ({
      title: item.title,
      level: item.level,
      line: positions[i].pageNumber || 1,
      pageNumber: positions[i].pageNumber || 0,
      yRatio: positions[i].yRatio || 0,
      docPos: positions[i].docPos || 0,
      dest: item.dest
    }));
    _pdfOutlineCache.set(pdfDoc, headers);
    return headers;
  }
  onAfterLeafChange() {
    if (this._disposed || this.plugin.navigator !== this) return;
    if (!this.isPdfTarget()) return;
    this._readyForSync = true;
    this.bindScrollSync();
    window.requestAnimationFrame(() => {
      if (this._disposed || !this._readyForSync || this.plugin.navigator !== this) return;
      this.syncCurrentPos();
    });
    window.setTimeout(() => {
      if (this._disposed || !this._readyForSync || this.plugin.navigator !== this) return;
      this.syncCurrentPos();
    }, 240);
  }
  async updateHeaders() {
    const headers = await this.getHeaders();
    store.modifyKeys = calcModifies(store.headers, headers);
    store.headers = headers;
  }
  async jump(index) {
    const header = store.headers[index];
    if (!header) return;
    void this.plugin.startJumping();
    this.plugin.notifyOutlinePosition(index);
    this.view.app.workspace.setActiveLeaf(this.view.leaf, { focus: true });
    const p = header.pageNumber || header.line || 0;
    const yRatio = Number(header.yRatio || 0);
    if (p > 0 && typeof this.view?.goToPdfPage === "function") {
      try {
        this.view.goToPdfPage(p);
      } catch {
      }
      if (yRatio > 0.02) {
        window.requestAnimationFrame(() => {
          if (this._disposed || this.plugin.navigator !== this) return;
          const scroller = this.view?.scrollEl;
          const pInfo = this.view?.pdfBackgroundPages?.[p - 1];
          if (!scroller || !pInfo?.pageEl) return;
          const sRect = scroller.getBoundingClientRect();
          const pRect = pInfo.pageEl.getBoundingClientRect();
          if (pRect.height <= 0) return;
          const targetTop = scroller.scrollTop + (pRect.top - sRect.top) + Math.max(0, yRatio * pRect.height - 20);
          scroller.scrollTop = Math.max(0, targetTop);
        });
      }
    }
  }
  toBottom() {
    const count = this.view?.pdfBackgroundPages?.length ?? 0;
    if (count > 0 && typeof this.view?.goToPdfPage === "function") {
      this.view.goToPdfPage(count);
    }
  }
  async onload() {
    // Do NOT bind scroll or sync here; wait for onAfterLeafChange() after store.headers is refreshed!
  }
  async onunload() {
    this._disposed = true;
    this._readyForSync = false;
  }
};

// src/navigators/index.ts
var NAVIGATORS = {
  dummy: DummyNav,
  markdown: MarkDownNav,
  pdf: PdfNav,
  "mobile-ink-annotation-view": MobileInkNav
};
// END_QOPDF_PATCH'''

ORIG_NAV_BLOCK = '''// src/navigators/index.ts
var NAVIGATORS = {
  dummy: DummyNav,
  markdown: MarkDownNav
};'''

CANDRAG_OLD = "      canDrag: () => store.dragModify,"
CANDRAG_NEW = '      canDrag: () => store.dragModify && this.plugin.navigator.getId() === "markdown",'

UPDATE_NAV_OLD = '''  async updateNavAndRefresh(type, view) {
    await this.updateNav(type, view);
    const newHeaders = await this.navigator.getHeaders();
    store.headers = newHeaders;
    this.forEachOutlineView((v) => v.onLeafChange());
  }'''

UPDATE_NAV_NEW = '''  async updateNavAndRefresh(type, view) {
    const seq = (this._navSeq = (this._navSeq || 0) + 1);
    await this.updateNav(type, view);
    if (seq !== this._navSeq) return;
    const nav = this.navigator;
    const newHeaders = await nav.getHeaders();
    if (seq !== this._navSeq || this.navigator !== nav) return;
    store.headers = newHeaders;
    this.forEachOutlineView((v) => v.onLeafChange());
    nav.onAfterLeafChange?.();
  }'''


def check_syntax(path: Path) -> bool:
    if not Path(JSC).exists():
        print("WARN: jsc not found, skipping syntax check")
        return True
    cmd = [JSC, "-e", f'checkSyntax({str(path)!r}); print("SYNTAX_OK");']
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0 or "SYNTAX_OK" not in res.stdout:
        print("SYNTAX CHECK FAILED:")
        print(res.stdout)
        print(res.stderr)
        return False
    print("JS syntax check: OK")
    return True


def replace_nav_block(text: str):
    if PDF_NAV_CODE in text:
        return text, "already_v3"
    pat_v2 = re.compile(
        re.escape(PATCH_START_MARKER) + r"[\s\S]*?" + re.escape(PATCH_END_MARKER)
    )
    if pat_v2.search(text):
        return pat_v2.sub(lambda _: PDF_NAV_CODE, text, count=1), "upgraded_to_v3"
    pat_v1 = re.compile(
        r"// src/navigators/pdf\.ts \(patched by scripts/patch_quiet_outline_pdf\.py\)[\s\S]*?var NAVIGATORS = \{[\s\S]*?\};"
    )
    if pat_v1.search(text):
        return pat_v1.sub(lambda _: PDF_NAV_CODE, text, count=1), "upgraded_v1_to_v3"
    if ORIG_NAV_BLOCK in text:
        return text.replace(ORIG_NAV_BLOCK, PDF_NAV_CODE, 1), "patched_fresh_v3"
    return text, "conflict"


def main():
    ap = argparse.ArgumentParser()
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--check", action="store_true")
    g.add_argument("--apply", action="store_true")
    g.add_argument("--reapply", action="store_true")
    args = ap.parse_args()

    if not MAIN_JS.exists():
        print(f"ERROR: not found: {MAIN_JS}")
        sys.exit(1)

    text = MAIN_JS.read_text(encoding="utf-8")
    nav_ok = PDF_NAV_CODE in text
    candrag_ok = CANDRAG_NEW in text
    upnav_ok = UPDATE_NAV_NEW in text

    if args.check:
        print(f"[{'APPLIED' if nav_ok else 'PENDING'}] PdfNav + MobileInkNav v3 block")
        print(f"[{'APPLIED' if candrag_ok else 'PENDING'}] Disable drag-to-reorder outside markdown mode")
        print(f"[{'APPLIED' if upnav_ok else 'PENDING'}] updateNavAndRefresh race guard + onAfterLeafChange")
        if nav_ok and candrag_ok and upnav_ok:
            print("CHECK RESULT: all PDF v3 patch hunks already applied.")
            sys.exit(0)
        print("CHECK RESULT: pending updates.")
        sys.exit(1)

    updated, status = replace_nav_block(text)
    if status == "conflict":
        print("CONFLICT: could not locate NAVIGATORS or previous PdfNav block!")
        sys.exit(2)
    print(f"NAV block status: {status}")

    if CANDRAG_NEW not in updated:
        if CANDRAG_OLD not in updated:
            print("CONFLICT: could not locate canDrag anchor!")
            sys.exit(2)
        assert updated.count(CANDRAG_OLD) == 1, "canDrag anchor matched != 1 times"
        updated = updated.replace(CANDRAG_OLD, CANDRAG_NEW, 1)

    if UPDATE_NAV_NEW not in updated:
        if UPDATE_NAV_OLD not in updated:
            print("CONFLICT: could not locate updateNavAndRefresh anchor!")
            sys.exit(2)
        assert updated.count(UPDATE_NAV_OLD) == 1, "updateNavAndRefresh anchor matched != 1 times"
        updated = updated.replace(UPDATE_NAV_OLD, UPDATE_NAV_NEW, 1)

    if updated == text and not args.reapply:
        print("Already up-to-date; running syntax check only.")
        sys.exit(0 if check_syntax(MAIN_JS) else 3)

    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    bak = BACKUP_ROOT / ts / "xu-quiet-outline/main.js"
    bak.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(MAIN_JS, bak)
    print(f"Backup saved: {bak}")

    MAIN_JS.write_text(updated, encoding="utf-8")
    print(f"Patched: {MAIN_JS}")
    if not check_syntax(MAIN_JS):
        shutil.copy2(bak, MAIN_JS)
        print("Restored backup due to syntax error!")
        sys.exit(3)


if __name__ == "__main__":
    main()
