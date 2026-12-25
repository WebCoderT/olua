/**
 * 技能升级的「角色累计等级条件」（2026-12-26）纯函数 + 全链路接线守点
 *
 * 跑法：`node --experimental-strip-types --disable-warning=ExperimentalWarning tools/test-skill-upgrade-level-req.ts`
 * （`make admin-test` 自动包含 `tools/test-*.ts`）
 *
 * 盯的口径：
 * 1. 纯函数：`parseUpgradeLevelReqsJson` / `serializeUpgradeLevelReqs` / `upgradeLevelReqOf`
 *    只保留 0~999 的整数、坏值补 0 不掉下标、越档取最后一档、空数组 = 不限；
 * 2. 服务端落库与读侧：建表列 + 启动补列 + 仓储登记 + 行类型 + 运行时缓存 + DTO + service；
 * 3. 升级闸门：`upgradeSkill` 按目标技能等级取条件、拿累计等级 `totalLevelOf` 判、报 20050
 *    并带 `details: { need, level }`；
 * 4. 管理端等级表新增「需角色等级」列：回填 / 校验 / 提交 / 加级复制；
 * 5. 客户端快照承接 `upgradeLevelReqs`，上限常量与服务端同值；
 * 6. `config-sync.sql` 的 `skills` 表带 `upgrade_level_reqs` 列。
 *
 * 改守点必反证：`audit` 的每个判据都对变异文本返回问题。
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  SKILL_UPGRADE_LEVEL_REQ_MAX,
  SKILL_UPGRADE_LEVEL_REQ_MAX_LEVELS,
  parseUpgradeLevelReqsJson,
  serializeUpgradeLevelReqs,
  upgradeLevelReqOf,
} from "../server/src/common/constants/skill-upgrade-level-req.ts";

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
  return fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
}

const stripComments = (source: string): string =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

//#region 一、纯函数

check(SKILL_UPGRADE_LEVEL_REQ_MAX_LEVELS === 50, "档数上限 = 50", SKILL_UPGRADE_LEVEL_REQ_MAX_LEVELS);
check(SKILL_UPGRADE_LEVEL_REQ_MAX === 999, "单档累计等级上限 = 999", SKILL_UPGRADE_LEVEL_REQ_MAX);

check(parseUpgradeLevelReqsJson("[]").length === 0, "空数组 → 空数组");
check(parseUpgradeLevelReqsJson(null).length === 0, "null → 空数组");
check(parseUpgradeLevelReqsJson("{bad").length === 0, "坏 JSON → 空数组");
check(parseUpgradeLevelReqsJson('["1", 10, 20]').join(",") === "1,10,20", "吃数字字符串且保留下标");
check(parseUpgradeLevelReqsJson("[0, 10, -1, 1000, 1.5, null, true, 20]").join(",") === "0,10,0,0,1,0,0,20", "坏值补 0 不丢下标");
check(serializeUpgradeLevelReqs([0, 10, 20]) === "[0,10,20]", "序列化合法值");
check(serializeUpgradeLevelReqs("bad") === "[]", "非数组 → '[]'");
check(serializeUpgradeLevelReqs([5, 1000, -2]) === "[5,0,0]", "序列化与解析同夹取");

check(upgradeLevelReqOf(null, 2) === 0, "空配置 → 不限（0）");
check(upgradeLevelReqOf({}, 2) === 0, "缺字段 → 不限（0）");
check(upgradeLevelReqOf({ upgradeLevelReqs: "[0,10,20]" }, 1) === 0, "Lv.1 不限");
check(upgradeLevelReqOf({ upgradeLevelReqs: "[0,10,20]" }, 2) === 10, "Lv.2 需累计 10 级");
check(upgradeLevelReqOf({ upgradeLevelReqs: "[0,10,20]" }, 3) === 20, "Lv.3 需累计 20 级");
check(upgradeLevelReqOf({ upgradeLevelReqs: "[0,10,20]" }, 11) === 20, "越档取最后一档（不会突然不限）");
check(upgradeLevelReqOf({ upgradeLevelReqs: [0, 10, 20] }, Number.NaN) === 0, "非法等级按 1 级");
//#endregion

//#region 二、源码接线判据

interface Sources {
  database: string;
  rows: string;
  repository: string;
  cache: string;
  dto: string;
  service: string;
  bizCode: string;
  roles: string;
  adminPage: string;
  clientTypes: string;
  clientConfig: string;
  configSyncSql: string;
}

const sources: Sources = {
  database: stripComments(read("server/src/database/database.service.ts")),
  rows: stripComments(read("server/src/database/rows.ts")),
  repository: stripComments(read("server/src/database/repositories/skill.repository.ts")),
  cache: stripComments(read("server/src/common/runtime-config-cache.ts")),
  dto: stripComments(read("server/src/modules/game-config/dto/skill.dto.ts")),
  service: stripComments(read("server/src/modules/game-config/game-config.service.ts")),
  bizCode: stripComments(read("server/src/common/constants/biz-code.ts")),
  roles: stripComments(read("server/src/modules/roles/roles.service.ts")),
  adminPage: stripComments(read("admin/src/pages/SkillsPage.tsx")),
  clientTypes: stripComments(read("client/assets/types/skill.ts")),
  clientConfig: stripComments(read("client/assets/configs/game-config.ts")),
  configSyncSql: read("server/data/config-sync.sql"),
};

function audit(s: Sources): string[] {
  const problems: string[] = [];
  if (!/upgrade_level_reqs\s+TEXT\s+NOT\s+NULL\s+DEFAULT\s+'\[\]'/.test(s.database)) {
    problems.push("建表缺 upgrade_level_reqs 列");
  }
  if (!/ensureColumn\("skills", "upgrade_level_reqs", "TEXT NOT NULL DEFAULT '\[\]'"\)/.test(s.database)) {
    problems.push("启动补列缺 upgrade_level_reqs");
  }
  if (!/upgrade_level_reqs: string;/.test(s.rows)) problems.push("SkillRow 缺 upgrade_level_reqs");
  if (!/\["upgrade_level_reqs", \(row\) => row\.upgrade_level_reqs\]/.test(s.repository)) {
    problems.push("仓储列清单漏登记 upgrade_level_reqs");
  }
  if (!/upgradeLevelReqs: parseUpgradeLevelReqsJson\(row\.upgrade_level_reqs\)/.test(s.cache)) {
    problems.push("运行时缓存未解析 upgradeLevelReqs");
  }
  if (!/dto\.upgradeLevelReqs = parseUpgradeLevelReqsJson\(row\.upgrade_level_reqs\)/.test(s.dto)) {
    problems.push("SkillDto.fromRow 未回填 upgradeLevelReqs");
  }
  if (!/@ArrayMaxSize\(SKILL_UPGRADE_LEVEL_REQ_MAX_LEVELS/.test(s.dto) || !/@Max\(SKILL_UPGRADE_LEVEL_REQ_MAX/.test(s.dto)) {
    problems.push("UpdateSkillDto 未按常量校验 upgradeLevelReqs");
  }
  if (!/if \(dto\.upgradeLevelReqs !== undefined\) next\.upgrade_level_reqs = serializeUpgradeLevelReqs\(dto\.upgradeLevelReqs\)/.test(s.service)) {
    problems.push("updateSkill 未落 upgrade_level_reqs");
  }
  if (!/upgrade_level_reqs: serializeUpgradeLevelReqs\(dto\.upgradeLevelReqs\)/.test(s.service)) {
    problems.push("createSkill 未写 upgrade_level_reqs 默认值");
  }
  if (!/SKILL_ROLE_LEVEL_NOT_ENOUGH: 20050/.test(s.bizCode)) {
    problems.push("BizCode 缺 SKILL_ROLE_LEVEL_NOT_ENOUGH(20050)");
  }
  if (!/upgradeLevelReqOf\(skill, toLevel\)/.test(s.roles)) {
    problems.push("upgradeSkill 未按目标技能等级取升级等级条件");
  }
  if (!/totalLevelOf\(existing\.level, existing\.reborn_offset\)/.test(s.roles)) {
    problems.push("升级等级条件未按累计等级判");
  }
  if (!/if \(requiredLevel > totalLevel\)[\s\S]{0,400}BizCode\.SKILL_ROLE_LEVEL_NOT_ENOUGH/.test(s.roles)) {
    problems.push("累计等级不足时未报 20050");
  }
  if (!/\{ need: requiredLevel, level: totalLevel \}/.test(s.roles)) {
    problems.push("20050 未带 need / level details");
  }
  if (!/upgradeLevelReq: string;/.test(s.adminPage)) problems.push("管理端等级表行缺 upgradeLevelReq");
  if (!/upgradeLevelReqs: tierRows\.map\(/.test(s.adminPage)) problems.push("管理端提交缺 upgradeLevelReqs");
  if (!/aria-label=\{`第 \$\{index \+ 1\} 级升级需角色等级`\}/.test(s.adminPage)) {
    problems.push("管理端等级表缺「需角色等级」输入框");
  }
  if (!/upgradeLevelReq: last\?\.upgradeLevelReq \?\? ""/.test(s.adminPage)) {
    problems.push("「加一级」未复制升级需角色等级");
  }
  if (!/upgradeLevelReqs: number\[\];/.test(s.clientTypes) || !/upgradeLevelReqs\?: number\[\];/.test(s.clientConfig)) {
    problems.push("客户端类型 / 快照行缺 upgradeLevelReqs");
  }
  if (!/const SKILL_UPGRADE_LEVEL_REQ_MAX = 999;/.test(s.clientConfig)) {
    problems.push("客户端单档上限与服务端不同值");
  }
  if (!/upgrade_level_reqs/.test(s.configSyncSql)) {
    problems.push("config-sync.sql 的 skills 表缺 upgrade_level_reqs 列");
  }
  return problems;
}

const problems = audit(sources);
check(problems.length === 0, "升级等级条件接线判据全部通过", problems.join("；"));
//#endregion

//#region 三、反证（判据自身必须判红）

{
  const mutated = { ...sources, database: sources.database.replace(/upgrade_level_reqs\s+TEXT\s+NOT\s+NULL\s+DEFAULT\s+'\[\]'/g, "") };
  check(audit(mutated).some((item) => item.includes("建表")), "反向：建表缺 upgrade_level_reqs → 判红");
}
{
  const mutated = { ...sources, repository: sources.repository.replace(/\["upgrade_level_reqs",[^\n]*\n/g, "") };
  check(audit(mutated).some((item) => item.includes("仓储")), "反向：仓储漏登记 → 判红");
}
{
  const mutated = { ...sources, cache: sources.cache.replace(/upgradeLevelReqs: parseUpgradeLevelReqsJson\(row\.upgrade_level_reqs\),/g, "") };
  check(audit(mutated).some((item) => item.includes("运行时缓存")), "反向：缓存未解析 → 判红");
}
{
  const mutated = { ...sources, roles: sources.roles.replace(/upgradeLevelReqOf\(skill, toLevel\)/g, "0") };
  check(audit(mutated).some((item) => item.includes("目标技能等级")), "反向：升级不取等级条件 → 判红");
}
{
  const mutated = { ...sources, roles: sources.roles.replace(/totalLevelOf\(existing\.level, existing\.reborn_offset\)/g, "existing.level") };
  check(audit(mutated).some((item) => item.includes("累计等级")), "反向：按当前等级而非累计等级判 → 判红");
}
{
  const mutated = { ...sources, roles: sources.roles.replace(/BizCode\.SKILL_ROLE_LEVEL_NOT_ENOUGH/g, "BizCode.SKILL_POINTS_NOT_ENOUGH") };
  check(audit(mutated).some((item) => item.includes("20050")), "反向：等级不足报错码 → 判红");
}
{
  const mutated = { ...sources, adminPage: sources.adminPage.replace(/upgradeLevelReqs: tierRows\.map\([^\n]*\n/g, "") };
  check(audit(mutated).some((item) => item.includes("管理端提交")), "反向：管理端不提交等级条件 → 判红");
}
{
  const mutated = { ...sources, configSyncSql: sources.configSyncSql.replace(/upgrade_level_reqs/g, "") };
  check(audit(mutated).some((item) => item.includes("config-sync.sql")), "反向：config-sync.sql 缺列 → 判红");
}
//#endregion

console.log(`PASS test-skill-upgrade-level-req.ts（${passed} checks）`);
