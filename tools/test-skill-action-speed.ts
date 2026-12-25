/**
 * 技能「按等级的动作速度」单测（#2389）
 *
 * 跑法：`node --experimental-strip-types --no-warnings tools/test-skill-action-speed.ts`
 * （`make admin-test` 自动包含 `tools/test-*.ts`）
 *
 * 盯的是「配错了不报错、只是动作播得不对」的几处：
 * 1. 落库 TEXT / DTO 数组两种形态都要能读；坏 JSON / 空值 → 空数组（全部继承基础倍率）；
 * 2. 单档坏值（负数 / null / 空串 / 布尔 / 越上限）**补 0（继承）而不丢档** —— 丢掉会让后面等级
 *    的动作速度整体前移，配成「第 3 级变第 2 级」；
 * 3. 0 是合法值（该级继承角色基础倍率），> 上限不合法；
 * 4. 越档取最后一档、非法等级按 1 级，与冷却 / 蓝耗同一口径；
 * 5. 服务端接线：建表 / 补列 / SkillRow / 仓储列登记 / DTO / service 写入 / 管理端直引常量；
 * 6. 冷却闸门不读 action_speeds（纯演出，不影响能放多快）。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  actionSpeedOf,
  parseActionSpeedsJson,
  serializeActionSpeeds,
  SKILL_ACTION_SPEED_LIMIT,
  SKILL_ACTION_SPEED_MAX_LEVELS,
} from "../server/src/common/constants/skill-action-speed.ts";

let passed = 0;

function check(condition: boolean, label: string, extra?: unknown): void {
  if (condition) {
    passed += 1;
    return;
  }
  console.error(`FAIL：${label}${extra === undefined ? "" : `（实际：${JSON.stringify(extra)}）`}`);
  process.exit(1);
}

function read(relative: string): string {
  const file = path.join(process.cwd(), relative);
  assert.ok(fs.existsSync(file), `源文件不存在：${relative}`);
  return fs.readFileSync(file, "utf8");
}

//#region 一、解析：TEXT / 数组两种形态，坏值补 0 保下标

check(parseActionSpeedsJson("[4,6,8]").join(",") === "4,6,8", 'TEXT（"[4,6,8]"）读成数组', parseActionSpeedsJson("[4,6,8]"));
check(parseActionSpeedsJson([4, 6, 8]).join(",") === "4,6,8", "DTO 数组形态原样读", parseActionSpeedsJson([4, 6, 8]));
check(parseActionSpeedsJson("[]").length === 0, '"[]" = 全部继承（空数组）', parseActionSpeedsJson("[]"));
check(parseActionSpeedsJson("").length === 0, "空串当全部继承", parseActionSpeedsJson(""));
check(parseActionSpeedsJson("{坏 JSON").length === 0, "坏 JSON → 空数组（不抛错）");
check(parseActionSpeedsJson(null).length === 0, "null → 空数组");
check(parseActionSpeedsJson(undefined).length === 0, "undefined → 空数组");
check(parseActionSpeedsJson('{"a":1}').length === 0, "对象不是数组 → 空数组");
check(parseActionSpeedsJson(8).length === 0, "裸数字 → 空数组");
check(parseActionSpeedsJson("[4,0,8]").join(",") === "4,0,8", "0 是合法值（该级继承），不是脏值", parseActionSpeedsJson("[4,0,8]"));
check(parseActionSpeedsJson('[4,"6",8]').join(",") === "4,6,8", '数字字符串（"6"）能吃', parseActionSpeedsJson('[4,"6",8]'));

// 坏值补 0、位置不动：丢掉会让后面等级前移，配成「第 3 级变第 2 级」
check(parseActionSpeedsJson("[4,-2,8]").join(",") === "4,0,8", "负数补 0 且不丢档", parseActionSpeedsJson("[4,-2,8]"));
check(parseActionSpeedsJson("[4,null,8]").join(",") === "4,0,8", "null 补 0 且不丢档（不读成 0/丢档）", parseActionSpeedsJson("[4,null,8]"));
check(parseActionSpeedsJson('[4,"",8]').join(",") === "4,0,8", "空串补 0 且不丢档", parseActionSpeedsJson('[4,"",8]'));
check(parseActionSpeedsJson("[4,true,8]").join(",") === "4,0,8", "布尔不猜成 1，补 0", parseActionSpeedsJson("[4,true,8]"));
check(parseActionSpeedsJson("[4,0.5,8]").join(",") === "4,0.5,8", "小数轮/秒合法（如 2.5 轮/秒 = 0.4 秒）", parseActionSpeedsJson("[4,0.5,8]"));

//#endregion

//#region 二、上下限与序列化

check(
  parseActionSpeedsJson(`[4,${SKILL_ACTION_SPEED_LIMIT},8]`).join(",") === `4,${SKILL_ACTION_SPEED_LIMIT},8`,
  `上限 ${SKILL_ACTION_SPEED_LIMIT} 本身合法（闭区间）`,
);
check(
  parseActionSpeedsJson(`[4,${SKILL_ACTION_SPEED_LIMIT + 1},8]`).join(",") === "4,0,8",
  `超过 ${SKILL_ACTION_SPEED_LIMIT} 的那一档补 0（继承）`,
  parseActionSpeedsJson(`[4,${SKILL_ACTION_SPEED_LIMIT + 1},8]`),
);
// JSON 数字溢出（1e999 → Infinity）与数字字符串 "Infinity" 都要补 0，不能落进库连累整行
check(parseActionSpeedsJson("[4,1e999,8]").join(",") === "4,0,8", "溢出成 Infinity 的数字补 0 且不丢档", parseActionSpeedsJson("[4,1e999,8]"));
check(parseActionSpeedsJson('[4,"Infinity",8]').join(",") === "4,0,8", '数字字符串 "Infinity" 补 0', parseActionSpeedsJson('[4,"Infinity",8]'));
check(serializeActionSpeeds([4, 6, 8]) === "[4,6,8]", "正常数组落库", serializeActionSpeeds([4, 6, 8]));
check(serializeActionSpeeds([4, -1, 8]) === "[4,0,8]", "写侧同样坏值补 0（写读同一套夹取）", serializeActionSpeeds([4, -1, 8]));
check(serializeActionSpeeds(undefined) === "[]", "不传 → '[]'（全部继承）", serializeActionSpeeds(undefined));
check(serializeActionSpeeds("坏值") === "[]", "不是数组 → '[]'", serializeActionSpeeds("坏值"));
check(serializeActionSpeeds([4, 0, 8]) === "[4,0,8]", "0 照写（继承）", serializeActionSpeeds([4, 0, 8]));

const roundTrip = [4, 0, 6.5, SKILL_ACTION_SPEED_LIMIT];
check(
  parseActionSpeedsJson(serializeActionSpeeds(roundTrip)).join(",") === roundTrip.join(","),
  "写进去再读出来逐档一致",
);

//#endregion

//#region 三、取档：空表 = 0（继承），越档取最后一档

check(actionSpeedOf({ actionSpeeds: "[]" }, 1) === 0, "空表 → 0（继承角色基础倍率）", actionSpeedOf({ actionSpeeds: "[]" }, 1));
check(actionSpeedOf({}, 1) === 0, "没有 actionSpeeds 键 → 0（不抛错）", actionSpeedOf({}, 1));
check(actionSpeedOf(null, 1) === 0, "skill 为 null → 0", actionSpeedOf(null, 1));
check(actionSpeedOf({ actionSpeeds: "[4,6,8]" }, 2) === 6, "第 2 级取第 2 档", actionSpeedOf({ actionSpeeds: "[4,6,8]" }, 2));
check(actionSpeedOf({ actionSpeeds: "[4,6,8]" }, 9) === 8, "等级超出档数取最后一档", actionSpeedOf({ actionSpeeds: "[4,6,8]" }, 9));
check(actionSpeedOf({ actionSpeeds: "[4,6,8]" }, 0) === 4, "等级 0 → 按 1 级", actionSpeedOf({ actionSpeeds: "[4,6,8]" }, 0));
check(actionSpeedOf({ actionSpeeds: "[4,6,8]" }, -5) === 4, "负等级 → 按 1 级", actionSpeedOf({ actionSpeeds: "[4,6,8]" }, -5));
check(actionSpeedOf({ actionSpeeds: "[4,6,8]" }, Number.NaN) === 4, "NaN 等级 → 按 1 级", actionSpeedOf({ actionSpeeds: "[4,6,8]" }, Number.NaN));
check(actionSpeedOf({ actionSpeeds: "[4,6,8]" }, 2.9) === 6, "小数等级向下取整", actionSpeedOf({ actionSpeeds: "[4,6,8]" }, 2.9));
check(actionSpeedOf({ actionSpeeds: "[4,0,8]" }, 2) === 0, "某一档 0 = 该级继承（合法语义）", actionSpeedOf({ actionSpeeds: "[4,0,8]" }, 2));
check(actionSpeedOf({ actionSpeeds: [4, 6, 8] }, 3) === 8, "DTO 数组形态同样能取档", actionSpeedOf({ actionSpeeds: [4, 6, 8] }, 3));
check(actionSpeedOf({ actionSpeeds: "[4,null,8]" }, 2) === 0, "坏档补 0 后仍占位（第 3 档还是第 3 档）", actionSpeedOf({ actionSpeeds: "[4,null,8]" }, 3));

//#endregion

//#region 四、服务端接线（改一处漏三处都是「不报错的错」）

const databaseSource = read("server/src/database/database.service.ts");
check(/action_speeds\s+TEXT\s+NOT NULL DEFAULT '\[\]'/.test(databaseSource), "建表带 action_speeds 列且 DEFAULT '[]'");
check(/ensureColumn\(\s*"skills",\s*"action_speeds"/.test(databaseSource), "老库走 ensureColumn 补列");

const repositorySource = read("server/src/database/repositories/skill.repository.ts");
check(/\[\s*"action_speeds",\s*\(row\) => row\.action_speeds\]/.test(repositorySource), "SKILL_COLUMNS 登记 action_speeds（漏了 = 管理端存了读回来还是空）");

const rowsSource = read("server/src/database/rows.ts");
check(/action_speeds:\s*string;/.test(rowsSource), "SkillRow 带 action_speeds（TEXT）");

const dtoSource = read("server/src/modules/game-config/dto/skill.dto.ts");
check(/dto\.actionSpeeds = parseActionSpeedsJson\(row\.action_speeds\)/.test(dtoSource), "SkillDto.from 解析 action_speeds");
check(/actionSpeeds\??:\s*number\[\];/.test(dtoSource), "DTO 声明 actionSpeeds 数组");
check(
  /@ArrayMaxSize\(SKILL_ACTION_SPEED_MAX_LEVELS/.test(dtoSource) &&
    /@Max\(SKILL_ACTION_SPEED_LIMIT, \{ each: true/.test(dtoSource),
  "DTO 入口按共享常量校验档数与单档上限（不写裸数字）",
);
check(SKILL_ACTION_SPEED_MAX_LEVELS === 50, "档数上限 50（与冷却 / 蓝耗同量级）");
check(SKILL_ACTION_SPEED_LIMIT === 20, "单档上限 20 轮/秒（50ms/段，低于一个渲染帧就没法看动作了）");

const serviceSource = read("server/src/modules/game-config/game-config.service.ts");
check(
  /if \(dto\.actionSpeeds !== undefined\) next\.action_speeds = serializeActionSpeeds\(dto\.actionSpeeds\)/.test(serviceSource),
  "updateSkill 写入 action_speeds（不传 = 不改；传 [] = 全部继承）",
);
check(
  /action_speeds: serializeActionSpeeds\(dto\.actionSpeeds\),/.test(serviceSource),
  "createSkill 建行写入 action_speeds",
);
check(
  !/row\.action_speeds\s*=/.test(serviceSource.slice(serviceSource.indexOf("private normalizeBasicAttack("), serviceSource.indexOf("private assertSingleBasicAttack("))),
  "基础攻击归一不动动作速度（纯演出项，允许给普攻单独调快慢）",
);

const guardSource = read("server/src/modules/realtime/cast-guard.service.ts");
check(!/actionSpeed|action_speeds/.test(guardSource), "冷却 / 施法闸门不读动作速度（纯演出，不影响多久能再放）");

const adminPageSource = read("admin/src/pages/SkillsPage.tsx");
check(
  adminPageSource.includes('from "../../../server/src/common/constants/skill-action-speed"'),
  "管理端直引服务端常量（不另写数字）",
);
check(
  /actionSpeeds: tierRows\.map\(\(row\) => \(row\.actionSpeed\.trim\(\) === "" \? 0 : Number\(row\.actionSpeed\)\)\)/.test(adminPageSource),
  "技能页从同一份等级表提交 actionSpeeds（留空 = 0 = 继承）",
);

//#endregion

console.log(`技能动作速度单测全绿（${passed} 条断言）`);
