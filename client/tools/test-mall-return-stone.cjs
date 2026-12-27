#!/usr/bin/env node
/**
 * 商城上架回城石（传送石，#1780 的商城接线）三端守点
 *
 * 只校验逻辑接线，不锁具体数值 / 文案外观：
 * 1. 服务端：品类 / 分类含 return_stone、注入 ReturnStoneRepository、上架校验与目录拼装认 return_stones；
 * 2. 定价与入包：沿用 sellPriceOf / itemTypeOf / resolveMaxStack 现成链路，不另起第二套；
 * 3. 管理端：商城上架弹窗有回城石分类、下拉与徽标；
 * 4. 客户端：可售清单含 returnStones、类别行分流回城石、购买预检放行；
 * 5. 生成物：openapi / 双端 api 模型已同步。
 *
 * 用法：node client/tools/test-mall-return-stone.cjs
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
  check(/MALL_GOOD_KINDS\s*=\s*\[[^\]]*"return_stone"/.test(dto), "服务端可上架品类含 return_stone");
  check(/MALL_CATEGORY_RETURN_STONE\s*=\s*"return_stone"/.test(dto), "服务端上架分类含 return_stone");
  check(/MALL_CATEGORY_ITEM,[\s\S]{0,120}MALL_CATEGORY_RETURN_STONE/.test(dto), "目录查询 category 放行 return_stone");

  const pricing = read("server/src/modules/game-config/mall-pricing.service.ts");
  check(/private readonly returnStones: ReturnStoneRepository/.test(pricing), "商城服务注入 ReturnStoneRepository");
  check(/this\.returnStones\.listAll\(\)/.test(pricing), "目录拼装查 return_stones 表");
  check(/kind:\s*"return_stone"/.test(pricing), "目录条目标 kind=return_stone");
  check(/const stone = this\.returnStones\.findByKey\(id\)/.test(pricing), "上架校验查 return_stones 表");
  check(/query\.category === MALL_CATEGORY_RETURN_STONE/.test(pricing), "目录分类筛选按 kind 匹配回城石");

  const cache = read("server/src/common/runtime-config-cache.ts");
  check(/const stone = returnStoneRows\?\.get\(id\)\?\.sellPrice/.test(cache), "回收价 sellPriceOf 覆盖 return_stones（定价不变式同源）");
  check(/if \(returnStoneRows\?\.has\(id\)\) return "return_stone"/.test(cache), "itemTypeOf 认得回城石（购买入包同源）");
  const resolveMaxStack = cache.slice(cache.indexOf("export function resolveMaxStack"));
  check(/returnStoneOf\(id\)/.test(resolveMaxStack.slice(0, resolveMaxStack.indexOf("//#endregion"))), "resolveMaxStack 覆盖回城石堆叠上限");

  // ── 2. 管理端商城上架 ──
  const mallPage = read("admin/src/pages/MallPricingPage.tsx");
  check(/RETURN_STONE_CATEGORY\s*=\s*"return_stone"/.test(mallPage), "管理端有回城石分类常量");
  check(/<option value=\{RETURN_STONE_CATEGORY\}>回城石<\/option>/.test(mallPage), "上架弹窗分类下拉有回城石");
  check((mallPage.match(/Badge tone="jade">回城石<\/Badge>/g) ?? []).length >= 2, "列表与候选有回城石徽标");
  check(/kind === RETURN_STONE_CATEGORY/.test(mallPage), "候选/列表按回城石分流展示");
  check(/isNonEquipment/.test(mallPage) && /kind === RETURN_STONE_CATEGORY/.test(mallPage), "回城石按非装备显示部位与品质列");

  // ── 3. 客户端 ──
  const items = read("client/assets/configs/items.ts");
  const sellable = items.slice(items.indexOf("export function getSellableGoods"));
  check(/returnStones[\s\S]*\.forEach\(/.test(sellable), "可售清单追加 returnStones");
  check(/materials[\s\S]*\.forEach\([\s\S]*returnStones[\s\S]*\.forEach\([\s\S]*fashionData/.test(sellable), "回城石段排在时装之前（不参与时装按价重排）");
  check(/registerItems\(returnStones, "return_stone"\)/.test(items), "物品总表登记回城石");

  const mallDialog = read("client/assets/ui/components/dialogs/MallDialog.ts");
  check(/isReturnStone\(good\)[\s\S]{0,60}mall_good_kind_return_stone/.test(mallDialog), "商城卡片类别行按回城石分流");
  check(/isMallFashion\(good\)[\s\S]{0,100}mall_good_kind_fashion/.test(mallDialog), "时装分流仍在回城石之前");

  const texts = read("client/assets/configs/texts.ts");
  check(/mall_good_kind_return_stone:\s*"回城石"/.test(texts), "有回城石类别文案");

  const mallService = read("client/assets/ui/core/storage/mall-service.ts");
  check(/getItem\(id\) \?\? getSellableGoods\(\)\.find/.test(mallService), "购买本地预检放行回城石（在物品总表内）");

  // ── 4. 生成物 ──
  const models = read("admin/src/api/models.ts");
  check(/return_stone（回城石）/.test(models), "管理端生成类型含回城石品类");
  const clientModels = read("client/assets/ui/utils/net/ApiModels.ts");
  check(/return_stone（回城石）/.test(clientModels), "客户端生成类型含回城石品类");
  const openapi = read("server/openapi.json");
  check(/return_stone（回城石）/.test(openapi), "OpenAPI 含回城石品类描述");

  if (failures === 0) {
    console.log("PASS：商城上架回城石三端接线全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
