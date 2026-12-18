#!/usr/bin/env node
/**
 * 区域技能「施法距离 / 伤害半径 / 最大目标数」三字段拆分的守点（#2216）
 *
 * 配错这一组的症状全是**静默**的：半径没生效 = 圈大圈小看不出来；上限没生效 =
 * 顶多打满/打不满；超距没拦 = 悄悄把落点拉回来，玩家以为「点哪儿都能放」。所以只能靠
 * 静态守点钉住接线与口径：
 *
 * 服务端：
 * 1. skills 表两列 + migrate 补列 + 仓储登记（漏一处 = 管理端保存 200 但库不变）；
 * 2. 运行时缓存映射成驼峰 aoeRadius/maxTargets，结算侧才读得到；
 * 3. 施法距离是硬闸（超出 rejected: out_of_range），不再夹取落点；
 * 4. 伤害半径 0 → 沿用 distance；命中上限 0 → 沿用 8、且压到硬顶；
 * 5. 上限只切一次（怪+人合并后），硬顶常量 DTO 与结算共用。
 *
 * 客户端：
 * 6. 快照映射收下两字段（详情展示用）；
 * 7. areaPointOf 不再按 distance 夹取（上报真实落点）；超距经 groundOutOfRange
 *    信号在 SkillManager 提示后中止，不播动作/音效/特效、不上报 cast。
 *
 * 用法：node client/tools/test-area-skill-fields.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
/** 顶层函数签名 → 函数体（花括号配平；warrior.ts 的函数无复杂返回类型） */
const funcBody = (src, sig) => {
  const at = src.indexOf(sig);
  if (at < 0) return "";
  let depth = 0, started = false;
  for (let i = at; i < src.length; i++) {
    if (src[i] === "{") { depth++; started = true; }
    else if (src[i] === "}") { depth--; if (started && depth === 0) return src.slice(at, i + 1); }
  }
  return "";
};
/** 类方法签名 → 方法体（按「两空格缩进的 }」收口，避开 TS 返回类型里的对象字面量花括号） */
const methodBody = (src, sig) => {
  const at = src.indexOf(sig);
  if (at < 0) return "";
  const end = src.indexOf("\n  }", at);
  return end < 0 ? "" : src.slice(at, end);
};

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};
const finish = () => {
  if (failures > 0) {
    console.log(`区域技能三字段守点 —— ${failures} 项未过`);
    process.exit(1);
  }
  console.log("区域技能三字段守点 —— 全过");
};

const db = stripComments(read("server/src/database/database.service.ts"));
const rows = stripComments(read("server/src/database/rows.ts"));
const repo = stripComments(read("server/src/database/repositories/skill.repository.ts"));
const cache = stripComments(read("server/src/common/runtime-config-cache.ts"));
const settle = stripComments(read("server/src/modules/realtime/combat-settlement.service.ts"));
const dto = stripComments(read("server/src/modules/game-config/dto/skill.dto.ts"));
const gcs = stripComments(read("server/src/modules/game-config/game-config.service.ts"));
const constants = stripComments(read("server/src/common/constants/game-config.ts"));

