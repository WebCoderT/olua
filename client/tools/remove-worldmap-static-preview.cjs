#!/usr/bin/env node
/**
 * 移除 WorldMapDialog.prefab 左上角的 6 行静态预览样例（#2159，用户要求）。
 *
 * 背景：这 6 行（比奇省/沃玛森林/毒蛇山谷/盟重省/石墓阵/沙巴克）由
 * gen-static-previews.cjs 烘入，仅编辑器可见、运行时 hideStaticPreview 自动隐藏。
 * 用户在编辑器里手删整份 prefab 回写、连带冲断 WorldMapBody.nodeTemplate 导致
 * `not injected` fail-fast。本脚本从数据结构层面精确删子树，幂等、0 悬空 0 洞。
 *
 * 做法：
 *   1. 按节点名 world_map_static 递归收集整棵子树（节点 + 组件 + PrefabInfo/
 *      CompPrefabInfo + 嵌套实例 instance/overrides）置 null；
 *   2. 从父节点 _children 摘掉该节点；
 *   3. 根 PrefabInfo.nestedPrefabInstanceRoots 删掉指向被删子树的 6 条；
 *   4. compact 压紧数组、重映射所有 __id__（_children / @property /
 *      nestedPrefabInstanceRoots / mountedChildren / propertyOverrides 一起重写）。
 *
 * 不动 world_map_node_tpl（#2157 图节点模板）及 WorldMapBody.nodeTemplate 引用。
 *
 * 用法：node client/tools/remove-worldmap-static-preview.cjs [--write]
 */
"use strict";

const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const FILE = path.join(ROOT, "assets/ui/features/map-preview/WorldMapDialog.prefab");
const TARGET = "world_map_static";
const write = process.argv.includes("--write");

/** 递归收集一棵子树的所有对象槽位（含嵌套实例的 PrefabInfo/instance/overrides） */
function collectSubtree(objs, nodeId, set) {
  if (nodeId == null || !objs[nodeId] || set.has(nodeId)) return;
  set.add(nodeId);
  const node = objs[nodeId];
  for (const c of node._components ?? []) {
    const comp = objs[c.__id__];
    if (!comp) continue;
    set.add(c.__id__);
    if (comp.__prefab) set.add(comp.__prefab.__id__);
  }
  for (const ch of node._children ?? []) collectSubtree(objs, ch.__id__, set);
  // 嵌套实例占位节点：_prefab -> PrefabInfo -> instance + targetOverrides
  // instance 指向 cc.PrefabInstance，其 propertyOverrides[] 每项再挂 cc.TargetInfo —— 样例文字就在这里。
  if (node._prefab) {
    const info = objs[node._prefab.__id__];
    if (info) {
      set.add(node._prefab.__id__);
      if (info.instance) {
        set.add(info.instance.__id__);
        const inst = objs[info.instance.__id__];
        for (const ov of inst?.propertyOverrides ?? []) {
          set.add(ov.__id__);
          const override = objs[ov.__id__];
          if (override?.targetInfo) set.add(override.targetInfo.__id__);
        }
      }
      for (const ov of info.targetOverrides ?? []) set.add(ov.__id__);
    }
  }
  // mountedChildren（appendPrefabInstance 的样例挂载点）
  if (node.__prefab) {
    const cinfo = objs[node.__prefab.__id__];
    if (cinfo) {
      set.add(node.__prefab.__id__);
      for (const m of cinfo.mountedChildren ?? []) collectSubtree(objs, m.__id__, set);
    }
  }
}

/** compact：压紧 null 洞、重映射所有 __id__ */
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
    if (Array.isArray(v)) { v.forEach(remap); return; }
    if (typeof v.__id__ === "number" && map.has(v.__id__)) v.__id__ = map.get(v.__id__);
    for (const k of Object.keys(v)) if (k !== "__id__") remap(v[k]);
  };
  kept.forEach(remap);
  return { kept, dropped: objs.length - kept.length };
}

