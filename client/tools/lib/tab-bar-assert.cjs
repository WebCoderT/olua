#!/usr/bin/env node
/**
 * 页签断言件
 *
 * 2026-12-15 起改成 ChatBox `TabsAnchor` 口径（用户定）：弹窗 prefab 里是一枚**普通锚点节点**
 * （带 `TabStrip` 组件），下面直接挂 N 颗静态页签（N = 该窗真实页签数），不再用固定 6 槽的
 * 固定 6 槽的 `lib/TabBar.prefab` 嵌套实例。这样编辑器里看到的就是运行时那一条，多余页签可以直接删。
 *
 * 各测试共用本件，判据：
 * - 弹窗 prefab 里有锚点节点（按契约名找）+ TabStrip 组件
 * - 锚点摆位 = layout，条级几何（itemWidth / itemHeight / gap / fontSize）= layout
 * - 静态页签数量 = expect.count，文案逐颗 = expect.texts（展开 TextLabel 实例后读）
 * - 不许再出现旧 lib/TabBar.prefab 嵌套实例（固定 6 槽，该资源已删除）
 */
const fs = require("fs");
const path = require("path");
const { flattenText } = require("./prefab-text-assert.cjs");

const ASSETS = path.resolve(__dirname, "../../assets");
/** 已删除的旧库件 uuid，留着当守点：任何 prefab 再引用它就报错 */
const LEGACY_TAB_BAR_UUID = "001283e7-1f8c-4e1b-b14d-154721da5b8b";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const compressUuid = (uuid) => {
  const hex = uuid.replace(/-/g, "");
  let out = hex.slice(0, 5);
  for (let i = 5; i < hex.length; i += 3) {
    const v = parseInt(hex.slice(i, i + 3), 16);
    out += B64[v >> 6] + B64[v & 63];
  }
  return out;
};
const scriptType = (rel) => compressUuid(JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8")).uuid);
const TAB_ITEM_TYPE = scriptType("ui/components/dialogs/TabItem.ts.meta");
const TAB_STRIP_TYPE = scriptType("ui/components/dialogs/TabStrip.ts.meta");

/** 找锚点节点 + 它上面的 TabStrip 组件 */
function tabsAnchorInstance(p, name) {
  const anchor = p.objs.find((o) => o && o.__type__ === "cc.Node" && o._name === name);
  if (!anchor) return null;
  const stripRef = (anchor._components ?? []).find((r) => p.objs[r.__id__]?.__type__ === TAB_STRIP_TYPE);
  if (!stripRef) return null;
  return { anchor, strip: p.objs[stripRef.__id__] };
}

/** 兼容旧导出名：返回锚点视图（不再是 TabBar 实例） */
function tabBarInstance(p) {
  return tabsAnchorInstance(p, "");
}

/** 取某条 strip 字段（保留旧 helper） */
function overrideValue(instance, prop) {
  return instance?.strip ? instance.strip[prop] : undefined;
}

/** 展开后的树里，取某节点子树第一颗 cc.Label 的文案 */
function firstLabelString(flat, nodeIdx, depth = 0) {
  if (depth > 6) return null;
  const node = flat[nodeIdx];
  if (!node || node.__type__ !== "cc.Node") return null;
  for (const r of node._components ?? []) {
    const comp = flat[r.__id__];
    if (comp && comp.__type__ === "cc.Label") return comp._string;
  }
  for (const r of node._children ?? []) {
    const got = firstLabelString(flat, r.__id__, depth + 1);
    if (got != null) return got;
  }
  return null;
}

/**
 * @param {object} p 弹窗 prefab（需有 `objs`）
 * @param {object} expect `{ name, x, y, itemWidth, itemHeight, gap, fontSize, count?, texts? }`
 */
function tabsAnchorErrors(p, expect) {
  const errors = [];
  const found = tabsAnchorInstance(p, expect.name);
  if (!found) {
    errors.push(`找不到锚点 ${expect.name} 或它上面没有 TabStrip 组件`);
    return { ok: false, errors, instance: null };
  }
  const { anchor, strip } = found;
  const lpos = anchor._lpos ?? {};
  if (lpos.x !== (expect.x ?? 0) || lpos.y !== (expect.y ?? 0)) errors.push(`摆位 (${lpos.x},${lpos.y}) != (${expect.x ?? 0},${expect.y ?? 0})`);
  for (const key of ["itemWidth", "itemHeight", "gap", "fontSize"]) {
    if (expect[key] == null) continue;
    if (strip[key] !== expect[key]) errors.push(`${key} ${strip[key]} != ${expect[key]}`);
  }
  if (p.objs.some((o) => o && o.__type__ === "cc.PrefabInfo" && o.asset && o.asset.__uuid__ === LEGACY_TAB_BAR_UUID)) {
    errors.push("还在用已删除的 lib/TabBar.prefab 嵌套实例（固定 6 槽，编辑器里删不掉）");
  }
  const stripSlots = (strip.slots ?? []).map((r) => r.__id__);
  const childSlots = (anchor._children ?? [])
    .map((r) => p.objs[r.__id__])
    .filter((n) => n && (n._components ?? []).some((r) => p.objs[r.__id__]?.__type__ === TAB_ITEM_TYPE))
    .map((n) => p.objs.indexOf(n));
  if (childSlots.length !== stripSlots.length) errors.push(`锚点下静态页签 ${childSlots.length} 颗 ≠ TabStrip.slots ${stripSlots.length}`);

  const expectedTexts = expect.texts ?? [];
  const expectedCount = expect.count ?? expectedTexts.length;
  if (expectedCount && childSlots.length !== expectedCount) errors.push(`静态页签 ${childSlots.length} 颗 != 期望 ${expectedCount} 颗`);
  if (expectedTexts.length) {
    const flat = flattenText(p.objs);
    const texts = childSlots.map((id) => firstLabelString(flat, id));
    expectedTexts.forEach((t, i) => {
      if (texts[i] !== t) errors.push(`页签 ${i} 文案 ${texts[i]} != ${t}`);
    });
  }
  return { ok: errors.length === 0, errors, instance: found };
}

/** 旧名字保留：各测试不用改 import，语义已换成锚点断言 */
const tabBarErrors = tabsAnchorErrors;

module.exports = { tabBarErrors, tabsAnchorErrors, tabBarInstance, tabsAnchorInstance, overrideValue, LEGACY_TAB_BAR_UUID, TAB_ITEM_TYPE, TAB_STRIP_TYPE };
