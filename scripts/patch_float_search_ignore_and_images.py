#!/usr/bin/env python3
"""
Idempotent patch for Obsidian Floating Search (float-search v4.4.1+):
1. Respect Obsidian `userIgnoreFilters` (`metadataCache.isUserIgnored`) and
   exclude `source_type: textbook_zero_diff_beautified` / `textbook_toc` notes
   inside Quick Search (CMDK).
2. Allow image files (png/jpg/jpeg/webp/gif/svg/bmp/avif/heic) to appear in
   Quick Search (CMDK) when the user enters a non-empty query, with compact
   inline thumbnails in the result row and native image preview/open support.

Usage:
    python3 "scripts/patch_float_search_ignore_and_images.py" --check
    python3 "scripts/patch_float_search_ignore_and_images.py" --apply
"""

import argparse
import os
import subprocess
import sys
from pathlib import Path

VAULT_DIR = Path(
    os.environ.get("OBSIDIAN_VAULT", "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本")
)
PLUGIN_DIR = VAULT_DIR / ".obsidian" / "plugins" / "float-search"
MAIN_JS = PLUGIN_DIR / "main.js"
STYLES_CSS = PLUGIN_DIR / "styles.css"
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"

PATCH_MARKER = "/* float-search cmdk-thumb patch */"

JS_REPLACEMENTS = [
    (
        "CMDK filter respects userIgnoreFilters, excludes raw textbooks, and includes images on query",
        's=this.app.vault.getFiles().filter(m=>m.extension==="md"||m.extension==="canvas"||m.extension==="pdf");',
        's=this.app.vault.getFiles().filter(m=>{var C,W;let U=m.extension.toLowerCase(),j=U==="md"||U==="canvas"||U==="pdf",X=["png","jpg","jpeg","webp","gif","svg","bmp","avif","heic"].includes(U);if(!j&&!(a&&X))return!1;if((C=this.app.metadataCache)!=null&&C.isUserIgnored&&this.app.metadataCache.isUserIgnored(m.path))return!1;if(U==="md"){let O=(W=this.app.metadataCache?.getFileCache(m)?.frontmatter)==null?void 0:W.source_type;if(O==="textbook_zero_diff_beautified"||O==="textbook_toc")return!1}return!0});',
    ),
    (
        "CMDK renderSuggestion adds compact thumbnail for image files",
        'e.file.extension!=="md"&&t.createDiv("suggestion-aux").createSpan("suggestion-flair").setText(e.file.extension)',
        'if(["png","jpg","jpeg","webp","gif","svg","bmp","avif","heic"].includes(e.file.extension.toLowerCase())){let l=t.createEl("img",{cls:"float-search-cmdk-thumb"});l.src=this.app.vault.getResourcePath(e.file),l.loading="lazy",l.decoding="async",t.prepend(l)}e.file.extension!=="md"&&t.createDiv("suggestion-aux").createSpan("suggestion-flair").setText(e.file.extension)',
    ),
    (
        "CMDK onChooseSuggestion opens image files natively via leaf.openFile",
        'i.setViewState({type:e.file.extension==="pdf"?"pdf":"markdown",state:{file:e.file.path},active:!0}).then(()=>{r&&i.setEphemeralState(r)}).catch(a=>{console.error("Float Search: failed to open quick search result",a)})',
        'if(["png","jpg","jpeg","webp","gif","svg","bmp","avif","heic"].includes(e.file.extension.toLowerCase())){i.openFile(e.file,{active:!0}).catch(a=>{console.error("Float Search: failed to open image from quick search",a)});return}i.setViewState({type:e.file.extension==="pdf"?"pdf":"markdown",state:{file:e.file.path},active:!0}).then(()=>{r&&i.setEphemeralState(r)}).catch(a=>{console.error("Float Search: failed to open quick search result",a)})',
    ),
]

CSS_BLOCK = f"""
{PATCH_MARKER}
.float-search-cmdk-thumb {{
	flex: 0 0 36px;
	width: 36px;
	height: 36px;
	margin-right: 8px;
	border-radius: 4px;
	border: 1px solid var(--background-modifier-border);
	background: var(--background-secondary);
	object-fit: cover;
}}
"""


def check_js_syntax(js_text: str) -> None:
    if Path(JSC).exists():
        tmp = MAIN_JS.with_name(".main.js.syntax_check")
        try:
            tmp.write_text(js_text, encoding="utf-8")
            proc = subprocess.run(
                [JSC, "-e", f"new Function(readFile({str(tmp)!r}))"],
                capture_output=True,
                text=True,
                timeout=15,
            )
            if proc.returncode != 0:
                raise RuntimeError(f"JS syntax error:\n{proc.stderr or proc.stdout}")
        finally:
            if tmp.exists():
                tmp.unlink()
    else:
        proc = subprocess.run(
            ["node", "--check", "-"],
            input=js_text,
            capture_output=True,
            text=True,
            timeout=15,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"node --check failed:\n{proc.stderr or proc.stdout}")


def main() -> int:
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    if not MAIN_JS.exists():
        print(f"ERROR: {MAIN_JS} not found", file=sys.stderr)
        return 1

    js_text = MAIN_JS.read_text(encoding="utf-8")
    css_text = STYLES_CSS.read_text(encoding="utf-8") if STYLES_CSS.exists() else ""

    already_js = 0
    pending_js = []
    for name, old, new in JS_REPLACEMENTS:
        if new in js_text:
            already_js += 1
        elif old in js_text:
            pending_js.append((name, old, new))
        else:
            print(f"ERROR: Hook not found for '{name}' (plugin version mismatch?)", file=sys.stderr)
            return 2

    css_needs_patch = STYLES_CSS.exists() and PATCH_MARKER not in css_text

    if args.check:
        print(f"JS: {already_js}/{len(JS_REPLACEMENTS)} applied, {len(pending_js)} pending")
        print(f"CSS: {'pending' if css_needs_patch else 'applied'}")
        return 0 if (not pending_js and not css_needs_patch) else 1

    new_js = js_text
    for name, old, new in pending_js:
        if new_js.count(old) != 1:
            print(f"ERROR: Expected 1 match for '{name}', got {new_js.count(old)}", file=sys.stderr)
            return 2
        new_js = new_js.replace(old, new, 1)
        print(f"  ✓ JS: {name}")

    if pending_js:
        check_js_syntax(new_js)
        MAIN_JS.write_text(new_js, encoding="utf-8")
        print(f"Updated {MAIN_JS}")

    if css_needs_patch:
        new_css = css_text.rstrip() + "\n" + CSS_BLOCK.lstrip("\n")
        STYLES_CSS.write_text(new_css, encoding="utf-8")
        print(f"Updated {STYLES_CSS}")

    if not pending_js and not css_needs_patch:
        print("Already patched (idempotent no-op).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
