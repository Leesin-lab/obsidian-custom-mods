#!/usr/bin/env python3
"""
Standalone, idempotent patch script for Obsidian plugin: fakelink (v1.24.39+).

Fixes virtual links disappearing when text is wrapped in inline HTML formatting tags
(e.g. `<font color="#C2185B">类牙骨质</font>`, `<span style="...">`, `<u>`, `<b>`, `<i>`):
1. Reading View (`GlossaryLinker.onload`):
   - Adds `"font"`, `"u"`, `"b"`, `"i"`, `"sub"`, `"sup"` to the scanned HTML tag list.
   - Skips elements nested inside `.virtual-link, a, code, pre`.
2. Live Preview (`AutoLinkerPlugin`):
   - Adds a popout-safe `MutationObserver` + rAF-batched scanner for `.cm-html-embed`
     widgets (which Obsidian replaces inline HTML with, excluding them from CM6's
     `view.visibleRanges` and bypassing `MarkdownPostProcessor`).
   - Preserves click-to-open inside `.cm-html-embed` via capture-phase `mousedown`
     guard on `.virtual-link-a` (only left-click without Alt).
   - Maps matched inner text offsets back to exact Markdown source offsets so
     `onlyLinkOnce` and "Convert to real link" work accurately.
   - Iterates text by Unicode code points so 4-byte dental CJK (`𬌗`, U+2C317) matches cleanly.

Usage:
  python3 scripts/patch_fakelink_inline_html.py --check
  python3 scripts/patch_fakelink_inline_html.py --dry-run
  python3 scripts/patch_fakelink_inline_html.py --apply
"""

from __future__ import annotations

import argparse
import os
import re
import shutil
import sys
from datetime import datetime
from pathlib import Path

_VAULT = Path(
    os.environ.get(
        "OBSIDIAN_VAULT",
        "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本",
    )
)
DEFAULT_TARGET = _VAULT / ".obsidian/plugins/fakelink/main.js"
BACKUP_ROOT = Path("/Users/mac/Desktop/口腔笔记 ob/backups/obsidian-plugins")

PATCH_VERSION = "1.0.0"

M1A_START = "/* FK_INLINE_HTML_PATCH_1A_START */"
M1A_END = "/* FK_INLINE_HTML_PATCH_1A_END */"
M1B_START = "/* FK_INLINE_HTML_PATCH_1B_START */"
M1B_END = "/* FK_INLINE_HTML_PATCH_1B_END */"
M2A_START = "/* FK_INLINE_HTML_PATCH_2A_START */"
M2A_END = "/* FK_INLINE_HTML_PATCH_2A_END */"
M2B_START = "/* FK_INLINE_HTML_PATCH_2B_START */"
M2B_END = "/* FK_INLINE_HTML_PATCH_2B_END */"
M2C_START = "/* FK_INLINE_HTML_PATCH_2C_START */"
M2C_END = "/* FK_INLINE_HTML_PATCH_2C_END */"
M2D_START = "/* FK_INLINE_HTML_PATCH_2D_START */"
M2D_END = "/* FK_INLINE_HTML_PATCH_2D_END */"
M3_START = "/* FK_INLINE_HTML_PATCH_3_START */"
M3_END = "/* FK_INLINE_HTML_PATCH_3_END */"

ANCHOR_1A_ORIG = (
    '    const tags = ["p", "li", "td", "th", "span", "em", "strong", "mark", "del", "s"];\n'
    "    if (this.settings.allowLinksInHeaders) {\n"
    '      tags.push("h1", "h2", "h3", "h4", "h5", "h6");\n'
    "    }"
)
ANCHOR_1A_PATCHED = (
    f"    {M1A_START}\n"
    '    const tags = ["p", "li", "td", "th", "span", "font", "u", "b", "i", "sub", "sup", "em", "strong", "mark", "del", "s"];\n'
    "    if (this.settings.allowLinksInHeaders) {\n"
    '      tags.push("h1", "h2", "h3", "h4", "h5", "h6");\n'
    "    }\n"
    f"    {M1A_END}"
)

