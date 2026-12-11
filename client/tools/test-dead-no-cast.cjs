#!/usr/bin/env node
/**
 * 死亡期间不许出手（#2127）守点
 *
 * 现象：挂机时被打死，声音一直响、画面循环、控制台每帧一条
 * `[combat] 出手被拒（code=dead）`。根因是**两层都缺死亡判据**：
 * - `AutoBattle.tick` 没有 `isDead()` 早退 → 死亡后 `target` 被清成 null，
 *   被当成「目标失效」→ 每帧重新选怪 + 每帧发一发 cast；
 * - `SkillManager.tryCast` 只判了 `isAttacking()`，没判 `isDead()` →
 *   技能音效与特效在拒绝回执到达前已经每帧播出去（服务端那道 `dead` 闸拒得掉伤害，
 *   拒不掉已经播了的动画与声音）。
 *
 * 守四件事：
 * 1. `AutoBattle.tick` 在选目标 / 挑技能**之前**就有 `isDead()` 早退；
 * 2. 这道早退**只 return**，不许替玩家关挂机（`setHangEnabled(false)` / `cancel()`）——
 *    复活后要接着挂机是既定口径；
 * 3. `SkillManager.tryCast` 的死亡闸出现在 `config.onClick` / 音效 / 特效**之前**；
 * 4. `SkillCaster` 接口声明了 `isDead()`（`tryCast` 拿得到，否则类型检查就红）。
 *
 * 附带三条反证（删 tick 早退 / 把 tryCast 判据挪到音效之后 / 死亡时关掉挂机），
 * `audit()` 必须判红 —— 否则本守点只是「永远绿」。
 *
 * 用法：node client/tools/test-dead-no-cast.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

const FILES = {
  autoBattle: path.join(ROOT, "assets/ui/core/AutoBattle.ts"),
  skillManager: path.join(ROOT, "assets/ui/core/SkillManager.ts"),
  skillTypes: path.join(ROOT, "assets/types/skill.ts"),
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

/** 去注释（`//` 与块注释）—— 判据只认代码，不认注释里的说明文字 */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/** 取一个方法 / 函数的函数体（按花括号配平；找不到返回空串） */
function bodyOf(source, signature) {
  const head = source.indexOf(signature);
  if (head < 0) return "";
  const open = source.indexOf("{", head);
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

/**
 * 取「死亡早退这一条语句」的文本（`if (cond) return;` 或 `if (cond) { ... }`）
 *
 * 不能拿「从判据到下一个锚点」的整段：tick 中间的手动移动分支本来就有 `cancel()`，
 * 区间断言会把正常代码当成「死亡时关挂机」而假红。
 */
function deathEarlyReturnOf(body, condPattern) {
  const matched = body.match(new RegExp(`if\\s*\\(${condPattern}\\)\\s*(\\{[\\s\\S]*?\\}|return\\s*;)`));
  return matched ? matched[0] : "";
}

/** 本守点的全部判据；返回不满足项（空数组 = 全绿） */
function audit(sources) {
  const problems = [];

  // ——① AutoBattle.tick：死亡早退必须在选目标 / 挑技能之前 ——
  const autoBattle = stripComments(sources.autoBattle);
  const tickBody = bodyOf(autoBattle, "static tick(");
  if (!tickBody) problems.push("找不到 AutoBattle.tick");
  else {
    const deadAt = tickBody.indexOf("roleDisplay.isDead()");
    const pickAt = tickBody.indexOf("findReadyAutoSkill(");
    const targetAt = tickBody.indexOf("setTarget(");
    if (deadAt < 0) {
      problems.push("AutoBattle.tick 没有死亡早退（死亡后每帧重新选怪 + 每帧发一发注定被拒的 cast）");
    } else {
      if (pickAt >= 0 && deadAt > pickAt) problems.push("死亡早退在挑技能之后（还没拦住出手）");
      if (targetAt >= 0 && deadAt > targetAt) problems.push("死亡早退在选目标之后（躺尸时还会重新选中怪物）");
      // ——② 早退只 return，不许替玩家关挂机 ——
      const early = deathEarlyReturnOf(tickBody, "roleDisplay\\.isDead\\(\\)");
      if (!early) problems.push("找不到 tick 的死亡早退语句（形状变了要同步本守点）");
      else if (/setHangEnabled|\.cancel\(/.test(early)) {
        problems.push("死亡早退里关了挂机（复活后不会自动恢复，违背既定口径）");
      }
    }
  }

  // ——③ SkillManager.tryCast：死亡闸要在播动画 / 音效 / 特效之前 ——
  const manager = stripComments(sources.skillManager);
  const castBody = bodyOf(manager, "private static tryCast(");
  if (!castBody) problems.push("找不到 SkillManager.tryCast");
  else {
    const deadAt = castBody.indexOf("caster.isDead()");
    if (deadAt < 0) {
      problems.push("tryCast 没有死亡闸（手动入口与挂机都还能播动画、响音效）");
    } else {
      for (const [anchor, label] of [
        ["config.onClick(", "技能实现（动作 / 特效）"],
        ["SoundManager.playFile(", "技能音效"],
        ["EffectManager.play(", "动作伴随特效"],
      ]) {
        const at = castBody.indexOf(anchor);
        if (at >= 0 && deadAt > at) problems.push(`死亡闸在「${label}」之后（声音与画面已经播出去了）`);
      }
    }
  }

  // ——④ 类型层：caster 要有 isDead 可判 ——
  const types = stripComments(sources.skillTypes);
  const casterBody = bodyOf(types, "export interface SkillCaster");
  if (!casterBody) problems.push("找不到 SkillCaster 接口");
  else if (!/isDead\(\)\s*:\s*boolean/.test(casterBody)) {
    problems.push("SkillCaster 没声明 isDead()（tryCast 拿不到这道闸）");
  }

  return problems;
}

const sources = {
  autoBattle: fs.readFileSync(FILES.autoBattle, "utf8"),
  skillManager: fs.readFileSync(FILES.skillManager, "utf8"),
  skillTypes: fs.readFileSync(FILES.skillTypes, "utf8"),
};

console.log("死亡期间不许出手（#2127）");
console.log("");
console.log("— 一、两层闸都在 —");
const problems = audit(sources);
const autoProblems = problems.filter((item) => /tick|挂机|选目标|挑技能/.test(item));
check(autoProblems.length === 0, "AutoBattle.tick 死亡早退（在选目标 / 挑技能之前，且只 return）", autoProblems.join("；"));
const castProblems = problems.filter((item) => /tryCast|死亡闸|音效|技能实现|特效/.test(item));
check(castProblems.length === 0, "SkillManager.tryCast 死亡闸（在动画 / 音效 / 特效之前）", castProblems.join("；"));
const typeProblems = problems.filter((item) => /SkillCaster/.test(item));
check(typeProblems.length === 0, "SkillCaster 声明 isDead()（类型层也钉住）", typeProblems.join("；"));

console.log("");
console.log("— 二、反证（判据必须判红）—");
{
  // A：删掉 tick 的死亡早退（现象 = 每帧重新选怪 + 每帧一发被拒）
  const raw = stripComments(sources.autoBattle);
  const body = bodyOf(raw, "static tick(");
  const without = body.replace(/if \(roleDisplay\.isDead\(\)\) return;\s*/, "");
  const problemA = audit({ ...sources, autoBattle: raw.replace(body, without) });
  check(
    problemA.some((item) => item.includes("没有死亡早退")),
    "反向：删掉 tick 死亡早退 → 判红",
    problemA.join("；") || "居然全绿",
  );
}
{
  // B：把 tryCast 的死亡闸挪到技能实现之后（现象 = 声音与画面照播，只是伤害被拒）
  const raw = stripComments(sources.skillManager);
  const body = bodyOf(raw, "private static tryCast(");
  const gate = "if (context.caster.isDead()) return false;";
  if (!body.includes(gate)) check(false, "反向：找不到 tryCast 的死亡闸锚点", "本守点需要跟着源码更新");
  else {
    const moved = body.replace(gate, "").replace("config.onClick(castContext);", `config.onClick(castContext);\n    ${gate}`);
    const problemB = audit({ ...sources, skillManager: raw.replace(body, moved) });
    check(
      problemB.some((item) => item.includes("之后")),
      "反向：死亡闸挪到技能实现之后 → 判红",
      problemB.join("；") || "居然全绿",
    );
  }
}
{
  // C：死亡时顺手关挂机（现象 = 复活后不会自己接着打）
  const raw = stripComments(sources.autoBattle);
  const body = bodyOf(raw, "static tick(");
  const closed = body.replace(
    /if \(roleDisplay\.isDead\(\)\) return;/,
    "if (roleDisplay.isDead()) { this.setHangEnabled(false); return; }",
  );
  const problemC = audit({ ...sources, autoBattle: raw.replace(body, closed) });
  check(
    problemC.some((item) => item.includes("关了挂机")),
    "反向：死亡时关掉挂机 → 判红（复活后应自动恢复）",
    problemC.join("；") || "居然全绿",
  );
}

console.log("");
if (failures === 0) {
  console.log("死亡期间不许出手：全部通过");
} else {
  console.log(`死亡期间不许出手：${failures} 项不通过`);
  process.exitCode = 1;
}
