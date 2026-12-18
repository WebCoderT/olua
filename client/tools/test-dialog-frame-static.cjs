#!/usr/bin/env node
/**
 * #2263 守点：DialogFrame 头部几何 prefab 唯一真相
 *
 * 1. TS 侧不再有几何 @property / 尺寸缓存 / relayout / update / setSize，
 *    也不写任何静态 setPosition / setContentSize / setAnchorPoint；
 * 2. 两枚骨架 prefab 自身烘值与原公式逐值一致；
 * 3. 每份本体 prefab 内嵌壳的 HeadDrag / CloseButton / Title / TitleRule
 *    摆位与尺寸按该窗自己的尺寸烘死（逐扇窗核对，不只看一份）；
 * 4. 无残留几何 @property，扫描到的 prefab 全部 0 dangling。
 */
const fs = require("fs");
const path = require("path");
const {
  metaOf,
  prefabFileIds,
  dialogFrameHeadGeometry,
  DIALOG_FRAME_DEFAULT_SIZE,
} = require("./lib/prefab-builder.cjs");

const ROOT = path.resolve(__dirname, "..");
const ASSETS = path.join(ROOT, "assets");
const PREFABS_DIR = path.join(ASSETS, "ui/prefabs");
const FRAME_REL = "ui/prefabs/dialogs/DialogFrame.prefab";
const WARDROBE_REL = "ui/prefabs/dialogs/WardrobeFrame.prefab";
const LABEL_REL = "ui/prefabs/lib/TextLabel.prefab";
const FRAME_UUID = metaOf(`${FRAME_REL}.meta`).uuid;
const LABEL_UUID = metaOf(`${LABEL_REL}.meta`).uuid;
const GEO_KEYS = [
  "titleInsetTop", "titleHeight", "titleWidthPadding",
  "ruleWidth", "ruleHeight", "ruleGap", "headDragHeight",
  "closeButtonInsetX", "closeButtonInsetY",
];
const frameIds = prefabFileIds(FRAME_REL);
const labelIds = prefabFileIds(LABEL_REL);

let failed = 0;
function check(ok, msg) {
  if (ok) console.log(`  [OK]   ${msg}`);
  else { failed += 1; console.error(`  [!!]   ${msg}`); }
}

function readSource(rel) {
  return fs.readFileSync(path.join(ASSETS, rel), "utf8");
}

function readPrefab(rel) {
  return JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8"));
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
  return null;
}

function transformOf(objs, node) {
  for (const r of node?._components ?? []) {
    const c = ref(objs, r);
    if (c && c.__type__ === "cc.UITransform") return c;
  }
  return null;
}

function instancesOf(objs, uuid) {
  const out = [];
  objs.forEach((o) => {
    if (!o || o.__type__ !== "cc.PrefabInfo" || o.asset?.__uuid__ !== uuid) return;
    const inst = o.instance?.__id__ != null ? objs[o.instance.__id__] : null;
    if (inst && inst.__type__ === "cc.PrefabInstance") out.push(inst);
  });
  return out;
}

function normalizeLocalID(localID) {
  return Array.isArray(localID) ? localID : [localID];
}