ANCHOR_1B_ORIG = (
    '        if (!item || item.closest(".virtual-link")) {\n'
    "          continue;\n"
    "        }"
)
ANCHOR_1B_PATCHED = (
    f"        {M1B_START}\n"
    '        if (!item || item.closest(".virtual-link, a, code, pre")) {\n'
    "          continue;\n"
    "        }\n"
    f"        {M1B_END}"
)

ANCHOR_2A_ORIG = (
    "    this.attachSearchTracking();\n"
    "  }\n"
    "  attachSearchTracking() {"
)
ANCHOR_2A_PATCHED = (
    "    this.attachSearchTracking();\n"
    f"    {M2A_START}\n"
    f"    // fakelink inline HTML embed support (v{PATCH_VERSION})\n"
    "    this._htmlEmbedObserver = null;\n"
    "    this._htmlEmbedRaf = 0;\n"
    "    this._scanningHtmlEmbeds = false;\n"
    "    this._forceHtmlEmbedRescan = false;\n"
    "    this.attachHtmlEmbedObserver();\n"
    "    this.scheduleHtmlEmbedScan(true);\n"
    f"    {M2A_END}\n"
    "  }\n"
    "  attachSearchTracking() {"
)

ANCHOR_2B_ORIG = (
    "      this.decorations = this.buildDecorations(update.view, updateIsOnActiveView);\n"
    '      this.lastActiveFile = activeFile != null ? activeFile : "";\n'
    "    }\n"
    "    this.lastViewUpdate = update;"
)
ANCHOR_2B_PATCHED = (
    "      this.decorations = this.buildDecorations(update.view, updateIsOnActiveView);\n"
    '      this.lastActiveFile = activeFile != null ? activeFile : "";\n'
    f"      {M2B_START}\n"
    "      this.scheduleHtmlEmbedScan(Boolean(force || update.docChanged || fileChanged));\n"
    "    } else if (cursorMoved) {\n"
    "      this.scheduleHtmlEmbedScan(false);\n"
    f"      {M2B_END}\n"
    "    }\n"
    "    this.lastViewUpdate = update;"
)

ANCHOR_2C_ORIG = (
    "  rebuildFromView() {\n"
    "    if (!this.linkerCache.cache.isReady)\n"
    "      return;\n"
    "    this.lineScans.clear();\n"
    "    this.decorations = this.buildDecorations(this.view, true);\n"
    "    this.view.dispatch({});\n"
    "  }"
)
ANCHOR_2C_PATCHED = (
    "  rebuildFromView() {\n"
    "    if (!this.linkerCache.cache.isReady)\n"
    "      return;\n"
    "    this.lineScans.clear();\n"
    "    this.decorations = this.buildDecorations(this.view, true);\n"
    "    this.view.dispatch({});\n"
    f"    {M2C_START}\n"
    "    this.scheduleHtmlEmbedScan(true);\n"
    f"    {M2C_END}\n"
    "  }"
)

ANCHOR_2D_ORIG = (
    "  destroy() {\n"
    "    var _a2, _b2;\n"
    "    this.destroyed = true;"
)
ANCHOR_2D_PATCHED = (
    "  destroy() {\n"
    "    var _a2, _b2;\n"
    "    this.destroyed = true;\n"
    f"    {M2D_START}\n"
    "    if (this._htmlEmbedObserver) {\n"
    "      this._htmlEmbedObserver.disconnect();\n"
    "      this._htmlEmbedObserver = null;\n"
    "    }\n"
    "    if (this._htmlEmbedRaf) {\n"
    "      const win = (this.view && this.view.dom && this.view.dom.ownerDocument && this.view.dom.ownerDocument.defaultView) || window;\n"
    "      win.cancelAnimationFrame(this._htmlEmbedRaf);\n"
    "      this._htmlEmbedRaf = 0;\n"
    "    }\n"
    f"    {M2D_END}"
)

