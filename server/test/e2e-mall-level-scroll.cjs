#!/usr/bin/env node
/**
 * 商城上架升级卷轴（level_scrolls 表）专项 e2e
 *
 * 盯的不变量：
 * 一、目录：catalog?category=level_scroll 查得到 level_scrolls 行，kind=level_scroll，
 *     label / icon / level（取可用等级下限 min_level）与配置同源；
 * 二、定价不变式：回收价 ≤ 售价 × 50%（sellPriceOf 读 level_scrolls.sell_price），上架与改价同一判据，违者 409 50045；
 * 三、上架 / 列表 / 快照 / 限购视图同源，购买扣绑元、卷轴进背包，且能按服务端等级区间真正使用 +1 级；
 * 四、卷轴本体删除后目录同源移除，孤儿上架行照实列出，可下架清理、不可再上架。
 *
 * 进程内起 Nest（与 e2e-mall-item 同款）：全 HTTP，不需要 WS 夹具。
 * 用法：先 npm run build，再 node test/e2e-mall-level-scroll.cjs
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-mall-level-scroll-secret";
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
function findCell(bag, goodId) {
  const lines = bag || [];
  for (let row = 0; row < lines.length; row++) {
    const cells = lines[row] || [];
    for (let col = 0; col < cells.length; col++) {
      if (cells[col] && cells[col].id === goodId) return { row, col, count: Number(cells[col].count) || 0 };
    }
  }
  return null;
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
      body: { username: "gm_mall_scroll", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    check(adminReg.code === 0 && !!adminToken, "注册超管", adminReg.message);
    const player = await api("POST", "auth/register", { body: { username: "mall_scroll_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家", player.message);
    const role = await api("POST", "roles", { token: playerToken, body: { name: "卷轴商", occupation: "1", sex: "1" } });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号", role.message);

    group("一、升级卷轴配置 + 商城目录 category=level_scroll");
    const created = await api("POST", "admin/level-scrolls", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { minLevel: 1, maxLevel: 999, label: "试验升级卷", description: "e2e 卷轴", icon: "item/scroll/level-scroll-1", sellPrice: 100 },
    });
    check(created.code === 0, "新建升级卷轴（回收价 100 / 区间 1~999）", created.message);
    const scrollId = created.data && created.data.id;
    check(typeof scrollId === "string" && scrollId.length > 0, "卷轴 id 由服务端分配", String(scrollId));
    const mallCat = await api("POST", "admin/mall/categories", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { label: "卷轴专区" },
    });
    check(mallCat.code === 0, "建商城分类", mallCat.message);
    const mallCatId = mallCat.data && mallCat.data.id;

    const catalog = await api("GET", "admin/mall/catalog?category=level_scroll&level=1&size=100", {
      token: adminToken, zoneId: ADMIN_ZONE,
    });
    const entry = catalog.data && catalog.data.list && catalog.data.list.find((x) => x.id === scrollId);
    check(!!entry && entry.kind === "level_scroll", "上架目录 category=level_scroll 查到升级卷轴（kind=level_scroll）", catalog.message);
    checkEqual(entry && entry.label, "试验升级卷", "目录带卷轴名称");
    checkEqual(entry && entry.icon, "item/scroll/level-scroll-1", "目录带卷轴图标");
    checkEqual(entry && entry.level, 1, "目录等级取可用等级下限 min_level");
    checkEqual(entry && entry.slot, "", "升级卷轴没有部位");
    check(Array.isArray(catalog.data.levels) && catalog.data.levels.includes(1), "目录 levels 含等级 1");
    const badCategory = await api("GET", "admin/mall/catalog?category=nope", { token: adminToken, zoneId: ADMIN_ZONE });
    check(badCategory.status === 400, "非法物品分类仍被拒 → 400", badCategory.status);

    group("二、定价不变式：回收价 ≤ 售价 × 50%");
    const tooCheap = await api("POST", "admin/mall/goods", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: scrollId, categoryId: mallCatId, price: 199 },
    });
    check(tooCheap.status === 409 && tooCheap.code === 50045, "回收价 100 > 售价 199 的 50% 被拒 → 409/50045", `${tooCheap.status}/${tooCheap.code}`);
    const listed = await api("POST", "admin/mall/goods", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: scrollId, categoryId: mallCatId, price: 200 },
    });
    check(listed.code === 0, "售价 200（回收价 100 = 50%）上架成功", listed.message);
    checkEqual(listed.data && listed.data.kind, "level_scroll", "上架回执 kind=level_scroll");
    checkEqual(listed.data && listed.data.label, "试验升级卷", "上架回执带卷轴名称");
    const goodsList = await api("GET", `admin/mall/goods?kind=level_scroll&categoryId=${mallCatId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
    });
    check(goodsList.code === 0 && goodsList.data.list.some((x) => x.id === scrollId && x.kind === "level_scroll"), "管理端商品表 kind=level_scroll 列出升级卷轴");
    const badReprice = await api("PATCH", `admin/mall/goods/${scrollId}`, {
      token: adminToken, zoneId: ADMIN_ZONE, body: { price: 199 },
    });
    check(badReprice.status === 409 && badReprice.code === 50045, "改价 199 触犯不变式被拒 → 409/50045", `${badReprice.status}/${badReprice.code}`);
    const repriced = await api("PATCH", `admin/mall/goods/${scrollId}`, {
      token: adminToken, zoneId: ADMIN_ZONE, body: { price: 300 },
    });
    check(repriced.code === 0 && repriced.data.price === 300, "改价 300 成功", repriced.message);

    group("三、快照 / 限购视图同源 → 购买入包 → 使用 +1 级");
    const snap = await api("GET", "game-config", { token: playerToken });
    check(snap.code === 0, "拉配置快照", snap.message);
    check((snap.data.mallGoods || []).some((x) => x.id === scrollId && x.price === 300), "快照含上架卷轴与售价");
    check((snap.data.levelScrolls || []).some((x) => x.id === scrollId && x.label === "试验升级卷"), "快照含卷轴本体");

    const funded = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { bindGold: 1000, bag: [{ row: 5, col: 10, id: randomUUID(), count: 1 }] },
    });
    check(funded.code === 0, "准备购买：绑元 1000 + 背包铺成 6×11", funded.message);
    const beforeBuy = await api("GET", `roles/${roleId}`, { token: playerToken });
    const buyRev = beforeBuy.data && beforeBuy.data.revision;
    const bought = await api("POST", `roles/${roleId}/mall-purchase`, {
      token: playerToken, body: { goodId: scrollId, revision: buyRev },
    });
    check(bought.code === 0, "商城购买升级卷轴", bought.message);
    checkEqual(bought.data && bought.data.consumed, 300, "按上架价扣 300 绑元");
    const cell = findCell(bought.data && bought.data.data && bought.data.data.bag, scrollId);
    check(!!cell && cell.count === 1, "升级卷轴买进背包 ×1");
    const limits = await api("GET", `roles/${roleId}/mall-limits`, { token: playerToken });
    check(limits.code === 0 && (limits.data.list || []).some((x) => x.goodId === scrollId), "限购视图含该商品");

    const cap = await api("PATCH", "admin/growth-scalars/roleMaxLevel", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { value: 1000 },
    });
    check(cap.code === 0, "准备：把等级上限抬到 1000", cap.message);
    const used = await api("POST", `roles/${roleId}/level-scroll-use`, {
      token: playerToken, body: { row: cell.row, col: cell.col, revision: bought.data.revision },
    });
    check(used.code === 0 && used.data && used.data.toLevel === 2, "买到的升级卷轴能按服务端区间使用：1 → 2 级", used.message);
    check(!findCell(used.data && used.data.data && used.data.data.bag, scrollId), "使用后卷轴从背包扣除");

    group("四、卷轴本体删除 → 目录同源移除 / 孤儿行可下架");
    const removed = await api("DELETE", `admin/level-scrolls/${scrollId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(removed.code === 0 && removed.data.removed === 1, "删除卷轴本体成功", removed.message);
    const afterCatalog = await api("GET", "admin/mall/catalog?category=level_scroll&size=100", {
      token: adminToken, zoneId: ADMIN_ZONE,
    });
    check(!(afterCatalog.data.list || []).some((x) => x.id === scrollId), "目录不再列出已删除卷轴");
    const orphan = await api("GET", `admin/mall/goods?categoryId=${mallCatId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
    });
    const orphanRow = orphan.data && orphan.data.list && orphan.data.list.find((x) => x.id === scrollId);
    check(!!orphanRow && orphanRow.kind === "" && orphanRow.label === scrollId, "孤儿上架行照实列出（kind 空、label 退回 id）");
    const unlisted = await api("DELETE", `admin/mall/goods/${scrollId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(unlisted.code === 0 && unlisted.data.removed === true, "孤儿行可下架清理", unlisted.message);
    const relisted = await api("POST", "admin/mall/goods", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: scrollId, categoryId: mallCatId, price: 300 },
    });
    check(relisted.status === 404 && relisted.code === 50021, "删除后不能再上架 → 404/50021", `${relisted.status}/${relisted.code}`);

    finish("商城上架升级卷轴：全部通过");
  } catch (error) {
    console.error("异常中断：", error);
    finish("e2e 异常");
  } finally {
    if (app) await app.close();
  }
})();
