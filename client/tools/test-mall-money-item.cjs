#!/usr/bin/env node
/**
 * 商城上架货币道具 + 管理端物品增删（#2352）三端接线守点
 *
 * 只校验逻辑接线，不锁具体数值 / 文案外观：
 * 1. 服务端目录：品类 / 分类含 money、注入 MoneyItemRepository、上架校验与目录拼装认 money_items；
 * 2. 定价不变式：货币面值参与 ensurePriceSane 且售价 ≥ 面值（等额即可，杜绝低价买进使用刷绑定元宝）；
 * 3. 管理端：商城上架弹窗有货币道具分类与徽标；物品配置页有新建 / 删除入口；
 * 4. 客户端：可售清单含 moneyItems、购买本地预检放行、商城卡片类别行分流；
 * 5. 生成物：openapi / 双端 api 模型已同步。
 *
 * 用法：node client/tools/test-mall-money-item.cjs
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
  check(/MALL_GOOD_KINDS\s*=\s*\[[^\]]*"money"/.test(dto), "服务端可上架品类含 money");
  check(/MALL_CATEGORY_MONEY\s*=\s*"money"/.test(dto), "服务端上架分类含 money");
  check(/MALL_CATEGORY_GIFT,[\s\S]{0,120}MALL_CATEGORY_MONEY/.test(dto), "目录查询 category 放行 money");

  const pricing = read("server/src/modules/game-config/mall-pricing.service.ts");
  check(/private readonly moneyItems: MoneyItemRepository/.test(pricing), "商城服务注入 MoneyItemRepository");
  check(/this\.moneyItems\.listAll\(\)/.test(pricing), "目录拼装查 money_items 表");
  check(/kind:\s*"money"/.test(pricing), "目录条目标 kind=money");
  check(/const money = this\.moneyItems\.findByKey\(id\)/.test(pricing), "上架校验查 money_items 表");
  check(/query\.category === MALL_CATEGORY_MONEY/.test(pricing), "目录分类筛选按 kind 匹配货币道具");
  check(/const faceValue = money \?/.test(pricing) && /if \(faceValue > price\)/.test(pricing), "定价不变式：货币面值 ≤ 售价（等额即可）");

  // ── 2. 管理端物品增删 ──
  const itemController = read("server/src/modules/game-config/admin-item.controller.ts");
  check(/@Post\(\)/.test(itemController) && /create\(@Body\(\) dto: CreateItemDto\)/.test(itemController), "服务端有新建物品接口");
  check(/@Delete\(":id"\)/.test(itemController) && /remove\(@Param\("id"\) id: string\)/.test(itemController), "服务端有删除物品接口");
  const itemDto = read("server/src/modules/game-config/dto/item.dto.ts");
  check(/export class CreateItemDto/.test(itemDto) && /export class RemoveItemResultDto/.test(itemDto), "有新建与删除 DTO");
  const itemsPage = read("admin/src/pages/ItemsPage.tsx");
  check(/itemsApi\.create\(/.test(itemsPage) && /新建物品/.test(itemsPage), "物品配置页有新建入口");
  check(/itemsApi\.remove\(/.test(itemsPage) && /删除物品/.test(itemsPage), "物品配置页有删除入口");

  // ── 3. 管理端商城上架 ──
  const mallPage = read("admin/src/pages/MallPricingPage.tsx");
  check(/MONEY_CATEGORY\s*=\s*"money"/.test(mallPage), "管理端有货币道具分类常量");
  check(/<option value=\{MONEY_CATEGORY\}>货币道具<\/option>/.test(mallPage), "上架弹窗分类下拉有货币道具");
  check((mallPage.match(/Badge tone="gold">货币道具<\/Badge>/g) ?? []).length >= 2, "列表与候选有货币道具徽标");
  check(/kind === MONEY_CATEGORY/.test(mallPage), "候选/列表按货币道具分流展示");

  // ── 4. 客户端 ──
  const items = read("client/assets/configs/items.ts");
  const sellable = items.slice(items.indexOf("export function getSellableGoods"));
  check(/moneyItems[\s\S]*\.forEach\(/.test(sellable), "可售清单追加货币道具");
  check(/fashionData[\s\S]*\.forEach\(/.test(sellable), "货币道具段排在时装段之前（不参与时装按价重排）");

  const mallDialog = read("client/assets/ui/components/dialogs/MallDialog.ts");
  check(/isMoneyItem\(good\)[\s\S]{0,80}mall_good_kind_money/.test(mallDialog), "商城卡片类别行按货币道具显示");

  const texts = read("client/assets/configs/texts.ts");
  check(/mall_good_kind_money:\s*"货币道具"/.test(texts), "有货币道具类别文案");

  const mallService = read("client/assets/ui/core/storage/mall-service.ts");
  check(/getItem\(id\) \?\? getSellableGoods\(\)\.find/.test(mallService), "购买本地预检放行货币道具（在物品总表内）");

  // ── 5. 生成物 ──
  const models = read("admin/src/api/models.ts");
  check(/品类：equipment（装备）\/ drug（药品）\/[\s\S]{0,140}money（货币道具）/.test(models), "管理端生成类型含 money 品类");
  check(/export type CreateItem =/.test(models) && /export type RemoveItemResult =/.test(models), "管理端生成类型含物品新建 / 删除");
  const endpoints = read("admin/src/api/endpoints.ts");
  check(/create: \(body: CreateItem/.test(endpoints) && /remove: \(id: string/.test(endpoints), "管理端生成接口含 itemsApi.create / remove");

  if (failures === 0) {
    console.log("PASS：商城上架货币道具 + 管理端物品增删三端接线全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
