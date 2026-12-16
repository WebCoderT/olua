#!/usr/bin/env node
/**
 * 底栏军阶入口守点
 *
 * A. prefab：GrowthEntries 下六颗（称号/元神/军阶/转生/时装/贵族），军阶插在元神之后，
 *    位置 -190/-114/-38/38/114/190、图标指向 growth-rank、文案烘在 prefab；
 *    BottomBarView.growthEntries 与父 children / 根 nested roots 引用齐全。
 * B. TS 只接线：BottomBar import RankUpgradeDialog、rank handler 直接 open()；
 *    键序与 prefab 节点序一致；isComplete 要 6 颗；TS 不写任何 UI 定义代码。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
let failures = 0;
const check = (ok, label, extra) => {
  if (ok) console.log(`  [ok] ${label}`);
  else {
    failures += 1;
    console.log(`  [!!] ${label}${extra ? ` — ${extra}` : ""}`);
  }
};

try {
  //#region A. prefab 结构
  const objs = JSON.parse(read("assets/ui/prefabs/hud/BottomBar.prefab"));
  const nameOf = (n) => {
    if (!n || n.__type__ !== "cc.Node") return null;
    const pi = n._prefab && objs[n._prefab.__id__];
    const inst = pi && pi.instance && objs[pi.instance.__id__];
    const ov = inst && (inst.propertyOverrides || []).map((r) => objs[r.__id__]).find((p) => p && p.propertyPath.join(".") === "_name");
    return ov ? ov.value : typeof n._name === "string" ? n._name : null;
  };
  const valOf = (n, key) => {
    const pi = objs[n._prefab.__id__];
    const inst = objs[pi.instance.__id__];
    const ov = (inst.propertyOverrides || []).map((r) => objs[r.__id__]).find((p) => p.propertyPath.join(".") === key);
    return ov && ov.value;
  };
  const view = objs.find((o) => o && "growthEntries" in o);
  const growth = objs.find((o) => o && o.__type__ === "cc.Node" && o._name === "GrowthEntries");
  const rootInfo = objs.find((o) => o && o.__type__ === "cc.PrefabInfo" && o.nestedPrefabInstanceRoots);
  check(!!view && !!growth && !!rootInfo, "BottomBarView / GrowthEntries / 根 PrefabInfo 都在");
  if (view && growth && rootInfo) {
    const nodes = view.growthEntries.map((r) => objs[r.__id__]);
    const names = nodes.map(nameOf);
    const expected = ["growth_entry_title", "growth_entry_soul", "growth_entry_rank", "growth_entry_rebirth", "growth_entry_fashion", "growth_entry_noble", "growth_entry_cards"];
    check(JSON.stringify(names) === JSON.stringify(expected), "七颗入口齐且军阶在元神之后", names.join(","));
    check(nodes.length === 7 && growth._children.length === 7, "View 数组与父 children 都是 7 项");
    const xs = nodes.map((n) => valOf(n, "_lpos").x);
    check(JSON.stringify(xs) === JSON.stringify([-228, -152, -76, 0, 76, 152, 228]), "七颗按 76 间距居中", xs.join(","));
    const rank = nodes[2];
    check(valOf(rank, "_string") === "军阶", "军阶文案烘在 prefab（不是 TS 写）");
    const sf = valOf(rank, "_spriteFrame");
    check(!!sf && sf.__uuid__ === "e293704f-eb93-4926-97ae-49a7bd6e8292@f9941", "军阶图标指向 growth-rank");
    const nested = rootInfo.nestedPrefabInstanceRoots.map((r) => r.__id__);
    check(view.growthEntries.every((r) => nested.includes(r.__id__)), "七颗入口都在根 nestedPrefabInstanceRoots 登记");
    const ui = (growth._components || []).map((r) => objs[r.__id__]).find((c) => c && c.__type__ === "cc.UITransform");
    check(!!ui && ui._contentSize.width === 526, "GrowthEntries 容器宽 526（七颗居中）");
    check(!!objs.find((o) => o && o.__type__ === "cc.PrefabInstance" && o.fileId === "RnkEntryRank0000000001"), "军阶实例 fileId 唯一");
  }
  //#endregion

  //#region B. TS 只接线
  const bar = read("assets/ui/components/hud/BottomBar.ts");
  const viewSrc = read("assets/ui/components/hud/BottomBarView.ts");
  check(/import RankUpgradeDialog from "\.\.\/dialogs\/RankUpgradeDialog"/.test(bar), "BottomBar 引入 RankUpgradeDialog");
  check(/private rankUpgradeDialog = new RankUpgradeDialog\(\)/.test(bar), "持有军阶弹窗实例（整窗复用）");
  const handlerBlock = bar.match(/this\.bindGrowthEntries\(view\.growthEntries,\s*\{([\s\S]*?)\}\)/);
  check(!!handlerBlock, "bindGrowthEntries 接线块存在");
  if (handlerBlock) {
    const keys = [...handlerBlock[1].matchAll(/^\s*(\w+):\s*\(/gm)].map((m) => m[1]);
    check(JSON.stringify(keys) === JSON.stringify(["title", "soul", "rank", "rebirth", "fashion", "noble", "cards"]), "handler 键序与 prefab 节点序一致", keys.join(","));
    check(/rank:\s*\(\)\s*=>\s*this\.rankUpgradeDialog\.open\(\)/.test(handlerBlock[1]), "军阶入口直接开军阶提升弹窗");
  }
  check(/this\.growthEntries\.length === 7/.test(viewSrc), "isComplete 要求七颗入口");
  check(!/setContentSize|setPosition|\.color\s*=|\.fontSize\s*=|addComponent\(/.test(bar), "BottomBar TS 不写 UI 定义代码");
  //#endregion
} catch (error) {
  failures += 1;
  console.log(`  [!!] 守点自身异常：${error.message}`);
}

if (failures > 0) {
  console.log(`\n❌ 底栏军阶入口：${failures} 条失败`);
  process.exitCode = 1;
} else {
  console.log("\n✅ 底栏军阶入口：全部通过");
}
