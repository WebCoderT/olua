#!/usr/bin/env node
/**
 * 贵族弹窗 prefab 静态预览迁移（一次性、幂等）
 *
 * 背景：`noble_list_content` 原本是空容器，左侧 6 档卡片全靠 NobleDialog.makeTierCard()
 * 在运行时 new Node / addChild 画出来；中栏「贵」字徽记同样是运行时 makeBadge()。
 * 结果是 prefab 单独打开时既看不到列表、也看不到中间内容，且违反「TS 不参与 UI 绘制」硬规则。
 *
 * 本脚本：
 * 1. 删除 `noble_badge_slot`（连同 UITransform / CompPrefabInfo / PrefabInfo）；
 * 2. 给中栏三段 TextLabel 写示例文字，prefab 里直接可见；
 * 3. 在 `noble_list_content` 下放 6 行静态卡片（GlassPanel 实例 ×2 态 + TextLabel ×3）。
 *    运行时只改文字 / 切换选中底板 active，不再 new Node。
 *
 * 幂等：检测到 badge 槽已删且 6 行静态卡片已在位时直接退出。
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const FILE = path.resolve(__dirname, "../assets/ui/prefabs/dialogs/NobleDialog.prefab");
const raw = JSON.parse(fs.readFileSync(FILE, "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));

const isNode = (o) => o && o.__type__ === "cc.Node";
const nameOf = (i) => {
  const o = raw[i];
  if (!isNode(o)) return "";
  if (o._name) return o._name;
  const info = o._prefab && raw[o._prefab.__id__];
  const inst = info && info.instance && raw[info.instance.__id__];
  const ov = inst && (inst.propertyOverrides || []).map((r) => raw[r.__id__])
    .find((x) => x && x.propertyPath && x.propertyPath[0] === "_name");
  return ov ? ov.value : "";
};
const findNode = (name) => raw.findIndex((_, i) => nameOf(i) === name);
const findStubByOverrideName = (name) => {
  const ov = raw.findIndex((o) => o && o.__type__ === "CCPropertyOverrideInfo" && o.propertyPath && o.propertyPath[0] === "_name" && o.value === name);
  if (ov < 0) return -1;
  const inst = raw.findIndex((o) => o && o.__type__ === "cc.PrefabInstance" && (o.propertyOverrides || []).some((r) => r.__id__ === ov));
  if (inst < 0) return -1;
  const info = raw.findIndex((o) => o && o.__type__ === "cc.PrefabInfo" && o.instance && o.instance.__id__ === inst);
  if (info < 0) return -1;
  return raw.findIndex((o) => isNode(o) && o._prefab && o._prefab.__id__ === info);
};

/** 找某个嵌套实例 stub 的完整连续对象区间 */
function instanceRange(stub) {
  const node = raw[stub];
  const infoId = node && node._prefab && node._prefab.__id__;
  const info = raw[infoId];
  const instId = info && info.instance && info.instance.__id__;
  const inst = raw[instId];
  if (!inst || inst.__type__ !== "cc.PrefabInstance") throw new Error(`stub ${stub} 不是嵌套实例`);
  const end = instId + 1 + inst.propertyOverrides.length * 2;
  return { stub, infoId, instId, end };
}

const badge = findNode("noble_badge_slot");
const listContent = findNode("noble_list_content");
const tier1 = findNode("noble_tier_1");
if (badge < 0 && tier1 >= 0) {
  console.log("贵族弹窗静态预览已在位，跳过");
  process.exit(0);
}
if (badge < 0 || listContent < 0) throw new Error(`找不到 noble_badge_slot(${badge}) / noble_list_content(${listContent})`);

const rootId = raw.findIndex((o) => isNode(o) && !o._parent);
const rootInfoId = raw[rootId]._prefab.__id__;
const bodyId = raw.findIndex((o) => o && o.badgeSlot && o.badgeSlot.__id__ === badge);
if (rootId < 0 || rootInfoId < 0 || bodyId < 0) throw new Error("根节点 / 根 PrefabInfo / NobleBody 组件定位失败");

// 模板（删除前的原始下标）
const nameStub = findStubByOverrideName("noble_name");
const centerStub = findStubByOverrideName("noble_center");
const badgeRange = { start: badge, end: badge + 4 }; // node + UITransform + CompPrefabInfo + PrefabInfo
// 留一份纯节点模板（后面删除 badge 后仍要用它造静态行根节点）
const plainTemplate = clone(raw.slice(badgeRange.start, badgeRange.end));

