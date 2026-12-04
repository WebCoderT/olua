#!/usr/bin/env node
/**
 * 无生成器老 prefab 的「内联可见节点 → 库件实例」就地迁移（#1795 收尾）
 *
 * 这 4 份是早期在编辑器里手建的，没有 `gen-*-prefab.cjs` 可改：
 * `NpcDialog` / `MessageLog` / `RoleInfoBar` / `SmallMap`。
 *
 * `DialogFrame` / `WardrobeFrame` **刻意不在这里**：它们的标题 / 眉题 / 关闭键既是
 * createDialog 的运行时接线点，又是 #1717 `addNestedShell` 按 `Title|cc.Label` 三段
 * localID 打 override 的目标 —— 改成嵌套实例会断链（理由与重开条件登记在
 * `tools/audit-prefab-composition.cjs` 的 DRAWN 里）。
 * 它们的可见元素（Sprite / Label / Button / VectorPlate 底板）原本各画一份，改共用件时
 * 这几份永远不跟着动。本脚本把它们就地换成 `lib/*.prefab` 的嵌套实例。
 *
 * ## 为什么能「就地」而不重建
 *
 * 所有引用（父节点 `_children`、Body 的 `@property`、组件序列化里的 `__id__`）都按
 * **数组下标**指节点。所以只要保持下标不变、把该下标替换成实例占位节点，接线自动全保留：
 * - 节点名**必须**写成 `_name` override（#1919：引擎展开嵌套实例时占位节点名会被目标
 *   prefab 根名覆盖（"SpriteSlot"/"Panel"），不写 override 的实例运行时按名查找全断。
 *   当年注释写「编辑器保存会清掉」是错误决策——gen-* 生成器产物（b.instance）一直带
 *   `_name` override，历经多次编辑器回写未被清）；
 * - 几何 / 组件字段从原节点抽成 `propertyOverrides`（值与本体相同也照打，最省判断）；
 * - 原子节点上的子节点改走 `mountedChildren`（挂到实例根，1 段 localID）；
 * - 根 `PrefabInfo.nestedPrefabInstanceRoots` 按「全部占位节点」重算（#1686 / #1795 判据）。
 *
 * 幂等：已经是实例的节点跳过。默认 dry-run 打印计划，`--write` 才落盘。
 *
 * 用法：node client/tools/migrate-legacy-prefab-instances.cjs [--write]
 */
const fs = require("fs");
const path = require("path");
const { prefabFileIds, compressUuid, metaOf } = require("./lib/prefab-builder.cjs");

const ASSETS = path.resolve(__dirname, "..", "assets");
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const fileId = () => Array.from({ length: 22 }, () => B64[Math.floor(Math.random() * B64.length)]).join("");

const LIB = {
  SpriteSlot: "ui/prefabs/lib/SpriteSlot.prefab",
  SpriteButton: "ui/prefabs/lib/SpriteButton.prefab",
  TextLabel: "ui/prefabs/lib/TextLabel.prefab",
  VectorPlate: "ui/prefabs/lib/Panel.prefab",
  GlassPanel: "ui/prefabs/lib/GlassPanel.prefab",
  Divider: "ui/prefabs/lib/Divider.prefab",
  Circle: "ui/prefabs/lib/Circle.prefab",
  RoundPlate: "ui/prefabs/lib/RoundPlate.prefab",
};
/** lib 名 → 目标 prefab 名（根节点名不一定与 lib 名相同） */
const ROOT_OF = {
  SpriteSlot: "SpriteSlot",
  SpriteButton: "SpriteButton",
  TextLabel: "TextLabel",
  VectorPlate: "Panel",
  GlassPanel: "GlassPanel",
  Divider: "Divider",
  Circle: "Circle",
  RoundPlate: "RoundPlate",
};

/** 组件 uuid（脚本类）→ 库件名 */
const CUSTOM_LIB = {
  [scriptTypeId("VectorPlate")]: "VectorPlate",
  [scriptTypeId("GlassPanel")]: "GlassPanel",
  [scriptTypeId("FillRect")]: "Divider",
  [scriptTypeId("FillCircle")]: "Circle",
  [scriptTypeId("RoundRect")]: "RoundPlate",
};
/** `metaOf` 收的是相对 `client/assets` 的路径（prefab-builder.cjs 内部自己 join ASSETS） */
function scriptTypeId(name) {
  return compressUuid(metaOf(`ui/components/common/${name}.ts.meta`).uuid);
}

