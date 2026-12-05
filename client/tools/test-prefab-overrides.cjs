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

//#region 7. #1965 稳定 fileId：身份键派生（重烘同构 prefab 不再打断跨 prefab override）
{
  const { PrefabBuilder, appendPrefabInstance, stableFileId } = require("./lib/prefab-builder.cjs");
  const TEXT_LABEL = "ui/prefabs/lib/TextLabel.prefab";

  // 同键同值、异键异值（算法本身确定）
  check("stableFileId 同键同值", stableFileId("a") === stableFileId("a"));
  check("stableFileId 异键异值", stableFileId("a") !== stableFileId("b"));
  check("stableFileId 22 字符（与引擎 fileId 同长）", stableFileId("a").length === 22);

  // 两次同构构建：全部槽位键全等（finish 用这些键派生 fileId）
  const build = () => {
    const b = new PrefabBuilder("DeterminismProbe");
    const root = b.node("DeterminismProbe", null, {});
    b.ui(root, 100, 100);
    const mid = b.node("Mid", root, {});
    b.ui(mid, 50, 50);
    b.text("Label", mid, { overrides: [{ node: "TextLabel", path: ["_string"], value: "x" }] });
    b.node("Tail", root, {});
    return b;
  };
  const a = build();
  const c = build();
  check(
    "同构构建两次：节点键全等",
    JSON.stringify(a.nodeSlots.map((s) => s.key)) === JSON.stringify(c.nodeSlots.map((s) => s.key)),
  );
  check(
    "同构构建两次：组件键全等",
    JSON.stringify(a.compSlots.map((s) => s.key)) === JSON.stringify(c.compSlots.map((s) => s.key)),
  );

  // 键是身份不是序号：中段插一颗节点，前后节点的键不变（跨 prefab override 不被牵连）
  const d = new PrefabBuilder("DeterminismProbe");
  const droot = d.node("DeterminismProbe", null, {});
  d.ui(droot, 100, 100);
  d.node("Mid", droot, {});
  d.node("Inserted", droot, {});
  d.node("Tail", droot, {});
  const aTail = a.nodeSlots.map((s) => s.key).filter((k) => k.endsWith("/Tail"))[0];
  const dTail = d.nodeSlots.map((s) => s.key).filter((k) => k.endsWith("/Tail"))[0];
  check("中途插节点：后续节点键不变（身份非序号）", aTail === dTail && aTail !== undefined);

  // PrefabInstance fileId：同名同目标 → 同 id；同目标异实例名 → 异 id
  const e1 = new PrefabBuilder("InstanceProbe");
  const e1root = e1.node("InstanceProbe", null, {});
  const e2 = new PrefabBuilder("InstanceProbe");
  const e2root = e2.node("InstanceProbe", null, {});
  const s1 = appendPrefabInstance(e1, e1root, { rel: TEXT_LABEL, name: "lbl" });
  const s2 = appendPrefabInstance(e2, e2root, { rel: TEXT_LABEL, name: "lbl" });
  const inst1 = e1.objs[e1.objs[s1]._prefab.__id__].instance;
  const inst2 = e2.objs[e2.objs[s2]._prefab.__id__].instance;
  check("同构挂实例两次：PrefabInstance fileId 全等", e1.objs[inst1.__id__].fileId === e2.objs[inst2.__id__].fileId);
  const e3 = new PrefabBuilder("InstanceProbe");
  const e3root = e3.node("InstanceProbe", null, {});
  const s3 = appendPrefabInstance(e3, e3root, { rel: TEXT_LABEL, name: "other" });
  const inst3 = e3.objs[e3.objs[s3]._prefab.__id__].instance;
  check("同目标异实例名：PrefabInstance fileId 不同", e1.objs[inst1.__id__].fileId !== e3.objs[inst3.__id__].fileId);
}
//#endregion

if (failures) {
  console.log(`prefab override 反证：${failures} 处失败`);
  process.exit(1);
}
console.log("prefab override 反证：全部通过");
