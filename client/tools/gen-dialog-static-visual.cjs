#!/usr/bin/env node
/**
 * 弹窗静态外观烘焙（#2300）
 *
 * 把排行榜行 / 我的名次条 / 世界地图选中圈 / 战魂卡按钮 / 页签两态这类
 * **静态几何、描边、配色、字号**烘成 prefab 里的静态 Sprite / Label，
 * 组件退化为 View：只写动态文本、切 active、绑事件。
 *
 * 幂等：按名字判重，已有 baked 节点就跳过；改已有 prefab 走 prefab-patch 最小补丁。
 * 形状 PNG 由 gen-common-control-baked.writeShape 生成（内容 hash 命名，重复写字节一致）。
 *
 * 用法：node client/tools/gen-dialog-static-visual.cjs
 */
"use strict";
const fs = require("fs");
const path = require("path");
const patch = require("./lib/prefab-patch.cjs");
const { scriptType, color, vec2, size } = require("./lib/prefab-builder.cjs");
const { writeShape } = require("./gen-common-control-baked.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const LEADERBOARD_ROW = scriptType("ui/components/dialogs/LeaderboardRow.ts.meta");
const LEADERBOARD_SELF = scriptType("ui/components/dialogs/LeaderboardSelfRow.ts.meta");
const WORLD_MAP_BODY = scriptType("ui/components/dialogs/WorldMapBody.ts.meta");
const CARD = scriptType("ui/components/common/Card.ts.meta");
const TAB_ITEM = scriptType("ui/components/dialogs/TabItem.ts.meta");

function compOf(objs, type) { return objs.findIndex((o) => o && o.__type__ === type); }
function compOnNode(objs, nodeId, type) {
  return objs.findIndex((o) => o && o.__type__ === type && o.node?.__id__ === nodeId);
}
function nodeSize(objs, nodeId) {
  const ut = objs.find((o) => o && o.__type__ === "cc.UITransform" && o.node?.__id__ === nodeId);
  const s = ut?._contentSize;
  return { w: Math.max(1, Math.round(s?.width ?? 1)), h: Math.max(1, Math.round(s?.height ?? 1)) };
}
function rgba(c, fallback) {
  if (c && typeof c.r === "number") return [c.r, c.g, c.b, c.a ?? 255];
  return fallback;
}
function detachGraphics(ctx, nodeId) {
  const objs = ctx.b.objs;
  const g = compOnNode(objs, nodeId, "cc.Graphics");
  if (g < 0 || objs[g]._enabled === false) return false;
  const comps = objs[nodeId]._components ?? [];
  const i = comps.findIndex((r) => r.__id__ === g);
  if (i >= 0) comps.splice(i, 1);
  objs[g]._enabled = false;
  return true;
}
/** 加一枚烘好的静态底板（外层描边色铺满 + 内缩 1px 底色） */
function addPlate(ctx, hostId, name, w, h, radius, border, fill) {
  const objs = ctx.b.objs;
  const existing = (objs[hostId]._children ?? []).map((r) => objs[r.__id__]).find((n) => n && n._name === name);
  if (existing) return objs.indexOf(existing);
  const shape = writeShape({
    w, h,
    layers: [
      { kind: "round", w, h, r: radius, color: border },
      { kind: "round", w: Math.max(1, w - 2), h: Math.max(1, h - 2), r: Math.max(0, radius - 1), color: fill, cx: 0, cy: 0 },
    ],
  });
  const nodeId = ctx.b.group(name, hostId, { w, h, anchor: [0.5, 0.5] });
  ctx.b.component("cc.Sprite", nodeId, {
    _customMaterial: null, _srcBlendFactor: 2, _dstBlendFactor: 4,
    _color: color(255, 255, 255, 255),
    _spriteFrame: { __uuid__: shape.frame, __expectedType__: "cc.SpriteFrame" },
    _type: 0, _fillType: 0, _sizeMode: 0, _fillCenter: vec2(0, 0), _fillStart: 0, _fillRange: 0,
    _trim: false, _isFlipX: false, _isFlipY: false,
  });
  ctx.b.component("cc.Widget", nodeId, {
    _alignFlags: 45, _target: null, _left: 0, _right: 0, _top: 0, _bottom: 0,
    _horizontalCenter: 0, _verticalCenter: 0,
    _isAbsLeft: true, _isAbsRight: true, _isAbsTop: true, _isAbsBottom: true,
    _isAbsHorizontalCenter: true, _isAbsVerticalCenter: true,
    _originalWidth: w, _originalHeight: h, _alignMode: 2, _lockFlags: 0,
  });
  // 底板永远排在最前（文字下面）
  const children = ctx.b.objs[hostId]._children;
  const idx = children.findIndex((r) => r.__id__ === nodeId);
  if (idx > 0) { children.splice(idx, 1); children.unshift({ __id__: nodeId }); }
  return nodeId;
}
function bakeLeaderboardRow() {
  const rel = "ui/prefabs/dialogs/LeaderboardRow.prefab";
  const ctx = patch.load(rel);
  const objs = ctx.b.objs;
  const ci = compOf(objs, LEADERBOARD_ROW);
  if (ci < 0) throw new Error(`${rel}: 找不到 LeaderboardRow 组件`);
  const comp = objs[ci];
  const nodeId = comp.node.__id__;
  const { w, h } = nodeSize(objs, nodeId);
  const r = comp.radius ?? 4;
  const normal = addPlate(ctx, nodeId, "baked_normal_plate", w, h, r,
    rgba(comp.border, [44, 33, 22, 255]), rgba(comp.fill, [18, 12, 7, 255]));
  const self = addPlate(ctx, nodeId, "baked_self_plate", w, h, r,
    rgba(comp.selfBorder, [232, 200, 135, 255]), rgba(comp.selfFill, [34, 26, 17, 255]));
  objs[nodeId]._children.find((r0) => r0.__id__ === self) && (objs[self]._active = false);
  comp.bakedNormalNode = { __id__: normal };
  comp.bakedSelfNode = { __id__: self };
  for (const k of ["fill", "border", "selfFill", "selfBorder", "radius"]) delete comp[k];
  const changedGraphics = detachGraphics(ctx, nodeId);
  if (normal >= 0 || self >= 0 || changedGraphics) { patch.commit(ctx); console.log("[dialog-visual] LeaderboardRow 静态底板已烘"); }
}
function bakeLeaderboardSelf() {
  const rel = "ui/prefabs/dialogs/LeaderboardFrame.prefab";
  const ctx = patch.load(rel);
  const objs = ctx.b.objs;
  const ci = compOf(objs, LEADERBOARD_SELF);
  if (ci < 0) throw new Error(`${rel}: 找不到 LeaderboardSelfRow 组件`);
  const comp = objs[ci];
  const nodeId = comp.node.__id__;
  const { w, h } = nodeSize(objs, nodeId);
  const plate = addPlate(ctx, nodeId, "baked_self_plate", w, h, comp.radius ?? 4,
    rgba(comp.border, [140, 106, 51, 255]), rgba(comp.fill, [25, 18, 9, 255]));
  comp.bakedPlateNode = { __id__: plate };
  if (!patch.hasChild(objs, nodeId, "SelfLabelBaked")) {
    // 文字改烘一枚新的 TextLabel（颜色 / 字号写进实例 override），旧节点保留但隐藏
    const oldLabel = comp.selfLabelNode?.__id__;
    const labelId = ctx.b.text("SelfLabelBaked", nodeId, {
      text: "", w, h, fontSize: comp.textFontSize ?? 11,
      color: rgba(comp.textColor, [232, 200, 135, 255]), overflow: 1,
    });
    comp.selfLabelNode = { __id__: labelId };
    if (Number.isInteger(oldLabel)) objs[oldLabel]._active = false;
  }
  for (const k of ["fill", "border", "radius", "textColor", "textFontSize"]) delete comp[k];
  const changedGraphics = detachGraphics(ctx, nodeId);
  if (plate >= 0 || changedGraphics) { patch.commit(ctx); console.log("[dialog-visual] 我的名次条静态底板已烘"); }
}
function bakeWorldMapSelected() {
  const rel = "ui/prefabs/dialogs/WorldMapDialog.prefab";
  const ctx = patch.load(rel);
  const objs = ctx.b.objs;
  const nodeId = patch.findNode(objs, "world_map_selected");
  if (nodeId < 0) throw new Error(`${rel}: 找不到 world_map_selected`);
  if (!patch.hasChild(objs, nodeId, "baked_selected_ring")) {
    const { w, h } = nodeSize(objs, nodeId);
    const g = objs[compOnNode(objs, nodeId, "cc.Graphics")];
    const stroke = rgba(g?._lineColor, [232, 200, 135, 255]);
    const lw = Math.max(1, Math.round(g?._lineWidth ?? 2));
    const shape = writeShape({
      w: w + lw * 2, h: h + lw * 2, mask: false,
      layers: [{ kind: "ring", w, h, lineWidth: lw, r: Math.min(w, h) / 2, color: stroke }],
    });
    const ring = ctx.b.group("baked_selected_ring", nodeId, { w: w + lw * 2, h: h + lw * 2, anchor: [0.5, 0.5] });
    ctx.b.component("cc.Sprite", ring, {
      _customMaterial: null, _srcBlendFactor: 2, _dstBlendFactor: 4,
      _color: color(255, 255, 255, 255),
      _spriteFrame: { __uuid__: shape.frame, __expectedType__: "cc.SpriteFrame" },
      _type: 0, _fillType: 0, _sizeMode: 0, _fillCenter: vec2(0, 0), _fillStart: 0, _fillRange: 0,
      _trim: false, _isFlipX: false, _isFlipY: false,
    });
    const bi = compOf(objs, WORLD_MAP_BODY);
    if (bi >= 0) objs[bi].selectedVisualNode = { __id__: ring };
    console.log("[dialog-visual] 世界地图选中圈已烘");
  }
  const changedGraphics = detachGraphics(ctx, nodeId);
  if (changedGraphics) patch.commit(ctx);
}
function bakeWarSoulButton() {
  const rel = "ui/prefabs/dialogs/WarSoulDialog.prefab";
  const ctx = patch.load(rel);
  const objs = ctx.b.objs;
  const ci = compOf(objs, CARD);
  if (ci < 0) return;
  const nodeId = objs[ci].node.__id__;
  if (compOnNode(objs, nodeId, "cc.Button") < 0) {
    ctx.b.component("cc.Button", nodeId, {
      _name: "", _objFlags: 0, _enabled: true,
      _normalMaterial: null, _zoomScale: 1.1, _duration: 0.1,
      _target: null, _interactable: true, _transition: 3,
      _spriteState: { normal: null, pressed: null, hover: null, disabled: null },
      _colorState: { normal: { __type__: "cc.Color", r: 255, g: 255, b: 255, a: 255 }, pressed: { __type__: "cc.Color", r: 255, g: 255, b: 255, a: 255 }, hover: { __type__: "cc.Color", r: 255, g: 255, b: 255, a: 255 }, disabled: { __type__: "cc.Color", r: 255, g: 255, b: 255, a: 255 } },
      _defaultScale: 1, _clickEvents: [],
    });
    patch.commit(ctx);
    console.log("[dialog-visual] 战魂卡 Button 已烘");
  }
}
function createSpriteNode(ctx, hostId, name, frameUuid, tint, w, h) {
  const objs = ctx.b.objs;
  const existing = (objs[hostId]._children ?? []).map((r) => objs[r.__id__]).find((n) => n && n._name === name);
  if (existing) return objs.indexOf(existing);
  const id = ctx.b.group(name, hostId, { w, h, anchor: [0.5, 0.5] });
  ctx.b.component("cc.Sprite", id, {
    _customMaterial: null, _srcBlendFactor: 2, _dstBlendFactor: 4,
    _color: color(tint[0], tint[1], tint[2], tint[3] ?? 255),
    _spriteFrame: { __uuid__: frameUuid, __expectedType__: "cc.SpriteFrame" },
    _type: 0, _fillType: 0, _sizeMode: 0, _fillCenter: vec2(0, 0), _fillStart: 0, _fillRange: 0,
    _trim: false, _isFlipX: false, _isFlipY: false,
  });
  ctx.b.component("cc.Widget", id, {
    _alignFlags: 45, _target: null, _left: 0, _right: 0, _top: 0, _bottom: 0,
    _horizontalCenter: 0, _verticalCenter: 0,
    _isAbsLeft: true, _isAbsRight: true, _isAbsTop: true, _isAbsBottom: true,
    _isAbsHorizontalCenter: true, _isAbsVerticalCenter: true,
    _originalWidth: w, _originalHeight: h, _alignMode: 2, _lockFlags: 0,
  });
  const children = objs[hostId]._children;
  const idx = children.findIndex((r) => r.__id__ === id);
  if (idx > 0) { children.splice(idx, 1); children.unshift({ __id__: id }); }
  return id;
}

function bakeTabItems() {
  const root = path.join(ASSETS, "ui/prefabs");
  let touched = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) { walk(f); continue; }
      if (!e.name.endsWith(".prefab")) continue;
      const rel = path.relative(ASSETS, f).replace(/\\/g, "/");
      const text = fs.readFileSync(f, "utf8");
      if (!text.includes(TAB_ITEM)) continue;
      const ctx = patch.load(rel);
      const objs = ctx.b.objs;
      let changed = false;
      for (const comp of objs.slice()) {
        if (!comp || comp.__type__ !== TAB_ITEM || comp.__bakedTab === true) continue;
        const nodeId = comp.node?.__id__;
        if (!Number.isInteger(nodeId)) continue;
        const { w, h } = nodeSize(objs, nodeId);
        const radius = comp.radius ?? 4;
        const fontSize = comp.fontSize ?? 11;
        const activeFill = rgba(comp.activeFill, [194, 146, 69, 255]);
        const idleFill = rgba(comp.idleFill, [0, 0, 0, 87]);
        const idleBorder = rgba(comp.idleBorder, [194, 146, 69, 36]);
        const activeText = rgba(comp.activeText, [26, 18, 6, 255]);
        const idleText = rgba(comp.idleText, [237, 226, 204, 148]);
        const bg = comp.backgroundSprite?.__id__ != null ? objs[comp.backgroundSprite.__id__] : null;
        let activeVisual, idleVisual;
        if (bg?._spriteFrame) {
          // 原底图节点保留（其它引用可能还在），烘焙后把它透明化，避免与两态底重复渲染
          if (bg._color) bg._color.a = 0;
          const frame = bg._spriteFrame.__uuid__;
          activeVisual = createSpriteNode(ctx, nodeId, "baked_active_visual", frame,
            rgba(comp.activeTint, [255, 255, 255, 255]), w, h);
          idleVisual = createSpriteNode(ctx, nodeId, "baked_idle_visual", frame,
            rgba(comp.idleTint, [150, 150, 150, 255]), w, h);
        } else {
          activeVisual = addPlate(ctx, nodeId, "baked_active_visual", w, h, radius, activeFill, activeFill);
          idleVisual = addPlate(ctx, nodeId, "baked_idle_visual", w, h, radius, idleBorder, idleFill);
        }
        const oldLabel = comp.labelNode?.__id__;
        const labelIdle = ctx.b.text("TabLabelIdle", nodeId, { text: "", w, h, fontSize, color: idleText, overflow: 0 });
        const labelActive = ctx.b.text("TabLabelActive", nodeId, { text: "", w, h, fontSize, color: activeText, overflow: 0 });
        objs[labelActive]._active = false;
        if (Number.isInteger(oldLabel)) objs[oldLabel]._active = false;
        comp.bakedActiveNode = { __id__: activeVisual };
        comp.bakedIdleNode = { __id__: idleVisual };
        comp.bakedIdleLabelNode = { __id__: labelIdle };
        comp.bakedActiveLabelNode = { __id__: labelActive };
        for (const k of ["activeFill", "activeText", "idleFill", "idleText", "idleBorder", "radius", "fontSize", "backgroundSprite", "activeTint", "idleTint", "labelNode"]) delete comp[k];
        changed = detachGraphics(ctx, nodeId) || true;
        comp.__bakedTab = true;
      }
      if (changed) { patch.commit(ctx); touched++; }
    }
  };
  walk(root);
  console.log(`[dialog-visual] ${touched} 份 prefab 的页签两态已烘`);
}

