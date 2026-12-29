#!/usr/bin/env node
/**
 * 以「称号升级弹窗」为唯一样式源，把军衔 / 战魂升级弹窗的三栏视觉对齐（原位补丁）
 *
 * 背景：三个弹窗的结构都由 gen-growth-upgrade-prefabs.cjs 烘出，但称号后来在编辑器里
 * 手调过中栏宽度、左列表宽度、右侧属性文字和卡片样式；另两窗还是生成器基线，于是打开时
 * 一眼就能看出「中间宽度不一致 / 右侧属性文字效果不一致 / 左侧列表效果不一致」。
 * 本脚本只把称号上的**几何与文字样式**抄到另外两窗，保留各自业务文案、军衔徽记 / 战魂立绘、
 * 动画尺寸、示例卡数据和玩家手调过的称号 prefab（title 只读不写）。
 *
 * 用法：node client/tools/patch-growth-dialog-align.cjs [--only rank|soul]
 * 幂等：反复跑结果一致；不跑生成器，不重烘结构。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const PREFABS = {
  title: "assets/ui/features/growth-title/TitleUpgradeDialog.prefab",
  rank: "assets/ui/features/growth-rank/RankUpgradeDialog.prefab",
  soul: "assets/ui/features/growth-soul/WarSoulDialog.prefab",
};
const read = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
const write = (rel, doc) => fs.writeFileSync(path.join(ROOT, rel), JSON.stringify(doc, null, 2) + "\n", "utf8");
const rid = (x) => (x && typeof x === "object" ? x.__id__ : undefined);
const clone = (v) => JSON.parse(JSON.stringify(v));

/** 有效节点名：编辑器保存后嵌套实例的名字只在 `_name` override 里 */
function effName(doc, node) {
  if (!node) return "";
  if (node._name) return node._name;
  const info = node._prefab ? doc[rid(node._prefab)] : null;
  const inst = info && info.instance ? doc[rid(info.instance)] : null;
  for (const r of (inst && inst.propertyOverrides) || []) {
    const ov = doc[rid(r)];
    if (ov && ov.propertyPath.join(".") === "_name" && typeof ov.value === "string") return ov.value;
  }
  return "";
}
function findNode(doc, name, parentName) {
  const nodes = doc.filter((o) => o && o.__type__ === "cc.Node");
  return nodes.find((n) => effName(doc, n) === name && (!parentName || effName(doc, doc[rid(n._parent)]) === parentName));
}
function childNamed(doc, node, name) {
  return ((node && node._children) || []).map((r) => doc[rid(r)]).find((n) => effName(doc, n) === name);
}
function compOf(doc, node, type) {
  return ((node && node._components) || []).map((r) => doc[rid(r)]).find((c) => c && c.__type__ === type);
}
function instOf(doc, node) {
  const info = node && node._prefab ? doc[rid(node._prefab)] : null;
  return info && info.instance ? doc[rid(info.instance)] : null;
}
function overridesOf(doc, node) {
  const inst = instOf(doc, node);
  return ((inst && inst.propertyOverrides) || []).map((r) => {
    const ov = doc[rid(r)];
    const ti = ov && ov.targetInfo ? doc[rid(ov.targetInfo)] : null;
    return ov && { ov, ti, localID: (ti && ti.localID) || [], path: ov.propertyPath.join(".") };
  }).filter(Boolean);
}
const keyOf = (localID, p) => JSON.stringify(localID) + "|" + p;
function setOverride(doc, node, localID, p, value) {
  const inst = instOf(doc, node);
  if (!inst) throw new Error(`节点「${effName(doc, node)}」不是 prefab 实例，不能写 override`);
  const key = keyOf(localID, p);
  for (const e of overridesOf(doc, node)) {
    if (keyOf(e.localID, e.path) === key) {
      e.ov.value = clone(value);
      return;
    }
  }
  const ti = doc.push({ __type__: "cc.TargetInfo", localID: clone(localID) }) - 1;
  const oi = doc.push({ __type__: "CCPropertyOverrideInfo", targetInfo: { __id__: ti }, propertyPath: p.split("."), value: clone(value) }) - 1;
  inst.propertyOverrides.push({ __id__: oi });
}
function removeOverride(doc, node, localID, p) {
  const inst = instOf(doc, node);
  if (!inst) return;
  const key = keyOf(localID, p);
  inst.propertyOverrides = (inst.propertyOverrides || []).filter((r) => {
    const ov = doc[rid(r)];
    const ti = ov && ov.targetInfo ? doc[rid(ov.targetInfo)] : null;
    return !ov || keyOf((ti && ti.localID) || [], ov.propertyPath.join(".")) !== key;
  });
}
function copyOverride(doc, target, refDoc, ref, p) {
  const e = overridesOf(refDoc, ref).find((x) => x.path === p);
  if (!e) throw new Error(`样式源「${effName(refDoc, ref)}」缺少 ${p}`);
  setOverride(doc, target, e.localID, p, e.ov.value);
}
/** 抄文字实例的样式；excludes 里的字段保留目标自己的业务值 */
function copyTextStyle(doc, target, refDoc, ref, excludes = []) {
  const skip = new Set(["_name", "_string", ...excludes]);
  const refEntries = overridesOf(refDoc, ref).filter((e) => !skip.has(e.path));
  const refKeys = new Set(refEntries.map((e) => keyOf(e.localID, e.path)));
  for (const e of refEntries) setOverride(doc, target, e.localID, e.path, e.ov.value);
  for (const e of overridesOf(doc, target)) {
    if (!skip.has(e.path) && !refKeys.has(keyOf(e.localID, e.path))) removeOverride(doc, target, e.localID, e.path);
  }
}
function copyRawGeom(doc, target, refDoc, ref, opt = {}) {
  if (opt.pos) target._lpos = clone(ref._lpos);
  const a = compOf(doc, target, "cc.UITransform");
  const b = compOf(refDoc, ref, "cc.UITransform");
  if (!a || !b) throw new Error(`几何目标缺少 UITransform：${effName(doc, target)} / ${effName(refDoc, ref)}`);
  if (opt.size) a._contentSize = clone(b._contentSize);
  if (opt.anchor) a._anchorPoint = clone(b._anchorPoint);
}
const need = (doc, name, parent) => {
  const n = findNode(doc, name, parent);
  if (!n) throw new Error(`找不到节点「${parent ? parent + "/" : ""}${name}」`);
  return n;
};

