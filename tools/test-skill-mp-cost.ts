/**
 * 技能「按等级蓝耗」的单测（#1684）
 *
 * 跑法：`node --experimental-strip-types tools/test-skill-mp-cost.ts`（`make ci-static` 会带上）
 *
 * 这一份盯的是**不会报错、只会悄悄错**的几处：
 *
 * 1. **落库是 TEXT、调用方手里是数组**：`Array.isArray("[]")` 为假 —— 少了这一步解析，
 *    「配了按等级蓝耗」被当成「没配」= 0，技能全等级免费。
 * 2. **脏值不能变成 0**：0 在这一列里的语义是「不消耗法力」。`Number(null)` / `Number("")`
 *    都是 0 —— 一格脏数据被读成 0 = 这个技能永远不缺蓝。宁可丢掉这一档。
 * 3. **越档取最后一档**：最后一档通常是最贵的；取 0 等于让越档出手**免费**。
 * 4. **单值已下线**：`skills.mp_cost` 删了，存量由启动迁移搬进第 1 档 ——
 *    迁移漏一天，线上就是「全部技能免费」。所以下面还盯着建表 / 迁移 / 删列三处源码。
 * 5. **两端取档规则逐条一致**：客户端 `configs/skill.mpCostOf` 是另一份实现（Cocos 工程
 *    不引服务端代码），它只用于释放前预判与提示 —— 对不上时玩家看到「30 蓝」实际扣 20。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  mpCostLevelCountOf,
  mpCostOf,
  parseMpCostsJson,
  serializeMpCosts,
  SKILL_MP_COST_LIMIT,
  SKILL_MP_COST_MAX_LEVELS,
} from "../server/src/common/constants/skill-mp-cost.ts";

let passed = 0;

function check(condition: boolean, label: string, extra?: unknown): void {
  if (condition) {
    passed += 1;
    return;
  }
  console.error(`FAIL：${label}${extra === undefined ? "" : `（实际：${JSON.stringify(extra)}）`}`);
  process.exit(1);
}

/** 读仓库里的源文件（源码守点用；路径相对仓库根，与其它 tools/test-*.ts 同口径） */
function read(relative: string): string {
  const file = path.join(process.cwd(), relative);
  assert.ok(fs.existsSync(file), `源文件不存在：${relative}`);
  return fs.readFileSync(file, "utf8");
}

//#region 一、解析：落库 TEXT 与 DTO 数组两种形态都要吃

check(parseMpCostsJson("[30,20,10]").join(",") === "30,20,10", '落库的 TEXT（"[30,20,10]"）能读成数组', parseMpCostsJson("[30,20,10]"));
check(parseMpCostsJson([30, 20, 10]).join(",") === "30,20,10", "DTO 里已经是数组时原样读", parseMpCostsJson([30, 20, 10]));
check(parseMpCostsJson("[]").length === 0, '"[]" = 没配（= 0，不消耗法力）', parseMpCostsJson("[]"));
check(parseMpCostsJson("").length === 0, "空串当没配（DEFAULT '[]'，但老库可能是 ''）", parseMpCostsJson(""));
check(parseMpCostsJson("{坏 JSON").length === 0, "坏 JSON → 空数组（不抛错：这条路径在出手热路径上）");
check(parseMpCostsJson(null).length === 0, "null → 空数组");
check(parseMpCostsJson(undefined).length === 0, "undefined → 空数组");
check(parseMpCostsJson('{"a":1}').length === 0, "是对象不是数组 → 空数组");
check(parseMpCostsJson(30).length === 0, "裸数字（不是数组）→ 空数组");

// 单档坏值逐个丢、不裁长度
check(parseMpCostsJson("[30,-1,10]").join(",") === "30,10", "负数那一档丢掉", parseMpCostsJson("[30,-1,10]"));
check(
  parseMpCostsJson(`[30,${SKILL_MP_COST_LIMIT + 1},10]`).join(",") === "30,10",
  `超过 ${SKILL_MP_COST_LIMIT} 点的那一档丢掉`,
  parseMpCostsJson(`[30,${SKILL_MP_COST_LIMIT + 1},10]`),
);
check(parseMpCostsJson(`[30,${SKILL_MP_COST_LIMIT}]`).length === 2, `${SKILL_MP_COST_LIMIT} 点本身是合法的（闭区间）`);
check(parseMpCostsJson("[30,0,10]").join(",") === "30,0,10", "0 是合法值（该级不耗蓝），不能当脏值丢掉", parseMpCostsJson("[30,0,10]"));
check(parseMpCostsJson('[30,"20",10]').join(",") === "30,20,10", '数字字符串（"20"）能吃（手工改库的形态）', parseMpCostsJson('[30,"20",10]'));
check(parseMpCostsJson("[30,3.7]").join(",") === "30,3", "小数取整（向下，不四舍五入）", parseMpCostsJson("[30,3.7]"));

