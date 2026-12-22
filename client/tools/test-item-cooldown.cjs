#!/usr/bin/env node
/**
 * 物品冷却钟（按类型）+ 背包格子冷却显示守点（#2055 建 / #2062 改口径）
 *
 * 口径：每类物品一道闸（药品 / 货币道具 / 卷轴 / 回城石 / 红包 / 装备 / 时装 / 背包操作），
 * 同类互斥、跨类不干扰。时长唯一来自服务端快照 `runtimeParams.itemUse` 的对应字段，
 * 不再按物品 id 分冷却，也不再读 `drugs.cooldown` / 固定 1 秒。
 *
 * 守六件事：
 * 1. **冷却钟真行为**：编译真实 ItemCooldowns + configs/itemUse —— note 起表 / 到期归零 /
 *    **同类互斥** / **跨类不干扰** / clear 清表；noteKind 用快照里的该类时长。
 * 2. **物品大类映射**：GOOD_TYPE → 冷却类型（材料 / 其他不参与）。
 * 3. **起表接线**：所有受管动作成功后都按自己的类型 noteKind（单条 / 批量 / 背包 ops / 时装）。
 * 4. **显示口径与技能一致**：按格子物品的类型取剩余，置灰 + `(remaining / 1000).toFixed(2)`。
 * 5. **驱动链**：Game.update → RoleUIManager → BagDialog → BagGridView。
 * 6. **反证**：任一环拆掉都要判红；单值全局钟与旧单品冷却 API 不许复活。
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

/**
 * 编译真实的 item-cooldown.ts + configs/itemUse.ts
 *
 * 两者都是**零 `cc` 依赖**的纯模块（itemUse 刻意不 import `types/good`，只做字符串映射），
 * 所以沙盒里不需要任何 `cc` 桩。守点里另有一条断言拿真实 `GOOD_TYPE` 枚举值比对映射，
 * 防止两边漂移。
 */