ANCHOR_3_ORIG = "  buildDecorations(view, viewIsActive = true) {"
ANCHOR_3_PATCHED = f"""  {M3_START}
  attachHtmlEmbedObserver() {{
    const contentDOM = this.view && this.view.contentDOM;
    if (!contentDOM || this._htmlEmbedObserver)
      return;
    const win = (this.view.dom && this.view.dom.ownerDocument && this.view.dom.ownerDocument.defaultView) || window;
    const MO = win.MutationObserver || (typeof MutationObserver !== "undefined" ? MutationObserver : null);
    if (!MO)
      return;
    const touchesHtmlEmbed = (node) => {{
      if (!node || node.nodeType !== 1)
        return false;
      if (node.classList && node.classList.contains("cm-html-embed"))
        return true;
      return typeof node.querySelector === "function" && node.querySelector(".cm-html-embed") !== null;
    }};
    const observer = new MO((mutations) => {{
      if (this._scanningHtmlEmbeds || this.destroyed)
        return;
      for (let i = 0; i < mutations.length; i++) {{
        const added = mutations[i].addedNodes;
        for (let j = 0; j < added.length; j++) {{
          if (touchesHtmlEmbed(added[j])) {{
            this.scheduleHtmlEmbedScan(false);
            return;
          }}
        }}
      }}
    }});
    observer.observe(contentDOM, {{ childList: true, subtree: true }});
    this._htmlEmbedObserver = observer;
  }}
  scheduleHtmlEmbedScan(forceRescan = false) {{
    if (this.destroyed)
      return;
    if (forceRescan)
      this._forceHtmlEmbedRescan = true;
    if (this._htmlEmbedRaf)
      return;
    const win = (this.view && this.view.dom && this.view.dom.ownerDocument && this.view.dom.ownerDocument.defaultView) || window;
    this._htmlEmbedRaf = win.requestAnimationFrame(() => {{
      this._htmlEmbedRaf = 0;
      const force = this._forceHtmlEmbedRescan;
      this._forceHtmlEmbedRescan = false;
      this.scanHtmlEmbeds(force);
    }});
  }}
  clearHtmlEmbedVirtualLinks(embed) {{
    const ownerDoc = embed.ownerDocument || document;
    const links = embed.querySelectorAll(".virtual-link");
    links.forEach((link) => {{
      const anchor = link.querySelector(".virtual-link-a");
      const originalText = (anchor && anchor.getAttribute("origin-text")) || (anchor && anchor.textContent) || link.textContent || "";
      if (originalText) {{
        link.replaceWith(ownerDoc.createTextNode(originalText));
      }} else {{
        link.remove();
      }}
    }});
    if (links.length > 0 && typeof embed.normalize === "function") {{
      embed.normalize();
    }}
    if (embed.dataset) {{
      delete embed.dataset.fkHtmlSig;
    }}
  }}
  mapEmbedTextOffset(rawSlice, rawStartOffset, nodeText, targetRelIndex) {{
    if (!rawSlice || targetRelIndex < 0)
      return {{ docOffset: -1, nextRawOffset: rawStartOffset }};
    let rawIdx = Math.max(0, rawStartOffset);
    let textIdx = 0;
    const skipTags = () => {{
      while (rawIdx < rawSlice.length && rawSlice.charCodeAt(rawIdx) === 60) {{
        const gt = rawSlice.indexOf(">", rawIdx + 1);
        if (gt === -1)
          break;
        rawIdx = gt + 1;
      }}
    }};
    skipTags();
    while (textIdx < targetRelIndex && rawIdx < rawSlice.length) {{
      skipTags();
      if (rawIdx >= rawSlice.length)
        break;
      const cp = nodeText.codePointAt(textIdx);
      const ch = cp > 65535 ? String.fromCodePoint(cp) : nodeText[textIdx];
      if (rawSlice.startsWith(ch, rawIdx)) {{
        rawIdx += ch.length;
        textIdx += ch.length;
        continue;
      }}
      if (rawSlice.charCodeAt(rawIdx) === 38) {{
        const semi = rawSlice.indexOf(";", rawIdx + 1);
        if (semi !== -1 && semi - rawIdx <= 12) {{
          rawIdx = semi + 1;
          textIdx += ch.length;
          continue;
        }}
      }}
      return {{ docOffset: -1, nextRawOffset: rawStartOffset }};
    }}
    skipTags();
    return {{ docOffset: rawIdx, nextRawOffset: rawIdx }};
  }}
  scanHtmlEmbeds(forceRescan = false) {{
    if (this.destroyed || !this.view || !this.view.contentDOM || !this.linkerCache || !this.linkerCache.cache || !this.linkerCache.cache.isReady)
      return;
    if (this._scanningHtmlEmbeds)
      return;
    this._scanningHtmlEmbeds = true;
    try {{
      const embeds = this.view.contentDOM.querySelectorAll(".cm-html-embed");
      if (!embeds.length)
        return;
      const view = this.view;
      const dom = view.dom;
      let mappedFile = this.viewUpdateDomToFileMap.get(dom);
      if (mappedFile === void 0) {{
        const candidate = this.fileForEditorView(view);
        if (candidate != null) {{
          mappedFile = candidate;
        }} else if (isInHoverPopover(dom)) {{
          mappedFile = this.app.workspace.getActiveFile();
        }} else {{
          mappedFile = (this.lastRealActiveView && this.lastRealActiveView.file) || this.app.workspace.getActiveFile();
        }}
      }}
      const excludedFolders = this.settings.excludedDirectoriesForLinking || [];
      const parentPath = (mappedFile && mappedFile.parent && mappedFile.parent.path) || "";
      const disabled = !this.settings.linkerActivated || (this.settings.tableLinkSuppression && isInTableCellEditor(dom)) || (excludedFolders.length > 0 && excludedFolders.includes(parentPath)) || isLinkingDisabledInNote(mappedFile, this.app, this.settings);
      if (disabled) {{
        embeds.forEach((embed) => this.clearHtmlEmbedVirtualLinks(embed));
        return;
      }}
      const scopes = effectiveScopes(resolveScopeConfig(this.app, this.settings));
      const realLinkedPaths = scopes.length > 0 && mappedFile && this.settings.scopeIncludeRealLinkTargets ? realLinkTargets(this.app, mappedFile) : EMPTY_PATH_SET2;
      const explicitlyLinkedFiles = new Set();
      if (this.settings.excludeLinksToRealLinkedFiles && mappedFile) {{
        const fc = this.app.metadataCache.getFileCache(mappedFile);
        const linkRefs = (fc && fc.links) || [];
        for (let i = 0; i < linkRefs.length; i++) {{
          const dest = this.app.metadataCache.getFirstLinkpathDest(linkRefs[i].link, mappedFile.path);
          if (dest)
            explicitlyLinkedFiles.add(dest);
        }}
      }}
      const doc = view.state.doc;
      let firstOccurrence = null;
      if (this.settings.onlyLinkOnce) {{
        if (!this.firstOccurrenceCache || this.firstOccurrenceCache.doc !== doc) {{
          this.firstOccurrenceCache = {{
            doc,
            ctx: buildFirstOccurrenceContext(doc.toString(), this.settings)
          }};
        }}
        firstOccurrence = this.firstOccurrenceCache.ctx;
      }}
      const baseSig = [
        this.linkerCache.scanGeneration,
        (mappedFile && mappedFile.path) || "",
        this.settings.onlyLinkOnce ? 1 : 0,
        this.settings.allowLinksInHeaders ? 1 : 0,
        this.settings.excludeLinksToRealLinkedFiles ? 1 : 0,
        this.settings.excludeLinksToOwnNote ? 1 : 0,
        this.settings.skipMultipleTargets ? 1 : 0,
        this.settings.enableSymbolExclusion ? 1 : 0
      ].join("|");
      const skipSelector = "a, button, input, textarea, select, option, script, style, code, pre, svg, math, mjx-container, iframe, video, audio, canvas, .virtual-link";
      const mappedPath = (mappedFile && mappedFile.path) || "";
      for (let ei = 0; ei < embeds.length; ei++) {{
        const embed = embeds[ei];
        if (!embed || embed.nodeType !== 1)
          continue;
        if (embed.closest(".HyperMD-codeblock") || (!this.settings.allowLinksInHeaders && embed.closest(".HyperMD-header"))) {{
          if (embed.querySelector(".virtual-link"))
            this.clearHtmlEmbedVirtualLinks(embed);
          continue;
        }}
        let embedDocFrom = -1;
        try {{
          embedDocFrom = view.posAtDOM(embed);
        }} catch (_e) {{
          embedDocFrom = -1;
        }}
        const embedSig = baseSig + "|" + embedDocFrom + "|" + (embed.textContent || "");
        if (!forceRescan && embed.dataset && embed.dataset.fkHtmlSig === embedSig)
          continue;
        this.clearHtmlEmbedVirtualLinks(embed);
        let rawSlice = "";
        if (embedDocFrom >= 0 && embedDocFrom < doc.length) {{
          const line = doc.lineAt(embedDocFrom);
          rawSlice = doc.sliceString(embedDocFrom, line.to);
        }}
        const ownerDoc = embed.ownerDocument || document;
        const walker = ownerDoc.createTreeWalker(embed, NodeFilter.SHOW_TEXT);
        const textNodes = [];
        let node;
        while ((node = walker.nextNode())) {{
          const parentEl = node.parentElement;
          if (!parentEl || parentEl.closest(skipSelector))
            continue;
          const val = node.textContent || "";
          if (!val)
            continue;
          textNodes.push(node);
        }}
        const inHeader = Boolean(embed.closest(".HyperMD-header"));
        let rawCursor = 0;
        let id = 0;
        for (let ti = 0; ti < textNodes.length; ti++) {{
          const textNode = textNodes[ti];
          const text = textNode.textContent || "";
          if (!text)
            continue;
          const parentEl = textNode.parentElement;
          let nodeRawStart = rawCursor;
          if (rawSlice) {{
            const startMap = this.mapEmbedTextOffset(rawSlice, rawCursor, text, 0);
            if (startMap.docOffset >= 0) {{
              nodeRawStart = startMap.docOffset;
            }}
            const endMap = this.mapEmbedTextOffset(rawSlice, nodeRawStart, text, text.length);
            if (endMap.docOffset >= 0) {{
              rawCursor = endMap.nextRawOffset;
            }}
          }}
          this.linkerCache.reset();
          this.linkerCache.cache.pushChar("\\n");
          let matches = [];
          for (let i = 0; i <= text.length; ) {{
            const codePoint = i < text.length ? text.codePointAt(i) : 10;
            const char = i >= text.length ? "\\n" : codePoint > 65535 ? String.fromCodePoint(codePoint) : text[i];
            const isWordBoundary = PrefixTree.checkWordBoundary(char);
            if (this.settings.matchAnyPartsOfWords || this.settings.matchBeginningOfWords || isWordBoundary || this.linkerCache.cache.hasWordEnd()) {{
              const currentNodes = this.linkerCache.cache.getCurrentMatchNodes(i, this.settings.excludeLinksToOwnNote ? mappedFile : null, void 0, mappedFile != null ? mappedFile : null);
              if (currentNodes.length > 0) {{
                for (let ni = 0; ni < currentNodes.length; ni++) {{
                  const mn = currentNodes[ni];
                  if (!PrefixTree.shouldAcceptWordMatch(this.settings, mn.value, mn.startsAtWordBoundary, isWordBoundary))
                    continue;
                  let actualFrom = mn.start;
                  const nTo = mn.end;
                  while (actualFrom < nTo && text[actualFrom] === "\\n")
                    actualFrom++;
                  if (actualFrom >= nTo)
                    continue;
                  const name = text.slice(actualFrom, nTo);
                  let filteredFiles = Array.from(mn.files).filter((file) => {{
                    return !hasExcludedExtension(file.path, this.settings.excludedExtensions) && isVisibleInScope(mappedPath, file.path, scopes, realLinkedPaths);
                  }});
                  if (inHeader && mappedFile) {{
                    filteredFiles = filteredFiles.filter((file) => file.path !== mappedFile.path);
                  }}
                  let ctxDistances;
                  if (this.settings.enableContextDisambiguation && mn.type === 2 /* Header */ && filteredFiles.length > 1) {{
                    const docPosForCtx = embedDocFrom >= 0 ? embedDocFrom + nodeRawStart + actualFrom : 0;
                    const ctx = this.disambiguateFilesByContext(filteredFiles, docPosForCtx, view);
                    filteredFiles = ctx.files;
                    ctxDistances = ctx.distances;
                  }}
                  if (filteredFiles.length > 0) {{
                    const virtualMatch = new VirtualMatch(id++, name, actualFrom, nTo, filteredFiles, mn.type, !isWordBoundary, this.settings, this.plugin, mn.headerId);
                    if (ctxDistances) {{
                      for (const [p, d] of ctxDistances)
                        virtualMatch.setFileContextDistance(p, d);
                    }}
                    if (this.linkerCache.cache.isDerivedKeyword(name)) {{
                      virtualMatch.isFuzzy = true;
                    }}
                    if (filteredFiles.length > 1) {{
                      filteredFiles.forEach((file, idx2) => {{
                        if (idx2 === 0)
                          return;
                        const ownHeaderId = this.linkerCache.cache.getFileHeaderId(file, name);
                        if (ownHeaderId) {{
                          virtualMatch.setFileHeaderId(file, ownHeaderId);
                          return;
                        }}
                        const fileNodes = this.linkerCache.cache.getCurrentMatchNodes(i, null, file, null);
                        if (fileNodes && fileNodes.length > 0 && fileNodes[0].headerId) {{
                          virtualMatch.setFileHeaderId(file, fileNodes[0].headerId);
                        }}
                      }});
                    }}
                    matches.push(virtualMatch);
                  }}
                }}
              }}
            }}
            this.linkerCache.cache.pushChar(char);
            i += char.length;
          }}
          if (matches.length === 0)
            continue;
          matches = VirtualMatch.sort(matches);
          let excludedIntervalTree;
          if (this.settings.enableSymbolExclusion) {{
            excludedIntervalTree = new IntervalTree();
            const startSyms = (this.settings.excludeSymbolStart || "").split(",").map((s) => s.trim()).filter(Boolean);
            const endSyms = (this.settings.excludeSymbolEnd || "").split(",").map((s) => s.trim()).filter(Boolean);
            const pairCount = Math.min(startSyms.length, endSyms.length);
            for (let p = 0; p < pairCount; p++) {{
              const startSym = startSyms[p];
              const endSym = endSyms[p];
              if (!startSym || !endSym || startSym === endSym)
                continue;
              let searchFrom = 0;
              for (; ; ) {{
                const startIdx = text.indexOf(startSym, searchFrom);
                if (startIdx === -1)
                  break;
                const endIdx = text.indexOf(endSym, startIdx + startSym.length);
                const rangeEnd = endIdx === -1 ? text.length : endIdx + endSym.length;
                excludedIntervalTree.insert([startIdx, rangeEnd - 1]);
                searchFrom = startIdx + startSym.length;
              }}
            }}
          }}
          if (this.settings.excludeLinksToRealLinkedFiles) {{
            matches = VirtualMatch.filterAlreadyLinked(matches, explicitlyLinkedFiles);
          }}
          if (firstOccurrence && embedDocFrom >= 0) {{
            matches = matches.filter((addition) => {{
              const mStart = rawSlice ? this.mapEmbedTextOffset(rawSlice, nodeRawStart, text, addition.from).docOffset : addition.from;
              const docPos = mStart >= 0 ? embedDocFrom + mStart : embedDocFrom + nodeRawStart + addition.from;
              return isFirstOccurrence(firstOccurrence, docPos, addition.originText);
            }});
          }}
          matches = VirtualMatch.filterOverlapping(matches, this.settings.onlyLinkOnce, excludedIntervalTree);
          if (matches.length === 0)
            continue;
          const parent = textNode.parentNode;
          if (!parent)
            continue;
          const hasBold = Boolean(parentEl && parentEl.closest("strong, b, .cm-strong"));
          const hasItalic = Boolean(parentEl && parentEl.closest("em, i, .cm-em"));
          const hasHighlight = Boolean(parentEl && parentEl.closest("mark, .cm-highlight"));
          const hasStrike = Boolean(parentEl && parentEl.closest("del, s, strike, .cm-strikethrough"));
          let lastTo = 0;
          for (let mi = 0; mi < matches.length; mi++) {{
            const match = matches[mi];
            match.isBoldContext = hasBold;
            match.isItalicContext = hasItalic;
            match.isHighlightContext = hasHighlight;
            match.isStrikethroughContext = hasStrike;
            match.isInHeaderContext = inHeader;
            match.isTripleStarContext = hasBold && hasItalic;
            const span = match.getCompleteLinkElement(false);
            if (embedDocFrom >= 0) {{
              let docFrom = -1;
              let docTo = -1;
              if (rawSlice) {{
                const sm = this.mapEmbedTextOffset(rawSlice, nodeRawStart, text, match.from);
                const em = this.mapEmbedTextOffset(rawSlice, sm.docOffset >= 0 ? sm.docOffset : nodeRawStart, text, match.to);
                if (sm.docOffset >= 0 && em.docOffset >= 0) {{
                  docFrom = embedDocFrom + sm.docOffset;
                  docTo = embedDocFrom + em.docOffset;
                }}
              }}
              if (docFrom < 0 || docTo < 0) {{
                docFrom = embedDocFrom + nodeRawStart + match.from;
                docTo = embedDocFrom + nodeRawStart + match.to;
              }}
              const anchors = span.querySelectorAll("a.virtual-link-a");
              anchors.forEach((a) => {{
                a.setAttribute("from", String(docFrom));
                a.setAttribute("to", String(docTo));
              }});
            }}
            span.addEventListener("mousedown", (e) => {{
              if (e.button === 0 && !e.altKey) {{
                const hit = e.target && typeof e.target.closest === "function" ? e.target.closest(".virtual-link-a") : null;
                if (hit) {{
                  e.preventDefault();
                  e.stopPropagation();
                }}
              }}
            }}, true);
            if (match.from > lastTo) {{
              parent.insertBefore(ownerDoc.createTextNode(text.slice(lastTo, match.from)), textNode);
            }}
            parent.insertBefore(span, textNode);
            lastTo = match.to;
          }}
          if (lastTo < text.length) {{
            parent.insertBefore(ownerDoc.createTextNode(text.slice(lastTo)), textNode);
          }}
          parent.removeChild(textNode);
        }}
        if (embed.dataset) {{
          embed.dataset.fkHtmlSig = embedSig;
        }}
      }}
    }} finally {{
      this._scanningHtmlEmbeds = false;
    }}
  }}
  {M3_END}
  buildDecorations(view, viewIsActive = true) {{"""