function getOverride(objs, inst, localID, propertyPath) {
  const wanted = normalizeLocalID(localID);
  const pathKey = JSON.stringify(propertyPath);
  for (const r of inst?.propertyOverrides ?? []) {
    const ov = r && Number.isInteger(r.__id__) ? objs[r.__id__] : null;
    if (!ov || !ov.targetInfo || ov.targetInfo.__id__ == null) continue;
    const ti = objs[ov.targetInfo.__id__];
    if (!ti) continue;
    const lid = normalizeLocalID(ti.localID);
    if (lid.length !== wanted.length || !lid.every((v, i) => v === wanted[i])) continue;
    if (JSON.stringify(ov.propertyPath) === pathKey) return ov.value;
  }
  return null;
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function checkDirectGeometry(rel, width, height, titleFromInstance) {
  const objs = readPrefab(rel);
  const rootIdx = rootIndexOf(objs);
  const rootSize = transformOf(objs, objs[rootIdx])?._contentSize;
  check(same(rootSize, { __type__: "cc.Size", width, height }), `${path.basename(rel)} 根尺寸 ${width}×${height}`);
  const g = dialogFrameHeadGeometry(width, height);

  const drag = childNode(objs, rootIdx, "HeadDrag");
  const close = childNode(objs, rootIdx, "CloseButton");
  const rule = childNode(objs, rootIdx, "TitleRule");
  const title = childNode(objs, rootIdx, "Title");
  check(!!drag && !!close && !!rule && !!title, `${path.basename(rel)} 头部四节点齐全`);
  if (!drag || !close || !rule || !title) return;

  check(same(drag._lpos, g.headDrag.pos), `${path.basename(rel)} HeadDrag 摆位`);
  check(same(transformOf(objs, drag)?._contentSize, g.headDrag.size), `${path.basename(rel)} HeadDrag 尺寸`);
  check(same(close._lpos, g.closeButton.pos), `${path.basename(rel)} CloseButton 摆位`);
  check(same(rule._lpos, g.titleRule.pos), `${path.basename(rel)} TitleRule 摆位`);
  check(same(transformOf(objs, rule)?._contentSize, g.titleRule.size), `${path.basename(rel)} TitleRule 尺寸`);

  if (titleFromInstance) {
    const [inst] = instancesOf(objs, LABEL_UUID).filter((i) =>
      getOverride(objs, i, labelIds.nodes.TextLabel, ["_name"]) === "Title");
    check(!!inst, `${path.basename(rel)} Title 的 TextLabel 实例存在`);
    check(same(getOverride(objs, inst, labelIds.nodes.TextLabel, ["_lpos"]), g.title.pos), `${path.basename(rel)} Title 摆位`);
    check(same(getOverride(objs, inst, labelIds.comps["TextLabel|cc.UITransform"], ["_contentSize"]), g.title.size), `${path.basename(rel)} Title 尺寸`);
  } else {
    check(same(title._lpos, g.title.pos), `${path.basename(rel)} Title 摆位`);
    check(same(transformOf(objs, title)?._contentSize, g.title.size), `${path.basename(rel)} Title 尺寸`);
  }
}

function checkNestedGeometry(rel, objs, inst) {
  const sizeValue = getOverride(objs, inst, frameIds.comps["DialogFrame|cc.UITransform"], ["_contentSize"]);
  const width = Number(sizeValue?.width ?? DIALOG_FRAME_DEFAULT_SIZE.width);
  const height = Number(sizeValue?.height ?? DIALOG_FRAME_DEFAULT_SIZE.height);
  if (!(width > 0 && height > 0)) return false;
  const g = dialogFrameHeadGeometry(width, height);
  const get = (nodeOrComp, prop) => {
    const localID = nodeOrComp.startsWith("node:")
      ? frameIds.nodes[nodeOrComp.slice(5)]
      : frameIds.comps[nodeOrComp.slice(5)];
    return getOverride(objs, inst, localID, [prop]);
  };
  const ok = same(get("node:HeadDrag", "_lpos"), g.headDrag.pos)
    && same(get("comp:HeadDrag|cc.UITransform", "_contentSize"), g.headDrag.size)
    && same(get("node:CloseButton", "_lpos"), g.closeButton.pos)
    && same(get("node:Title", "_lpos"), g.title.pos)
    && same(get("comp:Title|cc.UITransform", "_contentSize"), g.title.size)
    && same(get("node:TitleRule", "_lpos"), g.titleRule.pos)
    && same(get("comp:TitleRule|cc.UITransform", "_contentSize"), g.titleRule.size);
  check(ok, `${rel} 壳 ${width}×${height} 的四件摆位/尺寸逐项匹配公式`);
  return true;
}

function checkDangling(label, objs) {
  const valid = (r) => r && Number.isInteger(r.__id__) && r.__id__ >= 0 && r.__id__ < objs.length;
  let bad = 0;
  objs.forEach((o) => {
    if (!o) return;
    for (const key of Object.keys(o)) {
      if (o[key] && typeof o[key] === "object" && "__id__" in o[key] && !valid(o[key])) bad += 1;
    }
    for (const key of ["_children", "_components"]) {
      (o[key] ?? []).forEach((r) => { if (!valid(r)) bad += 1; });
    }
  });
  check(bad === 0, `${label} 0 dangling 引用`);
}

function walkPrefabs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkPrefabs(full));
    else if (entry.name.endsWith(".prefab")) out.push(full);
  }
  return out;
}

