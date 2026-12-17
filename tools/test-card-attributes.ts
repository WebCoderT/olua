/**
 * 卡片累积属性纯函数单测（#2189）
 *
 * 跑法：`node --experimental-strip-types tools/test-card-attributes.ts`
 *
 * 盯的是「配了但没生效 / 悄悄算错」的几处：
 * 1. count → 星级按门槛表现算，与管理端 cumulativeValue 同口径；
 * 2. 每张卡独立算星级再累加，同名键跨卡相加；
 * 3. 12 键全支持（单值 / 区间 / 暴击 / 暴伤 / 破防）；
 * 4. 配置被删的卡跳过、非法 attrKey 回落 maxHp；
 * 5. 存档字段确实接进汇总（role-attributes 与伤害公式两处）。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 纯函数零依赖（12 键常量内联），node --experimental-strip-types 可直接 import .ts 源码，
// 不依赖 dist —— CI 的 admin-test 跑在 server-build 之前。
import { cardStarOf, cumulativeCardValue, computeCardAttributes, CARD_ATTRIBUTE_KEYS, CARD_ATTRIBUTE_DEFAULT } from "../server/src/common/utils/card-attributes.util.ts";
import { CARD_ATTR_KEYS, CARD_DEFAULT_ATTR, CARD_QUALITY_ATTR, defaultAttrKeyOfQuality, defaultStarValueOfAttrKey } from "../server/src/common/constants/monster-cards.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

let passed = 0;
function ok(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

const thresholds = [
  { star: 1, requiredCount: 1 },
  { star: 2, requiredCount: 5 },
  { star: 3, requiredCount: 20 },
];
const configs = [
  { id: "card_a", attrKey: "maxHp" },
  { id: "card_b", attrKey: "physicalAttack" },
  { id: "card_c", attrKey: "critRate" },
  { id: "card_d", attrKey: "critDamage" },
  { id: "card_e", attrKey: "defIgnore" },
  { id: "card_bad", attrKey: "not_a_key" },
];
const rules = [
  { cardId: "card_a", targetStar: 2, attrValue: 10 },
  { cardId: "card_a", targetStar: 3, attrValue: 20 },
  { cardId: "card_b", targetStar: 2, attrValue: 3 },
  { cardId: "card_c", targetStar: 2, attrValue: 0.05 },
  { cardId: "card_d", targetStar: 2, attrValue: 0.2 },
  { cardId: "card_e", targetStar: 2, attrValue: 0.1 },
  { cardId: "card_bad", targetStar: 2, attrValue: 7 },
];

console.log("数量 → 星级");
ok("0 张 = 0 星", () => assert.equal(cardStarOf(0, thresholds), 0));
ok("1 张 = 1 星（门槛表第一行）", () => assert.equal(cardStarOf(1, thresholds), 1));
ok("4 张仍 1 星、5 张 2 星、20 张 3 星", () => {
  assert.equal(cardStarOf(4, thresholds), 1);
  assert.equal(cardStarOf(5, thresholds), 2);
  assert.equal(cardStarOf(20, thresholds), 3);
});
ok("脏值（NaN / 负数）按 0 星", () => {
  assert.equal(cardStarOf(Number.NaN, thresholds), 0);
  assert.equal(cardStarOf(-3, thresholds), 0);
});

console.log("累积值");
ok("1 星无规则 = 0；2 星 = 该星规则值；3 星 = 2+3 星之和", () => {
  assert.equal(cumulativeCardValue("card_a", 1, rules), 0);
  assert.equal(cumulativeCardValue("card_a", 2, rules), 10);
  assert.equal(cumulativeCardValue("card_a", 3, rules), 30);
});
ok("别的卡的规则不串味", () => assert.equal(cumulativeCardValue("card_b", 3, rules), 3));

console.log("12 键汇总");
const all = computeCardAttributes(
  [
    { cardId: "card_a", count: 20 },
    { cardId: "card_b", count: 5 },
    { cardId: "card_c", count: 5 },
    { cardId: "card_d", count: 5 },
    { cardId: "card_e", count: 5 },
  ],
  configs,
  rules,
  thresholds,
);
ok("maxHp 累积 = 30", () => assert.equal(all.maxHp, 30));
ok("interval 键给单值（由汇总展开成 [v,v]）", () => assert.equal(all.physicalAttack, 3));
ok("暴击率 / 暴伤 / 破防都收到", () => {
  assert.equal(all.critRate, 0.05);
  assert.equal(all.critDamage, 0.2);
  assert.equal(all.defIgnore, 0.1);
});
ok("同名键跨卡相加", () => {
  const two = computeCardAttributes(
    [{ cardId: "card_a", count: 5 }, { cardId: "card_a", count: 5 }],
    configs, rules, thresholds,
  );
  assert.equal(two.maxHp, 20);
});
ok("配置被删的卡跳过（不凭空给属性）", () => {
  const gone = computeCardAttributes([{ cardId: "deleted_card", count: 99 }], configs, rules, thresholds);
  assert.deepEqual(gone, {});
});
ok("非法 attrKey 回落 CARD_DEFAULT_ATTR", () => {
  const bad = computeCardAttributes([{ cardId: "card_bad", count: 5 }], configs, rules, thresholds);
  assert.equal(bad.maxHp, 7);
  assert.equal(bad.not_a_key === undefined, true);
});
ok("12 键白名单齐全，且纯函数镜像与怪物卡片常量一致（防漂移）", () => {
  assert.equal(CARD_ATTRIBUTE_KEYS.length, 12);
  assert.deepEqual([...CARD_ATTRIBUTE_KEYS], [...CARD_ATTR_KEYS]);
  assert.equal(CARD_ATTRIBUTE_DEFAULT, CARD_DEFAULT_ATTR);
});

console.log("接线：存档字段 → 汇总 → 伤害");
const roleAttributes = read("server/src/modules/combat/role-attributes.ts");
const settlement = read("server/src/modules/realtime/combat-settlement.service.ts");
const rolesService = read("server/src/modules/roles/roles.service.ts");
const dropService = read("server/src/modules/realtime/drop.service.ts");
const cardLevelService = read("server/src/modules/game-config/card-level.service.ts");
const gameConfigService = read("server/src/modules/game-config/game-config.service.ts");
const migrateScript = read("server/scripts/oneoff-card-attrs-by-quality.cjs");
const star1Script = read("server/scripts/oneoff-card-star1-rules.cjs");
const adminCardsPage = read("admin/src/pages/MonsterCardsPage.tsx");
ok("汇总从存档读 cardAttributes，区间键展开成 [v,v]", () => {
  assert.match(roleAttributes, /cardAttributes: data\.cardAttributes/);
  assert.match(roleAttributes, /bundle\[key\] = \[value, value\]/);
});
ok("暴击 / 破防按百分点 /100 接进汇总", () => {
  assert.match(roleAttributes, /cardRate\.critRate \?\? 0/);
  assert.match(roleAttributes, /cardRate\.critDamage \?\? 0/);
  assert.match(roleAttributes, /defIgnore:/);
});
ok("角色破防接进四条伤害路径", () => {
  assert.equal((settlement.match(/defIgnore: defIgnoreOf\(/g) ?? []).length, 4);
});
ok("写档重算与发卡两条路径都刷新卡片属性", () => {
  assert.match(rolesService, /applyAuthoritativeAttributes\([^)]*, data, roleId\)/);
  assert.match(rolesService, /applyCardGrant\(accountId: string, roleId: string\)/);
  assert.match(dropService, /this\.roles\.applyCardGrant\(/);
  assert.match(cardLevelService, /this\.refreshRoleCardAttributes\(roleId\)/);
});

console.log("\n品质 → 属性映射（#2195）");
ok("五档品质映射：普通生命/稀有回复/传说暴击/珍藏暴伤/特殊破甲", () => {
  assert.equal(CARD_QUALITY_ATTR[1], "maxHp");
  assert.equal(CARD_QUALITY_ATTR[2], "hpRecover");
  assert.equal(CARD_QUALITY_ATTR[3], "critRate");
  assert.equal(CARD_QUALITY_ATTR[4], "critDamage");
  assert.equal(CARD_QUALITY_ATTR[5], "defIgnore");
  assert.equal(defaultAttrKeyOfQuality(1), "maxHp");
  assert.equal(defaultAttrKeyOfQuality(5), "defIgnore");
  assert.equal(defaultAttrKeyOfQuality(99), CARD_DEFAULT_ATTR, "未登记品质回落默认属性");
});
ok("整数键每星缺省 100、rate 键保持 1", () => {
  assert.equal(defaultStarValueOfAttrKey("maxHp"), 100);
  assert.equal(defaultStarValueOfAttrKey("hpRecover"), 100);
  assert.equal(defaultStarValueOfAttrKey("critRate"), 1);
  assert.equal(defaultStarValueOfAttrKey("critDamage"), 1);
  assert.equal(defaultStarValueOfAttrKey("defIgnore"), 1);
});
ok("新建卡按品质选默认属性、星级规则按属性类型选缺省值", () => {
  assert.match(gameConfigService, /dto\.attrKey \?\? defaultAttrKeyOfQuality\(quality\)/);
  assert.match(gameConfigService, /dto\.attrValue \?\? defaultStarValueOfAttrKey\(attrKey\)/);
});
console.log("\n管理端 1 星属性成长（#2199）");
ok("服务端放开 1 星规则创建/编辑（assertStarRange 下限 1）", () => {
  assert.match(gameConfigService, /targetStar < 1 \|\| targetStar > maxStar/);
  assert.match(gameConfigService, /目标星级必须是 1 ~ \$\{maxStar\}/);
});
ok("管理端表格与一键补齐从 1 星起（而非 2 星）", () => {
  const targets = [...adminCardsPage.matchAll(/Math\.max\(0, card\.maxStar\)/g)];
  assert.ok(targets.length >= 2, `表格与 fillMissingStars 两处都从 1 星起，实际 ${targets.length} 处`);
  assert.match(adminCardsPage, /持有即享 · 1 星/);
  assert.match(adminCardsPage, /删掉后只持有 1 张卡的玩家将不再获得这份属性/);
});
ok("累计加成注释含 1 星、一键补齐缺省按属性类型", () => {
  assert.match(adminCardsPage, /1\.\.targetStar 每一星的 attrValue 相加（含 1 星持有即享）/);
  assert.match(adminCardsPage, /isRate \? 1 : 100/);
});

ok("1 星规则迁移脚本：补 target_star=1、按属性类型定值、重算老号并提示在线号需 API 刷新", () => {
  assert.match(star1Script, /target_star = 1/);
  assert.match(star1Script, /RATE_KEYS\.has\(card\.attr_key\) \? RATE_STAR_VALUE : INT_STAR_VALUE/);
  assert.match(star1Script, /computeCardAttributes\(held, configs, rules, thresholds\)/);
  assert.match(star1Script, /在线角色的内存快照会定期把旧 cardAttributes 写回/);
});
ok("管理端品质映射与服务端同源（防前端漂移）", () => {
  assert.match(adminCardsPage, /1: "maxHp", 2: "hpRecover", 3: "critRate", 4: "critDamage", 5: "defIgnore"/);
  assert.match(adminCardsPage, /QUALITY_ATTR\[quality\] \?\? "maxHp"/);
});
ok("迁移脚本三件事：改 attr_key / 改 attr_value / 重算持卡角色存档", () => {
  assert.match(migrateScript, /QUALITY_ATTR = \{ 1: "maxHp"/);
  assert.match(migrateScript, /INT_STAR_VALUE = 100/);
  assert.match(migrateScript, /computeCardAttributes\(held, cfgForFn, rulesForFn, thForFn\)/);
  assert.match(migrateScript, /UPDATE roles SET data/);
});

console.log(`\n✅ 卡片累积属性：${passed} 项全部通过`);
