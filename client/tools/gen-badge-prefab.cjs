// #1436 组件库批次二样板：Badge prefab
// 复用 #1422 的 PrefabBuilder 模板（每节点一条 PrefabInfo、每组件一条 CompPrefabInfo，尾部统一补）
// 关键教训 #1426：cc.Prefab.data 与 PrefabInfo.root 必须指向「无父 cc.Node」真实 id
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
const BADGE = compressUuid(JSON.parse(fs.readFileSync(BASE + "/components/common/Badge.ts.meta", "utf8")).uuid);

const vec3 = (x, y) => ({ __type__: "cc.Vec3", x, y, z: 0 });
const quat = { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 };
const scale = { __type__: "cc.Vec3", x: 1, y: 1, z: 1 };
const euler = { __type__: "cc.Vec3", x: 0, y: 0, z: 0 };
const anchor = { __type__: "cc.Vec2", x: 0.5, y: 0.5 };
const white = { __type__: "cc.Color", r: 255, g: 255, b: 255, a: 255 };
const fileId = () => Array.from({ length: 22 }, () => B64[Math.floor(Math.random() * B64.length)]).join("");

class PrefabBuilder {
  constructor(name, rootId = 1) {
    this.name = name;
    this.rootId = rootId;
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
    const id = this.add({ __type__: "cc.UITransform", _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true, _priority: 0, _contentSize: { __type__: "cc.Size", width: w, height: h }, _anchorPoint: a, _id: "", __prefab: null });
    this.compPrefabSlots.push(id);
    return id;
  }
  graphics(nodeId) {
    const id = this.add({ __type__: "cc.Graphics", _name: "", _objFlags: 0, __editorExtras__: {}, node: { __id__: nodeId }, _enabled: true, __prefab: null, _customMaterial: null, _srcBlendFactor: 2, _dstBlendFactor: 4, _color: white, _lineWidth: 1, _strokeColor: { __type__: "cc.Color", r: 0, g: 0, b: 0, a: 255 }, _lineJoin: 2, _lineCap: 0, _fillColor: white, _miterLimit: 10, _id: "" });
    this.compPrefabSlots.push(id);
    return id;
  }
  label(nodeId, text, fontSize, lineHeight) {
    const id = this.add({ __type__: "cc.Label", _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true, _srcBlendFactor: 2, _dstBlendFactor: 4, _color: white, _sharedMaterial: null, _useOriginalSize: true, _string: text, _horizontalAlign: 2, _verticalAlign: 1, _actualFontSize: fontSize, _fontSize: fontSize, _fontFamily: "Arial", _lineHeight: lineHeight, _overflow: 0, _enableWrapText: false, _font: null, _isSystemFontUsed: true, _isItalic: false, _isBold: false, _isUnderline: false, _cacheMode: 0, _id: "", _spacingX: 0, __prefab: null });
    this.compPrefabSlots.push(id);
    return id;
  }
  custom(type, nodeId, extra = {}) {
    const id = this.add({ __type__: type, _name: "", _objFlags: 0, node: { __id__: nodeId }, _enabled: true, _id: "", ...extra, __prefab: null });
    this.compPrefabSlots.push(id);
    return id;
  }
  finish() {
    // #1426：data / PrefabInfo.root 必须指向「无父 cc.Node」真实 id，不能按 index 1 写死
    const rootIdx = this.objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    if (rootIdx < 1) { console.log("ERROR: 找不到无父根节点"); process.exit(1); }
    this.rootId = rootIdx;
    for (const nid of this.nodePrefabSlots) {
      const pid = this.add({ __type__: "cc.PrefabInfo", root: { __id__: this.rootId }, asset: { __id__: 0 }, fileId: fileId(), instance: null, targetOverrides: null });
      this.objs[nid]._prefab = { __id__: pid };
    }
    for (const cid of this.compPrefabSlots) {
      const pid = this.add({ __type__: "cc.CompPrefabInfo", fileId: fileId() });
      this.objs[cid].__prefab = { __id__: pid };
    }
    this.objs[0] = { __type__: "cc.Prefab", _name: this.name, _objFlags: 0, _native: "", data: { __id__: this.rootId }, optimizationPolicy: 0, asyncLoadAssets: false, persistent: false, __editorExtras__: {} };
    const objs = this.objs;
    const errs = [];
    const valid = (ref) => ref && Number.isInteger(ref.__id__) && ref.__id__ >= 0 && ref.__id__ < objs.length;
    objs.forEach((o, i) => {
      if (!o) return;
      for (const k of ["_prefab", "__prefab", "node", "_parent", "_target", "label"]) if (o[k] && !valid(o[k])) errs.push(`${this.name} #${i}.${k} dangling`);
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
    const out = `${BASE}/prefabs/lib/${this.name}.prefab`;
    fs.writeFileSync(out, JSON.stringify(objs, null, 2) + "\n");
    console.log("written", out, objs.length, "objects, self-check OK");
  }
}

// ── Badge ──
{
  const b = new PrefabBuilder("Badge");
  const ut = b.uiTransform(24, 16, -1);
  const gfx = b.graphics(-1);
  const comp = b.custom(BADGE, -1, { tone: "default", showPlate: false, full: false, radius: 9, borderWidth: 1, fontSize: 10, label: null });
  const lNode = b.node("BadgeLabel", 1, [], []);
  const lUt = b.uiTransform(24, 16, lNode);
  const lLabel = b.label(lNode, "12", 10, 12);
  b.objs[lNode]._components = [{ __id__: lUt }, { __id__: lLabel }];
  b.objs[comp].label = { __id__: lLabel };
  const root = b.node("Badge", null, [lNode], [ut, gfx, comp]);
  for (const id of [ut, gfx, comp]) b.objs[id].node = { __id__: root };
  b.objs[lNode]._parent = { __id__: root };
  b.objs[lUt].node = { __id__: lNode };
  b.objs[lLabel].node = { __id__: lNode };
  b.finish();
}
console.log("ALL OK");