// —— 服务端：字段全链路 ——
check("建表有 aoe_radius 列", /aoe_radius\s+REAL\s+NOT NULL DEFAULT 0/.test(db));
check("建表有 max_targets 列", /max_targets\s+INTEGER\s+NOT NULL DEFAULT 0/.test(db));
check("migrate 补 aoe_radius", /ensureColumn\("skills",\s*"aoe_radius"/.test(db));
check("migrate 补 max_targets", /ensureColumn\("skills",\s*"max_targets"/.test(db));
check("SkillRow 有两列", /aoe_radius:\s*number/.test(rows) && /max_targets:\s*number/.test(rows));
check("仓储登记 aoe_radius", /\["aoe_radius",\s*\(row\) => row\.aoe_radius\]/.test(repo));
check("仓储登记 max_targets", /\["max_targets",\s*\(row\) => row\.max_targets\]/.test(repo));
check("SkillSource 有两列", /aoe_radius:\s*number/.test(cache) && /max_targets:\s*number/.test(cache));
check("缓存映射驼峰 aoeRadius", /aoeRadius:\s*numberOr\(row\.aoe_radius\)/.test(cache));
check("缓存映射驼峰 maxTargets", /maxTargets:\s*numberOr\(row\.max_targets\)/.test(cache));
check("Dto.from 下发两字段", /dto\.aoeRadius = row\.aoe_radius/.test(dto) && /dto\.maxTargets = row\.max_targets/.test(dto));
check("UpdateSkillDto 收两字段", /aoeRadius\?: number/.test(dto) && /maxTargets\?: number/.test(dto));
check("updateSkill 写两列", /next\.aoe_radius = dto\.aoeRadius/.test(gcs) && /next\.max_targets = dto\.maxTargets/.test(gcs));
check("createSkill 写两列", /aoe_radius:\s*dto\.aoeRadius/.test(gcs) && /max_targets:\s*dto\.maxTargets/.test(gcs));

// —— 服务端：常量与结算口径 ——
check("共享上限常量存在", /export const AOE_TARGETS_HARD_CAP = \d+/.test(constants) && /export const AOE_MAX_TARGETS = \d+/.test(constants));
const spotBody = methodBody(settle, "private areaSpotOf(");
check("areaSpotOf 施法距离硬闸 out_of_range", /rejected: "out_of_range"/.test(spotBody));
check("areaSpotOf 不再夹取落点", !/Math\.min\(distance,|number\|\|/.test(spotBody) && !/\* radius\)/.test(spotBody));
check("aoeRadius=0 回退 distance", /configuredRadius[\s\S]*castRange/.test(spotBody));
const areaBody = methodBody(settle, "private castAreaSkill(");
check("超距直接拒绝", /fail\("out_of_range"/.test(areaBody));
check("上限压到硬顶", /Math\.min\(configuredMax, AOE_TARGETS_HARD_CAP\)/.test(areaBody));
check("0 上限沿用默认 8", /:\s*AOE_MAX_TARGETS/.test(areaBody));
check("名额合并后只切一次", (areaBody.match(/slice\(0,\s*maxTargets\)/g) || []).length === 1);

// —— 客户端：映射与落点 ——
const gc = stripComments(read("client/assets/configs/game-config.ts"));
check("toSkillData 收两字段", /aoeRadius:\s*Number\(row\.aoeRadius\)/.test(gc) && /maxTargets:\s*Number\(row\.maxTargets\)/.test(gc));
const warrior = stripComments(read("client/assets/skills/warrior.ts"));
// #2297 起向量构造统一走 worldVec3()（clone().set()），判据只认「落点由 pointerWorld 现算」
check("areaPointOf 返回真实鼠标落点", /screenToWorld[\s\S]*return worldVec3\(pointerWorld\.x, pointerWorld\.y/.test(funcBody(warrior, "function areaPointOf(")));
check("areaPointOf 不夹取", !/Math\.min\(distance/.test(funcBody(warrior, "function areaPointOf(")));
const skillAreaBody = funcBody(warrior, "function skillArea(");
check("skillArea 超距标记不上报", /groundOutOfRange = true/.test(skillAreaBody) && skillAreaBody.indexOf("groundOutOfRange = true") < skillAreaBody.indexOf("sendCast"));
const sm = stripComments(read("client/assets/ui/core/SkillManager.ts"));
check("SkillManager 超距提示并中止", /groundOutOfRange[\s\S]*createErrorTip\("skill_distance_tip"\)[\s\S]*return false/.test(methodBody(sm, "static tryCast(")));
const detail = stripComments(read("client/assets/ui/components/dialogs/SkillDetailDialog.ts"));
check("详情展示两字段", /skill_detail_field_aoe_radius/.test(detail) && /skill_detail_field_max_targets/.test(detail));

finish();
