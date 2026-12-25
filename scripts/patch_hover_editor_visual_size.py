#!/usr/bin/env python3
"""
Idempotent patch for obsidian-hover-editor (v0.11.31):
1. Full Simplified Chinese localization (settings tab, dropdown options,
   context menus, and command palette names; command IDs untouched).
2. Per-function default size profiles (stored in data.json `sizeProfiles`,
   with `note` mapped to `initialWidth` / `initialHeight`):
   - note     : 笔记 / 链接（默认，70vw × 62vh）
   - omnichat : OmniChat 聊天浮窗（默认 38vw × 82vh）
   - media    : 图片 / PDF / 嵌入预览（默认 58vw × 65vh）
   - other    : 其他功能视图（默认 48vw × 72vh）
   Automatically routes dimensions in `setInitialDimensions()` and `updateLeaves()`
   without overriding manual user resizing.
3. Interactive multi-scenario visual size picker in Hover Editor settings:
   - Scenario tabs to configure each function's default size independently.
   - Proportional mini-screen preview with draggable bottom-right handle and
     live vw/vh + px readout.
   - Dual sliders + vw/vh vs px unit toggle + scenario-appropriate presets.
   - 1:1 full-screen live overlay ("在屏幕上 1:1 拖框定大小") with tailored
     preview content per scenario and one-click save.

Usage:
  python3 "scripts/patch_hover_editor_visual_size.py" --apply
  python3 "scripts/patch_hover_editor_visual_size.py" --check
  python3 "scripts/patch_hover_editor_visual_size.py" --restore
"""

import argparse
import os
import shutil
import sys

PLUGIN_DIR = os.path.join(os.environ.get("OBSIDIAN_VAULT", "."), ".obsidian/plugins/obsidian-hover-editor")
MAIN_JS = os.path.join(PLUGIN_DIR, "main.js")
BACKUP_JS = os.path.join(PLUGIN_DIR, "main.js.bak.20261224")

MARKER_START = "/* HE_VISUAL_SIZE_PATCH_START */"
MARKER_END = "/* HE_VISUAL_SIZE_PATCH_END */"

RUNTIME_MARKER_START = "/* HE_SIZE_PROFILES_RUNTIME_START */"
RUNTIME_MARKER_END = "/* HE_SIZE_PROFILES_RUNTIME_END */"

SEARCH_HOVER_MARKER_START = "/* HE_DISABLE_SEARCH_HOVER_START */"
SEARCH_HOVER_MARKER_END = "/* HE_DISABLE_SEARCH_HOVER_END */"

SEARCH_HOVER_OLD = 'onHoverLink(g){return function(p,...E){return p&&de(p.event,MouseEvent)&&gt(p.event),g.call(this,p,...E)}},onLinkHover(g){return function(p,E,_,S,O,...T){'
SEARCH_HOVER_NEW = (
    '/* HE_DISABLE_SEARCH_HOVER_START */'
    'onHoverLink(g){return function(p,...E){'
    'const _sel=".search-result-container,.search-results-children,.search-result-file-title,.search-result-file-matches,.search-result-file-match,.workspace-leaf-content[data-type=\'search\']";'
    'if(p){if(p.source==="search")return;let _el=p.targetEl&&p.targetEl.closest?p.targetEl:null;if(_el&&_el.closest(_sel))return;let _et=p.event&&p.event.target;let _ec=_et&&(_et.closest?_et:_et.parentElement);if(_ec&&_ec.closest&&_ec.closest(_sel))return}'
    'return p&&de(p.event,MouseEvent)&&gt(p.event),g.call(this,p,...E)}},'
    'onLinkHover(g){return function(p,E,_,S,O,...T){'
    'const _sel=".search-result-container,.search-results-children,.search-result-file-title,.search-result-file-matches,.search-result-file-match,.workspace-leaf-content[data-type=\'search\']";'
    'if(E&&E.closest&&E.closest(_sel))return;'
    '/* HE_DISABLE_SEARCH_HOVER_END */'
)

UPDATE_LEAVES_OLD = 'this.hoverEl.setAttribute("data-leaf-count",o.toString())}'
UPDATE_LEAVES_NEW = 'this.hoverEl.setAttribute("data-leaf-count",o.toString()),this._heApplyProfileDimensions&&this._heApplyProfileDimensions(this._heResolveProfile(),!1)}'

SET_DIM_OLD = 'setInitialDimensions(){this.hoverEl.style.height=this.plugin.settings.initialHeight,this.hoverEl.style.width=this.plugin.settings.initialWidth}'

SET_DIM_NEW = (
    '/* HE_SIZE_PROFILES_RUNTIME_START */'
    '_heProfileDefaults(){return{note:{width:this.plugin.settings.initialWidth||"70vw",height:this.plugin.settings.initialHeight||"62vh"},omnichat:{width:"38vw",height:"82vh"},media:{width:"58vw",height:"65vh"},other:{width:"48vw",height:"72vh"}}}'
    '_heGetProfileSize(p){let d=this._heProfileDefaults();if(p==="note"||!p)return d.note;let sp=this.plugin.settings&&this.plugin.settings.sizeProfiles&&this.plugin.settings.sizeProfiles[p];return{width:(sp&&sp.width)||d[p].width,height:(sp&&sp.height)||d[p].height}}'
    '_heResolveProfile(){if(this._heForceProfile)return this._heForceProfile;let types=[];try{this.rootSplit&&this.plugin.app.workspace.iterateLeaves(lf=>{let t="";try{t=(lf.view&&typeof lf.view.getViewType=="function"&&lf.view.getViewType())||(lf.getViewState&&lf.getViewState().type)||""}catch(_e){}if(t&&t!=="empty")types.push(t)},this.rootSplit)}catch(_e){}if(types.some(t=>t==="aibrowser-chat-view"||t==="aibrowser-chat-split-view"))return"omnichat";if(types.some(t=>t==="image"||t==="pdf"||t==="audio"||t==="video"))return"media";if(types.some(t=>t==="markdown")){try{let el=this.targetEl;if(el&&(el.matches&&el.matches("img,.image-embed,.pdf-embed,.media-embed")||el.closest&&el.closest(".image-embed,.pdf-embed")))return"media"}catch(_e){}return"note"}if(types.length>0)return"other";try{let el=this.targetEl;if(el&&(el.matches&&el.matches("img,.image-embed,.pdf-embed,.media-embed")||el.closest&&el.closest(".image-embed,.pdf-embed")))return"media"}catch(_e){}return"note"}'
    '_heApplyProfileDimensions(p,force){if(!this.hoverEl)return;if(this._heUserResized&&!force)return;let prof=p||"note";if(!force&&this._heAppliedProfile===prof)return;let dim=this._heGetProfileSize(prof);this.hoverEl.style.width=dim.width,this.hoverEl.style.height=dim.height,this._heAppliedProfile=prof,this.hoverEl.setAttribute("data-he-profile",prof);if(this.hoverEl.isConnected&&prof!=="note"){window.requestAnimationFrame(()=>{try{if(!this.hoverEl||!this.hoverEl.isConnected)return;let r=this.hoverEl.getBoundingClientRect(),vw=window.innerWidth||1440,vh=window.innerHeight||900;if(r.right>vw-12)this.hoverEl.style.left=Math.max(12,vw-r.width-16)+"px";if(r.bottom>vh-12)this.hoverEl.style.top=Math.max(40,vh-r.height-16)+"px"}catch(_e){}})}}'
    'setInitialDimensions(){if(!this._heResizeBound&&this.hoverEl){this._heResizeBound=!0;this.hoverEl.addEventListener("pointerdown",ev=>{try{ev.target&&ev.target.closest&&ev.target.closest(".resize-handle")&&(this._heUserResized=!0)}catch(_e){}},{passive:!0})}this._heApplyProfileDimensions(this._heResolveProfile(),!0)}'
    '/* HE_SIZE_PROFILES_RUNTIME_END */'
)

