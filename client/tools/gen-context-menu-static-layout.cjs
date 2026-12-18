#!/usr/bin/env node
/**
 * 把右键菜单「按行数收拢高度」烘进 ContextMenuDialog.prefab（#2265）
 *
 * 旧版由 ContextMenuBody.relayout() 在运行时写 root / panel 的 contentSize 与逐行 y；
 * 现在这部分静态几何全部归 prefab：
 * - `ctx_panel` 挂 mounted `cc.Layout`（VERTICAL / CONTAINER / TOP_TO_BOTTOM），
 *   把标题容器、10 行 MenuRow 实例、提示间隔、底部提示纵向排好并自动收拢高度；
 * - 根节点再挂一枚 `cc.Layout`（同样 CONTAINER），跟底板高度同步 —— 夹屏 / hitTest
 *   读到的 root UITransform 就是菜单真实高度；
 * - `ctx_head` 把标题与数量包成一行（数量仍在标题右侧，不参与纵向 Layout）；
 * - 几何常量全部现读 configs/context-menu.ts，生成器与运行时定位共用单一来源。
 *
 * 幂等：按节点名 / Layout._name 判重，已有结构只校正数值；重复执行逐字节无 diff。
 *
 * 用法：node client/tools/gen-context-menu-static-layout.cjs
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const ASSETS = path.resolve(__dirname, "../assets");
const DEFAULT_FILE = path.join(ASSETS, "ui/prefabs/dialogs/ContextMenuDialog.prefab");
const CONFIG = path.join(ASSETS, "configs/context-menu.ts");
const ROOT_LAYOUT = "ctx_root_layout";
const PANEL_LAYOUT = "ctx_panel_layout";
const HEAD = "ctx_head";
const GAP = "ctx_help_gap";
const ROW_COUNT = 10;

const vec3 = (x, y, z = 0) => ({ __type__: "cc.Vec3", x, y, z });
const vec2 = (x, y) => ({ __type__: "cc.Vec2", x, y });
const size = (width, height) => ({ __type__: "cc.Size", width, height });
const QUAT = { __type__: "cc.Quat", x: 0, y: 0, z: 0, w: 1 };
const SCALE = { __type__: "cc.Vec3", x: 1, y: 1, z: 1 };
const EULER = { __type__: "cc.Vec3", x: 0, y: 0, z: 0 };

/** 与 prefab-builder 同口径的稳定 fileId（路径身份键，不随 __id__ 顺序漂移） */
function fileId(key) {
  return crypto.createHash("sha256").update(`olua-prefab-fileid:${key}`).digest("base64").slice(0, 22);
}

/** 几何单一来源：从 configs/context-menu.ts 现读，不在这里抄第二份数字 */
function geometry() {
  const src = fs.readFileSync(CONFIG, "utf8");
  const num = (key) => {
    const m = src.match(new RegExp(`\\b${key}:\\s*(-?\\d+(?:\\.\\d+)?)`));
    if (!m) throw new Error(`configs/context-menu.ts 找不到 ${key}`);
    return Number(m[1]);
  };
  const g = {
    width: num("width"),
    rowInset: num("rowInset"),
    padY: num("padY"),
    headHeight: num("headHeight"),
    rowHeight: num("rowHeight"),
    helpHeight: num("helpHeight"),
    helpGap: num("helpGap"),
  };
  g.headWidth = g.width - g.rowInset * 2;
  g.fullHeight = g.padY * 2 + g.headHeight + ROW_COUNT * g.rowHeight + g.helpGap + g.helpHeight;
  return g;
}

function load(file) {
  const objs = JSON.parse(fs.readFileSync(file, "utf8"));
  const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
  if (rootIdx < 1) throw new Error(`${file}: 找不到根节点`);
  const rootInfoId = objs[rootIdx]._prefab?.__id__;
  const rootInfo = rootInfoId != null ? objs[rootInfoId] : null;
  if (!rootInfo) throw new Error(`${file}: 根节点没有 PrefabInfo`);
  return { file, objs, rootIdx, rootInfo, nodeSlots: [], compSlots: [] };
}

