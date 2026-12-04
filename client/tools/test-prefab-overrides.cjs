#!/usr/bin/env node
/**
 * prefab override 扫描器反证（#1929）
 *
 * 守点 = tools/audit-prefab-overrides.cjs（对齐引擎 expandPrefabInstanceNode 的
 * generateTargetMap / getTarget 语义，见脚本头注）。反证按纪律必须自带
 * 「改动真生效」断言：每种错法都取**真 prefab 的内存副本**改坏一处，断言
 * (a) 原件扫不出来（守点不误报）；
 * (b) 改坏后扫出**预期的那一条**（守点真拦得住）。
 *
 * 用法：node client/tools/test-prefab-overrides.cjs
 */
const fs = require("fs");
const path = require("path");
const { scanObjs, indexPrefabs } = require("../../tools/audit-prefab-overrides.cjs");

const ASSETS = path.resolve(__dirname, "..", "assets");
indexPrefabs(ASSETS);

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};

const load = (rel) => JSON.parse(fs.readFileSync(path.join(ASSETS, rel), "utf8"));
const hasError = (problems, keyword) => problems.some((p) => p.sev === "error" && p.what.includes(keyword));

/** 真件里找第一条指向嵌套实例内部组件的两段 override（#1927 形态） */
function findNestedCompOverride(objs) {
  for (let i = 0; i < objs.length; i += 1) {
    const inst = objs[i];
    if (!inst || inst.__type__ !== "cc.PrefabInstance") continue;
    for (const ref of inst.propertyOverrides ?? []) {
      const ov = objs[ref.__id__];
      if (!ov) continue;
      const ti = ov.targetInfo && objs[ov.targetInfo.__id__];
      if (ti && ti.localID.length === 2) return { instIdx: i, ovRef: ref.__id__ };
    }
  }
  return null;
}

//#region 1. #1925/#1927 错法：第二段打资产根节点 fileId（文字该打组件）
{
  const rel = "ui/prefabs/hud/BottomBar.prefab";
  const objs = load(rel);
  const found = findNestedCompOverride(objs);
  check("BottomBar 里存在两段 override 样板", !!found);
  if (found) {
    const before = scanObjs(JSON.parse(JSON.stringify(objs)));
    check("原件扫不出错（不误报）", !before.some((p) => p.sev === "error"), JSON.stringify(before));
    // 错法：把第二段换成 TextLabel 资产根节点的 fileId（#1925 的写法）
    const ov = objs[found.ovRef];
    const ti = objs[ov.targetInfo.__id__];
    const labelMeta = JSON.parse(fs.readFileSync(path.join(ASSETS, "ui/prefabs/lib/TextLabel.prefab.meta"), "utf8"));
    // 资产根 fileId 从 uuid2rel 反查
    const { uuid2rel } = require("../../tools/audit-prefab-overrides.cjs");
    const labelRel = uuid2rel[labelMeta.uuid];
    const labelObjs = load(labelRel);
    const rootInfo = labelObjs.find((o) => o && o.__type__ === "cc.Node" && o._prefab && labelObjs[o._prefab.__id__]?.fileId);
    ti.localID[1] = labelObjs[rootInfo._prefab.__id__].fileId;
    const after = scanObjs(objs);
    check("第二段换成资产根节点 fileId 会被拦", hasError(after, "属性打到了节点上"), JSON.stringify(after));
  }
}
//#endregion

//#region 2. 孤儿 override（localID 缺键）
{
  const rel = "ui/prefabs/hud/BottomBar.prefab";
  const objs = load(rel);
  const found = findNestedCompOverride(objs);
  const ti = objs[objs[found.ovRef].targetInfo.__id__];
  ti.localID[0] = "ZZZnoSuchFileId00000000000";
  const after = scanObjs(objs);
  check("localID 缺键会被拦（静默失效）", hasError(after, "静默失效"), JSON.stringify(after));
}
//#endregion

//#region 3. 少一段：两段 override 砍成一段（停在子图上）
{
  const rel = "ui/prefabs/hud/BottomBar.prefab";
  const objs = load(rel);
  const found = findNestedCompOverride(objs);
  const ti = objs[objs[found.ovRef].targetInfo.__id__];
  ti.localID.length = 1;
  const after = scanObjs(objs);
  check("停在子图（少一段）会被拦", hasError(after, "静默失效"), JSON.stringify(after));
}
//#endregion

//#region 4. 悬挂 PrefabInstance（没有占位节点引用）
{
  const rel = "ui/prefabs/hud/BottomBar.prefab";
  const objs = load(rel);
  const found = findNestedCompOverride(objs);
  const dangling = JSON.parse(JSON.stringify(objs[found.instIdx]));
  dangling.fileId = "danglingTestFileId0000000";
  objs.push(dangling);
  const after = scanObjs(objs);
  check("悬挂实例会被拦", hasError(after, "悬挂的 PrefabInstance"), JSON.stringify(after));
}
//#endregion

//#region 5. 陈旧脚本属性（TS 源码没声明）
{
  // 取目标为**脚本组件**的两段 override（MapTeleportDialog 首格 → MapTeleportCell）
  const rel = "ui/prefabs/dialogs/MapTeleportDialog.prefab";
  const objs = load(rel);
  const found = findNestedCompOverride(objs);
  check("MapTeleportDialog 里存在脚本组件两段 override", !!found);
  const ov = objs[found.ovRef];
  const compType = (() => {
    const ti = objs[ov.targetInfo.__id__];
    const { uuid2rel, flattenTarget, resolve } = require("../../tools/audit-prefab-overrides.cjs");
    // 找占位节点定目标资产
    for (const o of objs) {
      if (o && o.__type__ === "cc.Node" && o._prefab) {
        const info = objs[o._prefab.__id__];
        if (info?.instance?.__id__ === found.instIdx) {
          const r = resolve(flattenTarget(uuid2rel[info.asset.__uuid__]), ti.localID);
          return r.type;
        }
      }
    }
    return null;
  })();
  check("样板 override 目标是脚本组件（非 cc. 开头）", !!compType && !compType.startsWith("cc."), compType);
  ov.propertyPath = ["zzzStalePropNotDeclared"];
  const after = scanObjs(objs);
  check("TS 源码没声明的属性会被拦", hasError(after, "组件上没有这个属性"), JSON.stringify(after));
}
//#endregion

//#region 6. 正向：真件全家扫干净（守点不误报）
{
  for (const rel of [
    "ui/prefabs/hud/BottomBar.prefab",
    "ui/prefabs/dialogs/MapTeleportDialog.prefab",
    "ui/prefabs/lib/ScrollArea.prefab",
    "scenes/Game.scene",
  ]) {
    const problems = scanObjs(load(rel)).filter((p) => p.sev === "error");
    check(`${rel} 无 error`, problems.length === 0, JSON.stringify(problems));
  }
}
//#endregion

if (failures) {
  console.log(`prefab override 反证：${failures} 处失败`);
  process.exit(1);
}
console.log("prefab override 反证：全部通过");
