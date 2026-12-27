#!/usr/bin/env node
/**
 * 商城上架物品（items 表，#2362）专项 e2e
 *
 * 盯的不变量：
 * 一、目录：catalog?category=item 查得到 items 行，kind=item，label / icon / level 与配置同源；
 * 二、定价不变式：回收价 ≤ 售价 × 50%（sellPriceOf 读 items.sell_price），上架与改价同一判据，违者 409 50045；
 * 三、上架 / 列表 / 快照 / 限购视图同源，购买扣绑元、材料进背包；
 * 四、物品本体删除后目录同源移除，孤儿上架行照实列出，可下架清理、不可再上架。
 *
 * 进程内起 Nest（与 e2e-mall-money-item 同款）：全 HTTP，不需要 WS 夹具。
 * 用法：先 npm run build，再 node test/e2e-mall-item.cjs
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-mall-item-secret";
process.env.LOG_REQUESTS = "false";
process.env.REALTIME_ROLE_SYNC_MS = "0";

const { randomUUID } = require("node:crypto");
const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("../dist/app.module");
const { AllExceptionsFilter } = require("../dist/common/filters/all-exceptions.filter");
const { httpValidationPipe } = require("../dist/common/validation/validation-pipe.factory");
const { TransformInterceptor } = require("../dist/common/interceptors/transform.interceptor");

let passed = 0;
const failures = [];
function check(condition, label, extra) {
  if (condition) { passed += 1; return true; }
  failures.push(extra === undefined ? label : `${label}（实际：${extra}）`);
  return false;
}
function checkEqual(actual, expected, label) {
  return check(actual === expected, label, `${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
}
function group(title) { console.log(`\n— ${title} —`); }
function finish(message) {
  console.log("");
  if (failures.length === 0) { console.log(`${message}（共 ${passed} 条断言）`); process.exit(0); }
  console.log(`FAIL：${failures.length} 条断言未通过（通过 ${passed} 条）`);
  failures.forEach((item, i) => console.log(`  ${i + 1}. ${item}`));
  process.exit(1);
}

const ADMIN_ZONE = 1;
let baseUrl = "";
async function api(method, route, options = {}) {
  const headers = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.zoneId !== undefined) headers["X-Zone-Id"] = String(options.zoneId);
  const response = await fetch(`${baseUrl}/${route}`, {
    method, headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const envelope = await response.json().catch(() => null);
  return {
    status: response.status,
    code: envelope ? envelope.code : -1,
    message: envelope && typeof envelope.message === "string" ? envelope.message : "",
    data: envelope ? envelope.data : null,
  };
}
function countOf(bag, goodId) {
  let n = 0;
  for (const line of bag || []) for (const cell of line || []) {
    if (cell && cell.id === goodId) n += Number(cell.count) || 0;
  }
  return n;
}

(async () => {
  let app = null;
  try {
    group("零、准备：起服 → 超管 / 玩家 / 角色");
    app = await NestFactory.create(AppModule.register({ realtime: true }), { logger: false });
    app.setGlobalPrefix("api");
    app.useGlobalPipes(httpValidationPipe());
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0);
    baseUrl = `${await app.getUrl()}/api`;
    check(true, "进程内起服成功");

    const adminReg = await api("POST", "admin/auth/register", {
      body: { username: "gm_mall_item", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    check(adminReg.code === 0 && !!adminToken, "注册超管", adminReg.message);
    const player = await api("POST", "auth/register", { body: { username: "mall_item_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家", player.message);
    const role = await api("POST", "roles", { token: playerToken, body: { name: "材料商", occupation: "1", sex: "1" } });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号", role.message);

    group("一、物品配置 + 商城目录 category=item");
    const created = await api("POST", "admin/items", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { type: "material", label: "试验羊毛", description: "e2e 材料", icon: "item/2010210", level: 3, sellPrice: 40, maxStack: 50 },
    });
    check(created.code === 0, "新建物品（回收价 40 / 等级 3）", created.message);
    const itemId = created.data && created.data.id;
    check(typeof itemId === "string" && /^[0-9a-f-]{36}$/.test(itemId), "物品 id 由服务端分配 UUID", String(itemId));
    const mallCat = await api("POST", "admin/mall/categories", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { label: "物品专区" },
    });
    check(mallCat.code === 0, "建商城分类", mallCat.message);
    const mallCatId = mallCat.data && mallCat.data.id;

    const catalog = await api("GET", "admin/mall/catalog?category=item&level=3&size=100", {
      token: adminToken, zoneId: ADMIN_ZONE,
    });
    const entry = catalog.data && catalog.data.list && catalog.data.list.find((x) => x.id === itemId);
    check(!!entry && entry.kind === "item", "上架目录 category=item 查到物品（kind=item）", catalog.message);
    checkEqual(entry && entry.label, "试验羊毛", "目录带物品名称");
    checkEqual(entry && entry.icon, "item/2010210", "目录带物品图标");
    checkEqual(entry && entry.level, 3, "目录带物品等级");
    checkEqual(entry && entry.slot, "", "物品没有部位");
    check(Array.isArray(catalog.data.levels) && catalog.data.levels.includes(3), "目录 levels 含物品等级 3");
    const badCategory = await api("GET", "admin/mall/catalog?category=nope", { token: adminToken, zoneId: ADMIN_ZONE });
    check(badCategory.status === 400, "非法物品分类仍被拒 → 400", badCategory.status);

    group("二、定价不变式：回收价 ≤ 售价 × 50%");
    const tooCheap = await api("POST", "admin/mall/goods", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: itemId, categoryId: mallCatId, price: 19 },
    });
    check(tooCheap.status === 409 && tooCheap.code === 50045, "回收价 40 > 售价 19 的 50% 被拒 → 409/50045", `${tooCheap.status}/${tooCheap.code}`);
    const listed = await api("POST", "admin/mall/goods", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: itemId, categoryId: mallCatId, price: 80 },
    });
    check(listed.code === 0, "售价 80（回收价 40 = 50%）上架成功", listed.message);
    checkEqual(listed.data && listed.data.kind, "item", "上架回执 kind=item");
    checkEqual(listed.data && listed.data.label, "试验羊毛", "上架回执带物品名称");
    const goodsList = await api("GET", `admin/mall/goods?kind=item&categoryId=${mallCatId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
    });
    check(goodsList.code === 0 && goodsList.data.list.some((x) => x.id === itemId && x.kind === "item"), "管理端商品表 kind=item 列出物品");
    const badReprice = await api("PATCH", `admin/mall/goods/${itemId}`, {
      token: adminToken, zoneId: ADMIN_ZONE, body: { price: 79 },
    });
    check(badReprice.status === 409 && badReprice.code === 50045, "改价 79 触犯不变式被拒 → 409/50045", `${badReprice.status}/${badReprice.code}`);
    const repriced = await api("PATCH", `admin/mall/goods/${itemId}`, {
      token: adminToken, zoneId: ADMIN_ZONE, body: { price: 100 },
    });
    check(repriced.code === 0 && repriced.data.price === 100, "改价 100 成功", repriced.message);

    group("三、快照 / 限购视图同源 → 购买入包");
    const snap = await api("GET", "game-config", { token: playerToken });
    check(snap.code === 0, "拉配置快照", snap.message);
    check((snap.data.mallGoods || []).some((x) => x.id === itemId && x.price === 100), "快照含上架物品与售价");
    check((snap.data.items || []).some((x) => x.id === itemId && x.label === "试验羊毛"), "快照含物品本体");

    const funded = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { bindGold: 1000, bag: [{ row: 5, col: 10, id: randomUUID(), count: 1 }] },
    });
    check(funded.code === 0, "准备购买：绑元 1000 + 背包铺成 6×11", funded.message);
    const beforeBuy = await api("GET", `roles/${roleId}`, { token: playerToken });
    const buyRev = beforeBuy.data && beforeBuy.data.revision;
    const bought = await api("POST", `roles/${roleId}/mall-purchase`, {
      token: playerToken, body: { goodId: itemId, revision: buyRev },
    });
    check(bought.code === 0, "商城购买物品", bought.message);
    checkEqual(bought.data && bought.data.consumed, 100, "按上架价扣 100 绑元");
    checkEqual(countOf(bought.data && bought.data.data && bought.data.data.bag, itemId), 1, "物品买进背包 ×1");
    const limits = await api("GET", `roles/${roleId}/mall-limits`, { token: playerToken });
    check(limits.code === 0 && (limits.data.list || []).some((x) => x.goodId === itemId), "限购视图含该商品");

    group("四、物品本体删除 → 目录同源移除 / 孤儿行可下架");
    const removed = await api("DELETE", `admin/items/${itemId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(removed.code === 0 && removed.data.removed === 1, "删除物品本体成功", removed.message);
    const afterCatalog = await api("GET", "admin/mall/catalog?category=item&size=100", {
      token: adminToken, zoneId: ADMIN_ZONE,
    });
    check(!(afterCatalog.data.list || []).some((x) => x.id === itemId), "目录不再列出已删除物品");
    const orphan = await api("GET", `admin/mall/goods?categoryId=${mallCatId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
    });
    const orphanRow = orphan.data && orphan.data.list && orphan.data.list.find((x) => x.id === itemId);
    check(!!orphanRow && orphanRow.kind === "" && orphanRow.label === itemId, "孤儿上架行照实列出（kind 空、label 退回 id）");
    const unlisted = await api("DELETE", `admin/mall/goods/${itemId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(unlisted.code === 0 && unlisted.data.removed === true, "孤儿行可下架清理", unlisted.message);
    const relisted = await api("POST", "admin/mall/goods", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: itemId, categoryId: mallCatId, price: 100 },
    });
    check(relisted.status === 404 && relisted.code === 50021, "删除后不能再上架 → 404/50021", `${relisted.status}/${relisted.code}`);

    finish("商城上架物品：全部通过");
  } catch (error) {
    console.error("异常中断：", error);
    finish("e2e 异常");
  } finally {
    if (app) await app.close();
  }
})();
