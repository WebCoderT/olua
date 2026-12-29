#!/usr/bin/env node
/**
 * #2347：怪物头顶信息直接烘进 Monster.prefab 根节点，由 MonsterBodyView 写数据；
 * 血条改成普通 FILLED Sprite（fillRange），不再有独立 MonsterHeadView / 24 段血条 / headSlot。
 *
 * 守四点：
 * A. Monster.prefab 内嵌 MonsterBodyView，头顶 6 字段指向有效节点，血条是 FILLED Sprite；
 * B. 代码不再引用 MonsterHeadView / headSlot，头顶走 view.applyHead / placeHead / setHeadName；
 * C. MonsterHeadView 组件文件已删除；
 * D. 动画节点尺寸跟随 selectSize、后台 Y 直接等于节点 Y（无半身高补偿）。
 *
 * 用法：node client/tools/test-monster-head-merged.cjs
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

// ---- A. prefab 结构 ----
const prefab = JSON.parse(read("assets/ui/features/map-world/Monster.prefab"));
const nodeById = (id) => (id != null && prefab[id] && prefab[id].__type__ === "cc.Node" ? prefab[id] : null);
const view = prefab.find((o) => o && o.__type__ === "a3c9bwWApVPRYSGxWBRxMTj");
check("Monster.prefab 有 MonsterBodyView", !!view);
for (const field of ["animationNode", "hpFillNode", "hpTextNode", "nameAggressiveNode", "namePassiveNode"]) {
  check(`MonsterBodyView.${field} 指向有效节点`, !!(view && nodeById(view[field] && view[field].__id__)));
}
check("MonsterBodyView 无 headSlot 字段", !!view && !Object.prototype.hasOwnProperty.call(view, "headSlot"));
// 血条 = FILLED Sprite
const hpFill = view && nodeById(view.hpFillNode && view.hpFillNode.__id__);
const hpSprite = hpFill && prefab[hpFill._components.map((c) => c.__id__).find((id) => prefab[id] && prefab[id].__type__ === "cc.Sprite")];
check("血条是普通 FILLED Sprite（type=3/fillType=1）", !!hpSprite && hpSprite._type === 3 && hpSprite._fillType === 1);
check("血条节点无 24 段子节点", !!hpFill && hpFill._children.length === 0);
check("Monster.prefab 无 bar_segment 段节点", !prefab.some((o) => o && o.__type__ === "cc.Node" && /^bar_segment_/.test(o._name || "")));
check("Monster.prefab 无 MonsterHpBar 组件", !prefab.some((o) => o && o.__type__ === "e8a4cH2K5NNV44Kbxs9nHol"));
check("Monster.prefab 无 MonsterHeadView 组件", !prefab.some((o) => o && o.__type__ === "bd31eikXXJMtqkPHjx/i2pC"));
// 0 悬空引用
const dangling = [];
prefab.forEach((o, i) => {
  if (!o) return;
  const walk = (v) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(walk);
    if (typeof v.__id__ === "number" && (v.__id__ < 0 || v.__id__ >= prefab.length || !prefab[v.__id__])) dangling.push(`${i}->${v.__id__}`);
    for (const k of Object.keys(v)) if (k !== "__id__") walk(v[k]);
  };
  walk(o);
});
check("Monster.prefab 无悬空引用", dangling.length === 0, dangling.slice(0, 5).join(","));

// ---- B. 代码接线 ----
const manager = read("assets/ui/core/MonsterManager.ts");
const body = read("assets/ui/features/map-world/MonsterBodyView.ts");
check("MonsterManager 无 MonsterHeadView 引用", !/MonsterHeadView/.test(manager));
check("MonsterManager 无 headSlot 引用", !/headSlot/.test(manager));
check("头顶走 view.applyHead / setHeadName（位置不计算）", /view\.applyHead\(/.test(manager) && /view\.setHeadName\(/.test(manager) && !/placeHead/.test(manager));
check("血条写 Sprite.fillRange", /fill\.fillRange =/.test(body));
check("动画节点 Y 不加半身高补偿", /animationNode\.setPosition\(new Vec3\(offset\.x, offset\.y, 0\)\)/.test(body));
check("动画节点尺寸不被运行时赋值（由 prefab 决定）", !/animationNode.*setContentSize/.test(body) && !/animationNode\?\.getComponent\(UITransform\)/.test(body));
check("选中尺寸按朝向赋给根节点（每向独立）", /rootTransform\?\.setContentSize\(new Size\(size\.width, size\.height\)\)/.test(body) && /selectSizes\[directionIndex\]/.test(body));

// ---- C. 组件文件已删 ----
check("MonsterHeadView.ts 已删除", !fs.existsSync(path.join(ROOT, "assets/ui/features/hud/MonsterHeadView.ts")));

if (failures === 0) {
  console.log("\nPASS：怪物头顶信息烘进 Monster.prefab，普通血条 + MonsterBodyView 接线 + 0 悬空引用。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
