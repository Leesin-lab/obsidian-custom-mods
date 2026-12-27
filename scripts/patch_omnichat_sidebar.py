#!/usr/bin/env python3
"""
All-in-one idempotent patch for Obsidian OmniChat (aibrowser-chat v1.9.0+):

[Part A - Blank-Screen & Stability Fixes]
1. Renames `this.headerEl` -> `this.ocHeaderEl` across the OmniChat ItemView subclass
   so it never overwrites Obsidian ItemView's built-in `this.headerEl` (which caused
   the blank sidebar bug).
2. Guards `updateNavButtons()` with `if(!this.webviewReady)return;` + `try/catch` to
   prevent unhandled Electron webview errors before `dom-ready`.
3. Fixes `getStoragePath()` from `plugins/obsidian-omnichat/chats.json` to
   `plugins/aibrowser-chat/chats.json`.

[Part B - Narrow Sidebar Layout, Keep-Alive, Typography, Display Controls & Auto Neon Medium (v2.6)]
4. Replaces `Pe()` bottom padding with compact narrow-sidebar CSS + lightweight promo hide:
   - Hides the useless `Get app` / `获取应用` top-bar promo button in Gemini webview
   - Compacts Gemini top bar & edge-to-edge conversation layout
   - Redesigns Gemini's native input box (`input-area-v2`, `.text-input-field`, `fieldset.input-area`,
     `.ql-editor`) for sleek edge-to-edge narrow sidebar ergonomics with Nord-toned focus ring
   - Compacts `Chat | Task` pill spacing and hides hallucination disclaimer
5. Removes `aria-label="Embedded AI browser"` on `.ai-chat-browser-shell` to suppress
   Obsidian's intrusive black hover tooltip.
6. Keeps webview alive on `toggleView()` (collapse/expand rightSplit instead of `e.detach()`).
7. Adds live Display & Font Controls (`Aa` button in OmniChat toolbar -> floating popover):
   - Font family switcher (PingFang SC, Source Han Serif SC, Songti SC, Kaiti SC, Hiragino Sans GB,
     STFangsong, Yuanti SC, SF Pro, Site Default, plus Custom installed font input)
   - Live sliders for font size (12–22px), line height (1.3–2.2), letter spacing (0–0.08em),
     paragraph spacing (0.25–1.2em), font weight (300/400/500), and Zoom (Auto / Manual 75%–125%)
   - Smooth font antialiasing, protected monospace code blocks & KaTeX/MathJax formulas
   - Persists in localStorage (`oc_display_prefs_v1`) and re-applies on `dom-ready` & navigation.
8. Auto-switch default model to Neon + Medium on every conversation open/navigation:
   - Runs once per load/navigation (`dom-ready`, `did-navigate`, `did-navigate-in-page`)
   - Detects Gemini model picker & Thinking level controls, switches to Neon + Medium if needed
   - Toggleable + manual trigger inside the `Aa` panel (`autoNeonMedium`, default ON).

Usage:
    python3 "scripts/patch_omnichat_sidebar.py" --check
    python3 "scripts/patch_omnichat_sidebar.py" --apply
"""

import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime
from pathlib import Path

VAULT_DIR = Path(
    os.environ.get(
        "OBSIDIAN_VAULT",
        "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本",
    )
)
MAIN_JS = VAULT_DIR / ".obsidian/plugins/aibrowser-chat/main.js"
BACKUP_ROOT = Path("/Users/mac/Desktop/口腔笔记 ob/backups/obsidian-plugins")
JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc"

SIDEBAR_MARKER = "__omnichat_sidebar_compact_v2_9"
TYPO_MARKER = "__oc_typo_controls_v3_0"

# --- Part A: Blank-screen & stability fixes ---
PART_A_REPLACEMENTS = [
    (
        "getStoragePath() plugin dir",
        "plugins/obsidian-omnichat/chats.json",
        "plugins/aibrowser-chat/chats.json",
    ),
    (
        "constructor headerEl -> ocHeaderEl",
        "this.appEl=null;this.headerEl=null;this.contextBarEl=null;",
        "this.appEl=null;this.ocHeaderEl=null;this.contextBarEl=null;",
    ),
    (
        "onOpen create headerEl -> ocHeaderEl",
        'this.headerEl=this.appEl.createEl("header",{cls:"vc-header"})',
        'this.ocHeaderEl=this.appEl.createEl("header",{cls:"vc-header"})',
    ),
    (
        "buildServiceRow headerEl -> ocHeaderEl",
        'buildServiceRow(){let e=this.headerEl.createDiv({cls:"vc-service-row"})',
        'buildServiceRow(){let e=this.ocHeaderEl.createDiv({cls:"vc-service-row"})',
    ),
    (
        "buildContextBar headerEl -> ocHeaderEl",
        'buildContextBar(){let e=this.plugin.settings,t=this.headerEl.createDiv({cls:"vc-context-bar"})',
        'buildContextBar(){let e=this.plugin.settings,t=this.ocHeaderEl.createDiv({cls:"vc-context-bar"})',
    ),
    (
        "nullRefs headerEl -> ocHeaderEl",
        "nullRefs(){this.appEl=null,this.headerEl=null,this.contextBarEl=null",
        "nullRefs(){this.appEl=null,this.ocHeaderEl=null,this.contextBarEl=null",
    ),
    (
        "renderContextList headerEl -> ocHeaderEl",
        'let e=this.headerEl.createDiv({cls:"vc-context-list"})',
        'let e=this.ocHeaderEl.createDiv({cls:"vc-context-list"})',
    ),
    (
        "updateNavButtons() webviewReady guard",
        "updateNavButtons(){var e,t,n,i,a,l;this.backBtnEl&&(this.backBtnEl.disabled=!((n=(t=(e=this.webview)==null?void 0:e.canGoBack)==null?void 0:t.call(e))!=null&&n)),this.forwardBtnEl&&(this.forwardBtnEl.disabled=!((l=(a=(i=this.webview)==null?void 0:i.canGoForward)==null?void 0:a.call(i))!=null&&l))}",
        "updateNavButtons(){if(!this.webviewReady)return;var e,t,n,i,a,l;try{this.backBtnEl&&(this.backBtnEl.disabled=!((n=(t=(e=this.webview)==null?void 0:e.canGoBack)==null?void 0:t.call(e))!=null&&n)),this.forwardBtnEl&&(this.forwardBtnEl.disabled=!((l=(a=(i=this.webview)==null?void 0:i.canGoForward)==null?void 0:a.call(i))!=null&&l))}catch(r){}}",
    ),
]

# --- Part B: Narrow sidebar layout, native composer redesign & adaptive zoom ---
OLD_PE_TAIL = """\t\t\t\t\t\tmain, [role="main"] {
\t\t\t\t\t\t\tpadding-bottom: 140px !important;
\t\t\t\t\t\t}
\t\t\t\t\t\\`;"""