function main() {
  const objs = JSON.parse(fs.readFileSync(FILE, "utf8"));
  const targetIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === TARGET);
  if (targetIdx < 0) {
    console.log("world_map_static 不在位，已移除（幂等）。");
    return;
  }

  // 1. 收集整棵子树
  const doomed = new Set();
  collectSubtree(objs, targetIdx, doomed);

  // 2. 从父 _children 摘掉目标节点
  let detached = 0;
  for (const o of objs) {
    if (!o || !Array.isArray(o._children)) continue;
    const before = o._children.length;
    o._children = o._children.filter((r) => r.__id__ !== targetIdx);
    detached += before - o._children.length;
  }
  if (detached !== 1) throw new Error(`预期从 1 处父节点摘除，实际 ${detached}`);

  // 3. 根 PrefabInfo.nestedPrefabInstanceRoots 删掉指向被删子树的条目
  const rootInfo = objs.find((o) => o && o.__type__ === "cc.PrefabInfo" && Array.isArray(o.nestedPrefabInstanceRoots));
  let rootsRemoved = 0;
  if (rootInfo) {
    const before = rootInfo.nestedPrefabInstanceRoots.length;
    rootInfo.nestedPrefabInstanceRoots = rootInfo.nestedPrefabInstanceRoots.filter((r) => !doomed.has(r.__id__));
    rootsRemoved = before - rootInfo.nestedPrefabInstanceRoots.length;
  }

  // 4. 置 null + compact
  for (const id of doomed) objs[id] = null;
  const { kept, dropped } = compact(objs);

  // 反证：所有 __id__ 指向有效对象；nodeTemplate 仍绑定完整模板
  const bad = [];
  const check = (v, p) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) { v.forEach((x, i) => check(x, `${p}[${i}]`)); return; }
    if (typeof v.__id__ === "number" && !kept[v.__id__]) bad.push(`${p}.__id__ -> ${v.__id__}`);
    for (const k of Object.keys(v)) if (k !== "__id__") check(v[k], `${p}.${k}`);
  };
  kept.forEach((o, i) => check(o, `#${i}`));
  if (bad.length) throw new Error(`压紧后仍有 ${bad.length} 个悬空引用：${bad.slice(0, 5)}`);

  const body = kept.find((o) => o && o.mapArea && o.hereBar && o.hereLabelNode);
  const tpl = body?.nodeTemplate && kept[body.nodeTemplate.__id__];
  const tplKids = (tpl?._children ?? []).map((r) => kept[r.__id__]?._name);
  const needKids = ["wm_glow", "wm_dot_city_out", "wm_dot_city", "wm_dot_field", "wm_dot_high", "wm_dot_locked", "wm_name_city", "wm_name_field", "wm_name_locked", "wm_lv"];
  if (!tpl || !needKids.every((n) => tplKids.includes(n))) throw new Error("nodeTemplate 模板被误伤，中止");

  console.log(`子树对象 ${doomed.size} 个，摘除父引用 1，nested roots 清理 ${rootsRemoved} 条`);
  console.log(`压紧：${objs.length} -> ${kept.length}（删除 ${dropped} 个对象）`);
  console.log(`nodeTemplate 完好：${tpl._name}（${tplKids.length} 子件）`);

  if (kept.some((o) => o && o.__type__ === "cc.Node" && o._name === TARGET)) {
    throw new Error("目标节点仍在，移除未完成");
  }
  // 反证到此：目标节点消失 + 全数组 0 悬空（上面 check）+ nodeTemplate 完好（上面）。
  // 不用文案匹配：here 条的「你在这里 · 比奇省」与 #2157 模板的 wm_name_field「沃玛森林」是合法样例。
  if (!write) { console.log("（仅报告，加 --write 落盘）"); return; }
  fs.writeFileSync(FILE, JSON.stringify(kept, null, 2));
  console.log("已落盘：" + FILE);
}

main();
