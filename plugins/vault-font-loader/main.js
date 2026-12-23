"use strict";

const { Plugin, PluginSettingTab, Setting, Platform, Notice, normalizePath, debounce } = require("obsidian");

const STYLE_ID = "vault-font-loader-styles";
const FONT_EXT_RE = /\.(otf|ttf|woff2?|ttc)$/i;

const KNOWN_FONT_MAP = {
  "sourcehanserifsc-regular.otf": [
    { family: "Source Han Serif SC", weight: 400, style: "normal" },
    { family: "思源宋体", weight: 400, style: "normal" },
    { family: "SourceHanSerifSC-Regular", weight: 400, style: "normal" },
    { family: "Source Han Serif CN", weight: 400, style: "normal" },
  ],
  "sourcehanserifsc-bold.otf": [
    { family: "Source Han Serif SC", weight: 700, style: "normal" },
    { family: "思源宋体", weight: 700, style: "normal" },
    { family: "Source Han Serif CN", weight: 700, style: "normal" },
  ],
  "sourcehanserifsc-light.otf": [
    { family: "Source Han Serif SC", weight: 300, style: "normal" },
    { family: "思源宋体", weight: 300, style: "normal" },
  ],
  "sourcehanserifsc-medium.otf": [
    { family: "Source Han Serif SC", weight: 500, style: "normal" },
    { family: "思源宋体", weight: 500, style: "normal" },
  ],
  "sourcehanserifsc-semibold.otf": [
    { family: "Source Han Serif SC", weight: 600, style: "normal" },
    { family: "思源宋体", weight: 600, style: "normal" },
  ],
  "sourcehanserifsc-heavy.otf": [
    { family: "Source Han Serif SC", weight: 900, style: "normal" },
    { family: "思源宋体", weight: 900, style: "normal" },
  ],
  "gotham.otf": [
    { family: "Gotham", weight: 400, style: "normal" },
  ],
  "formadjrtext-regular-testing.ttf": [
    { family: "Forma DJR Text", weight: 400, style: "normal" },
  ],
  "formadjrdisplay-regular-testing.ttf": [
    { family: "Forma DJR Display", weight: 400, style: "normal" },
  ],
  "formadjrbanner-regular-testing.ttf": [
    { family: "Forma DJR Banner", weight: 400, style: "normal" },
  ],
  "manifoldextendedcf-bold.otf": [
    { family: "Manifold Extended CF", weight: 400, style: "normal" },
    { family: "Manifold Extended CF", weight: 700, style: "normal" },
  ],
  "lxgwwenkai-regular.ttf": [
    { family: "LXGW WenKai", weight: 400, style: "normal" },
    { family: "霞鹜文楷", weight: 400, style: "normal" },
  ],
  "hanamina.ttf": [
    { family: "HanaMinA", weight: 400, style: "normal" },
  ],
  "hanaminb.ttf": [
    { family: "HanaMinB", weight: 400, style: "normal" },
  ],
};

function inferFontSpec(fileName) {
  const lower = fileName.toLowerCase();
  if (KNOWN_FONT_MAP[lower]) {
    return KNOWN_FONT_MAP[lower];
  }
  const base = fileName.replace(FONT_EXT_RE, "");
  let weight = 400;
  let style = "normal";
  if (/italic|oblique/i.test(base)) style = "italic";
  if (/thin/i.test(base)) weight = 100;
  else if (/extralight|ultralight/i.test(base)) weight = 200;
  else if (/light/i.test(base)) weight = 300;
  else if (/medium/i.test(base)) weight = 500;
  else if (/semibold|demibold/i.test(base)) weight = 600;
  else if (/extrabold|ultrabold/i.test(base)) weight = 800;
  else if (/bold/i.test(base)) weight = 700;
  else if (/black|heavy/i.test(base)) weight = 900;

  const cleanFamily = base
    .replace(/[-_ ](Thin|ExtraLight|UltraLight|Light|Regular|Medium|SemiBold|DemiBold|Bold|ExtraBold|UltraBold|Black|Heavy|Italic|Oblique|Testing)+/gi, " ")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || base;

  return [{ family: cleanFamily, weight, style }];
}

class VaultFontLoaderPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({ fontsFolder: "Fonts", mobileOnly: true }, await this.loadData());
    this.loadedCount = 0;

    this.addCommand({
      id: "reload-vault-fonts",
      name: "Reload Fonts from Vault",
      callback: async () => {
        await this.applyFonts();
        new Notice(`Vault Font Loader: 已重新加载 ${this.loadedCount} 条字体规则`);
      },
    });

    this.addSettingTab(new VaultFontLoaderSettingTab(this.app, this));

    this.app.workspace.onLayoutReady(() => {
      void this.applyFonts();
    });

    const debouncedReload = debounce(() => {
      void this.applyFonts();
    }, 800, true);

    const onVaultChange = (file) => {
      const folder = normalizePath(this.settings.fontsFolder || "Fonts");
      if (file && file.path && (file.path === folder || file.path.startsWith(folder + "/"))) {
        debouncedReload();
      }
    };
    this.registerEvent(this.app.vault.on("create", onVaultChange));
    this.registerEvent(this.app.vault.on("delete", onVaultChange));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      onVaultChange(file);
      onVaultChange({ path: oldPath });
    }));

    this.registerEvent(this.app.workspace.on("window-open", (_win, win) => {
      if (win && win.document && this._lastCss) {
        this.injectCssToDoc(win.document, this._lastCss);
      }
    }));
  }

  onunload() {
    this.removeCssFromAllDocs();
  }

  async listFontFiles(folderPath) {
    const adapter = this.app.vault.adapter;
    const norm = normalizePath(folderPath);
    if (!(await adapter.exists(norm))) return [];
    const results = [];
    const walk = async (dir) => {
      const listed = await adapter.list(dir);
      for (const f of listed.files || []) {
        if (FONT_EXT_RE.test(f)) results.push(f);
      }
      for (const sub of listed.folders || []) {
        await walk(sub);
      }
    };
    await walk(norm);
    return results.sort();
  }

  async applyFonts() {
    if (this.settings.mobileOnly && !Platform.isMobile) {
      this._lastCss = "";
      this.loadedCount = 0;
      this.removeCssFromAllDocs();
      return;
    }

    const folder = this.settings.fontsFolder || "Fonts";
    let files = [];
    try {
      files = await this.listFontFiles(folder);
    } catch (e) {
      console.error("[Vault Font Loader] Failed to list fonts:", e);
      return;
    }

    const rules = [];
    for (const filePath of files) {
      const resUrl = this.app.vault.adapter.getResourcePath(normalizePath(filePath));
      if (!resUrl) continue;
      const escapedUrl = String(resUrl).replace(/\\/g, "\\\\").replace(/"/g, "%22");
      const fileName = filePath.split("/").pop() || filePath;
      const specs = inferFontSpec(fileName);
      for (const spec of specs) {
        const fam = spec.family.replace(/'/g, "\\'");
        rules.push(
          `@font-face {\n` +
          `  font-family: '${fam}';\n` +
          `  src: url("${escapedUrl}");\n` +
          `  font-weight: ${spec.weight};\n` +
          `  font-style: ${spec.style};\n` +
          `  font-display: swap;\n` +
          `}`
        );
      }
    }

    this.loadedCount = rules.length;
    this._lastCss = rules.join("\n");
    this.injectCssToDoc(document, this._lastCss);
  }

  injectCssToDoc(doc, css) {
    if (!doc || !doc.head) return;
    let el = doc.getElementById(STYLE_ID);
    if (!css) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = doc.createElement("style");
      el.id = STYLE_ID;
      doc.head.appendChild(el);
    }
    el.textContent = css;
  }

  removeCssFromAllDocs() {
    const el = document.getElementById(STYLE_ID);
    if (el) el.remove();
  }
}

class VaultFontLoaderSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Vault Font Loader" });

    new Setting(containerEl)
      .setName("字体文件夹路径")
      .setDesc("从库内该目录加载 .otf / .ttf / .woff2 字体（不转 Base64，移动端零内存膨胀）")
      .addText((text) =>
        text
          .setPlaceholder("Fonts")
          .setValue(this.plugin.settings.fontsFolder)
          .onChange(async (val) => {
            this.plugin.settings.fontsFolder = val.trim() || "Fonts";
            await this.plugin.saveData(this.plugin.settings);
            await this.plugin.applyFonts();
          })
      );

    new Setting(containerEl)
      .setName("仅在移动端（iPad / iPhone）注入")
      .setDesc("开启后 Mac 桌面端继续使用系统字体；关闭则在所有设备都从 Fonts/ 加载")
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.mobileOnly).onChange(async (val) => {
          this.plugin.settings.mobileOnly = val;
          await this.plugin.saveData(this.plugin.settings);
          await this.plugin.applyFonts();
        })
      );

    new Setting(containerEl)
      .setName("重新扫描并应用字体")
      .setDesc(`当前已注入 ${this.plugin.loadedCount} 条 @font-face 规则`)
      .addButton((btn) =>
        btn.setButtonText("立即重载").onClick(async () => {
          await this.plugin.applyFonts();
          new Notice(`已重新加载 ${this.plugin.loadedCount} 条字体规则`);
          this.display();
        })
      );
  }
}

module.exports = VaultFontLoaderPlugin;