NEW_PE_TAIL = """\t\t\t\t\t\t/* __omnichat_sidebar_compact_v2_9 */
\t\t\t\t\t\thtml, body {
\t\t\t\t\t\t\tmargin: 0 !important;
\t\t\t\t\t\t\tpadding: 0 !important;
\t\t\t\t\t\t\toverflow-x: hidden !important;
\t\t\t\t\t\t\t-webkit-font-smoothing: antialiased !important;
\t\t\t\t\t\t\ttext-rendering: optimizeLegibility !important;
\t\t\t\t\t\t}
\t\t\t\t\t\t::-webkit-scrollbar {
\t\t\t\t\t\t\twidth: 5px !important;
\t\t\t\t\t\t\theight: 5px !important;
\t\t\t\t\t\t}
\t\t\t\t\t\t/* Hide useless Get app promo button in Gemini header */
\t\t\t\t\t\t[data-oc-hidden-promo="1"],
\t\t\t\t\t\ta[aria-label*="Get app" i],
\t\t\t\t\t\tbutton[aria-label*="Get app" i],
\t\t\t\t\t\ta[aria-label*="获取应用"],
\t\t\t\t\t\tbutton[aria-label*="获取应用"],
\t\t\t\t\t\tupsell-button,
\t\t\t\t\t\t.get-app-button {
\t\t\t\t\t\t\tdisplay: none !important;
\t\t\t\t\t\t}
\t\t\t\t\t\t/* ChatGPT Nord/light surface harmony & complete pitch-black elimination */
\t\t\t\t\t\thtml[data-oc-host="chatgpt"],
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] body,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"].dark,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] .dark {
\t\t\t\t\t\t\t--bg-primary: var(--omnichat-bg, #2e3440) !important;
\t\t\t\t\t\t\t--bg-secondary: var(--omnichat-bg-secondary, #272c36) !important;
\t\t\t\t\t\t\t--bg-tertiary: var(--omnichat-bg-alt, #3b4252) !important;
\t\t\t\t\t\t\t--bg-elevated-primary: var(--omnichat-input-bg, var(--omnichat-bg-secondary, #272c36)) !important;
\t\t\t\t\t\t\t--bg-elevated-secondary: var(--omnichat-bg-secondary, #272c36) !important;
\t\t\t\t\t\t\t--main-surface-primary: var(--omnichat-bg, #2e3440) !important;
\t\t\t\t\t\t\t--main-surface-secondary: var(--omnichat-bg-secondary, #272c36) !important;
\t\t\t\t\t\t\t--main-surface-tertiary: var(--omnichat-bg-alt, #3b4252) !important;
\t\t\t\t\t\t\t--main-surface-background: var(--omnichat-bg, #2e3440) !important;
\t\t\t\t\t\t\t--sidebar-surface-primary: var(--omnichat-bg-secondary, #272c36) !important;
\t\t\t\t\t\t\t--sidebar-surface-secondary: var(--omnichat-bg-alt, #3b4252) !important;
\t\t\t\t\t\t\t--sidebar-surface-tertiary: var(--omnichat-bg-alt, #3b4252) !important;
\t\t\t\t\t\t\t--composer-surface: var(--omnichat-input-bg, var(--omnichat-bg-secondary, #272c36)) !important;
\t\t\t\t\t\t\t--composer-surface-primary: var(--omnichat-input-bg, var(--omnichat-bg-secondary, #272c36)) !important;
\t\t\t\t\t\t\t--message-surface: var(--omnichat-bg-alt, #3b4252) !important;
\t\t\t\t\t\t\t--surface-primary: var(--omnichat-bg, #2e3440) !important;
\t\t\t\t\t\t\t--surface-secondary: var(--omnichat-bg-secondary, #272c36) !important;
\t\t\t\t\t\t\t--border-default: var(--omnichat-border, rgba(136, 192, 208, 0.2)) !important;
\t\t\t\t\t\t\t--border-light: var(--omnichat-border, rgba(136, 192, 208, 0.16)) !important;
\t\t\t\t\t\t\t--border-medium: var(--omnichat-border, rgba(136, 192, 208, 0.22)) !important;
\t\t\t\t\t\t\t--text-primary: var(--omnichat-text, #eceff4) !important;
\t\t\t\t\t\t\t--text-secondary: var(--omnichat-text-muted, #9aa5b1) !important;
\t\t\t\t\t\t}
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] #page-header,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] header,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] #thread-bottom-container,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] #thread-bottom,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] .content-fade,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] .bg-token-main-surface-primary,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] .bg-token-bg-primary,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] [data-oc-chatgpt-bgfix="1"] {
\t\t\t\t\t\t\tbackground-color: var(--omnichat-bg, var(--main-surface-primary, #2e3440)) !important;
\t\t\t\t\t\t\tbackground-image: none !important;
\t\t\t\t\t\t}
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] #thread-bottom-container::before,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] #thread-bottom-container::after,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] .content-fade::before,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] .content-fade::after {
\t\t\t\t\t\t\tbackground: none !important;
\t\t\t\t\t\t\tbackground-image: none !important;
\t\t\t\t\t\t}
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] [data-oc-chatgpt-sidebar-bgfix="1"],
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] nav[aria-label],
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] [data-testid="left-sidebar"],
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] #stage-slideover-sidebar,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] #sidebar-header,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] .bg-token-sidebar-surface-primary {
\t\t\t\t\t\t\tbackground-color: var(--omnichat-bg-secondary, var(--sidebar-surface-primary, #272c36)) !important;
\t\t\t\t\t\t\tbackground-image: none !important;
\t\t\t\t\t\t}
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] [data-testid="open-sidebar-button"],
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] [data-testid="close-sidebar-button"],
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] [data-testid="create-new-chat-button"],
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] header button,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] header a,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] #page-header button,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] [data-oc-chatgpt-btnfix="1"] {
\t\t\t\t\t\t\tbackground-color: transparent !important;
\t\t\t\t\t\t\tbackground-image: none !important;
\t\t\t\t\t\t\tbox-shadow: none !important;
\t\t\t\t\t\t}
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] header button:hover,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] #page-header button:hover {
\t\t\t\t\t\t\tbackground-color: color-mix(in srgb, var(--omnichat-text, #eceff4) 10%, transparent) !important;
\t\t\t\t\t\t}
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] form[data-type="unified-composer"],
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] [data-testid="composer-background"],
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] [data-oc-chatgpt-composer="1"] {
\t\t\t\t\t\t\tbackground-color: var(--omnichat-input-bg, var(--omnichat-bg-secondary, #272c36)) !important;
\t\t\t\t\t\t\tbackground-image: none !important;
\t\t\t\t\t\t\tborder: 1px solid var(--omnichat-border, rgba(136, 192, 208, 0.24)) !important;
\t\t\t\t\t\t\tborder-radius: 18px !important;
\t\t\t\t\t\t\tbox-shadow: light-dark(0 2px 10px rgba(15, 23, 42, 0.08), 0 2px 10px rgba(0, 0, 0, 0.2)) !important;
\t\t\t\t\t\t}
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] [data-oc-chatgpt-composer-inner="1"] {
\t\t\t\t\t\t\tbackground-color: transparent !important;
\t\t\t\t\t\t\tbackground-image: none !important;
\t\t\t\t\t\t\tbox-shadow: none !important;
\t\t\t\t\t\t}
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] form[data-type="unified-composer"]:focus-within,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] [data-testid="composer-background"]:focus-within,
\t\t\t\t\t\thtml[data-oc-host="chatgpt"] [data-oc-chatgpt-composer="1"]:focus-within {
\t\t\t\t\t\t\tborder-color: var(--omnichat-accent, rgba(136, 192, 208, 0.55)) !important;
\t\t\t\t\t\t\tbox-shadow: 0 0 0 2px color-mix(in srgb, var(--omnichat-accent, #5b8ec9) 20%, transparent), light-dark(0 4px 14px rgba(15, 23, 42, 0.1), 0 4px 14px rgba(0, 0, 0, 0.26)) !important;
\t\t\t\t\t\t}
\t\t\t\t\t\t@media (max-width: 760px) {
\t\t\t\t\t\t\t/* Compact Gemini top bar */
\t\t\t\t\t\t\tboq-header,
\t\t\t\t\t\t\ttop-bar-actions,
\t\t\t\t\t\t\t.top-bar-actions,
\t\t\t\t\t\t\theader {
\t\t\t\t\t\t\t\tmin-height: 40px !important;
\t\t\t\t\t\t\t\tpadding-top: 2px !important;
\t\t\t\t\t\t\t\tpadding-bottom: 2px !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\t/* Edge-to-edge readable conversation stream */
\t\t\t\t\t\t\t.conversation-container,
\t\t\t\t\t\t\t.response-container,
\t\t\t\t\t\t\t.response-container-content,
\t\t\t\t\t\t\tchat-window-content,
\t\t\t\t\t\t\tmessage-content,
\t\t\t\t\t\t\tuser-query {
\t\t\t\t\t\t\t\tpadding-left: 10px !important;
\t\t\t\t\t\t\t\tpadding-right: 10px !important;
\t\t\t\t\t\t\t\tmax-width: 100% !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\t.response-container-header,
\t\t\t\t\t\t\tbard-avatar,
\t\t\t\t\t\t\t.avatar-gutter {
\t\t\t\t\t\t\t\tdisplay: none !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\t.markdown ul,
\t\t\t\t\t\t\t.markdown ol,
\t\t\t\t\t\t\tmessage-content ul,
\t\t\t\t\t\t\tmessage-content ol {
\t\t\t\t\t\t\t\tpadding-left: 1.3em !important;
\t\t\t\t\t\t\t\tmargin-top: 0.3em !important;
\t\t\t\t\t\t\t\tmargin-bottom: 0.38em !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\t.markdown li,
\t\t\t\t\t\t\tmessage-content li {
\t\t\t\t\t\t\t\tmargin-top: 0.2em !important;
\t\t\t\t\t\t\t\tmargin-bottom: 0.2em !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\tcode:not(pre code) {
\t\t\t\t\t\t\t\tfont-size: 0.88em !important;
\t\t\t\t\t\t\t\tpadding: 1px 4px !important;
\t\t\t\t\t\t\t\tborder-radius: 4px !important;
\t\t\t\t\t\t\t\tword-break: break-word !important;
\t\t\t\t\t\t\t\toverflow-wrap: anywhere !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\tpre {
\t\t\t\t\t\t\t\tpadding: 8px 10px !important;
\t\t\t\t\t\t\t\tfont-size: 12.5px !important;
\t\t\t\t\t\t\t\tmax-width: 100% !important;
\t\t\t\t\t\t\t\toverflow-x: auto !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\ttable {
\t\t\t\t\t\t\t\tfont-size: 12.8px !important;
\t\t\t\t\t\t\t\tdisplay: block !important;
\t\t\t\t\t\t\t\toverflow-x: auto !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\tth, td {
\t\t\t\t\t\t\t\tpadding: 5px 7px !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\t/* Sleek redesigned native Gemini composer */
\t\t\t\t\t\t\tinput-container,
\t\t\t\t\t\t\t.input-area-container,
\t\t\t\t\t\t\t.bottom-container,
\t\t\t\t\t\t\t.input-gradient {
\t\t\t\t\t\t\t\tpadding: 4px 10px 8px 10px !important;
\t\t\t\t\t\t\t\tmargin-bottom: 0 !important;
\t\t\t\t\t\t\t\tmax-width: 100% !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\tinput-container::before,
\t\t\t\t\t\t\t.input-area-container::before {
\t\t\t\t\t\t\t\theight: 14px !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\t/* Strip outer/middle nested wrappers to prevent triple-border nesting */
\t\t\t\t\t\t\tinput-area-v2,
\t\t\t\t\t\t\t.text-input-field,
\t\t\t\t\t\t\t.input-area-container .input-area:not(fieldset) {
\t\t\t\t\t\t\t\tborder: none !important;
\t\t\t\t\t\t\t\tbox-shadow: none !important;
\t\t\t\t\t\t\t\tbackground: transparent !important;
\t\t\t\t\t\t\t\tpadding: 0 !important;
\t\t\t\t\t\t\t\tmargin: 0 !important;
\t\t\t\t\t\t\t\tmax-width: 100% !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\t/* Single clean card on the innermost composer container (light/dark adaptive) */
\t\t\t\t\t\t\tfieldset.input-area,
\t\t\t\t\t\t\t.text-input-field:not(:has(fieldset.input-area)) {
\t\t\t\t\t\t\t\tborder-radius: 18px !important;
\t\t\t\t\t\t\t\tpadding: 8px 12px !important;
\t\t\t\t\t\t\t\tmin-height: 0 !important;
\t\t\t\t\t\t\t\tmax-width: 100% !important;
\t\t\t\t\t\t\t\tbackground: var(--omnichat-input-bg, var(--omnichat-bg-secondary, var(--gem-sys-color--surface-container, light-dark(#f4f6f9, rgba(30, 34, 42, 0.92))))) !important;
\t\t\t\t\t\t\t\tcolor: var(--omnichat-text, var(--gem-sys-color--on-surface, inherit)) !important;
\t\t\t\t\t\t\t\tborder: 1px solid var(--omnichat-border, light-dark(rgba(15, 23, 42, 0.14), rgba(136, 192, 208, 0.24))) !important;
\t\t\t\t\t\t\t\tbox-shadow: light-dark(0 2px 10px rgba(15, 23, 42, 0.08), 0 2px 10px rgba(0, 0, 0, 0.2)) !important;
\t\t\t\t\t\t\t\ttransition: border-color 150ms ease, box-shadow 150ms ease, background-color 150ms ease !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\tfieldset.input-area:focus-within,
\t\t\t\t\t\t\t.text-input-field:not(:has(fieldset.input-area)):focus-within {
\t\t\t\t\t\t\t\tborder-color: var(--omnichat-accent, light-dark(#5b8ec9, rgba(136, 192, 208, 0.55))) !important;
\t\t\t\t\t\t\t\tbox-shadow: 0 0 0 2px color-mix(in srgb, var(--omnichat-accent, #5b8ec9) 20%, transparent), light-dark(0 4px 14px rgba(15, 23, 42, 0.1), 0 4px 14px rgba(0, 0, 0, 0.26)) !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\t.ql-editor,
\t\t\t\t\t\t\trich-textarea .ql-editor,
\t\t\t\t\t\t\trich-textarea [contenteditable="true"] {
\t\t\t\t\t\t\t\tmin-height: 24px !important;
\t\t\t\t\t\t\t\tmax-height: 160px !important;
\t\t\t\t\t\t\t\tpadding: 3px 4px !important;
\t\t\t\t\t\t\t\tscrollbar-width: none !important;
\t\t\t\t\t\t\t\tcolor: var(--omnichat-text, var(--gem-sys-color--on-surface, inherit)) !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\t.ql-editor::-webkit-scrollbar,
\t\t\t\t\t\t\trich-textarea ::-webkit-scrollbar {
\t\t\t\t\t\t\t\twidth: 0 !important;
\t\t\t\t\t\t\t\theight: 0 !important;
\t\t\t\t\t\t\t\tdisplay: none !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\t.ql-editor.ql-blank::before {
\t\t\t\t\t\t\t\tleft: 4px !important;
\t\t\t\t\t\t\t\tcolor: var(--omnichat-text-muted, var(--gem-sys-color--on-surface-variant, light-dark(#6b7280, #9ca3af))) !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\t.input-buttons-wrapper-bottom,
\t\t\t\t\t\t\t.trailing-actions-wrapper,
\t\t\t\t\t\t\t.leading-actions-wrapper {
\t\t\t\t\t\t\t\tmin-height: 28px !important;
\t\t\t\t\t\t\t\tpadding-top: 2px !important;
\t\t\t\t\t\t\t\tpadding-bottom: 0 !important;
\t\t\t\t\t\t\t\tgap: 2px !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\t/* Compact Chat/Task pill bar spacing above composer */
\t\t\t\t\t\t\t[role="tablist"],
\t\t\t\t\t\t\t.mode-switcher,
\t\t\t\t\t\t\t.chat-task-toggle {
\t\t\t\t\t\t\t\tmargin-bottom: 4px !important;
\t\t\t\t\t\t\t\ttransform: scale(0.92) !important;
\t\t\t\t\t\t\t\ttransform-origin: center bottom !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\thallucination-disclaimer,
\t\t\t\t\t\t\t.disclaimer-container,
\t\t\t\t\t\t\t[data-test-id="disclaimer"] {
\t\t\t\t\t\t\t\tdisplay: none !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\tbutton[aria-label*="Scroll to bottom"],
\t\t\t\t\t\t\tbutton[aria-label*="滚动到底部"],
\t\t\t\t\t\t\t.scroll-to-bottom-button {
\t\t\t\t\t\t\t\ttransform: scale(0.78) !important;
\t\t\t\t\t\t\t\topacity: 0.7 !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\thtml[data-oc-host="chatgpt"] #page-header {
\t\t\t\t\t\t\t\tmin-height: 40px !important;
\t\t\t\t\t\t\t\theight: 40px !important;
\t\t\t\t\t\t\t\tpadding-left: 8px !important;
\t\t\t\t\t\t\t\tpadding-right: 8px !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\thtml[data-oc-host="chatgpt"] [data-testid^="conversation-turn"] {
\t\t\t\t\t\t\t\tpadding-left: 10px !important;
\t\t\t\t\t\t\t\tpadding-right: 10px !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t\thtml[data-oc-host="chatgpt"] #thread-bottom-container {
\t\t\t\t\t\t\t\tpadding-left: 8px !important;
\t\t\t\t\t\t\t\tpadding-right: 8px !important;
\t\t\t\t\t\t\t\tpadding-bottom: 8px !important;
\t\t\t\t\t\t\t}
\t\t\t\t\t\t}
\t\t\t\t\t\\`;
\t\t\t\t\t(function(){try{const h=(location.hostname||'').toLowerCase();const isGPT=/(^|\\\\.)(chatgpt\\\\.com|chat\\\\.openai\\\\.com)$/.test(h);if(isGPT)document.documentElement.setAttribute('data-oc-host','chatgpt');const isPromo=(s)=>{if(!s||s.length>48)return false;const l=s.toLowerCase();return l.includes('get app')||l.includes('获取应用')||l.includes('下载应用');};let done=false;const hidePromo=()=>{if(done)return true;const nodes=document.querySelectorAll('header a,header button,header [role="button"],[role="banner"] a,[role="banner"] button,top-bar-actions a,top-bar-actions button,boq-header a,boq-header button');for(const el of nodes){if(el.dataset&&el.dataset.ocHiddenPromo==='1'){done=true;continue;}if(isPromo((el.textContent||'').trim())){el.setAttribute('data-oc-hidden-promo','1');el.style.setProperty('display','none','important');done=true;}}return done;};if(!isGPT&&!hidePromo()){setTimeout(hidePromo,600);setTimeout(hidePromo,1800);setTimeout(hidePromo,4000);}if(isGPT){const isNeutralDark=(bg)=>{if(!bg||bg==='transparent'||bg==='rgba(0, 0, 0, 0)')return false;const m=bg.match(/^rgba?\\\\((\\\\d+),\\\\s*(\\\\d+),\\\\s*(\\\\d+)(?:,\\\\s*([\\\\d.]+))?\\\\)/);if(!m)return false;const r=+m[1],g=+m[2],b=+m[3],a=m[4]===undefined?1:+m[4];return a>0.45&&r<=38&&g<=38&&b<=38&&Math.abs(r-g)<=6&&Math.abs(g-b)<=6;};const isGptPromo=(s)=>{if(!s||s.length>36)return false;const l=s.toLowerCase();return l==='升级订阅'||l==='升级套餐'||l==='升级'||l==='upgrade'||l==='upgrade plan'||l==='get plus'||l==='get go'||l.includes('升级订阅')||l.includes('upgrade plan')||l.includes('upgrade to plus');};const fixGpt=()=>{try{const btns=document.querySelectorAll('a,button,[role="button"]');for(const el of btns){if(el.dataset&&el.dataset.ocHiddenPromo==='1')continue;const t=(el.textContent||'').replace(/\\\\s+/g,' ').trim();if(isGptPromo(t)){el.setAttribute('data-oc-hidden-promo','1');el.style.setProperty('display','none','important');}}const disc=document.querySelectorAll('#thread-bottom-container div,#thread-bottom-container span,#thread-bottom-container p,footer div,footer span');for(const el of disc){if(el.children&&el.children.length>1)continue;const t=(el.textContent||'').trim();if(t.length>8&&t.length<120&&(/chatgpt.*(犯错|mistakes|important info|重要信息)/i.test(t))){el.setAttribute('data-oc-hidden-promo','1');el.style.setProperty('display','none','important');}}document.querySelectorAll('header button,header a,header [role="button"],#page-header button,#page-header a,[role="banner"] button').forEach(el=>{if(isNeutralDark(getComputedStyle(el).backgroundColor))el.setAttribute('data-oc-chatgpt-btnfix','1');});document.querySelectorAll('header,header div,#page-header,#page-header div,[role="banner"],[role="banner"] div').forEach(el=>{if(el.matches('button,a,[role="button"],[role="tooltip"]'))return;if(isNeutralDark(getComputedStyle(el).backgroundColor))el.setAttribute('data-oc-chatgpt-bgfix','1');});document.querySelectorAll('nav,nav *,aside,aside *,#stage-slideover-sidebar,#stage-slideover-sidebar *,[data-testid="left-sidebar"],[data-testid="left-sidebar"] *,[role="dialog"] nav,[role="dialog"] nav *,[role="dialog"] > div,[role="dialog"] > div > div').forEach(el=>{if(!el||el.nodeType!==1)return;if(el.matches('svg,path,img,input,code,pre,[role="tooltip"],[data-testid="profile-avatar"]'))return;if(isNeutralDark(getComputedStyle(el).backgroundColor)){if(el.matches('button,a,[role="button"]')&&!el.closest('[data-testid="profile-button"]')){el.setAttribute('data-oc-chatgpt-btnfix','1');}else{el.setAttribute('data-oc-chatgpt-sidebar-bgfix','1');}}});const form=document.querySelector('form[data-type="unified-composer"],#thread-bottom-container form,main form');let composerCard=document.querySelector('[data-testid="composer-background"]')||form;if(form&&composerCard===form){const innerCard=form.querySelector('div[class*="rounded-"]');if(innerCard&&innerCard.querySelector('#prompt-textarea,textarea,[contenteditable="true"]'))composerCard=innerCard;}if(composerCard){composerCard.setAttribute('data-oc-chatgpt-composer','1');composerCard.querySelectorAll('div').forEach(d=>{if(d.matches('button,a,[role="button"],[role="tooltip"],code,pre'))return;if(isNeutralDark(getComputedStyle(d).backgroundColor))d.setAttribute('data-oc-chatgpt-composer-inner','1');});let p=composerCard.parentElement;for(let i=0;i<6&&p&&p!==document.body;i++){if(isNeutralDark(getComputedStyle(p).backgroundColor))p.setAttribute('data-oc-chatgpt-bgfix','1');p=p.parentElement;}}document.querySelectorAll('#thread-bottom-container,#thread-bottom-container *,footer,footer *').forEach(el=>{if(!el||el.nodeType!==1)return;if(composerCard&&(el===composerCard||composerCard.contains(el)))return;if(el.matches('button,a,svg,path,code,pre,[role="tooltip"]'))return;if(isNeutralDark(getComputedStyle(el).backgroundColor))el.setAttribute('data-oc-chatgpt-bgfix','1');});}catch(_e){}};fixGpt();setTimeout(fixGpt,400);setTimeout(fixGpt,1200);setTimeout(fixGpt,2800);if(!window.__ocChatGptObserverBound){window.__ocChatGptObserverBound=true;let tm=null;const obs=new MutationObserver(()=>{if(tm)return;tm=setTimeout(()=>{tm=null;fixGpt();},200);});obs.observe(document.documentElement,{childList:true,subtree:true});}}}catch(_e){}})();"""

OLD_ARIA = 'this.browserShellEl.setAttribute("aria-label","Embedded AI browser");'
NEW_ARIA = 'void "oc_no_aria";'

OLD_DOM_READY_RAW = (
    'e.addEventListener("mouseenter",()=>{activeDocument.activeElement!==e&&e.focus()}),'
    'e.addEventListener("dom-ready",()=>{var t;this.webviewReady=!0,'
    'this.clearLoadWatchdog(),this.setLoading(!1),(t=this.fallbackEl)==null||t.hide(),'
    'this.lastInteractedAt=Date.now(),e.executeJavaScript&&(e.executeJavaScript(Le()),'
    'e.executeJavaScript(Pe())),this.applyWebviewTheme(),this.updateNavButtons(),'
    'this.pendingText&&this.flushPendingText()})'
)

OLD_DOM_READY_V24 = (
    'e.addEventListener("mouseenter",()=>{activeDocument.activeElement!==e&&e.focus()}),'
    '(this._ocApplyZoom=()=>{try{if(!this.webviewReady||!e||typeof e.setZoomFactor!="function")return;'
    'let w=(this.hostEl&&this.hostEl.clientWidth)||0;if(!w)return;'
    'let z=w<330?.78:w<400?.83:w<480?.88:w<560?.94:1;'
    'e.setZoomFactor(z)}catch(_err){}}),'
    '(typeof ResizeObserver!="undefined"&&this.hostEl&&('
    'this._ocZoomObs&&this._ocZoomObs.disconnect(),'
    'this._ocZoomObs=new ResizeObserver(()=>this._ocApplyZoom&&this._ocApplyZoom()),'
    'this._ocZoomObs.observe(this.hostEl))),'
    'e.addEventListener("dom-ready",()=>{var t;this.webviewReady=!0,'
    'this.clearLoadWatchdog(),this.setLoading(!1),(t=this.fallbackEl)==null||t.hide(),'
    'this.lastInteractedAt=Date.now(),e.executeJavaScript&&(e.executeJavaScript(Le()),'
    'e.executeJavaScript(Pe())),this._ocApplyZoom&&this._ocApplyZoom(),this.applyWebviewTheme(),this.updateNavButtons(),'
    'this.pendingText&&this.flushPendingText()})'
)

