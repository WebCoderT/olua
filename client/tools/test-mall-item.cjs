#!/usr/bin/env node
/**
 * 商城上架物品（items 表，#2362）三端接线守点
 *
 * 只校验逻辑接线，不锁具体数值 / 文案外观：
 * 1. 服务端：品类 / 分类含 item、注入 ItemRepository、上架校验与目录拼装认 items；
 * 2. 定价不变式：回收价沿用 sellPriceOf（已覆盖 items.sell_price），无需另起判据；
 * 3. 管理端：商城上架弹窗有物品分类与徽标；
 * 4. 客户端：可售清单含 materials、卡片类别行分流物品 / 药品 / 时装；
 * 5. 生成物：openapi / 双端 api 模型已同步。
 *
 * 用法：node client/tools/test-mall-item.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(PROJECT_ROOT, "..");
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8").replace(/\r\n/g, "\n");

let failures = 0;
const check = (ok, label, detail = "") => {
  if (ok) return;
  failures += 1;
  console.log(`  [!!] ${label}${detail ? "：" + detail : ""}`);
};

try {
  // ── 1. 服务端目录与上架校验 ──
  const dto = read("server/src/modules/game-config/dto/mall.dto.ts");
  check(/MALL_GOOD_KINDS\s*=\s*\[[^\]]*"item"/.test(dto), "服务端可上架品类含 item");
  check(/MALL_CATEGORY_ITEM\s*=\s*"item"/.test(dto), "服务端上架分类含 item");
  check(/MALL_CATEGORY_MONEY,[\s\S]{0,120}MALL_CATEGORY_ITEM/.test(dto), "目录查询 category 放行 item");

  const pricing = read("server/src/modules/game-config/mall-pricing.service.ts");
  check(/private readonly items: ItemRepository/.test(pricing), "商城服务注入 ItemRepository");
  check(/this\.items\.list\(\{ \.\.\.ALL \}\)/.test(pricing), "目录拼装查 items 表");
  check(/kind:\s*"item"/.test(pricing), "目录条目标 kind=item");
  check(/const item = this\.items\.findByKey\(id\)/.test(pricing), "上架校验查 items 表");
  check(/query\.category === MALL_CATEGORY_ITEM/.test(pricing), "目录分类筛选按 kind 匹配物品");

  const cache = read("server/src/common/runtime-config-cache.ts");
  check(/const item = itemRows\?\.get\(id\)\?\.sellPrice/.test(cache), "回收价 sellPriceOf 覆盖 items（定价不变式同源）");

  // ── 2. 管理端商城上架 ──
  const mallPage = read("admin/src/pages/MallPricingPage.tsx");
  check(/ITEM_CATEGORY\s*=\s*"item"/.test(mallPage), "管理端有物品分类常量");
  check(/<option value=\{ITEM_CATEGORY\}>物品<\/option>/.test(mallPage), "上架弹窗分类下拉有物品");
  check((mallPage.match(/Badge tone="muted">物品<\/Badge>/g) ?? []).length >= 2, "列表与候选有物品徽标");
  check(/kind === ITEM_CATEGORY/.test(mallPage), "候选/列表按物品分流展示");
  check(/kind === ITEM_CATEGORY/.test(mallPage) && /isNonEquipment/.test(mallPage), "物品按非装备显示部位与品质列");

  // ── 3. 客户端 ──
  const items = read("client/assets/configs/items.ts");
  const sellable = items.slice(items.indexOf("export function getSellableGoods"));
  check(/materials[\s\S]*\.forEach\(/.test(sellable), "可售清单追加 materials");
  check(/materials[\s\S]*\.forEach\([\s\S]*fashionData/.test(sellable), "物品段排在时装段之前（不参与时装按价重排）");

  const mallDialog = read("client/assets/ui/components/dialogs/MallDialog.ts");
  check(/isDrug\(good\)[\s\S]{0,80}mall_good_kind_drug[\s\S]{0,240}mall_good_kind_item/.test(mallDialog), "商城卡片类别行按物品 / 药品分流");
  check(/isMallFashion\(good\)[\s\S]{0,100}mall_good_kind_fashion/.test(mallDialog), "时装分流仍在物品之前");

  const texts = read("client/assets/configs/texts.ts");
  check(/mall_good_kind_item:\s*"物品"/.test(texts), "有物品类别文案");

  const mallService = read("client/assets/ui/core/storage/mall-service.ts");
  check(/getItem\(id\) \?\? getSellableGoods\(\)\.find/.test(mallService), "购买本地预检放行物品（在物品总表内）");

  // ── 4. 生成物 ──
  const models = read("admin/src/api/models.ts");
  check(/item（物品）/.test(models), "管理端生成类型含 item 品类");
  const openapi = read("server/openapi.json");
  check(/item（物品）/.test(openapi), "OpenAPI 含 item 品类描述");

  if (failures === 0) {
    console.log("PASS：商城上架物品三端接线全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
