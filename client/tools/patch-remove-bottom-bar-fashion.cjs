/**
 * 一次性脚本：从 BottomBar.prefab 移除「时装」成长入口（用户要求底栏不再有时装入口）。
 *
 * fashion 入口是 GrowthEntries 下第 5 颗嵌套 prefab 实例，独占对象 383..396：
 * node + PrefabInfo + PrefabInstance + 6× override/targetInfo。删除时：
 * 1) 清 3 处外部引用（GrowthEntries._children / BottomBarView.growthEntries / 根 PrefabInfo.nestedPrefabInstanceRoots）
 * 2) 把 383..396 置 null，再压缩数组并重映射所有 __id__（避免悬空/错位）
 * 3) 校验：无越界引用、无 growth_entry_fashion / "时装" 文案残留、入口数 7→6
 */
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "..", "assets", "ui", "prefabs", "hud", "BottomBar.prefab");
const REMOVE_FROM = 383;
const REMOVE_TO = 396;

const j = JSON.parse(fs.readFileSync(FILE, "utf8"));

// 1. 删节点引用
const ge = j.find((o) => o && o.__type__ === "cc.Node" && o._name === "GrowthEntries");
if (!ge) throw new Error("找不到 GrowthEntries");
ge._children = ge._children.filter((c) => c.__id__ !== REMOVE_FROM);
// BottomBarView.growthEntries
const view = j.find((o) => o && Array.isArray(o.growthEntries));
if (view) view.growthEntries = view.growthEntries.filter((c) => c.__id__ !== REMOVE_FROM);
// 根 PrefabInfo.nestedPrefabInstanceRoots
for (const o of j) {
  if (o && Array.isArray(o.nestedPrefabInstanceRoots)) {
    o.nestedPrefabInstanceRoots = o.nestedPrefabInstanceRoots.filter((c) => c.__id__ !== REMOVE_FROM);
  }
}

// 2. 置 null + 压缩 + 重映射 __id__
for (let i = REMOVE_FROM; i <= REMOVE_TO; i++) j[i] = null;
const map = new Map();
let w = 0;
for (let r = 0; r < j.length; r++) {
  if (j[r] === null) continue;
  if (w !== r) { map.set(r, w); j[w] = j[r]; }
  w++;
}
j.length = w;
const remap = (o) => {
  if (!o || typeof o !== "object") return;
  if (Array.isArray(o)) { o.forEach(remap); return; }
  if (typeof o.__id__ === "number" && map.has(o.__id__)) o.__id__ = map.get(o.__id__);
  for (const k of Object.keys(o)) remap(o[k]);
};
j.forEach(remap);

// 3. 校验
let bad = 0;
const scan = (o) => {
  if (!o || typeof o !== "object") return;
  if (Array.isArray(o)) { o.forEach(scan); return; }
  if (typeof o.__id__ === "number" && (o.__id__ < 0 || o.__id__ >= j.length)) bad++;
  for (const k of Object.keys(o)) scan(o[k]);
};
j.forEach(scan);
const names = JSON.stringify(j);
if (bad) throw new Error(`压缩后有 ${bad} 个越界引用`);
if (names.includes("growth_entry_fashion") || names.includes('"时装"')) throw new Error("仍有 fashion 入口残留");
const ge2 = j.find((o) => o && o.__type__ === "cc.Node" && o._name === "GrowthEntries");
if (ge2._children.length !== 6) throw new Error(`入口数应为 6，实际 ${ge2._children.length}`);

fs.writeFileSync(FILE, JSON.stringify(j, null, 2), "utf8");
console.log(`已移除底栏时装入口：对象 ${REMOVE_TO - REMOVE_FROM + 1} 个，入口数 7→6，数组 ${j.length}，无越界引用`);