OLD_DOM_READY_V25 = (
    'e.addEventListener("mouseenter",()=>{activeDocument.activeElement!==e&&e.focus()}),'
    '(this._ocApplyZoom=()=>{try{if(!this.webviewReady||!e||typeof e.setZoomFactor!="function")return;'
    'let pf=this._ocLoadPrefs?this._ocLoadPrefs():{zoomMode:"auto",zoomManual:.9};'
    'if(pf.zoomMode==="manual"){let zm=Math.max(.7,Math.min(1.3,Number(pf.zoomManual)||.9));e.setZoomFactor(zm);return}'
    'let w=(this.hostEl&&this.hostEl.clientWidth)||0;if(!w)return;'
    'let z=w<330?.78:w<400?.83:w<480?.88:w<560?.94:1;'
    'e.setZoomFactor(z)}catch(_err){}}),'
    '(typeof ResizeObserver!="undefined"&&this.hostEl&&('
    'this._ocZoomObs&&this._ocZoomObs.disconnect(),'
    'this._ocZoomObs=new ResizeObserver(()=>this._ocApplyZoom&&this._ocApplyZoom()),'
    'this._ocZoomObs.observe(this.hostEl))),'
    'e.addEventListener("dom-ready",()=>{var t;this.webviewReady=!0,'
    'this.clearLoadWatchdog(),this.setLoading(!1),(t=this.fallbackEl)==null||t.hide(),'
    'this.lastInteractedAt=Date.now(),e.executeJavaScript&&(e.executeJavaScript(Le()),'
    'e.executeJavaScript(Pe())),this._ocApplyTypography&&this._ocApplyTypography(),'
    'this._ocApplyZoom&&this._ocApplyZoom(),this.applyWebviewTheme(),this.updateNavButtons(),'
    'this.pendingText&&this.flushPendingText()})'
)

OLD_DOM_READY_V26 = (
    'e.addEventListener("mouseenter",()=>{activeDocument.activeElement!==e&&e.focus()}),'
    '(this._ocApplyZoom=()=>{try{if(!this.webviewReady||!e||typeof e.setZoomFactor!="function")return;'
    'let pf=this._ocLoadPrefs?this._ocLoadPrefs():{zoomMode:"auto",zoomManual:.9};'
    'if(pf.zoomMode==="manual"){let zm=Math.max(.7,Math.min(1.3,Number(pf.zoomManual)||.9));e.setZoomFactor(zm);return}'
    'let w=(this.hostEl&&this.hostEl.clientWidth)||0;if(!w)return;'
    'let z=w<330?.78:w<400?.83:w<480?.88:w<560?.94:1;'
    'e.setZoomFactor(z)}catch(_err){}}),'
    '(typeof ResizeObserver!="undefined"&&this.hostEl&&('
    'this._ocZoomObs&&this._ocZoomObs.disconnect(),'
    'this._ocZoomObs=new ResizeObserver(()=>this._ocApplyZoom&&this._ocApplyZoom()),'
    'this._ocZoomObs.observe(this.hostEl))),'
    'e.addEventListener("dom-ready",()=>{var t;this.webviewReady=!0,'
    'this.clearLoadWatchdog(),this.setLoading(!1),(t=this.fallbackEl)==null||t.hide(),'
    'this.lastInteractedAt=Date.now(),e.executeJavaScript&&(e.executeJavaScript(Le()),'
    'e.executeJavaScript(Pe())),this._ocApplyTypography&&this._ocApplyTypography(),'
    'this._ocApplyZoom&&this._ocApplyZoom(),this._ocEnsureNeonMedium&&this._ocEnsureNeonMedium(),this.applyWebviewTheme(),this.updateNavButtons(),'
    'this.pendingText&&this.flushPendingText()})'
)

OLD_DOM_READY_V28 = (
    'e.addEventListener("mouseenter",()=>{activeDocument.activeElement!==e&&e.focus()}),'
    '(this._ocApplyZoom=()=>{try{'
    'let pf=this._ocLoadPrefs?this._ocLoadPrefs():{zoomMode:"auto",zoomManual:.9};'
    'let z=1;if(pf.zoomMode==="manual"){z=Math.max(.7,Math.min(1.3,Number(pf.zoomManual)||.9))}'
    'else{let w=(this.hostEl&&this.hostEl.clientWidth)||0;if(!w)return;z=w<330?.78:w<400?.83:w<480?.88:w<560?.94:1}'
    'let wvs=new Set();this.webview&&wvs.add(this.webview);'
    'Array.isArray(this._ocTabs)&&this._ocTabs.forEach(tb=>{tb&&tb.webview&&wvs.add(tb.webview)});'
    'wvs.forEach(wv=>{try{if((wv._ocReady||(wv===this.webview&&this.webviewReady))&&typeof wv.setZoomFactor=="function")wv.setZoomFactor(z)}catch(_e){}})'
    '}catch(_err){}}),'
    '(this._ocSetupExtraWebview=wv=>{if(!wv||wv._ocExtraBound)return;wv._ocExtraBound=!0;'
    'wv.addEventListener("mouseenter",()=>{activeDocument.activeElement!==wv&&wv.focus()});'
    'wv.addEventListener("dom-ready",()=>{wv._ocReady=!0;if(this.webview===wv){this.webviewReady=!0,this.clearLoadWatchdog(),this.setLoading(!1),this.updateNavButtons()}'
    'this.lastInteractedAt=Date.now(),wv.executeJavaScript&&(wv.executeJavaScript(Le()),wv.executeJavaScript(Pe())),'
    'this._ocApplyTypography&&this._ocApplyTypography(wv),this._ocApplyZoom&&this._ocApplyZoom(),'
    'this._ocEnsureNeonMedium&&this._ocEnsureNeonMedium(!1,wv),this.webview===wv&&this.applyWebviewTheme&&this.applyWebviewTheme()});'
    'let onNav=ev=>{if(this.webview===wv&&ev&&typeof ev.url=="string"&&/^https?:\\/\\//i.test(ev.url))this.activeUrl=ev.url;'
    'this.lastInteractedAt=Date.now(),wv.executeJavaScript&&wv.executeJavaScript(Pe()),'
    'this._ocApplyTypography&&this._ocApplyTypography(wv),this._ocApplyZoom&&this._ocApplyZoom(),'
    'this._ocEnsureNeonMedium&&this._ocEnsureNeonMedium(!1,wv),this.webview===wv&&this.applyWebviewTheme&&this.applyWebviewTheme(),this.webview===wv&&this.updateNavButtons&&this.updateNavButtons()};'
    'wv.addEventListener("did-navigate",onNav),wv.addEventListener("did-navigate-in-page",onNav)}),'
    '(typeof ResizeObserver!="undefined"&&this.hostEl&&('
    'this._ocZoomObs&&this._ocZoomObs.disconnect(),'
    'this._ocZoomObs=new ResizeObserver(()=>this._ocApplyZoom&&this._ocApplyZoom()),'
    'this._ocZoomObs.observe(this.hostEl))),'
    'e.addEventListener("dom-ready",()=>{var t;e._ocReady=!0,this.webviewReady=!0,'
    'this.clearLoadWatchdog(),this.setLoading(!1),(t=this.fallbackEl)==null||t.hide(),'
    'this.lastInteractedAt=Date.now(),e.executeJavaScript&&(e.executeJavaScript(Le()),'
    'e.executeJavaScript(Pe())),this._ocApplyTypography&&this._ocApplyTypography(e),'
    'this._ocApplyZoom&&this._ocApplyZoom(),this._ocEnsureNeonMedium&&this._ocEnsureNeonMedium(!1,e),this.applyWebviewTheme(),this.updateNavButtons(),'
    'this.pendingText&&this.flushPendingText()})'
)


OLD_DOM_READY_V29 = (
    'e.addEventListener("mouseenter",()=>{activeDocument.activeElement!==e&&e.focus()}),'
    '(this._ocApplyZoom=()=>{try{'
    'let pf=this._ocLoadPrefs?this._ocLoadPrefs():{zoomMode:"auto",zoomManual:.9};'
    'let z=1;if(pf.zoomMode==="manual"){z=Math.max(.7,Math.min(1.3,Number(pf.zoomManual)||.9))}'
    'else{let w=(this.hostEl&&this.hostEl.clientWidth)||0;if(!w)return;z=w<330?.78:w<400?.83:w<480?.88:w<560?.94:1}'
    'let wvs=new Set();this.webview&&wvs.add(this.webview);'
    'Array.isArray(this._ocTabs)&&this._ocTabs.forEach(tb=>{tb&&tb.webview&&wvs.add(tb.webview)});'
    'wvs.forEach(wv=>{try{if((wv._ocReady||(wv===this.webview&&this.webviewReady))&&typeof wv.setZoomFactor=="function")wv.setZoomFactor(z)}catch(_e){}})'
    '}catch(_err){}}),'
    '(this._ocSetupExtraWebview=wv=>{if(!wv||wv._ocExtraBound)return;wv._ocExtraBound=!0;'
    'wv.addEventListener("mouseenter",()=>{activeDocument.activeElement!==wv&&wv.focus()});'
    'let applyWv=()=>{wv._ocReady=!0;this.lastInteractedAt=Date.now();'
    'wv.executeJavaScript&&(wv.executeJavaScript(Le()),wv.executeJavaScript(Pe()));'
    'this.applyWebviewTheme&&this.applyWebviewTheme(wv);'
    'this._ocApplyTypography&&this._ocApplyTypography(wv);this._ocApplyZoom&&this._ocApplyZoom();'
    'this._ocEnsureNeonMedium&&this._ocEnsureNeonMedium(!1,wv)};'
    'wv.addEventListener("dom-ready",()=>{if(this.webview===wv){this.webviewReady=!0,this.clearLoadWatchdog(),this.setLoading(!1),this.updateNavButtons()}'
    'applyWv();setTimeout(()=>{try{applyWv()}catch(_e){}},900)});'
    'wv.addEventListener("did-finish-load",()=>{applyWv()});'
    'let onNav=ev=>{if(this.webview===wv&&ev&&typeof ev.url=="string"&&/^https?:\\/\\//i.test(ev.url))this.activeUrl=ev.url;'
    'applyWv();this.webview===wv&&this.updateNavButtons&&this.updateNavButtons()};'
    'wv.addEventListener("did-navigate",onNav),wv.addEventListener("did-navigate-in-page",onNav)}),'
    '(typeof ResizeObserver!="undefined"&&this.hostEl&&('
    'this._ocZoomObs&&this._ocZoomObs.disconnect(),'
    'this._ocZoomObs=new ResizeObserver(()=>this._ocApplyZoom&&this._ocApplyZoom()),'
    'this._ocZoomObs.observe(this.hostEl))),'
    'e.addEventListener("dom-ready",()=>{var t;e._ocReady=!0,this.webviewReady=!0,'
    'this.clearLoadWatchdog(),this.setLoading(!1),(t=this.fallbackEl)==null||t.hide(),'
    'this.lastInteractedAt=Date.now(),e.executeJavaScript&&(e.executeJavaScript(Le()),'
    'e.executeJavaScript(Pe())),this.applyWebviewTheme(e),this._ocApplyTypography&&this._ocApplyTypography(e),'
    'this._ocApplyZoom&&this._ocApplyZoom(),this._ocEnsureNeonMedium&&this._ocEnsureNeonMedium(!1,e),this.updateNavButtons(),'
    'this.pendingText&&this.flushPendingText()})'
)

NEW_DOM_READY = (
    'this._ocBindFastMask&&this._ocBindFastMask(e),'
    'e.addEventListener("mouseenter",()=>{activeDocument.activeElement!==e&&e.focus()}),'
    '(this._ocApplyZoom=()=>{try{'
    'let pf=this._ocLoadPrefs?this._ocLoadPrefs():{zoomMode:"auto",zoomManual:.9};'
    'let z=1;if(pf.zoomMode==="manual"){z=Math.max(.7,Math.min(1.3,Number(pf.zoomManual)||.9))}'
    'else{let w=(this.hostEl&&this.hostEl.clientWidth)||0;if(!w)return;z=w<330?.78:w<400?.83:w<480?.88:w<560?.94:1}'
    'let wvs=new Set();this.webview&&wvs.add(this.webview);'
    'Array.isArray(this._ocTabs)&&this._ocTabs.forEach(tb=>{tb&&tb.webview&&wvs.add(tb.webview)});'
    'wvs.forEach(wv=>{try{if((wv._ocReady||(wv===this.webview&&this.webviewReady))&&typeof wv.setZoomFactor=="function")wv.setZoomFactor(z)}catch(_e){}})'
    '}catch(_err){}}),'
    '(this._ocSetupExtraWebview=wv=>{if(!wv||wv._ocExtraBound)return;wv._ocExtraBound=!0;'
    'this._ocBindFastMask&&this._ocBindFastMask(wv);'
    'wv.addEventListener("mouseenter",()=>{activeDocument.activeElement!==wv&&wv.focus()});'
    'let applyWv=()=>{wv._ocReady=!0;this.lastInteractedAt=Date.now();'
    'wv.executeJavaScript&&(wv.executeJavaScript(Le()),wv.executeJavaScript(Pe()));'
    'this.applyWebviewTheme&&this.applyWebviewTheme(wv);'
    'this._ocApplyTypography&&this._ocApplyTypography(wv);this._ocApplyZoom&&this._ocApplyZoom();'
    'setTimeout(()=>{try{this._ocEnsureNeonMedium&&this._ocEnsureNeonMedium(!1,wv)}catch(_err){}},700)};'
    'wv.addEventListener("dom-ready",()=>{if(this.webview===wv){this.webviewReady=!0,this.clearLoadWatchdog(),this.setLoading(!1),this.updateNavButtons()}'
    'applyWv();setTimeout(()=>{try{applyWv()}catch(_e){}},900)});'
    'wv.addEventListener("did-finish-load",()=>{applyWv()});'
    'let onNavFull=ev=>{if(this.webview===wv&&ev&&typeof ev.url=="string"&&/^https?:\\/\\//i.test(ev.url))this.activeUrl=ev.url;'
    'applyWv();this.webview===wv&&this.updateNavButtons&&this.updateNavButtons()};'
    'let onNavInPage=ev=>{if(this.webview===wv&&ev&&typeof ev.url=="string"&&/^https?:\\/\\//i.test(ev.url))this.activeUrl=ev.url;'
    'this.lastInteractedAt=Date.now();this._ocApplyZoom&&this._ocApplyZoom();'
    'setTimeout(()=>{try{this._ocEnsureNeonMedium&&this._ocEnsureNeonMedium(!1,wv)}catch(_err){}},700);'
    'this.webview===wv&&this.updateNavButtons&&this.updateNavButtons()};'
    'wv.addEventListener("did-navigate",onNavFull),wv.addEventListener("did-navigate-in-page",onNavInPage)}),'
    '(typeof ResizeObserver!="undefined"&&this.hostEl&&('
    'this._ocZoomObs&&this._ocZoomObs.disconnect(),'
    'this._ocZoomObs=new ResizeObserver(()=>this._ocApplyZoom&&this._ocApplyZoom()),'
    'this._ocZoomObs.observe(this.hostEl))),'
    'e.addEventListener("dom-ready",()=>{var t;e._ocReady=!0,this.webviewReady=!0,'
    'this.clearLoadWatchdog(),this.setLoading(!1),(t=this.fallbackEl)==null||t.hide(),'
    'this.lastInteractedAt=Date.now(),e.executeJavaScript&&(e.executeJavaScript(Le()),'
    'e.executeJavaScript(Pe())),this.applyWebviewTheme(e),this._ocApplyTypography&&this._ocApplyTypography(e),'
    'this._ocApplyZoom&&this._ocApplyZoom(),setTimeout(()=>{try{this._ocEnsureNeonMedium&&this._ocEnsureNeonMedium(!1,e)}catch(_err){}},700),this.updateNavButtons(),'
    'this.pendingText&&this.flushPendingText()})'
)
OLD_DID_NAV_RAW = (
    'e.addEventListener("did-navigate",()=>{this.lastInteractedAt=Date.now(),'
    'e.executeJavaScript&&e.executeJavaScript(Pe()),this.applyWebviewTheme(),this.updateNavButtons()}),'
    'e.addEventListener("did-navigate-in-page",()=>{this.lastInteractedAt=Date.now(),'
    'e.executeJavaScript&&e.executeJavaScript(Pe()),this.applyWebviewTheme(),this.updateNavButtons()})'
)

OLD_DID_NAV_V24 = (
    'e.addEventListener("did-navigate",ev=>{ev&&typeof ev.url=="string"&&/^https?:\\/\\//i.test(ev.url)&&(this.activeUrl=ev.url),this.lastInteractedAt=Date.now(),'
    'e.executeJavaScript&&e.executeJavaScript(Pe()),this._ocApplyZoom&&this._ocApplyZoom(),this.applyWebviewTheme(),this.updateNavButtons()}),'
    'e.addEventListener("did-navigate-in-page",ev=>{ev&&typeof ev.url=="string"&&/^https?:\\/\\//i.test(ev.url)&&(this.activeUrl=ev.url),this.lastInteractedAt=Date.now(),'
    'e.executeJavaScript&&e.executeJavaScript(Pe()),this._ocApplyZoom&&this._ocApplyZoom(),this.applyWebviewTheme(),this.updateNavButtons()})'
)