TARGET_SNIPPET = (
    'new te.Setting(o).setName("Initial popover width").setDesc("Enter any valid CSS unit")'
    '.addText(l=>{l.setPlaceholder(this.plugin.settings.initialWidth),l.inputEl.type="text",'
    'l.setValue(this.plugin.settings.initialWidth),l.onChange(async v=>{v=Vn(v)||rn.initialWidth,'
    'this.plugin.settings.initialWidth=v,this.plugin.saveSettings()})}),'
    'new te.Setting(o).setName("Initial popover height").setDesc("Enter any valid CSS unit")'
    '.addText(l=>{l.setPlaceholder(String(this.plugin.settings.initialHeight)),l.inputEl.type="text",'
    'l.setValue(String(this.plugin.settings.initialHeight)),l.onChange(async v=>{v=Vn(v)||rn.initialHeight,'
    'this.plugin.settings.initialHeight=v,this.plugin.saveSettings()})})'
)

ZH_REPLACEMENTS = [
    (
        'Za={preview:"Reading view",source:"Editing view",match:"Match current view"}',
        'Za={preview:"阅读视图",source:"编辑视图",match:"跟随当前视图"}',
    ),
    (
        'Ja={onMove:"On drag or resize",always:"Always"}',
        'Ja={onMove:"拖动或调整大小后自动固定",always:"打开即始终固定"}',
    ),
    ('setName("Default Mode")', 'setName("默认打开模式")'),
    ('setName("Auto Pin")', 'setName("自动固定浮窗")'),
    ('setName("Trigger hover preview on embeds")', 'setName("悬停嵌入内容时触发悬浮预览")'),
    (
        'setDesc("Allow hover preview to trigger when hovering over any type of rendered embed such as images or block references")',
        'setDesc("鼠标悬停在图片、块引用等任意已渲染的嵌入内容上时，允许触发悬浮编辑器")',
    ),
    ('setName("Trigger hover preview on sub-heading links")', 'setName("悬停标题链接时触发悬浮预览")'),
    (
        'setDesc("Use hover editor for links to subheadings, instead of the built-in preview/editor")',
        'setDesc("指向子标题的链接使用 Hover Editor 打开，替代系统自带预览")',
    ),
    ('setName("Trigger hover preview on block links")', 'setName("悬停块链接时触发悬浮预览")'),
    (
        'setDesc("Use hover editor for links to blocks, instead of the built-in preview/editor")',
        'setDesc("指向文本块的链接使用 Hover Editor 打开，替代系统自带预览")',
    ),
    ('setName("Trigger hover preview on footnotes")', 'setName("悬停脚注时触发悬浮预览")'),
    (
        'setDesc("Use hover editor for footnotes, instead of the built-in preview/editor")',
        'setDesc("脚注链接使用 Hover Editor 打开，替代系统自带预览")',
    ),
    ('setName("Auto Focus")', 'setName("自动聚焦浮窗")'),
    (
        'setDesc("Set the hover editor as the active pane when opened")',
        'setDesc("打开悬浮编辑器时自动将其设为当前活动窗口")',
    ),
    ('setName("Minimize downwards")', 'setName("向下最小化收起")'),
    (
        'setDesc("When double clicking to minimize, the window will roll down instead of rolling up")',
        'setDesc("双击标题栏最小化时，窗口向下折叠而非向上卷起")',
    ),
    ('setName("Snap to edges")', 'setName("拖至屏幕边缘自动贴靠")'),
    (
        'setDesc(`Quickly arrange popovers by dragging them to the edges of the screen. The left and right edges \n'
        '        will maximize the popover vertically. The top edge will maximize the popover to fill the entire \n'
        '        screen. Dragging the popovers away from the edges will restore the popver to its original size.`)',
        'setDesc("将浮窗拖至屏幕边缘即可快速排版：左右边缘纵向最大化，顶部边缘全屏最大化；拖离边缘后自动恢复原始大小")',
    ),
    ('setName("Show view header by default")', 'setName("默认显示视图标题栏")'),
    (
        'setDesc(`Show the view header by default when triggering a hover editor.\n'
        '         When disabled, view headers will only show if you click the view header icon to the left of the minimize button.`)',
        'setDesc("触发悬浮编辑器时默认显示笔记自带的顶部操作栏；关闭后仅在点击最小化按钮左侧的视图栏图标时才显示")',
    ),
    ('setName("Click to zoom image")', 'setName("按住放大图片")'),
    (
        'setDesc(`Click and hold an image within a hover editor to temporarily maximize the popover and image to fill the entire viewport. \n'
        '        On mouse up, the hover editor will restore to its original size.`)',
        'setDesc("在悬浮编辑器内按住图片不放可临时将浮窗与图片放大至全屏，松开鼠标后恢复原大小")',
    ),
    ('setName("Hover Trigger Delay (ms)")', 'setName("悬停触发延迟（毫秒）")'),
    (
        'setDesc("How long to wait before showing a Hover Editor when hovering over a link")',
        'setDesc("鼠标悬停在链接上后，等待多久再弹出悬浮编辑器")',
    ),
    ('setName("Hover Close Delay (ms)")', 'setName("移出关闭延迟（毫秒）")'),
    (
        'setDesc("How long to wait before closing a Hover Editor once the mouse leaves")',
        'setDesc("鼠标移出悬浮编辑器后，等待多久再自动关闭")',
    ),
    ('setTitle("Dock Hover Editor to workspace")', 'setTitle("将悬浮编辑器停靠到工作区")'),
    ('setTitle("Open in Hover Editor")', 'setTitle("在悬浮编辑器中打开")'),
    ('setTitle("Convert to Hover Editor")', 'setTitle("转换为悬浮编辑器")'),
    ('name:"Toggle bouncing popovers"', 'name:"切换悬浮窗弹跳提醒"'),
    ('name:"Open new Hover Editor"', 'name:"新建悬浮编辑器"'),
    ('name:"Open link under cursor in new Hover Editor"', 'name:"在悬浮编辑器中打开光标处链接"'),
    ('name:"Open current file in new Hover Editor"', 'name:"在悬浮编辑器中打开当前笔记"'),
    ('name:"Convert active pane to Hover Editor"', 'name:"将当前标签页转换为悬浮编辑器"'),
    ('name:"Dock active Hover Editor to workspace"', 'name:"将当前悬浮编辑器停靠到工作区"'),
    ('name:"Restore active Hover Editor"', 'name:"还原当前悬浮编辑器"'),
    ('name:"Minimize active Hover Editor"', 'name:"最小化当前悬浮编辑器"'),
    (
        'name:`Snap active Hover Editor to ${o}`',
        'name:`将当前悬浮编辑器贴靠至${{left:"左侧",right:"右侧",viewport:"全屏"}[o]||o}`',
    ),
]

