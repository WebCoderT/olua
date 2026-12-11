#!/usr/bin/env node
/**
 * 等级压制口径守点（#2123）：四条伤害路径只许有一把尺子
 *
 * 背景：压制公式 `sup = max(0, 1 − K × (targetLevel − attackerLevel))` 只惩罚「越级打高的」，
 * 所以**攻击者等级取哪个值**直接决定转生玩家的强度：
 * - 取当前等级（`role.level`）：转生后归 1 级 → 打 100 级怪 `sup = 0`，伤害恒 0；
 * - 取累计等级（`role.totalLevel` = 当前 + 历次转生门槛和，#1781）：实力口径，正确。
 *
 * master 曾经一半一半（单体用当前、AOE 用累计），于是「同一只怪，单体打不动、AOE 正常」。
 * 这个守点钉死四条路径（单体打怪 / AOE 打怪 / 单体打人 / AOE 打人）**全部**用 `role.totalLevel`，
 * 目标侧按类型：玩家 → `targetRole.totalLevel`，怪物 → `stats.level`。
 *
 * 附带两条反证（把单体打怪那处改回 `role.level` / 把单体打人那处改回 `role.level`），
 * 都必须判红 —— 否则本守点只是「永远绿」。
 *
 * 用法：node client/tools/test-combat-suppression.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const SETTLE = path.resolve(ROOT, "../server/src/modules/realtime/combat-settlement.service.ts");

/** 去注释（判据只认代码） */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

/**
 * 取出所有 `suppressionOf(a, b)` 的调用（排除函数定义本身）
 * @returns Array<{ args: string[]; line: string }>
 */
function callsOf(source) {
  const calls = [];
  const pattern = /suppression:\s*suppressionOf\(([^)]*)\)/g;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    calls.push({
      args: match[1].split(",").map((item) => item.trim()),
      line: match[0],
    });
  }
  return calls;
}

/** 目标侧只能是玩家（`targetRole.*`）或怪物（`stats.level`） */
const TARGET_SIDE = /^(?:targetRole\.totalLevel|stats\.level)$/;

/**
 * 职责与判据（反证复用同一份判断）
 * @returns 问题清单：空数组 = 通过
 */
function audit(sources) {
  const problems = [];
  const settle = stripComments(sources.settle);
  const calls = callsOf(settle);

  if (calls.length !== 4) {
    problems.push(`压制调用应该有 4 处（单体打怪 / AOE 打怪 / 单体打人 / AOE 打人），实际 ${calls.length} 处 —— 新增伤害路径要同步本守点`);
  }
  for (const call of calls) {
    const [attacker, target] = call.args;
    if (attacker !== "role.totalLevel") {
      problems.push(`压制攻击者侧用了 ${attacker}（必须是 role.totalLevel，累计等级）`);
    }
    if (!TARGET_SIDE.test(target ?? "")) {
      problems.push(`压制目标侧用了 ${target}（玩家必须 targetRole.totalLevel、怪物必须 stats.level）`);
    }
  }
  // 反向奖励不存在（打低级不吃惩罚也不加成）：`suppressionOf` 内部必须短路 gap <= 0
  if (!/if \(gap <= 0\) return 1;/.test(settle)) {
    problems.push("suppressionOf 没有「打低级不加成」的短路（gap <= 0 → 1）");
  }
  return problems;
}

const sources = { settle: fs.readFileSync(SETTLE, "utf8") };

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) {
    console.log(`  [OK] ${label}`);
    return;
  }
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

console.log("— 一、四条伤害路径共用累计等级 —");
const problems = audit(sources);
check(problems.length === 0, "压制口径（攻击者累计 / 目标按类型）", problems.join("；"));

console.log("— 二、反证（守点自身必须会红） —");

// 反证 A：单体打怪那处改回当前等级（转生玩家单体伤害恒 0）
{
  const raw = stripComments(sources.settle);
  const broken = raw.replace(
    "suppression: suppressionOf(role.totalLevel, stats.level)",
    "suppression: suppressionOf(role.level, stats.level)",
  );
  const problemA = audit({ settle: broken });
  check(
    problemA.some((item) => item.includes("必须是 role.totalLevel")),
    "反向：单体打怪改用当前等级 → 判红",
    problemA.join("；") || "居然全绿",
  );
}

// 反证 B：单体打人那处改回当前等级（PVP 压制力度与 AOE 不一致）
{
  const raw = stripComments(sources.settle);
  const broken = raw.replace(
    "suppression: suppressionOf(role.totalLevel, targetRole.totalLevel)",
    "suppression: suppressionOf(role.level, targetRole.totalLevel)",
  );
  const problemB = audit({ settle: broken });
  check(
    problemB.some((item) => item.includes("必须是 role.totalLevel")),
    "反向：单体打人改用当前等级 → 判红",
    problemB.join("；") || "居然全绿",
  );
}

// 反证 C：目标侧换成当前等级（转生目标被当成新人 → 压制过重）
{
  const raw = stripComments(sources.settle);
  const broken = raw.replace(
    "suppression: suppressionOf(role.totalLevel, targetRole.totalLevel)",
    "suppression: suppressionOf(role.totalLevel, targetRole.level)",
  );
  const problemC = audit({ settle: broken });
  check(
    problemC.some((item) => item.includes("压制目标侧用了")),
    "反向：玩家目标侧改用当前等级 → 判红",
    problemC.join("；") || "居然全绿",
  );
}

console.log("");
if (failures === 0) {
  console.log("✅ 等级压制口径（累计等级）：全部通过");
  process.exit(0);
}
console.log(`FAIL：${failures} 条未通过`);
process.exit(1);