OLD_DID_NAV_V25 = (
    'e.addEventListener("did-navigate",ev=>{ev&&typeof ev.url=="string"&&/^https?:\\/\\//i.test(ev.url)&&(this.activeUrl=ev.url),this.lastInteractedAt=Date.now(),'
    'e.executeJavaScript&&e.executeJavaScript(Pe()),this._ocApplyTypography&&this._ocApplyTypography(),this._ocApplyZoom&&this._ocApplyZoom(),this.applyWebviewTheme(),this.updateNavButtons()}),'
    'e.addEventListener("did-navigate-in-page",ev=>{ev&&typeof ev.url=="string"&&/^https?:\\/\\//i.test(ev.url)&&(this.activeUrl=ev.url),this.lastInteractedAt=Date.now(),'
    'e.executeJavaScript&&e.executeJavaScript(Pe()),this._ocApplyTypography&&this._ocApplyTypography(),this._ocApplyZoom&&this._ocApplyZoom(),this.applyWebviewTheme(),this.updateNavButtons()})'
)

OLD_DID_NAV_V29 = (
    'e.addEventListener("did-navigate",ev=>{ev&&typeof ev.url=="string"&&/^https?:\\/\\//i.test(ev.url)&&(this.activeUrl=ev.url),this.lastInteractedAt=Date.now(),'
    'e.executeJavaScript&&e.executeJavaScript(Pe()),this._ocApplyTypography&&this._ocApplyTypography(),this._ocApplyZoom&&this._ocApplyZoom(),this._ocEnsureNeonMedium&&this._ocEnsureNeonMedium(),this.applyWebviewTheme(),this.updateNavButtons()}),'
    'e.addEventListener("did-navigate-in-page",ev=>{ev&&typeof ev.url=="string"&&/^https?:\\/\\//i.test(ev.url)&&(this.activeUrl=ev.url),this.lastInteractedAt=Date.now(),'
    'e.executeJavaScript&&e.executeJavaScript(Pe()),this._ocApplyTypography&&this._ocApplyTypography(),this._ocApplyZoom&&this._ocApplyZoom(),this._ocEnsureNeonMedium&&this._ocEnsureNeonMedium(),this.applyWebviewTheme(),this.updateNavButtons()})'
)

NEW_DID_NAV = (
    'e.addEventListener("did-navigate",ev=>{ev&&typeof ev.url=="string"&&/^https?:\\/\\//i.test(ev.url)&&(this.activeUrl=ev.url),this.lastInteractedAt=Date.now(),'
    'e.executeJavaScript&&e.executeJavaScript(Pe()),this._ocApplyTypography&&this._ocApplyTypography(),this._ocApplyZoom&&this._ocApplyZoom(),setTimeout(()=>{try{this._ocEnsureNeonMedium&&this._ocEnsureNeonMedium(!1,e)}catch(_err){}},700),this.applyWebviewTheme(),this.updateNavButtons()}),'
    'e.addEventListener("did-navigate-in-page",ev=>{ev&&typeof ev.url=="string"&&/^https?:\\/\\//i.test(ev.url)&&(this.activeUrl=ev.url),this.lastInteractedAt=Date.now(),'
    'this._ocApplyZoom&&this._ocApplyZoom(),setTimeout(()=>{try{this._ocEnsureNeonMedium&&this._ocEnsureNeonMedium(!1,e)}catch(_err){}},700),this.updateNavButtons()})'
)

OLD_APPLY_MODE = (
    'this.webview&&this.webview.src!==this.activeUrl&&(this.webviewReady=!1,this.setLoading(!0),(O=this.fallbackEl)==null||O.hide(),this.webview.src=this.activeUrl)'
)

NEW_APPLY_MODE = (
    'this.webview&&this.webview.src!==this.activeUrl&&(!this.webview.src||F(this.webview.src)!==F(this.activeUrl))&&(this.webviewReady=!1,this.setLoading(!0),(O=this.fallbackEl)==null||O.hide(),this.webview.src=this.activeUrl)'
)

OLD_ACTIVATE_VIEW = (
    'async activateView(){let e=this.app.workspace.getLeavesOfType(_)[0],t=e!=null?e:this.app.workspace.getRightLeaf(!1);t&&(await t.setViewState({type:_,active:!0}),this.app.workspace.revealLeaf(t))}'
)

NEW_ACTIVATE_VIEW = (
    'async activateView(){let e=this.app.workspace.getLeavesOfType(_)[0];if(e){this.app.workspace.revealLeaf(e);return}let t=this.app.workspace.getRightLeaf(!1);t&&(await t.setViewState({type:_,active:!0}),this.app.workspace.revealLeaf(t))}'
)

OLD_TOGGLE_VIEW = (
    'async toggleView(){let e=this.app.workspace.getLeavesOfType(_)[0];if(e){e.detach();return}await this.activateView()}'
)

OLD_TOGGLE_VIEW_V29 = (
    'async toggleView(){let e=this.app.workspace.getLeavesOfType(_)[0];if(e){let r=this.app.workspace.rightSplit,p=e.parent,v=!!(r&&!r.collapsed&&p&&Array.isArray(p.children)&&p.children[p.currentTab]===e);if(v){r.collapse();return}r&&r.collapsed&&r.expand(),this.app.workspace.revealLeaf(e);return}await this.activateView()}'
)

OLD_TOGGLE_VIEW_V29_B = (
    'async toggleView(){let e=this.app.workspace.getLeavesOfType(_)[0];if(e){let r=this.app.workspace.rightSplit,p=e.parent,v=!!(r&&!r.collapsed&&p&&Array.isArray(p.children)&&p.children[p.currentTab]===e);if(v){r.collapse(),window.requestAnimationFrame(()=>{this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()});return}r&&r.collapsed&&r.expand(),this.app.workspace.revealLeaf(e),window.requestAnimationFrame(()=>{this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()});return}await this.activateView(),window.requestAnimationFrame(()=>{this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()})}'
)

NEW_TOGGLE_VIEW = (
    'async toggleView(){let e=this.app.workspace.getLeavesOfType(_)[0];if(e){let pop=e.containerEl&&e.containerEl.closest&&e.containerEl.closest(".hover-popover.hover-editor");if(pop){try{e.detach()}catch(_e){}await this.activateView(),window.requestAnimationFrame(()=>{this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()});return}let r=this.app.workspace.rightSplit,p=e.parent,v=!!(r&&!r.collapsed&&p&&Array.isArray(p.children)&&p.children[p.currentTab]===e);if(v){r.collapse(),window.requestAnimationFrame(()=>{this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()});return}r&&r.collapsed&&r.expand(),this.app.workspace.revealLeaf(e),window.requestAnimationFrame(()=>{this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()});return}await this.activateView(),window.requestAnimationFrame(()=>{this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()})}'
)

OLD_ONLOAD_TAIL = (
    'this.app.workspace.onLayoutReady(()=>{this.showInstallOrUpdateModal()})}'
)

NEW_ONLOAD_TAIL = (
    'this.app.workspace.onLayoutReady(()=>{this.showInstallOrUpdateModal()}),'
    'this.registerEvent(this.app.workspace.on("layout-change",()=>{this._ocSyncHeaderButtons()})),'
    'this.registerEvent(this.app.workspace.on("active-leaf-change",()=>{this._ocSyncHeaderButtons()})),'
    'this.app.workspace.onLayoutReady(()=>{this._ocSyncHeaderButtons()})}'
)

OLD_ONUNLOAD = (
    'onunload(){var e;this.pluginActive=!1,(e=this.chatHistory)==null||e.saveStoreNow()}'
)

OLD_ONUNLOAD_V29 = (
    'onunload(){var e;this.pluginActive=!1,this._ocRemoveHeaderButtons(),(e=this.chatHistory)==null||e.saveStoreNow()}'
    '_ocIsViewVisible(){let r=this.app.workspace.rightSplit;return this.app.workspace.getLeavesOfType(_).some(l=>!(l.getRoot()===r&&r&&r.collapsed)&&Boolean(l.view&&l.view.containerEl&&l.view.containerEl.offsetParent))}'
    '_ocSyncHeaderButtons(){let active=this._ocIsViewVisible(),root=this.app.workspace.rootSplit;this.app.workspace.iterateAllLeaves(leaf=>{if(leaf.getRoot()!==root)return;if(!(leaf.view instanceof Z.FileView))return;let actionsEl=leaf.view.containerEl&&leaf.view.containerEl.querySelector(".view-header > .view-actions");if(!actionsEl)return;let btn=actionsEl.querySelector(".oc-header-toggle-btn");if(!btn){btn=actionsEl.ownerDocument.createElement("button"),btn.type="button",btn.className="clickable-icon view-action oc-header-toggle-btn",btn.setAttribute("aria-label","打开/切换 OmniChat"),Z.setIcon(btn,"messages-square"),btn.addEventListener("click",ev=>{ev.preventDefault(),ev.stopPropagation(),void this.toggleView()});let readingBtn=Array.from(actionsEl.children).find(el=>{let lbl=(el.getAttribute("aria-label")||"").toLowerCase();return/阅读|编辑|reading|editing|preview|source/.test(lbl)});readingBtn?actionsEl.insertBefore(btn,readingBtn):actionsEl.firstChild?actionsEl.insertBefore(btn,actionsEl.firstChild):actionsEl.appendChild(btn)}btn.classList.toggle("is-active",active)})}'
    '_ocRemoveHeaderButtons(){let seen=new Set,rm=doc=>{if(!doc||seen.has(doc))return;seen.add(doc);for(let el of doc.querySelectorAll(".oc-header-toggle-btn"))el.remove()};rm(document),this.app.workspace.iterateAllLeaves(leaf=>{rm(leaf.view&&leaf.view.containerEl&&leaf.view.containerEl.ownerDocument)})}'
)

OLD_ONUNLOAD_V29_HOVER = (
    'onunload(){var e;this.pluginActive=!1,this._ocRemoveHeaderButtons(),(e=this.chatHistory)==null||e.saveStoreNow()}'
    '_ocFindHoverPopover(){let he=this.app.plugins&&this.app.plugins.plugins&&this.app.plugins.plugins["obsidian-hover-editor"];let leaves=this.app.workspace.getLeavesOfType(_);for(let lf of leaves){let popEl=lf.containerEl&&lf.containerEl.closest&&lf.containerEl.closest(".hover-popover.hover-editor");if(popEl){let popObj=he&&Array.isArray(he.activePopovers)?he.activePopovers.find(p=>p&&p.hoverEl===popEl):null;return{leaf:lf,popEl,popObj,he}}}return null}'
    'async toggleHoverView(){let he=this.app.plugins&&this.app.plugins.plugins&&this.app.plugins.plugins["obsidian-hover-editor"];if(!he||typeof he.spawnPopover!="function")return this.toggleView();let found=this._ocFindHoverPopover();if(found){let{leaf,popEl,popObj}=found,isHidden=popEl.style.display==="none"||popEl.classList.contains("is-minimized");if(isHidden){popEl.style.display="",popEl.classList.contains("is-minimized")&&popObj&&typeof popObj.toggleMinimized=="function"&&popObj.toggleMinimized(),popObj&&typeof popObj.activate=="function"&&popObj.activate(),this.app.workspace.setActiveLeaf(leaf,{focus:!0})}else{popEl.style.display="none"}window.requestAnimationFrame(()=>{this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()});return}let existing=this.app.workspace.getLeavesOfType(_)[0],targetLeaf=null;if(existing&&typeof he.convertLeafToPopover=="function"){he.convertLeafToPopover(existing),targetLeaf=existing}else{targetLeaf=he.spawnPopover(void 0,()=>{targetLeaf&&this.app.workspace.setActiveLeaf(targetLeaf,{focus:!0})}),targetLeaf&&await targetLeaf.setViewState({type:_,active:!0})}let placePopover=()=>{try{let f=this._ocFindHoverPopover();if(!f)return;f.popObj&&(f.popObj._heForceProfile="omnichat",typeof f.popObj._heApplyProfileDimensions=="function"&&f.popObj._heApplyProfileDimensions("omnichat",!0));let el=f.popEl,vw=window.innerWidth||1440,vh=window.innerHeight||900,rect=el.getBoundingClientRect(),w=rect.width||Math.round(vw*.38),h=rect.height||Math.round(vh*.82);el.style.left=Math.max(16,Math.round(vw-w-20))+"px",el.style.top=Math.max(48,Math.round((vh-h)/2))+"px",f.popObj&&typeof f.popObj.activate=="function"&&f.popObj.activate(),this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()}catch(_e){}};window.requestAnimationFrame(placePopover),setTimeout(placePopover,120)}'
    '_ocIsViewVisible(){let r=this.app.workspace.rightSplit;return this.app.workspace.getLeavesOfType(_).some(l=>{let popEl=l.containerEl&&l.containerEl.closest&&l.containerEl.closest(".hover-popover.hover-editor");if(popEl)return popEl.style.display!=="none"&&!popEl.classList.contains("is-minimized");return!(l.getRoot()===r&&r&&r.collapsed)&&Boolean(l.view&&l.view.containerEl&&l.view.containerEl.offsetParent)})}'
    '_ocSyncHeaderButtons(){let active=this._ocIsViewVisible(),root=this.app.workspace.rootSplit;this.app.workspace.iterateAllLeaves(leaf=>{if(leaf.getRoot()!==root)return;if(!(leaf.view instanceof Z.FileView))return;let actionsEl=leaf.view.containerEl&&leaf.view.containerEl.querySelector(".view-header > .view-actions");if(!actionsEl)return;let btn=actionsEl.querySelector(".oc-header-toggle-btn");if(!btn){btn=actionsEl.ownerDocument.createElement("button"),btn.type="button",btn.className="clickable-icon view-action oc-header-toggle-btn",btn.setAttribute("aria-label","悬浮窗打开/收起 OmniChat（Option+点击 切换右侧栏）"),Z.setIcon(btn,"messages-square"),btn.addEventListener("click",ev=>{ev.preventDefault(),ev.stopPropagation(),ev.altKey?void this.toggleView():void this.toggleHoverView()}),btn.addEventListener("contextmenu",ev=>{ev.preventDefault(),ev.stopPropagation(),void this.toggleView()});let readingBtn=Array.from(actionsEl.children).find(el=>{let lbl=(el.getAttribute("aria-label")||"").toLowerCase();return/阅读|编辑|reading|editing|preview|source/.test(lbl)});readingBtn?actionsEl.insertBefore(btn,readingBtn):actionsEl.firstChild?actionsEl.insertBefore(btn,actionsEl.firstChild):actionsEl.appendChild(btn)}btn.classList.toggle("is-active",active)})}'
    '_ocRemoveHeaderButtons(){let seen=new Set,rm=doc=>{if(!doc||seen.has(doc))return;seen.add(doc);for(let el of doc.querySelectorAll(".oc-header-toggle-btn"))el.remove()};rm(document),this.app.workspace.iterateAllLeaves(leaf=>{rm(leaf.view&&leaf.view.containerEl&&leaf.view.containerEl.ownerDocument)})}'
)