PATCHED_SNIPPET = r'''/* HE_VISUAL_SIZE_PATCH_START */
(()=>{
const _hePlugin=this.plugin;
const _heWinW=()=>Math.max(320,window.innerWidth||1440);
const _heWinH=()=>Math.max(320,window.innerHeight||900);
const _heClamp=(n,min,max)=>Math.max(min,Math.min(max,n));

const _heProfileMeta=[
  {id:"note",label:"笔记 / 链接",desc:"悬停双链、虚拟链接、标题与普通笔记（默认）",defW:"70vw",defH:"62vh",presets:[{label:"小巧",w:40,h:45},{label:"适中",w:56,h:55},{label:"大图表格",w:70,h:62},{label:"超大",w:85,h:78}]},
  {id:"omnichat",label:"OmniChat 聊天",desc:"右上角快捷按钮以悬浮窗打开的 AI 对话",defW:"38vw",defH:"82vh",presets:[{label:"窄条",w:30,h:78},{label:"标准侧窗",w:38,h:82},{label:"宽屏对话",w:48,h:84},{label:"大窗阅读",w:62,h:86}]},
  {id:"media",label:"图片 / PDF",desc:"悬停图片、PDF 文档及嵌入内容预览",defW:"58vw",defH:"65vh",presets:[{label:"紧凑",w:42,h:48},{label:"常规",w:58,h:65},{label:"大图",w:74,h:78},{label:"全幅",w:88,h:86}]},
  {id:"other",label:"其他功能视图",desc:"大纲、搜索、白板等非 Markdown 插件视图",defW:"48vw",defH:"72vh",presets:[{label:"小窗",w:36,h:60},{label:"标准",w:48,h:72},{label:"宽窗",w:64,h:76},{label:"大屏",w:80,h:82}]}
];
const _heEnsureProfiles=()=>{
  if(!_hePlugin.settings.sizeProfiles||typeof _hePlugin.settings.sizeProfiles!=="object"){
    _hePlugin.settings.sizeProfiles={};
  }
  for(const m of _heProfileMeta){
    if(m.id==="note") continue;
    if(!_hePlugin.settings.sizeProfiles[m.id]){
      _hePlugin.settings.sizeProfiles[m.id]={width:m.defW,height:m.defH};
    }
  }
};
_heEnsureProfiles();

let _heActiveProfile="note";
const _heGetActiveMeta=()=>_heProfileMeta.find(m=>m.id===_heActiveProfile)||_heProfileMeta[0];
const _heGetDim=(pid)=>{
  if(pid==="note") return {width:_hePlugin.settings.initialWidth||"70vw",height:_hePlugin.settings.initialHeight||"62vh"};
  _heEnsureProfiles();
  const m=_heProfileMeta.find(x=>x.id===pid)||_heProfileMeta[0];
  const sp=_hePlugin.settings.sizeProfiles[pid]||{};
  return {width:sp.width||m.defW,height:sp.height||m.defH};
};
const _heSetDim=(pid,w,h)=>{
  if(pid==="note"){
    _hePlugin.settings.initialWidth=w;
    _hePlugin.settings.initialHeight=h;
  }else{
    _heEnsureProfiles();
    _hePlugin.settings.sizeProfiles[pid]={width:w,height:h};
  }
};

const _heParse=(raw,axis)=>{
  const s=String(raw||"").trim().toLowerCase();
  const base=axis==="w"?_heWinW():_heWinH();
  const m=s.match(/^([0-9]+(?:\.[0-9]+)?)\s*(vw|vh|%|px)?$/);
  if(!m) return {pct:axis==="w"?70:62,px:Math.round(base*(axis==="w"?0.7:0.62)),unit:axis==="w"?"vw":"vh"};
  const num=parseFloat(m[1]);
  const unit=m[2]||"px";
  if(unit==="px"){
    const pct=_heClamp(Math.round((num/base)*100),15,98);
    return {pct,px:Math.round(num),unit:"px"};
  }
  const pct=_heClamp(Math.round(num),15,98);
  return {pct,px:Math.round(base*pct/100),unit:unit==="%"?"%":(axis==="w"?"vw":"vh")};
};

let _heWInput=null,_heHInput=null,_heSyncUI=()=>{};
new te.Setting(o).setName("默认浮窗宽度（当前场景）").setDesc("支持 vw / vh / % / px，与下方所选场景及可视化面板双向同步").addText(l=>{
  _heWInput=l.inputEl;
  l.setPlaceholder(_heGetDim(_heActiveProfile).width);
  l.inputEl.type="text";
  l.setValue(_heGetDim(_heActiveProfile).width);
  l.onChange(async v=>{
    const d=_heGetDim(_heActiveProfile);
    v=Vn(v)||d.width;
    _heSetDim(_heActiveProfile,v,d.height);
    await _hePlugin.saveSettings();
    _heSyncUI(false);
  });
});
new te.Setting(o).setName("默认浮窗高度（当前场景）").setDesc("支持 vw / vh / % / px，与下方所选场景及可视化面板双向同步").addText(l=>{
  _heHInput=l.inputEl;
  l.setPlaceholder(String(_heGetDim(_heActiveProfile).height));
  l.inputEl.type="text";
  l.setValue(String(_heGetDim(_heActiveProfile).height));
  l.onChange(async v=>{
    const d=_heGetDim(_heActiveProfile);
    v=Vn(v)||d.height;
    _heSetDim(_heActiveProfile,d.width,v);
    await _hePlugin.saveSettings();
    _heSyncUI(false);
  });
});

if(!document.getElementById("he-visual-size-style")){
  const st=document.createElement("style");
  st.id="he-visual-size-style";
  st.textContent=`
.he-vs-card{margin:4px 0 18px;padding:14px 16px;border-radius:var(--radius-m,10px);border:1px solid var(--background-modifier-border);background:var(--background-secondary);display:flex;flex-direction:column;gap:12px;}
.he-vs-tabs{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding-bottom:8px;border-bottom:1px solid var(--background-modifier-border);}
.he-vs-tab{border:1px solid var(--background-modifier-border)!important;background:var(--background-primary)!important;color:var(--text-muted)!important;border-radius:8px!important;padding:4px 10px!important;font-size:12px!important;height:28px!important;cursor:pointer;box-shadow:none!important;display:inline-flex;align-items:center;gap:6px;}
.he-vs-tab:hover{border-color:var(--interactive-accent)!important;color:var(--text-normal)!important;}
.he-vs-tab.is-active{border-color:var(--interactive-accent)!important;background:var(--interactive-accent)!important;color:var(--text-on-accent)!important;}
.he-vs-tab-dim{font-size:10.5px;opacity:0.82;font-family:var(--font-monospace);}
.he-vs-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}
.he-vs-title{font-size:12.5px;color:var(--text-muted);display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.he-vs-badge{font-size:11px;padding:2px 8px;border-radius:999px;background:var(--background-primary);border:1px solid var(--background-modifier-border);color:var(--text-muted);font-family:var(--font-monospace);}
.he-vs-unit-wrap{display:inline-flex;border:1px solid var(--background-modifier-border);border-radius:7px;overflow:hidden;background:var(--background-primary);}
.he-vs-unit-btn{border:none!important;box-shadow:none!important;background:transparent!important;color:var(--text-muted)!important;padding:3px 9px!important;font-size:11.5px!important;height:24px!important;cursor:pointer;border-radius:0!important;}
.he-vs-unit-btn.is-active{background:var(--interactive-accent)!important;color:var(--text-on-accent)!important;}
.he-vs-stage-wrap{display:flex;justify-content:center;padding:2px 0;}
.he-vs-stage{position:relative;width:100%;max-width:440px;border-radius:9px;border:1px solid var(--background-modifier-border);background:var(--background-primary);overflow:hidden;box-shadow:inset 0 0 0 1px rgba(128,128,128,0.06);user-select:none;touch-action:none;}
.he-vs-mock-bar{height:18px;background:var(--background-secondary-alt,var(--background-secondary));border-bottom:1px solid var(--background-modifier-border);display:flex;align-items:center;gap:4px;padding:0 8px;}
.he-vs-mock-dot{width:6px;height:6px;border-radius:50%;background:var(--background-modifier-border-hover,var(--background-modifier-border));}
.he-vs-mock-body{position:relative;width:100%;height:calc(100% - 18px);display:flex;align-items:center;justify-content:center;background:repeating-linear-gradient(0deg,transparent,transparent 17px,rgba(128,128,128,0.04) 17px,rgba(128,128,128,0.04) 18px);}
.he-vs-mock-body.is-right{justify-content:flex-end;padding-right:10px;}
.he-vs-mock-pop{position:relative;border-radius:7px;border:1.5px solid var(--interactive-accent);background:var(--background-primary);box-shadow:0 6px 20px rgba(0,0,0,0.16);display:flex;flex-direction:column;overflow:hidden;transition:box-shadow 120ms ease;min-width:44px;min-height:36px;}
.he-vs-mock-pop.is-dragging{box-shadow:0 8px 26px rgba(0,0,0,0.26);}
.he-vs-mock-pop-hdr{height:15px;flex:0 0 auto;background:var(--interactive-accent);opacity:0.92;display:flex;align-items:center;justify-content:space-between;padding:0 6px;color:var(--text-on-accent);font-size:9px;}
.he-vs-mock-pop-content{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:4px 6px;gap:3px;text-align:center;overflow:hidden;}
.he-vs-readout-main{font-size:12px;color:var(--text-normal);font-family:var(--font-monospace);line-height:1.25;}
.he-vs-readout-sub{font-size:10.5px;color:var(--text-muted);font-family:var(--font-monospace);line-height:1.2;}
.he-vs-handle{position:absolute;right:0;bottom:0;width:18px;height:18px;cursor:nwse-resize;display:flex;align-items:flex-end;justify-content:flex-end;padding:3px;}
.he-vs-handle::after{content:"";width:8px;height:8px;border-right:2px solid var(--interactive-accent);border-bottom:2px solid var(--interactive-accent);border-bottom-right-radius:2px;}
.he-vs-sliders{display:grid;grid-template-columns:1fr 1fr;gap:10px 16px;}
@media (max-width:560px){.he-vs-sliders{grid-template-columns:1fr;}}
.he-vs-slider-row{display:flex;flex-direction:column;gap:4px;}
.he-vs-slider-head{display:flex;justify-content:space-between;font-size:12px;color:var(--text-muted);}
.he-vs-slider-val{font-family:var(--font-monospace);color:var(--text-normal);}
.he-vs-slider-row input[type="range"]{width:100%;margin:0;cursor:pointer;}
.he-vs-footer{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}
.he-vs-presets{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
.he-vs-pill{border:1px solid var(--background-modifier-border)!important;background:var(--background-primary)!important;color:var(--text-muted)!important;border-radius:999px!important;padding:3px 10px!important;font-size:11.5px!important;height:26px!important;cursor:pointer;box-shadow:none!important;}
.he-vs-pill:hover{border-color:var(--interactive-accent)!important;color:var(--text-normal)!important;}
.he-vs-pill.is-active{border-color:var(--interactive-accent)!important;background:color-mix(in srgb,var(--interactive-accent) 14%,var(--background-primary))!important;color:var(--text-normal)!important;}
.he-vs-live-btn{border:1px solid var(--interactive-accent)!important;background:var(--interactive-accent)!important;color:var(--text-on-accent)!important;border-radius:7px!important;padding:4px 12px!important;font-size:12px!important;height:28px!important;cursor:pointer;box-shadow:none!important;}
.he-vs-live-btn:hover{opacity:0.92;}

.he-vs-overlay{position:fixed;inset:0;z-index:99999;background:rgba(15,18,24,0.34);backdrop-filter:blur(2px);display:flex;align-items:center;justify-content:center;user-select:none;touch-action:none;}
.he-vs-live-box{position:relative;border-radius:10px;border:2px solid var(--interactive-accent);background:var(--background-primary);box-shadow:0 20px 56px rgba(0,0,0,0.35);display:flex;flex-direction:column;overflow:hidden;min-width:260px;min-height:180px;max-width:96vw;max-height:92vh;}
.he-vs-live-hdr{height:36px;flex:0 0 auto;background:var(--interactive-accent);color:var(--text-on-accent);display:flex;align-items:center;justify-content:space-between;padding:0 12px;gap:10px;font-size:13px;}
.he-vs-live-actions{display:flex;align-items:center;gap:8px;}
.he-vs-live-act-btn{border:1px solid rgba(255,255,255,0.35)!important;background:rgba(255,255,255,0.16)!important;color:#fff!important;border-radius:6px!important;padding:3px 10px!important;font-size:12px!important;height:24px!important;cursor:pointer;box-shadow:none!important;}
.he-vs-live-act-btn.is-save{background:#fff!important;color:var(--interactive-accent)!important;border-color:#fff!important;}
.he-vs-live-body{flex:1;padding:18px 22px;display:flex;flex-direction:column;gap:12px;overflow:hidden;position:relative;}
.he-vs-live-hud{align-self:center;padding:5px 12px;border-radius:999px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);font-family:var(--font-monospace);font-size:12.5px;color:var(--text-normal);}
.he-vs-live-table{width:100%;border-collapse:separate;border-spacing:0;border:1px solid var(--background-modifier-border);border-radius:6px;overflow:hidden;font-size:12px;color:var(--text-muted);opacity:0.85;}
.he-vs-live-table th,.he-vs-live-table td{padding:7px 10px;border-right:1px solid var(--background-modifier-border);border-bottom:1px solid var(--background-modifier-border);text-align:left;}
.he-vs-live-table th:last-child,.he-vs-live-table td:last-child{border-right:none;}
.he-vs-live-table tr:last-child td{border-bottom:none;}
.he-vs-live-table th{background:var(--background-secondary);color:var(--text-normal);}
.he-vs-live-chat{display:flex;flex-direction:column;gap:10px;flex:1;justify-content:flex-start;}
.he-vs-chat-u{align-self:flex-end;max-width:78%;padding:8px 12px;border-radius:12px;background:var(--background-secondary);border:1px solid var(--background-modifier-border);font-size:12.5px;color:var(--text-normal);}
.he-vs-chat-a{align-self:flex-start;max-width:86%;padding:10px 14px;border-radius:12px;background:var(--background-primary);border:1px solid var(--background-modifier-border);font-size:12.5px;color:var(--text-muted);line-height:1.6;}
.he-vs-chat-in{margin-top:auto;height:36px;border-radius:16px;border:1px solid var(--background-modifier-border);background:var(--background-secondary);display:flex;align-items:center;padding:0 14px;font-size:12px;color:var(--text-faint);}
.he-vs-live-media{flex:1;border-radius:8px;border:1px dashed var(--background-modifier-border);background:var(--background-secondary);display:flex;align-items:center;justify-content:center;color:var(--text-muted);font-size:13px;}
.he-vs-live-tip{margin-top:auto;font-size:12px;color:var(--text-muted);text-align:center;}
.he-vs-live-edge-r{position:absolute;top:36px;right:0;bottom:22px;width:8px;cursor:ew-resize;}
.he-vs-live-edge-b{position:absolute;left:0;right:22px;bottom:0;height:8px;cursor:ns-resize;}
.he-vs-live-corner{position:absolute;right:0;bottom:0;width:24px;height:24px;cursor:nwse-resize;display:flex;align-items:flex-end;justify-content:flex-end;padding:5px;}
.he-vs-live-corner::after{content:"";width:10px;height:10px;border-right:2.5px solid var(--interactive-accent);border-bottom:2.5px solid var(--interactive-accent);border-bottom-right-radius:2px;}
`;
  document.head.appendChild(st);
}

const card=o.createDiv({cls:"he-vs-card"});
const tabsRow=card.createDiv({cls:"he-vs-tabs"});
const tabButtons={};
for(const m of _heProfileMeta){
  const tb=tabsRow.createEl("button",{cls:"he-vs-tab"});
  tb.createSpan({text:m.label});
  const dimSpan=tb.createSpan({cls:"he-vs-tab-dim"});
  tb.addEventListener("click",()=>{
    _heActiveProfile=m.id;
    const d=_heGetDim(_heActiveProfile);
    _heMode=(_heParse(d.width,"w").unit==="px"&&_heParse(d.height,"h").unit==="px")?"px":"vw";
    _heRebuildPresets();
    _heSyncUI(true);
  });
  tabButtons[m.id]={btn:tb,dimSpan};
}

const topRow=card.createDiv({cls:"he-vs-top"});
const titleBox=topRow.createDiv({cls:"he-vs-title"});
const descSpan=titleBox.createSpan();
const ratioBadge=titleBox.createSpan({cls:"he-vs-badge"});

const unitWrap=topRow.createDiv({cls:"he-vs-unit-wrap"});
const btnVw=unitWrap.createEl("button",{cls:"he-vs-unit-btn",text:"屏幕比例 vw/vh"});
const btnPx=unitWrap.createEl("button",{cls:"he-vs-unit-btn",text:"固定像素 px"});

const stageWrap=card.createDiv({cls:"he-vs-stage-wrap"});
const stage=stageWrap.createDiv({cls:"he-vs-stage"});
const aspect=Math.max(1.2,Math.min(2.1,_heWinW()/_heWinH()));
stage.style.aspectRatio=aspect.toFixed(3);
const mockBar=stage.createDiv({cls:"he-vs-mock-bar"});
mockBar.createSpan({cls:"he-vs-mock-dot"});
mockBar.createSpan({cls:"he-vs-mock-dot"});
mockBar.createSpan({cls:"he-vs-mock-dot"});
const mockBody=stage.createDiv({cls:"he-vs-mock-body"});
const mockPop=mockBody.createDiv({cls:"he-vs-mock-pop"});
const mockPopHdr=mockPop.createDiv({cls:"he-vs-mock-pop-hdr"});
const mockPopTitle=mockPopHdr.createSpan({text:"悬浮编辑器"});
mockPopHdr.createSpan({text:"×"});
const mockPopContent=mockPop.createDiv({cls:"he-vs-mock-pop-content"});
const readoutMain=mockPopContent.createDiv({cls:"he-vs-readout-main"});
const readoutSub=mockPopContent.createDiv({cls:"he-vs-readout-sub"});
const miniHandle=mockPop.createDiv({cls:"he-vs-handle",attr:{title:"拖动右下角直接调节默认尺寸"}});

const sliders=card.createDiv({cls:"he-vs-sliders"});
const wRow=sliders.createDiv({cls:"he-vs-slider-row"});
const wHead=wRow.createDiv({cls:"he-vs-slider-head"});
wHead.createSpan({text:"默认宽度"});
const wValEl=wHead.createSpan({cls:"he-vs-slider-val"});
const wRange=wRow.createEl("input",{type:"range"});

const hRow=sliders.createDiv({cls:"he-vs-slider-row"});
const hHead=hRow.createDiv({cls:"he-vs-slider-head"});
hHead.createSpan({text:"默认高度"});
const hValEl=hHead.createSpan({cls:"he-vs-slider-val"});
const hRange=hRow.createEl("input",{type:"range"});

const footer=card.createDiv({cls:"he-vs-footer"});
const presetsWrap=footer.createDiv({cls:"he-vs-presets"});
let presetBtns=[];
const _heRebuildPresets=()=>{
  presetsWrap.empty();
  const meta=_heGetActiveMeta();
  presetBtns=meta.presets.map(p=>{
    const b=presetsWrap.createEl("button",{cls:"he-vs-pill",text:`${p.label} ${p.w}×${p.h}`});
    b.addEventListener("click",()=>{_heApplyPct(p.w,p.h,true);});
    return {btn:b,preset:p};
  });
};
const liveBtn=footer.createEl("button",{cls:"he-vs-live-btn",text:"在屏幕上 1:1 拖框定大小"});

let _heMode=(_heParse(_heGetDim(_heActiveProfile).width,"w").unit==="px"&&_heParse(_heGetDim(_heActiveProfile).height,"h").unit==="px")?"px":"vw";
let _heSaveTimer=null;
const _heScheduleSave=()=>{
  clearTimeout(_heSaveTimer);
  _heSaveTimer=setTimeout(()=>{_hePlugin.saveSettings();},180);
};

const _heApplyPct=(wPct,hPct,immediate)=>{
  const cw=_heClamp(Math.round(wPct),20,95);
  const ch=_heClamp(Math.round(hPct),20,90);
  if(_heMode==="px"){
    const wPx=_heClamp(Math.round(_heWinW()*cw/100),280,Math.round(_heWinW()*0.95));
    const hPx=_heClamp(Math.round(_heWinH()*ch/100),220,Math.round(_heWinH()*0.90));
    _heSetDim(_heActiveProfile,`${wPx}px`,`${hPx}px`);
  }else{
    _heSetDim(_heActiveProfile,`${cw}vw`,`${ch}vh`);
  }
  _heSyncUI(true);
  if(immediate) _hePlugin.saveSettings();
  else _heScheduleSave();
};

const _heApplyRaw=(wStr,hStr,immediate)=>{
  _heSetDim(_heActiveProfile,wStr,hStr);
  _heSyncUI(true);
  if(immediate) _hePlugin.saveSettings();
  else _heScheduleSave();
};

_heSyncUI=(syncText)=>{
  const meta=_heGetActiveMeta();
  const cur=_heGetDim(_heActiveProfile);
  const pw=_heParse(cur.width,"w");
  const ph=_heParse(cur.height,"h");
  for(const m of _heProfileMeta){
    const d=_heGetDim(m.id);
    const tb=tabButtons[m.id];
    tb.btn.classList.toggle("is-active",m.id===_heActiveProfile);
    tb.dimSpan.textContent=`${d.width}×${d.height}`;
  }
  descSpan.textContent=meta.desc;
  mockPopTitle.textContent=meta.label;
  mockBody.classList.toggle("is-right",_heActiveProfile==="omnichat");
  if(syncText){
    if(_heWInput){_heWInput.value=cur.width;_heWInput.placeholder=cur.width;}
    if(_heHInput){_heHInput.value=cur.height;_heHInput.placeholder=cur.height;}
  }
  btnVw.classList.toggle("is-active",_heMode==="vw");
  btnPx.classList.toggle("is-active",_heMode==="px");
  ratioBadge.textContent=`当前窗口 ${_heWinW()} × ${_heWinH()}`;
  mockPop.style.width=`${pw.pct}%`;
  mockPop.style.height=`${ph.pct}%`;
  readoutMain.textContent=`${cur.width} × ${cur.height}`;
  readoutSub.textContent=`约 ${pw.px} × ${ph.px} px`;
  if(_heMode==="px"){
    wRange.min="280";wRange.max=String(Math.round(_heWinW()*0.95));wRange.step="10";
    hRange.min="220";hRange.max=String(Math.round(_heWinH()*0.90));hRange.step="10";
    wRange.value=String(_heClamp(pw.px,280,Math.round(_heWinW()*0.95)));
    hRange.value=String(_heClamp(ph.px,220,Math.round(_heWinH()*0.90)));
  }else{
    wRange.min="20";wRange.max="95";wRange.step="1";
    hRange.min="20";hRange.max="90";hRange.step="1";
    wRange.value=String(_heClamp(pw.pct,20,95));
    hRange.value=String(_heClamp(ph.pct,20,90));
  }
  wValEl.textContent=`${cur.width} (${pw.px}px)`;
  hValEl.textContent=`${cur.height} (${ph.px}px)`;
  for(const item of presetBtns){
    const hit=Math.abs(pw.pct-item.preset.w)<=1&&Math.abs(ph.pct-item.preset.h)<=1;
    item.btn.classList.toggle("is-active",hit);
  }
};

btnVw.addEventListener("click",()=>{
  if(_heMode==="vw") return;
  _heMode="vw";
  const cur=_heGetDim(_heActiveProfile);
  _heApplyPct(_heParse(cur.width,"w").pct,_heParse(cur.height,"h").pct,true);
});
btnPx.addEventListener("click",()=>{
  if(_heMode==="px") return;
  _heMode="px";
  const cur=_heGetDim(_heActiveProfile);
  _heApplyRaw(`${_heParse(cur.width,"w").px}px`,`${_heParse(cur.height,"h").px}px`,true);
});

wRange.addEventListener("input",()=>{
  const cur=_heGetDim(_heActiveProfile);
  if(_heMode==="px") _heApplyRaw(`${wRange.value}px`,cur.height,false);
  else _heApplyRaw(`${wRange.value}vw`,cur.height,false);
});
hRange.addEventListener("input",()=>{
  const cur=_heGetDim(_heActiveProfile);
  if(_heMode==="px") _heApplyRaw(cur.width,`${hRange.value}px`,false);
  else _heApplyRaw(cur.width,`${hRange.value}vh`,false);
});

miniHandle.addEventListener("pointerdown",ev=>{
  ev.preventDefault();
  ev.stopPropagation();
  miniHandle.setPointerCapture(ev.pointerId);
  mockPop.classList.add("is-dragging");
  const startX=ev.clientX,startY=ev.clientY;
  const bodyRect=mockBody.getBoundingClientRect();
  const popRect=mockPop.getBoundingClientRect();
  const startW=popRect.width,startH=popRect.height;
  const multX=_heActiveProfile==="omnichat"?1:2;
  const onMove=e=>{
    const nextW=startW+(e.clientX-startX)*multX;
    const nextH=startH+(e.clientY-startY)*2;
    const wPct=_heClamp(Math.round((nextW/Math.max(1,bodyRect.width))*100),20,95);
    const hPct=_heClamp(Math.round((nextH/Math.max(1,bodyRect.height))*100),20,90);
    _heApplyPct(wPct,hPct,false);
  };
  const onUp=()=>{
    mockPop.classList.remove("is-dragging");
    miniHandle.removeEventListener("pointermove",onMove);
    miniHandle.removeEventListener("pointerup",onUp);
    miniHandle.removeEventListener("pointercancel",onUp);
    _hePlugin.saveSettings();
  };
  miniHandle.addEventListener("pointermove",onMove);
  miniHandle.addEventListener("pointerup",onUp);
  miniHandle.addEventListener("pointercancel",onUp);
});

liveBtn.addEventListener("click",()=>{
  const meta=_heGetActiveMeta();
  const cur=_heGetDim(_heActiveProfile);
  const overlay=document.body.createDiv({cls:"he-vs-overlay"});
  const box=overlay.createDiv({cls:"he-vs-live-box"});
  let curW=_heParse(cur.width,"w").px;
  let curH=_heParse(cur.height,"h").px;
  const hdr=box.createDiv({cls:"he-vs-live-hdr"});
  hdr.createSpan({text:`${meta.label} · 1:1 实时尺寸预览`});
  const acts=hdr.createDiv({cls:"he-vs-live-actions"});
  const cancelBtn=acts.createEl("button",{cls:"he-vs-live-act-btn",text:"取消"});
  const saveBtn=acts.createEl("button",{cls:"he-vs-live-act-btn is-save",text:"保存为默认大小"});
  const body=box.createDiv({cls:"he-vs-live-body"});
  const hud=body.createDiv({cls:"he-vs-live-hud"});
  if(_heActiveProfile==="omnichat"){
    const chat=body.createDiv({cls:"he-vs-live-chat"});
    chat.createDiv({cls:"he-vs-chat-u",text:"解剖𬌗平面和功能𬌗平面的核心区别是什么？"});
    chat.createDiv({cls:"he-vs-chat-a",text:"核心差别在于是否纳入前牙切牙：解剖𬌗平面和二等分𬌗平面均包含切牙标志点，而 Wits 分析专用功能𬌗平面仅取后牙𬌗接触点，避免切牙伸长干扰颌骨矢状向评价。"});
    chat.createDiv({cls:"he-vs-chat-in",text:"继续向 OmniChat 提问…"});
  }else if(_heActiveProfile==="media"){
    body.createDiv({cls:"he-vs-live-media",text:"图片 / PDF 嵌入预览区（按实际比例直观评估阅读舒适度）"});
  }else{
    const tbl=body.createEl("table",{cls:"he-vs-live-table"});
    const thead=tbl.createEl("thead");
    const htr=thead.createEl("tr");
    ["学科与类型","构成与定位标志点","是否纳入切牙","核心临床用途"].forEach(t=>htr.createEl("th",{text:t}));
    const tbody=tbl.createEl("tbody");
    [
      ["解剖𬌗平面","上颌中切牙近中切角 + 双侧上颌第一磨牙近中颊尖顶","是","全口义齿𬌗堤确定、排牙及修复建𬌗"],
      ["二等分𬌗平面","第一磨牙咬合中点 + 上下颌中切牙之间中点连线","是","Downs 分析法测量𬌗平面角"],
      ["功能𬌗平面","均分后牙𬌗接触点所得的平面（Wits 专用）","否","Wits 分析法避免切牙干扰颌骨矢状向评价"]
    ].forEach(row=>{
      const tr=tbody.createEl("tr");
      row.forEach(c=>tr.createEl("td",{text:c}));
    });
  }
  body.createDiv({cls:"he-vs-live-tip",text:"拖动右侧边、底边或右下角自由调整到理想大小，按 Esc 取消"});
  const edgeR=box.createDiv({cls:"he-vs-live-edge-r"});
  const edgeB=box.createDiv({cls:"he-vs-live-edge-b"});
  const corner=box.createDiv({cls:"he-vs-live-corner"});

  const renderLive=()=>{
    const maxW=Math.round(_heWinW()*0.95);
    const maxH=Math.round(_heWinH()*0.90);
    curW=_heClamp(Math.round(curW),280,maxW);
    curH=_heClamp(Math.round(curH),220,maxH);
    box.style.width=`${curW}px`;
    box.style.height=`${curH}px`;
    const wPct=_heClamp(Math.round((curW/_heWinW())*100),20,95);
    const hPct=_heClamp(Math.round((curH/_heWinH())*100),20,90);
    hud.textContent=_heMode==="px"
      ? `${curW}px × ${curH}px（约 ${wPct}vw × ${hPct}vh）`
      : `${wPct}vw × ${hPct}vh（当前屏幕 ${curW} × ${curH} px）`;
  };
  renderLive();

  const bindDrag=(el,dxMult,dyMult)=>{
    el.addEventListener("pointerdown",ev=>{
      ev.preventDefault();
      ev.stopPropagation();
      el.setPointerCapture(ev.pointerId);
      const sx=ev.clientX,sy=ev.clientY,sw=curW,sh=curH;
      const onMove=e=>{
        if(dxMult) curW=sw+(e.clientX-sx)*dxMult;
        if(dyMult) curH=sh+(e.clientY-sy)*dyMult;
        renderLive();
      };
      const onUp=()=>{
        el.removeEventListener("pointermove",onMove);
        el.removeEventListener("pointerup",onUp);
        el.removeEventListener("pointercancel",onUp);
      };
      el.addEventListener("pointermove",onMove);
      el.addEventListener("pointerup",onUp);
      el.addEventListener("pointercancel",onUp);
    });
  };
  bindDrag(edgeR,2,0);
  bindDrag(edgeB,0,2);
  bindDrag(corner,2,2);

  const closeOverlay=()=>{
    window.removeEventListener("keydown",onKey,true);
    overlay.remove();
  };
  const onKey=e=>{if(e.key==="Escape"){e.preventDefault();closeOverlay();}};
  window.addEventListener("keydown",onKey,true);
  overlay.addEventListener("click",e=>{if(e.target===overlay) closeOverlay();});
  cancelBtn.addEventListener("click",closeOverlay);
  saveBtn.addEventListener("click",()=>{
    const wPct=_heClamp(Math.round((curW/_heWinW())*100),20,95);
    const hPct=_heClamp(Math.round((curH/_heWinH())*100),20,90);
    if(_heMode==="px") _heApplyRaw(`${curW}px`,`${curH}px`,true);
    else _heApplyPct(wPct,hPct,true);
    const saved=_heGetDim(_heActiveProfile);
    new te.Notice(`已保存「${meta.label}」默认尺寸：${saved.width} × ${saved.height}`);
    closeOverlay();
  });
});

_heRebuildPresets();
_heSyncUI(false);
})()
/* HE_VISUAL_SIZE_PATCH_END */'''


