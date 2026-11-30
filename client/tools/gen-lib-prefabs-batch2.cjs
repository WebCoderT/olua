// #1436 组件库批次二：Slot / Card / ListRow prefab（Badge 见 gen-badge-prefab.cjs）
// 复用 #1422 PrefabBuilder 模板；#1426 教训：data / PrefabInfo.root 必须指向「无父 cc.Node」真实 id
const fs = require("fs");
const BASE = process.env.HOME + "/worktrees/olua-1436/client/assets/ui";
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrssuvwxyz0123456789+/".replace("ss", "st");
function compressUuid(uuid) {
  const hex = uuid.replace(/-/g, "");
  let out = hex.slice(0, 5);
  for (let i = 5; i < hex.length; i += 3) {
    const v = parseInt(hex.slice(i, i + 3), 16);
    out += B64[v >> 6] + B64[v & 63];
  }
  return out;
}
const uuidOf = (p) => compressUuid(JSON.parse(fs.readFileSync(BASE + p, "utf8")).uuid);
const SLOT = uuidOf("/components/common/Slot.ts.meta");
const CARD = uuidOf("/components/common/Card.ts.meta");
const ROW = uuidOf("/components/common/ListRow.ts.meta");

const vec3 = (x, y) => ({ __type__: "cc.Vec3", x, y, z: 0 });
const quat = { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 };
const scale = { __type__: "cc.Vec3", x: 1, y: 1, z: 1 };
const euler = { __type__: "cc.Vec3", x: 0, y: 0, z: 0 };
const anchor = { __type__: "cc.Vec2", x: 0.5, y: 0.5 };
const white = { __type__: "cc.Color", r: 255, g: 255, b: 255, a: 255 };
const color = (r, g, b, a = 255) => ({ __type__: "cc.Color", r, g, b, a });
const size = (w, h) => ({ __type__: "cc.Size", width: w, height: h });
const fileId = () => Array.from({ length: 22 }, () => B64[Math.floor(Math.random() * B64.length)]).join("");

