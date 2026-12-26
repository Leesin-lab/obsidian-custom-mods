#!/usr/bin/env python3
"""
Idempotent patch (v2) for vertical-tabs:
1. Move the "+ 新建分组" (slot-new / KT) button from the bottom of the group list
   to the very top (right below the toolbar), while preserving drag-to-split behavior.
2. Replace the old cramped 2-pane leftSplit bottom dock with a native-styled
   collapsible group (_VtNavGroup) embedded directly inside div.vertical-tabs:
   - Shares the exact same single vertical scroll container (unbounded height,
     no nested scrollbars, no white-box UI seam).
   - Collapses/expands like any other Vertical Tabs group and syncs with the
     toolbar global collapse/expand toggle.
   - Reads Notebook Navigator settings dynamically (shortcuts, hiddenFolders,
     folderColors, folderSortOverrides, defaultFolderSort, folderSortOrder,
     pinnedNotes) and watches vault create/delete/rename events.
   - Supports folder drill-down, step-by-step back (<), clickable breadcrumb,
     inline search filter, sort toggle, reveal active file, right-click menu,
     and hover-editor-safe file opening.
   - Preserves scroll position of tab groups above when visible, or snaps to
     the Navigator group header when scrolled down into full-height browsing.
3. Cleanly detaches any legacy auto-docked bottom leftSplit notebook-navigator
   pane on startup so vertical-tabs reclaims 100% of left sidebar height.
4. Registers command: "垂直标签栏：展开/折叠内置文件导航分组".

Usage:
  python3 "scripts/patch_vertical_tabs_top_new_group_and_nav_dock.py" --check
  python3 "scripts/patch_vertical_tabs_top_new_group_and_nav_dock.py" --apply
  python3 "scripts/patch_vertical_tabs_top_new_group_and_nav_dock.py" --restore
"""

import argparse
import os
import re
import shutil
import subprocess
import sys

DEFAULT_VAULT = "/Users/mac/Desktop/口腔笔记 ob/AI口腔笔记_副本"
VAULT_DIR = os.environ.get("OBSIDIAN_VAULT", DEFAULT_VAULT)
PLUGIN_DIR = os.path.join(VAULT_DIR, ".obsidian", "plugins", "vertical-tabs")
MAIN_JS = os.path.join(PLUGIN_DIR, "main.js")

BACKUP_ROOT = "/Users/mac/Desktop/口腔笔记 ob/backups/obsidian_plugins/vertical-tabs"
if os.path.exists("/Users/mac/Desktop/口腔笔记 ob/backups"):
    BACKUP_JS = os.path.join(BACKUP_ROOT, "main.js.before_nav_dock")
else:
    BACKUP_JS = os.path.join(PLUGIN_DIR, "main.js.bak.nav_dock")

LEGACY_START = "/* VT_TOP_NEW_GROUP_AND_NAV_DOCK_START */"
LEGACY_END = "/* VT_TOP_NEW_GROUP_AND_NAV_DOCK_END */"

MARKER_START = "/* VT_INLINE_NAV_GROUP_V2_START */"
MARKER_END = "/* VT_INLINE_NAV_GROUP_V2_END */"

