// #1572 世界地图弹窗**本体** prefab 生成器（编辑器预览块 + 地图区 + 右栏卡片模板 + 「你在」条）
//
// 复用 #1422 PrefabBuilder 模板。三条教训写在最前面：
// - #1426：`cc.Prefab.data` 与每个 `PrefabInfo.root` 必须指向「无父 cc.Node」的真实 id，不能按 index 写死
// - #1494：根节点**先建、排数组里第一个 cc.Node** —— 根排最后时 Cocos 编辑器会把第一个子节点改名成 prefab 名
// - #1391：节点必有 PrefabInfo、组件必有 CompPrefabInfo，且每条 Info 恰好被一个宿主引用
//
// 「编辑器里能看到 UI」的做法（与 #1517 角色信息同一套）：
// 外壳（底板 / 标题 / 眉题 / 关闭键 / 页脚）由 DialogFrame / DialogFoot 两份 prefab 提供，
// 但它们的**行为接线在 start 里，start 不进编辑器执行路径**；同理本体的数据填充也不在编辑器跑。
// 所以本 prefab 自带一块 `editor_preview`：真 VectorPlate 底板 + 真 FillRect 金线 + 真 Label 文案
// + 一版示意地图（FillCircle 圆点 + 旋转 FillRect 连线）与示意右栏，运行时 WorldMapBody.onLoad 整块隐藏。
//
// 真实内容：`world_map_area` / `world_map_side` 是实体容器，城卡 / 聚合卡是两份 **inactive 模板**
// （运行时按快照克隆并填文案），「你在」条是带两个 Label 的实体节点。连线 / 图节点 / 选中圈
// 仍按快照运行时绘制（数量与坐标都是数据，不烘进 prefab）。
//
// 用法：node client/tools/gen-world-map-prefab.cjs（在仓库任意目录跑都行，路径按脚本位置解析）
const fs = require("fs");
const path = require("path");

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

// ── 配色（唯一来源是 configs/layout/tokens.ts 的 T；这里只做 prefab 落盘需要的常量快照）──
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

// ── 布局快照（configs/layout/worldMap.ts） ──
const PANEL = { width: 1000, height: 700 };
const AREA = { name: "world_map_area", x: -104, y: -6, width: 760, height: 560 };
const SIDE = { name: "world_map_side", x: 396, y: -6, width: 192, height: 560 };
const CARD = { width: 192, height: 66, gap: 8, radius: 6 };
const HERE = { name: "world_map_here", width: 192, height: 44 };