// 先把中栏示例文字写进 override（删除前下标）
const setText = (stub, value) => {
  const r = instanceRange(stub);
  for (let i = r.stub; i < r.end; i++) {
    const o = raw[i];
    if (o && o.__type__ === "CCPropertyOverrideInfo" && o.propertyPath[0] === "_string") o.value = value;
  }
};
setText(nameStub, "贵族3级");
setText(findStubByOverrideName("noble_desc"), "贵族3级·充值额度达到3000元即可解锁贵族3级专属加成。");
setText(findStubByOverrideName("noble_progress"), "已充4135元 · 还差865元可升贵族4级。");

// 删除 badgeSlot 及其独占对象
const del = new Set(Array.from({ length: badgeRange.end - badgeRange.start }, (_, k) => badgeRange.start + k));
raw[rootId]._children = raw[rootId]._children.filter((r) => r.__id__ !== badge);
delete raw[bodyId].badgeSlot;
const map = new Map();
let next = 0;
raw.forEach((_, i) => { if (!del.has(i)) map.set(i, next++); });
const remap = (v) => {
  if (Array.isArray(v)) return v.map(remap);
  if (v && typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v)) {
      if (k === "__id__" && typeof v[k] === "number") {
        if (!map.has(v[k])) throw new Error(`dangling old id ${v[k]}`);
        out[k] = map.get(v[k]);
      } else out[k] = remap(v[k]);
    }
    return out;
  }
  return v;
};
const compact = raw.filter((_, i) => !del.has(i)).map(remap);
raw.length = 0;
raw.push(...compact);

const root = () => raw.findIndex((o) => isNode(o) && !o._parent);
const rootInfo = () => raw[root()]._prefab.__id__;
const content = () => raw.findIndex((_, i) => nameOf(i) === "noble_list_content");
const body = () => raw.findIndex((o) => o && o.badgeSlot === undefined && o.list && o.content && o.center);
const fileIdOf = (key) => crypto.createHash("sha256").update(key).digest("base64url").slice(0, 22);

/** 从当前 raw 里克隆一段嵌套实例 / 普通节点，重映射内部 __id__，挂到 parent */
function cloneInto(start, end, parentId, opt = {}) {
  const base = raw.length;
  const idMap = new Map();
  for (let i = start; i < end; i++) idMap.set(i, base + (i - start));
  idMap.set(root(), root());
  const re = (v) => {
    if (Array.isArray(v)) return v.map(re);
    if (v && typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v)) out[k] = k === "__id__" && typeof v[k] === "number" ? (idMap.get(v[k]) ?? v[k]) : re(v[k]);
      return out;
    }
    return v;
  };
  const block = raw.slice(start, end).map((o) => re(clone(o)));
  raw.push(...block);
  const stubLocal = block.findIndex((o) => isNode(o));
  const stubId = base + stubLocal;
  const stub = raw[stubId];
  stub._parent = { __id__: parentId };
  if (opt.name) {
    stub._name = opt.name;
    for (const o of block) if (o && o.__type__ === "CCPropertyOverrideInfo" && o.propertyPath[0] === "_name") o.value = opt.name;
  }
  if ("active" in opt) stub._active = opt.active;
  const inst = block.find((o) => o && o.__type__ === "cc.PrefabInstance");
  if (inst) inst.fileId = fileIdOf(`${opt.name}:${base}`);
  const setOv = (p, value) => {
    for (const o of block) if (o && o.__type__ === "CCPropertyOverrideInfo" && JSON.stringify(o.propertyPath) === JSON.stringify(p)) o.value = clone(value);
  };
  if (opt.pos) setOv(["_lpos"], { __type__: "cc.Vec3", x: opt.pos[0], y: opt.pos[1], z: 0 });
  if (opt.size) setOv(["_contentSize"], { __type__: "cc.Size", width: opt.size[0], height: opt.size[1] });
  if (opt.str !== undefined) setOv(["_string"], opt.str);
  if (opt.fill) setOv(["fill"], opt.fill);
  if (opt.border) setOv(["border"], opt.border);
  if (opt.radius !== undefined) setOv(["radius"], opt.radius);
  raw[rootInfo()].nestedPrefabInstanceRoots.push({ __id__: stubId });
  raw[parentId]._children.push({ __id__: stubId });
  return stubId;
}

