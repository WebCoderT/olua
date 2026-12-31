#!/usr/bin/env node
/**
 * 「攻击动作硬切重播 + 施法动作锁闭环」守点（#2387）
 *
 * 现象：自动战斗多个技能可以释放时，看起来动作锁完全没有生效——多个技能像同时放出去、
 * 角色动作只播了一个。
 *
 * 施法主线本身是串行的（`AutoBattle.tick` 等 `isAttacking()` 解锁、`tryCast` 开头也有
 * `isAttacking()` 闸），真正造成「像没锁」的是两处漏口：
 *
 * 1. **技能演出动作被 0.2s crossFade 吃掉，且同名状态不会重播时间**
 *    - 角色 `attack_crit` / `attack_normal` 的 `speedRate = 4` → 整段动作只有 0.25s；
 *    - `RoleAppearance.play` 以前对攻击动作也走 `crossFade(animationName, 0.2)`：淡入淡出吃掉
 *      大半动作；引擎 `CrossFade.crossFade` 对仍在 `managedStates` 里的同名状态**不会重新
 *      `play()`、时间不归零**（只有 `duration === 0` 的 `play()` 才 `clear()` 后从第 0 帧重播）；
 *    - 多个技能共用同一个 `action = attack_crit` 时，连续出手只看到一次动作。
 *    修法：`configs/animation.isAttackAction`（与 FINISHED 回调解锁口径 `isAttackActionName`
 *    一致）判定的技能演出动作，`play` / `playRemoteAction` 改走 `animate.play(animationName)`
 *    硬切重播并调 `applyActionSpeed`；判据覆盖 `attack*` 与 `attack_remote` / `other` / `crouch`
 *    （法师技能用 `attack_remote`，早先只认 `attack` 前缀导致动作与按等级动作速度全部丢失）。
 *
 * 2. **技能实现提前返回时 `tryCast` 仍算成功**
 *    - 如 `skillDash` 在触屏 / 没有指针点时直接 `return`（不播动作、不 `sendCast`），
 *      `tryCast` 却继续播音效、特效并返回 true —— 「没起动作、动作锁没锁上」却算放出去了；
 *    - 修法：`tryCast` 在 `config.onClick(castContext)` 之后、音效 / 特效之前闭环校验
 *      `if (!context.caster.isAttacking()) return false;`（成功出手必然已经由
 *      `playSkillAttack` → `startAttack` 置起攻击锁）。
 *
 * 守五件事：
 * 1. `configs/animation.isAttackAction` 存在且判据是 `startsWith("attack")`（覆盖 attack /
 *    attack_crit / attack_normal / attack_jump）；
 * 2. `RoleAppearance` 引入 `isAttackAction`，`play` 的攻击动作分支在 crossFade **之前** `return`，
 *    分支内 `clothAnimate.play(animationName)` + `weaponAnimate.play(animationName)`（硬切重播），
 *    非攻击动作仍回退 `crossFade(animationName, 0.2)`；
 * 3. `playRemoteAction` 同样：攻击动作硬切重播、非攻击动作仍 `crossFade(animationName, 0.1)`；
 * 4. `SkillManager.tryCast` 有动作锁闭环 `if (!context.caster.isAttacking()) return false;`，
 *    位置在 `config.onClick(castContext)` 与 `groundOutOfRange` 闸之后、音效与两条特效之前；
 * 5. 反证（删 play 的硬切分支 / 把闭环挪到技能实现之前 / 把 `isAttackAction` 判据改成只认
 *    attack_crit / 删掉闭环）`audit()` 必须判红。
 *
 * 只守接线与口径，不锁具体技能 / 数值配置。
 * 用法：node client/tools/test-action-lock-replay.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

const FILES = {
  animation: path.join(ROOT, "assets/configs/animation.ts"),
  appearance: path.join(ROOT, "assets/ui/features/role/RoleAppearance.ts"),
  skillManager: path.join(ROOT, "assets/ui/core/SkillManager.ts"),
};

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) {
    console.log(`  [OK] ${label}`);
    return;
  }
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

/** 去注释；Windows CRLF 统一成 LF（守点正则不认 \r） */
function stripComments(source) {
  return source
    .replace(/\r\n/g, "\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

/** 取签名之后的第一个花括号块（按花括号配平；找不到返回空串） */
function bodyOf(source, signature) {
  const head = source.indexOf(signature);
  if (head < 0) return "";
  const open = source.indexOf("{", head + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let index = open; index < source.length; index++) {
    const char = source[index];
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, index + 1);
    }
  }
  return "";
}

