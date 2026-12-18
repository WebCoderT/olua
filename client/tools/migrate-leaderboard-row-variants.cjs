#!/usr/bin/env node
/**
 * LeaderboardRow 静态多态节点迁移（#2257）
 *
 * 把「前三名金色名次」与「我自己那行金色名字」从运行时写 Label.color 改成 prefab
 * 两套 TextLabel 嵌套实例（颜色烘在 _color override）：
 *   rank  -> rank_top   （克隆 rank，_name + _color 改金色）
 *   name  -> name_self  （克隆 name，_name + _color 改金色）
 * 组件增 rankTopLabelNode / nameSelfLabelNode 引用，运行时 apply() 只对两态切 active。
 *
 * 幂等：两枚实例已在位且字段接线齐全时零 diff（字节级 SHA 一致）。
 * 只改 LeaderboardRow.prefab，不碰其它 prefab。
 *
 * 用法：node client/tools/migrate-leaderboard-row-variants.cjs [--check]
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { scriptType } = require("./lib/prefab-builder.cjs");

const CLIENT = path.resolve(__dirname, "..");
const PREFAB = path.join(CLIENT, "assets/ui/prefabs/dialogs/LeaderboardRow.prefab");
const COMP_TYPE = scriptType("ui/components/dialogs/LeaderboardRow.ts.meta");
const GOLD = { __type__: "cc.Color", r: 232, g: 200, b: 135, a: 255 }; // T.gold[4]
const TEXT_LABEL_ROOT = "GoyGkRcvtZg44PQthWv/vt"; // TextLabel.prefab 根节点 fileId
/** 删除组件里已无对应的样式字段（外观已烘进 TextLabel override） */
const STALE_COMPONENT_KEYS = [
  "rankColor", "nameColor", "metaColor", "topRankColor",
  "rankFontSize", "nameFontSize", "metaFontSize",
  "rankX", "rankWidth", "rankHeight",
  "nameX", "nameWidth", "nameHeight",
  "metaX", "metaWidth", "metaHeight",
];
const VARIANTS = [
  { base: "rank", name: "rank_top", field: "rankTopLabelNode" },
  { base: "name", name: "name_self", field: "nameSelfLabelNode" },
];

const clone = (x) => JSON.parse(JSON.stringify(x));
const fileIdOf = (key) => crypto.createHash("sha256").update(`olua:#2257:${key}`).digest("base64url").slice(0, 22);
const isNode = (o) => o && o.__type__ === "cc.Node";
const pathIs = (ov, p) => JSON.stringify(ov?.propertyPath) === JSON.stringify(p);

/** 按实例 _name override 找嵌套实例占位节点（不是按 node._name，避免与 override 不一致时漏判） */
function findInstanceNode(objs, name) {
  for (let i = 0; i < objs.length; i++) {
    const node = objs[i];
    if (!isNode(node) || !node._prefab) continue;
    const info = objs[node._prefab.__id__];
    if (!info || !info.instance) continue;
    const inst = objs[info.instance.__id__];
    if ((inst?.propertyOverrides ?? []).some((r) => pathIs(objs[r.__id__], ["_name"]) && objs[r.__id__].value === name)) return i;
  }
  return -1;
}

/** 收集「只属于该嵌套实例」的对象：跳过指回根的字段，避免把整棵树卷进来 */
function collectBlock(objs, nodeId) {
  const ids = new Set([nodeId]);
  const infoId = objs[nodeId]._prefab.__id__;
  ids.add(infoId);
  const instId = objs[infoId].instance.__id__;
  ids.add(instId);
  for (const ref of objs[instId].propertyOverrides ?? []) {
    ids.add(ref.__id__);
    const ov = objs[ref.__id__];
    if (ov?.targetInfo && Number.isInteger(ov.targetInfo.__id__)) ids.add(ov.targetInfo.__id__);
  }
  return [...ids].sort((a, b) => a - b);
}

/** 克隆一整套嵌套实例（逐对象新索引 + 内部 __id__ 重映射），改名字 / 金色 / 默认隐藏 */
function cloneVariant(objs, baseId, spec, rootNodeId) {
  const ids = collectBlock(objs, baseId);
  const base = objs.length;
  const map = new Map(ids.map((old, i) => [old, base + i]));
  const remap = (v) => {
    if (Array.isArray(v)) return v.map(remap);
    if (v && typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v)) out[k] = k === "__id__" && Number.isInteger(v[k]) ? (map.get(v[k]) ?? v[k]) : remap(v[k]);
      return out;
    }
    return v;
  };
  const block = ids.map((i) => remap(clone(objs[i])));
  objs.push(...block);

  const nodeId = map.get(baseId);
  const infoId = map.get(objs[baseId]._prefab.__id__);
  const instId = map.get(objs[objs[baseId]._prefab.__id__].instance.__id__);
  const node = objs[nodeId];
  const info = objs[infoId];
  const inst = objs[instId];

  node._name = spec.name;
  node._parent = { __id__: rootNodeId };
  inst.prefabRootNode = { __id__: rootNodeId };
  info.fileId = fileIdOf(`${spec.name}:PrefabInfo`);
  inst.fileId = fileIdOf(`${spec.name}:PrefabInstance`);

  let nameOv = null;
  for (const ref of inst.propertyOverrides ?? []) {
    const ov = objs[ref.__id__];
    if (pathIs(ov, ["_name"])) {
      ov.value = spec.name;
      nameOv = ov;
    } else if (pathIs(ov, ["_color"])) {
      ov.value = clone(GOLD);
    }
  }
  if (!nameOv) throw new Error(`${spec.name}: 克隆结果缺 _name override`);
  // 变体实例默认隐藏：运行时 apply 才按名次 / isMe 切 active（与 gen-growth-button-states 同款）
  const activeOv = {
    __type__: "CCPropertyOverrideInfo",
    targetInfo: { __id__: nameOv.targetInfo.__id__ },
    propertyPath: ["_active"],
    value: false,
  };
  const activeOvId = objs.push(activeOv) - 1;
  inst.propertyOverrides.push({ __id__: activeOvId });
  if (!inst.propertyOverrides.some((r) => objs[r.__id__].targetInfo && objs[objs[r.__id__].targetInfo.__id__]?.localID?.[0] === TEXT_LABEL_ROOT)) {
    throw new Error(`${spec.name}: TargetInfo 未指向 TextLabel 根节点`);
  }

  objs[rootNodeId]._children.push({ __id__: nodeId });
  return nodeId;
}