// 这几个是「脏值变 0 = 永远不缺蓝」的入口：必须是丢掉，而不是读成 0
check(parseMpCostsJson("[30,null,10]").join(",") === "30,10", "null 那一档丢掉（读成 0 就是免费）", parseMpCostsJson("[30,null,10]"));
check(parseMpCostsJson('[30,"",10]').join(",") === "30,10", "空串那一档丢掉（Number('') = 0）", parseMpCostsJson('[30,"",10]'));
check(parseMpCostsJson("[30,true,10]").join(",") === "30,10", "布尔那一档丢掉（Number(true) = 1）", parseMpCostsJson("[30,true,10]"));
check(parseMpCostsJson('[30,"abc",10]').join(",") === "30,10", "非数字字符串那一档丢掉", parseMpCostsJson('[30,"abc",10]'));

//#endregion

//#region 二、落库压缩：写进去的和读出来的同一套夹取

check(serializeMpCosts([30, 20, 10]) === "[30,20,10]", "正常数组压成 JSON 文本", serializeMpCosts([30, 20, 10]));
check(serializeMpCosts([30, -1, 10]) === "[30,10]", "写侧同样丢掉负数档", serializeMpCosts([30, -1, 10]));
check(serializeMpCosts(undefined) === "[]", "没传 → '[]'（= 0，不消耗）", serializeMpCosts(undefined));
check(serializeMpCosts("坏值") === "[]", "不是数组 → '[]'", serializeMpCosts("坏值"));
check(serializeMpCosts([]) === "[]", "空数组 → '[]'", serializeMpCosts([]));

const roundTrip = [30, 0, 15];
check(
  parseMpCostsJson(serializeMpCosts(roundTrip)).join(",") === roundTrip.join(","),
  "写进去再读出来逐档一致（含 0）",
  parseMpCostsJson(serializeMpCosts(roundTrip)),
);

//#endregion

//#region 三、取档：空表 = 0（单值已下线），越档取最后一档

check(mpCostOf({ mpCosts: "[]" }, 3) === 0, "表空 → 0（#1684 起不再回落到单值：那一列已经删了）", mpCostOf({ mpCosts: "[]" }, 3));
check(mpCostOf({}, 1) === 0, "连 mpCosts 键都没有 → 0（不抛错）", mpCostOf({}, 1));
check(mpCostOf(null, 1) === 0, "skill 为 null → 0", mpCostOf(null, 1));
check(mpCostOf({ mpCosts: "[30,20,10]" }, 1) === 30, "第 1 级取第 1 档", mpCostOf({ mpCosts: "[30,20,10]" }, 1));
check(mpCostOf({ mpCosts: "[30,20,10]" }, 3) === 10, "第 3 级取第 3 档", mpCostOf({ mpCosts: "[30,20,10]" }, 3));
check(mpCostOf({ mpCosts: "[30,20,10]" }, 9) === 10, "等级超出档数 → 取最后一档（不是 0：0 就是免费）", mpCostOf({ mpCosts: "[30,20,10]" }, 9));
check(mpCostOf({ mpCosts: "[30,20,10]" }, 0) === 30, "等级 0 → 按 1 级（第一档）", mpCostOf({ mpCosts: "[30,20,10]" }, 0));
check(mpCostOf({ mpCosts: "[30,20,10]" }, -5) === 30, "负等级 → 按 1 级", mpCostOf({ mpCosts: "[30,20,10]" }, -5));
check(mpCostOf({ mpCosts: "[30,20,10]" }, Number.NaN) === 30, "NaN 等级 → 按 1 级", mpCostOf({ mpCosts: "[30,20,10]" }, Number.NaN));
check(mpCostOf({ mpCosts: "[30,20,10]" }, 2.9) === 20, "小数等级向下取整（2.9 → 第 2 档）", mpCostOf({ mpCosts: "[30,20,10]" }, 2.9));
check(mpCostOf({ mpCosts: "[30,0,10]" }, 2) === 0, "某一档配 0 = 该级不耗蓝（合法语义）", mpCostOf({ mpCosts: "[30,0,10]" }, 2));
check(mpCostOf({ mpCosts: [30, 20, 10] }, 2) === 20, "DTO 的数组形态同样能取档", mpCostOf({ mpCosts: [30, 20, 10] }, 2));

//#endregion

//#region 四、档数：喂给等级上限，不参与取档

check(mpCostLevelCountOf({ mpCosts: "[30,20,10]" }) === 3, "3 档 → 3", mpCostLevelCountOf({ mpCosts: "[30,20,10]" }));
check(mpCostLevelCountOf({ mpCosts: [30] }) === 1, "数组形态同样算 1 档", mpCostLevelCountOf({ mpCosts: [30] }));
check(mpCostLevelCountOf({}) === 0, "没有这一列 → 0（不参与等级上限）", mpCostLevelCountOf({}));
check(mpCostLevelCountOf(null) === 0, "skill 为 null → 0", mpCostLevelCountOf(null));
check(SKILL_MP_COST_MAX_LEVELS >= 50, "档数上限至少覆盖现有技能等级量级", SKILL_MP_COST_MAX_LEVELS);

//#endregion

