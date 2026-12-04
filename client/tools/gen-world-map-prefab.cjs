// #1572 世界地图弹窗**本体** prefab 生成器（编辑器预览块 + 地图区 + 右栏卡片模板 + 「你在」条）
//
// 复用 #1422 PrefabBuilder 模板。三条教训写在最前面：
// - #1426：`cc.Prefab.data` 与每个 `PrefabInfo.root` 必须指向「无父 cc.Node」的真实 id，不能按 index 写死
// - #1494：根节点**先建、排数组里第一个 cc.Node** —— 根排最后时 Cocos 编辑器会把第一个子节点改名成 prefab 名
// - #1391：节点必有 PrefabInfo、组件必有 CompPrefabInfo，且每条 Info 恰好被一个宿主引用
//
// #1689 起没有 `editor_preview`：prefab 只留真实静态件（地图区容器 / 右栏 / 两份城卡模板 /
// 「你在」条）。外壳由运行时 `createDialog` 建，地图上的连线、图节点、选中圈是运行时按快照绘制。
//
// 真实内容：`world_map_area` / `world_map_side` 是实体容器，城卡 / 聚合卡是两份 **inactive 模板**
// （运行时按快照克隆并填文案），「你在」条是带两个 Label 的实体节点。连线 / 图节点 / 选中圈
// 仍按快照运行时绘制（数量与坐标都是数据，不烘进 prefab）。
//
// 用法：node client/tools/gen-world-map-prefab.cjs（在仓库任意目录跑都行，路径按脚本位置解析）
const fs = require("fs");
const path = require("path");
const { appendPrefabInstance, shellOverrides } = require("./lib/prefab-builder.cjs");
const { convertTextNodes } = require("./lib/text-instance-convert.cjs");
const { addRoundPlate } = require("./lib/lib-parts.cjs");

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
const ON_GOLD = color(26, 18, 6); // T.text.onGold（金底深字；「你在」条右侧动作沿旧工厂）
const CARD_CITY_FILL = color(194, 146, 69, 30); // worldMapLayout.node.zoneCardCityFill
const CARD_FILL = color(0, 0, 0, 62); // worldMapLayout.node.zoneCardFill
const HERE_FILL = color(0, 0, 0, 76); // worldMapLayout.node.hereFill
const FIELD_DOT = color(237, 226, 204, 128); // worldMapLayout.node.fieldColor
const HIGH_DOT = color(255, 138, 98, 184); // worldMapLayout.node.fieldHighColor
const ROUTE = color(194, 146, 69, 132); // worldMapLayout.route.color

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

// ── 布局快照（configs/worldMap.ts，#1903 自 layout/ 迁入） ──
// 稿 27-world-map：960×600（地图画布 672×514 @(-127,-13) + 右栏 236×514 @(345,-13)）
const PANEL = { width: 960, height: 600 };
const AREA = { name: "world_map_area", x: -127, y: -13, width: 672, height: 514 };
const SIDE = { name: "world_map_side", x: 345, y: -13, width: 236, height: 514 };
const CARD = { width: 192, height: 66, gap: 8, radius: 6 };
const HERE = { name: "world_map_here", width: 192, height: 44 };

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

const b = new PrefabBuilder("WorldMapDialog");
const root = b.node("WorldMapDialog", null, [], [], 0, 0);
const rootUt = b.uiTransform(PANEL.width, PANEL.height, root);

//#region 地图区（运行时往里画连线 / 图节点 / 选中圈）
const area = b.node(AREA.name, root, [], [], AREA.x, AREA.y);
const areaUt = b.uiTransform(AREA.width, AREA.height, area);
b.objs[area]._components = [{ __id__: areaUt }];
//#endregion

//#region 右栏：两张卡模板（inactive，运行时克隆）+ 「你在」条（实体节点）
const side = b.node(SIDE.name, root, [], [], SIDE.x, SIDE.y);
const sideUt = b.uiTransform(SIDE.width, SIDE.height, side);

