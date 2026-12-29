#!/usr/bin/env node
/**
 * 一次性移除三个成长窗 prefab 里的 ShowLine 嵌套实例（#2181）
 *
 * ShowLine（按钮下提示行）整条线删除：组件 / prefab / 生成器 / 代码引用 / 文案都清掉。
 * 宿主 prefab 里残留的 ShowLine 实例必须一并摘除，否则 Cocos 加载时引用已删的
 * prefab uuid（a4ba2f00-...），变成 Missing prefab 且 Body.showline 指向悬空节点。
 *
 * 每处 ShowLine 实例在宿主数组里是连续对象区间：
 *   stub Node + PrefabInfo + PrefabInstance + N×(TargetInfo + CCPropertyOverrideInfo)
 * 删除时要同步清三处外部引用，再做全局 __id__ 重映射：
 *   - 父节点的 _children
 *   - Body 组件上的 showline 字段
 *   - 根 PrefabInfo 的 nestedPrefabInstanceRoots
 *
 * 幂等：ShowLine uuid 不在宿主里时跳过该文件。
 */
const fs = require("fs");
const path = require("path");

const UUID = "a4ba2f00-1794-401c-a23e-aae6da30dc24";
const FILES = [
  "assets/ui/features/growth-rank/RebirthDialog.prefab",
  "assets/ui/features/growth-title/TitleWardrobeDialog.prefab",
  "assets/ui/features/growth-wardrobe/WardrobeOverviewDialog.prefab",
];
const ROOT = path.resolve(__dirname, "..");

let totalRemoved = 0;
for (const rel of FILES) {
  const file = path.join(ROOT, rel);
  const original = fs.readFileSync(file, "utf8");
  let raw = JSON.parse(original);
  const infoId = raw.findIndex((o) => o && o.__type__ === "cc.PrefabInfo" && o.asset && o.asset.__uuid__ === UUID);
  if (infoId < 0) {
    console.log(`跳过（无 ShowLine 实例）: ${rel}`);
    continue;
  }
  const info = raw[infoId];
  const rootId = info.root.__id__;
  const instId = info.instance.__id__;
  const inst = raw[instId];
  if (!inst || inst.__type__ !== "cc.PrefabInstance") throw new Error(`${rel}: ShowLine instance 结构异常`);

  // 1. 收集要删除的对象（stub / PrefabInfo / PrefabInstance / overrides / targetInfos）
  const del = new Set([infoId, rootId, instId]);
  for (const r of inst.propertyOverrides || []) {
    del.add(r.__id__);
    const ov = raw[r.__id__];
    if (ov && ov.targetInfo) del.add(ov.targetInfo.__id__);
  }
  // 校验连续区间，避免误删区间里夹带的其它对象
  const ids = [...del].sort((a, b) => a - b);
  const min = ids[0], max = ids[ids.length - 1];
  if (max - min + 1 !== ids.length) throw new Error(`${rel}: ShowLine 对象不连续 ${min}..${max}，拒绝删除`);

  // 2. 清外部引用（删除前的下标上操作）
  const stub = raw[rootId];
  if (!stub || stub.__type__ !== "cc.Node") throw new Error(`${rel}: ShowLine stub 不是 Node`);
  const parentId = stub._parent && stub._parent.__id__;
  if (parentId === undefined) throw new Error(`${rel}: ShowLine stub 无父节点`);
  raw[parentId]._children = (raw[parentId]._children || []).filter((r) => r.__id__ !== rootId);

  // Body 组件上的 showline 字段（用值指向 rootId 来找，不写死组件类型名）
  let clearedBody = 0;
  for (const o of raw) {
    if (!o || typeof o !== "object") continue;
    if (o.showline && o.showline.__id__ === rootId) {
      delete o.showline;
      clearedBody++;
    }
  }
  if (clearedBody !== 1) throw new Error(`${rel}: 期望清 1 个 Body.showline，实际 ${clearedBody}`);

  // 根 PrefabInfo.nestedPrefabInstanceRoots
  const rootNodeId = raw.findIndex((o) => o && o.__type__ === "cc.Node" && !o._parent);
  const rootInfoId = raw[rootNodeId]._prefab.__id__;
  const rootInfo = raw[rootInfoId];
  if (rootInfo.nestedPrefabInstanceRoots) {
    rootInfo.nestedPrefabInstanceRoots = rootInfo.nestedPrefabInstanceRoots.filter((r) => r.__id__ !== rootId);
  }

  // 3. 全局 __id__ 重映射
  const map = new Map();
  let next = 0;
  raw.forEach((_, i) => { if (!del.has(i)) map.set(i, next++); });
  const remap = (v) => {
    if (Array.isArray(v)) return v.map(remap);
    if (v && typeof v === "object") {
      const out = {};
      for (const k of Object.keys(v)) {
        if (k === "__id__" && typeof v[k] === "number") {
          if (!map.has(v[k])) throw new Error(`${rel}: dangling __id__ ${v[k]}`);
          out[k] = map.get(v[k]);
        } else out[k] = remap(v[k]);
      }
      return out;
    }
    return v;
  };
  const compact = raw.filter((_, i) => !del.has(i)).map(remap);

  // 4. 校验：uuid 消失、无悬空引用、nestedRoots 已移除
  if (compact.some((o) => o && o.__type__ === "cc.PrefabInfo" && o.asset && o.asset.__uuid__ === UUID)) {
    throw new Error(`${rel}: 删除后仍有 ShowLine uuid`);
  }
  const trailing = original.endsWith("\n") ? "\n" : "";
  fs.writeFileSync(file, JSON.stringify(compact, null, 2) + trailing, "utf8");
  totalRemoved++;
  console.log(`已摘除 ShowLine: ${rel}（删 ${del.size} 对象，Body.showline 已清，nestedRoots 已清）`);
}
console.log(`\n完成：${totalRemoved}/${FILES.length} 个宿主 prefab 已摘除 ShowLine 实例`);
