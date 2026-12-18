/**
 * 在既有 prefab 上追加静态件（不走整份重烘）。
 *
 * 复用 `PrefabBuilder` 的节点/文本/底板 API，但 objs 是读进来的既有数组：
 * 只给新增节点/组件补 PrefabInfo / CompPrefabInfo，刷新根 nestedPrefabInstanceRoots，
 * 不碰既有对象的 fileId / 引用结构。所有新节点的 fileId 由「prefab 名 + 从根起的路径」派生，
 * 重复执行时 `build` 回调自己按名字判重，因此是幂等的。
 */
const fs = require("fs");
const path = require("path");
const { PrefabBuilder, stableFileId } = require("./prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../../assets");

function load(rel, allowSceneRoot = false) {
  const file = path.join(ASSETS, rel);
  const objs = JSON.parse(fs.readFileSync(file, "utf8"));
  const name = path.basename(rel, ".prefab");
  const rootIdx = objs.findIndex((o) => o && (o.__type__ === "cc.Node" || (allowSceneRoot && o.__type__ === "cc.Scene")) && o._parent === null);
  if (rootIdx < (allowSceneRoot ? 0 : 1)) throw new Error(`${rel}: 找不到根节点`);
  const rootInfoId = objs[rootIdx]._prefab && objs[rootIdx]._prefab.__id__;
  const rootInfo = rootInfoId != null ? objs[rootInfoId] : null;

  const b = new PrefabBuilder(name);
  b.objs = objs;
  b.nodeSlots = [];
  b.compSlots = [];
  b.instanceCounts = new Map();
  b.mounting = null;
  b.nestedRoots = [];
  // 从既有树重建路径表（b.node / b.text 要靠它给新节点算稳定 fileId）
  b.nodePaths = new Map();
  const counts = new Map();
  const walk = (id, prefix) => {
    const node = objs[id];
    if (!node || node.__type__ !== "cc.Node") return;
    const key = prefix + "/" + (node._name || "");
    const n = counts.get(key) ?? 0;
    counts.set(key, n + 1);
    b.nodePaths.set(id, n === 0 ? key : `${key}#${n + 1}`);
    for (const c of node._children ?? []) walk(c.__id__, b.nodePaths.get(id));
  };
  walk(rootIdx, name);
  // 根节点自己的路径按 builder 约定是 prefab 名（walk 出来是 `name/` 前缀）
  b.nodePaths.set(rootIdx, name);
  // mountedChildren / 嵌套实例内部的节点不在根的 _children 链里：沿 _parent 链补齐路径
  const pathOf = (id, seen = new Set()) => {
    if (b.nodePaths.has(id)) return b.nodePaths.get(id);
    if (seen.has(id)) return `${name}/orphan${id}`;
    seen.add(id);
    const node = objs[id];
    const p = node?._parent && objs[node._parent.__id__] ? node._parent.__id__ : rootIdx;
    const prefix = p === id ? name : pathOf(p, seen);
    const key = `${prefix}/${node?._name ?? ""}`;
    const dup = [...b.nodePaths.values()].filter((v) => v === key || v.startsWith(`${key}#`)).length;
    const result = dup === 0 ? key : `${key}#${dup + 1}`;
    b.nodePaths.set(id, result);
    return result;
  };
  objs.forEach((o, i) => { if (o && o.__type__ === "cc.Node") pathOf(i); });
  b.nestedRoots = (rootInfo?.nestedPrefabInstanceRoots ?? []).map((r) => r.__id__);
  const count = (t) => objs.filter((o) => o && o.__type__ === t).length;
  const initialNodes = count("cc.Node");
  const initialInfos = count("cc.PrefabInfo");
  const initialComps = objs.filter((o) => o && o.node).length;
  const initialCinos = count("cc.CompPrefabInfo");
  return { b, rootIdx, rootInfo, rel, name, initialNodes, initialInfos, initialComps, initialCinos };
}

