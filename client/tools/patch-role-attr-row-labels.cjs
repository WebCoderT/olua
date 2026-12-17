#!/usr/bin/env node
/**
 * 一次性修复（#2209）：#2208 克隆的三行节点没登记到根 PrefabInfo 的
 * nestedPrefabInstanceRoots —— Cocos 编辑器不认这些嵌套实例，显示源 prefab 默认的
 * "New Node" 且无文字。把 6 个子节点补登记即可。
 * 幂等：已登记的跳过。
 */
"use strict";
const fs = require("fs");
const path = require("path");
const FILE = path.join(__dirname, "..", "assets", "ui", "prefabs", "dialogs", "RoleInfoDialog.prefab");
const ROWS = ["critDamage", "defIgnore", "hpRecover"];
const j = JSON.parse(fs.readFileSync(FILE, "utf8"));
const c = j.find((o) => o && o.__type__ === "cc.Node" && o._name === "role_attributes");
const roots = j.find((o) => o && o.__type__ === "cc.PrefabInfo" && o.nestedPrefabInstanceRoots);
if (!c || !roots) throw new Error("找不到容器或根 PrefabInfo");
const registered = new Set(roots.nestedPrefabInstanceRoots.map((r) => r.__id__));
const missing = [];
for (const name of ROWS) {
  const ref = c._children.find((x) => j[x.__id__] && j[x.__id__]._name === name);
  if (!ref) continue;
  for (const child of j[ref.__id__]._children) {
    if (!registered.has(child.__id__)) missing.push(child.__id__);
  }
}
console.log(`需登记 ${missing.length} 个嵌套实例根节点: ${missing.join(", ")}`);
if (!missing.length) { console.log("幂等：已全部登记。"); process.exit(0); }
for (const idx of missing) roots.nestedPrefabInstanceRoots.push({ __id__: idx });
fs.writeFileSync(FILE, JSON.stringify(j, null, 2), "utf8");
console.log(`完成：登记后共 ${roots.nestedPrefabInstanceRoots.length} 个嵌套实例根节点`);