class PrefabBuilder {
  constructor(name) {
    this.name = name;
    this.objs = [null];
    this.nodePrefabSlots = [];
    this.compPrefabSlots = [];
  }
  add(o) { this.objs.push(o); return this.objs.length - 1; }
  node(name, parentId, children, components, x = 0, y = 0) {
    const id = this.add({ __type__: "cc.Node", _name: name, _objFlags: 0, _parent: parentId === null ? null : { __id__: parentId }, _children: children.map((c) => ({ __id__: c })), _active: true, _components: components.map((c) => ({ __id__: c })), _lpos: vec3(x, y), _lrot: quat, _lscale: scale, _layer: 33554432, _euler: euler, _id: "", _prefab: null });
    this.nodePrefabSlots.push(id);
    return id;
  }
  uiTransform(w, h, nodeId, a = anchor) {
    const id = this.add({ __type__: "cc.UITransform", _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true, _priority: 0, _contentSize: size(w, h), _anchorPoint: a, _id: "", __prefab: null });
    this.compPrefabSlots.push(id);
    return id;
  }
  graphics(nodeId) {
    const id = this.add({ __type__: "cc.Graphics", _name: "", _objFlags: 0, __editorExtras__: {}, node: { __id__: nodeId }, _enabled: true, __prefab: null, _customMaterial: null, _srcBlendFactor: 2, _dstBlendFactor: 4, _color: white, _lineWidth: 1, _strokeColor: color(0, 0, 0), _lineJoin: 2, _lineCap: 0, _fillColor: white, _miterLimit: 10, _id: "" });
    this.compPrefabSlots.push(id);
    return id;
  }
  label(nodeId, text, fontSize, lineHeight, hAlign = 2, vAlign = 1, extra = {}) {
    const id = this.add({ __type__: "cc.Label", _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true, _srcBlendFactor: 2, _dstBlendFactor: 4, _color: white, _sharedMaterial: null, _useOriginalSize: true, _string: text, _horizontalAlign: hAlign, _verticalAlign: vAlign, _actualFontSize: fontSize, _fontSize: fontSize, _fontFamily: "Arial", _lineHeight: lineHeight, _overflow: 0, _enableWrapText: false, _font: null, _isSystemFontUsed: true, _isItalic: false, _isBold: false, _isUnderline: false, _cacheMode: 0, _id: "", _spacingX: 0, ...extra, __prefab: null });
    this.compPrefabSlots.push(id);
    return id;
  }
  custom(type, nodeId, extra = {}) {
    const id = this.add({ __type__: type, _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true, _id: "", ...extra, __prefab: null });
    this.compPrefabSlots.push(id);
    return id;
  }
  finish() {
    // #1426：data / PrefabInfo.root 必须指向无父 cc.Node，不能按 index 1 写死
    const rootIdx = this.objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    if (rootIdx < 1) { console.log("ERROR: 找不到无父根节点"); process.exit(1); }
    for (const nid of this.nodePrefabSlots) {
      const pid = this.add({ __type__: "cc.PrefabInfo", root: { __id__: rootIdx }, asset: { __id__: 0 }, fileId: fileId(), instance: null, targetOverrides: null });
      this.objs[nid]._prefab = { __id__: pid };
    }
    for (const cid of this.compPrefabSlots) {
      const pid = this.add({ __type__: "cc.CompPrefabInfo", fileId: fileId() });
      this.objs[cid].__prefab = { __id__: pid };
    }
    this.objs[0] = { __type__: "cc.Prefab", _name: this.name, _objFlags: 0, _native: "", data: { __id__: rootIdx }, optimizationPolicy: 0, asyncLoadAssets: false, persistent: false, __editorExtras__: {} };
    const objs = this.objs;
    const errs = [];
    const valid = (ref) => ref && Number.isInteger(ref.__id__) && ref.__id__ >= 0 && ref.__id__ < objs.length;
    objs.forEach((o, i) => {
      if (!o) return;
      for (const k of ["_prefab", "__prefab", "node", "_parent", "_target", "label", "bgGfx", "stepNode", "stepLabel", "nameLabel", "stateLabel", "metaLabel", "rewardLabel"]) if (o[k] && !valid(o[k])) errs.push(`${this.name} #${i}.${k} dangling`);
      for (const k of ["_children", "_components"]) if (Array.isArray(o[k])) o[k].forEach((r, j) => { if (!valid(r)) errs.push(`${this.name} #${i}.${k}[${j}] dangling`); });
    });
    const nInfo = objs.filter((o) => o && o.__type__ === "cc.PrefabInfo").length;
    const cInfo = objs.filter((o) => o && o.__type__ === "cc.CompPrefabInfo").length;
    const nodes = objs.filter((o) => o && o.__type__ === "cc.Node").length;
    const comps = objs.filter((o) => o && !["cc.Prefab", "cc.Node", "cc.PrefabInfo", "cc.CompPrefabInfo"].includes(o.__type__)).length;
    if (nInfo !== nodes) errs.push(`${this.name} PrefabInfo ${nInfo} != nodes ${nodes}`);
    if (cInfo !== comps) errs.push(`${this.name} CompPrefabInfo ${cInfo} != comps ${comps}`);
    objs.forEach((o, i) => { if (o && o.__type__ !== "cc.Node" && o.node && objs[o.node.__id__] && objs[o.node.__id__]._components && !objs[o.node.__id__]._components.some((r) => r.__id__ === i)) errs.push(`${this.name} #${i}(${o.__type__}) 未被宿主节点引用`); });
    if (errs.length) { errs.forEach((e) => console.log("ERROR:", e)); process.exit(1); }
    fs.writeFileSync(`${BASE}/prefabs/lib/${this.name}.prefab`, JSON.stringify(objs, null, 2) + "\n");
    console.log("written", this.name, objs.length, "objects, self-check OK, root", rootIdx);
  }
}

// ── Slot：root（UITransform + Graphics + Slot 组件） ──
{
  const b = new PrefabBuilder("Slot");
  const ut = b.uiTransform(50, 50, -1);
  const gfx = b.graphics(-1);
  const comp = b.custom(SLOT, -1, { empty: false, borderWidth: 1, dashLength: 6 });
  const root = b.node("Slot", null, [], [ut, gfx, comp]);
  for (const id of [ut, gfx, comp]) b.objs[id].node = { __id__: root };
  b.finish();
}