INLINE_NAV_JS = (
    MARKER_START
    + r"""
const _VT_NAV_EXTS=new Set(["md","pdf","canvas","base","png","jpg","jpeg","webp","svg","gif"]);
const _VT_LS_COLLAPSED="vt_inline_nav_collapsed";
const _VT_LS_PATH="vt_inline_nav_path";
const _VT_LS_SHORTCUTS_COLLAPSED="vt_inline_nav_shortcuts_collapsed";
const _VT_LS_SORT_OVERRIDES="vt_inline_nav_sort_overrides";
const _VT_LS_LEGACY_DISABLED="vt_nav_dock_disabled";

function _vtLsGet(key,fallback){
  try{
    if(!globalThis.localStorage)return fallback;
    const v=globalThis.localStorage.getItem(key);
    return v===null?fallback:v;
  }catch(_e){return fallback}
}
function _vtLsSet(key,val){
  try{if(globalThis.localStorage)globalThis.localStorage.setItem(key,String(val))}catch(_e){}
}
function _vtLsRemove(key){
  try{if(globalThis.localStorage)globalThis.localStorage.removeItem(key)}catch(_e){}
}
function _vtLoadJsonMap(key){
  try{
    const raw=_vtLsGet(key,"");
    if(!raw)return{};
    const obj=JSON.parse(raw);
    return obj&&typeof obj==="object"&&!Array.isArray(obj)?obj:{};
  }catch(_e){return{}}
}

async function _vtCleanupLegacyNavigatorBottomDock(app){
  try{
    _vtLsRemove(_VT_LS_LEGACY_DISABLED);
    const ws=app&&app.workspace;
    if(!ws||!ws.leftSplit)return!1;
    const left=ws.leftSplit;
    const vtLeaves=ws.getLeavesOfType("vertical-tabs")||[];
    const vtLeaf=vtLeaves.find(l=>l&&l.getRoot&&l.getRoot()===left);
    if(!vtLeaf||!vtLeaf.parent)return!1;
    const nnLeaves=ws.getLeavesOfType("notebook-navigator")||[];
    const dockedNn=nnLeaves.filter(l=>l&&l.getRoot&&l.getRoot()===left&&l.parent&&l.parent!==vtLeaf.parent);
    if(!dockedNn.length)return!1;
    for(const l of dockedNn){
      try{l.detach()}catch(_e){}
    }
    const enabled=app.plugins&&app.plugins.enabledPlugins;
    const nnEnabled=!enabled||enabled.has("notebook-navigator");
    const stillInVt=(ws.getLeavesOfType("notebook-navigator")||[]).some(l=>l&&l.parent===vtLeaf.parent);
    if(nnEnabled&&!stillInVt&&typeof ws.createLeafInParent==="function"){
      try{
        const idx=Array.isArray(vtLeaf.parent.children)?vtLeaf.parent.children.length:0;
        const tabLeaf=ws.createLeafInParent(vtLeaf.parent,idx);
        if(tabLeaf&&typeof tabLeaf.setViewState==="function"){
          await tabLeaf.setViewState({type:"notebook-navigator",active:!1});
        }
      }catch(_e){}
    }
    try{if(typeof vtLeaf.parent.selectTab==="function")vtLeaf.parent.selectTab(vtLeaf)}catch(_e){}
    try{if(typeof left.onResize==="function")left.onResize()}catch(_e){}
    return!0;
  }catch(err){
    console.warn("[vt-inline-nav] legacy dock cleanup failed:",err);
    return!1;
  }
}

function _vtReadNnConfig(app){
  const s=(app&&app.plugins&&app.plugins.plugins&&app.plugins.plugins["notebook-navigator"]&&app.plugins.plugins["notebook-navigator"].settings)||{};
  const profiles=Array.isArray(s.vaultProfiles)?s.vaultProfiles:[];
  const profileId=s.vaultProfile||"default";
  const profile=profiles.find(p=>p&&p.id===profileId)||profiles[0]||{};
  const shortcuts=Array.isArray(profile.shortcuts)?profile.shortcuts:[];
  const hiddenArr=Array.isArray(profile.hiddenFolders)?profile.hiddenFolders:[];
  return{
    shortcuts,
    hiddenFolders:new Set(hiddenArr),
    folderColors:s.folderColors&&typeof s.folderColors==="object"?s.folderColors:{},
    folderSortOverrides:s.folderSortOverrides&&typeof s.folderSortOverrides==="object"?s.folderSortOverrides:{},
    defaultFolderSort:s.defaultFolderSort||"modified-desc",
    folderSortOrder:s.folderSortOrder||"alpha-asc",
    pinnedNotes:s.pinnedNotes&&typeof s.pinnedNotes==="object"?s.pinnedNotes:{}
  };
}

function _vtIsHiddenFolder(folderPath,name,hiddenFolders){
  if(!name||name.startsWith("."))return!0;
  if(hiddenFolders&&typeof hiddenFolders.has==="function"){
    if(hiddenFolders.has(folderPath)||hiddenFolders.has(name))return!0;
  }
  return!1;
}

function _vtIsSupportedFile(file){
  return!!(file&&typeof file.extension==="string"&&_VT_NAV_EXTS.has(file.extension.toLowerCase()));
}

function _vtIsFolderObj(item){
  return!!(item&&(Ue&&Ue.TFolder?item instanceof Ue.TFolder:Array.isArray(item.children)));
}

function _vtIsFileObj(item){
  return!!(item&&(Ue&&Ue.TFile?item instanceof Ue.TFile:typeof item.extension==="string"));
}

function _vtCountFolderItems(folder,hiddenFolders){
  if(!folder||!Array.isArray(folder.children))return 0;
  let count=0;
  const stack=folder.children.slice();
  let guard=0;
  while(stack.length&&guard<10000){
    guard++;
    const child=stack.pop();
    if(!child)continue;
    if(_vtIsFolderObj(child)){
      if(!_vtIsHiddenFolder(child.path,child.name,hiddenFolders)&&Array.isArray(child.children)){
        for(let i=0;i<child.children.length;i++)stack.push(child.children[i]);
      }
    }else if(_vtIsSupportedFile(child)){
      count++;
    }
  }
  return count;
}

function _vtNaturalCompare(a,b){
  return String(a||"").localeCompare(String(b||""),"zh-CN",{numeric:!0,sensitivity:"base"});
}

function _vtResolveFolderSort(folderPath,nnCfg,userSortOverrides){
  const p=folderPath||"";
  if(userSortOverrides&&userSortOverrides[p]){
    return userSortOverrides[p]==="modified-desc"?"modified-desc":"filename-asc";
  }
  const ov=nnCfg&&nnCfg.folderSortOverrides&&nnCfg.folderSortOverrides[p];
  if(typeof ov==="string"&&ov){
    if(ov.startsWith("filename")||ov.startsWith("title"))return"filename-asc";
    if(ov.startsWith("modified"))return"modified-desc";
  }
  if(p==="wiki"||p.startsWith("wiki/")||p.startsWith("必背数据速查表")||p.startsWith("浓缩重编题库_PDF")){
    return"filename-asc";
  }
  return nnCfg&&nnCfg.defaultFolderSort==="modified-desc"?"modified-desc":"filename-asc";
}

function _vtIsPinnedInFolder(filePath,nnCfg){
  const pin=nnCfg&&nnCfg.pinnedNotes&&nnCfg.pinnedNotes[filePath];
  return!!(pin&&pin.folder);
}

function _vtFileIconName(file){
  const ext=(file&&file.extension||"").toLowerCase();
  if(ext==="pdf")return"file-text";
  if(ext==="png"||ext==="jpg"||ext==="jpeg"||ext==="webp"||ext==="svg"||ext==="gif")return"image";
  if(ext==="canvas")return"layout-dashboard";
  if(ext==="base")return"database";
  return"file-text";
}

function _vtFileDisplayName(file){
  if(!file)return"";
  const ext=(file.extension||"").toLowerCase();
  if(ext==="md")return file.basename||file.name||"";
  return file.name||file.basename||"";
}

function _vtGetFolderEntries(app,currentPath,nnCfg,userSortOverrides,rawQuery){
  const vault=app&&app.vault;
  if(!vault)return{folders:[],files:[],folderExists:!1,hasMore:!1,sortMode:"filename-asc"};
  const hidden=nnCfg&&nnCfg.hiddenFolders?nnCfg.hiddenFolders:new Set();
  const requestedPath=currentPath||"";
  const rootObj=vault.getRoot();
  let targetFolder=requestedPath?vault.getAbstractFileByPath(requestedPath):rootObj;
  let folderExists=!0;
  if(!_vtIsFolderObj(targetFolder)){
    folderExists=!requestedPath;
    targetFolder=rootObj;
  }
  const effectivePath=folderExists?requestedPath:"";
  const sortMode=_vtResolveFolderSort(effectivePath,nnCfg,userSortOverrides);
  const query=String(rawQuery||"").trim().toLowerCase();
  const descFolders=nnCfg&&nnCfg.folderSortOrder==="alpha-desc";

  const sortFolders=list=>{
    list.sort((a,b)=>{
      const cmp=_vtNaturalCompare(a.name,b.name);
      return descFolders?-cmp:cmp;
    });
    return list;
  };
  const sortFiles=list=>{
    list.sort((a,b)=>{
      const pa=_vtIsPinnedInFolder(a.path,nnCfg)?1:0;
      const pb=_vtIsPinnedInFolder(b.path,nnCfg)?1:0;
      if(pa!==pb)return pb-pa;
      if(sortMode==="modified-desc"){
        const ma=(a.stat&&a.stat.mtime)||0;
        const mb=(b.stat&&b.stat.mtime)||0;
        if(ma!==mb)return mb-ma;
      }
      return _vtNaturalCompare(_vtFileDisplayName(a),_vtFileDisplayName(b));
    });
    return list;
  };

  if(query){
    const matchedFolders=[];
    const matchedFiles=[];
    const stack=targetFolder&&Array.isArray(targetFolder.children)?targetFolder.children.slice():[];
    let guard=0;
    const cap=80;
    let hasMore=!1;
    while(stack.length&&guard<15000){
      guard++;
      const child=stack.pop();
      if(!child)continue;
      if(_vtIsFolderObj(child)){
        if(_vtIsHiddenFolder(child.path,child.name,hidden))continue;
        if(String(child.name||"").toLowerCase().includes(query)||String(child.path||"").toLowerCase().includes(query)){
          matchedFolders.push(child);
        }
        if(Array.isArray(child.children)){
          for(let i=0;i<child.children.length;i++)stack.push(child.children[i]);
        }
      }else if(_vtIsSupportedFile(child)){
        const disp=_vtFileDisplayName(child).toLowerCase();
        const rel=String(child.path||"").toLowerCase();
        if(disp.includes(query)||rel.includes(query)){
          matchedFiles.push(child);
        }
      }
    }
    sortFolders(matchedFolders);
    sortFiles(matchedFiles);
    const foldersOut=matchedFolders.slice(0,cap);
    const remain=Math.max(0,cap-foldersOut.length);
    const filesOut=matchedFiles.slice(0,remain);
    if(matchedFolders.length+matchedFiles.length>cap)hasMore=!0;
    return{folders:foldersOut,files:filesOut,folderExists,hasMore,sortMode};
  }

  const folders=[];
  const files=[];
  const children=targetFolder&&Array.isArray(targetFolder.children)?targetFolder.children:[];
  for(let i=0;i<children.length;i++){
    const child=children[i];
    if(!child)continue;
    if(_vtIsFolderObj(child)){
      if(!_vtIsHiddenFolder(child.path,child.name,hidden))folders.push(child);
    }else if(_vtIsSupportedFile(child)){
      files.push(child);
    }
  }
  sortFolders(folders);
  sortFiles(files);
  return{folders,files,folderExists,hasMore:!1,sortMode};
}

function _vtIsHoverLeaf(leaf){
  try{
    if(!leaf)return!1;
    if(leaf.containerEl&&typeof leaf.containerEl.closest==="function"&&leaf.containerEl.closest(".popover.hover-popover"))return!0;
    if(leaf.parent&&leaf.parent.containerEl&&typeof leaf.parent.containerEl.closest==="function"&&leaf.parent.containerEl.closest(".popover.hover-popover"))return!0;
  }catch(_e){}
  return!1;
}

async function _vtOpenFileInMainWorkspace(app,file,forceNewTab){
  const ws=app&&app.workspace;
  if(!ws||!file)return null;
  const ots=(app.plugins&&app.plugins.plugins&&app.plugins.plugins["open-tab-settings"]&&app.plugins.plugins["open-tab-settings"].settings)||{};
  if(!forceNewTab&&ots.deduplicateTabs!==!1&&typeof ws.iterateRootLeaves==="function"){
    let existing=null;
    ws.iterateRootLeaves(l=>{
      if(existing||_vtIsHoverLeaf(l))return;
      const lf=l&&l.view&&l.view.file;
      if(lf&&lf.path===file.path)existing=l;
    });
    if(existing){
      if(typeof ws.setActiveLeaf==="function")ws.setActiveLeaf(existing,{focus:!0});
      return existing;
    }
  }
  let mainLeaf=null;
  if(typeof ws.getMostRecentLeaf==="function"&&ws.rootSplit){
    const recent=ws.getMostRecentLeaf(ws.rootSplit);
    if(recent&&!_vtIsHoverLeaf(recent))mainLeaf=recent;
  }
  if(!mainLeaf&&typeof ws.iterateRootLeaves==="function"){
    ws.iterateRootLeaves(l=>{
      if(!mainLeaf&&!_vtIsHoverLeaf(l))mainLeaf=l;
    });
  }
  let alwaysNew=!1;
  try{alwaysNew=!!(typeof x==="function"&&x.getState&&x.getState().alwaysOpenInNewTab)}catch(_e){}
  const openNew=!!forceNewTab||!!ots.openInNewTab||alwaysNew;
  if(openNew&&mainLeaf&&mainLeaf.parent&&typeof ws.createLeafInParent==="function"){
    const idx=Array.isArray(mainLeaf.parent.children)?mainLeaf.parent.children.length:0;
    const newLeaf=ws.createLeafInParent(mainLeaf.parent,idx);
    await newLeaf.openFile(file,{active:!0});
    if(typeof ws.setActiveLeaf==="function")ws.setActiveLeaf(newLeaf,{focus:!0});
    return newLeaf;
  }
  if(mainLeaf&&typeof mainLeaf.openFile==="function"){
    await mainLeaf.openFile(file,{active:!0});
    if(typeof ws.setActiveLeaf==="function")ws.setActiveLeaf(mainLeaf,{focus:!0});
    return mainLeaf;
  }
  if(typeof ws.getLeaf==="function"){
    const leaf=ws.getLeaf("tab");
    await leaf.openFile(file,{active:!0});
    return leaf;
  }
  return null;
}

const _VtIcon=Pf.memo(({name,className})=>{
  const ref=Pf.useRef(null);
  Pf.useEffect(()=>{
    if(ref.current&&Ue&&typeof Ue.setIcon==="function"){
      ref.current.replaceChildren();
      try{Ue.setIcon(ref.current,name)}catch(_e){}
    }
  },[name]);
  return(0,ln.jsx)("span",{ref,className:className?"vt-nav-svg "+className:"vt-nav-svg","aria-hidden":"true"});
});

const _VtNavGroup=Pf.memo(()=>{
  const app=Wr();
  const globalCollapsed=R(s=>s.globalCollapseState);
  const prevGlobalRef=Pf.useRef(globalCollapsed);
  const groupRef=Pf.useRef(null);
  const searchInputRef=Pf.useRef(null);
  const pendingScrollRef=Pf.useRef(null);
  const pendingRevealRef=Pf.useRef(!1);

  const [collapsed,setCollapsed]=Pf.useState(()=>_vtLsGet(_VT_LS_COLLAPSED,"0")==="1");
  const [currentPath,setCurrentPath]=Pf.useState(()=>_vtLsGet(_VT_LS_PATH,""));
  const [drillStack,setDrillStack]=Pf.useState(()=>[]);
  const [shortcutsCollapsed,setShortcutsCollapsed]=Pf.useState(()=>_vtLsGet(_VT_LS_SHORTCUTS_COLLAPSED,"0")==="1");
  const [searchOpen,setSearchOpen]=Pf.useState(!1);
  const [query,setQuery]=Pf.useState("");
  const [userSortOverrides,setUserSortOverrides]=Pf.useState(()=>_vtLoadJsonMap(_VT_LS_SORT_OVERRIDES));
  const [vaultTick,setVaultTick]=Pf.useState(0);
  const [activeFilePath,setActiveFilePath]=Pf.useState(()=>{
    try{
      const f=app&&app.workspace&&app.workspace.getActiveFile?app.workspace.getActiveFile():null;
      return f?f.path:"";
    }catch(_e){return""}
  });

  Pf.useEffect(()=>{_vtLsSet(_VT_LS_COLLAPSED,collapsed?"1":"0")},[collapsed]);
  Pf.useEffect(()=>{_vtLsSet(_VT_LS_PATH,currentPath)},[currentPath]);
  Pf.useEffect(()=>{_vtLsSet(_VT_LS_SHORTCUTS_COLLAPSED,shortcutsCollapsed?"1":"0")},[shortcutsCollapsed]);
  Pf.useEffect(()=>{_vtLsSet(_VT_LS_SORT_OVERRIDES,JSON.stringify(userSortOverrides))},[userSortOverrides]);

  Pf.useEffect(()=>{
    if(prevGlobalRef.current!==globalCollapsed){
      prevGlobalRef.current=globalCollapsed;
      setCollapsed(!!globalCollapsed);
    }
  },[globalCollapsed]);

  Pf.useEffect(()=>{
    const onToggle=()=>setCollapsed(prev=>!prev);
    window.addEventListener("vt-inline-nav-toggle",onToggle);
    return()=>window.removeEventListener("vt-inline-nav-toggle",onToggle);
  },[]);

  Pf.useEffect(()=>{
    if(!app||!app.vault||typeof app.vault.on!=="function")return;
    let timer=null;
    const bump=()=>{
      if(timer)window.clearTimeout(timer);
      timer=window.setTimeout(()=>{timer=null;setVaultTick(t=>t+1)},120);
    };
    const r1=app.vault.on("create",bump);
    const r2=app.vault.on("delete",bump);
    const r3=app.vault.on("rename",bump);
    return()=>{
      if(timer)window.clearTimeout(timer);
      if(app.vault.offref){app.vault.offref(r1);app.vault.offref(r2);app.vault.offref(r3)}
    };
  },[app]);

  Pf.useEffect(()=>{
    if(!app||!app.workspace||typeof app.workspace.on!=="function")return;
    const syncActive=leaf=>{
      try{
        if(leaf&&_vtIsHoverLeaf(leaf))return;
        if(leaf&&leaf.getRoot&&app.workspace.rootSplit&&leaf.getRoot()!==app.workspace.rootSplit)return;
        const f=leaf&&leaf.view&&leaf.view.file?leaf.view.file:(app.workspace.getActiveFile?app.workspace.getActiveFile():null);
        setActiveFilePath(f?f.path:"");
      }catch(_e){}
    };
    const r1=app.workspace.on("active-leaf-change",syncActive);
    const r2=app.workspace.on("file-open",f=>{if(f&&f.path)setActiveFilePath(f.path)});
    return()=>{
      if(app.workspace.offref){app.workspace.offref(r1);app.workspace.offref(r2)}
    };
  },[app]);

  Pf.useEffect(()=>{
    if(searchOpen&&searchInputRef.current){
      try{searchInputRef.current.focus()}catch(_e){}
    }
  },[searchOpen]);

  const nnCfg=Pf.useMemo(()=>_vtReadNnConfig(app),[app,vaultTick]);
  const entries=Pf.useMemo(
    ()=>_vtGetFolderEntries(app,currentPath,nnCfg,userSortOverrides,query),
    [app,currentPath,nnCfg,userSortOverrides,query,vaultTick]
  );

  Pf.useEffect(()=>{
    if(currentPath&&!entries.folderExists){
      setCurrentPath("");
      setDrillStack([]);
    }
  },[currentPath,entries.folderExists]);

  Pf.useLayoutEffect(()=>{
    if(pendingScrollRef.current){
      const{scroller,prevTop,headerTop}=pendingScrollRef.current;
      pendingScrollRef.current=null;
      try{
        if(scroller){
          if(prevTop<headerTop-4)scroller.scrollTop=prevTop;
          else scroller.scrollTop=Math.max(0,headerTop-6);
        }
      }catch(_e){}
    }
    if(pendingRevealRef.current&&!collapsed){
      pendingRevealRef.current=!1;
      window.requestAnimationFrame(()=>{
        try{
          const activeEl=groupRef.current&&groupRef.current.querySelector(".vt-nav-item.is-active");
          if(activeEl&&typeof activeEl.scrollIntoView==="function"){
            activeEl.scrollIntoView({block:"nearest",behavior:"smooth"});
          }
        }catch(_e){}
      });
    }
  },[currentPath,collapsed,vaultTick]);

  const navigateTo=Pf.useCallback((nextPath,pushStack)=>{
    const clean=nextPath||"";
    if(groupRef.current){
      const scroller=groupRef.current.closest("div.vertical-tabs");
      if(scroller){
        pendingScrollRef.current={scroller,prevTop:scroller.scrollTop,headerTop:groupRef.current.offsetTop};
      }
    }
    if(pushStack&&clean!==currentPath){
      setDrillStack(prev=>[...prev,currentPath]);
    }
    setCurrentPath(clean);
    setQuery("");
  },[currentPath]);

  const goBack=Pf.useCallback(()=>{
    if(!currentPath)return;
    if(drillStack.length>0){
      const prevPath=drillStack[drillStack.length-1];
      setDrillStack(s=>s.slice(0,-1));
      navigateTo(prevPath,!1);
      return;
    }
    const idx=currentPath.lastIndexOf("/");
    navigateTo(idx===-1?"":currentPath.slice(0,idx),!1);
  },[currentPath,drillStack,navigateTo]);

  const goRoot=Pf.useCallback(()=>{
    setDrillStack([]);
    navigateTo("",!1);
  },[navigateTo]);

  const toggleCollapse=Pf.useCallback(()=>setCollapsed(c=>!c),[]);
  const toggleShortcuts=Pf.useCallback(()=>setShortcutsCollapsed(c=>!c),[]);
  const toggleSearch=Pf.useCallback(()=>{
    setSearchOpen(open=>{
      if(open)setQuery("");
      return!open;
    });
  },[]);
  const toggleSort=Pf.useCallback(()=>{
    setUserSortOverrides(prev=>{
      const cur=entries.sortMode;
      const next=cur==="filename-asc"?"modified-desc":"filename-asc";
      return{...prev,[currentPath]:next};
    });
  },[entries.sortMode,currentPath]);

  const revealActiveFile=Pf.useCallback(()=>{
    try{
      const f=app&&app.workspace&&app.workspace.getActiveFile?app.workspace.getActiveFile():null;
      if(!f)return;
      const parentPath=f.parent&&f.parent.path&&f.parent.path!=="/"?f.parent.path:"";
      setCollapsed(!1);
      setActiveFilePath(f.path);
      pendingRevealRef.current=!0;
      if(parentPath!==currentPath){
        navigateTo(parentPath,!0);
      }else{
        setQuery("");
        window.requestAnimationFrame(()=>{
          try{
            const activeEl=groupRef.current&&groupRef.current.querySelector(".vt-nav-item.is-active");
            if(activeEl&&typeof activeEl.scrollIntoView==="function"){
              activeEl.scrollIntoView({block:"nearest",behavior:"smooth"});
            }
          }catch(_e){}
        });
      }
    }catch(_e){}
  },[app,currentPath,navigateTo]);

  const openFileMenu=Pf.useCallback((e,file)=>{
    e.preventDefault();
    e.stopPropagation();
    if(!Ue||!Ue.Menu)return;
    const menu=new Ue.Menu();
    menu.addItem(item=>{
      item.setTitle("在新标签页中打开").setIcon("file-plus").onClick(()=>{void _vtOpenFileInMainWorkspace(app,file,!0)});
    });
    menu.addItem(item=>{
      item.setTitle("在右侧分栏打开").setIcon("separator-vertical").onClick(()=>{
        try{
          const ws=app.workspace;
          const leaf=ws.getLeaf("split");
          void leaf.openFile(file,{active:!0});
        }catch(_e){}
      });
    });
    menu.addSeparator();
    try{app.workspace.trigger("file-menu",menu,file,"vertical-tabs-navigator")}catch(_e){}
    menu.showAtMouseEvent(e.nativeEvent);
  },[app]);

  const openFolderMenu=Pf.useCallback((e,folder)=>{
    e.preventDefault();
    e.stopPropagation();
    if(!Ue||!Ue.Menu)return;
    const menu=new Ue.Menu();
    menu.addItem(item=>{
      item.setTitle("打开此文件夹").setIcon("folder-open").onClick(()=>{navigateTo(folder.path,!0)});
    });
    menu.addSeparator();
    try{app.workspace.trigger("file-menu",menu,folder,"vertical-tabs-navigator")}catch(_e){}
    menu.showAtMouseEvent(e.nativeEvent);
  },[app,navigateTo]);

  const segments=currentPath?currentPath.split("/").filter(Boolean):[];
  const currentFolderName=segments.length?segments[segments.length-1]:"";
  const depth=segments.length;
  const sortTooltip=entries.sortMode==="filename-asc"?"当前：按名称排序（点击切修改时间）":"当前：按修改时间排序（点击切名称）";
  const showShortcuts=!currentPath&&!query.trim()&&nnCfg.shortcuts.length>0;

  return(0,ln.jsxs)("div",{
    ref:groupRef,
    className:"tree-item is-group nav-folder vt-nav-group"+(collapsed?" is-collapsed":""),
    "data-type":"vt-nav-group",
    children:[
      (0,ln.jsxs)("div",{
        className:"tree-item-self is-clickable vt-nav-group-header",
        onClick:toggleCollapse,
        children:[
          (0,ln.jsx)("div",{className:"tree-item-icon",children:(0,ln.jsx)(_VtIcon,{name:"right-triangle"})}),
          (0,ln.jsx)("div",{className:"tree-item-inner",children:(0,ln.jsx)("div",{className:"tree-item-inner-text vt-nav-header-title",children:currentPath?currentFolderName:"文件导航"})}),
          (0,ln.jsxs)("div",{
            className:"tree-item-flair-outer vt-nav-header-actions",
            onClick:e=>e.stopPropagation(),
            children:[
              currentPath?(0,ln.jsx)(Re,{icon:"arrow-left",action:"nav-back",tooltip:"返回上级文件夹",onClick:goBack}):null,
              depth>=2?(0,ln.jsx)(Re,{icon:"home",action:"nav-home",tooltip:"返回根目录",onClick:goRoot}):null,
              (0,ln.jsx)(Re,{icon:"search",action:"nav-search",tooltip:"筛选文件",isActive:searchOpen,onClick:toggleSearch}),
              (0,ln.jsx)(Re,{icon:"arrow-up-down",action:"nav-sort",tooltip:sortTooltip,onClick:toggleSort}),
              (0,ln.jsx)(Re,{icon:"crosshair",action:"nav-reveal",tooltip:"定位当前文件",onClick:revealActiveFile})
            ]
          })
        ]
      }),
      !collapsed?(0,ln.jsxs)("div",{
        className:"tree-item-children vt-nav-children",
        children:[
          searchOpen?(0,ln.jsxs)("div",{
            className:"vt-nav-search-wrap",
            children:[
              (0,ln.jsx)("input",{
                ref:searchInputRef,
                type:"text",
                className:"vt-nav-search-input",
                value:query,
                placeholder:currentPath?("筛选「"+currentFolderName+"」..."):"筛选全库文件与文件夹...",
                onChange:e=>setQuery(e.target.value),
                onKeyDown:e=>{
                  if(e.key==="Escape"){
                    e.stopPropagation();
                    if(query)setQuery("");
                    else setSearchOpen(!1);
                  }
                }
              }),
              query?(0,ln.jsx)("button",{
                type:"button",
                className:"vt-nav-search-clear clickable-icon",
                "aria-label":"清除筛选",
                onClick:()=>{setQuery("");if(searchInputRef.current)searchInputRef.current.focus()},
                children:(0,ln.jsx)(_VtIcon,{name:"x"})
              }):null
            ]
          }):null,
          currentPath&&!query.trim()?(0,ln.jsxs)("div",{
            className:"vt-nav-breadcrumb",
            children:[
              (0,ln.jsx)("span",{className:"vt-nav-crumb is-clickable",onClick:goRoot,children:"根目录"}),
              segments.map((seg,i)=>{
                const p=segments.slice(0,i+1).join("/");
                const isLast=i===segments.length-1;
                return(0,ln.jsxs)(Pf.Fragment,{children:[
                  (0,ln.jsx)("span",{className:"vt-nav-crumb-sep",children:"/"}),
                  (0,ln.jsx)("span",{
                    className:"vt-nav-crumb"+(isLast?" is-current":" is-clickable"),
                    onClick:isLast?void 0:()=>navigateTo(p,!0),
                    children:seg
                  })
                ]},p);
              })
            ]
          }):null,
          showShortcuts?(0,ln.jsxs)("div",{
            className:"vt-nav-shortcuts"+(shortcutsCollapsed?" is-collapsed":""),
            children:[
              (0,ln.jsxs)("div",{
                className:"vt-nav-section-label is-clickable",
                onClick:toggleShortcuts,
                children:[
                  (0,ln.jsx)(_VtIcon,{name:"right-triangle",className:"vt-nav-mini-tri"}),
                  (0,ln.jsx)(_VtIcon,{name:"star",className:"vt-nav-mini-star"}),
                  (0,ln.jsx)("span",{children:"快捷方式"})
                ]
              }),
              !shortcutsCollapsed?nnCfg.shortcuts.map((sc,idx)=>{
                if(!sc||!sc.path)return null;
                const scObj=app&&app.vault?app.vault.getAbstractFileByPath(sc.path):null;
                if(!scObj)return null;
                const isFolder=sc.type==="folder"||_vtIsFolderObj(scObj);
                const label=scObj.name||sc.path.split("/").pop()||sc.path;
                const color=isFolder?nnCfg.folderColors[sc.path]:void 0;
                return(0,ln.jsx)("div",{
                  className:"tree-item is-tab vt-nav-item"+(isFolder?" vt-nav-folder":" vt-nav-file")+" vt-nav-shortcut-item",
                  children:(0,ln.jsxs)("div",{
                    className:"tree-item-self is-clickable"+(!isFolder&&activeFilePath===scObj.path?" is-active":""),
                    title:sc.path,
                    onClick:e=>{
                      if(isFolder)navigateTo(scObj.path,!0);
                      else void _vtOpenFileInMainWorkspace(app,scObj,e.metaKey||e.ctrlKey);
                    },
                    onContextMenu:e=>{
                      if(isFolder)openFolderMenu(e,scObj);
                      else openFileMenu(e,scObj);
                    },
                    children:[
                      (0,ln.jsx)("div",{className:"tree-item-icon",style:color?{color}:void 0,children:(0,ln.jsx)(_VtIcon,{name:isFolder?"folder":_vtFileIconName(scObj)})}),
                      (0,ln.jsx)("div",{className:"tree-item-inner",children:(0,ln.jsx)("div",{className:"tree-item-inner-text",style:color?{color}:void 0,children:isFolder?label:_vtFileDisplayName(scObj)})}),
                      isFolder?(0,ln.jsx)("div",{className:"tree-item-flair-outer vt-nav-meta",children:(0,ln.jsx)("span",{className:"vt-nav-drill-chevron",children:(0,ln.jsx)(_VtIcon,{name:"chevron-right"})})}):null
                    ]
                  })
                },"sc:"+idx+":"+sc.path);
              }):null
            ]
          }):null,
          entries.folders.map(folder=>{
            const color=nnCfg.folderColors[folder.path];
            const count=_vtCountFolderItems(folder,nnCfg.hiddenFolders);
            const relParent=query.trim()&&folder.parent&&folder.parent.path&&folder.parent.path!=="/"?folder.parent.path:"";
            return(0,ln.jsx)("div",{
              className:"tree-item is-tab vt-nav-item vt-nav-folder",
              "data-path":folder.path,
              children:(0,ln.jsxs)("div",{
                className:"tree-item-self is-clickable",
                title:folder.path,
                onClick:()=>navigateTo(folder.path,!0),
                onContextMenu:e=>openFolderMenu(e,folder),
                children:[
                  (0,ln.jsx)("div",{className:"tree-item-icon",style:color?{color}:void 0,children:(0,ln.jsx)(_VtIcon,{name:"folder"})}),
                  (0,ln.jsxs)("div",{
                    className:"tree-item-inner",
                    children:[
                      (0,ln.jsx)("div",{className:"tree-item-inner-text",style:color?{color}:void 0,children:folder.name}),
                      relParent?(0,ln.jsx)("div",{className:"vt-nav-subpath",children:relParent}):null
                    ]
                  }),
                  (0,ln.jsxs)("div",{
                    className:"tree-item-flair-outer vt-nav-meta",
                    children:[
                      count>0?(0,ln.jsx)("span",{className:"vt-nav-count",children:count}):null,
                      (0,ln.jsx)("span",{className:"vt-nav-drill-chevron",children:(0,ln.jsx)(_VtIcon,{name:"chevron-right"})})
                    ]
                  })
                ]
              })
            },"d:"+folder.path);
          }),
          entries.files.map(file=>{
            const isActive=activeFilePath===file.path;
            const isPinned=_vtIsPinnedInFolder(file.path,nnCfg);
            const relParent=query.trim()&&file.parent&&file.parent.path&&file.parent.path!=="/"?file.parent.path:"";
            return(0,ln.jsx)("div",{
              className:"tree-item is-tab vt-nav-item vt-nav-file"+(isActive?" is-active":""),
              "data-path":file.path,
              children:(0,ln.jsxs)("div",{
                className:"tree-item-self is-clickable"+(isActive?" is-active":""),
                title:file.path,
                onClick:e=>void _vtOpenFileInMainWorkspace(app,file,e.metaKey||e.ctrlKey),
                onAuxClick:e=>{if(e.button===1){e.preventDefault();void _vtOpenFileInMainWorkspace(app,file,!0)}},
                onContextMenu:e=>openFileMenu(e,file),
                children:[
                  (0,ln.jsx)("div",{className:"tree-item-icon",children:(0,ln.jsx)(_VtIcon,{name:_vtFileIconName(file)})}),
                  (0,ln.jsxs)("div",{
                    className:"tree-item-inner",
                    children:[
                      (0,ln.jsx)("div",{className:"tree-item-inner-text",children:_vtFileDisplayName(file)}),
                      relParent?(0,ln.jsx)("div",{className:"vt-nav-subpath",children:relParent}):null
                    ]
                  }),
                  isPinned?(0,ln.jsx)("div",{className:"tree-item-flair-outer vt-nav-pin",children:(0,ln.jsx)(_VtIcon,{name:"pin"})}):null
                ]
              })
            },"f:"+file.path);
          }),
          entries.hasMore?(0,ln.jsx)("div",{className:"vt-nav-empty",children:"仅显示前 80 项，请输入更精确关键词"}):null,
          entries.folders.length===0&&entries.files.length===0?(0,ln.jsx)("div",{className:"vt-nav-empty",children:query.trim()?"无匹配项目":"此文件夹为空"}):null
        ]
      }):null
    ]
  });
});
"""
    + MARKER_END
)