console.log("[test-dialog-frame-static] #2263 静态头部守点");

// 1. TS 侧
const base = readSource("ui/components/dialogs/DialogFrameBase.ts");
const dialog = readSource("ui/components/dialogs/DialogFrame.ts");
const wardrobe = readSource("ui/components/dialogs/WardrobeFrame.ts");
check(!/\b(setSize|relayout|update|setContentSize|setPosition|setAnchorPoint)\s*\(/.test(base), "DialogFrameBase 无重排/尺寸/静态坐标 API");
check(!/\b(UITransform|Size|lastWidth|lastHeight)\b/.test(base), "DialogFrameBase 无 UITransform/Size/尺寸缓存");
check(!GEO_KEYS.some((k) => base.includes(k)), "DialogFrameBase 无 9 个几何 @property");
check(/headDrag/.test(base) && /closeButtonNode/.test(base) && /titleRule/.test(base), "DialogFrameBase 保留三段 prefab 节点引用");
check(!/\.setSize\(/.test(dialog) && !/\bUITransform\b/.test(dialog), "DialogFrame 不再调 setSize / 引 UITransform");
check(/\.string\s*=/.test(dialog) && /\.string\s*=/.test(wardrobe), "两骨架 setTitle 仍只写 string");
check(/blockClickThrough/.test(dialog) && /bindDialogRaiseOnPress/.test(dialog) && /DIALOG_CLOSE_EVENT/.test(dialog) && /Draggable/.test(dialog), "DialogFrame 关闭/拖拽/置顶/拦截接线未变");
check(/blockClickThrough/.test(wardrobe) && /bindDialogRaiseOnPress/.test(wardrobe) && /Draggable/.test(wardrobe), "WardrobeFrame 关闭/拖拽/置顶/拦截接线未变");
check(!GEO_KEYS.some((k) => wardrobe.includes(k)), "WardrobeFrame 无几何 @property");

// 2. 骨架 prefab 自身
checkDirectGeometry(FRAME_REL, DIALOG_FRAME_DEFAULT_SIZE.width, DIALOG_FRAME_DEFAULT_SIZE.height, false);
checkDirectGeometry(WARDROBE_REL, 880, 540, true);
checkDangling("DialogFrame.prefab", readPrefab(FRAME_REL));
checkDangling("WardrobeFrame.prefab", readPrefab(WARDROBE_REL));

// 3. 每份本体 prefab 的内嵌壳
let shellPrefabs = 0;
let shells = 0;
for (const file of walkPrefabs(PREFABS_DIR)) {
  const objs = JSON.parse(fs.readFileSync(file, "utf8"));
  const insts = instancesOf(objs, FRAME_UUID);
  if (!insts.length) continue;
  shellPrefabs += 1;
  const rel = path.relative(ASSETS, file).replace(/\\/g, "/");
  for (const inst of insts) {
    shells += 1;
    checkNestedGeometry(rel, objs, inst);
  }
  checkDangling(rel, objs);
}
check(shellPrefabs >= 30 && shells === shellPrefabs, `扫描到 ${shellPrefabs} 份含壳 prefab、共 ${shells} 枚壳实例（逐份核对）`);

// 4. 无残留废弃几何 @property（全量 prefab）
let stale = 0;
for (const file of walkPrefabs(PREFABS_DIR)) {
  const objs = JSON.parse(fs.readFileSync(file, "utf8"));
  stale += objs.filter((o) => o && GEO_KEYS.some((k) => Object.prototype.hasOwnProperty.call(o, k))).length;
}
check(stale === 0, `prefab 中 0 个残留几何 @property（发现 ${stale}）`);

if (failed) {
  console.error(`\n[test-dialog-frame-static] 失败 ${failed} 项`);
  process.exit(1);
}
console.log("\n[test-dialog-frame-static] PASS：TS 零静态样式 + 两骨架烘值 + 每扇窗壳实例几何 + 0 dangling");