// ── Card：root（UITransform + Card 组件）+ bg / step / stepLabel / name / state ──
{
  const b = new PrefabBuilder("Card");
  const rootUt = b.uiTransform(212, 46, -1);
  const comp = b.custom(CARD, -1, {
    step: 0, label: "", stateText: "", activated: true, selected: false,
    fill: color(0, 0, 0, 61), fillSelected: color(194, 146, 69, 36),
    borderColor: color(194, 146, 69, 36), borderSelected: color(194, 146, 69, 255),
    selectedColor: color(232, 200, 135, 255), activeColor: color(111, 191, 142, 255),
    lockedColor: color(237, 226, 204, 87), stepRing: color(194, 146, 69, 66),
    stepFill: color(25, 18, 9, 255), stepText: color(237, 226, 204, 148),
    stepFillSelected: color(194, 146, 69, 255), stepTextSelected: color(26, 18, 6, 255),
    radius: 4, stepSize: 26, stepFontSize: 11, cardFontSize: 13, stateFontSize: 11, borderWidth: 1,
    bgGfx: null, stepNode: null, stepLabel: null, nameLabel: null, stateLabel: null,
  });
  // bg 子节点（Graphics）
  const bgNode = b.node("Card_bg", 1, [], []);
  const bgUt = b.uiTransform(212, 46, bgNode);
  const bgGfx = b.graphics(bgNode);
  b.objs[bgNode]._components = [{ __id__: bgUt }, { __id__: bgGfx }];
  // step 圆徽子节点（Graphics + Label）
  const stepNode = b.node("Card_step", 1, [], [], -74, 0);
  const stepUt = b.uiTransform(26, 26, stepNode);
  const stepGfx = b.graphics(stepNode);
  const stepLabelNode = b.node("Card_step_label", stepNode, [], []);
  const slUt = b.uiTransform(26, 26, stepLabelNode);
  const slLabel = b.label(stepLabelNode, "0", 11, 13);
  b.objs[stepLabelNode]._components = [{ __id__: slUt }, { __id__: slLabel }];
  b.objs[stepNode]._children = [{ __id__: stepLabelNode }];
  b.objs[stepNode]._components = [{ __id__: stepUt }, { __id__: stepGfx }];
  // name 子节点（Label，左对齐）
  const nameNode = b.node("Card_name", 1, [], [], 8, 0);
  const nameUt = b.uiTransform(120, 46, nameNode);
  const nameLabel = b.label(nameNode, "", 13, 15, 0);
  b.objs[nameNode]._components = [{ __id__: nameUt }, { __id__: nameLabel }];
  // state 子节点（Label，右对齐）
  const stateNode = b.node("Card_state", 1, [], [], 78, 0);
  const stateUt = b.uiTransform(56, 46, stateNode);
  const stateLabel = b.label(stateNode, "", 11, 13);
  b.objs[stateNode]._components = [{ __id__: stateUt }, { __id__: stateLabel }];
  const root = b.node("Card", null, [bgNode, stepNode, nameNode, stateNode], [rootUt, comp]);
  for (const id of [bgNode, stepNode, nameNode, stateNode]) b.objs[id]._parent = { __id__: root };
  for (const id of [rootUt, comp]) b.objs[id].node = { __id__: root };
  b.objs[comp].bgGfx = { __id__: bgGfx };
  b.objs[comp].stepNode = { __id__: stepNode };
  b.objs[comp].stepLabel = { __id__: slLabel };
  b.objs[comp].nameLabel = { __id__: nameLabel };
  b.objs[comp].stateLabel = { __id__: stateLabel };
  b.finish();
}

// ── ListRow：root（UITransform + Graphics + ListRow）+ name/meta/reward 三个 Label ──
{
  const b = new PrefabBuilder("ListRow");
  const rootUt = b.uiTransform(552, 64, -1);
  const rootGfx = b.graphics(-1);
  const comp = b.custom(ROW, -1, {
    ready: false, nameText: "", metaText: "", rewardText: "",
    fill: color(18, 12, 7, 255), border: color(25, 18, 9, 255),
    readyFill: color(111, 191, 142, 26), readyBorder: color(111, 191, 142, 115),
    nameColor: color(247, 233, 198, 255), metaColor: color(237, 226, 204, 148),
    readyColor: color(111, 191, 142, 255), rewardColor: color(237, 226, 204, 148),
    radius: 4, nameFontSize: 14, textFontSize: 11, rewardFontSize: 12,
    nameX: -110, nameY: 12, metaY: -12, rewardX: 84,
    nameLabel: null, metaLabel: null, rewardLabel: null,
  });
  const mkLabelNode = (name, x, y, w, h, fontSize, align = 0) => {
    const n = b.node(name, 1, [], [], x, y);
    const ut = b.uiTransform(w, h, n);
    const lb = b.label(n, "", fontSize, fontSize + 2, align);
    b.objs[n]._components = [{ __id__: ut }, { __id__: lb }];
    return { n, lb };
  };
  const name = mkLabelNode("ListRow_name", -110, 12, 300, 20, 14);
  const meta = mkLabelNode("ListRow_meta", -110, -12, 300, 20, 11);
  const reward = mkLabelNode("ListRow_reward", 84, 0, 80, 40, 12, 2);
  const root = b.node("ListRow", null, [name.n, meta.n, reward.n], [rootUt, rootGfx, comp]);
  for (const id of [name.n, meta.n, reward.n]) b.objs[id]._parent = { __id__: root };
  for (const id of [rootUt, rootGfx, comp]) b.objs[id].node = { __id__: root };
  b.objs[comp].nameLabel = { __id__: name.lb };
  b.objs[comp].metaLabel = { __id__: meta.lb };
  b.objs[comp].rewardLabel = { __id__: reward.lb };
  b.finish();
}
console.log("ALL OK");
