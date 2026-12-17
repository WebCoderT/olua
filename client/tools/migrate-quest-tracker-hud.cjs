#!/usr/bin/env node
/**
 * QuestTracker.prefab 的 #2199 迁移（幂等）
 *
 * 1. 用户新加的 00028 / 00029 按钮改成语义名 `quest_tracker_static_row_N_teleport`；
 * 2. 每行在任务名前烘一枚 TextLabel 实例 `quest_tracker_static_row_N_kind`（示例字「主」）；
 * 3. 给 QuestTrackerView 补 `teleports` 三个静态槽位绑定。
 *
 * 只改 prefab JSON，不改运行时样式：TS 侧只写徽章文字 / 按钮显隐 / 绑事件。
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const file = path.join(__dirname, "..", "assets", "ui", "prefabs", "hud", "QuestTracker.prefab");
const arr = JSON.parse(fs.readFileSync(file, "utf8"));
let changed = false;

const byId = (id) => arr[id];
const nodeIdOfName = (name) => arr.findIndex((o) => o && o.__type__ === "cc.Node" && o._name === name);
const overrideWithName = (name) =>
  arr.findIndex(
    (o) => o && o.propertyPath && o.propertyPath[0] === "_name" && o.value === name,
  );

/** 找到一个嵌套 prefab 实例的完整对象块（占位节点 + PrefabInfo + PrefabInstance + overrides） */
function blockOf(overrideId) {
  const override = arr[overrideId];
  const instanceId = arr.findIndex(
    (o) => o && o.__type__ === "cc.PrefabInstance" && o.propertyOverrides.some((ref) => ref.__id__ === overrideId),
  );
  if (instanceId < 0) throw new Error(`找不到 ${overrideId} 所属的 PrefabInstance`);
  const infoId = arr.findIndex((o) => o && o.__type__ === "cc.PrefabInfo" && o.instance?.__id__ === instanceId);
  if (infoId < 0) throw new Error(`找不到 ${overrideId} 所属的 PrefabInfo`);
  const stubId = arr[infoId].root.__id__;
  const ids = [stubId, infoId, instanceId];
  for (const ref of arr[instanceId].propertyOverrides) {
    ids.push(ref.__id__);
    ids.push(arr[ref.__id__].targetInfo.__id__);
  }
  return { ids, instanceId };
}

/** 深拷贝并只重映射块内 __id__（对外的 root id 保持不动） */
function cloneBlock(ids, fileId) {
  const map = new Map();
  let next = arr.length;
  for (const id of ids) map.set(id, next++);
  const remap = (value) => {
    if (Array.isArray(value)) return value.map(remap);
    if (value && typeof value === "object") {
      const out = {};
      for (const [key, item] of Object.entries(value)) {
        if (key === "__id__" && typeof item === "number" && map.has(item)) out[key] = map.get(item);
        else out[key] = remap(item);
      }
      return out;
    }
    return value;
  };
  const clones = ids.map((id) => remap(JSON.parse(JSON.stringify(arr[id]))));
  const instance = clones.find((o) => o.__type__ === "cc.PrefabInstance");
  if (instance) instance.fileId = fileId;
  return { clones, stubId: map.get(ids[0]), map };
}

function setOverride(instance, propertyPath, value) {
  for (const ref of instance.propertyOverrides) {
    const override = arr[ref.__id__] || instance.__localOverrides?.get(ref.__id__);
    if (!override || !override.propertyPath) continue;
    if (override.propertyPath.join(".") === propertyPath.join(".")) {
      override.value = value;
      return true;
    }
  }
  return false;
}

// —— 1. 传送按钮改名 ——
for (const node of arr) {
  if (!node || node.__type__ !== "cc.Node") continue;
  if (node._name !== "00028" && node._name !== "00029") continue;
  const parent = byId(node._parent?.__id__);
  const row = parent && typeof parent._name === "string" && parent._name.startsWith("quest_tracker_static_row_")
    ? parent._name
    : "";
  if (!row) continue;
  const target = `${row}_teleport`;
  if (node._name !== target) {
    node._name = target;
    changed = true;
  }
}

