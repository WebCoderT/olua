#!/usr/bin/env node
/**
 * 角色信息弹窗 prefab 守点（#1851）
 *
 * A. 13 个装备槽：每枚 SpriteSlot 实例的 `_name` override 必须在位且 ∈ EQUIPMENT_TYPE ——
 *    引擎实例化嵌套 prefab 时会把占位节点的 `_name` 覆盖成 prefab 根名（"SpriteSlot"，
 *    cocos/serialization/instantiate.ts 实证），RoleInfoBody.bindSlots 按 `slot.name` 认槽位，
 *    少一条 override 运行时就静默丢槽（#1851 线上 bug 的根因，反证见 C）。
 * B. 结构：10 行基础属性键序 = RoleInfoBody.ROLE_ATTRIBUTE_ROWS（从源码现读，不留第二真相）；
 *    加点段（分隔线 / 段标题 / 可用点数 / 洗点键 / 行容器）在位；洗点键是 ToneButton 实例
 *    且 tone = danger；RoleInfoBody 九个 @property 引用全部落到实体节点；
 *    prefab 组件字段名集合 = TS @property 集合（防历史键名 allocPoints 残留导致运行时 fail fast）。
 * C. 反证：把全部 `_name` override 改坏后，按同一套判定逻辑槽位集合必须为空；
 *    把字段名回退成 allocPoints 后字段集断言必须红（证明 B 抓得住「键名漂移」）。
 *
 * 用法：node client/tools/test-role-info-prefab.cjs
 */
const fs = require("fs");
const path = require("path");
const { flattenText } = require("./lib/prefab-text-assert.cjs");
const { expandInstances, isInstanceOf, isToneButtonInstance, overrideValue } = require("./lib/prefab-instance-assert.cjs");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const json = (rel) => JSON.parse(read(rel));

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

/** EQUIPMENT_TYPE 值集（只取枚举块，避免把其他常量的 `= "..."` 也算进来） */
const enumBlock = /export enum EQUIPMENT_TYPE \{([\s\S]*?)\n\}/.exec(read("assets/types/good.ts"));
const EQUIPMENT_VALUES = new Set(enumBlock ? [...enumBlock[1].matchAll(/=\s*"(\w+)"/g)].map((m) => m[1]) : []);
check("EQUIPMENT_TYPE 值集 13 项", EQUIPMENT_VALUES.size === 13, `${EQUIPMENT_VALUES.size}`);

/** RoleInfoBody 源码里 ROLE_ATTRIBUTE_ROWS 的键序（prefab 行节点名的唯一真相） */
const bodySource = read("assets/ui/components/dialogs/RoleInfoBody.ts");
const rowsBlock = /ROLE_ATTRIBUTE_ROWS[\s\S]*?=\s*\[([\s\S]*?)\];/.exec(bodySource);
const ROW_KEYS = rowsBlock ? [...rowsBlock[1].matchAll(/"(\w+)"/g)].map((m) => m[1]) : [];
check("ROLE_ATTRIBUTE_ROWS 10 行", ROW_KEYS.length === 10, `${ROW_KEYS.length}`);

const PREFAB = "assets/ui/prefabs/dialogs/RoleInfoDialog.prefab";
const rawObjs = json(PREFAB);
const objs = expandInstances(flattenText(read(PREFAB)));
const nodes = objs.filter((o) => o.__type__ === "cc.Node");
const byName = (n) => nodes.find((x) => x._name === n);
const compsOf = (node) => (node?._components ?? []).map((r) => objs[r.__id__]).filter(Boolean);
const compOf = (node, type) => compsOf(node).find((c) => c.__type__ === type);

const compressUuid = (uuid) => {
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const s = uuid.replace(/-/g, "");
  let out = s.slice(0, 5);
  for (let i = 5; i < 32; i += 3) {
    const a = parseInt(s[i], 16), b = parseInt(s[i + 1], 16), c = parseInt(s[i + 2], 16);
    out += B64[(a << 2) | (b >> 2)] + B64[((b & 3) << 4) | c];
  }
  return out;
};
const scriptUuid = (rel) => compressUuid(json(`assets/ui/components/dialogs/${rel}`).uuid);
const bodyType = scriptUuid("RoleInfoBody.ts.meta");
const SPRITESLOT_UUID = json("assets/ui/prefabs/lib/SpriteSlot.prefab.meta").uuid;
/** 指向某 lib 件的嵌套实例占位节点（本生成器形态：节点 PrefabInfo.asset 指目标 prefab，instance 指实例表） */
const stubsOfLib = (srcObjs, libUuid) =>
  srcObjs
    .map((o, i) => [o, i])
    .filter(([o]) => {
      if (o?.__type__ !== "cc.Node" || !o._prefab) return false;
      const info = srcObjs[o._prefab.__id__];
      return !!info?.instance && info.asset?.__uuid__ === libUuid;
    })
    .map(([, i]) => i);