/** 只处理这些 prefab 的这些节点（其余保持不动：容器 / 已有实例 / DRAWN 自绘画布） */
const SPECS = {
  "ui/prefabs/NpcDialog.prefab": [
    "Backdrop", "TopLine", "Portrait", "CloseButton",
    "Dot1", "Dot2", "Dot3", "Dot4", "Dot5", "Dot6",
    "NextButton", "SubmitButton", "AcceptButton",
  ],
  "ui/prefabs/hud/MessageLog.prefab": ["FootRule"],
  "ui/prefabs/hud/RoleInfoBar.prefab": [
    "Background", "AvatarFrame", "Avatar", "CurrencyIcon", "CombatDivider", "StatusDot",
  ],
  "ui/prefabs/hud/SmallMap.prefab": ["Panel", "small_map_image", "small_map_grid"],
};

/** 组件里不是「可序列化可视字段」的键 */
const INTERNAL = new Set([
  "__type__", "_name", "_objFlags", "__editorExtras__", "node", "_enabled", "_id",
  "__prefab", "_sharedMaterial", "_srcBlendFactor", "_dstBlendFactor", "_useOriginalSize",
  "_customMaterial", "_visFlags", "_materials",
]);
/** 节点级字段（target 是节点本身，1 段 localID） */
const NODE_FIELDS = ["_lpos", "_lrot", "_lscale", "_euler", "_active", "_layer"];

function classify(comps) {
  const types = comps.map((c) => c.__type__);
  if (types.includes("cc.Label")) return "TextLabel";
  if (types.includes("cc.Sprite")) return types.includes("cc.Button") ? "SpriteButton" : "SpriteSlot";
  if (types.includes("cc.Button")) return "SpriteButton";
  if (types.includes("cc.Graphics")) {
    for (const c of comps) {
      if (CUSTOM_LIB[c.__type__]) return CUSTOM_LIB[c.__type__];
    }
  }
  return null;
}

/** 目标 prefab 里「组件类型 → 组件对象」，用来核 override 目标键存在 */
function libComponentTypes(libName) {
  const objs = JSON.parse(fs.readFileSync(path.join(ASSETS, LIB[libName]), "utf8"));
  const out = new Set();
  objs.forEach((o) => { if (o && o.node && o.__type__) out.add(o.__type__); });
  return out;
}

/**
 * 删除对象后把数组压紧、重映射所有 `__id__`。
 *
 * 编辑器产出的 prefab 数组里**没有 null 洞**（全仓实测 0 份），留着 null 既可能被引擎
 * 反序列化跳过、也会让「按类型扫数组」的单测直接抛异常。压紧后既干净，又保持所有引用
 * 仍然指对：父节点 `_children`、Body 的 `@property`、`nestedPrefabInstanceRoots`、
 * `PrefabInstance.mountedChildren` 全都是 `__id__`，递归重写一遍即可。
 */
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
  return kept;
}