function compileItemCooldown() {
  const tscPath = findTsc();
  if (!tscPath) throw new Error("找不到 tsc：装 typescript 或用环境变量 TSC=/path/to/tsc 指定");
  const sandbox = path.join(os.tmpdir(), "olua-item-cooldown-client");
  const srcDir = path.join(sandbox, "src");
  const outDir = path.join(sandbox, "out");
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.mkdirSync(path.join(srcDir, "configs"), { recursive: true });
  fs.mkdirSync(path.join(srcDir, "ui/core/storage"), { recursive: true });
  fs.copyFileSync(path.join(PROJECT_ROOT, "assets/configs/itemUse.ts"), path.join(srcDir, "configs/itemUse.ts"));
  fs.copyFileSync(
    path.join(PROJECT_ROOT, "assets/ui/core/storage/item-cooldown.ts"),
    path.join(srcDir, "ui/core/storage/item-cooldown.ts"),
  );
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
        rootDir: srcDir,
        outDir,
        types: [],
      },
      files: [
        path.join(srcDir, "configs/itemUse.ts"),
        path.join(srcDir, "ui/core/storage/item-cooldown.ts"),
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
  console.log("— 一、按类型冷却钟真行为 —");
  const compiled = compileItemCooldown();
  const ItemCooldowns = require(compiled).default;
  const { applyItemUseParams, itemUseCooldownMs, itemUseKindOfGoodType, itemUseKindOfBatchKind } = require(
    path.join(path.dirname(compiled), "../../../configs/itemUse.js"),
  );

  const t0 = 1000000;
  ItemCooldowns.note("drug", 1000, t0);
  const r1 = ItemCooldowns.remainingOf("drug", t0 + 100);
  check(r1 > 0 && r1 <= 900, "note 起表后 remaining 落在窗内", `remaining=${r1}`);
  check(ItemCooldowns.remainingOf("drug", t0 + 1000) === 0, "到点归零", "");
  check(ItemCooldowns.remainingOf("drug", t0 + 2000) === 0, "过期后仍为 0（不重生）", "");

  // 同类互斥 / 跨类独立：这是 #2062 的核心口径
  ItemCooldowns.note("drug", 5000, t0);
  check(ItemCooldowns.remainingOf("equipment", t0 + 100) === 0, "药品冷却中装备不受影响（跨类不干扰）", "");
  check(ItemCooldowns.remainingOf("redPacket", t0 + 100) === 0, "药品冷却中红包不受影响（跨类不干扰）", "");
  check(ItemCooldowns.remainingOf("bagOp", t0 + 100) === 0, "药品冷却中背包操作不受影响（跨类不干扰）", "");
  check(ItemCooldowns.remainingOf("drug", t0 + 100) > 0, "药品自己仍在冷却（同类互斥）", "");

  // 第二类各自起表，互不覆盖
  ItemCooldowns.note("equipment", 3000, t0);
  const drugLeft = ItemCooldowns.remainingOf("drug", t0 + 100);
  const equipLeft = ItemCooldowns.remainingOf("equipment", t0 + 100);
  check(drugLeft > 4800 && equipLeft > 2800 && equipLeft < 3000, "两类各自计时（不是同一道闸）", `drug=${drugLeft} equip=${equipLeft}`);

  ItemCooldowns.note("drug", 0, t0 + 100);
  check(ItemCooldowns.remainingOf("drug", t0 + 100) === 0, "note ≤0 = 清掉该类（0 = 不限制）", "");
  check(ItemCooldowns.remainingOf("equipment", t0 + 100) > 0, "清一类不动别类", "");

  // 快照没到时是 0：noteKind 不起表；配置下发后按该类的值起表
  check(itemUseCooldownMs("drug") === 0, "快照未到 = 0（没有本地第二份出厂值）", `${itemUseCooldownMs("drug")}`);
  ItemCooldowns.noteKind("drug", t0);
  check(ItemCooldowns.remainingOf("drug", t0) === 0, "配置 0 时 noteKind 不起表", "");
  applyItemUseParams({ drugMs: 2500, equipmentMs: 800 });
  check(itemUseCooldownMs("drug") === 2500, "applyItemUseParams 写入药品时长", `${itemUseCooldownMs("drug")}`);
  check(itemUseCooldownMs("equipment") === 800, "applyItemUseParams 写入装备时长", `${itemUseCooldownMs("equipment")}`);
  check(itemUseCooldownMs("redPacket") === 0, "没给的字段保持 0（Partial 快照）", "");
  ItemCooldowns.noteKind("drug", t0);
  check(ItemCooldowns.remainingOf("drug", t0 + 100) === 2400, "noteKind 用快照里该类自己的毫秒数", `${ItemCooldowns.remainingOf("drug", t0 + 100)}`);
  // 前面 t0 手动起过 3 秒装备钟：起药品的钟不该把它改成 800ms 起的新表（仍是原来那份 ~2900）
  const equipLeftAfterDrug = ItemCooldowns.remainingOf("equipment", t0 + 100);
  check(equipLeftAfterDrug > 2800, "起药品的钟不会顺手重起装备的钟", `${equipLeftAfterDrug}`);
  applyItemUseParams({ drugMs: -1 });
  check(itemUseCooldownMs("drug") === 0, "负数配置夹到 0", `${itemUseCooldownMs("drug")}`);
  ItemCooldowns.noteKind("drug", t0);
  check(ItemCooldowns.remainingOf("drug", t0) === 0, "配置 0 → noteKind 清该类", "");
  ItemCooldowns.note("drug", 10000, t0);
  ItemCooldowns.note("fashion", 10000, t0);
  ItemCooldowns.clear();
  check(
    ItemCooldowns.remainingOf("drug", t0) === 0 && ItemCooldowns.remainingOf("fashion", t0) === 0,
    "clear 清表（换角色用）",
    "",
  );

  const icSource = read("assets/ui/core/storage/item-cooldown.ts");
  check(/new Map/.test(icSource), "按类型分表（Map<类型, 到点时刻>）", "");
  check(!/private static until = 0/.test(icSource), "反证：单值全局钟不许复活", "");
  check(!/noteDrug|noteFixed|FIXED_ITEM_USE_COOLDOWN_MS/.test(icSource), "旧的单品冷却 API 已退场", "");
  check(!/noteGlobal/.test(icSource), "反证：noteGlobal（全局一道）不许复活", "");
  //#endregion

  //#region 二、物品大类 → 冷却类型
  console.log("— 二、物品大类映射（拿真实 GOOD_TYPE 枚举值比对，防两处漂移）—");
  // 直接从真实 types/good.ts 截枚举值（不 import 那个模块，避免为 Vec2 拉 cc）
  const goodSource = read("assets/types/good.ts");
  const enumBlock = (goodSource.match(/export enum GOOD_TYPE \{[\s\S]*?\n\}/) ?? [""])[0];
  const goodValues = [...enumBlock.matchAll(/=\s*"([^"]+)"/g)].map((m) => m[1]);
  check(goodValues.length >= 8, "从 types/good.ts 读到 GOOD_TYPE 的取值", `${goodValues.join(",")}`);
  for (const value of goodValues) {
    const kind = itemUseKindOfGoodType(value);
    if (value === "material" || value === "other") {
      check(kind === null, `${value} 不参与冷却`, `${kind}`);
    } else {
      check(kind !== null, `${value} 有对应的冷却类型（映射没漏）`, "null");
    }
  }
  check(itemUseKindOfGoodType("drug") === "drug", "药品 → drug", "");
  check(itemUseKindOfGoodType("money") === "money", "货币道具 → money", "");
  check(itemUseKindOfGoodType("scroll") === "scroll", "升级卷轴 → scroll", "");
  check(itemUseKindOfGoodType("return_stone") === "returnStone", "回城石 → returnStone", "");
  check(itemUseKindOfGoodType("red_packet") === "redPacket", "红包 → redPacket", "");
  check(itemUseKindOfGoodType("equipment") === "equipment", "装备 → equipment", "");
  check(itemUseKindOfGoodType(null) === null, "null 类型不参与冷却", "");
  check(itemUseKindOfBatchKind("levelScroll") === "scroll", "批量回执 levelScroll → scroll（两套名字翻译）", "");
  check(itemUseKindOfBatchKind("unknown") === null, "unknown 不占冷却", "");
  check(!/from "\.\.\/types\/good"/.test(read("assets/configs/itemUse.ts")), "配置模块不引 types/good（零 cc 依赖，反证）", "");
  //#endregion

  //#region 三、起表接线（源级）
  console.log("— 三、起表接线（各动作按自己的类型 noteKind）—");
  const bagService = read("assets/ui/core/storage/bag-service.ts");
  check(bagService.includes('import ItemCooldowns from "./item-cooldown"'), "bag-service 引入冷却钟", "");
  check(bagService.includes("itemUseKindOfBatchKind"), "批量使用按回执的 kind 分类起表", "");
  check(/ItemCooldowns\.noteKind\(body\.action === "equip" \|\| body\.action === "unequip" \? "equipment" : "bagOp"\)/.test(bagService), "bagOp：穿脱归装备、其余归背包操作", "");
  check(/ItemCooldowns\.noteKind\("drug"\)/.test(bagService), "药品成功 → noteKind(drug)", "");
  check(/ItemCooldowns\.noteKind\("money"\)/.test(bagService), "货币道具成功 → noteKind(money)", "");
  check(/ItemCooldowns\.noteKind\("scroll"\)/.test(bagService), "升级卷轴成功 → noteKind(scroll)", "");
  check(/ItemCooldowns\.noteKind\("returnStone"\)/.test(bagService), "回城石成功 → noteKind(returnStone)", "");
  check(/ItemCooldowns\.noteKind\("redPacket"\)/.test(bagService), "红包成功 → noteKind(redPacket)", "");
  const fashionService = read("assets/ui/core/storage/fashion-service.ts");
  check((fashionService.match(/ItemCooldowns\.noteKind\("fashion"\)/g) ?? []).length >= 3, "时装购买 / 穿 / 脱三条成功路径都 noteKind(fashion)", "");
  check(fashionService.includes('import ItemCooldowns from "./item-cooldown"'), "fashion-service 引入冷却钟", "");
  check(!/noteGlobal/.test(bagService + fashionService), "反证：旧的 noteGlobal 调用不许复活", "");
  check(!/noteDrug|noteFixed/.test(bagService + fashionService), "旧的单品起表调用全部退场", "");
  //#endregion

  //#region 四、显示口径与技能一致（源级）
  console.log("— 四、背包格子显示与技能同款（按格子类型取剩余）—");
  const gridView = read("assets/ui/components/panel/BagGridView.ts");
  const slotView = read("assets/ui/components/common/GoodSlotView.ts");
  check(/icon\.grayscale = cooling/.test(slotView), "冷却中图标置灰（grayscale）", "");
  check(slotView.includes("const cooling = Boolean(text)"), "冷却结束恢复原色（cooling=false）", "");
  check(gridView.includes("(remaining / 1000).toFixed(2)"), "倒计时文案 = 秒数最多 2 位小数（与 ShortcutKeySlot 同款）", "");
  check(gridView.includes("itemUseKindOfGoodType(getItem(bagCell.id)?.type)"), "冷却判定按格子物品的大类取类型", "");
  check(/ItemCooldowns\.remainingOf\(cooldownKind\)/.test(gridView), "remainingOf 带该格类型（不是全局一个值）", "");
  const updateBlock = gridView.match(/updateCooldowns\(\) \{[\s\S]{0,1800}\n  \}/);
  check(!!updateBlock, "BagGridView.updateCooldowns 存在", "");
  check(updateBlock && /setCooldown\(remaining > 0[\s\S]{0,80}: null\)/.test(updateBlock[0]), "冷却状态经 setCooldown 下传（网格不直接改图标）", "");
  check(updateBlock && /slotViews\[rowIndex\]\[colIndex\]\.setCooldown/.test(updateBlock[0]), "逐格更新走 GoodSlotView 接口（运行时实例化的 GoodSlot）", "");
  const parts = read("assets/ui/helpers/parts/item-parts.ts");
  check(parts.includes("GOOD_COOLDOWN_NODE_NAME"), "标签节点名与冷却钟模块同一常量", "");
  // #2281：冷却标签烘进 Slot / GoodIcon prefab，View 只切 active 与点击穿透
  const goodSlotPrefabText = read("assets/ui/prefabs/lib/GoodSlot.prefab");
  check(goodSlotPrefabText.includes('"_name": "good_cooldown"'), "冷却标签烘进 GoodSlot.prefab", "");
  const iconView = read("assets/ui/components/common/GoodIconView.ts");
  check(/markClickThrough\(this\.cooldownNode\)/.test(iconView + slotView), "冷却标签点击穿透（纯展示不拦命中）", "");
  // #2293：冷却标签样式已烘进 Slot.prefab（上面已守），生成期只读镜像供改版面；
  // configs/role.ts 不再持有 cooldown 样式（零豁免），只留运行时数据接口。
  const cooldownSnapshot = read("tools/config-snapshots/role.cjs");
  check(/"cooldown":\s*\{/.test(cooldownSnapshot), "冷却标签样式在生成期只读镜像（不在 configs）", "");
  const roleConfig = read("assets/configs/role.ts");
  check(!/cooldown:\s*\{/.test(roleConfig), "configs/role.ts 不再持有 cooldown 样式（#2293 零豁免）", "");
  //#endregion

  //#region 五、驱动链（源级）
  console.log("— 五、驱动链 Game → RoleUIManager → BagDialog → BagGridView —");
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

  //#region 六、配置来源与边界（源级）
  console.log("— 六、配置来源与边界 —");
  const configSource = read("assets/configs/itemUse.ts");
  check(configSource.includes("runtimeParams.itemUse"), "配置来源写明是服务端快照段", "");
  check(configSource.includes("const cooldowns: Record<ItemUseKind, number> = {"), "本地没有第二份出厂值（八类初始 0）", "");
  check(/const cooldowns: Record<ItemUseKind, number> = \{[\s\S]{0,200}drug: 0/.test(configSource), "出厂药品冷却是 0（不显示冷却）", "");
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
  console.log("\n物品冷却钟（按类型）+ 背包格子冷却显示：真行为 / 映射 / 起表 / 显示口径 / 驱动链 / 边界，全部通过");
}
