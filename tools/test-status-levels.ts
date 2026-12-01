/**
 * 状态「按等级属性调整」的单测（#1674 / #1713）
 *
 * 跑法：`node --experimental-strip-types tools/test-status-levels.ts`（`make admin-test` 会带上）
 *
 * 这一份盯的是**不会报错、只会悄悄错**的五处：
 *
 * 1. **11 项的 key 顺序 / 名字**：服务端 `STATUS_LEVEL_RATIO_KEYS`、管理端表格列、
 *    落库 JSON 三处必须同一套。名字写错（`physicalAttack` 写成 `physical_atk`）不会报错 ——
 *    那一项就是永远不生效，面板上少 5% 攻击没人看得出来。
 * 2. **脏数据兜底**：坏 JSON / 非数组 / 某格是字符串 / 超限 —— 一格坏不该让整张表失效，
 *    也不该让读取方抛错（结算热路径）。
 * 3. **越档取最后一档**：状态技能的等级上限由档数决定，但「升级」与「挂状态」是两条时序，
 *    客户端可能拿着旧等级发一次出手。取最后一档 = 多给一点；取 0 = 盾突然变薄（致命）。
 * 4. **相乘**：倍率 1.1 与 1.05 同时挂着必须是 1.155。写成相加（2.15）在单条状态时看不出来。
 * 5. **夹取**：极小倍率把血上限乘成 0 / 暴击率超过 1 / 暴伤低于 1 —— 每一条都会让战斗
 *    出现「必爆」「必不爆」「上限 0」这类怪事，而配置页面上一切正常。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  accumulateStatusRatios,
  applyStatusRatios,
  isNeutralRatios,
  NO_STATUS_RATIOS,
  parseStatusLevelsJson,
  STATUS_LEVEL_RATIO_KEYS,
  STATUS_LEVEL_RATIO_LIMIT,
  statusLevelRatioOf,
} from "../server/src/common/constants/status-level-ratio.ts";
import { skillMaxLevelOf } from "../server/src/common/utils/skill-upgrade.util.ts";

let passed = 0;

function check(condition: boolean, label: string, extra?: unknown): void {
  if (condition) {
    passed += 1;
    return;
  }
  console.error(`FAIL：${label}${extra === undefined ? "" : `（实际：${JSON.stringify(extra)}）`}`);
  process.exit(1);
}

const ADMIN_PAGE = path.join(process.cwd(), "admin", "src", "pages", "StatusesPage.tsx");

//#region 一、11 项 key：服务端 / 管理端 / 落库同一套

check(STATUS_LEVEL_RATIO_KEYS.length === 11, "一共 11 项（八项面板 + 暴击率 / 暴击倍率 / 回血）", STATUS_LEVEL_RATIO_KEYS.length);
check(
  ["maxHp", "maxMp", "physicalAttack", "magicAttack", "taoistAttack", "physicalDefense", "magicDefense", "taoistDefense", "critRate", "critDamage", "hpRecover"].every(
    (key) => (STATUS_LEVEL_RATIO_KEYS as readonly string[]).includes(key),
  ),
  "11 项的名字与设计一致（改名字要同时改管理端表格与文档）",
  STATUS_LEVEL_RATIO_KEYS,
);

// 管理端表格的 key 列表必须逐项一致且同序：两边各自排一次，界面就会出现
// 「第 3 列写着魔攻、实际存进物攻」这种自解释不了的错
const adminSource = fs.readFileSync(ADMIN_PAGE, "utf8");
const adminKeys = [...adminSource.matchAll(/\{\s*key:\s*"([A-Za-z]+)",\s*label:/g)].map((match) => match[1]);
check(adminKeys.length === 11, "管理端状态页的 RATIO_FIELDS 也是 11 项", adminKeys);
check(
  adminKeys.join(",") === STATUS_LEVEL_RATIO_KEYS.join(","),
  "管理端表格的列顺序与服务端 key 顺序逐项一致",
  { admin: adminKeys, server: [...STATUS_LEVEL_RATIO_KEYS] },
);
check(adminSource.includes("const RATIO_LIMIT = 10"), "管理端倍率上限与服务端的 10 同值", STATUS_LEVEL_RATIO_LIMIT);

//#endregion

//#region 二、解析：脏数据不炸、坏格只丢该格

check(parseStatusLevelsJson("").length === 0, "空串按空表");
check(parseStatusLevelsJson("不是 JSON").length === 0, "坏 JSON 按空表");
check(parseStatusLevelsJson("{}").length === 0, "对象（不是数组）按空表");
check(parseStatusLevelsJson("null").length === 0, "null 按空表");

const parsed = parseStatusLevelsJson(
  JSON.stringify([
    { maxHp: 1.1, physicalAttack: 1.05 },
    { maxHp: "1.2", magicDefense: 0.9, hpRecover: 0 },
    { critRate: 1.5, taotistAttack: 0.4, maxMp: -1 },
  ]),
);
check(parsed.length === 3, "档数 = 数组长度（不裁不补）", parsed.length);
check(parsed[0].maxHp === 1.1 && parsed[0].physicalAttack === 1.05, "正常倍率原样读出（1.1 = ×1.1）", parsed[0]);
check(parsed[1].maxHp === undefined, "非数值的格子丢掉（不猜、不按 1 参与）", parsed[1]);
check(parsed[1].magicDefense === 0.9, "同一档里其它合法格子保留（小于 1 = 降低）", parsed[1]);
check(parsed[1].hpRecover === undefined, "值为 0 的格子不写（0 = 不参与，省出来的 JSON 更短）", parsed[1]);
check(parsed[2].taotistAttack === undefined, "拼错的 key 被忽略（不会偷偷变成第 12 项）", parsed[2]);
check(parsed[2].maxMp === undefined, "负数倍率丢掉（降低用 0~1，不用负数）", parsed[2]);

const overLimit = parseStatusLevelsJson(JSON.stringify([{ maxHp: STATUS_LEVEL_RATIO_LIMIT, critDamage: STATUS_LEVEL_RATIO_LIMIT + 0.01 }]));
check(overLimit[0].maxHp === STATUS_LEVEL_RATIO_LIMIT, "正好等于上限的保留（10 倍仍是合法语义）", overLimit[0]);
check(overLimit[0].critDamage === undefined, "超限的格子丢掉（再大就不是「调整」了）", overLimit[0]);

//#endregion

//#region 三、取档：超出取最后一档，0 / 负数 / 小数按第 1 档

const levels = parseStatusLevelsJson(JSON.stringify([{ maxHp: 1.1 }, { maxHp: 1.2 }, { maxHp: 1.3 }]));
check(statusLevelRatioOf(levels, 1).maxHp === 1.1, "1 级取第 1 档");
check(statusLevelRatioOf(levels, 3).maxHp === 1.3, "3 级取第 3 档");
check(statusLevelRatioOf(levels, 9).maxHp === 1.3, "超出档数取最后一档（不按 1 算）");
check(statusLevelRatioOf(levels, 0).maxHp === 1.1, "skill_level = 0（老行 / 怪物挂的）按第 1 档");
check(statusLevelRatioOf(levels, -5).maxHp === 1.1, "负数等级按第 1 档");
check(statusLevelRatioOf(levels, 2.7).maxHp === 1.2, "小数等级向下取整到第 2 档");
check(Object.keys(statusLevelRatioOf([], 1)).length === 0, "空表（没有等级曲线）返回空对象");

//#endregion

//#region 四、叠加：倍率相乘（不是相加）

const stacked = accumulateStatusRatios([{ maxHp: 1.1 }, { maxHp: 1.05 }]);
check(Math.abs(stacked.maxHp - 1.155) < 1e-9, "1.1 与 1.05 相乘 = 1.155（不是相加的 2.15）", stacked.maxHp);
const lowered = accumulateStatusRatios([{ physicalAttack: 1.2 }, { physicalAttack: 0.9 }]);
check(Math.abs(lowered.physicalAttack - 1.08) < 1e-9, "提高与降低相乘（1.2 × 0.9 = 1.08）", lowered.physicalAttack);
check(isNeutralRatios(NO_STATUS_RATIOS), "中性值判定为「没配」（快路径不乘）");
check(isNeutralRatios(accumulateStatusRatios([{}, null, undefined])), "空表 / null 叠加后仍是中性");
check(!isNeutralRatios(accumulateStatusRatios([{ hpRecover: 1.1 }])), "只有一项非 1 也算配了");
check(isNeutralRatios(accumulateStatusRatios([{ maxHp: -1 }, { maxHp: 0 }])), "负数与 0 都按「不参与」，不会把倍率乘成 0");

//#endregion

//#region 五、应用：区间两端同时乘 + 四处夹取

const baseAttributes = {
  maxHp: 1000,
  maxMp: 500,
  hpRecover: 10,
  physicalAttack: [100, 200] as [number, number],
  magicAttack: [50, 60] as [number, number],
  taoistAttack: [10, 20] as [number, number],
  physicalDefense: [30, 40] as [number, number],
  magicDefense: [25, 35] as [number, number],
  taoistDefense: [5, 15] as [number, number],
  critRate: 0.2,
  critDamage: 1.5,
  combat: 12345,
};

const scaled = applyStatusRatios(baseAttributes, accumulateStatusRatios([{ maxHp: 1.1, physicalAttack: 1.1, critRate: 1.5 }]));
check(scaled.maxHp === 1100, "血上限 ×1.1（1000 → 1100，不再额外 +1 变成 2100）", scaled.maxHp);
check(scaled.physicalAttack[0] === 110 && scaled.physicalAttack[1] === 220, "攻击区间**两端**同时乘（只乘最大值会反转）", scaled.physicalAttack);
check(Math.abs(scaled.critRate - 0.3) < 1e-9, "暴击率就是直接乘（0.2 ×1.5 = 0.3）", scaled.critRate);
check(scaled.combat === baseAttributes.combat, "战斗力原样透传（它是派生标量，不参与逐项乘法）", scaled.combat);
check(baseAttributes.maxHp === 1000 && baseAttributes.physicalAttack[1] === 200, "不改传入对象（纯函数）", baseAttributes);

const reduced = applyStatusRatios(baseAttributes, accumulateStatusRatios([{ maxHp: 0.5 }, { maxHp: 0.9 }]));
check(reduced.maxHp === 450, "降低倍率连乘（1000 ×0.5 ×0.9 = 450）", reduced.maxHp);

const clamped = applyStatusRatios(baseAttributes, accumulateStatusRatios([{ maxHp: 0.001, critRate: 9, critDamage: 0.1, hpRecover: 0.001, maxMp: 0.001 }]));
check(clamped.maxHp >= 1, "血上限被夹到 ≥ 1（极小倍率也不能把角色判死）", clamped.maxHp);
check(clamped.maxMp >= 1, "法上限同样夹到 ≥ 1", clamped.maxMp);
check(clamped.critRate === 1, "暴击率夹到 ≤ 1（9 倍不能变成「必爆」的口径漏洞）", clamped.critRate);
check(clamped.critDamage >= 1, "暴击倍率夹到 ≥ 1（0.1 倍等于把暴击机制废掉）", clamped.critDamage);
check(clamped.hpRecover === 0, "回血夹到 ≥ 0（极小倍率四舍五入归 0，不会变负）", clamped.hpRecover);

//#endregion

//#region 六、等级上限：有系数按系数档数，没系数才看状态 / 冷却档数

check(skillMaxLevelOf({ coefficients: new Array(11).fill({}) }) === 11, "只有系数：上限 = 系数档数（老口径不变）", skillMaxLevelOf({ coefficients: new Array(11).fill({}) }));
check(skillMaxLevelOf({ statusLevels: 5 }) === 5, "只有状态档数：状态技能也能升级（#1674 之前返回 0 = 升不了）", skillMaxLevelOf({ statusLevels: 5 }));
check(skillMaxLevelOf({ cooldownLevels: 4 }) === 4, "只有冷却档数：同样能升级（#1674 第二步）", skillMaxLevelOf({ cooldownLevels: 4 }));
check(
  skillMaxLevelOf({ statusLevels: 3, cooldownLevels: 6 }) === 6,
  "状态 + 冷却都配且没有系数：取最大（两处档位都是「第 N 级那一行」，配了就该练得到）",
  skillMaxLevelOf({ statusLevels: 3, cooldownLevels: 6 }),
);
check(
  skillMaxLevelOf({ coefficients: new Array(3).fill({}), statusLevels: 7, cooldownLevels: 9 }) === 3,
  "有系数就以系数为准：越档取不到倍率 = 出手被判 no_coefficient（花技能点把技能升坏），状态 / 冷却再长也不放行",
  skillMaxLevelOf({ coefficients: new Array(3).fill({}), statusLevels: 7, cooldownLevels: 9 }),
);
check(skillMaxLevelOf({ coefficients: [], statusLevels: 0 }) === 0, "两者都空 → 0（调用方据此报「没有可升档位」）");
check(skillMaxLevelOf({}) === 0, "什么都不传 → 0（不抛错）");
check(skillMaxLevelOf({ coefficients: "坏值", statusLevels: 2.9 }) === 2, "坏系数当 0、小数档数向下取整");

//#endregion

console.log(`状态按等级调整单测全绿（${passed} 条断言）`);
