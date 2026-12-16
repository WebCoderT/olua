#!/usr/bin/env node
/**
 * 世界地图「静态节点」烘入器（worldmap-static 并行清理）
 *
 * 把高亮圈（选中标记）与连线层从 WorldMapDialog.ts 的运行时 new Node + Graphics
 * 改成 WorldMapDialog.prefab 里的常驻节点：描边色 / 线宽 / 半径烘进 prefab，
 * 运行时只切 active + setPosition（几何按数据画，样式只读 prefab）。
 *
 * 幂等：按节点名查找，已存在就复用并刷新样式，重复跑不会产生副本。
 * 用法：node client/tools/gen-worldmap-static.cjs
 */
const fs = require("fs");
const path = require("path");

const PREFAB = path.resolve(__dirname, "../assets/ui/prefabs/dialogs/WorldMapDialog.prefab");

/* 样式常量镜像 configs/worldMap.ts —— 生成器把它们烘进 prefab，运行时不再写 */
const STYLE = {
  route: { stroke: { r: 194, g: 146, b: 69, a: 132 }, lineWidth: 1.6 },
  selected: { stroke: { r: 232, g: 200, b: 135, a: 255 }, lineWidth: 1.4, radius: 7 },
};

const id = (i) => ({ __id__: i });
const vec3 = (x, y, z) => ({ __type__: "cc.Vec3", x, y, z });
const vec2 = (x, y) => ({ __type__: "cc.Vec2", x, y });
const size = (width, height) => ({ __type__: "cc.Size", width, height });
const quat = () => ({ __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 });
const color = (c) => ({ __type__: "cc.Color", ...c });
/** Cocos fileId 稳定即可（22 位 base64 形状），由名字派生，重跑不变 */
const fileId = (seed) => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let h = 2166136261;
  for (const ch of seed) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  let out = "";
  for (let i = 0; i < 22; i += 1) {
    const u = h >>> 0; // Math.imul 返回有符号数：不转无符号会取到 alphabet[负数] = undefined
    out += alphabet[u % 64];
    h = Math.floor(u / 64) + 7;
  }
  return out;
};

const raw = fs.readFileSync(PREFAB, "utf8");
const doc = JSON.parse(raw);
const push = (o) => { doc.push(o); return doc.length - 1; };
const nodeIndex = (name) => doc.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === name);
const compOf = (nodeId, type) => {
  const node = doc[nodeId];
  for (const ref of node._components || []) {
    if (doc[ref.__id__] && doc[ref.__id__].__type__ === type) return ref.__id__;
  }
  return -1;
};

const rootId = nodeIndex("WorldMapDialog");
const areaId = nodeIndex("world_map_area");
if (rootId < 0 || areaId < 0) throw new Error("[gen-worldmap-static] prefab 结构变了：找不到 WorldMapDialog / world_map_area");
const bodyId = doc.findIndex((o) => o && o.mapArea && o.hereBar && o.hereLabelNode);
if (bodyId < 0) throw new Error("[gen-worldmap-static] 找不到 WorldMapBody 序列化组件");

/** 造（或复用）一枚「UITransform + Graphics」常驻节点；所有颜色/线宽烘进 Graphics */
function ensureGraphicsNode(name, { stroke, lineWidth }, contentSize) {
  let nodeId = nodeIndex(name);
  if (nodeId < 0) {
    nodeId = push({
      __type__: "cc.Node", _name: name, _objFlags: 0, __editorExtras__: {},
      _parent: id(areaId), _children: [], _active: true, _components: [], _prefab: null,
      _lpos: vec3(0, 0, 0), _lrot: quat(), _lscale: vec3(1, 1, 1), _mobility: 0,
      _layer: 33554432, _euler: vec3(0, 0, 0), _id: "",
    });
    doc[areaId]._children.push(id(nodeId));
    const uiId = push({
      __type__: "cc.UITransform", _name: "", _objFlags: 0, __editorExtras__: {},
      node: id(nodeId), _enabled: true, _id: "", _priority: 0,
      _contentSize: size(contentSize.width, contentSize.height), _anchorPoint: vec2(0.5, 0.5), __prefab: null,
    });
    doc[nodeId]._components.push(id(uiId));
    doc[uiId].__prefab = id(push({ __type__: "cc.CompPrefabInfo", fileId: fileId(name + "_ui") }));

    const gId = push({
      __type__: "cc.Graphics", _name: "", _objFlags: 0, __editorExtras__: {},
      node: id(nodeId), _enabled: true, _id: "", _customMaterial: null,
      _srcBlendFactor: 2, _dstBlendFactor: 4, _color: color({ r: 255, g: 255, b: 255, a: 255 }),
      _lineWidth: lineWidth, _strokeColor: color(stroke), _lineJoin: 2, _lineCap: 0,
      _fillColor: color({ r: 255, g: 255, b: 255, a: 255 }), _miterLimit: 10, __prefab: null,
    });
    doc[nodeId]._components.push(id(gId));
    doc[gId].__prefab = id(push({ __type__: "cc.CompPrefabInfo", fileId: fileId(name + "_g") }));
    doc[nodeId]._prefab = id(push({
      __type__: "cc.PrefabInfo", root: id(rootId), asset: id(0), fileId: fileId(name + "_node"),
      instance: null, targetOverrides: null, nestedPrefabInstanceRoots: null,
    }));
  }
  // 幂等刷新：样式 / fileId 永远以常量为准（手改 prefab 跑一遍就归位）
  const gId = compOf(nodeId, "cc.Graphics");
  if (gId < 0) throw new Error(`[gen-worldmap-static] ${name} 缺 Graphics 组件`);
  doc[gId]._strokeColor = color(stroke);
  doc[gId]._lineWidth = lineWidth;
  doc[doc[nodeId]._prefab.__id__].fileId = fileId(name + "_node");
  for (const ref of doc[nodeId]._components) {
    const c = doc[ref.__id__];
    if (c && c.__prefab) doc[c.__prefab.__id__].fileId = fileId(name + (c.__type__ === "cc.Graphics" ? "_g" : "_ui"));
  }
  return nodeId;
}

const routeNode = ensureGraphicsNode("world_map_route", STYLE.route, { width: 928, height: 514 });
const selectedNode = ensureGraphicsNode("world_map_selected", STYLE.selected, { width: 20, height: 20 });
// 高亮圈默认隐藏，选中时由 TS 切 active + 摆位
doc[selectedNode]._active = false;

// 接线：Body @property 指向这两枚常驻节点
doc[bodyId].routeNode = id(routeNode);
doc[bodyId].selectedNode = id(selectedNode);
doc[bodyId].selectedRadius = STYLE.selected.radius;

const out = JSON.stringify(doc, null, 2) + "\n";
if (out !== raw) fs.writeFileSync(PREFAB, out, "utf8");
console.log(`[gen-worldmap-static] ${path.relative(process.cwd(), PREFAB)}: route=${routeNode} selected=${selectedNode} (active=${doc[selectedNode]._active})`);