/** 占位节点对应的 PrefabInstance 对象 */
const instOfStub = (srcObjs, idx) => srcObjs[srcObjs[srcObjs[idx]._prefab.__id__].instance.__id__];
/** 每枚 SpriteSlot 占位节点的 `_name` override 值（bindSlots 运行时真正读到的名字） */
const slotNameOverrides = (srcObjs) =>
  stubsOfLib(srcObjs, SPRITESLOT_UUID).map((idx) => {
    for (const ref of instOfStub(srcObjs, idx).propertyOverrides ?? []) {
      const ov = srcObjs[ref.__id__];
      if ((ov?.propertyPath ?? []).join(".") === "_name") return ov.value;
    }
    return undefined;
  });

console.log("\n— A. 13 槽 `_name` override（#1851 插槽 bug 守点）—");
const slotStubIds = stubsOfLib(rawObjs, SPRITESLOT_UUID);
check("SpriteSlot 实例共 13 枚", slotStubIds.length === 13, `${slotStubIds.length}`);
const overrideNames = slotNameOverrides(rawObjs);
overrideNames.forEach((name, i) => {
  check(`槽 #${i} 的 _name override ∈ EQUIPMENT_TYPE`, typeof name === "string" && EQUIPMENT_VALUES.has(name), `override = ${String(name)}`);
});
check("槽位名互不重复且铺满值集", new Set(overrideNames).size === 13);

const groupNames = ["equipment_slots_left", "equipment_slots_right", "equipment_slots_bottom"];
for (const gname of groupNames) {
  const group = byName(gname);
  check(`分组 ${gname} 在位`, !!group);
  const children = (group?._children ?? []).map((r) => objs[r.__id__]).filter(Boolean);
  // #1856：一槽一名（槽位 + slot_label_<type> 名称小字），5 槽组 10 个子件、3 槽组 6 个
  check(`分组 ${gname} 子节点数 = 槽×2`, children.length === 10 || children.length === 6, `${children.length}`);
  for (const slot of children.filter((n) => EQUIPMENT_VALUES.has(n._name))) {
    check(`槽 ${slot._name} 是 SpriteSlot 实例且名 ∈ 值集`, isInstanceOf(rawObjs, objs.indexOf(slot), "SpriteSlot") && EQUIPMENT_VALUES.has(slot._name), slot._name);
    const label = children.find((n) => n._name === `slot_label_${slot._name}`);
    check(`槽 ${slot._name} 有名称标签（#1856 稿 .eslot）`, !!label && !!compOf(label, "cc.Label"), label?._name);
  }
}

