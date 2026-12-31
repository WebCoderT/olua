#!/usr/bin/env node
/**
 * 商城：商品按售价升序 + 终生限购与每日限购互斥专项 e2e
 *
 * 盯的不变量：
 * 一、管理端商品列表按售价升序（同价按分类序 / 等级 / id 稳定）；
 * 二、dailyLimit 与 lifetimeLimit 互斥：新建与修改都按最终值校验，同时 > 0 → 400/40000；
 * 三、终生限购在运行时计数（mall_lifetime_sales），买满 → 400/50048，
 *     mall-limits 回传 lifetimeBought / lifetimeLimit 与 purchasable=false；
 * 四、下架清掉终生计数，重新上架是新的一轮售卖。
 *
 * 用法：先 npm run build，再 node test/e2e-mall-lifetime-limit.cjs
 */
process.env.DB_PATH = ":memory:";
process.env.ADMIN_REGISTER_CODE = "test-admin-code";
process.env.JWT_SECRET = "e2e-mall-lifetime-secret";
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
      body: { username: "gm_mall_lifetime", password: "pass1234", registerCode: "test-admin-code" },
    });
    const adminToken = adminReg.data && adminReg.data.token;
    check(adminReg.code === 0 && !!adminToken, "注册超管", adminReg.message);
    const player = await api("POST", "auth/register", { body: { username: "mall_lifetime_player", password: "pass1234" } });
    const playerToken = player.data && player.data.token;
    check(player.code === 0 && !!playerToken, "注册玩家", player.message);
    const role = await api("POST", "roles", { token: playerToken, body: { name: "限购客", occupation: "1", sex: "1" } });
    const roleId = role.data && role.data.id;
    check(role.code === 0 && !!roleId, "建号", role.message);

    const specs = [
      { label: "试验羊毛甲", price: 800 },
      { label: "试验羊毛乙", price: 100 },
      { label: "试验羊毛丙", price: 300 },
      { label: "试验羊毛丁（不上架）", price: 100 },
    ];
    const itemIds = [];
    for (const spec of specs) {
      const created = await api("POST", "admin/items", {
        token: adminToken, zoneId: ADMIN_ZONE,
        body: { type: "material", label: spec.label, description: "e2e 材料", icon: "item/2010210", level: 1, sellPrice: 0, maxStack: 50 },
      });
      check(created.code === 0, `建物品 ${spec.label}`, created.message);
      itemIds.push(created.data && created.data.id);
    }
    const mallCat = await api("POST", "admin/mall/categories", {
      token: adminToken, zoneId: ADMIN_ZONE, body: { label: "互斥测试专区" },
    });
    const mallCatId = mallCat.data && mallCat.data.id;
    check(mallCat.code === 0 && !!mallCatId, "建商城分类", mallCat.message);

    group("一、商品列表按售价升序");
    for (let i = 0; i < 3; i++) {
      const listed = await api("POST", "admin/mall/goods", {
        token: adminToken, zoneId: ADMIN_ZONE,
        body: { id: itemIds[i], categoryId: mallCatId, price: specs[i].price },
      });
      check(listed.code === 0, `上架 ${specs[i].label}（售价 ${specs[i].price}）`, listed.message);
    }
    const goodsList = await api("GET", `admin/mall/goods?categoryId=${mallCatId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    const prices = (goodsList.data && goodsList.data.list || []).map((x) => x.price);
    checkEqual(prices.join(","), "100,300,800", "管理端商品列表按售价升序");

    group("二、每日限购与终生限购互斥（新建 / 修改）");
    const bothCreate = await api("POST", "admin/mall/goods", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: itemIds[3], categoryId: mallCatId, price: 100, dailyLimit: 2, lifetimeLimit: 1 },
    });
    check(bothCreate.status === 400 && bothCreate.code === 40000, "新建同时配两种限购 → 400/40000", `${bothCreate.status}/${bothCreate.code}`);

    const targetId = itemIds[1]; // 售价 100
    const bothPatch = await api("PATCH", `admin/mall/goods/${targetId}`, {
      token: adminToken, zoneId: ADMIN_ZONE, body: { dailyLimit: 2, lifetimeLimit: 1 },
    });
    check(bothPatch.status === 400 && bothPatch.code === 40000, "修改同时配两种限购 → 400/40000", `${bothPatch.status}/${bothPatch.code}`);

    const patchDaily = await api("PATCH", `admin/mall/goods/${targetId}`, {
      token: adminToken, zoneId: ADMIN_ZONE, body: { dailyLimit: 2 },
    });
    check(patchDaily.code === 0 && patchDaily.data.dailyLimit === 2 && patchDaily.data.lifetimeLimit === 0, "只配每日限购成功");
    const patchLifetimeOnly = await api("PATCH", `admin/mall/goods/${targetId}`, {
      token: adminToken, zoneId: ADMIN_ZONE, body: { lifetimeLimit: 1 },
    });
    check(patchLifetimeOnly.status === 400 && patchLifetimeOnly.code === 40000, "已有每日限购时只传终生限购仍被拒（按合并值校验）", `${patchLifetimeOnly.status}/${patchLifetimeOnly.code}`);
    const switched = await api("PATCH", `admin/mall/goods/${targetId}`, {
      token: adminToken, zoneId: ADMIN_ZONE, body: { dailyLimit: 0, lifetimeLimit: 1 },
    });
    check(switched.code === 0 && switched.data.dailyLimit === 0 && switched.data.lifetimeLimit === 1, "清掉每日限购后切到终生限购 1 件成功", switched.message);
    const snap = await api("GET", "game-config", { token: playerToken });
    check((snap.data.mallGoods || []).some((x) => x.id === targetId && x.lifetimeLimit === 1 && x.dailyLimit === 0), "快照带终生限购配置");

    group("三、终生限购购买结算");
    const funded = await api("PATCH", `admin/roles/${roleId}`, {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { bindGold: 1000, bag: [{ row: 5, col: 10, id: randomUUID(), count: 1 }] },
    });
    check(funded.code === 0, "准备绑元 1000 + 背包铺成 6×11", funded.message);
    const beforeBuy = await api("GET", `roles/${roleId}`, { token: playerToken });
    const first = await api("POST", `roles/${roleId}/mall-purchase`, {
      token: playerToken, body: { goodId: targetId, revision: beforeBuy.data.revision },
    });
    check(first.code === 0, "第一次购买成功", first.message);
    checkEqual(first.data && first.data.lifetimeBought, 1, "回执终身已买 1 件");
    checkEqual(first.data && first.data.lifetimeLimit, 1, "回执终身限购 1 件");

    const limits = await api("GET", `roles/${roleId}/mall-limits`, { token: playerToken });
    const row = (limits.data && limits.data.list || []).find((x) => x.goodId === targetId);
    check(!!row && row.lifetimeBought === 1 && row.lifetimeLimit === 1 && row.purchasable === false, "mall-limits 显示终生已买满且不可购买");

    const afterFirst = await api("GET", `roles/${roleId}`, { token: playerToken });
    const second = await api("POST", `roles/${roleId}/mall-purchase`, {
      token: playerToken, body: { goodId: targetId, revision: afterFirst.data.revision },
    });
    check(second.status === 400 && second.code === 50048, "第二次购买被终生限购拒绝 → 400/50048", `${second.status}/${second.code}`);

    group("四、下架清终生计数，重新上架可再买");
    const unlisted = await api("DELETE", `admin/mall/goods/${targetId}`, { token: adminToken, zoneId: ADMIN_ZONE });
    check(unlisted.code === 0 && unlisted.data.removed === true, "下架成功", unlisted.message);
    const relisted = await api("POST", "admin/mall/goods", {
      token: adminToken, zoneId: ADMIN_ZONE,
      body: { id: targetId, categoryId: mallCatId, price: 100, lifetimeLimit: 1 },
    });
    check(relisted.code === 0 && relisted.data.lifetimeLimit === 1, "重新上架（终生限购 1）成功", relisted.message);
    const afterRelist = await api("GET", `roles/${roleId}/mall-limits`, { token: playerToken });
    const relistedRow = (afterRelist.data && afterRelist.data.list || []).find((x) => x.goodId === targetId);
    check(!!relistedRow && relistedRow.lifetimeBought === 0 && relistedRow.purchasable === true, "重新上架后终生计数清零、可再买");
    const beforeAgain = await api("GET", `roles/${roleId}`, { token: playerToken });
    const again = await api("POST", `roles/${roleId}/mall-purchase`, {
      token: playerToken, body: { goodId: targetId, revision: beforeAgain.data.revision },
    });
    check(again.code === 0 && again.data.lifetimeBought === 1, "新一轮购买成功且回执重新从 1 计", again.message);

    finish("商城售价排序与终生限购：全部通过");
  } catch (error) {
    console.error("异常中断：", error);
    finish("e2e 异常");
  } finally {
    if (app) await app.close();
  }
})();
