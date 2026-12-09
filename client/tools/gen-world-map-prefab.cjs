// 世界地图弹窗**本体** prefab 生成器（稿 27 新版：地图铺满 + 左上标题 + 右下角图例 + 底部详情横条）
//
// 复用 #1422 PrefabBuilder 模板。三条教训写在最前面：
// - #1426：`cc.Prefab.data` 与每个 `PrefabInfo.root` 必须指向「无父 cc.Node」的真实 id，不能按 index 写死
// - #1494：根节点**先建、排数组里第一个 cc.Node** —— 根排最后时 Cocos 编辑器会把第一个子节点改名成 prefab 名
// - #1391：节点必有 PrefabInfo、组件必有 CompPrefabInfo，且每条 Info 恰好被一个宿主引用
//
// #1689 起没有 `editor_preview`：prefab 只留真实静态件。外壳由 `DialogFrame` 实例提供，
// 地图上的连线、图节点、选中圈是运行时按快照绘制（数量与坐标都是数据，不烘进 prefab）。
//
// 稿 27 删右栏后：右栏 / 两张城卡模板整体退役；地图区铺满（928×514），左上「山河万里图 /
// 九州分野」标题、右下角四色图例、底部贯穿的详情横条（here_label / here_go 两个 Label）。
// 图例色点走 lib/Circle.prefab、链路线走 lib/RoundPlate.prefab，文字走 TextLabel 实例。
//
// 用法：node client/tools/gen-world-map-prefab.cjs（在仓库任意目录跑都行，路径按脚本位置解析）
const fs = require("fs");
const path = require("path");
const { appendPrefabInstance, shellOverrides } = require("./lib/prefab-builder.cjs");
const { convertTextNodes } = require("./lib/text-instance-convert.cjs");
const { addRoundPlate, addCircle } = require("./lib/lib-parts.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const BASE = path.join(ASSETS, "ui");
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const compressUuid = (uuid) => {
  const hex = uuid.replace(/-/g, "");
  let out = hex.slice(0, 5);
  for (let i = 5; i < hex.length; i += 3) {
    const v = parseInt(hex.slice(i, i + 3), 16);
    out += B64[v >> 6] + B64[v & 63];
  }
  return out;
};
const metaOf = (rel) => JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8"));
const uuidOf = (rel) => compressUuid(metaOf(rel).uuid);

const BODY = uuidOf("ui/components/dialogs/WorldMapBody.ts.meta");
const ROUND_RECT = uuidOf("ui/components/common/RoundRect.ts.meta");
const VECTOR_PLATE = uuidOf("ui/components/common/VectorPlate.ts.meta");
const FILL_RECT = uuidOf("ui/components/common/FillRect.ts.meta");
const FILL_CIRCLE = uuidOf("ui/components/common/FillCircle.ts.meta");

// ── 配色（唯一来源是 configs/tokens.ts（#1909 迁入） 的 T；这里只做 prefab 落盘需要的常量快照）──
const color = (r, g, b, a = 255) => ({ __type__: "cc.Color", r, g, b, a });
const TEXT_2 = color(237, 226, 204, 204); // T.text[2] 正文
const TEXT_3 = color(237, 226, 204, 148); // T.text[3] 次要说明
const TEXT_4 = color(237, 226, 204, 87); // T.text[4] 占位
const GOLD_2 = color(140, 106, 51); // T.gold[2] 眉题
const GOLD_3 = color(194, 146, 69); // T.gold[3] 主金
const GOLD_4 = color(232, 200, 135); // T.gold[4] 亮金
const GOLD_5 = color(247, 233, 198); // T.gold[5] 高光金
const LINE_1 = color(194, 146, 69, 36); // T.line[1]
const LINE_2 = color(194, 146, 69, 66); // T.line[2]
const HERE_FILL = color(0, 0, 0, 76); // worldMapLayout.node.hereFill
const JADE = color(111, 191, 142); // T.jade（图例 · 野外）
const EPIC = color(179, 123, 216); // T.quality.epic（图例 · 高段 55+）

const vec3 = (x, y) => ({ __type__: "cc.Vec3", x, y, z: 0 });
const quat = { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 };
const rotZ = (deg) => {
  const half = (deg * Math.PI) / 360;
  return { quat: { __type__: "cc.Quat", x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) }, euler: { __type__: "cc.Vec3", x: 0, y: 0, z: deg } };
};
const scale = { __type__: "cc.Vec3", x: 1, y: 1, z: 1 };
const euler = { __type__: "cc.Vec3", x: 0, y: 0, z: 0 };
const anchor = { __type__: "cc.Vec2", x: 0.5, y: 0.5 };
const white = color(255, 255, 255);
const size = (w, h) => ({ __type__: "cc.Size", width: w, height: h });
const fileId = () => Array.from({ length: 22 }, () => B64[Math.floor(Math.random() * B64.length)]).join("");