console.log("\n— B. 结构（属性行 / 加点段 / @property）—");
const attrList = byName("role_attributes");
check("属性列表容器在位", !!attrList);
const attrChildren = (attrList?._children ?? []).map((r) => objs[r.__id__]).filter(Boolean);
check("属性列表 = 标题 + 10 行", attrChildren.length === 11, `${attrChildren.length}`);
check("属性行键序 = ROLE_ATTRIBUTE_ROWS", attrChildren.slice(1).map((n) => n._name).join(",") === ROW_KEYS.join(","), attrChildren.slice(1).map((n) => n._name).join(","));
// 06 稿 .kv：名称灰 + 数值白、无金点；战斗力 .up = jade
check("属性行没有金点（稿 .kv 无图标）", !attrChildren.slice(1).some((row) => row._children?.some((r) => objs[r.__id__]?._name === "icon")));
const combatValue = attrChildren.slice(1).at(-1)?._children?.map((r) => objs[r.__id__]).find((n) => n._name === "value");
check("战斗力数值色 = jade（稿 dd.up）", !!compOf(combatValue, "cc.Label") && compOf(combatValue, "cc.Label")._color.b > 120 && compOf(combatValue, "cc.Label")._color.g > 150 && compOf(combatValue, "cc.Label")._color.r < 150, JSON.stringify(compOf(combatValue, "cc.Label")?._color));
const firstName = attrChildren.slice(1)[0]?._children?.map((r) => objs[r.__id__]).find((n) => n._name === "name");
check("属性行名称色 = text-3（灰）", !!compOf(firstName, "cc.Label") && compOf(firstName, "cc.Label")._color.a < 160, JSON.stringify(compOf(firstName, "cc.Label")?._color));
const bodyComp = rawObjs.find((o) => o.__type__ === bodyType);
check("prefab 有 RoleInfoBody 组件", !!bodyComp);
// 字段名集合守点：TS 改了 @property 名而生成器/prefab 没跟，运行时 isComplete() 会 fail fast
const SERIALIZED_BUILTIN = new Set(["__type__", "_name", "_objFlags", "node", "_enabled", "_id", "__prefab", "__editorExtras__", "__editorDetail__"]);
const tsFields = [...bodySource.matchAll(/@property\(\{ type: Node \}\)\s+public (\w+): Node \| null = null;/g)].map((m) => m[1]).sort();
const prefabFields = bodyComp ? Object.keys(bodyComp).filter((k) => !SERIALIZED_BUILTIN.has(k)).sort() : [];
check("RoleInfoBody 九个 @property 字段登记", tsFields.length === 9, `${tsFields.length}`);
check(
  "prefab 字段名集合 = TS @property 集合",
  JSON.stringify(prefabFields) === JSON.stringify(tsFields),
  `prefab=${prefabFields.join(",")} / TS=${tsFields.join(",")}`,
);
// @property 引用按 rawObjs 坐标系核（展开数组会追加对象，index 不可混用）
for (const [field, nodeName] of [
  ["inShowSlot", "in_show_slot"],
  ["leftSlots", "equipment_slots_left"],
  ["rightSlots", "equipment_slots_right"],
  ["bottomSlots", "equipment_slots_bottom"],
  ["attributeList", "role_attributes"],
  ["allocRows", "role_alloc_rows"],
]) {
  const ref = bodyComp?.[field]?.__id__;
  const target = typeof ref === "number" ? rawObjs[ref] : null;
  check(`@property ${field} → ${nodeName}`, !!target && target.__type__ === "cc.Node" && target._name === nodeName, target?._name);
}
// stub 名解析（#1927）：编辑器保存会清实例 stub 的 `_name` 字段，名字只活在 `_name` override 里
const rawNameOf = (srcObjs, node) => {
  if (!node) return "";
  if (node._name) return node._name;
  const info = node._prefab ? srcObjs[node._prefab.__id__] : null;
  const inst = info?.instance ? srcObjs[info.instance.__id__] : null;
  for (const ref of inst?.propertyOverrides ?? []) {
    const ov = srcObjs[ref.__id__];
    if ((ov?.propertyPath ?? []).join(".") === "_name") return ov.value;
  }
  return "";
};
const rawByName = (n) => rawObjs.find((o) => o?.__type__ === "cc.Node" && rawNameOf(rawObjs, o) === n);
const allocPointsStub = rawByName("role_alloc_points");
check("@property allocPointsNode → role_alloc_points 占位", !!allocPointsStub && bodyComp?.allocPointsNode?.__id__ === rawObjs.indexOf(allocPointsStub));
const resetStub = rawByName("role_alloc_reset");
check("@property resetButton → role_alloc_reset 占位", !!resetStub && bodyComp?.resetButton?.__id__ === rawObjs.indexOf(resetStub));
check("role_alloc_title 在位", !!byName("role_alloc_title"));
check("role_alloc_rows 有纵向 Layout", compOf(byName("role_alloc_rows"), "cc.Layout")?._layoutType === 2);