# Each hunk supports 1+ source targets (unpatched or v1-patched) -> single v2 replacement.
HUNKS = [
    (
        "localize + New group button title to 新建分组",
        [
            'KT=()=>{let e=Wr(),t=e.workspace,{lockFocusOnLeaf:n}=R();return(0,ZT.jsx)(Un,{title:"New group",icon:"plus",id:"slot-new",isTab:!1,isGroupSlot:!0,',
        ],
        'KT=()=>{let e=Wr(),t=e.workspace,{lockFocusOnLeaf:n}=R();return(0,ZT.jsx)(Un,{title:"新建分组",icon:"plus",id:"slot-new",isTab:!1,isGroupSlot:!0,',
    ),
    (
        "move + 新建分组 to top and mount _VtNavGroup below tab groups inside JT",
        [
            'children:(0,ln.jsx)("div",{className:$n(h),children:(0,ln.jsxs)(qw,{sensors:c,collisionDetection:Mw,onDragStart:v,onDragEnd:m=>void b(m),children:[(0,ln.jsxs)(gf,{items:[...e,"slot-new"],children:[e.map(m=>{let g=t.get(m);if(!g)return null;let{group:w,groupType:T,leafIDs:E}=g;return(0,ln.jsx)(qT,{type:T,group:w,children:(C,I)=>(0,ln.jsxs)(gf,{items:[...E,`slot-${m}`],children:[E.map((W,P,N)=>{var te;let q=P===N.length-1,J=(te=n.get(W))==null?void 0:te.leaf;return J?(0,ln.jsx)($T,{leaf:J,index:P+1,isLast:q,isSingleGroup:C,viewType:I},W):null}),(0,ln.jsx)(XT,{group:g.group,groupID:m})]})},m)}),(0,ln.jsx)(KT,{})]}),(0,QT.createPortal)((0,ln.jsx)(Xw,{}),activeDocument.body)]})})})};',
            'children:(0,ln.jsx)("div",{className:$n(h),children:(0,ln.jsxs)(qw,{sensors:c,collisionDetection:Mw,onDragStart:v,onDragEnd:m=>void b(m),children:[(0,ln.jsxs)(gf,{items:["slot-new",...e],children:[(0,ln.jsx)(KT,{}),e.map(m=>{let g=t.get(m);if(!g)return null;let{group:w,groupType:T,leafIDs:E}=g;return(0,ln.jsx)(qT,{type:T,group:w,children:(C,I)=>(0,ln.jsxs)(gf,{items:[...E,`slot-${m}`],children:[E.map((W,P,N)=>{var te;let q=P===N.length-1,J=(te=n.get(W))==null?void 0:te.leaf;return J?(0,ln.jsx)($T,{leaf:J,index:P+1,isLast:q,isSingleGroup:C,viewType:I},W):null}),(0,ln.jsx)(XT,{group:g.group,groupID:m})]})},m)})]}),(0,QT.createPortal)((0,ln.jsx)(Xw,{}),activeDocument.body)]})})})};',
        ],
        'children:(0,ln.jsxs)("div",{className:$n(h),children:[(0,ln.jsxs)(qw,{sensors:c,collisionDetection:Mw,onDragStart:v,onDragEnd:m=>void b(m),children:[(0,ln.jsxs)(gf,{items:["slot-new",...e],children:[(0,ln.jsx)(KT,{}),e.map(m=>{let g=t.get(m);if(!g)return null;let{group:w,groupType:T,leafIDs:E}=g;return(0,ln.jsx)(qT,{type:T,group:w,children:(C,I)=>(0,ln.jsxs)(gf,{items:[...E,`slot-${m}`],children:[E.map((W,P,N)=>{var te;let q=P===N.length-1,J=(te=n.get(W))==null?void 0:te.leaf;return J?(0,ln.jsx)($T,{leaf:J,index:P+1,isLast:q,isSingleGroup:C,viewType:I},W):null}),(0,ln.jsx)(XT,{group:g.group,groupID:m})]})},m)})]}),(0,QT.createPortal)((0,ln.jsx)(Xw,{}),activeDocument.body)]}),(0,ln.jsx)(_VtNavGroup,{})]})})};',
    ),
    (
        "register toggle command and cleanup legacy bottom dock in vertical-tabs onload",
        [
            "this.app.workspace.onLayoutReady(()=>{Pp(),this.openVerticalTabs(),window.setTimeout(()=>{R.getState().refreshToggleButtons(this.app)},100)})",
            'this.addCommand({id:"vt-toggle-navigator-bottom-dock",name:"垂直标签栏：切换底部停靠 Notebook Navigator",callback:()=>{void _vtToggleNavigatorBottomDock(this.app)}}),this.app.workspace.onLayoutReady(()=>{Pp(),this.openVerticalTabs(),window.setTimeout(()=>{R.getState().refreshToggleButtons(this.app)},100),window.setTimeout(()=>{void _vtEnsureNavigatorBottomDock(this.app,!1)},450)})',
        ],
        'this.addCommand({id:"vt-toggle-inline-navigator",name:"垂直标签栏：展开/折叠内置文件导航分组",callback:()=>{window.dispatchEvent(new CustomEvent("vt-inline-nav-toggle"))}}),this.app.workspace.onLayoutReady(()=>{Pp(),this.openVerticalTabs(),window.setTimeout(()=>{R.getState().refreshToggleButtons(this.app)},100),window.setTimeout(()=>{void _vtCleanupLegacyNavigatorBottomDock(this.app)},450)})',
    ),
]


