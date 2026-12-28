#!/usr/bin/env python3
"""
Idempotent patch for Obsidian Cloze plugin (cloze v0.1.18):
Adds a unified occlusion toggle ("统一遮挡开关") covering all highlight,
underline, and colored/annotated inline formats used in the vault:
  - ==highlight== / <mark> / .cm-highlight / .aih-highlight
  - <u> / <ins>
  - <font color> / <span style="color|background|text-decoration|border-bottom">
    (explicitly excludes font-size-only <span> and UI chrome tokens)

Features:
  1. New master setting `includeAllEmphasis` (displayed first under Auto Convert)
     plus individual `includeColoredText` toggle.
  2. Unified command `cloze:toggle-unified-mode` for quick hotkey/palette toggle.
  3. Accurate mode-class syncing (`.cloze-unified-on`, `.cloze-hl-on`,
     `.cloze-ul-on`, `.cloze-color-on`) across Reading View & Live Preview.
  4. Skips nested cloze targets and UI chrome/empty elements to avoid double-wrapping.
  5. Gates Live Preview CSS rules behind mode classes so toggling OFF truly reveals.

Usage:
    python3 "scripts/patch_cloze_unified_toggle.py" --check
    python3 "scripts/patch_cloze_unified_toggle.py" --apply
    OBSIDIAN_VAULT="/path/to/vault" python3 "scripts/patch_cloze_unified_toggle.py" --apply
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

DEFAULT_VAULT = Path("/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本")
VAULT = Path(os.environ.get("OBSIDIAN_VAULT", str(DEFAULT_VAULT)))
CLOZE_DIR = VAULT / ".obsidian" / "plugins" / "cloze"
MAIN_JS = CLOZE_DIR / "main.js"
STYLES_CSS = CLOZE_DIR / "styles.css"

CSS_PATCH_MARKER = "/* PATCH: cloze-unified-toggle */"

JS_REPLACEMENTS = [
    (
        "en i18n unified & colored text strings",
        '  toggle_cloze: "Toggle all clozes",',
        '  toggle_cloze: "Toggle all clozes",\n'
        '  toggle_unified_mode: "Toggle unified occlusion mode (highlight / underline / colored text)",\n'
        '  setting_unified_toggle: "Unified occlusion toggle (highlights / underlines / colored text)",\n'
        '  setting_unified_toggle_desc: "One master switch to occlude ==highlights==, <mark>, .aih-highlight, <u>/<ins>, <font color>, and <span> with color/background/text-decoration/border-bottom. When off, only individual toggles below apply.",\n'
        '  setting_colored_text: "Colored & styled inline text",\n'
        '  setting_colored_text_desc: "Enable to convert <font color> and <span> with color/background/text-decoration/border-bottom into clozes (excludes font-size-only <span>).",',
    ),
    (
        "zh i18n unified & colored text strings",
        '  toggle_cloze: "\\u663E/\\u9690\\u6240\\u6709\\u586B\\u7A7A",',
        '  toggle_cloze: "\\u663E/\\u9690\\u6240\\u6709\\u586B\\u7A7A",\n'
        '  toggle_unified_mode: "切换统一遮挡模式（高亮 / 下划线 / 彩色字）",\n'
        '  setting_unified_toggle: "统一遮挡开关（高亮 / 下划线 / 彩色字）",\n'
        '  setting_unified_toggle_desc: "一键统一遮挡库内全部强调格式：==高亮==、<mark>、.aih-highlight、<u>/<ins> 下划线、<font color> 及带 color/background/text-decoration/border-bottom 的 <span>；关闭后仅按下方单项开关生效。",\n'
        '  setting_colored_text: "彩色文字与特殊标注",\n'
        '  setting_colored_text_desc: "启用后，<font color> 及带 color/background/text-decoration/border-bottom 的 <span> 也将转换为填空（排除仅改字号的 <span>）。",',
    ),
    (
        "DEFAULT_SETTINGS add includeAllEmphasis & includeColoredText",
        '  includeHighlighted: false,\n  includeUnderlined: false,',
        '  includeAllEmphasis: false,\n  includeHighlighted: false,\n  includeUnderlined: false,\n  includeColoredText: false,',
    ),
    (
        "SettingTab add unified toggle at top of Auto Convert",
        '  displayAutoConvert(containerEl) {\n'
        '    containerEl.createEl("h2", { text: lang_default.setting_auto_convert });\n'
        '    new import_obsidian.Setting(containerEl).setName(lang_default.setting_highlight).setDesc(lang_default.setting_highlight_desc).addToggle((toggle) => toggle.setValue(this.plugin.settings.includeHighlighted).onChange((value) => {\n'
        '      this.plugin.settings.includeHighlighted = value;\n'
        '      this.plugin.saveSettings();\n'
        '    }));',
        '  displayAutoConvert(containerEl) {\n'
        '    containerEl.createEl("h2", { text: lang_default.setting_auto_convert });\n'
        '    new import_obsidian.Setting(containerEl).setName(lang_default.setting_unified_toggle).setDesc(lang_default.setting_unified_toggle_desc).addToggle((toggle) => toggle.setValue(!!this.plugin.settings.includeAllEmphasis).onChange(async (value) => {\n'
        '      this.plugin.settings.includeAllEmphasis = value;\n'
        '      await this.plugin.saveSettings();\n'
        '      this.plugin.syncAllViewsModeClasses();\n'
        '      this.plugin.refreshOpenPreviewLeaves();\n'
        '    }));\n'
        '    new import_obsidian.Setting(containerEl).setName(lang_default.setting_highlight).setDesc(lang_default.setting_highlight_desc).addToggle((toggle) => toggle.setValue(this.plugin.settings.includeHighlighted).onChange(async (value) => {\n'
        '      this.plugin.settings.includeHighlighted = value;\n'
        '      await this.plugin.saveSettings();\n'
        '      this.plugin.syncAllViewsModeClasses();\n'
        '      this.plugin.refreshOpenPreviewLeaves();\n'
        '    }));',
    ),
    (
        "SettingTab add colored text toggle and sync underline toggle",
        '    new import_obsidian.Setting(containerEl).setName(lang_default.setting_underline).setDesc(lang_default.setting_underline_desc).addToggle((toggle) => toggle.setValue(this.plugin.settings.includeUnderlined).onChange((value) => {\n'
        '      this.plugin.settings.includeUnderlined = value;\n'
        '      this.plugin.saveSettings();\n'
        '    }));',
        '    new import_obsidian.Setting(containerEl).setName(lang_default.setting_underline).setDesc(lang_default.setting_underline_desc).addToggle((toggle) => toggle.setValue(this.plugin.settings.includeUnderlined).onChange(async (value) => {\n'
        '      this.plugin.settings.includeUnderlined = value;\n'
        '      await this.plugin.saveSettings();\n'
        '      this.plugin.syncAllViewsModeClasses();\n'
        '      this.plugin.refreshOpenPreviewLeaves();\n'
        '    }));\n'
        '    new import_obsidian.Setting(containerEl).setName(lang_default.setting_colored_text).setDesc(lang_default.setting_colored_text_desc).addToggle((toggle) => toggle.setValue(!!this.plugin.settings.includeColoredText).onChange(async (value) => {\n'
        '      this.plugin.settings.includeColoredText = value;\n'
        '      await this.plugin.saveSettings();\n'
        '      this.plugin.syncAllViewsModeClasses();\n'
        '      this.plugin.refreshOpenPreviewLeaves();\n'
        '    }));',
    ),
    (
        "clozeSelector expand unified / colored / underline selectors",
        '    this.clozeSelector = () => {\n'
        '      const selectors = [".cloze-span"];\n'
        '      if (this.settings.includeHighlighted) {\n'
        '        selectors.push("mark");\n'
        '        selectors.push(".cm-highlight");\n'
        '        selectors.push(".aih-highlight");\n'
        '      }\n'
        '      if (this.settings.includeUnderlined) {\n'
        '        selectors.push("u");\n'
        '      }\n'
        '      if (this.settings.includeBolded) {\n'
        '        selectors.push("strong");\n'
        '        selectors.push(".cm-strong");\n'
        '      }\n'
        '      if (this.settings.includeItalics) {\n'
        '        selectors.push("em");\n'
        '        selectors.push(".cm-em");\n'
        '      }\n'
        '      return selectors.join(", ");\n'
        '    };',
        '    this.getEffectiveFlags = () => {\n'
        '      const unified = !!this.settings.includeAllEmphasis;\n'
        '      return {\n'
        '        unified,\n'
        '        hl: unified || !!this.settings.includeHighlighted,\n'
        '        ul: unified || !!this.settings.includeUnderlined,\n'
        '        color: unified || !!this.settings.includeColoredText\n'
        '      };\n'
        '    };\n'
        '    this.shouldSkipClozeEl = (el) => {\n'
        '      if (!el || !el.tagName) return true;\n'
        '      if (!(el.textContent || "").trim()) return true;\n'
        '      if (el.closest(".cm-formatting, .cm-fold-indicator, .collapse-indicator, .virtual-link-icon, .copy-code-button, button, .clickable-icon, .view-header, .markdown-source-view .cm-gutters")) return true;\n'
        '      if (el.parentElement && el.parentElement.closest("." + CLASSES.cloze)) return true;\n'
        '      return false;\n'
        '    };\n'
        '    this.clozeSelector = () => {\n'
        '      const selectors = [".cloze-span"];\n'
        '      const flags = this.getEffectiveFlags();\n'
        '      if (flags.hl) {\n'
        '        selectors.push("mark");\n'
        '        selectors.push(".cm-highlight");\n'
        '        selectors.push(".aih-highlight");\n'
        '      }\n'
        '      if (flags.ul) {\n'
        '        selectors.push("u");\n'
        '        selectors.push("ins");\n'
        '      }\n'
        '      if (flags.color) {\n'
        '        selectors.push("font[color]");\n'
        '        selectors.push(\'span[style*="color" i]\');\n'
        '        selectors.push(\'span[style*="background" i]\');\n'
        '        selectors.push(\'span[style*="text-decoration" i]\');\n'
        '        selectors.push(\'span[style*="border-bottom" i]\');\n'
        '      }\n'
        '      if (this.settings.includeBolded) {\n'
        '        selectors.push("strong");\n'
        '        selectors.push(".cm-strong");\n'
        '      }\n'
        '      if (this.settings.includeItalics) {\n'
        '        selectors.push("em");\n'
        '        selectors.push(".cm-em");\n'
        '      }\n'
        '      return selectors.join(", ");\n'
        '    };',
    ),
    (
        "onload sync view mode classes on open and leaf changes",
        '    this.initNewWindowPageClickEvent();\n  }',
        '    this.initNewWindowPageClickEvent();\n'
        '    this.syncAllViewsModeClasses();\n'
        '    this.registerEvent(this.app.workspace.on("layout-change", () => this.syncAllViewsModeClasses()));\n'
        '    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.syncAllViewsModeClasses()));\n'
        '  }',
    ),
    (
        "initCommand register toggle-unified-mode",
        '    this.addCommand({\n'
        '      id: "toggle-cloze",\n'
        '      name: lang_default.toggle_cloze,\n'
        '      callback: () => {\n'
        '        if (this.checkTags()) {\n'
        '          this.togglePageAllHide();\n'
        '        }\n'
        '      }\n'
        '    });',
        '    this.addCommand({\n'
        '      id: "toggle-cloze",\n'
        '      name: lang_default.toggle_cloze,\n'
        '      callback: () => {\n'
        '        if (this.checkTags()) {\n'
        '          this.togglePageAllHide();\n'
        '        }\n'
        '      }\n'
        '    });\n'
        '    this.addCommand({\n'
        '      id: "toggle-unified-mode",\n'
        '      name: lang_default.toggle_unified_mode,\n'
        '      callback: async () => {\n'
        '        this.settings.includeAllEmphasis = !this.settings.includeAllEmphasis;\n'
        '        await this.saveSettings();\n'
        '        this.syncAllViewsModeClasses();\n'
        '        this.refreshOpenPreviewLeaves();\n'
        '        new import_obsidian3.Notice(this.settings.includeAllEmphasis ? "已开启统一遮挡（高亮 / 下划线 / 彩色字）" : "已关闭统一遮挡，恢复单项开关");\n'
        '      }\n'
        '    });',
    ),
    (
        "processElements skip nested/UI elements and watch unified flag",
        '      const processElements = (onlyNew = false) => {\n'
        '        const shouldHide = this.isAllHide();\n'
        '        element.querySelectorAll(this.clozeSelector()).forEach(($cloze) => {\n'
        '          const isNew = !$cloze.classList.contains(CLASSES.cloze);\n'
        '          if (isNew) {\n'
        '            this.renderCloze($cloze);\n'
        '            if (this.settings.hoverToReveal) {\n'
        '              this.initClozeMouseOverReveal($cloze);\n'
        '            }\n'
        '          }\n'
        '          if (!onlyNew || isNew) {\n'
        '            if (shouldHide) {\n'
        '              this.hideClozeContent($cloze);\n'
        '            } else {\n'
        '              this.showClozeContent($cloze);\n'
        '            }\n'
        '          }\n'
        '        });\n'
        '      };\n'
        '      processElements(false);\n'
        '      if (this.settings.includeHighlighted) {\n'
        '        window.setTimeout(() => processElements(true), 150);\n'
        '        window.setTimeout(() => processElements(true), 500);\n'
        '      }',
        '      const processElements = (onlyNew = false) => {\n'
        '        const shouldHide = this.isAllHide();\n'
        '        element.querySelectorAll(this.clozeSelector()).forEach(($cloze) => {\n'
        '          if (this.shouldSkipClozeEl($cloze)) return;\n'
        '          const isNew = !$cloze.classList.contains(CLASSES.cloze);\n'
        '          if (isNew) {\n'
        '            this.renderCloze($cloze);\n'
        '            if (this.settings.hoverToReveal) {\n'
        '              this.initClozeMouseOverReveal($cloze);\n'
        '            }\n'
        '          }\n'
        '          if (!onlyNew || isNew) {\n'
        '            if (shouldHide) {\n'
        '              this.hideClozeContent($cloze);\n'
        '            } else {\n'
        '              this.showClozeContent($cloze);\n'
        '            }\n'
        '          }\n'
        '        });\n'
        '      };\n'
        '      processElements(false);\n'
        '      if (this.getEffectiveFlags().hl || this.getEffectiveFlags().color) {\n'
        '        window.setTimeout(() => processElements(true), 150);\n'
        '        window.setTimeout(() => processElements(true), 500);\n'
        '      }',
    ),
    (
        "resolveClozeTarget support unified highlight click",
        '    if (!$cloze && this.settings.includeHighlighted && this.checkTags() && target && typeof target.closest === "function") {',
        '    if (!$cloze && this.getEffectiveFlags().hl && this.checkTags() && target && typeof target.closest === "function") {',
    ),
    (
        "toggleAllHide & togglePageAllHide sync mode classes and skip nested/UI",
        '  toggleAllHide(dom = document, hide) {\n'
        '    if (dom && this.checkTags()) {\n'
        '      const marks = dom.querySelectorAll(this.clozeSelector());\n'
        '      const isPreview = this.isPreviewMode();\n'
        '      marks.forEach((mark) => {\n'
        '        if (isPreview && !mark.classList.contains(CLASSES.cloze)) {\n'
        '          this.renderCloze(mark);\n'
        '          if (this.settings.hoverToReveal) {\n'
        '            this.initClozeMouseOverReveal(mark);\n'
        '          }\n'
        '        }\n'
        '        if (hide) {\n'
        '          this.hideClozeContent(mark);\n'
        '        } else {\n'
        '          this.showClozeContent(mark);\n'
        '        }\n'
        '      });\n'
        '    }\n'
        '  }\n'
        '  togglePageAllHide() {\n'
        '    const mostRecentLeaf = this.app.workspace.getMostRecentLeaf();\n'
        '    if (!mostRecentLeaf)\n'
        '      return;\n'
        '    const leafContainer = mostRecentLeaf.containerEl;\n'
        '    if (!leafContainer)\n'
        '      return;\n'
        '    if (this.isPreviewMode()) {\n'
        '      const nodeContainers = leafContainer.querySelectorAll(".markdown-preview-view");\n'
        '      nodeContainers.forEach((nodeContainer) => {\n'
        '        this.toggleAllHide(nodeContainer, !this.isPreviewHide);\n'
        '      });\n'
        '      this.isPreviewHide = !this.isPreviewHide;\n'
        '    } else {\n'
        '      const nodeContainers = leafContainer.querySelectorAll(".markdown-source-view");\n'
        '      const nextHide = !Array.from(nodeContainers).some((el) => el.classList.contains("cloze-all-hide"));\n'
        '      nodeContainers.forEach((nodeContainer) => {\n'
        '        nodeContainer.classList.toggle("cloze-all-hide", nextHide);\n'
        '        this.toggleAllHide(nodeContainer, nextHide);\n'
        '      });\n'
        '      this.isSourceHide = nextHide;\n'
        '    }\n'
        '  }',
        '  syncViewModeClasses(el) {\n'
        '    if (!el || !el.classList) return;\n'
        '    const flags = this.getEffectiveFlags();\n'
        '    el.classList.toggle("cloze-unified-on", flags.unified);\n'
        '    el.classList.toggle("cloze-hl-on", flags.hl);\n'
        '    el.classList.toggle("cloze-ul-on", flags.ul);\n'
        '    el.classList.toggle("cloze-color-on", flags.color);\n'
        '  }\n'
        '  syncAllViewsModeClasses() {\n'
        '    document.querySelectorAll(".markdown-source-view, .markdown-preview-view").forEach((el) => {\n'
        '      this.syncViewModeClasses(el);\n'
        '    });\n'
        '  }\n'
        '  refreshOpenPreviewLeaves() {\n'
        '    this.app.workspace.iterateAllLeaves((leaf) => {\n'
        '      const view = leaf.view;\n'
        '      if (view && view.getViewType && view.getViewType() === "markdown" && view.getMode && view.getMode() === "preview") {\n'
        '        if (view.previewMode && typeof view.previewMode.rerender === "function") {\n'
        '          view.previewMode.rerender(true);\n'
        '        }\n'
        '      }\n'
        '    });\n'
        '  }\n'
        '  toggleAllHide(dom = document, hide) {\n'
        '    if (dom && this.checkTags()) {\n'
        '      const isPreview = this.isPreviewMode();\n'
        '      const scope = dom.querySelector && !isPreview ? (dom.querySelector(".cm-content") || dom) : dom;\n'
        '      const marks = scope.querySelectorAll(this.clozeSelector());\n'
        '      marks.forEach((mark) => {\n'
        '        if (this.shouldSkipClozeEl(mark)) return;\n'
        '        if (isPreview && !mark.classList.contains(CLASSES.cloze)) {\n'
        '          this.renderCloze(mark);\n'
        '          if (this.settings.hoverToReveal) {\n'
        '            this.initClozeMouseOverReveal(mark);\n'
        '          }\n'
        '        }\n'
        '        if (hide) {\n'
        '          this.hideClozeContent(mark);\n'
        '        } else {\n'
        '          this.showClozeContent(mark);\n'
        '        }\n'
        '      });\n'
        '    }\n'
        '  }\n'
        '  togglePageAllHide() {\n'
        '    const mostRecentLeaf = this.app.workspace.getMostRecentLeaf();\n'
        '    if (!mostRecentLeaf)\n'
        '      return;\n'
        '    const leafContainer = mostRecentLeaf.containerEl;\n'
        '    if (!leafContainer)\n'
        '      return;\n'
        '    if (this.isPreviewMode()) {\n'
        '      const nodeContainers = leafContainer.querySelectorAll(".markdown-preview-view");\n'
        '      nodeContainers.forEach((nodeContainer) => {\n'
        '        this.syncViewModeClasses(nodeContainer);\n'
        '        this.toggleAllHide(nodeContainer, !this.isPreviewHide);\n'
        '      });\n'
        '      this.isPreviewHide = !this.isPreviewHide;\n'
        '    } else {\n'
        '      const nodeContainers = leafContainer.querySelectorAll(".markdown-source-view");\n'
        '      const nextHide = !Array.from(nodeContainers).some((el) => el.classList.contains("cloze-all-hide"));\n'
        '      nodeContainers.forEach((nodeContainer) => {\n'
        '        this.syncViewModeClasses(nodeContainer);\n'
        '        nodeContainer.classList.toggle("cloze-all-hide", nextHide);\n'
        '        this.toggleAllHide(nodeContainer, nextHide);\n'
        '      });\n'
        '      this.isSourceHide = nextHide;\n'
        '    }\n'
        '  }',
    ),
]

CSS_OLD_BLOCK = """.cloze-hide:not(.cloze-hint),
.markdown-source-view.cloze-all-hide .cm-highlight,
.markdown-source-view.cloze-all-hide .cm-highlight *,
.markdown-source-view.cloze-all-hide mark,
.markdown-source-view.cloze-all-hide mark *,
.markdown-source-view.cloze-all-hide .aih-highlight,
.markdown-source-view.cloze-all-hide .aih-highlight *,
.markdown-source-view.cloze-all-hide .cloze-span,
.markdown-source-view.cloze-all-hide .cloze-span *,
.markdown-source-view.cloze-all-hide .virtual-link-in-highlight,
.markdown-source-view.cloze-all-hide .virtual-link-in-highlight * {
	color: transparent !important;
	-webkit-text-fill-color: transparent !important;
	text-shadow: none !important;
	text-decoration-color: transparent !important;
}"""

CSS_NEW_BLOCK = """/* PATCH: cloze-unified-toggle */
.cloze-hide:not(.cloze-hint),
.markdown-source-view.cloze-all-hide .cm-content .cloze-span,
.markdown-source-view.cloze-all-hide .cm-content .cloze-span *,
.markdown-source-view.cloze-all-hide.cloze-hl-on .cm-content .cm-highlight,
.markdown-source-view.cloze-all-hide.cloze-hl-on .cm-content .cm-highlight *,
.markdown-source-view.cloze-all-hide.cloze-hl-on .cm-content mark,
.markdown-source-view.cloze-all-hide.cloze-hl-on .cm-content mark *,
.markdown-source-view.cloze-all-hide.cloze-hl-on .cm-content .aih-highlight,
.markdown-source-view.cloze-all-hide.cloze-hl-on .cm-content .aih-highlight *,
.markdown-source-view.cloze-all-hide.cloze-hl-on .cm-content .virtual-link-in-highlight,
.markdown-source-view.cloze-all-hide.cloze-hl-on .cm-content .virtual-link-in-highlight *,
.markdown-source-view.cloze-all-hide.cloze-ul-on .cm-content u,
.markdown-source-view.cloze-all-hide.cloze-ul-on .cm-content u *,
.markdown-source-view.cloze-all-hide.cloze-ul-on .cm-content ins,
.markdown-source-view.cloze-all-hide.cloze-ul-on .cm-content ins *,
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content font[color],
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content font[color] *,
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content span[style*="color" i],
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content span[style*="color" i] *,
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content span[style*="background" i],
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content span[style*="background" i] *,
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content span[style*="text-decoration" i],
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content span[style*="text-decoration" i] *,
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content span[style*="border-bottom" i],
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content span[style*="border-bottom" i] *,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content .cm-highlight,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content .cm-highlight *,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content mark,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content mark *,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content .aih-highlight,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content .aih-highlight *,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content .virtual-link-in-highlight,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content .virtual-link-in-highlight *,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content u,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content u *,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content ins,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content ins *,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content font[color],
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content font[color] *,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content span[style*="color" i],
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content span[style*="color" i] *,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content span[style*="background" i],
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content span[style*="background" i] *,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content span[style*="text-decoration" i],
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content span[style*="text-decoration" i] *,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content span[style*="border-bottom" i],
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content span[style*="border-bottom" i] * {
	color: transparent !important;
	-webkit-text-fill-color: transparent !important;
	text-shadow: none !important;
	text-decoration-color: transparent !important;
}

