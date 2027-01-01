"use strict";

// ---------------------------------------------------------------------------
// 1. 纯算法层：解析图片与 gogoga-image 元数据，并绑定至局部正文窗口行号/位置
//    （零 Obsidian / DOM 依赖，可供 Node.js 离线校验脚本直接加载实测）
// ---------------------------------------------------------------------------

const IMG_EMBED_RE = /^(\s*)!\[\[([^\]|]+?\.(?:png|jpe?g|webp|gif|svg))(?:\|[^\]]*)?\]\]\s*$/i;
const GOGOGA_META_RE = /^\s*<!--\s*gogoga-image:\s*(\{.*\})\s*-->\s*$/;
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*$/;
const FIG_LABEL_RE = /^(图\s*\d+(?:[-—–·.]\d+)*(?:[A-Za-z]|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]+)?)\s*(.*)$/;
const EXPLICIT_FIG_REF_GLOBAL_RE = /图\s*(\d+(?:[-—–·.]\d+)+)/g;
const YAML_FENCE_RE = /^---\s*$/;
const CODE_FENCE_RE = /^(\s*)(`{3,}|~{3,})/;

const TRAILING_GEN_WORDS = [
  "治疗前后对比",
  "矫治前后对比",
  "前后对比",
  "典型病例",
  "示意图",
  "模式图",
  "结构图",
  "原理图",
  "对比图",
  "病例图",
  "实物图",
  "解剖图",
  "剖面图",
  "关系图",
  "曲线图",
  "流程图",
  "实拍",
  "图解",
  "图示",
  "照片",
  "颌面观",
  "咬合观",
  "面观",
  "侧位观",
  "俯视",
  "观",
];

const STOP_PHRASES = new Set([
  "治疗", "矫治", "病例", "临床", "患者", "结构", "原理", "方法", "过程", "前后",
  "对比", "应用", "正常", "异常", "各类", "各种", "关系", "变化", "作用", "主要",
  "常见", "示意", "模式", "图解", "特点", "分类", "步骤", "效果", "情况", "部分",
  "表现", "影响", "机制", "方式", "位置", "方向", "程度", "结果", "检查", "诊断",
  "分析", "测量", "设计", "制作", "操作", "技术", "装置", "器械", "材料", "组织",
  "以及", "及其", "或者", "不同", "相同", "之间", "进行", "通过", "利用", "采用",
  "引起", "导致", "造成", "形成", "发生", "出现", "发展", "调整", "控制", "获得",
  "保持", "增加", "减少", "改善", "纠正", "解除", "关闭", "移动", "影响", "典型",
  "治疗后", "治疗中", "治疗前", "矫治后", "矫治中", "矫治前", "正畸治疗", "正畸",
]);

function normalizeKey(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[（）()【】[\]「」『』·•—–\-_,，。；;：:、'"“”‘’]/g, "")
    .replace(/[𬌗合]/g, "𬌗");
}

function getBigrams(str) {
  const s = normalizeKey(str);
  const set = new Set();
  if (s.length < 2) {
    if (s.length === 1) set.add(s);
    return set;
  }
  for (let i = 0; i < s.length - 1; i++) {
    set.add(s.slice(i, i + 2));
  }
  return set;
}

function bigramOverlap(a, b) {
  const ba = getBigrams(a);
  const bb = getBigrams(b);
  if (ba.size === 0 || bb.size === 0) return 0;
  let hit = 0;
  for (const g of ba) {
    if (bb.has(g)) hit++;
  }
  return hit / Math.min(ba.size, bb.size);
}

function cleanFileNameToCaption(fileName) {
  const base = String(fileName || "").split("/").pop() || "";
  const noExt = base.replace(/\.(?:png|jpe?g|webp|gif|svg)$/i, "");
  // 例如 ortho8_c07_f2_01_箭头卡环示意图 -> 图7-2-1 箭头卡环示意图
  const m = noExt.match(/^[a-z0-9]+_c0*(\d+)_f0*(\d+)_0*(\d+)_(.+)$/i);
  if (m) {
    return `图${m[1]}-${m[2]}-${m[3]} ${m[4].replace(/_/g, " ")}`;
  }
  return noExt.replace(/_/g, " ").trim();
}

function extractFigLabelAndTitle(caption, fallbackIndex) {
  const raw = String(caption || "").trim();
  const m = raw.match(FIG_LABEL_RE);
  if (m) {
    const label = m[1].replace(/\s+/g, "");
    const title = m[2].replace(/^[\s:：·—–-]+/, "").trim();
    return { figLabel: label, title: title || label };
  }
  const compact = raw.replace(/\s*·\s*/g, " ").trim();
  const shortLabel = compact.length > 8 ? compact.slice(0, 7) + "…" : compact || `图${fallbackIndex}`;
  return { figLabel: shortLabel, title: compact };
}

function stripTrailingGeneric(str) {
  let s = String(str || "").trim();
  for (const suffix of TRAILING_GEN_WORDS) {
    if (s.length > suffix.length + 1 && s.endsWith(suffix)) {
      s = s.slice(0, -suffix.length).trim();
    }
  }
  return s;
}

function stripHeadingMarkup(text) {
  return String(text || "")
    .replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2")
    .replace(/<[^>]+>/g, "")
    .replace(/[`*_~]+/g, "")
    .trim();
}

function getSkipLineSet(lines) {
  const skip = new Set();
  // Frontmatter
  if (lines.length > 0 && YAML_FENCE_RE.test(lines[0])) {
    for (let i = 1; i < Math.min(lines.length, 250); i++) {
      if (YAML_FENCE_RE.test(lines[i]) || /^\.\.\.\s*$/.test(lines[i])) {
        for (let k = 0; k <= i; k++) skip.add(k);
        break;
      }
    }
  }
  // Fenced code blocks
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  for (let i = 0; i < lines.length; i++) {
    if (skip.has(i)) continue;
    const m = lines[i].match(CODE_FENCE_RE);
    if (m) {
      const marker = m[2];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
        skip.add(i);
      } else if (marker[0] === fenceChar && marker.length >= fenceLen) {
        skip.add(i);
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    if (inFence) skip.add(i);
  }
  return skip;
}

function isSubstantiveTextLine(line) {
  const t = String(line || "").trim();
  if (!t) return false;
  if (/^-{3,}$/.test(t) || /^\*{3,}$/.test(t)) return false;
  if (IMG_EMBED_RE.test(t) || GOGOGA_META_RE.test(t)) return false;
  if (/^<!--.*-->$/.test(t)) return false;
  if (/^\|[\s:|\-]+\|$/.test(t)) return false;
  // 署名行如（赵志河）
  if (/^[（(][^）)]{1,8}[）)]$/.test(t)) return false;
  // 独立斜体图注行如 *图 2-2-5 ...
  if (/^\*图\s*\d+/.test(t)) return false;
  return true;
}

function parseDocumentFigures(markdownText) {
  const lines = String(markdownText || "").split(/\r?\n/);
  const skipSet = getSkipLineSet(lines);
  const headingStack = [];
  const figures = [];
  const galleries = [];

  let i = 0;
  while (i < lines.length) {
    if (skipSet.has(i)) {
      i++;
      continue;
    }

    const hm = lines[i].match(HEADING_RE);
    if (hm) {
      const level = hm[1].length;
      const hText = stripHeadingMarkup(hm[2]);
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop();
      }
      headingStack.push({ level, text: hText, line: i + 1 });
      i++;
      continue;
    }

    const im = lines[i].match(IMG_EMBED_RE);
    if (im) {
      const blockStart = i;
      const imgItems = [];
      while (i < lines.length && !skipSet.has(i)) {
        const m = lines[i].match(IMG_EMBED_RE);
        if (!m) break;
        imgItems.push({ fileName: m[2].trim(), line: i + 1 });
        i++;
      }
      let meta = null;
      let blockEnd = i - 1;
      if (i < lines.length && !skipSet.has(i)) {
        const gm = lines[i].match(GOGOGA_META_RE);
        if (gm) {
          try {
            meta = JSON.parse(gm[1]);
            blockEnd = i;
            i++;
          } catch (_) {
            // 忽略无效 JSON
          }
        }
      }

      const headingPath = headingStack.map((h) => h.text);
      const headingLine = headingStack.length > 0 ? headingStack[headingStack.length - 1].line : 1;
      const capsArr = Array.isArray(meta?.caps) ? meta.caps : null;
      const singleCap = typeof meta?.cap === "string" ? meta.cap : null;

      const galleryIndex = galleries.length;
      const gallery = {
        index: galleryIndex,
        blockStartLine: blockStart + 1,
        blockEndLine: blockEnd + 1,
        headingLine,
        headingPath,
        figureIndices: [],
      };

      imgItems.forEach((item, idx) => {
        let caption = "";
        if (capsArr && typeof capsArr[idx] === "string" && capsArr[idx].trim()) {
          caption = capsArr[idx].trim();
        } else if (singleCap && imgItems.length === 1) {
          caption = singleCap.trim();
        } else {
          caption = cleanFileNameToCaption(item.fileName);
        }
        const { figLabel, title } = extractFigLabelAndTitle(caption, figures.length + 1);
        const figIdx = figures.length;
        figures.push({
          index: figIdx,
          galleryIndex,
          fileName: item.fileName,
          caption,
          figLabel,
          title,
          imageLine: item.line,
          blockStartLine: blockStart + 1,
          blockEndLine: blockEnd + 1,
          headingLine,
          headingPath: headingPath.slice(),
          headingKey: headingPath.join(" › ") || "正文",
          windowStartLine: headingLine,
          windowEndLine: Math.max(headingLine, blockStart),
          anchors: [],
          primaryLine: headingLine,
          matchTier: 0,
        });
        gallery.figureIndices.push(figIdx);
      });

      galleries.push(gallery);
      continue;
    }

    i++;
  }

  // 计算每个 gallery 的局部正文窗口 [windowStartLine, windowEndLine]（1-based 闭区间）
  for (let g = 0; g < galleries.length; g++) {
    const gal = galleries[g];
    let prevEnd = 0;
    if (g > 0 && galleries[g - 1].headingLine === gal.headingLine) {
      prevEnd = galleries[g - 1].blockEndLine;
    }
    let wStart = Math.max(gal.headingLine, prevEnd + 1);
    let wEnd = gal.blockStartLine - 1;

    // 统计窗口内非标题实质正文行
    let substantiveCount = 0;
    for (let ln = wStart; ln <= wEnd; ln++) {
      const text = lines[ln - 1] || "";
      if (!HEADING_RE.test(text) && isSubstantiveTextLine(text) && !skipSet.has(ln - 1)) {
        substantiveCount++;
      }
    }

    // 若图片紧贴标题下、上方无实质正文，向下看紧邻的图解 Callout / 说明段落（到下一个标题或图片块为止）
    if (substantiveCount === 0) {
      const nextGalStart = g + 1 < galleries.length ? galleries[g + 1].blockStartLine - 1 : lines.length;
      let extEnd = gal.blockEndLine;
      for (let ln = gal.blockEndLine + 1; ln <= Math.min(nextGalStart, gal.blockEndLine + 18); ln++) {
        const text = lines[ln - 1] || "";
        if (HEADING_RE.test(text) || IMG_EMBED_RE.test(text) || GOGOGA_META_RE.test(text)) break;
        if (isSubstantiveTextLine(text)) extEnd = ln;
      }
      if (extEnd > gal.blockEndLine) {
        wStart = gal.blockEndLine + 1;
        wEnd = extEnd;
      } else {
        wStart = gal.headingLine;
        wEnd = gal.headingLine;
      }
    }

    for (const fIdx of gal.figureIndices) {
      figures[fIdx].windowStartLine = wStart;
      figures[fIdx].windowEndLine = Math.max(wStart, wEnd);
    }
  }

  return { lines, skipSet, figures, galleries };
}

function extractRawTitleParts(title) {
  const cleaned = stripTrailingGeneric(title);
  return cleaned
    .split(/(?:与|和|及|或|、|·|——|—|\/|（|）|\(|\)|，|,|；|;|\s+vs\.?\s+|加(?=.{2,}))/i)
    .map((p) => stripTrailingGeneric(p.trim()))
    .filter(Boolean);
}

function extractTitlePhrases(title) {
  const cleaned = stripTrailingGeneric(title);
  const rawParts = extractRawTitleParts(title);

  const candidates = [];
  const seen = new Set();

  const add = (p, weight, partIndex = -1) => {
    const t = p.trim();
    if (!t || seen.has(t)) return;
    if (STOP_PHRASES.has(t)) return;
    const isAscii = /^[A-Za-z0-9\-\s.]+$/.test(t);
    if (isAscii ? t.replace(/\s+/g, "").length < 3 : t.length < 2) return;
    // 排除纯数字或单字母加"度"
    if (/^\d+(?:\.\d+)?(?:度|mm|cm|°|%)?$/i.test(t)) return;
    seen.add(t);
    candidates.push({ phrase: t, weight, partIndex });
  };

  // 提取英文专名/缩写（如 Haas / Hyrax / Herbst / PNAM / CBCT / Spee / Hawley）
  const enTokens = cleaned.match(/[A-Za-z][A-Za-z0-9\-]{2,}/g) || [];
  for (const tok of enTokens) {
    if (!/^(?:angle|type|class|and|the|for)$/i.test(tok)) {
      add(tok, 0.85, -1);
    }
  }

  // 提取“XX曲 / XX簧 / XX弓 / XX钉 / XX板”核心器械短语
  const toolMatches = cleaned.match(/[A-Za-z\u4e00-\u9fa5]{1,3}(?:形曲|曲簧|唇弓|舌弓|辅弓|扩弓簧|推簧|卡环|导板|支抗)/g) || [];
  for (const tm of toolMatches) {
    add(tm, 0.82, -1);
  }

  if (rawParts.length === 1) {
    add(cleaned, 1.0, 0);
  }
  rawParts.forEach((part, pIdx) => {
    add(part, rawParts.length > 1 ? 0.95 : 0.9, pIdx);
    // 剥离“牙的 / 牙齿的 / 牙弓的 / 正常𬌗(的)”等修饰前缀（如 牙的冠角 -> 冠角、正常𬌗磨牙 -> 磨牙）
    const noPossessive = part.replace(/^(?:牙的|牙齿的|牙弓的|正常𬌗的?|正常合的?)/, "").trim();
    if (noPossessive !== part && noPossessive.length >= 2) {
      add(noPossessive, /^牙(?:齿|弓)?的/.test(part) ? 0.78 : 0.74, pIdx);
    }
    // 若较长短语包含英文名+中文或"上颌XX"，再补一个去前缀变体
    const noPrefix = noPossessive.replace(/^(?:各类|各种|上颌|下颌|双侧|单侧|前牙|后牙|传统|标准|改良|正常|异常|严重|轻度|重度|成年人|儿童|乳牙|恒牙|利用|戴用|患者)/, "").trim();
    if (noPrefix !== noPossessive && noPrefix.length >= 2) {
      add(noPrefix, 0.72, pIdx);
    }
    const noSuffix = noPossessive.replace(/(?:矫治器|保持器|扩弓器|牵引器|固定器|装置|技术|方法|现象|习惯|关系|症状|异常|综合征|畸形|曲|簧|弓|钉|板|垫|带环|托槽|颊管|卡环)$/i, (m) => {
      return noPossessive.length - m.length >= 2 ? "" : m;
    }).trim();
    if (noSuffix !== noPossessive && noSuffix.length >= 2 && !STOP_PHRASES.has(noSuffix)) {
      add(noSuffix, 0.6, pIdx);
    }
  });

  // 若整体长度适中，优先匹配更具体的长短语
  candidates.sort((a, b) => b.weight - a.weight || b.phrase.length - a.phrase.length);
  return candidates;
}

function getLineIndentLevel(lineText) {
  const m = String(lineText || "").match(/^([ \t]*)/);
  if (!m || !m[1]) return 0;
  let tabs = 0;
  let spaces = 0;
  for (const ch of m[1]) {
    if (ch === "\t") tabs++;
    else spaces++;
  }
  return tabs + Math.floor(spaces / 4);
}