OLD_ONUNLOAD_V29_HOVER_RELEASE = (
    'onunload(){var e;this.pluginActive=!1,this._ocRemoveHeaderButtons(),(e=this.chatHistory)==null||e.saveStoreNow()}'
    '_ocFindHoverPopover(){let he=this.app.plugins&&this.app.plugins.plugins&&this.app.plugins.plugins["obsidian-hover-editor"];let leaves=this.app.workspace.getLeavesOfType(_);for(let lf of leaves){let popEl=lf.containerEl&&lf.containerEl.closest&&lf.containerEl.closest(".hover-popover.hover-editor");if(popEl){let popObj=he&&Array.isArray(he.activePopovers)?he.activePopovers.find(p=>p&&p.hoverEl===popEl):null;return{leaf:lf,popEl,popObj,he}}}return null}'
    'async toggleHoverView(){let he=this.app.plugins&&this.app.plugins.plugins&&this.app.plugins.plugins["obsidian-hover-editor"];if(!he||typeof he.spawnPopover!="function")return this.toggleView();let found=this._ocFindHoverPopover();if(found){let{leaf,popEl,popObj}=found,isHidden=popEl.style.display==="none"||popEl.classList.contains("is-minimized");if(isHidden){popEl.style.display="",popEl.classList.contains("is-minimized")&&popObj&&typeof popObj.toggleMinimized=="function"&&popObj.toggleMinimized(),popObj&&typeof popObj.activate=="function"&&popObj.activate(),this.app.workspace.setActiveLeaf(leaf,{focus:!0})}else{popEl.style.display="none";try{let ws=this.app.workspace,act=ws.activeLeaf;if(act===leaf||(act&&act.containerEl&&popEl.contains(act.containerEl))){let mr=ws.getMostRecentLeaf&&ws.getMostRecentLeaf(ws.rootSplit);mr&&ws.setActiveLeaf(mr,{focus:!1})}}catch(_e){}}window.requestAnimationFrame(()=>{this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()});return}let existing=this.app.workspace.getLeavesOfType(_)[0],targetLeaf=null;if(existing&&typeof he.convertLeafToPopover=="function"){he.convertLeafToPopover(existing),targetLeaf=existing}else{targetLeaf=he.spawnPopover(void 0,()=>{targetLeaf&&this.app.workspace.setActiveLeaf(targetLeaf,{focus:!0})}),targetLeaf&&await targetLeaf.setViewState({type:_,active:!0})}let placePopover=()=>{try{let f=this._ocFindHoverPopover();if(!f)return;f.popObj&&(f.popObj._heForceProfile="omnichat",typeof f.popObj._heApplyProfileDimensions=="function"&&f.popObj._heApplyProfileDimensions("omnichat",!0));let el=f.popEl,vw=window.innerWidth||1440,vh=window.innerHeight||900,rect=el.getBoundingClientRect(),w=rect.width||Math.round(vw*.38),h=rect.height||Math.round(vh*.82);el.style.left=Math.max(16,Math.round(vw-w-20))+"px",el.style.top=Math.max(48,Math.round((vh-h)/2))+"px",f.popObj&&typeof f.popObj.activate=="function"&&f.popObj.activate(),this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()}catch(_e){}};window.requestAnimationFrame(placePopover),setTimeout(placePopover,120)}'
    '_ocIsViewVisible(){let r=this.app.workspace.rightSplit;return this.app.workspace.getLeavesOfType(_).some(l=>{let popEl=l.containerEl&&l.containerEl.closest&&l.containerEl.closest(".hover-popover.hover-editor");if(popEl)return popEl.style.display!=="none"&&!popEl.classList.contains("is-minimized");return!(l.getRoot()===r&&r&&r.collapsed)&&Boolean(l.view&&l.view.containerEl&&l.view.containerEl.offsetParent)})}'
    '_ocSyncHeaderButtons(){let active=this._ocIsViewVisible(),root=this.app.workspace.rootSplit;this.app.workspace.iterateAllLeaves(leaf=>{if(leaf.getRoot()!==root)return;if(!(leaf.view instanceof Z.FileView))return;let actionsEl=leaf.view.containerEl&&leaf.view.containerEl.querySelector(".view-header > .view-actions");if(!actionsEl)return;let btn=actionsEl.querySelector(".oc-header-toggle-btn");if(!btn){btn=actionsEl.ownerDocument.createElement("button"),btn.type="button",btn.className="clickable-icon view-action oc-header-toggle-btn",btn.setAttribute("aria-label","悬浮窗打开/收起 OmniChat（Option+点击 切换右侧栏）"),Z.setIcon(btn,"messages-square"),btn.addEventListener("click",ev=>{ev.preventDefault(),ev.stopPropagation(),ev.altKey?void this.toggleView():void this.toggleHoverView()}),btn.addEventListener("contextmenu",ev=>{ev.preventDefault(),ev.stopPropagation(),void this.toggleView()});let readingBtn=Array.from(actionsEl.children).find(el=>{let lbl=(el.getAttribute("aria-label")||"").toLowerCase();return/阅读|编辑|reading|editing|preview|source/.test(lbl)});readingBtn?actionsEl.insertBefore(btn,readingBtn):actionsEl.firstChild?actionsEl.insertBefore(btn,actionsEl.firstChild):actionsEl.appendChild(btn)}btn.classList.toggle("is-active",active)})}'
    '_ocRemoveHeaderButtons(){let seen=new Set,rm=doc=>{if(!doc||seen.has(doc))return;seen.add(doc);for(let el of doc.querySelectorAll(".oc-header-toggle-btn"))el.remove()};rm(document),this.app.workspace.iterateAllLeaves(leaf=>{rm(leaf.view&&leaf.view.containerEl&&leaf.view.containerEl.ownerDocument)})}'
)

OLD_ONUNLOAD_V29_HOVER_SAFE = (
    'onunload(){var e;this.pluginActive=!1,this._ocRemoveHeaderButtons(),(e=this.chatHistory)==null||e.saveStoreNow()}'
    '_ocFindHoverPopover(){let he=this.app.plugins&&this.app.plugins.plugins&&this.app.plugins.plugins["obsidian-hover-editor"];let leaves=this.app.workspace.getLeavesOfType(_);for(let lf of leaves){let popEl=lf.containerEl&&lf.containerEl.closest&&lf.containerEl.closest(".hover-popover.hover-editor");if(popEl){let popObj=he&&Array.isArray(he.activePopovers)?he.activePopovers.find(p=>p&&p.hoverEl===popEl):null;return{leaf:lf,popEl,popObj,he}}}return null}'
    'async toggleHoverView(){let he=this.app.plugins&&this.app.plugins.plugins&&this.app.plugins.plugins["obsidian-hover-editor"];if(!he||typeof he.spawnPopover!="function")return this.toggleView();let found=this._ocFindHoverPopover();if(found){let{leaf,popEl,popObj}=found,isHidden=popEl.style.display==="none"||popEl.classList.contains("is-minimized");if(isHidden){popEl.style.display="",popEl.classList.contains("is-minimized")&&popObj&&typeof popObj.toggleMinimized=="function"&&popObj.toggleMinimized(),popObj&&typeof popObj.activate=="function"&&popObj.activate(),this.app.workspace.setActiveLeaf(leaf,{focus:!0})}else{popEl.style.display="none";try{let ws=this.app.workspace,act=ws.activeLeaf;if(act===leaf||(act&&act.containerEl&&popEl.contains(act.containerEl))){let best=null,bestVis=null;ws.iterateAllLeaves(lf=>{if(!lf||lf===leaf)return;if(lf.containerEl&&lf.containerEl.closest&&lf.containerEl.closest(".hover-popover"))return;if(lf.getRoot&&lf.getRoot()!==ws.rootSplit)return;let p=lf.parent,vis=p&&Array.isArray(p.children)&&p.children[p.currentTab]===lf;if(vis&&(!bestVis||(lf.activeTime||0)>(bestVis.activeTime||0)))bestVis=lf;if(!best||(lf.activeTime||0)>(best.activeTime||0))best=lf});let mr=bestVis||best;mr&&ws.setActiveLeaf(mr,{focus:!1})}}catch(_e){}}window.requestAnimationFrame(()=>{this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()});return}let existing=this.app.workspace.getLeavesOfType(_)[0],targetLeaf=null;if(existing&&typeof he.convertLeafToPopover=="function"){he.convertLeafToPopover(existing),targetLeaf=existing}else{targetLeaf=he.spawnPopover(void 0,()=>{targetLeaf&&this.app.workspace.setActiveLeaf(targetLeaf,{focus:!0})}),targetLeaf&&await targetLeaf.setViewState({type:_,active:!0})}let placePopover=()=>{try{let f=this._ocFindHoverPopover();if(!f)return;f.popObj&&(f.popObj._heForceProfile="omnichat",typeof f.popObj._heApplyProfileDimensions=="function"&&f.popObj._heApplyProfileDimensions("omnichat",!0));let el=f.popEl,vw=window.innerWidth||1440,vh=window.innerHeight||900,rect=el.getBoundingClientRect(),w=rect.width||Math.round(vw*.38),h=rect.height||Math.round(vh*.82);el.style.left=Math.max(16,Math.round(vw-w-20))+"px",el.style.top=Math.max(48,Math.round((vh-h)/2))+"px",f.popObj&&typeof f.popObj.activate=="function"&&f.popObj.activate(),this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()}catch(_e){}};window.requestAnimationFrame(placePopover),setTimeout(placePopover,120)}'
    '_ocIsViewVisible(){let r=this.app.workspace.rightSplit;return this.app.workspace.getLeavesOfType(_).some(l=>{let popEl=l.containerEl&&l.containerEl.closest&&l.containerEl.closest(".hover-popover.hover-editor");if(popEl)return popEl.style.display!=="none"&&!popEl.classList.contains("is-minimized");return!(l.getRoot()===r&&r&&r.collapsed)&&Boolean(l.view&&l.view.containerEl&&l.view.containerEl.offsetParent)})}'
    '_ocSyncHeaderButtons(){let active=this._ocIsViewVisible(),root=this.app.workspace.rootSplit;this.app.workspace.iterateAllLeaves(leaf=>{if(leaf.getRoot()!==root)return;if(!(leaf.view instanceof Z.FileView))return;let actionsEl=leaf.view.containerEl&&leaf.view.containerEl.querySelector(".view-header > .view-actions");if(!actionsEl)return;let btn=actionsEl.querySelector(".oc-header-toggle-btn");if(!btn){btn=actionsEl.ownerDocument.createElement("button"),btn.type="button",btn.className="clickable-icon view-action oc-header-toggle-btn",btn.setAttribute("aria-label","悬浮窗打开/收起 OmniChat（Option+点击 切换右侧栏）"),Z.setIcon(btn,"messages-square"),btn.addEventListener("click",ev=>{ev.preventDefault(),ev.stopPropagation(),ev.altKey?void this.toggleView():void this.toggleHoverView()}),btn.addEventListener("contextmenu",ev=>{ev.preventDefault(),ev.stopPropagation(),void this.toggleView()});let readingBtn=Array.from(actionsEl.children).find(el=>{let lbl=(el.getAttribute("aria-label")||"").toLowerCase();return/阅读|编辑|reading|editing|preview|source/.test(lbl)});readingBtn?actionsEl.insertBefore(btn,readingBtn):actionsEl.firstChild?actionsEl.insertBefore(btn,actionsEl.firstChild):actionsEl.appendChild(btn)}btn.classList.toggle("is-active",active)})}'
    '_ocRemoveHeaderButtons(){let seen=new Set,rm=doc=>{if(!doc||seen.has(doc))return;seen.add(doc);for(let el of doc.querySelectorAll(".oc-header-toggle-btn"))el.remove()};rm(document),this.app.workspace.iterateAllLeaves(leaf=>{rm(leaf.view&&leaf.view.containerEl&&leaf.view.containerEl.ownerDocument)})}'
)

OLD_ONUNLOAD_V29_RIGHT_SHORTCUT_A = (
    'onunload(){var e;this.pluginActive=!1,this._ocRemoveHeaderButtons(),(e=this.chatHistory)==null||e.saveStoreNow()}'
    '_ocFindHoverPopover(){let he=this.app.plugins&&this.app.plugins.plugins&&this.app.plugins.plugins["obsidian-hover-editor"];let leaves=this.app.workspace.getLeavesOfType(_);for(let lf of leaves){let popEl=lf.containerEl&&lf.containerEl.closest&&lf.containerEl.closest(".hover-popover.hover-editor");if(popEl){let popObj=he&&Array.isArray(he.activePopovers)?he.activePopovers.find(p=>p&&p.hoverEl===popEl):null;return{leaf:lf,popEl,popObj,he}}}return null}'
    'async toggleHoverView(){let he=this.app.plugins&&this.app.plugins.plugins&&this.app.plugins.plugins["obsidian-hover-editor"];if(!he||typeof he.spawnPopover!="function")return this.toggleView();let found=this._ocFindHoverPopover();if(found){let{leaf,popEl,popObj}=found,isHidden=popEl.style.display==="none"||popEl.classList.contains("is-minimized");if(isHidden){popEl.style.display="",popEl.classList.contains("is-minimized")&&popObj&&typeof popObj.toggleMinimized=="function"&&popObj.toggleMinimized(),popObj&&typeof popObj.activate=="function"&&popObj.activate(),this.app.workspace.setActiveLeaf(leaf,{focus:!0})}else{popEl.style.display="none";try{let ws=this.app.workspace,act=ws.activeLeaf;if(act===leaf||(act&&act.containerEl&&popEl.contains(act.containerEl))){let best=null,bestVis=null;ws.iterateAllLeaves(lf=>{if(!lf||lf===leaf)return;if(lf.containerEl&&lf.containerEl.closest&&lf.containerEl.closest(".hover-popover"))return;if(lf.getRoot&&lf.getRoot()!==ws.rootSplit)return;let p=lf.parent,vis=p&&Array.isArray(p.children)&&p.children[p.currentTab]===lf;if(vis&&(!bestVis||(lf.activeTime||0)>(bestVis.activeTime||0)))bestVis=lf;if(!best||(lf.activeTime||0)>(best.activeTime||0))best=lf});let mr=bestVis||best;mr&&ws.setActiveLeaf(mr,{focus:!1})}}catch(_e){}}window.requestAnimationFrame(()=>{this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()});return}let existing=this.app.workspace.getLeavesOfType(_)[0],targetLeaf=null;if(existing&&typeof he.convertLeafToPopover=="function"){he.convertLeafToPopover(existing),targetLeaf=existing}else{targetLeaf=he.spawnPopover(void 0,()=>{targetLeaf&&this.app.workspace.setActiveLeaf(targetLeaf,{focus:!0})}),targetLeaf&&await targetLeaf.setViewState({type:_,active:!0})}let placePopover=()=>{try{let f=this._ocFindHoverPopover();if(!f)return;f.popObj&&(f.popObj._heForceProfile="omnichat",typeof f.popObj._heApplyProfileDimensions=="function"&&f.popObj._heApplyProfileDimensions("omnichat",!0));let el=f.popEl,vw=window.innerWidth||1440,vh=window.innerHeight||900,rect=el.getBoundingClientRect(),w=rect.width||Math.round(vw*.38),h=rect.height||Math.round(vh*.82);el.style.left=Math.max(16,Math.round(vw-w-20))+"px",el.style.top=Math.max(48,Math.round((vh-h)/2))+"px",f.popObj&&typeof f.popObj.activate=="function"&&f.popObj.activate(),this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()}catch(_e){}};window.requestAnimationFrame(placePopover),setTimeout(placePopover,120)}'
    '_ocIsViewVisible(){let r=this.app.workspace.rightSplit;return this.app.workspace.getLeavesOfType(_).some(l=>{let popEl=l.containerEl&&l.containerEl.closest&&l.containerEl.closest(".hover-popover.hover-editor");if(popEl)return popEl.style.display!=="none"&&!popEl.classList.contains("is-minimized");return!(l.getRoot()===r&&r&&r.collapsed)&&Boolean(l.view&&l.view.containerEl&&l.view.containerEl.offsetParent)})}'
    '_ocSyncRightSidebarShortcut(active){try{let rs=this.app.workspace.rightSplit,container=rs&&rs.containerEl&&rs.containerEl.querySelector(".workspace-tabs .workspace-tab-header-container-inner");if(!container)return;let hasNativeRightLeaf=this.app.workspace.getLeavesOfType(_).some(l=>l&&l.getRoot&&l.getRoot()===rs&&!(l.containerEl&&l.containerEl.closest&&l.containerEl.closest(".hover-popover")));let existing=container.querySelector(".oc-right-sidebar-shortcut");if(hasNativeRightLeaf){existing&&existing.remove();return}if(!existing){existing=container.ownerDocument.createElement("div"),existing.className="workspace-tab-header oc-right-sidebar-shortcut",existing.setAttribute("data-type","aibrowser-chat-view"),existing.setAttribute("aria-label","OmniChat（点击悬浮窗打开/收起 · Option+点击 停靠右侧栏）");let inner=container.ownerDocument.createElement("div");inner.className="workspace-tab-header-inner";let iconEl=container.ownerDocument.createElement("div");iconEl.className="workspace-tab-header-inner-icon",Z.setIcon(iconEl,"messages-square"),inner.appendChild(iconEl),existing.appendChild(inner),existing.addEventListener("click",ev=>{ev.preventDefault(),ev.stopPropagation(),ev.altKey?void this.toggleView():void this.toggleHoverView()}),existing.addEventListener("contextmenu",ev=>{ev.preventDefault(),ev.stopPropagation(),void this.toggleView()}),container.appendChild(existing)}existing.classList.toggle("is-active",active)}catch(_e){}}'
    '_ocSyncHeaderButtons(){let active=this._ocIsViewVisible(),root=this.app.workspace.rootSplit;this._ocSyncRightSidebarShortcut(active);this.app.workspace.iterateAllLeaves(leaf=>{if(leaf.getRoot()!==root)return;if(!(leaf.view instanceof Z.FileView))return;let actionsEl=leaf.view.containerEl&&leaf.view.containerEl.querySelector(".view-header > .view-actions");if(!actionsEl)return;let btn=actionsEl.querySelector(".oc-header-toggle-btn");if(!btn){btn=actionsEl.ownerDocument.createElement("button"),btn.type="button",btn.className="clickable-icon view-action oc-header-toggle-btn",btn.setAttribute("aria-label","悬浮窗打开/收起 OmniChat（Option+点击 切换右侧栏）"),Z.setIcon(btn,"messages-square"),btn.addEventListener("click",ev=>{ev.preventDefault(),ev.stopPropagation(),ev.altKey?void this.toggleView():void this.toggleHoverView()}),btn.addEventListener("contextmenu",ev=>{ev.preventDefault(),ev.stopPropagation(),void this.toggleView()});let readingBtn=Array.from(actionsEl.children).find(el=>{let lbl=(el.getAttribute("aria-label")||"").toLowerCase();return/阅读|编辑|reading|editing|preview|source/.test(lbl)});readingBtn?actionsEl.insertBefore(btn,readingBtn):actionsEl.firstChild?actionsEl.insertBefore(btn,actionsEl.firstChild):actionsEl.appendChild(btn)}btn.classList.toggle("is-active",active)})}'
    '_ocRemoveHeaderButtons(){let seen=new Set,rm=doc=>{if(!doc||seen.has(doc))return;seen.add(doc);for(let el of doc.querySelectorAll(".oc-header-toggle-btn, .oc-right-sidebar-shortcut"))el.remove()};rm(document),this.app.workspace.iterateAllLeaves(leaf=>{rm(leaf.view&&leaf.view.containerEl&&leaf.view.containerEl.ownerDocument)})}'
)