def verify_syntax(path: str) -> None:
    node = shutil.which("node")
    if not node:
        return
    res = subprocess.run([node, "--check", path], capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"node --check failed:\n{res.stderr}")


def _strip_block(js: str, start_marker: str, end_marker: str) -> tuple[str, bool]:
    if start_marker not in js or end_marker not in js:
        return js, False
    pat = re.escape(start_marker) + r".*?" + re.escape(end_marker) + r"\r?\n?"
    new_js, count = re.subn(pat, "", js, count=1, flags=re.S)
    return new_js, count == 1


def check_status() -> int:
    if not os.path.exists(MAIN_JS):
        print(f"MISSING: {MAIN_JS}")
        return 2
    js = open(MAIN_JS, encoding="utf-8").read()
    all_patched = (
        MARKER_START in js
        and MARKER_END in js
        and LEGACY_START not in js
        and all(rep in js for _, _, rep in HUNKS)
    )
    if all_patched:
        print("STATUS: ALREADY_PATCHED (v2 inline nav group + 3/3 hunks present)")
        return 0
    if LEGACY_START in js:
        print("STATUS: LEGACY_V1_DETECTED (ready to upgrade to v2)")
        return 1
    missing = [name for name, tgts, rep in HUNKS if rep not in js and not any(t in js for t in tgts)]
    if missing:
        print("STATUS: ANCHOR_MISMATCH:", missing)
        return 1
    print("STATUS: READY_TO_PATCH")
    return 1


