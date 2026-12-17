#!/usr/bin/env node
/**
 * 等级门槛口径守点（#2047）：客户端一律按**累计等级**判，不按当前等级
 *
 * 背景：转生（#1781）后「当前等级」会掉回去，服务端所有按等级判的门槛都用累计等级
 * （`totalLevelOf(level, rebornOffset)`）。客户端那几处提前提示没跟着改，于是
 * 「3 转 300 级（当前 300 / 累计 1000）」的玩家：Lv2 卷轴被本地拦下、Lv1 发出去才被拒，
 * 一卷都用不了；穿戴 / 进图 / 商城 / 底栏解锁同样整段错位。
 *
 * 守五件事：
 * 1. **口径真行为**：编译真实 `ui/core/level-gate.ts` —— 转生取累计、未转生取当前、
 *    脏值（缺键 / 0 / 负 / NaN / 字符串 / 小数 / totalLevel 比 level 小）逐项回落；
 * 2. **本 bug 的复现与修复**：同一份合成区间（1000~1999）下，当前等级判定会拦、累计判定会放；
 *    再验「1~999 在转生角色上必须判不通过」（服务端口径，客户端不许提前放行去撞 20025）；
 * 3. **接线**：升级卷轴区间 / 装备穿戴 / 进图 / 商城等级锁 / 传送弹窗 / 世界地图都走
 *    `judgeLevelOf`，不得残留 `> role.level` 或 `findOnlineRole()?.level`；
 *    （底栏入口不分等级，已不在这张表里）
 *    卷轴回执与权威帧把 `totalLevel` 抄回本地（否则击杀升级后错位）；
 * 4. **服务端同源**：`roleUpdate` 帧带 `totalLevel`（`totalLevelOf`），协议类型可选字段；
 *    20025 文案对转生角色同时报累计与当前（玩家按面板「3转300级」才对得上数）；
 * 5. **反证**：把任一处换回 `role.level`、或删掉帧 / 回执里的 `totalLevel`，对应判据必须判红。
 *
 * #2103 补的是「传送弹窗 / 世界地图」两处漏网：它们原先直接读 `findOnlineRole()?.level`，
 * 于是 10 转 60 级（累计 3360）在弹窗里被登月阁 121 / 601 门槛整段锁死，踩传送门却进得去。
 *
 * 只守口径与接线（关系），不锁具体等级数值 / 文案全文。
 * 用法：node client/tools/test-level-gate.cjs（找不到 tsc 时用 TSC=/path/to/tsc）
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

function findTsc() {
  const candidates = [process.env.TSC, path.join(PROJECT_ROOT, "node_modules/typescript/bin/tsc")];
  for (const creatorRoot of ["/Applications/Cocos/Creator", "/Applications/CocosCreator"]) {
    if (!fs.existsSync(creatorRoot)) continue;
    for (const version of fs.readdirSync(creatorRoot)) {
      const base = path.join(
        creatorRoot,
        version,
        "CocosCreator.app/Contents/Resources/app.asar.unpacked/node_modules/typescript/bin",
      );
      candidates.push(path.join(base, "tsc"), path.join(base, "tsc.js"));
    }
  }
  return candidates.find((c) => c && fs.existsSync(c)) ?? null;
}

/**
 * 编译一份 level-gate 源码（真行为断言用）
 *
 * 这个模块刻意零依赖（不 import cc / 不读角色缓存），沙箱里只要它一个文件就能编 ——
 * 换 tag 是为了避开 require 缓存（反证要编第二份改坏的源码）。
 */