/** 已烘过的图片底页签：把原 Sprite 透明化，防止与两态烘焙底重复渲染（幂等） */
function muteOldTabBackground() {
  const root = path.join(ASSETS, "ui/prefabs");
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) { walk(f); continue; }
      if (!e.name.endsWith(".prefab")) continue;
      const rel = path.relative(ASSETS, f).replace(/\\/g, "/");
      const objs = JSON.parse(fs.readFileSync(f, "utf8"));
      if (!objs.some((o) => o && o.__type__ === TAB_ITEM && o.__bakedTab === true)) continue;
      const ctx = patch.load(rel);
      const arr = ctx.b.objs;
      let changed = false;
      for (const comp of arr.slice()) {
        if (!comp || comp.__type__ !== TAB_ITEM || comp.__bakedTab !== true) continue;
        const id = comp.node?.__id__;
        const kids = (arr[id]?._children ?? []).map((r) => arr[r.__id__]?._name);
        if (!kids.includes("baked_active_visual")) continue;
        const rootSprite = arr.find((o) => o && o.__type__ === "cc.Sprite" && o.node?.__id__ === id);
        if (rootSprite?._color && rootSprite._color.a !== 0) { rootSprite._color.a = 0; changed = true; }
      }
      if (changed) { patch.commit(ctx); console.log(`[dialog-visual] ${path.basename(f)} 图片底页签原底已透明化`); }
    }
  };
  walk(root);
}

function main() {
  bakeTabItems();
  muteOldTabBackground();
  bakeLeaderboardRow();
  bakeLeaderboardSelf();
  bakeWorldMapSelected();
  bakeWarSoulButton();
}
if (require.main === module) main();
module.exports = { main };
