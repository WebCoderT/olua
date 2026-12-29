#!/usr/bin/env node
/**
 * 底栏 GrowthEntries 追加第七颗「卡片」入口（静态件只在 prefab）
 *
 * 深拷贝现成的 noble 入口实例，只改位置 / 文案 / 图标 / 名字；不重烘整块 HUD。
 * 七颗按 76 间距居中：x = -228,-152,-76,0,76,152,228；容器宽 526。
 * 幂等：已有 growth_entry_cards 时直接退出。
 */
const fs = require("fs");
const path = require("path");

const FILE = path.resolve(__dirname, "../assets/ui/features/hud/BottomBar.prefab");
const CARD_ICON_UUID = "088ce7f2-2bc7-473f-a24f-68df5a0ab220@f9941";
const INST_FILE_ID = "CardEntryCard00000000001";
const POS = [-228, -152, -76, 0, 76, 152, 228];

const objs = JSON.parse(fs.readFileSync(FILE, "utf8"));
const nameOf = (n) => {
  if (!n || n.__type__ !== "cc.Node") return null;
  const pi = n._prefab && objs[n._prefab.__id__];
  const inst = pi && pi.instance && objs[pi.instance.__id__];
  const ov = inst && (inst.propertyOverrides || []).map((r) => objs[r.__id__]).find((p) => p && p.propertyPath.join(".") === "_name");
  return ov ? ov.value : (typeof n._name === "string" ? n._name : null);
};
const entryIndex = (name) => objs.findIndex((o) => nameOf(o) === name);
if (entryIndex("growth_entry_cards") >= 0) { console.log("[bottom-bar] growth_entry_cards 已存在，跳过"); process.exit(0); }

const sampleIdx = entryIndex("growth_entry_noble");
if (sampleIdx < 0) throw new Error("[bottom-bar] 找不到 growth_entry_noble 样例");
const growth = objs.find((o) => o && o.__type__ === "cc.Node" && o._name === "GrowthEntries");
const view = objs.find((o) => o && "growthEntries" in o);
const rootInfo = objs.find((o) => o && o.__type__ === "cc.PrefabInfo" && o.nestedPrefabInstanceRoots);
if (!growth || !view || !rootInfo) throw new Error("[bottom-bar] BottomBar.prefab 结构缺件");

const sampleNode = objs[sampleIdx];
const samplePi = objs[sampleNode._prefab.__id__];
const sampleInst = objs[samplePi.instance.__id__];
const ids = new Set([sampleIdx, sampleNode._prefab.__id__, samplePi.instance.__id__]);
for (const r of sampleInst.propertyOverrides || []) {
  ids.add(r.__id__);
  const ov = objs[r.__id__];
  if (ov.targetInfo) ids.add(ov.targetInfo.__id__);
}
const idMap = new Map();
for (const old of ids) {
  const clone = JSON.parse(JSON.stringify(objs[old]));
  const fresh = objs.length;
  objs.push(clone);
  idMap.set(old, fresh);
}
const rewrite = (v) => {
  if (Array.isArray(v)) return v.map(rewrite);
  if (v && typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v)) out[k] = k === "__id__" && idMap.has(v[k]) ? idMap.get(v[k]) : rewrite(v[k]);
    return out;
  }
  return v;
};
for (const old of ids) objs[idMap.get(old)] = rewrite(objs[idMap.get(old)]);

const nodeIdx = idMap.get(sampleIdx);
const newNode = objs[nodeIdx];
const newPi = objs[newNode._prefab.__id__];
const newInst = objs[newPi.instance.__id__];
newInst.fileId = INST_FILE_ID;
for (const r of newInst.propertyOverrides) {
  const ov = objs[r.__id__];
  const k = ov.propertyPath.join(".");
  if (k === "_lpos") ov.value.x = POS[6];
  else if (k === "_string") ov.value = "卡片";
  else if (k === "_name") ov.value = "growth_entry_cards";
  else if (k === "_spriteFrame") ov.value = { __uuid__: CARD_ICON_UUID, __expectedType__: "cc.SpriteFrame" };
}
newNode._parent = { __id__: objs.indexOf(growth) };
growth._children.push({ __id__: nodeIdx });
view.growthEntries.push({ __id__: nodeIdx });
rootInfo.nestedPrefabInstanceRoots.push({ __id__: nodeIdx });

view.growthEntries.slice(0, 7).forEach((ref, i) => {
  const n = objs[ref.__id__];
  const pi = objs[n._prefab.__id__];
  const inst = objs[pi.instance.__id__];
  const posOv = (inst.propertyOverrides || []).map((r) => objs[r.__id__]).find((p) => p && p.propertyPath.join(".") === "_lpos");
  if (!posOv) throw new Error(`[bottom-bar] 入口 #${i} 缺 _lpos override`);
  posOv.value.x = POS[i];
});
const ui = (growth._components || []).map((r) => objs[r.__id__]).find((c) => c && c.__type__ === "cc.UITransform");
if (ui && ui._contentSize) ui._contentSize.width = 526;

fs.writeFileSync(FILE, JSON.stringify(objs, null, 2) + "\n");
console.log(`[bottom-bar] 已追加 growth_entry_cards（node=${nodeIdx}），七颗位置 ${POS.join("/")}，容器宽 526`);