const C = (r, g, b, a) => ({ __type__: "cc.Color", r, g, b, a });
const normalFill = C(194, 146, 69, 36), selectedFill = C(194, 146, 69, 122);
const normalBorder = C(194, 146, 69, 66), selectedBorder = C(232, 200, 135, 199);
const tiers = [
  [1, "贵族1级", 1000], [2, "贵族2级", 1000], [3, "贵族3级", 3000],
  [4, "贵族4级", 5000], [5, "贵族5级", 10000], [6, "贵族6级", 50000],
];
// 重新定位模板（compact 后下标变了）
const stubOf = (name) => raw.findIndex((o, i) => isNode(o) && nameOf(i) === name);
const nameStub2 = raw.findIndex((o) => o && o.__type__ === "CCPropertyOverrideInfo" && o.propertyPath[0] === "_name" && o.value === "noble_name");
const nameInst = raw.find((o) => o && o.__type__ === "cc.PrefabInstance" && (o.propertyOverrides || []).some((r) => raw[r.__id__] === raw[nameStub2]));
const nameInfo = raw.findIndex((o) => o && o.__type__ === "cc.PrefabInfo" && o.instance && o.instance.__id__ === raw.indexOf(nameInst));
const nameRange2 = instanceRange(raw.findIndex((o) => isNode(o) && o._prefab && o._prefab.__id__ === nameInfo));
const centerOv2 = raw.findIndex((o) => o && o.__type__ === "CCPropertyOverrideInfo" && o.propertyPath[0] === "_name" && o.value === "noble_center");
const centerInst2 = raw.find((o) => o && o.__type__ === "cc.PrefabInstance" && (o.propertyOverrides || []).some((r) => raw[r.__id__] === raw[centerOv2]));
const centerInfo2 = raw.findIndex((o) => o && o.__type__ === "cc.PrefabInfo" && o.instance && o.instance.__id__ === raw.indexOf(centerInst2));
const centerRange2 = instanceRange(raw.findIndex((o) => isNode(o) && o._prefab && o._prefab.__id__ === centerInfo2));
/** 用删除前留存的 badge 模板造一行纯节点（node + UITransform + CompInfo + PrefabInfo） */
function clonePlain(parentId, opt) {
  const base = raw.length;
  const idMap = new Map([[badge, base], [badge + 1, base + 1], [badge + 2, base + 2], [badge + 3, base + 3]]);
  const re = (v) => {
    if (Array.isArray(v)) return v.map(re);
    if (v && typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v)) out[k] = k === "__id__" && typeof v[k] === "number" ? (idMap.get(v[k]) ?? v[k]) : re(v[k]);
      return out;
    }
    return v;
  };
  const block = plainTemplate.map((o) => re(clone(o)));
  raw.push(...block);
  raw[base]._parent = { __id__: parentId };
  raw[base]._name = opt.name;
  raw[base]._active = true;
  raw[base]._lpos = { __type__: "cc.Vec3", x: opt.pos[0], y: opt.pos[1], z: 0 };
  raw[base + 1]._contentSize = { __type__: "cc.Size", width: opt.size[0], height: opt.size[1] };
  raw[base + 3].root = { __id__: base }; // PrefabInfo.root 必须指向新行节点
  raw[parentId]._children.push({ __id__: base });
  return base;
}

for (const [id, label, threshold] of tiers) {
  const rowId = clonePlain(content(), {
    name: `noble_tier_${id}`, pos: [0, -26 - (id - 1) * 50], size: [172, 44],
  });
  const selected = id === 3;
  cloneInto(centerRange2.stub, centerRange2.end, rowId, {
    name: `noble_tier_plate_${id}`, pos: [0, 0], size: [172, 44], active: !selected,
    fill: normalFill, border: normalBorder, radius: 3,
  });
  cloneInto(centerRange2.stub, centerRange2.end, rowId, {
    name: `noble_tier_plate_selected_${id}`, pos: [0, 0], size: [172, 44], active: selected,
    fill: selectedFill, border: selectedBorder, radius: 3,
  });
  cloneInto(nameRange2.stub, nameRange2.end, rowId, {
    name: `noble_tier_badge_${id}`, pos: [-66, 0], size: [24, 24], str: String(id),
  });
  cloneInto(nameRange2.stub, nameRange2.end, rowId, {
    name: `noble_tier_name_${id}`, pos: [12, 8], size: [110, 20], str: label,
  });
  cloneInto(nameRange2.stub, nameRange2.end, rowId, {
    name: `noble_tier_threshold_${id}`, pos: [12, -12], size: [110, 14], str: `门槛 ${threshold}元`,
  });
}

// 根 PrefabInfo 的 nestedPrefabInstanceRoots 去重（cloneInto 追加的实例都在其中）
const rootInfoObj = raw[rootInfo()];
rootInfoObj.nestedPrefabInstanceRoots = rootInfoObj.nestedPrefabInstanceRoots.filter((r, i, arr) =>
  arr.findIndex((x) => x.__id__ === r.__id__) === i);

const text = JSON.stringify(raw, null, 2) + (fs.readFileSync(FILE, "utf8").endsWith("\n") ? "\n" : "");
fs.writeFileSync(FILE, text);
console.log(`迁移完成：删除 badgeSlot，中栏写入示例文字，新增 ${tiers.length} 行静态档位卡片（对象 ${raw.length}）`);
