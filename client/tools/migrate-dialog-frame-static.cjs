#!/usr/bin/env node
/**
 * #2263 一次性迁移：把 DialogFrameBase 的头部几何烘进 prefab
 *
 * 删除运行时 `relayout()` 前，必须把原公式的结果落进三处静态真相：
 * 1. `DialogFrame.prefab` 自身（600×500）—— 直接改节点/`UITransform`；
 * 2. `WardrobeFrame.prefab`（880×540）—— 直接节点 + Title 的 TextLabel 实例 override；
 * 3. 所有本体 prefab 内嵌的 `DialogFrame.prefab` 实例 —— 按各窗自己的尺寸写 override。
 *
 * 同时删掉两份骨架组件上已废弃的 9 个几何 @property 序列化字段。
 *
 * 幂等：override 按 `localID + propertyPath` 定位，存在就更新 value，不存在才追加；
 * 二次运行不产生新对象、文件内容逐字节一致。写盘前做 0 dangling 自检。
 */
const fs = require("fs");
const path = require("path");
const {
  metaOf,
  prefabFileIds,
  dialogFrameHeadGeometry,
  dialogFrameHeadOverrides,
  DIALOG_FRAME_DEFAULT_SIZE,
} = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "../assets");
const PREFABS_DIR = path.join(ASSETS, "ui/features");
const FRAME_REL = "ui/features/shell/DialogFrame.prefab";
const WARDROBE_REL = "ui/features/growth-wardrobe/WardrobeFrame.prefab";
const LABEL_REL = "ui/features/base/TextLabel.prefab";
const FRAME_UUID = metaOf(`${FRAME_REL}.meta`).uuid;
const LABEL_UUID = metaOf(`${LABEL_REL}.meta`).uuid;

const GEO_KEYS = [
  "titleInsetTop", "titleHeight", "titleWidthPadding",
  "ruleWidth", "ruleHeight", "ruleGap", "headDragHeight",
  "closeButtonInsetX", "closeButtonInsetY",
];

const frameIds = prefabFileIds(FRAME_REL);
const labelIds = prefabFileIds(LABEL_REL);

function walkPrefabs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkPrefabs(full));
    else if (entry.name.endsWith(".prefab")) out.push(full);
  }
  return out;
}

function load(file) {
  const before = fs.readFileSync(file, "utf8");
  return { file, objs: JSON.parse(before), before };
}

function save(ctx) {
  const out = JSON.stringify(ctx.objs, null, 2) + "\n";
  assertNoDangling(ctx.file, ctx.objs);
  if (out === ctx.before) return false;
  fs.writeFileSync(ctx.file, out);
  return true;
}

function assertNoDangling(file, objs) {
  const valid = (r) => r && Number.isInteger(r.__id__) && r.__id__ >= 0 && r.__id__ < objs.length;
  const bad = [];
  objs.forEach((o, i) => {
    if (!o) return;
    for (const key of Object.keys(o)) {
      if (o[key] && typeof o[key] === "object" && "__id__" in o[key] && !valid(o[key])) bad.push(`#${i}.${key}`);
    }
    for (const key of ["_children", "_components"]) {
      (o[key] ?? []).forEach((r, j) => { if (!valid(r)) bad.push(`#${i}.${key}[${j}]`); });
    }
  });
  if (bad.length) throw new Error(`${path.basename(file)}: dangling ${bad.slice(0, 8).join(",")}`);
}

function ref(objs, r) {
  return r && Number.isInteger(r.__id__) ? objs[r.__id__] : null;
}

function rootIndexOf(objs) {
  return objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
}

function childNode(objs, parentIdx, name) {
  for (const r of objs[parentIdx]?._children ?? []) {
    const c = ref(objs, r);
    if (c && c.__type__ === "cc.Node" && c._name === name) return c;
  }
  throw new Error(`根节点下找不到子节点 ${name}`);
}

function transformOf(objs, node) {
  for (const r of node?._components ?? []) {
    const c = ref(objs, r);
    if (c && c.__type__ === "cc.UITransform") return c;
  }
  throw new Error(`节点 ${node?._name} 没有 UITransform`);
}

function instancesOf(objs, uuid) {
  const out = [];
  objs.forEach((o, infoIdx) => {
    if (!o || o.__type__ !== "cc.PrefabInfo" || o.asset?.__uuid__ !== uuid) return;
    const instIdx = o.instance?.__id__;
    const inst = instIdx != null ? objs[instIdx] : null;
    if (inst && inst.__type__ === "cc.PrefabInstance") out.push({ instIdx, inst, infoIdx, info: o });
  });
  return out;
}

function normalizeLocalID(localID) {
  return Array.isArray(localID) ? localID : [localID];
}

function overrideRef(objs, inst, localID, propertyPath) {
  const wanted = normalizeLocalID(localID);
  const pathKey = JSON.stringify(propertyPath);
  for (const r of inst.propertyOverrides ?? []) {
    const ov = r && Number.isInteger(r.__id__) ? objs[r.__id__] : null;
    if (!ov || !ov.targetInfo || ov.targetInfo.__id__ == null) continue;
    const ti = objs[ov.targetInfo.__id__];
    if (!ti) continue;
    const lid = normalizeLocalID(ti.localID);
    if (lid.length !== wanted.length || !lid.every((v, i) => v === wanted[i])) continue;
    if (JSON.stringify(ov.propertyPath) === pathKey) return ov;
  }
  return null;
}