/** 闭环闸文本（tryCast 里的成功出手判据） */
const CLOSING_GATE = "if (!context.caster.isAttacking()) return false;";

/** 本守点的全部判据；返回不满足项（空数组 = 全绿） */
function audit(sources) {
  const problems = [];

  // ——① 技能演出动作判据（覆盖 attack* 与 attack_remote / other / crouch）——
  const anim = stripComments(sources.animation);
  const playActionsMatch = anim.match(/const SKILL_PLAY_ACTIONS[^=]*=\s*(\[[\s\S]*?\])/);
  const playActions = playActionsMatch ? playActionsMatch[1] : "";
  if (!playActions) problems.push("configs/animation 没有定义 SKILL_PLAY_ACTIONS");
  else {
    for (const key of ["ATTACK", "ATTACK_CRIT", "ATTACK_NORMAL", "ATTACK_JUMP", "ATTACK_REMOTE", "OTHER", "CROUCH"]) {
      if (!playActions.includes(`ACTION.${key}`)) {
        problems.push(`SKILL_PLAY_ACTIONS 漏掉 ACTION.${key}（法师技能 attack_remote 的动作与按等级动作速度会全丢）`);
      }
    }
  }
  const isAttack = bodyOf(anim, "export function isAttackAction(");
  if (!isAttack) problems.push("configs/animation 没有导出 isAttackAction");
  else if (!/return\s+SKILL_PLAY_ACTIONS\.indexOf\(action\)\s*>=\s*0\s*;/.test(isAttack)) {
    problems.push("isAttackAction 判据不是 SKILL_PLAY_ACTIONS.indexOf(action) >= 0");
  }
  const isAttackName = bodyOf(anim, "export function isAttackActionName(");
  if (!isAttackName) problems.push("configs/animation 没有导出 isAttackActionName");
  else if (!/animationName\.startsWith\(\s*`\$\{action\}_`\s*\)/.test(isAttackName)) {
    problems.push("isAttackActionName 判据不是按 `${action}_` 前缀匹配");
  }

  // ——② RoleAppearance 引入 + play 硬切重播 ——
  const appearance = stripComments(sources.appearance);
  if (!/import\s*\{[^}]*\bisAttackAction\b[^}]*\}\s*from\s*["']\.\.\/\.\.\/\.\.\/configs\/animation["']/.test(appearance)) {
    problems.push("RoleAppearance 没从 configs/animation 引入 isAttackAction");
  }

  const playBody = bodyOf(appearance, "play(action: ACTION, direction: DIRECTION, actionSpeed = 0)");
  if (!playBody) problems.push("找不到 RoleAppearance.play");
  else {
    const guardAt = playBody.indexOf("if (isAttackAction(action))");
    const fadeAt = playBody.indexOf("crossFade(animationName");
    if (guardAt < 0) {
      problems.push("RoleAppearance.play 没有攻击动作硬切重播分支（0.25s 动作被 0.2s crossFade 吃掉、同名状态不重播）");
    } else {
      if (fadeAt >= 0 && guardAt > fadeAt) problems.push("RoleAppearance.play 的硬切分支在 crossFade 之后（顺序反了）");
      const guard = bodyOf(playBody, "if (isAttackAction(action))");
      if (!/clothAnimate\?\.play\(animationName\)/.test(guard)) {
        problems.push("RoleAppearance.play 硬切分支缺 clothAnimate.play(animationName)");
      }
      if (!/weaponAnimate\?\.play\(animationName\)/.test(guard)) {
        problems.push("RoleAppearance.play 硬切分支缺 weaponAnimate.play(animationName)");
      }
      if (!/return\s*;/.test(guard)) problems.push("RoleAppearance.play 硬切分支缺 return（后面还会再 crossFade）");
    }
    if (!/clothAnimate\?\.crossFade\(animationName,\s*0\.2\)/.test(playBody) || !/weaponAnimate\?\.crossFade\(animationName,\s*0\.2\)/.test(playBody)) {
      problems.push("RoleAppearance.play 非攻击动作的 crossFade(animationName, 0.2) 回退丢了");
    }
  }

  // ——③ playRemoteAction 同样硬切重播 ——
  const remoteBody = bodyOf(appearance, "playRemoteAction(action: ACTION, direction: DIRECTION, actionSpeed = 0)");
  if (!remoteBody) problems.push("找不到 RoleAppearance.playRemoteAction");
  else {
    const guardAt = remoteBody.indexOf("if (isAttackAction(action))");
    if (guardAt < 0) {
      problems.push("RoleAppearance.playRemoteAction 没有攻击动作硬切重播分支（远端连续攻击只播一次）");
    } else {
      const guard = bodyOf(remoteBody, "if (isAttackAction(action))");
      if (!/clothAnimate\.play\(animationName\)/.test(guard)) {
        problems.push("playRemoteAction 硬切分支缺 clothAnimate.play(animationName)");
      }
      if (!/return\s*;/.test(guard)) problems.push("playRemoteAction 硬切分支缺 return");
    }
    if (!/clothAnimate\.crossFade\(animationName,\s*0\.1\)/.test(remoteBody)) {
      problems.push("playRemoteAction 非攻击动作的 crossFade(animationName, 0.1) 回退丢了");
    }
  }
  if (!/if \(isAttackActionName\(name\)\) this\.onAttackFinished\(\);/.test(appearance)) {
    problems.push("RoleAppearance FINISHED 回调没用 isAttackActionName 解攻击锁（attack_remote 等动作解锁不了）");
  }

  // ——④ tryCast 动作锁闭环 ——
  const manager = stripComments(sources.skillManager);
  const castBody = bodyOf(manager, "private static tryCast(");
  if (!castBody) problems.push("找不到 SkillManager.tryCast");
  else {
    const gateAt = castBody.indexOf(CLOSING_GATE);
    if (gateAt < 0) {
      problems.push("tryCast 缺动作锁闭环（技能实现提前返回时仍播音效 / 特效并返回 true）");
    } else {
      const onClickAt = castBody.indexOf("config.onClick(castContext);");
      if (onClickAt < 0) problems.push("tryCast 找不到 config.onClick(castContext)");
      else if (gateAt < onClickAt) problems.push("动作锁闭环在技能实现之前（技能还没来得及 playSkillAttack，必然误判）");
      const groundAt = castBody.indexOf("castContext.groundOutOfRange");
      if (groundAt >= 0 && gateAt < groundAt) problems.push("动作锁闭环在 groundOutOfRange 闸之前（距离中止会被误报成没起动作）");
      for (const [anchor, label] of [
        ["SoundManager.playFile(", "音效"],
        ["EffectManager.play(", "动作特效"],
        ["EffectManager.playTarget(", "目标特效"],
      ]) {
        const at = castBody.indexOf(anchor);
        if (at >= 0 && gateAt > at) problems.push(`动作锁闭环在「${label}」之后（假出手的声音 / 画面已经播出去了）`);
      }
    }
    if (!/if \(context\.caster\.isAttacking\(\)\) return false;/.test(castBody)) {
      problems.push("tryCast 丢掉了开头的 isAttacking() 攻击锁闸");
    }
  }

  return problems;
}