function commit(ctx) {
  const { objs, rootIdx, rootInfo, file, nodeSlots, compSlots } = ctx;
  for (const slot of nodeSlots) {
    const info = {
      __type__: "cc.PrefabInfo",
      root: { __id__: slot.id },
      asset: { __id__: 0 },
      fileId: fileId(slot.key),
      instance: null,
      targetOverrides: null,
    };
    objs[slot.id]._prefab = { __id__: objs.push(info) - 1 };
  }
  for (const slot of compSlots) {
    const info = { __type__: "cc.CompPrefabInfo", fileId: fileId(slot.key) };
    objs[slot.id].__prefab = { __id__: objs.push(info) - 1 };
  }
  const nodes = objs.filter((o) => o && o.__type__ === "cc.Node").length;
  const infos = objs.filter((o) => o && o.__type__ === "cc.PrefabInfo").length;
  const comps = objs.filter((o) => o && o.node).length;
  const compInfos = objs.filter((o) => o && o.__type__ === "cc.CompPrefabInfo").length;
  if (nodes !== infos) throw new Error(`${path.basename(file)}: PrefabInfo ${infos} != nodes ${nodes}`);
  if (comps !== compInfos) throw new Error(`${path.basename(file)}: CompPrefabInfo ${compInfos} != comps ${comps}`);
  const valid = (r) => r && Number.isInteger(r.__id__) && r.__id__ >= 0 && r.__id__ < objs.length;
  objs.forEach((o, i) => {
    if (!o) return;
    for (const key of Object.keys(o)) {
      if (o[key] && typeof o[key] === "object" && "__id__" in o[key] && !valid(o[key])) {
        throw new Error(`${path.basename(file)}: #${i}.${key} dangling`);
      }
    }
    for (const key of ["_children", "_components"]) {
      (o[key] ?? []).forEach((r, j) => {
        if (!valid(r)) throw new Error(`${path.basename(file)}: #${i}.${key}[${j}] dangling`);
      });
    }
  });
  fs.writeFileSync(file, JSON.stringify(objs, null, 2) + "\n");
  return { nodes: nodeSlots.length, comps: compSlots.length };
}

const byName = (objs, name, notId = -1) =>
  objs.findIndex((o, i) => i !== notId && o && o.__type__ === "cc.Node" && o._name === name);
const infoOf = (objs, id) => {
  const ref = objs[id]?._prefab;
  return ref ? objs[ref.__id__] : null;
};
const instOf = (objs, id) => {
  const info = infoOf(objs, id);
  return info?.instance ? objs[info.instance.__id__] : null;
};
const compsOf = (objs, id) => (objs[id]?._components ?? []).map((r) => objs[r.__id__]);
const layoutNamed = (objs, id, name) => compsOf(objs, id).find((c) => c?.__type__ === "cc.Layout" && c._name === name);

function addNode(ctx, name, parentId, opt) {
  const { objs } = ctx;
  const id = objs.push({
    __type__: "cc.Node",
    _name: name,
    _objFlags: 0,
    _parent: { __id__: parentId },
    _children: [],
    _active: true,
    _components: [],
    _lpos: vec3(opt.x ?? 0, opt.y ?? 0),
    _lrot: QUAT,
    _lscale: SCALE,
    _layer: 33554432,
    _euler: EULER,
    _id: "",
    _prefab: null,
  }) - 1;
  ctx.nodeSlots.push({ id, key: `node:ContextMenuDialog:ContextMenuDialog/ctx_panel/${name}` });
  const ui = objs.push({
    __type__: "cc.UITransform",
    _name: "",
    _objFlags: 0,
    __editorExtras__: {},
    node: { __id__: id },
    _enabled: true,
    _id: "",
    _priority: 0,
    _contentSize: size(opt.w, opt.h),
    _anchorPoint: vec2(0.5, 0.5),
    __prefab: null,
  }) - 1;
  objs[id]._components.push({ __id__: ui });
  ctx.compSlots.push({ id: ui, key: `comp:ContextMenuDialog:ContextMenuDialog/ctx_panel/${name}|cc.UITransform` });
  return id;
}

function makeLayout(objs, name, nodeId, paddingTop, paddingBottom) {
  return {
    __type__: "cc.Layout",
    _name: name,
    _objFlags: 0,
    __editorExtras__: nodeId == null ? { mountedRoot: { __id__: -1 } } : {},
    node: nodeId == null ? null : { __id__: nodeId },
    _enabled: true,
    _id: "",
    _resizeMode: 1, // CONTAINER：容器高度随可见子节点收拢（不是 CHILDREN）
    _layoutType: 2, // VERTICAL
    _cellSize: size(40, 40),
    _startAxis: 0,
    _paddingLeft: 0,
    _paddingRight: 0,
    _paddingTop: paddingTop,
    _paddingBottom: paddingBottom,
    _spacingX: 0,
    _spacingY: 0,
    _verticalDirection: 1, // TOP_TO_BOTTOM
    _horizontalDirection: 0, // LEFT_TO_RIGHT
    _constraint: 0,
    _constraintNum: 2,
    _affectedByScale: false,
    _isAlign: false,
    __prefab: null,
  };
}