// ── 布局快照（configs/worldMap.ts；稿 27 新版删右栏，地图铺满 + 底部详情横条） ──
const PANEL = { width: 960, height: 600 };
const AREA = { name: "world_map_area", x: 0, y: -13, width: 928, height: 514 };
const TITLE = {
  main: { name: "map_title", text: "山河万里图", x: -362, y: 220, w: 180, h: 22, size: 15 },
  sub: { name: "map_title_sub", text: "九州分野", x: -362, y: 201, w: 180, h: 14, size: 9 },
};
const LEGEND = { name: "map_legend", x: 313, y: -250, itemWidth: 74, dot: 7, routeW: 10, routeH: 2, textW: 62, textH: 14 };
const HERE = { name: "world_map_here", x: 0, y: -281, width: 928, height: 40 };

class PrefabBuilder {
  constructor(name) {
    this.name = name;
    this.objs = [null];
    this.nodePrefabSlots = [];
    this.compPrefabSlots = [];
    /** 嵌套 prefab 实例的占位节点（要在根 PrefabInfo 的 nestedPrefabInstanceRoots 里登记，#1662） */
    this.nestedRoots = [];
  }
  add(o) {
    this.objs.push(o);
    return this.objs.length - 1;
  }
  instance(parentId, opt) {
    return appendPrefabInstance(this, parentId, opt);
  }
  node(name, parentId, children, components, x = 0, y = 0, active = true) {
    const id = this.add({
      __type__: "cc.Node",
      _name: name,
      _objFlags: 0,
      _parent: parentId === null ? null : { __id__: parentId },
      _children: children.map((c) => ({ __id__: c })),
      _active: active,
      _components: components.map((c) => ({ __id__: c })),
      _lpos: vec3(x, y),
      _lrot: quat,
      _lscale: scale,
      _layer: 33554432,
      _euler: euler,
      _id: "",
      _prefab: null,
    });
    this.nodePrefabSlots.push(id);
    return id;
  }
  /** 带 z 旋转的节点（示意地图的连线用：细长 FillRect 转到两点方向） */
  nodeRot(name, parentId, children, components, x, y, deg) {
    const id = this.node(name, parentId, children, components, x, y);
    const r = rotZ(deg);
    this.objs[id]._lrot = r.quat;
    this.objs[id]._euler = r.euler;
    return id;
  }
  uiTransform(w, h, nodeId, a = anchor) {
    const id = this.add({ __type__: "cc.UITransform", _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true, _priority: 0, _contentSize: size(w, h), _anchorPoint: a, _id: "", __prefab: null });
    this.compPrefabSlots.push(id);
    return id;
  }
  graphics(nodeId) {
    const id = this.add({
      __type__: "cc.Graphics",
      _name: "",
      _objFlags: 0,
      __editorExtras__: {},
      node: { __id__: nodeId },
      _enabled: true,
      __prefab: null,
      _customMaterial: null,
      _srcBlendFactor: 2,
      _dstBlendFactor: 4,
      _color: white,
      _lineWidth: 1,
      _strokeColor: color(0, 0, 0),
      _lineJoin: 2,
      _lineCap: 0,
      _fillColor: white,
      _miterLimit: 10,
      _id: "",
    });
    this.compPrefabSlots.push(id);
    return id;
  }
  /** 文本（对齐/溢出口径与 UiHelper.createLabel 一致：CLAMP + 不换行 + 行高 = 框高） */
  label(nodeId, text, fontSize, lineHeight, hAlign = 1, vAlign = 1, tint = white) {
    const id = this.add({
      __type__: "cc.Label",
      _name: "",
      _objFlags: 0,
      node: { __id__: nodeId },
      _enabled: true,
      __editorExtras__: {},
      _customMaterial: null,
      _srcBlendFactor: 2,
      _dstBlendFactor: 4,
      _color: tint,
      _string: text,
      _horizontalAlign: hAlign,
      _verticalAlign: vAlign,
      _actualFontSize: fontSize,
      _fontSize: fontSize,
      _fontFamily: "Arial",
      _lineHeight: lineHeight,
      _overflow: 1,
      _enableWrapText: false,
      _font: null,
      _isSystemFontUsed: true,
      _spacingX: 0,
      _isItalic: false,
      _isBold: false,
      _isUnderline: false,
      _underlineHeight: 2,
      _cacheMode: 0,
      _enableOutline: false,
      _outlineColor: color(0, 0, 0),
      _outlineWidth: 2,
      _enableShadow: false,
      _shadowColor: color(0, 0, 0),
      _shadowOffset: { __type__: "cc.Vec2", x: 2, y: 2 },
      _shadowBlur: 2,
      _id: "",
      __prefab: null,
    });
    this.compPrefabSlots.push(id);
    return id;
  }
  vectorPlate(nodeId) {
    const id = this.add({ __type__: VECTOR_PLATE, _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true, _id: "", __prefab: null });
    this.compPrefabSlots.push(id);
    return id;
  }
  fillRect(nodeId, fillColor) {
    const id = this.add({ __type__: FILL_RECT, _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true, _id: "", fillColor, __prefab: null });
    this.compPrefabSlots.push(id);
    return id;
  }
  fillCircle(nodeId, fillColor) {
    const id = this.add({ __type__: FILL_CIRCLE, _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true, _id: "", fillColor, __prefab: null });
    this.compPrefabSlots.push(id);
    return id;
  }
  roundRect(nodeId, fillColor, strokeColor, lineWidth = 1, radius = CARD.radius) {
    const id = this.add({
      __type__: ROUND_RECT,
      _name: "",
      _objFlags: 0,
      node: { __id__: nodeId },
      _enabled: true,
      _id: "",
      fillColor,
      strokeColor,
      lineWidth,
      radius,
      __prefab: null,
    });
    this.compPrefabSlots.push(id);
    return id;
  }
  custom(type, nodeId, extra = {}) {
    const id = this.add({ __type__: type, _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true, _id: "", ...extra, __prefab: null });
    this.compPrefabSlots.push(id);
    return id;
  }
  finish(refKeys) {
    // #1426：data / PrefabInfo.root 必须指向无父 cc.Node，不能按 index 1 写死
    const rootIdx = this.objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    if (rootIdx < 1) {
      console.log("ERROR: 找不到无父根节点");
      process.exit(1);
    }
    // #1494：Cocos 编辑器按「数组里第一个 cc.Node」当根 —— 根必须排在最前
    const firstNode = this.objs.findIndex((o) => o && o.__type__ === "cc.Node");
    if (firstNode !== rootIdx) {
      console.log(`ERROR: 根节点不是第一个 cc.Node（首个 ${firstNode} / 根 ${rootIdx}）`);
      process.exit(1);
    }
    for (const nid of this.nodePrefabSlots) {
      const pid = this.add({ __type__: "cc.PrefabInfo", root: { __id__: rootIdx }, asset: { __id__: 0 }, fileId: fileId(), instance: null, targetOverrides: null });
      this.objs[nid]._prefab = { __id__: pid };
    }
    // 嵌套实例的占位节点要在**根**的 PrefabInfo 上登记，否则编辑器不认这是实例（#1659 实测）
    if (this.nestedRoots.length) {
      const rootInfo = this.objs[this.objs[rootIdx]._prefab.__id__];
      rootInfo.nestedPrefabInstanceRoots = this.nestedRoots.map((id) => ({ __id__: id }));
    }
    for (const cid of this.compPrefabSlots) {
      const pid = this.add({ __type__: "cc.CompPrefabInfo", fileId: fileId() });
      this.objs[cid].__prefab = { __id__: pid };
    }
    this.objs[0] = {
      __type__: "cc.Prefab",
      _name: this.name,
      _objFlags: 0,
      _native: "",
      data: { __id__: rootIdx },
      optimizationPolicy: 0,
      asyncLoadAssets: false,
      persistent: false,
      __editorExtras__: {},
    };
    // #1676：裸 `cc.Label` 节点就地换成 `TextLabel.prefab` 实例（值逐项搬进 override）
    convertTextNodes(this.objs, { label: this.name });
    const objs = this.objs;
    const errs = [];
    const valid = (ref) => ref && Number.isInteger(ref.__id__) && ref.__id__ >= 0 && ref.__id__ < objs.length;
    const allRefKeys = ["_prefab", "__prefab", "node", "_parent", "_target", "label", ...refKeys];
    objs.forEach((o, i) => {
      if (!o) return;
      for (const k of allRefKeys) if (o[k] && !valid(o[k])) errs.push(`${this.name} #${i}.${k} dangling`);
      for (const k of ["_children", "_components"]) {
        if (Array.isArray(o[k])) o[k].forEach((r, j) => {
          if (!valid(r)) errs.push(`${this.name} #${i}.${k}[${j}] dangling`);
        });
      }
    });
    const nInfo = objs.filter((o) => o && o.__type__ === "cc.PrefabInfo").length;
    const cInfo = objs.filter((o) => o && o.__type__ === "cc.CompPrefabInfo").length;
    const nodes = objs.filter((o) => o && o.__type__ === "cc.Node").length;
    // 组件 = 挂在节点上的那些；`cc.PrefabInstance` / `cc.TargetInfo` / `CCPropertyOverrideInfo`
    // 不挂节点（按 __type__ 排除会把它们算成组件 —— #1659 在 lib 侧踩过这个坑）
    const comps = objs.filter((o) => o && o.node).length;
    if (nInfo !== nodes) errs.push(`${this.name} PrefabInfo ${nInfo} != nodes ${nodes}`);
    if (cInfo !== comps) errs.push(`${this.name} CompPrefabInfo ${cInfo} != comps ${comps}`);
    objs.forEach((o, i) => {
      if (o && o.__type__ !== "cc.Node" && o.node && objs[o.node.__id__] && objs[o.node.__id__]._components && !objs[o.node.__id__]._components.some((r) => r.__id__ === i)) {
        errs.push(`${this.name} #${i}(${o.__type__}) 未被宿主节点引用`);
      }
    });
    if (errs.length) {
      errs.forEach((e) => console.log("ERROR:", e));
      process.exit(1);
    }
    fs.writeFileSync(path.join(BASE, `prefabs/dialogs/${this.name}.prefab`), JSON.stringify(objs, null, 2) + "\n");
    console.log("written", this.name, objs.length, "objects, self-check OK, root", rootIdx);
  }
}