def read_text(path: str) -> str:
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def write_text(path: str, content: str) -> None:
    with open(path, "w", encoding="utf-8") as f:
        f.write(content)


def strip_existing_patch(src: str) -> str:
    if MARKER_START in src and MARKER_END in src:
        i = src.index(MARKER_START)
        j = src.index(MARKER_END) + len(MARKER_END)
        src = src[:i] + TARGET_SNIPPET + src[j:]
    if RUNTIME_MARKER_START in src and RUNTIME_MARKER_END in src:
        i = src.index(RUNTIME_MARKER_START)
        j = src.index(RUNTIME_MARKER_END) + len(RUNTIME_MARKER_END)
        src = src[:i] + SET_DIM_OLD + src[j:]
    if SEARCH_HOVER_MARKER_START in src and SEARCH_HOVER_MARKER_END in src:
        i = src.index(SEARCH_HOVER_MARKER_START)
        j = src.index(SEARCH_HOVER_MARKER_END) + len(SEARCH_HOVER_MARKER_END)
        src = src[:i] + SEARCH_HOVER_OLD + src[j:]
    if UPDATE_LEAVES_NEW in src:
        src = src.replace(UPDATE_LEAVES_NEW, UPDATE_LEAVES_OLD, 1)
    return src


def cmd_check() -> int:
    src = read_text(MAIN_JS)
    has_visual = MARKER_START in src and MARKER_END in src
    has_runtime = RUNTIME_MARKER_START in src and RUNTIME_MARKER_END in src and UPDATE_LEAVES_NEW in src
    has_search_disable = SEARCH_HOVER_MARKER_START in src and SEARCH_HOVER_MARKER_END in src
    zh_done = sum(1 for _, zh in ZH_REPLACEMENTS if zh in src)
    print(f"VISUAL_SIZE: {'PATCHED' if has_visual else 'UNPATCHED'}")
    print(f"SIZE_PROFILES_RUNTIME: {'PATCHED' if has_runtime else 'UNPATCHED'}")
    print(f"DISABLE_SEARCH_HOVER: {'PATCHED' if has_search_disable else 'UNPATCHED'}")
    print(f"ZH_LOCALIZATION: {zh_done}/{len(ZH_REPLACEMENTS)}")
    return 0 if (has_visual and has_runtime and has_search_disable and zh_done == len(ZH_REPLACEMENTS)) else 1