/** 在嵌套实例的 PrefabInstance 上登记 mountedChildren（节点 _parent 写实例占位节点，不写宿主 _children） */
function mountChildren(objs, inst, hostId, hostFileId, ids) {
  let group = (inst.mountedChildren ?? []).map((r) => objs[r.__id__]).find((o) =>
    o?.__type__ === "cc.MountedChildrenInfo" && objs[o.targetInfo?.__id__]?.localID?.[0] === hostFileId,
  );
  if (!group) {
    const ti = objs.push({ __type__: "cc.TargetInfo", localID: [hostFileId] }) - 1;
    const groupIdx = objs.push({
      __type__: "cc.MountedChildrenInfo",
      targetInfo: { __id__: ti },
      nodes: [],
    }) - 1;
    group = objs[groupIdx];
    inst.mountedChildren ??= [];
    inst.mountedChildren.push({ __id__: groupIdx });
  }
  const have = new Set((group.nodes ?? []).map((r) => r.__id__));
  for (const id of ids) {
    if (have.has(id)) continue;
    group.nodes.push({ __id__: id });
    have.add(id);
  }
}

/** 嵌套实例不能用 _children 挂子件，清掉历史误写（展开时由 mountedChildren 负责 addChild） */
function noDirectChildren(objs, hostId) {
  delete objs[hostId]._children;
}

/** 在嵌套实例上挂 component（引擎样本：node / __prefab 都为 null，__editorExtras__.mountedRoot 指宿主） */
function mountComponent(objs, inst, hostId, hostFileId, name, build) {
  let comp = (inst.mountedComponents ?? []).map((r) => objs[r.__id__]).flatMap((o) => (o?.components ?? []).map((c) => objs[c.__id__]))
    .find((c) => c?.__type__ === "cc.Layout" && c._name === name);
  if (!comp) {
    const compIdx = objs.push(build()) - 1;
    comp = objs[compIdx];
    comp.__editorExtras__ = { mountedRoot: { __id__: hostId } };
    comp.node = null;
    comp.__prefab = null;
    const ti = objs.push({ __type__: "cc.TargetInfo", localID: [hostFileId] }) - 1;
    const info = objs.push({
      __type__: "cc.MountedComponentsInfo",
      targetInfo: { __id__: ti },
      components: [{ __id__: compIdx }],
    }) - 1;
    inst.mountedComponents ??= [];
    inst.mountedComponents.push({ __id__: info });
  }
  return comp;
}

/** 改嵌套实例的 propertyOverride（按 propertyPath + 可选 localID 找现成条目） */
function setOverride(objs, inst, propertyPath, value, localID) {
  const hit = (inst.propertyOverrides ?? []).map((r) => objs[r.__id__]).find((o) =>
    o?.propertyPath?.join(".") === propertyPath.join(".") &&
    (!localID || objs[o.targetInfo?.__id__]?.localID?.[0] === localID),
  );
  if (hit) {
    hit.value = value;
    return;
  }
  if (!localID) throw new Error(`找不到 ${propertyPath.join(".")} 的现成 override，无法新建（缺 localID）`);
  const ti = objs.push({ __type__: "cc.TargetInfo", localID: [localID] }) - 1;
  const ov = objs.push({
    __type__: "CCPropertyOverrideInfo",
    targetInfo: { __id__: ti },
    propertyPath,
    value,
  }) - 1;
  inst.propertyOverrides ??= [];
  inst.propertyOverrides.push({ __id__: ov });
}

/** 从父节点 children 里摘掉（避免重复挂载） */
function detach(objs, id) {
  const parent = objs[id]?._parent?.__id__;
  if (!Number.isInteger(parent)) return;
  const arr = objs[parent]?._children;
  if (Array.isArray(arr)) objs[parent]._children = arr.filter((r) => r.__id__ !== id);
}