/** 文字节点（裸 cc.Label；finish 里 convertTextNodes 统一换成 TextLabel 实例） */
const textNode = (name, parent, text, size, colorTint, x, y, w, h, hAlign = 0) => {
  const node = b.node(name, parent, [], [], x, y);
  const ut = b.uiTransform(w, h, node);
  const comp = b.label(node, text, size, h, hAlign, 1, colorTint);
  b.objs[node]._components = [{ __id__: ut }, { __id__: comp }];
  return { node, comp };
};

const b = new PrefabBuilder("WorldMapDialog");
const root = b.node("WorldMapDialog", null, [], [], 0, 0);
const rootUt = b.uiTransform(PANEL.width, PANEL.height, root);

//#region 地图区（铺满；连线 / 图节点 / 选中圈运行时往里画）
const area = b.node(AREA.name, root, [], [], AREA.x, AREA.y);
const areaUt = b.uiTransform(AREA.width, AREA.height, area);
b.objs[area]._components = [{ __id__: areaUt }];
//#endregion

//#region 左上标题（主 / 副两行）
const titleMain = textNode(TITLE.main.name, root, TITLE.main.text, TITLE.main.size, GOLD_5,
  TITLE.main.x, TITLE.main.y, TITLE.main.w, TITLE.main.h);