function main() {
  const write = process.argv.includes("--write");
  let total = 0;

  for (const [rel, names] of Object.entries(SPECS)) {
    const file = path.join(ASSETS, rel);
    const objs = JSON.parse(fs.readFileSync(file, "utf8"));
    const rootIdx = objs.findIndex((o) => o && o.__type__ === "cc.Node" && o._parent === null);
    const rootInfoId = objs[rootIdx]?._prefab?.__id__;
    const push = (o) => { objs.push(o); return objs.length - 1; };
    const wanted = new Set(names);
    let count = 0;

    objs.slice().forEach((node, id) => {
      if (!node || node.__type__ !== "cc.Node" || !wanted.has(node._name)) return;
      const info = node._prefab && objs[node._prefab.__id__];
      if (info?.instance) return; // 幂等：已经是实例
      const comps = (node._components ?? []).map((r) => objs[r.__id__]).filter(Boolean);
      const libName = classify(comps);
      if (!libName) {
        console.error(`  ! ${rel}/${node._name}: 认不出载体（comps=${comps.map((c) => c.__type__).join(",")}）`);
        return;
      }
      const rootName = ROOT_OF[libName];
      const target = prefabFileIds(LIB[libName]);
      const allowedComps = libComponentTypes(libName);

      // ── override 列表 ──
      const overrides = [];
      const addNodeOverride = (field, value) => {
        if (!target.nodes[rootName]) throw new Error(`${libName}: 找不到根节点 fileId`);
        overrides.push({ localID: [target.nodes[rootName]], path: [field], value });
      };
      const addCompOverride = (type, field, value) => {
        const key = `${rootName}|${type}`;
        if (!target.comps[key]) throw new Error(`${libName}: 找不到组件 ${key} 的 fileId`);
        overrides.push({ localID: [target.comps[key]], path: [field], value });
      };
      for (const f of NODE_FIELDS) {
        if (node[f] !== undefined) addNodeOverride(f, node[f]);
      }
      // #1919：_name override 必写——引擎展开嵌套实例时占位节点名会被目标根名覆盖，
      // 不写则运行时 getChildByPath 按名查找全断（见文件头说明）
      addNodeOverride("_name", node._name);
      for (const c of comps) {
        // 只把目标 prefab 里确实存在的组件类型的字段打进 override
        if (!allowedComps.has(c.__type__)) continue;
        for (const [k, v] of Object.entries(c)) {
          if (INTERNAL.has(k) || v === undefined) continue;
          addCompOverride(c.__type__, k, v);
        }
      }

      // ── 实例三件套（顺序无关，引用按 __id__）──
      const instId = push({
        __type__: "cc.PrefabInstance",
        fileId: fileId(),
        prefabRootNode: { __id__: rootIdx },
        mountedChildren: [],
        mountedComponents: [],
        propertyOverrides: [],
        removedComponents: [],
      });
      const infoId = push({
        __type__: "cc.PrefabInfo",
        root: { __id__: id },
        asset: { __uuid__: target.uuid, __expectedType__: "cc.Prefab" },
        fileId: target.nodes[rootName],
        instance: { __id__: instId },
        targetOverrides: null,
      });
      for (const ov of overrides) {
        const ti = push({ __type__: "cc.TargetInfo", localID: ov.localID });
        const oi = push({
          __type__: "CCPropertyOverrideInfo",
          targetInfo: { __id__: ti },
          propertyPath: ov.path,
          value: ov.value,
        });
        objs[instId].propertyOverrides.push({ __id__: oi });
      }

      // 原子节点上的子节点 → mountedChildren（挂到实例根，1 段 localID）
      const kids = (node._children ?? []).map((r) => r.__id__);
      if (kids.length) {
        const ti = push({ __type__: "cc.TargetInfo", localID: [target.nodes[rootName]] });
        const mc = push({
          __type__: "cc.MountedChildrenInfo",
          targetInfo: { __id__: ti },
          nodes: kids.map((k) => ({ __id__: k })),
        });
        objs[instId].mountedChildren.push({ __id__: mc });
      }

      // ── 清理：原组件 / 原 PrefabInfo / 它们的 CompPrefabInfo 全部置 null ──
      for (const r of node._components ?? []) {
        const c = objs[r.__id__];
        if (c?.__prefab) objs[c.__prefab.__id__] = null;
        objs[r.__id__] = null;
      }
      if (node._prefab) objs[node._prefab.__id__] = null;

      // ── 占位节点替换（保持下标）──
      objs[id] = {
        __type__: "cc.Node",
        _name: node._name,
        _objFlags: 0,
        _parent: node._parent,
        __editorExtras__: {},
        _prefab: { __id__: infoId },
      };
      count += 1;
    });

    // 根 nestedPrefabInstanceRoots 重算 = 全部占位节点（含挂载节点），恰好不多不少
    const stubs = [];
    objs.forEach((o, i) => {
      if (!o || o.__type__ !== "cc.Node" || !o._prefab) return;
      const inf = objs[o._prefab.__id__];
      if (inf?.instance) stubs.push(i);
    });
    if (rootInfoId !== undefined && objs[rootInfoId]) {
      objs[rootInfoId].nestedPrefabInstanceRoots = stubs.map((i) => ({ __id__: i }));
    }

    total += count;
    const final = count ? compact(objs) : objs;
    console.log(`${count ? "✓" : "·"} ${rel}: ${count} 枚内联 → lib 实例；占位节点 ${stubs.length} 枚，数组 ${objs.length} → ${final.length}`);
    if (write && count) fs.writeFileSync(file, JSON.stringify(final, null, 2) + "\n");
  }
  console.log(`\n合计 ${total} 枚内联节点${write ? "已落盘" : "（dry-run，加 --write 才写）"}`);
}

main();