/** 全量自检：0 dangling / PrefabInfo-CompPrefabInfo 配对 / 根登记 / override 接线 */
function assertClean(objs, compIdx, rootInfoIdx) {
  const bad = [];
  const scan = (v, where) => {
    if (Array.isArray(v)) return v.forEach((x, i) => scan(x, `${where}[${i}]`));
    if (!v || typeof v !== "object") return;
    if (Number.isInteger(v.__id__) && (v.__id__ < 0 || v.__id__ >= objs.length)) bad.push(where);
    for (const k of Object.keys(v)) scan(v[k], `${where}.${k}`);
  };
  objs.forEach((o, i) => scan(o, `#${i}`));
  if (bad.length) throw new Error(`dangling ${bad.length} 处：${bad.slice(0, 8).join(", ")}`);

  const nodes = objs.filter(isNode).length;
  const infos = objs.filter((o) => o && o.__type__ === "cc.PrefabInfo").length;
  const comps = objs.filter((o) => o && o.node).length;
  const cinos = objs.filter((o) => o && o.__type__ === "cc.CompPrefabInfo").length;
  if (nodes !== infos) throw new Error(`PrefabInfo ${infos} != nodes ${nodes}`);
  if (comps !== cinos) throw new Error(`CompPrefabInfo ${cinos} != comps ${comps}`);

  const comp = objs[compIdx];
  for (const spec of VARIANTS) {
    const nodeId = findInstanceNode(objs, spec.name);
    if (nodeId < 0) throw new Error(`缺实例 ${spec.name}`);
    if (comp[spec.field]?.__id__ !== nodeId) throw new Error(`${spec.field} 未指向 ${spec.name}`);
    if (!(objs[rootInfoIdx].nestedPrefabInstanceRoots ?? []).some((r) => r.__id__ === nodeId)) {
      throw new Error(`${spec.name} 未登记进 nestedPrefabInstanceRoots`);
    }
    const node = objs[nodeId];
    const inst = objs[objs[node._prefab.__id__].instance.__id__];
    const colorOv = (inst.propertyOverrides ?? []).map((r) => objs[r.__id__]).find((ov) => pathIs(ov, ["_color"]));
    if (!colorOv || JSON.stringify(colorOv.value) !== JSON.stringify(GOLD)) throw new Error(`${spec.name} 的 _color 不是金色：${JSON.stringify(colorOv?.value)} / 期望 ${JSON.stringify(GOLD)}`);
  }
}

function main() {
  const checkOnly = process.argv.includes("--check");
  const original = fs.readFileSync(PREFAB);
  const objs = JSON.parse(original.toString("utf8"));
  const rootNodeId = objs.findIndex((o) => isNode(o) && o._parent === null);
  if (rootNodeId < 0) throw new Error("找不到根节点");
  const rootInfoIdx = objs[rootNodeId]._prefab.__id__;
  const rootInfo = objs[rootInfoIdx];
  const compIdx = objs.findIndex((o) => o && o.__type__ === COMP_TYPE);
  if (compIdx < 0) throw new Error(`找不到组件 ${COMP_TYPE}`);
  const comp = objs[compIdx];

  if (!checkOnly) {
    for (const spec of VARIANTS) {
      let nodeId = findInstanceNode(objs, spec.name);
      if (nodeId < 0) {
        const baseId = findInstanceNode(objs, spec.base);
        if (baseId < 0) throw new Error(`找不到模板实例 ${spec.base}`);
        nodeId = cloneVariant(objs, baseId, spec, rootNodeId);
        rootInfo.nestedPrefabInstanceRoots.push({ __id__: nodeId });
        console.log(`BAKE LeaderboardRow.prefab: ${spec.name}（克隆 ${spec.base}）`);
      }
      if (comp[spec.field]?.__id__ !== nodeId) comp[spec.field] = { __id__: nodeId };
    }
    for (const key of STALE_COMPONENT_KEYS) if (key in comp) delete comp[key];
  }

  assertClean(objs, compIdx, rootInfoIdx);
  const out = Buffer.from(`${JSON.stringify(objs, null, 2)}\n`, "utf8");
  if (!out.equals(original)) {
    if (checkOnly) {
      console.error("[check] prefab 与迁移目标不一致（缺少两枚变体实例或字段接线）");
      process.exitCode = 1;
    } else {
      fs.writeFileSync(PREFAB, out);
      console.log("完成：rank_top / name_self 已烘进 prefab（幂等，可重跑）。");
    }
  } else {
    console.log(checkOnly ? "[check] 两枚变体实例与组件字段均已就位。" : "无变化：两枚变体实例均已在位（SHA 一致）。");
  }
}

main();
