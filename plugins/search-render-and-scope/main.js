const { Plugin, MarkdownRenderer, Component, MarkdownView, Notice, TFolder, TFile } = require("obsidian");

const EXCLUDED_SOURCE_TYPES = new Set([
  "textbook_zero_diff_beautified",
  "textbook_toc",
]);
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg|bmp|avif|heic)(?:[?#].*)?$/i;
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml|bmp|avif);/i;

function normalizeVaultPath(baseFilePath, rawRelPath) {
  const cleanRel = String(rawRelPath || "").split(/[?#]/)[0].trim();
  if (!cleanRel) return "";
  let decoded = cleanRel;
  try {
    decoded = decodeURIComponent(cleanRel);
  } catch (_) {}
  const baseParts =
    decoded.startsWith("/") || !baseFilePath
      ? []
      : String(baseFilePath).split("/").slice(0, -1);
  const segs = baseParts.concat(decoded.replace(/^\/+/, "").split("/"));
  const out = [];
  for (const s of segs) {
    if (!s || s === ".") continue;
    if (s === "..") {
      if (out.length) out.pop();
    } else {
      out.push(s);
    }
  }
  return out.join("/");
}

function createImageBadgeEl(text, extraCls = "") {
  const badge = document.createElement("span");
  badge.className = extraCls ? `srs-img-badge ${extraCls}` : "srs-img-badge";
  badge.textContent = text;
  return badge;
}

function createImageThumbEl(info, sourcePath, inTable) {
  const wrap = document.createElement("span");
  wrap.className = inTable ? "srs-img-thumb-wrap is-in-table" : "srs-img-thumb-wrap";
  wrap.dataset.srsImgSrc = info.src;
  wrap.dataset.srsImgLabel = info.label || "图片";
  wrap.dataset.srsImgNote = sourcePath || "";
  if (info.vaultPath) wrap.dataset.srsImgFile = info.vaultPath;
  wrap.title = `${info.label || "图片"}（悬停放大，点击全屏查看）`;

  const img = document.createElement("img");
  img.className = "srs-img-thumb";
  img.src = info.src;
  img.alt = info.label || "图片";
  img.loading = "lazy";
  img.decoding = "async";
  img.draggable = false;
  if (info.isRemote) {
    img.referrerPolicy = "no-referrer";
  }
  wrap.appendChild(img);
  return wrap;
}

const PATH_PREFIX_RE = /^\s*path:"([^"]+)"\s*/i;
const RECENT_FOLDERS_KEY = "srs_recent_folders_v1";
const EXPANDED_FOLDERS_KEY = "srs_expanded_folders_v1";
const SEARCH_HISTORY_KEY = "srs_search_history_v1";
const FLOAT_SEARCH_SPLIT_RATIO_KEY = "srs_fs_split_ratio_v1";
const CMDK_SPLIT_RATIO_KEY = "srs_cmdk_split_ratio_v1";
const FLOAT_SEARCH_MODAL_SIZE_KEY = "srs_fs_modal_size_v1";
const CMDK_MODAL_SIZE_KEY = "srs_cmdk_modal_size_v1";
const OPERATOR_SUGGEST_RE = /(?:^|\s)(?:tag|file|path|line|block|section|task|task-todo|task-done):[^\s]*$|(?:^|\s)\[[^\]]*$/i;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/;
const GGT_META_RE = /^\s*<!--\s*gogoga-table:[\s\S]*?-->\s*$/i;
const GOGOGA_IMG_FULL_RE = /<!--\s*gogoga-image\s*:([\s\S]*?)-->/gi;
const GOGOGA_IMG_TRUNC_OPEN_RE = /(?:^|\s)(?:\.\.\.\s*)?<!--\s*gogoga-image\s*:([\s\S]*)$/i;
const GOGOGA_IMG_TRUNC_CLOSE_RE = /^\s*\.\.\.[\s\S]*?"(?:caps|cap)"\s*:[\s\S]*?\}\s*-->\s*$/i;
const GOGOGA_TBL_TRUNC_OPEN_RE = /(?:^|\s)(?:\.\.\.\s*)?<!--\s*gogoga-table\s*:[\s\S]*$/i;
const GOGOGA_TBL_TRUNC_CLOSE_RE = /^\s*\.\.\.[\s\S]*?"(?:merge|w|va|density|align|bg)"\s*:[\s\S]*?\}\s*-->\s*$/i;
const OC_MSG_TRUNC_OPEN_RE = /(?:^|\s)(?:\.\.\.\s*)?<!--\s*oc-msg:[\s\S]*$/i;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const OBS_COMMENT_RE = /%%[^%\n]*%%/g;
const MULTILINE_OBS_COMMENT_RE = /(^|\n)\s*%%[\s\S]*?%%\s*(?=\n|$)/g;

function unescapeJsonString(raw) {
  return String(raw || "")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\")
    .replace(/\\n/g, " ")
    .replace(/\\t/g, " ")
    .trim();
}

function parseGogogaImageCaptions(rawPayload, terms = []) {
  const src = String(rawPayload || "").trim();
  if (!src) return [];
  const collected = [];
  const pushUnique = (val) => {
    const clean = String(val || "").replace(/\s+/g, " ").trim();
    if (clean && !collected.includes(clean)) collected.push(clean);
  };

  let parsed = null;
  const braceStart = src.indexOf("{");
  const braceEnd = src.lastIndexOf("}");
  if (braceStart >= 0 && braceEnd > braceStart) {
    try {
      parsed = JSON.parse(src.slice(braceStart, braceEnd + 1));
    } catch (_) {
      parsed = null;
    }
  }

  if (parsed && typeof parsed === "object") {
    if (typeof parsed.cap === "string") pushUnique(parsed.cap);
    if (Array.isArray(parsed.caps)) {
      for (const item of parsed.caps) {
        if (typeof item === "string") pushUnique(item);
      }
    }
  } else {
    const capMatch = src.match(/"cap"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (capMatch) pushUnique(unescapeJsonString(capMatch[1]));

    const capsIdx = src.search(/"caps"\s*:\s*\[/);
    if (capsIdx >= 0) {
      const bracketStart = src.indexOf("[", capsIdx);
      if (bracketStart >= 0) {
        let rest = src.slice(bracketStart + 1);
        const closeBracket = rest.indexOf("]");
        if (closeBracket >= 0) rest = rest.slice(0, closeBracket);
        const itemRe = /"((?:[^"\\]|\\.)*)"/g;
        let m;
        while ((m = itemRe.exec(rest)) !== null) {
          pushUnique(unescapeJsonString(m[1]));
        }
      }
    }
  }

  if (collected.length > 2 && Array.isArray(terms) && terms.length > 0) {
    const lowered = terms.map((t) => String(t || "").trim().toLowerCase()).filter(Boolean);
    if (lowered.length > 0) {
      const matched = collected.filter((cap) => {
        const lc = cap.toLowerCase();
        return lowered.some((t) => lc.includes(t));
      });
      if (matched.length > 0) return matched;
    }
  }
  return collected;
}

function sanitizeSearchLine(line, terms = []) {
  let text = String(line || "");
  const captions = [];
  let rawHadMeta = false;
  const addCaptions = (arr) => {
    for (const c of arr) {
      if (c && !captions.includes(c)) captions.push(c);
    }
  };

  if (GOGOGA_IMG_FULL_RE.test(text)) {
    rawHadMeta = true;
    GOGOGA_IMG_FULL_RE.lastIndex = 0;
    text = text.replace(GOGOGA_IMG_FULL_RE, (_, payload) => {
      addCaptions(parseGogogaImageCaptions(payload, terms));
      return "";
    });
  }
  GOGOGA_IMG_FULL_RE.lastIndex = 0;

  const truncOpenImg = text.match(GOGOGA_IMG_TRUNC_OPEN_RE);
  if (truncOpenImg) {
    rawHadMeta = true;
    addCaptions(parseGogogaImageCaptions(truncOpenImg[1], terms));
    text = text.slice(0, truncOpenImg.index);
  }

  if (GOGOGA_IMG_TRUNC_CLOSE_RE.test(text)) {
    rawHadMeta = true;
    addCaptions(parseGogogaImageCaptions(text, terms));
    text = "";
  }

  if (GOGOGA_TBL_TRUNC_CLOSE_RE.test(text)) {
    rawHadMeta = true;
    text = "";
  }

  if (HTML_COMMENT_RE.test(text)) {
    rawHadMeta = true;
    HTML_COMMENT_RE.lastIndex = 0;
    text = text.replace(HTML_COMMENT_RE, "");
  }
  HTML_COMMENT_RE.lastIndex = 0;

  if (GOGOGA_TBL_TRUNC_OPEN_RE.test(text)) {
    rawHadMeta = true;
    text = text.replace(GOGOGA_TBL_TRUNC_OPEN_RE, "");
  }

  if (OC_MSG_TRUNC_OPEN_RE.test(text)) {
    rawHadMeta = true;
    text = text.replace(OC_MSG_TRUNC_OPEN_RE, "");
  }

  if (OBS_COMMENT_RE.test(text)) {
    rawHadMeta = true;
    OBS_COMMENT_RE.lastIndex = 0;
    text = text.replace(OBS_COMMENT_RE, "");
  }
  OBS_COMMENT_RE.lastIndex = 0;

  if (rawHadMeta) {
    text = text.replace(/[ \t]{2,}/g, " ").trimEnd();
    if (/^\s*\.{3}\s*$/.test(text)) text = "";
  }

  const isPureMeta = text.trim() === "" && captions.length === 0 && rawHadMeta;
  return { text, captions, isPureMeta };
}
const SAFE_COLOR_RE = /^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]+|rgba?\([\d\s.,%]+\))$/;

function sanitizeInlineStyle(raw) {
  const out = [];
  for (const part of String(raw || "").split(";")) {
    const idx = part.indexOf(":");
    if (idx < 0) continue;
    const prop = part.slice(0, idx).trim().toLowerCase();
    const val = part.slice(idx + 1).trim().replace(/\s*!important$/i, "");
    if ((prop === "color" || prop === "background" || prop === "background-color") && SAFE_COLOR_RE.test(val)) {
      out.push(`${prop}: ${val}`);
    } else if (prop === "font-weight" && /^(?:normal|bold|bolder|lighter|[1-9]00)$/i.test(val)) {
      out.push(`${prop}: ${val}`);
    } else if (prop === "font-style" && /^(?:normal|italic|oblique)$/i.test(val)) {
      out.push(`${prop}: ${val}`);
    } else if (
      (prop === "text-decoration" || prop === "text-decoration-line") &&
      /^(?:none|underline|line-through|underline line-through|line-through underline)$/i.test(val)
    ) {
      out.push(`${prop}: ${val}`);
    }
  }
  return out.join("; ");
}

function splitTableCells(line) {
  let s = line.trim();
  if (/^\.\.\.\s*\|/.test(s)) s = s.replace(/^\.\.\.\s*/, "");
  if (/\|\s*\.\.\.$/.test(s)) s = s.replace(/\s*\.\.\.$/, "");
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);

  const cells = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") {
      cur += "\\|";
      i++;
    } else if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function isPipeTableLine(line) {
  const s = line.trim().replace(/^\.\.\.\s*/, "").replace(/\s*\.\.\.$/, "");
  if (!s.startsWith("|")) return false;
  const unescapedPipes = (s.match(/(?<!\\)\|/g) || []).length;
  return unescapedPipes >= 2;
}

const INLINE_TOKEN_RE = new RegExp(
  [
    // 1: inline code
    "`([^`\\n]+)`",
    // 2: wiki image embed ![[...]]
    "!\\[\\[([^\\]\\n]+)\\]\\]",
    // 3: md image ![alt](url)
    "!\\[([^\\]\\n]*)\\]\\(([^)\\s]+)\\)",
    // 4, 5: wikilink [[target|alias]] or [[target\|alias]]
    "\\[\\[([^\\]\\n|\\\\]+?)(?:\\\\?\\|([^\\]\\n]+?))?\\]\\]",
    // 6, 7: md link [label](url)
    "\\[([^\\]\\n]+)\\]\\(([^)\\s]+)\\)",
    // 8: ==highlight==
    "==(.+?)==",
    // 9: **bold**
    "\\*\\*(.+?)\\*\\*",
    // 10: __bold__
    "__(.+?)__",
    // 11: ~~strike~~
    "~~(.+?)~~",
    // 12: *italic*
    "(?<![\\w*])\\*([^\\*\\s][^\\*]*?)\\*(?![\\w*])",
    // 13, 14: <font color="...">...</font>
    "<font\\s+[^>]*color=[\"']?([^\"'\\s>]+)[\"']?[^>]*>([\\s\\S]*?)<\\/font>",
    // 15, 16: <span style="...">...</span>
    "<span\\s+style=[\"']([^\"']+)[\"']\\s*>([\\s\\S]*?)<\\/span>",
    // 17, 18: <mark style="...">...</mark>
    "<mark\\s+style=[\"']([^\"']+)[\"']\\s*>([\\s\\S]*?)<\\/mark>",
    // 19: <mark>...</mark>
    "<mark>([\\s\\S]*?)<\\/mark>",
    // 20: <u>...</u>
    "<u>([\\s\\S]*?)<\\/u>",
    // 21: <sub>...</sub>
    "<sub>([\\s\\S]*?)<\\/sub>",
    // 22: <sup>...</sup>
    "<sup>([\\s\\S]*?)<\\/sup>",
    // 23: <br>
    "(<br\\s*\\/?>)",
    // 24: escaped punctuation \| \* etc.
    "\\\\([\\\\|*_~`\\[\\]])",
  ].join("|"),
  "gi"
);

function renderInlineMarkdownTo(parent, text, depth = 0, ctx = null) {
  if (!text) return;
  if (depth > 6) {
    parent.appendChild(document.createTextNode(text));
    return;
  }

  const re = new RegExp(INLINE_TOKEN_RE.source, "gi");
  let lastIdx = 0;
  let m;

  while ((m = re.exec(text)) !== null) {
    if (m.index > lastIdx) {
      parent.appendChild(document.createTextNode(text.slice(lastIdx, m.index)));
    }

    if (m[1] !== undefined) {
      const code = document.createElement("code");
      code.textContent = m[1];
      parent.appendChild(code);
    } else if (m[2] !== undefined || m[3] !== undefined) {
      const plugin = ctx?.plugin || null;
      const sourcePath = ctx?.sourcePath || "";
      const inTable = Boolean(ctx?.inTable);
      if (plugin && typeof plugin.resolveImageInfo === "function") {
        const isWiki = m[2] !== undefined;
        const info = plugin.resolveImageInfo(
          isWiki ? m[2] : m[4] || "",
          isWiki ? "" : m[3] || "",
          sourcePath,
          isWiki
        );
        if (info.kind === "image") {
          parent.appendChild(createImageThumbEl(info, sourcePath, inTable));
        } else if (info.kind === "missing") {
          parent.appendChild(
            createImageBadgeEl(`[图片未找到: ${info.label || "图片"}]`, "srs-img-missing")
          );
        } else {
          parent.appendChild(
            createImageBadgeEl(`[嵌入: ${info.label || "内容"}]`, "srs-embed-badge")
          );
        }
      } else {
        parent.appendChild(createImageBadgeEl("[图片]"));
      }
    } else if (m[5] !== undefined) {
      const span = document.createElement("span");
      span.className = "srs-wikilink";
      const target = m[5].trim();
      const alias = m[6] !== undefined ? m[6].trim() : "";
      if (alias) {
        span.textContent = alias;
      } else {
        const hashIdx = target.indexOf("#");
        span.textContent = hashIdx >= 0 ? target.slice(hashIdx + 1) || target : target;
      }
      parent.appendChild(span);
    } else if (m[7] !== undefined) {
      const span = document.createElement("span");
      span.className = "srs-extlink";
      span.textContent = m[7];
      parent.appendChild(span);
    } else if (m[9] !== undefined) {
      const mark = document.createElement("mark");
      mark.className = "srs-md-hl";
      renderInlineMarkdownTo(mark, m[9], depth + 1, ctx);
      parent.appendChild(mark);
    } else if (m[10] !== undefined || m[11] !== undefined) {
      const strong = document.createElement("strong");
      renderInlineMarkdownTo(strong, m[10] !== undefined ? m[10] : m[11], depth + 1, ctx);
      parent.appendChild(strong);
    } else if (m[12] !== undefined) {
      const del = document.createElement("del");
      renderInlineMarkdownTo(del, m[12], depth + 1, ctx);
      parent.appendChild(del);
    } else if (m[13] !== undefined) {
      const em = document.createElement("em");
      renderInlineMarkdownTo(em, m[13], depth + 1, ctx);
      parent.appendChild(em);
    } else if (m[14] !== undefined) {
      const span = document.createElement("span");
      if (SAFE_COLOR_RE.test(m[14].trim())) {
        span.style.color = m[14].trim();
      }
      renderInlineMarkdownTo(span, m[15], depth + 1, ctx);
      parent.appendChild(span);
    } else if (m[16] !== undefined) {
      const span = document.createElement("span");
      const safe = sanitizeInlineStyle(m[16]);
      if (safe) span.setAttribute("style", safe);
      renderInlineMarkdownTo(span, m[17], depth + 1, ctx);
      parent.appendChild(span);
    } else if (m[18] !== undefined) {
      const mark = document.createElement("mark");
      const safe = sanitizeInlineStyle(m[18]);
      if (safe) mark.setAttribute("style", safe);
      renderInlineMarkdownTo(mark, m[19], depth + 1, ctx);
      parent.appendChild(mark);
    } else if (m[20] !== undefined) {
      const mark = document.createElement("mark");
      mark.className = "srs-md-hl";
      renderInlineMarkdownTo(mark, m[20], depth + 1, ctx);
      parent.appendChild(mark);
    } else if (m[21] !== undefined) {
      const u = document.createElement("u");
      renderInlineMarkdownTo(u, m[21], depth + 1, ctx);
      parent.appendChild(u);
    } else if (m[22] !== undefined) {
      const sub = document.createElement("sub");
      renderInlineMarkdownTo(sub, m[22], depth + 1, ctx);
      parent.appendChild(sub);
    } else if (m[23] !== undefined) {
      const sup = document.createElement("sup");
      renderInlineMarkdownTo(sup, m[23], depth + 1, ctx);
      parent.appendChild(sup);
    } else if (m[24] !== undefined) {
      parent.appendChild(document.createElement("br"));
    } else if (m[25] !== undefined) {
      parent.appendChild(document.createTextNode(m[25]));
    }

    lastIdx = m.index + m[0].length;
    if (m[0].length === 0) break;
  }

  if (lastIdx < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIdx)));
  }
}

