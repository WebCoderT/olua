#!/usr/bin/env node
/**
 * 背包物品**全局**冷却钟 + 背包格子冷却显示守点（#2037 / #2055）
 *
 * #2055 起所有背包使用动作共用一道闸：药品 / 货币道具 / 卷轴 / 回城石 / 红包、
 * 穿脱装备、时装穿购、丢弃 / 整理 / 搬运。时长唯一来自服务端快照
 * `runtimeParams.itemUse.cooldownMs`，不再按物品 id 分冷却，也不读 drugs.cooldown / 固定 1 秒。
 *
 * 守五件事：
 * 1. **冷却钟真行为**：编译真实 ItemCooldowns + configs/itemUse —— note 起表 / 到期归零 /
 *    clear 清表；applyItemUseParams 改配置后 noteGlobal 用新时长（含 0 = 不限制）。
 * 2. **起表接线**：所有受管动作成功后都 noteGlobal（单条 / 批量 / 背包 ops / 时装）。
 * 3. **显示口径与技能一致**：置灰 + `(remaining / 1000).toFixed(2)` 居中标签。
 * 4. **驱动链**：Game.update → RoleUIManager → BagDialog → BagGridView。
 * 5. **反证**：任一环拆掉都要判红；旧的单品冷却 API 不许复活。
 *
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

/** 编译 item-cooldown.ts + configs/itemUse.ts（纯模块、零 cc 依赖） */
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
      files: [
        path.join(PROJECT_ROOT, "assets/configs/itemUse.ts"),
        path.join(PROJECT_ROOT, "assets/ui/core/storage/item-cooldown.ts"),
      ],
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
  //#region 一、冷却钟真行为（编译真实 ItemCooldowns + configs/itemUse）
  console.log("— 一、全局冷却钟真行为 —");
  const compiled = compileItemCooldown();
  const ItemCooldowns = require(compiled).default;
  const { applyItemUseParams, itemUseCooldownMs } = require(path.join(
    path.dirname(compiled),
    "../../../configs/itemUse.js",
  ));

  const t0 = 1000000;
  ItemCooldowns.note(1000, t0);
  const r1 = ItemCooldowns.remainingOf(t0 + 100);
  check(r1 > 0 && r1 <= 900, "note 起表后 remaining 落在窗内", `remaining=${r1}`);
  check(ItemCooldowns.remainingOf(t0 + 1000) === 0, "到点归零", "");
  check(ItemCooldowns.remainingOf(t0 + 2000) === 0, "过期后仍为 0（不重生）", "");

  ItemCooldowns.note(5000, t0);
  ItemCooldowns.note(0, t0 + 100);
  check(ItemCooldowns.remainingOf(t0 + 100) === 0, "note ≤0 = 清掉旧表（0 = 不限制）", "");

  // 快照没到时是 0：noteGlobal 不起表；配置下发后按新值起表
  check(itemUseCooldownMs() === 0, "快照未到 = 0（没有本地第二份出厂值）", `${itemUseCooldownMs()}`);
  ItemCooldowns.noteGlobal(t0);
  check(ItemCooldowns.remainingOf(t0) === 0, "配置 0 时 noteGlobal 不起表", "");
  applyItemUseParams({ cooldownMs: 2500 });
  check(itemUseCooldownMs() === 2500, "applyItemUseParams 覆写配置", `${itemUseCooldownMs()}`);
  ItemCooldowns.noteGlobal(t0);
  check(ItemCooldowns.remainingOf(t0 + 100) === 2400, "noteGlobal 用快照里的毫秒数起表", `${ItemCooldowns.remainingOf(t0 + 100)}`);
  // 换一张物品 id 也不影响：全局只有一道钟（这里用「不同 id 仍共用」的源级断言兜住）
  check(ItemCooldowns.remainingOf(t0 + 100) === 2400, "remainingOf 全局口径（没有按 id 分表）", "");
  applyItemUseParams({ cooldownMs: -1 });
  check(itemUseCooldownMs() === 0, "负数配置夹到 0", `${itemUseCooldownMs()}`);
  ItemCooldowns.noteGlobal(t0);
  check(ItemCooldowns.remainingOf(t0) === 0, "配置 0 → noteGlobal 清表", "");
  applyItemUseParams({ cooldownMs: 1000 });
  ItemCooldowns.note(10000, t0);
  ItemCooldowns.clear();
  check(ItemCooldowns.remainingOf(t0) === 0, "clear 清表（换角色用）", "");

  const icSource = read("assets/ui/core/storage/item-cooldown.ts");
  check(icSource.includes("new Map") === false, "不再按物品 id 分表（反证：Map 复活）", "");
  check(!/noteDrug|noteFixed|FIXED_ITEM_USE_COOLDOWN_MS/.test(icSource), "旧的单品冷却 API 已退场", "");
  //#endregion

  //#region 二、起表接线（源级）
  console.log("— 二、起表接线（所有受管动作成功后 noteGlobal）—");
  const bagService = read("assets/ui/core/storage/bag-service.ts");
  check(bagService.includes('import ItemCooldowns from "./item-cooldown"'), "bag-service 引入冷却钟", "");
  check(/result\.usedCount > 0\) ItemCooldowns\.noteGlobal\(\)/.test(bagService), "批量使用成功 → noteGlobal", "");
  check(/role\.revision = result\.revision;[\s\S]{0,200}ItemCooldowns\.noteGlobal\(\)/.test(bagService), "bagOp（穿脱 / 丢弃 / 整理 / 搬运）成功 → noteGlobal", "");
  check(/RoleUIManager\.refreshBag\(\);[\s\S]{0,220}ItemCooldowns\.noteGlobal\(\)/.test(bagService), "单条使用（药 / 钱 / 红包）成功 → noteGlobal", "");
  check(/level_scroll_use_success_tip[\s\S]{0,400}ItemCooldowns\.noteGlobal\(\)/.test(bagService), "升级卷轴成功 → noteGlobal", "");
  check(/MapTransition\.changeOnMap\([\s\S]{0,200}ItemCooldowns\.noteGlobal\(\)/.test(bagService), "回城石成功 → noteGlobal", "");
  const fashionService = read("assets/ui/core/storage/fashion-service.ts");
  check((fashionService.match(/ItemCooldowns\.noteGlobal\(\)/g) ?? []).length >= 3, "时装购买 / 穿 / 脱三条成功路径都 noteGlobal", "");
  check(fashionService.includes('import ItemCooldowns from "./item-cooldown"'), "fashion-service 引入冷却钟", "");
  check(!/noteDrug|noteFixed/.test(bagService + fashionService), "旧的单品起表调用全部退场", "");
  //#endregion

  //#region 三、显示口径与技能一致（源级）
  console.log("— 三、背包格子显示与技能同款（置灰 + toFixed(2) 倒计时）—");
  const gridView = read("assets/ui/components/panel/BagGridView.ts");
  check(gridView.includes("icon.grayscale = true"), "冷却中图标置灰（grayscale）", "");
  check(gridView.includes("icon.grayscale = false"), "冷却结束恢复原色", "");
  check(gridView.includes("(remaining / 1000).toFixed(2)"), "倒计时文案 = 秒数最多 2 位小数（与 ShortcutKeySlot 同款）", "");
  check(gridView.includes("ItemCooldowns.remainingOf()"), "冷却判定走全局钟（不传物品 id）", "");
  check(gridView.includes("GameUiHelper.createGoodCooldownLabel()"), "renderCell 给每格挂冷却标签", "");
  check(gridView.includes("GOOD_COOLDOWN_NODE_NAME"), "标签按统一节点名找（与零件同一来源）", "");
  const updateBlock = gridView.match(/updateCooldowns\(\) \{[\s\S]{0,1600}\n  \}/);
  check(!!updateBlock, "BagGridView.updateCooldowns 存在", "");
  check(updateBlock && /if \(remaining > 0[\s\S]{0,400}grayscale = true/.test(updateBlock[0]), "置灰只在冷却中（remaining > 0 分支内）", "");
  check(updateBlock && /remaining > 0[\s\S]{0,400}else/.test(updateBlock[0]), "非冷却走恢复分支（else）", "");
  const parts = read("assets/ui/helpers/parts/item-parts.ts");
  check(parts.includes("node.active = false"), "冷却标签默认隐藏", "");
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
  check(dialogUpdate && dialogUpdate[0].includes("!this.dialog.active"), "弹窗未打开短路", "");
  check(dialogUpdate && dialogUpdate[0].includes("this.bagGrid?.updateCooldowns()"), "BagDialog 转发给网格", "");
  check(!/updateBagCooldowns\(\)\s*\{\s*\}/.test(rum), "updateBagCooldowns 不是空壳", "");
  //#endregion

  //#region 五、配置来源与边界（源级）
  console.log("— 五、配置来源与边界 —");
  const configSource = read("assets/configs/itemUse.ts");
  check(configSource.includes("runtimeParams.itemUse.cooldownMs"), "配置来源写明是服务端快照段", "");
  check(configSource.includes("let cooldownMs = 0"), "本地没有第二份出厂值（初始 0）", "");
  const snapshot = read("assets/configs/apply-snapshot.ts");
  check(snapshot.includes("applyItemUseParams(params.itemUse)"), "快照落库时覆写物品冷却", "");
  check(icSource.includes("export const GOOD_COOLDOWN_NODE_NAME"), "节点名常量导出（零件与网格共用一份）", "");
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
  console.log("\n全局物品冷却钟 + 背包格子冷却显示：真行为 / 起表 / 显示口径 / 驱动链 / 边界，全部通过");
}