NEW_ONUNLOAD = (
    'onunload(){var e;this.pluginActive=!1,this._ocRemoveHeaderButtons(),(e=this.chatHistory)==null||e.saveStoreNow()}'
    '_ocFindHoverPopover(){let he=this.app.plugins&&this.app.plugins.plugins&&this.app.plugins.plugins["obsidian-hover-editor"];let leaves=this.app.workspace.getLeavesOfType(_);for(let lf of leaves){let popEl=lf.containerEl&&lf.containerEl.closest&&lf.containerEl.closest(".hover-popover.hover-editor");if(popEl){let popObj=he&&Array.isArray(he.activePopovers)?he.activePopovers.find(p=>p&&p.hoverEl===popEl):null;return{leaf:lf,popEl,popObj,he}}}return null}'
    'async toggleHoverView(){let he=this.app.plugins&&this.app.plugins.plugins&&this.app.plugins.plugins["obsidian-hover-editor"];if(!he||typeof he.spawnPopover!="function")return this.toggleView();let found=this._ocFindHoverPopover();if(found){let{leaf,popEl,popObj}=found,isHidden=popEl.style.display==="none"||popEl.classList.contains("is-minimized");if(isHidden){popEl.style.display="",popEl.classList.contains("is-minimized")&&popObj&&typeof popObj.toggleMinimized=="function"&&popObj.toggleMinimized(),popObj&&typeof popObj.activate=="function"&&popObj.activate(),this.app.workspace.setActiveLeaf(leaf,{focus:!0})}else{popEl.style.display="none";try{let ws=this.app.workspace,act=ws.activeLeaf;if(act===leaf||(act&&act.containerEl&&popEl.contains(act.containerEl))){let best=null,bestVis=null;ws.iterateAllLeaves(lf=>{if(!lf||lf===leaf)return;if(lf.containerEl&&lf.containerEl.closest&&lf.containerEl.closest(".hover-popover"))return;if(lf.getRoot&&lf.getRoot()!==ws.rootSplit)return;let p=lf.parent,vis=p&&Array.isArray(p.children)&&p.children[p.currentTab]===lf;if(vis&&(!bestVis||(lf.activeTime||0)>(bestVis.activeTime||0)))bestVis=lf;if(!best||(lf.activeTime||0)>(best.activeTime||0))best=lf});let mr=bestVis||best;mr&&ws.setActiveLeaf(mr,{focus:!1})}}catch(_e){}}window.requestAnimationFrame(()=>{this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()});return}let existing=this.app.workspace.getLeavesOfType(_)[0],targetLeaf=null;if(existing&&typeof he.convertLeafToPopover=="function"){he.convertLeafToPopover(existing),targetLeaf=existing}else{targetLeaf=he.spawnPopover(void 0,()=>{targetLeaf&&this.app.workspace.setActiveLeaf(targetLeaf,{focus:!0})}),targetLeaf&&await targetLeaf.setViewState({type:_,active:!0})}let placePopover=()=>{try{let f=this._ocFindHoverPopover();if(!f)return;f.popObj&&(f.popObj._heForceProfile="omnichat",typeof f.popObj._heApplyProfileDimensions=="function"&&f.popObj._heApplyProfileDimensions("omnichat",!0));let el=f.popEl,vw=window.innerWidth||1440,vh=window.innerHeight||900,rect=el.getBoundingClientRect(),w=rect.width||Math.round(vw*.38),h=rect.height||Math.round(vh*.82);el.style.left=Math.max(16,Math.round(vw-w-20))+"px",el.style.top=Math.max(48,Math.round((vh-h)/2))+"px",f.popObj&&typeof f.popObj.activate=="function"&&f.popObj.activate(),this._ocSyncHeaderButtons&&this._ocSyncHeaderButtons()}catch(_e){}};window.requestAnimationFrame(placePopover),setTimeout(placePopover,120)}'
    '_ocIsViewVisible(){let r=this.app.workspace.rightSplit;return this.app.workspace.getLeavesOfType(_).some(l=>{let popEl=l.containerEl&&l.containerEl.closest&&l.containerEl.closest(".hover-popover.hover-editor");if(popEl)return popEl.style.display!=="none"&&!popEl.classList.contains("is-minimized");return!(l.getRoot()===r&&r&&r.collapsed)&&Boolean(l.view&&l.view.containerEl&&l.view.containerEl.offsetParent)})}'
    '_ocSyncRightSidebarShortcut(active){try{let rs=this.app.workspace.rightSplit,container=rs&&rs.containerEl&&rs.containerEl.querySelector(".workspace-tabs .workspace-tab-header-container-inner");if(!container)return;let hasNativeRightLeaf=this.app.workspace.getLeavesOfType(_).some(l=>l&&l.getRoot&&l.getRoot()===rs&&!(l.containerEl&&l.containerEl.closest&&l.containerEl.closest(".hover-popover")));let existing=container.querySelector(".oc-right-sidebar-shortcut");if(hasNativeRightLeaf){existing&&existing.remove();return}if(!existing){existing=container.ownerDocument.createElement("div"),existing.className="workspace-tab-header oc-right-sidebar-shortcut",existing.setAttribute("data-type","aibrowser-chat-view"),existing.setAttribute("aria-label","OmniChat（点击在右侧栏打开 · Option+点击 悬浮窗打开）");let inner=container.ownerDocument.createElement("div");inner.className="workspace-tab-header-inner";let iconEl=container.ownerDocument.createElement("div");iconEl.className="workspace-tab-header-inner-icon",Z.setIcon(iconEl,"messages-square"),inner.appendChild(iconEl),existing.appendChild(inner),existing.addEventListener("click",ev=>{ev.preventDefault(),ev.stopPropagation(),ev.altKey?void this.toggleHoverView():void this.toggleView()}),existing.addEventListener("contextmenu",ev=>{ev.preventDefault(),ev.stopPropagation(),void this.toggleHoverView()}),container.appendChild(existing)}existing.classList.toggle("is-active",active)}catch(_e){}}'
    '_ocSyncHeaderButtons(){let active=this._ocIsViewVisible(),root=this.app.workspace.rootSplit;this._ocSyncRightSidebarShortcut(active);this.app.workspace.iterateAllLeaves(leaf=>{if(leaf.getRoot()!==root)return;if(!(leaf.view instanceof Z.FileView))return;let actionsEl=leaf.view.containerEl&&leaf.view.containerEl.querySelector(".view-header > .view-actions");if(!actionsEl)return;let btn=actionsEl.querySelector(".oc-header-toggle-btn");if(!btn){btn=actionsEl.ownerDocument.createElement("button"),btn.type="button",btn.className="clickable-icon view-action oc-header-toggle-btn",btn.setAttribute("aria-label","悬浮窗打开/收起 OmniChat（Option+点击 切换右侧栏）"),Z.setIcon(btn,"messages-square"),btn.addEventListener("click",ev=>{ev.preventDefault(),ev.stopPropagation(),ev.altKey?void this.toggleView():void this.toggleHoverView()}),btn.addEventListener("contextmenu",ev=>{ev.preventDefault(),ev.stopPropagation(),void this.toggleView()});let readingBtn=Array.from(actionsEl.children).find(el=>{let lbl=(el.getAttribute("aria-label")||"").toLowerCase();return/阅读|编辑|reading|editing|preview|source/.test(lbl)});readingBtn?actionsEl.insertBefore(btn,readingBtn):actionsEl.firstChild?actionsEl.insertBefore(btn,actionsEl.firstChild):actionsEl.appendChild(btn)}btn.classList.toggle("is-active",active)})}'
    '_ocRemoveHeaderButtons(){let seen=new Set,rm=doc=>{if(!doc||seen.has(doc))return;seen.add(doc);for(let el of doc.querySelectorAll(".oc-header-toggle-btn, .oc-right-sidebar-shortcut"))el.remove()};rm(document),this.app.workspace.iterateAllLeaves(leaf=>{rm(leaf.view&&leaf.view.containerEl&&leaf.view.containerEl.ownerDocument)})}'
)

OLD_DESTROY = (
    'destroyWebview(){var e;this.clearLoadWatchdog(),(e=this.webview)==null||e.remove(),'
    'this.webview=null,this.webviewReady=!1}'
)

OLD_DESTROY_V26 = (
    'destroyWebview(){var e;this.clearLoadWatchdog(),'
    'this._ocZoomObs&&(this._ocZoomObs.disconnect(),this._ocZoomObs=null),'
    '(e=this.webview)==null||e.remove(),this.webview=null,this.webviewReady=!1}'
)

NEW_DESTROY = (
    'destroyWebview(){var e;this.clearLoadWatchdog(),'
    'this._ocZoomObs&&(this._ocZoomObs.disconnect(),this._ocZoomObs=null),'
    'Array.isArray(this._ocTabs)&&(this._ocTabs.forEach(tb=>{try{tb&&tb.webview&&tb.webview!==this.webview&&tb.webview.remove()}catch(_e){}}),this._ocTabs=null),'
    '(e=this.webview)==null||e.remove(),this.webview=null,this.webviewReady=!1}'
)

# --- Live Typography, Display Controls & Auto Neon Medium (Aa button + floating popover) ---
OLD_SERVICE_ROW_TAIL = (
    'this.openExternalBtnEl.addEventListener("click",()=>{var a,l;let i=((l=(a=this.webview)==null?void 0:a.getURL)==null?void 0:l.call(a))||this.activeUrl;i&&this.getWin().open(i)})}'
)