/** 卡片示例数据字段不能抄：各弹窗的阶数名 / 状态文案不同 */
const CARD_DATA = new Set(["_name", "_lpos", "_active", "step", "label", "stateText", "activated", "selected"]);
function copyCardStyle(doc, target, refDoc, ref) {
  const refEntries = overridesOf(refDoc, ref).filter((e) => {
    if (CARD_DATA.has(e.path)) return false;
    return e.path !== "_string";
  });
  const refKeys = new Set(refEntries.map((e) => keyOf(e.localID, e.path)));
  for (const e of refEntries) setOverride(doc, target, e.localID, e.path, e.ov.value);
  for (const e of overridesOf(doc, target)) {
    const k = keyOf(e.localID, e.path);
    if (!refKeys.has(k) && !CARD_DATA.has(e.path) && e.path !== "_string") removeOverride(doc, target, e.localID, e.path);
  }
}

function align(kind, title) {
  const rel = PREFABS[kind];
  const doc = read(rel);
  const prefix = { rank: "rank", soul: "soul" }[kind];
  const changed = [];

  // 1) 中栏底板：称号手调后的 380×336 / (0,6)
  copyOverride(doc, need(doc, `${prefix}_center`), title, need(title, "title_center"), "_lpos");
  copyOverride(doc, need(doc, `${prefix}_center`), title, need(title, "title_center"), "_contentSize");
  changed.push("中栏底板");

  // 2) 左列表：视口与内容容器都与称号同宽（卡片跟随内容容器）
  copyRawGeom(doc, need(doc, `${prefix}_list`), title, need(title, "title_list"), { pos: true, size: true });
  copyRawGeom(doc, need(doc, `${prefix}_list_content`), title, need(title, "title_list_content"), { pos: true, size: true, anchor: true });
  changed.push("左列表宽度");

  // 3) 右侧属性：标题 + 八行的位置、文字框与对齐（值右对齐、溢出 CLAMP）
  copyTextStyle(doc, need(doc, "attribute_title"), title, need(title, "attribute_title"), ["_string"]);
  const attrRef = need(title, "attribute_list");
  const attrTarget = need(doc, "attribute_list");
  copyRawGeom(doc, attrTarget, title, attrRef, { pos: true, size: true, anchor: true });
  for (let i = 0; i < 8; i += 1) {
    const refRow = need(title, `attr_row_${i}`);
    const row = need(doc, `attr_row_${i}`);
    copyRawGeom(doc, row, title, refRow, { pos: true, size: true });
    for (const sub of ["name", "value"]) {
      copyTextStyle(doc, childNamed(doc, row, sub), title, childNamed(title, refRow, sub), ["_string"]);
    }
  }
  changed.push("右侧属性文字");

  // 4) 信息三行：字号 / 颜色 / 换行等效果与称号一致；位置与文本框随各自文案和展示物
  //    （军衔有徽记、战魂有 224 高立绘，整组纵向节奏不同，不能硬抄坐标）。
  for (const name of ["info_name", "info_desc", "info_current"]) {
    copyTextStyle(doc, need(doc, name), title, need(title, name), ["_string", "_lpos", "_contentSize", "_actualFontSize"]);
  }

  // 5) 右栏底部：分隔线 / 消耗 / 余额两行也按称号手调后的位置与文字框
  copyOverride(doc, need(doc, `${prefix}_cost_divider`), title, need(title, "title_cost_divider"), "_lpos");
  copyOverride(doc, need(doc, `${prefix}_cost_divider`), title, need(title, "title_cost_divider"), "_contentSize");
  for (const [targetName, refName] of [[`${prefix}_cost`, "title_cost"], [`${prefix}_balance`, "title_balance"]]) {
    copyRawGeom(doc, need(doc, targetName), title, need(title, refName), { pos: true, size: true });
    const refRow = need(title, refName);
    const row = need(doc, targetName);
    const refLabel = childNamed(title, refRow, `${refName}_label`);
    const refValue = childNamed(title, refRow, `${refName}_value`);
    copyTextStyle(doc, childNamed(doc, row, `${targetName}_label`), title, refLabel, ["_string", "_lpos"]);
    copyTextStyle(doc, childNamed(doc, row, `${targetName}_value`), title, refValue, ["_string", "_lpos"]);
  }
  changed.push("消耗/余额行");

  // 6) 左列表卡片：以称号样例卡的编辑器样式（名称框 / 金色名 / 状态位置 / 底板）为准；
  //    三张卡各自的阶数、文案、激活态保留原样。
  const refCard = need(title, "card_sample");
  for (const name of ["card_sample", "card_preview_1", "card_preview_2"]) {
    const card = findNode(doc, name);
    if (!card) continue;
    copyCardStyle(doc, card, title, refCard);
  }
  changed.push("卡片样式");

  write(rel, doc);
  console.log(`${kind}: 已按称号对齐 → ${rel}（${changed.join(" / ")}）`);
}

const onlyIdx = process.argv.indexOf("--only");
const only = onlyIdx >= 0 ? process.argv[onlyIdx + 1] : null;
if (only && !["rank", "soul"].includes(only)) throw new Error("--only 只接受 rank|soul（title 是只读样式源）");
const title = read(PREFABS.title);
for (const kind of ["rank", "soul"]) {
  if (!only || only === kind) align(kind, title);
}
