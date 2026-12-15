#!/usr/bin/env node
/**
 * 玩家互见血条分母守点（2026-12-15）：互见 maxHp 必须吃状态倍率，与本人 HUD 同口径
 *
 * 现场：A 挂 +20% 血的状态，本人上限 120 / 实际血 120；B 选中 A 看到的却是
 * maxHp=100、hp=120 → 血条比例 1.2 溢出屏幕。根因是玩家互见帧的 maxHp 两处
 * （首见 updatePosition / 懒刷新 refreshAppearance）都用 `summarizeRoleAttributes`
 * （存档基础属性，不含状态倍率），而本人 HUD / 出伤 / roleUpdate 都用
 * `summarizeOnlineAttributes`（叠状态倍率）。
 *
 * 守三件事（只守口径与接线，不锁数值）：
 * 1. 互见两处都用 summarizeOnlineAttributes + statusModifiersOf(accountId).ratios；
 * 2. presence service 不再残留 summarizeRoleAttributes 的 maxHp 计算；
 * 3. 反证：任一处改回基础汇总 / 去掉状态倍率 → 判红。
 *
 * 用法：node tools/test-presence-hp-ratio.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const FILE = path.join(ROOT, "server/src/modules/realtime/player-presence.service.ts");
const src = fs.readFileSync(FILE, "utf8");
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");
const code = stripComments(src);

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

/** 取方法体（大括号配对） */
function methodBody(source, signature) {
  const start = source.indexOf(signature);
  if (start < 0) return "";
  const open = source.indexOf("{", start + signature.length - 1);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  return "";
}

/** 判据：一段源码里 maxHp 的计算是否走 online + 状态倍率 */
function onlineMaxHp(body) {
  return /summarizeOnlineAttributes\(/.test(body) && /statusModifiersOf\(accountId\)\.ratios/.test(body) && !/summarizeRoleAttributes\(/.test(body);
}

function main() {
  console.log("— 一、互见两处 maxHp 都吃状态倍率 —");
  const first = methodBody(code, "updatePosition(");
  const refresh = methodBody(code, "refreshAppearance(");
  check(Boolean(first), "找到 updatePosition 方法体");
  check(Boolean(refresh), "找到 refreshAppearance 方法体");
  check(onlineMaxHp(first), "首见 maxHp 用 online 汇总 + 状态倍率");
  check(onlineMaxHp(refresh), "懒刷新 maxHp 用 online 汇总 + 状态倍率");

  console.log("— 二、presence 不再残留基础汇总算 maxHp —");
  check(!/summarizeRoleAttributes\(/.test(code), "presence service 无 summarizeRoleAttributes 残留");
  check(/summarizeOnlineAttributes/.test(code), "presence service import 了 online 汇总");

  console.log("— 三、反证 —");
  // 反证 A：首见那处改回基础汇总 → 判红
  {
    const bad = stripComments(src).replace(
      /summarizeOnlineAttributes\(roleAttributeSourceOf\(role\.level, role\.data\), this\.roles\.statusModifiersOf\(accountId\)\.ratios\)/,
      "summarizeRoleAttributes(roleAttributeSourceOf(role.level, role.data))",
    );
    check(!onlineMaxHp(methodBody(bad, "updatePosition(")), "反证 A：首见改回基础汇总 → 判红");
  }
  // 反证 B：去掉状态倍率（传中性值）→ 判红
  {
    const bad = stripComments(src).replace(/this\.roles\.statusModifiersOf\(accountId\)\.ratios/g, "NO_STATUS_RATIOS");
    check(!onlineMaxHp(methodBody(bad, "refreshAppearance(")), "反证 B：去掉状态倍率 → 判红");
  }

  if (failures === 0) console.log("\nPASS：玩家互见血条分母吃状态倍率（首见 + 懒刷新 + 反证）全部通过。");
  else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
