#!/usr/bin/env node
/**
 * 页签条断言件（#1681）—— 各弹窗单测共用
 *
 * 8 份弹窗的页签行现在都是「一枚 `TabBar.prefab` 的嵌套实例」，差别只有四个数与摆位。
 * 各测试自己拼「找 PrefabInfo → 读 override」这套代码，必然出现某一处把
 * `propertyPath` 的写法记错（`["_lpos"]` 写成 `"_lpos"`）→ 断言恒真/恒假。
 *
 * 判据：
 * - 弹窗 prefab 里存在一枚 `TabBar.prefab` 的嵌套实例（按 meta uuid 找 PrefabInfo.asset）
 * - 占位节点名 = 契约名
 * - 摆位 / 条级几何（itemWidth / itemHeight / gap / fontSize）逐值 = layout
 * - 弹窗自己的节点表里**不许再挂 TabItem 组件**（页签全在实例内部，混着就是半套迁移）
 */
const fs = require("fs");
const path = require("path");

const ASSETS = path.resolve(__dirname, "../../assets");
const TAB_BAR_META = JSON.parse(fs.readFileSync(path.join(ASSETS, "ui/prefabs/lib/TabBar.prefab.meta"), "utf8"));
const TAB_ITEM_TYPE = (() => {
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const hex = JSON.parse(fs.readFileSync(path.join(ASSETS, "ui/components/dialogs/TabItem.ts.meta"), "utf8")).uuid.replace(/-/g, "");
  let out = hex.slice(0, 5);
  for (let i = 5; i < hex.length; i += 3) {
    const v = parseInt(hex.slice(i, i + 3), 16);
    out += B64[v >> 6] + B64[v & 63];
  }
  return out;
})();

/** 取某弹窗 prefab 里 TabBar 实例的 { info, stub, overrides }；没有则 null */
function tabBarInstance(p) {
  const info = p.objs.find((o) => o && o.__type__ === "cc.PrefabInfo" && o.asset && o.asset.__uuid__ === TAB_BAR_META.uuid);
  if (!info) return null;
  const stub = p.objs[info.root.__id__];
  const inst = p.objs[info.instance.__id__];
  const overrides = (inst?.propertyOverrides ?? []).map((r) => p.objs[r.__id__]).filter(Boolean);
  return { info, stub, overrides };
}

/** 取某条 override 的值（`path` 是属性名，如 "_lpos" / "itemWidth"） */
function overrideValue(instance, prop) {
  const hit = instance?.overrides.find((o) => Array.isArray(o.propertyPath) && o.propertyPath.length === 1 && o.propertyPath[0] === prop);
  return hit ? hit.value : undefined;
}

/**
 * @param {object} p 弹窗 prefab（需有 `objs`）
 * @param {object} expect `{ name, x, y, itemWidth, itemHeight, gap, fontSize }`
 * @returns {{ ok: boolean, errors: string[], instance: object|null }}
 */
function tabBarErrors(p, expect) {
  const errors = [];
  const instance = tabBarInstance(p);
  if (!instance) {
    errors.push("找不到 TabBar.prefab 的嵌套实例");
    return { ok: false, errors, instance: null };
  }
  if (instance.stub._name !== expect.name) errors.push(`节点名 ${instance.stub._name} != ${expect.name}`);
  const lpos = overrideValue(instance, "_lpos");
  if (lpos?.x !== (expect.x ?? 0) || lpos?.y !== (expect.y ?? 0)) errors.push(`摆位 (${lpos?.x},${lpos?.y}) != (${expect.x ?? 0},${expect.y ?? 0})`);
  for (const key of ["itemWidth", "itemHeight", "gap", "fontSize"]) {
    if (expect[key] == null) continue;
    const got = overrideValue(instance, key);
    if (got !== expect[key]) errors.push(`${key} ${got} != ${expect[key]}`);
  }
  if (p.objs.some((o) => o && o.__type__ === TAB_ITEM_TYPE)) errors.push("弹窗节点表里还有 TabItem 组件（页签应全在 TabBar 实例内部）");
  return { ok: errors.length === 0, errors, instance };
}

module.exports = { tabBarErrors, tabBarInstance, overrideValue, TAB_BAR_META, TAB_ITEM_TYPE };