function extractLineLead(lineText) {
  // 匹配列表/编号/Callout 条目首部导语（支持前置 ** / * / 空白）
  const m = lineText.match(/^(\s*(?:>\s*)?(?:\t*[-*+]\s*|\d+[.．、]\s*)?(?:[*_]{1,2})?(?:（[一二三四五六七八九十\d]+）\s*|\([一二三四五六七八九十\d]+\)\s*|[①②③④⑤⑥⑦⑧⑨⑩]\s*|[a-zA-Z][.．、]\s*)?(?:[*_]{1,2})?)/);
  const prefixLen = m ? m[1].length : 0;
  const rest = lineText.slice(prefixLen);
  if (!rest.trim()) return null;

  // 仅以冒号或冒号前括号作为结构性导语，不再把普通逗号从句误判为导语
  let endRel = -1;
  const colonIdx = rest.search(/[：:]/);
  const parenIdx = rest.search(/[（(]/);
  const hasColonLead = colonIdx > 0 && colonIdx <= 32;
  if (hasColonLead && parenIdx >= 2 && parenIdx < colonIdx && parenIdx <= 26) {
    endRel = parenIdx;
  } else if (hasColonLead) {
    endRel = colonIdx;
  } else if (parenIdx >= 2 && parenIdx <= 26) {
    endRel = parenIdx;
  }
  if (endRel < 2) return null;

  const rawLead = rest
    .slice(0, endRel)
    .replace(/<[^>]+>/g, "")
    .replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2")
    .replace(/[*_`]+/g, "")
    .replace(/[（(][^）)]*[）)]/g, "")
    .trim();
  const coreLead = rawLead
    .replace(/^(?:又称|称为|即|如|例如|常用|常见|包括|使用|采用|利用|戴用)/, "")
    .replace(/(?:矫治器|保持器|扩弓器|装置|法|术|期)$/, (s) => (rawLead.length - s.length >= 2 ? "" : s))
    .trim();

  if (!rawLead || STOP_PHRASES.has(rawLead)) return null;
  const isAscii = /^[A-Za-z0-9\-\s.]+$/.test(rawLead);
  if (isAscii ? rawLead.replace(/\s+/g, "").length < 3 : rawLead.length < 2) return null;

  // 计算 rawLead 在原行中的真实起止列
  const rawPos = lineText.indexOf(rawLead, prefixLen);
  if (rawPos === -1) return null;
  return {
    rawLead,
    coreLead: coreLead.length >= 2 ? coreLead : rawLead,
    chStart: rawPos,
    chEnd: rawPos + rawLead.length,
    isColonLead: hasColonLead,
    colonEnd: hasColonLead ? prefixLen + colonIdx : rawPos + rawLead.length,
  };
}

const FLEX_REGEX_CACHE = new Map();
const FLEX_REGEX_CACHE_MAX = 2000;

function computeLineHash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function buildLineHashes(text) {
  const lines = String(text || "").split(/\r?\n/);
  const hashes = new Uint32Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    hashes[i] = computeLineHash(lines[i]);
  }
  return { lines, hashes };
}

function buildFlexibleRegex(phrase, flags = "i") {
  const key = flags + "\u0000" + phrase;
  let re = FLEX_REGEX_CACHE.get(key);
  if (re) {
    re.lastIndex = 0;
    return re;
  }
  const escaped = phrase
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s+/g, "\\s*")
    .replace(/[𬌗合]/g, "[𬌗合]");
  // 允许中英文/数字/罗马数字之间出现可选空白
  const flex = escaped.replace(/([\u4e00-\u9fa5\u2c317])([A-Za-z0-9ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ])/g, "$1\\s*$2")
    .replace(/([A-Za-z0-9ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ])([\u4e00-\u9fa5\u2c317])/g, "$1\\s*$2");
  re = new RegExp(flex, flags);
  if (FLEX_REGEX_CACHE.size >= FLEX_REGEX_CACHE_MAX) FLEX_REGEX_CACHE.clear();
  FLEX_REGEX_CACHE.set(key, re);
  return re;
}

function isValidMatchAt(lineText, phrase, idx, matchLen) {
  // 避免命中在 HTML 标签、wikilink 目标文件名或 Markdown 链接内部
  const before = lineText.slice(0, idx);
  const openBracket = before.lastIndexOf("[[");
  const closeBracket = before.lastIndexOf("]]");
  if (openBracket > closeBracket) return false;
  const openTag = before.lastIndexOf("<");
  const closeTag = before.lastIndexOf(">");
  if (openTag > closeTag) return false;

  // 英文单词边界保护（避免 "arc" 命中 "arch"）
  if (/^[A-Za-z0-9]+$/.test(phrase)) {
    const prev = idx > 0 ? lineText[idx - 1] : " ";
    const next = idx + matchLen < lineText.length ? lineText[idx + matchLen] : " ";
    if (/[A-Za-z0-9]/.test(prev) || /[A-Za-z0-9]/.test(next)) return false;
  }
  return true;
}

function safeFindPhraseInLine(lineText, phrase) {
  if (!lineText || !phrase) return null;
  const re = buildFlexibleRegex(phrase, "gi");
  let m;
  while ((m = re.exec(lineText)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    if (isValidMatchAt(lineText, phrase, m.index, m[0].length)) {
      return { start: m.index, end: m.index + m[0].length, matchedText: m[0] };
    }
  }
  return null;
}

function safeCountPhraseInLine(lineText, phrase, maxCount = 4, precompiledRe = null) {
  if (!lineText || !phrase) return null;
  const re = precompiledRe || buildFlexibleRegex(phrase, "gi");
  re.lastIndex = 0;
  let first = null;
  let count = 0;
  let m;
  while ((m = re.exec(lineText)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    if (!isValidMatchAt(lineText, phrase, m.index, m[0].length)) continue;
    if (!first) {
      first = { start: m.index, end: m.index + m[0].length, matchedText: m[0] };
    }
    count++;
    if (count >= maxCount) break;
  }
  return first ? { first, count } : null;
}

function bindFiguresToLines(markdownText, parsed) {
  const { lines, skipSet, figures } = parsed || parseDocumentFigures(markdownText);
  const lineToAnchors = new Map();

  const registerAnchor = (fig, anchor) => {
    fig.anchors.push(anchor);
    if (!lineToAnchors.has(anchor.line)) {
      lineToAnchors.set(anchor.line, []);
    }
    lineToAnchors.get(anchor.line).push({
      figIndex: fig.index,
      figLabel: fig.figLabel,
      caption: fig.caption,
      line: anchor.line,
      chStart: anchor.chStart,
      chEnd: anchor.chEnd,
      matchedText: anchor.matchedText,
      isHeading: Boolean(anchor.isHeading),
      isFallback: Boolean(anchor.isFallback),
      tier: anchor.tier,
    });
  };

  for (const fig of figures) {
    const wStart = fig.windowStartLine;
    const wEnd = fig.windowEndLine;
    const candidateLines = [];
    for (let ln = wStart; ln <= wEnd; ln++) {
      const idx = ln - 1;
      if (idx < 0 || idx >= lines.length || skipSet.has(idx)) continue;
      const text = lines[idx];
      if (!isSubstantiveTextLine(text)) continue;
      const isHeading = HEADING_RE.test(text);
      const isTableSep = /^\|[\s:|\-]+\|$/.test(text.trim());
      if (isTableSep) continue;
      candidateLines.push({ line: ln, text, isHeading });
    }

    // Priority 1: 正文显式图号匹配（如 “图7-2-1”）
    const figNumMatch = fig.figLabel.match(/^图(\d+(?:[-—–·.]\d+)+)/);
    if (figNumMatch) {
      const numKey = figNumMatch[1].replace(/[—–·.]/g, "-");
      for (const cl of candidateLines) {
        let m;
        EXPLICIT_FIG_REF_GLOBAL_RE.lastIndex = 0;
        while ((m = EXPLICIT_FIG_REF_GLOBAL_RE.exec(cl.text)) !== null) {
          const hitKey = m[1].replace(/[—–·.]/g, "-");
          if (hitKey === numKey) {
            registerAnchor(fig, {
              line: cl.line,
              chStart: m.index,
              chEnd: m.index + m[0].length,
              matchedText: m[0],
              isHeading: cl.isHeading,
              isFallback: false,
              tier: 1,
            });
            fig.matchTier = 1;
          }
        }
      }
      if (fig.anchors.length > 0) {
        fig.primaryLine = fig.anchors[0].line;
        continue;
      }
    }

    // Priority 2: 排版无关的整行多概念语义覆盖 + 语境 bigram 评分（预编译正则）
    const titlePhrases = extractTitlePhrases(fig.title).map((tp) => ({
      phrase: tp.phrase,
      weight: tp.weight,
      partIndex: tp.partIndex,
      re: buildFlexibleRegex(tp.phrase, "gi"),
    }));
    const rawParts = extractRawTitleParts(fig.title);
    const cleanTitle = stripTrailingGeneric(fig.title);
    const bodyLines = candidateLines.filter((cl) => !cl.isHeading);
    const searchPool = bodyLines.length > 0 ? bodyLines : candidateLines;

    const lineCandidates = [];
    for (const cl of searchPool) {
      const matchedOnLine = [];
      for (const tp of titlePhrases) {
        const res = safeCountPhraseInLine(cl.text, tp.phrase, 4, tp.re);
        if (!res) continue;
        // 避免同义子串或同位置重叠短语重复计分
        const dup = matchedOnLine.some(
          (m) =>
            Math.max(m.first.start, res.first.start) < Math.min(m.first.end, res.first.end) ||
            m.phrase.includes(tp.phrase) ||
            tp.phrase.includes(m.phrase)
        );
        if (dup) continue;
        matchedOnLine.push({
          phrase: tp.phrase,
          weight: tp.weight,
          partIndex: tp.partIndex,
          first: res.first,
          count: res.count,
          baseScore: tp.weight * 10 + Math.min(tp.phrase.length, 10) * 0.45,
        });
      }
      if (matchedOnLine.length === 0) continue;

      matchedOnLine.sort((a, b) => b.baseScore - a.baseScore || a.first.start - b.first.start);
      const bestMatch = matchedOnLine[0];
      const distinctCount = matchedOnLine.length;
      const multiTermBonus = (distinctCount - 1) * 4.8;
      const contextOverlap = bigramOverlap(cleanTitle, cl.text) * 6.0;
      const leadObj = extractLineLead(cl.text);
      const inColonLead =
        Boolean(leadObj && leadObj.isColonLead) &&
        matchedOnLine.some(
          (m) =>
            (m.first.start >= leadObj.chStart && m.first.start < leadObj.chEnd) ||
            m.first.start < leadObj.colonEnd
        );
      const leadBonus = inColonLead ? 2.5 : 0;
      const totalOcc = matchedOnLine.reduce((sum, m) => sum + m.count, 0);
      const freqBonus = Math.min(Math.max(0, totalOcc - 1), 3) * 0.8;
      const headingPenalty = cl.isHeading ? -2.0 : 0;
      const tablePenalty = /^\s*\|/.test(cl.text) ? -2.5 : 0;
      const indentPenalty = -getLineIndentLevel(cl.text) * 0.45;
      const score =
        bestMatch.baseScore +
        multiTermBonus +
        contextOverlap +
        leadBonus +
        freqBonus +
        headingPenalty +
        tablePenalty +
        indentPenalty;

      lineCandidates.push({
        line: cl.line,
        chStart: bestMatch.first.start,
        chEnd: bestMatch.first.end,
        matchedText: bestMatch.first.matchedText,
        isHeading: cl.isHeading,
        score,
        matchedParts: new Set(matchedOnLine.filter((m) => m.partIndex >= 0).map((m) => m.partIndex)),
        matchedOnLine,
      });
    }

    const hits = [];
    if (lineCandidates.length > 0) {
      lineCandidates.sort((a, b) => b.score - a.score || a.line - b.line);
      const primary = lineCandidates[0];
      hits.push(primary);
      // 仅当多主题复合图（A与B/A、B）且另一独立高权重主题未在主行出现时，追加第 2 个锚点
      if (rawParts.length >= 2) {
        const secondary = lineCandidates.find(
          (c) =>
            c.line !== primary.line &&
            c.score >= 8.5 &&
            c.matchedOnLine.some(
              (m) => m.partIndex >= 0 && m.weight >= 0.9 && !primary.matchedParts.has(m.partIndex)
            )
        );
        if (secondary) hits.push(secondary);
      }
    }

    // Priority 3: 反向列表导语匹配（例如正文 “1. 环圈簧：” 命中 “图7-2-7 矫治器部件上焊环圈簧示意图”）
    if (hits.length === 0) {
      let bestLead = null;
      const cleanTitleNorm = normalizeKey(stripTrailingGeneric(fig.title));
      for (const cl of bodyLines) {
        const lead = extractLineLead(cl.text);
        if (!lead) continue;
        const normLead = normalizeKey(lead.coreLead);
        if (!normLead || STOP_PHRASES.has(lead.coreLead)) continue;
        let score = 0;
        if (cleanTitleNorm.includes(normLead)) {
          score = 10 + normLead.length * 0.8 + (lead.isColonLead ? 2 : 0);
        } else {
          const ov = bigramOverlap(lead.coreLead, fig.title);
          if (ov >= 0.5) {
            score = ov * 10 + (lead.isColonLead ? 1.5 : 0);
          }
        }
        if (score > 0 && (!bestLead || score > bestLead.score)) {
          bestLead = {
            line: cl.line,
            chStart: lead.chStart,
            chEnd: lead.chEnd,
            matchedText: lead.rawLead,
            isHeading: false,
            score,
          };
        }
      }
      if (bestLead) {
        registerAnchor(fig, {
          line: bestLead.line,
          chStart: bestLead.chStart,
          chEnd: bestLead.chEnd,
          matchedText: bestLead.matchedText,
          isHeading: false,
          isFallback: false,
          tier: 3,
        });
        fig.matchTier = 3;
        fig.primaryLine = bestLead.line;
        continue;
      }
    }

    // 若局部窗口内未命中，向上回看最多 45 行（仅用英文专名或 >=3 字非泛词）以精准找回如 Haas / Hyrax 跨小节定义行
    if (hits.length === 0) {
      const lookbackStart = Math.max(1, wStart - 45);
      const lookbackPhrases = titlePhrases.filter(
        (tp) => (/^[A-Za-z]/.test(tp.phrase) && tp.phrase.length >= 3) || tp.phrase.length >= 3
      );
      for (const tp of lookbackPhrases) {
        let best = null;
        for (let ln = wStart - 1; ln >= lookbackStart; ln--) {
          const text = lines[ln - 1] || "";
          if (skipSet.has(ln - 1) || !isSubstantiveTextLine(text) || HEADING_RE.test(text)) continue;
          const hitPos = safeFindPhraseInLine(text, tp.phrase);
          if (!hitPos) continue;
          best = {
            line: ln,
            chStart: hitPos.start,
            chEnd: hitPos.end,
            matchedText: hitPos.matchedText,
            isHeading: false,
            score: tp.weight * 8,
            phrase: tp.phrase,
          };
          break;
        }
        if (best) {
          hits.push(best);
          break;
        }
      }
    }

    if (hits.length > 0) {
      hits.sort((a, b) => b.score - a.score);
      // 最多绑定 2 个不同位置，防止复合图以外的图刷屏
      const keep = hits.slice(0, 2);
      for (const h of keep) {
        registerAnchor(fig, {
          line: h.line,
          chStart: h.chStart,
          chEnd: h.chEnd,
          matchedText: h.matchedText,
          isHeading: h.isHeading,
          isFallback: false,
          tier: 2,
        });
      }
      fig.matchTier = 2;
      fig.primaryLine = keep[0].line;
      continue;
    }

    // Priority 3.5: 复合词前缀剥离（如 丝圈式阻萌器 -> 阻萌器）与同句多实词共现（如 阻生牙牵引 -> 阻生 + 牵引）
    {
      const compoundTitle = stripTrailingGeneric(fig.title);
      const COMPOUND_GENERIC = new Set([
        ...STOP_PHRASES,
        "上颌", "下颌", "前牙", "后牙", "双侧", "单侧", "早期", "晚期", "乳牙", "恒牙",
        "矫治器", "保持器", "扩弓器", "牵引器", "固定器", "不良习惯", "习惯", "口腔",
      ]);
      const shiTerms = [];
      const mShi = compoundTitle.match(/^[\u4e00-\u9fa5]{1,3}[式型](.{2,})$/);
      if (mShi) {
        const core = mShi[1].trim();
        if (core.length >= 2 && !COMPOUND_GENERIC.has(core)) shiTerms.push(core);
      }
      const subParts = Array.from(
        new Set(
          compoundTitle
            .split(/(?:的|之|牙|齿|式|型|于|到|使|向|破除|移动|关闭|扩大|患者|口腔|正畸|不良习惯)/)
            .map((x) => x.trim())
            .filter((x) => {
              if (!x || COMPOUND_GENERIC.has(x)) return false;
              const isAscii = /^[A-Za-z0-9\-\s.]+$/.test(x);
              return isAscii ? x.replace(/\s+/g, "").length >= 3 : x.length >= 2;
            })
        )
      );
      if (shiTerms.length > 0 || subParts.length >= 2) {
        let bestComp = null;
        for (const cl of bodyLines) {
          let score = 0;
          let anchorPos = null;
          let matchedShi = null;
          for (const st of shiTerms) {
            const pos = safeFindPhraseInLine(cl.text, st);
            if (pos) {
              score += 12 + Math.min(st.length, 8) * 0.6;
              if (!anchorPos) anchorPos = pos;
              matchedShi = st;
              break;
            }
          }
          const matchedParts = [];
          for (const sp of subParts) {
            const pos = safeFindPhraseInLine(cl.text, sp);
            if (!pos) continue;
            const overlaps = matchedParts.some(
              (mp) => Math.max(mp.start, pos.start) < Math.min(mp.end, pos.end)
            );
            if (overlaps) continue;
            matchedParts.push({ phrase: sp, start: pos.start, end: pos.end, matchedText: pos.matchedText });
          }
          if (matchedParts.length >= 2) {
            score += matchedParts.length * 6;
            if (!anchorPos) {
              matchedParts.sort((a, b) => a.start - b.start);
              anchorPos = matchedParts[0];
            }
          }
          if (!matchedShi && matchedParts.length < 2) continue;
          if (/^\s*\|/.test(cl.text)) score -= 2.5;
          score += bigramOverlap(compoundTitle, cl.text) * 4.0;
          if (!bestComp || score > bestComp.score) {
            bestComp = {
              line: cl.line,
              chStart: anchorPos.start,
              chEnd: anchorPos.end,
              matchedText: anchorPos.matchedText,
              score,
            };
          }
        }
        if (bestComp) {
          registerAnchor(fig, {
            line: bestComp.line,
            chStart: bestComp.chStart,
            chEnd: bestComp.chEnd,
            matchedText: bestComp.matchedText,
            isHeading: false,
            isFallback: false,
            tier: 3,
          });
          fig.matchTier = 3;
          fig.primaryLine = bestComp.line;
          continue;
        }
      }
    }

    // Priority 4: 小节兜底（局部窗口内 bigram 重合度最高行，否则挂标题行）
    let bestFallback = null;
    for (const cl of bodyLines) {
      const ov = bigramOverlap(fig.title, cl.text);
      if (ov >= 0.25 && (!bestFallback || ov > bestFallback.ov)) {
        bestFallback = { line: cl.line, text: cl.text, ov, isHeading: false };
      }
    }

    if (bestFallback) {
      const lead = extractLineLead(bestFallback.text);
      const chEnd = lead ? lead.chEnd : Math.min(bestFallback.text.length, 16);
      const chStart = lead ? lead.chStart : 0;
      registerAnchor(fig, {
        line: bestFallback.line,
        chStart,
        chEnd,
        matchedText: bestFallback.text.slice(chStart, chEnd).trim(),
        isHeading: false,
        isFallback: true,
        tier: 4,
      });
      fig.matchTier = 4;
      fig.primaryLine = bestFallback.line;
    } else {
      const hText = lines[fig.headingLine - 1] || "";
      registerAnchor(fig, {
        line: fig.headingLine,
        chStart: hText.length,
        chEnd: hText.length,
        matchedText: stripHeadingMarkup(hText.replace(/^#{1,6}\s+/, "")),
        isHeading: true,
        isFallback: true,
        tier: 4,
      });
      fig.matchTier = 4;
      fig.primaryLine = fig.headingLine;
    }
  }

  // 对每一行的 anchors 按列位置排序
  for (const [, arr] of lineToAnchors.entries()) {
    arr.sort((a, b) => a.chEnd - b.chEnd || a.figIndex - b.figIndex);
  }

  return { figures, galleries: parsed ? parsed.galleries : [], lineToAnchors };
}

function buildDocFigureIndex(markdownText) {
  const parsed = parseDocumentFigures(markdownText);
  return bindFiguresToLines(markdownText, parsed);
}

// ---------------------------------------------------------------------------
// 2. Obsidian 插件层（仅在 Obsidian 运行时加载，避免影响 Node 离线校验）
// ---------------------------------------------------------------------------

if (typeof window !== "undefined" && typeof require === "function") {
  const {
    Plugin,
    ItemView,
    MarkdownView,
    PluginSettingTab,
    Setting,
    Notice,
    Menu,
    Platform,
    setIcon,
  } = require("obsidian");
  const { ViewPlugin, Decoration, WidgetType } = require("@codemirror/view");
  const { RangeSetBuilder, StateEffect } = require("@codemirror/state");

  const VIEW_TYPE_FIGURE_SIDECAR = "figure-sidecar-view";
  const fscForceRebuildEffect = StateEffect.define();

  const DEFAULT_SETTINGS = {
    enableInlineBadges: true,
    badgePosition: "gutter", // "gutter" | "line-end" | "heading" | "inline"
    markFakelinkWithImages: true,
    showFallbackBadges: false,
    badgeClickAction: "float", // "float" | "sidecar" | "hover" | "lightbox"
    hoverPreviewOnBadge: true,
    followScroll: true,
    currentSectionOnly: false,
    hideInlineImagesWhenOpen: false,
    floatWidth: 480,
    floatHeight: 380,
  };

  const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg)$/i;
  const FSC_ICON_SINGLE_SVG =
    '<svg viewBox="0 0 14 14" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="1.5" y="2.2" width="11" height="9.6" rx="1.6"/>' +
    '<circle cx="4.8" cy="5.4" r="1"/>' +
    '<path d="M2.2 10.2l2.9-2.8 2.1 2 1.6-1.5 2.9 2.4"/>' +
    "</svg>";
  const FSC_ICON_MULTI_SVG =
    '<svg viewBox="0 0 15 15" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M4.2 1.8h7.9a1.4 1.4 0 0 1 1.4 1.4v6.7"/>' +
    '<rect x="1.4" y="4.1" width="9.8" height="8.8" rx="1.5"/>' +
    '<circle cx="4.3" cy="7" r="0.85"/>' +
    '<path d="M2 11.4l2.4-2.3 1.8 1.7 1.4-1.3 2.8 2.2"/>' +
    "</svg>";

  function getHoverEditorPlugin(app) {
    return (
      app?.plugins?.getPlugin?.("obsidian-hover-editor") ||
      app?.plugins?.plugins?.["obsidian-hover-editor"] ||
      null
    );
  }

  function groupAnchorsByPosition(anchors) {
    const groups = [];
    for (const a of anchors) {
      const last = groups[groups.length - 1];
      if (last && last.chEnd === a.chEnd) {
        if (!last.items.some((x) => x.figIndex === a.figIndex)) {
          last.items.push(a);
        }
      } else {
        groups.push({ chEnd: a.chEnd, items: [a] });
      }
    }
    return groups;
  }

  // ---------- CM6 行内虚拟图徽章 Widget ----------
  class FigureBadgeWidget extends WidgetType {
    constructor(plugin, filePath, items, isActive) {
      super();
      this.plugin = plugin;
      this.filePath = filePath;
      this.items = items;
      this.isActive = isActive;
      this._key = items.map((x) => x.figIndex).join(",") + ":" + (isActive ? "1" : "0");
    }

    eq(other) {
      return other instanceof FigureBadgeWidget && other._key === this._key && other.filePath === this.filePath;
    }

    toDOM() {
      return this.plugin.createBadgeElement(this.filePath, this.items, this.isActive);
    }

    ignoreEvent() {
      return true;
    }
  }

  // ---------- CM6 行尾 / 页边边注 / 小节标题尾聚合徽章组 Widget ----------
  class FigureBadgeGroupWidget extends WidgetType {
    constructor(plugin, filePath, items, isHeadingBar = false, isGutterMode = false) {
      super();
      this.plugin = plugin;
      this.filePath = filePath;
      this.items = items;
      this.isHeadingBar = Boolean(isHeadingBar);
      this.isGutterMode = Boolean(isGutterMode);
      this._key =
        items.map((x) => `${x.figIndex}:${x.isFallback ? "f" : "p"}`).join(",") +
        (this.isGutterMode ? ":G" : this.isHeadingBar ? ":H" : ":L");
    }

    eq(other) {
      return (
        other instanceof FigureBadgeGroupWidget &&
        other._key === this._key &&
        other.filePath === this.filePath
      );
    }

    toDOM() {
      if (this.isGutterMode) {
        return this.plugin.createGutterAnchorElement(this.filePath, this.items, this.isHeadingBar);
      }
      return this.plugin.createBadgeGroupElement(this.filePath, this.items, this.isHeadingBar);
    }

    ignoreEvent() {
      return true;
    }
  }

  // ---------- Hover Editor 风格常驻可拖/可缩放悬浮图窗 ----------
  class FigureFloatWindow {
    constructor(plugin, figures, startIndex, sourcePath, options = {}) {
      this.plugin = plugin;
      this.figures = figures;
      this.index = Math.max(0, Math.min(startIndex, figures.length - 1));
      this.sourcePath = sourcePath;
      this.relatedItems = Array.isArray(options.relatedItems) && options.relatedItems.length > 1
        ? options.relatedItems.slice()
        : null;
      this.winKey = this.computeKey(this.index);
      this.rolledUp = false;
      this.scale = 1;
      this.tx = 0;
      this.ty = 0;
      this.panDragging = false;
      this.left = 0;
      this.top = 0;
      this.width = 480;
      this.height = 380;
      this.mount(options.initialPos);
    }

    computeKey(idx) {
      const fig = this.figures[idx];
      return `${this.sourcePath || ""}::${fig ? fig.fileName : idx}`;
    }

    mount(initialPos) {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const maxW = Math.floor(vw * 0.96);
      const maxH = Math.floor(vh * 0.92);
      const defW = Math.max(280, Math.min(maxW, Number(this.plugin.settings.floatWidth) || 480));
      const defH = Math.max(220, Math.min(maxH, Number(this.plugin.settings.floatHeight) || 380));
      this.width = Math.min(defW, vw - 24);
      this.height = Math.min(defH, vh - 40);

      if (initialPos && typeof initialPos.left === "number" && typeof initialPos.top === "number") {
        this.left = initialPos.left;
        this.top = initialPos.top;
      } else {
        this.left = Math.max(16, vw - this.width - 32);
        this.top = Math.max(48, 84);
      }
      this.clampPosition();

      this.el = document.body.createDiv({ cls: "fsc-float-win" });
      this.applyBox();
      this.bringToFront();

      this.el.addEventListener("pointerdown", () => this.bringToFront(), { passive: true });

      // 标题栏（拖动移动 + 控制按钮）
      this.headerEl = this.el.createDiv({ cls: "fsc-float-header" });
      this.titleEl = this.headerEl.createDiv({ cls: "fsc-float-title" });
      const btns = this.headerEl.createDiv({ cls: "fsc-float-btns" });

      this.prevBtn = btns.createEl("button", { cls: "fsc-fb-btn", text: "‹", attr: { title: "上一张图" } });
      this.nextBtn = btns.createEl("button", { cls: "fsc-fb-btn", text: "›", attr: { title: "下一张图" } });
      this.rollBtn = btns.createEl("button", { cls: "fsc-fb-btn", text: "—", attr: { title: "卷起/展开" } });
      this.jumpBtn = btns.createEl("button", { cls: "fsc-fb-btn", text: "↩", attr: { title: "定位到正文对应行" } });
      this.closeBtn = btns.createEl("button", { cls: "fsc-fb-btn is-close", text: "×", attr: { title: "关闭" } });

      this.prevBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.step(-1);
      });
      this.nextBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.step(1);
      });
      this.rollBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.toggleRollUp();
      });
      this.jumpBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const fig = this.figures[this.index];
        if (fig) this.plugin.jumpToLine(fig.primaryLine);
      });
      this.closeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.close();
      });

      this.bindDragHeader();

      // 同锚多图切换栏
      this.tabsEl = this.el.createDiv({ cls: "fsc-float-tabs" });
      this.renderRelatedTabs();

      // 图片画布（支持滚轮缩放 + 拖动平移 + 双击缩放）
      this.stageEl = this.el.createDiv({ cls: "fsc-float-stage" });
      this.imgEl = this.stageEl.createEl("img", { cls: "fsc-float-img", attr: { draggable: "false" } });
      this.missingEl = this.stageEl.createDiv({ cls: "fsc-float-missing" });
      this.missingEl.style.display = "none";

      this.stageEl.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.15 : 0.87;
          this.zoomBy(factor);
        },
        { passive: false }
      );

      this.imgEl.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        if (this.scale > 1.2) this.resetTransform();
        else {
          this.scale = 2.2;
          this.applyTransform();
        }
      });

      this.stageEl.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        this.bringToFront();
        this.panDragging = true;
        this.panStartX = e.clientX;
        this.panStartY = e.clientY;
        this.panBaseTx = this.tx;
        this.panBaseTy = this.ty;
        this.stageEl.classList.add("is-dragging");
        this.imgEl.classList.add("is-dragging");
        try {
          this.stageEl.setPointerCapture(e.pointerId);
        } catch (_) {}
      });

      this.stageEl.addEventListener("pointermove", (e) => {
        if (!this.panDragging) return;
        this.tx = this.panBaseTx + (e.clientX - this.panStartX);
        this.ty = this.panBaseTy + (e.clientY - this.panStartY);
        this.applyTransform();
      });

      const endPan = () => {
        this.panDragging = false;
        this.stageEl.classList.remove("is-dragging");
        this.imgEl.classList.remove("is-dragging");
      };
      this.stageEl.addEventListener("pointerup", endPan);
      this.stageEl.addEventListener("pointercancel", endPan);

      // 极简底部状态条
      this.footerEl = this.el.createDiv({ cls: "fsc-float-footer" });
      this.countEl = this.footerEl.createSpan({ cls: "fsc-float-count" });
      const footRight = this.footerEl.createDiv({ cls: "fsc-float-foot-right" });
      this.zoomEl = footRight.createEl("button", { cls: "fsc-float-foot-btn", text: "100%", attr: { title: "点击恢复 100%" } });
      this.resetSizeBtn = footRight.createEl("button", { cls: "fsc-float-foot-btn", text: "重置大小", attr: { title: "恢复默认窗口尺寸" } });

      this.zoomEl.addEventListener("click", () => this.resetTransform());
      this.resetSizeBtn.addEventListener("click", () => {
        const vw2 = window.innerWidth || 1280;
        const vh2 = window.innerHeight || 800;
        this.width = Math.min(480, vw2 - 24);
        this.height = Math.min(380, vh2 - 40);
        this.clampPosition();
        this.applyBox();
        this.resetTransform();
        this.plugin.settings.floatWidth = Math.round(this.width);
        this.plugin.settings.floatHeight = Math.round(this.height);
        void this.plugin.saveSettings();
      });

      // 8 方向缩放手柄
      this.bindResizeHandles();

      this.renderCurrent();
    }

    bindDragHeader() {
      let dragging = false;
      let startX = 0;
      let startY = 0;
      let baseL = 0;
      let baseT = 0;

      this.headerEl.addEventListener("pointerdown", (e) => {
        if (e.target.closest("button")) return;
        if (e.button !== 0 && e.pointerType === "mouse") return;
        this.bringToFront();
        dragging = true;
        startX = e.clientX;
        startY = e.clientY;
        baseL = this.left;
        baseT = this.top;
        this.headerEl.classList.add("is-dragging");
        try {
          this.headerEl.setPointerCapture(e.pointerId);
        } catch (_) {}
      });

      this.headerEl.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        this.left = baseL + (e.clientX - startX);
        this.top = baseT + (e.clientY - startY);
        this.clampPosition();
        this.applyBox();
      });

      const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        this.headerEl.classList.remove("is-dragging");
      };
      this.headerEl.addEventListener("pointerup", endDrag);
      this.headerEl.addEventListener("pointercancel", endDrag);

      this.headerEl.addEventListener("dblclick", (e) => {
        if (e.target.closest("button")) return;
        this.toggleRollUp();
      });
    }

    bindResizeHandles() {
      const dirs = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
      for (const dir of dirs) {
        const handle = this.el.createDiv({ cls: `fsc-rz fsc-rz-${dir}` });
        let resizing = false;
        let startX = 0;
        let startY = 0;
        let baseL = 0;
        let baseT = 0;
        let baseW = 0;
        let baseH = 0;

        handle.addEventListener("pointerdown", (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (this.rolledUp) return;
          this.bringToFront();
          resizing = true;
          startX = e.clientX;
          startY = e.clientY;
          baseL = this.left;
          baseT = this.top;
          baseW = this.width;
          baseH = this.height;
          try {
            handle.setPointerCapture(e.pointerId);
          } catch (_) {}
        });

        handle.addEventListener("pointermove", (e) => {
          if (!resizing) return;
          const dx = e.clientX - startX;
          const dy = e.clientY - startY;
          const vw = window.innerWidth || 1280;
          const vh = window.innerHeight || 800;
          const minW = 260;
          const minH = 200;
          const maxW = Math.floor(vw * 0.96);
          const maxH = Math.floor(vh * 0.92);

          let nextL = baseL;
          let nextT = baseT;
          let nextW = baseW;
          let nextH = baseH;

          if (dir.includes("e")) {
            nextW = Math.max(minW, Math.min(maxW, baseW + dx));
          }
          if (dir.includes("s")) {
            nextH = Math.max(minH, Math.min(maxH, baseH + dy));
          }
          if (dir.includes("w")) {
            const proposed = baseW - dx;
            nextW = Math.max(minW, Math.min(maxW, proposed));
            nextL = baseL + (baseW - nextW);
          }
          if (dir.includes("n")) {
            const proposed = baseH - dy;
            nextH = Math.max(minH, Math.min(maxH, proposed));
            nextT = baseT + (baseH - nextH);
          }

          this.left = nextL;
          this.top = nextT;
          this.width = nextW;
          this.height = nextH;
          this.clampPosition();
          this.applyBox();
        });

        const endResize = () => {
          if (!resizing) return;
          resizing = false;
          this.plugin.settings.floatWidth = Math.round(this.width);
          this.plugin.settings.floatHeight = Math.round(this.height);
          void this.plugin.saveSettings();
        };
        handle.addEventListener("pointerup", endResize);
        handle.addEventListener("pointercancel", endResize);
      }
    }

    clampPosition() {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const keepVisible = 80;
      this.left = Math.max(keepVisible - this.width, Math.min(vw - keepVisible, this.left));
      this.top = Math.max(8, Math.min(vh - 42, this.top));
    }

    applyBox() {
      if (!this.el) return;
      this.el.style.left = `${Math.round(this.left)}px`;
      this.el.style.top = `${Math.round(this.top)}px`;
      this.el.style.width = `${Math.round(this.width)}px`;
      this.el.style.height = this.rolledUp ? "auto" : `${Math.round(this.height)}px`;
    }

    bringToFront() {
      if (!this.el) return;
      this.el.style.zIndex = String(++this.plugin._floatZIndex);
    }

    flash() {
      if (!this.el) return;
      this.el.classList.remove("is-flash");
      void this.el.offsetWidth;
      this.el.classList.add("is-flash");
      window.setTimeout(() => this.el?.classList.remove("is-flash"), 900);
    }

    toggleRollUp(forceState) {
      this.rolledUp = typeof forceState === "boolean" ? forceState : !this.rolledUp;
      this.el.classList.toggle("is-rolled-up", this.rolledUp);
      this.rollBtn.textContent = this.rolledUp ? "▢" : "—";
      this.rollBtn.setAttribute("title", this.rolledUp ? "展开" : "卷起");
      this.applyBox();
    }

    zoomBy(factor) {
      this.scale = Math.max(0.5, Math.min(4.5, this.scale * factor));
      this.applyTransform();
    }

    resetTransform() {
      this.scale = 1;
      this.tx = 0;
      this.ty = 0;
      this.applyTransform();
    }

    applyTransform() {
      this.imgEl.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.scale})`;
      if (this.zoomEl) {
        this.zoomEl.textContent = `${Math.round(this.scale * 100)}%`;
      }
    }

    renderRelatedTabs() {
      this.tabsEl.empty();
      if (!this.relatedItems || this.relatedItems.length <= 1) {
        this.tabsEl.style.display = "none";
        return;
      }
      this.tabsEl.style.display = "flex";
      for (const item of this.relatedItems) {
        const pill = this.tabsEl.createEl("button", {
          cls: "fsc-float-tab" + (item.figIndex === this.index ? " is-active" : ""),
          text: item.figLabel,
          attr: { title: item.caption },
        });
        pill.addEventListener("click", (e) => {
          e.stopPropagation();
          this.switchToIndex(item.figIndex);
        });
      }
    }

    switchToIndex(nextIdx) {
      if (nextIdx < 0 || nextIdx >= this.figures.length || nextIdx === this.index) return;
      const oldKey = this.winKey;
      const newKey = this.computeKey(nextIdx);
      const conflict = this.plugin.floatWindows.get(newKey);
      if (conflict && conflict !== this) {
        conflict.bringToFront();
        conflict.toggleRollUp(false);
        conflict.flash();
        return;
      }
      this.plugin.floatWindows.delete(oldKey);
      this.index = nextIdx;
      this.winKey = newKey;
      this.plugin.floatWindows.set(newKey, this);
      this.resetTransform();
      this.renderRelatedTabs();
      this.renderCurrent();
    }

    step(delta) {
      const next = this.index + delta;
      if (next < 0 || next >= this.figures.length) return;
      this.switchToIndex(next);
    }

    renderCurrent() {
      const fig = this.figures[this.index];
      if (!fig) return;
      this.titleEl.textContent = fig.caption;
      this.titleEl.setAttribute("title", fig.caption);
      const src = this.plugin.resolveImageUrl(fig.fileName, this.sourcePath);
      if (src) {
        this.imgEl.style.display = "block";
        this.missingEl.style.display = "none";
        this.imgEl.src = src;
        this.imgEl.alt = fig.caption;
      } else {
        this.imgEl.style.display = "none";
        this.missingEl.style.display = "block";
        this.missingEl.textContent = `未找到图片：${fig.fileName}`;
      }
      this.countEl.textContent = `${this.index + 1} / ${this.figures.length}`;
      this.prevBtn.disabled = this.index <= 0;
      this.nextBtn.disabled = this.index >= this.figures.length - 1;
      this.applyTransform();
    }

    close() {
      if (this.plugin.floatWindows.get(this.winKey) === this) {
        this.plugin.floatWindows.delete(this.winKey);
      }
      if (this.el) {
        this.el.remove();
        this.el = null;
      }
    }
  }

  // ---------- 内置高清灯箱 ----------
  class FigureLightbox {
    constructor(plugin, figures, startIndex, sourcePath) {
      this.plugin = plugin;
      this.figures = figures;
      this.index = Math.max(0, Math.min(startIndex, figures.length - 1));
      this.sourcePath = sourcePath;
      this.scale = 1;
      this.tx = 0;
      this.ty = 0;
      this.dragging = false;
      this.dragStartX = 0;
      this.dragStartY = 0;
      this.dragBaseTx = 0;
      this.dragBaseTy = 0;
      this._onKeyDown = (e) => this.handleKeyDown(e);
      this.mount();
    }

    mount() {
      this.overlay = document.body.createDiv({ cls: "fsc-lightbox" });
      this.stage = this.overlay.createDiv({ cls: "fsc-lightbox-stage" });
      this.imgEl = this.stage.createEl("img", { cls: "fsc-lightbox-img" });

      this.closeBtn = this.overlay.createEl("button", { cls: "fsc-lightbox-close", text: "×" });
      this.closeBtn.setAttribute("aria-label", "关闭灯箱");
      this.closeBtn.addEventListener("click", () => this.close());

      this.prevBtn = this.overlay.createEl("button", { cls: "fsc-lightbox-nav fsc-lightbox-prev", text: "‹" });
      this.nextBtn = this.overlay.createEl("button", { cls: "fsc-lightbox-nav fsc-lightbox-next", text: "›" });
      this.prevBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.step(-1);
      });
      this.nextBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.step(1);
      });

      this.bar = this.overlay.createDiv({ cls: "fsc-lightbox-bar" });
      this.capEl = this.bar.createDiv({ cls: "fsc-lightbox-cap" });
      const ctrls = this.bar.createDiv({ cls: "fsc-lightbox-controls" });
      const zoomOutBtn = ctrls.createEl("button", { cls: "fsc-lb-btn", text: "－" });
      const resetBtn = ctrls.createEl("button", { cls: "fsc-lb-btn", text: "100%" });
      const zoomInBtn = ctrls.createEl("button", { cls: "fsc-lb-btn", text: "＋" });
      const hoverBtn = ctrls.createEl("button", { cls: "fsc-lb-btn", text: "浮窗" });

      zoomOutBtn.addEventListener("click", () => this.zoomBy(0.8));
      zoomInBtn.addEventListener("click", () => this.zoomBy(1.25));
      resetBtn.addEventListener("click", () => this.resetTransform());
      hoverBtn.addEventListener("click", () => {
        const fig = this.figures[this.index];
        this.close();
        if (fig) this.plugin.openInHoverEditor(fig, this.sourcePath);
      });

      this.stage.addEventListener("click", (e) => {
        if (e.target === this.stage) this.close();
      });

      this.stage.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.15 : 0.87;
          this.zoomBy(factor);
        },
        { passive: false }
      );

      this.imgEl.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        if (this.scale > 1.2) this.resetTransform();
        else {
          this.scale = 2.2;
          this.applyTransform();
        }
      });

      this.stage.addEventListener("pointerdown", (e) => {
        if (e.target !== this.imgEl && e.target !== this.stage) return;
        this.dragging = true;
        this.dragStartX = e.clientX;
        this.dragStartY = e.clientY;
        this.dragBaseTx = this.tx;
        this.dragBaseTy = this.ty;
        this.stage.classList.add("is-dragging");
        this.imgEl.classList.add("is-dragging");
        try {
          this.stage.setPointerCapture(e.pointerId);
        } catch (_) {}
      });

      this.stage.addEventListener("pointermove", (e) => {
        if (!this.dragging) return;
        this.tx = this.dragBaseTx + (e.clientX - this.dragStartX);
        this.ty = this.dragBaseTy + (e.clientY - this.dragStartY);
        this.applyTransform();
      });

      const endDrag = () => {
        this.dragging = false;
        this.stage.classList.remove("is-dragging");
        this.imgEl.classList.remove("is-dragging");
      };
      this.stage.addEventListener("pointerup", endDrag);
      this.stage.addEventListener("pointercancel", endDrag);

      window.addEventListener("keydown", this._onKeyDown, true);
      this.renderCurrent();
    }

    handleKeyDown(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        this.step(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        this.step(1);
      }
    }

    zoomBy(factor) {
      this.scale = Math.max(0.5, Math.min(4.5, this.scale * factor));
      this.applyTransform();
    }

    resetTransform() {
      this.scale = 1;
      this.tx = 0;
      this.ty = 0;
      this.applyTransform();
    }

    applyTransform() {
      this.imgEl.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.scale})`;
    }

    step(delta) {
      const next = this.index + delta;
      if (next < 0 || next >= this.figures.length) return;
      this.index = next;
      this.resetTransform();
      this.renderCurrent();
    }

    renderCurrent() {
      const fig = this.figures[this.index];
      if (!fig) return;
      const src = this.plugin.resolveImageUrl(fig.fileName, this.sourcePath);
      this.imgEl.src = src || "";
      this.capEl.textContent = `${this.index + 1} / ${this.figures.length} · ${fig.caption}`;
      this.prevBtn.disabled = this.index <= 0;
      this.nextBtn.disabled = this.index >= this.figures.length - 1;
    }

    close() {
      window.removeEventListener("keydown", this._onKeyDown, true);
      if (this.overlay) {
        this.overlay.remove();
        this.overlay = null;
      }
      if (this.plugin.activeLightbox === this) {
        this.plugin.activeLightbox = null;
      }
    }
  }

  // ---------- 右侧伴读随行图板视图 ----------
  class FigureSidecarView extends ItemView {
    constructor(leaf, plugin) {
      super(leaf);
      this.plugin = plugin;
      this.searchQuery = "";
      this.userScrollPauseUntil = 0;
      this.cardEls = new Map();
      this.groupHeaderEls = new Map();
      this.activeFigIndex = -1;
      this.renderedFilePath = null;
      this.renderedRevision = -1;
    }

    getViewType() {
      return VIEW_TYPE_FIGURE_SIDECAR;
    }

    getDisplayText() {
      return "伴读图板";
    }

    getIcon() {
      return "images";
    }

    async onOpen() {
      this.contentEl.empty();
      this.contentEl.addClass("fsc-view-container");

      // Header
      this.headerEl = this.contentEl.createDiv({ cls: "fsc-header" });
      const titleRow = this.headerEl.createDiv({ cls: "fsc-title-row" });
      this.docTitleEl = titleRow.createDiv({ cls: "fsc-doc-title", text: "未打开笔记" });
      this.docCountEl = titleRow.createDiv({ cls: "fsc-doc-count", text: "" });

      const toolbar = this.headerEl.createDiv({ cls: "fsc-toolbar" });
      this.followBtn = this.makeToolbarBtn(toolbar, "跟随滚动", () => {
        this.plugin.settings.followScroll = !this.plugin.settings.followScroll;
        void this.plugin.saveSettings();
        this.syncToolbarState();
        if (this.plugin.settings.followScroll) this.updateActiveHighlight(this.plugin.lastTopLine, true);
      });
      this.sectionBtn = this.makeToolbarBtn(toolbar, "仅当前节", () => {
        this.plugin.settings.currentSectionOnly = !this.plugin.settings.currentSectionOnly;
        void this.plugin.saveSettings();
        this.syncToolbarState();
        this.renderFigures(true);
      });
      this.hideImgBtn = this.makeToolbarBtn(toolbar, "折叠原图", () => {
        this.plugin.settings.hideInlineImagesWhenOpen = !this.plugin.settings.hideInlineImagesWhenOpen;
        void this.plugin.saveSettings();
        this.syncToolbarState();
        this.plugin.syncHideInlineImagesClass();
      });
      this.badgeBtn = this.makeToolbarBtn(toolbar, "行内徽章", () => {
        this.plugin.settings.enableInlineBadges = !this.plugin.settings.enableInlineBadges;
        void this.plugin.saveSettings();
        this.syncToolbarState();
        this.plugin.refreshAllInlineBadges();
      });

      const searchWrap = this.headerEl.createDiv({ cls: "fsc-search-wrap" });
      this.searchInput = searchWrap.createEl("input", {
        cls: "fsc-search-input",
        type: "search",
        placeholder: "搜索图号 / 图题 / 小节…",
      });
      this.searchInput.addEventListener("input", () => {
        this.searchQuery = this.searchInput.value.trim().toLowerCase();
        this.renderFigures(true);
      });

      // Pinned Tray
      this.pinnedTrayEl = this.contentEl.createDiv({ cls: "fsc-pinned-tray" });
      this.pinnedTrayEl.style.display = "none";

      // Scrollable Body
      this.scrollBodyEl = this.contentEl.createDiv({ cls: "fsc-scroll-body" });
      this.scrollBodyEl.addEventListener(
        "wheel",
        () => {
          this.userScrollPauseUntil = Date.now() + 1800;
        },
        { passive: true }
      );
      this.scrollBodyEl.addEventListener(
        "touchstart",
        () => {
          this.userScrollPauseUntil = Date.now() + 1800;
        },
        { passive: true }
      );

      this.syncToolbarState();
      this.plugin.syncHideInlineImagesClass();
      await this.plugin.refreshSidecarFromLastLeaf(true);
    }

    async onClose() {
      this.plugin.clearAllHideInlineImagesClasses();
    }

    makeToolbarBtn(parent, label, onClick) {
      const btn = parent.createEl("button", { cls: "fsc-tb-btn", text: label });
      btn.addEventListener("click", onClick);
      return btn;
    }

    syncToolbarState() {
      if (!this.followBtn) return;
      this.followBtn.classList.toggle("is-active", this.plugin.settings.followScroll);
      this.sectionBtn.classList.toggle("is-active", this.plugin.settings.currentSectionOnly);
      this.hideImgBtn.classList.toggle("is-active", this.plugin.settings.hideInlineImagesWhenOpen);
      this.badgeBtn.classList.toggle("is-active", this.plugin.settings.enableInlineBadges);
    }

    renderPinnedTray(filePath, figures) {
      const pinnedSet = this.plugin.getPinnedSet(filePath);
      if (!pinnedSet || pinnedSet.size === 0) {
        this.pinnedTrayEl.style.display = "none";
        this.pinnedTrayEl.empty();
        return;
      }
      this.pinnedTrayEl.style.display = "block";
      this.pinnedTrayEl.empty();
      const hdr = this.pinnedTrayEl.createDiv({ cls: "fsc-pinned-header" });
      hdr.createSpan({ text: `📌 置顶对比（${pinnedSet.size}）` });
      const clearBtn = hdr.createEl("button", { cls: "fsc-pinned-clear", text: "清空" });
      clearBtn.addEventListener("click", () => {
        pinnedSet.clear();
        this.renderPinnedTray(filePath, figures);
        this.syncPinnedButtons(filePath);
      });

      const grid = this.pinnedTrayEl.createDiv({ cls: "fsc-pinned-grid" });
      for (const idx of pinnedSet) {
        const fig = figures[idx];
        if (!fig) continue;
        grid.appendChild(this.createFigureCard(filePath, figures, fig, true));
      }
    }

    syncPinnedButtons(filePath) {
      const pinnedSet = this.plugin.getPinnedSet(filePath);
      for (const [idx, el] of this.cardEls.entries()) {
        const isPinned = pinnedSet.has(idx);
        el.classList.toggle("is-pinned", isPinned);
        const btn = el.querySelector(".fsc-pin-btn");
        if (btn) btn.classList.toggle("is-active", isPinned);
      }
    }

    createFigureCard(filePath, allFigures, fig, compact) {
      const pinnedSet = this.plugin.getPinnedSet(filePath);
      const isPinned = pinnedSet.has(fig.index);
      const card = document.createElement("div");
      card.className = "fsc-card" + (compact ? " fsc-card-compact" : "") + (isPinned ? " is-pinned" : "");
      if (!compact && fig.index === this.activeFigIndex) card.classList.add("is-active");
      card.dataset.figIndex = String(fig.index);

      const imgWrap = card.createDiv({ cls: "fsc-img-wrap" });
      const imgUrl = this.plugin.resolveImageUrl(fig.fileName, filePath);
      if (imgUrl) {
        const img = imgWrap.createEl("img", { attr: { src: imgUrl, alt: fig.caption, loading: "lazy" } });
        imgWrap.addEventListener("click", () => {
          this.plugin.openLightbox(allFigures, fig.index, filePath);
        });
        img.addEventListener("error", () => {
          imgWrap.empty();
          imgWrap.createDiv({ cls: "fsc-img-missing", text: `无法加载：${fig.fileName}` });
        });
      } else {
        imgWrap.createDiv({ cls: "fsc-img-missing", text: `未找到图片：${fig.fileName}` });
      }

      card.createDiv({ cls: "fsc-card-cap", text: fig.caption });

      if (!compact && fig.anchors && fig.anchors.length > 0) {
        const chips = card.createDiv({ cls: "fsc-card-chips" });
        for (const a of fig.anchors) {
          const prefix = a.isFallback ? "所在节" : "绑定";
          const txt = a.matchedText ? `${prefix}：${a.matchedText.slice(0, 14)}` : `第 ${a.line} 行`;
          const chip = chips.createEl("span", {
            cls: "fsc-chip" + (a.isFallback ? " is-fallback" : ""),
            text: txt,
          });
          chip.addEventListener("click", () => {
            this.plugin.jumpToLine(a.line);
          });
        }
      }

      const actions = card.createDiv({ cls: "fsc-card-actions" });
      const pinBtn = actions.createEl("button", {
        cls: "fsc-act-btn fsc-pin-btn" + (isPinned ? " is-active" : ""),
        text: isPinned ? "已置顶" : "置顶",
      });
      pinBtn.addEventListener("click", () => {
        this.plugin.togglePin(filePath, fig.index);
        this.renderPinnedTray(filePath, allFigures);
        this.syncPinnedButtons(filePath);
      });

      const hoverBtn = actions.createEl("button", { cls: "fsc-act-btn", text: "浮窗" });
      hoverBtn.addEventListener("click", () => {
        this.plugin.openFloatWindow(allFigures, fig.index, filePath);
      });

      const jumpBtn = actions.createEl("button", { cls: "fsc-act-btn", text: "定位" });
      jumpBtn.addEventListener("click", () => {
        this.plugin.jumpToLine(fig.primaryLine);
      });

      return card;
    }

    renderFigures(force = false) {
      const file = this.plugin.lastMarkdownFile;
      if (!file) {
        this.docTitleEl.textContent = "未打开笔记";
        this.docCountEl.textContent = "";
        this.pinnedTrayEl.style.display = "none";
        this.scrollBodyEl.empty();
        this.scrollBodyEl.createDiv({ cls: "fsc-empty", text: "请先打开一篇含配图的教材笔记。" });
        return;
      }

      const entry = this.plugin.getCachedIndex(file.path);
      if (!entry) {
        this.docTitleEl.textContent = file.basename;
        this.docCountEl.textContent = "解析中…";
        return;
      }

      if (
        !force &&
        this.renderedFilePath === file.path &&
        this.renderedRevision === entry.revision &&
        !this.plugin.settings.currentSectionOnly
      ) {
        this.updateActiveHighlight(this.plugin.lastTopLine, false);
        return;
      }

      this.renderedFilePath = file.path;
      this.renderedRevision = entry.revision;
      const { figures } = entry.index;

      this.docTitleEl.textContent = file.basename;
      this.docCountEl.textContent = `共 ${figures.length} 图`;
      this.renderPinnedTray(file.path, figures);

      this.cardEls.clear();
      this.groupHeaderEls.clear();
      this.scrollBodyEl.empty();

      if (figures.length === 0) {
        this.scrollBodyEl.createDiv({ cls: "fsc-empty", text: "当前笔记未检测到配图。" });
        return;
      }

      const activeFig = this.findActiveFigureForLine(figures, this.plugin.lastTopLine);
      const activeHeadingKey = activeFig ? activeFig.headingKey : "";

      let filtered = figures;
      if (this.searchQuery) {
        filtered = figures.filter(
          (f) =>
            f.caption.toLowerCase().includes(this.searchQuery) ||
            f.headingKey.toLowerCase().includes(this.searchQuery) ||
            f.fileName.toLowerCase().includes(this.searchQuery)
        );
      } else if (this.plugin.settings.currentSectionOnly && activeHeadingKey) {
        filtered = figures.filter((f) => f.headingKey === activeHeadingKey);
      }

      if (filtered.length === 0) {
        this.scrollBodyEl.createDiv({ cls: "fsc-empty", text: "没有符合当前筛选条件的配图。" });
        return;
      }

      // 按 headingKey 分组
      const groups = [];
      for (const fig of filtered) {
        const last = groups[groups.length - 1];
        if (last && last.key === fig.headingKey) {
          last.items.push(fig);
        } else {
          groups.push({ key: fig.headingKey, items: [fig] });
        }
      }

      for (const grp of groups) {
        const grpEl = this.scrollBodyEl.createDiv({ cls: "fsc-group" });
        const grpHdr = grpEl.createDiv({
          cls: "fsc-group-header" + (grp.key === activeHeadingKey ? " is-active-group" : ""),
          text: grp.key,
          attr: { title: grp.key },
        });
        this.groupHeaderEls.set(grp.key, grpHdr);
        for (const fig of grp.items) {
          const card = this.createFigureCard(file.path, figures, fig, false);
          this.cardEls.set(fig.index, card);
          grpEl.appendChild(card);
        }
      }

      this.updateActiveHighlight(this.plugin.lastTopLine, false);
    }

    findActiveFigureForLine(figures, topLine) {
      if (!figures || figures.length === 0) return null;
      const targetLine = Math.max(1, topLine || 1);
      // 优先找正文锚点行最接近当前视口（位于 topLine 上方 2 行到下方 25 行）的图
      let best = null;
      let bestDist = Infinity;
      for (const fig of figures) {
        const anchorLines = fig.anchors && fig.anchors.length > 0 ? fig.anchors.map((a) => a.line) : [fig.primaryLine];
        for (const ln of anchorLines) {
          const d = ln >= targetLine - 2 && ln <= targetLine + 16 ? Math.abs(ln - targetLine) : Math.abs(ln - targetLine) + 1000;
          if (d < bestDist) {
            bestDist = d;
            best = fig;
          }
        }
      }
      return best || figures[0];
    }

    updateActiveHighlight(topLine, forceScroll = false) {
      const file = this.plugin.lastMarkdownFile;
      if (!file) return;
      const entry = this.plugin.getCachedIndex(file.path);
      if (!entry || entry.index.figures.length === 0) return;

      const activeFig = this.findActiveFigureForLine(entry.index.figures, topLine);
      if (!activeFig) return;

      if (this.plugin.settings.currentSectionOnly && !this.searchQuery) {
        const curRendered = this.cardEls.has(activeFig.index);
        if (!curRendered) {
          this.renderFigures(true);
          return;
        }
      }

      if (this.activeFigIndex === activeFig.index && !forceScroll) return;
      this.activeFigIndex = activeFig.index;

      for (const [idx, el] of this.cardEls.entries()) {
        el.classList.toggle("is-active", idx === activeFig.index);
      }
      for (const [key, el] of this.groupHeaderEls.entries()) {
        el.classList.toggle("is-active-group", key === activeFig.headingKey);
      }

      if (forceScroll || (this.plugin.settings.followScroll && Date.now() > this.userScrollPauseUntil)) {
        const card = this.cardEls.get(activeFig.index);
        if (card) {
          this.scrollCardIntoView(card);
        }
      }
    }

    focusFigure(figIndex) {
      this.activeFigIndex = figIndex;
      if (this.plugin.settings.currentSectionOnly && !this.cardEls.has(figIndex)) {
        this.plugin.settings.currentSectionOnly = false;
        this.syncToolbarState();
        this.renderFigures(true);
      }
      for (const [idx, el] of this.cardEls.entries()) {
        el.classList.toggle("is-active", idx === figIndex);
      }
      const card = this.cardEls.get(figIndex);
      if (card) {
        this.scrollCardIntoView(card, true);
      }
    }

    scrollCardIntoView(card, center = false) {
      const container = this.scrollBodyEl;
      if (!container || !card) return;
      const cRect = container.getBoundingClientRect();
      const kRect = card.getBoundingClientRect();
      const offsetTop = kRect.top - cRect.top + container.scrollTop;
      const targetTop = center
        ? Math.max(0, offsetTop - (container.clientHeight - card.offsetHeight) / 2)
        : Math.max(0, offsetTop - 36);
      container.scrollTo({ top: targetTop, behavior: "smooth" });
    }
  }

  // ---------- 设置面板 ----------
  class FigureSidecarSettingTab extends PluginSettingTab {
    constructor(app, plugin) {
      super(app, plugin);
      this.plugin = plugin;
    }

    display() {
      const { containerEl } = this;
      containerEl.empty();
      containerEl.createEl("h2", { text: "伴读随行图板 (Figure Sidecar) 设置" });

      new Setting(containerEl)
        .setName("启用正文图标记（边注/微标）")
        .setDesc("零修改 Markdown：在渲染层提示对应段落配图（默认使用页边边注，不打断阅读且不触发 fakelink 冲突）。")
        .addToggle((t) =>
          t.setValue(this.plugin.settings.enableInlineBadges).onChange(async (v) => {
            this.plugin.settings.enableInlineBadges = v;
            await this.plugin.saveSettings();
            this.plugin.refreshAllInlineBadges();
            this.plugin.syncAllViewsToolbar();
          })
        );

      new Setting(containerEl)
        .setName("正文图标记显示位置")
        .setDesc("默认「页边边注」：宽屏静默浮于右侧页边留白，窄屏/iPad 自动退回行尾极小线框图上标；右侧「伴读图板」始终可用。")
        .addDropdown((d) =>
          d
            .addOption("gutter", "页边边注（推荐：宽屏右页边，窄屏/iPad 极小上标）")
            .addOption("line-end", "行尾图号胶囊（紧凑标签）")
            .addOption("heading", "仅小节标题尾汇总（正文零标记）")
            .addOption("inline", "词后行内（旧版模式）")
            .setValue(this.plugin.settings.badgePosition || "gutter")
            .onChange(async (v) => {
              this.plugin.settings.badgePosition = v;
              await this.plugin.saveSettings();
              this.plugin.syncAllGutterModes();
              this.plugin.refreshAllInlineBadges();
            })
        );

      new Setting(containerEl)
        .setName("含配图词条链接显示细点线与微图标")
        .setDesc("自动检测 Glossary/ 与 cards/ 内带图片的笔记，为其虚拟链接（fakelink）与双链渲染淡靛青细点线及极小图框上标（兼容 Cloze 遮挡与 iPad）。")
        .addToggle((t) =>
          t.setValue(this.plugin.settings.markFakelinkWithImages !== false).onChange(async (v) => {
            this.plugin.settings.markFakelinkWithImages = v;
            await this.plugin.saveSettings();
            this.plugin.rescanAllDocumentLinks();
          })
        );

      new Setting(containerEl)
        .setName("显示小节兜底徽章")
        .setDesc("对于未能精准匹配到具体词条、仅归属当前小节的配图，是否在标题/相关行显示较淡的虚拟徽章（关闭可保持正文更干净）。")
        .addToggle((t) =>
          t.setValue(this.plugin.settings.showFallbackBadges).onChange(async (v) => {
            this.plugin.settings.showFallbackBadges = v;
            await this.plugin.saveSettings();
            this.plugin.refreshAllInlineBadges();
          })
        );

      new Setting(containerEl)
        .setName("点击行内图徽章的默认动作")
        .setDesc("按住 Alt/Option 点击或右键徽章可临时使用其他动作。")
        .addDropdown((d) =>
          d
            .addOption("float", "常驻悬浮图窗（可拖动/改大小/手动关）")
            .addOption("sidecar", "右侧伴读图板高亮定位")
            .addOption("hover", "调用 Hover Editor 悬浮窗")
            .addOption("lightbox", "直接打开高清灯箱")
            .setValue(this.plugin.settings.badgeClickAction)
            .onChange(async (v) => {
              this.plugin.settings.badgeClickAction = v;
              await this.plugin.saveSettings();
            })
        );

      new Setting(containerEl)
        .setName("桌面端悬停徽章预览缩略图")
        .setDesc("鼠标停留在正文 [图X-Y-Z] 徽章上约 0.22 秒时弹出轻量预览卡片（移开即消）。")
        .addToggle((t) =>
          t.setValue(this.plugin.settings.hoverPreviewOnBadge).onChange(async (v) => {
            this.plugin.settings.hoverPreviewOnBadge = v;
            await this.plugin.saveSettings();
          })
        );

      new Setting(containerEl)
        .setName("伴读图板默认跟随滚动")
        .setDesc("阅读滚动时，右侧图板自动高亮并置顶当前段落对应的配图。")
        .addToggle((t) =>
          t.setValue(this.plugin.settings.followScroll).onChange(async (v) => {
            this.plugin.settings.followScroll = v;
            await this.plugin.saveSettings();
            this.plugin.syncAllViewsToolbar();
          })
        );

      new Setting(containerEl)
        .setName("打开伴读图板时折叠正文原图")
        .setDesc("仅作用于当前伴读中的笔记视图（实时预览与阅读视图），关闭图板或取消勾选即刻恢复原样。")
        .addToggle((t) =>
          t.setValue(this.plugin.settings.hideInlineImagesWhenOpen).onChange(async (v) => {
            this.plugin.settings.hideInlineImagesWhenOpen = v;
            await this.plugin.saveSettings();
            this.plugin.syncAllViewsToolbar();
            this.plugin.syncHideInlineImagesClass();
          })
        );
    }
  }

  // ---------- 主插件 ----------
  class FigureSidecarPlugin extends Plugin {
    async onload() {
      this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
      this.indexCache = new Map(); // filePath -> { text, index, revision }
      this.pinnedByFile = new Map(); // filePath -> Set<figIndex>
      this.lastMarkdownLeaf = null;
      this.lastMarkdownFile = null;
      this.lastTopLine = 1;
      this.revisionCounter = 1;
      this._scrollCleanup = null;
      this._scrollRaf = 0;
      this._editDebounce = null;
      this._hoverTipEl = null;
      this._hoverTimer = null;
      this.activeLightbox = null;
      this.floatWindows = new Map(); // winKey -> FigureFloatWindow
      this._floatZIndex = 70;
      this._floatCascadeIdx = 0;
      this.imageNotesByPath = new Map();
      this.imageNotesByBasename = new Map();
      this._linkObserver = null;
      this._linkObservers = new Map();
      this._linkScanRaf = 0;
      this._pendingLinkRoots = new Set();
      this._imgIdxDebounce = null;
      this._gutterObserver = null;
      this._observedGutterEls = new WeakSet();

      this.registerView(VIEW_TYPE_FIGURE_SIDECAR, (leaf) => new FigureSidecarView(leaf, this));

      this.addRibbonIcon("images", "打开/切换伴读随行图板", () => {
        void this.toggleSidecarView();
      });

      this.addCommand({
        id: "toggle-figure-sidecar",
        name: "打开/切换伴读随行图板",
        callback: () => void this.toggleSidecarView(),
      });

      this.addCommand({
        id: "toggle-hide-inline-images",
        name: "伴读图板：切换折叠正文原图",
        callback: async () => {
          this.settings.hideInlineImagesWhenOpen = !this.settings.hideInlineImagesWhenOpen;
          await this.saveSettings();
          this.syncAllViewsToolbar();
          this.syncHideInlineImagesClass();
          new Notice(this.settings.hideInlineImagesWhenOpen ? "已折叠当前笔记正文原图" : "已恢复显示正文原图");
        },
      });

      this.addCommand({
        id: "toggle-inline-figure-badges",
        name: "伴读图板：切换正文行内虚拟图徽章",
        callback: async () => {
          this.settings.enableInlineBadges = !this.settings.enableInlineBadges;
          await this.saveSettings();
          this.syncAllViewsToolbar();
          this.refreshAllInlineBadges();
          new Notice(this.settings.enableInlineBadges ? "已开启行内虚拟图徽章" : "已关闭行内虚拟图徽章");
        },
      });

      this.addCommand({
        id: "close-all-float-windows",
        name: "伴读图板：关闭所有悬浮图窗",
        callback: () => {
          const cnt = this.floatWindows.size;
          this.closeAllFloatWindows();
          if (cnt > 0) new Notice(`已关闭 ${cnt} 个悬浮图窗`);
        },
      });

      this.addSettingTab(new FigureSidecarSettingTab(this.app, this));

      // Live Preview CM6 虚拟图徽章扩展
      this.registerEditorExtension(this.buildCm6Extension());

      // Reading View 后处理虚拟图徽章
      this.registerMarkdownPostProcessor((el, ctx) => {
        this.processReadingViewElement(el, ctx);
      });

      // 工作区事件监听
      this.registerEvent(
        this.app.workspace.on("active-leaf-change", (leaf) => {
          if (leaf?.view instanceof MarkdownView && leaf.view.file) {
            this.attachMarkdownLeaf(leaf);
          }
        })
      );

      this.registerEvent(
        this.app.workspace.on("file-open", () => {
          const mv = this.app.workspace.getActiveViewOfType(MarkdownView);
          if (mv?.leaf && mv.file) {
            this.attachMarkdownLeaf(mv.leaf);
          }
        })
      );

      this.registerEvent(
        this.app.workspace.on("editor-change", (editor, info) => {
          const file = info?.file || this.app.workspace.getActiveFile();
          if (!file) return;
          if (this._editDebounce) window.clearTimeout(this._editDebounce);
          this._editDebounce = window.setTimeout(() => {
            this._editDebounce = null;
            const text = editor.getValue();
            const prev = this.getCachedIndex(file.path);
            const entry = this.setCachedIndex(file.path, text);
            if (prev && entry && entry.revision === prev.revision) return;
            this.refreshAllSidecarViews(true);
            this.refreshAllInlineBadges(file.path);
          }, 550);
        })
      );

      this.registerEvent(
        this.app.vault.on("modify", (file) => {
          if (this.lastMarkdownFile && file.path === this.lastMarkdownFile.path) {
            // 若当前处于阅读模式或外部修改，重新读取
            if (!this._editDebounce) {
              void this.refreshSidecarFromLastLeaf(true);
            }
          }
        })
      );

      // 监听 layout-change 与窗口缩放，实时切换宽屏右侧页边边注 / 窄屏极小上标
      this.registerEvent(
        this.app.workspace.on("layout-change", () => {
          this.syncAllGutterModes();
        })
      );
      this.registerDomEvent(window, "resize", () => {
        this.syncAllGutterModes();
      });

      // 监听元数据变化，动态维护含配图的 Glossary/cards 索引并刷新虚拟链接细点线微标
      this.registerEvent(
        this.app.metadataCache.on("changed", (file) => {
          if (file?.path && this.isLinkTargetNotePath(file.path)) {
            this.scheduleImageNoteIndexRebuild();
          }
        })
      );
      this.registerEvent(
        this.app.vault.on("rename", (file) => {
          if (file?.path) this.scheduleImageNoteIndexRebuild();
        })
      );
      this.registerEvent(
        this.app.vault.on("delete", (file) => {
          if (file?.path) this.scheduleImageNoteIndexRebuild();
        })
      );

      this.app.workspace.onLayoutReady(() => {
        this.rebuildImageNoteIndex();
        this.startLinkObserver();
        this.rescanAllDocumentLinks();
        this.syncAllGutterModes();
        const mv = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (mv?.leaf && mv.file) {
          this.attachMarkdownLeaf(mv.leaf);
        }
      });
    }

    onunload() {
      if (this._scrollCleanup) {
        this._scrollCleanup();
        this._scrollCleanup = null;
      }
      if (this._editDebounce) {
        window.clearTimeout(this._editDebounce);
        this._editDebounce = null;
      }
      if (this._scrollRaf) {
        window.cancelAnimationFrame(this._scrollRaf);
        this._scrollRaf = 0;
      }
      if (this._imgIdxDebounce) {
        window.clearTimeout(this._imgIdxDebounce);
        this._imgIdxDebounce = null;
      }
      if (this._linkScanRaf) {
        window.cancelAnimationFrame(this._linkScanRaf);
        this._linkScanRaf = 0;
      }
      if (this._linkObserver) {
        this._linkObserver.disconnect();
        this._linkObserver = null;
      }
      if (this._linkObservers) {
        for (const obs of this._linkObservers.values()) {
          try { obs.disconnect(); } catch (_) {}
        }
        this._linkObservers.clear();
      }
      if (this._gutterObserver) {
        this._gutterObserver.disconnect();
        this._gutterObserver = null;
      }
      this._pendingLinkRoots.clear();
      this.clearAllLinkImageMarks();
      this.clearAllGutterClasses();
      this.hideHoverTip();
      this.closeAllFloatWindows();
      if (this.activeLightbox) {
        this.activeLightbox.close();
      }
      this.clearAllHideInlineImagesClasses();
    }

    async saveSettings() {
      await this.saveData(this.settings);
    }

    getPinnedSet(filePath) {
      if (!this.pinnedByFile.has(filePath)) {
        this.pinnedByFile.set(filePath, new Set());
      }
      return this.pinnedByFile.get(filePath);
    }

    togglePin(filePath, figIndex) {
      const s = this.getPinnedSet(filePath);
      if (s.has(figIndex)) s.delete(figIndex);
      else s.add(figIndex);
    }

    getCachedIndex(filePath) {
      return this.indexCache.get(filePath) || null;
    }

    setCachedIndex(filePath, text) {
      const len = text.length;
      const textHash = computeLineHash(text);
      const prev = this.indexCache.get(filePath);
      if (prev && prev.textLen === len && prev.textHash === textHash) return prev;
      if (prev && prev.index && prev.index.figures.length === 0 && !text.includes("![[") && !text.includes("<img")) {
        prev.textLen = len;
        prev.textHash = textHash;
        return prev;
      }
      const { hashes: lineHashes } = buildLineHashes(text);
      if (prev && prev.lineHashes && prev.lineHashes.length === lineHashes.length && prev.index) {
        let structuralDirty = false;
        for (let i = 0; i < lineHashes.length; i++) {
          if (prev.lineHashes[i] !== lineHashes[i]) {
            const lineNo = i + 1;
            const hitsFig = prev.index.figures.some((f) => lineNo >= f.windowStartLine && lineNo <= f.windowEndLine);
            if (hitsFig) {
              structuralDirty = true;
              break;
            }
          }
        }
        if (!structuralDirty && !text.includes("![[") === !prev.hasImages) {
          prev.textLen = len;
          prev.textHash = textHash;
          prev.lineHashes = lineHashes;
          return prev;
        }
      }
      const index = buildDocFigureIndex(text);
      const entry = {
        textLen: len,
        textHash,
        hasImages: text.includes("![[") || text.includes("<img"),
        lineHashes,
        index,
        revision: ++this.revisionCounter,
      };
      this.indexCache.set(filePath, entry);
      return entry;
    }

    resolveImageUrl(fileName, sourcePath) {
      const dest = this.app.metadataCache.getFirstLinkpathDest(fileName, sourcePath || "");
      if (dest) {
        return this.app.vault.getResourcePath(dest);
      }
      return null;
    }

    getSidecarLeaves() {
      return this.app.workspace.getLeavesOfType(VIEW_TYPE_FIGURE_SIDECAR);
    }

    isSidecarOpen() {
      return this.getSidecarLeaves().length > 0;
    }

    async toggleSidecarView() {
      const existing = this.getSidecarLeaves();
      if (existing.length > 0) {
        existing.forEach((lf) => lf.detach());
        this.clearAllHideInlineImagesClasses();
        return;
      }
      await this.openSidecarView();
    }

    async openSidecarView() {
      const existing = this.getSidecarLeaves();
      let leaf = existing[0];
      if (!leaf) {
        leaf = this.app.workspace.getRightLeaf(false);
        if (!leaf) leaf = this.app.workspace.getLeaf("split");
        await leaf.setViewState({ type: VIEW_TYPE_FIGURE_SIDECAR, active: true });
      }
      this.app.workspace.revealLeaf(leaf);
      await this.refreshSidecarFromLastLeaf(true);
      this.syncHideInlineImagesClass();
      return leaf;
    }

    attachMarkdownLeaf(leaf) {
      const view = leaf?.view;
      if (!(view instanceof MarkdownView) || !view.file) return;

      this.clearAllHideInlineImagesClasses();
      this.lastMarkdownLeaf = leaf;
      this.lastMarkdownFile = view.file;
      this.bindScrollListener(view);
      this.observeGutterForView(view);
      this.syncGutterModeForView(view);
      this.syncHideInlineImagesClass();
      void this.refreshSidecarFromLastLeaf(false);
    }

    isLinkTargetNotePath(filePath) {
      return /(?:^|\/)Glossary\//.test(filePath) || /\/cards\//.test(filePath);
    }

    rebuildImageNoteIndex() {
      this.imageNotesByPath.clear();
      this.imageNotesByBasename.clear();
      const files = this.app.vault.getMarkdownFiles();
      for (const file of files) {
        if (!this.isLinkTargetNotePath(file.path)) continue;
        const cache = this.app.metadataCache.getFileCache(file);
        const embeds = cache?.embeds;
        if (!embeds || embeds.length === 0) continue;
        const seen = new Set();
        for (const emb of embeds) {
          const raw = String(emb.link || "").split("|")[0].split("#")[0].trim();
          if (raw && IMAGE_EXT_RE.test(raw)) seen.add(raw);
        }
        if (seen.size > 0) {
          this.imageNotesByPath.set(file.path, seen.size);
          const key = file.basename.toLowerCase();
          const prev = this.imageNotesByBasename.get(key) || 0;
          if (seen.size > prev) this.imageNotesByBasename.set(key, seen.size);
        }
      }
    }

    scheduleImageNoteIndexRebuild() {
      if (this._imgIdxDebounce) window.clearTimeout(this._imgIdxDebounce);
      this._imgIdxDebounce = window.setTimeout(() => {
        this._imgIdxDebounce = null;
        this.rebuildImageNoteIndex();
        this.rescanAllDocumentLinks();
      }, 650);
    }

    getImageCountForHref(rawHref, sourcePath) {
      if (!rawHref) return 0;
      const clean = String(rawHref).split("|")[0].split("#")[0].trim();
      if (!clean) return 0;
      const dest = this.app.metadataCache.getFirstLinkpathDest(clean, sourcePath || "");
      if (dest) {
        return this.imageNotesByPath.get(dest.path) || 0;
      }
      const base = clean.split("/").pop().replace(/\.md$/i, "").toLowerCase();
      return this.imageNotesByBasename.get(base) || 0;
    }

    getSourcePathForElement(el) {
      const leafEl = el?.closest?.(".workspace-leaf");
      if (leafEl) {
        let found = "";
        this.app.workspace.iterateAllLeaves((leaf) => {
          if (found || leaf.isDeferred) return;
          if (leaf.containerEl === leafEl && leaf.view?.file?.path) {
            found = leaf.view.file.path;
          }
        });
        if (found) return found;
      }
      return this.lastMarkdownFile?.path || "";
    }

    decorateLinkElement(aEl, sourcePath) {
      if (!aEl || !aEl.isConnected) return;
      if (aEl.closest(".ggi-block, .fsc-inline-badge, .fsc-gutter-anchor, .fsc-view-container")) return;
      if (!this.settings.markFakelinkWithImages) {
        if (aEl.classList.contains("fsc-has-img")) {
          aEl.classList.remove("fsc-has-img");
          aEl.removeAttribute("data-fsc-img-count");
          aEl.removeAttribute("data-fsc-img-multi");
        }
        return;
      }
      const href = aEl.getAttribute("data-href") || aEl.getAttribute("href") || "";
      const count = this.getImageCountForHref(href, sourcePath);
      if (count > 0) {
        const nextCount = String(count);
        if (!aEl.classList.contains("fsc-has-img") || aEl.getAttribute("data-fsc-img-count") !== nextCount) {
          aEl.classList.add("fsc-has-img");
          aEl.setAttribute("data-fsc-img-count", nextCount);
          if (count > 1) aEl.setAttribute("data-fsc-img-multi", "1");
          else aEl.removeAttribute("data-fsc-img-multi");
          const curTitle = aEl.getAttribute("title") || "";
          if (!curTitle.includes("含 ") && !curTitle.includes("张配图")) {
            aEl.setAttribute("title", curTitle ? `${curTitle}（含 ${count} 张配图）` : `含 ${count} 张配图`);
          }
        }
      } else if (aEl.classList.contains("fsc-has-img")) {
        aEl.classList.remove("fsc-has-img");
        aEl.removeAttribute("data-fsc-img-count");
        aEl.removeAttribute("data-fsc-img-multi");
      }
    }

    scanLinksInRoot(root) {
      if (!root || root.nodeType !== 1) return;
      const srcPath = this.getSourcePathForElement(root);
      if (root.matches?.("a.virtual-link-a, a.internal-link")) {
        this.decorateLinkElement(root, srcPath);
      }
      const links = root.querySelectorAll?.("a.virtual-link-a, a.internal-link");
      if (!links || links.length === 0) return;
      for (const a of links) {
        this.decorateLinkElement(a, srcPath);
      }
    }

    getAllOpenDocs() {
      const docs = [document];
      try {
        const floating = this.app?.workspace?.floatingSplit?.children || [];
        for (const fw of floating) {
          const d = fw?.doc || fw?.win?.document;
          if (d && !docs.includes(d)) docs.push(d);
        }
        this.app?.workspace?.iterateAllLeaves?.((leaf) => {
          const d = leaf?.containerEl?.ownerDocument;
          if (d && !docs.includes(d)) docs.push(d);
        });
      } catch (_) {}
      return docs;
    }

    rescanAllDocumentLinks() {
      for (const d of this.getAllOpenDocs()) {
        if (d.body) this.scanLinksInRoot(d.body);
      }
    }

    clearAllLinkImageMarks() {
      for (const d of this.getAllOpenDocs()) {
        d.querySelectorAll("a.fsc-has-img").forEach((el) => {
          el.classList.remove("fsc-has-img");
          el.removeAttribute("data-fsc-img-count");
          el.removeAttribute("data-fsc-img-multi");
        });
      }
    }

    startLinkObserver() {
      if (!this._linkObservers) this._linkObservers = new Map();
      const attachDoc = (doc) => {
        if (!doc || !doc.body || this._linkObservers.has(doc)) return;
        const win = doc.defaultView || window;
        const MO = win.MutationObserver || (typeof MutationObserver !== "undefined" ? MutationObserver : null);
        if (!MO) return;
        const obs = new MO((mutations) => {
          if (!this.settings.markFakelinkWithImages) return;
          for (const m of mutations) {
            for (const node of m.addedNodes) {
              if (!node || node.nodeType !== 1) continue;
              if (
                node.matches?.("a.virtual-link-a, a.internal-link") ||
                node.querySelector?.("a.virtual-link-a, a.internal-link")
              ) {
                this._pendingLinkRoots.add(node);
              }
            }
          }
          if (this._pendingLinkRoots.size > 0 && !this._linkScanRaf) {
            this._linkScanRaf = window.requestAnimationFrame(() => {
              this._linkScanRaf = 0;
              const roots = Array.from(this._pendingLinkRoots);
              this._pendingLinkRoots.clear();
              for (const r of roots) {
                if (r.isConnected) this.scanLinksInRoot(r);
              }
            });
          }
        });
        obs.observe(doc.body, { childList: true, subtree: true });
        this._linkObservers.set(doc, obs);
        if (doc === document) this._linkObserver = obs;
      };
      for (const d of this.getAllOpenDocs()) attachDoc(d);
      if (!this._linkWindowEventsBound) {
        this._linkWindowEventsBound = true;
        this.registerEvent(
          this.app.workspace.on("window-open", (_win, domWin) => {
            const doc = domWin?.document;
            if (!doc) return;
            attachDoc(doc);
            window.setTimeout(() => {
              if (doc.body && this.settings.markFakelinkWithImages) this.scanLinksInRoot(doc.body);
            }, 250);
          })
        );
        this.registerEvent(
          this.app.workspace.on("window-close", (_win, domWin) => {
            const doc = domWin?.document;
            const obs = doc && this._linkObservers?.get(doc);
            if (obs) {
              try { obs.disconnect(); } catch (_) {}
              this._linkObservers.delete(doc);
            }
          })
        );
      }
    }

    observeGutterForView(markdownView) {
      const root = markdownView?.contentEl;
      if (!root || typeof ResizeObserver === "undefined") return;
      if (!this._gutterObserver) {
        this._gutterObserver = new ResizeObserver(() => {
          this.syncAllGutterModes();
        });
      }
      if (!this._observedGutterEls.has(root)) {
        this._observedGutterEls.add(root);
        this._gutterObserver.observe(root);
      }
    }

    syncGutterModeForView(markdownView) {
      const root = markdownView?.contentEl;
      if (!root) return;
      const mode = this.settings.badgePosition || "gutter";
      if (!this.settings.enableInlineBadges || mode !== "gutter" || Platform.isPhone) {
        root.classList.remove("fsc-has-gutter");
        return;
      }
      let rightGap = 0;
      const cmScroller = root.querySelector(".cm-scroller");
      const cmContent = root.querySelector(".cm-content");
      const pvScroller = root.querySelector(".markdown-preview-view");
      const pvSizer = root.querySelector(".markdown-preview-sizer");

      if (cmScroller && cmContent && cmContent.offsetParent !== null) {
        rightGap = cmScroller.getBoundingClientRect().right - cmContent.getBoundingClientRect().right;
      } else if (pvScroller && pvSizer && pvSizer.offsetParent !== null) {
        rightGap = pvScroller.getBoundingClientRect().right - pvSizer.getBoundingClientRect().right;
      }
      root.classList.toggle("fsc-has-gutter", rightGap >= 52);
    }

    syncAllGutterModes() {
      this.app.workspace.iterateAllLeaves((leaf) => {
        if (leaf.isDeferred) return;
        const mv = leaf.view;
        if (mv instanceof MarkdownView) {
          this.observeGutterForView(mv);
          this.syncGutterModeForView(mv);
        }
      });
    }

    clearAllGutterClasses() {
      document.querySelectorAll(".fsc-has-gutter").forEach((el) => {
        el.classList.remove("fsc-has-gutter");
      });
    }

    bindScrollListener(markdownView) {
      if (this._scrollCleanup) {
        this._scrollCleanup();
        this._scrollCleanup = null;
      }
      const root = markdownView.contentEl;
      if (!root) return;

      const onScroll = () => {
        if (this._scrollRaf) return;
        this._scrollRaf = window.requestAnimationFrame(() => {
          this._scrollRaf = 0;
          this.sampleTopLine(markdownView);
        });
      };

      const targets = [];
      const cmScroller = root.querySelector(".cm-scroller");
      if (cmScroller) targets.push(cmScroller);
      const previewEl = root.querySelector(".markdown-preview-view");
      if (previewEl) targets.push(previewEl);

      for (const el of targets) {
        el.addEventListener("scroll", onScroll, { passive: true });
      }
      this._scrollCleanup = () => {
        for (const el of targets) {
          el.removeEventListener("scroll", onScroll);
        }
      };
      this.sampleTopLine(markdownView);
    }

    sampleTopLine(markdownView) {
      if (!markdownView || !markdownView.file) return;
      let line = 1;
      try {
        const mode = markdownView.getMode();
        if (mode === "preview" && markdownView.previewMode) {
          const s = markdownView.previewMode.getScroll();
          if (typeof s === "number") line = Math.max(1, Math.round(s) + 1);
        } else if (markdownView.editor?.cm) {
          const cm = markdownView.editor.cm;
          const scroller = cm.scrollDOM;
          const rect = scroller.getBoundingClientRect();
          const probeY = rect.top + Math.min(120, rect.height * 0.25);
          const pos = cm.posAtCoords({ x: rect.left + 40, y: probeY });
          if (typeof pos === "number") {
            line = cm.state.doc.lineAt(pos).number;
          } else {
            line = markdownView.editor.getCursor().line + 1;
          }
        }
      } catch (_) {}

      this.lastTopLine = line;
      for (const leaf of this.getSidecarLeaves()) {
        if (leaf.view instanceof FigureSidecarView) {
          leaf.view.updateActiveHighlight(line, false);
        }
      }
    }

    async refreshSidecarFromLastLeaf(force = false) {
      const file = this.lastMarkdownFile;
      if (!file) return;
      try {
        let text = "";
        if (this.lastMarkdownLeaf?.view instanceof MarkdownView && this.lastMarkdownLeaf.view.file?.path === file.path) {
          text = this.lastMarkdownLeaf.view.editor?.getValue?.() || "";
        }
        if (!text) {
          text = await this.app.vault.cachedRead(file);
        }
        this.setCachedIndex(file.path, text);
      } catch (err) {
        console.error("[figure-sidecar] read failed:", err);
      }
      this.refreshAllSidecarViews(force);
    }

    refreshAllSidecarViews(force = false) {
      for (const leaf of this.getSidecarLeaves()) {
        if (leaf.view instanceof FigureSidecarView) {
          leaf.view.renderFigures(force);
        }
      }
    }

    syncAllViewsToolbar() {
      for (const leaf of this.getSidecarLeaves()) {
        if (leaf.view instanceof FigureSidecarView) {
          leaf.view.syncToolbarState();
        }
      }
    }

    syncHideInlineImagesClass() {
      this.clearAllHideInlineImagesClasses();
      if (!this.settings.hideInlineImagesWhenOpen || !this.isSidecarOpen()) return;
      const mv = this.lastMarkdownLeaf?.view;
      if (mv instanceof MarkdownView && mv.contentEl) {
        mv.contentEl.addClass("fsc-hide-inline-imgs");
      }
    }

    clearAllHideInlineImagesClasses() {
      document.querySelectorAll(".fsc-hide-inline-imgs").forEach((el) => {
        el.classList.remove("fsc-hide-inline-imgs");
      });
    }

    jumpToLine(lineNo) {
      const mv = this.lastMarkdownLeaf?.view;
      if (!(mv instanceof MarkdownView)) return;
      const targetLine = Math.max(0, (lineNo || 1) - 1);
      this.app.workspace.setActiveLeaf(this.lastMarkdownLeaf, { focus: false });
      try {
        if (mv.getMode() === "preview" && mv.previewMode) {
          mv.previewMode.applyScroll(targetLine);
        } else if (mv.editor) {
          mv.editor.setCursor({ line: targetLine, ch: 0 });
          mv.editor.scrollIntoView(
            { from: { line: targetLine, ch: 0 }, to: { line: targetLine, ch: 0 } },
            true
          );
          if (mv.editor.cm) {
            const lineInfo = mv.editor.cm.state.doc.line(Math.min(targetLine + 1, mv.editor.cm.state.doc.lines));
            const domInfo = mv.editor.cm.domAtPos(lineInfo.from);
            const el = domInfo?.node?.nodeType === 1 ? domInfo.node : domInfo?.node?.parentElement;
            const cmLine = el?.closest?.(".cm-line");
            if (cmLine) {
              cmLine.classList.remove("fsc-line-flash");
              void cmLine.offsetWidth;
              cmLine.classList.add("fsc-line-flash");
              window.setTimeout(() => cmLine.classList.remove("fsc-line-flash"), 1500);
            }
          }
        }
      } catch (err) {
        console.warn("[figure-sidecar] jumpToLine failed:", err);
      }
    }

    openLightbox(figures, startIndex, sourcePath) {
      this.hideHoverTip();
      if (this.activeLightbox) this.activeLightbox.close();
      this.activeLightbox = new FigureLightbox(this, figures, startIndex, sourcePath);
    }

    openFloatWindow(figures, startIndex, sourcePath, anchorEl, relatedItems) {
      this.hideHoverTip();
      const fig = figures[startIndex];
      if (!fig) return null;
      const key = `${sourcePath || ""}::${fig.fileName}`;
      const existing = this.floatWindows.get(key);
      if (existing) {
        existing.bringToFront();
        if (existing.rolledUp) existing.toggleRollUp(false);
        existing.flash();
        return existing;
      }

      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const w = Math.min(Math.max(280, Number(this.settings.floatWidth) || 480), vw - 24);
      const h = Math.min(Math.max(220, Number(this.settings.floatHeight) || 380), vh - 40);
      const step = (this._floatCascadeIdx++ % 6) * 28;
      let left = Math.max(16, vw - w - 32 - step);
      let top = Math.max(48, 72 + step);
      if (top + h > vh - 16) top = Math.max(40, vh - h - 24);

      const win = new FigureFloatWindow(this, figures, startIndex, sourcePath, {
        initialPos: { left, top },
        relatedItems,
      });
      this.floatWindows.set(key, win);
      return win;
    }

    closeAllFloatWindows() {
      for (const win of Array.from(this.floatWindows.values())) {
        win.close();
      }
      this.floatWindows.clear();
    }

    openInHoverEditor(fig, sourcePath, anchorEl) {
      this.hideHoverTip();
      const he = getHoverEditorPlugin(this.app);
      if (he && typeof he.spawnPopover === "function") {
        try {
          const leaf = he.spawnPopover(anchorEl || document.body, () => {
            try {
              const pop = he.activePopovers?.find?.((p) => p?.hoverEl?.contains?.(leaf?.containerEl));
              if (pop?.hoverEl) {
                pop.hoverEl.dataset.hemUserPinned = "1";
                if (typeof pop.togglePin === "function") pop.togglePin(true);
              }
            } catch (_) {}
          });
          void leaf.openLinkText(fig.fileName, sourcePath || "", false);
          return;
        } catch (err) {
          console.warn("[figure-sidecar] Hover Editor launch failed, falling back to lightbox:", err);
        }
      }
      const entry = this.getCachedIndex(sourcePath);
      if (entry) {
        this.openFloatWindow(entry.index.figures, fig.index, sourcePath, anchorEl);
      }
    }

    showHoverTip(anchorEl, fig, sourcePath, totalCount = 1) {
      if (Platform.isMobile || !this.settings.hoverPreviewOnBadge) return;
      const key = `${sourcePath || ""}::${fig.fileName}`;
      if (this.floatWindows.has(key) && totalCount <= 1) return;
      this.hideHoverTip();
      this._hoverTimer = window.setTimeout(() => {
        const url = this.resolveImageUrl(fig.fileName, sourcePath);
        if (!url || !anchorEl.isConnected) return;
        const tip = document.body.createDiv({ cls: "fsc-hover-tip" });
        tip.createEl("img", { attr: { src: url, alt: fig.caption } });
        const capText = totalCount > 1 ? `${fig.caption}（共 ${totalCount} 张，点击切换）` : fig.caption;
        tip.createDiv({ cls: "fsc-hover-tip-cap", text: capText });

        const rect = anchorEl.getBoundingClientRect();
        tip.style.left = "0px";
        tip.style.top = "0px";
        const tipRect = tip.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;

        let left = rect.left;
        if (left + tipRect.width > vw - 16) left = Math.max(12, vw - tipRect.width - 16);
        let top = rect.bottom + 8;
        if (top + tipRect.height > vh - 16) top = Math.max(12, rect.top - tipRect.height - 8);

        tip.style.left = `${left}px`;
        tip.style.top = `${top}px`;
        this._hoverTipEl = tip;
      }, 220);
    }

    hideHoverTip() {
      if (this._hoverTimer) {
        window.clearTimeout(this._hoverTimer);
        this._hoverTimer = null;
      }
      if (this._hoverTipEl) {
        this._hoverTipEl.remove();
        this._hoverTipEl = null;
      }
    }

    createGutterAnchorElement(filePath, items, isHeadingBar = false) {
      const first = items[0];
      const anchor = document.createElement("span");
      anchor.className = "fsc-gutter-anchor" + (isHeadingBar ? " is-heading-anchor" : "") + (first.isFallback ? " is-fallback" : "");
      anchor.setAttribute("role", "button");
      anchor.setAttribute("tabindex", "-1");
      anchor.setAttribute("data-fsc-count", String(items.length));
      anchor.setAttribute("aria-label", items.map((x) => x.caption).join(" / "));
      anchor.title = items.map((x) => x.caption).join("\n");

      const iconEl = document.createElement("span");
      iconEl.className = "fsc-gutter-icon";
      iconEl.innerHTML = items.length > 1 ? FSC_ICON_MULTI_SVG : FSC_ICON_SINGLE_SVG;
      anchor.appendChild(iconEl);

      if (items.length > 1) {
        const sup = document.createElement("span");
        sup.className = "fsc-gutter-count";
        sup.textContent = String(items.length);
        anchor.appendChild(sup);
      }

      const handleAction = async (mode, targetItem = first) => {
        const entry = this.getCachedIndex(filePath);
        if (!entry) return;
        const fig = entry.index.figures[targetItem.figIndex];
        if (!fig) return;
        if (mode === "float") {
          this.openFloatWindow(entry.index.figures, fig.index, filePath, anchor, items);
        } else if (mode === "hover") {
          this.openInHoverEditor(fig, filePath, anchor);
        } else if (mode === "lightbox") {
          this.openLightbox(entry.index.figures, fig.index, filePath);
        } else {
          await this.openSidecarView();
          for (const lf of this.getSidecarLeaves()) {
            if (lf.view instanceof FigureSidecarView) {
              lf.view.focusFigure(fig.index);
            }
          }
        }
      };

      anchor.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
      });

      anchor.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.hideHoverTip();
        const mode = e.altKey
          ? this.settings.badgeClickAction === "float"
            ? "sidecar"
            : "float"
          : this.settings.badgeClickAction;
        void handleAction(mode, first);
      });

      anchor.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.hideHoverTip();
        const entry = this.getCachedIndex(filePath);
        if (!entry) return;
        const menu = new Menu();
        if (items.length > 1) {
          for (const it of items) {
            menu.addItem((mi) =>
              mi.setTitle(`查看：${it.caption}`).setIcon("image").onClick(() => void handleAction("float", it))
            );
          }
          menu.addSeparator();
        }
        const fig = entry.index.figures[first.figIndex];
        if (!fig) return;
        menu.addItem((item) =>
          item.setTitle("打开常驻悬浮图窗（可拖/调大小）").setIcon("popup-open").onClick(() => void handleAction("float", first))
        );
        menu.addItem((item) =>
          item.setTitle("在右侧伴读图板定位").setIcon("images").onClick(() => void handleAction("sidecar", first))
        );
        menu.addItem((item) =>
          item.setTitle("在 Hover Editor 悬浮窗打开").setIcon("external-link").onClick(() => void handleAction("hover", first))
        );
        menu.addItem((item) =>
          item.setTitle("全屏灯箱放大查看").setIcon("maximize").onClick(() => void handleAction("lightbox", first))
        );
        menu.addItem((item) =>
          item.setTitle("置顶对比 / 取消置顶").setIcon("pin").onClick(() => {
            this.togglePin(filePath, fig.index);
            this.refreshAllSidecarViews(true);
          })
        );
        menu.showAtMouseEvent(e);
      });

      anchor.addEventListener("mouseenter", () => {
        const entry = this.getCachedIndex(filePath);
        const fig = entry?.index?.figures?.[first.figIndex];
        if (fig) this.showHoverTip(anchor, fig, filePath, items.length);
      });
      anchor.addEventListener("mouseleave", () => this.hideHoverTip());

      return anchor;
    }

    createBadgeGroupElement(filePath, items, isHeadingBar = false) {
      const wrap = document.createElement("span");
      wrap.className = "fsc-line-end-badges" + (isHeadingBar ? " is-heading-bar" : "");
      for (const item of items) {
        wrap.appendChild(this.createBadgeElement(filePath, [item], false, items));
      }
      return wrap;
    }

    createBadgeElement(filePath, items, isActive, siblingItems = null) {
      const first = items[0];
      const relatedItems = Array.isArray(siblingItems) && siblingItems.length > 0 ? siblingItems : items;
      const badge = document.createElement("span");
      badge.className = "fsc-inline-badge" + (first.isFallback ? " is-fallback" : "") + (isActive ? " is-active" : "");
      badge.setAttribute("role", "button");
      badge.setAttribute("tabindex", "-1");
      badge.setAttribute("aria-label", first.caption);
      badge.title = items.map((x) => x.caption).join(" / ");
      badge.appendChild(document.createTextNode(first.figLabel));
      if (items.length > 1) {
        const cnt = document.createElement("span");
        cnt.className = "fsc-inline-badge-count";
        cnt.textContent = `+${items.length - 1}`;
        badge.appendChild(cnt);
      }

      const handleAction = async (mode) => {
        const entry = this.getCachedIndex(filePath);
        if (!entry) return;
        const fig = entry.index.figures[first.figIndex];
        if (!fig) return;
        if (mode === "float") {
          this.openFloatWindow(entry.index.figures, fig.index, filePath, badge, relatedItems);
        } else if (mode === "hover") {
          this.openInHoverEditor(fig, filePath, badge);
        } else if (mode === "lightbox") {
          this.openLightbox(entry.index.figures, fig.index, filePath);
        } else {
          await this.openSidecarView();
          for (const lf of this.getSidecarLeaves()) {
            if (lf.view instanceof FigureSidecarView) {
              lf.view.focusFigure(fig.index);
            }
          }
        }
      };

      badge.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
      });

      badge.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.hideHoverTip();
        const mode = e.altKey
          ? this.settings.badgeClickAction === "float"
            ? "sidecar"
            : "float"
          : this.settings.badgeClickAction;
        void handleAction(mode);
      });

      badge.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.hideHoverTip();
        const entry = this.getCachedIndex(filePath);
        if (!entry) return;
        const fig = entry.index.figures[first.figIndex];
        if (!fig) return;
        const menu = new Menu();
        menu.addItem((item) =>
          item.setTitle("打开常驻悬浮图窗（可拖/调大小）").setIcon("popup-open").onClick(() => void handleAction("float"))
        );
        menu.addItem((item) =>
          item.setTitle("在右侧伴读图板定位").setIcon("images").onClick(() => void handleAction("sidecar"))
        );
        menu.addItem((item) =>
          item.setTitle("在 Hover Editor 悬浮窗打开").setIcon("external-link").onClick(() => void handleAction("hover"))
        );
        menu.addItem((item) =>
          item.setTitle("全屏灯箱放大查看").setIcon("maximize").onClick(() => void handleAction("lightbox"))
        );
        menu.addItem((item) =>
          item.setTitle("置顶对比 / 取消置顶").setIcon("pin").onClick(() => {
            this.togglePin(filePath, fig.index);
            this.refreshAllSidecarViews(true);
          })
        );
        menu.showAtMouseEvent(e);
      });

      badge.addEventListener("mouseenter", () => {
        const entry = this.getCachedIndex(filePath);
        const fig = entry?.index?.figures?.[first.figIndex];
        if (fig) this.showHoverTip(badge, fig, filePath);
      });
      badge.addEventListener("mouseleave", () => this.hideHoverTip());

      return badge;
    }

    refreshAllInlineBadges(targetPath = null) {
      this.app.workspace.iterateAllLeaves((leaf) => {
        if (leaf.isDeferred) return;
        const mv = leaf.view;
        if (!(mv instanceof MarkdownView)) return;
        if (targetPath && mv.file?.path !== targetPath) return;
        if (mv.editor?.cm) {
          // 通过显式 StateEffect 触发 CM6 重建，避免与光标/选区事务混淆
          mv.editor.cm.dispatch({ effects: fscForceRebuildEffect.of(null) });
        }
        if (mv.previewMode?.rerender) {
          mv.previewMode.rerender(true);
        }
      });
    }

    buildCm6Extension() {
      const plugin = this;
      return ViewPlugin.fromClass(
        class {
          constructor(view) {
            this.dirty = false;
            this.decorations = this.build(view, false);
          }

          update(update) {
            const forced = update.transactions.some((tr) =>
              tr.effects.some((e) => e.is(fscForceRebuildEffect))
            );
            if (update.docChanged) {
              // 编辑/回车/缩进/重排期间绝不用过期旧行号重画，直接随 CM6 变更映射平移
              this.decorations = this.decorations.map(update.changes);
              this.dirty = true;
              return;
            }
            if (forced) {
              this.dirty = false;
              this.decorations = this.build(update.view, true);
              return;
            }
            if (update.viewportChanged && !this.dirty) {
              this.decorations = this.build(update.view, false);
            }
          }

          build(view, forceRefreshCache = false) {
            const builder = new RangeSetBuilder();
            if (!plugin.settings.enableInlineBadges) return builder.finish();

            const mdLeaf = plugin.findMarkdownLeafForCmView(view);
            const filePath = mdLeaf?.view?.file?.path;
            if (!filePath) return builder.finish();

            let entry = plugin.getCachedIndex(filePath);
            if (!entry || forceRefreshCache) {
              entry = plugin.setCachedIndex(filePath, view.state.doc.toString());
            }
            if (!entry || entry.index.figures.length === 0) return builder.finish();

            const posMode = plugin.settings.badgePosition || "gutter";
            const doc = view.state.doc;
            const processedLines = new Set();

            if (posMode === "heading") {
              const headingLineToItems = new Map();
              for (const fig of entry.index.figures) {
                const hl = fig.headingLine;
                if (!headingLineToItems.has(hl)) headingLineToItems.set(hl, []);
                headingLineToItems.get(hl).push({
                  figIndex: fig.index,
                  figLabel: fig.figLabel,
                  caption: fig.caption,
                  line: hl,
                  isFallback: false,
                });
              }

              for (const { from, to } of view.visibleRanges) {
                const startLine = doc.lineAt(from).number;
                const endLine = doc.lineAt(to).number;
                for (let ln = startLine; ln <= endLine; ln++) {
                  if (processedLines.has(ln)) continue;
                  processedLines.add(ln);
                  const items = headingLineToItems.get(ln);
                  if (!items || items.length === 0) continue;
                  const lineInfo = doc.line(ln);
                  if (!HEADING_RE.test(lineInfo.text)) continue;
                  items.sort((a, b) => a.figIndex - b.figIndex);
                  builder.add(
                    lineInfo.to,
                    lineInfo.to,
                    Decoration.widget({
                      widget: new FigureBadgeGroupWidget(plugin, filePath, items, true),
                      side: 1,
                    })
                  );
                }
              }
              return builder.finish();
            }

            const lineToAnchors = entry.index.lineToAnchors;

            for (const { from, to } of view.visibleRanges) {
              const startLine = doc.lineAt(from).number;
              const endLine = doc.lineAt(to).number;
              for (let ln = startLine; ln <= endLine; ln++) {
                if (processedLines.has(ln)) continue;
                processedLines.add(ln);
                let anchors = lineToAnchors.get(ln);
                if (!anchors || anchors.length === 0) continue;
                if (!plugin.settings.showFallbackBadges) {
                  anchors = anchors.filter((a) => !a.isFallback);
                  if (anchors.length === 0) continue;
                }
                const lineInfo = doc.line(ln);

                if (posMode === "inline") {
                  const groups = groupAnchorsByPosition(anchors);
                  for (const g of groups) {
                    const pos = Math.min(lineInfo.to, lineInfo.from + g.chEnd);
                    builder.add(
                      pos,
                      pos,
                      Decoration.widget({
                        widget: new FigureBadgeWidget(plugin, filePath, g.items, false),
                        side: 1,
                      })
                    );
                  }
                } else {
                  // "gutter"（默认）与 "line-end"：跳过表格行与图片/注释行，避免干扰 Live Preview 表格控件
                  if (
                    /^\s*\|/.test(lineInfo.text) ||
                    IMG_EMBED_RE.test(lineInfo.text) ||
                    GOGOGA_META_RE.test(lineInfo.text)
                  ) {
                    continue;
                  }
                  const uniqMap = new Map();
                  for (const a of anchors) {
                    if (!uniqMap.has(a.figIndex)) uniqMap.set(a.figIndex, a);
                  }
                  const items = Array.from(uniqMap.values()).sort((a, b) => a.figIndex - b.figIndex);
                  if (items.length === 0) continue;
                  builder.add(
                    lineInfo.to,
                    lineInfo.to,
                    Decoration.widget({
                      widget: new FigureBadgeGroupWidget(
                        plugin,
                        filePath,
                        items,
                        HEADING_RE.test(lineInfo.text),
                        posMode === "gutter"
                      ),
                      side: 1,
                    })
                  );
                }
              }
            }
            return builder.finish();
          }
        },
        {
          decorations: (v) => v.decorations,
        }
      );
    }

    findMarkdownLeafForCmView(cmView) {
      let found = null;
      this.app.workspace.iterateAllLeaves((leaf) => {
        if (found) return;
        const mv = leaf.view;
        if (mv instanceof MarkdownView && mv.editor?.cm === cmView) {
          found = leaf;
        }
      });
      return found;
    }

    getListItemOwnText(li) {
      let out = "";
      for (const child of li.childNodes) {
        if (child.nodeType === 3) {
          out += child.nodeValue || "";
        } else if (child.nodeType === 1) {
          const tag = child.tagName;
          if (tag === "UL" || tag === "OL") continue;
          if (child.classList?.contains("fsc-line-end-badges") || child.classList?.contains("fsc-inline-badge") || child.classList?.contains("fsc-gutter-anchor")) {
            continue;
          }
          out += child.textContent || "";
        }
      }
      return out.trim();
    }

    appendGroupToListItem(li, groupEl) {
      const subList = Array.from(li.children).find((c) => c.tagName === "UL" || c.tagName === "OL");
      const firstP = Array.from(li.children).find((c) => c.tagName === "P");
      if (firstP && (!subList || firstP.compareDocumentPosition(subList) & Node.DOCUMENT_POSITION_FOLLOWING)) {
        firstP.appendChild(groupEl);
      } else if (subList) {
        li.insertBefore(groupEl, subList);
      } else {
        li.appendChild(groupEl);
      }
    }

    processReadingViewElement(el, ctx) {
      if (!this.settings.enableInlineBadges) return;
      const sourcePath = ctx?.sourcePath;
      if (!sourcePath) return;
      const info = ctx.getSectionInfo ? ctx.getSectionInfo(el) : null;
      if (!info) return;

      const entry = this.getCachedIndex(sourcePath);
      if (!entry || entry.index.figures.length === 0) return;

      // 防止重复注入
      if (el.querySelector(".fsc-inline-badge, .fsc-line-end-badges, .fsc-gutter-anchor")) return;

      const posMode = this.settings.badgePosition || "gutter";
      const startLn = info.lineStart + 1;
      const endLn = info.lineEnd + 1;

      if (posMode === "heading") {
        const headingEl = el.querySelector("h1, h2, h3, h4, h5, h6");
        if (!headingEl) return;
        const items = entry.index.figures
          .filter((f) => f.headingLine >= startLn && f.headingLine <= endLn)
          .sort((a, b) => a.index - b.index)
          .map((f) => ({
            figIndex: f.index,
            figLabel: f.figLabel,
            caption: f.caption,
            line: f.headingLine,
            isFallback: false,
          }));
        if (items.length === 0) return;
        headingEl.appendChild(this.createBadgeGroupElement(sourcePath, items, true));
        return;
      }

      const { lineToAnchors } = entry.index;

      if (posMode === "gutter" || posMode === "line-end") {
        // 跳过纯表格块，避免破坏表格布局
        if (el.querySelector("table") && !el.querySelector("p, li, h1, h2, h3, h4, h5, h6")) {
          return;
        }
        const byLine = new Map();
        for (let ln = startLn; ln <= endLn; ln++) {
          const arr = lineToAnchors.get(ln);
          if (!arr || arr.length === 0) continue;
          const uniqMap = new Map();
          for (const a of arr) {
            if (!this.settings.showFallbackBadges && a.isFallback) continue;
            if (!uniqMap.has(a.figIndex)) uniqMap.set(a.figIndex, a);
          }
          if (uniqMap.size > 0) {
            byLine.set(
              ln,
              Array.from(uniqMap.values()).sort((a, b) => a.figIndex - b.figIndex)
            );
          }
        }
        if (byLine.size === 0) return;

        const makeEl = (items, isHeading) =>
          posMode === "gutter"
            ? this.createGutterAnchorElement(sourcePath, items, isHeading)
            : this.createBadgeGroupElement(sourcePath, items, isHeading);

        const listItems = Array.from(el.querySelectorAll("li"));
        if (listItems.length > 0) {
          const sourceLines = String(info.text || entry.text || "").split(/\r?\n/);
          for (const [ln, items] of byLine.entries()) {
            const relIdx = ln - startLn;
            let targetLi = listItems.find((li) => {
              const dl = li.getAttribute("data-line");
              return dl !== null && Number(dl) === relIdx;
            });
            if (!targetLi) {
              const rawSrc = (sourceLines[ln - 1] || "")
                .replace(/^\s*(?:>\s*)?(?:\t*[-*+]\s*|\d+[.．、]\s*)/, "")
                .trim();
              const normSrc = normalizeKey(rawSrc).slice(0, 24);
              targetLi = listItems.find((li) => {
                const own = this.getListItemOwnText(li);
                if (!own) return false;
                if (items.some((a) => a.matchedText && own.includes(a.matchedText))) return true;
                return normSrc.length >= 6 && normalizeKey(own).startsWith(normSrc.slice(0, 12));
              });
            }
            if (targetLi) {
              this.appendGroupToListItem(targetLi, makeEl(items, false));
            }
          }
          return;
        }

        // 标题 / 普通段落 / Callout 块
        const mergedMap = new Map();
        for (const items of byLine.values()) {
          for (const a of items) {
            if (!mergedMap.has(a.figIndex)) mergedMap.set(a.figIndex, a);
          }
        }
        const mergedItems = Array.from(mergedMap.values()).sort((a, b) => a.figIndex - b.figIndex);
        if (mergedItems.length === 0) return;

        const headingEl = el.querySelector("h1, h2, h3, h4, h5, h6");
        if (headingEl) {
          headingEl.appendChild(makeEl(mergedItems, true));
          return;
        }
        const paras = Array.from(el.querySelectorAll("p")).filter((p) => !p.closest(".ggi-block"));
        const target = paras.length > 0 ? paras[paras.length - 1] : el;
        target.appendChild(makeEl(mergedItems, false));
        return;
      }

      // 兼容旧版 "inline" 模式：在匹配词后行内插入
      const matchedAnchors = [];
      for (let ln = startLn; ln <= endLn; ln++) {
        const arr = lineToAnchors.get(ln);
        if (!arr) continue;
        for (const a of arr) {
          if (!this.settings.showFallbackBadges && a.isFallback) continue;
          if (!a.matchedText) continue;
          matchedAnchors.push(a);
        }
      }
      if (matchedAnchors.length === 0) return;

      const injectedKeys = new Set();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          if (parent.closest("a, code, pre, .math, .internal-embed, .fsc-inline-badge, .ggi-block")) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });

      const textNodes = [];
      let cur;
      while ((cur = walker.nextNode())) textNodes.push(cur);

      for (const a of matchedAnchors) {
        const key = `${a.figIndex}:${a.matchedText}`;
        if (injectedKeys.has(key)) continue;
        for (const tn of textNodes) {
          const val = tn.nodeValue || "";
          const pos = val.indexOf(a.matchedText);
          if (pos === -1) continue;
          const afterPos = pos + a.matchedText.length;
          const afterNode = tn.splitText(afterPos);
          const badge = this.createBadgeElement(sourcePath, [a], false);
          afterNode.parentNode.insertBefore(badge, afterNode);
          injectedKeys.add(key);
          break;
        }
      }
    }
  }

  module.exports = FigureSidecarPlugin;
} else {
  // Node.js 离线校验导出
  module.exports = {
    parseDocumentFigures,
    bindFiguresToLines,
    buildDocFigureIndex,
    extractTitlePhrases,
    extractLineLead,
  };
}