def strip_existing_markers(src: str) -> str:
    out = src
    out = re.sub(
        r"    " + re.escape(M1A_START) + r"[\s\S]*?" + re.escape(M1A_END),
        lambda _m: ANCHOR_1A_ORIG,
        out,
    )
    out = re.sub(
        r"        " + re.escape(M1B_START) + r"[\s\S]*?" + re.escape(M1B_END),
        lambda _m: ANCHOR_1B_ORIG,
        out,
    )
    out = re.sub(
        r"\n    " + re.escape(M2A_START) + r"[\s\S]*?" + re.escape(M2A_END),
        "",
        out,
    )
    out = re.sub(
        r"      " + re.escape(M2B_START) + r"[\s\S]*?" + re.escape(M2B_END) + r"\n",
        "",
        out,
    )
    out = re.sub(
        r"\n    " + re.escape(M2C_START) + r"[\s\S]*?" + re.escape(M2C_END),
        "",
        out,
    )
    out = re.sub(
        r"\n    " + re.escape(M2D_START) + r"[\s\S]*?" + re.escape(M2D_END),
        "",
        out,
    )
    out = re.sub(
        r"  " + re.escape(M3_START) + r"[\s\S]*?" + re.escape(M3_END) + r"\n",
        "",
        out,
    )
    return out