/* Slot underline indicator for hidden colored/underlined spans in Live Preview */
.markdown-source-view.cloze-all-hide.cloze-ul-on .cm-content u,
.markdown-source-view.cloze-all-hide.cloze-ul-on .cm-content ins,
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content font[color],
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content span[style*="color" i],
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content span[style*="background" i],
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content span[style*="text-decoration" i],
.markdown-source-view.cloze-all-hide.cloze-color-on .cm-content span[style*="border-bottom" i],
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content u,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content ins,
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content font[color],
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content span[style*="color" i],
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content span[style*="background" i],
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content span[style*="text-decoration" i],
.markdown-source-view.cloze-all-hide.cloze-unified-on .cm-content span[style*="border-bottom" i] {
	border-bottom: var(--cloze-underline-width) var(--cloze-underline-style) var(--cloze-underline-color) !important;
}"""


def check_js(src: str) -> tuple[str, list[str]]:
    pending = []
    mismatched = []
    for label, old, new in JS_REPLACEMENTS:
        if new in src:
            continue
        if src.count(old) == 1:
            pending.append(label)
        else:
            mismatched.append(f"{label} (found old={src.count(old)}, new={src.count(new)})")
    if mismatched:
        return "ANCHOR_MISMATCH", mismatched
    if pending:
        return "PENDING", pending
    return "APPLIED", []


def check_css(src: str) -> str:
    if CSS_PATCH_MARKER in src:
        return "APPLIED"
    if src.count(CSS_OLD_BLOCK) == 1:
        return "PENDING"
    return "ANCHOR_MISMATCH"


def main() -> int:
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true")
    group.add_argument("--apply", action="store_true")
    args = parser.parse_args()

    if not MAIN_JS.exists() or not STYLES_CSS.exists():
        print(f"MISSING: cloze plugin files not found under {CLOZE_DIR}")
        return 2

    js = MAIN_JS.read_text(encoding="utf-8")
    css = STYLES_CSS.read_text(encoding="utf-8")

    js_state, js_details = check_js(js)
    css_state = check_css(css)

    if args.check:
        print(f"main.js: {js_state}" + (f" -> {js_details}" if js_details else ""))
        print(f"styles.css: {css_state}")
        return 0 if (js_state == "APPLIED" and css_state == "APPLIED") else 1

    if js_state == "ANCHOR_MISMATCH" or css_state == "ANCHOR_MISMATCH":
        print(f"ANCHOR_MISMATCH: main.js={js_state} {js_details}, styles.css={css_state}")
        return 2

    if js_state == "APPLIED" and css_state == "APPLIED":
        print("ALREADY APPLIED (no changes written)")
        return 0

    # Backup before modifying
    backup_root = VAULT.parent / "backups" / "obsidian-plugins"
    if backup_root.parent.exists():
        ts = datetime.now().strftime("%Y%m%d_%H%M%S")
        bdir = backup_root / f"{ts}_patch_cloze"
        bdir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(MAIN_JS, bdir / "main.js")
        shutil.copy2(STYLES_CSS, bdir / "styles.css")

    if js_state == "PENDING":
        new_js = js
        for label, old, new in JS_REPLACEMENTS:
            if new in new_js:
                continue
            if new_js.count(old) != 1:
                print(f"ERROR: anchor mismatch during apply at '{label}'")
                return 2
            new_js = new_js.replace(old, new, 1)
        MAIN_JS.write_text(new_js, encoding="utf-8")
        # Syntax check if node is available
        node = shutil.which("node")
        if node:
            res = subprocess.run([node, "--check", str(MAIN_JS)], capture_output=True, text=True)
            if res.returncode != 0:
                MAIN_JS.write_text(js, encoding="utf-8")
                print(f"SYNTAX CHECK FAILED, rolled back:\n{res.stderr}")
                return 3

    if css_state == "PENDING":
        new_css = css.replace(CSS_OLD_BLOCK, CSS_NEW_BLOCK, 1)
        STYLES_CSS.write_text(new_css, encoding="utf-8")

    # Re-verify
    js_after, _ = check_js(MAIN_JS.read_text(encoding="utf-8"))
    css_after = check_css(STYLES_CSS.read_text(encoding="utf-8"))
    print(f"APPLIED: main.js={js_after}, styles.css={css_after}")
    return 0 if (js_after == "APPLIED" and css_after == "APPLIED") else 4


if __name__ == "__main__":
    sys.exit(main())
