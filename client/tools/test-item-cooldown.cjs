#!/usr/bin/env node
/**
 * 物品使用冷却钟 + 背包格子冷却显示守点（#2037）
 *
 * 功能：物品「使用冷却」要有与技能一致的显示 —— 冷却中图标置灰 + 居中倒计时（最多 2 位小数）。
 * 数据源是 item-cooldown 冷却钟（成功使用即起表），显示在 BagGridView.updateCooldowns 每帧刷新。
 *
 * 守五件事：
 * 1. **冷却钟真行为**：编译真实 ItemCooldowns —— note 起表 / 到期自动清表 / remainingOf 不重生；
 *    noteDrug 按配置秒 ×1000（未配置 / 0 = 无冷却）；noteFixed 固定 1 秒；clear 清表。
 * 2. **起表接线**：单条 useDrug → noteDrug(cell.id, good.cooldown)、useMoneyItem / useRedPacket →
 *    noteFixed；批量 useGoodsBatch 按 uses[] 逐条回填（只认 ok=true，kind 分流）。
 * 3. **显示口径与技能一致**：updateCooldowns 置灰 = `icon.grayscale = true`、倒计时 =
 *    `(remaining / 1000).toFixed(2)` 居中标签（ShortcutKeySlot 同款）；无冷却恢复 grayscale=false
 *    并隐藏标签；标签挂在格子下、命名 good_cooldown、默认隐藏、点击穿透。
 * 4. **驱动链**：Game.update → RoleUIManager.updateBagCooldowns → BagDialog.updateCooldowns
 *    （弹窗关着短路）→ BagGridView.updateCooldowns；BagDialogView 接口带 updateCooldowns。
 * 5. **反证**：把置灰 / 倒计时 / 起表 / 驱动任一环拆掉都要判红（源级断言对精确写法）。
 *
 * 只守关系与判定口径，不锁注释 / 像素。
 * 用法：node client/tools/test-item-cooldown.cjs（找不到 tsc 时用 TSC=/path/to/tsc）
 */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");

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

/** 编译 item-cooldown.ts（纯模块、零 cc 依赖：不需要垫片） */
function compileItemCooldown() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-item-cooldown-client");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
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
        noEmitOnError: false,
        rootDir: path.join(PROJECT_ROOT, "assets"),
        outDir,
        types: [],
      },
      files: [path.join(PROJECT_ROOT, "assets/ui/core/storage/item-cooldown.ts")],
    }),
  );
  const result = spawnSync(process.execPath, [tscPath, "-p", configPath], { encoding: "utf8" });
  const compiled = path.join(outDir, "ui/core/storage/item-cooldown.js");
  if (result.status !== 0 && !fs.existsSync(compiled)) {
    throw new Error(`item-cooldown 编译失败（tsc ${result.status}）\n${result.stdout || ""}${result.stderr || ""}`);
  }
  return compiled;
}

