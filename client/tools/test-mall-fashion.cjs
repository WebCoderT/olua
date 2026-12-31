#!/usr/bin/env node
/**
 * 商城上架时装守点（#2088）：三端契约
 *
 * 时装是「外观-only」商品 —— 上架后玩家在商城买它，写进 fashionsOwned，
 * **不进背包**。它与时装弹窗自己的购买链路（fashionBuy）是两条独立入口，
 * 但都写同一份拥有清单。本守点只守接线关系，不锁具体文案 / 数值：
 *
 * 1. 服务端目录：商城可上架品类含 fashion、目录查 fashions 表、上架校验认时装；
 * 2. 服务端发货：purchaseMallGood 在入包分支之前截住时装，走 fashionsOwned 且查重；
 * 3. 管理端：上架弹窗有「时装」分类与 kind 徽标，不与药品混为一谈；
 * 4. 客户端：可售清单含时装包装对象、购买本地预检放行时装、回执刷新 fashionsOwned；
 * 5. 生成物：DTO 的 kind / category 取值含 fashion（gen:api 已跑过）。
 *
 * 用法：node client/tools/test-mall-fashion.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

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

try {
  // ── 1. 服务端目录与上架校验 ──
  const dto = readRepo("server/src/modules/game-config/dto/mall.dto.ts");
  check(/MALL_GOOD_KINDS\s*=\s*\[[^\]]*"fashion"/.test(dto), "服务端可上架品类含 fashion");
  check(/MALL_CATEGORY_FASHION\s*=\s*"fashion"/.test(dto), "服务端上架分类含 fashion");
  // 技能书插在药品与时装之间（#2164），这里只要求两个常量仍在同一个白名单表达式里
  check(/MALL_CATEGORY_DRUG,[\s\S]{0,120}MALL_CATEGORY_FASHION/.test(dto), "目录查询 category 放行 fashion");

  const pricing = readRepo("server/src/modules/game-config/mall-pricing.service.ts");
  check(/private readonly fashions: FashionRepository/.test(pricing), "商城服务注入 FashionRepository");
  check(/this\.fashions\.list\(\{ \.\.\.ALL \}\)/.test(pricing), "目录拼装查 fashions 表");
  check(/kind:\s*"fashion"/.test(pricing), "目录条目标 kind=fashion");
  check(/const fashion = this\.fashions\.findByKey\(id\)/.test(pricing), "上架校验查 fashions 表");
  check(
    queryCheck(pricing),
    "目录分类筛选按 kind 匹配药品与时装",
  );
  function queryCheck(src) {
    // 中间多了技能书那一档，但「药品 / 时装都按 kind 匹配」的接线仍必须成立
    return /query\.category === MALL_CATEGORY_DRUG[\s\S]{0,200}query\.category === MALL_CATEGORY_FASHION/.test(src);
  }

  // ── 2. 服务端购买发货 ──
  const roles = readRepo("server/src/modules/roles/roles.service.ts");
  const purchaseStart = roles.indexOf("purchaseMallGood(");
  const purchaseEnd = roles.indexOf("fashionBuy(", purchaseStart);
  const purchase = roles.slice(purchaseStart, purchaseEnd);
  check(/const fashion = this\.fashions\.findByKey\(dto\.goodId\)/.test(purchase), "购买链路按时装表判定商品");
  check(/owned\.includes\(fashion\.id\)/.test(purchase), "购买时装查重（已拥有拒收）");
  check(/data\.fashionsOwned = owned/.test(purchase), "购买时装写入拥有清单");
  check(
    purchase.indexOf("this.fashions.findByKey(dto.goodId)") < purchase.indexOf("placeGoodsIntoBag"),
    "时装分支在入包分支之前（不被误判为背包物品）",
  );
  check(/FASHION_NOT_OFFERED/.test(purchase), "重复购买走时装专属业务码");

  // ── 3. 管理端 ──
  const page = readRepo("admin/src/pages/MallPricingPage.tsx");
  check(/FASHION_CATEGORY\s*=\s*"fashion"/.test(page), "管理端有时装分类常量");
  check(/<option value=\{FASHION_CATEGORY\}>时装<\/option>/.test(page), "上架弹窗分类下拉有时装");
  check((page.match(/Badge tone="gold">时装<\/Badge>/g) ?? []).length >= 2, "列表与候选有时装徽标");
  check(/isMallFashion|item\.kind === FASHION_CATEGORY/.test(page), "候选/列表按时装分流展示");

  // ── 4. 客户端 ──
  const items = readClient("assets/configs/items.ts");
  check(/fashionData[\s\S]*getSellableGoods/.test(items) || /getSellableGoods[\s\S]*fashionData/.test(items), "可售清单引用时装数据");
  check(/fashionData[\s\S]*\.forEach\(/.test(items.slice(items.indexOf("getSellableGoods"))), "可售清单追加时装包装对象");
  check(/export function isMallFashion/.test(items), "有时装判定函数");
  check(/mallFashion:\s*true/.test(items), "时装包装对象带判定标记");

  const mallDialog = readClient("assets/ui/features/mall/MallDialog.ts");
  // 技能书分支排在时装前面（#2164），两者都还走同一条 getText 类别行
  check(/isMallFashion\(good\)[\s\S]{0,100}mall_good_kind_fashion/.test(mallDialog), "商城卡片类别行按时装显示");

  const mallService = readClient("assets/ui/core/storage/mall-service.ts");
  check(/getItem\(id\) \?\? getSellableGoods\(\)\.find/.test(mallService), "购买本地预检放行时装（不只查物品总表）");
  check(/Array\.isArray\(data\.fashionsOwned\)/.test(mallService), "购买回执刷新 fashionsOwned");

  const texts = readClient("assets/configs/texts.ts");
  check(/mall_good_kind_fashion:\s*"时装"/.test(texts), "有时装类别文案");

  // ── 4b. 价格展示：上万折 w，贵族折扣折前折后一起显示 ──
  const gameConfig = readClient("assets/configs/game-config.ts");
  check(/export function formatGameAmount/.test(gameConfig), "有大额数字格式化函数");
  check(/amount\s*\/\s*10000/.test(gameConfig) && /`\$\{String\(folded\)\}w`/.test(gameConfig), "上万按 w 折叠展示");
  check(/mall_price_discount:\s*"\{value\}\(\{original\}\) 绑元"/.test(texts), "有折后(折前)价格文案");
  check(/getText\("mall_price_discount"/.test(mallDialog), "贵族折扣生效时卡片显示折后与原价");
  check(/formatGameAmount\(payable\)/.test(mallDialog) && /formatGameAmount\(listed\)/.test(mallDialog), "价格展示走格式化，实扣仍用原值");
  check(/formatGameAmount\(fashion\.sellPrice \?\? 0\)/.test(dialogSourceOfFashion()), "时装卡片价格也按 w 折叠");
  function dialogSourceOfFashion() {
    return readClient("assets/ui/features/growth-wardrobe/FashionDialog.ts");
  }

  // ── 5. 价格升序：服务端快照 / 商城卡片 ──
  const sortSpecs = readRepo("server/src/database/sort-specs.ts");
  const fashionSortAt = sortSpecs.indexOf("export const FASHION_SORT");
  const fashionSort = sortSpecs.slice(fashionSortAt, sortSpecs.indexOf("\n};", fashionSortAt));
  check(/default:\s*"sort"/.test(fashionSort), "服务端时装列表默认按展示顺序 sort 排序");
  check(/defaultOrder:\s*"asc"/.test(fashionSort), "服务端时装列表默认升序");
  const fashionRepo = readRepo("server/src/database/repositories/fashion.repository.ts");
  check(
    fashionRepo.includes("${resolveSort(FASHION_SORT, options.sort, options.order)}, ${FASHION_SORT.columns.id} ASC"),
    "服务端同 sort 按 id 升序，列表稳定",
  );
  const fashionController = readRepo("server/src/modules/game-config/admin-fashion.controller.ts");
  check(/默认按展示顺序 sort 升序，同值按 id 升序/.test(fashionController), "管理端接口文档写明 sort 升序");
  const itemsConfig = readClient("assets/configs/items.ts");
  check(/const byPrice = \(a\.sellPrice \?\? 0\) - \(b\.sellPrice \?\? 0\)/.test(itemsConfig), "可售候选全集的时装按回收价升序");
  check(/function sortMallGoodsByPrice/.test(mallDialog) && /getMallPrice\(a, 0\) - getMallPrice\(b, 0\)/.test(mallDialog), "商城上架清单全量按售价升序");
  check(/return left < right \? -1 : left > right \? 1 : 0/.test(mallDialog), "商城同价按 id 升序稳定");
  check(/this\.goods = sortMallGoodsByPrice\(/.test(mallDialog), "商城取完上架清单后全量按售价重排");
  check(!/sortFashionGoodsByPrice|firstFashion/.test(mallDialog), "商城不再只在时装段内重排（全品类按售价排序，与管理端一致）");

  // ── 6. 卡片 / 页签 prefab 化 + 池化（#2220）──
  check(/retainDialogOnClose = true/.test(mallDialog), "商城整窗关闭只隐藏、重开复用");
  check(/=> this\.reopen\(\)/.test(mallDialog), "重开走数据刷新回调，不重建骨架");
  check(/(?:instantiate|mountPrefab)\(prefab\)[\s\S]{0,240}getComponent\(MallCard\)/.test(mallDialog), "卡片由 MallCard.prefab 实例化");
  check(/private createCard\(/.test(mallDialog) && /private cardDataOf\(/.test(mallDialog), "卡片骨架与动态数据分离");
  check(/card\.apply\(data, \{/.test(mallDialog) && /tabView\.setup\(\{/.test(mallDialog) && /tabView\.paint\(/.test(mallDialog), "卡片只调 apply、页签整条交给 lib/Tab 的 TabView.setup/paint 填数据");
  check(/this\.cards\.forEach\(\(card, index\)/.test(mallDialog) && !/card\.destroy\(\)/.test(mallDialog), "翻页只换数据与显隐，不再销毁卡片");
  check(!/private buildCard\(|private applyCard\(|UiHelper\.createNode|UiHelper\.createLabel/.test(mallDialog), "MallDialog 不再运行时拼 UI");

  // ── 7. 生成物 ──
  const models = readRepo("admin/src/api/models.ts");
  check(/品类：equipment（装备）\/ drug（药品）\/[\s\S]{0,100}fashion（时装）/.test(models), "管理端生成类型含 fashion 品类");
  const openapi = readRepo("server/openapi.json");
  check(/默认按展示顺序 sort 升序，同值按 id 升序/.test(openapi), "OpenAPI 契约描述跟随 sort 升序");

  // ── 8. 时装 sort 排序与 48×48 图标 ──
  const dtoSource = readRepo("server/src/modules/game-config/dto/fashion.dto.ts");
  const rowSource = readRepo("server/src/database/rows.ts");
  const dbSource = readRepo("server/src/database/database.service.ts");
  const adminPage = readRepo("admin/src/pages/FashionsPage.tsx");
  const gameConfigSource = readClient("assets/configs/game-config.ts");
  check(
    /sort:\s*"sort"/.test(fashionSort) &&
      /dto\.sort = row\.sort/.test(dtoSource) &&
      /sort\?: number/.test(dtoSource) &&
      /sort:\s*number/.test(rowSource) &&
      /this\.ensureColumn\("fashions", "sort"/.test(dbSource),
    "服务端 fashions.sort 从建表 / 迁移 / 行类型到 DTO 全链路贯通",
  );
  check(
    /sort: "sort", order: "asc"/.test(adminPage) &&
      /<th className=\{thClass\}>排序<\/th>/.test(adminPage) &&
      /\{item\.sort\}/.test(adminPage) &&
      /sort: Number\(sort\)/.test(adminPage),
    "管理端时装列表按 sort 升序显示，编辑弹窗可改 sort",
  );
  check(
    /const bySort = \(Number\(a\.sort\) \|\| 0\) - \(Number\(b\.sort\) \|\| 0\)/.test(gameConfigSource) &&
      /sort: Number\(row\.sort\) \|\| 0/.test(gameConfigSource),
    "客户端衣柜按 sort 升序显示（与服务端 FASHION_SORT 同口径）",
  );
  const fashionDir = path.join(PROJECT_ROOT, "assets/resources/fashion");
  const iconDirs = fs.readdirSync(fashionDir).filter((name) => fs.existsSync(path.join(fashionDir, name, "icon.png")));
  let iconSizeOk = iconDirs.length > 0;
  for (const name of iconDirs) {
    const buf = fs.readFileSync(path.join(fashionDir, name, "icon.png"));
    if (buf.readUInt32BE(16) !== 48 || buf.readUInt32BE(20) !== 48) iconSizeOk = false;
  }
  check(iconSizeOk, `全部 ${iconDirs.length} 套时装 icon.png 均为 48×48`);
  const bySortPattern = /const bySort = \(Number\(a\.sort\) \|\| 0\) - \(Number\(b\.sort\) \|\| 0\)/;
  check(bySortPattern.test(gameConfigSource) && !bySortPattern.test(gameConfigSource.replace(bySortPattern, "const bySort = 0;")), "反证：客户端排序去掉 sort 对比 → 判红");
  const fashionDialogSource = readClient("assets/ui/features/growth-wardrobe/FashionDialog.ts");
  const fashionCardSource = readClient("assets/ui/features/card/FashionCard.ts");
  const detailRowsSource = readClient("assets/configs/good-detail-rows.ts");
  const detailCall = "buildEntityDetail({ icon: data.icon }, data.name, data.description, data.detailRows)";
  check(
    /description: fashion\.description \?\? ""/.test(fashionDialogSource) &&
      /detailRows: rows/.test(fashionDialogSource) &&
      /key: "sellPrice"/.test(fashionDialogSource) &&
      /key: "source"/.test(fashionDialogSource) &&
      /formatAttributeValue\(attrs\?\.physicalAttack/.test(fashionDialogSource) &&
      fashionCardSource.includes(detailCall) &&
      /\{ key: "sellPrice", label: "售价" \}/.test(detailRowsSource),
    "时装卡悬停详情展示服务端快照的描述 / 售价 / 渠道 / 属性行",
  );
  check(
    fashionCardSource.includes(detailCall) &&
      !fashionCardSource.replace(detailCall, 'buildEntityDetail({ icon: data.icon }, data.name, "", [])').includes(detailCall),
    "反证：时装详情退回空介绍 / 空属性 → 判红",
  );

  if (failures === 0) {
    console.log("PASS：商城上架时装三端契约（目录 / 发货 / 管理端 / 客户端 / 生成物）全部通过。");
  } else {
    console.log(`\n失败 ${failures} 条`);
    process.exitCode = 1;
  }
} catch (error) {
  console.error(`\n测试执行失败：${error.message}`);
  process.exitCode = 1;
}