ALL_MARKERS = [
    (M1A_START, M1A_END),
    (M1B_START, M1B_END),
    (M2A_START, M2A_END),
    (M2B_START, M2B_END),
    (M2C_START, M2C_END),
    (M2D_START, M2D_END),
    (M3_START, M3_END),
]


def is_patched(src: str) -> bool:
    return all(ms in src and me in src for ms, me in ALL_MARKERS)


def has_current_version(src: str) -> bool:
    return is_patched(src) and f"(v{PATCH_VERSION})" in src


def make_backup(target: Path) -> Path:
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    dst = BACKUP_ROOT / f"{ts}_patch_fakelink_inline_html" / "main.js"
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(target, dst)
    return dst


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Fix fakelink virtual links inside inline HTML tags (Live Preview & Reading View)"
    )
    parser.add_argument("--target", type=Path, default=DEFAULT_TARGET)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true", help="Check patch status")
    group.add_argument("--status", action="store_true", help="Alias for --check")
    group.add_argument("--dry-run", action="store_true", help="Validate anchors without writing")
    group.add_argument("--apply", action="store_true", help="Backup and apply patch")
    args = parser.parse_args()

    target: Path = args.target
    if not target.exists():
        print(f"MISSING: {target}", file=sys.stderr)
        return 1

    src = target.read_text(encoding="utf-8")

    pairs = [
        ("Hunk 1a (Reading View tags whitelist)", ANCHOR_1A_ORIG, ANCHOR_1A_PATCHED),
        ("Hunk 1b (Reading View skip a/code/pre)", ANCHOR_1B_ORIG, ANCHOR_1B_PATCHED),
        ("Hunk 2a (AutoLinkerPlugin constructor)", ANCHOR_2A_ORIG, ANCHOR_2A_PATCHED),
        ("Hunk 2b (AutoLinkerPlugin update)", ANCHOR_2B_ORIG, ANCHOR_2B_PATCHED),
        ("Hunk 2c (AutoLinkerPlugin rebuildFromView)", ANCHOR_2C_ORIG, ANCHOR_2C_PATCHED),
        ("Hunk 2d (AutoLinkerPlugin destroy)", ANCHOR_2D_ORIG, ANCHOR_2D_PATCHED),
        ("Hunk 3 (AutoLinkerPlugin .cm-html-embed scanner)", ANCHOR_3_ORIG, ANCHOR_3_PATCHED),
    ]

    if args.check or args.status:
        if has_current_version(src):
            print(f"ALREADY_PATCHED (v{PATCH_VERSION}): {target}")
            return 0
        base = strip_existing_markers(src)
        missing = [n for n, a, _p in pairs if base.count(a) != 1]
        if missing:
            print(f"ANCHOR_MISMATCH: {', '.join(missing)}", file=sys.stderr)
            return 2
        print(f"PENDING (v{PATCH_VERSION}): {target}")
        return 0

    base = strip_existing_markers(src)
    for name, orig, _patched in pairs:
        cnt = base.count(orig)
        if cnt != 1:
            print(f"ANCHOR_MISMATCH in {name}: count={cnt}", file=sys.stderr)
            return 2

    out = base
    for _name, orig, patched in pairs:
        out = out.replace(orig, patched, 1)

    if args.dry_run:
        print(f"DRY_RUN_OK (v{PATCH_VERSION}): {len(pairs)}/{len(pairs)} anchors matched cleanly")
        return 0

    if has_current_version(src):
        print(f"ALREADY_PATCHED (v{PATCH_VERSION}): {target}")
        return 0

    bak = make_backup(target)
    target.write_text(out, encoding="utf-8")
    print(f"PATCH_APPLIED_OK (v{PATCH_VERSION}, {len(pairs)}/{len(pairs)} anchors; backup={bak})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
