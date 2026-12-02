#!/usr/bin/env node
/**
 * 「挂机默认出手技能按职业取」的客户端守点（#1774）
 *
 * 这一项的失败形态是**不报错、只是打错**：法师 / 道士挂机用战士的普攻动作近身砍怪，
 * 玩家看到的是「法术职业在挥剑」，而日志里什么都没有。三件事叠在一起才暴露出来：
 *
 * 1. 建号把 `owner = role` 的**全部**技能发成 1 级（`initial-role.buildInitialSkills`，不看职业）；
 * 2. #1748 把三条基础攻击（`1000` 战士 / `1013` 道士 / `1014` 法师）的 `can_auto` 都锁成 1；
 * 3. `findAutoSkill` 扫的是整张技能表 → 永远命中 id 最小的 `1000 基础剑术`（`attack_near`）。
 *
 * 所以守点钉的是「候选来源」，不是某条配置：
 * - 必须走 `oeccupationSkills.get(职业)`（与技能列表面板 / 左键普攻同一个派生视图）；
 * - 不许再出现整表 `skills.forEach` 式的「按 id 撞第一个」；
 * - 仍要判「已学 + canAuto」（否则挂机会去放没学的技能）。
 *
 * 用法：node client/tools/test-auto-battle-skill.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const CLIENT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(CLIENT_ROOT, rel), "utf8");

let failures = 0;
const check = (name, ok, detail) => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${name}${detail ? "：" + detail : ""}`);
};
const finish = (passMessage) => {
  if (failures > 0) {
    console.log(`${passMessage} —— ${failures} 项未过`);
    process.exit(1);
  }
  console.log(passMessage);
};

/** 去掉注释再断言：注释里会解释「以前扫整表」，那本身就带关键字 */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** 按大括号配对切出方法体 */
function methodBody(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) return "";
  const open = src.indexOf("{", start + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return "";
}

function main() {
  const skillManager = stripComments(read("assets/ui/core/SkillManager.ts"));
  const autoBattle = stripComments(read("assets/ui/core/AutoBattle.ts"));
  const gameConfig = stripComments(read("assets/configs/game-config.ts"));

  //#region 一、挂机出手技能：候选来源必须是本职业
  const findAutoSkill = methodBody(skillManager, "static findAutoSkill(");
  check("SkillManager.findAutoSkill 存在（挂机出手技能的唯一来源）", !!findAutoSkill);
  check(
    "候选取本职业视图（oeccupationSkills.get(role.occupation)）",
    /oeccupationSkills\.get\(role\.occupation\)/.test(findAutoSkill),
    "扫整张技能表会让 id 最小的 1000 基础剑术压过本职基础攻击",
  );
  check(
    "不再整表扫描（skills.forEach 会把战士技能排到最前）",
    !/skills\.forEach/.test(findAutoSkill),
    "这正是「法师砍怪」的成因",
  );
  check("按 id 逐个查配置（skills.get），不再靠 Map 迭代顺序", /skills\.get\(skillId\)/.test(findAutoSkill));
  check("仍判「可被自动战斗释放」（canAuto）", /config\.canAuto/.test(findAutoSkill));
  check("仍判「已学习」（role.skills[skillId]）", /role\.skills\[skillId\]/.test(findAutoSkill));
  check(
    "职业从在线角色取（与释放入口同一个来源）",
    /StorageManager\.findOnlineRole\(\)/.test(findAutoSkill),
  );
  check(
    "import 了 oeccupationSkills（漏了就是编译期就挂，别靠运行期才发现）",
    /import \{[^}]*oeccupationSkills[^}]*\} from "\.\.\/\.\.\/configs\/skill";/.test(skillManager),
  );
  //#endregion

  //#region 二、三个职业的入口同口径（左键普攻 / 技能面板 / 挂机）
  const releaseBasicAttack = methodBody(skillManager, "static releaseBasicAttack(");
  check(
    "左键普攻按职业取基础攻击技能（basicAttackSkillOf(role.occupation)）",
    /basicAttackSkillOf\(role\.occupation\)/.test(releaseBasicAttack),
  );
  check(
    "oeccupationSkills 是服务端快照派生出来的职业视图（不是手写清单）",
    /export function rebuildOccupationSkills\(\)/.test(gameConfig),
  );
  check(
    "全职业技能进三栏（OECCUPATION.ALL 不必在消费方另判）",
    /skill\.oeccupation === OECCUPATION\.ALL \? SKILL_BAR_OCCUPATIONS/.test(gameConfig),
  );
  //#endregion

  //#region 三、消费方：挂机只问 findAutoSkill，不自己挑技能
  const tick = methodBody(autoBattle, "static tick(");
  check("AutoBattle.tick 存在（自动战斗的唯一驱动处）", !!tick);
  check(
    "挂机出手技能来自 SkillManager.findAutoSkill()",
    /SkillManager\.findAutoSkill\(\)/.test(tick),
  );
  const setHangEnabled = methodBody(autoBattle, "static setHangEnabled(");
  check(
    "开启挂机前用同一个判据校验（没有可自动释放的技能就不开）",
    /SkillManager\.findAutoSkill\(\)/.test(setHangEnabled),
  );
  //#endregion

  finish("挂机出手技能按职业取（检查通过）");
}

main();