function run(file = DEFAULT_FILE) {
  const g = geometry();
  const ctx = load(file);
  const { objs, rootIdx, rootInfo } = ctx;
  const root = objs[rootIdx];
  const panel = byName(objs, "ctx_panel");
  const title = byName(objs, "ctx_title");
  const count = byName(objs, "ctx_count");
  const help = byName(objs, "ctx_help");
  const rows = Array.from({ length: ROW_COUNT }, (_, i) => byName(objs, `ctx_row_${i + 1}`));
  if ([panel, title, count, help, ...rows].some((id) => id < 0)) throw new Error(`${file}: 菜单骨架节点不全`);
  const panelInfo = infoOf(objs, panel);
  const panelInst = instOf(objs, panel);
  const titleInst = instOf(objs, title);
  const countInst = instOf(objs, count);
  const helpInst = instOf(objs, help);
  if (!panelInfo?.fileId || !panelInst || !titleInst || !countInst || !helpInst) {
    throw new Error(`${file}: 菜单嵌套实例元数据不全`);
  }

  // 1. 标题容器（头行 32 高，标题 / 数量只切 active 与文案，绝不参与纵向 Layout）
  let head = byName(objs, HEAD);
  if (head < 0) head = addNode(ctx, HEAD, panel, { w: g.headWidth, h: g.headHeight, y: g.fullHeight / 2 - g.padY - g.headHeight / 2 });
  for (const id of [title, count]) {
    if (objs[id]?._parent?.__id__ !== head) {
      detach(objs, id);
      objs[id]._parent = { __id__: head };
    }
  }
  objs[head]._children = [{ __id__: title }, { __id__: count }];
  setOverride(objs, titleInst, ["_lpos"], vec3(-22, 0));
  setOverride(objs, countInst, ["_lpos"], vec3(g.headWidth / 2 - 22, 0));

  // 2. 提示前的 8px 间隔：padY + head + N*row + helpGap + help + padY = 完整菜单高度
  let gap = byName(objs, GAP);
  if (gap < 0) gap = addNode(ctx, GAP, panel, { w: g.headWidth, h: g.helpGap, y: -g.fullHeight / 2 + g.padY + g.helpHeight + g.helpGap / 2 });

  // 3. 行 / 提示都挂到底板实例上（mountedChildren，宿主 _children 不写，防止重复 addChild）
  for (const id of [...rows, help]) {
    detach(objs, id);
    objs[id]._parent = { __id__: panel };
  }
  mountChildren(objs, panelInst, panel, panelInfo.fileId, [head, ...rows, gap, help]);
  noDirectChildren(objs, panel);
  setOverride(objs, helpInst, ["_lpos"], vec3(0, -g.fullHeight / 2 + g.padY + g.helpHeight / 2));
  setOverride(objs, helpInst, ["_contentSize"], size(g.headWidth, g.helpHeight));

  // 4. 底板 Layout：可见行少了容器自己变矮（编号 1 = CONTAINER，不是 CHILDREN）
  let panelLayout = layoutNamed(objs, panel, PANEL_LAYOUT);
  if (!panelLayout) {
    panelLayout = mountComponent(objs, panelInst, panel, panelInfo.fileId, PANEL_LAYOUT, () =>
      makeLayout(objs, PANEL_LAYOUT, panel, g.padY, g.padY));
  } else {
    Object.assign(panelLayout, makeLayout(objs, PANEL_LAYOUT, null, g.padY, g.padY), {
      __editorExtras__: panelLayout.__editorExtras__,
      __prefab: null,
      _name: PANEL_LAYOUT,
    });
    panelLayout.node = null;
  }

  // 5. 根 Layout 只有底板一枚子件：root UITransform 跟着收拢，夹屏 / hitTest 读到的就是真实高度
  let rootLayout = layoutNamed(objs, rootIdx, ROOT_LAYOUT);
  if (!rootLayout) {
    rootLayout = makeLayout(objs, ROOT_LAYOUT, rootIdx, 0, 0);
    objs[rootIdx]._components.push({ __id__: objs.push(rootLayout) - 1 });
    ctx.compSlots.push({ id: objs.indexOf(rootLayout), key: `comp:ContextMenuDialog:ContextMenuDialog|${ROOT_LAYOUT}` });
  } else {
    Object.assign(rootLayout, makeLayout(objs, ROOT_LAYOUT, rootIdx, 0, 0), {
      __editorExtras__: rootLayout.__editorExtras__,
      __prefab: rootLayout.__prefab,
      _name: ROOT_LAYOUT,
    });
  }
  root._children = [{ __id__: panel }];
  compsOf(objs, rootIdx).find((c) => c?.__type__ === "cc.UITransform")._contentSize = size(g.width, g.fullHeight);
  setOverride(objs, instOf(objs, panel), ["_contentSize"], size(g.width, g.fullHeight));

  return commit(ctx);
}

module.exports = { run, geometry };
if (require.main === module) {
  const result = run();
  console.log(`patch ContextMenuDialog.prefab 静态行数布局已烘入（新增 ${result.nodes} 节点 / ${result.comps} 组件，幂等）`);
}
