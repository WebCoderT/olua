#!/usr/bin/env node
/**
 * 一次性脚本（#2207）：在 RoleInfoDialog.prefab 的 role_attributes 容器里，
 * 从 critRate 行克隆出「暴击伤害 / 破甲 / 生命回复」三行，放在 critRate 下方。
 *
 * 节点在 prefab 里做好 —— TS 侧只按节点名读节点填文字，不在运行时建 UI。
 *
 * critRate 行的真实闭包是连续对象 874..921（48 个）。遍历时跳过
 * _parent / root / asset / prefabRootNode 这些反向或全局引用，
 * 否则会被 cc.Prefab[0] 把整棵树卷进来。
 *
 * 用法：node patch-role-attr-rows.cjs [--dry-run]
 * 幂等：已有同名行节点就跳过；行间距 22。
 */
"use strict";
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "..", "assets", "ui", "prefabs", "dialogs", "RoleInfoDialog.prefab");
const TEMPLATE = 874;
const CLOSE_FROM = 874;
const CLOSE_TO = 921;
const ROW_GAP = 22;
const ROWS = [
  { name: "critDamage", label: "暴击伤害" },
  { name: "defIgnore", label: "破甲" },
  { name: "hpRecover", label: "每秒回血" },
];

function main() {
  const dryRun = process.argv.includes("--dry-run");
  const j = JSON.parse(fs.readFileSync(FILE, "utf8"));

  const container = j.find((o) => o && o.__type__ === "cc.Node" && o._name === "role_attributes");
  if (!container) throw new Error("找不到 role_attributes 容器");
  const containerIdx = j.indexOf(container);
  const rootNestedRootsInfo = j.find((o) => o && o.__type__ === "cc.PrefabInfo" && o.nestedPrefabInstanceRoots);
  if (!rootNestedRootsInfo) throw new Error("找不到根 PrefabInfo.nestedPrefabInstanceRoots");
  const rootNestedRoots = rootNestedRootsInfo.nestedPrefabInstanceRoots;
  const templateIdx = container._children.findIndex((c) => j[c.__id__] && j[c.__id__]._name === "critRate");
  if (templateIdx < 0) throw new Error("找不到模板行 critRate");
  const existingNames = new Set(container._children.map((c) => j[c.__id__] && j[c.__id__]._name));
  const toAdd = ROWS.filter((r) => !existingNames.has(r.name));
  console.log(`待补行：${toAdd.map((r) => r.name + "(" + r.label + ")").join(", ") || "无（已齐全）"}`);
  if (!toAdd.length) { console.log("幂等：三行已存在，无需改动。"); return; }
  if (dryRun) { console.log("DRY-RUN 完成，未写文件。"); return; }

  const templateY = j[container._children[templateIdx].__id__]._lpos.y;
  let insertAt = templateIdx + 1;

  toAdd.forEach((spec, k) => {
    // 每行独立深拷贝模板闭包，并单独重映射（不共用 map，避免串味）
    const old = [];
    for (let i = CLOSE_FROM; i <= CLOSE_TO; i++) old.push(structuredClone(j[i]));
    const map = new Map();
    const base = j.length;
    const clones = old.map((o, idx) => { map.set(CLOSE_FROM + idx, base + idx); return o; });
    const remap = (o) => {
      if (!o || typeof o !== "object") return;
      if (Array.isArray(o)) { o.forEach(remap); return; }
      if (typeof o.__id__ === "number" && map.has(o.__id__)) o.__id__ = map.get(o.__id__);
      for (const key of Object.keys(o)) remap(o[key]);
    };
    clones.forEach(remap);

    // 行节点改名 + 位置（放在 critRate 下方，依次下移）
    const rowNode = clones[0]; // 874
    rowNode._name = spec.name;
    rowNode._lpos.y = templateY - ROW_GAP * (k + 1);
    // _parent 在重映射时跳过，这里显式指向容器
    rowNode._parent = { __id__: containerIdx };

    // 文案 override：模板里 value="暴击率" 的那一条（仅在本份 clones 内找）
    const labelOverride = clones.find((o) => o && o.__type__ === "CCPropertyOverrideInfo" && o.value === "暴击率");
    if (!labelOverride) throw new Error(`模板行里找不到文案 override（${spec.name}）`);
    labelOverride.value = spec.label;

    // 行级 PrefabInfo（instance=null）的 root 指向本份新行节点
    const rowPrefabInfo = clones.find((o) => o && o.__type__ === "cc.PrefabInfo" && !o.instance);
    if (rowPrefabInfo) rowPrefabInfo.root = { __id__: map.get(TEMPLATE) };

    j.push(...clones);
    container._children.splice(insertAt + k, 0, { __id__: map.get(TEMPLATE) });
    // 两个子节点是嵌套 prefab 实例，必须登记到根 PrefabInfo 的 nestedPrefabInstanceRoots，
    // 否则 Cocos 编辑器不认实例、显示源 prefab 默认的 "New Node" 且无文字（#2209）
    const newChildIds = clones[0]._children.map(ref => ref.__id__);
    for (const childId of newChildIds) rootNestedRoots.push({ __id__: childId });
  });

  // 校验：所有 __id__ 在界内 + 三行都在容器里
  let bad = 0;
  const scan = (o) => {
    if (!o || typeof o !== "object") return;
    if (Array.isArray(o)) { o.forEach(scan); return; }
    if (typeof o.__id__ === "number" && (o.__id__ < 0 || o.__id__ >= j.length)) bad++;
    for (const key of Object.keys(o)) scan(o[key]);
  };
  j.forEach(scan);
  if (bad) throw new Error(`有 ${bad} 个越界 __id__，未写文件`);
  const names = container._children.map((c) => j[c.__id__]._name);
  for (const r of ROWS) if (!names.includes(r.name)) throw new Error(`行 ${r.name} 未插入`);

  fs.writeFileSync(FILE, JSON.stringify(j, null, 2), "utf8");
  console.log(`完成：补 ${toAdd.length} 行（${toAdd.map((r) => r.name).join(", ")}），容器 children=${names.length}，数组 ${j.length}，无越界引用`);
}

main();