TYPO_INJECT_JS = r'''/* __oc_typo_controls_v3_0 */
(this._ocTypoDefaults={fontPreset:"pingfang",customFont:"",fontSize:14.5,lineHeight:1.72,letterSpacing:.02,pSpacing:.55,fontWeight:400,zoomMode:"auto",zoomManual:.9,applyInput:!0,autoNeonMedium:!0},
this._ocFontPresets=[
  ["pingfang","苹方简体 (PingFang SC)",'"PingFang SC", -apple-system, BlinkMacSystemFont, "Hiragino Sans GB", sans-serif'],
  ["source-han-serif","思源宋体 (与笔记一致)",'"Source Han Serif SC", "思源宋体", "Songti SC", serif'],
  ["songti","宋体 (Songti SC)",'"Songti SC", "STSong", serif'],
  ["kaiti","楷体 (Kaiti SC)",'"Kaiti SC", "STKaiti", serif'],
  ["hiragino","冬青黑体 (Hiragino Sans)",'"Hiragino Sans GB", "PingFang SC", sans-serif'],
  ["fangsong","仿宋 (STFangsong)",'"STFangsong", "FangSong", serif'],
  ["yuanti","圆体 (Yuanti SC)",'"Yuanti SC", "PingFang SC", sans-serif'],
  ["system-sans","系统无衬线 (SF Pro)",'-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif'],
  ["site-default","跟随网页原字体",""],
  ["custom","自定义本机字体…",""]
],
this._ocLoadPrefs=()=>{try{let raw=window.localStorage.getItem("oc_display_prefs_v1");return Object.assign({},this._ocTypoDefaults,raw?JSON.parse(raw):{})}catch(_e){return Object.assign({},this._ocTypoDefaults)}},
this._ocSavePrefs=pf=>{try{window.localStorage.setItem("oc_display_prefs_v1",JSON.stringify(pf))}catch(_e){}},
this._ocBuildTypoCSS=pf=>{
  let ff="";
  if(pf.fontPreset==="custom"){let cf=(pf.customFont||"").trim().replace(/["\\;{}]/g,"");if(cf)ff=`"${cf}", "PingFang SC", sans-serif`}
  else{let found=this._ocFontPresets.find(x=>x[0]===pf.fontPreset);if(found&&found[2])ff=found[2]}
  let fs=Number(pf.fontSize)||14.5,lh=Number(pf.lineHeight)||1.72,ls=Number(pf.letterSpacing)||0,ps=Number(pf.pSpacing)||.55,fw=Number(pf.fontWeight)||400;
  let ufs=Math.max(12,fs-.5),ulh=Math.max(1.38,+(lh-.12).toFixed(2)),ifs=Math.max(12.5,fs-.5);
  let ffRule=ff?`font-family: ${ff} !important;`:"";
  let ffVarRule=ff?`--font-sans: ${ff} !important;`:"";
  let inRule=pf.applyInput?`.ql-editor, rich-textarea .ql-editor, rich-textarea [contenteditable="true"], #prompt-textarea, #prompt-textarea p, #prompt-textarea .ProseMirror, .ProseMirror, textarea { ${ffRule} font-size: ${ifs}px !important; line-height: 1.55 !important; letter-spacing: ${ls}em !important; }`:"";
  return `
:root, html, body {
  ${ffVarRule}
  -webkit-font-smoothing: antialiased !important;
  -moz-osx-font-smoothing: grayscale !important;
  text-rendering: optimizeLegibility !important;
  font-kerning: normal !important;
}
.markdown, .markdown p, .markdown li, .markdown td, .markdown th, .markdown blockquote,
.markdown h1, .markdown h2, .markdown h3, .markdown h4, .markdown h5, .markdown h6,
.markdown span, .markdown strong, .markdown b, .markdown em, .markdown a,
message-content, model-response, .model-response-text, .response-content,
user-query, .query-text,
[data-message-author-role="assistant"], [data-message-author-role="assistant"] p, [data-message-author-role="assistant"] li,
[data-message-author-role="assistant"] td, [data-message-author-role="assistant"] th, [data-message-author-role="assistant"] blockquote,
[data-message-author-role="assistant"] h1, [data-message-author-role="assistant"] h2, [data-message-author-role="assistant"] h3,
[data-message-author-role="assistant"] h4, [data-message-author-role="assistant"] h5, [data-message-author-role="assistant"] h6,
[data-message-author-role="assistant"] span, [data-message-author-role="assistant"] strong, [data-message-author-role="assistant"] b,
[data-message-author-role="user"], [data-message-author-role="user"] .whitespace-pre-wrap, [data-message-author-role="user"] div, [data-message-author-role="user"] p,
article[data-testid^="conversation-turn"] .prose, article[data-testid^="conversation-turn"] .prose *,
.prose, .prose p, .prose li, .prose span, .prose strong, .prose h1, .prose h2, .prose h3, .prose h4 {
  ${ffRule}
}
.markdown, message-content, .model-response-text, .response-content, .prose, [data-message-author-role="assistant"] {
  font-size: ${fs}px !important;
  line-height: ${lh} !important;
  letter-spacing: ${ls}em !important;
  font-weight: ${fw} !important;
}
.markdown p, message-content p, .prose p, [data-message-author-role="assistant"] p {
  font-size: ${fs}px !important;
  line-height: ${lh} !important;
  letter-spacing: ${ls}em !important;
  font-weight: ${fw} !important;
  margin-top: ${ps}em !important;
  margin-bottom: ${ps}em !important;
}
.markdown li, message-content li, .prose li, [data-message-author-role="assistant"] li {
  font-size: ${fs}px !important;
  line-height: ${lh} !important;
  letter-spacing: ${ls}em !important;
  font-weight: ${fw} !important;
  margin-top: ${+(ps*0.35).toFixed(2)}em !important;
  margin-bottom: ${+(ps*0.35).toFixed(2)}em !important;
}
.markdown li > p, .prose li > p, [data-message-author-role="assistant"] li > p {
  margin-top: ${+(ps*0.25).toFixed(2)}em !important;
  margin-bottom: ${+(ps*0.25).toFixed(2)}em !important;
}
.markdown h1, message-content h1, .prose h1, [data-message-author-role="assistant"] h1 { font-size: 1.32em !important; line-height: 1.38 !important; font-weight: 600 !important; margin-top: 0.9em !important; margin-bottom: 0.38em !important; }
.markdown h2, message-content h2, .prose h2, [data-message-author-role="assistant"] h2 { font-size: 1.18em !important; line-height: 1.42 !important; font-weight: 600 !important; margin-top: 0.85em !important; margin-bottom: 0.34em !important; }
.markdown h3, message-content h3, .prose h3, [data-message-author-role="assistant"] h3 { font-size: 1.08em !important; line-height: 1.46 !important; font-weight: 600 !important; margin-top: 0.72em !important; margin-bottom: 0.28em !important; }
.markdown blockquote, message-content blockquote, .prose blockquote, [data-message-author-role="assistant"] blockquote {
  border-left: 3px solid rgba(136, 192, 208, 0.55) !important;
  padding-left: 0.85em !important;
  margin: 0.55em 0 !important;
  opacity: 0.92;
}
user-query, .query-text, [data-message-author-role="user"], [data-message-author-role="user"] .whitespace-pre-wrap, [data-message-author-role="user"] p {
  font-size: ${ufs}px !important;
  line-height: ${ulh} !important;
  letter-spacing: ${ls}em !important;
  font-weight: ${fw} !important;
}
${inRule}
pre, pre code, code, .code-block, .code-block * {
  font-family: "SF Mono", "JetBrains Mono", Menlo, Monaco, Consolas, monospace !important;
  letter-spacing: 0 !important;
  font-weight: 400 !important;
}
.katex, .katex *, .MathJax, .MathJax * {
  letter-spacing: normal !important;
}
`;
},
this._ocWriteMaskCache=()=>{try{
  let fs=require("fs"),path=require("path"),url=require("url");
  let base=this.app&&this.app.vault&&this.app.vault.adapter&&typeof this.app.vault.adapter.getBasePath=="function"?this.app.vault.adapter.getBasePath():"";
  if(!base)return "";
  let cfgDir=(this.app&&this.app.vault&&this.app.vault.configDir)||".obsidian";
  let dir=path.join(base,cfgDir,"plugins","aibrowser-chat");
  let rootCs=getComputedStyle(document.body);
  let bg=(rootCs.getPropertyValue("--background-primary")||"#2e3440").trim();
  let bg2=(rootCs.getPropertyValue("--background-secondary")||"#272c36").trim();
  let txt=(rootCs.getPropertyValue("--text-normal")||"#eceff4").trim();
  let muted=(rootCs.getPropertyValue("--text-muted")||"#9aa5b1").trim();
  let acc=(rootCs.getPropertyValue("--interactive-accent")||"#88c0d0").trim();
  let bdr=(rootCs.getPropertyValue("--background-modifier-border")||"rgba(136,192,208,0.2)").trim();
  let vars=`:root,html,body{--omnichat-bg:${bg};--omnichat-bg-secondary:${bg2};--omnichat-input-bg:${bg2};--omnichat-text:${txt};--omnichat-text-muted:${muted};--omnichat-accent:${acc};--omnichat-border:${bdr};background-color:${bg} !important;color:${txt} !important;}a[aria-label*="Get app" i],button[aria-label*="Get app" i],a[aria-label*="获取应用"],button[aria-label*="获取应用"],upsell-button,.get-app-button{display:none !important;}`;
  let typo=this._ocBuildTypoCSS?this._ocBuildTypoCSS(this._ocLoadPrefs()):"";
  let fullCss=vars+"\n"+typo;
  let preloadPath=path.join(dir,"oc-preload.js");
  if(this._ocLastPreloadCss!==fullCss||!fs.existsSync(preloadPath)){
    this._ocLastPreloadCss=fullCss;
    let preloadCode=`"use strict";(function(){try{const{webFrame}=require("electron");const css=${JSON.stringify(fullCss)};if(webFrame&&typeof webFrame.insertCSS==="function"){webFrame.insertCSS(css);}const mark=()=>{try{if(document.documentElement)document.documentElement.setAttribute("data-oc-preload-masked","1");}catch(_e){}};if(document.documentElement)mark();else document.addEventListener("readystatechange",mark,{once:true});}catch(_err){}})();\n`;
    fs.writeFileSync(preloadPath,preloadCode,"utf8");
  }
  return url.pathToFileURL(preloadPath).href;
}catch(_e){return ""}},
this._ocBindFastMask=wv=>{try{
  if(!wv||wv._ocFastMaskBound)return;
  wv._ocFastMaskBound=!0;
  let preloadUrl=this._ocWriteMaskCache&&this._ocWriteMaskCache();
  if(preloadUrl&&!wv.getAttribute("preload"))wv.setAttribute("preload",preloadUrl);
  let reveal=()=>{try{clearTimeout(wv._ocMaskTimer);if(wv.classList.contains("is-oc-masking")){wv.classList.add("is-oc-revealing");wv.classList.remove("is-oc-masking");setTimeout(()=>{try{wv.classList.remove("is-oc-revealing")}catch(_e){}},140)}}catch(_e){}};
  if(!wv._ocReady){wv.classList.add("is-oc-masking");clearTimeout(wv._ocMaskTimer);wv._ocMaskTimer=setTimeout(reveal,500);}
  wv.addEventListener("did-start-loading",()=>{try{if(!wv._ocReady){wv.classList.add("is-oc-masking");clearTimeout(wv._ocMaskTimer);wv._ocMaskTimer=setTimeout(reveal,500)}}catch(_e){}});
  wv.addEventListener("dom-ready",()=>{setTimeout(reveal,30)});
  wv.addEventListener("did-fail-load",reveal);
}catch(_e){}},
this._ocApplyTypography=(targetWv)=>{try{
  this._ocWriteMaskCache&&this._ocWriteMaskCache();
  let css=this._ocBuildTypoCSS(this._ocLoadPrefs());
  let wvs=new Set();
  if(targetWv){wvs.add(targetWv)}else{this.webview&&wvs.add(this.webview);Array.isArray(this._ocTabs)&&this._ocTabs.forEach(tb=>{tb&&tb.webview&&wvs.add(tb.webview)})}
  wvs.forEach(wv=>{try{
    if(!wv)return;
    if(typeof wv.insertCSS=="function"){
      let prevKey=wv._ocTypoKey;
      Promise.resolve(wv.insertCSS(css)).then(k=>{wv._ocTypoKey=k;if(prevKey&&prevKey!==k&&typeof wv.removeInsertedCSS=="function"){try{wv.removeInsertedCSS(prevKey)}catch(_e){}}}).catch(()=>{});
    }else if(typeof wv.executeJavaScript=="function"){
      let js=`(function(){try{let id='oc-typo-style',el=document.getElementById(id);if(!el){el=document.createElement('style');el.id=id;}(document.head||document.documentElement).appendChild(el);el.textContent=${JSON.stringify(css)};}catch(_e){}})();`;
      wv.executeJavaScript(js);
    }
  }catch(_e){}})
}catch(_e){}},
this._ocEnsureNeonMedium=(force,targetWv)=>{try{
  let wv=targetWv||this.webview;
  if(!wv||!(wv._ocReady||(wv===this.webview&&this.webviewReady))||typeof wv.executeJavaScript!="function")return;
  let pf=this._ocLoadPrefs();
  if(!force&&pf.autoNeonMedium===!1)return;
  let u=(typeof wv.getURL=="function"?wv.getURL():"")||wv.src||this.activeUrl||"";
  if(!/gemini\.google\.com/i.test(u))return;
  let runJs=`(function(){
    try{
      if(window.__ocModelSwitchBusy)return;
      window.__ocModelSwitchBusy=true;
      const sleep=ms=>new Promise(r=>setTimeout(r,ms));
      const vis=el=>!!(el&&el.offsetParent!==null&&el.getBoundingClientRect().width>6&&el.getBoundingClientRect().height>6);
      const txt=el=>((el&&(el.innerText||el.textContent))||"").replace(/\\s+/g," ").trim();
      const lbl=el=>(txt(el)+" "+(el&&el.getAttribute&&(el.getAttribute("aria-label")||""))).toLowerCase();
      const isModelBtn=el=>{
        if(!vis(el))return false;
        const s=lbl(el);
        if(!s||s.length>70)return false;
        return /\\b(helium|neon|argon|carbon|flash|pro)\\b|思考|快速|模型/.test(s)&&!/send|发送|stop|停止|upload|上传|mic|麦克风|get app|获取应用/.test(s);
      };
      const isThinkBtn=el=>{
        if(!vis(el))return false;
        const s=lbl(el);
        if(!s||s.length>70)return false;
        return /thinking|reasoning|effort|depth|思考深度|推理|\\b(low|medium|high|minimal)\\b|中等|中度/.test(s)&&!/\\b(helium|argon|carbon)\\b/.test(s);
      };
      const findModelBtn=()=>{
        const scoped=document.querySelectorAll('bard-mode-switcher button,model-picker button,[data-test-id*="model"] button,[data-test-id*="bard-mode"] button,input-container button,.input-area-container button,.bottom-container button,header button');
        for(const b of scoped){if(isModelBtn(b))return b;}
        return null;
      };
      const findThinkBtn=(exclude)=>{
        const scoped=document.querySelectorAll('input-container button,.input-area-container button,.bottom-container button,fieldset.input-area button,[role="button"]');
        for(const b of scoped){if(b!==exclude&&isThinkBtn(b))return b;}
        return null;
      };
      const findOverlayItems=()=>Array.from(document.querySelectorAll('.cdk-overlay-pane [role="menuitem"],.cdk-overlay-pane [role="menuitemradio"],.cdk-overlay-pane [role="option"],.cdk-overlay-pane .mat-mdc-menu-item,.cdk-overlay-pane button,[role="menu"] [role="menuitem"],[role="menu"] button,[role="listbox"] [role="option"]')).filter(vis);
      const closeOverlay=()=>{try{document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}));}catch(_e){}};
      const isMediumText=s=>/\\bmedium\\b|中等|中度|^中$/.test(s.trim().toLowerCase());
      (async()=>{
        try{
          let mb=null;
          for(let i=0;i<14;i++){mb=findModelBtn();if(mb)break;await sleep(450);}
          if(!mb)return;
          const mbText=lbl(mb);
          if(!/\\bneon\\b/.test(mbText)){
            mb.click();
            await sleep(280);
            const items=findOverlayItems();
            let target=items.find(el=>/\\bneon\\b/.test(lbl(el))&&isMediumText(lbl(el)))||items.find(el=>/\\bneon\\b/.test(lbl(el)));
            if(target){target.click();await sleep(420);}
            else{closeOverlay();return;}
          }
          mb=findModelBtn()||mb;
          if(isMediumText(lbl(mb)))return;
          let tb=findThinkBtn(mb);
          if(tb){
            if(isMediumText(lbl(tb)))return;
            tb.click();
            await sleep(260);
            const tItems=findOverlayItems();
            const mItem=tItems.find(el=>isMediumText(txt(el))||isMediumText(lbl(el)));
            if(mItem){mItem.click();await sleep(200);}
            else closeOverlay();
            return;
          }
          /* Fallback: check if Medium option lives inside the model picker menu */
          mb.click();
          await sleep(280);
          const items2=findOverlayItems();
          const mItem2=items2.find(el=>isMediumText(txt(el))||(/\\bmedium\\b|中等|中度/.test(lbl(el))&&!/\\b(helium|argon|carbon)\\b/.test(lbl(el))));
          if(mItem2){mItem2.click();await sleep(200);}
          else closeOverlay();
        }finally{
          setTimeout(()=>{window.__ocModelSwitchBusy=false;},600);
        }
      })();
    }catch(_e){window.__ocModelSwitchBusy=false;}
  })();`;
  wv.executeJavaScript(runJs);
}catch(_e){}},
this._ocBuildTypoPanel=()=>{
  if(this.typoPanelEl&&this.typoPanelEl.isConnected)return this.typoPanelEl;
  let panel=this.appEl.createDiv({cls:"oc-typo-panel"});
  panel.style.display="none";
  this.typoPanelEl=panel;
  let pf=this._ocLoadPrefs();
  let applyAll=()=>{this._ocSavePrefs(pf),this._ocApplyTypography(),this._ocApplyZoom&&this._ocApplyZoom()};
  let hdr=panel.createDiv({cls:"oc-typo-hdr"});
  hdr.createSpan({cls:"oc-typo-title",text:"OmniChat 显示与字体调节"});
  let closeBtn=hdr.createEl("button",{cls:"oc-typo-close",text:"×"});
  closeBtn.title="关闭";
  closeBtn.addEventListener("click",()=>{panel.style.display="none",this.typoBtnEl&&this.typoBtnEl.removeClass("is-active"),this.typoQuickBtnEl&&this.typoQuickBtnEl.removeClass("is-active")});
  let body=panel.createDiv({cls:"oc-typo-body"});
  let rFont=body.createDiv({cls:"oc-typo-row"});
  rFont.createSpan({cls:"oc-typo-lbl",text:"字体"});
  let sel=rFont.createEl("select",{cls:"oc-typo-select"});
  this._ocFontPresets.forEach(item=>{let opt=sel.createEl("option",{text:item[1],value:item[0]});if(item[0]===pf.fontPreset)opt.selected=!0});
  let rCustom=body.createDiv({cls:"oc-typo-row oc-typo-custom-row"});
  rCustom.createSpan({cls:"oc-typo-lbl",text:"自定义"});
  let cInput=rCustom.createEl("input",{cls:"oc-typo-input",type:"text",placeholder:"本机字体名，如 LXGW WenKai"});
  cInput.value=pf.customFont||"";
  rCustom.style.display=pf.fontPreset==="custom"?"flex":"none";
  sel.addEventListener("change",()=>{pf.fontPreset=sel.value,rCustom.style.display=pf.fontPreset==="custom"?"flex":"none",pf.fontPreset==="custom"&&cInput.focus(),applyAll()});
  cInput.addEventListener("input",()=>{pf.customFont=cInput.value,pf.fontPreset="custom",sel.value="custom",applyAll()});
  let mkSlider=(label,key,min,max,step,fmt)=>{
    let row=body.createDiv({cls:"oc-typo-row"}),top=row.createDiv({cls:"oc-typo-row-top"});
    top.createSpan({cls:"oc-typo-lbl",text:label});
    let valEl=top.createSpan({cls:"oc-typo-val",text:fmt(pf[key])});
    let inp=row.createEl("input",{cls:"oc-typo-range",type:"range"});
    inp.min=String(min),inp.max=String(max),inp.step=String(step),inp.value=String(pf[key]);
    inp.addEventListener("input",()=>{pf[key]=Number(inp.value),valEl.textContent=fmt(pf[key]),applyAll()});
    return{inp,valEl,fmt,key};
  };
  let sFS=mkSlider("字号","fontSize",12,22,.5,v=>`${v}px`);
  let sLH=mkSlider("行距","lineHeight",1.3,2.2,.05,v=>v.toFixed(2));
  let sLS=mkSlider("字间距","letterSpacing",0,.08,.005,v=>`${v.toFixed(3).replace(/0+$/,"").replace(/\.$/,"")||"0"}em`);
  let sPS=mkSlider("段落间距","pSpacing",.25,1.2,.05,v=>`${v.toFixed(2)}em`);
  let rFW=body.createDiv({cls:"oc-typo-row"});
  rFW.createSpan({cls:"oc-typo-lbl",text:"字重"});
  let fwGrp=rFW.createDiv({cls:"oc-typo-seg"});
  let fwBtns=[];
  [[300,"偏细"],[400,"标准"],[500,"稍粗"]].forEach(([w,lbl])=>{
    let b=fwGrp.createEl("button",{cls:`oc-typo-seg-btn ${pf.fontWeight===w?"is-active":""}`,text:lbl});
    b.addEventListener("click",()=>{pf.fontWeight=w,fwBtns.forEach(([bw,be])=>be.toggleClass("is-active",bw===w)),applyAll()});
    fwBtns.push([w,b]);
  });
  let rZM=body.createDiv({cls:"oc-typo-row"});
  rZM.createSpan({cls:"oc-typo-lbl",text:"网页缩放"});
  let zmGrp=rZM.createDiv({cls:"oc-typo-seg"});
  let zmAuto=zmGrp.createEl("button",{cls:`oc-typo-seg-btn ${pf.zoomMode==="auto"?"is-active":""}`,text:"自动"});
  let zmMan=zmGrp.createEl("button",{cls:`oc-typo-seg-btn ${pf.zoomMode==="manual"?"is-active":""}`,text:"手动"});
  let rZRange=body.createDiv({cls:"oc-typo-row"});
  let rZTop=rZRange.createDiv({cls:"oc-typo-row-top"});
  rZTop.createSpan({cls:"oc-typo-lbl",text:"缩放比例"});
  let zVal=rZTop.createSpan({cls:"oc-typo-val",text:`${Math.round((pf.zoomManual||.9)*100)}%`});
  let zInp=rZRange.createEl("input",{cls:"oc-typo-range",type:"range"});
  zInp.min="0.75",zInp.max="1.25",zInp.step="0.05",zInp.value=String(pf.zoomManual||.9);
  rZRange.style.display=pf.zoomMode==="manual"?"flex":"none";
  let syncZM=()=>{zmAuto.toggleClass("is-active",pf.zoomMode==="auto"),zmMan.toggleClass("is-active",pf.zoomMode==="manual"),rZRange.style.display=pf.zoomMode==="manual"?"flex":"none"};
  zmAuto.addEventListener("click",()=>{pf.zoomMode="auto",syncZM(),applyAll()});
  zmMan.addEventListener("click",()=>{pf.zoomMode="manual",syncZM(),applyAll()});
  zInp.addEventListener("input",()=>{pf.zoomManual=Number(zInp.value),zVal.textContent=`${Math.round(pf.zoomManual*100)}%`,applyAll()});
  let rIn=body.createDiv({cls:"oc-typo-row oc-typo-check-row"});
  let chk=rIn.createEl("input",{type:"checkbox"});
  chk.checked=pf.applyInput!==!1;
  rIn.createSpan({cls:"oc-typo-check-lbl",text:"同步应用到输入框字体"});
  chk.addEventListener("change",()=>{pf.applyInput=chk.checked,applyAll()});
  let rAutoM=body.createDiv({cls:"oc-typo-row oc-typo-check-row"});
  let chkM=rAutoM.createEl("input",{type:"checkbox"});
  chkM.checked=pf.autoNeonMedium!==!1;
  rAutoM.createSpan({cls:"oc-typo-check-lbl",text:"每次打开对话自动切 Neon Medium"});
  chkM.addEventListener("change",()=>{pf.autoNeonMedium=chkM.checked,this._ocSavePrefs(pf),pf.autoNeonMedium&&this._ocEnsureNeonMedium(!0)});
  let ftr=panel.createDiv({cls:"oc-typo-ftr"});
  let nowBtn=ftr.createEl("button",{cls:"oc-typo-reset",text:"立即切 Neon Medium"});
  nowBtn.addEventListener("click",()=>{this._ocEnsureNeonMedium(!0)});
  let resetBtn=ftr.createEl("button",{cls:"oc-typo-reset",text:"恢复默认"});
  resetBtn.addEventListener("click",()=>{
    Object.assign(pf,this._ocTypoDefaults);
    sel.value=pf.fontPreset,cInput.value="",rCustom.style.display="none";
    [sFS,sLH,sLS,sPS].forEach(s=>{s.inp.value=String(pf[s.key]),s.valEl.textContent=s.fmt(pf[s.key])});
    fwBtns.forEach(([bw,be])=>be.toggleClass("is-active",bw===pf.fontWeight));
    zInp.value=String(pf.zoomManual),zVal.textContent=`${Math.round(pf.zoomManual*100)}%`,syncZM();
    chk.checked=pf.applyInput,chkM.checked=pf.autoNeonMedium,applyAll();
  });
  return panel;
},
this._ocToggleTypoPanel=()=>{let p=this._ocBuildTypoPanel(),open=p.style.display==="none";p.style.display=open?"block":"none",this.typoBtnEl&&this.typoBtnEl.toggleClass("is-active",open),this.typoQuickBtnEl&&this.typoQuickBtnEl.toggleClass("is-active",open)},
this.typoBtnEl=e.createEl("button",{cls:"vc-reload-btn oc-typo-btn",text:"Aa"}),
this.typoBtnEl.title="显示与字体调节",
this.typoBtnEl.setAttribute("aria-label","显示与字体调节"),
this.typoBtnEl.addEventListener("click",ev=>{ev.stopPropagation(),this._ocToggleTypoPanel()}),
this.typoQuickBtnEl=this.appEl.createEl("button",{cls:"oc-typo-quick-btn",text:"Aa"}),
this.typoQuickBtnEl.title="显示与字体调节",
this.typoQuickBtnEl.setAttribute("aria-label","显示与字体调节"),
this.typoQuickBtnEl.addEventListener("click",ev=>{ev.stopPropagation(),this._ocToggleTypoPanel()}))'''

