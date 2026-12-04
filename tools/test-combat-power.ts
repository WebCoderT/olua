/**
 * 战斗力计算的单测（2026-12-04 Q1~Q5）
 *
 * 跑法：`node --experimental-strip-types tools/test-combat-power.ts`（`make admin-test` 会带上）
 *
 * 这一份盯的是「不会报错、只会悄悄错」的几处：
 * 1. **所有属性全部计入**（Q2）：单值（含 hpRecover / maxMp / 暴击两项）与六项区间
 *    都按权重求和，漏一项就是「配了权重但不生效」；
 * 2. **区间取两端之和、单值取本身**：写反会让战力翻倍或减半，且没有报错；
 * 3. **不保留小数**（Q5）：整体 floor，负数夹 0；
 * 4. **未知键跳过**：权重表多一行未登记属性不该静默参与求和；
 * 5. **配置快照对齐**：`config-sync.sql` 必须有 11 行权重，否则新库导入后新属性权重为 0。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  COMBAT_RANGE_KEYS,
  COMBAT_SINGLE_KEYS,
  computeCombatPower,
} from "../server/src/common/utils/combat-power.util.ts";

let passed = 0;

function check(condition: boolean, label: string, extra?: unknown): void {
  if (condition) {
    passed += 1;
    return;
  }
  console.error(`FAIL：${label}${extra === undefined ? "" : `（实际：${JSON.stringify(extra)}）`}`);
  process.exit(1);
}

//#region 一、key 集合：11 项 = 5 单值 + 6 区间
check(COMBAT_SINGLE_KEYS.length === 5, "单值属性 5 项", COMBAT_SINGLE_KEYS);
check(COMBAT_RANGE_KEYS.length === 6, "区间属性 6 项", COMBAT_RANGE_KEYS);
check(
  [...COMBAT_SINGLE_KEYS, ...COMBAT_RANGE_KEYS].length ===
    new Set([...COMBAT_SINGLE_KEYS, ...COMBAT_RANGE_KEYS]).size,
  "11 项 key 无重复",
);
//#endregion

//#region 二、单值 / 区间分流 + floor
const full = {
  maxHp: 100,
  hpRecover: 10,
  maxMp: 50,
  critRate: 0.05,
  critDamage: 1.5,
  physicalAttack: [10, 20] as [number, number],
  magicAttack: [1, 2] as [number, number],
  taoistAttack: [1, 2] as [number, number],
  physicalDefense: [3, 4] as [number, number],
  magicDefense: [1, 1] as [number, number],
  taoistDefense: [1, 1] as [number, number],
};

// 每项权重都给 1：单值直接相加，区间取两端之和
const allOne: Record<string, number> = {};
for (const key of [...COMBAT_SINGLE_KEYS, ...COMBAT_RANGE_KEYS]) allOne[key] = 1;
// 单值和：100 + 10 + 50 + 0.05 + 1.5 = 161.55
// 区间和：(10+20)+(1+2)+(1+2)+(3+4)+(1+1)+(1+1) = 47
// 合计 208.55 → floor 208
check(computeCombatPower(full, allOne) === 208, "全 1 权重：单值+区间两端之和，floor", computeCombatPower(full, allOne));

// 只保留 hpRecover：确认 Q2 新增的单值项真的参与（漏接就成了 0）
check(computeCombatPower(full, { hpRecover: 2 }) === 20, "hpRecover 单独计入", computeCombatPower(full, { hpRecover: 2 }));
// 只保留 critRate：0.05 × 100 = 5，小数权重不丢
check(computeCombatPower(full, { critRate: 100 }) === 5, "critRate 小数计入", computeCombatPower(full, { critRate: 100 }));
// 只保留 maxMp：50 × 2 = 100
check(computeCombatPower(full, { maxMp: 2 }) === 100, "maxMp 单独计入", computeCombatPower(full, { maxMp: 2 }));
//#endregion

//#region 三、未知键跳过 + 脏值兜底 + 上限夹取
check(computeCombatPower(full, { notAnAttribute: 999, maxHp: 1 }) === 100, "未知权重键跳过", computeCombatPower(full, { notAnAttribute: 999, maxHp: 1 }));
check(computeCombatPower(full, { maxHp: 1.5 }) === 150, "权重两位小数可用", computeCombatPower(full, { maxHp: 1.5 }));
check(computeCombatPower(full, { maxHp: -3 }) === 0, "负权重跳过 + 负数夹 0", computeCombatPower(full, { maxHp: -3 }));
const dirty = { ...full, maxHp: Number.NaN, physicalAttack: [1, 2, 3] as number[] };
check(computeCombatPower(dirty, { maxHp: 1, physicalAttack: 1 }) === 3, "脏单值按 0 / 区间取前两端", computeCombatPower(dirty, { maxHp: 1, physicalAttack: 1 }));
//#endregion

//#region 四、配置快照 = 11 行权重（新库导入后新属性才有倍率）
const snapshotPath = path.join(process.cwd(), "server", "data", "config-sync.sql");
const snapshot = fs.readFileSync(snapshotPath, "utf8");
for (const key of [...COMBAT_SINGLE_KEYS, ...COMBAT_RANGE_KEYS]) {
  check(
    snapshot.includes(`INSERT INTO "combat_weights" ("key", "updated_at", "weight") VALUES ('${key}',`),
    `配置快照含权重行 ${key}`,
  );
}
check(snapshot.includes("combat_weights=11,"), "配置快照 counts 声明 combat_weights=11");
//#endregion

console.log(`战斗力计算单测通过：${passed} 条`);