const titleSub = textNode(TITLE.sub.name, root, TITLE.sub.text, TITLE.sub.size, GOLD_3,
  TITLE.sub.x, TITLE.sub.y, TITLE.sub.w, TITLE.sub.h);
//#endregion

//#region 右下角图例（主城 / 野外 / 高段 / 步行链路：色点 + 文案）
const legend = b.node(LEGEND.name, root, [], [], LEGEND.x, LEGEND.y);
const legendUt = b.uiTransform(LEGEND.itemWidth * 4, LEGEND.textH, legend);
b.objs[legend]._components = [{ __id__: legendUt }];

const ITEMS = [
  { key: "legend_city", name: "LEGEND.legendCity", label: "legendCity", tint: GOLD_4, line: false },
  { key: "legend_field", name: "LEGEND.legendField", label: "legendField", tint: JADE, line: false },
  { key: "legend_high", name: "LEGEND.legendHigh", label: "legendHigh", tint: EPIC, line: false },
  { key: "legend_route", name: "LEGEND.legendRoute", label: "legendRoute", tint: GOLD_2, line: true },
];
const legendNodes = [];
for (let i = 0; i < ITEMS.length; i += 1) {
  const item = ITEMS[i];
  const itemName = item.key;
  const cx = (i - (ITEMS.length - 1) / 2) * LEGEND.itemWidth;
  const group = b.node(itemName, legend, [], [], cx, 0);
  const groupUt = b.uiTransform(LEGEND.itemWidth, LEGEND.textH, group);
  const dotX = -LEGEND.itemWidth / 2 + LEGEND.dot / 2 + 2;
  const markX = -LEGEND.itemWidth / 2 + LEGEND.routeW / 2 + 2;
  let plate;
  if (item.line) {
    plate = addRoundPlate(b, group, {
      name: `${itemName}_mark`, w: LEGEND.routeW, h: LEGEND.routeH,
      x: markX, y: 0, fill: item.tint, stroke: item.tint, lineWidth: 0, radius: 1, index: 0,
    });
  } else {
    plate = addCircle(b, group, {
      name: `${itemName}_dot`, w: LEGEND.dot, h: LEGEND.dot,
      x: dotX, y: 0, fill: item.tint, index: 0,
    });
  }
  const labelX = -LEGEND.itemWidth / 2 + LEGEND.dot + 4;
  const text = textNode(`${itemName}_label`, group,
    ({ legendCity: "主城", legendField: "野外", legendHigh: "高段 55+", legendRoute: "步行链路" })[item.label],
    LEGEND.textH, TEXT_3, labelX, 0, LEGEND.textW, LEGEND.textH);
  b.objs[group]._children = [{ __id__: plate }, { __id__: text.node }];
  b.objs[group]._components = [{ __id__: groupUt }];
  legendNodes.push(group);
}
b.objs[legend]._children = legendNodes.map((n) => ({ __id__: n }));
//#endregion