def cmd_apply() -> int:
    if not os.path.exists(MAIN_JS):
        print(f"ERROR: {MAIN_JS} not found", file=sys.stderr)
        return 1
    if not os.path.exists(BACKUP_JS):
        shutil.copy2(MAIN_JS, BACKUP_JS)
        print(f"Backup created: {BACKUP_JS}")

    src = read_text(MAIN_JS)
    clean = strip_existing_patch(src)
    if TARGET_SNIPPET not in clean or clean.count(TARGET_SNIPPET) != 1:
        print("ERROR: Settings anchor not found in main.js", file=sys.stderr)
        return 2
    if SET_DIM_OLD not in clean or clean.count(SET_DIM_OLD) != 1:
        print("ERROR: setInitialDimensions anchor not found in main.js", file=sys.stderr)
        return 3
    if UPDATE_LEAVES_OLD not in clean or clean.count(UPDATE_LEAVES_OLD) != 1:
        print("ERROR: updateLeaves anchor not found in main.js", file=sys.stderr)
        return 4
    if SEARCH_HOVER_OLD not in clean or clean.count(SEARCH_HOVER_OLD) != 1:
        print("ERROR: onHoverLink/onLinkHover anchor not found in main.js", file=sys.stderr)
        return 5

    patched = clean.replace(TARGET_SNIPPET, PATCHED_SNIPPET, 1)
    patched = patched.replace(SET_DIM_OLD, SET_DIM_NEW, 1)
    patched = patched.replace(UPDATE_LEAVES_OLD, UPDATE_LEAVES_NEW, 1)
    patched = patched.replace(SEARCH_HOVER_OLD, SEARCH_HOVER_NEW, 1)

    replaced_count = 0
    already_count = 0
    missing = []
    for en, zh in ZH_REPLACEMENTS:
        if en in patched:
            patched = patched.replace(en, zh)
            replaced_count += 1
        elif zh in patched:
            already_count += 1
        else:
            missing.append(en[:60])

    if missing:
        print("WARNING: Some localization strings did not match:", missing, file=sys.stderr)

    write_text(MAIN_JS, patched)
    print(f"APPLIED: multi-scenario visual size profiles + ZH localization ({replaced_count} newly localized, {already_count} already localized, {len(missing)} missed).")
    return 0


def cmd_restore() -> int:
    if not os.path.exists(BACKUP_JS):
        print(f"ERROR: Backup not found: {BACKUP_JS}", file=sys.stderr)
        return 1
    shutil.copy2(BACKUP_JS, MAIN_JS)
    print(f"RESTORED: {MAIN_JS} from {BACKUP_JS}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser()
    g = parser.add_mutually_exclusive_group(required=True)
    g.add_argument("--apply", action="store_true")
    g.add_argument("--check", action="store_true")
    g.add_argument("--restore", action="store_true")
    args = parser.parse_args()
    if args.check:
        return cmd_check()
    if args.apply:
        return cmd_apply()
    return cmd_restore()


if __name__ == "__main__":
    sys.exit(main())
