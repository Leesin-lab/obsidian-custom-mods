import os
#!/usr/bin/env python3
"""
Idempotent patch for fakelink main.js:
  1. Left ribbon icon (`repeat-1`) via `syncOnlyLinkOnceRibbon()` toggling `onlyLinkOnce` with Notice toast.
  2. Command `toggle-only-link-once` ("fakelink：切换仅链接一次").
  3. Keep ribbon icon state synced on `onload()` and `updateSettings()`.

Usage:
  python3 patch_fakelink_ribbon.py --dry-run
  python3 patch_fakelink_ribbon.py --apply
"""
import argparse
import sys
from pathlib import Path

TARGET = Path(os.path.join(os.environ.get("OBSIDIAN_VAULT", "."), ".obsidian/plugins/fakelink/main.js"))
MARKER = "/* FAKELINK_ONLY_LINK_ONCE_RIBBON_V1 */"

PATCHES = [
    # 1. Call syncOnlyLinkOnceRibbon() in onload() right after registerCommands()
    (
        'onload registerCommands',
        '''    this.registerContextMenus();
    this.registerCommands();
  }''',
        '''    this.registerContextMenus();
    this.registerCommands();
    this.syncOnlyLinkOnceRibbon();
  }''',
    ),
    # 2. Add syncOnlyLinkOnceRibbon() method and toggle-only-link-once command
    (
        'registerCommands toggle-virtual-linker',
        '''  registerCommands() {
    this.addCommand({
      id: "toggle-virtual-linker",
      name: t("Toggle virtual linker"),
      callback: () => {
        void this.updateSettings({ linkerActivated: !this.settings.linkerActivated });
        this.updateManager.update();
      }
    });''',
        MARKER + '''
  syncOnlyLinkOnceRibbon() {
    if (!this.onlyLinkOnceRibbonEl) {
      this.onlyLinkOnceRibbonEl = this.addRibbonIcon("repeat-1", "", () => {
        const next = !this.settings.onlyLinkOnce;
        void this.updateSettings({ onlyLinkOnce: next });
        new import_obsidian15.Notice(next ? "FakeLink\\uFF1A\\u5DF2\\u5F00\\u542F\\u300C\\u4EC5\\u94FE\\u63A5\\u4E00\\u6B21\\u300D" : "FakeLink\\uFF1A\\u5DF2\\u5173\\u95ED\\u300C\\u4EC5\\u94FE\\u63A5\\u4E00\\u6B21\\u300D");
      });
    }
    const active = !!this.settings.onlyLinkOnce;
    this.onlyLinkOnceRibbonEl.setAttribute("aria-label", active ? "FakeLink\\uFF1A\\u4EC5\\u94FE\\u63A5\\u4E00\\u6B21\\uFF08\\u5DF2\\u5F00\\u542F\\uFF0C\\u70B9\\u51FB\\u5173\\u95ED\\uFF09" : "FakeLink\\uFF1A\\u4EC5\\u94FE\\u63A5\\u4E00\\u6B21\\uFF08\\u5DF2\\u5173\\u95ED\\uFF0C\\u70B9\\u51FB\\u5F00\\u542F\\uFF09");
    this.onlyLinkOnceRibbonEl.classList.toggle("is-active", active);
    this.onlyLinkOnceRibbonEl.style.color = active ? "var(--interactive-accent)" : "";
  }
  registerCommands() {
    this.addCommand({
      id: "toggle-virtual-linker",
      name: t("Toggle virtual linker"),
      callback: () => {
        void this.updateSettings({ linkerActivated: !this.settings.linkerActivated });
        this.updateManager.update();
      }
    });
    this.addCommand({
      id: "toggle-only-link-once",
      name: "fakelink\\uFF1A\\u5207\\u6362\\u4EC5\\u94FE\\u63A5\\u4E00\\u6B21",
      callback: () => {
        const next = !this.settings.onlyLinkOnce;
        void this.updateSettings({ onlyLinkOnce: next });
        new import_obsidian15.Notice(next ? "FakeLink\\uFF1A\\u5DF2\\u5F00\\u542F\\u300C\\u4EC5\\u94FE\\u63A5\\u4E00\\u6B21\\u300D" : "FakeLink\\uFF1A\\u5DF2\\u5173\\u95ED\\u300C\\u4EC5\\u94FE\\u63A5\\u4E00\\u6B21\\u300D");
      }
    });''',
    ),
    # 3. Sync ribbon inside updateSettings()
    (
        'updateSettings sync ribbon',
        '''    if (!this.settings.linkerActivated) {
      this.cleanupVirtualLinks();
    }
    this.schedulePreviewRerender();
  }''',
        '''    if (!this.settings.linkerActivated) {
      this.cleanupVirtualLinks();
    }
    this.syncOnlyLinkOnceRibbon();
    this.schedulePreviewRerender();
  }''',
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
        print("[SKIP] Already patched with FAKELINK_ONLY_LINK_ONCE_RIBBON_V1.")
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

    TARGET.write_text(new_text, encoding="utf-8")
    print(f"[APPLIED] Patched {TARGET.name}. Size: {len(text):,} -> {len(new_text):,} chars ({len(new_text)-len(text):+,})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
