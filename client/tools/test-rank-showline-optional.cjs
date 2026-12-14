/**
 * 军衔提示行可选守点
 *
 * 用户曾在 RankUpgradeDialog.prefab 里删掉 rank_showline（按钮下提示行），
 * Body.showline 被 Cocos 序列化成 null。此前 baseComplete() 把它列为必填，
 * mountPrefab() 返回 null，弹窗直接抛「prefab not injected」——
 * 文案还把真因（@property 不全）说成了场景没绑 prefab。
 *
 * #2164 整窗静态化后运行时仍保留「删掉也能开窗」的可选契约；当前 prefab 里
 * rank_showline 仍是用户删掉后的状态，生成器重烘会恢复它，两种形态都必须合法。
 *
 * 本守点锁两件事：
 * 1. 提示行是可选装饰：代码里 showline 为 null 不再挡开窗；当前 prefab 里它已恢复并绑好；
 * 2. 两类失败分开报，不再用同一句误导性文案。
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

let failures = 0;
function check(name, ok, detail) {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
}

console.log("— A. baseComplete 的提示行口径 —");
const base = read("assets/ui/components/dialogs/GrowthBodyBase.ts");
const completeFrom = base.indexOf("protected baseComplete()");
const completeTo = base.indexOf("/** 写提示行文案", completeFrom);
const completeBody = base.slice(completeFrom, completeTo);
check(
  "提示行为可选装饰：showline 为 null 不再挡住开窗",
  /!this\.showline \|\| this\.showlineView/.test(completeBody) && !/^\s*this\.showlineView\s*\)/m.test(completeBody),
  completeBody.replace(/\s+/g, " ").slice(0, 180),
);
check(
  "其余公共槽位仍是必填",
  ["this.scroll", "this.content", "this.stageSlot", "this.infoSlot", "this.attributeSlot"].every((f) => completeBody.includes(f)),
);
check(
  "提示行读写保持可选链（节点不在时静默跳过）",
  /this\.showline\?\.getComponent\(ShowLine\)/.test(base) && /this\.showlineView\?\.setText/.test(base),
);

console.log("— B. 军衔 prefab 的现状与其余槽位 —");
const doc = JSON.parse(read("assets/ui/prefabs/dialogs/RankUpgradeDialog.prefab"));
const comp = doc.find((o) => o && o.__type__ === "e21ceEBBoJFi6YSxQlS9zEV");
// 用户曾在编辑器里删掉 rank_showline，运行时契约允许它为 null；节点在就必须绑好，不在也不能算坏。
check(
  "showline 有则绑到 Body、无则保持 null（编辑器可删）",
  !!comp && (comp.showline === null || (!!comp.showline && typeof comp.showline.__id__ === "number")),
  JSON.stringify(comp && comp.showline),
);
check(
  "其余槽位引用齐全（整窗静态化没有打掉契约）",
  !!comp && ["center", "scroll", "content", "stageSlot", "infoSlot", "attributeSlot", "costValueNode", "balanceValueNode", "upgradeButtonNode"].every((k) => comp[k] && typeof comp[k].__id__ === "number"),
);
const names = doc.filter((o) => o.__type__ === "cc.Node" && typeof o._name === "string").map((o) => o._name);
check("rank_showline 节点可选（当前 prefab 里没有也合法）", !names.includes("rank_showline") || !!comp?.showline);
check(
  "消耗 / 余额 / 升级按钮的嵌套实例仍在（名字被编辑器清空不影响引用）",
  ["rank_cost", "rank_balance", "rank_list", "rank_badge_slot"].every((n) => names.includes(n)),
);

console.log("— C. fail fast 文案分流 —");
const dialog = read("assets/ui/components/dialogs/RankUpgradeDialog.ts");
check("缺 prefab：仍报场景未绑定", /not injected: Game\.scene rankUpgradeDialogPrefab unbound/.test(dialog));
check("缺 @property：报 prefab incomplete 而不是 not injected", /prefab incomplete: RankUpgradeBody @property/.test(dialog));
check("不再有'退回代码手拼'的假降级提示", !/退回代码手拼/.test(dialog));
check("mountPrefab 直接返回 Body（失败抛错，不返回 null）", /private mountPrefab\([^)]*\): RankUpgradeBody \{/.test(dialog) && /return view;/.test(dialog));

if (failures === 0) {
  console.log("\nPASS：军衔提示行可选 + fail fast 文案分流守点全部通过。");
} else {
  console.log(`\n失败 ${failures} 条`);
  process.exitCode = 1;
}