//#region 五、接起来的几处（改一处漏三处也是「不报错的错」）

const databaseSource = read("server/src/database/database.service.ts");
check(/mp_costs\s+TEXT\s+NOT NULL DEFAULT '\[\]'/.test(databaseSource), "建表带 mp_costs 列且 DEFAULT '[]'");
check(/ensureColumn\(\s*"skills",\s*"mp_costs"/.test(databaseSource), "老库走 ensureColumn 补列（不加就整列读不到）");
check(
  !/^\s+cooldown\s+REAL\s+NOT NULL/m.test(databaseSource) && !/^\s+mp_cost\s+INTEGER\s+NOT NULL/m.test(databaseSource),
  "建表语句里不再有 cooldown / mp_cost 两列（#1684 下线）",
);
check(
  /private migrateSkillLevelTiers\(\)/.test(databaseSource),
  "有一次性迁移方法（把旧单值搬进第 1 档）",
);
check(
  /SET cooldowns = '\[' \|\| CAST\(cooldown AS TEXT\) \|\| '\]'/.test(databaseSource) &&
    /SET mp_costs = '\[' \|\| CAST\(mp_cost AS TEXT\) \|\| '\]'/.test(databaseSource),
  "迁移**无条件**把单值写成第 1 档（连 0 也写：运营要看到 Lv.1 这一行）",
);
check(
  /dropColumnIfExists\("skills", "cooldown"\)/.test(databaseSource) && /dropColumnIfExists\("skills", "mp_cost"\)/.test(databaseSource),
  "迁移后删掉两列（留着就是「管理端看不见、库里还在」）",
);

const repositorySource = read("server/src/database/repositories/skill.repository.ts");
check(/\[\s*"mp_costs",/.test(repositorySource), "SKILL_COLUMNS 里登记 mp_costs（漏了就是「管理端存了、读回来还是空」）");
check(!/\[\s*"mp_cost",/.test(repositorySource) && !/\[\s*"cooldown",/.test(repositorySource), "列登记里不再有单值两列");

const rowsSource = read("server/src/database/rows.ts");
check(/mp_costs:\s*string;/.test(rowsSource), "SkillRow 类型带 mp_costs（TEXT）");
check(!/mp_cost:\s*number;/.test(rowsSource), "SkillRow 不再有单值 mp_cost（有它就会有人继续往里写）");

const cacheSource = read("server/src/common/runtime-config-cache.ts");
check(
  /mpCosts:\s*parseMpCostsJson\(row\.mp_costs\)/.test(cacheSource),
  "运行时缓存里把 TEXT 解析成数组（闸门读的是缓存，漏了这一步就全等级免费）",
);

const guardSource = read("server/src/modules/realtime/cast-guard.service.ts");
check(/mpCostOf\(input\.skill,\s*skillLevelOf\(input\.roleData,\s*input\.skillId\)\)/.test(guardSource), "耗蓝闸门按等级取档");
check(!/Number\(input\.skill\.mpCost\)/.test(guardSource), "闸门里不再残留「单值蓝耗」的老写法");

const upgradeSource = read("server/src/common/utils/skill-upgrade.util.ts");
check(/mpCostLevels\?/.test(upgradeSource) && /Math\.max\(statusLevels, cooldownLevels, mpCostLevels\)/.test(upgradeSource), "等级上限把蓝耗档数也纳入（无系数时）");

const serviceSource = read("server/src/modules/game-config/game-config.service.ts");
check(/serializeMpCosts\(dto\.mpCosts\)/.test(serviceSource), "服务层把 DTO 的等级蓝耗压成 JSON 落库");

const adminSource = read("admin/src/pages/SkillsPage.tsx");
check(
  adminSource.includes('from "../../../server/src/common/constants/skill-mp-cost"'),
  "管理端**直引**服务端常量（单档限界不自己写一份）",
);
check(/mpCosts:\s*tierRows\.map\(\(row\) => Number\(row\.mpCost\)\)/.test(adminSource), "提交时带上 mpCosts（漏了就是「编辑别的字段把蓝耗清空」）");
check(/aria-label=\{`第 \$\{index \+ 1\} 级耗蓝`\}/.test(adminSource), "弹窗里有「第 N 级耗蓝」输入（一张表两列）");

const clientSkillSource = read("client/assets/configs/skill.ts");
check(/export function mpCostOf\(/.test(clientSkillSource), "客户端有一份取档实现（释放前预判与悬停提示用）");
check(
  /tiers\[Math\.min\(safeLevel,\s*tiers\.length\) - 1\]/.test(clientSkillSource),
  "客户端越档取最后一档，与服务端同一式",
);

const clientManagerSource = read("client/assets/ui/core/SkillManager.ts");
check(/mpCostOf\(config,\s*level\)/.test(clientManagerSource), "释放前按等级取蓝耗（不是 config.mpCost 单值）");
check(!/config\.mpCost\b/.test(clientManagerSource), "客户端释放路径不再读单值 mpCost");

//#endregion

console.log(`按等级蓝耗单测全绿（${passed} 条断言）`);
