#!/usr/bin/env node
/**
 * 客户端本地战斗力守点（2026-12-15：服务端不再推 combat，客户端自算只给自己看）
 *
 * 背景：战力曾由 roleUpdate 帧 / HTTP 应答推给客户端照搬（#541 服务端权威）。本轮改成
 * 两端各算各的 —— 服务端那份仍现算供排行榜 / 成就，客户端按「帧下发的 11 项属性 +
 * 快照下发的权重表」本地现算，只用于自己显示（HUD / 角色面板）。
 *
 * 守五件事（只守逻辑与行为，不锁 UI 数值）：
 * 1. 公式真行为：编译 configs/combat-power 的纯公式，验单值直乘 / 区间两端和 / floor /
 *    未知键跳过 / 权重表有哪项算哪项 —— 与服务端 computeCombatPower 同口径；
 * 2. 服务端不再推 combat：roleUpdate 协议删 combat、组帧不写 combat、HTTP 应答不塞
 *    data.combat；但仍下发 critRate / critDamage 两个算力输入；
 * 3. 客户端不再照搬：RoleAuthorityUpdate 无 combat、dispatch 校验不依赖 combat、
 *    battle-applier / bag-service / growth-service / StorageManager 不写 role.combat；
 * 4. 显示出口改现算：RoleInfoBar / RoleInfoBody 的战力读 computeLocalCombat(role)；
 *    排行榜 LeaderboardDialog 仍读榜单 combat（服务端权威，不碰）；
 * 5. 反证：删任一关键路径（公式区间改单值 / 服务端重新推 combat / 显示出口改回照搬）必须判红。
 *
 * 用法：node client/tools/test-local-combat.cjs（找不到 tsc 时 TSC=/path/to/tsc）
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(PROJECT_ROOT, "..");
const readClient = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
const readRepo = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");

function findTsc() {
  const candidates = [process.env.TSC, path.join(PROJECT_ROOT, "node_modules/typescript/bin/tsc"), path.join(REPO_ROOT, "server/node_modules/typescript/bin/tsc")];
  return candidates.find((c) => c && fs.existsSync(c)) ?? null;
}

/** 编译纯公式：剥掉 import 行与 computeLocalCombat（依赖 game-config），只留零依赖的公式部分 */
function compileFormula(sourceText, tag) {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：用 TSC=/path/to/tsc 指定");
  const cutAt = sourceText.indexOf("export function computeLocalCombat");
  let src = sourceText
    .replace(/^import .*from ".*";\s*$/gm, "")
    .slice(0, cutAt);
  const sandbox = path.join(os.tmpdir(), `olua-local-combat-${tag}`);
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(sandbox, "cfg"), { recursive: true });
  fs.writeFileSync(path.join(sandbox, "cfg/combat-formula.ts"), src);
  const cfg = path.join(sandbox, "tsconfig.json");
  fs.writeFileSync(cfg, JSON.stringify({
    compilerOptions: { target: "ES2019", module: "CommonJS", moduleResolution: "node", strict: false, skipLibCheck: true, esModuleInterop: true, noEmitOnError: false, rootDir: sandbox, outDir, types: [] },
    files: ["cfg/combat-formula.ts"],
  }));
  const result = spawnSync(process.execPath, [tscPath, "-p", cfg], { encoding: "utf8" });
  const outFile = path.join(outDir, "cfg/combat-formula.js");
  if (!fs.existsSync(outFile)) throw new Error(`公式编译失败（tsc ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  return require(outFile);
}

function main() {
  console.log("— 一、公式真行为（编译真实 computeWithWeights）—");
  const formulaSrc = readClient("assets/configs/combat-power.ts");
  const { computeWithWeights } = compileFormula(formulaSrc, "real");
  // 权重表：11 项全 1（出厂值口径）
  const keys = ["maxHp", "hpRecover", "maxMp", "critRate", "critDamage", "physicalAttack", "magicAttack", "taoistAttack", "physicalDefense", "magicDefense", "taoistDefense"];
  const w = new Map(keys.map((k) => [k, 1]));
  const attrs = {
    maxHp: 100, hpRecover: 10, maxMp: 50, critRate: 0.1, critDamage: 1.5,
    physicalAttack: [20, 30], magicAttack: [5, 7], taoistAttack: [3, 4],
    physicalDefense: [8, 12], magicDefense: [2, 3], taoistDefense: [1, 2],
  };
  // 单值直乘 + 区间两端和：100+10+50+0.1+1.5 + (20+30)+(5+7)+(3+4)+(8+12)+(2+3)+(1+2) = 161.6+97 = 258.6 → 258
  check(computeWithWeights(attrs, w) === 258, "11 项加权和 + floor", computeWithWeights(attrs, w));
  // 只给一项权重：验证「权重表有哪项算哪项」
  check(computeWithWeights(attrs, new Map([["maxHp", 2]])) === 200, "单项权重直乘");
  check(computeWithWeights(attrs, new Map([["physicalAttack", 2]])) === 100, "区间两端和 × 权重");
  // 未知键跳过、非正权重跳过
  check(computeWithWeights(attrs, new Map([["unknownKey", 100]])) === 0, "未知键不参与求和");
  check(computeWithWeights(attrs, new Map([["maxHp", 0], ["hpRecover", -1]])) === 0, "非正权重跳过");
  // 脏值夹 0、floor 一次
  check(computeWithWeights({ maxHp: -50 }, new Map([["maxHp", 1]])) === 0, "负数夹到 0");
  check(computeWithWeights({ maxHp: 10.9 }, new Map([["maxHp", 1]])) === 10, "出口 floor 一次");
  check(computeWithWeights({ physicalAttack: 99 }, new Map([["physicalAttack", 1]])) === 0, "区间字段形状不对按 0");

  console.log("— 二、服务端不再推 combat（仍下发算力输入）—");
  const protocol = stripComments(readRepo("server/src/modules/realtime/realtime.protocol.ts"));
  const rtservice = stripComments(readRepo("server/src/modules/realtime/realtime.service.ts"));
  const roleDto = stripComments(readRepo("server/src/modules/roles/dto/role.dto.ts"));
  // 只截 RealtimeRoleUpdateMessage 本体（到它的结束大括号），别把后面别的 interface 的 combat 字段误算进来
  const roleUpdateBody = (() => {
    const start = protocol.indexOf("export interface RealtimeRoleUpdateMessage");
    const rest = start >= 0 ? protocol.slice(start) : "";
    const end = rest.search(/\r?\n\}/);
    return end >= 0 ? rest.slice(0, end) : rest;
  })();
  check(!/\bcombat:\s*number;/.test(roleUpdateBody), "roleUpdate 协议删 combat 字段");
  check(/critDamage\?: number;/.test(roleUpdateBody), "roleUpdate 协议补 critDamage");
  check(!/combat:\s*summary\?\.combat/.test(rtservice), "组帧不再写 combat");
  check(/critDamage:\s*summary\.critDamage/.test(rtservice), "组帧下发 critDamage");
  check(!/dto\.data\.combat\s*=/.test(roleDto), "RoleDto 应答不塞 data.combat");

  console.log("— 三、客户端不再照搬 combat —");
  const channel = stripComments(readClient("assets/ui/utils/net/CombatChannel.ts"));
  const applier = stripComments(readClient("assets/ui/core/storage/battle-applier.ts"));
  const bag = stripComments(readClient("assets/ui/core/storage/bag-service.ts"));
  const growth = stripComments(readClient("assets/ui/core/storage/growth-service.ts"));
  const storage = stripComments(readClient("assets/ui/core/StorageManager.ts"));
  check(!/role\.combat\s*=\s*update\.combat/.test(applier), "roleUpdate 落账不写 role.combat");
  check(/role\.critDamage\s*=/.test(applier), "roleUpdate 落账写 critDamage");
  check(!/typeof update\.combat/.test(channel), "dispatch 校验不依赖 combat");
  check(!/critDamage\?: number;/.test(channel) === false, "RoleAuthorityUpdate 有 critDamage");
  for (const [name, src] of [["bag-service", bag], ["growth-service", growth], ["StorageManager", storage]]) {
    check(!/role\.combat\s*=\s*data\.combat/.test(src), `${name} 应答不照搬 combat`);
  }

  console.log("— 四、显示出口改本地现算 —");
  const bar = stripComments(readClient("assets/ui/features/hud/RoleInfoBar.ts"));
  const body = stripComments(readClient("assets/ui/features/role/RoleInfoBody.ts"));
  const board = stripComments(readClient("assets/ui/features/social/LeaderboardDialog.ts"));
  check(/computeLocalCombat\(role\)/.test(bar), "RoleInfoBar 战力本地现算");
  check(/computeLocalCombat\(role\)/.test(body), "RoleInfoBody 战力本地现算");
  check(!/role\.combat/.test(bar) && !/role\.combat/.test(body), "显示出口不再读 role.combat");
  check(/LEADERBOARD_BOARD\.COMBAT/.test(board) && !/computeLocalCombat/.test(board), "战力榜弹窗只展示服务端战力榜名次（不本地现算）");

  console.log("— 五、反证：关键路径删掉必须判红 —");
  // 反证 A：区间两端和改单值（区间键从 RANGE 移除 → 求和里识别不到）
  {
    // CRLF/LF 兼容（#2177）：硬编码 \n 在 CRLF 源码上匹配 0 次，反证会失效
    const bad = formulaSrc.replace(/"physicalAttack",\r?\n  "magicAttack",/, '"__disabled_physical",\r\n  "__disabled_magic",');
    const { computeWithWeights: cw } = compileFormula(bad, "bad-range");
    check(cw(attrs, w) !== 258, "反证 A：区间键改坏 → 战力变 → 判红");
  }
  // 反证 B：group 公式出口改不 floor（去 Math.floor）
  {
    const bad = formulaSrc.replace("Math.max(0, Math.floor(total))", "Math.max(0, total)");
    const { computeWithWeights: cw } = compileFormula(bad, "bad-floor");
    check(cw(attrs, w) === 258.6, "反证 B：去掉 floor → 出现小数 → 判红");
  }
  // 反证 C：显示出口改回照搬 role.combat
  {
    const badBar = bar.replace(/computeLocalCombat\(role\)/g, "role.combat");
    check(!/computeLocalCombat\(role\)/.test(badBar), "反证 C：显示出口改回照搬 → 判红");
  }

  if (failures === 0) console.log("\nPASS：客户端本地战力（11 项同公式 + 服务端不推 + 显示出口现算 + 反证）全部通过。");
  else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
}

main();