class PrefabBuilder {
  constructor(name) {
    this.name = name;
    this.objs = [null];
    this.nodePrefabSlots = [];
    this.compPrefabSlots = [];
  }
  add(o) {
    this.objs.push(o);
    return this.objs.length - 1;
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
    const comps = objs.filter((o) => o && !["cc.Prefab", "cc.Node", "cc.PrefabInfo", "cc.CompPrefabInfo"].includes(o.__type__)).length;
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

//#region editor_preview：外壳 + 示意地图 + 示意右栏（运行时 WorldMapBody.onLoad 整块隐藏）
const preview = b.node("editor_preview", root, [], [], 0, 0);
const previewUt = b.uiTransform(PANEL.width, PANEL.height, preview);
const previewChildren = [];

// 真底板（DialogFrame 用的是同一个组件，编辑器里看到的就是运行时那张板）
const plate = b.node("preview_plate", preview, [], [], 0, 0);
const plateUt = b.uiTransform(PANEL.width, PANEL.height, plate);
const plateGfx = b.graphics(plate);
const plateComp = b.vectorPlate(plate);
b.objs[plate]._components = [{ __id__: plateUt }, { __id__: plateGfx }, { __id__: plateComp }];
previewChildren.push(plate);

// 标题 / 眉题 / 关闭键 / 短金线（几何 = DialogFrame.relayout 在 1000×700 下的取值）
const pTitle = b.node("preview_title", preview, [], [], 0, PANEL.height / 2 - 25);
const pTitleUt = b.uiTransform(PANEL.width - 120, 24, pTitle);
const pTitleLabel = b.label(pTitle, "世界地图", 12, 24, 1, 1, color(237, 226, 204));
b.objs[pTitle]._components = [{ __id__: pTitleUt }, { __id__: pTitleLabel }];
previewChildren.push(pTitle);

const pEyebrow = b.node("preview_eyebrow", preview, [], [], -PANEL.width / 2 + 20 + 120, PANEL.height / 2 - 26);
const pEyebrowUt = b.uiTransform(240, 14, pEyebrow);
const pEyebrowLabel = b.label(pEyebrow, "WORLD · MAP", 10, 14, 0, 1, GOLD_2);
b.objs[pEyebrow]._components = [{ __id__: pEyebrowUt }, { __id__: pEyebrowLabel }];
previewChildren.push(pEyebrow);

const pClose = b.node("preview_close", preview, [], [], PANEL.width / 2 - 27, PANEL.height / 2 - 25);
const pCloseUt = b.uiTransform(30, 30, pClose);
const pCloseLabel = b.label(pClose, "×", 18, 30, 1, 1, TEXT_3);
b.objs[pClose]._components = [{ __id__: pCloseUt }, { __id__: pCloseLabel }];
previewChildren.push(pClose);

const pTitleRule = b.node("preview_title_rule", preview, [], [], 0, PANEL.height / 2 - 44);
const pTitleRuleUt = b.uiTransform(44, 1, pTitleRule);
const pTitleRuleGfx = b.graphics(pTitleRule);
const pTitleRuleComp = b.fillRect(pTitleRule, GOLD_3);
b.objs[pTitleRule]._components = [{ __id__: pTitleRuleUt }, { __id__: pTitleRuleGfx }, { __id__: pTitleRuleComp }];
previewChildren.push(pTitleRule);

// 页脚三件（几何 = dialogFootLayout(1000×700)：线 -326、字 -342、两侧各 460 宽、内缘内缩 20）
const pFootRule = b.node("preview_foot_rule", preview, [], [], 0, -PANEL.height / 2 + 24);
const pFootRuleUt = b.uiTransform(PANEL.width - 40, 1, pFootRule);
const pFootRuleGfx = b.graphics(pFootRule);
const pFootRuleComp = b.fillRect(pFootRule, LINE_1);
b.objs[pFootRule]._components = [{ __id__: pFootRuleUt }, { __id__: pFootRuleGfx }, { __id__: pFootRuleComp }];
previewChildren.push(pFootRule);

const pFootLeft = b.node("preview_foot_left", preview, [], [], -PANEL.width / 2 + 20 + 230, -PANEL.height / 2 + 8);
const pFootLeftUt = b.uiTransform(460, 14, pFootLeft);
const pFootLeftLabel = b.label(pFootLeft, "M 键开关 · 点节点看详情", 11, 14, 0, 1, TEXT_4);
b.objs[pFootLeft]._components = [{ __id__: pFootLeftUt }, { __id__: pFootLeftLabel }];
previewChildren.push(pFootLeft);

const pFootRight = b.node("preview_foot_right", preview, [], [], PANEL.width / 2 - 20 - 230, -PANEL.height / 2 + 8);
const pFootRightUt = b.uiTransform(460, 14, pFootRight);
const pFootRightLabel = b.label(pFootRight, "图与图之间步行衔接，暂无传送", 11, 14, 2, 1, TEXT_4);
b.objs[pFootRight]._components = [{ __id__: pFootRightUt }, { __id__: pFootRightLabel }];
previewChildren.push(pFootRight);

// 示意地图：圆点 + 连线 + 名字（坐标是示意，不来自快照；运行时这一整块隐藏）
const pMap = b.node("preview_map", preview, [], [], AREA.x, AREA.y);
const pMapUt = b.uiTransform(AREA.width, AREA.height, pMap);
b.objs[pMap]._components = [{ __id__: pMapUt }];
const pMapChildren = [];

const previewLine = (name, ax, ay, bx, by, tint, width) => {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const id = b.nodeRot(name, pMap, [], [], (ax + bx) / 2, (ay + by) / 2, deg);
  const ut = b.uiTransform(len, width, id);
  const gfx = b.graphics(id);
  const comp = b.fillRect(id, tint);
  b.objs[id]._components = [{ __id__: ut }, { __id__: gfx }, { __id__: comp }];
  return id;
};
pMapChildren.push(previewLine("preview_route_1", -260, 150, 40, 190, ROUTE, 1.6));
pMapChildren.push(previewLine("preview_route_2", -260, 150, -80, 60, ROUTE, 1.6));
pMapChildren.push(previewLine("preview_route_3", 40, 190, 200, 60, ROUTE, 1.6));
pMapChildren.push(previewLine("preview_route_4", -80, 60, 120, -40, ROUTE, 1.6));
pMapChildren.push(previewLine("preview_route_5", 120, -40, 250, -120, ROUTE, 1.6));

const previewDot = (name, x, y, diameter, tint) => {
  const id = b.node(name, pMap, [], [], x, y);
  const ut = b.uiTransform(diameter, diameter, id);
  const gfx = b.graphics(id);
  const comp = b.fillCircle(id, tint);
  b.objs[id]._components = [{ __id__: ut }, { __id__: gfx }, { __id__: comp }];
  return id;
};
const previewText = (name, text, x, y, w, h, fontSize, tint, hAlign = 1) => {
  const id = b.node(name, pMap, [], [], x, y);
  const ut = b.uiTransform(w, h, id);
  const label = b.label(id, text, fontSize, h, hAlign, 1, tint);
  b.objs[id]._components = [{ __id__: ut }, { __id__: label }];
  return id;
};

// 两座主城（金点 + 大字 + 等级行）与一个 Boss（朱红点）
pMapChildren.push(previewDot("preview_city_dot_0", -260, 150, 12, GOLD_3));
pMapChildren.push(previewText("preview_city_name_0", "洛阳", -260, 150 + 6 + 14, 140, 20, 16, GOLD_5));
pMapChildren.push(previewText("preview_city_lv_0", "Lv.30", -260, 150 - 6 - 6, 140, 12, 9, GOLD_3));
pMapChildren.push(previewDot("preview_city_dot_1", 40, 190, 12, GOLD_3));
pMapChildren.push(previewText("preview_city_name_1", "比奇", 40, 190 + 6 + 14, 140, 20, 16, GOLD_5));
pMapChildren.push(previewText("preview_city_lv_1", "Lv.20", 40, 190 - 6 - 6, 140, 12, 9, GOLD_3));
pMapChildren.push(previewDot("preview_field_dot_2", -80, 60, 6, FIELD_DOT));
pMapChildren.push(previewText("preview_field_name_2", "沃玛森林", -80, 60 - 3 - 7, 84, 12, 10, TEXT_3));
pMapChildren.push(previewDot("preview_field_dot_3", 120, -40, 6, FIELD_DOT));
pMapChildren.push(previewText("preview_field_name_3", "封魔谷", 120, -40 - 3 - 7, 84, 12, 10, TEXT_3));
pMapChildren.push(previewDot("preview_field_dot_4", 200, 60, 6, FIELD_DOT));
pMapChildren.push(previewText("preview_field_name_4", "白日门", 200, 60 - 3 - 7, 84, 12, 10, TEXT_3));
pMapChildren.push(previewDot("preview_boss_dot_5", 250, -120, 6, HIGH_DOT));
pMapChildren.push(previewText("preview_boss_name_5", "赤月峡谷", 250, -120 - 3 - 7, 84, 12, 10, TEXT_3));

b.objs[pMap]._children = pMapChildren.map((id) => ({ __id__: id }));
previewChildren.push(pMap);

// 示意右栏：两张卡 + 「你在」条
const pSide = b.node("preview_side", preview, [], [], SIDE.x, SIDE.y);
const pSideUt = b.uiTransform(SIDE.width, SIDE.height, pSide);
b.objs[pSide]._components = [{ __id__: pSideUt }];
const pSideChildren = [];
const previewCard = (name, y, isCity) => {
  const card = b.node(name, pSide, [], [], 0, y);
  const cardUt = b.uiTransform(CARD.width, CARD.height, card);
  const cardGfx = b.graphics(card);
  const cardFill = b.roundRect(card, isCity ? CARD_CITY_FILL : CARD_FILL, isCity ? GOLD_3 : LINE_2, 1, CARD.radius);
  b.objs[card]._components = [{ __id__: cardUt }, { __id__: cardGfx }, { __id__: cardFill }];
  const title = b.node("preview_card_title", card, [], [], 0, CARD.height / 2 - 16);
  const titleUt = b.uiTransform(170, 16, title);
  const titleLabel = b.label(title, isCity ? "主城名" : "野外", 12, 16, 1, 1, GOLD_4);
  b.objs[title]._components = [{ __id__: titleUt }, { __id__: titleLabel }];
  const desc = b.node("preview_card_desc", card, [], [], 0, -2);
  const descUt = b.uiTransform(170, 26, desc);
  const descLabel = b.label(desc, "Lv.1 ~ 1", 9, 26, 1, 1, TEXT_3);
  b.objs[desc]._components = [{ __id__: descUt }, { __id__: descLabel }];
  const count = b.node("preview_card_count", card, [], [], 0, -CARD.height / 2 + 6 + 1);
  const countUt = b.uiTransform(170, 12, count);
  const countLabel = b.label(count, isCity ? "主城 · 步行枢纽" : "图 ×1", 9, 12, 1, 1, TEXT_2);
  b.objs[count]._components = [{ __id__: countUt }, { __id__: countLabel }];
  b.objs[card]._children = [{ __id__: title }, { __id__: desc }, { __id__: count }];
  return card;
};
pSideChildren.push(previewCard("preview_card_0", SIDE.height / 2 - CARD.height / 2, true));
pSideChildren.push(previewCard("preview_card_1", SIDE.height / 2 - CARD.height / 2 - (CARD.height + CARD.gap), false));
pSideChildren.push(previewCard("preview_card_2", SIDE.height / 2 - CARD.height / 2 - 2 * (CARD.height + CARD.gap), false));
const pHere = b.node("preview_here", pSide, [], [], 0, SIDE.height / 2 - CARD.height / 2 - 3 * (CARD.height + CARD.gap) + CARD.gap);
const pHereUt = b.uiTransform(HERE.width, HERE.height, pHere);
const pHereGfx = b.graphics(pHere);
const pHereFill = b.roundRect(pHere, HERE_FILL, LINE_2, 1, CARD.radius);
b.objs[pHere]._components = [{ __id__: pHereUt }, { __id__: pHereGfx }, { __id__: pHereFill }];
const pHereLabel = b.node("preview_here_text", pHere, [], [], -4, 0);
const pHereLabelUt = b.uiTransform(HERE.width - 76, HERE.height, pHereLabel);
const pHereLabelComp = b.label(pHereLabel, "你在 洛阳", 11, HERE.height, 1, 1, TEXT_2);
b.objs[pHereLabel]._components = [{ __id__: pHereLabelUt }, { __id__: pHereLabelComp }];
const pHereGo = b.node("preview_here_go", pHere, [], [], HERE.width / 2 - 38, 0);
const pHereGoUt = b.uiTransform(64, 22, pHereGo);
const pHereGoComp = b.label(pHereGo, "步行前往", 10, 22, 1, 1, ON_GOLD);
b.objs[pHereGo]._components = [{ __id__: pHereGoUt }, { __id__: pHereGoComp }];
b.objs[pHere]._children = [{ __id__: pHereLabel }, { __id__: pHereGo }];
pSideChildren.push(pHere);
b.objs[pSide]._children = pSideChildren.map((id) => ({ __id__: id }));
previewChildren.push(pSide);

b.objs[preview]._children = previewChildren.map((id) => ({ __id__: id }));
b.objs[preview]._components = [{ __id__: previewUt }];
//#endregion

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
  const gfx = b.graphics(card);
  const fill = b.roundRect(card, isCity ? CARD_CITY_FILL : CARD_FILL, isCity ? GOLD_3 : LINE_2, 1, CARD.radius);
  b.objs[card]._components = [{ __id__: ut }, { __id__: gfx }, { __id__: fill }];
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
  b.objs[card]._children = [{ __id__: title }, { __id__: desc }, { __id__: count }];
  return { card, titleLabel, descLabel, countLabel };
};
const cityTpl = cardTemplate("zone_card_city", true);
const fieldTpl = cardTemplate("zone_card", false);

const here = b.node(HERE.name, side, [], [], 0, -SIDE.height / 2 + HERE.height / 2, false);
const hereUt = b.uiTransform(HERE.width, HERE.height, here);
const hereGfx = b.graphics(here);
const hereFill = b.roundRect(here, HERE_FILL, LINE_2, 1, CARD.radius);
const hereLabel = b.node("here_label", here, [], [], -4, 0);
const hereLabelUt = b.uiTransform(HERE.width - 76, HERE.height, hereLabel);
const hereLabelComp = b.label(hereLabel, "", 11, HERE.height, 1, 1, TEXT_2);
b.objs[hereLabel]._components = [{ __id__: hereLabelUt }, { __id__: hereLabelComp }];
const hereGo = b.node("here_go", here, [], [], HERE.width / 2 - 38, 0);
const hereGoUt = b.uiTransform(64, 22, hereGo);
const hereGoComp = b.label(hereGo, "", 10, 22, 1, 1, ON_GOLD);
b.objs[hereGo]._components = [{ __id__: hereGoUt }, { __id__: hereGoComp }];
b.objs[here]._children = [{ __id__: hereLabel }, { __id__: hereGo }];
b.objs[here]._components = [{ __id__: hereUt }, { __id__: hereGfx }, { __id__: hereFill }];

b.objs[side]._children = [
  { __id__: cityTpl.card },
  { __id__: fieldTpl.card },
  { __id__: here },
];
b.objs[side]._components = [{ __id__: sideUt }];
//#endregion

// 根组件：UITransform + WorldMapBody（@property 引用全部指向真实节点 / Label）
const bodyComp = b.custom(BODY, root, {
  editorPreview: { __id__: preview },
  mapArea: { __id__: area },
  side: { __id__: side },
  hereBar: { __id__: here },
  hereLabel: { __id__: hereLabelComp },
  hereGo: { __id__: hereGoComp },
  cityCardTemplate: { __id__: cityTpl.card },
  fieldCardTemplate: { __id__: fieldTpl.card },
});
b.objs[root]._components = [{ __id__: rootUt }, { __id__: bodyComp }];
b.objs[root]._children = [{ __id__: preview }, { __id__: area }, { __id__: side }];

b.finish([
  "editorPreview",
  "mapArea",
  "side",
  "hereBar",
  "hereLabel",
  "hereGo",
  "cityCardTemplate",
  "fieldCardTemplate",
]);