// —— 2. 每行补任务类型徽章（克隆该行 name 的 TextLabel 嵌套实例）——
for (let i = 1; i <= 3; i++) {
  const rowName = `quest_tracker_static_row_${i}`;
  const rowId = nodeIdOfName(rowName);
  if (rowId < 0) throw new Error(`找不到 ${rowName}`);
  const badgeName = `${rowName}_kind`;
  if (overrideWithName(badgeName) >= 0) continue;

  const nameOverrideId = overrideWithName(`${rowName}_name`);
  if (nameOverrideId < 0) throw new Error(`找不到 ${rowName}_name 的文本实例`);
  const { ids, instanceId } = blockOf(nameOverrideId);
  const originalInstance = arr[instanceId];
  // 任务名右移 12px，给行首徽章让位（prefab 是唯一样式真相）
  if (!setOverride(originalInstance, ["_lpos"], { __type__: "cc.Vec3", x: -141, y: 0, z: 0 })) {
    throw new Error(`${rowName}_name 缺 _lpos override`);
  }

  const fileId = crypto.createHash("sha1").update(`olua:${badgeName}`).digest("base64").slice(0, 24);
  const { clones, stubId, map } = cloneBlock(ids, fileId);
  const cloneInstance = clones.find((o) => o.__type__ === "cc.PrefabInstance");

  const setClone = (propertyPath, value) => {
    const ref = cloneInstance.propertyOverrides.find((r) => {
      const oldId = [...map.entries()].find(([, newId]) => newId === r.__id__)?.[0];
      const o = oldId === undefined ? null : arr[oldId];
      return o && o.propertyPath && o.propertyPath.join(".") === propertyPath.join(".");
    });
    if (!ref) throw new Error(`${badgeName} 缺 ${propertyPath.join(".")} override`);
    const oldId = [...map.entries()].find(([, newId]) => newId === ref.__id__)[0];
    clones[ids.indexOf(oldId)].value = value;
  };

  setClone(["_name"], badgeName);
  setClone(["_lpos"], { __type__: "cc.Vec3", x: -158, y: 0, z: 0 });
  setClone(["_contentSize"], { __type__: "cc.Size", width: 14, height: 15.12 });
  setClone(["_string"], "主");
  setClone(["_fontSize"], 12);
  setClone(["_actualFontSize"], 12);
  setClone(["_lineHeight"], 12);
  setClone(["_color"], { r: 237, g: 226, b: 204, a: 255 });
  setClone(["_horizontalAlign"], 0);
  setClone(["_overflow"], 0);
  setClone(["_anchorPoint"], { __type__: "cc.Vec2", x: 0, y: 0.5 });

  arr.push(...clones);
  byId(rowId)._children.push({ __id__: stubId });
  const rootInfo = arr.find((o) => o && o.nestedPrefabInstanceRoots);
  if (!rootInfo) throw new Error("找不到根 PrefabInfo.nestedPrefabInstanceRoots");
  if (!rootInfo.nestedPrefabInstanceRoots.some((ref) => ref.__id__ === stubId)) {
    rootInfo.nestedPrefabInstanceRoots.push({ __id__: stubId });
  }
  changed = true;
}

// —— 3. QuestTrackerView.teleports 绑定 ——
const view = arr.find((o) => o && o.titleLabelNode && Array.isArray(o.rows));
if (!view) throw new Error("找不到 QuestTrackerView 组件");
const teleports = [1, 2, 3].map((i) => nodeIdOfName(`quest_tracker_static_row_${i}_teleport`));
if (teleports.some((id) => id < 0)) throw new Error(`传送按钮改名失败：${teleports.join(",")}`);
const expected = teleports.map((id) => ({ __id__: id }));
if (JSON.stringify(view.teleports ?? []) !== JSON.stringify(expected)) {
  view.teleports = expected;
  changed = true;
}

if (changed) {
  fs.writeFileSync(file, `${JSON.stringify(arr, null, 2)}\n`, "utf8");
  console.log("QuestTracker.prefab 已迁移：徽章 + 传送按钮 + teleports 绑定");
} else {
  console.log("QuestTracker.prefab 已是目标形态，无需改动");
}
