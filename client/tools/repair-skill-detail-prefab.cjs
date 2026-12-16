#!/usr/bin/env node
/**
 * 修 SkillDetailDialog.prefab 的悬空嵌套实例根（编辑器预览报
 * `Cannot read properties of null (reading '__type__')`）。
 *
 * 症状：根 PrefabInfo 的 nestedPrefabInstanceRoots 有 5 条指向 null 对象，
 * Cocos 反序列化逐条读 `__type__` 时炸；同时数组里有 34 个无引用的 null 洞。
 * 全仓仅此一份 prefab 中招（2026-12-17 扫描）。
 *
 * 做法（幂等）：
 *   1. 删除 nestedPrefabInstanceRoots 里指向 null 的条目；
 *   2. compact 压紧数组、重映射所有 __id__（父 _children / @property /
 *      nestedPrefabInstanceRoots / mountedChildren 全是 __id__，一起重写）。
 *
 * 用法：
 *   node client/tools/repair-skill-detail-prefab.cjs          # 只报告
 *   node client/tools/repair-skill-detail-prefab.cjs --write  # 落盘
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const FILE = path.join(ROOT, "assets/ui/prefabs/dialogs/SkillDetailDialog.prefab");
const write = process.argv.includes("--write");

function compact(objs) {
  const map = new Map();
  const kept = [];
  objs.forEach((o, i) => {
    if (o === null || o === undefined) return;
    map.set(i, kept.length);
    kept.push(o);
  });
  const remap = (v) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      v.forEach(remap);
      return;
    }
    if (typeof v.__id__ === "number" && map.has(v.__id__)) v.__id__ = map.get(v.__id__);
    for (const k of Object.keys(v)) if (k !== "__id__") remap(v[k]);
  };
  kept.forEach(remap);
  return { kept, dropped: objs.length - kept.length, map };
}

function main() {
  const raw = fs.readFileSync(FILE, "utf8");
  const objs = JSON.parse(raw);
  const rootInfoIdx = objs.findIndex((o) => o && o.__type__ === "cc.PrefabInfo" && o.root && o.root.__id__ !== undefined && Array.isArray(o.nestedPrefabInstanceRoots));
  if (rootInfoIdx < 0) throw new Error("找不到带 nestedPrefabInstanceRoots 的根 PrefabInfo");
  const roots = objs[rootInfoIdx].nestedPrefabInstanceRoots;
  const dangling = roots.map((r, i) => ({ i, id: r && r.__id__ })).filter((x) => x.id == null || !objs[x.id]);

  const nullHoles = objs.filter((o) => o === null || o === undefined).length;
  console.log(`悬空 roots：${dangling.length}（idx ${dangling.map((x) => x.id).join(",")}）`);
  console.log(`null 洞：${nullHoles}`);

  if (dangling.length === 0 && nullHoles === 0) {
    console.log("已修复，无需改动。");
    return;
  }

  // 删悬空 roots（倒序删，索引不错位）
  for (const x of dangling.slice().sort((a, b) => b.i - a.i)) roots.splice(x.i, 1);

  const { kept, dropped } = compact(objs);
  console.log(`压紧：${objs.length} -> ${kept.length}（删除 ${dropped} 个对象）`);

  // 反证：压紧后所有 __id__ 都指向有效对象
  const bad = [];
  const check = (v, p) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      v.forEach((x, i) => check(x, `${p}[${i}]`));
      return;
    }
    if (typeof v.__id__ === "number" && !kept[v.__id__]) bad.push(`${p}.__id__ -> ${v.__id__}`);
    for (const k of Object.keys(v)) if (k !== "__id__") check(v[k], `${p}.${k}`);
  };
  kept.forEach((o, i) => check(o, `#${i}`));
  if (bad.length) throw new Error(`压紧后仍有 ${bad.length} 个悬空引用：${bad.slice(0, 5)}`);

  if (!write) {
    console.log("（仅报告，加 --write 落盘）");
    return;
  }
  // 保持 Cocos 编辑器原有的 pretty-print 格式（守点正则依赖 `"_name": "..."` 的空格）
  fs.writeFileSync(FILE, JSON.stringify(kept, null, 2));
  console.log("已落盘：" + FILE);
}

main();