/** 在指定实例上 upsert 一条 override（localID 用目标 prefab 的 fileId 数组） */
function setOverride(objs, inst, localID, propertyPath, value) {
  const found = overrideRef(objs, inst, localID, propertyPath);
  if (found) {
    found.value = value;
    return;
  }
  if (!Array.isArray(inst.propertyOverrides)) inst.propertyOverrides = [];
  const tiIdx = objs.push({ __type__: "cc.TargetInfo", localID: [...normalizeLocalID(localID)] }) - 1;
  const ovIdx = objs.push({
    __type__: "CCPropertyOverrideInfo",
    targetInfo: { __id__: tiIdx },
    propertyPath: [...propertyPath],
    value,
  }) - 1;
  inst.propertyOverrides.push({ __id__: ovIdx });
}

function getOverride(objs, inst, localID, propertyPath) {
  return overrideRef(objs, inst, localID, propertyPath)?.value ?? null;
}

function stripGeometryProps(objs) {
  let n = 0;
  objs.forEach((o) => {
    if (!o) return;
    for (const key of GEO_KEYS) {
      if (Object.prototype.hasOwnProperty.call(o, key)) { delete o[key]; n += 1; }
    }
  });
  return n;
}

function patchDirectFrame(rel, width, height) {
  const ctx = load(path.join(ASSETS, rel));
  const { objs } = ctx;
  const rootIdx = rootIndexOf(objs);
  if (rootIdx < 0) throw new Error(`${rel}: 没有根节点`);
  const g = dialogFrameHeadGeometry(width, height);

  const headDrag = childNode(objs, rootIdx, "HeadDrag");
  headDrag._lpos = g.headDrag.pos;
  transformOf(objs, headDrag)._contentSize = g.headDrag.size;

  const close = childNode(objs, rootIdx, "CloseButton");
  close._lpos = g.closeButton.pos;

  const titleRule = childNode(objs, rootIdx, "TitleRule");
  titleRule._lpos = g.titleRule.pos;
  transformOf(objs, titleRule)._contentSize = g.titleRule.size;

  const title = childNode(objs, rootIdx, "Title");
  if (rel === FRAME_REL) {
    title._lpos = g.title.pos;
    transformOf(objs, title)._contentSize = g.title.size;
  } else {
    // WardrobeFrame 的 Title 是 TextLabel 实例：摆位/尺寸在实例 override 上。
    const [labelInst] = instancesOf(objs, LABEL_UUID).filter(({ inst }) =>
      getOverride(objs, inst, labelIds.nodes.TextLabel, ["_name"]) === "Title");
    if (!labelInst) throw new Error(`${rel}: 找不到 Title 的 TextLabel 实例`);
    setOverride(objs, labelInst.inst, labelIds.nodes.TextLabel, ["_lpos"], g.title.pos);
    setOverride(objs, labelInst.inst, labelIds.comps["TextLabel|cc.UITransform"], ["_contentSize"], g.title.size);
  }

  const stripped = stripGeometryProps(objs);
  const changed = save(ctx);
  console.log(`  ${rel}: 几何 ${width}×${height}${changed ? " 已更新" : " 无需改动"}，清理 ${stripped} 个废弃 @property`);
}

function patchNestedShells() {
  let scanned = 0;
  let patched = 0;
  for (const file of walkPrefabs(PREFABS_DIR)) {
    const ctx = load(file);
    const { objs } = ctx;
    const shells = instancesOf(objs, FRAME_UUID);
    if (!shells.length) continue;
    scanned += 1;
    const rel = path.relative(ASSETS, file).replace(/\\/g, "/");
    const sizes = [];
    for (const { inst } of shells) {
      const sizeValue = getOverride(objs, inst, frameIds.comps["DialogFrame|cc.UITransform"], ["_contentSize"]);
      const width = Number(sizeValue?.width ?? DIALOG_FRAME_DEFAULT_SIZE.width);
      const height = Number(sizeValue?.height ?? DIALOG_FRAME_DEFAULT_SIZE.height);
      if (!(width > 0 && height > 0)) throw new Error(`${rel}: 壳实例尺寸无效 ${width}×${height}`);
      sizes.push(`${width}×${height}`);
      for (const ov of dialogFrameHeadOverrides(width, height)) {
        const localID = ov.node ? frameIds.nodes[ov.node] : frameIds.comps[ov.comp];
        if (!localID) throw new Error(`${rel}: DialogFrame.prefab 里找不到 ${ov.node ?? ov.comp}`);
        setOverride(objs, inst, localID, ov.path, ov.value);
      }
    }
    if (save(ctx)) patched += 1;
    console.log(`  ${rel}: 壳 ${shells.length} 枚（${sizes.join(", ")}）`);
  }
  console.log(`  扫描 ${scanned} 份含壳 prefab，更新 ${patched} 份`);
}

console.log("[migrate-dialog-frame-static] 烘焙 DialogFrame 头部几何（#2263）");
patchDirectFrame(FRAME_REL, DIALOG_FRAME_DEFAULT_SIZE.width, DIALOG_FRAME_DEFAULT_SIZE.height);
patchDirectFrame(WARDROBE_REL, 880, 540);
patchNestedShells();
console.log("[migrate-dialog-frame-static] 完成；重复运行应逐字节一致");