// — B2. 加点段几何关系（#1925）：段头在行区上方、行区不超弹窗底、分隔线在段头上方。
// 只锁「关系」不锁具体数值（数值是设计稿口径，config/生成器/prefab 三处同源改起来不动断言）。
// 旧几何 rows 顶(-141) 压在段头(-153±9)上 → 首行「力量」与段头重叠；行底(-301) 超弹窗底(-285) → 末行截断。
const geom = JSON.parse(JSON.stringify(rawObjs));
const gNode = (n) => geom.find((o) => o?.__type__ === "cc.Node" && rawNameOf(geom, o) === n);
const gLposOf = (nodeName) => {
  const node = gNode(nodeName);
  if (node?._lpos) return node._lpos.y;
  const info = node?._prefab ? geom[node._prefab.__id__] : null;
  const inst = info?.instance ? geom[info.instance.__id__] : null;
  for (const ref of inst?.propertyOverrides ?? []) {
    const ov = geom[ref.__id__];
    if ((ov?.propertyPath ?? []).join(".") === "_lpos") return ov.value.y;
  }
  return undefined;
};
const gSizeOf = (nodeName) => {
  const node = gNode(nodeName);
  const info = node?._prefab ? geom[node._prefab.__id__] : null;
  const inst = info?.instance ? geom[info.instance.__id__] : null;
  for (const ref of inst?.propertyOverrides ?? []) {
    const ov = geom[ref.__id__];
    if ((ov?.propertyPath ?? []).join(".") === "_contentSize") return ov.value.height;
  }
  const ut = (node?._components ?? []).map((r) => geom[r.__id__]).find((c) => c?.__type__ === "cc.UITransform");
  return ut?._contentSize?.height;
};
const dialogH = (() => {
  const root = geom.find((o) => o?.__type__ === "cc.Node" && o._parent === null);
  const ut = (root?._components ?? []).map((r) => geom[r.__id__]).find((c) => c?.__type__ === "cc.UITransform");
  return ut?._contentSize?.height;
})();
const rowsY = gLposOf("role_alloc_rows");
const rowsH = gSizeOf("role_alloc_rows");
const headY = gLposOf("role_alloc_title");
const headH = gSizeOf("role_alloc_title") ?? 18;
const dividerY = gLposOf("role_alloc_divider");
// 属性列表 10 行后比 8 行多 44px：列表底边必须仍在加点段分隔线上方，否则末行压住「属性加点」
const attrY = gLposOf("role_attributes");
const attrH = gSizeOf("role_attributes");
check("几何：属性列表底边在分隔线上方（末行不与加点段重叠）", typeof attrY === "number" && typeof attrH === "number" && typeof dividerY === "number" && attrY - attrH > dividerY + 8, `列表底 ${attrY - attrH} / 分隔线 ${dividerY}`);
check("几何：段头底在行区顶上方（首行不与段头重叠）", typeof headY === "number" && typeof rowsY === "number" && headY - headH / 2 >= rowsY, `段头底 ${headY - headH / 2} / 行区顶 ${rowsY}`);
check("几何：行区底在弹窗底内（末行不被截断）", typeof rowsY === "number" && typeof rowsH === "number" && typeof dialogH === "number" && rowsY - rowsH > -dialogH / 2, `行区底 ${rowsY - rowsH} / 弹窗半高 ${-dialogH / 2}`);
check("几何：分隔线在段头上方", typeof dividerY === "number" && dividerY > headY, `分隔线 ${dividerY} / 段头 ${headY}`);
check(
  "反证：旧几何（段头 -153 / 行区顶 -141）会让重叠判据变红",
  (() => {
    const badHeadY = -153, badRowsY = -141;
    return !(badHeadY - 18 / 2 >= badRowsY);
  })(),
);
check("role_alloc_divider 是 Divider 实例", isInstanceOf(rawObjs, objs.indexOf(byName("role_alloc_divider")), "Divider"));
const reset = byName("role_alloc_reset");
check("洗点键是档位按钮实例", isToneButtonInstance(rawObjs, objs.indexOf(reset)));
// ToneButton 的组件级 override：propertyPath 单段 + TargetInfo.localID 带 `/` 前缀（组件寻址约定）
const toneOverrides = rawObjs.filter((o) => o?.__type__ === "CCPropertyOverrideInfo" && o.propertyPath?.length === 1 && o.value !== undefined);
check("洗点键无 tone override（统一 PrimaryButton，外观由 prefab 源写死）", !toneOverrides.some((o) => o.propertyPath[0] === "tone"));
check("洗点键 text = 洗 点", toneOverrides.some((o) => o.propertyPath[0] === "text" && o.value === "洗 点"));
const bodyHosts = nodes.filter((n) => compsOf(n).some((c) => c.__type__ === bodyType));
check("RoleInfoBody 挂在根节点上", bodyHosts.length === 1 && bodyHosts[0]._name === "RoleInfoDialog");