//#region 底部详情横条（贯穿地图宽度；常驻显示）
const here = b.node(HERE.name, root, [], [], HERE.x, HERE.y);
const hereUt = b.uiTransform(HERE.width, HERE.height, here);
addRoundPlate(b, here, {
  name: "world_map_here_plate", w: HERE.width, h: HERE.height,
  fill: HERE_FILL, stroke: LINE_2, lineWidth: 1, radius: 6, index: 0,
});
const hereLabel = textNode("here_label", here, "", 11, TEXT_2,
  -HERE.width / 2 + 12, 0, HERE.width - 130, HERE.height, 0);
const hereGoX = HERE.width / 2 - 65;
const hereGo = textNode("here_go", here, "", 10, GOLD_4,
  hereGoX, 0, 90, 26, 1);
b.objs[here]._children = [
  { __id__: b.objs[here]._children[0].__id__ }, { __id__: hereLabel.node }, { __id__: hereGo.node },
];
b.objs[here]._components = [{ __id__: hereUt }];
//#endregion

// 根组件：UITransform + WorldMapBody（@property 引用指向真实节点；文字改 TextLabel 实例后 convertTextNodes 补 Node 后缀）
const bodyComp = b.custom(BODY, root, {
  mapArea: { __id__: area },
  hereBar: { __id__: here },
  hereLabel: { __id__: hereLabel.comp },
  hereGo: { __id__: hereGo.comp },
});
b.objs[root]._components = [{ __id__: rootUt }, { __id__: bodyComp }];
b.objs[root]._children = [{ __id__: area }, { __id__: titleMain.node }, { __id__: titleSub.node }, { __id__: legend }, { __id__: here }];
// #1717 编辑时可见真壳：插到首位（底板垫底）
appendPrefabInstance(b, root, {
  rel: "ui/prefabs/dialogs/DialogFrame.prefab",
  name: "dialog_frame",
  index: 0,
  overrides: shellOverrides(PANEL.width, PANEL.height, "世界地图"),
});

b.finish([
  "mapArea",
  "hereBar",
  "hereLabelNode",
  "hereGoNode",
]);