function compileGate(sourceText, tag) {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), `olua-level-gate-${tag}`);
  const outDir = path.join(sandbox, "out");
  const assetsDir = path.join(sandbox, "assets");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(assetsDir, "ui/core"), { recursive: true });
  const entry = path.join(assetsDir, "ui/core/level-gate.ts");
  fs.writeFileSync(entry, sourceText);
  const configPath = path.join(sandbox, "tsconfig.json");
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      compilerOptions: {
        target: "ES2019",
        module: "CommonJS",
        moduleResolution: "node",
        strict: false,
        skipLibCheck: true,
        esModuleInterop: true,
        noEmitOnError: false,
        rootDir: assetsDir,
        outDir,
        types: [],
      },
      files: [entry],
    }),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  const outFile = path.join(outDir, "ui/core/level-gate.js");
  if (!fs.existsSync(outFile)) {
    throw new Error(`level-gate 编译失败（tsc ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  }
  return require(outFile);
}

try {
  console.log("— 一、口径真行为（编译真实 judgeLevelOf）—");
  const src = readClient("assets/ui/core/level-gate.ts");
  const { judgeLevelOf } = compileGate(src, "real");

  // 转生角色：当前 300 / 累计 1000（门槛和 700）—— 判定必须是累计那个数
  check(judgeLevelOf({ level: 300, totalLevel: 1000 }) === 1000, "转生角色按累计等级判（300/1000 → 1000）");
  check(judgeLevelOf({ level: 300, totalLevel: 300 }) === 300, "未转生（累计 = 当前）取哪个都一样");
  check(judgeLevelOf({ level: 42 }) === 42, "只有当前等级（老缓存缺 totalLevel）→ 按当前等级兜底");
  check(judgeLevelOf({ level: 1, totalLevel: 701 }) === 701, "刚转生（当前 1 / 累计 701）→ 累计");

  // 脏值：一律不把玩家锁在门外（下限 1，缺的那项按 0）
  const dirty = [
    ["null 角色", null, 1],
    ["undefined 角色", undefined, 1],
    ["全缺", {}, 1],
    ["totalLevel = 0", { level: 12, totalLevel: 0 }, 12],
    ["totalLevel 负数", { level: 12, totalLevel: -5 }, 12],
    ["totalLevel NaN", { level: 12, totalLevel: Number.NaN }, 12],
    ["totalLevel 字符串数字", { level: 12, totalLevel: "40" }, 40],
    ["totalLevel 小数", { level: 12, totalLevel: 40.9 }, 40],
    ["totalLevel 比 level 小（脏）", { level: 40, totalLevel: 12 }, 40],
    ["level 负数 + totalLevel 正常", { level: -3, totalLevel: 25 }, 25],
    ["全是 0", { level: 0, totalLevel: 0 }, 1],
  ];
  for (const [label, role, expected] of dirty) {
    check(judgeLevelOf(role) === expected, `脏值回落（${label} → ${expected}）`, String(judgeLevelOf(role)));
  }

  console.log("— 二、本 bug 的复现与修复（合成区间，不锁真实区间数值）—");
  // 合成区间只取「低位段 / 高位段端点相接」的形状（1~999 / 1000~1999 那种切法），
  // 数值不进断言 —— 真区间归运营配置（`level_scrolls` 表），这里只验口径
  const bandOk = (min, max, judgeLevel) => judgeLevel >= min && judgeLevel <= max;
  const judge = judgeLevelOf({ level: 300, totalLevel: 1000 });
  check(!bandOk(1, 999, judge), "3 转 300 级用低位段（1~999）必须判不通过 —— 服务端同样 20025");
  check(bandOk(1000, 1999, judge), "3 转 300 级用与累计等级同段（1000~1999）必须判通过（本 bug 的正解）");
  // 反证：旧口径（当前等级）在同一组数据上结论相反 —— 守点确实能区分
  const legacyJudge = judgeLevelOf({ level: 300 });
  check(legacyJudge === 300, "旧数据形状（只有当前等级）→ 300");
  check(!bandOk(1000, 1999, legacyJudge), "反证：按当前等级判会把该能用的段拦掉（旧口径必红）");
  check(bandOk(1, 999, legacyJudge), "反证：按当前等级判又会放行不该用的段");
  check(
    !bandOk(1000, 1999, legacyJudge) && bandOk(1000, 1999, judge),
    "同一份数据、两个口径结论相反（守点可区分）",
  );

  console.log("— 三、接线（源码关系，各门槛 + 两处回填）—");
  const bagSrc = readClient("assets/ui/core/storage/bag-service.ts");
  const helperSrc = readClient("assets/ui/core/GameHelper.ts");
  const mallSrc = readClient("assets/ui/components/dialogs/MallDialog.ts");
  const navSrc = readClient("assets/ui/components/hud/BottomNavButton.ts");
  const teleportSrc = readClient("assets/ui/components/dialogs/MapTeleportDialog.ts");
  const worldMapSrc = readClient("assets/ui/components/dialogs/WorldMapDialog.ts");
  const applierSrc = readClient("assets/ui/core/storage/battle-applier.ts");
  const channelSrc = readClient("assets/ui/utils/net/CombatChannel.ts");
  const textsSrc = readClient("assets/configs/texts.ts");

  // 1) 升级卷轴区间
  check(/const level = judgeLevelOf\(role\)/.test(bagSrc), "升级卷轴区间用 judgeLevelOf(role) 判");
  check(!/if \(level < good\.minLevel[^)]*\)[\s\S]{0,200}?role\.level/.test(bagSrc), "卷轴区间不再出现 role.level 参与比较");
  check(/typeof result\.totalLevel === "number"\) role\.totalLevel = result\.totalLevel/.test(bagSrc), "卷轴回执把 totalLevel 抄回本地");
  check(/level !== currentLevel \? "level_scroll_level_out_of_range_tip_reborn"/.test(bagSrc), "转生角色提示区分累计/当前");
  check(/level_scroll_level_out_of_range_tip_reborn:/.test(textsSrc), "文案表有转生版区间提示");

  // 2) 装备穿戴 / 3) 进图
  check(/if \(equipment\.level > judgeLevelOf\(role\)\)/.test(helperSrc), "装备穿戴等级比累计等级");
  check(/config\.level > judgeLevelOf\(role\)/.test(helperSrc), "进图等级比累计等级");
  check(!/> role\.level/.test(helperSrc), "GameHelper 不再直接比 role.level");

  // 4) 商城等级锁
  check(/judgeLevelOf\(StorageManager\.findOnlineRole\(\)\)/.test(mallSrc), "商城等级锁比累计等级");
  check(!/\?\.level \?\? 0/.test(mallSrc), "商城不再读 role.level（旧写法已移除）");

  // 5) 底栏入口不做等级门槛（用户口径：功能没有等级限制、按钮不置灰）
  check(!/openLevel/.test(navSrc), "底栏按钮不再有 openLevel 等级门槛");
  check(!/judgeLevelOf/.test(navSrc), "底栏按钮不再依赖等级判定");

  // 6) 传送弹窗（#2103）：门槛按累计等级，角色未知才退回 0
  check(/import \{ judgeLevelOf \} from "\.\.\/\.\.\/core\/level-gate"/.test(teleportSrc), "传送弹窗引入 judgeLevelOf");
  check(/const roleLevel = role \? judgeLevelOf\(role\) : 0;/.test(teleportSrc), "传送弹窗等级门槛比累计等级");
  check(!/findOnlineRole\(\)\?\.level/.test(teleportSrc), "传送弹窗不再读 role.level");

  // 7) 世界地图（#2103）：两处判定共用 openedRoleLevel()
  const worldHits = worldMapSrc.match(/WorldMapDialog\.openedRoleLevel\(\)/g) ?? [];
  check(worldHits.length === 2, "世界地图两处判定（画节点 / 点节点）都走 openedRoleLevel()", `命中 ${worldHits.length} 处`);
  check(/private static openedRoleLevel\(\): number \{[\s\S]{0,160}?judgeLevelOf\(role\)/.test(worldMapSrc), "openedRoleLevel 内部比累计等级");
  check(!/findOnlineRole\(\)\?\.level/.test(worldMapSrc), "世界地图不再读 role.level");

  // 文案点明「累计」（用户口径，#2103）：门槛判累计，提示也写累计，才对得上面板。
  // #2177：世界地图锁定提示已从 configs/worldMap.ts 迁到 configs/texts.ts 的
  // world_map_node_locked 键（文字统一收口），守点跟着读新位置。
  check(/map_teleport_locked_tip: "需要累计 \{level\} 级/.test(textsSrc), "传送弹窗锁定提示写「累计」");
  check(/world_map_node_locked: "\{map\} · 需累计 \{level\} 级进入"/.test(textsSrc), "世界地图锁定提示写「累计」（texts.ts）");

  // 回填：帧字段 + 协议类型
  check(/if \(typeof update\.totalLevel === "number"\) role\.totalLevel = update\.totalLevel/.test(applierSrc), "权威帧把 totalLevel 照搬进缓存");
  check(/totalLevel\?: number;/.test(channelSrc), "客户端帧类型有 totalLevel 可选字段");

  console.log("— 四、服务端同源（帧带累计等级 / 20025 文案）—");
  const realtimeSrc = readRepo("server/src/modules/realtime/realtime.service.ts");
  const protocolSrc = readRepo("server/src/modules/realtime/realtime.protocol.ts");
  const rolesSrc = readRepo("server/src/modules/roles/roles.service.ts");
  check(/totalLevel: totalLevelOf\(row\.level, row\.reborn_offset\)/.test(realtimeSrc), "roleUpdate 帧带 totalLevel（现算）");
  check(/totalLevel\?: number;/.test(protocolSrc), "服务端协议类型声明 totalLevel 可选字段");
  check(/rebornOffset > 0 \? `累计 \$\{judgeLevel\} 级，当前 \$\{fromLevel\} 级`/.test(rolesSrc), "20025 文案对转生角色同时报累计与当前");
  check(/totalLevelOf\(fromLevel, rebornOffset\)/.test(rolesSrc), "卷轴区间判定仍用 totalLevelOf（服务端口径未动）");

  console.log("— 五、反证（错误写法必须判红）—");
  // 5.1 口径：把 max(level, totalLevel) 改成只读 level → 转生场景判错
  const legacySrc = src
    .replace("return Math.max(1, nonNegativeInt(role.level), nonNegativeInt(role.totalLevel));", "return Math.max(1, nonNegativeInt(role.level));");
  check(legacySrc !== src, "反证可达：源码里有 max(level, totalLevel) 的对照点");
  const brokenGate = compileGate(legacySrc, "broken");
  check(brokenGate.judgeLevelOf({ level: 300, totalLevel: 1000 }) === 300, "反证：只读 level 的写法在转生角色上拿到 300（判据可区分）");

  // 5.2 接线：把卷轴那行换回 role.level
  const bagLegacy = bagSrc.replace("const level = judgeLevelOf(role);", "const level = Math.max(1, Math.floor(Number(role.level) || 1));");
  check(!/const level = judgeLevelOf\(role\)/.test(bagLegacy) && /const level = judgeLevelOf\(role\)/.test(bagSrc), "反证：换回 role.level 会被卷轴接线判据判红");

  // 5.3 帧：删掉 totalLevel 那一行
  // roleUpdate 帧里有两处同款 totalLevel（1101 / 1304 行），反证要把两处都摘掉才算「帧不带」
  const realtimeNoTotal = realtimeSrc.replace(/totalLevel: totalLevelOf\(row\.level, row\.reborn_offset\),?/g, "");
  check(!/totalLevel: totalLevelOf\(row\.level, row\.reborn_offset\)/.test(realtimeNoTotal), "反证：帧不带 totalLevel 会被服务端同源判据判红");
  check(/totalLevel: totalLevelOf\(row\.level, row\.reborn_offset\)/.test(realtimeSrc), "反证对照：真实源码里那一行在");

  // 5.4 回执：删掉客户端抄回 totalLevel 的那一行
  const applierNoTotal = applierSrc.replace('if (typeof update.totalLevel === "number") role.totalLevel = update.totalLevel;', "");
  check(!/role\.totalLevel = update\.totalLevel/.test(applierNoTotal), "反证：不抄回 totalLevel 会被回填判据判红");

  // 5.5 弹窗（#2103）：把两处换回 findOnlineRole()?.level，对应接线判据必须判红
  const teleportLegacy = teleportSrc.replace("const roleLevel = role ? judgeLevelOf(role) : 0;", "const roleLevel = StorageManager.findOnlineRole()?.level ?? 0;");
  check(!/const roleLevel = role \? judgeLevelOf\(role\) : 0;/.test(teleportLegacy), "反证：传送弹窗换回当前等级会被接线判据判红");
  const worldLegacy = worldMapSrc.replace(/private static openedRoleLevel\(\): number \{[\s\S]{0,160}?judgeLevelOf\(role\)/, "private static openedRoleLevel(): number {\n    return StorageManager.findOnlineRole()?.level ?? 0;");
  check(!/judgeLevelOf\(role\)/.test(worldLegacy), "反证：世界地图换回当前等级会被 openedRoleLevel 判据判红");

  if (failures === 0) {
    console.log("\nPASS：等级门槛一律按累计等级判（口径 / 复现修复 / 接线 / 服务端同源 / 反证）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  console.error(error.stack);
  process.exitCode = 1;
}