function commit(ctx) {
  const { b, rootIdx, rootInfo, rel, name, initialNodes, initialInfos, initialComps, initialCinos } = ctx;
  const objs = b.objs;
  for (const slot of b.nodeSlots) {
    const pid = b.add({
      __type__: "cc.PrefabInfo",
      root: { __id__: rootIdx },
      asset: { __id__: 0 },
      fileId: stableFileId(slot.key),
      instance: null,
      targetOverrides: null,
    });
    objs[slot.id]._prefab = { __id__: pid };
  }
  for (const slot of b.compSlots) {
    const pid = b.add({ __type__: "cc.CompPrefabInfo", fileId: stableFileId(slot.key) });
    objs[slot.id].__prefab = { __id__: pid };
  }
  if (rootInfo && b.nestedRoots.length) {
    rootInfo.nestedPrefabInstanceRoots = [...new Set(b.nestedRoots)].map((id) => ({ __id__: id }));
  }
  // dangling / PrefabInfo 计数自检
  const valid = (r) => r && Number.isInteger(r.__id__) && r.__id__ >= 0 && r.__id__ < objs.length;
  const bad = [];
  objs.forEach((o, i) => {
    if (!o) return;
    for (const k of Object.keys(o)) {
      if (o[k] && typeof o[k] === "object" && "__id__" in o[k] && !valid(o[k])) bad.push(`#${i}.${k}`);
    }
    for (const k of ["_children", "_components"]) {
      (o[k] ?? []).forEach((r, j) => { if (!valid(r)) bad.push(`#${i}.${k}[${j}]`); });
    }
  });
  const nodes = objs.filter((o) => o && o.__type__ === "cc.Node").length;
  const infos = objs.filter((o) => o && o.__type__ === "cc.PrefabInfo").length;
  const comps = objs.filter((o) => o && o.node).length;
  const cinos = objs.filter((o) => o && o.__type__ === "cc.CompPrefabInfo").length;
  if (bad.length) throw new Error(`${name}: dangling ${bad.slice(0, 8).join(",")}`);
  if (nodes - initialNodes !== infos - initialInfos) throw new Error(`${name}: 新增 PrefabInfo ${infos - initialInfos} != 新增节点 ${nodes - initialNodes}`);
  if (comps - initialComps !== cinos - initialCinos) throw new Error(`${name}: 新增 CompPrefabInfo ${cinos - initialCinos} != 新增组件 ${comps - initialComps}`);
  fs.writeFileSync(path.join(ASSETS, rel), JSON.stringify(objs, null, 2) + "\n");
  return { nodes: b.nodeSlots.length, comps: b.compSlots.length };
}

/** 按节点名找普通节点（非嵌套实例占位） */
function findNode(objs, name) {
  return objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === name);
}

/** 节点下有没有同名子节点（幂等判重） */
function hasChild(objs, parentId, name) {
  const p = objs[parentId];
  const named = (r) => {
    const c = objs[r.__id__];
    if (!c || c.__type__ !== "cc.Node") return false;
    if (c._name === name) return true;
    const info = c._prefab && objs[c._prefab.__id__];
    const inst = info?.instance && objs[info.instance.__id__];
    return (inst?.propertyOverrides ?? []).some((ov) => {
      const o = objs[ov.__id__];
      return o && o.propertyPath?.[0] === "_name" && o.value === name;
    });
  };
  if ((p?._children ?? []).some(named)) return true;
  // 嵌套实例占位节点：样例挂在 mountedChildren 上而不是 _children
  const info = p?._prefab && objs[p._prefab.__id__];
  const inst = info?.instance && objs[info.instance.__id__];
  for (const mc of inst?.mountedChildren ?? []) {
    const group = objs[mc.__id__];
    if ((group?.nodes ?? []).some(named)) return true;
  }
  return false;
}

module.exports = { load, commit, findNode, hasChild };