NEW_SERVICE_ROW_TAIL = (
    'this.openExternalBtnEl.addEventListener("click",()=>{var a,l;let i=((l=(a=this.webview)==null?void 0:a.getURL)==null?void 0:l.call(a))||this.activeUrl;i&&this.getWin().open(i)}),'
    + TYPO_INJECT_JS.replace("\n", "")
    + "}"
)

OLD_APPLY_THEME = (
    'applyWebviewTheme(){var t;if(!((t=this.webview)!=null&&t.executeJavaScript)||!this.webviewReady||this.currentMode!=="browser"||F(this.activeUrl)==="ollama")return;let e=this.plugin.settings.adaptWebviewTheme?jt(Kt(this.plugin.settings.theme)):zt();this.webview.executeJavaScript(e)}'
)

NEW_APPLY_THEME = (
    'applyWebviewTheme(targetWv){if(this.currentMode!=="browser"||F(this.activeUrl)==="ollama")return;let e=this.plugin.settings.adaptWebviewTheme?jt(Kt(this.plugin.settings.theme)):zt();let wvs=new Set();if(targetWv){wvs.add(targetWv)}else{this.webview&&wvs.add(this.webview);Array.isArray(this._ocTabs)&&this._ocTabs.forEach(tb=>{tb&&tb.webview&&wvs.add(tb.webview)})}wvs.forEach(wv=>{try{if(wv&&typeof wv.executeJavaScript=="function"&&(wv._ocReady||(wv===this.webview&&this.webviewReady)))wv.executeJavaScript(e)}catch(_e){}})}'
)

PART_B_SIMPLE_REPLACEMENTS = [
    ("browserShellEl aria-label tooltip", OLD_ARIA, NEW_ARIA),
    ("applyModeUI same-service guard", OLD_APPLY_MODE, NEW_APPLY_MODE),
    ("activateView reveal-only when leaf exists", OLD_ACTIVATE_VIEW, NEW_ACTIVATE_VIEW),
    ("applyWebviewTheme multi-tab support", OLD_APPLY_THEME, NEW_APPLY_THEME),
    ("onload register note-header OmniChat button listeners", OLD_ONLOAD_TAIL, NEW_ONLOAD_TAIL),
]

V_OLD_PE_RE = re.compile(
    r"\t\t\t\t\t\t/\* __omnichat_sidebar_compact_v(?:1|2|2_1|2_2|2_3|2_4|2_5|2_6|2_6_2|2_7|2_8|2_8_1) \*/.*?(?:\\`;\n\t\t\t\t\t\(function\(\)\{.*?\}\)\(\);|\\`;)",
    re.DOTALL,
)

V_OLD_TYPO_RE = re.compile(
    r'this\.openExternalBtnEl\.addEventListener\("click",\(\)=>\{var a,l;let i=\(\(l=\(a=this\.webview\)==null\?void 0:a\.getURL\)==null\?void 0:l\.call\(a\)\)\|\|this\.activeUrl;i&&this\.getWin\(\)\.open\(i\)\}\),/\* __oc_typo_controls_v(?:2_5|2_6|2_6_1|2_7|2_8|2_9) \*/.*?this\.(?:typoBtnEl|typoQuickBtnEl)\.addEventListener\("click",ev=>\{ev\.stopPropagation\(\),this\._ocToggleTypoPanel\(\)\}\)\)\}',
    re.DOTALL,
)


def verify_syntax(path: Path) -> None:
    node = shutil.which("node")
    if node:
        res = subprocess.run([node, "--check", str(path)], capture_output=True, text=True)
        if res.returncode != 0:
            raise RuntimeError(f"JS syntax check failed (node):\n{res.stdout}\n{res.stderr}")
        print("JS syntax check: SYNTAX_OK (node)")
        return
    if not Path(JSC).exists():
        return
    res = subprocess.run(
        [JSC, "-e", f'new Function(read({str(path)!r})); print("SYNTAX_OK");'],
        capture_output=True,
        text=True,
    )
    if res.returncode != 0 or "SYNTAX_OK" not in res.stdout:
        raise RuntimeError(f"JS syntax check failed (jsc):\n{res.stdout}\n{res.stderr}")
    print("JS syntax check: SYNTAX_OK (jsc)")


def make_backup(src: Path) -> Path:
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    if BACKUP_ROOT.parent.exists():
        bak = BACKUP_ROOT / ts / "aibrowser-chat" / "main.js"
    else:
        bak = Path(tempfile.gettempdir()) / f"aibrowser-chat-main-{ts}.js.bak"
    bak.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, bak)
    return bak


def main() -> int:
    parser = argparse.ArgumentParser(description="All-in-one OmniChat blank-screen + sidebar + typography + auto-model patch (v2.6).")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true")
    group.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    if not MAIN_JS.exists():
        print(f"ERROR: Not found: {MAIN_JS}", file=sys.stderr)
        return 1

    text = MAIN_JS.read_text(encoding="utf-8")
    pending = []
    missing = []

    for label, old, new in PART_A_REPLACEMENTS + PART_B_SIMPLE_REPLACEMENTS:
        if new in text:
            continue
        cnt = text.count(old)
        if cnt == 1:
            pending.append((label, old, new))
        else:
            missing.append(f"{label} (count={cnt})")

    # Handle onunload + header button + right-sidebar shortcut upgrade
    if NEW_ONUNLOAD not in text:
        if text.count(OLD_ONUNLOAD_V29_RIGHT_SHORTCUT_A) == 1:
            pending.append(("onunload + right-sidebar shortcut defaults to sidebar (from right-shortcut-a)", OLD_ONUNLOAD_V29_RIGHT_SHORTCUT_A, NEW_ONUNLOAD))
        elif text.count(OLD_ONUNLOAD_V29_HOVER_SAFE) == 1:
            pending.append(("onunload + right-sidebar OmniChat shortcut (from v2.9-hover-safe)", OLD_ONUNLOAD_V29_HOVER_SAFE, NEW_ONUNLOAD))
        elif text.count(OLD_ONUNLOAD_V29_HOVER_RELEASE) == 1:
            pending.append(("onunload + right-sidebar OmniChat shortcut (from v2.9-hover-release)", OLD_ONUNLOAD_V29_HOVER_RELEASE, NEW_ONUNLOAD))
        elif text.count(OLD_ONUNLOAD_V29_HOVER) == 1:
            pending.append(("onunload + right-sidebar OmniChat shortcut (from v2.9-hover)", OLD_ONUNLOAD_V29_HOVER, NEW_ONUNLOAD))
        elif text.count(OLD_ONUNLOAD_V29) == 1:
            pending.append(("onunload + right-sidebar OmniChat shortcut (from v2.9)", OLD_ONUNLOAD_V29, NEW_ONUNLOAD))
        elif text.count(OLD_ONUNLOAD) == 1:
            pending.append(("onunload + right-sidebar OmniChat shortcut (from raw)", OLD_ONUNLOAD, NEW_ONUNLOAD))
        else:
            missing.append("onunload header button block (count!=1)")

    # Handle toggleView upgrade from raw, v2.9, or v2.9-b
    if NEW_TOGGLE_VIEW not in text:
        if text.count(OLD_TOGGLE_VIEW_V29_B) == 1:
            pending.append(("toggleView dock-from-hover support (from v2.9-b)", OLD_TOGGLE_VIEW_V29_B, NEW_TOGGLE_VIEW))
        elif text.count(OLD_TOGGLE_VIEW_V29) == 1:
            pending.append(("toggleView dock-from-hover support (from v2.9)", OLD_TOGGLE_VIEW_V29, NEW_TOGGLE_VIEW))
        elif text.count(OLD_TOGGLE_VIEW) == 1:
            pending.append(("toggleView keep-alive + dock-from-hover (from raw)", OLD_TOGGLE_VIEW, NEW_TOGGLE_VIEW))
        else:
            missing.append("toggleView block (count!=1)")

    # Handle destroyWebview upgrade from raw or v2.6
    if NEW_DESTROY not in text:
        if text.count(OLD_DESTROY_V26) == 1:
            pending.append(("destroyWebview multi-tab cleanup (from v2.6)", OLD_DESTROY_V26, NEW_DESTROY))
        elif text.count(OLD_DESTROY) == 1:
            pending.append(("destroyWebview multi-tab cleanup (from raw)", OLD_DESTROY, NEW_DESTROY))
        else:
            missing.append("destroyWebview block (count!=1)")

    # Handle dom-ready upgrade from raw, v2.4, v2.5, v2.6, v2.8, or v2.9
    if NEW_DOM_READY not in text:
        if text.count(OLD_DOM_READY_V29) == 1:
            pending.append(("mountWebview dom-ready + fast-mask hooks (from v2.9)", OLD_DOM_READY_V29, NEW_DOM_READY))
        elif text.count(OLD_DOM_READY_V28) == 1:
            pending.append(("mountWebview dom-ready + multi-tab hooks (from v2.8)", OLD_DOM_READY_V28, NEW_DOM_READY))
        elif text.count(OLD_DOM_READY_V26) == 1:
            pending.append(("mountWebview dom-ready + multi-tab hooks (from v2.6)", OLD_DOM_READY_V26, NEW_DOM_READY))
        elif text.count(OLD_DOM_READY_V25) == 1:
            pending.append(("mountWebview dom-ready + multi-tab hooks (from v2.5)", OLD_DOM_READY_V25, NEW_DOM_READY))
        elif text.count(OLD_DOM_READY_V24) == 1:
            pending.append(("mountWebview dom-ready + multi-tab hooks (from v2.4)", OLD_DOM_READY_V24, NEW_DOM_READY))
        elif text.count(OLD_DOM_READY_RAW) == 1:
            pending.append(("mountWebview dom-ready + multi-tab hooks (from raw)", OLD_DOM_READY_RAW, NEW_DOM_READY))
        else:
            missing.append("mountWebview dom-ready block (count!=1)")

    # Handle did-navigate upgrade from raw, v2.4, v2.5, or v2.9
    if NEW_DID_NAV not in text:
        if text.count(OLD_DID_NAV_V29) == 1:
            pending.append(("mountWebview did-navigate SPA fast-mask (from v2.9)", OLD_DID_NAV_V29, NEW_DID_NAV))
        elif text.count(OLD_DID_NAV_V25) == 1:
            pending.append(("mountWebview did-navigate + auto Neon Medium (from v2.5)", OLD_DID_NAV_V25, NEW_DID_NAV))
        elif text.count(OLD_DID_NAV_V24) == 1:
            pending.append(("mountWebview did-navigate + typography + auto Neon Medium (from v2.4)", OLD_DID_NAV_V24, NEW_DID_NAV))
        elif text.count(OLD_DID_NAV_RAW) == 1:
            pending.append(("mountWebview did-navigate + typography + auto Neon Medium (from raw)", OLD_DID_NAV_RAW, NEW_DID_NAV))
        else:
            missing.append("mountWebview did-navigate block (count!=1)")

    # Handle buildServiceRow Aa typography controls + auto Neon Medium
    if TYPO_MARKER not in text:
        if text.count(OLD_SERVICE_ROW_TAIL) == 1:
            pending.append(("buildServiceRow() Aa typography + auto Neon Medium (from raw)", OLD_SERVICE_ROW_TAIL, NEW_SERVICE_ROW_TAIL))
        elif len(V_OLD_TYPO_RE.findall(text)) == 1:
            pending.append(("buildServiceRow() Aa typography + auto Neon Medium (upgrade from v2.5)", V_OLD_TYPO_RE.search(text).group(0), NEW_SERVICE_ROW_TAIL))
        else:
            missing.append("buildServiceRow() tail / v2.5 typo block (count!=1)")

    # Handle Pe() replacement from raw or earlier versions
    if SIDEBAR_MARKER in text:
        pass
    elif text.count(OLD_PE_TAIL) == 1:
        pending.append(("Pe() v2.6 sidebar & typography CSS (from raw)", OLD_PE_TAIL, NEW_PE_TAIL))
    elif len(V_OLD_PE_RE.findall(text)) == 1:
        pending.append(("Pe() v2.6 sidebar & typography CSS (upgrade)", V_OLD_PE_RE.search(text).group(0), NEW_PE_TAIL))
    else:
        missing.append("Pe() bottom padding / previous sidebar block (count!=1)")

    if missing:
        print("ANCHOR_MISMATCH:", "; ".join(missing), file=sys.stderr)
        return 2

    if not pending:
        print("ALREADY_PATCHED: All Part A & Part B v3.0 fast-mask patches are active.")
        if args.apply:
            verify_syntax(MAIN_JS)
        return 0

    if args.check:
        print(f"CHECK_OK: {len(pending)} patch hunk(s) ready to apply:")
        for lbl, _, _ in pending:
            print("  -", lbl)
        return 0

    bak = make_backup(MAIN_JS)
    print(f"Backup created: {bak}")

    patched = text
    for lbl, old, new in pending:
        patched = patched.replace(old, new, 1)
        print(f"  [OK] {lbl}")

    MAIN_JS.write_text(patched, encoding="utf-8")
    try:
        verify_syntax(MAIN_JS)
    except Exception as exc:
        print(f"ERROR: {exc} — restoring backup!", file=sys.stderr)
        shutil.copy2(bak, MAIN_JS)
        return 3

    print(f"PATCH_APPLIED: Applied {len(pending)} hunk(s) cleanly.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