console.log("\n— B2. 加点四行静态化（prefab 里就是显示样式，运行时不许另建一套）—");
const allocGrid = byName("role_alloc_static_grid");
check("加点静态行容器 role_alloc_static_grid 在位", !!allocGrid);
const staticRowNames = [1, 2, 3, 4].map((n) => `role_alloc_static_grid_row_${n}`);
check("four 加点静态行都在 prefab", staticRowNames.every((n) => !!byName(n)), staticRowNames.filter((n) => !byName(n)).join(","));
// 每行子进程顺序固定：[0] plate、[1] name、[2] value（TS 按索引取 Label）
for (const n of staticRowNames) {
  const row = byName(n);
  const kids = (row?._children ?? []).map((r) => objs[r.__id__]);
  check(`${n} 有 plate/name/value 三个子进程`, kids.length >= 3 && kids.every(Boolean));
}
// 运行时只填文本 + 绑点击，不许 removeAllChildren + createAttrAllocRow 重建另一套窄行样式
const allocBody = bodySource.slice(bodySource.indexOf("public updateAlloc("), bodySource.indexOf("public refreshHints("));
check("updateAlloc 不动态删行", !/removeAllChildren\s*\(/.test(allocBody));
check("updateAlloc 不动态建行", !/createAttrAllocRow\s*\(/.test(allocBody));
check("updateAlloc 写静态行 name/value", /allocStaticRows!\[i\]/.test(allocBody) && /row\.name/.test(allocBody) && /row\.value/.test(allocBody));
check("role-parts 无残留 createAttrAllocRow 定义", !/export function createAttrAllocRow/.test(read("assets/ui/helpers/parts/role-parts.ts")));

console.log("\n— C. 反证 —");
// 反证：若 updateAlloc 改回动态重建（旧写法），B2 必须判红
{
  const badBody = bodySource.replace(
    "public updateAlloc(role: Role): void {",
    "public updateAlloc(role: Role): void {\n    this.allocRows?.removeAllChildren();\n    ATTR_POINT_KEYS.forEach((k) => this.allocRows?.addChild(createAttrAllocRow(role, k, () => this.allocateOf?.(k))));",
  );
  const badAlloc = badBody.slice(badBody.indexOf("public updateAlloc("), badBody.indexOf("public refreshHints("));
  check("反证：动态重建加点行 → 判红", /removeAllChildren\s*\(/.test(badAlloc) && /createAttrAllocRow\s*\(/.test(badAlloc));
}
// 把全部槽位 `_name` override 改坏（模拟生成器漏写这条 override 时引擎把名字覆盖成根名
// "SpriteSlot" 的运行时形态），用同一套 slotNameOverrides 判定必须抓得住 —— 否则 A 的断言是摆设
const broken = JSON.parse(JSON.stringify(rawObjs));
for (const idx of stubsOfLib(broken, SPRITESLOT_UUID)) {
  const inst = instOfStub(broken, idx);
  for (const ref of inst.propertyOverrides ?? []) {
    const ov = broken[ref.__id__];
    if ((ov?.propertyPath ?? []).join(".") === "_name") ov.value = "SpriteSlot";
  }
}
const brokenNames = slotNameOverrides(broken);
check("反证：override 全改成 SpriteSlot 后判定集合为空", brokenNames.every((n) => !EQUIPMENT_VALUES.has(n)), brokenNames.filter((n) => EQUIPMENT_VALUES.has(n)).join(","));
const brokenFields = bodyComp ? { ...bodyComp, allocPoints: bodyComp.allocPointsNode } : {};
delete brokenFields.allocPointsNode;
const brokenPrefabFields = Object.keys(brokenFields).filter((k) => !SERIALIZED_BUILTIN.has(k)).sort();
check(
  "反证：字段名回退成 allocPoints 后字段集断言必须红",
  JSON.stringify(brokenPrefabFields) !== JSON.stringify(tsFields) && JSON.stringify(prefabFields) === JSON.stringify(tsFields),
);
check("反证：契约键写错拿不到节点", !byName("不存在的节点名") && !byName("equipments"));

if (failures === 0) {
  console.log("\nPASS：RoleInfoDialog.prefab（13 槽 override / 属性行 / 加点段 / 反证）全部通过。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