try {
  //#region 一、冷却钟真行为（编译真实 ItemCooldowns）
  console.log("— 一、冷却钟真行为（编译真实 ItemCooldowns）—");
  const ItemCooldowns = require(compileItemCooldown()).default;
  const FIXED = require(compileItemCooldown()).FIXED_ITEM_USE_COOLDOWN_MS;

  let t0 = 1000000;
  ItemCooldowns.note("money_a", 1000, t0);
  const r1 = ItemCooldowns.remainingOf("money_a", t0 + 100);
  check(r1 > 0 && r1 <= 900, "note 起表后 remaining 落在窗内", `remaining=${r1}`);
  check(ItemCooldowns.remainingOf("money_a", t0 + 1000) === 0, "到点归零", "");
  check(ItemCooldowns.remainingOf("money_a", t0 + 2000) === 0, "过期后仍为 0（不重生）", "");

  ItemCooldowns.note("scroll", 5000, t0);
  ItemCooldowns.note("scroll", 0, t0 + 100);
  check(ItemCooldowns.remainingOf("scroll", t0 + 100) === 0, "note ≤0 = 清掉旧表（无冷却物品不留显示）", "");

  ItemCooldowns.noteDrug("drug_a", 2, t0);
  check(ItemCooldowns.remainingOf("drug_a", t0) === 2000, "noteDrug：配置秒 ×1000", "");
  ItemCooldowns.noteDrug("drug_b", undefined, t0);
  check(ItemCooldowns.remainingOf("drug_b", t0) === 0, "noteDrug 未配置 = 无冷却", "");
  ItemCooldowns.noteDrug("drug_c", 0, t0);
  check(ItemCooldowns.remainingOf("drug_c", t0) === 0, "noteDrug 0 = 无冷却", "");
  ItemCooldowns.noteDrug("drug_d", -3, t0);
  check(ItemCooldowns.remainingOf("drug_d", t0) === 0, "noteDrug 负数按 0（不倒扣）", "");

  check(FIXED === 1000, "FIXED_ITEM_USE_COOLDOWN_MS = 1000（镜像服务端 1 秒冷却）", `${FIXED}`);
  ItemCooldowns.noteFixed("packet_a", t0);
  check(ItemCooldowns.remainingOf("packet_a", t0) === 1000, "noteFixed 固定 1 秒", "");

  ItemCooldowns.note("keep", 10000, t0);
  ItemCooldowns.clear();
  check(ItemCooldowns.remainingOf("keep", t0) === 0, "clear 清表（换角色用）", "");

  // 读时淘汰：过期条目被 remainingOf 顺手删掉，Map 不无界增长（内部行为，源级反证看实现）
  const icSource = read("assets/ui/core/storage/item-cooldown.ts");
  check(icSource.includes("this.until.delete(itemId)"), "过期条目读时淘汰（防 Map 无界增长）", "");
  //#endregion

  //#region 二、起表接线（源级）
  console.log("— 二、起表接线（bag-service 三条单条 + 批量回填）—");
  const bagService = read("assets/ui/core/storage/bag-service.ts");
  check(bagService.includes('import ItemCooldowns from "./item-cooldown"'), "bag-service 引入冷却钟", "");
  check(bagService.includes("ItemCooldowns.noteDrug(cell.id, good.cooldown)"), "useDrug 成功 → noteDrug(格子 id, 配置秒)", "");
  const moneyNote = bagService.match(/money_use_success_tip[\s\S]{0,300}?ItemCooldowns\.noteFixed\(cell\.id\)/);
  check(!!moneyNote, "useMoneyItem 成功 → noteFixed", "");
  const packetNote = bagService.match(/red_packet_use_success_tip[\s\S]{0,300}?ItemCooldowns\.noteFixed\(cell\.id\)/);
  check(!!packetNote, "useRedPacket 成功 → noteFixed", "");
  // 批量回填：只认 ok=true、按 kind 分流（money/redPacket 固定 1 秒；drug 读配置）
  const batchFeed = bagService.match(/for \(const use of result\.uses[\s\S]{0,700}?noteDrug\(use\.id, good\.cooldown\)/);
  check(!!batchFeed, "批量按 uses[] 逐条回填（drug 读配置秒）", "");
  check(batchFeed && batchFeed[0].includes("if (!use.ok) continue"), "批量回填只认 ok=true 的条目", "");
  check(batchFeed && batchFeed[0].includes('use.kind === "money"') && batchFeed[0].includes('use.kind === "redPacket"'), "批量 money/redPacket → noteFixed", "");
  check(!/noteFixed\(\s*\)/.test(bagService), "noteFixed 都带物品 id（不记匿名表）", "");
  // 反证：起表若写在失败路径（ok=false 也 note）要判红 —— ok 过滤与 note 顺序绑定
  check(!/if \(!use\.ok\)[\s\S]{0,80}noteFixed/.test(bagService), "失败条目不起表（冷却钟只记成功）", "");
  //#endregion

  //#region 三、显示口径与技能一致（源级）
  console.log("— 三、背包格子显示与技能同款（置灰 + toFixed(2) 倒计时）—");
  const gridView = read("assets/ui/components/panel/BagGridView.ts");
  check(gridView.includes("icon.grayscale = true"), "冷却中图标置灰（grayscale）", "");
  check(gridView.includes("icon.grayscale = false"), "冷却结束恢复原色", "");
  check(gridView.includes("(remaining / 1000).toFixed(2)"), "倒计时文案 = 秒数最多 2 位小数（与 ShortcutKeySlot 同款）", "");
  check(gridView.includes("ItemCooldowns.remainingOf(bagCell.id)"), "冷却判定按格子里的物品 id 查钟", "");
  check(gridView.includes("GameUiHelper.createGoodCooldownLabel()"), "renderCell 给每格挂冷却标签", "");
  check(gridView.includes("GOOD_COOLDOWN_NODE_NAME"), "标签按统一节点名找（与零件同一来源）", "");
  const updateBlock = gridView.match(/updateCooldowns\(\) \{[\s\S]{0,1600}\n  \}/);
  check(!!updateBlock, "BagGridView.updateCooldowns 存在", "");
  // 反证：置灰必须以「冷却中」为条件 —— 无条件 grayscale = 把所有格子都画灰
  check(updateBlock && /if \(remaining > 0[\s\S]{0,400}grayscale = true/.test(updateBlock[0]), "置灰只在冷却中（remaining > 0 分支内）", "");
  check(updateBlock && /remaining > 0[\s\S]{0,400}else/.test(updateBlock[0]), "非冷却走恢复分支（else）", "");
  const parts = read("assets/ui/helpers/parts/item-parts.ts");
  check(parts.includes("node.active = false"), "冷却标签默认隐藏（renderCell 先建、updateCooldowns 再开）", "");
  check(parts.includes("markClickThrough(node)"), "冷却标签点击穿透（纯展示不拦命中）", "");
  check(parts.includes("GOOD_COOLDOWN_NODE_NAME"), "标签节点名与冷却钟模块同一常量", "");
  const roleConfig = read("assets/configs/role.ts");
  check(/cooldown:\s*\{/.test(roleConfig), "bagGridLayout.cooldown 样式配置存在（样式进配置）", "");
  //#endregion

  //#region 四、驱动链（源级）
  console.log("— 四、驱动链 Game → RoleUIManager → BagDialog → BagGridView —");
  const game = read("assets/ui/Game.ts");
  check(game.includes("RoleUIManager.updateBagCooldowns()"), "Game.update 每帧驱动背包冷却显示", "");
  const rum = read("assets/ui/core/RoleUIManager.ts");
  check(rum.includes("static updateBagCooldowns()"), "RoleUIManager.updateBagCooldowns 存在", "");
  check(rum.includes("this.bagDialog?.updateCooldowns()"), "RoleUIManager 转发给背包弹窗视图", "");
  check(/interface BagDialogView \{[\s\S]{0,200}updateCooldowns/.test(rum), "BagDialogView 接口带 updateCooldowns", "");
  const bagDialog = read("assets/ui/components/dialogs/BagDialog.ts");
  check(bagDialog.includes("updateCooldowns()"), "BagDialog.updateCooldowns 存在", "");
  const dialogUpdate = bagDialog.match(/updateCooldowns\(\) \{[\s\S]{0,300}\n  \}/);
  check(dialogUpdate && dialogUpdate[0].includes("!this.dialog.active"), "弹窗未打开短路（与 refresh 同一道闸）", "");
  check(dialogUpdate && dialogUpdate[0].includes("this.bagGrid?.updateCooldowns()"), "BagDialog 转发给网格", "");
  check(bagDialog.includes("this.bagGrid?.updateCooldowns()"), "网格冷却刷新被真正调用", "");
  // 反证：驱动链拆掉任何一环（Game 不调 / Manager 不转发 / Dialog 不转发）都断
  check(!/updateBagCooldowns\(\)\s*\{\s*\}/.test(rum), "updateBagCooldowns 不是空壳", "");
  //#endregion

  //#region 五、口径边界（源级）
  console.log("— 五、口径边界 —");
  check(!gridView.includes("remainingOf(") || gridView.includes("bagCell ? ItemCooldowns.remainingOf"), "空格不查钟（bagCell 判空在前）", "");
  check(icSource.includes("export const GOOD_COOLDOWN_NODE_NAME"), "节点名常量导出（零件与网格共用一份）", "");
  check(icSource.includes("FIXED_ITEM_USE_COOLDOWN_MS = 1000"), "固定冷却常量 = 1000", "");
  const roleCache = read("assets/ui/core/storage/role-cache.ts");
  check(roleCache.includes("ItemCooldowns.clear()"), "换角色列表清冷却钟（服务端键带角色段）", "");
  //#endregion
} catch (error) {
  console.error("异常中断：", error);
  failures += 1;
}

if (failures > 0) {
  console.log(`\nFAIL：${failures} 条断言未通过`);
  process.exitCode = 1;
} else {
  console.log("\n物品冷却钟 + 背包格子冷却显示：真行为 / 起表 / 显示口径 / 驱动链 / 边界，全部通过");
}