const cardTemplate = (name, isCity) => {
  const card = b.node(name, side, [], [], 0, -SIDE.height / 2 + CARD.height / 2, false);
  const ut = b.uiTransform(CARD.width, CARD.height, card);
  addRoundPlate(b, card, {
    name: `${name}_plate`, w: CARD.width, h: CARD.height,
    fill: isCity ? CARD_CITY_FILL : CARD_FILL, stroke: isCity ? GOLD_3 : LINE_2,
    lineWidth: 1, radius: CARD.radius, index: 0,
  });
  b.objs[card]._components = [{ __id__: ut }];
  const title = b.node("title", card, [], [], 0, CARD.height / 2 - 16);
  const titleUt = b.uiTransform(170, 16, title);
  const titleLabel = b.label(title, "", 12, 16, 1, 1, GOLD_4);
  b.objs[title]._components = [{ __id__: titleUt }, { __id__: titleLabel }];
  const desc = b.node("desc", card, [], [], 0, -2);
  const descUt = b.uiTransform(170, 26, desc);
  const descLabel = b.label(desc, "", 9, 26, 1, 1, TEXT_3);
  b.objs[desc]._components = [{ __id__: descUt }, { __id__: descLabel }];
  const count = b.node("count", card, [], [], 0, -CARD.height / 2 + 6 + 1);
  const countUt = b.uiTransform(170, 12, count);
  const countLabel = b.label(count, "", 9, 12, 1, 1, TEXT_2);
  b.objs[count]._components = [{ __id__: countUt }, { __id__: countLabel }];
  b.objs[card]._children = [{ __id__: b.objs[card]._children[0].__id__ }, { __id__: title }, { __id__: desc }, { __id__: count }];
  return { card, titleLabel, descLabel, countLabel };
};
const cityTpl = cardTemplate("zone_card_city", true);
const fieldTpl = cardTemplate("zone_card", false);

const here = b.node(HERE.name, side, [], [], 0, -SIDE.height / 2 + HERE.height / 2, false);
const hereUt = b.uiTransform(HERE.width, HERE.height, here);
addRoundPlate(b, here, { name: "world_map_here_plate", w: HERE.width, h: HERE.height, fill: HERE_FILL, stroke: LINE_2, lineWidth: 1, radius: CARD.radius, index: 0 });
const hereLabel = b.node("here_label", here, [], [], -4, 0);
const hereLabelUt = b.uiTransform(HERE.width - 76, HERE.height, hereLabel);
const hereLabelComp = b.label(hereLabel, "", 11, HERE.height, 1, 1, TEXT_2);
b.objs[hereLabel]._components = [{ __id__: hereLabelUt }, { __id__: hereLabelComp }];
const hereGo = b.node("here_go", here, [], [], HERE.width / 2 - 38, 0);
const hereGoUt = b.uiTransform(64, 22, hereGo);
const hereGoComp = b.label(hereGo, "", 10, 22, 1, 1, ON_GOLD);
b.objs[hereGo]._components = [{ __id__: hereGoUt }, { __id__: hereGoComp }];
b.objs[here]._children = [{ __id__: b.objs[here]._children[0].__id__ }, { __id__: hereLabel }, { __id__: hereGo }];
b.objs[here]._components = [{ __id__: hereUt }];

b.objs[side]._children = [
  { __id__: cityTpl.card },
  { __id__: fieldTpl.card },
  { __id__: here },
];
b.objs[side]._components = [{ __id__: sideUt }];
//#endregion

// 根组件：UITransform + WorldMapBody（@property 引用全部指向真实节点 / Label）
const bodyComp = b.custom(BODY, root, {
  mapArea: { __id__: area },
  side: { __id__: side },
  hereBar: { __id__: here },
  hereLabel: { __id__: hereLabelComp },
  hereGo: { __id__: hereGoComp },
  cityCardTemplate: { __id__: cityTpl.card },
  fieldCardTemplate: { __id__: fieldTpl.card },
});
b.objs[root]._components = [{ __id__: rootUt }, { __id__: bodyComp }];
b.objs[root]._children = [{ __id__: area }, { __id__: side }];
// #1717 编辑时可见真壳：root children 在上方整段覆盖，故在此处插入并置首位（底板垫底）
appendPrefabInstance(b, root, {
  rel: "ui/prefabs/dialogs/DialogFrame.prefab",
  name: "dialog_frame",
  index: 0,
  overrides: shellOverrides(PANEL.width, PANEL.height, "世界地图", "WORLD · M"),
});

b.finish([
  "mapArea",
  "side",
  "hereBar",
  "hereLabelNode",
  "hereGoNode",
  "cityCardTemplate",
  "fieldCardTemplate",
]);