const read = (file) => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");

const sources = {
  animation: read(FILES.animation),
  appearance: read(FILES.appearance),
  skillManager: read(FILES.skillManager),
};

console.log("攻击动作硬切重播 + 施法动作锁闭环（#2387）");
console.log("");
console.log("— 一、判据与接线 —");

const problems = audit(sources);
const groups = [
  ["configs/animation", "SKILL_PLAY_ACTIONS 覆盖 attack* 与 attack_remote / other / crouch"],
  ["RoleAppearance.play", "攻击动作硬切重播（在 crossFade 之前 play + return，非攻击仍 crossFade 0.2）"],
  ["playRemoteAction", "远端攻击动作硬切重播（非攻击仍 crossFade 0.1）"],
  ["tryCast", "动作锁闭环（onClick 与 groundOutOfRange 之后、音效 / 特效之前）"],
];
for (const [keyword, label] of groups) {
  const hit = problems.filter((item) => item.includes(keyword));
  check(hit.length === 0, label, hit.join("；"));
}
const others = problems.filter((item) => !groups.some(([keyword]) => item.includes(keyword)));
check(others.length === 0, "其它判据（引入 / FINISHED 解锁 / isAttacking 开头闸）", others.join("；"));

console.log("");
console.log("— 二、反证（判据必须判红）—");
{
  // A：删掉 play 的攻击动作硬切分支（回到整体 crossFade 0.2）
  const raw = stripComments(sources.appearance);
  const mutated = raw.replace(/if \(isAttackAction\(action\)\) \{[\s\S]*?return;\s*\}/, "");
  const hits = audit({ ...sources, appearance: mutated });
  check(
    hits.some((item) => item.includes("RoleAppearance.play 没有攻击动作硬切重播分支")),
    "反向：删掉 play 硬切分支 → 判红",
    hits.join("；") || "居然全绿",
  );
}
{
  // B：把 tryCast 闭环挪到技能实现之前（此时还没 playSkillAttack，必然误判）
  const raw = stripComments(sources.skillManager);
  const mutated = raw.replace(CLOSING_GATE, "").replace("config.onClick(castContext);", `${CLOSING_GATE}\n    config.onClick(castContext);`);
  const hits = audit({ ...sources, skillManager: mutated });
  check(
    hits.some((item) => item.includes("动作锁闭环在技能实现之前")),
    "反向：闭环挪到技能实现之前 → 判红",
    hits.join("；") || "居然全绿",
  );
}
{
  // C：把 SKILL_PLAY_ACTIONS 缩窄成只认 attack*（漏掉 attack_remote → 法师技能动作与速度全丢）
  const raw = stripComments(sources.animation);
  const mutated = raw.replace(/ACTION\.ATTACK_REMOTE,\s*ACTION\.CROUCH,\s*ACTION\.OTHER,/, "");
  const hits = audit({ ...sources, animation: mutated });
  check(
    hits.some((item) => item.includes("SKILL_PLAY_ACTIONS 漏掉 ACTION.ATTACK_REMOTE")),
    "反向：SKILL_PLAY_ACTIONS 漏掉 attack_remote → 判红",
    hits.join("；") || "居然全绿",
  );
}
{
  // D：删掉 tryCast 闭环（假出手照旧播音效 / 特效并返回 true）
  const raw = stripComments(sources.skillManager);
  const mutated = raw.replace(CLOSING_GATE, "");
  const hits = audit({ ...sources, skillManager: mutated });
  check(
    hits.some((item) => item.includes("tryCast 缺动作锁闭环")),
    "反向：删掉闭环 → 判红",
    hits.join("；") || "居然全绿",
  );
}

console.log("");
if (failures === 0) {
  console.log("攻击动作硬切重播 + 施法动作锁闭环：全部通过");
} else {
  console.log(`攻击动作硬切重播 + 施法动作锁闭环：${failures} 项不通过`);
  process.exitCode = 1;
}