def apply_patch() -> int:
    if not os.path.exists(MAIN_JS):
        print(f"ERROR: vertical-tabs not found at {MAIN_JS}", file=sys.stderr)
        return 2
    js = open(MAIN_JS, encoding="utf-8").read()
    if (
        MARKER_START in js
        and MARKER_END in js
        and LEGACY_START not in js
        and all(rep in js for _, _, rep in HUNKS)
    ):
        verify_syntax(MAIN_JS)
        print("ALREADY_PATCHED (idempotent no-op, syntax OK)")
        return 0

    os.makedirs(os.path.dirname(BACKUP_JS), exist_ok=True)
    if not os.path.exists(BACKUP_JS):
        shutil.copy2(MAIN_JS, BACKUP_JS)

    new_js = js
    new_js, _ = _strip_block(new_js, LEGACY_START, LEGACY_END)
    new_js, _ = _strip_block(new_js, MARKER_START, MARKER_END)

    anchor = "var ou=class extends Ue.Plugin{"
    if new_js.count(anchor) != 1:
        raise RuntimeError(f"Plugin class anchor expected 1 match, found {new_js.count(anchor)}")
    new_js = new_js.replace(anchor, INLINE_NAV_JS + "\n" + anchor, 1)

    for name, tgts, rep in HUNKS:
        if rep in new_js:
            continue
        matched = False
        for tgt in tgts:
            cnt = new_js.count(tgt)
            if cnt == 1:
                new_js = new_js.replace(tgt, rep, 1)
                matched = True
                break
            if cnt > 1:
                raise RuntimeError(f"Hunk '{name}' expected 1 match, found {cnt}")
        if not matched:
            raise RuntimeError(f"Hunk '{name}' did not match any supported anchor")

    tmp_js = os.path.join(PLUGIN_DIR, ".tmp_vt_inline_nav_main.js")
    with open(tmp_js, "w", encoding="utf-8") as f:
        f.write(new_js)
    try:
        verify_syntax(tmp_js)
        os.replace(tmp_js, MAIN_JS)
    except Exception:
        if os.path.exists(tmp_js):
            os.remove(tmp_js)
        raise

    print(f"PATCH_APPLIED_OK (v2 inline nav group + 3/3 hunks; backup={BACKUP_JS})")
    return 0


def restore_backup() -> int:
    if not os.path.exists(BACKUP_JS):
        print("ERROR: Backup file not found.", file=sys.stderr)
        return 1
    shutil.copy2(BACKUP_JS, MAIN_JS)
    verify_syntax(MAIN_JS)
    print("RESTORED_FROM_BACKUP_OK")
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="Patch vertical-tabs: top New group + inline collapsible Navigator group (v2).")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--check", action="store_true")
    group.add_argument("--apply", action="store_true")
    group.add_argument("--restore", action="store_true")
    args = parser.parse_args()
    if args.check:
        sys.exit(check_status())
    if args.apply:
        sys.exit(apply_patch())
    if args.restore:
        sys.exit(restore_backup())


if __name__ == "__main__":
    main()