class SearchRenderAndScopePlugin extends Plugin {
  async onload() {
    this.renderEnabled = this.loadBoolPref("srs_render_enabled", true);
    this.lastActiveFilePath = this.getActiveMarkdownPath() || "";
    this.renderComp = new Component();
    this.renderComp.load();
    this.pendingMatches = new Set();
    this.renderRaf = 0;
    this.renderCache = new Map();
    this.scrollerObservers = new WeakMap();
    this.scrollerObsList = new Set();
    this.scrollAnchorStates = new WeakMap();
    this.anchorCleanups = new Set();
    this.isApplyingRender = false;
    this.lastSearchPointerMoveTs = 0;
    this.imgHoverEl = null;
    this.imgHoverTimer = 0;
    this.imgHoverAnchor = null;
    this.imgLightboxEl = null;
    this.imgLightboxCleanup = null;
    this.imgLightboxState = null;

    this.lastMainLeaf = null;
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (
          leaf &&
          !this.isHoverEditorLeaf(leaf) &&
          leaf.getRoot?.() === this.app.workspace.rootSplit &&
          leaf.view?.getViewType?.() !== "search"
        ) {
          this.lastMainLeaf = leaf;
        }
        const p = this.extractPathFromLeaf(leaf) || this.getActiveMarkdownPath();
        if (p) this.lastActiveFilePath = p;
        this.syncAllScopeButtons();
      })
    );

    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        if (file && file.extension === "md") {
          this.lastActiveFilePath = file.path;
          this.syncAllScopeButtons();
        }
      })
    );

    this.addCommand({
      id: "search-current-file-context",
      name: "在当前文档中搜索（带上下文与渲染）",
      callback: () => this.openCurrentFileSearch(),
    });

    this.addCommand({
      id: "search-current-folder-context",
      name: "在当前文件夹中搜索（带上下文与渲染）",
      callback: () => this.openCurrentFolderSearch(),
    });

    this.folderPopoverEl = null;
    this.folderPopoverCleanup = null;
    this.activeJumpToken = 0;
    this.activeJumpCleanup = null;
    this.activeSplitDragCleanup = null;
    this.splitBadgeEl = null;
    this.isSyncingSplitters = false;
    this.modalExpandedState = new WeakMap();
    this.scopedRootObservers = new Map();
    this.windowResizeTimer = 0;
    this.registerDomEvent(window, "resize", () => {
      if (this.windowResizeTimer) window.clearTimeout(this.windowResizeTimer);
      this.windowResizeTimer = window.setTimeout(() => {
        this.windowResizeTimer = 0;
        this.syncFloatSearchSplitters();
        this.notifyAllPopupViewsResize();
      }, 150);
    });

    // Capture clicks and Enter jumps from Float Search / sidebar search
    // so we can recalibrate scroll position after gogoga-table async rendering
    // and pinpoint exact rows inside rendered table widgets.
    this.registerDomEvent(
      document,
      "click",
      (ev) => this.handleSearchMatchClick(ev),
      { capture: true }
    );
    this.registerDomEvent(
      document,
      "keydown",
      (ev) => {
        if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
          this.lastSearchPointerMoveTs = 0;
        }
        this.handleSearchMatchKeydown(ev);
      },
      { capture: true }
    );
    this.registerDomEvent(
      document,
      "mousemove",
      (ev) => {
        if (ev.target instanceof Element && ev.target.closest(".float-search-modal")) {
          this.lastSearchPointerMoveTs = performance.now();
          const sv = this.getFloatSearchView();
          if (sv) this.patchFloatSearchHoverFocus(sv);
        }
      },
      { capture: true, passive: true }
    );
    this.registerDomEvent(
      document,
      "wheel",
      (ev) => {
        if (ev.target instanceof Element && ev.target.closest(".float-search-modal .search-result-container")) {
          this.lastSearchWheelTs = performance.now();
          const sv = this.getFloatSearchView();
          if (sv) this.patchFloatSearchHoverFocus(sv);
        }
        if (this.imgHoverEl) this.hideImgHoverPreview();
      },
      { capture: true, passive: true }
    );
    this.registerDomEvent(
      document,
      "mouseover",
      (ev) => {
        const target = ev.target;
        if (!(target instanceof Element)) return;
        const wrap = target.closest(".srs-img-thumb-wrap");
        if (
          !wrap ||
          (!wrap.closest(".float-search-modal") &&
            !wrap.closest('.workspace-leaf-content[data-type="search"]'))
        ) {
          return;
        }
        if (ev.relatedTarget instanceof Node && wrap.contains(ev.relatedTarget)) return;
        this.scheduleImgHoverPreview(wrap);
      },
      { capture: true, passive: true }
    );
    this.registerDomEvent(
      document,
      "mouseout",
      (ev) => {
        const target = ev.target;
        if (!(target instanceof Element)) return;
        const wrap = target.closest(".srs-img-thumb-wrap");
        if (!wrap) return;
        if (ev.relatedTarget instanceof Node && wrap.contains(ev.relatedTarget)) return;
        if (this.imgHoverAnchor === wrap) this.hideImgHoverPreview();
      },
      { capture: true, passive: true }
    );
    this.registerDomEvent(
      document,
      "scroll",
      () => {
        if (this.imgHoverEl || this.imgHoverTimer) this.hideImgHoverPreview();
      },
      { capture: true, passive: true }
    );
    this.registerDomEvent(
      document,
      "load",
      (ev) => {
        const target = ev.target;
        if (!(target instanceof HTMLImageElement) || !target.classList.contains("srs-img-thumb")) return;
        const matchEl = target.closest(".search-result-file-match");
        if (!matchEl) return;
        this.syncVirtualChildHeight(matchEl);
        const scroller = matchEl.closest(".search-result-container");
        if (scroller) this.reconcileScrollAnchor(scroller, false);
      },
      { capture: true }
    );
    this.registerDomEvent(
      document,
      "error",
      (ev) => {
        const target = ev.target;
        if (!(target instanceof HTMLImageElement) || !target.classList.contains("srs-img-thumb")) return;
        const wrap = target.closest(".srs-img-thumb-wrap");
        if (!wrap || !wrap.parentNode) return;
        const label = wrap.dataset.srsImgLabel || target.alt || "图片";
        if (this.imgHoverAnchor === wrap) this.hideImgHoverPreview();
        wrap.replaceWith(createImageBadgeEl(`[图片加载失败: ${label}]`, "srs-img-missing"));
      },
      { capture: true }
    );

    this.intersectionObs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            this.intersectionObs.unobserve(entry.target);
            this.scheduleMatchRender(entry.target);
          }
        }
      },
      { rootMargin: "0px 0px 320px 0px" }
    );

    this.mutationObs = new MutationObserver((mutations) => {
      if (this.isApplyingRender) return;
      let needScanControls = false;
      let checkNativeSuggest = false;
      for (const m of mutations) {
        if (m.type === "childList") {
          for (const node of m.addedNodes) {
            if (!(node instanceof HTMLElement)) continue;
            if (node.closest(".srs-rendered, .srs-file-path")) continue;
            if (node.matches(".suggestion-container.mod-search-suggestion, .suggestion-container")) {
              checkNativeSuggest = true;
            }
            if (
              node.matches(".search-input-container, .float-search-modal, .float-search-cmdk, .float-search-cmdk-container, .search-row") ||
              node.querySelector(".search-input-container, .float-search-modal, .float-search-cmdk")
            ) {
              needScanControls = true;
            }
            if (node.matches(".search-result-file-title")) {
              this.decorateFileTitle(node);
            } else if (node.querySelectorAll) {
              const titles = node.querySelectorAll(".search-result-file-title");
              if (titles.length) {
                titles.forEach((el) => this.decorateFileTitle(el));
              }
            }
            if (node.matches(".search-result-file-match")) {
              this.enqueueMatch(node);
            } else if (node.querySelectorAll) {
              const matches = node.querySelectorAll(".search-result-file-match");
              if (matches.length) {
                matches.forEach((el) => this.enqueueMatch(el));
              }
            }
          }
          for (const node of m.removedNodes) {
            if (
              node instanceof HTMLElement &&
              (node.matches(".float-search-modal, .float-search-modal-container, .float-search-cmdk, .float-search-cmdk-container") ||
                node.querySelector?.(".float-search-modal, .float-search-cmdk"))
            ) {
              checkNativeSuggest = true;
              if (this.imgHoverEl || this.imgHoverTimer) this.hideImgHoverPreview();
              if (this.activeSplitDragCleanup) this.activeSplitDragCleanup();
              this.pruneDetachedRootObservers();
            }
          }
        }
        const hostTitle =
          m.target instanceof HTMLElement
            ? m.target.closest(".search-result-file-title")
            : m.target.parentElement
              ? m.target.parentElement.closest(".search-result-file-title")
              : null;
        if (
          hostTitle &&
          !(m.target instanceof HTMLElement && m.target.closest(".srs-file-path"))
        ) {
          this.decorateFileTitle(hostTitle);
        }
        const hostMatch =
          m.target instanceof HTMLElement
            ? m.target.closest(".search-result-file-match")
            : m.target.parentElement
              ? m.target.parentElement.closest(".search-result-file-match")
              : null;
        if (
          hostMatch &&
          !(m.target instanceof HTMLElement && m.target.closest(".srs-rendered, .srs-raw-hidden"))
        ) {
          this.enqueueMatch(hostMatch);
        }
      }
      if (needScanControls) {
        this._syncScopedSearchObservers?.();
        this.scanSearchControls();
        this.syncFloatSearchSplitters();
        this.scanAllFileTitles();
        this.suppressFloatSearchNativeSuggest();
      } else if (checkNativeSuggest) {
        this.suppressFloatSearchNativeSuggest();
      }
    });

    this.mutationObs.observe(document.body, {
      childList: true,
      subtree: false,
    });
    this._syncScopedSearchObservers = () => {
      if (!this.scrollerObsList) this.scrollerObsList = new Set();
      if (!this._boundSearchRoots) this._boundSearchRoots = new WeakSet();
      if (!this.scopedRootObservers) this.scopedRootObservers = new Map();
      this.pruneDetachedRootObservers();
      const roots = document.querySelectorAll('.float-search-modal, .prompt.float-search-cmdk, .workspace-leaf-content[data-type="search"]');
      for (const root of roots) {
        if (this._boundSearchRoots.has(root)) continue;
        this._boundSearchRoots.add(root);
        const isModalRoot = root.matches(".float-search-modal, .prompt.float-search-cmdk");
        const isExpandedNow = () =>
          root.classList.contains("float-search-width") || root.classList.contains("float-search-cmdk-expanded");
        if (isModalRoot) {
          this.modalExpandedState.set(root, isExpandedNow());
        }
        const obs = new MutationObserver((mutations) => {
          if (this.isApplyingRender) return;
          let needScan = false;
          let needSplitterSync = false;
          for (const m of mutations) {
            if (m.type === "childList") {
              for (const node of m.addedNodes) {
                if (!(node instanceof HTMLElement)) continue;
                if (node.classList.contains("srs-fs-splitter") || node.classList.contains("srs-resize-handle")) continue;
                if (node.closest(".srs-rendered, .srs-file-path")) continue;
                if (node.matches(".float-search-modal-file-ctn, .float-search-modal-content, .float-search-cmdk-body, .float-search-cmdk-preview")) {
                  needSplitterSync = true;
                }
                if (node.matches(".search-input-container, .search-row") || node.querySelector(".search-input-container")) needScan = true;
                if (node.matches(".search-result-file-title")) this.decorateFileTitle(node);
                else if (node.querySelectorAll) node.querySelectorAll(".search-result-file-title").forEach((el) => this.decorateFileTitle(el));
                if (node.matches(".search-result-file-match")) this.enqueueMatch(node);
                else if (node.querySelectorAll) node.querySelectorAll(".search-result-file-match").forEach((el) => this.enqueueMatch(el));
              }
              for (const node of m.removedNodes) {
                if (!(node instanceof HTMLElement)) continue;
                if (node.classList.contains("srs-fs-splitter") || node.classList.contains("srs-resize-handle")) continue;
                if (node.matches(".float-search-modal-file-ctn, .float-search-modal-content, .float-search-cmdk-body, .float-search-cmdk-preview")) {
                  needSplitterSync = true;
                }
              }
            }
          }
          if (needSplitterSync && !this.activeSplitDragCleanup) this.syncFloatSearchSplitters();
          if (needScan) {
            this.scanSearchControls();
            this.scanAllFileTitles();
          }
        });
        obs.observe(root, { childList: true, subtree: true });
        this.scrollerObsList.add(obs);

        let classObs = null;
        if (isModalRoot) {
          classObs = new MutationObserver(() => {
            if (this.activeSplitDragCleanup || this.isSyncingSplitters) return;
            const prev = Boolean(this.modalExpandedState.get(root));
            const next = isExpandedNow();
            if (prev === next) return;
            this.modalExpandedState.set(root, next);
            this.syncFloatSearchSplitters();
          });
          classObs.observe(root, { attributes: true, attributeFilter: ["class"], subtree: false });
          this.scrollerObsList.add(classObs);
        }
        this.scopedRootObservers.set(root, { obs, classObs });
      }
    };
    this._syncScopedSearchObservers();
    this.registerEvent(this.app.workspace.on("layout-change", () => this._syncScopedSearchObservers?.()));

    window.setTimeout(() => {
      this.scanSearchControls();
      this.syncFloatSearchSplitters();
      this.scanAllFileTitles();
      this.scanAllMatches();
      this.suppressFloatSearchNativeSuggest();
    }, 300);
  }

  onunload() {
    this.closeFolderPopover();
    this.hideImgHoverPreview();
    this.closeImgLightbox();
    this.cancelActiveJump();
    if (this.activeSplitDragCleanup) this.activeSplitDragCleanup();
    this.cleanupFloatSearchSplitters();
    document.querySelectorAll(".suggestion-container.mod-search-suggestion.srs-hidden-suggest").forEach((el) => el.classList.remove("srs-hidden-suggest"));
    if (this.mutationObs) this.mutationObs.disconnect();
    if (this.intersectionObs) this.intersectionObs.disconnect();
    if (this.scrollerObsList) {
      for (const obs of this.scrollerObsList) obs.disconnect();
      this.scrollerObsList.clear();
    }
    if (this.anchorCleanups) {
      for (const fn of this.anchorCleanups) fn();
      this.anchorCleanups.clear();
    }
    if (this.renderCache) this.renderCache.clear();
    if (this.renderRaf) window.cancelAnimationFrame(this.renderRaf);
    this.restoreAllMatches();
    document.querySelectorAll(".srs-file-path").forEach((el) => el.remove());
    document.querySelectorAll(".search-result-file-title").forEach((el) => {
      delete el.dataset.srsPathDone;
    });
    document.querySelectorAll(".search-result").forEach((el) => {
      delete el.dataset.srsFilePath;
      el.classList.remove("srs-excluded-result");
    });
    document.querySelectorAll(".srs-controls-bar").forEach((el) => el.remove());
    if (this.renderComp) this.renderComp.unload();
  }

  loadBoolPref(key, fallback) {
    try {
      const v = window.localStorage.getItem(key);
      if (v === "true") return true;
      if (v === "false") return false;
    } catch (_) {}
    return fallback;
  }

  saveBoolPref(key, val) {
    try {
      window.localStorage.setItem(key, val ? "true" : "false");
    } catch (_) {}
  }

  loadSplitRatio(key = FLOAT_SEARCH_SPLIT_RATIO_KEY, fallback = 50) {
    try {
      const raw = Number.parseFloat(window.localStorage.getItem(key) || "");
      if (Number.isFinite(raw) && raw >= 20 && raw <= 80) return raw;
    } catch (_) {}
    return fallback;
  }

  saveSplitRatio(pct, key = FLOAT_SEARCH_SPLIT_RATIO_KEY) {
    const clamped = Math.max(20, Math.min(80, Number(pct) || 50));
    try {
      window.localStorage.setItem(key, clamped.toFixed(2));
    } catch (_) {}
  }

  loadModalSize(key) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return { width: null, singleWidth: null, height: null };
      const obj = JSON.parse(raw);
      const clean = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
      return {
        width: clean(obj?.width),
        singleWidth: clean(obj?.singleWidth),
        height: clean(obj?.height),
      };
    } catch (_) {
      return { width: null, singleWidth: null, height: null };
    }
  }

  saveModalSize(key, patch) {
    const prev = this.loadModalSize(key);
    const next = { ...prev, ...patch };
    for (const k of ["width", "singleWidth", "height"]) {
      if (next[k] == null || !Number.isFinite(next[k]) || next[k] <= 0) {
        delete next[k];
      } else {
        next[k] = Math.round(next[k]);
      }
    }
    try {
      if (Object.keys(next).length === 0) {
        window.localStorage.removeItem(key);
      } else {
        window.localStorage.setItem(key, JSON.stringify(next));
      }
    } catch (_) {}
  }

  applySplitRatio(contentEl, splitterEl, pct) {
    const clamped = Math.max(20, Math.min(80, Number(pct) || 50));
    contentEl.style.setProperty("--srs-fs-left-ratio", `${clamped.toFixed(2)}%`);
    if (splitterEl) {
      splitterEl.setAttribute("aria-valuenow", String(Math.round(clamped)));
    }
    return clamped;
  }

  showFloatingBadge(text, clientX, clientY) {
    if (!this.splitBadgeEl) {
      const badge = document.createElement("div");
      badge.className = "srs-fs-split-badge";
      document.body.appendChild(badge);
      this.splitBadgeEl = badge;
    }
    const badge = this.splitBadgeEl;
    badge.textContent = text;
    const x = Math.max(56, Math.min(window.innerWidth - 56, clientX));
    const y = Math.max(20, Math.min(window.innerHeight - 28, clientY));
    badge.style.left = `${x}px`;
    badge.style.top = `${y}px`;
    badge.style.transform = "translate(-50%, 0)";
  }

  updateSplitBadge(splitterEl, leftPct) {
    const left = Math.round(leftPct);
    const right = 100 - left;
    const rect = splitterEl.getBoundingClientRect();
    this.showFloatingBadge(`${left}% / ${right}%`, rect.left + 3, rect.top + 18);
  }

  updateSizeBadge(modalEl, widthPx, heightPx, anchorEl) {
    const label = `${Math.round(widthPx)} × ${Math.round(heightPx)}`;
    const rect = (anchorEl || modalEl).getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = Math.min(window.innerHeight - 36, Math.max(20, rect.top + 16));
    this.showFloatingBadge(label, x, y);
  }

  hideSplitBadge() {
    if (this.splitBadgeEl) {
      this.splitBadgeEl.remove();
      this.splitBadgeEl = null;
    }
  }

  refreshVisibleSearchVirtualHeights(searchCtn) {
    if (!searchCtn) return;
    try {
      const scroller = searchCtn.querySelector(".search-result-container");
      const matches = searchCtn.querySelectorAll(".search-result-file-match");
      matches.forEach((m) => this.syncVirtualChildHeight(m));
      if (scroller) this.reconcileScrollAnchor(scroller, false);
    } catch (_) {}
  }

  notifyAllPopupViewsResize() {
    try {
      this.app.workspace.iterateAllLeaves?.((leaf) => {
        const container = leaf?.containerEl;
        if (container?.closest?.(".float-search-modal, .prompt.float-search-cmdk")) {
          leaf.view?.onResize?.();
          leaf.view?.editor?.cm?.requestMeasure?.();
        }
      });
    } catch (_) {}
    document.querySelectorAll(".float-search-modal-search-ctn").forEach((el) => {
      this.refreshVisibleSearchVirtualHeights(el);
    });
  }

  getModalSizeBounds(modalEl, bodyEl, config) {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const hasPreview = config.isExpanded(modalEl);
    const minW = Math.min(hasPreview ? config.minDualWidth : config.minSingleWidth, Math.max(320, vw - 24));
    const maxW = Math.max(minW, vw - 24);
    const modalRect = modalEl.getBoundingClientRect();
    const chromeH = Math.max(0, (modalEl.offsetHeight || 0) - (bodyEl.offsetHeight || 0));
    const topAllowance = config.isCenteredY ? 40 : Math.max(24, modalRect.top + 24);
    const minH = Math.min(config.minBodyHeight, Math.max(180, vh - topAllowance - chromeH));
    const maxH = Math.max(minH, vh - topAllowance - chromeH);
    return { minW, maxW, minH, maxH, hasPreview, widthField: hasPreview ? "width" : "singleWidth" };
  }

  applyModalSize(modalEl, bodyEl, config, sizeOverride = null) {
    const size = sizeOverride || this.loadModalSize(config.sizeKey);
    const hasAnySaved = size.width != null || size.singleWidth != null || size.height != null;
    if (!hasAnySaved) {
      if (modalEl.classList.contains("srs-modal-custom-width")) {
        modalEl.classList.remove("srs-modal-custom-width");
        modalEl.style.removeProperty(config.widthVar);
      }
      if (modalEl.classList.contains("srs-modal-custom-height")) {
        modalEl.classList.remove("srs-modal-custom-height");
        bodyEl.style.removeProperty(config.heightVar);
      }
      return null;
    }
    const bounds = this.getModalSizeBounds(modalEl, bodyEl, config);
    const targetW = size[bounds.widthField];
    const targetH = size.height;
    if (targetW != null) {
      const clampedW = Math.max(bounds.minW, Math.min(bounds.maxW, targetW));
      modalEl.style.setProperty(config.widthVar, `${Math.round(clampedW)}px`);
      if (!modalEl.classList.contains("srs-modal-custom-width")) {
        modalEl.classList.add("srs-modal-custom-width");
      }
    } else {
      modalEl.style.removeProperty(config.widthVar);
      if (modalEl.classList.contains("srs-modal-custom-width")) {
        modalEl.classList.remove("srs-modal-custom-width");
      }
    }
    if (targetH != null) {
      const clampedH = Math.max(bounds.minH, Math.min(bounds.maxH, targetH));
      bodyEl.style.setProperty(config.heightVar, `${Math.round(clampedH)}px`);
      if (!modalEl.classList.contains("srs-modal-custom-height")) {
        modalEl.classList.add("srs-modal-custom-height");
      }
    } else {
      bodyEl.style.removeProperty(config.heightVar);
      if (modalEl.classList.contains("srs-modal-custom-height")) {
        modalEl.classList.remove("srs-modal-custom-height");
      }
    }
    return bounds;
  }

  syncModalResizeHandles(modalEl, bodyEl, config) {
    if (document.body.classList.contains("is-phone")) return;
    if (!modalEl.classList.contains(config.modalCls)) {
      modalEl.classList.add(config.modalCls);
    }
    this.applyModalSize(modalEl, bodyEl, config);
    for (const dir of config.dirs) {
      let handle = modalEl.querySelector(`:scope > .srs-resize-handle.srs-resize-${dir}`);
      if (!handle) {
        handle = document.createElement("div");
        handle.className = `srs-resize-handle srs-resize-${dir}`;
        handle.dataset.srsResizeDir = dir;
        const tip =
          dir === "e" || dir === "w"
            ? "拖拽调整弹窗宽度（双击恢复默认）"
            : dir === "n" || dir === "s"
              ? "拖拽调整弹窗高度（双击恢复默认）"
              : "拖拽同时调整弹窗宽高（双击恢复默认）";
        handle.setAttribute("title", tip);
        modalEl.appendChild(handle);
        this.bindModalResizeHandleEvents(modalEl, bodyEl, handle, dir, config);
      }
    }
  }

  bindModalResizeHandleEvents(modalEl, bodyEl, handle, dir, config) {
    handle.addEventListener("mousemove", (ev) => ev.stopPropagation());
    handle.addEventListener("mousedown", (ev) => ev.stopPropagation());
    handle.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const bounds = this.getModalSizeBounds(modalEl, bodyEl, config);
      const patch = {};
      if (dir.includes("e") || dir.includes("w")) patch[bounds.widthField] = null;
      if (dir.includes("n") || dir.includes("s")) patch.height = null;
      this.saveModalSize(config.sizeKey, patch);
      this.applyModalSize(modalEl, bodyEl, config);
      this.notifyAllPopupViewsResize();
      const mr = modalEl.getBoundingClientRect();
      this.updateSizeBadge(modalEl, mr.width, mr.height, handle);
      window.setTimeout(() => {
        if (!this.activeSplitDragCleanup) this.hideSplitBadge();
      }, 650);
    });
    handle.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 && ev.pointerType === "mouse") return;
      ev.preventDefault();
      ev.stopPropagation();
      if (this.activeSplitDragCleanup) this.activeSplitDragCleanup();
      const pointerId = ev.pointerId;
      const startX = ev.clientX;
      const startY = ev.clientY;
      const startModalRect = modalEl.getBoundingClientRect();
      const startBodyRect = bodyEl.getBoundingClientRect();
      const startW = startModalRect.width;
      const startH = startBodyRect.height;
      const bounds = this.getModalSizeBounds(modalEl, bodyEl, config);
      const canW = dir.includes("e") || dir.includes("w");
      const canH = dir.includes("n") || dir.includes("s");
      const signX = dir.includes("e") ? 1 : dir.includes("w") ? -1 : 0;
      const signY = dir.includes("s") ? 1 : dir.includes("n") ? -1 : 0;
      let latestW = startW;
      let latestH = startH;
      let rafId = 0;
      let lastEvX = startX;
      let lastEvY = startY;

      handle.classList.add("is-dragging");
      modalEl.classList.add("srs-fs-resizing-target");
      document.body.classList.add("srs-fs-resizing");
      try {
        handle.setPointerCapture(pointerId);
      } catch (_) {}

      const applyFrame = () => {
        rafId = 0;
        const dx = (lastEvX - startX) * signX;
        const dy = (lastEvY - startY) * signY;
        const patch = {};
        if (canW) {
          latestW = Math.max(bounds.minW, Math.min(bounds.maxW, startW + dx * 2));
          modalEl.style.setProperty(config.widthVar, `${Math.round(latestW)}px`);
          modalEl.classList.add("srs-modal-custom-width");
          patch[bounds.widthField] = latestW;
        }
        if (canH) {
          const factorY = config.isCenteredY ? 2 : 1;
          latestH = Math.max(bounds.minH, Math.min(bounds.maxH, startH + dy * factorY));
          bodyEl.style.setProperty(config.heightVar, `${Math.round(latestH)}px`);
          modalEl.classList.add("srs-modal-custom-height");
          patch.height = latestH;
        }
        const liveRect = modalEl.getBoundingClientRect();
        this.updateSizeBadge(modalEl, liveRect.width, liveRect.height, modalEl);
      };

      const onMove = (moveEv) => {
        if (moveEv.pointerId !== pointerId) return;
        moveEv.preventDefault();
        lastEvX = moveEv.clientX;
        lastEvY = moveEv.clientY;
        if (!rafId) rafId = window.requestAnimationFrame(applyFrame);
      };

      const finish = (endEv) => {
        if (endEv && endEv.pointerId !== pointerId) return;
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
          applyFrame();
        }
        cleanup();
        const patch = {};
        if (canW) patch[bounds.widthField] = latestW;
        if (canH) patch.height = latestH;
        this.saveModalSize(config.sizeKey, patch);
        this.notifyAllPopupViewsResize();
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", finish, true);
        window.removeEventListener("pointercancel", finish, true);
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        try {
          if (handle.hasPointerCapture?.(pointerId)) {
            handle.releasePointerCapture(pointerId);
          }
        } catch (_) {}
        handle.classList.remove("is-dragging");
        modalEl.classList.remove("srs-fs-resizing-target");
        document.body.classList.remove("srs-fs-resizing");
        this.hideSplitBadge();
        this.activeSplitDragCleanup = null;
      };

      this.activeSplitDragCleanup = cleanup;
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", finish, true);
      window.addEventListener("pointercancel", finish, true);
    });
  }

  syncSplitterForPair(contentEl, leftEl, rightEl, isExpanded, opts) {
    const existing = contentEl.querySelector(":scope > .srs-fs-splitter");
    if (!leftEl || !rightEl || !isExpanded) {
      if (existing) existing.remove();
      contentEl.classList.remove("srs-has-splitter");
      contentEl.style.removeProperty("--srs-fs-left-ratio");
      return;
    }
    let splitter = existing;
    if (!splitter) {
      splitter = document.createElement("div");
      splitter.className = opts.extraCls ? `srs-fs-splitter ${opts.extraCls}` : "srs-fs-splitter";
      splitter.setAttribute("role", "separator");
      splitter.setAttribute("aria-orientation", "vertical");
      splitter.setAttribute("aria-valuemin", "20");
      splitter.setAttribute("aria-valuemax", "80");
      splitter.setAttribute("tabindex", "-1");
      splitter.setAttribute("title", `左右拖拽调整宽度占比（双击恢复 ${opts.defaultRatio}:${100 - opts.defaultRatio}）`);
      this.bindFloatSearchSplitterEvents(contentEl, leftEl, rightEl, splitter, opts);
    }
    if (splitter.nextElementSibling !== rightEl || splitter.previousElementSibling !== leftEl) {
      contentEl.insertBefore(splitter, rightEl);
    }
    contentEl.classList.add("srs-has-splitter");
    this.applySplitRatio(contentEl, splitter, this.loadSplitRatio(opts.storageKey, opts.defaultRatio));
  }

  pruneDetachedRootObservers() {
    if (!this.scopedRootObservers) return;
    for (const [root, entry] of this.scopedRootObservers.entries()) {
      if (root.isConnected) continue;
      entry.obs?.disconnect?.();
      entry.classObs?.disconnect?.();
      this.scrollerObsList?.delete?.(entry.obs);
      if (entry.classObs) this.scrollerObsList?.delete?.(entry.classObs);
      this.scopedRootObservers.delete(root);
    }
  }

  syncFloatSearchSplitters() {
    if (document.body.classList.contains("is-phone") || this.isSyncingSplitters) return;
    this.isSyncingSplitters = true;
    try {
      const fsConfig = {
        modalCls: "srs-fs-resizable",
        sizeKey: FLOAT_SEARCH_MODAL_SIZE_KEY,
        widthVar: "--srs-fs-modal-width",
        heightVar: "--srs-fs-content-height",
        isCenteredY: true,
        isExpanded: (m) => m.classList.contains("float-search-width"),
        minSingleWidth: 420,
        minDualWidth: 560,
        minBodyHeight: 320,
        dirs: ["n", "s", "e", "w", "nw", "sw", "se"],
      };
      const fsModals = document.querySelectorAll(".float-search-modal");
      for (const modalEl of fsModals) {
        if (modalEl.classList.contains("srs-fs-resizing-target")) continue;
        const contentEl = modalEl.querySelector(":scope > .float-search-modal-content");
        if (!contentEl) continue;
        this.syncModalResizeHandles(modalEl, contentEl, fsConfig);
        const searchCtn = contentEl.querySelector(":scope > .float-search-modal-search-ctn");
        const fileCtn = contentEl.querySelector(":scope > .float-search-modal-file-ctn");
        this.syncSplitterForPair(contentEl, searchCtn, fileCtn, Boolean(searchCtn && fileCtn), {
          storageKey: FLOAT_SEARCH_SPLIT_RATIO_KEY,
          defaultRatio: 50,
          minPanePx: 220,
          extraCls: "",
          onFinish: () => this.notifyAllPopupViewsResize(),
        });
      }

      const cmdkConfig = {
        modalCls: "srs-cmdk-resizable",
        sizeKey: CMDK_MODAL_SIZE_KEY,
        widthVar: "--srs-cmdk-modal-width",
        heightVar: "--srs-cmdk-body-height",
        isCenteredY: false,
        isExpanded: (m) => m.classList.contains("float-search-cmdk-expanded"),
        minSingleWidth: 400,
        minDualWidth: 520,
        minBodyHeight: 240,
        dirs: ["e", "w", "s", "se", "sw"],
      };
      const cmdkModals = document.querySelectorAll(".prompt.float-search-cmdk");
      for (const modalEl of cmdkModals) {
        if (modalEl.classList.contains("srs-fs-resizing-target")) continue;
        const bodyEl = modalEl.querySelector(":scope > .float-search-cmdk-body");
        if (!bodyEl) continue;
        this.syncModalResizeHandles(modalEl, bodyEl, cmdkConfig);
        const resultsEl = bodyEl.querySelector(":scope > .prompt-results");
        const previewEl = bodyEl.querySelector(":scope > .float-search-cmdk-preview");
        const expanded = modalEl.classList.contains("float-search-cmdk-expanded");
        this.syncSplitterForPair(bodyEl, resultsEl, previewEl, expanded && Boolean(resultsEl && previewEl), {
          storageKey: CMDK_SPLIT_RATIO_KEY,
          defaultRatio: 40,
          minPanePx: 180,
          extraCls: "srs-cmdk-splitter",
          onFinish: () => this.notifyAllPopupViewsResize(),
        });
      }
    } finally {
      this.isSyncingSplitters = false;
    }
  }

  bindFloatSearchSplitterEvents(contentEl, _searchCtn, _fileCtn, splitter, opts = {}) {
    const storageKey = opts.storageKey || FLOAT_SEARCH_SPLIT_RATIO_KEY;
    const defaultRatio = opts.defaultRatio ?? 50;
    const minPanePx = opts.minPanePx ?? 220;
    const onFinish = opts.onFinish || (() => this.refreshVisibleSearchVirtualHeights(_searchCtn));

    splitter.addEventListener("mousemove", (ev) => {
      ev.stopPropagation();
    });
    splitter.addEventListener("mousedown", (ev) => {
      ev.stopPropagation();
    });
    splitter.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const pct = this.applySplitRatio(contentEl, splitter, defaultRatio);
      this.saveSplitRatio(pct, storageKey);
      this.updateSplitBadge(splitter, pct);
      onFinish();
      window.setTimeout(() => {
        if (!this.activeSplitDragCleanup) this.hideSplitBadge();
      }, 650);
    });
    splitter.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 && ev.pointerType === "mouse") return;
      ev.preventDefault();
      ev.stopPropagation();
      if (this.activeSplitDragCleanup) this.activeSplitDragCleanup();
      const rect = contentEl.getBoundingClientRect();
      if (!(rect.width > 0)) return;
      const pointerId = ev.pointerId;
      let latestPct = this.loadSplitRatio(storageKey, defaultRatio);
      let rafId = 0;
      let pendingClientX = ev.clientX;
      splitter.classList.add("is-dragging");
      document.body.classList.add("srs-fs-resizing");
      try {
        splitter.setPointerCapture(pointerId);
      } catch (_) {}

      const computePct = (clientX) => {
        const liveRect = contentEl.getBoundingClientRect();
        const totalW = liveRect.width || rect.width;
        const minPx = Math.min(minPanePx, totalW * 0.25);
        const rawPx = Math.max(minPx, Math.min(totalW - minPx, clientX - liveRect.left));
        return Math.max(20, Math.min(80, (rawPx / totalW) * 100));
      };

      const flush = () => {
        rafId = 0;
        latestPct = this.applySplitRatio(contentEl, splitter, computePct(pendingClientX));
        this.updateSplitBadge(splitter, latestPct);
      };

      latestPct = this.applySplitRatio(contentEl, splitter, computePct(ev.clientX));
      this.updateSplitBadge(splitter, latestPct);

      const onMove = (moveEv) => {
        if (moveEv.pointerId !== pointerId) return;
        moveEv.preventDefault();
        pendingClientX = moveEv.clientX;
        if (!rafId) rafId = window.requestAnimationFrame(flush);
      };

      const finish = (endEv) => {
        if (endEv && endEv.pointerId !== pointerId) return;
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
          latestPct = this.applySplitRatio(contentEl, splitter, computePct(pendingClientX));
        }
        cleanup();
        this.saveSplitRatio(latestPct, storageKey);
        onFinish();
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", finish, true);
        window.removeEventListener("pointercancel", finish, true);
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        try {
          if (splitter.hasPointerCapture?.(pointerId)) {
            splitter.releasePointerCapture(pointerId);
          }
        } catch (_) {}
        splitter.classList.remove("is-dragging");
        document.body.classList.remove("srs-fs-resizing");
        this.hideSplitBadge();
        this.activeSplitDragCleanup = null;
      };

      this.activeSplitDragCleanup = cleanup;
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", finish, true);
      window.addEventListener("pointercancel", finish, true);
    });
  }

  cleanupFloatSearchSplitters() {
    this.hideSplitBadge();
    if (this.windowResizeTimer) {
      window.clearTimeout(this.windowResizeTimer);
      this.windowResizeTimer = 0;
    }
    if (this.scopedRootObservers) {
      for (const entry of this.scopedRootObservers.values()) {
        entry.obs?.disconnect?.();
        entry.classObs?.disconnect?.();
      }
      this.scopedRootObservers.clear();
    }
    document.body.classList.remove("srs-fs-resizing");
    document.querySelectorAll(".srs-fs-splitter, .srs-resize-handle").forEach((el) => el.remove());
    document.querySelectorAll(".float-search-modal-content.srs-has-splitter, .float-search-cmdk-body.srs-has-splitter").forEach((el) => {
      el.classList.remove("srs-has-splitter");
      el.style.removeProperty("--srs-fs-left-ratio");
      el.style.removeProperty("--srs-fs-content-height");
      el.style.removeProperty("--srs-cmdk-body-height");
    });
    document.querySelectorAll(".float-search-modal, .prompt.float-search-cmdk").forEach((el) => {
      el.classList.remove("srs-fs-resizable", "srs-cmdk-resizable", "srs-modal-custom-width", "srs-modal-custom-height", "srs-fs-resizing-target");
      el.style.removeProperty("--srs-fs-modal-width");
      el.style.removeProperty("--srs-cmdk-modal-width");
    });
  }

  loadRecentFolders() {
    try {
      const raw = window.localStorage.getItem(RECENT_FOLDERS_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter((x) => typeof x === "string" && x.trim()) : [];
    } catch (_) {
      return [];
    }
  }

  saveRecentFolder(folderPath) {
    const clean = String(folderPath || "").replace(/\/+$/, "");
    if (!clean) return;
    const prev = this.loadRecentFolders().filter((p) => p !== clean);
    prev.unshift(clean);
    try {
      window.localStorage.setItem(RECENT_FOLDERS_KEY, JSON.stringify(prev.slice(0, 8)));
    } catch (_) {}
  }

  removeRecentFolder(folderPath) {
    const clean = String(folderPath || "").replace(/\/+$/, "");
    const next = this.loadRecentFolders().filter((p) => p !== clean);
    try {
      window.localStorage.setItem(RECENT_FOLDERS_KEY, JSON.stringify(next));
    } catch (_) {}
  }

  clearRecentFolders() {
    try {
      window.localStorage.setItem(RECENT_FOLDERS_KEY, "[]");
    } catch (_) {}
  }

  loadLocalSearchHistory() {
    try {
      const raw = window.localStorage.getItem(SEARCH_HISTORY_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter((x) => typeof x === "string" && x.trim()) : [];
    } catch (_) {
      return [];
    }
  }

  loadMergedSearchHistory() {
    const seen = new Set();
    const out = [];
    const pushUnique = (q) => {
      const s = String(q || "").trim();
      if (!s || seen.has(s)) return;
      seen.add(s);
      out.push(s);
    };
    for (const q of this.loadLocalSearchHistory()) pushUnique(q);
    try {
      const nativeHist = this.app.loadLocalStorage ? this.app.loadLocalStorage("search-history") : null;
      if (Array.isArray(nativeHist) && nativeHist.length) {
        for (let i = nativeHist.length - 1; i >= 0; i--) {
          pushUnique(nativeHist[i]);
        }
      }
    } catch (_) {}
    return out.slice(0, 15);
  }

  recordSearchHistory(rawQuery) {
    const q = String(rawQuery || "").trim();
    if (!q) return;
    const stripped = q.replace(PATH_PREFIX_RE, "").trim();
    if (!stripped) return;
    const m = q.match(PATH_PREFIX_RE);
    if (m && this.isFolderScopePath(m[1])) {
      this.saveRecentFolder(m[1]);
    }
    const prev = this.loadLocalSearchHistory().filter((x) => x !== q);
    prev.unshift(q);
    try {
      window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(prev.slice(0, 20)));
    } catch (_) {}
  }

  removeSearchHistoryItem(query) {
    const target = String(query || "").trim();
    const nextLocal = this.loadLocalSearchHistory().filter((x) => x !== target);
    try {
      window.localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(nextLocal));
    } catch (_) {}
    try {
      if (this.app.loadLocalStorage && this.app.saveLocalStorage) {
        const nativeHist = this.app.loadLocalStorage("search-history");
        if (Array.isArray(nativeHist)) {
          this.app.saveLocalStorage(
            "search-history",
            nativeHist.filter((x) => String(x || "").trim() !== target)
          );
        }
      }
    } catch (_) {}
  }

  clearSearchHistory() {
    try {
      window.localStorage.setItem(SEARCH_HISTORY_KEY, "[]");
    } catch (_) {}
    try {
      if (this.app.saveLocalStorage) {
        this.app.saveLocalStorage("search-history", []);
      }
    } catch (_) {}
  }

  /* ======================== Suppress Native Auto-Suggest in Float Search ======================== */

  getFloatSearchView() {
    try {
      const fsPlugin = this.app.plugins?.plugins?.["float-search"];
      if (fsPlugin?.modal?.searchView) return fsPlugin.modal.searchView;
    } catch (_) {}
    try {
      const leaves = this.app.workspace.getLeavesOfType("search");
      for (const leaf of leaves) {
        if (leaf?.containerEl?.closest(".float-search-modal")) {
          return leaf.view;
        }
      }
    } catch (_) {}
    return null;
  }

  findSuggestController(searchView) {
    if (!searchView || typeof searchView !== "object") return null;
    const candidates = [
      searchView.suggest,
      searchView.searchSuggest,
      searchView.searchComponent?.suggest,
    ];
    const scanObj = (obj) => {
      if (!obj || typeof obj !== "object") return;
      for (const val of Object.values(obj)) {
        if (
          val &&
          typeof val === "object" &&
          typeof val.open === "function" &&
          typeof val.close === "function" &&
          ("suggestEl" in val || "suggestions" in val || "chooser" in val || "scope" in val)
        ) {
          candidates.push(val);
        }
      }
    };
    scanObj(searchView);
    scanObj(searchView.searchComponent);
    return candidates.find((c) => c && typeof c.open === "function" && typeof c.close === "function") || null;
  }

  shouldAllowNativeSuggest(inputEl) {
    const val = inputEl ? String(inputEl.value || "") : "";
    if (!val.trim()) return false;
    return OPERATOR_SUGGEST_RE.test(val);
  }

  suppressFloatSearchNativeSuggest() {
    const modalEl = document.querySelector(".float-search-modal");
    const suggestEls = document.querySelectorAll(".suggestion-container.mod-search-suggestion");
    if (!modalEl) {
      suggestEls.forEach((el) => el.classList.remove("srs-hidden-suggest"));
      return;
    }
    const inputEl = modalEl.querySelector('.search-input-container input[type="search"], .search-input-container input');
    const allow = this.shouldAllowNativeSuggest(inputEl);
    suggestEls.forEach((el) => el.classList.toggle("srs-hidden-suggest", !allow));

    const searchView = this.getFloatSearchView();
    this.patchFloatSearchHoverFocus(searchView);
    const suggest = this.findSuggestController(searchView);
    if (suggest) {
      if (!suggest.__srsPatched) {
        suggest.__srsPatched = true;
        const plugin = this;
        const origOpen = suggest.open;
        suggest.open = function (...args) {
          const liveModal = document.querySelector(".float-search-modal");
          const liveInput = liveModal?.querySelector(
            '.search-input-container input[type="search"], .search-input-container input'
          );
          if (liveModal && !plugin.shouldAllowNativeSuggest(liveInput)) {
            try {
              this.close();
            } catch (_) {}
            return;
          }
          return origOpen.apply(this, args);
        };
      }
      if (!allow) {
        try {
          suggest.close();
        } catch (_) {}
      }
    }
  }

  patchFloatSearchHoverFocus(searchView) {
    const dom = searchView?.dom;
    if (!dom) return;
    this.patchSearchVirtualScroll(searchView);
    if (typeof dom.setFocusedItem !== "function" || dom.__srsHoverScrollPatched) return;
    dom.__srsHoverScrollPatched = true;
    const plugin = this;
    const origSetFocusedItem = dom.setFocusedItem;
    dom.setFocusedItem = function (...args) {
      const now = performance.now();
      const isHoverTriggered =
        now - (plugin.lastSearchPointerMoveTs || 0) < 120 ||
        now - (plugin.lastSearchWheelTs || 0) < 180;
      if (!isHoverTriggered) {
        return origSetFocusedItem.apply(this, args);
      }
      const modalEl = document.querySelector(".float-search-modal");
      const scroller =
        modalEl?.querySelector(".search-result-container") ||
        this.infinityScroll?.scrollEl ||
        this.el?.closest?.(".search-result-container") ||
        this.el;
      const prevTop = scroller ? scroller.scrollTop : null;
      const origScrollIntoView = Element.prototype.scrollIntoView;
      const inf = this.infinityScroll;
      const origInfScroll = inf && typeof inf.scrollIntoView === "function" ? inf.scrollIntoView : null;
      Element.prototype.scrollIntoView = function () {};
      if (origInfScroll) inf.scrollIntoView = function () {};
      let res;
      try {
        res = origSetFocusedItem.apply(this, args);
      } finally {
        Element.prototype.scrollIntoView = origScrollIntoView;
        if (origInfScroll) inf.scrollIntoView = origInfScroll;
      }
      if (prevTop !== null && scroller && scroller.scrollTop !== prevTop) {
        scroller.scrollTop = prevTop;
      }
      return res;
    };
  }

  findVisibleScrollAnchor(scroller) {
    if (!scroller) return null;
    const sRect = scroller.getBoundingClientRect();
    const candidates = scroller.querySelectorAll(".search-result-file-match, .search-result-file-title");
    for (const el of candidates) {
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.top >= sRect.top - 2 && r.top < sRect.bottom - 10) {
        return { el, offset: r.top - sRect.top, docY: r.top - sRect.top + scroller.scrollTop };
      }
    }
    return null;
  }

  resetScrollAnchorForContainer(containerEl) {
    const scroller = containerEl?.closest?.(".float-search-modal, .workspace-leaf-content")?.querySelector(".search-result-container");
    if (!scroller) return;
    const state = this.scrollAnchorStates.get(scroller);
    if (state) state.anchor = null;
  }

  ensureScrollAnchor(scroller) {
    if (!scroller || this.scrollAnchorStates.has(scroller)) return;
    const state = { anchor: null, reconciling: false };
    this.scrollAnchorStates.set(scroller, state);

    const onScroll = () => this.reconcileScrollAnchor(scroller, true);
    scroller.addEventListener("scroll", onScroll, { passive: true });

    const target = scroller.querySelector(".search-results-children") || scroller;
    const mutObs = new MutationObserver(() => {
      if (this.isApplyingRender) return;
      this.reconcileScrollAnchor(scroller, false);
    });
    mutObs.observe(target, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style"],
    });

    let resObs = null;
    if (typeof ResizeObserver === "function") {
      resObs = new ResizeObserver(() => {
        if (this.isApplyingRender) return;
        this.reconcileScrollAnchor(scroller, false);
      });
      resObs.observe(target);
    }

    const cleanup = () => {
      scroller.removeEventListener("scroll", onScroll);
      mutObs.disconnect();
      if (resObs) resObs.disconnect();
    };
    this.anchorCleanups.add(cleanup);
  }

  reconcileScrollAnchor(scroller, allowRefreshAnchor) {
    if (!this.renderEnabled || !scroller || !scroller.isConnected) return;
    const state = this.scrollAnchorStates.get(scroller);
    if (!state || state.reconciling) return;
    if (scroller.scrollTop <= 5) {
      state.anchor = null;
      return;
    }
    state.reconciling = true;
    try {
      const sRect = scroller.getBoundingClientRect();
      if (state.anchor && state.anchor.el.isConnected) {
        const curRelTop = state.anchor.el.getBoundingClientRect().top - sRect.top;
        const curDocY = curRelTop + scroller.scrollTop;
        const delta = curDocY - state.anchor.docY;
        if (Math.abs(delta) > 0.5 && Math.abs(delta) < 3000) {
          scroller.scrollTop += delta;
          state.anchor.docY = (state.anchor.el.getBoundingClientRect().top - sRect.top) + scroller.scrollTop;
        }
        if (allowRefreshAnchor) {
          const afterRelTop = state.anchor.el.getBoundingClientRect().top - sRect.top;
          if (afterRelTop < -4 || afterRelTop > sRect.height - 20) {
            const next = this.findVisibleScrollAnchor(scroller);
            state.anchor = next ? { el: next.el, docY: next.docY } : null;
          }
        }
      } else {
        const next = this.findVisibleScrollAnchor(scroller);
        state.anchor = next ? { el: next.el, docY: next.docY } : null;
      }
    } finally {
      state.reconciling = false;
    }
  }

  getMatchCacheKey(sourcePath, raw, terms) {
    return `${sourcePath || ""}\u0000${raw}\u0000${terms.join("|")}`;
  }

  renderMountedMatchesSync(scroller) {
    if (!this.renderEnabled || !scroller) return;
    const matches = scroller.querySelectorAll(".search-result-file-match");
    for (const matchEl of matches) {
      if (matchEl.dataset.srsRenderedSig && matchEl.querySelector(":scope > .srs-rendered")) continue;
      const { raw, terms } = this.extractRawAndTerms(matchEl);
      if (!raw.trim()) continue;
      const sourcePath = this.getSourcePathForMatch(matchEl);
      const sig = this.getMatchCacheKey(sourcePath, raw, terms);
      const cachedHtml = this.renderCache.get(sig);
      if (cachedHtml !== undefined) {
        const tmpBox = document.createElement("div");
        tmpBox.className = "srs-rendered";
        tmpBox.innerHTML = cachedHtml;
        this.applyRenderedBox(matchEl, sig, tmpBox, true);
        continue;
      }
      this.tryRenderSyncMatch(matchEl, raw, terms, sig, true, sourcePath);
    }
  }

  patchSearchVirtualScroll(searchView) {
    const dom = searchView?.dom;
    if (!dom) return;
    const plugin = this;

    // 1. Wrap matchChild.prototype.render so matches render synchronously BEFORE InfinityScroll measures them
    try {
      const files = dom.vChildren?.children;
      if (Array.isArray(files) && files.length) {
        for (const f of files) {
          const mc = f?.vChildren?.children?.[0];
          const proto = mc && Object.getPrototypeOf(mc);
          if (proto && typeof proto.render === "function" && !proto.__srsRenderPatched) {
            proto.__srsRenderPatched = true;
            const origRender = proto.render;
            proto.render = function (...args) {
              const res = origRender.apply(this, args);
              if (plugin.renderEnabled && this.el instanceof HTMLElement && this.el.classList.contains("search-result-file-match")) {
                const { raw, terms } = plugin.extractRawAndTerms(this.el);
                if (raw.trim()) {
                  const sourcePath = this.parent?.file?.path || plugin.getSourcePathForMatch(this.el);
                  const sig = plugin.getMatchCacheKey(sourcePath, raw, terms);
                  const cachedHtml = plugin.renderCache.get(sig);
                  if (cachedHtml !== undefined) {
                    const tmpBox = document.createElement("div");
                    tmpBox.className = "srs-rendered";
                    tmpBox.innerHTML = cachedHtml;
                    plugin.applyRenderedBox(this.el, sig, tmpBox, true);
                  } else {
                    plugin.tryRenderSyncMatch(this.el, raw, terms, sig, true, sourcePath);
                  }
                }
              }
              return res;
            };
            break;
          }
        }
      }
    } catch (_) {}

    // 2. Wrap InfinityScroll.compute / computeSync with visual-anchor lock
    const inf = dom.infinityScroll;
    if (!inf || inf.__srsComputePatched) return;
    inf.__srsComputePatched = true;
    let inAnchorLock = false;

    for (const methodName of ["compute", "computeSync"]) {
      if (typeof inf[methodName] !== "function") continue;
      const origFn = inf[methodName];
      inf[methodName] = function (...args) {
        const scroller =
          this.scrollEl ||
          dom.el?.closest?.(".search-result-container") ||
          document.querySelector(".float-search-modal .search-result-container");
        if (!plugin.renderEnabled || inAnchorLock) {
          const res = origFn.apply(this, args);
          if (scroller) plugin.scanAllFileTitles(scroller);
          return res;
        }
        const shouldAnchor = Boolean(scroller && scroller.scrollTop > 0);
        const anchor = shouldAnchor ? plugin.findVisibleScrollAnchor(scroller) : null;

        inAnchorLock = true;
        let res;
        try {
          res = origFn.apply(this, args);
          if (scroller) {
            plugin.scanAllFileTitles(scroller);
            plugin.renderMountedMatchesSync(scroller);
          }
          if (anchor && anchor.el.isConnected && scroller) {
            const sRect = scroller.getBoundingClientRect();
            const afterOffset = anchor.el.getBoundingClientRect().top - sRect.top;
            const drift = afterOffset - anchor.offset;
            if (Math.abs(drift) > 0.5) {
              scroller.scrollTop += drift;
            }
          }
        } finally {
          inAnchorLock = false;
        }
        return res;
      };
    }
  }

  extractPathFromLeaf(leaf) {
    if (!leaf || !leaf.view) return "";
    if (leaf.view instanceof MarkdownView && leaf.view.file) {
      return leaf.view.file.path;
    }
    return "";
  }

  getActiveMarkdownPath() {
    const f = this.app.workspace.getActiveFile();
    if (f && f.extension === "md") return f.path;
    return this.lastActiveFilePath || "";
  }

  getActiveFolderPath() {
    const filePath = this.getActiveMarkdownPath();
    if (!filePath || !filePath.includes("/")) return "";
    return filePath.slice(0, filePath.lastIndexOf("/"));
  }

  loadExpandedFolders() {
    try {
      const raw = window.localStorage.getItem(EXPANDED_FOLDERS_KEY);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === "string" && x.trim()) : []);
    } catch (_) {
      return new Set();
    }
  }

  saveExpandedFolders(set) {
    try {
      window.localStorage.setItem(EXPANDED_FOLDERS_KEY, JSON.stringify(Array.from(set).slice(0, 120)));
    } catch (_) {}
  }

  getVaultFolderTree() {
    const root = this.app.vault.getRoot ? this.app.vault.getRoot() : null;
    if (!root || !Array.isArray(root.children)) return [];
    const sortNodes = (arr) => {
      arr.sort((a, b) => {
        const aArch = a.name.startsWith("_") ? 1 : 0;
        const bArch = b.name.startsWith("_") ? 1 : 0;
        if (aArch !== bArch) return aArch - bArch;
        return a.name.localeCompare(b.name, "zh-CN", { numeric: true });
      });
    };
    const build = (folder) => {
      const children = [];
      for (const ch of folder.children || []) {
        if (!(ch instanceof TFolder)) continue;
        if (!ch.name || ch.name.startsWith(".")) continue;
        children.push({
          name: ch.name,
          path: ch.path,
          children: build(ch),
        });
      }
      sortNodes(children);
      return children;
    };
    return build(root);
  }

  isFolderScopePath(rawPath) {
    if (!rawPath) return false;
    if (rawPath.endsWith("/")) return true;
    const f = this.app.vault.getAbstractFileByPath(rawPath);
    return f instanceof TFolder;
  }

  async openCurrentFileSearch() {
    const path = this.getActiveMarkdownPath();
    if (!path) {
      new Notice("当前没有打开的 Markdown 文档");
      return;
    }
    this.openSearchAndApply((input) => this.applyCurrentFileScope(input, true));
  }

  async openCurrentFolderSearch() {
    const folder = this.getActiveFolderPath();
    if (!folder) {
      new Notice("当前文档位于库根目录，请点击「按文件夹」选择目标文件夹");
      return;
    }
    this.openSearchAndApply((input) => this.applyFolderScope(input, folder));
  }

  openSearchAndApply(applyFn) {
    const cmds = this.app.commands;
    if (cmds && cmds.commands && cmds.commands["float-search:search-obsidian-globally"]) {
      cmds.executeCommandById("float-search:search-obsidian-globally");
    } else if (cmds && cmds.commands && cmds.commands["global-search:open"]) {
      cmds.executeCommandById("global-search:open");
    }
    window.setTimeout(() => {
      this.scanSearchControls();
      const input =
        document.querySelector(".float-search-modal .search-input-container input") ||
        document.querySelector('.workspace-leaf-content[data-type="search"] .search-input-container input');
      if (input) {
        applyFn(input);
        input.focus();
        const len = input.value.length;
        try {
          input.setSelectionRange(len, len);
        } catch (_) {}
      }
    }, 150);
  }

  /* ======================== Top Scope & Render Controls ======================== */

  scanSearchControls() {
    const containers = document.querySelectorAll(
      '.float-search-modal .search-input-container, .workspace-leaf-content[data-type="search"] .search-input-container'
    );
    containers.forEach((ctn) => this.mountControlsForSearchContainer(ctn));
  }

  mountControlsForSearchContainer(inputCtn) {
    const input = inputCtn.querySelector('input[type="search"], input');
    if (!input) return;

    const searchRow = inputCtn.closest(".search-row") || inputCtn.parentElement;
    if (!searchRow || !searchRow.parentElement) return;

    const parent = searchRow.parentElement;
    let bar = parent.querySelector(":scope > .srs-controls-bar");
    if (bar) {
      this.syncScopeButtonState(bar, input);
      return;
    }

    bar = document.createElement("div");
    bar.className = "srs-controls-bar";

    const scopeBtn = document.createElement("button");
    scopeBtn.type = "button";
    scopeBtn.className = "srs-pill-btn srs-scope-btn";
    scopeBtn.innerHTML = '<span>仅本文档</span><span class="srs-pill-sub"></span>';
    scopeBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.closeFolderPopover();
      const m = (input.value || "").match(PATH_PREFIX_RE);
      const isFileScoped = Boolean(m && !this.isFolderScopePath(m[1]));
      this.applyCurrentFileScope(input, !isFileScoped);
      this.syncScopeButtonState(bar, input);
      input.focus();
    });

    const folderBtn = document.createElement("button");
    folderBtn.type = "button";
    folderBtn.className = "srs-pill-btn srs-folder-btn";
    folderBtn.innerHTML =
      '<span>按文件夹</span><span class="srs-pill-sub"></span><span class="srs-pill-caret">▾</span><span class="srs-pill-clear" title="清除文件夹限定">×</span>';
    const clearSpan = folderBtn.querySelector(".srs-pill-clear");
    if (clearSpan) {
      clearSpan.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.closeFolderPopover();
        this.applyFolderScope(input, "");
        this.syncScopeButtonState(bar, input);
        input.focus();
      });
    }
    folderBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (this.folderPopoverEl && this.folderPopoverEl._anchorBtn === folderBtn) {
        this.closeFolderPopover();
        input.focus();
        return;
      }
      this.openFolderPopover(folderBtn, bar, input);
    });

    const renderBtn = document.createElement("button");
    renderBtn.type = "button";
    renderBtn.className = "srs-pill-btn srs-render-btn";
    renderBtn.textContent = "当场渲染";
    renderBtn.title = "开关搜索结果 Markdown 实时渲染";
    renderBtn.classList.toggle("is-active", this.renderEnabled);
    renderBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.closeFolderPopover();
      this.renderEnabled = !this.renderEnabled;
      this.saveBoolPref("srs_render_enabled", this.renderEnabled);
      document.querySelectorAll(".srs-render-btn").forEach((b) => {
        b.classList.toggle("is-active", this.renderEnabled);
      });
      if (this.renderEnabled) {
        this.scanAllMatches();
      } else {
        this.restoreAllMatches();
      }
    });

    bar.appendChild(scopeBtn);
    bar.appendChild(folderBtn);
    bar.appendChild(renderBtn);
    searchRow.insertAdjacentElement("afterend", bar);

    if (!input.dataset.srsBound) {
      input.dataset.srsBound = "1";
      let histTimer = 0;
      input.addEventListener("input", () => {
        this.syncScopeButtonState(bar, input);
        this.suppressFloatSearchNativeSuggest();
        window.clearTimeout(histTimer);
        const val = input.value || "";
        histTimer = window.setTimeout(() => {
          this.recordSearchHistory(val);
        }, 900);
      });
      input.addEventListener("focus", () => {
        this.suppressFloatSearchNativeSuggest();
        window.setTimeout(() => this.suppressFloatSearchNativeSuggest(), 30);
      });
      input.addEventListener("click", () => {
        this.suppressFloatSearchNativeSuggest();
      });
      input.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          window.clearTimeout(histTimer);
          this.recordSearchHistory(input.value || "");
        }
      });
    }

    this.syncScopeButtonState(bar, input);
  }

  closeFolderPopover() {
    if (this.folderPopoverCleanup) {
      this.folderPopoverCleanup();
      this.folderPopoverCleanup = null;
    }
    if (this.folderPopoverEl) {
      this.folderPopoverEl.remove();
      this.folderPopoverEl = null;
    }
  }

  openFolderPopover(anchorBtn, bar, input) {
    this.closeFolderPopover();

    const pop = document.createElement("div");
    pop.className = "srs-folder-popover srs-folder-popover-split";
    pop._anchorBtn = anchorBtn;

    const stopBubble = (ev) => {
      ev.stopPropagation();
    };
    pop.addEventListener("mousedown", stopBubble);
    pop.addEventListener("pointerdown", stopBubble);
    pop.addEventListener("click", stopBubble);

    const leftPane = document.createElement("div");
    leftPane.className = "srs-popover-left";

    const rightPane = document.createElement("div");
    rightPane.className = "srs-popover-right";

    const filterInput = document.createElement("input");
    filterInput.type = "text";
    filterInput.className = "srs-folder-filter";
    filterInput.placeholder = "筛选文件夹（如：正畸学）…";

    const listEl = document.createElement("div");
    listEl.className = "srs-folder-tree";

    rightPane.appendChild(filterInput);
    rightPane.appendChild(listEl);
    pop.appendChild(leftPane);
    pop.appendChild(rightPane);
    document.body.appendChild(pop);
    this.folderPopoverEl = pop;

    const rect = anchorBtn.getBoundingClientRect();
    const popW = Math.min(560, window.innerWidth - 24);
    const modalEl = anchorBtn.closest(".float-search-modal");
    let left = rect.left;
    if (modalEl) {
      const mRect = modalEl.getBoundingClientRect();
      left = Math.max(12, Math.min(mRect.left + 12, window.innerWidth - popW - 12));
    } else {
      left = Math.max(12, Math.min(rect.left, window.innerWidth - popW - 12));
    }
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    pop.style.width = `${popW}px`;
    pop.style.left = `${left}px`;
    if (spaceBelow >= 260 || spaceBelow >= rect.top) {
      pop.style.top = `${rect.bottom + 4}px`;
      pop.style.maxHeight = `${Math.max(240, Math.min(440, spaceBelow))}px`;
    } else {
      pop.style.bottom = `${window.innerHeight - rect.top + 4}px`;
      pop.style.maxHeight = `${Math.max(240, Math.min(440, rect.top - 12))}px`;
    }

    const tree = this.getVaultFolderTree();
    const validFolderSet = new Set();
    const collectPaths = (nodes) => {
      for (const n of nodes) {
        validFolderSet.add(n.path);
        if (n.children?.length) collectPaths(n.children);
      }
    };
    collectPaths(tree);

    const currentFolder = this.getActiveFolderPath();
    const m = (input.value || "").match(PATH_PREFIX_RE);
    const activeFolder = m && this.isFolderScopePath(m[1]) ? m[1].replace(/\/+$/, "") : "";
    const expandedSet = this.loadExpandedFolders();

    const expandAncestors = (folderPath) => {
      if (!folderPath) return;
      const parts = folderPath.split("/");
      let acc = "";
      for (let i = 0; i < parts.length - 1; i++) {
        acc = acc ? `${acc}/${parts[i]}` : parts[i];
        expandedSet.add(acc);
      }
    };
    expandAncestors(activeFolder);
    expandAncestors(currentFolder);

    let focusedIdx = -1;
    let currentItems = [];

    const selectFolder = (folderPath) => {
      this.closeFolderPopover();
      this.applyFolderScope(input, folderPath);
      this.syncScopeButtonState(bar, input);
      input.focus();
      const len = input.value.length;
      try {
        input.setSelectionRange(len, len);
      } catch (_) {}
    };

    const applyHistoryQuery = (query) => {
      this.closeFolderPopover();
      const qm = String(query || "").match(PATH_PREFIX_RE);
      if (qm && this.isFolderScopePath(qm[1])) {
        this.saveRecentFolder(qm[1]);
      }
      this.setInputValueAndTrigger(input, query);
      this.syncScopeButtonState(bar, input);
      input.focus();
      const len = input.value.length;
      try {
        input.setSelectionRange(len, len);
      } catch (_) {}
    };

    const FOLDER_ICON_SVG =
      '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.2a1 1 0 0 1 1-1h3l1.3 1.5h4.7a1 1 0 0 1 1 1v6.1a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z"/></svg>';
    const HISTORY_ICON_SVG =
      '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2.1 1.3"/></svg>';

    const renderLeftPane = () => {
      leftPane.empty();

      const recentFolders = this.loadRecentFolders().filter((p) => validFolderSet.has(p));
      const folderSec = document.createElement("div");
      folderSec.className = "srs-left-section";

      const folderHdr = document.createElement("div");
      folderHdr.className = "srs-left-header";
      const folderTitle = document.createElement("span");
      folderTitle.textContent = "最近搜索的文件夹";
      folderHdr.appendChild(folderTitle);
      if (recentFolders.length) {
        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "srs-left-clear-btn";
        clearBtn.textContent = "清空";
        clearBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          this.clearRecentFolders();
          renderLeftPane();
        });
        folderHdr.appendChild(clearBtn);
      }
      folderSec.appendChild(folderHdr);

      const folderList = document.createElement("div");
      folderList.className = "srs-left-list";

      if (currentFolder && validFolderSet.has(currentFolder) && recentFolders[0] !== currentFolder) {
        const curLeaf = currentFolder.split("/").pop() || currentFolder;
        const curRow = document.createElement("div");
        curRow.className = "srs-left-item srs-left-folder-item";
        if (activeFolder === currentFolder) curRow.classList.add("is-selected");
        curRow.title = currentFolder;
        curRow.innerHTML = `<span class="srs-left-icon">${FOLDER_ICON_SVG}</span>`;
        const meta = document.createElement("div");
        meta.className = "srs-left-meta";
        const nameEl = document.createElement("div");
        nameEl.className = "srs-left-name";
        nameEl.textContent = curLeaf;
        meta.appendChild(nameEl);
        if (currentFolder.includes("/")) {
          const subEl = document.createElement("div");
          subEl.className = "srs-left-sub";
          subEl.textContent = currentFolder;
          meta.appendChild(subEl);
        }
        curRow.appendChild(meta);
        const badge = document.createElement("span");
        badge.className = "srs-tree-badge";
        badge.textContent = "当前";
        curRow.appendChild(badge);
        curRow.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          selectFolder(currentFolder);
        });
        folderList.appendChild(curRow);
      }

      if (recentFolders.length) {
        for (const fp of recentFolders) {
          const leaf = fp.split("/").pop() || fp;
          const row = document.createElement("div");
          row.className = "srs-left-item srs-left-folder-item";
          if (activeFolder === fp) row.classList.add("is-selected");
          row.title = fp;
          row.innerHTML = `<span class="srs-left-icon">${FOLDER_ICON_SVG}</span>`;
          const meta = document.createElement("div");
          meta.className = "srs-left-meta";
          const nameEl = document.createElement("div");
          nameEl.className = "srs-left-name";
          nameEl.textContent = leaf;
          meta.appendChild(nameEl);
          if (fp.includes("/")) {
            const subEl = document.createElement("div");
            subEl.className = "srs-left-sub";
            subEl.textContent = fp;
            meta.appendChild(subEl);
          }
          row.appendChild(meta);

          if (fp === currentFolder) {
            const badge = document.createElement("span");
            badge.className = "srs-tree-badge";
            badge.textContent = "当前";
            row.appendChild(badge);
          }

          const delBtn = document.createElement("span");
          delBtn.className = "srs-left-del";
          delBtn.textContent = "×";
          delBtn.title = "移除此项";
          delBtn.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            this.removeRecentFolder(fp);
            renderLeftPane();
          });
          row.appendChild(delBtn);

          row.addEventListener("click", (ev) => {
            if (ev.target instanceof Element && ev.target.closest(".srs-left-del")) return;
            ev.preventDefault();
            ev.stopPropagation();
            selectFolder(fp);
          });
          folderList.appendChild(row);
        }
      } else if (!currentFolder || !validFolderSet.has(currentFolder)) {
        const empty = document.createElement("div");
        empty.className = "srs-left-empty";
        empty.textContent = "从右侧目录选择后会自动记录";
        folderList.appendChild(empty);
      }
      folderSec.appendChild(folderList);
      leftPane.appendChild(folderSec);

      const historyList = this.loadMergedSearchHistory();
      const histSec = document.createElement("div");
      histSec.className = "srs-left-section srs-left-history-section";

      const histHdr = document.createElement("div");
      histHdr.className = "srs-left-header";
      const histTitle = document.createElement("span");
      histTitle.textContent = "搜索历史";
      histHdr.appendChild(histTitle);
      if (historyList.length) {
        const clearHistBtn = document.createElement("button");
        clearHistBtn.type = "button";
        clearHistBtn.className = "srs-left-clear-btn";
        clearHistBtn.textContent = "清空";
        clearHistBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          this.clearSearchHistory();
          renderLeftPane();
        });
        histHdr.appendChild(clearHistBtn);
      }
      histSec.appendChild(histHdr);

      const histBox = document.createElement("div");
      histBox.className = "srs-left-list";
      if (historyList.length) {
        for (const hq of historyList) {
          const row = document.createElement("div");
          row.className = "srs-left-item srs-left-history-item";
          row.title = hq;
          row.innerHTML = `<span class="srs-left-icon">${HISTORY_ICON_SVG}</span>`;

          const meta = document.createElement("div");
          meta.className = "srs-left-meta";
          const pm = hq.match(PATH_PREFIX_RE);
          if (pm) {
            const scopeRaw = pm[1].replace(/\/+$/, "");
            const scopeLeaf = scopeRaw.split("/").pop().replace(/\.md$/i, "") || scopeRaw;
            const kw = hq.replace(PATH_PREFIX_RE, "").trim();
            const kwEl = document.createElement("div");
            kwEl.className = "srs-left-name";
            kwEl.textContent = kw || scopeLeaf;
            meta.appendChild(kwEl);
            const subEl = document.createElement("div");
            subEl.className = "srs-left-sub";
            subEl.textContent = this.isFolderScopePath(pm[1]) ? `目录 · ${scopeLeaf}` : `文档 · ${scopeLeaf}`;
            meta.appendChild(subEl);
          } else {
            const kwEl = document.createElement("div");
            kwEl.className = "srs-left-name";
            kwEl.textContent = hq;
            meta.appendChild(kwEl);
          }
          row.appendChild(meta);

          const delBtn = document.createElement("span");
          delBtn.className = "srs-left-del";
          delBtn.textContent = "×";
          delBtn.title = "删除此条记录";
          delBtn.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            this.removeSearchHistoryItem(hq);
            renderLeftPane();
          });
          row.appendChild(delBtn);

          row.addEventListener("click", (ev) => {
            if (ev.target instanceof Element && ev.target.closest(".srs-left-del")) return;
            ev.preventDefault();
            ev.stopPropagation();
            applyHistoryQuery(hq);
          });
          histBox.appendChild(row);
        }
      } else {
        const empty = document.createElement("div");
        empty.className = "srs-left-empty";
        empty.textContent = "暂无搜索历史";
        histBox.appendChild(empty);
      }
      histSec.appendChild(histBox);
      leftPane.appendChild(histSec);
    };

    const filterTree = (nodes, q) => {
      if (!q) return nodes;
      const res = [];
      for (const node of nodes) {
        const filteredChildren = filterTree(node.children, q);
        const selfHit = node.name.toLowerCase().includes(q) || node.path.toLowerCase().includes(q);
        if (selfHit || filteredChildren.length > 0) {
          res.push({
            name: node.name,
            path: node.path,
            children: selfHit && filteredChildren.length === 0 ? node.children : filteredChildren,
            forceExpand: filteredChildren.length > 0,
          });
        }
      }
      return res;
    };

    const CHEVRON_SVG =
      '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4l4 4-4 4"/></svg>';

    const renderTree = (preserveFocusPath = "") => {
      const q = filterInput.value.trim().toLowerCase();
      const scrollTop = listEl.scrollTop;
      listEl.empty();
      currentItems = [];

      if (activeFolder && !q) {
        const clearRow = document.createElement("div");
        clearRow.className = "srs-tree-row srs-tree-clear";
        clearRow.textContent = "× 清除文件夹限定（恢复全库）";
        clearRow.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          selectFolder("");
        });
        listEl.appendChild(clearRow);
        currentItems.push({ el: clearRow, value: "", hasChildren: false });
      }

      const visibleTree = filterTree(tree, q);
      if (!visibleTree.length) {
        const empty = document.createElement("div");
        empty.className = "srs-folder-empty";
        empty.textContent = q ? "未找到匹配的文件夹" : "库内暂无文件夹";
        listEl.appendChild(empty);
        return;
      }

      const renderNodes = (nodes, container) => {
        for (const node of nodes) {
          const hasChildren = Array.isArray(node.children) && node.children.length > 0;
          const isExpanded = hasChildren && (Boolean(node.forceExpand) || expandedSet.has(node.path));

          const itemWrap = document.createElement("div");
          itemWrap.className = "srs-tree-node";

          const row = document.createElement("div");
          row.className = "srs-tree-row";
          if (activeFolder === node.path) row.classList.add("is-selected");
          row.title = node.path;

          const toggleEl = document.createElement("span");
          toggleEl.className = "srs-tree-toggle";
          if (hasChildren) {
            toggleEl.innerHTML = CHEVRON_SVG;
            if (isExpanded) toggleEl.classList.add("is-expanded");
            toggleEl.title = isExpanded ? "收起子文件夹" : "展开子文件夹";
            toggleEl.addEventListener("click", (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              if (expandedSet.has(node.path)) {
                expandedSet.delete(node.path);
              } else {
                expandedSet.add(node.path);
              }
              this.saveExpandedFolders(expandedSet);
              renderTree(node.path);
            });
          } else {
            toggleEl.classList.add("is-leaf");
          }

          const labelEl = document.createElement("span");
          labelEl.className = "srs-tree-label";
          labelEl.textContent = node.name;
          labelEl.addEventListener("click", (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            selectFolder(node.path);
          });

          row.addEventListener("click", (ev) => {
            if (ev.target instanceof Element && ev.target.closest(".srs-tree-toggle")) return;
            ev.preventDefault();
            ev.stopPropagation();
            selectFolder(node.path);
          });

          row.appendChild(toggleEl);
          row.appendChild(labelEl);

          if (currentFolder === node.path) {
            const badge = document.createElement("span");
            badge.className = "srs-tree-badge";
            badge.textContent = "当前";
            row.appendChild(badge);
          }

          itemWrap.appendChild(row);
          currentItems.push({ el: row, value: node.path, hasChildren, isExpanded });

          if (hasChildren && isExpanded) {
            const childBox = document.createElement("div");
            childBox.className = "srs-tree-children";
            renderNodes(node.children, childBox);
            itemWrap.appendChild(childBox);
          }

          container.appendChild(itemWrap);
        }
      };

      renderNodes(visibleTree, listEl);
      listEl.scrollTop = scrollTop;

      if (preserveFocusPath) {
        const idx = currentItems.findIndex((it) => it.value === preserveFocusPath);
        focusedIdx = idx >= 0 ? idx : (currentItems.length ? 0 : -1);
      } else if (activeFolder) {
        const idx = currentItems.findIndex((it) => it.value === activeFolder);
        focusedIdx = idx >= 0 ? idx : (currentItems.length ? 0 : -1);
      } else {
        focusedIdx = currentItems.length ? 0 : -1;
      }
      if (focusedIdx >= 0 && currentItems[focusedIdx]) {
        currentItems[focusedIdx].el.classList.add("is-focused");
      }
    };

    renderLeftPane();

    const moveFocus = (delta) => {
      if (!currentItems.length) return;
      if (focusedIdx >= 0) currentItems[focusedIdx]?.el.classList.remove("is-focused");
      focusedIdx = (focusedIdx + delta + currentItems.length) % currentItems.length;
      const cur = currentItems[focusedIdx];
      cur.el.classList.add("is-focused");
      cur.el.scrollIntoView({ block: "nearest" });
    };

    filterInput.addEventListener("input", () => renderTree());
    filterInput.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        ev.stopPropagation();
        moveFocus(1);
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        ev.stopPropagation();
        moveFocus(-1);
      } else if (ev.key === "ArrowRight") {
        const cur = currentItems[focusedIdx];
        if (cur && cur.hasChildren && !cur.isExpanded && filterInput.selectionStart === filterInput.value.length) {
          ev.preventDefault();
          ev.stopPropagation();
          expandedSet.add(cur.value);
          this.saveExpandedFolders(expandedSet);
          renderTree(cur.value);
        }
      } else if (ev.key === "ArrowLeft") {
        const cur = currentItems[focusedIdx];
        if (cur && cur.hasChildren && cur.isExpanded && filterInput.selectionStart === 0) {
          ev.preventDefault();
          ev.stopPropagation();
          expandedSet.delete(cur.value);
          this.saveExpandedFolders(expandedSet);
          renderTree(cur.value);
        }
      } else if (ev.key === "Enter") {
        ev.preventDefault();
        ev.stopPropagation();
        if (focusedIdx >= 0 && currentItems[focusedIdx]) {
          selectFolder(currentItems[focusedIdx].value);
        }
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        this.closeFolderPopover();
        input.focus();
      }
    });

    const onOutsidePointerDown = (ev) => {
      if (!(ev.target instanceof Node)) return;
      if (pop.contains(ev.target) || anchorBtn.contains(ev.target)) return;
      this.closeFolderPopover();
    };
    const onResizeOrScroll = (ev) => {
      if (ev.target instanceof Node && pop.contains(ev.target)) return;
      this.closeFolderPopover();
    };
    window.addEventListener("pointerdown", onOutsidePointerDown, true);
    window.addEventListener("resize", onResizeOrScroll);
    this.folderPopoverCleanup = () => {
      window.removeEventListener("pointerdown", onOutsidePointerDown, true);
      window.removeEventListener("resize", onResizeOrScroll);
    };

    renderTree();
    window.requestAnimationFrame(() => filterInput.focus());
  }

  applyCurrentFileScope(input, enable) {
    const raw = input.value || "";
    const stripped = raw.replace(PATH_PREFIX_RE, "");
    if (enable) {
      const path = this.getActiveMarkdownPath();
      if (!path) {
        new Notice("当前没有打开的 Markdown 文档");
        return;
      }
      const next = `path:"${path}" ${stripped}`;
      this.setInputValueAndTrigger(input, next);
    } else {
      this.setInputValueAndTrigger(input, stripped);
    }
  }

  applyFolderScope(input, folderPath) {
    const raw = input.value || "";
    const stripped = raw.replace(PATH_PREFIX_RE, "");
    const clean = String(folderPath || "").replace(/\/+$/, "");
    if (clean) {
      this.saveRecentFolder(clean);
      const next = `path:"${clean}/" ${stripped}`;
      this.setInputValueAndTrigger(input, next);
    } else {
      this.setInputValueAndTrigger(input, stripped);
    }
  }

  setInputValueAndTrigger(input, value) {
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
    if (proto && proto.set) {
      proto.set.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  syncAllScopeButtons() {
    document.querySelectorAll(".srs-controls-bar").forEach((bar) => {
      const parent = bar.parentElement;
      const input = parent && parent.querySelector(".search-input-container input");
      if (input) this.syncScopeButtonState(bar, input);
    });
  }

  syncScopeButtonState(bar, input) {
    const scopeBtn = bar.querySelector(".srs-scope-btn");
    const folderBtn = bar.querySelector(".srs-folder-btn");
    const m = (input.value || "").match(PATH_PREFIX_RE);
    const isFolder = Boolean(m && this.isFolderScopePath(m[1]));
    const isFile = Boolean(m && !isFolder);

    if (scopeBtn) {
      const sub = scopeBtn.querySelector(".srs-pill-sub");
      if (isFile) {
        const scopedPath = m[1];
        const baseName = scopedPath.split("/").pop().replace(/\.md$/i, "");
        scopeBtn.classList.add("is-active");
        scopeBtn.title = `当前仅搜索：${scopedPath}（点击切换回全库）`;
        if (sub) sub.textContent = `· ${baseName}`;
      } else {
        const curPath = this.getActiveMarkdownPath();
        const curName = curPath ? curPath.split("/").pop().replace(/\.md$/i, "") : "";
        scopeBtn.classList.remove("is-active");
        scopeBtn.title = curName
          ? `点击仅在当前文档《${curName}》中搜索（保留上下文）`
          : "点击仅在当前文档中搜索";
        if (sub) sub.textContent = "";
      }
    }

    if (folderBtn) {
      const sub = folderBtn.querySelector(".srs-pill-sub");
      if (isFolder) {
        const cleanFolder = m[1].replace(/\/+$/, "");
        const leaf = cleanFolder.split("/").pop() || cleanFolder;
        folderBtn.classList.add("is-active");
        folderBtn.title = `当前仅搜索文件夹：${cleanFolder}（点击切换文件夹，点 × 恢复全库）`;
        if (sub) sub.textContent = `· ${leaf}`;
      } else {
        folderBtn.classList.remove("is-active");
        folderBtn.title = "点击选择任意文件夹（如某科目目录）限定搜索范围";
        if (sub) sub.textContent = "";
      }
    }
  }

  /* ======================== Live Markdown Rendering ======================== */

  scanAllMatches() {
    if (!this.renderEnabled) return;
    const matches = document.querySelectorAll(
      '.float-search-modal .search-result-file-match, .workspace-leaf-content[data-type="search"] .search-result-file-match'
    );
    matches.forEach((el) => this.enqueueMatch(el));
  }

  getObserverForMatch(matchEl) {
    const scroller = matchEl.closest(".search-result-container");
    if (!scroller) return this.intersectionObs;
    let obs = this.scrollerObservers.get(scroller);
    if (!obs) {
      obs = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              obs.unobserve(entry.target);
              void this.renderSingleMatch(entry.target);
            }
          }
        },
        { root: scroller, rootMargin: "0px 0px 1000px 0px" }
      );
      this.scrollerObservers.set(scroller, obs);
      this.scrollerObsList.add(obs);
    }
    return obs;
  }

  setRenderCache(sig, html) {
    if (this.renderCache.has(sig)) {
      this.renderCache.delete(sig);
    }
    this.renderCache.set(sig, html);
    if (this.renderCache.size > 400) {
      const oldestKey = this.renderCache.keys().next().value;
      if (oldestKey !== undefined) this.renderCache.delete(oldestKey);
    }
  }

  enqueueMatch(matchEl) {
    if (!this.renderEnabled || !(matchEl instanceof HTMLElement)) return;
    if (
      !matchEl.closest(".float-search-modal") &&
      !matchEl.closest('.workspace-leaf-content[data-type="search"]')
    ) {
      return;
    }
    if (matchEl.dataset.srsRenderedSig && matchEl.querySelector(":scope > .srs-rendered")) {
      return;
    }
    const sv = this.getFloatSearchView();
    if (sv) this.patchSearchVirtualScroll(sv);
    const { raw, terms } = this.extractRawAndTerms(matchEl);
    if (!raw.trim()) return;
    const sourcePath = this.getSourcePathForMatch(matchEl);
    const sig = this.getMatchCacheKey(sourcePath, raw, terms);
    const cachedHtml = this.renderCache.get(sig);
    if (cachedHtml !== undefined) {
      const tmpBox = document.createElement("div");
      tmpBox.className = "srs-rendered";
      tmpBox.innerHTML = cachedHtml;
      this.applyRenderedBox(matchEl, sig, tmpBox);
      return;
    }
    if (this.tryRenderSyncMatch(matchEl, raw, terms, sig, false, sourcePath)) {
      return;
    }
    const scroller = matchEl.closest(".search-result-container");
    if (scroller) {
      const sRect = scroller.getBoundingClientRect();
      const mRect = matchEl.getBoundingClientRect();
      if (mRect.bottom >= sRect.top - 40 && mRect.top <= sRect.bottom + 1000) {
        void this.renderSingleMatch(matchEl);
        return;
      }
    }
    const obs = this.getObserverForMatch(matchEl);
    if (obs) {
      obs.observe(matchEl);
    } else {
      this.scheduleMatchRender(matchEl);
    }
  }

  scheduleMatchRender(matchEl) {
    this.pendingMatches.add(matchEl);
    if (!this.renderRaf) {
      this.renderRaf = window.requestAnimationFrame(() => {
        this.renderRaf = 0;
        const batch = Array.from(this.pendingMatches);
        this.pendingMatches.clear();
        for (const el of batch) {
          if (el.isConnected) {
            void this.renderSingleMatch(el);
          }
        }
      });
    }
  }

  extractRawAndTerms(matchEl) {
    let raw = "";
    const terms = new Set();

    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        raw += node.nodeValue || "";
        return;
      }
      if (!(node instanceof HTMLElement)) return;
      if (
        node.classList.contains("srs-rendered") ||
        node.classList.contains("search-result-file-match-tweak") ||
        node.classList.contains("search-result-file-match-replace-btn") ||
        node.classList.contains("search-result-file-match-destination-file")
      ) {
        return;
      }
      if (node.classList.contains("search-result-file-matched-text")) {
        const t = (node.textContent || "").trim();
        if (t) terms.add(t);
      }
      for (const child of node.childNodes) {
        walk(child);
      }
    };

    for (const child of matchEl.childNodes) {
      walk(child);
    }
    return { raw, terms: Array.from(terms) };
  }

  /* ======================== Reversed Small-to-Big File Path Display ======================== */

  getAllSearchViews() {
    const views = [];
    const seen = new Set();
    const push = (v) => {
      if (v && !seen.has(v)) {
        seen.add(v);
        views.push(v);
      }
    };
    push(this.getFloatSearchView());
    try {
      for (const leaf of this.app.workspace.getLeavesOfType("search")) {
        push(leaf?.view);
      }
    } catch (_) {}
    return views;
  }

  resolveFilePathForResult(resultBlock) {
    if (!(resultBlock instanceof HTMLElement)) return "";
    for (const sv of this.getAllSearchViews()) {
      const children = sv?.dom?.vChildren?.children;
      if (!Array.isArray(children)) continue;
      for (const fc of children) {
        if (fc?.el === resultBlock && fc.file?.path) {
          return fc.file.path;
        }
      }
    }
    const innerEl = resultBlock.querySelector(".search-result-file-title > .tree-item-inner");
    const title = innerEl ? (innerEl.textContent || "").trim() : "";
    if (!title) return "";
    const f = this.app.metadataCache.getFirstLinkpathDest(title, "");
    return f ? f.path : "";
  }

  formatReversedFolderPath(filePath) {
    const parts = String(filePath || "").split("/").filter(Boolean);
    if (parts.length <= 1) return "";
    parts.pop();
    return parts.reverse().join(" / ");
  }

  shouldExcludeFilePath(filePath) {
    if (!filePath) return false;
    try {
      const f = this.app.vault.getAbstractFileByPath(filePath);
      if (!(f instanceof TFile) || f.extension !== "md") return false;
      const st = this.app.metadataCache?.getFileCache(f)?.frontmatter?.source_type;
      return typeof st === "string" && EXCLUDED_SOURCE_TYPES.has(st.trim());
    } catch (_) {
      return false;
    }
  }

  decorateFileTitle(titleEl) {
    if (!(titleEl instanceof HTMLElement) || !titleEl.isConnected) return;
    if (
      !titleEl.closest(".float-search-modal") &&
      !titleEl.closest('.workspace-leaf-content[data-type="search"]')
    ) {
      return;
    }
    const resultBlock = titleEl.closest(".search-result");
    if (!resultBlock) return;
    const innerEl = titleEl.querySelector(":scope > .tree-item-inner");
    if (!innerEl) return;

    const filePath = this.resolveFilePathForResult(resultBlock);
    if (filePath) {
      resultBlock.dataset.srsFilePath = filePath;
    }
    const excluded = Boolean(filePath && this.shouldExcludeFilePath(filePath));
    if (resultBlock.classList.contains("srs-excluded-result") !== excluded) {
      resultBlock.classList.toggle("srs-excluded-result", excluded);
    }
    if (excluded) return;
    const reversed = this.formatReversedFolderPath(filePath);
    const existing = titleEl.querySelector(":scope > .srs-file-path");

    if (!reversed) {
      if (existing) {
        const prevApplying = this.isApplyingRender;
        this.isApplyingRender = true;
        try {
          existing.remove();
        } finally {
          this.isApplyingRender = prevApplying;
        }
      }
      titleEl.dataset.srsPathDone = "";
      return;
    }

    if (existing && titleEl.dataset.srsPathDone === reversed) {
      return;
    }

    const prevApplying = this.isApplyingRender;
    this.isApplyingRender = true;
    try {
      const span = existing || document.createElement("span");
      span.className = "srs-file-path";
      span.textContent = reversed;
      span.title = filePath;
      if (!existing) {
        innerEl.insertAdjacentElement("afterend", span);
      }
      titleEl.dataset.srsPathDone = reversed;
    } finally {
      this.isApplyingRender = prevApplying;
    }
  }

  scanAllFileTitles(root = document) {
    const selector =
      root === document
        ? '.float-search-modal .search-result-file-title, .workspace-leaf-content[data-type="search"] .search-result-file-title'
        : ".search-result-file-title";
    root.querySelectorAll(selector).forEach((el) => this.decorateFileTitle(el));
  }

  getSourcePathForMatch(matchEl) {
    const resultBlock = matchEl.closest(".search-result");
    if (!resultBlock) return "";
    if (resultBlock.dataset.srsFilePath) return resultBlock.dataset.srsFilePath;
    return this.resolveFilePathForResult(resultBlock);
  }

  splitIntoBlocks(raw, terms = []) {
    let cleanedRaw = String(raw || "");
    cleanedRaw = cleanedRaw.replace(MULTILINE_OBS_COMMENT_RE, "$1");
    cleanedRaw = cleanedRaw.replace(/<!--([\s\S]*?)-->/g, (full, inner) => {
      if (/^\s*gogoga-image\s*:/i.test(inner)) return full;
      return "";
    });

    const lines = cleanedRaw.split(/\r?\n/);
    const blocks = [];
    let pendingMd = [];
    let pendingTable = [];

    const flushMd = () => {
      if (!pendingMd.length) return;
      const text = pendingMd.join("\n").trim();
      pendingMd = [];
      if (text) blocks.push({ type: "markdown", text });
    };
    const flushTable = () => {
      if (!pendingTable.length) return;
      blocks.push({ type: "table", lines: pendingTable });
      pendingTable = [];
    };

    for (let i = 0; i < lines.length; i++) {
      const { text, captions, isPureMeta } = sanitizeSearchLine(lines[i], terms);
      if (captions.length > 0) {
        flushTable();
        flushMd();
        blocks.push({ type: "caption", captions });
      }
      if (isPureMeta || (!text.trim() && captions.length > 0)) {
        continue;
      }
      if (isPipeTableLine(text)) {
        flushMd();
        pendingTable.push(text);
      } else {
        flushTable();
        pendingMd.push(text.replace(/\[\[([^\]]+)\\\|([^\]]+)\]\]/g, "[[$1|$2]]"));
      }
    }

    flushTable();
    flushMd();
    return blocks;
  }

  buildImageCaptionBlock(captions) {
    if (!Array.isArray(captions) || !captions.length) return null;
    const row = document.createElement("div");
    row.className = "srs-img-caption-row";
    const badge = document.createElement("span");
    badge.className = "srs-img-caption-badge";
    badge.textContent = "图注";
    const textEl = document.createElement("span");
    textEl.className = "srs-img-caption-text";
    textEl.textContent = captions.join(" · ");
    row.appendChild(badge);
    row.appendChild(textEl);
    return row;
  }

  buildStaticTable(tableLines, sourcePath = "") {
    const parsedRows = tableLines.map(splitTableCells);
    if (!parsedRows.length) return null;

    const hasHeader = tableLines.length >= 2 && TABLE_SEP_RE.test(tableLines[1].trim());
    const headerRow = hasHeader ? parsedRows[0] : null;
    const bodyRows = hasHeader ? parsedRows.slice(2) : parsedRows;
    const allRows = headerRow ? [headerRow, ...bodyRows] : bodyRows;
    const maxCols = Math.max(1, ...allRows.map((r) => r.length));

    const wrap = document.createElement("div");
    wrap.className = "srs-table-wrap";

    const table = document.createElement("table");
    table.className = "srs-plain-table";
    const ctx = { plugin: this, sourcePath, inTable: true };

    if (headerRow) {
      const thead = document.createElement("thead");
      const tr = document.createElement("tr");
      for (let c = 0; c < maxCols; c++) {
        const th = document.createElement("th");
        renderInlineMarkdownTo(th, headerRow[c] || "", 0, ctx);
        tr.appendChild(th);
      }
      thead.appendChild(tr);
      table.appendChild(thead);
    }

    if (bodyRows.length) {
      const tbody = document.createElement("tbody");
      for (const row of bodyRows) {
        const tr = document.createElement("tr");
        for (let c = 0; c < maxCols; c++) {
          const td = document.createElement("td");
          renderInlineMarkdownTo(td, row[c] || "", 0, ctx);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
    }

    wrap.appendChild(table);
    return wrap;
  }

  needsAsyncMarkdownRender(text) {
    if (!text) return false;
    if (/(?<!\\)\$/.test(text)) return true;
    if (/^\s*(?:```|~~~)/m.test(text)) return true;
    if (/^\s*>\s*\[!/m.test(text)) return true;
    if (/^\s*[-*+]\s+\[[ xX]\]/m.test(text)) return true;
    if (/\[\^[^\]]+\]/.test(text)) return true;
    return false;
  }

  buildSyncMarkdownBlock(text, sourcePath = "") {
    const seg = document.createElement("div");
    seg.className = "srs-md-seg markdown-rendered";
    const ctx = { plugin: this, sourcePath, inTable: false };
    const lines = String(text || "").split(/\r?\n/);
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }
      const ulMatch = line.match(/^\s*[-*+]\s+(.*)$/);
      if (ulMatch) {
        const ul = document.createElement("ul");
        while (i < lines.length) {
          const m = lines[i].match(/^\s*[-*+]\s+(.*)$/);
          if (!m) break;
          const li = document.createElement("li");
          renderInlineMarkdownTo(li, m[1], 0, ctx);
          ul.appendChild(li);
          i++;
        }
        seg.appendChild(ul);
        continue;
      }
      const olMatch = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
      if (olMatch) {
        const ol = document.createElement("ol");
        const startNum = parseInt(olMatch[1], 10);
        if (startNum > 1) ol.setAttribute("start", String(startNum));
        while (i < lines.length) {
          const m = lines[i].match(/^\s*(\d+)[.)]\s+(.*)$/);
          if (!m) break;
          const li = document.createElement("li");
          renderInlineMarkdownTo(li, m[2], 0, ctx);
          ol.appendChild(li);
          i++;
        }
        seg.appendChild(ol);
        continue;
      }
      const bqMatch = line.match(/^\s*>\s?(.*)$/);
      if (bqMatch) {
        const bq = document.createElement("blockquote");
        while (i < lines.length) {
          const m = lines[i].match(/^\s*>\s?(.*)$/);
          if (!m) break;
          const p = document.createElement("p");
          renderInlineMarkdownTo(p, m[1], 0, ctx);
          bq.appendChild(p);
          i++;
        }
        seg.appendChild(bq);
        continue;
      }
      const hMatch = line.match(/^\s*(#{1,6})\s+(.*)$/);
      if (hMatch) {
        const p = document.createElement("p");
        const strong = document.createElement("strong");
        renderInlineMarkdownTo(strong, hMatch[2], 0, ctx);
        p.appendChild(strong);
        seg.appendChild(p);
        i++;
        continue;
      }
      const p = document.createElement("p");
      let first = true;
      while (i < lines.length) {
        const cur = lines[i];
        if (!cur.trim()) break;
        if (/^\s*(?:[-*+]\s+|\d+[.)]\s+|>\s?|#{1,6}\s+)/.test(cur)) break;
        if (!first) p.appendChild(document.createElement("br"));
        renderInlineMarkdownTo(p, cur, 0, ctx);
        first = false;
        i++;
      }
      seg.appendChild(p);
    }
    return seg;
  }

  tryRenderSyncMatch(matchEl, raw, terms, sig, skipScrollComp = false, sourcePath = "") {
    const blocks = this.splitIntoBlocks(raw, terms);
    for (const blk of blocks) {
      if (blk.type === "markdown" && this.needsAsyncMarkdownRender(blk.text)) {
        return false;
      }
    }
    const resolvedSource = sourcePath || this.getSourcePathForMatch(matchEl);
    const tmpBox = document.createElement("div");
    tmpBox.className = "srs-rendered";
    for (const blk of blocks) {
      if (blk.type === "table") {
        const tableWrap = this.buildStaticTable(blk.lines, resolvedSource);
        if (tableWrap) tmpBox.appendChild(tableWrap);
      } else if (blk.type === "caption") {
        const capRow = this.buildImageCaptionBlock(blk.captions);
        if (capRow) tmpBox.appendChild(capRow);
      } else {
        const safeText = blk.text.replace(/<\/?table\b[^>]*>/gi, "");
        tmpBox.appendChild(this.buildSyncMarkdownBlock(safeText, resolvedSource));
      }
    }
    if (terms.length > 0 && tmpBox.childNodes.length > 0) {
      this.highlightTermsInElement(tmpBox, terms);
    }
    this.setRenderCache(sig, tmpBox.innerHTML);
    this.applyRenderedBox(matchEl, sig, tmpBox, skipScrollComp);
    return true;
  }

  syncVirtualChildHeight(matchEl) {
    try {
      const sv = this.getFloatSearchView();
      const rootChildren = sv?.dom?.vChildren?.children;
      if (!Array.isArray(rootChildren)) return;
      const resultEl = matchEl.closest(".search-result");
      const isHiddenMeta = matchEl.classList.contains("srs-empty-meta-match");
      for (const fileChild of rootChildren) {
        if (fileChild?.el === resultEl || fileChild?.el?.contains?.(matchEl)) {
          const matchChildren = fileChild.vChildren?.children;
          if (Array.isArray(matchChildren)) {
            for (const mc of matchChildren) {
              if (mc?.el === matchEl && typeof mc.height === "number") {
                if (isHiddenMeta) {
                  mc.height = 0;
                } else {
                  const h = matchEl.offsetHeight;
                  if (h > 0) mc.height = h;
                }
                break;
              }
            }
          }
          if (resultEl && typeof fileChild.height === "number") {
            const rh = resultEl.offsetHeight;
            if (rh > 0) fileChild.height = rh;
          }
          break;
        }
      }
    } catch (_) {}
  }

  applyRenderedBox(matchEl, sig, tmpBox, skipScrollComp = false) {
    if (!this.renderEnabled || !matchEl.isConnected) return;
    const scroller = matchEl.closest(".search-result-container");
    if (scroller) {
      this.ensureScrollAnchor(scroller);
      if (!skipScrollComp) {
        const st = this.scrollAnchorStates.get(scroller);
        if (st && !st.anchor && scroller.scrollTop > 5) {
          const next = this.findVisibleScrollAnchor(scroller);
          if (next) st.anchor = { el: next.el, docY: next.docY };
        }
      }
    }

    this.isApplyingRender = true;
    try {
      let rawWrap = matchEl.querySelector(":scope > .srs-raw-hidden");
      if (!rawWrap) {
        rawWrap = document.createElement("span");
        rawWrap.className = "srs-raw-hidden";
        matchEl.insertBefore(rawWrap, matchEl.firstChild);
      }

      const children = Array.from(matchEl.childNodes);
      for (const child of children) {
        if (child === rawWrap) continue;
        if (
          child instanceof HTMLElement &&
          (child.classList.contains("srs-rendered") ||
            child.classList.contains("search-result-file-match-tweak") ||
            child.classList.contains("search-result-file-match-replace-btn") ||
            child.classList.contains("search-result-file-match-destination-file"))
        ) {
          continue;
        }
        rawWrap.appendChild(child);
      }

      const oldBox = matchEl.querySelector(":scope > .srs-rendered");
      if (oldBox) {
        oldBox.replaceWith(tmpBox);
      } else {
        matchEl.insertBefore(tmpBox, rawWrap.nextSibling);
      }
      matchEl.classList.add("srs-has-render");
      const isEmptyMeta = tmpBox.childNodes.length === 0;
      matchEl.classList.toggle("srs-empty-meta-match", isEmptyMeta);
      matchEl.dataset.srsSig = sig;
      matchEl.dataset.srsRenderedSig = sig;
    } finally {
      this.isApplyingRender = false;
    }

    if (!skipScrollComp) {
      this.syncVirtualChildHeight(matchEl);
      if (scroller) this.reconcileScrollAnchor(scroller, false);
    }
  }

  async renderSingleMatch(matchEl) {
    if (!this.renderEnabled || !matchEl.isConnected) return;

    const { raw, terms } = this.extractRawAndTerms(matchEl);
    if (!raw.trim()) return;

    const sourcePath = this.getSourcePathForMatch(matchEl);
    const sig = this.getMatchCacheKey(sourcePath, raw, terms);
    if (matchEl.dataset.srsRenderedSig === sig && matchEl.querySelector(":scope > .srs-rendered")) {
      return;
    }
    if (matchEl.dataset.srsPendingSig === sig) {
      return;
    }
    matchEl.dataset.srsPendingSig = sig;

    const cachedHtml = this.renderCache.get(sig);
    if (cachedHtml !== undefined) {
      const tmpBox = document.createElement("div");
      tmpBox.className = "srs-rendered";
      tmpBox.innerHTML = cachedHtml;
      delete matchEl.dataset.srsPendingSig;
      this.applyRenderedBox(matchEl, sig, tmpBox);
      return;
    }

    const blocks = this.splitIntoBlocks(raw, terms);
    const tmpBox = document.createElement("div");
    tmpBox.className = "srs-rendered";

    try {
      for (const blk of blocks) {
        if (blk.type === "table") {
          const tableWrap = this.buildStaticTable(blk.lines, sourcePath);
          if (tableWrap) tmpBox.appendChild(tableWrap);
        } else if (blk.type === "caption") {
          const capRow = this.buildImageCaptionBlock(blk.captions);
          if (capRow) tmpBox.appendChild(capRow);
        } else {
          const seg = document.createElement("div");
          seg.className = "srs-md-seg markdown-rendered";
          tmpBox.appendChild(seg);
          const safeText = blk.text.replace(/<\/?table\b[^>]*>/gi, "");
          await MarkdownRenderer.render(this.app, safeText, seg, sourcePath, this.renderComp);
        }
      }

      if (tmpBox.childNodes.length > 0) {
        this.upgradeRenderedImages(tmpBox, sourcePath);

        if (terms.length > 0) {
          this.highlightTermsInElement(tmpBox, terms);
        }
      }

      this.setRenderCache(sig, tmpBox.innerHTML);
      if (matchEl.isConnected && matchEl.dataset.srsPendingSig === sig) {
        delete matchEl.dataset.srsPendingSig;
        this.applyRenderedBox(matchEl, sig, tmpBox);
      }
    } catch (_) {
      delete matchEl.dataset.srsPendingSig;
    }
  }

  highlightTermsInElement(rootEl, terms) {
    const escaped = terms
      .filter((t) => t && t.length > 0)
      .sort((a, b) => b.length - a.length)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (!escaped.length) return;

    const regex = new RegExp(`(${escaped.join("|")})`, "gi");
    const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (p.closest("script, style, .srs-match-hl")) return NodeFilter.FILTER_REJECT;
        return node.nodeValue && regex.test(node.nodeValue)
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP;
      },
    });

    const textNodes = [];
    let cur;
    while ((cur = walker.nextNode())) {
      textNodes.push(cur);
    }

    for (const node of textNodes) {
      const text = node.nodeValue || "";
      regex.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let lastIdx = 0;
      let m;
      while ((m = regex.exec(text)) !== null) {
        if (m.index > lastIdx) {
          frag.appendChild(document.createTextNode(text.slice(lastIdx, m.index)));
        }
        const mark = document.createElement("mark");
        mark.className = "srs-match-hl";
        mark.textContent = m[0];
        frag.appendChild(mark);
        lastIdx = m.index + m[0].length;
        if (m[0].length === 0) break;
      }
      if (lastIdx < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIdx)));
      }
      if (node.parentNode) {
        node.parentNode.replaceChild(frag, node);
      }
    }
  }

  restoreAllMatches() {
    document.querySelectorAll(".search-result-file-match.srs-has-render").forEach((matchEl) => {
      const rawWrap = matchEl.querySelector(":scope > .srs-raw-hidden");
      const renderBox = matchEl.querySelector(":scope > .srs-rendered");
      if (rawWrap) {
        while (rawWrap.firstChild) {
          matchEl.insertBefore(rawWrap.firstChild, rawWrap);
        }
        rawWrap.remove();
      }
      if (renderBox) renderBox.remove();
      matchEl.classList.remove("srs-has-render");
      matchEl.classList.remove("srs-empty-meta-match");
      delete matchEl.dataset.srsSig;
      delete matchEl.dataset.srsRenderedSig;
      delete matchEl.dataset.srsPendingSig;
    });
  }

  /* ======================== Jump Precision Calibration ======================== */

  normalizeCompact(text) {
    return String(text || "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<\/?[a-z][^>]*>/gi, "")
      .replace(/\[\[([^\]|\\]+)(?:\\?\|([^\]]+))?\]\]/g, (_, t, a) => (a ? a : t))
      .replace(/\\([\\|*_~`\[\]])/g, "$1")
      .replace(/^\s*\.\.\.\s*|\s*\.\.\.\s*$/g, "")
      .replace(/[*_~`=]/g, "")
      .replace(/\s+/g, "")
      .toLowerCase();
  }

  buildJumpPayload(matchEl) {
    if (!(matchEl instanceof HTMLElement)) return null;
    const sourcePath = this.getSourcePathForMatch(matchEl);
    if (!sourcePath) return null;
    const { raw, terms } = this.extractRawAndTerms(matchEl);
    if (!raw || !raw.trim()) return null;

    const normTerms = terms
      .map((t) => this.normalizeCompact(t))
      .filter((t) => t.length > 0);

    const rawLines = raw.split(/\r?\n/);
    const cleanLines = [];
    const extractedCaptions = [];
    for (const rl of rawLines) {
      const { text, captions } = sanitizeSearchLine(rl, terms);
      for (const c of captions) {
        if (c && !extractedCaptions.includes(c)) extractedCaptions.push(c);
      }
      const trimmed = text.trim();
      if (trimmed && !TABLE_SEP_RE.test(trimmed)) {
        cleanLines.push(trimmed);
      }
    }

    if (!cleanLines.length) {
      if (!extractedCaptions.length) return null;
      const captionAnchors = extractedCaptions
        .map((c) => this.normalizeCompact(c))
        .filter((c) => c.length > 0);
      return {
        sourcePath,
        raw,
        terms,
        normTerms,
        isTable: false,
        isGogogaImageCaption: true,
        captionAnchors,
        cellAnchors: [],
        primaryCell: captionAnchors[0] || "",
        lineAnchor: captionAnchors[0] || "",
      };
    }

    let targetRawLine =
      cleanLines.find((l) => {
        const n = this.normalizeCompact(l);
        return normTerms.some((nt) => n.includes(nt));
      }) || cleanLines[0];

    const isTable = isPipeTableLine(targetRawLine);
    const cellAnchors = [];
    if (isTable) {
      for (const cell of splitTableCells(targetRawLine)) {
        const nc = this.normalizeCompact(cell);
        if (nc.length >= 2) cellAnchors.push(nc);
      }
    }

    let primaryCell = "";
    if (cellAnchors.length) {
      primaryCell =
        cellAnchors.find((c) => normTerms.some((nt) => c.includes(nt))) ||
        cellAnchors[0];
    }

    const lineAnchor = this.normalizeCompact(
      isTable ? cellAnchors.join("") : targetRawLine
    );

    return {
      sourcePath,
      raw,
      terms,
      normTerms,
      isTable,
      isGogogaImageCaption: false,
      captionAnchors: [],
      cellAnchors,
      primaryCell,
      lineAnchor,
    };
  }

  isHoverEditorLeaf(leaf) {
    try {
      return Boolean(leaf?.containerEl?.closest?.(".hover-popover"));
    } catch (_) {
      return false;
    }
  }

  ensureMainWorkspaceActiveLeaf() {
    const ws = this.app.workspace;
    if (!ws) return;
    const active = ws.activeLeaf;
    const root = ws.rootSplit;
    if (
      active &&
      !this.isHoverEditorLeaf(active) &&
      active.getRoot?.() === root &&
      active.view?.getViewType?.() !== "search"
    ) {
      return;
    }
    let target = null;
    if (
      this.lastMainLeaf &&
      this.lastMainLeaf.containerEl?.isConnected &&
      !this.isHoverEditorLeaf(this.lastMainLeaf) &&
      this.lastMainLeaf.getRoot?.() === root
    ) {
      target = this.lastMainLeaf;
    }
    if (!target && typeof ws.getMostRecentLeaf === "function") {
      const mr = ws.getMostRecentLeaf(root);
      if (mr && !this.isHoverEditorLeaf(mr) && mr.view?.getViewType?.() !== "search") {
        target = mr;
      }
    }
    if (!target && root && typeof ws.iterateLeaves === "function") {
      let fallback = null;
      ws.iterateLeaves((lf) => {
        if (this.isHoverEditorLeaf(lf) || lf.view?.getViewType?.() === "search") return;
        if (!fallback) fallback = lf;
        if (!target && lf.view instanceof MarkdownView) target = lf;
      }, root);
      if (!target) target = fallback;
    }
    if (target) {
      try {
        ws.setActiveLeaf(target, { focus: false });
      } catch (_) {
        try {
          ws.setActiveLeaf(target, false, false);
        } catch (_) {}
      }
    }
  }

  handleSearchMatchClick(ev) {
    if (ev.button !== 0) return;
    const target = ev.target;
    if (!(target instanceof Element)) return;
    const imgWrap = target.closest(".srs-img-thumb-wrap");
    if (
      imgWrap &&
      (imgWrap.closest(".float-search-modal") ||
        imgWrap.closest('.workspace-leaf-content[data-type="search"]'))
    ) {
      ev.preventDefault();
      ev.stopPropagation();
      this.hideImgHoverPreview();
      this.openImgLightboxFromEl(imgWrap);
      return;
    }
    if (
      target.closest(
        ".tree-item-icon, .search-result-hover-button, .collapse-icon, .search-result-file-match-tweak, .search-result-file-match-replace-btn"
      )
    ) {
      return;
    }
    const matchEl = target.closest(".search-result-file-match");
    const titleEl = matchEl ? null : target.closest(".search-result-file-title");
    const hostEl = matchEl || titleEl;
    if (!hostEl) return;
    const inFloat = Boolean(hostEl.closest(".float-search-modal"));
    const inSidebar = Boolean(
      hostEl.closest('.workspace-leaf-content[data-type="search"]')
    );
    if (!inFloat && !inSidebar) return;

    // When Float Search preview pane is open and Alt is not held, clicking only previews.
    if (
      inFloat &&
      hostEl.closest(".float-search-modal.float-search-width") &&
      !ev.altKey
    ) {
      return;
    }

    // Prevent Obsidian from opening search jumps inside an active/hidden Hover Editor popover
    this.ensureMainWorkspaceActiveLeaf();

    if (!matchEl || ev.metaKey || ev.ctrlKey) return;
    const payload = this.buildJumpPayload(matchEl);
    if (payload) {
      this.scheduleJumpCalibration(payload);
    }
  }

  handleSearchMatchKeydown(ev) {
    if (ev.key !== "Enter") return;
    if (ev.isComposing) return;
    const target = ev.target;
    if (!(target instanceof Element)) return;
    const modal = target.closest(".float-search-modal");
    if (!modal) return;
    this.ensureMainWorkspaceActiveLeaf();
    if (ev.metaKey || ev.ctrlKey) return;
    const focusedMatch =
      modal.querySelector(".search-result-file-match.is-active") ||
      modal.querySelector(".search-result-file-match.is-focused");
    if (!focusedMatch) return;
    const payload = this.buildJumpPayload(focusedMatch);
    if (payload) {
      this.scheduleJumpCalibration(payload);
    }
  }

  cancelActiveJump() {
    this.activeJumpToken++;
    if (this.activeJumpCleanup) {
      this.activeJumpCleanup();
      this.activeJumpCleanup = null;
    }
  }

  findBestLineIndex(fileLines, payload) {
    let bestIdx = -1;
    let bestScore = -1;
    const { normTerms, isTable, isGogogaImageCaption, captionAnchors, cellAnchors, lineAnchor } = payload;

    if (isGogogaImageCaption) {
      for (let i = 0; i < fileLines.length; i++) {
        const rawLine = fileLines[i];
        if (!rawLine || !/<!--\s*gogoga-image\s*:/i.test(rawLine)) continue;
        const caps = parseGogogaImageCaptions(rawLine, []);
        if (!caps.length) continue;
        const normCaps = caps.map((c) => this.normalizeCompact(c)).filter(Boolean);
        const joined = normCaps.join("");
        let score = 0;
        let matched = false;
        for (const ca of captionAnchors || []) {
          if (normCaps.includes(ca)) {
            matched = true;
            score += 120;
          } else if (ca.length >= 3 && joined.includes(ca)) {
            matched = true;
            score += 70;
          }
        }
        for (const nt of normTerms || []) {
          if (joined.includes(nt)) {
            matched = true;
            score += 20;
          }
        }
        if (matched && score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      return bestIdx;
    }

    for (let i = 0; i < fileLines.length; i++) {
      const rawLine = fileLines[i];
      if (!rawLine || GGT_META_RE.test(rawLine) || TABLE_SEP_RE.test(rawLine)) {
        continue;
      }
      const lineNorm = this.normalizeCompact(rawLine);
      if (!lineNorm) continue;

      let score = 0;
      let matchedTerm = false;
      for (const nt of normTerms) {
        if (lineNorm.includes(nt)) {
          matchedTerm = true;
          score += 20;
        }
      }
      if (!matchedTerm && normTerms.length > 0) continue;

      if (isTable && isPipeTableLine(rawLine)) {
        score += 10;
        for (const ca of cellAnchors) {
          if (ca.length >= 2 && lineNorm.includes(ca)) {
            score += Math.min(30, ca.length * 2);
          }
        }
      }

      if (lineAnchor && lineAnchor.length >= 4) {
        if (lineNorm.includes(lineAnchor)) {
          score += 120;
        } else if (lineAnchor.includes(lineNorm) && lineNorm.length >= 6) {
          score += 90;
        } else {
          const midLen = Math.min(24, lineAnchor.length);
          const mid = lineAnchor.slice(0, midLen);
          if (mid.length >= 4 && lineNorm.includes(mid)) score += 45;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  findBestDomMatch(rootEl, payload, isTable) {
    const selectors = isTable
      ? ".ggt-table td, .ggt-table th, .ggt-cell, table td, table th"
      : "li, p, blockquote, figcaption, h1, h2, h3, h4, h5, h6, .ggt-table td, .ggt-table th, table td, table th";
    const nodes = rootEl.querySelectorAll(selectors);
    let bestEl = null;
    let bestScore = -1;
    const { normTerms, cellAnchors, primaryCell, lineAnchor } = payload;

    for (const el of nodes) {
      const txt = this.normalizeCompact(el.textContent || "");
      if (!txt) continue;
      let termHit = false;
      let score = 0;
      for (const nt of normTerms) {
        if (txt.includes(nt)) {
          termHit = true;
          score += 20;
        }
      }
      if (!termHit && normTerms.length > 0) continue;

      if (primaryCell && txt.includes(primaryCell)) {
        score += 60;
      } else if (primaryCell && primaryCell.includes(txt) && txt.length >= 4) {
        score += 40;
      }

      if (lineAnchor && txt.includes(lineAnchor)) {
        score += 100;
      }

      if (isTable && cellAnchors.length > 1) {
        const tr = el.closest("tr, .ggt-row");
        if (tr) {
          const rowTxt = this.normalizeCompact(tr.textContent || "");
          for (const ca of cellAnchors) {
            if (ca.length >= 2 && rowTxt.includes(ca)) {
              score += Math.min(25, ca.length * 2);
            }
          }
        }
      }

      if (score > 0) {
        score -= Math.min(10, Math.floor(txt.length / 80));
      }

      if (score > bestScore) {
        bestScore = score;
        bestEl = el;
      }
    }
    return bestEl;
  }

  flashElement(el) {
    if (!(el instanceof HTMLElement)) return;
    el.classList.remove("srs-jump-flash");
    void el.offsetWidth;
    el.classList.add("srs-jump-flash");
    window.setTimeout(() => {
      el.classList.remove("srs-jump-flash");
    }, 1600);
  }

  scheduleJumpCalibration(payload) {
    this.cancelActiveJump();
    const token = this.activeJumpToken;
    const timers = [];
    let userCancelled = false;
    let flashed = false;

    const cancelOnUser = () => {
      userCancelled = true;
      this.cancelActiveJump();
    };

    const cleanup = () => {
      for (const id of timers) window.clearTimeout(id);
      window.removeEventListener("wheel", cancelOnUser, true);
      window.removeEventListener("pointerdown", cancelOnUser, true);
      window.removeEventListener("keydown", cancelOnUser, true);
    };

    this.activeJumpCleanup = cleanup;
    window.addEventListener("wheel", cancelOnUser, { capture: true, passive: true });
    window.addEventListener("pointerdown", cancelOnUser, { capture: true, passive: true });
    window.addEventListener("keydown", cancelOnUser, { capture: true, passive: true });

    const runTick = async (isFirstTick) => {
      if (userCancelled || token !== this.activeJumpToken) return;
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view || !view.file || view.file.path !== payload.sourcePath) return;

      const mode = view.getMode ? view.getMode() : "source";
      let fullText = "";
      try {
        if (view.editor && mode !== "preview") {
          fullText = view.editor.getValue();
        } else {
          fullText = await this.app.vault.cachedRead(view.file);
        }
      } catch (_) {
        return;
      }
      if (userCancelled || token !== this.activeJumpToken) return;

      const fileLines = fullText.split(/\r?\n/);
      const targetLine = this.findBestLineIndex(fileLines, payload);
      if (targetLine < 0) return;

      const rawLineText = fileLines[targetLine] || "";
      const isTableLine = payload.isTable || isPipeTableLine(rawLineText);

      if (mode === "preview") {
        if (isFirstTick && view.previewMode && typeof view.previewMode.applyScroll === "function") {
          view.previewMode.applyScroll(targetLine);
        }
        const previewRoot = view.containerEl.querySelector(".markdown-preview-view") || view.containerEl;
        const el = this.findBestDomMatch(previewRoot, payload, isTableLine);
        if (el) {
          el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
          if (!flashed) {
            flashed = true;
            this.flashElement(el);
          }
        }
        return;
      }

      const editor = view.editor;
      if (!editor) return;

      if (isTableLine) {
        const from = { line: targetLine, ch: 0 };
        editor.scrollIntoView({ from, to: from }, true);
        const el = this.findBestDomMatch(view.containerEl, payload, true);
        if (el) {
          el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
          if (!flashed) {
            flashed = true;
            const row = el.closest("tr, .ggt-row") || el;
            this.flashElement(row);
          }
        }
      } else {
        let ch = 0;
        const lineLower = rawLineText.toLowerCase();
        for (const t of payload.terms) {
          const idx = lineLower.indexOf(String(t || "").toLowerCase());
          if (idx >= 0) {
            ch = idx;
            break;
          }
        }
        const from = { line: targetLine, ch };
        const to = {
          line: targetLine,
          ch: Math.min(rawLineText.length, ch + (payload.terms[0]?.length || 0)),
        };
        editor.scrollIntoView({ from, to }, true);
        if (isFirstTick && !flashed) {
          flashed = true;
          const cm = editor.cm;
          if (cm) {
            try {
              const offset = editor.posToOffset(from);
              cm.dispatch({ selection: { anchor: offset } });
            } catch (_) {}
          }
        }
      }
    };

    for (const delay of [70, 200, 420, 680]) {
      const isFirst = delay === 70;
      timers.push(window.setTimeout(() => void runTick(isFirst), delay));
    }
  }

  /* ======================== Image Preview, Hover Zoom & Lightbox ======================== */

  resolveImageInfo(rawRef, altText, sourcePath, isWiki) {
    if (isWiki) {
      const cleaned = String(rawRef || "").replace(/\\\|/g, "|").trim();
      const parts = cleaned.split("|");
      const target = (parts[0] || "").split("#")[0].trim();
      if (!target) return { kind: "missing", label: "图片" };
      let file = this.app.metadataCache?.getFirstLinkpathDest?.(target, sourcePath || "");
      if (!(file instanceof TFile)) {
        const rel = normalizeVaultPath(sourcePath, target);
        const abs = rel ? this.app.vault.getAbstractFileByPath(rel) : null;
        if (abs instanceof TFile) file = abs;
      }
      if (file instanceof TFile) {
        if (!IMAGE_EXT_RE.test(file.path)) {
          return { kind: "embed", label: file.basename || target };
        }
        return {
          kind: "image",
          src: this.app.vault.getResourcePath(file),
          label: file.name,
          vaultPath: file.path,
          isRemote: false,
        };
      }
      if (IMAGE_EXT_RE.test(target)) {
        return { kind: "missing", label: target.split("/").pop() || target };
      }
      return { kind: "embed", label: target };
    }

    const rawUrl = String(rawRef || "").trim().replace(/^<|>$/g, "");
    const fallbackLabel = String(altText || "").trim() || rawUrl.split("/").pop() || "图片";
    if (!rawUrl) return { kind: "missing", label: fallbackLabel };

    if (/^https?:\/\//i.test(rawUrl) || SAFE_DATA_IMAGE_RE.test(rawUrl)) {
      return {
        kind: "image",
        src: rawUrl,
        label: fallbackLabel,
        vaultPath: "",
        isRemote: /^https?:\/\//i.test(rawUrl),
      };
    }

    const norm = normalizeVaultPath(sourcePath, rawUrl);
    let file = norm ? this.app.vault.getAbstractFileByPath(norm) : null;
    if (!(file instanceof TFile)) {
      let decoded = rawUrl;
      try {
        decoded = decodeURIComponent(rawUrl);
      } catch (_) {}
      file = this.app.metadataCache?.getFirstLinkpathDest?.(
        decoded.replace(/^\/+/, "").split(/[?#]/)[0],
        sourcePath || ""
      );
    }
    if (file instanceof TFile && IMAGE_EXT_RE.test(file.path)) {
      return {
        kind: "image",
        src: this.app.vault.getResourcePath(file),
        label: String(altText || "").trim() || file.name,
        vaultPath: file.path,
        isRemote: false,
      };
    }
    return { kind: "missing", label: fallbackLabel };
  }

  upgradeRenderedImages(rootEl, sourcePath) {
    if (!rootEl) return;
    const embeds = Array.from(rootEl.querySelectorAll("span.internal-embed, div.internal-embed"));
    for (const el of embeds) {
      if (!el.isConnected || el.closest(".srs-img-thumb-wrap")) continue;
      const srcAttr = el.getAttribute("src") || "";
      const altAttr = el.getAttribute("alt") || "";
      if (!srcAttr) continue;
      const info = this.resolveImageInfo(
        altAttr && !/^\d+(?:x\d+)?$/.test(altAttr) ? `${srcAttr}|${altAttr}` : srcAttr,
        "",
        sourcePath,
        true
      );
      if (info.kind === "image") {
        el.replaceWith(createImageThumbEl(info, sourcePath, Boolean(el.closest("table"))));
      } else if (info.kind === "missing" && (el.classList.contains("image-embed") || IMAGE_EXT_RE.test(srcAttr))) {
        el.replaceWith(createImageBadgeEl(`[图片未找到: ${info.label || "图片"}]`, "srs-img-missing"));
      }
    }

    const imgs = Array.from(rootEl.querySelectorAll("img"));
    for (const img of imgs) {
      if (img.classList.contains("srs-img-thumb") || img.closest(".srs-img-thumb-wrap")) continue;
      const src = img.getAttribute("src") || "";
      if (!src) continue;
      const isRemote = /^https?:\/\//i.test(src);
      const info = {
        kind: "image",
        src,
        label: img.getAttribute("alt") || "图片",
        vaultPath: "",
        isRemote,
      };
      img.replaceWith(createImageThumbEl(info, sourcePath, Boolean(img.closest("table"))));
    }
  }

  scheduleImgHoverPreview(wrap) {
    this.hideImgHoverPreview();
    this.imgHoverAnchor = wrap;
    this.imgHoverTimer = window.setTimeout(() => {
      this.imgHoverTimer = 0;
      if (!wrap.isConnected || this.imgHoverAnchor !== wrap || this.imgLightboxEl) return;
      this.showImgHoverPreview(wrap);
    }, 110);
  }

  showImgHoverPreview(wrap) {
    const src = wrap.dataset.srsImgSrc || "";
    if (!src) return;
    const label = wrap.dataset.srsImgLabel || "图片";

    const card = document.createElement("div");
    card.className = "srs-img-hover-preview";

    const img = document.createElement("img");
    img.className = "srs-img-hover-img";
    img.src = src;
    img.alt = label;
    if (/^https?:\/\//i.test(src)) img.referrerPolicy = "no-referrer";
    card.appendChild(img);

    const footer = document.createElement("div");
    footer.className = "srs-img-hover-footer";
    const cap = document.createElement("span");
    cap.className = "srs-img-hover-cap";
    cap.textContent = label;
    const hint = document.createElement("span");
    hint.className = "srs-img-hover-hint";
    hint.textContent = "点击放大";
    footer.appendChild(cap);
    footer.appendChild(hint);
    card.appendChild(footer);

    document.body.appendChild(card);
    this.imgHoverEl = card;

    const place = () => {
      if (this.imgHoverEl !== card || !wrap.isConnected) return;
      const rect = wrap.getBoundingClientRect();
      const cw = card.offsetWidth || 320;
      const ch = card.offsetHeight || 240;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const gap = 12;

      let left = rect.right + gap;
      if (left + cw > vw - 12) {
        const altLeft = rect.left - cw - gap;
        left = altLeft >= 12 ? altLeft : Math.max(12, Math.min(vw - cw - 12, rect.left));
      }
      let top = rect.top + rect.height / 2 - ch / 2;
      top = Math.max(12, Math.min(vh - ch - 12, top));
      card.style.left = `${Math.round(left)}px`;
      card.style.top = `${Math.round(top)}px`;
      card.classList.add("is-visible");
    };

    place();
    img.addEventListener("load", place, { once: true });
  }

  hideImgHoverPreview() {
    if (this.imgHoverTimer) {
      window.clearTimeout(this.imgHoverTimer);
      this.imgHoverTimer = 0;
    }
    this.imgHoverAnchor = null;
    if (this.imgHoverEl) {
      this.imgHoverEl.remove();
      this.imgHoverEl = null;
    }
  }

  openImgLightboxFromEl(wrap) {
    const scope = wrap.closest(".search-result") || wrap.closest(".search-result-file-match") || document;
    const wraps = Array.from(scope.querySelectorAll(".srs-img-thumb-wrap")).filter(
      (el) => Boolean(el.dataset.srsImgSrc)
    );
    const items = wraps.map((el) => ({
      src: el.dataset.srsImgSrc || "",
      label: el.dataset.srsImgLabel || "图片",
      notePath: el.dataset.srsImgNote || "",
      vaultPath: el.dataset.srsImgFile || "",
    }));
    const startIdx = Math.max(0, wraps.indexOf(wrap));
    if (!items.length) return;
    this.openImgLightbox(items, startIdx);
  }

  openImgLightbox(items, startIdx) {
    this.closeImgLightbox();
    this.hideImgHoverPreview();

    const state = {
      items,
      index: Math.max(0, Math.min(items.length - 1, startIdx)),
      scale: 1,
      tx: 0,
      ty: 0,
      dragging: false,
      dragX: 0,
      dragY: 0,
      baseTx: 0,
      baseTy: 0,
    };
    this.imgLightboxState = state;

    const overlay = document.createElement("div");
    overlay.className = "srs-img-lightbox";

    const stage = document.createElement("div");
    stage.className = "srs-img-lb-stage";
    const imgEl = document.createElement("img");
    imgEl.className = "srs-img-lb-img";
    imgEl.draggable = false;
    stage.appendChild(imgEl);
    overlay.appendChild(stage);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "srs-img-lb-close";
    closeBtn.textContent = "×";
    closeBtn.title = "关闭预览 (Esc)";
    closeBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.closeImgLightbox();
    });
    overlay.appendChild(closeBtn);

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "srs-img-lb-nav srs-img-lb-prev";
    prevBtn.textContent = "‹";
    prevBtn.title = "上一张 (←)";

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "srs-img-lb-nav srs-img-lb-next";
    nextBtn.textContent = "›";
    nextBtn.title = "下一张 (→)";

    if (items.length > 1) {
      overlay.appendChild(prevBtn);
      overlay.appendChild(nextBtn);
    }

    const bar = document.createElement("div");
    bar.className = "srs-img-lb-bar";
    const capEl = document.createElement("div");
    capEl.className = "srs-img-lb-cap";
    const ctrls = document.createElement("div");
    ctrls.className = "srs-img-lb-controls";

    const zoomOutBtn = document.createElement("button");
    zoomOutBtn.type = "button";
    zoomOutBtn.className = "srs-img-lb-btn";
    zoomOutBtn.textContent = "－";

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "srs-img-lb-btn";
    resetBtn.textContent = "100%";

    const zoomInBtn = document.createElement("button");
    zoomInBtn.type = "button";
    zoomInBtn.className = "srs-img-lb-btn";
    zoomInBtn.textContent = "＋";

    const openNoteBtn = document.createElement("button");
    openNoteBtn.type = "button";
    openNoteBtn.className = "srs-img-lb-btn srs-img-lb-primary";
    openNoteBtn.textContent = "打开所在笔记";

    ctrls.appendChild(zoomOutBtn);
    ctrls.appendChild(resetBtn);
    ctrls.appendChild(zoomInBtn);
    ctrls.appendChild(openNoteBtn);
    bar.appendChild(capEl);
    bar.appendChild(ctrls);
    overlay.appendChild(bar);

    const applyTransform = () => {
      imgEl.style.transform = `translate(${state.tx}px, ${state.ty}px) scale(${state.scale})`;
      resetBtn.textContent = `${Math.round(state.scale * 100)}%`;
      stage.classList.toggle("is-zoomed", state.scale > 1.02);
    };

    const resetTransform = () => {
      state.scale = 1;
      state.tx = 0;
      state.ty = 0;
      applyTransform();
    };

    const zoomBy = (factor) => {
      const next = Math.max(0.25, Math.min(5, state.scale * factor));
      state.scale = next;
      if (next <= 1.02) {
        state.tx = 0;
        state.ty = 0;
      }
      applyTransform();
    };

    const renderCurrent = () => {
      const item = state.items[state.index];
      if (!item) return;
      imgEl.src = item.src;
      imgEl.alt = item.label || "图片";
      if (/^https?:\/\//i.test(item.src)) imgEl.referrerPolicy = "no-referrer";
      else imgEl.removeAttribute("referrerpolicy");
      const counter = state.items.length > 1 ? ` (${state.index + 1}/${state.items.length})` : "";
      const noteName = item.notePath ? ` · ${item.notePath.split("/").pop().replace(/\.md$/i, "")}` : "";
      capEl.textContent = `${item.label || "图片"}${counter}${noteName}`;
      openNoteBtn.style.display = item.notePath ? "" : "none";
      resetTransform();
    };

    const step = (delta) => {
      if (state.items.length <= 1) return;
      state.index = (state.index + delta + state.items.length) % state.items.length;
      renderCurrent();
    };

    prevBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      step(-1);
    });
    nextBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      step(1);
    });
    zoomOutBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      zoomBy(0.8);
    });
    zoomInBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      zoomBy(1.25);
    });
    resetBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      resetTransform();
    });
    openNoteBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const item = state.items[state.index];
      this.closeImgLightbox();
      if (!item?.notePath) return;
      try {
        this.ensureMainWorkspaceActiveLeaf();
        const file = this.app.vault.getAbstractFileByPath(item.notePath);
        if (file instanceof TFile) {
          this.app.workspace.getLeaf(false).openFile(file, { active: true });
        } else {
          this.app.workspace.openLinkText(item.notePath, "", false);
        }
        this.app.plugins?.plugins?.["float-search"]?.modal?.close?.();
      } catch (_) {}
    });

    stage.addEventListener("click", (ev) => {
      if (ev.target === stage) this.closeImgLightbox();
    });
    stage.addEventListener(
      "wheel",
      (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        zoomBy(ev.deltaY < 0 ? 1.15 : 0.87);
      },
      { passive: false }
    );
    imgEl.addEventListener("dblclick", (ev) => {
      ev.stopPropagation();
      if (state.scale > 1.2) resetTransform();
      else {
        state.scale = 2.2;
        applyTransform();
      }
    });
    imgEl.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || state.scale <= 1.02) return;
      ev.preventDefault();
      state.dragging = true;
      state.dragX = ev.clientX;
      state.dragY = ev.clientY;
      state.baseTx = state.tx;
      state.baseTy = state.ty;
      imgEl.classList.add("is-dragging");
      stage.classList.add("is-dragging");
      try {
        imgEl.setPointerCapture(ev.pointerId);
      } catch (_) {}
    });
    imgEl.addEventListener("pointermove", (ev) => {
      if (!state.dragging) return;
      state.tx = state.baseTx + (ev.clientX - state.dragX);
      state.ty = state.baseTy + (ev.clientY - state.dragY);
      applyTransform();
    });
    const endDrag = () => {
      if (!state.dragging) return;
      state.dragging = false;
      imgEl.classList.remove("is-dragging");
      stage.classList.remove("is-dragging");
    };
    imgEl.addEventListener("pointerup", endDrag);
    imgEl.addEventListener("pointercancel", endDrag);

    const onKeyDown = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        this.closeImgLightbox();
      } else if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        step(-1);
      } else if (ev.key === "ArrowRight") {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        step(1);
      } else if (ev.key === "+" || ev.key === "=") {
        ev.preventDefault();
        ev.stopPropagation();
        zoomBy(1.2);
      } else if (ev.key === "-") {
        ev.preventDefault();
        ev.stopPropagation();
        zoomBy(0.83);
      } else if (ev.key === "0") {
        ev.preventDefault();
        ev.stopPropagation();
        resetTransform();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    this.imgLightboxCleanup = () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };

    document.body.appendChild(overlay);
    this.imgLightboxEl = overlay;
    renderCurrent();
  }

  closeImgLightbox() {
    if (this.imgLightboxCleanup) {
      this.imgLightboxCleanup();
      this.imgLightboxCleanup = null;
    }
    if (this.imgLightboxEl) {
      this.imgLightboxEl.remove();
      this.imgLightboxEl = null;
    }
    this.imgLightboxState = null;
  }
}

module.exports = SearchRenderAndScopePlugin;
