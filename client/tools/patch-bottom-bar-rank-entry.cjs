#!/usr/bin/env node
/**
 * 底栏成长入口行追加「军阶」按钮
 *
 * 口径（用户硬规则）：静态件只在 prefab。本脚本是对 `BottomBar.prefab` 的**最小补丁** ——
 * 深拷贝现成的第六颗入口实例（`GrowthEntryButton.prefab` 的 noble 实例），只改位置 /
 * 文案 / 图标 / 名字，不重烘整窗、不动六颗主按钮 / 经验条 / 血蓝球。TS 侧不写任何 UI 定义。
 *
 * 六颗入口按 76 间距居中：x = -190,-114,-38,38,114,190
 * （顺序 title / soul / rank / rebirth / fashion / noble）；容器宽 374 → 450。
 *
 * 幂等：已存在 growth_entry_rank 时直接退出。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const FILE = path.join(ROOT, "assets/ui/features/hud/BottomBar.prefab");
const RANK_ICON_UUID = "e293704f-eb93-4926-97ae-49a7bd6e8292@f9941"; // growth-rank.png spriteFrame
const INST_FILE_ID = "RnkEntryRank0000000001"; // 本实例唯一 fileId
const POS = [-190, -114, -38, 38, 114, 190];

const objs = JSON.parse(fs.readFileSync(FILE, "utf8"));

const nameOf = (n) => {
  if (!n || n.__type__ !== "cc.Node") return null;
  const pi = n._prefab && objs[n._prefab.__id__];
  const inst = pi && pi.instance && objs[pi.instance.__id__];
  const ov = inst && (inst.propertyOverrides || []).map((r) => objs[r.__id__]).find((p) => p && p.propertyPath.join(".") === "_name");
  if (!ov) return typeof n._name === "string" ? n._name : null;
  return ov.value;
};
const entryIndex = (name) => objs.findIndex((o) => nameOf(o) === name);

if (entryIndex("growth_entry_rank") >= 0) {
  console.log("[bottom-bar] growth_entry_rank 已存在，跳过");
  process.exit(0);
}
const nobleIdx = entryIndex("growth_entry_noble");
if (nobleIdx < 0) throw new Error("[bottom-bar] 找不到 growth_entry_noble 样例");

const growth = objs.find((o) => o && o.__type__ === "cc.Node" && o._name === "GrowthEntries");
if (!growth) throw new Error("[bottom-bar] 找不到 GrowthEntries 容器");
const view = objs.find((o) => o && "growthEntries" in o);
if (!view) throw new Error("[bottom-bar] 找不到 BottomBarView 组件");
const rootInfo = objs.find((o) => o && o.__type__ === "cc.PrefabInfo" && o.nestedPrefabInstanceRoots);
if (!rootInfo) throw new Error("[bottom-bar] 找不到根 PrefabInfo");

// —— 收集 noble 实例整棵对象（node / PrefabInfo / PrefabInstance / override / targetInfo）——
const sampleNode = objs[nobleIdx];
const samplePi = objs[sampleNode._prefab.__id__];
const sampleInst = objs[samplePi.instance.__id__];
const ids = new Set([nobleIdx, sampleNode._prefab.__id__, samplePi.instance.__id__]);
for (const r of sampleInst.propertyOverrides || []) {
  ids.add(r.__id__);
  const ov = objs[r.__id__];
  if (ov.targetInfo) ids.add(ov.targetInfo.__id__);
}

// 深拷贝 + 分配新 id + 建立 old → new 映射
const idMap = new Map();
const clones = new Map();
for (const old of ids) {
  const clone = JSON.parse(JSON.stringify(objs[old]));
  const fresh = objs.length;
  objs.push(clone);
  idMap.set(old, fresh);
  clones.set(old, clone);
}
// 重写所有 __id__ 引用（仅改集合内的）
const rewrite = (v) => {
  if (Array.isArray(v)) return v.map(rewrite);
  if (v && typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v)) out[k] = k === "__id__" && idMap.has(v[k]) ? idMap.get(v[k]) : rewrite(v[k]);
    return out;
  }
  return v;
};
for (const old of ids) {
  const fresh = idMap.get(old);
  objs[fresh] = rewrite(objs[fresh]);
}

const nodeIdx = idMap.get(nobleIdx);
const newNode = objs[nodeIdx];
const newPi = objs[newNode._prefab.__id__];
const newInst = objs[newPi.instance.__id__];
newInst.fileId = INST_FILE_ID;

// 只改 override 的值：位置 / 文案 / 名字 / 图标（颜色沿用样例金色）
for (const r of newInst.propertyOverrides) {
  const ov = objs[r.__id__];
  const k = ov.propertyPath.join(".");
  if (k === "_lpos") ov.value.x = POS[2];
  else if (k === "_string") ov.value = "军阶";
  else if (k === "_name") ov.value = "growth_entry_rank";
  else if (k === "_spriteFrame") ov.value = { __uuid__: RANK_ICON_UUID, __expectedType__: "cc.SpriteFrame" };
}

// 登记：父 children / View 数组 / 根 nested roots —— 都插在第三位（战魂之后）
const growthIdx = objs.indexOf(growth);
newNode._parent = { __id__: growthIdx };
growth._children.splice(2, 0, { __id__: nodeIdx });
view.growthEntries.splice(2, 0, { __id__: nodeIdx });
rootInfo.nestedPrefabInstanceRoots.unshift({ __id__: nodeIdx });

// 调整现有五颗的位置 + 容器宽度（保持 76 间距、六颗居中）
view.growthEntries.slice(0, 6).forEach((ref, i) => {
  const n = objs[ref.__id__];
  const pi = objs[n._prefab.__id__];
  const inst = objs[pi.instance.__id__];
  const posOv = (inst.propertyOverrides || []).map((r) => objs[r.__id__]).find((p) => p && p.propertyPath.join(".") === "_lpos");
  if (!posOv) throw new Error(`[bottom-bar] 入口 #${i} 缺 _lpos override`);
  posOv.value.x = POS[i];
});
const ui = (growth._components || []).map((r) => objs[r.__id__]).find((c) => c && c.__type__ === "cc.UITransform");
if (ui && ui._contentSize) ui._contentSize.width = 450;

fs.writeFileSync(FILE, JSON.stringify(objs, null, 2) + "\n");
console.log(`[bottom-bar] 已追加 growth_entry_rank（node=${nodeIdx}），六颗位置 ${POS.join("/")}，容器宽 450`);
